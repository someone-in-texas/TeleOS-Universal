// Preserve the shop update channel without adding a file to a game or
// mapping. No value, remote, package name or command comes from an item.
#include <stdio.h>
#include <string.h>

enum status { UNKNOWN, DIRECT, PINNED };
#define MARK "com.someoneintexas.TeleOS.shop-pin"

#ifdef _WIN32
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0602
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>

static enum status stream(const wchar_t *path, HANDLE folder, int create)
{
    DWORD flags = 0;
    wchar_t fs[32];
    BY_HANDLE_FILE_INFORMATION item, parent;
    if (!GetFileInformationByHandle(folder, &parent) ||
        !(parent.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) ||
        (parent.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
        !GetVolumeInformationByHandleW(folder, NULL, 0, NULL, NULL, &flags, fs, 32) ||
        !(flags & FILE_NAMED_STREAMS) || _wcsicmp(fs, L"NTFS")) return UNKNOWN;

    HANDLE marker = CreateFileW(path, create ? GENERIC_WRITE : GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, create ? CREATE_NEW : OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (marker == INVALID_HANDLE_VALUE) {
        return !create && GetLastError() == ERROR_FILE_NOT_FOUND ? DIRECT : UNKNOWN;
    }
    LARGE_INTEGER size;
    int matches = GetFileInformationByHandle(marker, &item) &&
        parent.dwVolumeSerialNumber == item.dwVolumeSerialNumber &&
        parent.nFileIndexHigh == item.nFileIndexHigh && parent.nFileIndexLow == item.nFileIndexLow &&
        GetFileSizeEx(marker, &size) && size.QuadPart == 0;
    if (!CloseHandle(marker) || !matches) return UNKNOWN;
    return PINNED;
}

static enum status inspect(const wchar_t *root, int create)
{
    static const wchar_t suffix[] = L":com.someoneintexas.TeleOS.shop-pin:$DATA";
    size_t count = wcslen(root);
    if (count < 4 || count > 4000 || root[1] != L':' || root[2] != L'\\' ||
        wcschr(root + 2, L':')) return UNKNOWN;
    wchar_t path[4096] = L"\\\\?\\";
    memcpy(path + 4, root, count * sizeof(wchar_t));
    HANDLE folder = CreateFileW(path, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE,
        NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (folder == INVALID_HANDLE_VALUE) return UNKNOWN;
    memcpy(path + 4 + count, suffix, sizeof(suffix));
    enum status result = stream(path, folder, create);
    if (create && result == PINNED) result = stream(path, folder, 0);
    if (!CloseHandle(folder)) return UNKNOWN;
    return result;
}

int wmain(int argc, wchar_t *argv[])
{
    if (argc != 3) return 64;
    int create = !wcscmp(argv[1], L"mark");
    if (!create && wcscmp(argv[1], L"read")) return 64;
    enum status result = inspect(argv[2], create);
#else
#include <errno.h>
#include <sys/stat.h>
#include <sys/xattr.h>
#include <unistd.h>

// The host passes its already validated open directory on descriptor 3.
static enum status inspect(int fd, int create)
{
    struct stat st;
    if (fstat(fd, &st) != 0 || !S_ISDIR(st.st_mode)) return UNKNOWN;
#ifdef __APPLE__
    if (create && fsetxattr(fd, MARK, NULL, 0, 0, XATTR_CREATE) != 0) return UNKNOWN;
    ssize_t length = fgetxattr(fd, MARK, NULL, 0, 0, 0);
    if (!create && length < 0 && errno == ENOATTR) return DIRECT;
#elif defined(__linux__)
    if (create && fsetxattr(fd, "user." MARK, NULL, 0, XATTR_CREATE) != 0) return UNKNOWN;
    ssize_t length = fgetxattr(fd, "user." MARK, NULL, 0);
    if (!create && length < 0 && errno == ENODATA) return DIRECT;
#else
#error Unsupported host
#endif
    return length == 0 ? PINNED : UNKNOWN;
}

int main(int argc, char *argv[])
{
    if (argc != 2) return 64;
    int create = !strcmp(argv[1], "mark");
    if (!create && strcmp(argv[1], "read")) return 64;
    enum status result = inspect(3, create);
#endif
    if (result == UNKNOWN) return 1;
    return puts(result == PINNED ? "pinned" : "direct") < 0 ? 1 : 0;
}

// Preserve each managed update channel outside the package. A normal
// exchange never changes channels. Adopting a local copy into a direct
// repository, and reversing that operation on failure, are separate.
#ifdef __linux__
#define _GNU_SOURCE
#endif
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum status { UNKNOWN, DIRECT, PINNED, REPOSITORY };
enum operation { SWAP_MARKED, ADOPT_LOCAL, UNDO_ADOPTION };
enum gap { COMPLETE, MISSING_LIVE, MISSING_BACKUP };

// One character per requested folder, including unreadable markers.
// A scan can only read. Approval and exchange use fresh individual checks.
static int report(enum status value)
{
    int code = value == DIRECT ? 'D' : value == PINNED ? 'P' : value == REPOSITORY ? 'R' : '?';
    return putchar(code) == EOF;
}

// DIRECT means neither marker is present. A conflicting or unreadable
// pair may never fall back to an upstream suggested by the package.
static enum status classify(enum status shop, enum status repository)
{
    if (shop == DIRECT) return repository;
    if (repository == DIRECT) return shop;
    return UNKNOWN;
}

static int compatible(enum operation mode, enum status live, enum status staged)
{
    if (mode == ADOPT_LOCAL) return live == DIRECT && staged == REPOSITORY;
    if (mode == UNDO_ADOPTION) return live == REPOSITORY && staged == DIRECT;
    return (live == PINNED || live == REPOSITORY) && live == staged;
}

#ifdef _WIN32
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0602
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>
#include <fcntl.h>
#include <io.h>

static enum status stream(const wchar_t *path, HANDLE folder, enum status kind, int create)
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
    return kind;
}

static enum status markers(wchar_t *path, size_t offset, HANDLE folder, enum status create)
{
    static const wchar_t shop[] = L":com.someoneintexas.TeleOS.shop-pin:$DATA";
    static const wchar_t project[] = L":org.teleos.universal.repository:$DATA";
    memcpy(path + offset, shop, sizeof(shop));
    enum status a = stream(path, folder, PINNED, create == PINNED);
    memcpy(path + offset, project, sizeof(project));
    enum status b = stream(path, folder, REPOSITORY, create == REPOSITORY);
    return classify(a, b);
}

static enum status inspect(const wchar_t *root, enum status create)
{
    size_t count = wcslen(root);
    if (count < 4 || count > 4000 || root[1] != L':' || root[2] != L'\\' ||
        wcschr(root + 2, L':')) return UNKNOWN;
    wchar_t path[4096] = L"\\\\?\\";
    memcpy(path + 4, root, count * sizeof(wchar_t));
    HANDLE folder = CreateFileW(path, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE,
        NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (folder == INVALID_HANDLE_VALUE) return UNKNOWN;
    enum status result = markers(path, 4 + count, folder, UNKNOWN);
    if (create) {
        if (result != DIRECT || markers(path, 4 + count, folder, create) != create) result = UNKNOWN;
        else result = markers(path, 4 + count, folder, UNKNOWN);
    }
    if (!CloseHandle(folder)) return UNKNOWN;
    return result;
}

static int direct(const wchar_t *path)
{
    DWORD attrs = GetFileAttributesW(path);
    return attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_DIRECTORY) &&
        !(attrs & FILE_ATTRIBUTE_REPARSE_POINT);
}

static int no_checkout(const wchar_t *folder)
{
    wchar_t git[4096];
    return swprintf(git, 4096, L"\\\\?\\%ls\\.git", folder) > 0 &&
        GetFileAttributesW(git) == INVALID_FILE_ATTRIBUTES && GetLastError() == ERROR_FILE_NOT_FOUND;
}

// NTFS has no directory exchange primitive. Never replace an existing
// target. Preserve a stranded previous folder on a conflicting rename.
static int exchange(enum operation mode, enum gap gap, const wchar_t *root, const wchar_t *name, const wchar_t *shelf)
{
    wchar_t live[4096], backup[4096], held[4096], parent[4096];
    if (!name[0] || name[0] == L'.' || wcspbrk(name, L"/\\:") ||
        wcsncmp(shelf, L".teleos-recovery-", 17) || wcslen(shelf) != 53 ||
        wcsspn(shelf + 17, L"0123456789abcdef-") != 36 ||
        wcslen(root) + 60 + wcslen(name) >= 4000 || !direct(root)) return 1;
    if (swprintf(live, 4096, L"%ls\\%ls", root, name) < 0 ||
        swprintf(parent, 4096, L"%ls\\%ls", root, shelf) < 0 ||
        swprintf(backup, 4096, L"%ls\\%ls", parent, name) < 0 ||
        swprintf(held, 4096, L"%ls\\.previous", parent) < 0 ||
        !direct(parent) || !no_checkout(parent)) return 1;
    const wchar_t *first = gap == MISSING_LIVE ? held : live;
    const wchar_t *second = gap == MISSING_BACKUP ? held : backup;
    if (!compatible(mode, inspect(first, UNKNOWN), inspect(second, UNKNOWN)) ||
        !no_checkout(first) || !no_checkout(second)) return 1;
    // Resolve only one missing name, with replacement disabled. The host
    // rechecks the two copies before requesting any further operation.
    if (gap != COMPLETE) return !MoveFileExW(held, gap == MISSING_LIVE ? live : backup, 0);
    if (!MoveFileExW(live, held, 0)) return 1;
    if (!MoveFileExW(backup, live, 0)) {
        MoveFileExW(held, live, 0);
        return 1;
    }
    if (MoveFileExW(held, backup, 0)) return 0;
    if (MoveFileExW(live, backup, 0)) MoveFileExW(held, live, 0);
    return 1;
}

// A console can recheck hundreds of entries. This pipe can only read.
// A request is a count, then one to six length-prefixed UTF-16LE paths.
// Each response contains exactly one fresh inspect result per path.
static int read_stream(void)
{
    if (_setmode(_fileno(stdin), _O_BINARY) == -1 ||
        _setmode(_fileno(stdout), _O_BINARY) == -1) return 1;
    for (;;) {
        int count = fgetc(stdin);
        if (count == EOF) return ferror(stdin) ? 1 : 0;
        if (count < 1 || count > 6) return 64;
        for (int i = 0; i < count; ++i) {
            unsigned short length;
            wchar_t name[4001];
            if (fread(&length, sizeof(length), 1, stdin) != 1 ||
                length < 4 || length > 4000 ||
                fread(name, sizeof(wchar_t), length, stdin) != length ||
                wmemchr(name, 0, length)) return 64;
            name[length] = 0;
            if (report(inspect(name, UNKNOWN))) return 1;
        }
        if (fflush(stdout) == EOF) return 1;
    }
}

int wmain(int argc, wchar_t *argv[])
{
    if (argc == 2 && !wcscmp(argv[1], L"read-stream")) return read_stream();
    if (argc >= 2 && !wcscmp(argv[1], L"scan")) {
        if (argc < 3 || argc > 8) return 64;
        for (int i = 2; i < argc; i++) if (report(inspect(argv[i], UNKNOWN))) return 1;
        return 0;
    }
    if (argc == 5 || argc == 6) {
        enum gap gap = COMPLETE;
        if (argc == 6) {
            if (!wcscmp(argv[4], L"live")) gap = MISSING_LIVE;
            else if (!wcscmp(argv[4], L"backup")) gap = MISSING_BACKUP;
            else return 64;
        }
        const wchar_t *root = argv[argc - 1];
        if (!wcscmp(argv[1], L"exchange")) return exchange(SWAP_MARKED, gap, root, argv[2], argv[3]);
        if (!wcscmp(argv[1], L"adopt")) return exchange(ADOPT_LOCAL, gap, root, argv[2], argv[3]);
        if (!wcscmp(argv[1], L"undo-adoption")) return exchange(UNDO_ADOPTION, gap, root, argv[2], argv[3]);
    }
    if (argc != 3) return 64;
    enum status create = !wcscmp(argv[1], L"mark") ? PINNED :
        !wcscmp(argv[1], L"repository") ? REPOSITORY : UNKNOWN;
    if (!create && wcscmp(argv[1], L"read")) return 64;
    enum status result = inspect(argv[2], create);
#else
#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/xattr.h>
#include <unistd.h>

// The host passes its already validated open directory on descriptor 3.
#ifdef __linux__
#define PREFIX "user."
#else
#define PREFIX ""
#endif
#define SHOP PREFIX "com.someoneintexas.TeleOS.shop-pin"
#define PROJECT PREFIX "org.teleos.universal.repository"

static enum status marker(int fd, const char *key, enum status kind, int create)
{
#ifdef __APPLE__
    if (create && fsetxattr(fd, key, NULL, 0, 0, XATTR_CREATE) != 0) return UNKNOWN;
    ssize_t length = fgetxattr(fd, key, NULL, 0, 0, 0);
    if (!create && length < 0 && errno == ENOATTR) return DIRECT;
#elif defined(__linux__)
    if (create && fsetxattr(fd, key, NULL, 0, XATTR_CREATE) != 0) return UNKNOWN;
    ssize_t length = fgetxattr(fd, key, NULL, 0);
    if (!create && length < 0 && errno == ENODATA) return DIRECT;
#else
#error Unsupported host
#endif
    return length == 0 ? kind : UNKNOWN;
}

static enum status markers(int fd)
{
    return classify(marker(fd, SHOP, PINNED, 0), marker(fd, PROJECT, REPOSITORY, 0));
}

static enum status inspect(int fd, enum status create)
{
    struct stat st;
    if (fstat(fd, &st) != 0 || !S_ISDIR(st.st_mode)) return UNKNOWN;
    enum status result = markers(fd);
    if (!create) return result;
    if (result != DIRECT ||
        marker(fd, create == PINNED ? SHOP : PROJECT, create, 1) != create) return UNKNOWN;
    return markers(fd);
}

static int matches(int parent, const char *name, int fd)
{
    struct stat child, opened;
    return fstatat(parent, name, &child, AT_SYMLINK_NOFOLLOW) == 0 &&
        fstat(fd, &opened) == 0 && S_ISDIR(child.st_mode) &&
        child.st_ino == opened.st_ino && child.st_dev == opened.st_dev;
}

static int no_checkout(int fd)
{
    struct stat st;
    return fstatat(fd, ".git", &st, AT_SYMLINK_NOFOLLOW) != 0 && errno == ENOENT;
}

// Directory descriptors 3 and 4 anchor the two parents. Descriptors 5
// and 6 identify the exact folders that the host has just verified.
static int exchange(enum operation mode, enum gap gap, const char *name, const char *shelf)
{
    if (!name[0] || name[0] == '.' || strchr(name, '/') ||
        strncmp(shelf, ".teleos-recovery-", 17) || strlen(shelf) != 53 ||
        strspn(shelf + 17, "0123456789abcdef-") != 36 ||
        !matches(3, shelf, 4) || !no_checkout(4) ||
        !(gap == MISSING_LIVE ? matches(4, ".previous", 5) : matches(3, name, 5)) ||
        !matches(4, gap == MISSING_BACKUP ? ".previous" : name, 6) ||
        !compatible(mode, inspect(5, UNKNOWN), inspect(6, UNKNOWN)) ||
        !no_checkout(5) || !no_checkout(6)) return 1;
#ifdef __APPLE__
    if (gap != COMPLETE)
        return renameatx_np(4, ".previous", gap == MISSING_LIVE ? 3 : 4, name, RENAME_EXCL) != 0;
    return renameatx_np(3, name, 4, name, RENAME_SWAP) != 0;
#elif defined(__linux__)
    if (gap != COMPLETE)
        return renameat2(4, ".previous", gap == MISSING_LIVE ? 3 : 4, name, RENAME_NOREPLACE) != 0;
    return renameat2(3, name, 4, name, RENAME_EXCHANGE) != 0;
#endif
}

int main(int argc, char *argv[])
{
    if (argc == 3 && !strcmp(argv[1], "scan")) {
        char *end;
        long count = strtol(argv[2], &end, 10);
        if (*end || count < 1 || count > 16) return 64;
        for (int i = 0; i < count; i++) if (report(inspect(3 + i, UNKNOWN))) return 1;
        return 0;
    }
    if (argc == 4 || argc == 5) {
        enum gap gap = COMPLETE;
        if (argc == 5) {
            if (!strcmp(argv[4], "live")) gap = MISSING_LIVE;
            else if (!strcmp(argv[4], "backup")) gap = MISSING_BACKUP;
            else return 64;
        }
        if (!strcmp(argv[1], "exchange")) return exchange(SWAP_MARKED, gap, argv[2], argv[3]);
        if (!strcmp(argv[1], "adopt")) return exchange(ADOPT_LOCAL, gap, argv[2], argv[3]);
        if (!strcmp(argv[1], "undo-adoption")) return exchange(UNDO_ADOPTION, gap, argv[2], argv[3]);
    }
    if (argc != 2) return 64;
    enum status create = !strcmp(argv[1], "mark") ? PINNED :
        !strcmp(argv[1], "repository") ? REPOSITORY : UNKNOWN;
    if (!create && strcmp(argv[1], "read")) return 64;
    enum status result = inspect(3, create);
#endif
    if (result == UNKNOWN || (create && result != create)) return 1;
    const char *label = result == PINNED ? "pinned" : result == REPOSITORY ? "repository" : "direct";
    return puts(label) < 0 ? 1 : 0;
}

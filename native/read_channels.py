"""Read-only subset of channels.c for a source checkout without a compiler.

The launcher passes this exact text to its isolated Python interpreter.
No game code, checkout imports, network, write or recovery operations.
"""
import errno
import os
import stat
import sys

SHOP = "com.someoneintexas.TeleOS.shop-pin"
PROJECT = "org.teleos.universal.repository"


def classify(shop, project):
    if shop is None or project is None or (shop and project):
        return b"?"
    return b"P" if shop else b"R" if project else b"D"


def linux_marker(fd, name):
    try:
        value = os.getxattr(fd, "user." + name)
    except OSError as error:
        return False if error.errno == errno.ENODATA else None
    return True if value == b"" else None


def linux_read(fd):
    try:
        if stat.S_ISDIR(os.fstat(fd).st_mode):
            return classify(linux_marker(fd, SHOP), linux_marker(fd, PROJECT))
    except OSError:
        pass
    return b"?"


def windows_reader():
    import ctypes as c
    from ctypes import wintypes as w

    class Info(c.Structure):
        _fields_ = [("attributes", w.DWORD), ("created", w.FILETIME),
                    ("accessed", w.FILETIME), ("written", w.FILETIME),
                    ("volume", w.DWORD), ("size_high", w.DWORD), ("size_low", w.DWORD),
                    ("links", w.DWORD), ("index_high", w.DWORD), ("index_low", w.DWORD)]

        def identity(self):
            return self.volume, self.index_high, self.index_low

    kernel = c.WinDLL("kernel32.dll", use_last_error=True, winmode=0x800)  # System32

    def api(name, result, *args):
        call = getattr(kernel, name)
        call.argtypes = args
        call.restype = result
        return call

    pointer = c.POINTER(w.DWORD)
    open_file = api("CreateFileW", w.HANDLE, w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p,
                    w.DWORD, w.DWORD, w.HANDLE)
    volume = api("GetVolumeInformationByHandleW", w.BOOL, w.HANDLE, w.LPWSTR, w.DWORD,
                 pointer, pointer, pointer, w.LPWSTR, w.DWORD)
    info = api("GetFileInformationByHandle", w.BOOL, w.HANDLE, c.POINTER(Info))
    size = api("GetFileSizeEx", w.BOOL, w.HANDLE, c.POINTER(c.c_longlong))
    close = api("CloseHandle", w.BOOL, w.HANDLE)
    invalid = w.HANDLE(-1).value
    # OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT.
    # No delete sharing, write access, directory creation or following links.
    def opened(path, access):
        return open_file(path, access, 3, None, 3, 0x02200000, None)

    def marker(path, parent, name):
        handle = opened(path + ":" + name + ":$DATA", 0x80000000)
        if handle == invalid:
            return False if c.get_last_error() == 2 else None  # ERROR_FILE_NOT_FOUND only
        try:
            item, length = Info(), c.c_longlong()
            valid = (info(handle, c.byref(item)) and item.identity() == parent.identity()
                     and size(handle, c.byref(length)) and length.value == 0)
        finally:
            if not close(handle):
                raise OSError
        return True if valid else None

    def read(root):
        if (len(root) < 4 or root[1:3] != ":\\" or not root[0].isascii() or not root[0].isalpha()
                or ":" in root[2:] or "/" in root or "\0" in root):
            return b"?"
        path = "\\\\?\\" + root
        handle = opened(path, 0x80)  # FILE_READ_ATTRIBUTES
        if handle == invalid:
            return b"?"
        try:
            parent = Info()
            flags, fs = w.DWORD(), c.create_unicode_buffer(32)
            if (not info(handle, c.byref(parent)) or parent.attributes & 0x410 != 0x10 or
                    not volume(handle, None, 0, None, None, c.byref(flags), fs, len(fs))
                    or not flags.value & 0x40000 or fs.value.upper() != "NTFS"):
                return b"?"
            return classify(marker(path, parent, SHOP), marker(path, parent, PROJECT))
        finally:
            if not close(handle):
                raise OSError

    return read


def stream(source, output, read):
    # Same bounded UTF-16LE input and one-byte replies as the native pipe.
    while True:
        block = source.read(1)
        if not block:
            return
        if not 1 <= block[0] <= 6:
            raise ValueError
        for _ in range(block[0]):
            length = source.read(2)
            count = int.from_bytes(length, "little")
            if len(length) != 2 or not 4 <= count <= 4000:
                raise ValueError
            data = source.read(2 * count)
            if len(data) != 2 * count:
                raise ValueError
            path = data.decode("utf-16-le")
            if "\0" in path:
                raise ValueError
            output.write(read(path))
        output.flush()


def main(args):
    if sys.platform == "win32" and args == ["read-stream"]:
        stream(sys.stdin.buffer, sys.stdout.buffer, windows_reader())
    elif sys.platform == "linux" and args == ["read"]:
        print({b"D": "direct", b"P": "pinned", b"R": "repository"}[linux_read(3)])
    elif sys.platform == "linux" and len(args) == 2 and args[0] == "scan" and args[1] in map(str, range(1, 17)):
        sys.stdout.buffer.write(b"".join(linux_read(3 + i) for i in range(int(args[1]))))
    else:
        raise ValueError


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (KeyError, OSError, ValueError):
        sys.exit(1)

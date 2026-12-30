#!/usr/bin/env python3
"""Checks that a Windows installer is the build of a tag, and says whether it's signed.

The installer names its own version in its version resource, between two UTF-16 nulls. The whole
value has to match, as in the launcher (installer_is_version in lib.rs): the installer of
0.95.0-beta.3 also has "0.95.0" in it, and every launcher would refuse it as the update to 0.95.0.

Usage: tools/check-installer.py <tag> <setup.exe>
"""
import struct
import sys


def is_version(data, version):
    return f"\0{version}\0".encode("utf-16-le") in data


def is_signed(data):
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    opt = pe + 24
    dirs = opt + (112 if struct.unpack_from("<H", data, opt)[0] == 0x20B else 96)
    return struct.unpack_from("<I", data, dirs + 4 * 8 + 4)[0] != 0


def main():
    version = sys.argv[1].removeprefix("v")
    with open(sys.argv[2], "rb") as f:
        data = f.read()
    if not is_version(data, version):
        print(f"::error::The Windows installer isn't {version} inside: it's another build.")
        return 1
    if is_signed(data):
        print(f"The Windows installer is {version} and signed.")
    else:
        print("::warning::The Windows installer isn't signed yet. Sign it and upload it again under the same name before publishing.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

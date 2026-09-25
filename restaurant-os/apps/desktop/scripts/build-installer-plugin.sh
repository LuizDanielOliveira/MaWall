#!/usr/bin/env bash
# Builds assets/x86-unicode/MawallProgress.dll from installer/mawall-progress.c.
# Needs the i686 MinGW cross compiler (Debian/Ubuntu: gcc-mingw-w64-i686). Run by hand and
# commit the output; electron-builder picks the plugin up from assets/x86-unicode.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$here/assets/x86-unicode"
i686-w64-mingw32-gcc -DUNICODE -D_UNICODE -Os -s -shared -static-libgcc -Wall -Wextra -Werror \
  -o "$here/assets/x86-unicode/MawallProgress.dll" "$here/installer/mawall-progress.c" -luser32 -Wl,--kill-at,--no-insert-timestamp
echo "assets/x86-unicode/MawallProgress.dll $(wc -c < "$here/assets/x86-unicode/MawallProgress.dll") bytes"

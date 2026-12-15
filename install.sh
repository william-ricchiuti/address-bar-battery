#!/bin/bash
# Installs the Battery Theme helper for this computer (macOS or Linux).
#
# From a download or clone of the project:
#   bash install.sh              install
#   bash install.sh --uninstall  remove
#
# Without downloading anything first:
#   curl -fsSL https://raw.githubusercontent.com/william-ricchiuti/battery-theme/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/william-ricchiuti/battery-theme/main/install.sh | bash -s -- --uninstall
#
# The helper is a small script Firefox starts in the background to read the
# battery. It is installed for the current user only; no sudo needed.
# Windows: run host\windows\install.bat instead.

set -e

# Which revision the helper files are downloaded from. Release builds pin
# this to the release tag; between releases it follows main.
REF="main"
BASE_URL="${BATTERY_THEME_BASE_URL:-https://raw.githubusercontent.com/william-ricchiuti/battery-theme/$REF}"

# SHA-256 of every helper file this installer was released with. A download
# that does not match (a newer or half-updated main, a broken proxy, a
# different BASE_URL) stops the install before anything is written.
# Written by `node tools/pin-installer.js`; test/installer-pin.test.js fails
# when they no longer match the files in host/.
# BEGIN PINNED
PINNED="
mac/battery-host.sh db558ae89aaeac85bec88da6b05425b14d666d215b7c42554f99a6e1242328f6
mac/install.sh d40e776b3803639b4805081471c0f76b99cbe89fa9d7fb76312cafab61df1bc7
mac/uninstall.sh 9194b92bbd99123440284014c6637b7ae61e49a1cd7d67c76a6eedf6c9b125c3
linux/battery-host.sh 53d1075f57922d7b4be1bf1f6192a34ea23e55fd8b9ca990b3fc7639602e46cb
linux/install.sh 71906d60106febfbfabf8f6a08a013f15b27686c582c60bb3897e5ab06d6c064
linux/uninstall.sh 244e543862e36720ce7e83668d4949e2b6b09e5150d5f192f037996d8f3b185b
"
# END PINNED

case "${BATTERY_THEME_OS:-$(uname -s)}" in
    Darwin) platform=mac ;;
    Linux) platform=linux ;;
    *)
        echo "Unsupported system: $(uname -s). On Windows run host\\windows\\install.bat." >&2
        exit 1
        ;;
esac

case "${1:-}" in
    "") script=install.sh ;;
    --uninstall) script=uninstall.sh ;;
    *) echo "Usage: bash install.sh [--uninstall]" >&2; exit 2 ;;
esac

# Running from a copy of the project? Use the files next to this script.
self="${BASH_SOURCE[0]:-}"
if [ -n "$self" ] && [ -f "$self" ]; then
    here="$(cd "$(dirname "$self")" && pwd)"
    if [ -f "$here/host/$platform/$script" ]; then
        exec bash "$here/host/$platform/$script"
    fi
fi

# Otherwise (piped from curl) fetch just the helper files for this system.
if ! command -v curl >/dev/null 2>&1; then
    echo "curl is needed to download the helper. Install curl, or download the project and run install.sh from it." >&2
    exit 1
fi
sha256() {
    if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
    elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
    else return 1
    fi
}
tmp="$(mktemp -d "${TMPDIR:-/tmp}/battery-theme-install.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
for f in battery-host.sh install.sh uninstall.sh; do
    if ! curl -fsSL "$BASE_URL/host/$platform/$f" -o "$tmp/$f"; then
        echo "Could not download $BASE_URL/host/$platform/$f" >&2
        exit 1
    fi
    want="$(printf '%s\n' "$PINNED" | awk -v k="$platform/$f" '$1 == k { print $2 }')"
    if ! got="$(sha256 "$tmp/$f")"; then
        echo "Cannot check the download: neither sha256sum nor shasum is installed." >&2
        exit 1
    fi
    if [ -z "$want" ] || [ "$got" != "$want" ]; then
        echo "The downloaded $platform/$f does not match this installer, so nothing was installed." >&2
        echo "The project may be mid-update: try again in a few minutes, or download a release." >&2
        exit 1
    fi
done
bash "$tmp/$script"

#!/bin/bash
# Installs the Address Bar Battery helper for this computer (macOS or Linux).
#
# From a download or clone of the project:
#   bash install.sh              install
#   bash install.sh --uninstall  remove
#
# Without downloading anything first:
#   curl -fsSL https://raw.githubusercontent.com/william-ricchiuti/address-bar-battery/v2.0.0/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/william-ricchiuti/address-bar-battery/v2.0.0/install.sh | bash -s -- --uninstall
#
# The helper is a small script Firefox starts in the background to read the
# battery. It is installed for the current user only; no sudo needed.
# Windows: run host\windows\install.bat instead.

set -e

# Which revision the helper files are downloaded from: the release tag, the
# same one the extension's setup page and the README point at, so an install
# always gets the helper that was released with this version
# (test/release-pin.test.js keeps them in step with the manifest version).
REF="v2.0.0"
BASE_URL="${BATTERY_THEME_BASE_URL:-https://raw.githubusercontent.com/william-ricchiuti/address-bar-battery/$REF}"

# SHA-256 of every helper file this installer was released with. A download
# that does not match (a newer or half-updated main, a broken proxy, a
# different BASE_URL) stops the install before anything is written.
# Written by `node tools/pin-installer.js`; test/installer-pin.test.js fails
# when they no longer match the files at REF.
# BEGIN PINNED
PINNED="
mac/battery-host.sh f3a39d6ed5c0c1e5892ea1f14fbab37cc194d6cdb163dad08fa122cd09a26c9f
mac/install.sh 4f985ec3776f7e3a01759aa0b822071c4857554884657c08e915def92a3d2b1c
mac/uninstall.sh ce2ad49e79616002466cff09a581b5e9c82b63d31f2e997afa96cfa6af64acfb
linux/battery-host.sh 8b515ece24436ca20adfd620f8de6f1eca5a90b8a6748c41323e1b8fb6aa9aa6
linux/install.sh 0e7729a1c90ff046ac75ed7396c13abbe4a614f293580a6580f14af848b33386
linux/uninstall.sh aa4c1056b4d608be285f164e2bd83afbf3db5a2fc3e404e73a25425f5693b138
"
# END PINNED

# This script's own path; empty when it is piped into bash. Taken here because
# inside a function bash fills it in even then.
self="${BASH_SOURCE[0]:-}"

sha256() {
    if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
    elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
    else return 1
    fi
}

# Everything happens in main, called on the last line: when the download of
# this script is cut short, bash has nothing to run.
main() {
    local platform script here f want got
    if [ "$(id -u)" = 0 ] && [ "${SUDO_USER:-root}" != root ]; then
        echo "Please run this without sudo. The helper is installed for your own user only." >&2
        exit 1
    fi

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
}

{ main "$@"; }

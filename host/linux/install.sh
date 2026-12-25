#!/bin/bash
# Installs the Address Bar Battery native messaging host on Linux (per user, no sudo).
#   script   -> ~/.local/share/battery-theme/battery-host.sh
#   manifest -> ~/.mozilla/native-messaging-hosts/
#
# That is where a Firefox from your distribution's packages or from
# mozilla.org looks, and also where the desktop looks on behalf of a Snap
# Firefox (which cannot start a helper itself and asks the desktop portal to).
#
# A Flatpak Firefox (org.mozilla.firefox from Flathub) sees neither of those
# folders: its ~/.mozilla is really ~/.var/app/org.mozilla.firefox/.mozilla,
# and it starts the helper inside its own sandbox. When one is detected, a
# second copy of the script and manifest goes there:
#   ~/.var/app/org.mozilla.firefox/.mozilla/native-messaging-hosts/
# No sandbox permission is changed; reading the battery needs none.
#
# Safe to run again (to update) while Firefox is running: each file is
# written to a temporary file in the same folder and renamed into place, an
# existing file is only replaced if this project installed it (a plain file
# with our marker; never a symlink or someone else's file), and the installed
# helper is run once at the end as a check.

set -e
umask 022

# With sudo, HOME can be root's or files end up owned by root: the wrong place
# or the wrong owner either way.
if [ "$(id -u)" = 0 ] && [ "${SUDO_USER:-root}" != root ]; then
    echo "Please run this without sudo. The helper is installed for your own user only." >&2
    exit 1
fi

# data_home: where per-user program data goes. XDG_DATA_HOME counts only when it
# is an absolute path (the specification says to ignore any other), and not when
# it is the private folder of a Snap app: a terminal inside such an app (VS Code
# from the Snap store, say) points it at ~/snap/<app>/<revision>/, which goes
# away with an update of that app.
data_home() {
    case "${XDG_DATA_HOME:-}" in
        "$HOME"/snap/*|"$HOME"/.snap/*) printf '%s\n' "$HOME/.local/share" ;;
        /*) printf '%s\n' "$XDG_DATA_HOME" ;;
        *) printf '%s\n' "$HOME/.local/share" ;;
    esac
}

NAME="com.williamricchiuti.batterytheme"
FLATPAK_APP="org.mozilla.firefox"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST_DIR="$(data_home)/battery-theme"
MANIFEST_DIR="$HOME/.mozilla/native-messaging-hosts"
MANIFEST="$MANIFEST_DIR/$NAME.json"
# Flatpak keeps per-app data in ~/.var/app/<id> (not configurable).
FLATPAK_DATA="$HOME/.var/app/$FLATPAK_APP"
FLATPAK_DIR="$FLATPAK_DATA/.mozilla/native-messaging-hosts"

# Every version of our helper says this near the top; every manifest names us.
HELPER_MARK="battery theme native messaging host"
MANIFEST_MARK="\"name\": \"$NAME\""

# ours_or_absent <file> <marker>: true if nothing is there, or our own file is.
ours_or_absent() {
    [ -e "$1" ] || [ -L "$1" ] || return 0
    [ -f "$1" ] && [ ! -L "$1" ] && grep -qiF "$2" "$1"
}

# require_ours <file> <marker>: stops the install when someone else's file is there.
require_ours() {
    ours_or_absent "$1" "$2" && return 0
    echo "Not installing: $1 already exists and was not installed by Address Bar Battery" >&2
    echo "(or it is a link). Move it away and run this again." >&2
    exit 1
}

# put_file <source file, or - for stdin> <destination> <mode>
put_file() {
    local tmp
    tmp="$(mktemp "$(dirname "$2")/.battery-theme.XXXXXX")" || return 1
    if { if [ "$1" = - ]; then cat; else cat "$1"; fi; } >"$tmp" && chmod "$3" "$tmp" && mv -f "$tmp" "$2"; then
        return 0
    fi
    rm -f "$tmp"
    return 1
}

# self_check <helper>: runs it once (at most 10 s). 0 ok, 3 battery not
# readable right now (still installed), 4 the computer has no battery,
# anything else: the helper is broken.
self_check() {
    local out code pid
    out="$(mktemp "${TMPDIR:-/tmp}/battery-theme-check.XXXXXX")"
    "$1" --json >"$out" 2>&1 &
    pid=$!
    for _ in $(seq 1 100); do
        kill -0 "$pid" 2>/dev/null || break
        sleep 0.1
    done
    if kill -0 "$pid" 2>/dev/null; then
        kill "$pid" 2>/dev/null
        rm -f "$out"
        return 124
    fi
    code=0
    wait "$pid" || code=$?
    # Exit 0 must come with a v1 state, or it is not our helper working.
    if [ "$code" -eq 0 ]; then
        if ! grep -q '"v":1' "$out"; then code=2
        elif grep -q '"has_battery":false' "$out"; then code=4
        fi
    fi
    rm -f "$out"
    return "$code"
}

# install_host <script dir> <manifest dir>
install_host() {
    local script_dir="$1" manifest_dir="$2" escaped
    mkdir -p "$script_dir" "$manifest_dir"
    require_ours "$script_dir/battery-host.sh" "$HELPER_MARK"
    require_ours "$manifest_dir/$NAME.json" "$MANIFEST_MARK"
    put_file "$SCRIPT_DIR/battery-host.sh" "$script_dir/battery-host.sh" 755

    # JSON-escape the path (backslashes and double quotes).
    escaped="${script_dir//\\/\\\\}"
    escaped="${escaped//\"/\\\"}"
    put_file - "$manifest_dir/$NAME.json" 644 <<JSON
{
    "name": "$NAME",
    "description": "Native messaging host for Address Bar Battery extension",
    "path": "$escaped/battery-host.sh",
    "type": "stdio",
    "allowed_extensions": ["battery-theme@willy.dev"]
}
JSON
}

has_flatpak_firefox() {
    [ -d "$FLATPAK_DATA" ] && return 0
    command -v flatpak >/dev/null 2>&1 || return 1
    flatpak info "$FLATPAK_APP" >/dev/null 2>&1
}

has_snap_firefox() {
    [ -d "$HOME/snap/firefox" ] && return 0
    command -v snap >/dev/null 2>&1 || return 1
    snap list firefox >/dev/null 2>&1
}

install_host "$HOST_DIR" "$MANIFEST_DIR"
echo "Installed:"
echo "  Script:   $HOST_DIR/battery-host.sh"
echo "  Manifest: $MANIFEST"

if has_flatpak_firefox; then
    install_host "$FLATPAK_DIR" "$FLATPAK_DIR"
    echo ""
    echo "Flatpak Firefox found, so a second copy was installed where it looks:"
    echo "  Script:   $FLATPAK_DIR/battery-host.sh"
    echo "  Manifest: $FLATPAK_DIR/$NAME.json"
    echo "  The helper runs inside Firefox's sandbox. It can read the battery"
    echo "  there, and no Flatpak permission was changed or is needed. It cannot"
    echo "  see the desktop's power-saver setting from in there; light and dark"
    echo "  still follow the system, because Firefox itself reports that."
fi

if has_snap_firefox; then
    echo ""
    echo "Snap Firefox found. Nothing extra was installed for it: a Snap Firefox"
    echo "  cannot start the helper itself and instead asks the desktop to start"
    echo "  it from the regular location above."
    echo "  - The first time, a dialog may ask whether Address Bar Battery may launch"
    echo "    $NAME. Choose Allow."
    echo "    (Ubuntu 22.04 to 25.10 ask once; 26.04 is not expected to ask.)"
    echo "  - This relies on Ubuntu's desktop portal (xdg-desktop-portal, there"
    echo "    by default on Ubuntu desktops from 22.04). On other systems a Snap"
    echo "    Firefox may not be able to start the helper at all."
    echo "  - This project has not tested Snap Firefox. If the popup still says"
    echo "    the helper is not connected, use a Firefox from mozilla.org."
fi

echo ""
check=0
self_check "$HOST_DIR/battery-host.sh" || check=$?
case "$check" in
    0) echo "Check: the helper runs and reads the battery." ;;
    4) echo "Check: the helper runs, but this computer reports no battery. Firefox will keep your own theme." ;;
    3) echo "Check: the helper runs, but could not read the battery right now. Firefox will show 'helper not connected' until it can." ;;
    *)
        echo "Check failed: the installed helper did not run properly (code $check)." >&2
        exit 1
        ;;
esac

echo ""
echo "Done. Open the Address Bar Battery popup in Firefox and choose Try again."

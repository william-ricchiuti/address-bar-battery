#!/bin/bash
# Install script for the Address Bar Battery native messaging host on macOS.
# Copies the host script to the Firefox native messaging hosts directory and
# writes the manifest that tells Firefox where it is.
#
# Safe to run again (to update) while Firefox is running:
#   - each file is written to a temporary file in the same folder and then
#     renamed into place, so a running helper keeps its own copy and an
#     interrupted install never leaves half a file;
#   - an existing file is only replaced if this project installed it (a plain
#     file with our marker in it); a symlink or someone else's file of the
#     same name is left alone and the install stops;
#   - the installed helper is run once at the end as a check.

set -e
umask 022

# With sudo, HOME can be root's or files end up owned by root: the wrong place
# or the wrong owner either way.
if [ "$(id -u)" = 0 ] && [ "${SUDO_USER:-root}" != root ]; then
    echo "Please run this without sudo. The helper is installed for your own user only." >&2
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="$HOME/Library/Application Support/Mozilla/NativeMessagingHosts"
NAME="com.williamricchiuti.batterytheme"
HELPER="$DEST_DIR/battery-host.sh"
MANIFEST_DEST="$DEST_DIR/$NAME.json"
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

echo "Installing Address Bar Battery native messaging host..."

mkdir -p "$DEST_DIR"
require_ours "$HELPER" "$HELPER_MARK"
require_ours "$MANIFEST_DEST" "$MANIFEST_MARK"

put_file "$SCRIPT_DIR/battery-host.sh" "$HELPER" 755

# JSON-escape the path (backslashes and double quotes).
escaped="${DEST_DIR//\\/\\\\}"
escaped="${escaped//\"/\\\"}"
put_file - "$MANIFEST_DEST" 644 <<JSON
{
    "name": "$NAME",
    "description": "Native messaging host for Address Bar Battery extension",
    "path": "$escaped/battery-host.sh",
    "type": "stdio",
    "allowed_extensions": ["battery-theme@willy.dev"]
}
JSON

echo "Installed:"
echo "  Script:   $HELPER"
echo "  Manifest: $MANIFEST_DEST"
echo ""

check=0
self_check "$HELPER" || check=$?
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

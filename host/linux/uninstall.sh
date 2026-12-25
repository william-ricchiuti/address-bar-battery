#!/bin/bash
# Removes the Address Bar Battery native messaging host installed by install.sh:
# the regular copy and, if there is one, the copy made for a Flatpak Firefox.
# Nothing else in those folders is touched.

# With sudo, HOME can be root's or files end up owned by root: the wrong place
# or the wrong owner either way.
if [ "$(id -u)" = 0 ] && [ "${SUDO_USER:-root}" != root ]; then
    echo "Please run this without sudo. The helper was installed for your own user only." >&2
    exit 1
fi

NAME="com.williamricchiuti.batterytheme"
MANIFEST="$HOME/.mozilla/native-messaging-hosts/$NAME.json"
# Everywhere this or an earlier installer may have put the helper: the usual
# place, and wherever XDG_DATA_HOME points (earlier installers followed it even
# into a Snap app's private folder, or as a relative path).
dirs=("$HOME/.local/share/battery-theme")
[ -n "${XDG_DATA_HOME:-}" ] && dirs+=("$XDG_DATA_HOME/battery-theme")
# Our own manifest says where the helper really went: XDG_DATA_HOME may have
# been different when it was installed. (Undo the installer's JSON escaping.)
if [ -f "$MANIFEST" ] && [ ! -L "$MANIFEST" ] && grep -qF "\"name\": \"$NAME\"" "$MANIFEST"; then
    installed="$(sed -n 's/^ *"path": "\(.*\)\/battery-host\.sh",$/\1/p' "$MANIFEST" | sed 's/\\\(["\\]\)/\1/g')"
    case "$installed" in /*/battery-theme) dirs+=("$installed") ;; esac
fi
FLATPAK_DIR="$HOME/.var/app/org.mozilla.firefox/.mozilla/native-messaging-hosts"

files=("${dirs[@]/%//battery-host.sh}" "$MANIFEST" "$FLATPAK_DIR/battery-host.sh" "$FLATPAK_DIR/$NAME.json")
failed=0
seen=$'\n'
for f in "${files[@]}"; do
    case "$seen" in *$'\n'"$f"$'\n'*) continue ;; esac # the same place twice
    seen="$seen$f"$'\n'
    [ -e "$f" ] || [ -L "$f" ] || continue
    case "$f" in *.json) mark="\"name\": \"com.williamricchiuti.batterytheme\"" ;; *) mark="battery theme native messaging host" ;; esac
    # Only what this project installed: a plain file with our marker in it.
    if [ -f "$f" ] && [ ! -L "$f" ] && grep -qiF "$mark" "$f"; then
        if rm -f "$f" && [ ! -e "$f" ]; then
            echo "Removed $f"
        else
            echo "Could not remove $f" >&2
            failed=1
        fi
    else
        echo "Left alone: $f (not installed by Address Bar Battery, or a link)"
    fi
done
rmdir "${dirs[@]}" 2>/dev/null || true
if [ "$failed" = 1 ]; then
    echo "Not everything could be removed. See the messages above." >&2
    exit 1
fi
echo "Done."

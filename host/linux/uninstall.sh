#!/bin/bash
# Removes the Address Bar Battery native messaging host installed by install.sh:
# the regular copy and, if there is one, the copy made for a Flatpak Firefox.
# Nothing else in those folders is touched.

NAME="com.williamricchiuti.batterytheme"
MANIFEST="$HOME/.mozilla/native-messaging-hosts/$NAME.json"
HOST_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/battery-theme"
INSTALLED_DIR="$HOST_DIR"
# Our own manifest says where the helper really went: XDG_DATA_HOME may have
# been different when it was installed. (Undo the installer's JSON escaping.)
if [ -f "$MANIFEST" ] && [ ! -L "$MANIFEST" ] && grep -qF "\"name\": \"$NAME\"" "$MANIFEST"; then
    installed="$(sed -n 's/^ *"path": "\(.*\)\/battery-host\.sh",$/\1/p' "$MANIFEST" | sed 's/\\\(["\\]\)/\1/g')"
    case "$installed" in /*/battery-theme) INSTALLED_DIR="$installed" ;; esac
fi
FLATPAK_DIR="$HOME/.var/app/org.mozilla.firefox/.mozilla/native-messaging-hosts"

files=("$HOST_DIR/battery-host.sh" "$MANIFEST" "$FLATPAK_DIR/battery-host.sh" "$FLATPAK_DIR/$NAME.json")
[ "$INSTALLED_DIR" = "$HOST_DIR" ] || files=("$INSTALLED_DIR/battery-host.sh" "${files[@]}")
for f in "${files[@]}"; do
    [ -e "$f" ] || [ -L "$f" ] || continue
    case "$f" in *.json) mark="\"name\": \"com.williamricchiuti.batterytheme\"" ;; *) mark="battery theme native messaging host" ;; esac
    # Only what this project installed: a plain file with our marker in it.
    if [ -f "$f" ] && [ ! -L "$f" ] && grep -qiF "$mark" "$f"; then
        rm -f "$f"
        echo "Removed $f"
    else
        echo "Left alone: $f (not installed by Address Bar Battery, or a link)"
    fi
done
rmdir "$INSTALLED_DIR" "$HOST_DIR" 2>/dev/null || true
echo "Done."

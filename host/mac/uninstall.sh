#!/bin/bash
# Removes the Address Bar Battery native messaging host installed by install.sh.
# Firefox stops the running host by itself when the extension is removed or
# the browser quits. Only files this project installed are removed.

DEST_DIR="$HOME/Library/Application Support/Mozilla/NativeMessagingHosts"

for f in "$DEST_DIR/battery-host.sh" "$DEST_DIR/com.williamricchiuti.batterytheme.json"; do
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
echo "Done."

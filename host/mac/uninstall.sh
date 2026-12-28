#!/bin/bash
# Removes the Address Bar Battery native messaging host installed by install.sh.
# Firefox stops the running host by itself when the extension is removed or
# the browser quits. Only files this project installed are removed.

# With sudo, HOME can be root's or files end up owned by root: the wrong place
# or the wrong owner either way.
if [ "$(id -u)" = 0 ] && [ "${SUDO_USER:-root}" != root ]; then
    echo "Please run this without sudo. The helper was installed for your own user only." >&2
    exit 1
fi

DEST_DIR="$HOME/Library/Application Support/Mozilla/NativeMessagingHosts"
failed=0

for f in "$DEST_DIR/battery-host.sh" "$DEST_DIR/com.williamricchiuti.batterytheme.json"; do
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
if [ "$failed" = 1 ]; then
    echo "Not everything could be removed. See the messages above." >&2
    exit 1
fi
echo "Done."

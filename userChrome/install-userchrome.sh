#!/bin/bash
# Installs (or removes) the optional Address Bar Battery tab outlines in a Firefox
# profile on macOS or Linux.
#
#   install-userchrome.sh                    install into the profile Firefox uses
#   install-userchrome.sh --all              install into the profile of every installed Firefox
#   install-userchrome.sh --profile <dir>    install into a specific profile
#   install-userchrome.sh --list             show the profiles it can see
#   install-userchrome.sh --uninstall [--all | --profile <dir>]
#
# It never overwrites your userChrome.css. The styles go into
# chrome/battery-theme.css and one @import line is added to userChrome.css
# (a timestamped backup is made first if that file already exists). If your
# userChrome.css is a link, the file it points to is changed; the link stays.
#
# You still have to enable the pref once and restart Firefox:
#   about:config -> toolkit.legacyUserProfileCustomizations.stylesheets = true

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -n "${BATTERY_THEME_FIREFOX_DIR:-}" ]; then
    FIREFOX_DIR="$BATTERY_THEME_FIREFOX_DIR"
elif [ "$(uname -s)" = Darwin ]; then
    FIREFOX_DIR="$HOME/Library/Application Support/Firefox"
else
    # Regular packages first, then Snap and Flatpak, which keep their own copy.
    # Since Firefox 147 new profiles go under ~/.config, unless ~/.mozilla/firefox
    # was already there.
    FIREFOX_DIR="$HOME/.mozilla/firefox"
    for d in "$HOME/.mozilla/firefox" "${XDG_CONFIG_HOME:-$HOME/.config}/mozilla/firefox" "$HOME/snap/firefox/common/.mozilla/firefox" \
        "$HOME/.var/app/org.mozilla.firefox/.mozilla/firefox"; do
        if [ -f "$d/profiles.ini" ]; then FIREFOX_DIR="$d"; break; fi
    done
fi
INI="$FIREFOX_DIR/profiles.ini"
OLD_MARK='Battery Theme — userChrome.css' # first line of the stylesheet the old installer wrote
IMPORT_LINE='@import "battery-theme.css"; /* Address Bar Battery */'

action=install
profile=""
all=0
while [ $# -gt 0 ]; do
    case "$1" in
        --profile)
            if [ $# -lt 2 ]; then echo "--profile needs a folder" >&2; exit 2; fi
            profile="$2"; shift 2 ;;
        --all) all=1; shift ;;
        --uninstall) action=uninstall; shift ;;
        --list) action=list; shift ;;
        -h|--help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "Unknown option: $1" >&2; exit 2 ;;
    esac
done

# Prints one line per profile from profiles.ini: "<kind><TAB><absolute path>"
#   kind I  the profile an installed Firefox starts with (its [Install...] section).
#           This is what matters: a machine with Firefox and Developer Edition
#           has one of these each.
#   kind D  marked Default=1 in its [Profile...] section. On current Firefox
#           that is often an old, unused profile, so it only counts when no
#           [Install...] section names an existing profile.
#   kind -  any other profile
list_profiles() {
    [ -f "$INI" ] || return 0
    awk -v base="$FIREFOX_DIR" '
        function abs(p, rel) { return (rel != "0") ? base "/" p : p }
        function flush() {
            if (section == "profile" && path != "") {
                paths[++n] = abs(path, relative); legacy[n] = isdefault
            }
        }
        { sub(/\r$/, "") }
        /^\[/ {
            flush()
            section = ($0 ~ /^\[Profile/) ? "profile" : ($0 ~ /^\[Install/) ? "install" : "other"
            path = ""; relative = "1"; isdefault = "0"; next
        }
        section == "profile" && /^Path=/ { path = substr($0, 6) }
        section == "profile" && /^IsRelative=/ { relative = substr($0, 12) }
        section == "profile" && /^Default=1$/ { isdefault = "1" }
        # An install names its profile by the same Path string the profile uses.
        section == "install" && /^Default=/ { used[substr($0, 9)] = 1 }
        END {
            flush()
            matched = 0
            for (i = 1; i <= n; i++) {
                kind[i] = "-"
                for (u in used) if (paths[i] == abs(u, "1") || paths[i] == u) { kind[i] = "I"; matched++ }
            }
            for (i = 1; i <= n; i++) {
                # Default=1 only counts when no install points at a profile that exists.
                if (matched == 0 && legacy[i] == "1") kind[i] = "D"
                print kind[i] "\t" paths[i]
            }
        }
    ' "$INI"
}

TAB="$(printf '\t')"

if [ "$action" = list ]; then
    found="$(list_profiles)"
    if [ -z "$found" ]; then
        echo "No Firefox profiles found in: $INI"
        exit 1
    fi
    printf '%s\n' "$found" | while IFS="$TAB" read -r kind path; do
        case "$kind" in
            I) echo "$path  (in use by an installed Firefox)" ;;
            D) echo "$path  (default)" ;;
            *) echo "$path" ;;
        esac
    done
    exit 0
fi

# Which profile(s) to work on, one path per line.
if [ -n "$profile" ]; then
    targets="$profile"
else
    found="$(list_profiles)"
    count="$(printf '%s' "$found" | grep -c . || true)"
    chosen="$(printf '%s\n' "$found" | grep "^[ID]$TAB" | cut -f2- || true)"
    chosen_count="$(printf '%s' "$chosen" | grep -c . || true)"
    if [ "$count" = 0 ]; then
        echo "No Firefox profiles found in: $INI" >&2
        echo "Pass the profile folder yourself: --profile <dir>  (see about:support -> Profile Folder)" >&2
        exit 1
    elif [ "$count" = 1 ]; then
        targets="$(printf '%s\n' "$found" | cut -f2-)"
    elif [ "$chosen_count" = 1 ] || { [ "$all" = 1 ] && [ "$chosen_count" -gt 1 ]; }; then
        targets="$chosen"
    elif [ "$chosen_count" -gt 1 ]; then
        echo "More than one Firefox is installed here (for example Firefox and Developer Edition)," >&2
        echo "each with its own profile:" >&2
        printf '%s\n' "$chosen" | sed 's/^/  /' >&2
        echo "Use --all for all of them, or pick one with: --profile <dir>" >&2
        echo "(about:support -> Profile Folder shows the one a running Firefox uses)" >&2
        exit 1
    else
        echo "Several Firefox profiles exist and none is clearly the one in use:" >&2
        printf '%s\n' "$found" | cut -f2- | sed 's/^/  /' >&2
        echo "Choose one with: --profile <dir>  (about:support -> Profile Folder shows the one in use)" >&2
        exit 1
    fi
fi

# css <task> <file>: looks at a userChrome.css line by line, knowing which parts
# are inside comments.
#   active  succeeds if the file imports battery-theme.css (not commented out)
#   ours    succeeds if one of the lines is an import this project gave out:
#           the current one, the older one, or the bare line in the manual steps
#   strip   prints the file without those lines, otherwise byte for byte
# LC_ALL=C: plain bytes, so a file in any encoding passes through unchanged.
css() {
    local eol=1
    [ "$(tail -c 1 "$2" | od -An -tx1 | tr -d ' \n')" = 0a ] || eol=0
    LC_ALL=C awk -v task="$1" -v eol="$eol" '
        function put(s) { printf "%s%s", (n++ ? "\n" : ""), s }
        # The line without its comments; "inside" carries over to the next line.
        function code(s,   out, i) {
            out = ""
            while (s != "") {
                i = index(s, inside ? "*/" : "/*")
                if (!i) return inside ? out : out s
                if (!inside) out = out " " substr(s, 1, i - 1)
                s = substr(s, i + 2)
                inside = !inside
            }
            return out
        }
        {
            mark = ""; line = $0
            if (NR == 1 && substr(line, 1, 3) == "\357\273\277") { mark = substr(line, 1, 3); line = substr(line, 4) }
            bare = line
            gsub(/^[ \t]+|[ \t\r]+$/, "", bare)
            mine = !inside && (bare == "@import \"battery-theme.css\";" ||
                bare == "@import \"battery-theme.css\"; /* Address Bar Battery */" ||
                bare == "@import \"battery-theme.css\"; /* Battery Theme */")
            if (code(line) ~ /@import[ \t]*(url\([ \t]*)?["\047]?(\.\/)?battery-theme\.css/) active = 1
            if (mine) { ours = 1; if (mark != "") bom = mark }
            else if (task == "strip") { put(bom mark line); bom = "" }
        }
        END { if (task == "strip") printf "%s%s", bom, (n && eol ? "\n" : ""); if (task == "active") exit !active; if (task == "ours") exit !ours }
    ' "$2"
}

# write_user_chrome: replaces the contents of userChrome.css with stdin. It
# writes into the existing file, so a link stays a link and the permissions
# stay as they were. The backup is already made at this point.
write_user_chrome() {
    local new
    new="$(mktemp "${TMPDIR:-/tmp}/battery-theme-css.XXXXXX")" || return 1
    if cat > "$new" && cat "$new" > "$USER_CHROME"; then
        rm -f "$new"
        return 0
    fi
    rm -f "$new"
    echo "Could not write $USER_CHROME" >&2
    return 1
}

backup_user_chrome() {
    local base backup n=1
    base="$USER_CHROME.backup-$(date +%Y%m%d-%H%M%S)"
    backup="$base"
    while [ -e "$backup" ] || [ -L "$backup" ]; do
        n=$((n + 1))
        backup="$base-$n"
    done
    cp "$USER_CHROME" "$backup"
    echo "Backed up your userChrome.css to:"
    echo "  $backup"
}

do_profile() {
profile="$1"
if [ ! -d "$profile" ]; then
    echo "Profile folder does not exist: $profile" >&2
    exit 1
fi

CHROME_DIR="$profile/chrome"
USER_CHROME="$CHROME_DIR/userChrome.css"
OURS="$CHROME_DIR/battery-theme.css"

if [ "$action" = uninstall ]; then
    if [ -f "$USER_CHROME" ] && grep -qF "$OLD_MARK" "$USER_CHROME"; then
        # The old installer copied its whole stylesheet here.
        backup_user_chrome
        if [ -L "$USER_CHROME" ]; then
            : > "$USER_CHROME"
            echo "Emptied the file $USER_CHROME points to"
        else
            rm -f "$USER_CHROME"
            echo "Removed $USER_CHROME"
        fi
    elif [ -f "$USER_CHROME" ] && css ours "$USER_CHROME"; then
        backup_user_chrome
        rest="$(mktemp "${TMPDIR:-/tmp}/battery-theme-css.XXXXXX")"
        css strip "$USER_CHROME" > "$rest" || { rm -f "$rest"; echo "Could not read $USER_CHROME" >&2; exit 1; }
        if [ ! -s "$rest" ] && [ ! -L "$USER_CHROME" ]; then
            rm -f "$USER_CHROME" # it held nothing but our line
        else
            write_user_chrome < "$rest"
        fi
        rm -f "$rest"
        echo "Removed the Address Bar Battery @import from userChrome.css"
    fi
    if [ -f "$USER_CHROME" ] && css active "$USER_CHROME"; then
        echo "Your userChrome.css still imports battery-theme.css in a line this script did not write."
        echo "It does nothing without that file; remove it yourself if you like."
    fi
    if [ -L "$OURS" ]; then
        echo "Left alone: $OURS (a link)"
    elif [ -f "$OURS" ]; then
        rm -f "$OURS"
        echo "Removed $OURS"
    fi
    return 0
fi

mkdir -p "$CHROME_DIR"
cp "$SCRIPT_DIR/battery-theme.css" "$OURS"

if [ ! -f "$USER_CHROME" ]; then
    printf '%s\n' "$IMPORT_LINE" > "$USER_CHROME"
elif grep -qF "$OLD_MARK" "$USER_CHROME"; then
    # Left behind by the old installer, which copied its whole stylesheet here.
    backup_user_chrome
    printf '%s\n' "$IMPORT_LINE" | write_user_chrome
elif ! css active "$USER_CHROME"; then
    # Someone else's userChrome.css: keep it, just add our import at the top
    # (@import rules have to come before any other rule). A byte order mark
    # only works as the very first thing in the file, so it stays there.
    backup_user_chrome
    if [ "$(head -c 3 "$USER_CHROME" | od -An -tx1 | tr -d ' \n')" = efbbbf ]; then
        { printf '\357\273\277%s\n' "$IMPORT_LINE"; tail -c +4 "$USER_CHROME"; } | write_user_chrome
    else
        { printf '%s\n' "$IMPORT_LINE"; cat "$USER_CHROME"; } | write_user_chrome
    fi
fi

echo "Installed tab outlines into:"
echo "  $OURS"
}

# Check every target before touching any of them.
printf '%s\n' "$targets" | while IFS= read -r p; do
    if [ ! -d "$p" ]; then
        echo "Profile folder does not exist: $p" >&2
        exit 1
    fi
    [ "$action" = install ] || continue
    if [ -L "$p/chrome/userChrome.css" ] && [ ! -e "$p/chrome/userChrome.css" ]; then
        echo "Nothing installed: $p/chrome/userChrome.css is a link to a file that does not exist." >&2
        echo "Create that file, or remove the link, and run this again." >&2
        exit 1
    fi
    if [ -L "$p/chrome/battery-theme.css" ]; then
        echo "Nothing installed: $p/chrome/battery-theme.css is a link, and this script does not write through it." >&2
        echo "Move it away and run this again." >&2
        exit 1
    fi
done
if [ "$action" = uninstall ]; then
    found_ours="$(printf '%s\n' "$targets" | while IFS= read -r p; do
        if [ -f "$p/chrome/battery-theme.css" ] || grep -qsF -e 'battery-theme.css' -e "$OLD_MARK" "$p/chrome/userChrome.css"; then echo yes; fi
    done)"
    if [ -z "$found_ours" ]; then
        echo "No tab outlines found in:"
        printf '%s\n' "$targets" | sed 's/^/  /'
        echo "If they are in another profile, name it: --uninstall --profile <dir>  (about:support -> Profile Folder)"
        exit 0
    fi
fi
printf '%s\n' "$targets" | while IFS= read -r p; do
    do_profile "$p"
done

if [ "$action" = uninstall ]; then
    echo "Done. Restart Firefox."
else
    echo ""
    echo "Still to do (once):"
    echo "  1. about:config -> toolkit.legacyUserProfileCustomizations.stylesheets = true"
    echo "  2. Restart Firefox"
fi

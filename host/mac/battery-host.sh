#!/bin/bash
# Battery Theme native messaging host for macOS (works with the stock bash 3.2).
# (Address Bar Battery. The line above is how the installers recognise this
# file as their own, in every version: keep it as it is.)
#
# Event-driven: `pmset -g pslog` prints a line whenever the power source
# changes (plug/unplug, percentage tick, sleep/wake). Each such line triggers
# a fresh state read, so a charger change reaches Firefox within a second.
# A slow heartbeat ($BATTERY_THEME_HEARTBEAT, default 60s) also re-reads the
# state to catch things pslog does not report (Low Power Mode, light/dark).
#
# A message is written when the state changes, and the unchanged state is
# re-sent at least every $HEARTBEAT seconds, so the extension can tell a quiet
# helper from a stuck one. Messages use the native-messaging framing: 32-bit
# little-endian length, then UTF-8 JSON.
#
# Message shape (protocol v1):
#   {"v":1,"has_battery":true,"percentage":78,"on_ac":false,"charging":false,
#    "charged":false,"minutes_remaining":192,"low_power":false,"dark":true,
#    "hb":60}
# minutes_remaining is null when macOS has no estimate. hb is the heartbeat
# in seconds (an addition within v1: older extensions ignore it). On a
# machine with no battery: {"v":1,"has_battery":false,...} with percentage
# null.
#
# "No battery" is only reported when pmset positively says so (it names the
# power source and lists no internal battery). Output that cannot be read is
# never turned into "no battery": that reading is skipped and the last one
# stands, and after $MAX_FAILURES unreadable reads in a row the helper exits,
# so the extension shows "helper not connected" instead of a wrong state.
#
# The host exits when Firefox closes stdin.

HEARTBEAT="${BATTERY_THEME_HEARTBEAT:-60}"
case "$HEARTBEAT" in ''|*[!0-9]*|0) HEARTBEAT=60 ;; esac
MAX_FAILURES=3

emit() {
    local message="$1"
    local n
    LC_ALL=C n=${#message}
    # shellcheck disable=SC2059  # the format string is the four length bytes, built on purpose
    printf "\\x$(printf '%02x' $((n & 0xFF)))\\x$(printf '%02x' $(((n >> 8) & 0xFF)))\\x$(printf '%02x' $(((n >> 16) & 0xFF)))\\x$(printf '%02x' $(((n >> 24) & 0xFF)))"
    printf '%s' "$message"
}

RE_PCT='([0-9]+)%'
RE_TIME='([0-9]+):([0-9]+) remaining'

read_state() {
    local out line
    local has_battery=false percentage=null on_ac=false charging=false charged=false
    local minutes=null low_power=false dark=false

    out="$(pmset -g batt 2>/dev/null)"
    line="$(printf '%s\n' "$out" | grep -m1 'InternalBattery')"

    case "$out" in *"'AC Power'"*) on_ac=true ;; esac

    # Returns 1 (and prints nothing) when the output cannot be read.
    case "$out" in *"Now drawing from '"*) ;; *) return 1 ;; esac
    if [ -n "$line" ]; then
        [[ $line =~ $RE_PCT ]] || return 1
    else
        # No internal battery listed. That is a desktop Mac (or one on a UPS)
        # only if the power source is not the battery itself.
        case "$out" in *"'Battery Power'"*) return 1 ;; esac
    fi

    if [ -n "$line" ]; then
        has_battery=true
        percentage="${BASH_REMATCH[1]}"
        case "$line" in
            *"not charging"*|*"discharging"*) ;;
            *"finishing charge"*|*"; charging"*) charging=true ;;
            *"; charged"*) charged=true ;;
        esac
        if [[ $line =~ $RE_TIME ]]; then
            minutes=$((10#${BASH_REMATCH[1]} * 60 + 10#${BASH_REMATCH[2]}))
            # "0:00 remaining" means "still estimating" / "full", not zero minutes.
            [ "$minutes" -eq 0 ] && minutes=null
        fi
    fi

    # Macs with a High Power Mode list one setting, powermode: 0 automatic,
    # 1 low, 2 high. Others list lowpowermode: 0 or 1.
    if pmset -g 2>/dev/null | grep -qE '(^|[[:space:]])(low)?powermode[[:space:]]+1([^0-9]|$)'; then
        low_power=true
    fi
    if [ "$(defaults read -g AppleInterfaceStyle 2>/dev/null)" = "Dark" ]; then
        dark=true
    fi

    printf '{"v":1,"has_battery":%s,"percentage":%s,"on_ac":%s,"charging":%s,"charged":%s,"minutes_remaining":%s,"low_power":%s,"dark":%s,"hb":%s}' \
        "$has_battery" "$percentage" "$on_ac" "$charging" "$charged" "$minutes" "$low_power" "$dark" "$HEARTBEAT"
}

# True when the unchanged state is due again. SECONDS follows the system clock,
# so it can jump back (and below zero) when the clock is corrected; that counts
# as due, or nothing would be sent until the clock had caught up.
heartbeat_due() {
    [ $((SECONDS - last_sent)) -ge "$HEARTBEAT" ] || [ "$SECONDS" -lt "$last_sent" ]
}

# Sends the state if it changed or the heartbeat is due. Returns 1 when the
# state could not be read; nothing is sent then and the last reading stands.
last_state=""
last_sent=0
failures=0
send_state() {
    local msg
    if ! msg="$(read_state)"; then
        failures=$((failures + 1))
        return 1
    fi
    failures=0
    if [ "$msg" != "$last_state" ] || heartbeat_due; then
        emit "$msg"
        last_state="$msg"
        last_sent=$SECONDS
    fi
}

# --once: print one framed message and exit (used by tests and for debugging).
# --json: print the bare JSON state and exit. Both exit 3, printing nothing,
# when the state cannot be read.
if [ "$1" = "--once" ]; then
    send_state || exit 3
    exit 0
fi
if [ "$1" = "--json" ]; then
    read_state || exit 3
    echo
    exit 0
fi

# First reading goes out immediately. If pmset cannot be read, try a couple
# more times, then give up rather than report something made up.
until send_state; do
    if [ "$failures" -ge "$MAX_FAILURES" ]; then
        echo "battery-host: could not read the battery state from pmset" >&2
        exit 1
    fi
    sleep 1
done

# Power-source events arrive through a FIFO so the loop below can time out
# (heartbeat) while waiting for the next one.
tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/battery-theme.XXXXXX")"
fifo="$tmp_dir/pslog"
mkfifo "$fifo"

# Event loop, in the background. The main process stays in the foreground
# reading stdin (below): that is the arrangement Firefox reliably keeps open.
#
# If Firefox crashes or is force-quit, stdin is not always closed (another
# process can still hold the pipe), so the loop also checks that the process
# that started us is still there and shuts everything down if it is not.
main_pid=$$
browser_pid=$PPID
(
    pmset -g pslog >"$fifo" 2>/dev/null &
    pmset_pid=$!
    sleep_pid=""
    trap 'kill "$pmset_pid" ${sleep_pid:+"$sleep_pid"} 2>/dev/null; exit 0' TERM INT HUP PIPE
    exec 4<"$fifo"

    while :; do
        if ! kill -0 "$browser_pid" 2>/dev/null; then
            kill "$pmset_pid" 2>/dev/null
            rm -rf "$tmp_dir"
            # Ends the main process's `cat` (and this loop), which lets the
            # main process run its normal cleanup and exit.
            pkill -P "$main_pid" 2>/dev/null
            exit 0
        fi
        waiting_since=$SECONDS
        if read -r -t "$HEARTBEAT" -u 4 line; then
            case "$line" in
                *"Now drawing"*)
                    # The battery's own line follows at once: take both as one
                    # event, so the state is read once and not twice.
                    read -r -t 1 -u 4 _ || true
                    send_state
                    ;;
                *InternalBattery*) send_state ;;
                *) heartbeat_due && send_state ;;
            esac
        else
            # Heartbeat timeout, or pslog went away. If it went away, fall
            # back to plain polling instead of spinning on EOF. A read that
            # failed before its time was up is EOF too, even if the process
            # still looks alive.
            if ! kill -0 "$pmset_pid" 2>/dev/null || [ $((SECONDS - waiting_since)) -lt "$HEARTBEAT" ]; then
                sleep "$HEARTBEAT" &
                sleep_pid=$!
                wait "$sleep_pid"
                sleep_pid=""
            fi
            send_state
        fi
        if [ "$failures" -ge "$MAX_FAILURES" ]; then
            # Unreadable for a while: stop, so the extension stops showing
            # the last reading and says the helper is not connected.
            echo "battery-host: battery state unreadable $failures times in a row, exiting" >&2
            kill "$pmset_pid" 2>/dev/null
            rm -rf "$tmp_dir"
            pkill -P "$main_pid" 2>/dev/null
            exit 0
        fi
    done
) </dev/null &
loop_pid=$!

cleanup() {
    trap - EXIT
    kill "$loop_pid" 2>/dev/null
    wait "$loop_pid" 2>/dev/null
    rm -rf "$tmp_dir"
    exit 0
}
trap cleanup EXIT TERM INT HUP

# Block until Firefox closes stdin (EOF), discarding anything it sends.
cat >/dev/null 2>&1
cleanup

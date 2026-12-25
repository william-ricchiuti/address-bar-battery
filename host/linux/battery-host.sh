#!/bin/bash
# Battery Theme native messaging host for Linux.
# (Address Bar Battery. The line above is how the installers recognise this
# file as their own, in every version: keep it as it is.)
#
# Reads the battery from sysfs (/sys/class/power_supply), which needs no
# extra packages. sysfs cannot notify a shell script of changes, so this
# polls every $BATTERY_THEME_POLL seconds (default 5). A poll is a handful of
# small file reads with no process spawned, so it costs next to nothing. A
# message is written when the state changes, and the unchanged state is
# re-sent at least every $BATTERY_THEME_HEARTBEAT seconds (default 60; sent
# as "hb"), so the extension can tell a quiet helper from a stuck one.
#
# "No battery" is only reported when sysfs is readable and lists no laptop
# battery. A laptop battery whose level cannot be read, or a sysfs that is not
# there, is never turned into "no battery": that reading is skipped and the
# last one stands, and after $MAX_FAILURES unreadable polls in a row the helper
# exits, so the extension shows "helper not connected" instead.
#
# Light/dark (gsettings) and power-saver mode (powerprofilesctl) do spawn a
# process, so they are refreshed once a minute instead. Both are optional, both
# ask another program over D-Bus, and either can hang: the first reading goes
# out before they are asked, and each gets two seconds at most.
#
# Message format: see host/mac/battery-host.sh (protocol v1, identical).
# The host exits when Firefox closes stdin.

SYSFS="${BATTERY_THEME_SYSFS:-/sys/class/power_supply}"
POLL="${BATTERY_THEME_POLL:-5}"
SLOW_EVERY=12 # refresh dark / low-power every this many polls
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

# First line of a file, or empty. No subprocess.
read_file() {
    REPLY=""
    [ -r "$1" ] && IFS= read -r REPLY <"$1"
}

is_uint() {
    case "$1" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac
}

# Runs a command for at most two seconds (exit code 124 when it took longer).
# Only for use inside $(...): exec makes the command replace that subshell, so
# ending the subshell ends the command.
if command -v timeout >/dev/null 2>&1; then
    briefly() { exec timeout 2 "$@" 2>/dev/null; }
else
    briefly() { exec "$@" 2>/dev/null; }
fi

# A question that got no answer in time leaves the last answer standing.
dark=null
low_power=false
refresh_slow() {
    local answer code
    # Inside a Flatpak sandbox gsettings answers from an empty store, not the
    # desktop's, so its answer is not trusted there (the extension then asks
    # Firefox itself).
    if [ -z "${FLATPAK_ID:-}" ] && command -v gsettings >/dev/null 2>&1; then
        answer="$(briefly gsettings get org.gnome.desktop.interface color-scheme)"
        code=$?
        case "$code $answer" in
            124*) ;;
            *prefer-dark*) dark=true ;;
            *default*|*prefer-light*) dark=false ;;
            *) dark=null ;;
        esac
    fi
    if command -v powerprofilesctl >/dev/null 2>&1; then
        answer="$(briefly powerprofilesctl get)"
        code=$?
        case "$code $answer" in
            124*) ;;
            *" power-saver") low_power=true ;;
            *) low_power=false ;;
        esac
    fi
}

# Power draw jumps from second to second (a page loading, a compile), so an
# estimate from one reading is off by hours and can look like an emergency.
# The estimate uses the average draw since the charger last changed. After
# $RATE_WINDOW polls (3 minutes at the default poll) it becomes a running
# average, in which older readings count less and less. It is null, "still
# estimating", for the first $RATE_WARMUP of them: Firefox starting up is
# itself such a jump. --json and --once answer from their single reading.
RATE_WINDOW=36
RATE_WARMUP=6
rate_avg=0
rate_count=0
rate_kind=""
average_rate() { # <discharging|charging> <rate now>
    if [ "$rate_kind" != "$1" ]; then
        rate_kind="$1"
        rate_count=0
        rate_avg=0
    fi
    [ "$rate_count" -lt "$RATE_WINDOW" ] && rate_count=$((rate_count + 1))
    rate_avg=$((rate_avg + ($2 - rate_avg) / rate_count))
}

# Puts the state in $STATE. Returns 1 when it cannot be read. Not run in a
# subshell: the average draw has to survive from one poll to the next.
STATE=""
# Polls in a row in which one of several batteries was unreadable. Its level
# would be missing from the total, so such a reading is skipped, but only
# $MAX_FAILURES - 1 times: a second battery that is broken for good must not
# cost the user the reading of the first.
partial=0
read_state() {
    local d type scope status
    local count=0 cap_sum=0 now_sum=0 full_sum=0 rate_sum=0 have_energy=1
    local on_ac=false charging=false charged=false any_discharging=false all_full=true
    local percentage=null minutes=null unreadable=0 charger_known=false idle=false
    local level now full rate

    [ -d "$SYSFS" ] && [ -r "$SYSFS" ] && [ -x "$SYSFS" ] || return 1
    for d in "$SYSFS"/*; do
        [ -d "$d" ] || continue
        read_file "$d/type"; type="$REPLY"
        case "$type" in
            Mains|USB*)
                # 0 offline, 1 online, 2 online with an adjustable voltage.
                # A laptop can list several; one that is online is enough. An
                # empty USB port says nothing about the charger being out.
                read_file "$d/online"
                if is_uint "$REPLY"; then
                    [ "$type" = Mains ] && charger_known=true
                    [ "$REPLY" != 0 ] && on_ac=true
                fi
                ;;
            Battery)
                # Skip batteries of peripherals (mice, keyboards, headsets,
                # game controllers). The kernel marks them scope=Device; for
                # drivers that leave scope out, go by the names those drivers
                # use, so a wireless mouse is never taken for the laptop.
                read_file "$d/scope"; scope="$REPLY"
                [ "$scope" = Device ] && continue
                if [ -z "$scope" ]; then
                    case "${d##*/}" in
                        hid-*|hidpp_battery_*|wacom_*|sony_controller_battery_*|ps-controller-battery-*|\
                        nintendo_switch_controller_battery_*|steam-controller-*|apple_mfi_*|wiimote_battery_*) continue ;;
                    esac
                fi
                # An empty battery bay can still be listed, with a level of 0.
                read_file "$d/present"
                [ "$REPLY" = 0 ] && continue
                read_file "$d/capacity"; level="$REPLY"

                # Energy (µWh/µW) or charge (µAh/µA) figures, for a weighted
                # percentage across batteries and a time estimate.
                read_file "$d/energy_now"; now="$REPLY"
                if is_uint "$now"; then
                    read_file "$d/energy_full"; full="$REPLY"
                    read_file "$d/power_now"; rate="$REPLY"
                else
                    read_file "$d/charge_now"; now="$REPLY"
                    read_file "$d/charge_full"; full="$REPLY"
                    read_file "$d/current_now"; rate="$REPLY"
                fi
                rate="${rate#-}" # some drivers report a discharge as negative
                if ! is_uint "$now" || ! is_uint "$full" || [ "$full" -eq 0 ]; then
                    now=""
                fi

                # No level given: work it out from those figures.
                if ! is_uint "$level"; then
                    if [ -z "$now" ]; then
                        unreadable=$((unreadable + 1))
                        continue
                    fi
                    level=$(((now * 100 + full / 2) / full))
                fi
                count=$((count + 1))
                cap_sum=$((cap_sum + level))
                if [ -n "$now" ]; then
                    now_sum=$((now_sum + now))
                    full_sum=$((full_sum + full))
                    is_uint "$rate" && rate_sum=$((rate_sum + rate))
                else
                    have_energy=0
                fi

                read_file "$d/status"; status="$REPLY"
                case "$status" in
                    Charging) charging=true; on_ac=true; all_full=false ;;
                    Full) idle=true ;;
                    "Not charging") idle=true; all_full=false ;;
                    Discharging) any_discharging=true; all_full=false ;;
                    *) all_full=false ;;
                esac
                ;;
        esac
    done

    if [ "$count" -eq 0 ]; then
        # A laptop battery is there but its level cannot be read: unknown.
        partial=0
        [ "$unreadable" -gt 0 ] && return 1
        printf -v STATE '{"v":1,"has_battery":false,"percentage":null,"on_ac":true,"charging":false,"charged":false,"minutes_remaining":null,"low_power":%s,"dark":%s,"hb":%s}' \
            "$low_power" "$dark" "$HEARTBEAT"
        return 0
    fi

    if [ "$unreadable" -gt 0 ]; then
        if [ "$partial" -lt $((MAX_FAILURES - 1)) ]; then
            partial=$((partial + 1))
            return 1
        fi
    else
        partial=0
    fi

    if [ "$count" -gt 1 ] && [ "$have_energy" -eq 1 ]; then
        percentage=$(((now_sum * 100 + full_sum / 2) / full_sum))
    else
        percentage=$(((cap_sum + count / 2) / count))
    fi
    [ "$percentage" -gt 100 ] && percentage=100

    # "Full" and "Not charging" suggest a charger, but some batteries go on
    # saying so for a while after it is pulled out. They only count when no
    # charger entry could be read.
    [ "$idle" = true ] && [ "$charger_known" = false ] && on_ac=true

    # A battery that is still draining wins over a second one that is idle.
    if [ "$any_discharging" = true ]; then
        on_ac=false
        charging=false
    elif [ "$charging" = false ] && [ "$all_full" = true ] && [ "$on_ac" = true ]; then
        charged=true
    fi

    # Neither draining nor charging: the next average starts afresh.
    [ "$any_discharging" = false ] && [ "$charging" = false ] && rate_kind=""
    if [ "$have_energy" -eq 1 ] && [ "$rate_sum" -gt 0 ]; then
        if [ "$any_discharging" = true ]; then
            average_rate discharging "$rate_sum"
            minutes=$((now_sum * 60 / rate_avg))
        elif [ "$charging" = true ] && [ "$full_sum" -gt "$now_sum" ]; then
            average_rate charging "$rate_sum"
            minutes=$(((full_sum - now_sum) * 60 / rate_avg))
        fi
        [ "$rate_count" -lt "$RATE_WARMUP" ] && minutes=null
        # Ignore nonsense from a rate that is still settling.
        if [ "$minutes" != null ] && { [ "$minutes" -le 0 ] || [ "$minutes" -gt 2880 ]; }; then
            minutes=null
        fi
    fi

    printf -v STATE '{"v":1,"has_battery":true,"percentage":%s,"on_ac":%s,"charging":%s,"charged":%s,"minutes_remaining":%s,"low_power":%s,"dark":%s,"hb":%s}' \
        "$percentage" "$on_ac" "$charging" "$charged" "$minutes" "$low_power" "$dark" "$HEARTBEAT"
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
    if ! read_state; then
        failures=$((failures + 1))
        return 1
    fi
    failures=0
    if [ "$STATE" != "$last_state" ] || heartbeat_due; then
        emit "$STATE"
        last_state="$STATE"
        last_sent=$SECONDS
    fi
}

# --once: print one framed message and exit. --json: print the bare state.
# Both exit 3, printing nothing, when the state cannot be read.
case "${1:-}" in
    --once | --json)
        RATE_WARMUP=1
        refresh_slow
        until read_state; do
            # Tried again only when a second battery is the unreadable one.
            [ "$partial" -gt 0 ] || exit 3
            sleep 1
        done
        if [ "$1" = --once ]; then emit "$STATE"; else printf '%s\n' "$STATE"; fi
        exit 0
        ;;
esac

# First reading goes out immediately. If sysfs cannot be read, try a couple
# more times, then give up rather than report something made up.
until send_state; do
    if [ "$failures" -ge "$MAX_FAILURES" ]; then
        echo "battery-host: could not read the battery state from $SYSFS" >&2
        exit 1
    fi
    sleep 1
done

# Poll loop in the background; the main process stays in the foreground
# reading stdin, which is the arrangement Firefox reliably keeps open.
#
# If Firefox crashes or is force-quit, stdin is not always closed (another
# process can still hold the pipe), so the loop also checks that the process
# that started us is still there and shuts everything down if it is not.
main_pid=$$
browser_pid=$PPID

# Waiting without starting a `sleep` process every few seconds: `read` with a
# timeout on a pipe nobody writes to. Whole seconds only on old bash, so any
# other interval (and any failure to set the pipe up) falls back to sleep.
wait_dir=""
case "$POLL" in
    ''|*[!0-9]*) ;;
    *)
        wait_dir="$(mktemp -d "${TMPDIR:-/tmp}/battery-theme.XXXXXX" 2>/dev/null)" &&
            mkfifo "$wait_dir/wait" 2>/dev/null &&
            exec 3<>"$wait_dir/wait" || wait_dir=""
        # The pipe stays open through fd 3; its name is no longer needed.
        [ -n "$wait_dir" ] && rm -rf "$wait_dir"
        ;;
esac
pause() {
    if [ -n "$wait_dir" ]; then
        read -r -t "$POLL" -u 3 _ || true
    else
        sleep "$POLL" &
        wait $!
    fi
}

(
    trap 'exit 0' TERM INT HUP PIPE
    tick=0
    # The first reading went out without these two answers. Most of the time
    # they change nothing, and then nothing more is sent.
    refresh_slow
    [ "$dark $low_power" = "null false" ] || send_state
    while :; do
        pause
        if ! kill -0 "$browser_pid" 2>/dev/null; then
            # Ends the main process's `cat` (and this loop), which lets the
            # main process run its normal cleanup and exit.
            pkill -P "$main_pid" 2>/dev/null
            exit 0
        fi
        tick=$((tick + 1))
        if [ $((tick % SLOW_EVERY)) -eq 0 ]; then
            refresh_slow
        fi
        send_state
        if [ "$failures" -ge "$MAX_FAILURES" ]; then
            # Unreadable for a while: stop, so the extension stops showing
            # the last reading and says the helper is not connected.
            echo "battery-host: battery state unreadable $failures times in a row, exiting" >&2
            pkill -P "$main_pid" 2>/dev/null
            exit 0
        fi
    done
) </dev/null &
loop_pid=$!

cleanup() {
    trap - EXIT
    kill "$loop_pid" 2>/dev/null
    # The loop stops at once unless it is waiting for one of the two commands
    # in refresh_slow. Give it a second, then end that command and the loop.
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        kill -0 "$loop_pid" 2>/dev/null || break
        sleep 0.1
    done
    if kill -0 "$loop_pid" 2>/dev/null; then
        pkill -P "$loop_pid" 2>/dev/null
        kill -9 "$loop_pid" 2>/dev/null
    fi
    wait "$loop_pid" 2>/dev/null
    exit 0
}
trap cleanup EXIT TERM INT HUP

# Block until Firefox closes stdin (EOF), discarding anything it sends.
cat >/dev/null 2>&1
cleanup

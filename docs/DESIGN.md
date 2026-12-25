# How Address Bar Battery works, and why

Design notes for anyone changing the code: how the parts talk, what Firefox allows, what was tried and dropped, and what has never been tested. Releasing is in [RELEASING.md](RELEASING.md); the settings are in [SETTINGS.md](SETTINGS.md).

In short:

- A small helper script reads the battery and sends it to the extension. Firefox gives extensions no other way.
- The extension turns each reading into a Firefox theme. One file, `theme-colors.js`, decides every colour.
- The lower the battery, or the less time left, the stronger and redder the colour. The number always shows the real level.
- With no reading it can trust, it paints nothing. When you choose another theme, it steps aside.
- Tests drive a real Firefox on Linux and macOS. Windows and real Linux laptops are still untested.

## The parts

| Part | What it does |
| --- | --- |
| `extension/theme-colors.js` | The whole colour model, the gauge drawing, message checking and notification timing. Pure functions, no browser calls. |
| `extension/background.js` | Talks to the helper, applies the theme, draws the toolbar button. |
| `extension/popup.*`, `extension/setup.*` | Status and settings; the first-run page. |
| `extension/gauge/` | 51 generated images, one per 2% (`npm run gauge`). |
| `host/mac`, `host/linux`, `host/windows` | The helper for each system, with its installer and uninstaller. |
| `install.sh` | One entry point for macOS and Linux; also works piped from curl. |
| `userChrome/` | Optional tab outlines and a full-screen experiment. |

Two names are left from when this was called Battery Theme, and may not change, because installed copies depend on them: the add-on ID `battery-theme@willy.dev` and the native host name `com.williamricchiuti.batterytheme`. The install folders called `battery-theme`, and the "Battery Theme native messaging host" line at the top of each helper, stay for the same reason. Installed helpers must keep working after an extension update, so the message format may only gain fields.

`test/package.test.js` holds the extension to what the store listing promises: only the `theme`, `nativeMessaging`, `alarms` and `storage` permissions, plus optional `notifications`; no network access; no remote, generated, minified or third-party code.

## How it works

1. **Helper** reads the battery and writes a message when the state changes, and re-sends the unchanged state at least every `hb` seconds (60). It exits when Firefox closes its stdin, when its parent process disappears, and after 3 (macOS/Linux) or 5 (Windows) unreadable reads in a row. "No battery" is only sent when the OS positively says so; an unreadable reading is skipped, never reported as no battery.
2. **Protocol v1**: 32-bit little-endian length, then UTF-8 JSON:
   `{"v":1,"has_battery":true,"percentage":78,"on_ac":false,"charging":false,"charged":false,"minutes_remaining":192,"low_power":false,"dark":true,"hb":60}`
   `minutes_remaining` and `dark` may be `null`. A machine with no battery sends `has_battery:false` and `percentage:null`. `hb` (heartbeat seconds, added in 2.0) is an addition within v1: older extensions ignore it, and older helpers without it are never treated as stuck. Later versions may only add fields. Every message goes through `normalizeMessage` (`theme-colors.js`) into a fixed shape first.
3. **Extension** connects with `connectNative` and paints with `theme.update`. Views: battery (themed), no battery ("-" on the button, user's own theme), helper not connected ("?"), helper too old ("!"). It never paints a made-up level.
4. **Popup** reads the current view from `storage.session.view` (published by the background on every render) and writes `storage.local.settings`.
5. **Theme manners**: a theme change that is not ours (checked with `theme.getCurrent()`, not only the event counter) pauses the extension (`settings.enabled = false`, `pausedBy: "theme"` in `storage.local`) without touching the other theme; the popup offers Resume. With the helper disconnected, only the clear case pauses it: no theme with colours of its own before, and one now. Within 15 s of a browser start (`runtime.onStartup`) a foreign change is instead painted over, because Firefox re-applies its default theme then. **Restoration limit (Firefox):** when our theme is removed (pause = `theme.reset()`, or the add-on disabled), Firefox shows its default look, not a colour theme the user had selected; that theme stays selected and comes back exactly when chosen again (off and on in Add-ons and Themes). Seen on Firefox 153 ESR and 162, macOS and Linux, with the built-in Alpenglow theme (current Firefox draws its Light and Dark themes natively, so they have no colours to lose). Restoring it automatically would need the `management` permission, which this add-on does not take. End-to-end tested as such.
6. **Lifecycle**: MV3 event page. A 1-minute `watchdog` alarm reconnects after a helper failure (every 5 minutes after 5 failures in a row) and restarts a helper that never spoke. The failure count goes back to zero only after a stable connection (30 s), not at the first message. What is painted is kept in `storage.session`, so a wake-up does not repaint an unchanged theme.

### Helper failure handling (all covered by end-to-end tests)

- Missing, exits at once, or sends garbage: "not connected".
- **Starts but never sends anything**: "not connected" after 8 seconds (`FIRST_MESSAGE_MS`); the watchdog then restarts it.
- Sends a reading then dies within 30s, three times in a row: treated as missing; from then on the helper must stay up 30s before its readings are believed.
- `v` below `MIN_HELPER_VERSION`, or the pre-protocol `{percentage, is_charging}` shape: "update the helper" notice.
- Invalid readings (no integer `v`, percentage out of range or not an integer, non-boolean flags) are ignored and the last good theme stays. Extra fields are dropped; a bad estimate becomes `null`; `charging` implies `on_ac`, and `charged` needs mains and never comes with `charging`.
- **Stuck helper** (sent `hb`, then silent for more than two heartbeats plus 30s): restarted. Its last reading stays until the new helper speaks; a silent new helper shows "not connected" after 8s. Checked by a timer and by the watchdog alarm.
- **Try again** (popup and setup page) replaces a helper that is running but no use: one that is too old, or that has said nothing for 8 seconds. Only a new connection starts a newly installed helper.
- **Setup page**: while it is visible and nothing is connected, it asks again every 3s, so a new helper is noticed without a click.
- A theme that Firefox fails to apply is not recorded as painted, so the next reading paints again.

## The gauge

The Gauge and Alert only styles draw it; the Address bar style does not. Two parts, both in the generated image (`gaugeSvg` in `theme-colors.js`):

1. **The fill.** The theme's `frame` colour tints the strip (at least 20% strength), and the image covers everything past the charge level with the neutral strip colour. A glow and a bright 2px edge mark the level.
2. **The rail.** An 8px coloured line along the very top edge of the window, cut into ten cells, in the state colour up to the level (green / amber / orange / red; blue while charging from 30%) over a faint full-width track. Tabs never reach the top few pixels, so the level stays readable when the fill is short enough to hide behind the active tab. In light mode every rail colour is darkened (same hue and chroma) to stand out at least 3:1 against every strip tint it can sit on (`test/gauge-contrast.test.js`).

Facts that govern it, all checked in real Firefox:

- **One file per level** (51 files, 2% steps). Letters after `#` in the name pick the variant: `l` light, `r` right-to-left, `v` colour-blind palette, `h` charging; none is dark, left-to-right, classic. The fragment switches CSS variables or mirrors the drawing through `:target` rules inside the SVG. Verified by reading rendered pixels on Firefox 140, 153 ESR, 160 and 161.
- **`backgrounds_area: "top_toolbars"`** keeps the image on the top toolbars. Firefox 157+ otherwise stretches theme images over the whole window, where they show through the vertical-tabs sidebar. Firefox 140 ignores the property without error and already keeps the image in the toolbox.
- **Bump `GAUGE_REV` whenever `gaugeSvg()` changes.** Firefox caches theme images across an extension update, so a changed file under an unchanged name keeps showing the old picture.
- **Theme images do not animate** (a SMIL sweep froze on one frame in 1.8). Motion comes from `theme.update` calls only.
- **Theme images must be packaged files.** Firefox rejects SVG data URLs in `theme.update`.
- With vertical tabs the gauge sits in the top bar and the sidebar takes the tint colour as a whole.
- Text contrast is checked against both the filled and the empty strip colour. Icon colour is chosen the same way (3:1 minimum on the toolbar and both strip colours).

## Light and dark

With Appearance on "Match system" the theme is applied with `color_scheme: "system"`. The background page then sees Firefox's own view of the OS setting through `prefers-color-scheme`, and uses that. This works on every OS, including where the helper sends `dark:null`.

- Verified on Firefox 140 and 160: the background page follows the theme's `color_scheme`, not `content_color_scheme`. `privacy.resistFingerprinting` does not affect it.
- **Firefox 157+** delivers the change event, so an OS switch shows at once. **Firefox 140 does not**, and a kept `MediaQueryList` goes stale there, so the code asks afresh each time; on 140 the switch shows with the next helper message or when the popup opens.
- The query only means "the system" while our own system-following theme is applied. Until then the helper's `dark` is the first guess. When another theme replaces ours, the query flips for that reason; the code checks `theme.getCurrent()` and does not react.
- A forced appearance (Dark or Light) names the scheme outright.

## Colour model

All in `extension/theme-colors.js`; `preview.html` shows every state.

- **Three styles** (`settings.style`): `tank` (Address bar; seeded for fresh installs with the badge on) keeps chrome neutral and tints the address field; `vivid` (Gauge; default for existing users) shows colour at every level with the tab-strip fill; `alert` (Alert only) stays neutral until low. Retired values map to the nearest kept style in `normalizeSettings`: `subtle` (1.9.0 Quiet until low) -> `alert`, `ambient` (prototype only) -> `tank`.
- **The address field** (Address bar style) blends more of the colour in as urgency rises (0.30 + 0.42 × urgency², at normal strength), so it stands out most when the battery is low. Its own test measures the difference between field and toolbar at every level.
- **Repaints**: `themeKey` holds everything the paint depends on, the level included, in steps of 2%, and in finer steps of urgency between 50% and 10%. The popup has its own neutral surfaces (`panel`), because the theme's low-battery colours are too strong to read settings on.
- **Urgency** rises 0 to 1 between 50% and 10% and drives both hue and how much surface is tinted.
- **Charging is blue from 30%.** Below that, and whenever plugged in but not charging (a charge limit, a weak charger), the colour is the actual level's: 5% on a charger is still red and urgent. Fully charged uses the full colour. On battery, Low Power Mode raises urgency, and so does little time left: from about 100 down to 30 minutes the strength, and from about 90 the hue, move smoothly towards orange and red. The gauge and the number still show the real level. Same in every style (`test/semantics.test.js`); charging at 99%+ reads "Finishing charge".
- **OKLCH/OKLab** stops and blending. **WCAG-measured** text (4.5:1) and icons (3:1).
- **Flash** at 20% and 10% (`settings.motion`), skipped under the OS reduce-motion setting.
- **Settings** in `storage.local.settings`: `palette` (`classic` | `cvd`), `intensity` (0-2), `appearance` (`auto` | `dark` | `light`), `badge`, `enabled`, `gauge`, `style`, `motion`, `notify`. Everything is run through `normalizeSettings`, so an unknown or retired value falls back to a valid one.
- **Colour-blind check**: `test/colour-vision.test.js` simulates protanopia, deuteranopia and tritanopia. The `cvd` palette keeps full, low and charging apart under all three. The classic palette does not keep charging-blue apart from healthy-green under tritanopia (0.03 OKLab), so tritan users should use the colour-blind palette.

## Helpers

| | macOS | Linux | Windows |
| --- | --- | --- | --- |
| Source | `pmset -g batt` | `/sys/class/power_supply` | `GetSystemPowerStatus` |
| Reacts in | about 1s (pslog events) | up to 5s | up to 5s |
| Light/dark sent | yes | GNOME only; `null` in Flatpak | yes (registry) |
| Low power | yes | `powerprofilesctl` | Battery Saver |
| Run for real | yes, on a MacBook | under real Linux Firefox in Docker, fake battery | **never** |

- **Linux**: several batteries are weighted by capacity; an empty bay (`present=0`) is skipped. Time left comes from a running average of the draw, and is left out for the first 30 seconds, because one reading jumps about. Peripheral batteries are skipped by `scope=Device`, or by driver name when `scope` is missing (`hid-*`, `hidpp_battery_*`, `wacom_*`, game controllers). A `type=UPS` supply is not a battery. The poll waits with a shell builtin, not a `sleep` process. `on_ac` comes from the charger entries; only when none is readable is it inferred from the battery's own status.
- **Flatpak Firefox** starts the helper inside its sandbox from `~/.var/app/org.mozilla.firefox/.mozilla/native-messaging-hosts/`; `install.sh` puts a second copy there when it finds one. No sandbox permission is changed. Run for real with Flathub Firefox 160 in Docker.
- **Optional tools** (light/dark, low power) run with a 2 s limit, so one that hangs cannot stop the readings.
- **Installers (macOS/Linux)** refuse `sudo`, because it would install for the wrong user. They write each file to a temporary file in the same folder and rename it into place (no write through a symlink, and a running helper keeps its own copy). They replace only files this project installed (a plain file with the helper's marker or the manifest's name), refuse links and look-alikes, and run the installed helper once as a check. Uninstallers remove only our own files.
- **Snap Firefox** cannot start a helper itself; the desktop portal starts it from the regular location. `install.sh` only prints guidance. Not tested: snapd would not run in Docker.
- **Windows**: a failed read is no longer reported as "no battery"; after five in a row the helper exits so the extension shows "not connected". `charged` means 100%, on mains, not charging. The manifest uses a path relative to itself. Logic is tested under PowerShell 7 on Linux; nothing has run on Windows.
- **macOS UPS**: a desktop on a UPS reports no battery (tested against canned `pmset` output).

### Host gotchas

- Under Firefox, the helper's main process must read stdin in the **foreground** (`cat >/dev/null`), with the work loop in a background subshell. The reverse gets an immediate EOF when launched by Firefox.
- On macOS, a process started by Firefox may not execute files in privacy-protected folders such as `~/Desktop` ("Operation not permitted"). The tests copy the fake `pmset` to a temp folder for that reason.

## Tests and tooling

| Command | What it runs |
| --- | --- |
| `npm test` | Unit tests: helpers against fake batteries, installers against throwaway homes, colour model, snapshot, colour-blind simulation, the background page and popup against a stand-in for Firefox (`test/fake-firefox.js`), package promises. The Windows helper tests need Docker or PowerShell and skip without. |
| `npm run test:e2e` | End-to-end tests in a real Firefox (`FIREFOX_BIN` picks the build). |
| `npm run check` | `npm test` + web-ext lint + `check:zip` (run `npm ci` once first for the pinned web-ext). |
| `npm run check:zip` | Builds the store zip and checks it holds exactly `extension/`. |
| `npm run check:shell` | shellcheck + `bash -n` with the stock bash. |
| `npm run check:all` | All of the above. |
| `npm run test:linux` | Unit and end-to-end tests on Linux in Docker (`release` argument for the current Firefox). |
| `npm run gauge` | Regenerates `extension/gauge/`. |
| `npm run states` | Redraws `docs/states.svg`, the picture in the README. |
| `npm run pin:installer` | Updates the checksums in `install.sh` (see [RELEASING.md](RELEASING.md)). |
| `node tools/shoot.js <dir> [scenario…]` | Real-window screenshots in any battery state. |
| `UPDATE_SNAPSHOT=1 node --test test/snapshot.test.js` | Accept an intended colour change. |

How the end-to-end tests work (`test/e2e/harness.js`): a dependency-free Marionette client starts Firefox on a throwaway profile **and a throwaway home folder** (`HOME` plus `CFFIXED_USER_HOME` on macOS), so Firefox finds only the native-messaging manifest the test wrote. The real profile and the really installed helper are never touched. Assertions read CSS variables and computed colours from the browser window itself, and `pixels()` reads rendered pixels. `fake-host.js` is a helper the test steers through files.

Right-to-left needs Mozilla's Arabic language pack for the exact Firefox version: `BATTERY_E2E_RTL_LANGPACK=/path/to/ar.xpi`.

### What has been run where

Before 2.0.0 the end-to-end tests passed on macOS (Firefox 140 ESR, 160, 161 beta and 162) and in Debian under Docker with the real Linux helper (153 ESR and 160). The helper was also run by hand inside Flathub's Firefox 160. CI now runs them on the current Linux and macOS releases and on 140 ESR.

Never run: any Firefox on Windows, Snap Firefox, a real Linux laptop battery, a real UPS.

## CI

`.github/workflows/ci.yml` runs on every pull request, every push to `main`, once a week, and by hand. The weekly run is there because a new Firefox can change how a theme looks with no change in this repository.

| Job | Runs on | What it gates |
| --- | --- | --- |
| `unit` | ubuntu-24.04, macos-15 | `npm ci`, unit tests, web-ext lint, `check:zip`; shellcheck on Linux, stock bash 3.2 parse on macOS |
| `e2e` | Linux current release, Linux 140.0esr, macOS preinstalled Firefox | the real-Firefox suite (`test/e2e/*.e2e.js`) |
| `windows` | windows-2025 | **not a gate**: only when started by hand with the `windows` box ticked. Would be the first real run of the Windows helper, `install.bat`, `uninstall.bat` and `test/e2e/windows-helper.e2e.js`; expect to fix things on that first run. |

- Every test step writes a TAP report and `tools/test-summary.js` turns it into "N passed, M skipped, K failed" in the job summary, lists each skipped test with its reason, and fails the job on any failure, cancellation, unfinished report, or a run with fewer passes than expected (`--min-passed`). Skipped is never reported as passed.
- The RTL test needs Mozilla's Arabic language pack for the exact Firefox version. If the download fails the job warns ("RTL not tested") and the summary lists the RTL test as skipped.
- **Tool pinning.** web-ext is an exact `devDependency` with `package-lock.json`; CI installs it with `npm ci`, `check-zip.js` uses the local binary, and `engines` asks for Node 22+. It is a development tool only: nothing from `node_modules` enters the store zip (`check:zip` proves the zip is exactly `extension/`). `npm audit` reports advisories in web-ext 8's own dependency tree (dev tooling, never shipped); the fix is web-ext 10, a major upgrade left as a separate decision.
- Not covered by CI: Linux 153 ESR, beta/Developer Edition/Nightly, Flatpak, Snap, real batteries, signed-XPI install/update, Windows (manual job only).

## Performance

Measured on a MacBook at 1.9.0, not since: the macOS helper used 0.21 CPU-seconds per 5 minutes when idle, the Linux helper (in Docker) 0.29. Firefox's own idle use was no different with the extension on or off.

A steady battery repaints nothing; a change in level costs at most one repaint per 1%, a clear change in time left can cost one too, plus the flash at 20% and 10%.

## Low-battery notifications

Optional, off by default; the `notifications` permission is requested only from the popup when the user picks a mode. The choice is saved before Firefox asks, because the permission question closes the popup; if the answer is no, it goes back to off (or, if the popup is gone by then, stays saved without effect and the popup shows Off). The decision is `notifyStep` in `theme-colors.js` (pure, tested in `test/notifications.test.js`); `background.js` only shows the notification and keeps the record in `storage.session.notified`.

- **Critical**: 10% or less, or 30 minutes or less left. Repeats every 15 minutes while it lasts. A click on the notification snoozes repeats for 30 minutes; a notification closing by itself does not.
- **20% + 10%** adds **low**: 20% or less, or 60 minutes or less, once per discharge.
- A band re-arms only once clearly out of it (above 15% / 25% *and* more than 45 / 75 minutes left; without an estimate, more than 5 points above the level of the last warning).
- Plugging in clears everything, snooze included. A band is recorded as notified only once a notification was really shown, so granting the permission later still gets the next warning.
- macOS native full screen keeps Firefox's toolbar visible by default, so the theme stays on screen there; notifications are for video full screen and hidden toolbars. The `userChrome/battery-fullscreen.css` companion stays a documented experiment until checked on a real MacBook (Hide Toolbars on/off, hover reveal, vertical tabs, light/dark, exit restore).

## Tried and dropped: filling the address field to the level

Question: could a translucent `toolbar_field` over a hard-stop gradient image make the address field look *filled* to the battery level? Tested in real Firefox 162 at 1280 and 900 px wide (percentage-based SVG, like the gauge). Result: theme images are placed relative to the whole toolbar, while the field spans about 18% to 81% of the window, and that span moves with window width and with the buttons a user adds. At 82% the field looked 100% full, at 15% it looked empty; only near 50% was it right. The fill also paints the whole top bar, which undoes Address bar's neutral chrome. So the store listing says "tints with your charge" and does not promise a fill inside the field.

## The tab-border constraint

On release Firefox an extension cannot outline or separately colour inactive tabs: `tab_background_separator` was removed in Firefox 89, `theme_experiment` is Developer Edition and Nightly only, and since Nova (157) the selected tab has no shadow. Real outlines come from the optional `userChrome/battery-theme.css`.

`userChrome/install-userchrome.sh` picks the profile named by the `[Install…]` section of `profiles.ini`. On current Firefox the profile marked `Default=1` is usually an old unused one, which is why it is not used. With Firefox and Developer Edition both installed it asks, or takes `--all`.

## Not known yet

- Windows, end to end: see "CI". Snap Firefox.
- A real Linux laptop battery, a real UPS, real machines with several batteries. The tests use made-up `/sys` trees.
- Real sleep/wake and a real unplug on Linux. They were simulated with frozen processes and fake events.
- KDE, Xfce and other desktops: light/dark comes from Firefox itself, checked on macOS and headless Linux only.
- Forced colours / Windows high contrast.
- How the optional tab outlines and the full-screen stylesheet look in a real window.

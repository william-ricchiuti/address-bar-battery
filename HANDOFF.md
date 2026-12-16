# Address Bar Battery — Handoff

## What this project is

A Firefox WebExtension (Manifest V3) plus a native messaging helper that turns the browser into an **ambient battery indicator**. The helper reads the battery from the operating system and sends it to the extension; the extension recolours Firefox with `browser.theme.update()`.

- **Extension ID (gecko)**: `battery-theme@willy.dev`
- **Native host name**: `com.williamricchiuti.batterytheme`
- Neither may change, and the helper message format may only grow in compatible ways: installed helpers must keep working after an extension update.
- Store promises that tests now enforce (`test/package.test.js`): only the `theme`, `nativeMessaging`, `alarms` and `storage` permissions; no network access; no remote, generated, minified or third-party code.

## Project structure

```
extension/
  manifest.json            MV3; gecko id; strict_min_version 140
  theme-colors.js          the whole colour model and the gauge drawing (pure functions)
  background.js            helper connection, lifecycle, theme.update, toolbar icon
  popup.html/.css/.js      status and settings
  setup.html/.css/.js      first-run page shown once when the helper is missing
  setup-help.js            install command text shared by popup and setup page
  gauge/r6-<level>.svg     51 generated gauge images (npm run gauge)
host/
  mac/      battery-host.sh (pmset events + 60s heartbeat), install.sh, uninstall.sh
  linux/    battery-host.sh (sysfs, 5s poll), install.sh, uninstall.sh
  windows/  battery-host.ps1 (GetSystemPowerStatus, 5s poll), battery-host.bat, install.bat, uninstall.bat
userChrome/                optional tab outlines + safe installer
install.sh                 one entry point for macOS and Linux, also works piped from curl;
                           checks each download against pinned SHA-256 (tools/pin-installer.js)
test/                      unit tests (node --test)
test/e2e/                  end-to-end tests that drive a real Firefox
test/docker/linux.sh       runs everything on Linux in Docker
tools/                     build-gauge.js, check-zip.js, shoot.js (screenshots), test-summary.js (CI pass/skip/fail)
docs/amo-listing.md        store listing text and reviewer notes
.github/workflows/ci.yml  CI: gates PRs and main (see "CI")
preview.html               every colour state, as a mock-up
```

## How it works

1. **Helper** reads the battery and writes a message when the state changes, and re-sends the unchanged state at least every `hb` seconds (60). It exits when Firefox closes its stdin, when its parent process disappears, and after 3 (macOS/Linux) or 5 (Windows) unreadable reads in a row. "No battery" is only sent when the OS positively says so; an unreadable reading is skipped, never reported as no battery.
2. **Protocol v1**: 32-bit little-endian length, then UTF-8 JSON:
   `{"v":1,"has_battery":true,"percentage":78,"on_ac":false,"charging":false,"charged":false,"minutes_remaining":192,"low_power":false,"dark":true,"hb":60}`
   `minutes_remaining` and `dark` may be `null`. A machine with no battery sends `has_battery:false` and `percentage:null`. `hb` (heartbeat seconds, added in 1.10) is an addition within v1: older extensions ignore it, and older helpers without it are never treated as stuck. Later versions may only add fields. Every message goes through `normalizeMessage` (`theme-colors.js`) into a fixed shape first.
3. **Extension** connects with `connectNative` and paints with `theme.update`. Views: battery (themed), no battery ("-" on the button, user's own theme), helper not connected ("?"), helper too old ("!"). It never paints a made-up level.
4. **Popup** reads the current view from `storage.session.view` (published by the background on every render) and writes `storage.local.settings`.
5. **Theme manners** (2.0): a theme change that is not ours (checked with `theme.getCurrent()`, not only the event counter) pauses the extension (`settings.enabled = false`, `pausedBy: "theme"` in `storage.local`) without touching the other theme; the popup offers Resume. Within 15 s of a browser start (`runtime.onStartup`) a foreign change is instead painted over, because Firefox re-applies its default theme then. **Restoration limit (Firefox):** when our theme is removed (pause = `theme.reset()`, or the add-on disabled), Firefox shows its default look, not a colour theme the user had selected; that theme stays selected and comes back exactly when chosen again (off and on in Add-ons and Themes). Seen on Firefox 153 ESR and 162, macOS and Linux, with the built-in Alpenglow theme (current Firefox draws its Light and Dark themes natively, so they have no colours to lose). Restoring it automatically would need the `management` permission, which this add-on does not take. End-to-end tested as such.
6. **Lifecycle**: MV3 event page. A 1-minute `watchdog` alarm reconnects after a helper failure (5 minutes after 5 failures in a row). What is painted is kept in `storage.session`, so a wake-up does not repaint an unchanged theme.

### Helper failure handling (all covered by end-to-end tests)

- Missing, exits at once, or sends garbage: "not connected".
- **Starts but never sends anything**: "not connected" after 8 seconds (`FIRST_MESSAGE_MS`). Before 1.9 this left the popup on "Connecting…" forever.
- Sends a reading then dies within 30s, three times in a row: treated as missing; its next readings are held 5s before being trusted.
- `v` below `MIN_HELPER_VERSION`, or the pre-protocol `{percentage, is_charging}` shape: "update the helper" notice.
- Invalid readings (no integer `v`, percentage out of range or not an integer, non-boolean flags) are ignored and the last good theme stays. Extra fields are dropped; a bad estimate becomes `null`; `charging` implies `on_ac`, and `charged` needs mains and never comes with `charging`.
- **Stuck helper** (sent `hb`, then silent for more than two heartbeats plus 30s): restarted. Its last reading stays until the new helper speaks; a silent new helper shows "not connected" after 8s. Checked by a timer and by the watchdog alarm.
- A theme that Firefox fails to apply is not recorded as painted, so the next reading paints again.

## The gauge (redrawn in 1.9; coloured rail and light-mode contrast in 2.0, `GAUGE_REV` r9)

Two parts, both in the generated image (`gaugeSvg` in `theme-colors.js`):

1. **The fill.** The theme's `frame` colour tints the strip (at least 20% strength), and the image covers everything past the charge level with the neutral strip colour. A glow and a bright 2px edge mark the level.
2. **The rail** (2.0; the 1.9 meter line). An 8px coloured line along the very top edge of the window, cut into ten cells, in the state colour up to the level (green / amber / orange / red; blue while charging from 30%) over a faint full-width track. Tabs never reach the top few pixels, so the level stays readable when the fill is short enough to hide behind the active tab. In light mode every rail colour is darkened (same hue and chroma) to stand out at least 3:1 against every strip tint it can sit on (`test/gauge-contrast.test.js`); the prototype's colours fell to 1.55:1.

Why it changed: real-window screenshots showed the 1.8 full-height cell dividers running through tab labels, the gauge vanishing behind the active tab at low levels, and a stripe down the sidebar with vertical tabs.

Facts that govern it, all checked in real Firefox:

- **One file per level** (51 files, 2% steps). Dark is the plain file; light, right-to-left and light right-to-left are the same file with `#l`, `#r` or `#lr` after the name. The fragment switches CSS variables or mirrors the drawing through `:target` rules inside the SVG. Verified by reading rendered pixels on Firefox 140, 153 ESR, 160 and 161.
- **`backgrounds_area: "top_toolbars"`** keeps the image on the top toolbars. Firefox 157+ otherwise stretches theme images over the whole window, where they show through the vertical-tabs sidebar. Firefox 140 ignores the property without error and already keeps the image in the toolbox.
- **Bump `GAUGE_REV` whenever `gaugeSvg()` changes.** Firefox caches theme images across an extension update, so a changed file under an unchanged name keeps showing the old picture.
- **Theme images do not animate** (a SMIL sweep froze on one frame in 1.8). Motion comes from `theme.update` calls only.
- **Theme images must be packaged files.** Firefox rejects SVG data URLs in `theme.update`.
- With vertical tabs the gauge sits in the top bar and the sidebar takes the tint colour as a whole.
- Text contrast is checked against both the filled and the empty strip colour. Icon colour is chosen the same way (3:1 minimum on the toolbar and both strip colours); before 1.9 it could fall to 2.35:1.

## Light and dark (changed in 1.9)

With Appearance on "Match system" the theme is applied with `color_scheme: "system"`. The background page then sees Firefox's own view of the OS setting through `prefers-color-scheme`, and uses that. This works on every OS, including where the helper sends `dark:null`.

- Verified on Firefox 140 and 160: the background page follows the theme's `color_scheme`, not `content_color_scheme`. `privacy.resistFingerprinting` does not affect it.
- **Firefox 157+** delivers the change event, so an OS switch shows at once. **Firefox 140 does not**, and a kept `MediaQueryList` goes stale there, so the code asks afresh each time; on 140 the switch shows with the next helper message or when the popup opens.
- The query only means "the system" while our own system-following theme is applied. Until then the helper's `dark` is the first guess. When another theme replaces ours, the query flips for that reason; the code checks `theme.getCurrent()` and does not react.
- A forced appearance (Dark or Light) names the scheme outright.

## Colour model

All in `extension/theme-colors.js`; `preview.html` shows every state.

- **Three styles** (`settings.style`, decision D1, 2026-12-14): `tank` (Address bar; seeded for fresh installs with the badge on) keeps chrome neutral and tints the address field; `vivid` (Gauge; default for existing users) shows colour at every level with the tab-strip fill; `alert` (Alert only) stays neutral until low. Retired values map to the nearest kept style in `normalizeSettings`: `subtle` (1.9.0 Quiet until low) -> `alert`, `ambient` (prototype only) -> `tank`.
- **Urgency** rises 0 to 1 between 50% and 10% and drives both hue and how much surface is tinted.
- **Charging is blue from 30%.** Below that, and whenever plugged in but not charging (a charge limit, a weak charger), the colour is the actual level's: 5% on a charger is still red and urgent. Fully charged uses the full colour. Little time left (60 / 30 minutes) and Low Power Mode raise urgency on battery. Same in every style (`test/semantics.test.js`); charging at 99%+ reads "Finishing charge".
- **OKLCH/OKLab** stops and blending. **WCAG-measured** text (4.5:1) and icons (3:1).
- **Flash** at 20% and 10% (`settings.motion`), skipped under the OS reduce-motion setting.
- **Settings** in `storage.local.settings`: `palette` (`classic` | `cvd`), `intensity` (0-2), `appearance` (`auto` | `dark` | `light`), `badge`, `enabled`, `gauge`, `style`, `motion`.
- **Colour-blind check**: `test/colour-vision.test.js` simulates protanopia, deuteranopia and tritanopia. The `cvd` palette keeps full, low and charging apart under all three. The classic palette does not keep charging-blue apart from healthy-green under tritanopia (0.03 OKLab), so tritan users should use the colour-blind palette.

## Helpers

| | macOS | Linux | Windows |
| --- | --- | --- | --- |
| Source | `pmset -g batt` | `/sys/class/power_supply` | `GetSystemPowerStatus` |
| Reacts in | about 1s (pslog events) | up to 5s | up to 5s |
| Light/dark sent | yes | GNOME only; `null` in Flatpak | yes (registry) |
| Low power | yes | `powerprofilesctl` | Battery Saver |
| Run for real | yes, this Mac | under real Linux Firefox in Docker, fake battery | **never** |

- **Linux**: several batteries are weighted by capacity. Peripheral batteries are skipped by `scope=Device`, or by driver name when `scope` is missing (`hid-*`, `hidpp_battery_*`, `wacom_*`, game controllers). A `type=UPS` supply is not a battery. The poll waits with a shell builtin, not a `sleep` process.
- **Flatpak Firefox** starts the helper inside its sandbox from `~/.var/app/org.mozilla.firefox/.mozilla/native-messaging-hosts/`; `install.sh` puts a second copy there when it finds one. No sandbox permission is changed. Run for real with Flathub Firefox 160 in Docker.
- **Installers (macOS/Linux)** write each file to a temporary file in the same folder and rename it into place (no write through a symlink, and a running helper keeps its own copy). They replace only files this project installed (a plain file with the helper's marker or the manifest's name), refuse links and look-alikes, and run the installed helper once as a check. Uninstallers remove only our own files.
- **Snap Firefox** cannot start a helper itself; the desktop portal starts it from the regular location. `install.sh` only prints guidance. Not tested: snapd would not run in Docker.
- **Windows**: a failed read is no longer reported as "no battery"; after five in a row the helper exits so the extension shows "not connected". `charged` means 100%, on mains, not charging. The manifest uses a path relative to itself. Logic is tested under PowerShell 7 on Linux; nothing has run on Windows.
- **macOS UPS**: a desktop on a UPS reports no battery (tested against canned `pmset` output).

### Host gotchas

- Under Firefox, the helper's main process must read stdin in the **foreground** (`cat >/dev/null`), with the work loop in a background subshell. The reverse gets an immediate EOF when launched by Firefox.
- On macOS, a process started by Firefox may not execute files in privacy-protected folders such as `~/Desktop` ("Operation not permitted"). The tests copy the fake `pmset` to a temp folder for that reason.

## Tests and tooling

| Command | What it runs |
| --- | --- |
| `npm test` | 101 unit tests: helpers against fake batteries, installers against throwaway homes, colour model, snapshot, colour-blind simulation, package promises, the CI summary tool. Windows helper tests need Docker or PowerShell and skip without. |
| `npm run test:e2e` | 21 end-to-end tests in a real Firefox (`FIREFOX_BIN` picks the build); two skip by default (Windows-only, and right-to-left without a language pack). |
| `npm run check` | `npm test` + web-ext lint + `check:zip` (run `npm ci` once first for the pinned web-ext). |
| `npm run check:zip` | Builds the store zip and checks it holds exactly `extension/`. |
| `npm run check:shell` | shellcheck + `bash -n` with the stock bash. |
| `npm run check:all` | All of the above. |
| `npm run test:linux` | Unit and end-to-end tests on Linux in Docker (`release` argument for the current Firefox). |
| `npm run gauge` | Regenerates `extension/gauge/`. |
| `node tools/shoot.js <dir> [scenario…]` | Real-window screenshots in any battery state. |
| `UPDATE_SNAPSHOT=1 node --test test/snapshot.test.js` | Accept an intended colour change. |

How the end-to-end tests work (`test/e2e/harness.js`): a dependency-free Marionette client starts Firefox on a throwaway profile **and a throwaway home folder** (`HOME` plus `CFFIXED_USER_HOME` on macOS), so Firefox finds only the native-messaging manifest the test wrote. The real profile and the really installed helper are never touched. Assertions read CSS variables and computed colours from the browser window itself, and `pixels()` reads rendered pixels. `fake-host.js` is a helper the test steers through files.

Right-to-left needs Mozilla's Arabic language pack for the exact Firefox version: `BATTERY_E2E_RTL_LANGPACK=/path/to/ar.xpi`.

### What has been run where (2026-11-20)

| Firefox | End-to-end result |
| --- | --- |
| 160.0 release, macOS | 19 pass, 2 skipped (Windows-only test; RTL test passes when given the language pack) |
| 161.0b4 Developer Edition, macOS | 19 pass, 2 skipped (same two; RTL not run here) |
| 140.0 ESR, macOS, with the Arabic pack | 19 pass, 2 skipped (Windows-only; vertical-tabs test is for 157+) |
| 160.0.1 release, Debian in Docker | 19 pass, 2 skipped, with the real Linux helper |
| 153.7 ESR, Debian in Docker | 18 pass, 3 skipped, with the real Linux helper |
| 160.0.1 Flatpak, Debian in Docker | helper starts and themes (manual experiment, not in the suite) |
| Any Firefox on Windows | **never run** |
| Snap Firefox | **never run** |

## CI

`.github/workflows/ci.yml` (activated 2026-12-14, Package 0; moved from `docs/ci/github-actions.yml`). Runs on every pull request, every push to `main`, and by hand.

| Job | Runs on | What it gates |
| --- | --- | --- |
| `unit` | ubuntu-24.04, macos-15 | `npm ci`, unit tests, web-ext lint, `check:zip`; shellcheck on Linux, stock bash 3.2 parse on macOS |
| `e2e` | Linux current release, Linux 140.0esr, macOS preinstalled Firefox | the real-Firefox suite (`test/e2e/*.e2e.js`) |
| `windows` | windows-2025 | **not a gate**: only when started by hand with the `windows` box ticked. Would be the first real run of the Windows helper, `install.bat`, `uninstall.bat` and `test/e2e/windows-helper.e2e.js`; expect to fix things on that first run. |

- Every test step writes a TAP report and `tools/test-summary.js` turns it into "N passed, M skipped, K failed" in the job summary, lists each skipped test with its reason, and fails the job on any failure, cancellation, unfinished report, or a run with fewer tests than expected (`--min-tests`). Skipped is never reported as passed.
- The RTL test needs Mozilla's Arabic language pack for the exact Firefox version. If the download fails the job warns ("RTL not tested") and the summary lists the RTL test as skipped.
- **Tool pinning.** web-ext is an exact `devDependency` (8.10.0, the version `npx web-ext@8` was resolving to) with `package-lock.json`; CI installs it with `npm ci`, `check-zip.js` uses the local binary, and `engines` asks for Node 22+. It is a development tool only: nothing from `node_modules` enters the store zip (`check:zip` proves the zip is exactly `extension/`). `npm audit` reports advisories in web-ext 8's own dependency tree (dev tooling, never shipped); the fix is web-ext 10, a major upgrade left as a separate decision.
- Not covered by CI: Linux 153 ESR, beta/Developer Edition/Nightly, Flatpak, Snap, real batteries, signed-XPI install/update, Windows (manual job only).

### Baseline (2026-12-14, main `5f6bfe0`, 1.9.0, before CI changes)

Measured on this Mac (Node 22.22.3, Docker running, so the Windows PowerShell helper tests ran in a container instead of skipping):

| Check | Result |
| --- | --- |
| `npm test` | 97 passed, 0 skipped, 0 failed |
| `npm run lint` (web-ext 8.10.0) | 0 errors, 0 notices, 0 warnings |
| `npm run check:zip` | `battery_theme-1.9.0.zip`, 63 files, 55,000 bytes, matches `extension/` |
| `npm run check:shell` | pass |
| `npm run test:e2e`, Firefox 162.0 release (copied app, throwaway profile) | 19 passed, 2 skipped (RTL without language pack; Windows-only), 0 failed |

Without Docker or PowerShell, 17 of the unit tests (the Windows helper tests) skip; the 2026-12-14 audit recorded 80 passed / 17 skipped on a Linux VM for this reason. The plan's "83 pass / 17 Windows skips; e2e 15 pass / 1 RTL skip" refers to the `prototype/ambient-fullscreen` branch, which is not in this repository's refs.

After Package 0 (branch `test/ci-baseline`), same machine: unit 101 passed, 0 skipped, 0 failed (4 new tests for `tools/test-summary.js`); lint 0/0/0; zip unchanged; shell pass; e2e on Firefox 162.0 19 passed, 2 skipped (same two), 0 failed, run through the CI reporters and `test-summary.js`. Nothing under `extension/` or `host/` changed.

## Performance (measured 2026-11-20, this Mac unless noted)

| | 1.8.1 | 1.9.0 |
| --- | --- | --- |
| Store zip | 62,176 bytes, 116 files | 55,000 bytes, 63 files |
| macOS helper, idle | 0.21 CPU-seconds per 5 minutes | same (unchanged) |
| Linux helper, idle (Docker) | 0.37 CPU-seconds per 5 minutes | 0.29 |
| Theme repaints | 106 per full discharge + recharge | same |
| Firefox idle CPU with the extension | no measurable difference from without it (2.0-2.8 CPU-seconds per minute either way) | same |

A steady battery sends nothing and repaints nothing; a 2% step costs exactly one repaint (end-to-end tested).

## Full-screen notifications

Optional, off by default; the `notifications` permission is requested only from the popup when the user picks a mode. The decision is `notifyStep` in `theme-colors.js` (pure, tested in `test/notifications.test.js`); `background.js` only shows the notification and keeps the record in `storage.session.notified`.

- **Critical**: 10% or less, or 30 minutes or less left. Repeats every 15 minutes while it lasts. A click on the notification snoozes repeats for 30 minutes; a notification closing by itself does not.
- **20% + 10%** adds **low**: 20% or less, or 60 minutes or less, once per discharge.
- A band re-arms only once clearly out of it (above 15% / 25% *and* more than 45 / 75 minutes left). Before 2.0 a high level with little time left (heavy load) re-fired critical on every reading; fixed and tested.
- Plugging in clears everything, snooze included. A band is recorded as notified only once a notification was really shown, so granting the permission later still gets the next warning.
- macOS native full screen keeps Firefox's toolbar visible by default, so the theme stays on screen there; notifications are for video full screen and hidden toolbars. The `userChrome/battery-fullscreen.css` companion stays a documented experiment until checked on a real MacBook (Hide Toolbars on/off, hover reveal, vertical tabs, light/dark, exit restore).

## Address-field fill experiment (2026-12-15: killed)

Question: could a translucent `toolbar_field` over a hard-stop gradient image make the address field look *filled* to the battery level? Tested in real Firefox 162 at 1280 and 900 px wide (percentage-based SVG, like the gauge). Result: theme images are placed relative to the whole toolbar, while the field spans about 18% to 81% of the window, and that span moves with window width and with the buttons a user adds. At 82% the field looked 100% full, at 15% it looked empty; only near 50% was it right. That is the plan's first kill criterion (fill endpoint visibly wrong against the badge). The fill also paints the whole top bar, which undoes Address bar's neutral chrome. No branch was kept. The listing keeps "tints with your charge" and never promises a proportional fill inside the field.

## The tab-border constraint

On release Firefox an extension cannot outline or separately colour inactive tabs: `tab_background_separator` was removed in Firefox 89, `theme_experiment` is Developer Edition and Nightly only, and since Nova (157) the selected tab has no shadow. Real outlines come from the optional `userChrome/battery-theme.css`.

`userChrome/install-userchrome.sh` picks the profile named by the `[Install…]` section of `profiles.ini`. On current Firefox the profile marked `Default=1` is usually an old unused one, which the pre-1.9 installer would have chosen. With Firefox and Developer Edition both installed it asks, or takes `--all`.

## Release 2.0.0 checklist

Done in the repository (Packages 0 to 8, merged in order):
- Version `2.0.0` in `extension/manifest.json`; `npm run build` gives `web-ext-artifacts/address_bar_battery-2.0.0.zip`.
- Update path from the real 1.9.0 code checked in real Firefox: `node tools/check-update-path.js <1.9.0 extension dir>` (instructions in the file). Settings kept, Quiet read as Alert only, untouched installs get Gauge, a 1.9.0 extension accepts a 2.0 helper.
- Store screenshots in `docs/screenshots/2.0/`; listing text, version notes, captions and reviewer notes in `docs/amo-listing.md`.
- Repository links point at `github.com/william-ricchiuti/address-bar-battery`; GitHub still answers the old raw install URL that 1.9.0 shows.

Will's steps (each needs his own action; none is done by an agent):
1. Install links are pinned to `v2.0.0` (`REF` in `install.sh`, `setup-help.js`, README, listing; `test/release-pin.test.js` keeps them equal to the manifest version). Tag the commit that contains this pin as `v2.0.0` (a GitHub release with the zip), then build the zip from that tag. Until the tag exists the pinned links answer 404, but no released copy uses them yet: 1.9.0 shows the old `main` link, which still works. Next release: bump the version, re-pin (the test fails until you do), tag, build.
2. In the AMO developer hub for the existing listing: upload `address_bar_battery-2.0.0.zip` as a new version, paste the version notes, update name, summary, description, tags and screenshots from `docs/amo-listing.md`. Check whether the slug can change and whether the old one redirects; never create a second listing.
3. Optional before submitting: run the manual Windows CI job once (Actions > CI > Run workflow, tick "windows") and a real-MacBook check of the userChrome full-screen companion (still marked experimental).

## Open items

- **Windows** is unverified end to end. See "CI".
- **Snap** is unverified.
- A real Linux laptop battery, a real UPS and real multi-battery hardware have not been seen; only simulated sysfs trees.
- KDE, Xfce and other desktops: light/dark now comes from Firefox itself, which was verified on macOS and headless Linux only.
- Real sleep/wake and a real unplug were simulated (frozen processes, fake `pmset` events).
- Forced-colours / Windows high-contrast mode has not been looked at.
- There is no 2.0 popup screenshot: a headless capture cannot include the popup panel. Take it by hand if the listing needs one.
- How the optional tab outlines look in a real profile has still not been reviewed.
- `preview.html` is a mock-up and does not draw the meter line.

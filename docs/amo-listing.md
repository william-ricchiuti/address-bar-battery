# addons.mozilla.org listing (2.0.0)

Everything to paste into the developer hub for the existing listing (never create a second listing). Upload the zip from `npm run build` (`web-ext-artifacts/address_bar_battery-2.0.0.zip`) as a new version and choose **On this site**.

## Name

Address Bar Battery

(Display name only. The add-on ID `battery-theme@willy.dev`, the native host name and the storage keys do not change. Whether the slug can change is checked in the developer hub; if it cannot, keep the slug, the name still changes.)

## Summary (250 characters max)

Your address bar tints with your battery's charge, and the toolbar button shows the exact percentage. Unmistakable when low, even on a charger. Needs a small helper script, because Firefox can't read the battery itself.

## Description

Address Bar Battery puts your laptop's charge where you already look: the address bar.

- **The address bar is the battery.** The rest of Firefox stays neutral; the address field tints with your charge, green through amber to red, and the toolbar button shows the exact percentage.
- **Unmistakable when low, even plugged in.** From about 30% down the colour spreads to the active tab and toolbar. A nearly empty battery on a weak charger still looks urgent; blue means charging, from 30% up.
- **Gauge or Alert only, if you prefer.** Gauge fills the tab strip to your level. Alert only stays neutral, apart from a thin level line, until the battery is low. Existing users keep the style they had.
- **Low-battery notifications, if you want them.** Handy when the toolbar is hidden in full screen. Optional, at 10% (or 30 minutes left), or at 20% and 10%. Firefox asks for the notification permission only when you turn them on.
- **Polite about your theme.** Choose another theme and Address Bar Battery pauses itself instead of fighting it; one click resumes. (When you pause or remove it, Firefox shows its default look; to get a colour theme back, turn that theme off and on in Add-ons and Themes.)
- **Light and dark.** Pick one, or follow the system, on any operating system.
- **Colour-blind-safe option.** A neutral-to-orange palette that does not rely on telling red from green.
- **Vertical tabs and right-to-left Firefox** are supported.

**This add-on needs a helper.** Firefox does not let extensions read the battery, so Address Bar Battery uses a small open-source script on your computer that reads the battery and passes it to the extension. A setup page opens the first time: it shows what you will see, says exactly which files are installed where, and gives the one command to install (and the one to remove):

https://github.com/william-ricchiuti/address-bar-battery#install

It works on macOS. On Linux it is tested in real Firefox with a simulated battery, including Flatpak Firefox, but not yet on a real laptop. Snap Firefox is not tested. Windows support is experimental: the helper has never been run on a real Windows machine.

**Privacy.** Your settings and the current battery reading stay inside Firefox. Nothing is collected and nothing is sent. The extension and the helper make no network connections. The install command, which you run yourself, downloads the helper's three script files from this project on GitHub and checks them against checksums built into the installer. Notifications are optional and local.

Address Bar Battery never shows a made-up level. With no helper or no battery it leaves your own Firefox theme alone. If the helper stops answering, the last colour stays for up to about three minutes, then Firefox goes back to its default look.

## Version notes (2.0.0)

Battery Theme is now **Address Bar Battery**.
- New default for new installs: the Address bar style, with the percentage on the toolbar button. Existing installs keep their style; Quiet becomes Alert only.
- A low battery stays urgent on a charger, in every style.
- Choosing another theme now pauses the add-on instead of being painted over.
- New optional low-battery notifications.
- Safer helper: it never reports an unreadable battery as "no battery", sends a heartbeat so a stuck helper is restarted, and its installer checks downloads and never overwrites files it did not install.
- Clearer setup page: a preview, what changes, and every installed file listed.

## Categories

Appearance

## Tags

battery, address bar, theme, dynamic theme, laptop

## Links

- Homepage: https://github.com/william-ricchiuti/address-bar-battery
- Support site: https://github.com/william-ricchiuti/address-bar-battery/issues

## Licence

MIT

## Privacy policy

Not required: the manifest declares `data_collection_permissions: none`. If the form asks, use: "Your settings and the current battery reading are kept inside Firefox on your computer. Nothing is collected and nothing is sent to anyone."

## Screenshots

Use **`docs/screenshots/2.0/`** (2560x1600, the 2.0.0 look). Taken with `node tools/shoot.js docs/screenshots/2.0 store-1-healthy-dark …` from a real Firefox 162 driven by a simulated battery: the browser chrome is exactly what 2.0.0 draws. The page is a plain local article served as `example.org`, and the tab titles are generic, so no other product appears. There are no window buttons, because the capture is headless. The popup cannot be captured headless: take it by hand (click the battery button, capture the window) if you want it.

| File | Caption |
| --- | --- |
| `1-healthy-dark.png` | Your address bar is your battery: 82% here, with the exact level on the button. |
| `2-low-dark.png` | At 20% it turns orange and the chrome warms up. |
| `3-critical-dark.png` | Under 10% the browser is unmistakably red. |
| `4-charging-dark.png` | Blue while charging. |
| `6-low-light.png` | Works in light mode too. |
| `7-vertical-dark.png` | With vertical tabs. |
| `8-gauge-dark.png` | Prefer it loud? The Gauge style fills the tab strip to your level. |

**Take these again before the next release.** They show the 2.0.0 colours. Since then the address field is calmer when the battery is full and stronger when it is low.

## Notes to reviewer

Address Bar Battery uses native messaging because `navigator.getBattery` is not available to extensions in Firefox.

- **Native host:** `com.williamricchiuti.batterytheme`, a plain shell script (PowerShell on Windows). Source is in the same repository as the extension, under `host/`: https://github.com/william-ricchiuti/address-bar-battery
- **What the host does:** reads battery state from the OS and writes it to stdout as JSON: when it changes, and the unchanged state again at least once a minute (a heartbeat, so the extension can restart a stuck helper). It makes no network connections and ignores everything the extension sends it. A battery it cannot read is never reported as "no battery": it keeps the last reading and exits after a few failed reads.
  - macOS: `pmset -g batt`, `pmset -g` (low power mode), `defaults read -g AppleInterfaceStyle` (light/dark). It creates one named pipe in the temp directory for `pmset -g pslog` events.
  - Linux: files under `/sys/class/power_supply`; `gsettings` (light/dark) and `powerprofilesctl` (power saver) when present. It creates one named pipe in the temp directory, used only as a timer.
  - Windows: the `GetSystemPowerStatus` API; the `AppsUseLightTheme` value under `HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize` (light/dark); and a `Win32_Process` lookup of its own parent process ids at start, so it can exit when Firefox is gone. The shipped helper loads no code named by the environment.
- **Message shape:** `{"v":1,"has_battery":true,"percentage":78,"on_ac":false,"charging":false,"charged":false,"minutes_remaining":192,"low_power":false,"dark":true,"hb":60}`. The extension checks every message and turns it into a fixed shape; anything else is ignored.
- **To test with the host (macOS or Linux):** `curl -fsSL https://raw.githubusercontent.com/william-ricchiuti/address-bar-battery/v2.0.0/install.sh | bash`, then open the popup and choose Try again. It installs per user, without sudo, checks each downloaded file against SHA-256 checksums in `install.sh`, writes files atomically, never replaces a file it did not install, and runs the installed helper once as a check. Add `-s -- --uninstall` after `bash` to remove it. Or clone the repository and run `bash install.sh`. On Windows: `host\windows\install.bat` and `host\windows\uninstall.bat` from a copy of the repository.
- **To test without the host:** on first install a bundled setup page (`setup.html`) opens once, the toolbar button shows "?", and the popup explains the setup. The browser theme is left untouched.
- **Permissions:** `theme` (apply colours), `nativeMessaging` (talk to the helper), `alarms` (reconnect to the helper after a failure, restart a stuck one), `storage` (`storage.local`: user settings, and `pausedBy` when the add-on paused itself for another theme; `storage.session`: current battery reading for the popup, what was last painted, helper light/dark value, reconnect counters, and notification band state). `notifications` is an optional permission, requested only from the popup when the user turns on low-battery notifications.
- **Theme takeover:** while active the add-on applies a dynamic theme. If the user chooses another theme, it pauses itself (it does not repaint over it) and the popup offers Resume. When our theme is removed, Firefox shows its default look rather than a previously selected colour theme (Firefox behaviour; the add-on does not request `management` to re-enable it).
- **Code:** no minification, no remote code, no third-party libraries. The submitted files are the source. `gauge/*.svg` are 51 tiny static images (one per 2% of charge) generated by `tools/build-gauge.js` in the repository; Firefox requires theme images to be packaged files. The theme refers to them with a URL fragment that selects the light or right-to-left variant through CSS inside the image; no script is involved.
- **Language:** the UI is English only. `browser.i18n.getMessage("@@bidi_dir")` is read once to mirror the gauge in right-to-left Firefox.

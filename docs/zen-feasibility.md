# Battery Theme in Zen Browser: feasibility (Phase 1)

Date: 2026-12-04. Tested build: **Zen 1.24.3b** (BuildID 20261118023529, Gecko **160.0.1**), macOS, installed at `/Applications/Zen.app`.

Every live test ran with the project's end-to-end harness (`test/e2e/harness.js`) pointed at Zen through `FIREFOX_BIN`. Each launch gets a throwaway profile and a throwaway `HOME`, so the owner's real Zen profile (which was running at the time) and the installed helper were not touched. The probe scripts were scratch files and are not committed.

Labels: **Verified** means seen in a live Zen run or read from the code Zen ships (`omni.ja` inside the installed app). **Source** means read from `zen-browser/desktop` or `zen-browser/theme-store` on GitHub but not run. **Inferred** means reasoned from the above or from issue reports, not checked.

## Summary

- The helper and the extension **work** in Zen: the native helper connects, the toolbar button shows the level and colour, and the popup works.
- The theme **does nothing** in stock Zen. Zen ships `zen.theme.disable-lightweight = true`, which makes Firefox's theme code ignore every extension theme, ours included. `browser.theme.update()` succeeds and the extension thinks it painted.
- With that pref set to `false`, Firefox writes the theme's CSS variables (`--lwt-accent-color`, `--lwt-additional-images` holding the gauge, and others), but **Zen's own interface still paints none of them**. Its sidebar and top bar are transparent over the window background.
- A CSS rule in the browser window that reads those variables **can** draw the gauge (proof below). That's what a Zen Mod is.

**Recommendation: (c) needs a companion Zen Mod.** The mod only works once the user sets `zen.theme.disable-lightweight` to `false`. See "Recommendation" for the cost.

## 1. Is Zen installed?

**Verified.** `/Applications/Zen.app`, version 1.24.3b, Gecko 160.0.1 (`Contents/Resources/platform.ini`). Profiles live in `~/Library/Application Support/zen/`.

## 2a. Which Firefox theme keys Zen applies

**Verified (Zen's shipped code and a live run):**

- Zen sets `pref("zen.theme.disable-lightweight", true)` by default. Its patch to `LightweightThemeConsumer.sys.mjs` adds `|| Services.prefs.getBoolPref("zen.theme.disable-lightweight")` to the check that swaps in the default theme. Result: **no theme key is applied at all** in stock Zen. The window keeps `theme-effective-id=default-theme@mozilla.org`, never gets the `lwtheme` attribute, and none of the `--lwt-*` variables are set.
- Zen's patch also changes the `frame` fallback from `white` to `var(--zen-colors-primary)`, which is used only when a theme sets no frame colour.

**With `zen.theme.disable-lightweight = false` (verified, live run at 82%, 15% and 46% charging):**

| Theme value | Variable Firefox sets | Painted by Zen's own interface? |
| --- | --- | --- |
| `frame` | `--lwt-accent-color` (e.g. `rgb(119, 63, 44)` at 15%) | **No.** `#navigator-toolbox` (Zen's sidebar), `#nav-bar`, `#TabsToolbar`, `#zen-main-app-wrapper` and `#browser` all compute to `rgba(0, 0, 0, 0)`. |
| `tab_background_text` | `--lwt-text-color` | No visible effect: Zen sets `--toolbar-color` from its own `--toolbox-textcolor`. |
| `images.additional_backgrounds` (the gauge) | `--lwt-additional-images` (`gauge/r6-16.svg`) | **No.** No element in the window uses it as a background. |
| `toolbar` | `--toolbar-bgcolor` | Empty. Zen's `zen-theme.css` controls toolbar colours with `!important`. |
| `tab_selected` | `--tab-selected-bgcolor` | Empty. The selected tab keeps Zen's own translucent white. |
| `toolbar_field` | `--toolbar-field-background-color` | No. Zen sets it `!important` from its accent colour. |
| `sidebar` | `--sidebar-background-color` | Set, but that's Firefox's bookmarks/history sidebar, which is hidden in Zen's layout. |

The rendered pixel at the top of the window is the snapshot's backdrop colour blended through, so Zen's chrome is see-through and the colour comes from Zen's own window background or workspace gradient (`--zen-main-browser-background`, set by `ZenGradientGenerator`). Our theme doesn't change it.

**Not checked:** headful rendering with real macOS vibrancy, Linux and Windows. Headless snapshots show transparent chrome as grey, but the computed styles above don't depend on that.

Screenshots (headless, 1280×600, 5 tabs; the battery icon at the top of the sidebar is the extension's button):

| | Stock Zen | Stock Zen + simulated mod (pref off) |
| --- | --- | --- |
| Normal, 82% | ![](zen/stock-normal.png) | ![](zen/mod-proof-normal.png) |
| Low, 15% | ![](zen/stock-low.png) | ![](zen/mod-proof-low.png) |
| Charging, 46% | ![](zen/stock-charging.png) | ![](zen/mod-proof-charging.png) |

With the pref off and no mod, the window looks the same as stock: `zen/lightweight-on-low.png`.

The "simulated mod" is one rule added to the browser window:

```css
:root[lwtheme] #navigator-toolbox {
  background-color: var(--lwt-accent-color) !important;
  background-image: var(--lwt-additional-images) !important;
  background-repeat: no-repeat !important;
  background-size: 100% 100% !important;
}
```

It shows that the variables reach CSS in the window and that the gauge image renders there. It isn't a design: the gauge was drawn for a horizontal tab strip, so it stretches across the sidebar's width.

## 2b. Native messaging host folders

| OS | Folder Zen reads | Same as Firefox? | Status |
| --- | --- | --- | --- |
| macOS | `~/Library/Application Support/Mozilla/NativeMessagingHosts/` | Yes | **Verified.** The harness writes the manifest only there, and Zen 1.24.3b started the helper and received readings (the e2e tests for misbehaving helpers pass, and the button shows each level). Zen's build patch keeps the macOS user folder as `Mozilla`. Issues #10622 and #13214 say a `zen/NativeMessagingHosts` folder is **not** read. |
| Linux | `~/.mozilla/native-messaging-hosts/` | Yes | **Inferred** from issue #10622 (open, from 1.16.1b): manifests in `~/.zen/native-messaging-hosts/` are ignored, `~/.mozilla/...` works. Zen's `moz-configure.patch` renames the Linux user folder to `zen`, so this could change in a future release. Not run. |
| Linux, Flatpak Zen | `~/.var/app/app.zen_browser.zen/.mozilla/native-messaging-hosts/` | Same pattern as Flatpak Firefox, different app id | **Inferred.** The app id `app.zen_browser.zen` is verified (`build/flatpak/app.zen_browser.zen.yml.template`). The folder is inferred by analogy with Flatpak Firefox. Issue #11084 says the Flatpak sandbox blocks hosts that live outside it, which is why `install.sh` copies the helper inside for Firefox. |
| Windows | Registry `HKCU\Software\Mozilla\NativeMessagingHosts\<name>` | Yes | **Verified in code:** Zen's shipped `NativeManifests.sys.mjs` hardcodes `REGPATH = "Software\\Mozilla"`. **But** issue #15432 (open, since 1.22.x) reports Zen on Windows starting the host process while the connection never works. Our Windows helper has never run anywhere, so expect trouble. |

There was a macOS regression in 1.21.15b where `connectNative()` never started any host (#15123, #15379). It was fixed in 1.22.1b, and 1.24.3b works.

**Effect on us:** on macOS and (probably) native Linux, the existing `install.sh` already puts the manifest where Zen looks. No change is needed. Flatpak Zen would need the same second copy that `install.sh` makes for Flatpak Firefox, under `app.zen_browser.zen`.

## 2c. Where Zen keeps profiles

| OS | Folder | Status |
| --- | --- | --- |
| macOS | `~/Library/Application Support/zen/` (`profiles.ini`, `installs.ini`, `Profiles/`) | **Verified** on this Mac. `profiles.ini` has the same `[Install…]` section that `install-userchrome.sh` already uses to pick the profile in use. |
| Linux | `~/.zen/` | **Inferred** from `moz-configure.patch` (user folder `zen`) and issue #10622. Zen's `nsXREDirProvider` patch also touches the XDG path logic, so `~/.config/zen/` is possible on new installs. Not run. |
| Linux, Flatpak | `~/.var/app/app.zen_browser.zen/.zen/` | **Inferred.** |
| Windows | `%APPDATA%\zen\` | **Inferred** from vendor/profile name patches. Not checked. |

`install-userchrome.sh` only looks in Firefox folders today. Pointing it at the folders above would work for its `[Install…]` logic. Note that **Zen also ships `toolkit.legacyUserProfileCustomizations.stylesheets = false`** (verified), the same as Firefox, so the user still has to flip it. In Zen, a Mod is the more natural way to add CSS than `userChrome.css`.

## 2d. Can a Zen Mod read the theme's CSS variables?

- **How mods load (verified in shipped `ZenMods.mjs`):** each mod's `chrome.css` is gathered into `<profile>/chrome/zen-themes.css` and applied to the browser window by a native Zen service (`@mozilla.org/zen/mods-backend;1`). Mod settings become prefs. `string` settings become `--<pref-name-with-dashes>` on `:root`, and `dropdown` settings become attributes on a hidden element with the mod's name. (`checkbox` settings are read in CSS through a pref media query. That part wasn't checked.)
- **Reading `--lwt-*` (verified, live):** a stylesheet in the browser window resolves `var(--lwt-accent-color)` and `var(--lwt-additional-images)` to our current values **only when `zen.theme.disable-lightweight` is `false`**. In stock Zen both resolve to the fallback (`none`), because Firefox never sets them.
- **Can a mod flip the pref itself?** No, by default (verified in code): Zen sets a mod setting's `defaultValue` only when that pref doesn't exist yet, and `zen.theme.disable-lightweight` always exists. **Inferred, untested:** a mod could offer a checkbox setting bound to `zen.theme.disable-lightweight`, so the user turns it on from the mod's settings instead of `about:config`. Whether the store reviewers accept a mod that changes a Zen core pref is unknown.
- **Side effects of turning the pref off (partly verified):** in our runs, Zen's own surfaces looked and computed the same with it on or off. The only things that change are our variables and Firefox's (hidden) sidebar colour. Zen turned extension themes off on purpose, and this hasn't been tried with other themes, workspaces with gradients, or private windows.

## 2e. Mod submission format and rules (Source: `zen-browser/theme-store`, `main`, last pushed 2026-07-23)

- **New mods are submitted through a GitHub issue, not a pull request.** Use the "Submit a theme" form with the title `[create-theme]: <name>`. A bot creates the files and opens the PR itself. Updates and deletions are pull requests.
- Form fields: **Name** (25 characters at most), **Description** (100 at most), Homepage (HTTPS), **Image** (PNG URL, required), **Theme Styles** (CSS with any `@-moz-document url-prefix('chrome://')` wrapper removed), **Readme** (markdown, required), and **Preferences** (JSON, optional).
- Files the bot writes: `themes/<uuid>/chrome.css`, `readme.md`, `image.png`, `preferences.json`.
- `preferences.json` is a list of `{ property, label, type, defaultValue?, options?, disabledOn?, placeholder? }`. `type` is `checkbox`, `dropdown` or `string`. `property` may contain only letters, digits, `.`, `-` and `_`. `disabledOn` takes values from `linux`, `macos` and `windows`.
- "JSON colour themes" are deprecated: the script exits with "Color themes have been deprecated".
- **Licence:** everything in the store is under **CC BY-NC-SA 4.0**, and maintainers may edit mods without notice. Our project is MIT. Submitting the mod CSS would put that file under CC BY-NC-SA in the store. Our own copy could stay MIT, but that's the owner's call.

## 3. Live test results (Zen 1.24.3b, macOS)

`extension.e2e.js` was run twice against Zen: once as shipped, and once from a scratch copy of the harness that adds `zen.theme.disable-lightweight: false` to the throwaway profile's prefs.

```bash
FIREFOX_BIN=/Applications/Zen.app/Contents/MacOS/zen node --test --test-concurrency=1 test/e2e/extension.e2e.js
```

| Test | Stock Zen | Pref off |
| --- | --- | --- |
| a battery reading themes the real browser window | fail (a) | fail (b) |
| extreme and odd readings | fail (a) | pass |
| unchanged level costs no repaint; a 2% step costs one | fail (a) | pass |
| no battery / no helper leave the user's theme alone | fail (a) | pass |
| helpers that misbehave never leave a wrong reading | pass | pass |
| a helper that starts but never answers is reported | pass | pass |
| pause hands the theme back | fail (a) | pass |
| popup controls change the real theme | fail (a) | pass |
| flash at 20% | fail (a) | pass |
| new windows and private windows get the theme | fail (a) | pass |
| closing the browser ends the helper | fail (a) | pass |
| light/dark follows the OS | fail (a) | pass |
| vertical tabs | skipped (c) | skipped (c) |
| right-to-left | skipped (no language pack) | skipped |
| another add-on changing the theme is not fought forever | fail (a) | pass |
| the gauge as actually drawn (pixels) | fail (a) | fail (b) |
| **Total** | 2 pass, 12 fail, 2 skipped | **12 pass, 2 fail, 2 skipped** |

- (a) Times out waiting for `--lwt-accent-color`, which stock Zen never sets. Each of these tests waits for the theme first, so they say nothing else about the extension. "Closing ends the helper" also fails here only because it waits for the theme before it closes.
- (b) The variables are right, but the painted pixels aren't: the selected tab stays `color(srgb 0.78 0.81 0.85 / 0.22)` (Zen's own colour), and the filled part of the gauge shows the snapshot's magenta backdrop (`163,26,163`), meaning nothing is painted there. This is the same finding as 2a.
- (c) The harness reads the browser version as 1.24, Zen's own version number, and so treats Zen as older than Firefox 157. A Phase 2 test change would need to read the Gecko version (`Services.appinfo.platformVersion`) instead.

`real-helper.e2e.js` was not run to completion. In the stock-Zen run, the headless Zen from the last `extension.e2e.js` test never exited (it was stuck for more than 80 minutes after the final result), so the runner never got to the real-helper file. Whether that is a Zen shutdown problem under Marionette or a harness teardown problem is unclear. The helper itself is shown working by the "misbehaving helper" tests and by the live `storage.session.view` check below.

So the extension's whole logic (helper handling, colour model, repaint budget, pause, flash, windows, light/dark) runs correctly in Zen. Only the painting is missing.

What works in stock Zen (verified): the helper connects from the standard Mozilla folder. The extension's `storage.session.view` is `battery`. The toolbar button (in Zen it sits at the top of the sidebar) draws the battery icon in the level colour: amber at 42%, red at 0%, green at 60%. The popup opens and shows the percentage and settings.

What doesn't (verified): every colour change in the window, in all three states, in normal and compact mode.

How to try it by hand in the owner's own Zen (not done here, since it changes a real profile):

1. Install the helper as usual (`bash install.sh`). Zen reads the same manifest.
2. In Zen, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and pick `extension/manifest.json`.
3. Click the battery button at the top of the sidebar: it should show your real percentage.
4. Optional: in `about:config`, set `zen.theme.disable-lightweight` to `false`. Nothing visible changes yet; the mod is what would use it. Set it back to `true` to undo.

## Recommendation: (c) needs a companion Zen Mod

- **(a) Works as-is:** no. Only the toolbar button and popup work.
- **(b) Small fixes:** no extension-side fix exists. An extension can only theme through `browser.theme`, and Zen discards that. Its interface wouldn't paint the values even if it didn't.
- **(c) Companion Zen Mod:** yes, with one catch. The extension stays as it is (helper, colour model, gauge images). A CSS-only mod in `zen-mod/` paints Zen's sidebar edge or top bar, and compact mode's floating sidebar, from `--lwt-accent-color`, `--lwt-text-color` and `--lwt-additional-images`. **The catch:** the user must set `zen.theme.disable-lightweight = false` (in `about:config`, or maybe through a mod checkbox; see 2d). Without it the mod has nothing to read, and it should fall back to drawing nothing.
- **(d) Not worth it:** a fair choice if a manual `about:config` step is too much for users. Zen users do tend to be used to mods and `about:config`.

Rough Phase 2 scope if approved:

1. `zen-mod/chrome.css`: a thin gauge strip along the sidebar's inner edge and/or top, with a compact-mode variant. Probably a new vertical gauge design: today's images are horizontal and need `background-size` tricks or new SVGs. **Open question:** a vertical gauge would mean adding images to the extension (more `gauge/` files and a `GAUGE_REV` bump), which goes against "no new JavaScript" only if we also need to choose them in `background.js`. A CSS-only first version can reuse the horizontal image as a top strip.
2. `zen-mod/preferences.json`, `readme.md` and a screenshot in the store format above.
3. `install.sh`: a Flatpak Zen copy of the helper under `~/.var/app/app.zen_browser.zen/...`, following the Flatpak Firefox pattern (unverified until run).
4. Optionally, Zen folders in `install-userchrome.sh`, though a Mod makes that mostly unnecessary.
5. README: a Zen section covering the pref, the mod and what works.

Not verified and worth doing before shipping: Linux Zen (native and Flatpak) helper paths, Windows Zen at all, headful rendering with macOS vibrancy and workspace gradients, and whether the store accepts a mod that depends on a core pref.

## Phase 2: what was built (2026-12-04)

Approved by the owner. The changes:

- **`zen-mod/`**, a CSS-only companion mod in the store's layout (`chrome.css`, `preferences.json`, `readme.md`, `image.png`):
  - It paints Zen's window background layer (`#zen-browser-background`, where Zen draws its workspace gradient) with `--lwt-accent-color` and hides the gradient on top of it.
  - In compact mode, it also paints the floating sidebar (`#navigator-toolbox`).
  - It draws the add-on's gauge image (`--lwt-additional-images`) as an 8px strip along the top of the sidebar.
  - Every rule requires `:root[lwtheme]`, so in stock Zen (pref still `true`) it draws nothing.
  - Settings: a checkbox **Keep Zen's own window colours**, `battery-theme.zen.keep-zen-frame`, default off. It's an opt-out, written as `@media not -moz-pref(...)`, so an unset pref means on, which also holds when the file is used as a plain `userChrome.css`. A dropdown **Battery gauge**, `battery-theme.zen.gauge`: `strip` (default), `sidebar` or `off`. The off value isn't called `none`, because Zen's settings page keeps `none` for its own empty entry and saves it as an empty pref.
  - The dropdown is read through Zen's hidden `#theme-Battery-Theme` element, so the mod's store name must stay **Battery Theme**.
- **Extension:** no change. The vertical-gauge question from Phase 1 is set aside: the existing horizontal gauge works as a top strip and, optionally, over the whole sidebar.
- **`host/linux/install.sh` / `uninstall.sh`:** a Flatpak Zen (`app.zen_browser.zen`) gets its own copy of the helper, following the Flatpak Firefox pattern, and the installer says it's untested. Native Linux Zen needed no change (`~/.mozilla/native-messaging-hosts`, inferred). macOS needed no change (verified).
- **Test harness:** `firefoxVersion()` now reads the Gecko version from `platform.ini` (Zen 1.24.3b → 160), and `isZen()` checks `application.ini`. Firefox still reads as 161.
- **`test/e2e/zen-mod.e2e.js`** (skipped unless `FIREFOX_BIN` is Zen). It installs the mod into the throwaway profile the way Zen's own mod manager lays it out (`zen-themes.json` plus `chrome/zen-themes/<id>/`) and toggles `zen.mods.updated-value-observer` (a boolean) so that Zen's real loader builds and applies it. Results on Zen 1.24.3b: **6/6 pass**. The tests cover:
  - frame colour and gauge strip at 15%;
  - following charging and 82%;
  - the sidebar gauge, the gauge turned off and the "keep Zen's colours" setting;
  - stock Zen drawing nothing;
  - the compact-mode floating sidebar;
  - screenshots.
- **`test/installers-linux-sandbox.test.js`:** a Flatpak Zen test (install, message, uninstall).

Screenshots (headless 1280×800, real mod loaded by Zen; the empty tab renders see-through in a headless snapshot, so the page area shows the frame colour):

| Normal, 82% | Low, 15% | Charging, 46% |
| --- | --- | --- |
| ![](zen/mod-normal.png) | ![](zen/mod-low.png) | ![](zen/mod-charging.png) |
| **Whole-sidebar gauge, 34%** | **Light, 20%** | |
| ![](zen/mod-sidebar.png) | ![](zen/mod-light.png) | |

Checks run:

- `node --test test/*.test.js`: 98/98 pass.
- `npx --yes web-ext@8 lint --source-dir extension`: 0 errors, 0 warnings, 0 notices.
- `shellcheck host/linux/*.sh`: clean.
- Firefox 161: the vertical-tabs e2e test (the one that depends on the version check) passes, and the Zen tests skip themselves.

Still not done or not verified:

- **Not submitted to the Zen mod store.** That needs the owner. Submission is an issue form, and the store licence is CC BY-NC-SA 4.0 (see 2e).
- The `userChrome.css` route the README offers until the mod is in the store is untested.
- Headful rendering with real macOS vibrancy. Linux Zen (native and Flatpak) and Windows Zen were not run at all.
- `extension.e2e.js` still expects Firefox's painted surfaces. Against Zen it fails as listed in section 3, and that is expected.
- After the last test of a run, the headless Zen sometimes doesn't quit (seen once in Phase 1). The harness's kill fallback didn't catch that case.

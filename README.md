# Address Bar Battery

Your Firefox address bar changes colour with your laptop battery: green when it's fine, orange when it's getting low, red when you need a charger, blue while it charges.

![The Firefox toolbar at 82%, 20%, 8% and 60% charging, in dark and light: the address bar is green, orange, red and blue](docs/states.svg)

*Drawn from the add-on's own colour code. It is not a Firefox screenshot.*

Your computer already has a battery icon. It sits in a corner and looks much the same at 60% and at 9%. The address bar is where you're already looking, so a red one is hard to miss. The toolbar button shows the exact number.

Firefox can't read the battery by itself, so there are two parts: the **add-on**, and a small **helper** script that reads the battery and passes it on. The helper makes no network connections, and nothing about you is collected.

## Does it work on my computer?

| System | |
| --- | --- |
| macOS | Works. |
| Linux | Tested in real Firefox with a simulated battery, including Flatpak Firefox. Not yet on a real laptop. |
| Linux, Snap Firefox | Not tested. |
| Windows | Experimental. The helper has never been run on a real Windows machine. |

Needs Firefox 140 or later.

## Install

**1. The add-on.** Get it from [addons.mozilla.org](https://addons.mozilla.org/en-US/firefox/addon/address-bar-battery/). A setup page opens with the command for step 2.

**2. The helper.** On macOS or Linux, in a terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/william-ricchiuti/address-bar-battery/v2.0.0/install.sh | bash
```

It downloads three small scripts (the helper, its installer and its uninstaller), checks them against known checksums and installs them for your user only, without `sudo`. To read them first, clone this repository and run `bash install.sh` in it.

On Windows (never run on a real machine, see above), download this repository and run `host\windows\install.bat`.

## Using it

Click the battery button for the percentage, the time left and the settings. Besides the address bar style there is **Gauge**, which fills the whole tab strip up to your level, and **Alert only**, which stays neutral, apart from a thin level line, until the battery is low. There is a colour-blind safe palette, and optional notifications for full screen. [All settings](docs/SETTINGS.md).

It takes the place of your Firefox theme while it runs. Choose another theme and it pauses itself.

A **?** on the button means the helper isn't answering: click it, then **Try again**.

To see every colour without draining your battery, download this repository and open `preview.html` in a browser.

Firefox doesn't let add-ons outline tabs. If you want outlines too, there is an [optional stylesheet](userChrome/README.md).

## Uninstall

1. If you added the tab outlines, remove them first: `bash userChrome/install-userchrome.sh --uninstall`
2. Remove the add-on in `about:addons`.
3. Remove the helper:

```bash
curl -fsSL https://raw.githubusercontent.com/william-ricchiuti/address-bar-battery/v2.0.0/install.sh | bash -s -- --uninstall
```

On Windows, run `host\windows\uninstall.bat`.

## Development

```bash
npm ci               # once: installs web-ext, the only development tool
npm test             # unit tests
npm run check        # unit tests, lint and store zip check
npm run test:e2e     # end-to-end tests in a real Firefox (FIREFOX_BIN picks the build)
npm run check:all    # all of the above and shellcheck
npm run test:linux   # unit and end-to-end tests on Linux, in Docker
npm start            # run in a scratch Firefox profile
```

To load the add-on by hand, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick `extension/manifest.json`. Firefox removes it when it restarts.

- `extension/theme-colors.js` is the whole colour model. Tests check text and icon contrast at every battery level in every style, and simulate three kinds of colour blindness.
- `extension/background.js` talks to the helper and applies the theme.
- `host/` has the helper for each system. `host/mac/battery-host.sh --json` prints what it would send.
- The end-to-end tests use a throwaway profile and home folder. They never touch your own Firefox or your installed helper.
- After changing colours or gauge images, run `npm run states` and `npm run gauge`. Tests fail when either is out of date.

[How it works and why](docs/DESIGN.md) · [Releasing](docs/RELEASING.md) · [Changelog](CHANGELOG.md) · [Store listing](docs/amo-listing.md)

## Licence

MIT. See [LICENSE](LICENSE).

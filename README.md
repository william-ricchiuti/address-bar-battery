# Address Bar Battery

[![CI](https://github.com/william-ricchiuti/address-bar-battery/actions/workflows/ci.yml/badge.svg)](https://github.com/william-ricchiuti/address-bar-battery/actions/workflows/ci.yml)

Your Firefox address bar changes colour with your laptop battery: green when it's fine, orange when it's getting low, red when you need a charger. While it charges it is blue, from 30% up.

![The Firefox toolbar at 82%, 20%, 8% and 60% charging, in dark and light: the address bar is green, orange, red and blue](docs/states.svg)

*Drawn from the add-on's own colour code. It is not a Firefox screenshot.*

The battery icon in the corner looks much the same at 60% and at 9%. A red address bar is hard to miss. The toolbar button shows the exact number.

Firefox can't read the battery by itself, so there are two parts: the **add-on**, and a small **helper** script that reads the battery. The helper makes no network connections, and nothing about you is collected.

## Does it work on my computer?

| System | |
| --- | --- |
| macOS | Works. |
| Linux | Tested with a simulated battery, including Flatpak Firefox. Not yet on a real laptop. |
| Linux, Snap Firefox | Not tested. |
| Windows | Experimental. The helper has never been run on a real Windows machine. |

Needs Firefox 140 or later.

## Install

**1. The add-on.** Get it from [addons.mozilla.org](https://addons.mozilla.org/en-US/firefox/addon/address-bar-battery/). A setup page opens with the command for step 2.

**2. The helper.** On macOS or Linux, in a terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/william-ricchiuti/address-bar-battery/v2.0.0/install.sh | bash
```

It downloads three small scripts, checks them against known checksums and installs the helper for your user only. Don't use `sudo`. To read them first, get the same release and install from it:

```bash
git clone --branch v2.0.0 https://github.com/william-ricchiuti/address-bar-battery.git
bash address-bar-battery/install.sh
```

On Windows, download [version 2.0.0](https://github.com/william-ricchiuti/address-bar-battery/archive/refs/tags/v2.0.0.zip), unzip it and run `host\windows\install.bat`.

**3. Back in Firefox.** The setup page notices the helper by itself, or press **Check again**.

To update the helper later, run the install command again and restart Firefox.

## Using it

Click the battery button for the time left and the settings. Besides the address bar style there is **Gauge**, which fills the whole tab strip up to your level, and **Alert only**, which stays neutral, apart from a thin level line, until the battery is low. There is a colour-blind safe palette, and optional low-battery notifications. [All settings](docs/SETTINGS.md).

It takes the place of your Firefox theme while it runs. Choose another theme and it pauses itself. When you pause or remove it, Firefox shows its default look. To get a colour theme back, turn that theme off and on in Add-ons and Themes.

If the button shows a mark:

- **?** The helper isn't installed or isn't answering. Click it, run the install command if you haven't, then **Try again**.
- **!** The helper is too old. Run the install command again, then **Try again**.
- **-** This computer has no battery.

To see every colour, open `preview.html` from a downloaded copy of this repository. For outlines around tabs, which add-ons can't draw, there is an [optional stylesheet](userChrome/README.md).

## Uninstall

1. If you added the tab outlines, run `bash userChrome/install-userchrome.sh --uninstall` in a downloaded copy of this repository.
2. Remove the add-on in `about:addons`.
3. Remove the helper:

```bash
curl -fsSL https://raw.githubusercontent.com/william-ricchiuti/address-bar-battery/v2.0.0/install.sh | bash -s -- --uninstall
```

On Windows, run `host\windows\uninstall.bat` from the download.

## Development

[Every change is tested](.github/workflows/ci.yml) in real Firefox: the current release on Linux and macOS, and 140 ESR on Linux.

```bash
npm ci               # once, with Node 22 or later
npm run check        # unit tests, lint and store zip check
npm run test:e2e     # end-to-end tests in a real Firefox
npm run check:all    # all of the above and shellcheck (needs shellcheck and Firefox)
npm run test:linux   # unit and end-to-end tests on Linux (needs Docker)
npm start            # run in a scratch Firefox profile
```

The tests never touch your own Firefox or your installed helper. After changing colours or gauge images, run `npm run states` and `npm run gauge`.

[How it works and why](docs/DESIGN.md) · [Releasing](docs/RELEASING.md) · [Changelog](CHANGELOG.md) · [Store listing](docs/amo-listing.md)

## Licence

MIT. See [LICENSE](LICENSE).

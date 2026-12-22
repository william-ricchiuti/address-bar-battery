# Changelog

## Unreleased

Fixed

- Address bar style: the address field no longer fades as the battery drains. It used to stand out most with a full battery and nearly vanish at 8%. A healthy battery and charging now look calmer than before.
- The popup stays readable at low battery: it no longer takes the theme's strongest red as its own background.
- The colour follows the level while charging, also with the tab-strip fill turned off. It could stay amber at 80%.
- **Try again** connects to a newly installed helper when an old or silent one was still running.
- Full-screen notifications: your choice is kept when Firefox's permission question closes the popup, and Critical repeats every 15 minutes even when the level stays the same.
- Text on inactive tabs is easier to read on strong colours.
- The "?", "-" and "!" on the toolbar button are large enough to read.
- The setup page says what really happens after "Keep my current theme", and describes the Windows helper correctly.
- Linux: time remaining is averaged and no longer jumps about. An empty battery bay is ignored.
- macOS and Linux: the installer says so when a computer has no battery. Linux: the uninstaller also looks where the helper was last installed, not only in the default folder.
- Tab outlines: the installer finds profiles in `~/.config/mozilla/firefox`.

## 2.0.0

- Battery Theme is now Address Bar Battery.
- New default for new installs: the Address bar style, with the percentage on the toolbar button. Existing installs keep their style; Quiet became Alert only.
- A low battery stays urgent on a charger, in every style.
- Choosing another theme pauses the add-on. It used to paint over your theme.
- Optional full-screen notifications.
- The helper never reports an unreadable battery as "no battery", sends a sign of life so a stuck one is restarted, and its installer checks downloads and never overwrites files it did not install.
- Setup page with a preview and a list of every installed file.

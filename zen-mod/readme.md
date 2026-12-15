# Battery Theme for Zen

Colours Zen's window with your laptop's battery level, using the
[Battery Theme](https://github.com/william-ricchiuti/battery-theme) add-on.
Green when full, amber, then red as it drains, blue while charging, and a
level gauge along the top of the sidebar.

This mod only paints. The colours come from the Battery Theme add-on and its
small helper program, which reads the battery. Both are needed.

## Setup

1. Install the Battery Theme helper and add-on (see the project's README).
2. In `about:config`, set `zen.theme.disable-lightweight` to `false`.
   Zen ignores extension themes by default; this pref lets Firefox pass the
   add-on's colours to the window, where this mod can use them. Zen's own look
   does not change when you flip it. Set it back to `true` to undo.
3. Enable this mod.

Without step 2 the mod does nothing at all.

## Settings

- **Keep Zen's own window colours:** leaves Zen's workspace colours on the
  window frame and shows only the gauge.
- **Battery gauge:** a strip along the top of the sidebar (default), the
  whole sidebar (like the tab strip in Firefox), or off.

The add-on's own settings (palette, intensity, the gauge on or off, pausing)
are in its popup: the battery button at the top of Zen's sidebar.

## Known limits

- Tested on Zen 1.24.3b on macOS only.
- When the battery colour is on, it replaces your workspace gradient.
- The rest of Zen's interface (tabs, address bar) keeps Zen's own colours.

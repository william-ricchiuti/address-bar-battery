// The extension's own logic, run on a stand-in for Firefox (fake-firefox.js):
// what is painted when, what the toolbar button says, the popup's controls,
// notifications, and recovering from a bad helper. Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const { fakeFirefox, reading } = require("./fake-firefox.js");
const C = require("../extension/theme-colors.js");

const settings = (extra) => ({ ...C.DEFAULT_SETTINGS, style: "tank", badge: true, ...extra });
const themeFor = (message, s) => C.buildTheme(message, s).theme.colors;

// A browser with the helper installed and one reading on screen.
async function running(first, { local, ...opts } = {}) {
  const ff = fakeFirefox({ local: { settings: settings(local) }, ...opts });
  ff.helper = (port) => port.say(first);
  await ff.startBackground();
  return ff;
}

test("the colour follows the level while plugged in, also with the tab-strip fill turned off", async () => {
  for (const style of ["tank", "vivid", "alert"]) {
    const ff = await running(reading(28, { on_ac: true, charging: true }), { local: { style, gauge: false } });
    await ff.advance(5000);
    for (const p of [30, 55, 80]) {
      const now = reading(p, { on_ac: true, charging: true });
      ff.ports[0].say(now);
      await ff.settle();
      const want = themeFor(now, settings({ style, gauge: false }));
      assert.strictEqual(ff.theme.colors.toolbar_field_border, want.toolbar_field_border, `${style}: charging at ${p}%`);
    }
  }
});

test("popup: the tab-strip fill is offered only in the styles that draw it", async () => {
  const ff = await running(reading(64));
  const popup = await ff.open("popup");
  assert.strictEqual(popup.$("gaugeRow").hidden, true, "Address bar draws no gauge");
  await popup.change("style", "vivid");
  assert.strictEqual(popup.$("gaugeRow").hidden, false, "Gauge does");
  assert.strictEqual(ff.storage.local.settings.gauge, true, "the stored choice is kept meanwhile");
  assert.match(ff.theme.images.additional_backgrounds[0], /gauge\/r9-64\.svg/, "and choosing it changes the theme");
});

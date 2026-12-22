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

test("Try again replaces a helper that is too old or silent, and leaves a working or starting one alone", async () => {
  for (const [name, useless, kind] of [
    ["too old", (port) => port.say({ percentage: 50, is_charging: false }), "old-helper"],
    ["silent", () => {}, "no-host"],
  ]) {
    const ff = fakeFirefox({ local: { settings: settings() } });
    ff.helper = useless;
    await ff.startBackground();
    const popup = await ff.open("popup");
    await popup.click("retry");
    if (kind === "no-host") assert.strictEqual(ff.ports.length, 1, `${name}: not judged silent in its first seconds`);
    await ff.advance(9000);
    assert.strictEqual(ff.storage.session.view.kind, kind, name);

    ff.helper = (port) => port.say(reading(50)); // the user installs a good one
    await popup.click("retry");
    assert.strictEqual(ff.storage.session.view.kind, "battery", `${name}: the new helper is used`);
    assert.ok(ff.ports.slice(0, -1).every((p) => p.closed), `${name}: the old one is let go`);
    const starts = ff.ports.length;
    await popup.click("retry");
    assert.strictEqual(ff.ports.length, starts, `${name}: a working helper is not restarted`);
  }
});

test("opening the popup never restarts a helper", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  ff.helper = () => {};
  await ff.startBackground();
  await ff.advance(9000);
  await ff.open("popup");
  assert.strictEqual(ff.ports.length, 1);
});

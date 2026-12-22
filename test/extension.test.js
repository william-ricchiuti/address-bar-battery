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

test("choosing notifications: the choice survives a reading that arrives during the question, and a no turns it off", async () => {
  const during = async (ff) => { ff.ports[0].say(reading(41)); await ff.settle(); };
  const yes = await running(reading(42), { onRequest: async (ff) => { await during(ff); return true; } });
  let popup = await yes.open("popup");
  const hint = popup.$("notifyHint").textContent;
  await popup.change("notify", "critical");
  assert.strictEqual(yes.storage.local.settings.notify, "critical", "saved as chosen");
  assert.strictEqual(popup.form.notify.value, "critical");
  assert.strictEqual(popup.$("notifyHint").textContent, hint, "no complaint left behind");

  const no = await running(reading(42), { onRequest: async (ff) => { await during(ff); return false; } });
  popup = await no.open("popup");
  await popup.change("notify", "critical");
  assert.strictEqual(no.storage.local.settings.notify, "off");
  assert.match(popup.$("notifyHint").textContent, /need permission/);

  // Firefox closes the popup when the question opens: the choice is already saved.
  let saved;
  const closed = await running(reading(42), { onRequest: async (ff) => { await ff.settle(); saved = ff.storage.local.settings.notify; return true; } });
  await (await closed.open("popup")).change("notify", "thresholds");
  assert.strictEqual(saved, "thresholds", "saved before the question is answered");
});

test("a low battery shows a warning, and clicking it snoozes even right after the permission was first granted", async () => {
  const ff = await running(reading(42), { local: { notify: "critical" } });
  ff.grant(); // granted while the background page is running
  ff.ports[0].say(reading(9, { minutes_remaining: 20 }));
  await ff.settle();
  assert.strictEqual(ff.shown.length, 1, "shown once");
  assert.match(ff.shown[0].title, /Battery 9%/);
  assert.match(ff.shown[0].message, /20m left.*Plug in now/);
  ff.clickNotification("battery-gauge-low");
  const keepSaying = async (minutes) => { // the helper's heartbeat, with an estimate that moves
    for (let i = 0; i < minutes; i++) { ff.ports[0].say(reading(9, { minutes_remaining: 20 - (i % 2) })); await ff.advance(60000); }
  };
  await keepSaying(28);
  assert.strictEqual(ff.shown.length, 1, "quiet for half an hour after a click");
  await keepSaying(5);
  assert.strictEqual(ff.shown.length, 2, "then it warns again");
});

test("setup page: after 'Keep my current theme' it says the theme is unchanged, and it is", async () => {
  for (const keep of [true, false]) {
    const ff = fakeFirefox();
    await ff.startBackground("install");
    assert.deepStrictEqual(ff.tabs, ["moz-extension://fake/setup.html"], "a new user without the helper gets the setup page");
    const setup = await ff.open("setup");
    if (keep) await setup.click("keepTheme");
    ff.helper = (port) => port.say(reading(82));
    await setup.click("check");
    await ff.advance(3000);
    assert.strictEqual(setup.$("done").hidden, false);
    assert.match(setup.$("doneText").textContent, keep ? /reports 82%\. Your theme is unchanged/ : /reports 82%\. Firefox will now follow/);
    assert.strictEqual(ff.paints.length > 0, !keep);
    assert.strictEqual(ff.storage.local.settings.style, "tank", "the fresh-install style is kept either way");
  }
});

test("setup page: says what the install command really does on this system", async () => {
  const text = async (os) => (await fakeFirefox({ os }).open("setup")).$("does").textContent;
  assert.match(await text("mac"), /downloads three small scripts/);
  assert.match(await text("linux"), /checksum/);
  const win = await text("win");
  assert.doesNotMatch(win, /download|checksum/, "install.bat copies files, it downloads nothing");
  assert.match(win, /copies three files.*registry entry/);
});

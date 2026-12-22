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

test("notifications: a no that arrives after the popup is gone leaves a popup that shows Off and can ask again", async () => {
  const ff = await running(reading(42), { onRequest: () => new Promise(() => {}) }); // the popup dies waiting
  (await ff.open("popup")).change("notify", "critical");
  await ff.settle();
  const popup = await ff.open("popup");
  assert.strictEqual(popup.form.notify.value, "off", "nothing is on without the permission");
  assert.match(popup.$("notifyHint").textContent, /Choose Critical/);
});

test("notifications: a battery that is already low warns as soon as they are allowed, and again while nothing changes", async () => {
  const ff = await running(reading(9), { local: { notify: "critical" } });
  const low = () => ff.shown.filter((n) => n.id === "battery-gauge-low").length;
  assert.strictEqual(low(), 0, "not allowed yet");
  ff.grant();
  await ff.settle();
  assert.strictEqual(low(), 1, "allowed: no waiting for the next change");
  ff.clickNotification("battery-gauge-test"); // clicking the test notification is not a snooze
  const steady = async (minutes) => { for (let i = 0; i < minutes; i++) { await ff.advance(60000); ff.ports[0].say(reading(9)); await ff.settle(); } };
  await steady(31);
  assert.strictEqual(low(), 3, "every 15 minutes, with the same reading each time");
  await steady(13);
  await ff.advance(60000);
  ff.ports[0].say(reading(8)); ff.ports[0].say(reading(7));
  await ff.settle();
  assert.strictEqual(low(), 4, "two readings in a row make one warning");
});

test("a helper that misses its heartbeat is restarted; a late message from the old one is ignored", async () => {
  const ff = await running(reading(50));
  ff.helper = (port) => port.say(reading(49));
  await ff.advance(4 * 60000);
  assert.ok(ff.ports.length >= 2, "restarted");
  assert.strictEqual(ff.ports[0].closed, true, "the stuck one is gone");
  ff.ports[0].onMessage.fire(reading(12));
  await ff.settle();
  assert.strictEqual(ff.storage.session.view.state.percentage, 49);
});

test("popup: at low battery it uses its own neutral surfaces, not the theme's red ones", async () => {
  const ff = await running(reading(8), { local: { style: "vivid" } });
  const { root } = await ff.open("popup");
  const { panel } = C.buildTheme(reading(8), settings({ style: "vivid" }));
  for (const name of Object.keys(panel)) assert.strictEqual(root.style[`--${name}`], C.css(panel[name]), name);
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

  // A click that lands before the woken page has loaded its record still counts.
  ff.helper = (port) => port.say(reading(9));
  ff.startBackground();
  ff.clickNotification("battery-gauge-low");
  await ff.settle();
  assert.ok(ff.storage.session.notified.snoozeUntil > ff.now, "snoozed");
  assert.ok(ff.storage.session.notified.critical, "and the record is kept");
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

test("toolbar button: shows the exact percentage, the time left, and what is wrong when there is no reading", async () => {
  const ff = await running(reading(42, { minutes_remaining: 192 }));
  assert.strictEqual(ff.button.badge, "42");
  assert.strictEqual(ff.button.title, "42% · On battery · 3h 12m left");
  ff.ports[0].say(reading(43, { on_ac: true, charging: true }));
  await ff.settle();
  assert.strictEqual(ff.button.badge, "43");
  assert.strictEqual(ff.button.title, "43% · Charging");
  const popup = await ff.open("popup");
  await popup.change("badge", false);
  assert.strictEqual(ff.button.badge, "", "the number can be turned off");

  const icon = () => Buffer.from(ff.button.icon.split(",")[1], "base64").toString();
  ff.ports[0].say({ v: 1, has_battery: false, percentage: null, on_ac: true, charging: false, charged: false, minutes_remaining: null, low_power: false, dark: true, hb: 60 });
  await ff.settle();
  assert.match(ff.button.title, /no battery/);
  assert.match(icon(), />-</);
  const alone = fakeFirefox({ local: { settings: settings() } });
  await alone.startBackground();
  assert.match(alone.button.title, /helper not connected/);
  assert.match(Buffer.from(alone.button.icon.split(",")[1], "base64").toString(), />\?</);
});

test("popup: each style, once clicked, is saved and painted", async () => {
  const ff = await running(reading(35));
  const popup = await ff.open("popup");
  for (const style of ["vivid", "alert", "tank"]) {
    await popup.change("style", style);
    assert.strictEqual(ff.storage.local.settings.style, style);
    assert.deepStrictEqual(ff.theme.colors, themeFor(reading(35), settings({ style })), style);
  }
});

test("someone else's theme pauses the tint and is left alone; Resume paints again", async () => {
  const ff = await running(reading(70));
  await ff.advance(20000);
  await ff.chooseTheme();
  await ff.advance(1000);
  assert.strictEqual(ff.storage.local.settings.enabled, false);
  assert.strictEqual(ff.theme.colors.frame, "#123456", "their theme is still there");
  assert.strictEqual(ff.button.badge, "70", "the button keeps showing the battery");
  const popup = await ff.open("popup");
  assert.strictEqual(popup.$("pausedForTheme").hidden, false);
  await popup.click("resume");
  assert.strictEqual(ff.theme.colors.frame, themeFor(reading(70), settings()).frame);
});

test("an unchanged battery costs nothing: an hour of heartbeats paints no theme", async () => {
  const ff = await running(reading(78));
  await ff.advance(10000);
  const before = ff.paints.length;
  for (let i = 0; i < 60; i++) { ff.ports[0].say(reading(78)); await ff.advance(60000); await ff.watchdog(); }
  assert.strictEqual(ff.paints.length, before);
  assert.strictEqual(ff.ports.length, 1, "and one helper is enough");
});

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

const icon = (ff) => Buffer.from(ff.button.icon.split(",")[1], "base64").toString();

test("dropping through 20% flashes once and settles; not when switched off, under reduced motion, or plugged in", async () => {
  for (const [name, local, reduced, extra, paints] of [
    ["on battery", {}, false, {}, 3], ["switched off", { motion: false }, false, {}, 1],
    ["reduced motion", {}, true, {}, 1], ["plugged in", {}, false, { on_ac: true }, 1],
  ]) {
    const ff = fakeFirefox({ local: { settings: settings({ style: "vivid", ...local }) } });
    ff.reducedMotion = reduced;
    ff.helper = (port) => port.say(reading(22, extra));
    await ff.startBackground();
    await ff.advance(5000);
    const before = ff.paints.length;
    ff.ports[0].say(reading(20, extra));
    await ff.advance(2000);
    assert.strictEqual(ff.paints.length - before, paints, name);
    assert.strictEqual(ff.theme.colors.frame, themeFor(reading(20, extra), settings({ style: "vivid" })).frame, `${name}: settled`);
  }
});

test("a helper that keeps crashing: its reading is withdrawn after three rounds, and trusted again once it stays up", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  const dies = (port) => { port.say(reading(50)); port.onDisconnect.fire(port); };
  ff.helper = dies;
  await ff.startBackground();
  await ff.watchdog();
  assert.strictEqual(ff.storage.session.view.kind, "battery", "two crashes: still shown");
  await ff.watchdog();
  assert.strictEqual(ff.storage.session.view.kind, "no-host", "three: withdrawn");
  const before = ff.paints.length;
  await ff.watchdog();
  assert.strictEqual(ff.paints.length, before, "the fourth reading is not painted, not even for a moment");
  assert.strictEqual(ff.storage.session.view.kind, "no-host");
  assert.strictEqual(ff.theme, null, "the user's own theme is back");
  ff.helper = (port) => port.say(reading(50));
  await ff.watchdog();
  assert.strictEqual(ff.storage.session.view.kind, "no-host", "not believed at once");
  await ff.advance(6000);
  assert.strictEqual(ff.storage.session.view.kind, "no-host", "nor after a few seconds");
  await ff.advance(30000);
  assert.strictEqual(ff.storage.session.view.kind, "battery", "believed after staying up");
  assert.strictEqual(ff.storage.session.quickDeaths, 0, "healthy again");
});

test("no helper: checks slow down after five failures and speed up again once it works", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  await ff.startBackground();
  assert.strictEqual(ff.alarm.periodInMinutes, 1);
  for (let i = 0; i < 4; i++) await ff.watchdog();
  assert.strictEqual(ff.ports.length, 5, "each check tries once");
  assert.strictEqual(ff.alarm.periodInMinutes, 5);
  ff.helper = (port) => port.say(reading(50));
  await ff.watchdog();
  assert.strictEqual(ff.storage.session.view.kind, "battery", "shown at once");
  await ff.advance(31000);
  assert.strictEqual(ff.alarm.periodInMinutes, 1, "once it has stayed up");
});

test("a helper that dies after working for a while is back in seconds, with the reading kept meanwhile", async () => {
  const ff = await running(reading(50));
  await ff.advance(40000);
  ff.ports[0].say(reading(49));
  ff.ports[0].onDisconnect.fire(ff.ports[0]);
  await ff.settle();
  assert.strictEqual(ff.storage.session.view.kind, "battery");
  await ff.advance(3000);
  assert.strictEqual(ff.ports.length, 2);
});

test("a woken background page keeps the reading and does not repaint", async () => {
  const ff = await running(reading(70, { dark: null }), { local: { style: "vivid" } });
  await ff.advance(10000);
  const before = ff.paints.length;
  ff.suspend();
  ff.helper = () => {}; // the new helper has not spoken yet
  await ff.startBackground();
  const popup = await ff.open("popup");
  assert.strictEqual(popup.$("percent").textContent, "70");
  assert.strictEqual(ff.paints.length, before, "nothing changed, nothing painted");
});

test("at browser start Firefox putting its own theme back is painted over, not taken for the user's choice", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  ff.helper = (port) => port.say(reading(70));
  await ff.browserStart();
  assert.strictEqual(ff.paints.length, 1);
  await ff.advance(2500);
  await ff.chooseTheme();
  await ff.advance(1000);
  assert.strictEqual(ff.storage.local.settings.enabled, true, "not paused");
  assert.strictEqual(ff.theme.colors.frame, themeFor(reading(70), settings()).frame, "ours again");
  const before = ff.paints.length;
  await ff.advance(3000);
  assert.strictEqual(ff.paints.length, before + 1, "and the first paint is repeated once for good measure");
});

test("a foreign theme that is gone again a moment later does not pause the tint", async () => {
  const ff = await running(reading(70));
  await ff.advance(20000);
  const ours = ff.theme;
  await ff.chooseTheme();
  ff.theme = ours;
  await ff.advance(1000);
  assert.strictEqual(ff.storage.local.settings.enabled, true);
});

test("a theme Firefox refused is painted at the next reading", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  ff.refuseThemes = true;
  ff.helper = (port) => port.say(reading(70));
  await ff.startBackground();
  assert.strictEqual(ff.theme, null);
  ff.refuseThemes = false;
  ff.ports[0].say(reading(70));
  await ff.settle();
  assert.strictEqual(ff.theme.colors.frame, themeFor(reading(70), settings()).frame);
});

test("Match system follows the OS at once, whatever the helper says", async () => {
  for (const dark of [null, true]) {
    const ff = await running(reading(70, { dark }), { local: { style: "vivid" } });
    await ff.setSystemDark(false);
    assert.strictEqual(ff.theme.colors.frame, themeFor(reading(70, { dark: false }), settings({ style: "vivid" })).frame, `helper says ${dark}`);
    assert.strictEqual(ff.storage.session.view.state.dark, false, "the popup too");
  }
});

test("right-to-left Firefox gets the mirrored gauge, left-to-right does not", async () => {
  for (const rtl of [true, false]) {
    const ff = await running(reading(70), { rtl, local: { style: "vivid" } });
    assert.strictEqual(ff.theme.images.additional_backgrounds[0], C.gaugeFile(true, 70, rtl, { palette: "classic", charging: false }));
  }
});

test("only a new install without settings is given the Address bar style", async () => {
  const seeded = async (reason, local) => {
    const ff = fakeFirefox({ local });
    ff.helper = (port) => port.say(reading(70));
    await ff.startBackground(reason);
    return ff.storage.local.settings;
  };
  assert.strictEqual((await seeded("install", {})).style, "tank");
  assert.strictEqual(await seeded("update", {}), undefined, "an update stores nothing");
  const mine = settings({ style: "alert", palette: "cvd" });
  assert.deepStrictEqual(await seeded("install", { settings: mine }), mine, "a reinstall keeps the user's settings");
});

test("toolbar icon: the pill fills to the level, the bolt shows only while charging, and no number outlives its reading", async () => {
  const ff = await running(reading(50, { low_power: true }));
  assert.match(icon(ff), /width="5\.6" height="3\.4"/, "half of 11.2");
  assert.doesNotMatch(icon(ff), /<path/);
  assert.match(ff.button.title, /Low Power Mode/);
  ff.ports[0].say(reading(50, { on_ac: true, charging: true }));
  await ff.settle();
  assert.match(icon(ff), /<path/);
  ff.ports[0].say({ v: 0 });
  await ff.settle();
  assert.strictEqual(ff.button.badge, "");
  assert.match(ff.button.title, /needs updating/);
});

test("the tint switched off: Firefox gets its theme back, the popup says so, the button keeps the number", async () => {
  const ff = await running(reading(70, { minutes_remaining: 61 }));
  const popup = await ff.open("popup");
  assert.strictEqual(popup.$("paused").hidden, true);
  await popup.change("enabled", false);
  assert.strictEqual(ff.theme, null);
  assert.strictEqual(popup.$("paused").hidden, false);
  assert.strictEqual(popup.$("pausedForTheme").hidden, true, "nobody chose another theme");
  assert.strictEqual(ff.button.badge, "70");
});

test("popup: shows level, bar, time and Low Power Mode, and follows new readings", async () => {
  const ff = await running(reading(70, { minutes_remaining: 61, low_power: true }));
  const { $ } = await ff.open("popup");
  const seen = () => [$("percent").textContent, $("fill").style.width, $("status").textContent, $("time").textContent, $("lowPower").hidden, $("notice").hidden];
  assert.deepStrictEqual(seen(), ["70", "70%", "On battery", "1h 01m left", false, true]);
  ff.ports[0].say(reading(71, { on_ac: true, charging: true }));
  await ff.settle();
  assert.deepStrictEqual(seen(), ["71", "71%", "Charging", "", true, true]);
});

test("popup: every control is saved", async () => {
  const ff = await running(reading(70));
  const popup = await ff.open("popup");
  for (const [name, value] of [["palette", "cvd"], ["appearance", "light"], ["motion", false], ["gauge", false], ["badge", false]]) {
    await popup.change(name, value);
    assert.strictEqual(ff.storage.local.settings[name], value, name);
  }
  popup.form.intensity.value = "1.5";
  await popup.$("intensity").fire("input"); // while dragging, before any change event
  await ff.settle();
  assert.strictEqual(ff.storage.local.settings.intensity, 1.5);
  assert.deepStrictEqual(ff.theme.colors, themeFor(reading(70), ff.storage.local.settings), "and painted at once");
});

test("popup without a reading: says which of the three problems it is, with this system's command", async () => {
  require("../extension/setup-help.js"); // sets globalThis.BatteryHelp
  const Help = globalThis.BatteryHelp;
  const ff = fakeFirefox({ os: "win", local: { settings: settings() } });
  await ff.startBackground();
  const popup = await ff.open("popup");
  const { $ } = popup;
  assert.match($("noticeTitle").textContent, /install the helper/);
  assert.strictEqual($("noticeCommand").textContent, Help.forPlatform("win").command);
  assert.deepStrictEqual([$("notice").hidden, $("battery").hidden, $("retry").hidden], [false, true, false]);
  await popup.click("retry");
  await ff.advance(3000);
  assert.match($("noticeTitle").textContent, /Still not connected/);
  ff.helper = (port) => port.say({ v: 0 });
  await popup.click("retry");
  await ff.advance(3000);
  assert.match($("noticeTitle").textContent, /needs updating/);
  ff.ports.at(-1).say({ v: 1, has_battery: false });
  await ff.settle();
  assert.match($("noticeTitle").textContent, /No battery/);
  assert.strictEqual($("retry").hidden, true);
});

test("setup page: Check again says what it found", async () => {
  const ff = fakeFirefox();
  await ff.startBackground("install");
  const setup = await ff.open("setup");
  await setup.click("copy");
  assert.strictEqual(ff.clipboard, setup.$("command").textContent, "Copy copies the command");
  await setup.click("check");
  await ff.advance(3000);
  assert.match(setup.$("result").textContent, /Not connected yet/);
  ff.helper = (port) => port.say({ v: 0 });
  await setup.click("check");
  await ff.advance(3000);
  assert.match(setup.$("result").textContent, /old helper/);
  ff.ports.at(-1).say(reading(82));
  await ff.settle();
  assert.strictEqual(setup.$("done").hidden, false, "turns to Connected by itself");
});

test("an estimate that wobbles by a few minutes repaints nothing; a real change does", async () => {
  const ff = await running(reading(80, { minutes_remaining: 60 }));
  await ff.advance(10000);
  const before = ff.paints.length;
  for (const m of [61, 60, 58, 63, 57, 62]) { ff.ports[0].say(reading(80, { minutes_remaining: m })); await ff.settle(); }
  assert.strictEqual(ff.paints.length, before);
  assert.match(ff.button.title, /1h 02m left/, "the words follow every reading");
  assert.strictEqual(ff.storage.session.view.state.minutes_remaining, 62);
  ff.ports[0].say(reading(80, { minutes_remaining: 45 }));
  await ff.settle();
  assert.strictEqual(ff.paints.length, before + 1);
  assert.deepStrictEqual(ff.theme.colors, themeFor(reading(80, { minutes_remaining: 45 }), settings()));
});

test("a helper that dies some seconds after every start does not flap the theme, and is tried less and less", async () => {
  const ff = await running(reading(50));
  const round = async () => { await ff.advance(10000); const p = ff.ports.at(-1); if (!p.closed) { p.closed = true; p.onDisconnect.fire(p); } await ff.advance(50000); await ff.watchdog(); };
  for (let i = 0; i < 3; i++) await round();
  assert.strictEqual(ff.storage.session.view.kind, "no-host");
  const before = ff.paints.length;
  for (let i = 0; i < 4; i++) await round();
  assert.strictEqual(ff.paints.length, before, "not painted again between crashes");
  assert.strictEqual(ff.alarm.periodInMinutes, 5, "the checks slow down");

  await ff.advance(10000);
  ff.ports.at(-1).onDisconnect.fire(ff.ports.at(-1));
  await (await ff.open("popup")).click("retry"); // a repaired helper, and the user says so
  assert.strictEqual(ff.storage.session.view.kind, "battery", "Try again shows it at once");
});

test("a reconnect after one early crash shows its reading at once", async () => {
  const ff = await running(reading(50));
  await ff.advance(10000);
  ff.ports[0].onDisconnect.fire(ff.ports[0]);
  ff.helper = (port) => port.say(reading(48));
  await ff.watchdog();
  assert.strictEqual(ff.storage.session.view.state.percentage, 48);
});

test("a helper that never says anything is restarted by the regular check, not in its first minute", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  ff.helper = () => {};
  await ff.startBackground();
  await ff.advance(30000);
  await ff.watchdog();
  assert.strictEqual(ff.ports.length, 1);
  await ff.advance(31000);
  ff.helper = (port) => port.say(reading(50));
  await ff.watchdog();
  assert.strictEqual(ff.ports.length, 2);
  assert.strictEqual(ff.ports[0].closed, true);
  assert.strictEqual(ff.storage.session.view.kind, "battery");
});

test("a theme chosen while the helper is away is left alone when it comes back; the one the user always had is not a choice", async () => {
  for (const [name, had, chooses, enabled] of [
    ["chosen meanwhile", null, true, false], ["no other theme", null, false, true],
    ["had one all along", { colors: { frame: "#abcdef" } }, false, true], // Firefox may change a theme by itself (an update of it), so that is not taken for a choice.
    ["had one, now another", { colors: { frame: "#abcdef" } }, true, true],
  ]) {
    const ff = await running(reading(70));
    ff.userTheme = had;
    await ff.advance(40000);
    ff.helper = null;
    ff.ports[0].onDisconnect.fire(ff.ports[0]);
    await ff.advance(5000);
    assert.strictEqual(ff.storage.session.view.kind, "no-host", name);
    if (chooses) await ff.chooseTheme();
    ff.helper = (port) => port.say(reading(69));
    await ff.watchdog();
    await ff.advance(1000);
    assert.strictEqual(ff.storage.local.settings.enabled, enabled, name);
    assert.strictEqual(ff.theme.colors.frame, enabled ? themeFor(reading(69), settings()).frame : "#123456", name);
    assert.strictEqual(ff.button.badge, "69", name);
    if (enabled) continue;
    await (await ff.open("popup")).click("resume");
    assert.strictEqual(ff.theme.colors.frame, themeFor(reading(69), settings()).frame, `${name}: Resume paints`);
  }
});

test("a theme Firefox applies late while starting, with the helper away for a moment, is not a choice", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  ff.helper = (port) => port.say(reading(70));
  await ff.startBackground();
  ff.browserStart();
  await ff.settle();
  ff.helper = null;
  ff.ports.at(-1).onDisconnect.fire(ff.ports.at(-1));
  await ff.advance(3000);
  ff.theme = { colors: { frame: "#123456" } };
  ff.helper = (port) => port.say(reading(69));
  await ff.watchdog();
  await ff.advance(1000);
  assert.strictEqual(ff.storage.local.settings.enabled, true);
});

test("a slow computer: a helper that needs ten seconds connects at the first try, also with the setup page open", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  ff.helper = () => {};
  await ff.startBackground();
  for (let i = 0; i < 4; i++) { ff.message({ type: "retry", quiet: true }); await ff.advance(2500); }
  assert.strictEqual(ff.ports.length, 1);
  ff.ports[0].say(reading(50));
  await ff.settle();
  assert.strictEqual(ff.storage.session.view.kind, "battery");
});

test("after a crash loop, a helper that starts slowly but stays up is believed again", async () => {
  const ff = await running(reading(50));
  ff.storage.session.quickDeaths = 3; ff.storage.session.failures = 5;
  ff.suspend();
  ff.helper = () => {};
  await ff.startBackground();
  await ff.advance(35000); // longer than the time it has to stay up
  const port = ff.ports.at(-1);
  port.say(reading(44));
  await ff.advance(31000);
  assert.strictEqual(ff.storage.session.view.state.percentage, 44);
  assert.strictEqual(ff.storage.session.failures, 0);
});

test("a helper that starts slowly and then dies at once, again and again, still counts as crashing", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  ff.helper = () => {};
  await ff.startBackground();
  for (let i = 0; i < 5; i++) {
    const port = ff.ports.at(-1);
    await ff.advance(31000);
    port.say(reading(50));
    await ff.advance(500);
    port.closed = true;
    port.onDisconnect.fire(port);
    await ff.watchdog();
  }
  assert.strictEqual(ff.storage.session.failures, 5);
  assert.strictEqual(ff.alarm.periodInMinutes, 5, "checks slow down");
});

test("a new user who picks a theme before installing the helper is not paused", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  await ff.startBackground();
  await ff.advance(20000);
  await ff.chooseTheme();
  ff.helper = (port) => port.say(reading(70));
  await ff.watchdog();
  assert.strictEqual(ff.storage.local.settings.enabled, true);
  assert.strictEqual(ff.theme.colors.frame, themeFor(reading(70), settings()).frame);
});

test("a reading that arrives while another theme is being checked does not paint over it", async () => {
  const ff = await running(reading(70));
  await ff.advance(20000);
  await ff.chooseTheme();
  ff.ports[0].say(reading(60));
  await ff.settle();
  assert.strictEqual(ff.theme.colors.frame, "#123456");
  assert.strictEqual(ff.button.badge, "60");
  await ff.advance(1000);
  assert.strictEqual(ff.storage.local.settings.enabled, false);
  assert.strictEqual(ff.theme.colors.frame, "#123456");

  // The other theme goes away again: the held reading is painted after all.
  const back = await running(reading(70));
  await back.advance(20000);
  const ours = back.theme;
  await back.chooseTheme();
  back.ports[0].say(reading(50));
  back.theme = ours;
  await back.advance(1000);
  assert.deepStrictEqual(back.theme.colors, themeFor(reading(50), settings()));
});

test("not being able to ask which theme is on is not another theme", async () => {
  const ff = await running(reading(70));
  await ff.advance(20000);
  ff.getCurrentFails = true;
  await ff.chooseTheme();
  await ff.advance(1000);
  assert.strictEqual(ff.storage.local.settings.enabled, true);
});

test("just after a browser start a theme that keeps coming back is the user's choice", async () => {
  const ff = fakeFirefox({ local: { settings: settings() } });
  ff.helper = (port) => port.say(reading(70));
  await ff.browserStart();
  await ff.advance(5000);
  for (let i = 0; i < 3; i++) { await ff.chooseTheme(); await ff.advance(2500); }
  assert.strictEqual(ff.storage.local.settings.enabled, false);
  assert.strictEqual(ff.theme.colors.frame, "#123456");
});

test("a woken page with a fixed appearance does not take Firefox's light or dark for the system's", async () => {
  const ff = await running(reading(70, { dark: false }), { local: { appearance: "dark" } });
  ff.suspend();
  ff.helper = (port) => port.say(reading(70, { dark: false }));
  await ff.startBackground(); // systemDark is true: what the page sees under our own dark theme
  const popup = await ff.open("popup");
  await popup.change("appearance", "auto");
  assert.strictEqual(ff.theme.colors.frame, themeFor(reading(70, { dark: false }), settings()).frame, "the helper's word counts until our system-following theme is on");
});

test("setup page: also opens for a new user whose helper is too old", async () => {
  const ff = fakeFirefox();
  ff.helper = (port) => port.say({ percentage: 50, is_charging: false });
  await ff.startBackground("install");
  assert.deepStrictEqual(ff.tabs, ["moz-extension://fake/setup.html"]);
});

test("quiet retries (the open setup page) find a new helper within seconds, without slowing the checks, flashing or piling up", async () => {
  const quiet = async (ff, times) => { for (let i = 0; i < times; i++) { ff.message({ type: "retry", quiet: true }); await ff.advance(3000); } };
  const ff = fakeFirefox({ local: { settings: settings() } });
  await ff.startBackground();
  await quiet(ff, 20);
  assert.strictEqual(ff.alarm.periodInMinutes, 1, "not counted as failures");
  ff.helper = () => {}; // starts, says nothing: left alone for its first minute
  const starts = ff.ports.length;
  await quiet(ff, 18);
  assert.strictEqual(ff.ports.length, starts + 1);
  ff.helper = (port) => port.say(reading(50));
  ff.message({ type: "retry" }); // a press counts at once
  await ff.settle();
  assert.strictEqual(ff.storage.session.view.kind, "battery");
  const running = ff.ports.length;
  await quiet(ff, 5);
  assert.strictEqual(ff.ports.length, running, "a working helper is left alone");
  assert.ok(ff.ports.slice(0, -1).every((p) => p.closed || p.error), "one at a time");

  const old = fakeFirefox({ local: { settings: settings() } });
  old.helper = (port) => setImmediate(() => port.say({ v: 0 }));
  await old.startBackground();
  const titles = new Set(), n = old.ports.length;
  for (let i = 0; i < 10; i++) { old.message({ type: "retry", quiet: true }); titles.add(old.button.title); await old.advance(3000); titles.add(old.button.title); }
  assert.strictEqual(titles.size, 1, "the view stays while it looks");
  assert.ok(old.ports.length - n <= 4, `not restarted every time (${old.ports.length - n})`);
});

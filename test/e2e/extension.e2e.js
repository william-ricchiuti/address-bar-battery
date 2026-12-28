// End-to-end tests: a real Firefox, the real extension, and a fake helper the
// test steers. Assertions read what Firefox actually applied to its own
// window, not what the extension meant to apply.
//
// Run with: npm run test:e2e     (FIREFOX_BIN=/path/to/firefox to pick a build)
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { launch, findFirefox, sleep } = require("./harness.js");
const C = require("../../extension/theme-colors.js");

const skip = findFirefox() ? false : "no Firefox found (set FIREFOX_BIN)";
// The engine tests pin the Gauge style: its tab-strip fill and per-2% gauge
// image are the strongest observables. The fresh-install test checks the
// Address bar seed separately.
const expected = (state, settings) => C.buildTheme({ dark: true, ...state }, { style: "vivid", ...(settings || {}) });
const expectedFresh = (state) => C.buildTheme({ dark: true, ...state }, { style: "tank", badge: true });
const rgb = (c) => C.css(c);

async function withBrowser(opts, fn) {
  const b = await launch({ style: "vivid", ...opts });
  try {
    await fn(b);
  } finally {
    await b.close();
  }
}

test("a fresh install starts in the Address bar style with the badge on", { skip }, async () => {
  await withBrowser({ install: false, prefs: { "ui.systemUsesDarkTheme": 1 } }, async (b) => {
    const state = b.setState({ percentage: 42 });
    await b.install();
    const want = expectedFresh(state);
    const t = await b.waitForTheme((t) => t.field === rgb(want.raw.toolbar_field) && t.frame === rgb(want.raw.frame), "Address bar theme for 42%");
    assert.ok(t.lwtheme, "a theme is active");
    assert.ok(!t.gauge, "no tab-strip gauge in the Address bar style");
    assert.strictEqual(t.paintedSelectedTab, rgb(want.raw.tab_selected), "selected tab colour as painted");
    const { settings } = await b.inExtensionPage(`const done = arguments[0]; browser.storage.local.get("settings").then(done);`);
    assert.strictEqual(settings.style, "tank", "fresh install seeded the Address bar style");
    assert.strictEqual(settings.badge, true, "fresh install seeded the percentage badge");

    // The system switches to light.
    await b.setPref("ui.systemUsesDarkTheme", 0);
    await sleep(300);
    const light = b.setState({ percentage: 42, dark: false });
    const wantLight = expectedFresh(light);
    await b.waitForTheme((t) => t.field === rgb(wantLight.raw.toolbar_field) && t.frame === rgb(wantLight.raw.frame), "light field");
    await b.setPref("ui.systemUsesDarkTheme", 1);

    // Charging at a safe level is blue in the field border.
    const charging = b.setState({ percentage: 42, on_ac: true, charging: true });
    const wantCh = expectedFresh(charging);
    await b.waitForTheme((t) => t.field === rgb(wantCh.raw.toolbar_field), "charging field");

    const view = (await b.session()).view;
    assert.strictEqual(view.kind, "battery");
    assert.strictEqual(view.state.percentage, 42);
  });
});

test("the setup page shows the look first, lists the files, and 'Keep my current theme' really keeps it", { skip }, async () => {
  await withBrowser({ install: false }, async (b) => {
    b.setMode("exit"); // no helper yet: the setup situation
    await b.install();
    await b.inExtensionPage(`arguments[0](1);`, [], "setup.html");
    await sleep(800);
    const page = await b.inPage(`return {
      bars: [...document.querySelectorAll("#demoBars .bar")].map((e) => ({ label: e.querySelector(".label").textContent, field: getComputedStyle(e.querySelector(".field")).backgroundColor })),
      files: [...document.querySelectorAll("#files li")].map((e) => e.textContent),
      uninstall: document.getElementById("uninstall").textContent,
      consentShown: !document.getElementById("consent").hidden,
    };`);
    assert.strictEqual(page.bars.length, 4, "four demo states");
    assert.strictEqual(new Set(page.bars.map((x) => x.field)).size, 4, `each state has its own field colour: ${JSON.stringify(page.bars)}`);
    assert.ok(page.files.length >= 2 && page.files.some((f) => f.includes("battery-host")), "files listed");
    assert.match(page.uninstall, /uninstall/);
    assert.ok(page.consentShown);

    await b.inPage(`document.getElementById("keepTheme").click();`);
    await sleep(800);
    const { settings } = await b.inExtensionPage(`const done = arguments[0]; browser.storage.local.get("settings").then(done);`);
    assert.strictEqual(settings.enabled, false, "the tint is off");
    assert.strictEqual(settings.style, "tank", "the rest of the fresh-install choice is kept");
    // A helper turning up now does not take the theme over.
    b.setMode("normal");
    b.setState({ percentage: 50 });
    await b.inExtensionPage(`const done = arguments[0]; browser.runtime.sendMessage({ type: "retry" }).then(() => done(1), () => done(1));`);
    await sleep(2500);
    assert.strictEqual((await b.session()).view.kind, "battery", "the reading arrives");
    assert.ok(!(await b.theme()).lwtheme, "but the theme is still the user's own");
  });
});

test("an update keeps the user's style, and never seeds Address bar over an existing install", { skip }, async () => {
  await withBrowser({ install: false, prefs: { "ui.systemUsesDarkTheme": 1 } }, async (b) => {
    const s = b.setState({ percentage: 42 });
    await b.install();
    await b.setSettings({ style: "alert", badge: false });
    await b.waitForTheme((t) => t.frame === rgb(C.buildTheme({ dark: true, ...s }, { style: "alert" }).raw.frame), "Alert only");
    // Reinstalling the add-on in place is an update (onInstalled reason "update").
    await b.client.send("WebDriver:Navigate", { url: "about:blank" });
    await b.install();
    await sleep(2500);
    const { settings } = await b.inExtensionPage(`const done = arguments[0]; browser.storage.local.get("settings").then(done);`);
    assert.strictEqual(settings.style, "alert", "style kept");
    assert.strictEqual(settings.badge, false, "badge setting kept");

    // An existing install with no stored settings at all (it never changed
    // one) updates to the old default, Gauge, not to the fresh-install seed.
    await b.inExtensionPage(`const done = arguments[0]; browser.storage.local.remove("settings").then(() => done(1));`);
    await b.client.send("WebDriver:Navigate", { url: "about:blank" });
    await b.install();
    await sleep(2500);
    const after = await b.inExtensionPage(`const done = arguments[0]; browser.storage.local.get("settings").then(done);`);
    assert.strictEqual(after.settings, undefined, "nothing seeded on update");
    await b.waitForTheme((t) => t.frame === rgb(C.buildTheme({ dark: true, ...s }, { style: "vivid" }).raw.frame) && t.gauge, "Gauge, the default for existing installs");
  });
});

test("a battery reading themes the real browser window (Gauge style)", { skip }, async () => {
  await withBrowser({ prefs: { "ui.systemUsesDarkTheme": 1 } }, async (b) => {
    const state = b.setState({ percentage: 42 });
    const want = expected(state);
    const t = await b.waitForTheme((t) => t.frame === rgb(want.raw.frame), "frame colour for 42%");
    assert.ok(t.lwtheme, "a theme is active");
    assert.deepStrictEqual(t.gauge, { level: 42, variant: "" }, "gauge image for 42%, dark");
    assert.strictEqual(t.paintedSelectedTab, rgb(want.raw.tab_selected), "selected tab colour as painted");
    assert.strictEqual(t.field, rgb(want.raw.toolbar_field));

    await b.setPref("ui.systemUsesDarkTheme", 0);
    await sleep(300);
    const light = b.setState({ percentage: 42, dark: false });
    const tl = await b.waitForTheme((t) => t.frame === rgb(expected(light).raw.frame), "light frame");
    assert.deepStrictEqual(tl.gauge, { level: 42, variant: "l" });
    await b.setPref("ui.systemUsesDarkTheme", 1);

    // Charging is blue and keeps the gauge at the real level.
    const charging = b.setState({ percentage: 42, on_ac: true, charging: true });
    await b.waitForTheme((t) => t.frame === rgb(expected(charging).raw.frame), "charging frame");
  });
});

test("extreme and odd readings: 0, 1, 100, jumps, and invalid messages", { skip }, async () => {
  await withBrowser({}, async (b) => {
    for (const percentage of [0, 1, 100, 3, 97, 50]) {
      const s = b.setState({ percentage });
      const want = expected(s);
      const t = await b.waitForTheme((t) => t.frame === rgb(want.raw.frame), `frame for ${percentage}%`);
      assert.strictEqual(t.gauge.level, want.gauge.level, `gauge file for ${percentage}%`);
    }
    // Invalid readings are ignored: the last good theme stays.
    const good = await b.theme();
    for (const bad of [{ percentage: 101 }, { percentage: -1 }, { percentage: 55.5 }, { percentage: "80" },
      { percentage: null }, { on_ac: "yes", percentage: 20 },
      // No protocol version, and non-boolean flags: not accepted either.
      { v: undefined, percentage: 20 }, { charging: "yes", percentage: 20 }, { dark: "dark", percentage: 20 }]) {
      b.setState(bad);
      await sleep(250);
    }
    b.setRawState(JSON.stringify("just a string"));
    await sleep(250);
    b.setRawState(JSON.stringify({ hello: "world" }));
    await sleep(250);
    const after = await b.theme();
    assert.strictEqual(after.frame, good.frame, "theme unchanged by invalid readings");
    assert.strictEqual((await b.session()).view.state.percentage, 50);
  });
});

test("an unchanged level costs no repaint; a 2% step costs exactly one", { skip }, async () => {
  await withBrowser({}, async (b) => {
    const s = b.setState({ percentage: 60 });
    await b.waitForTheme((t) => t.frame === rgb(expected(s).raw.frame), "60%");
    await sleep(5000); // let the once-per-session safety repaint pass
    await b.startRepaintCounter();
    b.setState({ percentage: 60, minutes_remaining: 200 }); // only the estimate moved
    b.setState({ percentage: 60, minutes_remaining: 199 });
    await sleep(600);
    assert.strictEqual(await b.repaints(), 0, "no repaint when only the time estimate changes");
    b.setState({ percentage: 59 }); // rounds to the same 2% step as 60
    await sleep(600);
    assert.strictEqual(await b.repaints(), 0, "no repaint inside the same 2% step");
    b.setState({ percentage: 57 });
    await b.waitForTheme((t) => t.gauge && (t.gauge.level === 58 || t.gauge.level === 56), "next step");
    await sleep(400);
    assert.strictEqual(await b.repaints(), 1, "one repaint for one step");
  });
});

test("no battery and no helper both leave the user's own theme alone", { skip }, async () => {
  await withBrowser({}, async (b) => {
    const s = b.setState({ percentage: 30 });
    await b.waitForTheme((t) => t.frame === rgb(expected(s).raw.frame), "30%");
    b.setState({ has_battery: false, percentage: null, on_ac: true });
    await b.waitForTheme((t) => !t.gauge, "theme reset for no battery");
    assert.strictEqual((await b.session()).view.kind, "no-battery");
  });
  await withBrowser({ helper: "none" }, async (b) => {
    await sleep(1500);
    const t = await b.theme();
    assert.ok(!t.gauge, "no gauge without a helper");
    assert.strictEqual((await b.session()).view.kind, "no-host");
    // First install with no helper opens the setup page once.
    const urls = await b.chrome(`return [...gBrowser.tabs].map((t) => t.linkedBrowser.currentURI.spec);`);
    assert.ok(urls.some((u) => u.endsWith("/setup.html")), `setup page opened: ${urls}`);
  });
});

// The view the extension has published, once it has published one (a fixed
// wait was flaky: on a busy machine the first view can take a few seconds).
async function publishedView(b, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const { view } = await b.session();
    if (view || Date.now() > end) return view;
    await sleep(200);
  }
}

test("helpers that misbehave never leave a wrong reading on screen", { skip }, async () => {
  // Exits at once, or speaks nonsense: treated as not connected.
  for (const mode of ["exit", "garbage"]) {
    await withBrowser({ install: false }, async (b) => {
      b.setMode(mode);
      await b.install();
      const view = await publishedView(b);
      assert.ok(view, `${mode}: a view is published`);
      assert.strictEqual(view.kind, "no-host", mode);
      assert.ok(!(await b.theme()).gauge, mode);
    });
  }
  // An outdated helper is reported as such, not themed.
  await withBrowser({ install: false }, async (b) => {
    b.setState({ v: 0, percentage: 50 });
    await b.install();
    const view = await publishedView(b);
    assert.ok(view, "a view is published");
    assert.strictEqual(view.kind, "old-helper");
  });
});

test("a helper that starts but never answers is reported, not waited on forever", { skip }, async () => {
  await withBrowser({ install: false }, async (b) => {
    b.setMode("silent");
    await b.install();
    await sleep(9000);
    const view = (await b.session()).view;
    assert.ok(view, "a view is published even when the helper stays silent");
    assert.strictEqual(view.kind, "no-host");
    // Once a working helper is installed, "Try again" starts it in place of the silent one.
    b.setMode("normal");
    b.setState({ percentage: 50 });
    await b.inExtensionPage(`const done = arguments[0]; browser.runtime.sendMessage({ type: "retry" }).then(() => done(1), () => done(0));`);
    await sleep(2500);
    assert.strictEqual((await b.session()).view.kind, "battery", "the new helper's reading is used");
    assert.strictEqual(b.helperStarts(), 2, "started once more, no more than that");
  });
});

test("a helper that promised a heartbeat and went quiet is restarted, and its stale reading replaced", { skip }, async () => {
  await withBrowser({ install: false }, async (b) => {
    b.setMode("wedge");
    const first = b.setState({ percentage: 50, hb: 1 });
    await b.install();
    await b.setSettings({ style: "vivid" });
    await b.waitForTheme((t) => t.frame === rgb(expected(first).raw.frame), "first reading");
    // The battery moves on, but the stuck helper never says so.
    const now = b.setState({ percentage: 40, hb: 1 });
    await sleep(3000);
    assert.strictEqual((await b.theme()).frame, rgb(expected(first).raw.frame), "still the old reading for now");
    // Two missed heartbeats plus the grace period, then a restart reads afresh.
    await b.waitForTheme((t) => t.frame === rgb(expected(now).raw.frame), "fresh reading after the restart", 60000);
    assert.ok(b.helperStarts() >= 2, `helper restarted (${b.helperStarts()} starts)`);
  });
});

test("an older helper without a heartbeat is never restarted for being quiet", { skip }, async () => {
  await withBrowser({ install: false }, async (b) => {
    b.setMode("wedge"); // only writes on change, like every helper before "hb"
    const s = b.setState({ percentage: 50 });
    await b.install();
    await b.setSettings({ style: "vivid" });
    await b.waitForTheme((t) => t.frame === rgb(expected(s).raw.frame), "reading");
    await sleep(45000);
    assert.strictEqual(b.helperStarts(), 1, "no restart");
    assert.strictEqual((await b.theme()).frame, rgb(expected(s).raw.frame), "reading still shown");
    assert.strictEqual((await b.session()).view.kind, "battery");
  });
});

test("notifications on but permission not granted: nothing is shown or recorded as shown", { skip }, async () => {
  await withBrowser({}, async (b) => {
    b.setState({ percentage: 40 });
    await b.setSettings({ notify: "critical" }); // as if granted once and later revoked
    await sleep(1000);
    b.setState({ percentage: 8, minutes_remaining: 20 });
    await b.waitForTheme((t) => t.frame === rgb(expected({ percentage: 8, minutes_remaining: 20 }).raw.frame), "8%");
    await sleep(1000);
    const perms = await b.inExtensionPage(`const done = arguments[0]; browser.permissions.getAll().then((p) => done(p.permissions));`);
    assert.ok(!perms.includes("notifications"), "permission not granted");
    const { notified } = await b.session();
    assert.ok(!notified || typeof notified.critical !== "number", `a warning that was never shown is not recorded: ${JSON.stringify(notified)}`);
  });
});

const enableBuiltInTheme = (b, id) => b.chrome(`
  const [id, done] = arguments;
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  AddonManager.getAddonByID(id).then((a) => a.enable()).then(() => done(true));`, [id], { async: true });
const storedLocal = (b) => b.inExtensionPage(`const done = arguments[0]; browser.storage.local.get(["settings", "pausedBy"]).then(done);`);

test("pause hands the theme back; choosing another theme pauses us, and Resume brings ours back", { skip }, async () => {
  await withBrowser({}, async (b) => {
    const s = b.setState({ percentage: 70 });
    const want = rgb(expected(s).raw.frame);
    await b.waitForTheme((t) => t.frame === want, "70%");
    await b.setSettings({ enabled: false });
    await b.waitForTheme((t) => !t.gauge, "reset when paused");
    await b.setSettings({ enabled: true });
    await b.waitForTheme((t) => t.frame === want, "theme back after resume");

    // The user switches to a built-in theme: we step aside, we do not fight.
    await enableBuiltInTheme(b, "firefox-compact-light@mozilla.org");
    await sleep(2500);
    const local = await storedLocal(b);
    assert.strictEqual(local.settings.enabled, false, "paused itself");
    assert.strictEqual(local.pausedBy, "theme", "and says why");
    const t = await b.theme();
    assert.notStrictEqual(t.frame, want, "the user's theme is on screen, not ours");
    assert.ok(!t.gauge);
    await b.openPopup();
    assert.strictEqual(await b.inPage(`return document.getElementById("pausedForTheme").hidden;`), false, "the popup explains the pause");
    await b.inPage(`document.getElementById("resume").click();`);
    await b.waitForTheme((t) => t.frame === want, "Resume brings our theme back");
    assert.strictEqual((await storedLocal(b)).pausedBy, undefined, "the reason is cleared on resume");
  });
});

test("pausing hands the theme back to Firefox; choosing your theme again brings it back exactly", { skip }, async () => {
  // Firefox limitation (seen on Firefox 153 ESR and 162, macOS and Linux):
  // when an extension's theme is removed (theme.reset, or the add-on being
  // disabled), Firefox shows its default look, not the colour theme that
  // was selected before; that theme stays selected and comes back when it is
  // chosen again. Getting it back automatically would need the "management"
  // permission, which this add-on does not ask for.
  await withBrowser({ install: false }, async (b) => {
    // Alpenglow: the built-in theme that is a real colour theme on every
    // system (current Firefox draws its Light and Dark themes natively).
    await enableBuiltInTheme(b, "firefox-alpenglow@mozilla.org");
    let theirs = null;
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      const now = await b.theme();
      if (theirs && now.lwtheme && JSON.stringify(now) === JSON.stringify(theirs)) break;
      theirs = now;
    }
    assert.ok(theirs.lwtheme, "the built-in Alpenglow theme is applied");
    const s = b.setState({ percentage: 60 });
    await b.install();
    await b.setSettings({ style: "vivid" });
    await b.waitForTheme((t) => t.frame === rgb(expected(s).raw.frame), "ours on top");

    await b.setSettings({ enabled: false });
    const handed = await b.waitForTheme((t) => t.frame !== rgb(expected(s).raw.frame), "ours gone after pausing");
    assert.ok(!handed.gauge, "no gauge left behind");
    // The user chooses it again: in Add-ons and Themes it still shows as
    // enabled, so that means turning it off and on.
    await b.chrome(`
      const done = arguments[0];
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      AddonManager.getAddonByID("firefox-alpenglow@mozilla.org").then((a) => a.disable().then(() => a.enable())).then(() => done(true));`, [], { async: true });
    // Every colour, including the painted ones (they finish a short CSS
    // transition after the theme switch).
    const keys = ["frame", "frameInactive", "text", "toolbar", "toolbarText", "field", "fieldBorder", "icons", "paintedSelectedTab", "paintedNavBar"];
    await b.waitForTheme((t) => keys.every((k) => t[k] === theirs[k]), "their theme back exactly, every colour", 10000);
    await sleep(1500);
    assert.strictEqual((await b.theme()).frame, theirs.frame, "and we do not paint over it while paused");

    // Disabling the add-on (about:addons) leaves no trace of ours either.
    await b.setSettings({ enabled: true });
    await b.waitForTheme((t) => t.frame === rgb(expected(s).raw.frame), "ours again");
    await b.client.send("WebDriver:Navigate", { url: "about:blank" });
    await b.chrome(`
      const done = arguments[0];
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      AddonManager.getAddonByID("battery-theme@willy.dev").then((a) => a.disable()).then(() => done(true));`, [], { async: true });
    const off = await b.waitForTheme((t) => t.frame !== rgb(expected(s).raw.frame), "ours gone after disabling");
    assert.ok(!off.gauge, "no gauge after disabling");
  });
});

test("the popup's controls change the real theme", { skip }, async () => {
  await withBrowser({}, async (b) => {
    const s = b.setState({ percentage: 25 });
    await b.waitForTheme((t) => t.frame === rgb(expected(s).raw.frame), "25% classic");
    await b.openPopup();
    assert.strictEqual(await b.inPage(`return document.getElementById("percent").textContent;`), "25");
    assert.deepStrictEqual(await b.inPage(`return [...document.querySelectorAll("input[name=style]")].map((i) => i.value);`),
      ["tank", "vivid", "alert"], "the popup offers exactly Address bar, Gauge and Alert only");
    assert.strictEqual(await b.inPage(`return document.querySelector("input[name=style]:checked").value;`), "vivid");
    await b.inPage(`document.querySelector('input[name=palette][value=cvd]').click();`);
    await b.waitForTheme((t) => t.frame === rgb(expected(s, { palette: "cvd" }).raw.frame), "cvd palette");
    await b.inPage(`document.querySelector('input[name=gauge]').click();`);
    const t = await b.waitForTheme((t) => !t.gauge, "gauge off");
    assert.strictEqual(t.frame, rgb(expected(s, { palette: "cvd", gauge: false }).raw.frame));
    await b.inPage(`document.querySelector('input[name=appearance][value=light]').click();`);
    await b.waitForTheme(
      (t) => t.frame === rgb(expected(s, { palette: "cvd", gauge: false, appearance: "light" }).raw.frame),
      "forced light");
  });
});

test("dropping through 20% flashes once, then settles; not under reduced motion", { skip }, async () => {
  await withBrowser({}, async (b) => {
    b.setState({ percentage: 22 });
    await b.waitForTheme((t) => t.gauge && t.gauge.level === 22, "22%");
    await sleep(5000);
    await b.startRepaintCounter();
    const s = b.setState({ percentage: 20 });
    await sleep(2000);
    assert.strictEqual(await b.repaints(), 3, "normal frame, flash frame, normal frame");
    assert.strictEqual((await b.theme()).frame, rgb(expected(s).raw.frame), "settled on the normal 20% theme");
  });
  await withBrowser({ prefs: { "ui.prefersReducedMotion": 1 } }, async (b) => {
    b.setState({ percentage: 22 });
    await b.waitForTheme((t) => t.gauge && t.gauge.level === 22, "22%");
    await sleep(5000);
    await b.startRepaintCounter();
    b.setState({ percentage: 20 });
    await sleep(2000);
    assert.strictEqual(await b.repaints(), 1, "no flash with reduced motion");
  });
});

test("new windows and private windows get the theme too", { skip }, async () => {
  await withBrowser({}, async (b) => {
    const s = b.setState({ percentage: 64 });
    const want = rgb(expected(s).raw.frame);
    await b.waitForTheme((t) => t.frame === want, "64%");
    const frames = await b.chrome(`
      const done = arguments[arguments.length - 1];
      const open = (opts) => new Promise((resolve) => {
        const w = OpenBrowserWindow(opts);
        w.addEventListener("load", () => setTimeout(() => resolve(w), 800), { once: true });
      });
      Promise.all([open({}), open({ private: true })]).then((wins) => {
        done(wins.map((w) => w.getComputedStyle(w.document.documentElement).getPropertyValue("--lwt-accent-color").trim()));
      });`, [], { async: true });
    assert.deepStrictEqual(frames, [want, want]);
  });
});

test("closing Firefox ends the helper", { skip }, async () => {
  let b = await launch({ style: "vivid" });
  b.setState({ percentage: 80 });
  await b.waitForTheme((t) => t.gauge, "theme");
  const fs = require("node:fs");
  const path = require("node:path");
  const logFile = path.join(b.ctrl, "log");
  process.env.BATTERY_E2E_KEEP = "1";
  try {
    await b.close();
  } finally {
    delete process.env.BATTERY_E2E_KEEP;
  }
  await sleep(500);
  const log = fs.readFileSync(logFile, "utf8");
  try {
    fs.rmSync(b.tmp, { recursive: true, force: true });
  } catch {}
  assert.match(log, /stdin-closed/, "helper saw its stdin close");
});

test("light/dark follows the OS at once, even when the helper cannot tell", { skip }, async () => {
  await withBrowser({ install: false, prefs: { "ui.systemUsesDarkTheme": 1 } }, async (b) => {
    const s = b.setState({ percentage: 70, dark: null }); // e.g. Windows or KDE
    await b.install();
    // A fresh install seeds Address bar; pin Gauge so the light gauge image is checked too.
    await b.setSettings({ style: "vivid" });
    const dark = rgb(expected({ ...s, dark: true }).raw.frame);
    const light = rgb(expected({ ...s, dark: false }).raw.frame);
    await b.waitForTheme((t) => t.frame === dark, "dark from the OS setting");
    // Firefox 157+ tells the extension about the switch at once. Firefox 140
    // does not, so there it shows with the next message from the helper.
    // (More than 150 minutes left: below that the time has a say in the colour.)
    const immediate = require("./harness.js").firefoxVersion().major >= 157;
    await b.setPref("ui.systemUsesDarkTheme", 0);
    if (!immediate) {
      await sleep(500);
      b.setState({ percentage: 70, dark: null, minutes_remaining: 311 });
    }
    const t = await b.waitForTheme((t) => t.frame === light, "light after the OS switched", 4000);
    assert.deepStrictEqual(t.gauge, { level: 70, variant: "l" });
    await b.setPref("ui.systemUsesDarkTheme", 1);
    if (!immediate) {
      await sleep(500);
      b.setState({ percentage: 70, dark: null, minutes_remaining: 310 });
    }
    await b.waitForTheme((t) => t.frame === dark, "dark again", 4000);
    // The popup draws the same appearance.
    assert.strictEqual((await b.session()).view.state.dark, true);
  });
  // The helper's value is only the first guess: when it is wrong (here it
  // says dark on a light system), Firefox's own view corrects it.
  await withBrowser({ install: false, prefs: { "ui.systemUsesDarkTheme": 0 } }, async (b) => {
    const s = b.setState({ percentage: 70, dark: true });
    await b.install();
    await b.setSettings({ style: "vivid" });
    await b.waitForTheme((t) => t.frame === rgb(expected({ ...s, dark: false }).raw.frame), "settles on light");
  });
  // Forced appearance ignores both.
  await withBrowser({ prefs: { "ui.systemUsesDarkTheme": 0 } }, async (b) => {
    const s = b.setState({ percentage: 70, dark: false });
    await b.setSettings({ appearance: "dark" });
    await b.waitForTheme((t) => t.frame === rgb(expected(s, { appearance: "dark" }).raw.frame), "forced dark");
  });
});

test("vertical tabs: the gauge stays in the top bar", { skip }, async (t) => {
  const { firefoxVersion } = require("./harness.js");
  if (firefoxVersion().major < 157) return t.skip("backgrounds_area needs Firefox 157+; older versions already keep the image in the toolbox");
  await withBrowser({ prefs: { "sidebar.revamp": true, "sidebar.verticalTabs": true } }, async (b) => {
    b.setState({ percentage: 30 });
    await b.waitForTheme((t) => t.gauge && t.gauge.level === 30, "gauge");
    const where = await b.chrome(`
      const cs = (el) => getComputedStyle(el).backgroundImage;
      return { toolbox: cs(document.getElementById("navigator-toolbox")), body: cs(document.body) };`);
    assert.match(where.toolbox, /gauge/);
    assert.strictEqual(where.body, "none", "nothing painted over the whole window");
  });
});

test("right-to-left Firefox mirrors the gauge", { skip }, async (t) => {
  const langpack = process.env.BATTERY_E2E_RTL_LANGPACK;
  if (!langpack) return t.skip("set BATTERY_E2E_RTL_LANGPACK to Mozilla's ar.xpi for this Firefox version");
  await withBrowser({ install: false, langpack: { path: langpack, locale: "ar" } }, async (b) => {
    b.setState({ percentage: 30 });
    await b.install();
    // A fresh install seeds Address bar, which draws no gauge: pin Gauge.
    await b.setSettings({ style: "vivid" });
    const th = await b.waitForTheme((t) => t.gauge && t.gauge.level === 30, "gauge");
    assert.strictEqual(th.gauge.variant, "r", "mirrored variant requested");
    assert.strictEqual(await b.chrome(`return document.documentElement.matches(":-moz-locale-dir(rtl)");`), true);
  });
});

test("another add-on that keeps changing the theme is not fought at all: we pause", { skip }, async () => {
  await withBrowser({}, async (b) => {
    const s = b.setState({ percentage: 70 });
    const want = rgb(expected(s).raw.frame);
    await b.waitForTheme((t) => t.frame === want, "70%");
    // Something else re-applies a theme every 300ms for 6 seconds, while we
    // sample the window and count how often our colours come back.
    const takeovers = await b.chrome(`
      const [want, done] = arguments;
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      const ids = ["firefox-compact-light@mozilla.org", "firefox-compact-dark@mozilla.org"];
      const frame = () => getComputedStyle(document.documentElement).getPropertyValue("--lwt-accent-color").trim();
      let n = 0, ours = true, count = 0;
      const sample = setInterval(() => {
        const now = frame() === want;
        if (now && !ours) count++;
        ours = now;
      }, 25);
      const tick = async () => {
        const a = await AddonManager.getAddonByID(ids[n % 2]);
        await a.enable();
        if (++n < 20) setTimeout(tick, 300);
        else setTimeout(() => { clearInterval(sample); done(count); }, 1500);
      };
      tick();`, [want], { async: true });
    assert.strictEqual(takeovers, 0, "we never paint over the other theme");
    const local = await storedLocal(b);
    assert.deepStrictEqual([local.settings.enabled, local.pausedBy], [false, "theme"], "we paused ourselves instead");
  });
});

// Reads real rendered pixels, so it catches an image that Firefox accepts but
// draws wrongly (the dark, light and mirrored variants are one file each,
// selected by a URL fragment).
test("the gauge as actually drawn: fill, cover and meter line, in dark, light and mirrored", { skip }, async () => {
  const near = (a, b, tol = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
  const lum = (c) => C.contrast(c, [0, 0, 0]);
  await withBrowser({ width: 1200, height: 500 }, async (b) => {
    for (const dark of [true, false]) {
      await b.setPref("ui.systemUsesDarkTheme", dark ? 1 : 0);
      const s = b.setState({ percentage: 40, dark });
      const want = C.buildTheme(s, { style: "vivid" });
      await b.waitForTheme((t) => t.frame === rgb(want.raw.frame) && t.gauge && t.gauge.variant === (dark ? "" : "l"), `40% ${dark ? "dark" : "light"}`);
      await sleep(600);
      const [fill, cover, lit, faint, justInside, justOutside] =
        // 36% is inside the fill and clear of the one open tab, which sits at the far left.
        await b.pixels([["36%", 14], ["80%", 14], ["36%", 1], ["80%", 1], ["39%", 30], ["41%", 30]]);
      const mode = dark ? "dark" : "light";
      assert.ok(near(fill, want.raw.frame), `${mode}: filled part shows the tinted strip, got ${fill}`);
      assert.ok(near(cover, want.gauge.empty), `${mode}: the rest is the neutral strip, got ${cover}`);
      assert.ok(!near(justInside, want.gauge.empty, 3) && near(justOutside, want.gauge.empty), `${mode}: the fill ends at 40%`);
      // Meter line: clearly set off from what is under it, lit part more than faint part.
      const litStep = C.contrast(lit, fill), faintStep = C.contrast(faint, cover);
      assert.ok(litStep >= 3, `${mode}: lit meter line stands out (${litStep.toFixed(2)}:1)`);
      assert.ok(faintStep > 1.1 && faintStep < litStep, `${mode}: faint meter line is there but quieter (${faintStep.toFixed(2)}:1)`);
      assert.ok(dark ? lum(lit) > lum(fill) : lum(lit) < lum(fill), `${mode}: line ink is the right way round`);
    }
    // Mirrored: paint the right-to-left variant by hand (it does not need an RTL browser to render).
    await b.setPref("ui.systemUsesDarkTheme", 1);
    await b.setSettings({ enabled: false });
    await b.waitForTheme((t) => !t.gauge, "paused");
    for (const dark of [true, false]) {
      const st = { percentage: 40, on_ac: false, dark };
      const want = C.buildTheme(st, { appearance: dark ? "dark" : "light" }, { rtl: true });
      await b.inExtensionPage(`const [theme, done] = arguments; browser.theme.update(theme).then(() => done(1));`, [want.theme]);
      await b.waitForTheme((t) => t.gauge && t.gauge.variant === (dark ? "r" : "lr"), "mirrored variant applied");
      await sleep(600);
      const [fill, cover, lit] = await b.pixels([["97%", 14], ["45%", 14], ["97%", 1]]);
      const mode = dark ? "dark" : "light";
      assert.ok(near(fill, want.raw.frame), `mirrored ${mode}: fill is on the right, got ${fill}`);
      assert.ok(near(cover, want.gauge.empty), `mirrored ${mode}: cover is on the left, got ${cover}`);
      assert.ok(C.contrast(lit, fill) >= 3, `mirrored ${mode}: lit line on the right`);
    }
  });
});

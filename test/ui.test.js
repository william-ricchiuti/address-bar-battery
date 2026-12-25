// The setup page and the popup: what they say, when they look again, and what
// the controls do. Colours in High Contrast and real focus need a browser.
// Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { fakeFirefox, reading } = require("./fake-firefox.js");
const C = require("../extension/theme-colors.js");
require("../extension/setup-help.js");
const Help = globalThis.BatteryHelp;
const read = (f) => fs.readFileSync(path.join(__dirname, "..", "extension", f), "utf8");

async function firefoxWithoutHelper(opts) {
  const ff = fakeFirefox(opts);
  await ff.startBackground("install");
  return ff;
}
async function running(msg, opts) {
  const ff = fakeFirefox(opts);
  ff.helper = (port) => port.say(msg);
  await ff.startBackground();
  return ff;
}

test("setup page: notices a new helper within seconds, without a click, and then stops looking", async () => {
  const ff = await firefoxWithoutHelper();
  const setup = await ff.open("setup");
  await ff.advance(10 * 60000); // long enough for the background page to slow down
  assert.strictEqual(setup.$("done").hidden, true);
  ff.helper = (port) => port.say(reading(64));
  await ff.advance(3500);
  assert.strictEqual(setup.$("done").hidden, false);
  assert.match(setup.$("doneText").textContent, /64%/);
  const ports = ff.ports.length;
  await ff.advance(20000);
  assert.strictEqual(ff.ports.length, ports, "no more looking once connected");
});

test("setup page: consent and the install step come before the demo, with the way out before the command", () => {
  const html = read("setup.html");
  const at = (s) => { const i = html.indexOf(s); assert.ok(i > 0, s); return i; };
  const order = ['id="why"', 'id="todo"', "replaces your Firefox theme", 'id="keepTheme"', 'id="command"', 'id="check"', 'id="demo"'].map(at);
  assert.deepStrictEqual(order, [...order].sort((a, b) => a - b));
});

test("setup page: a second failed check shows what to try on this system", async () => {
  for (const os of ["mac", "linux", "win"]) {
    const ff = await firefoxWithoutHelper({ os });
    const setup = await ff.open("setup");
    await setup.click("check");
    await ff.advance(2600);
    assert.strictEqual(setup.$("tips").hidden, true, `${os}: not after the first`);
    await setup.click("check");
    await ff.advance(2600);
    assert.strictEqual(setup.$("tips").hidden, false, os);
    assert.strictEqual(setup.$("tips").children.map((c) => c.textContent).join(), Help.install[os].tips.join());
  }
});

test("setup page on Windows: links the ZIP and offers no Copy for a path inside it", async () => {
  const win = await (await firefoxWithoutHelper({ os: "win" })).open("setup");
  assert.strictEqual(win.$("zip").href, Help.install.win.zip);
  assert.deepStrictEqual([win.$("download").hidden, win.$("copy").hidden, win.$("after").hidden], [false, true, false]);
  assert.match(win.$("update").textContent, /new version/);
  const mac = await (await firefoxWithoutHelper()).open("setup");
  assert.deepStrictEqual([mac.$("download").hidden, mac.$("copy").hidden, mac.$("after").hidden], [true, false, true]);
});

test("setup page: with an old helper it asks for an update, not a first install", async () => {
  const ff = await running({ v: 0 });
  const setup = await ff.open("setup");
  assert.strictEqual(setup.$("title").textContent, "Update the helper");
  assert.match(setup.$("why").textContent, /too old/);
});

test("setup page: 'your theme stays' goes away when the tint is turned back on", async () => {
  const ff = await firefoxWithoutHelper();
  const setup = await ff.open("setup");
  await setup.click("keepTheme");
  assert.match(setup.$("keepResult").textContent, /your theme stays/);
  const popup = await ff.open("popup");
  await popup.change("enabled", true);
  assert.strictEqual(setup.$("keepResult").textContent, "");
});

test("setup page: the main button is readable", () => {
  const [, accent, ink] = read("setup.css").match(/--accent: #(\w{6}); --on-accent: #(\w{6})/);
  const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  assert.ok(C.contrast(rgb(accent), rgb(ink)) >= 4.5);
});

test("popup: Try again stays in place while it waits, and pressing it again does nothing", async () => {
  const ff = await firefoxWithoutHelper();
  const popup = await ff.open("popup");
  const { $ } = popup;
  await popup.click("retry");
  assert.match($("noticeTitle").textContent, /Connecting/);
  assert.deepStrictEqual([$("retry").hidden, $("retry").ariaDisabled], [false, "true"]);
  const ports = ff.ports.length;
  await popup.click("retry");
  assert.strictEqual(ff.ports.length, ports);
  await ff.advance(3000);
  assert.match($("noticeTitle").textContent, /Still not connected/);
  assert.deepStrictEqual([$("retry").hidden, $("retry").ariaDisabled], [false, "false"]);
});

test("popup: Copy copies the install command and says so; Windows has no command to copy", async () => {
  const ff = await firefoxWithoutHelper();
  const popup = await ff.open("popup");
  await popup.click("copyCommand");
  assert.strictEqual(ff.clipboard, Help.install.mac.command);
  assert.strictEqual(popup.$("copyCommand").textContent, "Copied");
  await ff.advance(2100);
  assert.strictEqual(popup.$("copyCommand").textContent, "Copy");
  const win = await (await firefoxWithoutHelper({ os: "win" })).open("popup");
  assert.strictEqual(win.$("copyCommand").hidden, true);
});

test("popup: the settings fold away only while there is no reading", async () => {
  const ff = await firefoxWithoutHelper();
  const { $ } = await ff.open("popup");
  assert.deepStrictEqual([$("options").open, $("optionsTitle").hidden], [false, false]);
  $("options").open = true; // the user opens them
  ff.helper = (port) => port.say(reading(55));
  await $("retry").fire("click");
  await ff.advance(3000);
  assert.deepStrictEqual([$("options").open, $("optionsTitle").hidden], [true, true]);
});

test("popup: the selected choice is readable at every level, in light and dark", async () => {
  const rgb = (s) => s.match(/\d+/g).map(Number);
  for (const appearance of ["light", "dark"]) for (const palette of ["classic", "cvd"]) for (const intensity of [0.5, 1, 1.5]) {
    const ff = await running(reading(100), { local: { settings: C.normalizeSettings({ appearance, palette, intensity }) } });
    const { root } = await ff.open("popup");
    for (let p = 0; p <= 100; p++) {
      ff.ports[0].say(reading(p));
      await ff.settle();
      const ratio = C.contrast(rgb(root.style["--selected"]), rgb(root.style["--on-accent"]));
      assert.ok(ratio >= 4.5, `${appearance} ${palette} ${intensity} ${p}%: ${ratio.toFixed(2)}`);
    }
  }
});

test("popup: dragging the strength slider is not undone by the report of an earlier step", async () => {
  const ff = await running(reading(70));
  const popup = await ff.open("popup");
  const slider = popup.form.intensity;
  const drawn = []; // every position the slider is given
  let position = slider.value;
  Object.defineProperty(slider, "value", { get: () => position, set: (v) => { position = v; drawn.push(v); } });
  for (const steps of [["1.25", "1.5"], ["1.25", "1", "1.25"]]) {
    for (const v of steps) { slider.value = v; popup.$("intensity").fire("input"); }
    drawn.length = 0;
    await ff.settle(); // storage reports each step
    assert.ok(drawn.every((v) => v === steps.at(-1)), `the slider was moved to ${drawn}`);
    assert.strictEqual(ff.storage.local.settings.intensity, Number(steps.at(-1)));
  }
  assert.strictEqual(slider.ariaValueText, "Between Normal and Strong");
  // Someone else's change is still followed.
  const other = await ff.open("popup");
  await other.change("palette", "cvd");
  assert.strictEqual(popup.form.palette.value, "cvd");
});

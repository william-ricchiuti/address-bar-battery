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

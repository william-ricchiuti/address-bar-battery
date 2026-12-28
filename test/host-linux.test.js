// Tests the Linux host against a fake sysfs tree (it is plain bash, so this
// runs on macOS too): parsing, multiple batteries, time estimates, change
// detection and clean shutdown. Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOST = path.join(__dirname, "..", "host", "linux", "battery-host.sh");
const FAKE_BIN = path.join(__dirname, "fake-bin-linux");

// supplies: { BAT0: { type: "Battery", capacity: 78, ... }, AC: { type: "Mains", online: 1 } }
function sysfs(supplies) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bt-sysfs-"));
  for (const [name, files] of Object.entries(supplies)) write(dir, name, files);
  return dir;
}
function write(dir, name, files) {
  fs.mkdirSync(path.join(dir, name), { recursive: true });
  for (const [file, value] of Object.entries(files)) fs.writeFileSync(path.join(dir, name, file), `${value}\n`);
}

function env(dir, { tools = false, fake = {} } = {}) {
  const fakeDir = fs.mkdtempSync(path.join(os.tmpdir(), "bt-fake-"));
  for (const [file, value] of Object.entries(fake)) fs.writeFileSync(path.join(fakeDir, file), `${value}\n`);
  // Without tools, use a PATH that has neither gsettings nor powerprofilesctl.
  const PATH = tools ? `${FAKE_BIN}:/usr/bin:/bin` : "/usr/bin:/bin";
  return { PATH, HOME: os.homedir(), BATTERY_THEME_SYSFS: dir, FAKE_DIR: fakeDir };
}

const stateFor = (supplies, opts) =>
  JSON.parse(spawnSync("/bin/bash", [HOST, "--json"], { env: env(sysfs(supplies), opts), encoding: "utf8" }).stdout);

function decode(buf) {
  const out = [];
  let off = 0;
  while (off + 4 <= buf.length) {
    const len = buf.readUInt32LE(off);
    if (off + 4 + len > buf.length) break;
    out.push(JSON.parse(buf.subarray(off + 4, off + 4 + len).toString("utf8")));
    off += 4 + len;
  }
  return out;
}

const battery = (extra) => ({ type: "Battery", scope: "System", ...extra });

test("discharging, with a time estimate from energy and power", () => {
  const s = stateFor({
    BAT0: battery({ capacity: 60, status: "Discharging", energy_now: 30000000, energy_full: 50000000, power_now: 10000000 }),
    AC: { type: "Mains", online: 0 },
  });
  assert.deepStrictEqual(s, {
    v: 1, has_battery: true, percentage: 60, on_ac: false, charging: false, charged: false,
    minutes_remaining: 180, low_power: false, dark: null, hb: 60,
  });
});

test("charging, estimate from charge and current figures", () => {
  const s = stateFor({
    BAT1: battery({ capacity: 50, status: "Charging", charge_now: 2000000, charge_full: 4000000, current_now: 2000000 }),
    ADP1: { type: "Mains", online: 1 },
  });
  assert.deepStrictEqual([s.on_ac, s.charging, s.charged, s.minutes_remaining], [true, true, false, 60]);
});

test("full on AC", () => {
  const s = stateFor({ BAT0: battery({ capacity: 100, status: "Full" }), AC: { type: "Mains", online: 1 } });
  assert.deepStrictEqual([s.percentage, s.on_ac, s.charging, s.charged, s.minutes_remaining], [100, true, false, true, null]);
});

test("held below full (charge threshold): plugged in, not charging", () => {
  const s = stateFor({ BAT0: battery({ capacity: 80, status: "Not charging" }), AC: { type: "Mains", online: 1 } });
  assert.deepStrictEqual([s.percentage, s.on_ac, s.charging, s.charged], [80, true, false, false]);
});

test("USB-C charger reported as a USB supply counts as plugged in", () => {
  const s = stateFor({
    BAT0: battery({ capacity: 40, status: "Unknown" }),
    "ucsi-source-psy-1": { type: "USB", online: 1 },
  });
  assert.strictEqual(s.on_ac, true);
});

test("two batteries: percentage is weighted by capacity; a draining one means on battery", () => {
  const s = stateFor({
    BAT0: battery({ capacity: 100, status: "Full", energy_now: 20000000, energy_full: 20000000, power_now: 0 }),
    BAT1: battery({ capacity: 25, status: "Discharging", energy_now: 15000000, energy_full: 60000000, power_now: 7000000 }),
    AC: { type: "Mains", online: 0 },
  });
  // (20 + 15) / (20 + 60) = 43.75% -> 44
  assert.deepStrictEqual([s.percentage, s.on_ac, s.charging, s.charged, s.minutes_remaining], [44, false, false, false, 300]);
});

test("peripheral batteries are ignored; no laptop battery means has_battery false", () => {
  const s = stateFor({
    hidpp_battery_0: { type: "Battery", scope: "Device", capacity: 15, status: "Discharging" },
    AC: { type: "Mains", online: 1 },
  });
  assert.deepStrictEqual([s.has_battery, s.percentage], [false, null]);
});

test("zero or absurd power draw gives no estimate", () => {
  const idle = stateFor({ BAT0: battery({ capacity: 60, status: "Discharging", energy_now: 30000000, energy_full: 50000000, power_now: 0 }) });
  assert.strictEqual(idle.minutes_remaining, null);
  const settling = stateFor({ BAT0: battery({ capacity: 60, status: "Discharging", energy_now: 30000000, energy_full: 50000000, power_now: 1000 }) });
  assert.strictEqual(settling.minutes_remaining, null);
});

test("a discharge rate reported as a negative number still gives an estimate", () => {
  const s = stateFor({ BAT0: battery({ capacity: 60, status: "Discharging", energy_now: 30000000, energy_full: 50000000, power_now: -10000000 }) });
  assert.strictEqual(s.minutes_remaining, 180);
});

test("an empty battery bay (present=0) does not count, and on its own means no battery", () => {
  const empty = battery({ present: 0, capacity: 0, status: "Unknown" });
  const s = stateFor({ BAT0: battery({ present: 1, capacity: 90, status: "Discharging" }), BAT1: empty });
  assert.strictEqual(s.percentage, 90);
  assert.strictEqual(stateFor({ BAT1: empty, AC: { type: "Mains", online: 1 } }).has_battery, false);
});

test("dark mode and power-saver come from gsettings / powerprofilesctl when present", () => {
  const supplies = { BAT0: battery({ capacity: 60, status: "Discharging" }) };
  const dark = stateFor(supplies, { tools: true, fake: { "color-scheme": "'prefer-dark'", "power-profile": "power-saver" } });
  assert.deepStrictEqual([dark.dark, dark.low_power], [true, true]);
  const light = stateFor(supplies, { tools: true });
  assert.deepStrictEqual([light.dark, light.low_power], [false, false]);
});

test("streams a framed message at start and when the state changes, then exits when stdin closes", async (t) => {
  const dir = sysfs({ BAT0: battery({ capacity: 55, status: "Discharging" }), AC: { type: "Mains", online: 0 } });
  const child = spawn("/bin/bash", [HOST], { env: { ...env(dir), BATTERY_THEME_POLL: "1" } });
  endAfter(t, child);
  const chunks = [];
  child.stdout.on("data", (c) => chunks.push(c));
  const messages = () => decode(Buffer.concat(chunks));
  const until = async (pred, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };

  assert.ok(await until(() => messages().length === 1, 3000), "first message arrives immediately");
  assert.strictEqual(messages()[0].percentage, 55);

  // Nothing is sent while nothing changes.
  await new Promise((r) => setTimeout(r, 2200));
  assert.strictEqual(messages().length, 1, "no message for an unchanged state");

  write(dir, "BAT0", { status: "Charging" });
  write(dir, "AC", { online: 1 });
  assert.ok(await until(() => messages().length === 2, 4000), "change is picked up on the next poll");
  assert.deepStrictEqual([messages()[1].on_ac, messages()[1].charging], [true, true]);

  const exited = new Promise((r) => child.on("exit", r));
  child.stdin.end();
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r("timeout"), 3000))]);
  assert.strictEqual(code, 0, "host exits cleanly when Firefox closes stdin");
});

test("a peripheral battery with no scope file is not taken for the laptop battery", () => {
  for (const name of ["hid-00:1f:20:aa:bb:cc-battery", "hidpp_battery_3", "wacom_battery_0",
    "sony_controller_battery_00:11:22:33:44:55", "ps-controller-battery-00:11:22:33:44:55", "apple_mfi_fastcharge"]) {
    const alone = stateFor({ [name]: { type: "Battery", capacity: 9, status: "Discharging" }, AC: { type: "Mains", online: 1 } });
    assert.strictEqual(alone.has_battery, false, `${name} alone: desktop with a wireless device`);
    const withLaptop = stateFor({
      [name]: { type: "Battery", capacity: 9, status: "Discharging" },
      BAT0: { type: "Battery", capacity: 80, status: "Discharging" },
    });
    assert.strictEqual(withLaptop.percentage, 80, `${name} does not drag the laptop reading down`);
  }
  // A laptop battery without a scope file (older kernels) still counts, whatever it is called.
  for (const name of ["BAT0", "BAT1", "CMB0", "macsmc-battery", "battery"]) {
    assert.strictEqual(stateFor({ [name]: { type: "Battery", capacity: 41, status: "Discharging" } }).percentage, 41, name);
  }
});

test("a UPS on a desktop is not a laptop battery", () => {
  const s = stateFor({ ups: { type: "UPS", capacity: 100, status: "Full", online: 1 }, AC: { type: "Mains", online: 1 } });
  assert.strictEqual(s.has_battery, false);
});

test("inside a Flatpak sandbox the light/dark answer of gsettings is not trusted", () => {
  const supplies = { BAT0: battery({ capacity: 60, status: "Discharging" }) };
  const e = env(sysfs(supplies), { tools: true });
  const s = JSON.parse(spawnSync("/bin/bash", [HOST, "--json"], { env: { ...e, FLATPAK_ID: "org.mozilla.firefox" }, encoding: "utf8" }).stdout);
  assert.strictEqual(s.dark, null);
});

test("at the default 5s poll: exits within a second of stdin closing, and starts no sleep processes", async (t) => {
  const dir = sysfs({ BAT0: battery({ capacity: 55, status: "Discharging" }) });
  const child = spawn("/bin/bash", [HOST], { env: env(dir) });
  endAfter(t, child);
  await new Promise((r) => setTimeout(r, 800));
  const sleeps = spawnSync("pgrep", ["-g", String(child.pid), "sleep"], { encoding: "utf8" }).stdout.trim() ||
    spawnSync("pgrep", ["-P", String(child.pid), "sleep"], { encoding: "utf8" }).stdout.trim();
  assert.strictEqual(sleeps, "", "waits with a shell builtin, not a sleep process");
  const started = Date.now();
  const exited = new Promise((r) => child.on("exit", r));
  child.stdin.end();
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r("timeout"), 4000))]);
  assert.strictEqual(code, 0);
  assert.ok(Date.now() - started < 1500, `exit took ${Date.now() - started}ms`);
});

// ---------------------------------------------------------------------------
// Unreadable is not "no battery", and an unchanged state still has a heartbeat
// ---------------------------------------------------------------------------

function runJson(dir) {
  return spawnSync("/bin/bash", [HOST, "--json"], { env: env(dir), encoding: "utf8" });
}

// Ends the helper when the test ends, pass or fail: a helper left running keeps
// the whole test run from finishing. Closing stdin is how Firefox ends it;
// killing only its main process would leave its background loop behind.
const endAfter = (t, child) => t.after(() => child.stdin.end());

function stream(t, dir, extraEnv) {
  const child = spawn("/bin/bash", [HOST], { env: { ...env(dir), ...extraEnv } });
  endAfter(t, child);
  const chunks = [];
  child.stdout.on("data", (c) => chunks.push(c));
  const exited = new Promise((r) => child.on("exit", (code) => r(code)));
  return { child, exited, messages: () => decode(Buffer.concat(chunks)) };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms) => Promise.race([p, wait(ms).then(() => "timeout")]);

test("a laptop battery whose level cannot be read is unknown, not 'no battery'", () => {
  for (const capacity of ["garbage", ""]) {
    const dir = sysfs({ BAT0: battery({ capacity, status: "Discharging" }), AC: { type: "Mains", online: 0 } });
    const r = runJson(dir);
    assert.strictEqual(r.status, 3, `capacity ${JSON.stringify(capacity)}: exit 3`);
    assert.strictEqual(r.stdout, "", "prints no state");
  }
  // One readable battery is enough, even if a second one is not.
  const mixed = sysfs({ BAT0: battery({ capacity: 70, status: "Discharging" }), BAT1: battery({ capacity: "x", status: "Unknown" }) });
  assert.strictEqual(JSON.parse(runJson(mixed).stdout).percentage, 70);
});

test("a missing sysfs is unknown, not 'no battery'", () => {
  const r = runJson(path.join(os.tmpdir(), "bt-no-such-sysfs-" + process.pid));
  assert.strictEqual(r.status, 3);
  assert.strictEqual(r.stdout, "");
});

test("a helper that cannot read the battery at start sends nothing and exits", async (t) => {
  const dir = sysfs({ BAT0: battery({ capacity: "garbage", status: "Discharging" }) });
  const s = stream(t, dir, { BATTERY_THEME_POLL: "1" });
  const code = await within(s.exited, 8000);
  assert.strictEqual(code, 1, "exits with an error after a few tries");
  assert.deepStrictEqual(s.messages(), [], "never claims there is no battery");
});

test("unreadable for a while mid-stream: the last reading stands, then the helper exits", async (t) => {
  const dir = sysfs({ BAT0: battery({ capacity: 55, status: "Discharging" }), AC: { type: "Mains", online: 0 } });
  const s = stream(t, dir, { BATTERY_THEME_POLL: "1", BATTERY_THEME_HEARTBEAT: "600" });
  await wait(1500);
  assert.strictEqual(s.messages().length, 1);
  write(dir, "BAT0", { capacity: "garbage" });
  const code = await within(s.exited, 10000);
  assert.notStrictEqual(code, "timeout", "the helper gives up instead of running on with no reading");
  assert.ok(s.messages().every((m) => m.has_battery === true), "no 'no battery' message was ever sent");
});

test("an unchanged state is re-sent on the heartbeat, with hb", async (t) => {
  const dir = sysfs({ BAT0: battery({ capacity: 55, status: "Discharging" }), AC: { type: "Mains", online: 0 } });
  const s = stream(t, dir, { BATTERY_THEME_POLL: "1", BATTERY_THEME_HEARTBEAT: "2" });
  await wait(5500);
  s.child.stdin.end();
  const m = s.messages();
  assert.ok(m.length >= 2, `re-sent while unchanged (${m.length} messages in 5.5 s)`);
  assert.ok(m.every((x) => x.hb === 2 && x.percentage === 55));
  await within(s.exited, 3000);
});

test("a moment of heavy load does not look like an emergency: the estimate is an average, reset by the charger", async (t) => {
  const draining = { capacity: 60, status: "Discharging", energy_now: 30000000, energy_full: 50000000, power_now: 10000000 };
  const dir = sysfs({ BAT0: battery(draining), AC: { type: "Mains", online: 0 } });
  const s = stream(t, dir, { BATTERY_THEME_POLL: "0.1" });
  await wait(2500);
  assert.strictEqual(s.messages()[0].minutes_remaining, null, "still estimating at first");
  assert.strictEqual(s.messages().at(-1).minutes_remaining, 180, "30 Wh at a steady 10 W");
  // 65 W for a moment: on its own that would be 27 minutes left.
  write(dir, "BAT0", { power_now: 65000000 });
  await wait(250);
  write(dir, "BAT0", { power_now: 10000000 });
  await wait(500);
  const estimates = s.messages().map((m) => m.minutes_remaining).filter((m) => m !== null);
  assert.ok(estimates.some((m) => m < 180), "the load is noticed");
  assert.ok(Math.min(...estimates) > 60, `but never as an emergency: ${estimates}`);
  // Plugging in starts a new average; the drain says nothing about charging.
  write(dir, "BAT0", { status: "Charging", power_now: 40000000 });
  write(dir, "AC", { online: 1 });
  await wait(2000);
  assert.strictEqual(s.messages().at(-1).minutes_remaining, 30, "20 Wh to go at 40 W");
});

test("a lasting change of load takes over the estimate, however long the battery has been draining", async (t) => {
  const draining = { capacity: 60, status: "Discharging", energy_now: 30000000, energy_full: 50000000, power_now: 5000000 };
  const dir = sysfs({ BAT0: battery(draining) });
  const s = stream(t, dir, { BATTERY_THEME_POLL: "0.02" });
  await wait(9000);
  write(dir, "BAT0", { power_now: 20000000 });
  await wait(6000);
  const last = s.messages().at(-1).minutes_remaining;
  assert.ok(last <= 100, `6 hours at 5 W, now 90 minutes at 20 W; says ${last}`);
});

test("a full battery with no charger entry still counts as plugged in", () => {
  const s = stateFor({ BAT0: battery({ capacity: 100, status: "Full" }) });
  assert.deepStrictEqual([s.on_ac, s.charged], [true, true]);
});

test("firmware that reports more than 100% is shown as 100, which the extension accepts", () => {
  const s = stateFor({ BAT0: battery({ capacity: 104, status: "Full" }) });
  assert.strictEqual(s.percentage, 100);
});

test("two batteries, one full and one in an unknown state: not called fully charged", () => {
  const s = stateFor({
    BAT0: battery({ capacity: 100, status: "Full" }), BAT1: battery({ capacity: 40, status: "Unknown" }),
    AC: { type: "Mains", online: 1 },
  });
  assert.deepStrictEqual([s.on_ac, s.charged], [true, false]);
});

test("switching dark mode or power saver while the battery stays the same is noticed", async (t) => {
  const e = env(sysfs({ BAT0: battery({ capacity: 60, status: "Discharging" }) }), { tools: true });
  const s = stream(t, e.BATTERY_THEME_SYSFS, { ...e, BATTERY_THEME_POLL: "0.1" });
  await wait(1000);
  fs.writeFileSync(path.join(e.FAKE_DIR, "color-scheme"), "'prefer-dark'\n");
  fs.writeFileSync(path.join(e.FAKE_DIR, "power-profile"), "power-saver\n");
  for (let i = 0; i < 100 && !s.messages().at(-1).dark; i++) await wait(100);
  const last = s.messages().at(-1);
  assert.deepStrictEqual([last.dark, last.low_power], [true, true]);
});

test("a charger that reads offline wins over a battery that still says Full or Not charging", () => {
  const off = { type: "Mains", online: 0 };
  const full = stateFor({ BAT0: battery({ capacity: 100, status: "Full" }), AC: off });
  assert.deepStrictEqual([full.on_ac, full.charging, full.charged], [false, false, false]);
  const held = stateFor({ BAT0: battery({ capacity: 80, status: "Not charging" }), AC: off });
  assert.deepStrictEqual([held.on_ac, held.charging, held.charged], [false, false, false]);
  const usb = stateFor({ BAT0: battery({ capacity: 100, status: "Full" }), AC: off, "ucsi-1": { type: "USB", online: 0 }, "ucsi-2": { type: "USB", online: 1 } });
  assert.deepStrictEqual([usb.on_ac, usb.charged], [true, true], "one charger online is enough");
  const pps = stateFor({ BAT0: battery({ capacity: 80, status: "Not charging" }), "ucsi-1": { type: "USB", online: 2 } });
  assert.strictEqual(pps.on_ac, true, "online=2 is online too");
  const charging = stateFor({ BAT0: battery({ capacity: 80, status: "Charging" }), AC: off });
  assert.deepStrictEqual([charging.on_ac, charging.charging], [true, true]);
});

test("a missing level is worked out from the energy figures", () => {
  const s = stateFor({ BAT0: battery({ status: "Discharging", energy_now: 30000000, energy_full: 50000000 }) });
  assert.strictEqual(s.percentage, 60);
});

test("two batteries, one unreadable: skipped at first, then the readable one is reported and the helper stays", async (t) => {
  const dir = sysfs({
    BAT0: battery({ capacity: 40, status: "Discharging", energy_now: 20000000, energy_full: 50000000 }),
    BAT1: battery({ capacity: 80, status: "Unknown", energy_now: 40000000, energy_full: 50000000 }),
  });
  const s = stream(t, dir, { BATTERY_THEME_POLL: "1" });
  await wait(700);
  assert.deepStrictEqual(s.messages().map((m) => m.percentage), [60]);
  for (const f of ["capacity", "energy_now"]) fs.rmSync(path.join(dir, "BAT1", f));
  await wait(1200);
  assert.strictEqual(s.messages().length, 1, "one skipped reading: the last one stands");
  await wait(4000);
  assert.deepStrictEqual(s.messages().map((m) => m.percentage), [60, 40]);
  assert.strictEqual(s.child.exitCode, null, "still running");
});

test("a desktop tool that hangs holds nothing up and leaves no process behind", async (t) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "bt-hang-"));
  for (const name of ["gsettings", "powerprofilesctl"]) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/bash\necho $$ >>"${bin}/pids"\nexec sleep 300\n`, { mode: 0o755 });
  }
  const dir = sysfs({ BAT0: battery({ capacity: 40, status: "Discharging" }) });
  const s = stream(t, dir, { BATTERY_THEME_POLL: "1", PATH: `${bin}:/usr/bin:/bin` });
  await wait(700);
  assert.strictEqual(s.messages().length, 1, "the first reading does not wait");
  const began = Date.now();
  s.child.stdin.end();
  assert.notStrictEqual(await within(s.exited, 4000), "timeout");
  assert.ok(Date.now() - began < 4000);
  await wait(200);
  for (const pid of fs.readFileSync(path.join(bin, "pids"), "utf8").trim().split("\n")) {
    assert.throws(() => process.kill(Number(pid), 0), `process ${pid} is gone`);
  }
});

test("both helpers: the heartbeat goes on when the clock is set back", () => {
  for (const system of ["linux", "mac"]) {
    const text = fs.readFileSync(path.join(__dirname, "..", "host", system, "battery-host.sh"), "utf8");
    const fn = text.match(/^heartbeat_due\(\) \{\n[\s\S]*?^\}/m)[0];
    const due = (now, last) =>
      spawnSync("/bin/bash", ["-c", `${fn}\nHEARTBEAT=60; last_sent=${last}; SECONDS=${now}; heartbeat_due`]).status === 0;
    assert.deepStrictEqual([due(100, 90), due(150, 90), due(10, 3600), due(-3500, 100), due(-3490, -3500)],
      [false, true, true, true, false], system);
  }
});

test("an empty USB port does not mean the charger is out", () => {
  const usb = { type: "USB", online: 0 };
  assert.strictEqual(stateFor({ BAT0: battery({ capacity: 80, status: "Not charging" }), usb }).on_ac, true);
  assert.strictEqual(stateFor({ BAT0: battery({ capacity: 100, status: "Full" }), usb }).charged, true);
});

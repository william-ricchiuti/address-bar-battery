// The full-screen notification state machine (Colors.notifyStep): when a
// warning fires, when it repeats, and what re-arms it. Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const C = require("../extension/theme-colors.js");

const MIN = 60 * 1000;

// Feeds readings one minute apart; returns the bands that fired, in order.
function run(mode, readings, { start = 0, notified = {}, every = MIN } = {}) {
  let rec = notified;
  const fired = [];
  readings.forEach((r, i) => {
    const step = C.notifyStep({ mode, state: { on_ac: false, minutes_remaining: null, ...r }, notified: rec, now: start + i * every });
    rec = step.notified;
    if (step.band) fired.push(`${step.band}@${r.percentage}`);
  });
  return { fired, notified: rec };
}
const drain = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => ({ percentage: from - i }));

test("off never notifies", () => {
  assert.deepStrictEqual(run("off", drain(30, 0)).fired, []);
});

test("critical mode: one warning at 10%, repeated every 15 minutes, nothing at 20%", () => {
  assert.deepStrictEqual(run("critical", drain(30, 0)).fired, ["critical@10"]); // 11 readings from 10% to 0% span 10 minutes
  const slow = run("critical", Array.from({ length: 31 }, () => ({ percentage: 8 })));
  assert.deepStrictEqual(slow.fired, ["critical@8", "critical@8", "critical@8"], "at 0, 15 and 30 minutes");
});

test("20% + 10% mode: low once at 20%, then critical at 10%", () => {
  assert.deepStrictEqual(run("thresholds", drain(40, 5)).fired, ["low@20", "critical@10"]);
});

test("no notification storm when little time is left at a high level", () => {
  // Heavy load: half full but draining fast. Readings every minute.
  const readings = Array.from({ length: 10 }, (_, i) => ({ percentage: 50 - Math.floor(i / 2), minutes_remaining: 25 - i }));
  assert.deepStrictEqual(run("critical", readings).fired, ["critical@50"], "one warning, not one per reading");
});

test("a reading wobbling on a boundary does not fire again", () => {
  const wobble = [10, 11, 10, 11, 10, 12, 10].map((percentage) => ({ percentage }));
  assert.deepStrictEqual(run("critical", wobble).fired, ["critical@10"]);
  const lowWobble = [20, 21, 20, 22, 20].map((percentage) => ({ percentage }));
  assert.deepStrictEqual(run("thresholds", lowWobble).fired, ["low@20"]);
});

test("re-armed only once clearly out of the band", () => {
  const r = run("thresholds", [{ percentage: 20 }, { percentage: 30 }, { percentage: 20 }]);
  assert.deepStrictEqual(r.fired, ["low@20", "low@20"], "above 25% re-arms low");
  const c = run("critical", [{ percentage: 10 }, { percentage: 16, minutes_remaining: 40 }, { percentage: 10 }], { every: MIN });
  assert.deepStrictEqual(c.fired, ["critical@10"], "16% with 40 minutes left is not clear of critical yet");
});

test("a restarted helper that has no estimate yet does not cause the same warning again", () => {
  // The Linux helper sends no estimate for its first half minute.
  const r = run("thresholds", [[40, 50], [40, null], [40, 50], [39, null], [39, 48]].map(([percentage, minutes_remaining]) => ({ percentage, minutes_remaining })));
  assert.deepStrictEqual(r.fired, ["low@40"]);
  // Charged while the computer slept, on a computer that gives no estimates.
  const slept = run("critical", [9, 100, 9].map((percentage) => ({ percentage, minutes_remaining: null })));
  assert.deepStrictEqual(slept.fired, ["critical@9", "critical@9"]);
});

test("plugging in clears everything, snooze included; unplugging low warns again", () => {
  let { notified } = run("critical", [{ percentage: 9 }]);
  notified = C.snoozeNotified(notified, 0);
  const plugged = C.notifyStep({ mode: "critical", state: { percentage: 9, on_ac: true }, notified, now: MIN });
  assert.deepStrictEqual(plugged, { band: null, notified: {} });
  const again = C.notifyStep({ mode: "critical", state: { percentage: 9, on_ac: false }, notified: plugged.notified, now: 2 * MIN });
  assert.strictEqual(again.band, "critical");
});

test("a click snoozes critical repeats for 30 minutes", () => {
  let { notified } = run("critical", [{ percentage: 8 }]);
  notified = C.snoozeNotified(notified, 0);
  const at = (minutes) => C.notifyStep({ mode: "critical", state: { percentage: 8, on_ac: false }, notified, now: minutes * MIN }).band;
  assert.strictEqual(at(16), null, "the 15-minute repeat is snoozed");
  assert.strictEqual(at(29), null);
  assert.strictEqual(at(30), "critical", "after 30 minutes it repeats");
});

test("an estimate alone can trigger: 60 minutes left is low, 30 is critical", () => {
  const r = run("thresholds", [{ percentage: 70, minutes_remaining: 90 }, { percentage: 69, minutes_remaining: 60 }, { percentage: 68, minutes_remaining: 30 }]);
  assert.deepStrictEqual(r.fired, ["low@69", "critical@68"]);
});

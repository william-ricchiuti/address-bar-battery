// What each power state means, in every style: the audit's acceptance cases
// for "plugged in but low" and friends. Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const C = require("../extension/theme-colors.js");

const STYLES = ["tank", "vivid", "alert"];
const on = (percentage, extra) => ({ percentage, on_ac: false, dark: true, ...extra });
const accent = (s, style) => C.accentLch(s, { style }).map((x) => Math.round(x * 1000));

test("5% on a charger that is not charging is urgent, not healthy, in every style", () => {
  for (const style of STYLES) {
    const s = on(5, { on_ac: true });
    assert.ok(C.urgency(s, { style }) >= 0.8, `${style}: urgent`);
    assert.deepStrictEqual(accent(s, style), accent(on(5), style), `${style}: the same colour as 5% on battery`);
  }
});

test("5% while charging stays urgent and is not shown as charging blue", () => {
  for (const style of STYLES) {
    const s = on(5, { on_ac: true, charging: true });
    assert.ok(C.urgency(s, { style }) >= 0.8, `${style}: urgent`);
    assert.notDeepStrictEqual(accent(s, style), accent(on(60, { on_ac: true, charging: true }), style), `${style}: not blue`);
  }
});

test("charging blue only from a safe level (30%)", () => {
  for (const style of STYLES) {
    const blue = accent(on(60, { on_ac: true, charging: true }), style);
    assert.deepStrictEqual(accent(on(30, { on_ac: true, charging: true }), style), blue, `${style}: 30% charging is blue`);
    assert.notDeepStrictEqual(accent(on(29, { on_ac: true, charging: true }), style), blue, `${style}: 29% is not`);
  }
});

test("80% held by a charge limit shows its own level, calm, and is not 'fully charged'", () => {
  for (const style of STYLES) {
    const held = on(80, { on_ac: true });
    assert.strictEqual(C.urgency(held, { style }), 0, style);
    assert.deepStrictEqual(accent(held, style), accent(on(80), style), `${style}: the 80% colour`);
  }
  assert.strictEqual(C.describeState(on(80, { on_ac: true })).status, "Plugged in, not charging");
});

test("100% charged, finishing and held read differently", () => {
  const words = [
    on(100, { on_ac: true, charged: true }),
    on(100, { on_ac: true, charging: true }),
    on(100, { on_ac: true }),
  ].map((s) => C.describeState(s).status);
  assert.deepStrictEqual(words, ["Fully charged", "Finishing charge", "Plugged in, not charging"]);
  assert.strictEqual(C.describeState(on(98, { on_ac: true, charging: true })).status, "Charging");
});

test("little time left and Low Power Mode raise urgency on battery, in every style", () => {
  for (const style of STYLES) {
    const base = C.urgency(on(70), { style });
    assert.ok(C.urgency(on(70, { minutes_remaining: 25 }), { style }) >= 0.85, `${style}: 25 min left`);
    assert.ok(C.urgency(on(70, { minutes_remaining: 50 }), { style }) >= 0.65, `${style}: 50 min left`);
    assert.ok(C.urgency(on(70, { low_power: true }), { style }) > base, `${style}: Low Power Mode`);
    assert.strictEqual(C.urgency(on(70, { on_ac: true, minutes_remaining: 25 }), { style }), 0, `${style}: not on a charger`);
  }
});

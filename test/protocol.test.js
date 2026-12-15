// Tests normalizeMessage: every helper message is checked and turned into a
// fixed shape before the extension uses it. Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const C = require("../extension/theme-colors.js");

const good = {
  v: 1, has_battery: true, percentage: 78, on_ac: false, charging: false, charged: false,
  minutes_remaining: 192, low_power: false, dark: true,
};
const n = (patch) => C.normalizeMessage({ ...good, ...patch });

test("a v1 reading comes through unchanged, in a fixed shape", () => {
  assert.deepStrictEqual(C.normalizeMessage(good), { view: { kind: "battery", state: good } });
  assert.deepStrictEqual(n({ hb: 60 }).view.state, { ...good, hb: 60 });
});

test("no battery, and no usable protocol version", () => {
  assert.deepStrictEqual(C.normalizeMessage({ v: 1, has_battery: false, percentage: null }), { view: { kind: "no-battery" } });
  // The helper from before the protocol had a version (percentage + is_charging).
  assert.deepStrictEqual(C.normalizeMessage({ percentage: 50, is_charging: true }), { view: { kind: "old-helper" } });
  assert.deepStrictEqual(n({ v: 0 }), { view: { kind: "old-helper" } });
  // Without a usable version it is not a helper message: ignored.
  for (const v of [undefined, "1", 1.5, null]) assert.strictEqual(n({ v }), null, `v ${JSON.stringify(v)}`);
  assert.strictEqual(C.normalizeMessage({ hello: "world" }), null);
  // A later version only adds fields, so it is read as v1.
  assert.strictEqual(n({ v: 2, extra: [1, 2] }).view.kind, "battery");
});

test("wrong types and out-of-range levels are rejected, so the last good reading stays", () => {
  for (const bad of [null, "text", [], 42]) assert.strictEqual(C.normalizeMessage(bad), null, JSON.stringify(bad));
  for (const patch of [
    { has_battery: "yes" }, { has_battery: undefined },
    { percentage: 101 }, { percentage: -1 }, { percentage: 50.5 }, { percentage: "50" }, { percentage: null },
    { on_ac: 1 }, { on_ac: undefined },
    { charging: "yes" }, { charged: 1 }, { low_power: "no" },
    { dark: "dark" },
  ]) {
    assert.strictEqual(n(patch), null, JSON.stringify(patch));
  }
});

test("optional fields: missing booleans are false, a bad estimate is dropped, extra fields go", () => {
  const s = C.normalizeMessage({ v: 1, has_battery: true, percentage: 40, on_ac: false, bogus: "x".repeat(10000) }).view.state;
  assert.deepStrictEqual(s, {
    v: 1, has_battery: true, percentage: 40, on_ac: false, charging: false, charged: false,
    minutes_remaining: null, low_power: false, dark: null,
  });
  for (const m of [-5, 1.5, "90", 7 * 24 * 60 + 1]) assert.strictEqual(n({ minutes_remaining: m }).view.state.minutes_remaining, null, String(m));
  for (const hb of [0, -1, 3601, "60", 1.5]) assert.ok(!("hb" in n({ hb }).view.state), `hb ${hb}`);
});

test("contradictions are resolved the safe way", () => {
  // Charging means power is coming in.
  assert.deepStrictEqual(pick(n({ charging: true, on_ac: false })), [true, true, false]);
  // Charged needs mains and is never at the same time as charging.
  assert.deepStrictEqual(pick(n({ charged: true, on_ac: false })), [false, false, false]);
  assert.deepStrictEqual(pick(n({ charged: true, charging: true, on_ac: true })), [true, true, false]);
  assert.deepStrictEqual(pick(n({ charged: true, on_ac: true, percentage: 100 })), [true, false, true]);
});

function pick(r) {
  const s = r.view.state;
  return [s.on_ac, s.charging, s.charged];
}

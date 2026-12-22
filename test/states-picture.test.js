// The README's picture is drawn from the colour model; this keeps it current.
// Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const { statesSvg, FILE } = require("../tools/build-states.js");

test("docs/states.svg shows the colours the extension paints", () => {
  assert.strictEqual(fs.readFileSync(FILE, "utf8"), statesSvg(), "run: npm run states");
});

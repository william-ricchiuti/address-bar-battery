// install.sh carries the SHA-256 of every helper file; a piped install only
// runs files that match. This fails when a helper changed without re-pinning
// (fix: node tools/pin-installer.js). Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { withBlock, FILES } = require("../tools/pin-installer.js");

test("install.sh checksums match the helper files in host/", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "install.sh"), "utf8");
  assert.strictEqual(withBlock(text), text, "run: node tools/pin-installer.js");
  for (const f of FILES) assert.match(text, new RegExp(`^${f.replace(".", "\\.")} [0-9a-f]{64}$`, "m"), f);
});

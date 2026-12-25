// Installs fetch the helper from the release tag of this version, not from a
// moving branch. Bumping the version without moving every pin fails here.
// Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const TAG = `v${JSON.parse(read("extension/manifest.json")).version}`;

test("install.sh downloads the helper from this version's release tag", () => {
  assert.match(read("install.sh"), new RegExp(`^REF="${TAG.replace(/\./g, "\\.")}"$`, "m"));
});

test("every install command points at the same tag, none at a branch", () => {
  require("../extension/setup-help.js");
  const Help = globalThis.BatteryHelp;
  const commands = [Help.install.mac.command, Help.install.mac.uninstall, Help.install.linux.command, Help.install.linux.uninstall];
  for (const f of ["README.md", "docs/amo-listing.md", "install.sh"]) {
    commands.push(...(read(f).match(/https:\/\/raw\.githubusercontent\.com\/\S+\/install\.sh/g) || []));
  }
  assert.ok(commands.length >= 8, `found ${commands.length} install commands`);
  for (const c of commands) assert.ok(c.includes(`/address-bar-battery/${TAG}/install.sh`), c);
});

test("the Windows ZIP is the one of the same tag", () => {
  require("../extension/setup-help.js");
  assert.strictEqual(
    globalThis.BatteryHelp.install.win.zip,
    `https://github.com/william-ricchiuti/address-bar-battery/archive/refs/tags/${TAG}.zip`
  );
});

test("the README's clone command and Windows download name this version too", () => {
  const named = read("README.md").match(/\bv\d+\.\d+\.\d+\b/g) || [];
  assert.ok(named.length >= 4, `found ${named.length}`);
  for (const v of named) assert.strictEqual(v, TAG);
  assert.ok(read("README.md").includes(`version ${TAG.slice(1)}`));
});

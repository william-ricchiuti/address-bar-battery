// install.sh carries the SHA-256 of every helper file it downloads; a piped
// install only runs files that match. The download comes from the release tag
// in REF, so the checksums must be those of the tag's files, whatever has
// changed in host/ since. Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { withBlock, cannotTell, releaseTag, tagExists, fromTag, FILES } = require("../tools/pin-installer.js");

const text = fs.readFileSync(path.join(__dirname, "..", "install.sh"), "utf8");
const tag = releaseTag(text);

test("install.sh checksums match the helper it downloads", { skip: cannotTell(tag) || false }, () => {
  assert.strictEqual(withBlock(text), text,
    "run: node tools/pin-installer.js");
  for (const f of FILES) assert.match(text, new RegExp(`^${f.replace(".", "\\.")} [0-9a-f]{64}$`, "m"), f);
});

test("this install.sh still installs from its release tag, as version 1.9.0 tells people to run it",
  { skip: tagExists(tag) ? false : `${tag} is not tagged yet, or the tags were not fetched` }, () => {
    const release = fs.mkdtempSync(path.join(os.tmpdir(), "bt-release-"));
    for (const f of FILES) {
      fs.mkdirSync(path.join(release, "host", path.dirname(f)), { recursive: true });
      fs.writeFileSync(path.join(release, "host", f), fromTag(tag, f));
    }
    for (const system of ["Darwin", "Linux"]) {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), "bt-home-"));
      const r = spawnSync("/bin/bash", ["-s"], {
        input: text, cwd: home, encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: home, BATTERY_THEME_OS: system, BATTERY_THEME_BASE_URL: `file://${release}` },
      });
      assert.strictEqual(r.status, 0, `${system}: ${r.stderr}`);
    }
  });

test("the pin tool refuses to guess when the release tags are missing", { skip: spawnSync("git", ["--version"]).status !== 0 && "no git" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bt-pin-"));
  fs.cpSync(path.join(__dirname, "..", "host"), path.join(dir, "host"), { recursive: true });
  fs.mkdirSync(path.join(dir, "tools"));
  fs.copyFileSync(path.join(__dirname, "..", "tools", "pin-installer.js"), path.join(dir, "tools", "pin-installer.js"));
  fs.appendFileSync(path.join(dir, "host", "linux", "battery-host.sh"), "# changed since the release\n");
  fs.writeFileSync(path.join(dir, "install.sh"), text);
  const git = (...a) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.org", ...a], { cwd: dir });
  const pin = (...a) => spawnSync(process.execPath, ["tools/pin-installer.js", ...a], { cwd: dir, encoding: "utf8" });
  git("init", "-q"); git("add", "."); git("commit", "-qm", "x");
  assert.strictEqual(pin().status, 1);
  assert.strictEqual(fs.readFileSync(path.join(dir, "install.sh"), "utf8"), text, "install.sh is untouched");
  // With tags, and none for this version, it is a release being prepared.
  git("tag", "v0.0.1");
  assert.strictEqual(pin("--check").status, 1, "--check notices the change");
  assert.strictEqual(pin().status, 0);
  assert.strictEqual(pin("--check").status, 0);
});

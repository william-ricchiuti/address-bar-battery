#!/usr/bin/env node
// Writes the SHA-256 of every helper file into install.sh (between the
// BEGIN PINNED / END PINNED lines), so a piped install only runs files that
// match what was released.
//   node tools/pin-installer.js          update install.sh
//   node tools/pin-installer.js --check  exit 1 if install.sh is out of date
//
// install.sh downloads the helper from the release tag named in its REF line,
// so once that tag exists the checksums are those of the files *at the tag*,
// even when host/ has moved on since. (Version 1.9.0 tells people to run
// install.sh from main: checksums of main's files would make that command
// refuse to install from the first helper change until the next release.)
// While preparing a release, REF names a tag that does not exist yet, and the
// checksums are those of host/ as it is now.
"use strict";
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const INSTALL = path.join(ROOT, "install.sh");
const FILES = ["mac", "linux"].flatMap((p) => ["battery-host.sh", "install.sh", "uninstall.sh"].map((f) => `${p}/${f}`));

const git = (...args) => spawnSync("git", args, { cwd: ROOT, maxBuffer: 1 << 24 });
const inGit = () => git("rev-parse", "--git-dir").status === 0;
const releaseTag = (text) => (text.match(/^REF="([^"]+)"$/m) || [])[1];
const tagExists = (tag) => git("rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`).status === 0;

// Without tags (a shallow clone, a zip) nobody can tell whether REF is already
// released, and checksums of host/ would be the wrong ones if it is.
const cannotTell = (tag) =>
  !inGit() ? "not a git checkout"
    : tagExists(tag) ? null
      : git("rev-parse", "--is-shallow-repository").stdout.toString().trim() === "true" || !git("tag", "--list").stdout.toString().trim()
        ? `the release tags were not fetched, so ${tag} may already be released` : null;

const fromTree = (f) => fs.readFileSync(path.join(ROOT, "host", f));
function fromTag(tag, f) {
  const r = git("show", `refs/tags/${tag}:host/${f}`);
  if (r.status !== 0) throw new Error(`host/${f} is not in ${tag}`);
  return r.stdout;
}

// source: "release" (default, see above) or "tree" (host/ as it is now, for
// tests that install this checkout).
function withBlock(text, source = "release") {
  const re = /# BEGIN PINNED\n[\s\S]*?# END PINNED/;
  if (!re.test(text)) throw new Error("install.sh has no BEGIN PINNED / END PINNED block");
  const tag = releaseTag(text);
  const file = source === "release" && tagExists(tag) ? (f) => fromTag(tag, f) : fromTree;
  const lines = FILES.map((f) => `${f} ${crypto.createHash("sha256").update(file(f)).digest("hex")}`);
  return text.replace(re, `# BEGIN PINNED\nPINNED="\n${lines.join("\n")}\n"\n# END PINNED`);
}

module.exports = { withBlock, cannotTell, releaseTag, tagExists, fromTag, FILES };

if (require.main === module) {
  const text = fs.readFileSync(INSTALL, "utf8");
  const tag = releaseTag(text);
  if (cannotTell(tag)) {
    console.error(`Nothing changed: ${cannotTell(tag)}. Run git fetch --tags --unshallow (or --tags) first.`);
    process.exit(1);
  }
  const next = withBlock(text);
  const what = tagExists(tag) ? `the helper released as ${tag}` : `host/ (${tag} is not tagged yet)`;
  if (process.argv.includes("--check")) {
    if (next !== text) {
      console.error(`install.sh checksums do not match ${what}: run node tools/pin-installer.js`);
      process.exit(1);
    }
    console.log(`install.sh checksums match ${what}.`);
  } else {
    fs.writeFileSync(INSTALL, next);
    console.log(next === text ? `install.sh already matches ${what}.` : `install.sh checksums updated to match ${what}.`);
  }
}

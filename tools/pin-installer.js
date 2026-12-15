#!/usr/bin/env node
// Writes the SHA-256 of every helper file into install.sh (between the
// BEGIN PINNED / END PINNED lines), so a piped install only runs files that
// match this checkout. Run after changing anything in host/mac or host/linux:
//   node tools/pin-installer.js          update install.sh
//   node tools/pin-installer.js --check  exit 1 if install.sh is out of date
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const INSTALL = path.join(ROOT, "install.sh");
const FILES = ["mac", "linux"].flatMap((p) => ["battery-host.sh", "install.sh", "uninstall.sh"].map((f) => `${p}/${f}`));

function pinnedBlock() {
  const lines = FILES.map((f) => {
    const sum = crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, "host", f))).digest("hex");
    return `${f} ${sum}`;
  });
  return `# BEGIN PINNED\nPINNED="\n${lines.join("\n")}\n"\n# END PINNED`;
}

function withBlock(text) {
  const re = /# BEGIN PINNED\n[\s\S]*?# END PINNED/;
  if (!re.test(text)) throw new Error("install.sh has no BEGIN PINNED / END PINNED block");
  return text.replace(re, pinnedBlock());
}

module.exports = { pinnedBlock, withBlock, FILES };

if (require.main === module) {
  const text = fs.readFileSync(INSTALL, "utf8");
  const next = withBlock(text);
  if (process.argv.includes("--check")) {
    if (next !== text) {
      console.error("install.sh checksums are out of date: run node tools/pin-installer.js");
      process.exit(1);
    }
    console.log("install.sh checksums match host/.");
  } else {
    fs.writeFileSync(INSTALL, next);
    console.log(next === text ? "install.sh already up to date." : "install.sh checksums updated.");
  }
}

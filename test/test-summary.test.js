// tools/test-summary.js: the CI step that reports pass / skip / fail.
// A skip must be listed as a skip, and failures, cancellations or an empty
// run must not exit 0.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const TOOL = path.join(__dirname, "..", "tools", "test-summary.js");

function run(tap, ...args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bt-summary-"));
  const file = path.join(dir, "r.tap");
  if (tap !== null) fs.writeFileSync(file, tap);
  const summary = path.join(dir, "summary.md");
  const env = { ...process.env, GITHUB_STEP_SUMMARY: summary };
  const r = spawnSync(process.execPath, [TOOL, file, "Unit", ...args], { env, encoding: "utf8" });
  const written = fs.existsSync(summary) ? fs.readFileSync(summary, "utf8") : "";
  fs.rmSync(dir, { recursive: true, force: true });
  return { code: r.status, out: r.stdout + r.stderr, written };
}

const totals = (t, p, f, s, c = 0) =>
  `1..${t}\n# tests ${t}\n# suites 0\n# pass ${p}\n# fail ${f}\n# cancelled ${c}\n# skipped ${s}\n# todo 0\n# duration_ms 5\n`;

test("all passing: exit 0, counts stated", () => {
  const r = run("TAP version 13\nok 1 - a\nok 2 - b\n" + totals(2, 2, 0, 0));
  assert.strictEqual(r.code, 0);
  assert.match(r.written, /2 passed, 0 skipped, 0 failed/);
});

test("a skip is reported by name and reason, never folded into pass", () => {
  const r = run("TAP version 13\nok 1 - a\nok 2 - right-to-left # SKIP no Arabic language pack\n" + totals(2, 1, 0, 1));
  assert.strictEqual(r.code, 0);
  assert.match(r.written, /1 passed, 1 skipped, 0 failed/);
  assert.match(r.written, /- right-to-left \(no Arabic language pack\)/);
  assert.match(r.written, /did not run and prove nothing/);
  assert.match(r.out, /::notice title=Unit skipped::right-to-left/);
});

test("a failure exits 1 and is named", () => {
  const r = run("TAP version 13\nok 1 - a\nnot ok 2 - b\n" + totals(2, 1, 1, 0));
  assert.strictEqual(r.code, 1);
  assert.match(r.written, /- b\n/);
  assert.match(r.written, /Not green:\*\* 1 failed/);
});

test("cancelled tests, an unfinished report, a missing report, too few passes or nothing but skips are not green", () => {
  assert.strictEqual(run("TAP version 13\nok 1 - a\n" + totals(2, 1, 0, 0, 1)).code, 1);
  assert.strictEqual(run("TAP version 13\nok 1 - a\n").code, 1);
  assert.strictEqual(run(null).code, 1);
  assert.strictEqual(run(totals(3, 3, 0, 0), "--min-passed", "5").code, 1);
  assert.strictEqual(run(totals(28, 0, 0, 28), "--min-passed", "5").code, 1, "everything skipped");
  assert.strictEqual(run(totals(28, 0, 0, 28)).code, 1);
  assert.strictEqual(run(totals(0, 0, 0, 0)).code, 1);
  assert.strictEqual(run(totals(3, 3, 0, 0), "--min-tests", "1").code, 1, "an option it does not know must not quietly drop the check");
});

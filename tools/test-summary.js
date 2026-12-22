// Reads a node --test TAP report and states pass / skip / fail plainly,
// listing every skipped test with its reason, so a skip is never read as a pass.
// Writes to the GitHub job summary when GITHUB_STEP_SUMMARY is set.
//   node tools/test-summary.js <report.tap> <label> [--min-passed N]
// Exits 1 if the report is missing, any test failed or was cancelled, or fewer
// than N tests passed (default 1): a run that is empty, or skipped everything,
// is not a green run.
"use strict";
const fs = require("node:fs");

const [file, label = "Tests", ...rest] = process.argv.slice(2);
const minPassed = rest.length ? Number(rest[1]) : 1;
if (rest.length && (rest[0] !== "--min-passed" || rest.length !== 2 || !(minPassed >= 1))) {
  console.error(`test-summary: expected --min-passed <number>, got: ${rest.join(" ")}`);
  process.exit(1); // a mistyped option must not quietly drop the check
}

if (label.startsWith("--")) {
  console.error("test-summary: the label is missing");
  process.exit(1);
}
if (!file || !fs.existsSync(file)) {
  console.error(`test-summary: no TAP report at ${file}`);
  process.exit(1);
}
const tap = fs.readFileSync(file, "utf8").split("\n");

// node --test prints its totals once, unindented, at the very end.
const count = (key) => {
  const line = tap.filter((l) => l.startsWith(`# ${key} `)).pop();
  return line ? Number(line.slice(key.length + 3)) : NaN;
};
const totals = { tests: count("tests"), pass: count("pass"), fail: count("fail"),
  cancelled: count("cancelled"), skipped: count("skipped"), todo: count("todo") };

const skipped = tap
  .map((l) => l.match(/^\s*ok \d+ - (.*?) # SKIP\s*(.*)$/))
  .filter(Boolean)
  .map((m) => `${m[1]} (${m[2] || "no reason given"})`);
const failed = tap
  .map((l) => l.match(/^\s*not ok \d+ - (.*?)(?: #.*)?$/))
  .filter(Boolean)
  .map((m) => m[1]);

const problems = [];
if (Object.values(totals).some(Number.isNaN)) problems.push("TAP report has no totals; the run did not finish");
if (totals.fail > 0) problems.push(`${totals.fail} failed`);
if (totals.cancelled > 0) problems.push(`${totals.cancelled} cancelled`);
if (totals.pass < minPassed) problems.push(`only ${totals.pass} tests passed, expected at least ${minPassed}`);

const lines = [
  `### ${label}`,
  "",
  `**${totals.pass} passed, ${totals.skipped} skipped, ${totals.fail} failed** (${totals.tests} total` +
    `${totals.cancelled ? `, ${totals.cancelled} cancelled` : ""}${totals.todo ? `, ${totals.todo} todo` : ""}).` +
    (totals.skipped ? " Skipped tests did not run and prove nothing." : ""),
  "",
];
if (skipped.length) lines.push("Skipped:", ...skipped.map((s) => `- ${s}`), "");
if (failed.length) lines.push("Failed:", ...failed.map((s) => `- ${s}`), "");
if (problems.length) lines.push(`**Not green:** ${problems.join("; ")}.`, "");

const text = lines.join("\n");
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
if (skipped.length) for (const s of skipped) console.log(`::notice title=${label} skipped::${s}`);
process.exit(problems.length ? 1 : 0);

// The gauge rail is the main readout, so in light mode it must stand out
// against the strip tint under it at every level, palette, intensity and
// charging state, not just the ones a screenshot happened to catch.
// Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../extension/theme-colors.js");

// The rail colour a gauge image uses, read back from the generated file.
function railOf(file, variant) {
  const svg = fs.readFileSync(path.join(__dirname, "..", "extension", file.split("#")[0]), "utf8");
  const rule = variant ? svg.match(new RegExp(`#${variant}:target~#m\\{([^}]*)\\}`)) : svg.match(/#m\{([^}]*)\}/);
  const hex = rule[1].match(/--rail:(#[0-9a-f]{6})/)[1];
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

test("light mode: the lit rail is at least 3:1 against the strip at every level", () => {
  let checked = 0;
  let worst = { ratio: Infinity };
  for (const palette of ["classic", "cvd"]) {
    for (const intensity of [0.5, 1, 1.5]) {
      for (const style of ["vivid", "alert"]) {
        for (let percentage = 0; percentage <= 100; percentage++) {
          for (const charging of [false, true]) {
            const w = C.buildTheme({ percentage, on_ac: charging, charging, dark: false }, { style, palette, intensity });
            if (!w.gauge) continue;
            const [file, variant] = w.theme.images.additional_backgrounds[0].split("#");
            const ratio = C.contrast(railOf(file, variant), w.raw.frame);
            if (ratio < worst.ratio) worst = { ratio, palette, intensity, style, percentage, charging };
            checked++;
          }
        }
      }
    }
  }
  assert.ok(checked > 1000, `checked ${checked} states`);
  assert.ok(worst.ratio >= 3, `worst ${worst.ratio.toFixed(2)}:1 at ${JSON.stringify(worst)}`);
});

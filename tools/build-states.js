#!/usr/bin/env node
// Draws docs/states.svg, the picture at the top of the README: the browser
// toolbar in four battery states, dark and light. The colours come from the
// extension's own colour model, so the picture cannot fall behind the code
// (test/states-picture.test.js fails when it is stale). It is a drawing, not a
// Firefox screenshot; for those see tools/shoot.js.
//   npm run states
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const STATES = [
  ["82%, on battery", { percentage: 82 }],
  ["20%, on battery", { percentage: 20 }],
  ["8%, on battery", { percentage: 8 }],
  ["60%, charging", { percentage: 60, on_ac: true, charging: true }],
];
const W = 580, H = 92; // one toolbar

// C: the colour model (extension/theme-colors.js, or another version of it).
function toolbar(C, state, x, y) {
  const full = { on_ac: false, charging: false, ...state };
  const settings = { style: "tank", badge: true };
  const { raw, accent } = C.buildTheme(full, settings);
  const c = (k) => C.css(raw[k]);
  const badge = C.css(C.accentRgb({ ...full, dark: true }, { ...settings, appearance: "dark" }));
  const tab = (left, title) =>
    `<text x="${left}" y="25" fill="${c("tab_background_text")}" opacity="0.6">${title}</text>`;
  const fill = Math.max(2, (state.percentage / 100) * 15);
  return `<g transform="translate(${x} ${y})"><g clip-path="url(#round)">` +
    `<rect width="${W}" height="${H}" fill="${c("frame")}"/>` +
    `<rect y="42" width="${W}" height="${H - 42}" fill="${c("toolbar")}"/>` +
    `<rect y="${H - 2}" width="${W}" height="2" fill="${c("toolbar_bottom_separator")}"/>` +
    `<rect x="10.75" y="7.75" width="150" height="26.5" rx="13.25" fill="${c("tab_selected")}" stroke="${C.css(accent)}" stroke-width="1.5"/>` +
    `<text x="25" y="25" fill="${c("tab_text")}">Field notes</text>${tab(182, "Recipes")}${tab(304, "Inbox")}${tab(410, "Weather")}` +
    `<path d="M28 60l-6 6 6 6M48 60l6 6-6 6" fill="none" stroke="${c("icons")}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<rect x="80.75" y="50.75" width="420" height="30.5" rx="15.25" fill="${c("toolbar_field")}" stroke="${c("toolbar_field_border")}" stroke-width="1.5"/>` +
    `<text x="99" y="71" fill="${c("toolbar_field_text")}">example.org</text>` +
    `<rect x="526.6" y="57.6" width="21" height="18" rx="4" fill="none" stroke="${c("icons")}" stroke-width="1.4"/>` +
    `<rect x="529.6" y="66" width="15" height="5" rx="2.5" fill="#2a2a32"/><rect x="529.6" y="66" width="${fill}" height="5" rx="2" fill="${C.css(accent)}"/>` +
    `<rect x="540" y="48" width="25" height="16" rx="5" fill="#000"/>` +
    `<text x="552.5" y="60.5" fill="${badge}" font-size="12" font-weight="700" text-anchor="middle">${state.percentage}</text>` +
    `</g><rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="9.5" fill="none" stroke="#80808a" stroke-opacity="0.45"/></g>`;
}

// columns: [[title, C, { dark }], ...], rows: [[label, state], ...]
function picture(columns, rows, alt) {
  const gap = 24, rowH = H + 40, top = 36;
  const width = columns.length * W + (columns.length + 1) * gap;
  const height = top + rows.length * rowH + 10;
  const label = "#80808a"; // readable on GitHub's light and dark pages
  let body = "";
  columns.forEach(([title, C, extra], i) => {
    const x = gap + i * (W + gap);
    body += `<text x="${x}" y="20" fill="${label}" font-size="15" font-weight="700">${title}</text>`;
    rows.forEach(([name, state], r) => {
      const y = top + r * rowH;
      body += `\n<text x="${x}" y="${y + 16}" fill="${label}">${name}</text>` + toolbar(C, { ...state, ...extra }, x, y + 24);
    });
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${alt}"` +
    ` font-family="system-ui, -apple-system, 'Segoe UI', Inter, sans-serif" font-size="14">` +
    `<clipPath id="round"><rect width="${W}" height="${H}" rx="10"/></clipPath>\n${body}\n</svg>\n`;
}

const statesSvg = () => {
  const C = require("../extension/theme-colors.js");
  return picture([["Dark", C, { dark: true }], ["Light", C, { dark: false }]], STATES,
    "Drawing of the Firefox toolbar at 82, 20 and 8 percent and while charging: the address bar is green, orange, red and blue");
};
const FILE = path.join(__dirname, "..", "docs", "states.svg");

module.exports = { picture, statesSvg, STATES, FILE };
if (require.main === module) {
  fs.writeFileSync(FILE, statesSvg());
  console.log(`wrote ${path.relative(process.cwd(), FILE)}`);
}

// Tests the colour model: readable text everywhere, quiet when healthy,
// loud when low, charging distinct, no muddy mid-tones. Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const C = require("../extension/theme-colors.js");

const state = (percentage, kind = "battery", dark = true) => ({
  has_battery: true,
  percentage,
  on_ac: kind !== "battery",
  charging: kind === "charging",
  charged: false,
  dark,
});

const TEXT_PAIRS = [
  ["tab_text", "tab_selected"],
  ["tab_background_text", "frame"],
  ["tab_background_text", "frame_inactive"],
  ["toolbar_text", "toolbar"],
  ["toolbar_field_text", "toolbar_field"],
  ["toolbar_field_text_focus", "toolbar_field_focus"],
  ["popup_text", "popup"],
  ["popup_highlight_text", "popup_highlight"],
  ["sidebar_text", "sidebar"],
  ["ntp_text", "ntp_background"],
];

const lch = (rgb) => {
  const [L, a, b] = C.rgbToOklab(rgb);
  return { L, C: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
};
const distance = (x, y) => {
  const A = C.rgbToOklab(x), B = C.rgbToOklab(y);
  return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
};

test("every text colour meets WCAG AA on its surface, in every state", () => {
  let worst = { ratio: Infinity };
  for (const style of ["tank", "vivid", "alert"]) for (const palette of Object.keys(C.PALETTES))
    for (const intensity of [0.5, 1, 1.5, 2]) for (const dark of [true, false]) for (const gauge of [true, false])
      for (const kind of ["battery", "ac", "charging"]) for (let p = 0; p <= 100; p++) {
        const { raw } = C.buildTheme(state(p, kind, dark), { style, palette, intensity, gauge });
        for (const [fg, bg] of TEXT_PAIRS) {
          const ratio = C.contrast(raw[fg], raw[bg]);
          if (ratio < worst.ratio) worst = { ratio, fg, bg, style, palette, intensity, dark, kind, p, gauge };
        }
      }
  assert.ok(worst.ratio >= C.MIN_CONTRAST, `worst contrast ${worst.ratio.toFixed(2)}: ${JSON.stringify(worst)}`);
});

test("inactive tab titles stay readable as Firefox draws them, faded to about 60%", () => {
  const worst = (style, dark, intensity) => {
    let least = Infinity;
    for (const palette of Object.keys(C.PALETTES)) for (const kind of ["battery", "ac", "charging"]) for (let p = 0; p <= 100; p++) {
      const { raw, gauge } = C.buildTheme(state(p, kind, dark), { style, palette, intensity });
      for (const bg of [raw.frame, raw.frame_inactive, ...(gauge ? [gauge.empty] : [])]) {
        least = Math.min(least, C.contrast(C.faded(raw.tab_background_text, bg), bg));
      }
    }
    return least;
  };
  assert.ok(worst("tank", true, 1) >= C.MIN_CONTRAST, "Address bar, dark: full text contrast");
  // Elsewhere the fade puts 4.5:1 out of reach in some states; 3:1 always holds.
  for (const style of ["tank", "vivid", "alert"]) for (const dark of [true, false]) for (const intensity of [0.5, 1, 1.5]) {
    assert.ok(worst(style, dark, intensity) >= 3, `${style} dark=${dark} x${intensity}: ${worst(style, dark, intensity).toFixed(2)}`);
  }
});

test("theme output is well-formed", () => {
  const { theme } = C.buildTheme(state(42), null);
  for (const [key, value] of Object.entries(theme.colors)) {
    assert.match(value, /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/, key);
  }
  // Following the OS asks Firefox for the system scheme; a forced appearance names it.
  assert.strictEqual(theme.properties.color_scheme, "system");
  assert.strictEqual(C.buildTheme(state(42, "battery", false), null).theme.properties.color_scheme, "system");
  assert.strictEqual(C.buildTheme(state(42), { appearance: "dark" }).theme.properties.color_scheme, "dark");
  assert.strictEqual(C.buildTheme(state(42), { appearance: "light" }).theme.properties.color_scheme, "light");
});

test("alert only: quiet when healthy, loud when low (both palettes, both modes)", () => {
  for (const palette of Object.keys(C.PALETTES)) {
    for (const dark of [true, false]) {
      // The "quiet" rules describe the plain tint; the gauge deliberately
      // keeps the filled part visible and is covered by its own tests.
      const neutral = C.buildTheme(state(100, "ac", dark), { palette, intensity: 0, gauge: false, style: "alert" }).raw;
      const tint = (p, key) => distance(C.buildTheme(state(p, "battery", dark), { palette, gauge: false, style: "alert" }).raw[key], neutral[key]);
      const label = `${palette}/${dark ? "dark" : "light"}`;
      // Healthy: strip barely tinted, toolbar untouched.
      assert.ok(tint(80, "frame") < 0.06, `${label}: strip should be near-neutral at 80%`);
      assert.strictEqual(tint(80, "toolbar"), 0, `${label}: toolbar neutral at 80%`);
      // Low: much more tint, on more surfaces.
      assert.ok(tint(10, "frame") > 3 * tint(80, "frame"), `${label}: strip much louder at 10%`);
      assert.ok(tint(10, "toolbar") > 0.02, `${label}: toolbar tinted at 10%`);
      assert.ok(tint(10, "tab_selected") > 0.15, `${label}: active tab is a strong card at 10%`);
      // Through the escalation zone (50% and below) the strip only ever
      // gets more colourful as the battery drains.
      let prev = -1;
      for (let p = 50; p >= 0; p--) {
        const chroma = lch(C.buildTheme(state(p, "battery", dark), { palette, gauge: false, style: "alert" }).raw.frame).C;
        assert.ok(chroma >= prev - 0.004, `${label}: strip got less colourful at ${p}%`);
        prev = chroma;
      }
    }
  }
});

test("classic palette: green when full, red when critical, clean amber in between", () => {
  const s = C.normalizeSettings(null);
  const at = (p) => lch(C.accentRgb(state(p), s));
  assert.ok(at(100).h > 135 && at(100).h < 160, "green at 100%");
  assert.ok(at(5).h > 15 && at(5).h < 40, "red at 5%");
  assert.ok(at(35).h > 75 && at(35).h < 100, "amber at 35%");
  for (let p = 0; p <= 100; p++) assert.ok(at(p).C > 0.13, `accent is muddy at ${p}%`);
});

test("charging has its own hue, far from every on-battery colour", () => {
  for (const palette of Object.keys(C.PALETTES)) {
    const s = C.normalizeSettings({ palette });
    const charging = lch(C.accentRgb(state(50, "charging"), s));
    for (let p = 0; p <= 100; p++) {
      const battery = lch(C.accentRgb(state(p), s));
      const dh = Math.abs(((charging.h - battery.h + 540) % 360) - 180);
      assert.ok(dh > 60 || battery.C < 0.06, `${palette}: charging too close to ${p}% (hue gap ${dh.toFixed(0)})`);
    }
  }
});

test("colour-blind palette stays on the blue/orange axis", () => {
  const s = C.normalizeSettings({ palette: "cvd" });
  for (let p = 0; p <= 100; p++) {
    const a = lch(C.accentRgb(state(p), s));
    assert.ok(a.C < 0.06 || (a.h > 35 && a.h < 95), `unexpected hue ${a.h.toFixed(0)} at ${p}%`);
  }
  const blue = lch(C.accentRgb(state(50, "charging"), s));
  assert.ok(blue.h > 220 && blue.h < 270);
});

test("theme key: states that share a key look the same, so no repaint is ever missed", () => {
  // The largest colour difference between two states with the same key. A 2%
  // step may move a colour a little; it may never change its meaning.
  for (const style of ["tank", "vivid", "alert"]) for (const gauge of [true, false]) for (const dark of [true, false]) {
    const settings = { style, gauge };
    const seen = new Map();
    for (const kind of ["battery", "charging", "ac"]) for (let p = 0; p <= 100; p++) {
      const key = C.themeKey(state(p, kind, dark), settings);
      const { raw } = C.buildTheme(state(p, kind, dark), settings);
      if (!seen.has(key)) seen.set(key, { p, raw });
      const first = seen.get(key);
      for (const surface of ["toolbar_field", "toolbar_field_border", "frame", "tab_selected"]) {
        const d = distance(raw[surface], first.raw[surface]);
        assert.ok(d < 0.05, `${style} gauge=${gauge} dark=${dark}: ${first.p}% and ${p}% ${kind} share a key but differ in ${surface} (${d.toFixed(3)})`);
      }
    }
  }
});

test("theme key: steps with the level, reacts to mode and settings, ignores a setting with no effect", () => {
  assert.notStrictEqual(C.themeKey(state(28, "charging"), { gauge: false }), C.themeKey(state(80, "charging"), { gauge: false }), "amber turns blue on the charger");
  assert.notStrictEqual(C.themeKey(state(29, "charging"), null), C.themeKey(state(30, "charging"), null), "exactly at the blue threshold");
  assert.strictEqual(C.themeKey(state(70), { style: "tank", gauge: true }), C.themeKey(state(70), { style: "tank", gauge: false }), "no gauge in the Address bar style");
  assert.notStrictEqual(C.themeKey(state(40, "charging"), null), C.themeKey(state(90, "charging"), null), "gauge follows the level while charging");
  assert.notStrictEqual(C.themeKey(state(70), null), C.themeKey(state(70), { gauge: false }));
  assert.strictEqual(C.themeKey(state(70), null), C.themeKey(state(70.4), null));
  assert.notStrictEqual(C.themeKey(state(70), null), C.themeKey(state(64), null));
  assert.notStrictEqual(C.themeKey(state(70), null), C.themeKey(state(70, "charging"), null));
  assert.notStrictEqual(C.themeKey(state(70), null), C.themeKey(state(70, "battery", false), null));
  assert.notStrictEqual(C.themeKey(state(70), null), C.themeKey(state(70), { palette: "cvd" }));
});

test("appearance setting overrides the OS; unknown OS appearance means dark", () => {
  assert.strictEqual(C.buildTheme(state(50, "battery", false), { appearance: "dark" }).dark, true);
  assert.strictEqual(C.buildTheme(state(50, "battery", true), { appearance: "light" }).dark, false);
  assert.strictEqual(C.buildTheme({ ...state(50), dark: null }, null).dark, true);
});

test("status wording", () => {
  const d = (extra) => C.describeState({ ...state(50), ...extra });
  assert.deepStrictEqual(d({ minutes_remaining: 192 }), { status: "On battery", time: "3h 12m left" });
  assert.deepStrictEqual(d({ on_ac: true, charging: true, minutes_remaining: 45 }), { status: "Charging", time: "45m until full" });
  assert.deepStrictEqual(d({ on_ac: true, charged: true, minutes_remaining: null }), { status: "Fully charged", time: null });
  assert.deepStrictEqual(d({ on_ac: true }), { status: "Plugged in, not charging", time: null });
});

test("settings are normalized", () => {
  assert.deepStrictEqual(C.normalizeSettings({ palette: "nope", intensity: 99, appearance: 3, badge: "yes" }), {
    palette: "classic", intensity: 2, appearance: "auto", badge: false, enabled: true, gauge: true,
    style: "vivid", motion: true, notify: "off",
  });
  for (const kept of ["tank", "vivid", "alert"]) assert.strictEqual(C.normalizeSettings({ style: kept }).style, kept);
  assert.strictEqual(C.normalizeSettings({ style: "loud" }).style, "vivid");
  // Retired styles map to the nearest kept one, never to the loud default.
  assert.strictEqual(C.normalizeSettings({ style: "subtle", motion: false }).style, "alert", "1.9.0 Quiet until low -> Alert only");
  assert.strictEqual(C.normalizeSettings({ style: "tank" }).style, "tank", "prototype Ambient -> Address bar");
  assert.strictEqual(C.normalizeSettings({ style: "constructor" }).style, "vivid", "no prototype keys leak through");
  assert.strictEqual(C.normalizeSettings({ notify: "critical" }).notify, "critical");
  assert.strictEqual(C.normalizeSettings({ notify: "loud" }).notify, "off");
  assert.strictEqual(C.normalizeSettings({ motion: false }).motion, false);
  assert.strictEqual(C.normalizeSettings({ badge: true }).badge, true);
});

test("the active tab always stands out from the tab strip", () => {
  let worst = { ratio: Infinity };
  for (const palette of Object.keys(C.PALETTES)) {
    for (const intensity of [0.5, 1, 1.5]) {
      for (const dark of [true, false]) {
        for (const kind of ["battery", "ac", "charging"]) {
          for (let p = 0; p <= 100; p++) {
            for (const gauge of [true, false]) {
              const built = C.buildTheme(state(p, kind, dark), { palette, intensity, gauge });
              const backdrops = gauge ? [built.raw.frame, built.gauge.empty] : [built.raw.frame];
              for (const b of backdrops) {
                const ratio = C.contrast(built.raw.tab_selected, b);
                if (ratio < worst.ratio) worst = { ratio, palette, intensity, dark, kind, p, gauge };
              }
            }
          }
        }
      }
    }
  }
  assert.ok(worst.ratio >= C.MIN_TAB_SEPARATION - 0.005, `worst separation ${worst.ratio.toFixed(2)}: ${JSON.stringify(worst)}`);
});

test("paused setting defaults to on and survives normalization", () => {
  assert.strictEqual(C.normalizeSettings(null).enabled, true);
  assert.strictEqual(C.normalizeSettings({ enabled: false }).enabled, false);
  assert.strictEqual(C.normalizeSettings({ enabled: "no" }).enabled, true);
});

test("gauge: inactive-tab text is readable on both the filled and the empty part of the strip", () => {
  let worst = { ratio: Infinity };
  for (const palette of Object.keys(C.PALETTES)) {
    for (const intensity of [0.5, 1, 1.5, 2]) {
      for (const dark of [true, false]) {
        for (const kind of ["battery", "ac", "charging"]) {
          for (let p = 0; p <= 100; p++) {
            const built = C.buildTheme(state(p, kind, dark), { palette, intensity });
            const ratio = C.contrast(built.raw.tab_background_text, built.gauge.empty);
            if (ratio < worst.ratio) worst = { ratio, palette, intensity, dark, kind, p };
          }
        }
      }
    }
  }
  assert.ok(worst.ratio >= C.MIN_CONTRAST, `worst contrast on the empty part ${worst.ratio.toFixed(2)}: ${JSON.stringify(worst)}`);
});

test("gauge: the filled part is visibly different from the empty part at every level", () => {
  for (const palette of Object.keys(C.PALETTES)) {
    for (const dark of [true, false]) {
      for (const kind of ["battery", "ac", "charging"]) {
        for (let p = 0; p <= 100; p += 5) {
          const built = C.buildTheme(state(p, kind, dark), { palette });
          const d = distance(built.raw.frame, built.gauge.empty);
          // The colour-blind palette is near-neutral when healthy by design,
          // so there the difference is mostly lightness and is smaller.
          assert.ok(d > 0.02, `${palette}/${dark ? "dark" : "light"}/${kind} ${p}%: filled part too close to empty (${d.toFixed(3)})`);
        }
      }
    }
  }
});

test("gauge: theme points at an image that exists and matches the generator; off means no image", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const ext = path.join(__dirname, "..", "extension");
  for (const level of C.gaugeLevels()) {
    const file = C.gaugeFile(true, level);
    assert.strictEqual(fs.readFileSync(path.join(ext, file), "utf8"), C.gaugeSvg(level), `${file} is stale: run npm run gauge`);
  }
  assert.strictEqual(fs.readdirSync(path.join(ext, "gauge")).length, C.gaugeLevels().length, "no stray files");
  // Meter line: a lit dashed line up to the level and a faint one after it, in step with each other.
  const svg62 = C.gaugeSvg(62);
  assert.match(svg62, /<line class="rail" y1="4" y2="4" x2="62%" pathLength="62" stroke-dasharray="9\.84 0\.16"\/>/, "coloured rail at 62%");
  assert.match(svg62, /--rail:#2fd673/, "healthy rail is green, not white");
  assert.match(C.gaugeSvg(15), /--rail:#ff7a29/, "low rail is orange");
  assert.match(C.gaugeSvg(42), /#h:target~#m\{[^}]*--rail:#4da3ff/, "charging variant rail is blue");
  assert.doesNotMatch(C.gaugeSvg(0), /class="rail"/, "nothing lit at 0%");
  assert.match(C.gaugeSvg(100), /class="track"/, "track still defines the denominator at 100%");
  // Only the cover, the glow and the leading edge are full height: nothing runs through the tab labels.
  assert.strictEqual((svg62.match(/height="100%"/g) || []).length, 3);
  // The cover colours baked into the image are the model's neutral strip colours.
  assert.ok(svg62.includes("--e:rgb(22,22,27)") && svg62.includes("--e:rgb(220,220,227)"));

  // One file per level; the fragment picks dark (none), light, right-to-left, or both.
  const on = C.buildTheme(state(61), null);
  const image = (st, opts) => C.buildTheme(st, null, opts).theme.images.additional_backgrounds[0];
  assert.strictEqual(image(state(61)), "gauge/r9-62.svg");
  assert.strictEqual(image(state(61, "battery", false)), "gauge/r9-62.svg#l");
  assert.strictEqual(image(state(61), { rtl: true }), "gauge/r9-62.svg#r");
  assert.strictEqual(image(state(61, "battery", false), { rtl: true }), "gauge/r9-62.svg#lr");
  assert.strictEqual(C.buildTheme(state(0), null).gauge.level, 0);
  assert.strictEqual(C.buildTheme(state(100), null).gauge.level, 100);
  assert.strictEqual(on.theme.properties.backgrounds_area, "top_toolbars");
  const off = C.buildTheme(state(61), { gauge: false });
  assert.strictEqual(off.theme.images, undefined);
  assert.strictEqual(off.gauge, null);
});

test("vivid style: colour shows at every level, and still escalates when low", () => {
  for (const palette of ["classic"]) {
    for (const dark of [true, false]) {
      const label = `${palette}/${dark ? "dark" : "light"}`;
      const neutral = C.buildTheme(state(100, "ac", dark), { palette, intensity: 0, gauge: false, style: "alert" }).raw;
      const tint = (p, kind, key, style) =>
        distance(C.buildTheme(state(p, kind, dark), { palette, style }).raw[key], neutral[key]);
      for (const [p, kind] of [[100, "battery"], [80, "battery"], [100, "ac"], [50, "charging"]]) {
        assert.ok(tint(p, kind, "frame", "vivid") > 0.06, `${label}: strip clearly coloured at ${p}% ${kind}`);
        assert.ok(tint(p, kind, "tab_selected", "vivid") > 0.15, `${label}: active tab is a solid card at ${p}% ${kind}`);
        assert.ok(tint(p, kind, "toolbar_bottom_separator", "vivid") > 0.08, `${label}: accent line at ${p}% ${kind}`);
        assert.ok(tint(p, kind, "frame", "vivid") > tint(p, kind, "frame", "alert"), `${label}: vivid beats alert only at ${p}% ${kind}`);
      }
      assert.ok(tint(10, "battery", "frame", "vivid") > tint(80, "battery", "frame", "vivid"), `${label}: louder when low`);
      assert.ok(tint(10, "battery", "ntp_background", "vivid") > tint(80, "battery", "ntp_background", "vivid"));
    }
  }
});

test("pulse: fires once per threshold on the way down, and its frame is brighter but still readable", () => {
  assert.strictEqual(C.crossesPulse(21, 20), true);
  assert.strictEqual(C.crossesPulse(22, 19), true);
  assert.strictEqual(C.crossesPulse(20, 19), false);
  assert.strictEqual(C.crossesPulse(11, 10), true);
  assert.strictEqual(C.crossesPulse(19, 21), false, "not while the level rises");
  assert.strictEqual(C.crossesPulse(60, 59), false);
  for (const dark of [true, false]) {
    for (const p of [20, 10]) {
      const normal = C.buildTheme(state(p, "battery", dark), null).raw;
      const flash = C.buildTheme(state(p, "battery", dark), null, { pulse: true }).raw;
      assert.ok(distance(flash.frame, normal.frame) > 0.04, "pulse frame differs visibly");
      for (const [fg, bg] of TEXT_PAIRS) {
        assert.ok(C.contrast(flash[fg], flash[bg]) >= 3, `pulse ${fg} on ${bg}: ${C.contrast(flash[fg], flash[bg]).toFixed(2)}`);
      }
    }
  }
});

test("icons stay visible on the toolbar and on both parts of the tab strip, at every tint strength", () => {
  let worst = Infinity;
  for (const dark of [true, false]) for (const palette of ["classic", "cvd"]) for (const style of ["tank", "vivid", "alert"])
    for (const intensity of [0, 0.5, 1, 1.5, 2]) for (const gauge of [true, false])
      for (const kind of ["battery", "charging", "ac"]) for (let p = 0; p <= 100; p++) {
        const t = C.buildTheme(state(p, kind, dark), { palette, style, intensity, gauge });
        const backdrops = [t.raw.toolbar, t.raw.frame, ...(t.gauge ? [t.gauge.empty] : [])];
        for (const b of backdrops) {
          const ratio = C.contrast(t.raw.icons, b);
          worst = Math.min(worst, ratio);
          assert.ok(ratio >= C.MIN_ICON_CONTRAST,
            `icons ${ratio.toFixed(2)}:1 at ${p}% ${kind} dark=${dark} ${palette} ${style} x${intensity} gauge=${gauge}`);
        }
      }
  assert.ok(worst >= 3);
});

test("the style lineup is Address bar, Gauge and Alert only", () => {
  assert.strictEqual(C.DEFAULT_SETTINGS.style, "vivid", "existing users keep Gauge until they opt in");
  for (const dark of [true, false]) {
    const healthy = (style) => C.buildTheme(state(82, "battery", dark), { style });
    const low = (style) => C.buildTheme(state(12, "battery", dark), { style });
    // Gauge: the tab strip carries colour even while healthy.
    assert.ok(distance(healthy("vivid").raw.frame, healthy("alert").raw.frame) > 0.04, "Gauge is coloured while healthy");
    // Alert only: no tint while healthy, unmistakable when low.
    assert.ok(distance(low("alert").raw.tab_selected, healthy("alert").raw.tab_selected) > 0.12, "Alert only changes state when low");
    // Address bar: the field border carries the band at full strength; no tab-strip gauge.
    assert.strictEqual(healthy("tank").gauge, null, "Address bar draws no tab-strip gauge");
    assert.ok(distance(low("tank").raw.toolbar_field_border, healthy("tank").raw.toolbar_field_border) > 0.15, "Address bar field border changes band");
  }
});

test("Address bar style: the address field stands out at every level, and most when the battery is low", () => {
  for (const palette of Object.keys(C.PALETTES)) for (const dark of [true, false]) for (const intensity of [0.5, 1, 1.5]) {
    const apart = (p, kind) => {
      const { raw } = C.buildTheme(state(p, kind, dark), { style: "tank", palette, intensity });
      return distance(raw.toolbar_field, raw.toolbar);
    };
    const label = `${palette}/${dark ? "dark" : "light"}/x${intensity}`;
    for (const kind of ["battery", "charging", "ac"]) for (let p = 0; p <= 100; p++) {
      assert.ok(apart(p, kind) >= (intensity < 1 ? 0.05 : 0.08), `${label}: field fades into the toolbar at ${p}% ${kind} (${apart(p, kind).toFixed(3)})`);
    }
    for (let p = 0; p <= 20; p++) {
      assert.ok(apart(p, "battery") > apart(82, "battery"), `${label}: field is fainter at ${p}% than at 82%`);
    }
  }
});

test("popup: text and the battery meter stay readable in every style, at every tint strength", () => {
  for (const style of ["tank", "vivid", "alert"]) for (const palette of Object.keys(C.PALETTES)) for (const dark of [true, false])
    for (const intensity of [0.5, 1, 1.5]) for (const kind of ["battery", "charging", "ac"]) for (let p = 0; p <= 100; p++) {
      const { panel, accent } = C.buildTheme(state(p, kind, dark), { style, palette, intensity });
      const label = `${style}/${palette}/${dark ? "dark" : "light"}/x${intensity} ${p}% ${kind}`;
      assert.ok(C.contrast(panel.text, panel.field) >= C.MIN_CONTRAST, `option labels: ${label}`);
      assert.ok(C.contrast(panel.text, panel.bg) >= C.MIN_CONTRAST, `text: ${label}`);
      assert.ok(C.contrast(panel.muted, panel.bg) >= C.MIN_CONTRAST, `hints: ${label}`);
      assert.ok(C.contrast(accent, panel.field) >= 3, `meter: ${label} (${C.contrast(accent, panel.field).toFixed(2)})`);
    }
});

test("low battery stays urgent on AC and while charging", () => {
  assert.ok(C.urgency(state(5, "ac"), { style: "tank" }) > 0.7);
  assert.ok(C.urgency(state(5, "charging"), { style: "tank" }) > 0.7);
  assert.strictEqual(C.urgency({ ...state(5, "ac"), charged: true }, { style: "tank" }), 0);
  const held = C.accentRgb(state(5, "ac"), { style: "tank" });
  const healthy = C.accentRgb(state(100, "ac"), { style: "tank" });
  assert.ok(distance(held, healthy) > 0.15, "plugged-in critical is not healthy green");
  const chargingLow = C.accentRgb(state(15, "charging"), { style: "tank" });
  const chargingSafe = C.accentRgb(state(42, "charging"), { style: "tank" });
  assert.ok(distance(chargingLow, chargingSafe) > 0.15, "low charging keeps urgent colour, safe charging is blue");
});

test("time remaining and Low Power Mode raise urgency", () => {
  assert.ok(C.urgency({ ...state(35), minutes_remaining: 45 }, { style: "tank" }) >= 0.65);
  assert.ok(C.urgency({ ...state(35), minutes_remaining: 20 }, { style: "tank" }) >= 0.85);
  assert.ok(C.urgency({ ...state(35), low_power: true }, { style: "tank" }) > C.urgency(state(35), { style: "tank" }));
});

const withTime = (p, minutes_remaining, dark = true) => ({ ...state(p, "battery", dark), minutes_remaining });

test("an estimate that moves by a minute never makes the colour jump", () => {
  for (const style of ["tank", "vivid", "alert"]) for (const dark of [true, false]) for (const p of [80, 45]) for (let m = 1; m <= 240; m++) {
    const [a, b] = [m, m - 1].map((x) => C.buildTheme(withTime(p, x, dark), { style }).raw);
    for (const surface of ["toolbar", "toolbar_field", "toolbar_field_border", "frame"]) {
      const d = distance(a[surface], b[surface]);
      assert.ok(d < 0.035, `${style} ${p}%, ${m} to ${m - 1} min: ${surface} jumps (${d.toFixed(3)})`);
    }
  }
  assert.ok(C.urgency(withTime(80, 30), null) >= 0.85, "half an hour left is urgent");
  assert.strictEqual(C.urgency(withTime(80, 100), null), 0);
});

test("little time left turns the colour amber, then orange, at any level, and never makes it calmer", () => {
  const hue = (p, m, palette) => lch(C.accentRgb(withTime(p, m), { palette })).h;
  assert.ok(hue(80, 25) > 30 && hue(80, 25) < 62, `orange with 25 minutes left at 80% (${hue(80, 25).toFixed(0)})`);
  assert.ok(hue(80, 60) > 75 && hue(80, 60) < 105, `amber with an hour left (${hue(80, 60).toFixed(0)})`);
  assert.deepStrictEqual(C.accentRgb(withTime(80, 200), null), C.accentRgb(state(80), null), "plenty of time: the level's colour");
  for (let p = 0; p <= 100; p += 5) for (let m = 0; m <= 200; m += 5) assert.ok(hue(p, m) <= hue(p, null) + 1, `${p}% with ${m} min is calmer than ${p}%`);
  const { gauge } = C.buildTheme(withTime(80, 25), null);
  assert.strictEqual(gauge.level, 80, "the gauge still shows the real level");
  assert.deepStrictEqual(C.accentRgb({ ...state(80, "charging"), minutes_remaining: 25 }, null), C.accentRgb(state(80, "charging"), null), "time until full is not time left");
  // Two states that share a key must look the same.
  const seen = new Map();
  for (const p of [80, 81, 45]) for (let m = 0; m <= 200; m++) {
    const key = C.themeKey(withTime(p, m), null), { raw } = C.buildTheme(withTime(p, m), null);
    const first = seen.get(key) || raw;
    seen.set(key, first);
    assert.ok(distance(raw.tab_selected, first.tab_selected) < 0.05 && distance(raw.frame, first.frame) < 0.05, `${p}% ${m} min: a missed repaint`);
  }
});

test("Address bar style: the chosen suggestion in the address dropdown stands out from the rest", () => {
  for (const palette of Object.keys(C.PALETTES)) for (const dark of [true, false]) for (const intensity of [0.5, 1, 1.5])
    for (const kind of ["battery", "charging", "ac"]) for (let p = 0; p <= 100; p++) {
      const { raw } = C.buildTheme(state(p, kind, dark), { style: "tank", palette, intensity });
      const ratio = C.contrast(raw.popup_highlight, raw.toolbar_field_focus);
      assert.ok(ratio >= 1.25, `${palette}/${dark ? "dark" : "light"}/x${intensity} ${p}% ${kind}: ${ratio.toFixed(2)}`);
    }
});

test("Address bar style: the field stands out more at 10% than at 20%", () => {
  for (const palette of Object.keys(C.PALETTES)) for (const dark of [true, false]) {
    const apart = (p) => {
      const { raw } = C.buildTheme(state(p, "battery", dark), { style: "tank", palette });
      return distance(raw.toolbar_field, raw.toolbar);
    };
    assert.ok(apart(10) > apart(20), `${palette}/${dark ? "dark" : "light"}: ${apart(10).toFixed(3)} at 10%, ${apart(20).toFixed(3)} at 20%`);
  }
});

test("gauge: charging below the blue threshold uses the level's colour for the rail too", () => {
  const image = (p) => C.buildTheme(state(p, "charging"), null).theme.images.additional_backgrounds[0];
  assert.strictEqual(image(29), "gauge/r9-30.svg", "drawn with the 30% image, but not with its blue rail");
  assert.strictEqual(image(30), "gauge/r9-30.svg#h");
});

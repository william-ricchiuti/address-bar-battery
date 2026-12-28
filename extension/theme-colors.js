// Address Bar Battery — colour model (pure functions, no browser APIs).
//
// Loaded by the background page (as globalThis.BatteryColors) and by the
// Node tests / preview page, so everything here must stay side-effect free.
//
// Design rules:
//   1. Three styles. Address bar ("tank", the fresh-install default): neutral
//      chrome, the address field carries the battery. Gauge ("vivid"): the
//      tab strip fills to the level, colour at every level. Alert only
//      ("alert"): no tint until low, then unmistakable.
//   2. Escalate with urgency. As the battery drops, BOTH the hue and the
//      amount of tinted surface grow, so 15% is unmistakable even if you
//      cannot tell red from green. Time remaining and Low Power Mode can
//      raise urgency; a low battery stays urgent even on AC.
//   3. Charging has its own hue (blue) once the level is safe. Below 30%
//      the urgent battery colour wins, so "plugged in" never masks "low".
//   4. Colours are defined and blended in OKLCH/OKLab so mid-tones stay clean
//      (no muddy olive between green and red).
//   5. Text colours are chosen by measured WCAG contrast, never by guess.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BatteryColors = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------
  const DEFAULT_SETTINGS = {
    palette: "classic",  // "classic" (green→amber→red) | "cvd" (neutral→orange, colour-blind safe)
    intensity: 1,        // 0.5 = subtler, 1.5 = stronger tinting
    appearance: "auto",  // "auto" (follow the OS) | "dark" | "light"
    badge: false,        // show the percentage as a badge on the toolbar button
    enabled: true,       // false = leave the browser theme alone (button and popup keep working)
    gauge: true,         // fill the tab strip only up to the battery level
    style: "vivid",      // "tank" (Address bar) | "vivid" (Gauge) | "alert" (Alert only).
                         // Existing-user default; fresh installs are seeded to "tank" by background.js.
    motion: true,        // flash the chrome once when the battery drops through 20% / 10%
    notify: "off",       // "off" | "critical" | "thresholds" (optional notifications permission)
  };

  // Accent stops per palette: [percentage, L, C, h] in OKLCH, tuned for dark
  // chrome. `charging` is [L, C, h].
  const PALETTES = {
    classic: {
      battery: [
        [100, 0.80, 0.17, 150], // green
        [60, 0.82, 0.17, 140],
        [35, 0.84, 0.16, 88],   // amber
        [20, 0.76, 0.17, 55],   // orange
        [10, 0.66, 0.21, 29],   // red
        [0, 0.63, 0.23, 27],
      ],
      charging: [0.78, 0.13, 235], // blue
    },
    cvd: {
      battery: [
        [100, 0.80, 0.03, 70],  // near-neutral
        [50, 0.80, 0.04, 70],
        [30, 0.80, 0.13, 70],   // orange grows in
        [10, 0.74, 0.18, 55],
        [0, 0.70, 0.19, 45],
      ],
      charging: [0.76, 0.13, 250], // blue
    },
  };

  // Neutral surfaces. All sRGB 0-255.
  const BASES = {
    dark: {
      deep: [16, 16, 20],       // new-tab page
      frame: [22, 22, 27],      // tab strip
      toolbar: [28, 28, 34],    // toolbar, popups
      field: [16, 16, 20],      // url bar
      dim: [16, 16, 20],        // what the strip fades toward when unfocused
      line: [46, 46, 56],       // separators
      text: [232, 232, 236],
      muted: [163, 163, 172],
      icon: [169, 169, 178],
    },
    light: {
      deep: [249, 249, 251],
      frame: [220, 220, 227],
      toolbar: [246, 246, 248],
      field: [255, 255, 255],
      dim: [240, 240, 244],
      line: [201, 201, 210],
      text: [21, 20, 26],
      muted: [85, 85, 95],
      icon: [91, 91, 102],
    },
  };

  const INK_DARK = [12, 12, 16];
  const INK_LIGHT = [255, 255, 255];
  const MIN_CONTRAST = 4.5; // WCAG AA for normal text
  const MIN_ICON_CONTRAST = 3; // WCAG AA for icons and other graphics

  // -------------------------------------------------------------------------
  // Colour math
  // -------------------------------------------------------------------------
  const clamp01 = (t) => Math.max(0, Math.min(1, t));
  const smoothstep = (t) => {
    t = clamp01(t);
    return t * t * (3 - 2 * t);
  };

  const toLinear = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const fromLinear = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

  function rgbToOklab(c) {
    const r = toLinear(c[0]), g = toLinear(c[1]), b = toLinear(c[2]);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  }

  // Returns linear-light sRGB, possibly out of the 0..1 gamut.
  function oklabToLinear(lab) {
    const l = Math.pow(lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2], 3);
    const m = Math.pow(lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2], 3);
    const s = Math.pow(lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2], 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
  }

  const inGamut = (lin) => lin.every((v) => v >= -0.0005 && v <= 1.0005);

  function oklabToRgb(lab) {
    return oklabToLinear(lab).map((v) => Math.round(clamp01(fromLinear(clamp01(v))) * 255));
  }

  // OKLCH -> sRGB, reducing chroma (never hue or lightness) to fit the gamut.
  function oklchToRgb(L, C, h) {
    const rad = (h * Math.PI) / 180;
    const at = (c) => [L, c * Math.cos(rad), c * Math.sin(rad)];
    if (inGamut(oklabToLinear(at(C)))) return oklabToRgb(at(C));
    let lo = 0, hi = C;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklabToLinear(at(mid)))) lo = mid;
      else hi = mid;
    }
    return oklabToRgb(at(lo));
  }

  // Perceptual blend: a toward b by t.
  function mix(a, b, t) {
    t = clamp01(t);
    const A = rgbToOklab(a), B = rgbToOklab(b);
    return oklabToRgb([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
  }

  function relativeLuminance(c) {
    return 0.2126 * toLinear(c[0]) + 0.7152 * toLinear(c[1]) + 0.0722 * toLinear(c[2]);
  }

  function contrast(a, b) {
    const la = relativeLuminance(a), lb = relativeLuminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  // Use `preferred` if it is readable on `bg`, otherwise the stronger ink.
  function textOn(bg, preferred) {
    if (preferred && contrast(preferred, bg) >= MIN_CONTRAST) return preferred;
    return contrast(INK_DARK, bg) >= contrast(INK_LIGHT, bg) ? INK_DARK : INK_LIGHT;
  }

  // Some mid-tones (a saturated orange, say) are readable with neither ink.
  // Nudge such a surface lighter or darker, away from its text, until it is.
  function readableSurface(bg, preferred) {
    let text = textOn(bg, preferred);
    const away = text === INK_LIGHT || relativeLuminance(text) > relativeLuminance(bg) ? [0, 0, 0] : [255, 255, 255];
    for (let i = 0; i < 20 && contrast(text, bg) < MIN_CONTRAST; i++) {
      bg = mix(bg, away, 0.04);
      text = textOn(bg, text);
    }
    return { bg, text };
  }

  // Firefox draws the titles of inactive tabs faded: about 60% strength,
  // measured in Firefox 162 screenshots. What counts is the faded colour.
  const INACTIVE_TAB_OPACITY = 0.6;
  const faded = (text, bg) => text.map((v, i) => Math.round(v * INACTIVE_TAB_OPACITY + bg[i] * (1 - INACTIVE_TAB_OPACITY)));

  // Firefox draws no shadow under the selected tab, so it has to stand out
  // from the strip by lightness. If it does not, lift it toward white.
  const MIN_TAB_SEPARATION = 1.25;
  function separateFrom(surface, backdrops) {
    const tooClose = (c) => backdrops.some((b) => contrast(c, b) < MIN_TAB_SEPARATION);
    if (!tooClose(surface)) return surface;
    // Try lifting toward white and sinking toward black; keep whichever gets
    // clear of every backdrop in fewer steps (a mid-tone tab between a darker
    // and a lighter backdrop can only escape one way).
    let best = null;
    for (const target of [[255, 255, 255], [0, 0, 0]]) {
      let c = surface;
      let steps = 0;
      while (steps < 25 && tooClose(c)) {
        c = mix(c, target, 0.05);
        steps += 1;
      }
      if (!tooClose(c) && (!best || steps < best.steps)) best = { c, steps };
    }
    return best ? best.c : surface;
  }

  const css = (c) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;

  // -------------------------------------------------------------------------
  // Model
  // -------------------------------------------------------------------------
  const STYLES = ["tank", "vivid", "alert"];
  // Styles that were cut, mapped to the nearest kept one so a stored value
  // never silently falls back to the loud default. "subtle" (Quiet until
  // low, shipped in 1.9.0) -> Alert only; "ambient" (prototype only) ->
  // Address bar.
  const RETIRED_STYLES = { subtle: "alert", ambient: "tank" };

  function normalizeSettings(s) {
    const out = { ...DEFAULT_SETTINGS, ...(s || {}) };
    if (!PALETTES[out.palette]) out.palette = DEFAULT_SETTINGS.palette;
    if (!["auto", "dark", "light"].includes(out.appearance)) out.appearance = "auto";
    out.intensity = Number.isFinite(out.intensity) ? Math.max(0, Math.min(2, out.intensity)) : 1;
    out.badge = out.badge === true;
    out.enabled = out.enabled !== false;
    out.gauge = out.gauge !== false;
    if (Object.prototype.hasOwnProperty.call(RETIRED_STYLES, out.style)) out.style = RETIRED_STYLES[out.style];
    if (!STYLES.includes(out.style)) out.style = DEFAULT_SETTINGS.style;
    out.motion = out.motion !== false;
    out.notify = ["off", "critical", "thresholds"].includes(out.notify) ? out.notify : "off";
    return out;
  }

  // The Address bar style draws no tab-strip gauge, whatever the setting says.
  const gaugeShown = (settings) => settings.gauge && settings.style !== "tank";

  // "charging" | "ac" (plugged in, full or held) | "battery"
  function powerKind(state) {
    if (state.charging) return "charging";
    if (state.on_ac) return "ac";
    return "battery";
  }

  function isDark(state, settings) {
    if (settings.appearance === "dark") return true;
    if (settings.appearance === "light") return false;
    return state.dark !== false; // unknown -> dark
  }

  // 0 while healthy, rising smoothly to 1 at <= 10% on battery. A low
  // battery remains urgent on AC or while charging, because a weak charger,
  // charge limit, or net drain can still leave the user in trouble. Short
  // time remaining and Low Power Mode raise urgency earlier. The time part
  // is a ramp (from 100 minutes left to 30), not steps: an estimate moves up
  // and down by a minute all the time, and a step would flicker with it.
  function urgency(state, rawSettings) {
    if (state.charged) return 0;
    const kind = powerKind(state);
    let u = kind === "battery"
      ? smoothstep((50 - state.percentage) / 40)
      : 0.85 * smoothstep((30 - state.percentage) / 20);
    if (kind === "battery" && typeof state.minutes_remaining === "number") {
      u = Math.max(u, 0.85 * smoothstep((100 - state.minutes_remaining) / 70));
    }
    if (state.low_power && kind === "battery") u = Math.min(1, u + 0.15);
    return u;
  }

  function interpolateStops(stops, p) {
    if (p >= stops[0][0]) return stops[0].slice(1);
    for (let i = 1; i < stops.length; i++) {
      const hi = stops[i - 1], lo = stops[i];
      if (p >= lo[0]) {
        const t = (hi[0] - p) / (hi[0] - lo[0]);
        return hi.slice(1).map((v, k) => v + (lo[k + 1] - v) * t);
      }
    }
    return stops[stops.length - 1].slice(1);
  }

  // The level the colour is picked for. With little time left on battery it is
  // lower than the real one, so 80% with 25 minutes to go looks like the
  // warning it is, not like a full battery. [minutes left, highest level]:
  // half an hour is orange, an hour amber, and from 2.5 hours it has no say.
  // Numbers, bars and the gauge always use the real level.
  const LEVEL_FOR_TIME = [[150, 100], [90, 50], [30, 20], [0, 10]];
  function colourLevel(state) {
    if (powerKind(state) !== "battery" || typeof state.minutes_remaining !== "number") return state.percentage;
    return Math.min(state.percentage, interpolateStops(LEVEL_FOR_TIME, state.minutes_remaining)[0]);
  }

  // The vivid battery colour as [L, C, h].
  function accentLch(state, rawSettings) {
    const settings = normalizeSettings(rawSettings);
    const palette = PALETTES[settings.palette];
    const kind = powerKind(state);
    if (state.charged) return interpolateStops(palette.battery, 100);
    if (kind === "charging" && state.percentage >= CHARGING_BLUE_FROM) return palette.charging.slice();
    // Plugged in but not charging, or charging from low, shows the actual
    // level colour: held 80% is calm, 5% on a charger is still red.
    return interpolateStops(palette.battery, colourLevel(state));
  }

  // Vivid accent as sRGB. On light chrome it is darkened so thin lines and
  // borders stay visible against white.
  function accentRgb(state, rawSettings) {
    const settings = normalizeSettings(rawSettings);
    const [L, C, h] = accentLch(state, settings);
    return isDark(state, settings) ? oklchToRgb(L, C, h) : oklchToRgb(L * 0.78, C * 1.05, h);
  }

  // -------------------------------------------------------------------------
  // Wording (shared by the toolbar tooltip and the popup)
  // -------------------------------------------------------------------------
  function formatMinutes(mins) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
  }

  // { status: "On battery", time: "3h 12m left" | null }
  function describeState(state) {
    let status = "On battery";
    if (state.charged) status = "Fully charged";
    else if (state.charging) status = state.percentage >= 99 ? "Finishing charge" : "Charging";
    else if (state.on_ac) status = "Plugged in, not charging";
    let time = null;
    if (typeof state.minutes_remaining === "number") {
      time = `${formatMinutes(state.minutes_remaining)} ${state.charging ? "until full" : "left"}`;
    }
    return { status, time };
  }

  const CHARGING_BLUE_FROM = 30; // below this, charging still shows the level's colour
  const THEME_STEP = 2; // repaint the theme at most every N percentage points

  // -------------------------------------------------------------------------
  // Gauge
  // -------------------------------------------------------------------------
  // The tab strip is tinted with the battery colour, and a "cover" image
  // paints the neutral strip colour over the part to the right of the charge
  // level, so the tinted part reads as a gauge. Firefox only accepts theme
  // images that ship inside the extension, so there is one small SVG per
  // level and appearance (extension/gauge/, generated by tools/build-gauge.js
  // from gaugeSvg below). The SVGs have no intrinsic size and use percentages,
  // so they follow the window width on their own.
  const GAUGE_MIN_TINT = 0.2; // the filled part must be visible even when healthy
  const GAUGE_GLOW_PX = 26;   // brightening toward the leading edge
  const GAUGE_EDGE_PX = 2;    // the leading edge itself
  const GAUGE_CELLS = 10;     // the meter line is cut into battery cells
  const GAUGE_LINE_PX = 8;    // coloured depletion rail along the top edge
  const GAUGE_GAP = 0.16;     // gap between cells, in percent of the window width (2px at 1250px)
  // Part of every file name. Firefox keeps theme images cached across an
  // extension update, so bump this whenever gaugeSvg changes what it draws.
  const GAUGE_REV = "r9";
  const PULSE_AT = [20, 10];  // flash once when the battery drops through these

  const quantize = (percentage) =>
    Math.max(0, Math.min(100, Math.round(percentage / THEME_STEP) * THEME_STEP));

  function gaugeLevels() {
    const out = [];
    for (let p = 0; p <= 100; p += THEME_STEP) out.push(p);
    return out;
  }

  // One file per level serves dark/light, right-to-left, palette, and
  // charging variants: the fragment after the file name picks the variant
  // (see gaugeStyle below), so the package carries 51 small images instead
  // of hundreds. Fragment letters: l=light, r=rtl, v=colour-blind palette,
  // h=charging.
  function gaugeFile(dark, level, rtl, opts) {
    const o = opts || {};
    let variant = "";
    if (!dark) variant += "l";
    if (rtl) variant += "r";
    if (o.palette === "cvd") variant += "v";
    if (o.charging) variant += "h";
    return `gauge/${GAUGE_REV}-${level}.svg${variant ? "#" + variant : ""}`;
  }

  // The rail is the primary readout, so it carries the state colour itself:
  // discrete bands (healthy/watch/low/critical), blue while charging at a
  // safe level, and the actual level colour while held or charging from low.
  // A white/grey rail read as window decoration in prototype testing.
  // Light-mode colours are darkened (same hue and chroma) until they stand
  // out at least 3:1 against every strip tint they can sit on, every level,
  // palette and intensity (test/gauge-contrast.test.js).
  function railColour(level, dark, palette, charging) {
    if (charging && level >= CHARGING_BLUE_FROM) return dark ? "#4da3ff" : "#0052c1";
    const band = level > 50 ? 0 : level > 20 ? 1 : level > 10 ? 2 : 3;
    const classic = dark
      ? ["#2fd673", "#ffb02e", "#ff7a29", "#ff4545"]
      : ["#007033", "#834900", "#873200", "#9a0009"];
    const cvd = dark
      ? ["#cfc8b8", "#ffb02e", "#ff7a29", "#ff5a36"]
      : ["#675e4e", "#834900", "#873200", "#962d00"];
    return (palette === "cvd" ? cvd : classic)[band];
  }

  const GAUGE_INK = {
    // e: empty strip colour, i: ink, g: glow, d: leading edge (opacities)
    dark: { i: "#fff", g: 0.2, d: 0.6, track: "#ffffff", trackOpacity: 0.3, cap: "#ffffff" },
    light: { i: "#000", g: 0.12, d: 0.4, track: "#000000", trackOpacity: 0.24, cap: "#111111" },
  };
  function gaugeVars(level, dark, palette, charging) {
    const mode = dark ? "dark" : "light";
    const v = GAUGE_INK[mode];
    return `--e:${css(BASES[mode].frame).replace(/ /g, "")};--i:${v.i};--g:${v.g};--d:${v.d}` +
      `;--rail:${railColour(level, dark, palette, charging)};--track:${v.track};--to:${v.trackOpacity};--cap:${v.cap}`;
  }
  function gaugeStyle(level) {
    let style = `<style>#m{${gaugeVars(level, true, "classic", false)};transform-origin:50% 50%}`;
    // Every non-default combination of l/r/v/h gets a target id.
    for (const light of [false, true]) for (const rtl of [false, true])
      for (const cvd of [false, true]) for (const charging of [false, true]) {
        const id = `${light ? "l" : ""}${rtl ? "r" : ""}${cvd ? "v" : ""}${charging ? "h" : ""}`;
        if (!id) continue;
        style += `#${id}:target~#m{${gaugeVars(level, !light, cvd ? "cvd" : "classic", charging)}${rtl ? ";transform:scaleX(-1)" : ""}}`;
      }
    style += `.e{fill:var(--e)}.d{fill:var(--i);fill-opacity:var(--d)}stop{stop-color:var(--i)}` +
      `.track{stroke:var(--track);stroke-opacity:var(--to);stroke-width:${GAUGE_LINE_PX}}` +
      `.rail{stroke:var(--rail);stroke-width:${GAUGE_LINE_PX}}` +
      `.cap{fill:var(--cap)}</style>`;
    return style;
  }
  const GAUGE_VARIANT_IDS = [];
  for (const light of [false, true]) for (const rtl of [false, true])
    for (const cvd of [false, true]) for (const charging of [false, true]) {
      const id = `${light ? "l" : ""}${rtl ? "r" : ""}${cvd ? "v" : ""}${charging ? "h" : ""}`;
      if (id) GAUGE_VARIANT_IDS.push(id);
    }

  function gaugeSvg(level) {
    const targets = GAUGE_VARIANT_IDS.map((id) => `<g id="${id}"/>`).join("");
    let out =
      `<svg xmlns="http://www.w3.org/2000/svg">${gaugeStyle(level)}${targets}<g id="m">` +
      `<linearGradient id="g"><stop offset="0" stop-opacity="0"/><stop offset="1" style="stop-opacity:var(--g)"/></linearGradient>` +
      `<svg x="${level}%" overflow="visible">`;
    if (level > 0) {
      out +=
        `<rect x="-${GAUGE_GLOW_PX}" width="${GAUGE_GLOW_PX}" height="100%" fill="url(#g)"/>` +
        `<rect class="d" x="-${GAUGE_EDGE_PX}" width="${GAUGE_EDGE_PX}" height="100%"/>`;
    }
    out += `<rect class="e" width="100%" height="100%"/></svg>`;
    // Depletion rail: visible full-width track, coloured lit segment cut
    // into ten cells, and a bright endpoint cap that survives crossing tabs.
    const cell = 100 / GAUGE_CELLS;
    const dash = `stroke-dasharray="${cell - GAUGE_GAP} ${GAUGE_GAP}"`;
    const y = GAUGE_LINE_PX / 2;
    out += `<line class="track" y1="${y}" y2="${y}" x2="100%" pathLength="100" ${dash}/>`;
    if (level > 0) {
      out += `<line class="rail" y1="${y}" y2="${y}" x2="${level}%" pathLength="${level}" ${dash}/>`;
    }
    out += `<rect class="cap" x="${level}%" y="0" width="4" height="${GAUGE_LINE_PX}" transform="translate(-2 0)"/>`;
    return out + `</g></svg>\n`;
  }

  // True when a drain from `before` to `after` percent passes a flash point.
  function crossesPulse(before, after) {
    return PULSE_AT.some((t) => before > t && after <= t);
  }

  // Two states with the same key paint the same theme. The level is always
  // part of it, plugged in or not: a held or slowly charging battery shows
  // its level's colour, and charging turns blue at CHARGING_BLUE_FROM, which
  // falls inside a 2% step and so gets a mark of its own. The level the
  // colour is picked for is in it too: it can differ when time is short.
  function themeKey(state, rawSettings) {
    const settings = normalizeSettings(rawSettings);
    const kind = powerKind(state);
    const blue = kind === "charging" && state.percentage >= CHARGING_BLUE_FROM;
    const urgencyBucket = Math.round(urgency(state, settings) * 20);
    return [
      settings.palette, settings.intensity, isDark(state, settings) ? "d" : "l", kind + (blue ? "+" : ""),
      quantize(state.percentage), quantize(colourLevel(state)), gaugeShown(settings) ? "g" : "n", settings.style, urgencyBucket,
    ].join(":");
  }

  // Returns { colors, raw } where `colors` is ready for browser.theme.update
  // and `raw` holds the same values as [r, g, b] (for tests and the icon).
  // `opts.pulse` builds the brighter frame shown for a moment when the
  // battery drops through a flash point.
  function buildTheme(state, rawSettings, opts) {
    const pulse = !!(opts && opts.pulse);
    const settings = normalizeSettings(rawSettings);
    const dark = isDark(state, settings);
    const B = BASES[dark ? "dark" : "light"];
    const kind = powerKind(state);
    const u = urgency(state, settings);
    const k = settings.intensity;
    const accent = accentRgb(state, settings);

    // How much accent each surface takes.
    //   tank:  chrome neutral, the address field is the battery.
    //   alert: almost no tint until urgency is high, then unmistakable.
    //   vivid: strip and active tab carry colour at every level.
    const charging = kind === "charging";
    const tank = settings.style === "tank";
    const alert = settings.style === "alert";
    // Capped so the strip never becomes a mid-tone that no text can sit on.
    let tFrame, tToolbar, tTab, tNtp, tSidebar;
    if (tank) {
      // Address-bar battery: chrome stays neutral until the battery is low.
      // The Theme API cannot draw a proportional fill inside the field, so
      // the field carries the state colour (its tint is below, at
      // fieldSurface), the border has that colour at full strength, and the
      // badge gives the exact number.
      tFrame = Math.min(0.5, 0.3 * Math.pow(u, 1.5) * k);
      tToolbar = clamp01(0.16 * Math.pow(u, 1.5) * k);
      tTab = clamp01(0.1 + 0.8 * Math.pow(u, 1.3));
      tNtp = 0;
      tSidebar = clamp01(0.1 * u * k);
    } else if (alert) {
      const a = smoothstep((u - 0.45) / 0.55);
      tFrame = Math.min(0.5, 0.46 * a * k);
      tToolbar = clamp01(0.24 * a * k);
      tTab = clamp01(0.92 * a);
      tNtp = clamp01(0.08 * a * k);
      tSidebar = clamp01(0.14 * a * k);
    } else {
      // vivid (Gauge)
      tFrame = Math.min(0.5, (charging ? 0.34 : 0.3 + 0.16 * u) * k);
      tToolbar = clamp01((0.05 + 0.16 * Math.pow(u, 1.5)) * k);
      tTab = clamp01(0.55 + 0.25 * k + 0.3 * u);
      tNtp = clamp01((0.05 + 0.1 * u) * k);
      tSidebar = clamp01((0.1 + 0.1 * u) * k);
    }
    const gaugeMinTint = alert ? 0.02 : GAUGE_MIN_TINT;
    const gaugeOn = gaugeShown(settings);
    if (gaugeOn) tFrame = Math.max(tFrame, Math.min(0.5, gaugeMinTint * k));
    if (pulse) {
      tFrame = Math.min(0.75, tFrame + 0.25);
      tToolbar = clamp01(tToolbar + 0.2);
    }
    const tBorder = clamp01(0.3 + 0.7 * u + (charging ? 0.25 : 0));
    // The line under the toolbar carries the colour too (it is all that
    // shows the state when tabs are vertical).
    const tLine = tank ? 1 : alert ? 0.25 + 0.65 * u : 0.7;

    const frame = mix(B.frame, accent, tFrame);
    const frameInactive = mix(frame, B.dim, 0.35);
    const toolbar = mix(B.toolbar, accent, tToolbar);
    // With the gauge on, part of the strip shows the neutral colour instead.
    const stripColours = gaugeOn ? [frame, B.frame] : [frame];
    const tab = readableSurface(separateFrom(mix(toolbar, accent, tTab), stripColours), B.text);
    const tabSelected = tab.bg;
    const popup = B.toolbar;
    const highlight = readableSurface(mix(B.toolbar, accent, 0.3), B.text);
    const sidebar = mix(B.frame, accent, tSidebar);
    const ntp = mix(B.deep, accent, tNtp);
    const ntpCard = mix(dark ? B.frame : B.field, accent, tNtp * 0.6);

    // Inactive-tab text has to be readable on both the focused and the
    // unfocused strip, as Firefox draws it (faded): take the first candidate
    // that clears both, else the one with the best worst-case. Where the
    // strip is a mid-tone, faded text cannot reach 4.5:1 in any colour.
    const stripBackdrops = gaugeOn
      ? [frame, frameInactive, B.frame, mix(B.frame, B.dim, 0.35)]
      : [frame, frameInactive];
    const worstOnStrip = (c) => Math.min(...stripBackdrops.map((b) => contrast(faded(c, b), b)));
    const stripCandidates = [B.muted, B.text, INK_DARK, INK_LIGHT];
    const tabBackgroundText =
      stripCandidates.find((c) => worstOnStrip(c) >= MIN_CONTRAST) ||
      stripCandidates.reduce((best, c) => (worstOnStrip(c) > worstOnStrip(best) ? c : best));

    // Toolbar and tab-strip icons share one colour, and it has to stay
    // visible (3:1, the WCAG figure for graphics) on the toolbar and on both
    // parts of the strip, also at the strongest tint.
    const iconBackdrops = [toolbar, ...stripColours];
    const worstForIcons = (c) => Math.min(...iconBackdrops.map((b) => contrast(c, b)));
    const iconCandidates = [B.icon, B.text, INK_DARK, INK_LIGHT];
    const icons =
      iconCandidates.find((c) => worstForIcons(c) >= MIN_ICON_CONTRAST) ||
      iconCandidates.reduce((best, c) => (worstForIcons(c) > worstForIcons(best) ? c : best));

    // The field's tint grows with urgency, not with the level: the toolbar
    // around it warms as the battery drains, so a tint that shrank with the
    // level would make the field vanish exactly when it matters. Squared, so
    // that it is still growing between 20% and 10%: red is darker than orange,
    // and with an even tint 10% would stand out less than 20%. "Subtle"
    // weakens it less than the rest, because the field is this style's gauge.
    const fieldK = k < 1 ? Math.sqrt(k) : k;
    const fieldSurface = tank
      ? readableSurface(mix(B.field, accent, clamp01((0.30 + 0.42 * u * u) * fieldK)), B.text)
      : { bg: B.field, text: B.text };
    // The address dropdown has the focused field's colour, so in this style the
    // chosen suggestion has to stand out from that, not from a neutral popup.
    // A step toward the text does it; where the field is already so close to
    // the text that the step is not readable, go the other way.
    let suggestion = highlight;
    if (tank) {
      const { bg, text } = fieldSurface;
      const away = relativeLuminance(text) > relativeLuminance(bg) ? [0, 0, 0] : [255, 255, 255];
      const options = [0.18, 0.26].flatMap((t) => [text, away].map((to) => readableSurface(mix(bg, to, t), text)));
      suggestion = options.find((o) => contrast(o.bg, bg) >= MIN_TAB_SEPARATION) || options[0];
    }
    const raw = {
      frame,
      frame_inactive: frameInactive,
      tab_selected: tabSelected,
      tab_text: tab.text,
      tab_background_text: tabBackgroundText,
      tab_line: accent,
      icons,
      icons_attention: accent,
      toolbar,
      toolbar_text: textOn(toolbar, B.text),
      toolbar_field: fieldSurface.bg,
      toolbar_field_text: fieldSurface.text,
      toolbar_field_border: tank ? accent : mix(B.line, accent, tBorder),
      toolbar_field_focus: fieldSurface.bg,
      toolbar_field_text_focus: fieldSurface.text,
      toolbar_field_border_focus: accent,
      toolbar_top_separator: B.line,
      toolbar_bottom_separator: mix(B.line, accent, tLine),
      toolbar_vertical_separator: B.line,
      popup,
      popup_border: B.line,
      popup_text: B.text,
      popup_highlight: suggestion.bg,
      popup_highlight_text: suggestion.text,
      sidebar,
      sidebar_text: textOn(sidebar, B.text),
      sidebar_border: mix(B.line, accent, tLine * 0.6),
      ntp_background: ntp,
      ntp_card_background: ntpCard,
      ntp_text: textOn(ntp, B.text),
    };

    const colors = {};
    for (const key of Object.keys(raw)) colors[key] = css(raw[key]);

    // "system" when following the OS: the colours above are the ones for the
    // current OS appearance either way, and it lets the background page
    // watch the OS setting through prefers-color-scheme (see background.js).
    const theme = {
      colors,
      properties: { color_scheme: settings.appearance === "auto" ? "system" : dark ? "dark" : "light" },
    };
    let gauge = null;
    if (gaugeOn) {
      // Asked of the exact percentage: 29% is drawn with the 30% image, whose
      // rail is blue for "charging", while the strip is still amber.
      gauge = { level: quantize(state.percentage), empty: B.frame };
      theme.images = { additional_backgrounds: [gaugeFile(dark, gauge.level, !!(opts && opts.rtl), { palette: settings.palette, charging: charging && state.percentage >= CHARGING_BLUE_FROM })] };
      // Keep the image on the top toolbars. Otherwise Firefox 157+ stretches
      // it over the whole window, where it shows through the vertical-tabs
      // sidebar as a stripe. Older versions ignore the property.
      theme.properties.backgrounds_area = "top_toolbars";
      theme.properties.additional_backgrounds_alignment = ["left top"];
      theme.properties.additional_backgrounds_tiling = ["no-repeat"];
    }

    // The extension's own popup: neutral surfaces, whatever the style and tint
    // strength. It must not borrow the tinted address field or the tab text
    // colour, which are chosen for other backgrounds.
    const panel = { bg: B.toolbar, text: B.text, muted: B.muted, line: B.line, field: B.field };

    return { theme, raw, dark, accent, gauge, panel };
  }

  // ---------------------------------------------------------------------------
  // Full-screen notifications (optional permission)
  // ---------------------------------------------------------------------------
  // One step of the notification state machine, as a pure function so it can
  // be tested. `notified` remembers when each band last fired ({ low,
  // critical, snoozeUntil } as timestamps, and the level at the last one). Returns the band to notify about
  // now ("low" | "critical" | null) and the record to keep.
  //
  //   critical  10% or less, or 30 minutes or less left. Repeats every 15
  //             minutes while it lasts, unless a click snoozed it (30 min).
  //   low       "20% + 10%" mode only: 20% or less, or 60 minutes or less.
  //             Once per discharge.
  // A band is only re-armed once the battery is clearly out of it (above 15% /
  // 25% and more than 45 / 75 minutes left), so a reading that wobbles on a
  // boundary, or a high level with little time left, does not fire again on
  // every message. Without an estimate (the Linux helper sends none for its
  // first half minute) only a level that has risen since the warning counts as
  // clear: the battery was charged while the computer slept. Plugging in clears
  // everything, snooze included.
  const NOTIFY_REPEAT_MS = 15 * 60 * 1000;
  const NOTIFY_SNOOZE_MS = 30 * 60 * 1000;

  function notifyStep({ mode, state, notified, now }) {
    const rec = { ...(notified || {}) };
    if (state.on_ac || state.charging || state.charged) return { band: null, notified: {} };
    if (mode !== "critical" && mode !== "thresholds") return { band: null, notified: rec };
    const mins = Number.isInteger(state.minutes_remaining) ? state.minutes_remaining : null;
    const risen = typeof rec.level !== "number" || state.percentage > rec.level + 5;
    const clearOf = (pct, minutes) => state.percentage > pct && (mins === null ? risen : mins > minutes);
    if (clearOf(25, 75)) delete rec.low;
    if (clearOf(15, 45)) delete rec.critical;
    const criticalDue = state.percentage <= 10 || (mins !== null && mins <= 30);
    const lowDue = mode === "thresholds" && (state.percentage <= 20 || (mins !== null && mins <= 60));
    const has = (k) => typeof rec[k] === "number";
    const snoozed = has("snoozeUntil") && now < rec.snoozeUntil;
    let band = null;
    if (criticalDue) {
      if (!snoozed && (!has("critical") || now - rec.critical >= NOTIFY_REPEAT_MS)) band = "critical";
    } else if (lowDue && !has("low")) band = "low";
    if (band) {
      rec[band] = now;
      rec.level = state.percentage;
      if (band === "critical" && !has("low")) rec.low = now; // no "low" after a critical
    }
    return { band, notified: rec };
  }

  function snoozeNotified(notified, now) {
    return { ...(notified || {}), snoozeUntil: now + NOTIFY_SNOOZE_MS };
  }

  // ---------------------------------------------------------------------------
  // Helper messages (protocol v1)
  // ---------------------------------------------------------------------------
  // Turns a message from the helper into a fixed shape, so nothing else in the
  // extension sees odd types, extra fields or contradictions. Returns
  //   { view: { kind: "battery", state } }  a reading
  //   { view: { kind: "no-battery" } }      the OS says there is no battery
  //   { view: { kind: "old-helper" } }      no usable protocol version
  //   null                                  not a valid message: ignore it and
  //                                         keep the last good reading
  // Later protocol versions may only add fields, so any v >= 1 is read as v1.
  const MIN_HELPER_VERSION = 1;
  const MAX_MINUTES = 7 * 24 * 60;
  const isBool = (x) => typeof x === "boolean";
  const optBool = (x) => (x === undefined ? false : isBool(x) ? x : undefined);

  function normalizeMessage(msg) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return null;
    // The helper from before the protocol had a version sent
    // {"percentage": n, "is_charging": b}; anything else without a usable "v"
    // is not a helper message at all.
    if (msg.v === undefined && typeof msg.is_charging === "boolean") return { view: { kind: "old-helper" } };
    if (!Number.isInteger(msg.v)) return null;
    if (msg.v < MIN_HELPER_VERSION) return { view: { kind: "old-helper" } };
    if (!isBool(msg.has_battery)) return null;
    if (!msg.has_battery) return { view: { kind: "no-battery" } };

    const { percentage } = msg;
    if (!Number.isInteger(percentage) || percentage < 0 || percentage > 100) return null;
    if (!isBool(msg.on_ac)) return null;
    const charging = optBool(msg.charging);
    const charged = optBool(msg.charged);
    const low_power = optBool(msg.low_power);
    if (charging === undefined || charged === undefined || low_power === undefined) return null;
    if (msg.dark !== undefined && msg.dark !== null && !isBool(msg.dark)) return null;

    const m = msg.minutes_remaining;
    const minutes_remaining = Number.isInteger(m) && m >= 0 && m <= MAX_MINUTES ? m : null; // an estimate is optional
    const hb = Number.isInteger(msg.hb) && msg.hb >= 1 && msg.hb <= 3600 ? msg.hb : null;

    const state = {
      v: msg.v,
      has_battery: true,
      percentage,
      // Charging means power is coming in, whatever on_ac says.
      on_ac: msg.on_ac || charging,
      charging,
      // Charged only on mains, and never at the same time as charging.
      charged: charged && !charging && (msg.on_ac || charging),
      minutes_remaining,
      low_power,
      dark: isBool(msg.dark) ? msg.dark : null,
    };
    if (hb !== null) state.hb = hb;
    return { view: { kind: "battery", state } };
  }

  return {
    normalizeMessage,
    notifyStep,
    snoozeNotified,
    NOTIFY_REPEAT_MS,
    NOTIFY_SNOOZE_MS,
    DEFAULT_SETTINGS,
    PALETTES,
    MIN_CONTRAST,
    MIN_ICON_CONTRAST,
    MIN_TAB_SEPARATION,
    normalizeSettings,
    powerKind,
    isDark,
    urgency,
    accentLch,
    accentRgb,
    describeState,
    gaugeLevels,
    gaugeFile,
    gaugeSvg,
    crossesPulse,
    themeKey,
    buildTheme,
    contrast,
    faded,
    mix,
    rgbToOklab,
    oklchToRgb,
    css,
  };
});

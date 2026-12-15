// End-to-end tests for the Zen companion mod (zen-mod/). Run against Zen:
//   FIREFOX_BIN=/Applications/Zen.app/Contents/MacOS/zen node --test test/e2e/zen-mod.e2e.js
// Skipped for any other browser. The mod is installed into the throwaway
// profile the way Zen's own mod manager lays it out (zen-themes.json plus
// chrome/zen-themes/<id>/), and Zen is asked to rebuild its mod stylesheet,
// so these tests exercise Zen's real loader, not an injected <style>.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { launch, findFirefox, isZen, sleep, ROOT } = require("./harness.js");
const C = require("../../extension/theme-colors.js");

const skip = !findFirefox() ? "no Firefox found (set FIREFOX_BIN)" : !isZen() ? "not Zen (set FIREFOX_BIN to Zen)" : false;
const MOD_ID = "battery-theme-e2e";
const LWT_ON = { "zen.theme.disable-lightweight": false };

// prefs: the mod's own settings, written before Zen applies the mod.
async function installMod(b, prefs = {}) {
  const css = fs.readFileSync(path.join(ROOT, "zen-mod", "chrome.css"), "utf8");
  const preferences = fs.readFileSync(path.join(ROOT, "zen-mod", "preferences.json"), "utf8");
  for (const [k, v] of Object.entries(prefs)) await b.setPref(k, v);
  const r = await b.chrome(`
    const [id, css, preferences, done] = arguments;
    (async () => {
      const dir = PathUtils.join(PathUtils.profileDir, "chrome", "zen-themes", id);
      await IOUtils.makeDirectory(dir, { createAncestors: true });
      await IOUtils.writeUTF8(PathUtils.join(dir, "chrome.css"), css);
      await IOUtils.writeUTF8(PathUtils.join(dir, "preferences.json"), preferences);
      await IOUtils.writeJSON(PathUtils.join(PathUtils.profileDir, "zen-themes.json"), {
        [id]: { id, name: "Battery Theme", description: "e2e", author: "e2e", enabled: true, preferences: true },
      });
      // Zen rebuilds its mod stylesheet whenever this (boolean) pref changes.
      const obs = "zen.mods.updated-value-observer";
      Services.prefs.setBoolPref(obs, !Services.prefs.getBoolPref(obs, false));
    })().then(() => done("ok"), (e) => done("ERR " + e));`, [MOD_ID, css, preferences], { async: true });
  if (r !== "ok") throw new Error(`installing the mod failed: ${r}`);
  await sleep(1500);
}

// What Zen actually painted where the mod draws.
function painted(b) {
  return b.chrome(`
    const cs = (s) => getComputedStyle(document.querySelector(s));
    const bg = cs("#zen-browser-background"), tb = cs("#navigator-toolbox");
    return {
      lwtheme: document.documentElement.hasAttribute("lwtheme"),
      accent: getComputedStyle(document.documentElement).getPropertyValue("--lwt-accent-color").trim(),
      frame: bg.backgroundColor,
      gradient: getComputedStyle(document.querySelector("#zen-browser-background"), "::after").opacity,
      toolboxColor: tb.backgroundColor,
      gaugeImage: tb.backgroundImage,
      gaugeSize: tb.backgroundSize,
    };`);
}

async function withZen(opts, fn) {
  const b = await launch({ install: false, ...opts });
  try {
    await fn(b);
  } finally {
    await b.close();
  }
}

test("the mod paints the frame and a gauge strip from the add-on's theme", { skip }, async () => {
  await withZen({ prefs: LWT_ON }, async (b) => {
    const state = b.setState({ percentage: 15 });
    await b.install();
    await installMod(b);
    const want = C.buildTheme({ dark: true, ...state }, {});
    await b.waitForTheme((t) => t.frame === C.css(want.raw.frame), "frame colour for 15%", 15000);
    const p = await painted(b);
    assert.strictEqual(p.frame, C.css(want.raw.frame), "window frame painted in the battery colour");
    assert.strictEqual(p.gradient, "0", "Zen's own gradient is hidden under it");
    assert.match(p.gaugeImage, /gauge\/r\d+-16\.svg/, "gauge image for 15% on the sidebar");
    assert.strictEqual(p.gaugeSize, "100% 8px", "gauge drawn as a strip");
  });
});

test("the mod follows the level: charging and full", { skip }, async () => {
  await withZen({ prefs: LWT_ON }, async (b) => {
    b.setState({ percentage: 82 });
    await b.install();
    await installMod(b);
    for (const st of [{ percentage: 46, on_ac: true, charging: true }, { percentage: 82 }]) {
      const state = b.setState(st);
      const want = C.buildTheme({ dark: true, ...state }, {});
      await b.waitForTheme((t) => t.frame === C.css(want.raw.frame), `frame for ${JSON.stringify(st)}`, 15000);
      const p = await painted(b);
      assert.strictEqual(p.frame, C.css(want.raw.frame));
      assert.match(p.gaugeImage, new RegExp(`gauge/r\\d+-${want.gauge.level}\\.svg`));
    }
  });
});

test("mod settings: whole-sidebar gauge, gauge off, Zen's own frame", { skip }, async () => {
  await withZen({ prefs: LWT_ON }, async (b) => {
    b.setState({ percentage: 40 });
    await b.install();
    await installMod(b, { "battery-theme.zen.gauge": "sidebar" });
    await b.waitForTheme((t) => t.lwtheme, "theme", 15000);
    assert.strictEqual((await painted(b)).gaugeSize, "100% 100%", "whole-sidebar gauge");

    await installMod(b, { "battery-theme.zen.gauge": "off", "battery-theme.zen.keep-zen-frame": true });
    const p = await painted(b);
    assert.strictEqual(p.gaugeImage, "none", "gauge off");
    assert.notStrictEqual(p.frame, p.accent, "frame left to Zen");
    assert.notStrictEqual(p.gradient, "0", "Zen's gradient back");
  });
});

test("stock Zen (extension themes blocked): the mod draws nothing", { skip }, async () => {
  await withZen({}, async (b) => {
    b.setState({ percentage: 15 });
    await b.install();
    await installMod(b);
    await sleep(2000);
    const p = await painted(b);
    assert.strictEqual(p.lwtheme, false, "Zen keeps extension themes off");
    assert.strictEqual(p.frame, "rgba(0, 0, 0, 0)", "frame untouched");
    assert.strictEqual(p.gaugeImage, "none", "no gauge");
  });
});

test("compact mode: the floating sidebar gets the battery colour", { skip }, async (t) => {
  await withZen({ prefs: { ...LWT_ON, "zen.view.compact.enable-at-startup": true } }, async (b) => {
    const state = b.setState({ percentage: 15 });
    await b.install();
    await installMod(b);
    await b.chrome(`try { gZenCompactModeManager.preference = true; } catch (e) {}`);
    const want = C.buildTheme({ dark: true, ...state }, {});
    await b.waitForTheme((t) => t.frame === C.css(want.raw.frame), "frame for 15%", 15000);
    await sleep(800);
    const compact = await b.chrome(`return document.documentElement.getAttribute("zen-compact-mode");`);
    if (compact !== "true") return t.skip("compact mode did not switch on");
    assert.strictEqual((await painted(b)).toolboxColor, C.css(want.raw.frame));
  });
});

// Pictures for the readme and the store (written only when asked).
test("screenshots (BATTERY_E2E_ZEN_SHOTS=<dir>)", { skip: skip || (!process.env.BATTERY_E2E_ZEN_SHOTS && "set BATTERY_E2E_ZEN_SHOTS") }, async () => {
  const out = process.env.BATTERY_E2E_ZEN_SHOTS;
  fs.mkdirSync(out, { recursive: true });
  const shots = {
    normal: [{ percentage: 82 }, {}],
    low: [{ percentage: 15 }, {}],
    charging: [{ percentage: 46, on_ac: true, charging: true }, {}],
    sidebar: [{ percentage: 34 }, { "battery-theme.zen.gauge": "sidebar" }],
    light: [{ percentage: 20, dark: false }, {}],
  };
  for (const [name, [st, prefs]] of Object.entries(shots)) {
    const lwt = { ...LWT_ON, "ui.systemUsesDarkTheme": st.dark === false ? 0 : 1 };
    await withZen({ prefs: lwt, width: 1280, height: 800 }, async (b) => {
      b.setState(st);
      await b.install();
      await installMod(b, prefs);
      await b.chrome(`
        const p = Services.scriptSecurityManager.getSystemPrincipal();
        for (const t of ["Wikipedia", "MDN Web Docs", "Inbox (3)", "Weather"])
          gBrowser.addTab("data:text/html,<title>" + t + "</title>", { triggeringPrincipal: p });`);
      await b.waitForTheme((t) => t.lwtheme, "theme", 15000);
      await b.chrome(`document.documentElement.removeAttribute("remotecontrol");`);
      await sleep(2500);
      await b.screenshot(path.join(out, `zen-${name}.png`), 1);
    });
  }
});

#!/usr/bin/env node
// Release check: an existing install of an older release updates in place to
// this checkout in a real Firefox, and keeps the user's settings. Not part of
// CI, because it needs the older release's files (CI checks out one commit):
//
//   git archive 5f6bfe0 extension | tar -x -C /tmp/abb-1.9.0     # 1.9.0
//   FIREFOX_BIN=... node tools/check-update-path.js /tmp/abb-1.9.0/extension
//
// Checks:
//  1. A 1.9.0 user who chose Quiet, colour-blind palette, strong intensity,
//     dark appearance and no badge keeps all of it after the update; Quiet
//     (retired) is shown as Alert only, and the theme on screen is the 2.0
//     Alert-only theme for that reading.
//  2. A 1.9.0 user who never changed a setting gets Gauge (the old default),
//     not the fresh-install Address bar seed.
//  3. An older extension accepts messages from a 2.0 helper (extra "hb"
//     field, the same reading re-sent on every heartbeat) without repainting.
"use strict";
const assert = require("node:assert");
const path = require("node:path");
const { launch, sleep } = require("../test/e2e/harness.js");
const C = require("../extension/theme-colors.js");

const OLD = process.argv[2];
if (!OLD) throw new Error("usage: node tools/check-update-path.js <older-release-extension-dir>");
const oldVersion = require(path.resolve(OLD, "manifest.json")).version;
const newVersion = require("../extension/manifest.json").version;
const rgb = (c) => C.css(c);
const getSettings = (b) => b.inExtensionPage(`const done = arguments[0]; browser.storage.local.get("settings").then(done);`).then((r) => r.settings);
const versionNow = (b) => b.chrome(`
  const done = arguments[0];
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  AddonManager.getAddonByID("battery-theme@willy.dev").then((a) => done(a.version));`, [], { async: true });
async function update(b) {
  await b.client.send("WebDriver:Navigate", { url: "about:blank" });
  await b.install();
  await sleep(3000);
}

async function check(name, fn) {
  try {
    await fn();
    console.log(`ok - ${name}`);
    return true;
  } catch (err) {
    console.log(`not ok - ${name}\n  ${err.message}`);
    return false;
  }
}

(async () => {
  console.log(`update path: ${oldVersion} -> ${newVersion}`);
  const results = [];

  results.push(await check(`${oldVersion} user with changed settings keeps them`, async () => {
    const b = await launch({ install: false, prefs: { "ui.systemUsesDarkTheme": 1 } });
    try {
      const s = b.setState({ percentage: 34 });
      await b.install(path.resolve(OLD));
      assert.strictEqual(await versionNow(b), oldVersion);
      const chosen = { style: "subtle", palette: "cvd", intensity: 1.5, appearance: "dark", badge: false, gauge: true, motion: true, enabled: true };
      await b.setSettings(chosen);
      await sleep(1500);
      assert.ok((await b.theme()).lwtheme, `${oldVersion} paints a theme`);
      await update(b);
      assert.strictEqual(await versionNow(b), newVersion, "updated in place");
      const kept = await getSettings(b);
      for (const k of ["palette", "intensity", "appearance", "badge", "enabled"]) assert.strictEqual(kept[k], chosen[k], `${k} kept`);
      const effective = C.normalizeSettings(kept);
      assert.strictEqual(effective.style, "alert", "retired Quiet is read as Alert only");
      const want = rgb(C.buildTheme({ dark: true, ...s }, kept).raw.frame);
      await b.waitForTheme((t) => t.frame === want, "the 2.0 Alert-only theme for 34%", 10000);
      await b.openPopup();
      assert.strictEqual(await b.inPage(`return document.querySelector("input[name=style]:checked").value;`), "alert", "the popup shows Alert only");
    } finally {
      await b.close();
    }
  }));

  results.push(await check(`${oldVersion} user who never changed a setting gets Gauge, not the fresh-install seed`, async () => {
    const b = await launch({ install: false, prefs: { "ui.systemUsesDarkTheme": 1 } });
    try {
      const s = b.setState({ percentage: 60 });
      await b.install(path.resolve(OLD));
      await sleep(1500);
      assert.strictEqual(await getSettings(b), undefined, `${oldVersion} stored no settings`);
      await update(b);
      assert.strictEqual(await getSettings(b), undefined, "nothing seeded by the update");
      const want = rgb(C.buildTheme({ dark: true, ...s }, { style: "vivid" }).raw.frame);
      await b.waitForTheme((t) => t.frame === want && t.gauge, "Gauge for 60%", 10000);
    } finally {
      await b.close();
    }
  }));

  results.push(await check(`${oldVersion} extension with a ${newVersion} helper (hb field, heartbeat re-sends)`, async () => {
    const b = await launch({ install: false, prefs: { "ui.systemUsesDarkTheme": 1 } });
    try {
      const s = b.setState({ percentage: 70, hb: 60 });
      await b.install(path.resolve(OLD));
      const want = rgb(C.buildTheme({ dark: true, ...s }, { style: "vivid" }).raw.frame);
      await b.waitForTheme((t) => t.frame === want, "themed from a message with hb", 10000);
      await b.startRepaintCounter();
      // Re-send the identical reading a few times, as a heartbeat does (the
      // fake helper sends whenever the file content changes, so flip a key
      // order to make the bytes differ while the reading stays the same).
      for (let i = 0; i < 4; i++) {
        b.setRawState(JSON.stringify(i % 2 ? { hb: 60, ...s } : { ...s, hb: 60 }));
        await sleep(400);
      }
      await sleep(800);
      assert.strictEqual(await b.repaints(), 0, "an unchanged reading costs no repaint");
      assert.strictEqual((await b.theme()).frame, want);
    } finally {
      await b.close();
    }
  }));

  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

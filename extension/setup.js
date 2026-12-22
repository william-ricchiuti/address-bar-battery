// Address Bar Battery — setup page. Opened once after installation when the helper
// is missing (and from the popup). Follows the view published by the
// background page, so it flips to "Connected" by itself once the helper runs.
"use strict";

const Help = globalThis.BatteryHelp;
const $ = (id) => document.getElementById(id);
let view = null;
let tintOn = true; // false after "Keep my current theme"
let checking = null;

function draw() {
  const connected = view && (view.kind === "battery" || view.kind === "no-battery");
  $("todo").hidden = connected;
  $("done").hidden = !connected;
  $("title").textContent = connected ? "You're all set" : "One more step";
  $("why").hidden = connected;
  $("demo").hidden = connected;
  $("consent").hidden = connected;
  if (!connected) return;
  $("doneText").textContent =
    view.kind === "battery"
      ? `The helper is running and reports ${view.state.percentage}%. ` + (tintOn
        ? "Firefox will now follow your battery."
        : "Your theme is unchanged. To turn the battery colours on, tick \u201cTint Firefox with the battery colour\u201d in the battery button.")
      : "The helper is running, but this computer doesn't report a battery, so Address Bar Battery will leave your Firefox theme alone.";
}

async function readView() {
  view = (await browser.storage.session.get("view")).view || null;
  const { settings } = await browser.storage.local.get("settings");
  tintOn = !settings || settings.enabled !== false;
  draw();
}

$("why").textContent = Help.why;
$("source").href = Help.repoUrl;
browser.runtime.getPlatformInfo().then((info) => {
  const help = Help.forPlatform(info.os);
  $("how").textContent = help.how;
  $("command").textContent = help.command;
  $("uninstall").textContent = help.uninstall;
  $("does").textContent = help.does;
  $("files").replaceChildren(...help.files.map((f) => Object.assign(document.createElement("li"), { textContent: f })));
});

// The demo: four states drawn with the same colour model the extension uses,
// in this page's light or dark scheme.
const Colors = globalThis.BatteryColors;
function drawDemo() {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const states = [
    ["82%, on battery", { percentage: 82, on_ac: false }],
    ["35%, on battery", { percentage: 35, on_ac: false }],
    ["12%, on battery", { percentage: 12, on_ac: false }],
    ["60%, charging", { percentage: 60, on_ac: true, charging: true }],
  ];
  $("demoBars").replaceChildren(...states.map(([label, st]) => {
    const t = Colors.buildTheme({ ...st, dark }, { style: "tank" });
    const c = (k) => Colors.css(t.raw[k]);
    const bar = document.createElement("div");
    bar.className = "bar";
    bar.style.background = c("toolbar");
    bar.style.color = c("toolbar_text");
    const name = Object.assign(document.createElement("span"), { className: "label", textContent: label });
    const field = Object.assign(document.createElement("span"), { className: "field", textContent: "Search or enter address" });
    field.style.background = c("toolbar_field");
    field.style.color = c("toolbar_field_text");
    field.style.borderColor = c("toolbar_field_border");
    const badge = Object.assign(document.createElement("span"), { className: "badge", textContent: String(st.percentage) });
    badge.style.color = Colors.css(Colors.accentRgb({ ...st, dark: true }, { style: "tank", appearance: "dark" }));
    bar.append(name, field, badge);
    return bar;
  }));
}
drawDemo();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", drawDemo);

// Consent: the user can say no to the theme takeover before anything runs.
$("keepTheme").addEventListener("click", async () => {
  const { settings } = await browser.storage.local.get("settings");
  await browser.storage.local.set({ settings: { ...(settings || {}), enabled: false } });
  $("keepResult").textContent = "Done: your theme stays. Turn the tint on from the toolbar button when you like.";
});

$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("command").textContent);
    $("copy").textContent = "Copied";
  } catch (e) {
    $("copy").textContent = "Select and copy";
  }
  setTimeout(() => ($("copy").textContent = "Copy"), 2000);
});

$("check").addEventListener("click", () => {
  $("result").textContent = "Checking…";
  browser.runtime.sendMessage({ type: "retry" }).catch(() => {});
  clearTimeout(checking);
  // A missing helper produces no change to react to, so look again shortly.
  checking = setTimeout(async () => {
    await readView();
    if (!$("todo").hidden) {
      $("result").textContent =
        view && view.kind === "old-helper"
          ? "Found an old helper. Run the command again to update it."
          : "Not connected yet. Run the command above, then check again.";
    }
  }, 2500);
});

browser.storage.onChanged.addListener((changes, area) => {
  if ((area === "session" && changes.view) || (area === "local" && changes.settings)) readView();
});

readView();
browser.runtime.sendMessage({ type: "wake" }).catch(() => {});

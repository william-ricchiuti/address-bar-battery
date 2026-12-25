// Address Bar Battery — setup page. Opened once after installation when the helper
// is missing (and from the popup). Follows the view published by the
// background page, so it flips to "Connected" by itself once the helper runs.
"use strict";

const Help = globalThis.BatteryHelp;
const $ = (id) => document.getElementById(id);
let view = null;
let tintOn = true; // false after "Keep my current theme"
let checking = null;
let failedChecks = 0; // "Check again" presses that found nothing
let wasConnected = null; // null until the first look

const isConnected = () => !!view && (view.kind === "battery" || view.kind === "no-battery");

function draw() {
  const connected = isConnected();
  const old = !!view && view.kind === "old-helper";
  $("todo").hidden = connected;
  $("done").hidden = !connected;
  $("title").textContent = connected ? "You're all set" : old ? "Update the helper" : "One more step";
  $("why").textContent = old
    ? "The helper on this computer is too old for this version of Address Bar Battery. Install the new one as below; it replaces the old one."
    : Help.why;
  $("why").hidden = connected;
  $("demo").hidden = connected;
  $("consent").hidden = connected;
  if (connected) {
    $("doneText").textContent =
      view.kind === "battery"
        ? `The helper is running and reports ${view.state.percentage}%. ` + (tintOn
          ? "Firefox will now follow your battery."
          : "Your theme is unchanged. To turn the battery colours on, tick \u201cTint Firefox with the battery colour\u201d in the battery button.")
        : "The helper is running, but this computer doesn't report a battery, so Address Bar Battery will leave your Firefox theme alone.";
    // It happened while the page was open: the button that had the focus is
    // gone, so move on to the news, which also has it read out.
    if (wasConnected === false && $("doneTitle").focus) $("doneTitle").focus();
  }
  wasConnected = connected;
  keepLooking();
}

async function readView() {
  view = (await browser.storage.session.get("view")).view || null;
  const { settings } = await browser.storage.local.get("settings");
  tintOn = !settings || settings.enabled !== false;
  if (tintOn) $("keepResult").textContent = ""; // turned back on: "your theme stays" is no longer true
  draw();
}

// While this page is in view and there is no helper yet, look for one every
// few seconds: the background page alone slows down to once in five minutes.
// "quiet" keeps these looks out of its count of failures.
const LOOK_MS = 3000;
let looking = null;
let lastLook = 0;
const inView = () => !document.visibilityState || document.visibilityState === "visible";
function look() {
  lastLook = Date.now();
  browser.runtime.sendMessage({ type: "retry", quiet: true }).catch(() => {});
}
function keepLooking() {
  if (isConnected() || !inView()) {
    clearTimeout(looking);
    looking = null;
  } else if (looking === null) {
    looking = setTimeout(() => {
      looking = null;
      if (!isConnected() && inView()) look();
      keepLooking();
    }, LOOK_MS);
  }
}
// Back from the terminal: look at once. (Both events can come together.)
function cameBack() {
  if (!isConnected() && inView() && Date.now() - lastLook > 1000) look();
  keepLooking();
}
if (document.addEventListener) document.addEventListener("visibilitychange", cameBack);
if (globalThis.addEventListener) globalThis.addEventListener("focus", cameBack);

const listItems = (lines) => lines.map((l) => Object.assign(document.createElement("li"), { textContent: l }));
$("source").href = Help.repoUrl;
browser.runtime.getPlatformInfo().then((info) => {
  const help = Help.forPlatform(info.os);
  $("how").textContent = help.how;
  $("command").textContent = help.command;
  $("copy").hidden = help.copy === false;
  $("download").hidden = !help.zip;
  if (help.zip) $("zip").href = help.zip;
  $("after").hidden = !help.after;
  $("after").textContent = help.after || "";
  $("uninstall").textContent = help.uninstall;
  $("update").textContent = help.update;
  $("does").textContent = help.does;
  $("files").replaceChildren(...listItems(help.files));
  $("tips").replaceChildren(...listItems(help.tips));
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
    $("result").textContent = "";
    if (isConnected()) return;
    failedChecks += 1;
    const stuck = failedChecks >= 2;
    $("tips").hidden = !stuck;
    $("result").textContent =
      view && view.kind === "old-helper"
        ? "Found an old helper. Run the installer above to update it."
        : stuck
          ? "Not connected yet. If you have run the installer, try this:"
          : "Not connected yet. Run the installer above, then check again.";
  }, 2500);
});

browser.storage.onChanged.addListener((changes, area) => {
  if ((area === "session" && changes.view) || (area === "local" && changes.settings)) readView();
});

readView();
browser.runtime.sendMessage({ type: "wake" }).catch(() => {});

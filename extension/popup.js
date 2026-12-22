// Address Bar Battery — popup.
//
// Reads the current view from storage.session (published by the background
// page) and the settings from storage.local, and follows both live. Changing
// a control writes storage.local.settings; the background re-themes on that.
"use strict";

const Colors = globalThis.BatteryColors;
const $ = (id) => document.getElementById(id);
const form = $("settings");

let settings = Colors.normalizeSettings(null);
let view = null; // { kind: "battery", state } | { kind: "no-battery" } | { kind: "no-host" } | null

const Help = globalThis.BatteryHelp;
let platform = "default";
let retryFailed = false; // the last "Try again" did not find the helper
let retryTimer = null;
let notifyRefused = false; // the user just said no to the notifications permission
let notifyGranted = null; // whether we have that permission; null until we know
let asking = false; // Firefox's permission question is open
let pausedBy = null; // "theme" when the extension paused itself for another theme

// Paint the popup with the model's neutral surfaces and the state colour.
function applyColors(state) {
  const root = document.documentElement.style;
  if (!state) {
    for (const name of ["--bg", "--text", "--muted", "--line", "--field", "--accent", "--on-accent"]) {
      root.removeProperty(name);
    }
    root.removeProperty("color-scheme");
    return;
  }
  const built = Colors.buildTheme(state, settings);
  for (const [name, colour] of Object.entries(built.panel)) root.setProperty(`--${name}`, Colors.css(colour));
  root.setProperty("--accent", Colors.css(built.accent));
  const dark = [12, 12, 16], light = [255, 255, 255];
  const onAccent = Colors.contrast(dark, built.accent) >= Colors.contrast(light, built.accent) ? dark : light;
  root.setProperty("--on-accent", Colors.css(onAccent));
  root.setProperty("color-scheme", built.dark ? "dark" : "light");
}

function showNotice(title, body, { command = null, retry = false, link = false } = {}) {
  $("battery").hidden = true;
  $("notice").hidden = false;
  $("noticeTitle").textContent = title;
  $("noticeBody").textContent = body;
  $("noticeCommand").hidden = !command;
  $("noticeCommand").textContent = command || "";
  $("retry").hidden = !retry;
  $("noticeLink").hidden = !link;
  $("noticeLink").href = browser.runtime.getURL("setup.html");
}

function draw() {
  // Controls always reflect the stored settings.
  form.elements.palette.value = settings.palette;
  form.elements.appearance.value = settings.appearance;
  form.elements.intensity.value = String(Math.max(0.5, Math.min(1.5, settings.intensity)));
  form.elements.badge.checked = settings.badge;
  form.elements.enabled.checked = settings.enabled;
  form.elements.gauge.checked = settings.gauge;
  $("gaugeRow").hidden = settings.style === "tank";
  form.elements.style.value = settings.style;
  form.elements.motion.checked = settings.motion;
  // A choice without the permission does nothing, so show what really happens.
  // (It is left behind when the question closed the popup and the answer was no.)
  form.elements.notify.value = notifyGranted === false && !asking ? "off" : settings.notify;

  if (view && view.kind === "battery") {
    const { state } = view;
    const { status, time } = Colors.describeState(state);
    applyColors(state);
    $("notice").hidden = true;
    $("battery").hidden = false;
    $("percent").textContent = String(state.percentage);
    $("status").textContent = status;
    $("time").textContent = time || "";
    $("fill").style.width = `${Math.max(2, state.percentage)}%`;
    $("lowPower").hidden = !state.low_power;
    $("paused").hidden = settings.enabled;
    $("pausedForTheme").hidden = settings.enabled || pausedBy !== "theme";
    return;
  }

  applyColors(null);
  if (view && view.kind === "no-battery") {
    showNotice(
      "No battery found",
      "This computer doesn't report a battery, so Address Bar Battery leaves your Firefox theme alone."
    );
  } else if (view && (view.kind === "no-host" || view.kind === "old-helper")) {
    const help = Help.forPlatform(platform);
    const old = view.kind === "old-helper";
    const title = old
      ? "The helper needs updating"
      : retryFailed
        ? "Still not connected"
        : "One more step: install the helper";
    const body = old
      ? `This version of Address Bar Battery needs a newer helper script. ${help.how}`
      : `${Help.why} ${help.how}`;
    showNotice(title, body, { command: help.command, retry: true, link: true });
  } else {
    showNotice("Connecting…", "Waiting for the first battery reading.");
  }
}

function saveSettings() {
  settings = Colors.normalizeSettings({
    palette: form.elements.palette.value,
    appearance: form.elements.appearance.value,
    intensity: Number(form.elements.intensity.value),
    badge: form.elements.badge.checked,
    enabled: form.elements.enabled.checked,
    gauge: form.elements.gauge.checked,
    style: form.elements.style.value,
    motion: form.elements.motion.checked,
    notify: form.elements.notify.value,
  });
  browser.storage.local.set({ settings });
  draw();
}

form.addEventListener("change", async (event) => {
  notifyRefused = false;
  if (event.target.name === "notify" && form.elements.notify.value !== "off") {
    // Ask first (Firefox wants the request straight from the click), but save
    // the choice without waiting for the answer: a new reading redraws the
    // controls meanwhile, and the popup may be closed by the question. Without
    // the permission a saved choice does nothing.
    const ask = async () => browser.permissions.request({ permissions: ["notifications"] });
    const answer = ask().catch(() => false);
    asking = true;
    saveSettings();
    const yes = await answer;
    asking = false;
    if (!yes) {
      notifyRefused = true;
      form.elements.notify.value = "off";
      saveSettings();
    }
    refreshNotifyPermission();
  } else {
    saveSettings();
  }
  browser.runtime.sendMessage({ type: "wake" }).catch(() => {});
});
$("intensity").addEventListener("input", saveSettings);
$("resume").addEventListener("click", () => {
  form.elements.enabled.checked = true;
  saveSettings();
  browser.runtime.sendMessage({ type: "wake" }).catch(() => {});
});
$("retry").addEventListener("click", () => {
  showNotice("Connecting…", "Trying the battery helper again.");
  browser.runtime.sendMessage({ type: "retry" }).catch(() => {});
  // If the helper is still missing, nothing changes for us to react to, so
  // look again shortly and say so instead of waiting forever.
  clearTimeout(retryTimer);
  retryTimer = setTimeout(async () => {
    view = (await browser.storage.session.get("view")).view || null;
    retryFailed = !view || view.kind === "no-host";
    draw();
  }, 2500);
});

const NOTIFY_HINT = $("notifyHint").textContent;
async function refreshNotifyPermission() {
  let granted = false;
  try { granted = await browser.permissions.contains({ permissions: ["notifications"] }); } catch (err) {}
  notifyGranted = granted;
  draw();
  $("testNotification").hidden = !granted;
  $("notifyHint").textContent = notifyRefused
    ? "Notifications need permission. Theme and flash still work."
    : settings.notify !== "off" && !granted
      ? "Notifications need permission. Choose Critical or 20% + 10% to grant it."
      : NOTIFY_HINT;
}
$("testNotification").addEventListener("click", async () => {
  try {
    await browser.notifications.create("battery-gauge-test", {
      type: "basic",
      iconUrl: browser.runtime.getURL("icons/icon.svg"),
      title: "Address Bar Battery test",
      message: "Full-screen low-battery notifications are working.",
    });
  } catch (err) {}
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.view) {
    view = changes.view.newValue || null;
    retryFailed = false;
  }
  else if (area === "local" && (changes.settings || changes.pausedBy)) {
    if (changes.settings) settings = Colors.normalizeSettings(changes.settings.newValue);
    if (changes.pausedBy) pausedBy = changes.pausedBy.newValue || null;
  }
  else return;
  draw();
  refreshNotifyPermission();
});

Promise.all([browser.storage.session.get("view"), browser.storage.local.get(["settings", "pausedBy"])]).then(
  ([session, local]) => {
    view = session.view || null;
    settings = Colors.normalizeSettings(local.settings);
    pausedBy = local.pausedBy || null;
    draw();
    refreshNotifyPermission();
  }
);

browser.runtime.getPlatformInfo().then((info) => {
  platform = info.os;
  draw();
});

// Make sure the background page is awake and connected.
browser.runtime.sendMessage({ type: "wake" }).catch(() => {});

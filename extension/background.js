// Address Bar Battery — background script
//
// Reads battery state from the native messaging host and recolors Firefox
// via browser.theme.update(). The background is an MV3 event page, so nothing
// here may rely on module globals or setTimeout surviving: reconnects are
// driven by an alarm, and the last painted state lives in storage.
//
// Designed for Firefox 157+ (Nova) where:
//   - the selected tab has no drop shadow (must contrast via color),
//   - tab_background_separator was removed in FF89,
//   - tab_loading / sidebar_highlight* have no visible effect.
//
// Performance: theme.update() is only called when the (quantized) color
// actually changes, and the icon/badge only when the reading changes, so
// a battery that stays at 78% for an hour costs zero extra repaints.

const HOST_NAME = "com.williamricchiuti.batterytheme";

// Colour model lives in theme-colors.js (loaded first; see manifest).
const Colors = globalThis.BatteryColors;

// User settings (palette / intensity / appearance / badge / enabled / gauge / style / motion / notifications). Stored in storage.local
// under "settings"; a settings UI only has to write that key.
let settings = Colors.normalizeSettings(null);

// ---------------------------------------------------------------------------
// Toolbar icon + badge
// ---------------------------------------------------------------------------
const PLACEHOLDER_GREY = "#8f8f98"; // readable on both light and dark default toolbars
function svgIcon(inner, outline = PLACEHOLDER_GREY) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
  <rect x="1" y="2" width="14" height="12" rx="2.5" fill="none" stroke="${outline}" stroke-width="1.1"/>
  ${inner}
</svg>`;
  return "data:image/svg+xml;base64," + btoa(svg);
}

// Mini browser window: the address-bar pill inside fills to the charge.
const WINDOW_DOTS =
  `<circle cx="3.6" cy="4.6" r="0.9" fill="#ff5f57"/>` +
  `<circle cx="6.2" cy="4.6" r="0.9" fill="#febc2e"/>` +
  `<circle cx="8.8" cy="4.6" r="0.9" fill="#28c840"/>`;
function batteryIcon(state) {
  const built = Colors.buildTheme(drawn(state), settings);
  const fillColor = Colors.css(built.accent);
  const w = Math.max(1.4, (state.percentage / 100) * 11.2);
  const boltColor = built.dark ? "#ffffff" : "#15141a";
  const bolt = state.charging
    ? `<path d="M 12.6 5.4 L 9.8 10.6 L 11.4 10.6 L 10.4 13.8 L 13.6 8.8 L 12 8.8 Z" fill="${boltColor}" stroke="${fillColor}" stroke-width="0.35"/>`
    : "";
  const outline = settings.enabled ? Colors.css(built.raw.icons) : PLACEHOLDER_GREY;
  return svgIcon(
    WINDOW_DOTS +
    `<rect x="2.4" y="7" width="11.2" height="3.4" rx="1.7" fill="#2a2a32"/>` +
    `<rect x="2.4" y="7" width="${w}" height="3.4" rx="1.7" fill="${fillColor}"/>${bolt}`,
    outline
  );
}

// An empty window with a mark: "?" = no data, "-" = no battery, "!" = old
// helper. The mark fills the window, so it can be read at 16px.
function placeholderIcon(mark) {
  return svgIcon(
    `<text x="8" y="11.9" font-family="sans-serif" font-size="11" font-weight="700" text-anchor="middle" fill="${PLACEHOLDER_GREY}">${mark}</text>`
  );
}

function describe(state) {
  const { status, time } = Colors.describeState(state);
  const parts = [`${state.percentage}%`, status];
  if (time) parts.push(time);
  if (state.low_power) parts.push("Low Power Mode");
  return parts.join(" · ");
}

function showBattery(state) {
  browser.action.setIcon({ path: batteryIcon(state) });
  browser.action.setBadgeText({ text: settings.badge ? String(state.percentage) : "" });
  browser.action.setBadgeBackgroundColor({ color: "#000000" });
  // Badge is always black, so use the dark-chrome accent for its text.
  browser.action.setBadgeTextColor({
    color: Colors.css(Colors.accentRgb({ ...drawn(state), dark: true }, { ...settings, appearance: "dark" })),
  });
  browser.action.setTitle({ title: describe(state) });
}

function showPlaceholder(mark, title) {
  browser.action.setIcon({ path: placeholderIcon(mark) });
  browser.action.setBadgeText({ text: "" });
  browser.action.setTitle({ title });
}

// ---------------------------------------------------------------------------
// State handling
// ---------------------------------------------------------------------------
// What is currently painted. Kept in storage.session so an event-page wake-up
// does not repaint an unchanged theme (theme.update forces a full chrome
// repaint); storage.session is cleared on browser restart, which is exactly
// when a repaint is needed.
//   themeKey: Colors.themeKey(...) | "reset"
//   viewKey:  JSON of the last state shown on the toolbar button
//   minutes:  the time left the colours were last made for (see drawn)
//   base:     the theme that was under ours, while the helper is away
let painted = { themeKey: null, viewKey: null };
let notified = {}; // threshold -> timestamp, for full-screen notifications

const NO_HOST_TITLE = "Address Bar Battery: helper not connected. Click for details.";
const NO_BATTERY_TITLE = "Address Bar Battery: this machine has no battery, so the theme is idle.";
const OLD_HELPER_TITLE = "Address Bar Battery: the helper needs updating. Click for details.";


// Firefox can replace our theme behind our back: its own default theme is
// (re)applied during browser startup, sometimes just after our first paint.
// That is reclaimed: the first paint after a browser start is repeated a few
// seconds later, and a foreign change within STARTUP_GRACE_MS of a browser
// start is painted over, twice at most. Any later foreign change is the user
// (or another add-on) choosing a theme: we pause ourselves and leave that
// theme alone, and the popup offers a one-click resume. We never fight.
let ownUpdates = 0;          // our theme calls not yet echoed by theme.onUpdated
let ownUpdatesTimer = null;
let bootRepaintPending = false;
const BOOT_REPAINT_MS = 4000;
const STARTUP_GRACE_MS = 15000;
const MAX_RECLAIMS = 2;
let reclaims = 0;
// Another theme may be on screen and is being looked at: nothing is painted
// until that is settled, or a reading arriving meanwhile would cover it.
let foreignPending = false;
let paintHeld = false;
let browserStartedAt = 0; // set by runtime.onStartup: only a browser start gets the grace

// Light or dark, when the Appearance setting is "Match system".
//
// The theme is applied with color_scheme "system" (see theme-colors.js), and
// this background page then sees the browser's own idea of the system
// setting through prefers-color-scheme (checked on Firefox 140 and 160; it
// is not affected by resistFingerprinting). That is immediate and works on
// every OS, including where the helper cannot tell (it sends dark:null on
// KDE, Xfce, Flatpak and older Windows helpers).
//
// The query only means "the system" while our own system-following theme is
// the one applied; under the user's own theme it reports that theme instead.
// So until our theme is up, the helper's `dark` field is the first guess,
// and if that guess was wrong the query changes right after the first paint
// and the theme is painted again.
const darkQuery = globalThis.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
let helperDark = null;        // last `dark` from the helper (null = it cannot tell)
let followingSystem = false;  // our theme with color_scheme "system" is applied
let paintedFrame = null;      // frame colour of our last paint, to recognise our own theme
// Frame colours we asked Firefox for recently, recorded *before* the update
// resolves: Firefox's theme.onUpdated for our own paint can arrive first (or
// after the own-update counter has expired, on a slow machine), and must
// still be recognised as ours. Pulses paint several frames in a row.
let requestedFrames = [];
const isOurFrame = (frame) => !!frame && (frame === paintedFrame || requestedFrames.includes(frame));
// Asked afresh every time: on Firefox 140 a kept MediaQueryList goes stale in
// this (never displayed) page, while a new query gives the current answer.
const systemIsDark = () => matchMedia("(prefers-color-scheme: dark)").matches;
function resolvedDark() {
  if (darkQuery && followingSystem) return systemIsDark();
  if (helperDark !== null) return helperDark;
  return darkQuery ? systemIsDark() : null;
}
// The state as it is drawn: the helper's reading with light/dark resolved.
function shown(state) {
  return { ...state, dark: resolvedDark() };
}

// The state the colours are made for. The time left has a part in them, and an
// estimate moves a little with every message: a new one within a few minutes
// of the one on screen changes nothing, so it costs no repaint.
const STEADY_MINUTES = 4;
function drawn(state) {
  const { minutes } = painted, mins = state.minutes_remaining;
  const steady = Number.isInteger(minutes) && Number.isInteger(mins) && Math.abs(minutes - mins) <= STEADY_MINUTES;
  return { ...shown(state), minutes_remaining: steady ? minutes : mins };
}

// Right-to-left Firefox (Arabic, Hebrew, Persian...) lays its tabs out from
// the right, so the gauge fills from the right too.
const RTL = browser.i18n.getMessage("@@bidi_dir") === "rtl";

// The OS "reduce motion" setting switches off the flash even when the
// extension's own motion setting is on.
const reducedMotion = globalThis.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : null;
function paintSettings() {
  return reducedMotion && reducedMotion.matches ? { ...settings, motion: false } : settings;
}

// Applying a theme can fail. Nothing is taken as painted until Firefox has
// accepted it: on failure the painted record is cleared, so the next reading
// (or the watchdog) paints again instead of believing it already did.
let paintSeq = 0;
async function paintTheme(view, opts) {
  const seq = ++paintSeq;
  ownUpdates += 1;
  clearTimeout(ownUpdatesTimer);
  ownUpdatesTimer = setTimeout(() => (ownUpdates = 0), 2000); // some calls produce no event
  try {
    if (view.kind === "battery") {
      const { theme } = Colors.buildTheme(drawn(view.state), paintSettings(), { ...opts, rtl: RTL });
      requestedFrames = [theme.colors.frame, ...requestedFrames.filter((f) => f !== theme.colors.frame)].slice(0, 4);
      await browser.theme.update(theme);
      if (seq !== paintSeq) return; // a newer paint has started; it sets these
      followingSystem = settings.appearance === "auto";
      paintedFrame = theme.colors.frame;
    } else {
      await browser.theme.reset();
      if (seq !== paintSeq) return;
      followingSystem = false;
    }
  } catch (err) {
    console.warn("Address Bar Battery: could not apply the theme:", err);
    ownUpdates = Math.max(0, ownUpdates - 1);
    if (seq !== paintSeq) return;
    painted = { themeKey: null, viewKey: null };
    savePainted();
  }
}

// A short brighter frame when the battery drops through 20% and 10%, so the
// change is noticed even if you were not looking at the tab strip.
const PULSE_MS = 900;
function repaint() {
  if (!foreignPending && lastView && lastView.kind === "battery" && settings.enabled) paintTheme(lastView);
}
function pulseTheme(view) {
  paintTheme(view, { pulse: true });
  setTimeout(repaint, PULSE_MS);
}

function setTheme(themeKey, view) {
  if (painted.themeKey === themeKey) return;
  const wasOurs = painted.themeKey && painted.themeKey !== "reset";
  painted.themeKey = themeKey;
  const done = paintTheme(view);
  if (wasOurs && (view.kind === "no-host" || view.kind === "old-helper")) done.then(rememberBase);
  if (bootRepaintPending && view.kind === "battery") {
    bootRepaintPending = false;
    setTimeout(repaint, BOOT_REPAINT_MS);
  }
}

// While the helper is away the user sees the theme they had before ours. It is
// remembered, so that when the helper comes back a different one can be told
// from it: that one was chosen meanwhile, and is not painted over.
const currentTheme = () => browser.theme.getCurrent().catch(() => null); // null: could not ask
async function rememberBase() {
  const current = await currentTheme();
  if (!current || painted.themeKey !== "reset") return;
  painted.base = JSON.stringify(current.colors || null);
  savePainted();
}
async function checkBase() {
  if (foreignPending) return;
  foreignPending = true;
  // Only the clear case counts, because a wrong pause is worse than a repaint:
  // there was no theme with colours of its own, now there is one, it is still
  // there a moment later, and Firefox is not just starting (it applies themes
  // of its own accord then).
  const { base } = painted;
  const seen = async () => {
    const current = await currentTheme();
    return current && current.colors && !isOurFrame(current.colors.frame) ? JSON.stringify(current.colors) : null;
  };
  const starting = browserStartedAt && Date.now() - browserStartedAt < STARTUP_GRACE_MS;
  let chosen = false;
  if (base === "null" && !starting) {
    const first = await seen();
    if (first) {
      await new Promise((r) => setTimeout(r, 600));
      chosen = (await seen()) === first && painted.base === base; // not switched on by hand meanwhile
    }
  }
  foreignPending = false;
  delete painted.base;
  if (chosen && settings.enabled) pauseForOtherTheme();
  painted.viewKey = null;
  if (lastView) render(lastView);
}

browser.theme.onUpdated.addListener(() => {
  if (ownUpdates > 0) {
    ownUpdates -= 1;
    return;
  }
  if (foreignPending) return; // the look already going on covers this one
  foreignPending = true;
  ready.then(async () => {
    if (!lastView || lastView.kind !== "battery" || !settings.enabled) return;
    // The event counter can be wrong (events coalesce or come late), so ask
    // what is on screen: our own theme needs nothing.
    const foreign = async () => {
      const current = await currentTheme();
      return !!current && !(current.colors && isOurFrame(current.colors.frame));
    };
    if (!(await foreign())) return;
    if (browserStartedAt && Date.now() - browserStartedAt < STARTUP_GRACE_MS && reclaims < MAX_RECLAIMS) {
      reclaims += 1;
      setTimeout(repaint, 250);
      return;
    }
    // Look again shortly: only a theme that stays foreign is someone's choice
    // (a late event for our own paint settles back to ours).
    await new Promise((r) => setTimeout(r, 600));
    if (!lastView || lastView.kind !== "battery" || !settings.enabled) return;
    if (await foreign()) pauseForOtherTheme();
  }).finally(() => {
    foreignPending = false;
    if (!paintHeld) return;
    paintHeld = false;
    painted.viewKey = null;
    if (lastView) render(lastView);
  });
});

// Someone chose another theme. Stop painting, without touching their theme
// (it is already on screen), and remember why, for the popup.
function pauseForOtherTheme() {
  console.info("Address Bar Battery: another theme was chosen; pausing (resume from the popup)");
  painted.themeKey = "reset";
  followingSystem = false;
  settings = Colors.normalizeSettings({ ...settings, enabled: false });
  browser.storage.local.set({ settings, pausedBy: "theme" }).catch(() => {});
}

// Also publishes the current view for the popup, which reads it from
// storage.session and follows changes via storage.onChanged.
function savePainted() {
  // `dark` is the resolved light/dark, so the popup draws what the chrome shows.
  const view = lastView && lastView.kind === "battery" ? { ...lastView, state: shown(lastView.state) } : lastView;
  browser.storage.session.set({ painted, view, helperDark }).catch(() => {});
}

// view: { kind: "battery", state } | { kind: "no-battery" } | { kind: "no-host" }
//       | { kind: "old-helper" }
let lastView = null; // re-rendered when settings change

// When to notify is decided by Colors.notifyStep (tested in
// test/notifications.test.js); this only keeps the record and shows it. A
// band only counts as notified once a notification was really shown, so
// granting the permission later still gets the next warning.
function keepNotified(next) {
  if (JSON.stringify(next) === JSON.stringify(notified)) return;
  notified = next;
  browser.storage.session.set({ notified }).catch(() => {});
}

// One at a time: two readings in quick succession must not both warn.
let notifying = Promise.resolve();
function maybeNotify(state) {
  notifying = notifying.then(() => notifyOnce(state)).catch((err) => console.warn("Address Bar Battery:", err));
}

async function notifyOnce(state) {
  const now = Date.now();
  const step = Colors.notifyStep({ mode: settings.notify, state, notified, now });
  if (!step.band) return keepNotified(step.notified);
  let granted = false;
  try { granted = await browser.permissions.contains({ permissions: ["notifications"] }); } catch (err) {}
  let shown = false;
  if (granted && browser.notifications) {
    const mins = Number.isInteger(state.minutes_remaining) ? state.minutes_remaining : null;
    const time = mins === null ? null : `about ${Colors.describeState(state).time}`;
    const action = step.band === "critical" ? "Plug in now." : "Plug in soon.";
    const message = [time, state.low_power ? "Low Power Mode" : null, action].filter(Boolean).join(" · ");
    try {
      await browser.notifications.create("battery-gauge-low", {
        type: "basic",
        iconUrl: browser.runtime.getURL("icons/icon.svg"),
        title: `Battery ${state.percentage}%`,
        message,
      });
      shown = true;
    } catch (err) {
      console.warn("Address Bar Battery: notification failed:", err);
    }
  }
  if (shown) return keepNotified(step.notified);
  // Not shown: keep the re-arming the step did, but undo the stamps it just
  // added (they carry this step's `now`).
  const next = { ...step.notified };
  for (const k of ["low", "critical"]) if (next[k] === now) delete next[k];
  keepNotified(next);
}

// Clicking a warning snoozes it. Firefox cannot tell user dismissal from
// system auto-close in onClosed, so only a click counts: auto-close must not
// suppress critical repeats.
async function onNotificationClicked(id) {
  if (id === "battery-gauge-low") {
    // After the record is loaded (the click may have woken this page) and
    // after a warning that is just being shown, or either would undo it.
    const now = Date.now();
    notifying = Promise.all([ready, notifying]).then(() => keepNotified(Colors.snoozeNotified(notified, now)));
  }
  try { if (browser.action.openPopup) await browser.action.openPopup(); } catch (err) {}
}
// browser.notifications exists only once the optional permission is granted,
// which can happen while this page is running. Registering the same function
// again is harmless. A battery that is already low gets its warning right away.
function listenForNotificationClicks() {
  if (browser.notifications) browser.notifications.onClicked.addListener(onNotificationClicked);
}
listenForNotificationClicks();
browser.permissions.onAdded.addListener(() => {
  listenForNotificationClicks();
  ready.then(() => { if (lastView && lastView.kind === "battery") maybeNotify(lastView.state); });
});

function render(view) {
  const previous = lastView;
  lastView = view;
  if (view.kind === "battery") helperDark = typeof view.state.dark === "boolean" ? view.state.dark : null;
  // Before the "nothing changed" check: a repeat is due after some time, also
  // when the reading stays the same.
  if (view.kind === "battery") maybeNotify(view.state);
  const viewKey = JSON.stringify({ view, settings, dark: resolvedDark() });
  if (painted.viewKey === viewKey) return; // nothing changed: nothing to paint
  painted.viewKey = viewKey;

  if (view.kind === "battery") {
    const { state } = view;
    painted.minutes = drawn(state).minutes_remaining;
    // Paused: the button and popup keep showing the reading, but the browser
    // theme is handed back to the user.
    if (settings.enabled && foreignPending) paintHeld = true;
    else if (settings.enabled && painted.base !== undefined) checkBase();
    else if (settings.enabled) {
      const ps = paintSettings();
      setTheme(Colors.themeKey(drawn(state), ps), view);
      const drained =
        previous && previous.kind === "battery" && !state.on_ac && !previous.state.on_ac &&
        Colors.crossesPulse(previous.state.percentage, state.percentage);
      if (drained && ps.motion) pulseTheme(view);
    } else setTheme("reset", { kind: "paused" });
    showBattery(state);
  } else {
    // No trustworthy reading: hand the chrome back to the user's own theme
    // rather than painting a made-up battery level.
    setTheme("reset", view);
    if (view.kind === "no-battery") showPlaceholder("-", NO_BATTERY_TITLE);
    else if (view.kind === "old-helper") showPlaceholder("!", OLD_HELPER_TITLE);
    else showPlaceholder("?", NO_HOST_TITLE);
  }
  savePainted();
  maybeOpenSetup();
}

// Right after installation, if the helper is missing or too old, open the setup page
// once: otherwise a new user just sees a "?" button and nothing else.
let justInstalled = false;
function maybeOpenSetup() {
  if (!justInstalled || !lastView) return;
  justInstalled = false;
  if (lastView.kind === "no-host" || lastView.kind === "old-helper") browser.tabs.create({ url: browser.runtime.getURL("setup.html") });
}

// ---------------------------------------------------------------------------
// Native messaging
// ---------------------------------------------------------------------------
const WATCHDOG_ALARM = "watchdog";
const WATCHDOG_MINUTES = 1;        // normal check interval
const WATCHDOG_SLOW_MINUTES = 5;   // after repeated failures (host not installed)
const FAILURES_BEFORE_SLOW = 5;
const STABLE_MS = 30000;          // a port that lived this long counts as healthy
const QUICK_DEATHS_BEFORE_GIVING_UP = 3;
const FIRST_MESSAGE_MS = 8000;    // a helper that has said nothing by now is shown as not connected
const SILENT_RESTART_MS = 60000;  // and one that still has not by now is restarted at the next check
// A helper that sends a heartbeat ("hb", seconds) re-sends its reading at least
// that often. One that misses about two heartbeats is stuck: it is restarted.
// Helpers without "hb" (older ones) only write on change, so silence from them
// means nothing and they are never restarted for it.
const STALE_GRACE_MS = 30000;
const staleAfterMs = (hb) => hb * 2000 + STALE_GRACE_MS;

let port = null;
let connectedAt = 0;    // when the current port was opened
let openedQuietly = false; // by the setup page's own look, not by a user or the watchdog
let lastMessageAt = 0;  // when the current port last sent a valid message
let heartbeat = null;   // the current helper's "hb", or null
let showHeld = () => {}; // shows the reading held back from a suspect helper (see quickDeaths)
let failures = 0;
// Times in a row the helper sent a reading and then died within STABLE_MS.
// Past the limit we stop showing its readings (they would be stale between
// crashes) until it proves it can stay up.
let quickDeaths = 0;
function setQuickDeaths(n) {
  if (quickDeaths === n) return;
  quickDeaths = n;
  browser.storage.session.set({ quickDeaths }).catch(() => {});
}

const ready = Promise.all([
  browser.storage.session.get(["painted", "failures", "view", "quickDeaths", "helperDark", "notified"]),
  browser.storage.local.get("settings"),
])
  .then(([session, local]) => {
    settings = Colors.normalizeSettings(local.settings); // first: what follows depends on them
    if (session.painted) painted = session.painted;
    else bootRepaintPending = true; // nothing painted yet this browser session
    if (session.view) lastView = session.view;
    if (typeof session.helperDark === "boolean") helperDark = session.helperDark;
    // The stored view carries the resolved light/dark; put the helper's own
    // value back so a later OS change can still override it.
    if (lastView && lastView.kind === "battery") lastView.state.dark = helperDark;
    followingSystem =
      !!painted.themeKey && painted.themeKey !== "reset" && settings.appearance === "auto" && settings.enabled;
    if (Number.isInteger(session.failures)) failures = session.failures;
    if (Number.isInteger(session.quickDeaths)) quickDeaths = session.quickDeaths;
    if (session.notified && typeof session.notified === "object") notified = session.notified;
  })
  .catch(() => {});

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings) return;
  settings = Colors.normalizeSettings(changes.settings.newValue);
  if (settings.enabled) browser.storage.local.remove("pausedBy").catch(() => {});
  // Switched on by hand: paint, whatever theme is there now.
  const before = changes.settings.oldValue;
  const switchedOn = settings.enabled && before && before.enabled === false;
  ready.then(() => { // the change may have woken this page
    if (switchedOn) delete painted.base;
    if (lastView) render(lastView);
  });
});

function setWatchdog(minutes) {
  browser.alarms.create(WATCHDOG_ALARM, { delayInMinutes: minutes, periodInMinutes: minutes });
}

function noteFailure() {
  failures += 1;
  browser.storage.session.set({ failures }).catch(() => {});
  if (failures === FAILURES_BEFORE_SLOW) setWatchdog(WATCHDOG_SLOW_MINUTES);
}

function noteSuccess() {
  if (failures === 0) return;
  const wasSlow = failures >= FAILURES_BEFORE_SLOW;
  failures = 0;
  browser.storage.session.set({ failures }).catch(() => {});
  if (wasSlow) setWatchdog(WATCHDOG_MINUTES);
}

// quiet: tried on the setup page's own accord, every few seconds. A miss then
// says nothing about the regular checks, and must not slow them down.
function connect({ quiet = false } = {}) {
  if (port) return;

  let p;
  try {
    p = browser.runtime.connectNative(HOST_NAME);
  } catch (err) {
    console.error("Address Bar Battery: connectNative failed:", err);
    if (!quiet) noteFailure();
    render({ kind: "no-host" });
    return;
  }
  port = p;
  lastMessageAt = 0;
  heartbeat = null;
  connectedAt = Date.now();
  openedQuietly = quiet;
  let gotMessage = false;
  let spokeAt = 0;      // when it sent its first message
  let held = null;      // latest reading from a helper we do not trust yet
  showHeld = () => {
    if (port === p && held) render(held);
    held = null;
  };

  // A helper that speaks and stays connected this long is healthy again. Not
  // sooner: one that sends a reading and dies some seconds later, every time,
  // would otherwise look like a success at every start.
  // Counted from its first message: a slow starter has to be able to pass too.
  let stableTimer = null;
  const startStableTimer = () => setTimeout(() => {
    if (port !== p) return;
    setQuickDeaths(0);
    noteSuccess();
    showHeld();
  }, STABLE_MS);

  // A helper that starts but never sends a reading (hung, or the wrong
  // program) would otherwise leave the popup on "Connecting…" forever, or an
  // old reading on screen. The port stays open: if it does speak later, its
  // reading is shown as usual.
  const silentTimer = setTimeout(() => {
    if (port === p && !gotMessage) render({ kind: "no-host" });
  }, FIRST_MESSAGE_MS);

  p.onMessage.addListener((msg) => {
    if (port !== p) return; // a last word from a helper we dropped
    const parsed = Colors.normalizeMessage(msg);
    if (!parsed) {
      console.warn("Address Bar Battery: ignoring unexpected host message:", msg);
      return;
    }
    const view = parsed.view;
    if (!gotMessage) {
      spokeAt = Date.now();
      stableTimer = startStableTimer();
    }
    gotMessage = true;
    lastMessageAt = Date.now();
    heartbeat = view.kind === "battery" && view.state.hb ? view.state.hb : heartbeat;
    clearTimeout(silentTimer);
    if (heartbeat) {
      clearTimeout(staleTimer);
      staleTimer = setTimeout(checkFresh, staleAfterMs(heartbeat) + 1000);
    }
    // hb is about the connection, not the reading: keep it out of the view
    // so a re-sent unchanged reading does no work at all.
    if (view.kind === "battery") delete view.state.hb;
    if (quickDeaths < QUICK_DEATHS_BEFORE_GIVING_UP) {
      render(view);
      return;
    }
    // The helper has been crash-looping: show its latest reading only once it
    // has stayed up (stableTimer), so the theme does not flap.
    held = view;
  });

  p.onDisconnect.addListener(() => {
    if (port !== p) return;
    port = null;
    clearTimeout(staleTimer);
    clearTimeout(stableTimer);
    clearTimeout(silentTimer);
    const reason = p.error ? p.error.message : "host exited";
    console.warn("Address Bar Battery: host disconnected:", reason);
    if (gotMessage && Date.now() - spokeAt > STABLE_MS) {
      // It had been working for a while, so this is a one-off crash or a
      // sleep/wake hiccup. Keep the current theme and retry right away; the
      // watchdog alarm is the backstop if this page gets suspended first.
      // (If that retry finds no helper, the no-host branch below runs.)
      setQuickDeaths(0);
      setTimeout(connect, 2000);
    } else if (gotMessage) {
      // It spoke and then died almost immediately: a crash-looping host.
      // Let the (backing-off) watchdog retry rather than respawning it every
      // two seconds, and after a few rounds stop showing its last reading,
      // which would otherwise sit there going stale.
      setQuickDeaths(quickDeaths + 1);
      if (!quiet) noteFailure();
      if (quickDeaths >= QUICK_DEATHS_BEFORE_GIVING_UP) render({ kind: "no-host" });
    } else {
      // Never heard from it: not installed, or broken.
      if (!quiet) noteFailure();
      render({ kind: "no-host" });
    }
  });
}

// A helper that promised a heartbeat and has missed it is stuck (a hung OS
// call, a deadlock): its last reading may be old. Restart it. Its reading
// stays on screen until the new helper speaks; if the new one stays silent,
// the usual first-message timeout shows "helper not connected".
let staleTimer = null;
function checkFresh() {
  if (!port || !heartbeat || !lastMessageAt) return;
  if (Date.now() - lastMessageAt <= staleAfterMs(heartbeat)) return;
  console.warn(`Address Bar Battery: helper silent for ${Math.round((Date.now() - lastMessageAt) / 1000)} s (heartbeat ${heartbeat} s); restarting it`);
  dropPort();
  connect();
}

// Lets go of the current helper; Firefox then ends it.
function dropPort() {
  const old = port;
  port = null;
  clearTimeout(staleTimer);
  try { old.disconnect(); } catch (err) {}
}

// "Try again" with a helper that is running but no use: one that is too old,
// or one that has had its time and said nothing. The user may just have
// installed a new one, and only a new connection starts it. A helper that is
// still within its first seconds is left alone, so pressing twice is harmless
// (unless the setup page had just started it by itself: a press then counts).
// A quiet retry gives an outdated one those seconds too, not to restart it
// every time, and a silent one a full minute: a slow computer may need more
// than a few seconds for the first reading.
function dropUselessHelper({ quiet = false } = {}) {
  if (!port) return;
  const hadItsTime = Date.now() - connectedAt >= FIRST_MESSAGE_MS;
  const outdated = lastMessageAt > 0 && lastView && lastView.kind === "old-helper" && (hadItsTime || !quiet);
  const silent = lastMessageAt === 0 &&
    (quiet ? Date.now() - connectedAt >= SILENT_RESTART_MS : hadItsTime || openedQuietly);
  if (outdated || silent) dropPort();
}

// The watchdog reconnects after a host failure, revives the connection if
// Firefox ever suspends this event page while the port is open, and restarts
// a helper that has gone quiet past its heartbeat or never said anything.
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== WATCHDOG_ALARM) return;
  ready.then(() => {
    if (port && !lastMessageAt && Date.now() - connectedAt > SILENT_RESTART_MS) {
      dropPort();
      noteFailure();
    }
    checkFresh();
    connect();
  });
});

// The popup pings on open (waking this page if needed) and on "Try again".
// The setup page, while open and not connected, also retries by itself
// ("quiet"): what is on screen stays until the helper has something to say.
browser.runtime.onMessage.addListener((msg) => {
  if (!msg || (msg.type !== "wake" && msg.type !== "retry")) return;
  ready.then(() => {
    if (msg.type === "retry" && msg.quiet === true) {
      dropUselessHelper({ quiet: true });
      connect({ quiet: true });
      return;
    }
    if (msg.type === "retry") {
      dropUselessHelper();
      // The user says it is worth another look: judge the helper afresh.
      setQuickDeaths(0);
      showHeld();
    }
    connect();
    // Firefox 140 does not deliver the prefers-color-scheme change event to
    // this page (160 does), so there an OS light/dark switch is picked up on
    // the next helper message, or here when the popup opens.
    painted.viewKey = null; // permission/settings may have changed outside the view key
    if (lastView) render(lastView);
  });
});

// Registering these makes Firefox start the event page on launch / update.
browser.runtime.onStartup.addListener(() => {
  browserStartedAt = Date.now();
});
browser.runtime.onInstalled.addListener((details) => {
  // Recorded when install/update handling is finished (the end-to-end
  // harness waits for it before it changes settings).
  const handled = () => browser.storage.session.set({ installHandledAt: Date.now() }).catch(() => {});
  if (details.reason !== "install") {
    handled();
    return;
  }
  justInstalled = true;
  ready.then(async () => {
    // Fresh installs start in the Address bar style with the badge on.
    // Existing users, including updates with no stored settings, keep the
    // Gauge ("vivid") behaviour until they opt in.
    if (!(await browser.storage.local.get("settings")).settings) {
      settings = Colors.normalizeSettings({ ...Colors.DEFAULT_SETTINGS, style: "tank", notify: "off", badge: true });
      await browser.storage.local.set({ settings });
      painted.viewKey = null;
      if (lastView) render(lastView);
    }
    maybeOpenSetup();
    handled();
  });
});

if (reducedMotion) {
  reducedMotion.addEventListener("change", () => {
    painted.viewKey = null; // the OS setting is not part of the view key
    if (lastView) render(lastView);
  });
}

if (darkQuery) {
  darkQuery.addEventListener("change", async () => {
    await ready;
    // The query also flips when someone else's theme replaces ours. That says
    // nothing about the system, and reacting to it would have us repaint in
    // step with the other theme.
    const current = await currentTheme();
    if (!current) return;
    const ours = !!(current.colors && isOurFrame(current.colors.frame) &&
      current.properties && current.properties.color_scheme === "system");
    if (!ours) {
      followingSystem = false;
      return;
    }
    if (lastView) render(lastView); // does nothing unless the resolved appearance changed
  });
}

ready.then(async () => {
  if (!(await browser.alarms.get(WATCHDOG_ALARM))) setWatchdog(WATCHDOG_MINUTES);
  connect();
});

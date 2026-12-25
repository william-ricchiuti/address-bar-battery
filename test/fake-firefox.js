// A stand-in for the parts of Firefox the extension uses, so background.js,
// popup.js and setup.js can be tested in seconds without a browser: storage,
// theme, toolbar button, native messaging, alarms, permissions, notifications
// and a clock the test moves by hand. The shipped files run unmodified.
//
// This checks the extension's own logic. What Firefox does with the calls is
// checked by the end-to-end tests (test/e2e/), which need a real Firefox.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const EXT = path.join(__dirname, "..", "extension");
const source = (file) => fs.readFileSync(path.join(EXT, file), "utf8");
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

function event() {
  const listeners = new Set(); // like Firefox: adding the same function twice registers it once
  return {
    addListener: (f) => listeners.add(f),
    fire: (...args) => [...listeners].map((f) => f(...args)),
    get size() { return listeners.size; },
    clear: () => listeners.clear(),
  };
}

// opts.os         "mac" (default) | "linux" | "win"
// opts.local      what storage.local holds at the start
// opts.rtl        true: a right-to-left Firefox
// opts.onRequest  what happens while the permission question is open; resolves to the user's answer
function fakeFirefox(opts = {}) {
  const ff = {
    now: 1.8e12, timers: [], paints: [], shown: [], tabs: [], ports: [], button: {},
    storage: { local: clone(opts.local) || {}, session: {} },
    theme: null, granted: opts.granted === true,
    systemDark: true, reducedMotion: false, // what the OS says; change the first with ff.setSystemDark()
    refuseThemes: false, // true: theme.update fails
    getCurrentFails: false, // true: theme.getCurrent fails
    userTheme: null, // what Firefox goes back to when the extension resets its theme
    helper: null, // (port) => {} runs when the extension starts the helper; null: not installed
  };
  let nextTimer = 1, alarm;
  const changed = event(), message = event(), themeUpdated = event(), onAlarm = event();
  const installed = event(), startup = event(), clicked = event(), added = event(), removed = event();

  ff.settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
  ff.advance = async (ms) => {
    const end = ff.now + ms;
    for (;;) {
      await ff.settle();
      const due = ff.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      ff.timers.splice(ff.timers.indexOf(due), 1);
      ff.now = Math.max(ff.now, due.at);
      due.fn();
    }
    ff.now = end;
    await ff.settle();
  };

  Object.defineProperty(ff, "alarm", { get: () => alarm });
  const darkChanged = event();
  ff.setSystemDark = async (dark) => { ff.systemDark = dark; darkChanged.fire(); await ff.settle(); };
  // Firefox ends the idle event page: its timers, listeners and helper go; storage, alarms and the theme stay.
  ff.suspend = () => {
    for (const e of [changed, message, themeUpdated, onAlarm, installed, startup, clicked, added, removed, darkChanged]) e.clear();
    for (const p of ff.ports) p.closed = true;
    ff.timers = [];
  };
  ff.browserStart = async () => { const up = ff.startBackground(); startup.fire(); await up; };

  const area = (name) => ({
    get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in ff.storage[name]).map((k) => [k, clone(ff.storage[name][k])])),
    set: async (values) => {
      const changes = {};
      for (const [k, v] of Object.entries(values)) {
        if (JSON.stringify(ff.storage[name][k]) === JSON.stringify(v)) continue;
        changes[k] = { oldValue: clone(ff.storage[name][k]), newValue: clone(v) };
        ff.storage[name][k] = clone(v);
      }
      if (Object.keys(changes).length) setImmediate(() => changed.fire(changes, name));
    },
    remove: async (k) => {
      if (!(k in ff.storage[name])) return;
      const change = { [k]: { oldValue: clone(ff.storage[name][k]) } };
      delete ff.storage[name][k];
      setImmediate(() => changed.fire(change, name));
    },
  });

  const notifications = {
    create: async (id, o) => { ff.shown.push({ id, title: o.title, message: o.message, at: ff.now }); return id; },
    onClicked: clicked,
  };
  ff.clickNotification = (id) => clicked.fire(id);
  ff.grant = (yes = true) => { ff.granted = yes; (yes ? added : removed).fire({ permissions: ["notifications"] }); };

  const browser = {
    storage: { local: area("local"), session: area("session"), onChanged: changed },
    i18n: { getMessage: () => (opts.rtl ? "rtl" : "ltr") },
    action: {
      setIcon: async (o) => { ff.button.icon = o.path; }, setTitle: async (o) => { ff.button.title = o.title; },
      setBadgeText: async (o) => { ff.button.badge = o.text; },
      setBadgeTextColor: async (o) => { ff.button.badgeColour = o.color; }, setBadgeBackgroundColor: async () => {},
    },
    theme: {
      onUpdated: themeUpdated,
      update: async (t) => { if (ff.refuseThemes) throw new Error("refused"); ff.theme = clone(t); ff.paints.push(clone(t)); setImmediate(() => themeUpdated.fire({ theme: t })); },
      reset: async () => { if (ff.theme) setImmediate(() => themeUpdated.fire({ theme: {} })); ff.theme = clone(ff.userTheme); },
      getCurrent: async () => { if (ff.getCurrentFails) throw new Error("failed"); return clone(ff.theme) || { colors: null }; },
    },
    runtime: {
      getURL: (f) => `moz-extension://fake/${f}`, getPlatformInfo: async () => ({ os: opts.os || "mac" }),
      onMessage: message, onInstalled: installed, onStartup: startup,
      sendMessage: async (m) => { message.fire(clone(m)); },
      connectNative: () => {
        const port = { onMessage: event(), onDisconnect: event(), closed: false, disconnect() { port.closed = true; } };
        port.say = (m) => { if (!port.closed) port.onMessage.fire(clone(m)); };
        ff.ports.push(port);
        setImmediate(() => {
          if (ff.helper) return ff.helper(port);
          port.error = { message: "No such native application" };
          port.onDisconnect.fire(port);
        });
        return port;
      },
    },
    alarms: { onAlarm, create: (name, a) => { alarm = { name, ...a }; }, get: async () => alarm },
    tabs: { create: async (t) => { ff.tabs.push(t.url); } },
    permissions: {
      onAdded: added, onRemoved: removed,
      contains: async () => ff.granted,
      request: async () => {
        const yes = opts.onRequest ? await opts.onRequest(ff) : true;
        if (yes && !ff.granted) ff.grant();
        return yes;
      },
    },
  };
  // The API of an optional permission exists only while it is granted.
  Object.defineProperty(browser, "notifications", { get: () => (ff.granted ? notifications : undefined) });

  // Runs shipped scripts in a fresh page.
  ff.page = (files, globals = {}) => {
    class FakeDate extends Date {
      constructor(...a) { super(...(a.length ? a : [ff.now])); }
      static now() { return ff.now; }
    }
    const context = vm.createContext({
      browser, btoa, Date: FakeDate, console: { log() {}, info() {}, warn() {}, error() {} },
      matchMedia: (q) => ({
        matches: q.includes("color-scheme: dark") ? ff.systemDark : ff.reducedMotion,
        addEventListener: (_type, f) => { if (q.includes("color-scheme: dark")) darkChanged.addListener(f); },
      }),
      setTimeout: (fn, ms = 0) => { ff.timers.push({ id: nextTimer, at: ff.now + ms, fn }); return nextTimer++; },
      clearTimeout: (id) => { ff.timers = ff.timers.filter((t) => t.id !== id); },
      ...globals,
    });
    for (const f of files) vm.runInContext(source(f), context, { filename: f });
    return context;
  };
  // reason: "install" | "update" | undefined (an ordinary start)
  ff.startBackground = async (reason) => {
    ff.page(["theme-colors.js", "background.js"]);
    if (reason) installed.fire({ reason });
    await ff.settle();
  };
  ff.message = (m) => message.fire(clone(m));
  ff.watchdog = async () => { onAlarm.fire({ name: "watchdog" }); await ff.settle(); };
  // Someone else's theme replaces ours.
  ff.chooseTheme = async () => { ff.theme = { colors: { frame: "#123456" } }; themeUpdated.fire({ theme: ff.theme }); await ff.settle(); };

  // Opens popup.html or setup.html on a minimal DOM: elements with an id, and
  // the settings form's controls. Returns { $, form, change(name, value) }.
  ff.open = async (name) => {
    const html = source(`${name}.html`);
    const element = (tag = "", text = "") => ({
      hidden: /\shidden(\s|>)/.test(tag), textContent: text, value: "", checked: false, style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
      children: [], on: {}, addEventListener(type, f) { (this.on[type] ||= []).push(f); },
      fire(type, e = {}) { return Promise.all((this.on[type] || []).map((f) => f({ target: this, ...e }))); },
      append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; },
    });
    const byId = {};
    for (const m of html.matchAll(/<[^>]*\sid="(\w+)"[^>]*>([^<]*)/g)) byId[m[1]] = element(m[0].slice(0, m[0].indexOf(">") + 1), m[2]);
    const controls = {};
    for (const m of html.matchAll(/<input[^>]*\sname="(\w+)"/g)) controls[m[1]] ||= Object.assign(element(), { name: m[1] });
    if (byId.settings) byId.settings.elements = controls;
    const document = { getElementById: (id) => byId[id] || null, documentElement: element(), createElement: () => element() };
    ff.page(["theme-colors.js", "setup-help.js", `${name}.js`], { document, navigator: { clipboard: { writeText: async (t) => { ff.clipboard = t; } } } });
    await ff.settle();
    return {
      $: (id) => byId[id], form: controls, root: document.documentElement,
      change: async (control, value) => {
        const c = controls[control];
        if (typeof value === "boolean") c.checked = value; else c.value = value;
        await byId.settings.fire("change", { target: c });
        await ff.settle();
      },
      click: async (id) => { await byId[id].fire("click"); await ff.settle(); },
    };
  };
  return ff;
}

// One valid helper message.
const reading = (percentage, extra) => ({
  v: 1, has_battery: true, percentage, on_ac: false, charging: false, charged: false,
  minutes_remaining: null, low_power: false, dark: true, hb: 60, ...extra,
});

module.exports = { fakeFirefox, reading };

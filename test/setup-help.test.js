// The setup page tells people exactly which files the installers write and
// how to remove them. This keeps that text true to host/*/install.*.
// Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

require("../extension/setup-help.js");
const Help = globalThis.BatteryHelp;
const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("every platform has a command, an uninstall command and a file list", () => {
  for (const os of ["mac", "linux", "win"]) {
    const h = Help.forPlatform(os);
    assert.ok(h.command && h.uninstall && h.files.length >= 2, os);
    assert.ok(h.update && h.tips.length >= 2, `${os}: how to update, and what to try when it does not connect`);
  }
  assert.strictEqual(Help.forPlatform("openbsd"), Help.install.linux, "other systems get the shell installer");
  for (const os of ["mac", "linux"]) {
    assert.match(Help.install[os].command, /\/address-bar-battery\/v\d+\.\d+\.\d+\/install\.sh \| bash$/);
    assert.match(Help.install[os].uninstall, /install\.sh \| bash -s -- --uninstall$/);
  }
});

test("the listed files are the ones the installers write", () => {
  const mac = read("host/mac/install.sh");
  assert.match(mac, /Library\/Application Support\/Mozilla\/NativeMessagingHosts/);
  for (const f of Help.install.mac.files) assert.match(f, /Library\/Application Support\/Mozilla\/NativeMessagingHosts\/(battery-host\.sh|com\.williamricchiuti\.batterytheme\.json)/);

  const linux = read("host/linux/install.sh");
  assert.match(linux, /\$HOME\/\.local\/share\}\/battery-theme/);
  assert.match(linux, /\$HOME\/\.mozilla\/native-messaging-hosts/);
  assert.match(linux, /\.var\/app\/\$FLATPAK_APP|\.var\/app\/org\.mozilla\.firefox/);
  const lf = Help.install.linux.files.join("\n");
  for (const p of ["~/.local/share/battery-theme/battery-host.sh", "~/.mozilla/native-messaging-hosts/com.williamricchiuti.batterytheme.json", "~/.var/app/org.mozilla.firefox/.mozilla/native-messaging-hosts/"]) {
    assert.ok(lf.includes(p), p);
  }

  const win = read("host/windows/install.bat");
  assert.match(win, /%LOCALAPPDATA%\\battery-theme/);
  assert.match(win, /HKCU\\Software\\Mozilla\\NativeMessagingHosts\\%HOST_NAME%/);
  const wf = Help.install.win.files.join("\n");
  for (const p of ["%LOCALAPPDATA%\\battery-theme\\battery-host.ps1", "battery-host.bat", "HKCU\\Software\\Mozilla\\NativeMessagingHosts\\com.williamricchiuti.batterytheme"]) {
    assert.ok(wf.includes(p), p);
  }
  assert.ok(fs.existsSync(path.join(ROOT, "host", "windows", "uninstall.bat")));
});

test("the tips quote what the installers print, and Windows gets no shell advice", () => {
  for (const os of ["mac", "linux"]) {
    assert.match(read(`host/${os}/install.sh`), /echo "Check: /);
    assert.match(Help.install[os].tips[0], /starts with .Check./);
  }
  assert.match(Help.install.linux.tips.join(" "), /Snap.*mozilla\.org/);
  const win = Help.install.win;
  assert.doesNotMatch(win.tips.join(" ") + win.update, /terminal|Check\W|install command/i);
  assert.match(win.how, /Properties.*Unblock.*Extract.*install\.bat/);
});

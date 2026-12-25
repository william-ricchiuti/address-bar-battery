// Tests the install scripts against a throwaway HOME, so no real Firefox
// profile or native-host folder is touched. Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { withBlock } = require("../tools/pin-installer.js");

const ROOT = path.join(__dirname, "..");
const USERCHROME = path.join(ROOT, "userChrome", "install-userchrome.sh");
const IMPORT = '@import "battery-theme.css"; /* Address Bar Battery */';

// profiles: [{ dir, isDefault, inUse }] -> fake HOME with a profiles.ini.
// inUse gives the profile an [Install...] section, which is how Firefox
// records the profile each installed Firefox (release, Developer Edition...)
// actually starts with.
function fakeHome(profiles) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bt-home-"));
  const ff = process.platform === "darwin"
    ? path.join(home, "Library", "Application Support", "Firefox")
    : path.join(home, ".mozilla", "firefox");
  let ini = "[General]\nStartWithLastProfile=1\nVersion=2\n\n[Install2656FF1E876E9973]\nDefault=Profiles/whatever\n\n";
  profiles.forEach((p, i) => {
    fs.mkdirSync(path.join(ff, "Profiles", p.dir), { recursive: true });
    if (p.inUse) ini += `[Install${String(i).repeat(16)}]\nDefault=Profiles/${p.dir}\nLocked=1\n\n`;
    ini += `[Profile${i}]\nName=${p.dir}\nIsRelative=1\nPath=Profiles/${p.dir}\n${p.isDefault ? "Default=1\n" : ""}\n`;
  });
  fs.mkdirSync(ff, { recursive: true });
  fs.writeFileSync(path.join(ff, "profiles.ini"), ini);
  return { home, ff, chrome: (dir) => path.join(ff, "Profiles", dir, "chrome") };
}

const run = (script, home, args = []) =>
  spawnSync("/bin/bash", [script, ...args], { env: { ...process.env, HOME: home }, encoding: "utf8" });
const read = (f) => fs.readFileSync(f, "utf8");
const backups = (dir) => fs.readdirSync(dir).filter((f) => f.startsWith("userChrome.css.backup-"));

test("fresh profile: installs the stylesheet and a one-line userChrome.css", () => {
  const { home, chrome } = fakeHome([{ dir: "abc.default-release" }]);
  const r = run(USERCHROME, home);
  assert.strictEqual(r.status, 0, r.stderr);
  const dir = chrome("abc.default-release");
  assert.strictEqual(read(path.join(dir, "userChrome.css")), IMPORT + "\n");
  assert.match(read(path.join(dir, "battery-theme.css")), /\.tab-background/);
  assert.deepStrictEqual(backups(dir), []);
});

test("existing userChrome.css is kept, backed up, and only gains the import; re-running changes nothing", () => {
  const { home, chrome } = fakeHome([{ dir: "abc.default-release" }]);
  const dir = chrome("abc.default-release");
  const mine = "/* my own tweaks */\n#nav-bar { padding: 2px !important; }\n";
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "userChrome.css"), mine);

  assert.strictEqual(run(USERCHROME, home).status, 0);
  assert.strictEqual(read(path.join(dir, "userChrome.css")), IMPORT + "\n" + mine);
  assert.strictEqual(backups(dir).length, 1);
  assert.strictEqual(read(path.join(dir, backups(dir)[0])), mine);

  assert.strictEqual(run(USERCHROME, home).status, 0);
  assert.strictEqual(read(path.join(dir, "userChrome.css")), IMPORT + "\n" + mine);
  assert.strictEqual(backups(dir).length, 1, "no second backup when nothing needs changing");
});

test("userChrome.css left by the old installer is replaced by the import (with a backup)", () => {
  const { home, chrome } = fakeHome([{ dir: "abc.default-release" }]);
  const dir = chrome("abc.default-release");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "userChrome.css"), "/* Battery Theme — userChrome.css\n */\n.old { color: red; }\n");
  assert.strictEqual(run(USERCHROME, home).status, 0);
  assert.strictEqual(read(path.join(dir, "userChrome.css")), IMPORT + "\n");
  assert.strictEqual(backups(dir).length, 1);

  // Uninstalling without ever having updated removes that stylesheet, with a backup.
  const old = fakeHome([{ dir: "abc.default-release" }]);
  const oldDir = old.chrome("abc.default-release");
  fs.mkdirSync(oldDir, { recursive: true });
  fs.writeFileSync(path.join(oldDir, "userChrome.css"), "/* Battery Theme — userChrome.css\n */\n.old { color: red; }\n");
  assert.match(run(USERCHROME, old.home, ["--uninstall"]).stdout, /Done/);
  assert.ok(!fs.existsSync(path.join(oldDir, "userChrome.css")));
  assert.strictEqual(backups(oldDir).length, 1);
});

test("several profiles: uses the one marked default, refuses to guess otherwise", () => {
  const a = fakeHome([{ dir: "one.dev-edition" }, { dir: "two.default-release", isDefault: true }]);
  assert.strictEqual(run(USERCHROME, a.home).status, 0);
  assert.ok(fs.existsSync(path.join(a.chrome("two.default-release"), "battery-theme.css")));
  assert.ok(!fs.existsSync(a.chrome("one.dev-edition")));

  const b = fakeHome([{ dir: "one" }, { dir: "two" }]);
  const r = run(USERCHROME, b.home);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /--profile/);
  assert.ok(!fs.existsSync(b.chrome("one")) && !fs.existsSync(b.chrome("two")), "nothing written when ambiguous");

  const explicit = path.join(b.ff, "Profiles", "two");
  assert.strictEqual(run(USERCHROME, b.home, ["--profile", explicit]).status, 0);
  assert.ok(fs.existsSync(path.join(b.chrome("two"), "battery-theme.css")));
});

test("a normal modern setup: the profile Firefox really uses wins over the old one marked Default=1", () => {
  // What a fresh Firefox creates: an unused "default" with Default=1, and "default-release" tied to the install.
  const h = fakeHome([{ dir: "aaaa.default", isDefault: true }, { dir: "bbbb.default-release", inUse: true }]);
  const r = run(USERCHROME, h.home);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(h.chrome("bbbb.default-release"), "battery-theme.css")), "installed into the profile in use");
  assert.ok(!fs.existsSync(h.chrome("aaaa.default")), "the unused legacy profile is left alone");
  assert.match(run(USERCHROME, h.home, ["--list"]).stdout, /bbbb\.default-release {2}\(in use by an installed Firefox\)/);
});

test("Firefox and Developer Edition side by side: asks which, --all does both, uninstall --all undoes both", () => {
  const h = fakeHome([
    { dir: "aaaa.default", isDefault: true },
    { dir: "bbbb.default-release", inUse: true },
    { dir: "cccc.dev-edition-default", inUse: true },
  ]);
  const r = run(USERCHROME, h.home);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /More than one Firefox/);
  assert.match(r.stderr, /bbbb\.default-release/);
  assert.match(r.stderr, /cccc\.dev-edition-default/);
  assert.doesNotMatch(r.stderr, /aaaa\.default\n/, "the unused profile is not offered");
  for (const d of ["aaaa.default", "bbbb.default-release", "cccc.dev-edition-default"]) {
    assert.ok(!fs.existsSync(h.chrome(d)), "nothing written when it has to ask");
  }

  assert.strictEqual(run(USERCHROME, h.home, ["--all"]).status, 0);
  assert.ok(fs.existsSync(path.join(h.chrome("bbbb.default-release"), "battery-theme.css")));
  assert.ok(fs.existsSync(path.join(h.chrome("cccc.dev-edition-default"), "battery-theme.css")));
  assert.ok(!fs.existsSync(h.chrome("aaaa.default")));

  assert.strictEqual(run(USERCHROME, h.home, ["--uninstall", "--all"]).status, 0);
  assert.ok(!fs.existsSync(path.join(h.chrome("bbbb.default-release"), "battery-theme.css")));
  assert.ok(!fs.existsSync(path.join(h.chrome("cccc.dev-edition-default"), "battery-theme.css")));
});

test("a profile path with spaces, an absolute path (IsRelative=0) and Windows line endings in profiles.ini", () => {
  const h = fakeHome([]);
  const odd = path.join(h.home, "My Profiles", "work profile");
  fs.mkdirSync(odd, { recursive: true });
  fs.writeFileSync(path.join(h.ff, "profiles.ini"),
    `[General]\r\nVersion=2\r\n\r\n[Profile0]\r\nName=work\r\nIsRelative=0\r\nPath=${odd}\r\nDefault=1\r\n`);
  const r = run(USERCHROME, h.home);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(odd, "chrome", "battery-theme.css")));
  assert.strictEqual(run(USERCHROME, h.home, ["--profile"]).status, 2, "--profile without a folder is a usage error");
});

test("Linux: a profile in the new ~/.config location is found, before an old Snap one", { skip: process.platform === "darwin" && "Linux paths" }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bt-home-"));
  const profile = (dir) => {
    fs.mkdirSync(path.join(home, dir, "abc.default-release"), { recursive: true });
    fs.writeFileSync(path.join(home, dir, "profiles.ini"), "[Profile0]\nName=x\nIsRelative=1\nPath=abc.default-release\nDefault=1\n");
    return path.join(home, dir, "abc.default-release", "chrome", "battery-theme.css");
  };
  const current = profile(".config/mozilla/firefox"), snap = profile("snap/firefox/common/.mozilla/firefox");
  const r = spawnSync("/bin/bash", [USERCHROME], { env: { PATH: process.env.PATH, HOME: home }, encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(current));
  assert.ok(!fs.existsSync(snap));
  const moved = profile("cfg/mozilla/firefox");
  spawnSync("/bin/bash", [USERCHROME], { env: { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: path.join(home, "cfg") } });
  assert.ok(fs.existsSync(moved), "XDG_CONFIG_HOME is followed");
});

test("no profiles: fails with guidance and writes nothing", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bt-home-"));
  const r = run(USERCHROME, home);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /No Firefox profiles found/);
});

test("uninstall removes only what was added", () => {
  const { home, chrome } = fakeHome([{ dir: "abc.default-release" }]);
  const dir = chrome("abc.default-release");
  const mine = "#nav-bar { padding: 2px !important; }\n";
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "userChrome.css"), mine);
  run(USERCHROME, home);
  assert.strictEqual(run(USERCHROME, home, ["--uninstall"]).status, 0);
  assert.strictEqual(read(path.join(dir, "userChrome.css")), mine);
  assert.ok(!fs.existsSync(path.join(dir, "battery-theme.css")));
  const again = run(USERCHROME, home, ["--uninstall"]);
  assert.match(again.stdout, /No tab outlines found in:/, "does not claim to have removed something");
  assert.doesNotMatch(again.stdout, /Done/);
});

test("the full-screen stylesheet shows exactly the height of the meter line", () => {
  const height = read(path.join(ROOT, "extension", "theme-colors.js")).match(/GAUGE_LINE_PX = (\d+)/)[1];
  assert.match(read(path.join(ROOT, "userChrome", "battery-fullscreen.css")), new RegExp(`max-height: ${height}px`));
});

test("native host install writes a valid manifest pointing at the installed script; uninstall removes both", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bt-home-"));
  const dest = path.join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts");
  assert.strictEqual(run(path.join(ROOT, "host", "mac", "install.sh"), home).status, 0);
  const manifest = JSON.parse(read(path.join(dest, "com.williamricchiuti.batterytheme.json")));
  assert.strictEqual(manifest.path, path.join(dest, "battery-host.sh"));
  assert.deepStrictEqual(manifest.allowed_extensions, ["battery-theme@willy.dev"]);
  assert.ok(fs.statSync(manifest.path).mode & 0o100, "host script is executable");

  assert.strictEqual(run(path.join(ROOT, "host", "mac", "uninstall.sh"), home).status, 0);
  assert.deepStrictEqual(fs.readdirSync(dest), []);
});

test("install.sh picks the right helper per system; Linux install and uninstall round-trip", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bt-home-"));
  const top = path.join(ROOT, "install.sh");
  const runOs = (osName, args = []) =>
    spawnSync("/bin/bash", [top, ...args], {
      env: { PATH: process.env.PATH, HOME: home, BATTERY_THEME_OS: osName },
      encoding: "utf8",
    });

  assert.strictEqual(runOs("Linux").status, 0);
  const manifestPath = path.join(home, ".mozilla", "native-messaging-hosts", "com.williamricchiuti.batterytheme.json");
  const manifest = JSON.parse(read(manifestPath));
  assert.strictEqual(manifest.path, path.join(home, ".local", "share", "battery-theme", "battery-host.sh"));
  assert.strictEqual(manifest.name, "com.williamricchiuti.batterytheme");
  assert.strictEqual(read(manifest.path), read(path.join(ROOT, "host", "linux", "battery-host.sh")));
  assert.ok(fs.statSync(manifest.path).mode & 0o100);

  assert.strictEqual(runOs("Linux", ["--uninstall"]).status, 0);
  assert.ok(!fs.existsSync(manifestPath) && !fs.existsSync(manifest.path));

  assert.strictEqual(runOs("Darwin").status, 0);
  assert.ok(fs.existsSync(path.join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts", "battery-host.sh")));

  const other = runOs("FreeBSD");
  assert.strictEqual(other.status, 1);
  assert.match(other.stderr, /Unsupported system/);
});

test("install.sh piped from curl downloads the helper files and installs; --uninstall removes them", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "bt-home-"));
  // With this checkout's own checksums: the shipped ones are the release's.
  const script = withBlock(read(path.join(ROOT, "install.sh")), "tree");
  // Simulate `curl ... | bash`: the script arrives on stdin and has no file of
  // its own, so it must fetch host files from BASE_URL (here: this checkout).
  const piped = (args = []) =>
    spawnSync("/bin/bash", ["-s", "--", ...args], {
      input: script,
      cwd: home,
      env: { PATH: process.env.PATH, HOME: home, BATTERY_THEME_OS: "Darwin", BATTERY_THEME_BASE_URL: `file://${ROOT}` },
      encoding: "utf8",
    });
  const dest = path.join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts");

  const r = piped();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(read(path.join(dest, "battery-host.sh")), read(path.join(ROOT, "host", "mac", "battery-host.sh")));
  assert.strictEqual(JSON.parse(read(path.join(dest, "com.williamricchiuti.batterytheme.json"))).path, path.join(dest, "battery-host.sh"));

  assert.strictEqual(piped(["--uninstall"]).status, 0);
  assert.deepStrictEqual(fs.readdirSync(dest), []);

  const bad = spawnSync("/bin/bash", ["-s"], {
    input: script,
    env: { PATH: process.env.PATH, HOME: home, BATTERY_THEME_OS: "Darwin", BATTERY_THEME_BASE_URL: "file:///nonexistent" },
    encoding: "utf8",
  });
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr, /Could not download/);
});

test("mac installer handles a home folder with awkward characters", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "bt-home-"));
  const home = path.join(base, 'we|ird & "quoted" name');
  fs.mkdirSync(home);
  assert.strictEqual(run(path.join(ROOT, "host", "mac", "install.sh"), home).status, 0);
  const dest = path.join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts");
  assert.strictEqual(JSON.parse(read(path.join(dest, "com.williamricchiuti.batterytheme.json"))).path, path.join(dest, "battery-host.sh"));
});

// ---------------------------------------------------------------------------
// Native host installers: never write through a link, never take over or
// delete someone else's file, replace files in one step, check the result
// ---------------------------------------------------------------------------

const MAC_INSTALL = path.join(ROOT, "host", "mac", "install.sh");
const MAC_UNINSTALL = path.join(ROOT, "host", "mac", "uninstall.sh");
const LINUX_INSTALL = path.join(ROOT, "host", "linux", "install.sh");
const LINUX_UNINSTALL = path.join(ROOT, "host", "linux", "uninstall.sh");
const macDest = (home) => path.join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts");
const linuxManifest = (home) => path.join(home, ".mozilla", "native-messaging-hosts", "com.williamricchiuti.batterytheme.json");
const linuxHelper = (home) => path.join(home, ".local", "share", "battery-theme", "battery-host.sh");
const newHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "bt-home-"));

test("installers refuse to write through a planted symlink, and the link target is untouched", () => {
  for (const [script, target] of [
    [MAC_INSTALL, (h) => path.join(macDest(h), "com.williamricchiuti.batterytheme.json")],
    [MAC_INSTALL, (h) => path.join(macDest(h), "battery-host.sh")],
    [LINUX_INSTALL, linuxManifest],
    [LINUX_INSTALL, linuxHelper],
  ]) {
    const home = newHome();
    const victim = path.join(home, "victim.txt");
    fs.writeFileSync(victim, "precious");
    fs.mkdirSync(path.dirname(target(home)), { recursive: true });
    fs.symlinkSync(victim, target(home));
    const r = run(script, home);
    assert.strictEqual(r.status, 1, `${path.basename(path.dirname(script))}: refuses (${target(home)})`);
    assert.match(r.stderr, /not installed by Address Bar Battery/);
    assert.strictEqual(read(victim), "precious", "the file behind the link is untouched");
    assert.ok(fs.lstatSync(target(home)).isSymbolicLink(), "the link itself is left as it was");
  }
});

test("installers refuse to replace someone else's file of the same name", () => {
  const home = newHome();
  fs.mkdirSync(macDest(home), { recursive: true });
  const theirs = path.join(macDest(home), "battery-host.sh");
  fs.writeFileSync(theirs, "#!/bin/sh\n# another app's helper\n");
  const r = run(MAC_INSTALL, home);
  assert.strictEqual(r.status, 1);
  assert.strictEqual(read(theirs), "#!/bin/sh\n# another app's helper\n");
  assert.ok(!fs.existsSync(path.join(macDest(home), "com.williamricchiuti.batterytheme.json")), "nothing half-installed");
});

test("updating replaces our files in one step (new inode), including the oldest helper version", () => {
  const home = newHome();
  fs.mkdirSync(macDest(home), { recursive: true });
  // The very first helper (before the reliability rework) said "Native
  // Messaging Host" with capitals; it must still be recognised as ours.
  const helper = path.join(macDest(home), "battery-host.sh");
  fs.writeFileSync(helper, "#!/bin/bash\n# Battery Theme Native Messaging Host for macOS\necho old\n");
  const before = fs.statSync(helper).ino;
  assert.strictEqual(run(MAC_INSTALL, home).status, 0);
  assert.strictEqual(read(helper), read(path.join(ROOT, "host", "mac", "battery-host.sh")));
  assert.notStrictEqual(fs.statSync(helper).ino, before, "a running helper keeps its own copy");
  assert.strictEqual(fs.statSync(helper).mode & 0o777, 0o755);
  assert.strictEqual(fs.statSync(path.join(macDest(home), "com.williamricchiuti.batterytheme.json")).mode & 0o777, 0o644);
  assert.deepStrictEqual(fs.readdirSync(macDest(home)).filter((f) => f.startsWith(".battery-theme")), [], "no temporary files left");
  // And again, over our own new files.
  assert.strictEqual(run(MAC_INSTALL, home).status, 0);
});

test("uninstallers remove only our own files and leave look-alikes and links alone", () => {
  const home = newHome();
  fs.mkdirSync(macDest(home), { recursive: true });
  const theirs = path.join(macDest(home), "battery-host.sh");
  fs.writeFileSync(theirs, "#!/bin/sh\n# another app's helper\n");
  const r = run(MAC_UNINSTALL, home);
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /Left alone/);
  assert.ok(fs.existsSync(theirs));

  const other = newHome();
  fs.mkdirSync(path.dirname(linuxHelper(other)), { recursive: true });
  fs.writeFileSync(linuxHelper(other), "#!/bin/sh\n# another app's helper\n");
  const l = run(LINUX_UNINSTALL, other);
  assert.strictEqual(l.status, 0);
  assert.match(l.stdout, /Left alone/);
  assert.ok(fs.existsSync(linuxHelper(other)), "the Linux uninstaller spares it too");

  const lhome = newHome();
  assert.strictEqual(run(LINUX_INSTALL, lhome).status, 0);
  const victim = path.join(lhome, "victim.txt");
  fs.writeFileSync(victim, "precious");
  fs.rmSync(linuxManifest(lhome));
  fs.symlinkSync(victim, linuxManifest(lhome));
  assert.strictEqual(run(LINUX_UNINSTALL, lhome).status, 0);
  assert.ok(fs.lstatSync(linuxManifest(lhome)).isSymbolicLink(), "the link is not removed");
  assert.strictEqual(read(victim), "precious");
  assert.ok(!fs.existsSync(linuxHelper(lhome)), "our own helper is removed");
});

test("Linux uninstall finds the helper even when XDG_DATA_HOME is not what it was at install time", () => {
  for (const folder of ["data", 'my "odd" data']) {
    const home = newHome();
    const data = path.join(home, folder);
    const env = { PATH: process.env.PATH, HOME: home };
    const bash = (script, extra) => spawnSync("/bin/bash", [script], { env: { ...env, ...extra }, encoding: "utf8" });
    assert.strictEqual(bash(LINUX_INSTALL, { XDG_DATA_HOME: data }).status, 0);
    const helper = path.join(data, "battery-theme", "battery-host.sh");
    assert.ok(fs.existsSync(helper));
    assert.strictEqual(bash(LINUX_UNINSTALL).status, 0);
    assert.ok(!fs.existsSync(path.dirname(helper)), `${folder}: helper and its folder are gone`);
    assert.ok(!fs.existsSync(linuxManifest(home)));
  }
  // Installed twice, to two places: both go.
  const home = newHome(), other = path.join(home, "data");
  const bash = (script, extra) => spawnSync("/bin/bash", [script], { env: { PATH: process.env.PATH, HOME: home, ...extra } });
  bash(LINUX_INSTALL);
  bash(LINUX_INSTALL, { XDG_DATA_HOME: other });
  bash(LINUX_UNINSTALL);
  for (const d of [other, path.join(home, ".local", "share")]) assert.ok(!fs.existsSync(path.join(d, "battery-theme")), d);
});

test("on a computer without a battery the installers say so", () => {
  const sysfs = fs.mkdtempSync(path.join(os.tmpdir(), "bt-sysfs-"));
  const pmset = fs.mkdtempSync(path.join(os.tmpdir(), "bt-test-"));
  fs.writeFileSync(path.join(pmset, "batt"), "Now drawing from 'AC Power'\n");
  fs.writeFileSync(path.join(pmset, "lowpower"), "0");
  for (const script of [LINUX_INSTALL, MAC_INSTALL]) {
    const r = spawnSync("/bin/bash", [script], {
      env: { PATH: `${path.join(__dirname, "fake-bin")}:${process.env.PATH}`, HOME: newHome(), BATTERY_THEME_SYSFS: sysfs, FAKE_DIR: pmset },
      encoding: "utf8",
    });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /this computer reports no battery/);
    assert.doesNotMatch(r.stdout, /reads the battery/);
  }
});

test("installers run the installed helper as a check, and fail when it is broken", () => {
  const home = newHome();
  const r = run(MAC_INSTALL, home);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Check: the helper runs/);

  // A copy of the installer next to a helper that does not work.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bt-broken-"));
  fs.copyFileSync(LINUX_INSTALL, path.join(dir, "install.sh"));
  fs.writeFileSync(path.join(dir, "battery-host.sh"), "#!/bin/bash\n# Battery Theme native messaging host (broken)\nexit 7\n");
  const b = run(path.join(dir, "install.sh"), newHome());
  assert.strictEqual(b.status, 1);
  assert.match(b.stderr, /Check failed/);
});

test("install.sh piped from curl stops, writing nothing, when a download does not match its checksums", () => {
  const home = newHome();
  const mirror = fs.mkdtempSync(path.join(os.tmpdir(), "bt-mirror-"));
  fs.cpSync(path.join(ROOT, "host"), path.join(mirror, "host"), { recursive: true });
  fs.appendFileSync(path.join(mirror, "host", "mac", "battery-host.sh"), "\n# changed after the installer was released\n");
  const r = spawnSync("/bin/bash", ["-s"], {
    input: withBlock(read(path.join(ROOT, "install.sh")), "tree"),
    cwd: home,
    env: { PATH: process.env.PATH, HOME: home, BATTERY_THEME_OS: "Darwin", BATTERY_THEME_BASE_URL: `file://${mirror}` },
    encoding: "utf8",
  });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /does not match this installer/);
  assert.ok(!fs.existsSync(macDest(home)), "nothing was installed");
});

// A folder with one fake command in it, to put first on PATH.
function fakeCommand(name, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bt-bin-"));
  fs.writeFileSync(path.join(dir, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  return `${dir}:${process.env.PATH}`;
}
const LINUX_FILES = (home) => [path.join(home, ".local", "share", "battery-theme", "battery-host.sh"), linuxManifest(home)];

test("every installer and uninstaller refuses to run through sudo and touches nothing", () => {
  const PATH = fakeCommand("id", "echo 0");
  for (const script of [path.join(ROOT, "install.sh"), MAC_INSTALL, MAC_UNINSTALL, LINUX_INSTALL, LINUX_UNINSTALL]) {
    const home = newHome();
    const r = spawnSync("/bin/bash", [script], { env: { PATH, HOME: home, SUDO_USER: "someone" }, encoding: "utf8" });
    assert.strictEqual(r.status, 1, script);
    assert.match(r.stderr, /without sudo/);
    assert.deepStrictEqual(fs.readdirSync(home), []);
  }
});

test("uninstall says so, and fails, when a file cannot be removed", () => {
  const PATH = fakeCommand("rm", "exit 1");
  for (const [inst, un] of [[MAC_INSTALL, MAC_UNINSTALL], [LINUX_INSTALL, LINUX_UNINSTALL]]) {
    const home = newHome();
    assert.strictEqual(run(inst, home).status, 0);
    const r = spawnSync("/bin/bash", [un], { env: { ...process.env, PATH, HOME: home }, encoding: "utf8" });
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /Could not remove/);
    assert.doesNotMatch(r.stdout, /Removed|Done/);
  }
});

test("someone else's file is still noticed when the home folder has a colon in its name", () => {
  for (const [script, target] of [
    [MAC_INSTALL, (h) => path.join(macDest(h), "battery-host.sh")],
    [LINUX_INSTALL, (h) => LINUX_FILES(h)[0]],
  ]) {
    const home = path.join(newHome(), "a:b");
    fs.mkdirSync(path.dirname(target(home)), { recursive: true });
    fs.writeFileSync(target(home), "mine\n");
    const r = run(script, home);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /already exists/);
    assert.strictEqual(read(target(home)), "mine\n");
  }
});

test("install.sh cut short at any point in its download runs nothing", () => {
  const text = read(path.join(ROOT, "install.sh"));
  const cuts = [text.indexOf("main() {") + 400, text.indexOf('bash "$tmp/$script"') + 20, text.lastIndexOf("{ main") - 1, text.lastIndexOf("main") + 4, text.lastIndexOf("}")];
  for (const cut of cuts) {
    const home = newHome();
    const r = spawnSync("/bin/bash", ["-s", "--", "--uninstall"], {
      input: text.slice(0, cut), cwd: home, encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: home, BATTERY_THEME_OS: "Linux", BATTERY_THEME_BASE_URL: "file:///nonexistent" },
    });
    assert.doesNotMatch(r.stdout + r.stderr, /Could not download|Usage/, `cut at ${cut}`);
    assert.deepStrictEqual(fs.readdirSync(home), []);
  }
});

test("Linux: a relative or a Snap app's XDG_DATA_HOME is not used; a helper an earlier version put there is found", () => {
  const home = newHome();
  const snap = path.join(home, "snap", "code", "123", ".local", "share");
  const bash = (script, XDG_DATA_HOME) =>
    spawnSync("/bin/bash", [script], { cwd: home, env: { PATH: process.env.PATH, HOME: home, XDG_DATA_HOME }, encoding: "utf8" });
  for (const value of ["relative/data", snap]) {
    assert.strictEqual(bash(LINUX_INSTALL, value).status, 0);
    assert.strictEqual(JSON.parse(read(linuxManifest(home))).path, LINUX_FILES(home)[0]);
    assert.ok(!fs.existsSync(path.resolve(home, value, "battery-theme")));
    const old = path.resolve(home, value, "battery-theme", "battery-host.sh");
    fs.mkdirSync(path.dirname(old), { recursive: true });
    fs.copyFileSync(LINUX_FILES(home)[0], old);
    assert.strictEqual(bash(LINUX_UNINSTALL, value).status, 0);
    for (const f of [old, ...LINUX_FILES(home)]) assert.ok(!fs.existsSync(f), f);
  }
});

// One profile whose userChrome.css holds `text` (a string or bytes).
function profileWith(text) {
  const { home, chrome } = fakeHome([{ dir: "p.default-release" }]);
  const dir = chrome("p.default-release"), file = path.join(dir, "userChrome.css");
  fs.mkdirSync(dir, { recursive: true });
  if (text !== undefined) fs.writeFileSync(file, text);
  return { home, dir, file };
}

test("a userChrome.css that is a link: the file behind it is changed, the link and the permissions stay", () => {
  const { home, dir, file } = profileWith();
  const real = path.join(home, "dotfiles.css");
  fs.writeFileSync(real, "a{}\n", { mode: 0o640 });
  fs.symlinkSync(real, file);
  assert.strictEqual(run(USERCHROME, home).status, 0);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.strictEqual(read(real), IMPORT + "\na{}\n");
  assert.strictEqual(fs.statSync(real).mode & 0o777, 0o640);
  assert.strictEqual(run(USERCHROME, home, ["--uninstall"]).status, 0);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.strictEqual(read(real), "a{}\n");
  const b = backups(dir);
  assert.strictEqual(b.length, 2, "two backups, even within one second");
  assert.ok(b.some((f) => read(path.join(dir, f)) === "a{}\n"));
});

test("a dangling userChrome.css link, or a linked battery-theme.css, stops the install with nothing written", () => {
  const a = profileWith();
  fs.symlinkSync(path.join(a.home, "missing.css"), a.file);
  let r = run(USERCHROME, a.home);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /does not exist/);
  assert.deepStrictEqual(fs.readdirSync(a.dir), ["userChrome.css"]);
  const b = profileWith("a{}\n");
  fs.writeFileSync(path.join(b.home, "mine.css"), "mine\n");
  fs.symlinkSync(path.join(b.home, "mine.css"), path.join(b.dir, "battery-theme.css"));
  r = run(USERCHROME, b.home);
  assert.strictEqual(r.status, 1);
  assert.strictEqual(read(path.join(b.home, "mine.css")), "mine\n");
  assert.strictEqual(read(b.file), "a{}\n");
});

test("uninstall removes only the import lines this project gave out", () => {
  const keep = '/* battery-theme.css is nice */\r\n@import url("battery-theme.css");\r\n/*\r\n@import "battery-theme.css";\r\n*/\r\n.x { color: red }\r\n';
  const { home, file } = profileWith(
    `${IMPORT}\r\n@import "battery-theme.css"; /* Battery Theme */\n@import "battery-theme.css";\r\n${keep}`);
  const r = run(USERCHROME, home, ["--uninstall"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(read(file), keep);
  assert.match(r.stdout, /still imports/);
});

test("a commented-out import does not count as installed; a byte order mark stays first", () => {
  for (const text of ['/* @import "battery-theme.css"; */\na{}\n', '/*\n@import "battery-theme.css";\n*/\n']) {
    const { home, file } = profileWith(text);
    assert.strictEqual(run(USERCHROME, home).status, 0);
    assert.strictEqual(read(file), IMPORT + "\n" + text);
  }
  const own = profileWith('@import url(battery-theme.css);\n');
  assert.strictEqual(run(USERCHROME, own.home).status, 0);
  assert.strictEqual(read(own.file), '@import url(battery-theme.css);\n', "an import of the user's own is enough");
  const bom = profileWith("\ufeffa{content:'\u00e9'}\n");
  assert.strictEqual(run(USERCHROME, bom.home).status, 0);
  assert.strictEqual(read(bom.file), `\ufeff${IMPORT}\na{content:'\u00e9'}\n`);
  assert.strictEqual(run(USERCHROME, bom.home, ["--uninstall"]).status, 0);
  assert.strictEqual(read(bom.file), "\ufeffa{content:'\u00e9'}\n");
});

test("tab outlines: install and uninstall leave userChrome.css as it was, byte for byte", () => {
  const { home, chrome } = fakeHome([{ dir: "abc.default-release" }]);
  const file = path.join(chrome("abc.default-release"), "userChrome.css");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const text of ["a{}", "a{}\n", "\ufeffa{}", "\ufeffa{}\r\nb{}\r\n", "\n\na{}"]) {
    fs.writeFileSync(file, text);
    assert.strictEqual(run(USERCHROME, home).status, 0);
    assert.strictEqual(run(USERCHROME, home, ["--uninstall"]).status, 0);
    assert.strictEqual(fs.readFileSync(file, "utf8"), text, JSON.stringify(text));
  }
  fs.rmSync(file); // made by the installer: gone again afterwards
  run(USERCHROME, home);
  run(USERCHROME, home, ["--uninstall"]);
  assert.ok(!fs.existsSync(file));
});

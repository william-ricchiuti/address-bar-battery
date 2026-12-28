// Address Bar Battery — helper install instructions, shared by the popup and the
// setup page. Paths and commands here must match host/*/install.* exactly
// (test/package.test.js checks the file names against the installers).
(function (root) {
  "use strict";
  const REPO = "https://github.com/william-ricchiuti/address-bar-battery";
  // The release tag, not main: the helper an install gets is the one released
  // with this version (test/release-pin.test.js).
  const TAG = "v2.0.0";
  const RAW = `https://raw.githubusercontent.com/william-ricchiuti/address-bar-battery/${TAG}`;
  const HOST = "com.williamricchiuti.batterytheme";
  const SHELL_DOES = "The install command downloads three small scripts from this project on GitHub and checks each against a checksum built into the installer; no administrator password is needed.";
  const SHELL_UPDATE = "Run the same install command again. It only replaces its own files, and a running helper keeps going until Firefox restarts it.";
  const CHECK_LINE = "Read the last line in the terminal that starts with \u201cCheck\u201d. It says whether the helper works.";
  const RESTART = "Quit Firefox completely and open it again.";
  root.BatteryHelp = {
    repoUrl: REPO,
    why: "Firefox doesn't let extensions read the battery, so Address Bar Battery uses a small helper script on this computer.",
    // Keyed by runtime.getPlatformInfo().os; any other system gets the shell installer (linux).
    // `does` says what the command does, before the user runs it. `tips` are
    // shown when checking again keeps failing. `copy: false`: the command is a
    // path inside the ZIP, of no use on the clipboard.
    install: {
      mac: {
        how: "Paste this into Terminal:",
        command: `curl -fsSL ${RAW}/install.sh | bash`,
        does: SHELL_DOES,
        update: SHELL_UPDATE,
        tips: [CHECK_LINE, RESTART],
        uninstall: `curl -fsSL ${RAW}/install.sh | bash -s -- --uninstall`,
        files: [
          `~/Library/Application Support/Mozilla/NativeMessagingHosts/battery-host.sh (the helper)`,
          `~/Library/Application Support/Mozilla/NativeMessagingHosts/${HOST}.json (tells Firefox where it is)`,
        ],
      },
      linux: {
        how: "Paste this into a terminal:",
        command: `curl -fsSL ${RAW}/install.sh | bash`,
        does: SHELL_DOES,
        update: SHELL_UPDATE,
        tips: [
          CHECK_LINE,
          "Firefox from the Snap store may ask for permission to run the helper: allow it. If it never asks, use Firefox from mozilla.org.",
          RESTART,
        ],
        uninstall: `curl -fsSL ${RAW}/install.sh | bash -s -- --uninstall`,
        files: [
          "~/.local/share/battery-theme/battery-host.sh (the helper)",
          `~/.mozilla/native-messaging-hosts/${HOST}.json (tells Firefox where it is)`,
          `With a Flatpak Firefox, a second copy of both in ~/.var/app/org.mozilla.firefox/.mozilla/native-messaging-hosts/`,
        ],
      },
      win: {
        how: "Windows support is experimental. Download the ZIP for this version. Right-click it, choose Properties, tick Unblock and press OK. Extract it, open the folder host\\windows inside it, and double-click install.bat:",
        zip: `${REPO}/archive/refs/tags/${TAG}.zip`,
        command: "host\\windows\\install.bat",
        copy: false,
        after: "Windows may show a SmartScreen warning, because the file is not signed.",
        does: "It copies three files from that folder to your user folder and adds one registry entry; no administrator password is needed. It has never been run on a real Windows machine.",
        update: "Download the ZIP for the new version, unblock and extract it, and double-click install.bat again. It only replaces its own files, and a running helper keeps going until Firefox restarts it.",
        tips: ["Read the last lines in the installer's window. They say whether it finished.", RESTART],
        uninstall: "host\\windows\\uninstall.bat",
        files: [
          "%LOCALAPPDATA%\\battery-theme\\battery-host.ps1 and battery-host.bat (the helper)",
          `%LOCALAPPDATA%\\battery-theme\\${HOST}.json (tells Firefox where it is)`,
          `Registry: HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${HOST}`,
        ],
      },
    },
    forPlatform(os) {
      return this.install[os] || this.install.linux;
    },
  };
})(typeof globalThis !== "undefined" ? globalThis : this);

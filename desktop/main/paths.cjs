"use strict";
// Where the desktop app finds what it needs, without Electron (tests/unit/desktop-paths.mjs holds it to src/shared/user-directory.mjs):
// Gallery's data folder, the app's own files in it, and what the app carries beside itself (the package, its Node, the command).
const os = require("node:os");
const path = require("node:path");

/**
 * Where Gallery keeps what belongs to the machine: the rule of src/shared/user-directory.mjs's userDirectory("data") (kept apart
 * because the main process is CommonJS and ships in app.asar). GALLERY_DATA_DIR when set; else %LOCALAPPDATA%\gallery on Windows,
 * ~/Library/Application Support/gallery on macOS, $XDG_STATE_HOME/gallery (~/.local/state/gallery) elsewhere.
 */
function dataDirectory({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  if (env.GALLERY_DATA_DIR) return path.resolve(env.GALLERY_DATA_DIR);
  if (platform === "win32") return path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "gallery");
  if (platform === "darwin") return path.join(home, "Library", "Application Support", "gallery");
  return path.join(env.XDG_STATE_HOME || path.join(home, ".local", "state"), "gallery");
}

/**
 * The app's own files in the data folder: `desktop/` is Chromium's userData (Local Storage, the editor's crash buffer, caches;
 * never %APPDATA%\Gallery, which on macOS would be the data folder itself) and holds window.json, window-mini.json (where the small
 * window was: windows.cjs, 0.5.2), desktop.json and session.json (the windows' tabs kept across a restart: session.cjs); the log is
 * logs/desktop.log beside the server's.
 */
function appFiles(data) {
  const desktop = path.join(data, "desktop");
  return {
    userData: desktop,
    window: path.join(desktop, "window.json"),
    miniWindow: path.join(desktop, "window-mini.json"),
    state: path.join(desktop, "desktop.json"),
    session: path.join(desktop, "session.json"),
    launcher: path.join(desktop, "gallery-launch.js"),
    log: path.join(data, "logs", "desktop.log"),
  };
}

/**
 * What the app carries: resources/ when installed (`resourcesPath`), desktop/stage/ when run from a checkout (`electron desktop`):
 * `gallery/` (the npm package's files), `node/` (the official Node: node.exe, bin/node on macOS), `bin/` (the command for Agents;
 * only installed). `node` and `cli` are what every `gallery` the app runs is run with.
 */
function carried({ packaged, resourcesPath, desktopDirectory, platform = process.platform }) {
  const root = packaged ? resourcesPath : path.join(desktopDirectory, "stage");
  return {
    root,
    node: path.join(root, "node", platform === "win32" ? "node.exe" : path.join("bin", "node")),
    cli: path.join(root, "gallery", "bin", "gallery.mjs"),
    bin: packaged ? path.join(root, "bin") : path.join(desktopDirectory, "bin"),
  };
}

// Only the installed app's own launcher. This never looks up or runs a command on PATH.
function skillCommand(own, { platform = process.platform, exists = require("node:fs").existsSync } = {}) {
  const win = platform === "win32";
  const join = win ? path.win32.join : path.posix.join;
  const file = join(own.bin, win ? "gallery.cmd" : "gallery");
  const parts = exists(file) ? [file] : [own.node, own.cli];
  if (parts.some(part => !exists(part) || /[\r\n`]/.test(part))) return null;
  // Use PowerShell's call operator for a quoted Windows executable, POSIX quoting on macOS.
  const quote = word => /^[\w.:\\/-]+$/.test(word) ? word :
    "'" + word.replaceAll("'", win ? "''" : "'\\''") + "'";
  const command = parts.map(quote).join(" ");
  return win && command.startsWith("'") ? "& " + command : command;
}

module.exports = { dataDirectory, appFiles, carried, skillCommand };

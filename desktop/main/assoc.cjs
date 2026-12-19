"use strict";
// 设置 › 默认打开方式… in the desktop app's window (docs/desktop.md "Opening files from the system", FA5 of the file-association plan):
// the card the workbench shows says whether this app is one of the programs the system offers for Gallery's files (the installer
// registered it: Windows's 打开方式 and 默认应用 lists; the package's Info.plist: Finder's 打开方式), which files, and where the
// person makes it the default. Reading only, and opening one page of the system's settings: Gallery never writes a default program,
// never touches Windows's own record of a person's choice of one, and never writes the registry at all (the installer's helper does,
// as a candidate only: desktop/nsis/gallery-installer.ps1). The workbench asks through the preload's `fileTypes(language)` and
// `openDefaultApps()`; nothing here touches a window. registerAssoc is what index.cjs calls, once, after Electron is ready.
const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");

/** The IPC channels of window.galleryDesktop.fileTypes and openDefaultApps (the preload invokes them by these names). */
const FILE_TYPES_CHANNEL = "desktop:file-types";
const DEFAULT_APPS_CHANNEL = "desktop:open-default-apps";
/** The name the installer's helper registers Gallery by (`RegisteredApplications`' value, `HeycysGallery\Capabilities`): the system's 默认应用 page lists Gallery by it. */
const APP_KEY = "HeycysGallery";
/** The page of Windows's Settings that lists Gallery's file types (an older Windows that does not know the parameter opens 默认应用). A constant: no page gives it. */
const SETTINGS_URI = `ms-settings:defaultapps?registeredAppUser=${APP_KEY}`;
/** How long `reg.exe` is waited for. */
const REG_TIMEOUT = 5000;

/** The extensions the app is offered for, as desktop/main/file-types.json lists them: [{ ext, progId, names: { zh, en } }], or [] when it is not that. */
function readTypes(file = path.join(__dirname, "file-types.json")) {
  try {
    const list = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(list)) return [];
    return list.filter((one) => one && typeof one.ext === "string" && /^\.[a-z0-9]+$/.test(one.ext) && one.names && typeof one.names === "object");
  } catch {
    return [];
  }
}

/** "zh" for any Chinese (zh, zh-CN…), "en" for the rest: the two languages the types are named in. */
const languageOf = (language) => (typeof language === "string" && /^zh/i.test(language.trim()) ? "zh" : "en");

/** What the card lists: [{ ext, name }] with each type's name in `language`. */
function typesIn(types, language) {
  const which = languageOf(language);
  return types.map((one) => ({ ext: one.ext, name: String(one.names[which] ?? one.names.en ?? one.names.zh ?? one.ext) }));
}

/**
 * The value `reg.exe query <key> /v HeycysGallery` printed, or null (no such line). The line is `    HeycysGallery    REG_SZ    <value>` under
 * a line naming the key; a value of another kind than a string is none that is Gallery's.
 */
function registeredValue(output) {
  for (const line of String(output ?? "").split(/\r?\n/)) {
    const found = /^\s*HeycysGallery\s+REG_(?:SZ|EXPAND_SZ)\s+(.*?)\s*$/i.exec(line);
    if (found) return found[1];
  }
  return null;
}

/**
 * Whether `value` (what RegisteredApplications says Gallery's capabilities are) is where the installer's helper puts them under
 * HKCU\<root>: `Software\HeycysGallery\Capabilities`, whatever its case (`root` is another key only for a test's own).
 */
function namesCapabilities(value, root = "Software") {
  const wanted = `${String(root).replace(/^\\+|\\+$/g, "")}\\${APP_KEY}\\Capabilities`;
  return typeof value === "string" && value.replace(/\\+$/, "").toLowerCase() === wanted.toLowerCase();
}

/**
 * Whether Gallery is registered in this person's RegisteredApplications: true, false (not there, or naming something else), or null
 * (reg.exe could not be asked: it did not answer, or answered something that is neither). Only reads: `reg.exe query`, by its whole path
 * (never searched for on PATH), the one key.
 */
function queryRegistered({ execFile = childProcess.execFile, root = "Software", systemRoot = process.env.SystemRoot || "C:\\Windows", timeout = REG_TIMEOUT } = {}) {
  const reg = path.win32.join(systemRoot, "System32", "reg.exe");
  const key = `HKCU\\${root}\\RegisteredApplications`;
  return new Promise((resolve) => {
    try {
      execFile(reg, ["query", key, "/v", APP_KEY], { windowsHide: true, timeout, encoding: "utf8" }, (error, stdout) => {
        if (!error) return resolve(namesCapabilities(registeredValue(stdout), root));
        // reg.exe ends with 1 when the key or the value is not there: not registered. Anything else (no reg.exe, it did not answer): unknown.
        resolve(error.code === 1 ? false : null);
      });
    } catch {
      resolve(null);
    }
  });
}

/**
 * What the card shows of this system, from facts the caller read: { platform, registered: true | false | null, types: [{ ext, name }],
 * canOpenSettings }. `registered` is whether this app is among the programs the system offers for the types: Windows, the helper's
 * registration (`registered` is what queryRegistered said; an app run from source is none that was installed, whatever an install
 * elsewhere on this computer registered: false); macOS, the package's own Info.plist, so an installed app is, one run from source is
 * not; any other system, null (nothing is registered there). `canOpenSettings`: a page of the settings to open (Windows, unless it is
 * known that nothing is registered: the page lists what is).
 */
function describe({ platform, packaged, registered, types, language }) {
  let there = null;
  if (platform === "win32") there = packaged ? registered ?? null : false;
  else if (platform === "darwin") there = Boolean(packaged);
  return { platform, registered: there, types: typesIn(types, language), canOpenSettings: platform === "win32" && there !== false };
}

/**
 * The app's side of the card: fileTypes(language) → describe, with the registry asked on Windows for an installed app only;
 * openDefaultApps() → opens SETTINGS_URI in the system's Settings when there is a page to open (never an address a page gives),
 * resolves to whether it was handed over. While testing nothing opens: a line in the log says it would (`assoc: default apps …`).
 * `root` is HKCU's key that holds RegisteredApplications: Software, a test's own key only while testing.
 */
function createAssoc({ platform = process.platform, packaged = false, typesFile, execFile, systemRoot, root = "Software", shell, log = () => {}, test = false } = {}) {
  const types = readTypes(typesFile);
  async function fileTypes(language) {
    const registered = platform === "win32" && packaged ? await queryRegistered({ execFile, root, systemRoot }) : null;
    return describe({ platform, packaged, registered, types, language });
  }
  async function openDefaultApps() {
    const state = await fileTypes("en");
    if (!state.canOpenSettings) {
      log(`assoc: default apps: nothing to open (${platform}, registered ${state.registered})`);
      return false;
    }
    if (test) {
      log(`assoc: default apps ${SETTINGS_URI} (testing: not opened)`);
      return true;
    }
    try {
      await shell.openExternal(SETTINGS_URI);
      log(`assoc: default apps ${SETTINGS_URI}`);
      return true;
    } catch (error) {
      log(`assoc: default apps: ${error.message}`);
      return false;
    }
  }
  return { fileTypes, openDefaultApps };
}

/**
 * Wires the two to the window (what index.cjs calls once, after ready): ipcMain.handle for each channel, answered for a frame
 * `trusted` says is the workbench's (the server's origin, the top frame) and null (fileTypes) or false (openDefaultApps) for any other
 * sender. The page's only argument is the language its card speaks (a string, cut to 16 characters). `platform` and `execFile` are the
 * unit's to give (a system and a reg.exe of its own). Returns the pair createAssoc made.
 */
function registerAssoc({ ipcMain, app, trusted, shell, log, test = false, env = process.env, platform, execFile }) {
  const assoc = createAssoc({ platform, execFile, packaged: app.isPackaged, shell, log, test, root: test && env.GALLERY_INSTALLER_CLASSES_KEY ? String(env.GALLERY_INSTALLER_CLASSES_KEY) : "Software" });
  ipcMain.handle(FILE_TYPES_CHANNEL, (event, language) => (trusted(event) ? assoc.fileTypes(typeof language === "string" ? language.slice(0, 16) : "") : null));
  ipcMain.handle(DEFAULT_APPS_CHANNEL, (event) => (trusted(event) ? assoc.openDefaultApps() : false));
  return assoc;
}

module.exports = { FILE_TYPES_CHANNEL, DEFAULT_APPS_CHANNEL, APP_KEY, SETTINGS_URI, readTypes, languageOf, typesIn, registeredValue, namesCapabilities, queryRegistered, describe, createAssoc, registerAssoc };

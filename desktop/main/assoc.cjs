"use strict";
// 设置 › 文件关联 in the desktop app's window (docs/desktop.md "Opening files from the system", **The settings page**; FA5 of the
// file-association plan, 0.5.2's 4.2): the page the workbench shows says, for each kind of file Gallery is offered for, what opens it
// now (the system's default app), whether this app is among the programs the system offers for it (the installer registered it:
// Windows's 打开方式 and 默认应用 lists; the package's Info.plist: Finder's 打开方式), and how the person changes it. Reading only, and
// opening one page of the system's settings: Gallery never writes a default program, never touches the system's own record of a
// person's choice of one, and never writes the registry at all (the installer's helper does, as a candidate only:
// desktop/nsis/gallery-installer.ps1). The workbench asks through the preload's `fileTypes(language, file)` and `openDefaultApps()`;
// nothing here touches a window. registerAssoc is what index.cjs calls, once, after Electron is ready.
const fs = require("node:fs");
const path = require("node:path");
const childProcess = require("node:child_process");
const { openerOf, watchOpener } = require("./opener.cjs");

/** The IPC channels of window.galleryDesktop.fileTypes and openDefaultApps (the preload invokes them by these names). */
const FILE_TYPES_CHANNEL = "desktop:file-types";
const DEFAULT_APPS_CHANNEL = "desktop:open-default-apps";
/** The name the installer's helper registers Gallery by (`RegisteredApplications`' value, `HeycysGallery\Capabilities`): the system's 默认应用 page lists Gallery by it. */
const APP_KEY = "HeycysGallery";
/** The packaged app's bundle identifier on macOS (electron-builder.yml's appId): how a default app that is Gallery is known there. */
const BUNDLE_ID = "com.heycys.gallery";
/** The page of Windows's Settings that lists Gallery's file types (an older Windows that does not know the parameter opens 默认应用). A constant: no page gives it. */
const SETTINGS_URI = `ms-settings:defaultapps?registeredAppUser=${APP_KEY}`;
/** How long `reg.exe` is waited for. */
const REG_TIMEOUT = 5000;
/** How long the question of the default apps is waited for (Windows PowerShell compiles its helper first: about a second and a half). */
const DEFAULTS_TIMEOUT = 15000;
/** The longest name of an app the page is told (a name is a label: a longer one is cut). */
const MOST_NAME = 120;

/**
 * What Windows is asked, in Windows PowerShell (run with -EncodedCommand: this text is a constant, what changes comes in through the
 * environment, GALLERY_ASSOC_QUERY = { exts, root }). For each extension: the program the shell opens it with now, as the shell itself
 * answers it (shlwapi's AssocQueryString, the same question Explorer asks: the person's choice, else the extension's own program; the
 * name it shows, the program identifier, the executable; ASSOCF_NOFIXUPS, so that asking repairs nothing; ASSOCF_INIT_IGNOREUNKNOWN,
 * so that none is none), and whether Gallery's identifier is named under the extension's OpenWithProgids in HKCU\<root>\Classes (the
 * installer helper's candidate registration). It opens keys to read them and calls nothing that writes.
 */
const WINDOWS_QUERY = String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class GalleryDefaultApps {
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int AssocQueryStringW(int flags, int what, string assoc, string extra, StringBuilder output, ref int size);
  public static string Ask(string ext, int what) {
    int size = 2048; StringBuilder text = new StringBuilder(size);
    int result = AssocQueryStringW(0x20 | 0x100 | 0x400, what, ext, "open", text, ref size);
    return result == 0 ? text.ToString() : "";
  }
}
'@
$query = ConvertFrom-Json -InputObject ([string]$env:GALLERY_ASSOC_QUERY)
$root = [string]$query.root
if ($root -notmatch '^[A-Za-z0-9._-]+(\\[A-Za-z0-9._-]+)*$') { $root = 'Software' }
$hkcu = [Microsoft.Win32.Registry]::CurrentUser
$out = @()
foreach ($each in @($query.exts)) {
  $ext = [string]$each
  if ($ext -cnotmatch '^\.[a-z0-9]{1,16}$') { continue }
  $offered = $false
  $with = $hkcu.OpenSubKey("$root\Classes\$ext\OpenWithProgids")
  if ($with) { try { $offered = $with.GetValueNames() -contains ('HeycysGallery' + $ext) } finally { $with.Close() } }
  $out += [ordered]@{ ext = $ext; name = [GalleryDefaultApps]::Ask($ext, 4); id = [GalleryDefaultApps]::Ask($ext, 20); exe = [GalleryDefaultApps]::Ask($ext, 2); offered = $offered }
}
ConvertTo-Json -InputObject @($out) -Compress
`;

/**
 * What macOS is asked, in JavaScript for Automation (osascript -l JavaScript; the one argument is JSON: { exts, file, bundlePath }).
 * For each extension: the type the system files it under (UTType typeWithFilenameExtension: `.md` and `.markdown` are one type,
 * net.daringfireball.markdown, and so are set together), the app that opens that type now (NSWorkspace
 * URLForApplicationToOpenContentType) and whether Gallery is among the apps that can (URLsForApplicationsToOpenContentType, by its
 * bundle identifier or its own place); for a file, the app that opens that very file (URLForApplicationToOpenURL: a file of its own
 * choice in 显示简介 › 打开方式 says so). Reading only, through the frameworks the system has (macOS 12 and later, as Electron).
 */
const MAC_QUERY = `ObjC.import('AppKit');
ObjC.import('UniformTypeIdentifiers');
function run(argv) {
  const input = JSON.parse(argv[0] || '{}');
  const workspace = $.NSWorkspace.sharedWorkspace;
  const manager = $.NSFileManager.defaultManager;
  const appOf = (url) => {
    if (!url || url.isNil()) return null;
    const where = ObjC.unwrap(url.path) || '';
    const bundle = $.NSBundle.bundleWithURL(url);
    const id = bundle.isNil() ? '' : (ObjC.unwrap(bundle.bundleIdentifier) || '');
    const name = (ObjC.unwrap(manager.displayNameAtPath(where)) || '').replace(/\\.app$/i, '');
    return { name, id, path: where };
  };
  const exts = [];
  for (const ext of input.exts || []) {
    const type = $.UTType.typeWithFilenameExtension(String(ext).replace(/^\\./, ''));
    if (!type || type.isNil()) { exts.push({ ext, type: '', app: null, offered: null }); continue; }
    const app = appOf(workspace.URLForApplicationToOpenContentType(type));
    const all = workspace.URLsForApplicationsToOpenContentType(type);
    let offered = false;
    for (let at = 0; at < all.count; at++) {
      const one = appOf(all.objectAtIndex(at));
      if (one && (one.id === '${BUNDLE_ID}' || (input.bundlePath && one.path === input.bundlePath))) offered = true;
    }
    exts.push({ ext, type: ObjC.unwrap(type.identifier) || '', app, offered });
  }
  let file = null;
  if (input.file) file = { app: appOf(workspace.URLForApplicationToOpenURL($.NSURL.fileURLWithPath(input.file))) };
  return JSON.stringify({ exts, file });
}
`;

/** The extensions the app is offered for, as desktop/main/file-types.json lists them: [{ ext, progId, icon?, names: { zh, en } }], or [] when it is not that. */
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

/** What the page lists: [{ ext, name, icon }] with each type's name in `language` and its document icon's name (the format: "markdown", "csv"…). */
function typesIn(types, language) {
  const which = languageOf(language);
  return types.map((one) => ({ ext: one.ext, name: String(one.names[which] ?? one.names.en ?? one.names.zh ?? one.ext), icon: typeof one.icon === "string" ? one.icon : "" }));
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

/** An app's name as the page is told it: a string with no control characters, trimmed, cut to MOST_NAME; "" for anything else. */
function nameOf(value) {
  if (typeof value !== "string") return "";
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return Array.from(text).slice(0, MOST_NAME).join("");
}

/** Are the two the same file of the disk? (Windows: case, a doubled or forward slash make no difference.) Empty is never the same. */
function samePath(a, b, platform) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  if (platform === "win32") return path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase();
  return path.posix.normalize(a) === path.posix.normalize(b);
}

/**
 * Windows's answer (what WINDOWS_QUERY printed) for the page: { ok, exts: { [ext]: { type, app: { name, gallery } | null, offered } } },
 * or null when it is not that. Each extension is a type of its own (the person's choice is kept by extension). The default app is
 * Gallery when its identifier is one of Gallery's (`HeycysGallery.<…>`, any install) or its executable is this app's (`exe`, or the
 * launcher beside it, opener.cjs: a choice made by browsing to Gallery.exe, or GalleryOpen.exe, in 选择其他应用). A name the shell does
 * not give (an app with none) is the identifier's.
 */
function readWindowsAnswer(stdout, { exts, exe } = {}) {
  let list;
  try {
    list = JSON.parse(String(stdout ?? "").replace(/^\uFEFF/, "").trim());
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const wanted = new Set(exts ?? []);
  const out = {};
  for (const one of list) {
    if (!one || typeof one !== "object" || typeof one.ext !== "string" || !wanted.has(one.ext)) continue;
    const id = typeof one.id === "string" ? one.id : "";
    const shown = nameOf(one.name) || nameOf(id);
    const gallery = /^HeycysGallery\./i.test(id) || samePath(one.exe, exe, "win32") || samePath(one.exe, openerOf(exe), "win32");
    out[one.ext] = { type: one.ext, app: shown || gallery ? { name: shown || "Gallery", gallery } : null, offered: typeof one.offered === "boolean" ? one.offered : null };
  }
  for (const ext of wanted) if (!out[ext]) out[ext] = { type: ext, app: null, offered: null };
  return { ok: true, exts: out };
}

/**
 * macOS's answer (what MAC_QUERY returned) for the page: { ok, exts: { [ext]: { type, app, offered } }, file: { app } | null }, or null
 * when it is not that. `type` is the system's (a uniform type identifier); the default app is Gallery when its bundle identifier is
 * Gallery's or it is this very app (`bundlePath`).
 */
function readMacAnswer(stdout, { exts, bundlePath, file } = {}) {
  let answer;
  try {
    answer = JSON.parse(String(stdout ?? "").trim());
  } catch {
    return null;
  }
  if (!answer || typeof answer !== "object" || !Array.isArray(answer.exts)) return null;
  const appOf = (app) => {
    if (!app || typeof app !== "object") return null;
    const gallery = app.id === BUNDLE_ID || samePath(app.path, bundlePath, "darwin");
    const shown = nameOf(app.name) || nameOf(app.id);
    return shown || gallery ? { name: shown || "Gallery", gallery } : null;
  };
  const wanted = new Set(exts ?? []);
  const out = {};
  for (const one of answer.exts) {
    if (!one || typeof one !== "object" || typeof one.ext !== "string" || !wanted.has(one.ext)) continue;
    out[one.ext] = { type: nameOf(one.type) || one.ext, app: appOf(one.app), offered: typeof one.offered === "boolean" ? one.offered : null };
  }
  for (const ext of wanted) if (!out[ext]) out[ext] = { type: ext, app: null, offered: null };
  const told = file && answer.file && typeof answer.file === "object" ? { app: appOf(answer.file.app) } : null;
  return { ok: true, exts: out, file: told };
}

/** Runs `file` with `args`, resolves to its output (or null: it could not start, did not answer in time, ended with an error). */
function ask(execFile, file, args, options) {
  return new Promise((resolve) => {
    try {
      const child = execFile(file, args, { windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024, ...options }, (error, stdout) => resolve(error ? null : stdout));
      child?.stdin?.end?.();
    } catch {
      resolve(null);
    }
  });
}

/**
 * What the system says of the default apps now: Windows (`powershell.exe` by its whole path, WINDOWS_QUERY) or macOS (`osascript`,
 * MAC_QUERY); { ok: false } when it could not be asked or answered something else; null on any other system (nothing to ask).
 */
async function queryDefaults({ platform, exts, file = null, execFile = childProcess.execFile, root = "Software", systemRoot = process.env.SystemRoot || "C:\\Windows", exe = "", bundlePath = "", timeout = DEFAULTS_TIMEOUT }) {
  if (platform === "win32") {
    const shell = path.win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const encoded = Buffer.from(WINDOWS_QUERY, "utf16le").toString("base64");
    const env = { ...process.env, GALLERY_ASSOC_QUERY: JSON.stringify({ exts, root }) };
    const stdout = await ask(execFile, shell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { env, timeout });
    return (stdout !== null && readWindowsAnswer(stdout, { exts, exe })) || { ok: false, exts: {} };
  }
  if (platform === "darwin") {
    const stdout = await ask(execFile, "/usr/bin/osascript", ["-l", "JavaScript", "-e", MAC_QUERY, JSON.stringify({ exts, file, bundlePath })], { timeout });
    return (stdout !== null && readMacAnswer(stdout, { exts, bundlePath, file })) || { ok: false, exts: {}, file: null };
  }
  return null;
}

/**
 * The file the page asks about (the one open in its active tab, for macOS's choice of one file's own app): { path, name, ext } of a
 * whole path, of a type of the list, with nothing odd in it; null for anything else. Only macOS keeps a choice for one file (Windows
 * keeps it by extension). A path is read as macOS writes one; one written as Windows writes it is read so too (a test's, on Windows).
 */
function fileAsked(value, { platform, types }) {
  if (platform !== "darwin" || typeof value !== "string" || !value || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) return null;
  const kind = path.posix.isAbsolute(value) ? path.posix : path.win32.isAbsolute(value) ? path.win32 : null;
  if (!kind) return null;
  const name = kind.basename(value);
  const ext = kind.extname(name).toLowerCase();
  return types.some((one) => one.ext === ext) ? { path: value, name, ext } : null;
}

/**
 * What the page shows of this system, from facts the caller read: { platform, registered: true | false | null, types: [{ ext, name,
 * icon }], canOpenSettings, defaults }. `registered` is whether this app is among the programs the system offers for the types:
 * Windows, the helper's registration (`registered` is what queryRegistered said; an app run from source is none that was installed,
 * whatever an install elsewhere on this computer registered: false); macOS, the package's own Info.plist, so an installed app is, one
 * run from source is not; any other system, null (nothing is registered there). `canOpenSettings`: a page of the settings to open
 * (Windows, unless it is known that nothing is registered: the page lists what is). `defaults`: what the system said of the default
 * apps (queryDefaults), null where nothing was asked; its `file`, the file asked about (fileAsked), by name.
 */
function describe({ platform, packaged, registered, types, language, defaults = null, file = null }) {
  let there = null;
  if (platform === "win32") there = packaged ? registered ?? null : false;
  else if (platform === "darwin") there = Boolean(packaged);
  const told = defaults ? { ok: Boolean(defaults.ok), exts: defaults.exts ?? {}, file: file && defaults.file ? { name: file.name, ext: file.ext, app: defaults.file.app ?? null } : null } : null;
  return { platform, registered: there, types: typesIn(types, language), canOpenSettings: platform === "win32" && there !== false, defaults: told };
}

/**
 * The app's side of the page: fileTypes(language, file) → describe, with the registry asked on Windows for an installed app only and
 * the default apps asked on Windows and macOS (one question at a time: one asked while another is on its way waits for that one's
 * answer); openDefaultApps() → opens SETTINGS_URI in the system's Settings when there is a page to open (never an address a page
 * gives), resolves to whether it was handed over. While testing nothing opens: a line in the log says it would (`assoc: default apps …`).
 * `root` is HKCU's key that holds RegisteredApplications and the Classes Gallery registers in: Software, a test's own key only while
 * testing. `exe` (Windows) and `bundlePath` (macOS) are this app's own place, for a default app that is this very Gallery.
 */
function createAssoc({ platform = process.platform, packaged = false, typesFile, execFile, systemRoot, root = "Software", exe = "", bundlePath = "", shell, log = () => {}, test = false } = {}) {
  const types = readTypes(typesFile);
  const exts = types.map((one) => one.ext);
  const asking = new Map();
  const defaultsFor = (file) => {
    const key = file?.path ?? "";
    if (!asking.has(key)) {
      asking.set(key, queryDefaults({ platform, exts, file: file?.path ?? null, execFile, root, systemRoot, exe, bundlePath }).finally(() => asking.delete(key)));
    }
    return asking.get(key);
  };
  async function fileTypes(language, file) {
    const asked = fileAsked(file, { platform, types });
    const [registered, defaults] = await Promise.all([
      platform === "win32" && packaged ? queryRegistered({ execFile, root, systemRoot }) : null,
      exts.length ? defaultsFor(asked) : null,
    ]);
    return describe({ platform, packaged, registered, types, language, defaults, file: asked });
  }
  async function openDefaultApps() {
    const registered = platform === "win32" && packaged ? await queryRegistered({ execFile, root, systemRoot }) : null;
    const state = describe({ platform, packaged, registered, types, language: "en" });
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

/** This app's bundle (macOS: …/Gallery.app, three folders above the executable), or "" when it is not inside one. */
function bundleOf(executable) {
  const bundle = path.posix.resolve(executable, "..", "..", "..");
  return /\.app$/i.test(bundle) ? bundle : "";
}

/**
 * Wires the two to the window (what index.cjs calls once, after ready): ipcMain.handle for each channel, answered for a frame
 * `trusted` says is the workbench's (the server's origin, the top frame) and null (fileTypes) or false (openDefaultApps) for any other
 * sender. The page's arguments are the language its page speaks (a string, cut to 16 characters) and the file its active tab shows (a
 * whole path, read on macOS only, fileAsked). `platform` and `execFile` are the unit's to give (a system and programs of its own).
 * Returns the pair createAssoc made. An installed app on Windows also looks, once and a little later, whether the launcher its file types
 * run is still there (opener.cjs watchOpener).
 */
function registerAssoc({ ipcMain, app, trusted, shell, log, test = false, env = process.env, platform = process.platform, execFile }) {
  const executable = typeof app.getPath === "function" ? app.getPath("exe") : process.execPath;
  const root = test && env.GALLERY_INSTALLER_CLASSES_KEY ? String(env.GALLERY_INSTALLER_CLASSES_KEY) : "Software";
  if (typeof app.getPath === "function") watchOpener({ platform, packaged: app.isPackaged, test, root, exe: executable, progId: readTypes()[0]?.progId, execFile, log });
  const assoc = createAssoc({
    platform, execFile, packaged: app.isPackaged, shell, log, test, root,
    exe: platform === "win32" ? executable : "", bundlePath: platform === "darwin" ? bundleOf(executable) : "",
  });
  ipcMain.handle(FILE_TYPES_CHANNEL, (event, language, file) => (trusted(event) ? assoc.fileTypes(typeof language === "string" ? language.slice(0, 16) : "", typeof file === "string" ? file : null) : null));
  ipcMain.handle(DEFAULT_APPS_CHANNEL, (event) => (trusted(event) ? assoc.openDefaultApps() : false));
  return assoc;
}

module.exports = {
  FILE_TYPES_CHANNEL, DEFAULT_APPS_CHANNEL, APP_KEY, BUNDLE_ID, SETTINGS_URI, WINDOWS_QUERY, MAC_QUERY,
  readTypes, languageOf, typesIn, registeredValue, namesCapabilities, queryRegistered, readWindowsAnswer, readMacAnswer, queryDefaults,
  fileAsked, describe, createAssoc, bundleOf, registerAssoc,
};

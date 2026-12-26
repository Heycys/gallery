#!/usr/bin/env node
// Usage: node desktop/tests/smoke.mjs [--installer <Setup.exe>] [--keep] [--shortcuts]
//
// The desktop installer tried the way a person would use it, on Windows, on nothing of the person's (the macOS DMG's
// counterpart is the GitHub Actions workflow's). It
//   1. installs the installer silently into a temporary folder (/NOPATH: no PATH entry is made, none is looked for; /NOASSOC: no file
//      type is registered),
//   2. runs the three commands it carries, starts the installed app hidden and lets it quit by itself,
//   3. starts the app again and holds it open, with the service it started, and installs the installer a second time OVER it:
//      the window and the service must be ended gently (`gallery stop`: "Stopped the server on port N", the announcement
//      <data>/server.json taken away) and nothing of the old install may be left running; the commands folder is added to a PATH;
//      Gallery is made a candidate for the file types of desktop/main/file-types.json (its program identifiers run the installed
//      GalleryOpen.exe, the launcher beside Gallery.exe, OpenWithProgids names them, Capabilities and RegisteredApplications), and no extension's default program is written,
//   3b. installs a third time over it, as an update does: a mark put on an identifier is still there (nothing was deleted and made
//      again), a command made to point elsewhere points at the install again, and a type the last registration had and the list no
//      longer has is taken away,
//   4. tries the login item: `gallery startup unregister` leaves an item that runs another Gallery,
//   5. starts the service again (it registers the item that runs this install) and uninstalls silently while it runs: it is stopped
//      gently again, the login item that runs this install is taken away, the commands folder is taken out of the PATH, Gallery's
//      registrations of the file types are taken away and other programs' (put there for the check) are not, and nothing
//      is left but what the person made (the data folder, the documents, the assets and userData as they were).
//
// What it never does (the rules of the plan's section 2, written after a prototype once opened a window and a dialog on the user's screen,
// and an installer started from Git Bash once opened its wizard there: /S became a path; this one starts it from Node):
//   - no window is shown (the app's window is created with show: false), no dialog is opened (the main process turns every error into a
//     log line); a watcher looks for a visible window of the installer, the uninstaller, the app and the programs they start all the
//     while, and fails the run on one,
//   - the four roots (data, assets, documents, the system's trash) are temporary folders, the port is one of 12500-12539 (GALLERY_SMOKE_PORTS=<from>-<to> moves it), 8080 and the
//     real data folder are not touched,
//   - install and uninstall are /S, into a temporary folder; the user's real PATH is never written: the first install is /NOPATH and the
//     second, which adds a PATH entry, writes it to a key of its own under HKCU\Software (GALLERY_INSTALLER_ENV_KEY, which nothing
//     but a test sets) while the run checks that HKCU\Environment\Path is exactly as it was,
//   - no file type of the person's is registered: every install and uninstall writes the registrations under a key of the run's own
//     (GALLERY_INSTALLER_CLASSES_KEY, in place of HKCU\Software, so that the system is not told of them either), and the run fails
//     when the person's own (each listed extension's key under HKCU\Software\Classes, RegisteredApplications, HeycysGallery, any
//     HeycysGallery.<ext> identifier) are not exactly as they were; a run ended hard leaves its key, which the next run deletes,
//   - no shortcut is made on the real desktop or Start menu (/NOSHORTCUTS: they are made in the installer's temporary folder; --shortcuts
//     makes and removes the real ones, as D0 did),
//   - the person's login item, HKCU\...\Run\HeycysGallery (src/shared/startup.mjs), is never written, changed or deleted: everything this
//     run starts has GALLERY_NO_AUTOSTART=1, except in the part that tries the login item (4 and 5), where the item has a name of its own,
//     GALLERY_AUTOSTART_NAME=GalleryTest-<random> (a name only a test uses: the service, `gallery startup` and the uninstaller, which
//     inherits it to the `gallery startup unregister` it runs, all read it from their environment). That one value is deleted at the
//     end whatever happens (an exception, ^C) and by the next run when this one was ended hard; the run fails if HeycysGallery is not
//     exactly as it was,
//   - what it started is ended by its process number, and nothing else.
// It refuses to run on a machine where Gallery's desktop app is already installed (same appId: the installer would take that install's place).
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const desktop = path.resolve(import.meta.dirname, "..");
const metadata = JSON.parse(fs.readFileSync(path.join(desktop, "package.json"), "utf8"));
const flag = (name) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? null : process.argv[at + 1] && !process.argv[at + 1].startsWith("--") ? process.argv[at + 1] : true;
};
if (process.platform !== "win32") {
  console.log("SKIPPED: this smoke installs the Windows installer; the macOS one is the GitHub Actions workflow's (hdiutil attach).");
  process.exit(0);
}

const installer = path.resolve(String(flag("installer") || path.join(desktop, "dist", `Gallery-Setup-${metadata.version}-x64.exe`)));
if (!fs.existsSync(installer)) {
  console.error(`smoke: ${installer} is not there: run \`npm run desktop:build\` first.`);
  process.exit(2);
}
const realShortcuts = Boolean(flag("shortcuts"));

const failures = [];
const timings = {};
const say = (text) => console.log(text);
const check = (ok, text) => {
  say(`  ${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failures.push(text);
  return ok;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clock = () => Date.now();

// ---- the places the installer and the app write outside their own folders ------------------------------------------------------
const UNINSTALL = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
const RUN = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_NAME = "HeycysGallery"; // src/shared/startup.mjs
const regKeys = (key) => {
  const run = spawnSync("reg", ["query", key], { encoding: "utf8", windowsHide: true });
  return run.status === 0 ? run.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).sort() : [];
};
/** One value of a key as stored, { type, data } (a REG_EXPAND_SZ's variables not expanded), or null. */
const regValue = (key, name) => {
  const run = spawnSync("reg", ["query", key, "/v", name], { encoding: "utf8", windowsHide: true });
  if (run.status !== 0) return null;
  const match = new RegExp(`^\\s*${name.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&")}\\s+(REG_\\w+)\\s*(.*)$`, "mi").exec(run.stdout);
  return match ? { type: match[1], data: match[2].replace(/\r$/, "") } : null;
};
// The uninstall entries whose name is Gallery's: electron-builder names the entry "<product name> <version>".
const galleryUninstallKeys = () => {
  const found = [];
  const run = spawnSync("reg", ["query", UNINSTALL, "/s", "/v", "DisplayName"], { encoding: "utf8", windowsHide: true });
  let key = null;
  for (const line of (run.stdout || "").split(/\r?\n/)) {
    if (line.startsWith("HKEY_")) key = line.trim();
    else if (key && /^\s*DisplayName\s+REG_SZ\s+Gallery(\s+\d[\w.+-]*)?\s*$/.test(line)) found.push(`${key} (${line.trim().replace(/^DisplayName\s+REG_SZ\s+/, "")})`);
  }
  return found;
};
const powershell = (script) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true }).stdout.trim();
const shortcuts = () => {
  const folders = JSON.parse(powershell("[Console]::OutputEncoding=[Text.Encoding]::UTF8; @{ desktop = [Environment]::GetFolderPath('Desktop'); programs = [Environment]::GetFolderPath('Programs') } | ConvertTo-Json -Compress"));
  return [path.join(folders.desktop, "Gallery.lnk"), path.join(folders.programs, "Gallery.lnk")];
};
const processesIn = (directory) => {
  const text = powershell(`$d = '${directory.replaceAll("'", "''")}'; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($d, [StringComparison]::OrdinalIgnoreCase) } | Select-Object ProcessId, Name | ConvertTo-Json -Compress`);
  if (!text) return [];
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
};
const killTree = (pid) => spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
const freePort = async (from, to) => {
  for (let port = from; port <= to; port += 1) {
    const free = await new Promise((resolve) => {
      const probe = net.createServer();
      probe.once("error", () => resolve(false));
      probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error(`no free port in ${from}-${to}`);
};
const listing = (directory) => (fs.existsSync(directory) ? fs.readdirSync(directory, { recursive: true }).map((name) => name.replaceAll("\\", "/")).sort() : []);
/** The files Gallery's register names (<data>/files.db, src/server/registry-db.mjs; a removed one's row has no record), and whether SQLite finds it whole. Read beside a running service. */
const recordsOf = (data) => {
  const db = new DatabaseSync(path.join(data, "files.db"), { readOnly: true });
  try {
    return { sound: db.prepare("PRAGMA quick_check").get().quick_check === "ok", ids: db.prepare("SELECT id FROM records WHERE record IS NOT NULL").all().map((row) => row.id) };
  } finally {
    db.close();
  }
};
const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const sameFolder = (a, b) => path.resolve(a).replace(/[\\/]+$/, "").toLowerCase() === path.resolve(b).replace(/[\\/]+$/, "").toLowerCase();
/** The segments of a PATH value. */
const segments = (value) => String(value ?? "").split(";").filter(Boolean);

// ---- the file types' registrations: read with .NET's registry (reg.exe prints in the console's code page) ----------------------------
const fileTypes = JSON.parse(fs.readFileSync(path.join(desktop, "main", "file-types.json"), "utf8"));
const quote = (text) => `'${String(text).replaceAll("'", "''")}'`;
const DUMP = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
$hkcu = [Microsoft.Win32.Registry]::CurrentUser
function Dump($key, [string]$path, $out) {
  $values = [ordered]@{}
  foreach ($n in $key.GetValueNames()) {
    $data = $key.GetValue($n, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if ($data -is [byte[]]) { $data = [Convert]::ToBase64String($data) }
    $values[$n] = @($key.GetValueKind($n).ToString(), [string]$data)
  }
  $out[$path] = $values
  foreach ($s in $key.GetSubKeyNames()) { $sub = $key.OpenSubKey($s); try { Dump $sub $(if ($path) { $path + '\\' + $s } else { $s }) $out } finally { $sub.Close() } }
}
function Tree([string]$name) { $key = $hkcu.OpenSubKey($name); if (-not $key) { return $null }; $out = [ordered]@{}; try { Dump $key '' $out } finally { $key.Close() }; return $out }`;
/** An HKCU key's tree, { "<path below it>": { "<value>": [kind, data] } } (a REG_NONE's bytes as base64), or null when it is not there. */
const treeOf = (name) => JSON.parse(powershell(`${DUMP}\n$t = Tree ${quote(name)}; if ($null -eq $t) { 'null' } else { $t | ConvertTo-Json -Depth 6 -Compress }`) || "null");
/** The person's own registrations, read only: each listed extension's key, RegisteredApplications, HeycysGallery, the identifiers. */
const realAssociations = () => powershell(`${DUMP}
$o = [ordered]@{}
foreach ($e in @(${fileTypes.map((type) => quote(type.ext)).join(",")})) { $o["Classes\\$e"] = Tree ("Software\\Classes\\" + $e) }
$o['RegisteredApplications'] = Tree 'Software\\RegisteredApplications'
$o['HeycysGallery'] = Tree 'Software\\HeycysGallery'
$c = $hkcu.OpenSubKey('Software\\Classes'); $o['identifiers'] = @($c.GetSubKeyNames() | Where-Object { $_ -like 'HeycysGallery*' }); $c.Close()
$o | ConvertTo-Json -Depth 8 -Compress`);
/**
 * What of the person's registrations is not as it was, each by its name: { others, windows }. Windows registers the apps it carries
 * and the Store's by itself, on a new machine minutes after the sign-in and again at each update, under names of its own (AppX and 32
 * letters and digits; Gallery's helper writes none such). Those are `windows`: told, and no fault of the installer's.
 */
const associationChanges = (before, after) => {
  const flat = (text) => {
    const all = new Map();
    for (const [name, tree] of Object.entries(JSON.parse(text))) {
      if (Array.isArray(tree) || typeof tree === "string") { for (const id of [tree].flat()) all.set(`Classes\\${id}`, "a key"); continue; }
      for (const [below, values] of Object.entries(tree ?? {})) {
        const key = below ? `${name}\\${below}` : name;
        if (!Object.keys(values ?? {}).length) all.set(key, "a key");
        for (const [value, data] of Object.entries(values ?? {})) all.set(`${key} : ${value || "(default)"}`, JSON.stringify(data));
      }
    }
    return all;
  };
  const [was, is] = [flat(before), flat(after)];
  const names = [...new Set([...was.keys(), ...is.keys()])].filter((name) => was.get(name) !== is.get(name));
  const packaged = names.filter((name) => / : AppX[0-9a-z]{32}$/.test(name));
  // A key with nothing in it that is there, or gone, only because of what Windows put below it.
  const holder = (name) => !name.includes(" : ") && !/HeycysGallery/.test(name) && packaged.some((one) => one.startsWith(`${name} : `) || one.startsWith(`${name}\\`));
  const told = (name) => `${!was.has(name) ? "new" : !is.has(name) ? "gone" : "changed"}: ${name}`;
  const windows = names.filter((name) => packaged.includes(name) || holder(name));
  return { others: names.filter((name) => !windows.includes(name)).map(told), windows: windows.map(told) };
};
/** The launcher the file types' commands run, beside the app (desktop/launcher/). */
const openerOf = (exe) => path.win32.join(path.win32.dirname(exe), "GalleryOpen.exe");
/** What of `tree` (the run's own key) is not as AssocAdd makes it for the list with the app at `exe`: empty when all is. */
const registrationProblems = (tree, exe) => {
  if (!tree) return ["nothing is registered"];
  const wrong = [];
  const value = (where, name = "") => tree[where]?.[name];
  const same = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: ${JSON.stringify(got)} (wanted ${JSON.stringify(want)})`); };
  for (const type of fileTypes) {
    same(value(`Classes\\${type.progId}\\shell\\open\\command`), ["String", `"${openerOf(exe)}" -- "%1"`], `${type.progId}'s command`);
    // The format's document icon the installer put beside the app (resources\doc-icons\<name>.ico, 0.5.2), else the app's own.
    const icon = type.icon ? path.win32.join(path.win32.dirname(exe), "resources", "doc-icons", `${type.icon}.ico`) : exe;
    same(value(`Classes\\${type.progId}\\DefaultIcon`), ["String", `"${icon}",0`], `${type.progId}'s icon`);
    const name = value(`Classes\\${type.progId}`)?.[1];
    if (![type.names.zh, type.names.en].includes(name)) wrong.push(`${type.progId}'s name: ${name}`);
    same(value(`Classes\\${type.ext}\\OpenWithProgids`, type.progId), ["None", ""], `${type.ext}\\OpenWithProgids\\${type.progId}`);
    same(value(`Classes\\${type.ext}`), undefined, `${type.ext}'s default value (never written)`);
    same(value("HeycysGallery\\Capabilities\\FileAssociations", type.ext), ["String", type.progId], `Capabilities\\FileAssociations\\${type.ext}`);
  }
  same(value("HeycysGallery\\Capabilities", "ApplicationName"), ["String", "Gallery"], "Capabilities' ApplicationName");
  same(value("RegisteredApplications", "HeycysGallery"), ["String", capabilitiesPath], "RegisteredApplications\\HeycysGallery");
  return wrong;
};
/** Values put under an HKCU key of the run's own: [path below it, name, "String" | "None", data]. */
const seedValues = (under, entries) => powershell(`$hkcu = [Microsoft.Win32.Registry]::CurrentUser
${entries.map(([where, name, kind, data]) => `$k = $hkcu.CreateSubKey(${quote(`${under}\\${where}`)}); ${kind === "None" ? `$k.SetValue(${quote(name)}, [byte[]]@(), [Microsoft.Win32.RegistryValueKind]::None)` : `$k.SetValue(${quote(name)}, ${quote(data)}, [Microsoft.Win32.RegistryValueKind]::String)`}; $k.Close()`).join("\n")}`);

// ---- the login item: a value of this run's own name, the only login item it writes -----------------------------------------------------
// The person's item is HeycysGallery and is not touched: GALLERY_NO_AUTOSTART=1 for everything but 4 and 5, where GALLERY_AUTOSTART_NAME
// gives the item this run's own name (src/shared/startup.mjs takes a name only when it is GalleryTest and letters, digits . _ -).
const itemName = `GalleryTest-${crypto.randomBytes(5).toString("hex")}`;
// One record for each run, named by its process number: another smoke running at the same time (another worktree's) is not this one's to clean.
const itemRecord = path.join(os.tmpdir(), `gallery-desktop-smoke-login-item-${process.pid}.json`);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };
const deleteItem = (name, reason) => {
  if (!/^GalleryTest-[0-9a-f]{10}$/.test(String(name)) || !regValue(RUN, name)) return;
  spawnSync("reg", ["delete", RUN, "/v", name, "/f"], { windowsHide: true, stdio: "ignore" });
  if (reason) say(`  (the test's login item ${name} deleted: ${reason})`);
};
// A run ended hard (the memory watchdog, a closed terminal) left the name it used: that value is deleted before anything else.
for (const each of fs.readdirSync(os.tmpdir())) {
  const left = /^gallery-desktop-smoke-login-item-(\d+)\.json$/.exec(each);
  if (!left || alive(Number(left[1]))) continue;
  const record = path.join(os.tmpdir(), each);
  try { deleteItem(JSON.parse(fs.readFileSync(record, "utf8")).name, "a run before this one had ended without doing it"); } catch { /* unreadable */ }
  fs.rmSync(record, { force: true });
}
fs.writeFileSync(itemRecord, JSON.stringify({ name: itemName, at: new Date().toISOString() }));
const removeItem = (reason) => { deleteItem(itemName, reason); fs.rmSync(itemRecord, { force: true }); };
process.on("exit", () => removeItem(""));
/** What the login item of this run's name runs ({ node, cli }), or null: the startup.js its value names, read as the item reads it. */
const itemRuns = () => {
  const value = regValue(RUN, itemName);
  if (!value) return null;
  try { return launchedBy({ script: fs.readFileSync(argvOf(value.data).at(-1), "utf8") }); } catch { return null; }
};
const startupModule = await import(pathToFileURL(path.resolve(desktop, "..", "src", "shared", "startup.mjs")).href);
const { argvOf, launchedBy } = startupModule;

// ---- a watcher for windows: the installer, the uninstaller and the app never show one ------------------------------------------------
// EnumWindows, not Process.MainWindowHandle: that one skips tool windows and windows with an owner, which is what a dialog is.
const seenWindows = new Set();
const WATCH_SOURCE = `using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class GalleryWindows {
  delegate bool Callback(IntPtr window, IntPtr parameter);
  [DllImport("user32.dll")] static extern bool EnumWindows(Callback callback, IntPtr parameter);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int count);
  public static List<string> Visible() {
    List<string> found = new List<string>();
    EnumWindows(delegate(IntPtr window, IntPtr parameter) {
      if (IsWindowVisible(window)) {
        uint process; GetWindowThreadProcessId(window, out process);
        StringBuilder title = new StringBuilder(256); GetWindowText(window, title, 256);
        StringBuilder name = new StringBuilder(256); GetClassName(window, name, 256);
        found.Add(process + "|" + name + "|" + title);
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}`;
/** A PowerShell that prints READY, then each visible top-level window whose process is in one of `directories` or has one of `names`, once. */
const startWatcher = (directories, names) => {
  const script = `Add-Type -TypeDefinition @'
${WATCH_SOURCE}
'@
$dirs = @(${directories.map((each) => `'${each.replaceAll("'", "''")}'`).join(",")}); $names = @(${names.map((each) => `'${each}'`).join(",")}); $seen = @{}
Write-Output 'READY'
while ($true) {
  foreach ($line in [GalleryWindows]::Visible()) {
    $parts = $line.Split('|', 3)
    $p = Get-Process -Id ([int]$parts[0]) -ErrorAction SilentlyContinue
    if (-not $p) { continue }
    $path = ''; try { $path = $p.Path } catch { }
    $inside = $false; foreach ($d in $dirs) { if ($path -and $path.StartsWith($d, [StringComparison]::OrdinalIgnoreCase)) { $inside = $true } }
    if ($inside -or ($names -contains $p.ProcessName)) {
      $text = $p.ProcessName + ' | ' + $parts[1] + ' | ' + $parts[2]
      if (-not $seen.ContainsKey($text)) { $seen[$text] = 1; Write-Output $text }
    }
  }
  Start-Sleep -Milliseconds 200
}`;
  const watcher = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  watcher.ready = new Promise((resolve) => { watcher.once("exit", resolve); watcher.stdout.on("data", (data) => { if (/READY/.test(String(data))) resolve(); }); });
  watcher.stdout.on("data", (data) => { for (const line of String(data).split(/\r?\n/)) if (line.trim() && line.trim() !== "READY") seenWindows.add(line.trim()); });
  return watcher;
};

// ---- one smoke at a time on a machine ---------------------------------------------------------------------------------------------------
// The installer's uninstall entry is the same one whatever the folder (one appId), so that two runs at once (two worktrees') take the
// install over one another's: a lock file with the process number, taken before anything is looked at, waited for up to 10 minutes.
const lockFile = path.join(os.tmpdir(), "gallery-desktop-smoke.lock");
for (const until = Date.now() + 600_000; ; await sleep(5000)) {
  try { fs.writeFileSync(lockFile, String(process.pid), { flag: "wx" }); break; } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const holder = Number(fs.readFileSync(lockFile, "utf8"));
    if (!holder || !alive(holder)) { fs.rmSync(lockFile, { force: true }); continue; }
    if (Date.now() > until) { console.error(`smoke: another smoke (process ${holder}) has run for 10 minutes; not run.`); process.exit(2); }
    say(`smoke: waiting for another smoke (process ${holder}) to finish`);
  }
}
process.on("exit", () => { try { if (Number(fs.readFileSync(lockFile, "utf8")) === process.pid) fs.rmSync(lockFile, { force: true }); } catch { /* gone */ } });

// ---- before ---------------------------------------------------------------------------------------------------------------------
say(`smoke: ${path.basename(installer)} (${megabytes(fs.statSync(installer).size)})`);
const already = galleryUninstallKeys();
const lnks = shortcuts();
const lnksBefore = lnks.filter((file) => fs.existsSync(file));
if (already.length || lnksBefore.length) {
  console.error(`smoke: Gallery's desktop app seems to be installed on this machine (${[...already, ...lnksBefore].join(", ")}); the installer would take its place. Not run.`);
  process.exit(2);
}
const appData = process.env.APPDATA ? path.join(process.env.APPDATA, "Gallery") : null;
const appDataBefore = appData ? fs.existsSync(appData) : false;
// A run ended hard (the memory watchdog, a closed terminal) left its own key under HKCU\Software (the PATH's and the file types'): one
// whose run is gone and that is an hour old is deleted before anything is looked at.
for (const key of regKeys("HKCU\\Software")) {
  const left = /\\(GalleryDesktopSmoke-(\d+)-(\d+)(-probe)?)$/.exec(key);
  if (left && !alive(Number(left[2])) && Date.now() - Number(left[3]) > 3600_000) {
    spawnSync("reg", ["delete", `HKCU\\Software\\${left[1]}`, "/f"], { windowsHide: true, stdio: "ignore" });
    say(`  (HKCU\\Software\\${left[1]} deleted: a run before this one had ended without doing it)`);
  }
}
const softwareBefore = regKeys("HKCU\\Software");
const associationsBefore = realAssociations();
const uninstallBefore = regKeys(UNINSTALL);
const realPathBefore = regValue("HKCU\\Environment", "Path");
const runBefore = regValue(RUN, RUN_NAME);

const base = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-desktop-smoke-"));
const install = path.join(base, "app");
const roots = { data: path.join(base, "data"), assets: path.join(base, "assets"), docs: path.join(base, "docs"), trash: path.join(base, "trash") };
for (const directory of Object.values(roots)) fs.mkdirSync(directory, { recursive: true });
const [portFrom, portTo] = String(process.env.GALLERY_SMOKE_PORTS || "12500-12539").split("-").map(Number);
const port = await freePort(portFrom, portTo);
const installerLog = path.join(base, "installer.log");
const pathKeyName = `Software\\GalleryDesktopSmoke-${process.pid}-${Date.now()}\\Environment`;
const pathKey = `HKCU\\${pathKeyName}`;
// The file types' registrations: HKCU\<this> stands for HKCU\Software (its Classes, HeycysGallery, RegisteredApplications).
const classesKeyName = pathKeyName.replace(/\\Environment$/, "\\Software");
const capabilitiesPath = `${classesKeyName}\\HeycysGallery\\Capabilities`;
const env = {
  ...process.env,
  GALLERY_DATA_DIR: roots.data, GALLERY_ASSETS_DIR: roots.assets, GALLERY_DEFAULT_WORKSPACE: roots.docs, GALLERY_SYSTEM_TRASH: roots.trash,
  GALLERY_INSTALLS_HOME: path.join(base, "home"), // ./launch.mjs appEnvironment
  GALLERY_PORT: String(port), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_WELCOME: "1", GALLERY_LANGUAGE: "zh",
  GALLERY_DESKTOP_TEST: "1", // the app under test: no window shown or focused, no dialog, nothing given to the system's browser
};
delete env.ELECTRON_RUN_AS_NODE;
delete env.GALLERY_DESKTOP_SHOW;
delete env.GALLERY_DESKTOP_QUIT_AFTER_LOAD;
// What the installer and uninstaller see: the same, and the three variables of nsis/installer.nsh that only tests set.
const installerEnv = { ...env, GALLERY_INSTALLER_LOG: installerLog, GALLERY_INSTALLER_ENV_KEY: pathKeyName, GALLERY_INSTALLER_CLASSES_KEY: classesKeyName };
// The login item's part (4 and 5), and the uninstaller that follows it: no GALLERY_NO_AUTOSTART, the item has this run's own name
// instead (the uninstaller hands what it is given on to the `gallery startup unregister` it runs).
const loginEnv = { ...env, GALLERY_AUTOSTART_NAME: itemName };
delete loginEnv.GALLERY_NO_AUTOSTART;
const loginInstallerEnv = { ...loginEnv, GALLERY_INSTALLER_LOG: installerLog, GALLERY_INSTALLER_ENV_KEY: pathKeyName, GALLERY_INSTALLER_CLASSES_KEY: classesKeyName };
say(`  temporary folder ${base}, port ${port}`);

const started = []; // process numbers of what this run started: the only things it may end
const ask = async (ms = 1500) => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/__gallery/workspace/info`, { signal: AbortSignal.timeout(ms) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
};
const logOf = () => { try { return fs.readFileSync(installerLog, "utf8"); } catch { return ""; } };
const desktopLog = () => { try { return fs.readFileSync(path.join(roots.data, "logs", "desktop.log"), "utf8"); } catch { return ""; } };
const resources = path.join(install, "resources");
const exe = path.join(install, "Gallery.exe");
const installerSwitches = (...more) => ["/S", ...more, ...(realShortcuts ? [] : ["/NOSHORTCUTS"]), `/D=${install}`]; // /D= is NSIS's own and must be last, unquoted
const runInstaller = (...more) => {
  const t = clock();
  const run = spawnSync(installer, installerSwitches(...more), { env: installerEnv, windowsHide: true, timeout: 240_000 });
  return { status: run.status, ms: clock() - t };
};
const commandPath = (name) => path.join(resources, "bin", name);
const gallery = (args, withEnv = env) => spawnSync(path.join(resources, "node", "node.exe"), [path.join(resources, "gallery", "bin", "gallery.mjs"), ...args], { env: withEnv, encoding: "utf8", windowsHide: true, timeout: 60_000 });
/** Starts the installed app hidden; { child, exited() }. */
const startApp = (extraEnv = {}) => {
  const child = spawn(exe, [], { env: { ...env, ...extraEnv }, detached: false, stdio: "ignore", windowsHide: true });
  started.push(child.pid);
  const state = { child, exit: null, at: clock() };
  child.on("exit", (code) => { state.exit = { code, at: clock() }; });
  return state;
};
const waitForServer = async (until, app = null) => {
  let info = null;
  for (const stop = clock() + until; clock() < stop && !info && !(app && app.exit); await sleep(200)) info = await ask(1000);
  return info;
};
const pathOf = () => { const value = regValue(pathKey, "Path"); return value ? value.data : null; };
const binDirectory = () => path.join(resources, "bin");

process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));
const watcher = startWatcher([install, base], ["Gallery", path.basename(installer, ".exe"), "Uninstall Gallery", "Un_A", "old-uninstaller"]);
await watcher.ready;
let installed = false;
let heldApp = null;
try {
  // The watcher must see a window when there is one, or "no window" below proves nothing: a window of a PowerShell that is fully
  // transparent, out of the task bar and 3 seconds old (nothing a person could see) is looked for by name.
  {
    const probeWatcher = startWatcher([], ["powershell"]);
    await probeWatcher.ready;
    const probe = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.Opacity = 0; $f.ShowInTaskbar = $false; $f.Text = 'gallery-smoke-watcher-probe'; $f.Show(); $until = (Get-Date).AddSeconds(3); while ((Get-Date) -lt $until) { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 50 }"], { windowsHide: true, stdio: "ignore" });
    await new Promise((resolve) => probe.once("exit", resolve));
    await sleep(500);
    probeWatcher.kill();
    const saw = [...seenWindows].some((line) => line.includes("gallery-smoke-watcher-probe"));
    seenWindows.clear();
    check(saw, "the window watcher sees a window (a transparent one of its own, made for this check)");
  }
  // ==== 1. install, /NOPATH /NOASSOC =============================================================================================
  say("install (/NOPATH /NOASSOC)");
  let result = runInstaller("/NOPATH", "/NOASSOC");
  timings.install = result.ms;
  installed = fs.existsSync(install);
  check(result.status === 0, `the installer exited 0 in ${(result.ms / 1000).toFixed(1)} s (exit ${result.status})`);
  for (const file of ["Gallery.exe", "GalleryOpen.exe", "Uninstall Gallery.exe", "resources/app.asar", "resources/node/node.exe", "resources/gallery/bin/gallery.mjs", "resources/gallery/dist/server.mjs", "resources/gallery/web/index.html", "resources/bin/gallery", "resources/bin/gallery.cmd", "resources/bin/gallery.ps1", "resources/installer/gallery-installer.ps1"]) {
    check(fs.existsSync(path.join(install, file)), `installed ${file}`);
  }
  const marked = (() => { try { return JSON.parse(fs.readFileSync(path.join(resources, "gallery", "release.json"), "utf8")); } catch { return {}; } })();
  check(marked.distribution === "desktop" && marked.version === metadata.version, `resources/gallery/release.json says version ${marked.version}, "distribution": "${marked.distribution}" (wanted ${metadata.version}, desktop)`);
  const newKeys = galleryUninstallKeys();
  check(newKeys.length === 1, `one uninstall entry for Gallery in the registry (${newKeys.join(", ") || "none"})`);
  await sleep(1500);
  check(processesIn(install).length === 0, "nothing of the installed app runs after a silent install (it did not start itself)");
  check(regValue(pathKey, "Path") === null, "/NOPATH: no PATH entry was made (the test's own PATH key holds nothing)");
  check(JSON.stringify(regValue("HKCU\\Environment", "Path")) === JSON.stringify(realPathBefore), "/NOPATH: HKCU\\Environment\\Path is exactly as it was");
  check(/Find: exit 0/.test(logOf()) && !/PathAdd/.test(logOf()), "the installer's log says nothing ran from the folder and made no PATH entry");
  check(fs.existsSync(path.join(resources, "installer", "file-types.json")), "installed resources/installer/file-types.json (the list the uninstaller reads)");
  check(treeOf(classesKeyName) === null && !/AssocAdd/.test(logOf()), "/NOASSOC: no file type was registered (the test's own key holds nothing, the log has no AssocAdd)");
  if (!realShortcuts) check(lnks.every((file) => !fs.existsSync(file)), "/NOSHORTCUTS: no shortcut on the real desktop or in the Start menu");

  // ==== 2. the three commands, and the app run once =============================================================================
  say("the commands the app carries");
  const commands = [
    ["gallery.cmd", () => spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/c", commandPath("gallery.cmd"), "--version"], { env, encoding: "utf8", windowsHide: true, timeout: 60_000 })],
    ["gallery.ps1", () => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", commandPath("gallery.ps1"), "--version"], { env, encoding: "utf8", windowsHide: true, timeout: 60_000 })],
  ];
  const sh = ["C:\\Program Files\\Git\\bin\\sh.exe", "C:\\Program Files (x86)\\Git\\bin\\sh.exe"].find((file) => fs.existsSync(file));
  if (sh) commands.push(["gallery (sh)", () => spawnSync(sh, [commandPath("gallery").replaceAll("\\", "/"), "--version"], { env, encoding: "utf8", windowsHide: true, timeout: 60_000 })]);
  else say("  note: no Git for Windows' sh.exe here, the sh script was not run");
  for (const [name, runCommand] of commands) {
    const t = clock();
    const output = runCommand();
    check(output.status === 0 && output.stdout.trim() === metadata.version, `${name} --version says ${JSON.stringify((output.stdout || "").trim())} in ${clock() - t} ms (exit ${output.status}; wanted ${metadata.version})`);
  }
  const nodeVersion = spawnSync(path.join(resources, "node", "node.exe"), ["--version"], { encoding: "utf8", windowsHide: true }).stdout.trim();
  check(nodeVersion === `v${metadata.galleryDesktop.node}`, `resources/node/node.exe is ${nodeVersion} (wanted v${metadata.galleryDesktop.node})`);

  say("start the installed app (hidden), it quits by itself");
  check(!(await ask()), `nothing answers on ${port} before`);
  let t = clock();
  const first = startApp({ GALLERY_DESKTOP_QUIT_AFTER_LOAD: "1" });
  const info = await waitForServer(90_000, first);
  timings.answer = clock() - t;
  check(Boolean(info), `the server answers on ${port} ${(timings.answer / 1000).toFixed(1)} s after the app starts`);
  if (info) {
    started.push(info.server?.pid);
    check(info.server?.data === roots.data || path.resolve(String(info.server?.data)) === path.resolve(roots.data), `the server's data folder is the test's (${info.server?.data})`);
  }
  for (const until = clock() + 45_000; clock() < until && !first.exit; await sleep(200));
  timings.exit = first.exit ? first.exit.at - t : null;
  check(Boolean(first.exit), `the app quits by itself ${first.exit ? `${((first.exit.at - t) / 1000).toFixed(1)} s after it started (exit ${first.exit.code})` : "(it did not within 45 s after the server answered)"}`);
  if (!first.exit) killTree(first.child.pid);
  const logText = desktopLog();
  check(/did-finish-load: http:\/\/127\.0\.0\.1:\d+; page sees require=undefined process=undefined/.test(logText), "the window loaded the workbench and its page sees no require and no process");
  check(!/uncaughtException|unhandledRejection|renderer gone|showErrorBox/.test(logText), "the app's log has no error");
  if (!/did-finish-load/.test(logText)) say(`  --- desktop.log ---\n${logText.split("\n").map((line) => `  ${line}`).join("\n")}`);
  check(fs.existsSync(path.join(roots.data, "desktop")), "Chromium's own files are in <data folder>/desktop (userData)");
  check(appData ? fs.existsSync(appData) === appDataBefore : true, "nothing was made in %APPDATA%\\Gallery");
  check(Boolean(await ask()), "the server is still there after the app quit (it is Gallery's, not the window's)");

  // ==== 3. install over a running app and service ===============================================================================
  say("install over a running app and service");
  heldApp = startApp(); // no quit-after-load: it stays, hidden, with the service
  check(Boolean(await waitForServer(60_000, heldApp)), "the app (held open, hidden) and the service run");
  await sleep(1500);
  const running = processesIn(install);
  check(running.some((each) => /^Gallery\.exe$/i.test(each.Name)) && running.some((each) => /^node\.exe$/i.test(each.Name)), `the app and the service run from the install folder (${running.map((each) => `${each.Name} ${each.ProcessId}`).join(", ")})`);
  check(fs.existsSync(path.join(roots.data, "server.json")), "the running service has announced itself (<data>/server.json)");
  const pathBeforeSecond = regValue("HKCU\\Environment", "Path");
  result = runInstaller();
  timings.overwrite = result.ms;
  check(result.status === 0, `the installer over the running one exited 0 in ${(result.ms / 1000).toFixed(1)} s (exit ${result.status})`);
  const log2 = logOf();
  check(/Find: exit 1/.test(log2), "the installer saw Gallery running in the folder");
  check(/gallery stop \(exit 0\): Stopped the server on port \d+ \(pid \d+\)\./.test(log2) && !/process was ended/.test(log2), "the service was stopped by `gallery stop` (\"Stopped the server on port N\"), not ended");
  check(/Stop: exit 0/.test(log2), "the installer ended what ran from the folder (Stop: exit 0)");
  check(!fs.existsSync(path.join(roots.data, "server.json")), "the stopped service took its announcement away (<data>/server.json), which a service that was killed does not");
  check(!(await ask()), "the server is gone");
  await sleep(500);
  const leftAfterOverwrite = processesIn(install);
  check(leftAfterOverwrite.length === 0, `nothing runs from the install folder after the install over it${leftAfterOverwrite.length ? `: ${leftAfterOverwrite.map((each) => `${each.Name} ${each.ProcessId}`).join(", ")}` : ""}`);
  check(heldApp.exit !== null, "the held app is gone");
  for (const file of ["Gallery.exe", "GalleryOpen.exe", "resources/node/node.exe", "resources/installer/gallery-installer.ps1", "Uninstall Gallery.exe"]) check(fs.existsSync(path.join(install, file)), `installed again ${file}`);
  check(galleryUninstallKeys().length === 1, "still one uninstall entry for Gallery");
  check(JSON.stringify(regValue("HKCU\\Environment", "Path")) === JSON.stringify(pathBeforeSecond) && JSON.stringify(pathBeforeSecond) === JSON.stringify(realPathBefore), "HKCU\\Environment\\Path is exactly as it was (the entry went to the test's own key)");
  const added = segments(pathOf()).filter((each) => sameFolder(each, binDirectory()));
  check(added.length === 1, `the commands folder is once in the (test's) PATH: ${pathOf() ?? "no PATH"}`);
  check(/PathAdd: exit 0, PATH: added /.test(log2), "the installer's log says it added the commands folder to the PATH");
  if (!realShortcuts) check(lnks.every((file) => !fs.existsSync(file)), "/NOSHORTCUTS: still no shortcut on the real desktop or in the Start menu");
  else check(lnks.every((file) => fs.existsSync(file)), "the two shortcuts (desktop, Start menu) were made");
  // The file types (W1 of the plan): candidates only, in the run's own key.
  check(new RegExp(`AssocAdd: exit 0, associations: Gallery offered for ${fileTypes.length} types`).test(log2), "the installer's log says it registered every type of the list (AssocAdd)");
  const registered = treeOf(classesKeyName);
  const wrong = registrationProblems(registered, exe);
  check(wrong.length === 0, `each type's identifier runs "${openerOf(exe)}" -- "%1", OpenWithProgids names it (REG_NONE), Capabilities and RegisteredApplications are there, and no extension's default program was written${wrong.length ? `: ${wrong.slice(0, 6).join("; ")}` : ""}`);
  // The PATH script on a PATH of its own: one that has %VARIABLES%, a segment with quotes and a closing \, and its own type.
  {
    const probeParent = `${pathKeyName.replace(/\\Environment$/, "")}-probe`;
    const probeKey = `${probeParent}\\Environment`;
    const probe = (action, dir) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(install, "resources", "installer", "gallery-installer.ps1"), "-Action", action], { env: { ...env, GALLERY_BIN_DIR: dir, GALLERY_INSTALLER_ENV_KEY: probeKey }, encoding: "utf8", windowsHide: true });
    const probeFull = `HKCU\\${probeKey}`;
    spawnSync("reg", ["add", probeFull, "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", "%USERPROFILE%\\bin;C:\\a b\\;;D:\\x", "/f"], { windowsHide: true, stdio: "ignore" });
    probe("PathAdd", "C:\\a b");
    let value = regValue(probeFull, "Path");
    check(value?.type === "REG_EXPAND_SZ" && value.data === "%USERPROFILE%\\bin;C:\\a b\\;;D:\\x", `the PATH script knows "C:\\a b\\" is "C:\\a b": nothing added, the %VARIABLES% and the type kept (${value?.type} ${value?.data})`);
    probe("PathAdd", "E:\\new");
    value = regValue(probeFull, "Path");
    check(value?.type === "REG_EXPAND_SZ" && value.data === "%USERPROFILE%\\bin;C:\\a b\\;;D:\\x;E:\\new", `a folder is added at the end (${value?.data})`);
    probe("PathRemove", "c:\\A B");
    value = regValue(probeFull, "Path");
    check(value?.data === "%USERPROFILE%\\bin;;D:\\x;E:\\new", `a folder is taken out whatever its case or closing \\, the other segments kept as they were (${value?.data})`);
    probe("PathRemove", "Z:\\none");
    check(regValue(probeFull, "Path")?.data === "%USERPROFILE%\\bin;;D:\\x;E:\\new", "a folder that is not there changes nothing");
    spawnSync("reg", ["delete", `HKCU\\${probeParent}`, "/f"], { windowsHide: true, stdio: "ignore" });
  }

  // ==== 3b. an update over the registration: kept, pointed at the install again, a type the list lost taken away ================
  say("install over it again (an update): the file types' registration is kept, not made again");
  {
    // A mark on an identifier (a key deleted and made again would lose it), a command that points elsewhere (an install that moved),
    // and a type the last registration had and this list has not (its identifier, its name in OpenWithProgids, its record).
    seedValues(classesKeyName, [
      ["Classes\\HeycysGallery.md", "GallerySmokeMark", "String", "kept"],
      ["Classes\\HeycysGallery.csv\\shell\\open\\command", "", "String", "\"C:\\old place\\Gallery.exe\" -- \"%1\""],
      ["Classes\\HeycysGallery.zzz\\shell\\open\\command", "", "String", "\"C:\\old place\\Gallery.exe\" -- \"%1\""],
      ["Classes\\.zzz\\OpenWithProgids", "HeycysGallery.zzz", "None"],
      ["HeycysGallery\\Capabilities\\FileAssociations", ".zzz", "String", "HeycysGallery.zzz"],
    ]);
    const logBeforeUpdate = logOf().length;
    result = runInstaller();
    timings.update = result.ms;
    check(result.status === 0, `the installer over the installed one exited 0 in ${(result.ms / 1000).toFixed(1)} s (exit ${result.status})`);
    const log3b = logOf().slice(logBeforeUpdate);
    check(/AssocAdd: exit 0, associations: \.zzz is no longer offered/.test(log3b), "AssocAdd said the type the list lost is no longer offered");
    const updated = treeOf(classesKeyName);
    check(updated?.["Classes\\HeycysGallery.md"]?.GallerySmokeMark?.[1] === "kept", "the mark on HeycysGallery.md is still there: the identifier was not deleted and made again (the person's choice of it stays)");
    const wrongAfter = registrationProblems(updated, exe);
    check(wrongAfter.length === 0, `every type's command points at the install again (HeycysGallery.csv's had been moved elsewhere)${wrongAfter.length ? `: ${wrongAfter.slice(0, 6).join("; ")}` : ""}`);
    check(!updated?.["Classes\\HeycysGallery.zzz"] && !("HeycysGallery.zzz" in (updated?.["Classes\\.zzz\\OpenWithProgids"] ?? {})) && !(".zzz" in (updated?.["HeycysGallery\\Capabilities\\FileAssociations"] ?? {})), "the type the list lost (.zzz): its identifier, its name in OpenWithProgids and its record are gone");
  }

  // ==== 4. the login item ========================================================================================================
  say(`the login item (HKCU Run ${itemName}, this run's own name; HeycysGallery is not touched)`);
  {
    const other = path.join(base, "other-gallery");
    const otherCli = path.join(other, "gallery", "bin", "gallery.mjs");
    fs.mkdirSync(path.join(other, "data"), { recursive: true });
    check(regValue(RUN, itemName) === null, "the test's login item is not there yet");
    // An item that runs another Gallery (the npm package's, say), written by src/shared/startup.mjs on this run's name: `gallery
    // startup unregister` of this install leaves it.
    await startupModule.createStartup({
      platform: "win32", data: path.join(other, "data"), workspace: roots.docs, node: path.join(other, "node.exe"), cli: otherCli,
      distribution: "npm", available: true, env: { GALLERY_AUTOSTART_NAME: itemName },
    }).set(true);
    const elsewhere = regValue(RUN, itemName)?.data;
    check(Boolean(elsewhere) && sameFolder(itemRuns()?.cli ?? "", otherCli), "an item that runs another Gallery is registered, on this run's name");
    const leave = gallery(["startup", "unregister"], loginEnv);
    check(leave.status === 0 && /"removed":false/.test(leave.stdout), `startup unregister leaves an item that runs another Gallery (exit ${leave.status}, ${leave.stdout.trim().slice(0, 160)})`);
    check(regValue(RUN, itemName)?.data === elsewhere, "that item is as it was");
  }

  // ==== 5. uninstall while the service runs =====================================================================================
  say("uninstall while the service runs");
  t = clock();
  // The service of this install, given the login item's name: as it starts to listen it registers the item that runs this install (the
  // desktop app's own writer, over the other Gallery's item of 4), and the uninstaller below takes that item away.
  const service = spawn(path.join(resources, "node", "node.exe"), [path.join(resources, "gallery", "bin", "gallery.mjs"), "open", "--no-browser"], { env: loginEnv, windowsHide: true, stdio: "ignore" });
  started.push(service.pid);
  check(Boolean(await waitForServer(60_000)), "the service runs again from the new install");
  {
    const cli = path.join(resources, "gallery", "bin", "gallery.mjs"), node = path.join(resources, "node", "node.exe");
    let runs = null;
    for (const until = clock() + 20_000; clock() < until; await sleep(250)) { runs = itemRuns(); if (runs && sameFolder(runs.cli, cli)) break; }
    check(Boolean(runs) && sameFolder(runs.cli, cli) && sameFolder(runs.node, node), `the service registered the item that runs this install, its own Node and launcher (${runs ? JSON.stringify(runs) : "no item"})`);
    // The person's choice, written (`gallery startup enable`: <data>/startup.json): the uninstaller must leave it.
    const enable = gallery(["startup", "enable"], loginEnv);
    check(enable.status === 0 && /"enabled":true/.test(enable.stdout), `gallery startup enable says it is on (exit ${enable.status}, ${(enable.stdout || "").trim().slice(0, 120)})`);
  }
  // A document of the person's, opened: the register of files (<data>/files.db) then holds it, and the uninstall must not lose it.
  {
    const file = path.join(roots.docs, "registered.md");
    fs.writeFileSync(file, "# Registered\n\nA document the register holds.\n");
    const opened = gallery(["open", file, "--no-browser"], loginEnv);
    for (const until = clock() + 20_000; clock() < until && !recordsOf(roots.data).ids.length; await sleep(250));
    check(opened.status === 0 && recordsOf(roots.data).ids.length > 0, `a document opened by its path is in the register of files (exit ${opened.status}, ${recordsOf(roots.data).ids.length} held)`);
  }
  // Other programs' registrations beside Gallery's (W4 of the plan): the uninstaller must leave every one of them. And one default value
  // that names Gallery's identifier (it would point at nothing once the identifier goes: it is the one default value that goes).
  const othersOf = [
    ["Classes\\.md\\OpenWithProgids", "Other.Markdown", "None"],
    ["Classes\\.md\\OpenWithProgids", "HeycysGalleryOther", "None"],
    ["Classes\\.txt", "", "String", "txtfile"],
    ["Classes\\.csv", "", "String", "HeycysGallery.csv"],
    ["Classes\\OtherApp.md", "", "String", "Another program's document"],
    ["Classes\\Applications\\Gallery.exe\\shell\\open\\command", "", "String", "\"D:\\elsewhere\\Gallery.exe\" \"%1\""],
    ["RegisteredApplications", "OtherApp", "String", "Software\\OtherApp\\Capabilities"],
  ];
  seedValues(classesKeyName, othersOf);
  const logBeforeUninstall = logOf().length;
  const recordsBefore = recordsOf(roots.data);
  const dataBefore = [listing(roots.data), listing(roots.docs), listing(roots.assets)];
  t = clock();
  spawn(path.join(install, "Uninstall Gallery.exe"), ["/S", ...(realShortcuts ? [] : ["/NOSHORTCUTS"])], { env: loginInstallerEnv, windowsHide: true, stdio: "ignore", detached: true }).unref();
  for (const until = clock() + 120_000; clock() < until && fs.existsSync(install); await sleep(500));
  timings.uninstall = clock() - t;
  check(!fs.existsSync(install), `the install folder is gone ${(timings.uninstall / 1000).toFixed(1)} s after the uninstaller starts`);
  installed = fs.existsSync(install);
  await sleep(1500);
  const log3 = logOf().slice(logBeforeUninstall);
  check(/Find: exit 1/.test(log3) && /gallery stop \(exit 0\): Stopped the server on port \d+/.test(log3) && !/process was ended/.test(log3), "the uninstaller stopped the running service by `gallery stop`");
  check(!(await ask()), "the server is gone");
  check(!fs.existsSync(path.join(roots.data, "server.json")), "the service took its announcement away (<data>/server.json)");
  check(/startup unregister: exit 0, \{"removed":true/.test(log3), "the uninstaller ran `gallery startup unregister` (given this run's item name in its environment) and it removed the item");
  check(regValue(RUN, itemName) === null, "the login item that ran this install is gone from HKCU\\...\\Run");
  check(fs.existsSync(path.join(roots.data, "startup.json")) && JSON.parse(fs.readFileSync(path.join(roots.data, "startup.json"), "utf8")).enabled === true, "the person's choice (<data>/startup.json, on) is kept");
  check(JSON.stringify(regValue(RUN, RUN_NAME)) === JSON.stringify(runBefore), "the person's own login item (HeycysGallery) is exactly as it was");
  check(/PathRemove: exit 0, PATH: removed /.test(log3), "the uninstaller took the commands folder out of the (test's) PATH");
  check(segments(pathOf()).filter((each) => sameFolder(each, binDirectory())).length === 0, `the commands folder is not in the (test's) PATH any more: ${pathOf() ?? "no PATH"}`);
  check(JSON.stringify(regValue("HKCU\\Environment", "Path")) === JSON.stringify(realPathBefore), "HKCU\\Environment\\Path is exactly as it was at the start of the run");
  {
    check(/AssocRemove: exit 0, /.test(log3), "the uninstaller took the file types' registrations away (AssocRemove)");
    const left = treeOf(classesKeyName) ?? {};
    const keysOfOurs = Object.keys(left).filter((where) => /HeycysGallery/i.test(where));
    check(keysOfOurs.length === 0, `no key of Gallery's is left: no identifier, no Capabilities, no HeycysGallery${keysOfOurs.length ? `: ${keysOfOurs.join(", ")}` : ""}`);
    const valuesOfOurs = Object.values(left).flatMap((values) => Object.entries(values)).filter(([name, [, data]]) => (/^HeycysGallery/i.test(name) && name !== "HeycysGalleryOther") || /^HeycysGallery\./i.test(data));
    check(valuesOfOurs.length === 0, `no value of Gallery's is left: no name in an OpenWithProgids, no RegisteredApplications value, no default value naming an identifier${valuesOfOurs.length ? `: ${valuesOfOurs.map(([name]) => name).join(", ")}` : ""}`);
    const kept = othersOf.filter(([where, name, kind, data]) => !(where === "Classes\\.csv")).filter(([where, name, kind, data]) => JSON.stringify(left[where]?.[name]) !== JSON.stringify([kind, kind === "None" ? "" : data]));
    check(kept.length === 0, `other programs' registrations are as they were (another name in .md's OpenWithProgids, .txt's default program, another identifier, an Applications\\Gallery.exe that runs another Gallery.exe, another RegisteredApplications value)${kept.length ? `: these are not: ${kept.map(([where, name]) => `${where}\\${name}`).join(", ")}` : ""}`);
  }
  check(galleryUninstallKeys().length === 0, "the uninstall entry is gone");
  check(JSON.stringify(regKeys(UNINSTALL)) === JSON.stringify(uninstallBefore), "HKCU Uninstall holds what it held before");
  check(lnks.every((file) => !fs.existsSync(file)), "no Gallery shortcut is left on the desktop or in the Start menu");
  const dataAfter = [listing(roots.data), listing(roots.docs), listing(roots.assets)];
  // The service's own files change as it stops (its announcement goes, its log grows): they are not the person's. SQLite takes the two
  // files beside the register of files (files.db-wal, files.db-shm) away as the service closes it, with what the first held written into
  // files.db: whether that is so is asked of files.db itself, below. Nothing else may go.
  const transient = /^(server\.json|server\.lock|last-port|logs\/.*|files\.db-(wal|shm))$/;
  const gone = dataBefore.flatMap((before, at) => before.filter((name) => !transient.test(name) && !dataAfter[at].includes(name)));
  check(gone.length === 0 && dataAfter[0].includes("desktop"), `nothing of the data folder, the documents and the assets is gone (${dataAfter.map((each) => each.length).join("/")} entries), userData included${gone.length ? ": " + gone.join(", ") : ""}`);
  const recordsAfter = recordsOf(roots.data);
  check(recordsBefore.sound && recordsAfter.sound && recordsBefore.ids.length > 0 && recordsBefore.ids.every((id) => recordsAfter.ids.includes(id)), `the register of files (<data>/files.db) is whole and holds every file it held (${recordsBefore.ids.length} before, ${recordsAfter.ids.length} after)`);
  if (appData) check(fs.existsSync(appData) === appDataBefore, "nothing was made in %APPDATA%\\Gallery");
  check(seenWindows.size === 0, `no window of the installer, the uninstaller or the app was ever visible${seenWindows.size ? `: ${[...seenWindows].join("; ")}` : ""}`);
} catch (error) {
  failures.push(`the smoke itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  watcher.kill();
  // What is left of this run, ended by its number or its folder; the folder removed; the test's login item and registry keys deleted, the person's login item looked at.
  for (const pid of started.filter(Number.isInteger)) killTree(pid);
  if (heldApp) killTree(heldApp.child.pid);
  if (installed || fs.existsSync(install)) {
    for (const each of processesIn(install)) killTree(each.ProcessId);
    const uninstaller = path.join(install, "Uninstall Gallery.exe");
    if (fs.existsSync(uninstaller)) {
      spawnSync(uninstaller, ["/S", "/NOPATH", "/NOSHORTCUTS"], { env: loginInstallerEnv, windowsHide: true, timeout: 120_000 });
      for (const until = clock() + 120_000; clock() < until && fs.existsSync(install); await sleep(500));
    }
  }
  removeItem("");
  check(regValue(RUN, itemName) === null, "this run's own login item is not left in HKCU\\...\\Run");
  const runAfter = regValue(RUN, RUN_NAME);
  if (JSON.stringify(runAfter) !== JSON.stringify(runBefore)) {
    failures.push(`the login item is not as it was: ${JSON.stringify(runBefore)} before, ${JSON.stringify(runAfter)} after`);
    say(`  FAIL the login item is not as it was: ${JSON.stringify(runBefore)} before, ${JSON.stringify(runAfter)} after`);
  } else say("  ok   the login item (HKCU\\...\\Run\\HeycysGallery) is exactly as it was before the run");
  spawnSync("reg", ["delete", `HKCU\\${pathKeyName.replace(/\\Environment$/, "")}`, "/f"], { windowsHide: true, stdio: "ignore" });
  // What is there now and was not, or was and is not, named in the result. A slow machine's uninstaller may still be taking its own key
  // away (0.5.3's release run once failed here without saying which key), so a difference is looked at again for up to 15 seconds.
  const softwareDiff = () => {
    const now = regKeys("HKCU\\Software");
    return { added: now.filter((key) => !softwareBefore.includes(key)), gone: softwareBefore.filter((key) => !now.includes(key)) };
  };
  let software = softwareDiff();
  const firstSoftware = software;
  for (let waited = 0; (software.added.length || software.gone.length) && waited < 15_000; waited += 500) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    software = softwareDiff();
  }
  const softwareNames = ({ added, gone }) => [added.length ? `new: ${added.join(", ")}` : "", gone.length ? `gone: ${gone.join(", ")}` : ""].filter(Boolean).join("; ");
  if (software.added.length || software.gone.length) {
    failures.push(`HKCU\\Software holds something it did not before (${softwareNames(software)})`);
    say(`  FAIL HKCU\\Software holds something it did not before (${softwareNames(software)})`);
  } else if (firstSoftware.added.length || firstSoftware.gone.length) {
    say(`  ok   HKCU\\Software holds what it held before (once its difference had settled: ${softwareNames(firstSoftware)})`);
  } else say("  ok   HKCU\\Software holds what it held before");
  // Named, as above: 0.5.4's release run once failed here without saying which, the same installer having passed twice.
  const associationsAfter = realAssociations();
  const { others, windows } = associationsAfter === associationsBefore ? { others: [], windows: [] } : associationChanges(associationsBefore, associationsAfter);
  if (others.length || (associationsAfter !== associationsBefore && !windows.length)) {
    const names = others.join("; ") || "in their order alone";
    failures.push(`the person's own file type registrations are not as they were (${names})`);
    say(`  FAIL the person's own file type registrations (HKCU\\Software\\Classes\\<each listed extension>, RegisteredApplications, HeycysGallery, the HeycysGallery.<ext> identifiers) are not as they were (${names})`);
  } else if (windows.length) {
    say(`  ok   the person's own file type registrations are as they were but for apps Windows registered meanwhile (${windows.join("; ")})`);
  } else say("  ok   the person's own file type registrations (each listed extension's key, RegisteredApplications, HeycysGallery, the identifiers) are exactly as they were");
  for (const file of shortcuts()) if (!lnksBefore.includes(file) && fs.existsSync(file)) fs.rmSync(file, { force: true });
  if (!flag("keep")) {
    for (let attempt = 0; attempt < 5 && fs.existsSync(base); attempt += 1) {
      try { fs.rmSync(base, { recursive: true, force: true }); } catch { await sleep(1000); }
    }
  }
}
say(`times: install ${(timings.install / 1000).toFixed(1)} s, install over a running one ${timings.overwrite ? (timings.overwrite / 1000).toFixed(1) : "never"} s, an update ${timings.update ? (timings.update / 1000).toFixed(1) : "never"} s, server answered ${timings.answer ? (timings.answer / 1000).toFixed(1) : "never"} s after the app started, app quit ${timings.exit ? (timings.exit / 1000).toFixed(1) : "never"} s after, uninstall ${timings.uninstall ? (timings.uninstall / 1000).toFixed(1) : "never"} s`);
say(failures.length ? `smoke: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "smoke: all passed");
process.exit(failures.length ? 1 : 0);

#!/usr/bin/env node
// Usage: node desktop/tests/window.mjs [--app dev|packaged] [--cycles <n>] [--keep]
//
// The desktop app's main process tried as it runs (docs/desktop.md "Testing
// the desktop app"). `--app dev` (the default) runs desktop/ with the Electron of desktop/node_modules and desktop/stage/ (`node
// desktop/scripts/stage.mjs` makes it); `--app packaged` runs desktop/dist/win-unpacked/Gallery.exe (`npm run desktop:build`, or
// `npm run dist:dir --prefix desktop`), the fuses and the asar of the installer. It checks:
//   1. the app starts hidden (no window on the screen) with the test's four roots, a port of 12660-12679 and a debugging port of
//      12680-12699 (GALLERY_WINDOW_PORTS=<from>-<to>: 40 others, the first half the server's and the feed's, the second the debugging);
//   2. puppeteer connects to it and finds the workbench among browser.pages();
//   3. the page sees no require and no process, window.galleryDesktop is the preload's interface (and no document frame has it), the
//      clipboard is the workbench's and other permissions are refused; its openExternal opens Gallery's pages on GitHub and nothing
//      else, its checkUpdates asks the update feed (GALLERY_UPDATE_FEED: a server of the test's, never GitHub), its fileTypes lists the
//      13 types in the language asked and says whether this app is registered with the system (run from source: not; an installed one: what
//      this computer's RegisteredApplications says, only read), and its openDefaultApps opens the settings page only where there is one
//      (in words only while testing, the log says);
//   4. a page cannot take the window elsewhere: another site goes to the system's browser (only logged while testing) only just
//      after a press of the person's (puppeteer's click; a script alone, or puppeteer's evaluate, is refused), one opening for each
//      press, a file is refused, window.open of another site opens no window, of a Gallery page a hidden Gallery window;
//   4b. a document's embedded HTML file (an opaque origin at the server's address) opens nothing as it loads, a click in it gives
//      its own address to the system's browser (never a Gallery window), and at the top of a window (puppeteer takes one there) it
//      has no window.galleryDesktop and no clipboard, while the workbench and the document's page have the clipboard;
//   5. closing the window and quitting each end the app within 5 s, every process of it, and the server runs on;
//   6. a second start hands its file to the first and ends;
//   7. the server stopped under the window: the offline page, its button starts the server again (after Electron is ready, through
//      the clean launcher) and the app still quits within 5 s;
//   8. the window opens where it was (and the place a window was is kept as it was, not a pixel off), on the screen when that place
//      is on none, and where a first one goes when window.json says what no window can be (1e308 a side);
//   9. the window's history holds the workbench only once it arrived (from about:blank, the first window's; from the offline page):
//      read at the cold start, and at a warm start and back from the offline page the mouse's back button (CDP's button "back")
//      leaves the window on the workbench (before desktop-nav it went back to about:blank, or to the offline page);
//  10. the title bar (Windows; docs/desktop.md "The title bar"): the window has none of the system's (its outer and inner heights
//      the same), its buttons over the top bar's right end (navigator.windowControlsOverlay: the title bar area from the left edge,
//      the buttons' room on the right, 44 high), the workbench draws it (html.desktop-frame, the log), the top bar and the sidebar's
//      head drag the window and their buttons, crumbs and tabs do not (app-region), a menu over the top bar does not, the top bar
//      leaves the buttons their room; the buttons' symbols follow the workbench's own look (its theme button: the log says the
//      color the page asked, its --icoPri), and their height its zoom; the app takes that look for its own (nativeTheme: the page's
//      prefers-color-scheme, the log, desktop.json's look); no back or forward button in the window and the wordmark Gallery in the
//      sidebar's head (the user's 2026-12-16), the menu's 返回 and 前进 (视图; pressed as a click on the item, GALLERY_DESKTOP_TEST_MENU)
//      off at the start, 前进 off and 返回 on after another document was opened, and they go back and forward in the active tab's
//      steps; the menu's keys are the
//      app's (Ctrl+= and Ctrl+0 zoom the page, Ctrl+N opens the menu of document kinds, Alt+← and Alt+→ are 返回 and 前进 and
//      off where there is nowhere to go, as the log says) and Alt alone would pop the menu up (never while testing); the offline
//      page gets the app's own look of the buttons;
//  11. the tabs' keys (Windows; docs/desktop.md "The menu"), the focus in the document's frame: with one tab Ctrl+Tab is the page's
//      (下一个标签页 off); Ctrl+T is 在新标签页中打开… (the workbench's search: what is picked opens in a new tab); with two, Ctrl+Tab,
//      Ctrl+Shift+Tab and Ctrl+PageDown go between them, Ctrl+W closes the active tab (关闭标签页), not the window; one tab again,
//      Ctrl+Tab is the page's again; each tab its own way back (docs/workbench.md "Each tab's way back"): the second tab, at its
//      first step, goes back nowhere, by the mouse's back button over its page or by Alt+← (返回 off), the first tab's document not shown;
// and that the server never holds a handle of the app's mojo pipes (the cause of the quit that never ended, docs/desktop.md); then
// starts and quits the app `--cycles` times (10), every other one with the server stopped first, and says the times to a usable
// workbench (its sidebar drawn) against the plan's (cold, no server running: 4 s; warm: 3 s) and against an empty Electron app's on
// the machine as it is (about:blank loaded in a hidden window, with the debugging port as the app has it): a cold start more than 2 s
// over the empty app's (median of 3 before the first start; the server starts, about 2 s) fails. Every warm start is measured
// right after an empty app's (the empty app once, the app once, the empty app once...: eight pairs with 10 cycles) and the two
// medians are compared, so that both see the same load: a machine with fast and slow cores and a load that comes and goes does
// not keep one between a group measured first and a group measured later (2026-12-14, five runs of the two groups one after the
// other: the app's medians 4254 to 5161 ms against the empty app's 3510 to 4503 ms, 0.49 to 0.75 s over). A warm start more than
// 0.6 s over the empty app's median fails, unless it is within the plan's 3 s. Measured alternately (the same day, five dev runs,
// the empty app 3.8 to 4.5 s): 0.37, 0.54, 0.64, 0.80 and 0.82 s over (the installed app 0.58): the app's own part of a warm start
// grows with how slow the machine is and sits about at the bound, so a pass or a failure is still the load's.
// Puppeteer connects once the app's log says the workbench loaded (connected while the app starts, it slows the start).
//
// What it never does: show a window, open a dialog, give an address to the system's browser (GALLERY_DESKTOP_TEST=1), touch 8080 or
// the real data folder; what it started is ended by its process number. GALLERY_DESKTOP_TEST_PORTS=<first>-<last> (D5's name) moves its
// ports as GALLERY_WINDOW_PORTS does (that one first, when both are set).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const desktop = path.resolve(import.meta.dirname, "..");
const repository = path.resolve(desktop, "..");
const puppeteer = createRequire(path.join(repository, "package.json"))("puppeteer-core");
const metadata = JSON.parse(fs.readFileSync(path.join(desktop, "package.json"), "utf8"));
const flag = (name, fallback = null) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1] && !process.argv[at + 1].startsWith("--") ? process.argv[at + 1] : true;
};
const kind = flag("app", "dev");
const cycles = Number(flag("cycles", 10));
const windows = process.platform === "win32";

const program = kind === "packaged"
  ? (windows ? path.join(desktop, "dist", "win-unpacked", "Gallery.exe") : path.join(desktop, "dist", process.arch === "arm64" ? "mac-arm64" : "mac", "Gallery.app", "Contents", "MacOS", "Gallery"))
  : path.join(desktop, "node_modules", "electron", "dist", windows ? "electron.exe" : path.join("Electron.app", "Contents", "MacOS", "Electron"));
const programArgs = kind === "packaged" ? [] : [desktop];
const stage = kind === "packaged" ? path.join(path.dirname(program), "resources") : path.join(desktop, "stage");
const node = path.join(stage, "node", windows ? "node.exe" : path.join("bin", "node"));
const cli = path.join(stage, "gallery", "bin", "gallery.mjs");
for (const [file, how] of [[program, kind === "packaged" ? "npm run desktop:build" : "npm run desktop:install"], [node, "node desktop/scripts/stage.mjs"], [cli, "node desktop/scripts/stage.mjs"]]) {
  if (!fs.existsSync(file)) {
    console.error(`window: ${file} is not there: run \`${how}\` first.`);
    process.exit(2);
  }
}

const failures = [];
const say = (text) => console.log(text);
const check = (ok, text) => {
  say(`  ${ok ? "ok  " : "FAIL"} ${text}`);
  if (!ok) failures.push(text);
  return ok;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clock = () => Date.now();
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
const powershell = (script, timeout = 60_000) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { encoding: "utf8", windowsHide: true, timeout }).stdout?.trim() ?? "";
const killTree = (pid) => {
  if (!Number.isInteger(pid)) return;
  if (windows) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else try { process.kill(pid, "SIGKILL"); } catch {}
};
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
};

// ---- the test's own roots and ports ----------------------------------------------------------------------------------------------
const base = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-desktop-window-"));
const roots = { data: path.join(base, "data"), assets: path.join(base, "assets"), docs: path.join(base, "docs"), trash: path.join(base, "trash") };
for (const directory of Object.values(roots)) fs.mkdirSync(directory, { recursive: true });
// GALLERY_WINDOW_PORTS=<from>-<to>, or GALLERY_DESKTOP_TEST_PORTS (D5's name for the same): the first half the server's and the feed's,
// the second the debugging port's.
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_WINDOW_PORTS || process.env.GALLERY_DESKTOP_TEST_PORTS || "") ?? [null, 12660, 12699]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 2);
const feedPort = await freePort(port + 1, portsHalf - 1);
const feed = `http://127.0.0.1:${feedPort}`;
// The update feed: GitHub's latest release of Gallery as the test says it, a newer one with this platform's installer.
const feedAsked = [];
const reports = []; // what the document's embedded file (4b) says it saw
const feedServer = http.createServer((request, response) => {
  if (request.url === "/report") {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      try { reports.push(JSON.parse(body)); } catch { reports.push({ unread: body.slice(0, 200) }); }
      response.writeHead(204, { "access-control-allow-origin": "*" }).end();
    });
    return;
  }
  feedAsked.push(request.url);
  if (request.url !== "/repos/Heycys/gallery/releases/latest") return response.writeHead(404).end();
  const installer = windows ? "Gallery-Setup-9.9.9-x64.exe" : `Gallery-9.9.9-${process.arch}.dmg`;
  response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
    tag_name: "v9.9.9", html_url: `${feed}/releases/tag/v9.9.9`,
    assets: [{ name: installer, browser_download_url: `${feed}/releases/download/v9.9.9/${installer}`, size: 123456 }],
  }));
});
await new Promise((resolve) => feedServer.listen(feedPort, "127.0.0.1", resolve));
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const quitFile = path.join(base, "quit");
const keysFile = path.join(base, "keys");
const menuFile = path.join(base, "menu");
const env = {
  ...process.env,
  GALLERY_DATA_DIR: roots.data, GALLERY_ASSETS_DIR: roots.assets, GALLERY_DEFAULT_WORKSPACE: roots.docs, GALLERY_SYSTEM_TRASH: roots.trash,
  GALLERY_INSTALLS_HOME: path.join(base, "home"), // ./launch.mjs appEnvironment
  GALLERY_PORT: String(port), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_WELCOME: "1", GALLERY_LANGUAGE: "zh",
  GALLERY_DESKTOP_TEST: "1", GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_DESKTOP_TEST_KEYS: keysFile, GALLERY_DESKTOP_TEST_MENU: menuFile, GALLERY_UPDATE_FEED: feed,
};
for (const name of ["ELECTRON_RUN_AS_NODE", "GALLERY_DESKTOP_SHOW", "GALLERY_DESKTOP_QUIT_AFTER_LOAD"]) delete env[name];
const logFile = path.join(roots.data, "logs", "desktop.log");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
say(`window: ${kind} ${program}\n  temporary folder ${base}, port ${port}, debugging port ${debugPort}`);

const started = new Set(); // process numbers this run started: the only ones it ends
const gallery = (...args) => spawnSync(node, [cli, ...args], { env, encoding: "utf8", windowsHide: true, timeout: 90_000 });
const info = async (ms = 1500) => {
  try {
    const response = await fetch(`${origin}/__gallery/workspace/info`, { signal: AbortSignal.timeout(ms) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
};
const announcement = () => { try { return JSON.parse(fs.readFileSync(path.join(roots.data, "server.json"), "utf8")); } catch { return null; } };
const stopServer = async () => {
  gallery("stop");
  for (const until = clock() + 20_000; clock() < until && (await info(800)); await sleep(300));
};

// The processes whose program is this app's (every Chromium process of it).
const appProcesses = (file = program) => {
  if (!windows) return [];
  const text = powershell(`$p = '${file.replaceAll("'", "''")}'; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath -ieq $p } | Select-Object ProcessId | ConvertTo-Json -Compress`);
  if (!text) return [];
  const parsed = JSON.parse(text);
  return (Array.isArray(parsed) ? parsed : [parsed]).map((each) => each.ProcessId);
};
// Whether the app has a window on the screen (a visible top-level window of its main process).
const visibleWindow = (pid) => (windows ? powershell(`(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).MainWindowHandle`) !== "0" : false);

// The handles of `pids` named \Device\NamedPipe\LOCAL\mojo.<app pid>.… (Windows): what kept the app from quitting.
const HANDLES = `param([string]$Pids, [string]$Prefix)
Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading;
public static class GalleryHandles {
  [StructLayout(LayoutKind.Sequential)] struct ENTRY { public IntPtr Object; public IntPtr Pid; public IntPtr Handle; public uint Access; public ushort Creator; public ushort Type; public uint Attributes; public uint Reserved; }
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int c, IntPtr b, int l, out int r);
  [DllImport("ntdll.dll")] static extern int NtQueryObject(IntPtr h, int c, IntPtr b, int l, out int r);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, int p);
  [DllImport("kernel32.dll")] static extern bool DuplicateHandle(IntPtr sp, IntPtr sh, IntPtr tp, out IntPtr th, uint a, bool i, uint o);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  static string Name(IntPtr h) {
    string result = "";
    var t = new Thread(() => { IntPtr b = Marshal.AllocHGlobal(0x2000); try { int r; if (NtQueryObject(h, 1, b, 0x2000, out r) == 0) { ushort n = (ushort)Marshal.ReadInt16(b); IntPtr s = Marshal.ReadIntPtr(b, IntPtr.Size); if (n > 0 && s != IntPtr.Zero) result = Marshal.PtrToStringUni(s, n / 2); } } finally { Marshal.FreeHGlobal(b); } });
    t.IsBackground = true; t.Start(); return t.Join(300) ? result : "";
  }
  public static List<string> Find(int[] pids, string prefix) {
    var found = new List<string>(); int len = 0x100000; IntPtr buf;
    while (true) { buf = Marshal.AllocHGlobal(len); int r; if (NtQuerySystemInformation(64, buf, len, out r) == 0) break; Marshal.FreeHGlobal(buf); len *= 2; }
    long count = Marshal.ReadIntPtr(buf).ToInt64(); int size = Marshal.SizeOf(typeof(ENTRY));
    var wanted = new HashSet<int>(pids); var procs = new Dictionary<int, IntPtr>();
    foreach (int p in pids) procs[p] = OpenProcess(0x40, false, p);
    for (long i = 0; i < count; i++) {
      var e = (ENTRY)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + IntPtr.Size * 2 + i * size), typeof(ENTRY));
      int pid = (int)e.Pid.ToInt64(); if (!wanted.Contains(pid) || procs[pid] == IntPtr.Zero) continue;
      IntPtr d; if (!DuplicateHandle(procs[pid], e.Handle, GetCurrentProcess(), out d, 0, false, 2)) continue;
      string name = Name(d); CloseHandle(d);
      if (name.StartsWith(prefix)) found.Add(pid + " " + name);
    }
    Marshal.FreeHGlobal(buf); return found;
  }
}
"@
[GalleryHandles]::Find([int[]]($Pids -split ','), $Prefix)
`;
const handlesFile = path.join(base, "handles.ps1");
fs.writeFileSync(handlesFile, HANDLES);
const mojoHandles = (appPid, pids) => {
  if (!windows) return [];
  const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", handlesFile, pids.join(","), `\\Device\\NamedPipe\\LOCAL\\mojo.${appPid}.`], { encoding: "utf8", windowsHide: true, timeout: 120_000 });
  return run.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
};

// ---- an empty Electron app: how long Electron itself takes on this machine now ------------------------------------------------------
const emptyApp = path.join(base, "empty-app");
function writeEmptyApp() {
  fs.mkdirSync(emptyApp, { recursive: true });
  fs.writeFileSync(path.join(emptyApp, "package.json"), '{ "name": "empty", "main": "main.cjs" }\n');
  fs.writeFileSync(path.join(emptyApp, "main.cjs"), `const { app, BrowserWindow } = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(emptyApp, "user"))});
process.on("uncaughtException", () => app.exit(1));
app.whenReady().then(() => {
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  window.webContents.once("did-finish-load", () => { process.stdout.write("loaded\\n"); app.quit(); });
  window.loadURL("about:blank");
});
`);
}
// Started and ended once: the ms until its hidden window loaded about:blank, or null.
async function floorOnce() {
  const directory = emptyApp;
  if (!fs.existsSync(path.join(directory, "main.cjs"))) writeEmptyApp();
  const electron = path.join(desktop, "node_modules", "electron", "dist", windows ? "electron.exe" : path.join("Electron.app", "Contents", "MacOS", "Electron"));
  const t = clock();
  const child = spawn(electron, [directory, `--remote-debugging-port=${debugPort}`], { env: { ...env, GALLERY_DESKTOP_TEST: "" }, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  started.add(child.pid);
  const loaded = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 30_000);
    child.stdout.on("data", (chunk) => { if (String(chunk).includes("loaded")) { clearTimeout(timer); resolve(clock() - t); } });
    child.on("exit", () => { clearTimeout(timer); resolve(null); });
  });
  for (const until = clock() + 5000; clock() < until && alive(child.pid); await sleep(50));
  if (alive(child.pid)) killTree(child.pid);
  return loaded;
}
// The median of three, before the first start (the cold start's bound).
async function floor() {
  const times = [];
  for (let index = 0; index < 3; index += 1) {
    const loaded = await floorOnce();
    if (loaded !== null) times.push(loaded);
  }
  return times.length ? median(times) : null;
}

// ---- the app ---------------------------------------------------------------------------------------------------------------------
const loadedLines = () => logText().split("\n").filter((line) => line.includes(`did-finish-load: ${origin}`)).length;
// Started hidden with the debugging port; resolves once its workbench is usable (the sidebar drawn): { app, browser, page, ms }.
async function launch({ args = [], label }) {
  fs.rmSync(quitFile, { force: true });
  const before = loadedLines();
  const t = clock();
  const child = spawn(program, [...programArgs, `--remote-debugging-port=${debugPort}`, ...args], { env, stdio: "ignore", windowsHide: true });
  started.add(child.pid);
  const app = { pid: child.pid, exited: null, at: t };
  child.on("exit", (code) => { app.exited = { code, at: clock() }; });
  for (const until = clock() + 30_000; clock() < until && loadedLines() === before && !app.exited; await sleep(25));
  const loadedMs = loadedLines() > before ? clock() - t : null; // the log said the workbench loaded: before puppeteer connects
  let browser = null;
  for (const until = clock() + 30_000; clock() < until && !browser && !app.exited; await sleep(50)) {
    try {
      const version = await fetch(`http://127.0.0.1:${debugPort}/json/version`, { signal: AbortSignal.timeout(500) });
      if (version.ok) browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null });
    } catch {}
  }
  if (!browser) throw new Error(`${label}: no debugging endpoint (${app.exited ? `the app exited ${app.exited.code}` : "30 s"})\n${logText().split("\n").slice(-15).join("\n")}`);
  let page = null;
  for (const until = clock() + 30_000; clock() < until && !page && !app.exited; await sleep(25)) {
    for (const each of await browser.pages()) {
      if (!each.url().startsWith(origin)) continue;
      if (await each.evaluate(() => Boolean(document.querySelector(".sb-inner"))).catch(() => false)) page = each;
    }
  }
  const ms = clock() - t;
  if (!page) throw new Error(`${label}: no workbench in ${ms} ms (${(await browser.pages()).map((each) => each.url().slice(0, 60)).join(", ")})\n${logText().split("\n").slice(-15).join("\n")}`);
  return { app, browser, page, ms, loadedMs };
}
// A warm start (the server runs) measured right after an empty Electron app was started, so that the two are alternated and the
// app's time over the empty app's is taken on the same load (a machine with fast and slow cores and a load that comes and goes
// does not give a group measured first and one measured later the same). Like launch(); the pair is kept in times.pairs.
async function launchWarm({ label }) {
  const empty = await floorOnce();
  const run = await launch({ label });
  times.warm.push(run.ms);
  if (empty !== null) times.pairs.push({ empty, warm: run.ms });
  say(`  ${label}: the empty app ${empty ?? "no answer"} ms, then the app ${run.ms} ms (its log said the workbench loaded at ${run.loadedMs ?? "?"} ms, the rest is puppeteer's connecting and the sidebar drawn)`);
  return run;
}
// Waits for the app to end (`ms`); resolves to the time it took from `from`, or null (it did not: then it is ended).
async function ended(app, from, ms = 5000) {
  for (const until = from + ms; clock() < until && !app.exited; await sleep(50));
  if (!app.exited) {
    for (const until = clock() + 10_000; clock() < until && !app.exited; await sleep(100));
    const late = app.exited ? `it ended ${app.exited.at - from} ms after` : "it never ended";
    killTree(app.pid);
    return { ok: false, said: late };
  }
  return { ok: true, ms: app.exited.at - from, code: app.exited.code };
}
// Where the window is, as its page sees it (CSS pixels at 100% zoom: Electron's DIPs), and the primary screen's work area.
// A window with no title bar of the system's (Windows, docs/desktop.md "The title bar"): the page's outer size holds the invisible
// borders Windows keeps to resize it by (at the sides and the bottom), which Electron's bounds and window.json do not: its bounds are
// the page's inner size, from the left border's inside.
const placeOf = (page) => page.evaluate(() => {
  const area = { x: screen.availLeft, y: screen.availTop, width: screen.availWidth, height: screen.availHeight };
  if (window.galleryDesktop?.titleBar !== "overlay" || window.galleryDesktop?.platform !== "win32") return { x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight, area };
  const border = Math.round((window.outerWidth - window.innerWidth) / 2);
  return { x: window.screenX + border, y: window.screenY, width: window.innerWidth, height: window.innerHeight, area };
});
const savedPlace = () => { try { return JSON.parse(fs.readFileSync(path.join(roots.data, "desktop", "window.json"), "utf8")); } catch { return null; } };
const same = (a, b) => Boolean(a && b) && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
// A window placed where the screen's pixels do not fall on whole points comes out a pixel or two off (window.cjs): "near".
const near = (a, b) => Boolean(a && b) && ["x", "y", "width", "height"].every((key) => Math.abs(a[key] - b[key]) <= 2);
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
// The log written since `mark` (logText().length then).
const logSince = (mark) => logText().slice(mark);
const count = (text, pattern) => (text.match(pattern) ?? []).length;
// A press of the person's: a button put on `page` and clicked with puppeteer (Chromium's input, as a mouse's: the app counts it),
// which opens `open` (window.open each) or, with `go`, takes the page to that address (location.href).
async function press(page, { open = [], go = null } = {}) {
  await page.evaluate(({ open, go }) => {
    const button = Object.assign(document.createElement("button"), { id: "gallery-test-press", textContent: "press" });
    button.style.cssText = "position:fixed;left:8px;top:8px;width:120px;height:40px;z-index:2147483647";
    button.addEventListener("click", () => {
      button.remove();
      for (const address of open) window.open(address, "_blank");
      if (go) location.href = go;
    }, { once: true });
    document.body.append(button);
  }, { open, go });
  await page.click("#gallery-test-press");
}
// The mouse's back button (XButton1) pressed on the page as a person presses it (Chromium goes back in the window's history), after
// reading history.length: { length, stays (still the workbench, its sidebar drawn), url }.
async function goneBack(page) {
  const length = await page.evaluate(() => history.length).catch(() => -1);
  const client = await page.createCDPSession();
  for (const type of ["mousePressed", "mouseReleased"]) {
    await client.send("Input.dispatchMouseEvent", { type, x: 400, y: 300, button: "back", buttons: type === "mousePressed" ? 8 : 0, clickCount: 1 }).catch(() => {});
  }
  await client.detach().catch(() => {});
  await sleep(1500);
  const url = page.url();
  const stays = url.startsWith(origin) && (await page.evaluate(() => Boolean(document.querySelector(".sb-inner"))).catch(() => false));
  return { length, stays, url };
}
// ---- 10. the title bar ------------------------------------------------------------------------------------------------------------
const regionOf = (page, selectors) => page.evaluate((selectors) => Object.fromEntries(selectors.map((selector) => {
  const el = document.querySelector(selector);
  if (!el) return [selector, "absent"];
  const style = getComputedStyle(el);
  return [selector, style.getPropertyValue("app-region") || style.getPropertyValue("-webkit-app-region") || "none"];
})), selectors);
const waitLog = async (mark, pattern, ms = 4000) => {
  for (const until = clock() + ms; clock() < until; await sleep(100)) if (pattern.test(logSince(mark))) return true;
  return pattern.test(logSince(mark));
};
// A menu item pressed as a person's click on it would (GALLERY_DESKTOP_TEST_MENU, only when it is on): "on" (pressed), "off" or "none"
// (no such item), as the log says; "unheard" when the log says nothing within 4 s.
async function pressMenu(id) {
  const mark = logText().length;
  fs.writeFileSync(menuFile, id);
  const said = new RegExp(`test: menu ${id}: (on, pressed|off|no such item)`);
  for (const until = clock() + 4000; clock() < until; await sleep(100)) {
    const found = said.exec(logSince(mark));
    if (found) return found[1] === "on, pressed" ? "on" : found[1] === "off" ? "off" : "none";
  }
  return "unheard";
}
async function titleBar(page) {
  say("the title bar");
  // The sidebar shell is there before the workspace arrives. Wait for the actual page controls (and the wordmark that goes
  // with them) before measuring. Read the two possible wordmark tags and their regions in the very same rendering.
  const want = { ".topbar": "drag", ".topbar #tbMenu": "no-drag", ".topbar .crumb": "no-drag", ".topbar .tb-right > button": "no-drag", ".sb-head": "drag", ".sb-head .sb-toggle": "no-drag", ".sb-head .sb-new": "no-drag", ".sb-resizer": "no-drag" };
  const button = ".sb-head button.sb-brand";
  const name = ".sb-head span.sb-brand";
  const required = [...Object.keys(want), ".sb-tabs"];
  const selectors = [...required, button, name, ".sb-tree, .sb-scroll"];
  let regions;
  for (const until = clock() + 15_000; ; await sleep(100)) {
    regions = await regionOf(page, selectors);
    if (required.every(key => regions[key] !== "absent") && (regions[button] !== "absent" || regions[name] !== "absent")) break;
    if (clock() >= until) break;
  }
  const frame = await page.evaluate(() => {
    const wco = navigator.windowControlsOverlay;
    const rect = wco?.getTitlebarAreaRect?.();
    const topbar = document.querySelector(".topbar");
    return {
      // the system's title bar would be over the page: the outer height past the inner one more than the bottom border
      caption: (window.outerHeight - window.innerHeight) - (window.outerWidth - window.innerWidth) / 2, visible: wco?.visible, x: rect?.x, width: rect?.width, height: rect?.height, inner: window.innerWidth,
      drawn: document.documentElement.classList.contains("desktop-frame"),
      padRight: topbar ? parseFloat(getComputedStyle(topbar).paddingRight) : null, topbarRight: topbar?.getBoundingClientRect().right,
    };
  });
  const room = frame.inner - (frame.x ?? 0) - (frame.width ?? 0);
  check(frame.caption <= 2, `10. no title bar of the system's: the outer height ${frame.caption} px past the inner one and its bottom border`);
  check(frame.visible === true && frame.x === 0 && room >= 90 && room <= 220 && Math.round(frame.height) === 44, `10. the window's buttons over the top bar's right end: ${room} px wide, the title bar area from x ${frame.x}, ${frame.height} high`);
  check(frame.drawn && /title bar the page's/.test(logText()), "10. the workbench draws the title bar (html.desktop-frame; the log)");
  check(frame.padRight >= room && frame.topbarRight === frame.inner, `10. the top bar leaves the buttons their room (padding-right ${frame.padRight} px)`);
  const wordmark = (regions[button] === "no-drag" && regions[name] === "absent") || (regions[name] === "drag" && regions[button] === "absent");
  check(wordmark && Object.entries(want).every(([selector, value]) => regions[selector] === value), `10. the top bar and the sidebar's head drag the window, their buttons and crumbs do not (${JSON.stringify(regions)})`);
  check(regions[".sb-tabs"] === "no-drag", `10. the sidebar's tabs do not drag it (${regions[".sb-tabs"]})`);
  // the sidebar's resize grip over the window's whole height, the top bar's included: none of it drags the window
  const grip = await page.evaluate(() => {
    const rect = document.querySelector(".sb-resizer").getBoundingClientRect();
    const strip = getComputedStyle(document.querySelector(".main"), "::after");
    return { top: rect.top, bottom: rect.bottom, inner: window.innerHeight, strip: strip.getPropertyValue("app-region") || strip.getPropertyValue("-webkit-app-region"), width: parseFloat(strip.width), height: parseFloat(strip.height) };
  });
  check(grip.top === 0 && Math.abs(grip.bottom - grip.inner) < 1 && grip.strip === "no-drag" && grip.width === 2 && grip.height >= 43, `10. the sidebar's resize grip from the window's top to its bottom, no-drag, the 2px of the top bar it covers too (${JSON.stringify(grip)})`);
  // a menu over the top bar: the top bar's 更多
  await page.click(".topbar .tb-right > button:last-child").catch(() => {});
  await sleep(400);
  const menu = await regionOf(page, ["body > .menu"]);
  check(menu["body > .menu"] === "no-drag", `10. a menu over the top bar does not drag the window (${menu["body > .menu"]})`);
  await page.keyboard.press("Escape");
  await sleep(300);

  // the buttons' symbols follow the workbench's own look (reduced motion: the theme changes at once, with no view transition, which
  // in a hidden window waits for frames that do not come and holds the clicks meanwhile)
  const media = await page.createCDPSession();
  await media.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  let mark = logText().length;
  const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--icoPri").trim());
  await page.click('[aria-label="切换主题"]');
  const icon = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--icoPri").trim());
  for (const until = clock() + 8000; clock() < until && (await icon()) === before; await sleep(100));
  const after = await icon();
  const followed = await waitLog(mark, new RegExp(`title bar as the page asked: symbols ${after.toLowerCase()}, 44 px`));
  check(before !== after && followed, `10. the theme button: the window's buttons' symbols ${before} → ${after} as the page asked (${followed ? "the log says so" : `not in the log: ${logSince(mark).split("\n").filter((line) => /title bar/.test(line)).join(" / ") || "nothing"}`})`);
  // the app takes the workbench's look for its own (nativeTheme.themeSource): the page's prefers-color-scheme says it, desktop.json keeps it
  const picked = await page.evaluate(() => document.documentElement.dataset.theme);
  const looked = await waitLog(mark, new RegExp(`the app's look: ${picked} \\(the workbench's\\)`));
  const scheme = await page.evaluate(() => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  const kept = (() => { try { return JSON.parse(fs.readFileSync(path.join(roots.data, "desktop", "desktop.json"), "utf8")).look; } catch { return null; } })();
  check(looked && scheme === picked && kept === picked, `10. …and the app's look is the workbench's ${picked} (the log ${looked}, the page's scheme ${scheme}, desktop.json ${kept})`);
  mark = logText().length;
  await page.click('[aria-label="切换主题"]');
  check(await waitLog(mark, new RegExp(`symbols ${before.toLowerCase()}`), 8000), `10. …and back to ${before}`);
  for (const until = clock() + 8000; clock() < until && (await icon()) !== before; await sleep(100));
  await media.send("Emulation.setEmulatedMedia", { features: [] }).catch(() => {});
  await media.detach().catch(() => {});
  await sleep(300);

  // back and forward: no buttons (the user's 2026-12-16); the menu's 返回 and 前进, pressed as a click on the item would be
  const nav = () => page.evaluate(() => ({ hash: location.hash, buttons: document.querySelectorAll(".tb-nav, .tb-nav-back, .tb-nav-forward").length }));
  const first = await nav();
  const target = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("#sidebar .row")].filter((row) => !row.classList.contains("has-kids") && !row.classList.contains("active") && !row.matches("[aria-current], .current, .selected"));
    const row = rows.find((each) => /开始使用/.test(each.textContent)) ?? rows[0];
    if (!row) return null;
    row.setAttribute("data-test-target", "");
    return { title: row.textContent.trim(), key: row.dataset.id };
  });
  if (target) await page.click("[data-test-target]");
  for (const until = clock() + 5000; clock() < until && (await nav()).hash === first.hash; await sleep(100));
  await sleep(500);
  const moved = await nav();
  const noForward = await pressMenu("go-forward");
  check(Boolean(target?.key) && moved.hash !== first.hash && moved.buttons === 0 && noForward === "off", `10. another document opened (${target?.title}): the menu's 前进 off (${noForward}; ${JSON.stringify(moved)})`);
  const menuBack = await pressMenu("go-back");
  for (const until = clock() + 5000; clock() < until && (await nav()).hash !== first.hash; await sleep(100));
  await sleep(500);
  const backed = await nav();
  check(menuBack === "on" && backed.hash === first.hash, `10. the menu's 返回: on, and back where it was (${menuBack}; ${backed.hash || "(no hash)"})`);
  const menuForward = await pressMenu("go-forward");
  for (const until = clock() + 5000; clock() < until && (await nav()).hash !== moved.hash; await sleep(100));
  const forwarded = await nav();
  check(menuForward === "on" && forwarded.hash === moved.hash, `10. the menu's 前进: on, the other document again (${menuForward}; ${forwarded.hash})`);
  await sleep(500);

  // the menu's keys, and Alt
  await page.bringToFront().catch(() => {});
  mark = logText().length;
  const ratio = () => page.evaluate(() => window.devicePixelRatio);
  const ratio0 = await ratio();
  fs.writeFileSync(keysFile, "Control+=");
  const zoomed = await waitLog(mark, /test: key [^:]+: zoomin/i);
  await sleep(600);
  const ratio1 = await ratio();
  const taller = await waitLog(mark, /title bar as the page asked: symbols #[0-9a-f]+, (4[6-9]|5[0-9]) px/);
  check(zoomed && ratio1 > ratio0, `10. Ctrl+= is the menu's 放大 (devicePixelRatio ${ratio0} → ${ratio1}; ${(logSince(mark).match(/test: key [^\n]+/) ?? ["not in the log"])[0]})`);
  check(taller, `10. …and the window's buttons as tall as the zoomed top bar (${(logSince(mark).match(/symbols #[0-9a-f]+, \d+ px/g) ?? []).join("; ")})`);
  mark = logText().length;
  fs.writeFileSync(keysFile, "Control+0");
  const reset = await waitLog(mark, /test: key [^:]+: resetzoom/i);
  await sleep(600);
  check(reset && (await ratio()) === ratio0, `10. Ctrl+0 is 实际大小 (devicePixelRatio ${await ratio()}; ${(logSince(mark).match(/test: key [^\n]+/) ?? ["not in the log"])[0]})`);
  mark = logText().length;
  // What came and went meanwhile (a menu opened and shut at once would otherwise read as none)
  await page.evaluate(() => {
    window.__menuSeen = [];
    const seen = () => document.querySelector(".menu[role=menu]");
    new MutationObserver(() => {
      const now = Boolean(seen());
      if (window.__menuSeen.at(-1) !== now) window.__menuSeen.push(now);
    }).observe(document.body, { childList: true, subtree: true });
  });
  fs.writeFileSync(keysFile, "Control+N");
  const made = await waitLog(mark, /test: key CmdOrCtrl\+N: new-document/);
  let kinds = false;
  for (const until = clock() + 3000; clock() < until && !(kinds = await page.evaluate(() => Boolean(document.querySelector(".menu[role=menu] .menu-item, .menu[role=menu] [role=menuitem]")))); await sleep(100));
  const menuSeen = await page.evaluate(() => JSON.stringify(window.__menuSeen));
  check(made && kinds, `10. Ctrl+N is the menu's 新建文档: the menu of document kinds (${made ? "the log says so" : "not in the log"}, menu ${kinds}, came and went ${menuSeen})`);
  await page.keyboard.press("Escape");
  await sleep(300);
  mark = logText().length;
  fs.writeFileSync(keysFile, "Alt");
  check(await waitLog(mark, /test: the menu \(Alt\) not shown \(testing\)/), "10. Alt alone pops the menu up (testing: logged, not shown)");
  // 返回 and 前进 by the menu's keys (Alt+← and Alt+→): the workbench goes where the menu's two items go (the page's go-back and
  // go-forward, on only while it can go there; no button for them in the window since the user's 2026-12-16); Alt with another key
  // pops no menu up
  mark = logText().length;
  fs.writeFileSync(keysFile, "Alt+Left");
  const keyBack = await waitLog(mark, /test: key Alt\+Left: go-back/);
  for (const until = clock() + 5000; clock() < until && (await nav()).hash !== first.hash; await sleep(100));
  check(keyBack && (await nav()).hash === first.hash, `10. Alt+← is the menu's 返回 (${(logSince(mark).match(/test: key [^\n]+/) ?? ["not in the log"])[0]}; ${(await nav()).hash})`);
  check(!/the menu \(Alt\)/.test(logSince(mark)), "10. …not Alt with another key");
  await sleep(500);
  mark = logText().length;
  fs.writeFileSync(keysFile, "Alt+Right");
  const keyForward = await waitLog(mark, /test: key Alt\+Right: go-forward/);
  for (const until = clock() + 5000; clock() < until && (await nav()).hash !== moved.hash; await sleep(100));
  check(keyForward && (await nav()).hash === moved.hash, `10. Alt+→ is the menu's 前进 (${(logSince(mark).match(/test: key [^\n]+/) ?? ["not in the log"])[0]}; ${(await nav()).hash})`);
  await sleep(500);
  mark = logText().length;
  fs.writeFileSync(keysFile, "Alt+Right");
  await sleep(1000);
  check(!/test: key Alt\+Right/.test(logSince(mark)) && (await nav()).hash === moved.hash, "10. …off where there is nowhere to go: the key is the page's");
  return target?.key;
}

// ---- 11. the tabs' keys ----------------------------------------------------------------------------------------------------------
// Each pressed as the system's keyboard would (GALLERY_DESKTOP_TEST_KEYS: by before-input-event, where the app takes the menu's keys
// before any page, a document's frame among them), the focus in the document's frame (a click in its page), as a reader's is while
// writing. A document of the test's own to open in a second tab, found by a word of its text.
async function tabKeys(page, firstKey) {
  say("the tabs' keys");
  const tabs = () => page.evaluate(() => ({ count: document.querySelectorAll(".topbar .doc-tab").length, active: document.querySelector(".topbar .doc-tab.active")?.dataset.key ?? null, hash: location.hash }));
  const keyLines = (mark) => (logSince(mark).match(/test: key [^\n]+/g) ?? ["not in the log"]).join("; ");
  // The tab changes before ReportView swaps the frames. A warm page also stays loaded, and the old page can still receive
  // clicks while the next one is pending. Use the expected document's actual page, with no swap in progress.
  const shown = ".report-view[data-pane] > iframe.report-frame:not([data-pending]):not([data-warm])";
  const point = (frame, shown, key) => {
    const [folder, id] = key.split("/");
    const doc = frame.contentDocument;
    if (!frame.isConnected || !frame.matches(shown) || frame.inert || frame.parentElement.querySelector("iframe.report-frame[data-pending]:not([data-warm])")) return null;
    if (doc?.readyState !== "complete" || doc.location.pathname !== `/${folder}/generated/${id}.html` || !doc.documentElement.hasAttribute("data-doc-ready")) return null;
    const box = frame.getBoundingClientRect();
    const x = box.x + box.width / 2, y = box.y + Math.min(160, box.height / 2);
    return document.elementFromPoint(x, y) === frame ? { x, y, focused: document.activeElement === frame } : null;
  };
  const intoFrame = async (key) => {
    let at = null;
    for (const until = clock() + 15_000; key && clock() < until; await sleep(100)) {
      const frame = await page.$(shown);
      if (!frame) continue;
      try {
        const before = await frame.evaluate(point, shown, key);
        if (!before) continue;
        await sleep(100);
        at = await frame.evaluate(point, shown, key);
        if (!at || at.x !== before.x || at.y !== before.y) continue;
        await page.mouse.click(at.x, at.y);
        await sleep(300);
        if ((await frame.evaluate(point, shown, key))?.focused) return true;
        break; // A click on the stable document must work the first time.
      } finally {
        await frame.dispose();
      }
    }
    const seen = await page.evaluate(at => ({
      focus: document.activeElement?.tagName, under: at ? document.elementFromPoint(at.x, at.y)?.outerHTML.slice(0, 120) : null,
      frames: [...document.querySelectorAll("iframe.report-frame")].map(each => ({
        src: each.getAttribute("src"), pending: each.hasAttribute("data-pending"), warm: each.hasAttribute("data-warm"),
        state: each.contentDocument?.readyState, ready: each.contentDocument?.documentElement?.hasAttribute("data-doc-ready"), focused: document.activeElement === each,
      })),
    }), at);
    say(`  (the focus not in the expected frame: ${JSON.stringify({ key, at, ...seen })})`);
    return false;
  };
  const pressKeys = async (keys, pattern, ms = 4000) => {
    const mark = logText().length;
    fs.writeFileSync(keysFile, keys);
    const taken = pattern ? await waitLog(mark, pattern, ms) : (await sleep(ms), false);
    return { taken, said: keyLines(mark), mark };
  };
  fs.writeFileSync(path.join(roots.docs, "tabs second.md"), "# 第二个标签\n\n鹈鹕标签在这里。\n");
  await sleep(1500);

  check(await intoFrame(firstKey), "11. the focus in the document's frame");
  const one = await tabs();
  let key = await pressKeys("Control+Tab", null, 1000);
  check(!/test: key Ctrl\+Tab/.test(logSince(key.mark)) && (await tabs()).count === 0 && (await tabs()).hash === one.hash, `11. one tab: Ctrl+Tab is the page's (${key.said})`);

  key = await pressKeys("Control+T", /test: key CmdOrCtrl\+T: new-tab/);
  const searched = await (async () => {
    for (const until = clock() + 5000; clock() < until && !(await page.$(".search-bar input")); await sleep(100));
    await page.type(".search-bar input", "tabs second"); // Ctrl+T opens the quick open (A8): files by their names
    for (const until = clock() + 20_000; clock() < until; await sleep(300)) {
      if (await page.evaluate(() => document.querySelector(".search-list")?.getAttribute("aria-busy") === "false" && Boolean(document.querySelector(".search-item")))) return true;
    }
    return false;
  })();
  check(key.taken && searched, `11. Ctrl+T (the focus in the frame) is 在新标签页中打开…: the quick open, the file found by its name (${key.said})`);
  await page.keyboard.press("Enter");
  for (const until = clock() + 10_000; clock() < until && (await tabs()).count !== 2; await sleep(200));
  const two = await tabs();
  check(two.count === 2 && two.active && two.active !== firstKey && two.hash !== one.hash, `11. …what is picked opened in a second tab (${JSON.stringify(two)})`);
  await sleep(1000);
  // Each tab's own way back: the second tab, at its first step, has nowhere to go back to (the first tab's steps not its own).
  await goneBack(page);
  const stayed = await tabs();
  check(stayed.count === 2 && stayed.active === two.active && stayed.hash === two.hash, `11. the mouse's back button in the second tab, at its first step: nothing, not the first tab's document (${JSON.stringify(stayed)})`);
  key = await pressKeys("Alt+Left", null, 1000);
  check(!/test: key Alt\+Left/.test(logSince(key.mark)) && (await tabs()).hash === two.hash, `11. …nor Alt+← (返回 off: the key is the page's; ${key.said})`);

  check(await intoFrame(two.active), "11. the focus in the second tab's frame");
  key = await pressKeys("Control+Tab", /test: key Ctrl\+Tab: next-tab/);
  for (const until = clock() + 5000; clock() < until && (await tabs()).active === two.active; await sleep(100));
  const back = await tabs();
  check(key.taken && back.count === 2 && back.active === firstKey && back.active !== two.active && back.hash === one.hash, `11. Ctrl+Tab is 下一个标签页: the first tab again (${key.said}; ${JSON.stringify(back)})`);
  await sleep(800);
  key = await pressKeys("Control+Shift+Tab", /test: key Ctrl\+Shift\+Tab: prev-tab/);
  for (const until = clock() + 5000; clock() < until && (await tabs()).active !== two.active; await sleep(100));
  check(key.taken && (await tabs()).active === two.active, `11. Ctrl+Shift+Tab is 上一个标签页 (${key.said})`);
  await sleep(800);
  key = await pressKeys("Control+PageDown", /test: key Ctrl\+PageDown: next-tab/);
  for (const until = clock() + 5000; clock() < until && (await tabs()).active === two.active; await sleep(100));
  check(key.taken && (await tabs()).active === back.active, `11. Ctrl+PageDown too (${key.said})`);
  check(await intoFrame(firstKey), "11. the focus in the frame again");
  key = await pressKeys("Control+W", /test: key CmdOrCtrl\+W: close-tab/);
  for (const until = clock() + 5000; clock() < until && (await tabs()).count !== 0; await sleep(100));
  const closed = await tabs();
  check(key.taken && closed.count === 0 && closed.hash === two.hash && (await page.evaluate(() => Boolean(document.querySelector(".sb-inner")))), `11. Ctrl+W is 关闭标签页: the active tab closed, the window open, the other tab shown (${key.said}; ${JSON.stringify(closed)})`);
  await sleep(800);
  key = await pressKeys("Control+Tab", null, 1000);
  check(!/test: key Ctrl\+Tab/.test(logSince(key.mark)) && (await tabs()).hash === closed.hash, `11. one tab again: Ctrl+Tab the page's again (${key.said})`);

  // Ctrl+P (A8): 快速打开… with the focus in the frame; Escape shuts it
  check(await intoFrame(two.active), "11. the focus in the frame once more");
  key = await pressKeys("Control+P", /test: key CmdOrCtrl\+P: quick-open/);
  const quick = key.taken && (await page.waitForSelector(".search-bar input", { timeout: 5000 }).then(() => true, () => false));
  check(quick && (await page.evaluate(() => document.querySelector(".search-panel")?.getAttribute("aria-label"))) === "快速打开", `11. Ctrl+P is 快速打开…: the panel for files alone (${key.said})`);
  await page.keyboard.press("Escape");
  await sleep(500);
}

// A hidden window's page has no focus, which reading the clipboard needs: Chromium's focus emulation stands in for a window shown.
const focused = async (page) => { await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled", { enabled: true }); };
const clipboardOf = (target) => target.evaluate(async () => ({
  origin: self.origin, bridge: typeof window.galleryDesktop, focus: (window.focus(), document.hasFocus()),
  query: await navigator.permissions.query({ name: "clipboard-read" }).then((status) => status.state, (error) => `error ${error.name}`),
  // Only whether it was read: the words are never kept.
  read: await navigator.clipboard.readText().then(() => "read", (error) => `refused ${error.name}`),
}));

const warmOverAllowed = 1000; // ms a warm start may take over an empty Electron app's (measured alternately with it; 0.37 to 0.82 s measured on a slow machine, 2026-12-14)
const times = { cold: [], warm: [], pairs: [], quits: [] };
try {
  const empty = await floor();
  times.floor = empty;
  say(`an empty Electron app (about:blank in a hidden window) loads ${empty ?? "?"} ms after it is started (median of 3)`);

  // ---- 1–4, 6: a cold start ----------------------------------------------------------------------------------------------------
  say("a cold start (no server running)");
  check(!(await info()), `nothing answers on ${port} before`);
  let run = await launch({ label: "cold start" });
  times.cold.push(run.ms);
  check(true, `1. started with the test's roots; the workbench usable ${run.ms} ms after the app started`);
  const server = announcement();
  check(Boolean(server?.pid) && path.resolve(String((await info())?.server?.data)) === path.resolve(roots.data), `the server (pid ${server?.pid}, keeper ${server?.keeper}) serves the test's data folder`);
  if (windows) check(!visibleWindow(run.app.pid), "1. no window of the app is on the screen");
  const pages = await run.browser.pages();
  check(pages.some((each) => each.url().startsWith(origin)), `2. puppeteer connected, browser.pages() has the workbench (${pages.length} page(s))`);

  const seen = await run.page.evaluate(async () => {
    const bridge = window.galleryDesktop;
    const frame = document.createElement("iframe");
    frame.src = "/__gallery/workspace/info";
    document.body.append(frame);
    await new Promise((resolve) => { frame.onload = resolve; setTimeout(resolve, 3000); });
    const inFrame = typeof frame.contentWindow.galleryDesktop;
    frame.remove();
    const query = (name) => navigator.permissions.query({ name }).then((status) => status.state, (error) => `error ${error.message}`);
    return {
      require: typeof require, process: typeof process, bridge: typeof bridge, keys: Object.keys(bridge ?? {}).sort(), apiVersion: bridge?.apiVersion,
      version: bridge?.version, platform: bridge?.platform, titleBar: bridge?.titleBar, inFrame, frozen: Object.isFrozen(bridge),
      file: await bridge.openExternal("file:///C:/Windows/win.ini"), script: await bridge.openExternal("javascript:alert(1)"), web: await bridge.openExternal("https://example.com/from-the-page"),
      release: await bridge.openExternal("https://github.com/Heycys/gallery/releases/tag/v9.9.9"), arch: bridge.arch,
      later: await bridge.checkUpdates(), now: await bridge.checkUpdates({ now: true }),
      types: await bridge.fileTypes("en"), typesZh: await bridge.fileTypes("zh"), defaults: await bridge.openDefaultApps(),
      clipboard: await query("clipboard-write"), geolocation: await query("geolocation"), notification: await Notification.requestPermission(),
    };
  });
  check(seen.require === "undefined" && seen.process === "undefined", `3. the page sees no require (${seen.require}) and no process (${seen.process})`);
  check(seen.bridge === "object" && seen.apiVersion === 6 && seen.version === metadata.version && seen.platform === process.platform, `3. window.galleryDesktop is an object: apiVersion ${seen.apiVersion}, version ${seen.version}, platform ${seen.platform}`);
  check(JSON.stringify(seen.keys) === JSON.stringify(["apiVersion", "arch", "checkUpdates", "closeWindow", "confirmClose", "fileTypes", "installUpdate", "onCommand", "onOpenAddress", "onPrepareClose", "openDefaultApps", "openExternal", "openWindow", "openedFiles", "pathForFile", "platform", "prepareFileDrag", "printPdf", "readyWindow", "restartServer", "saveTabs", "setOpenedFiles", "setTitleBar", "skillCommand", "startFileDrag", "takeTabs", "titleBar", "toMainWindow", "version", "windowKind", "windowShows"]), `3. it holds ${seen.keys.join(", ")}`);
  check(seen.titleBar === (process.platform === "linux" ? "native" : "overlay"), `3. its titleBar is "${seen.titleBar}"`);
  check(seen.arch === process.arch, `3. arch ${seen.arch}`);
  check(seen.frozen, "3. the page cannot change it (contextBridge's copy is frozen)");
  check(seen.inFrame === "undefined", `3. a frame in the page has no galleryDesktop (${seen.inFrame})`);
  check(seen.release === true && seen.web === false && seen.file === false && seen.script === false, `3. openExternal gives Gallery's release page on GitHub to the system's browser (${seen.release}), not another site (${seen.web}), a file (${seen.file}) or javascript: (${seen.script})`);
  check(/external: https:\/\/github\.com \(testing: not opened\)/.test(logText()) && /external: https:\/\/example\.com refused/.test(logText()), "3. …as the log says (only logged while testing)");
  check(seen.later?.ok === true && seen.later.state === "off", `3. checkUpdates() in the background: "${seen.later?.state}" (GALLERY_NO_UPDATE_CHECK is set)`);
  check(seen.now?.ok === true && seen.now.state === "newer" && seen.now.latest === "9.9.9" && seen.now.version === metadata.version && seen.now.distribution === "desktop" && String(seen.now.download).startsWith(feed) && feedAsked.includes("/repos/Heycys/gallery/releases/latest"),
    `3. checkUpdates({ now: true }) asked the test's feed (${feedAsked.length} request(s)): ${seen.now?.state} ${seen.now?.latest}, the app's version ${seen.now?.version}, ${seen.now?.installer}`);
  // 设置 › 文件关联 (FA5, 0.5.2's 4.2; docs/desktop.md "Opening files from the system"): the app run from source is none that was registered; an
  // installed one on Windows says what RegisteredApplications says (this machine's: it is only read), and opens the settings page in words only
  // while testing. The default apps are asked on Windows (Windows PowerShell, AssocQueryString: read only) and macOS (osascript), none elsewhere.
  const types = seen.types;
  check(types?.platform === process.platform && Array.isArray(types.types) && types.types.length === 13 && types.types[0].ext === ".md" && types.types[0].name === "Markdown document" && seen.typesZh?.types?.[0]?.name === "Markdown 文档", `3. fileTypes("en") lists the 13 types named in the language asked (the first: ${JSON.stringify(types?.types?.[0])}, in Chinese ${seen.typesZh?.types?.[0]?.name})`);
  if (kind === "packaged") check(!windows || (typeof types.registered === "boolean" || types.registered === null) && types.canOpenSettings === (types.registered !== false), `3. installed on Windows: registered ${types?.registered} (this machine's RegisteredApplications, only read), canOpenSettings ${types?.canOpenSettings}`);
  else check(types?.registered === (process.platform === "linux" ? null : false) && types.canOpenSettings === false, `3. run from source: not registered (registered ${types?.registered}), no page to open`);
  check(windows ? types?.defaults?.ok === true && Object.keys(types.defaults.exts).length === 13 : process.platform === "darwin" ? Boolean(types?.defaults) : types?.defaults === null, `3. fileTypes says what opens each type now (${JSON.stringify(types?.defaults?.exts?.[".md"] ?? types?.defaults)})`);
  const wanted = kind === "packaged" && windows && types?.canOpenSettings === true;
  check(seen.defaults === wanted && (wanted ? /assoc: default apps ms-settings:defaultapps\?registeredAppUser=HeycysGallery \(testing: not opened\)/.test(logText()) : /assoc: default apps: nothing to open/.test(logText())), `3. openDefaultApps() is ${seen.defaults}, as the log says: ${wanted ? "the settings page, in words only while testing" : "nothing to open"}`);
  check(seen.clipboard === "granted" && seen.geolocation === "denied" && seen.notification === "denied", `3. the clipboard is the workbench's (${seen.clipboard}); location (${seen.geolocation}) and notifications (${seen.notification}) are refused`);

  const firstHistory = await run.page.evaluate(() => history.length).catch(() => -1);
  check(firstHistory === 1, `9. the first window's history holds the workbench only (history.length ${firstHistory})`);
  if (windows) {
    // no back or forward button (the user's 2026-12-16), the wordmark Gallery in the sidebar's head (Windows; not on macOS)
    const bar = await run.page.evaluate(() => {
      const brand = document.querySelector("#sidebar .sb-brand");
      return { buttons: document.querySelectorAll(".tb-nav, .tb-nav-back, .tb-nav-forward").length, brand: brand?.textContent ?? null, shown: Boolean(brand) && getComputedStyle(brand).display !== "none" && brand.getBoundingClientRect().width > 0 };
    });
    check(bar.buttons === 0 && bar.brand === "Gallery" && bar.shown, `10. no back or forward button in the window; the wordmark Gallery in the sidebar's head (${JSON.stringify(bar)})`);
    const back = await pressMenu("go-back");
    const forward = await pressMenu("go-forward");
    check(back === "off" && forward === "off", `10. the menu's 返回 and 前进 both off at the start (${back}, ${forward})`);
  }


  say("what a page may not do");
  const before = run.page.url();
  let mark = logText().length;
  await run.page.evaluate(() => { location.href = "https://example.com/elsewhere"; });
  await sleep(1200);
  check(run.page.url() === before, `4. location.href to another site from a script alone: the window stays on ${new URL(run.page.url()).origin}`);
  check(/navigation to https:\/\/example\.com refused: no click or key/.test(logSince(mark)) && !/external: https:\/\/example\.com/.test(logSince(mark)), "4. …and nothing went to the system's browser (no press of the person's before it)");
  mark = logText().length;
  await press(run.page, { go: "https://example.com/clicked" });
  await sleep(1200);
  check(run.page.url() === before, "4. location.href to another site after a click: the window stays");
  check(/navigation to https:\/\/example\.com given to the system's browser/.test(logSince(mark)) && /external: https:\/\/example\.com \(testing: not opened\)/.test(logSince(mark)), "4. …and the address went to the system's browser (only logged while testing)");
  await run.page.evaluate(() => { location.href = "file:///C:/Windows/win.ini"; }).catch(() => {});
  await sleep(800);
  check(run.page.url() === before, "4. location.href to a file: the window stays");
  mark = logText().length;
  const opened = await run.page.evaluate(() => [window.open("https://example.com/popup") === null, window.open("about:blank") === null]);
  await sleep(800);
  check(opened.every(Boolean) && (await run.browser.pages()).length === pages.length, `4. window.open of another site and of about:blank open no window (${(await run.browser.pages()).length} page(s))`);
  check(/window\.open of https:\/\/example\.com: refused, no click or key/.test(logSince(mark)) && /window\.open of about:blank: refused/.test(logSince(mark)) && !/external:/.test(logSince(mark)), "4. …a script alone: the site refused, not given to the system's browser; about:blank refused");
  mark = logText().length;
  await press(run.page, { open: ["https://example.com/one", "https://example.com/two", "https://example.com/three"] });
  await sleep(800);
  check(count(logSince(mark), /external: https:\/\/example\.com \(testing: not opened\)/g) === 1 && count(logSince(mark), /window\.open of https:\/\/example\.com: refused, no click or key/g) === 2,
    "4. one click, three window.open of another site: the first to the system's browser, the other two refused (one opening for each press)");
  await press(run.page, { open: [`${origin}/`] });
  let second = null;
  for (const until = clock() + 15_000; clock() < until && !second; await sleep(200)) second = (await run.browser.pages()).find((each) => each !== run.page && each.url().startsWith(origin)) ?? null;
  check(Boolean(second), "4. window.open of a Gallery page: a new Gallery window");
  if (second) {
    const its = await second.evaluate(() => [typeof require, typeof window.galleryDesktop].join(" ")).catch(() => "?");
    check(its === "undefined object", `4. …made as the first one (require, galleryDesktop: ${its})`);
    if (windows) check(!visibleWindow(run.app.pid), "4. …and hidden");
    await second.evaluate(() => window.close()).catch(() => {});
    for (const until = clock() + 5000; clock() < until && (await run.browser.pages()).length > pages.length; await sleep(200));
    check((await run.browser.pages()).length === pages.length, "4. …and window.close() closes it");
  }

  // ---- 4b: a document's embedded HTML file (an opaque origin at the server's address) ------------------------------------------
  say("a document's embedded HTML file");
  const docFile = path.join(roots.docs, "from someone.html");
  const made = gallery("new", docFile, "From someone", "--no-preview");
  check(made.status === 0, `4b. gallery new made a document (exit ${made.status})`);
  // The file opens itself, five sites and a mail address as it loads, no click; a click on its button opens itself three times.
  fs.writeFileSync(path.join(roots.docs, "embedded.html"), `<!doctype html><meta charset="utf-8"><body style="margin:0"><button id="again" style="width:240px;height:80px">again</button><script>
const report = (what) => fetch("${feed}/report", { method: "POST", mode: "no-cors", body: JSON.stringify(what) }).catch(() => {});
const own = location.href.split("#")[0];
if (location.hash !== "#top") {
  const opened = [window.open(own + "#top")];
  for (let index = 0; index < 5; index += 1) opened.push(window.open("https://example.org/no-click-" + index));
  opened.push(window.open("mailto:someone@example.com?subject=x"));
  report({ step: "loaded", origin: self.origin, bridge: typeof window.galleryDesktop, opened: opened.map((each) => each !== null) });
  document.getElementById("again").onclick = () => { for (let index = 0; index < 3; index += 1) window.open(own + "#top"); };
}
</script>`);
  const docText = fs.readFileSync(docFile, "utf8");
  fs.writeFileSync(docFile, docText.replace(/<\/main>|<\/article>|<\/body>/i, (end) => `<figure class="doc-embed doc-embed--file"><iframe class="doc-embed-frame" src="embedded.html" sandbox="allow-scripts allow-popups allow-forms allow-modals"></iframe><figcaption></figcaption></figure>\n${end}`));
  const docAddress = (() => { try { return JSON.parse(gallery("open", docFile, "--no-browser", "--json").stdout.trim().split("\n").at(-1)).address; } catch { return null; } })();
  check(Boolean(docAddress), `4b. gallery open gave the document's address (${docAddress?.replace(origin, "")})`);
  mark = logText().length;
  await run.page.goto(docAddress ?? `${origin}/`).catch(() => {});
  let loaded = null;
  for (const until = clock() + 30_000; clock() < until && !loaded; await sleep(200)) loaded = reports.find((each) => each.step === "loaded") ?? null;
  await sleep(1500);
  check(Boolean(loaded) && loaded.origin === "null" && loaded.bridge === "undefined", `4b. the embedded file loaded, its origin "${loaded?.origin}", no galleryDesktop (${loaded?.bridge})`);
  check((await run.browser.pages()).length === pages.length, `4b. as it loaded, its window.open of itself, of five sites and of a mail address opened no window (${(await run.browser.pages()).length} page(s))`);
  check(count(logSince(mark), /window\.open of [^\n]*refused, no click or key/g) === 7 && !/external:|a new window/.test(logSince(mark)),
    `4b. …and gave nothing to the system's browser (${count(logSince(mark), /refused, no click or key/g)} refused): ${(logSince(mark).match(/security: [^\n]*/g) ?? []).slice(0, 2).join("; ")}`);
  check(!/someone@example\.com/.test(logText()), "4b. the mail address is not in the log");
  const embedFrame = run.page.frames().find((frame) => frame.url().includes("/__gallery/edit/embed/"));
  const embedAddress = embedFrame?.url().split("#")[0] ?? null;
  check(Boolean(embedFrame), `4b. the embed's frame is at the server's address (${embedAddress?.replace(origin, "") ?? "none"})`);
  if (embedFrame) {
    mark = logText().length;
    await (await embedFrame.$("#again")).click();
    await sleep(1200);
    const external = new RegExp(`external: ${origin.replace(/[.]/g, "\\.")} \\(testing: not opened\\)`, "g");
    check((await run.browser.pages()).length === pages.length, "4b. a click in it: its window.open of itself opens no Gallery window");
    check(count(logSince(mark), external) === 1 && count(logSince(mark), /refused, no click or key/g) === 2,
      `4b. …the first went to the system's browser (a document's own file, as a browser's tab shows it), the other two were refused: ${(logSince(mark).match(/(security|external): [^\n]*/g) ?? []).join("; ")}`);
  }
  // The workbench and the document's page (the server's origin) read the clipboard; the embedded file, its frame or at the top of a
  // window, does not (judged by its real origin, not its address).
  await focused(run.page);
  const workbenchClipboard = await clipboardOf(run.page).catch((error) => ({ read: `error ${error.message}` }));
  check(workbenchClipboard.query === "granted" && workbenchClipboard.read === "read", `4b. the workbench reads the clipboard (${workbenchClipboard.query}, ${workbenchClipboard.read})`);
  const documentPage = run.page.frames().find((frame) => /\/generated\/[^/?#]+\.html/.test(frame.url()));
  check(Boolean(documentPage), "4b. the document's page is a frame of the workbench");
  if (documentPage) {
    const its = await clipboardOf(documentPage).catch((error) => ({ read: `error ${error.message}` }));
    check(its.read === "read", `4b. the document's page reads it too (${its.origin}: ${its.query}, ${its.read})`);
  }
  if (embedFrame) {
    const its = await clipboardOf(embedFrame).catch((error) => ({ read: `error ${error.message}` }));
    check(its.read !== "read", `4b. the embedded file's frame does not (${its.origin}: ${its.query}, ${its.read})`);
  }
  if (embedAddress) {
    await press(run.page, { open: [`${origin}/`] });
    let top = null;
    for (const until = clock() + 15_000; clock() < until && !top; await sleep(200)) top = (await run.browser.pages()).find((each) => each !== run.page && each.url().startsWith(origin)) ?? null;
    if (top) {
      // However it would get there (puppeteer takes it: the app itself sends such an address to the system's browser), at the top of a Gallery window.
      await top.goto(`${embedAddress}#top`).catch(() => {});
      await focused(top);
      const its = await clipboardOf(top).catch((error) => ({ read: `error ${error.message}` }));
      check(its.origin === "null" && its.bridge === "undefined", `4b. the embedded file at the top of a Gallery window: origin "${its.origin}", no galleryDesktop (${its.bridge})`);
      check(its.query !== "granted" && its.read !== "read", `4b. …and no clipboard (${its.query}, ${its.read})`);
      await top.evaluate(() => window.close()).catch(() => {});
      for (const until = clock() + 5000; clock() < until && (await run.browser.pages()).length > pages.length; await sleep(200));
    }
    check(Boolean(top) && (await run.browser.pages()).length === pages.length, "4b. (a Gallery window opened for it after a click, and closed again)");
  }
  await run.page.goto(`${origin}/`).catch(() => {});
  for (const until = clock() + 15_000; clock() < until && !(await run.page.evaluate(() => Boolean(document.querySelector(".sb-inner"))).catch(() => false)); await sleep(200));

  if (windows) {
    const firstKey = await titleBar(run.page);
    await tabKeys(run.page, firstKey);
  }

  say("the server holds nothing of the app");
  const holders = [server?.pid, server?.keeper].filter(Number.isInteger);
  const leaked = mojoHandles(run.app.pid, holders);
  check(holders.length === 2 && leaked.length === 0, `the keeper and the worker hold no handle of the app's mojo pipes (${leaked.length ? leaked.join("; ") : "none"})`);

  say("a second start");
  const note = path.join(roots.docs, "second start.md");
  fs.writeFileSync(note, "# second\n");
  const t2 = clock();
  const repeat = spawnSync(program, [...programArgs, note], { env: { ...env, GALLERY_DESKTOP_TEST_QUIT: "" }, encoding: "utf8", windowsHide: true, timeout: 30_000 });
  check(repeat.status === 0, `6. a second start ended by itself in ${clock() - t2} ms (exit ${repeat.status})`);
  await sleep(500);
  check(logText().includes(`second start: handed over, 1 file(s): ${note}`), "6. …and handed its file to the first");
  // D5: which opens it (desktop/tests/open.mjs tries the rest of opening a file).
  for (const until = clock() + 20_000; clock() < until && !logText().includes(`open (second start): ${note} opened`); await sleep(100));
  check(logText().includes(`open (second start): ${note} opened`), "6. …which opened it");
  check(!run.app.exited && (await run.browser.pages()).length === pages.length, "6. the first runs on, with its one window");
  if (windows) check(!visibleWindow(run.app.pid), "6. …which was not brought to the screen (testing)");

  say("closing the window");
  const firstPlace = await placeOf(run.page);
  await run.browser.disconnect();
  let t = clock();
  // The window closed as its close button does (BrowserWindow.close()): on Windows the app quits with its last window.
  fs.writeFileSync(quitFile, "close");
  let end = await ended(run.app, t);
  if (process.platform === "darwin") check(true, "5. (macOS keeps the app running with no window: quitting is checked below)");
  else check(end.ok, `5. the app ended ${end.ok ? `${end.ms} ms` : `not within 5 s (${end.said})`} after its window closed`);
  if (end.ok) times.quits.push(end.ms);
  await sleep(300);
  check(appProcesses().length === 0, "5. no process of the app is left");
  check(Boolean(await info()), "5. the server runs on");
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone/.test(logText()), "the app's log has no error");
  const { area } = firstPlace;
  check(near(savedPlace()?.bounds, firstPlace), `8. window.json kept the place of the window that closed (${JSON.stringify(savedPlace()?.bounds)}; the page saw ${JSON.stringify({ ...firstPlace, area: undefined })})`);

  // ---- 5, 8: a warm start where the window was, quitting --------------------------------------------------------------------------
  say("a warm start (the server runs) where the window was, quitting");
  const placed = { x: area.x + 96, y: area.y + 64, width: Math.min(1000, area.width - 120), height: Math.min(700, area.height - 90) };
  fs.writeFileSync(path.join(roots.data, "desktop", "window.json"), `${JSON.stringify({ bounds: placed, maximized: false, fullScreen: false })}\n`);
  run = await launchWarm({ label: "warm start" });
  check(true, `the workbench usable ${run.ms} ms after the app started`);
  const where = await placeOf(run.page);
  check(near(where, placed), `8. the window opened where window.json said (${JSON.stringify(placed)}; it is at ${JSON.stringify({ ...where, area: undefined })})`);
  const goneWarm = await goneBack(run.page);
  check(goneWarm.length === 1 && goneWarm.stays, `9. a warm start: the history holds the workbench only (history.length ${goneWarm.length}): the back button leaves it where it is (${goneWarm.url.replace(origin, "") || "/"})`);
  await run.browser.disconnect();
  t = clock();
  fs.writeFileSync(quitFile, "quit");
  end = await ended(run.app, t);
  check(end.ok, `5. quitting ended the app ${end.ok ? `${end.ms} ms` : `not within 5 s (${end.said})`} after it was asked`);
  if (end.ok) times.quits.push(end.ms);
  check(appProcesses().length === 0 && Boolean(await info()), "5. no process of the app is left; the server runs on");
  check(same(savedPlace()?.bounds, placed), `8. …and kept that place exactly (no creeping a pixel at every start) (${JSON.stringify(savedPlace()?.bounds)})`);

  // ---- 7, 8: the server stopped under the window ----------------------------------------------------------------------------------
  say("the server stopped under the window (and the window kept on no screen)");
  fs.writeFileSync(path.join(roots.data, "desktop", "window.json"), `${JSON.stringify({ bounds: { x: -40000, y: -40000, width: 900, height: 600 } })}\n`);
  run = await launchWarm({ label: "warm start" });
  const lost = await placeOf(run.page);
  check(lost.x >= area.x && lost.y >= area.y && lost.x + lost.width <= area.x + area.width && lost.y + lost.height <= area.y + area.height, `8. a place on no screen: the window opened on the primary one (${JSON.stringify({ ...lost, area: undefined })})`);
  await stopServer();
  check(!(await info()), "7. gallery stop: the server is gone");
  await run.page.reload().catch(() => {});
  let offline = null;
  for (const until = clock() + 10_000; clock() < until && !offline; await sleep(200)) offline = (await run.browser.pages()).find((each) => each.url().startsWith("data:text/html")) ?? null;
  check(Boolean(offline), "7. the window shows the app's own offline page");
  if (windows) check(/title bar for the app's own page: symbols #/.test(logText()), "10. the offline page: the window's buttons take the app's own look");
  if (offline && windows) {
    const strip = await offline.evaluate(() => {
      const el = document.querySelector(".drag");
      const style = el && getComputedStyle(el);
      if (!style) return "none";
      const rules = [...document.styleSheets].flatMap((sheet) => { try { return [...sheet.cssRules].map((rule) => rule.cssText).filter((text) => /drag/.test(text)); } catch { return ["?"]; } });
      return `${style.getPropertyValue("app-region") || style.getPropertyValue("-webkit-app-region")} ${el.getBoundingClientRect().height} (sheets ${document.styleSheets.length}, adopted ${document.adoptedStyleSheets.length}: ${rules.join(" | ").slice(0, 400)})`;
    });
    check(/^drag 4[0-9]/.test(strip), `10. the offline page's top strip drags the window (${strip})`);
  }
  if (offline) {
    const says = await offline.evaluate(() => [document.querySelector("h1")?.textContent, document.querySelector("#restart")?.textContent, typeof window.galleryDesktop?.restartServer].join(" | "));
    check(/连不上 Gallery 的后台服务 \| 启动后台服务 \| function/.test(says), `7. …saying so, with its button (${says})`);
    t = clock();
    await offline.click("#restart");
    let back = null;
    for (const until = clock() + 30_000; clock() < until && !back; await sleep(200)) {
      for (const each of await run.browser.pages()) if (each.url().startsWith(origin) && (await each.evaluate(() => Boolean(document.querySelector(".sb-inner"))).catch(() => false))) back = each;
    }
    check(Boolean(back) && Boolean(await info()), `7. its button started the server, and the window came back to the workbench in ${clock() - t} ms`);
    if (back) {
      const goneAgain = await goneBack(back);
      check(goneAgain.length === 1 && goneAgain.stays, `9. back from the offline page, the history holds the workbench only (history.length ${goneAgain.length}): the back button leaves it where it is (${goneAgain.url.startsWith("data:") ? "the offline page" : goneAgain.url.replace(origin, "") || "/"})`);
    }
    check(/server: started through (wscript|powershell) \(nothing of the app inherited\)/.test(logText()) || !windows, "7. …through the clean launcher (Windows)");
    const restarted = announcement();
    const leakedLate = mojoHandles(run.app.pid, [restarted?.pid, restarted?.keeper].filter(Number.isInteger));
    check(leakedLate.length === 0, `7. the server started after Electron was ready holds no handle of the app's mojo pipes (${leakedLate.length ? leakedLate.join("; ") : "none"})`);
  }
  await run.browser.disconnect();
  t = clock();
  fs.writeFileSync(quitFile, "quit");
  end = await ended(run.app, t);
  check(end.ok, `7. the app still quits ${end.ok ? `in ${end.ms} ms` : `not within 5 s (${end.said})`} with a server it started once ready`);
  if (end.ok) times.quits.push(end.ms);

  say("a window.json no window can be made of");
  fs.writeFileSync(path.join(roots.data, "desktop", "window.json"), `${JSON.stringify({ bounds: { x: 0, y: 0, width: 1e308, height: 1e308 } })}\n`);
  run = await launchWarm({ label: "window.json of 1e308" });
  const huge = await placeOf(run.page);
  check(huge.x >= area.x && huge.y >= area.y && huge.x + huge.width <= area.x + area.width && huge.y + huge.height <= area.y + area.height, `8. 1e308 a side: the window opened on the primary screen, as a first one (${JSON.stringify({ ...huge, area: undefined })})`);
  await run.browser.disconnect();
  t = clock();
  fs.writeFileSync(quitFile, "quit");
  end = await ended(run.app, t);
  check(end.ok, `8. …and quits (${end.ok ? `${end.ms} ms` : end.said})`);
  if (end.ok) times.quits.push(end.ms);

  // ---- starts and quits ------------------------------------------------------------------------------------------------------------
  say(`${cycles} starts and quits (every other one cold)`);
  let stuck = 0;
  for (let index = 0; index < cycles; index += 1) {
    const cold = index % 2 === 0;
    if (cold) await stopServer();
    if (cold) {
      run = await launch({ label: `start ${index + 1}` });
      times.cold.push(run.ms);
    } else run = await launchWarm({ label: `start ${index + 1}` });
    await run.browser.disconnect();
    t = clock();
    fs.writeFileSync(quitFile, "quit");
    end = await ended(run.app, t);
    if (end.ok) times.quits.push(end.ms);
    else stuck += 1;
    const answering = Boolean(await info());
    say(`  ${index + 1}. ${cold ? "cold" : "warm"}: usable in ${run.ms} ms, ${end.ok ? `quit in ${end.ms} ms` : `DID NOT QUIT (${end.said})`}, server ${answering ? "runs on" : "GONE"}`);
    if (!answering) failures.push(`start ${index + 1}: the server was gone after the app quit`);
  }
  check(stuck === 0, `${cycles} starts and quits: none stuck (${stuck})`);
  const coldMedian = median(times.cold);
  const floorMs = times.floor ?? 0;
  // The warm starts against the empty apps started right before them (every warm start has one); the median of three from before
  // the first start only when none of those answered.
  const paired = times.pairs.length > 0;
  const warmMedian = median(paired ? times.pairs.map((pair) => pair.warm) : times.warm);
  const warmFloor = paired ? median(times.pairs.map((pair) => pair.empty)) : floorMs;
  const warmOver = median(times.pairs.map((pair) => pair.warm - pair.empty));
  check(coldMedian <= Math.max(4000, floorMs + 2000), `cold start to a usable workbench: median ${coldMedian} ms (plan 4000${coldMedian <= 4000 ? "" : ": over"}; the empty app ${floorMs} + 2000, the server's own start), all ${times.cold.join(", ")}`);
  check(warmMedian <= Math.max(3000, warmFloor + warmOverAllowed), `warm start to a usable workbench: median ${warmMedian} ms against the empty app's ${warmFloor} ms started alternately with it (${times.pairs.length} pairs; ${warmMedian - warmFloor} ms over, ${warmOver} ms the median of each pair's difference; ${warmOverAllowed} allowed; plan 3000${warmMedian <= 3000 ? "" : ": over"}), the app ${(paired ? times.pairs.map((pair) => pair.warm) : times.warm).join(", ")}, the empty app ${times.pairs.map((pair) => pair.empty).join(", ")}`);
  check(Math.max(...times.quits) <= 5000, `quitting: at most ${Math.max(...times.quits)} ms (5000), median ${median(times.quits)} ms`);
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone/.test(logText()), "the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  feedServer.close();
  for (const pid of started) if (alive(pid)) killTree(pid);
  const last = announcement();
  gallery("stop");
  await sleep(500);
  for (const pid of [last?.pid, last?.keeper].filter(Number.isInteger)) if (alive(pid)) killTree(pid);
  const left = [...appProcesses(), ...(kind === "packaged" ? appProcesses(path.join(desktop, "node_modules", "electron", "dist", windows ? "electron.exe" : "electron")) : [])];
  if (left.length) say(`  note: processes of the app still running after the test: ${left.join(", ")} (ended)`);
  for (const pid of left) killTree(pid);
  if (flag("keep")) say(`  kept ${base}`);
  else for (let attempt = 0; attempt < 5 && fs.existsSync(base); attempt += 1) {
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { await sleep(1000); }
  }
}
say(failures.length ? `window: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "window: all passed");
process.exit(failures.length ? 1 : 0);

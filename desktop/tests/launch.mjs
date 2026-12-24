// What desktop/tests/pdf.mjs and desktop/tests/open.mjs share (stage D5; docs/desktop.md "Testing the desktop app"): the app to run
// (`--app dev`: desktop/ on desktop/node_modules' Electron and desktop/stage/; `--app packaged`: desktop/dist/win-unpacked), a
// temporary folder for every root Gallery and the app write (the data folder, the asset folder, 我的文档, the system trash, HOME),
// ports of the test's own, and the app started hidden (GALLERY_DESKTOP_TEST=1: no window on the screen, no dialog, nothing given to the
// system's browser, downloads cancelled; GALLERY_NO_AUTOSTART=1) with a debugging port puppeteer connects to once the workbench loaded.
// What a test started is ended by its process number, and nothing else.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const desktop = path.resolve(import.meta.dirname, "..");
export const repository = path.resolve(desktop, "..");
export const puppeteer = createRequire(path.join(repository, "package.json"))("puppeteer-core");
export const windows = process.platform === "win32";
export const flag = (name, fallback = null) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1] && !process.argv[at + 1].startsWith("--") ? process.argv[at + 1] : true;
};
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const clock = () => Date.now();

/** The app to run and what it carries: { kind, program, programArgs, node, cli }; exits 2 saying what to run when something is missing. */
export function theApp(name) {
  const kind = flag("app", "dev");
  const program = kind === "packaged"
    ? (windows ? path.join(desktop, "dist", "win-unpacked", "Gallery.exe") : path.join(desktop, "dist", process.arch === "arm64" ? "mac-arm64" : "mac", "Gallery.app", "Contents", "MacOS", "Gallery"))
    : path.join(desktop, "node_modules", "electron", "dist", windows ? "electron.exe" : path.join("Electron.app", "Contents", "MacOS", "Electron"));
  const stage = kind === "packaged" ? path.join(path.dirname(program), "resources") : path.join(desktop, "stage");
  const node = path.join(stage, "node", windows ? "node.exe" : path.join("bin", "node"));
  const cli = path.join(stage, "gallery", "bin", "gallery.mjs");
  for (const [file, how] of [[program, kind === "packaged" ? "npm run desktop:build" : "npm run desktop:install"], [node, "node desktop/scripts/stage.mjs"], [cli, "node desktop/scripts/stage.mjs"]]) {
    if (!fs.existsSync(file)) {
      console.error(`${name}: ${file} is not there: run \`${how}\` first.`);
      process.exit(2);
    }
  }
  return { kind, program, programArgs: kind === "packaged" ? [] : [desktop], node, cli };
}

export function checker() {
  const failures = [];
  const check = (ok, text) => {
    console.log(`  ${ok ? "ok  " : "FAIL"} ${text}`);
    if (!ok) failures.push(text);
    return ok;
  };
  return { failures, check };
}

export async function freePort(from, to, taken = []) {
  for (let port = from; port <= to; port += 1) {
    if (taken.includes(port)) continue;
    const free = await new Promise((resolve) => {
      const probe = net.createServer();
      probe.once("error", () => resolve(false));
      probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error(`no free port in ${from}-${to}`);
}

export const killTree = (pid) => {
  if (!Number.isInteger(pid)) return;
  if (windows) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else try { process.kill(pid, "SIGKILL"); } catch {}
};
export const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
};
const powershell = (script, timeout = 60_000) => spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { encoding: "utf8", windowsHide: true, timeout }).stdout?.trim() ?? "";
/**
 * The processes whose program is `file` and whose command line names one of `marks` (this test's: its temporary folder, which every
 * Chromium child names as its user data folder, and its debugging port, which the app's own command line names), so that a test never
 * takes another's app (two of them, or window.mjs, may run at once from one checkout).
 */
export function appProcesses(file, marks) {
  if (!windows) return [];
  const like = marks.map((mark) => `$_.CommandLine.Contains('${String(mark).replaceAll("'", "''")}')`).join(" -or ");
  const text = powershell(`$p = '${file.replaceAll("'", "''")}'; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath -ieq $p -and $_.CommandLine -and (${like}) } | Select-Object ProcessId | ConvertTo-Json -Compress`);
  if (!text) return [];
  const parsed = JSON.parse(text);
  return (Array.isArray(parsed) ? parsed : [parsed]).map((each) => each.ProcessId);
}
/**
 * Whether any process of `pids` has a window on the screen (Windows: a visible top-level window; EnumWindows over them all): each
 * as "<pid> <class> '<title>'", a system dialog's class `#32770` (the Print dialog's, an alert's). The input indicator windows Windows
 * makes in every process of a desktop nobody switched to (UAC_InputIndicatorOverlayWnd, UAC Input Indicator: a test run on such a
 * desktop, so that nothing could reach the person's screen) are none of the app's and are left out.
 */
export function visibleWindows(pids) {
  if (!windows || !pids.length) return [];
  const script = `Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class GalleryVisibleWindows {
  delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static List<string> Find(int[] pids) {
    var wanted = new HashSet<int>(pids); var found = new List<string>();
    EnumWindows((h, p) => { uint pid; GetWindowThreadProcessId(h, out pid); if (wanted.Contains((int)pid) && IsWindowVisible(h)) { var s = new StringBuilder(256); GetWindowText(h, s, 256); var c = new StringBuilder(256); GetClassName(h, c, 256); if (c.ToString() != "UAC_InputIndicatorOverlayWnd" && c.ToString() != "UAC Input Indicator") found.Add(pid + " " + c + " '" + s + "'"); } return true; }, IntPtr.Zero);
    return found;
  }
}
"@
[GalleryVisibleWindows]::Find([int[]](${JSON.stringify(pids.join(","))} -split ','))`;
  return powershell(script).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/**
 * A temporary folder for the test (`prefix`), its roots made: { base, data, assets, docs, trash, home }; and the app's environment
 * on them (`port` the server's first port, `more` added).
 */
export function testRoots(prefix) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  const roots = { base, data: path.join(base, "data"), assets: path.join(base, "assets"), docs: path.join(base, "docs"), trash: path.join(base, "trash"), home: path.join(base, "home") };
  for (const directory of Object.values(roots)) fs.mkdirSync(directory, { recursive: true });
  return roots;
}
export function appEnvironment(roots, { port, more = {} }) {
  const env = {
    ...process.env,
    GALLERY_DATA_DIR: roots.data, GALLERY_ASSETS_DIR: roots.assets, GALLERY_DEFAULT_WORKSPACE: roots.docs, GALLERY_SYSTEM_TRASH: roots.trash,
    HOME: roots.home, USERPROFILE: roots.home,
    // Its own gallery update --sync-skills at a first start (main/index.cjs) finds no skill of this machine's user, nor another copy.
    GALLERY_INSTALLS_HOME: roots.home,
    GALLERY_PORT: String(port), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_WELCOME: "1", GALLERY_LANGUAGE: "zh",
    GALLERY_DESKTOP_TEST: "1", GALLERY_UPDATE_FEED: "http://127.0.0.1:9",
    ...more,
  };
  for (const name of ["ELECTRON_RUN_AS_NODE", "GALLERY_DESKTOP_SHOW", "GALLERY_DESKTOP_QUIT_AFTER_LOAD", "GALLERY_SANDBOX", "GALLERY_NO_START"]) delete env[name];
  return env;
}

/**
 * The app, started hidden: resolves once its workbench is usable (the sidebar drawn; `usable`: another selector, for a start that
 * opens the small window alone, which has none) to { app ({ pid, exited }), browser, page }. `started` collects the process numbers to end.
 */
export async function launch({ app: { program, programArgs }, env, debugPort, origin, args = [], logFile, started, label, usable = ".sb-inner" }) {
  const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
  const loaded = () => logText().split("\n").filter((line) => line.includes(`did-finish-load: ${origin}`)).length;
  const before = loaded();
  const child = spawn(program, [...programArgs, `--remote-debugging-port=${debugPort}`, ...args], { env, stdio: "ignore", windowsHide: true });
  started.add(child.pid);
  const app = { pid: child.pid, exited: null };
  child.on("exit", (code) => { app.exited = { code, at: clock() }; });
  for (const until = clock() + 60_000; clock() < until && loaded() === before && !app.exited; await sleep(50));
  let browser = null;
  for (const until = clock() + 30_000; clock() < until && !browser && !app.exited; await sleep(100)) {
    try {
      const version = await fetch(`http://127.0.0.1:${debugPort}/json/version`, { signal: AbortSignal.timeout(500) });
      if (version.ok) browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null });
    } catch {}
  }
  if (!browser) throw new Error(`${label}: no debugging endpoint (${app.exited ? `the app exited ${app.exited.code}` : "30 s"})\n${logText().split("\n").slice(-15).join("\n")}`);
  let page = null;
  for (const until = clock() + 30_000; clock() < until && !page && !app.exited; await sleep(50)) {
    for (const each of await browser.pages()) {
      if (!each.url().startsWith(origin)) continue;
      if (await each.evaluate((usable) => Boolean(document.querySelector(usable)), usable).catch(() => false)) page = each;
    }
  }
  if (!page) throw new Error(`${label}: no workbench (${(await browser.pages()).map((each) => each.url().slice(0, 60)).join(", ")})\n${logText().split("\n").slice(-15).join("\n")}`);
  return { app, browser, page };
}

/** Waits for `test(logText)` (the app's log) to hold, `ms` at most: whether it did. */
export async function logged(logFile, test, ms = 20_000) {
  for (const until = clock() + ms; clock() < until; await sleep(100)) {
    let text = "";
    try { text = fs.readFileSync(logFile, "utf8"); } catch {}
    if (test(text)) return true;
  }
  return false;
}

/** Ends what the test started: its processes, the server of its data folder (gallery stop, then by its process), the app's left processes. */
export async function cleanUp({ started, app, env, roots, marks, keep = false, say = console.log }) {
  for (const pid of started) if (alive(pid)) killTree(pid);
  let announcement = null;
  try { announcement = JSON.parse(fs.readFileSync(path.join(roots.data, "server.json"), "utf8")); } catch {}
  spawnSync(app.node, [app.cli, "stop"], { env, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  await sleep(500);
  for (const pid of [announcement?.pid, announcement?.keeper].filter(Number.isInteger)) if (alive(pid)) killTree(pid);
  const left = appProcesses(app.program, marks);
  if (left.length) say(`  note: processes of the app still running after the test: ${left.join(", ")} (ended)`);
  for (const pid of left) killTree(pid);
  if (keep) say(`  kept ${roots.base}`);
  else for (let attempt = 0; attempt < 5 && fs.existsSync(roots.base); attempt += 1) {
    try { fs.rmSync(roots.base, { recursive: true, force: true }); } catch { await sleep(1000); }
  }
}

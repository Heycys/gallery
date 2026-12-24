#!/usr/bin/env node
// Usage: node desktop/tests/close.mjs [--app dev|packaged] [--only <case,…>] [--kill-after <ms>]
//        [--end-kill <ms>] [--keep]
//
// Closing, quitting and the session ending lose no words (docs/desktop.md
// "Closing, quitting, shutting down"), tried in the app as it runs, hidden: a document of the test's own is opened in the window and
// words are typed into it as an input method types them (CDP's Input.imeSetComposition, then the words committed), then
//   1. close:     the window closed at once (as its close button: on Windows the app quits with it): the file has the words;
//   2. quit:      the app quit at once: the file has them;
//   3. offline:   the server stopped (gallery stop) before typing: a reload asks (testing: 取消, the page stays), the close asks
//                 (testing: 取消, the log says so, the window stays), the words are in the page's crash buffer, not in the file;
//                 then the app is ended by force, the server started again, the document opened: the file has them;
//   4. killed:    the app ended by force a second after typing (--kill-after, ms: before the page's commit, which waits for 1.6 s
//                 of no typing, so only its crash buffer has them): opened again, the file has them;
//   5. logoff:    Windows ending the session as it does (WM_QUERYENDSESSION, then WM_ENDSESSION right after it was answered, sent to
//                 the app's hidden window the moment the last of a run of words is on the page), then the app and the server ended by
//                 force (--end-kill ms after WM_ENDSESSION, 300 by default): the query answered 1 within 2 s (the app holds it back a
//                 moment, SESSION_HOLD, never "preventing shutdown"), nothing asked, opened again the file has every word (handed in
//                 then, or from the crash buffer); before the review of D3 (its #1) a second sleep between the two messages hid that the
//                 app's pages end with WM_ENDSESSION, and the last words were lost;
//   logoff-offline: the same with the server stopped before typing: the words only in the page's crash buffer, which the app had
//                 the page write first (prepare-close's `ending`) and wrote to disk while it held the query;
//   6. menu:      文件 › 新建文档, 添加文件夹… and 检查更新… (macOS: the app menu; else 帮助) are on while the workbench listens and
//                 open its menu, its card and the update result in 设置 › 关于; off on a page that does not listen (pressed through
//                 GALLERY_DESKTOP_TEST_MENU: a key of the menu, Ctrl+N, sent through CDP to a hidden window never reaches the menu);
//                 a navigation the app keeps from happening (another site from a script: refused; after a click: given to the system's
//                 browser) leaves them on, and the close then still asks the page (before desktop-nav both were forgotten as the
//                 navigation started);
//   7. dialogs:   a page's own alert and confirm open nothing and do not wait (disableDialogs while testing; prompt Electron has not);
//   8. debugging: (--app packaged) the installed app takes no --remote-debugging-port (GALLERY_DESKTOP_TEST_DEBUG_OFF=1);
//   9. cards:     a CSV's cell edited while its row changed outside, then (another cell) while the server is stopped: each edit on a
//                 card of the page (which keeps them nowhere else), the close asks, saying the words would be lost (testing: 取消),
//                 the workbench's toast offers them as a file, the window stays (the review of D3, its #0: before, "all of it saved").
// What it never does: show a window or a dialog (GALLERY_DESKTOP_TEST=1, GALLERY_NO_AUTOSTART=1), touch 8080, the real data folder
// or home (its four roots and HOME, USERPROFILE are temporary folders); ports 13140-13179 only (GALLERY_CLOSE_PORTS moves them); what it started is ended by its
// process number.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const desktop = path.resolve(import.meta.dirname, "..");
const repository = path.resolve(desktop, "..");
const puppeteer = createRequire(path.join(repository, "package.json"))("puppeteer-core");
const flag = (name, fallback = null) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1] && !process.argv[at + 1].startsWith("--") ? process.argv[at + 1] : true;
};
const kind = flag("app", "dev");
const only = typeof flag("only") === "string" ? flag("only").split(",") : null;
const doing = (name) => !only || only.includes(name);
const windows = process.platform === "win32";
const killAfter = Number(flag("kill-after", 1000)); // 4: how long after the words are on the page the app is ended (ms)
const endKill = Number(flag("end-kill", 300)); // 5: how long after WM_ENDSESSION the app (and the server) are ended (ms)

const program = kind === "packaged"
  ? (windows ? path.join(desktop, "dist", "win-unpacked", "Gallery.exe") : path.join(desktop, "dist", process.arch === "arm64" ? "mac-arm64" : "mac", "Gallery.app", "Contents", "MacOS", "Gallery"))
  : path.join(desktop, "node_modules", "electron", "dist", windows ? "electron.exe" : path.join("Electron.app", "Contents", "MacOS", "Electron"));
const programArgs = kind === "packaged" ? [] : [desktop];
const stage = kind === "packaged" ? path.join(path.dirname(program), "resources") : path.join(desktop, "stage");
const node = path.join(stage, "node", windows ? "node.exe" : path.join("bin", "node"));
const cli = path.join(stage, "gallery", "bin", "gallery.mjs");
for (const [file, how] of [[program, kind === "packaged" ? "npm run desktop:build" : "npm run desktop:install"], [node, "node desktop/scripts/stage.mjs"], [cli, "node desktop/scripts/stage.mjs"]]) {
  if (!fs.existsSync(file)) {
    console.error(`close: ${file} is not there: run \`${how}\` first.`);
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
const until = async (test, ms = 10_000, every = 100) => {
  for (const end = clock() + ms; clock() < end; await sleep(every)) if (await test()) return true;
  return Boolean(await test());
};

// ---- the test's own roots and ports ----------------------------------------------------------------------------------------------
const base = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-desktop-close-"));
const roots = { data: path.join(base, "data"), assets: path.join(base, "assets"), docs: path.join(base, "docs"), trash: path.join(base, "trash"), home: path.join(base, "home") };
for (const directory of Object.values(roots)) fs.mkdirSync(directory, { recursive: true });
// GALLERY_CLOSE_PORTS=<from>-<to> (40 others): the first half the server's (its last the update feed's, where nothing answers), the
// second the debugging port's.
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_CLOSE_PORTS ?? "") ?? [null, 13140, 13179]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 2);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const quitFile = path.join(base, "quit");
const menuFile = path.join(base, "menu");
const env = {
  ...process.env,
  GALLERY_DATA_DIR: roots.data, GALLERY_ASSETS_DIR: roots.assets, GALLERY_DEFAULT_WORKSPACE: roots.docs, GALLERY_SYSTEM_TRASH: roots.trash,
  HOME: roots.home, USERPROFILE: roots.home, GALLERY_INSTALLS_HOME: roots.home, // ./launch.mjs appEnvironment
  GALLERY_PORT: String(port), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_WELCOME: "1", GALLERY_LANGUAGE: "zh",
  GALLERY_DESKTOP_TEST: "1", GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_DESKTOP_TEST_MENU: menuFile,
  // 检查更新… asks at once: a port of the test's where nothing answers (offline), never GitHub.
  GALLERY_UPDATE_FEED: `http://127.0.0.1:${portsHalf - 1}`,
};
for (const name of ["ELECTRON_RUN_AS_NODE", "GALLERY_DESKTOP_SHOW", "GALLERY_DESKTOP_QUIT_AFTER_LOAD", "GALLERY_DESKTOP_TEST_CONFIRM", "GALLERY_DESKTOP_TEST_DEBUG_OFF"]) delete env[name];
const logFile = path.join(roots.data, "logs", "desktop.log");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const logSince = (mark) => logText().slice(mark);
say(`close: ${kind} ${program}\n  temporary folder ${base}, port ${port}, debugging port ${debugPort}`);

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
  return until(async () => !(await info(800)), 20_000, 300);
};
const appProcesses = (file = program) => {
  if (!windows) return [];
  const text = powershell(`$p = '${file.replaceAll("'", "''")}'; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath -ieq $p } | Select-Object ProcessId | ConvertTo-Json -Compress`);
  if (!text) return [];
  const parsed = JSON.parse(text);
  return (Array.isArray(parsed) ? parsed : [parsed]).map((each) => each.ProcessId);
};
const visibleWindow = (pid) => (windows ? powershell(`(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).MainWindowHandle`) !== "0" : false);

// ---- the document --------------------------------------------------------------------------------------------------------------
const docFile = path.join(roots.docs, "close test.html");
const made = gallery("new", docFile, "关闭测试", "--no-preview");
if (made.status !== 0) throw new Error(`gallery new: ${made.stderr || made.stdout}`);
fs.writeFileSync(docFile, fs.readFileSync(docFile, "utf8").replace("<p></p>", "<p>起点。</p>"));
const fileText = () => fs.readFileSync(docFile, "utf8");

// ---- the app ---------------------------------------------------------------------------------------------------------------------
const loadedLines = () => logText().split("\n").filter((line) => line.includes(`did-finish-load: ${origin}`)).length;
// Started hidden with the debugging port; resolves once its workbench is usable (the sidebar drawn): { app, browser, page }.
async function launch({ label, extra = {} }) {
  fs.rmSync(quitFile, { force: true });
  fs.rmSync(menuFile, { force: true });
  const before = loadedLines();
  const child = spawn(program, [...programArgs, `--remote-debugging-port=${debugPort}`], { env: { ...env, ...extra }, stdio: "ignore", windowsHide: true });
  started.add(child.pid);
  const app = { pid: child.pid, exited: null };
  child.on("exit", (code) => { app.exited = { code, at: clock() }; });
  await until(() => loadedLines() > before || app.exited, 40_000, 25);
  let browser = null;
  for (const end = clock() + 30_000; clock() < end && !browser && !app.exited; await sleep(50)) {
    try {
      const version = await fetch(`http://127.0.0.1:${debugPort}/json/version`, { signal: AbortSignal.timeout(500) });
      if (version.ok) browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}`, defaultViewport: null, protocolTimeout: 60_000 });
    } catch {}
  }
  if (!browser) throw new Error(`${label}: no debugging endpoint (${app.exited ? `the app exited ${app.exited.code}` : "30 s"})\n${logText().split("\n").slice(-15).join("\n")}`);
  let page = null;
  for (const end = clock() + 30_000; clock() < end && !page && !app.exited; await sleep(50)) {
    for (const each of await browser.pages()) {
      if (each.url().startsWith(origin) && (await each.evaluate(() => Boolean(document.querySelector(".sb-inner"))).catch(() => false))) page = each;
    }
  }
  if (!page) throw new Error(`${label}: no workbench\n${logText().split("\n").slice(-15).join("\n")}`);
  // A hidden window has no focus, which typing into the editor needs: Chromium's focus emulation stands in for a window shown.
  await (await page.createCDPSession()).send("Emulation.setFocusEmulationEnabled", { enabled: true });
  return { app, browser, page };
}
async function ended(app, ms = 8000) {
  const ok = await until(() => app.exited, ms, 50);
  if (!ok) killTree(app.pid);
  return ok;
}
async function kill(run) {
  await run.browser.disconnect().catch(() => {});
  killTree(run.app.pid);
  await until(() => run.app.exited, 10_000, 50);
  for (const pid of appProcesses()) killTree(pid);
}

// The document opened in the workbench: its page (a frame of the workbench) once its editor runs (`ready` in the page: for
// another file, once its own page is ready).
const addresses = new Map();
const editorReady = () => Boolean(document.querySelector("[data-doc-ready]") && document.querySelector("html[data-ge-editing][data-ge-save]"));
async function openDocument(run, file = docFile, ready = editorReady) {
  if (!addresses.has(file)) addresses.set(file, (() => { try { return JSON.parse(gallery("open", file, "--no-browser", "--json").stdout.trim().split("\n").at(-1)).address; } catch { return null; } })());
  const address = addresses.get(file);
  if (!address) throw new Error(`gallery open ${path.basename(file)} gave no address`);
  await run.page.goto(address).catch(() => {});
  let frame = null;
  await until(async () => {
    frame = run.page.frames().find((each) => /\/generated\/[^/?#]+\.html/.test(each.url()) && !each.isDetached()) ?? null;
    return Boolean(frame) && (await frame.evaluate(ready).catch(() => false));
  }, 30_000, 100);
  if (!frame) throw new Error(`the page of ${path.basename(file)} did not start`);
  await sleep(300);
  return frame;
}
// Words typed at the end of the paragraph that starts 起点 as Microsoft Pinyin puts them: its letters composed one more at a time
// (each a key of 229), then the words committed in their place.
async function type(run, frame, letters, words) {
  const placed = await frame.evaluate(() => {
    const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((each) => each.textContent.includes("起点") && each.getClientRects().length > 0);
    if (!host) return false;
    host.scrollIntoView({ block: "center" });
    host.focus();
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  });
  if (!placed) throw new Error("no paragraph 起点 to type in");
  await sleep(80);
  const client = await run.page.createCDPSession();
  const key = (type, name, code) => client.send("Input.dispatchKeyEvent", { type, key: name, code: "KeyA", windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
  for (let end = 1; end <= letters.length; end += 1) {
    await key("rawKeyDown", "Process", 229);
    await client.send("Input.imeSetComposition", { text: letters.slice(0, end), selectionStart: end, selectionEnd: end });
    await key("keyUp", "a", 65);
  }
  await client.send("Input.insertText", { text: words });
  await client.detach().catch(() => {});
  return until(() => frame.evaluate((words) => document.body.textContent.includes(words), words).catch(() => false), 3000, 30);
}
const saveState = (frame) => frame.evaluate(() => document.documentElement.getAttribute("data-ge-save")).catch(() => "?");
const inBuffer = (frame, words) => frame.evaluate((words) => Object.keys(localStorage).some((key) => String(localStorage.getItem(key)).includes(words)), words).catch(() => false);

// The app's hidden top-level windows (Windows), for the messages of the session ending, as Windows sends them: WM_QUERYENDSESSION
// to each, then WM_ENDSESSION to each as soon as they have answered (no program here holds it up). Compiled first; it writes `$Ready`,
// then sends the moment `$Go` is there (the test's last words just typed).
const SESSION = `param([int]$AppPid, [string]$Ready, [string]$Go)
Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class GallerySession {
  delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out int p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);
  public static string End(int pid) {
    var found = new List<IntPtr>();
    EnumWindows((h, l) => { int p; GetWindowThreadProcessId(h, out p); if (p != pid) return true; var c = new StringBuilder(256); GetClassName(h, c, 256); var t = new StringBuilder(256); GetWindowText(h, t, 256); if (c.ToString() == "Chrome_WidgetWin_1" && t.ToString().Length > 0) found.Add(h); return true; }, IntPtr.Zero);
    var said = new List<string>();
    var clock = System.Diagnostics.Stopwatch.StartNew();
    foreach (var h in found) {
      IntPtr r;
      var at = clock.ElapsedMilliseconds;
      SendMessageTimeout(h, 0x0011, IntPtr.Zero, new IntPtr(unchecked((int)0x80000000)), 2, 5000, out r); // WM_QUERYENDSESSION, ENDSESSION_LOGOFF
      said.Add("query " + r.ToInt64() + " in " + (clock.ElapsedMilliseconds - at) + " ms");
    }
    foreach (var h in found) {
      IntPtr r;
      SendMessageTimeout(h, 0x0016, new IntPtr(1), new IntPtr(unchecked((int)0x80000000)), 2, 5000, out r); // WM_ENDSESSION
      said.Add("end at " + clock.ElapsedMilliseconds + " ms");
    }
    return found.Count + " window(s): " + string.Join(", ", said);
  }
}
"@
Set-Content -LiteralPath $Ready -Value "ready"
$until = (Get-Date).AddSeconds(60)
while (-not (Test-Path -LiteralPath $Go) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 5 }
[GallerySession]::End($AppPid)
`;
const sessionFile = path.join(base, "session.ps1");
fs.writeFileSync(sessionFile, SESSION);
// Windows ends the session for the app `run`: the messages ready to go, `last()` (the last words typed), then at once both messages;
// the app and the server ended by force endKill ms after. Resolves to what was sent (or why not).
async function endSession(run, last) {
  const ready = path.join(base, `ready-${clock()}`);
  const go = path.join(base, `go-${clock()}`);
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", sessionFile, String(run.app.pid), ready, go], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stderr.on("data", (chunk) => { out += chunk; });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  if (!(await until(() => fs.existsSync(ready), 30_000, 20))) {
    killTree(child.pid);
    return "the messages were never ready";
  }
  await last();
  fs.writeFileSync(go, "go");
  if (!(await Promise.race([exited.then(() => true), sleep(20_000).then(() => false)]))) killTree(child.pid);
  await sleep(endKill);
  await kill(run);
  const server = announcement();
  for (const pid of [server?.pid, server?.keeper].filter(Number.isInteger)) killTree(pid);
  await until(async () => !(await info(500)), 10_000, 200);
  return out.trim();
}
// A run of words as a person types them, every quarter of a second, the last one `last`: the editor writes its crash buffer at most
// once a second, so the last of them is only on the page.
async function typeRun(run, frame, last) {
  for (const [letters, words] of [["yi", "一"], ["er", "二"], ["san", "三"], ["si", "四"], ["wu", "五"]]) {
    await type(run, frame, letters, words);
    await sleep(250);
  }
  return type(run, frame, last[0], last[1]);
}

try {
  // ---- 1. close ------------------------------------------------------------------------------------------------------------------
  if (doing("close")) {
    say("1. typed, then the window closed at once");
    const run = await launch({ label: "close" });
    check((await run.page.evaluate(() => typeof window.galleryDesktop?.onPrepareClose)) === "function", "window.galleryDesktop has onPrepareClose");
    const frame = await openDocument(run);
    const typed = await type(run, frame, "guanchuang", "关窗口的字");
    check(typed, `typed 关窗口的字 (the page says ${await saveState(frame)})`);
    const mark = logText().length;
    await run.browser.disconnect();
    fs.writeFileSync(quitFile, "close");
    const gone = await ended(run.app);
    check(gone, "the window closed and the app ended (Windows: with its last window)");
    check(fileText().includes("关窗口的字"), "1. the file has the words");
    check(/close: window \d+: all of it saved after \d+ ms/.test(logSince(mark)) && !/dialog/.test(logSince(mark)), `…handed in before it closed, nothing asked (${(logSince(mark).match(/close: [^\n]*/g) ?? []).join("; ")})`);
  }

  // ---- 2. quit -------------------------------------------------------------------------------------------------------------------
  if (doing("quit")) {
    say("2. typed, then the app quit at once");
    const run = await launch({ label: "quit" });
    const frame = await openDocument(run);
    check(await type(run, frame, "tuichu", "退出前的字"), "typed 退出前的字");
    const mark = logText().length;
    await run.browser.disconnect();
    fs.writeFileSync(quitFile, "quit");
    check(await ended(run.app), "the app quit");
    check(fileText().includes("退出前的字"), "2. the file has the words");
    check(/before-quit: 1 window\(s\) hand in what waits first/.test(logSince(mark)) && /all of it saved/.test(logSince(mark)) && !/dialog/.test(logSince(mark)), "…handed in before it quit, nothing asked");
    check(Boolean(await info()), "the server runs on");
  }

  // ---- 3. offline ----------------------------------------------------------------------------------------------------------------
  if (doing("offline")) {
    say("3. the server stopped, typed, a reload and a close asked (取消), the words in the crash buffer, written back later");
    const run = await launch({ label: "offline" });
    const frame = await openDocument(run);
    check(await stopServer(), "gallery stop: the server is gone");
    check(await type(run, frame, "duanxian", "断线时的字"), "typed 断线时的字");
    check(await until(async () => (await saveState(frame)) === "offline", 8000), `the page says it cannot save (${await saveState(frame)})`);
    let mark = logText().length;
    await run.page.evaluate(() => { window.__galleryStays = true; location.reload(); }).catch(() => {});
    await sleep(1500);
    check(/dialog leave not shown \(testing\): answered 取消/.test(logSince(mark)), "a reload: asked as Chrome asks (testing: 取消)");
    check(await run.page.evaluate(() => window.__galleryStays === true).catch(() => false), "…and the page stayed");
    mark = logText().length;
    fs.writeFileSync(quitFile, "close");
    check(await until(() => /dialog unsaved \(kept\) not shown \(testing\): answered 取消/.test(logSince(mark)), 12_000), `the close: asked, the words kept on this computer (testing: 取消) (${(logSince(mark).match(/(close|dialog)[^\n]*/g) ?? []).join("; ")})`);
    await sleep(500);
    check(/close: window \d+: not all of it saved \(offline, kept on this computer\)/.test(logSince(mark)) && /kept open \(取消\)/.test(logSince(mark)), "…the log says why and that it stayed");
    check(!run.app.exited && (await run.browser.pages()).some((each) => each === run.page), "the window stays");
    if (windows) check(!visibleWindow(run.app.pid), "…hidden: no dialog, no window on the screen");
    check(await inBuffer(frame, "断线时的字"), "3. the words are in the page's crash buffer");
    check(!fileText().includes("断线时的字"), "…not in the file");
    // The words are on disk once Chromium has written its storage: the app has it written every half second (close.cjs keepStorage;
    // Chromium itself waits a few seconds).
    await sleep(1500);
    await kill(run);
    check(!(await info()), "the app ended by force; no server");
    const again = await launch({ label: "offline, again" });
    check(Boolean(await info()), "the app started the server again");
    await openDocument(again);
    check(await until(() => fileText().includes("断线时的字"), 15_000), "3. the document opened again: the file has the words (from the crash buffer)");
    fs.writeFileSync(quitFile, "quit");
    await again.browser.disconnect();
    check(await ended(again.app), "…and the app quits");
  }

  // ---- 4. killed -----------------------------------------------------------------------------------------------------------------
  if (doing("killed")) {
    say(`4. typed, then the app ended by force ${killAfter} ms after`);
    const run = await launch({ label: "killed" });
    const frame = await openDocument(run);
    check(await type(run, frame, "qiangxing", "强行结束的字"), "typed 强行结束的字");
    await sleep(killAfter);
    const state = await saveState(frame);
    await kill(run);
    check(!fileText().includes("强行结束的字") || state === "saved", `the app ended by force (the page said ${state}; the words ${fileText().includes("强行结束的字") ? "already" : "not yet"} in the file)`);
    const again = await launch({ label: "killed, again" });
    await openDocument(again);
    check(await until(() => fileText().includes("强行结束的字"), 15_000), "4. opened again: the file has the words");
    fs.writeFileSync(quitFile, "quit");
    await again.browser.disconnect();
    await ended(again.app);
  }

  // ---- 5. logoff (and logoff-offline) ---------------------------------------------------------------------------------------------
  for (const offline of [false, true]) {
    if (!doing(offline ? "logoff-offline" : "logoff") || !windows) continue;
    const words = offline ? "断线注销的字" : "注销前的字";
    say(offline
      ? `5b. the server stopped, typed, then Windows ends the session at once (log off), the app ended ${endKill} ms after`
      : `5. typed, then Windows ends the session at once (log off), the app and the server ended ${endKill} ms after`);
    const run = await launch({ label: offline ? "logoff-offline" : "logoff" });
    const frame = await openDocument(run);
    if (offline) check(await stopServer(), "gallery stop: the server is gone");
    const mark = logText().length;
    let typed = false;
    const sent = await endSession(run, async () => { typed = await typeRun(run, frame, [offline ? "duanxian" : "zhuxiao", words]); });
    check(typed, `typed a run of words, the last ${words} just before the session ended`);
    const queried = sent.match(/query (\d+) in (\d+) ms/);
    check(/^[1-9]\d* window\(s\): query 1 in \d+ ms, end at/.test(sent) && queried && Number(queried[2]) < 2000, `WM_QUERYENDSESSION, then WM_ENDSESSION right after (${sent}; the app answered 1 within 2 s: it never holds the session up)`);
    check(/session: query-session-end \(logoff\)/.test(logSince(mark)) && /session: session-end \(logoff\)/.test(logSince(mark)), "…the app heard both");
    check(/session: held \d+ ms/.test(logSince(mark)), `…it held the query a moment while the pages put what waits in their storage (${(logSince(mark).match(/session: [^\n]*/g) ?? []).join("; ")})`);
    // TB8: the window's tabs kept as the session ends (desktop/session.json, written within that moment), no waiting added to it
    const heldFor = Number((logSince(mark).match(/session: held (\d+) ms/) ?? [])[1]);
    check(heldFor === 600, `…for SESSION_HOLD, 600 ms, keeping the window's tabs adding nothing to it (${heldFor} ms)`);
    let keptTabs = null;
    try { keptTabs = JSON.parse(fs.readFileSync(path.join(roots.data, "desktop", "session.json"), "utf8")); } catch {}
    check(keptTabs?.windows?.length === 1 && keptTabs.windows[0].tabs?.tabs?.length >= 1, `…the window's tabs whole in desktop/session.json, the app ended by force (${JSON.stringify(keptTabs)?.slice(0, 160)})`);
    check(!/dialog/.test(logSince(mark)), "…and asked nothing");
    const inFile = fileText().includes(words);
    const again = await launch({ label: offline ? "logoff-offline, again" : "logoff, again" });
    await openDocument(again);
    const back = await until(() => ["一", "五", words].every((each) => fileText().includes(each)), 15_000);
    check(back, `${offline ? "5b" : "5"}. opened again: the file has every word of the run (${inFile ? "handed in as the session ended" : "from the crash buffer"})`);
    fs.writeFileSync(quitFile, "quit");
    await again.browser.disconnect();
    await ended(again.app);
  }

  // ---- 6, 7. the menu, a page's dialogs --------------------------------------------------------------------------------------------
  if (doing("menu") || doing("dialogs")) {
    const run = await launch({ label: "menu" });
    const press = async (id) => {
      const mark = logText().length;
      // Whole at once (written beside it, then renamed): the app looks every 200 ms and may otherwise read it empty, half made
      fs.writeFileSync(`${menuFile}.part`, id);
      fs.renameSync(`${menuFile}.part`, menuFile);
      await until(() => new RegExp(`test: menu ${id}: `).test(logSince(mark)), 5000, 50);
      return (logSince(mark).match(new RegExp(`test: menu ${id}: ([^\\n]*)`)) ?? [])[1] ?? "not heard";
    };
    const shown = (selector) => until(() => run.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector).catch(() => false), 5000, 50);
    const closeLayer = () => run.page.keyboard.press("Escape").then(() => sleep(300));
    // The command runs a check in About. The test feed is offline, so allow the desktop checker's
    // full 8 s timeout and wait for the retry action.
    const checkUpdates = async (when) => {
      const command = await press("check-updates");
      const inline = command === "on, pressed" && await until(() => run.page.evaluate(() => {
        const settings = document.querySelector('.settings-shell[role="dialog"]');
        const selected = settings?.querySelector('[data-settings-tab="about"][aria-selected="true"]');
        const result = settings?.querySelector('[role="tabpanel"] [data-setting="updates"] [role="status"][data-card="updates"][data-state="offline"]');
        return Boolean(selected && result?.textContent.includes("GitHub") && result.querySelector("button.about-retry:enabled")?.getClientRects().length);
      }).catch(() => false), 12_000, 100);
      check(inline, `检查更新… ${when}: ${command}, 设置 › 关于 shows the offline result and retry action`);
      await closeLayer();
      if (inline) check(await until(() => run.page.evaluate(() => !document.querySelector(".settings-shell")).catch(() => false), 2000, 50),
        "…one Escape closes settings");
    };
    // A link to `address` the person clicks (puppeteer's click: a press of Chromium's input).
    const clicked = async (page, address) => {
      await page.evaluate((address) => {
        const button = Object.assign(document.createElement("button"), { id: "gallery-test-press", textContent: "press" });
        button.style.cssText = "position:fixed;left:8px;top:8px;width:120px;height:40px;z-index:2147483647";
        button.addEventListener("click", () => { button.remove(); location.href = address; }, { once: true });
        document.body.append(button);
      }, address);
      await page.click("#gallery-test-press");
    };
    let menuChecked = false;
    if (doing("menu")) {
      say("6. the menu's commands");
      let said = await press("new-document");
      check(said === "on, pressed" && (await shown(".menu[role=menu] .menu-item, .menu[role=menu] [role=menuitem]")), `文件 › 新建文档: ${said}, the workbench's menu of document kinds opened`);
      check(!(await run.page.evaluate(() => Boolean(document.querySelector(".folder-form-one")))), "…the kinds (a folder to make it in is there), not 添加文件夹…");
      await closeLayer();
      said = await press("add-folder");
      check(said === "on, pressed" && (await shown(".folder-form-one .folder-path")), `文件 › 添加文件夹…: ${said}, its card opened`);
      await closeLayer();
      await checkUpdates("from the app menu");
      // A page that does not listen (the server's own JSON page at the top): the three are off.
      await run.page.goto(`${origin}/__gallery/workspace/info`).catch(() => {});
      await sleep(800);
      const off = [await press("new-document"), await press("add-folder"), await press("check-updates")];
      check(off.every((each) => each === "off"), `on a page that does not listen they are off (${off.join(", ")})`);
      await run.page.goto(`${origin}/`).catch(() => {});
      await until(() => run.page.evaluate(() => Boolean(document.querySelector(".sb-inner"))).catch(() => false), 15_000);
      await sleep(800);
      await checkUpdates("once the workbench is back");
      // Navigations the app keeps from happening: the workbench stays, and so do its commands.
      for (const [how, go, said] of [
        ["from a script alone", () => run.page.evaluate(() => { location.href = "https://example.com/refused"; }), /navigation to https:\/\/example\.com refused/],
        ["after a click", () => clicked(run.page, "https://example.com/clicked"), /navigation to https:\/\/example\.com given to the system's browser/],
      ]) {
        const mark = logText().length;
        await go().catch(() => {});
        check(await until(() => said.test(logSince(mark)), 5000, 50), `another site ${how}: the app kept the window (${(logSince(mark).match(/security: [^\n]*/g) ?? []).join("; ")})`);
        await sleep(600);
        const stays = run.page.url().startsWith(origin) && (await run.page.evaluate(() => Boolean(document.querySelector(".sb-inner"))).catch(() => false));
        check(stays, "…the workbench stays");
        await checkUpdates(`after navigation ${how}`);
      }
      menuChecked = true;
    }
    if (doing("dialogs")) {
      say("7. a page's own dialogs");
      const asked = await Promise.race([
        run.page.evaluate(() => {
          const t = performance.now();
          alert(1);
          const confirmed = confirm("x");
          // prompt() Electron never supports (it throws)
          const prompted = (() => { try { return prompt("y"); } catch (error) { return `throws: ${error.message}`; } })();
          return { ms: Math.round(performance.now() - t), confirmed, prompted };
        }),
        sleep(10_000).then(() => null),
      ]).catch((error) => ({ error: error.message }));
      check(Boolean(asked) && !asked.error && asked.ms < 2000 && asked.confirmed === false, `alert(1), confirm: none opens or waits (${JSON.stringify(asked)})`);
      if (windows) check(!visibleWindow(run.app.pid), "…and nothing is on the screen");
    }
    // After the navigations the app kept from happening, the close still asks the workbench (it hands in what waits).
    const mark = logText().length;
    fs.writeFileSync(quitFile, menuChecked ? "close" : "quit");
    await run.browser.disconnect();
    check(await ended(run.app), menuChecked ? "the window closes, the app with it" : "the app quits");
    if (menuChecked) check(/close: window \d+: all of it saved after \d+ ms/.test(logSince(mark)), `…and the close asked the workbench first (${(logSince(mark).match(/close: [^\n]*/g) ?? []).join("; ") || "not asked"})`);
  }

  // ---- 8. remote debugging (the installed app) ----------------------------------------------------------------------------------
  if (doing("debugging") && kind === "packaged") {
    say("8. the installed app takes no remote debugging");
    fs.rmSync(quitFile, { force: true });
    const before = loadedLines();
    const child = spawn(program, [`--remote-debugging-port=${debugPort}`], { env: { ...env, GALLERY_DESKTOP_TEST_DEBUG_OFF: "1" }, stdio: "ignore", windowsHide: true });
    started.add(child.pid);
    const app = { pid: child.pid, exited: null };
    child.on("exit", (code) => { app.exited = { code }; });
    check(await until(() => loadedLines() > before, 40_000, 50), "it started and loaded the workbench");
    const answered = await fetch(`http://127.0.0.1:${debugPort}/json/version`, { signal: AbortSignal.timeout(1500) }).then((response) => response.ok, () => false);
    check(!answered, `--remote-debugging-port=${debugPort}: nothing answers there`);
    check(/start: --remote-debugging-port taken away/.test(logText()), "…and the log says it was taken away");
    fs.writeFileSync(quitFile, "quit");
    check(await ended(app), "it quits");
  }
  // ---- 9. a data page's cards -----------------------------------------------------------------------------------------------------
  if (doing("cards")) {
    say("9. a CSV's edits on cards (its row changed outside; the server stopped): the close asks, the words would be lost (取消)");
    const csv = path.join(roots.docs, "cards.csv");
    fs.writeFileSync(csv, "订单,城市,金额\r\n1,上海,10\r\n2,北京,20\r\n3,广州,30\r\n");
    let run = await launch({ label: "cards" });
    const dataReady = () => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(".dv-row:not(.wait)"));
    let frame = await openDocument(run, csv, dataReady);
    const cellAt = (place) => `.dv-row[data-place="${place}"] .dv-cell[data-col="1"]`;
    // A cell pressed, its words typed over what it holds, `meanwhile()` (before Enter), then Enter.
    const edit = async (selector, words, meanwhile = async () => {}) => {
      const frameBox = await (await frame.frameElement()).boundingBox();
      const box = await frame.evaluate((selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        return { x: rect.left, y: rect.top, h: rect.height };
      }, selector);
      if (!box) throw new Error(`no cell ${selector}`);
      // 单击格子先选中 (a table's default since the unified table's U8): the first press selects the cell, a second on it opens its field
      await run.page.mouse.click(frameBox.x + box.x + 12, frameBox.y + box.y + box.h / 2);
      await sleep(150);
      if (!(await frame.evaluate(() => Boolean(document.querySelector(".dv-editor, .dv-card")) || !document.querySelector(".dv-cell[data-cursor]")).catch(() => true))) await run.page.mouse.click(frameBox.x + box.x + 12, frameBox.y + box.y + box.h / 2);
      if (!(await until(() => frame.evaluate((selector) => Boolean(document.querySelector(`${selector} .dv-editor`)), selector).catch(() => false), 4000, 50))) throw new Error(`the field of ${selector} did not open`);
      await run.page.keyboard.down("Control");
      await run.page.keyboard.press("a");
      await run.page.keyboard.up("Control");
      await run.page.keyboard.type(words);
      await meanwhile();
      await run.page.keyboard.press("Enter");
    };
    const cards = () => frame.evaluate(() => [...document.querySelectorAll(".dv-conflicts .ge-conflict")].map((card) => card.textContent)).catch(() => []);
    const toast = () => run.page.evaluate(() => [...document.querySelectorAll(".toast.show")].map((node) => node.textContent).join(" | ")).catch(() => "");
    const closeAsks = async (label) => {
      const mark = logText().length;
      fs.writeFileSync(quitFile, "close");
      check(await until(() => /dialog unsaved \(lost\) not shown \(testing\): answered 取消/.test(logSince(mark)), 15_000), `${label}: the close asks, the words would be lost (testing: 取消) (${(logSince(mark).match(/(close|dialog)[^\n]*/g) ?? []).join("; ")})`);
      await sleep(500);
      check(/close: window \d+: not all of it saved \(cards, not kept\)/.test(logSince(mark)) && /kept open \(取消\)/.test(logSince(mark)), "…the log says why (cards, not kept) and that it stayed");
      check(!run.app.exited && (await run.browser.pages()).some((each) => each === run.page) && (await cards()).length > 0, "…the window stays, the card with it");
      check(await until(async () => (await toast()).includes("刚才那个文件的卡片上还有修改没写进文件。") && (await toast()).includes("下载成文件"), 5000), `…the workbench's toast offers the words as a file (${await toast()})`);
    };
    await edit(cellAt(1), "读者改的城市", async () => {
      fs.writeFileSync(csv, fs.readFileSync(csv, "utf8").replace("2,北京,20", "2,深圳,20"));
      await sleep(1500);
    });
    check(await until(async () => (await cards()).some((card) => card.includes("在外部改过了") && card.includes("读者改的城市")), 8000), `the row changed outside: the reader's words on a card (${(await cards()).join(" | ").slice(0, 160)})`);
    check(!fs.readFileSync(csv, "utf8").includes("读者改的城市"), "…not in the file");
    await closeAsks("9. changed outside");
    // The test's close is asked once a run: the app ended, started again for the second.
    await kill(run);
    run = await launch({ label: "cards, the server stopped" });
    frame = await openDocument(run, csv, dataReady);
    check(await stopServer(), "gallery stop: the server is gone");
    await edit(cellAt(2), "断线改的城市");
    check(await until(async () => (await cards()).some((card) => card.includes("断线改的城市")), 8000), `the server stopped: the reader's words on a card (${(await cards()).join(" | ").slice(0, 200)})`);
    await closeAsks("9. the server stopped");
    await kill(run);
  }
  check(!/uncaughtException|unhandledRejection|showErrorBox/.test(logText()), "the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}\n${logText().split("\n").slice(-20).join("\n")}`);
} finally {
  for (const pid of started) if (alive(pid)) killTree(pid);
  const last = announcement();
  gallery("stop");
  await sleep(500);
  for (const pid of [last?.pid, last?.keeper].filter(Number.isInteger)) if (alive(pid)) killTree(pid);
  const left = appProcesses();
  if (left.length) say(`  note: processes of the app still running after the test: ${left.join(", ")} (ended)`);
  for (const pid of left) killTree(pid);
  if (flag("keep")) say(`  kept ${base}`);
  else for (let attempt = 0; attempt < 5 && fs.existsSync(base); attempt += 1) {
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { await sleep(1000); }
  }
}
say(failures.length ? `close: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "close: all passed");
process.exit(failures.length ? 1 : 0);

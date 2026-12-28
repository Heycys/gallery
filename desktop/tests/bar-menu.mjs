#!/usr/bin/env node
// Usage: node desktop/tests/bar-menu.mjs [--app dev|packaged] [--keep]   (Windows)
//
// A right click on what drags the window (docs/desktop.md "The title bar", docs/workbench.md "The top bar's blank"; 0.5.5, the owner's:
// 顶栏空白处右键支持出现选项卡，里面有一些常见的选项，例如重新打开关闭的标签页等), the app run with roots of the test's own (HOME too) on a Windows
// desktop of the test's own, made at its start and never switched to: a hidden window takes no press of the mouse, so this one is shown
// (GALLERY_DESKTOP_SHOW=1, inactive), and nothing of it can reach the person's screen. The test starts itself again there (ownDesktop).
//   1. two files opened at once: the tab strip. The window's hit test (WM_NCHITTEST) says the strip's empty right and the sidebar head's
//      empty part are its caption, a tab the page's;
//   2. the window sent what Windows sends for a right click at each of the three (WM_NCRBUTTONDOWN then WM_RBUTTONUP on the caption, since
//      Chromium captures the mouse at the press; WM_RBUTTONDOWN and WM_RBUTTONUP in the page; no pointer of the person's moved): the top
//      bar's menu, the sidebar's and the tab's, each Gallery's own card in the page, and no system menu (a visible window of the class
//      #32768) of the app's process;
//   3. Ctrl+W, then Ctrl+Shift+T (GALLERY_DESKTOP_TEST_KEYS): the tab closed and back at its place; with nothing more to open the item is
//      off again (the page does not listen).
// Ports 13620-13659 (GALLERY_BAR_MENU_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appEnvironment, appProcesses, checker, cleanUp, clock, flag, freePort, launch, logged, sleep, testRoots, theApp, windows } from "./launch.mjs";

if (!windows) { console.log("bar-menu: Windows only (macOS has no system menu there)"); process.exit(0); }
if (!process.env.GALLERY_BAR_MENU_HERE) process.exit(ownDesktop());
const app = theApp("bar-menu");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-bar-menu-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_BAR_MENU_PORTS ?? "") ?? [null, 13620, 13659]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 1);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
const menuFile = path.join(roots.base, "menu");
const openFile = path.join(roots.base, "open-paths");
const keysFile = path.join(roots.base, "keys");
const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_DESKTOP_TEST_MENU: menuFile, GALLERY_DESKTOP_TEST_OPEN: openFile, GALLERY_DESKTOP_TEST_KEYS: keysFile } });
env.GALLERY_DESKTOP_SHOW = "1";
const started = new Set();
say(`bar-menu: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const files = ["甲.md", "乙.md"].map((name) => {
  const at = path.join(roots.docs, name);
  fs.writeFileSync(at, `# ${name.slice(0, 1)}\n\n一段字。\n`);
  return at;
});
// This very test run again on a desktop of its own (CreateDesktop; a process's children start on its desktop), what it says passed on: its exit code
function ownDesktop() {
  const out = path.join(os.tmpdir(), `gallery-bar-menu-${process.pid}.log`);
  const line = [process.execPath, ...process.argv.slice(1)].map((each) => `"${each}"`).join(" ");
  const script = `Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class GalleryOwnDesktop {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct STARTUPINFO { public int cb; public string a, lpDesktop, lpTitle; public int x, y, w, h, cw, ch, fill, dwFlags; public short wShow, cb2; public IntPtr r2, i, o, e; }
  [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int pid, tid; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, uint access, IntPtr security);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, string line, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  public static int Run(string name, string line) {
    IntPtr desktop = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
    if (desktop == IntPtr.Zero) return 90;
    var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(si); si.lpDesktop = "WinSta0\\\\" + name; PROCESS_INFORMATION pi;
    if (!CreateProcess(null, line, IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref si, out pi)) return 91;
    WaitForSingleObject(pi.hProcess, 0xFFFFFFFF); uint code; GetExitCodeProcess(pi.hProcess, out code); CloseDesktop(desktop); return (int)code;
  }
}
"@
exit [GalleryOwnDesktop]::Run("gallery-bar-menu-${process.pid}", 'cmd.exe /d /s /c "${line} > "${out}" 2>&1"')`;
  const file = path.join(os.tmpdir(), `gallery-bar-menu-${process.pid}.ps1`);
  fs.writeFileSync(file, `\ufeff${script}`);
  const made = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], { env: { ...process.env, GALLERY_BAR_MENU_HERE: "1" }, encoding: "utf8", windowsHide: true, timeout: 600_000 });
  try { process.stdout.write(fs.readFileSync(out, "utf8")); } catch { console.log(`bar-menu: no desktop of its own (${made.status}): ${made.stderr.slice(0, 600)}`); }
  for (const each of [out, file]) fs.rmSync(each, { force: true });
  return made.status ?? 1;
}
async function until(test, ms = 15_000) {
  for (const end = clock() + ms; clock() < end; await sleep(100)) {
    try { if (await test()) return true; } catch {}
  }
  return false;
}
const names = (page) => page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab .doc-tab-name")].map((node) => node.textContent));
const menuOf = (page) => page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent));
// The three places (CSS px of the page): the strip's empty right, the sidebar head's empty part, the first tab
const places = (page) => page.evaluate(() => {
  const free = (box, inside, own) => {
    const y = box.top + box.height / 2;
    let best = null;
    let from = null;
    for (let x = Math.ceil(box.left) + 1; x <= box.right; x += 1) {
      const node = x < box.right ? document.elementFromPoint(x, y) : null;
      const ok = node && inside.contains(node) && !node.closest(own);
      if (ok) from ??= x;
      else if (from !== null) { if (!best || x - from > best.width) best = { x: (from + x) / 2, y, width: x - from }; from = null; }
    }
    return best;
  };
  const bar = document.querySelector("header.topbar");
  const head = document.querySelector(".sb-top");
  const tab = document.querySelector(".topbar .doc-tab").getBoundingClientRect();
  return { bar: free(bar.getBoundingClientRect(), bar, ".doc-tab, button, a, input, .tb-right"), head: free(head.getBoundingClientRect(), head, "button, a, input"), tab: { x: tab.left + 24, y: tab.top + tab.height / 2 }, width: innerWidth, scale: devicePixelRatio };
});
// The app's window (by its client width) asked its hit test at (x, y) CSS px and sent a right click there; whether a system menu of the
// app's process was up within half a second (it is taken away again: WM_CANCELMODE).
function rightClick(pid, seen, at) {
  const script = `Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class GalleryRightClick {
  delegate bool Each(IntPtr h, IntPtr p);
  public struct RECT { public int Left, Top, Right, Bottom; }
  public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  static List<IntPtr> Of(int pid, string name) {
    var found = new List<IntPtr>();
    EnumWindows((h, p) => { uint owner; GetWindowThreadProcessId(h, out owner); if (owner == (uint)pid) { var c = new StringBuilder(256); GetClassName(h, c, 256); if (c.ToString() == name) found.Add(h); } return true; }, IntPtr.Zero);
    return found;
  }
  static IntPtr Pack(int x, int y) { return new IntPtr((int)(((uint)(y & 0xFFFF) << 16) | (uint)(x & 0xFFFF))); }
  public static string Run(int pid, int width, int x, int y) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    IntPtr best = IntPtr.Zero; int off = int.MaxValue;
    foreach (var h in Of(pid, "Chrome_WidgetWin_1")) { RECT c; GetClientRect(h, out c); int d = Math.Abs(c.Right - c.Left - width); if (c.Bottom - c.Top > 100 && d < off) { off = d; best = h; } }
    if (best == IntPtr.Zero) return "no-window";
    var o = new POINT(); o.X = x; o.Y = y; ClientToScreen(best, ref o);
    IntPtr hit; SendMessageTimeout(best, 0x84, IntPtr.Zero, Pack(o.X, o.Y), 2, 3000, out hit);
    bool caption = hit.ToInt64() == 2;
    PostMessage(best, caption ? 0xA4u : 0x204u, new IntPtr(2), caption ? Pack(o.X, o.Y) : Pack(x, y));
    Thread.Sleep(60);
    PostMessage(best, 0x205, IntPtr.Zero, Pack(x, y));
    bool menu = false;
    for (int i = 0; i < 25; i++) { Thread.Sleep(20); foreach (var h in Of(pid, "#32768")) if (IsWindowVisible(h)) menu = true; if (menu) { PostMessage(best, 0x1F, IntPtr.Zero, IntPtr.Zero); break; } }
    return hit.ToInt64() + " " + (menu ? "system-menu" : "none");
  }
}
"@
[GalleryRightClick]::Run(${pid}, ${Math.round(seen.width * seen.scale)}, ${Math.round(at.x * seen.scale)}, ${Math.round(at.y * seen.scale)})`;
  const made = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { encoding: "utf8", windowsHide: true, timeout: 60_000 });
  const [hit, menu] = made.stdout.trim().split(" ");
  return { hit: { 1: "HTCLIENT", 2: "HTCAPTION" }[hit] ?? (hit || made.stderr.slice(0, 300)), system: menu === "system-menu" };
}

let run = null;
try {
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "start" });
  const { page } = run;
  fs.writeFileSync(openFile, `${files.join("\n")}\n`);
  fs.writeFileSync(`${menuFile}.part`, "open-file");
  fs.renameSync(`${menuFile}.part`, menuFile);
  check(await logged(logFile, (text) => files.every((each) => text.includes(`open (menu): ${each} opened`))), "1. the two files opened");
  check(await until(async () => (await names(page)).slice(-2).join(" ") === "甲.md 乙.md"), `1. their tabs (${JSON.stringify(await names(page))})`);
  await sleep(1500);
  const seen = await places(page);
  for (const [what, at, hit, holds] of [
    ["the strip's empty right", seen.bar, "HTCAPTION", ["重新打开标签页", "关闭其他标签页", "新标签页…", "向右分屏…"]],
    ["the sidebar head's empty part", seen.head, "HTCAPTION", ["添加文件夹…"]],
    ["a tab", seen.tab, "HTCLIENT", ["关闭标签页", "关闭其他标签页", "向右分屏", "复制路径"]],
  ]) {
    if (!check(Boolean(at), `2. ${what}: found`)) continue;
    const pressed = rightClick(run.app.pid, seen, at);
    check(pressed.hit === hit, `2. ${what}: ${pressed.hit}`);
    check(!pressed.system, `2. ${what}: no system menu`);
    check(await until(async () => { const shown = await menuOf(page); return holds.every((label) => shown.includes(label)); }, 4000), `2. ${what}: Gallery's menu (${JSON.stringify(await menuOf(page))})`);
    await page.keyboard.press("Escape");
    await until(async () => (await menuOf(page)).length === 0, 3000);
  }

  // ---- 3: Ctrl+W, Ctrl+Shift+T --------------------------------------------------------------------------------------------------------
  // (the item whose key it was, as the log says it; "" when no item took it: the key is the page's)
  const press = async (keys, id) => {
    const mark = logText().length;
    fs.writeFileSync(keysFile, keys);
    await until(() => new RegExp(`test: key [^\\n]*: ${id}`).test(logText().slice(mark)), 2500);
    return /test: key [^\n]*: ([\w-]+)/.exec(logText().slice(mark))?.[1] ?? "";
  };
  const all = (await names(page)).join(" ");
  check((await press("Control+W", "close-tab")) === "close-tab", "3. Ctrl+W is 关闭标签页");
  check(await until(async () => !(await names(page)).includes("乙.md")), `3. Ctrl+W: 乙.md closed (${JSON.stringify(await names(page))})`);
  await sleep(500);
  check((await press("Control+Shift+T", "reopen-tab")) === "reopen-tab", "3. Ctrl+Shift+T is 重新打开关闭的标签页");
  check(await until(async () => (await names(page)).join(" ") === all), `3. Ctrl+Shift+T: back at its place (${JSON.stringify(await names(page))})`);
  await sleep(500);
  check((await press("Control+Shift+T", "reopen-tab")) !== "reopen-tab", "3. nothing more to open: the item is off");

  await run.browser.disconnect().catch(() => {});
  fs.writeFileSync(quitFile, "quit");
  check(await until(() => run.app.exited, 5000), "4. the app quit within 5 s");
  await sleep(300);
  check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0, "4. no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone/.test(logText()), "4. the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `bar-menu: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "bar-menu: all passed");
process.exit(failures.length ? 1 : 0);

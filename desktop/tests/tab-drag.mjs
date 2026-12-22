#!/usr/bin/env node
// Usage: node desktop/tests/tab-drag.mjs [--app dev|packaged] [--keep]
//
// A window's tabs dragged into another order (docs/workbench.md "Document tabs", docs/desktop.md "The title bar"; the user's word of
// 2026-12-14: 按住左右拖动调顺序……注意拖动标签时不要误触窗口拖动), the app run hidden with roots of the test's own (HOME too):
//   1. three files opened at once (文件 › 打开文件…): four tabs. What Windows answers the window's hit test (WM_NCHITTEST, sent to the
//      app's window; no pointer of the person's moved): over a tab and the buttons at the right its page (HTCLIENT), over the gaps
//      between tabs, the title bar's empty right and the sidebar's head the window's caption (HTCAPTION: a press there drags the window);
//   2. a tab pressed (the browser's input, CDP) and moved 3px, then dragged over the gaps, the title bar's empty right and let go there:
//      while pressed, before the drag starts and during it, every one of those places the page's (no press there can drag the window),
//      the window's place and size the same; just let go, the tabs sliding to their places (lib/rowDrag.ts: .18s), still every place the
//      page's; at rest, it is the last tab, the active one the same, and the hit test as in 1 again;
//   3. another dragged far left, over the sidebar: the first, and at rest the hit test as in 1; a press in a gap moved: nothing
//      reordered; the sidebar head's tabs (a custom page made before the start, 读书, beside 首页): the second dragged before the first,
//      the title bar the page's until they rest, then the head's empty part and the top bar's gaps drag the window again;
//   4. the app quit: desktop/session.json holds the new order; started again: the tabs in that order, the same one active;
//   5. a tab dragged out of the window (0.5.2, the optimization notes' 5.4 将标签拖出当前窗口独立打开; the windows plan 2.4): words
//      typed in 乙.md as an input method types them, its tab pressed and dragged below the window's bottom: every place still the
//      page's, the window where it was; let go there: a second main window (openWindow, the point the pointerup gave), placed at
//      that point (windows.cjs placeAtPoint: AT_POINT up and left of it, moved onto the screen), showing 乙.md with the words and
//      the caret in the same block at the same offset; the first window's tabs the others in their order, desktop/session.json
//      with both windows; then 甲.md the same by its tab menu's 在新窗口中打开 (no point: a window placed as a new one is);
//   6. never a window on the screen; each quit within 5 s; no error in the app's log.
// What this cannot do: press the person's real pointer on the window and drag it (the window is hidden, and the pointer is the
// person's); the hit test is what decides whether Windows starts a window drag on a press, so 1 and 2 check that instead.
// The window is never on the screen, and a window that is not draws a frame only now and then (here requestAnimationFrame ran about
// twice a second), where one on the screen draws every frame: a tab's slide after the let-go (a CSS transition, started in a
// requestAnimationFrame) then stalls at its start for a second or two, the tabs drawn off their places, and so does what Chromium
// collects as the window's draggable places (docs/desktop.md "The title bar"). A screencast of the page (the debugging
// protocol's, its frames thrown away) makes the hidden window draw its frames as one on the screen does (about 120 a second here), and
// the test waits for the tabs to rest (no style the drag wrote, no running animation) before asking what the gaps are.
// Ports 13260-13299 (GALLERY_TAB_DRAG_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { appProcesses, appEnvironment, checker, cleanUp, clock, flag, freePort, launch, logged, sleep, testRoots, theApp, visibleWindows, windows } from "./launch.mjs";

const app = theApp("tab-drag");
const { AT_POINT } = createRequire(import.meta.url)("../main/windows.cjs");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-tab-drag-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TAB_DRAG_PORTS ?? "") ?? [null, 13260, 13299]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 1);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const sessionFile = path.join(roots.data, "desktop", "session.json");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
const menuFile = path.join(roots.base, "menu");
const openFile = path.join(roots.base, "open-paths");
const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_DESKTOP_TEST_MENU: menuFile, GALLERY_DESKTOP_TEST_OPEN: openFile } });
const started = new Set();
say(`tab-drag: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const file = (name, text) => {
  const at = path.join(roots.docs, name);
  fs.writeFileSync(at, text);
  return at;
};
const one = file("甲.md", "# 甲\n\n第一个文件。\n");
const two = file("乙.md", "# 乙\n\n第二个文件。\n");
const three = file("丙.md", "# 丙\n\n第三个文件。\n");
// A custom page beside 首页 (the server makes that one at its first start): the sidebar's head then has two tabs to drag
const made = spawnSync(app.node, [app.cli, "page", "new", "reading", "读书"], { env, encoding: "utf8", windowsHide: true, timeout: 60_000 });
if (made.status !== 0) say(`  note: gallery page new reading failed (${made.status}): ${`${made.stdout}${made.stderr}`.trim().slice(0, 300)}`);

// The window's tabs as the strip draws them, with where each is (CSS px of the page), and where the places to hit-test are.
const tabsOf = (page) => page.evaluate(() => {
  const box = (node) => { const r = node?.getBoundingClientRect(); return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom, x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; };
  const tabs = [...document.querySelectorAll(".topbar .doc-tab")];
  return {
    tabs: tabs.map((node) => ({ key: node.dataset.key, name: node.querySelector(".doc-tab-name")?.textContent ?? "", active: node.getAttribute("aria-selected") === "true", box: box(node) })),
    right: box(document.querySelector(".topbar .tb-right")),
    head: box(document.querySelector(".sb-head")),
    // A place of the sidebar's head on no control (its first row, from the middle out): what drags the window there
    headSpot: (() => {
      const head = document.querySelector(".sb-head");
      const first = head?.querySelector("button")?.getBoundingClientRect();
      if (!first) return null;
      const r = head.getBoundingClientRect(), y = first.top + first.height / 2, middle = (r.left + r.right) / 2;
      for (let step = 0; step < r.width / 2; step += 4) {
        for (const x of [middle - step, middle + step]) {
          const at = document.elementFromPoint(x, y);
          if (at && head.contains(at) && !at.closest('button, a, input, [role="button"], [tabindex]:not([tabindex="-1"])')) return { x, y };
        }
      }
      return null;
    })(),
    // the sidebar head's tabs (custom pages: SidebarHead.tsx)
    headTabs: [...document.querySelectorAll(".sb-tabs > [data-head]")].map((node) => ({ key: node.dataset.head, box: box(node) })),
    lifted: (() => {
      const top = document.querySelector(".topbar .doc-tab[data-lifted]");
      return top ? top.querySelector(".doc-tab-name")?.textContent ?? "" : document.querySelector(".sb-tabs > [data-lifted]")?.dataset.head ?? null;
    })(),
    // at rest: no tab with a style the drag wrote or a running animation (the slide to its place)
    still: [...document.querySelectorAll(".topbar .doc-tab, .sb-tabs > [data-head]")].every((node) => node.getAttribute("style") === null && node.getAnimations().length === 0),
    held: document.body.classList.contains("row-held"),
    place: { x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight },
    inner: { width: window.innerWidth, height: window.innerHeight }, scale: window.devicePixelRatio,
  };
});
const names = (seen) => seen.tabs.map((tab) => tab.name);
const activeName = (seen) => seen.tabs.find((tab) => tab.active)?.name ?? null;
async function until(test, ms = 15_000) {
  for (const end = clock() + ms; clock() < end; await sleep(200)) {
    try { if (await test()) return true; } catch {}
  }
  return false;
}
// The places to ask Windows about (CSS px of the page): each tab, each gap between two, the title bar's empty right, a button of the
// right, the sidebar's head beside its wordmark.
function places(seen) {
  const spots = seen.tabs.map((tab) => ({ name: `tab ${tab.name}`, x: tab.box.x, y: tab.box.y, client: true }));
  for (let index = 1; index < seen.tabs.length; index += 1) {
    const [a, b] = [seen.tabs[index - 1].box, seen.tabs[index].box];
    spots.push({ name: `gap ${seen.tabs[index - 1].name}|${seen.tabs[index].name}`, x: (a.right + b.left) / 2, y: a.y, client: false });
  }
  const last = seen.tabs.at(-1).box;
  spots.push({ name: "the title bar's empty right", x: (last.right + seen.right.left) / 2, y: last.y, client: false });
  spots.push({ name: "a button at the right", x: seen.right.right - 14, y: seen.right.y, client: true });
  if (seen.headSpot) spots.push({ name: "the sidebar's head between its buttons", x: seen.headSpot.x, y: seen.headSpot.y, client: false });
  return spots;
}
// What Windows answers a hit test of the app's window at `spots` (WM_NCHITTEST sent to it, physical pixels: the window found among
// the app's top-level windows by its client width; this thread made per-monitor DPI aware so that no number is scaled): 1 HTCLIENT,
// 2 HTCAPTION; with the window's rectangle (physical px). One PowerShell answers them all (its C# compiled once, at the first): a
// question is answered in a few milliseconds, so that the places can be asked while the tabs still slide after a let-go.
let tester = null;
function hitTester() {
  if (tester) return tester;
  const script = path.join(roots.base, "hit-test.ps1");
  fs.writeFileSync(script, `Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class GalleryHitTest {
  delegate bool Each(IntPtr h, IntPtr p);
  public struct RECT { public int Left, Top, Right, Bottom; }
  public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr h, uint m, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  public static string Run(int pid, int width, double[] xs, double[] ys) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    var found = new List<IntPtr>();
    EnumWindows((h, p) => { uint owner; GetWindowThreadProcessId(h, out owner); if (owner == (uint)pid) { var c = new StringBuilder(256); GetClassName(h, c, 256); if (c.ToString() == "Chrome_WidgetWin_1") found.Add(h); } return true; }, IntPtr.Zero);
    IntPtr best = IntPtr.Zero; int off = int.MaxValue;
    foreach (var h in found) { RECT c; GetClientRect(h, out c); int d = Math.Abs(c.Right - c.Left - width); if (c.Bottom - c.Top > 100 && d < off) { off = d; best = h; } }
    if (best == IntPtr.Zero) return "{\\"error\\":\\"no window of the app (" + found.Count + " Chrome_WidgetWin_1)\\"}";
    RECT w; GetWindowRect(best, out w); RECT cr; GetClientRect(best, out cr);
    var o = new POINT(); ClientToScreen(best, ref o);
    var hits = new List<string>();
    for (int i = 0; i < xs.Length; i++) {
      int x = o.X + (int)Math.Round(xs[i]), y = o.Y + (int)Math.Round(ys[i]);
      IntPtr l = new IntPtr((int)(((uint)(y & 0xFFFF) << 16) | (uint)(x & 0xFFFF)));
      IntPtr r; SendMessageTimeout(best, 0x84, IntPtr.Zero, l, 2, 3000, out r);
      hits.Add(r.ToInt64().ToString());
    }
    return "{\\"window\\":[" + w.Left + "," + w.Top + "," + w.Right + "," + w.Bottom + "],\\"client\\":[" + (cr.Right - cr.Left) + "," + (cr.Bottom - cr.Top) + "],\\"off\\":" + off + ",\\"visible\\":" + (IsWindowVisible(best) ? "true" : "false") + ",\\"hits\\":[" + String.Join(",", hits) + "]}";
  }
}
"@
[Console]::Out.WriteLine("ready")
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null -or $line -eq "quit") { break }
  $p = $line.Split(" ")
  try { $out = [GalleryHitTest]::Run([int]$p[0], [int]$p[1], [double[]]($p[2].Split(",")), [double[]]($p[3].Split(","))) } catch { $out = "error " + $_.Exception.Message }
  [Console]::Out.WriteLine($out)
  [Console]::Out.Flush()
}
`);
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const waiting = [];
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      waiting.shift()?.(line);
    }
  });
  child.on("exit", () => { for (const each of waiting.splice(0)) each(""); });
  const ready = new Promise((resolve) => waiting.push(resolve));
  const ask = (line) => new Promise((resolve) => { waiting.push(resolve); child.stdin.write(`${line}\n`); });
  tester = { child, ready, ask };
  return tester;
}
async function hitTest(pid, seen, spots) {
  if (!windows) return null;
  const { ready, ask } = hitTester();
  await ready;
  const width = Math.round(seen.inner.width * seen.scale);
  const xs = spots.map((spot) => (spot.x * seen.scale).toFixed(1)).join(",");
  const ys = spots.map((spot) => (spot.y * seen.scale).toFixed(1)).join(",");
  const out = await ask(`${pid} ${width} ${xs} ${ys}`);
  try { return JSON.parse(out); } catch { return { error: out.slice(0, 400) || "no answer from the hit test's PowerShell" }; }
}
// The hidden window drawing its frames as one on the screen does (the comment at the top): a screencast of the page, its frames thrown
// away. Says how many frames a second the page then draws (requestAnimationFrame over half a second).
async function drawFrames(page) {
  const cdp = await page.createCDPSession();
  cdp.on("Page.screencastFrame", (event) => { cdp.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {}); });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 5, maxWidth: 160, maxHeight: 160, everyNthFrame: 1 });
  await sleep(200);
  return page.evaluate(() => new Promise((resolve) => {
    let count = 0;
    const from = performance.now();
    const step = () => { count += 1; if (performance.now() - from < 500) requestAnimationFrame(step); else resolve(count * 2); };
    requestAnimationFrame(step);
  }));
}
// Just after a let-go (the mouse's button up): asked within SLIDING ms, while the tabs slide to their places, every place of `spots`
// still the page's (lib/rowDrag.ts keeps row-held until they rest: Chromium does not follow a slide in what it collects); then the
// tabs at rest within 5 s.
const SLIDING = 150;
async function letGoAndRest(step, page, seen, spots) {
  const letGo = clock();
  const sliding = await hitTest(run.app.pid, seen, spots);
  const at = clock() - letGo;
  const hits = hitsAsExpected(sliding, spots, { allClient: true });
  check(at > SLIDING || hits.ok, `${step}. just let go (asked ${at} ms after${at > SLIDING ? ": too late to tell, not checked" : ""}), the tabs sliding to their places: every place still the page's (${hits.text})`);
  const rested = await atRest(page);
  check(Boolean(rested), `${step}. the tabs at rest within 5 s of the let-go (no style the drag wrote, no running animation, row-held gone)${rested ? "" : ` (${JSON.stringify(await tabsOf(page))})`}`);
}
// Waits for the tabs to rest after a let-go (and row-held gone): the page as it then is, or null
async function atRest(page, ms = 5000) {
  let seen = null;
  return (await until(async () => { seen = await tabsOf(page); return seen.still && !seen.held && !seen.lifted; }, ms)) ? seen : null;
}
// The spots each answered as expected (`allClient`: every one the page's)
function hitsAsExpected(result, spots, { allClient = false } = {}) {
  if (!result || result.error || result.hits?.length !== spots.length) return { ok: false, text: JSON.stringify(result) };
  const wrong = spots.map((spot, index) => ({ spot, hit: result.hits[index] })).filter(({ spot, hit }) => hit !== (allClient || spot.client ? 1 : 2));
  return { ok: wrong.length === 0, text: spots.map((spot, index) => `${spot.name}: ${{ 1: "HTCLIENT", 2: "HTCAPTION" }[result.hits[index]] ?? result.hits[index]}`).join(", ") };
}
async function quit(run, label) {
  await run.browser.disconnect().catch(() => {});
  const at = clock();
  fs.writeFileSync(quitFile, "quit");
  for (const end = clock() + 5000; clock() < end && !run.app.exited; await sleep(50));
  check(Boolean(run.app.exited), `${label}: the app quit ${run.app.exited ? `in ${run.app.exited.at - at} ms` : "NOT within 5 s"}`);
  for (const end = clock() + 3000; clock() < end && fs.existsSync(quitFile); await sleep(50));
  try { fs.rmSync(quitFile, { force: true }); } catch {}
}
const put = (file, text) => {
  fs.writeFileSync(`${file}.part`, text);
  fs.renameSync(`${file}.part`, file);
};
const readSession = () => { try { return JSON.parse(fs.readFileSync(sessionFile, "utf8")); } catch { return null; } };
// The workbench's pages (a window of the app's on the server, its top bar drawn) besides `before`, with their windows' kind.
// The window focused as soon as it is found (the debugging protocol's focus emulation): a window of the app's opens in front and
// focused, but this one is hidden and never gets the system's focus, and the caret comes back into the page with the focus
// (ReportView focusBack; the editor's restoreView waits for its frame's focus).
async function newWorkbench(browser, before, ms = 30_000) {
  let found = null;
  await until(async () => {
    for (const each of await browser.pages()) {
      if (before.includes(each) || !each.url().startsWith(origin)) continue;
      if (!found) {
        found = each;
        const cdp = await each.createCDPSession().catch(() => null);
        await cdp?.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
      }
      if (await each.evaluate(() => Boolean(document.querySelector("header.topbar"))).catch(() => false)) return true;
    }
    return false;
  }, ms);
  return found;
}
// The editor's frame of `page` whose text blocks hold `text`, drawn and editing; null when not within the time.
async function editorFrame(page, text, ms = 30_000) {
  let found = null;
  await until(async () => {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame() || frame.isDetached()) continue;
      const ok = await frame.evaluate((text) => document.documentElement.hasAttribute("data-ge-save") && [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].some((node) => node.textContent.includes(text) && node.getClientRects().length > 0), text).catch(() => false);
      if (ok) { found = frame; return true; }
    }
    return false;
  }, ms);
  return found;
}
// Words typed at the end of the text block holding `text` as Microsoft Pinyin puts them (close.mjs's way: its letters composed one more
// at a time, each a key of 229, then the words committed); whether they are on the page.
async function typeAfter(page, frame, text, letters, words) {
  const placed = await frame.evaluate((text) => {
    const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((each) => each.textContent.includes(text) && each.getClientRects().length > 0);
    if (!host) return false;
    host.scrollIntoView({ block: "center" });
    host.focus();
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  }, text);
  if (!placed) return false;
  await sleep(80);
  const client = await page.createCDPSession();
  const key = (type, name, code) => client.send("Input.dispatchKeyEvent", { type, key: name, code: "KeyA", windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
  for (let end = 1; end <= letters.length; end += 1) {
    await key("rawKeyDown", "Process", 229);
    await client.send("Input.imeSetComposition", { text: letters.slice(0, end), selectionStart: end, selectionEnd: end });
    await key("keyUp", "a", 65);
  }
  await client.send("Input.insertText", { text: words });
  await client.detach().catch(() => {});
  return until(() => frame.evaluate((words) => document.body.textContent.includes(words), words).catch(() => false), 3000);
}
// The caret in `frame`: its block's id and the words before it in its text block.
const caretOf = (frame) => frame.evaluate(() => {
  const selection = getSelection();
  if (!selection.rangeCount) return null;
  const anchor = selection.anchorNode;
  const host = (anchor?.nodeType === 1 ? anchor : anchor?.parentElement)?.closest?.("[contenteditable='true']") ?? null;
  const unit = host?.closest("[data-block-id]");
  if (!host || !unit) return null;
  const head = document.createRange();
  head.setStart(host, 0);
  head.setEnd(selection.anchorNode, selection.anchorOffset);
  return { unit: unit.getAttribute("data-block-id"), offset: head.toString().length };
}).catch(() => null);
// The window the app made last after `mark` (its log: "window <id>: at x,y WxH", in the screen's DIPs), and the point openWindow was
// given ("window: openWindow: window <id> at the point x,y"), if it was.
function madeAfter(mark) {
  const text = logText().slice(mark);
  const made = [...text.matchAll(/window (\d+): at (-?\d+),(-?\d+) (\d+)x(\d+)/g)].at(-1);
  const asked = [...text.matchAll(/window: openWindow: window (\d+)(?: at the point (-?\d+),(-?\d+))?/g)].at(-1);
  return {
    place: made ? { id: Number(made[1]), x: Number(made[2]), y: Number(made[3]), width: Number(made[4]), height: Number(made[5]) } : null,
    asked: asked ? { id: Number(asked[1]), point: asked[2] === undefined ? null : { x: Number(asked[2]), y: Number(asked[3]) } } : null,
  };
}
const clampTo = (value, from, to) => Math.min(Math.max(value, from), Math.max(from, to));
// The tab of `name` in `page`'s strip, pressed and switched to (a click), its editor's frame (holding `text`) drawn.
async function showTab(page, name, text) {
  const tab = (await tabsOf(page)).tabs.find((each) => each.name === name);
  if (!tab) return null;
  await page.mouse.click(tab.box.x, tab.box.y);
  await until(async () => activeName(await tabsOf(page)) === name);
  await sleep(500);
  return editorFrame(page, text);
}
const samePlace = (a, b) => a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const sameRect = (a, b) => Array.isArray(a) && Array.isArray(b) && a.every((value, index) => value === b[index]);

let run = null;
const visible = [];
try {
  // ---- 1: four tabs; where a press drags the window --------------------------------------------------------------------------------
  say("four tabs; what Windows answers a press at each place");
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "start" });
  const page = run.page;
  const frames = await drawFrames(page);
  check(frames >= 30, `1. the hidden window draws its frames as one on the screen does (a screencast: ${frames} a second)`);
  await sleep(1000);
  const mark = logText().length;
  fs.writeFileSync(openFile, `${one}\n${two}\n${three}\n`);
  put(menuFile, "open-file");
  check(await logged(logFile, (text) => [one, two, three].every((each) => text.slice(mark).includes(`open (menu): ${each} opened`))), "1. the three files opened");
  check(await until(async () => names(await tabsOf(page)).length === 4 && activeName(await tabsOf(page)) === "丙.md"), `1. four tabs, 丙.md active (${JSON.stringify(names(await tabsOf(page)))})`);
  await sleep(800);
  let seen = await tabsOf(page);
  const startName = seen.tabs[0].name;
  const place = seen.place;
  let spots = places(seen);
  const before = await hitTest(run.app.pid, seen, spots);
  const rect = before?.window;
  let hits = hitsAsExpected(before, spots);
  check(hits.ok, `1. a tab and the right's buttons the page's, the gaps, the empty right and the sidebar's head the window's caption (${hits.text}; window ${JSON.stringify(before?.window)}, client ${JSON.stringify(before?.client)}, visible ${before?.visible})`);

  // ---- 2: 甲.md dragged over the gaps to the empty right ------------------------------------------------------------------------------
  say("甲.md dragged over the gaps and the title bar's empty right");
  const from = seen.tabs[1].box;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 3, from.y, { steps: 2 });
  await sleep(300);
  seen = await tabsOf(page);
  const pressed = await hitTest(run.app.pid, seen, spots);
  hits = hitsAsExpected(pressed, spots, { allClient: true });
  check(seen.held && !seen.lifted && hits.ok, `2. pressed and moved 3px (no drag yet): every place the page's, none can drag the window (${hits.text})`);
  const gap = spots.find((spot) => spot.name.startsWith(`gap 乙.md|`));
  await page.mouse.move(gap.x, gap.y + 4, { steps: 8 });
  await sleep(300);
  seen = await tabsOf(page);
  const dragging = await hitTest(run.app.pid, seen, spots);
  hits = hitsAsExpected(dragging, spots, { allClient: true });
  check(seen.lifted === "甲.md" && hits.ok, `2. dragged over the gap after 乙.md: 甲.md lifted; every place the page's (${hits.text})`);
  const empty = spots.find((spot) => spot.name === "the title bar's empty right");
  await page.mouse.move(empty.x, empty.y + 10, { steps: 12 });
  await sleep(300);
  seen = await tabsOf(page);
  const over = await hitTest(run.app.pid, seen, spots);
  hits = hitsAsExpected(over, spots, { allClient: true });
  check(seen.lifted === "甲.md" && hits.ok && samePlace(seen.place, place) && sameRect(over?.window, rect), `2. over the title bar's empty right: still the page's, the window where it was, as large (${hits.text}; ${JSON.stringify(seen.place)} ${JSON.stringify(over?.window)})`);
  await page.mouse.up();
  await letGoAndRest("2", page, seen, spots);
  seen = await tabsOf(page);
  check(JSON.stringify(names(seen)) === JSON.stringify([startName, "乙.md", "丙.md", "甲.md"]) && activeName(seen) === "丙.md" && !seen.held && !seen.lifted,
    `2. let go there: 甲.md the last, 丙.md still active (${JSON.stringify(names(seen))}, active ${activeName(seen)})`);
  spots = places(seen);
  const after = await hitTest(run.app.pid, seen, spots);
  hits = hitsAsExpected(after, spots);
  check(hits.ok && samePlace(seen.place, place) && sameRect(after?.window, rect), `2. after: the gaps, the empty right and the sidebar's head drag the window again, the window where it was (${hits.text})`);

  // ---- 3: 丙.md dragged far left over the sidebar; a press in a gap ---------------------------------------------------------------------
  say("丙.md dragged far left, over the sidebar; a press in a gap");
  const third = seen.tabs[2].box;
  await page.mouse.move(third.x, third.y);
  await page.mouse.down();
  await page.mouse.move(third.x - 10, third.y, { steps: 3 });
  await page.mouse.move(Math.max(4, seen.head ? seen.head.left + 20 : 20), third.y + 6, { steps: 16 });
  await sleep(300);
  await page.mouse.up();
  await letGoAndRest("3", page, seen, spots);
  seen = await tabsOf(page);
  check(JSON.stringify(names(seen)) === JSON.stringify(["丙.md", startName, "乙.md", "甲.md"]) && activeName(seen) === "丙.md" && samePlace(seen.place, place),
    `3. let go over the sidebar: 丙.md the first, still active, the window where it was (${JSON.stringify(names(seen))})`);
  spots = places(seen);
  hits = hitsAsExpected(await hitTest(run.app.pid, seen, spots), spots);
  check(hits.ok, `3. at rest: the gaps, the empty right and the sidebar's head drag the window again (${hits.text})`);
  const inGap = places(seen).find((spot) => spot.name.startsWith("gap "));
  await page.mouse.move(inGap.x, inGap.y);
  await page.mouse.down();
  await page.mouse.move(inGap.x + 60, inGap.y, { steps: 6 });
  await sleep(200);
  const pressedGap = await tabsOf(page);
  await page.mouse.up();
  await sleep(400);
  seen = await tabsOf(page);
  check(!pressedGap.lifted && JSON.stringify(names(seen)) === JSON.stringify(["丙.md", startName, "乙.md", "甲.md"]), `3. a press in a gap moved (the page's input; Windows drags the window there, 1.): no tab lifted, nothing reordered (${JSON.stringify(names(seen))})`);
  // The sidebar head's tabs (SidebarHead.tsx, the same lib/rowDrag.ts): its whole row of tabs is the page's (desktop-frame.css), its
  // first row's empty part drags the window. The second dragged before the first: held, the title bar the page's until they rest.
  say("the sidebar head's second tab dragged before its first");
  const headBefore = seen.headTabs.map((tab) => tab.key);
  const headPlaces = (now) => [
    ...places(now),
    ...now.headTabs.map((tab) => ({ name: `the head's tab ${tab.key}`, x: tab.box.x, y: tab.box.y, client: true })),
    ...now.headTabs.slice(1).map((tab, index) => ({ name: `the gap after the head's ${now.headTabs[index].key}`, x: (now.headTabs[index].box.right + tab.box.left) / 2, y: tab.box.y, client: true })),
  ];
  check(headBefore.length === 2, `3. the sidebar's head has two tabs, 首页 and 读书 (${JSON.stringify(headBefore)})`);
  if (headBefore.length === 2) {
    spots = headPlaces(seen);
    hits = hitsAsExpected(await hitTest(run.app.pid, seen, spots), spots);
    check(hits.ok, `3. the head's tabs and the gap between them the page's, its first row's empty part the window's (${hits.text})`);
    const [head1, head2] = seen.headTabs.map((tab) => tab.box);
    await page.mouse.move(head2.x, head2.y);
    await page.mouse.down();
    await page.mouse.move(head2.x - 8, head2.y + 1, { steps: 3 });
    await page.mouse.move(head1.left + 4, head2.y + 3, { steps: 10 });
    await sleep(300);
    const headHeld = await tabsOf(page);
    hits = hitsAsExpected(await hitTest(run.app.pid, headHeld, spots), spots, { allClient: true });
    check(headHeld.held && headHeld.lifted !== null && hits.ok, `3. a head tab dragged: every place the page's (${hits.text})`);
    await page.mouse.up();
    await letGoAndRest("3", page, seen, spots);
    seen = await tabsOf(page);
    check(JSON.stringify(seen.headTabs.map((tab) => tab.key)) === JSON.stringify([headBefore[1], headBefore[0]]) && JSON.stringify(names(seen)) === JSON.stringify(["丙.md", startName, "乙.md", "甲.md"]),
      `3. let go: the head's tabs the other way round, the top bar's as they were (${JSON.stringify(seen.headTabs.map((tab) => tab.key))})`);
    spots = headPlaces(seen);
    hits = hitsAsExpected(await hitTest(run.app.pid, seen, spots), spots);
    check(hits.ok, `3. at rest: the head's first row and the top bar's gaps drag the window again, its tabs' row the page's (${hits.text})`);
  }
  const keys = seen.tabs.map((tab) => tab.key);
  const order = names(seen);
  await sleep(800); // the tabs handed to the shell (0.4 s after a change)
  visible.push(...visibleWindows([run.app.pid]));

  // ---- 4: quit; started again ---------------------------------------------------------------------------------------------------------
  say("quit; started again");
  await quit(run, "4");
  const kept = readSession();
  const keptKeys = kept?.windows?.[0]?.tabs?.tabs?.map((tab) => (tab.kind === "page" ? `@${tab.slug}` : tab.slug)) ?? [];
  check(kept?.windows?.length === 1 && JSON.stringify(keptKeys) === JSON.stringify(keys) && kept.windows[0].tabs.active === 0, `4. desktop/session.json: the tabs in the new order, 丙.md (the first) active (${JSON.stringify(keptKeys)}, active ${kept?.windows?.[0]?.tabs?.active})`);
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "again" });
  const again = run.page;
  check(await until(async () => JSON.stringify(names(await tabsOf(again))) === JSON.stringify(order) && activeName(await tabsOf(again)) === "丙.md"), `4. started again: the tabs in that order, 丙.md active (${JSON.stringify(names(await tabsOf(again)))})`);
  visible.push(...visibleWindows([run.app.pid]));

  // ---- 5: 乙.md dragged out of the window; 甲.md by its menu's 在新窗口中打开 ----------------------------------------------------------
  say("乙.md dragged out below the window; 甲.md by its tab menu");
  const againFrames = await drawFrames(again);
  check(againFrames >= 30, `5. the window draws its frames as one on the screen does (${againFrames} a second)`);
  let frame = await showTab(again, "乙.md", "第二个文件");
  check(Boolean(frame), "5. 乙.md active, its page editing");
  if (frame) {
    check(await typeAfter(again, frame, "第二个文件", "tuochu", "拖出"), "5. 拖出 typed at the end of its paragraph (an input method's way)");
    const caret = await caretOf(frame);
    check(Boolean(caret?.unit) && caret.offset === "第二个文件。拖出".length, `5. the caret after the words (${JSON.stringify(caret)})`);
    seen = await tabsOf(again);
    const others = names(seen).filter((name) => name !== "乙.md");
    spots = places(seen);
    const box = seen.tabs.find((tab) => tab.name === "乙.md").box;
    await again.evaluate(() => { window.__ups = []; window.addEventListener("pointerup", (event) => window.__ups.push({ x: event.screenX, y: event.screenY }), true); });
    const before = await run.browser.pages();
    const mark = logText().length;
    await again.mouse.move(box.x, box.y);
    await again.mouse.down();
    await again.mouse.move(box.x + 30, box.y + 2, { steps: 4 });
    await again.mouse.move(box.x + 30, seen.inner.height + 40, { steps: 12 });
    await sleep(300);
    const held = await tabsOf(again);
    const leaving = await again.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab[data-leaving] .doc-tab-name")].map((node) => node.textContent));
    hits = hitsAsExpected(await hitTest(run.app.pid, held, spots), spots, { allClient: true });
    check(held.held && held.lifted === "乙.md" && JSON.stringify(leaving) === '["乙.md"]' && hits.ok && samePlace(held.place, seen.place),
      `5. dragged below the window's bottom: 乙.md leaving the strip, every place the page's, the window where it was (${hits.text}; leaving ${JSON.stringify(leaving)})`);
    await again.mouse.up();
    const up = await again.evaluate(() => window.__ups.at(-1) ?? null);
    const made = await newWorkbench(run.browser, before);
    check(Boolean(made), "5. let go there: a new window");
    if (made) {
      check(await made.evaluate(() => window.galleryDesktop?.windowKind) === "main", "5. …a main window");
      check(await until(async () => JSON.stringify(names(await tabsOf(again))) === JSON.stringify(others), 40_000), `5. 乙.md gone from the first window once the new one took it, the others in their order (${JSON.stringify(names(await tabsOf(again)))})`);
      const { place: placed, asked } = madeAfter(mark);
      const area = await made.evaluate(() => ({ x: screen.availLeft, y: screen.availTop, width: screen.availWidth, height: screen.availHeight }));
      const point = up && { x: Math.round(up.x), y: Math.round(up.y) };
      const want = placed && point && { x: clampTo(point.x - AT_POINT.x, area.x, area.x + area.width - placed.width), y: clampTo(point.y - AT_POINT.y, area.y, area.y + area.height - placed.height) };
      check(Boolean(asked?.point && point) && asked.point.x === point.x && asked.point.y === point.y, `5. openWindow given the point it was let go at (${JSON.stringify({ asked, up })})`);
      check(Boolean(want) && placed.x === want.x && placed.y === want.y, `5. the window placed at that point, moved onto the screen (${JSON.stringify({ placed, want, area })})`);
      const there = await editorFrame(made, "第二个文件。拖出");
      check(Boolean(there), "5. the new window shows 乙.md with the words");
      let now = null;
      check(Boolean(there) && await until(async () => { now = await caretOf(there); return now?.unit === caret?.unit && now?.offset === caret?.offset; }, 8000), `5. …the caret in the same block at the same offset (${JSON.stringify({ caret, now })})`);
      check(fs.readFileSync(two, "utf8").includes("第二个文件。拖出"), "5. the words in 乙.md's file");
    }
    // Both windows in the session (the first one's tabs without 乙.md).
    const keys = (await tabsOf(again)).tabs.map((tab) => tab.key);
    let kept = null;
    check(await until(() => { kept = readSession(); return kept?.windows?.length === 2 && kept.windows.some((each) => JSON.stringify(each.tabs?.tabs?.map((tab) => (tab.kind === "page" ? `@${tab.slug}` : tab.slug)) ?? []) === JSON.stringify(keys)); }, 10_000),
      `5. desktop/session.json: two windows, the first's tabs the others (${JSON.stringify(kept?.windows?.map((each) => ({ tabs: each.tabs?.tabs?.length ?? 0, hash: each.hash })))})`);
  }
  // 甲.md the same by its tab menu.
  frame = await showTab(again, "甲.md", "第一个文件");
  check(Boolean(frame), "5. 甲.md active, its page editing");
  if (frame) {
    check(await typeAfter(again, frame, "第一个文件", "caidan", "菜单"), "5. 菜单 typed in 甲.md");
    const caret = await caretOf(frame);
    const others = names(await tabsOf(again)).filter((name) => name !== "甲.md");
    const before = await run.browser.pages();
    const mark = logText().length;
    const tab = (await tabsOf(again)).tabs.find((each) => each.name === "甲.md");
    await again.mouse.click(tab.box.x, tab.box.y, { button: "right" });
    await until(() => again.evaluate(() => Boolean(document.querySelector(".menu-item"))), 5000);
    const chose = await again.evaluate(() => {
      const item = [...document.querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "在新窗口中打开");
      item?.click();
      return Boolean(item);
    });
    check(chose, "5. 甲.md's tab menu: 在新窗口中打开");
    const made = await newWorkbench(run.browser, before);
    check(Boolean(made), "5. …a new window");
    if (made) {
      check(await until(async () => JSON.stringify(names(await tabsOf(again))) === JSON.stringify(others), 40_000), `5. 甲.md gone from the first window, the others in their order (${JSON.stringify(names(await tabsOf(again)))})`);
      const { asked } = madeAfter(mark);
      check(Boolean(asked) && asked.point === null, `5. openWindow asked with no point (${JSON.stringify(asked)})`);
      const there = await editorFrame(made, "第一个文件。菜单");
      check(Boolean(there), "5. the new window shows 甲.md with the words");
      let now = null;
      check(Boolean(there) && await until(async () => { now = await caretOf(there); return now?.unit === caret?.unit && now?.offset === caret?.offset; }, 8000), `5. …the caret in the same block at the same offset (${JSON.stringify({ caret, now })})`);
    }
  }
  visible.push(...visibleWindows([run.app.pid]));
  await quit(run, "5");

  // ---- 6 ----------------------------------------------------------------------------------------------------------------------------------
  check(visible.length === 0, `6. no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  await sleep(300);
  check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0 || !windows, "6. no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone|session: session\.json not (written|read)/.test(logText()), "6. the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  try { tester?.child.stdin.end("quit\n"); } catch {}
  try { await run?.browser.disconnect(); } catch {}
  if (tester && tester.child.exitCode === null) tester.child.kill();
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `tab-drag: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "tab-drag: all passed");
process.exit(failures.length ? 1 : 0);

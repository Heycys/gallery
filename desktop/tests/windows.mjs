#!/usr/bin/env node
// Usage: node desktop/tests/windows.mjs [--app dev|packaged] [--keep]
//
// The main windows and the small window (0.5.2; docs/desktop.md "The small window"), the app run hidden with roots of the test's own
// (HOME too):
//   1. a window opened by window.open (after a click, as the workbench's 在新窗口中打开 did before 0.5.2) has the opener's session
//      storage, the editor's slot of its crash buffer (gallery-edit:tab) among it, copied: the two windows' editor pages share it
//      (the spec's 03 §4, measured, not changed by the app: the workbench now asks for openWindow); one opened by
//      galleryDesktop.openWindow has none of it (its editor page makes its own), no opener, is a main window, and is on a screen,
//      at a point given and at a point far off every screen; closeWindow closes a window;
//   2. galleryDesktop.setOpenedFiles("mini"), the main window split (甲 | 乙): a second start with 丙 and 丁: one window more, its
//      windowKind "mini", 880 by 760, tabs 丙 and 丁; the main window's tabs, split and active tabs as they were; a second start with
//      戊: the same small window; with 乙, which the main window holds: the small window, the main window as it was;
//      in between, the 0.5.1 notes' 4.3 example (the small window's back arrow, src/workbench/app/state/windowHandoff.ts backToMain):
//      a line written in 丙 in the small window, its back arrow clicked at once: 丙 the main window's active tab, the line on its page
//      and in its file, typing going on there; the small window keeps 丁 and stays open; the main window still split;
//   3. setOpenedFiles("tab"), the small window the last made: a second start with 己 goes to a tab of the main window;
//   4. setOpenedFiles("mini"), the app quit and started again: desktop.json keeps the setting, session.json the main window alone,
//      window-mini.json where the small window was; one window back;
//   5. the small window again (a second start with 丙); its page's toMainWindow(丁's address): a tab of 丁 in the main window; the
//      main window closed (only the small one left): kept in the session; toMainWindow(戊's address): the main window back with its
//      tabs, where it was (not 24 off), 戊 a tab of it;
//   6. the main window closed again: a second start with no file brings it back with its tabs;
//   7. openWindow and toMainWindow of another origin, another path of the server's, and twice within half a second: refused, each
//      logged; setOpenedFiles of anything but "tab" and "mini" refused;
// and: never a window on the screen; one server process the whole time; each quit within 5 s; no error in the app's log.
// Ports 13420-13459 (GALLERY_WINDOWS_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { appEnvironment, appProcesses, checker, cleanUp, clock, flag, freePort, launch, logged, sleep, testRoots, theApp, visibleWindows, windows } from "./launch.mjs";

const app = theApp("windows");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-windows-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_WINDOWS_PORTS ?? "") ?? [null, 13420, 13459]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 1);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const sessionFile = path.join(roots.data, "desktop", "session.json");
const stateFile = path.join(roots.data, "desktop", "desktop.json");
const miniFile = path.join(roots.data, "desktop", "window-mini.json");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
const env = appEnvironment(roots, { port, more: { GALLERY_DEFAULT_FOLDER: roots.docs, GALLERY_DESKTOP_TEST_QUIT: quitFile } });
const secondEnv = { ...env, GALLERY_DESKTOP_TEST_QUIT: "" };
const started = new Set();
say(`windows: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const file = (name) => {
  const at = path.join(roots.docs, name);
  fs.writeFileSync(at, `# ${name.replace(/\.md$/, "")}\n\n${name} 的一段话。\n`);
  return at;
};
const [甲, 乙, 丙, 丁, 戊, 己] = ["甲.md", "乙.md", "丙.md", "丁.md", "戊.md", "己.md"].map(file);
const base = (each) => path.basename(each);
const readJson = (where) => { try { return JSON.parse(fs.readFileSync(where, "utf8")); } catch { return null; } };

async function until(test, ms = 20_000) {
  for (const end = clock() + ms; clock() < end; await sleep(200)) {
    try { if (await test()) return true; } catch {}
  }
  return false;
}
// The workbench's pages (a window of the app's on the server, its top bar drawn), each with its window's kind; not the small window the
// app keeps ready (spare.cjs; spare.mjs tries it), whose page stands with no document at an address with no #….
async function workbenches(browser) {
  const found = [];
  for (const page of await browser.pages()) {
    if (!page.url().startsWith(origin)) continue;
    const kind = await page.evaluate(() => (document.querySelector("header.topbar") && !(window.galleryDesktop?.windowKind === "mini" && !location.hash) ? window.galleryDesktop?.windowKind ?? "none" : null)).catch(() => null);
    if (kind) found.push({ page, kind });
  }
  return found;
}
const ofKind = async (browser, kind) => (await workbenches(browser)).filter((each) => each.kind === kind).map((each) => each.page);
// A window's tabs as the strips draw them (none with one tab and one pane), the active ones, the panes shown, the window's #….
const layoutOf = (page) => page.evaluate(() => ({
  names: [...document.querySelectorAll(".topbar .doc-tab")].map((tab) => tab.querySelector(".doc-tab-name")?.textContent ?? ""),
  active: [...document.querySelectorAll('.topbar .doc-tab[aria-selected="true"] .doc-tab-name')].map((node) => node.textContent),
  panes: [...document.querySelectorAll(".report-panes > .report-pane")].filter((node) => node.getClientRects().length > 0).length,
  hash: decodeURIComponent(location.hash),
}));
// Whether the window shows each of `names` (a tab of it, or its one page: its #… is the file's, "#<stem>-<id>" or "#~fp-…/<stem>-md-<id>").
const holds = async (page, names) => {
  const seen = await layoutOf(page);
  return names.every((name) => seen.names.includes(name) || [`#${name.replace(/\.[^.]+$/, "")}-`, `/${name.replace(/\.[^.]+$/, "")}-`].some((mark) => seen.hash.includes(mark)));
};
// A click of the person's (puppeteer's), then window.open of `address` (security.cjs: a Gallery page after a click, a Gallery window).
async function windowOpenOf(page, address) {
  await page.evaluate((address) => {
    const button = Object.assign(document.createElement("button"), { id: "gallery-test-press", textContent: "press" });
    button.style.cssText = "position:fixed;left:8px;top:8px;width:120px;height:40px;z-index:2147483647";
    button.addEventListener("click", () => { button.remove(); window.open(address, "_blank"); }, { once: true });
    document.body.append(button);
  }, address);
  await page.click("#gallery-test-press");
}
// The page of the window that appears next (one not among `before`).
async function newPage(browser, before, ms = 20_000) {
  let found = null;
  await until(async () => (found = (await workbenches(browser)).find((each) => !before.includes(each.page))?.page ?? null), ms);
  return found;
}
// The editor's slot of its crash buffer in the window's session storage (editor.mjs: "gallery-edit:tab" after the folder's storage
// prefix; the editor page's frame and the workbench's share the storage: one origin).
async function editorSlot(page) {
  for (const frame of page.frames()) {
    const slot = await frame.evaluate(() => {
      for (let index = 0; index < sessionStorage.length; index += 1) {
        const key = sessionStorage.key(index);
        if (key?.endsWith("gallery-edit:tab")) return sessionStorage.getItem(key);
      }
      return null;
    }).catch(() => null);
    if (slot) return slot;
  }
  return null;
}
// Whether the window the app made last after `mark` (its log: "window <id>: at x,y WxH", the bounds it was given, in the screen's DIPs)
// is wholly on the screen the page is on (its available area as the page sees it, the same DIPs; the page's own outerWidth counts the
// invisible resize borders Windows puts round a window with no title bar, 7 pixels a side, and is not asked).
async function onScreen(page, mark) {
  const made = [...logText().slice(mark).matchAll(/window \d+: at (-?\d+),(-?\d+) (\d+)x(\d+)/g)].at(-1);
  const area = await page.evaluate(() => ({ x: screen.availLeft, y: screen.availTop, width: screen.availWidth, height: screen.availHeight }));
  if (!made) return { ok: false, area, made: "not said" };
  const [x, y, width, height] = made.slice(1).map(Number);
  return { x, y, width, height, area, ok: x >= area.x && y >= area.y && x + width <= area.x + area.width && y + height <= area.y + area.height };
}
const desktopCall = (page, name, ...args) => page.evaluate((name, args) => window.galleryDesktop[name](...args), name, args);
async function closeWindowOf(browser, page, label) {
  const before = (await workbenches(browser)).length;
  await page.evaluate(() => window.galleryDesktop.closeWindow()).catch(() => {});
  check(await until(async () => (await workbenches(browser)).length === before - 1), `${label}: closeWindow closed it (${(await workbenches(browser)).length} window(s) left)`);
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
// The frame of `page` that shows `words` (a report frame in view, not one loading beside it), its editor page ready; or null.
async function frameWith(page, words) {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame() || frame.isDetached()) continue;
    const element = await frame.frameElement().catch(() => null);
    if (!element || !(await element.evaluate((node) => node.classList.contains("report-frame") && !node.hasAttribute("data-pending") && node.getClientRects().length > 0).catch(() => false))) continue;
    if (await frame.evaluate((words) => Boolean(document.querySelector("[data-doc-ready]")) && document.documentElement.hasAttribute("data-ge-save") && document.body.textContent.includes(words), words).catch(() => false)) return frame;
  }
  return null;
}
// The caret at the end of the text block of `frame` that holds `words`.
const caretAtEnd = (frame, words) => frame.evaluate((words) => {
  const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((each) => each.textContent.includes(words) && each.getClientRects().length > 0);
  if (!host) return false;
  host.scrollIntoView({ block: "center" });
  globalThis.__galleryPrepareNear?.(host);
  host.focus();
  const range = document.createRange();
  range.selectNodeContents(host);
  range.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  return true;
}, words).catch(() => false);
async function insertText(page, words) {
  const client = await page.createCDPSession();
  await client.send("Input.insertText", { text: words });
  await client.detach().catch(() => {});
}
// The command the app runs for a file (open.cjs openOne), run by the test: its answer ({ address, fileId… }), or null.
const askOpen = (each) => {
  const asked = spawnSync(app.node, [app.cli, "open", each, "--no-browser", "--json"], { env: { ...env, GALLERY_NO_START: "1" }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  try { return JSON.parse(asked.stdout.trim().split(/\r?\n/).at(-1)); } catch { return null; }
};
// A second start, `files` on its command line (`<app> -- <files…>`; none: the app alone): resolves once it ended by itself.
function secondStart(files, label) {
  const at = clock();
  const child = spawn(app.program, [...app.programArgs, ...(files.length ? ["--", ...files] : [])], { env: secondEnv, stdio: "ignore", windowsHide: true });
  started.add(child.pid);
  return new Promise((resolve) => {
    const timer = setTimeout(() => { spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); resolve(null); }, 30_000);
    child.on("exit", (code) => { clearTimeout(timer); resolve(code); });
  }).then((code) => check(code === 0, `${label}: the second start ended by itself (${code}, ${clock() - at} ms)`));
}
const serverPids = () => {
  const record = readJson(path.join(roots.data, "server.json"));
  return record ? [record.pid, record.keeper].filter(Number.isInteger).join("/") : null;
};

let run = null;
const visible = [];
let server = null;
try {
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "start" });
  server = serverPids();
  let main = run.page;
  check(await desktopCall(main, "openedFiles") === "tab", "the files the system hands over open in a tab of the main window at first");
  check(await main.evaluate(() => window.galleryDesktop.windowKind) === "main" && await main.evaluate(() => window.galleryDesktop.apiVersion) === 6, "the first window is a main window; apiVersion 6");

  // ---- 1. window.open copies the session storage; openWindow does not ----------------------------------------------------------
  say("1. a window of window.open and one of openWindow: the session storage");
  await secondStart([甲], "1");
  check(await until(() => holds(main, [base(甲)])), "1: 甲 a tab of the main window");
  check(await until(async () => Boolean(await editorSlot(main)), 30_000), `1: its editor page took a slot of the crash buffer (gallery-edit:tab ${await editorSlot(main)})`);
  const slot = await editorSlot(main);
  const addressOf甲 = await main.evaluate(() => location.href);
  let before = (await workbenches(run.browser)).map((each) => each.page);
  await windowOpenOf(main, addressOf甲);
  const opened = await newPage(run.browser, before);
  check(Boolean(opened), "1: window.open after a click: a window");
  if (opened) {
    const copied = await editorSlot(opened);
    check(copied === slot, `1: …with the opener's session storage, the editor's slot the same (${copied} and ${slot}): what the workbench no longer does`);
    await closeWindowOf(run.browser, opened, "1 (window.open's)");
  }
  before = (await workbenches(run.browser)).map((each) => each.page);
  let placedMark = logText().length;
  check(await desktopCall(main, "openWindow", addressOf甲, { x: 300, y: 200 }) === true, "1: openWindow(甲's address, a point) answers true");
  const made = await newPage(run.browser, before);
  check(Boolean(made), "1: …a window");
  if (made) {
    const fresh = await made.evaluate(() => ({ kind: window.galleryDesktop.windowKind, opener: window.opener === null, slot: sessionStorage.getItem("gallery-edit:tab") }));
    check(fresh.kind === "main" && fresh.opener && fresh.slot !== slot, `1: …a main window, no opener, none of the opener's session storage (${JSON.stringify(fresh)})`);
    check(await until(async () => holds(made, [base(甲)]) && Boolean(await editorSlot(made))), "1: …its own editor page on 甲");
    check(await editorSlot(made) !== slot, `1: …with a slot of its own (${await editorSlot(made)}, the first's ${slot})`);
    const placed = await onScreen(made, placedMark);
    check(placed.ok, `1: …on a screen (${JSON.stringify(placed)})`);
    check(/window: openWindow: window \d+ at the point 300,200/.test(logText()), "1: …at the point given (the log)");
    await closeWindowOf(run.browser, made, "1 (openWindow's)");
  }
  await sleep(600);
  before = (await workbenches(run.browser)).map((each) => each.page);
  placedMark = logText().length;
  check(await desktopCall(main, "openWindow", addressOf甲, { x: 1e7, y: -1e7 }) === true, "1: openWindow at a point far off every screen");
  const far = await newPage(run.browser, before);
  if (far) {
    const placed = await onScreen(far, placedMark);
    check(placed.ok, `1: …still a window on a screen (${JSON.stringify(placed)})`);
    await closeWindowOf(run.browser, far, "1 (far)");
  } else check(false, "1: …no window");

  // ---- 7. what a page may not ask ----------------------------------------------------------------------------------------------
  say("7. addresses that are not the workbench's, asked too often");
  await sleep(600);
  const count = async () => (await workbenches(run.browser)).length;
  const windowsBefore = await count();
  for (const [address, why] of [["https://example.com/", /openWindow of https:\/\/example\.com refused: not the server's/], [`${origin}/__gallery/workspace/info`, /openWindow of http:\/\/127\.0\.0\.1:\d+ refused: not the workbench's path/], ["http://127.0.0.1:1/", /openWindow of http:\/\/127\.0\.0\.1:1 refused: not the server's/]]) {
    check(await desktopCall(main, "openWindow", address) === false, `7: openWindow(${address}) refused`);
    check(await logged(logFile, (text) => why.test(text), 3000), `7: …said in the log (${why})`);
  }
  check(await desktopCall(main, "toMainWindow", "file:///C:/Windows/win.ini") === false && await logged(logFile, (text) => /toMainWindow of file: \(an address\) refused/.test(text), 3000), "7: toMainWindow of a file refused, said");
  check(await desktopCall(main, "openWindow", `${origin}/#x`) === true, "7: openWindow of the workbench's address");
  check(await desktopCall(main, "openWindow", `${origin}/#y`) === false && await logged(logFile, (text) => /openWindow refused: asked again within 500 ms/.test(text), 3000), "7: …again at once: refused, said");
  check(await until(async () => (await count()) === windowsBefore + 1), "7: one window made of the two");
  for (const extra of await workbenches(run.browser)) if (extra.page !== main) await closeWindowOf(run.browser, extra.page, "7");
  for (const way of ["window", "", null, "MINI"]) check(await desktopCall(main, "setOpenedFiles", way) === false, `7: setOpenedFiles(${JSON.stringify(way)}) refused`);
  check(!readJson(stateFile)?.openedFiles, "7: …desktop.json says nothing of it");

  // ---- 2. the small window -----------------------------------------------------------------------------------------------------
  say("2. setOpenedFiles(\"mini\"), the main window split; files handed over go to the small window");
  check(await desktopCall(main, "setOpenedFiles", "mini") === true && await desktopCall(main, "openedFiles") === "mini", "2: setOpenedFiles(\"mini\"), read back");
  check(readJson(stateFile)?.openedFiles === "mini", `2: …kept in desktop.json (${JSON.stringify(readJson(stateFile))})`);
  // 乙 opened on the right (Alt and a click on its row: 在右侧打开)
  const row = `.row.folder-doc[data-path="${base(乙)}"]`;
  check(await until(() => main.evaluate((row) => Boolean(document.querySelector(row)), row)), "2: 乙's row in the sidebar");
  await main.keyboard.down("Alt");
  await main.click(row).catch((error) => say(`  (the click: ${error.message})`));
  await main.keyboard.up("Alt");
  check(await until(async () => (await layoutOf(main)).panes === 2 && await holds(main, [base(甲), base(乙)])), `2: the main window split, 甲 and 乙 (${JSON.stringify(await layoutOf(main))})`);
  await sleep(1500); // its tabs handed to the app (0.4 s after a change)
  const mainBefore = JSON.stringify(await layoutOf(main));
  let mark = logText().length;
  await secondStart([丙, 丁], "2 (丙, 丁)");
  let mini = null;
  check(await until(async () => Boolean(mini = (await ofKind(run.browser, "mini"))[0] ?? null), 30_000), "2: a small window (windowKind \"mini\")");
  if (!mini) throw new Error("no small window");
  check(await until(() => holds(mini, [base(丙), base(丁)]), 30_000), `2: …its tabs 丙 and 丁 (${JSON.stringify(await layoutOf(mini))})`);
  check(/window \d+: the small window, at -?\d+,-?\d+ 880x760/.test(logText().slice(mark)), `2: …880 by 760 the first time (${(logText().slice(mark).match(/window \d+: the small window, at [^\n]*/) ?? ["not said"])[0]})`);
  check((await workbenches(run.browser)).length === 2, "2: one window more");
  check(JSON.stringify(await layoutOf(main)) === mainBefore, `2: the main window as it was (its tabs, split, active tabs: ${mainBefore})`);

  // The 0.5.1 notes' 4.3 example: “在 C 写入一行后点击返回箭头，主窗口能接着编辑 C，D 仍可在小窗口查看。”
  say("2b. a line written in 丙 in the small window, its back arrow: 丙 goes on in the main window, 丁 stays in the small one");
  const tabAt = await mini.evaluate((name) => {
    const tab = [...document.querySelectorAll(".topbar .doc-tab")].find((each) => each.querySelector(".doc-tab-name")?.textContent === name);
    const rect = tab?.getBoundingClientRect();
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
  }, base(丙));
  check(Boolean(tabAt), "2b: 丙's tab in the small window");
  if (tabAt) await mini.mouse.click(tabAt.x, tabAt.y);
  let 丙Frame = null;
  check(await until(async () => (await layoutOf(mini)).active.includes(base(丙)) && Boolean(丙Frame = await frameWith(mini, "丙.md 的一段话")), 30_000), `2b: …丙 the small window's active tab, its page editing (${JSON.stringify(await layoutOf(mini))})`);
  const line = "小窗口里写的一行";
  if (丙Frame) {
    check(await caretAtEnd(丙Frame, "丙.md 的一段话"), "2b: the caret at the end of 丙's paragraph");
    await mini.keyboard.press("Enter");
    await insertText(mini, line);
    check(await until(() => 丙Frame.evaluate((line) => document.body.textContent.includes(line), line).catch(() => false), 3000), "2b: …a line written in it");
  }
  // The back arrow at once (the words still on their way to the file: the handoff hands them in first)
  mark = logText().length;
  await mini.click("#tbBack").catch((error) => say(`  (the click: ${error.message})`));
  check(await until(async () => (await holds(main, [base(丙)])) && (await layoutOf(main)).active.includes(base(丙)), 40_000), `2b: the back arrow: 丙 the main window's active tab (${JSON.stringify(await layoutOf(main))})`);
  check(/window: toMainWindow: window \d+\r?$/m.test(logText().slice(mark)), `2b: …through toMainWindow, to the main window that was open (the log: ${(logText().slice(mark).match(/window: toMainWindow[^\n]*/) ?? ["not said"])[0]})`);
  check(await until(async () => { const seen = await layoutOf(mini); return !seen.names.includes(base(丙)) && !seen.hash.includes("丙") && await holds(mini, [base(丁)]); }, 30_000), `2b: the small window keeps 丁 alone (${JSON.stringify(await layoutOf(mini))})`);
  check((await ofKind(run.browser, "mini")).length === 1 && (await workbenches(run.browser)).length === 2, "2b: …and stays open");
  check((await layoutOf(main)).panes === 2 && await holds(main, [base(甲), base(乙)]), `2b: the main window still split, 甲 and 乙 (${JSON.stringify(await layoutOf(main))})`);
  let there = null;
  check(await until(async () => Boolean(there = await frameWith(main, line)), 30_000), "2b: the main window's page of 丙 has the line");
  check(await until(() => fs.readFileSync(丙, "utf8").includes(line), 15_000), `2b: …and 丙.md (${JSON.stringify(fs.readFileSync(丙, "utf8"))})`);
  if (there) {
    check(await caretAtEnd(there, line), "2b: the caret after the line, in the main window");
    await insertText(main, "，接着写");
    check(await until(() => fs.readFileSync(丙, "utf8").includes(`${line}，接着写`), 15_000), `2b: typing goes on in the main window (${JSON.stringify(fs.readFileSync(丙, "utf8"))})`);
  }
  await sleep(1500); // the main window's tabs handed to the app
  const mainAfter = JSON.stringify(await layoutOf(main));

  await secondStart([戊], "2 (戊)");
  check(await until(() => holds(mini, [base(丁), base(戊)]), 30_000), `2: 戊 a tab of the same small window (${JSON.stringify((await layoutOf(mini)).names)})`);
  check((await workbenches(run.browser)).length === 2, "2: …no window more");
  await sleep(1500);
  await secondStart([乙], "2 (乙, which the main window holds)");
  check(await until(() => holds(mini, [base(乙)]), 30_000), `2: 乙 a tab of the small window, not the main one's (${JSON.stringify((await layoutOf(mini)).names)})`);
  check(JSON.stringify(await layoutOf(main)) === mainAfter, "2: the main window still as it was");

  // ---- 3. back to a tab of the main window ----------------------------------------------------------------------------------------
  say("3. setOpenedFiles(\"tab\"), the small window made last: a file goes to the main window");
  check(await desktopCall(mini, "setOpenedFiles", "tab") === true, "3: setOpenedFiles(\"tab\") (asked by the small window's page)");
  const miniBefore = JSON.stringify((await layoutOf(mini)).names);
  await secondStart([己], "3 (己)");
  check(await until(() => holds(main, [base(己)]), 30_000), `3: 己 a tab of the main window (${JSON.stringify((await layoutOf(main)).names)})`);
  check(JSON.stringify((await layoutOf(mini)).names) === miniBefore, "3: the small window as it was");

  // ---- 4. quit, start again -------------------------------------------------------------------------------------------------------
  say("4. setOpenedFiles(\"mini\"), quit, start again");
  check(await desktopCall(main, "setOpenedFiles", "mini") === true, "4: setOpenedFiles(\"mini\")");
  await sleep(1500);
  const mainTabs = (await layoutOf(main)).names.length;
  check(mainTabs >= 4, `4: the main window's tabs before the quit (${JSON.stringify(await layoutOf(main))})`);
  visible.push(...visibleWindows([run.app.pid]));
  await quit(run, "4");
  const kept = readJson(sessionFile);
  check(kept?.windows?.length === 1 && kept.windows[0].tabs?.tabs?.length >= 4, `4: session.json keeps the main window alone, its tabs (${(kept?.windows ?? []).map((each) => each.tabs?.tabs?.length ?? 0).join(", ")}; ${mainTabs} drawn)`);
  check(kept?.v === 1 && (kept?.windows ?? []).every((each) => !("kind" in each)), `4: …as v1 has it, no kind written (${JSON.stringify((kept?.windows ?? []).map((each) => Object.keys(each)))})`);
  check(readJson(stateFile)?.openedFiles === "mini", "4: desktop.json keeps the setting");
  const miniPlace = readJson(miniFile);
  check(miniPlace?.bounds?.width === 880 && miniPlace.bounds.height === 760, `4: window-mini.json where the small window was (${JSON.stringify(miniPlace)})`);
  check(readJson(path.join(roots.data, "desktop", "window.json"))?.bounds?.width !== 880, "4: …window.json the main window's");
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "again" });
  main = run.page;
  check(await until(async () => (await workbenches(run.browser)).length === 1), "4: started again: one window");
  check(await desktopCall(main, "openedFiles") === "mini", "4: …the setting read back");

  // ---- 5. the small window's way back -------------------------------------------------------------------------------------------
  say("5. toMainWindow from the small window; the main window closed, then brought back with its tabs");
  await secondStart([丙], "5 (丙)");
  mini = null;
  check(await until(async () => Boolean(mini = (await ofKind(run.browser, "mini"))[0] ?? null), 30_000), "5: the small window again");
  if (!mini) throw new Error("no small window");
  check(await until(() => holds(mini, [base(丙)]), 30_000), "5: …on 丙");
  const 丁Address = askOpen(丁)?.address;
  check(typeof 丁Address === "string" && 丁Address.startsWith(`${origin}/#`), `5: 丁's address (${丁Address})`);
  mark = logText().length;
  check(await desktopCall(mini, "toMainWindow", 丁Address) === true, "5: toMainWindow(丁's address) answers true");
  check(await until(() => holds(main, [base(丁)]), 30_000), `5: …丁 a tab of the main window (${JSON.stringify((await layoutOf(main)).names)})`);
  check(/window: toMainWindow: window \d+\r?$/m.test(logText().slice(mark)), `5: …the main window that was open (the log: ${(logText().slice(mark).match(/window: toMainWindow[^\n]*/) ?? ["not said"])[0]})`);
  await sleep(1500);
  const tabsKept = (await layoutOf(main)).names;
  mark = logText().length;
  await closeWindowOf(run.browser, main, "5 (the main window)");
  check(await logged(logFile, (text) => /session: window \d+, the last main window, kept: a small window is open/.test(text.slice(mark)), 5000), "5: …kept in the session: only the small window is open");
  await sleep(800);
  check(readJson(sessionFile)?.windows?.length === 1, "5: …session.json still holds it");
  const wasAt = readJson(path.join(roots.data, "desktop", "window.json"))?.bounds; // where it was as it closed
  const 戊Address = askOpen(戊)?.address;
  mark = logText().length;
  check(await desktopCall(mini, "toMainWindow", 戊Address) === true, "5: toMainWindow(戊's address) with no main window open");
  main = null;
  check(await until(async () => Boolean(main = (await ofKind(run.browser, "main"))[0] ?? null), 30_000), "5: …a main window again");
  if (!main) throw new Error("no main window");
  check(await until(() => holds(main, [...tabsKept.filter((name) => name.endsWith(".md")), base(戊)]), 30_000), `5: …with its tabs (${JSON.stringify(tabsKept)}) and 戊 (${JSON.stringify((await layoutOf(main)).names)})`);
  check(/session: 1 window\(s\) of the last start opened again/.test(logText().slice(mark)), "5: …the session's window opened again (the log)");
  // …where it was, not 24 down and right as a window opened beside the small one (the review of 052-desktop-windows)
  const backAt = [...logText().slice(mark).matchAll(/window \d+: at (-?\d+),(-?\d+) (\d+)x(\d+)/g)].at(-1)?.slice(1).map(Number);
  check(Boolean(wasAt && backAt) && backAt[0] === wasAt.x && backAt[1] === wasAt.y && backAt[2] === wasAt.width && backAt[3] === wasAt.height, `5: …where it was (${JSON.stringify(wasAt)}; ${JSON.stringify(backAt)})`);

  // ---- 6. a second start with no file -------------------------------------------------------------------------------------------
  say("6. only the small window open: a second start with no file brings the main window back");
  await sleep(1500);
  const tabsKept2 = (await layoutOf(main)).names;
  await closeWindowOf(run.browser, main, "6 (the main window)");
  await sleep(800);
  await secondStart([], "6 (no file)");
  main = null;
  check(await until(async () => Boolean(main = (await ofKind(run.browser, "main"))[0] ?? null), 30_000), "6: a main window again");
  if (main) check(await until(() => holds(main, tabsKept2.filter((name) => name.endsWith(".md"))), 30_000), `6: …with its tabs (${JSON.stringify(tabsKept2)}: ${JSON.stringify((await layoutOf(main)).names)})`);
  check((await ofKind(run.browser, "mini")).length === 1, "6: the small window still there");
  // The small window closed: forgotten (never written), the main one still kept
  await closeWindowOf(run.browser, mini, "6 (the small window)");
  await sleep(800);
  check(readJson(sessionFile)?.windows?.length === 1, "6: session.json the main window alone");

  // ---- the rest ------------------------------------------------------------------------------------------------------------------
  check(serverPids() === server, `one server process the whole time (${server} → ${serverPids()})`);
  visible.push(...visibleWindows([run.app.pid]));
  await quit(run, "end");
  check(visible.length === 0, `no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  await sleep(300);
  check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0 || !windows, "no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone/.test(logText()), "the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}\n${logText().split("\n").slice(-25).join("\n")}`);
} finally {
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `windows: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "windows: all passed");
process.exit(failures.length ? 1 : 0);

#!/usr/bin/env node
// Usage: node desktop/tests/tab-window.mjs [--app dev|packaged] [--keep]
//
// The main window made ready for a tab on its way out of a window (0.5.4; docs/desktop.md "The main window made ready for a tab"), the app
// run hidden with roots of the test's own (HOME too), the tabs dragged by the browser's own input:
//   1. a tab dragged over the window's top, still held: a main window more, seen by nobody: not on the screen, not in session.json, not in
//      `gallery status`, its page with no document shown; the tab still in its window;
//   2. let go there: that very window has it, at the point it was let go at, on the screen at once, the words typed just before in it
//      and in the file, once each; the tab gone from its window; both windows in session.json; none ready any more;
//   3. let go as soon as it is out, before that window's workbench is there: the window made for it takes it all the same;
//   4. dragged out and back in: nothing moves, the window made ready is let go of a few seconds later; out again meanwhile: the same one;
//   5. the tab's menu open: one made ready; Esc: let go of; 在新窗口中打开: it has the tab; its menu closed and the tab dragged out at once,
//      let go while the window of a moment ago is on its way to the new address: its next page has the tab, not the one that goes;
//   6. its page crashed while the tab is held: let go of, and the tab let go gets a window all the same;
//   7. with 「在独立小窗口打开」, a small window kept ready: that one is made the main window (its sidebar, a main window's size), and another
//      small one is kept ready after it; let go while it is on its way from the small window's page to the tab's: the next page has it;
//      loaded again (F5) after it was given the tab and before it opened it: it opens it all the same, never an empty window;
//   8. the last window closed with a tab's window made ready: the app quits, session.json without it;
//   9. too little memory free: none made ready, the tab moves as before;
// and: never a window on the screen; no error in the app's log.
// Ports 13580-13619 (GALLERY_TAB_WINDOW_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { appEnvironment, appProcesses, checker, cleanUp, clock, flag, freePort, launch, logged, sleep, testRoots, theApp, visibleWindows, windows } from "./launch.mjs";

const app = theApp("tab-window");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-tab-window-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TAB_WINDOW_PORTS ?? "") ?? [null, 13580, 13619]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 1);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const sessionFile = path.join(roots.data, "desktop", "session.json");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
// Hidden windows drawn as shown ones are: the pointer's moves are told a page with its frames, and one nobody draws has one a second
const environment = (freeMb) => appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_DRAWN: "1", GALLERY_DEFAULT_FOLDER: roots.docs, GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_DESKTOP_TEST_FREE_MB: String(freeMb) } });
const env = environment(8192);
const started = new Set();
say(`tab-window: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const NAMES = ["留下", "甲", "乙", "丙", "丁", "戊", "己", "庚", "辛"];
for (const name of NAMES) fs.writeFileSync(path.join(roots.docs, `${name}.md`), `# ${name}\n\n${name}的一段话。\n`);
const textOf = (name) => fs.readFileSync(path.join(roots.docs, `${name}.md`), "utf8");
async function until(test, ms = 20_000) {
  for (const end = clock() + ms; clock() < end; await sleep(50)) {
    try { if (await test()) return true; } catch {}
  }
  return false;
}
const pagesOf = async (browser) => (await browser.pages()).filter((page) => page.url().startsWith(origin));
const tabsOf = (page) => page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab .doc-tab-name")].map((node) => node.textContent.replace(/\.md$/, "")));
const shows = (page, words) => page.evaluate((words) => [...document.querySelectorAll("iframe.report-frame:not([data-pending]):not([data-warm])")].some((frame) => frame.contentDocument?.body?.textContent.includes(words)), words).catch(() => false);
const call = (page, name, ...args) => page.evaluate((name, args) => window.galleryDesktop[name](...args), name, args);
const row = (name) => `.row.folder-doc[data-path="${name}.md"]`;
// `name` in a tab of its own in `page`, its editor there.
async function openTab(page, name) {
  await page.bringToFront().catch(() => {});
  await page.waitForSelector(row(name), { timeout: 20_000 });
  await page.keyboard.down("Control");
  await page.click(row(name));
  await page.keyboard.up("Control");
  return until(async () => (await tabsOf(page)).includes(name) && await page.evaluate((name) => {
    const doc = document.querySelector("iframe.report-frame:not([data-pending]):not([data-warm])")?.contentDocument;
    return doc?.body.textContent.includes(`${name}的一段话`) && doc.documentElement.hasAttribute("data-ge-editing");
  }, name));
}
const tabAt = (page, name) => page.evaluate((name) => {
  const box = [...document.querySelectorAll(".topbar .doc-tab")].find((tab) => tab.querySelector(".doc-tab-name")?.textContent.replace(/\.md$/, "") === name)?.getBoundingClientRect();
  return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : null;
}, name);
// `name`'s tab pressed and dragged over the window's top, still held.
async function dragOut(page, name) {
  const at = await tabAt(page, name);
  if (!at) throw new Error(`no tab of ${name}: ${JSON.stringify(await tabsOf(page))}`);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 12, at.y - 4, { steps: 4 });
  await page.mouse.move(at.x + 30, -40, { steps: 6 });
  return at;
}
// The requests of `page` that are `which(request)` held until `go()`: what takes a few ms (a page on its way) lasts as long as the test needs.
async function holding(page, which) {
  let held = [];
  let on = true;
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (on && which(request)) held.push(request);
    else request.continue().catch(() => {});
  });
  return {
    came: () => held.length > 0,
    go: () => {
      on = false;
      for (const request of held) request.continue().catch(() => {});
      held = [];
    },
  };
}
const itself = (request) => request.isNavigationRequest() && request.frame()?.parentFrame() === null; // the window's page, not what it shows
const itsList = (request) => !request.isNavigationRequest() && new URL(request.url()).pathname.startsWith("/__gallery/");
const otherPage = async (browser, page) => (await pagesOf(browser)).find((each) => each !== page);
// Every main window but `page`'s closed (one that was given a tab and shows nothing too).
async function closeOthers(browser, page) {
  for (const each of await pagesOf(browser)) {
    if (each === page || await each.evaluate(() => window.galleryDesktop.windowKind).catch(() => null) !== "main") continue;
    await call(each, "closeWindow").catch(() => {});
    await closed(browser, each);
  }
}
// `name` moved to the window made ready (`kept`), whose page was on its way as the tab was let go: checked, its page returned.
async function movedTo(browser, page, name, kept, mark, step) {
  const made = await windowWith(browser, page, name, 12_000);
  if (!made) say(`       ${JSON.stringify(await Promise.all((await pagesOf(browser)).filter((each) => each !== page).map((each) => each.evaluate(() => location.search + decodeURIComponent(location.hash)).catch(() => "?"))))}`);
  check(Boolean(made) && given(mark)[1] === kept && Boolean(given(mark)[2]), `${step}: window ${kept} has ${name} (${given(mark)[0]})`);
  check(await until(async () => !(await tabsOf(page)).includes(name), 12_000), `${step}: gone from the window it left`);
  if (made) check(await made.evaluate(() => location.search) === "", `${step}: nothing of its waiting in its address`);
  return made;
}
// The id of the window made ready since `mark` once the log says so (`ready`: its workbench there too), or null.
async function madeAfter(mark, { ready = true, ms = 20_000 } = {}) {
  let id = null;
  await until(() => Boolean(id = (ready ? /tab window: window (\d+) ready in/ : /tab window: window (\d+)(?: made|, the small)/).exec(logText().slice(mark))?.[1] ?? null), ms);
  return id;
}
// The page that has `name` and is not `page`.
async function windowWith(browser, page, name, ms = 30_000) {
  let found = null;
  await until(async () => {
    for (const each of await pagesOf(browser)) if (each !== page && await shows(each, `${name}的一段话`)) { found = each; return true; }
    return false;
  }, ms);
  return found;
}
const given = (mark) => /window: openWindow: window (\d+)(?: at the point -?\d+,-?\d+)?(, made ready)?/.exec(logText().slice(mark)) ?? [];
const closed = (browser, page) => until(async () => !(await browser.pages()).includes(page), 6000);
const gallery = (...args) => spawnSync(app.node, [app.cli, ...args], { env, encoding: "utf8", windowsHide: true, timeout: 90_000 });
const openHere = () => { try { return JSON.stringify(JSON.parse(gallery("status", "--json").stdout).open.map((each) => [each.tab, each.title]).sort()); } catch { return null; } };
const sessionTabs = () => { try { return JSON.parse(fs.readFileSync(sessionFile, "utf8")).windows.map((each) => each.tabs?.tabs?.length ?? 0); } catch { return null; } };
const exited = async (run, ms = 6000) => { for (const end = clock() + ms; clock() < end && !run.app.exited; await sleep(50)); return Boolean(run.app.exited); };
const startWith = (label, environment = env) => launch({ app, env: environment, debugPort, origin, logFile, started, label });

let run = null;
const visible = [];
try {
  // ---- 1. a tab held outside ----------------------------------------------------------------------------------------------------------
  say("1. a tab dragged out, still held");
  run = await startWith("start");
  let main = run.page;
  const { browser } = run;
  const settled = async () => !(await main.evaluate(() => Boolean(document.querySelector(".doc-tab.closing")))); // no tab of it on its way
  await main.waitForSelector(row("留下"), { timeout: 20_000 });
  await main.click(row("留下"));
  check(await openTab(main, "甲") && !/tab window:/.test(logText()), "1: 甲 beside 留下: nothing made ready");
  await main.evaluate(() => window.addEventListener("pointerup", (event) => { window.__up = { x: event.screenX, y: event.screenY }; }, true));
  // Words typed at the end of its paragraph, not saved yet as the drag begins
  const frame = await (await main.$("iframe.report-frame:not([data-pending]):not([data-warm])")).contentFrame();
  await frame.evaluate(() => {
    const text = [...document.querySelectorAll("p")].find((node) => node.textContent.includes("甲的一段话"));
    text.closest("[contenteditable=true]")?.focus();
    const range = document.createRange();
    range.selectNodeContents(text);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await main.keyboard.type("刚打的字");
  const openBefore = openHere();
  let mark = logText().length;
  await dragOut(main, "甲");
  let kept = await madeAfter(mark);
  check(Boolean(kept), `1: a window made ready (${(logText().slice(mark).match(/tab window: [^\n]*/g) ?? ["nothing said"]).join(" | ")})`);
  let pages = await pagesOf(browser);
  const waiting = pages.find((page) => page !== main);
  check(pages.length === 2 && Boolean(waiting), `1: …one page more (${pages.length})`);
  if (waiting) {
    const stands = await waiting.evaluate(() => ({ kind: window.galleryDesktop.windowKind, shown: document.querySelectorAll("iframe.report-frame:not([data-pending]):not([data-warm])").length, sidebar: Boolean(document.querySelector(".sb-inner")), toast: document.querySelector(".toast")?.textContent ?? null }));
    check(stands.kind === "main" && stands.shown === 0 && stands.sidebar && !stands.toast, `1: …a main window's, no document shown (${JSON.stringify(stands)})`);
  }
  visible.push(...visibleWindows([run.app.pid]));
  await sleep(1200);
  check(sessionTabs()?.length === 1, `1: …not in session.json (${JSON.stringify(sessionTabs())})`);
  const openNow = openHere();
  check(openNow === openBefore && openBefore?.includes("甲"), `1: …nor in gallery status (${openBefore} → ${openNow})`);
  check((await tabsOf(main)).includes("甲") && !new RegExp(`window ${kept}: on the screen`).test(logText()), "1: 甲 still in its window, the other never shown");
  const sound = () => (logText().slice(mark).match(new RegExp(`tab window: window ${kept}: sound (on|off)`, "g")) ?? []).map((line) => line.split(" ").at(-1)).join();
  check(sound() === "off", `1: …its sound off (${sound()})`);

  // ---- 2. let go --------------------------------------------------------------------------------------------------------------------------
  say("2. let go there");
  await main.mouse.up();
  let made = await windowWith(browser, main, "甲");
  check(Boolean(made) && made === waiting && given(mark)[1] === kept && Boolean(given(mark)[2]), `2: the window made ready, ${kept}, has it (${given(mark)[0]})`);
  const up = await main.evaluate(() => window.__up);
  check(new RegExp(`window: openWindow: window ${kept} at the point ${Math.round(up.x)},${Math.round(up.y)}, made ready`).test(logText().slice(mark)), `2: …at the point it was let go at (${JSON.stringify(up)})`);
  check(new RegExp(`window ${kept}: on the screen`).test(logText().slice(mark)), "2: …shown (when a window is shown, not while testing)");
  check(sound() === "off,on", `2: …its sound on again (${sound()})`);
  check(await until(async () => !(await tabsOf(main)).includes("甲")), "2: gone from the window it left");
  if (made) {
    check(await shows(made, "甲的一段话。刚打的字"), "2: the words typed just before in the new window");
    check((await made.evaluate(() => location.search)) === "" && await made.evaluate(() => window.galleryDesktop.windowKind) === "main", "2: a main window as any: nothing of its waiting in its address");
  }
  check(textOf("甲").split("刚打的字").length === 2, `2: …and in the file, once (${JSON.stringify(textOf("甲"))})`);
  check(await until(() => sessionTabs()?.join() === "1,1", 8000), `2: both windows in session.json (${JSON.stringify(sessionTabs())})`);
  check((await pagesOf(browser)).length === 2, "2: none ready any more");
  if (made) { await call(made, "closeWindow").catch(() => {}); await closed(browser, made); }

  // ---- 3. let go at once ----------------------------------------------------------------------------------------------------------------
  say("3. let go as soon as it is out");
  check(await openTab(main, "乙"), "3: 乙 in a tab");
  mark = logText().length;
  await dragOut(main, "乙");
  kept = await madeAfter(mark, { ready: false });
  await main.mouse.up();
  made = await windowWith(browser, main, "乙");
  check(Boolean(made) && given(mark)[1] === kept && Boolean(given(mark)[2]) && /its page opens the 1 address\(es\) that waited/.test(logText().slice(mark)), `3: window ${kept}, its workbench on its way, takes it (${given(mark)[0]})`);
  check(await until(async () => !(await tabsOf(main)).includes("乙")), "3: gone from the window it left");
  if (made) { await call(made, "closeWindow").catch(() => {}); await closed(browser, made); }

  // ---- 4. back in the window ----------------------------------------------------------------------------------------------------------------
  say("4. dragged out and back in");
  check(await openTab(main, "丙"), "4: 丙 in a tab");
  mark = logText().length;
  let from = await dragOut(main, "丙");
  kept = await madeAfter(mark);
  await main.mouse.move(from.x, from.y, { steps: 6 });
  await sleep(1500);
  await main.mouse.move(from.x + 30, -40, { steps: 6 });
  await sleep(6000);
  check(!new RegExp(`tab window: window ${kept} let go`).test(logText().slice(mark)) && (logText().slice(mark).match(/tab window: window \d+ made/g) ?? []).length === 1, `4: back in and out again: window ${kept} still, no other`);
  await main.mouse.move(from.x, from.y, { steps: 6 });
  await main.mouse.up();
  check(await logged(logFile, (text) => new RegExp(`tab window: window ${kept} let go: not wanted`).test(text.slice(mark)), 9000), "4: let go of in the window: the one made ready goes a few seconds later");
  check((await tabsOf(main)).includes("丙") && (await pagesOf(browser)).length === 1 && !given(mark)[0], "4: …nothing moved, no window made");

  // ---- 5. the tab's menu -----------------------------------------------------------------------------------------------------------------------
  say("5. the tab's menu");
  mark = logText().length;
  from = await tabAt(main, "丙");
  await main.mouse.click(from.x, from.y, { button: "right" });
  kept = await madeAfter(mark);
  check(Boolean(kept), "5: its menu open: one made ready");
  await main.keyboard.press("Escape");
  check(await logged(logFile, (text) => new RegExp(`tab window: window ${kept} let go: not wanted`).test(text.slice(mark)), 9000), "5: Esc: let go of");
  mark = logText().length;
  await main.mouse.click(from.x, from.y, { button: "right" });
  kept = await madeAfter(mark);
  await main.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "在新窗口中打开")?.click());
  made = await windowWith(browser, main, "丙");
  check(Boolean(made) && given(mark)[1] === kept && Boolean(given(mark)[2]), `5: 在新窗口中打开: window ${kept} has it (${given(mark)[0]})`);
  check(await until(async () => !(await tabsOf(main)).includes("丙")), "5: gone from the window it left");
  if (made) { await call(made, "closeWindow").catch(() => {}); await closed(browser, made); }

  check(await openTab(main, "己"), "5: 己 in a tab");
  mark = logText().length;
  from = await tabAt(main, "己");
  await main.mouse.click(from.x, from.y, { button: "right" });
  kept = await madeAfter(mark);
  let going = await holding(await otherPage(browser, main), itself);
  await main.keyboard.press("Escape");
  await sleep(300);
  mark = logText().length;
  await dragOut(main, "己");
  check(await until(going.came, 8000) && !/tab window: window \d+ (?:made|let go)/.test(logText().slice(mark)), `5: dragged out at once: window ${kept} of a moment ago goes to the tab's new address`);
  await main.mouse.up();
  await until(() => Boolean(given(mark)[1]), 5000);
  await sleep(300);
  going.go();
  await movedTo(browser, main, "己", kept, mark, "5: let go before it is there");
  await closeOthers(browser, main);
  await until(settled, 35_000);

  // ---- 6. its page crashed ------------------------------------------------------------------------------------------------------------------------
  say("6. its page crashed while the tab is held");
  check(await openTab(main, "丁"), "6: 丁 in a tab");
  mark = logText().length;
  await dragOut(main, "丁");
  kept = await madeAfter(mark);
  const doomed = (await pagesOf(browser)).find((page) => page !== main);
  if (doomed) void (await doomed.createCDPSession()).send("Page.crash").catch(() => {});
  check(await logged(logFile, (text) => new RegExp(`tab window: window ${kept} let go: its page crashed`).test(text.slice(mark)), 10_000), "6: let go of");
  await main.mouse.up();
  made = await windowWith(browser, main, "丁");
  check(Boolean(made) && given(mark)[1] !== kept, `6: 丁 in a window all the same (${given(mark)[0]})`);
  check(await until(async () => !(await tabsOf(main)).includes("丁")), "6: gone from the window it left");
  if (made) { await call(made, "closeWindow").catch(() => {}); await closed(browser, made); }

  // ---- 7. the small window kept ready ------------------------------------------------------------------------------------------------------------------
  say("7. with a small window kept ready");
  mark = logText().length;
  await call(main, "setOpenedFiles", "mini");
  let small = null;
  check(await until(() => Boolean(small = /spare: window (\d+) ready in/.exec(logText().slice(mark))?.[1] ?? null), 40_000), `7: one kept ready (${small})`);
  check(await openTab(main, "戊"), "7: 戊 in a tab");
  mark = logText().length;
  await dragOut(main, "戊");
  kept = await madeAfter(mark);
  check(kept === small && new RegExp(`tab window: window ${small}, the small window kept ready, is made a main one`).test(logText().slice(mark)), `7: that one is made the tab's (${kept})`);
  await main.mouse.up();
  made = await windowWith(browser, main, "戊");
  check(Boolean(made) && given(mark)[1] === small, `7: it has 戊 (${given(mark)[0]})`);
  if (made) {
    const like = await made.evaluate(() => ({ kind: window.galleryDesktop.windowKind, sidebar: Boolean(document.querySelector(".sb-inner")), width: innerWidth, height: innerHeight }));
    const as = await main.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    check(like.kind === "main" && like.sidebar && Math.abs(like.width - as.width) <= 20 && Math.abs(like.height - as.height) <= 20, `7: …a main window, as large as the one it came from (${JSON.stringify(like)}, ${JSON.stringify(as)})`);
  }
  check(await until(() => { const next = /spare: window (\d+) ready in/.exec(logText().slice(mark))?.[1]; return Boolean(next) && next !== small; }, 40_000), "7: another small one kept ready after it");
  if (made) { await call(made, "closeWindow").catch(() => {}); await closed(browser, made); }
  // The small window kept ready now: { id, page }
  const smallNow = async () => {
    let id = null;
    await until(() => Boolean(id = /window (\d+) ready in/.exec(logText().match(/spare: window \d+ (?:made|ready in|let go)|the small window kept ready, is made/g)?.at(-1) ?? "")?.[1] ?? null), 40_000);
    return { id, page: await otherPage(browser, main) };
  };
  check(await openTab(main, "庚"), "7: 庚 in a tab");
  let next = await smallNow();
  going = await holding(next.page, itself);
  mark = logText().length;
  await dragOut(main, "庚");
  check(await until(going.came, 8000) && new RegExp(`window ${next.id}, the small window kept ready, is made a main one`).test(logText().slice(mark)), `7: 庚 dragged out: window ${next.id}, on its way to the tab's address`);
  await main.mouse.up();
  await until(() => Boolean(given(mark)[1]), 5000);
  await sleep(300);
  going.go();
  await movedTo(browser, main, "庚", next.id, mark, "7: let go before it is there");
  await closeOthers(browser, main);
  await until(settled, 35_000);

  check(await openTab(main, "辛"), "7: 辛 in a tab");
  next = await smallNow();
  const list = await holding(next.page, itsList);
  mark = logText().length;
  await dragOut(main, "辛");
  await main.mouse.up();
  check(await until(() => given(mark)[1] === next.id && /its page opens (?:it in a tab|the 1 address)/.test(logText().slice(mark)), 10_000) && list.came(), `7: 辛 let go: window ${next.id} given it, its list of files not read yet`);
  await next.page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  list.go();
  await movedTo(browser, main, "辛", next.id, mark, "7: loaded again then");
  await call(main, "setOpenedFiles", "tab");
  await closeOthers(browser, main);
  await until(settled, 35_000);

  // ---- 8. the last window closed ------------------------------------------------------------------------------------------------------------------------------
  say("8. the last window closed, one made ready");
  check(await openTab(main, "甲"), "8: 甲 in a tab");
  mark = logText().length;
  await dragOut(main, "甲");
  kept = await madeAfter(mark);
  await sleep(1200);
  visible.push(...visibleWindows([run.app.pid]));
  const had = (await tabsOf(main)).length;
  await call(main, "closeWindow").catch(() => {});
  await browser.disconnect().catch(() => {});
  check(Boolean(kept) && (windows ? await exited(run) : true), "8: the app quit, the one nobody sees notwithstanding");
  check(sessionTabs()?.join() === String(had), `8: session.json the main window alone, with its ${had} tabs (${JSON.stringify(sessionTabs())})`);

  // ---- 9. too little memory ---------------------------------------------------------------------------------------------------------------------------------------
  say("9. too little memory free");
  mark = logText().length;
  run = await startWith("9", environment(700));
  main = run.page;
  check(await openTab(main, "乙"), "9: 乙 in a tab");
  await dragOut(main, "乙");
  await sleep(1500);
  check(/tab window: none made: 700 MB of memory free/.test(logText().slice(mark)) && (await pagesOf(run.browser)).length === 1, "9: none made ready");
  await main.mouse.up();
  made = await windowWith(run.browser, main, "乙");
  check(Boolean(made) && Boolean(given(mark)[1]) && !given(mark)[2], `9: 乙 in a window made for it (${given(mark)[0]})`);
  check(await until(async () => !(await tabsOf(main)).includes("乙")), "9: gone from the window it left");
  visible.push(...visibleWindows([run.app.pid]));
  await run.browser.disconnect().catch(() => {});
  fs.writeFileSync(quitFile, "quit");
  check(await exited(run), "9: the app quit");

  check(visible.length === 0, `no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  await sleep(300);
  check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0 || !windows, "no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox|not given/.test(logText()), "the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}\n${logText().split("\n").slice(-25).join("\n")}`);
} finally {
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `tab-window: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "tab-window: all passed");
process.exit(failures.length ? 1 : 0);

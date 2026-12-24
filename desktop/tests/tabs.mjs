#!/usr/bin/env node
// Usage: node desktop/tests/tabs.mjs [--app dev|packaged] [--keep]
//
// A window's tabs kept across a restart (TB8; docs/desktop.md "Tabs kept across a restart", workbench.md "Tabs kept across a restart"),
// the app run hidden with roots of the test's own (HOME too):
//   1. three files opened at once (文件 › 打开文件…, the menu item clicked through GALLERY_DESKTOP_TEST_MENU, the dialog's paths
//      GALLERY_DESKTOP_TEST_OPEN's): three tabs of the one window, right of the one it had, the last active, one window;
//   2. a second window (window.open of a Gallery page after a click), a file dropped on it: a tab of that window;
//   3. the first window's second tab clicked; a reload by the menu's key (Ctrl+R, GALLERY_DESKTOP_TEST_KEYS: the window the test's keys go to)
//      and Chromium's of the first (F5's): the same tabs, the same
//      one active, one document loaded;
//   4. the app quit: desktop/session.json holds the two windows, their tabs and active ones, no temporary file left; a file of the
//      first window's (not its active tab's) deleted while the app is away;
//   5. started again: both windows, each with its tabs in their order and its active one, only the active tab's document loaded, the
//      deleted file's tab grey, the log saying so; a click on another tab loads its document;
//   6. session.json that is not a session: the app starts as with none (one window, one tab), the log says why;
//   7. the server stopped and the window reloaded onto the offline page (its page not listening), a file opened from the system:
//      the window comes back with its tabs and the file a tab beside them, and session.json keeps them all (the review of TB8: the
//      window had that one tab, and session.json lost the others);
//   8. never a window on the screen; each quit within 5 s; no error in the app's log.
// Ports 13220-13259 (GALLERY_TABS_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { appProcesses, appEnvironment, checker, cleanUp, clock, flag, freePort, launch, logged, sleep, testRoots, theApp, visibleWindows, windows } from "./launch.mjs";

const app = theApp("tabs");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-tabs-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TABS_PORTS ?? "") ?? [null, 13220, 13259]).slice(1).map(Number);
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
const keysFile = path.join(roots.base, "keys");
const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_DESKTOP_TEST_MENU: menuFile, GALLERY_DESKTOP_TEST_OPEN: openFile, GALLERY_DESKTOP_TEST_KEYS: keysFile } });
const started = new Set();
say(`tabs: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const file = (name, text) => {
  const at = path.join(roots.docs, name);
  fs.writeFileSync(at, text);
  return at;
};
const one = file("甲.md", "# 甲\n\n第一个文件。\n");
const two = file("乙.md", "# 乙\n\n第二个文件，重启前删掉。\n");
const three = file("丙.md", "# 丙\n\n第三个文件。\n");
const four = file("丁.csv", "名,值\n丁,4\n");
const five = file("戊.md", "# 戊\n\n离线页上打开的文件。\n");

// The window's tabs as the strip draws them (none with one tab), the frames, the page saying a file is missing.
const tabsOf = (page) => page.evaluate(() => ({
  tabs: [...document.querySelectorAll(".topbar .doc-tab")].map((node) => ({
    key: node.dataset.key, name: node.querySelector(".doc-tab-name")?.textContent ?? "", active: node.getAttribute("aria-selected") === "true", missing: node.classList.contains("missing"),
  })),
  frames: document.querySelectorAll("iframe.report-frame:not([data-warm])").length,
  missingPage: document.querySelector(".tab-missing")?.textContent ?? null,
  hash: decodeURIComponent(location.hash),
}));
const names = (seen) => seen.tabs.map((tab) => tab.name);
const activeName = (seen) => seen.tabs.find((tab) => tab.active)?.name ?? null;
async function until(test, ms = 15_000) {
  for (const end = clock() + ms; clock() < end; await sleep(200)) {
    try { if (await test()) return true; } catch {}
  }
  return false;
}
const galleryPages = async (browser) => {
  const pages = [];
  for (const each of await browser.pages()) {
    if (each.url().startsWith(origin) && await each.evaluate(() => Boolean(document.querySelector(".sb-inner"))).catch(() => false)) pages.push(each);
  }
  return pages;
};
// A drop of the system's at (x, y) of the page (CDP: the browser's own drag, so a trusted one), of `files` (open.mjs).
async function drop(page, files, { x, y }) {
  const cdp = await page.createCDPSession();
  const data = { items: [], files, dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, x, y, data });
  await cdp.detach();
}
const center = (page, selector) => page.evaluate((selector) => {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + Math.min(box.height / 2, 200)) } : null;
}, selector);
// A click of the person's (puppeteer's), then window.open of `address` (security.cjs: a Gallery page after a click, a Gallery window).
async function openWindowOf(page, address) {
  await page.evaluate((address) => {
    const button = Object.assign(document.createElement("button"), { id: "gallery-test-press", textContent: "press" });
    button.style.cssText = "position:fixed;left:8px;top:8px;width:120px;height:40px;z-index:2147483647";
    button.addEventListener("click", () => { button.remove(); window.open(address, "_blank"); }, { once: true });
    document.body.append(button);
  }, address);
  await page.click("#gallery-test-press");
}
const clickTab = (page, name) => page.evaluate((name) => {
  const tab = [...document.querySelectorAll(".topbar .doc-tab")].find((node) => node.querySelector(".doc-tab-name")?.textContent === name);
  tab?.click();
  return Boolean(tab);
}, name);
const documentShown = (page, name) => page.evaluate((stem) => {
  const frame = document.querySelector("iframe.report-frame:not([data-pending])");
  const doc = frame?.contentDocument;
  return Boolean(doc?.querySelector("[data-doc-ready]") && (doc.title + doc.body.textContent).includes(stem));
}, name.replace(/\.[a-z]+$/, ""));
async function quit(run, label) {
  await run.browser.disconnect().catch(() => {});
  const at = clock();
  fs.writeFileSync(quitFile, "quit");
  for (const end = clock() + 5000; clock() < end && !run.app.exited; await sleep(50));
  check(Boolean(run.app.exited), `${label}: the app quit ${run.app.exited ? `in ${run.app.exited.at - at} ms` : "NOT within 5 s"}`);
  for (const end = clock() + 3000; clock() < end && fs.existsSync(quitFile); await sleep(50));
  try { fs.rmSync(quitFile, { force: true }); } catch {}
}
// A file the app looks for every 200 ms, whole at once (written beside it, then renamed): never read empty, half made
const put = (file, text) => {
  fs.writeFileSync(`${file}.part`, text);
  fs.renameSync(`${file}.part`, file);
};
// One window kept, with `count` tabs, the last of them (戊.md's) active
const keptOne = (kept, count) => kept?.windows?.length === 1 && kept.windows[0].tabs?.tabs?.length === count && kept.windows[0].tabs.active === count - 1;
const readSession = () => { try { return JSON.parse(fs.readFileSync(sessionFile, "utf8")); } catch { return null; } };

let run = null;
const visible = [];
try {
  // ---- 1: three files at once --------------------------------------------------------------------------------------------------
  say("three files opened at once");
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "start" });
  const first = run.page;
  await sleep(1000);
  let mark = logText().length;
  fs.writeFileSync(openFile, `${one}\n${two}\n${three}\n`);
  put(menuFile, "open-file");
  check(await logged(logFile, (text) => [one, two, three].every((each) => text.slice(mark).includes(`open (menu): ${each} opened`))), "1. the three files opened");
  check(await until(async () => names(await tabsOf(first)).length === 4 && activeName(await tabsOf(first)) === "丙.md"), `1. the window's tabs: the one it had and the three, the last active (${JSON.stringify(names(await tabsOf(first)))}, active ${activeName(await tabsOf(first))})`);
  let seen = await tabsOf(first);
  check(JSON.stringify(names(seen).slice(1)) === JSON.stringify(["甲.md", "乙.md", "丙.md"]), `1. …in the order they were chosen, right of the first (${JSON.stringify(names(seen))})`);
  check((logText().slice(mark).match(/its page opens it in a tab/g) ?? []).length === 3, "1. …each given to the page as a tab (the log)");
  check((await galleryPages(run.browser)).length === 1, "1. one window");
  const firstTabs = names(seen);
  const firstKeys = seen.tabs.map((tab) => tab.key);

  // ---- 2: a second window, a file dropped on it -----------------------------------------------------------------------------------
  say("a second window, a file dropped on it");
  await openWindowOf(first, `${origin}/`);
  let second = null;
  await until(async () => (second = (await galleryPages(run.browser)).find((each) => each !== first) ?? null));
  check(Boolean(second), "2. a second Gallery window");
  if (!second) throw new Error("no second window");
  await sleep(1000);
  mark = logText().length;
  // A drop into the file tree now copies the file. As in open.mjs, use a point in the header
  // outside the tree for this window's open-in-a-tab drop.
  await second.waitForSelector(".sb-head .sb-new", { visible: true });
  await drop(second, [four], await center(second, ".sb-head .sb-new"));
  check(await logged(logFile, (text) => text.slice(mark).includes(`open (drop): ${four} opened`)), "2. the CSV dropped on it opened");
  check(await until(async () => activeName(await tabsOf(second)) === "丁.csv"), `2. …as a tab of that window, active (${JSON.stringify(names(await tabsOf(second)))})`);
  const seenSecond = await tabsOf(second);
  const secondTabs = names(seenSecond);
  const secondAddress = seenSecond.hash;
  check(/^#丁-[a-z][a-z0-9]{7}$/.test(secondAddress), `2. the CSV's short address (${secondAddress})`);
  check(JSON.stringify(names(await tabsOf(first))) === JSON.stringify(firstTabs), "2. the first window's tabs as they were");
  visible.push(...visibleWindows([run.app.pid]));

  // ---- 3: another tab active, a reload ---------------------------------------------------------------------------------------------
  say("the first window's second tab, then a reload (Ctrl+R)");
  check(await clickTab(first, "甲.md"), "3. the tab of 甲.md clicked");
  check(await until(() => documentShown(first, "甲.md")), "3. …its document shown");
  await sleep(800); // the tabs handed to the shell (0.4 s after a change)
  // Ctrl+R (the menu's 重新载入, pressed on the window the test's keys go to: the app's first in its list, either of the two)
  for (const page of [first, second]) await page.evaluate(() => { window.__notReloaded = true; });
  mark = logText().length;
  put(keysFile, "Control+R");
  const reloadKey = await logged(logFile, (text) => /test: key [^\n]*reload/i.test(text.slice(mark)), 5000);
  let keyed = null;
  await until(async () => {
    for (const page of [first, second]) {
      if (!(await page.evaluate(() => window.__notReloaded === true)) && (await page.evaluate(() => Boolean(document.querySelector(".sb-inner"))))) keyed = page;
    }
    return keyed;
  });
  check(reloadKey && Boolean(keyed), `3. Ctrl+R reloaded a window (${(logText().slice(mark).match(/test: key [^\n]+/) ?? ["not in the log"])[0]}; the ${keyed === first ? "first" : keyed ? "second" : "none"})`);
  if (keyed) {
    const had = keyed === first ? { tabs: firstTabs, active: "甲.md" } : { tabs: secondTabs, active: "丁.csv" };
    check(await until(async () => JSON.stringify(names(await tabsOf(keyed))) === JSON.stringify(had.tabs) && activeName(await tabsOf(keyed)) === had.active, 10_000), `3. …the same tabs, ${had.active} active (${JSON.stringify(names(await tabsOf(keyed)))})`);
  }
  // A reload of the first (Chromium's, as F5 does), whichever the key went to
  if (keyed !== first) {
    await first.reload({ waitUntil: "load" });
    await first.waitForSelector(".sb-inner", { timeout: 20_000 });
  }
  check(await until(async () => JSON.stringify(names(await tabsOf(first))) === JSON.stringify(firstTabs) && activeName(await tabsOf(first)) === "甲.md", 10_000), `3. the first reloaded: the same tabs, 甲.md active (${JSON.stringify(await tabsOf(first))})`);
  check(await until(() => documentShown(first, "甲.md")), "3. …its document shown");
  seen = await tabsOf(first);
  check(seen.frames === 1 && seen.tabs.every((tab) => !tab.missing), `3. …one document loaded, no tab grey (${seen.frames} frame(s))`);
  await sleep(800);

  const firstAddress = seen.hash;
  check(/^#甲-[a-z][a-z0-9]{7}$/.test(firstAddress), `3. the Markdown file's short address (${firstAddress})`);

  // ---- 4: quit; what was kept ------------------------------------------------------------------------------------------------------
  say("quit; what was kept");
  await quit(run, "4");
  const kept = readSession();
  // A tab's key as the strip draws it (TabBar data-key: a page's "@" and its name, a document's entry)
  const keptNames = (index) => kept?.windows?.[index]?.tabs?.tabs?.map((tab) => (tab.kind === "page" ? `@${tab.slug}` : tab.slug)) ?? [];
  check(kept?.v === 1 && kept.windows?.length === 2, `4. desktop/session.json: two windows (${JSON.stringify(kept)?.slice(0, 300)})`);
  check(JSON.stringify(keptNames(0)) === JSON.stringify(firstKeys) && kept?.windows?.[0]?.tabs?.active === 1, "4. …the first's four tabs, 甲.md active");
  check(keptNames(1).length === 2 && kept?.windows?.[1]?.tabs?.active === 1, "4. …the second's two, 丁.csv active");
  const addresses = [firstAddress, secondAddress];
  check(addresses.every((address, i) => {
    const entry = kept?.windows?.[i];
    return entry?.place?.bounds && typeof entry.hash === "string" && decodeURIComponent(entry.hash) === address;
  }), "4. …each window's current address and place");
  check(!fs.readdirSync(path.dirname(sessionFile)).some((name) => name.endsWith(".tmp")), "4. no temporary file left beside it");
  fs.rmSync(two);

  // ---- 5: started again --------------------------------------------------------------------------------------------------------------
  say("started again, 乙.md deleted meanwhile");
  mark = logText().length;
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "again" });
  check(await logged(logFile, (text) => /session: 2 window\(s\) of the last start opened again \(4, 2 tab\(s\)\)/.test(text.slice(mark))), `5. the log: two windows opened again, four tabs and two (${(logText().slice(mark).match(/session: [^\n]*/g) ?? []).join("; ")})`);
  let pages = [];
  await until(async () => (pages = await galleryPages(run.browser)).length === 2);
  check(pages.length === 2, `5. two windows (${pages.length})`);
  // Which is which: the one with four tabs drawn
  let firstAgain = null;
  await until(async () => {
    for (const page of pages) if (names(await tabsOf(page)).length === 4) firstAgain = page;
    return firstAgain;
  });
  firstAgain ??= pages[0];
  const secondAgain = pages.find((page) => page !== firstAgain) ?? pages[0];
  check(await until(async () => JSON.stringify(names(await tabsOf(firstAgain))) === JSON.stringify(firstTabs)), `5. the first window: its four tabs in their order (${JSON.stringify(names(await tabsOf(firstAgain)))})`);
  check(await until(async () => activeName(await tabsOf(firstAgain)) === "甲.md" && await documentShown(firstAgain, "甲.md")), "5. …甲.md active, its document shown");
  check(await until(async () => (await tabsOf(firstAgain)).tabs.find((tab) => tab.name === "乙.md")?.missing === true), `5. …the tab of the deleted 乙.md grey (${JSON.stringify((await tabsOf(firstAgain)).tabs)})`);
  seen = await tabsOf(firstAgain);
  check(seen.tabs.filter((tab) => tab.missing).length === 1, "5. …no other grey");
  check(seen.frames === 1, `5. …only the active tab's document loaded (${seen.frames} frame(s))`);
  check(seen.hash === firstAddress, `5. …the window at its active tab's address (${seen.hash})`);
  check(await until(async () => JSON.stringify(names(await tabsOf(secondAgain))) === JSON.stringify(secondTabs) && activeName(await tabsOf(secondAgain)) === "丁.csv"), `5. the second window: its two tabs, 丁.csv active (${JSON.stringify(names(await tabsOf(secondAgain)))})`);
  check((await tabsOf(secondAgain)).hash === secondAddress, "5. the second window kept the CSV's address");
  check(await clickTab(firstAgain, "丙.md") && await until(() => documentShown(firstAgain, "丙.md")), "5. a click on 丙.md's tab: its document");
  check(await clickTab(firstAgain, "乙.md") && await until(async () => (await tabsOf(firstAgain)).missingPage?.includes("乙") === true), `5. a click on 乙.md's: the page saying it is missing (${(await tabsOf(firstAgain)).missingPage})`);
  visible.push(...visibleWindows([run.app.pid]));
  await quit(run, "5");

  // ---- 6: a session file that is not one -----------------------------------------------------------------------------------------------
  say("session.json that is not a session");
  fs.writeFileSync(sessionFile, "{ not a session");
  mark = logText().length;
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "bad session" });
  check(await logged(logFile, (text) => text.slice(mark).includes("session: session.json is not a session")), "6. the log says so");
  await sleep(1500);
  pages = await galleryPages(run.browser);
  check(pages.length === 1 && (await tabsOf(pages[0])).tabs.length === 0, `6. the app starts as with none: one window, one tab (${pages.length} window(s))`);
  visible.push(...visibleWindows([run.app.pid]));
  await quit(run, "6");

  // ---- 7: a file opened while the window's page does not listen (the offline page) ---------------------------------------------------
  say("the server stopped, the window on the offline page, a file opened from the system");
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "offline" });
  const away = run.page;
  await sleep(1000);
  mark = logText().length;
  fs.writeFileSync(openFile, `${one}\n${three}\n`);
  put(menuFile, "open-file");
  check(await logged(logFile, (text) => [one, three].every((each) => text.slice(mark).includes(`open (menu): ${each} opened`))), "7. two files opened");
  check(await until(async () => JSON.stringify(names(await tabsOf(away)).slice(-2)) === JSON.stringify(["甲.md", "丙.md"]) && activeName(await tabsOf(away)) === "丙.md"), `7. …as tabs (${JSON.stringify(names(await tabsOf(away)))})`);
  const awayTabs = names(await tabsOf(away));
  await sleep(800); // the tabs handed to the shell (0.4 s after a change)
  const stopped = spawnSync(app.node, [app.cli, "stop"], { env, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  check(stopped.status === 0, `7. gallery stop (exit ${stopped.status})`);
  await until(async () => { try { await fetch(origin, { signal: AbortSignal.timeout(500) }); return false; } catch { return true; } });
  mark = logText().length;
  await away.reload({ timeout: 10_000 }).catch(() => {});
  check(await logged(logFile, (text) => /window \d+: [^\n]*did not load/.test(text.slice(mark)), 10_000), `7. the window reloaded onto the offline page (${(logText().slice(mark).match(/window \d+: [^\n]*did not load[^\n]*/) ?? ["not in the log"])[0]})`);
  await sleep(800);
  mark = logText().length;
  fs.writeFileSync(openFile, `${five}\n`);
  put(menuFile, "open-file");
  check(await logged(logFile, (text) => text.slice(mark).includes(`open (menu): ${five} opened`), 60_000), "7. 戊.md opened (the server started again for it)");
  let backAgain = null;
  await until(async () => (backAgain = (await galleryPages(run.browser))[0] ?? null), 30_000);
  check(Boolean(backAgain) && await until(async () => JSON.stringify(names(await tabsOf(backAgain))) === JSON.stringify([...awayTabs, "戊.md"]) && activeName(await tabsOf(backAgain)) === "戊.md"), `7. the window back with its tabs, 戊.md a tab beside them, active (${backAgain ? JSON.stringify(names(await tabsOf(backAgain))) : "no Gallery page"}, had ${JSON.stringify(awayTabs)})`);
  check(Boolean(backAgain) && await until(() => documentShown(backAgain, "戊.md")), "7. …its document shown");
  await sleep(800);
  visible.push(...visibleWindows([run.app.pid]));
  await quit(run, "7");
  const keptAway = readSession();
  check(keptOne(keptAway, awayTabs.length + 1), `7. session.json keeps the window's tabs and 戊.md (${keptAway?.windows?.length} window(s), ${JSON.stringify(keptAway?.windows?.map((each) => each.tabs?.tabs?.length))} tab(s))`);

  // ---- 8 ---------------------------------------------------------------------------------------------------------------------------------
  check(visible.length === 0, `8. no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  await sleep(300);
  check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0 || !windows, "8. no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone|session: session\.json not (written|read)/.test(logText()), "8. the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `tabs: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "tabs: all passed");
process.exit(failures.length ? 1 : 0);

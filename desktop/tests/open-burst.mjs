#!/usr/bin/env node
// Usage: node desktop/tests/open-burst.mjs [--app dev|packaged] [--only <cases>] [--keep]
//
// Files the system hands the desktop app several at a time (docs/desktop.md "Opening a file": Explorer starts one Gallery.exe a
// file chosen and opened, each a second start, `<app> -- <file>` as the installer registers it), the app run hidden with roots of
// the test's own (HOME too). Each case (`--only cold,warm,reload,many,holding,loose,preview`, all by default):
//   cold     the app started with a file; two more handed over while it starts, two once the server has answered and its page is on
//            its way: five tabs of the one window, each `opened` in the log (before the fix, each one handed over after the server's
//            answer was the first of its batch and loaded over the one before: the plan's 2.3);
//   warm     the workbench open: five more, 50 to 300 ms apart: five tabs more;
//   reload   the window reloading (Chromium's, as F5), its page held 6 s before its scripts run (a slow machine's): five more as it
//            reloads: its tabs and the five (before the fix two of them were lost, each address loaded over the page on its way);
//   many     21 files on one second start's command line: 20 opened, the one more said (`open: said:`, 20 at most);
//   holding  a second window, a file it alone holds opened in it; a file each window alone holds handed over again: that window's
//            tab of it active, no tab more, the other window as it was (`the window that holds it`: which of two hidden windows is in
//            front is Electron's, so that one of the two files goes to one not in front); a file none holds: a tab of one, no window
//            more; the app quit and started again (both windows kept), each window's file handed over again: the same;
//   loose    a file in no added folder (opened by itself, the command's `loose`, its `fileId` given): folders.json as it was, its
//            picture beside it not shown and answered 404, the one in its assets/ shown;
//   preview  a picture in no added folder (a preview grant, #~pv-<id>: gallery open --json gives `preview`, `grant`, `loose`, `format: null`,
//            no `fileId`): handed over, its file view shown with the picture in the window, one tab of it, folders.json as it was, one grant
//            in previews.json; handed over again, and by its 8.3 short name (SCREEN~1.PNG, where the disk makes one): the same grant,
//            no tab more, no window more; at the end session.json keeps its tab, a file's tab of its key ~pv-<id>/<name>, once;
// and: the second starts each end by themselves; session.json keeps the tabs; one server process the whole time; never a window on
// the screen; each quit within 5 s; no error in the app's log.
// Ports 13300-13339 (GALLERY_OPEN_BURST_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pageId } from "../../src/shared/page-links.mjs";
import { appEnvironment, appProcesses, checker, cleanUp, clock, flag, freePort, launch, logged, sleep, testRoots, theApp, visibleWindows, windows } from "./launch.mjs";

const app = theApp("open-burst");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-open-burst-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_OPEN_BURST_PORTS ?? "") ?? [null, 13300, 13339]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 1);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const sessionFile = path.join(roots.data, "desktop", "session.json");
const foldersFile = path.join(roots.data, "folders.json");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
const env = appEnvironment(roots, { port, more: { GALLERY_DEFAULT_FOLDER: roots.docs, GALLERY_DESKTOP_TEST_QUIT: quitFile } });
// A second start's: no quit file of its own (it ends by itself, handing its files over).
const secondEnv = { ...env, GALLERY_DESKTOP_TEST_QUIT: "" };
const started = new Set();
const only = typeof flag("only") === "string" ? new Set(flag("only").split(",")) : null;
const runs = (name) => !only || only.has(name);
say(`open-burst: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const file = (name, text = `# ${name.replace(/\.[a-z]+$/, "")}\n\n${name}。\n`) => {
  const at = path.join(roots.docs, name);
  fs.writeFileSync(at, text);
  return at;
};
// A picture of one pixel (PNG)
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const named = (prefix, count) => Array.from({ length: count }, (_, index) => file(`${prefix}${index + 1}.md`));

// The window's tabs as the strip draws them (none with one tab: then the page's own crumbs, so its #… says which).
const tabsOf = (page) => page.evaluate(() => ({
  tabs: [...document.querySelectorAll(".topbar .doc-tab")].map((node) => ({ key: node.dataset.key, name: node.querySelector(".doc-tab-name")?.textContent ?? "", active: node.getAttribute("aria-selected") === "true" })),
  hash: decodeURIComponent(location.hash),
  slug: history.state?.slug ?? null,
}));
const names = (seen) => seen.tabs.map((tab) => tab.name);
const activeName = (seen) => seen.tabs.find((tab) => tab.active)?.name ?? null;
async function until(test, ms = 20_000) {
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
async function quit(run, label) {
  await run.browser.disconnect().catch(() => {});
  const at = clock();
  fs.writeFileSync(quitFile, "quit");
  for (const end = clock() + 5000; clock() < end && !run.app.exited; await sleep(50));
  check(Boolean(run.app.exited), `${label}: the app quit ${run.app.exited ? `in ${run.app.exited.at - at} ms` : "NOT within 5 s"}`);
  for (const end = clock() + 3000; clock() < end && fs.existsSync(quitFile); await sleep(50));
  try { fs.rmSync(quitFile, { force: true }); } catch {}
}
// The command the app runs for a file (open.cjs openOne), run by the test: its answer ({ address, fileId, loose… }), or null.
const askOpen = (each) => {
  const asked = spawnSync(app.node, [app.cli, "open", each, "--no-browser", "--json"], { env: { ...env, GALLERY_NO_START: "1" }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  try { return JSON.parse(asked.stdout.trim().split(/\r?\n/).at(-1)); } catch { return null; }
};
// One folder, unambiguous page ids: the hash contains only the name and eight-character page id.
// History and the active tab must still identify the full file.
const holdsActive = async (page, fileId, each) => {
  const seen = await tabsOf(page);
  const active = seen.tabs.find((tab) => tab.active);
  const entry = /^~fp-([a-z2-7]{26})\/([a-z2-7]{26})$/.exec(seen.slug);
  if (!entry || entry[2] !== fileId) return false;
  const { name, base } = path.parse(each);
  return seen.hash === `#${name}-${pageId(fileId)}`
    && (!seen.tabs.length || (active?.key === seen.slug && active.name === base));
};
const readSession = () => { try { return JSON.parse(fs.readFileSync(sessionFile, "utf8")); } catch { return null; } };
// The gaps between second starts (50 to 300 ms, as Explorer starts one process a file), the same each run.
const GAPS = [60, 280, 140, 220, 90, 300, 50, 180];
// Second starts, one a file (an array: one second start with them all), `GAPS` apart: each `<app> -- <file…>`. Resolves once each
// has ended (by itself; past 30 s ended by the test and said): [{ files, code, ms }].
async function handOver(list) {
  const ends = [];
  for (const [index, each] of list.entries()) {
    if (index) await sleep(GAPS[(index - 1) % GAPS.length]);
    const files = Array.isArray(each) ? each : [each];
    const at = clock();
    const child = spawn(app.program, [...app.programArgs, "--", ...files], { env: secondEnv, stdio: "ignore", windowsHide: true });
    started.add(child.pid);
    ends.push(new Promise((resolve) => {
      const timer = setTimeout(() => { spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); resolve({ files, code: null, ms: clock() - at }); }, 30_000);
      child.on("exit", (code) => { clearTimeout(timer); resolve({ files, code, ms: clock() - at }); });
    }));
  }
  return Promise.all(ends);
}
const ended = (label, results) => check(results.every((each) => each.code === 0), `${label}: each second start ended by itself (${results.map((each) => `${each.code}/${each.ms} ms`).join(", ")})`);
// The log, from `mark` on, says each of `files` opened (by any of the ways: the command line, a second start).
const allOpened = (files, mark) => (text) => files.every((each) => text.slice(mark).includes(`): ${each} opened`));
const openedCount = (files, mark) => files.filter((each) => logText().slice(mark).includes(`): ${each} opened`)).length;
const base = (each) => path.basename(each);
const serverPids = () => {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(roots.data, "server.json"), "utf8"));
    return [record.pid, record.keeper].filter(Number.isInteger).join("/");
  } catch {
    return null;
  }
};

let run = null;
const visible = [];
let server = null;
let tabsSoFar = [];
try {
  // ---- cold: a start with a file, four more while it starts ----------------------------------------------------------------------
  const cold = named("冷", 5);
  say("cold: the app started with a file, four more handed over while it starts");
  let mark = 0;
  const starting = launch({ app, env, debugPort, origin, args: ["--", cold[0]], logFile, started, label: "cold" });
  // The first holds the data folder's lock once its main() runs (this line, before Electron is ready): second starts from then on
  check(await logged(logFile, (text) => text.includes("before Electron is ready"), 60_000), "cold: the app took the lock");
  const before = handOver(cold.slice(1, 3));
  // …and two once the server answered (its page on its way, not listening yet)
  check(await logged(logFile, (text) => /open: \d+ file\(s\) to open \(command line\)/.test(text), 60_000), "cold: the server answered, the start's files opened");
  const after = handOver(cold.slice(3));
  run = await starting;
  server = serverPids();
  ended("cold", [...(await before), ...(await after)]);
  check(await logged(logFile, allOpened(cold, mark), 40_000), `cold: the five opened (${openedCount(cold, mark)} in the log)`);
  // Its start's tab (首页) and one a file, each once
  const coldTabs = async () => names(await tabsOf(run.page)).filter((name) => cold.some((each) => base(each) === name));
  check(await until(async () => (await coldTabs()).length === 5 && new Set(await coldTabs()).size === 5), `cold: a tab each of the five, once (${JSON.stringify(names(await tabsOf(run.page)))})`);
  let seen = await tabsOf(run.page);
  check(cold.every((each) => names(seen).includes(base(each))), `cold: each file's (${JSON.stringify(names(seen))})`);
  check((await galleryPages(run.browser)).length === 1, "cold: one window");
  tabsSoFar = names(seen);
  visible.push(...visibleWindows([run.app.pid]));

  if (runs("warm")) {
    // ---- warm: the workbench open, five more 50-300 ms apart --------------------------------------------------------------------
    say("warm: five more, the workbench open");
    await sleep(1000);
    mark = logText().length;
    const warm = named("热", 5);
    ended("warm", await handOver(warm));
    check(await logged(logFile, allOpened(warm, mark), 40_000), `warm: the five opened (${openedCount(warm, mark)})`);
    check(await until(async () => names(await tabsOf(run.page)).length === tabsSoFar.length + 5), `warm: five tabs more (${JSON.stringify(names(await tabsOf(run.page)))})`);
    seen = await tabsOf(run.page);
    check(warm.every((each) => names(seen).includes(base(each))) && tabsSoFar.every((each) => names(seen).includes(each)), "warm: …each file's, beside the ones it had");
    check((await galleryPages(run.browser)).length === 1, "warm: one window");
    tabsSoFar = names(seen);
  }

  if (runs("reload")) {
    // ---- reload: five more as the window reloads -------------------------------------------------------------------------------
    say("reload: five more as the window reloads, its page seconds on its way (a slow or busy machine's)");
    await sleep(1000); // the tabs handed to the shell (0.4 s after a change)
    mark = logText().length;
    const reload = named("重载", 5);
    // The page the window reloads holds its main thread 6 s before its own scripts run (the top page alone, not a document's
    // frame): it listens seconds after it loads, as on a slow or busy machine, so that the files' addresses come while it does not
    // (the second starts come about 1.6 s apart: each is an Electron that starts). Before the fix each one handed over was the first
    // of its own batch and loaded into the window (a navigation of its #… alone, in the page on its way), each over the one before:
    // the page, once up, showed the last (the plan's 2.3).
    const slow = await run.page.evaluateOnNewDocument(() => {
      if (window.top !== window) return;
      for (const end = Date.now() + 6000; Date.now() < end;);
    });
    void run.page.evaluate(() => setTimeout(() => location.reload(), 0)).catch(() => {});
    ended("reload", await handOver(reload));
    check(await logged(logFile, allOpened(reload, mark), 40_000), `reload: the five opened (${openedCount(reload, mark)})`);
    check(await until(async () => names(await tabsOf(run.page)).length === tabsSoFar.length + 5, 30_000), `reload: its tabs and five more (${JSON.stringify(names(await tabsOf(run.page)))}, had ${tabsSoFar.length})`);
    const said = logText().slice(mark);
    say(`  (the log: ${(said.match(/its page does not listen: the address loaded/g) ?? []).length} address(es) loaded, ${(said.match(/its page opens it in a tab/g) ?? []).length} given to the page, ${(said.match(/that waited in tabs/g) ?? []).length} handing of what waited)`);
    await run.page.removeScriptToEvaluateOnNewDocument(slow.identifier).catch(() => {});
    seen = await tabsOf(run.page);
    check(reload.every((each) => names(seen).includes(base(each))) && tabsSoFar.every((each) => names(seen).includes(each)), "reload: …each file's, beside the ones it had");
    check((await galleryPages(run.browser)).length === 1, "reload: one window");
    tabsSoFar = names(seen);
  }

  if (runs("many")) {
    // ---- many: 21 on one command line -------------------------------------------------------------------------------------------
    say("many: 21 files on one second start");
    await sleep(1000);
    mark = logText().length;
    const many = named("多", 21);
    ended("many", await handOver([many]));
    check(await logged(logFile, allOpened(many.slice(0, 20), mark), 60_000), `many: twenty opened (${openedCount(many, mark)})`);
    check(await logged(logFile, (text) => /open: said: [^\n]*另外 1 个文件没有打开：一次最多打开 20 个/.test(text.slice(mark)), 10_000), `many: the one more said (${(logText().slice(mark).match(/open: said: [^\n]*/) ?? ["nothing said"])[0]})`);
    check(!logText().slice(mark).includes(`): ${many[20]} opened`), "many: the 21st not opened");
    check(await until(async () => names(await tabsOf(run.page)).length === tabsSoFar.length + 20, 30_000), `many: twenty tabs more (${names(await tabsOf(run.page)).length})`);
    tabsSoFar = names(await tabsOf(run.page));
  }

  if (runs("holding")) {
    // ---- holding: the window that has the file ---------------------------------------------------------------------------------
    // Which of two hidden windows is "in front" is Electron's (the focused one, else the last in its list): each window is given a
    // file only it holds, so that one of the two is never the one in front and the file still goes there.
    say("holding: a second window, a file each window alone holds handed over again");
    const firstWindow = run.page;
    await openWindowOf(firstWindow, `${origin}/`);
    let secondWindow = null;
    await until(async () => (secondWindow = (await galleryPages(run.browser)).find((each) => each !== firstWindow) ?? null));
    check(Boolean(secondWindow), "holding: a second Gallery window");
    if (!secondWindow) throw new Error("no second window");
    // A file the second window alone holds: opened in it by its address (the workbench's #…), as a reader's click would
    const only = file("乙窗.md");
    const onlyAnswer = askOpen(only);
    check(/^[a-z2-7]{26}$/.test(onlyAnswer?.fileId ?? ""), `holding: gallery open --json gives its fileId (${onlyAnswer?.fileId})`);
    await secondWindow.evaluate((hash) => { location.hash = hash; }, new URL(onlyAnswer.address).hash);
    check(await until(() => holdsActive(secondWindow, onlyAnswer.fileId, only)), "holding: …shown in the second window");
    await sleep(1500); // both windows' tabs handed to the shell (0.4 s after a change)
    const counts = async () => [names(await tabsOf(firstWindow)).length, names(await tabsOf(secondWindow)).length];
    const before = await counts();
    const heldOnce = async (label, path, page, other, fileId) => {
      const otherBefore = JSON.stringify(await tabsOf(other));
      mark = logText().length;
      ended(label, await handOver([path]));
      check(await logged(logFile, (text) => text.slice(mark).includes(`): ${path} opened`)), `${label}: ${base(path)} opened`);
      check(await logged(logFile, (text) => /its page opens it in a tab \(the window that holds it\)/.test(text.slice(mark)), 5000), `${label}: …in the window that holds it (${(logText().slice(mark).match(/open: window \d+: [^\n]*/) ?? ["not said"])[0]})`);
      check(await until(() => holdsActive(page, fileId, path)), `${label}: …its tab there active (${activeName(await tabsOf(page)) ?? (await tabsOf(page)).hash})`);
      check(JSON.stringify(await tabsOf(other)) === otherBefore, `${label}: the other window as it was`);
    };
    const coldId = askOpen(cold[1])?.fileId;
    check(activeName(await tabsOf(firstWindow)) !== base(cold[1]), `holding: ${base(cold[1])} not the first window's active tab (${activeName(await tabsOf(firstWindow))})`);
    await heldOnce("holding (the first's)", cold[1], firstWindow, secondWindow, coldId);
    await heldOnce("holding (the second's)", only, secondWindow, firstWindow, onlyAnswer.fileId);
    check(JSON.stringify(await counts()) === JSON.stringify(before), `holding: no tab more in either (${JSON.stringify(await counts())}, were ${JSON.stringify(before)})`);
    // A file none holds: one tab more, of one of the two (the one in front), no window more
    mark = logText().length;
    const fresh = file("新的.md");
    ended("holding (none)", await handOver([fresh]));
    check(await logged(logFile, (text) => text.slice(mark).includes(`): ${fresh} opened`)), "holding (none): a file none holds opened");
    check(await logged(logFile, (text) => /open: window \d+: its page opens it in a tab\r?\n/.test(text.slice(mark)), 5000), "holding (none): …as a tab of the window in front (not one that holds it)");
    check((await galleryPages(run.browser)).length === 2, "holding (none): …no window more");
    await sleep(1000);
    const tabsBefore = await Promise.all([firstWindow, secondWindow].map(async (page) => (await tabsOf(page)).tabs.length || 1));
    visible.push(...visibleWindows([run.app.pid]));
    await quit(run, "holding");
    const kept = readSession();
    const keptCounts = (kept?.windows ?? []).map((each) => each.tabs?.tabs?.length ?? 0);
    check(kept?.windows?.length === 2 && JSON.stringify([...keptCounts].sort()) === JSON.stringify([...tabsBefore].sort()), `holding: session.json keeps both windows' tabs (${keptCounts.join(", ")}; the strips had ${tabsBefore.join(", ")})`);

    say("holding: started again (both windows kept), each window's file handed over again");
    run = await launch({ app, env, debugPort, origin, logFile, started, label: "again" });
    let pages = [];
    await until(async () => (pages = await galleryPages(run.browser)).length === 2, 30_000);
    check(pages.length === 2, `holding again: two windows (${pages.length})`);
    // The first window is the one with the most tabs; the other holds 乙窗.md
    let firstAgain = null;
    let secondAgain = null;
    await until(async () => {
      const seen = await Promise.all(pages.map(async (page) => ({ page, count: (await tabsOf(page)).tabs.length })));
      seen.sort((a, b) => b.count - a.count);
      if (seen.length !== 2 || seen[0].count <= seen[1].count) return false;
      [firstAgain, secondAgain] = [seen[0].page, seen[1].page];
      return true;
    });
    check(Boolean(firstAgain && secondAgain), "holding again: the first window told by its tabs");
    if (firstAgain && secondAgain) {
      await sleep(1500);
      await heldOnce("holding again (the first's)", cold[2], firstAgain, secondAgain, askOpen(cold[2])?.fileId);
      await heldOnce("holding again (the second's)", only, secondAgain, firstAgain, onlyAnswer.fileId);
    }
  }

  if (runs("loose")) {
    // ---- loose: a file in no added folder ------------------------------------------------------------------------------------------
    say("loose: a file in no added folder");
    const away = path.join(roots.base, "别处", "笔记");
    fs.mkdirSync(path.join(away, "assets"), { recursive: true });
    // A picture beside the file and in its assets/
    fs.writeFileSync(path.join(away, "旁边.png"), pixel);
    fs.writeFileSync(path.join(away, "assets", "自己的.png"), pixel);
    fs.writeFileSync(path.join(roots.base, "别处", "上一层.md"), "# 上一层\n");
    const loose = path.join(away, "单独打开.md");
    fs.writeFileSync(loose, "# 单独打开\n\n![旁边](./旁边.png)\n\n![自己的](assets/自己的.png)\n\n[上一层](../上一层.md)\n");
    const folders = fs.readFileSync(foldersFile, "utf8");
    // The command the app runs, run here once: its answer has the file's id
    const answer = askOpen(loose);
    check(answer?.ok === true && answer.loose === true && /^[a-z2-7]{26}$/.test(answer.fileId ?? ""), `loose: gallery open --json: opened by itself, its fileId (${JSON.stringify(answer)?.slice(0, 200)})`);
    mark = logText().length;
    ended("loose", await handOver([loose]));
    check(await logged(logFile, (text) => text.slice(mark).includes(`): ${loose} opened`)), "loose: it opened");
    check(fs.readFileSync(foldersFile, "utf8") === folders, "loose: folders.json as it was (its folder not added)");
    // In the window it went to (the one in front: which of the two is Electron's)
    let pictures = null;
    await until(async () => {
      for (const page of await galleryPages(run.browser)) {
        pictures = await page.evaluate(async () => {
          const doc = document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument;
          if (!doc?.querySelector("[data-doc-ready]") || !/单独打开/.test(doc.title + doc.body.textContent)) return null;
          const images = [...doc.querySelectorAll("img")];
          if (images.length < 2 || images.some((image) => !image.complete)) return null;
          // (The page puts its box where the route answered 404, once its script is there: docs/folders.md "The pictures of an open page".)
          if (images.some((image) => !image.naturalWidth)) return null;
          const shown = images.map((image) => ({ alt: image.alt, src: image.getAttribute("src") ?? "", shown: image.naturalWidth > 0 }));
          // The folder's route for a picture (its own one's address), asked for the ones beside it and above it as the page would
          const own = shown.find((each) => each.src.includes("/__gallery/folder/file/"));
          const asked = async (src) => {
            if (!own) return 0;
            const url = new URL(own.src, location.href);
            url.searchParams.set("src", src);
            return fetch(url).then((response) => response.status, () => 0);
          };
          return Promise.all(shown.map(async (each) => ({ ...each, src: each.src.slice(0, 60), status: each.src.startsWith("data:") ? await asked("./旁边.png") : await fetch(each.src).then((response) => response.status, () => 0), above: await asked("../上一层.md") })));
        }).catch(() => null);
        if (pictures) return true;
      }
      return false;
    }, 30_000);
    const near = pictures?.find((each) => each.alt === "旁边");
    const own = pictures?.find((each) => each.alt === "自己的");
    // Refused, the page shows its box for a missing picture (a data: SVG) where it was: asked of the folder's route, 404
    check(near?.src.startsWith("data:") && near.status === 404 && near.above === 404, `loose: the picture beside it not shown (its box for a missing one), ./旁边.png and ../上一层.md 404 (${JSON.stringify(near)})`);
    check(own?.shown === true && own.status === 200, `loose: the one in its assets/ shown (${JSON.stringify(own)})`);
  }

  let previewGrant = null; // the grant of the picture of `preview`, for what session.json keeps at the end
  if (runs("preview")) {
    // ---- preview: a picture in no added folder (a preview grant) -------------------------------------------------------------------
    say("preview: a picture in no added folder");
    const away = path.join(roots.base, "别处", "图片");
    fs.mkdirSync(away, { recursive: true });
    const picture = path.join(away, "screenshot-of-the-meeting.png"); // its short name SCREEN~1.PNG
    fs.writeFileSync(picture, pixel);
    const folders = fs.readFileSync(foldersFile, "utf8");
    const previewsFile = path.join(roots.data, "previews.json");
    const grants = () => { try { return JSON.parse(fs.readFileSync(previewsFile, "utf8")); } catch { return null; } };
    const grantRecords = () => { const read = grants(); return Array.isArray(read) ? read : Array.isArray(read?.previews) ? read.previews : Array.isArray(read?.records) ? read.records : []; };
    // The command the app runs, run here once: a grant, no file id (a grant is no document's), the address its own
    const answer = askOpen(picture);
    check(answer?.ok === true && answer.preview === "image" && answer.loose === true && answer.format === null && /^pv-[a-z2-7]{26}$/.test(answer.grant ?? "") && !answer.fileId, `preview: gallery open --json: a grant of a picture, no fileId (${JSON.stringify(answer)?.slice(0, 260)})`);
    const grant = answer?.grant;
    previewGrant = grant;
    check(Boolean(grant) && new URL(answer.address).hash === `#~${grant}`, `preview: its address #~pv-<id> (${answer?.address})`);
    // Its 8.3 short name, where this disk makes one: the same grant, the file by its real name
    const short = path.join(away, "SCREEN~1.PNG");
    const hasShort = (() => { try { return fs.realpathSync.native(short) === picture; } catch { return false; } })();
    if (hasShort) {
      const asked = askOpen(short);
      check(asked?.ok === true && asked.file === picture && asked.grant === grant, `preview: by its short name: the file by its real name, the same grant (${JSON.stringify(asked)?.slice(0, 200)})`);
    } else say("  (this disk makes no 8.3 short name: that part skipped)");
    const first = grantRecords();
    check(first.length === 1 && first[0].path === picture && first[0].id === grant, `preview: one grant, of its real path (${JSON.stringify(grants())?.slice(0, 200)})`);
    mark = logText().length;
    ended("preview", await handOver([picture]));
    check(await logged(logFile, (text) => text.slice(mark).includes(`): ${picture} opened`)), "preview: it opened");
    check(fs.readFileSync(foldersFile, "utf8") === folders, "preview: folders.json as it was (its folder not added)");
    // Its file view in the window it went to
    const tabKey = `~${grant}/screenshot-of-the-meeting.png`;
    const view = `.report-pane .file-view[data-file="screenshot-of-the-meeting.png"][data-kind="image"][data-state="ready"]`;
    let shown = null;
    await until(async () => {
      for (const page of await galleryPages(run.browser)) {
        shown = await page.evaluate((view, grant) => {
          const image = document.querySelector(`${view} img`);
          if (!image?.complete || !image.naturalWidth) return null;
          return { hash: decodeURIComponent(location.hash), src: new URL(image.src).pathname.slice(0, 60), grant };
        }, view, grant).catch(() => null);
        if (shown) return true;
      }
      return false;
    }, 30_000);
    check(shown?.hash === `#~${grant}` && shown.src.startsWith(`/__gallery/preview/${grant}/file`), `preview: its file view shows the picture through its grant (${JSON.stringify(shown)})`);
    const pvTabs = async () => (await Promise.all((await galleryPages(run.browser)).map((page) => tabsOf(page)))).flatMap((seen) => seen.tabs.filter((tab) => tab.key === tabKey));
    check((await pvTabs()).length === 1, `preview: one tab of it (${(await pvTabs()).length})`);
    const windowsBefore = (await galleryPages(run.browser)).length;
    // Handed over again, and by its short name: where it is already (no fileId to find a window by: the front window's page finds the tab)
    mark = logText().length;
    ended("preview again", await handOver(hasShort ? [picture, short] : [picture]));
    check(await logged(logFile, (text) => (text.slice(mark).match(/\): [^\n]* opened/g) ?? []).length >= (hasShort ? 2 : 1)), "preview again: opened");
    await sleep(1500);
    check((await pvTabs()).length === 1, `preview again: still one tab of it (${(await pvTabs()).length})`);
    check((await galleryPages(run.browser)).length === windowsBefore, `preview again: no window more (${windowsBefore})`);
    check(grantRecords().length === 1, `preview again: still one grant (${grantRecords().length})`);
    check(fs.readFileSync(foldersFile, "utf8") === folders, "preview again: folders.json as it was");
  }

  // ---- the rest ------------------------------------------------------------------------------------------------------------------
  check(serverPids() === server, `one server process the whole time (${server} → ${serverPids()})`);
  visible.push(...visibleWindows([run.app.pid]));
  await quit(run, "end");
  const kept = readSession();
  check((kept?.windows ?? []).some((each) => (each.tabs?.tabs?.length ?? 0) >= 5), `session.json keeps the tabs (${(kept?.windows ?? []).map((each) => each.tabs?.tabs?.length ?? 0).join(", ")})`);
  // The picture's tab (a preview grant's key ~pv-<id>/<name>, a file's tab) kept with the window's tabs: the workbench's and the shell's tab shapes
  // read it before the loose-fold plan's addition as no file's, so it was dropped as the tabs were saved and a restart did not bring it back
  if (runs("preview")) {
    const savedTabs = (kept?.windows ?? []).flatMap((each) => each.tabs?.tabs ?? []).filter((tab) => /^~pv-/.test(String(tab.slug)));
    check(savedTabs.length === 1 && savedTabs[0].kind === "file" && savedTabs[0].slug === `~${previewGrant}/screenshot-of-the-meeting.png`, `preview: session.json keeps the picture's tab, a file's, once (${JSON.stringify(savedTabs)?.slice(0, 200)})`);
  }
  check(visible.length === 0, `no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  await sleep(300);
  check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0 || !windows, "no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone/.test(logText()), "the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `open-burst: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "open-burst: all passed");
process.exit(failures.length ? 1 : 0);

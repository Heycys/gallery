#!/usr/bin/env node
// Usage: node desktop/tests/spare.mjs [--app dev|packaged] [--keep]
//
// The small window kept ready, and a start that opens the small window alone (0.5.4; docs/desktop.md "The small window kept ready",
// "The small window"), the app run hidden with roots of the test's own (HOME too):
//   1. setOpenedFiles("mini"), the main window showing 甲: a window more a few seconds later, seen by nobody: its page the workbench of a
//      small window with no document at an address with no #…, not on the screen, not in session.json, not in `gallery status`;
//   2. a second start with 乙: that very window takes it, where a small window goes, shown once its document is drawn; the main window as
//      it was; another kept ready after it; the light or dark look and the language set in the main window reach that one;
//   3. the server stopped and started again (another process on the same port): a second start with 丙 is not given the one kept (its
//      workbench is the other server's): let go of, a window made;
//   4. its page crashed: let go of, the app going on; the setting back to "tab": none; "mini": one again;
//   5. every window the person sees closed, one kept ready: the app quits;
//   6. started with a file, Gallery not running: the small window alone, the main window's tabs kept in session.json to the byte; the
//      small window closed: the app quits, session.json still so;
//   7. started so again: its back arrow opens the main window with its tabs and the file; quit: session.json has them all;
//   8. started so again: a second start with no file opens the main window with its tabs beside it;
//   9. started with a file of a format Gallery does not open: the main window with its tabs, as a start with no file, and the file said;
//  10. started with no file: the main window with its tabs, as ever;
// and: never a window on the screen; no error in the app's log.
// Ports 13500-13539 (GALLERY_SPARE_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { appEnvironment, appProcesses, checker, cleanUp, clock, flag, freePort, launch, logged, sleep, testRoots, theApp, visibleWindows, windows } from "./launch.mjs";

const app = theApp("spare");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-spare-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_SPARE_PORTS ?? "") ?? [null, 13500, 13539]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 1);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const sessionFile = path.join(roots.data, "desktop", "session.json");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
// The machine's own free memory decides nothing here (tests/unit/desktop-spare.mjs has the memory's cases)
const env = appEnvironment(roots, { port, more: { GALLERY_DEFAULT_FOLDER: roots.docs, GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_DESKTOP_TEST_FREE_MB: "8192" } });
const started = new Set();
say(`spare: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const file = (name) => {
  const at = path.join(roots.docs, name);
  fs.writeFileSync(at, `# ${name.replace(/\.md$/, "")}\n\n${name} 的一段话。\n`);
  return at;
};
const [甲, 乙, 丙, 丁, 戊, 己] = ["甲.md", "乙.md", "丙.md", "丁.md", "戊.md", "己.md"].map(file);
async function until(test, ms = 20_000) {
  for (const end = clock() + ms; clock() < end; await sleep(100)) {
    try { if (await test()) return true; } catch {}
  }
  return false;
}
// Every page on the server: { page, kind, hash, spare (a small window's, with no document) }.
async function pagesOf(browser) {
  const found = [];
  for (const page of await browser.pages()) {
    if (!page.url().startsWith(origin)) continue;
    const seen = await page.evaluate(() => (document.querySelector("header.topbar") ? { kind: window.galleryDesktop?.windowKind ?? "none", hash: decodeURIComponent(location.hash) } : null)).catch(() => null);
    if (seen) found.push({ page, ...seen, spare: seen.kind === "mini" && !seen.hash });
  }
  return found;
}
const only = async (browser, test) => (await pagesOf(browser)).filter(test).map((each) => each.page);
const minis = (browser) => only(browser, (each) => each.kind === "mini" && !each.spare);
const mains = (browser) => only(browser, (each) => each.kind === "main");
// A window's tabs by their files' stems: its strip's, or with one tab (no strip) the file its #… names ("#<stem>-<id>", "#~…/<stem>-md-<id>").
const tabsOf = (page) => page.evaluate(() => {
  const names = [...document.querySelectorAll(".topbar .doc-tab")].map((tab) => (tab.querySelector(".doc-tab-name")?.textContent ?? "").replace(/\.md$/, ""));
  return names.length ? names : [decodeURIComponent(location.hash).slice(1).split("/").at(-1).split("-")[0]];
});
const stems = (...files) => files.map((each) => path.basename(each, ".md"));
const holds = async (page, ...files) => { const seen = await tabsOf(page); return stems(...files).every((stem) => seen.includes(stem)); };
const shows = (page, words) => page.evaluate((words) => [...document.querySelectorAll("iframe.report-frame:not([data-pending]):not([data-warm])")].some((frame) => frame.contentDocument?.body?.textContent.includes(words)), words).catch(() => false);
const call = (page, name, ...args) => page.evaluate((name, args) => window.galleryDesktop[name](...args), name, args);
function secondStart(files, label) {
  const child = spawn(app.program, [...app.programArgs, ...(files.length ? ["--", ...files] : [])], { env: { ...env, GALLERY_DESKTOP_TEST_QUIT: "" }, stdio: "ignore", windowsHide: true });
  started.add(child.pid);
  return new Promise((resolve) => {
    const timer = setTimeout(() => { spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); resolve(null); }, 30_000);
    child.on("exit", (code) => { clearTimeout(timer); resolve(code); });
  }).then((code) => check(code === 0, `${label}: the second start ended by itself (${code})`));
}
const gallery = (...args) => spawnSync(app.node, [app.cli, ...args], { env, encoding: "utf8", windowsHide: true, timeout: 90_000 });
// The id of the window kept ready once there is one (the log, from `mark`), or null.
async function spareAfter(mark, ms = 40_000) {
  let id = null;
  await until(() => Boolean(id = /spare: window (\d+) ready in/.exec(logText().slice(mark))?.[1] ?? null), ms);
  return id;
}
const exited = async (run, ms = 6000) => { for (const end = clock() + ms; clock() < end && !run.app.exited; await sleep(50)); return Boolean(run.app.exited); };
async function quit(run, label) {
  await run.browser.disconnect().catch(() => {});
  fs.writeFileSync(quitFile, "quit");
  check(await exited(run), `${label}: the app quit`);
  fs.rmSync(quitFile, { force: true });
}
const session = () => { try { return fs.readFileSync(sessionFile, "utf8"); } catch { return ""; } };
const sessionTabs = () => { try { return JSON.parse(session()).windows.map((each) => each.tabs?.tabs?.length ?? 0); } catch { return null; } };
const startWith = (files, label, usable) => launch({ app, env, debugPort, origin, logFile, started, label, args: files.length ? ["--", ...files] : [], usable });
const TOPBAR = "header.topbar";

let run = null;
const visible = [];
try {
  // ---- 1. one kept ready ------------------------------------------------------------------------------------------------------------
  say("1. a small window kept ready");
  run = await startWith([], "start");
  let main = run.page;
  await secondStart([甲], "1");
  check(await until(() => holds(main, 甲)), "1: 甲 in the main window (a tab is the setting at first)");
  await sleep(4500);
  check(!/spare: window/.test(logText()), "1: none kept ready while files open in the main window");
  const openHere = () => { try { return JSON.stringify(JSON.parse(gallery("status", "--json").stdout).open.map((each) => [each.tab, each.title]).sort()); } catch { return null; } };
  const openBefore = openHere();
  let mark = logText().length;
  await call(main, "setOpenedFiles", "mini");
  let kept = await spareAfter(mark);
  check(Boolean(kept), `1: setOpenedFiles("mini"): one kept ready (${(logText().slice(mark).match(/spare: [^\n]*/g) ?? ["nothing said"]).join(" | ")})`);
  let spares = await only(run.browser, (each) => each.spare);
  check(spares.length === 1 && (await pagesOf(run.browser)).length === 2, "1: …one page more, a small window's with no #…");
  if (spares[0]) {
    const stands = await spares[0].evaluate(() => ({ frames: document.querySelectorAll("iframe").length, sidebar: Boolean(document.querySelector(".sb-inner")), tabs: document.querySelectorAll(".topbar .doc-tab").length, toast: document.querySelector(".toast")?.textContent ?? null }));
    check(stands.frames === 0 && !stands.sidebar && stands.tabs === 0 && !stands.toast, `1: …showing no document (${JSON.stringify(stands)})`);
  }
  visible.push(...visibleWindows([run.app.pid]));
  await sleep(1500);
  check(sessionTabs()?.length === 1, `1: …not in session.json (${JSON.stringify(sessionTabs())})`);
  const openNow = openHere();
  check(openBefore?.includes("甲") && openNow === openBefore, `1: …nor in gallery status (${openBefore} → ${openNow})`);

  // ---- 2. a file takes it -----------------------------------------------------------------------------------------------------------
  say("2. a file handed over takes it");
  const mainBefore = JSON.stringify(await tabsOf(main));
  mark = logText().length;
  await secondStart([乙], "2 (乙)");
  let mini = null;
  check(await until(async () => Boolean(mini = (await minis(run.browser))[0] ?? null) && await shows(mini, "乙.md 的一段话")), "2: 乙 in a small window");
  let said = logText().slice(mark);
  check(said.includes(`open: window ${kept}: the small window kept ready takes it (second start)`), `2: …the window kept ready, ${kept} (${(said.match(/open: window [^\n]*/) ?? ["not said"])[0]})`);
  check(new RegExp(`window ${kept}: the small window, at -?\\d+,-?\\d+ 880x760`).test(said), "2: …where a small window goes, 880 by 760 the first time");
  check(await logged(logFile, (text) => new RegExp(`window ${kept}: shown \\d+ ms after it was taken: its document drawn`).test(text.slice(mark)), 5000), `2: …shown once its document is drawn (${(logText().slice(mark).match(/window \d+: shown [^\n]*/) ?? ["not said"])[0]})`);
  const inner = mini ? await mini.evaluate(() => [innerWidth, innerHeight]) : [];
  check(Math.abs(inner[0] - 880) <= 20 && Math.abs(inner[1] - 760) <= 45, `2: …its page laid out at that size (${inner.join("x")}: the system's frame takes the rest)`);
  check(JSON.stringify(await tabsOf(main)) === mainBefore && (await mains(run.browser)).length === 1, "2: the main window as it was");
  const next = await spareAfter(mark);
  check(Boolean(next) && next !== kept, `2: another kept ready after it (${next})`);
  // What the person sets in the main window reaches the one nobody sees: the look at once, the language by loading itself again
  spares = await only(run.browser, (each) => each.spare);
  const lookOf = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const lookBefore = spares[0] ? await lookOf(spares[0]) : null;
  mark = logText().length;
  const other = spares[0] && await spares[0].evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches) ? "light" : "dark"; // the look the system does not have
  await main.evaluate((other) => localStorage.setItem("gallery/workbench:theme", JSON.stringify(other)), other);
  check(Boolean(spares[0]) && await until(async () => (await lookOf(spares[0])) !== lookBefore, 5000), `2: the ${other} look set in the main window: the one kept ready has it (${lookBefore} → ${spares[0] ? await lookOf(spares[0]) : "none"})`);
  await main.evaluate(() => localStorage.setItem("gallery:language", "en"));
  check(await until(async () => { const [each] = await only(run.browser, (one) => one.spare); return Boolean(each) && await each.evaluate(() => document.documentElement.lang === "en"); }), "2: the language too");
  check(await until(() => /spare: window \d+ ready in/.test(logText().slice(mark)), 10_000), "2: …ready again after its page loaded itself again");
  await main.evaluate(() => { localStorage.removeItem("gallery/workbench:theme"); localStorage.setItem("gallery:language", "zh"); });
  await sleep(2500);

  // ---- 3. the server another process ---------------------------------------------------------------------------------------------------
  say("3. the server started again: the one kept ready is the other server's");
  if (mini) await call(mini, "closeWindow").catch(() => {});
  check(await until(async () => (await minis(run.browser)).length === 0), "3: the small window closed");
  await sleep(4500);
  spares = await only(run.browser, (each) => each.spare);
  check(spares.length === 1, `3: one kept ready still (${spares.length})`);
  gallery("stop");
  const again = gallery("open", "--no-browser", "--json");
  check(again.stdout.includes(`"port":${port}`), `3: the server stopped and started on its port again (${again.stdout.slice(0, 160)})`);
  mark = logText().length;
  await secondStart([丙], "3 (丙)");
  mini = null;
  check(await until(async () => Boolean(mini = (await minis(run.browser))[0] ?? null) && await shows(mini, "丙.md 的一段话"), 40_000), "3: 丙 in a small window");
  said = logText().slice(mark);
  check(/spare: window \d+ let go: the server is another/.test(said) && /a small window made for it/.test(said), `3: …made for it, the one kept let go of (${(said.match(/(?:spare: window|open: window) [^\n]*/g) ?? ["not said"]).join(" | ")})`);

  // ---- 4. crashed, the setting ----------------------------------------------------------------------------------------------------------
  say("4. its page crashed; the setting");
  kept = await spareAfter(mark);
  check(Boolean(kept), `4: one of the new server's kept ready (${kept})`);
  mark = logText().length;
  spares = await only(run.browser, (each) => each.spare);
  if (spares[0]) {
    const client = await spares[0].createCDPSession();
    void client.send("Page.crash").catch(() => {});
  }
  check(await logged(logFile, (text) => new RegExp(`spare: window ${kept} let go: its page crashed`).test(text.slice(mark)), 10_000), "4: crashed: let go of");
  check(!run.app.exited && await holds(main, 甲) && await shows(mini, "丙.md 的一段话"), "4: …the app and its windows as they were");
  await call(main, "setOpenedFiles", "mini");
  kept = await spareAfter(mark);
  check(Boolean(kept), "4: the setting set again: another");
  mark = logText().length;
  await call(main, "setOpenedFiles", "tab");
  check(await logged(logFile, (text) => new RegExp(`spare: window ${kept} let go: the files open in the main window again`).test(text.slice(mark)), 5000) && (await pagesOf(run.browser)).length === 2, "4: \"tab\": none kept");
  await call(main, "setOpenedFiles", "mini");
  kept = await spareAfter(mark);
  check(Boolean(kept), "4: \"mini\": one again");

  // ---- 5. the last window the person sees closed -----------------------------------------------------------------------------------------
  say("5. the windows the person sees closed, one kept ready");
  await secondStart([丁], "5 (丁 in the small window)");
  check(await until(() => holds(mini, 丙, 丁)), "5: 丁 a tab of the small window that is open");
  await call(mini, "closeWindow").catch(() => {});
  check(await until(async () => (await minis(run.browser)).length === 0), "5: the small window closed");
  await sleep(600);
  check(!run.app.exited, "5: …the app goes on");
  // 甲 and 己 in the main window, for the sessions below (「文件 › 打开文件…」's way: its page is given the address)
  await call(main, "setOpenedFiles", "tab");
  await secondStart([己], "5 (己 in the main window)");
  check(await until(() => holds(main, 甲, 己)), `5: 甲 and 己 the main window's (${JSON.stringify(await tabsOf(main))})`);
  const had = (await tabsOf(main)).length; // the home page's tab is one of them
  mark = logText().length;
  await call(main, "setOpenedFiles", "mini");
  check(Boolean(await spareAfter(mark)), "5: one kept ready");
  await sleep(1200);
  await call(main, "closeWindow").catch(() => {});
  await run.browser.disconnect().catch(() => {});
  check(windows ? await exited(run) : true, "5: the main window closed: the app quit, the one nobody sees notwithstanding");
  check(sessionTabs()?.join() === String(had), `5: session.json keeps the main window's ${had} tabs (${JSON.stringify(sessionTabs())})`);
  const last = session();

  // ---- 6. started with a file, Gallery not running ------------------------------------------------------------------------------------------
  say("6. started with a file: the small window alone");
  mark = logText().length;
  run = await startWith([乙], "6", TOPBAR);
  check(await until(async () => Boolean(mini = (await minis(run.browser))[0] ?? null) && await shows(mini, "乙.md 的一段话"), 30_000), "6: 乙 in a small window");
  check((await mains(run.browser)).length === 0 && /the small window alone, for 1 file\(s\): 1 window\(s\) of the last start held/.test(logText().slice(mark)), "6: …and no main window");
  await sleep(1500);
  check(session() === last, "6: session.json as it was, to the byte");
  visible.push(...visibleWindows([run.app.pid]));
  mark = logText().length;
  check(Boolean(await spareAfter(0)) && !run.app.exited, "6: one kept ready beside it");
  await call(mini, "closeWindow").catch(() => {});
  await run.browser.disconnect().catch(() => {});
  check(windows ? await exited(run) : true, "6: the small window closed: the app quit");
  check(session() === last, `6: session.json still as it was (${JSON.stringify(sessionTabs())})`);

  // ---- 7. its back arrow ----------------------------------------------------------------------------------------------------------------------
  say("7. its back arrow: the main window with its tabs");
  run = await startWith([丙], "7", TOPBAR);
  check(await until(async () => Boolean(mini = (await minis(run.browser))[0] ?? null) && await shows(mini, "丙.md 的一段话"), 30_000), "7: 丙 in the small window alone");
  await mini.click("#tbBack").catch((error) => say(`  (the click: ${error.message})`));
  main = null;
  check(await until(async () => Boolean(main = (await mains(run.browser))[0] ?? null) && await holds(main, 甲, 己, 丙), 40_000), `7: …the main window with 甲, 己 and 丙 (${main ? JSON.stringify(await tabsOf(main)) : "none"})`);
  check(await until(async () => (await minis(run.browser)).length === 0), "7: the small window, with no other tab, closed");
  await sleep(1500);
  await quit(run, "7");
  check(sessionTabs()?.join() === String(had + 1), `7: session.json the main window with those and the file's (${JSON.stringify(sessionTabs())})`);

  // ---- 8. asked for with no file ----------------------------------------------------------------------------------------------------------------
  say("8. a second start with no file");
  run = await startWith([丁], "8", TOPBAR);
  check(await until(async () => Boolean(mini = (await minis(run.browser))[0] ?? null) && await shows(mini, "丁.md 的一段话"), 30_000), "8: 丁 in the small window alone");
  await secondStart([], "8 (no file)");
  main = null;
  check(await until(async () => Boolean(main = (await mains(run.browser))[0] ?? null) && await holds(main, 甲, 己, 丙), 40_000), `8: the main window with its tabs (${main ? JSON.stringify(await tabsOf(main)) : "none"})`);
  check((await minis(run.browser)).length === 1 && await holds(mini, 丁), "8: …the small window still there, 丁 in it alone");
  await sleep(1500);
  await quit(run, "8");
  check(sessionTabs()?.join() === String(had + 1), `8: session.json the main window alone, with its tabs (${JSON.stringify(sessionTabs())})`);

  // ---- 9. a file that is not there ----------------------------------------------------------------------------------------------------------------
  say("9. started with a file Gallery does not open");
  mark = logText().length;
  const odd = path.join(roots.docs, "东西.xyz");
  fs.writeFileSync(odd, "x");
  run = await startWith([odd], "9");
  main = null;
  check(await until(async () => Boolean(main = (await mains(run.browser))[0] ?? null) && await holds(main, 甲, 己, 丙), 40_000), `9: the main window with its tabs (${main ? JSON.stringify(await tabsOf(main)) : "none"})`);
  check((await minis(run.browser)).length === 0 && /open: said: .*东西\.xyz/.test(logText().slice(mark)), `9: …no small window, the file said (${(logText().slice(mark).match(/open: said: [^\n]*/) ?? [logText().slice(mark)])[0]})`);
  await sleep(1500);
  await quit(run, "9");

  // ---- 10. with no file -----------------------------------------------------------------------------------------------------------------------------
  say("10. started with no file");
  run = await startWith([], "10");
  check(await until(() => holds(run.page, 甲, 己, 丙), 30_000) && (await mains(run.browser)).length === 1, `10: the main window with its tabs (${JSON.stringify(await tabsOf(run.page))})`);
  visible.push(...visibleWindows([run.app.pid]));
  await quit(run, "10");

  check(visible.length === 0, `no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  await sleep(300);
  check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0 || !windows, "no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox/.test(logText()), "the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}\n${logText().split("\n").slice(-25).join("\n")}`);
} finally {
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `spare: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "spare: all passed");
process.exit(failures.length ? 1 : 0);

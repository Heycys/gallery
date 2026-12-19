#!/usr/bin/env node
// Usage: node desktop/tests/open.mjs [--app dev|packaged] [--keep]
//
// Opening a file in the desktop app (docs/desktop.md "Opening a file"), the
// app run hidden with roots of the test's own (HOME too):
//   1. a file named on the first start's command line is opened once the server answers;
//   2. 文件 › 打开文件… (the menu item clicked through GALLERY_DESKTOP_TEST_MENU, the dialog's paths GALLERY_DESKTOP_TEST_OPEN's) opens a
//      Markdown file in the same window, without loading the workbench again (a navigation of its #… only);
//   3. a second start with a file's path ends by itself and the first app opens the file;
//   4. a system drop (CDP Input.dispatchDragEvent) on a folder header copies the file there, keeping the current page.
//      Outside the tree the desktop app opens Markdown, CSV and code files (by extension, .cc, or by name, Gemfile). A file dropped on the
//      document is the editor's (an upload), never opened; a drop while a dialog is open opens nothing;
//   5. what is not a file to open is said in one message and opened by nobody, nothing crashing: a missing file, a folder, a network
//      path (\\host\share: refused by its text, so Windows never reaches the host), a device path (\\.\, \\?\), a program, a name with
//      no extension Gallery opens; a network path on a second start's command line too;
//   6. a file reached through a junction is opened by its real path;
//   7. never a window on the screen; the app quits within 5 s at the end and its log has no error; no `gallery open` started a server
//      (GALLERY_NO_START: one server process the whole time).
// Ports 13200-13219 (GALLERY_OPEN_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  appEnvironment, appProcesses, checker, cleanUp, clock, flag, freePort, launch, logged, sleep, testRoots, theApp, visibleWindows, windows,
} from "./launch.mjs";

const app = theApp("open");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-open-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_OPEN_PORTS ?? "") ?? [null, 13200, 13219]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 1);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
const menuFile = path.join(roots.base, "menu");
const openFile = path.join(roots.base, "open-paths");
const env = appEnvironment(roots, { port, more: { GALLERY_DEFAULT_FOLDER: roots.docs, GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_DESKTOP_TEST_MENU: menuFile, GALLERY_DESKTOP_TEST_OPEN: openFile } });
const started = new Set();
say(`open: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const file = (name, text) => {
  const at = path.join(roots.docs, name);
  fs.writeFileSync(at, text);
  return at;
};
const first = file("第一次启动.md", "# 第一次启动\n\n命令行带的文件。\n");
const menu = file("菜单打开.md", "# 菜单打开\n\n菜单打开的文件。\n");
const second = file("第二次启动.md", "# 第二次启动\n\n第二次启动带的文件。\n");
const dropped = file("拖进来.md", "# 拖进来\n\n拖到窗口上的文件。\n");
const incoming = path.join(roots.base, "从外部复制.md");
const original = Buffer.from("# 从外部复制\r\n\r\n保留源文件。\r\n");
fs.writeFileSync(incoming, original);
const table = file("拖进来的表.csv", "名,值\n甲,1\n乙,2\n");
const cpp = file("引擎.cc", "// 引擎\nint main() { return 0; }\n");
const gemfile = file("Gemfile", "source \"https://rubygems.org\"\ngem \"rake\"\n");
const folder = path.join(roots.docs, "一个文件夹.md");
fs.mkdirSync(folder);
const program = file("程序.exe", "MZ");
const plain = file("没有扩展名", "x");
const outside = path.join(roots.base, "别处");
fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, "联接里的.md"), "# 联接里的\n\n从联接打开。\n");
const junction = path.join(roots.docs, "联接");
fs.symlinkSync(outside, junction, "junction");
const missing = path.join(roots.docs, "没有这个.md");
const unc = "\\\\gallery-test-nowhere.invalid\\share\\远处.md";
const device = "\\\\.\\PhysicalDrive0";
const longPath = "\\\\?\\C:\\Windows\\win.ini";

const hashOf = (page) => page.evaluate(() => decodeURIComponent(location.hash));
const opened = (how, at) => (text) => text.includes(`open (${how}): ${at} opened`);
const serverPids = () => {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(roots.data, "server.json"), "utf8"));
    return [record.pid, record.keeper].filter(Number.isInteger).join("/");
  } catch {
    return null;
  }
};
// A drop of the system's at (x, y) of the page (CDP: the browser's own drag, so a trusted one), of `files`.
async function drop(page, files, { x, y }) {
  const cdp = await page.createCDPSession();
  const data = { items: [], files, dragOperationsMask: 1 };
  await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", x, y, data });
  await cdp.send("Input.dispatchDragEvent", { type: "dragOver", x, y, data });
  await cdp.send("Input.dispatchDragEvent", { type: "drop", x, y, data });
  await cdp.detach();
}
const center = (page, selector) => page.evaluate((selector) => {
  const target = document.querySelector(selector);
  target?.scrollIntoView({ block: "nearest", behavior: "instant" });
  const box = target?.getBoundingClientRect();
  return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + Math.min(box.height / 2, 200)) } : null;
}, selector);
const clickMenu = (id) => fs.writeFileSync(menuFile, id);

let run = null;
const visible = [];
try {
  // ---- 1: the first start's own file -------------------------------------------------------------------------------------------
  say("a first start with a file on its command line");
  run = await launch({ app, env, debugPort, origin, args: [first], logFile, started, label: "start" });
  const server = serverPids();
  check(await logged(logFile, opened("command line", first)), "1. the file on the command line was opened once the server answered");
  await sleep(800);
  check((await hashOf(run.page)).includes("第一次启动"), `1. the window shows it (${await hashOf(run.page)})`);
  visible.push(...visibleWindows([run.app.pid]));

  // ---- 2: 文件 › 打开文件… --------------------------------------------------------------------------------------------------------
  say("文件 › 打开文件…");
  await run.page.evaluate(() => { window.__sameDocument = "kept"; });
  fs.writeFileSync(openFile, `${menu}\n`);
  clickMenu("open-file");
  check(await logged(logFile, opened("menu", menu)), "2. the menu's file was opened");
  await sleep(800);
  check((await hashOf(run.page)).includes("菜单打开"), `2. in the same window (${await hashOf(run.page)})`);
  check(await run.page.evaluate(() => window.__sameDocument === "kept"), "2. …without loading the workbench again (its #… alone changed)");
  check((await run.browser.pages()).filter((page) => page.url().startsWith(origin)).length === 1, "2. one window");

  // ---- 3: a second start with a file -----------------------------------------------------------------------------------------
  say("a second start with a file's path");
  const t = clock();
  const repeat = spawnSync(app.program, [...app.programArgs, second], { env: { ...env, GALLERY_DESKTOP_TEST_QUIT: "", GALLERY_DESKTOP_TEST_MENU: "" }, encoding: "utf8", windowsHide: true, timeout: 30_000 });
  check(repeat.status === 0, `3. the second start ended by itself in ${clock() - t} ms (exit ${repeat.status})`);
  check(await logged(logFile, opened("second start", second)), "3. the first app opened its file");
  await sleep(800);
  check((await hashOf(run.page)).includes("第二次启动"), `3. in its window (${await hashOf(run.page)})`);
  check(!run.app.exited, "3. the first runs on");
  visible.push(...visibleWindows([run.app.pid]));

  // ---- 4: dropped on the workbench ---------------------------------------------------------------------------------------------
  say("files dropped on the window");
  // The tree takes the drop before desktop/preload.cjs. Use the actual destination folder's header.
  const prior = await run.page.evaluate(() => ({ hash: location.hash, slug: history.state?.slug, tabs: document.querySelectorAll(".topbar .doc-tab").length }));
  const project = /^~(fp-[a-z2-7]{26})\//.exec(prior.slug)?.[1];
  const section = `.sb-scroll .section[data-folder="${project}"]`;
  const head = `${section} > .sec-head`;
  await run.page.waitForSelector(head, { visible: true });
  let mark = logText().length;
  await drop(run.page, [incoming], await center(run.page, head));
  const copied = path.join(roots.docs, path.basename(incoming));
  const lit = await run.page.waitForSelector(`${section} .row[data-path="${path.basename(incoming)}"][data-dropped]`, { visible: true, timeout: 20_000 }).catch(() => null);
  check(Boolean(lit) && fs.existsSync(copied) && fs.readFileSync(copied).equals(original), "4. file tree: an exact copy in the target folder, highlighted");
  check(fs.existsSync(incoming) && fs.readFileSync(incoming).equals(original), "4. file tree: the original file kept intact");
  check(!logText().slice(mark).includes("open (drop)") && await run.page.evaluate(({ hash, slug, tabs }) =>
    location.hash === hash && history.state?.slug === slug && document.querySelectorAll(".topbar .doc-tab").length === tabs, prior),
    "4. file tree: no desktop open, the same document stays active");

  // The header button is outside the file tree and has no drop handler. The shell handles a trusted drop there.
  const header = await center(run.page, ".sb-head .sb-new");
  await drop(run.page, [dropped], header);
  check(await logged(logFile, opened("drop", dropped)), "4. a Markdown file dropped outside the tree was opened");
  const shown = await run.page.waitForFunction(() => {
    const frame = document.querySelector("iframe.report-frame:not([data-pending])");
    return frame?.contentDocument?.querySelector("[data-doc-ready]") && /拖进来/.test(frame.contentDocument.title + frame.contentDocument.body.textContent);
  }, { timeout: 30_000 }).catch(() => null);
  check(Boolean(shown) && (await hashOf(run.page)).includes("拖进来"), `4. in that window (${await hashOf(run.page)})`);
  check(await run.page.evaluate(() => window.__sameDocument === "kept"), "4. …the workbench not loaded again");
  // On the document (the Markdown page just opened, in its frame): the editor's own drop.
  const frame = await center(run.page, "iframe.report-frame:not([data-pending])");
  const under = frame && await run.page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches("iframe.report-frame") ?? false, frame);
  mark = logText().length;
  if (frame && under) {
    await drop(run.page, [dropped], frame);
    await sleep(2500);
    check(!logText().slice(mark).includes("open (drop)"), "4. dropped on the document: not opened (the document's own drop)");
  } else check(false, `4. the document's frame is there to drop on (${JSON.stringify(frame)}, under the point: ${under})`);
  await drop(run.page, [table], header);
  check(await logged(logFile, opened("drop", table)), "4. a CSV file too");
  // A code file by an extension of H2's (.cc) and one by its whole name (a Gemfile): shown as their text, run by nobody.
  await drop(run.page, [cpp], header);
  check(await logged(logFile, opened("drop", cpp)), "4. a .cc file too (a code file: shown as its text)");
  await drop(run.page, [gemfile], header);
  check(await logged(logFile, opened("drop", gemfile)), "4. a Gemfile too (a code file by its whole name)");
  // A dialog of the page's open (aria-modal): nothing opened.
  await run.page.evaluate(() => {
    const box = Object.assign(document.createElement("div"), { id: "test-modal" });
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    document.body.append(box);
  });
  mark = logText().length;
  await drop(run.page, [dropped], header);
  await sleep(2000);
  check(!logText().slice(mark).includes("open (drop)"), "4. with a dialog open: not opened");
  await run.page.evaluate(() => document.getElementById("test-modal")?.remove());

  // ---- 5: what is not opened -----------------------------------------------------------------------------------------------------
  say("paths that are not files to open");
  const before = await hashOf(run.page);
  mark = logText().length;
  const odd = [missing, folder, unc, device, longPath, program, plain];
  fs.writeFileSync(openFile, `${odd.join("\n")}\n`);
  clickMenu("open-file");
  const reasons = { [missing]: "missing", [folder]: "folder", [unc]: "network", [device]: "device", [longPath]: "device", [program]: "format", [plain]: "format" };
  check(await logged(logFile, (text) => text.slice(mark).includes("open: said:")), "5. said, in one message");
  const since = logText().slice(mark);
  for (const each of odd) check(since.includes(`open (menu): not opened: ${each}: ${reasons[each]}`), `5. ${each}: not opened (${reasons[each]})`);
  check((since.match(/open: said:/g) ?? []).length === 1 && since.includes("dialog showMessageBox not shown (testing)"), "5. one message (a dialog: not shown while testing)");
  check(!/ opened \(/.test(since) && (await hashOf(run.page)) === before, "5. nothing opened, the window as it was");
  // Dropped: a folder and a program.
  mark = logText().length;
  await drop(run.page, [folder, program], header);
  check(await logged(logFile, (text) => text.slice(mark).includes("open: said:")), "5. dropped, a folder and a program: said");
  check(logText().slice(mark).includes(`open (drop): not opened: ${program}: format`), "5. …the program not opened");
  // A second start naming a network path: refused by its text, the first runs on.
  mark = logText().length;
  const far = spawnSync(app.program, [...app.programArgs, unc], { env: { ...env, GALLERY_DESKTOP_TEST_QUIT: "", GALLERY_DESKTOP_TEST_MENU: "" }, encoding: "utf8", windowsHide: true, timeout: 30_000 });
  check(far.status === 0, `5. a second start with ${unc} ended by itself (exit ${far.status})`);
  check(await logged(logFile, (text) => text.slice(mark).includes(`open (second start): not opened: ${unc}: network`)), "5. …the network path not opened, never looked at");
  check(!run.app.exited, "5. the app runs on");

  // ---- 6: through a junction ---------------------------------------------------------------------------------------------------
  say("a file reached through a junction");
  const real = path.join(outside, "联接里的.md");
  fs.writeFileSync(openFile, `${path.join(junction, "联接里的.md")}\n`);
  clickMenu("open-file");
  check(await logged(logFile, opened("menu", real)), "6. opened by its real path");

  // ---- 7 -----------------------------------------------------------------------------------------------------------------------
  visible.push(...visibleWindows([run.app.pid]));
  check(visible.length === 0, `7. no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  check(serverPids() === server, `7. one server the whole time (${server})`);
  await run.browser.disconnect();
  const quitAt = clock();
  fs.writeFileSync(quitFile, "quit");
  for (const until = clock() + 5000; clock() < until && !run.app.exited; await sleep(50));
  check(Boolean(run.app.exited), `7. the app quit ${run.app.exited ? `in ${run.app.exited.at - quitAt} ms` : "NOT within 5 s"}`);
  await sleep(300);
  check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0 || !windows, "7. no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone|open: failed/.test(logText()), "7. the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `open: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "open: all passed");
process.exit(failures.length ? 1 : 0);

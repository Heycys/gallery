#!/usr/bin/env node
// Usage: node desktop/tests/import-paths.mjs [--app dev|packaged] [--keep]
//
// 导入 of a Markdown or HTML file with its pictures in the desktop app (import-pictures, the user's 2026-12-17; docs/desktop.md
// "Importing a file with its pictures"), the app run hidden with roots of the test's own (HOME too):
//   1. the bridge gives a file's path (galleryDesktop.pathForFile): "" for a File the page made itself;
//   2. a Markdown file dropped on the import dialog (CDP Input.dispatchDragEvent: a drop of the system's, its real path) is handed to
//      the server by its path: the pictures beside it and in a folder in it are copied into the documents' assets/, one up a folder
//      (`../`) is not, an empty picture block in its place, and is said as out of the folder (only the file's folder and its
//      subfolders), the file and its pictures untouched;
//   2b. a Markdown file dropped with the pictures it names that its folder does not give (../图库/g.png, a Mac's /Users/… path): those
//      uploaded with it (given) and brought in by their names (import-pictures' review);
//   2c. two Markdown files dropped, one gone before its turn: the other imported, the toast says which was not and why;
//   3. an HTML file chosen by 选择文件 (the dialog's chooser: its real path too) the same, its picture in a folder in its folder;
//   4. a file with no path (one the page made, as a file dragged straight out of an archive has none) is uploaded as a browser's is,
//      and the toast says its picture stayed behind and how to bring it, without 在桌面版里导入 (this is the desktop app);
//   5. never a window on the screen; the app quits at the end and its log has no error.
// Ports 13380-13419 (GALLERY_IMPORT_PATHS_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  appEnvironment, appProcesses, checker, cleanUp, clock, flag, freePort, launch, sleep, testRoots, theApp, visibleWindows, windows,
} from "./launch.mjs";

const app = theApp("import-paths");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-import-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_IMPORT_PATHS_PORTS ?? "") ?? [null, 13380, 13419]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 1);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_QUIT: quitFile } });
const started = new Set();
say(`import-paths: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
const RED = Buffer.concat([PNG, Buffer.from([1])]);
const BLUE = Buffer.concat([PNG, Buffer.from([2])]);
const GREEN = Buffer.concat([PNG, Buffer.from([3])]);
const keptAs = (bytes) => `image-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.png`;
const put = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
};
const sources = path.join(roots.base, "来源");
const notes = put(path.join(sources, "笔记", "周报.md"), "# 周报\n\n![同级](a.png)\n\n![子目录](img/b.png)\n\n![上一级](../外面.png)\n");
put(path.join(sources, "笔记", "a.png"), RED);
put(path.join(sources, "笔记", "img", "b.png"), BLUE);
put(path.join(sources, "外面.png"), GREEN);
// A Typora-like file: a picture up out of its folder, one by a Mac's full path; both dropped with it.
const PURPLE = Buffer.concat([PNG, Buffer.from([4])]);
const GREY = Buffer.concat([PNG, Buffer.from([5])]);
const typora = put(path.join(sources, "项目", "笔记", "文.md"), "# 文\n\n![上一级](../图库/g.png)\n\n![完整路径](/Users/me/Pictures/m.png)\n");
put(path.join(sources, "项目", "图库", "g.png"), PURPLE);
put(path.join(sources, "别处", "m.png"), GREY);
const page = put(path.join(sources, "网页", "页面.html"), `<!doctype html><html><head><title>页面</title></head><body><h1>页面</h1><p>文字</p><img src="pics/c.png" alt="c"></body></html>`);
put(path.join(sources, "网页", "pics", "c.png"), GREEN);
const stamp = (file) => { const stat = fs.statSync(file); return `${stat.size}/${stat.mtimeMs}`; };
const before = [notes, path.join(sources, "笔记", "a.png"), path.join(sources, "笔记", "img", "b.png")].map(stamp);
const exists = (file) => fs.existsSync(file);
const waitUntil = async (test, ms = 30_000) => {
  for (const until = clock() + ms; clock() < until; await sleep(150)) if (await test()) return true;
  return false;
};
const toastText = (page) => page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");

// The import dialog of 我的文档's ＋ menu (its 导入 item, by its label's first words).
async function openDialog(page) {
  await page.waitForSelector(".sec-head[data-folder]", { timeout: 20_000 });
  const head = ".sec-head[data-folder]";
  await page.hover(head);
  await page.click(`${head} .row-act[aria-label="在这个文件夹里新建文档"]`);
  await page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((item) => /^导入/.test(item.querySelector(".mi-label")?.textContent ?? "")).click());
  await page.waitForSelector(".xf-import", { timeout: 5000 });
  await sleep(300);
}
async function dropOn(page, files) {
  const at = await page.evaluate(() => {
    const box = document.querySelector(".xf-drop").getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  });
  const cdp = await page.createCDPSession();
  const data = { items: [], files, dragOperationsMask: 1 };
  await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", ...at, data });
  await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...at, data });
  await cdp.send("Input.dispatchDragEvent", { type: "drop", ...at, data });
  await cdp.detach();
}

let run = null;
const visible = [];
try {
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "start" });
  const { page: workbench } = run;
  visible.push(...visibleWindows([run.app.pid]));

  // ---- 1: the bridge ----------------------------------------------------------------------------------------------------------------
  const bridge = await workbench.evaluate(() => ({ kind: typeof window.galleryDesktop?.pathForFile, made: window.galleryDesktop?.pathForFile?.(new File(["x"], "x.md")) }));
  check(bridge.kind === "function" && bridge.made === "", `1. pathForFile: a function, "" for a File the page made (${JSON.stringify(bridge)})`);

  // ---- 2: a Markdown file dropped -----------------------------------------------------------------------------------------------
  say("a Markdown file dropped on the import dialog");
  await openDialog(workbench);
  await dropOn(workbench, [notes]);
  const made = path.join(roots.docs, "周报.html");
  check(await waitUntil(() => exists(made)), "2. made: 周报.html");
  await waitUntil(() => (fs.existsSync(path.join(roots.docs, "assets")) ? fs.readdirSync(path.join(roots.docs, "assets")).length >= 2 : false), 10_000);
  const assets = fs.existsSync(path.join(roots.docs, "assets")) ? fs.readdirSync(path.join(roots.docs, "assets")).sort() : [];
  check(JSON.stringify(assets) === JSON.stringify([keptAs(RED), keptAs(BLUE)].sort()), `2. the picture beside it and the one in img/ copied into assets/, not ../外面.png (${assets.join(", ")})`);
  const text = exists(made) ? fs.readFileSync(made, "utf8") : "";
  check(text.includes(`assets/${keptAs(RED)}`) && text.includes(`assets/${keptAs(BLUE)}`), "2. the document shows them from assets/");
  check(await waitUntil(async () => /1 张图片在文件夹外面，没有带进来：\.\.\/外面\.png/.test(await toastText(workbench)), 10_000), `2. said: ../外面.png out of the folder (${await toastText(workbench)})`);
  check(/空的图片块/.test(await toastText(workbench)) && /只带文件所在的文件夹和子文件夹里的图片，和一起拖进来的图片/.test(await toastText(workbench)), "2. …an empty picture block left; only the file's folder and its subfolders, and the pictures dropped with it");
  check((text.match(/<figure class="doc-image"><\/figure>/g) ?? []).length === 1, "2. ../外面.png an empty picture block in the document");
  check(JSON.stringify([notes, path.join(sources, "笔记", "a.png"), path.join(sources, "笔记", "img", "b.png")].map(stamp)) === JSON.stringify(before), "2. the file and its pictures untouched");

  // ---- 2b: the pictures dropped with it ------------------------------------------------------------------------------------------
  say("a Markdown file dropped with the pictures its folder does not give");
  await openDialog(workbench);
  await dropOn(workbench, [typora, path.join(sources, "项目", "图库", "g.png"), path.join(sources, "别处", "m.png")]);
  const typoraMade = path.join(roots.docs, "文.html");
  check(await waitUntil(() => exists(typoraMade)), "2b. made: 文.html");
  await sleep(500);
  const typoraText = exists(typoraMade) ? fs.readFileSync(typoraMade, "utf8") : "";
  check(typoraText.includes(`assets/${keptAs(PURPLE)}`) && typoraText.includes(`assets/${keptAs(GREY)}`) && exists(path.join(roots.docs, "assets", keptAs(PURPLE))) && exists(path.join(roots.docs, "assets", keptAs(GREY))), "2b. ../图库/g.png and /Users/…/m.png brought in from those dropped with it");
  check(await waitUntil(async () => /文\.md已成功导入/.test(await toastText(workbench)), 10_000) && !/没有带进来|不支持/.test(await toastText(workbench)), `2b. said: imported, nothing left behind (${await toastText(workbench)})`);

  // ---- 2c: one of two gone before its turn ------------------------------------------------------------------------------------
  say("two Markdown files dropped, one gone before its turn");
  const kept = put(path.join(sources, "两篇", "留.md"), "# 留\n\n字。\n");
  const gone = put(path.join(sources, "两篇", "走.md"), "# 走\n\n字。\n");
  await openDialog(workbench);
  await dropOn(workbench, [kept, gone]);
  fs.rmSync(gone);
  check(await waitUntil(() => exists(path.join(roots.docs, "留.html"))), "2c. made: 留.html");
  check(await waitUntil(async () => /已导入 1 个页面/.test(await toastText(workbench)) && /没有导入：走\.md（没有这个文件）/.test(await toastText(workbench)), 10_000), `2c. said: 1 imported, 走.md not, and why (${await toastText(workbench)})`);
  check(!exists(path.join(roots.docs, "走.html")), "2c. nothing made of it");

  // ---- 3: an HTML file chosen ------------------------------------------------------------------------------------------------------
  say("an HTML file chosen by 选择文件");
  await openDialog(workbench);
  const [chooser] = await Promise.all([workbench.waitForFileChooser({ timeout: 5000 }), workbench.evaluate(() => document.querySelector(".xf-choose").click())]);
  await chooser.accept([page]);
  const web = path.join(roots.docs, "页面.html");
  check(await waitUntil(() => exists(web)), "3. made: 页面.html");
  await sleep(500);
  check(exists(web) && fs.readFileSync(web, "utf8").includes(`assets/${keptAs(GREEN)}`) && exists(path.join(roots.docs, "assets", keptAs(GREEN))), "3. its picture in pics/ beside it brought in");

  // ---- 4: a file with no path ------------------------------------------------------------------------------------------------------
  say("a file with no path (made by the page): uploaded");
  await openDialog(workbench);
  await workbench.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["# 临时\n\n![点](dot.png)\n"], "临时.md", { type: "text/markdown" }));
    document.querySelector(".xf-drop").dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  });
  check(await waitUntil(() => exists(path.join(roots.docs, "临时.html"))), "4. made: 临时.html (uploaded)");
  check(await waitUntil(async () => /没有带进来：dot\.png/.test(await toastText(workbench)), 10_000), `4. said: dot.png stayed behind (${await toastText(workbench)})`);
  const said = await toastText(workbench);
  check(/拖入整个文件夹/.test(said) && /添加到侧栏/.test(said) && !/桌面版/.test(said), "4. …how to bring it, not 在桌面版里导入");

  // ---- 5 ---------------------------------------------------------------------------------------------------------------------------
  visible.push(...visibleWindows([run.app.pid]));
  check(visible.length === 0, `5. no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  await run.browser.disconnect();
  const quitAt = clock();
  fs.writeFileSync(quitFile, "quit");
  for (const until = clock() + 5000; clock() < until && !run.app.exited; await sleep(50));
  check(Boolean(run.app.exited), `5. the app quit ${run.app.exited ? `in ${run.app.exited.at - quitAt} ms` : "NOT within 5 s"}`);
  await sleep(300);
  check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0 || !windows, "5. no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone/.test(logText()), "5. the app's log has no error");
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `import-paths: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "import-paths: all passed");
process.exit(failures.length ? 1 : 0);

#!/usr/bin/env node
// Usage: node desktop/tests/drag-out.mjs [--app dev|packaged] [--keep]
//
// Rows of the sidebar dragged out of the window to other programs (0.5.2; docs/desktop.md "Dragging files out"), the app run hidden
// with roots of the test's own (HOME too), GALLERY_DESKTOP_TEST set, so the shell checks and logs but never starts the system's drag:
//   1. the bridge: apiVersion 6, prepareFileDrag and startFileDrag functions; a frame in the page has no bridge to ask with;
//   2. a document and a folder of 我的文档 prepared: an id and their real paths; a start with no button held refused (`button`),
//      after a press of the left button (CDP) the start logs that the system's drag was not started, with the checked paths;
//      once released, refused again; a second start of the same id refused (`stale`);
//   3. refused: a file out of every added folder (`outside`), a secret's name (`secret`), a hidden folder's file (`hidden`), one gone
//      (`missing`), 501 items (`many`); the refusals' log lines carry no path;
//   4. a row of the sidebar dragged out of the window by the pointer (CDP): the workbench prepares its path and hands it to the shell
//      once the pointer is out with the button held (the log's testing line with the document's real path); let go out there,
//      nothing moved, nothing said;
//   5. never a window on the screen; the app quits at the end and its log has no error.
// Ports 13460-13499 (GALLERY_DRAG_OUT_PORTS=<from>-<to>: others, the first half the server's, the second the debugging port's).
import fs from "node:fs";
import path from "node:path";
import {
  appEnvironment, appProcesses, checker, cleanUp, clock, flag, freePort, launch, sleep, testRoots, theApp, visibleWindows, windows,
} from "./launch.mjs";

const app = theApp("drag-out");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-drag-out-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_DRAG_OUT_PORTS ?? "") ?? [null, 13460, 13499]).slice(1).map(Number);
const portsHalf = portsFrom + Math.floor((portsTo - portsFrom + 1) / 2);
const port = await freePort(portsFrom, portsHalf - 1);
const debugPort = await freePort(portsHalf, portsTo);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_QUIT: quitFile } });
const started = new Set();
say(`drag-out: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}`);

const put = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
};
const plan = put(path.join(roots.docs, "计划 草稿.md"), "# 计划 草稿\n\n字。\n");
const listing = () => fs.readdirSync(roots.docs).sort().join(", ");
const folder = path.join(roots.docs, "资料");
put(path.join(folder, "表.csv"), "a,b\n1,2\n");
const secret = put(path.join(roots.docs, ".env"), "KEY=1\n");
const hidden = put(path.join(roots.docs, ".obsidian", "app.json"), "{}\n");
const outside = put(path.join(roots.base, "外面.md"), "# 外面\n");
const waitUntil = async (test, ms = 30_000) => {
  for (const until = clock() + ms; clock() < until; await sleep(150)) if (await test()) return true;
  return false;
};
const registered = () => {
  try {
    const folders = JSON.parse(fs.readFileSync(path.join(roots.data, "folders.json"), "utf8").replace(/^\uFEFF/, "")).folders ?? [];
    return folders.some((one) => path.relative(fs.realpathSync(one.root), roots.docs) === "");
  } catch {
    return false;
  }
};
const testingLines = () => logText().split("\n").filter((line) => line.includes("drag-out: testing, the system's drag not started"));

let run = null;
const visible = [];
try {
  run = await launch({ app, env, debugPort, origin, logFile, started, label: "start" });
  const { page: workbench } = run;
  visible.push(...visibleWindows([run.app.pid]));
  check(await waitUntil(registered), "我的文档 registered in the data folder's folders.json");

  // ---- 1: the bridge ----------------------------------------------------------------------------------------------------------------
  const bridge = await workbench.evaluate(async () => {
    const frame = document.createElement("iframe");
    frame.srcdoc = "<p>x</p>";
    document.body.appendChild(frame);
    await new Promise((resolve) => (frame.contentDocument?.readyState === "complete" ? resolve() : frame.addEventListener("load", resolve, { once: true })));
    const inFrame = typeof frame.contentWindow.galleryDesktop;
    frame.remove();
    const api = window.galleryDesktop;
    return { version: api?.apiVersion, prepare: typeof api?.prepareFileDrag, start: typeof api?.startFileDrag, inFrame };
  });
  check(bridge.version === 6 && bridge.prepare === "function" && bridge.start === "function", `1. apiVersion 6 with prepareFileDrag and startFileDrag (${JSON.stringify(bridge)})`);
  check(bridge.inFrame === "undefined", `1. a frame in the page has no bridge to ask with (${bridge.inFrame})`);

  // ---- 2: prepared, started ------------------------------------------------------------------------------------------------------
  say("a document and a folder prepared, then started");
  const prepare = (paths) => workbench.evaluate((paths) => window.galleryDesktop.prepareFileDrag(paths), paths);
  const start = (id) => workbench.evaluate((id) => window.galleryDesktop.startFileDrag(id), id);
  const given = [plan.replace(/\\/g, "/"), folder];
  const ready = await prepare(given);
  check(typeof ready?.id === "string" && ready.id.length >= 16 && JSON.stringify(ready.paths) === JSON.stringify([plan, folder]), `2. prepared: an id and the real paths (${JSON.stringify(ready)})`);
  const unheld = await start(ready?.id);
  check(unheld?.refused === "button", `2. started with no button held: refused (${JSON.stringify(unheld)})`);
  const cdp = await workbench.createCDPSession();
  const spot = await workbench.evaluate(() => ({ x: Math.round(innerWidth * 0.75), y: Math.round(innerHeight - 8) }));
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...spot, button: "none", buttons: 0 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...spot, button: "left", buttons: 1, clickCount: 1 });
  await sleep(150);
  const held = await start(ready?.id);
  check(held?.refused === "testing", `2. started with the left button held: the shell's testing answer (${JSON.stringify(held)})`);
  check(await waitUntil(() => testingLines().some((line) => line.includes(`2 item(s): ${plan} | ${folder}`)), 5000), `2. …and its log line names the checked paths (${testingLines().at(-1) ?? "none"})`);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...spot, button: "left", buttons: 0, clickCount: 1 });
  await sleep(150);
  const again = await prepare([plan]);
  const released = await start(again?.id);
  check(released?.refused === "button", `2. after the release: refused again (${JSON.stringify(released)})`);
  const spent = await start(ready?.id);
  check(spent?.refused === "stale", `2. the first id once more: refused (${JSON.stringify(spent)})`);

  // ---- 3: refused ------------------------------------------------------------------------------------------------------------------
  say("paths the shell does not let out");
  const before = logText().length;
  const out = await prepare([outside]);
  check(out?.refused === "outside" && out.name === "外面.md" && !("id" in out), `3. a file out of every added folder: refused (${JSON.stringify(out)})`);
  const key = await prepare([secret]);
  check(key?.refused === "secret", `3. .env: refused as a secret (${JSON.stringify(key)})`);
  const dot = await prepare([hidden]);
  check(dot?.refused === "hidden", `3. .obsidian/app.json: refused as hidden (${JSON.stringify(dot)})`);
  const gone = await prepare([path.join(roots.docs, "没有.md")]);
  check(gone?.refused === "missing", `3. a file that is not there: refused (${JSON.stringify(gone)})`);
  const many = await prepare(Array.from({ length: 501 }, () => plan));
  check(many?.refused === "many", `3. 501 items: refused (${JSON.stringify(many)})`);
  const mixed = await prepare([plan, outside]);
  check(mixed?.refused === "outside" && !("id" in mixed), `3. one refused refuses them all (${JSON.stringify(mixed)})`);
  await sleep(300);
  const refusals = logText().slice(before).split("\n").filter((line) => line.includes("drag-out: refused"));
  check(refusals.length >= 5 && refusals.every((line) => !line.includes(roots.base) && !line.includes("外面") && !line.includes(".env")), `3. the refusals logged with no path (${refusals.length} line(s))`);

  // ---- 4: a row dragged out by the pointer ------------------------------------------------------------------------------------------
  say("a row of the sidebar dragged out of the window");
  const row = `.section[data-folder] .row[data-scope="folder"][data-path="计划 草稿.md"]`;
  check(await waitUntil(async () => Boolean(await workbench.$(row)), 20_000), "4. 计划 草稿.md listed in the sidebar");
  const from = await workbench.evaluate((row) => {
    const box = document.querySelector(row)?.getBoundingClientRect();
    return box ? { x: Math.round(box.left + 40), y: Math.round(box.top + box.height / 2) } : null;
  }, row);
  const lines = testingLines().length;
  const listed = listing();
  if (from) {
    await workbench.mouse.move(from.x, from.y);
    await workbench.mouse.down();
    await workbench.mouse.move(from.x + 12, from.y + 2, { steps: 4 });
    await sleep(200);
    await workbench.mouse.move(-40, from.y, { steps: 6 });
    check(await waitUntil(() => testingLines().length > lines, 8000), "4. out of the window with the button held: handed to the shell");
    check(testingLines().at(-1)?.endsWith(`1 item(s): ${plan}`) ?? false, `4. …the document's real path (${testingLines().at(-1) ?? "none"})`);
    const faded = await workbench.evaluate(() => ({ dragging: document.body.classList.contains("dragging"), leaving: document.querySelector(".drag-ghost")?.hasAttribute("data-leaving") ?? null }));
    check(faded.dragging && faded.leaving === true, `4. the shell did not start it (testing): the ghost back, faded (${JSON.stringify(faded)})`);
    await workbench.mouse.move(-60, from.y + 10);
    await workbench.mouse.up();
    await sleep(400);
    const after = await workbench.evaluate(() => ({ dragging: document.body.classList.contains("dragging"), ghost: Boolean(document.querySelector(".drag-ghost")), toast: document.querySelector(".toast.show")?.textContent ?? "" }));
    check(!after.dragging && !after.ghost && after.toast === "", `4. let go outside: the drag over, nothing said (${JSON.stringify(after)})`);
    check(fs.existsSync(plan) && listing() === listed && fs.readdirSync(folder).join("|") === "表.csv", `4. nothing moved (${listing()})`);
  }

  // ---- 5 ---------------------------------------------------------------------------------------------------------------------------
  await cdp.detach().catch(() => {});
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
say(failures.length ? `drag-out: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "drag-out: all passed");
process.exit(failures.length ? 1 : 0);

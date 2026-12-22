import fs from "node:fs/promises";
import path from "node:path";

// Rows of the sidebar dragged out of the window (0.5.2, the user's 2026-12-21: 类似vscode或zed，文件是可以按住移动到别的资源管理器或别的
// 软件，例如聊天软件进行发送的; docs/workbench.md "Dragging rows out of the window", docs/desktop.md "Dragging files out";
// src/workbench/app/features/sidebar/dragOut.ts, useTreeDnd.ts). The folder studio, with files of its own at its root: 甲.md … 戊.md
// and a folder 收件 holding one. The desktop app's shell is a stand-in (`window.galleryDesktop` with prepareFileDrag, startFileDrag
// and pathForFile, recording what it is given; its start answered when the scenario says); the system's drag back into the window
// is the browser's own (CDP Input.dispatchDragEvent with the files' paths, as tree-file-drop.mjs drags them in).
// - treeDragOutDesktopStub: a document pressed and moved past 5 px: prepare given its full path; out over the window's left edge with
//   the button held: start asked once, the ghost gone (the system draws the drag), its row faded, nothing moved; let go and the
//   shell's { ended: true }: the drag over 2 s later (body.dragging gone, the document's frame takes the pointer again). Two
//   documents and a folder chosen: prepare given the three paths; a document of 收藏: its path. A column's head out of the window:
//   prepare never asked, the ghost faded at the window's edge, let go out there nothing said. The shell refusing (a secret's name):
//   the ghost fades out there, start never asked; let go: said which and why, and how to send it anyway (a picture of it with
//   GALLERY_TEST_SHOTS).
// - treeDragOutReturn: the shell's start not answered yet. The same file dragged back in over 收件's row: that row in the sidebar
//   drag's blue (the drag goes on), let go: the document moved into it (as a drag with the pointer moves it), no copy (no " 2"),
//   nothing opened; again into the middle of the document shown: a page block put in there. Other files dragged in (two): copied
//   by the tree's drop as ever, the drag handed out over, its file where it was. The shell's { ended: true } first and the drop
//   after it (Windows' two channels): still known for its own, moved, no copy. A pointercancel once handed out: the drag goes on.
//   Fallback: the shell answers { started: true } and the page still gets moves with the button held: the drag goes on in the
//   window (the ghost back, the drop blue), out again it fades and the shell is not asked again, let go out there nothing moves.
// - treeDragOutLateEnd: the fallback, and then the shell's { ended: true } (the system's drag came after all, let go out there): a
//   move with no button ends the drag, and a click in the document afterwards puts no page block in (2026-12-21 review).
// - treeDragOutWeb: no galleryDesktop. Out of the window the ghost fades (data-leaving) at the window's edge, no drop place; let
//   go out there: nothing moved, the hint said once (网页版不能把文件直接拖到别的程序…); again: not said again. Pictures (light and
//   dark) of the faded ghost when GALLERY_TEST_SHOTS=<folder>.

const say = (value) => JSON.stringify(value);
const exists = (file) => fs.stat(file).then(() => true, () => false);
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
};
const NAMES = ["甲", "乙", "丙", "丁", "戊"];
const section = (t) => `.section[data-folder="${t.project}"]`;
const rowOf = (t, relative) => `${section(t)} .row[data-scope="folder"][data-path="${relative}"]`;

// The studio's own files of these scenarios: 甲.md … 戊.md at its root, 收件/ holding 说明.md.
async function setUp(t) {
  for (const name of NAMES) await write(path.join(t.studio, `${name}.md`), `# ${name}\n\n${name}的一段字。\n`);
  await write(path.join(t.studio, "收件", "说明.md"), "# 说明\n");
}

// The desktop app's shell as a stand-in (before the workbench loads): what it was given in window.__dragOut; its start answers
// window.__startAnswer, or ("hold") once window.__answerStart(answer) is called; its prepare answers window.__refuse when that is
// set; pathForFile gives a dropped file's path by its name among the paths prepared ("" for others).
async function fakeShell(t) {
  await t.page.evaluateOnNewDocument(() => {
    if (window !== window.top) return;
    const kept = { prepared: [], started: [], pending: [] };
    window.__dragOut = kept;
    window.__startAnswer = "hold";
    window.__answerStart = (answer) => { for (const resolve of kept.pending.splice(0)) resolve(answer); };
    window.galleryDesktop = {
      apiVersion: 4, platform: "win32",
      prepareFileDrag: async (paths) => {
        kept.prepared.push(paths.slice());
        return window.__refuse ?? { id: `stub-${kept.prepared.length}`, paths: paths.slice() };
      },
      startFileDrag: (id) => {
        kept.started.push(id);
        return window.__startAnswer === "hold" ? new Promise((resolve) => kept.pending.push(resolve)) : Promise.resolve(window.__startAnswer);
      },
      pathForFile: (file) => kept.prepared.flat().find((each) => each.split(/[\\/]/).pop() === file.name) ?? "",
    };
  });
}
const shell = (t) => t.page.evaluate(() => ({ prepared: window.__dragOut.prepared.slice(), started: window.__dragOut.started.slice() }));

async function open(t, { openHome }) {
  await t.page.setViewport({ width: 1600, height: 900 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  await t.page.waitForSelector(rowOf(t, "甲.md"), { timeout: 20000 });
  await t.sleep(300);
}

// Where element `selector` is: a point a little in from its left, halfway down.
const pointOf = (t, selector) => t.page.evaluate((selector) => {
  const node = document.querySelector(selector);
  if (!node) return null;
  node.scrollIntoView({ block: "nearest" });
  const r = node.getBoundingClientRect();
  return { x: Math.round(r.left + Math.min(50, r.width / 2)), y: Math.round(r.top + r.height / 2) };
}, selector);

// What the drag shows now.
const look = (t) => t.page.evaluate(() => {
  const ghost = document.querySelector(".drag-ghost");
  return {
    dragging: document.body.classList.contains("dragging"),
    ghost: ghost ? (ghost.hidden ? "hidden" : ghost.hasAttribute("data-leaving") ? "leaving" : "shown") : null,
    opacity: ghost ? Number(getComputedStyle(ghost).opacity) : null,
    inWindow: ghost ? (() => { const r = ghost.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; })() : null,
    faded: [...document.querySelectorAll(".row.drag-src")].map((node) => node.dataset.path ?? node.className),
    blue: [...document.querySelectorAll(".sb-scroll .drop-inside")].map((node) => node.dataset.path ?? (node.classList.contains("sec-head") ? "head" : node.className)),
    line: Boolean(document.querySelector(".drop-line.show")),
    frame: getComputedStyle(document.querySelector("iframe.report-frame:not([data-pending])") ?? document.body).pointerEvents,
  };
});
const toasts = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].map((node) => node.textContent.replace(/\s+/g, " ").trim()).join(" | "));
const shownPage = (t) => t.page.evaluate(() => document.querySelector(".report-view iframe.report-frame:not([data-pending])")?.getAttribute("src") ?? null);

// Row `selector` pressed, moved past 5 px (the drag started), then to `to` ({ x, y }; x below 0 is out of the window's left edge),
// the button still held.
async function pressAndMove(t, selector, to) {
  const from = await pointOf(t, selector);
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  await t.page.mouse.move(from.x + 10, from.y + 2, { steps: 4 });
  await t.sleep(150);
  if (to) await t.page.mouse.move(to.x, to.y, { steps: 8 });
  await t.sleep(250);
  return from;
}

// A drag of the system's (CDP: the browser's own) of `files` over `points` (entered at the first), held, then let go at the last.
async function systemDrag(t, files, points, { drop = true, hold = 150 } = {}) {
  const cdp = await t.page.createCDPSession();
  try {
    const data = { items: [], files, dragOperationsMask: 1 };
    await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", ...points[0], data });
    for (const at of points) {
      await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...at, data });
      await t.sleep(60);
    }
    await t.sleep(hold);
    const seen = await look(t);
    await cdp.send("Input.dispatchDragEvent", { type: drop ? "drop" : "dragCancel", ...points.at(-1), data });
    return seen;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

// A path as the shell compares them (Windows: no case, one separator).
const sameFile = async (a, b) => {
  const real = async (file) => (await fs.realpath(file).catch(() => file)).replace(/\//g, "\\").toLowerCase();
  return Boolean(a && b) && (await real(a)) === (await real(b));
};

const SHOTS = process.env.GALLERY_TEST_SHOTS ?? "";
async function snap(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

// 选择多个 from the first row's menu, then a click on each of the others.
async function chooseRows(t, selectors) {
  const at = (selector) => t.page.evaluate((selector) => {
    const node = document.querySelector(`${selector} .row-title`) ?? document.querySelector(selector);
    node.scrollIntoView({ block: "nearest" });
    const r = node.getBoundingClientRect();
    return { x: r.left + Math.min(12, r.width / 2), y: r.top + r.height / 2 };
  }, selector);
  const first = await at(selectors[0]);
  await t.page.mouse.click(first.x, first.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "选择多个")?.click());
  await t.sleep(250);
  for (const selector of selectors.slice(1)) {
    const box = await at(selector);
    await t.page.mouse.click(box.x, box.y);
    await t.sleep(250);
  }
  await t.page.mouse.move(1200, 700);
  await t.sleep(150);
}

export async function treeDragOutDesktopStub(t, helpers) {
  const { waitFor } = helpers;
  await fakeShell(t);
  await setUp(t);
  await open(t, helpers);
  const before = await shownPage(t);
  const first = path.join(t.studio, "甲.md");

  // Pressed and moved past 5 px: prepare given its full path.
  const from = await pressAndMove(t, rowOf(t, "甲.md"));
  let given = await shell(t);
  t.check(given.prepared.length === 1 && given.prepared[0].length === 1 && await sameFile(given.prepared[0][0], first), "moved past 5 px: prepare given the document's full path", say(given));
  t.check(given.started.length === 0, "…start not asked while in the window", say(given));

  // Out over the window's left edge with the button held: start once, the ghost gone, its row faded, nothing moved.
  await t.page.mouse.move(-40, from.y, { steps: 6 });
  await t.sleep(300);
  given = await shell(t);
  t.check(say(given.started) === say(["stub-1"]), "out of the window with the button held: start asked once, with prepare's id", say(given));
  const out = await look(t);
  t.check(out.dragging && out.ghost === "hidden" && say(out.faded) === say(["甲.md"]), "…the ghost gone, its row faded", say(out));
  t.check(!out.line && !out.blue.length, "…no drop place shown", say(out));
  // Let go (a pointerup the system's drag would not let the page have) and the shell's answer: over 2 s later.
  await t.page.mouse.up();
  await t.sleep(200);
  t.check((await look(t)).dragging, "a pointerup once handed out does not end it");
  await t.page.evaluate(() => window.__answerStart({ ended: true }));
  t.check(await waitFor(t, async () => !(await look(t)).dragging, 4000), "the shell's { ended: true }: the drag over within the 2 s it waits");
  const after = await look(t);
  t.check(after.ghost === null && !after.faded.length && after.frame !== "none", "…the ghost and the faded row gone, the document's frame takes the pointer again", say(after));
  t.check(await exists(first) && !(await exists(path.join(t.studio, "收件", "甲.md"))), "nothing moved");
  t.check((await shownPage(t)) === before, "nothing opened", say({ before, now: await shownPage(t) }));

  // Two documents and a folder chosen, one of them dragged: prepare given the three.
  await chooseRows(t, [rowOf(t, "乙.md"), rowOf(t, "丙.md"), rowOf(t, "收件")]);
  await pressAndMove(t, rowOf(t, "丙.md"));
  given = await shell(t);
  const three = given.prepared.at(-1) ?? [];
  const wanted = ["乙.md", "丙.md", "收件"].map((name) => path.join(t.studio, name));
  const matched = three.length === 3 && (await Promise.all(wanted.map(async (file) => (await Promise.all(three.map((each) => sameFile(each, file)))).some(Boolean)))).every(Boolean);
  t.check(given.prepared.length === 2 && matched, "two documents and a folder chosen: prepare given the three paths", say(given));
  await t.page.keyboard.press("Escape");
  await t.page.mouse.up();
  await t.sleep(300);
  await t.page.keyboard.press("Escape");
  await t.sleep(200);

  // A document of 收藏: its path.
  const entry = await t.page.$eval(rowOf(t, "丁.md"), (row) => row.dataset.id);
  await t.page.evaluate(async (entry) => (await import("/src/workbench/app/workspace/commands.ts")).toggleFavorite(entry), entry);
  const fav = `.section[data-section="fav"] .row.fav-file[data-id="${entry}"]`;
  t.check(await waitFor(t, () => t.page.evaluate((fav) => Boolean(document.querySelector(fav)), fav), 8000), "丁.md in 收藏");
  await pressAndMove(t, fav);
  given = await shell(t);
  t.check(given.prepared.length === 3 && given.prepared[2].length === 1 && await sameFile(given.prepared[2][0], path.join(t.studio, "丁.md")), "a document of 收藏 dragged: prepare given its path", say(given));
  await t.page.keyboard.press("Escape");
  await t.page.mouse.up();
  await t.sleep(300);

  // A column's head out of the window: prepare never asked, the ghost faded at the edge; let go out there: nothing said.
  const head = await t.page.$(".sec-head[data-column]") ? ".sec-head[data-column]" : null;
  if (head) {
    const at = await pressAndMove(t, head, { x: -40, y: 300 });
    const faded = await look(t);
    t.check((await shell(t)).prepared.length === 3, "a column's head: prepare never asked", say(await shell(t)));
    t.check(faded.ghost === "leaving" && faded.opacity < 0.6 && faded.inWindow, "…its ghost faded, kept in the window at its edge", say(faded));
    await t.page.mouse.up();
    await t.sleep(400);
    t.check(!(await look(t)).dragging && (await toasts(t)) === "", "let go out there: over, nothing said", await toasts(t));
    void at;
  } else t.check(false, "a column's head to drag");

  // The shell refuses (a secret's name): out of the window the ghost fades, start never asked; let go out there: said why, and how.
  await t.page.evaluate(() => { window.__refuse = { refused: "secret", name: ".env" }; });
  const starts = (await shell(t)).started.length;
  const refusedFrom = await pressAndMove(t, rowOf(t, "戊.md"));
  await t.page.mouse.move(-40, refusedFrom.y, { steps: 6 });
  await t.sleep(300);
  const refused = await look(t);
  t.check(refused.ghost === "leaving" && (await shell(t)).started.length === starts, "refused by the shell: the ghost faded, start never asked", say(refused));
  await t.page.mouse.up();
  t.check(await waitFor(t, async () => /没能拖出去：「\.env」可能存着密钥/.test(await toasts(t)), 3000), "let go out there: said which and why", await toasts(t));
  t.check(/在文件夹中显示/.test(await toasts(t)), "…and how to send it anyway", await toasts(t));
  await snap(t, "tree-drag-out-refused");
  t.check(await exists(path.join(t.studio, "戊.md")), "nothing moved");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function treeDragOutReturn(t, helpers) {
  const { waitFor } = helpers;
  await fakeShell(t);
  await setUp(t);
  const outsideFiles = [await write(path.join(t.root, "explorer-drag-out", "外来一.md"), "# 外来一\n"), await write(path.join(t.root, "explorer-drag-out", "外来二.md"), "# 外来二\n")];
  await open(t, helpers);
  const before = await shownPage(t);
  const inbox = await pointOf(t, rowOf(t, "收件"));

  // Handed out, the shell not answering yet; the same file dragged back in over 收件's row: that row in blue; let go: moved.
  let from = await pressAndMove(t, rowOf(t, "甲.md"), { x: -40, y: 300 });
  t.check((await shell(t)).started.length === 1 && (await look(t)).ghost === "hidden", "handed out (start asked, the ghost gone)", say(await look(t)));
  const over = await systemDrag(t, [path.join(t.studio, "甲.md")], [{ x: inbox.x + 40, y: inbox.y - 60 }, inbox]);
  t.check(say(over.blue) === say(["收件"]) && over.dragging, "dragged back over 收件's row: that row in the sidebar drag's blue, the drag on", say(over));
  t.check(await waitFor(t, () => exists(path.join(t.studio, "收件", "甲.md")), 8000), "let go: moved into 收件 (the drag with the pointer's result)");
  await t.sleep(600);
  t.check(!(await exists(path.join(t.studio, "甲.md"))) && !(await exists(path.join(t.studio, "收件", "甲 2.md"))) && !(await exists(path.join(t.studio, "甲 2.md"))), "…no copy, none left behind");
  t.check((await shownPage(t)) === before, "…nothing opened", say({ before, now: await shownPage(t) }));
  t.check(!(await look(t)).dragging, "…the drag over");
  await t.page.mouse.up();
  await t.page.evaluate(() => window.__answerStart({ ended: true }));
  await t.sleep(300);
  void from;

  // Again into the middle of the document shown: a page block put in.
  const frame = t.page.frames().find((one) => one.url().includes("/generated/") && !one.isDetached() && one.parentFrame() === t.page.mainFrame());
  const spot = frame ? await t.page.evaluate(async () => {
    const node = document.querySelector("iframe.report-frame:not([data-pending])");
    const box = node.getBoundingClientRect();
    const doc = node.contentDocument;
    const paragraph = [...(doc?.querySelectorAll("main p") ?? [])].find((one) => one.textContent.trim() && one.getClientRects().length);
    if (!paragraph) return null;
    const r = paragraph.getBoundingClientRect();
    return { x: Math.round(box.left + node.clientLeft + r.left + Math.min(60, r.width / 2)), y: Math.round(box.top + node.clientTop + r.top + r.height * 0.75) };
  }) : null;
  if (spot) {
    const marks = () => frame.evaluate(() => document.querySelectorAll("main a.doc-link-mention").length);
    const had = await marks();
    from = await pressAndMove(t, rowOf(t, "乙.md"), { x: -40, y: 300 });
    t.check((await shell(t)).started.length === 2, "乙.md handed out");
    await systemDrag(t, [path.join(t.studio, "乙.md")], [{ x: spot.x, y: spot.y - 40 }, spot], { hold: 400 });
    t.check(await waitFor(t, async () => (await marks()) === had + 1, 8000), "dragged back into the middle of the document: a page block put in");
    t.check(await exists(path.join(t.studio, "乙.md")), "…the file where it was");
    await t.page.mouse.up();
    await t.page.evaluate(() => window.__answerStart({ ended: true }));
    await t.sleep(300);
  } else t.check(false, "a paragraph of the document shown to drop on");

  // Other files dragged in: the tree's drop copies them, the drag handed out over, its file where it was.
  await pressAndMove(t, rowOf(t, "丙.md"), { x: -40, y: 300 });
  t.check((await shell(t)).started.length === 3, "丙.md handed out");
  const theirs = await systemDrag(t, outsideFiles, [inbox]);
  t.check(say(theirs.blue) === say(["收件"]), "two other files over 收件: the tree's drop blue", say(theirs));
  t.check(await waitFor(t, async () => (await exists(path.join(t.studio, "收件", "外来一.md"))) && (await exists(path.join(t.studio, "收件", "外来二.md"))), 8000), "let go: copied by the tree's drop");
  t.check(await exists(path.join(t.studio, "丙.md")) && await exists(outsideFiles[0]), "…丙.md where it was, theirs too (copied)");
  t.check(await waitFor(t, async () => !(await look(t)).dragging, 3000), "…the drag handed out over");
  await t.page.mouse.up();
  await t.page.evaluate(() => window.__answerStart({ ended: true }));
  await t.sleep(300);

  // The shell's { ended: true } first, the drop after it: still its own, moved, no copy.
  await pressAndMove(t, rowOf(t, "丙.md"), { x: -40, y: 300 });
  await t.page.evaluate(() => window.__answerStart({ ended: true }));
  await t.sleep(100);
  await systemDrag(t, [path.join(t.studio, "丙.md")], [inbox], { hold: 60 });
  t.check(await waitFor(t, () => exists(path.join(t.studio, "收件", "丙.md")), 8000), "{ ended: true } before the drop: still known, moved into 收件");
  await t.sleep(600);
  t.check(!(await exists(path.join(t.studio, "丙.md"))) && !(await exists(path.join(t.studio, "收件", "丙 2.md"))), "…no copy");
  await t.page.mouse.up();
  await t.sleep(300);

  // A pointercancel once handed out: the drag goes on.
  await pressAndMove(t, rowOf(t, "丁.md"), { x: -40, y: 300 });
  await t.page.evaluate(() => window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, bubbles: true })));
  await t.sleep(200);
  const cancelled = await look(t);
  t.check(cancelled.dragging && cancelled.ghost === "hidden", "a pointercancel once handed out: the drag on", say(cancelled));
  await t.page.mouse.up();
  await t.page.evaluate(() => window.__answerStart({ ended: true }));
  t.check(await waitFor(t, async () => !(await look(t)).dragging, 4000), "…over once the shell answered (2 s later)");

  // Fallback: { started: true }, then moves with the button held: the drag goes on in the window; out again faded, not asked again.
  await t.page.evaluate(() => { window.__startAnswer = { started: true }; });
  const asked = (await shell(t)).started.length;
  await pressAndMove(t, rowOf(t, "戊.md"), { x: -40, y: 300 });
  t.check((await shell(t)).started.length === asked + 1, "戊.md handed out ({ started: true })");
  await t.sleep(400);
  await t.page.mouse.move(inbox.x, inbox.y, { steps: 8 });
  await t.sleep(300);
  const back = await look(t);
  t.check(back.dragging && back.ghost === "shown" && say(back.blue) === say(["收件"]), "moves with the button held after it: the drag on in the window, the ghost back, the drop blue", say(back));
  await t.page.mouse.move(-40, 300, { steps: 6 });
  await t.sleep(300);
  const again = await look(t);
  t.check(again.ghost === "leaving" && !again.blue.length && (await shell(t)).started.length === asked + 1, "out again: faded, the shell not asked again", say({ again, shell: await shell(t) }));
  await t.page.mouse.up();
  await t.sleep(500);
  t.check(!(await look(t)).dragging && await exists(path.join(t.studio, "戊.md")) && !(await exists(path.join(t.studio, "收件", "戊.md"))), "let go out there: over, nothing moved");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function treeDragOutWeb(t, helpers) {
  const { waitFor } = helpers;
  await setUp(t);
  await open(t, helpers);
  t.check(await t.page.evaluate(() => typeof window.galleryDesktop) === "undefined", "a browser's window (no galleryDesktop)");
  const listing = async () => (await fs.readdir(t.studio)).sort().join(", ");
  const was = await listing();

  // Out of the window: the ghost faded at the edge, no drop place.
  const from = await pressAndMove(t, rowOf(t, "甲.md"));
  await t.page.mouse.move(-40, from.y, { steps: 6 });
  await t.sleep(300);
  const out = await look(t);
  t.check(out.dragging && out.ghost === "leaving" && out.opacity < 0.6 && out.inWindow, "out of the window: the ghost faded, kept at the window's edge", say(out));
  t.check(say(out.faded) === say(["甲.md"]) && !out.line && !out.blue.length, "…its row faded, no drop place", say(out));
  await snap(t, "tree-drag-out-web-leaving");
  // Back in: as before.
  const inbox = await pointOf(t, rowOf(t, "收件"));
  await t.page.mouse.move(inbox.x, inbox.y, { steps: 6 });
  await t.sleep(250);
  const back = await look(t);
  t.check(back.ghost === "shown" && say(back.blue) === say(["收件"]), "back in: the ghost as before, the drop blue", say(back));
  await t.page.mouse.move(-40, from.y, { steps: 6 });
  await t.sleep(250);
  await t.page.mouse.up();
  await t.sleep(400);
  t.check(!(await look(t)).dragging && (await listing()) === was, "let go out there: over, nothing moved", await listing());
  t.check(await waitFor(t, async () => /网页版不能把文件直接拖到别的程序/.test(await toasts(t)), 3000), "…the hint said", await toasts(t));
  t.check(/在文件夹中显示/.test(await toasts(t)) && /桌面版可以直接拖出去/.test(await toasts(t)), "…how: 在文件夹中显示, or the desktop app", await toasts(t));
  await snap(t, "tree-drag-out-web-hint");
  await waitFor(t, async () => (await toasts(t)) === "", 12000);

  // Again: not said again.
  const second = await pressAndMove(t, rowOf(t, "乙.md"));
  await t.page.mouse.move(-40, second.y, { steps: 6 });
  await t.sleep(250);
  await t.page.mouse.up();
  await t.sleep(1000);
  t.check(!/网页版不能把文件直接拖到别的程序/.test(await toasts(t)) && (await listing()) === was, "again: not said again, nothing moved", await toasts(t));
  t.check(t.takeErrors().length === 0, "no page error");
}

// The fallback taken, and then the system's drag after all (a move with the button held reached the page late, the main process slow to
// start it): the shell's { ended: true } says the person let go out there, which the page never saw. The drag must end there and
// then, or at the first move with no button: a click afterwards (in the document, on a row) must change nothing (2026-12-21 review:
// the page went on dragging with no button held, and a click in the document put a page block in).
export async function treeDragOutLateEnd(t, helpers) {
  const { waitFor } = helpers;
  await fakeShell(t);
  await setUp(t);
  await open(t, helpers);
  const frame = t.page.frames().find((one) => one.url().includes("/generated/") && !one.isDetached() && one.parentFrame() === t.page.mainFrame());
  const spot = await t.page.evaluate(() => {
    const node = document.querySelector("iframe.report-frame:not([data-pending])");
    const doc = node?.contentDocument;
    const paragraph = [...(doc?.querySelectorAll("main p") ?? [])].find((one) => one.textContent.trim() && one.getClientRects().length);
    if (!paragraph) return null;
    const box = node.getBoundingClientRect();
    const r = paragraph.getBoundingClientRect();
    return { x: Math.round(box.left + node.clientLeft + r.left + Math.min(60, r.width / 2)), y: Math.round(box.top + node.clientTop + r.top + r.height * 0.75) };
  });
  t.check(Boolean(frame && spot), "a paragraph of the document shown");
  if (!frame || !spot) return;
  const marks = () => frame.evaluate(() => document.querySelectorAll("main a.doc-link-mention").length);
  const had = await marks();
  const listing = async () => (await fs.readdir(t.studio)).sort().join(", ") + " / " + (await fs.readdir(path.join(t.studio, "收件"))).sort().join(", ");
  const was = await listing();

  await pressAndMove(t, rowOf(t, "甲.md"), { x: -40, y: 300 });
  t.check((await shell(t)).started.length === 1, "handed out (start asked)");
  await t.sleep(400);
  await t.page.mouse.move(-60, 320, { steps: 3 });
  await t.sleep(200);
  t.check((await look(t)).dragging, "a late move with the button held: the fallback, the drag on");
  await t.page.evaluate(() => window.__answerStart({ ended: true }));
  await t.sleep(2600);
  const cdp = await t.page.createCDPSession();
  try {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: spot.x, y: spot.y, button: "none", buttons: 0 });
    await t.sleep(400);
    const back = await look(t);
    t.check(!back.dragging && back.ghost === null && !back.faded.length, "the shell's { ended } after the fallback, then a move with no button: the drag over", say(back));
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: spot.x, y: spot.y, button: "left", buttons: 1, clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: spot.x, y: spot.y, button: "left", buttons: 0, clickCount: 1 });
  } finally {
    await cdp.detach().catch(() => {});
  }
  await t.sleep(1500);
  t.check((await marks()) === had, "…a click in the document then puts nothing in", say({ had, now: await marks() }));
  t.check((await listing()) === was, "…nothing moved", await listing());
  t.check(!(await look(t)).dragging, "…no drag left", say(await look(t)));
  t.check(t.takeErrors().length === 0, "no page error");
}

import fs from "node:fs/promises";
import path from "node:path";

// Files and folders of the system dragged into the sidebar's tree (the user's 2026-12-18, item 76: 我把文件拖进左侧的文件树，会自动添加
// 进去，就像vscode一样，同样可以拖进去里面的子文件夹，或者停留在文件夹时自动展开…不需要提示直接移入即可; docs/workbench.md "Files dropped
// into the sidebar", docs/folders.md "Files dropped in"; src/workbench/app/features/sidebar/useTreeFileDrop.ts, the runtime's
// POST /__gallery/folder/drop). The drags are the browser's own (CDP Input.dispatchDragEvent with the files' paths: a trusted
// drag, a folder's path giving the drop a real directory entry, its files and folders read as a drop of Explorer's gives them).
// - treeFileDrop: a Markdown file held over a folder's row: that row in the drop blue (no border, the sidebar's own drag's look),
//   no line; let go: a copy in that folder (the original where it was, byte for byte), its row there, lit (picked) and in view,
//   nothing opened (the page shown the same); again: 周报 2.md beside it (never over it). A folder over the column's head: copied
//   whole into the root with its folders (an empty one too) and a dot file in it, its row lit; again: 资料 2. A CSV over a file's
//   row: into that file's folder. Held over a collapsed folder past 700 ms: it opens (not before 400 ms), let go: into it. Held
//   over the sidebar's tabs and over the document: no blue, nothing written (a drop there is the browser's own as before: not
//   made). A name no file of the folder may have (a dot first): refused, said at the bottom with its name and why, the others of
//   the same drop put in. The row lit: data-dropped, the pale blue of a chosen row (a click elsewhere, in the document's frame too,
//   ends it, and so does the next drag over the tree).
// - treeFileDropShots: pictures alone (GALLERY_TEST_SHOTS=<folder>), light and dark at 2 device pixels a pixel (the user's screen
//   is 2560×1600 at 2): a file held over a folder's row, over the column's head, the row lit after the drop, an English window, a
//   narrow one; a row of the sidebar dragged onto a folder (the ghost, nothing under it: item 86), a page dragged over the left and
//   the right half of the report area and over the top bar (the blue box: item 85). Where nothing is drawn (the main before this),
//   the picture of what is there.

const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const say = (value) => JSON.stringify(value);

const section = (t) => `.section[data-folder="${t.project}"]`;
const dirRow = (t, relative) => `${section(t)} .row.folder-dir[data-path="${relative}"]`;
const docRow = (t, relative) => `${section(t)} .row.folder-doc[data-path="${relative}"]`;

// The point a little in from the left of element `selector` (its words), halfway down; null when it is not there.
const pointOf = (t, selector, { x = 60, y = 0.5 } = {}) => t.page.evaluate((selector, x, y) => {
  const node = document.querySelector(selector);
  if (!node) return null;
  node.scrollIntoView({ block: "nearest" });
  const r = node.getBoundingClientRect();
  return { x: Math.round(r.left + Math.min(x, r.width / 2)), y: Math.round(r.top + r.height * y) };
}, selector, x, y);

// What the sidebar shows of a drop held now: the places in the drop blue (a row's path, a head's "head"), their fill and edge, the
// drop line, the rows lit (picked).
const look = (t) => t.page.evaluate(() => {
  const blue = [...document.querySelectorAll(".sb-scroll .drop-inside")];
  return {
    blue: blue.map((node) => node.dataset.path ?? (node.classList.contains("sec-head") ? "head" : node.className)),
    fill: blue[0] ? getComputedStyle(blue[0].classList.contains("sec-head") ? blue[0].querySelector(".sec-toggle") ?? blue[0] : blue[0]).backgroundColor : null,
    edge: blue[0] ? [getComputedStyle(blue[0]).borderTopWidth, getComputedStyle(blue[0]).boxShadow, getComputedStyle(blue[0]).outlineStyle] : null,
    line: Boolean(document.querySelector(".drop-line.show")),
    lit: [...document.querySelectorAll(".sb-scroll .row[data-dropped]")].map((node) => node.dataset.path),
  };
});

const SHOTS = process.env.GALLERY_TEST_SHOTS ?? "";
// The window as it is, light and dark (the workbench follows the system's scheme), as <name>-light.png and <name>-dark.png.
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

/**
 * A drag of the system's (CDP: the browser's own, a trusted one) of `files` (paths, a folder's too) through `points` (the first
 * entered, each moved over), held `hold` ms at the last: what the sidebar shows then (`look`; `name`: pictures of it), then let go
 * there (`drop` false: the drag given up).
 */
async function systemDrag(t, files, points, { drop = true, hold = 150, name = null } = {}) {
  const cdp = await t.page.createCDPSession();
  try {
    const data = { items: [], files, dragOperationsMask: 1 };
    await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", ...points[0], data });
    for (const at of points) {
      await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...at, data });
      await t.sleep(40);
    }
    await t.sleep(hold);
    const seen = await look(t);
    if (name) await snap(t, name);
    await cdp.send("Input.dispatchDragEvent", { type: drop ? "drop" : "dragCancel", ...points.at(-1), data });
    return seen;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

// The studio's folder as it is now: each file's path (posix) and each folder's ("<path>/").
async function listing(root) {
  const out = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out.push(`${relative}/`);
        await walk(relative);
      } else out.push(relative);
    }
  };
  await walk("");
  return out.sort();
}

// The files a scenario drags in (outside the studio), and the studio's own: a folder 归档 holding a note (collapsed at first).
async function setUp(t) {
  const from = path.join(t.root, "explorer-tree-drop");
  await fs.rm(from, { recursive: true, force: true });
  const files = {
    report: await write(path.join(from, "周报.md"), "# 周报\n\n先写结论。\n"),
    table: await write(path.join(from, "表.csv"), "名字,数量\n苹果,3\n"),
    hidden: await write(path.join(from, ".私密.md"), "# 不该进来\n"),
    folder: path.join(from, "资料"),
  };
  await write(path.join(from, "资料", "说明.md"), "# 说明\n\n资料里的一篇。\n");
  await write(path.join(from, "资料", "图", "点.png"), PNG);
  await write(path.join(from, "资料", ".obsidian", "app.json"), "{}\n");
  await fs.mkdir(path.join(from, "资料", "空"), { recursive: true });
  await write(path.join(t.studio, "归档", "旧.md"), "# 旧的\n");
  return files;
}

async function open(t, { openHome }, size = { width: 1280, height: 800 }) {
  await t.page.setViewport({ ...size, deviceScaleFactor: size.scale ?? 1 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  await t.page.waitForSelector(dirRow(t, "归档"), { timeout: 20000 });
  await t.sleep(300);
}

// What the window shows in its report area: the page's address (the frame's).
const shownPage = (t) => t.page.evaluate(() => document.querySelector(".report-view iframe.report-frame:not([data-pending])")?.getAttribute("src") ?? null);
// The words of the toasts shown.
const toasts = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent.replace(/\s+/g, " ").trim()).join(" | "));

export async function treeFileDrop(t, helpers) {
  const { waitFor } = helpers;
  const files = await setUp(t);
  await open(t, helpers);
  const before = await shownPage(t);
  const original = await fs.readFile(files.report);

  // A file over a folder's row: that row in blue, no line; let go: copied into it, its row lit, nothing opened.
  const sampleRow = await pointOf(t, dirRow(t, "sample"));
  const over = await systemDrag(t, [files.report], [{ x: sampleRow.x, y: sampleRow.y - 30 }, sampleRow]);
  t.check(say(over.blue) === say(["sample"]) && !over.line, "a file over a folder's row: that row in the drop blue, no line", say(over));
  t.check(over.fill === "rgba(35, 131, 226, 0.14)" && over.edge?.[0] === "0px" && over.edge?.[1] === "none" && over.edge?.[2] === "none", "…the sidebar's drop blue, no border", say(over));
  const copied = path.join(t.studio, "sample", "周报.md");
  t.check(await waitFor(t, () => exists(copied), 8000), "let go: a copy in that folder");
  t.check(Buffer.compare(await fs.readFile(copied), original) === 0 && Buffer.compare(await fs.readFile(files.report), original) === 0, "…byte for byte, the original where it was");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(t, "sample/周报.md")), 8000), "its row in the sidebar");
  t.check(await waitFor(t, async () => say((await look(t)).lit) === say(["sample/周报.md"]), 4000), "…lit (picked)", say(await look(t)));
  const inView = await t.page.evaluate((selector) => {
    const row = document.querySelector(selector).getBoundingClientRect();
    const box = document.querySelector(".sb-scroll").getBoundingClientRect();
    return row.top >= box.top && row.bottom <= box.bottom;
  }, docRow(t, "sample/周报.md"));
  t.check(inView, "…and in view");
  const litFill = await t.page.$eval(docRow(t, "sample/周报.md"), (row) => getComputedStyle(row).backgroundColor);
  t.check(litFill === "rgba(35, 131, 226, 0.14)", "…in the pale blue of a chosen row (over the focus's grey)", litFill);
  t.check((await shownPage(t)) === before, "nothing opened: the page shown the same", say({ before, now: await shownPage(t) }));
  t.check(!(await look(t)).blue.length, "the blue gone");
  // A click elsewhere: no longer lit.
  await t.page.mouse.click(900, 500);
  await t.sleep(200);
  t.check(!(await look(t)).lit.length, "a click elsewhere: no longer lit");

  // Again: 周报 2.md beside it, the first never written over.
  await systemDrag(t, [files.report], [sampleRow]);
  const second = path.join(t.studio, "sample", "周报 2.md");
  t.check(await waitFor(t, () => exists(second), 8000), "again: 周报 2.md beside it");
  t.check(Buffer.compare(await fs.readFile(copied), original) === 0, "…the first one as it was");

  // A folder over the column's head: into the root, whole (its folders, an empty one, a dot file in it), its row lit.
  const head = await pointOf(t, `${section(t)} > .sec-head`);
  const overHead = await systemDrag(t, [files.folder], [head]);
  t.check(say(overHead.blue) === say(["head"]), "a folder over the column's head: the head in blue (the root)", say(overHead));
  t.check(await waitFor(t, () => exists(path.join(t.studio, "资料", "图", "点.png")), 8000), "let go: the folder copied into the root");
  const inside = (await listing(path.join(t.studio, "资料")));
  t.check(say(inside) === say([".obsidian/", ".obsidian/app.json", "图/", "图/点.png", "空/", "说明.md"]), "…whole, its folders as they were (an empty one, a dot file too)", say(inside));
  t.check(await waitFor(t, async () => say((await look(t)).lit) === say(["资料"]), 6000), "its row lit", say(await look(t)));
  const againHead = await systemDrag(t, [files.folder], [head]);
  t.check(!againHead.lit.length, "another drag over the tree: the row lit before no longer lit", say(againHead));
  t.check(await waitFor(t, () => exists(path.join(t.studio, "资料 2", "说明.md")), 8000), "again: 资料 2");

  // A CSV over a file's row: into that file's folder.
  const fileRow = await pointOf(t, docRow(t, "sample/sample.html"));
  const overFile = await systemDrag(t, [files.table], [fileRow]);
  t.check(say(overFile.blue) === say(["sample"]), "a file over a file's row: its folder in blue", say(overFile));
  t.check(await waitFor(t, () => exists(path.join(t.studio, "sample", "表.csv")), 8000), "let go: into that file's folder");

  // Held over a collapsed folder: open after 700 ms (not at 400), let go: into it.
  const archive = await pointOf(t, dirRow(t, "归档"));
  t.check((await t.page.$eval(dirRow(t, "归档"), (row) => row.getAttribute("aria-expanded"))) !== "true", "归档 collapsed");
  const cdp = await t.page.createCDPSession();
  const data = { items: [], files: [files.report], dragOperationsMask: 1 };
  await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", ...archive, data });
  await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...archive, data });
  await t.sleep(400);
  const early = await t.page.$eval(dirRow(t, "归档"), (row) => row.getAttribute("aria-expanded"));
  await t.sleep(700);
  await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...archive, data });
  const late = await t.page.$eval(dirRow(t, "归档"), (row) => row.getAttribute("aria-expanded"));
  t.check(early !== "true" && late === "true", "held over a collapsed folder: open after 700 ms, not at 400", say({ early, late }));
  await cdp.send("Input.dispatchDragEvent", { type: "drop", ...archive, data });
  await cdp.detach().catch(() => {});
  t.check(await waitFor(t, () => exists(path.join(t.studio, "归档", "周报.md")), 8000), "let go: into it");

  // Over the sidebar's tabs and over the document: no blue, nothing written (the drag given up there: a drop outside the tree is the
  // browser's own as before, which would leave the workbench for the file).
  await t.sleep(600);
  const was = await listing(t.studio);
  const tabs = await pointOf(t, ".sb-tabs");
  if (tabs) {
    const overTabs = await systemDrag(t, [files.table], [tabs], { drop: false });
    t.check(!overTabs.blue.length, "over the sidebar's tabs: no blue", say(overTabs));
  }
  const area = await t.page.evaluate(() => { const r = document.querySelector(".report-panes").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });
  const overPage = await systemDrag(t, [files.table], [area], { drop: false });
  t.check(!overPage.blue.length, "over the document: no blue", say(overPage));
  await t.sleep(1200);
  t.check(say(await listing(t.studio)) === say(was), "…nothing written", say({ was, now: await listing(t.studio) }));

  // A name no file of the folder may have (a dot first): refused and said, the other of that drop put in.
  await systemDrag(t, [files.hidden, files.table], [archive]);
  t.check(await waitFor(t, () => exists(path.join(t.studio, "归档", "表.csv")), 8000), "a drop of two, one refused: the other put in");
  t.check(!(await exists(path.join(t.studio, "归档", ".私密.md"))), "…the refused one not written");
  t.check(await waitFor(t, async () => /\.私密\.md/.test(await toasts(t)) && /点/.test(await toasts(t)), 4000), "…said at the bottom, its name and why", await toasts(t));
}

export async function treeFileDropShots(t, helpers) {
  if (!SHOTS) return void t.check(true, "no pictures asked for");
  const { waitFor } = helpers;
  const files = await setUp(t);
  t.newReport?.("target", "目标页");
  await open(t, helpers, { width: 1280, height: 800, scale: 2 });
  // item 76: a file over a folder's row, over the column's head; the row lit after the drop
  const sampleRow = await pointOf(t, dirRow(t, "sample"));
  await systemDrag(t, [files.report], [sampleRow], { drop: false, name: "file-over-folder-row" });
  const head = await pointOf(t, `${section(t)} > .sec-head`);
  await systemDrag(t, [files.folder], [head], { drop: false, name: "folder-over-column-head" });
  const archive = await pointOf(t, dirRow(t, "归档"));
  await systemDrag(t, [files.report], [archive], { drop: false, hold: 1000, name: "file-held-on-collapsed-folder" });
  await systemDrag(t, [files.report], [sampleRow]);
  await waitFor(t, () => exists(path.join(t.studio, "sample", "周报.md")), 8000);
  t.check(await waitFor(t, async () => say((await look(t)).lit) === say(["sample/周报.md"]), 6000), "the row lit after the drop", say(await look(t)));
  await t.page.mouse.move(900, 1000);
  await t.sleep(300);
  await snap(t, "after-drop-row-lit");
  t.check(say((await look(t)).lit) === say(["sample/周报.md"]), "…still lit after the pictures", say(await look(t)));
  // a narrow window, and an English one
  await t.page.setViewport({ width: 900, height: 700, deviceScaleFactor: 2 });
  await t.sleep(400);
  await systemDrag(t, [files.table], [await pointOf(t, dirRow(t, "sample"))], { drop: false, name: "narrow-file-over-folder-row" });
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await t.page.evaluate(() => localStorage.setItem("gallery:language", "en"));
  await open(t, helpers, { width: 1280, height: 800, scale: 2 });
  await systemDrag(t, [files.table], [await pointOf(t, dirRow(t, "sample"))], { drop: false, name: "english-file-over-folder-row" });
  await systemDrag(t, [files.hidden], [await pointOf(t, dirRow(t, "sample"))]);
  await t.sleep(1500);
  await snap(t, "english-refused-said");
  await t.page.evaluate(() => localStorage.removeItem("gallery:language"));
  await open(t, helpers, { width: 1280, height: 800, scale: 2 });

  // item 86: a row of the sidebar held over a folder (its ghost; nothing under it). The Markdown file dropped above, not the page
  // shown (the page shown dragged over its own pane draws no box)
  const from = await pointOf(t, docRow(t, "sample/周报.md"));
  const to = await pointOf(t, dirRow(t, "归档"));
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  await t.page.mouse.move(from.x, from.y + 8, { steps: 3 });
  await t.page.mouse.move(to.x, to.y, { steps: 12 });
  await t.sleep(300);
  await snap(t, "row-dragged-onto-folder");
  // item 85: the same row over the report area's left half, its right half, the top bar
  const area = await t.page.evaluate(() => { const r = document.querySelector(".report-panes").getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, height: r.height, width: r.width }; });
  await t.page.mouse.move(area.left + area.width * 0.1, area.top + area.height / 2, { steps: 10 });
  await t.sleep(300);
  await snap(t, "split-left-half");
  await t.page.mouse.move(area.right - area.width * 0.1, area.top + area.height / 2, { steps: 10 });
  await t.sleep(300);
  await snap(t, "split-right-half");
  const bar = await t.page.evaluate(() => { const r = document.querySelector(".main > header.topbar").getBoundingClientRect(); return { x: r.left + r.width * 0.4, y: r.top + r.height / 2 }; });
  await t.page.mouse.move(bar.x, bar.y, { steps: 8 });
  await t.sleep(300);
  await snap(t, "split-top-bar");
  await t.page.keyboard.press("Escape");
  await t.page.mouse.up();
  await t.sleep(300);
  await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: 1 });
}

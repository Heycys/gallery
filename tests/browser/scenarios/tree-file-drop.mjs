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
//   A file the column's 文档 does not list (a .zip) dropped: the bottom says the 其他文件 button at the foot of the column shows it (0.5.2: it
//   said 切到「全部文件」, a button that has been named 其他文件 since 318d7bf0c), and that button is there and does show it.
// - treeFileDropPeek (0.5.2): the sidebar shut, a file of the system dragged to the window's left edge (the strip 8-32 px wide, #sbEdge:
//   the browser's own drag sends no mouse events, so the sidebar's hover way of coming out never happens): the sidebar comes out
//   (#sidebar.floating.peek) the moment the drag is over the strip, stays out while the drag is over it, whether or not the drag
//   moves (the hover is not updated during a drag: the real mouse is far away), a drop on a folder's row copies in as ever, the sidebar
//   not shut under the pointer at once (it waits for the mouse to move) and gone once the mouse is away; a drag taken back out to the
//   report area, or given up (Esc), shuts it 300 ms after; a drag of text (no files) at the strip does nothing; the sidebar kept open:
//   the same drags change nothing (never floating, no peek); after all of this the ordinary pointer's coming out and going back still
//   works (no hold left behind).
//   With GALLERY_TEST_SHOTS=<folder> it also takes pictures (light and dark, 2 device pixels a pixel): the file at the edge with the sidebar
//   sliding out, and over a folder's row in it.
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
    zip: await write(path.join(from, "备份.zip"), "PK not a real archive\n"),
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

  // A file the column's 文档 does not list (a .zip): said at the bottom with the button's own name (其他文件, at the column's foot), and that
  // button is there and shows it (0.5.2: the sentence said 切到「全部文件」, the button's old name).
  await systemDrag(t, [files.zip], [archive]);
  t.check(await waitFor(t, () => exists(path.join(t.studio, "归档", "备份.zip")), 8000), "a .zip dropped into 归档: copied in");
  t.check(await waitFor(t, async () => /备份\.zip/.test(await toasts(t)), 4000), "…said at the bottom: the column lists documents only", await toasts(t));
  const said = await toasts(t);
  t.check(/点栏底的「其他文件」能看到它/.test(said) && !/全部文件/.test(said), "…and that the 其他文件 button at the column's foot shows it (not the old 全部文件)", said);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), `${section(t)} .sb-extras[data-extras="more"]`), 6000), "…the 其他文件 button is there");
  await t.page.click(`${section(t)} .sb-extras[data-extras="more"]`);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), `${section(t)} .row[data-path="归档/备份.zip"]`), 8000), "…and it lists the .zip");
  await t.page.click(`${section(t)} .sb-extras[data-extras="hide"]`);
  await t.sleep(300);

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

const setSidebar = (t, expanded) => t.page.evaluate(async (expanded) => (await import("/src/workbench/app/state/sidebar.ts")).setExpanded(expanded), expanded);
const peeking = (t) => t.page.evaluate(() => Boolean(document.querySelector("#sidebar.floating.peek")));
const floating = (t) => t.page.evaluate(() => Boolean(document.querySelector("#sidebar.floating")));
const centreOf = (t, selector) => t.page.evaluate((selector) => {
  const node = document.querySelector(selector);
  if (!node) return null;
  const r = node.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}, selector);

/**
 * A drag of the system's held open by the scenario (CDP, the browser's own drag): `over(point)` moves it, `drop(point)` lets go,
 * `cancel(point)` gives it up (Esc), `close()` ends the session. `files` empty and `text` set: a drag of text (no Files).
 */
async function heldDrag(t, { files = [], text = "" } = {}) {
  const cdp = await t.page.createCDPSession();
  const data = text ? { items: [{ mimeType: "text/plain", data: text }], files: [], dragOperationsMask: 1 } : { items: [], files, dragOperationsMask: 1 };
  let entered = false;
  return {
    async over(point) {
      await cdp.send("Input.dispatchDragEvent", { type: entered ? "dragOver" : "dragEnter", ...point, data });
      if (!entered) { entered = true; await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...point, data }); }
      await t.sleep(30);
    },
    // what the browser does while the pointer rests: dragover over and over
    async rest(point, ms) {
      for (let waited = 0; waited < ms; waited += 100) {
        await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...point, data });
        await t.sleep(100);
      }
    },
    drop: (point) => cdp.send("Input.dispatchDragEvent", { type: "drop", ...point, data }),
    cancel: (point) => cdp.send("Input.dispatchDragEvent", { type: "dragCancel", ...point, data }),
    close: () => cdp.detach().catch(() => {}),
  };
}

export async function treeFileDropPeek(t, helpers) {
  const { waitFor } = helpers;
  const files = await setUp(t);
  await open(t, helpers, { width: 1280, height: 800, scale: SHOTS ? 2 : 1 });
  const away = { x: 900, y: 600 }; // the real pointer: far from the sidebar and its edge, so that :hover has nothing to keep the sidebar out
  await t.page.mouse.move(away.x, away.y);
  await setSidebar(t, false);
  await t.sleep(600);
  t.check((await floating(t)) && !(await peeking(t)), "the sidebar shut: floating, not out");
  const edge = await centreOf(t, "#sbEdge");
  t.check(Boolean(edge), "the left edge strip is there (#sbEdge)");

  // A file dragged to the left edge: the sidebar comes out at once (not after the hover's wait of a second or so).
  let drag = await heldDrag(t, { files: [files.report] });
  const began = Date.now();
  await drag.over(edge);
  t.check(await waitFor(t, () => peeking(t), 1500), "a file over the window's left edge: the sidebar comes out", `${Date.now() - began} ms`);
  const took = Date.now() - began;
  t.check(took < 700, "…at once, as the pointer resting there would bring it", `${took} ms`);
  await t.sleep(450); // the slide in (280 ms)
  await snap(t, "peek-file-at-edge");
  // Moving on into the sidebar, to a folder's row; resting there longer than the hide's 300 ms and even without the drag saying anything
  // (a real drag keeps saying dragover; the sidebar must not rely on it): still out.
  const sampleRow = await pointOf(t, dirRow(t, "sample"));
  await drag.over(sampleRow);
  t.check(say((await look(t)).blue) === say(["sample"]), "dragged on to a folder's row in it: that row lit (the tree's own drop)", say(await look(t)));
  await snap(t, "peek-file-over-folder-row");
  await drag.rest(sampleRow, 600);
  await t.sleep(900);
  t.check(await peeking(t), "held over the sidebar a good while (the real pointer far away): it stays out");

  // Let go on the folder's row: copied in as ever; the sidebar stays until the mouse moves, then goes.
  await drag.drop(sampleRow);
  await drag.close();
  const copied = path.join(t.studio, "sample", "周报.md");
  t.check(await waitFor(t, () => exists(copied), 8000), "let go on a folder's row: copied into it as ever");
  t.check(await waitFor(t, async () => say((await look(t)).lit) === say(["sample/周报.md"]), 6000), "…its row lit in the sidebar", say(await look(t)));
  await t.sleep(900);
  t.check(await peeking(t), "…the sidebar still out (the hover is old just after a drag: it is not shut under the pointer at once)");
  // The pointer is on the sidebar after all (it moves there): hover is true again, the sidebar stays; then it goes off: back.
  await t.page.mouse.move(sampleRow.x + 4, sampleRow.y);
  await t.page.mouse.move(sampleRow.x + 8, sampleRow.y + 2);
  await t.sleep(900);
  t.check(await peeking(t), "the pointer moves on the sidebar: it stays (an ordinary hover now)");
  await t.page.mouse.move(away.x, away.y, { steps: 8 });
  t.check(await waitFor(t, async () => !(await peeking(t)), 2500), "…and off it: the sidebar goes back");

  // Let go with nothing moving afterwards (the pointer is in the document's frame, which the workbench hears nothing from): a few
  // seconds on, it goes back by itself.
  drag = await heldDrag(t, { files: [files.table] });
  await drag.over(edge);
  t.check(await waitFor(t, () => peeking(t), 1500), "another drag: out at the edge");
  await t.sleep(450);
  await drag.over(sampleRow);
  await drag.drop(sampleRow);
  await drag.close();
  t.check(await waitFor(t, () => exists(path.join(t.studio, "sample", "表.csv")), 8000), "let go: copied");
  t.check(await peeking(t), "…it is out just after");
  t.check(await waitFor(t, async () => !(await peeking(t)), 6000), "…and goes back by itself a few seconds on (nothing keeps it out)");

  // Taken back out of the sidebar to the report area: it goes back (300 ms after).
  const before = await listing(t.studio);
  drag = await heldDrag(t, { files: [files.zip] });
  await drag.over(edge);
  t.check(await waitFor(t, () => peeking(t), 1500), "again: out at the edge");
  await t.sleep(450);
  await drag.over(sampleRow);
  const area = await centreOf(t, ".report-panes");
  await drag.over(area);
  t.check(await waitFor(t, async () => !(await peeking(t)), 2500), "dragged out of the sidebar to the report area: it goes back");
  // …and back in: out again (the edge again), held; then given up (Esc): goes back.
  await drag.over(edge);
  t.check(await waitFor(t, () => peeking(t), 1500), "over the edge again: out again");
  await t.sleep(450);
  await drag.over(sampleRow);
  await t.sleep(700);
  t.check(await peeking(t), "…and held over a row: out");
  await drag.cancel(sampleRow);
  await drag.close();
  // (CDP's cancel sends no dragleave to the page, a real Esc does: what ends it here is the mouse moving again, over the workbench's own
  // parts: the top bar. A real Esc is followed by the pointer moving as well.)
  await t.sleep(500);
  t.check(await peeking(t), "the drag given up: the sidebar is not shut under the pointer before it moves");
  const bar = (await centreOf(t, "header.topbar")) ?? { x: 640, y: 20 };
  await t.page.mouse.move(bar.x, bar.y, { steps: 4 });
  t.check(await waitFor(t, async () => !(await peeking(t)), 2500), "…the pointer moves off: it goes back");
  await t.sleep(800);
  t.check(say(await listing(t.studio)) === say(before), "…nothing was copied", say({ before, now: await listing(t.studio) }));

  // A drag with no files (text) at the edge: nothing comes out.
  const words = await heldDrag(t, { text: "just words" });
  await words.over(edge);
  await words.rest(edge, 600);
  t.check(!(await peeking(t)), "text (no files) dragged to the edge: the sidebar does not come out");
  await words.cancel(edge);
  await words.close();

  // The sidebar kept open: the same drag over it changes nothing (never floating, never a peek).
  await setSidebar(t, true);
  await t.sleep(600);
  drag = await heldDrag(t, { files: [files.table] });
  const pinnedRow = await pointOf(t, dirRow(t, "sample"));
  await drag.over({ x: 6, y: pinnedRow.y });
  await drag.over(pinnedRow);
  await drag.rest(pinnedRow, 400);
  t.check(!(await floating(t)) && !(await peeking(t)), "the sidebar kept open: a file dragged over it changes nothing");
  await drag.cancel(pinnedRow);
  await drag.close();
  await t.sleep(300);

  // No hold left behind: shut it again, the pointer to the edge brings it out, and away from it, it goes back.
  await setSidebar(t, false);
  await t.sleep(600);
  await t.page.mouse.move(edge.x + 8, edge.y);
  await t.page.mouse.move(edge.x, edge.y);
  t.check(await waitFor(t, () => peeking(t), 3000), "afterwards: the pointer at the edge still brings the sidebar out");
  await t.sleep(400);
  await t.page.mouse.move(away.x, away.y, { steps: 6 });
  t.check(await waitFor(t, async () => !(await peeking(t)), 3000), "…and away from it, it goes back (nothing keeps it out)");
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

import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { state as tabState } from "./split-view-nav.mjs";

// What stage P6 gives a local folder's column (docs/folders.md "Dragging").
// folderDragOrder: a document dragged up in its folder (the drop line between the rows), only its place changed (kept
// in Gallery's data folder, no file touched), there still once the page is opened again; folders put in order too; a row of
// the folder dropped on a Gallery column moves nothing. folderDragMove: a document dropped on a folder's row (that row in
// blue) is moved there for real, its own pictures and links worked out again from where it stands, its picture shown and
// its link leading to its document; between two rows of another folder, it lands there. folderDragAsk: other documents link
// to it: 「有 2 篇文档引用了它，要一并更新链接吗？」 with 只移动文件 and the primary 一并更新, each doing what it says; one that
// names it by an address with a bare space (no link) is named under the toast.
// folderDropLine: a column's heading, or a row, dragged past the others: one line in one place between two of them, whichever side the
// pointer comes from (the user's, 2026-12-27: it stood in two, one a little above the other).
// folderDragUndo: the toast at the bottom in the middle, 「已移至 归档/ 撤销」, gone after 5 seconds; 撤销 puts every file the move
// wrote back byte for byte, a document's and a folder's.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const SHOTS = process.env.GALLERY_P6_SHOTS ?? "";
const shot = async (t, name) => { if (SHOTS) await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
// A picture that is one: a 1×1 PNG.
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");

async function makeFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  if (SHOTS) await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const dirRow = (folder, relative) => `${section(folder)} .row.folder-dir[data-path="${relative}"]`;
const rowsOf = (t, folder) => t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row[data-scope="folder"]`)].map((row) => row.dataset.path), section(folder));
const boxOf = (t, selector) => t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2, top: rect.top, bottom: rect.bottom, height: rect.height }; }, selector);
// Every file of the folder, byte for byte (null while a folder is being moved under the walk).
async function bytesOf(root) {
  const out = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(relative);
      else out[relative] = (await fs.readFile(path.join(root, relative))).toString("base64");
    }
  };
  try {
    await walk("");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EPERM") return null;
    throw error;
  }
  return out;
}
// A drag with the mouse from row `from` to the point `to`, `look(t)` asked (and a screenshot taken) while it is held there.
async function dragRow(t, from, to, { name = null, look = null } = {}) {
  const start = await boxOf(t, from);
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
  await t.page.mouse.move(to.x, to.y, { steps: 10 });
  await t.sleep(250);
  const seen = look ? await look(t) : null;
  if (name) await shot(t, name);
  await t.page.mouse.up();
  await t.sleep(400);
  return seen;
}
const dropLine = (t) => t.page.evaluate(() => { const line = document.querySelector(".drop-line.show"); return line ? line.getBoundingClientRect().toJSON() : null; });
const blueRows = (t) => t.page.evaluate(() => [...document.querySelectorAll(".drop-inside")].map((node) => node.dataset.path ?? node.className));
const dialogButtons = (t) => t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].map((button) => ({ text: button.textContent, primary: button.classList.contains("primary") })));
const clickDialog = (t, text) => t.page.evaluate((text) => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === text).click(), text);
const toastNow = (t) => t.page.evaluate(() => {
  const toast = document.querySelector(".toast.show");
  if (!toast) return null;
  const rect = toast.getBoundingClientRect();
  const sidebar = document.querySelector(".sidebar")?.getBoundingClientRect();
  return { text: toast.textContent, left: rect.left, bottom: innerHeight - rect.bottom, right: rect.right, sidebar: sidebar?.right ?? 0, middle: Math.round((rect.left + rect.right) / 2 - innerWidth / 2), corner: toast.classList.contains("left"), button: toast.querySelector("button")?.textContent ?? null };
});
const clickUndo = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === "撤销")?.click());
const idOfRow = (t, selector) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, selector);
const expand = async (t, folder, relative) => {
  await t.page.evaluate((selector) => { const row = document.querySelector(selector); if (row.getAttribute("aria-expanded") !== "true") row.click(); }, dirRow(folder, relative));
  await t.sleep(300);
};

export async function folderDragOrder(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "ordered", {
    "a.md": "# A\n", "b.md": "# B\n", "c.md": "# C\n", "f1/x.md": "# X\n", "f2/y.md": "# Y\n",
  });
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "c.md")), 10000), "its rows");
  const before = await bytesOf(folder.root);
  t.check(JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(["f1", "f2", "a.md", "b.md", "c.md"]), "folders first, then documents, by name", JSON.stringify(await rowsOf(t, folder)));

  // Show b.md in a second tab. Dragging c.md must leave the same document and the same tab in focus.
  const b = await idOfRow(t, docRow(folder, "b.md"));
  const c = await idOfRow(t, docRow(folder, "c.md"));
  await t.page.click(docRow(folder, "b.md"), { button: "middle" });
  t.check(await waitFor(t, async () => (await tabState(t)).session === b, 10000), "b.md opened");
  const shown = await tabState(t);
  const stayed = async label => {
    const now = await tabState(t);
    t.check(now.current === b && now.active === b && now.session === b && now.hash === shown.hash && now.focus === shown.focus
      && JSON.stringify(now.tabs) === JSON.stringify(shown.tabs), label, JSON.stringify({ shown, now }));
  };
  // Pass the 5px drag threshold and come back to the same row. This used to run openReport directly.
  const self = await boxOf(t, docRow(folder, "c.md"));
  await dragRow(t, docRow(folder, "c.md"), self);
  await stayed("dropping back on c.md leaves b.md in focus");
  await t.page.mouse.move(self.x, self.y);
  await t.page.mouse.down();
  await t.page.mouse.move(self.x + 12, self.y);
  await t.page.keyboard.press("Escape");
  await t.sleep(150);
  await t.page.mouse.up();
  await t.sleep(200);
  await stayed("cancelling and releasing later does not click c.md");

  // c.md dragged onto the upper half of a.md's row: a line above a.md while held; let go, c.md first.
  const target = await boxOf(t, docRow(folder, "a.md"));
  const line = await dragRow(t, docRow(folder, "c.md"), { x: target.x, y: target.top + 4 }, { name: "1-order-line", look: dropLine });
  t.check(line && Math.abs(line.top + line.height / 2 - target.top) < 4, "held there: the drop line between the rows, above a.md", JSON.stringify({ line, target }));
  t.check(await waitFor(t, async () => JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(["f1", "f2", "c.md", "a.md", "b.md"]), 5000), "let go: c.md first", JSON.stringify(await rowsOf(t, folder)));
  await stayed("reordering another document keeps the page and tab in focus");
  t.check(JSON.stringify(await bytesOf(folder.root)) === JSON.stringify(before), "no file of the folder touched");
  const ids = await Promise.all(["c.md", "a.md", "b.md"].map((name) => idOfRow(t, docRow(folder, name))));
  const order = JSON.parse(await fs.readFile(path.join(folder.state, "order.json"), "utf8"));
  t.check(JSON.stringify(order.dirs[""].docs) === JSON.stringify(ids.map((entry) => entry.slice(entry.indexOf("/") + 1))), "kept in Gallery's data folder (order.json), by the documents' ids", JSON.stringify(order));
  t.check((await toastNow(t)) === null, "only an order: no toast");
  await t.page.click(docRow(folder, "c.md"));
  t.check(await waitFor(t, async () => (await tabState(t)).session === c, 10000), "an explicit click still opens c.md");

  // A folder dragged onto the upper quarter of another: before it.
  const f1 = await boxOf(t, dirRow(folder, "f1"));
  await dragRow(t, dirRow(folder, "f2"), { x: f1.x, y: f1.top + 3 });
  t.check(await waitFor(t, async () => JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(["f2", "f1", "c.md", "a.md", "b.md"]), 5000), "folders put in order too, still before the documents", JSON.stringify(await rowsOf(t, folder)));

  // Opened again: the same order.
  await openHome(t);
  t.check(await waitFor(t, async () => JSON.stringify(await rowsOf(t, folder)) === JSON.stringify(["f2", "f1", "c.md", "a.md", "b.md"]), 10000), "opened again: the order kept", JSON.stringify(await rowsOf(t, folder)));
}

export async function folderDragMove(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "moving", {
    "a.md": "# A\n\n![图](./assets/p.png)\n\n见 [B](b.md#b)。\n",
    "b.md": "# B\n",
    "c.md": "# C\n\n![图](assets/p.png)\n",
    "归档/2025/old.md": "# 旧的\n",
    "归档/2025/zz.md": "# 最后\n",
  });
  await write(path.join(folder.root, "assets", "p.png"), PNG);
  await t.page.waitForSelector(dirRow(folder, "归档"), { timeout: 10000 });
  await expand(t, folder, "归档");
  await t.page.waitForSelector(dirRow(folder, "归档/2025"), { timeout: 5000 });
  const id = await idOfRow(t, docRow(folder, "a.md"));

  // a.md held over 2025's row (closed): that row in blue; let go: moved there, nobody links to it, so no question.
  const into = await boxOf(t, dirRow(folder, "归档/2025"));
  const blue = await dragRow(t, docRow(folder, "a.md"), into, { name: "2-into-folder", look: blueRows });
  t.check(JSON.stringify(blue) === JSON.stringify(["归档/2025"]), "held over a folder's row: that row in blue", JSON.stringify(blue));
  t.check(await waitFor(t, () => exists(path.join(folder.root, "归档", "2025", "a.md")), 8000), "let go: the file moved for real");
  t.check(!(await exists(path.join(folder.root, "a.md"))), "its old place empty");
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".dialog")))), "nobody links to it: no question");
  // Its own links are written right after it moves, in the same request: waited for (the file is there a moment before).
  const aWritten = "# A\n\n![图](../../assets/p.png)\n\n见 [B](../../b.md#b)。\n";
  const aSettled = await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "归档", "2025", "a.md"), "utf8").catch(() => "")) === aWritten, 8000);
  const text = await fs.readFile(path.join(folder.root, "归档", "2025", "a.md"), "utf8");
  t.check(aSettled && text === aWritten, "its own picture and link worked out again from where it stands", text);
  t.check(await waitFor(t, () => t.page.evaluate((selector, id) => document.querySelector(selector)?.dataset.id === id, docRow(folder, "归档/2025/a.md"), id), 8000), "its row in 2025, its id the same");
  const toast = await toastNow(t);
  t.check(toast?.text.includes("已移至 2025/") && toast.button === "撤销", "said at the bottom in the middle: 已移至 2025/ · 撤销", JSON.stringify(toast));

  // Opened: its picture shows, its link leads to b.md.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "归档/2025/a.md"));
  const doc = id.slice(id.indexOf("/") + 1);
  let frame = null;
  await waitFor(t, async () => {
    frame = t.page.frames().find((each) => each.url().includes(`/~${folder.id}/generated/${doc}.html`) && !each.isDetached()) ?? null;
    return Boolean(frame) && (await frame.evaluate(() => [...document.querySelectorAll("main img")].some((img) => img.complete && img.naturalWidth > 0)).catch(() => false));
  }, 15000);
  t.check(Boolean(frame) && (await frame.evaluate(() => [...document.querySelectorAll("main img")].every((img) => img.complete && img.naturalWidth > 0)).catch(() => false)), "its picture shows (not broken)");
  const led = await t.page.evaluate(async (folder, doc) => (await (await fetch(`/~${folder}/__gallery/folder/resolve?from=${doc}&href=${encodeURIComponent("../../b.md#b")}`)).json()), folder.id, doc);
  t.check(led.kind === "doc", "its link leads to its document", JSON.stringify(led));

  // Between two rows of another folder: it lands there, in that place.
  await expand(t, folder, "归档/2025");
  await t.page.waitForSelector(docRow(folder, "归档/2025/old.md"), { timeout: 5000 });
  const rowsIn = async () => (await rowsOf(t, folder)).filter((row) => row.startsWith("归档/2025/"));
  const old = await boxOf(t, docRow(folder, "归档/2025/old.md"));
  await dragRow(t, docRow(folder, "c.md"), { x: old.x, y: old.bottom - 3 });
  t.check(await waitFor(t, () => exists(path.join(folder.root, "归档", "2025", "c.md")), 8000), "c.md moved");
  t.check(await waitFor(t, async () => JSON.stringify(await rowsIn()) === JSON.stringify(["归档/2025/a.md", "归档/2025/old.md", "归档/2025/c.md", "归档/2025/zz.md"]), 8000), "where it was dropped: after old.md", JSON.stringify(await rowsIn()));
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "归档", "2025", "c.md"), "utf8").catch(() => "")) === "# C\n\n![图](../../assets/p.png)\n", 8000), "its picture's path worked out again");
}

export async function folderDragAsk(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "asked", {
    "a.md": "# 首页\n\n看 [计划](项目/计划.md#目标)。\n",
    "b.md": "# 另一篇\n\n![封面](项目/封面.png) 和 [计划](./项目/计划.md)\n",
    "项目/计划.md": "# 计划\n\n![封面](封面.png)\n\n## 目标\n\n回到 [首页](../a.md)。\n",
    "归档/2025/old.md": "# 旧的\n",
    "归档/例 会.md": "# 例会\n",
    "空格.md": "见 [例会](归档/例 会.md)。\n",
  });
  await write(path.join(folder.root, "项目", "封面.png"), PNG);
  await t.page.waitForSelector(dirRow(folder, "项目"), { timeout: 10000 });
  await expand(t, folder, "项目");
  await expand(t, folder, "归档");
  await t.page.waitForSelector(docRow(folder, "项目/计划.md"), { timeout: 5000 });
  await dragRow(t, docRow(folder, "项目/计划.md"), await boxOf(t, dirRow(folder, "归档/2025")));
  t.check((await dialogTitle(t)) === "有 2 篇文档引用了它，要一并更新链接吗？", "asked, as the user said it", await dialogTitle(t));
  const buttons = await dialogButtons(t);
  t.check(JSON.stringify(buttons) === JSON.stringify([{ text: "只移动文件", primary: false }, { text: "一并更新", primary: true }]), "只移动文件, 一并更新 (the primary)", JSON.stringify(buttons));
  const flat = await t.page.evaluate(() => [...document.querySelectorAll(".dialog-btn")].every((node) => getComputedStyle(node).borderTopWidth === "0px"));
  t.check(flat, "no button with a border line");
  t.check(await exists(path.join(folder.root, "项目", "计划.md")), "asked: nothing moved yet");
  await t.sleep(300);
  await shot(t, "3-ask");
  await clickDialog(t, "一并更新");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "归档", "2025", "计划.md")), 8000), "一并更新: moved");
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "a.md"), "utf8")) === "# 首页\n\n看 [计划](归档/2025/计划.md#目标)。\n", 8000), "a link to it written again, its anchor kept", await fs.readFile(path.join(folder.root, "a.md"), "utf8"));
  // The documents that link to it are written one after another: b.md a moment after a.md.
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "b.md"), "utf8")) === "# 另一篇\n\n![封面](项目/封面.png) 和 [计划](./归档/2025/计划.md)\n", 8000), "./ kept; a picture of the folder it left as it was", await fs.readFile(path.join(folder.root, "b.md"), "utf8"));
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "归档", "2025", "计划.md"), "utf8").catch(() => "")) === "# 计划\n\n![封面](../../项目/封面.png)\n\n## 目标\n\n回到 [首页](../../a.md)。\n", 8000), "its own picture (left behind) and link worked out again");
  await t.sleep(5600); // the toast gone

  // 只移动文件 (onto the column's heading: the folder's root): moved, the links to it left. (项目 holds no document now: the
  // column lists it no more.)
  await expand(t, folder, "归档/2025");
  await t.page.waitForSelector(docRow(folder, "归档/2025/计划.md"), { timeout: 5000 });
  await dragRow(t, docRow(folder, "归档/2025/计划.md"), await boxOf(t, `.sec-head[data-column="${folder.id}"]`));
  t.check((await dialogTitle(t))?.startsWith("有 2 篇文档引用了它"), "asked again");
  await clickDialog(t, "只移动文件");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "计划.md")), 8000), "只移动文件: moved into the root");
  t.check((await fs.readFile(path.join(folder.root, "a.md"), "utf8")).includes("(归档/2025/计划.md#目标)"), "the links to it as they were");
  t.check((await fs.readFile(path.join(folder.root, "计划.md"), "utf8")).includes("![封面](项目/封面.png)"), "its own picture still worked out again");
  await t.sleep(5600);

  // An address with a bare space makes no link (0.5.5): nothing asked, nothing written, the file that has it named under the toast.
  await t.page.waitForSelector(docRow(folder, "归档/例 会.md"), { timeout: 5000 });
  await dragRow(t, docRow(folder, "归档/例 会.md"), await boxOf(t, `.sec-head[data-column="${folder.id}"]`));
  t.check(await waitFor(t, () => exists(path.join(folder.root, "例 会.md")), 8000), "moved with no question");
  const named = await waitFor(t, async () => (await toastNow(t))?.text?.includes("1 篇文档里的链接没能更新") && (await toastNow(t)).text.includes("空格.md"), 5000);
  t.check(named, "the toast counts it and names it", JSON.stringify(await toastNow(t)));
  t.check((await fs.readFile(path.join(folder.root, "空格.md"), "utf8")) === "见 [例会](归档/例 会.md)。\n", "its characters as they were");
}

export async function folderDragUndo(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "undone", {
    "a.md": "﻿# 首页\r\n\r\n看 [计划](项目/计划.md)，再看 <a href=\"项目/计划.md\">计划</a>。\r\n",
    "项目/计划.md": "# 计划\n\n![图](../assets/p.png)\n\n<figure>\n  <img src=\"../assets/p.png\" width=\"200\">\n  <figcaption>带说明的图</figcaption>\n</figure>\n\n见 [周报](周报.md)。\n",
    "项目/周报.md": "# 周报\n\n[计划](计划.md)\n",
    "归档/2025/old.md": "# 旧的\n",
  });
  await write(path.join(folder.root, "assets", "p.png"), PNG);
  await t.page.waitForSelector(dirRow(folder, "项目"), { timeout: 10000 });
  await expand(t, folder, "项目");
  await expand(t, folder, "归档");
  await t.page.waitForSelector(docRow(folder, "项目/计划.md"), { timeout: 5000 });
  const before = await bytesOf(folder.root);
  const id = await idOfRow(t, docRow(folder, "项目/计划.md"));

  // Moved into 归档 (a link to it updated): the toast at the bottom in the middle, 已移至 归档/ 撤销.
  await dragRow(t, docRow(folder, "项目/计划.md"), await boxOf(t, dirRow(folder, "归档")));
  t.check((await dialogTitle(t)) === "有 2 篇文档引用了它，要一并更新链接吗？", "asked (a.md and 周报.md link to it)", await dialogTitle(t));
  await clickDialog(t, "一并更新");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "归档", "计划.md")), 8000), "moved");
  t.check(await waitFor(t, async () => Boolean(await toastNow(t)), 5000), "a toast");
  const toast = await toastNow(t);
  t.check(toast?.text === "已移至 归档/撤销" && !toast.corner, "「已移至 归档/ 撤销」", JSON.stringify(toast));
  // What is written as HTML (an <a>; a captioned picture's figure, below) follows as a Markdown link does (0.5.5).
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "a.md"), "utf8")).includes("<a href=\"归档/计划.md\">"), 5000), "an <a> to it written again");
  t.check(toast && Math.abs(toast.middle) <= 2 && toast.bottom >= 8 && toast.bottom <= 40, "at the bottom in the middle (2026-12-13: none at the bottom left any more)", JSON.stringify(toast));
  await t.sleep(300);
  await shot(t, "4-undo-toast");
  await t.sleep(3000);
  t.check(Boolean(await toastNow(t)), "still there after 3.5 seconds");
  await clickUndo(t);
  t.check(await waitFor(t, () => exists(path.join(folder.root, "项目", "计划.md")), 8000), "撤销: back where it was");
  t.check(await waitFor(t, async () => JSON.stringify(await bytesOf(folder.root)) === JSON.stringify(before), 8000), "every file the move wrote byte for byte as before (a BOM and CRLF too)");
  t.check(await waitFor(t, () => t.page.evaluate((selector, id) => document.querySelector(selector)?.dataset.id === id, docRow(folder, "项目/计划.md"), id), 8000), "its row back, its id the same");
  t.check((await toastNow(t))?.text?.includes("已撤销移动") ?? true, "said");

  // The toast goes after 5 seconds.
  await t.sleep(2500);
  const lone = await boxOf(t, dirRow(folder, "归档/2025"));
  await dragRow(t, docRow(folder, "项目/周报.md"), lone);
  if (await t.page.evaluate(() => Boolean(document.querySelector(".dialog")))) await clickDialog(t, "一并更新");
  t.check(await waitFor(t, async () => (await toastNow(t))?.text.includes("已移至 2025/") ?? false, 8000), "another move said");
  await t.sleep(5600);
  t.check((await toastNow(t)) === null, "gone after 5 seconds");
  await openHome(t);
  await t.page.waitForSelector(dirRow(folder, "项目"), { timeout: 10000 });

  // A folder moved (what it holds with it) and 撤销: as before, byte for byte.
  const again = await bytesOf(folder.root);
  await dragRow(t, dirRow(folder, "项目"), await boxOf(t, dirRow(folder, "归档")));
  t.check((await dialogTitle(t))?.includes("篇文档引用了它"), "links into it: asked");
  await clickDialog(t, "一并更新");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "归档", "项目", "计划.md")), 8000), "the folder moved with what it holds");
  // Its own links are written right after the rename, in the same request: waited for (the file is there a moment before).
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "归档", "项目", "计划.md"), "utf8").catch(() => "")).includes("![图](../../assets/p.png)\n\n<figure>\n  <img src=\"../../assets/p.png\" width=\"200\">"), 8000), "a link out of it worked out again, its captioned picture's too");
  t.check(await waitFor(t, async () => Boolean(await toastNow(t)), 5000), "said");
  await clickUndo(t);
  t.check(await waitFor(t, async () => JSON.stringify(await bytesOf(folder.root)) === JSON.stringify(again), 8000), "撤销 of a folder moved: every file byte for byte as before", JSON.stringify({ toast: (await toastNow(t))?.text ?? null, then: again, now: await bytesOf(folder.root) }));
}

// folderDragMany (batch-drag; the batch files plan's 3.8): a chosen row pressed and dragged while choosing takes the whole choice.
// The ghost says 3 项 (the bar's tick list icon), the three chosen rows fade; over a folder's row 移动文件 (nothing under the ghost since the user's 2026-12-18 item 86), that
// row in blue; Esc lets go of nothing, the choice kept. Let go between two rows of the level they are all in: no badge (调整位置 gone since the user's 2026-12-17), the line, an order alone
// (order.json the level's new list, the three in their order on screen, no file touched, no toast, the choice kept). Between two rows of
// another folder: one question for the links (有 1 篇文档引用了它们…), 一并更新, the three moved there in their order, their own links and
// the one linking to them written, the choice left, the toast 已把 3 项移至 归档/ with 撤销, which puts every file back byte for byte and the
// order as it was. A row not chosen dragged while choosing moves alone, the choice kept. Two chosen dropped on another folder's column:
// across, the other documents linking to them asked about once as a move inside one folder is (只移动文件 / 一并更新, 0.5.2), the toast saying it cannot be undone. In 全部文件 a file no document is drags with the
// choice (its row has no drag of its own) and moves with it; chosen alone, over another column it says 不能移到这里 (没登记的文件只能在同一栏里
// 移动) and nothing moves. GALLERY_TEST_SHOTS=<folder>: the ghost and its badge held into a folder, between two rows, across and refused,
// light and dark.
const PICTURES = process.env.GALLERY_TEST_SHOTS ?? "";
async function manyShot(t, name) {
  if (!PICTURES) return;
  await fs.mkdir(PICTURES, { recursive: true });
  const width = await t.page.evaluate(() => Math.ceil(document.querySelector(".sb-container")?.getBoundingClientRect().width ?? 260));
  const height = await t.page.evaluate(() => innerHeight);
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(PICTURES, `drag-many-${name}-${scheme}.png`), clip: { x: 0, y: 0, width: width + 380, height: Math.min(height, 620) } });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
}
// A press on row `from`, held at `to`: what the drag shows there (`look`, the pictures taken), then let go (or Esc first).
async function holdDrag(t, from, to, { name = null, escape = false } = {}) {
  const start = await boxOf(t, from);
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
  await t.page.mouse.move(to.x, to.y, { steps: 12 });
  await t.sleep(300);
  const seen = await t.page.evaluate(() => ({
    ghost: document.querySelector(".drag-ghost .t")?.textContent ?? null,
    badge: document.querySelector(".drag-ghost .drag-badge:not([hidden])")?.textContent ?? null,
    refused: document.querySelector(".drag-ghost .drag-badge.no:not([hidden])") !== null,
    where: document.querySelector(".drag-where:not([hidden])")?.textContent ?? null,
    blue: [...document.querySelectorAll(".drop-inside")].map((node) => node.dataset.path ?? (node.classList.contains("sec-head") ? `head:${node.dataset.folder}` : node.className)),
    line: Boolean(document.querySelector(".drop-line.show")),
    faded: [...document.querySelectorAll(".row.drag-src")].map((node) => node.dataset.path),
  }));
  if (name) await manyShot(t, name);
  if (escape) {
    await t.page.keyboard.press("Escape");
    await t.sleep(200);
  }
  await t.page.mouse.up();
  await t.sleep(400);
  return seen;
}
const chosenNow = (t) => t.page.evaluate(async () => {
  const state = (await import("/src/workbench/app/state/selection.ts")).selectionStore.get();
  return { mode: state.mode, paths: state.keys.map((key) => state.facts[key]?.path) };
});
// 选择多个 from the first row's menu, then a click on each of the others.
async function chooseRows(t, folder, relatives) {
  const at = async (relative) => {
    const box = await t.page.evaluate((selector) => { const node = document.querySelector(`${selector} .row-title`) ?? document.querySelector(selector); node.scrollIntoView({ block: "nearest" }); const r = node.getBoundingClientRect(); return { x: r.left + Math.min(12, r.width / 2), y: r.top + r.height / 2 }; }, `${section(folder)} .row[data-path="${relative}"]`);
    return box;
  };
  const first = await at(relatives[0]);
  await t.page.mouse.click(first.x, first.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "选择多个")?.click());
  await t.sleep(250);
  for (const relative of relatives.slice(1)) {
    const box = await at(relative);
    await t.page.mouse.click(box.x, box.y);
    await t.sleep(250);
  }
  await t.page.mouse.move(900, 700);
  await t.sleep(150);
}

export async function folderDragMany(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  if (PICTURES) await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  const folder = await makeFolder(t, { openHome, workbenchPost }, "many", {
    "a.md": "# A\n",
    "b.md": "# B\n\n见 [C](c.md)。\n",
    "c.md": "# C\n\n![图](assets/p.png)\n",
    "d.md": "# D\n",
    "归档/old.md": "# 旧的\n",
    "归档/zz.md": "# 最后\n",
  });
  await write(path.join(folder.root, "assets", "p.png"), PNG);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "d.md")), 25000), "its rows");
  await expand(t, folder, "归档");
  await t.page.waitForSelector(docRow(folder, "归档/zz.md"), { timeout: 8000 });
  const top = async () => (await rowsOf(t, folder)).filter((relative) => !relative.includes("/"));
  const inArchive = async () => (await rowsOf(t, folder)).filter((relative) => relative.startsWith("归档/"));
  t.check(JSON.stringify(await top()) === JSON.stringify(["assets", "归档", "a.md", "b.md", "c.md", "d.md"]) || JSON.stringify(await top()) === JSON.stringify(["归档", "a.md", "b.md", "c.md", "d.md"]), "as listed", JSON.stringify(await top()));

  // Three chosen; c.md pressed and held over 归档's row: the whole choice goes.
  await chooseRows(t, folder, ["a.md", "c.md", "d.md"]);
  t.check(JSON.stringify((await chosenNow(t)).paths) === JSON.stringify(["a.md", "c.md", "d.md"]), "three chosen", JSON.stringify(await chosenNow(t)));
  const into = await holdDrag(t, docRow(folder, "c.md"), await boxOf(t, dirRow(folder, "归档")), { name: "into", escape: true });
  t.check(into.ghost === "3 项", "the ghost: 3 项", JSON.stringify(into));
  t.check(into.badge === "移动文件" && into.where === null, "over a folder's row: 移动文件, nothing under the ghost (the user's 2026-12-18 item 86)", JSON.stringify(into));
  t.check(JSON.stringify(into.blue) === JSON.stringify(["归档"]), "that row in blue", JSON.stringify(into));
  t.check(JSON.stringify([...into.faded].sort()) === JSON.stringify(["a.md", "c.md", "d.md"]), "the three chosen rows faded", JSON.stringify(into));
  // Esc: nothing moved, the choice kept.
  await t.sleep(300);
  t.check(await exists(path.join(folder.root, "a.md")) && !(await exists(path.join(folder.root, "归档", "a.md"))), "Esc: nothing moved");
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".drag-ghost, .row.drag-src")))), "Esc: the ghost gone, no row faded");
  const kept = await chosenNow(t);
  t.check(kept.mode && JSON.stringify(kept.paths) === JSON.stringify(["a.md", "c.md", "d.md"]), "Esc: still choosing, the three still chosen", JSON.stringify(kept));

  // Between two rows of the level they are all in (a.md onto b.md's upper half): an order alone, the three before b.md in their order.
  const bytes = await bytesOf(folder.root);
  const b = await boxOf(t, docRow(folder, "b.md"));
  const order = await holdDrag(t, docRow(folder, "a.md"), { x: b.x, y: b.top + 4 }, { name: "order" });
  t.check(order.ghost === "3 项" && order.badge === null && order.where === null && order.line, "between two rows of their level: no badge (调整位置 gone), the drop line", JSON.stringify(order));
  t.check(await waitFor(t, async () => JSON.stringify((await top()).filter((relative) => relative.endsWith(".md"))) === JSON.stringify(["a.md", "c.md", "d.md", "b.md"]), 5000), "let go: the three first, b.md after them", JSON.stringify(await top()));
  t.check(JSON.stringify(await bytesOf(folder.root)) === JSON.stringify(bytes), "no file touched");
  const ids = await Promise.all(["a.md", "c.md", "d.md", "b.md"].map(async (relative) => { const entry = await idOfRow(t, docRow(folder, relative)); return entry.slice(entry.indexOf("/") + 1); }));
  t.check(await waitFor(t, async () => JSON.stringify(JSON.parse(await fs.readFile(path.join(folder.state, "order.json"), "utf8").catch(() => "{}")).dirs?.[""]?.docs) === JSON.stringify(ids), 5000), "kept in order.json, by their ids", await fs.readFile(path.join(folder.state, "order.json"), "utf8").catch(() => ""));
  t.check((await toastNow(t)) === null, "an order alone: no toast");
  t.check(JSON.stringify((await chosenNow(t)).paths) === JSON.stringify(["a.md", "c.md", "d.md"]), "the choice kept after an order");

  // Between two rows of another folder (d.md onto old.md's lower half): moved there, after old.md, in their order; asked once for the links.
  const before = await bytesOf(folder.root);
  const old = await boxOf(t, docRow(folder, "归档/old.md"));
  const moving = await holdDrag(t, docRow(folder, "d.md"), { x: old.x, y: old.bottom - 3 }, { name: "move" });
  t.check(moving.badge === "移动文件" && moving.where === null && moving.line, "between two rows of another folder: 移动文件, the drop line, nothing under the ghost", JSON.stringify(moving));
  t.check(await waitFor(t, async () => Boolean(await dialogTitle(t)), 8000), "asked");
  t.check((await dialogTitle(t)) === "有 1 篇文档引用了它们，要一并更新链接吗？", "the links asked once, for them all", await dialogTitle(t));
  t.check(await exists(path.join(folder.root, "c.md")), "asked: nothing moved yet");
  await clickDialog(t, "一并更新");
  t.check(await waitFor(t, async () => (await Promise.all(["a.md", "c.md", "d.md"].map((name) => exists(path.join(folder.root, "归档", name))))).every(Boolean), 10000), "the three in 归档");
  t.check(!(await exists(path.join(folder.root, "a.md"))) && !(await exists(path.join(folder.root, "d.md"))), "their old places empty");
  t.check(await waitFor(t, async () => JSON.stringify(await inArchive()) === JSON.stringify(["归档/old.md", "归档/a.md", "归档/c.md", "归档/d.md", "归档/zz.md"]), 8000), "where they were dropped: after old.md, in their order", JSON.stringify(await inArchive()));
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "b.md"), "utf8")) === "# B\n\n见 [C](归档/c.md)。\n", 8000), "一并更新: the link to it written", await fs.readFile(path.join(folder.root, "b.md"), "utf8"));
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "归档", "c.md"), "utf8").catch(() => "")) === "# C\n\n![图](../assets/p.png)\n", 8000), "its own picture worked out again");
  t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已把 3 项移至 归档/撤销", 8000), "the toast: 已把 3 项移至 归档/ · 撤销", JSON.stringify(await toastNow(t)));
  t.check(!(await chosenNow(t)).mode, "the choice left once they moved");
  await clickUndo(t);
  t.check(await waitFor(t, async () => JSON.stringify(await bytesOf(folder.root)) === JSON.stringify(before), 10000), "撤销: every file back byte for byte");
  t.check(await waitFor(t, async () => JSON.stringify(await inArchive()) === JSON.stringify(["归档/old.md", "归档/zz.md"]) && JSON.stringify((await top()).filter((relative) => relative.endsWith(".md"))) === JSON.stringify(["a.md", "c.md", "d.md", "b.md"]), 8000), "撤销: the order as it was", JSON.stringify({ top: await top(), archive: await inArchive() }));
  await t.sleep(5600); // the toasts gone

  // A row not chosen, dragged while choosing: it alone moves, as before; the choice kept.
  await chooseRows(t, folder, ["a.md", "c.md"]);
  const lone = await holdDrag(t, docRow(folder, "b.md"), await boxOf(t, dirRow(folder, "归档")));
  t.check(lone.ghost === "B" || lone.ghost === "b.md", "a row not chosen: its own ghost", JSON.stringify(lone));
  t.check(await waitFor(t, () => exists(path.join(folder.root, "归档", "b.md")), 8000), "it alone moved");
  t.check(await exists(path.join(folder.root, "a.md")) && await exists(path.join(folder.root, "c.md")), "the chosen ones where they were");
  t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已移至 归档/撤销", 8000), "a single move's toast", JSON.stringify(await toastNow(t)));
  const still = await chosenNow(t);
  t.check(still.mode && JSON.stringify(still.paths) === JSON.stringify(["a.md", "c.md"]), "the choice kept", JSON.stringify(still));
  await t.sleep(5600);

  // Across: the two chosen dropped on another folder's row (its root): asked once about the documents linking to them (b.md, which sits in 归档 now), 一并更新, moved, no 撤销.
  const away = await makeFolder(t, { openHome, workbenchPost }, "去处", { "已有.md": "# 已有\n" });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await t.page.waitForSelector(docRow(away, "已有.md"), { timeout: 15000 });
  await t.page.waitForSelector(docRow(folder, "c.md"), { timeout: 15000 });
  if (!(await chosenNow(t)).mode) await chooseRows(t, folder, ["a.md", "c.md"]);
  const over = await boxOf(t, docRow(away, "已有.md"));
  const across = await holdDrag(t, docRow(folder, "c.md"), { x: over.x + 40, y: over.y }, { name: "across" });
  t.check(across.ghost === "2 项" && across.badge === "移动文件" && across.where === null, "over another folder's column: 移动文件, nothing under the ghost", JSON.stringify(across));
  t.check(JSON.stringify(across.blue) === JSON.stringify([`head:${away.id}`]), "that column's head in blue", JSON.stringify(across));
  t.check(await waitFor(t, async () => Boolean(await dialogTitle(t)), 8000), "asked");
  t.check((await dialogTitle(t)) === "有 1 篇文档引用了它们，要一并更新链接吗？", "asked once about the document linking to them, as a move inside one folder asks", await dialogTitle(t));
  await clickDialog(t, "一并更新");
  t.check(await waitFor(t, async () => (await exists(path.join(away.root, "a.md"))) && (await exists(path.join(away.root, "c.md"))), 10000), "一并更新: both in the other folder");
  const linked = `# B\n\n见 [C](${path.relative(path.join(folder.root, "归档"), path.join(away.root, "c.md")).split(path.sep).join("/")})。\n`;
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "归档", "b.md"), "utf8")) === linked, 8000), "b.md's link to c.md now a relative path to the other folder", await fs.readFile(path.join(folder.root, "归档", "b.md"), "utf8"));
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "a.md"))) && !(await exists(path.join(folder.root, "c.md"))), 8000), "out of the first");
  t.check(await waitFor(t, async () => (await toastNow(t))?.text?.startsWith("已把 2 项移至 去处/") ?? false, 10000), "the toast", JSON.stringify(await toastNow(t)));
  t.check((await t.page.evaluate(() => document.querySelector(".toast.show .toast-detail")?.textContent ?? "")).includes("移到另一个文件夹的不能撤销"), "no 撤销 across, said");
  await t.sleep(7500);

  // 全部文件: a file no document is drags with the choice and moves with it; chosen alone, another column is no place for it.
  await write(path.join(folder.root, "图.png"), PNG);
  await write(path.join(folder.root, "放", "keep.md"), "# Keep\n");
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), `${section(folder)} .row[data-path="图.png"]`), 10000), "全部文件: 图.png's row");
  await t.page.waitForSelector(`${section(folder)} .row[data-path="d.md"]`, { timeout: 8000 });
  await chooseRows(t, folder, ["图.png"]);
  const refused = await holdDrag(t, `${section(folder)} .row[data-path="图.png"]`, { x: over.x + 40, y: over.y }, { name: "refused" });
  t.check(refused.refused && refused.badge === "不能移到这里" && refused.where === null, "a file no document is, over another column: 不能移到这里, nothing under the ghost", JSON.stringify(refused));
  await t.sleep(400);
  t.check(await exists(path.join(folder.root, "图.png")) && !(await exists(path.join(away.root, "图.png"))), "nothing moved");
  // With a document: into 放 (its row of 全部文件).
  const docAt = await t.page.evaluate((selector) => { const node = document.querySelector(`${selector} .row-title`); const r = node.getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2 }; }, `${section(folder)} .row[data-path="d.md"]`);
  await t.page.mouse.click(docAt.x, docAt.y);
  await t.sleep(250);
  t.check(JSON.stringify((await chosenNow(t)).paths) === JSON.stringify(["图.png", "d.md"]), "a picture and a document chosen", JSON.stringify(await chosenNow(t)));
  const loose = await holdDrag(t, `${section(folder)} .row[data-path="图.png"]`, await boxOf(t, `${section(folder)} .row[data-path="放"]`));
  t.check(loose.ghost === "2 项" && loose.badge === "移动文件", "the file's row drags the choice", JSON.stringify(loose));
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "放", "图.png"))) && (await exists(path.join(folder.root, "放", "d.md"))), 10000), "both moved into 放");
  t.check(await waitFor(t, async () => (await toastNow(t))?.text === "已把 2 项移至 放/撤销", 8000), "the toast with 撤销", JSON.stringify(await toastNow(t)));
}

/**
 * folderDropLine: 收藏 above, four columns (three with rows, one folded; then all folded). The heading of one is held and taken down the
 * sidebar a pixel or two at a time and back up: the line is there all the way, in as many places as there are gaps (before the first, between
 * each two, after the last), each in the middle of its gap. The same for a row among the rows of one level, between each two and under the last.
 */
export async function folderDropLine(t, { openHome, waitFor, workbenchPost }) {
  await t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  const files = { "a.md": "# A\n", "b.md": "# B\n", "c.md": "# C\n", "d.md": "# D\n" };
  const third = await makeFolder(t, { openHome, workbenchPost }, "line-3", files);
  const second = await makeFolder(t, { openHome, workbenchPost }, "line-2", { "x.md": "# X\n", "other.bin": "x" });
  const first = await makeFolder(t, { openHome, workbenchPost }, "line-1", { "y.md": "# Y\n" });
  await t.page.waitForSelector(docRow(first, "y.md"), { timeout: 10000 });
  await t.page.waitForSelector(docRow(third, "d.md"), { timeout: 10000 });
  const starred = await idOfRow(t, docRow(third, "a.md"));
  await t.page.evaluate(async (entry) => { await (await import("/src/workbench/app/workspace/commands.ts")).toggleFavorite(entry); }, starred);
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.section[data-section="fav"] .row'))), 8000), "收藏 above the columns");
  const seenAt = () => t.page.evaluate(() => { const line = document.querySelector(".drop-line.show"); if (!line) return null; const rect = line.getBoundingClientRect(); return { y: rect.top + rect.height / 2, left: rect.left }; });
  // Pressed at `from`, moved from y0 to y1 and back; the line at each step (null: none).
  const sweep = async (from, y0, y1, step) => {
    const start = await boxOf(t, from);
    await t.page.mouse.move(start.x, start.y);
    await t.page.mouse.down();
    await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
    const seen = [];
    const points = [];
    for (let y = y0; y <= y1; y += step) points.push(y);
    for (const y of [...points, ...points.toReversed()]) {
      await t.page.mouse.move(start.x, y);
      seen.push({ pointer: y, line: await seenAt() });
    }
    return { seen, end: async () => { await t.page.keyboard.press("Escape"); await t.sleep(150); await t.page.mouse.up(); await t.sleep(250); } };
  };
  const places = (seen) => [...new Set(seen.filter(({ line }) => line).map(({ line }) => Math.round(line.y * 4) / 4))].sort((a, b) => a - b);
  const columns = () => t.page.evaluate(() => [...document.querySelectorAll(".section[data-column]")].map((node) => { const rect = node.getBoundingClientRect(); return { id: node.dataset.column, top: rect.top, bottom: rect.bottom }; }));
  const middles = (boxes, half) => [boxes[0].top - half, ...boxes.slice(1).map((box, at) => (box.top + boxes[at].bottom) / 2), boxes.at(-1).bottom + half];
  const near = (found, wanted) => found.length === wanted.length && found.every((y, at) => Math.abs(y - wanted[at]) <= 0.5);

  const headings = async (words) => {
    const boxes = await columns();
    t.check(boxes.length === 4, "four columns", JSON.stringify(boxes));
    const fav = await t.page.evaluate(() => document.querySelector('.section[data-section="fav"]').getBoundingClientRect().top);
    const { seen, end } = await sweep(`.sec-head[data-column="${boxes[2].id}"]`, Math.ceil(fav) + 4, Math.min(Math.floor(boxes.at(-1).bottom) + 24, 840), 2);
    if (words === "open") await shot(t, "drop-line-column");
    await end();
    t.check(seen.every(({ line }) => line), `${words}: the line there all the way, over 收藏, in a gap and below the last too`, JSON.stringify(seen.filter(({ line }) => !line).slice(0, 5)));
    t.check(near(places(seen), middles(boxes, 2)), `${words}: one place in each gap, in its middle`, JSON.stringify({ found: places(seen), wanted: middles(boxes, 2) }));
    t.check(JSON.stringify((await columns()).map(({ id }) => id)) === JSON.stringify(boxes.map(({ id }) => id)), "Esc: the columns as they were");
  };
  await t.page.click(`.sec-head[data-column="${(await columns()).find((box) => box.id !== first.id && box.id !== second.id && box.id !== third.id)?.id}"] .sec-toggle`);
  await t.sleep(300);
  await headings("open");

  // Rows of one level: b dragged past a, c, d and into the blank under them.
  const rows = await t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row[data-pick]`)].map((node) => { const rect = node.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom }; }), section(third));
  const { seen, end } = await sweep(docRow(third, "b.md"), Math.ceil(rows[0].top), Math.floor(rows.at(-1).bottom) + 8, 1);
  await end();
  const found = places(seen);
  t.check(found.length > 0 && found.every((y) => middles(rows, 0.5).some((middle) => Math.abs(y - middle) <= 0.3)) && new Set(found.map((y) => middles(rows, 0.5).findIndex((middle) => Math.abs(y - middle) <= 0.3))).size === found.length, "rows: one place between two of them, and under the last", JSON.stringify({ found, middles: middles(rows, 0.5) }));

  for (const { id } of await columns()) {
    if (await t.page.evaluate((id) => document.querySelector(`.section[data-column="${id}"]`).classList.contains("expanded"), id)) await t.page.click(`.sec-head[data-column="${id}"] .sec-toggle`);
  }
  await t.sleep(400);
  await headings("folded");
  await t.page.emulateMediaFeatures([]);
}

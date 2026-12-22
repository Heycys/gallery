import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// Subpages in the sidebar (S3 of the subpages' plan, the user's 2026-12-17 item 39; docs/workbench.md "Local folder columns", docs/folders.md
// "Subpages"): a page (a Gallery document, Markdown) and the folder beside it of its name are one row, the page's, with an arrow; its
// subpages under it.
// - subpagesTree: one row for a pair (no folder's row), an arrow only where the folder holds something, the arrow, icon and title where a
//   folder row's are (1.25x, 1.5x, 2x); opened by the folder's key, two levels deep; a click on the title opens the page alone; → ←;
//   全部展开 goes into pages; 显示全部文件 shows the disk as it is; the folder settings' 同名文件夹作为子页面 off: two rows again.
// - subpagesNew: a page row's ＋ (a CSV's none), its first kind the page's own, the new file in the page's folder (made first), the page
//   open with the new one listed last; 新建文件夹 there too.
// - subpagesDrag: a row let go on the middle of a page becomes its subpage (the folder made first; 撤销 takes the folder away again),
//   listed last where the page has subpages; a folder dragged between folders keeps the paired folders' places in order.json; a page's
//   top and bottom quarters order it in the page's level; a page with subpages dragged says they go along; a page is no target of its
//   own subpages; a CSV's row has no middle; a subpage dragged out of its page; an open page's bottom quarter and the place between its
//   subpages said as its middle is (成为「笔记」的子页面), the toasts 已成为「…」的子页面.
// - subpagesPicker: 移动到文件夹 lists a paired folder as its page (its icon and name), in the sidebar's order, and moves into it (its toast
//   says the page).
// - subpagesLifecycle: a Gallery document's pair never opened, deleted and put back: one row again; a rename takes its folder along,
//   still open; the delete's toast says how many, 撤销 brings both back; a folder of
//   others' files asks first; a draft with a subpage gets its first title, its folder renamed with it and still open by the new key.
// - subpagesShots: pictures alone (GALLERY_TEST_SHOTS=<folder>): the states above, light and dark, Chinese and English, 2x.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const dirRow = (folder, relative) => `${section(folder)} .row.folder-dir[data-path="${relative}"]`;

let native = 0;
/** A Gallery document's file (its own Native ID) of `title` with `body`'s paragraphs */
export const galleryPage = (title, body = `${title}的说明。`) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="22222222-2222-4222-8222-${String(++native).padStart(12, "0")}">
<title>${title}</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
  <p>${body}</p>
</main>
</body>
</html>
`;

/** The demo folder: two pairs (a Gallery document's, two levels deep; a Markdown one's), a plain folder, pages with no folder, a CSV */
export const DEMO = () => ({
  "方案.html": galleryPage("方案", "看 <a href=\"方案/调研.md\">调研</a>。"),
  "方案/调研.md": "# 调研\n\n回到 [方案](../方案.html)\n",
  "方案/调研/访谈记录.md": "# 访谈记录\n",
  "方案/预算.csv": "项目,金额\n场地,1200\n",
  "笔记.md": "# 笔记\n\n看 [摘录](笔记/摘录.md)\n",
  "笔记/摘录.md": "# 摘录\n",
  "笔记/读书.md": "# 读书\n",
  "周报.md": "# 周报\n",
  "会议纪要.md": "# 会议纪要\n",
  "归档/旧计划.md": "# 旧计划\n",
  "资料.md": "# 资料\n",
  "资料/说明.md": "# 说明\n",
  "资料/导出.ts": "export const rows = [];\n",
  "数据.csv": "名字,数量\n甲,1\n",
});

export async function makeDemo(t, { openHome, workbenchPost }, name = "项目文档", files = DEMO()) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "周报.md"), { timeout: 15000 });
  return folder;
}

/** The rows of a column, top to bottom: depth:kind:path (kind doc, dir, page: a document's row with the arrow of its subpages) */
const rowsOf = (t, folder) => t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row[data-scope="folder"]`)].map((row) => `${row.dataset.depth}:${row.classList.contains("folder-dir") ? "dir" : row.querySelector(".row-chevron") ? "page" : "doc"}:${row.dataset.path}`), section(folder));
const boxOf = (t, selector) => t.page.evaluate((selector) => { const node = document.querySelector(selector); node.scrollIntoView({ block: "nearest" }); const rect = node.getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2, top: rect.top, bottom: rect.bottom, left: rect.left, height: rect.height }; }, selector);
const expanded = (t, selector) => t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("aria-expanded") === "true", selector);
const menuLabels = (t) => t.page.evaluate(() => [...([...document.querySelectorAll(".menu")].at(-1)?.querySelectorAll(".menu-item .mi-label") ?? [])].map((node) => node.textContent));
const chooseMenu = (t, label) => t.page.evaluate((label) => { const item = [...([...document.querySelectorAll(".menu")].at(-1)?.querySelectorAll(".menu-item") ?? [])].find((node) => node.querySelector(".mi-label")?.textContent === label); item?.click(); return Boolean(item); }, label);
const toastSays = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].map((node) => node.textContent).join(" | "));
const orderOf = async (folder) => JSON.parse(await fs.readFile(path.join(folder.state, "order.json"), "utf8").catch(() => "{}"));

/** Opens a page's subpages (its arrow) or, where the sidebar draws no pair (before S3, the switch off), the folder's own row */
async function openPair(t, folder, page, dir) {
  const row = docRow(folder, page);
  const arrow = await t.page.evaluate((row) => Boolean(document.querySelector(`${row} .row-chevron`)), row);
  const at = arrow ? row : dirRow(folder, dir);
  if (!(await t.page.$(at))) return false;
  if (!(await expanded(t, at))) {
    await t.page.evaluate((selector) => document.querySelector(`${selector} .row-chevron`)?.click(), at);
    await t.sleep(400);
  }
  return true;
}

/**
 * A press on `from`, moved to `to` (a point) and held there: what the drag shows (the ghost's badge, the line under it, the row lit),
 * then `then` (pictures), then Esc or let go (`drop`).
 */
async function dragTo(t, from, to, { drop = false, then = async () => {} } = {}) {
  const start = await boxOf(t, from);
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
  await t.page.mouse.move(to.x, to.y, { steps: 12 });
  await t.sleep(350);
  const seen = await t.page.evaluate(() => ({
    badge: document.querySelector(".drag-ghost .drag-badge:not([hidden])")?.textContent ?? null,
    where: document.querySelector(".drag-where:not([hidden])")?.textContent ?? null,
    line: Boolean(document.querySelector(".drop-line.show")),
    inside: document.querySelector(".drop-inside")?.dataset.path ?? null,
  }));
  await then(seen);
  if (!drop) {
    await t.page.keyboard.press("Escape");
    await t.sleep(150);
  }
  await t.page.mouse.up();
  await t.sleep(drop ? 900 : 300);
  return seen;
}

// ---------------------------------------------------------------------------------------------------------------------------------

export async function subpagesTree(t, context) {
  const { waitFor } = context;
  const folder = await makeDemo(t, context);
  const column = section(folder);
  await waitFor(t, () => t.page.evaluate((row) => Boolean(document.querySelector(`${row} .row-chevron`)), docRow(folder, "方案.html")), 10000);
  const top = await rowsOf(t, folder);
  t.check(!top.some((row) => /:dir:(方案|笔记|资料)$/.test(row)), "no folder row of a pair", JSON.stringify(top));
  t.check(top.includes("0:page:方案.html") && top.includes("0:page:笔记.md") && top.includes("0:page:资料.md") && top.includes("0:dir:归档") && top.includes("0:doc:周报.md") && top.includes("0:doc:数据.csv"),
    "pages with subpages have the arrow; a plain folder its own row; a page with none, a CSV none", JSON.stringify(top));
  t.check(top[0] === "0:dir:归档" && top.slice(1).every((row) => !row.includes(":dir:")), "the folder (unpaired) first, the pages among the documents", JSON.stringify(top));
  t.check(await t.page.evaluate((row) => !document.querySelector(`${row} .row-count`), docRow(folder, "方案.html")), "no count beside a shut page");
  // The arrow, the icon and the title where a folder row's are (1.25, 1.5, 2: the user's screen 2x), the arrow at the same height in its row.
  for (const scale of [1.25, 1.5, 2]) {
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: scale });
    await t.sleep(300);
    const look = await t.page.evaluate((page, dir) => {
      const box = (node) => { const rect = node.getBoundingClientRect(); return [rect.left, rect.top, rect.width, rect.height].map((value) => Math.round(value * 1000) / 1000); };
      const at = (row) => ({ row: box(row), arrow: box(row.querySelector(".row-chevron svg")), icon: box(row.querySelector(".row-icon")), title: box(row.querySelector(".row-title")) });
      return { page: at(document.querySelector(page)), dir: at(document.querySelector(dir)), dpr: devicePixelRatio };
    }, docRow(folder, "方案.html"), dirRow(folder, "归档"));
    const near = (a, b) => Math.abs(a - b) < 0.01;
    const sameX = ["arrow", "icon", "title"].every((part) => near(look.page[part][0], look.dir[part][0]) && near(look.page[part][2], look.dir[part][2]) && near(look.page[part][3], look.dir[part][3]));
    const sameY = ["arrow", "icon", "title"].every((part) => near(look.page[part][1] - look.page.row[1], look.dir[part][1] - look.dir.row[1]));
    t.check(sameX && sameY && near(look.page.row[3], look.dir.row[3]), `at ${scale}x the page's arrow, icon and title stand where a folder row's do`, JSON.stringify(look));
  }
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await t.sleep(300);
  // Opened by its arrow: its folder's level under it; kept by the folder's key; a subpage with subpages a page row too, two levels deep.
  await t.page.click(`${docRow(folder, "方案.html")} .row-chevron`);
  t.check(await waitFor(t, () => t.page.evaluate((row) => Boolean(document.querySelector(row)), docRow(folder, "方案/预算.csv")), 8000), "its subpages under it");
  t.check(await expanded(t, docRow(folder, "方案.html")), "the page row open (aria-expanded)");
  const kept = await t.page.evaluate(async () => Object.keys((await import("/src/workbench/app/state/tree.ts")).treeStore.get().expanded));
  t.check(kept.includes(`${folder.id}:方案`), "kept open by its folder's key", JSON.stringify(kept));
  await t.page.click(`${docRow(folder, "方案/调研.md")} .row-chevron`);
  t.check(await waitFor(t, () => t.page.evaluate((row) => Boolean(document.querySelector(row)), docRow(folder, "方案/调研/访谈记录.md")), 8000), "two levels deep");
  const deep = await rowsOf(t, folder);
  t.check(deep.includes("1:page:方案/调研.md") && deep.includes("2:doc:方案/调研/访谈记录.md") && deep.includes("1:doc:方案/预算.csv") && !deep.some((row) => row.includes(":dir:方案")), "the depths, no folder rows", JSON.stringify(deep));
  // A click on the title opens the page and leaves its subpages shut; → ← open and shut them.
  await t.page.click(`${docRow(folder, "笔记.md")} .row-title`);
  t.check(await waitFor(t, () => t.page.evaluate((row) => document.querySelector(row)?.classList.contains("selected"), docRow(folder, "笔记.md")), 10000), "a click on the title opens the page");
  t.check(!(await expanded(t, docRow(folder, "笔记.md"))), "and leaves its subpages shut");
  await t.page.focus(docRow(folder, "笔记.md"));
  await t.press("ArrowRight");
  t.check(await waitFor(t, () => expanded(t, docRow(folder, "笔记.md")), 3000), "→ opens a page's subpages");
  await t.press("ArrowLeft");
  t.check(await waitFor(t, async () => !(await expanded(t, docRow(folder, "笔记.md"))), 3000), "← shuts them");
  // The column's 全部折叠, then 全部展开 (in its place): into pages too.
  const columnMenu = async () => {
    await t.page.evaluate((id) => document.querySelector(`.sec-head[data-column="${id}"] .row-act[aria-label="这一栏的操作"]`).click(), folder.id);
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  };
  await columnMenu();
  if ((await menuLabels(t)).includes("全部折叠")) {
    await chooseMenu(t, "全部折叠");
    await waitFor(t, async () => (await menuLabels(t)).includes("全部展开"), 3000);
  }
  t.check(await chooseMenu(t, "全部展开"), "全部展开 offered", JSON.stringify(await menuLabels(t)));
  t.check(await waitFor(t, async () => Boolean(await t.page.$(docRow(folder, "方案/调研/访谈记录.md"))) && await expanded(t, docRow(folder, "笔记.md")) && await expanded(t, docRow(folder, "资料.md")), 8000), "全部展开 goes into pages");
  // The column's row model (state/treeModel.ts, src/shared/tree-rows.mjs: what choosing, dragging and finding a row read): pages' subpages
  // under them, two levels deep, in the order the page draws them.
  const order = () => t.page.evaluate(async (id, column) => ({
    model: [...(await import("/src/workbench/app/state/treeModel.ts")).columnModel(id).picks()],
    page: [...document.querySelectorAll(`${column} .row[data-pick]`)].map((node) => node.dataset.pick),
  }), folder.id, column);
  await waitFor(t, async () => { const both = await order(); return JSON.stringify(both.model) === JSON.stringify(both.page); }, 3000);
  const both = await order();
  t.check(both.page.length > 8 && JSON.stringify(both.model) === JSON.stringify(both.page), "the row model's order is the page's, every page open", JSON.stringify(both));
  await t.press("Escape");
  await t.sleep(250);
  // 显示全部文件: the disk as it is (the folder its own row, beside its page); back to 文档.
  const allFiles = (on) => t.page.evaluate(async (id, on) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, on), folder.id, on);
  await allFiles(true);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(`${selector} .row.folder-dir[data-path="方案"]`)) && Boolean(document.querySelector(`${selector} .row.folder-doc[data-path="方案.html"]`)) && !document.querySelector(`${selector} .row.folder-doc[data-path="方案.html"] .row-chevron`), column), 10000), "全部文件: the folder its own row, beside its page (no arrow there)");
  await allFiles(false);
  await waitFor(t, () => t.page.evaluate((row) => Boolean(document.querySelector(row)), docRow(folder, "方案.html")), 10000);
  // The folder settings' switch: off, two rows and no arrow (settings.json says false), the page row no ＋ and no middle; on, one row again.
  await columnMenu();
  await chooseMenu(t, "文件夹设置…");
  await t.page.waitForSelector('.folder-settings .comp-opt[data-key="subpages"]', { timeout: 8000 });
  const look = await t.page.evaluate(() => { const node = document.querySelector('.folder-settings .comp-opt[data-key="subpages"]'); return { on: node.getAttribute("aria-checked"), name: node.textContent, tip: node.dataset.tip, order: [...document.querySelectorAll(".folder-settings .folder-settings-switches .comp-opt")].map((each) => each.dataset.key) }; });
  t.check(look.on === "true" && look.name.includes("同名文件夹作为子页面") && Boolean(look.tip), "the card's switch, on by default, its tip", JSON.stringify(look));
  await t.page.click('.folder-settings .comp-opt[data-key="subpages"]');
  t.check(await waitFor(t, () => t.page.evaluate((selector, row) => Boolean(document.querySelector(`${selector} .row.folder-dir[data-path="方案"]`)) && !document.querySelector(`${row} .row-chevron`), column, docRow(folder, "方案.html")), 10000), "off: the folder its own row again, the page no arrow");
  const settings = JSON.parse(await fs.readFile(path.join(folder.state ?? "", "settings.json"), "utf8").catch(() => "{}"));
  t.check(folder.state === null || settings.subpages === false, "kept as false in settings.json", JSON.stringify(settings));
  const offRow = await t.page.evaluate((row) => { const node = document.querySelector(row); return { page: node?.dataset.page ?? null, acts: [...(node?.querySelectorAll(".row-act") ?? [])].map((button) => button.getAttribute("aria-label")) }; }, docRow(folder, "方案.html"));
  t.check(offRow.page === null && !offRow.acts.includes("新建子页面"), "off: a page row offers no ＋ and no middle to drop on", JSON.stringify(offRow));
  await t.page.click('.folder-settings .comp-opt[data-key="subpages"]');
  t.check(await waitFor(t, () => t.page.evaluate((selector) => !document.querySelector(`${selector} .row.folder-dir[data-path="方案"]`), column), 10000), "on again: one row");
  await t.press("Escape");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function subpagesNew(t, context) {
  const { waitFor } = context;
  const folder = await makeDemo(t, context);
  // The ＋ of a page row with no folder yet (周报.md): its menu's first kind the page's (Markdown), then the rest of a folder's ＋.
  await t.page.hover(docRow(folder, "周报.md"));
  const acts = await t.page.evaluate((row) => [...document.querySelectorAll(`${row} .row-act`)].map((button) => button.getAttribute("aria-label")), docRow(folder, "周报.md"));
  t.check(acts.length === 2 && acts[0] === "新建子页面", "a page row's ＋ beside its ···", JSON.stringify(acts));
  const csvActs = await t.page.evaluate((row) => [...document.querySelectorAll(`${row} .row-act`)].map((button) => button.getAttribute("aria-label")), docRow(folder, "数据.csv"));
  t.check(csvActs.length === 1, "a CSV's row: no ＋", JSON.stringify(csvActs));
  await t.page.evaluate((row) => document.querySelector(`${row} .row-act[aria-label="新建子页面"]`).click(), docRow(folder, "周报.md"));
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  const labels = await menuLabels(t);
  t.check(labels[0] === "新建 Markdown" && labels[1] === "新建 Gallery 文档" && labels.includes("新建文件夹") && labels.includes("导入为 Gallery 文档…"), "first the page's own kind", JSON.stringify(labels));
  await t.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "周报", "未命名.md")), 10000), "made in the page's folder (made first)");
  t.check(await waitFor(t, () => t.page.evaluate((row) => Boolean(document.querySelector(row)), docRow(folder, "周报/未命名.md")), 10000), "its row under the page");
  t.check(await expanded(t, docRow(folder, "周报.md")), "the page opened");
  t.check(!(await t.page.$(dirRow(folder, "周报"))), "no folder row of its own");
  t.check(await waitFor(t, () => t.page.evaluate((row) => document.querySelector(row)?.classList.contains("selected"), docRow(folder, "周报/未命名.md")), 10000), "the new page open");
  // A page row with subpages: the new one at its folder's end.
  await t.page.hover(docRow(folder, "笔记.md"));
  await t.page.evaluate((row) => document.querySelector(`${row} .row-act[aria-label="新建子页面"]`).click(), docRow(folder, "笔记.md"));
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  await chooseMenu(t, "新建 Gallery 文档");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "笔记", "未命名.html")), 10000), "a Gallery document under a Markdown page");
  t.check(await waitFor(t, async () => (await rowsOf(t, folder)).filter((row) => row.startsWith("1:") && row.includes(":笔记/")).at(-1)?.endsWith("笔记/未命名.html"), 10000), "at its folder's end", JSON.stringify(await rowsOf(t, folder)));
  // 新建文件夹 under a page.
  await t.page.hover(docRow(folder, "会议纪要.md"));
  await t.page.evaluate((row) => document.querySelector(`${row} .row-act[aria-label="新建子页面"]`).click(), docRow(folder, "会议纪要.md"));
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  await chooseMenu(t, "新建文件夹");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "会议纪要", "新建文件夹")), 10000), "a folder in the page's folder");
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 6000), "its row renamed in place");
  await t.press("Escape");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function subpagesDrag(t, context) {
  const { waitFor } = context;
  const folder = await makeDemo(t, context, "项目文档", { ...DEMO(), "参考/链接.md": "# 链接\n" });
  // 周报.md let go on the middle of 会议纪要.md (no folder yet): lit, the badge, nothing under the ghost (item 86); its subpage, the folder made, the page opened.
  const target = await boxOf(t, docRow(folder, "会议纪要.md"));
  const seen = await dragTo(t, docRow(folder, "周报.md"), { x: target.x, y: target.y }, { drop: true });
  t.check(seen.inside === "会议纪要.md" && !seen.line && seen.badge === "移动文件" && seen.where === null, "the middle of a page: lit, 移动文件, nothing under the ghost", JSON.stringify(seen));
  t.check(await waitFor(t, () => exists(path.join(folder.root, "会议纪要", "周报.md")), 10000) && !(await exists(path.join(folder.root, "周报.md"))), "moved into the page's folder (made for it)");
  t.check(await waitFor(t, () => t.page.evaluate((row) => Boolean(document.querySelector(row)), docRow(folder, "会议纪要/周报.md")), 10000) && await expanded(t, docRow(folder, "会议纪要.md")), "under the page, which opened");
  // Said as the page it went under, as the drag said it (sub-tree's check: 「已移至 会议纪要/」, a folder the sidebar shows none of).
  t.check(await waitFor(t, async () => (await toastSays(t)) === "已成为「会议纪要」的子页面撤销", 6000), "已成为「会议纪要」的子页面 · 撤销, no folder's 会议纪要/", await toastSays(t));
  // 撤销: back, the folder made for it taken away.
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((button) => button.textContent === "撤销")?.click());
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "周报.md"))) && !(await exists(path.join(folder.root, "会议纪要"))), 10000), "撤销: back, the folder made for it taken away");
  await t.page.waitForSelector(docRow(folder, "周报.md"), { timeout: 10000 });
  // Into a page with subpages already (笔记.md): listed last there.
  const notes = await boxOf(t, docRow(folder, "笔记.md"));
  await dragTo(t, docRow(folder, "周报.md"), { x: notes.x, y: notes.y }, { drop: true });
  t.check(await waitFor(t, () => exists(path.join(folder.root, "笔记", "周报.md")), 10000), "into a page with subpages");
  t.check(await waitFor(t, async () => (await rowsOf(t, folder)).filter((row) => row.startsWith("1:") && row.includes(":笔记/")).at(-1) === "1:doc:笔记/周报.md", 10000), "listed last among them", JSON.stringify(await rowsOf(t, folder)));
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((button) => button.textContent === "撤销")?.click());
  t.check(await waitFor(t, () => exists(path.join(folder.root, "周报.md")), 10000), "撤销 again");
  await t.page.waitForSelector(docRow(folder, "周报.md"), { timeout: 10000 });
  // The bottom quarter of an open page (its first subpage): said as its middle is, 成为「笔记」的子页面, not 移到 a folder the sidebar does not
  // show (sub-tree's check); the toast the same.
  await openPair(t, folder, "笔记.md", "笔记");
  await waitFor(t, () => expanded(t, docRow(folder, "笔记.md")), 5000);
  const openNotes = await boxOf(t, docRow(folder, "笔记.md"));
  const first = await dragTo(t, docRow(folder, "周报.md"), { x: openNotes.x, y: openNotes.bottom - 3 }, { drop: true });
  t.check(first.line && first.inside === null && first.badge === "移动文件" && first.where === null, "an open page's bottom quarter: the line, nothing under the ghost", JSON.stringify(first));
  t.check(await waitFor(t, async () => (await rowsOf(t, folder)).filter((row) => row.startsWith("1:") && row.includes(":笔记/"))[0] === "1:doc:笔记/周报.md", 10000), "its first subpage", JSON.stringify(await rowsOf(t, folder)));
  t.check(await waitFor(t, async () => (await toastSays(t)) === "已成为「笔记」的子页面撤销", 6000), "已成为「笔记」的子页面 · 撤销", await toastSays(t));
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((button) => button.textContent === "撤销")?.click());
  t.check(await waitFor(t, () => exists(path.join(folder.root, "周报.md")), 10000), "撤销 once more");
  await t.page.waitForSelector(docRow(folder, "周报.md"), { timeout: 10000 });
  // Between two of its subpages (held there, let go with Esc): the same words.
  await openPair(t, folder, "笔记.md", "笔记");
  await t.page.waitForSelector(docRow(folder, "笔记/读书.md"), { timeout: 10000 });
  const kid = await boxOf(t, docRow(folder, "笔记/读书.md"));
  const between = await dragTo(t, docRow(folder, "周报.md"), { x: kid.x, y: kid.top + 3 });
  t.check(between.line && between.where === null, "between its subpages: the line, nothing under the ghost", JSON.stringify(between));
  // The folders' order of the root named (the paired ones among them); 参考 dragged before 归档: the paired ones keep their places in order.json.
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/workspace/api.ts")).folderOrder(id, "", { folders: ["资料", "归档", "方案", "参考", "笔记"] }), folder.id);
  await t.page.evaluate(async (id) => { const folders = await import("/src/workbench/app/state/folders.ts"); await folders.loadLevel(id, "", true); }, folder.id);
  await t.sleep(400);
  const archive = await boxOf(t, dirRow(folder, "归档"));
  const before = await dragTo(t, dirRow(folder, "参考"), { x: archive.x, y: archive.top + 3 }, { drop: true });
  t.check(before.line && before.badge === null, "a folder's top quarter: the line, no badge", JSON.stringify(before));
  t.check(await waitFor(t, async () => JSON.stringify((await orderOf(folder)).dirs?.[""]?.folders) === JSON.stringify(["资料", "参考", "归档", "方案", "笔记"]), 8000), "order.json: the paired folders where they were", JSON.stringify(await orderOf(folder)));
  // The top quarter of a page row: right before it (the order alone, no badge); order.json's folders untouched.
  const plan = await boxOf(t, docRow(folder, "方案.html"));
  const order = await dragTo(t, docRow(folder, "周报.md"), { x: plan.x, y: plan.top + 3 }, { drop: true });
  t.check(order.line && order.inside === null && order.badge === null, "a page's top quarter: a line, no badge", JSON.stringify(order));
  t.check(await waitFor(t, async () => { const rows = (await rowsOf(t, folder)).filter((row) => row.startsWith("0:") && !row.includes(":dir:")); return rows.indexOf("0:doc:周报.md") === rows.indexOf("0:page:方案.html") - 1; }, 8000), "周报 right before 方案", JSON.stringify(await rowsOf(t, folder)));
  t.check(JSON.stringify((await orderOf(folder)).dirs?.[""]?.folders) === JSON.stringify(["资料", "参考", "归档", "方案", "笔记"]), "the folders' order untouched", JSON.stringify(await orderOf(folder)));
  // The bottom quarter of a shut page: right after it.
  const plan2 = await boxOf(t, docRow(folder, "方案.html"));
  await dragTo(t, docRow(folder, "周报.md"), { x: plan2.x, y: plan2.bottom - 3 }, { drop: true });
  t.check(await waitFor(t, async () => { const rows = (await rowsOf(t, folder)).filter((row) => row.startsWith("0:") && !row.includes(":dir:")); return rows.indexOf("0:doc:周报.md") === rows.indexOf("0:page:方案.html") + 1; }, 8000), "the bottom quarter: right after it", JSON.stringify(await rowsOf(t, folder)));
  // A page with subpages (笔记.md, two) dragged onto a folder: nothing under the ghost (item 86); moved with its folder.
  const onArchive = await boxOf(t, dirRow(folder, "归档"));
  const pair = await dragTo(t, docRow(folder, "笔记.md"), { x: onArchive.x, y: onArchive.y }, { drop: true });
  t.check(pair.where === null, "nothing under the ghost (the user's 2026-12-18 item 86)", JSON.stringify(pair));
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "归档", "笔记.md"))) && (await exists(path.join(folder.root, "归档", "笔记", "摘录.md"))), 10000), "moved with its folder");
  // A page is no target of its own subpages; a CSV's row only before or after it.
  await t.page.waitForSelector(docRow(folder, "方案.html"), { timeout: 10000 });
  await openPair(t, folder, "方案.html", "方案");
  await t.page.waitForSelector(docRow(folder, "方案/调研.md"), { timeout: 10000 });
  const own = await boxOf(t, docRow(folder, "方案/调研.md"));
  const inside = await dragTo(t, docRow(folder, "方案.html"), { x: own.x, y: own.y });
  t.check(inside.inside === null && !inside.line, "a page is no target of its own subpages", JSON.stringify(inside));
  const csv = await boxOf(t, docRow(folder, "数据.csv"));
  const onCsv = await dragTo(t, docRow(folder, "会议纪要.md"), { x: csv.x, y: csv.y + 1 });
  t.check(onCsv.inside === null && onCsv.line, "a CSV's row: a line before or after it, never inside", JSON.stringify(onCsv));
  // A subpage dragged out of its page, onto the column's head (the root).
  const head = await boxOf(t, `${section(folder)} > .sec-head`);
  await dragTo(t, docRow(folder, "方案/预算.csv"), { x: head.x, y: head.y }, { drop: true });
  t.check(await waitFor(t, () => exists(path.join(folder.root, "预算.csv")), 10000) && !(await exists(path.join(folder.root, "方案", "预算.csv"))), "a subpage dragged out of its page to the root");
  t.check(t.takeErrors().length === 0, "no page error");
}

// Rename, delete and the first title of a draft with subpages, in the sidebar (S3): the pair one row all along.
export async function subpagesLifecycle(t, context) {
  const { waitFor } = context;
  const folder = await makeDemo(t, context, "项目文档", { ...DEMO(), "Roadmap.html": galleryPage("Roadmap"), "Roadmap/Q1.md": "# Q1\n" });
  // A Gallery document's pair never opened (its format its first 8 KB's): deleted, then 撤销: one page row with its arrow again, no folder
  // row and no plain page's row beside it, and so it stays (sub-tree's check: two rows until the level was read again for another reason).
  const pairRows = () => t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row[data-scope="folder"]`)].filter((row) => /^Roadmap(\.html)?$/.test(row.dataset.path)).map((row) => `${row.classList.contains("folder-dir") ? "dir" : "doc"}:${row.dataset.path}:${row.dataset.format ?? ""}:${row.querySelector(".row-chevron") ? "arrow" : "none"}`), section(folder));
  t.check(await waitFor(t, async () => JSON.stringify(await pairRows()) === JSON.stringify(["doc:Roadmap.html:gallery-html:arrow"]), 10000), "a Gallery document's pair: one row", JSON.stringify(await pairRows()));
  await t.page.click(docRow(folder, "Roadmap.html"), { button: "right" });
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await chooseMenu(t, "移到回收区");
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "Roadmap.html"))) && (await toastSays(t)).includes("已移至回收区：Roadmap 和它的 1 个子页面"), 10000), "the pair in the bin, said", await toastSays(t));
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((button) => button.textContent === "撤销")?.click());
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "Roadmap.html"))) && (await exists(path.join(folder.root, "Roadmap", "Q1.md"))), 10000), "撤销: both back on disk");
  t.check(await waitFor(t, async () => JSON.stringify(await pairRows()) === JSON.stringify(["doc:Roadmap.html:gallery-html:arrow"]), 6000), "撤销: one Gallery page row with its arrow, no folder row beside it", JSON.stringify(await pairRows()));
  await t.sleep(2500);
  t.check(JSON.stringify(await pairRows()) === JSON.stringify(["doc:Roadmap.html:gallery-html:arrow"]), "and so it stays", JSON.stringify(await pairRows()));
  // A rename (F2 on its row; a double click opens a tab since the user's 2026-12-17, item 56): its folder along, the open folder still
  // open by its new name.
  await openPair(t, folder, "方案.html", "方案");
  await t.page.waitForSelector(docRow(folder, "方案/调研.md"), { timeout: 10000 });
  const at = await t.page.evaluate((row) => { const box = document.querySelector(`${row} .row-title`).getBoundingClientRect(); return { x: box.left + 8, y: box.top + box.height / 2 }; }, docRow(folder, "方案.html"));
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(150);
  await t.page.keyboard.press("F2");
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000), "the rename field");
  await t.page.keyboard.type("计划");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "计划.html"))) && (await exists(path.join(folder.root, "计划", "调研.md"))), 10000), "renamed with its folder");
  t.check(await waitFor(t, () => expanded(t, `${docRow(folder, "计划.html")}[data-kids="计划"]`), 8000), "still open, by its new name");
  // The delete: one toast for the two, its count; 撤销 brings both back and the row with its arrow.
  await t.page.click(docRow(folder, "计划.html"), { button: "right" });
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await chooseMenu(t, "移到回收区");
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "计划.html"))) && !(await exists(path.join(folder.root, "计划"))), 10000), "the page and its folder in the bin");
  t.check(await waitFor(t, async () => (await toastSays(t)).includes("已移至回收区：计划 和它的 3 个子页面"), 6000), "the toast says how many", await toastSays(t));
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((button) => button.textContent === "撤销")?.click());
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "计划.html"))) && (await exists(path.join(folder.root, "计划", "调研", "访谈记录.md"))), 10000), "撤销: both back");
  t.check(await waitFor(t, () => t.page.evaluate((row) => Boolean(document.querySelector(`${row} .row-chevron`)), `${docRow(folder, "计划.html")}[data-kids="计划"]`), 10000), "its row back with its arrow");
  // A folder of others' files (资料/ has a .ts): the question first, Gallery's own dialog; 取消 leaves both.
  await t.page.click(docRow(folder, "资料.md"), { button: "right" });
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await chooseMenu(t, "移到回收区");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".dialog")?.textContent.includes("「资料」文件夹里还有别的文件") ?? false), 6000), "asked: 「资料」文件夹里还有别的文件");
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === "取消")?.click());
  await t.sleep(500);
  t.check((await exists(path.join(folder.root, "资料.md"))) && (await exists(path.join(folder.root, "资料", "导出.ts"))), "取消: nothing done");
  // A draft with a subpage (made from its row's ＋) gets its first title: its folder renamed with it, still open by the new key (S2a's leftover).
  const draft = await t.page.evaluate(async (id) => (await import("/src/workbench/app/workspace/api.ts")).folderNew(id, "", "gallery-html", {}), folder.id);
  await t.page.waitForSelector(docRow(folder, draft.path), { timeout: 10000 });
  await t.page.hover(docRow(folder, draft.path));
  await t.page.evaluate((row) => document.querySelector(`${row} .row-act[aria-label="新建子页面"]`).click(), docRow(folder, draft.path));
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  await t.press("Enter");
  const stem = draft.path.replace(/\.html$/, "");
  t.check(await waitFor(t, () => exists(path.join(folder.root, stem, "未命名.html")), 10000), "a subpage of the draft (its folder made)");
  t.check(await waitFor(t, () => expanded(t, `${docRow(folder, draft.path)}[data-kids="${stem}"]`), 10000), "the draft open with it");
  // The draft opened, its title typed in its frame.
  await t.page.click(`${docRow(folder, draft.path)} .row-title`);
  let frame = null;
  await waitFor(t, () => { frame = t.page.frames().find((each) => each.url().includes(draft.id)) ?? null; return Boolean(frame); }, 15000);
  await frame.waitForSelector("main h1.doc-title", { timeout: 15000 });
  await frame.click("main h1.doc-title");
  await t.page.keyboard.type("季度复盘");
  await frame.click("main p").catch(() => {});
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "季度复盘.html"))) && (await exists(path.join(folder.root, "季度复盘", "未命名.html"))), 15000), "its first title: the file and its folder renamed");
  t.check(await waitFor(t, () => expanded(t, `${docRow(folder, "季度复盘.html")}[data-kids="季度复盘"]`), 10000), "still open in the sidebar, by the new key");
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function subpagesPicker(t, context) {
  const { waitFor } = context;
  const folder = await makeDemo(t, context, "项目文档", { ...DEMO(), "Roadmap.md": "# Roadmap\n", "Roadmap/Q1.md": "# Q1\n" });
  // The first scan can show 方案 as a folder until 方案.html is recognized as its page.
  await t.page.waitForSelector(`${docRow(folder, "方案.html")}[data-kids="方案"]`, { timeout: 15000 });
  await t.page.click(`${docRow(folder, "周报.md")}`, { button: "right" });
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await chooseMenu(t, "移动到文件夹");
  await t.page.waitForSelector(".move-picker .menu-item[data-kind=\"dir\"]", { timeout: 8000 });
  const listed = await t.page.evaluate(() => [...document.querySelectorAll(".move-picker .menu-item[data-kind=\"dir\"]")].map((node) => ({ dir: node.dataset.dir, label: node.querySelector(".mi-label")?.textContent, page: node.dataset.page ?? null })));
  const plan = listed.find((each) => each.dir === "方案");
  t.check(plan?.label === "方案" && plan.page === "gallery-html", "a paired folder listed as its page", JSON.stringify(listed));
  t.check(listed.find((each) => each.dir === "归档")?.page === null, "a plain folder as a folder", JSON.stringify(listed));
  // In the sidebar's order (sub-tree's check: 归档 among the pages, a Latin name last): the folders it shows as folders first, then the
  // paired ones where their pages stand; each folder's own right under it.
  const drawn = await t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row[data-scope="folder"][data-depth="0"]`)].flatMap((row) => (row.classList.contains("folder-dir") ? [row.dataset.path] : row.dataset.kids ? [row.dataset.kids] : [])), section(folder));
  const pickerTop = listed.filter((each) => !each.dir.includes("/")).map((each) => each.dir);
  t.check(JSON.stringify(pickerTop) === JSON.stringify(drawn), "移动到文件夹's folders in the sidebar's order", JSON.stringify({ pickerTop, drawn }));
  const dirsListed = listed.map((each) => each.dir);
  t.check(dirsListed.indexOf("方案/调研") === dirsListed.indexOf("方案") + 1, "a folder's own right under it", JSON.stringify(dirsListed));
  await t.page.evaluate(() => document.querySelector('.move-picker .menu-item[data-dir="笔记"]')?.click());
  t.check(await waitFor(t, () => exists(path.join(folder.root, "笔记", "周报.md")), 10000), "moved into it: the page's subpage");
  t.check(await waitFor(t, async () => (await toastSays(t)).startsWith("已成为「笔记」的子页面"), 6000), "said as the page's subpage", await toastSays(t));
  t.check(t.takeErrors().length === 0, "no page error");
}

// ---------------------------------------------------------------------------------------------------------------------------------

// Pictures alone (GALLERY_TEST_SHOTS): the column with pairs (shut, open), a page row's ＋ and its menu, a row dragged onto a page's middle,
// a page with subpages dragged (the badge, nothing under the ghost), 移动到…, the question of a folder holding others' files, the folder settings'
// switch; light and dark, in Chinese and in English, 2x (GALLERY_TEST_DSF). The same steps on a sidebar with no pairs drawn (before S3)
// take what it shows then.
export async function subpagesShots(t, context) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) { t.check(true, "no GALLERY_TEST_SHOTS: no pictures"); return; }
  const { waitFor } = context;
  await fs.mkdir(shots, { recursive: true });
  const scale = Number(process.env.GALLERY_TEST_DSF || 2);
  const mood = async (scheme) => { await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]); await t.sleep(250); };
  // Each picture of where things come to rest: every animation run to its end first (a menu's fade-in, a closed one's afterimage; a
  // page in the background may hold them half way).
  const snap = async (options) => {
    await t.page.evaluate(() => new Promise((done) => { const end = performance.now() + 1500; const step = () => (performance.now() < end ? requestAnimationFrame(step) : done()); requestAnimationFrame(step); setTimeout(done, 3000); }));
    await t.page.evaluate(() => { for (const run of document.getAnimations()) { try { run.finish(); } catch { /* an endless one */ } } });
    await t.page.evaluate(() => Promise.race([new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))), new Promise((done) => setTimeout(done, 1000))]));
    // In the window as it is (sub-tree's check: a menu, 移动到… and the settings' card came out half faded): puppeteer's default grows
    // the viewport for the picture, the workbench closes an open menu on that resize, and the picture caught its fade-out.
    await t.page.screenshot({ captureBeyondViewport: false, ...options });
  };
  const clip = async (height = 640, wide = 320) => t.page.evaluate((height, wide) => { const rect = document.querySelector(".sidebar").getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(rect.right) + wide, height: Math.min(height, innerHeight) }; }, height, wide);
  for (const lang of ["zh", "en"]) {
    const L = (zh, en) => (lang === "en" ? en : zh);
    await t.page.setViewport({ width: 1280, height: 860, deviceScaleFactor: scale });
    const folder = await makeDemo(t, context, L("项目文档", "Project docs"));
    await t.page.evaluate((lang) => localStorage.setItem("gallery:language", lang), lang);
    // No document open: the column and its menus over the home page alone.
    await t.blank();
    await t.page.goto(t.home().split("#")[0], { waitUntil: "load" });
    await t.page.waitForSelector(docRow(folder, "周报.md"), { timeout: 15000 });
    // No entrance animation in the pictures (a headless page may leave a menu's fade-in standing half way): the menus as a keyboard opens them.
    await t.page.addStyleTag({ content: ":root body .menu, :root body .menu:not(.menu-still), :root body .dialog, :root body .modal { animation: none !important; }" });
    const column = section(folder);
    const picture = async (name, { schemes = ["light", "dark"], height, wide, keep = async () => {} } = {}) => {
      const area = await clip(height, wide);
      for (const scheme of schemes) {
        await mood(scheme);
        await keep(scheme);
        await snap({ path: path.join(shots, `${lang}-${name}-${scheme}.png`), clip: area });
      }
      await mood("light");
    };
    await t.page.mouse.move(1000, 760);
    await t.sleep(400);
    await picture("1-tree-shut");
    await openPair(t, folder, "方案.html", "方案");
    await t.page.waitForSelector(docRow(folder, "方案/调研.md"), { timeout: 10000 }).catch(() => {});
    await openPair(t, folder, "方案/调研.md", "方案/调研");
    await openPair(t, folder, "笔记.md", "笔记");
    await t.sleep(600);
    await t.page.mouse.move(1000, 760);
    await picture("2-tree-open");
    // A page row hovered: its ＋ and ···.
    const hoverRow = docRow(folder, "笔记.md");
    const hovered = async () => { const at = await boxOf(t, hoverRow); await t.page.mouse.move(at.x, at.y); await t.sleep(250); };
    await picture("3-row-hover", { keep: hovered });
    // Its ＋ (or, where a page row has none, its ···) pressed: the menu.
    for (const scheme of ["light", "dark"]) {
      await mood(scheme);
      await hovered();
      const plus = await t.page.evaluate((row) => { const acts = [...document.querySelectorAll(`${row} .row-act`)]; const button = acts.length > 1 ? acts[0] : acts.at(-1); button?.click(); return acts.length; }, hoverRow);
      await t.page.waitForSelector(".menu-item", { timeout: 5000 }).catch(() => {});
      await t.sleep(350);
      await snap({ path: path.join(shots, `${lang}-4-${plus > 1 ? "plus-menu" : "more-menu"}-${scheme}.png`), clip: await clip(720, 420) });
      await t.press("Escape");
      await t.sleep(200);
    }
    await mood("light");
    // 周报.md dragged onto the middle of 会议纪要.md (held there).
    const meeting = await boxOf(t, docRow(folder, "会议纪要.md"));
    const intoPage = await dragTo(t, docRow(folder, "周报.md"), { x: meeting.x, y: meeting.y }, { then: async () => { await picture("5-drag-into-page", { height: 720 }); } });
    // 方案.html (two subpages and a folder of one) dragged onto 归档's row.
    const archive = await boxOf(t, dirRow(folder, "归档"));
    const withKids = await dragTo(t, docRow(folder, "方案.html"), { x: archive.x, y: archive.y }, { then: async () => { await picture("6-drag-page-with-subpages", { height: 720 }); } });
    console.log(`  [subpagesShots ${lang}] onto a page: ${JSON.stringify(intoPage)}; a page with subpages: ${JSON.stringify(withKids)}`);
    // 移动到… of 周报.md.
    for (const scheme of ["light", "dark"]) {
      await mood(scheme);
      await t.page.click(docRow(folder, "周报.md"), { button: "right" });
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      await chooseMenu(t, L("移动到文件夹", "Move to folder"));
      await t.page.waitForSelector(".move-picker .menu-item", { timeout: 8000 }).catch(() => {});
      await t.sleep(600);
      await t.page.mouse.move(1000, 760);
      await snap({ path: path.join(shots, `${lang}-7-move-picker-${scheme}.png`), clip: await clip(720, 420) });
      await t.press("Escape");
      await t.sleep(200);
    }
    await mood("light");
    // The question of a folder holding others' files (资料/ has a .ts): asked as 资料.md is renamed.
    for (const scheme of ["light", "dark"]) {
      await mood(scheme);
      await t.page.click(docRow(folder, "资料.md"), { button: "right" });
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      await chooseMenu(t, L("重命名", "Rename"));
      await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 3000);
      await t.page.keyboard.type(L("参考", "Reference"));
      await t.press("Enter");
      await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".dialog"))), 6000);
      await t.sleep(400);
      await snap({ path: path.join(shots, `${lang}-8-mixed-ask-${scheme}.png`) });
      await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")][0]?.click());
      await t.sleep(400);
    }
    await mood("light");
    // The folder settings' card.
    for (const scheme of ["light", "dark"]) {
      await mood(scheme);
      await t.page.evaluate((id) => document.querySelector(`.sec-head[data-column="${id}"] .row-act:last-child`)?.click(), folder.id);
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      await chooseMenu(t, L("文件夹设置…", "Folder settings…"));
      await t.page.waitForSelector(".folder-settings .comp-opt", { timeout: 8000 }).catch(() => {});
      await t.sleep(500);
      const hover = await t.page.evaluate(() => { const node = document.querySelector('.folder-settings .comp-opt[data-key="subpages"]') ?? document.querySelector('.folder-settings .comp-opt[data-key="trust"]'); const rect = node.getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; });
      await t.page.mouse.move(hover.x, hover.y);
      await t.sleep(1200);
      await snap({ path: path.join(shots, `${lang}-9-folder-settings-${scheme}.png`), clip: await clip(760, 480) });
      await t.press("Escape");
      await t.sleep(300);
    }
    await mood("light");
    // Several chosen (选择多个 on the open page's menu, then a click on 周报.md): the page with its subpages under it, and a document.
    await t.page.click(docRow(folder, "笔记.md"), { button: "right" });
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await chooseMenu(t, L("选择多个", "Select multiple"));
    await t.sleep(250);
    await t.page.click(`${docRow(folder, "周报.md")} .row-title`);
    await t.sleep(300);
    await t.page.mouse.move(1000, 760);
    await picture("11-chosen", { height: 720 });
    await t.press("Escape");
    await t.sleep(200);
    // Split: 方案 open on the left, 周报 to the side; the selected row of the side that has the focus.
    await t.page.click(`${docRow(folder, "方案.html")} .row-title`);
    await t.sleep(800);
    await t.page.click(docRow(folder, "周报.md"), { button: "right" });
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await chooseMenu(t, L("在右侧打开", "Open to the side"));
    await t.sleep(1500);
    await t.page.mouse.move(1000, 760);
    const area = { x: 0, y: 0, width: 1280, height: 720 };
    for (const scheme of ["light", "dark"]) { await mood(scheme); await snap({ path: path.join(shots, `${lang}-12-split-${scheme}.png`), clip: area }); }
    await mood("light");
    // ＋ › 新建文件夹 on a page of no subpages: its folder made, the arrow there, the new folder's name being typed.
    await t.page.hover(docRow(folder, "会议纪要.md"));
    const plus = await t.page.evaluate((row) => { const acts = [...document.querySelectorAll(`${row} .row-act`)]; if (acts.length > 1) acts[0].click(); return acts.length > 1; }, docRow(folder, "会议纪要.md"));
    if (plus) {
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      await chooseMenu(t, L("新建文件夹", "New folder"));
      await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row-rename"))), 6000);
      await t.sleep(400);
      await picture("13-new-folder-under-page", { height: 720 });
      await t.press("Escape");
      await t.sleep(300);
    }
    // A narrow sidebar (its least width): the pair's row and its subpages.
    await t.page.setViewport({ width: 900, height: 700, deviceScaleFactor: scale });
    await t.sleep(400);
    await t.page.mouse.move(800, 650);
    await picture("10-narrow-window", { height: 700, wide: 160 });
    // The column taken out of the sidebar (移除文件夹) before its folder goes: the next language's pictures without it.
    await t.page.evaluate(async (id) => (await import("/src/workbench/app/workspace/api.ts")).removeFolder(id), folder.id).catch(() => {});
    await fs.rm(folder.root, { recursive: true, force: true });
  }
  await t.page.evaluate(() => localStorage.setItem("gallery:language", "zh"));
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  t.check(true, "pictures taken");
}

// ---------- S4: a subpage made in a page (docs/folders.md "Subpages", "Made in a page") ----------

/** The frame of document `docId` open in the workbench, its editor started */
async function frameOfDoc(t, waitFor, docId) {
  let frame = null;
  await waitFor(t, () => { frame = t.page.frames().find((each) => each.url().includes(docId)) ?? null; return Boolean(frame); }, 15000);
  await frame.waitForSelector("[data-doc-ready]", { timeout: 15000 });
  await frame.waitForSelector("html[data-ge-editing][data-ge-save]", { timeout: 15000 });
  await t.sleep(300);
  return frame;
}
/** The caret at the end of the first block of `frame` holding `words` */
async function caretAtEnd(frame, words) {
  await frame.evaluate((words) => {
    const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => node.textContent.includes(words) && node.getClientRects().length > 0);
    host.scrollIntoView({ block: "center" });
    host.focus();
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, words);
  await new Promise((done) => setTimeout(done, 80));
}
const docIdOf = (t, folder, relative) => t.page.evaluate(async ({ id, relative }) => {
  const dir = relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "";
  const tree = await (await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json();
  return tree.documents?.find((doc) => doc.path === relative)?.id ?? null;
}, { id: folder.id, relative });
const frameMenu = (frame) => frame.evaluate(() => [...document.querySelectorAll(".ge-pop:not([hidden]) .ge-pop-row .ge-pop-label")].map((node) => node.textContent));
const settled = (frame) => frame.waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "saved", { timeout: 15000 }).then(() => true, () => false);
// Pictures of a moment (GALLERY_TEST_SHOTS=<folder>), light and dark, the window as it is
async function momentShots(t, name) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(400);
    await t.page.evaluate(() => { for (const run of document.getAnimations()) { try { run.finish(); } catch { /* endless */ } } });
    await t.page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}

/**
 * subpagesPageBlock (S4a): a Gallery document's "/" 页面 given a name no document has makes a Gallery document of it in the page's
 * folder of its name (made first where it is not there), named by the words; the block a path to it from the page's folder with its
 * Native ID; the sidebar opens the page's row on it, the new one listed (last where the page has subpages); the page stays open.
 */
export async function subpagesPageBlock(t, context) {
  const { waitFor } = context;
  const folder = await makeDemo(t, context, "项目文档", { ...DEMO(), "单页.html": galleryPage("单页") });
  for (const [page, words, title, listed] of [["单页.html", "单页的说明。", "季度复盘", "单页/季度复盘.html"], ["方案.html", "看", "预算说明", "方案/预算说明.html"]]) {
    const stem = page.replace(/\.html$/, "");
    const docId = await docIdOf(t, folder, page);
    t.check(Boolean(docId), `${page} listed`);
    await t.page.click(`${docRow(folder, page)} .row-title`);
    const frame = await frameOfDoc(t, waitFor, docId);
    t.check(!(await expanded(t, docRow(folder, page))), `${page}'s row shut before`);
    await frame.click("main p");
    await caretAtEnd(frame, words);
    await t.page.keyboard.type("/页面");
    await t.sleep(300);
    await t.page.keyboard.press("Enter");
    await frame.waitForSelector(".ge-link input", { visible: true, timeout: 5000 });
    await t.page.keyboard.type(title);
    await t.sleep(500);
    if (page === "单页.html") await momentShots(t, "1-page-block-new-name");
    await t.page.keyboard.press("Enter");
    const file = path.join(folder.root, ...listed.split("/"));
    t.check(await waitFor(t, () => exists(file), 10000), `${listed} made in the page's folder`);
    t.check(await waitFor(t, async () => (await toastSays(t)).includes(`已新建子页面：${title}`), 6000), "said", await toastSays(t));
    t.check(await waitFor(t, () => expanded(t, docRow(folder, page)), 10000), `${page}'s row opened`);
    t.check(await waitFor(t, () => t.page.evaluate((row) => Boolean(document.querySelector(row)), docRow(folder, listed)), 10000), "the new one under it");
    const kids = (await rowsOf(t, folder)).filter((row) => row.startsWith("1:") && row.includes(`:${stem}/`));
    t.check(kids.at(-1)?.endsWith(listed), "listed last among its subpages", JSON.stringify(kids));
    t.check(await waitFor(t, () => t.page.evaluate((row) => document.querySelector(row)?.classList.contains("selected"), docRow(folder, page)), 5000), "the page still the open one");
    t.check(await frame.evaluate((title) => [...document.querySelectorAll("main a.doc-link-mention")].some((node) => node.textContent.includes(title)), title), "the page block in the text");
    t.check(await settled(frame), "saved");
    const text = await fs.readFile(path.join(folder.root, page), "utf8");
    const native = /<meta name="gallery:id" content="([^"]+)"/.exec(await fs.readFile(file, "utf8"))?.[1];
    const block = new RegExp(`<a class="doc-link-mention"[^>]*href="${listed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>`).exec(text)?.[0] ?? "";
    t.check(Boolean(native) && block.includes(`data-doc-target="${native}"`), "its path from the page's folder, its Native ID", block || text);
    if (page === "单页.html") await momentShots(t, "2-page-block-sidebar-open");
  }
  t.check(t.takeErrors().length === 0, "no page error");
}

/**
 * subpagesMarkdownSlash (S4b): a local folder's Markdown page's "/" menu offers 子页面, first for "/子页面", and 页面 after it (a page
 * block, `[标题](地址)<!-- gallery:mention -->`, since 0.5.2 a Markdown page's too); its gray 子页面 asks a title,
 * Enter makes 周报/<title>.md (its title its heading, the folder made first) and puts a Markdown link to it where the "/" was: the
 * file one paragraph more, the link, every other byte as it was; the sidebar opens the page's row on it. Esc takes the gray 子页面
 * away, nothing made. In a vault (.obsidian/), the vault's way: [[name]].
 */
export async function subpagesMarkdownSlash(t, context) {
  const { waitFor } = context;
  const before = "# 周报\n\n本周进展\n";
  const minutes = "# 会议纪要\n\n第一条\n";
  const folder = await makeDemo(t, context, "项目文档", { ...DEMO(), "周报.md": before, "会议纪要.md": minutes });
  const docId = await docIdOf(t, folder, "周报.md");
  await t.page.click(`${docRow(folder, "周报.md")} .row-title`);
  let frame = await frameOfDoc(t, waitFor, docId);
  await frame.click("main p");
  await caretAtEnd(frame, "本周进展");
  // Esc: the gray 子页面 gone again, nothing made.
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("/子页面");
  await t.sleep(400);
  const labels = await frameMenu(frame);
  // 页面 among them since 0.5.2 (the profile's `mentions`: a Markdown page has page blocks), after 子页面, whose name is what is typed.
  t.check(labels[0] === "子页面" && labels[1] === "页面", "the menu's 子页面 first, 页面 (a page block) after it", JSON.stringify(labels));
  await momentShots(t, "3-markdown-slash-menu");
  await t.page.keyboard.press("Enter");
  await frame.waitForSelector(".ge-link input", { visible: true, timeout: 5000 });
  t.check(await frame.evaluate(() => document.querySelector(".ge-link input")?.placeholder), "输入子页面标题", "its card asks a title");
  t.check(await frame.evaluate(() => Boolean(document.querySelector('main [data-ge-empty="subpage"]'))), "the gray 子页面 where the / was");
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
  t.check(await frame.evaluate(() => !document.querySelector('main [data-ge-empty="subpage"]') && !document.querySelector(".ge-link")), "Esc: chip and card gone");
  t.check(!(await exists(path.join(folder.root, "周报"))), "nothing made");
  // Enter on a title: the note made, its link put in.
  await t.page.keyboard.type("/子页面");
  await t.sleep(400);
  await t.page.keyboard.press("Enter");
  await frame.waitForSelector(".ge-link input", { visible: true, timeout: 5000 });
  await t.page.keyboard.type("会议 记录");
  await t.sleep(300);
  await momentShots(t, "4-markdown-subpage-title");
  await t.page.keyboard.press("Enter");
  const note = path.join(folder.root, "周报", "会议 记录.md");
  t.check(await waitFor(t, () => exists(note), 10000), "周报/会议 记录.md made (its folder first)");
  t.check((await fs.readFile(note, "utf8")) === "# 会议 记录\n", "its title its heading");
  t.check(await waitFor(t, async () => (await toastSays(t)).includes("已新建子页面：会议 记录"), 6000), "said", await toastSays(t));
  t.check(await waitFor(t, () => expanded(t, docRow(folder, "周报.md")), 10000), "the page's row opened");
  t.check(await waitFor(t, () => t.page.evaluate((row) => Boolean(document.querySelector(row)), docRow(folder, "周报/会议 记录.md")), 10000), "the new note under it");
  t.check(await settled(frame), "saved");
  const after = await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "周报.md"), "utf8")) !== before, 10000);
  const written = await fs.readFile(path.join(folder.root, "周报.md"), "utf8");
  t.check(after && written === `${before}\n[会议 记录](周报/会议%20记录.md)\n`, "one paragraph more, the link; the rest byte for byte", JSON.stringify(written));
  await t.sleep(400);
  await momentShots(t, "5-markdown-link-inserted");
  // An Agent writes the page while its card asks the title: both kept, the Agent's paragraph and the link.
  const minutesId = await docIdOf(t, folder, "会议纪要.md");
  await t.page.click(`${docRow(folder, "会议纪要.md")} .row-title`);
  frame = await frameOfDoc(t, waitFor, minutesId);
  await frame.click("main p");
  await caretAtEnd(frame, "第一条");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("/子页面");
  await t.sleep(400);
  await t.page.keyboard.press("Enter");
  await frame.waitForSelector(".ge-link input", { visible: true, timeout: 5000 });
  await t.page.keyboard.type("决议");
  const agent = `${minutes}\nAgent 补的一条\n`;
  await fs.writeFile(path.join(folder.root, "会议纪要.md"), agent);
  await t.sleep(1500);
  t.check(await frame.evaluate(() => Boolean(document.querySelector(".ge-link input"))), "the card still asking, the Agent's write held meanwhile");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "会议纪要", "决议.md")), 10000), "会议纪要/决议.md made");
  const both = await waitFor(t, async () => { const now = await fs.readFile(path.join(folder.root, "会议纪要.md"), "utf8"); return now.includes("Agent 补的一条") && now.includes("[决议](会议纪要/决议.md)"); }, 15000);
  const merged = await fs.readFile(path.join(folder.root, "会议纪要.md"), "utf8");
  t.check(both, "the Agent's paragraph and the link both in the file", JSON.stringify(merged));
  t.check(merged.startsWith(minutes), "the rest as it was", JSON.stringify(merged));
  // A vault's page: [[name]].
  const vault = await makeDemo(t, context, "库", { ".obsidian/app.json": "{}", "日记.md": "# 日记\n\n今天\n", "周报.md": "# 周报\n" });
  const diaryId = await docIdOf(t, vault, "日记.md");
  await t.page.click(`${docRow(vault, "日记.md")} .row-title`);
  frame = await frameOfDoc(t, waitFor, diaryId);
  await frame.click("main p");
  await caretAtEnd(frame, "今天");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("/子页面");
  await t.sleep(400);
  await t.page.keyboard.press("Enter");
  await frame.waitForSelector(".ge-link input", { visible: true, timeout: 5000 });
  await t.page.keyboard.type("读书 笔记");
  await t.sleep(200);
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(vault.root, "日记", "读书 笔记.md")), 10000), "日记/读书 笔记.md made");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('main .doc-md-atom[data-md-kind="wikilink"][data-md-href="读书 笔记"]'))), 6000), "a wikilink in the text");
  t.check(await settled(frame), "saved");
  await waitFor(t, async () => (await fs.readFile(path.join(vault.root, "日记.md"), "utf8")).includes("[["), 10000);
  const diary = await fs.readFile(path.join(vault.root, "日记.md"), "utf8");
  t.check(diary === "# 日记\n\n今天\n\n[[读书 笔记]]\n", "[[读书 笔记]], the rest as it was", JSON.stringify(diary));
  await momentShots(t, "6-vault-wikilink-inserted");
  t.check(t.takeErrors().length === 0, "no page error");
}

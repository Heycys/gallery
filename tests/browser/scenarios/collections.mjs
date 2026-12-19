import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { openUnifiedHome } from "./unified-sidebar.mjs";

// The sidebar's collections (stage 3b of the unified folders; docs/folders.md "Collections"; the user's
// settled design and its mockups), each on the studio's server started again (collectionsStart)
// and again at the end, what it left in the data folder taken away (collectionsEnd). A collection holds references to files of the
// added folders by their file id, kept in the data folder's workbench.json (<studio>/data/workbench.json), never the files themselves.
// collectionsFirst: no collections area until the first is made from a document's row menu (添加到合集 › 新建合集…), named on its row,
//   the theme toggle still beside 设置 and 首页 still at the top; the same file added again is found, not doubled; no ＋ on the area's
//   heading (the user's correction of 2026-12-13), 新建合集 in its right-click menu; one left unnamed (Esc, or Enter on nothing) gone
//   again; an empty collection with no line under it.
// collectionsDrag: a document dragged from a folder into a collection (加入合集, the line, no card under it), an item dragged within
//   its collection (no badge, the line, no card), an item dragged onto a folder's column (不能放进文件夹, nothing moves), a collection's row
//   dragged above another.
// collectionsNesting: a reference under a document; a sub-collection (the user's of 2026-12-13: no groups, a collection holds
//   collections) made, named and filled, an item dragged out of it and into it, 删除这个合集 on it and 撤销; a collection dragged onto
//   the middle of another's row nested in it, and dragged out again above it.
// collectionsRename: a document renamed on its row in a collection is the file renamed (its folder's row follows, the reference the same).
// collectionsRemove: 移出合集 and 撤销 (no 删除文件 in the menu), 删除这个合集 with no question, not red, and 撤销.
// collectionsNew: ＋ on a collection: the small location menu, a file made where chosen, its reference in the collection, opened;
//   remembered, ＋ makes the next there directly; the folder removed, the menu says so and makes nothing by itself.
// collectionsDeleteToast: a referenced file moved to the bin from its folder: the toast names the collection, the reference shows 缺失,
//   its page says where it was; 撤销 and it is back.
// collectionsMissing: two files with the missing one's document ID: no reconnecting by itself, both offered, 指向它 reconnects.
// collectionsFoldItem: the area heading's menu is 新建合集, one row 全部折叠 or 全部展开 (全部折叠 while a collection is open, menu-tidy's
//   visual check of 2026-12-17: 全部展开 came beside 全部折叠 only with a sub-collection until then), 删除合集 last (one collection: the
//   user's 2026-12-17, item 66; menuTidyCollections has the row flipping, its toast and 删除所有合集); a sub-collection in it the same.

const SHOTS = process.env.GALLERY_3B_SHOTS ?? "";
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);

// A picture of the moment in each theme (SHOTS: <name>-light.png, <name>-dark.png).
async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(250);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

async function collectionsStart(t, { openHome }) {
  await t.restart();
  await openHome(t);
}
// The studio's server again, what the scenario left in the data folder taken away.
async function collectionsEnd(t) {
  for (const name of ["assets", "data/workbench.json", "data/workbench.lock", "data/settings.json", "data/made.json", "data/hints.json", "data/blocks.json", "data/keys.json", "data/pages", "data/trash", "data/extensions"]) {
    await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
  }
  await t.restart();
}

async function makeFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `the folder ${name} registered`);
  await openHome(t);
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const AREA = '.section[data-section="collections"]';
const collRow = (id) => `${AREA} .row[data-kind="coll"][data-coll="${id}"]`;
const itemRow = (id, key) => `${AREA} .row[data-coll="${id}"][data-item="${key}"]`;
const fileOf = (t, selector) => t.page.evaluate((selector) => { const id = document.querySelector(selector)?.dataset.id ?? ""; return id.slice(id.indexOf("/") + 1) || null; }, selector);
const stored = async (t) => JSON.parse((await fs.readFile(path.join(t.root, "data", "workbench.json"), "utf8").catch(() => "{}")) || "{}").collections ?? null;
// What the collections area shows: each row's kind, depth, title and tag.
const areaNow = (t) => t.page.evaluate((area) => [...document.querySelectorAll(`${area} .row`)].map((row) => ({
  kind: row.dataset.kind, depth: Number(row.dataset.depth), coll: row.dataset.coll, item: row.dataset.item,
  title: row.querySelector(".row-title")?.textContent ?? row.querySelector(".row-rename")?.value ?? "", tag: row.querySelector(".row-tag")?.textContent ?? null,
  missing: row.classList.contains("coll-missing"), selected: row.classList.contains("selected"),
})), AREA);
const boxOf = (t, selector, x = 60) => t.page.evaluate((selector, x) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + x, y: rect.top + rect.height / 2, top: rect.top, bottom: rect.bottom, left: rect.left }; }, selector, x);
const toastNow = (t) => t.page.evaluate(() => {
  const toast = document.querySelector(".toast.show");
  if (!toast) return null;
  return { text: toast.querySelector(".toast-text")?.firstChild?.textContent ?? toast.querySelector("span")?.textContent ?? "", detail: toast.querySelector(".toast-detail")?.textContent ?? null, centred: Math.abs((toast.getBoundingClientRect().left + toast.getBoundingClientRect().right) / 2 - innerWidth / 2) <= 2 && innerHeight - toast.getBoundingClientRect().bottom <= 40 && !toast.classList.contains("left"), button: toast.querySelector("button")?.textContent ?? null };
});
const clickToast = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words)?.click(), words);
const menuLabels = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu")].at(-1) ? [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".mi-label")].map((node) => node.textContent) : []);
const menuText = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu")].map((menu) => menu.textContent).join(" | "));
async function openRowMenu(t, selector) {
  await t.page.hover(selector);
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), selector);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await t.sleep(150);
  return menuLabels(t);
}
// The menu item `label` of the last menu open: hovered (a submenu opens) or clicked.
async function menuItem(t, label, { hover = false } = {}) {
  const at = await t.page.evaluate((label) => {
    const item = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
    if (!item) return null;
    const rect = item.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, label);
  if (!at) return false;
  if (hover) {
    await t.page.mouse.move(at.x - 20, at.y);
    await t.page.mouse.move(at.x, at.y, { steps: 3 });
    await t.sleep(450);
  } else await t.page.mouse.click(at.x, at.y);
  return true;
}
// A drag with the mouse from row `from` to point `to`; `look(t)` asked (and `held(t)` run) while it is held there.
async function dragTo(t, from, to, { look = null, held = null } = {}) {
  const start = await boxOf(t, from);
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
  await t.page.mouse.move(to.x, to.y, { steps: 14 });
  await t.sleep(350);
  const seen = look ? await look(t) : null;
  if (held) await held(t);
  await t.page.mouse.up();
  await t.sleep(450);
  return seen;
}
const ghostNow = (t) => t.page.evaluate(() => ({
  badge: document.querySelector(".drag-ghost .drag-badge:not([hidden])")?.textContent ?? null,
  kind: document.querySelector(".drag-ghost .drag-badge:not([hidden])")?.className ?? null,
  no: Boolean(document.querySelector(".drag-ghost.is-no")),
  where: document.querySelector(".drag-where:not([hidden])")?.textContent ?? null,
  line: Boolean(document.querySelector(".drop-line.show")),
  blue: [...document.querySelectorAll(".drop-inside")].map((node) => node.dataset.item ?? node.dataset.path ?? node.className),
}));

// The demo folder the collections' scenarios use: Markdown, a Gallery document, a CSV, in two levels.
const DEMO = {
  "周报/第 48 周周报.md": "# 第 48 周周报\n\n本周完成了留存分析。\n",
  "周报/第 49 周周报.md": "# 第 49 周周报\n\n下周计划。\n",
  "Q4 目标与结果.md": "# Q4 目标与结果\n\n三个目标。\n",
  "访谈/用户访谈纪要.md": "# 用户访谈纪要\n\n访谈了五位用户。\n",
  "数据/留存.csv": "周,留存\n48,0.42\n49,0.45\n",
};
async function openFolderDir(t, folder, dir) {
  const selector = `${section(folder)} .row.folder-dir[data-path="${dir}"]`;
  await t.page.waitForSelector(selector, { timeout: 10000 });
  if ((await t.page.evaluate((selector) => document.querySelector(selector).getAttribute("aria-expanded"), selector)) !== "true") await t.page.click(selector);
}
// The first collection made from a document's row menu, named `title` (the row's own rename box), its id.
async function firstCollection(t, waitFor, folder, relative, title) {
  await openRowMenu(t, docRow(folder, relative));
  await menuItem(t, "添加到合集", { hover: true });
  await menuItem(t, "新建合集…");
  await waitFor(t, () => t.page.evaluate((area) => Boolean(document.querySelector(`${area} .row[data-kind="coll"] .row-rename`)), AREA), 8000);
  await t.page.keyboard.type(title);
  await t.page.keyboard.press("Enter");
  await waitFor(t, async () => (await stored(t))?.list?.[0]?.title === title, 8000);
  return (await stored(t))?.list?.[0]?.id ?? null;
}

export async function collectionsFirst(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  try {
    await collectionsStart(t, { openHome });
    const folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", DEMO);
    await openFolderDir(t, folder, "周报");
    await t.page.waitForSelector(docRow(folder, "周报/第 48 周周报.md"), { timeout: 10000 });
    t.check(!(await t.page.$(AREA)), "no collections area before the first collection");
    t.check(await t.page.evaluate(() => Boolean(document.querySelector('.sb-foot .icon-btn[aria-label="切换主题"]'))), "the theme toggle beside 设置");
    if (SHOTS) await shot(t, "01-empty");
    const labels = await openRowMenu(t, docRow(folder, "周报/第 48 周周报.md"));
    t.check(labels.includes("添加到合集"), "添加到合集 in a document's row menu", JSON.stringify(labels));
    await menuItem(t, "添加到合集", { hover: true });
    const sub = await menuText(t);
    t.check(sub.includes("还没有合集") && sub.includes("新建合集…"), "no collections yet: 新建合集… in its submenu", sub);
    if (SHOTS) await shot(t, "02-first-menu");
    await menuItem(t, "新建合集…");
    t.check(await waitFor(t, () => t.page.evaluate((area) => Boolean(document.querySelector(`${area} .row[data-kind="coll"] .row-rename`)), AREA), 8000), "the area there, the new collection's name being typed on its row");
    if (SHOTS) await shot(t, "03-first-naming");
    await t.page.keyboard.type("Q4 复盘");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await stored(t))?.list?.[0]?.title === "Q4 复盘", 8000), "named, kept in the data folder's workbench.json");
    const file = await fileOf(t, docRow(folder, "周报/第 48 周周报.md"));
    const list = (await stored(t)).list;
    t.check(list.length === 1 && list[0].items.length === 1 && list[0].items[0].file === file, "the reference by the file's id", JSON.stringify(list));
    t.check(list[0].items[0].hint?.path === "周报/第 48 周周报.md", "with its last path as a hint", JSON.stringify(list[0].items[0]));
    t.check(!(await exists(path.join(folder.root, ".gallery"))) && (await fs.readdir(folder.root)).sort().join() === ["Q4 目标与结果.md", "周报", "数据", "访谈"].sort().join(), "nothing written in the folder");
    const id = list[0].id;
    // (The row's name follows the file a moment after: the rename is written first, the sidebar told then. Waited for, not only
    // the two rows: the row seen in between still said 未命名合集, a failure now and then on a busy machine.)
    await waitFor(t, async () => { const now = await areaNow(t); return now.length === 2 && now[0].title === "Q4 复盘"; }, 5000);
    const rows = await areaNow(t);
    t.check(rows[0].kind === "coll" && rows[0].title === "Q4 复盘" && rows[1].kind === "doc" && rows[1].title === "第 48 周周报.md" && rows[1].depth === 1, "the collection's row and the reference's under it", JSON.stringify(rows));
    // Where it comes from: only in its tooltip and its menu's foot, not on the row.
    const tip = await t.page.evaluate((selector) => { const title = document.querySelector(`${selector} .row-title`); return { tip: title?.dataset.tip ?? null, sub: title?.dataset.sub ?? null }; }, itemRow(id, file));
    t.check(tip.tip === "来自 增长项目 › 周报" && tip.sub === "第 48 周周报.md", "the source in the tooltip", JSON.stringify(tip));
    await openRowMenu(t, itemRow(id, file));
    const foot = await menuText(t);
    t.check(foot.includes("增长项目 › 周报") && !foot.includes("删除") && !foot.includes("移到回收区"), "the source in the menu's foot, no delete of the file", foot);
    await t.press("Escape");
    // The folder's row says which collections hold it (its menu's foot).
    await openRowMenu(t, docRow(folder, "周报/第 48 周周报.md"));
    const folderFoot = await menuText(t);
    t.check(folderFoot.includes("合集「Q4 复盘」引用了这个文件"), "the folder row's menu names the collection", folderFoot);
    await t.press("Escape");
    // Added again: found, not doubled.
    await openRowMenu(t, docRow(folder, "周报/第 48 周周报.md"));
    await menuItem(t, "添加到合集", { hover: true });
    await menuItem(t, "Q4 复盘", { hover: true });
    await menuItem(t, "顶层，排在最后");
    await waitFor(t, async () => (await toastNow(t))?.text === "「第 48 周周报.md」已经在这个合集里", 5000);
    const toast = await toastNow(t);
    t.check(toast?.text === "「第 48 周周报.md」已经在这个合集里" && toast.detail === "要换位置，直接拖动它", "added again: said, not doubled", JSON.stringify(toast));
    t.check(await t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("located"), itemRow(id, file)), "the reference it already has shown");
    t.check((await stored(t)).list[0].items.length === 1, "one reference still");
    // Another file through the menu, the collection's own place submenu.
    await openRowMenu(t, docRow(folder, "Q4 目标与结果.md"));
    await menuItem(t, "添加到合集", { hover: true });
    await menuItem(t, "Q4 复盘", { hover: true });
    const places = await menuLabels(t);
    t.check(places.includes("顶层，排在最后") && places.includes("第 48 周周报.md 下面"), "where in it, asked", JSON.stringify(places));
    await menuItem(t, "顶层，排在最后");
    t.check(await waitFor(t, async () => (await stored(t)).list[0].items.length === 2, 5000), "a second reference");
    // No ＋ on the area's heading (the user's correction of 2026-12-13); its right-click menu's 新建合集 makes another.
    await t.page.hover(`${AREA} .sec-head`);
    await t.sleep(200);
    t.check(await t.page.evaluate((area) => !document.querySelector(`${area} .sec-head .row-act, ${area} .sec-actions`), AREA), "no ＋ on the area's heading");
    await newCollectionFromHead(t, waitFor, "报告");
    t.check(await waitFor(t, async () => (await stored(t)).list.length === 2 && (await stored(t)).list[1].title === "报告", 5000), "its menu's 新建合集 makes another");
    // An empty collection: no line under it.
    const empty = (await stored(t)).list[1].id;
    await t.page.waitForSelector(collRow(empty), { timeout: 5000 });
    if ((await t.page.evaluate((selector) => document.querySelector(selector).getAttribute("aria-expanded"), collRow(empty))) !== "true") await t.page.click(`${collRow(empty)} .row-title`);
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("aria-expanded") === "true", collRow(empty)), 3000), "the empty collection open");
    t.check(await t.page.evaluate((area) => !document.querySelector(`${area} .sb-note, ${area} .coll-empty`) && !document.querySelector(area).textContent.includes("把文件夹里的文档拖到这里"), AREA), "an empty collection: no line under it");
    // Left unnamed: gone again (Esc, and Enter on an empty name).
    for (const leave of ["Escape", "Enter"]) {
      await headMenu(t, "新建合集");
      t.check(await waitFor(t, () => t.page.evaluate((area) => Boolean(document.querySelector(`${area} .row[data-kind="coll"] .row-rename`)), AREA), 5000), `${leave}: the name being typed`);
      t.check(await waitFor(t, async () => (await stored(t)).list.length === 3, 5000), `${leave}: made while it is named`);
      if (leave === "Enter") { await t.page.keyboard.down("Control"); await t.page.keyboard.press("a"); await t.page.keyboard.up("Control"); await t.page.keyboard.press("Backspace"); }
      await t.page.keyboard.press(leave);
      t.check(await waitFor(t, async () => (await stored(t)).list.length === 2, 5000), `${leave} with no name: not made`, JSON.stringify((await stored(t)).list.map((each) => each.title)));
      t.check(await waitFor(t, async () => (await areaNow(t)).filter((row) => row.kind === "coll").length === 2, 3000), `${leave}: its row gone`, JSON.stringify(await areaNow(t)));
      t.check(!(await toastNow(t))?.text?.startsWith("已删除合集"), `${leave}: nothing said`, JSON.stringify(await toastNow(t)));
    }
    if (SHOTS) {
      await t.page.click(collRow(id));
      await shot(t, "04-area");
    }
  } finally {
    await collectionsEnd(t);
  }
}
const area = (t) => t.page.evaluate((area) => [...document.querySelectorAll(`${area} .row`)].map((row) => `${"  ".repeat(Number(row.dataset.depth))}${row.dataset.kind}:${row.querySelector(".row-title")?.textContent ?? ""}`).join("\n"), AREA);
const itemsSaid = (items) => items.map((item) => (item.collection ? `c:${item.title}` : `f:${item.file}`) + (item.children?.length ? `(${itemsSaid(item.children)})` : "")).join(",");
// The area's heading's right-click menu (新建合集, 全部折叠 or 全部展开 / 删除合集 or 删除所有合集): `label` chosen.
async function headMenu(t, label) {
  const at = await t.page.evaluate((area) => { const rect = document.querySelector(`${area} > .sec-head`).getBoundingClientRect(); return { x: rect.left + 30, y: rect.top + rect.height / 2 }; }, AREA);
  await t.page.mouse.click(at.x, at.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.sleep(120);
  return menuItem(t, label);
}
const newCollectionFromHead = async (t, waitFor, title) => {
  await headMenu(t, "新建合集");
  await waitFor(t, () => t.page.evaluate((area) => Boolean(document.querySelector(`${area} .row[data-kind="coll"] .row-rename`)), AREA), 5000);
  await t.page.keyboard.type(title);
  await t.page.keyboard.press("Enter");
};
const plusOn = async (t, selector) => {
  await t.page.hover(selector);
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="在这个合集里新建"]`).click(), selector);
};

export async function collectionsDrag(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  try {
    await collectionsStart(t, { openHome });
    const folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", DEMO);
    await openFolderDir(t, folder, "周报");
    await t.page.waitForSelector(docRow(folder, "周报/第 49 周周报.md"), { timeout: 10000 });
    const goals = await fileOf(t, docRow(folder, "Q4 目标与结果.md"));
    const w48 = await fileOf(t, docRow(folder, "周报/第 48 周周报.md"));
    const w49 = await fileOf(t, docRow(folder, "周报/第 49 周周报.md"));
    const id = await firstCollection(t, waitFor, folder, "Q4 目标与结果.md", "Q4 复盘");
    await t.page.waitForSelector(itemRow(id, goals), { timeout: 5000 });
    // From the folder onto the middle of a reference: 加入合集 (添加引用 until the user's 2026-12-17 item 38), under it.
    const onGoals = await boxOf(t, itemRow(id, goals));
    const add = await dragTo(t, docRow(folder, "周报/第 48 周周报.md"), { x: onGoals.x, y: onGoals.y }, { look: ghostNow, held: async () => { if (SHOTS) await shot(t, "09-drag-add"); } });
    t.check(add?.badge === "加入合集" && /\badd\b/.test(add.kind ?? ""), "the badge says 加入合集", JSON.stringify(add));
    t.check(add?.where === null, "no card under it (the user's of 2026-12-13: it hid the blue line)", JSON.stringify(add));
    t.check(add?.blue.includes(goals), "the reference it goes under in blue", JSON.stringify(add));
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === `f:${goals}(f:${w48})`, 5000), "added under it", JSON.stringify((await stored(t)).list[0].items));
    t.check(await exists(path.join(folder.root, "周报", "第 48 周周报.md")), "the file where it was");
    // Onto the collection's row (its top half): the last of its top level.
    const onColl = await boxOf(t, collRow(id));
    await dragTo(t, docRow(folder, "周报/第 49 周周报.md"), { x: onColl.x, y: onColl.top + 6 });
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === `f:${goals}(f:${w48}),f:${w49}`, 5000), "onto the collection: its last", JSON.stringify((await stored(t)).list[0].items));
    // Within the collection: no badge (调整位置 gone, the user's 2026-12-17 item 38), the line, only the collection changed.
    await t.page.waitForSelector(itemRow(id, w49), { timeout: 5000 });
    const top = await boxOf(t, itemRow(id, goals));
    const reorder = await dragTo(t, itemRow(id, w49), { x: top.x, y: top.top + 3 }, { look: ghostNow, held: async () => { if (SHOTS) await shot(t, "11-drag-reorder"); } });
    t.check(reorder?.badge === null && reorder.line, "no badge, a line where it goes", JSON.stringify(reorder));
    t.check(reorder?.where === null, "no card under it", JSON.stringify(reorder));
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === `f:${w49},f:${goals}(f:${w48})`, 5000), "moved before it", JSON.stringify((await stored(t)).list[0].items));
    // Onto a folder's column: not allowed, nothing moves.
    const filesBefore = (await fs.readdir(path.join(folder.root, "周报"))).sort().join();
    const before = itemsSaid((await stored(t)).list[0].items);
    const onFolder = await boxOf(t, docRow(folder, "周报/第 49 周周报.md"));
    const no = await dragTo(t, itemRow(id, w49), { x: onFolder.x, y: onFolder.y }, { look: ghostNow, held: async () => { if (SHOTS) await shot(t, "12-drag-no"); } });
    t.check(no?.badge === "不能放进文件夹" && /\bno\b/.test(no.kind ?? "") && no.no, "the badge says 不能放进文件夹, the ghost looks it", JSON.stringify(no));
    t.check(no?.where === null && !no.line && no.blue.length === 0, "no line, nothing blue, nothing under the ghost (the user's 2026-12-18 item 86: its badge says 不能放进文件夹)", JSON.stringify(no));
    await t.sleep(400);
    t.check(itemsSaid((await stored(t)).list[0].items) === before && (await fs.readdir(path.join(folder.root, "周报"))).sort().join() === filesBefore, "nothing moved");
    // A folder's own drag still says 移动文件 (3p), cancelled with Esc.
    const onData = await boxOf(t, `${section(folder)} .row.folder-dir[data-path="数据"]`);
    const start = await boxOf(t, docRow(folder, "周报/第 49 周周报.md"));
    await t.page.mouse.move(start.x, start.y);
    await t.page.mouse.down();
    await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
    await t.page.mouse.move(onData.x, onData.y, { steps: 14 });
    await t.sleep(350);
    const move = await ghostNow(t);
    if (SHOTS) await shot(t, "10-drag-move");
    await t.page.keyboard.press("Escape");
    await t.page.mouse.up();
    t.check(move.badge === "移动文件", "a folder's drag: 移动文件", JSON.stringify(move));
    t.check(await exists(path.join(folder.root, "周报", "第 49 周周报.md")), "Esc: not moved");
    // A collection's row dragged above another.
    await newCollectionFromHead(t, waitFor, "报告");
    await waitFor(t, async () => (await stored(t)).list.length === 2, 5000);
    const second = (await stored(t)).list[1].id;
    await t.page.waitForSelector(collRow(second), { timeout: 5000 });
    const first = await boxOf(t, collRow(id));
    await dragTo(t, collRow(second), { x: first.x, y: first.top + 3 });
    t.check(await waitFor(t, async () => (await stored(t)).list.map((each) => each.title).join() === "报告,Q4 复盘", 5000), "the collections' order", JSON.stringify((await stored(t)).list.map((each) => each.title)));
  } finally {
    await collectionsEnd(t);
  }
}

export async function collectionsNesting(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  try {
    await collectionsStart(t, { openHome });
    const folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", DEMO);
    await openFolderDir(t, folder, "周报");
    await openFolderDir(t, folder, "访谈");
    await t.page.waitForSelector(docRow(folder, "访谈/用户访谈纪要.md"), { timeout: 10000 });
    const goals = await fileOf(t, docRow(folder, "Q4 目标与结果.md"));
    const w48 = await fileOf(t, docRow(folder, "周报/第 48 周周报.md"));
    const notes = await fileOf(t, docRow(folder, "访谈/用户访谈纪要.md"));
    const id = await firstCollection(t, waitFor, folder, "Q4 目标与结果.md", "Q4 复盘");
    // Under a reference, through the menu's place.
    await openRowMenu(t, docRow(folder, "周报/第 48 周周报.md"));
    await menuItem(t, "添加到合集", { hover: true });
    await menuItem(t, "Q4 复盘", { hover: true });
    if (SHOTS) await shot(t, "15-add-place");
    await menuItem(t, "Q4 目标与结果.md 下面");
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === `f:${goals}(f:${w48})`, 5000), "under the reference", JSON.stringify((await stored(t)).list[0].items));
    t.check(await waitFor(t, async () => (await area(t)).includes("    doc:第 48 周周报.md"), 5000), "shown under it, opened", await area(t));
    // A sub-collection, named on its row.
    const menu = await openRowMenu(t, collRow(id));
    t.check(menu.includes("新建子合集") && !menu.includes("新建分组"), "新建子合集 in the collection's menu", JSON.stringify(menu));
    await menuItem(t, "新建子合集");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(`${selector} .row-rename`)), `${AREA} .row[data-kind="coll"][data-parent="${id}"]`), 5000), "the sub-collection named on its row");
    await t.page.keyboard.type("访谈");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await stored(t)).list[0].items.some((item) => item.collection && item.title === "访谈"), 5000), "the sub-collection kept", JSON.stringify((await stored(t)).list[0].items));
    const sub = (await stored(t)).list[0].items.find((item) => item.collection).collection;
    await openRowMenu(t, docRow(folder, "访谈/用户访谈纪要.md"));
    await menuItem(t, "添加到合集", { hover: true });
    await menuItem(t, "Q4 复盘", { hover: true });
    await menuItem(t, "子合集「访谈」里");
    const nested = `f:${goals}(f:${w48}),c:访谈(f:${notes})`;
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === nested, 5000), "into the sub-collection", JSON.stringify((await stored(t)).list[0].items));
    await waitFor(t, async () => (await area(t)).includes("    doc:用户访谈纪要.md"), 5000);
    const look = await areaNow(t);
    const subRow = look.find((row) => row.kind === "coll" && row.coll === sub);
    t.check(subRow?.title === "访谈" && subRow.depth === 1 && Boolean(await t.page.$(`${collRow(sub)} .row-icon`)), "the sub-collection: a collection's row, one level in", JSON.stringify(look));
    if (SHOTS) { await t.page.mouse.move(600, 400); await shot(t, "05-nested"); }
    // Dragged out of it (above the first reference), and back into it (the middle of its row).
    const onGoals = await boxOf(t, itemRow(id, goals));
    await dragTo(t, itemRow(sub, notes), { x: onGoals.x, y: onGoals.top + 3 });
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === `f:${notes},f:${goals}(f:${w48}),c:访谈`, 5000), "dragged out of the sub-collection", JSON.stringify((await stored(t)).list[0].items));
    await t.page.waitForSelector(itemRow(id, notes), { timeout: 5000 });
    const onSub = await boxOf(t, collRow(sub));
    const into = await dragTo(t, itemRow(id, notes), { x: onSub.x, y: onSub.y }, { look: ghostNow });
    t.check(into?.badge === null && into.where === null, "no badge, no card", JSON.stringify(into));
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === nested, 5000), "dragged into it", JSON.stringify((await stored(t)).list[0].items));
    // 删除这个合集 on it: gone with what it holds, the files untouched; 撤销 puts it back.
    await t.page.waitForSelector(collRow(sub), { timeout: 5000 });
    const subMenu = await openRowMenu(t, collRow(sub));
    t.check(JSON.stringify(subMenu) === JSON.stringify(["重命名", "新建子合集", "默认新建位置", "删除这个合集"]), "a sub-collection's menu: a collection's", JSON.stringify(subMenu));
    await menuItem(t, "删除这个合集");
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === `f:${goals}(f:${w48})`, 5000), "the sub-collection gone", JSON.stringify((await stored(t)).list[0].items));
    t.check(await exists(path.join(folder.root, "访谈", "用户访谈纪要.md")), "its file untouched");
    await waitFor(t, async () => (await toastNow(t))?.text === "已删除合集「访谈」", 5000);
    const toast = await toastNow(t);
    t.check(toast?.text === "已删除合集「访谈」" && toast.detail === "文件都不动" && toast.button === "撤销", "said, with 撤销", JSON.stringify(toast));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === nested, 5000), "撤销: the sub-collection back", JSON.stringify((await stored(t)).list[0].items));
    // The same file in another collection too.
    await newCollectionFromHead(t, waitFor, "报告");
    await waitFor(t, async () => (await stored(t)).list.length === 2, 5000);
    await openRowMenu(t, itemRow(id, w48));
    await menuItem(t, "添加到其他合集…", { hover: true });
    const others = await menuLabels(t);
    t.check(others.includes("报告") && !others.includes("Q4 复盘"), "its own collection not offered", JSON.stringify(others));
    await menuItem(t, "报告");
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[1].items) === `f:${w48}`, 5000), "another collection may hold the same file", JSON.stringify((await stored(t)).list));
    // A collection dragged onto the middle of another's row: nested in it, last; dragged onto the top of that row: out again, above it.
    const report = (await stored(t)).list[1].id;
    await t.page.waitForSelector(collRow(report), { timeout: 5000 });
    const onQ4 = await boxOf(t, collRow(id));
    await dragTo(t, collRow(report), { x: onQ4.x, y: onQ4.y });
    t.check(await waitFor(t, async () => (await stored(t)).list.length === 1 && itemsSaid((await stored(t)).list[0].items) === `${nested},c:报告(f:${w48})`, 5000), "nested in Q4 复盘, last", JSON.stringify((await stored(t)).list));
    t.check((await stored(t)).list[0].items.at(-1).collection === report, "the same collection, its id kept");
    await t.page.waitForSelector(`${collRow(report)}[data-parent="${id}"]`, { timeout: 5000 });
    const top = await boxOf(t, collRow(id));
    await dragTo(t, collRow(report), { x: top.x, y: top.top + 3 });
    t.check(await waitFor(t, async () => (await stored(t)).list.map((each) => each.title).join() === "报告,Q4 复盘" && itemsSaid((await stored(t)).list[0].items) === `f:${w48}` && itemsSaid((await stored(t)).list[1].items) === nested, 5000), "out again, above it", JSON.stringify((await stored(t)).list));
  } finally {
    await collectionsEnd(t);
  }
}

export async function collectionsRename(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  try {
    await collectionsStart(t, { openHome });
    const folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", DEMO);
    await openFolderDir(t, folder, "周报");
    await t.page.waitForSelector(docRow(folder, "周报/第 48 周周报.md"), { timeout: 10000 });
    const w48 = await fileOf(t, docRow(folder, "周报/第 48 周周报.md"));
    const id = await firstCollection(t, waitFor, folder, "周报/第 48 周周报.md", "Q4 复盘");
    await t.page.waitForSelector(itemRow(id, w48), { timeout: 5000 });
    // F2 on its row (a double click opens a tab since the user's 2026-12-17, item 56): the file's name, the stem selected.
    await t.page.click(`${itemRow(id, w48)} .row-title`);
    await t.sleep(150);
    await t.page.keyboard.press("F2");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(`${selector} .row-rename`)), itemRow(id, w48)), 5000), "renamed on its row");
    const box = await t.page.evaluate((selector) => { const input = document.querySelector(`${selector} .row-rename`); return { value: input.value, start: input.selectionStart, end: input.selectionEnd }; }, itemRow(id, w48));
    t.check(box.value === "第 48 周周报.md" && box.start === 0 && box.end === "第 48 周周报".length, "the file's name, its stem selected", JSON.stringify(box));
    await t.page.keyboard.type("第 48 周周报（终版）");
    await t.page.keyboard.press("Enter");
    // The destination can appear while the old name is still being retired. Check the completed
    // rename with both names in one directory reading, then read the document at the new name.
    t.check(await waitFor(t, async () => {
      const names = await fs.readdir(path.join(folder.root, "周报"));
      return names.includes("第 48 周周报（终版）.md") && !names.includes("第 48 周周报.md");
    }, 8000), "the file renamed on disk, not a copy");
    t.check((await fs.readFile(path.join(folder.root, "周报", "第 48 周周报（终版）.md"), "utf8")) === DEMO["周报/第 48 周周报.md"], "the report's contents intact");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "周报/第 48 周周报（终版）.md")), 8000), "its folder's row follows");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(`${selector} .row-title`)?.textContent, itemRow(id, w48)).then((text) => text === "第 48 周周报（终版）.md"), 8000), "the collection's row, the same reference, renamed");
    t.check((await stored(t)).list[0].items[0].file === w48, "the reference by the same file id", JSON.stringify((await stored(t)).list[0]));
    // Renamed in the folder: the collection follows.
    await t.page.click(`${docRow(folder, "周报/第 48 周周报（终版）.md")} .row-title`);
    await t.sleep(150);
    await t.page.keyboard.press("F2");
    await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(`${selector} .row-rename`)), docRow(folder, "周报/第 48 周周报（终版）.md")), 5000);
    await t.page.keyboard.type("周报 48");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(`${selector} .row-title`)?.textContent, itemRow(id, w48)).then((text) => text === "周报 48.md"), 8000), "renamed in its folder: the collection's row follows");
    // The collection's own name: on its row (F2; a double click on it only opens or shuts it once).
    await t.page.click(`${collRow(id)} .row-title`);
    await t.sleep(150);
    await t.page.keyboard.press("F2");
    await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(`${selector} .row-rename`)), collRow(id)), 5000);
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("a");
    await t.page.keyboard.up("Control");
    await t.page.keyboard.type("年度复盘");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await stored(t)).list[0].title === "年度复盘", 5000), "the collection renamed");
    t.check((await fs.readdir(path.join(folder.root))).sort().join() === ["Q4 目标与结果.md", "周报", "数据", "访谈"].sort().join(), "no folder named after it");
  } finally {
    await collectionsEnd(t);
  }
}

export async function collectionsRemove(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  try {
    await collectionsStart(t, { openHome });
    const folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", DEMO);
    await openFolderDir(t, folder, "周报");
    await t.page.waitForSelector(docRow(folder, "周报/第 48 周周报.md"), { timeout: 10000 });
    const goals = await fileOf(t, docRow(folder, "Q4 目标与结果.md"));
    const w48 = await fileOf(t, docRow(folder, "周报/第 48 周周报.md"));
    const id = await firstCollection(t, waitFor, folder, "Q4 目标与结果.md", "Q4 复盘");
    const onColl = await boxOf(t, collRow(id));
    await dragTo(t, docRow(folder, "周报/第 48 周周报.md"), { x: onColl.x, y: onColl.top + 6 });
    await waitFor(t, async () => (await stored(t)).list[0].items.length === 2, 5000);
    await t.page.waitForSelector(itemRow(id, w48), { timeout: 5000 });
    // A reference's menu: 移出合集, no delete of the file.
    const labels = await openRowMenu(t, itemRow(id, w48));
    t.check(labels.includes("移出合集") && !labels.some((label) => /删除|回收/.test(label)), "移出合集, nothing that deletes the file", JSON.stringify(labels));
    if (SHOTS) await shot(t, "19-item-menu");
    await menuItem(t, "移出合集");
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === `f:${goals}`, 5000), "out of the collection");
    t.check(await exists(path.join(folder.root, "周报", "第 48 周周报.md")), "the file untouched");
    await waitFor(t, async () => (await toastNow(t))?.text === "已把「第 48 周周报.md」移出「Q4 复盘」", 5000);
    const toast = await toastNow(t);
    t.check(toast?.detail === "文件不受影响" && toast.button === "撤销" && toast.centred, "said at the bottom in the middle, with 撤销", JSON.stringify(toast));
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => itemsSaid((await stored(t)).list[0].items) === `f:${goals},f:${w48}`, 5000), "撤销: back where it was");
    // 删除这个合集: no question, not red, 撤销.
    await t.sleep(300);
    const collLabels = await openRowMenu(t, collRow(id));
    t.check(JSON.stringify(collLabels) === JSON.stringify(["重命名", "新建子合集", "默认新建位置", "删除这个合集"]), "the collection's menu", JSON.stringify(collLabels));
    t.check(!(await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((item) => item.textContent.includes("删除这个合集"))?.classList.contains("danger"))), "删除这个合集 not red");
    t.check((await menuText(t)).includes("删除合集只删这份组织，文件都不动。"), "its foot says the files stay");
    if (SHOTS) await shot(t, "08-collection-menu");
    await menuItem(t, "删除这个合集");
    t.check(await waitFor(t, async () => (await stored(t)).list.length === 0, 5000), "deleted, no question");
    t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".dialog")))), "no dialog");
    t.check(await waitFor(t, async () => !(await t.page.$(AREA)), 5000), "the area gone with the last collection");
    await waitFor(t, async () => (await toastNow(t))?.text === "已删除合集「Q4 复盘」", 5000);
    const gone = await toastNow(t);
    t.check(gone?.detail === "文件都不动" && gone.button === "撤销", "said, with 撤销", JSON.stringify(gone));
    t.check(await exists(path.join(folder.root, "Q4 目标与结果.md")) && await exists(path.join(folder.root, "周报", "第 48 周周报.md")), "the files untouched");
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await stored(t)).list.length === 1 && itemsSaid((await stored(t)).list[0].items) === `f:${goals},f:${w48}`, 5000), "撤销: the collection back, as it was");
    t.check(await waitFor(t, async () => Boolean(await t.page.$(collRow(id))), 5000), "its row back");
  } finally {
    await collectionsEnd(t);
  }
}

export async function collectionsNew(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  try {
    await collectionsStart(t, { openHome });
    const folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", DEMO);
    await openFolderDir(t, folder, "周报");
    await t.page.waitForSelector(docRow(folder, "周报/第 48 周周报.md"), { timeout: 10000 });
    const id = await firstCollection(t, waitFor, folder, "周报/第 48 周周报.md", "Q4 复盘");
    const weekly = async () => (await fs.readdir(path.join(folder.root, "周报")).catch(() => [])).filter((name) => !name.startsWith(".")).sort();
    const known = await weekly();
    // ＋ on the collection: where to put the file.
    await plusOn(t, collRow(id));
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    const text = await menuText(t);
    const labels = await menuLabels(t);
    t.check(text.includes("在「Q4 复盘」里新建，文件放在") && labels.includes("增长项目 › 周报") && labels.includes("增长项目") && labels.includes("记住为这个合集的默认新建位置"), "the location menu", JSON.stringify(labels));
    // Remembered (the switch: the menu stays), then the place.
    await menuItem(t, "记住为这个合集的默认新建位置");
    await t.sleep(200);
    t.check(await t.page.evaluate(() => Boolean(document.querySelector(".menu .menu-item"))), "the switch leaves the menu open");
    if (SHOTS) await shot(t, "13-new-where");
    await menuItem(t, "增长项目 › 周报");
    t.check(await waitFor(t, async () => (await weekly()).length === known.length + 1, 8000), "a file made in 周报", JSON.stringify(await weekly()));
    t.check(await waitFor(t, async () => (await stored(t)).list[0].items.length === 2, 5000), "its reference in the collection", JSON.stringify((await stored(t)).list[0]));
    const home = (await stored(t)).list[0].home;
    t.check(home?.folder === folder.id.slice(3) && home.dir === "周报", "the place remembered", JSON.stringify(home));
    t.check(await waitFor(t, () => t.page.evaluate((area) => Boolean(document.querySelector(`${area} .row.selected`)), AREA), 8000), "opened, its row in the collection selected");
    // ＋ again: made there directly.
    await t.press("Escape");
    await t.sleep(300);
    await plusOn(t, collRow(id));
    t.check(await waitFor(t, async () => (await weekly()).length === known.length + 2, 8000), "remembered: the next made there with no menu", JSON.stringify(await weekly()));
    t.check(await waitFor(t, async () => (await stored(t)).list[0].items.length === 3, 5000), "its reference too");
    // The collection's menu tells where; the place gone (周报 renamed outside): the menu says so, nothing remade by itself.
    await t.press("Escape");
    await t.sleep(400);
    await openRowMenu(t, collRow(id));
    t.check((await menuText(t)).includes("增长项目 › 周报"), "默认新建位置 shows the place", await menuText(t));
    await t.press("Escape");
    await fs.rename(path.join(folder.root, "周报"), path.join(folder.root, "周报-旧"));
    t.check(await waitFor(t, async () => {
      const answer = await t.page.evaluate(async () => (await (await fetch("/__gallery/workspace/collections")).json()).collections?.[0]?.home ?? null);
      return answer?.ok === false;
    }, 10000), "the place known gone");
    await plusOn(t, collRow(id));
    await t.page.waitForSelector(".menu .coll-warn", { timeout: 5000 });
    const warn = await t.page.evaluate(() => document.querySelector(".menu .coll-warn")?.textContent ?? "");
    t.check(warn.includes("记住的位置「增长项目 › 周报」里的文件夹不在了") && warn.includes("Gallery 不会重建它"), "the menu says the place is gone", warn);
    if (SHOTS) await shot(t, "14-new-gone");
    await t.press("Escape");
    await t.sleep(300);
    t.check(!(await exists(path.join(folder.root, "周报"))), "not made again by itself");
  } finally {
    await collectionsEnd(t);
  }
}

export async function collectionsDeleteToast(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  try {
    await collectionsStart(t, { openHome });
    const folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", DEMO);
    await openFolderDir(t, folder, "周报");
    await t.page.waitForSelector(docRow(folder, "周报/第 48 周周报.md"), { timeout: 10000 });
    const w48 = await fileOf(t, docRow(folder, "周报/第 48 周周报.md"));
    const id = await firstCollection(t, waitFor, folder, "周报/第 48 周周报.md", "Q4 复盘");
    const trash = async () => {
      await t.page.waitForSelector(docRow(folder, "周报/第 48 周周报.md"), { timeout: 8000 });
      await openRowMenu(t, docRow(folder, "周报/第 48 周周报.md"));
      await menuItem(t, "移到回收区");
      await waitFor(t, async () => (await toastNow(t))?.text === "「第 48 周周报.md」已移至回收区", 8000);
    };
    await trash();
    t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".dialog")))), "no question");
    const toast = await toastNow(t);
    t.check(toast?.detail === "合集「Q4 复盘」里有 1 个引用显示缺失" && toast.button === "撤销", "the toast names the collection", JSON.stringify(toast));
    if (SHOTS) await shot(t, "20-delete-toast");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("coll-missing"), itemRow(id, w48)), 8000), "the reference shows 缺失");
    await clickToast(t, "撤销");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "周报", "第 48 周周报.md")), 8000), "撤销: the file back");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("coll-missing") === false, itemRow(id, w48)), 8000), "the reference reconnected");
    // Its page while missing: where it was, why.
    await t.sleep(500);
    await trash();
    await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("coll-missing"), itemRow(id, w48)), 8000);
    const row = await areaNow(t);
    t.check(row.some((each) => each.missing && each.tag === "缺失" && each.title === "第 48 周周报.md"), "缺失 at the row's end", JSON.stringify(row));
    await t.page.click(itemRow(id, w48));
    await t.page.waitForSelector(".coll-missing-view", { timeout: 5000 });
    const page = await t.page.evaluate(() => ({ title: document.querySelector(".coll-missing-view h1")?.textContent, text: document.querySelector(".coll-missing-view p")?.textContent, tag: document.querySelector(".coll-missing-tag")?.textContent, crumb: document.querySelector(".coll-missing-view .crumb")?.textContent }));
    t.check(page.title === "找不到「第 48 周周报.md」" && page.tag === "缺失" && page.crumb === "第 48 周周报.md", "its page", JSON.stringify(page));
    t.check(page.text?.includes("上次在 增长项目 › 周报 › 第 48 周周报.md。") && page.text.includes("它在回收站里"), "where it was, and why", JSON.stringify(page));
    if (SHOTS) await shot(t, "16-missing-trashed");
    await t.press("Escape");
    t.check(await waitFor(t, async () => !(await t.page.$(".coll-missing-view")), 3000), "Esc: closed");
  } finally {
    await collectionsEnd(t);
  }
}

const NATIVE = "11111111-1111-4111-8111-111111111111";
const galleryDoc = (title) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="${NATIVE}">
<title>${title}</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
  <p>${"访谈记录。".repeat(300)}</p>
</main>
</body>
</html>
`;

export async function collectionsMissing(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  try {
    await collectionsStart(t, { openHome });
    const folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", { ...DEMO, "访谈/访谈-李女士.html": galleryDoc("访谈-李女士") });
    await openFolderDir(t, folder, "访谈");
    await t.page.waitForSelector(docRow(folder, "访谈/访谈-李女士.html"), { timeout: 10000 });
    const file = await fileOf(t, docRow(folder, "访谈/访谈-李女士.html"));
    const id = await firstCollection(t, waitFor, folder, "访谈/访谈-李女士.html", "Q4 复盘");
    // While Gallery is not running: the file gone, two with its document ID come (a copy each: no inode the same).
    await t.restart({ between: async () => {
      const text = await fs.readFile(path.join(folder.root, "访谈", "访谈-李女士.html"), "utf8");
      await write(path.join(folder.root, "访谈", "归档", "访谈-李女士.html"), text);
      await write(path.join(folder.root, "访谈-李女士 副本.html"), text);
      await fs.rm(path.join(folder.root, "访谈", "访谈-李女士.html"));
    } });
    await openHome(t);
    await t.page.waitForSelector(itemRow(id, file), { timeout: 10000 });
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("coll-missing"), itemRow(id, file)), 10000), "two files alike: not reconnected by itself", JSON.stringify(await t.page.evaluate(async () => (await (await fetch("/__gallery/workspace/collections")).json()).collections?.[0]?.items)));
    await t.page.click(itemRow(id, file));
    await t.page.waitForSelector(".coll-missing-view", { timeout: 5000 });
    t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".coll-cand").length === 2), 8000), "both offered", await t.page.evaluate(() => document.querySelector(".coll-missing-view")?.textContent));
    const offered = await t.page.evaluate(() => [...document.querySelectorAll(".coll-cand")].map((node) => ({ name: node.querySelector(".coll-cand-name")?.textContent, meta: node.querySelector(".coll-cand-meta")?.textContent })));
    t.check(offered.some((each) => each.name === "访谈-李女士.html" && each.meta?.includes("增长项目 › 访谈 › 归档")) && offered.some((each) => each.name === "访谈-李女士 副本.html"), "each with where it is", JSON.stringify(offered));
    t.check(offered.every((each) => each.meta?.includes("文档 ID 相同")), "why each is offered", JSON.stringify(offered));
    if (SHOTS) await shot(t, "17-missing");
    // 指向它: the reference points at it, the record's id kept.
    const pick = offered.findIndex((each) => each.name === "访谈-李女士.html");
    await t.page.evaluate((index) => document.querySelectorAll(".coll-cand button")[index].click(), pick);
    t.check(await waitFor(t, async () => !(await t.page.$(".coll-missing-view")), 8000), "the page closed");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => { const row = document.querySelector(selector); return Boolean(row) && !row.classList.contains("coll-missing") && row.querySelector(".row-title")?.dataset.tip === "来自 增长项目 › 访谈 › 归档"; }, itemRow(id, file)), 8000), "reconnected to the one picked");
    t.check((await stored(t)).list[0].items[0].file === file, "the same reference", JSON.stringify((await stored(t)).list[0].items));
  } finally {
    await collectionsEnd(t);
  }
}

// The area heading's 全部展开 only where there is something to open (find-and-text of the UI polish of 2026-12-13, G): a collection of
// documents laid out flat has a menu of 新建合集 and 全部折叠 alone; a sub-collection in it brings 全部展开 (GALLERY_3B_SHOTS: both menus).
export async function collectionsFoldItem(t, { waitFor, workbenchPost }) {
  const openHome = openUnifiedHome; // no documents' tree to wait for
  // The heading's right-click menu: its rows' words (a picture of it first, SHOTS).
  const headLabels = async (name) => {
    const at = await t.page.evaluate((area) => { const rect = document.querySelector(`${area} > .sec-head`).getBoundingClientRect(); return { x: rect.left + 30, y: rect.top + rect.height / 2 }; }, AREA);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await t.sleep(200);
    const labels = await menuLabels(t);
    if (SHOTS) await shot(t, name);
    await t.press("Escape");
    await t.sleep(250);
    return labels;
  };
  try {
    await collectionsStart(t, { openHome });
    const folder = await makeFolder(t, { openHome, workbenchPost }, "增长项目", DEMO);
    await t.page.waitForSelector(docRow(folder, "Q4 目标与结果.md"), { timeout: 10000 });
    const id = await firstCollection(t, waitFor, folder, "Q4 目标与结果.md", "Q4 复盘");
    // 全部折叠 while a collection is open, 全部展开 while none is
    const fold = () => t.page.evaluate(async () => (Object.keys((await import("/src/workbench/app/state/tree.ts")).treeStore.get().expanded).some((key) => key.startsWith("coll:")) ? "全部折叠" : "全部展开"));
    let want = await fold();
    const flat = await headLabels("20-fold-flat");
    t.check(JSON.stringify(flat) === JSON.stringify(["新建合集", want, "删除合集"]), `a collection of documents alone: 新建合集, ${want} (one row for both) and 删除合集`, JSON.stringify(flat));
    // A sub-collection in it: something to open.
    await openRowMenu(t, collRow(id));
    await menuItem(t, "新建子合集");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(`${selector} .row-rename`)), `${AREA} .row[data-kind="coll"][data-parent="${id}"]`), 5000), "the sub-collection named on its row");
    await t.page.keyboard.type("访谈");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await stored(t)).list[0].items.some((item) => item.collection && item.title === "访谈"), 5000), "the sub-collection kept");
    want = await fold();
    const nested = await headLabels("21-fold-nested");
    t.check(want === "全部折叠" && JSON.stringify(nested) === JSON.stringify(["新建合集", "全部折叠", "删除合集"]), "with a sub-collection in it, open: 全部折叠, the one row (a sub-collection is no collection of the area's: 删除合集 still)", JSON.stringify({ want, nested }));
  } finally {
    await collectionsEnd(t);
  }
}

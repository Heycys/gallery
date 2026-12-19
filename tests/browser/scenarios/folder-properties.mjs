import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's Markdown front matter changed in its property table (docs/folders.md "The properties", stage P2d;
// the design approved 2026-12-05, properties-spec.md). folderProperties: folded to a line with "+N", opened by a click,
// remembered for the tab, folded by 收起 and by Esc; a value, a key, a list's tags (Enter, a comma, an input method's
// "，", ×, Backspace), a box, a row added (添加属性, Enter on from key to value and on to the next row) and one deleted
// from its grip's menu, each written into the .md's front matter alone (the file's bytes compared), the page's blocks
// never shown anew and the reader's words in a paragraph not saved yet kept through a write. folderPropertiesNested: a
// key with rows under it opened, a value two levels down changed, a list of maps given an item and one taken away, an
// anchor's rows read only with why, a comment's row. folderPropertiesFirst: a file with no front matter offers 添加属性
// on the right of 添加图标 (of the page's icon once it has one: md-page-top, 2026-12-13); the first property writes one at
// the file's start, the body as it was; the table's foot a + and a − (the last property deleted) with 收起 under the values;
// the last property deleted takes the front matter with it and leaves no bar (no 收起, no line), Ctrl+Z putting it back.
// Stage P2f: folderPropertiesUndo: each change a step of the page's undo among the text's (Ctrl+Z on the page and in the
// table, Ctrl+Y), the file byte for byte as it was, words typed in a cell undone by the browser first, the table opened to
// show an undo, an undo merged with another property changed outside since and refused (a card) for the same one.
// folderPropertiesPanel: a change of a front matter changed meanwhile a card of the editor's conflict panel, beside a
// paragraph's, naming the property (one panel, the bar flagged). folderPropertiesReview: someone else's change of the
// front matter marked in the table and on the folded line as the page's blocks are (a value's words, a row added, a row
// taken out a ghost, a tag), counted on the review bar and no longer "看不到的改动", the reader's own change never marked,
// the red switch, 撤回.

const SHOTS = process.env.GALLERY_P2D_SHOTS ?? "";

const NOTE = [
  "---",
  "title: 读书笔记",
  "tags:",
  "  - 读书",
  "  - 设计",
  "aliases: [设计心理学笔记]",
  "created: 2026-11-28 21:40",
  "status: 在读",
  "rating: 4",
  "finished: false",
  "cssclasses:",
  "  - wide-page",
  "---",
  "",
  "第一段，原来的字。",
  "",
  "第二段，留给读者。",
  "",
].join("\n");

const NESTED = [
  "---",
  "layout: home",
  "hero:",
  "  name: Gallery",
  "  text: 让 Agent 写的文档能直接改",
  "  actions:",
  "    - theme: brand",
  "      text: 快速开始",
  "      link: /guide/getting-started",
  "    - theme: alt",
  "      text: 在 GitHub 上看",
  "      link: https://github.com/example/gallery",
  "# 下面几项给侧栏用",
  "defaults: &defaults",
  "  sidebar: true",
  "page: *defaults",
  "---",
  "",
  "首页正文。",
  "",
].join("\n");

// A folder beside the studio's workspace holding `files`, registered; `name`'s page opened on its own (the editor started).
// `marks`: 显示变更 on (the harness has it off).
async function openNote(t, { openHome, workbenchPost }, files, name, setup = null, { marks = false } = {}) {
  const root = path.join(t.root, "props");
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  for (const [file, text] of Object.entries(files)) await fs.writeFile(path.join(root, file), text);
  await setup?.(root);
  const folder = { root, id: null };
  if (SHOTS || process.env.GALLERY_P2F_SHOTS) await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  if (marks) await t.page.evaluate(() => localStorage.setItem("gallery:preferences", JSON.stringify({ editFrame: true, showChanges: true })));
  const doc = await t.page.evaluate(async (id, name) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === name)?.id ?? null, folder.id, name);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  const file = () => fs.readFile(path.join(root, name), "utf8");
  return { folder, doc, file, root };
}

// The page's bar: whether it is open, the rows of its table as words, the folded line's words.
const barState = (page) => page.evaluate(() => {
  const bar = document.querySelector(".doc-md-front");
  if (!bar) return null;
  return {
    open: bar.hasAttribute("data-open"),
    line: [...bar.querySelectorAll(".doc-md-line > .doc-md-pair:not([hidden])")].map((pair) => pair.textContent),
    more: bar.querySelector(".doc-md-more:not([hidden])")?.textContent ?? "",
    rows: [...bar.querySelectorAll(".doc-md-table > .doc-md-row")].map((row) => [...row.querySelectorAll(".doc-md-cell")].map((cell) => cell.textContent.trim()).join(" | ")),
  };
});
// Wait until the table's change is written (nothing on its way), and the file's text changed from `before`.
// The pointer on the page's title (its header: 添加图标 and, with no property, 添加属性 show).
async function hoverTitle(t) {
  const at = await t.page.evaluate(() => { const r = document.querySelector("main .doc-title").getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; });
  await t.page.mouse.move(at.x, at.y + 30);
  await t.page.mouse.move(at.x, at.y, { steps: 4 });
  await t.sleep(400);
}

async function written(t, file, before, timeout = 8000) {
  const end = Date.now() + timeout;
  for (;;) {
    const now = await file();
    const busy = await t.page.evaluate(() => Boolean(window.__galleryFrontBar?.busy));
    if (now !== before && !busy) return now;
    if (Date.now() > end) return now;
    await t.sleep(60);
  }
}
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, name), clip: { x: 200, y: 0, width: 880, height: 640 } });
};
const cell = (page, key, col = "value") => page.evaluateHandle((key, col) => {
  const row = [...document.querySelectorAll(".doc-md-table > .doc-md-row")].find((each) => each.querySelector('.doc-md-cell[data-col="key"]')?.textContent.trim() === key);
  return row?.querySelector(`.doc-md-cell[data-col="${col}"] .doc-md-focus`) ?? row?.querySelector(`.doc-md-cell[data-col="${col}"]`) ?? null;
}, key, col);
async function clickCell(t, key, col = "value") {
  const handle = await cell(t.page, key, col);
  const box = await handle.boundingBox();
  if (!box) throw new Error(`no cell ${key} ${col}`);
  await t.page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
  await t.sleep(80);
}

export async function folderProperties(t, context) {
  const { file } = await openNote(t, context, { "note.md": NOTE }, "note.md");
  await t.page.evaluate(() => { document.querySelector("main p").__mark = true; });
  let state = await barState(t.page);
  t.check(state && !state.open && state.line.length >= 2 && !state.line.some((pair) => pair.startsWith("title")) && /^\+\d+$/.test(state.more || "+0"), "folded: the line of its first properties, not its title", JSON.stringify(state));
  await shot(t, "folded.png");
  await t.page.click(".doc-md-front summary");
  await t.sleep(150);
  state = await barState(t.page);
  t.check(state.open && state.rows.length === 7 && state.rows[0].startsWith("tags") && !state.rows.some((row) => row.startsWith("title")), "opened: a row a property, not the title", JSON.stringify(state.rows));
  await shot(t, "open.png");

  // A value: typed, then Tab: the file's line alone.
  let before = await file();
  await clickCell(t, "status");
  await t.page.keyboard.press("End");
  await t.type("中");
  await t.page.keyboard.press("Tab");
  let after = await written(t, file, before);
  t.check(after === before.replace("status: 在读", "status: 在读中"), "a value typed: only its words in the file", after);
  await t.sleep(400);
  t.check((await t.state()) === "saved" && (await t.page.evaluate(() => document.querySelector("main p").__mark === true)), "nothing of it for the page's autosave to commit, no block shown anew", await t.state());

  // A key renamed (Enter goes on to its value).
  before = after;
  await clickCell(t, "rating", "key");
  await t.combo("Control", "a");
  await t.type("score");
  await t.page.keyboard.press("Enter");
  after = await written(t, file, before);
  t.check(after === before.replace("rating: 4", "score: 4"), "a key renamed: its words alone", after);
  t.check(await t.page.evaluate(() => document.activeElement?.closest(".doc-md-cell")?.dataset.col === "value" && document.activeElement.closest(".doc-md-row").textContent.includes("score")), "Enter in a key: the caret in its value");

  // A list's tags: Enter adds one, a comma another, an input method's "，" a third; × and Backspace take them away.
  before = after;
  await clickCell(t, "tags");
  await t.type("交互");
  await t.page.keyboard.press("Enter");
  after = await written(t, file, before);
  t.check(after === before.replace("  - 设计\n", "  - 设计\n  - 交互\n"), "Enter: a tag, a line of its own as the list writes them", after);
  before = after;
  await t.type("笔记,");
  after = await written(t, file, before);
  t.check(after === before.replace("  - 交互\n", "  - 交互\n  - 笔记\n"), "a comma: a tag", after);
  before = after;
  const client = await t.page.createCDPSession();
  await client.send("Input.imeSetComposition", { text: "xinli", selectionStart: 5, selectionEnd: 5 });
  await client.send("Input.insertText", { text: "心理" });
  await shot(t, "edit.png");
  await client.send("Input.imeSetComposition", { text: "，", selectionStart: 1, selectionEnd: 1 });
  await client.send("Input.insertText", { text: "，" });
  await client.detach();
  after = await written(t, file, before);
  t.check(after === before.replace("  - 笔记\n", "  - 笔记\n  - 心理\n"), "an input method's \"，\": a tag", after);
  before = after;
  await t.page.evaluate(() => [...document.querySelectorAll(".doc-md-table .doc-md-tag")].find((tag) => tag.textContent.startsWith("读书"))?.querySelector(".doc-md-tag-x")?.click());
  after = await written(t, file, before);
  t.check(after === before.replace("  - 读书\n", ""), "× takes a tag away: its line", after);
  before = after;
  await clickCell(t, "tags");
  await t.page.keyboard.press("Backspace");
  after = await written(t, file, before);
  t.check(after === before.replace("  - 心理\n", ""), "Backspace in the empty place: the last tag away", after);

  // A box: pressed, the word changed.
  before = after;
  await (await cell(t.page, "finished")).click();
  after = await written(t, file, before);
  t.check(after === before.replace("finished: false", "finished: true"), "a box pressed: true", after);

  // A row added: 添加属性, its key, Enter, its value, Enter on to one more, Esc.
  before = after;
  await t.page.click(".doc-md-add");
  await t.sleep(120);
  await t.type("author");
  await t.page.keyboard.press("Enter");
  after = await written(t, file, before);
  t.check(after === before.replace("  - wide-page\n", "  - wide-page\nauthor:\n"), "a new key written once it has its name", after);
  // (A read of the file a pull asked while a change before was on its way, kept while the reader went on in the table, was
  // drawn here: the table as the file was some changes ago, the caret on the page's body. 5a-G, tests/unit/front-bar.mjs.)
  state = await barState(t.page);
  t.check(await t.page.evaluate(() => document.activeElement?.closest(".doc-md-cell")?.dataset.col === "value" && document.activeElement.closest(".doc-md-row")?.querySelector('.doc-md-cell[data-col="key"]')?.textContent.trim() === "author") && state.rows.some((row) => row.startsWith("tags | ") && !row.includes("读书")), "Enter in its key: the caret in its value, the table the file's as it is now", JSON.stringify(state.rows));
  before = after;
  await t.type("诺曼");
  await t.page.keyboard.press("Enter");
  after = await written(t, file, before);
  t.check(after === before.replace("author:\n", "author: 诺曼\n"), "its value", after);
  await t.sleep(200);
  t.check(await t.page.evaluate(() => document.activeElement?.closest(".doc-md-row")?.dataset.line === "pending"), "Enter in the new row's value: one more row");
  before = after;
  await t.type("year");
  await t.page.keyboard.press("Enter");
  after = await written(t, file, before);
  before = after;
  await t.type("1988");
  await t.page.keyboard.press("Escape");
  after = await written(t, file, before);
  t.check(after.includes("author: 诺曼\nyear: 1988\n---"), "Enter, key, Enter, value: the next row under it; Esc writes it and folds", after);
  state = await barState(t.page);
  t.check(state && !state.open, "Esc folded the bar");
  await shot(t, "folded-after.png");

  // A row deleted from its grip's menu.
  await t.page.click(".doc-md-front summary");
  await t.sleep(150);
  before = after;
  const row = await t.page.evaluateHandle(() => [...document.querySelectorAll(".doc-md-table > .doc-md-row")].find((each) => each.textContent.includes("cssclasses")));
  await row.hover();
  await t.page.evaluate((row) => row.querySelector(".doc-md-grip").click(), row);
  await t.page.waitForSelector(".ge-pop");
  await shot(t, "menu.png");
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((each) => each.textContent.includes("删除"))?.click());
  after = await written(t, file, before);
  t.check(after === before.replace("cssclasses:\n  - wide-page\n", ""), "删除: the key and the lines under it", after);

  // 收起 folds; opened again it stays opened for the tab, through a reload.
  await t.page.click(".doc-md-fold");
  await t.sleep(150);
  t.check(!(await barState(t.page)).open, "收起 folds it");
  await t.page.click(".doc-md-front summary");
  await t.sleep(150);
  await t.page.reload({ waitUntil: "load" });
  await t.ready();
  t.check((await barState(t.page)).open, "opened, it is opened still after a reload (the tab remembers)");

  // The reader's words in a paragraph not saved yet, and a property changed meanwhile: both kept, nothing shown anew.
  await t.page.evaluate(() => { document.querySelector("main p").__mark = true; });
  await t.caret("第二段", { after: "留给读者" });
  await t.type("和作者");
  before = await file();
  await clickCell(t, "author");
  await t.page.keyboard.press("End");
  await t.type("（美）");
  await t.page.keyboard.press("Tab");
  after = await written(t, file, before);
  await t.settle();
  after = await file();
  t.check(after.includes("author: 诺曼（美）") && after.includes("第二段，留给读者和作者。"), "a property written while words waited: both in the file", after);
  t.check(await t.page.evaluate(() => document.querySelector("main p").__mark === true && [...document.querySelectorAll("main p")].some((p) => p.textContent.includes("留给读者和作者"))), "the page's blocks never shown anew, the reader's words where they were");
  t.check(!(await fs.readdir(path.dirname(path.join(t.root, "props", "note.md")))).some((name) => name !== "note.md"), "nothing else in the folder");

  // Someone else changes the front matter: the table shows it once the page took the write in, nothing shown anew.
  const target = path.join(t.root, "props", "note.md");
  let pulls = await t.pulls();
  await fs.writeFile(target, (await file()).replace("status: 在读中", "status: 读完"));
  await t.pulled(pulls);
  await t.sleep(300);
  // (Its blocks are taken in where the page stands once stage P3a matches their shadow ids to the page's.)
  t.check((await barState(t.page)).rows.some((row) => row === "status | 读完"), "a write of someone else's: the table drawn again from it", JSON.stringify((await barState(t.page)).rows));

  // …while the reader types in a cell: their change refused when it goes (a card), the file's kept; 用文件里的 shows it.
  await clickCell(t, "author");
  await t.page.keyboard.press("End");
  await t.type("著");
  pulls = await t.pulls();
  const outside = (await file()).replace("score: 4", "score: 5");
  await fs.writeFile(target, outside);
  await t.pulled(pulls);
  await t.page.keyboard.press("Tab");
  await t.page.waitForSelector(".ge-conflicts", { timeout: 8000 }).catch(() => null);
  const card = await t.page.evaluate(() => document.querySelector(".ge-conflicts")?.textContent ?? "");
  t.check(card.includes("属性「author」没有保存") && card.includes("诺曼（美）著") && (await file()) === outside, "the reader's change of a front matter changed meanwhile: a card naming the property, nothing written over the file's", card);
  await shot(t, "conflict.png");
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflicts .ge-btn")].find((button) => button.textContent.includes("用文件里的"))?.click());
  await t.sleep(600);
  state = await barState(t.page);
  t.check(!(await t.page.$(".ge-conflicts")) && state.rows.includes("score | 5") && state.rows.includes("author | 诺曼（美）"), "用文件里的: the card gone, the table the file's", JSON.stringify(state.rows));
}

export async function folderPropertiesNested(t, context) {
  const { file } = await openNote(t, context, { "home.md": NESTED }, "home.md");
  await t.page.click(".doc-md-front summary");
  await t.sleep(150);
  let state = await barState(t.page);
  t.check(state.rows.some((row) => row.startsWith("hero")) && state.rows.some((row) => row.startsWith("name | Gallery")) && state.rows.some((row) => /^actions \| .*快速开始 · 在 GitHub 上看/.test(row)), "a key of the top level open, one a level down folded to what it holds", JSON.stringify(state.rows));
  t.check(state.rows.some((row) => row.includes("下面几项给侧栏用")) && state.rows.some((row) => /^page \| 引用 defaults/.test(row)), "a comment's row, a reference read only", JSON.stringify(state.rows));
  const readonly = await t.page.evaluate(() => {
    const rows = [...document.querySelectorAll(".doc-md-table > .doc-md-row")];
    const anchor = rows.find((row) => row.textContent.includes("锚点 defaults"));
    const inside = rows.find((row) => row.textContent.startsWith("sidebar"));
    return { anchor: Boolean(anchor?.querySelector(".doc-md-grip")), inside: inside ? !inside.querySelector(".doc-md-grip") && inside.querySelector('.doc-md-cell[data-col="value"]').hasAttribute("data-readonly") && Boolean(inside.querySelector("[data-tip]")) : false };
  });
  t.check(readonly.anchor && readonly.inside, "an anchor's row keeps its grip, the rows in it read only and say why", JSON.stringify(readonly));
  await t.page.evaluate(() => [...document.querySelectorAll(".doc-md-table > .doc-md-row")].find((row) => row.textContent.startsWith("actions"))?.querySelector(".doc-md-sum")?.click());
  await t.sleep(200);
  state = await barState(t.page);
  t.check(state.rows.filter((row) => /^(1|2)?theme/.test(row)).length === 2, "opened: the list's items, each numbered", JSON.stringify(state.rows));
  await shot(t, "nested.png");

  // A value two levels down.
  let before = await file();
  const second = await t.page.evaluateHandle(() => [...document.querySelectorAll(".doc-md-table > .doc-md-row")].find((row) => row.textContent.includes("在 GitHub 上看"))?.querySelector('.doc-md-cell[data-col="value"] .doc-md-focus'));
  await second.click();
  await t.page.keyboard.press("End");
  await t.type("看");
  await t.page.keyboard.press("Tab");
  let after = await written(t, file, before);
  t.check(after === before.replace("text: 在 GitHub 上看", "text: 在 GitHub 上看看"), "a value of an item of a list of maps: its words alone", after);

  // 在下面加一项 under the first item, its first key, Enter, its value, Esc; then 删除第 2 项.
  before = after;
  const firstRow = await t.page.evaluateHandle(() => [...document.querySelectorAll(".doc-md-table > .doc-md-row[data-first]")].find((row) => row.textContent.includes("brand")));
  await firstRow.hover();
  await t.page.evaluate((row) => row.querySelector(".doc-md-grip").click(), firstRow);
  await t.page.waitForSelector(".ge-pop");
  await t.sleep(250);
  await shot(t, "nested-menu.png");
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((each) => each.textContent.includes("在下面加一项"))?.click());
  await t.sleep(150);
  await t.type("theme");
  await t.page.keyboard.press("Enter");
  after = await written(t, file, before);
  before = after;
  await t.type("new");
  await t.page.keyboard.press("Escape");
  after = await written(t, file, before);
  t.check(after.includes("      link: /guide/getting-started\n    - theme: new\n    - theme: alt"), "a new item of the list after the first, its first key behind its \"- \"", after);
  await t.page.click(".doc-md-front summary");
  await t.sleep(150);
  before = after;
  const newRow = await t.page.evaluateHandle(() => [...document.querySelectorAll(".doc-md-table > .doc-md-row[data-first]")].find((row) => row.textContent.includes("new")));
  await newRow.hover();
  await t.page.evaluate((row) => row.querySelector(".doc-md-grip").click(), newRow);
  await t.page.waitForSelector(".ge-pop");
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((each) => each.textContent.includes("删除第 2 项"))?.click());
  after = await written(t, file, before);
  t.check(after === before.replace("    - theme: new\n", ""), "删除第 2 项: its lines", after);
  t.check(after === NESTED.replace("text: 在 GitHub 上看", "text: 在 GitHub 上看看"), "the file as it was but for the one value");
}

export async function folderPropertiesFirst(t, context) {
  const body = "# 没有属性\n\n正文。\n";
  const { file, folder } = await openNote(t, context, { "plain.md": body, "shared.md": NOTE }, "plain.md", (root) => fs.link(path.join(root, "shared.md"), path.join(root, "linked.md")));
  t.check(!(await t.page.$(".doc-md-front")), "no front matter: no bar");
  await hoverTitle(t);
  const beside = await t.page.evaluate(() => {
    const first = document.querySelector(".doc-md-first");
    const add = document.querySelector(".ge-add-icon");
    if (!first || !add) return null;
    const [a, b] = [first.getBoundingClientRect(), add.getBoundingClientRect()];
    return { shown: getComputedStyle(first).opacity === "1", words: first.textContent, gap: Math.round(a.left - b.right), top: Math.round(a.top - b.top), height: Math.round(a.height - b.height) };
  });
  t.check(beside?.shown && beside.words === "添加属性" && beside.gap >= 0 && beside.gap <= 8 && Math.abs(beside.top) <= 1 && Math.abs(beside.height) <= 1, "the pointer on the title: 添加属性 on the right of 添加图标, on its line", JSON.stringify(beside));
  const face = await t.page.evaluate(() => document.querySelector(".ge-add-icon svg")?.getBoundingClientRect().width);
  t.check(face === 18, "添加图标's face 18px (the other buttons' icons' size)", String(face));
  await shot(t, "first.png");
  await t.page.click(".doc-md-first");
  await t.sleep(150);
  await t.type("tags");
  await t.page.keyboard.press("Enter");
  let after = await written(t, file, body);
  t.check(after === "---\ntags:\n---\n" + body, "the first property: a front matter at the file's start, the body as it was", after);
  const before = after;
  await t.type("笔记");
  await t.page.keyboard.press("Escape");
  after = await written(t, file, before);
  t.check(after === "---\ntags: 笔记\n---\n" + body, "its value", after);
  t.check(await t.page.evaluate(() => Boolean(document.querySelector(".doc-md-front .doc-md-line")) && !document.querySelector(".doc-md-first[data-shown]")), "the bar in its place, 添加属性 beside the icon gone");
  // The foot: a + and a −, 收起 under the values (its words where theirs start).
  await t.page.click(".doc-md-front summary");
  await t.sleep(200);
  const foot = await t.page.evaluate(() => {
    // A cell's words start inside its padding; 收起's inside its own.
    const start = (node) => node.getBoundingClientRect().left + parseFloat(getComputedStyle(node).paddingLeft);
    const cell = document.querySelector(".doc-md-table > .doc-md-row .doc-md-cell[data-col=value]");
    const fold = document.querySelector(".doc-md-fold");
    return { add: document.querySelector(".doc-md-foot .doc-md-add")?.textContent ?? null, less: document.querySelector(".doc-md-foot .doc-md-less")?.getAttribute("aria-label") ?? null, fold: fold && cell ? Math.round(start(fold) - start(cell)) : null };
  });
  t.check(foot.add === "" && foot.less === "删除最后一个属性" && foot.fold !== null && Math.abs(foot.fold) <= 1, "the foot: + and − (no words), 收起's words where the values' start", JSON.stringify(foot));
  await t.page.click(".doc-md-fold");
  await t.sleep(150);

  // A key named title: the big title from then on, the opening heading a block of the text, the page where it was.
  await t.page.evaluate(() => { [...document.querySelectorAll("main p")].find((p) => p.textContent.includes("正文")).__mark = true; });
  const pulls = await t.pulls();
  await t.page.click(".doc-md-front summary");
  await t.sleep(150);
  await t.page.click(".doc-md-add");
  await t.sleep(120);
  const previous = after;
  await t.type("title");
  await t.page.keyboard.press("Enter");
  await t.sleep(300);
  t.check((await file()) === previous && await t.page.evaluate(() => document.activeElement?.closest(".doc-md-row")?.dataset.line === "pending"), "a key called title: not written before its value (once written, it is the big title)");
  await t.type("新的标题");
  await t.page.keyboard.press("Escape");
  after = await written(t, file, previous);
  t.check(after === "---\ntags: 笔记\ntitle: 新的标题\n---\n" + body, "the title written as a key", after);
  await t.pulled(pulls);
  await t.page.waitForFunction(() => document.querySelector(".doc-title")?.textContent === "新的标题", { timeout: 8000 }).catch(() => {});
  const titled = await t.page.evaluate(() => ({
    title: document.querySelector(".doc-title")?.textContent,
    heading: [...document.querySelectorAll("main h1[data-block-id]")].map((h) => h.textContent),
    kept: [...document.querySelectorAll("main p")].some((p) => p.__mark === true),
    rows: [...document.querySelectorAll(".doc-md-table > .doc-md-row")].map((row) => row.textContent),
  }));
  t.check(titled.title === "新的标题" && titled.heading.includes("没有属性") && titled.kept && !titled.rows.some((row) => row.startsWith("title")), "the big title the key's, the heading in the text, the page's blocks where they were, the title no row of the table", JSON.stringify(titled));

  // −: the last property deleted; the last of all takes the front matter with it, no bar left (no 收起, no line), Ctrl+Z.
  const one = "---\nstatus: 草稿\n---\n" + body;
  await fs.writeFile(path.join(folder.root, "one.md"), one);
  const oneId = await t.page.evaluate(async (id) => { for (let i = 0; i < 40; i++) { const doc = (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "one.md"); if (doc) return doc.id; await new Promise((r) => setTimeout(r, 100)); } return null; }, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${oneId}.html`, { waitUntil: "load" });
  await t.ready();
  const oneFile = () => fs.readFile(path.join(folder.root, "one.md"), "utf8");
  await t.page.click(".doc-md-front summary");
  await t.sleep(200);
  await t.page.click(".doc-md-less");
  after = await written(t, oneFile, one);
  t.check(after === body, "−: the last property gone, the front matter with it, the body as it was", after);
  t.check(await t.page.evaluate(() => !document.querySelector(".doc-md-front") && !document.querySelector(".doc-md-fold")), "no bar left: no 收起, no line");
  await t.caret("正文", { where: "end" });
  await t.combo("Control", "z");
  after = await written(t, oneFile, body);
  t.check(after === one && await t.page.evaluate(() => Boolean(document.querySelector(".doc-md-front"))), "Ctrl+Z: the front matter back, its bar", after);

  // A file of two names (a hard link) is never written: its page the read-only one, its table shown and nothing changed.
  const linked = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "linked.md")?.id ?? null, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${linked}.html`, { waitUntil: "load" });
  await t.page.waitForSelector(".doc-md-front[data-js]");
  await t.sleep(1500);
  t.check(await t.page.evaluate(() => Boolean(document.querySelector(".doc-md-front[data-js]")) && performance.getEntriesByType("navigation")[0]?.type === "navigate"), "the read-only page stays (its version the one its stream tells)");
  await t.page.click(".doc-md-front summary");
  await t.sleep(200);
  const shown = await t.page.evaluate(() => ({
    rows: document.querySelectorAll(".doc-md-table > .doc-md-row").length,
    grips: document.querySelectorAll(".doc-md-grip").length,
    add: Boolean(document.querySelector(".doc-md-table .doc-md-add")),
    fold: Boolean(document.querySelector(".doc-md-fold")),
    editable: document.querySelectorAll(".doc-md-table [contenteditable]").length,
    editor: document.documentElement.hasAttribute("data-ge-editing"),
  }));
  t.check(!shown.editor && shown.rows === 7 && shown.grips === 0 && !shown.add && shown.fold && shown.editable === 0, "a read-only page: the table shown, no grip, no 添加属性, nothing to type in, 收起", JSON.stringify(shown));
  await shot(t, "readonly.png");
  await t.page.click(".doc-md-fold");
  await t.sleep(150);
  t.check(await t.page.evaluate(() => !document.querySelector(".doc-md-front").hasAttribute("data-open")), "收起 folds it there too");
}

// ---------- stage P2f ----------

const SHOTS_P2F = process.env.GALLERY_P2F_SHOTS ?? "";
const shotP2f = async (t, name, clip = { x: 160, y: 0, width: 960, height: 720 }) => {
  if (!SHOTS_P2F) return;
  await fs.mkdir(SHOTS_P2F, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS_P2F, name), clip });
};
const cards = (page) => page.evaluate(() => [...document.querySelectorAll(".ge-conflicts .ge-conflict")].map((node) => node.textContent));
// A button of the card whose words hold `card` (any card: "").
const pressCard = (page, words, card = "") => page.evaluate((words, card) => { const found = [...document.querySelectorAll(".ge-conflicts .ge-conflict")].find((node) => node.textContent.includes(card)); return [...(found?.querySelectorAll(".ge-btn") ?? [])].find((button) => button.textContent.includes(words))?.click(); }, words, card);
// Until the file is `want` (and nothing of the table is on its way).
async function becomes(t, file, want, timeout = 8000) {
  const end = Date.now() + timeout;
  for (;;) {
    const now = await file();
    const busy = await t.page.evaluate(() => Boolean(window.__galleryFrontBar?.busy));
    if (now === want && !busy) return true;
    if (Date.now() > end) return false;
    await t.sleep(60);
  }
}

// Each change of the table a step of the page's undo, in one record with the text's.
export async function folderPropertiesUndo(t, context) {
  const { waitFor } = context;
  const { file, root } = await openNote(t, context, { "note.md": NOTE }, "note.md");
  const target = path.join(root, "note.md");
  const start = await file();
  await t.page.click(".doc-md-front summary");
  await t.sleep(150);

  // A value changed, then words typed in a paragraph: Ctrl+Z on the page undoes the words, then the value; Ctrl+Y redoes.
  await clickCell(t, "status");
  await t.page.keyboard.press("End");
  await t.type("中");
  await t.page.keyboard.press("Tab");
  const changed = start.replace("status: 在读", "status: 在读中");
  t.check(await becomes(t, file, changed), "a value written", await file());
  await shotP2f(t, "undo-1-changed.png");
  await t.caret("第二段", { after: "留给读者" });
  await t.type("和作者");
  await t.settle();
  const typed = changed.replace("留给读者", "留给读者和作者");
  t.check((await file()) === typed, "and the words typed in a paragraph", await file());
  await t.page.click(".doc-md-fold");
  await t.sleep(150);
  await t.caret("第一段", { after: "原来的字" });
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()) === changed, "Ctrl+Z: the words typed last undone first", await file());
  await t.combo("Control", "z");
  t.check(await becomes(t, file, start), "Ctrl+Z again: the value back, the file byte for byte as it was", await file());
  await t.sleep(200);
  t.check(await t.page.evaluate(() => document.querySelector(".doc-md-front").hasAttribute("data-open")), "the table opened to show the undo");
  await shotP2f(t, "undo-2-after-ctrl-z.png");
  await t.combo("Control", "y");
  t.check(await becomes(t, file, changed), "Ctrl+Y: the value again", await file());
  await t.combo(["Control", "Shift"], "z");
  await t.settle();
  t.check((await file()) === typed, "Ctrl+Shift+Z: the words again", await file());
  await t.combo("Control", "z");
  await t.settle();

  // In a cell: words typed and not written yet are the browser's to undo; then the page's.
  await clickCell(t, "rating");
  await t.page.keyboard.press("End");
  await t.type("5");
  await t.combo("Control", "z");
  await t.sleep(150);
  t.check(await t.page.evaluate(() => document.activeElement?.textContent === "4") && (await file()) === changed, "Ctrl+Z in a cell: the words typed there first, nothing written");
  await t.combo("Control", "z");
  t.check(await becomes(t, file, start), "Ctrl+Z again in the cell: the page's undo (the value before)", await file());
  await t.combo("Control", "y");
  t.check(await becomes(t, file, changed), "Ctrl+Y in the cell: redone", await file());

  // Every kind of change undone byte for byte: a tag, a box, a key renamed, a row added (its key, then its value), a row
  // deleted; each state the file was in kept, and gone through again backwards.
  let before = await file();
  const states = [before];
  await clickCell(t, "tags");
  await t.type("交互");
  await t.page.keyboard.press("Enter");
  before = await written(t, file, before);
  states.push(before);
  await (await cell(t.page, "finished")).click();
  before = await written(t, file, before);
  states.push(before);
  await clickCell(t, "rating", "key");
  await t.combo("Control", "a");
  await t.type("score");
  await t.page.keyboard.press("Tab");
  before = await written(t, file, before);
  states.push(before);
  await t.page.click(".doc-md-add");
  await t.sleep(120);
  await t.type("author");
  await t.page.keyboard.press("Enter");
  before = await written(t, file, before);
  states.push(before);
  await t.type("诺曼");
  await t.page.keyboard.press("Tab");
  before = await written(t, file, before);
  states.push(before);
  const row = await t.page.evaluateHandle(() => [...document.querySelectorAll(".doc-md-table > .doc-md-row")].find((each) => each.textContent.includes("cssclasses")));
  await row.hover();
  await t.page.evaluate((row) => row.querySelector(".doc-md-grip").click(), row);
  await t.page.waitForSelector(".ge-pop");
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((each) => each.textContent.includes("删除"))?.click());
  before = await written(t, file, before);
  t.check(!before.includes("cssclasses") && states.length === 6, "a row deleted", before);
  await t.caret("第一段", { after: "原来的字" });
  const missed = [];
  for (const want of [...states].reverse()) {
    await t.combo("Control", "z");
    if (!(await becomes(t, file, want))) missed.push(await file());
  }
  t.check(missed.length === 0 && (await file()) === changed, "each undone in turn, the file byte for byte as before each (a row deleted, a value, a key added, a key renamed, a box, a tag)", JSON.stringify(missed));

  // Someone else changes another property since: the undo merged with it. The same one: refused, a card, nothing written.
  before = await file();
  await clickCell(t, "status");
  await t.combo("Control", "a");
  await t.type("读完");
  const taken = await t.pulls();
  await t.page.keyboard.press("Tab");
  const done = await written(t, file, before);
  // (The page's own write taken in first: an outside write landing while its announcement is on its way is shown anew on
  // a loaded machine, an old race of the announcements', not of the table's.)
  await waitFor(t, async () => (await t.pulls()) > taken, 5000);
  let pulls = await t.pulls();
  await fs.writeFile(target, done.replace("rating: 4", "rating: 3"));
  await t.pulled(pulls);
  await t.sleep(400);
  await t.caret("第一段", { after: "原来的字" });
  await t.combo("Control", "z");
  t.check(await becomes(t, file, before.replace("rating: 4", "rating: 3")), "another property changed outside since: the undo merged, theirs kept", await file());
  const redoing = await t.pulls();
  await t.combo("Control", "y");
  const again = before.replace("rating: 4", "rating: 3").replace(/status: .*\n/, "status: 读完\n");
  t.check(await becomes(t, file, again), "redone", await file());
  await waitFor(t, async () => (await t.pulls()) > redoing, 5000);
  pulls = await t.pulls();
  const theirs = again.replace("status: 读完", "status: 弃读");
  await fs.writeFile(target, theirs);
  await t.pulled(pulls);
  await t.sleep(400);
  await t.combo("Control", "z");
  t.check(await waitFor(t, async () => (await cards(t.page)).some((card) => card.includes("属性「status」没有撤销")), 5000), "the same property changed outside since: a card of the conflict panel naming it", JSON.stringify(await cards(t.page)));
  t.check((await file()) === theirs, "nothing written over theirs", await file());
  await t.sleep(SHOTS_P2F ? 600 : 0);
  await shotP2f(t, "undo-3-refused-card.png", { x: 0, y: 0, width: 1280, height: 900 });
  await pressCard(t.page, "用文件里的", "属性「status」");
  t.check(await waitFor(t, async () => (await cards(t.page)).length === 0, 3000), "用文件里的: the card goes");
}

// A change of a front matter changed meanwhile: a card of the editor's own conflict panel, beside a paragraph's.
export async function folderPropertiesPanel(t, context) {
  const { waitFor } = context;
  const { file, root } = await openNote(t, context, { "note.md": NOTE }, "note.md");
  const target = path.join(root, "note.md");
  // A paragraph's card first: the same words changed outside while the reader's change waits (offline).
  await t.offline();
  await t.caret("第二段", { after: "留给" });
  await t.type("读者和");
  await fs.writeFile(target, (await file()).replace("留给读者", "留给外面的人"));
  await t.offline(false);
  await t.combo("Control", "s");
  await t.settle("held");
  t.check(await waitFor(t, async () => (await cards(t.page)).length === 1, 5000), "a paragraph's card", JSON.stringify(await cards(t.page)));
  // Then a property changed while someone else's write of the front matter is not taken in yet.
  await t.page.click(".doc-md-front summary");
  await t.sleep(150);
  await clickCell(t, "status");
  await t.page.keyboard.press("End");
  const outside = (await file()).replace("rating: 4", "rating: 5");
  await fs.writeFile(target, outside);
  await t.type("中");
  await t.page.keyboard.press("Tab");
  t.check(await waitFor(t, async () => (await cards(t.page)).length === 2, 5000), "a second card, the property's", JSON.stringify(await cards(t.page)));
  const panel = await t.page.evaluate(() => ({
    panels: document.querySelectorAll(".ge-conflicts").length,
    head: document.querySelector(".ge-conflicts .ge-conflicts-head")?.textContent ?? "",
    cards: [...document.querySelectorAll(".ge-conflicts .ge-conflict")].map((node) => ({ text: node.querySelector("p")?.textContent ?? "", buttons: [...node.querySelectorAll(".ge-btn")].map((button) => button.textContent) })),
    flagged: document.querySelector(".doc-md-front")?.getAttribute("data-ge-flag"),
  }));
  const own = panel.cards.find((card) => card.text.includes("属性「status」"));
  t.check(panel.panels === 1 && panel.head.includes("2 处冲突待处理"), "one panel holding both, counted as one list", JSON.stringify(panel));
  t.check(own && own.text === "属性「status」没有保存：文件里的属性在你改的时候在外部改过了。" && own.buttons.includes("用文件里的") && own.buttons.includes("复制我的文字") && own.buttons.includes("定位"), "the property's card names it, in the folder's words, with the panel's buttons", JSON.stringify(own));
  t.check(panel.flagged === "conflict", "the bar flagged as a block in conflict is");
  t.check((await file()) === outside, "nothing written over the file's", await file());
  t.check(await waitFor(t, async () => (await cards(t.page)).some((card) => card.includes("在读中") && card.includes("文件里的")), 3000), "the reader's value beside the file's", JSON.stringify(await cards(t.page)));
  await t.sleep(SHOTS_P2F ? 600 : 0);
  await shotP2f(t, "panel-1-two-cards.png", { x: 0, y: 0, width: 1280, height: 900 });
  await pressCard(t.page, "用文件里的", "属性「status」");
  t.check(await waitFor(t, async () => (await cards(t.page)).length === 1, 3000), "用文件里的: the property's card goes, the paragraph's stays");
  t.check(await waitFor(t, async () => (await barState(t.page)).rows.includes("rating | 5"), 3000) && !(await t.page.evaluate(() => document.querySelector(".doc-md-front")?.hasAttribute("data-ge-flag"))), "the table the file's, the bar no longer flagged", JSON.stringify((await barState(t.page)).rows));
}

// Someone else's change of the front matter marked in the table as the page's blocks are, under review.
export async function folderPropertiesReview(t, context) {
  const { waitFor } = context;
  const { file, root } = await openNote(t, context, { "note.md": NOTE }, "note.md", null, { marks: true });
  const target = path.join(root, "note.md");
  const changesBar = () => t.page.evaluate(() => { const bar = document.querySelector(".ge-changes"); return bar && !bar.hidden ? bar.textContent : ""; });
  const marks = () => t.page.evaluate(() => {
    const rows = [...document.querySelectorAll(".doc-md-table > .doc-md-row")];
    const key = (row) => row.querySelector('.doc-md-cell[data-col="key"]')?.textContent.trim();
    return {
      added: rows.filter((row) => row.dataset.diff === "added").map(key),
      changed: rows.filter((row) => row.dataset.diff === "changed").map(key),
      gone: rows.filter((row) => row.hasAttribute("data-gone")).map(key),
      ins: [...document.querySelectorAll(".doc-md-table .doc-md-ins")].map((node) => node.textContent),
      del: [...document.querySelectorAll(".doc-md-table .doc-md-del")].map((node) => node.dataset.gone),
      tags: [...document.querySelectorAll('.doc-md-table .doc-md-tag[data-diff="added"]')].map((node) => node.textContent),
      line: [...document.querySelectorAll(".doc-md-line > .doc-md-pair")].map((pair) => `${pair.hasAttribute("data-gone") ? "-" : pair.dataset.diff ?? ""}${pair.querySelector(".doc-md-k")?.textContent ?? ""}`),
      bar: document.querySelector(".doc-md-front")?.dataset.diff ?? "",
    };
  });
  await t.sleep(500);
  t.check(!(await changesBar()), "the file as first opened: nothing marked");
  let pulls = await t.pulls();
  await fs.writeFile(target, NOTE.replace("status: 在读", "status: 读完了").replace("rating: 4\n", "").replace("  - 设计\n", "  - 设计\n  - 心理\n").replace("cssclasses:", "author: 诺曼\ncssclasses:"));
  await t.pulled(pulls);
  t.check(await waitFor(t, async () => /外部修改/.test(await changesBar()), 8000), "under review", await changesBar());
  const bar = await changesBar();
  t.check(!bar.includes("看不到的改动"), "what the table marks is no change the page does not show", bar);
  t.check(/\+3/.test(bar) && /−3/.test(bar), "counted as blocks are: a value and a tag changed and a row added (+3), the two changed and a row taken out (−3)", bar);
  t.check(await waitFor(t, async () => (await marks()).line.some((pair) => pair.startsWith("changed")), 3000), "folded: the line marks its properties", JSON.stringify(await marks()));
  let now = await marks();
  t.check(now.line.includes("changedstatus") && now.line.includes("-rating") && now.bar === "changed", "a value changed marked on the line, the row taken out a ghost there, the bar's own bar", JSON.stringify(now));
  await shotP2f(t, "review-1-folded.png", { x: 160, y: 0, width: 960, height: 400 });
  await t.page.click(".doc-md-front summary");
  await t.sleep(250);
  now = await marks();
  t.check(now.changed.includes("status") && now.ins.includes("完了") && now.added.includes("author") && now.gone.includes("rating") && now.tags.includes("心理"), "opened: the value's words added green, the row added green, the row taken out a ghost, the tag added", JSON.stringify(now));
  await shotP2f(t, "review-2-open.png");
  await t.sleep(SHOTS_P2F ? 600 : 0);
  await shotP2f(t, "review-3-whole-page.png", { x: 0, y: 0, width: 1280, height: 900 });
  // The red switch: the ghosts and the words taken out go; on again, back.
  await t.page.click(".ge-changes .ge-changes-minus");
  await t.sleep(250);
  now = await marks();
  t.check(now.gone.length === 0 && now.del.length === 0 && now.changed.includes("status"), "the red switch off: no ghost, no words taken out, the green kept", JSON.stringify(now));
  await t.page.click(".ge-changes .ge-changes-minus");
  await t.sleep(250);
  // The reader changes another property: theirs, never marked.
  const before = await file();
  await clickCell(t, "status", "key"); // (the caret in a marked cell takes its marks away while it is there)
  await t.sleep(100);
  await (await cell(t.page, "finished")).click();
  await written(t, file, before);
  await t.sleep(1200);
  now = await marks();
  t.check(!now.changed.includes("finished") && !now.added.includes("finished") && now.changed.includes("status") && now.gone.includes("rating"), "the reader's own change never marked, someone else's still", JSON.stringify(now));
  t.check(/\+3/.test(await changesBar()), "the count as it was", await changesBar());
  // A comment alone changed: 看不到的改动 again.
  // 撤回: the front matter as it was before, the reader's change in it; the marks gone.
  const reverted = t.reloaded();
  await t.page.click('.ge-changes button[data-action="revert"]');
  await reverted.catch(() => {});
  t.check(await waitFor(t, async () => (await file()) === NOTE.replace("finished: false", "finished: true"), 5000), "撤回: the front matter as before the outside write, the reader's change kept", await file());
  t.check(await waitFor(t, async () => { const left = await marks(); return left.changed.length + left.added.length + left.gone.length === 0 && left.bar === ""; }, 5000), "the marks gone", JSON.stringify(await marks()));
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-changes button")].find((button) => button.dataset.action === "undo") && null);
  // A comment of the front matter alone: shows nowhere the table marks, so 看不到的改动 is said.
  await t.sleep(1500);
  pulls = await t.pulls();
  await fs.writeFile(target, (await file()).replace("rating: 4\n", "rating: 4\n# 评分是十分制\n"));
  await t.pulled(pulls);
  t.check(await waitFor(t, async () => (await changesBar()).includes("看不到的改动"), 8000), "a comment alone: 文件里还有页面上看不到的改动", await changesBar());
  await t.sleep(SHOTS_P2F ? 600 : 0);
  await shotP2f(t, "review-4-comment-hidden.png", { x: 0, y: 0, width: 1280, height: 900 });
}

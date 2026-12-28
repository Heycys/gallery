import fs from "node:fs/promises";
import path from "node:path";
import { TYPE_INFO } from "../../../src/editor/components/registry.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's Markdown page offers what Markdown writes and nothing else (stage P2b: docs/editor.md "Profiles",
// docs/folders.md "Editing"). folderProfileMenus: "/" offers Markdown's blocks and 公式 and 链接 alone, the block menu
// turns a block into them and has no 颜色 or 分区与分栏 (对齐与缩进 since 052-md-align), the format bar is bold, italic, strikethrough,
// code and a formula, 链接, 批注, 文字颜色 and 下划线 in 更多 (052-md-marks: Ctrl+U an underline, <u>; a color <span style>), a block dragged to another's edge goes
// above or below it (no columns); a table has a Gallery document's looks (md-blocks, 2026-12-13: its column menu's 标题列,
// 颜色, 对齐 and widths, its cells' bar's color and alignment, its block menu's 对齐, 标题列, 一键优化, 均分列宽 and
// 铺满正文宽度) and, since 052-md-table-merge, its 标题行 and merging: a column colored blue written as the file's note of
// its tables' looks (src/formats/markdown/table-looks.mjs), the table's own lines as they were; two cells merged from the
// cells' bar (their words in the first, the slot it covers an empty cell of the file's, the merge the note's), made separate
// again (Esc in it, 拆分单元格), the header row switched off from the block menu (the note's alone, the table's lines as they
// were); the color, no header row there again when the page opens again. folderProfilePaste: blocks copied on a Gallery
// document (a callout, a row of columns, a paragraph with colors, an underline, a table of a merged cell and no header row:
// those two kept, the note's) and another program's HTML (a disclosure, a colored word, a superscript, a merged cell:
// spread by the import, as in a Gallery document) pasted degraded, the .md holding no HTML but the disclosure's (GitHub's
// <details> since 0.5.2's notes 6.5) and the underline and the colors of words (052-md-marks: <u>, <mark>, <span style>; the
// paragraph's own color gone); then Markdown text in other tools' spellings (0.5.5: a callout with a title, one between colons, a fold by
// its indentation, Notion's <aside>, ==words==) pasted as the callouts and the fold they are, written as GitHub reads them, undone byte
// for byte. folderProfileWrites: an address typed saved and shown as its link; a to-do list turned bullets
// saved with no tick. folderProfileCodeMarks: bold over words and half an inline code taking the whole code; Ctrl+B at a caret
// inside a code and letters typed there, the caret staying after them. folderAlign (052-md-align, 0.5.2's notes 6.5): a paragraph's
// and a heading's alignment and indent, a run of one look written in one <div align="center" style="margin-left: 2em">.

// 高亮块 among them since md-highlight (2026-12-17: `> [!highlight] 💡`, a page of no vault's); 折叠列表 since 0.5.2's notes 6.5
// (GitHub's `<details>`).
// (附件, 网页书签 and 嵌入 since 052-md-links: a link with <!-- gallery:file|bookmark|embed --> after it.)
// 可视化块 since 0.5.2's md-visual-blocks (052-visual-edit, 09d58202d: `visual` in profiles.mjs BASE, a code block of the language
// gallery, a fence ```gallery): the "/" menu and 在下方新建 offer it right after 代码块, in a vault too.
const OFFERED = ["paragraph", "heading1", "heading2", "heading3", "heading4", "heading5", "heading6", "bullets", "numbers", "todo", "quote", "code", "visual", "math", "table", "divider", "image", "callout", "highlight", "details", "file", "bookmark", "embed"];
const LEFT_OUT = ["note", "flowchart", "sheets", "database"];
const label = (type) => TYPE_INFO[type].label;

// A folder of notes beside the studio's workspace, registered, its note.md's page opened on its own (the editor started).
async function openNote(t, { openHome, workbenchPost }, text) {
  const root = path.join(t.root, "notes");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "note.md"), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "note.md")?.id ?? null, folder.id);
  const address = `${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`;
  await t.page.goto(address, { waitUntil: "load" });
  await t.ready();
  return { file: () => fs.readFile(path.join(root, "note.md"), "utf8"), address, folder };
}

const visibleLabels = (t, selector) => t.page.evaluate((selector) => [...document.querySelectorAll(selector)].filter((node) => node.getClientRects().length > 0).map((node) => node.getAttribute("aria-label") ?? node.textContent), selector);
const cards = (t) => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
// Whether Markdown holds an HTML tag (an autolink's <https://…> is none).
const holdsHtml = (text) => /<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?\/?>/i.test(text);
// `text` without the marks a Markdown page writes as HTML (052-md-marks): <u>, <mark>, <span style="color|background-color: #…">.
const marksAside = (text) => text.replace(/<\/?(?:u|mark)>|<span style="(?:color|background-color): #[0-9a-f]{6}">|<\/span>/g, "");

// The words `part` of the block holding `text` selected (the format bar comes).
async function selectWords(t, text, part) {
  await t.page.evaluate((text, part) => {
    const host = [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(text));
    host.scrollIntoView({ block: "center" });
    host.focus();
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf(part);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + part.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return;
    }
  }, text, part);
  await t.page.waitForSelector(".ge-format:not(.ge-cell-bar):not([hidden])", { timeout: 5000 });
  await t.sleep(100);
}

const MENUS = "# 能力档\n\n第一段文字。\n\n第二段文字。\n\n第三段文字。\n\n| 甲 | 乙 |\n|---|---|\n| 一 | 二 |\n| 三 | 四 |\n";

// Empty headings can remain headings or turn into empty body text. Both edits are ordinary saves.
export async function folderHeadingDelete(t, context) {
  const { page } = t;
  const source = "# 文档\n\n前文\n\n## 二级标题\n\n正文一\n\n##### 五级标题\n\n正文二\n\n下划线标题\n---\n\n尾段\n";
  const { file, address } = await openNote(t, context, source);
  const check = async (expected, title) => {
    await t.combo("Control", "s");
    await t.settle("saved", 6000);
    const md = await file();
    t.check(md === expected && await cards(t) === 0, title, JSON.stringify(md));
  };
  const active = (tag) => page.evaluate((tag) => document.activeElement.matches("main " + tag) && !document.activeElement.textContent, tag);
  await t.caret("二级标题", { where: "end" });
  await t.combo("Control", "a");
  t.check(await page.evaluate(() => getSelection().toString() === "二级标题"), "select only the heading");
  await t.press("Backspace", 2);
  const cut = source.replace("## 二级标题\n\n", "");
  await check(cut, "cleared and reset to body text before autosave, neighbouring paragraphs stay apart");
  t.check(await active("p"), "empty paragraph keeps focus");
  await t.combo("Control", "z");
  await check(source.replace("## 二级标题", "##"), "undo reset restores an empty heading");
  await t.combo("Control", "z");
  await check(source, "undo clearing restores its words");
  await selectWords(t, "五级标题", "五级标题");
  await t.press("Delete");
  const empty = source.replace("##### 五级标题", "##### ");
  await check(empty, "Delete keeps the empty H5");
  t.check(await active("h5"), "the caret remains in H5");
  await t.hold();
  try {
    await t.press("Backspace");
    await t.combo("Control", "s");
    await t.held();
    t.check((await file()) === source.replace("##### 五级标题\n\n", ""), "Backspace after autosave removes the bare marker");
    await t.type("新正文");
  } finally {
    await t.hold(false);
  }
  const typed = source.replace("##### 五级标题", "新正文");
  await check(typed, "words typed while the save was in flight stay in place");
  await selectWords(t, "下划线标题", "下划线标题");
  await t.press("Backspace");
  const last = typed.replace("下划线标题\n---", "##");
  await check(last, "an empty Setext heading retains its level");
  await t.press("Backspace");
  await t.type("新一段");
  await check(last.replace("##\n\n尾段", "新一段\n\n尾段"), "refill immediately after resetting a heading");
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  t.check(await page.evaluate(() => [...document.querySelectorAll("main > p, main > h2")].map(node => node.textContent).join("|") === "前文|二级标题|正文一|新正文|正文二|新一段|尾段"), "reopen with the intended blocks");
  t.check(await cards(t) === 0, "no changes refused");
}


// One paste can be refused as a whole if the inline comparison in its last list item is misread.
export async function folderPasteFormulas(t, context) {
  const { page } = t;
  const source = "# 练习\n\n- 原有条目\n";
  const { file, address } = await openNote(t, context, source);
  await t.caret("原有条目", { where: "end" });
  await t.press("Enter", 2);
  const text = [
    "判断 $x>0$ 的符号：",
    "$$\nf(x)=\\begin{cases}\nx & x>0 \\\\\n-x & x<0\n\\end{cases}\n$$",
    "说明：**分情况求值。**",
    "给定 $y = x+1$。",
    "- 若 $y>0$ 则取正值\n- 若 $y<0$ 则取负值",
  ].join("\n\n");
  await page.evaluate((text) => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", text);
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, text);
  await t.combo("Control", "s");
  await t.settle("saved", 6000);
  const md = await file();
  t.check(await cards(t) === 0 && md.startsWith(source), "paste saved without changing the preceding list");
  t.check(["$x>0$", "x & x>0", "-x & x<0", "分情况求值", "$y = x+1$", "$y>0$", "$y<0$"].every(part => md.includes(part)), "all five pasted blocks written with the intended signs", md);
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  t.check(await page.evaluate(() => document.querySelectorAll("main li").length === 3 && document.querySelectorAll("main .doc-math-inline").length === 4 && document.querySelectorAll("main .doc-math-block").length === 1), "list and formulas reopen as editable blocks");
  t.check(await cards(t) === 0 && await file() === md, "no second write or unresolved edits on reopening");
}

// A deep heading in a Markdown file has the same editor and controls as the first four.
export async function folderDeepHeadings(t, context) {
  const { hoverHeading, badgeOf, clickFold } = context;
  const { page } = t;
  const source = "# 文档\n\n#### 四级\n\n##### 五级\n\n###### 六级\n\n正文段落\n\n##### 同级\n\n尾段\n";
  const { file, address } = await openNote(t, context, source);
  const levels = await page.evaluate(() => ["p", "h4", "h5", "h6"].map((tag) => {
    const el = document.querySelector("main > " + tag);
    return [tag, el.isContentEditable, el.dataset.geKind, getComputedStyle(el).fontSize];
  }));
  t.check(levels.slice(2).every(([, editable, kind, size]) => editable && kind === "flow" && size === levels[0][3]), "H5 and H6 editable at body size", JSON.stringify(levels));
  for (const [text, level] of [["五级", "5"], ["六级", "6"]]) {
    await hoverHeading(t, text);
    const controls = await badgeOf(t, text);
    t.check(controls?.fold && controls?.badge?.level === level && await page.evaluate(() => document.querySelectorAll(".ge-level svg path").length === 2), "fold and level badge " + level, JSON.stringify(controls));
  }
  await clickFold(t, "五级");
  const hidden = await page.evaluate(() => [...document.querySelectorAll("main > [data-ge-folded]")].map((el) => el.textContent));
  t.check(hidden.join() === "六级,正文段落", "H5 folds exactly its section", JSON.stringify(hidden));
  await clickFold(t, "五级");
  for (const text of ["五级", "六级"]) {
    await t.caret(text, { where: "end" });
    await t.type("改");
  }
  const changed = source.replace("五级", "五级改").replace("六级", "六级改");
  await t.settle();
  t.check((await file()) === changed, "edits keep the Markdown markers", await file());
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  t.check(await page.evaluate(() => document.querySelector("main > h5").textContent === "五级改" && document.querySelector("main > h6").textContent === "六级改"), "reload keeps text and levels");
  await hoverHeading(t, "五级改");
  const { badge } = await badgeOf(t, "五级改");
  await page.mouse.click(badge.x, badge.y);
  await page.waitForSelector(".ge-pop .ge-pop-row", { visible: true, timeout: 3000 });
  const row = await page.evaluate(() => {
    const el = [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((item) => item.textContent.trim() === "减小一级");
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
  await page.mouse.click(row.x, row.y);
  await t.settle();
  const shifted = changed.replace("##### 五级改", "###### 五级改");
  t.check((await file()) === shifted, "the badge changes H5 to H6", await file());
  await t.caret("六级改");
  await t.press("Enter");
  await t.type("新段落");
  await t.settle();
  t.check((await file()) === shifted.replace("六级改", "六级改\n\n新段落"), "Enter after H6 starts a paragraph", await file());
  await t.caret("尾段");
  for (const level of [5, 6]) {
    await t.press("Enter");
    await t.type("#".repeat(level) + " ");
    await t.settle(); // Autosave the bare marker before the first word.
    await t.type(level === 5 ? "附录" : "附注");
  }
  await t.settle();
  t.check((await file()).endsWith("尾段\n\n##### 附录\n\n###### 附注\n"), "Markdown shortcuts create H5 and H6", await file());
  t.check(await cards(t) === 0, "no changes refused");
}

export async function folderProfileMenus(t, context) {
  const { openBlockMenu, dragBeside, clickControl, pickInMenu, waitFor } = context;
  const { page } = t;
  const { file, address } = await openNote(t, context, MENUS);
  t.check(await page.evaluate(() => document.documentElement.getAttribute("data-ge-profile")) === "markdown", "the page's profile: Markdown's");

  // "/" at a paragraph's end: Markdown's blocks to make below it, 公式, 链接, 脚注 (a footnote, 2026-12-06), 子页面 (a new note's
  // link, S4 of the subpages') and 页面 (a page block, `[其他](其他.md)<!-- gallery:mention -->` since 052-md-links); nothing else.
  await t.caret("第二段文字", { where: "end" });
  await t.type("/");
  await page.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
  const rows = await visibleLabels(t, ".ge-pop-row .ge-pop-label");
  const allowed = new Set([...OFFERED.map(label), "公式", "链接", "脚注", "子页面", "页面"]);
  t.check(rows.length > 0 && rows.every((row) => allowed.has(row)), "\"/\" offers what Markdown writes alone", JSON.stringify(rows));
  t.check(OFFERED.filter((type) => type !== "paragraph").every((type) => rows.includes(label(type))), "every block Markdown writes among them", JSON.stringify(rows));
  t.check(LEFT_OUT.every((type) => !rows.includes(label(type))), "no 小字… (its 提示块 Gallery's, of no type or GitHub's five: 0.5.2; 折叠列表 offered since 0.5.2's notes 6.5)", JSON.stringify(rows));
  await t.press("Escape");
  await t.press("Backspace");

  // The block menu: its grid Markdown's types alone, no 颜色 or 分区与分栏 (对齐与缩进 since 052-md-align: a run's <div align>);
  // 在下方新建's blocks Markdown's.
  const menu = await openBlockMenu(t, "main p");
  const types = menu.filter((row) => row.type).map((row) => row.text);
  const own = menu.filter((row) => !row.type).map((row) => row.text);
  t.check(types.length > 0 && types.every((type) => allowed.has(type)), "the handle's grid: Markdown's types alone", JSON.stringify(types));
  t.check(!own.some((row) => /^(颜色|分区与分栏)/.test(row)) && own.some((row) => row.startsWith("对齐与缩进")), "no 颜色 or 分区与分栏; 对齐与缩进", JSON.stringify(own));
  const below = await page.evaluateHandle(() => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.textContent.startsWith("在下方新建")));
  const box = await below.boundingBox();
  await page.mouse.move(box.x + 20, box.y + box.height / 2, { steps: 3 });
  await page.waitForFunction(() => document.querySelectorAll(".ge-pop").length === 2, { timeout: 3000, polling: 50 });
  const made = await page.evaluate(() => [...document.querySelectorAll(".ge-pop")[1].querySelectorAll(".ge-pop-row .ge-pop-label")].map((node) => node.textContent));
  t.check(made.length > 0 && made.every((row) => allowed.has(row)), "在下方新建: Markdown's blocks alone", JSON.stringify(made));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await t.sleep(150);

  // The format bar: the marks Markdown has, seven buttons and 更多 (链接 and 批注 in it: the user's 2026-12-18, 代码 and 公式 on the bar;
  // 文字颜色 and 下划线 at its end since 052-md-marks).
  await selectWords(t, "第一段文字", "第一段");
  const tools = await page.evaluate(() => [...document.querySelectorAll(".ge-format:not(.ge-cell-bar) .ge-format-box .ge-tool")].filter((node) => node.getClientRects().length > 0).map((node) => node.dataset.tool));
  t.check(tools.join() === "brush,bold,italic,strike,clear,code,formula,more", "the format bar: Markdown's marks alone", tools.join());
  await clickControl(t, '.ge-format .ge-tool[data-tool="more"]');
  const more = await page.evaluate(() => [...document.querySelectorAll(".ge-format:not(.ge-cell-bar) .ge-more .ge-more-item")].filter((node) => node.getClientRects().length > 0).map((node) => node.dataset.tool));
  t.check(more.join() === "link,annotate,color,underline", "its 更多: 链接, 批注, 文字颜色, 下划线", more.join());
  await page.keyboard.press("Escape");
  await selectWords(t, "第一段文字", "第一段");
  // Ctrl+U: an underline, the file's <u> (052-md-marks); again, gone.
  await t.combo("Control", "u");
  await t.settle();
  t.check(await page.evaluate(() => document.querySelector("main u")?.className) === "doc-underline-plain doc-underline-thin" && (await file()).includes("<u>第一段</u>"), "Ctrl+U: an underline, <u> in the file", await file());
  await selectWords(t, "第一段文字", "第一段");
  await t.combo("Control", "u");
  await t.settle();
  t.check(await page.evaluate(() => !document.querySelector("main u")) && !(await file()).includes("<u>"), "Ctrl+U again: gone", await file());
  // Italic from its button: written.
  await clickControl(t, '.ge-format .ge-tool[data-tool="italic"]');
  await t.settle();
  t.check((await file()) === MENUS.replace("第一段文字", "*第一段*文字"), "italic written as Markdown's", await file());

  // A block dragged to another's right edge: no columns (it goes above or below, or nowhere).
  await dragBeside(t, "第三段文字", "第二段文字", "right");
  await t.settle();
  t.check(await page.evaluate(() => !document.querySelector("main .doc-columns")), "no row of columns on the page");
  t.check(!holdsHtml(await file()), "the file holds no HTML", await file());

  // A table's column menu: 标题列, 颜色, 对齐 and its widths as a Gallery document's (md-blocks), no 标题行.
  const before = await file();
  await t.caret("第一段文字", { where: "end" });
  const cell = await page.evaluate(() => { const r = [...document.querySelectorAll("main .doc-table td")].find((node) => node.textContent === "一").getBoundingClientRect(); return { x: r.left + 10, y: r.top + 10, top: document.querySelector("main .doc-table").getBoundingClientRect().top + 3 }; });
  await page.mouse.move(cell.x, cell.y, { steps: 2 });
  await page.mouse.move(cell.x, cell.top, { steps: 3 });
  await t.sleep(200);
  await clickControl(t, '.ge-tgrip[data-axis="column"]');
  await page.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
  const column = await visibleLabels(t, ".ge-pop-row .ge-pop-label");
  t.check(["标题列", "颜色", "对齐", "自动调整列宽"].every((row) => column.includes(row)) && !column.includes("标题行"), "a column's menu: 标题列, 颜色, 对齐, 自动调整列宽, no 标题行", JSON.stringify(column));
  // The column blue: the file's note of it, the table's lines as they were.
  await pickInMenu(t, "颜色", "蓝色背景");
  await waitFor(t, async () => (await file()).includes("<!-- gallery"), 8000);
  const colored = await file();
  t.check(colored.startsWith(before) && /^\n<!-- gallery\n\{"table":1,"head":\["甲","乙"\],"cells":\{"0,0":"\+doc-highlight-blue -doc-highlight-gray","1,0":"\+doc-highlight-blue","2,0":"\+doc-highlight-blue"\}\}\n-->\n$/.test(colored.slice(before.length)), "the column's color: the note at the file's end after a blank line, every byte before it as it was", colored);
  await page.keyboard.press("Escape");
  await t.sleep(150);
  // Its cells' bar: color, alignment and merging (052-md-table-merge).
  const center = (words) => page.evaluate((words) => { const r = [...document.querySelectorAll("main .doc-table td")].find((node) => node.textContent === words).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, words);
  const a = await center("一");
  const b = await center("二");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForSelector(".ge-cell-bar:not([hidden])", { timeout: 5000 });
  const bar = await page.evaluate(() => [...document.querySelectorAll(".ge-cell-bar .ge-format-box .ge-tool")].filter((node) => !node.hidden && node.getClientRects().length > 0).map((node) => node.dataset.tool));
  t.check(bar.includes("color") && bar.includes("align") && bar.includes("merge"), "the cells' bar: color, alignment and merging", bar.join());
  // 合并单元格: their words in the first (a line break between), the slot it covers an empty cell of the file's, the merge the
  // note's; every line before the table's row as it was.
  const tableLines = (text) => text.slice(text.indexOf("| 甲 |"), text.indexOf("\n\n<!-- gallery"));
  await clickControl(t, '.ge-cell-bar .ge-tool[data-tool="merge"]');
  await waitFor(t, async () => (await file()).includes('"merged"'), 8000);
  const merged = await file();
  t.check(tableLines(merged) === "| 甲 | 乙 |\n|---|---|\n| 一<br>二 |  |\n| 三 | 四 |" && /"merged":\{"1,0":\[1,2\]\}/.test(merged) && merged.startsWith(before.slice(0, before.indexOf("| 甲 |"))), "two cells merged: the words in the first, the slot it covers empty, the merge the note's", merged);
  t.check(await page.evaluate(() => document.querySelector("main .doc-table td[colspan='2']")?.textContent === "一二"), "the merged cell on the page");
  await page.keyboard.press("Escape");
  await t.sleep(150);
  // 拆分单元格 (Esc with the caret in it selects it): the words in its first cell, the merge gone from the note.
  const inMerged = await page.evaluate(() => { const r = document.querySelector("main .doc-table td[colspan='2']").getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2 }; });
  await page.mouse.click(inMerged.x, inMerged.y);
  await t.sleep(150);
  await page.keyboard.press("Escape");
  await page.waitForSelector('.ge-cell-bar:not([hidden]) .ge-tool[data-tool="merge"][aria-label="拆分单元格"]', { visible: true, timeout: 5000 });
  await clickControl(t, '.ge-cell-bar .ge-tool[data-tool="merge"]');
  await waitFor(t, async () => !(await file()).includes('"merged"'), 8000);
  const split = await file();
  t.check(tableLines(split) === "| 甲 | 乙 |\n|---|---|\n| 一<br>二 |  |\n| 三 | 四 |" && split.includes('"cells":'), "made separate again: the words in its first cell, the note its looks alone", split);
  await page.keyboard.press("Escape");
  await t.sleep(150);
  // The table's block menu: 对齐, 标题列, 标题行, 一键优化, 均分列宽, 铺满正文宽度.
  const tableMenu = (await openBlockMenu(t, "main .doc-table")).filter((row) => !row.type).map((row) => row.text);
  t.check(["对齐", "标题列", "标题行", "一键优化", "均分列宽", "铺满正文宽度"].every((row) => tableMenu.some((text) => text.startsWith(row))), "the table's block menu: a Gallery document's rows, 标题行 among them", JSON.stringify(tableMenu));
  // 标题行 off: the note's alone, every line of the table as it was.
  const headerRow = await page.evaluate(() => { const node = [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((row) => row.querySelector(".ge-pop-label")?.textContent === "标题行"); const r = node.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; });
  await page.mouse.click(headerRow.x, headerRow.y);
  await waitFor(t, async () => (await file()).includes('"headerRow":false'), 8000);
  const off = await file();
  t.check(off.startsWith(split.slice(0, split.indexOf("\n\n<!-- gallery"))) && !await page.evaluate(() => Boolean(document.querySelector("main .doc-table thead"))), "the header row off: the note's, the file's lines before it as they were", off);
  await page.keyboard.press("Escape");
  await t.sleep(150);
  // Opened again: the column blue (read from the note), no header row, nothing refused.
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  const blue = await page.evaluate(() => [...document.querySelectorAll("main .doc-table tr")].map((row) => row.cells[0].classList.contains("doc-highlight-blue")));
  t.check(blue.length === 3 && blue.every(Boolean), "opened again: the column blue", JSON.stringify(blue));
  t.check(await page.evaluate(() => !document.querySelector("main .doc-table thead") && document.querySelector("main .doc-table tr").cells[0].localName === "td"), "opened again: no header row");
  t.check(await cards(t) === 0, "nothing refused");

  // 文字颜色 from 更多 (052-md-marks): red words a <span style> of the light red; blue then, the tag's value alone changed; a
  // background a <span style> of its own, the yellow one a <mark>.
  const pickColor = async (words, part, family, value) => {
    await selectWords(t, words, part);
    await clickControl(t, '.ge-format .ge-tool[data-tool="more"]');
    await clickControl(t, '.ge-format .ge-more .ge-more-item[data-tool="color"]');
    await page.waitForSelector(`.ge-swatch[data-family="${family}"][data-value="${value}"]`, { visible: true, timeout: 5000 });
    await clickControl(t, `.ge-swatch[data-family="${family}"][data-value="${value}"]`);
    await page.keyboard.press("Escape");
    await t.settle();
  };
  const plainSecond = await file();
  await pickColor("第二段文字", "第二段", "text", "red");
  await waitFor(t, async () => (await file()).includes('<span style="color: #cf5148">第二段</span>文字。'), 8000);
  t.check((await file()) === plainSecond.replace("第二段文字。", '<span style="color: #cf5148">第二段</span>文字。'), "文字颜色 红色: a <span style> of the light red, nothing else", await file());
  t.check(await page.evaluate(() => document.querySelector("main .doc-text-red")?.textContent) === "第二段", "red on the page");
  await pickColor("第二段文字", "第二段", "text", "blue");
  await waitFor(t, async () => (await file()).includes("#387dc9"), 8000);
  t.check((await file()) === plainSecond.replace("第二段文字。", '<span style="color: #387dc9">第二段</span>文字。'), "made blue: the tag's value alone", await file());
  await pickColor("第三段文字", "文字", "highlight", "yellow");
  await waitFor(t, async () => (await file()).includes("<mark>"), 8000);
  t.check((await file()).includes("第三段<mark>文字</mark>。"), "a yellow background: <mark>", await file());
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  t.check(await page.evaluate(() => [document.querySelector("main .doc-text-blue")?.textContent, document.querySelector("main .doc-highlight-yellow")?.textContent].join()) === "第二段,文字", "opened again: the colors read back");
  t.check(await cards(t) === 0, "nothing refused");
}

const COPIED = `<div class="doc-callout"><p>提示里的话</p></div>
    <div class="doc-columns"><div class="doc-column"><p>左栏的字</p></div><div class="doc-column"><p>右栏的字</p></div></div>
    <p class="doc-text-red">红色的段落，<u>下划线</u>和<span class="doc-highlight-yellow">底色</span>，<strong>粗体</strong>留着</p>
    <div class="doc-table-wrap"><table class="doc-table"><tbody><tr><td colspan="2">两格合一</td></tr><tr><td>甲</td><td>乙</td></tr></tbody></table></div>`;

export async function folderProfilePaste(t, context) {
  const { pageOf } = context;
  const { page } = t;
  // Copied on a Gallery document: its three blocks, the page's own copy.
  await t.agentEdit(pageOf("复制来源", COPIED));
  await t.open();
  await t.caret("红色的段落");
  for (let press = 0; press < 4 && await page.evaluate(() => window.__gallerySelected().length) < 3; press++) await t.combo("Control", "a");
  const copied = await page.evaluate(() => {
    const transfer = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
    return Object.fromEntries([...transfer.types].map((type) => [type, transfer.getData(type)]));
  });
  t.check(Boolean(copied["application/x-gallery-blocks"]) && copied["application/x-gallery-blocks"].includes("callout"), "the Gallery document's blocks copied as the page's own", Object.keys(copied).join());

  const { file } = await openNote(t, context, "# 粘贴\n\n开头的一段。\n");
  const paste = (types) => page.evaluate((types) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(types)) transfer.setData(type, value);
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, types);
  await t.caret("开头的一段", { where: "end" });
  await t.press("Enter");
  await paste(copied);
  await t.settle();
  const shown = await page.evaluate(() => ({
    gallery: document.querySelectorAll("main .doc-columns, main .doc-column, main u, main [class*='doc-text-'], main span[class*='doc-highlight-']").length,
    quote: document.querySelector("main .doc-callout")?.textContent.trim() ?? null,
    alert: document.querySelector("main .doc-callout")?.getAttribute("data-callout") ?? "none",
    words: [...document.querySelectorAll("main p")].map((node) => node.textContent.trim()),
    bold: document.querySelector("main strong")?.textContent ?? null,
  }));
  t.check(shown.gallery === 2 && shown.quote === "提示里的话" && shown.alert === "none", "the callout a 提示块 of no type (0.5.2; GitHub's note from stage P2e), the columns and the paragraph's color gone from the page, its underline and background kept (052-md-marks)", JSON.stringify(shown));
  t.check(["左栏的字", "右栏的字", "红色的段落，下划线和底色，粗体留着"].every((words) => shown.words.includes(words)) && shown.bold === "粗体", "the columns' blocks and the paragraph's words, its bold kept", JSON.stringify(shown));
  let md = await file();
  t.check(!holdsHtml(marksAside(md)), "the .md holds no HTML but the marks", md);
  t.check(md.includes("> [!callout]\n> 提示里的话") && md.includes("左栏的字\n\n右栏的字") && md.includes("红色的段落，<u>下划线</u>和<mark>底色</mark>，**粗体**留着"), "the .md: a [!callout], the columns' paragraphs, the paragraph with its bold, underline and background", md);
  // The table: its merged cell and its header row off kept (052-md-table-merge), GFM's slots, the note saying them.
  t.check(md.includes("| 两格合一 |  |\n| --- | --- |\n| 甲 | 乙 |") && md.includes('{"table":1,"head":["两格合一",""],"merged":{"0,0":[1,2]},"headerRow":false}'), "the table: its merged cell and no header row, the note's", md);
  t.check(await page.evaluate(() => { const table = document.querySelector("main .doc-table"); return Boolean(table) && !table.tHead && table.rows[0].cells.length === 1 && table.rows[0].cells[0].colSpan === 2; }), "on the page: merged, no header row");
  t.check(await cards(t) === 0, "nothing refused");

  // Another program's HTML (a web page's, Notion's): a disclosure, colors, an underline, a superscript, a merged cell.
  await t.caret("红色的段落", { where: "end" });
  await t.press("Enter");
  await paste({
    "text/html": '<meta charset="utf-8"><details><summary>折叠的标题</summary><p>折叠里面的字</p></details><p><span style="color: rgb(212, 76, 71)">红字</span>、<u>下划线</u>、x<sup>2</sup></p><table><tbody><tr><td colspan="2">合并的格</td></tr><tr><td>左</td><td>右</td></tr></tbody></table>',
    "text/plain": "折叠的标题\n折叠里面的字\n红字、下划线、x2\n合并的格\n左 右",
  });
  await t.settle();
  md = await file();
  t.check(!holdsHtml(marksAside(md).replace(/<\/?(?:details|summary)>/g, "")), "the .md holds no HTML still but the disclosure's and the marks", md);
  t.check(md.includes("<details><summary>折叠的标题</summary>\n\n折叠里面的字\n\n</details>"), "the disclosure GitHub's <details>, its words in it (0.5.2's notes 6.5; a list's item before)", md);
  t.check(md.includes("红字、<u>下划线</u>、x2"), "the underline kept (052-md-marks); the color (a web page's style, the import's none as in a Gallery document) and the superscript their words", md);
  t.check(/\| 合并的格 \|\s*\|/.test(md) && md.includes("| 左 | 右 |"), "the merged cell made separate cells", md);
  t.check(await page.evaluate(() => !document.querySelector("main sup") && document.querySelectorAll("main u").length === 2 && document.querySelectorAll("main details.doc-details").length === 1 && document.querySelectorAll("main [colspan]").length === 1), "the superscript not on the page, the underlines are, the disclosure a 折叠列表 (the merged cell the Gallery document's table's alone)");
  t.check(await cards(t) === 0, "nothing refused");

  // Markdown text as other tools and Agents write it (0.5.5; src/shared/markdown-forms.mjs): pasted as the page of such a file shows it.
  const before = await file();
  await t.caret("开头的一段", { where: "end" });
  await t.press("Enter");
  await paste({ "text/plain": '> [!info]- 上线前\n> 先看 ==这三件==\n\n::: warning 小心\n会重启\n:::\n\n??? note "回退的办法"\n    - 停服务\n    - 换回旧包\n\n<aside>\n📌 只在周三做\n</aside>' });
  await t.settle();
  const forms = await page.evaluate(() => ({
    callouts: [...document.querySelectorAll("main .doc-callout[data-callout]")].map((node) => `${node.dataset.callout}: ${[...node.querySelectorAll("p")].map((each) => each.innerHTML.replace(/<(\w+)[^>]*>/g, "<$1>")).join(" | ")}`),
    fold: [...document.querySelectorAll("main details.doc-details")].find((node) => node.querySelector("summary").textContent.trim() === "回退的办法")?.querySelectorAll("li").length ?? null,
    aside: [...document.querySelectorAll("main .doc-panel")].map((node) => `${node.querySelectorAll(".doc-icon").length} ${node.querySelector("p")?.textContent}`),
    marks: ["[!info]", ":::", "???", "aside", "=="].filter((mark) => document.querySelector("main").textContent.includes(mark)),
  }));
  t.check(JSON.stringify(forms.callouts) === JSON.stringify(["note: <strong>上线前</strong> | 先看 <span>这三件</span>", "warning: <strong>小心</strong> | 会重启"]), "callouts of GitHub's nearest type, their titles bold", JSON.stringify(forms));
  t.check(forms.fold === 2 && JSON.stringify(forms.aside) === '["1 只在周三做"]' && forms.marks.length === 0, "a fold with its list, a highlight block, no mark of theirs left as words", JSON.stringify(forms));
  md = await file();
  t.check(["> [!NOTE]\n> **上线前**\n>\n> 先看 <mark>这三件</mark>", "> [!WARNING]\n> **小心**\n>\n> 会重启", "<details><summary>回退的办法</summary>\n\n- 停服务\n- 换回旧包\n\n</details>", "> [!highlight] 📌\n> 只在周三做"].every((each) => md.includes(each)), "the .md: as GitHub reads them", md);
  t.check(await cards(t) === 0, "nothing refused");
  for (let step = 0; step < 6 && (await file()) !== before; step++) {
    await t.combo("Control", "z");
    await t.combo("Control", "s");
    await t.settle();
  }
  t.check((await file()) === before, "undone: the file's bytes as before", await file());
}

// A note whose second paragraph the file centres (a run of one block, 0.5.2's notes 6.5).
const ALIGNED = "# 对齐\n\n第一段文字。\n\n<div align=\"center\">\n\n居中一段。\n\n</div>\n\n第三段文字。\n";

// folderAlign (052-md-align): the run drawn centred, no container of it on the page; 对齐与缩进 › 居中对齐 on the paragraph before
// it written into the run's <div> (one run), 增加缩进 on the one after it a <div style="margin-left: 2em"> of its own (one undo step
// takes it off, the file's bytes as before); Enter at the end of the run's last paragraph a centred one, its words written in the
// run; Backspace at its start its alignment off, written after the run's </div>; the last one indented then right-aligned, one
// <div align style>, then deleted, gone with it; opened again, the same looks; nothing refused. A quote's own block menu has
// neither 对齐与缩进 nor 颜色 there (a Gallery document's quote has its paragraphs' since 0.5.2: looksHeld, on a page of block
// colors alone).
export async function folderAlign(t, context) {
  const { openBlockMenu, pickInMenu, waitFor } = context;
  const { page } = t;
  const { file, address, folder } = await openNote(t, context, ALIGNED);
  const looks = () => page.evaluate(() => [...document.querySelectorAll("main > p, main > h2")].map((node) => {
    const style = getComputedStyle(node);
    return `${node.textContent}:${style.textAlign}:${style.marginLeft}`;
  }));
  const shownAt = (words) => page.evaluate((words) => {
    const node = [...document.querySelectorAll("main > p")].find((each) => each.textContent === words);
    return node ? { align: getComputedStyle(node).textAlign, indent: getComputedStyle(node).marginLeft, cls: node.className } : null;
  }, words);
  const drawn = await shownAt("居中一段。");
  t.check(drawn?.align === "center" && drawn.cls.includes("doc-align-center"), "the run's paragraph drawn centred", JSON.stringify(drawn));
  t.check(await page.evaluate(() => !document.querySelector("main .doc-md-raw, main div[align]")), "no container of it on the page, no HTML shown");

  // 对齐与缩进 on the paragraph before the run (no 颜色 there): 居中对齐 writes it into the run.
  const rows = (await openBlockMenu(t, "main > p")).filter((row) => !row.type).map((row) => row.text);
  t.check(rows.some((row) => row.startsWith("对齐与缩进")) && !rows.some((row) => row.startsWith("颜色")), "a paragraph's block menu: 对齐与缩进, no 颜色", JSON.stringify(rows));
  await pickInMenu(t, "对齐与缩进", "居中对齐");
  const joined = "# 对齐\n\n<div align=\"center\">\n\n第一段文字。\n\n居中一段。\n\n</div>\n\n第三段文字。\n";
  await waitFor(t, async () => (await file()) === joined, 8000);
  t.check((await file()) === joined && (await shownAt("第一段文字。"))?.align === "center", "居中对齐: the paragraph in the run's <div>, centred", await file());

  // 增加缩进 on the paragraph after it: a <div style="margin-left: 2em"> of its own, a level (two characters) in; undone.
  await openBlockMenu(t, "main > p:last-of-type");
  await pickInMenu(t, "对齐与缩进", "增加缩进");
  const indented = `${joined.slice(0, joined.indexOf("第三段文字。"))}<div style="margin-left: 2em">\n\n第三段文字。\n\n</div>\n`;
  await waitFor(t, async () => (await file()) === indented, 8000);
  const inset = await shownAt("第三段文字。");
  t.check((await file()) === indented && inset?.indent === "32px", "增加缩进: its own <div style>, 32px in", JSON.stringify({ file: await file(), inset }));
  await t.combo("Control", "z");
  await waitFor(t, async () => (await file()) === joined, 8000);
  t.check((await file()) === joined, "one undo step: the file as before", await file());

  // Enter at the end of the run's last paragraph: a centred one, typed, in the run.
  await t.caret("居中一段", { where: "end" });
  await t.press("Enter");
  await t.type("新的一段");
  const typed = joined.replace("居中一段。\n\n</div>", "居中一段。\n\n新的一段\n\n</div>");
  await waitFor(t, async () => (await file()) === typed, 8000);
  t.check((await file()) === typed && (await shownAt("新的一段"))?.align === "center", "Enter in the run: a centred paragraph, its words in the run", await file());

  // Backspace at its start: its alignment off, the words staying, written after the run.
  await t.caret("新的一段", { where: "start" });
  await t.press("Backspace");
  const out = joined.replace("</div>\n\n第三段文字。", "</div>\n\n新的一段\n\n第三段文字。");
  await waitFor(t, async () => (await file()) === out, 8000);
  t.check((await file()) === out && ["start", "left"].includes((await shownAt("新的一段"))?.align), "Backspace at its start: its alignment off, written after the run", JSON.stringify({ file: await file(), look: await shownAt("新的一段") }));

  // The paragraph after it indented, then right-aligned (the page's classes in that order, the file's view the other), then
  // deleted: gone from the file (the page's next commit on the view the write answered with).
  await openBlockMenu(t, "main > p:last-of-type");
  await pickInMenu(t, "对齐与缩进", "增加缩进");
  const inset2 = out.replace("第三段文字。\n", '<div style="margin-left: 2em">\n\n第三段文字。\n\n</div>\n');
  await waitFor(t, async () => (await file()) === inset2, 8000);
  await openBlockMenu(t, "main > p:last-of-type");
  await pickInMenu(t, "对齐与缩进", "右对齐");
  const right = out.replace("第三段文字。\n", '<div align="right" style="margin-left: 2em">\n\n第三段文字。\n\n</div>\n');
  await waitFor(t, async () => (await file()) === right, 8000);
  const both = await shownAt("第三段文字。");
  t.check((await file()) === right && both?.align === "right" && both.indent === "32px", "增加缩进, then 右对齐: one <div align style>", JSON.stringify({ file: await file(), both }));
  await t.caret("第三段文字", { where: "end" });
  await t.press("Escape");
  await t.press("Backspace");
  const gone = out.replace("\n\n第三段文字。\n", "\n");
  await waitFor(t, async () => (await file()) === gone, 8000);
  t.check((await file()) === gone, "then deleted: gone from the file, its <div> too", await file());

  // Opened again: the same looks.
  const before = await looks();
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  t.check(JSON.stringify(await looks()) === JSON.stringify(before), "opened again: the same looks", JSON.stringify({ before, after: await looks() }));
  t.check(await cards(t) === 0, "nothing refused");

  // A quote of the folder's: its block menu as before (no 对齐与缩进, no 颜色), its second paragraph's 对齐与缩进 as ever.
  await fs.writeFile(path.join(folder.root, "quote.md"), "# 引用\n\n> 引文一\n>\n> 引文二\n");
  const quoteDoc = () => page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "quote.md")?.id ?? null, folder.id);
  await waitFor(t, async () => Boolean(await quoteDoc()), 8000);
  await page.goto(`${new URL(address).origin}/~${folder.id}/generated/${await quoteDoc()}.html`, { waitUntil: "load" });
  await t.ready();
  const quoteRows = (await openBlockMenu(t, "main > blockquote", { dy: 10 })).filter((row) => !row.type).map((row) => row.text);
  await page.keyboard.press("Escape");
  const secondRows = (await openBlockMenu(t, "main > blockquote > p:last-child", { dy: 10 })).filter((row) => !row.type).map((row) => row.text);
  await page.keyboard.press("Escape");
  t.check(!quoteRows.some((row) => /^(对齐|颜色)/.test(row)) && secondRows.some((row) => row.startsWith("对齐与缩进")), "a quote on a Markdown page: no 对齐与缩进 or 颜色 of its own, its later paragraph's 对齐与缩进", JSON.stringify({ quoteRows, secondRows }));
}

export async function folderProfileWrites(t, context) {
  const { page } = t;
  const { file } = await openNote(t, context, "# 写回\n\n网址写在这里：\n\n| 甲 | 乙 |\n|---|---|\n| 一 | 二 |\n\n- [x] 完成的\n- [ ] 没完成的\n");
  // An address typed: saved, the page showing it as the file reads (a link, GFM's).
  await t.caret("网址写在这里：", { where: "end" });
  await t.type("https://example.com/a");
  await t.settle();
  t.check((await file()).includes("网址写在这里：https://example.com/a\n"), "an address typed: saved as typed", await file());
  t.check(await cards(t) === 0, "no card");
  const linked = await context.waitFor(t, () => page.evaluate(() => document.querySelector('main p a[href="https://example.com/a"]')?.textContent === "https://example.com/a"), 5000);
  t.check(linked, "the page shows it as the file reads: a link");
  // A to-do list turned bullets (both items selected, the block menu's grid: the list turned, its ticks kept on the
  // page as Gallery keeps them): saved with no tick.
  await t.caret("完成的", { where: "end" });
  await t.press("Escape");
  await t.combo("Shift", "ArrowDown");
  t.check(await page.evaluate(() => window.__gallerySelected().length) === 2, "both items selected");
  await context.openBlockMenu(t, ":selected");
  await context.clickControl(t, `.ge-pop .ge-type[aria-label="${label("bullets")}"]`);
  await t.settle();
  t.check((await file()).endsWith("- 完成的\n- 没完成的\n"), "a to-do list turned bullets: saved, no tick", await file());
  t.check(await cards(t) === 0, "no card");
  // The page's own blocks copied and pasted on it (a paragraph and a table, the table a copy of its unit): saved.
  await page.keyboard.press("Escape");
  await t.caret("网址写在这里", { where: "end" });
  await t.press("Escape");
  await t.combo("Shift", "ArrowDown");
  t.check(await page.evaluate(() => window.__gallerySelected().length) === 2, "the paragraph and the table selected");
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  await t.settle();
  const again = await file();
  t.check((again.match(/\| 甲 \| 乙 \|/g) ?? []).length === 2 && (again.match(/网址写在这里/g) ?? []).length === 2 && !holdsHtml(again), "pasted after them: the file holds both twice, no HTML", again);
  t.check(await cards(t) === 0, "no card");
  // A table made from "/" below a paragraph: saved as a Markdown table (no widths, no 识别数字列 of its own).
  await page.keyboard.press("Escape");
  const tables = (text) => (text.match(/^\| --- \| --- \| --- \|$/gm) ?? []).length;
  const before = tables(await file());
  await t.caret("网址写在这里", { where: "end" });
  await t.type(" /biaoge");
  await page.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
  await t.press("Enter");
  await t.settle();
  const made = await file();
  t.check(tables(made) === before + 1 && !holdsHtml(made), "a table made from \"/\": saved as a Markdown table", made);
  t.check(await cards(t) === 0, "no card", await t.status());
}

// Bold over words and half a piece of inline code on a Markdown page (2026-12-14, docs/editor.md "Inline formatting"): a code
// span holds words alone (`codeMarks`, none of Markdown's), so the mark takes the whole code, never splitting it: written
// **…`code`**, the page's code one piece inside the bold; bold over part of a bold code takes it off the whole code; undone,
// the bold back. No card, no HTML.
export async function folderProfileCodeMarks(t, context) {
  const { clickControl } = context;
  const { page } = t;
  // (A second paragraph for the caret's bold inside a code, the file's end.)
  const TAIL = "\n光标在 `abcdef` 里面。\n";
  const md = "# 代码\n\n这份文档是 `{ rootId, blocks, key }`，块记录在里面。\n" + TAIL;
  const { file } = await openNote(t, context, md);
  const across = async (text, part) => {
    await page.evaluate((text, part) => {
      const host = [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(text));
      host.focus();
      const texts = [];
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) texts.push(node);
      const at = texts.map((node) => node.data).join("").indexOf(part);
      const point = (offset, end) => {
        for (const node of texts) {
          if (offset < node.data.length || (end && offset === node.data.length)) return [node, offset];
          offset -= node.data.length;
        }
        return [texts.at(-1), texts.at(-1).data.length];
      };
      const range = document.createRange();
      range.setStart(...point(at, false));
      range.setEnd(...point(at + part.length, true));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, text, part);
    await page.waitForSelector(".ge-format:not(.ge-cell-bar):not([hidden])", { timeout: 5000 });
    await t.sleep(100);
  };
  const shape = () => page.evaluate(() => {
    const p = document.querySelector("main p");
    const code = p.querySelector("code");
    return { codes: p.querySelectorAll("code").length, inBold: Boolean(code.closest("strong")), boldInside: Boolean(code.querySelector("strong, b")), selected: getSelection().toString().replace(/​/g, "") };
  });
  await across("这份文档是", "文档是 { rootId, blo");
  await clickControl(t, '.ge-format .ge-tool[data-tool="bold"]');
  const bolded = await shape();
  t.check(bolded.codes === 1 && bolded.inBold && !bolded.boldInside && bolded.selected === "文档是 { rootId, blocks, key }", "bold over half the code takes the whole code: one code inside the bold, the selection over it", JSON.stringify(bolded));
  await t.settle();
  t.check((await file()) === "# 代码\n\n这份**文档是 `{ rootId, blocks, key }`**，块记录在里面。\n" + TAIL, "written **…`code`**", await file());
  // Bold over part of the bold code: off the whole code.
  await across("这份文档是", "blo");
  await clickControl(t, '.ge-format .ge-tool[data-tool="bold"]');
  const plain = await shape();
  t.check(plain.codes === 1 && !plain.inBold && !plain.boldInside, "bold again inside it: the whole code plain", JSON.stringify(plain));
  await t.settle();
  const unbolded = await file();
  // The bold left ends in a space: <strong>, as any bold ending in one is written (**…** does not close after a space).
  t.check(unbolded === "# 代码\n\n这份<strong>文档是 </strong>`{ rootId, blocks, key }`，块记录在里面。\n" + TAIL, "written: the code plain, the words before it still bold", unbolded);
  await t.combo("Control", "z");
  await t.settle();
  // The writer changes what changed alone: the file's own <strong> of the words before it kept, the code's bold written beside it.
  const undone = await file();
  const back = await page.evaluate(() => document.querySelector("main p").innerHTML.replace(/ data-ge-src=""/g, ""));
  t.check(back === "这份<strong>文档是 <code>{ rootId, blocks, key }</code></strong>，块记录在里面。" && ["# 代码\n\n这份**文档是 `{ rootId, blocks, key }`**，块记录在里面。\n", "# 代码\n\n这份<strong>文档是 </strong>**`{ rootId, blocks, key }`**，块记录在里面。\n"].map((each) => each + TAIL).includes(undone), "undone: the code bold again, on the page and in the file", undone + back);
  t.check(await cards(t) === 0, "no card", await t.status());
  // Ctrl+B at a caret inside a code, nothing selected, then two letters typed: the code bold whole (as above), the letters
  // where the caret was, one after the other (the caret after what was typed, not at the code's end).
  await t.caret("光标在", { after: "ab" });
  await t.combo("Control", "b");
  await t.type("x");
  await t.type("y");
  await t.settle();
  const typedIn = await page.evaluate(() => [...document.querySelectorAll("main p")].find((p) => p.textContent.includes("光标在")).innerHTML.replace(/ data-ge-src=""/g, "").replace(/\u200b/g, ""));
  t.check(typedIn === "光标在 <strong><code>abxycdef</code></strong> 里面。", "Ctrl+B inside a code, then typing: the whole code bold, the letters where the caret was", typedIn);
  const typedFile = await file();
  t.check(typedFile.endsWith("\n光标在 **`abxycdef`** 里面。\n"), "written **`…`** with the letters in place", typedFile);
  t.check(await cards(t) === 0, "still no card", await t.status());
}

// 在单元格内编辑列表和图片 (052-md-table-cells; docs/folders.md "A cell's lists and pictures"): a Markdown page's table cell
// holds a list and a picture as GitHub and Obsidian both draw them there. The file's <ul><li>…</li></ul> and ![图](pic.png)
// shown as the cell's list and picture (through the folder's file route); a word typed in an item written there alone, every
// other byte as it was; "- " typed at a cell's start making it a list's item, written <ul><li>…</li></ul>; a picture file pasted
// into the picture's cell uploaded beside the .md (assets/) and written ![](assets/image-….png) beside the other (the caret at the
// cell's end goes before a picture there, as on a Gallery document's page); its right edge's bar dragged, its width written
// <img src alt width>; opened again, all of it shown, nothing refused.
export async function folderTableCells(t, context) {
  const { waitFor, pngOf } = context;
  const { page } = t;
  const md = "# 单元格\n\n| 名称 | 说明 |\n|---|---|\n| 甲 | <ul><li>项一</li><li>项二 **粗**</li></ul> |\n| 乙 | 前面 ![图](pic.png) |\n\n尾段。\n";
  const png = Buffer.from(pngOf(60, 30));
  await fs.mkdir(path.join(t.root, "notes"), { recursive: true });
  await fs.writeFile(path.join(t.root, "notes", "pic.png"), png);
  const { file, address } = await openNote(t, context, md);
  const shown = () => page.evaluate(() => ({
    items: [...document.querySelectorAll("main .doc-table td ul > li")].map((node) => node.textContent),
    pictures: [...document.querySelectorAll("main .doc-table td img")].map((img) => ({ src: img.getAttribute("src"), file: img.getAttribute("data-ge-src"), loaded: img.complete && img.naturalWidth > 0 })),
  }));
  await waitFor(t, async () => (await shown()).pictures.every((each) => each.loaded), 8000);
  const first = await shown();
  t.check(first.items.join("|") === "项一|项二 粗", "the file's list: the cell's list", JSON.stringify(first));
  t.check(first.pictures.length === 1 && first.pictures[0].loaded && first.pictures[0].src.includes("/__gallery/folder/file/") && first.pictures[0].file === "pic.png", "the file's picture: the cell's, shown through the folder's file route", JSON.stringify(first));

  // A word typed in an item: there alone.
  await t.caret("项一", { after: "项一" });
  await t.type("改");
  await t.save();
  await t.settle();
  t.check((await file()) === md.replace("<li>项一</li>", "<li>项一改</li>"), "a word in an item: written there alone", await file());

  // "- " at a cell's start: a list's item, written as HTML's list.
  await t.caret("乙", { where: "start" });
  await t.type("- ");
  await t.type("首");
  await t.save();
  await t.settle();
  const listed = md.replace("<li>项一</li>", "<li>项一改</li>").replace("| 乙 |", "| <ul><li>首乙</li></ul> |");
  t.check((await file()) === listed, "\"- \" typed at a cell's start: <ul><li>…</li></ul>", await file());

  // A picture file pasted at the end of the picture's cell: uploaded beside the .md, written ![](assets/…).
  await page.evaluate(() => {
    const cell = [...document.querySelectorAll("main .doc-table td")].find((node) => node.textContent.includes("前面"));
    cell.scrollIntoView({ block: "center" });
    cell.focus();
    const range = document.createRange();
    range.selectNodeContents(cell);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.sleep(200);
  await page.evaluate(async (bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "shot.png", { type: "image/png" }));
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, [...png]);
  await page.waitForFunction(() => document.querySelectorAll("main .doc-table td img").length === 2, { timeout: 10000 });
  await t.settle();
  const pasted = (await file()).match(/!\[\]\((assets\/image-[0-9a-f]{12}\.png)\)/);
  const withPasted = await file();
  t.check(Boolean(pasted) && withPasted.replace(pasted[0], "") === listed, "a picture pasted: ![](assets/image-….png) in the cell, every other byte as it was", withPasted);
  const files = await fs.readdir(path.join(t.root, "notes", "assets")).catch(() => []);
  t.check(files.some((name) => /^image-[0-9a-f]{12}\.png$/.test(name)), "its file in assets/ beside the .md", JSON.stringify(files));

  // Its right edge's bar dragged: its width written as <img src alt width>.
  await waitFor(t, async () => (await shown()).pictures.every((each) => each.loaded), 8000);
  const geo = await page.evaluate(() => {
    const img = [...document.querySelectorAll("main .doc-table td img")].find((each) => each.getAttribute("data-ge-src")?.startsWith("assets/"));
    img.scrollIntoView({ block: "center" });
    const rect = img.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width };
  });
  await page.mouse.move(geo.x, geo.y, { steps: 3 });
  await t.sleep(150);
  const bar = await page.evaluate(() => {
    const rect = document.querySelector(".ge-cellpic-handle")?.getBoundingClientRect();
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
  });
  t.check(Boolean(bar), "under the pointer, the bar at its right edge");
  if (bar) {
    await page.mouse.move(bar.x, bar.y, { steps: 2 });
    await page.mouse.down();
    await page.mouse.move(bar.x + 15, bar.y, { steps: 3 });
    await page.mouse.move(bar.x + 30, bar.y, { steps: 3 });
    await page.mouse.up();
    await t.settle();
    const width = Math.round(geo.width + 30);
    const sized = await file();
    t.check(Boolean(pasted) && sized === withPasted.replace(pasted[0], `<img src="${pasted[1]}" alt="" width="${width}">`), "its width dragged: <img src alt width>, the rest as it was", JSON.stringify({ sized, width }));
  }

  // Opened again: the lists and pictures shown, nothing refused.
  await page.mouse.move(5, 5);
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  await waitFor(t, async () => (await shown()).pictures.length === 2 && (await shown()).pictures.every((each) => each.loaded), 8000);
  const again = await shown();
  t.check(again.items.join("|") === "项一改|项二 粗|首乙" && again.pictures.length === 2, "opened again: the lists and pictures", JSON.stringify(again));
  t.check(await cards(t) === 0, "nothing refused");
}

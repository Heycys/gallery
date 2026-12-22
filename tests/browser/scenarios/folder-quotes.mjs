import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// Stage P2e of the local folders (every form edited where it shows; docs/folders.md
// "The page", "Writing back"), in a real browser. folderQuoteBlocks: a quote holding a list and code, an item typed and
// split, the code given a line, each written under the quote's marks. folderAlert: GitHub's alert a 提示块 of its type (0.5.2's
// notes 6.2) drawn as github.com draws it (its title a drawing, no words of the page's, no fill), its words typed, its type
// switched in the block menu (类型) and taken away (无类型: `[!callout]`, Gallery's fill), one made by "/" (提示块, `[!callout]`). folderCallout: in an Obsidian vault Obsidian's callout (a quote of its type, ob-callout-shell: no
// fold button with no sign, `-` folded and `+` open as it opens, its button shown under the pointer, by the mouse and the
// keyboard, a block dragged to rest on a folded one's title opening it), its title typed, folded and opened (the file as it was), its type switched, one with |metadata, one of a type Obsidian does not know and one with a --- under its title
// told as Obsidian tells them (ob-callout), one made by "/". folderQuoteType (0.5.2's notes 6.2): a plain quote's block menu has no 类型; 转换为 › 提示块
// makes it Obsidian's callout in a vault (`[!note]`, its 类型 Obsidian's thirteen, no 无类型, undone) and Gallery's 提示块 on a
// GitHub page (`[!callout]`, 无类型 and the five, in a list 无类型 alone), 转换为 › 引用块 back, each its line alone. folderInlineHtml: a footnote's definition, an HTML block's words
// and a <kbd>'s words typed, each written where it was, the tags as they were.

// A folder of notes beside the studio's workspace (`vault`: an Obsidian vault), registered, its note.md's page opened.
async function openNote(t, { openHome, workbenchPost }, text, { vault = false } = {}) {
  const root = path.join(t.root, vault ? "vault" : "notes");
  await fs.mkdir(root, { recursive: true });
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  await fs.writeFile(path.join(root, "note.md"), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "note.md")?.id ?? null, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  return { file: () => fs.readFile(path.join(root, "note.md"), "utf8") };
}

const cards = (t) => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);

// "/" typed at the end of the empty paragraph after the block holding `text` (Enter there first), the row `label` chosen.
async function slash(t, text, label) {
  const { page } = t;
  await t.caret(text, { where: "end" });
  await t.press("Enter");
  await t.type("/");
  await page.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
  const rows = await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row .ge-pop-label")].filter((node) => node.getClientRects().length > 0).map((node) => node.textContent));
  const row = await page.evaluateHandle((label) => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.getClientRects().length > 0 && node.querySelector(".ge-pop-label")?.textContent === label), label);
  // (Scrolled into the menu's view first: a Markdown page offers 折叠列表 too since 0.5.2's notes 6.5, and the row may stand below it.)
  await row.evaluate((node) => node.scrollIntoView({ block: "nearest" }));
  await t.sleep(100);
  const box = await row.boundingBox();
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await t.sleep(200);
  return rows;
}

const QUOTE = "# 引用\n\n> 引用里的话\n>\n> - 第一项\n> - 第二项\n>\n> ```js\n> let a = 1;\n> ```\n\n后文。\n";

export async function folderQuoteBlocks(t, context) {
  const { page } = t;
  const { file } = await openNote(t, context, QUOTE);
  t.check(await page.evaluate(() => Boolean(document.querySelector("main blockquote > ul > li") && document.querySelector("main blockquote > .doc-code"))), "the quote holds its list and its code as blocks");
  t.check(await page.evaluate(() => !document.querySelector("main .doc-md-raw")), "no read-only block");
  t.check(await page.evaluate(() => !document.querySelector("main .doc-md-callout-fold, main .doc-md-callout-title, main details")), "a plain quote: no title row, no fold button (ob-callout-shell)");
  await t.caret("第二项", { where: "end" });
  await t.type("改过");
  await t.settle();
  t.check((await file()) === QUOTE.replace("> - 第二项", "> - 第二项改过"), "an item's words: under the quote's marks", await file());
  await t.press("Enter");
  await t.type("第三项");
  await t.settle();
  t.check((await file()) === QUOTE.replace("> - 第二项", "> - 第二项改过\n> - 第三项"), "Enter in the item: a new item in the quote's list", await file());
  await t.caret("引用里的话", { where: "end" });
  await t.type("，接着写");
  await t.settle();
  t.check((await file()) === QUOTE.replace("> - 第二项", "> - 第二项改过\n> - 第三项").replace("引用里的话", "引用里的话，接着写"), "the quote's own line: its words", await file());
  t.check((await cards(t)) === 0, "no card");
}

const ALERTS = "# 提示\n\n> [!NOTE]\n> 一条说明。\n\n正文。\n";

// A type in the open block menu's grid (转换为) clicked.
const turnTo = async (t, label) => {
  await t.page.evaluate((label) => document.querySelector(`.ge-pop .ge-type[aria-label="${label}"]`).click(), label);
  await t.settle();
};
// What the block of the open block menu is: the first selected block's tag and classes.
const selectedNow = (t) => t.page.evaluate(() => window.__gallerySelected().map((node) => `${node.localName}.${node.className}`).join());

// 0.5.2's notes 6.2: GitHub's alert is Gallery's 提示块 of its type (div.doc-callout[data-callout]), drawn as github.com draws it.
export async function folderAlert(t, context) {
  const { page } = t;
  const { openBlockMenu, pickInMenu } = context;
  const { file } = await openNote(t, context, ALERTS);
  const look = () => page.evaluate(() => {
    const box = document.querySelector("main > .doc-callout");
    const style = getComputedStyle(box, "::before");
    return { type: box.getAttribute("data-callout"), content: style.content, color: style.color, line: getComputedStyle(box).borderLeftColor, fill: getComputedStyle(box).backgroundColor, words: box.textContent.trim(), quote: Boolean(document.querySelector("main blockquote")), own: Boolean(box.querySelector(".doc-md-callout-title, .doc-md-callout-fold")) };
  });
  const title = await look();
  t.check(title.type === "note" && !title.quote && !title.own, "an alert: a 提示块 of its type (no quote, no callout's title row, no fold button)", JSON.stringify(title));
  t.check(title.content === '"Note"' && title.words === "一条说明。", "an alert: its title GitHub's (drawn), its words the file's after its mark", JSON.stringify(title));
  t.check(((title.color === "rgb(9, 105, 218)" && title.line === "rgb(9, 105, 218)") || (title.color === "rgb(68, 147, 248)" && title.line === "rgb(31, 111, 235)")) && title.fill === "rgba(0, 0, 0, 0)", "GitHub's blue (light, or dark: its title and its line), no fill", JSON.stringify(title));
  await t.caret("一条说明", { where: "end" });
  await t.type("很有用。");
  await t.settle();
  t.check((await file()) === ALERTS.replace("一条说明。", "一条说明。很有用。"), "typed in it: its mark kept", await file());
  // Its type: the block menu's 类型, 无类型 and GitHub's five (its handle by its title's row, its first line: the user's 2026-12-06).
  await openBlockMenu(t, "main > .doc-callout", { dy: 14 });
  t.check((await selectedNow(t)).startsWith("div.doc-callout"), "its title's handle: the 提示块", await selectedNow(t));
  let types = await pickInMenu(t, "类型", "Warning");
  t.check(JSON.stringify(types.choices) === JSON.stringify(["无类型", "Note", "Tip", "Important", "Warning", "Caution"]) && types.current.join() === "Note", "类型: 无类型 and GitHub's five, its own checked", JSON.stringify(types));
  await t.settle();
  t.check((await file()) === ALERTS.replace("[!NOTE]", "[!WARNING]").replace("一条说明。", "一条说明。很有用。"), "the type: its word alone", await file());
  t.check((await look()).content === '"Warning"', "drawn a warning");
  // 无类型: a 提示块 still, written [!callout], drawn with Gallery's fill and line (no title).
  await openBlockMenu(t, "main > .doc-callout", { dy: 14 });
  types = await pickInMenu(t, "类型", "无类型");
  t.check(types.current.join() === "Warning", "its own checked", JSON.stringify(types));
  await t.settle();
  t.check((await file()) === ALERTS.replace("[!NOTE]", "[!callout]").replace("一条说明。", "一条说明。很有用。"), "无类型: its line [!callout], its words as they were", await file());
  const none = await look();
  t.check(none.type === null && none.content === "none" && none.fill !== "rgba(0, 0, 0, 0)" && !none.quote, "无类型: a 提示块 of Gallery's fill, no title", JSON.stringify(none));
  // "/": 提示块, one of no type, its words typed.
  const rows = await slash(t, "正文", "提示块");
  t.check(rows.includes("提示块") && rows.includes("引用块"), "\"/\" offers 提示块 on a Markdown page", JSON.stringify(rows));
  await t.type("新的提示");
  await t.settle();
  t.check((await file()).endsWith("正文。\n\n> [!callout]\n> 新的提示\n"), "a new 提示块 written: [!callout], its words under it", await file());
  t.check((await cards(t)) === 0, "no card");
}

const CALLOUTS = "# 标注\n\n> [!tip] 原来的标题\n> 内容。\n\n> [!faq]- 折起来的\n> 藏着的话。\n\n正文。\n";
// ob-callout (2026-12-16): a type with its metadata, one Obsidian doesn't know and a title on a `---` line, as Obsidian reads them.
const TOLD = "> [!note|wide] 宽的\n> 带元数据。\n\n> [!my-thing]\n> 自己的类型。\n\n> [!note] 线上的标题\n> ---\n> 线下的字。\n\n";

// ob-callout-shell (2026-12-17, the user's: "到底是折叠块还是引用块？…应该要统一成就是引用块，只是引用块多了一个类型选项，然后你可以在第一行标题
// 的右侧放一个折叠按钮，只有光标在那里面了才显示"): a `+` one, open, beside the `-` one.
const OPEN = "> [!info]+ 开着的\n> 看得见的话。\n\n";
const NOTE = CALLOUTS.replace("正文。", TOLD + OPEN + "正文。");

// Each callout on the page, by its type: its element, its fold button (and what it says), folded or not, its blocks shown.
const foldsOf = (t) => t.page.evaluate(() => Object.fromEntries([...document.querySelectorAll("main [data-md-callout]")].map((quote) => {
  const button = quote.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-fold");
  const body = [...quote.children].filter((child) => !child.classList.contains("doc-md-callout-title"));
  return [quote.getAttribute("data-md-callout"), { tag: quote.localName, button: Boolean(button), expanded: button?.getAttribute("aria-expanded") ?? null, folded: quote.hasAttribute("data-md-folded"), shown: body.some((child) => child.getClientRects().length > 0) }];
})));
// The fold button of the callout of `type` clicked (the pointer moved onto the callout first, as a reader's is).
async function clickFold(t, type) {
  const at = await t.page.evaluate((type) => {
    const quote = document.querySelector(`main blockquote[data-md-callout="${type}"]`);
    quote.scrollIntoView({ block: "center" });
    const box = quote.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-fold").getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }, type);
  await t.page.mouse.move(at.x - 40, at.y);
  await t.sleep(150);
  const shown = await t.page.evaluate((type) => getComputedStyle(document.querySelector(`main blockquote[data-md-callout="${type}"] .doc-md-callout-fold`)).opacity, type);
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(300);
  return shown;
}

// A block's handle pressed and the block dragged to rest on the title row of the callout of `type` (folded) for `ms`, then
// Escape (the move cancelled): whether the callout opened while it rested there, and whether it is folded once cancelled.
async function restDragOn(t, text, type, ms = 800) {
  const { page } = t;
  const from = await page.evaluate((text) => {
    const node = [...document.querySelectorAll("main [data-ge-block]")].find((each) => each.textContent.trim() === text && each.getClientRects().length > 0);
    node.scrollIntoView({ block: "center" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + 40, y: rect.top + rect.height / 2 };
  }, text);
  await page.mouse.move(from.x, from.y);
  await t.sleep(250);
  const grip = await page.evaluate(() => {
    const node = [...document.querySelectorAll(".ge-grip")].find((each) => each.getClientRects().length > 0 && getComputedStyle(each.closest(".ge-handle")).visibility !== "hidden");
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  if (!grip) throw new Error("no block handle appeared");
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + 8, grip.y + 8, { steps: 3 });
  const row = await page.evaluate((type) => {
    const rect = document.querySelector(`main blockquote[data-md-callout="${type}"] > .doc-md-callout-title`).getBoundingClientRect();
    return { x: rect.left + 60, y: rect.top + rect.height / 2 };
  }, type);
  await page.mouse.move(row.x, row.y, { steps: 8 });
  await t.sleep(ms);
  const opened = await page.evaluate((type) => !document.querySelector(`main blockquote[data-md-callout="${type}"]`).hasAttribute("data-md-folded"), type);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await t.sleep(300);
  const folded = await page.evaluate((type) => document.querySelector(`main blockquote[data-md-callout="${type}"]`).hasAttribute("data-md-folded"), type);
  return { opened, folded };
}

export async function folderCallout(t, context) {
  const { page } = t;
  const { openBlockMenu, pickInMenu } = context;
  const { file } = await openNote(t, context, NOTE, { vault: true });
  const look = await page.evaluate(() => {
    const tip = document.querySelector('main blockquote[data-md-callout="tip"]');
    return { radius: getComputedStyle(tip).borderTopLeftRadius, border: getComputedStyle(tip).borderLeftWidth, color: getComputedStyle(tip.querySelector(":scope > .doc-md-callout-title")).color, details: document.querySelectorAll("main details").length };
  });
  t.check(look.radius === "4px" && look.border === "0px" && look.details === 0, "Obsidian's callouts: quotes of their types (no disclosure), 4px round, no quote's bar", JSON.stringify(look));
  let folds = await foldsOf(t);
  t.check(folds.tip?.tag === "blockquote" && !folds.tip.button && !folds.tip.folded && folds.tip.shown, "no fold sign: a quote, no fold button, open", JSON.stringify(folds.tip));
  t.check(folds.faq?.tag === "blockquote" && folds.faq.button && folds.faq.folded && !folds.faq.shown && folds.faq.expanded === "false", "`-`: folded as it opens, its button there", JSON.stringify(folds.faq));
  t.check(folds.info?.tag === "blockquote" && folds.info.button && !folds.info.folded && folds.info.shown && folds.info.expanded === "true", "`+`: open as it opens, its button there", JSON.stringify(folds.info));
  const hidden = await page.evaluate(() => { const button = document.querySelector('main blockquote[data-md-callout="faq"] .doc-md-callout-fold'); return [getComputedStyle(button).opacity, getComputedStyle(button).borderTopWidth, button.tabIndex]; });
  t.check(hidden[0] === "0" && hidden[1] === "0px" && hidden[2] === 0, "its button unseen until the pointer or the caret is in the callout, no border, the keyboard's to reach", JSON.stringify(hidden));
  await t.caret("原来的标题", { where: "end" });
  await t.type("改了");
  await t.settle();
  const typed = NOTE.replace("原来的标题", "原来的标题改了");
  t.check((await file()) === typed, "its title typed: written on its mark's line", await file());
  // Folded and opened on the page: the file as it was, byte for byte.
  const before = await file();
  const seen = await clickFold(t, "faq");
  folds = await foldsOf(t);
  t.check(seen === "1" && !folds.faq.folded && folds.faq.shown && folds.faq.expanded === "true", "`-`: its button shown under the pointer, opens it", JSON.stringify([seen, folds.faq]));
  await clickFold(t, "info");
  folds = await foldsOf(t);
  t.check(folds.info.folded && !folds.info.shown && folds.info.expanded === "false", "`+`: its button folds it", JSON.stringify(folds.info));
  // The keyboard: the button focused, Enter folds the `-` one again.
  await page.evaluate(() => document.querySelector('main blockquote[data-md-callout="faq"] .doc-md-callout-fold').focus());
  await page.keyboard.press("Enter");
  await t.sleep(300);
  folds = await foldsOf(t);
  t.check(folds.faq.folded, "its button by the keyboard: Enter folds it", JSON.stringify(folds.faq));
  await t.sleep(1500);
  t.check((await file()) === before, "folding and opening write nothing (`-`, `+` as they were)", await file());
  // A block dragged to rest on the folded one's title row opens it (as a closed disclosure's title does), the move
  // cancelled folds it again: on the page alone (src/editor/page/drag/index.mjs, CLOSED_TITLES).
  const rested = await restDragOn(t, "正文。", "faq");
  t.check(rested.opened && rested.folded, "a block dragged to rest on a folded callout's title opens it, cancelled it folds again", JSON.stringify(rested));
  await t.sleep(1200);
  t.check((await file()) === before, "and nothing written", await file());
  await clickFold(t, "faq");
  // Its type: Obsidian's types.
  await openBlockMenu(t, 'main blockquote[data-md-callout="tip"] > .doc-md-callout-title');
  const types = await pickInMenu(t, "类型", "Warning");
  t.check(types.choices.length === 13 && !types.choices.includes("无类型") && types.choices.includes("Abstract") && types.choices.includes("Quote") && types.current.join() === "Tip", "类型: Obsidian's thirteen, no 无类型 (0.5.2), its own checked", JSON.stringify(types));
  await t.settle();
  t.check((await file()).includes("> [!warning] 原来的标题改了"), "the type: its word alone, the title kept", await file());
  // ob-callout: how each is told. `|wide` is metadata (a note, no title of it), my-thing note's look and the default title
  // "My thing", the `---` under the title a line in the callout's body.
  const told = await page.evaluate(() => {
    const row = (d) => d.querySelector(":scope > .doc-md-callout-title");
    const label = (d) => d.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-label");
    const mask = (d) => getComputedStyle(row(d), "::before").maskImage;
    const wide = document.querySelector('main blockquote[data-md-meta="wide"]');
    const mine = document.querySelector('main blockquote[data-md-callout="my-thing"]');
    const line = [...document.querySelectorAll('main blockquote[data-md-callout="note"]')].find((d) => label(d).textContent === "线上的标题");
    return {
      wide: wide && [wide.getAttribute("data-md-callout"), label(wide).getAttribute("data-md-default"), label(wide).textContent],
      mine: mine && [label(mine).getAttribute("data-md-default"), mask(mine) === mask(wide), mask(mine) !== "none", getComputedStyle(row(mine)).color === getComputedStyle(row(wide)).color],
      line: line && [...line.children].filter((c) => c !== row(line)).map((c) => c.localName).join(),
      headings: document.querySelectorAll("main h2").length,
    };
  });
  // The rule midway between the title's words and the words under it (the check of 2026-12-17: 7px under the title, 23px over the words).
  const gaps = await page.evaluate(() => {
    const line = [...document.querySelectorAll('main blockquote[data-md-callout="note"]')].find((d) => d.querySelector(".doc-md-callout-label").textContent.startsWith("线上的标题"));
    const words = (el, edge) => { const range = document.createRange(); range.selectNodeContents(el); const rects = [...range.getClientRects()]; return edge === "top" ? Math.min(...rects.map((r) => r.top)) : Math.max(...rects.map((r) => r.bottom)); };
    const hr = line.querySelector(":scope > hr").getBoundingClientRect();
    return [hr.top - words(line.querySelector(".doc-md-callout-label"), "bottom"), words(line.querySelector(":scope > p"), "top") - hr.bottom].map((each) => Math.round(each));
  });
  t.check(Math.abs(gaps[0] - gaps[1]) <= 1 && gaps[0] >= 10, "a --- under the title: as far from the title's words as from the words under it", JSON.stringify(gaps));
  t.check(JSON.stringify(told) === JSON.stringify({ wide: ["note", "Note", "宽的"], mine: ["My thing", true, true, true], line: "hr,p", headings: 0 }), "a type's |metadata kept off its title, an unknown type note's pencil and color, \"My thing\", a --- under the title a line in it", JSON.stringify(told));
  await openBlockMenu(t, 'main blockquote[data-md-meta="wide"] > .doc-md-callout-title');
  const wide = await pickInMenu(t, "类型", "Warning");
  t.check(wide.current.join() === "Note", "|wide: its type Note in 类型", JSON.stringify(wide));
  await t.settle();
  t.check((await file()).includes("> [!warning|wide] 宽的\n> 带元数据。\n"), "Warning: the word alone, |wide kept", await file());
  await t.caret("线下的字", { where: "end" });
  await t.type("又");
  await t.settle();
  await t.caret("线上的标题", { where: "end" });
  await t.type("改");
  await t.settle();
  t.check((await file()).includes("> [!note] 线上的标题改\n> ---\n> 线下的字。又\n"), "a --- callout's title and words typed: each on its own line, the --- kept", await file());
  // "/": 提示块, a new callout of the type picked last (Warning; 0.5.2's notes 6.3: a note before any): a quote of its type, no fold
  // button (no sign).
  const rows = await slash(t, "正文", "提示块");
  t.check(rows.includes("提示块"), "\"/\" offers 提示块 (Obsidian's callout) in a vault", JSON.stringify(rows));
  await t.type("新的标注");
  await t.settle();
  t.check((await file()).endsWith("正文。\n\n> [!warning]\n> 新的标注\n"), "a new callout written, of the type picked last", await file());
  const made = await page.evaluate(() => { const quote = [...document.querySelectorAll("main blockquote[data-md-callout]")].at(-1); return [quote.localName, Boolean(quote.querySelector(".doc-md-callout-fold")), quote.textContent.includes("新的标注")]; });
  t.check(JSON.stringify(made) === JSON.stringify(["blockquote", false, true]), "the new one: a quote of its type, no fold button", JSON.stringify(made));
  t.check((await cards(t)) === 0, "no card");
}

// From md-page-top (2026-12-13; the user's words: 我们新建了一个普通的引用块，但是不能选择ob里面的那些类型，我建议手柄选项卡里面都增加这个选项，然后二级
// 菜单里面有一个无类型的选项，就可以变成普通引用块) to 0.5.2 a plain quote's block menu had 类型, 无类型 checked and the page's platform's
// types; 0.5.2's notes 6.2 moved it to 提示块 ("只有提示块提供「类型」"), which 转换为 makes of a quote.
const PLAIN = "# 引用\n\n> 一个普通的引用块。\n> 第二行。\n\n- 一项\n\n  > 列表里的引用\n\n正文。\n";

// 0.5.2's notes 6.2: a quote has no 类型 (提示块 has it). 转换为 makes it a 提示块 (in a vault Obsidian's callout, [!note]) and
// back; in a vault the callout's 类型 is Obsidian's thirteen and no 无类型.
export async function folderQuoteType(t, context) {
  const { page } = t;
  const { openBlockMenu, pickInMenu } = context;
  const noType = (menu) => !menu.some((row) => !row.type && row.text.includes("类型"));
  // In a vault.
  let { file } = await openNote(t, context, PLAIN, { vault: true });
  let menu = await openBlockMenu(t, "main > blockquote p");
  t.check(noType(menu) && menu.some((row) => row.type && row.text === "提示块"), "a plain quote's block menu: no 类型, 转换为 › 提示块 (in a vault)", JSON.stringify(menu));
  await turnTo(t, "提示块");
  const note = PLAIN.replace("> 一个", "> [!note]\n> 一个");
  t.check((await file()) === note, "提示块: Obsidian's callout, its [!note] line alone", await file());
  t.check(await page.evaluate(() => Boolean(document.querySelector('main blockquote[data-md-callout="note"] > .doc-md-callout-title')) && !document.querySelector("main > blockquote:not([data-md-callout])") && !document.querySelector("main details, main .doc-callout")), "a callout on the page: a quote of its type, its title row first");
  await openBlockMenu(t, 'main blockquote[data-md-callout="note"] > .doc-md-callout-title');
  let types = await pickInMenu(t, "类型", "Tip");
  t.check(types.choices.length === 13 && !types.choices.includes("无类型") && types.choices.includes("Bug") && types.current.join() === "Note", "its 类型: Obsidian's thirteen, no 无类型, its own checked", JSON.stringify(types));
  await t.settle();
  const tip = PLAIN.replace("> 一个", "> [!tip]\n> 一个");
  t.check((await file()) === tip, "Tip: its word alone", await file());
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()) === note, "Ctrl+Z: [!note] again", await file());
  await t.combo(["Control", "Shift"], "z");
  await t.settle();
  t.check((await file()) === tip, "redone", await file());
  await openBlockMenu(t, 'main blockquote[data-md-callout="tip"] > .doc-md-callout-title');
  await turnTo(t, "引用块");
  t.check((await file()) === PLAIN && (await page.evaluate(() => Boolean(document.querySelector("main > blockquote:not([data-md-callout])")) && !document.querySelector("main [data-md-callout]"))), "转换为 › 引用块: the line taken out, a plain quote", await file());
  menu = await openBlockMenu(t, "main li blockquote p");
  t.check(noType(menu), "a quote in a list: no 类型", JSON.stringify(menu));
  await turnTo(t, "提示块");
  t.check((await file()) === PLAIN.replace("  > 列表里的", "  > [!tip]\n  > 列表里的"), "a quote in a list made a callout (of Tip, the type picked last: 0.5.2's notes 6.3): its line under the item's indentation", await file());
  t.check((await cards(t)) === 0, "no card");
  // On a GitHub page: Gallery's 提示块, of the type picked last in the vault (Tip, one GitHub has: 0.5.2's notes 6.3).
  ({ file } = await openNote(t, context, PLAIN));
  menu = await openBlockMenu(t, "main > blockquote p");
  t.check(noType(menu) && menu.some((row) => row.type && row.text === "提示块"), "on a GitHub page: no 类型, 转换为 › 提示块", JSON.stringify(menu));
  await turnTo(t, "提示块");
  t.check((await file()) === PLAIN.replace("> 一个", "> [!TIP]\n> 一个"), "提示块: its [!TIP] line alone (the type picked last)", await file());
  t.check(await page.evaluate(() => Boolean(document.querySelector('main > .doc-callout[data-callout="tip"]')) && !document.querySelector("main > blockquote")), "a 提示块 of Tip on the page");
  await openBlockMenu(t, "main > .doc-callout", { dy: 14 });
  types = await pickInMenu(t, "类型", "Warning");
  t.check(JSON.stringify(types.choices) === JSON.stringify(["无类型", "Note", "Tip", "Important", "Warning", "Caution"]) && types.current.join() === "Tip", "its 类型: 无类型 and GitHub's five", JSON.stringify(types));
  await t.settle();
  t.check((await file()) === PLAIN.replace("> 一个", "> [!WARNING]\n> 一个"), "Warning: its [!WARNING] line alone", await file());
  await openBlockMenu(t, "main > .doc-callout", { dy: 14 });
  await turnTo(t, "引用块");
  t.check((await file()) === PLAIN, "转换为 › 引用块: the file as it was", await file());
  await openBlockMenu(t, "main li blockquote p");
  await turnTo(t, "提示块");
  t.check((await file()) === PLAIN.replace("  > 列表里的", "  > [!callout]\n  > 列表里的"), "a quote in a list made a 提示块: [!callout] under the item's indentation", await file());
  await openBlockMenu(t, "main li .doc-callout", { dy: 14 });
  types = await pickInMenu(t, "类型", null);
  t.check(JSON.stringify(types.choices) === JSON.stringify(["无类型"]), "in a list: 无类型 alone (GitHub reads an alert at the top level only)", JSON.stringify(types));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  t.check((await cards(t)) === 0, "no card");
}

const INLINE = "# 写法\n\n按 <kbd>Ctrl</kbd> 保存，脚注[^1]。\n\n<p align=\"center\">\n  <b>居中</b> 的文字\n</p>\n\n[^1]: 脚注的话。\n";

export async function folderInlineHtml(t, context) {
  const { page } = t;
  const { file } = await openNote(t, context, INLINE);
  t.check(await page.evaluate(() => getComputedStyle(document.querySelector('main .doc-md-footnote[data-md-footnote="1"]'), "::before").content) === '"1."', "a footnote's definition: its number before its words, drawn (folder-footnotes.mjs has the rest)");
  await t.caret("脚注的话", { after: "脚注的" });
  await t.type("很长的");
  await t.settle();
  t.check((await file()) === INLINE.replace("脚注的话", "脚注的很长的话"), "its words typed, its label as written", await file());
  // An HTML block's words.
  await t.caret("的文字", { after: "的文字" });
  await t.type("可以改");
  await t.settle();
  t.check((await file()) === INLINE.replace("脚注的话", "脚注的很长的话").replace("的文字\n", "的文字可以改\n"), "an HTML block's words: those characters alone", await file());
  // A <kbd>'s words (inline code on the page).
  await t.caret("Ctrl", { after: "Ctrl" });
  await t.type("+S");
  await t.settle();
  t.check((await file()).includes("按 <kbd>Ctrl+S</kbd> 保存"), "a key's words: between its own tags", await file());
  t.check((await cards(t)) === 0, "no card");
}

// md-fix-html (2026-12-12; the user's word of that day: 嵌套极深的 HTML 块显示成灰色的提示块，原文不动; docs/folders.md "The
// safe preview", "Read-only blocks"): an HTML block of 600 <div>s nested, past the sanitizer's bounds, is a grey line on the
// page saying so (div.doc-md-limit, the kit's words in the UI's language), nothing of its HTML and none of its words in the
// page; nothing typed goes into it (a click on it and keys pressed write none of its bytes); the paragraphs around it typed and
// saved, the file's block byte for byte. GALLERY_TEST_SHOTS: the page in either theme (deep-html-light.png, -dark.png).
const DEEP_SHOTS = process.env.GALLERY_TEST_SHOTS || "";
const DEEP = "<div>".repeat(600) + "深处的字" + "</div>".repeat(600);
const DEEP_NOTE = `# 深的 HTML\n\n前一段，原来的字。\n\n${DEEP}\n\n后一段，原来的字。\n`;

export async function folderDeepHtml(t, context) {
  const { page } = t;
  const { file } = await openNote(t, context, DEEP_NOTE);
  const shown = await page.evaluate(() => {
    const line = document.querySelector("main .doc-md-raw > .doc-md-limit");
    if (!line) return null;
    const style = getComputedStyle(line);
    return {
      words: getComputedStyle(line, "::before").content,
      inside: line.childNodes.length,
      editable: line.getAttribute("contenteditable"),
      ground: style.backgroundColor,
      color: style.color,
      select: style.userSelect,
      height: line.getBoundingClientRect().height,
      divs: document.querySelectorAll("main div").length,
      deepWords: document.querySelector("main").textContent.includes("深处的字"),
      hint: Boolean(line.closest(".doc-md-raw")?.hasAttribute("data-ge-unit")),
    };
  });
  t.check(Boolean(shown), "the block a grey line in its place");
  if (!shown) return;
  t.check(shown.words.includes("嵌套太深") && shown.inside === 0 && shown.editable === "false" && shown.select === "none", "its words the kit's stylesheet's, nothing in it to select or type in", JSON.stringify(shown));
  t.check(shown.ground !== "rgba(0, 0, 0, 0)" && shown.ground !== shown.color && shown.height > 30 && shown.height < 80, "grey, one line or two", JSON.stringify(shown));
  t.check(!shown.deepWords && shown.divs < 40 && shown.hint, "nothing of its HTML on the page, none of its words; a unit of the editor's", JSON.stringify(shown));

  // A click on it and keys pressed: none of its bytes changed, nothing written into it.
  const box = await page.evaluate(() => {
    const rect = document.querySelector("main .doc-md-limit").getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(box.x, box.y);
  await t.sleep(200);
  await page.keyboard.type("zz");
  await t.sleep(300);
  await t.settle();
  t.check(await page.evaluate(() => document.querySelector("main .doc-md-limit")?.textContent === ""), "nothing typed into the line");
  t.check((await file()).includes(`\n\n${DEEP}\n\n`), "its source byte for byte", (await file()).length);

  // The paragraphs around it typed and saved: their words alone, the block as it was.
  const before = await file();
  await t.caret("后一段", { after: "原来的" });
  await t.type("新");
  await t.settle();
  await t.caret("前一段", { after: "原来的" });
  await t.type("旧");
  await t.settle();
  const after = await file();
  t.check(after === before.replace("后一段，原来的字", "后一段，原来的新字").replace("前一段，原来的字", "前一段，原来的旧字"), "the words beside it typed: theirs alone", after);
  t.check(after.includes(`\n\n${DEEP}\n\n`), "the block byte for byte after both saves");
  t.check((await cards(t)) === 0, "no card");

  if (DEEP_SHOTS) {
    await fs.mkdir(DEEP_SHOTS, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(300);
      await page.screenshot({ path: path.join(DEEP_SHOTS, `deep-html-${scheme}.png`) });
    }
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }
}

// md-closing's second step (2026-12-12; the same word of the user's, held to Markdown's own nesting: docs/folders.md "Nested too
// deep"): a block of 400 quotes and a list item in each, emphasis 300 deep at its bottom, past the parse's bound, is the same
// grey line (its own words: data-md-kind="deep"), nothing of it on the page; a click on it and keys pressed write none of its
// bytes; the paragraphs around it typed and saved, the block byte for byte. GALLERY_TEST_SHOTS: deep-md-light.png, -dark.png.
const DEEP_MD = `${"> - ".repeat(400)}${"*a ".repeat(300)}深处的字${" b*".repeat(300)}`;
const DEEP_MD_NOTE = `# 深的 Markdown\n\n前一段，原来的字。\n\n${DEEP_MD}\n\n后一段，原来的字。\n`;

export async function folderDeepMarkdown(t, context) {
  const { page } = t;
  const { file } = await openNote(t, context, DEEP_MD_NOTE);
  const shown = await page.evaluate(() => {
    const line = document.querySelector('main .doc-md-raw[data-md-kind="deep"] > .doc-md-limit');
    if (!line) return null;
    const style = getComputedStyle(line);
    return {
      words: getComputedStyle(line, "::before").content,
      inside: line.childNodes.length,
      editable: line.getAttribute("contenteditable"),
      ground: style.backgroundColor,
      color: style.color,
      select: style.userSelect,
      height: line.getBoundingClientRect().height,
      quotes: document.querySelectorAll("main blockquote").length,
      deepWords: document.querySelector("main").textContent.includes("深处的字"),
      unit: Boolean(line.closest(".doc-md-raw")?.hasAttribute("data-ge-unit")),
    };
  });
  t.check(Boolean(shown), "the block a grey line in its place");
  if (!shown) return;
  t.check(shown.words.includes("嵌套太深") && shown.inside === 0 && shown.editable === "false" && shown.select === "none", "the kit's words for it, nothing in it to select or type in", JSON.stringify(shown));
  t.check(shown.ground !== "rgba(0, 0, 0, 0)" && shown.ground !== shown.color && shown.height > 30 && shown.height < 80, "grey, one line or two", JSON.stringify(shown));
  t.check(!shown.deepWords && shown.quotes === 0 && shown.unit, "nothing of it on the page; a unit of the editor's", JSON.stringify(shown));

  const box = await page.evaluate(() => {
    const rect = document.querySelector("main .doc-md-limit").getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(box.x, box.y);
  await t.sleep(200);
  await page.keyboard.type("zz");
  await t.sleep(300);
  await t.settle();
  t.check(await page.evaluate(() => document.querySelector("main .doc-md-limit")?.textContent === ""), "nothing typed into the line");
  t.check((await file()) === DEEP_MD_NOTE, "the file as it was", (await file()).length);

  await t.caret("后一段", { after: "原来的" });
  await t.type("新");
  await t.settle();
  await t.caret("前一段", { after: "原来的" });
  await t.type("旧");
  await t.settle();
  const after = await file();
  t.check(after === DEEP_MD_NOTE.replace("后一段，原来的字", "后一段，原来的新字").replace("前一段，原来的字", "前一段，原来的旧字"), "the words beside it typed: theirs alone, the block byte for byte", after.length);
  t.check((await cards(t)) === 0, "no card");

  if (DEEP_SHOTS) {
    await fs.mkdir(DEEP_SHOTS, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(300);
      await page.screenshot({ path: path.join(DEEP_SHOTS, `deep-md-${scheme}.png`) });
    }
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }
}

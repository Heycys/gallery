import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// 提示块's types (0.5.2's notes 6.2; docs/editor.md "Callouts", docs/folders.md "Blocks across formats"; the user's: "引用块
// 只用于引用原文。菜单移除「类型」…只有提示块提供「类型」…无类型的提示块保留 Gallery 原有的矩形填充样式。切回「无类型」后仍是提示块，仍可再次
// 选类型"), in the real browser:
// galleryCalloutTypes: a Gallery document of a plain folder holding a plain quote, a 提示块 of no type and one of Warning
//   holding a paragraph and a list: the quote's block menu has no 类型; the Warning one's 类型 (无类型 and GitHub's five, its
//   own ticked) switched to 无类型 (Gallery's fill again, a 提示块 still) and to Tip, its paragraph and list the same bytes
//   each time, Ctrl+Z a step back; a quote 转换为 › 提示块 and back by Ctrl+Z, one in a list 无类型 alone; then the document
//   转换为 › Markdown with no question (nothing lost), the three written `> `, `> [!callout]` and `> [!TIP]`, the .md's page
//   drawing a quote and two 提示块 (one of Tip), and 转换为 › Gallery 文档 back the same three.
// folderCalloutTypes: the same on a Markdown file of a plain folder, the file's bytes at each step: `> [!WARNING]` 无类型
//   written `> [!callout]`, then Tip `> [!TIP]`, its paragraph and list lines as they were, undone and redone; a one-line
//   `> [!callout] 一行` (its words on its mark's line) given a type, its words then on a line of their own; a quote's menu
//   with no 类型; no card.
// folderCalloutLooks: a Markdown file's 提示块 drawn as a Gallery document's (no type: its fill, its line, its padding) and as
//   github.com draws an alert (a type: its title and line of its color, no fill), the same in dark; the same file in an
//   Obsidian vault Obsidian's callouts (`[!callout]` one of type callout), each one's title the size of its words (a footnote's
//   in a footnote's definition, light and dark); 转换为's 提示块 one icon in the three (a Gallery document, a Markdown file, a
//   vault); GALLERY_CALLOUT_SHOTS=<folder> takes pictures.

const SHOTS = process.env.GALLERY_CALLOUT_SHOTS ?? "";
async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), fullPage: true });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const doc = (title, body) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="gallery:format" content="1">
<title>${title}</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
${body}</main>
</body>
</html>
`;

// A fresh folder of `files` registered (`vault`: an Obsidian vault): its documents' ids, their pages' addresses, its files.
async function makeFolder(t, { openHome, workbenchPost }, name, files, { vault = false } = {}) {
  const root = path.join(await fs.mkdtemp(path.join(t.root, "callout-types-")), name);
  await fs.mkdir(root, { recursive: true });
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  for (const [relative, text] of Object.entries(files)) await fs.writeFile(path.join(root, relative), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${name} registered`);
  const docOf = (relative) => t.page.evaluate(async ({ id, relative }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === relative)?.id ?? null, { id: folder.id, relative });
  const open = async (relative) => {
    await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${await docOf(relative)}.html`, { waitUntil: "load" });
    await t.ready();
  };
  const exists = (relative) => fs.access(path.join(root, relative)).then(() => true, () => false);
  return { root, folder, docOf, open, exists, file: (relative) => fs.readFile(path.join(root, relative), "utf8") };
}

const cards = (t) => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
const noType = (menu) => !menu.some((row) => !row.type && row.text.includes("类型"));
// A type in the open block menu's grid (转换为) clicked.
const turnTo = async (t, label) => {
  await t.page.evaluate((label) => document.querySelector(`.ge-pop .ge-type[aria-label="${label}"]`).click(), label);
  await t.settle();
};
// The page's quotes and 提示块 at main's level, in order: "quote", "callout" of no type, "callout:tip" of one.
const kinds = (t) => t.page.evaluate(() => [...document.querySelectorAll("main > blockquote, main > .doc-callout")].map((node) => (node.localName === "blockquote" ? `quote${node.hasAttribute("data-md-callout") ? `:${node.getAttribute("data-md-callout")}` : ""}` : `callout${node.hasAttribute("data-callout") ? `:${node.getAttribute("data-callout")}` : ""}`)));
// Each 提示块 at main's level: its type, its title (::before), its fill and its line.
const looks = (t) => t.page.evaluate(() => [...document.querySelectorAll("main > .doc-callout")].map((node) => {
  const style = getComputedStyle(node);
  return { type: node.getAttribute("data-callout"), title: getComputedStyle(node, "::before").content, fill: style.backgroundColor, line: style.borderLeftColor, lineWidth: style.borderLeftWidth, padding: style.padding };
}));

// The workbench's row of a folder's document, its menu (the right click), its 转换为 › `target`.
const docRow = (folder, relative) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${relative}"]`;
const pickIn = (t, label) => t.page.evaluate((label) => {
  const item = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label);
async function convert(t, { openHome }, { folder }, relative, target) {
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, relative), { timeout: 10000 });
  const at = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, docRow(folder, relative));
  await t.page.mouse.click(at.x, at.y, { button: "right" });
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await t.sleep(150);
  await pickIn(t, "转换为其他格式");
  await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 }).catch(() => {});
  await t.sleep(200);
  return pickIn(t, target);
}

// ---------- a Gallery document ----------

const GALLERY = doc("提示块", `  <p>开头一段。</p>
  <blockquote><p>普通的引用。</p></blockquote>
  <div class="doc-callout"><p>无类型的提示。</p></div>
  <div class="doc-callout" data-callout="warning"><p>警告的话。</p><ul><li>一项</li><li>两项</li></ul></div>
  <ul><li>一项<blockquote><p>列表里的引用。</p></blockquote></li></ul>
  <p>结尾一段。</p>
`);
// The Warning one's start tag and what it holds, as the file has them.
const warningOf = (text) => {
  const found = /(<div class="doc-callout[^"]*"[^>]*>)\s*(<p[^>]*>警告的话。<\/p>\s*<ul[^>]*>[\s\S]*?<\/ul>)/.exec(text);
  return found ? { tag: found[1], held: found[2] } : null;
};

export async function galleryCalloutTypes(t, context) {
  const { page } = t;
  const { openBlockMenu, pickInMenu, waitFor } = context;
  const folder = await makeFolder(t, context, "提示块", { "提示块.html": GALLERY, "其他.md": "# 其他\n" });
  const file = () => folder.file("提示块.html");
  await folder.open("提示块.html");
  t.check(JSON.stringify(await kinds(t)) === JSON.stringify(["quote", "callout", "callout:warning"]), "a quote, a 提示块 of no type, one of Warning", JSON.stringify(await kinds(t)));
  const [none, warning] = await looks(t);
  t.check(none.title === "none" && none.fill !== "rgba(0, 0, 0, 0)" && warning.title === '"Warning"' && warning.fill === "rgba(0, 0, 0, 0)", "no type: Gallery's fill, no title; Warning: GitHub's title, no fill", JSON.stringify([none, warning]));
  await shot(t, "gallery-before");
  // The quote: no 类型.
  const quoteMenu = await openBlockMenu(t, "main > blockquote p");
  t.check(noType(quoteMenu) && quoteMenu.some((row) => row.type && row.text === "提示块"), "the quote's block menu: no 类型, 转换为 › 提示块", JSON.stringify(quoteMenu));
  await page.keyboard.press("Escape");
  // The Warning one: 无类型, then Tip, what it holds the same bytes.
  const first = warningOf(await file());
  await openBlockMenu(t, "main > .doc-callout:has(> ul)", { dy: 14 });
  let types = await pickInMenu(t, "类型", "无类型");
  t.check(JSON.stringify(types.choices) === JSON.stringify(["无类型", "Note", "Tip", "Important", "Warning", "Caution"]) && types.current.join() === "Warning", "类型: 无类型 and GitHub's five, its own ticked", JSON.stringify(types));
  await t.settle();
  let now = warningOf(await file());
  t.check(now && !now.tag.includes("data-callout") && now.held === first?.held, "无类型: its type taken off, a 提示块 still, its paragraph and list the same bytes", await file());
  t.check(JSON.stringify(await kinds(t)) === JSON.stringify(["quote", "callout", "callout"]) && (await looks(t))[1].fill === none.fill, "on the page a 提示块 of Gallery's fill", JSON.stringify(await looks(t)));
  await openBlockMenu(t, "main > .doc-callout:has(> ul)", { dy: 14 });
  types = await pickInMenu(t, "类型", "Tip");
  t.check(types.current.join() === "无类型", "无类型 ticked", JSON.stringify(types));
  await t.settle();
  now = warningOf(await file());
  t.check(now?.tag.includes('data-callout="tip"') && now.held === first?.held, "Tip: its attribute, what it holds the same bytes", await file());
  t.check((await looks(t))[1].title === '"Tip"', "drawn a tip");
  await shot(t, "gallery-tip");
  await t.combo("Control", "z");
  await t.settle();
  t.check(!warningOf(await file())?.tag.includes("data-callout"), "Ctrl+Z: no type again", await file());
  await t.combo(["Control", "Shift"], "z");
  await t.settle();
  t.check(warningOf(await file())?.tag.includes('data-callout="tip"'), "redone", await file());
  // A quote turned 提示块 (its 转换为), and back by Ctrl+Z: of the type picked last (Tip; 0.5.2's notes 6.3, new-block-prefs.mjs).
  await openBlockMenu(t, "main > blockquote p");
  await turnTo(t, "提示块");
  t.check(/<div class="doc-callout" data-callout="tip"[^>]*>\s*<p[^>]*>普通的引用。<\/p>\s*<\/div>/.test(await file()), "the quote 转换为 › 提示块: a 提示块 of the type picked last (Tip)", await file());
  await t.combo("Control", "z");
  await t.settle();
  t.check(/<blockquote[^>]*>\s*<p[^>]*>普通的引用。<\/p>\s*<\/blockquote>/.test(await file()), "Ctrl+Z: a quote again", await file());
  // In a list: 无类型 alone (GitHub reads an alert at the top level only); taken back.
  const listMenu = await openBlockMenu(t, "main li blockquote p");
  if (listMenu.some((row) => row.type && row.text === "提示块")) {
    await turnTo(t, "提示块");
    await openBlockMenu(t, "main li .doc-callout", { dy: 14 });
    types = await pickInMenu(t, "类型", null);
    t.check(JSON.stringify(types.choices) === JSON.stringify(["无类型"]), "a 提示块 in a list: 无类型 alone", JSON.stringify(types));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await t.caret("结尾一段");
    await t.combo("Control", "z");
    await t.settle();
  } else t.check(false, "a quote in a list: 转换为 › 提示块", JSON.stringify(listMenu));
  t.check(/<li[^>]*>一项\s*<blockquote/.test(await file()), "the list's quote a quote again", await file());
  t.check((await cards(t)) === 0, "no card");

  // 转换为 › Markdown: nothing lost, no question; the three as written, the page drawing them.
  await convert(t, context, folder, "提示块.html", "Markdown");
  t.check(await waitFor(t, () => folder.exists("提示块.md"), 15000), "提示块.md written");
  t.check(!(await page.$(".dialog")), "no question asked (nothing lost)");
  const md = await folder.file("提示块.md");
  t.check(md.includes("> 普通的引用。\n\n> [!callout]\n> 无类型的提示。\n\n> [!TIP]\n> 警告的话。\n>\n> - 一项\n> - 两项\n"), "written: a quote, `> [!callout]`, `> [!TIP]` holding its list", md);
  await folder.open("提示块.md");
  t.check(JSON.stringify(await kinds(t)) === JSON.stringify(["quote", "callout", "callout:tip"]), "the .md's page: a quote, a 提示块 of no type, one of Tip", JSON.stringify(await kinds(t)));
  // And back: 转换为 › Gallery 文档.
  await convert(t, context, folder, "提示块.md", "Gallery 文档");
  t.check(await waitFor(t, () => folder.exists("提示块.html"), 15000), "提示块.html written again");
  const html = await file();
  t.check(/<blockquote>\s*<p>普通的引用。<\/p>\s*<\/blockquote>/.test(html) && /<div class="doc-callout">\s*<p>无类型的提示。<\/p>/.test(html) && /<div class="doc-callout" data-callout="tip">\s*<p>警告的话。<\/p>/.test(html), "converted back: the quote, the 提示块 of no type and the Tip one", html);
}

// ---------- a Markdown file ----------

const SPEC = "# 提示块\n\n> 普通的引用。\n\n> [!callout]\n> 无类型的提示。\n\n> [!WARNING]\n> 警告的话。\n>\n> - 一项\n> - 两项\n\n> [!callout] 一行写完的提示。\n\n正文。\n";

export async function folderCalloutTypes(t, context) {
  const { page } = t;
  const { openBlockMenu, pickInMenu } = context;
  const folder = await makeFolder(t, context, "提示块", { "note.md": SPEC });
  const file = () => folder.file("note.md");
  await folder.open("note.md");
  t.check(JSON.stringify(await kinds(t)) === JSON.stringify(["quote", "callout", "callout:warning", "callout"]), "a quote, a 提示块 of no type, one of Warning, one written on one line", JSON.stringify(await kinds(t)));
  const quoteMenu = await openBlockMenu(t, "main > blockquote p");
  t.check(noType(quoteMenu), "the quote's block menu: no 类型", JSON.stringify(quoteMenu));
  await page.keyboard.press("Escape");
  // Warning: 无类型, then Tip.
  await openBlockMenu(t, "main > .doc-callout[data-callout]", { dy: 14 });
  let types = await pickInMenu(t, "类型", "无类型");
  t.check(JSON.stringify(types.choices) === JSON.stringify(["无类型", "Note", "Tip", "Important", "Warning", "Caution"]) && types.current.join() === "Warning", "类型: 无类型 and GitHub's five, its own ticked", JSON.stringify(types));
  await t.settle();
  const untyped = SPEC.replace("> [!WARNING]", "> [!callout]");
  t.check((await file()) === untyped, "无类型: its line `> [!callout]`, its paragraph and list as they were", await file());
  await openBlockMenu(t, "main > .doc-callout:has(> ul)", { dy: 14 });
  await pickInMenu(t, "类型", "Tip");
  await t.settle();
  const tip = SPEC.replace("> [!WARNING]", "> [!TIP]");
  t.check((await file()) === tip, "Tip: its line `> [!TIP]`, the rest as it was", await file());
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()) === untyped, "Ctrl+Z: `[!callout]` again", await file());
  await t.combo(["Control", "Shift"], "z");
  await t.settle();
  t.check((await file()) === tip, "redone", await file());
  // The one written on one line given a type: its words on a line of their own under the mark.
  await openBlockMenu(t, "main > .doc-callout:last-of-type", { dy: 14 });
  await pickInMenu(t, "类型", "Note");
  await t.settle();
  t.check((await file()) === tip.replace("> [!callout] 一行写完的提示。", "> [!NOTE]\n> 一行写完的提示。"), "one written on one line given a type: [!NOTE], its words under it", await file());
  t.check((await cards(t)) === 0, "no card");
}

// ---------- the look ----------

const LOOKS = ["# 提示块的样子", "", "第一段文字。", "", "> [!callout]", "> 无类型的提示块。", ">", "> - 一项", "> - 两项", "",
  ...["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"].flatMap((type) => [`> [!${type}]`, `> ${type.toLowerCase()} 的话。`, ""]),
  "> 普通的引用。", ""].join("\n");
const COLORS = { note: ["rgb(9, 105, 218)", "rgb(31, 111, 235)"], tip: ["rgb(26, 127, 55)", "rgb(35, 134, 54)"], important: ["rgb(130, 80, 223)", "rgb(137, 87, 229)"], warning: ["rgb(154, 103, 0)", "rgb(158, 106, 3)"], caution: ["rgb(207, 34, 46)", "rgb(218, 54, 51)"] };

export async function folderCalloutLooks(t, context) {
  const { page } = t;
  const docs = await makeFolder(t, context, "文档", { "周报.html": doc("周报", '  <div class="doc-callout"><p>无类型的提示块。</p><ul><li>一项</li><li>两项</li></ul></div>\n  <div class="doc-callout" data-callout="note"><p>note 的话。</p></div>\n') });
  const plain = await makeFolder(t, context, "提示块", { "提示块.md": LOOKS });
  const vault = await makeFolder(t, context, "库", { "提示块.md": LOOKS, "脚注.md": FOOT }, { vault: true });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await docs.open("周报.html");
  const [own, ownNote] = await looks(t);
  t.check(Boolean(own && ownNote), "a Gallery document's 提示块 measured", JSON.stringify([own, ownNote]));
  for (const scheme of ["light", "dark"]) {
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await plain.open("提示块.md");
    await t.sleep(200);
    const shown = await looks(t);
    t.check(shown.length === 6, `${scheme}: six 提示块`, JSON.stringify(shown));
    if (scheme === "light" && own) t.check(shown[0].fill === own.fill && shown[0].line === own.line && shown[0].padding === own.padding && shown[0].title === "none", "no type: a Gallery document's 提示块 (its fill, its line, its padding), no title", JSON.stringify({ mine: shown[0], own }));
    if (scheme === "light" && ownNote) t.check(shown[1].fill === ownNote.fill && shown[1].line === ownNote.line && shown[1].padding === ownNote.padding && shown[1].title === ownNote.title, "Note: a Gallery document's Note", JSON.stringify({ mine: shown[1], ownNote }));
    const typed = shown.slice(1);
    t.check(typed.every((each, at) => {
      const type = ["note", "tip", "important", "warning", "caution"][at];
      return each.type === type && each.title === `"${type[0].toUpperCase()}${type.slice(1)}"` && each.fill === "rgba(0, 0, 0, 0)" && each.line === COLORS[type][scheme === "light" ? 0 : 1];
    }), `${scheme}: each type GitHub's title and line of its color, no fill`, JSON.stringify(typed));
    t.check(shown[0].fill !== "rgba(0, 0, 0, 0)", `${scheme}: no type, a fill`, JSON.stringify(shown[0]));
    if (scheme === "light") await shot(t, "plain-folder");
  }
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await vault.open("提示块.md");
  t.check(JSON.stringify(await kinds(t)) === JSON.stringify(["quote:callout", "quote:note", "quote:tip", "quote:important", "quote:warning", "quote:caution", "quote"]), "in a vault Obsidian's callouts ([!callout] one of type callout), no 提示块 of Gallery's", JSON.stringify(await kinds(t)));
  await shot(t, "vault");
  // An Obsidian callout's title the size of the words under it (the user's 2026-12-21: "标题字体大小似乎比正文的大？应该要一样的"):
  // the page's 16px at the top level, a footnote's 14px in a footnote's definition (it kept the page's 16px there before).
  for (const scheme of ["light", "dark"]) {
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await vault.open("脚注.md");
    const sizes = await titleSizes(t);
    t.check(sizes.length === 2 && sizes.every(({ title, words }) => title === words) && sizes[1].title !== sizes[0].title, `${scheme}: each callout's title the size of its words, in a footnote's definition too`, JSON.stringify(sizes));
  }
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  // 提示块's icon one drawing in the three (the user's 2026-12-21: "ob的，md的，gallery的提示块图标，统一换成之前的一个竖线+一个圆形里面是
  // 感叹号的，那个图标"): 转换为's 提示块 in a Gallery document, a Markdown file and a vault, and the "/" menu's.
  const icons = [];
  for (const [folder, relative, block] of [[docs, "周报.html", "main > .doc-callout"], [plain, "提示块.md", "main > p"], [vault, "提示块.md", "main > p"]]) {
    await folder.open(relative);
    await context.openBlockMenu(t, block, { dy: 14 });
    icons.push(await page.evaluate(() => document.querySelector('.ge-pop .ge-type[aria-label="提示块"] svg')?.innerHTML ?? null));
    await page.keyboard.press("Escape");
  }
  t.check(icons.every((icon) => icon && icon === icons[0]) && /<circle/.test(icons[0]) && !/<rect/.test(icons[0]), "转换为's 提示块: one icon in the three (a line, a ring with a mark), no box", JSON.stringify(icons));
}

const FOOT = ["# 脚注", "", "正文一段[^1]。", "", "> [!tip] 正文里的标注", "> 正文里的内容。", "", "[^1]: 脚注的话。", "", "    > [!note] 脚注里的标注", "    > 脚注里的内容。", ""].join("\n");
// Each Obsidian callout's title row and its first block of words: their font sizes.
const titleSizes = (t) => t.page.evaluate(() => [...document.querySelectorAll("blockquote[data-md-callout]")].map((quote) => ({
  title: getComputedStyle(quote.querySelector(":scope > .doc-md-callout-title")).fontSize,
  words: getComputedStyle(quote.querySelector(":scope > p")).fontSize,
})));

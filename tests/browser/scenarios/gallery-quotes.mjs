import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A Gallery document takes what a Markdown page has (md-quote-types, 2026-12-14; docs/editor.md "Quotes", "Profiles"), in
// the real browser:
// galleryQuoteType: a quote's block menu has 类型 on a Gallery document too, the folder's platform's types: in a folder that is
//   no Obsidian vault 无类型 and GitHub's five, on a quote GitHub reads (the page itself, a section) and not on one in a list;
//   one picked written as the quote's data-md-alert, another its attribute alone, Ctrl+Z taking it back; the "/" menu with no
//   second 提示块; a GitHub alert copied on a Markdown page pasted with its type; in a vault Obsidian's thirteen at any depth
//   (a quote in a list too), a callout titled, its type switched, a folded one opened on the page (the file as it was), and
//   all of it there when the page is loaded again; an Obsidian callout pasted into the first folder's document keeps its
//   type and lists Obsidian's (its own platform's).
// galleryOldCallout (ob-callout-shell's check): a vault's Gallery document of before 2026-12-17, its callouts in a disclosure's
//   shell (src/shared/old-callouts.mjs), drawn as callouts (a new one's look; `-` folded, its button; no sign no button), their
//   类型 Obsidian's, Bug written as a callout now, the others as written, a title typed, the same after a reload.
// galleryTaskItems: tasks among plain items (li[data-md-task], a Markdown file's made a Gallery document) drawn with a to-do's
//   box, ticked by a click (undone), typed in, split by Enter (a task again), dragged: their marks kept in the file.
// galleryWikilink: a vault's Gallery document's wikilink atoms (data-md-href): a click opens the note it names, at its heading
//   (an embed's too, with words elsewhere selected); a Shift-click goes nowhere.
// GALLERY_TEST_SHOTS=<folder> takes the pictures of the change (light and dark).

const SHOTS = process.env.GALLERY_TEST_SHOTS ?? "";
async function shot(t, name, selector = null) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    // `selector`: the block shown (or [first, last], the blocks from one to the other), with room around it; none, the window.
    const clip = selector ? await t.page.evaluate((selectors) => {
      const [first, last] = [document.querySelector(selectors[0]), document.querySelector(selectors.at(-1))];
      first?.scrollIntoView({ block: "center" });
      const [top, bottom] = [first?.getBoundingClientRect(), last?.getBoundingClientRect()];
      return top && bottom ? { x: Math.max(0, top.left - 90), y: Math.max(0, top.top - 30), width: Math.min(innerWidth, top.width + 180), height: bottom.bottom - top.top + 60 } : null;
    }, [selector].flat()) : null;
    await fs.mkdir(SHOTS, { recursive: true });
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), ...(clip ? { clip } : {}) });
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

// Register a fresh folder of `files`. The browser run shares t.root across scenarios, including other vaults and plain folders.
async function makeFolder(t, { openHome, workbenchPost }, name, files, { vault = false } = {}) {
  const root = path.join(await fs.mkdtemp(path.join(t.root, "gallery-quotes-")), name);
  await fs.mkdir(root, { recursive: true });
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  for (const [relative, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await fs.writeFile(path.join(root, relative), text);
  }
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${name} registered`);
  const docOf = (relative) => t.page.evaluate(async ({ id, relative }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === relative)?.id ?? null, { id: folder.id, relative });
  const address = (id) => `${new URL(t.home()).origin}/~${folder.id}/generated/${id}.html`;
  return { root, folder, docOf, address, file: (relative) => fs.readFile(path.join(root, relative), "utf8") };
}

const cards = (t) => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);

// The blocks the page selects with Ctrl+A pressed until one matching `selector` is among them, copied as the page copies:
// the clipboard's types.
async function copyBlock(t, words, selector) {
  await t.caret(words);
  for (let press = 0; press < 4 && !(await t.page.evaluate((selector) => window.__gallerySelected().some((node) => node.matches(selector)), selector)); press++) await t.combo("Control", "a");
  return t.page.evaluate(() => {
    const transfer = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
    return Object.fromEntries([...transfer.types].map((type) => [type, transfer.getData(type)]));
  });
}
const paste = (t, types) => t.page.evaluate((types) => {
  const transfer = new DataTransfer();
  for (const [type, value] of Object.entries(types)) transfer.setData(type, value);
  document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
}, types);

// The caret in the empty title of the callout `selector` (its label holds no words to find it by).
const caretInTitle = (t, selector) => t.page.evaluate((selector) => {
  const label = document.querySelector(`${selector} .doc-md-callout-label`);
  label.scrollIntoView({ block: "center" });
  label.focus();
  const range = document.createRange();
  range.selectNodeContents(label);
  range.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}, selector);

// What the "/" menu lists, typed at the end of a new paragraph after `words`; closed again, the "/" and the paragraph taken out.
async function slashRows(t, words) {
  await t.caret(words);
  await t.press("Enter");
  await t.type("/");
  await t.page.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
  const rows = await t.page.evaluate(() => [...document.querySelectorAll(".ge-pop-row .ge-pop-label")].filter((node) => node.getClientRects().length > 0).map((node) => node.textContent));
  await t.press("Escape");
  await t.press("Backspace", 2);
  return rows;
}

const GITHUB = doc("引用的类型", `  <p>开头一段。</p>
  <blockquote><p>一个普通的引用块。</p></blockquote>
  <section class="doc-section"><h2>一节</h2><blockquote><p>分区里的引用。</p></blockquote></section>
  <ul><li>一项<blockquote><p>列表里的引用。</p></blockquote></li></ul>
  <h4>四级标题</h4>
  <h5>五级标题</h5>
  <p>五级标题下的一段。</p>
  <h6>六级标题</h6>
  <p>结尾一段。</p>
`);
const VAULT_DOC = doc("库里的文档", `  <p>开头一段。</p>
  <blockquote><p>一个普通的引用块。</p></blockquote>
  <blockquote data-md-callout="faq" data-md-fold="-" data-md-folded><div class="doc-md-callout-title"><span class="doc-md-callout-label">折起来的</span></div><p>藏着的话。</p></blockquote>
  <ul><li>一项<blockquote><p>列表里的引用。</p></blockquote></li></ul>
  <p>结尾一段。</p>
`);

export async function galleryQuoteType(t, context) {
  const { page } = t;
  const { openBlockMenu, pickInMenu } = context;
  // ---- a folder that is no vault: GitHub's five ----
  await t.write(GITHUB);
  await t.open();
  t.check(await page.evaluate(() => Boolean(document.querySelector("main[data-doc-file]"))), "a folder's Gallery document");
  // h5 and h6: the kit's look (a note's size, bold; the sixth muted), no browser's own.
  const heads = await page.evaluate(() => Object.fromEntries(["h4", "h5", "h6", "p"].map((tag) => { const style = getComputedStyle(document.querySelector(`main > ${tag}`)); return [tag, { size: style.fontSize, weight: style.fontWeight, color: style.color }]; })));
  t.check(heads.h5.size === "14px" && heads.h6.size === "14px" && heads.h5.weight === "700" && heads.h6.weight === "700" && heads.h6.color !== heads.h5.color && heads.h5.color === heads.h4.color, "h5 and h6 drawn as the kit's headings, the sixth muted", JSON.stringify(heads));
  await shot(t, "headings", ["main > h4", "main > h6 + p"]);
  await shot(t, "quote-before", "main > blockquote");
  const menu = await openBlockMenu(t, "main > blockquote p");
  await shot(t, "quote-menu");
  t.check(menu.some((row) => !row.type && row.text.includes("类型")), "the quote's block menu has 类型", JSON.stringify(menu));
  if (SHOTS) {
    await pickInMenu(t, "类型", null);
    await shot(t, "quote-type-menu");
  }
  let types = await pickInMenu(t, "类型", "Warning");
  t.check(JSON.stringify(types.choices) === JSON.stringify(["无类型", "Note", "Tip", "Important", "Warning", "Caution"]) && types.current.join() === "无类型", "类型 on a Gallery document's quote: 无类型 checked, GitHub's five", JSON.stringify(types));
  await t.settle();
  t.check(/<blockquote data-md-alert="warning"[^>]*>\s*<p[^>]*>一个普通的引用块。<\/p>\s*<\/blockquote>/.test(await t.read()), "Warning: written as the quote's data-md-alert, its paragraph in it", await t.body());
  const drawn = await page.evaluate(() => getComputedStyle(document.querySelector('main > blockquote[data-md-alert="warning"]'), "::before").content);
  t.check(drawn === '"Warning"', "drawn as GitHub draws a warning", drawn);
  await shot(t, "quote-warning", "main > blockquote");
  await t.combo("Control", "z");
  await t.settle();
  t.check(!(await t.read()).includes("data-md-alert") && (await page.evaluate(() => Boolean(document.querySelector("main > blockquote:not([data-md-alert])")))), "Ctrl+Z: a plain quote again, in the file and on the page", await t.body());
  await t.combo(["Control", "Shift"], "z");
  await t.settle();
  t.check((await t.read()).includes('<blockquote data-md-alert="warning"'), "redone", await t.body());
  // Another type: its attribute alone.
  await openBlockMenu(t, "main > blockquote[data-md-alert]", { dy: 14 });
  types = await pickInMenu(t, "类型", "Tip");
  t.check(types.current.join() === "Warning", "an alert's 类型: its own checked", JSON.stringify(types));
  await t.settle();
  t.check((await t.read()).includes('<blockquote data-md-alert="tip"') && !(await t.read()).includes("warning"), "Tip: the attribute alone", await t.body());
  // In a section: GitHub reads it there. In a list: no 类型.
  await openBlockMenu(t, "main section blockquote p");
  await pickInMenu(t, "类型", "Note");
  await t.settle();
  t.check(/<section[^>]*>.*<blockquote data-md-alert="note"/s.test(await t.read()), "a quote in a section given a type", await t.body());
  const nested = await openBlockMenu(t, "main li blockquote p");
  t.check(!nested.some((row) => !row.type && row.text.includes("类型")), "a quote in a list: no 类型 (GitHub reads none there)", JSON.stringify(nested));
  await page.keyboard.press("Escape");
  // The "/" menu: Gallery's 提示块 alone, no second one.
  const rows = await slashRows(t, "结尾一段");
  t.check(rows.filter((row) => row === "提示块").length === 1 && rows.includes("引用块"), "\"/\": one 提示块 (Gallery's), 引用块", JSON.stringify(rows));
  await t.settle();
  t.check((await cards(t)) === 0, "no card");

  // ---- a GitHub alert copied on a Markdown page, pasted here: its type with it ----
  const notes = await makeFolder(t, context, "notes", { "note.md": "# 提示\n\n> [!CAUTION]\n> 从 Markdown 复制的提示。\n" });
  await page.goto(notes.address(await notes.docOf("note.md")), { waitUntil: "load" });
  await t.ready();
  const alert = await copyBlock(t, "从 Markdown 复制的提示", "blockquote[data-md-alert]");
  t.check(Boolean(alert["application/x-gallery-blocks"]) && alert["application/x-gallery-blocks"].includes("caution"), "the alert copied as the page's own blocks, its type with it", Object.keys(alert).join());
  await t.open();
  await t.caret("结尾一段");
  await t.press("Enter");
  await paste(t, alert);
  await t.settle();
  t.check(/<blockquote data-md-alert="caution"[^>]*>\s*<p[^>]*>从 Markdown 复制的提示。<\/p>/.test(await t.read()) && !(await t.read()).includes("doc-callout"), "pasted: a quote of its type, no Gallery callout", await t.body());
  if (SHOTS) {
    await page.keyboard.press("Escape");
    await page.evaluate(() => document.querySelector('main blockquote[data-md-alert="caution"]')?.scrollIntoView({ block: "center" }));
    await shot(t, "pasted-alert");
  }

  // ---- an Obsidian vault: Obsidian's thirteen ----
  const vault = await makeFolder(t, context, "vault", { "库里的文档.html": VAULT_DOC, "标注.md": "# 标注\n\n> [!tip] 从库里复制的标注\n> 标注的内容。\n" }, { vault: true });
  const vaultDoc = await vault.docOf("库里的文档.html");
  const vaultFile = () => vault.file("库里的文档.html");
  await page.goto(vault.address(vaultDoc), { waitUntil: "load" });
  await t.ready();
  await openBlockMenu(t, "main > blockquote p");
  if (SHOTS) {
    await pickInMenu(t, "类型", null);
    await shot(t, "vault-type-menu");
  }
  types = await pickInMenu(t, "类型", "Tip");
  t.check(types.choices[0] === "无类型" && types.choices.length === 14 && types.choices.includes("Bug") && types.current.join() === "无类型", "in a vault: 无类型 checked, Obsidian's thirteen", JSON.stringify(types));
  await t.settle();
  t.check(/<blockquote data-md-callout="tip"[^>]*>\s*<div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Tip"><\/span><\/div>\s*<p[^>]*>一个普通的引用块。<\/p>/.test(await vaultFile()) && !(await vaultFile()).includes("<details"), "Tip: a callout (a quote of its type, ob-callout-shell), its title row, its paragraph after it", await vaultFile());
  await shot(t, "callout-tip", 'main blockquote[data-md-callout="tip"]');
  // Its title typed, its type switched (the title kept).
  await caretInTitle(t, 'main blockquote[data-md-callout="tip"]');
  await t.type("加的标题");
  await t.settle();
  t.check((await vaultFile()).includes('data-md-default="Tip">加的标题</span>'), "its title typed: its label's words", await vaultFile());
  await openBlockMenu(t, 'main blockquote[data-md-callout="tip"] > .doc-md-callout-title');
  types = await pickInMenu(t, "类型", "Warning");
  t.check(types.current.join() === "Tip" && types.choices[0] === "无类型", "a callout's 类型: 无类型 first, its own checked", JSON.stringify(types));
  await t.settle();
  t.check((await vaultFile()).includes('data-md-callout="warning"') && (await vaultFile()).includes("加的标题"), "Warning: its type, the title kept", await vaultFile());
  // A folded one: shut, its fold button opens it on the page, the file as it was; the new one (no sign) has none.
  t.check(await page.evaluate(() => document.querySelector('main blockquote[data-md-callout="faq"]')?.hasAttribute("data-md-folded") && !document.querySelector('main blockquote[data-md-callout="warning"] .doc-md-callout-fold')), "the folded callout shut; one of no fold sign no button");
  const before = await vaultFile();
  const arrow = await page.evaluate(() => {
    const quote = document.querySelector('main blockquote[data-md-callout="faq"]');
    quote.scrollIntoView({ block: "center" });
    const rect = quote.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-fold").getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  await page.mouse.move(arrow.x - 40, arrow.y);
  await page.mouse.click(arrow.x, arrow.y);
  await t.sleep(300);
  t.check(await page.evaluate(() => !document.querySelector('main blockquote[data-md-callout="faq"]').hasAttribute("data-md-folded") && document.querySelector('main blockquote[data-md-callout="faq"] > p').getClientRects().length > 0), "its button opens it");
  await t.sleep(1200);
  t.check((await vaultFile()) === before, "opening it writes nothing", await vaultFile());
  // At any depth: a quote in a list given a type.
  await openBlockMenu(t, "main li blockquote p");
  await pickInMenu(t, "类型", "Bug");
  await t.settle();
  t.check(/<li[^>]*>一项\s*<blockquote data-md-callout="bug"/.test(await vaultFile()), "a quote in a list: a callout there (Obsidian reads one at any depth)", await vaultFile());
  // Loaded again: all of it.
  await page.reload({ waitUntil: "load" });
  await t.ready();
  const again = await page.evaluate(() => [...document.querySelectorAll("main [data-md-callout]")].map((node) => node.getAttribute("data-md-callout")));
  t.check(JSON.stringify(again) === JSON.stringify(["warning", "faq", "bug"]), "loaded again: the callouts", JSON.stringify(again));
  // An Obsidian callout copied in the vault, pasted into the first folder's document: a callout still, its 类型 Obsidian's.
  await page.goto(vault.address(await vault.docOf("标注.md")), { waitUntil: "load" });
  await t.ready();
  const callout = await copyBlock(t, "标注的内容", "blockquote[data-md-callout]");
  t.check(Boolean(callout["application/x-gallery-blocks"]) && callout["application/x-gallery-blocks"].includes("tip"), "the callout copied, its type with it", Object.keys(callout).join());
  await t.open();
  await t.caret("结尾一段");
  await t.press("Enter");
  await paste(t, callout);
  await t.settle();
  t.check(/<blockquote data-md-callout="tip"[^>]*>\s*<div class="doc-md-callout-title"><span class="doc-md-callout-label"[^>]*>从库里复制的标注<\/span>/.test(await t.read()), "pasted: a callout of its type, its title", await t.body());
  await openBlockMenu(t, 'main blockquote[data-md-callout="tip"] > .doc-md-callout-title');
  types = await pickInMenu(t, "类型", null);
  t.check(types.choices.length === 14 && types.current.join() === "Tip", "its 类型 Obsidian's (its own platform's), outside a vault too", JSON.stringify(types));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // Loaded again: the alerts and the callout of this one.
  await t.open();
  const shown = await page.evaluate(() => [...document.querySelectorAll("main [data-md-alert], main [data-md-callout]")].map((node) => node.getAttribute("data-md-alert") ?? node.getAttribute("data-md-callout")));
  t.check(JSON.stringify([...shown].sort()) === JSON.stringify(["caution", "note", "tip", "tip"]) && shown[0] === "tip" && shown[1] === "note", "loaded again: each type where it was", JSON.stringify(shown));
  t.check((await cards(t)) === 0, "no card");
}

// ob-callout-shell's check (2026-12-17): a vault's Gallery document of before that day holds its callouts in a disclosure's
// shell (details.doc-details[data-md-callout]: src/shared/old-callouts.mjs). They draw as callouts, never as a 折叠列表: quotes
// of their types, a new-shell one's very look, `-` without `open` folded with its button, one of no sign no button; a callout's
// 类型 in its block menu; its title typed written, the callouts not edited left as written in the file; the same after a reload.
const OLD_CALLOUTS = doc("旧的标注", `  <p>开头一段。</p>
  <details class="doc-details" data-md-callout="tip" open=""><summary><span class="doc-details-summary-label" data-md-default="Tip">旧格式的提示</span></summary><div class="doc-details-content">
<p>旧格式里的话。</p>
</div></details>
  <details class="doc-details" data-md-callout="question" data-md-fold="-"><summary><span class="doc-details-summary-label" data-md-default="Question">折起来的问题</span></summary><div class="doc-details-content">
<p>问题的答案。</p>
</div></details>
  <details class="doc-details" data-md-callout="warning" data-md-fold="+" open=""><summary><span class="doc-details-summary-label" data-md-default="Warning">展开着的警告</span></summary><div class="doc-details-content">
<ul>
<li>列表也行</li>
</ul>
</div></details>
  <blockquote data-md-callout="tip"><div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Tip">新格式的提示</span></div><p>新格式里的话。</p></blockquote>
  <details class="doc-details"><summary><span class="doc-details-summary-label">真的折叠列表</span></summary><div class="doc-details-content"><p>它还是折叠列表。</p></div></details>
  <p>结尾一段。</p>
`);

export async function galleryOldCallout(t, context) {
  const { page } = t;
  const { openBlockMenu, pickInMenu } = context;
  const vault = await makeFolder(t, context, "vault", { "旧的标注.html": OLD_CALLOUTS }, { vault: true });
  const file = () => vault.file("旧的标注.html");
  await page.goto(vault.address(await vault.docOf("旧的标注.html")), { waitUntil: "load" });
  await t.ready();
  const drawn = () => page.evaluate(() => {
    const quotes = [...document.querySelectorAll("main blockquote[data-md-callout]")];
    const of = (words) => quotes.find((quote) => quote.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-label")?.textContent === words);
    const look = (quote) => {
      const style = getComputedStyle(quote);
      const row = quote.querySelector(":scope > .doc-md-callout-title");
      return [style.backgroundColor, style.borderTopLeftRadius, style.paddingLeft, style.borderLeftWidth, getComputedStyle(row).color, getComputedStyle(row, "::before").maskImage !== "none", getComputedStyle(quote.querySelector(".doc-md-callout-label")).fontWeight];
    };
    const body = (quote) => [...quote.children].filter((child) => !child.classList.contains("doc-md-callout-title")).some((child) => child.getClientRects().length > 0);
    const [old, made, question, warning] = [of("旧格式的提示"), of("新格式的提示"), of("折起来的问题"), of("展开着的警告")];
    return {
      callouts: quotes.length,
      details: [...document.querySelectorAll("main details")].map((node) => node.querySelector(".doc-details-summary-label")?.textContent),
      sameLook: Boolean(old && made) && JSON.stringify(look(old)) === JSON.stringify(look(made)),
      look: old ? look(old) : null,
      oldButton: Boolean(old?.querySelector(".doc-md-callout-fold")),
      question: question ? [question.hasAttribute("data-md-folded"), Boolean(question.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-fold")), body(question)] : null,
      warning: warning ? [warning.hasAttribute("data-md-folded"), Boolean(warning.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-fold")), body(warning)] : null,
    };
  });
  let seen = await drawn();
  t.check(seen.callouts === 4 && JSON.stringify(seen.details) === JSON.stringify(["真的折叠列表"]), "the old shells: callouts (quotes of their types), the real disclosure alone a 折叠列表", JSON.stringify(seen));
  t.check(seen.sameLook && seen.look[3] === "0px" && seen.look[5] && seen.look[6] === "600" && !seen.oldButton, "an old one drawn as a new one of its type: its fill, 4px round, no quote's bar, its icon, a bold title, no fold button (no sign)", JSON.stringify(seen));
  t.check(JSON.stringify(seen.question) === "[true,true,false]" && JSON.stringify(seen.warning) === "[false,true,true]", "`-` written without open folded, its button there; `+` open, its button there", JSON.stringify([seen.question, seen.warning]));
  await shot(t, "old-callouts", ['main blockquote[data-md-callout="tip"]', "main details"]);
  // The pointer over the folded one: its button shown; the keys on it: the kit's focus ring.
  const hover = await page.evaluate(() => {
    const quote = document.querySelector('main blockquote[data-md-callout="question"]');
    quote.scrollIntoView({ block: "center" });
    const rect = quote.querySelector(".doc-md-callout-label").getBoundingClientRect();
    return { x: rect.left + 10, y: rect.top + rect.height / 2 };
  });
  await page.mouse.move(hover.x, hover.y);
  await t.sleep(250);
  t.check(await page.evaluate(() => getComputedStyle(document.querySelector('main blockquote[data-md-callout="question"] .doc-md-callout-fold')).opacity) === "1", "its button shown under the pointer");
  await shot(t, "old-callouts-hover", 'main blockquote[data-md-callout="question"]');
  await page.mouse.move(5, 5);
  // Reached by the keys: the kit's ring (base.css, the check of 2026-12-17: Chrome's own before) on its own edge (markdown.css),
  // clear of the title's words; the button shown.
  const ring = await page.evaluate(() => {
    const button = document.querySelector('main blockquote[data-md-callout="question"] .doc-md-callout-fold');
    button.focus({ focusVisible: true });
    const style = getComputedStyle(button);
    const probe = document.createElement("span");
    probe.style.color = "var(--doc-accent)";
    button.closest("main").append(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return { visible: button.matches(":focus-visible"), outline: [style.outlineStyle, style.outlineWidth, style.outlineOffset, style.outlineColor === accent], opacity: style.opacity };
  });
  t.check(ring.visible && JSON.stringify(ring.outline) === JSON.stringify(["solid", "2px", "0px", true]) && ring.opacity === "1", "its button reached by the keys: the kit's 2px accent ring on its edge (the title's words 4px before it), shown", JSON.stringify(ring));
  await shot(t, "old-callouts-focus", 'main blockquote[data-md-callout="question"]');
  await page.evaluate(() => document.activeElement?.blur());
  // Its 类型: Obsidian's, its own checked; another picked written as a callout's (the shell the ladder writes whole).
  await openBlockMenu(t, 'main blockquote[data-md-callout="question"] > .doc-md-callout-title');
  const types = await pickInMenu(t, "类型", "Bug");
  t.check(types.choices[0] === "无类型" && types.choices.length === 14 && types.current.join() === "Question", "an old callout's block menu: 类型, Obsidian's thirteen, its own checked", JSON.stringify(types));
  await t.settle();
  let written = await file();
  t.check(/<blockquote data-md-callout="bug" data-md-fold="-"[^>]*><div class="doc-md-callout-title"><span class="doc-md-callout-label"[^>]*>折起来的问题<\/span><\/div>/.test(written) && !written.includes('data-md-callout="question"'), "Bug: written as a callout is now", written);
  t.check(written.includes('<details class="doc-details" data-md-callout="warning" data-md-fold="+" open=""><summary>'), "the callouts not edited as they were in the file", written);
  // Its title typed.
  await t.caret("旧格式的提示", { where: "end" });
  await t.type("改了");
  await t.settle();
  written = await file();
  t.check(written.includes("旧格式的提示改了") && (await page.evaluate(() => document.querySelector('main blockquote[data-md-callout="tip"] .doc-md-callout-label').textContent)) === "旧格式的提示改了", "its title typed: written", written);
  // Loaded again: the same callouts, no 折叠列表 of them.
  await page.reload({ waitUntil: "load" });
  await t.ready();
  seen = await drawn();
  t.check(seen.callouts === 4 && JSON.stringify(seen.details) === JSON.stringify(["真的折叠列表"]), "loaded again: four callouts, one 折叠列表", JSON.stringify(seen));
  t.check((await cards(t)) === 0, "no card");
}

const TASKS = doc("计划", `  <ul>
    <li>第一项</li>
    <li data-md-task>还没做的事</li>
    <li data-md-task data-checked>已经做完的事</li>
  </ul>
  <ol>
    <li data-md-task>编号里的待办</li>
    <li>编号里的一项</li>
  </ol>
  <p>后面一段。</p>
`);

export async function galleryTaskItems(t, context) {
  const { page } = t;
  const { dragBlock } = context;
  await t.write(TASKS);
  await t.open();
  const items = () => page.evaluate(() => [...document.querySelectorAll("main li")].map((node) => `${node.hasAttribute("data-md-task") ? (node.hasAttribute("data-checked") ? "[x] " : "[ ] ") : ""}${node.firstChild?.textContent?.trim() ?? ""}`));
  const filed = async () => [...(await t.read()).matchAll(/<li([^>]*)>([^<]*)/g)].map(([, attributes, words]) => `${/data-md-task/.test(attributes) ? (/data-checked/.test(attributes) ? "[x] " : "[ ] ") : ""}${words.trim()}`);
  const looks = await page.evaluate(() => {
    const of = (words) => [...document.querySelectorAll("main li")].find((node) => node.firstChild?.textContent?.startsWith(words));
    const box = (item) => { const style = getComputedStyle(item, "::before"); return { width: style.width, image: style.backgroundImage !== "none" }; };
    return { open: box(of("还没做的事")), done: box(of("已经做完的事")), numbered: box(of("编号里的待办")), plain: box(of("第一项")) };
  });
  t.check(looks.open.width === "16px" && !looks.open.image && looks.done.image && looks.numbered.width === "16px", "each task a to-do's box, the done one ticked, in a numbered list too", JSON.stringify(looks));
  t.check(looks.plain.width !== "16px", "a plain item keeps its bullet", JSON.stringify(looks.plain));
  await shot(t, "tasks", "main ul");
  // A click on the open one's box ticks it.
  const spot = await page.evaluate(() => {
    const item = [...document.querySelectorAll("main li")].find((node) => node.textContent.startsWith("还没做的事"));
    item.scrollIntoView({ block: "center" });
    const rect = item.getBoundingClientRect();
    return { x: rect.left - 14, y: rect.top + 13 };
  });
  await page.mouse.click(spot.x, spot.y);
  await t.settle();
  t.check(JSON.stringify(await filed()) === JSON.stringify(["第一项", "[x] 还没做的事", "[x] 已经做完的事", "[ ] 编号里的待办", "编号里的一项"]), "its box clicked: ticked in the file, its list as it was", JSON.stringify(await filed()));
  await t.combo("Control", "z");
  await t.settle();
  t.check((await filed())[1] === "[ ] 还没做的事", "undone", JSON.stringify(await filed()));
  // Typed in, split: a task again.
  await t.caret("还没做的事");
  await t.type("，快做");
  await t.press("Enter");
  await t.type("新的一项");
  await t.settle();
  t.check(JSON.stringify(await filed()) === JSON.stringify(["第一项", "[ ] 还没做的事，快做", "[ ] 新的一项", "[x] 已经做完的事", "[ ] 编号里的待办", "编号里的一项"]), "typed in and split: its words, a new task after it", JSON.stringify(await filed()));
  // Dragged above the first item: a task where it lands.
  await dragBlock(t, "已经做完的事", "第一项", "before");
  await t.settle();
  t.check(JSON.stringify(await filed()) === JSON.stringify(["[x] 已经做完的事", "第一项", "[ ] 还没做的事，快做", "[ ] 新的一项", "[ ] 编号里的待办", "编号里的一项"]), "dragged: its mark and its tick with it", JSON.stringify(await filed()));
  // A task in a numbered list ticked.
  const numbered = await page.evaluate(() => {
    const item = [...document.querySelectorAll("main ol li")].find((node) => node.textContent.startsWith("编号里的待办"));
    const rect = item.getBoundingClientRect();
    return { x: rect.left - 14, y: rect.top + 13 };
  });
  await page.mouse.click(numbered.x, numbered.y);
  await t.settle();
  t.check((await filed())[4] === "[x] 编号里的待办", "a numbered list's task ticked", JSON.stringify(await filed()));
  await t.open();
  t.check(JSON.stringify(await items()) === JSON.stringify(await filed()), "loaded again: the page as the file", JSON.stringify(await items()));
  t.check((await cards(t)) === 0, "no card");
}

export async function galleryWikilink(t, context) {
  const { page } = t;
  const { waitFor } = context;
  const atoms = `  <p>看 <span class="doc-md-atom" data-md-kind="wikilink" data-md-src="[[笔记#第二节|那一节]]" data-md-href="笔记#第二节">那一节</span>，再看整篇 <span class="doc-md-atom" data-md-kind="embed" data-md-src="![[笔记]]" data-md-href="笔记">笔记</span>，还有 <span class="doc-md-atom" data-md-kind="wikilink" data-md-src="[[没有的笔记]]" data-md-href="没有的笔记">没有的笔记</span>。</p>
  <p>结尾一段。</p>
`;
  const vault = await makeFolder(t, context, "vault", {
    "链接.html": doc("链接", atoms),
    "笔记.md": "# 笔记\n\n开头的话。\n\n## 第一节\n\n" + "第一节的话。\n\n".repeat(30) + "## 第二节\n\n第二节的话。\n",
  }, { vault: true });
  const home = await vault.docOf("链接.html");
  const note = await vault.docOf("笔记.md");
  await page.goto(vault.address(home), { waitUntil: "load" });
  await t.ready();
  const look = await page.evaluate(() => { const atom = document.querySelector('main .doc-md-atom[data-md-kind="wikilink"]'); return { cursor: getComputedStyle(atom).cursor, editable: atom.isContentEditable }; });
  t.check(look.cursor === "pointer" && !look.editable, "a wikilink: a link, never typed in", JSON.stringify(look));
  // In a vault's look (S2, the kit's obsidian.css): Obsidian's accent, underlined; one to a note not there at 70% (the page's sheet,
  // served with it), its <html> marked a Gallery document's (data-ge-obsidian="gallery": its wikilinks alone, its own links Gallery's).
  const accentOf = () => page.evaluate(() => {
    const dark = document.documentElement.getAttribute("data-doc-effective-theme") === "dark";
    const of = (selector) => { const style = getComputedStyle(document.querySelector(selector)); return { color: style.color, line: style.textDecorationLine, opacity: style.opacity }; };
    return { dark, marked: document.documentElement.getAttribute("data-ge-obsidian"), note: of('main .doc-md-atom[data-md-href="笔记#第二节"]'), embed: of('main .doc-md-atom[data-md-href="笔记"]'), none: of('main .doc-md-atom[data-md-href="没有的笔记"]') };
  });
  let accent = null;
  const purple = (each, dark) => each.color === (dark ? "rgb(166, 138, 249)" : "rgb(138, 92, 245)") && each.line === "underline";
  t.check(await waitFor(t, async () => { accent = await accentOf(); return accent.none.opacity === "0.7"; }, 8000) && purple(accent.note, accent.dark) && purple(accent.embed, accent.dark) && purple(accent.none, accent.dark) && accent.note.opacity === "1" && accent.embed.opacity === "1" && accent.marked === "gallery", "its wikilinks in Obsidian's accent, underlined, the one to a note not there at 70%", JSON.stringify(accent));
  await shot(t, "wikilink", "main p");
  const click = async (selector) => {
    const at = await page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; }, selector);
    await page.mouse.click(at.x, at.y);
  };
  // The note's heading: its page at that heading.
  await click('main .doc-md-atom[data-md-kind="wikilink"]');
  const there = await waitFor(t, () => page.url().includes(`/generated/${note}.html`), 8000);
  t.check(there, "a click on it opens the note it names", page.url());
  if (there) {
    await t.ready();
    const at = await waitFor(t, () => page.evaluate(() => {
      const heading = [...document.querySelectorAll("main h2")].find((node) => node.textContent === "第二节");
      const top = heading?.getBoundingClientRect().top ?? -1;
      return scrollY > 300 && top >= -2 && top < innerHeight - 40;
    }), 8000);
    t.check(at, "at the heading it names", JSON.stringify(await page.evaluate(() => ({ y: scrollY, hash: location.hash }))));
  }
  // The embed of the whole note: the note, at its top, though words elsewhere are selected (a press on the atom puts no
  // caret in it, so the selection it finds is the one before: the click ends that press, it follows).
  await page.goto(vault.address(home), { waitUntil: "load" });
  await t.ready();
  await t.caret("结尾一段", { where: "all" });
  await click('main .doc-md-atom[data-md-kind="embed"]');
  t.check(await waitFor(t, () => page.url().includes(`/generated/${note}.html`), 8000), "an embed of a note opens it", page.url());
  // A Shift-click selects, never follows; the file as it was.
  await page.goto(vault.address(home), { waitUntil: "load" });
  await t.ready();
  await page.keyboard.down("Shift");
  await click('main .doc-md-atom[data-md-kind="wikilink"]');
  await page.keyboard.up("Shift");
  await t.sleep(800);
  t.check(page.url().includes(`/generated/${home}.html`), "a Shift-click goes nowhere", page.url());
  t.check((await vault.file("链接.html")) === doc("链接", atoms), "nothing written");
  // The same document in a folder that is no vault (S2's check: a vault's look reached it too): its wikilinks Gallery's, the
  // Markdown atom's look (markdown.css), nothing marked, nothing paler.
  const plain = await makeFolder(t, context, "plain", { "链接.html": doc("链接", atoms), "笔记.md": "# 笔记\n" });
  await page.goto(plain.address(await plain.docOf("链接.html")), { waitUntil: "load" });
  await t.ready();
  await t.sleep(600);
  const elsewhere = await accentOf();
  const blue = elsewhere.dark ? "rgb(94, 135, 201)" : "rgb(56, 125, 201)";
  t.check(elsewhere.marked === null && [elsewhere.note, elsewhere.embed, elsewhere.none].every((each) => each.color === blue && each.line === "none" && each.opacity === "1"), "out of a vault: its wikilinks Gallery's blue, no line, none paler", JSON.stringify(elsewhere));
}

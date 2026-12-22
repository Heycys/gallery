import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// md-highlight (the user's 2026-12-17: "Markdown 文档也支持高亮块，很常用"; docs/folders.md "The page", "Writing back"):
// a Markdown file's `> [!highlight] 💡` (its color `[!highlight|yellow]`) the page's highlight block on a page of no Obsidian
// vault, Obsidian's callout of type highlight in one.
// folderHighlight: a plain folder's `> [!highlight|yellow] 💡` the page's highlight block (no quote), typed in (its marker line
//   kept), its 颜色 the background alone (blue written `|blue`), its icon's picker emoji alone (another picked: that emoji alone
//   changed), "/" 高亮块 a new one written once it has words, 转换为 引用块 its marker line taken out, no card.
// folderHighlightVault: in an Obsidian vault the same bytes Obsidian's callout of type highlight (its emoji its title, its color
//   its metadata); "/" offers no 高亮块 there, and "/高亮" finds 提示块 (Obsidian's callout).
// folderConvertHighlight: a Gallery document's highlight blocks (an emoji and a background, none of either) 转换为 › Markdown with no
//   question (lossless), written `> [!highlight|yellow] 💡` and `> [!highlight]`, the .md's page drawing them as highlight blocks,
//   and 转换为 › Gallery 文档 back: div.doc-panel again, its icon and color.
// folderHighlightLooks: highlight blocks of every kind drawn as a Gallery document draws its own (the icon on the first line's
//   left, the background of their color, the blocks in them: a list, code, a table; one in a list, one in a quote), in light and
//   dark; in a vault the same file's callouts Obsidian's; with GALLERY_HIGHLIGHT_SHOTS=<folder> pictures of each, and of the
//   losses a Gallery document's 转换为 › Markdown lists, in a plain folder (the icon of a set) and in a vault (高亮块 written
//   提示块, a 提示块 of no type Obsidian's [!callout]).
// folderHighlightOneLine (md-highlight's check): the one-line form `> [!highlight] 💡 一行写完` a highlight block, its first
//   paragraph those words (an icon or none), typed in with the form kept, a paragraph put before it under the mark; no card.
// folderHighlightVaultPaste (md-highlight's review): a Gallery document's highlight block of an emoji copied and pasted into a
//   vault's note: written `> [!highlight|green] 💡` (Obsidian's callout of type highlight, its emoji its title), no card.

const SHOTS = process.env.GALLERY_HIGHLIGHT_SHOTS ?? "";

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

// A folder of `files` beside the studio's workspace (`vault`: an Obsidian vault), registered: { root, id }.
async function makeFolder(t, { openHome, workbenchPost }, name, files, { vault = false } = {}) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  if (vault) await write(path.join(root, ".obsidian", "app.json"), "{}\n");
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `the folder ${name} registered`);
  await openHome(t);
  return folder;
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;

// The document `relative` of `folder` opened in the workbench (its row clicked): the frame its page is drawn in, once it edits.
async function openInWorkbench(t, folder, relative, words) {
  await t.page.waitForSelector(docRow(folder, relative), { timeout: 10000 });
  await t.page.click(docRow(folder, relative));
  for (let tries = 0; tries < 100; tries++) {
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(folder.id)) continue;
      const ready = await (async () => frame.evaluate((words) => Boolean(document.querySelector("html[data-ge-editing] main.doc-page")) && document.body.textContent.includes(words), words))().catch(() => false);
      if (ready) {
        await t.sleep(800);
        return frameWith(t, words, folder);
      }
    }
    await t.sleep(100);
  }
  return null;
}

// The frame whose page edits and shows `words` now, or null.
async function frameWith(t, words, folder = null) {
  for (let tries = 0; tries < 50; tries++) {
    for (const frame of t.page.frames()) {
      if (folder && !frame.url().includes(folder.id)) continue;
      const ready = await (async () => frame.evaluate((words) => Boolean(document.querySelector("html[data-ge-editing] main.doc-page")) && document.body.textContent.includes(words), words))().catch(() => false);
      if (ready) return frame;
    }
    await t.sleep(100);
  }
  return null;
}

// A picture of the window in each theme (the same moment), light then dark, at twice the pixels (the user's screen is 2560×1600).
async function shot(t, name, frame = null) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
    if (frame) {
      // The page's own part, close: its highlight blocks.
      const area = await frame.evaluate(() => {
        const main = document.querySelector("main.doc-page");
        const rect = main.getBoundingClientRect();
        return { x: rect.left, y: rect.top, width: rect.width, height: Math.min(rect.height, innerHeight - rect.top) };
      }).catch(() => null);
      const box = await frame.frameElement().then((element) => element?.boundingBox()).catch(() => null);
      if (area && box) await t.page.screenshot({ path: path.join(SHOTS, `${name}-page-${scheme}.png`), clip: { x: box.x + area.x, y: box.y + Math.max(0, area.y), width: area.width, height: Math.min(area.height, box.height - Math.max(0, area.y)) } });
    }
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

export const HIGHLIGHTS = [
  "# 高亮块",
  "",
  "> [!highlight] 💡",
  "> 第一段文字，**粗体**照常。",
  ">",
  "> - 列表里的一项",
  "> - 第二项",
  "",
  "> [!highlight|yellow] 📌",
  "> ## 小标题",
  "> 黄色的高亮块。",
  "",
  "> [!highlight|blue] ⚠️",
  "> 蓝色，里面有代码：",
  ">",
  "> ```js",
  "> let a = 1;",
  "> ```",
  "",
  "> [!highlight|green]",
  "> 没有图标的绿色高亮块。",
  "",
  "> [!highlight|red] 🔥",
  ">",
  "> | 列 | 值 |",
  "> | --- | --- |",
  "> | a | 1 |",
  "",
  "- 列表项",
  "  > [!highlight|purple] 🎯",
  "  > 嵌在列表里的高亮块。",
  "",
  "> 普通引用",
  ">",
  "> > [!highlight|orange] 🧡",
  "> > 嵌在引用里的高亮块。",
  "",
  "正文。",
  "",
].join("\n");

const GALLERY = (title, body) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>${title}</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
${body}
</main>
</body>
</html>
`;

const lastMenu = (t) => t.page.evaluate(() => { const menu = [...document.querySelectorAll(".menu")].at(-1); return menu ? [...menu.querySelectorAll(".menu-item .mi-label")].map((node) => node.textContent) : []; });
const pickIn = (t, label) => t.page.evaluate((label) => {
  const item = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label);
const dialogItems = (t) => t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-list li")].map((node) => node.textContent));
const closeAll = async (t) => {
  for (let i = 0; i < 3 && (await t.page.$(".menu, .dialog")); i++) {
    await t.press("Escape");
    await t.sleep(200);
  }
};

export async function folderHighlightLooks(t, context) {
  const { workbenchPost } = context;
  await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: SHOTS ? 2 : 1 });
  const plain = await makeFolder(t, context, "高亮", { "高亮块.md": HIGHLIGHTS });
  const rich = GALLERY("周报", [
    '  <div class="doc-panel doc-highlight-yellow"><div class="doc-icon">💡</div><p>表情图标的高亮块</p></div>',
    '  <div class="doc-panel"><div class="doc-icon" data-icon="/icons/airplane_blue.svg"></div><p>图标库图标的高亮块</p></div>',
    '  <div class="doc-panel doc-highlight-green"><p>没有图标的高亮块</p></div>',
    '  <div class="doc-panel doc-highlight-red"><div class="doc-icon">🔥</div><div class="doc-table-wrap"><table class="doc-table"><thead><tr><th class="doc-bold doc-highlight-gray">列</th><th class="doc-bold doc-highlight-gray">值</th></tr></thead><tbody><tr><td>a</td><td>1</td></tr></tbody></table></div></div>',
    '  <aside class="doc-callout"><p>记得周五前交。</p></aside>',
  ].join("\n"));
  const vault = await makeFolder(t, context, "库", { "高亮块.md": HIGHLIGHTS, "周报.html": rich }, { vault: true });
  const docs = await makeFolder(t, context, "文档", { "周报.html": rich });
  // Each highlight block of a page: its classes, background, where its icon and its first block stand in it, its corners and
  // its padding, the icon's size.
  const measure = (frame) => frame.evaluate(() => [...document.querySelectorAll("main .doc-panel")].map((panel) => {
    const icon = panel.querySelector(":scope > .doc-icon");
    const first = [...panel.children].find((child) => !child.classList.contains("doc-icon"));
    const [box, at, words] = [panel.getBoundingClientRect(), icon?.getBoundingClientRect(), first?.getBoundingClientRect()];
    const style = getComputedStyle(panel);
    return { classes: panel.className, icon: Boolean(icon), background: style.backgroundColor, radius: style.borderTopLeftRadius, padding: style.padding, height: Math.round(box.height), iconLeft: at ? Math.round(at.left - box.left) : null, iconTop: at ? Math.round(at.top - box.top) : null, iconSize: at ? Math.round(at.width) : null, wordsLeft: words ? Math.round(words.left - box.left) : null, wordsTop: words ? Math.round(words.top - box.top) : null };
  }));
  try {
    // A Gallery document's own highlight blocks, the measure the Markdown page's are held to.
    const own = await openInWorkbench(t, docs, "周报.html", "表情图标的高亮块");
    const theirs = own ? await measure(own) : [];
    const [withIcon, , withoutIcon, withTable] = theirs;
    t.check(Boolean(withIcon && withoutIcon && withTable), "a Gallery document's highlight blocks measured", JSON.stringify(theirs));
    const frame = await openInWorkbench(t, plain, "高亮块.md", "第一段文字");
    t.check(Boolean(frame), "the plain folder's file opened");
    if (frame && withIcon && withoutIcon && withTable) {
      const looks = await measure(frame);
      t.check(looks.length === 7, "seven highlight blocks drawn (two nested)", JSON.stringify(looks));
      t.check(looks.every((each) => each.background !== "rgba(0, 0, 0, 0)"), "each with its background", JSON.stringify(looks));
      const same = (each, model, keys = ["radius", "padding", "iconLeft", "iconTop", "iconSize", "wordsLeft", "wordsTop"]) => keys.every((key) => each[key] === model[key]);
      t.check(looks.filter((each) => each.icon).every((each) => same(each, withIcon, ["radius", "padding", "iconLeft", "iconSize", "wordsLeft"])), "each with an icon: the icon's place and size, its blocks' room, as a Gallery document's", JSON.stringify({ looks, withIcon }));
      t.check(same(looks[0], withIcon), "the first (a paragraph first): exactly a Gallery document's", JSON.stringify({ mine: looks[0], withIcon }));
      t.check(same(looks.find((each) => !each.icon), withoutIcon), "one of no icon: a Gallery document's of none", JSON.stringify({ mine: looks.find((each) => !each.icon), withoutIcon }));
      const table = looks.find((each) => each.classes.includes("doc-highlight-red"));
      t.check(same(table, withTable, ["radius", "padding", "iconLeft", "iconTop", "iconSize", "wordsLeft", "wordsTop", "height"]), "one holding a table first: a Gallery document's of a table, its height too", JSON.stringify({ mine: table, withTable }));
    }
    await shot(t, "plain-folder", frame);
    // Scrolled down: the ones in a list and a quote.
    if (frame) await frame.evaluate(() => document.querySelector("main .doc-panel.doc-highlight-red, main blockquote blockquote")?.scrollIntoView({ block: "start" }));
    await shot(t, "plain-folder-lower", frame);
    const vaultFrame = await openInWorkbench(t, vault, "高亮块.md", "第一段文字");
    t.check(Boolean(vaultFrame), "the vault's file opened");
    if (vaultFrame) t.check(await vaultFrame.evaluate(() => document.querySelectorAll('main blockquote[data-md-callout="highlight"]').length === 7 && !document.querySelector("main .doc-panel")), "in a vault each is Obsidian's callout of type highlight");
    await shot(t, "vault", vaultFrame);
    // A Gallery document's 转换为 › Markdown: what it lists.
    await t.page.waitForSelector(docRow(docs, "周报.html"), { timeout: 10000 });
    const at = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, docRow(docs, "周报.html"));
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.sleep(150);
    await pickIn(t, "转换为其他格式");
    await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 }).catch(() => {});
    await t.sleep(200);
    void lastMenu;
    await pickIn(t, "Markdown");
    await t.page.waitForSelector(".dialog", { timeout: 8000 }).catch(() => {});
    await t.sleep(300);
    const items = await dialogItems(t);
    t.check(JSON.stringify(items) === JSON.stringify(["高亮块的图标 1 个（Markdown 只能写表情）"]), "the losses: the icon of a set (the 提示块 none since 0.5.2: written [!callout])", JSON.stringify(items));
    await shot(t, "convert-losses");
    await closeAll(t);
    // The same document in a vault: its highlight blocks said written 提示块 (Obsidian's callout), its callout [!note].
    await t.page.waitForSelector(docRow(vault, "周报.html"), { timeout: 10000 });
    const there = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, docRow(vault, "周报.html"));
    await t.page.mouse.click(there.x, there.y, { button: "right" });
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.sleep(150);
    await pickIn(t, "转换为其他格式");
    await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 }).catch(() => {});
    await t.sleep(200);
    await pickIn(t, "Markdown");
    await t.page.waitForSelector(".dialog", { timeout: 8000 }).catch(() => {});
    await t.sleep(300);
    const inVault = await dialogItems(t);
    t.check(JSON.stringify(inVault) === JSON.stringify(["高亮块的图标 1 个（Markdown 只能写表情）", "高亮块 4 个（Obsidian 库里写成提示块）", "提示块 1 个（Obsidian 里显示成 Callout）"]), "in a vault: the highlight blocks written 提示块, the 提示块 of no type Obsidian's [!callout]", JSON.stringify(inVault));
    await shot(t, "convert-losses-vault");
  } finally {
    await closeAll(t);
    for (const folder of [plain, vault, docs]) await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
    await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  }
}

// A folder of a note beside the studio's workspace (`vault`: an Obsidian vault), registered, its note.md's page opened alone.
async function openNote(t, { openHome, workbenchPost }, md, { vault = false } = {}) {
  const root = path.join(t.root, vault ? "vault" : "notes");
  await fs.rm(root, { recursive: true, force: true });
  if (vault) await write(path.join(root, ".obsidian", "app.json"), "{}\n");
  await write(path.join(root, "note.md"), md);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "note.md")?.id ?? null, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  return { folder, file: () => fs.readFile(path.join(root, "note.md"), "utf8") };
}
const cards = (t) => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
// "/" typed at the end of the empty paragraph after the block holding `text` (Enter there first), then `filter`: the rows shown;
// the row `label` chosen where one is given (else Escape), `shown()` run before (a picture of the menu).
async function slash(t, text, label, filter = "", shown = async () => {}) {
  const { page } = t;
  await t.caret(text, { where: "end" });
  await t.press("Enter");
  await t.type(`/${filter}`);
  await page.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
  await t.sleep(150);
  const rows = await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row .ge-pop-label")].filter((node) => node.getClientRects().length > 0).map((node) => node.textContent));
  await shown();
  if (!label) {
    await t.press("Escape");
    return rows;
  }
  const row = await page.evaluateHandle((label) => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.getClientRects().length > 0 && node.querySelector(".ge-pop-label")?.textContent === label), label);
  // (Scrolled into the menu's view first: a Markdown page offers 折叠列表 too since 0.5.2's notes 6.5, and the row may stand below it.)
  await row.evaluate((node) => node.scrollIntoView({ block: "nearest" }));
  await t.sleep(100);
  const box = await row.boundingBox();
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await t.sleep(200);
  return rows;
}
// What the page shows of its highlight blocks: each one's classes and icon, and whether it shows a quote.
const panels = (t) => t.page.evaluate(() => ({
  panels: [...document.querySelectorAll("main .doc-panel")].map((panel) => ({ classes: panel.className, icon: panel.firstElementChild?.matches(".doc-icon") ? panel.firstElementChild.getAttribute("data-ge-icon") : null, words: panel.textContent.trim() })),
  quotes: document.querySelectorAll("main blockquote").length,
}));

const NOTE = "# 高亮\n\n> [!highlight|yellow] 💡\n> 一段重点。\n\n正文。\n";

export async function folderHighlight(t, context) {
  const { page } = t;
  const { openBlockMenu, pickInMenu } = context;
  if (SHOTS) await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
  const { file } = await openNote(t, context, NOTE);
  const shown = await panels(t);
  t.check(shown.quotes === 0 && shown.panels.length === 1 && shown.panels[0].classes === "doc-panel doc-highlight-yellow" && shown.panels[0].icon === "💡", "a highlight block: the page's own (its icon first, its background), no quote", JSON.stringify(shown));
  await t.caret("一段重点", { where: "end" });
  await t.type("很重要。");
  await t.settle();
  let expected = NOTE.replace("一段重点。", "一段重点。很重要。");
  t.check((await file()) === expected, "typed in it: its marker line kept", await file());
  // 颜色: the background alone (the page has no other color).
  await openBlockMenu(t, "main .doc-panel", { dy: 6 });
  if (SHOTS) {
    // The pointer on it, its block menu's 颜色 open: the handle by its first line, the background's colors alone.
    await pickInMenu(t, "颜色", null);
    await shot(t, "page-color-menu");
  }
  const colors = await pickInMenu(t, "颜色", "蓝色背景");
  t.check(JSON.stringify(colors.titles) === JSON.stringify(["背景颜色"]) && colors.choices.includes("黄色背景") && !colors.choices.some((name) => name.endsWith("文本")), "颜色: the background's alone", JSON.stringify(colors));
  expected = expected.replace("[!highlight|yellow]", "[!highlight|blue]");
  t.check((await file()) === expected, "blue: its word in the brackets alone", await file());
  // Its icon: the picker's emoji alone, another picked.
  await page.evaluate(() => document.querySelector("main .doc-panel > .doc-icon").scrollIntoView({ block: "center" }));
  await page.click("main .doc-panel > .doc-icon");
  await page.waitForSelector(".ge-picker .ge-picker-cell[data-emoji]", { timeout: 10000 });
  await t.sleep(300);
  await shot(t, "page-icon-picker");
  const tabs = await page.evaluate(() => [...document.querySelectorAll(".ge-picker .ge-picker-tab")].filter((tab) => tab.getClientRects().length > 0).map((tab) => tab.textContent));
  t.check(JSON.stringify(tabs) === JSON.stringify(["表情符号"]), "its picker: emoji alone (a Markdown file writes no other)", JSON.stringify(tabs));
  const picked = await page.evaluate(() => { const cell = [...document.querySelectorAll('.ge-picker .ge-picker-cell[data-emoji]:not([data-emoji^="notion://"])')].filter((each) => each.dataset.emoji !== "💡")[7]; cell.click(); return cell.dataset.emoji; });
  await t.settle();
  expected = expected.replace("💡", picked);
  t.check(await page.evaluate(() => document.querySelector("main .doc-panel > .doc-icon")?.getAttribute("data-ge-icon")) === picked && (await file()) === expected, "another emoji: its characters alone changed", JSON.stringify({ picked, file: await file() }));
  // "/" 高亮块: a new one, written once it has words.
  const rows = await slash(t, "正文", "高亮块", "", () => shot(t, "page-slash"));
  t.check(rows.includes("高亮块") && rows.includes("提示块"), "\"/\" offers 高亮块 on a Markdown page", JSON.stringify(rows));
  await t.settle();
  t.check((await file()) === expected, "made: nothing written before it has words", await file());
  await t.type("新的高亮");
  await t.settle();
  expected = `${expected}\n> [!highlight] 💡\n> 新的高亮\n`;
  t.check((await file()) === expected, "a new highlight block: its mark and 💡, its words under it", await file());
  // 转换为 引用块 (the menu's grid of types): its marker line taken out, its lines as they were.
  const types = await openBlockMenu(t, "main .doc-panel ~ .doc-panel", { dy: 6 });
  t.check(types.some((row) => row.type && row.text === "高亮块" && row.current), "its type 高亮块 in the menu's grid", JSON.stringify(types));
  await page.evaluate(() => document.querySelector('.ge-pop .ge-type[aria-label="引用块"]').click());
  await t.settle();
  expected = expected.replace("> [!highlight] 💡\n> 新的高亮\n", "> 新的高亮\n");
  t.check((await file()) === expected, "turned into a quote: its marker line alone taken out", await file());
  t.check((await cards(t)) === 0, "no card");
  if (SHOTS) {
    // A narrow window: the icon and the words as they wrap.
    await page.setViewport({ width: 560, height: 800, deviceScaleFactor: 2 });
    await t.sleep(400);
    await page.evaluate(() => document.querySelector("main .doc-panel").scrollIntoView({ block: "center" }));
    await shot(t, "page-narrow");
    await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  }
}

export async function folderHighlightVault(t, context) {
  const { page } = t;
  const { file } = await openNote(t, context, NOTE, { vault: true });
  const shown = await page.evaluate(() => [...document.querySelectorAll("main blockquote[data-md-callout]")].map((quote) => ({ type: quote.getAttribute("data-md-callout"), meta: quote.getAttribute("data-md-meta"), title: quote.querySelector(".doc-md-callout-label")?.textContent ?? null })));
  t.check(JSON.stringify(shown) === JSON.stringify([{ type: "highlight", meta: "yellow", title: "💡" }]) && !(await page.$("main .doc-panel")), "in a vault: Obsidian's callout of type highlight, its emoji its title", JSON.stringify(shown));
  const rows = await slash(t, "正文", null);
  t.check(!rows.includes("高亮块"), "\"/\" offers no 高亮块 in a vault (its callout)", JSON.stringify(rows));
  await t.press("Backspace");
  await t.settle();
  const found = await slash(t, "正文", null, "高亮");
  t.check(found.includes("提示块") && !found.includes("高亮块"), "\"/高亮\" finds 提示块 (Obsidian's callout)", JSON.stringify(found));
  await t.settle();
  t.check((await file()).startsWith("# 高亮\n\n> [!highlight|yellow] 💡\n> 一段重点。\n"), "its bytes as they were", await file());
  t.check((await cards(t)) === 0, "no card");
}

export async function folderConvertHighlight(t, context) {
  const { workbenchPost, waitFor } = context;
  const rich = GALLERY("周报", [
    '  <div class="doc-panel doc-highlight-yellow"><div class="doc-icon">💡</div><p>黄色的重点</p></div>',
    '  <div class="doc-panel"><p>没有图标的高亮块</p></div>',
  ].join("\n"));
  const folder = await makeFolder(t, context, "转换高亮", { "周报.html": rich });
  const md = path.join(folder.root, "周报.md");
  const html = path.join(folder.root, "周报.html");
  try {
    const convertRow = async (relative, target) => {
      await t.page.waitForSelector(docRow(folder, relative), { timeout: 10000 });
      const at = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, docRow(folder, relative));
      await t.page.mouse.click(at.x, at.y, { button: "right" });
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      await t.sleep(150);
      await pickIn(t, "转换为其他格式");
      await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 }).catch(() => {});
      await t.sleep(200);
      return pickIn(t, target);
    };
    t.check(await convertRow("周报.html", "Markdown"), "转换为 › Markdown");
    const done = await waitFor(t, async () => Boolean(await fs.readFile(md, "utf8").catch(() => null)), 10000);
    t.check(done && !(await t.page.$(".dialog")), "converted with no question: lossless", JSON.stringify(await dialogItems(t)));
    const written = await fs.readFile(md, "utf8").catch(() => "");
    t.check(written.includes("> [!highlight|yellow] 💡\n> 黄色的重点\n\n> [!highlight]\n> 没有图标的高亮块\n"), "written `> [!highlight|yellow] 💡` and `> [!highlight]`", written);
    const frame = await openInWorkbench(t, folder, "周报.md", "黄色的重点");
    t.check(Boolean(frame), "the .md opened");
    if (frame) {
      const drawn = await frame.evaluate(() => [...document.querySelectorAll("main .doc-panel")].map((panel) => [panel.className, panel.querySelector(":scope > .doc-icon")?.getAttribute("data-ge-icon") ?? null]));
      t.check(JSON.stringify(drawn) === JSON.stringify([["doc-panel doc-highlight-yellow", "💡"], ["doc-panel", null]]), "its page: the highlight blocks", JSON.stringify(drawn));
    }
    await closeAll(t);
    t.check(await convertRow("周报.md", "Gallery 文档"), "and back: 转换为 › Gallery 文档");
    const back = await waitFor(t, async () => /doc-panel doc-highlight-yellow/.test(await fs.readFile(html, "utf8").catch(() => "")), 10000);
    const again = await fs.readFile(html, "utf8").catch(() => "");
    t.check(back && /<div class="doc-panel doc-highlight-yellow"[^>]*>\s*<div class="doc-icon"[^>]*>💡<\/div>\s*<p[^>]*>黄色的重点<\/p>/.test(again) && /<div class="doc-panel"[^>]*>\s*<p[^>]*>没有图标的高亮块<\/p>/.test(again), "a Gallery document's highlight blocks again, its icon and color", again.slice(again.indexOf("<main"), again.indexOf("</main>")));
  } finally {
    await closeAll(t);
    await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
  }
}

// The one-line form (md-highlight's check: an Agent and an Obsidian user write a callout's title so).
const ONE_LINE = "# 一行\n\n> [!highlight|yellow] 💡 一行写完的高亮\n\n> [!highlight] 重点：没有图标\n> 第二行\n\n正文。\n";

export async function folderHighlightOneLine(t, context) {
  const { page } = t;
  if (SHOTS) await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
  const { file } = await openNote(t, context, ONE_LINE);
  const shown = await panels(t);
  const got = shown.panels.map((each) => [each.classes, each.icon, each.words.replace(/\s+/g, " ")]);
  const want = [["doc-panel doc-highlight-yellow", "💡", "一行写完的高亮"], ["doc-panel", null, "重点：没有图标 第二行"]];
  t.check(shown.quotes === 0 && JSON.stringify(got) === JSON.stringify(want), "the one-line form: highlight blocks, the words after the mark their first paragraph's", JSON.stringify({ got, want }));
  const first = await page.evaluate(() => [...document.querySelectorAll("main .doc-panel")].map((panel) => [...panel.children].find((child) => !child.matches(".doc-icon"))?.tagName ?? null));
  t.check(JSON.stringify(first) === JSON.stringify(["P", "P"]), "their words a paragraph, no marker shown", JSON.stringify(first));
  await shot(t, "one-line");
  await t.caret("一行写完的高亮", { where: "end" });
  await t.type("，改了");
  await t.settle();
  let expected = ONE_LINE.replace("一行写完的高亮", "一行写完的高亮，改了");
  t.check((await file()) === expected, "typed in: the one-line form kept", await file());
  // A paragraph put before it (Enter at its start): under the mark, its words on a line of their own.
  await t.caret("重点：没有图标", { where: "start" });
  await t.press("Enter");
  await t.settle();
  await t.caret("重点：没有图标", { where: "start" });
  await t.press("ArrowUp");
  await t.type("最前");
  await t.settle();
  expected = expected.replace("> [!highlight] 重点：没有图标\n", "> [!highlight]\n> 最前\n>\n> 重点：没有图标\n");
  t.check((await file()) === expected, "a paragraph before it: under the mark, the words on their own line", await file());
  t.check((await cards(t)) === 0, "no card");
}

const PASTED = '<div class="doc-panel doc-highlight-green"><div class="doc-icon">💡</div><p>粘贴的高亮</p></div>\n    <p>后面的段落</p>';

export async function folderHighlightVaultPaste(t, context) {
  const { pageOf } = context;
  const { page } = t;
  // Copied on a Gallery document: its highlight block (an emoji, green) and a paragraph, the page's own copy.
  await t.agentEdit(pageOf("复制来源", PASTED));
  await t.open();
  await t.caret("后面的段落");
  for (let press = 0; press < 4 && await page.evaluate(() => window.__gallerySelected().length) < 2; press++) await t.combo("Control", "a");
  const copied = await page.evaluate(() => {
    const transfer = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
    return Object.fromEntries([...transfer.types].map((type) => [type, transfer.getData(type)]));
  });
  t.check(Boolean(copied["application/x-gallery-blocks"]) && copied["application/x-gallery-blocks"].includes("粘贴的高亮"), "the Gallery document's blocks copied as the page's own", Object.keys(copied).join());
  const { file } = await openNote(t, context, "# 粘贴\n\n开头的一段。\n", { vault: true });
  await t.caret("开头的一段", { where: "end" });
  await t.press("Enter");
  await page.evaluate((types) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(types)) transfer.setData(type, value);
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, copied);
  await t.settle();
  const md = await file();
  t.check(md.includes("\n\n> [!highlight|green] 💡\n> 粘贴的高亮\n\n后面的段落\n"), "pasted into a vault: Obsidian's callout of type highlight, its emoji its title, its color its metadata", md);
  const shown = await page.evaluate(() => [...document.querySelectorAll("main blockquote[data-md-callout]")].map((quote) => [quote.getAttribute("data-md-callout"), quote.getAttribute("data-md-meta"), quote.querySelector(".doc-md-callout-label")?.textContent ?? null]));
  t.check(JSON.stringify(shown) === JSON.stringify([["highlight", "green", "💡"]]), "the page: that callout", JSON.stringify(shown));
  t.check((await cards(t)) === 0, "no card");
}

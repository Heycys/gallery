import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// New blocks' defaults (0.5.2's notes 6.3; docs/editor.md "New blocks' defaults", docs/workbench.md "Components"), the notes'
// acceptance as written, in the real browser:
//   「将提示块切换为 WARNING，下一次新建的提示块直接使用 WARNING。再主动选「无类型」，下一个提示块应保留矩形底色。」
//   「在 Gallery 原生文档里新建高亮块，打字前去掉图标并改成蓝色。接着在普通 Markdown 里新建高亮块，应当是蓝底、无图标。输入正文后再把这一块
//   改成红色，下一个仍是蓝底、无图标。关闭自动记忆并手动指定黄色和 💡 后，新建块采用黄色和 💡，已写好的块不变。」
// newBlockPrefs: a plain folder of a Gallery document and a Markdown file. On the Gallery document a 提示块 given Warning, a new
//   one from "/" of Warning; it given 无类型, the next new one of none (Gallery's fill, no title). A new highlight block, before
//   any words its icon taken away and its background made blue: the next one, on the Markdown file, blue with no icon (written
//   `> [!highlight|blue]`); words typed, it made red: the next one blue with no icon still. 设置 › 组件列表 › 内置块 shows what was
//   kept (无类型, blue, 无图标); 自动记忆新建偏好 switched off, yellow and 💡 set there by hand, and 代码块's 新建时显示标题 off and
//   提示块's Caution: a new highlight block yellow with 💡 (its color changed while new kept nothing now), a new code block of no
//   title row, a new 提示块 a Caution; the blocks written before as they were. GALLERY_NEW_BLOCKS_SHOTS=<folder> takes pictures of
//   the settings, light and dark.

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

const GALLERY = doc("新建", `  <p>开头一段。</p>
  <div class="doc-callout"><p>已有的提示。</p></div>
  <p>结尾一段。</p>
`);
const NOTE = "# 笔记\n\n第一段。\n";
const KEY = "gallery:preferences";
const SHOTS = process.env.GALLERY_NEW_BLOCKS_SHOTS ?? "";
async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

async function makeFolder(t, { openHome, workbenchPost }, files) {
  const root = path.join(await fs.mkdtemp(path.join(t.root, "new-blocks-")), "新建");
  await fs.mkdir(root, { recursive: true });
  for (const [relative, text] of Object.entries(files)) await fs.writeFile(path.join(root, relative), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const docOf = (relative) => t.page.evaluate(async ({ id, relative }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === relative)?.id ?? null, { id: folder.id, relative });
  const open = async (relative) => {
    await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${await docOf(relative)}.html`, { waitUntil: "load" });
    await t.ready();
  };
  return { root, folder, open, file: (relative) => fs.readFile(path.join(root, relative), "utf8") };
}

// "/" and `label` typed at the end of the empty paragraph after the block holding `text` (Enter there first), its row chosen.
async function slash(t, text, label) {
  const { page } = t;
  await t.caret(text, { where: "end" });
  await t.press("Enter");
  await t.type(`/${label}`); // (filtered: the row in view)
  await page.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
  await t.sleep(150);
  const row = await page.evaluateHandle((label) => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.getClientRects().length > 0 && node.querySelector(".ge-pop-label")?.textContent === label), label);
  if (!row.asElement()) throw new Error(`no ${label} in the "/" menu`);
  const box = await row.boundingBox();
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await t.sleep(300);
}
const kept = (t) => t.page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), KEY);
// The page's highlight blocks: each one's classes, its icon (null: none) and its words.
const panels = (t) => t.page.evaluate(() => [...document.querySelectorAll("main .doc-panel")].map((panel) => ({ classes: [...panel.classList].filter((name) => name.startsWith("doc-highlight-")).join(" "), icon: panel.querySelector(":scope > .doc-icon") ? (panel.querySelector(":scope > .doc-icon").getAttribute("data-ge-icon") ?? panel.querySelector(":scope > .doc-icon").textContent) : null, words: panel.textContent.trim() })));
const callouts = (t) => t.page.evaluate(() => [...document.querySelectorAll("main > .doc-callout")].map((node) => ({ type: node.getAttribute("data-callout"), words: node.textContent.trim(), title: getComputedStyle(node, "::before").content, fill: getComputedStyle(node).backgroundColor })));
const cards = (t) => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
// The caret into the paragraph of the highlight block with no words (the one just made).
const intoNewPanel = async (t) => {
  await t.page.evaluate(() => [...document.querySelectorAll("main .doc-panel")].find((panel) => !panel.textContent.trim()).scrollIntoView({ block: "center" }));
  const box = await t.page.evaluate(() => { const rect = [...document.querySelectorAll("main .doc-panel")].find((panel) => !panel.textContent.trim()).querySelector(":scope > p").getBoundingClientRect(); return { x: rect.left + 8, y: rect.top + rect.height / 2 }; });
  await t.page.mouse.click(box.x, box.y);
  await t.sleep(150);
};

export async function newBlockPrefs(t, context) {
  const { page } = t;
  const { openBlockMenu, pickInMenu, openHome, settingsMenu, waitFor } = context;
  const folder = await makeFolder(t, context, { "文档.html": GALLERY, "笔记.md": NOTE });
  const html = () => folder.file("文档.html");
  const md = () => folder.file("笔记.md");

  // ---- 提示块: Warning, then 无类型 ----
  await folder.open("文档.html");
  const fill = (await callouts(t))[0].fill; // of no type: Gallery's
  await openBlockMenu(t, "main > .doc-callout", { dy: 14 });
  await pickInMenu(t, "类型", "Warning");
  await t.settle();
  t.check((await kept(t)).newCallout === "warning", "Warning picked: kept as a new 提示块's type", JSON.stringify(await kept(t)));
  await slash(t, "开头一段", "提示块");
  await t.type("新的提示一");
  await t.settle();
  let shown = await callouts(t);
  t.check(shown.length === 2 && shown[0].type === "warning" && shown[0].words === "新的提示一" && shown[0].title === '"Warning"', "the next new 提示块 a Warning", JSON.stringify(shown));
  t.check(/<div class="doc-callout" data-callout="warning"[^>]*>\s*<p[^>]*>新的提示一<\/p>/.test(await html()), "written a Warning", await html());
  await openBlockMenu(t, "main > .doc-callout", { dy: 14 });
  const types = await pickInMenu(t, "类型", "无类型");
  t.check(types.current.join() === "Warning", "its 类型: Warning ticked", JSON.stringify(types));
  await t.settle();
  t.check((await kept(t)).newCallout === "", "无类型 picked: kept too", JSON.stringify(await kept(t)));
  await slash(t, "结尾一段", "提示块");
  await t.type("新的提示二");
  await t.settle();
  shown = await callouts(t);
  t.check(shown.length === 3 && shown[2].type === null && shown[2].words === "新的提示二" && shown[2].title === "none" && shown[2].fill === fill && fill !== "rgba(0, 0, 0, 0)", "the next one of no type: Gallery's fill, no title", JSON.stringify(shown));

  // ---- 高亮块 on the Gallery document: before any words, its icon taken away and its background blue ----
  await slash(t, "开头一段", "高亮块");
  let blocks = await panels(t);
  t.check(blocks.length === 1 && blocks[0].icon === "💡" && blocks[0].classes === "", "a new highlight block as ever: 💡, no color", JSON.stringify(blocks));
  await t.sleep(1500); // its first commit in (a Gallery document takes data-ge-new off what it wrote: what is new is the page's to know)
  await page.evaluate(() => document.querySelector("main .doc-panel > .doc-icon").scrollIntoView({ block: "center" }));
  await page.click("main .doc-panel > .doc-icon");
  await page.waitForSelector('.ge-picker [data-act="remove"]', { visible: true, timeout: 10000 });
  await t.sleep(200);
  await page.click('.ge-picker [data-act="remove"]');
  await t.settle();
  t.check((await kept(t)).newHighlightIcon === "", "its icon taken away while it has no words: kept as none", JSON.stringify(await kept(t)));
  await openBlockMenu(t, "main .doc-panel", { dy: 6 });
  await pickInMenu(t, "颜色", "蓝色背景");
  await t.settle();
  t.check((await kept(t)).newHighlightColor === "blue", "and blue: kept", JSON.stringify(await kept(t)));
  await intoNewPanel(t);
  await t.type("蓝色的重点");
  await t.settle();
  t.check(/<div class="doc-panel doc-highlight-blue"[^>]*>\s*<p[^>]*>蓝色的重点<\/p>\s*<\/div>/.test(await html()), "written blue, no icon", await html());
  t.check((await cards(t)) === 0, "no card");

  // ---- 高亮块 on the plain Markdown file: blue, no icon; red once it has words, the next blue still ----
  await folder.open("笔记.md");
  await slash(t, "第一段", "高亮块");
  blocks = await panels(t);
  t.check(blocks.length === 1 && blocks[0].classes === "doc-highlight-blue" && blocks[0].icon === null, "on the Markdown file: blue, no icon", JSON.stringify(blocks));
  await t.type("蓝底的正文");
  await t.settle();
  t.check((await md()) === `${NOTE}\n> [!highlight|blue]\n> 蓝底的正文\n`, "written `> [!highlight|blue]`, no icon", await md());
  await openBlockMenu(t, "main .doc-panel", { dy: 6 });
  await pickInMenu(t, "颜色", "红色背景");
  await t.settle();
  t.check((await md()) === `${NOTE}\n> [!highlight|red]\n> 蓝底的正文\n`, "made red", await md());
  t.check((await kept(t)).newHighlightColor === "blue", "with words in it: the default as it was", JSON.stringify(await kept(t)));
  await slash(t, "第一段", "高亮块");
  blocks = await panels(t);
  t.check(blocks.length === 2 && blocks[0].classes === "doc-highlight-blue" && blocks[0].icon === null && blocks[1].classes === "doc-highlight-red", "the next one blue, no icon still", JSON.stringify(blocks));
  await t.type("又一块");
  await t.settle();
  const mdWritten = `${NOTE}\n> [!highlight|blue]\n> 又一块\n\n> [!highlight|red]\n> 蓝底的正文\n`;
  t.check((await md()) === mdWritten, "written", await md());
  t.check((await cards(t)) === 0, "no card");

  // ---- 设置 › 组件列表 › 内置块: what was kept; 自动记忆 off, yellow and 💡 by hand, no code title, Caution ----
  await openHome(t);
  await settingsMenu(t, "组件列表");
  await page.waitForSelector(".comp-remember [role=switch]", { timeout: 5000 });
  const remember = () => page.evaluate(() => document.querySelector(".comp-remember [role=switch]").getAttribute("aria-checked"));
  t.check((await remember()) === "true" && (await page.evaluate(() => document.querySelector(".comp-remember .comp-toggle-name").textContent)) === "自动记忆新建偏好", "自动记忆新建偏好 first, on", await remember());
  const told = await page.evaluate(() => ({ hint: document.querySelectorAll(".comp-remember .comp-opt-hint").length, tip: document.querySelector(".comp-remember").getAttribute("data-tip") }));
  t.check(told.hint === 0 && told.tip === "开着时，新建的提示块沿用上次选的类型，高亮块沿用上次改的颜色和图标；关掉后按下面设的样式新建。", "what it does in a tip card on the line, no words under it (2026-12-21)", JSON.stringify(told));
  // Found by the settings' search.
  await page.click(".settings-search input");
  await page.keyboard.type("自动记忆");
  await t.press("Enter");
  t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.activeElement?.closest(".comp-remember"))), 3000), "the settings' search finds it: its switch focused", await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)));
  for (const id of ["callout", "highlight", "code"]) {
    await page.evaluate((id) => document.querySelector(`.comp-row[data-id="${id}"] .comp-head`).click(), id);
    await page.waitForSelector(`.comp-row[data-id="${id}"] .comp-detail`, { timeout: 3000 });
  }
  const settings = () => page.evaluate(() => ({
    callout: document.querySelector('.comp-row[data-id="callout"] .comp-new-select')?.getAttribute("data-value"),
    calloutWords: document.querySelector('.comp-row[data-id="callout"] .comp-new-select')?.textContent,
    color: document.querySelector('.comp-row[data-id="highlight"] .comp-swatch[aria-pressed="true"]')?.getAttribute("data-color"),
    icon: document.querySelector('.comp-row[data-id="highlight"] .comp-new-icon')?.getAttribute("data-value"),
    title: document.querySelector('.comp-row[data-id="code"] .comp-detail [role=switch]')?.getAttribute("aria-checked"),
    menu: document.querySelector('.comp-row[data-id="code"] .comp-line [role=switch]')?.getAttribute("aria-checked"),
  }));
  await page.evaluate(() => document.querySelector(".comp-remember").scrollIntoView({ block: "start" }));
  await shot(t, "settings-kept");
  let now = await settings();
  t.check(now.callout === "" && now.calloutWords === "无类型" && now.color === "blue" && now.icon === "" && now.title === "true" && now.menu === "true", "设置 shows what was kept: 无类型, blue, no icon; a code block's title on", JSON.stringify(now));
  await page.click(".comp-remember [role=switch]");
  await waitFor(t, async () => (await remember()) === "false", 3000);
  await page.click('.comp-row[data-id="highlight"] .comp-swatch[data-color="yellow"]');
  await page.click('.comp-row[data-id="highlight"] .comp-new-icon');
  t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector(".icon-picker-frame.open.over-dialog"))), 10000), "the icon picker opens over the settings");
  const frame = page.frames().find((each) => each.url().includes("/__gallery/edit/icon-picker"));
  await frame.waitForSelector(".ge-picker-cell[data-emoji]", { timeout: 10000 });
  const tabs = await frame.evaluate(() => [...document.querySelectorAll(".ge-picker-tab")].map((tab) => tab.textContent));
  t.check(JSON.stringify(tabs) === '["表情符号","图标"]', "emoji and icons (no picture of a document's)", JSON.stringify(tabs));
  await frame.evaluate(() => { const input = document.querySelector(".ge-picker input"); input.value = "💡"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await frame.waitForSelector('.ge-picker-cell[data-emoji="💡"]', { timeout: 5000 });
  await frame.evaluate(() => document.querySelector('.ge-picker-cell[data-emoji="💡"]').click());
  await waitFor(t, () => page.evaluate(() => !document.querySelector(".icon-picker-frame.open")), 5000);
  await page.click('.comp-row[data-id="code"] .comp-detail [role=switch]');
  await page.click('.comp-row[data-id="callout"] .comp-new-select');
  await page.waitForSelector(".menu .menu-item", { timeout: 3000 });
  const offered = await page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item .mi-label")].map((node) => node.textContent));
  t.check(JSON.stringify(offered) === JSON.stringify(["无类型", "Note", "Tip", "Important", "Warning", "Caution"]), "提示块's menu: 无类型 and GitHub's five (Gallery's menu card)", JSON.stringify(offered));
  await page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "Caution").click());
  await t.sleep(300);
  await shot(t, "settings-set");
  now = await settings();
  const stored = await kept(t);
  t.check(now.callout === "caution" && now.color === "yellow" && now.icon === "💡" && now.title === "false" && now.menu === "true", "set by hand: Caution, yellow, 💡, no title row (the menu switch as it was)", JSON.stringify(now));
  t.check(stored.rememberNewBlocks === false && stored.newCallout === "caution" && stored.newHighlightColor === "yellow" && stored.newHighlightIcon === "💡" && stored.newCodeTitle === false, "kept as preferences", JSON.stringify(stored));
  await page.keyboard.press("Escape");

  // ---- the Gallery document again: yellow and 💡, its color changed while new keeping nothing now; no title row; Caution ----
  const before = await html();
  await folder.open("文档.html");
  const byWords = (list, words) => list.find((each) => each.words === words);
  await slash(t, "开头一段", "高亮块");
  blocks = await panels(t);
  t.check(blocks.length === 2 && byWords(blocks, "")?.classes === "doc-highlight-yellow" && byWords(blocks, "")?.icon === "💡" && byWords(blocks, "蓝色的重点")?.classes === "doc-highlight-blue" && byWords(blocks, "蓝色的重点")?.icon === null, "a new highlight block yellow with 💡; the one written before as it was", JSON.stringify(blocks));
  await openBlockMenu(t, "main .doc-panel", { dy: 6 });
  await pickInMenu(t, "颜色", "绿色背景");
  await t.settle();
  t.check((await kept(t)).newHighlightColor === "yellow", "自动记忆 off: green on a new one keeps nothing", JSON.stringify(await kept(t)));
  await intoNewPanel(t);
  await t.type("黄色的");
  await t.settle();
  t.check(byWords(await panels(t), "黄色的")?.classes === "doc-highlight-green", "that one green", JSON.stringify(await panels(t)));
  await slash(t, "开头一段", "高亮块");
  blocks = await panels(t);
  t.check(blocks.length === 3 && byWords(blocks, "")?.classes === "doc-highlight-yellow" && byWords(blocks, "")?.icon === "💡", "the next one yellow with 💡 still", JSON.stringify(blocks));
  await t.type("第三块");
  await t.settle();
  await slash(t, "结尾一段", "代码块");
  t.check(await page.evaluate(() => Boolean(document.querySelector("main .doc-code.doc-code--notitle"))), "a new code block with no title row");
  await t.type("let a = 1;");
  await t.settle();
  await slash(t, "结尾一段", "提示块");
  await t.type("新的提示三");
  await t.settle();
  shown = await callouts(t);
  t.check(shown.some((each) => each.type === "caution" && each.words === "新的提示三"), "a new 提示块 a Caution", JSON.stringify(shown));
  const after = await html();
  // The lines of the blocks written before, as they were; the new ones as set.
  const lineOf = (text, words) => text.split("\n").find((line) => line.includes(words)) ?? null;
  const same = ["已有的提示", "新的提示一", "新的提示二", "蓝色的重点"].map((words) => [words, lineOf(before, words), lineOf(after, words)]);
  t.check(same.every(([, was, is]) => was !== null && was === is), "the blocks written before as they were", JSON.stringify(same));
  t.check(/<div class="doc-panel doc-highlight-yellow"[^>]*>\s*<div class="doc-icon"[^>]*>💡<\/div>/.test(after) && /<div class="doc-code[^"]*doc-code--notitle/.test(after) && /<div class="doc-callout" data-callout="caution"[^>]*>\s*<p[^>]*>新的提示三<\/p>/.test(after), "the new ones written as set", after);
  t.check((await md()) === mdWritten, "the Markdown file as it was", await md());
  t.check((await cards(t)) === 0, "no card");
}

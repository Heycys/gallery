import fs from "node:fs/promises";
import path from "node:path";
import { dragAlong, openFile, selectWords } from "./format-bar-order.mjs";

// The icons of the types a block can be turned into, at the top of a block's menu and beside the format bar (docs/editor.md
// "The order of the types' icons"; the user's 2026-12-22: 去掉H5H6按钮…图标按钮都可以拖拽自定义位置，那么这里的建议统一也可以).
// typeGridHandle, typeGridDrag, typeGridShared, typeGridShots: below, each before its function.

const SHOTS = process.env.GALLERY_TYPE_GRID_SHOTS ?? "";
const MARKDOWN = "# 图标试验\n\n第一段的话，选中这几个字看格式条。\n\n第二段的话，后面还有字。\n\n第三段的话。\n\n##### 五级标题\n\n- 列表一\n- 列表二\n\n尾段。\n";
const GALLERY = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="gallery:format" content="1">
<title>图标试验</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">图标试验</h1></header>
  <p>第一段的话，选中这几个字看格式条。</p>
  <p>第二段的话，后面还有字。</p>
  <p>第三段的话。</p>
</main>
</body>
</html>
`;
const POP = ".ge-pop";
const SUB = ".ge-format:not(.ge-cell-bar):not([hidden]) .ge-format-sub:not([hidden])";
const MD = ["文本", "标题 1", "标题 2", "标题 3", "标题 4", "符号列表", "编号列表", "待办事项", "折叠列表", "高亮块", "提示块", "引用块", "代码块", "公式块"];

// A file of its own opened, the reader's order of the icons the default first (`fresh`).
async function open(t, context, dir, name, text, { fresh = true } = {}) {
  if (fresh) {
    await context.openHome(t);
    await t.page.evaluate(() => {
      const kept = JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}");
      delete kept.blockTypeOrder;
      delete kept.blockTypeOrderMarkdown;
      localStorage.setItem("gallery:preferences", JSON.stringify(kept));
    });
  }
  return openFile(t, context, dir, name, text);
}
const kept = (t, key) => t.page.evaluate((key) => JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}")[key] ?? null, key);

// The grid of a card (`root`): its icons' names in order, the one marked, the one with the keys on it, the one drawn as an
// empty place, and what a drag has on the page.
const gridNow = (page, root = POP) => page.evaluate((root) => {
  const grid = document.querySelector(`${root} .ge-types`);
  if (!grid) return null;
  const name = (node) => node?.getAttribute("aria-label") ?? null;
  const main = (cell) => (cell.matches(".ge-type") ? cell : cell.querySelector(".ge-type"));
  const place = grid.querySelector("[data-ge-place]");
  const ghost = document.querySelector(".ge-type-ghost");
  return {
    names: [...grid.children].map((cell) => name(main(cell))),
    marked: name(grid.querySelector('[aria-current="true"]')), active: name(grid.querySelector("[data-active]")),
    place: place ? name(main(place)) : null, ghost: Boolean(ghost), away: Boolean(ghost?.hasAttribute("data-away")),
    dragging: document.documentElement.hasAttribute("data-ge-type-drag"), cursor: getComputedStyle(grid).cursor,
  };
}, root);
// Where place `at` of the grid is; where the icon called `label` is.
const placeAt = (t, at, root = POP) => t.page.evaluate((at, root) => {
  const grid = document.querySelector(`${root} .ge-types`);
  const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
  const box = grid.getBoundingClientRect();
  const left = box.left + (box.width - (columns * 36 - 4)) / 2;
  return { x: left + (at % columns) * 36 + 16, y: box.top + (parseFloat(getComputedStyle(grid).paddingTop) || 0) + Math.floor(at / columns) * 32 + 14 };
}, at, root);
const iconAt = (t, label, root = POP) => t.page.evaluate((label, root) => {
  const rect = document.querySelector(`${root} .ge-type[aria-label="${label}"]`).getBoundingClientRect();
  return { x: rect.left + 12, y: rect.top + 12 };
}, label, root);
const blockOf = (t, text) => t.page.evaluate((text) => [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes(text))?.localName ?? null, text);
const to = (names, label, at) => { const rest = names.filter((name) => name !== label); rest.splice(at, 0, label); return rest; };

// The menu of the block holding `text`, by its handle, the pointer then on nothing of it.
async function menuOf(t, context, text) {
  await t.page.keyboard.press("Escape");
  await t.sleep(120);
  await t.page.evaluate((text) => {
    document.querySelector("[data-test-block]")?.removeAttribute("data-test-block");
    [...document.querySelectorAll("main [data-ge-unit], main [data-ge-new]")].filter((node) => node.textContent.includes(text)).at(-1).setAttribute("data-test-block", "");
  }, text);
  return context.openBlockMenu(t, "[data-test-block]", { dy: 12 });
}

// typeGridHandle: a Markdown page's handle offers no 标题 5 and 标题 6 (去掉H5H6按钮): not in the grid of its menu (the grid's order
// as it ships else), nor in 在下方新建, listed or searched ("h5"); a 标题 5 there has its menu, the grid with none marked, and
// turns into another type from it. "/", "##### " and the format bar's 转换为 have them as before.
export async function typeGridHandle(t, context) {
  const { page } = t;
  await page.setViewport({ width: 1280, height: 860 });
  const file = await open(t, context, "types-handle", "图标.md", MARKDOWN);
  await menuOf(t, context, "第二段的话");
  t.check((await gridNow(page)).names.join() === MD.join(), "the handle's grid: 标题 1 to 4, no 标题 5 or 标题 6, the rest as it was", JSON.stringify(await gridNow(page)));

  // 在下方新建's blocks, and its search.
  const row = await page.evaluate(() => { const box = [...document.querySelectorAll(".ge-pop-row")].find((node) => node.textContent.startsWith("在下方新建")).getBoundingClientRect(); return { x: box.left + 20, y: box.top + 14 }; });
  await page.mouse.move(row.x, row.y, { steps: 3 });
  await page.waitForFunction(() => document.querySelectorAll(".ge-pop").length === 2, { timeout: 3000, polling: 50 });
  const listed = () => page.evaluate(() => [...document.querySelectorAll(".ge-pop")[1].querySelectorAll(".ge-pop-label")].map((node) => node.textContent));
  const below = await listed();
  t.check(below.includes("标题 4") && !below.some((name) => /标题 [56]/.test(name)), "在下方新建: no 标题 5 or 标题 6", JSON.stringify(below));
  await page.keyboard.type("h5");
  await t.sleep(250);
  t.check((await listed()).every((name) => !/标题 [56]/.test(name)), "nor found there", JSON.stringify(await listed()));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await t.sleep(150);

  // A 标题 5: its menu, none marked; turned from it.
  await menuOf(t, context, "五级标题");
  const own = await gridNow(page);
  t.check(own.names.join() === MD.join() && own.marked === null, "a 标题 5's menu: the same icons, none marked", JSON.stringify(own));
  await context.clickControl(t, `${POP} .ge-type[aria-label="标题 2"]`);
  await t.settle();
  t.check((await file.read()).includes("\n## 五级标题\n"), "turned into 标题 2 from it", await file.read());

  // "/" and "###### " make them; the format bar's 转换为 offers them.
  await t.caret("第三段的话", { where: "end" });
  await t.type("/h5");
  await page.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
  t.check((await page.evaluate(() => document.querySelector(".ge-pop-row .ge-pop-label").textContent)) === "标题 5", "\"/\" finds 标题 5");
  await t.press("Escape");
  await t.press("Backspace", 3);
  await selectWords(t, "第一段的话", "选中这几个字");
  await openTypes(t);
  const bar = await gridNow(page, SUB);
  t.check(bar.names.includes("标题 5") && bar.names.includes("标题 6"), "the format bar's 转换为: 标题 5 and 标题 6 as before", JSON.stringify(bar.names));
  await t.press("Escape");
  await t.caret("尾段", { where: "start" });
  await t.type("###### ");
  await t.settle();
  t.check((await file.read()).endsWith("###### 尾段。\n"), "\"###### \" makes a 标题 6", await file.read());
}

// The format bar's types beside it, opened by a click on its type row.
async function openTypes(t) {
  const at = await t.page.evaluate(() => { const box = document.querySelector(".ge-format:not(.ge-cell-bar):not([hidden]) .ge-format-turn").getBoundingClientRect(); return { x: box.left + 40, y: box.top + 14 }; });
  await t.page.mouse.click(at.x, at.y);
  await t.page.waitForSelector(`${SUB} .ge-type`, { visible: true, timeout: 5000 });
  await t.sleep(250);
}

// typeGridDrag: an icon of the handle's grid pressed and moved past a few pixels is dragged (moved two pixels it is a click:
// the block turned); while it is, its place shows empty where it would land and the others give way, its copy under the
// pointer, the hand closed, no tooltip; let go it stays there, the block as it was, the menu still open, the keys going by the
// new order (↓ to the first, → along it, Enter turning the block). Esc gives it up, the menu open, and the pointer moved on
// lifts nothing again; let go far from the grid nothing moves; the page scrolled by the wheel meanwhile closes the menu and
// takes the drag with it. 文本 goes with 小字 in its corner, pressed on either (a Gallery document), which turns nothing. Under
// reduced motion the places change at once. No words on the card say so, and nothing there puts the default back.
export async function typeGridDrag(t, context) {
  const { page } = t;
  await page.setViewport({ width: 1280, height: 860 });
  const file = await open(t, context, "types-drag", "图标.md", MARKDOWN);
  const rows = () => page.evaluate(() => [...document.querySelectorAll(".ge-pop")][0].textContent);
  await menuOf(t, context, "第二段的话");
  const words = await rows();

  // Moved two pixels: a click.
  const quote = await iconAt(t, "引用块");
  await page.mouse.move(quote.x, quote.y, { steps: 2 });
  await page.mouse.down();
  await page.mouse.move(quote.x + 2, quote.y + 1);
  await page.mouse.up();
  await t.settle();
  t.check((await file.read()).includes("> 第二段的话") && !(await page.$(POP)) && (await kept(t, "blockTypeOrderMarkdown")) === null, "pressed and moved two pixels: a click, the block turned, nothing kept", await file.read());
  await t.combo("Control", "z");
  await t.settle();
  const original = await file.read();

  // 代码块 to the first place.
  await menuOf(t, context, "第二段的话");
  const before = await iconAt(t, "文本");
  await dragAlong(t, await iconAt(t, "代码块"), [await placeAt(t, 0), 320], { drop: false });
  const mid = await gridNow(page);
  const after = await iconAt(t, "文本");
  t.check(mid.place === "代码块" && mid.names.join() === to(MD, "代码块", 0).join() && mid.ghost && !mid.away && mid.dragging && mid.cursor === "grabbing", "dragged: its place empty where it would land, a copy under the pointer, the hand closed", JSON.stringify(mid));
  t.check(Math.abs(after.x - before.x - 36) < 1, "文本 given way, one place on", JSON.stringify({ before, after }));
  t.check(!(await page.$(".ge-tip")), "no tooltip meanwhile");
  await page.mouse.up();
  await t.sleep(450);
  const first = await gridNow(page);
  t.check(first.names.join() === to(MD, "代码块", 0).join() && first.place === null && !first.ghost && !first.dragging, "let go: first, the others after it as they were", JSON.stringify(first));
  t.check((await file.read()) === original && (await blockOf(t, "第二段的话")) === "p" && first.marked === "文本", "the click after it turns nothing", await file.read());
  t.check((await kept(t, "blockTypeOrderMarkdown"))?.startsWith("code,paragraph,heading1,heading2,heading3,heading4,heading5,heading6,bullets"), "kept as the reader's order, 标题 5 and 6 where they were in it", String(await kept(t, "blockTypeOrderMarkdown")));
  t.check((await rows()) === words, "nothing more on the card: no words, no way back to the default", await rows());

  // The keys go by it.
  await page.mouse.move(6, 700, { steps: 3 });
  await t.sleep(200);
  await t.press("ArrowDown");
  const keys = [(await gridNow(page)).active];
  await t.press("ArrowRight");
  keys.push((await gridNow(page)).active);
  await t.press("ArrowDown");
  keys.push((await gridNow(page)).active);
  t.check(keys.join() === "代码块,文本,符号列表", "↓ to 代码块, → to 文本, ↓ the icon below it", keys.join());
  await t.press("Enter");
  await t.settle();
  t.check((await file.read()).includes("- 第二段的话"), "Enter turns the block into it", await file.read());
  await t.combo("Control", "z");
  await t.settle();

  // Esc: given up; the pointer moved on lifts nothing; the menu there still, Esc again closing it.
  await menuOf(t, context, "第二段的话");
  const now = (await gridNow(page)).names.join();
  await dragAlong(t, await iconAt(t, "标题 2"), [await placeAt(t, 9), 200], { drop: false });
  await page.keyboard.press("Escape");
  await t.sleep(60);
  const at = await placeAt(t, 7);
  await page.mouse.move(at.x, at.y, { steps: 6 });
  await t.sleep(320);
  const given = await gridNow(page);
  t.check(given?.names.join() === now && !given.ghost && !given.dragging && given.place === null, "Esc: back as it was, nothing lifted again, the menu open", JSON.stringify(given));
  await page.mouse.up();
  await t.sleep(200);
  t.check((await gridNow(page))?.names.join() === now && (await file.read()) === original, "the pointer let go then does nothing", await file.read());
  await page.keyboard.press("Escape");
  await t.sleep(200);
  t.check(!(await page.$(POP)), "Esc again closes the menu");

  // Far from the grid: nothing moves.
  await menuOf(t, context, "第二段的话");
  const heading = await iconAt(t, "标题 2");
  await dragAlong(t, heading, [await placeAt(t, 9), 200, { x: heading.x + 420, y: heading.y + 60 }, 300], { drop: false });
  const far = await gridNow(page);
  t.check(far.away && far.names.join() === now && far.place === "标题 2", "far from the grid: its copy dimmed, its place back where it was", JSON.stringify(far));
  await page.mouse.up();
  await t.sleep(450);
  const left = await gridNow(page);
  t.check(left?.names.join() === now && !left.ghost && left.place === null, "let go there: nothing moved, the menu open", JSON.stringify(left));

  // The wheel turned over the page meanwhile: the menu goes, and the drag.
  await page.evaluate(() => document.querySelector("main").insertAdjacentHTML("beforeend", '<div data-doc-dev style="height: 3000px"></div>'));
  await dragAlong(t, await iconAt(t, "标题 2"), [await placeAt(t, 9), 200], { drop: false });
  await page.evaluate(() => scrollBy(0, 60));
  await t.sleep(300);
  const gone = await page.evaluate(() => ({ menu: Boolean(document.querySelector(".ge-pop")), ghost: Boolean(document.querySelector(".ge-type-ghost")), dragging: document.documentElement.hasAttribute("data-ge-type-drag") }));
  t.check(!gone.menu && !gone.ghost && !gone.dragging, "the page scrolled: the menu gone, the drag with it", JSON.stringify(gone));
  await page.mouse.up();
  await t.sleep(200);
  t.check((await kept(t, "blockTypeOrderMarkdown")).startsWith("code,paragraph,heading1,heading2,"), "nothing kept of it");

  // 小字 in 文本's corner: pressed on it, 文本 goes, the two together; nothing turned.
  const gallery = await open(t, context, "types-drag-gallery", "图标.html", GALLERY);
  const saved = await gallery.read();
  await menuOf(t, context, "第二段的话");
  const corner = () => page.evaluate(() => { const box = document.querySelector(".ge-pop .ge-type-corner").getBoundingClientRect(); return { x: box.right - 4, y: box.bottom - 4 }; });
  await dragAlong(t, await corner(), [async () => { const place = await placeAt(t, 3); return { x: place.x + 12, y: place.y + 10 }; }, 250]);
  const moved = await page.evaluate(() => { const pair = document.querySelector(".ge-pop .ge-type-pair"); return { at: [...pair.parentElement.children].indexOf(pair), names: [...pair.children].map((node) => node.getAttribute("aria-label")).join() }; });
  t.check(moved.at === 3 && moved.names === "文本,小字", "dragged by its corner: 文本 and 小字 together", JSON.stringify(moved));
  t.check((await gallery.read()) === saved && (await blockOf(t, "第二段的话")) === "p", "the block as it was");
  await page.mouse.move(6, 700);
  const small = await corner();
  await page.mouse.click(small.x, small.y);
  await t.settle();
  t.check((await gallery.read()).includes('class="doc-note"'), "a click on the corner there: 小字", await gallery.read());
  await t.combo("Control", "z");
  await t.settle();

  // Reduced motion: at once.
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await menuOf(t, context, "第二段的话");
  await dragAlong(t, await iconAt(t, "公式块"), [await placeAt(t, 0)], { drop: false });
  const styled = await page.evaluate(() => document.querySelectorAll('.ge-types [style*="transform"], .ge-types[style*="transform"]').length);
  await page.mouse.up();
  const placed = await gridNow(page);
  t.check(styled === 0 && placed.names[0] === "公式块" && !placed.ghost && placed.place === null, "reduced motion: nothing slides, let go it is there", JSON.stringify({ styled, placed }));
  await page.emulateMediaFeatures([]);
}

// typeGridShared: one order for the handle's grid and the format bar's 转换为, dragged in either: 代码块 first in the one stands
// first in the other, 标题 6 dragged first there leaves the handle's (which has none) as it was; several blocks selected show
// what they have of it, and one dragged there goes no further among those it does not show. The page opened again, another
// Markdown document, the same order; a Gallery document its own. Another window's change is followed
// by the types open beside the bar. What cannot be read is the default.
export async function typeGridShared(t, context) {
  const { page } = t;
  await page.setViewport({ width: 1280, height: 860 });
  const file = await open(t, context, "types-shared", "图标.md", MARKDOWN);
  await fs.writeFile(path.join(path.dirname(file.file), "另一篇.md"), MARKDOWN);
  const read = () => kept(t, "blockTypeOrderMarkdown");
  await menuOf(t, context, "第二段的话");
  await dragAlong(t, await iconAt(t, "代码块"), [await placeAt(t, 0), 250]);
  await page.keyboard.press("Escape");
  await selectWords(t, "第一段的话", "选中这几个字");
  await openTypes(t);
  const shown = await gridNow(page, SUB);
  const all = [...MD.slice(0, 5), "标题 5", "标题 6", ...MD.slice(5)];
  t.check(shown.names.join() === to(all, "代码块", 0).join(), "the format bar's 转换为: the same order", JSON.stringify(shown.names));
  await dragAlong(t, await iconAt(t, "标题 6", SUB), [await placeAt(t, 0, SUB), 300]);
  const there = await gridNow(page, SUB);
  t.check(there?.names.join() === to(to(all, "代码块", 0), "标题 6", 0).join() && !there.ghost && (await page.evaluate(() => getSelection().toString())) === "选中这几个字", "dragged there too: 标题 6 first, the words still selected", JSON.stringify(there));
  t.check((await read()).startsWith("heading6,code,paragraph"), "kept", String(await read()));
  t.check((await file.read()) === MARKDOWN, "the file as it was");
  await page.mouse.move(6, 700, { steps: 3 });
  await page.waitForFunction((SUB) => !document.querySelector(SUB), { timeout: 3000 }, SUB);
  await t.press("Escape");
  await menuOf(t, context, "第二段的话");
  t.check((await gridNow(page)).names.join() === to(MD, "代码块", 0).join(), "the handle's: as it was, no 标题 6 there", JSON.stringify((await gridNow(page)).names));
  await page.keyboard.press("Escape");

  // Several blocks: what they can all be turned into, in the same order.
  await page.evaluate(() => localStorage.setItem("gallery:preferences", JSON.stringify({ ...JSON.parse(localStorage.getItem("gallery:preferences")), blockTypeOrderMarkdown: "" })));
  await menuOf(t, context, "列表一");
  await page.keyboard.press("Escape");
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.up("Shift");
  const several = await context.openBlockMenu(t, ":selected", { dy: 12 });
  const group = (await gridNow(page)).names;
  t.check(await page.evaluate(() => document.querySelector(".ge-pop-title")?.textContent.startsWith("已选中") ?? false), "several blocks' menu", JSON.stringify(several.map((row) => row.text)));
  t.check(group.join() === MD.filter((name) => group.includes(name)).join() && !group.some((name) => /标题 [56]/.test(name)), "several blocks: what they have of it, in its order, no 标题 5 or 6", JSON.stringify(group));
  await dragAlong(t, await iconAt(t, group[0]), [await placeAt(t, 1), 250]);
  t.check((await gridNow(page)).names.join() === to(group, group[0], 1).join(), "dragged there past the next one", JSON.stringify((await gridNow(page)).names));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const swapped = to(MD, group[0], MD.indexOf(group[1]));
  await menuOf(t, context, "第二段的话");
  t.check((await gridNow(page)).names.join() === swapped.join(), "one block's: after that one, the others as they were", JSON.stringify((await gridNow(page)).names));
  await page.keyboard.press("Escape");

  // Opened again; another Markdown document; a Gallery document its own.
  await page.reload({ waitUntil: "load" });
  await t.ready();
  await menuOf(t, context, "第二段的话");
  t.check((await gridNow(page)).names.join() === swapped.join(), "the page opened again: the order kept", JSON.stringify((await gridNow(page)).names));
  const other = await page.evaluate(async () => {
    const [, id] = /\/~([^/]+)\//.exec(location.pathname);
    return (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "另一篇.md")?.id ?? null;
  });
  const address = file.address.replace(/[^/]+\.html$/, `${other}.html`);
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  await menuOf(t, context, "第二段的话");
  t.check((await gridNow(page)).names.join() === swapped.join(), "another Markdown document: the same", JSON.stringify((await gridNow(page)).names));

  // Another window drags one: the types open beside the bar here follow (a block's menu closes as its window loses the
  // focus), and the menu opened then has it, its keys too.
  await page.keyboard.press("Escape");
  const second = await page.browserContext().newPage();
  const say = (text) => second.evaluate((text) => localStorage.setItem("gallery:preferences", JSON.stringify({ ...JSON.parse(localStorage.getItem("gallery:preferences")), blockTypeOrderMarkdown: text })), text);
  try {
    await second.goto(`${new URL(t.home()).origin}/__gallery/no-such-page`, { waitUntil: "load" }).catch(() => {});
    await page.bringToFront();
    await selectWords(t, "第一段的话", "选中这几个字");
    await openTypes(t);
    await say("math,gone,paragraph,math");
    const shownFirst = async (name) => (await gridNow(page, SUB))?.names[0] === name;
    const followed = await context.waitFor(t, () => shownFirst("公式块"), 5000);
    t.check(followed && (await gridNow(page, SUB)).names.join() === to(all, "公式块", 0).join(), "an order kept by another window (a type it does not know, one twice, the rest missing): the types open here follow", JSON.stringify(await gridNow(page, SUB)));
    await page.mouse.move(6, 700, { steps: 3 });
    await t.press("Escape");
    await menuOf(t, context, "第二段的话");
    await page.mouse.move(6, 700);
    await t.press("ArrowDown");
    const opened = await gridNow(page);
    t.check(opened.names.join() === to(MD, "公式块", 0).join() && opened.active === "公式块", "a menu opened then has it, its keys too", JSON.stringify(opened));
    await page.keyboard.press("Escape");
    await say("不认识,的字");
    await t.sleep(200);
    await menuOf(t, context, "第二段的话");
    t.check((await gridNow(page)).names.join() === MD.join(), "words it cannot read: the default", JSON.stringify(await gridNow(page)));
  } finally {
    await second.close().catch(() => {});
  }
  await page.keyboard.press("Escape");

  await openFile(t, context, "types-shared-gallery", "图标.html", GALLERY, { fresh: false });
  await menuOf(t, context, "第二段的话");
  const own = (await gridNow(page)).names;
  t.check(own.slice(0, 5).join() === "文本,标题 1,标题 2,标题 3,标题 4" && !own.includes("标题 5"), "a Gallery document: its own order, the default", JSON.stringify(own));
  await dragAlong(t, await iconAt(t, "标题 4"), [await placeAt(t, 1), 250]);
  t.check((await gridNow(page)).names.slice(0, 3).join() === "文本,标题 4,标题 1" && (await kept(t, "blockTypeOrder"))?.startsWith("paragraph,heading4,heading1") && (await read()) === "不认识,的字", "dragged there: kept as its own", JSON.stringify([(await gridNow(page)).names, await kept(t, "blockTypeOrder"), await read()]));
}

// typeGridShots (GALLERY_TYPE_GRID_SHOTS=<folder>, GALLERY_TYPE_GRID_NAME=<a name before each file's>): the handle's menu of a
// Markdown page and of a Gallery document, a 标题 5's, one held over another place and one dragged far, and the format bar's
// types, light and dark, at the screen scales 1.25 and 2.25.
export async function typeGridShots(t, context) {
  if (!SHOTS) return;
  const { page } = t;
  const prefix = process.env.GALLERY_TYPE_GRID_NAME ?? "";
  await fs.mkdir(SHOTS, { recursive: true });
  const shoot = async (name, scale) => {
    for (const scheme of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(350);
      const clip = await page.evaluate(() => {
        const rects = [...document.querySelectorAll(".ge-pop, .ge-type-ghost, .ge-format:not(.ge-cell-bar):not([hidden]) :is(.ge-format-box, .ge-format-sub:not([hidden]))")].filter((node) => node.getClientRects().length > 0).map((node) => node.getBoundingClientRect());
        const [left, top] = [Math.max(0, Math.min(...rects.map((rect) => rect.left)) - 28), Math.max(0, Math.min(...rects.map((rect) => rect.top)) - 28)];
        return { x: left, y: top, width: Math.min(innerWidth, Math.max(...rects.map((rect) => rect.right)) + 28) - left, height: Math.min(innerHeight, Math.max(...rects.map((rect) => rect.bottom)) + 28) - top };
      });
      await page.screenshot({ path: path.join(SHOTS, `${prefix}${name}-${scale}-${scheme}.png`), clip, captureBeyondViewport: false });
    }
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  };
  for (const scale of [1.25, 2.25]) {
    await page.setViewport({ width: 1180, height: 800, deviceScaleFactor: scale });
    await open(t, context, `types-shots-${scale}`, "图标.md", MARKDOWN);
    await menuOf(t, context, "第二段的话");
    await page.mouse.move(1000, 760);
    await t.sleep(300);
    await shoot("markdown-menu", scale);
    await dragAlong(t, await iconAt(t, "代码块"), [async () => { const place = await placeAt(t, 1); return { x: place.x + 5, y: place.y + 9 }; }, 350], { drop: false });
    await shoot("markdown-held", scale);
    const away = await placeAt(t, 1);
    await page.mouse.move(away.x + 190, away.y + 30, { steps: 6 });
    await t.sleep(350);
    await shoot("markdown-far", scale);
    await page.mouse.move(away.x, away.y, { steps: 6 });
    await page.mouse.up();
    await t.sleep(450);
    await page.mouse.move(1000, 760);
    await t.sleep(300);
    await shoot("markdown-moved", scale);
    await page.keyboard.press("Escape");
    await menuOf(t, context, "五级标题");
    await page.mouse.move(1000, 760);
    await t.sleep(300);
    await shoot("markdown-h5", scale);
    await page.keyboard.press("Escape");
    await selectWords(t, "第一段的话", "选中这几个字");
    await openTypes(t);
    await shoot("markdown-bar", scale);
    await open(t, context, `types-shots-gallery-${scale}`, "图标.html", GALLERY);
    await menuOf(t, context, "第二段的话");
    await page.mouse.move(1000, 760);
    await t.sleep(300);
    await shoot("gallery-menu", scale);
    await dragAlong(t, await iconAt(t, "文本"), [async () => { const place = await placeAt(t, 7); return { x: place.x + 5, y: place.y + 9 }; }, 350], { drop: false });
    await shoot("gallery-held", scale);
    await page.keyboard.press("Escape");
    await page.mouse.up();
  }
}

import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { middleOf, selectWords } from "./format-bar-order.mjs";

// S5 of the Obsidian alignment (ob-marks; docs/folders.md "Obsidian's highlights"), in a real browser. folderObsidianMarks: a vault's
// Markdown page draws ==高亮== as a highlight (its == hidden, Obsidian's yellow at 30% in oklch, square, no padding, its words the
// body text's colour, in a callout's title and a quote too, light and dark), ==🔴红色== red with its emoji hidden, a file's <mark>
// the same yellow, ==`代码` 在高亮里== its code's own chip, ~one~ words and ~~two~~ struck through; opening it
// and moving the caret write nothing; 更多 of the format bar has 高亮 (first): pressed on words, the file has ==原文==, pressed
// again both pairs go; a word typed inside the red one keeps its ==🔴, and a space typed at its end too (the space &#32;, a <mark>
// would lose the red: the review of ob-marks found the page held on a card). The same note in a plain folder (the counter-example): each
// ==…== a highlight as a file's <mark> is (0.5.5, docs/folders.md "Highlights outside a vault"), Obsidian's colours none (==🔴红色==
// yellow, its emoji a word of it), ~one~ struck through, no 高亮 in 更多, the file as it was.

const NOTE = "# 高亮\n\n普通 ==高亮== 结尾。\n\n颜色 ==🔴红色== 结尾。\n\n原文 结尾。\n\n单个 ~one~ 两个 ~~two~~。\n\n已有 <mark>标记</mark> 结尾。\n\n> [!note] ==标题高亮==\n> 标注正文\n\n> ==引用里的高亮==\n\n==`代码` 在高亮里== 和 `外面`\n\n链接 [==链接高亮==](https://example.com) 结尾。\n\n颜色：==🟢绿色==，链接里 [==链接二==](https://example.com)。\n";
const BAR = ".ge-format:not(.ge-cell-bar):not([hidden])";

async function openNote(t, { openHome, workbenchPost }, vault) {
  const root = path.join(t.root, vault ? "highlight-vault" : "highlight-plain");
  await fs.mkdir(root, { recursive: true });
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  await fs.writeFile(path.join(root, "note.md"), NOTE);
  const folder = { root, id: null };
  await openHome(t);
  // The reader's order as it ships (a scenario before may have kept another).
  await t.page.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}");
    delete kept.formatBarOrderMarkdown;
    localStorage.setItem("gallery:preferences", JSON.stringify(kept));
  });
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${vault ? "the vault" : "the plain folder"} registered`);
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "note.md")?.id ?? null, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  return () => fs.readFile(path.join(root, "note.md"), "utf8");
}

// What the page draws of the note's marks (`color`: whether its words are the body text's, a paragraph's of the top level).
const looks = (t) => t.page.evaluate(() => {
  const main = document.querySelector("main");
  const body = getComputedStyle([...main.querySelectorAll("p")].find((node) => !node.closest("blockquote"))).color;
  const marks = [...main.querySelectorAll("span[class^='doc-highlight-']")].map((node) => {
    const style = getComputedStyle(node);
    const code = node.querySelector("code");
    return { cls: node.className, text: node.textContent, background: style.backgroundColor, color: style.color === body, words: style.color, around: getComputedStyle(node.parentElement).color, padding: style.padding, radius: style.borderRadius, code: code ? getComputedStyle(code).backgroundColor : null };
  });
  return { dark: matchMedia("(prefers-color-scheme: dark)").matches, body, marks, strikes: [...main.querySelectorAll("s, del")].map((node) => node.textContent), text: [...main.querySelectorAll("p")].map((node) => node.textContent) };
});
// The highlights' words the body text's colour wherever they stand (a callout's title is its accent, a quote's words muted), and a
// code's chip its own in one: light, then dark.
async function wordsColour(t) {
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    const drawn = await looks(t);
    const codeFill = await t.page.evaluate(() => getComputedStyle([...document.querySelectorAll("main code")].find((node) => !node.closest("[class^='doc-highlight-']"))).backgroundColor);
    const title = drawn.marks.find((mark) => mark.text === "标题高亮");
    const quoted = drawn.marks.find((mark) => mark.text === "引用里的高亮");
    t.check(title && quoted && title.around !== drawn.body && quoted.around !== drawn.body, `${scheme}: a highlight in a callout's title and in a quote, their words around not the body's`, JSON.stringify({ title, quoted, body: drawn.body }));
    t.check(drawn.marks.every((mark) => mark.color), `${scheme}: every highlight's words the body text's colour (${drawn.body})`, JSON.stringify(drawn.marks.filter((mark) => !mark.color)));
    const coded = drawn.marks.find((mark) => mark.text.startsWith("代码"));
    t.check(coded && coded.code && coded.code !== "rgba(0, 0, 0, 0)" && coded.code === codeFill, `${scheme}: code in a highlight keeps its chip`, JSON.stringify({ coded, codeFill }));
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(300);
}

// 更多's rows (opened, unless it is: the bar shown again keeps its list open), by their tool.
async function moreRows(t) {
  const open = await t.page.evaluate((BAR) => !document.querySelector(`${BAR} .ge-more`).hidden, BAR);
  if (!open) {
    const at = await middleOf(t, `${BAR} .ge-format-row > .ge-tool[data-tool="more"]`);
    await t.page.mouse.move(at.x, at.y, { steps: 3 });
    await t.page.mouse.click(at.x, at.y);
    await t.page.waitForSelector(`${BAR} .ge-more:not([hidden])`, { visible: true, timeout: 5000 });
    await t.sleep(250);
  }
  return t.page.evaluate((BAR) => [...document.querySelectorAll(`${BAR} .ge-more > .ge-more-item`)].filter((row) => !row.hidden).map((row) => row.dataset.tool ?? "reset"), BAR);
}
async function pressHighlight(t) {
  const at = await middleOf(t, `${BAR} .ge-more > .ge-more-item[data-tool="highlight"]`);
  await t.page.mouse.move(at.x, at.y, { steps: 3 });
  await t.page.mouse.click(at.x, at.y);
}

export async function folderObsidianMarks(t, context) {
  const { waitFor } = context;
  const read = await openNote(t, context, true);
  const drawn = await looks(t);
  const yellow = drawn.marks.find((mark) => mark.text === "高亮");
  t.check(yellow?.cls === "doc-highlight-yellow" && !drawn.text.some((line) => line.includes("==")), "==高亮== a highlight, its == hidden", JSON.stringify(drawn));
  const fill = drawn.dark ? "oklch(0.88004 0.131911 107.863 / 0.3)" : "oklch(0.770907 0.157719 86.6498 / 0.3)";
  t.check(yellow?.background === fill && yellow.padding === "0px" && yellow.radius === "0px" && yellow.color, "Obsidian's yellow at 30%, square, no padding, the words' colour", JSON.stringify(yellow));
  const red = drawn.marks.find((mark) => mark.text === "红色");
  t.check(red?.cls === "doc-highlight-red" && !drawn.text.some((line) => line.includes("🔴")), "==🔴红色== red, its emoji hidden", JSON.stringify(red));
  t.check(drawn.marks.find((mark) => mark.text === "标记")?.background === yellow?.background, "a file's <mark> the same yellow", JSON.stringify(drawn.marks));
  t.check(drawn.strikes.join() === "two" && drawn.text.some((line) => line.includes("~one~")), "~one~ words, ~~two~~ struck through", JSON.stringify(drawn));
  await t.sleep(1500);
  const nested = await t.page.evaluate(() => [...document.querySelectorAll("main span[class^='doc-highlight-'] span[class^='doc-highlight-']")].map((node) => node.parentElement.outerHTML));
  t.check(nested.length === 0, "no highlight drawn inside another (a link's: one fill, not two)", JSON.stringify(nested));
  await wordsColour(t);

  // Opened, the caret moved through the highlights: nothing written.
  await t.page.evaluate(() => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes("红色"));
    host.focus();
    getSelection().collapse(host.querySelector(".doc-highlight-red").firstChild, 1);
  });
  for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"]) await t.press(key);
  await t.sleep(2500);
  t.check((await read()) === NOTE, "opened and the caret moved: the file as it was", JSON.stringify(await read()));

  // 高亮 in 更多, first: on, the file's ==原文==; again, both pairs gone.
  await selectWords(t, "原文 结尾", "原文");
  const rows = await moreRows(t);
  t.check(rows[0] === "highlight", "更多 has 高亮 first", rows.join());
  await pressHighlight(t);
  const on = await waitFor(t, async () => (await read()).includes("==原文== 结尾。"), 15000);
  t.check(on && (await read()) === NOTE.replace("原文 结尾。", "==原文== 结尾。"), "高亮 writes ==原文==, nothing else", JSON.stringify(await read()));
  await selectWords(t, "原文 结尾", "原文");
  await moreRows(t);
  const pressed = await t.page.evaluate((BAR) => document.querySelector(`${BAR} .ge-more > .ge-more-item[data-tool="highlight"]`)?.getAttribute("aria-pressed"), BAR);
  t.check(pressed === "true", "高亮 shown pressed on the highlighted words", String(pressed));
  await pressHighlight(t);
  const off = await waitFor(t, async () => (await read()) === NOTE, 15000);
  t.check(off, "高亮 again: both pairs gone, the file as it was", JSON.stringify(await read()));

  // A word typed inside the red highlight: its ==🔴 kept.
  await t.page.evaluate(() => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes("红色"));
    host.focus();
    getSelection().collapse(host.querySelector(".doc-highlight-red").firstChild, 1);
  });
  await t.page.keyboard.type("的"); // (a Chinese character: a Latin one between Chinese ones gets a space each side, inline-spacing.mjs)
  const typed = await waitFor(t, async () => (await read()).includes("==🔴红的色=="), 15000);
  t.check(typed && (await read()) === NOTE.replace("==🔴红色==", "==🔴红的色=="), "a character typed in a red highlight: its ==🔴 and == kept", JSON.stringify(await read()));
  // A space typed at its end (the caret where a click right after the words leaves it): still red, saved, no card.
  await t.page.evaluate(() => {
    const words = document.querySelector("main .doc-highlight-red").firstChild;
    words.parentElement.closest("[data-ge-block]").focus();
    getSelection().collapse(words, words.length);
  });
  await t.page.keyboard.type(" ");
  const spaced = await waitFor(t, async () => (await read()).includes("==🔴红的色&#32;== 结尾"), 15000);
  const state = await t.page.evaluate(() => ({ save: document.documentElement.dataset.geSave, red: document.querySelector("main .doc-highlight-red")?.textContent.replace(/\u00a0/g, " ") }));
  t.check(spaced && (await read()) === NOTE.replace("==🔴红色==", "==🔴红的色&#32;==") && state.save !== "held" && state.red === "红的色 ", "a space typed at a red highlight's end: written &#32;, still red, nothing held", JSON.stringify({ file: await read(), state }));

  // The counter-example: a plain folder's page.
  const plain = await openNote(t, context, false);
  const other = await looks(t);
  const own = other.marks.find((mark) => mark.text === "标记");
  t.check(JSON.stringify(other.marks.map((mark) => mark.text)) === JSON.stringify(["高亮", "🔴红色", "标记", "标题高亮", "引用里的高亮", "代码 在高亮里", "链接高亮", "🟢绿色", "链接二"]) && !other.text.some((line) => line.includes("==")), "a plain folder: each ==…== a highlight, its == hidden, a colour's emoji a word of it", JSON.stringify(other));
  t.check(other.marks.every((mark) => mark.cls === "doc-highlight-yellow" && mark.background === own?.background), "a plain folder: every one yellow, as a file's <mark>", JSON.stringify(other.marks));
  t.check(other.strikes.join() === "one,two", "a plain folder: ~one~ struck through", JSON.stringify(other.strikes));
  await selectWords(t, "原文 结尾", "原文");
  const plainRows = await moreRows(t);
  t.check(!plainRows.includes("highlight"), "a plain folder's 更多 has no 高亮", plainRows.join());
  await t.press("Escape");
  await t.sleep(1500);
  t.check((await plain()) === NOTE, "a plain folder's file as it was", JSON.stringify(await plain()));
}

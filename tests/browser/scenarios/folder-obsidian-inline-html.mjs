import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// S12 of the Obsidian alignment (ob-inline-html; docs/folders.md "The safe preview", the audit's D16), in a real browser.
// folderObsidianInlineHtml (named so: P2e's folderInlineHtml of folder-quotes.mjs has the plain name): a vault's Markdown page
// draws its inline HTML as Obsidian 1.15.0's reading view draws it, light and dark, a 16px body: <small> 13.33px, <big> 19.2px, <var> and <cite> italic, <samp> and <tt> monospace at 16px, <font color="red"> rgb(255, 0, 0),
// <span style="color: #e93147; background-color: #fff3"> both, a style's position and url() gone (only its colour), a <font>'s
// onclick gone, no element positioned fixed and no handler anywhere on the page; an HTML block's <mark>, <small>, <font> and a
// cell's fill the same; opened and the caret moved through them, the file as it was; a word typed in the HTML block's <small>
// written there alone. Line heights (the S12 check): a paragraph of a <small> as high as a plain one (26px; it was a pixel taller),
// a <big> Obsidian's 28.8px, a <big> in a heading the heading's own. The same note in a plain folder (the counter-example): every
// one of them plain words, those paragraphs all one height, the file as it was.

const NOTE = [
  "# 行内 HTML",
  "",
  "大小：<small>小字</small> <big>大字</big> <var>变量</var> <samp>样例</samp> <tt>打字机</tt> <cite>出处</cite> 结尾。",
  "",
  "颜色：<font color=\"red\">红字</font> <span style=\"color: #e93147; background-color: #fff3\">两项</span> <span style=\"background: orange\">橙底</span> 结尾。",
  "",
  "清洗：<span style=\"color: red; position: fixed; background: url(x)\">危险</span> <font color=\"red\" onclick=\"document.title='x'\">点击</font> <span style=\"color: expression(alert(1))\">不留</span> 结尾。",
  "",
  "行高：普通的一段。",
  "",
  "行高：一段只有 <small>小号</small> 的。",
  "",
  "行高：一段只有 <big>大号</big> 的。",
  "",
  "## 标题里 <big>大号标题</big>",
  "",
  "<div style=\"color: #086ddd; position: fixed\">块里：<mark>标记</mark>、<small>块小字</small>、<font color=\"#08b94e\">绿字</font></div>",
  "",
  "<table><tr><td style=\"background-color: #ff0\">格子</td></tr></table>",
  "",
].join("\n");

async function openNote(t, { openHome, workbenchPost }, vault) {
  const root = path.join(t.root, vault ? "inline-html-vault" : "inline-html-plain");
  await fs.mkdir(root, { recursive: true });
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  await fs.writeFile(path.join(root, "note.md"), NOTE);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${vault ? "the vault" : "the plain folder"} registered`);
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "note.md")?.id ?? null, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  return () => fs.readFile(path.join(root, "note.md"), "utf8");
}

// What the page draws of each case, by the innermost element of exactly its words.
const drawn = (t) => t.page.evaluate(() => {
  const main = document.querySelector("main");
  const text = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
  const pick = (words, properties) => {
    // (An HTML block's words are a span of their own inside the element: the element's, not theirs.)
    const found = [...main.querySelectorAll("p *, .doc-md-html *")].filter((node) => text(node) === words).at(-1);
    const element = found?.matches(".doc-md-words") ? found.parentElement : found;
    if (!element) return null;
    const style = getComputedStyle(element);
    return { tag: element.tagName.toLowerCase(), ...Object.fromEntries(properties.map((name) => [name, style.getPropertyValue(name)])) };
  };
  return {
    body: getComputedStyle(main.querySelector("p")).color,
    small: pick("小字", ["font-size"]), big: pick("大字", ["font-size"]), var: pick("变量", ["font-style"]), samp: pick("样例", ["font-family", "font-size"]),
    tt: pick("打字机", ["font-family", "font-size"]), cite: pick("出处", ["font-style"]), font: pick("红字", ["color"]), both: pick("两项", ["color", "background-color"]),
    orange: pick("橙底", ["background-color"]), unsafe: pick("危险", ["color", "position", "background-image"]), click: pick("点击", ["color"]), expression: pick("不留", ["color"]),
    mark: pick("标记", ["background-color"]), blockSmall: pick("块小字", ["font-size"]), green: pick("绿字", ["color"]), cell: pick("格子", ["background-color"]),
    div: getComputedStyle(main.querySelector(".doc-md-html > div") ?? main).color,
    fixed: [...main.querySelectorAll("*")].filter((node) => getComputedStyle(node).position === "fixed").length,
    handlers: [...document.querySelectorAll("main *")].filter((node) => [...node.attributes].some((attribute) => attribute.name.startsWith("on"))).length,
    looks: main.querySelectorAll(".doc-md-look").length,
    heights: Object.fromEntries([["plain", "普通的一段"], ["small", "小号"], ["big", "大号 的"]].map(([key, words]) => [key, [...main.querySelectorAll("p")].find((p) => text(p).includes(words))?.getBoundingClientRect().height ?? null])),
    bigLine: pick("大号", ["line-height"])?.["line-height"] ?? null,
    heading: (() => {
      const big = [...main.querySelectorAll("h2 big")].find((node) => text(node) === "大号标题");
      return big ? { big: getComputedStyle(big).lineHeight, own: getComputedStyle(big.closest("h2")).lineHeight } : null;
    })(),
  };
});

export async function folderObsidianInlineHtml(t, context) {
  const { waitFor } = context;
  const read = await openNote(t, context, true);
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    const seen = await drawn(t);
    const mono = (bits) => bits && /^monospace$/.test(bits["font-family"]) && bits["font-size"] === "16px";
    t.check(seen.small?.tag === "small" && seen.small["font-size"] === "13.3333px" && seen.big?.["font-size"] === "19.2px", `${scheme}: <small> 13.33px, <big> 19.2px`, JSON.stringify(seen));
    t.check(seen.var?.["font-style"] === "italic" && seen.cite?.["font-style"] === "italic" && mono(seen.samp) && mono(seen.tt), `${scheme}: <var> <cite> italic, <samp> <tt> monospace at 16px`, JSON.stringify(seen));
    t.check(seen.font?.color === "rgb(255, 0, 0)" && seen.both?.color === "rgb(233, 49, 71)" && seen.both["background-color"] === "rgba(255, 255, 255, 0.2)" && seen.orange?.["background-color"] === "rgb(255, 165, 0)", `${scheme}: <font color="red"> red, a style's colour and fill both, a background of one colour its fill`, JSON.stringify(seen));
    t.check(seen.unsafe?.color === "rgb(255, 0, 0)" && seen.unsafe.position === "static" && seen.unsafe["background-image"] === "none" && seen.click?.color === "rgb(255, 0, 0)" && seen.expression?.color === seen.body, `${scheme}: a style's position and url() gone, its colour kept; expression() none`, JSON.stringify(seen));
    t.check(seen.fixed === 0 && seen.handlers === 0, `${scheme}: nothing positioned fixed, no handler on the page`, JSON.stringify(seen));
    const { heights } = seen;
    t.check(heights.plain === 26 && heights.small === heights.plain && seen.bigLine === "28.8px" && Math.abs(heights.big - 28.8) < 0.5 && seen.heading && seen.heading.big === seen.heading.own,
      `${scheme}: a <small>'s paragraph as high as a plain one, a <big>'s line Obsidian's 28.8px, a <big> in a heading the heading's`, JSON.stringify({ heights, bigLine: seen.bigLine, heading: seen.heading }));
    const yellow = scheme === "dark" ? "oklch(0.88004 0.131911 107.863 / 0.3)" : "oklch(0.770907 0.157719 86.6498 / 0.3)";
    t.check(seen.mark?.["background-color"] === yellow && seen.blockSmall?.["font-size"] === "13.3333px" && seen.green?.color === "rgb(8, 185, 78)" && seen.div === "rgb(8, 109, 221)" && seen.cell?.["background-color"] === "rgb(255, 255, 0)", `${scheme}: an HTML block's <mark> Obsidian's yellow, its <small>, its <font>, its colour, a cell's fill`, JSON.stringify(seen));
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  t.check(await t.page.evaluate(() => document.title !== "x"), "the <font>'s onclick never ran");

  // Opened, the caret moved through the atoms: nothing written.
  await t.page.evaluate(() => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes("颜色："));
    host.focus();
    getSelection().collapse(host.firstChild, 0);
  });
  for (const key of ["End", "Home", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"]) await t.press(key);
  await t.sleep(2500);
  t.check((await read()) === NOTE, "opened and the caret moved through them: the file as it was", JSON.stringify(await read()));

  // A word typed in the HTML block's <small>: written there alone.
  // (Clicked just right of its first character, as a reader puts the caret there.)
  const spot = await t.page.evaluate(() => {
    const words = [...document.querySelectorAll("main .doc-md-words")].find((node) => node.textContent === "块小字");
    const range = document.createRange();
    range.setStart(words.firstChild, 0);
    range.setEnd(words.firstChild, 1);
    const box = range.getBoundingClientRect();
    return { x: box.right - 1, y: box.top + box.height / 2 };
  });
  await t.page.mouse.click(spot.x, spot.y);
  await t.sleep(300);
  await t.page.keyboard.type("的");
  const typed = await waitFor(t, async () => (await read()).includes("<small>块的小字</small>"), 15000);
  t.check(typed && (await read()) === NOTE.replace("<small>块小字</small>", "<small>块的小字</small>"), "a word typed in an HTML block's <small>: there alone, its tags and style as they were", JSON.stringify(await read()));
  const still = await t.page.evaluate(() => [...document.querySelectorAll("main small.doc-md-look")].map((node) => node.textContent));
  t.check(still.includes("块的小字"), "still drawn small", JSON.stringify(still));

  // The counter-example: a plain folder's page.
  const plain = await openNote(t, context, false);
  const other = await drawn(t);
  const words = ["small", "big", "var", "samp", "tt", "cite", "font", "both", "unsafe", "click"].map((key) => other[key]);
  t.check(other.looks === 0 && words.every((bits) => bits?.tag === "span"), "a plain folder: each its atom's words alone", JSON.stringify(other));
  t.check(other.small["font-size"] === "16px" && other.font.color === other.body && other.both["background-color"] === "rgba(0, 0, 0, 0)" && other.var["font-style"] === "normal", "a plain folder: no size, colour, fill or face of the file's", JSON.stringify(other));
  t.check(other.fixed === 0 && other.handlers === 0, "a plain folder: nothing positioned fixed, no handler", JSON.stringify(other));
  t.check(other.heights.plain === 26 && other.heights.small === 26 && other.heights.big === 26, "a plain folder: those paragraphs all one height", JSON.stringify(other.heights));
  await t.sleep(1500);
  t.check((await plain()) === NOTE, "a plain folder's file as it was", JSON.stringify(await plain()));
}

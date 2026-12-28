import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The small spellings other programs and Agents write in a Markdown file (0.5.5, the user's 2026-12-27: "尽量覆盖大部分的情况";
// docs/folders.md "The page" *Highlights outside a vault*, *A fence's other words*, *Notion's `<aside>`*).
// folderSpellings  an ordinary folder's note of them: ==重点== a yellow highlight while `a == b` and `x==1` are words, ```js{1,3} [a.js]
//                  the language js with a title, ```ts:line-numbers ts, <aside> a highlight block with the emoji it opens with its icon
//                  (one of no emoji, one all on one line), <aside class="notes"> as it was. No byte changed by opening it. Then a word
//                  typed in the highlight, in the title, in an <aside>; its emoji changed by the picker, a color given to one (Gallery's
//                  `> [!highlight|yellow] 💡`), a paragraph more in the one on one line: each writes that place alone, Ctrl+Z gives
//                  every byte back, and it is redone. ==词== typed as words stays words, escaped. An <aside> another program writes
//                  is read in; no card. With GALLERY_SPELLING_SHOTS=<folder>, pictures of the page in light and dark at 125 %.

const SHOTS = process.env.GALLERY_SPELLING_SHOTS ?? "";
const NOTE = [
  "# 别的写法", "", "这一句 ==重点== 亮着，a == b 和 x==1 不亮。", "",
  "```js{1,3} [a.js]", "const a = 1;", "const b = 2;", "```", "",
  "```ts:line-numbers", "let d = 4;", "```", "",
  "<aside>", "💡 记一下", "", "- 第一条", "- 第二条", "", "</aside>", "",
  "<aside>", "**一句话：** 没有表情的。", "</aside>", "",
  "<aside>💡 一行里的</aside>", "",
  "<aside class=\"notes\">", "讲稿", "</aside>", "",
  "尾段。", "",
].join("\n");

const MORE = [
  "# 更多写法 ==标题里== 的", "", "==**粗的** 和 `码` 和 [链接](https://example.com)==，中文挨着==重点==也行。", "",
  "| 甲 | 乙 |", "| --- | --- |", "| ==格里== | a==b |", "",
  "<aside>", "<img src=\"plane.svg\" width=\"40px\" />", "", "Notion 自己的图标是一张图。", "", "</aside>", "",
  "<aside>", "", "</aside>", "",
  "- 列表里", "", "  <aside>", "  📌 挨着写的", "  </aside>", "",
  "> <aside>", "> 💡", ">", "> 引用里", "> </aside>", "",
  "<aside>", "🧭 外面", "", "<aside>", "里面", "</aside>", "", "```python [main.py] {2}", "x = 1", "```", "</aside>", "",
].join("\n");

export async function folderSpellings(t, { openHome, workbenchPost, waitFor, openBlockMenu, pickInMenu }) {
  const { page } = t;
  if (SHOTS) await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1.25 });
  const root = path.join(t.root, "spellings");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "note.md");
  await fs.writeFile(file, NOTE);
  await fs.writeFile(path.join(root, "more.md"), MORE);
  await fs.writeFile(path.join(root, "plane.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="#3b82c4"/></svg>');
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const opened = async (name) => {
    const doc = await page.evaluate(async (id, name) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === name)?.id ?? null, folder.id, name);
    await page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
    await t.ready();
  };
  await opened("note.md");
  const read = () => fs.readFile(file, "utf8");
  const written = async (expected, label) => {
    await waitFor(t, async () => (await read()) === expected, 10000);
    const now = await read();
    t.check(now === expected, label, JSON.stringify(now));
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    await fs.mkdir(SHOTS, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(400);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
    }
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  };
  // An edit, held to the file it makes; then taken back, the file as it was before it; then made again.
  const edit = async (label, expected, make) => {
    const before = await read();
    await make();
    await t.settle();
    await written(expected, label);
    await t.combo("Control", "z");
    await t.settle();
    await written(before, `${label}: Ctrl+Z, every byte back`);
    await t.combo(["Control", "Shift"], "z");
    await t.settle();
    await written(expected, `${label}: redone`);
    return expected;
  };
  const shown = () => page.evaluate(() => ({
    lit: [...document.querySelectorAll("main .doc-highlight-yellow, main mark")].filter((node) => !node.matches("div")).map((node) => node.textContent),
    code: [...document.querySelectorAll("main .doc-code")].map((node) => [node.dataset.language, node.querySelector(":scope > .doc-code-title")?.textContent ?? "", !node.classList.contains("doc-code--notitle")]),
    panels: [...document.querySelectorAll("main .doc-panel")].map((node) => [node.querySelector(":scope > .doc-icon")?.getAttribute("data-ge-icon") ?? null, [...node.children].filter((each) => !each.matches(".doc-icon, [data-doc-dev]")).map((each) => each.localName).join(" ")]),
    tags: [...document.querySelectorAll("main p, main li")].some((node) => /<\/?aside/.test(node.textContent)),
  }));
  const now = await shown();
  t.check(JSON.stringify(now.lit) === JSON.stringify(["重点"]), "==重点== highlighted, no other =", JSON.stringify(now.lit));
  t.check(JSON.stringify(now.code) === JSON.stringify([["js", "a.js", true], ["ts", "", false]]), "a fence's language without what is written against it, [a.js] its title", JSON.stringify(now.code));
  t.check(JSON.stringify(now.panels) === JSON.stringify([["💡", "p ul"], [null, "p"], ["💡", "p"]]) && !now.tags, "each <aside> a highlight block, its emoji its icon, none of its tags shown; the one of a class none", JSON.stringify(now));
  await t.sleep(1200);
  t.check((await read()) === NOTE, "opening the page changes no byte");
  await shot("page");

  let text = await edit("a word typed in a highlight: its == as they were", NOTE.replace("==重点==", "==重点词=="), async () => {
    await t.caret("重点", { after: "重点" });
    await t.type("词");
  });
  text = await edit("a word typed in a title: inside its brackets alone", text.replace("[a.js]", "[ab.js]"), async () => {
    await t.caret("a.js", { after: "a" });
    await t.type("b");
  });
  text = await edit("words typed beside an <aside>'s emoji", text.replace("💡 记一下", "💡 记一下这个"), async () => {
    await t.caret("记一下", { where: "end" });
    await t.type("这个");
  });
  text = await edit("a paragraph more in one all on one line: the blank lines it needs", text.replace("<aside>💡 一行里的</aside>", "<aside>💡 一行里的\n\n再一段\n\n</aside>"), async () => {
    await t.caret("一行里的", { where: "end" });
    await t.press("Enter");
    await t.type("再一段");
  });
  // ==词== typed as words: words, escaped, so that the page opened again shows what was typed.
  text = await edit("==词== typed: words", text.replace("尾段。", "尾段。\\==词\\=="), async () => {
    await t.caret("尾段。", { where: "end" });
    await t.type("==词==");
  });
  // Its icon by the picker: that emoji alone.
  let picked = null;
  await page.evaluate(() => document.querySelector("main .doc-panel > .doc-icon").scrollIntoView({ block: "center" }));
  await page.click("main .doc-panel > .doc-icon");
  await page.waitForSelector(".ge-picker .ge-picker-cell[data-emoji]", { timeout: 10000 });
  await t.sleep(300);
  picked = await page.evaluate(() => { const cell = [...document.querySelectorAll('.ge-picker .ge-picker-cell[data-emoji]:not([data-emoji^="notion://"])')].filter((each) => each.dataset.emoji !== "💡")[7]; cell.click(); return cell.dataset.emoji; });
  await t.settle();
  text = text.replace("💡 记", `${picked} 记`);
  await written(text, "another emoji: its characters alone");
  // A color, which an <aside> has no place for: Gallery's own highlight block; Ctrl+Z the <aside> as it was.
  await openBlockMenu(t, "main .doc-panel ~ .doc-panel", { dy: 6 });
  await pickInMenu(t, "颜色", "黄色背景");
  await t.settle();
  await written(text.replace("<aside>\n**一句话：** 没有表情的。\n</aside>", "> [!highlight|yellow]\n> **一句话：** 没有表情的。"), "a color: written as Gallery's highlight block");
  await shot("colored");
  await t.combo("Control", "z");
  await t.settle();
  await written(text, "the color taken back: the <aside>, every byte");

  // The page opened again shows the same, and another program's <aside> comes in as one.
  await page.reload({ waitUntil: "load" });
  await t.ready();
  t.check(JSON.stringify((await shown()).lit) === JSON.stringify(["重点词"]) && await page.evaluate(() => document.body.textContent.includes("尾段。==词==")), "opened again: the typed ==词== words still", JSON.stringify(await shown()));
  await fs.writeFile(file, text.replace("尾段。", "<aside>\n📌\n\n外面写的 ==亮== 字\n\n</aside>\n\n尾段。"));
  await waitFor(t, async () => (await shown()).panels.length === 4, 15000);
  const last = await shown();
  t.check(last.panels.some(([icon, blocks]) => icon === "📌" && blocks === "p") && last.lit.includes("亮"), "one another program writes comes in as one", JSON.stringify(last));
  t.check((await page.evaluate(() => document.querySelectorAll(".ge-conflict").length)) === 0, "no card");
  // More of them, read alone: a picture for an icon as Notion writes its own, one of nothing, in a list, a quote and another.
  await opened("more.md");
  const more = await shown();
  t.check(more.panels.length === 6 && more.lit.length === 4, "a picture for an icon, an empty one, in a list, a quote and another; highlights in a heading and a cell", JSON.stringify(more));
  await shot("more");
  t.check((await fs.readFile(path.join(root, "more.md"), "utf8")) === MORE, "opened: not a byte changed");
  if (SHOTS) await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
}

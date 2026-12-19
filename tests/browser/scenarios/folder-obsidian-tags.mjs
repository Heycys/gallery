import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// S6 of the Obsidian alignment (ob-tags; docs/folders.md "Obsidian's tags"), in a real browser. folderObsidianTags: a vault's
// Markdown page draws #标签, #嵌套/标签, a tag right after bold, code and a wikilink, one in a list, a callout's title, a cell, a
// heading as Obsidian's pill (its accent on 10% of it in oklch, 14px on the body's 16, its line 1, 3.5px 9.1px of room, corners of
// 28px, no line), light and dark, 20% under the pointer; x#no, #123, C#语言, code's and a comment's words; opening it and moving the
// caret past a pill write nothing; #新标签 typed at a paragraph's end is written as typed (no \#) and drawn a pill once saved, a chip
// of the page's (read-only), the words typed after it going on. The check of 2026-12-17: a letter typed right after a pill (the
// file's longer tag), the space before one deleted (x#是: words), a paragraph opening with a tag joined to the one before (。#行首:
// words), each saved, the page showing the file's, and the next words typed in that block saved too, no card, nothing held (before:
// the old pill sent, the commit refused `invalid`, the block held). A checked task's tag struck through. The same note in a plain
// folder (the counter-example): no pill, the file as it was.

const NOTE = "# 标签\n\n段落里 #标签 和 #嵌套/标签 结尾。\n\n紧跟 **粗体**#紧跟粗体 `代码`#紧跟代码 [[另一篇]]#紧跟双链\n\n不是：x#no #123 C#语言 `#代码里`\n\n- 列表 #列表标签\n- [x] 完成 #完成标签\n\n> [!note] 标注 #标注标签\n> 正文\n\n| 列 |\n| --- |\n| #表格标签 |\n\n## 小节 #小节标签\n\n注释 %%里 #不是%% 外 #是 结尾。\n\n新的一段。\n\n前一段。\n\n#行首 一段。\n";
const TAGS = ["#标签", "#嵌套/标签", "#紧跟粗体", "#紧跟代码", "#紧跟双链", "#列表标签", "#完成标签", "#标注标签", "#表格标签", "#小节标签", "#是", "#行首"];
const PILL = 'main .doc-md-atom[data-md-kind="tag"]';

async function openNote(t, { openHome, workbenchPost }, vault) {
  const root = path.join(t.root, vault ? "tags-vault" : "tags-plain");
  await fs.mkdir(root, { recursive: true });
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  await fs.writeFile(path.join(root, "note.md"), NOTE);
  await fs.writeFile(path.join(root, "另一篇.md"), "# 另一篇\n");
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${vault ? "the vault" : "the plain folder"} registered`);
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "note.md")?.id ?? null, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  return () => fs.readFile(path.join(root, "note.md"), "utf8");
}

const pills = (t) => t.page.evaluate((PILL) => [...document.querySelectorAll(PILL)].map((node) => {
  const style = getComputedStyle(node);
  return { text: node.textContent, color: style.color, background: style.backgroundColor, fontSize: style.fontSize, lineHeight: style.lineHeight, padding: style.padding, radius: style.borderRadius, line: style.textDecorationLine, border: style.borderTopWidth, editable: node.isContentEditable, atom: node.hasAttribute("data-ge-atom"), done: Boolean(node.closest("li[data-checked]")) };
}), PILL);

export async function folderObsidianTags(t, context) {
  const { waitFor } = context;
  const read = await openNote(t, context, true);
  await t.sleep(1000);
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    const drawn = await pills(t);
    t.check(drawn.map((pill) => pill.text).join() === TAGS.join(), `${scheme}: the note's tags pills, none of x#no, #123, C#语言, code's, a comment's`, JSON.stringify(drawn.map((pill) => pill.text)));
    const [color, fill] = scheme === "dark" ? ["rgb(166, 138, 249)", "oklch(0.603458 0.21722 292.49 / 0.1)"] : ["rgb(138, 92, 245)", "oklch(0.653792 0.189218 293.559 / 0.1)"];
    const first = drawn[0];
    t.check(first && first.color === color && first.background === fill, `${scheme}: Obsidian's accent on 10% of it`, JSON.stringify(first));
    t.check(first && first.fontSize === "14px" && first.lineHeight === "14px" && first.padding === "3.5px 9.1px" && first.radius === "28px" && first.line === "none" && first.border === "0px", `${scheme}: 14px, its line 1, 3.5px 9.1px, corners of 28px, no line`, JSON.stringify(first));
    t.check(drawn.every((pill) => pill.line === (pill.done ? "line-through" : "none")), `${scheme}: a checked task's tag struck through (its own line: the item's reaches no atom's words), none other`, JSON.stringify(drawn.map(({ text, line, done }) => ({ text, line, done }))));
    t.check(drawn.every((pill) => pill.editable === false), `${scheme}: every pill read-only`, JSON.stringify(drawn));
    // Under the pointer: 20%.
    const at = await t.page.evaluate((PILL) => {
      const pill = document.querySelector(PILL);
      pill.scrollIntoView({ block: "center" });
      const box = pill.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }, PILL);
    await t.page.mouse.move(at.x, at.y, { steps: 3 });
    await t.sleep(250);
    const hovered = await t.page.evaluate((PILL) => getComputedStyle(document.querySelector(PILL)).backgroundColor, PILL);
    t.check(hovered === fill.replace("/ 0.1)", "/ 0.2)"), `${scheme}: 20% under the pointer`, hovered);
    await t.page.mouse.move(2, 2);
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(300);
  const words = await t.page.evaluate(() => [...document.querySelectorAll("main p")].map((node) => node.textContent));
  t.check(words.some((line) => line.includes("x#no #123 C#语言")) && words.some((line) => line.includes("%%里 #不是%%")), "the words that are no tag as written", JSON.stringify(words));

  // Opened, the caret moved past pills: nothing written.
  await t.page.evaluate(() => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.startsWith("段落里"));
    host.focus();
    getSelection().collapse(host.firstChild, 2);
  });
  for (const key of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "ArrowLeft", "End", "ArrowDown", "ArrowUp"]) await t.press(key);
  await t.sleep(2500);
  t.check((await read()) === NOTE, "opened and the caret moved past pills: the file as it was", JSON.stringify(await read()));

  // #新标签 typed at a paragraph's end: written as typed, drawn a pill once saved.
  await t.page.evaluate(() => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent === "新的一段。");
    host.focus();
    getSelection().collapse(host.firstChild, host.firstChild.length);
  });
  await t.page.keyboard.type(" #新标签");
  const typed = await waitFor(t, async () => (await read()).includes("新的一段。 #新标签\n"), 15000);
  t.check(typed && (await read()) === NOTE.replace("新的一段。\n", "新的一段。 #新标签\n"), "#新标签 typed: the file has it as typed, no \\#, nothing else changed", JSON.stringify(await read()));
  const drawnNew = await waitFor(t, async () => (await pills(t)).some((pill) => pill.text === "#新标签"), 10000);
  const state = await t.page.evaluate(() => document.documentElement.dataset.geSave);
  t.check(drawnNew && state !== "held", "saved, it is drawn a pill, nothing held", JSON.stringify({ pills: (await pills(t)).map((pill) => pill.text), state }));
  const made = (await pills(t)).find((pill) => pill.text === "#新标签");
  t.check(made && made.atom && made.editable === false, "the words typed a pill as a load makes it: a chip, read-only (no words to type into)", JSON.stringify(made));
  let file = NOTE.replace("新的一段。\n", "新的一段。 #新标签\n");
  const calm = () => t.page.evaluate(() => ({ save: document.documentElement.dataset.geSave, cards: document.querySelectorAll(".ge-conflict").length }));
  const saved = async (want, what) => {
    const done = await waitFor(t, async () => (await read()) === want && (await calm()).save === "saved", 15000);
    const now = await calm();
    t.check(done && now.cards === 0, `${what}: saved, the file right, no card`, JSON.stringify({ file: await read(), ...now }));
  };
  await t.page.keyboard.type(" 后");
  file = file.replace("#新标签\n", "#新标签 后\n");
  await saved(file, "words typed after it, the caret where the page left it");
  // The block whose words start so: the caret put (at its end, its start, right after its first pill, right before its last), or
  // what it shows (its words, its pills: a ! after one that is no chip).
  const inBlock = (start, mode) => t.page.evaluate((start, PILL, mode) => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.startsWith(start));
    if (mode === "shown") return { words: host.textContent, pills: [...host.querySelectorAll(PILL)].map((pill) => pill.textContent + (pill.hasAttribute("data-ge-atom") ? "" : "!")) };
    host.focus();
    const pills = [...host.querySelectorAll(PILL)];
    if (mode === "end") getSelection().collapse(host, host.childNodes.length);
    else if (mode === "start") getSelection().collapse(host, 0);
    else if (mode === "after first pill") getSelection().collapse(pills[0].nextSibling, 0);
    else if (mode === "before last pill") getSelection().collapse(pills.at(-1).previousSibling, pills.at(-1).previousSibling.length);
    return null;
  }, start, PILL, mode);
  const shown = (start) => inBlock(start, "shown");
  // A letter right after a pill: the file's longer tag (#标签x), the page showing it a pill; the next letter where the caret stood.
  await inBlock("段落里", "after first pill");
  await t.page.keyboard.type("x");
  file = file.replace("#标签 和", "#标签x 和");
  await saved(file, "x typed right after #标签: #标签x");
  let block = await shown("段落里");
  t.check(block.pills.join() === "#标签x,#嵌套/标签", "the page shows the file's: #标签x one pill, a chip", JSON.stringify(block));
  await t.page.keyboard.type("y");
  file = file.replace("#标签x 和", "#标签xy 和");
  await saved(file, "y typed after the pause where the caret stood: #标签xy");
  await inBlock("段落里", "end");
  await t.page.keyboard.type("再写");
  file = file.replace("#嵌套/标签 结尾。", "#嵌套/标签 结尾。再写");
  await saved(file, "and words typed in that block again");
  // The space before a pill deleted: x#是 is words in Obsidian, the page's pill gone; words typed there again.
  await inBlock("注释", "before last pill");
  await t.press("Backspace");
  file = file.replace("外 #是", "外#是");
  await saved(file, "the space before #是 deleted: 外#是");
  block = await shown("注释");
  t.check(block.pills.length === 0 && block.words.includes("外#是 结尾。"), "the page shows the file's: words, no pill", JSON.stringify(block));
  await inBlock("注释", "end");
  await t.page.keyboard.type("又");
  file = file.replace("外#是 结尾。", "外#是 结尾。又");
  await saved(file, "and words typed in that block again");
  // A paragraph opening with a tag joined to the one before: 。#行首 is words; words typed in it again.
  await inBlock("#行首", "start");
  await t.press("Backspace");
  file = file.replace("前一段。\n\n#行首 一段。", "前一段。#行首 一段。");
  await saved(file, "#行首 一段 joined to 前一段: 前一段。#行首");
  block = await shown("前一段");
  t.check(block.pills.length === 0 && block.words === "前一段。#行首 一段。", "the page shows the file's: words, no pill", JSON.stringify(block));
  await inBlock("前一段", "end");
  await t.page.keyboard.type("再写");
  file = file.replace("#行首 一段。", "#行首 一段。再写");
  await saved(file, "and words typed in that block again");
  t.check((await calm()).save !== "held", "nothing held", JSON.stringify(await calm()));

  // The counter-example: a plain folder's page.
  const plain = await openNote(t, context, false);
  await t.sleep(800);
  t.check((await pills(t)).length === 0, "a plain folder: no pill", JSON.stringify(await pills(t)));
  const plainWords = await t.page.evaluate(() => [...document.querySelectorAll("main p")].map((node) => node.textContent));
  t.check(plainWords.some((line) => line.includes("段落里 #标签 和 #嵌套/标签 结尾。")), "a plain folder: its tags words", JSON.stringify(plainWords));
  await t.sleep(1500);
  t.check((await plain()) === NOTE, "a plain folder's file as it was", JSON.stringify(await plain()));
}

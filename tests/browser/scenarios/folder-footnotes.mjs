import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's Markdown footnotes in a real browser (docs/folders.md "The page", "Writing back"; the user's
// 2026-12-06: 角标按引用顺序编号，光标停留会显示，点击会滑动跳转，脚注统一放到文档的最后，能新建、能编辑).
// folderFootnoteCard: the references numbered by where each is first referred to, the area at the page's end in their
// order (one referred to by no one last, said so), a reference's card of its footnote's words under the pointer.
// folderFootnoteJump: a click on a reference scrolls to its footnote and lights it, the caret in it; ↩ and Esc go back,
// the caret right after the reference. folderFootnoteNew: "/" 脚注 and Ctrl+Alt+F make a footnote, its reference where
// the caret was, `[^n]: ` at the file's end, the caret in it, its words typed written there, renumbered where it stands
// first; Esc back. folderFootnoteDelete: Backspace after a footnote's last reference takes both out of the file, Ctrl+Z
// puts both back byte for byte; a footnote emptied and Backspace takes it and its references, Ctrl+Z puts them back.
// folderFootnoteEdit: a footnote of two paragraphs edited, Enter in one making another, each written in place.
// folderFootnoteList (the user's 2026-12-13, UI polish C): the area's line 96px under the body;
// 脚注列表 over it only while the pointer is over the area, a click folding the footnotes away (the title alone left,
// kept over a reload, the file untouched) and opening them again; a footnote made in an empty paragraph shows 脚注内容
// with no ↩ over it, and Esc back puts the caret after the reference (drawn), what is typed written after `[^1]`;
// "、" and jz under the input method find 脚注; a click below the area makes no block, a block dragged below it lands
// before it.

async function openNote(t, { openHome, workbenchPost }, text) {
  const root = path.join(t.root, "notes");
  await fs.mkdir(root, { recursive: true });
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
// What the page shows of its footnotes: each reference's number (its ::after), the area's footnotes in the order they
// stand (their flex order), each one's number and what follows its words. (A reference's number is its ::before.)
const shown = (t) => t.page.evaluate(() => {
  const after = (node) => getComputedStyle(node, "::after").content.replace(/^"|"$/g, "").replace(/\ufe0e/g, "");
  const refs = [...document.querySelectorAll('main .doc-md-atom[data-md-kind="footnote"]')].map((ref) => `${ref.getAttribute("data-md-fn")}:${getComputedStyle(ref, "::before").content.replace(/^"|"$/g, "")}`);
  const area = document.querySelector("main section.doc-md-footnotes");
  const notes = area ? [...area.children].sort((a, b) => Number(getComputedStyle(a).order) - Number(getComputedStyle(b).order))
    .map((note) => `${note.getAttribute("data-md-footnote")}:${getComputedStyle(note, "::before").content.replace(/^"|"$/g, "")}:${after(note.lastElementChild)}`) : [];
  return { refs, notes, last: area === document.querySelector("main").lastElementChild || area?.nextElementSibling === null };
});
const NOTES = "# 脚注\n\n正文先提到乙[^b]，再提到甲[^a]，又提到乙[^b]。\n\n[^a]: 甲的脚注。\n\n中间一段。\n\n[^b]: 乙的脚注，*有格式*。\n\n    乙的第二段。\n\n[^c]: 没有人提到的。\n";

export async function folderFootnoteCard(t, context) {
  const { page } = t;
  const { file } = await openNote(t, context, NOTES);
  const now = await shown(t);
  t.check(JSON.stringify(now.refs) === JSON.stringify(["b:1", "a:2", "b:1"]), "numbered by where each is first referred to, the same number again", JSON.stringify(now.refs));
  t.check(JSON.stringify(now.notes) === JSON.stringify(["b:1.:↩", "a:2.:↩", "c:\u2013:没有被引用"]), "the area by number, the one no one refers to last and said so", JSON.stringify(now.notes));
  t.check(now.last, "the area at the page's end");
  t.check(await page.evaluate(() => !document.querySelector("main > p[data-md-footnote], main .doc-md-raw")), "no definition where the file has it, none read only");
  // Under the pointer: a card of the footnote's words.
  const box = await page.evaluate(() => {
    const ref = document.querySelectorAll('main .doc-md-atom[data-md-kind="footnote"]')[0];
    ref.scrollIntoView({ block: "center" });
    const rect = ref.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.move(box.x, box.y);
  await t.sleep(200);
  t.check(await page.evaluate(() => !document.querySelector(".ge-fn-card")), "no card at once (Gallery's tooltip wait)");
  await page.waitForSelector(".ge-fn-card", { visible: true, timeout: 3000 });
  const words = await page.evaluate(() => document.querySelector(".ge-fn-card").textContent);
  t.check(words.includes("乙的脚注，有格式。") && words.includes("乙的第二段。"), "the card: the footnote's words, both paragraphs", words);
  t.check(await page.evaluate(() => Boolean(document.querySelector(".ge-fn-card em"))), "its formats drawn");
  await page.mouse.move(box.x, box.y + 200);
  await page.waitForFunction(() => !document.querySelector(".ge-fn-card"), { timeout: 3000 });
  t.check((await file()) === NOTES, "the file as it was");
}

export async function folderFootnoteJump(t, context) {
  const { page } = t;
  await openNote(t, context, NOTES);
  const click = async (selector, index = 0, dx = 0.5) => {
    const point = await page.evaluate((selector, index, dx) => {
      const node = document.querySelectorAll(selector)[index];
      node.scrollIntoView({ block: "center" });
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width * dx, y: rect.top + rect.height / 2 };
    }, selector, index, dx);
    await page.mouse.click(point.x, point.y);
  };
  await page.evaluate(() => scrollTo(0, 0));
  await click('main .doc-md-atom[data-md-fn="a"]');
  await t.sleep(900);
  const there = await page.evaluate(() => {
    const note = document.querySelector('main .doc-md-footnote[data-md-footnote="a"]');
    const rect = note.getBoundingClientRect();
    const host = getSelection().anchorNode?.parentElement?.closest("[contenteditable='true']") ?? getSelection().anchorNode;
    return { visible: rect.top >= 0 && rect.bottom <= innerHeight, inNote: note.contains(getSelection().anchorNode), lit: Boolean(document.querySelector(".ge-fn-flash")), host: host?.textContent };
  });
  t.check(there.visible, "a click on a reference: its footnote scrolled into sight");
  t.check(there.inNote, "the caret in the footnote", JSON.stringify(there));
  t.check(there.lit, "lit a moment");
  // ↩ after its words: back to the reference, the caret right after it.
  const back = await page.evaluate(() => {
    const p = document.querySelector('main .doc-md-footnote[data-md-footnote="a"] > p:last-child');
    const range = document.createRange();
    range.selectNodeContents(p);
    const last = [...range.getClientRects()].at(-1);
    return { x: last.right + 7, y: last.top + last.height / 2 };
  });
  await page.mouse.click(back.x, back.y);
  await t.sleep(900);
  const returned = await page.evaluate(() => {
    const selection = getSelection();
    const range = selection.getRangeAt(0);
    const ref = document.querySelector('main .doc-md-atom[data-md-fn="a"]');
    const before = range.startContainer.childNodes?.[range.startOffset - 1] ?? range.startContainer.previousSibling;
    const rect = ref.getBoundingClientRect();
    return { after: before === ref || (range.startContainer.nodeType === 3 && range.startOffset === 0 && range.startContainer.previousSibling === ref), visible: rect.top >= 0 && rect.bottom <= innerHeight };
  });
  t.check(returned.after && returned.visible, "↩: back at the reference, the caret right after it", JSON.stringify(returned));
  // Esc in a footnote: back too (to the reference the reader came from: the second of b's).
  await click('main .doc-md-atom[data-md-fn="b"]', 1);
  await t.sleep(900);
  await t.press("Escape");
  await t.sleep(900);
  const escaped = await page.evaluate(() => {
    const range = getSelection().getRangeAt(0);
    const second = document.querySelectorAll('main .doc-md-atom[data-md-fn="b"]')[1];
    const before = range.startContainer.nodeType === 3 ? (range.startOffset === 0 ? range.startContainer.previousSibling : null) : range.startContainer.childNodes[range.startOffset - 1];
    return before === second;
  });
  t.check(escaped, "Esc: back after the reference it came from");
  t.check((await cards(t)) === 0, "no card");
}

export async function folderFootnoteNew(t, context) {
  const { page } = t;
  const TEXT = "# 新脚注\n\n第一段要加脚注。\n\n第二段也要。\n";
  const { file } = await openNote(t, context, TEXT);
  // "/" 脚注 at the end of the second paragraph.
  await t.caret("第二段也要", { after: "第二段也要" });
  await t.type("/jiaozhu");
  await t.sleep(300);
  // (the menu's rows filtered by what is typed: 脚注 by its pinyin)
  const rows = await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row .ge-pop-label")].filter((node) => node.getClientRects().length > 0).map((node) => node.textContent));
  const row = await page.evaluateHandle(() => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.getClientRects().length > 0 && node.querySelector(".ge-pop-label")?.textContent === "脚注"));
  t.check(Boolean(await row.evaluate((node) => Boolean(node))), "the \"/\" menu offers 脚注", JSON.stringify(rows));
  await row.click();
  await t.sleep(900);
  const made = await page.evaluate(() => ({ inNote: Boolean(getSelection().anchorNode?.parentElement?.closest?.(".doc-md-footnote") ?? getSelection().anchorNode?.closest?.(".doc-md-footnote")), refs: document.querySelectorAll('main .doc-md-atom[data-md-kind="footnote"]').length }));
  t.check(made.refs === 1 && made.inNote, "a reference where the \"/\" was, the caret in the new footnote", JSON.stringify(made));
  await t.type("新的脚注内容");
  await t.settle();
  t.check((await file()) === "# 新脚注\n\n第一段要加脚注。\n\n第二段也要[^1]。\n\n[^1]: 新的脚注内容\n", "[^1] where it was put, [^1]: at the file's end, its words typed", await file());
  // Esc: back after the reference.
  await t.press("Escape");
  await t.sleep(800);
  t.check(await page.evaluate(() => getSelection().anchorNode?.parentElement?.closest?.("p")?.textContent?.startsWith("第二段也要") ?? getSelection().anchorNode?.textContent?.startsWith("第二段也要")), "Esc: back in the paragraph of the reference");
  // Ctrl+Alt+F in the first paragraph: numbered first now, the file's order as it was.
  await t.caret("第一段要加脚注", { after: "第一段要加脚注" });
  await t.combo(["Control", "Alt"], "f");
  await t.sleep(900);
  await t.type("前面的脚注");
  await t.settle();
  t.check((await file()) === "# 新脚注\n\n第一段要加脚注[^2]。\n\n第二段也要[^1]。\n\n[^1]: 新的脚注内容\n\n[^2]: 前面的脚注\n", "Ctrl+Alt+F: [^2] there, its footnote after the first in the file", await file());
  const now = await shown(t);
  t.check(JSON.stringify(now.refs) === JSON.stringify(["2:1", "1:2"]), "renumbered: the first referred to is 1", JSON.stringify(now.refs));
  t.check(JSON.stringify(now.notes.map((note) => note.split(":").slice(0, 2).join(":"))) === JSON.stringify(["2:1.", "1:2."]), "the area in the numbers' order", JSON.stringify(now.notes));
  t.check((await cards(t)) === 0, "no card");
}

export async function folderFootnoteDelete(t, context) {
  const { page } = t;
  const TEXT = "# 删除\n\n这里引用甲[^a]，那里引用乙[^b]。\n\n[^a]: 甲的话。\n\n[^b]: 乙的话。\n\n后文。\n";
  const { file } = await openNote(t, context, TEXT);
  // Backspace right after a's only reference: both go.
  await t.caret("这里引用甲", { after: "这里引用甲" });
  await page.evaluate(() => {
    const ref = document.querySelector('main .doc-md-atom[data-md-fn="a"]');
    const range = document.createRange();
    range.setStartAfter(ref);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.press("Backspace");
  await t.settle();
  t.check((await file()) === "# 删除\n\n这里引用甲，那里引用乙[^b]。\n\n[^b]: 乙的话。\n\n后文。\n", "the last reference deleted: its footnote with it", await file());
  t.check(await page.evaluate(() => !document.querySelector('main .doc-md-footnote[data-md-footnote="a"]')), "gone from the page too");
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()) === TEXT, "one Ctrl+Z: both back, byte for byte", await file());
  // b's footnote emptied, then Backspace: it and its reference go.
  await t.caret("乙的话。", { where: "all" });
  await t.press("Backspace");
  await t.settle();
  await t.press("Backspace");
  await t.settle();
  t.check((await file()) === "# 删除\n\n这里引用甲[^a]，那里引用乙。\n\n[^a]: 甲的话。\n\n后文。\n", "a footnote deleted: its reference with it", await file());
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()) === TEXT.replace("乙的话。", ""), "Ctrl+Z: the footnote and its reference back (its words the step before)", await file());
  t.check((await cards(t)) === 0, "no card");
}

export async function folderFootnoteEdit(t, context) {
  const TEXT = "正文[^x]。\n\n[^x]: 第一段\n    接着写。\n\n    第二段。\n";
  const { file } = await openNote(t, context, TEXT);
  await t.caret("第二段。", { after: "第二段" });
  await t.type("改过");
  await t.settle();
  t.check((await file()) === TEXT.replace("    第二段。", "    第二段改过。"), "a footnote's second paragraph: under its indent", await file());
  await t.caret("第二段改过。", { where: "end" });
  await t.press("Enter");
  await t.type("第三段");
  await t.settle();
  t.check((await file()) === TEXT.replace("    第二段。\n", "    第二段改过。\n\n    第三段\n"), "Enter in a footnote: a paragraph of its own, under its indent", await file());
  await t.caret("第一段", { after: "第一段" });
  await t.type("，");
  await t.settle();
  t.check((await file()).startsWith("正文[^x]。\n\n[^x]: 第一段，\n    接着写。"), "its first line's words: after its label", await file());
  t.check((await cards(t)) === 0, "no card");
}

export async function folderFootnoteList(t, context) {
  const { page } = t;
  const TEXT = "# 脚注列表\n\n正文先提到乙[^b]，再提到甲[^a]。\n\n第二段正文。\n\n[^a]: 甲的脚注。\n\n[^b]: 乙的脚注。\n";
  const { file } = await openNote(t, context, TEXT);
  const area = () => page.evaluate(() => {
    const node = document.querySelector("main section.doc-md-footnotes");
    const rect = node.getBoundingClientRect();
    const line = getComputedStyle(node, "::before");
    const body = node.previousElementSibling.getBoundingClientRect();
    const head = document.querySelector(".ge-fn-head");
    const shown = Boolean(head?.isConnected && head.hasAttribute("data-shown") && Number(getComputedStyle(head).opacity) > 0.5);
    const notes = [...node.querySelectorAll(".doc-md-footnote")].filter((each) => each.getClientRects().length > 0).length;
    return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, gap: rect.top + parseFloat(getComputedStyle(node).paddingTop) - body.bottom, line: line.content !== "none" && line.display !== "none", shown, notes,
      folded: document.documentElement.hasAttribute("data-ge-fn-folded"), head: head?.isConnected ? head.getBoundingClientRect().toJSON() : null, words: head?.textContent ?? null };
  });
  const box = await area();
  t.check(Math.abs(box.gap - 96) < 1.5 && box.line, "the area's line 96px under the body (twice the 48px it was)", JSON.stringify(box));
  // 脚注列表: not shown while the pointer is elsewhere; shown over the area, over the line, at its left.
  await page.mouse.move(box.left + 200, box.top - 200);
  await t.sleep(300);
  t.check(!(await area()).shown, "no 脚注列表 while the pointer is away from the area");
  await page.mouse.move(box.left + 200, box.bottom - 10);
  await t.sleep(300);
  let now = await area();
  t.check(now.shown && now.words === "脚注列表" && now.head.bottom <= box.top + 30 + 1 && Math.abs(now.head.left - (box.left - 6)) < 1.5, "over the area: 脚注列表 over its line", JSON.stringify(now));
  // A click folds the footnotes away: the title alone, shown with the pointer away too; the file as it was.
  await page.mouse.click(now.head.x + now.head.width / 2, now.head.y + now.head.height / 2);
  await t.sleep(300);
  await page.mouse.move(box.left + 200, box.top - 200);
  await t.sleep(300);
  now = await area();
  t.check(now.folded && now.notes === 0 && !now.line && now.shown, "folded: no footnote, no line, 脚注列表 alone, shown with the pointer away", JSON.stringify(now));
  await page.reload({ waitUntil: "load" });
  await t.ready();
  t.check((await area()).folded && (await area()).notes === 0, "still folded after a reload (the reader's view, kept in the browser)");
  t.check((await file()) === TEXT, "the file untouched by the fold");
  // A click on a reference opens it again, at its footnote.
  const ref = await page.evaluate(() => {
    const node = document.querySelector('main .doc-md-atom[data-md-fn="a"]');
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(ref.x, ref.y);
  await t.sleep(900);
  now = await area();
  t.check(!now.folded && now.notes === 2, "a click on a reference opens the footnotes again", JSON.stringify(now));
  await page.evaluate(() => scrollTo(0, 0));

  // Nothing made or dropped after the area: a click below it, a block dragged below it.
  now = await area();
  await page.mouse.click(now.left + 100, now.bottom + 40);
  await t.sleep(400);
  t.check(await page.evaluate(() => document.querySelector("main").lastElementChild.matches("section.doc-md-footnotes")), "a click below the area: no block after it");
  const from = await page.evaluate(() => {
    const node = [...document.querySelectorAll("main > p")].find((each) => each.textContent.includes("第二段正文"));
    const rect = node.getBoundingClientRect();
    return { x: rect.left + 40, y: rect.top + rect.height / 2 };
  });
  await page.mouse.move(from.x, from.y);
  await t.sleep(250);
  const grip = await page.evaluate(() => {
    const node = [...document.querySelectorAll(".ge-grip")].find((each) => each.getClientRects().length > 0 && getComputedStyle(each.closest(".ge-handle")).visibility !== "hidden");
    const rect = node?.getBoundingClientRect();
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
  });
  t.check(Boolean(grip), "the paragraph's handle");
  if (grip) {
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x + 8, grip.y + 8, { steps: 3 });
    now = await area();
    await page.mouse.move(now.left + 100, now.bottom + 30, { steps: 8 });
    await t.sleep(200);
    await page.mouse.up();
    await t.settle();
    t.check(await page.evaluate(() => document.querySelector("main").lastElementChild.matches("section.doc-md-footnotes")), "a block dragged below the area: before it, the area still last");
    t.check((await file()) === TEXT, "where it was already: the file as it was", await file());
  }

  // A footnote made in an empty paragraph: 脚注内容 with no ↩ over it; Esc back, the caret after the reference.
  await t.caret("第二段正文", { where: "end" });
  await t.press("Enter");
  await t.combo(["Control", "Alt"], "f");
  await t.sleep(900);
  const empty = await page.evaluate(() => {
    const p = [...document.querySelectorAll("main .doc-md-footnote > p")].find((each) => each.textContent.replace(/\u200b/g, "") === "");
    return p && { says: getComputedStyle(p, "::before").content, arrow: getComputedStyle(p, "::after").content };
  });
  t.check(empty?.says === '"脚注内容"' && empty?.arrow === "none", "an empty footnote: 脚注内容, no ↩ over it", JSON.stringify(empty));
  await t.press("Escape");
  await t.sleep(900);
  const caret = await page.evaluate(() => {
    const range = getSelection().getRangeAt(0);
    const rects = range.getClientRects();
    const rect = rects.length ? rects[0] : range.getBoundingClientRect();
    const ref = document.querySelector('main .doc-md-atom[data-md-fn="1"]').getBoundingClientRect();
    return { drawn: rect.height > 0, after: rect.left >= ref.right - 1 };
  });
  t.check(caret.drawn && caret.after, "Esc: the caret drawn right after the reference", JSON.stringify(caret));
  await t.type("后面的字");
  await t.settle();
  t.check((await file()) === TEXT.replace("第二段正文。\n", "第二段正文。\n\n[^1]后面的字\n").replace("[^b]: 乙的脚注。\n", "[^b]: 乙的脚注。\n\n[^1]: \n"), "what is typed is written after [^1]", JSON.stringify(await file()));
  // The words typed taken back: the reference alone on its line, the caret after it again (its words written: the
  // paragraph holds the reference). Home: before it (the browser's stopped after it), what is typed before it; End:
  // after it, what is typed after it; Backspace right after it takes it and its footnote (its last reference). (A
  // paragraph left empty goes out of the file with them: folder-edit.mjs folderEditEmptied.)
  await t.press("Backspace", 4);
  await t.settle();
  t.check((await file()).includes("\n[^1]\n"), "the words taken back: the reference alone", JSON.stringify(await file()));
  await t.press("Home");
  await t.sleep(200);
  await t.type("前");
  await t.settle();
  t.check((await file()).includes("\n前[^1]\n"), "Home on a line a reference starts: typed before it", JSON.stringify(await file()));
  await t.press("End");
  await t.sleep(200);
  await t.type("尾");
  await t.settle();
  t.check((await file()).includes("\n前[^1]尾\n"), "End on a line ending with a reference: typed after it", JSON.stringify(await file()));
  await t.press("Backspace");
  await t.sleep(200);
  await t.press("Backspace");
  await t.settle();
  const left = await file();
  t.check(left.includes("\n前\n") && !left.includes("[^1]"), "Backspace right after it: the reference gone, its footnote with it", JSON.stringify(left));
  t.check((await cards(t)) === 0, "no card");
}

// "、" and jz under the input method (the user's 2026-12-13: 脚注的/字母，用jz等无法识别): 脚注 found, while composing and
// after Enter put the letters in; a second Enter makes it.
export async function folderFootnoteSlashIme(t, context) {
  const { page } = t;
  const TEXT = "# 斜杠\n\n这里要加一个脚注\n";
  const { file } = await openNote(t, context, TEXT);
  await t.caret("这里要加一个脚注", { where: "end" });
  const client = await page.createCDPSession();
  const menu = () => page.evaluate(() => ({ open: Boolean(document.querySelector(".ge-pop")), first: document.querySelector(".ge-pop-row[data-active] .ge-pop-label")?.textContent ?? null }));
  const key = (type, key, code, keyCode) => client.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  await client.send("Input.insertText", { text: "、" });
  await t.sleep(150);
  await key("rawKeyDown", "Process", "KeyJ", 229);
  await client.send("Input.imeSetComposition", { text: "j", selectionStart: 1, selectionEnd: 1 });
  await key("keyUp", "j", "KeyJ", 74);
  await key("rawKeyDown", "Process", "KeyZ", 229);
  await client.send("Input.imeSetComposition", { text: "j'z", selectionStart: 3, selectionEnd: 3 });
  await key("keyUp", "z", "KeyZ", 90);
  await t.sleep(200);
  const composing = await menu();
  await key("rawKeyDown", "Process", "Enter", 229);
  await client.send("Input.insertText", { text: "jz" });
  await key("keyUp", "Enter", "Enter", 13);
  await t.sleep(200);
  const entered = await menu();
  t.check(composing.open && composing.first === "脚注" && entered.open && entered.first === "脚注", "、 then jz: 脚注 first while composing and after Enter", JSON.stringify({ composing, entered }));
  await t.press("Enter");
  await t.sleep(900);
  await t.type("新脚注");
  await t.settle();
  t.check((await file()) === "# 斜杠\n\n这里要加一个脚注[^1]\n\n[^1]: 新脚注\n", "a second Enter: the footnote made where 、jz was", JSON.stringify(await file()));
}

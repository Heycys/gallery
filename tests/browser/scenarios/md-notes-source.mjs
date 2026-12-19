import fs from "node:fs/promises";
import path from "node:path";
import { settledOf, shownFrame, sourceFolder, stamp, stateOf, toggle } from "./source-view.mjs";

// 批注 on a Markdown file's source view (docs/folders.md "Notes on a Markdown file"): the document view's notes there by their lines
// (a dot in the line numbers, their words marked), the workbench's list and its 定位 (the lines selected, the card beside them), a note
// made of a selection of the source (the button at its end, Ctrl+Alt+M, the card's Enter, Ctrl+Enter and Esc), the front matter and a
// blank line refused (这里没有可以批注的字); back in the document view, the source's notes on their words. The .md (a byte order mark,
// CRLF) the same bytes and time, no commit and no source-edit sent (V2's source half, V11).
// GALLERY_MD_NOTES_SOURCE_SHOTS=<folder>: the pictures, light and dark.

const SHOTS = process.env.GALLERY_MD_NOTES_SOURCE_SHOTS ?? "";
async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const value of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
    await t.sleep(500);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${value}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(250);
}

const BOM = String.fromCharCode(0xfeff);
const LINES = [
  "---", "title: 方案说明", "---", "",
  "# 方案说明", "",
  "开头一段，**很重要**的话在这里。", "",
  "## 第一节", "",
  "第一节的第一段，选中这几个字来批注。", "",
  "- 列表第一项", "- 列表第二项", "",
  "## 第二节", "",
  "第二节只有这一句。", "",
  "最后一段，带一个[链接](https://example.com)。",
];
const TEXT = `${BOM}${LINES.join("\r\n")}\r\n`;
const lineOf = (words) => LINES.findIndex((line) => line.includes(words)) + 1;

// The source page's editor (CodeMirror's own view) in `frame`.
export const SOURCE_VIEW = "document.querySelector('.cm-content').cmTile.root.view";
// Where `words` are in the source's editor (window coordinates of the workbench), brought into its window first.
async function sourceWords(frame, words) {
  const box = await (await frame.frameElement()).boundingBox();
  const at = await frame.evaluate(async ({ words, VIEW }) => {
    const view = eval(VIEW); // eslint-disable-line no-eval
    const text = view.state.doc.toString();
    const from = text.indexOf(words);
    if (from < 0) return null;
    view.dispatch({ effects: view.constructor.scrollIntoView(from, { y: "center" }) });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const start = view.coordsAtPos(from, 1);
    const end = view.coordsAtPos(from + words.length, -1);
    return { left: start.left, top: (start.top + start.bottom) / 2, right: end.right, bottom: (end.top + end.bottom) / 2, from, to: from + words.length };
  }, { words, VIEW: SOURCE_VIEW });
  if (!at) throw new Error(`no words ${words}`);
  return { ...at, left: box.x + at.left, top: box.y + at.top, right: box.x + at.right, bottom: box.y + at.bottom };
}
// `words` selected in the source by the mouse (a press, a drag, a release).
export async function dragSource(t, frame, words) {
  const at = await sourceWords(frame, words);
  await t.page.mouse.move(at.left + 1, at.top);
  await t.page.mouse.down();
  await t.page.mouse.move((at.left + at.right) / 2, (at.top + at.bottom) / 2, { steps: 5 });
  await t.page.mouse.move(at.right - 1, at.bottom, { steps: 5 });
  await t.page.mouse.up();
  await t.sleep(400);
  return at;
}
export const selectionOf = (frame) => frame.evaluate((VIEW) => {
  const view = eval(VIEW); // eslint-disable-line no-eval
  const main = view.state.selection.main;
  return { from: main.from, to: main.to, fromLine: view.state.doc.lineAt(main.from).number, toLine: view.state.doc.lineAt(main.to).number, text: view.state.sliceDoc(main.from, main.to) };
}, SOURCE_VIEW);
// The marks the source shows: the lines with a dot (their numbers), the words marked, the lines filled, those of the one located.
export const marksOf = (frame) => frame.evaluate((VIEW) => {
  const view = eval(VIEW); // eslint-disable-line no-eval
  const lineAt = (node) => view.state.doc.lineAt(view.posAtDOM(node)).number;
  return {
    dots: [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement.cm-note-at")].map((node) => Number(node.textContent)),
    hotDots: [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement.cm-note-at-hot")].map((node) => Number(node.textContent)),
    doneDots: [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement.cm-note-at-done")].map((node) => Number(node.textContent)),
    words: [...document.querySelectorAll(".cm-note-words")].map((node) => node.textContent),
    hot: [...document.querySelectorAll(".cm-note-words-hot")].map((node) => node.textContent),
    lines: [...document.querySelectorAll(".cm-line.cm-note-line")].map(lineAt),
    loaded: Boolean(view.dom.querySelector(".cm-note-words, .cm-note-line")) || document.querySelectorAll(".cm-note-at").length > 0,
  };
}, SOURCE_VIEW);
export const cardOf = (frame) => frame.evaluate(() => {
  const card = document.querySelector("[data-tv-note-card]");
  if (!card) return null;
  const said = card.querySelector(".tvn-said");
  return { of: card.dataset.tvNoteCard, value: card.querySelector("textarea")?.value ?? "", focused: document.activeElement === card.querySelector("textarea"), where: card.querySelector(".lr-where")?.textContent ?? "", said: said && !said.hidden ? said.textContent : "", bad: Boolean(said?.hasAttribute("data-bad")), border: getComputedStyle(card).borderTopWidth };
});
export const buttonOf = (frame) => frame.evaluate(() => {
  const button = document.querySelector("[data-tv-note-add]");
  if (!button || button.hidden) return null;
  const rect = button.getBoundingClientRect();
  const style = getComputedStyle(button);
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, border: style.borderTopWidth, text: button.textContent.trim(), icon: Boolean(button.querySelector("svg")) };
});
export const ctrlAltM = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Alt");
  await t.page.keyboard.press("KeyM");
  await t.page.keyboard.up("Alt");
  await t.page.keyboard.up("Control");
  await t.sleep(350);
};
const ctrlEnter = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.up("Control");
  await t.sleep(300);
};
// The format bar's 批注 on the document's page, wherever the reader's order puts it: on the bar its button, in 更多 (its default
// place since the user's 2026-12-18) the list opened and its row pressed.
async function pressNoteRow(t, frame) {
  const box = await (await frame.frameElement()).boundingBox();
  const centre = (selector) => frame.evaluate((selector) => { const node = document.querySelector(selector); if (!node || node.getClientRects().length === 0) return null; const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; }, selector);
  const press = async (at) => {
    await t.page.mouse.click(box.x + at.x, box.y + at.y);
    await t.sleep(250);
  };
  const tile = await centre('.ge-format:not([hidden]) .ge-format-row > .ge-tool[data-tool="annotate"]:not([aria-disabled="true"])');
  if (tile) return (await press(tile), true);
  const more = await centre('.ge-format:not([hidden]) .ge-format-row > .ge-tool[data-tool="more"]');
  if (!more) return false;
  if (!(await centre(".ge-format:not([hidden]) .ge-more:not([hidden])"))) await press(more);
  const row = await centre('.ge-format:not([hidden]) .ge-more:not([hidden]) > .ge-more-item[data-tool="annotate"]:not([hidden], [aria-disabled="true"])');
  if (!row) return false;
  await press(row);
  return true;
}
// A row's ··· in the workbench's list opened and its `label` pressed.
export async function rowAction(t, { noteRowMore, waitFor }, row, label) {
  if (!(await t.page.$(".annot-list"))) await t.page.evaluate(() => document.querySelector(".annot-btn")?.click());
  if (!(await waitFor(t, async () => (await listRows(t))?.some((each) => each.label === row), 4000))) return false;
  await noteRowMore(t, row);
  const has = await waitFor(t, () => t.page.evaluate((label) => [...document.querySelectorAll(".menu-sub .mi-label")].some((node) => node.textContent === label), label), 4000);
  if (!has) return false;
  await t.page.evaluate((label) => [...document.querySelectorAll(".menu-sub .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label).click(), label);
  await t.sleep(400);
  return true;
}
const undoToast = (t) => t.page.evaluate(() => { const button = [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === "撤销"); button?.click(); return Boolean(button); });
export const listRows = (t) => t.page.evaluate(() => {
  const list = document.querySelector(".annot-list");
  if (!list) return null;
  return [...list.querySelectorAll(".menu-scroll .menu-item")].map((node) => ({ label: node.querySelector(".mi-line:not(.mi-detail)")?.textContent ?? "", detail: node.querySelector(".mi-detail")?.textContent ?? "" }));
});

export async function mdNotesSource(t, context) {
  const { openHome, waitFor, workbenchPost, dragWords, clickAt, noteListRow } = context;
  await t.page.setViewport({ width: 1440, height: 900 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "md-notes-source", { "方案.md": TEXT });
  const file = path.join(made.root, "方案.md");
  const id = await made.idOf("方案.md");
  const sent = [];
  t.page.on("request", (request) => { if (/\/__gallery\/(edit\/commit|folder\/source-edit)/.test(request.url())) sent.push(request.url()); });
  const notesFile = path.join(t.root, "data", "documents", id, "annotations.json");
  const kept = async () => { const held = await fs.readFile(notesFile, "utf8").catch(() => null); return held === null ? [] : JSON.parse(held).items; };
  const byText = async (words) => (await kept()).find((item) => item.text === words) ?? null;
  await made.click("方案.md");
  let doc = await shownFrame(t, waitFor, id);
  t.check(Boolean(doc), "the document shows");
  if (!doc) return;
  await t.sleep(1200);
  doc = await shownFrame(t, waitFor, id);
  const before = await settledOf(t, file, id);
  const same = async (label) => t.check((await stamp(file)) === before.file && sent.length === 0, `${label}: the .md the same bytes and time, no commit, no source-edit`, JSON.stringify(sent));

  // A note made in the document view, on words.
  await dragWords(t, doc, "选中这几个字来");
  t.check(await pressNoteRow(t, doc), "the document's format bar: 批注");
  await t.type("改短一点");
  t.check(await waitFor(t, async () => Boolean(await byText("改短一点")), 8000), "the document view's note kept");
  await t.press("Enter");
  await t.sleep(300);
  const first = await byText("改短一点");
  await same("a note in the document view");

  // The source view: its dot at the note's line, its words marked; the list has it with its id.
  t.check(await toggle(t, "source", false), "the top bar's 源码");
  const source = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(source), "the source view shows");
  if (!source) return;
  const at = lineOf("选中这几个字来");
  t.check(await waitFor(t, async () => (await marksOf(source)).dots.includes(at), 8000), "a dot at the note's line", JSON.stringify(await marksOf(source)));
  const marks = await marksOf(source);
  t.check(marks.words.join("") === "选中这几个字来", "its words marked, those alone", JSON.stringify(marks));
  await shoot(t, "1-marks");
  // The dot's words as the pointer rests on it.
  const dot = await source.evaluate(() => { const rect = document.querySelector(".cm-gutterElement.cm-note-at").getBoundingClientRect(); return { x: rect.right - 6, y: rect.top + rect.height / 2 }; });
  const box = await (await source.frameElement()).boundingBox();
  await t.page.mouse.move(box.x + dot.x - 30, box.y + dot.y, { steps: 2 });
  await t.page.mouse.move(box.x + dot.x, box.y + dot.y, { steps: 3 });
  t.check(await waitFor(t, () => source.evaluate(() => document.querySelector(".ge-tip")?.textContent ?? "").then((words) => words === "改短一点"), 3000), "its words over the dot", await source.evaluate(() => document.querySelector(".ge-tip")?.textContent ?? ""));
  // A press on it: its card, the caret in it (no selection of the line started); Esc closes it, the caret back in the text.
  await t.page.mouse.click(box.x + dot.x, box.y + dot.y);
  t.check(await waitFor(t, async () => (await cardOf(source))?.value === "改短一点" && (await cardOf(source)).focused, 3000), "a press on the dot: its card, the caret in it", JSON.stringify(await cardOf(source)));
  t.check((await selectionOf(source)).text === "", "no selection started by the press", JSON.stringify(await selectionOf(source)));
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await cardOf(source)) && (await source.evaluate(() => Boolean(document.activeElement?.closest(".cm-editor")))), 2000), "Esc: closed, the caret back in the text");
  await t.page.mouse.move(box.x + 700, box.y + 600, { steps: 2 });
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".annot-btn"))), 5000), "the top bar's 批注 shows (the source view has notes)");
  await clickAt(t, ".annot-btn");
  t.check(await waitFor(t, async () => (await listRows(t))?.some((row) => row.label === "改短一点"), 6000), "the list has the document view's note", JSON.stringify(await listRows(t)));
  // 定位: its lines selected and at the top, its marks the stronger, its card beside them.
  await noteListRow(t, "改短一点");
  t.check(await waitFor(t, async () => (await selectionOf(source)).fromLine === at, 4000), "定位: its line selected", JSON.stringify(await selectionOf(source)));
  t.check(await waitFor(t, async () => (await cardOf(source))?.value === "改短一点", 4000), "its card beside it, its words", JSON.stringify(await cardOf(source)));
  t.check(await waitFor(t, async () => (await marksOf(source)).hot.join("") === "选中这几个字来", 3000), "its words marked the stronger", JSON.stringify(await marksOf(source)));
  t.check((await cardOf(source))?.border === "0px", "the card has no line round it");
  await shoot(t, "2-locate");
  // (The list pressed, the keys are the workbench's: the source's text given them back, Esc there closes the card.)
  await source.evaluate(() => document.querySelector(".cm-content").focus());
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await cardOf(source)), 2000), "Esc closes it", JSON.stringify(await cardOf(source)));

  // A note of a selection of the source: the button at its end, its card, Enter.
  const words = await dragSource(t, source, "第二节只有这一句");
  const button = await buttonOf(source);
  t.check(Boolean(button) && button.icon && button.text === "" && button.border === "0px", "a button with the note's icon alone, no line round it", JSON.stringify(button));
  t.check(button && Math.abs(button.left + box.x - (words.right + 4)) < 30 && button.bottom + box.y <= words.top + 6, "at the selection's end, over it", JSON.stringify({ button, words }));
  await shoot(t, "3-button");
  await source.evaluate(() => document.querySelector("[data-tv-note-add]").click());
  t.check(await waitFor(t, async () => (await cardOf(source))?.of === "new" && (await cardOf(source)).focused, 3000), "its card, the caret in it", JSON.stringify(await cardOf(source)));
  t.check((await cardOf(source)).where === `第 ${lineOf("第二节只有这一句")} 行`, "the card says its line", JSON.stringify(await cardOf(source)));
  await t.type("这一句要展开");
  await shoot(t, "4-card");
  await t.press("Enter");
  t.check(await waitFor(t, async () => Boolean(await byText("这一句要展开")), 8000), "kept by Enter");
  const fromSource = await byText("这一句要展开");
  t.check(fromSource?.anchor.kind === "text" && fromSource.anchor.quote.includes("第二节只有这一句") && fromSource.place?.startLine === lineOf("第二节只有这一句") && fromSource.place.exact === true, "on those words, its line of the .md", JSON.stringify(fromSource));
  t.check(await waitFor(t, async () => !(await cardOf(source)), 2000), "the card closed");
  t.check(await waitFor(t, async () => (await marksOf(source)).dots.includes(lineOf("第二节只有这一句")), 4000), "its dot", JSON.stringify(await marksOf(source)));
  await same("a note of the source's words");

  // Ctrl+Alt+M with words selected: its card; Ctrl+Enter keeps it. Words across two items of a list.
  await dragSource(t, source, "列表第一项\n- 列表第二项");
  await ctrlAltM(t);
  t.check(await waitFor(t, async () => (await cardOf(source))?.of === "new", 3000), "Ctrl+Alt+M: its card", JSON.stringify(await cardOf(source)));
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".annot-list")))), "not the workbench's list");
  t.check((await cardOf(source)).where === `第 ${lineOf("列表第一项")}–${lineOf("列表第二项")} 行`, "its lines", JSON.stringify(await cardOf(source)));
  await t.type("两项合成一项");
  await ctrlEnter(t);
  t.check(await waitFor(t, async () => Boolean(await byText("两项合成一项")), 8000), "kept by Ctrl+Enter");
  t.check((await byText("两项合成一项"))?.anchor.blocks.length === 2, "on the two items", JSON.stringify(await byText("两项合成一项")));
  t.check(await waitFor(t, async () => { const words = (await marksOf(source)).words; return words.includes("列表第一项") && words.includes("列表第二项") && !words.some((each) => each.includes("-")); }, 4000), "its words marked line by line, the items' marks left out", JSON.stringify(await marksOf(source)));
  // Esc with words typed: kept, closed.
  await dragSource(t, source, "开头一段");
  await ctrlAltM(t);
  await t.type("开头改改");
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => Boolean(await byText("开头改改")), 8000), "Esc keeps what it holds");
  t.check(await waitFor(t, async () => !(await cardOf(source)), 2000), "and closes it");

  // The front matter and a blank line: none, said in the card, its words kept there.
  await dragSource(t, source, "title: 方案说明");
  await ctrlAltM(t);
  await t.type("改标题");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await cardOf(source))?.said === "这里没有可以批注的字", 5000), "the front matter: 这里没有可以批注的字", JSON.stringify(await cardOf(source)));
  t.check((await cardOf(source)).value === "改标题" && (await cardOf(source)).bad, "its words kept in the card", JSON.stringify(await cardOf(source)));
  t.check(!(await byText("改标题")), "none kept");
  await shoot(t, "5-none");
  await t.page.keyboard.press("Escape");
  await t.sleep(400);
  t.check(!(await byText("改标题")), "Esc: still none kept");
  // Ctrl+Alt+M with nothing selected: the workbench's list (its own key).
  await source.evaluate((VIEW) => { const view = eval(VIEW); view.dispatch({ selection: { anchor: 0 } }); view.focus(); }, SOURCE_VIEW); // eslint-disable-line no-eval
  await ctrlAltM(t);
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".annot-list"))), 3000), "Ctrl+Alt+M with nothing selected: the workbench's list");
  t.check(await waitFor(t, async () => (await listRows(t))?.filter((row) => row.label).length === 4, 4000), "the list has the four", JSON.stringify(await listRows(t)));
  const rows = (await listRows(t)) ?? [];
  t.check(rows.map((row) => row.label).join() === "开头改改,改短一点,两项合成一项,这一句要展开", "in the order of their lines", rows.map((row) => row.label).join());
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
  // The list's ···: 标为已完成 (its dot put away: nothing of a resolved one drawn but from the list's row, the user's 2026-12-17);
  // 删除这条批注 and 撤销 (back, heard by the source's stream).
  t.check(await rowAction(t, context, "两项合成一项", "标为已完成") && await waitFor(t, async () => (await byText("两项合成一项"))?.status === "resolved", 5000), "标为已完成: resolved", JSON.stringify(await byText("两项合成一项")));
  t.check(await waitFor(t, async () => { const now = await marksOf(source); return !now.doneDots.includes(lineOf("列表第一项")) && !now.dots.includes(lineOf("列表第一项")) && now.dots.includes(lineOf("开头一段")); }, 4000), "its dot put away, the others there", JSON.stringify(await marksOf(source)));
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
  t.check(await rowAction(t, context, "开头改改", "删除这条批注") && await waitFor(t, async () => !(await byText("开头改改")), 5000), "删除这条批注: gone");
  t.check(await waitFor(t, async () => !(await marksOf(source)).dots.includes(lineOf("开头一段")), 4000), "its dot gone", JSON.stringify(await marksOf(source)));
  t.check(await waitFor(t, () => undoToast(t), 4000) && await waitFor(t, async () => Boolean(await byText("开头改改")), 5000), "撤销: back");
  t.check(await waitFor(t, async () => (await marksOf(source)).dots.includes(lineOf("开头一段")), 5000), "its dot again (the stream's notes)", JSON.stringify(await marksOf(source)));
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
  await same("the source view's notes");

  // Back in the document view: the source's notes on their words.
  t.check(await toggle(t, "source", true), "源码 off");
  doc = await shownFrame(t, waitFor, id);
  t.check(Boolean(doc), "the document view again");
  if (!doc) return;
  const ids = { first: first?.id, source: fromSource?.id };
  t.check(await waitFor(t, async () => {
    const overlay = await doc.evaluate(() => window.__galleryOverlays().annotations).catch(() => null);
    return overlay && overlay.found.includes(ids.source) && overlay.found.includes(ids.first) && overlay.quotes[ids.source]?.includes("第二节只有这一句");
  }, 8000), "the note made in the source on its words there, the document view's too", JSON.stringify(await doc.evaluate(() => window.__galleryOverlays().annotations).catch(() => null)));
  await shoot(t, "6-document");
  await same("back in the document view");
  t.check((await kept()).length === 4, "four kept", JSON.stringify(await kept()));

  // The reader's own lines typed in the source (B3) above the notes: once written, the dots at their new lines.
  t.check(await toggle(t, "source", false), "源码 again");
  const again = await shownFrame(t, waitFor, id, "source");
  if (!again) return void t.check(false, "the source view again");
  t.check(await waitFor(t, () => again.evaluate(() => document.documentElement.dataset.editGate === "edit").catch(() => false), 8000), "its gate: edit");
  t.check(await waitFor(t, async () => (await marksOf(again)).dots.includes(at), 6000), "the dots as they were", JSON.stringify(await marksOf(again)));
  await again.evaluate((VIEW) => { const view = eval(VIEW); view.dispatch({ selection: { anchor: view.state.doc.line(7).from } }); view.focus(); }, SOURCE_VIEW); // eslint-disable-line no-eval
  await t.type("读者加的一行");
  await t.press("Enter");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("读者加的一行\r\n\r\n开头一段"), 8000), "the reader's lines written into the .md (its CRLF)");
  t.check(await waitFor(t, async () => { const now = await marksOf(again); return now.dots.includes(at + 2) && !now.dots.includes(at); }, 8000), "the note's dot two lines down", JSON.stringify(await marksOf(again)));
  t.check((await marksOf(again)).words.join("").includes("选中这几个字来"), "its words marked there", JSON.stringify(await marksOf(again)));
}

// A file with no annotations.json: its source view asks nothing of its notes and draws none (D14), its address alone opened (no
// document view before it), nothing kept of it, while another file's notes are asked for (the server then tells every page
// listening the version of its own: "" for none, no read for it).
export async function mdNotesSourceNone(t, context) {
  const { openHome, waitFor, workbenchPost } = context;
  await t.page.setViewport({ width: 1280, height: 860 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "md-notes-source-none", { "空.md": "# 空\n\n一段，没有批注。\n", "另一篇.md": "# 另一篇\n\n它的批注被问到。\n" });
  const id = await made.idOf("空.md");
  const otherId = await made.idOf("另一篇.md");
  const asked = [];
  t.page.on("request", (request) => { if (request.url().includes("/__gallery/edit/annotations")) asked.push(`${request.method()} ${request.url()}`); });
  await t.page.evaluate(({ folder, id }) => { location.hash = `#~${folder}/${id}?view=source`; }, { folder: made.folder.id, id });
  const source = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(source), "the source view shows, by its address");
  if (!source) return;
  await t.sleep(800);
  // Another file's notes asked for (as the command line or another tab would).
  const origin = new URL(t.home()).origin;
  const { token } = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const other = await (await fetch(`${origin}/~${made.folder.id}/__gallery/edit/annotations?slug=${otherId}`, { headers: { Origin: origin, "X-Gallery-Token": token } })).json();
  t.check(other.ok === true, "another file's notes asked for", JSON.stringify(other).slice(0, 200));
  await t.sleep(2000);
  t.check(asked.length === 0, "nothing asked of its notes", asked.join(", "));
  t.check((await stateOf(t, id)) === "", "nothing kept of it (no ids, no versions)", await stateOf(t, id));
  t.check(!(await marksOf(source)).loaded, "no marks drawn");
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".annot-btn")))), "no 批注 in the top bar");
}

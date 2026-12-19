import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { settledOf, shownFrame, sourceFolder, stamp } from "./source-view.mjs";

// 批注 on a Markdown document's page (docs/folders.md "Notes on a Markdown file", docs/editor.md "Annotations"): a Gallery
// document's, kept in the data folder, never in the .md.
// mdNotesBytes   every way in and everything done with them on the page and in the workbench's list: words (the format bar's 批注,
//                on the bar before 更多: the user's 2026-12-16), words across blocks, a block by the button beside it and by Ctrl+Alt+M, in each
//                kind of block Markdown has; its card's words changed, deleted, emptied, 撤销; the list's 定位, 标为已完成, 恢复为未处理, an
//                Agent's done (已完成 at once), 复制批注, 复制这一条给 Agent, 删除已完成, 全部删除, each 撤销; Ctrl+S, the page opened again: the .md (a byte order
//                mark, CRLF, a hard break's two spaces, a tab at a line's end, no line end at its end) is the same bytes with the same
//                time, no commit was sent, its history has no version more.
// mdNotesAgent   an Agent writing the .md under them: ten lines before them, a section moved to the end, other emphasis marks and a
//                link put on: each on its words, its lines the new ones; the paragraph taken out and its sentence written in two
//                sections: 有几处分不清, placed again on the second; a paragraph taken out, a line's sentence replaced by another: 找不到
//                原来的位置, never on the line it was on. What the list and 复制批注 are told of each: its lines, whether they may have moved.
// mdNotesTyping  the reader typing, annotating and an Agent writing at once: the reader's words and the Agent's in the file, each
//                note there with the version of the file it was made of, one on a paragraph just typed too.
// mdNotesCards   how they look on a Markdown page: the cards in the margin and the marks in the text, the markers with no room, the
//                column standing where it stands with them from the page's first frame; one lost and one ambiguous apart in the list;
//                a file past 2 MB shown as its text, its notes kept, a new one refused there waiting in the browser until it is small again.
// mdNotesLostTyping  lost and ambiguous ones on a long page while the reader types elsewhere: the page's blocks not read again on each
//                key for them, each back as soon as its words are.
// mdNotesCross   a Markdown file's 批注 and a reference copied of a code file's lines at once, an Agent writing both: each placed by
//                its own rule (the notes by their words, the reference by its version), neither file written but by the Agent.
// GALLERY_MD_NOTES_SHOTS=<folder>: the pictures, light and dark.

const SHOTS = process.env.GALLERY_MD_NOTES_SHOTS ?? "";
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
  "---", "title: 方案说明", "tags: [方案, 草稿]", "---", "",
  "# 方案说明", "",
  "开头一段，**很重要**的话在这里，后面接着写。  ", "同一段的第二行。", "",
  "## 第一节", "",
  "第一节的第一段，选中这几个字来批注。", "",
  "- 列表第一项", "- 列表第二项，里面有 *斜体* 的字", "  - 子项", "",
  "- [ ] 一件待办", "- [x] 做完的", "",
  "> 引用里的一句话。", "",
  "> [!NOTE]", "> 提示里的话。", "",
  "| 名称 | 说明 |", "| --- | --- |", "| 甲 | 表格里的字 |", "",
  "```js", "const a = 1;", "```", "",
  "公式 $a^2+b^2$ 在一段里。\t", "",
  "$$", "E = mc^2", "$$", "",
  '<div align="center"><b>居中的网页块</b></div>', "",
  "脚注在这里[^1]。", "",
  "---", "",
  "## 第二节", "",
  "第二节的段落，字要留着。", "",
  "[^1]: 脚注的内容。",
];
const RICH = `${BOM}${LINES.join("\r\n")}`; // no line end at its end
const hash16 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

// The folder with 方案.md (`text`), its page open in the workbench, `width` wide; what is asked of its 批注 and its commits listened
// for (`asked`: the .md's own, "POST /__gallery/edit/annotations 200").
async function openNote(t, context, name, text, { width = 1440 } = {}) {
  const { openHome, waitFor, workbenchPost } = context;
  await t.page.setViewport({ width, height: 900 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, name, { "方案.md": text });
  const file = path.join(made.root, "方案.md");
  const id = await made.idOf("方案.md");
  const asked = [];
  t.page.on("response", (response) => {
    const route = /\/__gallery\/edit\/(commit|annotations)/.exec(response.url());
    if (route && response.url().includes(`/~${made.folder.id}/`)) asked.push(`${response.request().method()} ${route[1]} ${response.status()}`);
  });
  const requested = [];
  t.page.on("request", (request) => { if (request.url().includes(`/~${made.folder.id}/__gallery/edit/commit`)) requested.push((request.postData() ?? "").slice(0, 300)); });
  await made.click("方案.md");
  const frame = await shownFrame(t, waitFor, id);
  t.check(Boolean(frame), "the document shows");
  const notesFile = path.join(t.root, "data", "documents", id, "annotations.json");
  const kept = async () => { const held = await fs.readFile(notesFile, "utf8").catch(() => null); return held === null ? null : JSON.parse(held).items; };
  const route = async (method, { query = "", body = null } = {}) => {
    const origin = new URL(t.home()).origin;
    const { token } = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
    const response = await fetch(`${origin}/~${made.folder.id}/__gallery/edit/annotations${method === "GET" ? `?slug=${id}${query}` : ""}`, {
      method, headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": token }, ...(body ? { body: JSON.stringify({ slug: id, ...body }) } : {}),
    });
    return response.json();
  };
  return {
    ...made, file, id, frame, asked, commits: requested, kept,
    get: (query) => route("GET", { query }), post: (body) => route("POST", { body }),
    byText: async (words) => (await kept())?.find((item) => item.text === words) ?? null,
    again: async () => shownFrame(t, waitFor, id),
    reopen: async () => { await openHome(t); await waitFor(t, () => made.idOf("方案.md"), 10000); await made.click("方案.md"); return shownFrame(t, waitFor, id); },
  };
}

// The document's versions its history holds (as the history dialog asks them).
async function versionsOf(t, folder, slug) {
  return t.page.evaluate(async ({ folder, slug }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/edit/history`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, action: "versions", all: true }) });
    return (await response.json()).versions ?? [];
  }, { folder: folder.id, slug });
}

const notesIn = (frame) => frame.evaluate(() => window.__galleryOverlays().annotations).catch(() => ({}));
// The format bar's 批注, wherever the reader's order puts it: on the bar its button, in 更多 (a Markdown page's default place since
// the user's 2026-12-18) the list opened and its row pressed.
async function pressRow(t, frame) {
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
// What is written in the card open now, saved and closed by Enter.
async function write(t, context, at, words) {
  await t.type(words);
  const saved = await context.waitFor(t, async () => Boolean(await at.byText(words)), 8000);
  await t.press("Enter");
  await t.sleep(250);
  return saved;
}
async function annotate(t, context, at, frame, quote, words) {
  await context.dragWords(t, frame, quote);
  if (!(await pressRow(t, frame))) return false;
  return write(t, context, at, words);
}
const ctrlAltM = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Alt");
  await t.page.keyboard.press("KeyM");
  await t.page.keyboard.up("Alt");
  await t.page.keyboard.up("Control");
  await t.sleep(300);
};
// Where words are in the frame (window coordinates of the workbench): their first character's left and their last one's right.
async function wordsAt(frame, words) {
  const box = await (await frame.frameElement()).boundingBox();
  const at = await frame.evaluate((words) => {
    const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const start = node.data.indexOf(words);
      if (start < 0 || !node.parentElement.getClientRects().length || node.parentElement.closest("[aria-hidden='true'], .katex-mathml")) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + words.length);
      const rects = [...range.getClientRects()];
      if (rects[0].top < 60 || rects.at(-1).bottom > innerHeight - 80) node.parentElement.scrollIntoView({ block: "center" });
      const now = [...range.getClientRects()];
      return { left: now[0].left, top: now[0].top + now[0].height / 2, right: now.at(-1).right, bottom: now.at(-1).top + now.at(-1).height / 2 };
    }
    return null;
  }, words);
  if (!at) throw new Error(`no words ${words}`);
  return { left: box.x + at.left, top: box.y + at.top, right: box.x + at.right, bottom: box.y + at.bottom };
}
async function caretIn(t, frame, words) {
  const at = await wordsAt(frame, words);
  await t.sleep(150);
  const now = await wordsAt(frame, words);
  await t.page.mouse.click((now.left ?? at.left) + 2, now.top);
  await t.sleep(250);
}
async function dragAcross(t, frame, from, to) {
  await wordsAt(frame, to);
  const start = await wordsAt(frame, from);
  const end = await wordsAt(frame, to);
  await t.page.mouse.move(start.left + 1, start.top);
  await t.page.mouse.down();
  await t.page.mouse.move((start.left + end.right) / 2, (start.top + end.bottom) / 2, { steps: 6 });
  await t.page.mouse.move(end.right - 1, end.bottom, { steps: 6 });
  await t.page.mouse.up();
  await t.sleep(450);
}

// The workbench's list of 批注.
const listNow = (t) => t.page.evaluate(() => {
  const list = document.querySelector(".annot-list");
  if (!list) return null;
  return {
    tabs: [...list.querySelectorAll(".annot-tab")].map((node) => `${node.dataset.tab}:${node.querySelector(".annot-tab-n")?.textContent}${node.classList.contains("on") ? "*" : ""}`).join(" "),
    lines: [...list.querySelectorAll(".menu-head, .menu-scroll .menu-item")].map((node) => (node.classList.contains("menu-head") ? `head:${node.textContent}` : (node.querySelector(".mi-line") ?? node.querySelector(".mi-label"))?.textContent ?? node.textContent)),
  };
});
async function openList(t, { clickAt, waitFor }, until = () => true) {
  if (!(await t.page.$(".annot-list"))) await clickAt(t, ".annot-btn");
  await waitFor(t, async () => { const now = await listNow(t); return Boolean(now) && until(now); }, 5000);
  return listNow(t);
}
async function closeList(t, { waitFor }) {
  if (await t.page.$(".annot-list")) await t.page.evaluate(() => document.querySelector(".annot-btn")?.click());
  return waitFor(t, () => t.page.evaluate(() => !document.querySelector(".annot-list")), 3000);
}
// A row of the list brought into its window (twelve are more than it shows).
const rowInView = (t, row) => t.page.evaluate((row) => [...document.querySelectorAll(".annot-list .menu-scroll .menu-item")].find((node) => node.textContent.includes(row))?.scrollIntoView({ block: "nearest" }), row);
// A row's ··· opened and its `label` pressed.
async function rowAction(t, context, row, label) {
  await openList(t, context, (now) => now.lines.some((line) => line.includes(row)));
  await rowInView(t, row);
  await context.noteRowMore(t, row);
  const labels = () => t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .mi-label")].map((node) => node.textContent));
  if (!(await context.waitFor(t, async () => (await labels()).includes(label), 4000))) return labels();
  await t.page.evaluate((label) => [...document.querySelectorAll(".menu-sub .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label).click(), label);
  await t.sleep(300);
  return true;
}
const pressTab = (t, words) => t.page.evaluate((words) => { const tab = [...document.querySelectorAll(".annot-list .annot-tab")].find((node) => node.textContent.includes(words)); tab?.click(); return Boolean(tab); }, words);
const undoToast = (t) => t.page.evaluate(() => { const button = [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === "撤销"); button?.click(); return Boolean(button); });
const catchCopies = (t) => t.page.evaluate(() => {
  window.__copied = null;
  navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
  navigator.clipboard.writeText = async (text) => { window.__copied = text; };
});
const copiedNow = (t) => t.page.evaluate(() => window.__copied);

export async function mdNotesBytes(t, context) {
  const { waitFor, toastText, clickIn } = context;
  const at = await openNote(t, context, "md-notes", RICH);
  const { frame, file, kept, byText } = at;
  if (!frame) return;
  const before = await settledOf(t, file, at.id);
  const versions = (await versionsOf(t, at.folder, at.id)).length;
  t.check(await waitFor(t, () => at.asked.includes("GET annotations 200"), 5000), "the page asks for its 批注, answered 200", at.asked.join(", "));
  const same = async (label) => t.check((await stamp(file)) === before.file && at.commits.length === 0, `${label}: the .md the same bytes and time, no commit`, JSON.stringify(at.commits));

  const lineOf = (words) => LINES.findIndex((line) => line.includes(words)) + 1;

  // Every block of the page has an id the file's view gives it: none waits for a commit to name it.
  const unnamed = await frame.evaluate(() => [...document.querySelectorAll("main [data-ge-unit-kind]")].filter((node) => !node.getAttribute("data-block-id")).map((node) => `${node.localName}.${node.className}`));
  t.check(unnamed.length === 0, "every block has its id", unnamed.join());

  // A block by the button beside it (while no card stands in its place).
  const heading = await wordsAt(frame, "第一节");
  const column = await frame.evaluate(() => document.querySelector("main.doc-page").getBoundingClientRect().right) + (await (await frame.frameElement()).boundingBox()).x;
  await t.page.mouse.move(heading.left + 10, heading.top, { steps: 3 });
  await t.page.mouse.move(column - 30, heading.top, { steps: 6 });
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".ge-note-add")?.isConnected)), 3000), "the button beside a heading");
  await clickIn(t, frame, ".ge-note-add");
  t.check(await write(t, context, at, "换个标题"), "a block annotated by the button beside it");
  t.check((await byText("换个标题"))?.anchor.kind === "blocks" && (await byText("换个标题")).place?.startLine === lineOf("## 第一节") && (await byText("换个标题")).place.exact === false, "the block whole, its lines not exact", JSON.stringify(await byText("换个标题")));
  // Words, from the format bar: 批注 in 更多 (the user's 2026-12-18; on the bar before 更多 by his 2026-12-16), 代码 and 公式 on
  // the bar; nothing under the type row.
  await context.dragWords(t, frame, "选中这几个字来");
  const bar = await frame.evaluate(() => {
    const note = document.querySelector('.ge-format:not([hidden]) .ge-more > .ge-more-item[data-tool="annotate"]:not([hidden])');
    const tools = [...document.querySelectorAll(".ge-format .ge-format-box .ge-tool")].filter((node) => node.getClientRects().length > 0).map((node) => node.dataset.tool).join();
    const turn = document.querySelector(".ge-format .ge-format-turn");
    return note && { label: note.getAttribute("aria-label"), off: note.getAttribute("aria-disabled") === "true", tools, last: turn === document.querySelector(".ge-format .ge-format-box").lastElementChild, rows: document.querySelectorAll(".ge-format:not([hidden]) .ge-format-note").length };
  });
  t.check(bar?.label === "批注" && !bar.off && bar.last && bar.rows === 0 && bar.tools === "brush,bold,italic,strike,clear,code,formula,more", "the format bar: 代码, 公式 before 更多, 批注 in 更多, nothing below the type row", JSON.stringify(bar));
  await shoot(t, "1-format-bar");
  t.check(await pressRow(t, frame), "批注 pressed");
  t.check(await write(t, context, at, "改短一点"), "words annotated, saved");
  const first = await byText("改短一点");
  t.check(first?.anchor.kind === "text" && first.anchor.quote === "选中这几个字来" && first.version === hash16(RICH) && first.place?.startLine === lineOf("选中这几个字来") && first.place.exact, "on its words, the file's version, its line of the .md", JSON.stringify(first));
  await same("words annotated");
  // Bold words, a part of a bold word, words of a hard break's two lines.
  t.check(await annotate(t, context, at, frame, "很重要", "哪里重要"), "bold words annotated");
  t.check((await byText("哪里重要"))?.place?.startLine === lineOf("很重要") && (await byText("哪里重要")).place.exact, "their line", JSON.stringify(await byText("哪里重要")));

  // Across blocks, by the keys.
  await dragAcross(t, frame, "列表第一项", "列表第二项");
  await ctrlAltM(t);
  t.check(await write(t, context, at, "两项合成一项"), "words across two items annotated by Ctrl+Alt+M");
  const across = await byText("两项合成一项");
  t.check(across?.anchor.blocks.length === 2 && across.place?.startLine === lineOf("列表第一项") && across.place.endLine === lineOf("列表第二项"), "both items' ids, from the first's line to the second's", JSON.stringify(across));
  // The caret's block, in each kind of block there is.
  for (const [words, says] of [["做完的", "待办"], ["引用里的一句话", "引用"], ["提示里的话", "提示"], ["const", "代码"], ["在一段里", "公式段"], ["脚注在这里", "脚注段"], ["脚注的内容", "脚注"]]) {
    await caretIn(t, frame, words);
    await ctrlAltM(t);
    const saved = await write(t, context, at, `${says}的批注`);
    const item = await byText(`${says}的批注`);
    t.check(saved && item?.anchor.kind === "blocks" && item.place?.startLine <= lineOf(words) && item.place.endLine >= lineOf(words), `${says}: the caret's block by Ctrl+Alt+M, its lines of the .md`, JSON.stringify(item));
  }
  // Words of a table's cell.
  await context.dragWords(t, frame, "表格里的字");
  await ctrlAltM(t);
  t.check(await write(t, context, at, "表格的批注") && (await byText("表格的批注"))?.place?.startLine === lineOf("表格里的字"), "a cell's words, the row's line", JSON.stringify(await byText("表格的批注")));
  await same("every way in");
  const all = (await kept()).length;
  t.check(all === 12 && (await notesIn(frame)).found?.length === all, "each drawn on the page", JSON.stringify(await notesIn(frame)));
  await frame.evaluate(() => scrollTo(0, 0));
  await t.page.mouse.move(700, 880);
  await t.sleep(400);
  await shoot(t, "2-cards");

  // A card's words changed, deleted, emptied, each 撤销.
  const card = (id) => `.ge-note-card[data-note="${id}"]`;
  await clickIn(t, frame, `${card(first.id)} textarea`);
  await t.press("End");
  await t.type("，再短");
  t.check(await waitFor(t, async () => Boolean(await byText("改短一点，再短")), 5000), "its card's words changed, saved");
  await t.combo("Control", "s");
  await t.sleep(600);
  await t.press("Escape");
  await same("its card's words changed, Ctrl+S in it");
  await clickIn(t, frame, `${card(first.id)} textarea`);
  await clickIn(t, frame, `${card(first.id)} .ge-note-delete`);
  t.check(await waitFor(t, async () => !(await byText("改短一点，再短")) && /已删除 1 条批注/.test(await toastText(t)), 5000), "its delete button", await toastText(t));
  t.check(await undoToast(t) && await waitFor(t, async () => Boolean(await byText("改短一点，再短")) && (await notesIn(frame)).found?.length === all, 5000), "撤销: back, with its card");
  await clickIn(t, frame, `${card(first.id)} textarea`);
  await t.combo("Control", "a");
  await t.press("Backspace");
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await byText("改短一点，再短")), 5000) && await undoToast(t) && await waitFor(t, async () => Boolean(await byText("改短一点，再短")), 5000), "emptied: gone; 撤销: back");
  await same("deleted and emptied, 撤销 each");

  // The workbench's list.
  let list = await openList(t, context, (now) => now.tabs.startsWith("open:12"));
  t.check(list?.tabs === "open:12* resolved:0", "the list: twelve open (two tabs)", JSON.stringify(list));
  await shoot(t, "3-list");
  await rowInView(t, "脚注的批注");
  await context.noteListRow(t, "脚注的批注");
  t.check(await waitFor(t, async () => (await notesIn(frame)).card !== null && await frame.evaluate(() => scrollY > 100), 5000), "定位: the page at its footnote, its card in front", JSON.stringify((await notesIn(frame)).card));
  await closeList(t, context);
  await catchCopies(t);
  await openList(t, context);
  await context.noteListRow(t, "复制批注");
  t.check(await waitFor(t, async () => Boolean(await copiedNow(t)), 8000) && (await copiedNow(t)).includes("改短一点，再短") && (await copiedNow(t)).includes(file), "复制批注: the file's path and each note", String(await copiedNow(t)).slice(0, 400));
  await closeList(t, context);
  await catchCopies(t);
  t.check((await rowAction(t, context, "换个标题", "复制这一条给 Agent")) === true && await waitFor(t, async () => Boolean(await copiedNow(t)), 8000) && !(await copiedNow(t)).includes("改短一点"), "复制这一条给 Agent: that one alone", String(await copiedNow(t)).slice(0, 300));
  await closeList(t, context);
  const status = async (words) => (await byText(words))?.status;
  t.check((await rowAction(t, context, "换个标题", "标为已完成")) === true && await waitFor(t, async () => (await status("换个标题")) === "resolved", 5000), "标为已完成: resolved");
  await closeList(t, context);
  await openList(t, context);
  await pressTab(t, "已完成");
  await waitFor(t, async () => (await listNow(t))?.tabs.includes("resolved:1*"), 4000);
  t.check((await rowAction(t, context, "换个标题", "恢复为未处理")) === true && await waitFor(t, async () => (await status("换个标题")) === "open", 5000), "恢复为未处理: open again", JSON.stringify(await listNow(t)));
  await closeList(t, context);
  // An Agent says two are done (gallery notes done's request): 已完成 at once (2026-12-16: no 待你确认); one brought back with a
  // sentence (the folder's route still takes one; the page's 恢复为未处理 sends none).
  const one = await byText("哪里重要");
  const two = await byText("两项合成一项");
  t.check((await at.post({ done: [one.id, two.id] })).ok, "an Agent says two are done");
  // (its card put away at rest since 2026-12-17: notes-done.mjs; what it says out in front, notesDoneCards)
  t.check(await waitFor(t, () => frame.evaluate((id) => !document.querySelector(`.ge-note-card[data-note="${id}"]`), one.id), 8000), "its card put away (已完成)");
  t.check((await status("哪里重要")) === "resolved" && (await status("两项合成一项")) === "resolved", "both resolved on disk");
  await openList(t, context, (now) => now.tabs.includes("resolved:2"));
  await pressTab(t, "已完成");
  await waitFor(t, async () => (await listNow(t))?.tabs.includes("resolved:2*"), 4000);
  await shoot(t, "4-done");
  const doneRows = (await listNow(t))?.lines ?? [];
  t.check(doneRows.some((line) => line.includes("哪里重要")) && doneRows.some((line) => line.includes("两项合成一项")), "both under 已完成", JSON.stringify(doneRows));
  await closeList(t, context);
  t.check((await at.post({ reopen: [two.id], again: "两项都要留着" })).ok, "the other brought back with a sentence");
  t.check(await waitFor(t, async () => frame.evaluate(({ one, two }) => !document.querySelector(`.ge-note-card[data-note="${one}"]`) && document.querySelector(`.ge-note-card[data-note="${two}"] .ge-note-again`)?.textContent === "你上次补充：两项都要留着", { one: one.id, two: two.id }), 8000), "the resolved one's card put away, the other's saying so");
  // 删除已完成, 全部删除, 撤销 each.
  await openList(t, context, (now) => now.tabs.includes("resolved:1"));
  await context.noteListRow(t, "删除已完成");
  t.check(await waitFor(t, async () => (await kept())?.length === 11, 5000) && await undoToast(t) && await waitFor(t, async () => (await kept())?.length === 12, 5000), "删除已完成, 撤销");
  await closeList(t, context);
  await openList(t, context);
  await context.noteListRow(t, "全部删除");
  t.check(await waitFor(t, async () => (await kept()) === null, 8000) && await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-note-card, .ge-note-marker").length === 0), 5000), "全部删除: none kept, the page bare");
  t.check(await undoToast(t) && await waitFor(t, async () => (await kept())?.length === 12 && (await notesIn(frame)).found?.length === 12, 8000), "撤销: all back on the page");
  await same("the list's");

  // Opened again: drawn from the start, still nothing written.
  const again = await at.reopen();
  t.check(await waitFor(t, async () => (await notesIn(again)).found?.length === 12, 10000), "opened again: each there", JSON.stringify(await notesIn(again)));
  await t.sleep(2500);
  await same("opened again");
  t.check((await versionsOf(t, at.folder, at.id)).length === versions, "its history has no version more", String(versions));
  t.check(at.asked.every((line) => line.endsWith(" 200")), "every request of them answered 200", at.asked.filter((line) => !line.endsWith(" 200")).join(", "));
}

// The weekly report an Agent rewrites.
const WEEKLY = [
  "# 周报", "",
  "## 进展", "",
  "第一段：项目按计划推进，接口联调完成。", "",
  "第二段：本周修了三个问题，**登录超时**（最急）。", "",
  "## 风险", "",
  "第三段：服务器扩容还没有批下来，需要再催一次。", "",
  "## 下周", "",
  "第四段：准备发布候选版本。", "",
].join("\n");
const lineIn = (text, words) => text.split("\n").findIndex((line) => line.includes(words)) + 1;
// The words the page marks for its notes, each with the block they stand in.
const markedOn = (frame) => frame.evaluate(() => [...(CSS.highlights.get("ge-note") ?? []), ...(CSS.highlights.get("ge-note-hot") ?? [])].map((range) => ({ words: range.toString(), block: range.startContainer.parentElement?.closest("[data-ge-block]")?.textContent.trim() ?? "" })));
// Someone else writes the file (as an Agent's own editor does), the page taking it in: `seen`, whether the page has it.
async function agentWrites(t, { waitFor }, at, text, seen) {
  await fs.writeFile(at.file, text);
  const taken = await waitFor(t, async () => { at.frame = (await at.again()) ?? at.frame; return at.frame.evaluate(seen).catch(() => false); }, 20000);
  t.check(taken, "the page takes the Agent's write in");
}

export async function mdNotesAgent(t, context) {
  const { waitFor } = context;
  const at = await openNote(t, context, "md-notes-agent", WEEKLY);
  if (!at.frame) return;
  const want = { plain: "写清是谁做的", bold: "怎么修的", whole: "催谁", next: "哪天发" };
  t.check(await annotate(t, context, at, at.frame, "接口联调完成", want.plain), "a plain sentence's words annotated");
  t.check(await annotate(t, context, at, at.frame, "登录超时", want.bold), "bold words annotated");
  await caretIn(t, at.frame, "第三段");
  await ctrlAltM(t);
  t.check(await write(t, context, at, want.whole), "a paragraph annotated whole");
  t.check(await annotate(t, context, at, at.frame, "准备发布候选版本", want.next), "another sentence annotated");
  const ids = {};
  for (const [name, words] of Object.entries(want)) ids[name] = (await at.byText(words)).id;
  // What the server says of one now (its lines of the .md, whether they are the ones it was last on), and what the page draws.
  const saidOf = async (name) => { const answer = await at.get(); return { ...answer.items.find((item) => item.id === ids[name]), state: answer.states[ids[name]]?.state ?? "found", count: answer.states[ids[name]]?.count }; };
  const onLine = (name, line, label) => waitFor(t, async () => { const said = await saidOf(name); return said.state === "found" && said.lines?.start === line && said.stale !== true; }, 8000).then(async (ok) => t.check(ok, label, JSON.stringify(await saidOf(name))));
  const allFound = async (label) => t.check(await waitFor(t, async () => { const now = await notesIn(at.frame); return now.found?.length === 4 && now.lost.length === 0 && Object.keys(now.ambiguous ?? {}).length === 0; }, 8000), label, JSON.stringify(await notesIn(at.frame)));

  // Ten lines before them all.
  const ten = WEEKLY.replace("# 周报\n\n", `# 周报\n\n${["一", "二", "三", "四", "五"].map((n) => `插进来的第${n}句。\n\n`).join("")}`);
  await agentWrites(t, context, at, ten, () => document.querySelector("main").textContent.includes("插进来的第五句"));
  await allFound("ten lines before: each still drawn");
  for (const [name, words] of [["plain", "接口联调完成"], ["bold", "登录超时"], ["whole", "服务器扩容"], ["next", "准备发布"]]) await onLine(name, lineIn(WEEKLY, words) + 10, `ten lines before: ${name} ten lines further`);
  let marked = await markedOn(at.frame);
  t.check(marked.some((each) => each.words === "接口联调完成") && marked.some((each) => each.words === "登录超时" && each.block.startsWith("第二段")), "each mark on its own words", JSON.stringify(marked));

  // A paragraph the Agent just put in, taken in place, annotated: it has the view's id, so no commit names it.
  t.check(await annotate(t, context, at, at.frame, "插进来的第五句", "这句多余"), "a paragraph taken in from the Agent annotated");
  const fifth = await at.byText("这句多余");
  t.check(fifth?.place?.startLine === lineIn(ten, "插进来的第五句") && fifth.version === hash16(ten), "its line, the version it was made of", JSON.stringify(fifth));
  await t.sleep(1200);
  t.check((await fs.readFile(at.file, "utf8")) === ten && at.commits.length === 0, "the .md as the Agent wrote it, no commit", JSON.stringify(at.commits));
  await at.post({ remove: fifth.id });
  await allFound("taken away again");

  // A section moved to the end, other marks of emphasis, a link put on a part of the words.
  const moved = `${ten.replace("## 风险\n\n第三段：服务器扩容还没有批下来，需要再催一次。\n\n", "")}\n## 风险\n\n第三段：服务器扩容还没有批下来，需要再催一次。\n`.replace("**登录超时**", "__登录超时__").replace("接口联调完成", "[接口联调](https://example.com/api)完成");
  await agentWrites(t, context, at, moved, () => document.querySelector("main").textContent.trim().endsWith("需要再催一次。") && Boolean(document.querySelector('main a[href="https://example.com/api"]')));
  await allFound("a section moved, marks changed: each still drawn");
  await onLine("whole", lineIn(moved, "服务器扩容"), "the paragraph followed to the end");
  await onLine("bold", lineIn(moved, "登录超时"), "__ for **: the same words");
  await onLine("plain", lineIn(moved, "[接口联调]"), "a link on a part of them: the same words");
  marked = await markedOn(at.frame);
  t.check(marked.map((each) => each.words).join("").includes("接口联调完成"), "marked across the link", JSON.stringify(marked));

  // The paragraph taken out, its sentence in two sections; a paragraph taken out; a sentence replaced by another on its line.
  const second = "第二段：本周修了三个问题，**登录超时**（最急）。"; // (marks beside punctuation: __ opens and closes there as ** does)
  const last = WEEKLY.replace(`${second}\n\n`, "").replace("## 风险\n", `## 风险\n\n${second}\n`).replace("## 下周\n", `## 下周\n\n${second}\n`)
    .replace("第三段：服务器扩容还没有批下来，需要再催一次。\n\n", "").replace("第四段：准备发布候选版本。", "第四段：先把说明写完。");
  await agentWrites(t, context, at, last, () => document.querySelector("main").textContent.includes("先把说明写完") && !document.querySelector("main").textContent.includes("服务器扩容"));
  t.check(await waitFor(t, async () => { const now = await notesIn(at.frame); return now.ambiguous?.[ids.bold] === 2 && now.lost?.includes(ids.whole) && now.lost.includes(ids.next) && now.found?.join() === ids.plain; }, 8000), "two alike: 有几处分不清, neither taken for it; the one taken out and the one replaced: 找不到原来的位置", JSON.stringify(await notesIn(at.frame)));
  const agreed = await saidOf("bold");
  t.check(agreed.state === "ambiguous" && agreed.count === 2 && agreed.stale === true && (await saidOf("whole")).state === "lost" && (await saidOf("next")).state === "lost", "the server says the same of each", JSON.stringify(agreed));
  const gone = await saidOf("next");
  t.check(gone.stale === true && gone.anchor.quote === "准备发布候选版本" && gone.text === want.next, "its words and the note kept, its lines the ones it was last on, said so: never the sentence on that line now", JSON.stringify(gone));
  t.check(!(await markedOn(at.frame)).some((each) => each.block.startsWith("第四段") || each.block.startsWith("第二段")), "nothing marked on either", JSON.stringify(await markedOn(at.frame)));
  const list = await openList(t, context, (now) => now.lines.includes("head:有几处分不清"));
  t.check(list?.lines.includes("head:找不到原来的位置") && list.lines.includes(want.whole) && list.lines.includes(want.next), "the list: each kind apart", JSON.stringify(list));
  await shoot(t, "5-lost-and-ambiguous");

  // 重新指定位置: the second of the two, its place kept.
  await closeList(t, context);
  t.check((await rowAction(t, context, want.bold, "重新指定位置")) === true && await waitFor(t, async () => (await notesIn(at.frame)).placing === ids.bold, 4000), "重新指定位置: the two lit");
  await shoot(t, "6-placing");
  const box = await (await at.frame.frameElement()).boundingBox();
  const spot = await at.frame.evaluate(() => { const rects = [...document.querySelectorAll("main strong")].filter((node) => node.textContent === "登录超时").map((node) => node.getBoundingClientRect()); const rect = rects[1]; return rect && { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  await t.page.mouse.click(box.x + spot.x, box.y + spot.y);
  const secondLine = last.split("\n").flatMap((line, index) => (line.includes("登录超时") ? [index + 1] : []))[1];
  t.check(await waitFor(t, async () => (await notesIn(at.frame)).found?.includes(ids.bold), 5000), "the second pressed: there", JSON.stringify(await notesIn(at.frame)));
  await onLine("bold", secondLine, "and its line the second's");
  t.check((await fs.readFile(at.file, "utf8")) === last && at.commits.length === 0, "the .md as the Agent wrote it, no commit", JSON.stringify(at.commits));
}

export async function mdNotesTyping(t, context) {
  const { waitFor } = context;
  const at = await openNote(t, context, "md-notes-typing", WEEKLY);
  const { frame, file } = at;
  if (!frame) return;
  // Every text the file has had, by its version.
  const seen = new Map();
  let watching = true;
  const watched = (async () => { while (watching) { const text = await fs.readFile(file, "utf8").catch(() => null); if (text) seen.set(hash16(text), text); await new Promise((resolve) => setTimeout(resolve, 15)); } })();
  const text = () => fs.readFile(file, "utf8");
  try {
    // The reader types in one paragraph, the Agent writes another, the reader annotates a third: none waits for the others.
    await caretIn(t, frame, "第一段");
    await t.press("End");
    await t.type("读者补的一句。");
    await fs.writeFile(file, (await text()).replace("第四段：准备发布候选版本。", "第四段：准备发布候选版本，周三之前。"));
    await context.dragWords(t, frame, "登录超时");
    await ctrlAltM(t);
    t.check(await write(t, context, at, "怎么修的"), "annotated with words not saved and an Agent writing");
    t.check(await waitFor(t, async () => { const now = await text(); return now.includes("接口联调完成。读者补的一句。") && now.includes("候选版本，周三之前。"); }, 15000), "the reader's words and the Agent's both in the file", await text());
    const note = await at.byText("怎么修的");
    t.check(seen.has(note.version) && seen.get(note.version).includes("**登录超时**"), "the note's version is one the file had", JSON.stringify({ version: note.version, had: [...seen.keys()] }));
    t.check(await waitFor(t, async () => { const item = (await at.get()).items.find((each) => each.id === note.id); return item?.lines?.start === lineIn(await text(), "登录超时") && item.stale !== true; }, 8000), "its line the file's now", JSON.stringify((await at.get()).items));

    // The annotated words typed into: the note follows them.
    await caretIn(t, frame, "录超时");
    await t.type("页");
    t.check(await waitFor(t, async () => (await text()).includes("**登页录超时**"), 10000), "typed into the annotated words", await text());
    t.check(await waitFor(t, async () => (await at.byText("怎么修的"))?.anchor.quote === "登页录超时", 8000) && (await notesIn(frame)).found?.includes(note.id), "the note on them as they are now", JSON.stringify(await at.byText("怎么修的")));

    // A paragraph just typed, annotated before it is in the file.
    await caretIn(t, frame, "第三段");
    await t.press("End");
    await t.press("Enter");
    await t.type("刚写的一段，还没存。");
    await ctrlAltM(t);
    t.check(await write(t, context, at, "新段的批注"), "a paragraph just typed annotated");
    t.check(await waitFor(t, async () => (await text()).includes("\n\n刚写的一段，还没存。\n"), 10000), "the paragraph in the file", await text());
    t.check(!/data-block-id|新段的批注|怎么修的/.test(await text()), "no id and no note in the file", await text());
    const fresh = await at.byText("新段的批注");
    t.check(await waitFor(t, async () => { const answer = await at.get(); const item = answer.items.find((each) => each.id === fresh.id); return !answer.states[fresh.id] && item?.lines?.start === lineIn(await text(), "刚写的一段"); }, 8000), "found by the server, its line the paragraph's", JSON.stringify(await at.get()));
    await t.sleep(1500);
    // That paragraph, in the file now, annotated on a part of its words: nothing waits for a commit any more, none is sent.
    const saved = await stamp(file);
    const sent = at.commits.length;
    t.check(await annotate(t, context, at, frame, "还没存", "存了以后的批注"), "the paragraph, in the file now, annotated again");
    await t.sleep(1500);
    t.check((await stamp(file)) === saved && at.commits.length === sent, "the .md the same bytes and time, no commit for it", JSON.stringify(at.commits.slice(sent)));
    // The page opened again, where the view's ids are the file's own: all there.
    const again = await at.reopen();
    t.check(await waitFor(t, async () => (await notesIn(again)).found?.length === 3, 10000), "opened again: all there", JSON.stringify(await notesIn(again)));
    t.check(at.asked.every((line) => line.endsWith(" 200")), "every request answered 200", at.asked.filter((line) => !line.endsWith(" 200")).join(", "));
  } finally {
    watching = false;
    await watched;
  }
}

export async function mdNotesCards(t, context) {
  const { waitFor, clickIn } = context;
  const at = await openNote(t, context, "md-notes-cards", WEEKLY);
  let { frame } = at;
  if (!frame) return;
  t.check(await annotate(t, context, at, frame, "接口联调完成", "写清是谁做的"), "words annotated");
  await caretIn(t, frame, "第三段");
  await ctrlAltM(t);
  t.check(await write(t, context, at, "催谁"), "a block annotated");
  const look = () => frame.evaluate(() => {
    const main = document.querySelector("main.doc-page").getBoundingClientRect();
    return {
      left: main.left,
      right: main.right,
      width: document.documentElement.clientWidth,
      cards: [...document.querySelectorAll(".ge-note-card")].map((card) => { const rect = card.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, border: getComputedStyle(card.querySelector(".ge-note-delete") ?? card).borderTopWidth }; }),
      markers: [...document.querySelectorAll(".ge-note-marker")].map((marker) => { const rect = marker.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top }; }),
    };
  });
  const wide = await look();
  t.check(wide.cards.length === 2 && wide.cards.every((card) => card.left >= wide.right && card.right <= wide.width) && wide.markers.length === 0, "with room: the cards in the margin, beside the column", JSON.stringify(wide));
  // Opened with notes: the column where it stands with them from the page's start (the format's column rule, its margin made early).
  const { identifier } = await t.page.evaluateOnNewDocument(() => {
    if (window === window.top) return;
    window.__columns = [];
    const note = () => { const main = document.querySelector("main.doc-page"); if (main) window.__columns.push(main.getBoundingClientRect().left); };
    addEventListener("DOMContentLoaded", note);
    addEventListener("load", note);
  });
  frame = await at.reopen();
  t.check(await waitFor(t, async () => (await notesIn(frame)).found?.length === 2, 8000), "opened again: both there");
  const opened = await look();
  const columns = await frame.evaluate(() => window.__columns);
  t.check(columns.length > 0 && columns.every((left) => Math.abs(left - opened.left) < 0.5) && Math.abs(opened.left - wide.left) < 0.5, "its column there from before it shows, never moved", JSON.stringify({ columns, opened: opened.left, wide: wide.left }));
  await t.page.removeScriptToEvaluateOnNewDocument(identifier);
  // No room: a marker at each block, its card opened by a press.
  await t.page.setViewport({ width: 1180, height: 900 });
  t.check(await waitFor(t, async () => (await look()).markers.length === 2, 5000), "no room: the markers", JSON.stringify(await look()));
  await shoot(t, "7-markers");
  await clickIn(t, frame, ".ge-note-marker");
  t.check(await waitFor(t, async () => (await notesIn(frame)).card !== null && (await look()).cards.length === 1, 3000), "a marker pressed: its card");
  await shoot(t, "8-marker-card");
  await t.press("Escape");
  await t.page.setViewport({ width: 1440, height: 900 });
  await t.sleep(400);

  // Its words past 2 MB while a new one's card is written (the page stays until it closes): that one is refused and waits in the
  // browser, said so; the file shown as its text then, its notes as they are, none made there.
  const was = await at.kept();
  const small = await fs.readFile(at.file, "utf8");
  await context.dragWords(t, frame, "准备发布候选版本");
  await pressRow(t, frame);
  await fs.writeFile(at.file, `${small}\n${"一行很长的记录，里面有字，用来把文件写大。\n\n".repeat(34_000)}`);
  // A write that appears to succeed but stores nothing must not let the raw view replace the only
  // copy of the draft. Block only the note stash, leaving the page's other storage alone.
  await frame.evaluate(() => {
    const set = Storage.prototype.setItem;
    window.restoreNotes = () => { Storage.prototype.setItem = set; };
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && String(key).endsWith(":notes")) { window.stashKey = key; return; }
      return set.call(this, key, value);
    };
  });
  await t.type("哪天");
  t.check(await waitFor(t, async () => (await context.toastText(t)).includes("浏览器存储写不进去"), 8000),
    "an unreadable stash warns that only this page has the words", await context.toastText(t));
  await t.press("Enter");
  t.check(await waitFor(t, () => frame.evaluate(() => document.documentElement.hasAttribute("data-ge-behind")).catch(() => false), 8000),
    "the editor heard the external change");
  await t.sleep(1800); // past autosave's quiet period, with no focused card to hold off the reload
  const held = await frame.evaluate(() => {
    window.restoreNotes();
    const draft = [...document.querySelectorAll(".ge-note-card textarea")].find(node => node.value === "哪天");
    if (!draft || document.activeElement === draft || !document.documentElement.hasAttribute("data-ge-behind")) return false;
    draft.focus();
    draft.setSelectionRange(draft.value.length, draft.value.length);
    return document.activeElement === draft && Boolean(window.stashKey) && !localStorage.getItem(window.stashKey);
  }).catch(() => false);
  t.check(held, "the refused draft alone holds the page and can be edited again");
  if (!held) return; // the next input belongs only in that note
  await t.type("发");
  t.check(await waitFor(t, async () => (await context.toastText(t)).startsWith("批注没能加上：这个文件现在只能看原文"), 8000), "a new one saved then: refused, what was written kept in the browser, said so", await context.toastText(t));
  t.check(await frame.evaluate(() => JSON.parse(localStorage.getItem(window.stashKey))?.some(item => item.text === "哪天发")),
    "the complete draft can be read back before the page goes");
  await shoot(t, "9-refused");
  await t.press("Enter");
  t.check(await waitFor(t, async () => { const now = t.page.frames().find((each) => !each.isDetached() && each.url().includes(`/generated/${at.id}.html`)); return Boolean(await now?.evaluate(() => Boolean(document.querySelector('[data-tv-fallback="large"]'))).catch(() => false)); }, 30000), "past 2 MB: shown as its text");
  await t.sleep(600);
  await shoot(t, "10-raw");
  const told = await at.get();
  t.check(told.why === "large" && told.items.length === 2 && (await at.kept()).map((item) => item.id).join() === was.map((item) => item.id).join(), "its notes kept, said to be of a file too large to look in", JSON.stringify(told).slice(0, 400));
  const refused = await at.post({ put: { ...was[0], id: "raw00001", text: "在原文里新建" } });
  t.check(refused.ok === false && refused.reason === "raw" && (await at.kept()).length === 2, "none made there", JSON.stringify(refused));
  await fs.writeFile(at.file, small);
  t.check(await waitFor(t, async () => { const now = await shownFrame(t, waitFor, at.id, null, 1000); return Boolean(now) && (await notesIn(now)).found?.length === 3; }, 30000) && Boolean(await at.byText("哪天发")), "small again: both on their words, and the one that waited added", JSON.stringify(await at.kept()));
  t.check(at.commits.length === 0 && (await fs.readFile(at.file, "utf8")) === small, "no commit in all of it", JSON.stringify(at.commits));
}

// A long note: the paragraphs mdNotesLostTyping's notes are about, then `sections` sections of a heading, a paragraph, a list, a
// table, a quote and code.
function longNote(sections) {
  const out = ["# 长文", "", "这一段的字后来不在了，原来那句被换掉了。", "", "这一段会被整段换掉。", "", "重复的那一句话", "", "重复的那一句话", ""];
  for (let n = 1; n <= sections; n += 1) {
    out.push(`## 第 ${n} 节`, "", `第 ${n} 段：普通的字，有**加粗的 ${n}**和[链接](https://example.com/${n})。`, "", `- 列表 ${n} 的第一项`, `- 列表 ${n} 的第二项，带 \`code${n}\``, "  - 子项", "",
      `| 名称 | 数 ${n} |`, "| --- | --- |", `| 甲 ${n} | ${n * 3} |`, "", `> 引用 ${n} 的一句话。`, "", "```js", `const value${n} = ${n};`, "```", "");
  }
  return out.join("\n");
}
// The caret at the end of the line of the `nth` text holding `words` (a press on its first character, then End).
async function caretAtEnd(t, frame, words, nth = 0) {
  const box = await (await frame.frameElement()).boundingBox();
  const at = await frame.evaluate((words, nth) => {
    const nodes = [];
    const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) if (node.data.includes(words) && node.parentElement.getClientRects().length && !node.parentElement.closest("[aria-hidden='true']")) nodes.push(node);
    const node = nodes[nth];
    if (!node) return null;
    node.parentElement.scrollIntoView({ block: "center" });
    const range = document.createRange();
    const start = node.data.indexOf(words);
    range.setStart(node, start);
    range.setEnd(node, start + 1);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, words, nth);
  if (!at) throw new Error(`no words ${words}`);
  await t.page.mouse.click(box.x + at.x, box.y + at.y);
  await t.sleep(200);
  await t.press("End");
  await t.sleep(200);
}

// Notes the page shows nowhere (their words gone from their block, their block gone, their words in two places alike) on a long
// Markdown page while the reader types elsewhere: the page's blocks are not read again on each key for each of them (it read every
// block for each on every key: 1 MB, three of them, about 2 s a key), only those the keys changed; and each comes back as soon as
// its words do, before any commit (typed over a paragraph, one of two alike taken apart), or once the file has a new paragraph
// holding them. Counted by the browser's precise coverage: how many times the page read a block's text (anchors.mjs readText).
export async function mdNotesLostTyping(t, context) {
  const { waitFor } = context;
  const at = await openNote(t, context, "md-notes-lost-typing", longNote(150));
  const { frame } = at;
  if (!frame) return;
  t.check(await waitFor(t, () => frame.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false), 30000), "the page edits");
  const units = await frame.evaluate(() => document.querySelectorAll("main [data-ge-unit]").length);
  const block = await frame.evaluate(() => [...document.querySelectorAll("main p")].find((node) => node.textContent.includes("这一段的字后来不在了"))?.closest("[data-block-id]")?.getAttribute("data-block-id") ?? null);
  t.check(units > 1500 && Boolean(block), "a long page, its paragraphs with ids", JSON.stringify({ units, block }));
  const now = new Date().toISOString();
  const note = (id, text, blocks, quote) => ({ id, created: now, updated: now, text, anchor: { kind: "text", blocks, quote, prefix: "", suffix: "" } });
  const restored = await at.post({ restore: [
    note("lostwrds", "字不在了", [block], "这一句后来又写回来了"), // its block there, its words not (an Agent replaced them)
    note("lostblck", "块不在了", ["gonegone"], "新写的一段正好是这句"), // its block gone
    note("twoalike", "有两处", ["gonetwo1"], "重复的那一句话"), // its words in two places alike, nothing around them to tell them apart
  ] });
  t.check(restored.ok === true, "three notes put in", JSON.stringify(restored).slice(0, 300));
  const apart = (now) => now.lost?.includes("lostwrds") && now.lost.includes("lostblck") && now.ambiguous?.twoalike === 2 && (now.found?.length ?? 0) === 0;
  t.check(await waitFor(t, async () => apart(await notesIn(frame)), 15000), "the page shows none of them: two lost, one in two places alike", JSON.stringify(await notesIn(frame)));
  await t.sleep(2500); // what the restore told the page taken in

  // Twenty keys typed far from them, the blocks' texts the page reads counted.
  const cdp = await t.page.createCDPSession();
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
  const counted = async () => {
    const { result } = await cdp.send("Profiler.takePreciseCoverage");
    const calls = (file, name) => result.filter((script) => script.url.includes(file)).flatMap((script) => script.functions).filter((fn) => fn.functionName === name).reduce((sum, fn) => sum + (fn.ranges[0]?.count ?? 0), 0);
    return { reads: calls("/annotate/anchors.mjs", "readText"), passes: calls("/annotate/index.mjs", "resolveAll"), takes: calls("/annotate/index.mjs", "take") };
  };
  try {
    await caretAtEnd(t, frame, "第 120 段：");
    await frame.evaluate(() => {
      window.__renamed = 0; // passes that found all of them again (a block's id given or changed)
      new MutationObserver(() => { window.__renamed += 1; }).observe(document.querySelector("main"), { subtree: true, attributes: true, attributeFilter: ["data-block-id"] });
    });
    await counted(); // from here
    const sent = at.commits.length;
    const KEYS = 20;
    for (let n = 0; n < KEYS; n += 1) {
      await t.page.keyboard.type("x");
      await t.sleep(80);
    }
    await t.sleep(400);
    const typed = await counted();
    const renamed = await frame.evaluate(() => window.__renamed);
    // At most the whole page once for each pass that looks for all of them (the server's answer, an id changed), and the block
    // typed in on each key; before, every block for each of the three on every key.
    const most = (1 + typed.takes + renamed) * units + 10 * KEYS;
    console.log(`  mdNotesLostTyping: ${KEYS} keys, ${typed.passes} passes over the notes, ${typed.reads} texts of blocks read (a page of ${units} blocks; at most ${most})`);
    t.check(typed.passes >= KEYS / 2 && typed.reads <= most, "typing elsewhere: the page's blocks not read again on each key for the notes it shows nowhere", JSON.stringify({ ...typed, renamed, units, most, commits: at.commits.length - sent }));
    t.check(apart(await notesIn(frame)), "still none of them shown", JSON.stringify(await notesIn(frame)));

    // A paragraph typed over with the words of the first: back on them before any commit.
    await t.sleep(2500);
    let before = at.commits.length;
    await context.dragWords(t, frame, "这一段会被整段换掉。");
    await t.type("这一句后来又写回来了");
    let back = await waitFor(t, async () => (await notesIn(frame)).found?.includes("lostwrds") || at.commits.length > before, 8000);
    t.check(back && (await notesIn(frame)).found?.includes("lostwrds") && at.commits.length === before, "its words typed in a paragraph: back on them at once, before any commit", JSON.stringify({ now: await notesIn(frame), commits: at.commits.length - before }));
    // One of the two alike taken apart (its last character deleted): the other is the one, at once.
    await t.sleep(2500);
    before = at.commits.length;
    await caretAtEnd(t, frame, "重复的那一句话", 1);
    await t.press("Backspace");
    back = await waitFor(t, async () => (await notesIn(frame)).found?.includes("twoalike") || at.commits.length > before, 8000);
    t.check(back && (await notesIn(frame)).found?.includes("twoalike") && !(await notesIn(frame)).ambiguous?.twoalike && at.commits.length === before, "one of two alike changed: the other the one, at once", JSON.stringify({ now: await notesIn(frame), commits: at.commits.length - before }));
    t.check((await markedOn(frame)).some((each) => each.words === "重复的那一句话"), "marked there", JSON.stringify(await markedOn(frame)));
    // A paragraph of their own for the third, typed new: back once the file has it (a paragraph made on the page is the file's then).
    await caretAtEnd(t, frame, "这一句后来又写回来了");
    await t.press("Enter");
    await t.type("新写的一段正好是这句");
    t.check(await waitFor(t, async () => (await notesIn(frame)).found?.includes("lostblck"), 15000), "its words a new paragraph's: back once the file has it", JSON.stringify(await notesIn(frame)));
    t.check(await waitFor(t, async () => { const text = await fs.readFile(at.file, "utf8"); return text.includes("新写的一段正好是这句") && text.includes("第 120 段：普通的字，有**加粗的 120**和[链接](https://example.com/120)。xxxxxxxxxxxxxxxxxxxx"); }, 10000), "what was typed in the file");
  } finally {
    await cdp.send("Profiler.stopPreciseCoverage").catch(() => {});
    await cdp.detach().catch(() => {});
  }
}

// mdNotesCross (V16, md-notes-cross): a Markdown file's 批注 and a reference copied of a code file's lines (复制引用给 Agent) at once,
// an Agent writing both files twice; each finds its place by its own rule. The notes by their words (V3–V8): ten lines before them,
// their section moved to the end, other marks of emphasis and a link: on their words, on their new lines; a paragraph's words
// replaced: lost, never on the sentence its old line holds now. The reference by its version (the code's own rule, docs/folders.md
// "Copying a reference"): copied before, it names a version gallery read no longer says, its lines no longer the excerpt's,
// which gallery read --lines finds lines further down; copied again, the lines its words are on and the version now. A code file
// shows no 批注 (none in the top bar, no card for Ctrl+Alt+M); neither file written by anything but the Agent (their bytes and
// times, no commit and no source-edit sent).
const CROSS_MD = [
  "# 接口说明", "",
  "## 登录", "",
  "登录接口先查缓存，再查数据库。", "",
  "失败时返回 401，带上原因。", "",
  "## 退出", "",
  "退出时清掉会话，**同时**清掉缓存。", "",
  "## 附录", "",
  "这一段之后会被换掉。", "",
].join("\n");
// The Agent's first write: ten lines before them, 退出 moved to the end, 附录's paragraph replaced by another.
const CROSS_MD_TWO = [
  "# 接口说明", "",
  ...["一", "二", "三", "四", "五"].flatMap((n) => [`Agent 加的第${n}段。`, ""]),
  "## 登录", "",
  "登录接口先查缓存，再查数据库。", "",
  "失败时返回 401，带上原因。", "",
  "## 附录", "",
  "附录现在是另一句话。", "",
  "## 退出", "",
  "退出时清掉会话，**同时**清掉缓存。", "",
].join("\n");
// Its second: italic for bold, a link on the words of a note.
const CROSS_MD_THREE = CROSS_MD_TWO.replace("**同时**", "*同时*").replace("先查缓存", "[先查缓存](https://example.com/cache)");
const CROSS_EXCERPT = ["export function login(user) {", "  return cache.get(user) ?? db.find(user);", "}"];
const CROSS_CODE = `${Array.from({ length: 30 }, (_, at) => CROSS_EXCERPT[at - 11] ?? `export const step${at + 1} = ${at + 1};`).join("\n")}\n`;
const CROSS_CODE_TWO = `import { cache } from "./cache";\nimport { db } from "./db";\n\n// 登录和退出\n${CROSS_CODE}`;
const CROSS_CODE_THREE = `// 第二次改\n${CROSS_CODE_TWO}`;
const version8 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 8);
// A file opened as gallery open opens it (the address it prints followed in the workbench): its page's id and frame.
async function openByCommand(t, waitFor, file) {
  const opened = JSON.parse(t.gallery("open", file, "--json", "--no-browser"));
  const id = /\/generated\/([a-z0-9]+)\.html/.exec(opened.agentAddress)?.[1] ?? null;
  const hash = /http:\/\/127\.0\.0\.1:\d+\/(#~fp-[a-z2-7]{26}\/\S+)/.exec(t.gallery("open", file, "--no-browser"))?.[1] ?? null;
  if (!id || !hash) return { id, frame: null };
  await t.page.evaluate((hash) => { location.hash = hash; }, hash.slice(hash.indexOf("#")));
  return { id, frame: await shownFrame(t, waitFor, id, null, 20000) };
}
// The code page's editor: its text, lines `from` to `to` selected, the clipboard (the system's hands back CRLF).
const codeText = (frame) => frame.evaluate(() => document.querySelector(".cm-content")?.cmTile?.root?.view?.state.doc.toString() ?? null).catch(() => null);
const codeLines = (frame, from, to) => frame.evaluate(({ from, to }) => {
  const view = document.querySelector(".cm-content").cmTile.root.view;
  view.focus();
  view.dispatch({ selection: { anchor: view.state.doc.line(from).from, head: view.state.doc.line(to).to }, scrollIntoView: true });
}, { from, to });
const clipOf = (frame) => frame.evaluate(() => navigator.clipboard.readText().then((text) => text.replace(/\r\n/g, "\n"), (error) => `!${error.message}`));
const clipSet = (frame, text) => frame.evaluate((text) => navigator.clipboard.writeText(text), text);
const ctrlAltC = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Alt");
  await t.page.keyboard.press("c");
  await t.page.keyboard.up("Alt");
  await t.page.keyboard.up("Control");
  await t.sleep(300);
};
const referenceOf = (version, from) => `src/login.ts:${from}-${from + 2} · 版本 ${version}\n\`\`\`ts\n${CROSS_EXCERPT.join("\n")}\n\`\`\``;
// The workbench's list of 批注, each row's note and the small line under it.
const crossRows = (t) => t.page.evaluate(() => [...document.querySelectorAll(".annot-list .menu-scroll .menu-item")].map((node) => ({ label: node.querySelector(".mi-line:not(.mi-detail)")?.textContent ?? "", detail: node.querySelector(".mi-detail")?.textContent ?? "" })));

export async function mdNotesCross(t, context) {
  const { openHome, waitFor, workbenchPost, clickAt, noteListRow } = context;
  await t.page.setViewport({ width: 1440, height: 900 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "md-notes-cross", { "接口.md": CROSS_MD, "src/login.ts": CROSS_CODE });
  const mdFile = path.join(made.root, "接口.md");
  const codeFile = path.join(made.root, "src", "login.ts");
  const mdId = await made.idOf("接口.md");
  const written = []; // what of either file the pages asked to write: none
  t.page.on("request", (request) => { if (request.method() === "POST" && /\/__gallery\/(edit\/commit|folder\/source-edit)/.test(request.url())) written.push(request.url()); });
  await t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const notesFile = path.join(t.root, "data", "documents", mdId, "annotations.json");
  const origin = new URL(t.home()).origin;
  const at = {
    id: mdId, file: mdFile, frame: null,
    again: () => shownFrame(t, waitFor, mdId),
    byText: async (words) => { const held = await fs.readFile(notesFile, "utf8").catch(() => null); return held === null ? null : JSON.parse(held).items.find((item) => item.text === words) ?? null; },
    get: async () => {
      const { token } = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      return (await fetch(`${origin}/~${made.folder.id}/__gallery/edit/annotations?slug=${mdId}`, { headers: { "X-Gallery-Token": token } })).json();
    },
  };
  await made.click("接口.md");
  at.frame = await shownFrame(t, waitFor, mdId);
  t.check(Boolean(at.frame), "the Markdown file shows");
  if (!at.frame) return;

  // Four notes on the Markdown page: words, a paragraph whole, bold words, the words of a paragraph the Agent will replace.
  const want = { cache: "缓存要设过期", reasons: "写清哪些原因", both: "顺序反了", gone: "这段留着" };
  t.check(await annotate(t, context, at, at.frame, "先查缓存", want.cache), "words annotated");
  await caretIn(t, at.frame, "失败时返回");
  await ctrlAltM(t);
  t.check(await write(t, context, at, want.reasons), "a paragraph annotated whole");
  t.check(await annotate(t, context, at, at.frame, "同时", want.both), "bold words annotated");
  t.check(await annotate(t, context, at, at.frame, "之后会被换掉", want.gone), "the last paragraph's words annotated");
  const ids = {};
  for (const [name, words] of Object.entries(want)) ids[name] = (await at.byText(words))?.id;
  const saidOf = async (name) => { const answer = await at.get(); return { ...answer.items?.find((item) => item.id === ids[name]), state: answer.states?.[ids[name]]?.state ?? "found" }; };
  const placed = async (name, line, exact, label) => {
    const ok = await waitFor(t, async () => { const said = await saidOf(name); return said.state === "found" && said.lines?.start === line && said.lines.exact === exact && said.stale !== true; }, 10000);
    t.check(ok, label, JSON.stringify(await saidOf(name)));
  };
  await placed("cache", lineIn(CROSS_MD, "先查缓存"), true, "its line of the .md, exact");
  await placed("reasons", lineIn(CROSS_MD, "失败时返回"), false, "the paragraph's line, whole");
  await placed("both", lineIn(CROSS_MD, "同时"), true, "the bold words' line");
  await placed("gone", lineIn(CROSS_MD, "之后会被换掉"), true, "the last paragraph's line");

  // The code file: a reference of its lines 12-14 copied (Ctrl+Alt+C), the version gallery read says. No 批注 there.
  const opened = await openByCommand(t, waitFor, codeFile);
  let code = opened.frame;
  t.check(Boolean(code), "the code file's text page shows");
  if (!code) return;
  await t.sleep(800);
  t.check(await t.page.evaluate(() => !document.querySelector(".annot-btn")), "a code file: no 批注 in the top bar");
  const from = lineIn(CROSS_CODE, "export function login");
  await codeLines(code, from, from + 2);
  await ctrlAltM(t);
  t.check(await code.evaluate(() => !document.querySelector("[data-tv-note-card], [data-tv-note-add]:not([hidden])")) && await t.page.evaluate(() => !document.querySelector(".annot-list")), "nor a card or a list for Ctrl+Alt+M");
  const one = version8(CROSS_CODE);
  t.check(new RegExp(`版本 ${one}\\b`).test(t.gallery("read", codeFile)), "gallery read: the version of its bytes");
  await clipSet(code, "(空)");
  await codeLines(code, from, from + 2);
  await ctrlAltC(t);
  t.check(await waitFor(t, async () => (await clipOf(code)) === referenceOf(one, from), 4000), "Ctrl+Alt+C: the reference of lines 12-14 and its version", JSON.stringify(await clipOf(code)));
  const mdBefore = await stamp(mdFile);
  const codeBefore = await stamp(codeFile);
  t.check(mdBefore.startsWith(createHash("sha256").update(CROSS_MD).digest("hex")) && codeBefore.startsWith(createHash("sha256").update(CROSS_CODE).digest("hex")), "both files as they were written: notes made and a reference copied write neither");

  // The Agent writes both at once, the code page showing.
  await Promise.all([fs.writeFile(mdFile, CROSS_MD_TWO), fs.writeFile(codeFile, CROSS_CODE_TWO)]);
  const mdTwo = await stamp(mdFile);
  const codeTwo = await stamp(codeFile);
  t.check(await waitFor(t, async () => { code = (await shownFrame(t, waitFor, opened.id, null, 2000)) ?? code; return (await codeText(code)) === CROSS_CODE_TWO; }, 15000), "the code page takes the Agent's write in");
  // The reference by its own rule: of a version gallery read no longer says, its lines no longer its words, found further down.
  const two = version8(CROSS_CODE_TWO);
  const read = t.gallery("read", codeFile);
  t.check(two !== one && new RegExp(`版本 ${two}\\b`).test(read) && !read.includes(`版本 ${one}`), "the reference copied before names a version gallery read no longer says", read.slice(0, 300));
  const moved = lineIn(CROSS_CODE_TWO, "export function login");
  const old = t.gallery("read", codeFile, "--lines", `${from}-${from + 2}`);
  const now = t.gallery("read", codeFile, "--lines", `${moved}-${moved + 2}`);
  t.check(moved === from + 4 && !old.includes(CROSS_EXCERPT[0]) && CROSS_EXCERPT.every((line) => now.includes(line)), "its lines no longer its words; gallery read --lines finds them four lines down", JSON.stringify({ old: old.slice(-300), now: now.slice(-300) }));
  await clipSet(code, "(空)");
  await codeLines(code, moved, moved + 2);
  await ctrlAltC(t);
  t.check(await waitFor(t, async () => (await clipOf(code)) === referenceOf(two, moved), 4000), "copied again: the lines its words are on now and the version now", JSON.stringify(await clipOf(code)));
  // The notes by theirs, no page of the Markdown file open: on their words' new lines; the replaced one lost, its last lines kept.
  await placed("cache", lineIn(CROSS_MD_TWO, "先查缓存"), true, "ten lines before: the words' note ten lines down");
  await placed("reasons", lineIn(CROSS_MD_TWO, "失败时返回"), false, "and the paragraph's");
  await placed("both", lineIn(CROSS_MD_TWO, "同时"), true, "its section moved to the end: the note on its line there");
  const gone = await saidOf("gone");
  t.check(gone.state === "lost" && gone.lines?.start === lineIn(CROSS_MD, "之后会被换掉") && gone.stale === true && gone.anchor?.quote === "之后会被换掉" && gone.text === want.gone, "its words replaced: lost, its words and note kept, its lines the ones it was last on", JSON.stringify(gone));
  t.check(lineIn(CROSS_MD_TWO, "先查缓存") === gone.lines?.start, "(the line it was last on holds another note's words now, never taken for its own)");

  // The Markdown page again: the notes drawn on their words, the list's lines, 复制批注's.
  await made.click("接口.md");
  at.frame = await shownFrame(t, waitFor, mdId);
  t.check(Boolean(at.frame), "the Markdown file shows again");
  if (!at.frame) return;
  t.check(await waitFor(t, async () => { const shown = await notesIn(at.frame); return shown.found?.length === 3 && shown.lost?.join() === ids.gone; }, 10000), "drawn: three on their words, the replaced one lost", JSON.stringify(await notesIn(at.frame)));
  const marked = (await markedOn(at.frame)).map((each) => each.words);
  t.check(marked.includes("先查缓存") && marked.includes("同时"), "marked on their words", JSON.stringify(marked));
  await clickAt(t, ".annot-btn");
  t.check(await waitFor(t, async () => (await crossRows(t)).filter((row) => row.label).length === 4, 8000), "the list: the four", JSON.stringify(await crossRows(t)));
  const rows = await crossRows(t);
  const row = (label) => rows.find((each) => each.label === label)?.detail ?? "";
  t.check(row(want.cache) === `第 ${lineIn(CROSS_MD_TWO, "先查缓存")} 行 · 先查缓存` && row(want.gone) === `上次在第 ${lineIn(CROSS_MD, "之后会被换掉")} 行 · 之后会被换掉`, "its rows: the new line of one, where the lost one was last", JSON.stringify(rows));
  await t.page.evaluate(() => {
    window.__copied = null;
    navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
    navigator.clipboard.writeText = async (text) => { window.__copied = text; };
  });
  await noteListRow(t, "复制批注");
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(window.__copied)), 8000), "复制批注 copied");
  const copied = (await t.page.evaluate(() => window.__copied)) ?? "";
  const resolved = path.resolve(mdFile);
  t.check(copied.includes(`${resolved}:${lineIn(CROSS_MD_TWO, "先查缓存")}\n`) && copied.includes(`${resolved}:${lineIn(CROSS_MD_TWO, "同时")}\n`) && copied.includes(`${resolved} · 原文找不到了`) && !copied.includes("login.ts"), "复制批注: the .md's path and the notes' new lines, the lost one said so; nothing of the code", copied.slice(0, 900));
  await t.page.keyboard.press("Escape");
  await t.sleep(300);

  // The Agent writes both again, the Markdown page showing: other marks of emphasis and a link on a note's words; a line more of code.
  await Promise.all([fs.writeFile(mdFile, CROSS_MD_THREE), fs.writeFile(codeFile, CROSS_CODE_THREE)]);
  const mdThree = await stamp(mdFile);
  const codeThree = await stamp(codeFile);
  t.check(await waitFor(t, async () => { at.frame = (await shownFrame(t, waitFor, mdId, null, 2000)) ?? at.frame; return at.frame.evaluate(() => Boolean(document.querySelector('main a[href="https://example.com/cache"]')) && Boolean(document.querySelector("main em"))).catch(() => false); }, 20000), "the Markdown page takes the Agent's write in");
  t.check(await waitFor(t, async () => (await notesIn(at.frame)).found?.length === 3, 8000), "the three still drawn", JSON.stringify(await notesIn(at.frame)));
  await placed("cache", lineIn(CROSS_MD_THREE, "先查缓存"), true, "a link on its words: on them, exact");
  await placed("both", lineIn(CROSS_MD_THREE, "同时"), true, "italic for bold: on them, exact");
  t.check((await markedOn(at.frame)).map((each) => each.words).join("").includes("先查缓存"), "marked across the link", JSON.stringify(await markedOn(at.frame)));
  const three = version8(CROSS_CODE_THREE);
  const reopened = await openByCommand(t, waitFor, codeFile);
  code = reopened.frame;
  t.check(Boolean(code) && await waitFor(t, async () => (await codeText(code)) === CROSS_CODE_THREE, 10000), "the code page again, the Agent's second write in it");
  if (code) {
    const there = lineIn(CROSS_CODE_THREE, "export function login");
    await code.focus(".cm-content"); // (the clipboard is the focused document's)
    await codeLines(code, there, there + 2);
    await clipSet(code, "(空)");
    await ctrlAltC(t);
    t.check(await waitFor(t, async () => (await clipOf(code)) === referenceOf(three, there), 4000), "copied again: a line further, the version now", JSON.stringify(await clipOf(code)));
  }
  // Neither file written by anything but the Agent.
  t.check((await stamp(mdFile)) === mdThree && (await stamp(codeFile)) === codeThree && mdTwo !== mdBefore && codeTwo !== codeBefore && written.length === 0, "each file the Agent's bytes and time, no commit and no source-edit sent", JSON.stringify(written));
}

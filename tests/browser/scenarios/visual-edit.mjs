import fs from "node:fs/promises";
import path from "node:path";
import { shownFrame, sourceFolder } from "./source-view.mjs";

// 可视化块 on the page that edits it (0.5.2, md-visual-blocks §4.1–4.4, one look at a time since 0.5.4; docs/editor.md "Visual
// blocks"): a code block of the language gallery whose code is HTML shows the card its code draws, until its </> shows its code in the
// card's place. (Where the bar stands and what is kept: scenarios/code-look.mjs.)
// visualEdit, on a Markdown page and on a Gallery document:
//   - opened: its picture drawn, its code hidden, nothing written (no commit, the file as it was);
//   - the arrow keys: from the paragraph before it, ↓ selects it whole (the caret never in its hidden code), ↓ again the
//     paragraph after it; ↑ from there selects it again; Enter opens its source, the caret at its code's start;
//   - its source typed in: the file's fence holding the words typed and every other byte as it was, no drawing beside it; its card
//     shown again draws them; Ctrl+Z one step back (the file and the card), Ctrl+Y and Ctrl+Shift+Z forward again, right after the
//     press on </> and from a paragraph; a paragraph deleted comes back by Ctrl+Z after a press on </> or on the wrap button;
//   - </> shows its source and its card again: no commit, the file as it was, the caret in neither;
//   - HTML code's own switch: its card (no commit), and its "…" 下载为图片 the card's picture, shown as the page shows it;
//   - the language menu: a visual block's another language (```css in the file, a code block of no switch), Ctrl+Z drawn again;
//   - its "…": 下载为图片 (a PNG of its card) alone; its block menu's 下载为图片;
//   - moved by Ctrl+Shift+↓ the whole fence goes below the next block, the rest as it was; deleted and Ctrl+Z, byte for byte;
//   - copied and pasted after the last paragraph: the fence twice, byte for byte, the pasted one drawn (its code hidden); Ctrl+Z;
//   - another program's write to its fence: its picture follows;
//   - "/" 可视化块 below the last paragraph: a code block of the language gallery, its source shown, the caret in its code (which
//     says <div>…</div> while empty); typed into, written as a ```gallery fence, its card by its switch;
//   - a CRLF note with one in a quote and one in a fence of four backticks: both drawn; words typed into the second saved, every
//     other byte (the CRLF line ends too) as it was;
//   - an AI answer's card kept as it came (```gallery-card): drawn, its file as it was; its code typed into, saved as it is written,
//     its card following; one of a button and an expression its card too, what it does not show under its </>; one whose tags do
//     not pair a code block of no switch.
// On a Gallery document: drawn, its code hidden; ↓ selects it, Enter opens its source; typed into, drawn again, the file's code the
// words typed and no picture in the file; Ctrl+Z; </> writes nothing; copied and pasted, drawn, its code twice in the file and no
// picture; another program's write, its picture follows; a gallery-card block drawn, its file as it was; "/" 可视化块 typed into,
// written, drawn.
// GALLERY_VISUAL_SHOTS=<folder> takes pictures (light and dark) of a block's card, its source shown and its "…", and of an AI answer's
// cards.

const SHOTS = process.env.GALLERY_VISUAL_SHOTS ?? "";
async function shots(t, target, name, selector) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(450);
    const clip = selector ? await target.evaluate((selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect ? { x: Math.max(0, rect.left - 48), y: Math.max(0, rect.top - 48), width: rect.width + 96, height: rect.height + 96 } : null;
    }, selector) : null;
    const offset = target === t.page ? { x: 0, y: 0 } : await offsetOf(target);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), ...(clip ? { clip: { ...clip, x: clip.x + offset.x, y: clip.y + offset.y } } : {}) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(250);
}

const CARD = '<div class="tile">\n<style>\n.tile { padding: 12px; border-radius: 8px; background: color-mix(in srgb, var(--doc-text) 6%, transparent); }\n</style>\n  <b>甲</b>\n</div>';
const fence = (word, code, ticks = "```") => `${ticks}${word}\n${code}\n${ticks}`;
const NOTE = ({ first = fence("gallery", CARD), second = fence("html", "<p>乙</p>"), order = null, tail = "" } = {}) => {
  const parts = order ?? ["前文", first, "中段", second, "尾段"];
  return `# 可视化\n\n${parts.map((part) => (part === "first" ? first : part === "second" ? second : part)).join("\n\n")}\n${tail}`;
};
const CARD_OK = "<card padding={4}>\n  <title>周报</title>\n  <text>完成 **三项**</text>\n</card>";
const CARD_BAD = "<card>\n  <row>\n  <text>点我</text>\n</card>";
const CARD_PART = '<card><title>报名情况</title><text>还差两位志愿者，{done ? "已满" : "可报名"}</text><Button label="报名"/></card>';
const CARDS = (first = fence("gallery-card", CARD_OK)) => `# 卡片\n\n${first}\n\n${fence("gallery-card", CARD_BAD)}\n\n${fence("gallery-card", CARD_PART)}\n\n末段\n`;
const CRLF = ["# 换行", "", "> ```gallery", "> <p>引用里</p>", "> ```", "", "````gallery", "<div>", "  <pre>```", "x = 1", "```</pre>", "</div>", "````", "", "末段", ""].join("\r\n");

const offsetOf = async (frame) => {
  const box = await (await frame.frameElement()).boundingBox();
  return { x: box.x, y: box.y };
};

// What the page shows of its code blocks: each one's language, whether it is drawn (its .doc-visual) and what of it (its text),
// whether its code shows, its source state, and whether the caret is in its code or its title.
const blocksOf = (doc) => doc.evaluate(() => [...document.querySelectorAll("main .doc-code")].map((node) => {
  const pre = node.querySelector(":scope > pre");
  const visual = node.querySelector(":scope > .doc-visual");
  return {
    language: node.getAttribute("data-language"),
    drawn: Boolean(visual),
    drawing: visual ? (() => { const words = visual.cloneNode(true); words.querySelectorAll("style").forEach((style) => style.remove()); return words.textContent.replace(/\s+/g, " ").trim(); })() : null,
    code: Boolean(pre) && getComputedStyle(pre).display !== "none" && pre.getClientRects().length > 0,
    source: node.getAttribute("data-ge-view-visual"),
    focused: Boolean(document.activeElement?.closest?.(".doc-code > :is(pre, .doc-code-title)")) && node.contains(document.activeElement),
  };
}));

// The text of each code block's pre, drawn or open.
const codesShown = (doc) => doc.evaluate(() => [...document.querySelectorAll("main .doc-code")].map((node) => node.querySelector(":scope > pre").textContent));

// The block selected now (the block tools' fill over it): the index of the code block under the fill, or -1; and the caret's
// paragraph's words, if any.
const pickedOf = (doc) => doc.evaluate(() => {
  const halos = [...document.querySelectorAll(".ge-halo")].filter((node) => node.getClientRects().length > 0 && getComputedStyle(node).display !== "none").map((node) => node.getBoundingClientRect());
  const codes = [...document.querySelectorAll("main .doc-code")];
  const index = codes.findIndex((node) => {
    const rect = node.getBoundingClientRect();
    return halos.some((halo) => halo.left <= rect.left + 2 && halo.right >= rect.right - 2 && halo.top <= rect.top + 2 && halo.bottom >= rect.bottom - 2);
  });
  const anchor = getSelection()?.anchorNode;
  const host = (anchor?.nodeType === 1 ? anchor : anchor?.parentElement)?.closest?.("p, code");
  return { index, halos: halos.length, caret: getSelection()?.rangeCount ? host?.textContent ?? null : null, inCode: Boolean(host?.closest?.(".doc-code")) };
});

// The pointer over the `index`th code block, then a click on its part `selector` (its toolbar's </>, "…", language).
async function clickPart(t, doc, offset, index, selector) {
  const at = (part) => doc.evaluate(({ index, part }) => {
    const node = document.querySelectorAll("main .doc-code")[index];
    if (!part) node.scrollIntoView({ block: "center" });
    const target = part ? node.querySelector(part) : node;
    if (!target) return null;
    const rect = target.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: part ? rect.top + rect.height / 2 : rect.top + Math.min(rect.height / 2, 24) };
  }, { index, part });
  const block = await at(null);
  await t.page.mouse.move(offset.x + block.x, offset.y + block.y, { steps: 3 });
  await t.sleep(300);
  const part = await at(selector);
  if (!part) return false;
  await t.page.mouse.move(offset.x + part.x, offset.y + part.y, { steps: 2 });
  await t.sleep(150);
  await t.page.mouse.click(offset.x + part.x, offset.y + part.y);
  await t.sleep(300);
  return true;
}
// The caret at the start of the code of the `index`th code block, its code shown: a click on its first line, and Home.
async function codeStart(t, doc, offset, index) {
  const at = await doc.evaluate((index) => {
    const rect = document.querySelectorAll("main .doc-code")[index].querySelector(":scope > pre").getBoundingClientRect();
    return { x: rect.left + 80, y: rect.top + 24 };
  }, index);
  await t.page.mouse.click(offset.x + at.x, offset.y + at.y);
  await t.sleep(250);
  await t.page.keyboard.press("Home");
  await t.sleep(150);
}
// The rows of the menu open now, as they read; and one of them clicked.
const rowsOf = (doc) => doc.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row")].filter((row) => row.getClientRects().length > 0).map((row) => row.querySelector(".ge-pop-label")?.textContent ?? row.textContent.trim()));
async function clickRow(t, doc, offset, label) {
  const at = await doc.evaluate((label) => {
    const row = [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((node) => (node.querySelector(".ge-pop-label")?.textContent ?? node.textContent.trim()) === label);
    if (!row) return null;
    const rect = row.getBoundingClientRect();
    return { x: rect.left + 20, y: rect.top + rect.height / 2 };
  }, label);
  if (!at) return false;
  await t.page.mouse.click(offset.x + at.x, offset.y + at.y);
  await t.sleep(300);
  return true;
}
// The caret at the end (or start) of the paragraph whose words are `words`, by a click and End or Home.
async function caretIn(t, doc, offset, words, end = true) {
  const at = await doc.evaluate((words) => {
    const node = [...document.querySelectorAll("main p")].find((each) => each.textContent === words);
    node.scrollIntoView({ block: "center" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + 4, y: rect.top + rect.height / 2 };
  }, words);
  await t.page.mouse.click(offset.x + at.x, offset.y + at.y);
  await t.sleep(200);
  await t.page.keyboard.press(end ? "End" : "Home");
  await t.sleep(100);
}
// The block menu (its handle's) of the `index`th code block.
async function blockMenu(t, doc, offset, index) {
  const at = await doc.evaluate((index) => {
    const node = document.querySelectorAll("main .doc-code")[index];
    node.scrollIntoView({ block: "center" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + Math.min(30, rect.width / 4), y: rect.top + 12 };
  }, index);
  await t.page.mouse.move(offset.x + at.x, offset.y + at.y, { steps: 3 });
  await t.sleep(300);
  const grip = await doc.evaluate(() => {
    const node = document.querySelector(".ge-handle .ge-grip");
    if (!node || node.getClientRects().length === 0) return null;
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  if (!grip) return false;
  await t.page.mouse.click(offset.x + grip.x, offset.y + grip.y);
  await t.sleep(300);
  return true;
}
// The downloads folder emptied, and the file a click brings, waited for.
async function clearDownloads(t) {
  const directory = path.join(t.root, "downloads");
  for (const name of await fs.readdir(directory).catch(() => [])) await fs.rm(path.join(directory, name), { force: true });
}
async function downloaded(t, waitFor) {
  const directory = path.join(t.root, "downloads");
  let name = null;
  await waitFor(t, async () => {
    name = (await fs.readdir(directory).catch(() => [])).find((each) => !each.endsWith(".crdownload")) ?? null;
    return name !== null;
  }, 30000);
  return name === null ? null : { name, bytes: await fs.readFile(path.join(directory, name)) };
}
const isPng = (bytes) => Boolean(bytes) && bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47;

export async function visualEdit(t, { openHome, waitFor, workbenchPost }) {
  await visualMarkdown(t, { openHome, waitFor, workbenchPost });
  await visualGallery(t, { waitFor });
}

async function visualMarkdown(t, { openHome, waitFor, workbenchPost }) {
  const made = await sourceFolder(t, { openHome, workbenchPost }, "visual-edit", { "撤销.md": NOTE(), "可视.md": NOTE(), "换行.md": CRLF, "卡片.md": CARDS() });
  const file = path.join(made.root, "可视.md");
  const read = (name = file) => fs.readFile(name, "utf8");
  const written = async (expected, label, name = file) => {
    await waitFor(t, async () => (await read(name)) === expected, 10000);
    const now = await read(name);
    t.check(now === expected, label, JSON.stringify(now));
  };
  const commits = [];
  t.page.on("request", (request) => { if (request.url().includes("/__gallery/edit/commit")) commits.push(request.url()); });
  await waitFor(t, () => made.idOf("可视.md"), 10000);
  const open = async (name) => {
    await made.click(name);
    const frame = await shownFrame(t, waitFor, await made.idOf(name));
    t.check(Boolean(frame), `${name} shows`);
    await t.sleep(600);
    return frame;
  };

  // A note nothing was typed in (once something was, the browser's own undo reaches the page's too), a paragraph deleted, a button
  // of a code block's bar pressed: Ctrl+Z brings the paragraph back, Ctrl+Y takes it away again.
  let frame = await open("撤销.md");
  if (!frame) return;
  let offset = await offsetOf(frame);
  await waitFor(t, async () => (await blocksOf(frame))[0]?.drawn, 8000);
  const undone = path.join(made.root, "撤销.md");
  const gone = NOTE({ order: ["前文", "first", "second", "尾段"] });
  for (const [index, part] of [[0, ".doc-code-source"], [1, ".doc-code-wrap"], [1, ".doc-code-source"]]) {
    await caretIn(t, frame, offset, "中段");
    await t.page.keyboard.press("Escape");
    await t.page.keyboard.press("Delete");
    await written(gone, "中段 deleted", undone);
    await clickPart(t, frame, offset, index, part);
    await t.combo("Control", "z");
    await written(NOTE(), `Ctrl+Z right after a press on block ${index}'s ${part}: 中段 back`, undone);
    await clickPart(t, frame, offset, index, part);
    await t.combo("Control", "y");
    await written(gone, `Ctrl+Y right after a press on block ${index}'s ${part}: 中段 gone again`, undone);
    await t.combo("Control", "z");
    await written(NOTE(), "中段 back", undone);
  }
  let now = await blocksOf(frame);
  t.check(now[0].drawn && !now[0].code && !now[1].drawn && now[1].code, "each look as it opened", JSON.stringify(now));

  frame = await open("可视.md");
  if (!frame) return;
  offset = await offsetOf(frame);
  commits.length = 0;

  // Opened: its picture drawn (its <style> its own: the tile's padding), its code hidden; the HTML block a code block; nothing written.
  await waitFor(t, async () => (await blocksOf(frame))[0]?.drawn, 8000);
  now = await blocksOf(frame);
  t.check(now[0]?.language === "gallery" && now[0].drawn && now[0].drawing === "甲" && !now[0].code && now[0].source === null, "the ```gallery fence: its picture drawn, its code hidden", JSON.stringify(now));
  t.check(now[1]?.language === "html" && !now[1].drawn && now[1].code, "the ```html fence: a code block", JSON.stringify(now[1]));
  const padding = await frame.evaluate(() => getComputedStyle(document.querySelector("main .doc-code .doc-visual .tile, main .doc-code .doc-visual [class*='tile']") ?? document.body).paddingTop);
  t.check(padding === "12px", "its <style> draws its tile (scoped to it)", padding);
  await t.sleep(1200);
  t.check((await read()) === NOTE() && commits.length === 0, "opened: nothing written", JSON.stringify(commits));
  await shots(t, frame, "1-md-picture", "main .doc-code");

  // The arrow keys: ↓ from 前文 selects it whole, ↓ again goes on to 中段; ↑ from 中段's start selects it again; Enter opens its source.
  await caretIn(t, frame, offset, "前文");
  await t.page.keyboard.press("ArrowDown");
  await t.sleep(250);
  let picked = await pickedOf(frame);
  t.check(picked.index === 0 && !picked.inCode, "↓ from the paragraph before it: the block selected whole, the caret not in its code", JSON.stringify(picked));
  await t.page.keyboard.press("ArrowDown");
  await t.sleep(250);
  picked = await pickedOf(frame);
  t.check(picked.index === -1 && picked.caret === "中段", "↓ again: the caret in the paragraph after it", JSON.stringify(picked));
  await t.page.keyboard.press("Home");
  await t.page.keyboard.press("ArrowUp");
  await t.sleep(250);
  picked = await pickedOf(frame);
  t.check(picked.index === 0, "↑ from the paragraph after it: selected again", JSON.stringify(picked));
  await t.page.keyboard.press("Enter");
  await t.sleep(400);
  now = await blocksOf(frame);
  const caret = await frame.evaluate(() => {
    const selection = getSelection();
    const host = document.activeElement;
    const range = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    if (!range || !host?.matches?.('code[data-ge-kind="code"]')) return null;
    range.setStart(host, 0);
    return range.toString().length;
  });
  t.check(now[0].source === "source" && now[0].code && !now[0].drawn && caret === 0, "Enter: its source in its card's place, the caret at its code's start", JSON.stringify({ block: now[0], caret }));
  await shots(t, frame, "2-md-source", "main .doc-code");

  // Typed into: the fence holds the words typed, nothing else changed, no drawing beside the code; its card (</>) draws them;
  // Ctrl+Z, Ctrl+Y while the card shows.
  await t.page.keyboard.type("<i>新</i>");
  const typed = NOTE({ first: fence("gallery", `<i>新</i>${CARD}`) });
  await written(typed, "the fence holds the words typed, every other byte as it was");
  t.check(!(await blocksOf(frame))[0].drawn && (await blocksOf(frame))[0].focused, "typed: its code alone, the caret in it", JSON.stringify((await blocksOf(frame))[0]));
  await clickPart(t, frame, offset, 0, ".doc-code-source");
  now = await blocksOf(frame);
  t.check(now[0].drawing === "新 甲" && !now[0].code && !now[0].focused, "</>: its card, of the words typed", JSON.stringify(now[0]));
  // Undone and redone right there, the focus still on </>: the card follows, its code never shown for it.
  for (const [keys, expected, drawing, label] of [[["Control", "z"], NOTE(), "甲", "Ctrl+Z"], [["Control", "y"], typed, "新 甲", "Ctrl+Y"], [["Control", "z"], NOTE(), "甲", "Ctrl+Z again"], [[["Control", "Shift"], "z"], typed, "新 甲", "Ctrl+Shift+Z"]]) {
    await t.combo(...keys);
    await written(expected, `${label} right after the press on </>: the file`);
    await waitFor(t, async () => (await blocksOf(frame))[0].drawing === drawing, 3000);
    now = await blocksOf(frame);
    t.check(now[0].drawing === drawing && !now[0].code, `${label} right after the press on </>: its card`, JSON.stringify(now[0]));
  }
  for (const code of [true, false]) {
    await t.page.keyboard.press("Enter");
    await t.sleep(200);
    now = await blocksOf(frame);
    t.check(now[0].code === code && now[0].drawn === !code && now[0].drawing === (code ? null : "新 甲"), `Enter then, the focus still on </>: its ${code ? "code" : "card"}`, JSON.stringify(now[0]));
  }
  await caretIn(t, frame, offset, "尾段");
  await t.combo("Control", "z");
  await written(NOTE(), "Ctrl+Z: the file as it was");
  await waitFor(t, async () => (await blocksOf(frame))[0].drawing === "甲", 3000);
  t.check((await blocksOf(frame))[0].drawing === "甲", "Ctrl+Z: its picture as it was", JSON.stringify((await blocksOf(frame))[0]));
  await t.combo("Control", "y");
  await written(typed, "Ctrl+Y: the words typed again");
  await waitFor(t, async () => (await blocksOf(frame))[0].drawing === "新 甲", 3000);
  await t.combo("Control", "z");
  await written(NOTE(), "Ctrl+Z again");

  // </>: its source shown and its card again, nothing written, the caret in neither.
  await t.sleep(1200);
  const before = commits.length;
  t.check(await clickPart(t, frame, offset, 0, ".doc-code-source"), "its </> is there");
  now = await blocksOf(frame);
  t.check(now[0].source === "source" && now[0].code && !now[0].drawn && !now[0].focused, "</>: its source alone, the caret where it was", JSON.stringify(now[0]));
  await clickPart(t, frame, offset, 0, ".doc-code-source");
  now = await blocksOf(frame);
  t.check(now[0].source === null && !now[0].code && now[0].drawn && !now[0].focused, "</> again: its card alone", JSON.stringify(now[0]));
  // HTML code's own: its card, and its picture (the server's browser shows the block as this page does), its code again.
  await clickPart(t, frame, offset, 1, ".doc-code-source");
  now = await blocksOf(frame);
  t.check(now[1].source === "card" && now[1].drawing === "乙" && !now[1].code, "HTML code's switch: its card", JSON.stringify(now[1]));
  await clearDownloads(t);
  await clickPart(t, frame, offset, 1, ".doc-code-more");
  await clickRow(t, frame, offset, "下载为图片");
  const pictured = await downloaded(t, waitFor);
  const size = pictured && isPng(pictured.bytes) ? { width: pictured.bytes.readUInt32BE(16), height: pictured.bytes.readUInt32BE(20) } : null;
  const shown = await frame.evaluate(() => document.querySelectorAll("main .doc-code")[1].getBoundingClientRect().height);
  t.check(size !== null && Math.abs(size.height / 2 - shown) <= 6, "下载为图片: the picture of its card, as tall as the page shows it", JSON.stringify({ size, shown }));
  await clickPart(t, frame, offset, 1, ".doc-code-source");
  t.check((await blocksOf(frame))[1].source === null && (await blocksOf(frame))[1].code, "and its code again", JSON.stringify((await blocksOf(frame))[1]));
  await t.sleep(1500);
  t.check(commits.length === before && (await read()) === NOTE(), "</> writes nothing", JSON.stringify(commits.slice(before)));

  // The language menu, its code shown: another language is the file's word, a code block of no switch; Ctrl+Z its card again.
  await clickPart(t, frame, offset, 0, ".doc-code-source");
  t.check(await clickPart(t, frame, offset, 0, ".doc-code-language"), "a visual block's language label, its code shown");
  await t.page.keyboard.type("css");
  await t.sleep(250);
  await t.page.keyboard.press("Enter");
  await written(NOTE({ first: fence("css", CARD) }), "CSS picked: ```css in the file");
  now = await blocksOf(frame);
  t.check(now[0].language === "css" && !now[0].drawn && now[0].code && !(await clickPart(t, frame, offset, 0, ".doc-code-source")), "a code block of no switch", JSON.stringify(now[0]));
  await caretIn(t, frame, offset, "尾段");
  await t.combo("Control", "z");
  await written(NOTE(), "Ctrl+Z: ```gallery again");
  await waitFor(t, async () => (await blocksOf(frame))[0].drawn, 3000);
  t.check((await blocksOf(frame))[0].drawn && !(await blocksOf(frame))[0].code, "and its card", JSON.stringify((await blocksOf(frame))[0]));

  // Its "…": 下载为图片 alone.
  t.check(await clickPart(t, frame, offset, 0, ".doc-code-more"), "its \"…\" is there");
  const more = await rowsOf(frame);
  t.check(JSON.stringify(more) === JSON.stringify(["下载为图片"]), "its \"…\": 下载为图片 alone", JSON.stringify(more));
  await shots(t, frame, "3-md-more", null);
  await clearDownloads(t);
  await clickRow(t, frame, offset, "下载为图片");
  const picture = await downloaded(t, waitFor);
  t.check(isPng(picture?.bytes) && /可视化块\.png$/.test(picture?.name ?? ""), "下载为图片: a PNG of it", picture?.name ?? "none downloaded");

  // Its block menu: 下载为图片 too.
  t.check(await blockMenu(t, frame, offset, 0), "its handle");
  const menu = await rowsOf(frame);
  t.check(menu.includes("下载为图片"), "its block menu has 下载为图片", JSON.stringify(menu));
  await t.page.keyboard.press("Escape");
  await t.sleep(200);

  // Moved by Ctrl+Shift+↓: the whole fence below 中段, every other byte as it was; Ctrl+Z. Deleted, Ctrl+Z: byte for byte.
  await caretIn(t, frame, offset, "前文");
  await t.page.keyboard.press("ArrowDown");
  await t.sleep(250);
  t.check((await pickedOf(frame)).index === 0, "selected by ↓ again");
  await t.combo(["Control", "Shift"], "ArrowDown");
  await written(NOTE({ order: ["前文", "中段", "first", "second", "尾段"] }), "Ctrl+Shift+↓: the whole fence moved below 中段");
  await t.combo("Control", "z");
  await written(NOTE(), "Ctrl+Z: back");
  await caretIn(t, frame, offset, "前文");
  await t.page.keyboard.press("ArrowDown");
  await t.sleep(250);
  await t.page.keyboard.press("Delete");
  await written(NOTE({ order: ["前文", "中段", "second", "尾段"] }), "Delete: the fence gone");
  await t.combo("Control", "z");
  await written(NOTE(), "Ctrl+Z: byte for byte");

  // Copied (selected by ↓, Ctrl+C) and pasted after 尾段: the fence twice, the pasted one drawn, its code hidden (it once showed as
  // an open code block until the page was opened again: newCode's block is placed after it is made); Ctrl+Z.
  await caretIn(t, frame, offset, "前文");
  await t.page.keyboard.press("ArrowDown");
  await t.sleep(250);
  await t.combo("Control", "c");
  await caretIn(t, frame, offset, "尾段");
  await t.combo("Control", "v");
  await written(NOTE({ tail: `\n${fence("gallery", CARD)}\n` }), "copied and pasted after 尾段: the fence twice, byte for byte");
  await waitFor(t, async () => (await blocksOf(frame))[2]?.drawn, 3000);
  now = await blocksOf(frame);
  t.check(now.length === 3 && now[2].drawn && now[2].drawing === "甲" && !now[2].code && now[2].source === null, "the pasted one drawn, its code hidden", JSON.stringify(now));
  await t.combo("Control", "z");
  await written(NOTE(), "Ctrl+Z: the paste undone");

  // Another program writes its fence: its picture follows.
  await t.sleep(1200);
  let agent = NOTE({ first: fence("gallery", CARD.replace("甲", "丙")) });
  await fs.writeFile(file, agent);
  t.check(await waitFor(t, async () => (await blocksOf(frame))[0]?.drawing === "丙", 12000), "another program's write: its picture follows", JSON.stringify(await blocksOf(frame)));

  // Its source shown (and HTML code's card) as another program writes both: each as it was, on the blocks that took their places,
  // for this opening alone.
  await t.sleep(1200);
  await clickPart(t, frame, offset, 0, ".doc-code-source");
  await clickPart(t, frame, offset, 1, ".doc-code-source");
  await frame.evaluate(() => { window.__same = true; });
  agent = NOTE({ first: fence("gallery", CARD.replace("甲", "丁")), second: fence("html", "<p>戊</p>") });
  await fs.writeFile(file, agent);
  await waitFor(t, async () => (await codesShown(frame)).join().includes("丁") && (await codesShown(frame)).join().includes("戊"), 12000);
  await t.sleep(800);
  now = await blocksOf(frame);
  t.check(await frame.evaluate(() => window.__same === true), "taken in where the page stands");
  t.check(now[0].source === "source" && now[0].code && !now[0].drawn && (await codesShown(frame))[0].includes("丁"), "its source shown as another program writes it: its source still", JSON.stringify(now[0]));
  t.check(now[1].drawn && now[1].drawing === "戊" && !now[1].code, "HTML code shown as its card: its card still", JSON.stringify(now[1]));
  const kept = await frame.evaluate(() => localStorage.getItem("gallery-edit:view-state") ?? "");
  t.check(!kept.includes('"source"'), "nothing of a visual block's code shown kept in this browser", kept);
  await clickPart(t, frame, offset, 0, ".doc-code-source");
  await clickPart(t, frame, offset, 1, ".doc-code-source");
  now = await blocksOf(frame);
  t.check(now[0].drawing === "丁" && now[1].code && !now[1].drawn, "and each its other look", JSON.stringify(now));

  // "/" 可视化块 below 尾段: its source shown, the caret in its code (empty: <div>…</div>); typed, drawn, written.
  await caretIn(t, frame, offset, "尾段");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("/kshk");
  await t.sleep(300);
  const slash = await rowsOf(frame);
  t.check(slash[0] === "可视化块", "\"/kshk\": 可视化块 first", JSON.stringify(slash));
  await t.page.keyboard.press("Enter");
  await t.sleep(400);
  now = await blocksOf(frame);
  const fresh = await frame.evaluate(() => {
    const host = document.activeElement;
    return { code: Boolean(host?.matches?.('code[data-ge-kind="code"]')), empty: host?.hasAttribute?.("data-ge-visual-empty") ?? false, says: host ? getComputedStyle(host, "::before").content : null };
  });
  t.check(now.length === 3 && now[2].language === "gallery" && now[2].source === "source" && fresh.code && fresh.empty && fresh.says.includes("<div>"), "made: a 可视化块, its source shown, the caret in its code saying <div>…</div>", JSON.stringify({ block: now[2], fresh }));
  await t.page.keyboard.type("<p>新块</p>");
  await written(agent.replace(/\n$/, "\n\n```gallery\n<p>新块</p>\n```\n"), "written as a ```gallery fence after 尾段");
  await clickPart(t, frame, offset, 2, ".doc-code-source");
  t.check((await blocksOf(frame))[2]?.drawing === "新块" && !(await blocksOf(frame))[2].code, "its switch: its card", JSON.stringify((await blocksOf(frame))[2]));
  t.check(t.takeErrors().length === 0, "no page error on the Markdown page");

  // A CRLF note: one in a quote and one in a fence of four backticks, both drawn; words typed into the second, the rest as it was.
  frame = await open("换行.md");
  if (!frame) return;
  offset = await offsetOf(frame);
  const crlf = path.join(made.root, "换行.md");
  await waitFor(t, async () => (await blocksOf(frame)).filter((each) => each.drawn).length === 2, 8000);
  now = await blocksOf(frame);
  t.check(now.length === 2 && now.every((each) => each.drawn && !each.code) && now[0].drawing === "引用里" && now[1].drawing.startsWith("``` x = 1"), "the quote's and the four backticks' fences drawn", JSON.stringify(now));
  t.check(await clickPart(t, frame, offset, 1, ".doc-code-source"), "the second's </>");
  await codeStart(t, frame, offset, 1);
  await t.page.keyboard.type("<i>改</i>");
  const changed = CRLF.replace("````gallery\r\n<div>", "````gallery\r\n<i>改</i><div>");
  await waitFor(t, async () => (await fs.readFile(crlf, "utf8")) === changed, 10000);
  t.check((await fs.readFile(crlf, "utf8")) === changed, "typed into: saved, the CRLF line ends and every other byte as they were", JSON.stringify(await fs.readFile(crlf, "utf8")));
  t.check(t.takeErrors().length === 0, "no page error on the CRLF note");

  // An AI answer's card kept as it came (```gallery-card): drawn on the page, its file as it was; typed into, saved as it is
  // written, its card following; one the converter cannot read a code block of no switch.
  frame = await open("卡片.md");
  if (!frame) return;
  offset = await offsetOf(frame);
  const cards = path.join(made.root, "卡片.md");
  const readCards = () => fs.readFile(cards, "utf8");
  await waitFor(t, async () => (await blocksOf(frame))[0]?.drawing, 8000);
  now = await blocksOf(frame);
  t.check(now.length === 3 && now[0].drawing === "周报 完成 三项" && !now[0].code && now[1].language === "gallery-card" && !now[1].drawn && now[1].code, "a ```gallery-card fence drawn, one Gallery cannot read a code block", JSON.stringify(now));
  t.check(now[2].drawing === '报名情况 还差两位志愿者，{done ? "已满" : "可报名"} 报名' && !now[2].code, "one of a button and an expression drawn too, the expression as written", JSON.stringify(now[2]));
  const part = await frame.evaluate(() => {
    const block = document.querySelectorAll("main .doc-code")[2];
    const button = block.querySelector(".doc-visual .button");
    return { tag: button?.localName, height: Math.round(button?.getBoundingClientRect().height ?? 0), wide: button ? button.getBoundingClientRect().width < block.getBoundingClientRect().width / 2 : null, tip: block.querySelector(".doc-code-source")?.getAttribute("data-doc-tip") };
  });
  t.check(part.tag === "span" && part.height >= 28 && part.height <= 40 && part.wide && part.tip === '查看源码。这张卡片里没有显示：{done ? "已满" : "可报名"} 的结果、<Button> 的动作', "its button a look alone, what is not there said by its </>", JSON.stringify(part));
  t.check(!(await clickPart(t, frame, offset, 1, ".doc-code-source")), "which has no switch");
  await shots(t, frame, "5-md-cards", null);
  await clickPart(t, frame, offset, 0, ".doc-code-source");
  await codeStart(t, frame, offset, 0);
  for (let press = 0; press < "<card padding={4}>\n  <title>".length; press++) await t.page.keyboard.press("ArrowRight");
  await t.page.keyboard.type("新");
  const renamed = CARDS(fence("gallery-card", CARD_OK.replace("<title>", "<title>新")));
  await waitFor(t, async () => (await readCards()) === renamed, 10000);
  t.check((await readCards()) === renamed, "typed into: the fence as it is written, the rest as it was", JSON.stringify(await readCards()));
  await clickPart(t, frame, offset, 0, ".doc-code-source");
  t.check((await blocksOf(frame))[0].drawing === "新周报 完成 三项", "its card follows", JSON.stringify((await blocksOf(frame))[0]));
  await caretIn(t, frame, offset, "末段");
  await t.combo("Control", "z");
  await waitFor(t, async () => (await readCards()) === CARDS(), 10000);
  t.check((await readCards()) === CARDS(), "Ctrl+Z: as it came", JSON.stringify(await readCards()));
  t.check(t.takeErrors().length === 0, "no page error on the cards");
}

// A Gallery document's code blocks as its file holds them: each one's language and its code (its text, entities read).
const codesOf = (file) => [...file.matchAll(/<div\b[^>]*\bclass="doc-code(?: [^"]*)?"[^>]*>[\s\S]*?<code\b[^>]*>([\s\S]*?)<\/code>/g)].map((match) => ({
  language: /data-language="([^"]*)"/.exec(match[0].slice(0, match[0].indexOf(">") + 1))?.[1] ?? null,
  code: match[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&"),
}));

async function visualGallery(t, { waitFor }) {
  const { page } = t;
  const code = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = `
    <header class="doc-header"><h1 class="doc-title">可视化</h1></header>
    <p>前文</p>
    <div class="doc-code" data-language="gallery"><pre><code>${code(CARD)}</code></pre></div>
    <p>尾段</p>
    <div class="doc-code" data-language="gallery-card"><pre><code>${code(CARD_OK)}</code></pre></div>
    <p>末段</p>`;
  const saved = async (expected, label) => {
    await t.settle();
    await waitFor(t, async () => JSON.stringify(codesOf(await t.read())) === JSON.stringify(expected), 10000);
    const now = codesOf(await t.read());
    t.check(JSON.stringify(now) === JSON.stringify(expected), label, JSON.stringify(now));
  };
  const clean = async (label) => {
    const file = await t.read();
    t.check(!/doc-visual|data-ge-view-visual|data-ge-visual-empty|doc-code-source/.test(file), label, file.match(/<main[\s\S]*<\/main>/)?.[0]);
  };
  await t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>${body}</main>`));
  await t.open();
  const origin = { x: 0, y: 0 };
  await waitFor(t, async () => (await blocksOf(page))[0]?.drawn, 8000);
  let now = await blocksOf(page);
  t.check(now[0]?.drawn && now[0].drawing === "甲" && !now[0].code, "a Gallery document's: drawn, its code hidden", JSON.stringify(now));
  await shots(t, page, "4-doc-picture", "main .doc-code");
  const commits = [];
  page.on("request", (request) => { if (request.url().includes("/__gallery/edit/commit")) commits.push(request.url()); });

  // ↓ selects it, Enter opens its source; </> hides it again: nothing written.
  await t.caret("前文");
  await t.press("ArrowDown");
  await t.sleep(250);
  t.check((await pickedOf(page)).index === 0, "↓: selected whole", JSON.stringify(await pickedOf(page)));
  await t.press("Enter");
  await t.sleep(300);
  now = await blocksOf(page);
  t.check(now[0].source === "source" && now[0].focused, "Enter: its source, the caret in its code", JSON.stringify(now[0]));
  await clickPart(t, page, origin, 0, ".doc-code-source");
  await t.sleep(1500);
  t.check(commits.length === 0 && (await blocksOf(page))[0].source === null && (await blocksOf(page))[0].drawn, "</>: its card alone, nothing written", JSON.stringify(commits));

  // Its source opened again and typed into: the file's code the words typed, no picture; its card draws them; Ctrl+Z.
  await clickPart(t, page, origin, 0, ".doc-code-source");
  await codeStart(t, page, origin, 0);
  await t.type("<i>新</i>");
  await saved([{ language: "gallery", code: `<i>新</i>${CARD}` }, { language: "gallery-card", code: CARD_OK }], "the file's code the words typed");
  await clean("no picture, no source state in the file");
  await clickPart(t, page, origin, 0, ".doc-code-source");
  t.check((await blocksOf(page))[0].drawing === "新 甲", "a Gallery document's, typed: its card draws them", JSON.stringify((await blocksOf(page))[0]));
  await t.caret("尾段");
  await t.combo("Control", "z");
  await saved([{ language: "gallery", code: CARD }, { language: "gallery-card", code: CARD_OK }], "Ctrl+Z: the code as it was");
  await waitFor(t, async () => (await blocksOf(page))[0].drawing === "甲", 3000);
  t.check((await blocksOf(page))[0].drawing === "甲", "Ctrl+Z: its picture as it was", JSON.stringify((await blocksOf(page))[0]));

  // Copied and pasted after 尾段: the file's code twice, the pasted one drawn, its code hidden, no picture in the file; Ctrl+Z.
  await t.caret("前文");
  await t.press("ArrowDown");
  await t.sleep(250);
  await t.combo("Control", "c");
  await t.press("Escape");
  await t.caret("尾段");
  await t.combo("Control", "v");
  await saved([{ language: "gallery", code: CARD }, { language: "gallery", code: CARD }, { language: "gallery-card", code: CARD_OK }], "a Gallery document's, copied and pasted: its code twice");
  await clean("no picture in the file after the paste");
  await waitFor(t, async () => (await blocksOf(page))[1]?.drawn, 3000);
  now = await blocksOf(page);
  t.check(now[1]?.language === "gallery" && now[1].drawn && now[1].drawing === "甲" && !now[1].code, "a Gallery document's, pasted: drawn, its code hidden", JSON.stringify(now));
  await t.combo("Control", "z");
  await saved([{ language: "gallery", code: CARD }, { language: "gallery-card", code: CARD_OK }], "Ctrl+Z: the paste undone");

  // Another program's write to its code: its picture follows.
  await t.caret("尾段");
  await t.sleep(1200);
  await t.agentEdit((text) => text.replace(/(&lt;b(?:&gt;|>))甲/, "$1丙"));
  t.check(await waitFor(t, async () => (await blocksOf(page))[0]?.drawing === "丙", 12000), "a Gallery document's, another program's write: its picture follows", JSON.stringify(await blocksOf(page)));

  // Its source shown as another program writes it: its source still, on the block that took its place.
  await clickPart(t, page, origin, 0, ".doc-code-source");
  await page.evaluate(() => { window.__same = true; });
  await t.sleep(1200);
  await t.agentEdit((text) => text.replace(/(&lt;b(?:&gt;|>))丙/, "$1丁"));
  await waitFor(t, async () => (await codesShown(page))[0]?.includes("丁"), 12000);
  await t.sleep(800);
  now = await blocksOf(page);
  t.check(await page.evaluate(() => window.__same === true), "taken in where the page stands");
  t.check(now[0].source === "source" && now[0].code && !now[0].drawn, "a Gallery document's source shown as another program writes it: its source still", JSON.stringify(now[0]));
  await clickPart(t, page, origin, 0, ".doc-code-source");
  t.check((await blocksOf(page))[0].drawing === "丁", "its card draws what was written", JSON.stringify((await blocksOf(page))[0]));

  // The gallery-card block: drawn, its "…" a card's; the file's code the card as it came (checked with every write above).
  await waitFor(t, async () => (await blocksOf(page)).at(-1)?.drawing, 5000);
  now = await blocksOf(page);
  t.check(now.at(-1).language === "gallery-card" && now.at(-1).drawing === "周报 完成 三项" && !now.at(-1).code, "a Gallery document's gallery-card block drawn", JSON.stringify(now));
  t.check(await clickPart(t, page, origin, now.length - 1, ".doc-code-more"), "its \"…\"");
  const rows = await rowsOf(page);
  t.check(JSON.stringify(rows) === JSON.stringify(["下载为图片"]), "a card's: 下载为图片 alone", JSON.stringify(rows));
  await t.press("Escape");

  // "/" 可视化块 below 尾段: typed, drawn, written as a code block of the language gallery.
  await t.caret("尾段");
  await t.press("Enter");
  await t.type("/kshk");
  await t.sleep(300);
  await t.press("Enter");
  await t.sleep(400);
  await t.type("<p>新块</p>");
  await t.settle();
  await clickPart(t, page, origin, 1, ".doc-code-source");
  now = await blocksOf(page);
  t.check(now[1]?.language === "gallery" && now[1].drawing === "新块" && !now[1].code, "\"/\" 可视化块: its switch, its card", JSON.stringify(now[1]));
  const file = await t.read();
  t.check(/<div class="doc-code[^"]*" data-language="gallery"[^>]*>[\s\S]*?<pre><code>&lt;p&gt;新块&lt;\/p&gt;<\/code><\/pre><\/div>/.test(file) && !file.includes("doc-visual") && !file.includes("data-ge-view-visual"), "written: a code block of the language gallery, its code the words typed, no picture", file.match(/<main[\s\S]*<\/main>/)?.[0]);
  t.check(t.takeErrors().length === 0, "no page error on the Gallery document");
}

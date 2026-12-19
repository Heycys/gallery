import fs from "node:fs/promises";
import path from "node:path";
import { commitAtOnce, typePinyin } from "../ime-keys.mjs";
import { asKind, choose, makeData, open, pressIn, rowsOf } from "./folder-data.mjs";

// A local folder's CSV and JSONL edited where they show (docs/folders.md "Writing a data file", the reader's 2026-12-06
// feedback: "像前面的多维表格的编辑体验一样直接的，直接在原地编辑"): a cell pressed is its field in the cell (its words
// where they were, the caret at the press), Enter writes it and goes to the cell below, Tab beside, Esc gives it up, a
// key typed on the cell framed opens it with that key, Ctrl+Z and Ctrl+Shift+Z undo and redo it in the file, every
// other byte the same (folderDataEditCell); a cell whose words its width cuts or of more than a line, and a JSONL's
// object, edited on its card (a value and a key of its tree), a record opened edited in its tree (folderDataEditCard);
// 新建一行, a row's ⋯ 删除, a CSV's header + and 重命名, a JSONL's bad line written as a line (folderDataEditRows); the
// top bar's folder / file, its tools and the facts at the foot of 更多, the page's own background in light and dark
// (folderDataTopbar); someone else's write of the row's other cells taken in, of the very cell a conflict card, 保留我的
// (folderDataConflict).

const frameOf = (frame) => frame;
// The viewer's frame of the file named `name` (its page's title), shown (not one loading out of sight), its rows drawn. A
// frame the workbench takes away while it is looked at (the page swapped: puppeteer's calls on a detached frame throw at
// once, not in their promise) is passed over.
async function viewerNamed(t, waitFor, name) {
  let found = null;
  const shows = async (frame) => {
    try {
      if (!frame.url().includes("/generated/") || frame.isDetached()) return false;
      const element = await frame.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) return false;
      return await frame.evaluate((name) => document.title === name && Boolean(document.querySelector(".dv-row:not(.wait), .dv-rec")), name).catch(() => false);
    } catch (error) {
      if (/detached Frame/i.test(error.message)) return false;
      throw error;
    }
  };
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) if (await shows(frame)) found = frame;
    return Boolean(found);
  }, 10000);
  return found;
}
// The answers of the page's data-edit requests from now on (folderDataOwnRows): `after(count, ms)` resolves, once `count`
// came (or `ms` passed), to what each said ("ok", or its refusal's reason) and stops listening. A scenario that waits so
// reads the file only after its writes: a read of it while one is on its way is this process's open of the file, which the
// write's one look before its rename (document-writes.mjs heldElsewhere: an open that shares nothing, refused while any
// other handle is open) takes for another program holding it, and the write is held (2026-12-08: reading the 40 MB file
// whole in a loop while waiting had it open most of the time, the delete or the edit held three runs in four).
function editAnswers(t) {
  const answers = [];
  const listen = (response) => {
    if (response.request().method() !== "POST" || !response.url().includes("/__gallery/folder/data-edit")) return;
    answers.push(response.json().then((answer) => (answer?.ok ? "ok" : answer?.reason ?? `status ${response.status()}`), () => `status ${response.status()}`));
  };
  t.page.on("response", listen);
  return {
    async after(count, ms) {
      const until = Date.now() + ms;
      while (answers.length < count && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
      t.page.off("response", listen);
      return Promise.all(answers);
    },
  };
}
// The first `bytes` of file `file` (one open, one read).
async function headOf(file, bytes = 400) {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}
const fieldIn = (frame, selector) => frame.evaluate((selector) => {
  const field = document.querySelector(`${selector} .dv-editor`);
  return field && document.activeElement === field ? { value: field.value, caret: field.selectionStart } : null;
}, selector);
// How many pixels differ between two screenshots of the same clip (sidebar-rename.mjs's, decoded by the page's canvas).
async function pixelsApart(t, a, b) {
  return t.page.evaluate(async (a, b) => {
    const load = (data) => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = `data:image/png;base64,${data}`; });
    const [one, two] = await Promise.all([load(a), load(b)]);
    if (one.width !== two.width || one.height !== two.height) return -1;
    const pixels = (image) => { const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height; const context = canvas.getContext("2d"); context.drawImage(image, 0, 0); return context.getImageData(0, 0, image.width, image.height).data; };
    const [p, q] = [pixels(one), pixels(two)];
    let apart = 0;
    for (let at = 0; at < p.length; at += 4) if (Math.abs(p[at] - q[at]) + Math.abs(p[at + 1] - q[at + 1]) + Math.abs(p[at + 2] - q[at + 2]) > 6) apart += 1;
    return apart;
  }, a, b);
}
// A clip (in the frame's coordinates) of what `selector` finds in the frame, as base64 PNG, the pointer out of the way.
async function frameShot(t, frame, rect) {
  const box = await (await frame.frameElement()).boundingBox();
  await t.page.mouse.move(5, 5);
  await new Promise((resolve) => setTimeout(resolve, 200));
  return t.page.screenshot({ clip: { x: box.x + Math.floor(rect.x), y: box.y + Math.floor(rect.y), width: Math.ceil(rect.w), height: Math.ceil(rect.h) }, encoding: "base64" });
}
const rectIn = (frame, selector, index = 0) => frame.evaluate((selector, index) => { const node = document.querySelectorAll(selector)[index]; if (!node) return null; const r = node.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, selector, index);
// The look of the field the focus is in: no line, round box, ring or fill of its own (what the reader's 2026-12-06 asked of every in-place field).
const focusedLook = (frame) => frame.evaluate(() => {
  const node = document.activeElement;
  const style = getComputedStyle(node);
  return { editable: node.isContentEditable, border: style.borderTopWidth, radius: style.borderTopLeftRadius, shadow: style.boxShadow, outline: style.outlineStyle, fill: style.backgroundColor, holder: getComputedStyle(node.closest(".dv-edit") ?? node).backgroundColor };
});
const plainLook = (look) => look && look.editable && look.border === "0px" && look.radius === "0px" && look.shadow === "none" && look.outline === "none" && look.fill === "rgba(0, 0, 0, 0)" && look.holder === "rgba(0, 0, 0, 0)";
const cellText = (frame, place, col) => frame.evaluate((place, col) => document.querySelector(`.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`)?.textContent ?? null, place, col);
const cursorAt = (frame) => frame.evaluate(() => {
  const cell = document.querySelector(".dv-cell[data-cursor]");
  return cell ? `${cell.closest(".dv-row").dataset.place}:${cell.dataset.col}` : null;
});

export async function folderDataEditCell(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const before = await fs.readFile(file, "utf8");
  const frame = frameOf(await open(t, helpers, folder, "orders.csv"));
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await asKind(t, waitFor, frame, 1), "城市 as words (guessed a status): a text cell's field is what this is about");
  // Pressed: its field in the cell, its words, no card.
  const cell = '.dv-row[data-place="3"] .dv-cell[data-col="1"]';
  await pressIn(t, frame, cell, { dx: 12 });
  const field = await waitFor(t, () => fieldIn(frame, cell), 3000);
  const opened = await fieldIn(frame, cell);
  t.check(field && opened?.value === "上海", "a cell pressed: its field in the cell, its words as they were", JSON.stringify(opened));
  t.check(await frame.evaluate(() => !document.querySelector(".dv-card")), "no card for words that fit");
  // As the database's cell (database.css .cell-editor.table): framed in its blue, its first line where the words stood,
  // longer than the cell wrapped and grown down.
  const cellLook = await frame.evaluate((selector) => {
    const field = document.querySelector(`${selector} .dv-editor`);
    const style = getComputedStyle(field);
    return { shadow: style.boxShadow, wrap: style.whiteSpace, line: style.lineHeight, top: style.paddingTop, height: field.offsetHeight, cell: field.parentElement.offsetHeight, dark: matchMedia("(prefers-color-scheme: dark)").matches };
  }, cell);
  t.check(cellLook.shadow.includes(cellLook.dark ? "rgb(114, 173, 240)" : "rgb(38, 120, 216)") && cellLook.wrap === "pre-wrap" && cellLook.line === "21px" && cellLook.top === "6px" && cellLook.height === 33, "its field: the database's blue frame, its words wrapped 14px/21px from 6px down, as high as the cell", JSON.stringify(cellLook));
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("市很长很长很长很长很长很长很长很长很长很长很长");
  t.check(await waitFor(t, () => frame.evaluate((selector) => document.querySelector(`${selector} .dv-editor`)?.offsetHeight > 40, cell), 2000), "typed past the cell: its words wrapped, the field grown down");
  for (let at = 0; at < 22; at++) await t.page.keyboard.press("Backspace");
  await t.page.keyboard.press("Enter");
  const written = await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n4,上海市,"), 5000);
  t.check(written, "Enter: written into the file");
  t.check((await fs.readFile(file, "utf8")) === before.replace("\r\n4,上海,", "\r\n4,上海市,"), "only that cell's words changed, CRLF and every other byte as they were");
  t.check((await cursorAt(frame)) === "4:1", "the cell below framed", await cursorAt(frame));
  // A key typed on the cell framed: its field, the words that key; Esc gives it up.
  await t.page.keyboard.type("X");
  t.check((await fieldIn(frame, '.dv-row[data-place="4"] .dv-cell[data-col="1"]'))?.value === "X", "a key typed on the framed cell opens its field with that key");
  await t.page.keyboard.press("Escape");
  await new Promise((resolve) => setTimeout(resolve, 400));
  t.check((await cellText(frame, 4, 1)) === "北京" && !(await fs.readFile(file, "utf8")).includes(",X,"), "Esc: given up, nothing written", await cellText(frame, 4, 1));
  // Tab: written, the cell beside.
  await pressIn(t, frame, '.dv-row[data-place="5"] .dv-cell[data-col="1"]', { dx: 12 });
  await waitFor(t, () => fieldIn(frame, '.dv-row[data-place="5"] .dv-cell[data-col="1"]'), 3000);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("杭州");
  await t.page.keyboard.press("Tab");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n6,杭州,"), 5000), "Tab: written");
  t.check((await cursorAt(frame)) === "5:2", "the cell beside framed", await cursorAt(frame));
  // 撤销, 重做 (the page's Ctrl+Z, Ctrl+Shift+Z): the file back, and forth.
  await t.page.keyboard.press("Escape");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n6,广州,"), 5000), "Ctrl+Z: the last edit undone in the file");
  t.check(await waitFor(t, async () => (await cellText(frame, 5, 1)) === "广州", 3000), "and on the page");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Shift");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Shift");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n6,杭州,"), 5000), "Ctrl+Shift+Z: redone");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".topbar .session-badge")?.textContent === "已保存"), 3000), "the top bar: 已保存");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

// Chinese typed on a cell framed with no field open (the user's 2026-12-14 of a database's cell, the data's tables the
// same): a real input method is off on the table's own focus (tests/browser/ime-keys.mjs), so the first letter came
// plain and opened the cell with it, "n你好" for ni'hao. The table's focus now rests on a field of its own (index.mjs
// catcher, shared/type-catch.mjs): the letters compose there from the first, drawn over the framed cell; the word chosen
// opens the cell's field with it. A cell framed by Enter (the one below), then a Mac's keys on the next; what an input
// method puts in at once (a Chinese comma); Ctrl+Z with a cell framed still the page's undo.
export async function folderDataEditIme(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const frame = frameOf(await open(t, helpers, folder, "orders.csv"));
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await asKind(t, waitFor, frame, 1), "城市 as words (guessed a status): a text cell's field is what this is about");
  const cell = (place) => `.dv-row[data-place="${place}"] .dv-cell[data-col="1"]`;
  // While it composes: what has the focus holds the pinyin and shows over the framed cell.
  const failures = [];
  const composing = (place) => async (composed) => {
    const seen = await frame.evaluate((selector) => {
      const node = document.activeElement;
      const box = node?.getBoundingClientRect();
      const at = document.querySelector(selector)?.getBoundingClientRect();
      return { value: node?.value ?? null, over: Boolean(at && box && Math.abs(box.left - at.left) < 2 && Math.abs(box.top - at.top) < 2 && box.width >= at.width - 2), shown: node ? Number(getComputedStyle(node).opacity) === 1 : false };
    }, cell(place));
    if (seen.value !== composed || !seen.over || !seen.shown) failures.push({ composed, ...seen });
  };
  // A cell pressed (its field), Enter: nothing changed, the cell below framed, no field open.
  await pressIn(t, frame, cell(3), { dx: 12 });
  await waitFor(t, () => fieldIn(frame, cell(3)), 3000);
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "4:1", 3000), "Enter: the cell below framed", await cursorAt(frame));
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const shootGrid = async (name) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    const grid = await frame.$(".dv-scroll") ?? await frame.$("body");
    await grid.screenshot({ path: path.join(shots, `${name}.png`) });
  };
  const typed = await typePinyin(t.page, "ni'hao", "你好", { frame, during: async (composed) => {
    await composing(4)(composed);
    if (composed === "ni'hao") await shootGrid("data-ime-composing");
  } });
  const opened = await waitFor(t, () => fieldIn(frame, cell(4)), 3000);
  const field = await fieldIn(frame, cell(4));
  t.check(typed.plain === "" && opened && field?.value === "你好", "a framed cell, pinyin typed: composed from the first letter, the word chosen opens its field with it, no letter before it", JSON.stringify({ typed, field }));
  t.check(failures.length === 0, "and while it composes the pinyin shows over the cell", JSON.stringify(failures));
  t.check(await frame.evaluate(() => [...document.querySelectorAll("[data-type-catch]")].every((node) => node.value === "" && Number(getComputedStyle(node).opacity) === 0)), "the table's own field unseen and empty again");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n5,你好,"), 5000), "Enter: 你好 written", (await fs.readFile(file, "utf8")).split("\r\n")[5]);
  // The next one down (广州, framed by that Enter), a Mac's keys; Esc gives it up.
  t.check(await waitFor(t, async () => (await cursorAt(frame)) === "5:1", 3000), "the cell below framed", await cursorAt(frame));
  failures.length = 0;
  const mac = await typePinyin(t.page, "hang'zhou", "杭州", { frame, macKey: true, during: composing(5) });
  await waitFor(t, () => fieldIn(frame, cell(5)), 3000);
  t.check(mac.plain === "" && (await fieldIn(frame, cell(5)))?.value === "杭州" && failures.length === 0, "a Mac's keys (the keydown's key the letter, keyCode 229): the same", JSON.stringify({ mac, field: await fieldIn(frame, cell(5)), failures }));
  await t.page.keyboard.press("Escape");
  await new Promise((resolve) => setTimeout(resolve, 300));
  // What an input method puts in at once (a Chinese comma) on the framed cell: its field with it; Esc, nothing written.
  await commitAtOnce(t.page, "，");
  await waitFor(t, () => fieldIn(frame, cell(5)), 3000);
  t.check((await fieldIn(frame, cell(5)))?.value === "，", "what an input method puts in at once opens the cell with it", JSON.stringify(await fieldIn(frame, cell(5))));
  await t.page.keyboard.press("Escape");
  await new Promise((resolve) => setTimeout(resolve, 300));
  t.check((await fs.readFile(file, "utf8")).includes("\r\n6,广州,"), "Esc twice: 广州 as it was");
  // 撤销 with the cell framed (the table's own field has the focus): the page's, 你好 taken out of the file.
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n5,北京,"), 5000), "Ctrl+Z with a cell framed: the page's undo, 北京 back", (await fs.readFile(file, "utf8")).split("\r\n").slice(4, 7).join(" | "));
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", JSON.stringify(errors));
}

export async function folderDataEditCard(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const csv = path.join(folder.root, "orders.csv");
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  // Words of more than a line: their card, edited there; Ctrl+Enter writes them (quoted, the line break in).
  await pressIn(t, frame, '.dv-row[data-place="1"] .dv-cell[data-col="3"]', { dx: 12 });
  const area = await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("dv-area") && document.activeElement.textContent === "多\n行"), 3000);
  t.check(area, "words of more than a line: their card, its words whole", await frame.evaluate(() => document.activeElement?.textContent));
  // The card's own words edited where they show (the reader's 2026-12-06: no blue round box): no line, round box, ring
  // or fill, in line with the card's title, the card's font; the card as wide as they are (220px at least).
  const areaLook = await focusedLook(frame);
  t.check(plainLook(areaLook), "the card's words: no line, no round box, no ring, no fill", JSON.stringify(areaLook));
  const lined = await frame.evaluate(() => {
    const words = document.activeElement;
    const title = document.querySelector(".dv-card .dv-card-title");
    const style = getComputedStyle(words);
    return { words: words.getBoundingClientRect().left + parseFloat(style.paddingLeft), title: title.getBoundingClientRect().left + parseFloat(getComputedStyle(title).paddingLeft), size: style.fontSize, card: document.querySelector(".dv-card").getBoundingClientRect().width };
  });
  t.check(Math.abs(lined.words - lined.title) < 0.5 && lined.size === "14px", "in line with the card's title, 14px", JSON.stringify(lined));
  t.check(Math.abs(lined.card - 220) < 1, "the card as wide as its words: 220px for two short lines (its least)", String(lined.card));
  // Typing: it grows (480px at most, then the words wrap) and never narrows while open; Esc gives the words up.
  await t.page.keyboard.type("，再加上很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长的一段");
  await new Promise((resolve) => setTimeout(resolve, 400));
  const grown = await frame.evaluate(() => document.querySelector(".dv-card").getBoundingClientRect().width);
  t.check(grown > 470 && grown <= 480.5, "typed: the card grew to its most (480px)", String(grown));
  for (let at = 0; at < 37; at++) await t.page.keyboard.press("Backspace");
  await new Promise((resolve) => setTimeout(resolve, 300));
  t.check(Math.abs((await frame.evaluate(() => document.querySelector(".dv-card").getBoundingClientRect().width)) - grown) < 0.5, "the words taken back out: the card not narrowed (no jump while typing)");
  const csvBefore = await fs.readFile(csv, "utf8");
  await t.page.keyboard.press("Escape");
  await new Promise((resolve) => setTimeout(resolve, 600));
  t.check((await frame.evaluate(() => !document.querySelector(".dv-card"))) && (await fs.readFile(csv, "utf8")) === csvBefore, "Esc: the card closed, nothing written");
  await pressIn(t, frame, '.dv-row[data-place="1"] .dv-cell[data-col="3"]', { dx: 12 });
  t.check(await waitFor(t, async () => (await frame.evaluate(() => document.activeElement?.textContent)) === "多\n行" && Math.abs((await frame.evaluate(() => document.querySelector(".dv-card")?.getBoundingClientRect().width)) - 220) < 1, 3000), "opened again: as wide as its words again");
  await t.page.keyboard.type("，第三行");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await fs.readFile(csv, "utf8")).includes('\r\n2,北京,37.5,"多\r\n行，第三行"\r\n'), 5000), "Ctrl+Enter: written, quoted, the line break kept", JSON.stringify((await fs.readFile(csv, "utf8")).split("\r\n").slice(2, 4)));
  t.check(await frame.evaluate(() => !document.querySelector(".dv-card")), "the card closed");

  // A JSONL's object in the table: its card's tree, a value edited where it shows.
  const jsonl = path.join(folder.root, "log.jsonl");
  await t.page.evaluate(() => document.querySelector('.section .row.folder-doc[data-path="log.jsonl"]').click());
  const logFrame = await viewerNamed(t, waitFor, "log.jsonl");
  t.check(Boolean(logFrame), "the JSONL opened");
  if (!logFrame) return;
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]')?.click());
  await waitFor(t, () => logFrame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="3"]'))), 6000);
  await pressIn(t, logFrame, '.dv-row[data-place="0"] .dv-cell[data-col="3"]');
  t.check(await waitFor(t, () => logFrame.evaluate(() => Boolean(document.querySelector(".dv-card.dv-peek .dv-tree .dv-edit"))), 4000), "an object's cell: its card, its tree's values to edit");
  const name = await logFrame.evaluate(() => [...document.querySelectorAll(".dv-card .dv-v-s.dv-edit")].find((node) => node.textContent === '"张三"') ? true : false);
  t.check(name, "the user's name in the tree");
  // Its line drawn at rest, then pressed: its words themselves the field, not a pixel moved (the quotes stay where they are).
  const nameIndex = await logFrame.evaluate(() => [...document.querySelectorAll(".dv-card .dv-node-line")].findIndex((line) => line.textContent === 'name: "张三"'));
  const nameLine = await rectIn(logFrame, ".dv-card .dv-node-line", nameIndex);
  const nameAtRest = await frameShot(t, logFrame, nameLine);
  await logFrame.evaluate(() => [...document.querySelectorAll(".dv-card .dv-v-s.dv-edit")].find((node) => node.textContent === '"张三"').click());
  t.check(await waitFor(t, () => logFrame.evaluate(() => document.activeElement?.classList.contains("dv-value-field") && document.activeElement.textContent === "张三"), 3000), "pressed: its words between the quotes the field");
  const valueLook = await focusedLook(logFrame);
  t.check(plainLook(valueLook), "no line, no round box, no blue ring, no fill (the pressed value's grey gone)", JSON.stringify(valueLook));
  await logFrame.evaluate(() => { document.activeElement.style.caretColor = "transparent"; getSelection().collapseToEnd(); });
  const nameEditing = await frameShot(t, logFrame, nameLine);
  const valueApart = await pixelsApart(t, nameAtRest, nameEditing);
  t.check(valueApart === 0, "its line while editing, the caret hidden: the same pixels as at rest (not a pixel moved)", String(valueApart));
  await logFrame.evaluate(() => { document.activeElement.style.caretColor = ""; });
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("丰");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(jsonl, "utf8")).split("\n")[0] === '{"id":1,"level":"info","request_id":12345678901234567890,"user":{"name":"张三丰","tags":["a","b"]}}', 5000), "written: that value alone, the big integer and the order as they were", (await fs.readFile(jsonl, "utf8")).split("\n")[0]);
  t.check(await waitFor(t, () => logFrame.evaluate(() => [...document.querySelectorAll(".dv-card .dv-v-s")].some((node) => node.textContent === '"张三丰"')), 3000), "the card's tree shows it as written");
  await t.page.keyboard.press("Escape");
  // A record opened in 记录: a key renamed in its tree.
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="records"]')?.click());
  await waitFor(t, () => logFrame.evaluate(() => Boolean(document.querySelector('.dv-rec[data-place="3"] .dv-preview'))), 6000);
  await logFrame.evaluate(() => document.querySelector('.dv-rec[data-place="3"] .dv-rec-line').click());
  await waitFor(t, () => logFrame.evaluate(() => Boolean(document.querySelector('.dv-rec[data-place="3"] .dv-tree .dv-k.dv-edit'))), 4000);
  const levelIndex = await logFrame.evaluate(() => [...document.querySelectorAll('.dv-rec[data-place="3"] .dv-tree .dv-node-line')].findIndex((line) => line.textContent.startsWith("level")));
  const levelLine = await rectIn(logFrame, '.dv-rec[data-place="3"] .dv-tree .dv-node-line', levelIndex);
  const levelAtRest = await frameShot(t, logFrame, levelLine);
  await logFrame.evaluate(() => [...document.querySelectorAll('.dv-rec[data-place="3"] .dv-tree .dv-k.dv-edit')].find((node) => node.textContent === "level").click());
  await waitFor(t, () => logFrame.evaluate(() => document.activeElement?.classList.contains("dv-value-field")), 3000);
  t.check(plainLook(await focusedLook(logFrame)), "a key pressed in 记录: its words the field, no box");
  await logFrame.evaluate(() => { document.activeElement.style.caretColor = "transparent"; getSelection().collapseToEnd(); });
  const keyApart = await pixelsApart(t, levelAtRest, await frameShot(t, logFrame, levelLine));
  t.check(keyApart === 0, "its line while editing the key: the same pixels as at rest", String(keyApart));
  await logFrame.evaluate(() => { document.activeElement.style.caretColor = ""; });
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("2");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(jsonl, "utf8")).split("\n")[3] === '{"id":2,"level2":"warn","k":"first","k":"second"}', 5000), "a key renamed in a record's tree: its words alone, the key written twice as it was", (await fs.readFile(jsonl, "utf8")).split("\n")[3]);
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

export async function folderDataEditRows(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  // 新建一行, under the last: a row of empty cells, its first cell's field open.
  await frame.evaluate(() => { const scroll = document.querySelector(".dv-scroll"); scroll.scrollTop = scroll.scrollHeight; });
  t.check(await waitFor(t, () => frame.evaluate(() => {
    const foot = document.querySelector(".dv-new")?.getBoundingClientRect();
    return Boolean(foot) && foot.top >= 0 && foot.bottom <= innerHeight + 1;
  }), 4000), "新建一行 under the last row, in the window once scrolled to the end");
  await pressIn(t, frame, ".dv-new");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).endsWith("\r\n,,,\r\n"), 5000), "a row of empty cells put after the last, CRLF after it");
  t.check(await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("dv-editor")), 4000), "its first cell's field open");
  await t.page.keyboard.type("301");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).endsWith("\r\n301,,,\r\n"), 5000), "typed into it");
  // A row's ⋯: 删除 (the database's row menu: 创建副本, 删除).
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollTop = 0; });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await pressIn(t, frame, '.dv-row[data-place="2"] .dv-cell[data-col="0"]', { dx: 5 });
  await t.page.keyboard.press("Escape");
  const more = await frame.evaluate(() => {
    const button = document.querySelector('.dv-row[data-place="2"] .dv-row-more');
    button?.click();
    return Boolean(button);
  });
  t.check(more && (await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 3000)), "a row's ⋯: its menu");
  t.check(await frame.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].map((row) => row.textContent.trim()).filter(Boolean).join("|").endsWith("创建副本|删除")), "its menu: 创建副本, 删除", await frame.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].map((row) => row.textContent.trim()).join("|")));
  await choose(frame, "删除");
  t.check(await waitFor(t, async () => !(await fs.readFile(file, "utf8")).includes('\r\n3,广州,74.5,"他说""好"""\r\n'), 5000), "删除: it and its line ending gone");
  t.check(await waitFor(t, async () => (await rowsOf(frame))[2]?.[1] === "4", 4000), "the rows after it moved up", JSON.stringify((await rowsOf(frame)).slice(0, 3)));
  // The header's +: a column named (the table core's new column's menu: its name, its kind); 重命名 a header's cell.
  await frame.evaluate(() => { document.querySelector(".dv-scroll").scrollLeft = 9999; });
  await pressIn(t, frame, ".dv-th-add");
  t.check(await waitFor(t, () => frame.evaluate(() => document.activeElement?.tagName === "INPUT" && Boolean(document.activeElement.closest(".popover")) && Boolean(document.querySelector('.popover .type-btn[data-type="text"]'))), 3000), "the header's +: a menu, its name's field, its kinds");
  await t.page.keyboard.type("状态");
  await frame.evaluate(() => document.querySelector('.popover .type-btn[data-type="text"]').click());
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("订单,城市,金额,备注,状态\r\n"), 5000), "the header a cell longer, the rows as they were");
  t.check(await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".dv-th .dv-th-name")].map((node) => node.textContent).join("|") === "订单|城市|金额|备注|状态"), 4000), "the new column shown");
  // A header pressed: its name typed where it stands (its words chosen), its menu under it.
  await frame.evaluate(() => document.querySelector('.dv-th[data-col="2"]').click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("th-input") && document.activeElement.textContent === "金额" && document.querySelectorAll(".popover .menu-item").length > 0), 3000), "a header pressed: its name typed in it, its menu under it");
  await t.page.keyboard.type("金额（元）");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).startsWith("订单,城市,金额（元）,备注,状态\r\n"), 5000), "the header's cell renamed");

  // A JSONL's bad line, in 记录: written as a line of words.
  const jsonl = path.join(folder.root, "log.jsonl");
  await t.page.evaluate(() => document.querySelector('.section .row.folder-doc[data-path="log.jsonl"]').click());
  const log = await viewerNamed(t, waitFor, "log.jsonl");
  t.check(Boolean(log), "the JSONL opened");
  if (!log) return;
  await pressIn(t, log, '.dv-rec[data-place="1"] .dv-raw', { dx: 30 });
  t.check(await waitFor(t, () => log.evaluate(() => document.activeElement?.classList.contains("dv-editor") && document.activeElement.value === "{bad json"), 3000), "a bad line pressed: its words in a field");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type('{"fixed":true}');
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(jsonl, "utf8")).split("\n")[1] === '{"fixed":true}', 5000), "written as a line, the other lines as they were");
  t.check(await waitFor(t, () => log.evaluate(() => document.querySelector('.dv-rec[data-place="1"] .dv-preview')?.textContent.includes("fixed: true")), 4000), "a record now");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

export async function folderDataTopbar(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  await fs.mkdir(path.join(folder.root, "数据"), { recursive: true });
  await fs.rename(path.join(folder.root, "log.jsonl"), path.join(folder.root, "数据", "服务日志.jsonl"));
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const bar = () => t.page.evaluate(() => ({
    crumbs: [...document.querySelectorAll(".topbar .crumb .t")].map((node) => node.textContent).join(" / "),
    views: [...document.querySelectorAll(".tb-data [role=tab]")].map((node) => `${node.textContent}${node.getAttribute("aria-selected") === "true" ? "*" : ""}`).join(","),
    // a tool the view has no use for: "-" after it (faded, not pressed: 筛选, 排序, 表格设置 in a JSONL's 记录, the user 2026-12-16)
    tools: [...document.querySelectorAll(".tb-data .tb-data-tool")].map((node) => `${node.dataset.tool}${node.getAttribute("aria-disabled") === "true" ? "-" : ""}`).join(","),
  }));
  const csvBar = await bar();
  t.check(csvBar.crumbs === "sheets / orders.csv" && csvBar.tools === "search,filter,sort,settings" && csvBar.views === "", "a CSV's top bar: its folder (the column's name at the root) and its name; 搜索, 筛选, 排序, 表格设置", JSON.stringify(csvBar));
  // Its facts at the foot of 更多.
  await t.page.evaluate(() => document.querySelector(".topbar .tb-right > .icon-btn[aria-haspopup='menu']").click());
  const facts = await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".menu .tb-data-facts div")].map((node) => node.textContent)), 3000);
  const said = await t.page.evaluate(() => [...document.querySelectorAll(".menu .tb-data-facts div")].map((node) => node.textContent));
  t.check(facts && /^CSV · 300 行 · [\d.]+ KB$/.test(said[0] ?? "") && said[1] === "逗号分隔 · UTF-8", "更多's foot: its format, rows and size; its delimiter and encoding", JSON.stringify(said));
  await t.page.keyboard.press("Escape");
  // The page's own background: a document's (white; #181818 dark), the table at its top, no chips row with nothing chosen.
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await frame.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  const look = await frame.evaluate(() => ({ body: getComputedStyle(document.body).backgroundColor, page: getComputedStyle(document.querySelector(".dv")).backgroundColor, chips: document.querySelector(".dv-chips-row").hidden, top: document.querySelector(".dv-head-row").getBoundingClientRect().top }));
  t.check(look.body === "rgb(255, 255, 255)" && look.page === "rgb(255, 255, 255)" && look.chips && look.top === 0, "white as a document's page, the table at the top", JSON.stringify(look));
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await frame.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  const dark = await frame.evaluate(() => getComputedStyle(document.querySelector(".dv")).backgroundColor);
  t.check(dark === "rgb(24, 24, 24)", "dark: #181818, a document's page in the dark", dark);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "" }]);
  await frame.evaluate(() => { delete document.documentElement.dataset.theme; });
  await t.page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  // 筛选 from the top bar: its menu at the frame's top under it, the chips row and its count; the tool blue.
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="filter"]').click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 3000), "筛选: a menu of the columns");
  const menuTop = await frame.evaluate(() => document.querySelector(".ge-pop")?.getBoundingClientRect().top ?? -1);
  t.check(menuTop >= 0 && menuTop < 20, "at the frame's top, under the top bar's button", String(menuTop));
  await choose(frame, "城市");
  // 城市 a status (three cities, guessed): its options under the card's value, 北京 picked.
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".dv-card .dv-value-pick")) && [...document.querySelectorAll(".popover .menu-item")].some((row) => row.textContent.trim() === "北京")), 3000);
  await choose(frame, "北京");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".dv-count")?.textContent === "筛选出 100 行" && !document.querySelector(".dv-chips-row").hidden), 6000), "the chips row over the table, what it leaves counted");
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => (await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="filter"]')?.classList.contains("on"))), 3000), "the top bar's 筛选 blue while a filter is on");
  // A JSONL in a folder: the folder's name; 记录 and 表格; 筛选, 排序 and 表格设置 working in 表格 alone (faded in 记录, there all the same:
  // nothing moves as the views change, ./topbar-source.mjs).
  await t.page.evaluate(() => document.querySelector('.section .row.folder-dir[data-path="数据"]')?.click());
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.section .row.folder-doc[data-path="数据/服务日志.jsonl"]'))), 5000);
  await t.page.evaluate(() => document.querySelector('.section .row.folder-doc[data-path="数据/服务日志.jsonl"]').click());
  t.check(await waitFor(t, async () => (await bar()).crumbs === "数据 / 服务日志.jsonl", 8000), "数据 / 服务日志.jsonl", JSON.stringify(await bar()));
  const records = await bar();
  t.check(records.views === "记录*,表格" && records.tools === "search,filter-,sort-,settings-", "a JSONL's: 记录 and 表格, 搜索; 筛选, 排序 and 表格设置 faded (the table's)", JSON.stringify(records));
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]').click());
  t.check(await waitFor(t, async () => { const now = await bar(); return now.views === "记录,表格*" && now.tools === "search,filter,sort,settings"; }, 4000), "表格: 筛选, 排序 and 表格设置 too", JSON.stringify(await bar()));
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

export async function folderDataConflict(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await asKind(t, waitFor, frame, 1), "城市 as words (guessed a status): a text cell's field is what this is about");
  const cell = '.dv-row[data-place="4"] .dv-cell[data-col="1"]';
  // Someone else writes another cell of the row while the field is open: taken in, the reader's cell written over it.
  await pressIn(t, frame, cell, { dx: 12 });
  await waitFor(t, () => fieldIn(frame, cell), 3000);
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("A");
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("\r\n5,北京,148.5,\r\n", "\r\n5,北京,148.5,外部写的备注\r\n"));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n5,北京A,148.5,外部写的备注\r\n"), 5000), "another cell of the row written outside: kept, the reader's cell written over it", (await fs.readFile(file, "utf8")).split("\r\n")[5]);
  t.check(await frame.evaluate(() => !document.querySelector(".ge-conflicts")), "no conflict for it");
  // Someone else writes the very cell while its field is open: a conflict card, nothing written; 保留我的 writes it.
  await pressIn(t, frame, cell, { dx: 12 });
  await waitFor(t, () => fieldIn(frame, cell), 3000);
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("B");
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("\r\n5,北京A,", "\r\n5,外部的城市,"));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".ge-conflicts .ge-conflict p")?.textContent === "第 5 行在你改的时候在外部改过了，这一处没有保存。"), 4000), "the same cell written outside: a conflict card");
  const versions = await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-version")].map((node) => node.textContent));
  t.check(versions.slice(0, 2).join("|") === "北京AB|外部的城市" && versions[2] === "5,外部的城市,148.5,外部写的备注", "the reader's words and the file's, each under its label, the file's row under them", JSON.stringify(versions));
  t.check((await fs.readFile(file, "utf8")).includes("\r\n5,外部的城市,"), "nothing written");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".topbar .session-badge")?.textContent === "1 处冲突待处理"), 3000), "the top bar says it waits");
  await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-btn")].find((node) => node.textContent === "保留我的").click());
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n5,北京AB,"), 5000), "保留我的: written over the file's");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".ge-conflicts")), 3000), "the card gone");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

// A JSONL's value edited on its card (a long string's field, an object's tree) while someone else writes the line: another
// value of the line written outside is kept, the reader's written over it; the very value a conflict card, nothing
// written, 用文件里的 keeps the file's, 保留我的 writes the reader's (folderDataConflictCard: the coordinator's 2026-12-06 review,
// "卡片里改 JSONL 的单个值时，外部同时改了会直接覆盖" was the gap).
export async function folderDataConflictCard(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "long.jsonl");
  const long = "这是一段很长的消息，".repeat(12);
  await fs.writeFile(file, `{"id":1,"msg":"${long}","n":5,"user":{"name":"张三"}}\n{"id":2,"msg":"短","n":6}\n`);
  const frame = await open(t, helpers, folder, "long.jsonl");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  const line = async () => (await fs.readFile(file, "utf8")).split("\n")[0];
  const outside = async (from, to) => fs.writeFile(file, (await fs.readFile(file, "utf8")).replace(from, to));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]').click());
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="0"] .dv-cell[data-col="1"]'))), 6000);
  const openMsg = async () => {
    await pressIn(t, frame, '.dv-row[data-place="0"] .dv-cell[data-col="1"]', { dx: 20 });
    return waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("dv-area")), 3000);
  };
  const ctrlEnter = async () => {
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.up("Control");
  };
  // Another value of the line written outside while the card's field is open: kept, the reader's value written over it.
  t.check(await openMsg(), "a string its cell cuts: its card's field");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("补充");
  await outside('"n":5', '"n":7');
  await settle();
  await ctrlEnter();
  t.check(await waitFor(t, async () => (await line()) === `{"id":1,"msg":"${long}补充","n":7,"user":{"name":"张三"}}`, 5000), "another value written outside: kept, the reader's written over the line as it is now", await line());
  t.check(await frame.evaluate(() => !document.querySelector(".ge-conflicts")), "no conflict for it");
  // The very value written outside: a conflict card, nothing written; 用文件里的 keeps the file's.
  t.check(await openMsg(), "its card again");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("再");
  await outside(`"msg":"${long}补充"`, '"msg":"外部改的消息"');
  await settle();
  await ctrlEnter();
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".ge-conflicts .ge-conflict p")?.textContent === "第 1 行在你改的时候在外部改过了，这一处没有保存。"), 4000), "the same value written outside: a conflict card");
  const versions = await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-version")].map((node) => node.textContent));
  t.check(versions[0] === `${long}补充再` && versions[1] === "外部改的消息", "the reader's words and the file's", JSON.stringify(versions));
  t.check((await line()).includes('"msg":"外部改的消息"'), "nothing written over the file's");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".topbar .session-badge")?.textContent === "1 处冲突待处理"), 3000), "the top bar says it waits");
  await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-btn")].find((node) => node.textContent === "用文件里的").click());
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".ge-conflicts")), 3000), "用文件里的: the card gone");
  await settle();
  t.check((await line()) === '{"id":1,"msg":"外部改的消息","n":7,"user":{"name":"张三"}}', "the file's kept", await line());
  // A value of an object's tree on its card, written outside meanwhile: a conflict card; 保留我的 writes the reader's.
  await pressIn(t, frame, '.dv-row[data-place="0"] .dv-cell[data-col="3"]');
  await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".dv-card .dv-v-s.dv-edit")].some((node) => node.textContent === '"张三"')), 4000);
  await frame.evaluate(() => [...document.querySelectorAll(".dv-card .dv-v-s.dv-edit")].find((node) => node.textContent === '"张三"').click());
  await waitFor(t, () => frame.evaluate(() => document.activeElement?.classList.contains("dv-value-field")), 3000);
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("丰");
  await outside('"name":"张三"', '"name":"李四"');
  await settle();
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".ge-conflicts .ge-conflict"))), 4000), "a value of the tree written outside meanwhile: a conflict card");
  const treeVersions = await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-version")].map((node) => node.textContent));
  t.check(treeVersions.slice(0, 2).join("|") === "张三丰|李四" && treeVersions[2]?.includes('"name":"李四"'), "the reader's words and the file's, the file's line under them", JSON.stringify(treeVersions));
  t.check((await line()).includes('"name":"李四"'), "nothing written over the file's");
  await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-btn")].find((node) => node.textContent === "保留我的").click());
  t.check(await waitFor(t, async () => (await line()) === '{"id":1,"msg":"外部改的消息","n":7,"user":{"name":"张三丰"}}', 5000), "保留我的: written over the file's, the rest of the line as the file has it", await line());
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

// Another program's write while a field is open (the review of 2026-12-06, H1): the edit names the record its field opened
// on, never the row now at that number. Rows put in above a CSV row whose city's field is open: written into that record,
// no card; a JSONL's bad line moved by a line put in at the top: the bad line written, the record above it kept; a key put
// in before a value whose field is open on a card: a conflict card, nothing written into the other key, 保留我的 writes it
// where its keys lead now (folderDataMovedRows).
export async function folderDataMovedRows(t, helpers) {
  const { waitFor } = helpers;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1600));
  const folder = await makeData(t);
  const csv = path.join(folder.root, "orders.csv");
  const log = path.join(folder.root, "log.jsonl");
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await asKind(t, waitFor, frame, 1), "城市 as words (guessed a status): a text cell's field is what this is about");
  // 1. Three rows put in above row 4 while its city's field is open.
  const cell = '.dv-row[data-place="3"] .dv-cell[data-col="1"]';
  await pressIn(t, frame, cell, { dx: 12 });
  const fieldOpened = await waitFor(t, () => fieldIn(frame, cell), 3000);
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("X");
  await fs.writeFile(csv, (await fs.readFile(csv, "utf8")).replace("订单,城市,金额,备注\r\n", "订单,城市,金额,备注\r\nA1,外部,0,\r\nA2,外部,0,\r\nA3,外部,0,\r\n"));
  await settle();
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(csv, "utf8")).includes("\r\n4,上海X,111.5,\r\n"), 5000), "rows put in above: written into the record the field opened on (4)", JSON.stringify({ fieldOpened, row: (await fs.readFile(csv, "utf8")).split("\r\n").find((line) => line.startsWith("4,")) }));
  const lines = (await fs.readFile(csv, "utf8")).split("\r\n");
  t.check(lines.includes('1,上海,0.5,"发票, 抬头"') && lines.includes("A3,外部,0,"), "record 1 and the rows put in untouched");
  t.check(await frame.evaluate(() => !document.querySelector(".ge-conflicts")), "no card: the record was found where it went");
  t.check(await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".dv-row:not(.wait)")].some((row) => row.querySelector(".dv-num")?.textContent === "7" && row.textContent.includes("上海X"))), 5000), "shown at its new number (7)");

  // 2. A JSONL's bad line, its field open; a line put in at the top.
  await t.page.evaluate(() => document.querySelector('.section .row.folder-doc[data-path="log.jsonl"]').click());
  const logFrame = await viewerNamed(t, waitFor, "log.jsonl");
  t.check(Boolean(logFrame), "the JSONL opened");
  if (!logFrame) return;
  await pressIn(t, logFrame, '.dv-rec[data-place="1"] .dv-raw', { dx: 30 });
  await waitFor(t, () => logFrame.evaluate(() => document.activeElement?.classList.contains("dv-editor")), 3000);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type('{"fixed":true}');
  await fs.writeFile(log, `{"id":0,"important":"do not lose me"}\n${await fs.readFile(log, "utf8")}`);
  await settle();
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(log, "utf8")).split("\n")[2] === '{"fixed":true}', 5000), "a bad line moved: written where it went (line 3)", JSON.stringify((await fs.readFile(log, "utf8")).split("\n").slice(0, 4)));
  t.check((await fs.readFile(log, "utf8")).split("\n")[1].includes('"request_id":12345678901234567890'), "the record above it, its big integer, kept");

  // 3. A key put in before the value whose field is open on the user's card.
  await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]')?.click());
  await waitFor(t, () => logFrame.evaluate(() => Boolean(document.querySelector('.dv-th[data-col="user"]'))), 6000);
  const userAt = await logFrame.evaluate(() => document.querySelector('.dv-th[data-col="user"]').dataset.at);
  await pressIn(t, logFrame, `.dv-row[data-place="1"] .dv-cell[data-col="${userAt}"]`);
  await waitFor(t, () => logFrame.evaluate(() => [...document.querySelectorAll(".dv-card .dv-v-s.dv-edit")].some((node) => node.textContent === '"张三"')), 4000);
  await logFrame.evaluate(() => [...document.querySelectorAll(".dv-card .dv-v-s.dv-edit")].find((node) => node.textContent === '"张三"').click());
  await waitFor(t, () => logFrame.evaluate(() => document.activeElement?.classList.contains("dv-value-field")), 3000);
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("丰");
  const before = await fs.readFile(log, "utf8");
  await fs.writeFile(log, before.replace('"request_id":12345678901234567890,', '"request_id":12345678901234567890,"admin":{"name":"root"},'));
  await settle();
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, () => logFrame.evaluate(() => Boolean(document.querySelector(".ge-conflicts .ge-conflict"))), 4000), "a key put in before the value: a conflict card");
  const card = await logFrame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-version")].map((node) => node.textContent));
  t.check(card[0] === "张三丰" && card[1] === "张三" && card[2]?.includes('"admin":{"name":"root"}'), "the reader's words, the file's value where its keys lead, the file's line", JSON.stringify(card));
  t.check((await fs.readFile(log, "utf8")).includes('"admin":{"name":"root"},"user":{"name":"张三"'), "nothing written into admin.name");
  await logFrame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-btn")].find((node) => node.textContent === "保留我的").click());
  t.check(await waitFor(t, async () => (await fs.readFile(log, "utf8")).includes('"admin":{"name":"root"},"user":{"name":"张三丰"'), 5000), "保留我的: written where its keys lead now (user.name), admin.name kept");
  { const errors = t.takeErrors(); t.check(errors.length === 0, "no page error", JSON.stringify(errors)); }
}

// A file another program holds open (review 2026-12-06 low 6 and N5: Excel keeps a CSV it has open so, a logger its log):
// an edit of as many bytes written where it stands; a longer one refused, the reader's words kept on a card that says why,
// 再试一次 once let go writes them (folderDataHeld).
export async function folderDataHeld(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const file = path.join(folder.root, "orders.csv");
  const frame = await open(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  t.check(await asKind(t, waitFor, frame, 1), "城市 as words (guessed a status): a text cell's field is what this is about");
  const { spawn } = await import("node:child_process");
  // A program holding it open to read and write (as a logger keeps its file, or a script that has not closed it yet).
  const holder = spawn(process.execPath, ["-e", `const fs=require("fs");const fd=fs.openSync(${JSON.stringify(file)}, "r+");console.log("held");process.stdin.on("data",()=>{fs.closeSync(fd);process.exit(0);});`]);
  await new Promise((resolve) => holder.stdout.on("data", (data) => String(data).includes("held") && resolve()));
  try {
    // As many bytes: written where they stand, the program's handle on the same file.
    const same = '.dv-row[data-place="2"] .dv-cell[data-col="1"]';
    await pressIn(t, frame, same, { dx: 12 });
    await waitFor(t, () => fieldIn(frame, same), 3000);
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("a");
    await t.page.keyboard.up("Control");
    await t.page.keyboard.type("广州");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n3,广州,"), 8000), "held: an edit of as many bytes written where it stands", (await fs.readFile(file, "utf8")).split("\r\n")[3]);
    // Longer: the file would be renamed over the one the program holds (what it writes next lost): refused, said.
    const cell = '.dv-row[data-place="4"] .dv-cell[data-col="1"]';
    await pressIn(t, frame, cell, { dx: 12 });
    await waitFor(t, () => fieldIn(frame, cell), 3000);
    await t.page.keyboard.press("End");
    await t.page.keyboard.type("市");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".ge-conflicts .ge-conflict p")?.textContent.startsWith("这个文件正被别的程序打开着")), 15000), "held: a longer edit refused, a card says why", await frame.evaluate(() => document.querySelector(".ge-conflicts")?.textContent ?? ""));
    t.check(await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-version")].map((node) => node.textContent).join() === "北京市"), "the reader's words kept on it");
  } finally {
    holder.stdin.write("x");
    await new Promise((resolve) => holder.on("exit", resolve));
  }
  await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-btn")].find((node) => node.textContent === "再试一次").click());
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n5,北京市,148.5,"), 8000), "再试一次 once let go: written");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".ge-conflicts")), 3000), "the card gone");
  t.takeErrors();
}

// The reader's own row taken out above a field opened before its answer came (the second review of 2026-12-06, N1: a
// 40 MB CSV, so that the delete takes a moment, the file copied): the field's edit written into its record, which moved up
// a row, no conflict card, the next record untouched; another program writing the row above the one being typed in (N2):
// no card, the reader's row written, the other's kept (folderDataOwnRows).
export async function folderDataOwnRows(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t);
  const big = path.join(folder.root, "big.csv");
  {
    const lines = ["id,name,v"];
    let size = 10;
    for (let n = 1; size < 40 * 1024 * 1024; n++) {
      const line = `${n},name${n},${n}`;
      lines.push(line);
      size += line.length + 1;
    }
    await fs.writeFile(big, `${lines.join("\n")}\n`);
  }
  const frame = await open(t, helpers, folder, "big.csv");
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  await pressIn(t, frame, '.dv-row[data-place="2"] .dv-cell[data-col="0"]', { dx: 5 });
  await t.page.keyboard.press("Escape");
  await frame.evaluate(() => document.querySelector('.dv-row[data-place="2"] .dv-row-more')?.click());
  await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".ge-pop-row, .popover .menu-item").length > 0), 3000);
  const writes = editAnswers(t);
  await choose(frame, "删除");
  const cell = '.dv-row[data-place="9"] .dv-cell[data-col="1"]';
  await pressIn(t, frame, cell, { dx: 12 });
  t.check(await waitFor(t, () => fieldIn(frame, cell), 3000), "row 10's name field open, the delete on its way");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("X");
  await t.page.keyboard.press("Enter");
  // The file not touched until both writes are answered (editAnswers: a read of it meanwhile is an open the write's one look
  // before its rename takes for another program's, and the write held).
  const said = await writes.after(2, 40000);
  const head = (await headOf(big)).split("\n");
  t.check(head.includes("10,name10X,10"), "N1: written into record 10 (a row up since)", JSON.stringify({ answers: said, head: head.slice(0, 13) }));
  t.check(!head.includes("3,name3,3") && head.includes("11,name11,11"), "row 3 gone, record 11 untouched");
  t.check(await frame.evaluate(() => !document.querySelector(".ge-conflict")), "no conflict card for the reader's own delete", await frame.evaluate(() => document.querySelector(".ge-conflicts")?.textContent ?? ""));
  await fs.rm(big, { force: true });

  // N2: another program writes row 4 while row 5's field is open.
  await t.page.evaluate(() => document.querySelector('.section .row.folder-doc[data-path="orders.csv"]').click());
  const orders = path.join(folder.root, "orders.csv");
  const view = await viewerNamed(t, waitFor, "orders.csv");
  t.check(Boolean(view), "orders.csv opened");
  if (!view) return;
  t.check(await asKind(t, waitFor, view, 1), "城市 as words (guessed a status): a text cell's field is what this is about");
  const five = '.dv-row[data-place="4"] .dv-cell[data-col="1"]';
  await pressIn(t, view, five, { dx: 12 });
  t.check(await waitFor(t, () => fieldIn(view, five), 3000), "row 5's field open");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("Z");
  const text = await fs.readFile(orders, "utf8");
  const row4 = text.split("\r\n").find((line) => line.startsWith("4,"));
  await fs.writeFile(orders, text.replace(`\r\n${row4}\r\n`, `\r\n${row4}已付\r\n`));
  await new Promise((resolve) => setTimeout(resolve, 1600));
  const written = editAnswers(t);
  await t.page.keyboard.press("Enter");
  const answer = await written.after(1, 5000);
  t.check((await fs.readFile(orders, "utf8")).split("\r\n").some((line) => line.startsWith("5,") && line.includes("Z")), "N2: the row above changed outside: row 5 written", `${JSON.stringify(answer)} ${(await fs.readFile(orders, "utf8")).split("\r\n").slice(4, 7).join(" | ")}`);
  t.check((await fs.readFile(orders, "utf8")).includes(`${row4}已付`), "the other program's row kept");
  t.check(await view.evaluate(() => !document.querySelector(".ge-conflict")), "no conflict card");
  t.takeErrors();
}

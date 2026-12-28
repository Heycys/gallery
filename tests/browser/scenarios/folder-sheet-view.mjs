import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { EXCEL_DIR } from "../../fixtures/xlsx/index.mjs";
import { book, fx, inl, modifyPassword, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { entriesOf } from "../../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { docRow } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// An Excel workbook's whole page (docs/folders.md "Excel workbooks", X3: src/editor/page/sheet-view/): what is looked at,
// copied and found of it (its cells edited: ./folder-sheet-edit.mjs).
// folderSheetView (C1, C2, C3, C5, C7): the sheets' tabs in the file's order, the file's own sheet first, the hidden ones not there
//   and 全部工作表's menu saying how many are hidden; a sheet's place (its scroll, its selection) kept as the reader goes to
//   another and back, and as the page loads again in the tab; Ctrl+PageDown, Ctrl+PageUp; a drag, Shift+↓, Ctrl+A, PageDown,
//   Home, Ctrl+End, Ctrl+Home, the pointer held past the bottom (the sheet scrolls); merged areas one cell each, pressed whole;
//   the frozen rows and column standing still; hidden rows and columns not drawn, their numbers and letters skipped; the cell's
//   card (a formula alone, its cell showing the result the file keeps whole, a number none, one with no result: 未计算 and why; its address the
//   page's); ?at= (its sheet, its cell selected); gallery
//   status saying the cells selected (X5: 销售!A2:B4, the first words in them, how many) and gallery open --cell 'sheet'!B3 followed in the
//   workbench (its sheet shown, the cell selected, the address the document's own after), the file's bytes as they were.
// folderSheetCopy (C4): Ctrl+C the cells as they show between tabs and lines, a table as well; a merged area whole, its words in
//   its first cell; a range down to rows not read yet (read first, the clipboard written as they come); past 10,000 cells
//   nothing, said why.
// folderSheetFind (C6): Ctrl+F's line, 华东's 1/12, Enter, Shift+Enter (round to the last), the hits lit, the one gone to
//   selected; another sheet: its own hits alone; Esc closes it, the hits no more lit.
// folderSheetReadOnly (B1): a workbook that is not edited (it has a password to modify it): Delete, Backspace, Ctrl+D, a paste of
//   words, Ctrl+X, a key typed, Enter, F2, a double click (the cell's card, held), a right click on a row's number (复制 alone): no
//   request but GETs from the page, no field open, the file's bytes as they were.
// GALLERY_XLSX_SHOTS=<folder> takes the pictures, light and dark: the cell's card, the frozen pane, merged areas, the find, 全部工作表's
//   menu, the notice after a copy.

const SHOTS = process.env.GALLERY_XLSX_SHOTS ?? "";
// (Windows refuses a read in the moment the server puts the new file in place.)
export const bytesOf = (file, left = 40) => fs.readFile(file).catch(async (error) => { if (!left || !["EBUSY", "EPERM", "EACCES"].includes(error.code)) throw error; await pause(50); return bytesOf(file, left - 1); });
export const hashOf = async (file) => createHash("sha256").update(await bytesOf(file)).digest("hex");
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const letters = (col) => String.fromCharCode(65 + col);

// The folder of workbooks: the corpus's (销售: three sheets shown, two hidden; 报表: merged, hidden, frozen; 公式), and three
// written here: 两张 (a sheet of 800 rows and another), 未计算 (formulas with no result), 大表 (3,000 rows by 4 columns).
export async function makeBooks(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "workbooks");
  await fs.mkdir(root, { recursive: true });
  await fs.copyFile(path.join(EXCEL_DIR, "zh-basic.xlsx"), path.join(root, "销售.xlsx"));
  await fs.copyFile(path.join(EXCEL_DIR, "merges-hidden-frozen.xlsx"), path.join(root, "报表.xlsx"));
  await fs.copyFile(path.join(EXCEL_DIR, "formulas.xlsx"), path.join(root, "公式.xlsx"));
  const rowsOf = (count, cols) => Array.from({ length: count }, (_, at) => row(at + 1, Array.from({ length: cols }, (_, col) => (col === 1 ? inl(`B${at + 1}`, `名${at + 1}`) : num(`${letters(col)}${at + 1}`, col === 0 ? at + 1 : (at + 1) * 10 + col))))).join("");
  await fs.writeFile(path.join(root, "两张.xlsx"), zipBuffer(book({ sheets: [{ name: "甲", xml: ws(rowsOf(800, 6)) }, { name: "乙", xml: ws(rowsOf(50, 3)) }] })));
  await fs.writeFile(path.join(root, "未计算.xlsx"), zipBuffer(book({ sheets: [{ name: "未算", xml: ws([row(1, [inl("A1", "数"), inl("B1", "两倍")]), row(2, [num("A2", 4), fx("B2", "A2*2", null)]), row(3, [num("A3", 5), fx("B3", "A3*2", 10)])].join("")) }] })));
  const pane = '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>';
  const wide = Array.from({ length: 200 }, (_, at) => row(at + 1, Array.from({ length: 30 }, (_, col) => {
    const ref = `${col < 26 ? letters(col) : `A${letters(col - 26)}`}${at + 1}`;
    if (col === 0) return inl(ref, at === 0 ? "项目" : at === 1 ? "一月" : `第 ${at - 1} 项`);
    return at < 2 ? inl(ref, `列 ${col}`) : num(ref, at * 100 + col);
  }))).join("");
  await fs.writeFile(path.join(root, "冻结.xlsx"), zipBuffer(book({ sheets: [{ name: "冻结", xml: ws(wide, { head: pane }) }] })));
  await fs.writeFile(path.join(root, "大表.xlsx"), zipBuffer(book({ sheets: [{ name: "明细", xml: ws(rowsOf(3000, 4)) }] })));
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "registered");
  await openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "销售.xlsx")), 10000), "listed");
  return folder;
}

// The page of workbook `name` (the workbench's shown one, ready, its grid drawn): its frame.
// `empty`: a workbook just made, no cell of it with words.
export async function openBook(t, waitFor, folder, name, { click = true, ms = 15000, empty = false } = {}) {
  if (click) await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, name));
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      try {
        if (!frame.url().includes(`/~${folder.id}/generated/`) || frame.isDetached()) continue;
        const element = await frame.frameElement().catch(() => null);
        if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
        const seen = await frame.evaluate((name) => ({ ready: document.documentElement.hasAttribute("data-doc-ready"), title: document.title, done: document.querySelector(".sv")?.dataset.done ?? null, cells: document.querySelectorAll(".sv-cell span").length, status: document.querySelector(".sv-status")?.textContent ?? "" }), name).catch(() => null);
        openBook.seen = seen;
        if (seen?.ready && seen.title === name && seen.done === "1" && (empty || seen.cells > 0)) found = frame;
      } catch {
        continue;
      }
    }
    return Boolean(found);
  }, ms);
  return found;
}

// A cell's (place "row:col") middle on the window; null where it is not drawn.
export async function pointOf(frame, at, { dx = null } = {}) {
  const box = await (await frame.frameElement()).boundingBox();
  const rect = await frame.evaluate((at) => {
    const nodes = [...document.querySelectorAll(`.sv-cell[data-at="${at}"]`)];
    const node = nodes.find((one) => one.classList.contains("sv-merge")) ?? nodes[0];
    if (!node) return null;
    const { left, top, width, height } = node.getBoundingClientRect();
    return { left, top, width, height };
  }, at);
  return rect ? { x: box.x + rect.left + (dx ?? Math.min(rect.width / 2, 20)), y: box.y + rect.top + rect.height / 2 } : null;
}
export async function press(t, frame, at, { shift = false } = {}) {
  const point = await pointOf(frame, at);
  if (!point) return false;
  if (shift) await t.page.keyboard.down("Shift");
  await t.page.mouse.click(point.x, point.y);
  if (shift) await t.page.keyboard.up("Shift");
  return true;
}
export async function keys(t, ...names) {
  for (const name of names.slice(0, -1)) await t.page.keyboard.down(name);
  await t.page.keyboard.press(names.at(-1));
  for (const name of names.slice(0, -1).reverse()) await t.page.keyboard.up(name);
}
export const selOf = (frame) => frame.evaluate(() => document.querySelector(".sv")?.dataset.sel ?? "");
export const addressOf = (frame) => frame.evaluate(() => document.querySelector(".sv")?.dataset.address ?? "");
export const toastSays = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast")].some((node) => node.textContent.includes(words)), words);
export const toastText = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "));
// The copy (or cut) the browser fires for Ctrl+C on what has the focus: what the page put on the clipboard.
export const clip = (frame, kind = "copy") => frame.evaluate((kind) => {
  const transfer = new DataTransfer();
  const event = new ClipboardEvent(kind, { clipboardData: transfer, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return { plain: transfer.getData("text/plain"), html: transfer.getData("text/html"), taken: event.defaultPrevented };
}, kind);
// The page's clipboard written by navigator.clipboard.write (rows read first): its text/plain and text/html kept to look at.
export const catchClipboard = (frame) => frame.evaluate(() => {
  window.__clip = null;
  const write = async (items) => {
    const item = items[0];
    const read = async (type) => (item.types.includes(type) ? (await item.getType(type)).text() : null);
    window.__clip = { plain: await read("text/plain"), html: await read("text/html") };
  };
  Object.defineProperty(navigator, "clipboard", { value: { write, writeText: async (words) => { window.__clip = { plain: words, html: null }; } }, configurable: true });
});
async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await pause(250);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

export async function folderSheetView(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeBooks(t, helpers);
  const errors = [];
  t.page.on("pageerror", (error) => errors.push(String(error?.message ?? error)));

  // ---------- C1: the tabs, the file's own sheet first, 全部工作表 ----------
  let frame = await openBook(t, waitFor, folder, "销售.xlsx");
  t.check(Boolean(frame), "销售.xlsx opened");
  if (!frame) return;
  const tabs = await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].map((node) => [node.textContent, node.getAttribute("aria-selected")]));
  t.check(JSON.stringify(tabs) === JSON.stringify([["汇总 (最终)", "false"], ["销售", "true"], ["成本 & 费用", "false"]]), "the sheets shown in the file's order, the file's own (销售) first, the hidden two not there", JSON.stringify(tabs));
  await frame.evaluate(() => document.querySelector(".sv-all").click());
  const menu = await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-label, .ge-pop .ge-pop-title")].map((node) => node.textContent).join("|")).then((words) => words.includes("另有")), 3000);
  const rows = await frame.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-label, .ge-pop .ge-pop-title .ge-pop-name")].map((node) => node.textContent));
  t.check(menu && rows.join("|") === "汇总 (最终)|销售|成本 & 费用|另有 2 个隐藏的工作表", "全部工作表: each sheet shown, how many hidden at its foot (not their names)", JSON.stringify(rows));
  t.check(await frame.evaluate(() => Boolean(document.querySelector(".ge-pop [data-current]")?.textContent.includes("销售"))), "the one shown marked");
  t.check(await frame.evaluate(() => !document.querySelector("select")), "no browser's own drop-down");
  await shot(t, "xlsx-all-sheets");
  await frame.evaluate(() => [...document.querySelectorAll(".ge-pop button, .ge-pop [role=menuitemradio], .ge-pop [role=menuitem]")].find((node) => node.textContent.includes("成本"))?.click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "成本 & 费用" && !document.querySelector(".ge-pop:not([hidden])")), 3000), "a row of the menu: that sheet shown");

  // ---------- C7: the cell's card (the cell bar's until the user's 2026-12-17 item 27) ----------
  frame = await openBook(t, waitFor, folder, "公式.xlsx");
  t.check(Boolean(frame), "公式.xlsx opened");
  if (!frame) return;
  await press(t, frame, "12:1");
  const bar = () => frame.evaluate(() => {
    const card = document.querySelector(".sv-card");
    const shown = Boolean(card && !card.hidden);
    return { address: document.querySelector(".sv")?.dataset.address ?? "", shown, value: shown ? card.querySelector(".sv-card-value")?.textContent ?? "" : "", result: shown && !card.querySelector(".sv-card-result").hidden ? card.querySelector(".sv-card-result").textContent : "", note: shown && !card.querySelector(".sv-card-note").hidden ? card.querySelector(".sv-card-note").textContent : "" };
  });
  t.check(await waitFor(t, async () => (await bar()).value === "=SUM(B2:B11)", 4000), "B13: its formula on its card", JSON.stringify(await bar()));
  const said = await bar();
  t.check(said.address === "B13" && said.result === "" && (await frame.evaluate(() => document.querySelector('.sv-cell[data-at="12:1"]')?.textContent)) === "110", "its address; the result the file keeps in its cell whole (110), not again on the card", JSON.stringify(said));
  await press(t, frame, "3:0");
  t.check(await waitFor(t, async () => (await bar()).address === "A4", 4000) && !(await bar()).shown, "a number (nothing cut, no formula): no card", JSON.stringify(await bar()));
  frame = await openBook(t, waitFor, folder, "未计算.xlsx");
  t.check(Boolean(frame), "未计算.xlsx opened");
  if (!frame) return;
  t.check(await frame.evaluate(() => document.querySelector('.sv-cell[data-at="1:1"]')?.textContent === "未计算"), "a formula the file keeps no result of: 未计算 in its cell");
  await press(t, frame, "1:1");
  t.check(await waitFor(t, async () => (await bar()).value === "=A2*2" && (await bar()).note.includes("这个公式还没有结果，用 Excel 打开就会算"), 4000), "its card: the formula, why no result shows", JSON.stringify(await bar()));
  await shot(t, "xlsx-cellcard");

  // ---------- C5: merged areas, the frozen pane, hidden rows and columns ----------
  frame = await openBook(t, waitFor, folder, "报表.xlsx");
  t.check(Boolean(frame), "报表.xlsx opened");
  if (!frame) return;
  const merged = await frame.evaluate(() => [...document.querySelectorAll(".sv-merge")].map((node) => [node.dataset.at, node.textContent, Math.round(node.getBoundingClientRect().height)]));
  t.check(merged.some(([at, words]) => at === "0:0" && words === "季度报表") && merged.some(([at, words, height]) => at === "1:2" && words === "二月"), "merged areas drawn one cell each (A1:E1, C2:C4)", JSON.stringify(merged));
  // (A press where C1 is: the cells A1:E1 covers are not drawn, the area is.)
  const inside = await pointOf(frame, "0:0", { dx: 260 });
  await t.page.mouse.click(inside.x, inside.y);
  t.check(await waitFor(t, async () => (await addressOf(frame)) === "A1", 3000), "a press inside A1:E1: the area's first cell is the one the keys are at", await addressOf(frame));
  const framed = await frame.evaluate(() => {
    const merge = [...document.querySelectorAll('.sv-merge[data-at="0:0"]')].map((node) => node.getBoundingClientRect());
    const cursor = [...document.querySelectorAll(".sv-cursor")].map((node) => node.getBoundingClientRect());
    const left = Math.min(...cursor.map((box) => box.left));
    const right = Math.max(...cursor.map((box) => box.right));
    return { cursor: right - left, merge: Math.max(...merge.map((box) => box.right)) - Math.min(...merge.map((box) => box.left)) };
  });
  t.check(Math.abs(framed.cursor - framed.merge) <= 3, "the whole area framed", JSON.stringify(framed));
  const heads = async () => frame.evaluate(() => ({ numbers: [...document.querySelectorAll(".sv-rownum")].map((node) => node.textContent), letters: [...document.querySelectorAll(".sv-col")].map((node) => node.textContent), frozen: [...document.querySelectorAll(".sv-p-nf .sv-rownum")].map((node) => node.textContent), lines: [...document.querySelectorAll(".sv-freeze")].filter((node) => !node.hidden).length }));
  const start = await heads();
  t.check(!start.letters.includes("D") && start.letters.includes("G") && !["5", "12", "13"].some((n) => start.numbers.includes(n)), "hidden rows (5, 12, 13) and column (D) not drawn; an empty column (G) there", JSON.stringify(start));
  t.check(start.frozen.join(",") === "1,2" && start.lines === 2, "rows 1 and 2 and column A frozen, the frozen pane's edges drawn", JSON.stringify(start));
  await shot(t, "xlsx-merged-frozen");
  // A sheet of 200 rows by 30 columns, two rows and a column frozen: scrolled down and across, they stand still.
  frame = await openBook(t, waitFor, folder, "冻结.xlsx");
  t.check(Boolean(frame), "冻结.xlsx opened", JSON.stringify(openBook.seen));
  if (!frame) return;
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 26 * 40; document.querySelector(".sv-scroll").scrollLeft = 900; });
  await pause(400);
  const moved = await heads();
  t.check(moved.frozen.join(",") === "1,2" && !moved.numbers.includes("3") && moved.numbers.includes("45") && moved.letters.includes("A") && !moved.letters.includes("B") && moved.lines === 2, "scrolled down and across: the frozen rows and column stand still", JSON.stringify(moved));
  t.check(await frame.evaluate(() => [...document.querySelectorAll(".sv-p-ff .sv-cell span")].map((node) => node.textContent).join(",")) === "项目,一月", "the corner's cells (A1, A2) there too");
  await shot(t, "xlsx-frozen-scrolled");

  // ---------- C2: each sheet's place, kept ----------
  frame = await openBook(t, waitFor, folder, "两张.xlsx");
  t.check(Boolean(frame), "两张.xlsx opened", JSON.stringify(openBook.seen));
  if (!frame) return;
  await press(t, frame, "2:2");
  await press(t, frame, "8:4", { shift: true });
  t.check((await selOf(frame)) === "2:2:8:4", "C3:E9 selected", await selOf(frame));
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 26 * 499; });
  await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".sv-rownum")].some((node) => node.textContent === "500")), 3000);
  const scrolled = await frame.evaluate(() => document.querySelector(".sv-scroll").scrollTop);
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="1"]').click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "乙" && [...document.querySelectorAll(".sv-cell span")].some((node) => node.textContent === "名1")), 4000), "乙 shown");
  t.check((await selOf(frame)) === "", "乙's own place: nothing selected");
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="0"]').click());
  const back = await waitFor(t, async () => (await selOf(frame)) === "2:2:8:4" && Math.abs((await frame.evaluate(() => document.querySelector(".sv-scroll").scrollTop)) - scrolled) < 30, 4000);
  t.check(back, "甲 again: its scroll (row 500) and its selection (C3:E9) as they were", JSON.stringify({ sel: await selOf(frame), top: await frame.evaluate(() => document.querySelector(".sv-scroll").scrollTop), scrolled }));
  await t.page.reload();
  frame = await openBook(t, waitFor, folder, "两张.xlsx", { click: false, ms: 8000 }) ?? (await openBook(t, waitFor, folder, "两张.xlsx"));
  t.check(Boolean(frame), "the workbench loaded again: 两张.xlsx shown");
  if (!frame) return;
  t.check(await waitFor(t, async () => (await selOf(frame)) === "2:2:8:4" && (await frame.evaluate(() => document.querySelector(".sv-scroll").scrollTop)) > 26 * 400, 4000), "and its place still kept in this tab of the browser", JSON.stringify({ sel: await selOf(frame), top: await frame.evaluate(() => document.querySelector(".sv-scroll").scrollTop) }));
  await press(t, frame, `${await frame.evaluate(() => document.querySelector(".sv-cell[data-at]")?.dataset.at ?? "0:0")}`);
  await keys(t, "Control", "PageDown");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "乙"), 3000), "Ctrl+PageDown: the next sheet");
  await keys(t, "Control", "PageUp");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "甲"), 3000), "Ctrl+PageUp: the one before");

  // ---------- C3: the pointer and the keys ----------
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 0; document.querySelector(".sv-scroll").scrollLeft = 0; });
  await pause(200);
  const from = await pointOf(frame, "1:0");
  const to = await pointOf(frame, "4:2");
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down();
  await t.page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await t.page.mouse.move(to.x, to.y, { steps: 4 });
  await t.page.mouse.up();
  t.check((await selOf(frame)) === "1:0:4:2", "a drag: the range A2:C5", await selOf(frame));
  await keys(t, "Shift", "ArrowDown");
  t.check((await selOf(frame)) === "1:0:5:2", "Shift+↓: one more row", await selOf(frame));
  await keys(t, "Control", "a");
  t.check((await selOf(frame)) === "0:0:799:5", "Ctrl+A: the sheet's cells (800 rows, 6 columns)", await selOf(frame));
  await press(t, frame, "0:0");
  await keys(t, "PageDown");
  const paged = Number((await selOf(frame)).split(":")[2]);
  t.check(paged > 5, "PageDown: a screen down", await selOf(frame));
  await keys(t, "PageUp");
  t.check(Number((await selOf(frame)).split(":")[2]) === 0, "PageUp: back", await selOf(frame));
  await keys(t, "Control", "End");
  t.check(await waitFor(t, async () => (await selOf(frame)) === "799:5:799:5" && (await addressOf(frame)) === "F800", 3000), "Ctrl+End: the sheet's last cell (F800, its row read as it comes into view)", `${await selOf(frame)} ${await addressOf(frame)}`);
  await keys(t, "Home");
  t.check((await selOf(frame)) === "799:0:799:0", "Home: the row's first", await selOf(frame));
  await keys(t, "Control", "Home");
  t.check((await selOf(frame)) === "0:0:0:0", "Ctrl+Home: A1", await selOf(frame));
  // Held past the bottom while it selects: the sheet scrolls, the range follows.
  const top = await pointOf(frame, "2:1");
  const frameBox = await (await frame.frameElement()).boundingBox();
  await t.page.mouse.move(top.x, top.y);
  await t.page.mouse.down();
  await t.page.mouse.move(top.x, frameBox.y + frameBox.height - 50, { steps: 6 });
  await t.page.mouse.move(top.x, frameBox.y + frameBox.height + 30, { steps: 3 });
  await pause(900);
  await t.page.mouse.up();
  const after = await frame.evaluate(() => document.querySelector(".sv-scroll").scrollTop);
  const dragged = (await selOf(frame)).split(":").map(Number);
  t.check(after > 0 && dragged[2] > 20, "held past the bottom: the sheet scrolled, the range followed", JSON.stringify({ after, dragged }));

  // ---------- ?at=: an address's cell ----------
  frame = await openBook(t, waitFor, folder, "销售.xlsx");
  if (!frame) return;
  const here = await frame.evaluate(() => location.href.split("?")[0]);
  await frame.goto(`${here}?at=${encodeURIComponent("'成本 & 费用'!B3")}`);
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "成本 & 费用" && document.querySelector(".sv")?.dataset.address === "B3"), 6000), "?at='成本 & 费用'!B3: its sheet shown, B3 selected", await frame.evaluate(() => [document.querySelector(".sv-tab[aria-selected=true]")?.textContent, document.querySelector(".sv")?.dataset.address]).catch(() => null));

  // ---------- X5: gallery status says the cells selected; gallery open --cell takes the reader to one ----------
  const sheetPath = path.join(folder.root, "销售.xlsx");
  const sheetBefore = await hashOf(sheetPath);
  frame = await openBook(t, waitFor, folder, "销售.xlsx");
  t.check(Boolean(frame), "销售.xlsx opened for gallery status");
  if (!frame) return;
  // (The tab keeps the place it was at: the sheet it was left on, here 成本 & 费用 of the ?at= above: 销售 is picked.)
  await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === "销售")?.click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "销售" && [...document.querySelectorAll(".sv-cell span")].some((node) => node.textContent === "华东")), 4000), "销售 shown");
  await press(t, frame, "1:0");
  await press(t, frame, "3:1", { shift: true });
  const statusOf = async (test, timeout = 10000) => {
    let found = null;
    await waitFor(t, async () => (found = JSON.parse(t.gallery("status", "--json")).last) && test(found), timeout);
    return found;
  };
  let entry = await statusOf((each) => each.selection?.cells?.range === "A2:B4");
  t.check(entry?.selection?.cells?.sheet === "销售" && entry.selection.text.includes("华东") && entry.selection.length === 6 && entry.selection.blocks.length === 0, "gallery status --json: the selection's sheet and range, its first words, its six cells", JSON.stringify(entry?.selection));
  t.check(entry?.fileVersion === undefined && entry?.markdown === undefined, "no version of the file, no block to find in it", JSON.stringify([entry?.fileVersion, entry?.markdown]));
  const statusText = t.gallery("status");
  t.check(statusText.includes("销售!A2:B4，共 6 格") && /选中：「.*华东/.test(statusText) && statusText.includes("--sheet 销售 --rows 2-4"), "and as the command says it, with how to read those rows", statusText.slice(0, 900));
  t.check(t.gallery("status", sheetPath).includes("销售!A2:B4"), "gallery status <the workbook>: its own entry");
  const reads = t.gallery("read", sheetPath, "--sheet", "销售", "--rows", "2-4", "--format", "text");
  t.check(reads.split("\n")[0].startsWith("华东\t笔记本\t10"), "the rows it names read by gallery read", reads.slice(0, 200));
  const refusal = (...args) => {
    try {
      t.gallery(...args);
      return null;
    } catch (error) {
      return String(error.message);
    }
  };
  // gallery open --cell: the address carries the sheet and the cell; followed, that sheet is shown and the cell selected.
  const printed = t.gallery("open", sheetPath, "--cell", "'成本 & 费用'!B3", "--no-browser");
  const address = /http:\/\/127\.0\.0\.1:\d+\/(#~fp-[a-z2-7]{26}\/\S+)/.exec(printed)?.[1] ?? "";
  t.check(printed.includes("定位：工作表「成本 & 费用」的 B3") && decodeURIComponent(address).endsWith("?at='成本 & 费用'!B3"), "gallery open --cell: its sheet and cell said, in the address", printed.slice(0, 700));
  await t.page.evaluate((hash) => { location.hash = hash; }, address);
  frame = await openBook(t, waitFor, folder, "销售.xlsx", { click: false });
  t.check(Boolean(frame) && (await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "成本 & 费用" && document.querySelector(".sv")?.dataset.address === "B3"), 10000)), "the address followed: 成本 & 费用 shown, B3 selected", Boolean(frame) ? await frame.evaluate(() => [document.querySelector(".sv-tab[aria-selected=true]")?.textContent, document.querySelector(".sv")?.dataset.address]).catch(() => null) : null);
  t.check(!(await t.page.evaluate(() => location.hash)).includes("?at="), "the address is the workbook's own once it is open (a reload does not jump again)", await t.page.evaluate(() => location.hash));
  entry = await statusOf((each) => each.selection?.cells?.range === "B3");
  t.check(entry?.selection?.cells?.sheet === "成本 & 费用" && t.gallery("status").includes("'成本 & 费用'!B3"), "and gallery status says it, the sheet's name quoted as an address needs", JSON.stringify(entry?.selection));
  t.check(/没有叫「不存在」的工作表/.test(refusal("open", sheetPath, "--cell", "不存在!A1", "--no-browser") ?? "") && /隐藏的/.test(refusal("open", sheetPath, "--cell", "草稿!A1", "--no-browser") ?? "") && /不是格子的地址/.test(refusal("open", sheetPath, "--cell", "xx", "--no-browser") ?? ""), "--cell refused for a sheet not there, a hidden one, a word that is no cell");
  t.check((await hashOf(sheetPath)) === sheetBefore, "the workbook's bytes as they were");
  t.check(errors.length === 0, "no page error", JSON.stringify(errors));
}

export async function folderSheetCopy(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeBooks(t, helpers);
  await t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  let frame = await openBook(t, waitFor, folder, "销售.xlsx");
  t.check(Boolean(frame), "销售.xlsx opened");
  if (!frame) return;
  const before = await hashOf(path.join(folder.root, "销售.xlsx"));
  await t.page.evaluate(() => navigator.clipboard.writeText("before"));
  await t.page.click('.tb-right [aria-label="操作"]');
  await t.page.waitForSelector(".menu .menu-item");
  await t.page.click(".menu .menu-item");
  const sheetCopy = () => t.page.evaluate(() => navigator.clipboard.readText());
  t.check(await waitFor(t, async () => {
    const text = await sheetCopy();
    return text.startsWith("地区\t产品\t数量") && text.includes("华东\t笔记本\t10") && text.includes("1,000.00");
  }, 5000), "copy content copies the active worksheet, including formatted values", JSON.stringify([(await sheetCopy()).slice(0, 100), await toastText(t)]));
  // A1:C3: their words between tabs and lines, a table as well.
  await press(t, frame, "0:0");
  await press(t, frame, "2:2", { shift: true });
  const copied = await clip(frame);
  t.check(copied.taken && copied.plain === "地区\t产品\t数量\n华东\t笔记本\t10\n华北\t显示器\t5" || copied.plain.startsWith("地区\t产品\t数量\n华东\t笔记本\t10\n"), "Ctrl+C: the cells as they show, between tabs and lines", JSON.stringify(copied).slice(0, 200));
  t.check(copied.html.startsWith("<table>") && copied.html.split("<tr>").length === 4, "and as a table of three rows", copied.html.slice(0, 120));
  t.check(await waitFor(t, () => toastSays(t, "已复制 9 格"), 3000), "已复制 9 格", await toastText(t));
  await shot(t, "xlsx-copied");
  // One cell with a format: its words as they show (1,000.00).
  await press(t, frame, "1:4");
  const one = await clip(frame);
  t.check(one.plain === "1,000.00" && !one.html, "one cell: its words alone, as they show", JSON.stringify(one));
  // A real Ctrl+C (the browser's own event): the system clipboard.
  await press(t, frame, "0:0");
  await press(t, frame, "1:1", { shift: true });
  await keys(t, "Control", "c");
  t.check(await waitFor(t, async () => (await t.page.evaluate(() => navigator.clipboard.readText().catch(() => null))) === "地区\t产品\n华东\t笔记本", 3000), "the browser's Ctrl+C: on the system's clipboard", await t.page.evaluate(() => navigator.clipboard.readText().catch((error) => error.message)));

  // ---------- merged areas ----------
  frame = await openBook(t, waitFor, folder, "报表.xlsx");
  if (!frame) return;
  await press(t, frame, "0:0");
  const merged = await clip(frame);
  t.check(merged.plain === "季度报表", "a merged area alone: its words alone", JSON.stringify(merged));
  await press(t, frame, "1:0", { shift: true });
  const grown = await clip(frame);
  t.check(grown.plain === "季度报表\t\t\t\n区域\t一月\t二月\t四月\n行 1\t1\t\t4\n行 2\t2\t\t8", "A1:A2 grown to the merged areas it meets (A1:E1, C2:C4): each one's words in its first cell, the cells it covers empty, the hidden column left out", JSON.stringify(grown.plain));

  // ---------- rows not read yet; past 10,000 cells ----------
  frame = await openBook(t, waitFor, folder, "大表.xlsx");
  if (!frame) return;
  await catchClipboard(frame);
  await press(t, frame, "0:0");
  await press(t, frame, "0:2", { shift: true });
  await keys(t, "Control", "Shift", "ArrowDown");
  t.check((await selOf(frame)) === "0:0:2999:2", "Ctrl+Shift+↓: the range to row 3,000", await selOf(frame));
  const unread = await frame.evaluate(() => ![...document.querySelectorAll(".sv-rownum")].some((node) => node.textContent === "1500"));
  const windows = () => frame.evaluate(() => performance.getEntriesByType("resource").filter((entry) => entry.name.includes("/folder/sheet-rows?")).length);
  await frame.evaluate(() => performance.setResourceTimingBufferSize(5000));
  const windowsBefore = await windows();
  const taken = await clip(frame);
  t.check(taken.taken && taken.plain === "", "Ctrl+C: taken by the page (its rows read first, the clipboard written as they come)", JSON.stringify(taken).slice(0, 120));
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(window.__clip)), 15000), "the clipboard written");
  const got = await frame.evaluate(() => window.__clip);
  const lines = got?.plain?.split("\n") ?? [];
  t.check(unread && lines.length === 3000 && lines.every((line, at) => line === `${at + 1}\t名${at + 1}\t${(at + 1) * 10 + 2}`), "9,000 cells, most of their rows not read before: every row's words in order", JSON.stringify({ unread, count: lines.length, first: lines[0], last: lines.at(-1) }));
  const asked = (await windows()) - windowsBefore;
  t.check(asked > 0 && asked <= 10, "their thirty blocks read up to four in one request", String(asked));
  t.check(Boolean(got?.html?.startsWith("<table>")) && got.html.split("<tr>").length === 3001, "and as a table");
  await frame.evaluate(() => { window.__clip = null; });
  await keys(t, "Control", "a");
  const refused = await clip(frame);
  t.check(refused.taken && (await waitFor(t, () => toastSays(t, "一次最多复制"), 3000)), "Ctrl+A, Ctrl+C: 12,000 cells refused, said why", await toastText(t));
  await pause(300);
  t.check(await frame.evaluate(() => window.__clip === null), "nothing copied");
  t.check((await hashOf(path.join(folder.root, "销售.xlsx"))) === before, "销售.xlsx: its bytes as they were");
}

export async function folderSheetFind(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeBooks(t, helpers);
  const frame = await openBook(t, waitFor, folder, "销售.xlsx");
  t.check(Boolean(frame), "销售.xlsx opened");
  if (!frame) return;
  const fieldShown = () => t.page.evaluate(() => Boolean(document.querySelector(".topbar .tb-find")));
  await press(t, frame, "5:5");
  await keys(t, "Control", "f");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.activeElement?.matches(".topbar .tb-find input") ?? false), 3000), "Ctrl+F: the find's field, in the top bar");
  await t.page.keyboard.type("华东");
  const count = () => t.page.evaluate(() => document.querySelector(".topbar .tb-find-said")?.textContent ?? "");
  t.check(await waitFor(t, async () => (await count()) === "1/12", 5000), "华东: 1/12", await count());
  t.check(await waitFor(t, async () => (await addressOf(frame)) === "A2", 2000), "the first hit selected (A2)", await addressOf(frame));
  const lit = await frame.evaluate(() => ({ hits: document.querySelectorAll(".sv-hit").length, now: document.querySelectorAll(".sv-hit.now").length }));
  t.check(lit.hits >= 2 && lit.now >= 1, "the hits lit, the one gone to darker", JSON.stringify(lit));
  await shot(t, "xlsx-find");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await count()) === "2/12", 2000), "Enter: the next", await count());
  const second = await addressOf(frame);
  await keys(t, "Shift", "Enter");
  t.check(await waitFor(t, async () => (await count()) === "1/12" && (await addressOf(frame)) === "A2", 2000), "Shift+Enter: the one before", await count());
  await keys(t, "Shift", "Enter");
  t.check(await waitFor(t, async () => (await count()) === "12/12", 2000), "Shift+Enter at the first: round to the last", await count());
  await t.page.click('.topbar .tb-find [aria-label="下一个"]');
  t.check(await waitFor(t, async () => (await count()) === "1/12", 2000), "the arrow down: round to the first", await count());
  t.check(second !== "A2", "the next is another cell", second);
  // Another sheet: its hits alone (汇总 (最终) holds 华东 once).
  await frame.evaluate(() => document.querySelector('.sv-tab[data-sheet="0"]').click());
  t.check(await waitFor(t, async () => (await count()) === "1/1", 5000), "汇总 (最终): its own hits alone, 1/1", await count());
  await t.page.focus(".topbar .tb-find input");
  await keys(t, "Escape");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".sv-hit") && document.hasFocus()), 2000) && !(await fieldShown()), "Esc: closed, the hits no more lit, the focus the grid's");
  // The top bar's 查找 (the page's tool, the session's data-tool): opens it, its last words kept; × closes it.
  const tool = '.tb-data-tool[data-tool="search"]';
  t.check(await waitFor(t, () => t.page.evaluate((tool) => Boolean(document.querySelector(tool)), tool), 3000), "the top bar: 查找");
  await t.page.evaluate((tool) => document.querySelector(tool).click(), tool);
  t.check(await waitFor(t, async () => (await fieldShown()) && (await count()) === "1/1", 5000), "the top bar's 查找: its field in its place, the last words found again", await count());
  await t.page.click(".topbar .tb-find-close");
  t.check(await waitFor(t, async () => !(await fieldShown()), 3000), "×: closed");
}

export async function folderSheetReadOnly(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeBooks(t, helpers);
  const file = path.join(folder.root, "销售.xlsx");
  const parts = [];
  for (const [name, entry] of await entriesOf(await fs.readFile(file))) parts.push({ name, data: await entry.text() });
  await fs.writeFile(file, zipBuffer(modifyPassword(parts)));
  const before = await hashOf(file);
  const frame = await openBook(t, waitFor, folder, "销售.xlsx");
  t.check(Boolean(frame), "销售.xlsx opened");
  if (!frame) return;
  const badge = () => t.page.evaluate(() => { const node = document.querySelector(".session-badge[data-readonly]"); return node ? `${node.textContent}|${node.getAttribute("data-tip") ?? node.getAttribute("aria-label") ?? node.title}` : ""; });
  await press(t, frame, "2:1");
  t.check(await waitFor(t, async () => (await badge()).startsWith("只读"), 8000), "只读 beside the file's name", await badge());
  // The page's own requests (its frame is isolated, the workbench's listener does not see them): each fetch, beacon and
  // XMLHttpRequest with its method, kept in the frame; the workbench's own (its presence and the like) are not the page's.
  await frame.evaluate(() => {
    window.__asked = [];
    const fetched = window.fetch;
    window.fetch = (input, init = {}) => {
      window.__asked.push(`${(init.method ?? input?.method ?? "GET").toUpperCase()} ${String(input?.url ?? input).replace(/^https?:\/\/[^/]+/, "").split("?")[0]}`);
      return fetched(input, init);
    };
    const beacon = navigator.sendBeacon?.bind(navigator);
    navigator.sendBeacon = (url, data) => { window.__asked.push(`BEACON ${url}`); return beacon ? beacon(url, data) : true; };
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) { window.__asked.push(`${String(method).toUpperCase()} ${url}`); return open.call(this, method, url, ...rest); };
    window.__entries = performance.getEntriesByType("resource").length;
  });
  await press(t, frame, "2:1");
  const paste = (words) => frame.evaluate((words) => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", words);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, words);
  await keys(t, "Delete");
  t.check(await waitFor(t, () => toastSays(t, "只能看"), 3000), "a key that would write: the reader told why the workbook is only looked at", await toastText(t));
  for (const step of [["Backspace"], ["Control", "d"], ["Control", "x"], ["a"], ["Enter"], ["F2"], ["Escape"]]) await keys(t, ...step);
  await press(t, frame, "2:1");
  const cut = await clip(frame, "cut");
  t.check(cut.taken && cut.plain !== "" && (await waitFor(t, () => toastSays(t, "没有剪切"), 3000)), "Ctrl+X: copied, and said that nothing was cut", `${JSON.stringify(cut)} ${await toastText(t)}`);
  await paste("甲\t乙\n丙\t丁");
  const cell = await pointOf(frame, "4:2");
  await t.page.mouse.click(cell.x, cell.y, { count: 2 });
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-card.held:not([hidden])")), 3000), "a double click: the cell's card, held, no editor", await frame.evaluate(() => document.querySelector(".sv-card")?.outerHTML.slice(0, 300)));
  const number = await frame.evaluate(() => {
    const node = document.querySelector('.sv-rownum[data-d="3"]');
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  const box = await (await frame.frameElement()).boundingBox();
  await t.page.mouse.click(box.x + number.x, box.y + number.y, { button: "right" });
  const rows = () => frame.evaluate(() => [...document.querySelectorAll(".ge-pop [role=menuitem]")].map((node) => node.textContent));
  t.check(await waitFor(t, async () => (await rows()).length > 0, 3000) && (await rows()).every((row) => row.startsWith("复制")), "a right press: 复制 alone", JSON.stringify(await rows()));
  await t.page.keyboard.press("Escape");
  // A find (its GETs: the wrapped fetch seen at work).
  await press(t, frame, "0:0");
  await keys(t, "Control", "f");
  await waitFor(t, () => t.page.evaluate(() => document.activeElement?.matches(".topbar .tb-find input") ?? false), 3000);
  await t.page.keyboard.type("华东");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".topbar .tb-find-said")?.textContent === "1/12"), 5000), "a find all the same");
  await keys(t, "Escape");
  await pause(1500);
  const asked = await frame.evaluate(() => window.__asked);
  const loaded = await frame.evaluate(() => performance.getEntriesByType("resource").slice(window.__entries).map(({ name }) => name).filter((name) => !/\/src\/.*\.mjs/.test(name))); // (the menu's own modules aside)
  const writes = asked.filter((line) => !line.startsWith("GET "));
  t.check(writes.length === 0 && asked.length > 0, "no request but GETs from the page (its cells, its card, its find)", JSON.stringify(asked));
  t.check(loaded.length <= asked.length, "and none it made another way", JSON.stringify({ loaded, asked }));
  t.check(await frame.evaluate(() => [...document.querySelectorAll("input, textarea, [contenteditable=true]")].every((node) => !node.offsetWidth || node.closest(".sv-field-layer[hidden]"))), "no field open anywhere on the page");
  t.check((await hashOf(file)) === before, "the file's bytes as they were");
}

import fs from "node:fs/promises";
import path from "node:path";
import { STYLES, book, fx, inl, modifyPassword, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { docRow } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// The look of an Excel workbook's page (docs/folders.md "Excel workbooks" "The page"; the user's 2026-12-17 items 26–29):
// folderSheetLook (both workbooks with a password to modify them, so only looked at; an edited one's grid goes on under the keys:
// ./folder-sheet-edit.mjs):
//   - 只读 beside the file's name where 已保存 is (the session's badge: .session-badge.muted, its tip why), none in the top bar's
//     right; no cell bar over the grid (no .sv-cellbar). Two tabs on one bar: 只读 in the top bar's right (.tb-readonly, its
//     tip why). Split, one tab per pane: each pane's bar its strip of tabs (0.5.2), so 只读 at the workbook's bar's right as with two
//     tabs, none on the CSV's bar;
//   - a cell whose words the cell cuts (a long note, two lines) pressed: a card under it with its words whole, the cell not under
//     the card, the card inside the window (a press on it the cell's under it: the next cell pressed through it); a short cell: no
//     card; a formula: its formula alone where its cell shows its result whole, its result under it where the cell cuts it (A44,
//     a long words' result in a narrow column); D43's in the view's last rows above the scrollbar and the foot; ↓ to the next
//     cell: the card follows (another's, or none);
//     Esc: it goes; a double click on a short cell: its card, held (its words selectable), Esc;
//   - a range: its address straight under its last cell (.sv-range), the one the cell bar said (D4:F10, the hidden rows 8 and 9
//     skipped by the numbers), on none of the cells chosen however it was chosen (down to its end, up from it), no card; a range
//     down to the view's bottom, and one past it: its chip right of the last cell, inside the cells' view, never on the scrollbar
//     or the foot; to the view's own corner: inside the range's corner, off the cell the keys are at;
//   - 表格设置 in the top bar (the CSV's tool): its card with 固定行 › and 固定列 ›; 固定行 › 不固定: no frozen row, kept as the page
//     loads again (Gallery's data folder, never the file); 固定列 › 到「C」为止: three; the file's own given back by its row; a
//     short window: 固定行's gray rows and its note 窗口太矮… in sight at the card's bottom (固定列's “1 column” in English: tests/unit/i18n.mjs);
//   - the frozen pane's edges one line of 1 px in the CSV's frozen edge's color (--ge-line-strong), no shadow; the numbers after
//     hidden rows marked by that line too (1 px, never the 2 px bar), with a tip saying how many are hidden; the file's bytes as
//     they were;
//   - 格子.xlsx (sheet-bits, 2026-12-17: sheet-look's 检查 7 and grid-scroll's §6): a cell's lines by the file's alignment down,
//     at 2, 1.25 and 1.5 every line it shows whole inside it (Range boxes, a one-line cell's beside it): B2 (three lines, the
//     default bottom) its last, B3 (top) its first, B4 (center) its middle one, D4:D5 (merged, two rows) the two that fit; B6
//     (two lines, its format not wrapping them) on one line, as Excel shows it, its card both; 门店.xlsx's C6 the same; B2's card
//     all three; 小表 (6×4) at 1280×800, 1100×777 and 900×640 scrolling neither way, no sideways rail, its panes to the view's
//     bottom, the grid's lines to its right and bottom; the keys as far as they go: no scroll, the cell they stop at whole, a
//     press on the column the edge cuts nothing, the pointer there no cell's; 宽表 (30 columns) its rail and its 12 px band;
//     合并's areas at their bottom, top and middle beside A4's one line, E1:E3's last of the three lines that fit on A1:B3's line
//     (a row's room from the bottom, never squeezed); its bytes as they were. Fails on main (26 checks; sheet-bits' check of
//     2026-12-17 added the B6, C6, B4, E1:E3 and pointer ones, failing before it).
// GALLERY_SHEET_LOOK_SHOTS=<folder> takes the pictures (light and dark, at 1280×800 of a 2× screen: the user's 2560×1600),
// GALLERY_SHEET_LOOK_STAGE=before|after their names' first word: the page, a cut cell's card, a formula's, a range, 表格设置, the
// frozen edges magnified at 1.25, 1.5 and 2 (a Chrome of that scale), the CSV's beside them, English, a narrow window.

const SHOTS = process.env.GALLERY_SHEET_LOOK_SHOTS ?? "";
const STAGE = process.env.GALLERY_SHEET_LOOK_STAGE ?? "after";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LONG = "本月新开了两个柜台，客流比上个月多了三成，周末下午排队较长，建议增加收银人手";
const TWO_LINES = "第一行备注\n第二行：换行写的";
const STORES = ["华东一店", "华东二店", "华北一店", "华北二店", "华南一店", "华南二店", "西南一店", "西北一店", "东北一店", "华中一店"];
const PEOPLE = ["张敏", "李强", "王芳", "赵磊", "陈静", "刘洋", "杨帆", "黄蕾", "周杰", "吴桐"];
const LETTERS = "ABCDEFGH";

// The workbook: a merged title (A1:H1), a head (row 2), 40 rows of stores (row 3 to 42: a note cut by its narrow column on row 4, one
// of two lines on row 6, rows 8 and 9 hidden, B12:B13 merged), 合计 a formula of each row with its result kept, 占比 one, the last
// row's sums (G43 a formula with no result kept), A44 a formula whose words column A cuts; two rows and a column frozen, its
// columns' widths the file's.
function workbook() {
  const rows = [row(1, [inl("A1", "2026 年第四季度门店销售汇总（示例数据）", 9)])];
  rows.push(row(2, ["门店", "负责人", "备注", "一月", "二月", "三月", "合计", "占比"].map((words, at) => inl(`${LETTERS[at]}2`, words, 5))));
  for (let r = 3; r <= 42; r++) {
    const at = r - 3;
    const months = [120 + ((at * 37) % 90), 110 + ((at * 53) % 95), 130 + ((at * 29) % 80)];
    const note = r === 4 ? LONG : r === 6 ? TWO_LINES : r % 5 === 0 ? "正常" : "";
    const cells = [inl(`A${r}`, `${STORES[at % 10]}${at >= 10 ? ` ${Math.floor(at / 10) + 1}` : ""}`), inl(`B${r}`, PEOPLE[at % 10]), ...(note ? [inl(`C${r}`, note)] : [])];
    months.forEach((value, m) => cells.push(num(`${LETTERS[3 + m]}${r}`, value)));
    const sum = months.reduce((a, b) => a + b, 0);
    cells.push(fx(`G${r}`, `SUM(D${r}:F${r})`, sum), fx(`H${r}`, `G${r}/G$43`, (sum / 18000).toFixed(4), { style: 2 }));
    rows.push(row(r, cells, r === 8 || r === 9 ? ' hidden="1"' : ""));
  }
  rows.push(row(43, [inl("A43", "合计", 5), fx("D43", "SUM(D3:D42)", 6600), fx("E43", "SUM(E3:E42)", 6200), fx("F43", "SUM(F3:F42)", 6400), fx("G43", "SUM(G3:G42)", null)]));
  rows.push(row(44, [fx("A44", 'CONCATENATE("共 ",COUNTA(A3:A42)," 家门店，数据都是编的")', "共 40 家门店，数据都是编的", { type: "str" })]));
  const head = '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>' +
    '<cols><col min="1" max="1" width="11" customWidth="1"/><col min="2" max="2" width="8" customWidth="1"/><col min="3" max="3" width="14" customWidth="1"/><col min="4" max="7" width="8" customWidth="1"/><col min="8" max="8" width="9" customWidth="1"/></cols>';
  const tail = '<mergeCells count="2"><mergeCell ref="A1:H1"/><mergeCell ref="B12:B13"/></mergeCells>';
  return zipBuffer(modifyPassword(book({ sheets: [{ name: "门店", xml: ws(rows.join(""), { head, tail }) }, { name: "说明", xml: ws(row(1, [inl("A1", "这个工作簿是编的示例数据")])) }] })));
}
// 格子.xlsx (what sheet-look's visual check and grid-scroll's left, sheet-bits): 小表, a sheet of 6 rows by 4 columns whose B2 is
// three lines in the file's default vertical alignment (bottom), B3 two lines aligned to the top, B4 three centered, C3 one line
// aligned to the top, D4:D5 merged of three lines, B6 two lines its format does not wrap (what pandas or openpyxl write: Excel
// shows them on one line); 宽表, 30 columns of numbers (wider than any window); 合并, three merged areas
// three rows high (one line at the bottom, the top, the middle) and one of five lines at the bottom. Its styles the samples' and
// three more: 11 vertical="top", 12 vertical="center", 13 the default with wrapText (the lines Excel's Alt+Enter writes).
const TOP = 11;
const MIDDLE = 12;
const WRAP = 13;
const GRID_STYLES = STYLES.replace('<cellXfs count="11">', '<cellXfs count="14">').replace("</cellXfs>",
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1"/></xf></cellXfs>');
const B2 = "第一行备注\n第二行备注\n最后一行：靠下";
const B3 = "靠上：第一行\n靠上：第二行";
const B4 = "居中：第一行\n居中：第二行\n居中：第三行";
const D4 = "合并：一\n合并：二\n合并：三";
const E1 = "五行：一\n五行：二\n五行：三\n五行：四\n五行：五";
const B6 = "北京市\n朝阳区";
function gridBook() {
  const small = [
    row(1, ["项目", "说明", "负责人", "备注"].map((words, at) => inl(`${LETTERS[at]}1`, words, 5))),
    row(2, [inl("A2", "华东一店"), inl("B2", B2, WRAP), inl("C2", "张敏"), inl("D2", "正常")]),
    row(3, [inl("A3", "华东二店"), inl("B3", B3, TOP), inl("C3", "李强", TOP), inl("D3", "—")]),
    row(4, [inl("A4", "华北一店"), inl("B4", B4, MIDDLE), inl("C4", "王芳"), inl("D4", D4, WRAP)]),
    row(5, [inl("A5", "华北二店"), inl("B5", "一行的字"), inl("C5", "赵磊")]),
    row(6, [inl("A6", "华南一店"), inl("B6", B6), inl("C6", "陈静")]),
  ].join("");
  const smallHead = '<cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="20" customWidth="1"/><col min="3" max="3" width="8" customWidth="1"/><col min="4" max="4" width="14" customWidth="1"/></cols>';
  const wideLetters = (col) => (col < 26 ? String.fromCharCode(65 + col) : `A${String.fromCharCode(65 + col - 26)}`);
  const wide = Array.from({ length: 8 }, (_, r) => row(r + 1, Array.from({ length: 30 }, (_, col) => (r === 0 ? inl(`${wideLetters(col)}1`, `列 ${col + 1}`, 5) : num(`${wideLetters(col)}${r + 1}`, r * 100 + col))))).join("");
  const merged = row(1, [inl("A1", "靠下的标题"), inl("C1", "靠上", TOP), inl("D1", "居中", MIDDLE), inl("E1", E1, WRAP)]) + row(4, [inl("A4", "下面一行")]);
  const mergedHead = '<cols><col min="1" max="2" width="10" customWidth="1"/><col min="5" max="5" width="12" customWidth="1"/></cols>';
  return zipBuffer(modifyPassword(book({
    styles: GRID_STYLES,
    sheets: [
      { name: "小表", xml: ws(small, { head: smallHead, tail: '<mergeCells count="1"><mergeCell ref="D4:D5"/></mergeCells>' }) },
      { name: "宽表", xml: ws(wide) },
      { name: "合并", xml: ws(merged, { head: mergedHead, tail: '<mergeCells count="4"><mergeCell ref="A1:B3"/><mergeCell ref="C1:C3"/><mergeCell ref="D1:D3"/><mergeCell ref="E1:E3"/></mergeCells>' }) },
    ],
  })));
}
// The same stores as a CSV (its frozen edge measured beside the workbook's).
const csvOf = () => `门店,负责人,备注,一月,二月,三月\r\n${Array.from({ length: 40 }, (_, at) => `${STORES[at % 10]},${PEOPLE[at % 10]},${at === 1 ? LONG : ""},${120 + ((at * 37) % 90)},${110 + ((at * 53) % 95)},${130 + ((at * 29) % 80)}`).join("\r\n")}\r\n`;

async function makeFolder(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "sheet-look");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "门店.xlsx"), workbook());
  await fs.writeFile(path.join(root, "门店.csv"), csvOf());
  await fs.writeFile(path.join(root, "格子.xlsx"), gridBook());
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "registered");
  await openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "门店.xlsx")), 10000), "listed");
  return folder;
}

// The frame of the workbook shown (its grid drawn, read to its end).
async function sheetFrame(t, waitFor, folder, { click = true, ms = 15000, name = "门店.xlsx" } = {}) {
  if (click) await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, name));
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      try {
        if (!frame.url().includes(`/~${folder.id}/generated/`) || frame.isDetached()) continue;
        const element = await frame.frameElement().catch(() => null);
        if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
        // (Its own workbook's, by a sheet of it: the other workbook's frame may still stand while this one comes.)
        const ready = await frame.evaluate((tab) => document.documentElement.hasAttribute("data-doc-ready") && document.querySelector(".sv")?.dataset.done === "1" && document.querySelectorAll(".sv-cell span").length > 0 && [...document.querySelectorAll(".sv-tab")].some((node) => node.textContent === tab), name === "格子.xlsx" ? "小表" : "门店").catch(() => false);
        if (ready) found = frame;
      } catch {
        continue;
      }
    }
    return Boolean(found);
  }, ms);
  return found;
}
async function csvFrame(t, waitFor, folder) {
  await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, "门店.csv"));
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      try {
        if (!frame.url().includes(`/~${folder.id}/generated/`) || frame.isDetached()) continue;
        if (await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && document.querySelectorAll(".dv-row .dv-cell").length > 0).catch(() => false)) found = frame;
      } catch {
        continue;
      }
    }
    return Boolean(found);
  }, 15000);
  return found;
}

// A cell's (place "row:col") box on the window (the frame's offset added), its middle; null where it is not drawn.
async function cellBox(frame, at) {
  const box = await (await frame.frameElement()).boundingBox();
  const rect = await frame.evaluate((at) => {
    const nodes = [...document.querySelectorAll(`.sv-cell[data-at="${at}"]`)];
    const node = nodes.find((one) => one.classList.contains("sv-merge")) ?? nodes[0];
    if (!node) return null;
    const { left, top, width, height, right, bottom } = node.getBoundingClientRect();
    return { left, top, width, height, right, bottom };
  }, at);
  return rect ? { ...rect, x: box.x + rect.left + Math.min(rect.width / 2, 20), y: box.y + rect.top + rect.height / 2 } : null;
}
async function press(t, frame, at, { shift = false } = {}) {
  const point = await cellBox(frame, at);
  if (!point) return false;
  if (shift) await t.page.keyboard.down("Shift");
  await t.page.mouse.click(point.x, point.y);
  if (shift) await t.page.keyboard.up("Shift");
  return true;
}
const cardOf = (frame) => frame.evaluate(() => {
  const card = document.querySelector(".sv-card");
  if (!card || card.hidden) return null;
  const box = card.getBoundingClientRect();
  const result = card.querySelector(".sv-card-result");
  return { text: card.querySelector(".sv-card-value")?.textContent ?? "", result: result && !result.hidden ? result.textContent : "", formula: Boolean(card.querySelector(".sv-card-value.formula")), top: box.top, bottom: box.bottom, left: box.left, right: box.right, view: { width: innerWidth, height: innerHeight } };
}).catch(() => null);
const rangeOf = (frame) => frame.evaluate(() => {
  const chip = document.querySelector(".sv-range");
  if (!chip || chip.hidden) return null;
  const box = chip.getBoundingClientRect();
  const sel = [...document.querySelectorAll(".sv-sel")].map((node) => node.getBoundingClientRect());
  const cursor = document.querySelector(".sv-cursor")?.getBoundingClientRect() ?? null;
  const rail = document.querySelector(".sv .scroll-rail");
  const railTop = rail && rail.getClientRects().length ? rail.getBoundingClientRect().top : null;
  const foot = document.querySelector(".sv-foot")?.getBoundingClientRect().top ?? null;
  return { text: chip.textContent, left: box.left, top: box.top, right: box.right, bottom: box.bottom, selLeft: Math.min(...sel.map((one) => one.left)), selTop: Math.min(...sel.map((one) => one.top)),
    selRight: Math.max(...sel.map((one) => one.right)), selBottom: Math.max(...sel.map((one) => one.bottom)), cursor: cursor && { left: cursor.left, top: cursor.top, right: cursor.right, bottom: cursor.bottom }, railTop, foot };
}).catch(() => null);
// Whether the chip stands straight under the range's last cell, on no cell of the range; or, where there is no room, right of it.
const chipUnder = (range) => Boolean(range && Math.abs(range.right - range.selRight) <= 1 && range.top >= range.selBottom && range.top - range.selBottom <= 6);
const chipBeside = (range) => Boolean(range && range.left >= range.selRight && range.left - range.selRight <= 6 && range.top >= range.selTop - 0.5 && range.bottom <= range.selBottom + 0.5);
const chipOffKeys = (range) => Boolean(range && !(range.cursor && range.left < range.cursor.right - 0.5 && range.right > range.cursor.left + 0.5 && range.top < range.cursor.bottom - 0.5 && range.bottom > range.cursor.top + 0.5));
const inView = (range) => Boolean(range && (range.foot === null || range.bottom <= range.foot) && (range.railTop === null || range.bottom <= range.railTop));

async function shot(t, name, { schemes = ["light", "dark"], clip = null } = {}) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of schemes) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await pause(300);
    await t.page.screenshot({ path: path.join(SHOTS, `${STAGE}-${name}-${scheme}.png`), ...(clip ? { clip } : {}) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

// What the data folder keeps of the documents (every meta.json under the test's data folder, joined).
async function freezeKept(t) {
  const out = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(at);
      else if (entry.name === "meta.json") out.push(await fs.readFile(at, "utf8").catch(() => ""));
    }
  };
  await walk(path.join(t.root, "data", "documents"));
  return out.join("\n");
}

// What the frozen pane's edges are drawn with on a page of the workbook and of the CSV: each line's width, color, shadow.
const sheetLines = (frame) => frame.evaluate(() => [...document.querySelectorAll(".sv-freeze")].filter((node) => !node.hidden).map((node) => {
  const style = getComputedStyle(node);
  const box = node.getBoundingClientRect();
  const v = node.classList.contains("sv-freeze-v");
  return { kind: v ? "v" : "h", width: Math.round(Math.min(box.width, box.height) * 100) / 100, line: v ? style.borderLeftWidth : style.borderTopWidth, color: v ? style.borderLeftColor : style.borderTopColor, fill: style.backgroundColor, shadow: style.boxShadow };
}));
const hiddenMarks = (frame) => frame.evaluate(() => [...document.querySelectorAll(".sv-rownum.after-hidden, .sv-col.after-hidden")].map((node) => {
  const style = getComputedStyle(node);
  return { at: node.textContent, shadow: style.boxShadow, border: `${style.borderTopWidth} ${style.borderTopColor}`, tip: node.title ?? "" };
}));
const csvEdge = (frame) => frame.evaluate(() => {
  const node = document.querySelector(".dv-row > .dv-cell.dv-frozen-edge");
  if (!node) return null;
  const style = getComputedStyle(node);
  return { width: style.borderRightWidth, color: style.borderRightColor, shadow: style.boxShadow, grid: getComputedStyle(document.querySelector(".dv-cell:not(.dv-frozen-edge)")).borderRightColor };
}).catch(() => null);

// The lines of a cell's words the eye sees (place "row:col"; a merged area's node): each line of its text that shows at all inside
// the cell (its border left out) and its span, its glyphs' box from the cell's top and bottom, whether all of it shows; the
// cell's inner height. Measured from the glyphs (a Range over each line), whatever draws them.
const linesIn = (frame, at) => frame.evaluate((at) => {
  const nodes = [...document.querySelectorAll(`.sv-cell[data-at="${at}"]`)];
  const node = nodes.find((one) => one.classList.contains("sv-merge")) ?? nodes[0];
  const span = node?.querySelector("span");
  if (!node || !span) return null;
  const box = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const own = span.getBoundingClientRect();
  const clip = { top: Math.max(box.top + parseFloat(style.borderTopWidth), own.top), bottom: Math.min(box.bottom - parseFloat(style.borderBottomWidth), own.bottom) };
  const inner = { top: box.top + parseFloat(style.borderTopWidth), bottom: box.bottom - parseFloat(style.borderBottomWidth) };
  const lines = [];
  const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    let from = 0;
    for (const line of text.data.split("\n")) {
      if (line.trim()) {
        const range = document.createRange();
        range.setStart(text, from);
        range.setEnd(text, from + line.length);
        const rect = range.getBoundingClientRect();
        if (rect.width > 0 && Math.min(rect.bottom, clip.bottom) - Math.max(rect.top, clip.top) > 0.5) {
          lines.push({ text: line, top: Math.round((rect.top - inner.top) * 100) / 100, bottom: Math.round((inner.bottom - rect.bottom) * 100) / 100, whole: rect.top >= clip.top - 0.05 && rect.bottom <= clip.bottom + 0.05 });
        }
      }
      from += line.length + 1;
    }
  }
  return { height: Math.round((inner.bottom - inner.top) * 100) / 100, lines };
}, at);
// Exactly `want` (lines, in order) seen, each whole.
const seesOnly = (seen, want) => Boolean(seen && seen.lines.length === want.length && seen.lines.every((line, at) => line.whole && line.text === want[at]));
// The sheet's scroll and grid: how far it scrolls either way past the view (≤ 0: none), whether the sideways scrollbar stands,
// where the panes end (the band the scrollbar keeps), the view's right and bottom, how far the cells that scroll reach.
const gridFill = (frame) => frame.evaluate(() => {
  const scroll = document.querySelector(".sv-scroll");
  const rail = document.querySelector(".sv .scroll-rail");
  const box = scroll.getBoundingClientRect();
  const bottom = box.top + scroll.clientTop + scroll.clientHeight;
  const right = box.left + scroll.clientLeft + scroll.clientWidth;
  const panes = [...document.querySelectorAll(".sv-pane:not([hidden])")].map((pane) => pane.getBoundingClientRect());
  const cells = [...document.querySelectorAll(".sv-p-ss .sv-cell, .sv-p-ss .sv-merge")].map((node) => node.getBoundingClientRect());
  return { across: scroll.scrollWidth - scroll.clientWidth, down: scroll.scrollHeight - scroll.clientHeight, rail: Boolean(rail && !rail.hidden && rail.getClientRects().length), panes: Math.max(...panes.map((pane) => pane.bottom)) - bottom, bottom, right,
    cellsRight: Math.max(...cells.map((cell) => cell.right)) - right, cellsBottom: Math.max(...cells.map((cell) => cell.bottom)) - bottom, view: { width: scroll.clientWidth, height: scroll.clientHeight } };
});
const showSheet = async (t, waitFor, frame, name) => {
  await frame.evaluate((name) => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === name)?.click(), name);
  return waitFor(t, () => frame.evaluate((name) => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === name && document.querySelectorAll(".sv-cell span").length > 0, name), 5000);
};

export async function folderSheetLook(t, helpers) {
  const { waitFor } = helpers;
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  const folder = await makeFolder(t, helpers);
  const file = path.join(folder.root, "门店.xlsx");
  const before = await fs.readFile(file);
  const errors = [];
  t.page.on("pageerror", (error) => errors.push(String(error?.message ?? error)));
  let frame = await sheetFrame(t, waitFor, folder);
  t.check(Boolean(frame), "门店.xlsx opened");
  if (!frame) return;
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".topbar .session-badge[data-readonly]"))), 8000); // (the server has said why)
  await pause(400);

  // ---------- 26: 只读 beside the name, where 已保存 is ----------
  const top = await t.page.evaluate(() => {
    const crumb = document.querySelector(".topbar .crumbs");
    const badge = document.querySelector(".topbar .session-badge");
    return { right: Boolean(document.querySelector(".topbar .tb-right .tb-readonly")), badge: badge?.textContent ?? null, tone: badge ? [...badge.classList].join(" ") : null, tip: badge?.getAttribute("data-tip") ?? null, after: crumb && badge ? badge.getBoundingClientRect().left - crumb.getBoundingClientRect().right : null };
  });
  t.check(!top.right, "no 只读 in the top bar's right", JSON.stringify(top));
  t.check(top.badge === "只读" && top.tone.includes("muted") && top.after >= 0 && top.after < 20, "只读 right of the file's name, as 已保存 shows (.session-badge.muted)", JSON.stringify(top));
  t.check(Boolean(top.tip?.includes("修改密码")), "its tip says why", JSON.stringify(top));
  t.check(await frame.evaluate(() => !document.querySelector(".sv-cellbar")), "no cell bar over the grid");
  await shot(t, "xlsx-page");

  // ---------- 27: a cell's card ----------
  // C4 (place 3:2): a note the narrow column cuts.
  await press(t, frame, "3:2");
  t.check(await waitFor(t, async () => (await cardOf(frame))?.text === "本月新开了两个柜台，客流比上个月多了三成，周末下午排队较长，建议增加收银人手", 3000), "a cut cell pressed: its words whole on a card", JSON.stringify(await cardOf(frame)));
  const cell = await cellBox(frame, "3:2");
  const card = await cardOf(frame);
  t.check(Boolean(card && cell && (card.top >= cell.bottom - 0.5 || card.bottom <= cell.top + 0.5)), "the card under the cell (never over it)", JSON.stringify({ card, cell }));
  t.check(Boolean(card && card.left >= 0 && card.right <= card.view.width && card.bottom <= card.view.height), "inside the window", JSON.stringify(card));
  await shot(t, "xlsx-card-cut");
  // C6 (place 5:2): two lines.
  await press(t, frame, "5:2");
  t.check(await waitFor(t, async () => (await cardOf(frame))?.text === "第一行备注\n第二行：换行写的", 3000), "a cell of two lines: both on the card", JSON.stringify(await cardOf(frame)));
  // Its format does not wrap it (the samples' style 0): its two lines on one line in the cell, as Excel shows it.
  const c6 = await linesIn(frame, "5:2");
  t.check(seesOnly(c6, ["第一行备注 第二行：换行写的"]), "C6, two lines its format does not wrap: on one line in its cell (as Excel), never its last line alone", JSON.stringify(c6));
  // B4 (place 3:1): a short name, nothing cut.
  await press(t, frame, "3:1");
  await pause(500);
  t.check((await cardOf(frame)) === null, "a short cell: no card", JSON.stringify(await cardOf(frame)));
  // G4 (place 3:6): a formula, then its result.
  await press(t, frame, "3:6");
  t.check(await waitFor(t, async () => (await cardOf(frame))?.text === "=SUM(D4:F4)", 3000), "a formula: its formula on the card", JSON.stringify(await cardOf(frame)));
  const formula = await cardOf(frame);
  t.check(formula?.formula && formula.result === "", "its result not again under it: its cell shows it whole (“只显示内容”)", JSON.stringify(formula));
  await shot(t, "xlsx-card-formula");
  // ↓: G5's formula (the card follows the keys); Esc: gone.
  await t.page.keyboard.press("ArrowDown");
  t.check(await waitFor(t, async () => (await cardOf(frame))?.text === "=SUM(D5:F5)", 3000), "↓: the card follows to the next cell", JSON.stringify(await cardOf(frame)));
  await t.page.keyboard.press("ArrowLeft");
  await pause(400);
  t.check((await cardOf(frame)) === null, "← onto a number: no card", JSON.stringify(await cardOf(frame)));
  await t.page.keyboard.press("ArrowRight");
  t.check(await waitFor(t, async () => Boolean(await cardOf(frame)), 3000), "→ back: its card again");
  await t.page.keyboard.press("Escape");
  await pause(200);
  t.check((await cardOf(frame)) === null, "Esc: the card goes");
  // A double click on B5 (a short name): its card, held.
  const b5 = await cellBox(frame, "4:1");
  await t.page.mouse.click(b5.x, b5.y, { count: 2 });
  t.check(await waitFor(t, async () => (await cardOf(frame))?.text === "王芳", 3000), "a double click on a short cell: its card", JSON.stringify(await cardOf(frame)));
  t.check(await frame.evaluate(() => document.querySelector(".sv-card")?.classList.contains("held") && getComputedStyle(document.querySelector(".sv-card")).pointerEvents === "auto"), "held: its words selectable");
  await t.page.keyboard.press("Escape");
  await pause(200);
  t.check((await cardOf(frame)) === null, "Esc: gone");
  // A44 (place 41:0, the hidden rows 8 and 9 skipped): a formula whose words column A cuts: its result under its formula.
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 99999; });
  await pause(500);
  await press(t, frame, "41:0");
  t.check(await waitFor(t, async () => (await cardOf(frame))?.result === "共 40 家门店，数据都是编的", 3000), "a formula whose result its cell cuts: the result under it", JSON.stringify(await cardOf(frame)));
  t.check(Boolean((await cardOf(frame))?.text.startsWith("=CONCATENATE(")), "its formula first", JSON.stringify(await cardOf(frame)));
  await shot(t, "xlsx-card-formula-cut");
  // D43 (place 40:3), a row in view's bottom part: its card in the cells' view, never on the scrollbar or the foot under them.
  await press(t, frame, "40:3");
  t.check(await waitFor(t, async () => (await cardOf(frame))?.text === "=SUM(D3:D42)", 3000), "D43: its formula", JSON.stringify(await cardOf(frame)));
  const lowCard = { card: await cardOf(frame), under: await frame.evaluate(() => {
    const rail = document.querySelector(".sv .scroll-rail");
    const tops = [document.querySelector(".sv-foot")?.getBoundingClientRect().top, rail && rail.getClientRects().length ? rail.getBoundingClientRect().top : undefined].filter((top) => top !== undefined);
    return Math.min(...tops);
  }) };
  t.check(Boolean(lowCard.card && lowCard.card.bottom <= lowCard.under), "its card above the scrollbar and the foot", JSON.stringify(lowCard));
  await t.page.keyboard.press("Escape");
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 0; });
  await pause(500);
  // A range: D4:F10 (places 3:3 to 7:5, the hidden rows 8 and 9 skipped by its numbers).
  await press(t, frame, "3:3");
  await press(t, frame, "7:5", { shift: true });
  t.check(await waitFor(t, async () => (await rangeOf(frame))?.text === "D4:F10", 3000), "a range: its address", JSON.stringify(await rangeOf(frame)));
  const range = await rangeOf(frame);
  t.check(chipUnder(range), "straight under its last cell, F10: on none of the cells chosen", JSON.stringify(range));
  t.check((await cardOf(frame)) === null, "no card for a range");
  await shot(t, "xlsx-range");
  await press(t, frame, "7:5");
  await press(t, frame, "3:3", { shift: true });
  t.check(await waitFor(t, async () => (await rangeOf(frame))?.text === "D4:F10" && chipUnder(await rangeOf(frame)), 3000), "chosen from its end up: under F10 all the same", JSON.stringify(await rangeOf(frame)));
  await press(t, frame, "3:3");
  await press(t, frame, "3:4", { shift: true });
  t.check(await waitFor(t, async () => (await rangeOf(frame))?.text === "D4:E4" && chipUnder(await rangeOf(frame)), 3000), "two cells of a row: under the second", JSON.stringify(await rangeOf(frame)));
  await press(t, frame, "3:1");
  await pause(300);
  t.check((await rangeOf(frame)) === null, "one cell again: no address");
  // A range to the last row whole in the view (no room under it: the chip sat on the foot once), then past the view's bottom.
  const lastRow = await frame.evaluate(() => {
    const scroll = document.querySelector(".sv-scroll");
    const bottom = scroll.getBoundingClientRect().top + scroll.clientTop + scroll.clientHeight;
    const cells = [...document.querySelectorAll('.sv-cell[data-at$=":5"]')].filter((node) => node.getBoundingClientRect().bottom <= bottom - 1);
    cells.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
    return cells[0]?.dataset.at ?? null;
  });
  await press(t, frame, "3:3");
  if (lastRow) await press(t, frame, lastRow, { shift: true });
  t.check(await waitFor(t, async () => Boolean((await rangeOf(frame))?.text), 3000), "a range to the view's last whole row", lastRow);
  const low = await rangeOf(frame);
  t.check((chipUnder(low) || chipBeside(low)) && inView(low), "its chip under its last cell, or right of it where there is no room, above the foot and the scrollbar", JSON.stringify(low));
  await shot(t, "xlsx-range-bottom");
  await press(t, frame, "3:3");
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 26 * 30; });
  await pause(500);
  // F38 (place 35), in view now; the view scrolled back up, the range runs past its bottom.
  await press(t, frame, "35:5", { shift: true });
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 0; });
  await pause(500);
  const past = await rangeOf(frame);
  t.check(past?.text === "D4:F38" && chipBeside(past), "a range past the view's bottom: its chip right of the part in view", JSON.stringify(past));
  t.check(inView(past), "above the foot and the scrollbar", JSON.stringify(past));
  // To the last cell whole in the view's own corner: no room under nor beside (the window made as narrow as leaves none beside it).
  const size = t.page.viewport();
  const cornerCell = () => frame.evaluate(() => {
    const scroll = document.querySelector(".sv-scroll");
    const box = scroll.getBoundingClientRect();
    const right = box.left + scroll.clientLeft + scroll.clientWidth, bottom = box.top + scroll.clientTop + scroll.clientHeight;
    const cells = [...document.querySelectorAll(".sv-cell[data-at]")].map((node) => ({ at: node.dataset.at, box: node.getBoundingClientRect() })).filter((one) => one.box.right <= right && one.box.bottom <= bottom - 1);
    cells.sort((one, two) => two.box.bottom - one.box.bottom || two.box.right - one.box.right);
    return cells[0] ? { at: cells[0].at, spare: Math.floor(right - cells[0].box.right) } : null;
  });
  await t.page.setViewport({ ...size, width: size.width - ((await cornerCell())?.spare ?? 0) });
  await pause(400);
  const corner = (await cornerCell())?.at ?? null;
  await press(t, frame, "3:3");
  if (corner) await press(t, frame, corner, { shift: true });
  await pause(300);
  const cornered = await rangeOf(frame);
  t.check(Boolean(cornered && cornered.right <= cornered.selRight && cornered.bottom <= cornered.selBottom) && inView(cornered) && chipOffKeys(cornered), "to the view's own corner: its chip inside the range's corner, off the cell the keys are at", JSON.stringify({ corner, cornered }));
  await t.page.setViewport(size);
  await pause(400);
  await press(t, frame, "3:1");
  await pause(300);

  // ---------- 29: the frozen pane's edges, the numbers after hidden rows ----------
  const lines = await sheetLines(frame);
  const marks = await hiddenMarks(frame);
  const csv = await csvFrame(t, waitFor, folder);
  let edge = null;
  if (csv) {
    // 表格设置 › 固定列 › 第一列 (the CSV's own card), its edge measured.
    await t.page.evaluate(() => document.querySelector('.tb-data-tool[data-tool="settings"]')?.click());
    await waitFor(t, () => csv.evaluate(() => [...document.querySelectorAll(".menu-item")].some((node) => node.textContent.includes("固定列"))), 3000);
    await csv.evaluate(() => [...document.querySelectorAll(".menu-item")].find((node) => node.textContent.includes("固定列"))?.click());
    await waitFor(t, () => csv.evaluate(() => [...document.querySelectorAll(".menu-item")].some((node) => node.textContent.includes("第一列"))), 3000);
    await csv.evaluate(() => [...document.querySelectorAll(".menu-item")].find((node) => node.textContent.includes("第一列"))?.click());
    await t.page.keyboard.press("Escape");
    await waitFor(t, async () => Boolean(await csvEdge(csv)), 6000);
    edge = await csvEdge(csv);
    await shot(t, "csv-frozen");
  }
  t.check(Boolean(edge), "the CSV's frozen edge drawn", JSON.stringify(edge));
  t.check(lines.length === 2 && lines.every((line) => line.width === 1 && line.line === edge?.width && line.fill === "rgba(0, 0, 0, 0)" && line.shadow === "none" && line.color === edge?.color), "the workbook's frozen edges: a border of 1 px as the CSV's frozen edge (whole device pixels), no shadow, its color", JSON.stringify({ lines, edge }));
  t.check(marks.length > 0 && marks.every((mark) => mark.shadow === "none" && mark.border.startsWith("1px") && mark.tip.includes("隐藏")), "the numbers after hidden rows: a line of 1 px, its tip saying so", JSON.stringify(marks));

  // ---------- 28: 表格设置 ---------- (none before: main had no such tool)
  if (STAGE !== "before") {
  frame = await sheetFrame(t, waitFor, folder);
  t.check(Boolean(frame), "the workbook again");
  if (!frame) return;
  const tool = '.tb-data-tool[data-tool="settings"]';
  t.check(await waitFor(t, () => t.page.evaluate((tool) => Boolean(document.querySelector(tool)), tool), 3000), "the top bar: 表格设置");
  const items = () => frame.evaluate(() => [...document.querySelectorAll(".sv-core .menu-item")].map((node) => node.textContent));
  const choose = (words) => frame.evaluate((words) => [...document.querySelectorAll(".sv-core .menu-item")].find((node) => node.textContent.includes(words))?.click(), words);
  await t.page.evaluate((tool) => document.querySelector(tool).click(), tool);
  t.check(await waitFor(t, async () => (await items()).some((words) => words.includes("固定行")) && (await items()).some((words) => words.includes("固定列")), 3000), "表格设置: 固定行 and 固定列", JSON.stringify(await items()));
  t.check(await frame.evaluate(() => Boolean(document.querySelector(".sv-core .menu-label-row")?.textContent.includes("表格设置"))), "its heading the CSV's");
  t.check(await t.page.evaluate((tool) => document.querySelector(tool)?.classList.contains("menu-open"), tool), "its button gray while it is open");
  await shot(t, "xlsx-settings");
  await choose("固定行");
  t.check(await waitFor(t, async () => (await items()).some((words) => words.includes("不固定")), 3000), "固定行 ›: its rows", JSON.stringify(await items()));
  await shot(t, "xlsx-settings-rows");
  await choose("不固定");
  const frozenRows = () => frame.evaluate(() => document.querySelectorAll(".sv-p-nf .sv-rownum").length);
  t.check(await waitFor(t, async () => (await frozenRows()) === 0 && (await frame.evaluate(() => document.querySelector(".sv-freeze-h").hidden)), 3000), "不固定: no row frozen", String(await frozenRows()));
  await t.page.keyboard.press("Escape");
  await t.page.keyboard.press("Escape");
  await t.page.reload();
  frame = await sheetFrame(t, waitFor, folder, { click: false });
  t.check(Boolean(frame) && (await waitFor(t, async () => (await frozenRows()) === 0, 4000)), "kept as the page loads again");
  const kept = await freezeKept(t);
  t.check(kept.includes('"freeze"') && kept.includes('"门店"') && kept.includes('"rows": 0'), "kept in Gallery's data folder (the document's meta.json), by the sheet's name", kept);
  if (!frame) return;
  await t.page.evaluate((tool) => document.querySelector(tool).click(), tool);
  await waitFor(t, async () => (await items()).some((words) => words.includes("固定列")), 3000);
  await choose("固定列");
  await waitFor(t, async () => (await items()).some((words) => words.includes("为止")), 3000);
  await choose("到「C」为止");
  t.check(await waitFor(t, () => frame.evaluate(() => new Set([...document.querySelectorAll(".sv-p-hf .sv-col")].map((node) => node.textContent)).size === 3), 3000), "固定列 › 到「C」为止: three columns frozen");
  const frozenCols = () => frame.evaluate(() => new Set([...document.querySelectorAll(".sv-p-hf .sv-col")].map((node) => node.textContent)).size);
  const back = async (to) => {
    await frame.evaluate(() => document.querySelector(".sv-core .page-head button")?.click());
    await waitFor(t, async () => (await items()).some((words) => words.includes(to)), 3000);
    await choose(to);
    await waitFor(t, async () => (await items()).some((words) => words.includes("文件里的")), 3000);
  };
  // The file's own given back by its row (the reader's taken away: a file that freezes otherwise later is followed).
  await back("固定行");
  await choose("文件里的");
  t.check(await waitFor(t, async () => (await frozenRows()) === 2, 3000), "固定行 › 文件里的: the file's two rows given back", String(await frozenRows()));
  await back("固定列");
  await choose("文件里的");
  t.check(await waitFor(t, async () => (await frozenCols()) === 1, 3000), "固定列 › 文件里的: its one column", String(await frozenCols()));
  await t.page.keyboard.press("Escape");
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await freezeKept(t)).includes('"freeze"'), 3000), "both the file's again: nothing of it kept", await freezeKept(t));
  // A short window: 固定行's last ones gray, the note why in sight at the card's bottom (it was cut off under the rows).
  await t.page.setViewport({ width: 1280, height: 420, deviceScaleFactor: 2 });
  await pause(800);
  await t.page.evaluate((tool) => document.querySelector(tool).click(), tool);
  await waitFor(t, async () => (await items()).some((words) => words.includes("固定行")), 3000);
  await choose("固定行");
  await waitFor(t, async () => (await items()).some((words) => words.includes("不固定")), 3000);
  await pause(300);
  const tight = await frame.evaluate(() => {
    const card = document.querySelector(".sv-core .sv-settings");
    const note = card?.querySelector(".sv-tight");
    if (!card || !note) return null;
    const a = card.getBoundingClientRect();
    const b = note.getBoundingClientRect();
    return { card: { top: a.top, bottom: a.bottom }, note: { top: b.top, bottom: b.bottom, text: note.textContent }, gray: card.querySelectorAll(".menu-item.disabled").length, scrolls: card.scrollHeight > card.clientHeight + 1 };
  });
  t.check(Boolean(tight && tight.gray > 0 && tight.note.text === "窗口太矮，固定不下更多行" && tight.note.top >= tight.card.top - 0.5 && tight.note.bottom <= tight.card.bottom + 0.5), "a short window: why the last ones are gray in sight at the card's bottom", JSON.stringify(tight));
  await shot(t, "xlsx-settings-rows-short");
  await t.page.keyboard.press("Escape");
  await t.page.keyboard.press("Escape");
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await pause(600);
  }

  // ---------- a cell's lines where its row has room for fewer; a small sheet's grid (sheet-bits) ----------
  // A cell of more lines than its height holds shows the ones that fit whole, as the file aligns it (Excel's default the bottom:
  // the last; the top: the first; centered: the first, in the middle), never cut through the middle; one line where it is the
  // file's top as anywhere (the row's room is Gallery's); a merged area its lines by the file's alignment. A sheet narrower and
  // shorter than the view: no scroll either way and no scrollbar's band, its grid down to the view's right and bottom edges; a
  // sheet of 30 columns: the scrollbar as before.
  const gridFile = path.join(folder.root, "格子.xlsx");
  const gridBefore = await fs.readFile(gridFile);
  const measures = { lines: {}, fill: {} };
  frame = await sheetFrame(t, waitFor, folder, { name: "格子.xlsx" });
  t.check(Boolean(frame), "格子.xlsx opened");
  if (frame) {
    t.check(await showSheet(t, waitFor, frame, "小表"), "小表 shown");
    await pause(400);
    const cellLines = async () => ({ b2: await linesIn(frame, "1:1"), b3: await linesIn(frame, "2:1"), b4: await linesIn(frame, "3:1"), d4: await linesIn(frame, "3:3"), c2: await linesIn(frame, "1:2"), c3: await linesIn(frame, "2:2"), c4: await linesIn(frame, "3:2"), b6: await linesIn(frame, "5:1"), c6: await linesIn(frame, "5:2") });
    const linesChecked = async (said) => {
      const seen = await cellLines();
      measures.lines[said] = seen;
      t.check(seesOnly(seen.b2, ["最后一行：靠下"]), `${said}: B2, three lines in a row's height, the file's default (bottom): its last line whole, no other`, JSON.stringify(seen.b2));
      t.check(seesOnly(seen.b3, ["靠上：第一行"]), `${said}: B3, two lines aligned to the top: its first line whole, no other`, JSON.stringify(seen.b3));
      t.check(seesOnly(seen.b4, ["居中：第二行"]), `${said}: B4, three lines centered: its middle line whole (as Excel's center shows it), no other`, JSON.stringify(seen.b4));
      // (A line's glyphs sit a little higher than its middle, the font's: so beside a cell of one line in the same row, C4.)
      t.check(Boolean(seen.b4?.lines[0] && seen.c4?.lines[0] && Math.abs(seen.b4.lines[0].top - seen.c4.lines[0].top) <= 0.5), `${said}: B4's line where one line of its row is (C4)`, JSON.stringify({ b4: seen.b4, c4: seen.c4 }));
      t.check(seesOnly(seen.d4, ["合并：二", "合并：三"]), `${said}: D4:D5, three lines in two rows, the default: its last two whole`, JSON.stringify(seen.d4));
      t.check(Boolean(seen.c2?.lines[0] && seen.c3?.lines[0] && Math.abs(seen.c2.lines[0].top - seen.c3.lines[0].top) <= 0.5), `${said}: one line aligned to the top (C3) where one of the default (C2) is: the row's room is Gallery's`, JSON.stringify({ c2: seen.c2, c3: seen.c3 }));
      t.check(seesOnly(seen.b6, ["北京市 朝阳区"]) && Boolean(seen.c6?.lines[0] && Math.abs(seen.b6.lines[0].top - seen.c6.lines[0].top) <= 0.5), `${said}: B6, two lines its format does not wrap: both on one line (as Excel shows it), where its row's one line is (C6)`, JSON.stringify({ b6: seen.b6, c6: seen.c6 }));
    };
    await linesChecked("2x");
    for (const scale of [1.25, 1.5]) {
      await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: scale });
      await pause(700);
      await linesChecked(`${scale}x`);
    }
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
    await pause(700);
    // Its card still has the words whole (the cell shows a part of them).
    await press(t, frame, "1:1");
    t.check(await waitFor(t, async () => (await cardOf(frame))?.text === B2, 3000), "B2 pressed: its three lines on its card", JSON.stringify(await cardOf(frame)));
    await shot(t, "xlsx-lines-card");
    await t.page.keyboard.press("Escape");
    await press(t, frame, "5:1");
    t.check(await waitFor(t, async () => (await cardOf(frame))?.text === B6, 3000), "B6 pressed (its lines joined in the cell): both lines on its card", JSON.stringify(await cardOf(frame)));
    await shot(t, "xlsx-lines-joined-card");
    await t.page.keyboard.press("Escape");
    await press(t, frame, "4:0");
    await pause(300);
    await shot(t, "xlsx-lines-small-sheet");
    const crop = async (name) => {
      const box = await (await frame.frameElement()).boundingBox();
      const area = await frame.evaluate(() => {
        const scroll = document.querySelector(".sv-scroll").getBoundingClientRect();
        return { x: scroll.left, y: scroll.top, width: Math.min(560, scroll.width), height: 26 * 7 };
      });
      await shot(t, name, { clip: { x: box.x + area.x, y: box.y + area.y, width: area.width, height: area.height } });
    };
    await crop("xlsx-lines-crop");
    // 小表 at three sizes of the window (its last row and column cut by the view's edge somewhere else each time).
    for (const [width, height] of [[1280, 800], [1100, 777], [900, 640]]) {
      await t.page.setViewport({ width, height, deviceScaleFactor: 2 });
      await pause(800);
      const fill = await gridFill(frame);
      measures.fill[`小表 ${width}×${height}`] = fill;
      t.check(fill.across <= 0 && fill.down <= 0, `小表 at ${width}×${height}: no scroll either way (the empty columns and rows drawn only to the view's edges)`, JSON.stringify(fill));
      t.check(!fill.rail && Math.abs(fill.panes) <= 0.5, `小表 at ${width}×${height}: no sideways scrollbar, no band kept for one at the bottom`, JSON.stringify(fill));
      t.check(fill.cellsRight >= -0.5 && fill.cellsBottom >= -0.5, `小表 at ${width}×${height}: its grid down to the view's right and bottom edges`, JSON.stringify(fill));
    }
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
    await pause(800);
    // ↓ and → as far as they go: the last row and column the view shows whole (the ones its edges cut are drawn, never gone to),
    // the view as it is (nothing to scroll to).
    await press(t, frame, "4:0");
    for (let at = 0; at < 40; at++) await t.page.keyboard.press("ArrowDown");
    for (let at = 0; at < 30; at++) await t.page.keyboard.press("ArrowRight");
    await pause(400);
    const pushed = await frame.evaluate(() => {
      const scroll = document.querySelector(".sv-scroll");
      const box = scroll.getBoundingClientRect();
      const cursor = document.querySelector(".sv-cursor")?.getBoundingClientRect() ?? null;
      return { top: scroll.scrollTop, left: scroll.scrollLeft, cursor: cursor && { right: cursor.right, bottom: cursor.bottom, width: cursor.width, height: cursor.height }, right: box.left + scroll.clientLeft + scroll.clientWidth, bottom: box.top + scroll.clientTop + scroll.clientHeight };
    });
    t.check(pushed.top === 0 && pushed.left === 0, "小表: the keys as far as they go: no scroll", JSON.stringify(pushed));
    t.check(Boolean(pushed.cursor && pushed.cursor.right <= pushed.right + 0.5 && pushed.cursor.bottom <= pushed.bottom + 0.5 && pushed.right - pushed.cursor.right < 70 && pushed.bottom - pushed.cursor.bottom < 26 && pushed.cursor.width > 40), "the cell they stop at whole in the view, the last one that is (never a sliver at its edge)", JSON.stringify(pushed));
    // A press on the cell the view's right edge cuts: nothing selected there.
    const cutAt = await frame.evaluate(() => {
      const scroll = document.querySelector(".sv-scroll");
      const box = scroll.getBoundingClientRect();
      return { x: box.left + scroll.clientLeft + scroll.clientWidth - 1, y: box.top + 26 + 26 * 2 + 13 };
    });
    const frameBox = await (await frame.frameElement()).boundingBox();
    const was = await frame.evaluate(() => document.querySelector(".sv")?.dataset.sel ?? "");
    await t.page.mouse.click(frameBox.x + cutAt.x, frameBox.y + cutAt.y);
    await pause(300);
    t.check((await frame.evaluate(() => document.querySelector(".sv")?.dataset.sel ?? "")) === was, "a press on the column the view's edge cuts: the selection as it was", was);
    const pointers = await frame.evaluate(({ x, y }) => {
      const scroll = document.querySelector(".sv-scroll");
      const box = scroll.getBoundingClientRect();
      const of = (px, py) => {
        const node = document.elementFromPoint(px, py)?.closest(".sv-cell");
        return node ? getComputedStyle(node).cursor : null;
      };
      return { cut: of(x, y), bottom: of(box.left + 80, box.top + scroll.clientTop + scroll.clientHeight - 2), own: of(box.left + 80, box.top + 26 + 13) };
    }, cutAt);
    t.check(pointers.cut === "default" && pointers.bottom === "default" && pointers.own === "cell", "the pointer over the cells the view's right and bottom edges cut: no cell's (they are never gone to); over the sheet's own: a cell's", JSON.stringify(pointers));
    await shot(t, "xlsx-small-sheet-corner");
    await press(t, frame, "1:1");
    await t.page.keyboard.press("Escape");
    // 宽表: thirty columns, the scrollbar as before (its band kept).
    t.check(await showSheet(t, waitFor, frame, "宽表"), "宽表 shown");
    await pause(500);
    const wide = await gridFill(frame);
    measures.fill["宽表 1280×800"] = wide;
    t.check(wide.across > 200 && wide.rail && Math.abs(wide.panes + 12) <= 0.5, "宽表 (30 columns): it scrolls across, the sideways scrollbar stands and keeps its band", JSON.stringify(wide));
    await shot(t, "xlsx-wide-sheet-rail");
    // 合并: merged areas three rows high, by the file's alignment.
    t.check(await showSheet(t, waitFor, frame, "合并"), "合并 shown");
    await pause(500);
    // Measured beside A4, a cell of one line in a row: its glyphs' room from the row's top and bottom (the font's, a little higher
    // than the middle) the merged areas' from their own top, bottom, and the difference of the two in the middle.
    const merged = { a1: await linesIn(frame, "0:0"), c1: await linesIn(frame, "0:2"), d1: await linesIn(frame, "0:3"), e1: await linesIn(frame, "0:4"), a4: await linesIn(frame, "3:0") };
    measures.lines.merged = merged;
    const one = merged.a4?.lines[0] ?? null;
    const at = (seen, side) => Boolean(one && seen?.lines[0] && (side === "top" ? Math.abs(seen.lines[0].top - one.top) <= 0.5 : side === "bottom" ? Math.abs(seen.lines[0].bottom - one.bottom) <= 0.5 : seen.lines[0].top > 20 && Math.abs(seen.lines[0].top - seen.lines[0].bottom - (one.top - one.bottom)) <= 0.5));
    t.check(seesOnly(merged.a1, ["靠下的标题"]) && at(merged.a1, "bottom"), "A1:B3, one line, the default: at the bottom (Excel's), a row's room from it", JSON.stringify({ a1: merged.a1, one }));
    t.check(seesOnly(merged.c1, ["靠上"]) && at(merged.c1, "top"), "C1:C3 aligned to the top: at the top, a row's room from it", JSON.stringify({ c1: merged.c1, one }));
    t.check(seesOnly(merged.d1, ["居中"]) && at(merged.d1, "middle"), "D1:D3 centered: in the middle", JSON.stringify({ d1: merged.d1, one }));
    t.check(seesOnly(merged.e1, ["五行：三", "五行：四", "五行：五"]), "E1:E3, five lines in three rows at the bottom: the last three whole (as many as fit with a row's room at each edge), no other", JSON.stringify(merged.e1));
    const e1Last = merged.e1?.lines.at(-1) ?? null;
    t.check(Boolean(e1Last && merged.a1?.lines[0] && Math.abs(e1Last.bottom - merged.a1.lines[0].bottom) <= 0.5 && merged.e1.lines[0].top >= 3), "E1:E3's last line on A1:B3's line (a row's room from the bottom, never squeezed to fit one more), its first a row's room from the top at least", JSON.stringify({ e1: merged.e1, a1: merged.a1 }));
    await shot(t, "xlsx-merged-aligned");
    await showSheet(t, waitFor, frame, "小表");
    if (SHOTS) await fs.writeFile(path.join(SHOTS, `${STAGE}-measures.json`), JSON.stringify(measures, null, 2));
  }
  t.check((await fs.readFile(gridFile)).equals(gridBefore), "格子.xlsx's bytes as they were");
  frame = await sheetFrame(t, waitFor, folder);
  t.check(Boolean(frame), "门店.xlsx again");
  t.check((await fs.readFile(file)).equals(before), "the workbook's bytes as they were");

  // ---------- the pictures: English, a narrow window, the frozen edges at 1.25, 1.5 and 2 ----------
  if (SHOTS) {
    await t.page.evaluate(() => localStorage.setItem("gallery:language", "en"));
    await t.page.reload();
    await t.page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
    frame = await sheetFrame(t, waitFor, folder);
    if (frame) {
      await press(t, frame, "3:2");
      await pause(600);
      await shot(t, "xlsx-english");
    }
    await t.page.evaluate(() => localStorage.removeItem("gallery:language"));
    await t.page.setViewport({ width: 760, height: 800, deviceScaleFactor: 2 });
    await t.page.reload();
    await t.page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
    frame = await sheetFrame(t, waitFor, folder);
    if (frame) {
      await press(t, frame, "3:2");
      await pause(600);
      await shot(t, "xlsx-narrow");
    }
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
    // The frozen edges magnified: the workbench in a Chrome of each scale (it lays out in device pixels), the workbook's frame
    // cut out at its frozen corner, then the CSV's at its frozen column's edge.
    const address = t.page.url();
    const frameIn = async (page, test) => {
      for (let tries = 0; tries < 100; tries++) {
        for (const each of page.frames()) {
          if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
          if (await each.evaluate(test).catch(() => false)) return each;
        }
        await pause(150);
      }
      return null;
    };
    const cut = async (page, one, rect, name) => {
      const box = await (await one.frameElement()).boundingBox();
      for (const scheme of ["light", "dark"]) {
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
        await pause(300);
        await page.screenshot({ path: path.join(SHOTS, `${STAGE}-${name}-${scheme}.png`), clip: { x: box.x + rect.x, y: box.y + rect.y, width: rect.width, height: rect.height } });
      }
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    };
    for (const scale of [1.25, 1.5, 2]) {
      await t.withScale(scale, async (page) => {
        await page.waitForSelector(docRow(folder, "门店.xlsx"), { timeout: 20000 }).catch(() => {});
        await page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, "门店.xlsx"));
        const one = await frameIn(page, () => document.querySelector(".sv")?.dataset.done === "1" && document.querySelectorAll(".sv-cell span").length > 0);
        if (!one) return;
        await one.evaluate(() => { document.querySelector(".sv-scroll").scrollTop = 26 * 3; });
        await pause(400);
        const rect = await one.evaluate(() => {
          const v = document.querySelector(".sv-freeze-v").getBoundingClientRect();
          const h = document.querySelector(".sv-freeze-h").getBoundingClientRect();
          return { x: 0, y: 0, width: Math.round(v.left + 200), height: Math.round(h.top + 230) };
        });
        await cut(page, one, rect, `xlsx-freeze-${scale}x`);
        await page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, "门店.csv"));
        const csv = await frameIn(page, () => Boolean(document.querySelector(".dv-frozen-edge")));
        if (!csv) return;
        await pause(400);
        const edge = await csv.evaluate(() => {
          const node = document.querySelector(".dv-row .dv-frozen-edge").getBoundingClientRect();
          return { x: 0, y: 0, width: Math.round(node.right + 160), height: Math.round(node.bottom + 200) };
        });
        await cut(page, csv, edge, `csv-freeze-${scale}x`);
      }, address, { ready: ".topbar" });
    }
    // The sheet with little in it (说明), a pointer over a cell and over 表格设置; then as the desktop app's window (its tabs: one,
    // then the CSV beside it in the split view).
    frame = await sheetFrame(t, waitFor, folder);
    if (frame) {
      await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === "说明")?.click());
      await pause(800);
      await shot(t, "xlsx-sheet-small");
      await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === "门店")?.click());
      await pause(800);
      const cell = await cellBox(frame, "5:3");
      if (cell) await t.page.mouse.move(cell.x, cell.y);
      const tool = await t.page.$('.tb-data-tool[data-tool="settings"]');
      if (tool) await tool.hover();
      await pause(400);
      await shot(t, "xlsx-hover");
    }
  }
  // ---------- 26 with tabs: the desktop app's window (one tab, two, the split view) ----------
  // One tab in a window of one pane: 只读 beside the name. A strip of tabs displaces the name and moves 只读 to the right: two tabs, and
  // the split view, where each pane's bar is its strip of tabs however many (0.5.2, the report's 5.3; item 88 gave a pane of one tab the
  // plain bar).
  if (STAGE !== "before") {
    const readOnlyNow = (pane = null) => t.page.evaluate((pane) => {
      const bar = document.querySelector(pane ? `.report-pane[data-pane="${pane}"] > .topbar` : ".topbar");
      const right = bar?.querySelector(".tb-right .tb-readonly");
      const badge = bar?.querySelector(".session-badge[data-readonly]");
      const crumb = bar?.querySelector(".crumbs");
      return {
        tabs: bar?.querySelectorAll(".doc-tab").length, right: right?.textContent ?? null, badge: badge?.textContent ?? null,
        tip: (right ?? badge)?.getAttribute("data-tip") ?? null, muted: badge?.classList.contains("muted"),
        shown: Boolean(bar?.getClientRects().length), focused: Boolean(bar?.closest(".report-pane.focused")),
        after: crumb && badge?.getClientRects().length ? badge.getBoundingClientRect().left - crumb.getBoundingClientRect().right : null,
      };
    }, pane);
    const besideName = (bar) => bar.tabs === 0 && bar.shown && bar.badge === "只读" && bar.muted && bar.tip?.includes("修改密码")
      && bar.after !== null && bar.after >= 0 && bar.after < 20 && bar.right === null;
    // A split pane's bar of the workbook's one tab: 只读 at its right with its tip why, none beside a name (the tab there).
    const atRight = (bar) => bar.tabs === 1 && bar.shown && bar.right === "只读" && bar.badge === null && Boolean(bar.tip?.includes("修改密码"));
    await t.page.evaluateOnNewDocument(() => {
      if (window !== window.top) return;
      window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {}, confirmClose: async () => true };
      const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - 137, 44) });
      Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    });
    await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: 2 });
    await t.page.reload();
    await t.page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
    frame = await sheetFrame(t, waitFor, folder);
    t.check(Boolean(frame), "the desktop app's window: the workbook");
    if (frame) {
      await press(t, frame, "3:2");
      await pause(600);
      const one = await readOnlyNow();
      t.check(besideName(one), "one tab: 只读 beside the name", JSON.stringify(one));
      await shot(t, "xlsx-desktop-tab");
      const entry = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, docRow(folder, "门店.csv"));
      await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/navigation.ts")).openReport(slug, { intent: "new" }), entry).catch(() => {});
      await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length === 2), 8000);
      await t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].find((node) => node.querySelector(".doc-tab-ext")?.textContent === ".xlsx")?.click());
      t.check(await waitFor(t, async () => (await readOnlyNow()).right === "只读", 8000), "two tabs, the workbook's in front: 只读 at the top bar's right", JSON.stringify(await readOnlyNow()));
      const two = await readOnlyNow();
      t.check(two.shown && two.tabs === 2 && two.badge === null && Boolean(two.tip?.includes("修改密码")), "none beside a name (the tab bar there), its tip why", JSON.stringify(two));
      await pause(800);
      await shot(t, "xlsx-desktop-tabs");
      // The CSV's tab closed: one tab again, then the CSV beside the workbook in the split view.
      await t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].find((node) => node.querySelector(".doc-tab-ext")?.textContent === ".csv")?.querySelector(".doc-tab-close")?.click());
      await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length === 0), 8000);
      const opened = await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide({ kind: "document", slug }), entry).catch(() => false);
      await pause(2500);
      frame = opened ? await sheetFrame(t, waitFor, folder, { click: false, ms: 5000 }) : null;
      const pane = frame && await (await frame.frameElement()).evaluate((node) => node.closest(".report-pane")?.dataset.pane);
      t.check(Boolean(pane), "the workbook in its own pane beside the CSV");
      if (pane) {
        const csv = await readOnlyNow(pane === "a" ? "b" : "a");
        t.check(csv.shown && csv.focused && csv.tabs === 1 && csv.badge === null && csv.right === null, "the focused CSV has its own bar, its one tab, without 只读", JSON.stringify(csv));
        const other = await readOnlyNow(pane);
        t.check(!other.focused && atRight(other), "the workbook's bar (its one tab) still has 只读 at its right with its tip why", JSON.stringify(other));
        t.check(await press(t, frame, "3:2"), "the workbook cell pressed");
        await pause(600);
        t.check(await waitFor(t, async () => {
          const bar = await readOnlyNow(pane);
          return bar.focused && atRight(bar);
        }, 8000), "the focused workbook keeps 只读 at its bar's right", JSON.stringify(await readOnlyNow(pane)));
      }
      await shot(t, "xlsx-split");
    }
  }
  t.check(errors.length === 0, "no page error", JSON.stringify(errors));
}


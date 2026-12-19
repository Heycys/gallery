import { t } from "../../../shared/i18n/index.mjs";
import { UI_ICONS } from "../../../shared/ui-icons.mjs";
import { keepView, leaveView, takeView } from "../../../shared/kept-view.mjs";
import { receiptFor } from "../../../shared/save-receipt.mjs";
import { sizeSaid as sizeSaidOf } from "../../../shared/media.mjs";
import { areaOf, oneCell } from "../../../shared/grid/select.mjs";
import { gridStyle } from "../../../shared/grid/style.mjs";
import { createRail } from "../../../shared/scrollbar/rail.mjs";
import { RAIL } from "../../../shared/scrollbar/scrollbar.mjs";
import { connectWorkbench } from "../session.mjs";
import { closeMenu, menuOpen } from "../data-view/cards.mjs";
import { createCellCard } from "./cellcard.mjs";
import { createSheetControl } from "./control.mjs";
import { createFindBar } from "./find.mjs";
import { createSheetGrid } from "./grid.mjs";
import { SHOWN_MOST, addressOf, createSheetMemory, frozenOf, grownToMerges, layoutColumns, lettersOf, mergeAt, mergePlaces, parseAt, placeFrom, placeOfColumn, upTo } from "./map.mjs";
import { createSheetSettings } from "./settings.mjs";
import { createSheetTabs } from "./tabs.mjs";
import { FOOT, HEAD, NUM_LEAST, ROW, STYLE } from "./style.mjs";

// An Excel workbook's page (docs/folders.md "Excel workbooks"; served by src/server/folder-runtime.mjs sheetViewPage at
// /~fp-<id>/generated/<doc id>.html, its windows by src/server/folder-sheets.mjs): read only, a sheet at a time.
//   - the sheet's cells as the file shows them (their number formats, the server's display), aligned as the file says (else a
//     number right, a truth or an error centered), bold and italic as its fonts, each column as wide as the file says; its hidden
//     rows and columns not drawn (the numbers and letters skip, the line after them darker); its merged areas each one cell; its
//     frozen rows and columns standing still (none where they would take more than half the view); a window of the cells in view
//     asked for as the reader scrolls (rows by ROWS_BLOCK, columns by COLS_BLOCK: a sheet of a million rows as fast as a small
//     one), across only the columns in view and 480 px more (grid.mjs);
//   - the selection, the keys, the clipboard (control.mjs: the table's core on a host that writes nothing), the cell's card under
//     the cell the keys are at where the grid cannot show what it holds (cellcard.mjs: its words cut by the cell, a formula's text
//     and the result it kept), a range's address at its bottom-right corner, the find (find.mjs: Ctrl+F, the top bar's 查找);
//   - 表格设置 (the top bar's, settings.mjs): 固定行 and 固定列, the reader's own of each sheet (Gallery's data folder, meta.json's
//     sheet, by the sheet's name: never the file), told every tab of it;
//   - the workbook's sheets as tabs along the bottom (tabs.mjs: the hidden ones not there, 全部工作表's menu of them all), each
//     one's place kept as the reader goes between them and as the page loads again in this tab of the browser (the scroll, the
//     selection, the words found: map.mjs createSheetMemory), the first one shown the file's own (its activeTab); its facts at
//     the right: its rows and columns, how far it has read while it reads, why it shows in part;
//   - an address's cell gone to (?at=销售!B12, the session's reveal-cell: gallery open --cell): its sheet shown, it selected;
//   - the file changed (another program saved it): the new version read where the reader was, on the sheet of the same name,
//     「文件已更新」; one that does not read yet (Excel writing it half way) leaves the old one shown with a line saying so;
//   - a workbook that does not open (encrypted, an .xls or .xlsb renamed, broken, empty, too large, held by another program):
//     a page of its own saying why, its path, and 复制路径, 在文件夹中显示, 在外部编辑器中打开 (the workbench does them); the
//     workbook read since (another program let it go): the page served again, the workbook shown;
//   - its shared strings read in part (the server's budget, the reader's limits): a line saying so, the rest shown ⋯.

const config = JSON.parse(document.getElementById("gallery-data")?.textContent ?? "{}");
// What the reader chose of the sheets' frozen panes (表格设置, the server's meta.json sheet.freeze), as the server sent it: each sheet's
// rows and columns as shown (whole numbers), or null for the file's own.
function freezeKept(said) {
  const out = {};
  if (!said || typeof said !== "object") return out;
  const count = (n) => (Number.isInteger(n) && n >= 0 ? n : null);
  for (const [sheet, chosen] of Object.entries(said)) {
    if (!chosen || typeof chosen !== "object") continue;
    const rows = count(chosen.rows);
    const cols = count(chosen.cols);
    if (rows !== null || cols !== null) out[sheet] = { rows, cols };
  }
  return out;
}
const slug = config.slug;
const name = config.name ?? "";
const NO_MODALS = { open: () => [], listen() {}, closeTop: () => false };
const IDLE = { editing: false, pending: false, saving: false, offline: false, conflicts: 0, unfit: 0, changed: false };
const ROWS_BLOCK = 100;
const COLS_BLOCK = 100;
/** The windows kept at most (the oldest far from the view let go). */
const BLOCKS_MOST = 600;
const counted = (n) => Number(n).toLocaleString(document.documentElement.lang?.startsWith("zh") ? "zh-CN" : "en-US");
/** The file's size as every 更多's foot and the information page say one (KB, MB: shared/media.mjs sizeSaid); none when not known. */
const sizeSaid = (bytes) => (Number.isFinite(bytes) && bytes >= 0 ? sizeSaidOf(bytes) : "");
const svg = (body) => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const shared = (icon) => {
  const { box, body, fill } = UI_ICONS[icon];
  return `<svg viewBox="0 0 ${box} ${box}" fill="${fill ? "currentColor" : "none"}" stroke="${fill ? "none" : "currentColor"}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
};
const ICONS = {
  sheet: svg('<rect x="3.25" y="3.75" width="13.5" height="12.5" rx="2"/><path d="M3.25 8h13.5M3.25 12.1h13.5M8 3.75v12.5"/>'),
  folder: svg('<path d="M3.25 6.25c0-.83.67-1.5 1.5-1.5h3.1l1.65 1.75h5.75c.83 0 1.5.67 1.5 1.5v6.75c0 .83-.67 1.5-1.5 1.5H4.75c-.83 0-1.5-.67-1.5-1.5Z"/>'),
  copy: shared("copy"),
  external: shared("external"),
};
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const style = document.createElement("style");
style.textContent = STYLE;
document.head.append(style);

// ---------- what the page knows ----------
const state = {
  version: config.version ?? "",
  stale: config.stale === true,
  book: config.book ?? null,
  sheet: config.sheet ?? null, // the index of the sheet shown (of book.sheets)
  facts: new Map(), // sheet index -> its facts (the server's, from its last window)
  blocks: new Map(), // `${sheet}:${rowBlock}:${colBlock}` -> { rows: Map(shown row -> Map(col -> cell)), partial, at, used }
  numbers: new Map(), // `${sheet}:${rowBlock}` -> Map(shown row -> the sheet's own row)
  merges: new Map(), // sheet index -> Map(area key -> the server's merge)
  asking: new Map(), // block keys -> the request on its way
  kind: null, // the sheet's kind when it is no worksheet
  freeze: freezeKept(config.freeze), // the sheets' names -> the reader's frozen rows and columns ({ rows, cols }, each null: the file's)
};
const viewToken = typeof config.view === "string" && config.view ? config.view : crypto.getRandomValues(new Uint32Array(2)).join("-");
let storage = null;
try {
  storage = sessionStorage;
} catch {
  storage = null; // a sandboxed frame, storage blocked
}
const memory = createSheetMemory(storage, `gallery-sheet:${slug}`);
let session = null;
let readied = false;
let gen = 0; // what is drawn changed (a window came, the hits): the grid draws anew
let cardMade = false; // the cell's card made (the layout before it has none to place)
let following = 0; // the frame the card is placed again in (the grid drawn first: its frame's callback asked before)

const visibleSheets = () => (state.book?.sheets ?? []).map((sheet, index) => ({ ...sheet, index })).filter((sheet) => sheet.state === "visible");
const sheetName = () => state.book?.sheets?.[state.sheet]?.name ?? "";
const factsNow = () => (state.sheet === null ? null : state.facts.get(state.sheet) ?? null);

// ---------- a workbook that does not open ----------
const TROUBLE = {
  encrypted: () => t("这个工作簿设了打开密码，Gallery 不能打开它。可以用 Excel 或 WPS 打开。"),
  xls: () => t("这其实是旧版 Excel 文件（.xls），只是名字是 .xlsx。用 Excel 或 WPS 另存为 .xlsx 就能在这里看。"),
  xlsb: () => t("这是二进制工作簿（.xlsb），Gallery 只能显示 .xlsx。"),
  corrupt: () => t("这个工作簿已损坏，Gallery 读不出来。"),
  "not-a-workbook": () => t("这个文件不是 Excel 工作簿。"),
  empty: () => t("这个文件是空的。"),
  text: () => t("这个文件不是 Excel 工作簿（是文本）。"),
  html: () => t("这个文件不是 Excel 工作簿（是网页）。"),
  large: () => t("超过 200 MB 的工作簿 Gallery 不打开。"),
  busy: () => t("Excel 或别的程序正占着这个文件，稍后会再试。"),
  complex: () => t("工作簿太复杂，Gallery 读不完。"),
  missing: () => t("找不到这个文件，它可能被移动或删除了。"),
};
function showTrouble(problem) {
  const said = (TROUBLE[problem?.problem] ?? TROUBLE.corrupt)();
  const page = el("div", "sv-trouble");
  page.dataset.problem = problem?.problem ?? "corrupt";
  const body = el("div", "sv-trouble-body");
  const icon = el("span", "sv-trouble-icon");
  icon.innerHTML = ICONS.sheet;
  const words = el("p", "sv-trouble-said", said);
  const where = el("p", "sv-trouble-path", config.file || config.path || name);
  const actions = el("div", "sv-trouble-actions");
  for (const [action, label, glyph] of [["copy-path", t("复制路径"), ICONS.copy], ["reveal", t("在文件夹中显示"), ICONS.folder], ["external", t("在外部编辑器中打开"), ICONS.external]]) {
    const button = el("button", "ge-btn");
    button.type = "button";
    button.dataset.action = action;
    button.innerHTML = glyph;
    button.append(el("span", "", label));
    button.addEventListener("click", () => session?.fileAction(action));
    actions.append(button);
  }
  body.append(icon, words, where, actions);
  page.append(body);
  document.body.replaceChildren(page);
  return said;
}

// ---------- the page's parts ----------
const root = el("div", "sv");
const staleLine = el("div", "sv-line");
staleLine.hidden = true;
staleLine.dataset.line = "stale";
const partLine = el("div", "sv-line");
partLine.hidden = true;
partLine.dataset.line = "part";
const stringsLine = el("div", "sv-line");
stringsLine.hidden = true;
stringsLine.dataset.line = "strings";
const main = el("div", "sv-main");
const scroll = el("div", "sv-scroll");
// What the sheet scrolls in holds it alone: its sideways scrollbar out of sight under it (the style's railOverStyle).
const scrollClip = el("div", "sv-scroll-clip");
scrollClip.append(scroll);
scroll.tabIndex = 0;
scroll.setAttribute("aria-label", t("工作表"));
const stage = el("div", "sv-stage dv-stage");
const spacer = el("div", "sv-spacer dv-spacer");
const empty = el("div", "sv-empty");
empty.hidden = true;
// The sideways scrollbar (src/shared/scrollbar/rail.mjs over: a database's, along the view's bottom), its track from the
// right of the row numbers and the frozen pane, as the columns that scroll start (grid.mjs placePanes' "hs"). While it stands,
// the view's bottom RAIL px are its own (railRoom: grid.mjs's under): the panes stop over it, the last row scrolled up past
// it, none under its thumb nor its presses (the user's 2026-12-17 item 31, its check: a database's full page has it so).
const rail = createRail(scroll, { over: true, content: () => spacer, start: () => (geo ? geo.num + geo.fw : 0), onShow: () => railMoved() });
const railRoom = () => (rail.shows ? RAIL : 0);
// The rail come to stand or gone: the sheet laid out again with its band kept or given back (once the grid is made: its first
// layout reads the band as it is; one already laying out places the rail again as it ends, and where that changes it the sheet is
// laid out once more, twice at most: a window narrowed, the rail came on the old width and went on the new one, and the band it
// had kept stayed empty under no rail, sheet-bits' check of 2026-12-17).
let gridMade = false;
let railing = false;
let railAgain = false;
function railMoved() {
  if (!gridMade) return;
  if (railing) {
    railAgain = true;
    return;
  }
  railing = true;
  try {
    for (let round = 0; round < 3; round++) {
      railAgain = false;
      relayout();
      if (!railAgain) break;
    }
  } finally {
    railing = false;
    railAgain = false;
  }
}
scroll.append(rail.element, stage, spacer);
const foot = el("div", "sv-foot");
const status = el("div", "sv-status");
root.style.setProperty("--sv-foot", `${FOOT}px`);

// ---------- the geometry: the columns and rows shown, the frozen pane ----------
let geo = null;
let places = null; // the merged areas as places (map.mjs mergePlaces), worked out again as they or the columns change
let hitsShown = { list: [], now: -1, keys: new Set(), nowKey: null };
const geometry = () => geo ?? relayout({ draw: false });
// The empty columns and rows past the sheet's (the grid goes on, as Excel's) drawn as far as the view's right and bottom edges, the
// last of each cut there, and never scrolled to: how far the sheet scrolls is its own columns' and rows' (`content`, `trim`), at
// least the view (a sheet of 5 rows and 4 columns scrolls neither way, its sideways scrollbar never stands: before 2026-12-17's
// sheet-bits the empty ones overran the view by up to a column and a row, so a small sheet scrolled a little both ways and the
// sideways scrollbar came, its band of 12px kept empty under it).
function relayout({ draw = true } = {}) {
  const facts = factsNow();
  const head = facts?.head ?? null;
  const num = Math.max(NUM_LEAST, 16 + String(Math.max(facts?.extent?.rows ?? 0, 1000)).length * 8);
  const cols = layoutColumns(head, { extentCols: facts?.extent?.cols ?? 0, view: Math.max(0, scroll.clientWidth - num) });
  const none = Boolean(state.kind || facts?.failure || state.sheet === null);
  const shownRows = none ? 0 : facts?.rows ?? 0;
  const tall = Math.max(0, scroll.clientHeight - railRoom()); // (the sideways scrollbar's band left out)
  const fill = Math.ceil(Math.max(0, tall - HEAD) / ROW);
  const rows = none ? 0 : Math.max(shownRows, fill);
  const frozen = frozenOf({ frozen: head?.frozen ?? null, frozenRows: facts?.frozenRows ?? 0, chosen: state.freeze[sheetName()] ?? null, list: cols.list, widths: cols.widths, row: ROW, room: { width: Math.max(0, scroll.clientWidth - num), height: Math.max(0, tall - HEAD) }, shownRows: rows });
  const extentPlaces = upTo(cols.list, (facts?.extent?.cols ?? 0) - 1);
  // px the rows that scroll are drawn past how far they scroll (≤ 0, the scroller's foot: the empty rows' part under the view's edge).
  const scrolled = Math.max(0, tall - HEAD - frozen.height);
  const trim = Math.min(0, Math.max(Math.max(0, shownRows - frozen.rows) * ROW, scrolled) - (rows - frozen.rows) * ROW);
  // The places the keys and the pointer go to: the sheet's own and the empty ones the view shows whole (grid.mjs reach).
  const across = Math.max(0, scroll.clientWidth - num);
  let columns = cols.list.length;
  if (num + cols.content <= scroll.clientWidth) while (columns > Math.max(1, extentPlaces) && cols.lefts[columns - 1] + cols.widths[columns - 1] > across + 0.01) columns--;
  const reach = { rows: trim < 0 ? Math.min(rows, Math.max(shownRows, frozen.rows + Math.floor((scrolled + 0.01) / ROW))) : rows, columns };
  geo = { ...cols, num, fr: frozen.rows, fc: frozen.cols, fw: frozen.width, fh: frozen.height, rows, shownRows, extentRows: facts?.extent?.rows ?? 0, extentPlaces, trim, reach };
  places = null;
  hitsShown = keysOf(hitsShown.list, hitsShown.now);
  if (draw) grid.layout();
  followLater();
  rail.place(); // where the frozen pane ends now (a pane frozen or a sheet shown changes no size the rail watches)
  return geo;
}
const placesNow = () => {
  if (!places) places = mergePlaces([...(state.merges.get(state.sheet)?.values() ?? [])], geometry().list);
  return places;
};

// ---------- the windows ----------
const keyOf = (sheet, rowBlock, colBlock) => `${sheet}:${rowBlock}:${colBlock}`;
function cellOf(d, col) {
  const block = state.blocks.get(keyOf(state.sheet, Math.floor(d / ROWS_BLOCK), Math.floor(col / COLS_BLOCK)));
  return block?.rows.get(d)?.get(col) ?? null;
}
/** The sheet's own row of row place `d` (null: not read yet; past the sheet's rows, the grid's rows after them). */
function rowNumber(d) {
  const g = geometry();
  if (d >= g.shownRows) return g.extentRows + (d - g.shownRows);
  return state.numbers.get(`${state.sheet}:${Math.floor(d / ROWS_BLOCK)}`)?.get(d) ?? null;
}
// The windows of what shows asked for (`rows` [[d0, d1]…], `cols` [[p0, p1]…]) that are not here (or were asked while the sheet
// was still being read: asked again in a while).
function asked(rows, cols) {
  if (state.sheet === null || state.kind) return;
  const g = geometry();
  const sheet = state.sheet;
  let later = false;
  for (const [d0, d1] of rows) {
    for (const [p0, p1] of cols) {
      if (p1 < p0 || !g.list.length) continue;
      const c0 = g.list[Math.min(p0, g.list.length - 1)];
      const c1 = g.list[Math.min(p1, g.list.length - 1)];
      for (let rowBlock = Math.floor(d0 / ROWS_BLOCK); rowBlock <= Math.floor(d1 / ROWS_BLOCK); rowBlock++) {
        for (let colBlock = Math.floor(c0 / COLS_BLOCK); colBlock <= Math.floor(c1 / COLS_BLOCK); colBlock++) {
          const key = keyOf(sheet, rowBlock, colBlock);
          const kept = state.blocks.get(key);
          if (kept) kept.used = performance.now();
          if ((kept && !kept.partial) || state.asking.has(key)) continue;
          if (kept?.partial && performance.now() - kept.at < 500) {
            later = true;
            continue;
          }
          void fetchBlock(sheet, rowBlock, colBlock);
        }
      }
    }
  }
  if (later) setTimeout(() => grid.redraw(), 500);
}
function fetchBlock(sheet, rowBlock, colBlock, { catalog = false } = {}) {
  const key = keyOf(sheet, rowBlock, colBlock);
  if (state.asking.has(key) && !catalog) return state.asking.get(key);
  const version = state.version;
  const query = new URLSearchParams({ slug, sheet: String(sheet), from: String(rowBlock * ROWS_BLOCK), to: String(rowBlock * ROWS_BLOCK + ROWS_BLOCK - 1), c0: String(colBlock * COLS_BLOCK), c1: String(colBlock * COLS_BLOCK + COLS_BLOCK - 1), view: viewToken, ...(catalog ? { catalog: "1" } : {}) });
  const asking = (async () => {
    const answer = await fetch(`${config.base}/__gallery/folder/sheet-rows?${query}`, { cache: "no-store" }).then((response) => response.json()).catch(() => null);
    if (state.asking.get(key) === asking) state.asking.delete(key);
    if (!answer?.ok) return answer;
    if (answer.problem) {
      showTrouble(answer.problem);
      return answer;
    }
    if (answer.book) state.book = answer.book;
    if (answer.version && answer.version !== version && !catalog) return answer; // a window of the version before: the new one asked for
    took(answer, sheet);
    return answer;
  })();
  state.asking.set(key, asking);
  return asking;
}
// A window's answer kept (its rows by their shown place, in the blocks it covers; its merged areas; its facts of the sheet), what
// shows drawn again.
function took(answer, sheet) {
  const facts = answer.sheet;
  if (!facts) return;
  if (facts.kind && facts.kind !== "worksheet") {
    state.facts.set(facts.index, facts);
    if (facts.index !== state.sheet) return;
    state.kind = facts.kind;
    showSheet();
    return restorePending();
  }
  const before = state.facts.get(facts.index);
  state.facts.set(facts.index, facts);
  if (!answer.pending && answer.rows && answer.from !== undefined) {
    const now = performance.now();
    const from = answer.from;
    const to = answer.to;
    const c0 = answer.c0 ?? 0;
    const c1 = answer.c1 ?? c0;
    const fresh = new Map();
    for (let rowBlock = Math.floor(from / ROWS_BLOCK); rowBlock <= Math.floor(Math.max(from, to) / ROWS_BLOCK); rowBlock++) {
      for (let colBlock = Math.floor(c0 / COLS_BLOCK); colBlock <= Math.floor(c1 / COLS_BLOCK); colBlock++) {
        const top = rowBlock * ROWS_BLOCK;
        const left = colBlock * COLS_BLOCK;
        // Whole where the answer covers it: its rows (or the sheet's last of them) and its columns.
        const whole = top >= from && (top + ROWS_BLOCK - 1 <= to || to >= facts.rows - 1) && left >= c0 && (left + COLS_BLOCK - 1 <= c1 || c1 >= 16383);
        const block = { rows: new Map(), partial: !facts.done || !whole, at: whole ? now : 0, used: now };
        fresh.set(keyOf(sheet, rowBlock, colBlock), block);
      }
      if (!state.numbers.has(`${sheet}:${rowBlock}`)) state.numbers.set(`${sheet}:${rowBlock}`, new Map());
    }
    answer.rows.forEach((row, i) => {
      const d = from + i;
      state.numbers.get(`${sheet}:${Math.floor(d / ROWS_BLOCK)}`)?.set(d, row.r);
      for (const cell of row.cells) {
        const block = fresh.get(keyOf(sheet, Math.floor(d / ROWS_BLOCK), Math.floor(cell.c / COLS_BLOCK)));
        if (!block) continue;
        let cells = block.rows.get(d);
        if (!cells) block.rows.set(d, (cells = new Map()));
        cells.set(cell.c, cell);
      }
    });
    for (const [key, block] of fresh) {
      const kept = state.blocks.get(key);
      // A block in part never takes the place of a whole one.
      if (kept && !kept.partial && block.partial) continue;
      state.blocks.set(key, block);
    }
    if (answer.merges?.length) {
      let kept = state.merges.get(sheet);
      if (!kept) state.merges.set(sheet, (kept = new Map()));
      for (const merge of answer.merges) kept.set(merge.area.join(","), merge);
      if (sheet === state.sheet) places = null;
    }
    letGo();
    gen += 1;
  }
  if (facts.index !== state.sheet) return;
  if (!before || before.extent.cols !== facts.extent.cols || before.rows !== facts.rows || before.frozenRows !== facts.frozenRows || JSON.stringify(before.head) !== JSON.stringify(facts.head)) relayout();
  drawFacts();
  restorePending();
  grid.redraw();
  // The cell the keys are at, its row read now: its card (and a range's address, its rows' numbers read now).
  if (sheetControl?.selection()) selectionMoved();
}
// Past BLOCKS_MOST windows kept, those used longest ago let go (drawn again, they are asked again).
function letGo() {
  if (state.blocks.size <= BLOCKS_MOST) return;
  const order = [...state.blocks.entries()].sort((a, b) => a[1].used - b[1].used);
  for (const [key] of order.slice(0, state.blocks.size - BLOCKS_MOST)) state.blocks.delete(key);
}

// ---------- the cells of an area: read, as copied ----------
// The blocks an area (places) covers: its rows of the sheet's, the columns shown of it.
function blocksOf(area) {
  const g = geometry();
  const keys = [];
  const bottom = Math.min(area.bottom, g.shownRows - 1);
  if (bottom < area.top || !g.list.length) return keys;
  const c0 = g.list[Math.min(area.left, g.list.length - 1)];
  const c1 = g.list[Math.min(area.right, g.list.length - 1)];
  for (let rowBlock = Math.floor(area.top / ROWS_BLOCK); rowBlock <= Math.floor(bottom / ROWS_BLOCK); rowBlock++) {
    for (let colBlock = Math.floor(c0 / COLS_BLOCK); colBlock <= Math.floor(c1 / COLS_BLOCK); colBlock++) keys.push([rowBlock, colBlock]);
  }
  return keys;
}
let wholeCell = null; // { key, text } a cell's whole words, read for a copy of it alone
const cellKey = (area) => `${state.version}:${state.sheet}:${area.top}:${area.left}`;
function areaRead(area, { whole = false } = {}) {
  for (const [rowBlock, colBlock] of blocksOf(area)) {
    const block = state.blocks.get(keyOf(state.sheet, rowBlock, colBlock));
    if (!block || block.partial) return false;
  }
  if (whole) {
    // One cell whose words may be more than a window carries: its whole words read first.
    const words = wordsOf(area)[0][0];
    if (words.length >= SHOWN_MOST && wholeCell?.key !== cellKey(area)) return false;
  }
  return true;
}
async function readArea(area, { whole = false } = {}) {
  const sheet = state.sheet;
  const version = state.version;
  const wanted = blocksOf(area).filter(([rowBlock, colBlock]) => {
    const block = state.blocks.get(keyOf(sheet, rowBlock, colBlock));
    return !block || block.partial;
  });
  for (let at = 0; at < wanted.length; at += 6) {
    const answers = await Promise.all(wanted.slice(at, at + 6).map(([rowBlock, colBlock]) => fetchBlock(sheet, rowBlock, colBlock)));
    if (answers.some((answer) => !answer?.ok || answer.problem) || state.sheet !== sheet || state.version !== version) return false;
  }
  if (whole) {
    const place = mergeAt(placesNow(), area.top, area.left);
    const r = place ? place.area[0] : rowNumber(area.top);
    const c = place ? place.area[1] : geometry().list[area.left];
    if (r === null || c === undefined) return false;
    const answer = await askCell(sheet, r, c).catch(() => null);
    if (state.sheet !== sheet || state.version !== version) return false;
    if (answer?.ok && typeof answer.text === "string") wholeCell = { key: cellKey(area), text: answer.text };
  }
  return true;
}
// The words of an area (places) as copied: rows of words, each cell's shown text (a merged area's in its first cell, the cells it
// covers empty; a formula with no result, a string not read: empty), the rows and columns past the sheet's empty.
function wordsOf(area, { whole = false } = {}) {
  const g = geometry();
  const merged = placesNow().filter((place) => place.bottom >= area.top && place.top <= area.bottom && place.right >= area.left && place.left <= area.right);
  const covered = new Map();
  for (const place of merged) {
    for (let d = place.top; d <= place.bottom; d++) for (let p = place.left; p <= place.right; p++) covered.set(`${d}:${p}`, d === place.top && p === place.left ? place : null);
  }
  const wordsOfCell = (cell) => (!cell || cell.s === "uncalculated" || cell.s === "missing" || cell.s === "unread" ? "" : cell.t ?? "");
  const block = [];
  for (let d = area.top; d <= area.bottom; d++) {
    const line = [];
    for (let p = area.left; p <= area.right; p++) {
      const key = `${d}:${p}`;
      if (covered.has(key)) {
        const place = covered.get(key);
        line.push(place ? wordsOfCell(place.cell) : "");
      } else line.push(d < g.shownRows && p < g.list.length ? wordsOfCell(cellOf(d, g.list[p])) : "");
    }
    block.push(line);
  }
  if (whole && wholeCell?.key === cellKey(area) && block[0][0].length >= SHOWN_MOST) block[0][0] = wholeCell.text;
  return block;
}
const askCell = (sheet, r, c) => fetch(`${config.base}/__gallery/folder/sheet-cell?${new URLSearchParams({ slug, sheet: String(sheet), r: String(r), c: String(c), view: viewToken })}`, { cache: "no-store" }).then((response) => response.json());

// ---------- the grid, its controls ----------
const grid = createSheetGrid({
  scroll,
  stage,
  spacer,
  model: {
    geometry,
    cellOf,
    rowNumber,
    places: placesNow,
    hits: () => ({ has: (key) => hitsShown.keys.has(key), now: hitsShown.nowKey }),
    selection: () => sheetControl?.selection() ?? null,
    gen: () => gen,
    asked,
    empty,
    under: railRoom,
  },
});
gridMade = true;
const paintCells = grid.surface.paint;
grid.surface.paint = () => {
  paintCells();
  selectionMoved();
};
let sheetControl = null;

// ---------- the cell's card, a range's address ----------
// Where the card's cell is drawn (its place "row:column" as the grid marks it: a merged area's its first cell's), null for none.
let cardCell = null;
// Whether the grid cuts the words of the card's cell: wider or taller than the cell, of more than one line, past what a window
// carries (the cell's whole words only the cell route's).
function cutNow() {
  if (!cardCell) return false;
  const nodes = [...stage.querySelectorAll(`.sv-cell[data-at="${cardCell}"]`)];
  const node = nodes.find((one) => one.classList.contains("sv-merge")) ?? nodes[0];
  const span = node?.firstElementChild;
  if (!span) return false;
  if (node.dataset.more) return true; // lines it holds left out, or joined on one line where its file does not wrap it (grid.mjs)
  const words = span.textContent ?? "";
  if (words.length >= SHOWN_MOST || words.includes("\n")) return true;
  return span.scrollWidth > span.clientWidth + 1 || span.offsetHeight > node.clientHeight + 1;
}
const cellcard = createCellCard({
  root,
  ask: (sheet, r, c) => askCell(sheet, r, c),
  cellNow: () => grid.selectionBox("cursor"),
  rangeNow: () => grid.selectionBox("range"),
  cutNow,
  // The view the cells have: the scroller's inside less the sideways scrollbar's band (the foot is under the scroller).
  areaNow: () => {
    const box = scroll.getBoundingClientRect();
    const left = box.left + scroll.clientLeft;
    const top = box.top + scroll.clientTop;
    return { left, top, right: left + scroll.clientWidth, bottom: top + grid.viewHeight() };
  },
});
let barAt = null;
// The selection moved: the card of the cell the keys are at (a merged area's first cell), or the range's address at its corner.
function selectionMoved() {
  const sel = sheetControl?.selection() ?? null;
  // The selection said on the page's root too (its places, its address), for a look from outside (the scenarios).
  root.dataset.sel = sel ? `${sel.r0}:${sel.c0}:${sel.r1}:${sel.c1}` : "";
  if (!sel || state.sheet === null || state.kind) {
    barAt = null;
    cardCell = null;
    delete root.dataset.address;
    tellSelection("", null);
    return cellcard.show(null);
  }
  const g = geometry();
  const place = mergeAt(placesNow(), sel.r1, sel.c1);
  const r = place ? place.area[0] : rowNumber(sel.r1);
  const c = place ? place.area[1] : g.list[sel.c1];
  const area = grownToMerges(areaOf(sel), placesNow());
  const one = place ? area.top === place.top && area.bottom === place.bottom && area.left === place.left && area.right === place.right : area.top === area.bottom && area.left === area.right;
  let label = r === null || c === undefined ? "" : addressOf(r, c);
  if (!one) {
    const top = rowNumber(area.top);
    const bottom = rowNumber(area.bottom);
    const left = g.list[area.left];
    const right = g.list[area.right];
    if (top !== null && bottom !== null && left !== undefined && right !== undefined) label = `${addressOf(top, left)}:${addressOf(bottom, right)}`;
  }
  barAt = { label, sheet: state.sheet, r: r ?? null, c: c ?? null, version: state.version, one };
  cardCell = place ? `${place.top}:${place.left}` : `${sel.r1}:${sel.c1}`;
  root.dataset.address = label;
  tellSelection(label, area);
  cellcard.show(barAt.r === null || barAt.c === null ? { ...barAt, r: null } : barAt);
}
cardMade = true;
// The card and the range's address follow the cells as the sheet scrolls and is laid out again (placed after the grid draws: its
// frame's callback is asked for first).
function followLater() {
  if (following || !cardMade) return;
  following = requestAnimationFrame(() => {
    following = 0;
    cellcard.place();
  });
}
scroll.addEventListener("scroll", followLater, { passive: true });
// Esc where the focus is not on the grid (a press on the card's words): the card goes.
root.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.defaultPrevented && event.target !== scroll && cellcard.collapse()) event.preventDefault();
});

// ---------- 表格设置: 固定行, 固定列 (settings.mjs; the core's cards in .sv-core) ----------
const coreStyle = document.createElement("style");
coreStyle.textContent = gridStyle(".sv-core");
document.head.append(coreStyle);
const coreLayer = el("div", "sv-core");
// The room the frozen pane has: half the cells' part of the view (map.mjs frozenOf's rule).
const viewRoom = () => ({ width: Math.max(0, scroll.clientWidth - geometry().num), height: Math.max(0, grid.viewHeight() - HEAD) });
const fileCols = () => {
  const head = factsNow()?.head;
  return head?.frozen?.cols ? upTo(geometry().list, head.frozen.cols - 1) : 0;
};
function setFreeze(patch) {
  const name = sheetName();
  if (state.sheet === null || !name) return;
  const before = state.freeze[name] ?? { rows: null, cols: null };
  const next = { ...before, ...patch };
  if (next.rows === null && next.cols === null) delete state.freeze[name];
  else state.freeze[name] = next;
  relayout();
  grid.redraw();
  const sel = sheetControl?.selection();
  if (sel) grid.surface.reveal(sel.r1, sel.c1);
  void fetch(`${config.base}/__gallery/folder/sheet-freeze`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token ?? "" },
    body: JSON.stringify({ slug, sheet: name, rows: next.rows, cols: next.cols }),
  }).then((response) => response.json()).then((answer) => {
    if (answer?.ok) return freezeHeard(answer.freeze);
    session?.notice({ text: t("没能记下固定的行和列"), tone: "error" });
  }, () => session?.notice({ text: t("没能记下固定的行和列"), tone: "error" }));
}
// The sheets' frozen panes as the server keeps them now (its answer, another tab's choice told by the stream).
function freezeHeard(said) {
  const next = freezeKept(said);
  if (JSON.stringify(next) === JSON.stringify(state.freeze)) return;
  state.freeze = next;
  relayout();
  grid.redraw();
}
const settingsUi = createSheetSettings({
  layer: coreLayer,
  rows: () => ({ now: geometry().fr, file: Math.max(0, Math.min(factsNow()?.frozenRows ?? 0, geometry().shownRows)), chosen: state.freeze[sheetName()]?.rows ?? null }),
  cols: () => ({ now: geometry().fc, file: fileCols(), chosen: state.freeze[sheetName()]?.cols ?? null }),
  rowLabel: (n) => {
    const number = rowNumber(n - 1);
    return number === null ? null : number + 1;
  },
  colLabel: (n) => lettersOf(geometry().list[n - 1] ?? n - 1),
  shownRows: () => geometry().shownRows,
  shownCols: () => geometry().list.length,
  fitsRows: (n) => {
    const room = viewRoom();
    return !room.height || n * ROW <= room.height / 2;
  },
  fitsCols: (n) => {
    const room = viewRoom();
    const g = geometry();
    let width = 0;
    for (let at = 0; at < n && at < g.widths.length; at++) width += g.widths[at];
    return !room.width || width <= room.width / 2;
  },
  setRows: (n) => setFreeze({ rows: n }),
  setCols: (n) => setFreeze({ cols: n }),
});
// A tool of the top bar pressed (`anchor`: its button, in this frame's coordinates, above its top): its card at the frame's top
// under it, its right edge at the button's (as a CSV's, ../data-view/index.mjs useTool).
function useSettings(anchor) {
  if (settingsUi.isOpen()) {
    settingsUi.close();
    return;
  }
  const rect = anchor && ["left", "top", "right", "bottom"].every((side) => Number.isFinite(anchor[side]))
    ? { left: anchor.left, right: anchor.right, top: Math.max(anchor.top, -40), bottom: Math.max(anchor.bottom, 2), width: anchor.right - anchor.left, height: 0 }
    : { left: innerWidth - 48, right: innerWidth - 8, top: 0, bottom: 2, width: 40, height: 0 };
  window.focus();
  settingsUi.open(rect, () => session?.update());
}

// Where the reader is, for gallery status (X5): the selection's address on its sheet, with the first words in it (the shown text of up
// to eight cells in the first rows of the area: a cut of what the report may hold, never the sheet), told when it changed and the reader
// stopped for a moment (a drag or the arrow keys move it a paint at a time). No version of the file: the cells are the workbook's own.
const SELECTION_WORDS = { rows: 40, cols: 20, cells: 8 };
let toldKey = "";
let toldTimer = 0;
let toldWhere = { label: "", area: null };
function tellSelection(label, area) {
  toldWhere = { label, area };
  const key = label ? `${state.sheet}|${label}` : "";
  if (key === toldKey) return;
  toldKey = key;
  clearTimeout(toldTimer);
  toldTimer = setTimeout(told, 250);
}
function told() {
  if (!session) return;
  const { label, area } = toldWhere;
  const sheet = sheetName();
  if (!label || !area || !sheet) return session.focus({ caret: null, selection: null });
  const words = wordsOf({ top: area.top, left: area.left, bottom: Math.min(area.bottom, area.top + SELECTION_WORDS.rows - 1), right: Math.min(area.right, area.left + SELECTION_WORDS.cols - 1) });
  const text = words.flat().filter((each) => each !== "").slice(0, SELECTION_WORDS.cells).join(" | ");
  const cells = (area.bottom - area.top + 1) * (area.right - area.left + 1);
  session.focus({ caret: null, selection: { kind: "text", blocks: [], text, length: cells, cells: { sheet, range: label } } });
}

// ---------- the find ----------
function keysOf(list, now) {
  const g = geo;
  const keys = new Set();
  let nowKey = null;
  if (g) {
    list.forEach((hit, i) => {
      const p = placeOfColumn(g.list, hit[1]);
      if (p < 0) return;
      const key = `${hit[2]}:${p}`;
      keys.add(key);
      if (i === now) nowKey = key;
    });
  }
  return { list, now, keys, nowKey };
}
const finder = createFindBar({
  search: (q, after) => fetch(`${config.base}/__gallery/folder/sheet-find?${new URLSearchParams({ slug, sheet: String(state.sheet ?? 0), q, after: String(after), view: viewToken })}`, { cache: "no-store" }).then((response) => response.json()),
  show: ({ hits, now }) => {
    hitsShown = keysOf(hits, now);
    gen += 1;
    grid.redraw();
    session?.update();
  },
  go: (hit) => {
    const g = geometry();
    const p = placeOfColumn(g.list, hit[1]);
    if (p < 0 || !sheetControl) return;
    sheetControl.select(oneCell(hit[2], p));
  },
  back: () => scroll.focus({ preventScroll: true }),
});
// Ctrl+F (⌘F): the sheet's find, not the browser's (which finds in the few cells drawn).
addEventListener("keydown", (event) => {
  if (!root.isConnected || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") return;
  event.preventDefault();
  closeMenu();
  finder.open();
}, true);

// ---------- the sheet shown, its facts, its tabs ----------
const DEGRADED = {
  cells: (n) => t("这个工作表太大，只显示了前 {0} 行", n),
  budget: (n) => t("同时看的工作表太多，内存不够，这个工作表只显示了前 {0} 行", n),
  texts: (n) => t("这个工作表的文字太多，只显示了前 {0} 行", n),
  order: (n) => t("这个工作表的行没有按顺序存，只显示了前 {0} 行", n),
  time: (n) => t("读得太久，只显示了前 {0} 行", n),
  inflate: (n) => t("这个工作表解压后太大，只显示了前 {0} 行", n),
  failed: (n) => t("这个工作表没有读完，只显示了前 {0} 行", n),
  merges: () => t("合并的格子太多，有些合并没有读进来"),
};
function partSaid(facts) {
  if (!facts) return "";
  if (facts.failure) return t("这个工作表读不出来，Gallery 只显示读得出的部分。");
  const degraded = facts.degraded;
  if (!degraded || degraded.reason === "changed") return "";
  return (DEGRADED[degraded.reason] ?? DEGRADED.failed)(counted(degraded.rows ?? facts.rows));
}
function drawFacts() {
  const facts = factsNow();
  const part = state.kind ? "" : partSaid(facts);
  partLine.hidden = !part;
  partLine.textContent = part;
  partLine.classList.toggle("bad", Boolean(facts?.failure));
  staleLine.hidden = !state.stale;
  staleLine.textContent = t("文件正在被写入，先显示上一版");
  const cut = state.book?.strings ?? null;
  stringsLine.hidden = !cut;
  stringsLine.textContent = cut === "budget" ? t("同时打开的工作簿太多，内存不够，这个工作簿有些文字没有读进来，显示为 ⋯") : cut ? t("这个工作簿的文字太多，有些没有读进来，显示为 ⋯") : "";
  if (state.sheet === null) {
    empty.hidden = false;
    empty.textContent = t("这个工作簿的工作表都隐藏了");
    status.textContent = "";
  } else if (state.kind) {
    empty.hidden = false;
    empty.textContent = state.kind === "chartsheet" ? t("这是图表工作表，Gallery 只显示单元格") : state.kind === "missing" ? t("这个工作表在文件里找不到") : t("这个工作表不是普通的表格，Gallery 不显示它");
    status.textContent = "";
  } else if (facts) {
    const blank = facts.done && facts.rows === 0 && !facts.failure;
    empty.hidden = !blank && !(!facts.ordered && !facts.done);
    empty.textContent = blank ? t("这个工作表是空的") : t("正在读取…");
    const size = t("{0} 行 × {1} 列", counted(facts.rows), counted(facts.extent.cols));
    status.textContent = facts.done ? size : facts.progress !== null ? t("{0} · 正在读取 {1}%", size, Math.round(facts.progress * 100)) : t("{0} · 正在读取", size);
  } else {
    empty.hidden = true;
    status.textContent = t("正在读取…");
  }
  root.dataset.done = facts?.done ? "1" : "0";
  // Still being read: the windows in view asked again in a while, besides the stream's news (its end may have been said before
  // this page's stream was open: a small sheet read while the page loaded).
  if (facts && !facts.done && !state.kind) setTimeout(readMore, 800);
  session?.update();
}
const tabs = createSheetTabs({
  sheets: () => (state.book?.sheets ?? []).map((sheet, index) => ({ ...sheet, index })),
  shown: () => state.sheet,
  pick: (index) => switchTo(index),
});
foot.append(tabs.element, status);
// What shows of the sheet now: its columns laid out, its rows counted, drawn.
function showSheet() {
  relayout();
  drawFacts();
  tabs.draw();
  grid.redraw();
}

// Where the reader is on the sheet shown (kept as it is left, given back as it is shown again).
const placeNow = () => ({ x: scroll.scrollLeft, y: grid.scroller.at, sel: sheetControl?.selection() ?? null, q: finder.words });
function keepPlace() {
  if (state.sheet === null || !sheetControl) return;
  memory.keep(sheetName(), placeNow());
}
// A place to give back once the sheet's facts are here (its columns laid out: a scroll across set before is no scroll).
let pending = null; // { sheet, x, y, sel, then }
function restorePending() {
  if (!pending || pending.sheet !== state.sheet || !factsNow()) return;
  const { x, y, sel, then } = pending;
  pending = null;
  grid.scroller.scrollToAt(y ?? 0);
  scroll.scrollLeft = x ?? 0;
  if (sel && sheetControl) {
    const g = geometry();
    const clamp = (n, most) => Math.max(0, Math.min(most, Number(n) || 0));
    const rows = g.rows - 1;
    const columns = g.list.length - 1;
    if (rows >= 0 && columns >= 0) sheetControl.select({ r0: clamp(sel.r0, rows), c0: clamp(sel.c0, columns), r1: clamp(sel.r1, rows), c1: clamp(sel.c1, columns) }, { reveal: false });
  }
  then?.();
}
function switchTo(index, { at = null, then = null } = {}) {
  if (index === null || index === undefined) return;
  if (index === state.sheet && at === null) return void then?.();
  keepPlace();
  state.sheet = index;
  const info = state.book?.sheets?.[index];
  state.kind = info?.kind !== "worksheet" ? info?.kind ?? null : null;
  memory.show(info?.name ?? null);
  sheetControl?.select(null, { reveal: false });
  cellcard.collapse();
  settingsUi.close();
  const kept = at ?? memory.of(info?.name ?? "") ?? { x: 0, y: 0, sel: null, q: "" };
  pending = { sheet: index, x: kept.x ?? 0, y: kept.y ?? 0, sel: kept.sel ?? null, then: () => {
    if (finder.shown) finder.again(kept.q || null);
    then?.();
  } };
  scroll.scrollLeft = 0;
  grid.scroller.scrollToAt(0);
  showSheet();
  restorePending();
  // The first window asked at once (its facts with it: what the sheet is, its columns), the rest as drawn.
  void fetchBlock(index, Math.floor((kept.y ?? 0) / ROW / ROWS_BLOCK), 0).then(() => grid.redraw());
}
function switchBy(step) {
  const list = visibleSheets();
  const at = list.findIndex((sheet) => sheet.index === state.sheet);
  if (!list.length) return;
  const next = list[(Math.max(0, at) + step + list.length) % list.length];
  if (next && next.index !== state.sheet) switchTo(next.index);
}

// ---------- an address's cell gone to (?at=, the session's reveal-cell) ----------
async function revealAt(text) {
  const at = parseAt(text);
  if (!at) return { ok: false, reason: "address" };
  const sheets = state.book?.sheets ?? [];
  const index = at.sheet === null ? state.sheet : sheets.findIndex((sheet) => sheet.name === at.sheet || sheet.name.toLowerCase() === at.sheet.toLowerCase());
  if (index === null || index < 0) {
    session?.notice({ text: t("这个工作簿里没有叫「{0}」的工作表", at.sheet ?? ""), tone: "info" });
    return { ok: false, reason: "sheet" };
  }
  if (sheets[index].state !== "visible") {
    session?.notice({ text: t("工作表「{0}」在文件里隐藏了，Gallery 不显示它", sheets[index].name), tone: "info" });
    return { ok: false, reason: "hidden" };
  }
  if (index !== state.sheet) await new Promise((resolve) => switchTo(index, { then: resolve }));
  else if (!factsNow()) await fetchBlock(index, 0, 0);
  const answer = await askCell(index, at.row, at.col).catch(() => null);
  if (state.sheet !== index || !answer?.ok) return { ok: false, reason: "cell" };
  const g = geometry();
  const d = Math.max(0, Math.min(g.rows - 1, answer.shown ?? at.row));
  let p = placeOfColumn(g.list, at.col);
  if (p < 0) p = Math.min(placeFrom(g.list, at.col), g.list.length - 1);
  if (answer.hidden) session?.notice({ text: t("{0} 所在的行或列在文件里隐藏了", answer.address ?? addressOf(at.row, at.col)), tone: "info" });
  sheetControl?.select(oneCell(d, Math.max(0, p)));
  scroll.focus({ preventScroll: true });
  return { ok: true };
}

// ---------- the stream: how far a sheet has read, the file changed ----------
let refetching = 0;
// The blocks asked while the sheet was being read asked again (at most every 400 ms): the rows come as the reader reads them.
function readMore() {
  if (refetching) return;
  refetching = setTimeout(() => {
    refetching = 0;
    grid.redraw();
  }, 400);
}
async function newVersion() {
  // A page that said the workbook did not open, now that it does: shown again whole.
  if (!root.isConnected) return session ? session.reload() : location.reload();
  const keep = { name: sheetName(), ...placeNow() };
  state.blocks.clear();
  state.numbers.clear();
  state.merges.clear();
  state.asking.clear();
  state.facts.clear();
  places = null;
  cellcard.forget();
  const answer = await fetch(`${config.base}/__gallery/folder/sheet-rows?${new URLSearchParams({ slug, sheet: String(state.sheet ?? 0), from: "0", to: "0", view: viewToken, catalog: "1" })}`, { cache: "no-store" }).then((response) => response.json()).catch(() => null);
  if (answer?.problem) return showTrouble(answer.problem);
  if (!answer?.book) return location.reload();
  state.book = answer.book;
  state.version = answer.version ?? state.version;
  state.stale = answer.stale === true;
  const index = visibleSheets().find((sheet) => sheet.name === keep.name)?.index ?? visibleSheets()[0]?.index ?? null;
  if (index === null) return location.reload();
  state.sheet = null;
  switchTo(index, { at: { x: keep.x, y: keep.y, sel: keep.sel, q: keep.q }, then: () => finder.again(null, { keep: true }) });
  session?.notice({ text: t("文件已更新") });
}
function heard(said) {
  if (said.kind === "progress") {
    const facts = said.sheet;
    if (said.version && said.version !== state.version) return;
    if (!facts || facts.index === undefined) return;
    const before = state.facts.get(facts.index);
    state.facts.set(facts.index, facts);
    if (facts.index !== state.sheet) return;
    if (!before || before.extent.cols !== facts.extent.cols || before.rows !== facts.rows || before.frozenRows !== facts.frozenRows || JSON.stringify(before.head) !== JSON.stringify(facts.head)) relayout();
    drawFacts();
    restorePending();
    readMore();
  } else if (said.kind === "version") {
    // A new version; or the workbook read at last where this page says it did not open (another program held it: its version
    // is one of its own, but a page served before then may know none other): the page served again.
    if (said.version !== state.version || !root.isConnected) void newVersion();
  } else if (said.kind === "freeze") {
    freezeHeard(said.freeze);
  } else if (said.kind === "stale") {
    state.stale = said.stale !== false;
    drawFacts();
  } else if (said.kind === "problem") {
    showTrouble(said);
    session?.update();
  }
}

// ---------- the session ----------
const facts = () => {
  const now = factsNow();
  const sheets = visibleSheets().length;
  const size = sizeSaid(state.book?.size ?? config.book?.size ?? NaN);
  const lines = [[state.book?.macro ? t("Excel 工作簿（启用宏）") : t("Excel 工作簿"), t("{0} 个工作表", counted(sheets)), ...(size ? [size] : [])].join(" · ")];
  if (now && !state.kind) lines.push(t("当前工作表 {0} 行 × {1} 列", counted(now.rows), counted(now.extent.cols)));
  return lines;
};
function ready(problem = null) {
  if (readied) return;
  readied = true;
  requestAnimationFrame(() => {
    document.documentElement.setAttribute("data-doc-ready", "");
    document.documentElement.dataset.firstScreen = String(Math.round(performance.now()));
    session = connectWorkbench({
      slug,
      snapshot: () => ({
        title: name,
        icon: config.icon ?? null,
        state: IDLE,
        bar: {
          views: [],
          // 查找, 表格设置 (a CSV's tools' order: its settings last; grey while its card is open, as a menu's button is).
          tools: problem || !root.isConnected ? [] : [{ id: "search", label: t("查找"), icon: "search", on: finder.shown }, { id: "settings", label: t("表格设置"), icon: "sliders", ...(settingsUi.isOpen() ? { open: true } : {}) }],
          facts: problem ? [] : facts(),
          readOnly: t("Excel 工作簿在 Gallery 里只能看；要改，用 Excel 或 WPS 打开"),
        },
      }),
      commands: {
        // Nothing of the reader's waits: the page keeps nothing and writes nothing.
        "prepare-close": async () => receiptFor({ waited: false, left: false, stored: true }, null),
        "data-tool": async ({ tool, anchor } = {}) => {
          if (tool === "copy-sheet" && root.isConnected && sheetControl) return sheetControl.copySheet();
          if ((tool !== "search" && tool !== "settings") || !root.isConnected) return { ok: false, reason: "tool" };
          if (tool === "settings") useSettings(anchor);
          else if (finder.shown) finder.hide();
          else finder.open();
          session?.update();
          return { ok: true };
        },
        // An address's cell (gallery open --cell 销售!B12): its sheet shown, it selected.
        "reveal-cell": async ({ at } = {}) => (root.isConnected ? revealAt(at) : { ok: false, reason: "problem" }),
      },
      modals: NO_MODALS,
    });
    // A selection made before the session connected (a ?at= address's cell) told now.
    if (toldWhere.label) {
      toldKey = "";
      tellSelection(toldWhere.label, toldWhere.area);
    }
  });
}

addEventListener("doc-theme-request", (event) => {
  const theme = event.detail?.theme;
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
});

const events = new EventSource(`${config.base}/__gallery/events?${new URLSearchParams({ slug, sheetView: viewToken })}`);
events.onmessage = (event) => {
  const text = String(event.data);
  const space = text.indexOf(" ");
  const kind = space < 0 ? text : text.slice(0, space);
  const rest = space < 0 ? "" : text.slice(space + 1);
  if (kind === "sheet") {
    try {
      heard(JSON.parse(rest));
    } catch {
      // a line of another version's
    }
  } else if (kind === "report" && !root.isConnected) {
    // The version as this stream opened (every page is told it): a page that says the workbook does not open, the workbook read
    // between its serving and its stream (the "version" told before it listened), served again.
    const version = rest.split(" ")[0];
    if (version && version !== state.version) void newVersion();
  } else if (kind === "icon") {
    try {
      config.icon = JSON.parse(rest);
    } catch {
      return;
    }
    session?.update();
  }
};
const viewNow = () => ({ x: scroll.scrollLeft, y: grid.scroller.at, top: null, row: grid.scroller.topRow(), sheet: sheetName(), sel: sheetControl?.selection() ?? null });
addEventListener("pagehide", () => {
  events.close();
  if (state.sheet !== null) {
    keepPlace();
    leaveView(slug, viewNow());
  }
});
window.__galleryViewNow = viewNow;
window.__galleryEditReload = () => {
  keepView(slug, viewNow());
  if (session) session.reload();
  else location.reload();
};

// ---------- the start ----------
if (config.problem) {
  showTrouble(config.problem);
  ready(config.problem);
} else {
  main.append(scrollClip, finder.element);
  root.append(staleLine, partLine, stringsLine, main, foot, coreLayer);
  document.body.replaceChildren(root);
  sheetControl = createSheetControl({
    root,
    scroll,
    stage,
    grid,
    menuOpen,
    model: {
      geometry,
      places: placesNow,
      rowsShown: () => geometry().shownRows,
      extentPlaces: () => geometry().extentPlaces,
      areaRead,
      readArea,
      wordsOf,
      switchSheet: switchBy,
      openCard: () => cellcard.expand(),
      closeCard: () => cellcard.collapse(),
      said: (text, tone = "info") => session?.notice({ text, tone }),
    },
  });
  // The view resized (the workbench's panes, the window): the columns that fill it and the frozen pane's room worked out again.
  let sized = { width: -1, height: -1 };
  new ResizeObserver(() => {
    if (scroll.clientWidth === sized.width && scroll.clientHeight === sized.height) return;
    sized = { width: scroll.clientWidth, height: scroll.clientHeight };
    relayout();
  }).observe(scroll);
  if (config.window && config.sheet !== null) took(config.window, config.sheet);
  const handed = takeView(slug);
  const search = new URLSearchParams(location.search);
  const address = search.get("at");
  // The sheet first shown: the one the reader left in this tab (a page loaded again), else the file's own (the server's: its
  // activeTab, or ?sheet=).
  const wanted = handed?.sheet ?? memory.shown;
  const named = wanted ? visibleSheets().find((sheet) => sheet.name === wanted) : null;
  if (named && named.index !== state.sheet) {
    state.sheet = null;
    switchTo(named.index, handed ? { at: { x: handed.x ?? 0, y: handed.y ?? 0, sel: handed.sel ?? null } } : {});
  } else if (state.sheet !== null) {
    const info = state.book.sheets[state.sheet];
    state.kind = info.kind !== "worksheet" ? info.kind : null;
    memory.show(info.name);
    const kept = handed ? { x: handed.x ?? 0, y: handed.y ?? 0, sel: handed.sel ?? null } : memory.of(info.name);
    if (kept) pending = { sheet: state.sheet, x: kept.x ?? 0, y: kept.y ?? 0, sel: kept.sel ?? null, then: null };
    showSheet();
    restorePending();
  } else {
    // No sheet shows (every one hidden): said where the grid would be.
    showSheet();
  }
  // (The grid takes the focus at the reader's first press, never by itself: the workbench keeps it meanwhile, its clipboard too.)
  if (address) void revealAt(address);
  ready();
}

import { dateOrder } from "../../../shared/date-order.mjs";
import { t, told as wordsTold } from "../../../shared/i18n/index.mjs";
import { UI_ICONS } from "../../../shared/ui-icons.mjs";
import { keepView, leaveView, takeView } from "../../../shared/kept-view.mjs";
import { receiptFor } from "../../../shared/save-receipt.mjs";
import { sizeSaid as sizeSaidOf } from "../../../shared/media.mjs";
import { oneCell } from "../../../shared/grid/select.mjs";
import { gridStyle } from "../../../shared/grid/style.mjs";
import { createRail } from "../../../shared/scrollbar/rail.mjs";
import { RAIL } from "../../../shared/scrollbar/scrollbar.mjs";
import { isTypeCatch } from "../../../shared/type-catch.mjs";
import { connectWorkbench } from "../session.mjs";
import { closeMenu, menuOpen } from "../data-view/cards.mjs";
import { createConflicts } from "../data-view/conflicts.mjs";
import { createSheetActs } from "./acts.mjs";
import { createCellCard } from "./cellcard.mjs";
import { CHOICES_STYLE, createChoices } from "./choices.mjs";
import { columnGround, groundIn, keepGrounds, putGround, tint } from "./colours.mjs";
import { createSheetControl } from "./control.mjs";
import { WHOLE_BOOK, createSheetEdits, renewedMarks } from "./edit.mjs";
import { createKeptEdits } from "./kept.mjs";
import { createCellField, createSaid } from "./field.mjs";
import { FORMULA_STYLE, createFormulas } from "./formula.mjs";
import { isFormula } from "./formula-words.mjs";
import { createFindBar } from "./find.mjs";
import { createSheetGrid } from "./grid.mjs";
import { MAX_COLS, SHOWN_MOST, addressOf, createSheetMemory, frozenOf, heldBy, inSteps, layoutColumns, lettersOf, mergeAt, mergePlaces, parseAt, placeFrom, placeOfColumn, sheetsRenamed, upTo } from "./map.mjs";
import { lookOfEmpty, lookOver } from "./looks.mjs";
import { markOf } from "./mark.mjs";
import { createSheetMenu } from "./menu.mjs";
import { createNewTab } from "./newtab.mjs";
import { createSheetSettings } from "./settings.mjs";
import { createSheetTabs } from "./tabs.mjs";
import { createSheetWidths } from "./widths.mjs";
import { FOOT, HEAD, NUM_LEAST, ROW, STYLE } from "./style.mjs";

// An Excel workbook's page (docs/folders.md "Excel workbooks"; served by src/server/folder-runtime.mjs sheetViewPage at
// /~fp-<id>/generated/<doc id>.html, its windows by src/server/folder-sheets.mjs), a sheet at a time.
//   - the sheet's cells as the file shows them (their number formats, the server's display), aligned as the file says (else a
//     number right, a truth or an error centered), bold and italic as its fonts, each column as wide as the file says; its hidden
//     rows and columns not drawn (the numbers and letters skip, the line after them darker); its merged areas each one cell; its
//     frozen rows and columns standing still (none where they would take more than half the view); a window of the cells in view
//     asked for as the reader scrolls (rows by ROWS_BLOCK, columns by COLS_BLOCK: a sheet of a million rows as fast as a small
//     one), across only the columns in view and 480 px more (grid.mjs);
//   - its cells changed ("Editing a workbook"): a cell typed over or opened where it stands (field.mjs), emptied, filled, pasted, cut
//     (acts.mjs), each change drawn at once and kept till it is in the file (edit.mjs), the answer of its write put into the windows here
//     (`written`: the cells, the formulas that follow, the rows' marks, how far the sheet goes), nothing read again; what cannot be done
//     said at the cell; a workbook that is not edited (the server's word as it is asked: `locks`) read only, why in the top bar's tip; some
//     empty rows and columns past the sheet's to go on typing in (`past`); the formulas left without a result counted at the bottom;
//   - the selection, the keys, the clipboard (control.mjs: the table's core on a host that writes nothing itself), the cell's card under
//     the cell the keys are at where the grid cannot show what it holds (cellcard.mjs: its words cut by the cell, a formula's text
//     and the result it kept), a range's address at its bottom-right corner, the find (find.mjs: Ctrl+F, the top bar's 查找);
//   - 表格设置 (the top bar's, settings.mjs): 固定行 and 固定列, the reader's own of each sheet (Gallery's data folder, meta.json's
//     sheet, by the sheet's name: never the file), told every tab of it;
//   - the workbook's sheets as tabs along the bottom (tabs.mjs: the hidden ones not there, 全部工作表's menu of them all), each
//     one's place kept as the reader goes between them and as the page loads again in this tab of the browser (the scroll, the
//     selection, the words found: map.mjs createSheetMemory), the first one shown the file's own (its activeTab); its facts at
//     the right: its rows and columns, how far it has read while it reads, why it shows in part;
//   - an address's cell gone to (?at=销售!B12, the session's reveal-cell: gallery open --cell): its sheet shown, it selected;
//   - the file changed: the new version read where the reader was, on the sheet of the same name, the old one shown till it is here
//     (a cell being typed into stays open); 「文件已更新」 where another program saved it, nothing said of another page of Gallery's; one
//     that does not read yet (Excel writing it half way) leaves the old one shown with a line saying so;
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
const ROWS_BLOCK = 100;
const COLS_BLOCK = 100;
/** The blocks one under another that one window may have (src/server/folder-sheets.mjs WINDOW_ROWS). */
const BLOCKS_DOWN = 4;
/** The windows kept at most (the oldest far from the view let go). */
const BLOCKS_MOST = 600;
const ROWS_MOST = 1_048_576;
/** The empty rows and columns past a sheet's that is edited, where fewer than PAST_LEAST of them show without. */
const PAST = { rows: 20, cols: 4 };
const PAST_LEAST = { rows: 3, cols: 1 };
/** A workbook up to this size is asked at once whether it may be edited; a larger one as the first cell is chosen. */
const ASKED_AT_ONCE = 8 * 1024 * 1024;
/** How long prepare-close waits for what waits to be written: the workbench hears it within 1.5 s as the page goes, 5 s of a handover. */
const LEAVE_WITHIN = { going: 1200, hold: 4000 };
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
style.textContent = STYLE + FORMULA_STYLE + CHOICES_STYLE;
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
  marks: new Map(), // `${sheet}:${the sheet's own row}` -> its mark (the server's, sent back with an edit of the row)
  past: new Map(), // sheet index -> { rows, cols }: the empty ones past the sheet's, to type in
  again: new Set(), // the sheets read again after a write of this page's: what is here of them stays till the new windows are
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

// ---------- whether it is edited ----------
// Made as the page starts where the server edits workbooks (startEditing); none on a page that is read only.
let edits = null; // the changes, till they are in the file (edit.mjs)
let acts = null; // what the hands do (acts.mjs)
let field = null; // the cell opened (field.mjs)
let sentence = null; // the sentence at a cell
let formulas = null; // what a formula has more, as it is typed (formula.mjs)
let choices = null; // the list a cell is chosen from, its mark and hint (choices.mjs)
let cards = null; // the words refused, the conflicts (../data-view/conflicts.mjs)
// Why the workbook, or one of its sheets, is not edited, as the server said it (its refusal: a signature, a password …).
const locks = { book: null, sheets: new Map() };
const lockNow = () => locks.book ?? locks.sheets.get(sheetName()) ?? null;
const editable = () => Boolean(edits) && state.sheet !== null && !state.kind && !factsNow()?.failure && !lockNow();
/** Why nothing can be typed into the sheet shown (the top bar's tip, a key pressed), or null where it can. */
const readOnlySaid = () => (!edits ? t("这个工作簿只能看，不能改") : lockNow() ? wordsTold(lockNow()) ?? t("这个工作簿只能看，不能改") : null);
let lacking = null; // { count, first } the formulas without a result in the whole workbook, as the last write's answer said, or null: not said
let manual = false; // the workbook calculates when it is told to (F9), as the last write's answer said (its catalog says it too)
let originalKept = config.original === true; // the workbook as it was before the last day's first change is kept
let troubled = null; // the file does not open now, and the reader's changes wait: the page stays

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
// The top bar's mark (mark.mjs), or null: the changes held back (another program has the file, the server is away: they are written by
// themselves once it goes), a file that does not read now, what of the sheet or of the workbook's words was not read.
let mark = null;
function drawMark() {
  const stale = troubled ? (TROUBLE[troubled.problem] ?? TROUBLE.corrupt)() : state.stale ? t("文件正在被写入，先显示上一版") : "";
  const cut = state.book?.strings ?? null;
  const cutSaid = cut === "budget" ? t("同时打开的工作簿太多，内存不够，这个工作簿有些文字没有读进来，显示为 ⋯") : cut ? t("这个工作簿的文字太多，有些没有读进来，显示为 ⋯") : "";
  const next = markOf({ held: edits?.held ?? null, kept: keptHere, stale, part: [state.kind ? "" : partSaid(factsNow()), cutSaid].filter(Boolean).join("\n") });
  if (JSON.stringify(next) === JSON.stringify(mark)) return;
  mark = next;
  session?.update();
}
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
// The formulas without a result (or Excel's to calculate all the same) of the sheet shown, as its facts say, a workbook just opened
// too; it has none, and the last write left some on other sheets: how many there. A press goes to the first.
const lackingNow = () => {
  const facts = factsNow();
  const own = facts?.uncalculated;
  if (own) return { count: own.count, first: { sheet: state.sheet, r: own.first.row, c: own.first.col } };
  return facts?.done && lacking?.count && lacking.first?.sheet !== state.sheet ? { ...lacking, others: true } : null;
};
const lackingNote = el("button", "sv-note");
lackingNote.type = "button";
lackingNote.hidden = true;
lackingNote.addEventListener("click", () => {
  const { sheet, r, c } = lackingNow()?.first ?? {};
  if (r !== undefined) void goTo({ sheet: state.book?.sheets?.[sheet]?.name ?? "", r, c });
});
root.style.setProperty("--sv-foot", `${FOOT}px`);

// ---------- the geometry: the columns and rows shown, the frozen pane ----------
// A column's width drawn by the edge of its letter (widths.mjs).
const widths = createSheetWidths({
  root, stage,
  model: {
    sheet: () => sheetName(),
    idOf,
    head: () => factsNow()?.head ?? null,
    editable: () => editable(),
    geometry: () => geometry(),
    room: () => Math.max(0, scroll.clientWidth - geometry().num),
    selection: () => sheetControl?.selection() ?? null,
    edits: () => edits,
    version: () => state.version,
    opening: () => {
      acts.leave();
      sentence.hide();
      cellcard.collapse();
      sheetControl.focus();
    },
    relayout: () => relayout(),
    reveal: (p) => grid.revealColumn(p),
    words: cellsHere,
    widthOf: (words, bold) => grid.widthOf(words, bold),
  },
});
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
  const across = Math.max(0, scroll.clientWidth - num);
  const none = Boolean(state.kind || facts?.failure || state.sheet === null);
  const shownRows = none ? 0 : facts?.rows ?? 0;
  const tall = Math.max(0, scroll.clientHeight - railRoom()); // (the sideways scrollbar's band left out)
  const fill = Math.ceil(Math.max(0, tall - HEAD) / ROW);
  // The empty rows and columns past the sheet's gone to where it is edited (PAST; more as the keys come near their end, `state.past`): none
  // where the view shows a few whole as it is.
  const past = !none && facts?.done && editable() ? state.past.get(state.sheet) ?? { rows: 0, cols: 0 } : null;
  const extentCols = facts?.extent?.cols ?? 0;
  const drawn = widths.drawn();
  let cols = layoutColumns(head, { extentCols, view: across, drawn });
  if (past) {
    let empties = 0;
    cols.list.forEach((col, p) => {
      if (col >= extentCols && cols.lefts[p] + cols.widths[p] <= across + 0.01) empties += 1;
    });
    const wanted = Math.max(past.cols, empties < PAST_LEAST.cols ? PAST.cols : 0);
    if (wanted > empties) cols = layoutColumns(head, { extentCols: extentCols + wanted, view: across, drawn });
  }
  let goes = shownRows; // the rows it scrolls to
  if (past) {
    const empties = Math.floor(Math.max(0, tall - HEAD) / ROW) - shownRows;
    const wanted = Math.max(past.rows, empties < PAST_LEAST.rows ? PAST.rows : 0);
    if (wanted > empties) goes += Math.min(wanted, ROWS_MOST - (facts?.extent?.rows ?? 0));
  }
  const rows = none ? 0 : Math.max(goes, fill);
  const frozen = frozenOf({ frozen: head?.frozen ?? null, frozenRows: facts?.frozenRows ?? 0, chosen: state.freeze[sheetName()] ?? null, list: cols.list, widths: cols.widths, row: ROW, room: { width: across, height: Math.max(0, tall - HEAD) }, shownRows: rows });
  const extentPlaces = upTo(cols.list, extentCols - 1);
  // px the rows that scroll are drawn past how far they scroll (≤ 0, the scroller's foot: the empty rows' part under the view's edge).
  const scrolled = Math.max(0, tall - HEAD - frozen.height);
  const trim = Math.min(0, Math.max(Math.max(0, goes - frozen.rows) * ROW, scrolled) - (rows - frozen.rows) * ROW);
  // The places the keys and the pointer go to: the sheet's own and the empty ones the view shows whole (grid.mjs reach).
  let columns = cols.list.length;
  if (num + cols.content <= scroll.clientWidth) while (columns > Math.max(1, extentPlaces) && cols.lefts[columns - 1] + cols.widths[columns - 1] > across + 0.01) columns--;
  const reach = { rows: trim < 0 ? Math.min(rows, Math.max(goes, frozen.rows + Math.floor((scrolled + 0.01) / ROW))) : rows, columns };
  // (What holds something of the sheet, where blank cells on a ground go on past it: whole rows and columns are taken as far.)
  const filled = facts?.filled ?? null;
  geo = { ...cols, content: Math.max(cols.content, widths.content()), num, fr: frozen.rows, fc: frozen.cols, fw: frozen.width, fh: frozen.height, rows, shownRows, extentRows: facts?.extent?.rows ?? 0, extentPlaces, trim, reach,
    filledRows: none ? 0 : filled?.rows ?? shownRows, filledPlaces: filled ? upTo(cols.list, filled.cols - 1) : extentPlaces };
  places = null;
  hitsShown = keysOf(hitsShown.list, hitsShown.now);
  if (draw) grid.layout();
  followLater();
  rail.place(); // where the frozen pane ends now (a pane frozen or a sheet shown changes no size the rail watches)
  return geo;
}
// How far (rows and columns shown) the sheet is filled, words typed and not in the file yet with it: what is done to a whole column or
// row goes as far (acts.mjs, looks.mjs).
let filledTo = null; // { typed, geo: what it was reckoned from, rows, places }
function filledNow() {
  const g = geometry();
  const typed = edits?.shown(sheetName()) ?? null;
  if (filledTo?.geo === g && filledTo.typed === typed) return filledTo;
  filledTo = { typed, geo: g, rows: g.filledRows, places: g.filledPlaces };
  const own = typed ? placesOfRows(state.sheet) : null;
  for (const [key, { text }] of typed ?? []) {
    if (text === "") continue;
    const [r, c] = key.split(":").map(Number);
    const d = r >= g.extentRows ? g.shownRows + (r - g.extentRows) : own.get(r) ?? -1;
    filledTo.rows = Math.max(filledTo.rows, d + 1);
    filledTo.places = Math.max(filledTo.places, placeOfColumn(g.list, c) + 1);
  }
  return filledTo;
}
const placesNow = () => {
  if (!places) {
    places = mergePlaces([...(state.merges.get(state.sheet)?.values() ?? [])], geometry().list);
    const typed = edits?.shown(sheetName());
    const looks = edits?.looks(sheetName());
    for (const place of typed || looks ? places : []) {
      const key = `${place.area[0]}:${place.area[1]}`;
      place.cell = changedCell(place.cell, key, place.area[1], typed, looks);
      place.ground = groundGiven(looks, key, place.ground);
    }
  }
  return places;
};

// ---------- the windows ----------
const keyOf = (sheet, rowBlock, colBlock) => `${sheet}:${rowBlock}:${colBlock}`;
function cellOf(d, col) {
  const block = state.blocks.get(keyOf(state.sheet, Math.floor(d / ROWS_BLOCK), Math.floor(col / COLS_BLOCK)));
  const cell = block?.rows.get(d)?.get(col) ?? null;
  const typed = edits?.shown(sheetName());
  const looks = edits?.looks(sheetName());
  return typed || looks ? changedCell(cell, `${rowNumber(d)}:${col}`, col, typed, looks) : cell;
}
// The cells of the sheet's column `col` (place `p`) in the windows here, one merged with other columns' left out.
function cellsHere(col, p) {
  const out = [];
  const across = placesNow().filter((place) => place.left <= p && place.right >= p && place.left < place.right);
  for (const key of state.blocks.keys()) {
    const [sheet, rowBlock, colBlock] = key.split(":").map(Number);
    if (sheet !== state.sheet || colBlock !== Math.floor(col / COLS_BLOCK)) continue;
    for (let d = rowBlock * ROWS_BLOCK; d < (rowBlock + 1) * ROWS_BLOCK; d++) {
      const cell = cellOf(d, col);
      if (cell?.t && !across.some((place) => d >= place.top && d <= place.bottom)) out.push(cell);
    }
  }
  return out;
}
// A ground given to the cell at `key` ("r:c") and not in the file yet (`looks`: ./edit.mjs), else `ground`.
const groundGiven = (looks, key, ground) => {
  const given = looks?.get(key)?.g;
  return given === undefined ? ground : given;
};
// What the cell of column `col` of row place `d` stands on (./colours.mjs), or null.
function groundOf(d, col) {
  const looks = edits?.looks(sheetName());
  const block = d < geometry().shownRows ? state.blocks.get(keyOf(state.sheet, Math.floor(d / ROWS_BLOCK), Math.floor(col / COLS_BLOCK))) : null;
  const own = groundIn(block, d, col);
  const now = own === undefined ? columnGround(factsNow()?.head?.cols, col) : own;
  return looks ? groundGiven(looks, `${rowNumber(d)}:${col}`, now) : now;
}
const groundAt = (d, p) => mergeAt(placesNow(), d, p)?.ground ?? groundOf(d, geometry().list[p]);
// Cell `cell` at `key` ("r:c") with what is changed in it and not in the file yet: words typed (`typed`), how it looks (`looks`).
function changedCell(cell, key, col, typed, looks) {
  const words = typed?.get(key);
  return lookOver(words ? typedCell(words, col, cell ?? lookOfEmpty(words.change.look)) : cell, looks?.get(key));
}
// A cell as it shows from when it is changed till the answer says how it looks: the words typed, a number's at the right, a formula in gray
// (its result comes with the answer).
const NUMBER = /^[-+(]?\s*[$¥￥€£]?\s*[-+]?(\d[\d,]*\.?\d*|\.\d+)(e[-+]?\d+)?\s*%?\)?$/i;
function typedCell({ text: words, plain = false, shows }, col, before) {
  if (words === "") return null;
  if (!plain && isFormula(words) && words.length > 1) return { c: col, t: words, y: "text", a: "left", s: "typing", ...(before?.v ? { v: before.v } : {}), ...(before?.b ? { b: 1 } : {}), ...(before?.i ? { i: 1 } : {}) };
  const number = NUMBER.test(words.trim());
  const text = shows ?? (words.startsWith("'") ? words.slice(1) : words); // (a value copied: as it showed there)
  const a = before?.a === "center" ? "center" : number ? "right" : before?.y === "text" ? before.a : "left";
  return { c: col, t: text, y: number ? "number" : "text", a, ...(before?.v ? { v: before.v } : {}), ...(before?.w ? { w: 1 } : {}), ...(before?.b ? { b: 1 } : {}), ...(before?.i ? { i: 1 } : {}), ...(before?.k ? { k: before.k } : {}) };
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
function askWindow(sheet, rowBlock, colBlock, { catalog = false, down = 1 } = {}) {
  const query = new URLSearchParams({ slug, sheet: String(sheet), from: String(rowBlock * ROWS_BLOCK), to: String((rowBlock + down) * ROWS_BLOCK - 1), c0: String(colBlock * COLS_BLOCK), c1: String(colBlock * COLS_BLOCK + COLS_BLOCK - 1), view: viewToken, ...(catalog ? { catalog: "1" } : {}) });
  return fetch(`${config.base}/__gallery/folder/sheet-rows?${query}`, { cache: "no-store" }).then((response) => response.json()).catch(() => null);
}
// (`down`: with the blocks under it, so many in all, for an area read whole.)
function fetchBlock(sheet, rowBlock, colBlock, down = 1) {
  const key = `${keyOf(sheet, rowBlock, colBlock)}${down > 1 ? `+${down}` : ""}`;
  if (state.asking.has(key)) return state.asking.get(key);
  const asking = (async () => {
    const answer = await askWindow(sheet, rowBlock, colBlock, { down });
    if (state.asking.get(key) === asking) state.asking.delete(key);
    if (!answer?.ok) return answer;
    if (answer.problem) {
      trouble(answer.problem);
      return answer;
    }
    if (answer.version && answer.version !== state.version) {
      readMore(); // a window of another version than what shows (a change written meanwhile, another program's): asked again
      return answer;
    }
    took(answer, sheet);
    return answer;
  })();
  state.asking.set(key, asking);
  return asking;
}
// A window's answer kept (its rows by their shown place, in the blocks it covers; its merged areas; its facts of the sheet), what
// shows drawn again.
function took(answer, sheet) {
  let facts = answer.sheet;
  if (!facts) return;
  const reading = facts.done === false;
  if (facts.kind && facts.kind !== "worksheet") {
    state.facts.set(facts.index, facts);
    if (facts.index !== state.sheet) return;
    state.kind = facts.kind;
    showSheet();
    return restorePending();
  }
  const before = state.facts.get(facts.index);
  if (state.again.has(facts.index)) {
    // Read again after a write: how far it has read says nothing of the sheet, which is as it was.
    if (!reading) state.again.delete(facts.index);
    else if (before) facts = before;
  }
  state.facts.set(facts.index, facts);
  if (typeof answer.below === "string") state.marks.set(`${sheet}:${facts.extent.rows}`, answer.below); // (every row under the sheet's last)
  if (!answer.pending && answer.rows && answer.from !== undefined) {
    const now = performance.now();
    const from = answer.from;
    const to = answer.to;
    const c0 = answer.c0 ?? 0;
    const c1 = answer.c1 ?? c0;
    const fresh = new Map();
    const columned = facts.head?.cols?.some((each) => each.ground);
    for (let rowBlock = Math.floor(from / ROWS_BLOCK); rowBlock <= Math.floor(Math.max(from, to) / ROWS_BLOCK); rowBlock++) {
      for (let colBlock = Math.floor(c0 / COLS_BLOCK); colBlock <= Math.floor(c1 / COLS_BLOCK); colBlock++) {
        const top = rowBlock * ROWS_BLOCK;
        const left = colBlock * COLS_BLOCK;
        // Whole where the answer covers it: its rows (or the sheet's last of them) and its columns.
        const whole = top >= from && (top + ROWS_BLOCK - 1 <= to || to >= facts.rows - 1) && left >= c0 && (left + COLS_BLOCK - 1 <= c1 || c1 >= 16383);
        const block = { rows: new Map(), partial: reading || !whole, at: whole ? now : 0, used: now };
        fresh.set(keyOf(sheet, rowBlock, colBlock), block);
      }
      if (!state.numbers.has(`${sheet}:${rowBlock}`)) state.numbers.set(`${sheet}:${rowBlock}`, new Map());
    }
    answer.rows.forEach((row, i) => {
      const d = from + i;
      state.numbers.get(`${sheet}:${Math.floor(d / ROWS_BLOCK)}`)?.set(d, row.r);
      if (row.h !== undefined) state.marks.set(`${sheet}:${row.r}`, row.h);
      for (const cell of row.cells) {
        const block = fresh.get(keyOf(sheet, Math.floor(d / ROWS_BLOCK), Math.floor(cell.c / COLS_BLOCK)));
        if (!block) continue;
        let cells = block.rows.get(d);
        if (!cells) block.rows.set(d, (cells = new Map()));
        cells.set(cell.c, cell);
      }
      // (Said of every row where a column has a ground of its own: this one's cells may have none.)
      if (row.g || columned) for (let left = Math.floor(c0 / COLS_BLOCK) * COLS_BLOCK; left <= c1; left += COLS_BLOCK) keepGrounds(fresh.get(keyOf(sheet, Math.floor(d / ROWS_BLOCK), left / COLS_BLOCK)), d, row.g, left, left + COLS_BLOCK - 1);
    });
    for (const [key, block] of fresh) {
      const kept = state.blocks.get(key);
      // A block in part never takes the place of a whole one (nor of one asked again: it was whole).
      if (kept && (!kept.partial || kept.old) && block.partial) {
        if (kept.old) kept.at = now;
        continue;
      }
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
  // Blocks one under another go as one window, as many as one may have; not on a wide sheet, whose rows have marks in small windows alone.
  const together = (factsNow()?.extent.cols ?? Infinity) <= COLS_BLOCK ? BLOCKS_DOWN : 1;
  const runs = [];
  for (const [rowBlock, colBlock] of wanted) {
    const last = runs.at(-1);
    if (last && last.down < together && last.colBlock === colBlock && last.rowBlock + last.down === rowBlock) last.down += 1;
    else runs.push({ rowBlock, colBlock, down: 1 });
  }
  for (let at = 0; at < runs.length; at += 6) {
    const answers = await Promise.all(runs.slice(at, at + 6).map(({ rowBlock, colBlock, down }) => fetchBlock(sheet, rowBlock, colBlock, down)));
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
    groundOf,
    rowNumber,
    places: placesNow,
    frames: () => formulas?.frames() ?? [],
    hits: () => ({ has: (key) => hitsShown.keys.has(key), now: hitsShown.nowKey }),
    selection: () => sheetControl?.selection() ?? null,
    gen: () => gen,
    asked,
    empty,
    under: railRoom,
    grip: widths.grip,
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
  if (node.dataset.more || node.dataset.hashed) return true; // lines it holds left out, or joined on one line where its file does not wrap it; a number that does not fit (grid.mjs)
  const words = span.textContent ?? "";
  if (words.length >= SHOWN_MOST || words.includes("\n")) return true;
  return span.scrollWidth > span.clientWidth + 1 || span.offsetHeight > node.clientHeight + 1;
}
// The view the cells have: the scroller's inside less the sideways scrollbar's band (the foot is under the scroller).
function areaNow() {
  const box = scroll.getBoundingClientRect();
  const left = box.left + scroll.clientLeft;
  const top = box.top + scroll.clientTop;
  return { left, top, right: left + scroll.clientWidth, bottom: top + grid.viewHeight() };
}
const cellcard = createCellCard({
  root,
  ask: (sheet, r, c) => askCell(sheet, r, c),
  cellNow: () => grid.selectionBox("cursor"),
  rangeNow: () => grid.selectionBox("range"),
  cutNow,
  areaNow: () => areaNow(),
});
let barAt = null;
// The selection moved: the card of the cell the keys are at (a merged area's first cell), or the range's address at its corner.
function selectionMoved() {
  const sel = sheetControl?.selection() ?? null;
  // The selection said on the page's root too (its places, its address), for a look from outside (the scenarios).
  const chosen = sel ? `${sel.r0}:${sel.c0}:${sel.r1}:${sel.c1}` : "";
  if (chosen !== root.dataset.sel) sentence?.hide();
  root.dataset.sel = chosen;
  if (!sel || state.sheet === null || state.kind) {
    barAt = null;
    cardCell = null;
    delete root.dataset.address;
    choices?.moved(null);
    tellSelection("", null);
    return cellcard.show(null);
  }
  const g = geometry();
  const place = mergeAt(placesNow(), sel.r1, sel.c1);
  const r = place ? place.area[0] : rowNumber(sel.r1);
  const c = place ? place.area[1] : g.list[sel.c1];
  const area = heldBy(sel, placesNow(), { rows: g.rows, columns: g.list.length });
  const one = place ? area.top === place.top && area.bottom === place.bottom && area.left === place.left && area.right === place.right : area.top === area.bottom && area.left === area.right;
  let label = r === null || c === undefined ? "" : addressOf(r, c);
  if (!one) {
    const top = rowNumber(area.top);
    const bottom = rowNumber(area.bottom);
    const left = g.list[area.left];
    const right = g.list[area.right];
    if (top !== null && bottom !== null && left !== undefined && right !== undefined) label = `${addressOf(top, left)}:${addressOf(bottom, right)}`;
  }
  // (A cell open, or one whose change is not in the file yet: what the file has of it is no news.)
  const own = one && r !== null && (acts?.now || edits?.shown(sheetName())?.has(`${r}:${c}`));
  barAt = { label, sheet: state.sheet, r: own ? null : r ?? null, c: own ? null : c ?? null, version: state.version, one };
  if (one) acts?.rested(sel.r1, sel.c1);
  choices?.moved(one && r !== null && c !== undefined ? { sheet: sheetName(), r, c, d: sel.r1, p: sel.c1 } : null);
  if (!acts?.now) tint(root, groundAt(sel.r1, sel.c1), place ? place.cell : cellOf(sel.r1, g.list[sel.c1]));
  if (area.top === area.bottom && area.left === area.right) goPast(sel);
  cardCell = place ? `${place.top}:${place.left}` : `${sel.r1}:${sel.c1}`;
  root.dataset.address = label;
  tellSelection(label, area);
  cellcard.show(barAt.r === null || barAt.c === null ? { ...barAt, r: null } : barAt);
}
// The keys near the end of the rows and columns there are to go to: more of them.
function goPast({ r1, c1 }) {
  const g = geometry();
  if (!editable() || !factsNow()?.done) return;
  const past = state.past.get(state.sheet) ?? { rows: 0, cols: 0 };
  const rows = r1 >= g.reach.rows - 2 && g.extentRows + (g.rows - g.shownRows) < ROWS_MOST ? g.reach.rows - g.shownRows + PAST.rows : past.rows;
  const last = g.list[g.list.length - 1] ?? 0;
  const cols = c1 >= g.reach.columns - 1 && last < MAX_COLS - 1 ? last + 1 - (factsNow()?.extent?.cols ?? 0) + PAST.cols : past.cols;
  if (rows === past.rows && cols === past.cols) return;
  state.past.set(state.sheet, { rows, cols });
  relayout();
}
cardMade = true;
// The card and the range's address follow the cells as the sheet scrolls and is laid out again (placed after the grid draws: its
// frame's callback is asked for first).
function followLater() {
  if (following || !cardMade) return;
  following = requestAnimationFrame(() => {
    following = 0;
    cellcard.place();
    field?.place();
    formulas?.place();
    sentence?.place();
    choices?.place();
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
  // (One by a name no sheet has yet: a sheet renamed, told before the name is here. It stays frozen by the old one till then: `follow`.)
  if (Object.keys(next).some((name) => !Object.hasOwn(state.freeze, name) && !state.book?.sheets.some((sheet) => sheet.name === name))) return void Object.assign(state.freeze, next);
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
  back: () => (sheetControl ? sheetControl.focus() : scroll.focus({ preventScroll: true })),
});
// Ctrl+F (⌘F): the sheet's find, not the browser's (which finds in the few cells drawn).
addEventListener("keydown", (event) => {
  if (!root.isConnected || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") return;
  event.preventDefault();
  closeMenu();
  acts?.leave();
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
  drawMark();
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
    empty.hidden = blank ? editable() : facts.ordered || facts.done; // (an empty sheet that takes words says so itself: its cells)
    empty.textContent = blank ? t("这个工作表是空的") : t("正在读取…");
    const size = t("{0} 行 × {1} 列", counted((facts.filled ?? facts).rows), counted((facts.filled ?? facts.extent).cols));
    status.textContent = facts.done ? size : facts.progress !== null ? t("{0} · 正在读取 {1}%", size, Math.round(facts.progress * 100)) : t("{0} · 正在读取", size);
  } else {
    empty.hidden = true;
    status.textContent = t("正在读取…");
  }
  const none = lackingNow();
  lackingNote.hidden = !none;
  if (none) lackingNote.textContent = manual || state.book?.manual ? t("这个工作簿设成了手动计算，用 Excel 打开后按 F9 才会算") : none.others ? t("别的工作表里有 {0} 个公式还没有重新算，用 Excel 打开就会算", counted(none.count)) : t("{0} 个公式还没有重新算，用 Excel 打开就会算", counted(none.count));
  if (facts?.done && !state.kind) {
    askLock();
    if (!pending) chooseFirst();
  }
  root.dataset.done = facts?.done ? "1" : "0";
  // Still being read: the windows in view asked again in a while, besides the stream's news (its end may have been said before
  // this page's stream was open: a small sheet read while the page loaded).
  if (facts && !facts.done && !state.kind) setTimeout(readMore, 800);
  session?.update();
}
// A sheet more (newtab.mjs): shown once it is in the file where the reader is still on the sheet it was asked from.
let sheetAsked = null; // { name, from }
const newTab = createNewTab({
  root,
  sheets: () => (state.book?.sheets ?? []).map(({ name }) => ({ name, called: edits?.called(name) ?? name })),
  adding: () => edits?.adding() ?? [],
  may: () => Boolean(edits) && !locks.book && !state.book?.structure,
  fixed: () => (!edits || locks.book ? readOnlySaid() : state.book?.structure ? t("这个工作簿的结构受保护，不能重命名工作表") : null),
  tab: (index) => tabs.tab(index),
  make: (name, { shown }) => {
    sheetAsked = shown ? { name, from: sheetName() } : null;
    edits.add({ kind: "add-sheet", base: { sheet: name, version: state.version, marks: {} }, cells: [], ask: { kind: "add-sheet", name } });
  },
  call: (sheet, name) => edits.add({ kind: "rename-sheet", base: { sheet, id: idOf(sheet), version: state.version, marks: {} }, cells: [], ask: { kind: "rename-sheet", name } }),
  opening: () => {
    acts.leave();
    sentence.hide();
    cellcard.collapse();
  },
  closed: () => sheetControl.focus(),
  drawn: () => tabs.draw(),
});
// A sheet has another name in the file (renamed here, on another page, by Excel): what this page has by its name goes on by the new one.
const namesWere = new Map(); // a name a sheet had → the one it was given (a card's words are said by the name of their time)
const nameNow = (name) => (namesWere.has(name) && !state.book?.sheets.some((sheet) => sheet.name === name) ? nameNow(namesWere.get(name)) : name);
/** The number in the file of the sheet called `name` (undefined: one on its way), which it keeps as it is renamed. */
function idOf(name) {
  return state.book?.sheets.find((sheet) => sheet.name === name)?.id;
}
function follow({ from, to }) {
  namesWere.set(from, to).delete(to);
  if (locks.sheets.has(from)) locks.sheets.set(to, locks.sheets.get(from)).delete(from);
  if (Object.hasOwn(state.freeze, from)) {
    const { [from]: own, ...others } = state.freeze;
    state.freeze = { ...others, [to]: own };
  }
  if (lockAsked.delete(from)) lockAsked.add(to);
  if (firstChosen.delete(from)) firstChosen.add(to);
  if (sheetAsked?.from === from) sheetAsked.from = to;
  memory.renamed(from, to);
  newTab.renamed(from, to);
  widths.renamed(from, to);
  acts?.renamed(from, to);
  edits?.renamed(from, to);
}
const tabs = createSheetTabs({
  sheets: () => (state.book?.sheets ?? []).map((sheet, index) => ({ ...sheet, name: edits?.called(sheet.name) ?? sheet.name, index })),
  shown: () => state.sheet,
  pick: (index) => switchTo(index),
  fresh: newTab,
});
foot.append(tabs.element, lackingNote, status);
// What shows of the sheet now: its columns laid out, its rows counted, drawn.
function showSheet() {
  relayout();
  drawFacts();
  tabs.draw();
  grid.redraw();
}

// A sheet with nothing in it that takes words (a workbook just made) has its first cell chosen as it is first shown: the next words are
// typed there. The keys are not taken from where they are; they come as the page is given the focus (below, "the keys given").
const firstChosen = new Set(); // the sheets it was done for, by name
function chooseFirst() {
  const facts = factsNow();
  if (!facts?.done || facts.rows > 0 || !editable() || !sheetControl || firstChosen.has(sheetName())) return;
  firstChosen.add(sheetName());
  if (!sheetControl.selection()) sheetControl.select(oneCell(0, 0), { reveal: false });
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
    if (rows >= 0 && columns >= 0) sheetControl.select({ r0: clamp(sel.r0, rows), c0: clamp(sel.c0, columns), r1: clamp(sel.r1, rows), c1: clamp(sel.c1, columns), ...(sel.whole ? { whole: sel.whole } : {}) }, { reveal: false });
  }
  chooseFirst();
  then?.();
}
function switchTo(index, { at = null, then = null } = {}) {
  if (index === null || index === undefined) return;
  if (index === state.sheet && at === null) return void then?.();
  acts?.leave();
  sentence?.hide();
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
  sheetControl?.focus();
  return { ok: true };
}
/** The sheet named `sheet` shown, its cells from `r`, `c` to `r1`, `c1` (the sheet's own; none: as it was left) selected: whether it could be. */
async function goTo({ sheet, r, c, r1 = r, c1 = c }) {
  const index = visibleSheets().find((each) => each.name === nameNow(sheet))?.index;
  if (index === undefined) return false;
  if (index !== state.sheet) await new Promise((resolve) => switchTo(index, { then: resolve }));
  if (r === undefined) return true; // (a sheet's own change: no cell of it)
  const rowPlace = async (row) => {
    const facts = factsNow();
    if (facts && row >= facts.extent.rows) return facts.rows + (row - facts.extent.rows);
    return placesOfRows(index).get(row) ?? (await askCell(index, row, 0).catch(() => null))?.shown ?? null;
  };
  const [top, bottom] = [await rowPlace(r), await rowPlace(r1)];
  if (state.sheet !== index || top === null || bottom === null || !sheetControl) return false;
  const g = geometry();
  // (Past the rows and columns there are to go to: as many more.)
  const facts = factsNow();
  if (editable() && facts && (bottom >= g.reach.rows || c1 > (g.list[g.reach.columns - 1] ?? 0))) {
    const past = state.past.get(index) ?? { rows: 0, cols: 0 };
    state.past.set(index, { rows: Math.max(past.rows, bottom - facts.rows + PAST.rows), cols: Math.max(past.cols, c1 - facts.extent.cols + 1 + PAST.cols) });
    relayout();
  }
  const { list, rows } = geometry();
  const [left, right] = [Math.min(placeFrom(list, c), list.length - 1), Math.max(0, upTo(list, c1) - 1)];
  sheetControl.select({ r0: Math.min(top, rows - 1), c0: left, r1: Math.min(bottom, rows - 1), c1: Math.max(left, right) });
  sheetControl.focus();
  return true;
}
// The rows of sheet `sheet` that are here: the sheet's own row → its place.
function placesOfRows(sheet) {
  const out = new Map();
  for (const [key, numbers] of state.numbers) if (key.startsWith(`${sheet}:`)) for (const [d, r] of numbers) out.set(r, d);
  return out;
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
// The file is another than what shows: read again where the reader is, what shows left standing till the new windows are here (a cell
// being typed into with it), then put in its place at once. Heard of again meanwhile: once more. `quiet`: another page of Gallery's wrote
// it, or this one did over what it had not read; else 「文件已更新」.
let heardOf = state.version; // the file's version as last told
let refreshing = null;
let onceMore = false;
let loud = false;
let readings = 0;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waits = () => Boolean(edits?.pending || acts?.now || acts?.busy || cards?.count);
// A workbook that does not open now: the page that says so, but where changes of the reader's wait here: a line, and the page stays.
function trouble(problem) {
  if (!waits()) return void showTrouble(problem);
  troubled = problem;
  drawFacts();
}
function refresh({ quiet = false } = {}) {
  loud ||= !quiet;
  onceMore = true;
  refreshing ??= (async () => {
    let last = null;
    while (onceMore) {
      onceMore = false;
      const version = await readNew();
      if (version === null) return;
      if (version !== heardOf && version !== last) onceMore = true;
      last = version;
    }
    if (loud && !going) session?.notice({ text: t("文件已更新") });
    heardOf = state.version;
  })().finally(() => {
    refreshing = null;
    loud = false;
  });
  return refreshing;
}
// The windows in view (and the frozen ones) of sheet `index` as the file has it now, read whole where that takes no longer than a while:
// { index, answers }, null where it does not open.
async function windowsNow() {
  const name = sheetName();
  let index = state.sheet ?? 0;
  const until = Date.now() + 20_000;
  for (;;) {
    if (!root.isConnected) return null;
    const seen = grid.wanted();
    const wanted = new Map([["0:0", [0, 0]]]);
    if (seen && state.sheet !== null && !state.kind) {
      wanted.clear();
      const { list } = geometry();
      for (const [d0, d1] of seen.rows.length ? seen.rows : [[0, 0]]) {
        for (const [p0, p1] of seen.cols) {
          for (let rowBlock = Math.floor(d0 / ROWS_BLOCK); rowBlock <= Math.floor(d1 / ROWS_BLOCK); rowBlock++) {
            for (let colBlock = Math.floor((list[p0] ?? 0) / COLS_BLOCK); colBlock <= Math.floor((list[p1] ?? 0) / COLS_BLOCK); colBlock++) wanted.set(`${rowBlock}:${colBlock}`, [rowBlock, colBlock]);
          }
        }
      }
      if (!wanted.size) wanted.set("0:0", [0, 0]);
    }
    const answers = await Promise.all([...wanted.values()].map(([rowBlock, colBlock], i) => askWindow(index, rowBlock, colBlock, { catalog: i === 0 })));
    const [first] = answers;
    if (first?.problem) {
      trouble(first.problem);
      return null;
    }
    if (!first?.ok || !first.book) {
      // (No answer: the server away, or that sheet's place is no sheet's now, the first one asked for then.)
      if (first && !first.ok) index = 0;
      await pause(first ? 200 : 1500);
      continue;
    }
    const called = renamedIn(first.book).find(({ from }) => from === name)?.to ?? name;
    const there = first.book.sheets.findIndex((sheet) => sheet.state === "visible" && sheet.name === called);
    if (there >= 0 && there !== index) {
      index = there;
      continue;
    }
    if (there < 0) return { index: null, answers: [first] };
    const same = answers.every((answer) => answer?.ok && answer.version === first.version);
    if (same && (first.sheet?.done !== false || Date.now() > until)) return { index, answers };
    await pause(same ? 250 : 50);
  }
}
// The sheets that have another name in `book`, the file's now, than here.
function renamedIn(book) {
  return sheetsRenamed(state.book?.sheets ?? [], book.sheets, book.line !== undefined && book.line === state.book?.line);
}
async function readNew() {
  const read = await windowsNow();
  if (!read) return null;
  const { index, answers } = read;
  const [first] = answers;
  readings += 1;
  troubled = null;
  for (const each of [state.blocks, state.numbers, state.merges, state.marks, state.asking, state.facts, state.again, lockAsked]) each.clear();
  const names = inSteps(renamedIn(first.book));
  state.book = first.book;
  names.forEach(follow);
  state.version = first.version ?? state.version;
  state.stale = first.stale === true;
  places = null;
  lacking = null;
  manual = false;
  cellcard.forget();
  acts?.forget();
  if (index === null) {
    const other = visibleSheets()[0]?.index ?? null;
    state.sheet = null;
    if (other === null) showSheet();
    else switchTo(other, { at: { x: 0, y: 0, sel: null, q: finder.words } });
    return state.version;
  }
  state.sheet = index;
  const kind = state.book.sheets[index].kind;
  state.kind = kind !== "worksheet" ? kind : null;
  const sel = sheetControl?.selection() ?? null;
  gen += 1;
  for (const answer of answers) took(answer, index);
  showSheet();
  if (sel) {
    const g = geometry();
    const inside = (n, most) => Math.max(0, Math.min(most, n));
    if (g.rows && g.list.length) sheetControl.select({ ...sel, r0: inside(sel.r0, g.rows - 1), r1: inside(sel.r1, g.rows - 1), c0: inside(sel.c0, g.list.length - 1), c1: inside(sel.c1, g.list.length - 1) }, { reveal: false });
  }
  if (acts?.now) {
    // The cell open stays at its own address.
    const { r, c } = acts.now;
    const facts = factsNow();
    const d = facts && r >= facts.extent.rows ? facts.rows + (r - facts.extent.rows) : placesOfRows(index).get(r);
    if (d !== undefined) acts.moved(d, Math.max(0, placeOfColumn(geometry().list, c)));
    followLater();
  }
  if (finder.shown) finder.again(null, { keep: true });
  return state.version;
}

// ---------- a change of the reader's written ----------
// Its answer put into what is here: the cells as the file has them now, the formulas that follow, the rows' marks, how far the sheet goes.
// `own`: it was written over what shows; else (another program's change under it, not read here yet) the file is read again.
function written(answer, { own, way, changes }) {
  heardOf = answer.version;
  if (answer.original !== false) originalKept = true; // (the first change of a day keeps what was there: of a workbook just made, nothing)
  lacking = answer.uncalculated ?? null;
  manual = answer.manual === true;
  if (answer.renamed) return sheetRenamed(answer, { own, way });
  if (changes.some(({ kind }) => kind === "rename-sheet")) return refresh({ quiet: true }); // (written, and its answer not made)
  if (answer.sheets) return sheetsWritten(answer, { own, way });
  const sheet = state.book?.sheets?.[answer.sheet]?.name ?? "";
  const had = state.facts.get(answer.sheet)?.head ?? null;
  const go = !way ? null : !answer.cells?.length ? async () => void ((await goTo({ sheet })) && widths.show(had)) : () => goTo({ sheet, ...answer.cells.reduce((box, { r, c }) => ({ r: Math.min(box.r, r), c: Math.min(box.c, c), r1: Math.max(box.r1, r), c1: Math.max(box.c1, c) }), { r: Infinity, c: Infinity, r1: 0, c1: 0 }) });
  if (answer.version === state.version || (own && put(answer))) {
    if (answer.sheet !== state.sheet && answer.changed?.some((each) => each.sheet === state.sheet)) void fetchBlock(state.sheet, 0, 0); // (its formulas followed: what it says of itself is asked again)
    drawFacts();
    void go?.();
    return undefined;
  }
  const read = refresh({ quiet: true });
  if (go) void read.then(go);
  return read;
}
// A sheet called another name, or that undone: what is here stays, and is asked for again (the formulas that name it are others).
function sheetRenamed(answer, { own, way }) {
  const go = () => (way ? void goTo({ sheet: answer.renamed.to }) : undefined);
  if (!own) return refresh({ quiet: true }).then(go);
  state.version = answer.version;
  state.book = { ...state.book, sheets: answer.sheets };
  follow(answer.renamed);
  for (const index of state.facts.keys()) state.again.add(index);
  putCells(answer);
  drawFacts();
  tabs.draw();
  return go();
}
// A sheet put in, or taken out again (an undo): the tabs are the file's; what is here of the other sheets stays.
function sheetsWritten(answer, { own, way }) {
  const name = answer.sheets[answer.sheet]?.name ?? null; // null: it is gone
  const from = sheetAsked?.name === name ? sheetAsked.from : null;
  if (from !== null) sheetAsked = null;
  const go = () => {
    const index = visibleSheets().find((sheet) => sheet.name === name)?.index;
    if (index === undefined || acts.now || newTab.naming || !(way || from === sheetName())) return;
    switchTo(index, { at: { x: 0, y: 0, sel: { r0: 0, c0: 0, r1: 0, c1: 0 } }, then: () => sheetControl.focus() });
  };
  if (!own) return refresh({ quiet: true }).then(go);
  state.version = answer.version;
  state.book = { ...state.book, sheets: answer.sheets };
  putCells(answer); // (the formulas that count the sheets, or may name this one)
  const gone = (index) => index >= answer.sheets.length;
  for (const each of [state.blocks, state.numbers, state.marks, state.asking]) for (const key of [...each.keys()]) if (gone(Number.parseInt(key, 10))) each.delete(key);
  for (const each of [state.facts, state.merges, state.past, state.again]) for (const index of [...each.keys()]) if (gone(index)) each.delete(index);
  if (gone(state.sheet)) {
    state.sheet = null; // (what it showed is no place to come back to)
    const last = visibleSheets().at(-1)?.index ?? null;
    if (last === null) showSheet();
    else switchTo(last);
  } else drawFacts();
  tabs.draw();
  go();
  return undefined;
}
// false: it cannot be put in, the file is to be read again.
function put(answer) {
  const before = state.facts.get(answer.sheet) ?? null;
  const { facts = null } = answer;
  const grown = facts && before ? facts.rows - before.rows : 0;
  if (facts && before && grown !== facts.extent.rows - before.extent.rows) return false; // hidden rows among the new ones
  state.version = answer.version;
  if (facts) {
    // The rows written past the sheet's: their numbers, and the windows they are in, empty but for what is put in below.
    if (before && grown > 0) {
      for (let d = before.rows; d < facts.rows; d++) {
        const block = `${answer.sheet}:${Math.floor(d / ROWS_BLOCK)}`;
        if (!state.numbers.has(block)) state.numbers.set(block, new Map());
        state.numbers.get(block).set(d, before.extent.rows + (d - before.rows));
      }
      const cols = new Set([...state.blocks.keys()].filter((key) => key.startsWith(`${answer.sheet}:`)).map((key) => Number(key.split(":")[2])));
      for (let rowBlock = Math.ceil(before.rows / ROWS_BLOCK); rowBlock <= Math.floor((facts.rows - 1) / ROWS_BLOCK); rowBlock++) {
        for (const colBlock of cols.size ? cols : [0]) state.blocks.set(keyOf(answer.sheet, rowBlock, colBlock), { rows: new Map(), partial: false, at: performance.now(), used: performance.now() });
      }
    }
    state.facts.set(answer.sheet, facts);
  }
  // The rows' marks: those written, and the empty ones under them.
  const renewed = renewedMarks(answer.marks ?? {});
  const ofSheet = `${answer.sheet}:`;
  for (const [key, mark] of state.marks) if (key.startsWith(ofSheet)) state.marks.set(key, renewed(Number(key.slice(ofSheet.length)), mark));
  for (const [r, mark] of Object.entries(answer.marks ?? {})) state.marks.set(`${ofSheet}${r}`, mark);
  putCells(answer);
  places = null;
  if (facts && answer.sheet === state.sheet && before && laidOtherwise(before, facts)) relayout();
  return true;
}
// Whether a sheet whose facts were `before` lies otherwise now (relayout): its rows, its columns and their widths, what it is filled in to.
const laidOtherwise = (before, facts) => ["rows", "frozenRows"].some((name) => before[name] !== facts[name]) || ["extent", "head", "filled"].some((name) => JSON.stringify(before[name]) !== JSON.stringify(facts[name]));
// The cells an answer gives, asked for and following, in the windows that are here.
function putCells(answer) {
  const bySheet = new Map();
  for (const { sheet = answer.sheet, ...at } of [...(answer.cells ?? []), ...(answer.changed ?? [])]) {
    if (!bySheet.has(sheet)) bySheet.set(sheet, []);
    bySheet.get(sheet).push(at);
  }
  for (const [sheet, list] of bySheet) {
    const rows = placesOfRows(sheet);
    const anchors = new Map([...(state.merges.get(sheet)?.values() ?? [])].map((merge) => [`${merge.area[0]}:${merge.area[1]}`, merge]));
    const { cols } = state.facts.get(sheet)?.head ?? {};
    for (const { r, c, cell, g } of list) {
      const d = rows.get(r);
      const block = d === undefined ? null : state.blocks.get(keyOf(sheet, Math.floor(d / ROWS_BLOCK), Math.floor(c / COLS_BLOCK)));
      if (block) {
        if (!block.rows.has(d)) block.rows.set(d, new Map());
        if (cell) block.rows.get(d).set(c, cell);
        else block.rows.get(d).delete(c);
        putGround(block, d, c, g, cols);
      }
      const merge = anchors.get(`${r}:${c}`);
      if (merge) Object.assign(merge, { cell, g });
    }
  }
  if (answer.more) {
    // More changed than it says, or the sheet is read again: every window asked for once more, what is here shown meanwhile.
    for (const [, block] of state.blocks) Object.assign(block, { partial: true, old: true, at: 0 });
    if (!answer.facts && !answer.sheets) {
      state.again.add(answer.sheet);
      void fetchBlock(answer.sheet, 0, 0); // (one with no row shown asks for no window)
    }
  }
}
function heard(said) {
  if (said.kind === "progress") {
    const facts = said.sheet;
    if (said.version && said.version !== state.version) return;
    if (!facts || facts.index === undefined) return;
    const before = state.facts.get(facts.index);
    // (Read again after a write: how far it is says nothing; its end does, the sheet may be another size.)
    if (state.again.has(facts.index) && before) {
      if (!facts.done) return readMore();
      state.again.delete(facts.index);
    }
    state.facts.set(facts.index, facts);
    if (facts.index !== state.sheet) return;
    if (!before || laidOtherwise(before, facts)) relayout();
    drawFacts();
    restorePending();
    readMore();
  } else if (said.kind === "version") {
    // A new version; or the workbook read at last where this page says it did not open (another program held it: its version
    // is one of its own, but a page served before then may know none other): the page served again. This page's own write: its answer
    // is on its way.
    if (!root.isConnected) return void servedAgain();
    if (said.by && said.by === viewToken) return;
    heardOf = said.version;
    if (said.version !== state.version || troubled) void refresh({ quiet: Boolean(said.by) });
  } else if (said.kind === "freeze") {
    freezeHeard(said.freeze);
  } else if (said.kind === "stale") {
    state.stale = said.stale !== false;
    drawFacts();
  } else if (said.kind === "problem") {
    trouble(said);
    session?.update();
  }
}

const servedAgain = () => (session ? session.reload() : location.reload());

// ---------- the editing's parts ----------
const kept = createKeptEdits({ slug, page: viewToken });
// What is in no file (what waits, what stands on a card) is kept in this browser: something holds the file, a card asks, or the page was
// asked to go and may be here still.
let keptHere = false;
// The page was asked to go: what happens to the file from then on is news to nobody (the reader's next document shows by then), and what it
// keeps the next page may write, till a press or a key says it is here still.
let going = false;
const unsaved = () => Boolean(edits.pending || cards.count);
function keepWaiting(goes = going) {
  const list = edits.keepable();
  // (The sheets with their ids: one that Excel gives another name before they are made again is known by its id.)
  keptHere = kept.keep(list.length ? [{ sheets: (state.book?.sheets ?? []).map(({ name, id }) => ({ name, id })) }, ...list] : list, { going: goes }) && unsaved();
  return keptHere;
}
for (const kind of ["pointerdown", "keydown"]) addEventListener(kind, () => (going = false), { capture: true, passive: true });
const lockAsked = new Set(); // the sheets asked whether they may be edited
let comingDrawn = ""; // the sheets on their way, as the tabs have them
// Whether the sheet shown may be edited, asked once it is read (a workbook up to ASKED_AT_ONCE; a larger one as a cell is chosen: acts.mjs
// rested): read only is said before anybody types.
function askLock() {
  const name = sheetName();
  if (!acts || lockAsked.has(name) || (state.book?.size ?? 0) > ASKED_AT_ONCE) return;
  lockAsked.add(name);
  setTimeout(() => {
    if (!root.isConnected) return;
    void acts.askReady({ sheet: name, r: 0, c: 0 }).then((answer) => {
      // (The file is another since a lock was said, and may be edited now.)
      if (answer?.ok && (locks.book || locks.sheets.has(name))) {
        locks.book = null;
        locks.sheets.delete(name);
        lockChanged();
      }
    });
  }, 200);
}
function lockChanged() {
  const had = sheetControl?.focused();
  relayout();
  grid.redraw();
  if (had) sheetControl.focus();
  tabs.draw();
  drawFacts();
}
async function sheetEdit(op) {
  const response = await fetch(`${config.base}/__gallery/folder/sheet-edit`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token ?? "" }, body: JSON.stringify({ slug, op }) }).catch(() => null);
  return response ? response.json().catch(() => null) : null;
}
function startEditing() {
  cards = createConflicts({
    onChange: () => {
      if (edits && (keptHere || cards.count)) keepWaiting();
      session?.update();
    },
  });
  const order = dateOrder(navigator.language);
  edits = createSheetEdits({
    base: config.base, slug, token: config.token ?? "", view: viewToken, order, cards, written,
    version: () => state.version,
    named: (index) => state.book?.sheets?.[index]?.name ?? null,
    locked: (answer, sheet) => {
      if (WHOLE_BOOK.has(answer.reason)) locks.book = answer;
      else if (sheet) locks.sheets.set(nameNow(sheet), answer);
      lockChanged();
    },
    say: (words) => sentence.say(words),
    unmade: (name, words, of) => {
      if (name === null || !newTab.may() || newTab.naming) return void session?.notice({ text: words, tone: "info" });
      const index = of === null ? -1 : state.book.sheets.findIndex((sheet) => sheet.name === of);
      if (index >= 0) newTab.rename(index, name, words);
      else newTab.open(name, words);
    },
    goTo: (at) => void goTo(at),
    edit: async ({ sheet, r, c, words, wrong = null }) => {
      if (!(await goTo({ sheet, r, c }))) return edits.keep({ sheet, r, c, words, why: t("工作表「{0}」不在文件里了，可能被删掉或者改了名", sheet), again: false });
      const { r1, c1 } = sheetControl.selection();
      acts.open(r1, c1, words, wrong);
    },
    onChange: (drawn) => {
      if (drawn) {
        if (widths.stale()) relayout();
        const coming = JSON.stringify([edits?.adding(), state.book?.sheets.map(({ name }) => edits?.called(name))]);
        if (edits && coming !== comingDrawn) {
          comingDrawn = coming;
          tabs.draw();
        }
        places = null;
        gen += 1;
        grid.redraw();
        if (sheetControl?.selection()) selectionMoved();
      }
      if (keptHere || edits?.held) keepWaiting();
      drawMark();
      session?.update();
    },
  });
  field = createCellField({
    host: main,
    boxNow: () => (acts.now ? grid.placeBox(acts.now.d, acts.now.p) : null),
    done: (how, move) => acts.done(how, move),
    given: () => {
      sentence.hide();
      acts.close();
      sheetControl.focus();
      selectionMoved();
      session?.update();
    },
    typing: () => {
      if (acts.now) grid.surface.reveal(acts.now.d, acts.now.p);
      sentence.hide();
      formulas.typed();
      choices.typed();
      session?.update();
    },
    keys: (event) => (acts.pressed() ? passed(event) : (choices.open && choices.key(event)) || formulas.key(event) || choices.key(event)), // (the one that is open first)
    press: (event) => !acts.now?.checking && formulas.press(event),
    ink: (words) => formulas?.ink(words) ?? null,
  });
  sentence = createSaid({ root, areaNow, changed: () => choices?.place(), boxNow: () => (field.open ? field.box() : grid.selectionBox("cursor") ?? grid.selectionBox("range")), cardNow: () => choices.box ?? (cellcard.element.hidden ? null : cellcard.element.getBoundingClientRect()) });
  choices = createChoices({
    root, field, order, ask: sheetEdit, areaNow, editable, acts: () => acts, version: () => state.version, said: () => sentence, settled: () => !edits.pending, hushWords: () => formulas.hide(),
    cellNow: () => grid.selectionBox("cursor"), cardNow: () => (cellcard.element.hidden ? null : cellcard.element.getBoundingClientRect()),
  });
  formulas = createFormulas({
    root, stage, scroll, field, grid,
    model: {
      now: () => acts?.now ?? null, geometry, places: placesNow, rowNumber, rowPlaces: () => placesOfRows(state.sheet), areaNow, ask: sheetEdit,
      say: (words) => sentence.say(words),
      sheets: () => [...visibleSheets().filter(({ kind }) => kind === "worksheet").map(({ name }) => edits.called(name)), ...edits.adding()],
      called: (name) => edits.called(name),
      seen: () => readings,
    },
  });
  // (A key pressed while a formula is asked about: the field is done, the key is the sheet's.)
  const passed = (event) => {
    event.preventDefault();
    scroll.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, code: event.code, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey, bubbles: true, cancelable: true }));
    return true;
  };
  acts = createSheetActs({
    edits, field, order, ask: sheetEdit,
    say: (words) => sentence.say(words),
    notice: (text, tone = "info") => session?.notice({ text, tone }),
    model: {
      sheet: () => (state.sheet === null || state.kind ? null : { index: state.sheet, name: sheetName() }),
      idOf,
      version: () => state.version,
      reading: () => readings,
      editable,
      locked: (answer, sheet) => {
        if (WHOLE_BOOK.has(answer.reason)) locks.book = answer;
        else locks.sheets.set(nameNow(sheet), answer);
        lockChanged();
      },
      opened: (mine) => choices.opened(mine),
      closed: () => choices.closed(),
      unlisted: (mine, words) => choices.unlisted(mine, words),
      geometry,
      places: placesNow,
      rowsShown: () => filledNow().rows,
      extentPlaces: () => filledNow().places,
      rowNumber,
      cellAt: (d, p) => {
        const place = mergeAt(placesNow(), d, p);
        return place ? place.cell : cellOf(d, geometry().list[p]);
      },
      groundAt,
      marksOf: (rows) => {
        const out = {};
        const past = factsNow()?.extent?.rows ?? Infinity;
        for (const r of rows) {
          const mark = state.marks.get(`${state.sheet}:${r}`) ?? (r > past ? state.marks.get(`${state.sheet}:${past}`) : undefined);
          if (mark !== undefined) out[r] = mark;
        }
        return out;
      },
      heads: () => state.facts.get(state.sheet)?.heads,
      // The place of the sheet's own row `r`, column `c`, as they stand now; null where its row is not read.
      placing: () => {
        const g = geometry();
        const rows = placesOfRows(state.sheet);
        return (r, c) => {
          const d = r >= g.extentRows ? g.shownRows + (r - g.extentRows) : rows.get(r);
          const p = placeOfColumn(g.list, c);
          return d === undefined || p < 0 ? null : { d, p };
        };
      },
      selection: () => sheetControl?.selection() ?? null,
      readRows: async (area) => {
        const own = { ...area, bottom: Math.min(area.bottom, geometry().shownRows - 1) };
        if (own.bottom < own.top) return true;
        const seen = readings;
        for (let look = 0; look < 3 && !areaRead(own) && readings === seen; look += 1) await readArea(own);
        if (!areaRead(own)) return false;
        for (let d = own.top; d <= own.bottom; d++) if (rowNumber(d) === null) return false;
        return true;
      },
      select: (area) => {
        const g = geometry();
        if (area.bottom >= g.rows || area.right >= g.list.length) {
          state.past.set(state.sheet, { rows: Math.max(0, area.bottom + 1 - g.shownRows) + PAST.rows, cols: Math.max(0, area.right + 1 - g.extentPlaces) + PAST.cols });
          relayout();
        }
        const { rows, list } = geometry();
        // (The keys at its first cell, as after a paste in Excel.)
        sheetControl.select({ r0: Math.min(area.bottom, rows - 1), c0: Math.min(area.right, list.length - 1), r1: area.top, c1: area.left }, { reveal: false });
      },
      reveal: (d, p) => grid.surface.reveal(d, p),
      openCard: () => cellcard.expand(),
      hush: () => cellcard.collapse(),
      inked: ({ d, p }, cell) => tint(root, groundAt(d, p), cell),
      back: () => sheetControl.focus(),
      advance: (how, move) => sheetControl.advance(how, move),
      hushWords: () => formulas.hide(),
    },
  });
}
// Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y: the changes', wherever the focus is but in a field of the page's (the cell's own takes its own).
addEventListener("keydown", (event) => {
  if (!edits || event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  const at = event.target;
  if (at?.closest?.("input, textarea, [contenteditable]") && !isTypeCatch(at)) return;
  event.preventDefault();
  sentence.hide();
  if (key === "y" || event.shiftKey) edits.redo();
  else edits.undo();
});

// ---------- the session ----------
const flags = () => {
  const typing = Boolean(acts?.typing || acts?.busy);
  return {
    editing: editable(), pending: typing || Boolean(edits?.pending), saving: Boolean(edits?.saving), offline: edits?.held?.why === "offline" && keptHere,
    conflicts: cards?.count ?? 0, unfit: cards?.refused ?? 0, changed: false,
    ...(edits?.held && edits.pending ? { held: true } : {}), // (待保存 at once, beside the mark that says what holds it)
  };
};
// What is in no file as the page goes and this browser does not keep: the words waiting, those on the cards.
function leftWords() {
  const list = [...edits.left(), ...cards.held()];
  return list.length ? list.map(({ place, words }) => (place ? t("{0}：{1}", place, words) : words)).join("\n") : null;
}
const facts = () => {
  const now = factsNow();
  const sheets = visibleSheets().length;
  const size = sizeSaid(state.book?.size ?? config.book?.size ?? NaN);
  const lines = [[state.book?.macro ? t("Excel 工作簿（启用宏）") : t("Excel 工作簿"), t("{0} 个工作表", counted(sheets)), ...(size ? [size] : [])].join(" · ")];
  if (now && !state.kind) lines.push(t("当前工作表 {0} 行 × {1} 列", counted((now.filled ?? now).rows), counted((now.filled ?? now.extent).cols)));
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
        state: flags(),
        bar: {
          views: [],
          // 查找, 表格设置 (a CSV's tools' order: its settings last; grey while its card is open, as a menu's button is).
          tools: problem || !root.isConnected ? [] : [{ id: "search", label: t("查找"), icon: "search", on: finder.shown }, { id: "settings", label: t("表格设置"), icon: "sliders", ...(settingsUi.isOpen() ? { open: true } : {}) }],
          facts: problem ? [] : facts(),
          ...(finder.bar ? { find: finder.bar } : {}), // (the field stands in the top bar itself: find.mjs)
          ...(mark ? { mark } : {}),
          readOnly: problem || !root.isConnected ? t("这个工作簿打不开") : readOnlySaid(),
          original: originalKept,
          sheet: sheetName(),
        },
      }),
      commands: {
        // The cell open is done, and what waits is written before the page goes. What is not in the file by then (something holds it, a
        // large workbook takes longer, a card asks) is kept in this browser, and judged again, or its card again, as the workbook opens
        // next (./kept.mjs); a card that came as the page went the workbench says, for nobody saw it. What could not be kept the reader is
        // told, its words offered as a file. A page that is read only has nothing that waits. `hold`: the page may stay
        // (docs/workbench.md "One view writes at a time").
        "prepare-close": async ({ hold = false } = {}) => {
          if (!edits) return receiptFor({ waited: false, left: false, stored: true }, null);
          going = !hold;
          const stood = cards.count;
          newTab.leave(); // (a name typed over a tab and left without Enter is taken as a cell's words are)
          acts.leave();
          const waited = acts.busy || edits.pending || cards.count > 0;
          const until = Date.now() + (hold ? LEAVE_WITHIN.hold : LEAVE_WITHIN.going);
          await acts.settled(until - Date.now());
          if (!hold) acts.leave(); // (one that opened only now, its row read)
          await edits.settle(until - Date.now());
          const left = edits.pending || cards.count > 0;
          if (!left) return receiptFor({ waited, left, stored: true }, state.version);
          const said = { waited, left, cards: cards.count > 0, stored: false };
          if (hold) return receiptFor(said, state.version, cards.count ? { ok: false, reason: "cards", count: cards.count } : { ok: false, reason: "unsure" });
          // Still being written (a large workbook): the rest handed to the server, which goes on when the page is gone; kept here too, for
          // it may refuse (the same requests, asked again as the workbook opens next, are written once).
          edits.flush();
          const here = keepWaiting(true);
          if (here && cards.count > stood) session?.notice({ text: t("{0} 处没有存进文件", cards.count), tone: "error", unsaved: { count: cards.count, clash: cards.count > cards.refused, words: true, side: "left" } });
          if (here) return receiptFor({ ...said, stored: true }, state.version);
          if (!cards.count && !edits.held) return receiptFor(said, state.version, { ok: false, reason: "writing" });
          return receiptFor(said, state.version, { ok: false, reason: "cells", count: cards.count, text: leftWords(), name: `${name || "workbook"}.txt` });
        },
        // What waits written now, the cell and the name open too (the workbench's saveReport: 转换为 › reads the file): not all of it in
        // 5 s, or some of it on a card, and nothing is converted; the workbench says why where one thing holds it all.
        save: async () => {
          if (!edits) return { ok: true, outcome: "nothing" };
          newTab.leave();
          acts.leave();
          await acts.settled(5000);
          await edits.settle(5000);
          if (!edits.pending && !cards.count && !newTab.naming) return { ok: true, outcome: "saved" };
          const why = edits.held?.why;
          return { ok: false, outcome: why === "open" ? "excel" : why === "offline" && keptHere ? "offline" : "unsaved" };
        },
        "data-tool": async ({ tool, anchor, find = null } = {}) => {
          if (tool === "search" && find) return finder.use(find), { ok: true };
          if (tool === "original" && edits) return keepOriginal();
          if (tool === "mark" && edits) return edits.anyway(), { ok: true }; // (仍然写进去, the one row its card has)
          acts?.leave();
          if (tool === "copy-sheet" && root.isConnected && sheetControl) return sheetControl.copySheet();
          if ((tool !== "search" && tool !== "settings") || !root.isConnected) return { ok: false, reason: "tool" };
          if (tool === "settings") useSettings(anchor);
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

// 「另存一份改之前的…」 (更多操作): the workbook as it was before the last day's first change, put beside it by the server.
async function keepOriginal() {
  const answer = await sheetEdit({ kind: "original" });
  if (answer?.ok) session?.notice({ text: t("已在旁边另存一份：{0}", answer.name), tone: "ok" });
  else session?.notice({ text: wordsTold(answer) ?? t("没能另存"), tone: "error" });
  return { ok: answer?.ok === true };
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
  } else if (kind === "report") {
    // The version as this stream opened (every page is told it, again as it opens anew: the server was away): a page that says the
    // workbook does not open, the workbook read between its serving and its stream (the "version" told before it listened), served
    // again; one that shows another version than the file's, read again.
    const version = rest.split(" ")[0];
    if (!version || version === state.version) return;
    if (!root.isConnected) return void servedAgain();
    if (edits?.pending || version === heardOf) return;
    heardOf = version;
    void refresh();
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
// The page goes with changes of the reader's in it: the browser asks (the workbench asks for its own ways out: prepare-close).
addEventListener("beforeunload", (event) => {
  if (window.parent === window && (edits?.pending || acts?.typing || cards?.count)) event.preventDefault();
});
addEventListener("pagehide", () => {
  events.close();
  // (With no word before, the workbook deleted, moved, put back: the cell open, and what waits.)
  acts?.leave();
  edits?.flush();
  if (edits && (keptHere || unsaved())) keepWaiting(true);
  if (state.sheet !== null) {
    keepPlace();
    leaveView(slug, viewNow());
  }
});
window.__galleryViewNow = viewNow;
window.__galleryEditReload = async () => {
  if (edits) {
    acts.leave();
    await acts.settled(1000);
    await edits.settle(LEAVE_WITHIN.hold);
    if (edits.pending || cards.count) return session?.notice({ text: t("页面上的修改还没有存好，请稍后再试"), tone: "error" });
  }
  keepView(slug, viewNow());
  if (session) session.reload();
  else location.reload();
};

// ---------- the start ----------
if (config.problem) {
  showTrouble(config.problem);
  ready(config.problem);
} else {
  main.append(scrollClip);
  root.append(main, foot, coreLayer);
  document.body.replaceChildren(root);
  if (config.editing === true) startEditing();
  sheetControl = createSheetControl({
    root,
    scroll,
    stage,
    grid,
    menuOpen,
    model: {
      geometry,
      places: placesNow,
      rowsShown: () => filledNow().rows,
      extentPlaces: () => filledNow().places,
      areaRead,
      readArea,
      wordsOf,
      switchSheet: switchBy,
      openCard: () => cellcard.expand(),
      closeCard: () => sentence?.hide() || cellcard.collapse(),
      toStart: () => {
        grid.scroller.scrollToAt(0);
        scroll.scrollLeft = 0;
      },
      said: (text, tone = "info") => session?.notice({ text, tone }),
      editable,
      readOnlySaid,
      editing: () => Boolean(acts?.now),
      endEdit: () => acts?.leave(),
      edit: (r, c, words) => acts.open(r, c, words),
      choose: () => choices.choose(),
      clear: (area) => void acts.clear(area),
      look: (area, change) => void acts.look(area, change),
      lookNow: (area, d, p) => acts.lookNow(area, d, p),
      fill: (area, down) => void acts.fill(area, down),
      paste: (block, text, area) => void acts.paste(block, text, area),
      copied: (area, words) => acts.copied(area, words),
      cut: (area) => void acts.cut(area),
    },
  });
  createSheetMenu({
    element: scroll,
    notice: (text) => session?.notice({ text, tone: "info" }),
    controls: {
      select: sheetControl.selectAt,
      box: () => grid.selectionBox("cursor") ?? grid.selectionBox("range"),
      editable,
      focus: () => sheetControl.focus(),
      copy: () => sheetControl.clip("copy"),
      cut: () => sheetControl.clip("cut"),
      paste: (data) => sheetControl.paste(data),
      clear: () => sheetControl.clear(),
      look: (change) => sheetControl.look(change),
      lookNow: () => sheetControl.lookNow(),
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
  // The keys given: the workbench hands them to the page (the name of a workbook just made settled: its features/sidebar/newMenu.tsx),
  // and nothing in it has them yet: the chosen cell's.
  addEventListener("focus", () => {
    if (document.activeElement === document.body && sheetControl.selection() && !menuOpen()) sheetControl.focus();
  });
  if (address) void revealAt(address);
  if (edits) void kept.take().then((list) => edits.restore(list, { renamedSince: (sheets) => sheetsRenamed(sheets, state.book?.sheets ?? []) }));
  ready();
}

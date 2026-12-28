import { t } from "../../../shared/i18n/index.mjs";
import { keepView, leaveView, takeView } from "../../../shared/kept-view.mjs";
import { cellOf, keysAt, nodeAt, typedNode } from "../../../shared/json-tree.mjs";
import { frozenCount, frozenFits } from "../../../shared/grid/freeze.mjs";
import { PASTE_CELLS_MOST } from "../../../shared/grid/clipboard.mjs";
import { areaOf, cellClass, cellCount, oneCell } from "../../../shared/grid/select.mjs";
import { ownId, ownKey, ownSig, withOwn } from "../../../shared/grid/own-columns.mjs";
import { readableOf } from "../../../shared/long-text.mjs";
import { receiptFor } from "../../../shared/save-receipt.mjs";
import { createRail } from "../../../shared/scrollbar/rail.mjs";
import { RAIL } from "../../../shared/scrollbar/scrollbar.mjs";
import { imeKey, isTypeCatch } from "../../../shared/type-catch.mjs";
import { connectWorkbench } from "../session.mjs";
import { cardNode, closeCard, closeMenu, menuOpen, openCard, openMenu, placeCard, reanchorCard, useCoreStack } from "./cards.mjs";
import { createConflicts } from "./conflicts.mjs";
import { areaField, cellField, charOf, valueField } from "./editors.mjs";
import { ICONS } from "./icons.mjs";
import { alikeOf, blankTable, cellAt, countSaid, csvColumns, delimiterSaid, encodingSaid, isCells, jsonlColumns, kindOfColumn, refusedSaid, sizeSaid, useOwnCells } from "./model.mjs";
import { createPaste } from "./paste.mjs";
import { createHeld } from "./held.mjs";
import { createFollow, roleGiven } from "../split-follow.mjs";
import { answerTable } from "./table-here.mjs";
import { createBadMark, createRaw } from "./raw.mjs";
import { createScroller } from "./scroller.mjs";
import { slot } from "./parts-slot.mjs";
import { HEAD, LINE, ROW, STYLE } from "./style.mjs";
import { editWords, el, oddRow, previewOf, treeOf } from "./tree.mjs";
import { createWriter } from "./writer.mjs";

// The data viewer: the page of a local folder's CSV or JSONL (docs/folders.md "CSV and JSONL"; served by
// src/server/folder-data.mjs at
// /~fp-<id>/generated/<doc id>.html), on the page's own background as a document's (the reader's 2026-12-06 feedback):
//   - the table straight at the top: its tools (记录 and 表格, 搜索, 筛选, 排序, 表格设置) are handed to the workbench's top
//     bar (the session's `bar`, pressed there as the command `data-tool`), the file's facts (its rows, size, format,
//     encoding) said at the foot of the top bar's 更多; a sort and filters shown as chips in a row of their own over the
//     table while there are any, the rows they leave counted beside them; the search's words in a field of the top bar's
//     own, which records do not read a small mark in it;
//   - a CSV as a table, a JSONL as a list of records (each opened into its tree) or as a table of its keys, drawn as a
//     database of Gallery's is: the header standing still, a window of rows drawn however many there are (scroller.mjs);
//   - edited where it shows, as a database's cells are (docs/folders.md "Writing a data file"): a cell pressed is its
//     field (Enter the one below, Tab beside, Esc gives up), one whose words do not fit (cut, of more than a line) or a
//     JSONL's object or array a card where they are edited (a tree's every value and key); a bad line, an empty one
//     written as a line of words; a row put at the end (新建一行) or taken out (its ⋯), a CSV's column named and its header
//     renamed, a JSONL's key put in a row by typing in its column. Each edit is one request in order (writer.mjs), the
//     server writing that row's bytes alone; Ctrl+Z and Ctrl+Shift+Z its journal's steps; a row someone else changed
//     meanwhile a conflict card (conflicts.mjs: 保留我的, 用文件里的);
//   - a sort and filters and the search, each the server's query of the file, changing what shows alone (an edit in a
//     sorted or filtered view writes the row where it is in the file);
//   - each column of a kind (table.json's, guessed from the file's first rows or chosen: text, a number, a status, a date,
//     an address; a JSONL's objects and arrays a value), its cells shown as it reads them, its header the table core's (its
//     kind's icon, its name typed where it stands, its sort's button, its menu), a calculation row pinned at the bottom, and
//     表格设置 (a CSV's 文件格式 — its delimiter, quote, header and encoding as detected, chosen here, kept in Gallery's data
//     folder, never the file, or 自动识别 again — 固定列, the calculation row, the columns shown and their kinds): the
//     table's parts of the core's (grid-host.mjs, column-head.mjs, cell-kinds.mjs, calc-foot.mjs, table-settings.mjs,
//     filter-card.mjs), loaded as a table is first drawn;
//   - the file appended to (a log): the new rows come in, followed when the reader is at the end, else a pill says how
//     many came; rewritten: read anew where the reader was;
//   - the first rows are in the page as served (a 1 GB file's first screen as fast as a small one's), the rest read a
//     window at a time while the server's index of the file grows (how far it has read, at the bottom).

const config = JSON.parse(document.getElementById("gallery-data")?.textContent ?? "{}");
const slug = config.slug;
const format = config.format;
const PAGE = 100;
const NO_MODALS = { open: () => [], listen() {}, closeTop: () => false };
const VIEW_KEY = `gallery-data-view:${slug}`;
// How a filter compares a cell (src/server/folder-data.mjs OPS), as its chip and its card say it for a column of kind `type`
// (filter-card.mjs: the comparisons each kind has; a date's 早于 and 晚于, a status's 是 and 不是).
const opSaid = (op, type = "text") => (type === "date" && op === "lt" ? t("早于") : type === "date" && op === "gt" ? t("晚于")
  : type === "select" && op === "is" ? t("是") : type === "select" && op === "is-not" ? t("不是")
  : ({ "not-contains": t("不包含"), is: t("等于"), "is-not": t("不等于"), empty: t("为空"), "not-empty": t("不为空"), gt: t("大于"), lt: t("小于") })[op] ?? t("包含"));
const takesValue = (op) => op !== "empty" && op !== "not-empty";

// ---------- what shows: kept in this tab ----------
const remembered = (() => {
  try {
    return JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? "null") ?? {};
  } catch {
    return {};
  }
})();
// A JSONL opens on 记录 but where this tab chose 表格, or where it is a blank table (a new one's: blankTable), which opens on 表格
// (the review of 2026-12-17: a new JSONL is a table of four columns over three rows, as a new CSV is) and is kept so for this
// tab (remembered below), so that it stays on 表格 once its first cell is typed into.
const blankJsonl = format === "jsonl" && !remembered.mode && blankTable(config.first, format);
const state = {
  mode: format === "jsonl" && (remembered.mode === "grid" || blankJsonl) ? "grid" : format === "jsonl" ? "records" : "grid",
  spec: { sort: remembered.spec?.sort ?? null, filters: Array.isArray(remembered.spec?.filters) ? remembered.spec.filters : [], search: String(remembered.spec?.search ?? "") },
  // A column's width as measured from its rows (one the reader set is table.json's; widthOf).
  widths: new Map(),
  gen: config.first?.gen ?? config.gen,
  version: config.version,
  done: Boolean(config.first?.done),
  progress: config.first?.progress ?? 0,
  fileTotal: config.first?.total ?? 0,
  header: config.first?.header ?? null,
  hh: config.first?.hh ?? null,
  width: config.first?.width ?? 0,
  keys: config.first?.keys ?? [],
  // Columns the reader added that no row has yet: a CSV's past its widest row (no header to name it in), a JSONL's keys.
  extraWidth: 0,
  extraKeys: [],
  dialect: config.dialect ?? null,
  detected: config.detected ?? null,
  icon: config.icon ?? null,
  size: config.size ?? 0,
  newer: 0,
  // What the server keeps of the columns (table.json, src/server/folder-table.mjs: each one's kind, guessed from the file's
  // first rows or the reader's), told again on the stream (`table`) as it changes.
  table: config.table ?? null,
};
const remember = () => {
  try {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({ mode: state.mode, spec: state.spec }));
  } catch {}
};
if (blankJsonl) remember();
// The search's field in the top bar, while it is open: { words, focus (when it was asked to take the focus) }, else null.
let finding = state.spec.search.trim() ? { words: state.spec.search, focus: 0 } : null;
const specKey = () => JSON.stringify(state.spec);
const active = () => Boolean(state.spec.sort || state.spec.filters.length || state.spec.search.trim());
const narrowed = () => Boolean(state.spec.filters.length || state.spec.search.trim());

// The table's parts of the core's (loadParts, below: loaded as a table is first drawn; a JSONL's records, its 1 GB first
// screen too, load none of them): the page's host of the core, the header, the calculation row, 表格设置, a filter's card.
let parts = null;
let grid = null;
let head = null;
let calcFoot = null;
let settingsUi = null;
let filters = null;
let formulas = null; // the formula columns of Gallery's own (formula-column.mjs)
let saidTable = state.table; // table.json as the server last said it (its stream's `table`)

// What is drawn: the rows of one query (its key), by pages of PAGE; what is asked for: the query now.
let shown = { key: JSON.stringify({ sort: null, filters: [], search: "" }), gen: state.gen, total: state.fileTotal, pages: new Map(), pending: false, queried: 1, refused: null, capped: null };
{
  // A page short of PAGE rows is partial where the file goes on past it: while it is still being read, and where it was read
  // already and its rows go on (a file opened again, its index built: served done with its first window alone; the page of
  // rows 100 to 119 taken as all there is would leave 120 to 199 never asked for, blank until a cell of them was pressed:
  // the user's 2026-12-17). One read already is asked for at once (`at` 0), one still being read once it has had its time.
  const rows = (config.first?.rows ?? []).map((row) => ({ ...row, v: config.first.version ?? state.version })); // read at that version (openedOn)
  for (let at = 0; at * PAGE < rows.length; at++) {
    const part = rows.slice(at * PAGE, (at + 1) * PAGE);
    const short = part.length < PAGE && (!state.done || at * PAGE + part.length < state.fileTotal);
    shown.pages.set(at, { rows: part, partial: short, at: short && state.done ? 0 : Date.now() });
  }
}

// ---------- the page ----------
const style = document.createElement("style");
style.textContent = STYLE;
document.head.append(style);
const root = el("div", "dv");
root.dataset.format = format;
// A sort's and the filters' chips, in a row over the table while there are any, and what they leave.
const chipsRow = el("div", "dv-chips-row");
const chips = el("div", "dv-chips");
const count = el("span", "dv-count");
chipsRow.append(chips, count);
const scroll = el("div", "dv-scroll");
scroll.setAttribute("data-gallery-scroll-root", "");
scroll.tabIndex = -1;
scroll.setAttribute("role", "grid");
const stage = el("div", "dv-stage");
const spacer = el("div", "dv-spacer");
// The sideways scrollbar (src/shared/scrollbar/rail.mjs over: a database's, along the view's bottom), its track from the
// right of the row numbers and the frozen columns (a table's; a JSONL's records scroll across from its left). While it
// stands, the view's bottom RAIL px are its own (railRoom: the scroller's `under`): the rows, the last one scrolled to,
// and the calculation row stop over it, none of them under its thumb (the user's 2026-12-17 item 31, its check: a
// database's full page has it so). Its band comes and goes as the table comes to be wider than the view or no longer is.
const rail = createRail(scroll, { over: true, content: () => stage, start: () => (state.mode === "grid" ? geo.num + geo.xs[geo.frozen] : 0), onShow: () => railMoved() });
const railRoom = () => (rail.shows ? RAIL : 0);
scroll.append(rail.element, stage, spacer);
// The table's controls (grid-control.mjs: the core's controller on the page's surface), made as its parts load: its focus
// while a cell is framed is the controller's field (shared/type-catch.mjs: an input method composes there from its first
// letter, "n你好" never, the user's 2026-12-14 of a database's cell; drawn over the framed cell as its field is,
// .dv-type-catch; the word chosen opens the cell with it). The file's structure changed from the table (structure.mjs: a
// column put in, moved, taken out, a key or an option renamed, rows put in, copied, moved, taken out), made with them.
let controls = null;
let structure = null;
let selNow = null; // the selection as last painted (src/shared/grid/select.mjs): cells drawn later mark themselves by it
// The table's own focus: its field in the grid (a key typed opens the framed cell), the scroller in a JSONL's records.
const focusTable = () => (state.mode === "grid" && controls ? controls.control.focus() : scroll.focus({ preventScroll: true }));
const status = el("button", "dv-status");
status.type = "button";
const body = el("div", "dv-body-area");
// What the rows scroll in holds them alone: its sideways scrollbar out of sight under it (the style's railOverStyle).
const scrollClip = el("div", "dv-scroll-clip");
scrollClip.append(scroll);
body.append(scrollClip, status);
root.append(chipsRow, body);
document.body.append(root);
// B4 (held.mjs): the table held read only while words of its 原文 view wait in this browser (the address's ?hold=raw: config.held),
// till none do; and the top bar's mark saying which records do not read (raw.mjs createBadMark: made with the raw records below).
const held = config.held ? createHeld({ held: config.held, slug, place: (node) => root.insertBefore(node, chipsRow), face: () => session?.face("raw"), onRelease: heldGone }) : null;
const heldNow = () => Boolean(held?.now());
let badMark = null;
function heldGone() {
  const add = headRow?.querySelector(":scope > .dv-th-add");
  if (add) add.hidden = false; // 新建一列 again (新建一行 by layout's foot)
  layout(); // the header's names and its menus edit again
  scroller.redraw();
  session?.update();
  tableHere?.announce(); // the split view's SV6: it edits now, its raw lines' page reads from now on
}
// A split window's two views of the file side by side (split-live, ../split-follow.mjs; docs/workbench.md "Split view, the writer
// follows the focus"): while the raw lines beside write, the focus there, the table follows: it says nothing on its channel (the raw
// lines edit), shows the file as each write leaves it (the stream's report: its rows asked for again), and asks for the edit right
// (the session's edit-here) at the reader's first press, key or focus here; what they do meanwhile (a cell typed in, a value
// chosen) is the table's as ever, its writes waiting for the right (the writer's `holding`), sent once it came, refused as held
// where it never did (a card's 再试一次).
let splitFollows = roleGiven() === "follow";
let rightCame = null; // { promise, resolve } the writes wait on while the table follows
const followWait = () => {
  if (!splitFollows) return null;
  if (!rightCame) {
    let resolve;
    const promise = new Promise((done) => (resolve = done));
    rightCame = { promise, resolve };
  }
  return rightCame.promise;
};
function rightGiven(go) {
  const came = rightCame;
  rightCame = null;
  came?.resolve(go);
}
const follow = createFollow({
  following: splitFollows,
  field: false,
  ask: () => session?.editHere(),
  mark: (role) => (document.documentElement.dataset.splitRole = role),
  gaveUp: () => rightGiven(false),
});
// The table says it is open on its channel while it edits (./table-here.mjs: its 原文 view reads meanwhile, here or in another window;
// the split view's SV6), held read only it answers not, nor while it follows (above).
const tableHere = answerTable({ slug, edits: () => !heldNow() && !splitFollows });

// The rows as the raw lines' last write left them: the version the stream told last read (asked for again where the table shows
// another), waited for up to `ms`. (The raw lines' receipt names the file's version as the DocumentService does, the stream as the
// data viewer does: the two are not compared.)
let reported = null; // the version the stream told last ("report")
async function caughtUp(ms) {
  if (reported === null || state.version === reported) return true;
  refresh();
  const until = Date.now() + ms;
  while (state.version !== reported && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 30));
  return state.version === reported;
}

const name = String(config.name ?? "");

// The file's facts, at the foot of the top bar's 更多 (the session's bar): its format, rows, size; a CSV's delimiter,
// encoding and header.
function factsOf() {
  const rows = state.done ? t("{0} 行", countSaid(state.fileTotal)) : t("已读 {0} 行", countSaid(state.fileTotal));
  const lines = [[format === "csv" ? (/\.tsv$/i.test(name) ? "TSV" : "CSV") : "JSONL", rows, sizeSaid(state.size)].join(" · ")];
  if (format === "csv" && state.dialect) lines.push([t("{0}分隔", delimiterSaid(state.dialect.delimiter)), encodingSaid(state.dialect.encoding), ...(state.dialect.header ? [] : [t("没有表头")])].join(" · "));
  return lines;
}
// What the workbench's top bar shows of the viewer: a JSONL's two views, its tools (pressed: on), the facts. The table's own
// tools (筛选, 排序, 表格设置) stand in their places in 记录 too, faded and not pressed (disabled, why: the tip's second line), so
// that no button of the bar moves as the reader changes views (the user, 2026-12-16).
function barOf() {
  const table = state.mode === "grid";
  const tableOnly = table ? {} : { disabled: true, why: t("只在表格视图里能用") };
  return {
    views: format === "jsonl" ? [{ id: "records", label: t("记录"), icon: "listRows", on: state.mode === "records" }, { id: "grid", label: t("表格"), icon: "table", on: table }] : [],
    tools: [
      { id: "search", label: t("搜索"), icon: "search", on: Boolean(finding) },
      { id: "filter", label: t("筛选"), icon: "filter", on: table && state.spec.filters.length > 0, ...tableOnly },
      { id: "sort", label: t("排序"), icon: "sort", on: table && Boolean(state.spec.sort), ...tableOnly },
      { id: "settings", label: t("表格设置"), icon: "sliders", ...tableOnly },
    ],
    facts: factsOf(),
    ...(finding ? { find: { words: finding.words, hint: t("搜索…"), said: foundSaid(), focus: finding.focus } } : {}),
    ...(badMark?.now() ? { mark: badMark.mark() } : {}),
    ...(heldNow() ? { readOnly: held.words() } : {}),
  };
}

// ---------- the columns ----------
// Every column the file has (a CSV's header cells and places past them, named as table.json names them where the file has
// no header: D10 of the table plan; a JSONL's keys), and those shown (a column hidden is table.json's: 表格设置 › 属性, a
// column's 隐藏).
function allColumns() {
  return withOwn(fileColumns(), state.table, (column) => tableColumn(column)?.id ?? null, () => t("公式"));
}
// The file's own (a formula column of Gallery's own among them where it stands: allColumns, own-columns.mjs withOwn).
function fileColumns() {
  if (format !== "csv") return jsonlColumns(jsonlKeys());
  const list = csvColumns(state.header, state.width + state.extraWidth);
  if (state.header) return list;
  return list.map((column) => {
    const own = tableColumn(column)?.name;
    return own ? { ...column, name: own } : column;
  });
}
const columns = () => allColumns().filter((column) => !tableColumn(column)?.hidden);
// A JSONL's keys in the order its columns show: table.json's `order` first (a header dragged: Gallery's, the file as it is),
// the keys it does not name after them as the lines first have them; a key no line has yet (put in from the table: the +
// between two columns, a column's 在左侧插入 and 在右侧插入) beside the one it was put in by (`anchors`: structure.mjs), until
// table.json keeps a column of it (a value typed in it: its place then written in `order`, settleAnchors).
const anchors = new Map(); // a key put in from the table -> { of: the key it stands beside, side: "left" | "right", type: its kind as chosen }
function jsonlKeys() {
  let keys = [...state.keys, ...state.extraKeys.filter((key) => !state.keys.includes(key))];
  const order = state.table?.order;
  const ordered = new Set();
  if (Array.isArray(order) && order.length) {
    const keyOfId = new Map((state.table.columns ?? []).map((each) => [each.id, each.key]));
    const have = new Set(keys);
    const first = [];
    for (const id of order) {
      const key = keyOfId.get(id);
      if (key !== undefined && have.has(key) && !first.includes(key)) first.push(key);
    }
    for (const key of first) ordered.add(key);
    keys = [...first, ...keys.filter((key) => !ordered.has(key))];
  }
  for (const [key, anchor] of anchors) {
    if (ordered.has(key) || !keys.includes(key)) continue;
    keys = keys.filter((each) => each !== key);
    const at = keys.indexOf(anchor.of);
    keys.splice(at < 0 ? keys.length : at + (anchor.side === "left" ? 0 : 1), 0, key);
  }
  return keys;
}
const sample = () => [...shown.pages.values()].flatMap((page) => page.rows).slice(0, 300);
let kinds = new Map(); // column key -> "number" | "value" | "text"
// Table.json's column of `column` (by a CSV's place, a JSONL's key: its id, kind, options, format, alignment, a date's form,
// its width, whether hidden), or null for a column it keeps none of (a JSONL's key first seen past the rows it read).
let props = null; // column key -> its table.json column
function tableColumn(column) {
  if (!props) {
    props = new Map();
    for (const each of state.table?.columns ?? []) props.set(String(each.virtual ? ownKey(each.id) : format === "csv" ? each.at : each.key), each);
  }
  return props.get(String(column.key)) ?? null;
}
const typeOf = (column) => tableColumn(column)?.type ?? null;
// How a column's cells are read and lined up: a number's to the right, a value's as {…}; the server's kind where it keeps one,
// else guessed from the rows shown.
const kindOf = (column) => {
  const key = String(column.key);
  if (!kinds.has(key)) {
    const type = typeOf(column);
    kinds.set(key, type === "number" || type === "value" ? type : type ? "text" : kindOfColumn(sample(), column, format));
  }
  return kinds.get(key);
};
// Column `column` as the table core sees it (grid-host.mjs: its menus, its cells' editors, its header): table.json's column
// with its name and key as the page has them, or one of the kind guessed (an id of the page's own, ~ and its key: the server
// matches it by its key or place).
function propOf(column) {
  const own = tableColumn(column);
  if (own) return { ...own, name: column.name, key: column.key, column };
  return { id: `~${column.key}`, name: column.name, type: kindOf(column), key: column.key, column };
}
// Where a column's cells stand ("al-center", "al-right" or ""): a number and a date centered unless the column says.
const alignNow = (column) => (parts ? parts.kinds.alignClass(propOf(column)) : kindOf(column) === "number" ? "al-right" : "");
// The icon of column `column`'s kind, as the menus of columns show it.
const KIND_ICONS = { number: "number", value: "value", select: "status", date: "date", url: "url" };
const kindIcon = (column) => ICONS[KIND_ICONS[typeOf(column) ?? kindOf(column)] ?? "text"];
let measure = null;
function textWidth(text) {
  measure ??= document.createElement("canvas").getContext("2d");
  measure.font = '14px ui-sans-serif, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  return measure.measureText(text).width;
}
// A column's width: as its edge is dragged (the core's resize.mjs, through grid-host.mjs: dragWidth), as table.json has it
// (the reader's), else as measured from its rows.
let dragged = null; // { key, width } while an edge is dragged
function widthOf(column) {
  const key = String(column.key);
  if (dragged?.key === key) return dragged.width;
  const own = Number(tableColumn(column)?.width);
  if (own) return own;
  if (state.widths.has(key)) return Number(state.widths.get(key));
  // Its name with the padding at its left (8), its kind's icon and its gap (15, 6), and at its right the room its sort's button
  // covers while it shows (41 from the line: the button and the fade before it, style.mjs; its line 1), so that a name at the
  // right stands clear of the button without being cut (the review of 2026-12-17: 66 cut a centered 金额 to 金). A centered one
  // has that room at its left as well (33 past the padding on each side: 104), so that it stands over the middle of its cells
  // and nothing of it moves as the pointer comes over it to press its icon (the spacers move it only in a column narrower: one
  // the reader set, or one made centered after it was measured).
  let most = textWidth(column.name) + (alignNow(column) === "al-center" ? 104 : 71);
  for (const row of sample().slice(0, 120)) {
    if (!isCells(row, format)) continue;
    const cell = cellAt(row, column, format);
    if (!cell.missing) most = Math.max(most, textWidth(cell.text.slice(0, 60).replace(/\r?\n/g, " ↵ ")) + 22);
  }
  const width = Math.round(Math.max(80, Math.min(320, most)));
  state.widths.set(key, width);
  return width;
}
const numberWidth = () => Math.max(44, String(countSaid(Math.max(shown.total, 1))).length * 7.5 + 22);
const ADD_WIDTH = 40; // the header's + (a column named)
// The table's width: the row numbers, the columns and the header's +, nothing past it (the user's 2026-12-14: scrolled to the
// right end, no room after the + column), in whole px (the row numbers' width is fractional, 44.5px for three digits: the +
// takes the rest of the last px), so that the scroll ends at the +'s right edge, neither short of it nor past it.
const tableWidth = () => Math.ceil(geo.num + geo.total + ADD_WIDTH);
// The header's + where the columns end, to the table's right edge.
function placeAdd(add) {
  add.style.left = `${geo.num + geo.total}px`;
  add.style.width = `${tableWidth() - geo.num - geo.total}px`;
}

// ---------- the columns drawn ----------
// A table of hundreds of columns draws in each row only the columns in view and OVER px past each side (the band), and the
// frozen ones always: each cell placed where its column stands (absolute, `left` its column's place; a frozen one sticky in
// its place, the columns scrolling under it), each row and the header as wide as all of them, so that the scroll is the
// whole table's. The band moves as the table scrolls across (paint()), its cells put in and taken out at its edges, in
// their columns' order; a cell whose field is open is never taken out (kept where it stands until the field closes).
const OVER = 480; // px of columns drawn past each side of the view
// The places of the columns: `cols` (columns()), `widths` (theirs), `xs` (where each starts, from the first column's left:
// xs[n] their whole width), `num` (the row numbers' width), `frozen` (how many stand still: the first ones, up to 固定到这一列's,
// as src/shared/grid/freeze.mjs says: the database's table the same).
let geo = { cols: [], widths: [], xs: [0], num: 44, frozen: 0, total: 0 };
let band = { from: 0, to: -1 }; // the columns past the frozen ones drawn now
const cellsOf = new WeakMap(); // a drawn row's or the header's node -> Map(column's place -> its cell)
let keptOut = false; // a cell kept outside the band (its field open): the band drawn again once it closes
function measureColumns() {
  const cols = columns();
  const widths = cols.map(widthOf);
  const xs = new Array(cols.length + 1);
  xs[0] = 0;
  for (let at = 0; at < cols.length; at++) xs[at + 1] = xs[at] + widths[at];
  geo = { cols, widths, xs, num: numberWidth(), frozen: 0, total: xs[cols.length] };
  geo.frozen = frozenCount(frozenWanted(), frozenRoom());
  return geo;
}
// How many columns 固定列 asks to stand still (table.json's view.frozen: 表格设置, a column's 固定到这一列), as many as there are.
function frozenWanted() {
  if (state.mode !== "grid") return 0;
  return Math.min(geo.cols.length, Math.max(0, Math.floor(Number(state.table?.view?.frozen) || 0)));
}
// What the frozen columns are placed in: the columns' widths, the row numbers before them, the view's width.
const frozenRoom = () => ({ widths: geo.widths, lead: geo.num, room: scroll.clientWidth || innerWidth });
// Whether `count` frozen columns leave the view room for the rest (Notion's: "Insufficient space to freeze columns").
const fitsFrozen = (count) => frozenFits(count, frozenRoom());
// The band where the table is scrolled across now: the first column whose right edge is past the view's left (the frozen
// columns' right) less OVER, the last whose left edge is before its right plus OVER.
function bandNow() {
  const { xs, frozen, num } = geo;
  const count = geo.cols.length;
  if (state.mode !== "grid" || count <= frozen) return { from: count, to: count - 1 };
  const view = scroll.clientWidth || innerWidth;
  const low = scroll.scrollLeft + xs[frozen] - OVER;
  const high = scroll.scrollLeft + view - num + OVER;
  let lo = frozen;
  let hi = count - 1;
  while (lo < hi) {
    const middle = (lo + hi) >> 1;
    if (xs[middle + 1] > low) hi = middle;
    else lo = middle + 1;
  }
  const from = lo;
  lo = from;
  hi = count - 1;
  while (lo < hi) {
    const middle = (lo + hi + 1) >> 1;
    if (xs[middle] < high) lo = middle;
    else hi = middle - 1;
  }
  return { from, to: Math.max(from, lo) };
}
// The columns a row draws: the frozen ones, then the band's.
function* drawnColumns() {
  for (let at = 0; at < geo.frozen; at++) yield at;
  for (let at = Math.max(band.from, geo.frozen); at <= band.to; at++) yield at;
}
// A cell (or a header's) where its column stands: frozen, sticky at its place past the row numbers; else at its place.
function placeCell(node, at) {
  node.style.left = `${geo.num + geo.xs[at]}px`;
  const width = `${geo.xs[at + 1] - geo.xs[at]}px`;
  // A waiting cell with words typed: as wide as they are, its column's width at least (style.mjs .dv-grown).
  if (node.classList.contains("dv-grown")) {
    node.style.minWidth = width;
    node.style.width = "max-content";
  } else node.style.width = width;
  const frozen = at < geo.frozen;
  node.classList.toggle("dv-frozen", frozen);
  node.classList.toggle("dv-frozen-edge", frozen && at === geo.frozen - 1);
}
// A row's cells (or the header's) made the band's: those past it taken out (but `keep`'s), those missing made by `make(at)`
// and put in their columns' order (before `tail`: the header's +).
function syncCells(node, cells, make, keep = -1, tail = null) {
  for (const [at, cell] of cells) {
    if (at < geo.frozen || (at >= band.from && at <= band.to)) continue;
    if (at === keep) {
      keptOut = true;
      continue;
    }
    cell.remove();
    cells.delete(at);
  }
  const have = [...cells.keys()].filter((at) => at >= geo.frozen).sort((a, b) => a - b);
  let next = 0;
  for (let at = Math.max(band.from, geo.frozen); at <= band.to; at++) {
    while (next < have.length && have[next] < at) next++;
    if (have[next] === at) continue;
    const cell = make(at);
    node.insertBefore(cell, next < have.length ? cells.get(have[next]) : tail);
    cells.set(at, cell);
  }
}
// The band moved (the table scrolled across, the view resized): every row drawn and the header made its.
function moveBand(next) {
  band = next;
  keptOut = false;
  for (const [place, drawn] of drawnRows) {
    const cells = cellsOf.get(drawn.node);
    if (cells) syncCells(drawn.node, cells, (at) => gridCell(place, drawn.row, at), editing?.place === place ? editing.col : -1);
  }
  const cells = headRow && cellsOf.get(headRow);
  if (cells) syncCells(headRow, cells, (at) => head.cell(geo.cols[at], at), -1, headRow.querySelector(":scope > .dv-th-add"));
  calcFoot?.draw();
}
// The widths changed under a drag: every cell drawn and the stage at its column's place again.
function placeColumns() {
  measureColumns();
  for (const node of [headRow, ...[...drawnRows.values()].map((drawn) => drawn.node)]) {
    const cells = node && cellsOf.get(node);
    if (cells) for (const [at, cell] of cells) if (at < geo.cols.length) placeCell(cell, at);
  }
  for (const whole of stage.querySelectorAll(".dv-row > .dv-whole")) whole.style.width = `${geo.total || 400}px`;
  const add = headRow?.querySelector(":scope > .dv-th-add");
  if (add) {
    add.hidden = heldNow(); // (B4: none while the table is held read only; back as it is let go: heldGone's layout)
    placeAdd(add);
  }
  calcFoot?.draw(); // the calculation row's cells as wide as their columns now
  sizeStage();
  scroller.redraw();
}
// The stage, the spacer and each row as wide as the table (a record's list: the view's width).
function sizeStage() {
  if (state.mode === "records") {
    stage.style.width = "";
    spacer.style.width = "";
    rail.place();
    return;
  }
  const width = tableWidth();
  stage.style.width = `max(100%, ${width}px)`;
  spacer.style.width = `${width}px`;
  stage.style.setProperty("--dv-w", `${width}px`);
  rail.place(); // where the frozen columns end now (a column frozen or its width dragged changes no size the rail watches)
}

// ---------- the scroll ----------
// A row put at the end (新建一行) under the rows, while no filter or search narrows them.
const canAdd = () => !narrowed() && !shown.refused && !heldNow();
const footHeight = () => (canAdd() ? (state.mode === "records" ? LINE : ROW) : 0);
const scroller = createScroller(scroll, { rowHeight: state.mode === "records" ? LINE : ROW, head: state.mode === "records" ? 0 : HEAD, foot: footHeight(), draw: paint });
const drawnRows = new Map(); // place -> { node, row (the data drawn) }
let headRow = null;
let footRow = null;
let opened = new Set(); // records opened (their places)
const treeOpened = new Map(); // a record's place -> the paths of its tree the reader opened or closed (tree.mjs)
const sizes = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const place = Number(entry.target.dataset.place);
    if (!opened.has(place)) continue;
    scroller.extra(place, Math.max(0, Math.round(entry.target.offsetHeight) - LINE));
  }
});

function rowAtPlace(place) {
  return shown.pages.get(Math.floor(place / PAGE))?.rows[place % PAGE] ?? null;
}

function drawHead() {
  headRow?.remove();
  headRow = null;
  if (state.mode === "records") return;
  headRow = el("div", "dv-head-row");
  const num = el("div", "dv-num");
  num.style.width = `${geo.num}px`;
  headRow.append(num);
  const cells = new Map();
  cellsOf.set(headRow, cells);
  for (const at of drawnColumns()) {
    const th = head.cell(geo.cols[at], at);
    headRow.append(th);
    cells.set(at, th);
  }
  // A column named: a CSV's header a cell longer (or, with no header, one more column to type in), a JSONL's key.
  const add = el("button", "dv-th-add");
  add.type = "button";
  add.innerHTML = ICONS.plus;
  add.title = format === "csv" ? t("新建一列") : t("新建一个键");
  add.setAttribute("aria-label", add.title);
  add.hidden = heldNow();
  placeAdd(add);
  add.addEventListener("click", () => {
    if (structure?.held() || heldNow()) return;
    finishEditing();
    if (controls?.insert) controls.insert.newColumn(add, null, add);
    else addColumn(add);
  });
  headRow.append(add);
  stage.append(headRow);
}
// A column's edge dragged (the core's resize.mjs, through grid-host.mjs's setColumn: a "drag:" change each move): what is
// drawn moved in place as it goes (each cell at its column's place again: the header not drawn anew under the pointer), the
// width table.json's once it is let go (grid-host.mjs flush; `width` null: let go).
function dragWidth(prop, width) {
  dragged = width === null ? null : { key: String(prop.key), width };
  placeColumns();
}

// What the stage is laid out at: the columns and their widths (a table), the whole width (records); the row numbers'
// width apart (more rows counted, a digit more: every row's number and cell moved over where they are, a field open kept
// open in its cell, never closed and written half-typed).
let laid = "";
let laidNum = 0;
// What of a column its header and its cells show: its kind, alignment, a date's form, a number's format, a status's options.
const propSaid = (column) => {
  const prop = propOf(column);
  return [prop.type, prop.align ?? "", prop.dateForm ?? "", JSON.stringify(prop.numberFormat ?? null), (prop.options ?? []).map((option) => `${option.name}/${option.color}`).join("|"), prop.formula ?? ""].join(":");
};
// The height the calculation row stands over at the view's bottom (calc-foot.mjs: a table's, while 显示计算行 is on).
const coverHeight = () => (state.mode === "grid" && calcFoot?.shown() ? ROW : 0);
function layout() {
  // A table waits for its parts (loadParts: they draw its header and its cells), laid out as they come.
  if (state.mode === "grid" && !parts) return;
  measureColumns();
  const numWidth = geo.num;
  sizeStage();
  const key = state.mode === "records"
    ? "records"
    : `grid|${geo.frozen}|${geo.cols.map((column) => `${column.key}:${column.name}:${widthOf(column)}:${kindOf(column)}:${propSaid(column)}`).join(",")}|${JSON.stringify(state.spec.sort)}`;
  // A column's name typed in its header: the header not drawn anew under it (laid out once it is done: column-head.mjs),
  // its kind's icon as it is now; the rows drawn anew (a kind or a format chosen on its menu meanwhile shown).
  if (key !== laid && head?.naming()) {
    head.retype();
    for (const [, drawn] of drawnRows) drawn.node.remove();
    drawnRows.clear();
    band = bandNow();
    scroller.redraw();
    return;
  }
  if (key !== laid) {
    finishEditing();
    laid = key;
    laidNum = numWidth;
    for (const [, drawn] of drawnRows) drawn.node.remove();
    drawnRows.clear();
    band = bandNow();
    keptOut = false;
    drawHead();
    calcFoot?.clear();
  } else if (numWidth !== laidNum) {
    laidNum = numWidth;
    renumber();
  }
  root.style.setProperty("--num", `${numWidth}px`);
  chipsRow.hidden = !chipped();
  if (!coverHeight()) calcFoot?.remove();
  else calcFoot.draw();
  scroller.set({ foot: footHeight(), cover: coverHeight(), under: railRoom() });
  scroller.redraw();
}
// The rail come to stand or gone (rail.mjs onShow, as it is placed: after the page's first frame is laid out, the scroller
// made by then): its band kept, or given back to the rows.
function railMoved() {
  scroller.set({ under: railRoom() });
  scroller.redraw();
}
// The row numbers' column wider (or narrower): each row drawn and the header with their numbers that wide, their cells at
// their columns' places again (a field open goes with its cell), the band where the view now reaches.
function renumber() {
  for (const node of [headRow, ...[...drawnRows.values()].map((drawn) => drawn.node)]) {
    if (!node) continue;
    const num = node.querySelector(":scope > .dv-num, :scope > .dv-rec-line > .dv-num");
    if (num) num.style.width = `${geo.num}px`;
    const cells = cellsOf.get(node);
    if (cells) for (const [at, cell] of cells) if (at < geo.cols.length) placeCell(cell, at);
  }
  const add = headRow?.querySelector(":scope > .dv-th-add");
  if (add) placeAdd(add);
  if (state.mode === "grid") {
    const next = bandNow();
    if (next.from !== band.from || next.to !== band.to) moveBand(next);
  }
}

// A record's ⋯ (a JSONL's records), on its number as the pointer is over it: its menu (创建副本, 删除). A table's row has the
// table's handle (grid-control.mjs: its six dots and its ⋯).
function recordHandle(num, row, place) {
  if (!row?.h) return;
  const more = el("button", "dv-row-more");
  more.type = "button";
  more.innerHTML = ICONS.more;
  more.title = t("这一行的菜单");
  more.setAttribute("aria-label", more.title);
  more.addEventListener("mousedown", (event) => event.stopPropagation());
  more.addEventListener("click", (event) => {
    event.stopPropagation();
    recordMenu(more, row, place);
  });
  num.append(more);
}

function gridRow(place, row) {
  const node = el("div", "dv-row");
  node.dataset.place = String(place);
  const num = el("div", "dv-num");
  num.append(el("span", "dv-num-words", row ? countSaid(row.n) : ""));
  num.style.width = `${geo.num}px`;
  node.append(num);
  if (!row || isCells(row, format)) {
    // Its cells (a row not read yet: gray bars where its words will be), the band's.
    const cells = new Map();
    cellsOf.set(node, cells);
    for (const at of drawnColumns()) {
      const cell = gridCell(place, row, at);
      node.append(cell);
      cells.set(at, cell);
    }
  }
  if (!row) {
    node.classList.add("wait");
    return node;
  }
  // Its handle (its six dots and its ⋯: grid-control.mjs); a right click on it its menu (the stage's contextmenu, below).
  if (row.h) controls?.rowHandle(num, place);
  if (!isCells(row, format)) {
    const whole = el("div", "dv-whole");
    whole.style.width = `${geo.total || 400}px`;
    whole.append(...oddRow(row));
    node.append(whole);
    node.dataset.odd = row.bad ? "bad" : row.blank ? "blank" : "cut";
    if (lineEditable(row)) {
      whole.classList.add("dv-line-edit");
      whole.title = row.bad ? t("点一下按一行文字修改") : t("点一下填写这一行");
      whole.addEventListener("mousedown", (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        editLine(whole, row, place);
      });
    }
    return node;
  }
  if (row.loose) node.title = t("这一行的引号没有按 CSV 的规矩闭合，按读到的样子显示");
  return node;
}
// Row `row`'s cell in the column at `at` (row null: not read yet, a gray bar), at its column's place.
function gridCell(place, row, at) {
  const column = geo.cols[at];
  const cell = el("div", "dv-cell");
  placeCell(cell, at);
  cell.dataset.col = String(at);
  markCell(cell, place, at);
  if (!row || !column) {
    if (pendingOpen && pendingOpen.place === place && pendingOpen.col === at) waitMark(cell, pendingOpen);
    else cell.append(el("span", "dv-wait"));
    return cell;
  }
  const value = cellAt(row, column, format);
  if (value.missing) cell.classList.add("missing");
  const align = alignNow(column);
  if (align) cell.classList.add(align);
  if (cardFor && cardFor.n === row.n && String(cardFor.column.key) === String(column.key)) {
    // The card open on this cell (drawn again: the table scrolled away and back): framed, the card under it again once
    // the cell is in the page (paint's end: anchored to it).
    cell.setAttribute("data-active", "");
    cardFor.cellNode = cell;
    cardFor.drawn = true;
  }
  // Its words as its column's kind reads them (cell-kinds.mjs: a status a pill, a date as a reader reads it, a number in its
  // format, an address a link, gray where they read as nothing of the kind), else as they are.
  const prop = parts && !value.missing && wordsCell(value) ? propOf(column) : null;
  const typed = column.own !== undefined ? formulas?.view(row, column) ?? null : prop ? parts.kinds.cellView(prop, value.text) : null;
  if (typed) cell.append(typed);
  else {
    const words = el("span", "dv-words");
    const lines = value.text.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (index) words.append(el("span", "dv-nl", " ↵ "));
      words.append(document.createTextNode(line));
    });
    if (value.big) words.title = t("超过 JavaScript 能精确表示的范围，按文件里写的原样显示");
    cell.append(words);
  }
  const open = prop ? parts.kinds.openButton(prop, value.text) : null;
  if (open) cell.append(open);
  if (value.dup) {
    const dup = el("span", "dv-dup", `×${value.dup + 1}`);
    dup.title = t("这个键在这一行写了 {0} 次，点开看每一个", value.dup + 1);
    cell.append(dup);
  }
  if (format === "jsonl" && value.node && readableOf(value.node)) cell.append(readButton(() => readCell(place, at)));
  return cell;
}
// Cell (place, at) marked as the selection says (select.mjs cellClass): framed, the cell the keys are at (data-cursor), lit,
// one of a range of several or of a row picked (.in-sel).
function markCell(cell, place, at) {
  const look = selNow ? cellClass(selNow, place, at) : "";
  cell.toggleAttribute("data-cursor", look.includes("cursor"));
  cell.classList.toggle("in-sel", look.includes("in-sel"));
}
// The selection painted (the core's paint: select.mjs): every cell drawn marked as it says, those drawn later marking
// themselves (gridCell); the cell the keys are at the page's `cursor` (a field waiting for its row elsewhere given up: its
// words on a card).
function paintSelection(sel) {
  selNow = sel;
  const next = sel ? { place: sel.r1, col: sel.c1 } : null;
  if (pendingOpen && (!next || next.place !== pendingOpen.place || next.col !== pendingOpen.col)) dropWait(MOVED_AWAY());
  if (!next || !cursor || next.place !== cursor.place || next.col !== cursor.col) toEnd = false;
  cursor = next;
  for (const [place, drawn] of drawnRows) {
    const cells = cellsOf.get(drawn.node);
    if (cells) for (const [at, cell] of cells) markCell(cell, place, at);
  }
}

// Whether a cell's value is words a kind reads (a CSV's cell, a JSONL's string or number; not an object, an array, true,
// false or null, nor a key written twice).
const wordsCell = (value) => format === "csv" || (!value.dup && (value.node?.[0] === "s" || value.node?.[0] === "n"));

function recordRow(place, row, numWidth) {
  const node = el("div", "dv-rec");
  node.dataset.place = String(place);
  const line = el("div", "dv-rec-line");
  const num = el("div", "dv-num");
  num.append(el("span", "dv-num-words", row ? countSaid(row.n) : ""));
  num.style.width = `${numWidth}px`;
  line.append(num);
  node.append(line);
  if (!row) {
    line.append(el("span", "dv-wait"));
    return node;
  }
  recordHandle(num, row, place);
  line.addEventListener("contextmenu", (event) => {
    if (!row.h || event.target.closest(".dv-editor")) return;
    event.preventDefault();
    recordMenu({ left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY }, row, place);
  });
  // A bad line, an empty one, an empty object: written as a line of words (pressed: its field).
  if (!row.tree || emptyHolder(row.tree)) {
    const gap = el("span");
    gap.style.cssText = "width: 26px; flex: none;";
    if (row.tree) line.append(gap, previewOf(row.tree));
    else line.append(gap, ...oddRow(row));
    if (!row.tree) node.dataset.odd = row.bad ? "bad" : row.blank ? "blank" : "cut";
    if (lineEditable(row)) {
      line.classList.add("dv-line-edit");
      line.title = row.bad ? t("点一下按一行文字修改") : t("点一下填写这一行");
      line.addEventListener("mousedown", (event) => {
        if (event.button !== 0 || event.target.closest(".dv-row-more, .dv-editor")) return;
        event.preventDefault();
        editLine(line, row, place);
      });
    } else {
      line.style.cursor = "default";
      if (row.bad?.reason === "bytes") line.title = t("这一行不是 UTF-8 编码，Gallery 不改它");
    }
    return node;
  }
  const caret = el("button", "dv-caret");
  caret.type = "button";
  caret.innerHTML = ICONS.caret;
  caret.setAttribute("aria-label", t("展开或收起"));
  line.append(caret, previewOf(row.tree));
  const toggle = () => {
    if (opened.has(place)) {
      opened.delete(place);
      node.removeAttribute("data-open");
      node.querySelector(":scope > .dv-tree")?.remove();
      sizes.unobserve(node);
      scroller.extra(place, 0);
    } else {
      opened.add(place);
      openRecord(node, row, place);
    }
  };
  line.addEventListener("click", (event) => {
    if (getSelection()?.toString() || event.target.closest(".dv-row-more")) return;
    event.preventDefault();
    toggle();
  });
  if (opened.has(place)) openRecord(node, row, place);
  return node;
}
// A record opened: its tree, every value and key edited where it shows.
function openRecord(node, row, place) {
  node.setAttribute("data-open", "");
  if (!treeOpened.has(place)) treeOpened.set(place, new Set());
  const tree = treeOf(row.tree, { open: 1, opened: treeOpened.get(place), edit: treeEdit(row.n, []), read: readTree(row.n) });
  tree.style.paddingLeft = `calc(var(--num) + 26px)`;
  node.append(tree);
  sizes.observe(node);
}
const emptyHolder = (tree) => (tree[0] === "o" || tree[0] === "a") && tree[1].length === 0;
// A row written as a line of words: one whose words are all here (a bad line's too long are cut at 4000 characters).
// A line not UTF-8 is not: its words as shown are not its bytes (the server refuses it too, `bytes`).
const lineEditable = (row) => format === "jsonl" && Boolean(row?.h) && !row.cut && !row.rawCut && row.bad?.reason !== "bytes" && (Boolean(row.bad) || Boolean(row.blank) || (row.tree && emptyHolder(row.tree)));

// The rows drawn: those of the window (and a few past it), each where the scroll puts it; a page not here yet asked for.
function paint({ first, last, topOf, footAt }) {
  const numWidth = geo.num;
  // The columns drawn where the table is scrolled across now (a scroll across is this paint's too: scroller.mjs).
  if (state.mode === "grid") {
    const next = bandNow();
    if (next.from !== band.from || next.to !== band.to || (keptOut && editing === null)) moveBand(next);
  }
  const from = Math.max(0, first - 4);
  const to = Math.min(scroller.count - 1, last + 4);
  for (const [place, drawn] of drawnRows) {
    if ((place < from || place > to) && place !== editing?.place) {
      if (opened.has(place)) sizes.unobserve(drawn.node);
      drawn.node.remove();
      drawnRows.delete(place);
    }
  }
  for (let place = from; place <= to; place++) {
    const row = rowAtPlace(place);
    let drawn = drawnRows.get(place);
    if (!drawn || (drawn.row !== row && editing?.place !== place)) {
      if (drawn) {
        if (opened.has(place)) sizes.unobserve(drawn.node);
        drawn.node.remove();
      }
      const node = state.mode === "grid" ? gridRow(place, row) : recordRow(place, row, numWidth);
      stage.append(node);
      drawn = { node, row };
      drawnRows.set(place, drawn);
    }
    drawn.node.style.transform = `translateY(${Math.round(topOf(place))}px)`;
    drawn.node.style.top = "0";
  }
  drawFoot(footAt, numWidth);
  // The calculation row: at the view's bottom over the rows (over the sideways scrollbar's band while it stands: the
  // scroller's height), or right under the last one (新建一行's) of a short table.
  if (coverHeight()) calcFoot.place(Math.min(scroller.height - ROW, footAt + footHeight()));
  stage.classList.toggle("dv-pending", shown.key !== specKey());
  // The card's cell drawn again (it was scrolled out of what is drawn, or its row drawn anew): the card under it again.
  if (cardFor?.drawn && cardFor.cellNode?.isConnected && cardNode()?.classList.contains("dv-peek")) {
    cardFor.drawn = false;
    reanchorCard(cardFor.cellNode);
  }
  want(first, last);
  empty();
  settle();
}

// The pointer on the table (its rows' stage), handed to its parts: a header's (column-head.mjs: its arrow, its edge, its drag,
// its menu), a cell's to the controls (grid-control.mjs: selected, a range dragged, opened as 单击格子先选中 says; what the
// page draws in a cell of its own, its buttons, a field open, a row's handle, a bad line's words, its own), a right click a
// row's menu (the row selected unless the selection holds it) or a column's.
stage.addEventListener("mousedown", (event) => {
  if (state.mode !== "grid" || !controls) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.closest(".dv-head-row")) {
    if (target.closest(".th[data-head]")) head.down(event);
    return;
  }
  if (event.button !== 0 || !target.closest(".dv-row > .dv-cell")) return;
  if (target.closest(".dv-editor, .dv-edit-host, button, a, .dv-url-open")) return;
  const hit = controls.surface.at(event.clientX, event.clientY);
  pressed = hit ? { r: hit.r, c: hit.c, clientX: event.clientX, clientY: event.clientY } : null;
  if (pressed) addEventListener("mouseup", () => queueMicrotask(() => { pressed = null; }), { once: true });
  controls.press(event);
});
stage.addEventListener("dblclick", (event) => {
  if (state.mode !== "grid" || !controls || event.target.closest?.(".dv-editor, .dv-head-row, button")) return;
  if (event.target.closest?.(".dv-row > .dv-cell")) controls.control.doubleClick(event);
});
stage.addEventListener("click", (event) => {
  if (state.mode === "grid" && head && event.target.closest?.(".dv-head-row")) head.click(event);
});
stage.addEventListener("contextmenu", (event) => {
  if (state.mode !== "grid" || !controls) return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target || target.closest(".dv-editor")) return;
  if (target.closest(".dv-head-row")) return void head.context(event);
  const node = target.closest(".dv-row");
  if (!node || !rowAtPlace(Number(node.dataset.place))?.h) return;
  finishEditing();
  controls.control.rowMenu(event);
});

// 新建一行: under the last row, a row put at the end of the file.
function drawFoot(footAt, numWidth) {
  if (!canAdd()) {
    footRow?.remove();
    footRow = null;
    return;
  }
  if (!footRow) {
    footRow = el("button", "dv-new");
    footRow.type = "button";
    footRow.insertAdjacentHTML("afterbegin", ICONS.plus);
    footRow.append(document.createTextNode(t("新建一行")));
    footRow.addEventListener("click", addRow);
  }
  footRow.style.transform = `translateY(${Math.round(footAt)}px)`;
  footRow.style.height = `${state.mode === "records" ? LINE : ROW}px`;
  footRow.style.paddingLeft = `${numWidth + 2}px`;
  footRow.style.width = state.mode === "grid" ? `${numWidth + geo.total + 1}px` : "";
  if (!footRow.isConnected) stage.append(footRow);
}

let emptyNote = null;
function empty() {
  const none = scroller.count === 0 && !(shown.pending && shown.key === specKey());
  if (!none) {
    emptyNote?.remove();
    emptyNote = null;
    return;
  }
  emptyNote ??= el("div", "dv-empty");
  emptyNote.style.top = `${(state.mode === "grid" ? HEAD : 0) + footHeight() + 16}px`;
  emptyNote.textContent = shown.refused ? (shown.refused === "large" ? t("这个文件太大（超过 512 MB），不能排序") : t("这个文件超过 100 万行，不能排序")) : active() ? t("没有符合条件的行") : t("这个文件是空的");
  if (!emptyNote.isConnected) stage.append(emptyNote);
}

// ---------- reading windows ----------
const asking = new Map(); // `${key}|${gen}|${page}` -> true
let pollTimer = 0;
function want(first, last) {
  const key = specKey();
  const pages = new Set();
  for (let page = Math.floor(Math.max(0, first - 20) / PAGE); page <= Math.floor((last + 40) / PAGE); page++) pages.add(page);
  // A view not drawn yet (a sort or a filter just asked for): its first page alone, which says how many rows it has.
  if (shown.key !== key) return void ask(0, key);
  for (const page of pages) {
    if (page * PAGE >= Math.max(scroller.count, 1) && page > 0) continue;
    const kept = shown.key === key ? shown.pages.get(page) : null;
    if (kept && !(kept.partial && Date.now() - kept.at > 400)) continue;
    ask(page, key);
  }
}
async function ask(page, key) {
  const id = `${key}|${state.gen}|${page}`;
  if (asking.has(id)) return;
  asking.set(id, true);
  try {
    const params = new URLSearchParams({ doc: slug, from: String(page * PAGE), count: String(PAGE) });
    if (key !== JSON.stringify({ sort: null, filters: [], search: "" })) params.set("view", key);
    const response = await fetch(`${config.base}/__gallery/folder/rows?${params}`, { cache: "no-store" });
    const answer = await response.json();
    if (!answer?.ok) return;
    took(answer, page, key);
  } catch {
    // the server went away: the next scroll or the stream asks again
  } finally {
    asking.delete(id);
  }
}
// The file's facts an answer says (a window's, a write's): its version, how far it is read, its columns.
function learn(answer) {
  state.version = answer.version ?? state.version;
  if (answer.size !== undefined) state.size = answer.size;
  if (format === "csv") {
    if (answer.header !== undefined) state.header = answer.header ?? null;
    if (answer.hh !== undefined) state.hh = answer.hh;
    if (answer.width !== undefined) state.width = Math.max(answer.width ?? 0, state.width);
  } else if (answer.keys) {
    state.keys = answer.keys;
    state.extraKeys = state.extraKeys.filter((key) => !state.keys.includes(key));
  }
}
function took(answer, page, key) {
  if (key !== specKey()) return; // another view asked for since
  const wasEnd = scroller.atEnd();
  if (answer.gen !== state.gen) {
    // Read anew (written in the middle, another 文件格式): its rows and how far it is read start again (the stream may have
    // said how far already, before this answer came).
    state.gen = answer.gen;
    state.done = lastData?.gen === answer.gen && Boolean(lastData.done);
    // (As wide as its rows read now, as the server's count starts again: another program's write may have taken a column
    // out, none left past the header's last.)
    if (format === "csv") state.width = 0;
    wholeOnce = false;
    kinds = new Map();
    // (A write of this page's on its way may be what read it anew: a structure change's new generation, its answer to come
    // with its 撤销. The server holds each step to the bytes it left, never the page's stacks.)
    if (!writer.pending && !writer.saving) writer.forget();
    if (shown.key === key) shown.pages = new Map();
    void badMark?.check(); // (B4) which records do not read, of the file as it is now
  }
  learn(answer);
  state.done = state.done || answer.done; // within a generation: once read whole, appended lines are counted, never reading again
  state.progress = answer.progress;
  const sortWaits = Boolean(answer.pending && state.spec.sort);
  let before = scroller.count;
  if (!sortWaits) {
    if (shown.key !== key) {
      before = answer.total; // another view's rows: more of them than the one before had are no new lines of the file
      finishEditing();
      shown = { key, gen: answer.gen, total: 0, pages: new Map(), pending: false, queried: 1, refused: null, capped: null };
      opened = new Set();
      treeOpened.clear();
      scroller.clearExtras();
      kinds = new Map();
      setCursor(null); // another view: a field waiting in the one before gives its words to a card
      scroller.scrollToAt(0);
    }
    shown.pages.set(page, { rows: answer.rows.map((row) => withPending({ ...row, v: answer.version })), partial: answer.rows.length < PAGE && (answer.pending || (!active() && !answer.done)), at: Date.now() });
    shown.total = answer.total;
    if (!active()) state.fileTotal = Math.max(state.fileTotal, answer.total);
  }
  shown.pending = Boolean(answer.pending);
  shown.queried = answer.queried ?? 1;
  if (shown.key === key) {
    shown.refused = answer.refused ?? null;
    shown.capped = answer.capped ?? null;
  } else if (answer.refused) {
    shown = { key, gen: answer.gen, total: 0, pages: new Map(), pending: false, queried: 1, refused: answer.refused, capped: null };
  }
  rowsCame(before, shown.total, wasEnd);
  layout();
  drawCount();
  drawStatus();
  tellBar();
  ready();
  if (answer.pending) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      for (const kept of shown.pages.values()) kept.at = 0;
      scroller.redraw();
      if (shown.key !== specKey()) ask(0, specKey());
    }, 300);
  }
}

// ---------- the count and what is still being read ----------
// How many rows the search and the filters leave: beside the filters' chips, or in the search's field where words are looked for.
const countKnown = () => shown.key === specKey() && !(shown.pending && state.spec.sort);
const foundSaid = () => (!state.spec.search.trim() || !countKnown() ? "" : shown.total ? t("{0} 行", countSaid(shown.total)) : shown.pending ? "" : t("没有找到"));
function drawCount() {
  tellBar();
  count.replaceChildren();
  chipsRow.hidden = !chipped();
  if (!countKnown() || !narrowed()) return;
  if (!state.spec.search.trim() || shown.capped) count.textContent = t("筛选出 {0} 行", countSaid(shown.total));
  if (shown.capped) count.append(document.createTextNode(t("（只显示前 {0} 行）", countSaid(shown.capped))));
}
let following = true;
// The rows that show went from `before` to `now`: once the whole file was read, more rows of the file as it is are lines
// appended (a log): followed when the reader was at the end, else counted on the pill (有 N 行新内容).
let wholeOnce = state.done;
let ownRows = 0; // rows the reader put at the end, not someone else's lines for the pill
function rowsCame(before, now, wasEnd) {
  if (scroller.count !== now) scroller.set({ count: now });
  if (!active() && now > before && before > 0 && wholeOnce) {
    const theirs = Math.max(0, now - before - ownRows);
    ownRows = Math.max(0, ownRows - (now - before));
    if (theirs) {
      if (wasEnd && following) scroller.scrollToEnd();
      else state.newer += theirs;
    }
  }
  if (state.done) wholeOnce = true;
  followEnd();
  // Fewer rows than where the cell framed stood (taken out elsewhere, the file read anew shorter): it comes back to the
  // last row; a field waiting on a row gone gives its words to a card.
  const sel = controls?.control.selection() ?? null;
  if (sel ? Math.max(sel.r0, sel.r1) >= now : cursor && cursor.place >= now) {
    if (pendingOpen) dropWait(t("那一行已经不在文件里了，这几个字没有写进去。"));
    if (controls && sel) {
      controls.control.clamp();
      controls.control.drawn();
    } else setCursor(now > 0 ? now - 1 : null, cursor.col);
    if (cursor) scroller.reveal(cursor.place);
  }
}
function drawStatus() {
  status.className = "dv-status";
  status.replaceChildren();
  status.onclick = null;
  const spin = () => el("span", "dv-spin");
  if (shown.pending || (shown.key !== specKey() && active())) {
    const share = Math.round((shown.queried ?? 0) * 100);
    status.classList.add("on");
    status.append(spin(), document.createTextNode(state.spec.sort && !narrowed()
      ? t("正在排序… {0}%", share)
      : t("正在筛选… {0}%", share)));
    return;
  }
  if (!state.done && !active()) {
    status.classList.add("on");
    status.append(spin(), document.createTextNode(t("正在读取文件… 已读 {0} 行（{1}%）", countSaid(state.fileTotal), Math.round(state.progress * 100))));
    return;
  }
  if (state.newer > 0) {
    status.classList.add("on", "action");
    status.insertAdjacentHTML("beforeend", ICONS.newer);
    status.firstChild.style.cssText = "width: 16px; height: 16px;";
    status.append(document.createTextNode(t("有 {0} 行新内容", countSaid(state.newer))));
    status.onclick = () => {
      state.newer = 0;
      scroller.scrollToEnd();
      drawStatus();
    };
  }
}
// The reader's wheel moves the rows from under a menu (a row's ⋯, a column's): it closes, as a database's does.
scroll.addEventListener("wheel", () => {
  if (menuOpen()) closeMenu();
}, { passive: true });
scroll.addEventListener("scroll", () => {
  following = scroller.atEnd();
  if (following && state.newer) {
    state.newer = 0;
    drawStatus();
  }
}, { passive: true });

// ---------- the tools (the workbench's top bar's) ----------
// The tool whose menu or card is open (pressed again in the top bar: it closes).
let openTool = null;
// The bar as the top bar shows it: the tool whose card or menu is open now (useTool's) said so (grey, as a menu's button is while
// its menu is; 搜索 is on, blue, while its field is open: barOf).
function barWithOpen() {
  const bar = barOf();
  if (!openTool) return bar;
  return { ...bar, tools: bar.tools.map((tool) => (tool.id === openTool ? { ...tool, open: true } : tool)) };
}
function setMode(mode) {
  if (state.mode === mode) return;
  if (mode === "grid" && !parts) return void loadParts().then(() => setMode(mode), () => {});
  reader?.close();
  finishEditing();
  closeCard();
  closeMenu();
  const top = scroller.topRow();
  state.mode = mode;
  setCursor(null);
  // A record's arrow sorts nothing: a sort and filters by key are the table's; the search stays.
  if (mode === "records") state.spec = { sort: null, filters: [], search: state.spec.search };
  opened = new Set();
  treeOpened.clear();
  scroller.clearExtras();
  scroller.set({ rowHeight: mode === "records" ? LINE : ROW, head: mode === "records" ? 0 : HEAD });
  laid = "";
  remember();
  drawChips();
  layout();
  if (shown.key !== specKey()) ask(0, specKey());
  scroller.scrollToRow(top);
  drawCount();
  drawStatus();
  tellBar();
}

// A tool of the top bar pressed (`anchor`: its button, in this frame's coordinates, above its top): its menu or card at
// the frame's top under it, its right edge at the button's.
function useTool(tool, anchor) {
  const rect = anchor && ["left", "top", "right", "bottom"].every((side) => Number.isFinite(anchor[side]))
    ? { left: anchor.left, right: anchor.right, top: Math.max(anchor.top, -40), bottom: Math.max(anchor.bottom, 2), width: anchor.right - anchor.left, height: 0 }
    : { left: innerWidth - 48, right: innerWidth - 8, top: 0, bottom: 2, width: 40, height: 0 };
  if (tool === "records" || tool === "grid") return setMode(tool);
  if (openTool === tool && (menuOpen() || cardNode() || settingsUi?.isOpen())) {
    closeMenu();
    closeCard();
    settingsUi?.close();
    openTool = null;
    tellBar();
    return;
  }
  if (tool === "search") return openFind();
  reader?.close();
  finishEditing();
  window.focus();
  openTool = tool;
  const done = () => {
    if (openTool === tool) openTool = null;
    tellBar();
  };
  if (tool === "filter" && state.mode === "grid" && filters) pickColumn(rect, (column) => filters.add(column), done);
  else if (tool === "sort" && state.mode === "grid") pickColumn(rect, (column) => setSpec({ ...state.spec, sort: { col: column.key, desc: false } }), done);
  else if (tool === "settings" && state.mode === "grid" && settingsUi) settingsUi.open(rect, done);
  else openTool = null;
  tellBar();
}

// 搜索: its field stands in the top bar itself, in its button's place (the user's of 2026-12-28; the bar's `find`, drawn by the
// workbench's FindField.tsx; from 2026-12-06 to then a card of this page's floating under the button). Typed: the rows holding
// the words, 300 ms quiet; Enter goes to the table, the field and its words staying; Esc and × clear it and give the bar
// back; Ctrl+F opens it. Open as long as words narrow the rows (a page made again with words this tab kept too), so
// that nothing narrows them unseen.
let searchTimer = 0;
function openFind() {
  closeMenu();
  closeCard();
  settingsUi?.close();
  reader?.close();
  finishEditing();
  finding = { words: finding?.words ?? "", focus: Date.now() };
  window.parent.focus(); // (the field is the workbench's: a key pressed before it has the focus is none of the table's)
  tellBar();
}
function useFind({ act, words = "", back = false }) {
  const apply = () => {
    clearTimeout(searchTimer);
    const next = finding?.words ?? "";
    if (next !== state.spec.search) setSpec({ ...state.spec, search: next });
  };
  if (act === "type") {
    finding = { words: String(words), focus: finding?.focus ?? 0 };
    clearTimeout(searchTimer);
    searchTimer = setTimeout(apply, 300);
  } else if (act === "enter") apply();
  else if (act === "close") {
    finding = null;
    apply();
  }
  tellBar();
  if (act === "enter" || (act === "close" && back)) {
    window.focus();
    focusTable();
  }
}
addEventListener("keydown", (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f" || window.parent === window) return;
  event.preventDefault();
  event.stopPropagation();
  openFind();
}, true);

/** A column chosen from a menu (the top bar's 筛选 and 排序). */
function pickColumn(anchor, then, done) {
  const items = columns().map((column) => ({ label: column.name, icon: kindIcon(column), run: () => then(column) }));
  if (!items.length) items.push({ label: t("还没有列"), disabled: true, run() {} });
  openMenu(anchor, items, { label: t("选择列"), align: "end", onClose: done, search: items.length > 8 ? { placeholder: t("搜索列…"), filter: (words) => items.filter((item) => item.label.toLowerCase().includes(words.toLowerCase())) } : undefined });
}

// 固定列 (表格设置, a column's 固定到这一列 and 取消固定): how many columns stand still, table.json's (every tab's, the next
// time too); the table laid out again, the cell framed brought into view.
function setFrozen(count) {
  patchView({ frozen: count });
  grid?.write({ view: { frozen: count } });
  if (cursor) revealColumn(cursor.col);
}
// Table.json's view as the page has it changed at once (its answer, the stream, say it again).
function patchView(view) {
  state.table = { ...(state.table ?? { rev: 0, columns: [] }), view: { ...(state.table?.view ?? {}), ...view } };
  layout();
}
// Table.json's column `id` changed at once (a field null taken off), as the core's menus change it (grid-host.mjs).
function patchColumn(id, set) {
  if (!state.table) return;
  const before = readingKey();
  state.table = { ...state.table, columns: state.table.columns.map((each) => {
    if (each.id !== id) return each;
    const next = { ...each, ...set };
    for (const [field, value] of Object.entries(set)) if (value === null) delete next[field];
    return next;
  }) };
  props = null;
  kinds = new Map();
  layout();
  if (active() && readingKey() !== before) refresh(true);
}
// A JSONL's key put in from the table that table.json now keeps a column of (a value typed in it): the columns' order as they
// show written (table.json's `order`: the key stays where it was put, every tab's, the next time too).
// A key put in from the table whose first value is written (a line of `rows` has it now): its column made in table.json, of
// the kind chosen for it (the table's answer then settles where it stands: settleAnchors).
function anchorsWritten(rows) {
  if (format !== "jsonl" || !anchors.size || !grid) return;
  const kept = new Set((state.table?.columns ?? []).map((each) => each.key));
  for (const row of rows ?? []) {
    if (row?.tree?.[0] !== "o") continue;
    for (const [key] of row.tree[1]) {
      const anchor = anchors.get(key);
      if (!anchor || kept.has(key) || anchor.asked) continue;
      anchor.asked = true;
      grid.write({ column: { key }, set: { type: anchor.type ?? "text" } });
    }
  }
}
function settleAnchors() {
  if (format !== "jsonl" || !anchors.size || !grid) return;
  const ids = new Map((state.table?.columns ?? []).map((each) => [each.key, each.id]));
  const kept = [...anchors.keys()].filter((key) => ids.has(key));
  if (!kept.length) return;
  const order = jsonlKeys().map((key) => ids.get(key)).filter(Boolean);
  for (const key of kept) anchors.delete(key);
  state.table = { ...state.table, order };
  grid.write({ order });
}
// Table.json as the server says it now (an answer of the core's, the stream): the table drawn as it says.
function takeTable(table) {
  const before = readingKey();
  state.table = table;
  props = null;
  kinds = new Map();
  settleAnchors();
  layout();
  grid?.refresh();
  calcFoot?.redrawCells();
  if (active() && readingKey() !== before) refresh(true);
}

// (Of a search's alone, only that not every row it found is shown.)
const chipped = () => Boolean(state.spec.sort || state.spec.filters.length || (state.spec.search.trim() && countKnown() && shown.capped));
function drawChips() {
  chips.replaceChildren();
  chipsRow.hidden = !chipped();
  const all = allColumns();
  const typeAt = (key) => {
    const column = all.find((each) => String(each.key) === String(key));
    return column ? typeOf(column) ?? "text" : "text";
  };
  const nameOf = (key) => all.find((column) => String(column.key) === String(key))?.name ?? (format === "csv" ? t("列 {0}", Number(key) + 1) : String(key));
  if (state.spec.sort) {
    const chip = el("button", "dv-chip");
    chip.type = "button";
    chip.dataset.chip = "sort";
    chip.insertAdjacentHTML("afterbegin", ICONS[state.spec.sort.desc ? "down" : "up"]);
    chip.append(el("span", "dv-chip-text", nameOf(state.spec.sort.col)));
    chip.title = state.spec.sort.desc ? t("按「{0}」降序", nameOf(state.spec.sort.col)) : t("按「{0}」升序", nameOf(state.spec.sort.col));
    chip.addEventListener("click", toggleOf(chip, () => openMenu(chip, [
      { label: t("升序"), icon: ICONS.up, checked: !state.spec.sort.desc, run: () => setSpec({ ...state.spec, sort: { ...state.spec.sort, desc: false } }) },
      { label: t("降序"), icon: ICONS.down, checked: state.spec.sort.desc, run: () => setSpec({ ...state.spec, sort: { ...state.spec.sort, desc: true } }) },
      { separator: true },
      { label: t("删除排序"), icon: ICONS.trash, danger: true, run: () => setSpec({ ...state.spec, sort: null }) },
    ], { label: t("排序") })));
    chips.append(chip);
  }
  state.spec.filters.forEach((filter, at) => {
    const chip = el("button", "dv-chip");
    chip.type = "button";
    chip.dataset.chip = "filter";
    chip.insertAdjacentHTML("afterbegin", ICONS.filter);
    const words = el("span", "dv-chip-text");
    words.append(el("b", "", nameOf(filter.col)), document.createTextNode(`：${opSaid(filter.op, typeAt(filter.col))}${takesValue(filter.op) ? ` ${filter.value}` : ""}`));
    chip.append(words);
    chip.addEventListener("click", toggleOf(chip, () => filters?.open(chip, at)));
    chips.append(chip);
  });
}
const toggleOf = (button, open) => (event) => {
  if (button.getAttribute("aria-expanded") === "true") {
    closeMenu();
    closeCard();
    return;
  }
  open(event);
};

// ---------- a filter's card: filter-card.mjs ----------

// ---------- a CSV's 文件格式 ----------
async function setDialect(dialect) {
  try {
    const response = await fetch(`${config.base}/__gallery/folder/table-dialect`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token },
      body: JSON.stringify({ slug, dialect }),
    });
    const answer = await response.json();
    if (!answer?.ok) return;
    finishEditing();
    state.dialect = answer.dialect;
    state.detected = answer.detected;
    state.gen = answer.gen;
    state.version = answer.version;
    state.widths = new Map();
    if (answer.table !== undefined) state.table = answer.table;
    props = null;
    grid?.close();
    state.header = null;
    state.hh = null;
    state.width = 0;
    state.extraWidth = 0;
    kinds = new Map();
    setCursor(null);
    writer.forget();
    // its columns are others now: a sort or a filter by them goes
    state.spec = { sort: null, filters: [], search: state.spec.search };
    shown = { key: "", gen: answer.gen, total: shown.total, pages: new Map(), pending: false, queried: 1, refused: null, capped: null };
    remember();
    drawChips();
    tellBar();
    laid = "";
    ask(0, specKey());
  } catch {}
}
// (Its menu: 表格设置 › 文件格式, table-settings.mjs.)

// ---------- editing (docs/folders.md "Writing a data file") ----------
// The cell the keys stand on (framed): { place, col } in what shows; the field open in a cell: { place, col, finish }.
let cursor = null;
let editing = null;
// Edits on their way, by row number: drawn over each answer that comes before them, so that a row shows what was typed,
// while the row there is still the record the edit was made on (its hash, carried on through this page's own answers).
const pendingEdits = new Map(); // n -> [{ id, base, change(row) -> row }]
let editIds = 0;
// What this page's own writes left: a row's hash before (by its number) -> after, the file's version before -> after. An
// edit names the record its field opened on by the hash the page saw then, carried on through these alone; never by a
// row read again since (another program's write: that row may be another record at the same number).
const ownHashes = new Map(); // `${n}|${hash}` -> hash
const ownVersions = new Map(); // version -> version
const carried = (n, h) => {
  let at = h;
  for (let step = 0; step < 64 && typeof at === "string" && ownHashes.has(`${n}|${at}`); step++) at = ownHashes.get(`${n}|${at}`);
  return at;
};
const carriedVersion = (version) => {
  let at = version;
  for (let step = 0; step < 64 && ownVersions.has(at); step++) at = ownVersions.get(at);
  return at;
};

// What a field (a cell's, a line's, a card's, a tree's, a row's menu) opened on: the record as the page saw it then (its
// number, its bytes' hash), the rows beside it ("" where not known: a sorted view's neighbours not read), the file's version
// and generation; the rows of its bytes the page holds near it and a CSV row's cells as seen (`twins`, `orig`: model.mjs
// alikeOf). Every edit made through it names its record so (the server's locate: the rows moved, changed in place,
// several alike).
function openedOn(row) {
  const n = row.n;
  // The version the row was read at (`v`, stamped as it came: took(), the first window, a write's answer), never the
  // version the page knows now: an answer of another tab's may have told a newer one before this row was read again.
  return { n, h: row.h ?? "", prev: hashOfRow(n - 1), next: hashOfRow(n + 1), version: row.v ?? state.version, gen: state.gen, ...alikeOf(heldRows(), sameVersion, format)(row) };
}
// Every row of the pages kept.
function* heldRows() {
  for (const kept of shown.pages.values()) yield* kept.rows;
}
function hashOfRow(n) {
  if (n === 0) return format === "csv" && state.dialect?.header ? state.hh ?? "" : "";
  return rowNumbered(n)?.h ?? "";
}
// The keys on the way to `path` in row `row`'s tree (shared/json-tree.mjs keysAt: a key's name and how many before it of
// that name, an item's place): what a JSONL value's edit names besides its places.
const keysOfPath = (row, path) => keysAt(row?.tree, path) ?? [];
// The path the keys `keys` lead to in `tree` (each object's entry of that name, the one of that count; each array's item),
// or null: where a value the reader keeps (保留我的) stands in the file's line as it is now.
function pathOfKeys(tree, keys) {
  const path = [];
  let here = tree;
  for (const step of keys ?? []) {
    if (Array.isArray(step) && here?.[0] === "o") {
      let seen = -1;
      const at = here[1].findIndex(([key]) => key === step[0] && ++seen === step[1]);
      if (at < 0) return null;
      path.push(at);
      here = here[1][at][1];
    } else if (typeof step === "number" && here?.[0] === "a" && here[1][step] !== undefined) {
      path.push(step);
      here = here[1][step];
    } else return null;
  }
  return path;
}

const conflicts = createConflicts({
  // 保留我的: the reader's words written over the record the card shows (the file's row now, by its hash): a cell by its
  // column, a JSONL value or key where its keys lead in that line, a line whole.
  keepMine: (entry) => {
    const theirs = entry.theirs;
    if (!theirs?.h) return refresh();
    const ctx = { n: theirs.n, h: theirs.h, prev: "", next: "", gen: state.gen };
    const { request, ...op } = entry.op; // an edit of its own (its own id)
    if (entry.column && isCells(theirs, format)) return writeCell(ctx, theirs, entry.column, String(op.words ?? ""));
    if (op.kind === "line") return send({ kind: "line", ...ctx, words: op.words }, null, { n: theirs.n });
    if (format === "jsonl" && Array.isArray(op.keys)) {
      const path = pathOfKeys(theirs.tree, op.keys);
      if (!path) return session?.notice({ text: t("这一处在文件里已经不在原来的地方，没法保留你的版本"), tone: "error" });
      return writeValue(ctx, theirs, path, String(op.words ?? ""), op.kind === "key" ? "key" : "cell");
    }
    writer.edit({ ...op, ...ctx }, { prepare: prepareOp, where: entry.where });
  },
  useTheirs: () => refresh(),
  // 再试一次 (a write that did not get through: the file held by another program, the server away): the same edit again.
  retry: (entry) => (entry.way ? writer.again(entry.way, entry.back) : structure?.resend(entry.op) || writer.edit(entry.op, { prepare: prepareOp, where: entry.where })),
  onChange: () => session?.update(),
});

// The rows that show holding row number `n` (sorted or filtered: anywhere), each with where it stands.
function rowsNumbered(n) {
  const found = [];
  for (const [page, kept] of shown.pages) kept.rows.forEach((row, at) => {
    if (row?.n === n) found.push({ kept, at, place: page * PAGE + at, row });
  });
  return found;
}
const rowNumbered = (n) => rowsNumbered(n)[0]?.row ?? null;
// Row `row` with the edits still on its record on their way drawn over it.
function withPending(row) {
  const list = row ? pendingEdits.get(row.n) : null;
  return list?.length ? list.reduce((made, each) => (made.h === carried(row.n, each.base) ? each.change(made) : made), row) : row;
}
// Row number `n`'s data replaced (an answer, an edit typed): every place it shows drawn again.
function putRow(n, next) {
  for (const { kept, at } of rowsNumbered(n)) kept.rows[at] = next;
  scroller.redraw();
}
// An op as it goes, its turn come: the hashes and the version its field opened on carried on through this page's writes
// answered since.
function prepareOp(op) {
  if (op.kind === "insert" && op.n === undefined) return op; // after the last: no row named
  const own = structure?.prepare(op); // a column's, a key's, an option's, rows moved or taken out together
  if (own) return own;
  if (op.kind === "paste") return paste.prepare(op);
  const n = op.kind === "column" ? 0 : op.n;
  return { ...op, h: carried(n, op.h), prev: carried(n - 1, op.prev), next: carried(n + 1, op.next), ...(op.version === undefined ? {} : { version: carriedVersion(op.version) }) };
}

// A cell's words typed in a field opened on `ctx` (openedOn) over row `row` (as it was then): written.
function writeCell(ctx, row, column, words, where = null) {
  const value = cellAt(row, column, format);
  let op;
  let change;
  if (format === "csv") {
    if (value.missing ? words === "" : words === value.text) return;
    op = { kind: "cell", ...ctx, col: column.key, words, seen: value.missing ? null : value.text };
    change = (made) => {
      const cells = made.cells.slice();
      while (cells.length <= column.key) cells.push("");
      cells[column.key] = words;
      return { ...made, cells };
    };
  } else {
    const at = row.tree?.[0] === "o" ? row.tree[1].findIndex(([key]) => key === column.key) : -1;
    if (at < 0) {
      if (words === "") return;
      op = { kind: "cell", ...ctx, path: [], keys: [], add: column.key, words, seen: null };
      change = (made) => (made.tree?.[0] === "o" ? { ...made, tree: ["o", [...made.tree[1], [column.key, typedNode(words, null)]]] } : made);
    } else {
      if (editWords(row.tree[1][at][1]) === words) return;
      op = { kind: "cell", ...ctx, path: [at], keys: keysOfPath(row, [at]), words, seen: editWords(row.tree[1][at][1]) };
      change = (made) => setAt(made, [at], (node) => typedNode(words, node));
    }
  }
  send(op, change, where ?? { n: ctx.n, col: columns().findIndex((each) => String(each.key) === String(column.key)) });
}
// A JSONL value's words (`kind` "cell") or a key ("key") at `path` of row `row` typed in a field opened on `ctx`.
function writeValue(ctx, row, path, words, kind) {
  const keys = keysOfPath(row, path);
  if (kind === "key") {
    if (keys.at(-1)?.[0] === words) return;
    send({ kind: "key", ...ctx, path, keys, words, seen: keys.at(-1)?.[0] ?? null }, (made) => renameAt(made, path, words), { n: ctx.n, path });
    return;
  }
  const node = nodeAt(row.tree, path);
  if (node && editWords(node) === words) return;
  send({ kind: "cell", ...ctx, path, keys, words, seen: node ? editWords(node) : null }, (made) => setAt(made, path, (each) => typedNode(words, each)), { n: ctx.n, path });
}
// Row `row` with the value at `path` of its tree made by `make(node)` (a new tree; the rest shared).
function setAt(row, path, make) {
  const copy = (node, steps) => {
    if (!steps.length) return make(node);
    const [step, ...rest] = steps;
    if (node[0] === "o") return ["o", node[1].map((entry, at) => (at === step ? [entry[0], copy(entry[1], rest)] : entry))];
    if (node[0] === "a") return ["a", node[1].map((item, at) => (at === step ? copy(item, rest) : item))];
    return node;
  };
  return row.tree ? { ...row, tree: copy(row.tree, path) } : row;
}
function renameAt(row, path, words) {
  const copy = (node, steps) => {
    const [step, ...rest] = steps;
    if (node[0] === "o") return ["o", node[1].map((entry, at) => (at === step ? (rest.length ? [entry[0], copy(entry[1], rest)] : [words, entry[1]]) : entry))];
    if (node[0] === "a") return ["a", node[1].map((item, at) => (at === step ? copy(item, rest) : item))];
    return node;
  };
  return row.tree ? { ...row, tree: copy(row.tree, path) } : row;
}
// One edit: drawn at once while the row at its number is still its record (change), sent in its turn; its answer draws
// the row as the file reads now.
function send(op, change, where) {
  const id = ++editIds;
  if (change && op.n) {
    const list = pendingEdits.get(op.n) ?? [];
    list.push({ id, base: op.h, change });
    pendingEdits.set(op.n, list);
    const row = rowNumbered(op.n);
    if (row && row.h === carried(op.n, op.h)) putRow(op.n, change(row));
  }
  writer.edit(op, { prepare: prepareOp, where, then: () => dropPending(op.n, id) });
  session?.update();
}
function dropPending(n, id) {
  const list = pendingEdits.get(n);
  if (!list) return;
  const left = list.filter((each) => each.id !== id);
  if (left.length) pendingEdits.set(n, left);
  else pendingEdits.delete(n);
}

// A tree's edits (a record opened, a cell's card): a value's words, a key renamed, by their paths in row `n`'s line; what
// the field opened on (openedOn) taken as it opens. In 记录 the record's row is held as it is while the field is open
// (drawn again once it closes).
function treeEdit(n, base) {
  return {
    path: base,
    field: (node, { text, multi, path, at, shown, then }) => {
      const row = rowNumbered(n);
      const ctx = row ? openedOn(row) : null;
      const place = state.mode === "records" ? rowsNumbered(n)[0]?.place : undefined;
      const field = valueField(node, { text, multi, at, shown, onDone: ({ words, cancelled }) => {
        if (editing?.field === field) {
          editing = null;
          scroller.redraw();
        }
        if (!cancelled && words !== text && ctx) then(words, { ctx, row });
      } });
      if (place !== undefined) editing = { place, col: -2, field, finish: (how) => field.finish(how) };
    },
    value: (path, words, opened) => opened && writeValue(opened.ctx, opened.row, path, words, "cell"),
    key: (path, words, opened) => opened && writeValue(opened.ctx, opened.row, path, words, "key"),
  };
}

// Cell (place, col) opened by the table's controls (grid-control.mjs: a second press on it, or the first where 单击格子先选中
// is off; Enter, F2, a key typed, an input method's word: `init`), the cell the keys are at. Opened by a press: its field in
// it, the caret where it was pressed, or, for words that do not fit or a JSONL's object or array, its card. Else as the keys
// open it (openCursor: a row not read yet waited for). A CSV row whose quotes break RFC 4180 is shown as read, never written
// (said); none while the file is rewritten (structure.mjs: 正在改写文件).
let pressed = null; // the press the controls take as it is let go: { r, c, clientX, clientY }
function openAt(place, col, init = null) {
  const press = pressed && pressed.r === place && pressed.c === col ? pressed : null;
  pressed = null;
  if (!cursor || cursor.place !== place || cursor.col !== col) setCursor(place, col);
  if (structure?.held()) return;
  if (!press || init !== null) return openCursor(init);
  const row = rowAtPlace(place);
  const column = columns()[col];
  const cell = cellNodeAt(place, col);
  if (!row || !column || !cell || !isCells(row, format)) return;
  if (column.own !== undefined) return void ownCells(); // (a formula column's: never edited)
  if (!writable(row)) return;
  // Half under the frozen columns or past the view's edge: brought out whole (its field, its card under it, where seen).
  const caret = caretAt(cell, press);
  revealColumn(col);
  if (needsCard(cell, row, column)) return cardCell(cell, row, column);
  editCell(cell, place, col, { caret });
}
// A formula column's cell asked to be written (a key typed, Enter, F2, Delete, a paste): never; said where its formula is.
const ownCells = () => session?.notice({ text: t("公式列的格子不能改；改公式在这一列的菜单里"), tone: "info" });
// Whether row `row` can be written: no row cut (past 1 MB), none of a CSV whose quotes break RFC 4180 (said, whichever
// way it was asked for: pressed, a key typed, Enter, F2, Delete, a field that waited for it).
function writable(row) {
  if (!row) return false;
  if (heldNow()) {
    session?.notice({ text: held.words(), tone: "info" });
    return false;
  }
  if (!row.h) {
    session?.notice({ text: refusedSaid("large"), tone: "info" });
    return false;
  }
  if (row.odd) {
    session?.notice({ text: t("这一行的引号不合 CSV 的规矩，Gallery 按读到的样子显示，不改它"), tone: "info" });
    return false;
  }
  return true;
}
// Whether a cell's value is edited on its card: words cut by the cell's width or of more than a line, an object or an
// array, a key written twice, a string past what a cell shows.
function needsCard(cell, row, column) {
  const value = cellAt(row, column, format);
  if (format === "jsonl" && (value.kind === "object" || value.kind === "array" || value.dup)) return true;
  if (/[\r\n]/.test(value.text)) return true;
  if (format === "jsonl" && value.node?.[0] === "s" && value.node[1].length > 2000) return true;
  const words = cell.querySelector(".dv-words");
  return Boolean(words) && words.scrollWidth > words.clientWidth + 1;
}
// Where in a cell's words a press at the pointer is (a character's place), or null.
function caretAt(cell, event) {
  if (!event) return null;
  const words = cell.querySelector(".dv-words");
  if (!words) return null;
  const position = document.caretPositionFromPoint?.(event.clientX, event.clientY);
  const node = position?.offsetNode ?? document.caretRangeFromPoint?.(event.clientX, event.clientY)?.startContainer;
  const offset = position?.offset ?? document.caretRangeFromPoint?.(event.clientX, event.clientY)?.startOffset;
  if (!node || !words.contains(node) || node.nodeType !== Node.TEXT_NODE) return null;
  return offset ?? null;
}
// The field in cell (place, col): its words as the file has them; `init`: the key typed that opened it. What it opened on
// (openedOn) taken now, the write naming that record whatever the rows read since say.
function editCell(cell, place, col, { caret = null, init = null } = {}) {
  const row = rowAtPlace(place);
  const column = columns()[col];
  if (!row || !column || !cell) return;
  toEnd = false; // a field open: the cell sent to the end stays (the rows counted on never move it from under the words)
  const ctx = openedOn(row);
  const value = cellAt(row, column, format);
  const text = format === "jsonl" && value.node ? editWords(value.node) : value.text;
  const prop = propOf(column);
  // A status's cell: its options under it; a date's: its month (the core's editors: cell-kinds.mjs). What is chosen
  // written as typed words are (an option's name, a day as the column writes its days).
  if (parts?.kinds.coreEdits(prop) && (value.missing || wordsCell(value))) {
    cell.classList.add("editing");
    const editor = parts.kinds.openCellEditor(grid.host, {
      cell,
      prop,
      words: value.missing ? "" : value.text,
      init: init ?? undefined,
      write: (words) => writeCell(ctx, row, column, words),
      addOption: (option) => grid.host.setColumn(prop.id, (now) => ({ options: [...(now.options ?? []), option] })),
      onDone: (move) => {
        cell.classList.remove("editing");
        if (editing?.field === editor) editing = null;
        scroller.redraw();
        if (move) controls?.control.after(move);
        else if (!document.activeElement || document.activeElement === document.body) focusTable();
      },
    });
    editing = { place, col, field: editor, finish: (how) => editor.finish(how), key: (desc) => editor.key(desc) };
    return;
  }
  cell.classList.add("editing");
  const align = alignNow(column);
  const field = cellField(cell, { text, right: align === "al-right", caret, init, onDone: ({ words, cancelled, move, card, caret: at }) => {
    cell.classList.remove("editing");
    if (editing?.field === field) editing = null;
    scroller.redraw(); // its row drawn as it is now (kept as it was while the field was open)
    // Shift+Enter: the words on the card, its field focused at once (the next key typed is its).
    if (card) return cardCell(cell, row, column, { text: words, caret: at, ctx, now: true });
    if (!cancelled && words !== text) writeCell(ctx, row, column, words);
    if (move) controls?.control.after(move);
    else if (document.activeElement === document.body) focusTable();
  } });
  if (align === "al-center") field.area.classList.add("center");
  editing = { place, col, field, finish: (how) => field.finish(how), key: (desc) => field.key(desc) };
}
function finishEditing() {
  editing?.finish?.();
  editing = null;
}

// A row written as a line of words (a JSONL's bad line, an empty one, an empty object): its field over the line.
function editLine(host, row, place) {
  finishEditing();
  const ctx = openedOn(row);
  const text = row.blank ? "" : row.tree ? previewText(row.tree) : row.raw ?? "";
  host.classList.add("editing");
  const field = cellField(host, { text, onDone: ({ words, cancelled }) => {
    host.classList.remove("editing");
    if (editing?.field === field) editing = null;
    scroller.redraw();
    if (!cancelled && words !== text) send({ kind: "line", ...ctx, words }, null, { n: row.n });
    focusTable();
  } });
  field.area.classList.add("mono");
  editing = { place, col: -1, field, finish: (how) => field.finish(how) };
}
const previewText = (tree) => (tree[0] === "o" ? "{}" : "[]");

// ---------- 展开阅读: a long string or a dialogue in the reading panel (long-text.mjs) ----------
// The panel is loaded the first time one opens (the page's first rows come without it). It shows a copy of the value as the
// page has it, writes nothing; 修改 hands the value back to where it is edited (its tree line, its cell's card).
let reader = null;
const reading = () => Boolean(reader?.isOpen);
async function readWords({ title, node, edit = null, row = null }) {
  finishEditing();
  closeCard();
  closeMenu();
  if (!reader) {
    const { createReader } = await import("./long-text.mjs");
    reader ??= createReader({ base: config.base, slug, token: config.token, onClose: () => focusTable() });
  }
  reader.open({ title, node, edit, record: row ? () => raw.copyRows([row]) : null });
}
// The button of a table's cell, at its right edge while the pointer is over it.
function readButton(press) {
  const button = el("button", "dv-read");
  button.type = "button";
  button.innerHTML = ICONS.expand;
  button.title = t("展开阅读");
  button.setAttribute("aria-label", button.title);
  button.addEventListener("mousedown", (event) => event.stopPropagation());
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    press();
  });
  return button;
}
// The cell (place, col) of the table read: its value as the page has it now; 修改 opens its card.
function readCell(place, col) {
  const row = rowAtPlace(place);
  const column = columns()[col];
  if (!row || !column || !isCells(row, format)) return;
  const node = cellAt(row, column, format).node;
  if (!readableOf(node)) return;
  readWords({ title: `${column.name} · ${t("第 {0} 行", countSaid(row.n))}`, node, row, edit: row.h ? () => {
    const found = rowsNumbered(row.n)[0];
    const at = columns().findIndex((each) => String(each.key) === String(column.key));
    const cell = found && at >= 0 ? cellNodeAt(found.place, at) : null;
    if (cell && writable(found.row)) cardCell(cell, found.row, column);
  } : null });
}
// The keys on the way to `path` of a record's tree, as a person writes them: messages[1].content.
function pathSaid(tree, path) {
  const steps = keysAt(tree, path) ?? [];
  return steps.map((step, at) => (Array.isArray(step) ? (at ? `.${step[0]}` : step[0] || t("（空的键）")) : `[${step}]`)).join("");
}
// What a tree's value of record `n` does when its 展开阅读 is pressed (a record's, a card's: `again()` opens the card again).
function readTree(n, again = null) {
  return (node, { path, press }) => {
    const row = rowNumbered(n);
    const words = row ? pathSaid(row.tree, path) : "";
    const title = `${t("第 {0} 行", countSaid(n))}${words ? ` · ${words}` : ""}`;
    readWords({ title, node, row, edit: row?.h && (press || again) ? () => {
      if (!press?.()) again?.();
    } : null });
  };
}

// ---------- a cell's card: its whole value, edited there ----------
let cardFor = null; // { n, column, opened }: the card open, drawn again when its row changes
// `now`: opened by a key (Enter, F2, a key typed, Shift+Enter in a cell's field, a field that waited): its words' field
// focused at once, so that the keys typed next are its (never the table's, opening the card again).
function cardCell(cellNode, row, column, { text = null, caret = null, ctx = null, now = false } = {}) {
  for (const each of stage.querySelectorAll(".dv-cell[data-active]")) each.removeAttribute("data-active");
  cellNode.setAttribute("data-active", "");
  const opened = new Set();
  cardFor = { n: row.n, column, opened, cellNode };
  let fieldDone = null;
  openCard(cellNode, (card) => {
    card.classList.add("dv-peek");
    fillCard(card, row, column, { text, caret, now, opened, ctx: ctx ?? openedOn(row), setDone: (finish) => { fieldDone = finish; } });
  }, { onClose: () => {
    (cardFor?.cellNode ?? cellNode).removeAttribute("data-active");
    (cardFor?.cellNode ?? cellNode).removeAttribute("aria-expanded");
    fieldDone?.({});
    cardFor = null;
    cardArea = null;
  } });
}
function fillCard(card, row, column, { text = null, caret = null, now = false, opened, ctx, setDone }) {
  cardArea = null;
  card.replaceChildren();
  const top = el("div", "dv-card-row");
  top.append(el("span", "dv-card-title", `${column.name} · ${t("第 {0} 行", countSaid(row.n))}`));
  const copy = el("button", "dv-tool icon dv-copy");
  copy.type = "button";
  copy.title = t("复制");
  copy.setAttribute("aria-label", t("复制"));
  copy.innerHTML = ICONS.copy;
  const cell = cellAt(row, column, format);
  // 展开阅读 of the cell's value (a long string, a dialogue), over the card: shut, it comes back by 修改.
  const again = () => {
    const found = rowsNumbered(row.n)[0];
    const place = found?.place;
    const node = place === undefined ? null : cellNodeAt(place, columns().findIndex((each) => String(each.key) === String(column.key)));
    if (node && writable(found.row)) cardCell(node, found.row, column);
  };
  if (format === "jsonl" && cell.node && readableOf(cell.node)) {
    const read = el("button", "dv-tool icon dv-read-open");
    read.type = "button";
    read.title = t("展开阅读");
    read.setAttribute("aria-label", read.title);
    read.innerHTML = ICONS.expand;
    read.addEventListener("click", () => readWords({ title: `${column.name} · ${t("第 {0} 行", countSaid(row.n))}`, node: cell.node, row, edit: row.h ? again : null }));
    top.append(read);
  }
  top.append(copy);
  card.append(top);
  let copied = cell.text;
  if (format === "jsonl" && row.tree?.[0] === "o") {
    const places = row.tree[1].map(([key], at) => (key === column.key ? at : -1)).filter((at) => at >= 0);
    copied = places.map((at) => cellOf(row.tree[1][at][1], Infinity)).join("\n");
    if (!places.length) {
      // A key this row has not: typed here, it is put in the row.
      const field = areaField(card, { text: text ?? "", caret, now, onDone: ({ words, cancelled, close }) => {
        if (!cancelled && words !== "") writeCell(ctx, row, column, words);
        if (close) closeCard();
      } });
      setDone(field.finish);
      cardArea = field;
    }
    places.forEach((at, index) => {
      if (places.length > 1) card.append(el("div", "dv-card-title", t("第 {0} 次", index + 1)));
      const value = row.tree[1][at][1];
      if (value[0] === "o" || value[0] === "a") card.append(treeOf(value, { open: 2, opened, edit: treeEdit(row.n, [at]), read: readTree(row.n, again) }));
      else if (places.length > 1) card.append(treeOf(value, { edit: treeEdit(row.n, [at]), read: readTree(row.n, again) }));
      else {
        const field = areaField(card, { text: text ?? editWords(value), caret, now, onDone: ({ words, cancelled, close }) => {
          if (!cancelled && words !== editWords(value)) writeValue(ctx, row, [at], words, "cell");
          if (close) closeCard();
        } });
        setDone(field.finish);
        cardArea = field;
      }
    });
  } else {
    const field = areaField(card, { text: text ?? cell.text, caret, now, onDone: ({ words, cancelled, close }) => {
      if (!cancelled && words !== cell.text) writeCell(ctx, row, column, words);
      if (close) closeCard();
    } });
    setDone(field.finish);
    cardArea = field;
  }
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(copied);
      copy.title = t("已复制");
    } catch {}
  });
}
// The card's row changed (an answer): a tree on it drawn again as it is now, its opened paths kept.
function redrawCard() {
  const card = cardNode();
  if (!cardFor || !card?.classList.contains("dv-peek") || card.querySelector(".dv-area, .dv-value-field")) return;
  const found = rowsNumbered(cardFor.n)[0];
  if (!found) return;
  fillCard(card, found.row, cardFor.column, { opened: cardFor.opened, ctx: openedOn(found.row), setDone: () => {} });
  // The row was drawn again: the card stands under its cell as drawn now.
  const col = columns().findIndex((column) => String(column.key) === String(cardFor.column.key));
  requestAnimationFrame(() => {
    const cell = cellNodeAt(found.place, col);
    if (!cell || !cardFor) return placeCard();
    cell.setAttribute("data-active", "");
    cardFor.cellNode = cell;
    reanchorCard(cell);
  });
}

// ---------- the cell the keys stand on ----------
// The keys move it in what shows (a sorted or filtered view's order: its places), past the rows read so far (MF-13): the
// table scrolls there, a window of rows asked for, the cell framed as soon as its row is drawn (a gray row while it comes).
// ↑ ↓ ← → a cell, Ctrl (⌘) with them to the edge; Tab, Shift+Tab beside; PageDown, PageUp a screen of rows (the table
// scrolled by as many, the cell where it stood on the screen); Home, End the row's first and last column; Ctrl+Home,
// Ctrl+End the table's first and last cell. Ctrl+↓ or Ctrl+End while the file's rows are still being counted (its index, a
// filter's scan): the last row counted, and the cell goes on down to the last as more come, until all are (`toEnd`; a
// field asked for, a key typed, ends it).
const EDGE = 1e9;
let toEnd = false;
// A field asked for on the cell (Enter, F2, a key typed) before it can open: its row not read yet, its column not drawn,
// or the cell out of view (the table scrolled to it first). Opened once the cell is drawn and in view (paint: settle()).
// Every key pressed meanwhile is kept, in order (`keys`), and handed on once it opens as if typed then (replay): the
// field's keys to the field (words, Backspace, Delete, the caret's moves, Ctrl+A), an Enter or a Tab writing them and
// moving on as the field would, the keys after that the table's again (a next cell not read yet waited for so too); a
// Shift+Enter takes the words to the card. Esc before an Enter or a Tab gives it up (nothing written, as a field's Esc).
// The words typed show in the waiting cell (a gray row's) with 等待中. Never dropped without a word: the cell moved away
// (pressed elsewhere, another sort or filter, another view, the page closing and its row not come in time), its row never
// coming (WAIT_MOST; its window asked for again meanwhile) or gone, a row that cannot be written: the words typed are kept
// on a card (conflicts.mjs, 这几个字没有写进去). The file changed while it waited (read anew, written): the words opened in
// the field to be seen, an Enter or a Tab pressed before the row showed never writing them.
const WAIT_MOST = 6000; // ms a field waits for its row before it is given up (its words kept on a card)
let pendingOpen = null; // { place, col, init (null: the cell's own words), keys: [desc…], gen, version, known (its row read then), since, timer }
const keyOf = (event) => ({ key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey });
// The keys kept while a field waits: those a field or the table does something with (a browser's own, as F5, left alone).
const KEPT = new Set(["Enter", "Tab", "Escape", "Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "F2"]);
const keptKey = (desc) => KEPT.has(desc.key) || charOf(desc) !== null || ((desc.ctrl || desc.meta) && !desc.alt && ["a", "c", "z", "y"].includes(desc.key.toLowerCase()));
// An Enter or a Tab: a field's words written and the cell moved on (the keys after it another cell's).
const commits = (desc) => (desc.key === "Enter" && !desc.shift && !desc.alt) || desc.key === "Tab";
const MOVED_AWAY = () => t("光标在那一行读进来之前移走了，这几个字没有写进去。");
// The cell the keys are at made (place, col), alone (null: none), as the table's controls select one (paintSelection: the
// page's `cursor` follows).
function setCursor(place, col) {
  if (!controls) {
    if (pendingOpen && (place === null || pendingOpen.place !== place || pendingOpen.col !== col)) dropWait(MOVED_AWAY());
    cursor = place === null ? null : { place, col };
    toEnd = false;
    return;
  }
  controls.control.select(place === null ? null : oneCell(place, col), { reveal: false });
}
// Whether every row of what shows is counted (the index read the whole file; a filter's or a sort's scan done).
const counted = () => (active() ? !shown.pending : state.done);
// The keys the page moves the selection with (beforeKey: the core moves it by one, Tab, Shift growing it): Ctrl (⌘) with an
// arrow to the edge, PageDown and PageUp a screen of rows (the table scrolled by as many, the cell where it stood on the
// screen), Home and End the row's first and last column, Ctrl with them the table's first and last cell; `extend` (Shift) the
// range grown to there. Ctrl+↓ while the rows are still counted: the last counted, going on as more come (toEnd).
function moveCursor(down, right, { page = false, extend = false } = {}) {
  const sel = controls?.control.selection();
  if (!sel || state.mode !== "grid") return;
  const last = scroller.count - 1;
  const place = Math.max(0, Math.min(last, sel.r1 + down));
  const col = Math.max(0, Math.min(geo.cols.length - 1, sel.c1 + right));
  if (page) scroller.scrollToAt(scroller.at + (place - sel.r1) * ROW);
  controls.control.select(extend ? { ...sel, r1: place, c1: col } : oneCell(place, col));
  toEnd = down >= EDGE && place === last && !counted();
}
// The rows counted went on (the index, a filter's scan): a cell sent to the end goes on to the last (a range grown there grows).
function followEnd() {
  const sel = controls?.control.selection();
  if (!toEnd || !sel || state.mode !== "grid") return void (toEnd = false);
  const last = scroller.count - 1;
  const still = !counted();
  if (last > sel.r1) {
    const many = sel.r0 !== sel.r1 || sel.c0 !== sel.c1;
    controls.control.select(many ? { ...sel, r1: last } : oneCell(last, sel.c1), { reveal: false });
    scroller.reveal(last);
  }
  toEnd = still;
}
// A screen of rows, less one (the row the eye kept), at least one.
const pageRows = () => Math.max(1, Math.floor((scroller.height - HEAD) / ROW) - 1);
// The column at `col` brought into view, past the frozen ones (the least scroll across that does it).
function revealColumn(col) {
  if (col < geo.frozen || col >= geo.cols.length) return;
  const left = geo.xs[col] - geo.xs[geo.frozen];
  const right = geo.num + geo.xs[col + 1] - scroll.clientWidth + 8;
  if (scroll.scrollLeft > left) scroll.scrollLeft = left;
  else if (scroll.scrollLeft < right) scroll.scrollLeft = Math.min(left, right);
}
const cellNodeAt = (place, col) => {
  const drawn = drawnRows.get(place);
  return (drawn && cellsOf.get(drawn.node)?.get(col)) ?? null;
};
const drawnCell = (place, col) => {
  const cell = cellNodeAt(place, col);
  return cell && !cell.querySelector(":scope > .dv-wait") && !cell.classList.contains("dv-waiting") ? cell : null;
};
// The field on the cell framed (Enter, F2: its words; a key typed: `init` its words; a card's for words that do not fit,
// a JSONL's object or array). The cell brought into view first (out from under the frozen columns, past the view's edge,
// above or below it): a field opens in it at once (it goes where its cell goes as the table scrolls there), a card at the
// next paint (it stands where its cell is drawn then). Its row not read yet or its column not drawn: it opens at a paint
// (pendingOpen, settle).
function openCursor(init = null) {
  if (!cursor) return;
  toEnd = false;
  const row = rowAtPlace(cursor.place);
  const column = columns()[cursor.col];
  if (!column) return;
  if (column.own !== undefined) return void ownCells();
  if (row && !isCells(row, format)) return; // a bad line, an empty one: a row of no cells
  const across = scroll.scrollLeft;
  const down = scroller.at;
  scroller.reveal(cursor.place);
  revealColumn(cursor.col);
  const moved = scroll.scrollLeft !== across || scroller.at !== down;
  const cell = drawnCell(cursor.place, cursor.col);
  if (!row || !cell) {
    waitOpen(init, Boolean(row));
    scroller.redraw();
    return;
  }
  if (!writable(row)) return;
  if (needsCard(cell, row, column)) {
    if (moved) {
      waitOpen(init, true);
      scroller.redraw();
      return;
    }
    return cardCell(cell, row, column, { ...(init !== null ? { text: init } : {}), now: true });
  }
  editCell(cell, cursor.place, cursor.col, { init });
}
function waitOpen(init, known) {
  dropWait(MOVED_AWAY());
  pendingOpen = { place: cursor.place, col: cursor.col, init, keys: [], gen: state.gen, version: state.version, known, since: Date.now(), timer: 0 };
  pendingOpen.timer = setInterval(watchWait, 700);
  markWait();
}
// A cell pasted on a row not read yet (paste.mjs's one cell; the review of MF-14's fixes, its #8, #9): it waits as a field
// does (`paste`: its words, shown in the cell with 等待中; given up after WAIT_MOST or once the cursor leaves the cell, its
// words kept on a card), and once its row comes it is written as if typed there (openWaited), the keys pressed meanwhile
// (words, an Enter, a Ctrl+Z) handed on after it, in order.
function waitPaste(words) {
  if (!cursor || state.mode !== "grid") return;
  toEnd = false;
  scroller.reveal(cursor.place);
  revealColumn(cursor.col);
  waitOpen(null, false);
  pendingOpen.paste = String(words ?? "");
  markWait();
  scroller.redraw();
}
// A field still waiting: its window asked for again while its row has not come (one that failed, or never came; the
// table scrolled away from it meanwhile), given up after WAIT_MOST, its words kept on a card. Its row here: the next paint
// opens it (a hidden page paints nothing: it opens once shown, never given up for that).
function watchWait() {
  const wait = pendingOpen;
  if (!wait) return;
  if (!rowAtPlace(wait.place)) {
    if (Date.now() - wait.since > WAIT_MOST) {
      if (dropWait(t("那一行一直没读进来，这几个字没有写进去。"))) session?.notice({ text: t("那一行一直没读进来，打的字留在左下角的卡片里"), tone: "error" });
      return;
    }
    const kept = shown.pages.get(Math.floor(wait.place / PAGE));
    if (kept) kept.at = 0;
    if (shown.key === specKey()) ask(Math.floor(wait.place / PAGE), specKey());
  }
  scroller.redraw();
}
// The field waiting given up: its cell a gray bar again (its row not read); the words typed, if any, kept on a card that
// says `said` (null: given up by the reader, Esc: nothing kept). Returns the words kept ("" for none).
function dropWait(said) {
  const wait = pendingOpen;
  if (!wait) return "";
  endWait();
  return said ? keepWords(said, wait.init, wait.keys, wait.paste) : "";
}
function endWait() {
  const wait = pendingOpen;
  if (!wait) return;
  clearInterval(wait.timer);
  pendingOpen = null;
  markWait(wait);
}
// The words typed after `init` in `keys`, by the cells they were for (an Enter or a Tab starts the next one's).
function wordsOf(init, keys) {
  const parts = [];
  let words = init ?? "";
  for (const desc of keys) {
    if (commits(desc)) {
      if (words) parts.push(words);
      words = "";
    } else if (desc.key === "Enter") words += "\n"; // Shift+Enter: a second line
    else if (desc.key === "Backspace") words = [...words].slice(0, -1).join("");
    else if (charOf(desc) !== null) words += desc.key;
  }
  if (words) parts.push(words);
  return parts;
}
// The words a wait holds: a cell's pasted (`paste`), then those typed after `init` in `keys`, by the cells they were for.
const waitWords = (init, keys, paste = null) => [...(typeof paste === "string" && paste !== "" ? [paste] : []), ...wordsOf(init, keys)];
// The words pasted (`paste`) and typed in `keys` (after `init`) not written: kept on a card (copy them, or 放弃). Returns
// them ("" for none).
function keepWords(said, init, keys, paste = null) {
  const words = waitWords(init, keys, paste).join("\n");
  if (words) conflicts.add({ kind: "lost", said, op: { words } });
  return words;
}
// The waiting cell (a gray row's) drawn as it waits: the words typed so far, 等待中; given up or opened: a gray bar again.
function markWait(wait = pendingOpen) {
  if (!wait || rowAtPlace(wait.place)) return;
  const cell = cellNodeAt(wait.place, wait.col);
  if (!cell) return;
  cell.replaceChildren();
  cell.classList.remove("dv-waiting", "dv-grown");
  cell.style.minWidth = "";
  placeCell(cell, wait.col);
  cell.removeAttribute("title");
  if (pendingOpen === wait) waitMark(cell, wait);
  else cell.append(el("span", "dv-wait"));
}
function waitMark(cell, wait) {
  cell.classList.add("dv-waiting");
  cell.title = typeof wait.paste === "string" ? t("这一行还在读，读进来后写进粘贴的内容") : t("这一行还在读，读进来后打开编辑框");
  const words = waitWords(wait.init, wait.keys, wait.paste).map((part) => part.replace(/\r?\n/g, " ↵ ")).join(" · ");
  if (words) {
    cell.classList.add("dv-grown");
    placeCell(cell, wait.col);
    cell.append(el("span", "dv-typed", words));
  }
  const mark = el("span", "dv-wait-mark");
  mark.append(el("span", "dv-spin"), document.createTextNode(t("等待中")));
  cell.append(mark);
}
// The cell a field waits for, at each paint: drawn now (its row read, its column drawn, in view), the field opens and
// the keys kept are handed on (openWaited, after this paint); its row read but the cell not drawn (the table scrolled away
// meanwhile): brought into view, opened at the next.
function settle() {
  const wait = pendingOpen;
  if (!wait) return;
  if (!cursor || cursor.place !== wait.place || cursor.col !== wait.col || state.mode !== "grid") return void dropWait(MOVED_AWAY());
  if (wait.place >= scroller.count) return void dropWait(t("那一行已经不在文件里了，这几个字没有写进去。"));
  const came = rowAtPlace(wait.place);
  if (!came) return;
  if (!isCells(came, format)) return void dropWait(t("那一行没有格子可写（读不成格子的一行、空行或太长的一行），这几个字没有写进去。"));
  if (!columns()[wait.col]) return void dropWait(MOVED_AWAY());
  if (!drawnCell(wait.place, wait.col)) {
    scroller.reveal(wait.place);
    revealColumn(wait.col);
    return;
  }
  endWait();
  queueMicrotask(() => openWaited(wait));
}
const sameVersion = (a, b) => a === b || carriedVersion(a) === b || carriedVersion(b) === a;
// The field a wait asked for opens, the keys kept handed on.
function openWaited(wait) {
  if (!cursor || cursor.place !== wait.place || cursor.col !== wait.col || editing || pendingOpen) return void keepWords(MOVED_AWAY(), wait.init, wait.keys, wait.paste);
  const row = rowAtPlace(wait.place);
  const column = columns()[wait.col];
  const cell = drawnCell(wait.place, wait.col);
  if (!row || !column || !cell) return void keepWords(MOVED_AWAY(), wait.init, wait.keys, wait.paste);
  // A row that cannot be written (cut past 1 MB; a CSV row whose quotes break the rules): said, the words kept.
  if (!row.h || row.odd) {
    const why = refusedSaid(row.h ? "quoted" : "large");
    if (!keepWords(t("{0}。这几个字没有写进去。", why), wait.init, wait.keys, wait.paste)) session?.notice({ text: why, tone: "info" });
    return;
  }
  // A cell pasted while its row was read: written as if typed there, then the keys pressed meanwhile. The file changed
  // while it waited (read anew, written: the row now at that place may be another record than the one it was pasted on):
  // nothing written, the words kept on a card.
  if (typeof wait.paste === "string") {
    if (wait.gen !== state.gen || !sameVersion(wait.version, row.v)) return void keepWords(t("那一行在等的时候文件被改过，粘贴的内容和之后打的字没有写进去。"), wait.init, wait.keys, wait.paste);
    writeCell(openedOn(row), row, column, wait.paste);
    replay(wait.keys);
    return;
  }
  // A JSONL's object or array (or a key written twice): its card, a tree with no one field for the words.
  const value = cellAt(row, column, format);
  if (format === "jsonl" && (value.kind === "object" || value.kind === "array" || value.dup)) {
    cardCell(cell, row, column);
    keepWords(t("对象和数组要点开逐个值修改，这几个字没有写进去。"), wait.init, wait.keys);
    return;
  }
  // The file changed while it waited (read anew: rows put in or taken out above; written): the row now at that place may
  // be another record than the one the keys were pressed for. The words typed for it opened in its field, to be seen and
  // written by the reader's own Enter; the keys after the Enter or the Tab kept on a card.
  if (!wait.known && wait.keys.some(commits) && (wait.gen !== state.gen || !sameVersion(wait.version, row.v))) {
    const stop = wait.keys.findIndex(commits);
    openCursor(wait.init);
    replay(wait.keys.slice(0, stop));
    keepWords(t("那一行在等的时候被外部改过，后面这几个字没有写进去。"), "", wait.keys.slice(stop + 1));
    session?.notice({ text: t("这一行在你打字时被外部改过：打的字在编辑框里，看过后按 Enter 写进去"), tone: "info" });
    return;
  }
  openCursor(wait.init);
  replay(wait.keys);
}
// Keys kept while a field waited, handed on in order as if typed now: to the field open (a cell's, a card's words), or to
// the table (the cell moved, another field asked for); a next field waiting takes the rest.
let cardArea = null; // the words field of the card open (areaField), while there is one
const cardTyping = () => Boolean(cardArea && cardNode()?.contains(cardArea.area) && document.activeElement === cardArea.area);
function replay(keys) {
  for (let at = 0; at < keys.length; at++) {
    if (pendingOpen) {
      pendingOpen.keys.push(...keys.slice(at));
      markWait();
      return;
    }
    const desc = keys[at];
    if (editing) editing.key?.(desc);
    else if (cardTyping()) cardArea.key(desc);
    else if (cursor && state.mode === "grid") tableKey(desc);
  }
}
// A key while a field waits (pendingOpen): kept for it. Returns whether the table leaves it be (true: all of them; a
// browser's own key goes on to the browser, an input method's comes to no field yet: docs/folders.md).
function pendingKey(event) {
  const wait = pendingOpen;
  if (!wait) return false;
  const desc = keyOf(event);
  if (desc.key === "Process" || !keptKey(desc)) return true;
  event.preventDefault();
  toEnd = false;
  if (desc.key === "Escape" && !wait.keys.some(commits)) {
    dropWait(null); // given up, as a field's Esc: nothing written
    return true;
  }
  wait.keys.push(desc);
  markWait();
  return true;
}
// 撤销, 重做 (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y): the journal's steps. Returns whether `desc` was one.
function undoKey(desc) {
  const key = desc.key.toLowerCase();
  if (key === "z" && !desc.shift) {
    finishEditing();
    writer.undo();
  } else if ((key === "z" && desc.shift) || key === "y") {
    finishEditing();
    writer.redo();
  } else return false;
  return true;
}
// A key handed on from a wait (replay) to the table, as if pressed now: 撤销 and 重做 the page's, Ctrl+C the cell's words
// copied (pasted back: that one cell), any other the table's controls' (a keydown of the page's own on the table: the
// core's keys and the page's, beforeKey).
function tableKey(desc) {
  const mod = desc.ctrl || desc.meta;
  if (mod && !desc.alt && desc.key.toLowerCase() === "c") {
    const row = cursor ? rowAtPlace(cursor.place) : null;
    const column = cursor ? columns()[cursor.col] : null;
    if (row && column && isCells(row, format)) {
      const text = wordsAt(row, column);
      paste.copied(text);
      navigator.clipboard?.writeText(text).catch(() => {});
    }
    return;
  }
  if (mod && !desc.alt && undoKey(desc)) return;
  scroll.dispatchEvent(new KeyboardEvent("keydown", { key: desc.key, shiftKey: desc.shift, ctrlKey: desc.ctrl, metaKey: desc.meta, altKey: desc.alt, cancelable: true }));
}
// A key on the table (its focus, the controls' field) the page takes before the controls (grid-control.mjs): every key
// while a field waits for its row (pendingKey), the page's own moves (moveCursor), Delete and Ctrl+D over a range past
// 10,000 cells or while the file is rewritten (said), Ctrl+D from a row not read yet (said). Returns whether it took it.
function beforeKey(event) {
  if (state.mode !== "grid" || !controls?.control.owns(event.target) || editing || imeKey(event)) return false;
  const sel = controls.control.selection();
  if (!sel) return false;
  if (pendingOpen) return pendingKey(event);
  const desc = keyOf(event);
  const mod = desc.ctrl || desc.meta;
  if (desc.alt) return false;
  const take = (move) => {
    event.preventDefault();
    move();
    return true;
  };
  const extend = desc.shift;
  switch (desc.key) {
    case "ArrowDown": return mod && take(() => moveCursor(EDGE, 0, { extend }));
    case "ArrowUp": return mod && take(() => moveCursor(-EDGE, 0, { extend }));
    case "ArrowLeft": return mod && take(() => moveCursor(0, -EDGE, { extend }));
    case "ArrowRight": return mod && take(() => moveCursor(0, EDGE, { extend }));
    case "PageDown": return take(() => moveCursor(pageRows(), 0, { page: true, extend }));
    case "PageUp": return take(() => moveCursor(-pageRows(), 0, { page: true, extend }));
    case "Home": return take(() => moveCursor(mod ? -EDGE : 0, -EDGE, { extend }));
    case "End": return take(() => moveCursor(mod ? EDGE : 0, EDGE, { extend }));
  }
  toEnd = false;
  // Delete (Backspace) and Ctrl+D over a range: past a paste's limit said at once, never a cell of it made first (the core
  // makes one of each before its host sees them: Ctrl+A over a million rows held the page a third of a second, a 1 GB file's
  // would hold it far longer: U8's review); while the file is rewritten said so (正在改写文件), no 已向下填充 after it.
  const clearing = desc.key === "Delete" || desc.key === "Backspace";
  const filling = mod && desc.key.toLowerCase() === "d";
  if ((clearing || filling) && controlHost.editable()) {
    const area = areaOf(sel);
    const count = filling ? (area.bottom - area.top) * (area.right - area.left + 1) : cellCount(area);
    if (count > PASTE_CELLS_MOST) {
      event.preventDefault();
      session?.notice({ text: filling ? t("一次最多向下填充 {0} 格，这次有 {1} 格，没有填充", countSaid(PASTE_CELLS_MOST), countSaid(count)) : t("一次最多清空 {0} 格，选中的有 {1} 格，没有清空", countSaid(PASTE_CELLS_MOST), countSaid(count)), tone: "info" });
      return true;
    }
    if (count && structure?.held()) {
      event.preventDefault();
      return true;
    }
  }
  // Ctrl+D fills down from the range's first row: not read yet, nothing to fill with.
  if (mod && desc.key.toLowerCase() === "d" && !rowAtPlace(areaOf(sel).top)) {
    event.preventDefault();
    session?.notice({ text: t("第一行还没读进来，等它显示出来再向下填充"), tone: "info" });
    return true;
  }
  // A range over formula columns of Gallery's own (their cells worked out, never written: formula-column.mjs): Delete and
  // Ctrl+D the file's cells alone, how many skipped said (ownRange); a key typed on one said why, no field opened (Enter, F2
  // and a second press: the core's, controlHost.formulaSaid).
  if ((clearing || filling) && controlHost.editable() && ownColumnsIn(areaOf(sel))) {
    event.preventDefault();
    ownRange(areaOf(sel), filling);
    return true;
  }
  if (!mod && desc.key.length === 1 && desc.key !== " " && geo.cols[sel.c1]?.own !== undefined && controlHost.editable()) {
    event.preventDefault();
    ownCells();
    return true;
  }
  return false;
}
// How many of range `area`'s columns (of `cols`: those shown, or those a cut named) are formula columns of Gallery's own.
function ownColumnsIn(area, cols = geo.cols) {
  let wide = 0;
  for (let c = area.left; c <= area.right; c++) if (cols[c]?.own !== undefined) wide++;
  return wide;
}
// Delete (`filling` false) or Ctrl+D over range `area`, some of its columns formula columns: the file's cells emptied or
// filled down as the core would, those of the formula columns skipped and how many said (on those alone: why).
function ownRange(area, filling) {
  const top = filling ? area.top + 1 : area.top;
  if (top > area.bottom) return;
  const cells = [];
  let skipped = 0;
  for (let c = area.left; c <= area.right; c++) {
    if (geo.cols[c]?.own !== undefined) {
      skipped += area.bottom - top + 1;
      continue;
    }
    const words = filling ? controlHost.text(area.top, c) : "";
    for (let r = top; r <= area.bottom; r++) cells.push({ r, c, text: words });
  }
  if (!cells.length) return void ownCells();
  if (controlHost.write(cells) === false) return;
  session?.notice({ text: filling
    ? t("已向下填充 {0} 行，跳过了公式列的 {1} 格", countSaid(area.bottom - area.top), countSaid(skipped))
    : t("已清空 {0} 格，跳过了公式列的 {1} 格", countSaid(cells.length), countSaid(skipped)), tone: "info" });
}
// 撤销, 重做 (the page's, while no field is open): the journal's steps.
addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || reading()) return;
  if (event.target.closest?.("input, textarea, [contenteditable]") && !isTypeCatch(event.target)) return; // the table's own field is no field
  if (undoKey(keyOf(event))) event.preventDefault();
});

// ---------- rows and columns ----------
// A record's menu (a JSONL's records: its ⋯, a right click): structure.mjs's (创建副本, 删除), as a table's row has it; the
// table's parts not loaded yet, 删除 alone.
function recordMenu(anchor, row, place) {
  finishEditing();
  if (structure) return void structure.rowMenu(place, anchor, null);
  const ctx = openedOn(row);
  openMenu(anchor, [
    { title: t("第 {0} 行", countSaid(row.n)) },
    raw.menuItem([place]),
    { label: t("删除"), icon: ICONS.trash, danger: true, run: () => {
      opened.delete(place);
      writer.edit({ kind: "delete", ...ctx }, { prepare: prepareOp });
    } },
  ], { label: t("这一行的菜单") });
}
// Only the most recent 新建一行 can open its first cell. The insert itself must
// finish even if the reader moved to another pane or pressed in a different row.
let insertIntent = 0;
const leaveInsert = () => { insertIntent++; };
addEventListener("blur", leaveInsert);
addEventListener("pointerdown", leaveInsert, true);

// 新建一行: a row of empty cells (a CSV's), {} (a JSONL's) put after the last; its first cell's field open (a table), its
// line's (records).
function addRow() {
  finishEditing();
  const intent = ++insertIntent;
  const stillHere = () => intent === insertIntent && !splitFollows;
  ownRows++;
  writer.edit({ kind: "insert" }, { then: (answer) => {
    if (!answer.ok) {
      ownRows = Math.max(0, ownRows - 1);
      return;
    }
    const n = answer.n;
    const go = () => {
      if (!stillHere()) return;
      const place = active() ? rowsNumbered(n)[0]?.place : n - 1;
      if (place === undefined) return;
      scroller.reveal(place);
      if (state.mode === "grid") revealColumn(0);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!stillHere()) return;
        const row = rowAtPlace(place);
        if (!row) return;
        if (state.mode === "grid") {
          setCursor(place, 0);
          const cell = cellNodeAt(place, 0);
          if (cell && isCells(row, format)) editCell(cell, place, 0);
          else if (cell === null && lineEditable(row)) editLine(stage.querySelector(`.dv-row[data-place="${place}"] .dv-whole`), row, place);
        } else {
          const line = stage.querySelector(`.dv-rec[data-place="${place}"] .dv-rec-line`);
          if (line && lineEditable(row)) editLine(line, row, place);
        }
      }));
    };
    waitRow(n, go);
  } });
}
// `then()` once row number `n` is among what shows (the window asked for after a write).
function waitRow(n, then, tries = 30) {
  if (rowNumbered(n)) return then();
  if (tries <= 0) return;
  setTimeout(() => waitRow(n, then, tries - 1), 50);
}
// The header row as an edit names it (a CSV's: number 0, its hash, the first row below it).
const headerCtx = () => ({ n: 0, h: state.hh ?? "", prev: "", next: hashOfRow(1), version: state.version, gen: state.gen });
// A column named: a CSV's header a cell longer, or with no header one more column to type in; a JSONL's key (a column
// no row has yet: typed into in a row, the key is put in it).
function addColumn(button) {
  finishEditing();
  if (format === "csv" && !state.dialect?.header) {
    state.extraWidth++;
    layout();
    return;
  }
  const ctx = format === "csv" ? headerCtx() : null;
  openCard(button, (card) => {
    const field = el("input", "dv-field");
    field.placeholder = format === "csv" ? t("列名") : t("键名");
    field.style.marginTop = "0";
    card.append(field);
    field.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        const words = field.value.trim();
        closeCard();
        if (!words) return;
        if (format === "csv") writer.edit({ kind: "column", ...ctx, words }, { prepare: prepareOp });
        else if (!state.keys.includes(words) && !state.extraKeys.includes(words)) {
          state.extraKeys.push(words);
          layout();
        }
      } else if (event.key === "Escape") {
        event.preventDefault();
        closeCard();
      }
    });
    requestAnimationFrame(() => field.focus());
  }, { align: "end" });
}
// A column's name typed in its header (column-head.mjs, Enter): a CSV's header cell written as a cell's words are (its row
// 0: table.json follows it on the server); a CSV with no header, the name table.json's (D10 of the table plan: Gallery's
// alone, its header's tip says so); a JSONL's key renamed in every line that has it (structure.mjs: the file rewritten).
function renameTo(prop, name) {
  if (prop.virtual) return void formulas?.rename(prop.id, name); // (a formula column's: table.json's)
  if (!grid) return;
  if (format !== "csv") return void structure?.renameKey(prop, name);
  const column = prop.column ?? allColumns().find((each) => String(each.key) === String(prop.key));
  if (!column) return;
  if (!state.dialect?.header) {
    patchColumn(prop.id, { name });
    grid.write({ column: grid.named(prop), set: { name } });
    return;
  }
  const was = state.header?.[column.key];
  if (name === was) return;
  writer.edit({ kind: "cell", ...headerCtx(), col: column.key, words: name, seen: was === undefined ? null : was }, { prepare: prepareOp });
}
// Whether a column's name is typed in its header: "file" (a CSV's header cell, or the place right past the header's
// last: a column named), "table" (a CSV with no header), or "key" (a JSONL's key).
const renamesOf = (column) => (column.own !== undefined ? "table" : format !== "csv" ? "key" : !state.dialect?.header ? "table" : column.key < (state.header?.length ?? 0) + 1 ? "file" : null);

// ---------- the answers of the writes ----------
// A write that did not get through for no fault of the edit (the file held by another program, the server away, the file
// changing all the while): the reader's words kept on a card, 再试一次.
const RETRIED = new Set(["locked", "held", "readonly", "torn", "broken", "write", "busy", "offline"]);
const writer = createWriter({
  base: config.base,
  slug,
  token: config.token,
  holding: followWait, // (split-live: above)
  // A step of 撤销 or 重做 that rewrites the whole file (a change of the columns undone or redone): its bar over the table,
  // the next change of the structure held, as the change itself had (structure.mjs).
  onStep: (task, on) => structure?.stepped(task, on),
  blocked: heldNow, // (B4: held.mjs)
  onState: () => {
    session?.update();
    if (!writer.saving) paste.settled(); // a write's progress said while it copied the file goes with it
  },
  onAnswer(answer, task) {
    calcFoot?.ask(); // the rows changed (or not): what the calculation row works out asked for again
    if (answer.same) return;
    if (badMark?.now()) void badMark.check(); // (B4: a line that did not read written whole again here, its record's line)
    // The rows this write left, as they read now: a hash an earlier write of this page's was carried on from is no longer
    // to be carried once 撤销 has put a row's bytes back to it (carried() would name the row by bytes it no longer has: a
    // range cleared, 撤销, the same rows pasted again were refused as changed outside).
    for (const row of answer.rows ?? []) if (Number.isInteger(row?.n) && typeof row.h === "string") ownHashes.delete(`${row.n}|${row.h}`);
    anchorsWritten(answer.rows);
    // Written, and the file before it not kept among its versions (Medium 1 of Astra's review of 2026-12-12): said, never in the way.
    if (Array.isArray(answer.notes) && answer.notes.length) session?.notice({ text: answer.notes.map((note) => t(note)).join(" "), tone: "error" });
    // What this page's write left (the next edits of the same fields carried on by it).
    if (task.sent && answer.type === "replace") {
      const n = task.sent.kind === "column" ? 0 : task.sent.n;
      const left = answer.rows[0]?.h ?? (n === 0 ? answer.hh : null);
      if (left && task.sent.h) {
        ownHashes.set(`${n}|${task.sent.h}`, left);
        if (answer.n !== n) ownHashes.set(`${answer.n}|${task.sent.h}`, left);
      }
    }
    // The version it left, carried on from the one before: a cell's or a key's write alone (a row put in or taken out moves
    // the rows after it: a field opened before on one of them names its record by its bytes, the server finding it).
    if (answer.type === "replace" && answer.was && answer.version && answer.was !== answer.version) ownVersions.set(answer.was, answer.version);
    if (answer.again) {
      // An edit sent again whose first sending the server wrote (its answer lost): the answer kept then, its row and
      // version as they were then (the file may have moved on since): the rows asked for again, never that row drawn.
      refresh(true);
      return;
    }
    if (answer.type === "rewrite") {
      // This page's structure change (a column put in, moved or taken out, a key renamed or taken out, an option renamed:
      // the server's folder-data.mjs rewriteNow), its undoing or redoing: the file read anew, one generation more, its columns
      // others (a sort or a filter by a column, a column's width, go with them); its 撤销 on the stack as any write's.
      const columns = /^(column|key)-/.test(answer.what ?? "");
      state.gen = answer.gen;
      state.done = false;
      if (answer.table !== undefined) state.table = answer.table;
      props = null;
      kinds = new Map();
      if (columns) {
        state.header = null;
        state.hh = null;
        state.width = 0;
        state.extraWidth = 0;
        state.widths = new Map();
        state.spec = { sort: null, filters: [], search: state.spec.search };
        remember();
        drawChips();
      }
      shown.pages = new Map();
      learn(answer);
      laid = "";
      tellBar();
      refresh();
      return;
    }
    if (answer.gen !== state.gen) {
      // The file was read anew under the write (someone else's write taken first): everything asked for again.
      state.gen = answer.gen;
      state.done = false;
      kinds = new Map();
      shown.pages = new Map();
      learn(answer);
      refresh();
      return;
    }
    learn(answer);
    state.done = answer.done ?? state.done;
    if (!active()) state.fileTotal = answer.total;
    if (answer.type === "replace" && answer.rows.length) {
      const row = { ...answer.rows[0], v: answer.version };
      putRow(row.n, withPending(row));
      redrawCard();
      // Sorted or filtered: where it stands now, whether it shows at all; found elsewhere than its number said (rows put
      // in above it outside): the window as it is now.
      if (active() || (task.sent && task.sent.n !== row.n)) refresh();
    } else if (answer.type === "batch") {
      // A paste (paste.mjs), its undoing, its redoing: its rows drawn as they read now; rows put after the last or taken
      // away, as a row put in; sorted or filtered, where they stand now.
      const stale = paste.answered(answer, task);
      if (answer.put || answer.taken) {
        if (answer.put) ownRows += answer.put.count;
        if (!active()) {
          const before = shown.total;
          shown.total = answer.total;
          rowsCame(before, shown.total, false);
        }
        refresh(true);
      } else if (stale) refresh(true); // a row found moved, another's write since: the rows kept are stale (none drawn)
      else if (active()) refresh();
    } else if (answer.type === "replace") {
      // A CSV's header: its columns named anew.
      laid = "";
      kinds = new Map();
      layout();
    } else {
      // A row put in or taken out: the rows after it moved (their numbers too).
      if (!active()) {
        const before = shown.total;
        shown.total = answer.total;
        rowsCame(before, shown.total, false);
      }
      opened = new Set();
      treeOpened.clear();
      scroller.clearExtras();
      refresh(true);
    }
    if (task.way && task.where) {
      // 撤销, 重做: the cell it changed framed and brought into the window.
      waitRow(task.where.n, () => {
        const found = rowsNumbered(task.where.n)[0];
        if (!found) return;
        scroller.reveal(found.place);
        if (state.mode === "grid" && Number.isInteger(task.where.col) && task.where.col >= 0) {
          setCursor(found.place, task.where.col);
          revealColumn(task.where.col);
        }
      });
    }
    layout();
    tellBar();
  },
  onRefused(answer, task) {
    if (answer.reason === "nothing") return;
    refresh(); // the rows as the file has them (what was drawn at once goes)
    if (task.op?.kind === "paste" && paste.refused(answer, task)) return;
    // A status's option renamed to another's name: asked first whether the two are to be one (structure.mjs).
    if (structure?.refused(answer, task)) return;
    if (answer.reason === "changed" && task.op && ["cell", "key", "line"].includes(task.op.kind)) {
      // Someone else changed the record meanwhile (or it cannot be told among rows alike): the file's row now on a card,
      // the reader's words kept (保留我的 writes them over that row, 用文件里的 leaves the file's).
      const theirs = answer.row ?? null;
      const path = theirs && Array.isArray(task.op.keys) ? pathOfKeys(theirs.tree, task.op.keys) : null;
      const node = path ? nodeAt(theirs.tree, path) : null;
      conflicts.add({ op: task.op, where: task.where, theirs, line: answer.line ?? null, column: columnOfOp(task),
        ...(Array.isArray(task.op.keys) && task.op.keys.length ? { theirsText: !path ? null : task.op.kind === "key" ? task.op.keys.at(-1)?.[0] ?? null : node && node[0] !== "o" && node[0] !== "a" ? editWords(node) : null } : {}) });
      return;
    }
    if (RETRIED.has(answer.reason) && task.op) {
      conflicts.add({ kind: "retry", reason: answer.reason, op: task.op, where: task.where, ...(answer.range ? { range: answer.range } : {}) });
      return;
    }
    // 撤销 or 重做 refused for a while: its step put back on its stack (writer.mjs), 再试一次 on a card (the review of
    // MF-14's fixes, its #2); the next Ctrl+Z takes it too.
    if (task.kept) {
      conflicts.add({ kind: "retry", reason: answer.reason, op: {}, way: task.way, back: task.step, where: task.where, ...(answer.range ? { range: answer.range } : {}) });
      return;
    }
    session?.notice({ text: refusedSaid(answer.reason, { format, encoding: state.dialect?.encoding, range: answer.range }), tone: "error" });
  },
});
// The column an edit was of (a table's cell: its place in `where`), or null (a tree's value, a line).
const columnOfOp = (task) => (Number.isInteger(task.where?.col) && task.where.col >= 0 && !task.where.path ? columns()[task.where.col] ?? null : null);
// Where a block pasted lands (paste.mjs): the selection's top left (one value over a range of several fills it: `area`).
function pasteAt() {
  const sel = state.mode === "grid" ? controls?.control.selection() : null;
  if (!sel) return cursor;
  const area = areaOf(sel);
  return { place: area.top, col: area.left };
}
// A block pasted on the grid (paste.mjs, MF-14): what it reads and writes through.
const paste = createPaste({
  format, scroll, stage, body, state, active, columns, base: config.base, slug, writer, ownHashes, ownVersions, carried, carriedVersion,
  cursor: pasteAt, area: () => (state.mode === "grid" ? areaOf(controls?.control.selection() ?? null) : null), held: () => Boolean(structure?.held()), count: () => scroller.count, rowAt: rowAtPlace, view: specKey, hashOfRow, openedOn, writable, writeCell, finishEditing,
  pages: () => shown.pages, redraw: () => scroller.redraw(), notice: (said) => session?.notice(said),
  waiting: () => pendingOpen !== null, withPending, waitPaste, shownKey: () => shown.key, sameVersion,
});

// ---------- what shows changes ----------
// `card`: the place of the filter whose card is open (it stays open, on that filter's new chip).
function setSpec(spec, { card = null } = {}) {
  state.spec = { sort: spec.sort ?? null, filters: spec.filters ?? [], search: String(spec.search ?? "") };
  remember();
  calcFoot?.ask();
  drawChips();
  tellBar();
  if (card !== null && cardNode()) {
    const chip = chips.querySelectorAll('[data-chip="filter"]')[card];
    if (chip) reanchorCard(chip);
  }
  if (shown.key === specKey()) return void layout();
  laid = "";
  if (shown.key !== specKey()) {
    clearTimeout(pollTimer);
    ask(0, specKey());
  }
  layout();
  drawCount();
  drawStatus();
}

// ---------- ready: the session ----------
let session = null;
let readied = false;
// How long prepare-close with `hold` (a handover's, B2) waits for what waits to be written: the workbench waits 5 s for the answer
// (src/workbench/app/session/guard.ts handOver, CLOSE_WITHIN), the answer within it.
const HOLD_WITHIN = 4000;
const pendingWrites = () => writer.pending || Boolean(grid?.pending);
// A JSONL line's answer can enqueue a column definition and then its position.
// Let both queues finish before a reload or handover takes the next view.
async function settleWrites(within) {
  if (!pendingWrites()) return;
  let timer;
  try {
    await Promise.race([
      writer.settled().then(() => grid?.settled()),
      new Promise((resolve) => { timer = setTimeout(resolve, within); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
const flags = () => ({ editing: !heldNow(), pending: pendingWrites(), saving: writer.saving || Boolean(grid?.pending), offline: false, conflicts: conflicts.count, unfit: 0, changed: false });
let barSaid = "";
// The top bar's part told again when it changed (a view, a tool turned on, the facts).
function tellBar() {
  const said = JSON.stringify(barWithOpen());
  if (said === barSaid) return;
  barSaid = said;
  session?.update();
}
function ready() {
  if (readied) return;
  readied = true;
  requestAnimationFrame(() => {
    document.documentElement.setAttribute("data-doc-ready", "");
    document.documentElement.dataset.firstScreen = String(Math.round(performance.now()));
    session = connectWorkbench({
      slug,
      snapshot: () => ({ title: name, icon: state.icon, state: flags(), bar: barWithOpen() }),
      commands: {
        // Waits for the edits on their way before the page goes (the workbench asks before it shows another).
        // `hold` (a handover's, B2: the workbench's handOver as the reader changes views; docs/workbench.md "One view writes at a
        // time"): the same within HOLD_WITHIN, the page not readied to go: words waiting for their row never dropped (`waiting`:
        // they wait on, written once it comes), the cards left on the page and not given back (`cards`), a write not answered
        // yet said so (`unsure`); where the workbench keeps the page the reader edits on as before (the review of B2, its high).
        "prepare-close": async ({ hold = false } = {}) => {
          const asked = Date.now();
          const waited = pendingWrites() || conflicts.count > 0 || Boolean(pendingOpen) || Boolean(editing); // written, or nothing
          // A field waiting for its row with words typed: the row waited for a little (then the field opens and the keys
          // are handed on, an open field written as any is here); not come by then, its words said in the workbench's
          // notice (the page goes, and a card with it).
          if (pendingOpen && waitWords(pendingOpen.init, pendingOpen.keys, pendingOpen.paste).length) {
            const until = Date.now() + 1000; // the workbench waits 1.5 s for the answer (session/guard.ts)
            while (pendingOpen && Date.now() < until) {
              scroller.redraw();
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
            await new Promise((resolve) => setTimeout(resolve, 0)); // the field it opened (openWaited, a task's end)
            if (hold && pendingOpen) return receiptFor({ waited, left: true, stored: false }, state.version, { ok: false, reason: "waiting" });
            const words = dropWait(t("还没读到那一行，页面就关了，这几个字没有写进去。"));
            if (words) session?.notice({ text: t("还没读到那一行，这几个字没有写进去：{0}", words.split("\n").join(" · ")), tone: "error", hold: 12000 });
          } else if (!hold) dropWait(null);
          finishEditing();
          const settle = hold ? Math.max(0, HOLD_WITHIN - (Date.now() - asked)) : 8000;
          await settleWrites(settle);
          if (hold && conflicts.count) return receiptFor({ waited, left: true, cards: true, stored: false }, state.version, { ok: false, reason: "cards", count: conflicts.count });
          if (hold && pendingWrites()) return receiptFor({ waited, left: true, stored: false }, state.version, { ok: false, reason: "unsure" });
          // Cards still standing (a write that did not get through: the server away, the file held; a row someone else changed;
          // words for a field that never opened): what they hold is in no file, and this page keeps it nowhere else, so it goes
          // with the page. Said (`cards`): the workbench's toast offers the words as a file, the desktop app asks before its
          // window closes (session/guard.ts closeReport; review of D3, its #0). The answer's outcome and the version the page last
          // knew (its last answer's: shared/save-receipt.mjs); a write still on its way kept nowhere either (unstored).
          if (conflicts.count) {
            const held = conflicts.held();
            const text = held.length ? held.map(({ n, words }) => (n === null ? words : t("第 {0} 行：{1}", countSaid(n), words))).join("\n\n") : null;
            return receiptFor({ waited, left: true, cards: true, stored: false }, state.version, { ok: false, reason: "cards", count: conflicts.count, text, name: `${name || "data"}.txt` });
          }
          return receiptFor({ waited, left: pendingWrites(), stored: !pendingWrites() }, state.version);
        },
        // A split window's role for the table (split-live, above): `follow` (the raw lines beside write; this page handed in what
        // waited first, the workbench's prepare-close), `write` (the focus here, the raw lines following by now: the rows as their last
        // write left them asked for first, 3 s at most: caughtUp, then the writes that waited go).
        "split-role": async ({ role = null } = {}) => {
          // Told to follow while it already does (the swap refused: the raw lines kept the right): a claim of its own given up at once,
          // its writes that waited refused as held (gaveUp), the next press or key asking again.
          if (role === "follow") {
            leaveInsert();
            follow.follow();
            if (!splitFollows) {
              splitFollows = true;
              tableHere?.announce();
            }
            return { ok: true, role };
          }
          if (role !== "write") return { ok: false, reason: "role" };
          if (splitFollows) await caughtUp(3000);
          splitFollows = false;
          await follow.write();
          tableHere?.announce();
          rightGiven(true);
          return { ok: true, role, version: state.version };
        },
        // A tool of the top bar pressed (the session's bar): `tool` its id, `anchor` its button in this frame's coordinates.
        // (`find`: what is done in the search's field, which stands in the top bar itself; `row`: a line of the mark's card.)
        "data-tool": async ({ tool, anchor = null, find = null, row = null }) => {
          if (typeof tool !== "string") return { ok: false, reason: "tool" };
          if (tool === "mark") return showBad(row);
          if (tool === "search" && find) useFind(find);
          else useTool(tool, anchor);
          return { ok: true };
        },
      },
      modals: NO_MODALS,
    });
    held?.start();
  });
}

// ---------- the raw records (A7: raw.mjs) ----------
// 复制原始记录 (a row's menu, a record's, the reading panel), and the record the 原文 view is handed (`record` of where the reader is).
const raw = createRaw({
  base: config.base, slug, token: config.token, scroll, rowAt: rowAtPlace, readRows: (places) => paste.read(places),
  selected: () => {
    const sel = state.mode === "grid" ? controls?.control.selection() ?? null : null;
    return sel ? Math.min(sel.r0, sel.r1) : null;
  },
  topPlace: () => scroller.topRow(), notice: (text, tone) => session?.notice({ text, tone }),
});

// ---------- where the reader was ----------
const handed = takeView(slug);
// The records that do not read (B4), the top bar's mark: a line of its card hands its record to the 原文 view, its lines selected there.
badMark = createBadMark({ raw, tell: tellBar });
function showBad(row) {
  const record = badMark.record(row);
  if (!record) return { ok: false, reason: "row" };
  raw.pick(record);
  session?.face("raw");
  return { ok: true };
}
void badMark.check();
window.__galleryViewNow = () => ({ x: scroll.scrollLeft, y: scroller.at, top: null, row: scroller.topRow(), record: raw.now() });
addEventListener("pagehide", () => leaveView(slug, window.__galleryViewNow()));
window.__galleryEditReload = async () => {
  if (pendingWrites()) {
    await settleWrites(HOLD_WITHIN);
    if (pendingWrites()) return session?.notice({ text: t("页面上的修改还没有存好，请稍后再试"), tone: "error" });
  }
  keepView(slug, window.__galleryViewNow());
  if (session) session.reload();
  else location.reload();
};

// ---------- the look ----------
// The view resized: whether the frozen columns still leave room for the rest (laid out again when that changed).
addEventListener("resize", () => layout());
addEventListener("doc-theme-request", (event) => {
  const theme = event.detail?.theme;
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
});

// ---------- the stream: how far the index read, the file changed, the icon ----------
let lastData = null; // what the stream said last of the index (a generation the page may not have taken yet)
const events = new EventSource(`${config.base}/__gallery/events?slug=${encodeURIComponent(slug)}`);
events.onmessage = (event) => {
  const text = String(event.data);
  const space = text.indexOf(" ");
  const kind = space < 0 ? text : text.slice(0, space);
  const rest = space < 0 ? "" : text.slice(space + 1);
  if (kind === "data") {
    let said;
    try {
      said = JSON.parse(rest);
    } catch {
      return;
    }
    lastData = said;
    if (said.gen !== state.gen) return refresh();
    state.done = state.done || said.done;
    state.progress = said.progress;
    state.fileTotal = Math.max(state.fileTotal, said.total);
    if (!active() && shown.key === specKey() && said.total > shown.total) {
      const wasEnd = scroller.atEnd();
      const before = shown.total;
      shown.total = said.total;
      rowsCame(before, shown.total, wasEnd);
      for (const kept of shown.pages.values()) if (kept.partial) kept.at = 0;
      layout(); // the row numbers' column as wide as the count says now
    }
    followEnd(); // counted whole now: a cell sent to the end stays where it went
    drawCount();
    drawStatus();
    tellBar();
  } else if (kind === "report") {
    reported = rest.split(" ")[0] || reported; // (split-live: caughtUp)
    // A version the page does not know (another program's write, another tab's edit): its rows asked for again; one an
    // edit of this page's made is known from the edit's answer (a write still on its way: its answer says).
    if (rest.split(" ")[0] !== state.version && !writer.pending) {
      refresh();
      calcFoot?.ask();
    }
  } else if (kind === "writing") {
    // How far a write that copies the file has gone: a structure change's rewrite on its bar over the table, any other on
    // the pill at the bottom.
    if (structure?.busy()) structure.writing(rest);
    else paste.writing(rest);
  } else if (kind === "icon") {
    try {
      state.icon = JSON.parse(rest);
    } catch {
      return;
    }
    session?.update();
  } else if (kind === "table") {
    // The columns' kinds changed (guessed again after another program wrote the file anew, a column renamed, another tab's
    // choice): the header's icons and the cells' reading drawn again where a kind shown changed (layout's key holds them).
    // The kind of a column the sort or a filter reads changed: the rows that show asked for again (the server sorts and
    // filters by the kinds: folder-data.mjs readingOf).
    let table;
    try {
      table = JSON.parse(rest);
    } catch {
      return;
    }
    // (The server's reading changed since it last said one, though the page drew it so at once: rows asked for while its
    // write was on its way, a sort by a formula just typed, were read as it was before. Asked for again.)
    const was = readingKey(saidTable);
    saidTable = table;
    takeTable(table);
    if (active() && readingKey(table) !== was) refresh(true);
    calcFoot?.ask();
  }
};
addEventListener("pagehide", () => events.close(), { once: true });
// What the server reads the sort's and the filters' columns as (their kinds, a status's options, a percent): the rows that
// show change with it.
// `table`: table.json as the page has it, or as the server last said it (its stream's `table`, saidTable).
function readingKey(table = state.table) {
  const columnOf = (col) => table?.columns?.find((each) => String(format === "csv" ? each.at : each.key) === String(col)) ?? null;
  return JSON.stringify([...state.spec.filters.map((filter) => filter.col), state.spec.sort?.col ?? null].map((col) => {
    // (A formula column's: its formula and what it reads, own-columns.mjs ownSig.)
    if (ownId(col) !== null && table?.columns?.some((each) => each.virtual && each.id === ownId(col))) return ["formula", ownSig(table.columns, ownId(col), (each) => (format === "csv" ? each.at : each.key))];
    const column = columnOf(col);
    return column ? [column.type, column.numberFormat?.format === "percent", column.type === "select" ? (column.options ?? []).map((option) => option.name) : null] : null;
  }));
}
// The file changed (appended, written anew, written by an edit): the window asked for again; the answer says which (its
// generation). `all`: every page kept is stale (rows put in or taken out: the rows after moved).
function refresh(all = false) {
  for (const kept of shown.pages.values()) kept.at = 0, kept.partial = true;
  if (all) {
    for (const [page] of shown.pages) if (page !== Math.floor(scroller.topRow() / PAGE)) shown.pages.delete(page);
  }
  const top = scroller.topRow();
  const page = Math.floor(top / PAGE);
  ask(page, specKey());
  // The next page too where the window reaches into it, never one past the rows (its answer would count rows not there).
  if (page !== Math.floor((top + 40) / PAGE) && (page + 1) * PAGE < scroller.count) ask(page + 1, specKey());
}

// ---------- the table's controls (U8 of the table plan: grid-control.mjs, structure.mjs) ----------
// What the table core's controller (src/shared/grid/controller.mjs) reads and does on this page: the cells' words as the
// file has them, a range written as a paste writes (paste.mjs write: a CSV's in one batch, a JSONL's too), a cell opened as
// the page opens one (openAt: a field, a card, a row not read yet waited for), a row's menu structure.mjs's.
const controlHost = {
  editable: () => state.mode === "grid" && !shown.refused && !heldNow(),
  text(r, c) {
    const row = rowAtPlace(r);
    const column = geo.cols[c];
    return row && column ? wordsAt(row, column) : "";
  },
  // (False: refused, said: the core says no 已向下填充 after it.)
  write(cells) {
    if (structure?.held()) return false;
    return paste.write(cells);
  },
  addsRows: () => false,
  toggle() {},
  open() {},
  edit: (r, c, init) => openAt(r, c, init ?? null),
  editing: () => Boolean(editing || cardTyping()),
  endEdit: () => finishEditing(),
  rowMenu: (r, anchor) => structure?.rowMenu(r, anchor, controls?.control.selection() ?? null),
  // 单击格子先选中 (表格设置; table.json's view.clickEdit: true, turned off): a press edits at once.
  clickEdit: () => state.table?.view?.clickEdit === true,
  say: (words) => session?.notice({ text: words, tone: "info" }),
  // (A formula column's cell opened: Enter, F2, a second press. Never: its words are worked out, formula-column.mjs.)
  formulaSaid: () => t("公式列的格子不能改；改公式在这一列的菜单里"),
};
// A cell's words, the page's own way (a JSONL's object or array as JSON; a row of no cells: none).
function wordsAt(row, column) {
  if (!row || !column || !isCells(row, format)) return "";
  const value = cellAt(row, column, format);
  if (value.missing) return "";
  if (format === "csv" || !value.node) return value.text;
  return value.node[0] === "o" || value.node[0] === "a" ? cellOf(value.node, Infinity) : editWords(value.node);
}
// What the core asks of a row not read yet (./surface.mjs wait): a cell opened (its field waits for the row: MF-13's
// pendingOpen), an input method's word or a key while one waits (kept, handed on once it opens). True: taken.
function waitFor(r, c, request) {
  if (!cursor || cursor.place !== r || cursor.col !== c) setCursor(r, c);
  if (request.edit !== undefined) {
    openCursor(request.edit ?? null);
    return true;
  }
  if (typeof request.words === "string") {
    if (!pendingOpen) return false;
    pendingOpen.keys.push(...[...request.words].map((key) => ({ key, shift: false, ctrl: false, meta: false, alt: false })));
    markWait();
    return true;
  }
  return request.key ? pendingKey(request.key) : false;
}
// The column at `key` (a CSV's place, a JSONL's key) selected, the cell framed in the row the keys were at (the first), once
// it shows (a rewrite's answer reads the file anew: tried a while).
function selectColumn(key, tries = 40) {
  const at = geo.cols.findIndex((column) => String(column.key) === String(key));
  if (at < 0 || !controls) {
    if (tries > 0) setTimeout(() => selectColumn(key, tries - 1), 50);
    return;
  }
  const place = Math.min(cursor?.place ?? 0, Math.max(0, scroller.count - 1));
  if (!scroller.count) return;
  controls.control.select(oneCell(place, at));
  controls.control.focus();
}
// Row number `n` selected once it shows (a row put in or moved: its answer's number), the cell in the column the keys were at.
function selectRow(n) {
  const col = Math.min(cursor?.col ?? 0, Math.max(0, geo.cols.length - 1));
  waitRow(n, () => {
    const place = active() ? rowsNumbered(n)[0]?.place : n - 1;
    if (place === undefined || !controls) return;
    controls.control.select(oneCell(place, col));
    controls.control.focus();
  });
}
// A range emptied (a cut: Delete's), the core's way; a cut of rows read as it was made (grid-control.mjs: `named`, { rows,
// columns, gen }), those rows' cells by their records, wherever they stand now (paste.mjs write). The cells of formula
// columns of Gallery's own skipped (copied, never emptied), how many said; a cut of those alone empties nothing (said why).
function clearArea(area, named = null) {
  const cols = named?.columns ?? geo.cols;
  const cells = [];
  for (let r = area.top; r <= area.bottom; r++) for (let c = area.left; c <= area.right; c++) if (cols[c]?.own === undefined) cells.push({ r, c, text: "" });
  const skipped = ownColumnsIn(area, cols) * (area.bottom - area.top + 1);
  if (!cells.length) return void (skipped && ownCells());
  if (named && structure?.held()) return;
  if ((named ? paste.write(cells, named) : controlHost.write(cells)) === false || !skipped) return;
  session?.notice({ text: t("已剪切 {0} 格，公式列的 {1} 格只复制、没有清空", countSaid(cells.length), countSaid(skipped)), tone: "info" });
}
// The page's header for the core's header and its menus (head.mjs, column-menu.mjs, insert.mjs: grid-host.mjs's host and
// what a data file's table adds to it).
function hostOfTable() {
  Object.assign(grid.host, {
    editable: () => state.mode === "grid" && !shown.refused && !heldNow(),
    closeMenus: () => {
      grid.close();
      if (menuOpen()) closeMenu();
    },
    cycleSort(id) {
      const prop = grid.propById(id);
      if (!prop) return;
      const sort = state.spec.sort;
      const on = sort && String(sort.col) === String(prop.key);
      setSpec({ ...state.spec, sort: !on ? { col: prop.key, desc: false } : !sort.desc ? { col: prop.key, desc: true } : null });
    },
    filterBy: (prop) => prop?.column && filters?.add(prop.column),
    freezeOf: (at) => ({ at, wanted: geo.frozen, fits: fitsFrozen, set: setFrozen }),
    hiddenColumns: () => allColumns().filter((column) => tableColumn(column)?.hidden).map((column) => propOf(column).id),
    // (A column put in, taken out, moved: grid-host.mjs's, a formula column's its own, the file's structure.mjs's.)
    insertRow: (r, side) => structure?.insertRow(r, side),
    renameOption: (propId, optionId, name, opts) => structure?.renameOption(propId, optionId, name, opts),
  });
}

// ---------- the table's parts of the core's (U6 of the unified tables: docs/folders.md "The table's page") ----------
// Loaded the first time a table is drawn (parts.mjs; a table's page has them already, table.mjs; a JSONL's records draw none:
// a 1 GB file's first screen loads none of them), each given what of the page it reads and does: the page's host of the core (grid-host.mjs: its column menus' changes made
// table.json's), the header (column-head.mjs), the cells by kind (cell-kinds.mjs), the calculation row (calc-foot.mjs),
// 表格设置 (table-settings.mjs), a filter's card (filter-card.mjs), the file's structure changed from the table
// (structure.mjs), the table's controls (grid-control.mjs: the core's selection, keys, clipboard, a row's handle, the +).
let partsLoading = null;
function loadParts() {
  partsLoading ??= (slot.parts ? Promise.resolve(slot.parts) : import("./parts.mjs").then((loaded) => loaded.PARTS)).then(({ hosts, kindsOf, heads, calcs, settings, filterCards, structures, controlsOf, formulas: own }) => {
    formulas = own.createFormulaColumns({
      format,
      table: () => state.table,
      setTable: (table) => takeTable(table),
      write: (body) => grid.write(body),
      notice: (text, tone) => session?.notice({ text, tone }),
      open: (key) => {
        const column = allColumns().find((each) => String(each.key) === key);
        if (column && !tableColumn(column)?.hidden) head?.open(column, "edit");
      },
      forget: (key) => {
        const spec = state.spec;
        if (String(spec.sort?.col) !== key && !spec.filters.some((filter) => String(filter.col) === key)) return;
        setSpec({ ...spec, sort: String(spec.sort?.col) === key ? null : spec.sort, filters: spec.filters.filter((filter) => String(filter.col) !== key) });
      },
      columns: () => allColumns().map(propOf),
    });
    useOwnCells(formulas.cell);
    grid = hosts.createGridHost({
      root, format, base: config.base, slug, token: config.token,
      columns, all: allColumns, propOf, table: () => state.table,
      setTable: (table) => takeTable(table),
      onState: () => session?.update(),
      patch: patchColumn,
      rename: renameTo,
      sort: (prop, dir) => setSpec({ ...state.spec, sort: { col: prop.key, desc: dir === "desc" } }),
      notice: (text, tone) => session?.notice({ text, tone }),
      sample,
      words: (row, column) => (isCells(row, format) ? (cellAt(row, column, format).missing ? null : cellAt(row, column, format).text) : null),
      formulas: () => formulas,
      structure: () => structure,
    });
    useCoreStack({ open: () => grid.anyOpen(), close: () => grid.close() });
    hostOfTable();
    structure = structures.createStructure({
      format, state, writer, root, chipsRow,
      allColumns, columns, propOf,
      rowAt: rowAtPlace, openedOn,
      readRows: (places) => paste.read(places),
      active, prepare: prepareOp,
      notice: (text, tone) => session?.notice({ text, tone }),
      grid,
      layout: () => {
        laid = "";
        layout();
      },
      finishEditing, anchors,
      headOf: (column) => [...(headRow?.querySelectorAll(":scope > .dv-th") ?? [])].find((th) => th.dataset.col === String(column.key)) ?? null,
      select: (sel) => controls?.control.select(sel, { reveal: false }),
      selectColumn, selectRow,
      tableColumnOf: (key) => tableColumn({ key }),
      setOrder: (ids) => {
        state.table = { ...(state.table ?? { rev: 0, columns: [] }), order: ids };
        laid = "";
        layout();
        grid.write({ order: ids });
      },
      carry: (row) => ({
        h: carried(row.n, row.h),
        ...(row.prev === undefined ? {} : { prev: carried(row.n - 1, row.prev) }),
        ...(row.next === undefined ? {} : { next: carried(row.n + 1, row.next) }),
        ...(row.version === undefined ? {} : { version: carriedVersion(row.version) }),
      }),
      count: () => scroller.count,
      headerCtx, openMenu,
      rawItem: (places) => raw.menuItem(places),
    });
    controls = controlsOf.createDataControl({
      scroll, stage, grid,
      surface: {
        scroll, scroller, head: HEAD, rowHeight: ROW,
        geometry: () => geo,
        column: (c) => (geo.cols[c] ? propOf(geo.cols[c]) : null),
        cellNode: (r, c) => drawnCell(r, c),
        rowOf: (r) => {
          const row = rowAtPlace(r);
          return row && isCells(row, format) ? row : null;
        },
        revealColumn,
        paint: paintSelection,
        waiting: () => pendingOpen !== null,
        wait: waitFor,
        on: () => state.mode === "grid",
        headCell: (c) => (headRow ? cellsOf.get(headRow)?.get(c) ?? null : null),
        frame: () => body,
        drawnRows: () => [...drawnRows].filter(([, drawn]) => drawn.row && drawn.node.isConnected).sort((a, b) => a[0] - b[0]).map(([r, drawn]) => ({ r, node: drawn.node })),
        frozenRoom,
        after: ADD_WIDTH,
        dragging: (on) => root.classList.toggle("dv-dragging", on),
        busy: () => Boolean(editing || cardTyping() || structure?.busy() || state.mode !== "grid"),
      },
      host: controlHost,
      beforeKey,
      wordsAt: (row, c) => wordsAt(row, typeof c === "number" ? geo.cols[c] : c),
      columnsNow: () => geo.cols.slice(),
      gen: () => state.gen,
      rowAt: rowAtPlace,
      rowsFor: (seen, first, last) => paste.rowsFor(seen, first, last),
      copied: (words) => paste.copied(words),
      clear: clearArea,
      ownIn: (area) => ownColumnsIn(area),
      say: (words, tone) => session?.notice({ text: words, tone }),
      rowMenu: (r, anchor, { pick = false } = {}) => {
        if (pick) controls.control.pickRow(r);
        structure.rowMenu(r, anchor, controls.control.selection());
      },
      canReorder: () => !active() && !structure.busy() && controlHost.editable(),
      moveRow: (from, to, side) => structure.moveRow(from, to, side),
      layer: () => grid.layer,
      held: () => structure.held(),
      closeMenus: () => grid.host.closeMenus(),
    });
    head = heads.createColumnHead({
      host: grid.host, surface: controls.surface, propOf, placeCell, columns,
      sort: () => state.spec.sort,
      renames: renamesOf,
      newColumn: (th, at) => controls.insert?.newColumn(th, at),
      finishEditing,
      relayout: () => layout(),
    });
    calcFoot = calcs.createCalcFoot({
      host: grid.host, stage, base: config.base, slug, token: config.token,
      table: () => state.table,
      setCalc: (prop, kind) => {
        if (prop.id.startsWith("~")) return;
        const calc = { ...(state.table?.view?.calc ?? {}) };
        if (kind) calc[prop.id] = kind;
        else delete calc[prop.id];
        patchView({ calc });
        grid.write({ view: { calc: { [prop.id]: kind ?? "none" } } });
        calcFoot.redrawCells();
        calcFoot.ask(true);
      },
      spec: () => state.spec,
      cols: () => geo.cols,
      propOf, placeCell,
      drawnColumns: () => [...drawnColumns()],
      numWidth: () => geo.num,
    });
    settingsUi = settings.createTableSettings({
      host: grid.host, format,
      dialect: () => state.dialect,
      setDialect,
      columns: allColumns, shownColumns: columns, propOf,
      frozen: () => frozenWanted(),
      fits: fitsFrozen,
      setFrozen,
      calcShown: () => state.table?.view?.showCalc !== false,
      setCalcShown: (on) => {
        patchView({ showCalc: on });
        grid.write({ view: { showCalc: on } });
        if (on) calcFoot.ask(true);
      },
      redetect: () => grid.write({ redetect: true }),
      // 单击格子先选中: on unless table.json's view.clickEdit (turned off: a press edits at once).
      selectFirst: () => state.table?.view?.clickEdit !== true,
      setSelectFirst: (on) => {
        patchView({ clickEdit: !on });
        grid.write({ view: { clickEdit: !on } });
      },
    });
    filters = filterCards.createFilterCard({
      host: grid.host,
      spec: () => state.spec,
      setSpec,
      keepSpec: (spec) => {
        state.spec = spec;
      },
      drawChips, layout, chips,
      columns: allColumns, propOf, opSaid, takesValue,
    });
    parts = { kinds: kindsOf };
    // The widths a JSONL's records measured before its parts came (widthOf, in layout) measured again with them: where a
    // column's cells stand is theirs (alignNow), and a centered one's width has the room of its sort's button on both sides.
    state.widths = new Map();
    laid = "";
    layout();
    calcFoot.ask(true);
  });
  return partsLoading;
}

// ---------- first ----------
// A table's first screen drawn with its parts (its header, its cells by kind); a JSONL's records at once, the parts after.
if (state.mode === "grid") await loadParts().catch(() => {});
else setTimeout(() => loadParts().catch(() => {}), 400);
drawChips();
scroller.set({ count: shown.total, foot: footHeight() });
layout();
drawCount();
drawStatus();
if (handed && Number.isFinite(handed.y)) {
  scroller.scrollToAt(handed.y);
  if (Number.isFinite(handed.x)) scroll.scrollLeft = handed.x;
}
if (active()) ask(0, specKey());
ready();

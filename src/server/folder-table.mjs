import fs from "node:fs/promises";
import path from "node:path";
import { cellsOf, recordsOf } from "../formats/csv/index.mjs";
import { lineOf } from "../formats/jsonl/index.mjs";
import { OPTION_COLORS } from "../shared/database.mjs";
import { DATE_FORMS, detectColumn } from "../shared/grid/detect.mjs";
import { FORMULA_MOST, afterLoopOf, isOwn, loopOf, refsOf } from "../shared/grid/own-columns.mjs";
import { calcKinds } from "../shared/grid/query.mjs";
import { keysOf } from "../shared/json-tree.mjs";

// What Gallery keeps of a CSV's or a JSONL's columns (docs/folders.md "Kinds of a column"): each column's kind (detected from
// the file's first rows, src/shared/grid/detect.mjs, or the reader's), a status's options and their colors, a date's way of
// writing, a number's format, its alignment, width and whether it shows, the table's own settings (固定列, the calculation
// row, 单击格子先选中). Never in the file, which stays the truth (a kind is how its words are read): the DocumentStateStore's
// documents/<file id>/table.json, by the file's id (a rename or a move by Gallery or another program keeps it, as the icon
// is kept; this machine's alone). Written by the server alone, a document's one change at a time:
//   { "version": 1, "rev": <one more at each write>,
//     "header": true | false (a CSV's: whether its columns are matched by their names),
//     "columns": [{ "id": "c3", "match": { "name", "nth", "at" } (a CSV's with a header: the header cell's words, which one of
//                   that name, its place when last seen) | { "at" } (a CSV's with none, or past its header) | { "key" } (a
//                   JSONL's),
//                   "type": "text" | "number" | "select" | "date" | "url" | "value" (a JSONL's objects and arrays, fixed),
//                   "detected": true (Gallery's guess, guessed again when another program writes the file anew) | false
//                   (the reader's: never guessed again), "dateForm", "numberFormat", "align", "options": [{ id, name,
//                   color }], "width", "hidden", "name" (a CSV with no header: the reader's own name for it),
//                   "gone": true (a header's name not in the file now, kept while it holds a choice of the reader's or a
//                   formula names it) }
//                 | { "id", "virtual": true, "type": "formula", "formula", "name", "after" (the id of the column it follows;
//                   null the first; none past the last), "numberFormat", "align", "width", "hidden" } (a column of Gallery's
//                   own: docs/folders.md "A formula column"; matched with nothing of the file, kept as it is) ],
//     "order": [ids] (a JSONL's columns as the reader put them), "view": { frozen, showCalc, calc: { <id>: kind }, clickEdit } }
// A column is found again by its match: a header's name (the nth of that name), a place, a key. A header the file names
// otherwise now (another program renamed or moved it) is a new column, guessed; one Gallery itself renamed (its row 0
// written, the count of cells the same; or the reader in its raw lines, a name in place of one now gone: renamedInPlace) keeps
// its settings by its place (follow). 第一行是表头 turned on or off: the columns
// did not move, so each keeps its settings by its place. The page's changes come as one column's or the view's at a time
// (applySetting: every field and value checked, the whole refused when one is not fine); a formula column is made ({ create }),
// changed ({ column, set }) and taken away ({ remove }) so too, its formula FORMULA_MOST characters at most, never one of a
// loop (formulas naming one another round).

/** The kinds a reader may give a column of a data file (公式 only to a column of Gallery's own: a new one, { create }). */
export const DATA_TYPES = Object.freeze(["text", "number", "select", "date", "url", "formula"]);
/** What the calculation row may work out of a column (the database's kinds less a checkbox's). */
export const CALC_KINDS = Object.freeze(["none", "count", "filled", "empty", "unique", "pctFilled", "sum", "avg", "min", "max", "range", "earliest", "latest"]);
/** What a column of `type` may count (the database's calcKinds: shared/grid/query.mjs; a JSONL's value's a text's), "none" left out. */
export const calcKindsOf = (type) => calcKinds({ type: type === "value" ? "text" : type }).flat().filter((kind) => kind !== "none");
/** table.json written is this large at most. */
export const TABLE_BYTES = 1024 * 1024;
/** A name (a column's, an option's) is this long at most; a column has this many options at most. */
export const NAME_MOST = 200;
export const OPTIONS_MOST = 200;
/** A column's width, px. */
export const WIDTH_LEAST = 40;
export const WIDTH_MOST = 2000;
/** The columns a header no longer names kept, at most (those holding a choice of the reader's). */
export const GONE_MOST = 200;
/** The first rows a kind is guessed from, and the bytes read past the first window for them at most. */
export const SAMPLE_ROWS = 300;
export const SAMPLE_BYTES = 1024 * 1024;

const ALIGNS = ["left", "center", "right"];
const NUMBER_FORMATS = ["number", "thousands", "percent", "cny", "usd"];
const NUMBER_DISPLAYS = ["number", "bar", "stars"];
const TYPE_FIELDS = ["type", "dateForm", "options"];
const COLUMN_FIELDS = ["type", "dateForm", "numberFormat", "align", "options", "width", "hidden", "name"];
// A column of Gallery's own (公式): its own fields, which no column of the file takes.
const OWN_FIELDS = ["virtual", "formula", "after"];
// What a column of Gallery's own keeps (table.json's, and what a page may set of one).
const OWN_KEPT = ["formula", "after", "name", "numberFormat", "align", "width", "hidden"];
const VIEW_FIELDS = ["frozen", "showCalc", "calc", "clickEdit"];
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clone = (value) => JSON.parse(JSON.stringify(value));
const integer = (value) => Number.isInteger(value) && value >= 0;

/** A fresh table of no column. */
const emptyTable = () => ({ version: 1, rev: 0, columns: [] });

/** Whether a column holds something of the reader's (kept when its header goes): a choice of its, or a formula naming it (back with its id when its header does). */
const chosen = (column, named = new Set()) => column.detected === false || named.has(column.id) || ["numberFormat", "align", "width", "hidden", "name"].some((key) => column[key] !== undefined);
/** The ids the formulas of `columns` name. */
const namedByFormulas = (columns) => new Set(columns.filter(isOwn).flatMap((column) => refsOf(column.formula)));

// A match as table.json keeps it, or null for none.
function matchOf(raw) {
  if (!isObject(raw)) return null;
  if (typeof raw.key === "string") return { key: raw.key };
  if (typeof raw.name === "string") return { name: raw.name, nth: integer(raw.nth) ? raw.nth : 0, ...(integer(raw.at) ? { at: raw.at } : {}) };
  if (integer(raw.at)) return { at: raw.at };
  return null;
}

/** Table.json as read (whatever it holds: a field of no meaning dropped, a column of no id or match left out), or an empty one. */
export function normalizeTable(raw) {
  if (!isObject(raw) || !Array.isArray(raw.columns)) return emptyTable();
  const table = { version: 1, rev: integer(raw.rev) ? raw.rev : 0, ...(typeof raw.header === "boolean" ? { header: raw.header } : {}), columns: [] };
  const ids = new Set();
  for (const each of raw.columns) {
    if (!isObject(each) || typeof each.id !== "string" || !ID.test(each.id) || ids.has(each.id)) continue;
    if (each.virtual === true) {
      ids.add(each.id);
      const column = { id: each.id, virtual: true, type: "formula", formula: typeof each.formula === "string" ? each.formula : "" };
      for (const key of OWN_KEPT) if (key !== "formula" && each[key] !== undefined && each[key] !== null && (key !== "after" || typeof each.after === "string")) column[key] = clone(each[key]);
      table.columns.push(column);
      continue;
    }
    const match = matchOf(each.match);
    if (!match) continue;
    ids.add(each.id);
    const column = { id: each.id, match };
    for (const key of [...COLUMN_FIELDS, "detected", "gone"]) if (each[key] !== undefined && each[key] !== null) column[key] = clone(each[key]);
    if (column.detected !== false) column.detected = true;
    table.columns.push(column);
  }
  if (Array.isArray(raw.order)) table.order = raw.order.filter((id) => ids.has(id));
  if (isObject(raw.view)) table.view = clone(raw.view);
  return table;
}

/**
 * The columns a data file has now, as table.json matches them: a CSV's (`header`: whether its first row is one; `names` its
 * cells, `width` the most cells a row has), a JSONL's (`keys`, in the order they first come). Each { at, match } or { key, match }.
 */
export function currentColumns({ format, header = false, names = null, width = 0, keys = [] }) {
  if (format === "jsonl") return keys.map((key) => ({ key, match: { key } }));
  const named = header ? (names ?? []).map((name) => String(name ?? "").trim()) : [];
  const count = Math.max(named.length, width || 0);
  const seen = new Map();
  const out = [];
  for (let at = 0; at < count; at++) {
    if (at < named.length) {
      const nth = seen.get(named[at]) ?? 0;
      seen.set(named[at], nth + 1);
      out.push({ at, match: { name: named[at], nth, at } });
    } else out.push({ at, match: { at } });
  }
  return out;
}

// Whether table.json's match `kept` is the column `now` matches (a header's name by its name and which of that name, a place
// by its place, a key by its key).
function same(kept, now) {
  if (!kept || !now) return false; // (a column of Gallery's own: matched with nothing)
  if (now.key !== undefined || kept.key !== undefined) return kept.key === now.key;
  if (now.name !== undefined || kept.name !== undefined) return kept.name === now.name && kept.nth === now.nth;
  return kept.at === now.at;
}

// The next id of a column, past every one the table has (a gone one too: a formula may name it).
function nextId(table) {
  let most = 0;
  for (const column of table.columns) {
    const found = /^c(\d+)$/.exec(column.id);
    if (found) most = Math.max(most, Number(found[1]));
  }
  return `c${most + 1}`;
}

// Column `column`'s kind guessed again: what detect found put in place of its kind, its options and its way of dates.
function guessed(column, found) {
  for (const key of TYPE_FIELDS) delete column[key];
  Object.assign(column, clone(found));
  column.detected = true;
}

/**
 * Table `stored` matched with the columns the file has now (`current`, currentColumns'): each found again by its match (or,
 * with a header, a place past it now named); one not found a new column of a kind guessed (`guess(column)`: the column's
 * now, detect's answer); a guessed one guessed again when `again` (the file written anew by another program, its dialect
 * changed, 重新识别类型); a header's column no longer named kept `gone` while it holds a reader's choice (GONE_MOST of them),
 * else dropped. A JSONL's keys and a CSV's places not among `current` are kept as they are (the first rows need not hold
 * them all). A CSV whose `header` turned on or off keeps each column's settings by its place first. Returns the table (a copy).
 */
export function reconcileTable(stored, { format, current, header = null, guess = () => ({ type: "text" }), again = false }) {
  const table = clone(stored ?? emptyTable());
  if (format === "csv") {
    if (typeof table.header === "boolean" && table.header !== header) {
      // The columns shown (one a place: a gone one, no longer at its place, keeps its name to be found by).
      const byPlace = new Map(current.map((each) => [each.at, each.match]));
      for (const column of table.columns) {
        const at = column.match?.at;
        if (column.gone || !integer(at)) continue;
        column.match = byPlace.has(at) ? clone(byPlace.get(at)) : { at };
      }
    }
    table.header = Boolean(header);
  }
  const taken = new Set();
  const found = new Set();
  for (const now of current) {
    let column = table.columns.find((each) => !taken.has(each) && same(each.match, now.match));
    // A place past the header named since (新建列 of Gallery's, another program's header a cell longer): the same column.
    if (!column && now.match.name !== undefined) column = table.columns.find((each) => !taken.has(each) && !isOwn(each) && each.match.name === undefined && each.match.key === undefined && each.match.at === now.at);
    if (column) {
      taken.add(column);
      column.match = clone(now.match);
      delete column.gone;
      if (column.detected !== false && (again || !column.type)) guessed(column, guess(now));
      else if (!column.type) column.type = "text";
    } else {
      column = { id: nextId(table), match: clone(now.match), detected: true };
      guessed(column, guess(now));
      table.columns.push(column);
      taken.add(column);
    }
    found.add(column);
  }
  // A header's column it no longer names: kept (gone) while it holds the reader's choice, the ones gone longest dropped first
  // (and while 第一行是表头 is off: a name to be found by when it is on again).
  const kept = [];
  const gone = [];
  const referred = namedByFormulas(table.columns);
  for (const column of table.columns) {
    if (isOwn(column)) {
      kept.push(column); // (Gallery's own: nothing of the file to match)
      continue;
    }
    const named = format === "csv" && column.match.name !== undefined;
    if (found.has(column) || (!named && !column.gone)) kept.push(column);
    else if (chosen(column, referred)) gone.push(column);
  }
  const wasGone = gone.filter((column) => column.gone);
  const newlyGone = gone.filter((column) => !column.gone).map((column) => ({ ...column, gone: true }));
  table.columns = [...kept, ...[...wasGone, ...newlyGone].slice(-GONE_MOST)];
  tidy(table);
  return table;
}

// What names a column no longer there taken away (the order, the view's calculations).
function tidy(table) {
  const ids = new Set(table.columns.map((column) => column.id));
  if (table.order) table.order = table.order.filter((id) => ids.has(id));
  if (isObject(table.view?.calc)) for (const id of Object.keys(table.view.calc)) if (!ids.has(id)) delete table.view.calc[id];
}

/**
 * Table `stored` after Gallery itself wrote a CSV's header (a column renamed, 撤销 and 重做 of it): from cells `before` to
 * `after`, of one count, each column's settings moved to the name now at its place (those at `places` alone, when given: a
 * Set, renamedInPlace's). Returns the table (a copy), or null where the counts differ (matched by names then: reconcileTable).
 */
export function followHeader(stored, before, after, places = null) {
  if (!stored || !Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) return null;
  const table = clone(stored);
  if (table.header !== true) return table;
  const was = currentColumns({ format: "csv", header: true, names: before });
  const now = currentColumns({ format: "csv", header: true, names: after });
  const moves = [];
  for (const [at, each] of was.entries()) {
    if (places && !places.has(at)) continue;
    const column = table.columns.find((one) => !one.gone && !isOwn(one) && one.match.name !== undefined && same(one.match, each.match));
    if (column) moves.push([column, now[at].match]);
  }
  for (const [column, match] of moves) column.match = clone(match);
  return table;
}

/**
 * The places of a CSV's header, from cells `before` to `after` of one count written whole by the reader (B4's raw lines), whose
 * column stayed there: a name renamed in place (the name it had one fewer in the header now, the name it has one more: a column
 * renamed, never moved) and the names not changed beside one. Null when none was renamed so, or the counts differ: the columns
 * put in another order, one taken out and another put in, matched by their names (reconcileTable, U3a's), never by their places.
 */
export function renamedInPlace(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length !== after.length) return null;
  const names = (cells) => cells.map((cell) => String(cell ?? "").trim()); // (as currentColumns reads them)
  const was = names(before);
  const now = names(after);
  const countOf = (list) => list.reduce((counts, name) => counts.set(name, (counts.get(name) ?? 0) + 1), new Map());
  const wasCounts = countOf(was);
  const nowCounts = countOf(now);
  const places = new Set();
  let renamed = false;
  for (let at = 0; at < was.length; at++) {
    if (was[at] === now[at]) places.add(at);
    else if ((nowCounts.get(was[at]) ?? 0) < wasCounts.get(was[at]) && nowCounts.get(now[at]) > (wasCounts.get(now[at]) ?? 0)) {
      places.add(at);
      renamed = true;
    }
  }
  return renamed ? places : null;
}

/**
 * Table `stored` after Gallery changed its file's structure (./folder-data-structure.mjs, T4 U7): a CSV's columns follow
 * their cells to their new places (a column put in: one more, of words, named by its header's name; one taken out: its
 * settings gone with it, the journal's step keeps them), a JSONL's key renamed or taken out, an option renamed (`merge`:
 * into one the column has, the old one gone). `header`: a CSV's header cells after the change (null: none). Returns the table
 * (a copy).
 */
export function restructureTable(stored, op, { format, header = null } = {}) {
  const table = clone(stored ?? emptyTable());
  const live = table.columns.filter((column) => !column.gone && !isOwn(column));
  if (format === "csv" && op.kind.startsWith("column-")) {
    const placeOf = (at) => {
      if (op.kind === "column-insert") return at >= op.at ? at + 1 : at;
      if (op.kind === "column-delete") return at === op.at ? null : at > op.at ? at - 1 : at;
      if (at === op.from) return op.to;
      if (op.from < op.to && at > op.from && at <= op.to) return at - 1;
      if (op.from > op.to && at >= op.to && at < op.from) return at + 1;
      return at;
    };
    const now = currentColumns({ format: "csv", header: Array.isArray(header), names: header, width: 0 });
    const matchAt = (at) => clone(now[at]?.match ?? { at });
    const gone = new Set();
    // (A column taken out: the formula columns standing after it stand after the one before it, "" the first.)
    const left = op.kind === "column-delete" ? live.find((column) => column.match.at === op.at - 1)?.id ?? (op.at === 0 ? "" : null) : null;
    for (const column of live) {
      if (!integer(column.match.at)) continue;
      const at = placeOf(column.match.at);
      if (at === null) gone.add(column);
      else column.match = matchAt(at);
    }
    for (const column of gone) for (const own of table.columns) if (isOwn(own) && own.after === column.id) {
      if (left === null) delete own.after;
      else own.after = left;
    }
    table.columns = table.columns.filter((column) => !gone.has(column));
    if (op.kind === "column-insert") table.columns.push({ id: nextId(table), match: matchAt(op.at), detected: true, type: "text" });
  } else if (op.kind === "key-rename") {
    // A column of the new key the table kept (no record has it now: the rename was refused else): gone, its place taken.
    table.columns = table.columns.filter((column) => column.match?.key !== op.to);
    for (const column of table.columns) if (column.match?.key === op.from) column.match = { key: op.to };
  } else if (op.kind === "key-delete") {
    table.columns = table.columns.filter((column) => column.match?.key !== op.key);
  } else if (op.kind === "option-rename") {
    const column = live.find((each) => (format === "csv" ? each.match.at === op.at : each.match.key === op.key));
    const options = Array.isArray(column?.options) ? column.options : null;
    const old = options?.find((option) => option.name === op.from);
    if (old) {
      if (options.some((option) => option.name === op.to)) column.options = options.filter((option) => option !== old);
      else old.name = op.to;
    }
  }
  tidy(table);
  return table;
}

// The fields of a column a patch names (null: none there), the table's own lists by "#order" and "#view".
const fieldsOf = (column) => Object.fromEntries(Object.entries(column).filter(([key]) => key !== "id"));
/**
 * What tells table `before` from table `after` (a structure change's, kept in the journal's step), the columns they share
 * by the fields that differ alone (a setting the reader changed since is never put back by its 撤销): { before, after }, each
 * { columns: { id: fields | null } (null: no such column; a whole column with "#at", its place in the list, where it is
 * one side's alone), order?, view? }. None when they do not differ.
 */
export function tablePatch(before, after) {
  const a = new Map((before?.columns ?? []).map((column, at) => [column.id, { column, at }]));
  const b = new Map((after?.columns ?? []).map((column, at) => [column.id, { column, at }]));
  const sides = { before: { columns: {} }, after: { columns: {} } };
  let differs = false;
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const was = a.get(id);
    const now = b.get(id);
    if (!was || !now) {
      sides.before.columns[id] = was ? { ...fieldsOf(was.column), "#at": was.at } : null;
      sides.after.columns[id] = now ? { ...fieldsOf(now.column), "#at": now.at } : null;
      differs = true;
      continue;
    }
    const keys = new Set([...Object.keys(was.column), ...Object.keys(now.column)]);
    for (const key of keys) {
      if (JSON.stringify(was.column[key]) === JSON.stringify(now.column[key])) continue;
      (sides.before.columns[id] ??= {})[key] = was.column[key] === undefined ? null : clone(was.column[key]);
      (sides.after.columns[id] ??= {})[key] = now.column[key] === undefined ? null : clone(now.column[key]);
      differs = true;
    }
  }
  for (const key of ["order", "view"]) {
    if (JSON.stringify(before?.[key]) === JSON.stringify(after?.[key])) continue;
    sides.before[key] = before?.[key] === undefined ? null : clone(before[key]);
    sides.after[key] = after?.[key] === undefined ? null : clone(after[key]);
    differs = true;
  }
  return differs ? sides : null;
}

/** Table `stored` with one side of a tablePatch put in (its 撤销: `before`; its 重做: `after`). Returns the table (a copy). */
export function applyTablePatch(stored, side) {
  const table = clone(stored ?? emptyTable());
  for (const [id, fields] of Object.entries(side?.columns ?? {})) {
    const at = table.columns.findIndex((column) => column.id === id);
    if (fields === null) {
      if (at >= 0) table.columns.splice(at, 1);
      continue;
    }
    if (fields["#at"] !== undefined) {
      const { "#at": place, ...own } = fields;
      const column = { id, ...clone(own) };
      if (at >= 0) table.columns[at] = column;
      else table.columns.splice(Math.min(place, table.columns.length), 0, column);
      continue;
    }
    if (at < 0) continue; // a column gone since (another program's write): nothing of it to put back
    for (const [key, value] of Object.entries(fields)) {
      if (value === null) delete table.columns[at][key];
      else table.columns[at][key] = clone(value);
    }
  }
  for (const key of ["order", "view"]) {
    if (!(key in (side ?? {}))) continue;
    if (side[key] === null) delete table[key];
    else table[key] = clone(side[key]);
  }
  return table; // (each field where it stood: table.json written again as it was)
}

/**
 * What a page shows of table `table` (its columns found now, by a CSV's place or a JSONL's key, never the gone ones):
 * { rev, columns: [{ id, at | key, type, detected, … }], order?, view? }.
 */
export function shownTable(table) {
  if (!table) return null;
  const columns = [];
  for (const column of table.columns) {
    if (column.gone) continue;
    if (isOwn(column)) {
      columns.push(clone(column));
      continue;
    }
    const { match, gone, ...own } = column;
    columns.push(match.key !== undefined ? { ...own, key: match.key } : { ...own, at: match.at });
  }
  return { rev: table.rev ?? 0, ...(typeof table.header === "boolean" ? { header: table.header } : {}), columns, ...(table.order ? { order: [...table.order] } : {}), ...(table.view ? { view: clone(table.view) } : {}) };
}

const refuse = (detail) => ({ refused: detail });
// A change naming no column the table has (one of the file's, or a formula column of Gallery's own taken away).
const noColumn = () => refuse("column");

// A number's format as the database's checks read one (database-checks.mjs: format, decimals, display; nothing else).
function numberFormatFine(value) {
  if (value === null) return true;
  if (!isObject(value)) return false;
  for (const key of Object.keys(value)) if (!["format", "decimals", "display"].includes(key)) return false;
  if (value.format !== undefined && !NUMBER_FORMATS.includes(value.format)) return false;
  if (value.decimals !== undefined && value.decimals !== null && !(Number.isInteger(value.decimals) && value.decimals >= 0 && value.decimals <= 6)) return false;
  if (value.display !== undefined && !NUMBER_DISPLAYS.includes(value.display)) return false;
  return true;
}
const nameFine = (value) => typeof value === "string" && value.trim() !== "" && value.length <= NAME_MOST;

// The options a page sends for a column whose options are `before`: each { id?, name, color }, checked; a known id named
// otherwise refused (renaming an option writes the file's cells: not this way).
function optionsOf(given, before) {
  if (!Array.isArray(given) || given.length > OPTIONS_MOST) return refuse("options");
  const known = new Map((before ?? []).map((option) => [option.id, option]));
  const names = new Set();
  const ids = new Set();
  const out = [];
  let next = 1;
  for (const option of given) {
    if (!isObject(option) || !nameFine(option.name) || /[\r\n]/.test(option.name)) return refuse("options");
    const name = option.name.trim();
    if (names.has(name)) return refuse("options");
    names.add(name);
    if (option.color !== undefined && !OPTION_COLORS.includes(option.color)) return refuse("options");
    let id = option.id;
    if (id !== undefined && (typeof id !== "string" || !ID.test(id) || ids.has(id))) return refuse("options");
    if (id !== undefined && known.has(id) && known.get(id).name !== name) return refuse("option-rename");
    if (id === undefined) {
      while (known.has(`o${next}`) || ids.has(`o${next}`) || given.some((each) => each?.id === `o${next}`)) next++;
      id = `o${next++}`;
    }
    ids.add(id);
    out.push({ id, name, color: option.color ?? known.get(id)?.color ?? "default" });
  }
  return { options: out };
}

// A formula column's fields a page sends (`set`, of { create } or { column, set }) checked and put on `column`: its
// formula (FORMULA_MOST characters at most), where it stands (`after`: a column's id, "" the first, null past the last),
// its name, a number's format, alignment, width, hidden; its kind none but 公式; the other fields dropped. Returns null or
// a refusal.
function ownSet(table, column, set) {
  const has = (key) => Object.hasOwn(set, key);
  if (has("type") && set.type !== "formula") return refuse("type");
  if (has("formula") && (typeof set.formula !== "string" || set.formula.length > FORMULA_MOST)) return refuse("formula");
  if (has("after") && set.after !== null && (typeof set.after !== "string" || (set.after !== "" && (set.after === column.id || !table.columns.some((each) => each.id === set.after && !each.gone))))) return refuse("after");
  if (has("name") && (typeof set.name !== "string" || set.name.trim() === "" || set.name.length > NAME_MOST || /[\r\n]/.test(set.name))) return refuse("name");
  if (has("numberFormat") && !numberFormatFine(set.numberFormat)) return refuse("numberFormat");
  if (has("align") && set.align !== null && !ALIGNS.includes(set.align)) return refuse("align");
  if (has("width") && set.width !== null && !(Number.isInteger(set.width) && set.width >= WIDTH_LEAST && set.width <= WIDTH_MOST)) return refuse("width");
  if (has("hidden") && typeof set.hidden !== "boolean") return refuse("hidden");
  if (has("formula")) column.formula = set.formula;
  if (has("after")) {
    if (set.after === null) delete column.after;
    else column.after = set.after;
  }
  if (has("name")) column.name = set.name.trim();
  for (const key of ["numberFormat", "align", "width"]) {
    if (!has(key)) continue;
    if (set[key] === null) delete column[key];
    else column[key] = clone(set[key]);
  }
  if (has("hidden")) {
    if (set.hidden) column.hidden = true;
    else delete column.hidden;
  }
  // Formulas naming one another round (each would read the next's result for ever), or columns standing after one another
  // round: refused.
  if (loopOf(table.columns)) return refuse("cycle");
  if (afterLoopOf(table.columns)) return refuse("after");
  return null;
}

/**
 * Table `stored` changed by a page's request `body` (POST /__gallery/folder/data-table, its slug taken off): { column, set }
 * (one column, named by its id or by a match of a column the file has, `known`: currentColumns' of every column known now),
 * { view }, { order } (a JSONL's), { create } (a formula column of Gallery's own: { id? (the page's, where free), name,
 * formula, after?, numberFormat?, align?, width? }) or { remove } (a formula column's id). `format`, `header`: the file's.
 * Returns { table } (a copy, its rev one more) or { refused: what is not fine } (nothing changed). The fields of a column it
 * does not know are dropped; a formula's fields (virtual, formula, after) and the kind 公式 refused for a column of the file
 * (a formula column is a new one); id, match and detected are the server's.
 */
export function applySetting(stored, body, { format, header = false, known = [] }) {
  if (!isObject(body)) return refuse("body");
  const table = clone(stored ?? emptyTable());
  if (format === "csv") table.header = Boolean(header);
  const live = table.columns.filter((column) => !column.gone);
  if (body.create !== undefined) {
    const given = body.create;
    if (!isObject(given)) return refuse("body");
    if (typeof given.name !== "string") return refuse("name");
    if (typeof given.formula !== "string") return refuse("formula");
    const free = typeof given.id === "string" && ID.test(given.id) && !table.columns.some((each) => each.id === given.id);
    const column = { id: free ? given.id : nextId(table), virtual: true, type: "formula", formula: "" };
    table.columns.push(column);
    const { id: _id, ...set } = given;
    for (const key of Object.keys(set)) if (!OWN_KEPT.includes(key)) delete set[key];
    const made = ownSet(table, column, set);
    if (made) return made;
  } else if (body.remove !== undefined) {
    const at = table.columns.findIndex((each) => each.id === body.remove && isOwn(each));
    if (at < 0) return noColumn();
    const [gone] = table.columns.splice(at, 1);
    // Those that stood after it stand where it stood.
    for (const column of table.columns) {
      if (!isOwn(column) || column.after !== gone.id) continue;
      if (gone.after === undefined) delete column.after;
      else column.after = gone.after;
    }
    tidy(table);
  } else if (body.column !== undefined) {
    if (!isObject(body.set)) return refuse("body");
    let column = null;
    if (typeof body.column === "string") column = live.find((each) => each.id === body.column) ?? null;
    else {
      const asked = matchOf(body.column);
      const now = asked && known.find((each) => same(each.match, asked));
      if (now) {
        column = live.find((each) => same(each.match, now.match)) ?? null;
        if (!column) {
          column = { id: nextId(table), match: clone(now.match), type: "text", detected: true };
          table.columns.push(column);
        }
      }
    }
    if (!column) return noColumn();
    const set = body.set;
    if (isOwn(column)) {
      const own = {};
      for (const key of [...OWN_KEPT, "type"]) if (Object.hasOwn(set, key)) own[key] = set[key];
      const made = ownSet(table, column, own);
      if (made) return made;
      table.rev = (table.rev ?? 0) + 1;
      if (Buffer.byteLength(tableText(table)) > TABLE_BYTES) return refuse("large");
      return { table };
    }
    for (const key of OWN_FIELDS) if (set[key] !== undefined) return refuse("formula");
    const has = (key) => Object.hasOwn(set, key);
    if (has("type")) {
      if (column.type === "value") return refuse("value");
      if (set.type === "formula") return refuse("formula");
      if (!DATA_TYPES.includes(set.type)) return refuse("type");
    }
    if (has("dateForm") && !DATE_FORMS.includes(set.dateForm)) return refuse("dateForm");
    if (has("numberFormat") && !numberFormatFine(set.numberFormat)) return refuse("numberFormat");
    if (has("align") && set.align !== null && !ALIGNS.includes(set.align)) return refuse("align");
    if (has("width") && set.width !== null && !(Number.isInteger(set.width) && set.width >= WIDTH_LEAST && set.width <= WIDTH_MOST)) return refuse("width");
    if (has("hidden") && typeof set.hidden !== "boolean") return refuse("hidden");
    if (has("name")) {
      // A name of Gallery's own: a CSV's column with no header cell to hold one.
      if (format !== "csv" || (table.header && column.match.name !== undefined)) return refuse("name");
      if (set.name !== null && (typeof set.name !== "string" || set.name.length > NAME_MOST || /[\r\n]/.test(set.name))) return refuse("name");
    }
    let options = null;
    if (has("options")) {
      const made = optionsOf(set.options, column.options);
      if (made.refused) return made;
      options = made.options;
    }
    if (has("type")) {
      column.type = set.type;
      // What the column's foot counted that its new kind does not (a sum of words): none.
      const calc = table.view?.calc;
      if (isObject(calc) && calc[column.id] && !calcKindsOf(set.type).includes(calc[column.id])) {
        delete calc[column.id];
        if (!Object.keys(calc).length) delete table.view.calc;
      }
    }
    if (has("dateForm")) column.dateForm = set.dateForm;
    if (column.type === "date" && !column.dateForm) column.dateForm = "YYYY-MM-DD";
    if (options) column.options = options;
    if (column.type === "select" && !column.options) column.options = [];
    for (const key of ["numberFormat", "align", "width", "name"]) {
      if (!has(key)) continue;
      if (set[key] === null || (key === "name" && set[key].trim() === "")) delete column[key];
      else column[key] = key === "name" ? set[key].trim() : clone(set[key]);
    }
    if (has("hidden")) {
      if (set.hidden) column.hidden = true;
      else delete column.hidden;
    }
    if (["type", "dateForm", "options", "numberFormat"].some(has)) column.detected = false;
  } else if (body.view !== undefined) {
    if (!isObject(body.view)) return refuse("body");
    const view = isObject(table.view) ? table.view : {};
    const given = body.view;
    const has = (key) => Object.hasOwn(given, key);
    if (has("frozen") && !(Number.isInteger(given.frozen) && given.frozen >= 0 && given.frozen <= Math.max(live.length, known.length))) return refuse("frozen");
    for (const key of ["showCalc", "clickEdit"]) if (has(key) && typeof given[key] !== "boolean") return refuse(key);
    if (has("calc")) {
      if (!isObject(given.calc)) return refuse("calc");
      // A kind the column's kind counts (the database's calcKinds: a sum of a number's, the earliest of a date's).
      const kinds = new Map(live.map((column) => [column.id, column.type]));
      for (const [id, kind] of Object.entries(given.calc)) if (!kinds.has(id) || (kind !== null && kind !== "none" && !calcKindsOf(kinds.get(id) ?? "text").includes(kind))) return refuse("calc");
    }
    for (const key of VIEW_FIELDS) {
      if (!has(key)) continue;
      if (key === "calc") {
        const calc = isObject(view.calc) ? view.calc : {};
        for (const [id, kind] of Object.entries(given.calc)) {
          if (kind === null || kind === "none") delete calc[id];
          else calc[id] = kind;
        }
        if (Object.keys(calc).length) view.calc = calc;
        else delete view.calc;
      } else view[key] = given[key];
    }
    table.view = view;
  } else if (body.order !== undefined) {
    // A JSONL's columns put in another order (its file has none of its own); a CSV's order is its file's.
    if (format !== "jsonl" || !Array.isArray(body.order)) return refuse("order");
    const ids = new Set(live.map((column) => column.id));
    if (body.order.some((id) => typeof id !== "string" || !ids.has(id)) || new Set(body.order).size !== body.order.length) return refuse("order");
    table.order = [...body.order];
  } else return refuse("body");
  table.rev = (table.rev ?? 0) + 1;
  if (Buffer.byteLength(tableText(table)) > TABLE_BYTES) return refuse("large");
  return { table };
}

/** Table.json's text. */
export const tableText = (table) => `${JSON.stringify(table, null, 1)}\n`;

/**
 * What a table kept of one file (from a record 待确认 decided: the registry's merge) merged into another's: `mine` (into's)
 * kept whole, each of `theirs`'s columns added that `mine` has no column of the same match for (another id where its own is
 * taken), its view's settings where `mine`'s has none. Null for two that are no tables (kept beside).
 */
export function mergeTables(mine, theirs) {
  if (!isObject(mine) || !isObject(theirs) || !Array.isArray(mine.columns) || !Array.isArray(theirs.columns)) return null;
  const into = normalizeTable(mine);
  const from = normalizeTable(theirs);
  for (const column of from.columns) {
    // (A formula column of theirs where its id is free: its formula names columns by their ids, another id would break it.)
    if (isOwn(column)) {
      if (!into.columns.some((each) => each.id === column.id)) into.columns.push(column);
      continue;
    }
    if (into.columns.some((each) => same(each.match, column.match))) continue;
    const id = into.columns.some((each) => each.id === column.id) ? nextId(into) : column.id;
    into.columns.push({ ...column, id });
  }
  if (isObject(from.view)) into.view = { ...from.view, ...(into.view ?? {}) };
  into.rev = Math.max(into.rev, from.rev) + 1;
  tidy(into);
  return into;
}

/**
 * Table `stored` of a file converted (转换为 › of a CSV into a JSONL or back) as the converted file's: each column's settings
 * found again in it by its place (a CSV's into the JSONL's key at that place, `keys` its first line's keys in order: the
 * header's name, the name and " 2" for a second of it, 列 N for none) or its key (a JSONL's into the CSV's header cell of that
 * name, `header` its first record's cells); the ids kept (a calculation names them), the kinds guessed again where Gallery
 * guessed them (another file, other words: a JSONL's numbers are a CSV's words), the reader's kept, the formula columns of
 * Gallery's own as they are; a CSV's own names for columns of no header, a JSONL's order dropped.
 * Returns the new table, or null for nothing to carry.
 */
export function carriedTable(stored, { from, to, keys = [], header = [] }) {
  if (!stored || !Array.isArray(stored.columns)) return null;
  const table = { version: 1, rev: 1, ...(to === "csv" ? { header: true } : {}), columns: [] };
  const COLUMN_KEY = /^(?:列|Column) \d+$/;
  for (const column of stored.columns) {
    if (column.gone) continue;
    // A formula column of Gallery's own goes as it is (its formula names the columns by their ids, kept).
    if (isOwn(column)) {
      table.columns.push(clone(column));
      continue;
    }
    let match = null;
    if (from === "csv" && to === "jsonl") {
      const at = column.match.at;
      const key = integer(at) ? keys[at] : undefined;
      if (typeof key !== "string") continue;
      const name = column.match.name;
      // The key the conversion gave the header's cell at that place (still that name: the file not moved since it was read).
      const fits = name === undefined ? true : name === "" ? COLUMN_KEY.test(key) : key === name || (key.startsWith(`${name} `) && /^\d+$/.test(key.slice(name.length + 1)));
      if (!fits) continue;
      match = { key };
    } else if (from === "jsonl" && to === "csv") {
      const at = header.indexOf(column.match.key);
      if (at < 0) continue;
      match = { name: header[at].trim(), nth: 0, at };
    } else return null;
    const own = { id: column.id, match, detected: column.detected !== false };
    if (column.detected === false && column.type !== "value") for (const key of [...TYPE_FIELDS, "numberFormat"]) if (column[key] !== undefined) own[key] = clone(column[key]);
    for (const key of ["align", "width", "hidden"]) if (column[key] !== undefined) own[key] = clone(column[key]);
    if (!own.type) own.detected = true;
    table.columns.push(own);
  }
  if (!table.columns.length && !isObject(stored.view)) return null;
  if (isObject(stored.view)) table.view = clone(stored.view);
  tidy(table);
  return table;
}

/**
 * The tables of a folder's data files (each document's table.json: `fileOf(docId)`, null for an id that is none), written
 * through `write(file, text)` (the store's), one change of a document at a time.
 */
export function createFolderTables({ fileOf, write, logger = console }) {
  const queues = new Map(); // doc id -> its changes' chain
  const inQueue = (docId, job) => {
    const run = (queues.get(docId) ?? Promise.resolve()).then(job);
    const tail = run.catch(() => {});
    queues.set(docId, tail);
    void tail.then(() => {
      if (queues.get(docId) === tail) queues.delete(docId);
    });
    return run;
  };
  // A table on its way to table.json (written after the answer that needed it): what a read says until it is there.
  const writing = new Map(); // doc id -> the table
  async function read(docId) {
    if (writing.has(docId)) return clone(writing.get(docId));
    const file = fileOf(docId);
    if (!file) return null;
    try {
      return normalizeTable(JSON.parse(await fs.readFile(file, "utf8")));
    } catch {
      return null;
    }
  }
  async function put(docId, table) {
    const file = fileOf(docId);
    if (!file) throw new Error(`no document ${docId}`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await write(file, tableText(table));
  }
  // Table `next` written where it says otherwise than `before` (its rev one more; keys in any order the same); resolves to
  // the one kept. `later`: resolves before the write, which goes next in the document's queue (an opening page waits for
  // its kinds, never for the disk: a 1 GB file's first open 12 to 16 ms sooner).
  async function keep(docId, before, next, { later = false } = {}) {
    const strip = (table) => (table ? JSON.stringify({ ...table, rev: 0 }, (key, value) => (isObject(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : value)) : "");
    if (before && strip(before) === strip(next)) return before;
    const written = { ...next, rev: (before?.rev ?? 0) + 1 };
    const warn = (error) => logger.warn?.(`[gallery] table.json not written: ${error.message}`);
    if (!later) {
      await put(docId, written).catch(warn);
      return written;
    }
    writing.set(docId, written);
    void inQueue(docId, () => put(docId, written)).catch(warn).finally(() => {
      if (writing.get(docId) === written) writing.delete(docId);
    });
    return written;
  }
  return {
    read,
    /**
     * Document `docId`'s columns matched with the file's now (`facts`: reconcileTable's: format, current, header, guess,
     * again), written where they changed. Resolves to { table, shown, changed }.
     */
    reconcile: (docId, facts) => inQueue(docId, async () => {
      const before = await read(docId);
      const next = reconcileTable(before, facts);
      const table = await keep(docId, before, next, { later: true });
      return { table, shown: shownTable(table), changed: table !== before };
    }),
    /**
     * A CSV's header Gallery wrote (followHeader; the columns at `places` alone, when given), then matched again by `facts` (a
     * column put or taken away; the rest by their names).
     */
    follow: (docId, { before: cells, after, facts, places = null }) => inQueue(docId, async () => {
      const before = await read(docId);
      const moved = followHeader(before, cells, after, places) ?? before;
      const next = reconcileTable(moved, facts);
      const table = await keep(docId, before, next);
      return { table, shown: shownTable(table), changed: table !== before };
    }),
    /**
     * Document `docId`'s table as `make(table)` makes it (a structure change's: restructureTable, applyTablePatch; null: as it
     * is), written where it changed. Resolves to { table, shown, changed, patch } (`patch`: tablePatch of before and after).
     */
    change: (docId, make) => inQueue(docId, async () => {
      const before = await read(docId);
      const next = make(before);
      if (!next) return { table: before, shown: shownTable(before), changed: false, patch: null };
      const table = await keep(docId, before, next);
      return { table, shown: shownTable(table), changed: table !== before, patch: tablePatch(before, table) };
    }),
    /** A page's change (applySetting). Resolves to { ok: true, table, shown } or { ok: false, reason: "bad", detail }. */
    set: (docId, body, facts) => inQueue(docId, async () => {
      const before = await read(docId);
      const made = applySetting(before, body, facts);
      if (made.refused) return { ok: false, reason: "bad", detail: made.refused };
      const table = { ...made.table, rev: (before?.rev ?? 0) + 1 };
      await put(docId, table);
      return { ok: true, table, shown: shownTable(table) };
    }),
    /**
     * Document `fromId`'s table carried to `toId`, the file it was converted into (`file`: its path; carriedTable's `from`,
     * `to`): the converted file's first line (a JSONL's keys) or first record (a CSV's header) read. Resolves to whether one was written.
     */
    async carry(fromId, toId, { from, to, file }) {
      const stored = await read(fromId);
      if (!stored || !file) return false;
      const head = await fs.open(file, "r").then(async (handle) => {
        try {
          const buffer = Buffer.alloc(SAMPLE_BYTES);
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
          return buffer.subarray(0, bytesRead).toString("utf8").replace(/^﻿/, "");
        } finally {
          await handle.close();
        }
      }).catch(() => "");
      let keys = [];
      let header = [];
      if (to === "jsonl") keys = keysOf(lineOf(head.split("\n")[0] ?? "").value);
      else {
        const [first] = recordsOf(head, { quote: '"', eol: "\n", cut: head.length >= SAMPLE_BYTES });
        header = first ? cellsOf(first.text, { delimiter: ",", quote: '"' }).cells : [];
      }
      const table = carriedTable(stored, { from, to, keys, header });
      if (!table) return false;
      await inQueue(toId, () => put(toId, table));
      return true;
    },
  };
}

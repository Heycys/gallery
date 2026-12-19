import { cellText, cellsOf } from "../formats/csv/index.mjs";
import { asciiStyle, parseJson, quoteJson, respelt } from "../shared/json-tree.mjs";

// A data file's structure changed (docs/folders.md "Changing a data file's structure"; T4 U7): what each row of a CSV or a
// JSONL becomes when a column is put in, moved or taken out, a key renamed or taken out, or an option renamed. Pure: a row's
// text in, its new text out (null: the row as it is), a row that cannot be written so thrown (`refusal`: one of
// folder-data.mjs EDIT_REFUSALS). Only the cells or entries the change moves change; every other byte of the row is the
// row's own (a CSV's cells joined again by the delimiter that was between them, each cell's quotes and spaces in it as it
// had them; a JSONL's line cut where its entries stand, parseJson's spans).
//
// The changes (`op`):
//   { kind: "column-insert", at, name? }    a CSV's column put in before place `at` (its header named `name`)
//   { kind: "column-move", from, to }       a CSV's column at `from` moved to place `to`
//   { kind: "column-delete", at }           a CSV's column at `at` taken out
//   { kind: "key-rename", from, to }        a JSONL's top-level key renamed
//   { kind: "key-delete", key }             a JSONL's top-level key taken out
//   { kind: "option-rename", at | key, from, to }   a column's cells of option `from` written `to` (a CSV's cells whose
//                                           words are `from` once their spaces round them go, a JSONL's string values of
//                                           exactly `from`; numbers, true and false never)

/** The largest file a structure change rewrites (the plan's D9). */
export const REWRITE_MOST = 256 * 1024 * 1024;
/** The kinds of a structure change (above), each a CSV's or a JSONL's. */
export const STRUCTURE_KINDS = Object.freeze({ "column-insert": "csv", "column-move": "csv", "column-delete": "csv", "key-rename": "jsonl", "key-delete": "jsonl", "option-rename": null });

const refuse = (reason) => Object.assign(new Error(`a row not to be written (${reason})`), { refusal: reason });
const place = (value) => Number.isInteger(value) && value >= 0 && value < 5000;
const word = (value) => typeof value === "string" && value.length <= 2000 && !/[\r\n]/.test(value);

/**
 * Change `op` as a page sends it, checked: the op (its fields alone) or null. A column's name or a key a string of no line
 * break (a key may be empty in JSON, a header's name may be too); an option's names not empty.
 */
export function structureOp(op, format) {
  if (!op || typeof op !== "object" || !(op.kind in STRUCTURE_KINDS)) return null;
  const own = STRUCTURE_KINDS[op.kind];
  if (own && own !== format) return null;
  switch (op.kind) {
    case "column-insert": return place(op.at) && (op.name === undefined || word(op.name)) ? { kind: op.kind, at: op.at, name: op.name ?? "" } : null;
    case "column-move": return place(op.from) && place(op.to) && op.from !== op.to ? { kind: op.kind, from: op.from, to: op.to } : null;
    case "column-delete": return place(op.at) ? { kind: op.kind, at: op.at } : null;
    case "key-rename": return word(op.from) && word(op.to) && op.from !== op.to ? { kind: op.kind, from: op.from, to: op.to } : null;
    case "key-delete": return word(op.key) ? { kind: op.kind, key: op.key } : null;
    case "option-rename": {
      const where = format === "csv" ? place(op.at) : word(op.key);
      const from = typeof op.from === "string" ? op.from.trim() : "";
      const to = typeof op.to === "string" ? op.to.trim() : "";
      return where && word(op.from) && word(op.to) && from && to && from !== to ? { kind: op.kind, ...(format === "csv" ? { at: op.at } : { key: op.key }), from, to } : null;
    }
    default: return null;
  }
}

/**
 * The change that undoes `op` by working it out again (no byte of the file kept: a column put in taken out, one moved moved
 * back, a key renamed back), or null where the bytes it takes away must be kept (a column or a key taken out, an option
 * renamed: its cells' bytes, quotes and spaces in).
 */
export function reverseOf(op) {
  switch (op.kind) {
    case "column-insert": return { kind: "column-delete", at: op.at };
    case "column-move": return { kind: "column-move", from: op.to, to: op.from };
    case "key-rename": return { kind: "key-rename", from: op.to, to: op.from };
    default: return null;
  }
}

// A CSV row's cells as they stand in its text: each one's own characters (`raw`, quotes and spaces in) and words (`values`),
// or none for a row of no character (a blank line has no cell to move). A row whose quotes break RFC 4180 (one closed before
// something other than the delimiter, one inside an unquoted cell): refused (`quoted`: the rows after it hang on its quotes).
// The cells joined by the delimiter must give the row again, else it is not one to be cut so (`quoted`).
function csvCells(text, dialect) {
  if (text === "") return { raw: [], values: [], quoted: [] };
  const { cells, spans, loose } = cellsOf(text, dialect, { spans: true });
  const { quote, delimiter } = dialect;
  if (loose || (quote && spans.some((span) => !span.quoted && text.slice(span.start, span.end).includes(quote)))) throw refuse("quoted");
  const raw = spans.map((span) => text.slice(span.start, span.end));
  if (raw.join(delimiter) !== text) throw refuse("quoted");
  return { raw, values: cells, quoted: spans.map((span) => span.quoted) };
}

// A header's name as the dialect writes it (quoted where it must be), else refused (`quote`: a delimiter or a line break
// where the dialect has no quote).
function nameText(name, dialect) {
  const made = cellText(name, dialect);
  if (made === null) throw refuse("quote");
  return made;
}

/**
 * What change `op` makes of a CSV row's text `text` (the line ending and a CR before it not in it), the file read as `dialect`
 * ({ delimiter, quote }); `header`: the row is the file's header (its name goes in; an option's cells are never in it).
 * Returns the new text, or null where the row stays as it is (one shorter than the place a column goes in or is taken out
 * of: never filled up; a blank line).
 */
export function csvRow(op, text, { dialect, header = false }) {
  const { delimiter } = dialect;
  if (op.kind === "option-rename") {
    if (header) return null;
    const { raw, values, quoted } = csvCells(text, dialect);
    if (op.at >= raw.length || values[op.at].trim() !== op.from) return null;
    const made = cellText(op.to, dialect, { quoted: quoted[op.at] });
    if (made === null) throw refuse("quote");
    raw[op.at] = made;
    return raw.join(delimiter);
  }
  const { raw } = csvCells(text, dialect);
  const count = raw.length;
  if (op.kind === "column-insert") {
    if (header) {
      const name = nameText(op.name, dialect);
      if (op.at < count) return [...raw.slice(0, op.at), name, ...raw.slice(op.at)].join(delimiter);
      // A header shorter than the place: its places before filled with empty names, the new one at its place.
      return [...raw, ...Array(op.at - count).fill(""), name].join(delimiter);
    }
    if (op.at >= count) return null;
    return [...raw.slice(0, op.at), "", ...raw.slice(op.at)].join(delimiter);
  }
  if (op.kind === "column-delete") {
    if (op.at >= count) return null;
    raw.splice(op.at, 1);
    return raw.join(delimiter);
  }
  if (op.kind === "column-move") {
    const { from, to } = op;
    if (from >= count && to >= count) return null; // two empty places
    // The cells as many as either place needs (empty ones past the row's last), the one at `from` taken to `to`; then as
    // many as the row had, or to its last cell that is not empty: what reads the same as the cells moved, filled the least.
    const cells = [...raw, ...Array(Math.max(0, Math.max(from, to) + 1 - count)).fill("")];
    const [moving] = cells.splice(from, 1);
    cells.splice(to, 0, moving);
    let last = cells.length - 1;
    while (last >= count && cells[last] === "") last--;
    return cells.slice(0, Math.max(count, last + 1)).join(delimiter);
  }
  return null;
}

// A JSONL line read with where each of its entries stands: its top-level object's entries ({ key, value, keySpan, at,
// valueAt }) and whether it spells what is not ASCII as \u escapes; null for a line that is no object (a bad line, an array,
// a blank one: no key of it to change).
function jsonEntries(text) {
  const read = parseJson(text, { spans: true });
  if (!read.value || read.value[0] !== "o") return null;
  const entries = read.value[1].map(([key, node], index) => ({ key, node, keySpan: read.spans.entries[index].key, valueAt: read.spans.entries[index].value.at }));
  return { entries, ascii: asciiStyle(text) };
}

/**
 * What change `op` makes of a JSONL line's text `text` (UTF-8, its line ending not in it). Returns the new text, or null
 * where the line stays as it is (no such key, a line that is no object). A line holding the key twice: refused
 * (`duplicate-key`: which one is the column's, none can tell); a key renamed to one the line has: refused (`key-exists`).
 */
export function jsonlRow(op, text) {
  const read = jsonEntries(text);
  if (!read) return null;
  const { entries, ascii } = read;
  const named = (key) => entries.filter((each) => each.key === key);
  if (op.kind === "key-rename") {
    const found = named(op.from);
    if (!found.length) return null;
    if (found.length > 1) throw refuse("duplicate-key");
    if (named(op.to).length) throw refuse("key-exists");
    const [start, end] = found[0].keySpan;
    const was = text.slice(start, end);
    // Its characters that change alone (the existing key edit's way: an escape it has kept), else written whole.
    let made = respelt(was, op.to, { ascii });
    let again = null;
    try {
      again = made === null ? null : JSON.parse(made);
    } catch {}
    if (again !== op.to) made = quoteJson(op.to, { ascii });
    return text.slice(0, start) + made + text.slice(end);
  }
  if (op.kind === "key-delete") {
    const found = named(op.key);
    if (!found.length) return null;
    if (found.length > 1) throw refuse("duplicate-key");
    const index = entries.indexOf(found[0]);
    const own = entries[index];
    let start;
    let end;
    if (entries.length === 1) [start, end] = [own.keySpan[0], own.valueAt[1]];
    else if (index < entries.length - 1) [start, end] = [own.keySpan[0], entries[index + 1].keySpan[0]]; // with the comma after it
    else [start, end] = [entries[index - 1].valueAt[1], own.valueAt[1]]; // the last: with the comma before it
    return text.slice(0, start) + text.slice(end);
  }
  if (op.kind === "option-rename") {
    const found = named(op.key);
    if (!found.length) return null;
    if (found.length > 1) throw refuse("duplicate-key");
    const { node, valueAt } = found[0];
    if (node[0] !== "s" || node[1] !== op.from) return null;
    const was = text.slice(valueAt[0], valueAt[1]);
    let made = respelt(was, op.to, { ascii });
    let again = null;
    try {
      again = made === null ? null : JSON.parse(made);
    } catch {}
    if (again !== op.to) made = quoteJson(op.to, { ascii });
    return text.slice(0, valueAt[0]) + made + text.slice(valueAt[1]);
  }
  return null;
}

/**
 * The bytes that turn row bytes `after` back into `before` (they differ): { at, cut, bytes } (from byte `at` of `after`,
 * `cut` bytes replaced by `bytes`), the same start and end of both left out.
 */
export function patchOf(before, after) {
  let head = 0;
  const most = Math.min(before.length, after.length);
  while (head < most && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return { at: head, cut: after.length - head - tail, bytes: before.subarray(head, before.length - tail) };
}

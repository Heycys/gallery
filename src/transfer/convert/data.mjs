import { cellsOf, detectDialect, eolOf, recordsOf } from "../../formats/csv/index.mjs";
import { lineOf } from "../../formats/jsonl/index.mjs";
import { COLUMN_KEY, fileLanguage, fileWords } from "../../shared/file-language.mjs";
import { said } from "../../shared/i18n/index.mjs";
import { compactOf } from "../../shared/json-tree.mjs";

// The data group of 转换为 › (MF-18b, D22; docs/folders.md "Converting"): a CSV as a
// JSONL and a JSONL as a CSV. Pure (no file, no clock), run in the conversion worker like the document group (./index.mjs,
// ./documents.mjs convertInWorker); each gives { text, counts } (what it could not carry, [key, n] pairs of ./losses.mjs) or
// { unreadable } (a said() message: the source reads as no file of its format, so nothing is converted, nothing dropped to go on).
//
//   A CSV as a JSONL: one object a record, the header's cells its keys and each cell's words its value, as written (a string:
//     what a CSV holds is words). Read as the table is (src/formats/csv/: the dialect the reader chose for the file, else the one
//     detected from its first 64 KB: delimiter, quote, whether the first record is a header); blank lines are no rows; a record
//     whose quote does not close (`loose`) is no CSV: unreadable. A column with no header (no header at all, an empty cell, a
//     row's cell beyond the header) is keyed 列 N (Column N: COLUMN_KEY, in the file language), a header written twice gets
//     " 2", " 3" after it; a row with fewer cells than the header has its last ones "", more has its extra ones keyed so. What
//     the way back could not give (a CSV of a header alone has no row to carry its names) is counted. Lossless when none of those.
//   A JSONL as a CSV: the columns the keys of its objects in the order each first appears, a header line then a record a line,
//     comma, a quote where a cell holds one, a delimiter of the dialects the table detects (so that it is read as it is
//     written), a line break; LF, no BOM. Each line is read by shared/json-tree.mjs (no number rounded, no key lost); a blank
//     line is none; a line that does not read, or is no object, is unreadable. What a CSV cannot hold is counted: a value that
//     is an object or array (written as its JSON), a number, true or false (their words), null (an empty cell), a key written
//     twice in a line (the last one's), a row with no value for a column (an empty cell).
// Each conversion then reads what it wrote back as the target's reader would and compares: what does not come back as it was
// meant (a header the table would not take for one: `header-guess`) is counted too, so that nothing is said lossless by guess.

/** The sample of a CSV its dialect is detected from (src/server/folder-data.mjs SAMPLE: the table's own). */
const SAMPLE = 64 * 1024;
const lineAt = (text, at) => 1 + (text.slice(0, at).match(/\r\n|\r|\n/g) ?? []).length;
const unreadable = (message) => ({ unreadable: message, text: "", counts: [] });
const pairs = (counts) => [...counts].filter(([, n]) => n > 0);

/**
 * `text` read as a CSV's rows (the reader's dialect `dialect` { delimiter, quote, header } when it chose one, else the detected
 * one): { rows (each the cells of a record, blank lines left out), delimiter, quote, header, bad (the line of the first record
 * whose quote does not close, or null) }.
 */
export function csvRows(text, { name = "", dialect = null } = {}) {
  const sample = text.slice(0, SAMPLE);
  const found = detectDialect(sample, { name, cut: text.length > SAMPLE });
  const { delimiter, quote, header } = dialect ? { delimiter: dialect.delimiter ?? found.delimiter, quote: dialect.quote ?? found.quote, header: typeof dialect.header === "boolean" ? dialect.header : found.header } : found;
  const eol = eolOf(sample, quote);
  const rows = [];
  for (const record of recordsOf(text, { quote, eol })) {
    if (record.text === "") continue;
    const { cells, loose } = cellsOf(record.text, { delimiter, quote });
    if (loose) return { rows, delimiter, quote, header, bad: lineAt(text, record.start) };
    rows.push(cells);
  }
  return { rows, delimiter, quote, header, bad: null };
}

// A key no other column has: `base`, else `base 2`, `base 3`… (the rule of a file's name taken).
function uniqueKey(base, taken) {
  if (!taken.has(base)) return base;
  for (let at = 2; ; at++) if (!taken.has(`${base} ${at}`)) return `${base} ${at}`;
}

/** A CSV `text` (a file named `name`, its dialect `dialect` when the reader chose one) as a JSONL: { text, counts } or { unreadable }. */
export function csvToJsonl(text, { name = "", dialect = null, language = fileLanguage() } = {}) {
  const read = csvRows(text, { name, dialect });
  if (read.bad) return unreadable(said("第 {0} 行的引号不成对，没有转换", read.bad));
  const header = read.header && read.rows.length ? read.rows[0] : null;
  const rows = header ? read.rows.slice(1) : read.rows;
  let width = header?.length ?? 0;
  for (const row of rows) width = Math.max(width, row.length);
  const keys = [];
  const taken = new Set();
  let empty = 0;
  let twice = 0;
  for (let at = 0; at < width; at++) {
    const given = header?.[at];
    if (given === "") empty++;
    const base = given ? given : fileWords(COLUMN_KEY, language).replace("{0}", String(at + 1));
    if (given && taken.has(base)) twice++;
    const key = uniqueKey(base, taken);
    taken.add(key);
    keys.push(key);
  }
  const size = header?.length ?? width;
  const ragged = rows.filter((row) => row.length !== size).length;
  const lines = rows.map((row) => `{${keys.map((key, at) => `${JSON.stringify(key)}:${JSON.stringify(row[at] ?? "")}`).join(",")}}`);
  const out = lines.length ? `${lines.join("\n")}\n` : "";
  const counts = new Map([["csv-header-twice", twice], ["csv-header-empty", empty], ["csv-ragged", ragged], ["csv-header-only", header && !rows.length && header.length ? 1 : 0]]);
  counts.set("reread", rereadJsonl(out, keys, rows));
  return { text: out, counts: pairs(counts) };
}

// What a JSONL written as `out` holds when read as the table reads it: how many lines are not what was meant (the keys in
// their order, each value the cell's words as a string).
function rereadJsonl(out, keys, rows) {
  const lines = out === "" ? [] : out.slice(0, -1).split("\n");
  let bad = Math.abs(lines.length - rows.length);
  for (let at = 0; at < Math.min(lines.length, rows.length); at++) {
    const read = lineOf(lines[at]);
    const entries = read.value?.[0] === "o" ? read.value[1] : null;
    const same = entries && entries.length === keys.length && entries.every(([key, node], place) => key === keys[place] && node[0] === "s" && node[1] === (rows[at][place] ?? ""));
    if (!same) bad++;
  }
  return bad;
}

// A cell's words as a CSV writes them: in quotes (a quote doubled) when they hold a delimiter of any dialect the table detects, a
// quote or a line break, so that the file is read as it is written whichever delimiter its first rows would be guessed to have.
const cellOf = (words, alone) => (/[",;\t|\r\n]/.test(words) ? `"${words.replaceAll('"', '""')}"` : words === "" && alone ? '""' : words);

/** A JSONL `text` as a CSV: { text, counts } or { unreadable }. */
export function jsonlToCsv(text) {
  const rows = [];
  const columns = [];
  const known = new Set();
  const counts = new Map();
  const add = (key, n = 1) => counts.set(key, (counts.get(key) ?? 0) + n);
  const lines = text.split("\n");
  for (let at = 0; at < lines.length; at++) {
    const read = lineOf(lines[at]);
    if (read.blank) continue;
    if (read.error) return unreadable(said("第 {0} 行不是合法的 JSON，没有转换", at + 1));
    if (read.value[0] !== "o") return unreadable(said("第 {0} 行不是一个 JSON 对象（表格的每一列要有名字），没有转换", at + 1));
    const row = new Map();
    for (const [key, node] of read.value[1]) {
      if (row.has(key)) add("dup-keys");
      row.set(key, node);
      if (!known.has(key)) {
        known.add(key);
        columns.push(key);
      }
    }
    rows.push(row);
  }
  if (rows.length && !columns.length) return unreadable(said("每一行都是空对象，没有键可以做表头，没有转换"));
  const matrix = rows.map((row) => columns.map((key) => {
    const node = row.get(key);
    if (!node) return "";
    switch (node[0]) {
      case "s":
        return node[1];
      case "n":
        add("json-numbers");
        return node[1];
      case "b":
        add("json-bools");
        return node[1] ? "true" : "false";
      case "z":
        add("json-nulls");
        return "";
      default:
        add("json-nested");
        return compactOf(node);
    }
  }));
  add("json-keys", rows.filter((row) => row.size < columns.length).length);
  const alone = columns.length === 1;
  const records = rows.length ? [columns, ...matrix] : [];
  const out = records.length ? `${records.map((record) => record.map((words) => cellOf(words, alone)).join(",")).join("\n")}\n` : "";
  add("reread", rereadCsv(out, records, counts));
  return { text: out, counts: pairs(counts) };
}

// What a CSV written as `out` is when the table reads it (the dialect it detects, the header it guesses): how many records are
// not the cells meant (`records`); and a header it would not take for one is counted as `header-guess`.
function rereadCsv(out, records, counts) {
  const read = csvRows(out, { name: "转换.csv" });
  if (records.length && (read.delimiter !== "," || read.quote !== '"' || read.bad)) return records.length;
  if (records.length && !read.header) counts.set("header-guess", 1);
  let bad = Math.abs(read.rows.length - records.length);
  for (let at = 0; at < Math.min(read.rows.length, records.length); at++) {
    if (read.rows[at].length !== records[at].length || read.rows[at].some((words, place) => words !== records[at][place])) bad++;
  }
  return bad;
}

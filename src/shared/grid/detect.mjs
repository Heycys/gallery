import { cjkCharacter } from "../cjk.mjs";
import { fileDate, fileNumber, nextColor, safeAddress } from "../database.mjs";
import { bigInteger } from "../json-tree.mjs";

// What kind a data file's column is, guessed from the first rows of it (docs/folders.md "Kinds of a column"): a CSV's cells
// (strings), a JSONL's values (shared/json-tree.mjs nodes: ["s", words], ["n", digits], ["b", …], ["z"], ["o", …], ["a", …]).
// Pure: the server runs it as it opens a file (src/server/folder-table.mjs) and keeps what it found for the page.
// The rules, first that holds wins:
//   1. nothing filled                                   text
//   2. a JSONL's column whose filled cells are half or more objects and arrays: value (fixed: shown {…} and […], never chosen)
//   3. no number where a cell reads as a code: an integer of 15 digits or more, one starting with 0 and longer than one digit,
//      one starting with + and of 7 digits or more, a JSONL's integer past 2^53; every cell an integer of one length, six
//      digits or more (a phone's, a postcode's: the spaces between its digits left out, as fileNumber leaves them out); a
//      header that names a code (电话, 手机, 邮编, 编号, 工号, 身份证; id, code, phone, tel, mobile, zip as a whole word or a
//      part of one split at _ - . a space or a capital). Such a column may still be a status or words.
//   4. number   95% or more of the filled cells read as one (fileNumber: 1,234.5, 60%, ¥12; a JSONL's JSON numbers alone)
//   5. date     95% or more read as a day (fileDate: 2026-11-12, 2026/11/2, 2026.11.2), the way most write it kept
//               (`dateForm`, what an edit writes back in); a time stamp with a time is words
//   6. url      95% or more an http:// or https:// address safeAddress takes
//   7. select   (a status) strings alone, 2 to 6 of them, none wider than 20 (a Chinese character or a full-width one 2,
//               anything else 1), none of two lines, and at least twice as many filled cells as names and 6 at least; its
//               options in the order they first come; a name it knows (error, warn, done, 进行中: STATUS_COLORS) in the color it
//               means, the others colored as a database colors a new option (nextColor), none of a color a known name holds
//   8. text
// Numbers and dates come before a status: a quantity of 1 to 5 is a number.

/** The share of a column's filled cells that must read as a number, a day or an address for it to be one. */
export const DETECT_SHARE = 0.95;
/** A status has this many names at least, and at most STATUS_MOST. */
export const STATUS_LEAST = 2;
export const STATUS_MOST = 6;
/** A status name is this wide at most (a Chinese or full-width character counts 2). */
export const STATUS_WIDTH = 20;
/** A status column has at least this many filled cells (and twice as many as it has names). */
export const STATUS_CELLS = 6;
/**
 * The color a status name that reads as one takes (the name trimmed, lower-cased, runs of white space one space): a log's
 * levels and a task's states, so `error` is red and not whatever color came next. purple, pink and brown have no words. Only
 * a guess's: an option the reader has set, or one added later, is never colored from here.
 */
export const STATUS_COLORS = Object.freeze(Object.assign(Object.create(null), Object.fromEntries(Object.entries({
  red: ["error", "err", "fatal", "critical", "crit", "fail", "failed", "failure", "alert", "emergency", "emerg", "blocked", "错误", "失败", "严重", "阻塞"],
  orange: ["warn", "warning", "警告", "高"],
  yellow: ["pending", "waiting", "queued", "todo", "待办", "待处理", "等待", "中"],
  blue: ["info", "notice", "in progress", "in-progress", "doing", "running", "进行中", "处理中", "信息"],
  green: ["ok", "success", "succeeded", "done", "pass", "passed", "completed", "complete", "resolved", "active", "完成", "已完成", "成功", "通过", "已解决"],
  gray: ["debug", "trace", "verbose", "skip", "skipped", "none", "n/a", "cancelled", "canceled", "closed", "archived", "未开始", "已取消", "关闭", "低", "调试"],
}).flatMap(([color, words]) => words.map((word) => [word, color])))));
/** A whole number of this many digits or more is a code (an order's number, a trace id): never a number. */
export const CODE_DIGITS = 15;
/** Integers all of one length, this long or longer, are codes (a phone's number, a postcode). */
export const SAME_DIGITS = 6;
/** An integer written with a + first and this many digits or more is a phone's number (+8613800138000); +5 is an amount. */
export const PLUS_DIGITS = 7;

/** The ways a column of dates writes them: the separator, then a month and a day with or without a leading zero. */
export const DATE_FORMS = Object.freeze(["-", "/", "."].flatMap((sep) => ["MM", "M"].flatMap((month) => ["DD", "D"].map((day) => `YYYY${sep}${month}${sep}${day}`))));

const CODE_NAMES = /电话|手机|邮编|编号|工号|身份证/;
const CODE_WORDS = new Set(["id", "code", "phone", "tel", "mobile", "zip"]);

/** Whether a column's name says it holds codes (a phone's, an id: their digits are no amount). */
export function namesCode(name) {
  const words = String(name ?? "");
  if (CODE_NAMES.test(words)) return true;
  const parts = words.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[\s_\-.]+/);
  return parts.some((part) => CODE_WORDS.has(part.toLowerCase()));
}

/** How wide words are as a status's label: a Chinese or full-width character (shared/cjk.mjs) 2, anything else 1. */
export function wordsWidth(words) {
  let width = 0;
  for (const ch of String(words)) width += cjkCharacter(ch) ? 2 : 1;
  return width;
}

/** Day `iso` (2026-08-28) written in form `form` (DATE_FORMS's): 2026/8/28 for YYYY/M/D. */
export function dateInForm(iso, form = "YYYY-MM-DD") {
  const found = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ""));
  if (!found) return String(iso ?? "");
  const parts = /^YYYY([-/.])(MM|M)\1(DD|D)$/.exec(DATE_FORMS.includes(form) ? form : "YYYY-MM-DD");
  const month = parts[2] === "MM" ? found[2] : String(Number(found[2]));
  const day = parts[3] === "DD" ? found[3] : String(Number(found[3]));
  return `${found[1]}${parts[1]}${month}${parts[1]}${day}`;
}

// A cell as detection reads it: { words (trimmed; "" for none), kind: "text" | "number" | "bool" | "null" | "object" |
// "array" | "none" }. A CSV's cell is words; a JSONL's value its node.
function cellOf(value, format) {
  if (format !== "jsonl") return typeof value === "string" ? { words: value.trim(), kind: "text" } : { words: "", kind: "none" };
  if (!Array.isArray(value)) return { words: "", kind: "none" };
  switch (value[0]) {
    case "s": return { words: String(value[1]).trim(), kind: "text" };
    case "n": return { words: String(value[1]), kind: "number" };
    case "b": return { words: value[1] ? "true" : "false", kind: "bool" };
    case "o": return { words: "{…}", kind: "object" };
    case "a": return { words: "[…]", kind: "array" };
    default: return { words: "", kind: "none" };
  }
}

// The digits of an integer written with spaces between them or none ("138 0013 8000", "100081"), its sign apart; null for
// none (one written with thousands' commas, 1,234,567, is an amount someone wrote so).
const integerOf = (words) => {
  const found = /^([+-]?)(\d+)$/.exec(words.replace(/\s/g, ""));
  return found ? { sign: found[1], digits: found[2] } : null;
};

/** Whether CSV cells `values` hold codes, not amounts, by what they are alone (rule 3 above, without the header's name). */
export const valuesAreCodes = (values) => holdsCodes(values.map((value) => cellOf(value, "csv")).filter((cell) => cell.kind === "text" && cell.words !== ""), "", "csv");

/** Whether a column's filled cells (`filled`: detection's cells) hold codes, not amounts (rule 3 above). */
function holdsCodes(filled, name, format) {
  if (namesCode(name)) return true;
  let length = null;
  let same = true;
  for (const cell of filled) {
    const whole = cell.kind === "text" || cell.kind === "number" ? integerOf(cell.words) : null;
    if (!whole) {
      same = false;
      continue;
    }
    if (/^[+-]?\d+$/.test(cell.words)) {
      const { digits } = whole;
      if (digits.length >= CODE_DIGITS) return true;
      if (digits.length > 1 && digits[0] === "0") return true;
      if (whole.sign === "+" && digits.length >= PLUS_DIGITS) return true;
      if (format === "jsonl" && cell.kind === "number" && bigInteger(cell.words)) return true;
    }
    if (length === null) length = whole.digits.length;
    else if (length !== whole.digits.length) same = false;
  }
  return same && length !== null && length >= SAME_DIGITS;
}

// A status's options from its names, in the order they first come: a name STATUS_COLORS knows takes that color (the first to
// know one: a second name of the same meaning, done and passed, is no different from a name it does not know); the others the
// colors nextColor gives in its order, none of a color a known name holds.
function statusOptions(names) {
  const known = names.map((each) => STATUS_COLORS[each.trim().toLowerCase().replace(/\s+/g, " ")]);
  const held = new Set();
  const meant = known.map((color) => (color && !held.has(color) ? (held.add(color), color) : null));
  const picked = [];
  return names.map((each, at) => {
    let color = meant[at];
    if (!color) {
      const skip = [];
      for (;;) {
        color = nextColor({ options: picked }, skip);
        if (!held.has(color)) break;
        skip.push(color);
      }
      picked.push({ color });
    }
    return { id: `o${at + 1}`, name: each, color };
  });
}

/**
 * The kind of a column from its cells `values` (the first rows'; a CSV's strings, a JSONL's nodes, undefined for a cell a
 * row has none of) and its name `name` (a CSV's header cell, a JSONL's key; "" for none): { type: "text" } | { type:
 * "number" } | { type: "date", dateForm } | { type: "url" } | { type: "select", options: [{ id, name, color }] } |
 * { type: "value" } (a JSONL's alone).
 */
export function detectColumn(values, { name = "", format = "csv" } = {}) {
  const filled = [];
  for (const value of values ?? []) {
    const cell = cellOf(value, format);
    if (cell.kind === "none" || cell.kind === "null" || (cell.kind === "text" && cell.words === "")) continue;
    filled.push(cell);
  }
  if (!filled.length) return { type: "text" };
  const share = (test) => filled.filter(test).length >= filled.length * DETECT_SHARE;
  if (format === "jsonl" && filled.filter((cell) => cell.kind === "object" || cell.kind === "array").length * 2 >= filled.length) return { type: "value" };
  const codes = holdsCodes(filled, name, format);
  if (!codes && share((cell) => (format === "jsonl" ? cell.kind === "number" : cell.kind === "text" && fileNumber(cell.words) !== null))) return { type: "number" };
  const texts = filled.every((cell) => cell.kind === "text");
  if (texts && share((cell) => fileDate(cell.words) !== null)) return { type: "date", dateForm: dateFormFrom(filled.map((cell) => cell.words)) };
  if (texts && share((cell) => /^https?:\/\//i.test(cell.words) && safeAddress(cell.words))) return { type: "url" };
  if (texts) {
    const names = [];
    for (const cell of filled) if (!names.includes(cell.words)) names.push(cell.words);
    const fits = names.length >= STATUS_LEAST && names.length <= STATUS_MOST && filled.length >= Math.max(STATUS_CELLS, names.length * 2)
      && names.every((each) => !/[\r\n]/.test(each) && wordsWidth(each) <= STATUS_WIDTH);
    if (fits) return { type: "select", options: statusOptions(names) };
  }
  return { type: "text" };
}

/**
 * The form most of days `written` are written in (DATE_FORMS's): the separator the most of them use; a month's leading zero
 * as the months below 10 show it (and a day's as the days below 10 do), the most of them; where none is below 10, with one
 * where the separator is "-" (2026-11-12), without where it is another (2026/11/12: a Chinese spreadsheet's).
 */
export function dateFormFrom(written) {
  const seps = new Map();
  let monthPad = 0;
  let dayPad = 0;
  for (const words of written) {
    const found = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(String(words ?? "").trim());
    if (!found || fileDate(found[0]) === null) continue;
    seps.set(found[2], (seps.get(found[2]) ?? 0) + 1);
    if (Number(found[3]) < 10) monthPad += found[3].length === 2 ? 1 : -1;
    if (Number(found[4]) < 10) dayPad += found[4].length === 2 ? 1 : -1;
  }
  const sep = [...seps].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "-";
  const padded = (lean) => (lean > 0 ? true : lean < 0 ? false : sep === "-");
  return `YYYY${sep}${padded(monthPad) ? "MM" : "M"}${sep}${padded(dayPad) ? "DD" : "D"}`;
}

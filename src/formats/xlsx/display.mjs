import * as numfmt from "numfmt";
import { colorOf } from "./colors.mjs";
import { KIND } from "./sheet.mjs";
import { firstOf, textOf } from "./strings.mjs";

// What a cell shows (docs/folders.md "Excel workbooks"): its value through its number format, as Excel shows it, a window at a time
// on the server's thread (never in the reader: a format is a question of who looks). numfmt (MIT) reads a format code as Excel does;
// around it, what Excel does that numfmt does not:
//  - the built-in formats (an id with no code in the file) as the reader's language has them: BUILTIN_ZH is what a Chinese Excel
//    says each id 0 to 58 is (14 is yyyy/m/d, 27 to 36 and 50 to 58 the Chinese dates and times: the corpus's builtin-formats
//    sample, Excel's own answer), BUILTIN_EN what an English one says (numfmt's en-US table); an id past them is General;
//  - 上午/下午 (a Chinese Excel's AM/PM, in built-in 34, 35, 55, 56) read as AM/PM in Chinese;
//  - [DBNum1] and [DBNum2] (Chinese numerals: 一二三 and 壹贰叁): a number through 0-like codes digit by digit (1234 一二三四), through
//    General with its units (一千二百三十四), a date's year digit by digit and its month, day and time with units (二○二六年十二月十五日);
//  - the 1904 date system: a date's serial is 1,462 days later in the 1900 system the formats count in;
//  - an ISO date (t="d") as its serial through its format (General shows the serial, as Excel does), as written when it is no date;
//  - a format code numfmt cannot read is General, never an error; a date past 9999 is ########.
// The numfmt locale is its default (English names and AM/PM, as this Excel shows mmmm, dddd and AM/PM without a [$-804]): a format
// with a locale tag says its own. Booleans are TRUE and FALSE, errors as the file writes them (a Chinese Excel says #溢出! where the
// file holds #SPILL!), a formula with no cached result (or in a workbook that asks for its formulas to be calculated again: fullCalc)
// shows nothing, marked `uncalculated`, the stored value beside it (`stored`) for the cell bar.

/** What a Chinese Excel shows each built-in number format id 0–58 as (the corpus's builtin-formats.xlsx, column B). */
export const BUILTIN_ZH = Object.freeze(["General", "0", "0.00", "#,##0", "#,##0.00", "¥#,##0;¥-#,##0", "¥#,##0;[Red]¥-#,##0", "¥#,##0.00;¥-#,##0.00", "¥#,##0.00;[Red]¥-#,##0.00", "0%", "0.00%", "0.00E+00", "# ?/?", "# ??/??", "yyyy/m/d", "d-mmm-yy", "d-mmm", "mmm-yy", "h:mm AM/PM", "h:mm:ss AM/PM", "h:mm", "h:mm:ss", "yyyy/m/d h:mm", "$#,##0_);($#,##0)", "$#,##0_);[Red]($#,##0)", "$#,##0.00_);($#,##0.00)", "$#,##0.00_);[Red]($#,##0.00)", 'yyyy"年"m"月"', 'm"月"d"日"', 'm"月"d"日"', "m/d/yy", 'yyyy"年"m"月"d"日"', 'h"时"mm"分"', 'h"时"mm"分"ss"秒"', '上午/下午h"时"mm"分"', '上午/下午h"时"mm"分"ss"秒"', 'yyyy"年"m"月"', "#,##0;-#,##0", "#,##0;[Red]-#,##0", "#,##0.00;-#,##0.00", "#,##0.00;[Red]-#,##0.00", '_ * #,##0_ ;_ * -#,##0_ ;_ * "-"_ ;_ @_ ', '_ ¥* #,##0_ ;_ ¥* -#,##0_ ;_ ¥* "-"_ ;_ @_ ', '_ * #,##0.00_ ;_ * -#,##0.00_ ;_ * "-"??_ ;_ @_ ', '_ ¥* #,##0.00_ ;_ ¥* -#,##0.00_ ;_ ¥* "-"??_ ;_ @_ ', "mm:ss", "[h]:mm:ss", "mm:ss.0", "##0.0E+0", "@", 'yyyy"年"m"月"', 'm"月"d"日"', 'yyyy"年"m"月"', 'm"月"d"日"', 'm"月"d"日"', '上午/下午h"时"mm"分"', '上午/下午h"时"mm"分"ss"秒"', 'yyyy"年"m"月"', 'm"月"d"日"']);
/**
 * What an English Excel shows each built-in id 0–58 as (numfmt's en-US table: 27 to 36 and 50 to 58, a Chinese Excel's dates and
 * times, as its short date and time); an id that has no meaning there (23 to 26, a Chinese Excel's money) as the Chinese one shows it.
 */
export const BUILTIN_EN = Object.freeze(Array.from({ length: 59 }, (_, id) => {
  const code = numfmt.getFormatFromId(id, "en-US");
  return id === 0 || (code && code !== "General") ? code : BUILTIN_ZH[id];
}));

const DAYS_1904 = 1462;
// Whether a code (read: prepareFormat) shows a number as a percent (never throws).
const percent = (code) => {
  try {
    return numfmt.isPercentFormat(code);
  } catch {
    return false;
  }
};
/** A text's format that says it more often than this (@@@…, a text of megabytes made gigabytes) is not followed. */
const TEXTS_MOST = 16;
/** The longest shared string remembered once read (characters): the memory of 4,096 of them is 16 MB at most. */
const CACHED_MOST = 2048;
// A format's fill (*x: Excel repeats x to the column's width) is marked, and shown once: the width is the page's to know.
const FILL = "\ue004";
const OPTIONS = Object.freeze({ throws: false, nbsp: false, dateSpanLarge: false, dateErrorNumber: false, overflow: "########", fillChar: FILL });

// ---------- a format code read once (per code: cached) ----------

// The parts of a code outside quotes, escapes and brackets: fn(run) for each, the rest as written.
function outside(code, fn) {
  let out = "";
  let run = "";
  for (let at = 0; at < code.length; at += 1) {
    const char = code[at];
    if (char === '"') {
      const end = code.indexOf('"', at + 1);
      const stop = end < 0 ? code.length : end + 1;
      out += fn(run) + code.slice(at, stop);
      run = "";
      at = stop - 1;
    } else if (char === "\\" || char === "_" || char === "*") {
      out += fn(run) + code.slice(at, at + 2);
      run = "";
      at += 1;
    } else if (char === "[") {
      const end = code.indexOf("]", at + 1);
      const stop = end < 0 ? code.length : end + 1;
      out += fn(run) + code.slice(at, stop);
      run = "";
      at = stop - 1;
    } else run += char;
  }
  return out + fn(run);
}

const Y_OPEN = "";
const Y_CLOSE = "";
const U_OPEN = "";
const U_CLOSE = "";

// A date's parts marked for the Chinese numerals: a year's digits each, a month's, day's, hour's, minute's or second's with units.
const markDate = (code) =>
  outside(code, (run) =>
    run.replace(/AM\/PM|A\/P|(y+|e+)|(m+|d+|h+|s+)/gi, (whole, year, unit) => {
      if (year) return `"${Y_OPEN}"${year}"${Y_CLOSE}"`;
      if (unit) return `"${U_OPEN}"${unit}"${U_CLOSE}"`;
      return whole;
    }));

const prepared = new Map();
/** A format code made ready for numfmt: { code, valid, date, dbnum (0, 1 or 2), general, plain (a text shown as it is) }. */
export function prepareFormat(code) {
  let made = prepared.get(code);
  if (made) return made;
  let text = String(code ?? "");
  let dbnum = 0;
  // 上午/下午: a Chinese Excel's AM/PM, said in Chinese by a locale tag on its section
  if (text.includes("上午/下午")) {
    text = text.split(";").map((section) => {
      let changed = false;
      const read = outside(section, (run) => run.replace(/上午\/下午/g, () => ((changed = true), "AM/PM")));
      return changed && !/\[\$-[^\]]*\]/.test(read) ? `[$-804]${read}` : read;
    }).join(";");
  }
  text = text.replace(/\[DBNum([123])\]/gi, (_, n) => {
    if (!dbnum) dbnum = Number(n);
    return "";
  });
  let valid = true;
  try {
    valid = numfmt.isValidFormat(text);
  } catch {
    valid = false;
  }
  if (!valid) text = "General";
  const date = valid && numfmt.isDateFormat(text);
  const general = /^(\[\$[^\]]*\])*General$/i.test(text.trim());
  if (dbnum && date) text = markDate(text);
  const plain = general || text.split("@").length - 1 > TEXTS_MOST; // a text through it is the text
  made = { code: text, valid, date, dbnum: dbnum === 3 ? 0 : dbnum, general, plain };
  if (prepared.size > 4096) prepared.clear();
  prepared.set(code, made);
  return made;
}

// ---------- Chinese numerals ----------
const NUMERALS = {
  1: { digits: "○一二三四五六七八九", units: ["", "十", "百", "千"], groups: ["", "万", "亿", "万亿"] },
  2: { digits: "零壹贰叁肆伍陆柒捌玖", units: ["", "拾", "佰", "仟"], groups: ["", "万", "亿", "万亿"] },
};

const eachDigit = (text, set) => text.replace(/[0-9]/g, (digit) => set.digits[Number(digit)]);

// An integer's digits read with units (1234 一千二百三十四, 105 一百○五); `date`: ten to nineteen without the one (十二, a month).
function withUnits(digits, set, date = false) {
  const text = digits.replace(/^0+(?=\d)/, "");
  if (/^0*$/.test(text)) return set.digits[0];
  const groups = [];
  for (let end = text.length; end > 0; end -= 4) groups.unshift(text.slice(Math.max(0, end - 4), end));
  let out = "";
  let zero = false;
  groups.forEach((group, index) => {
    const unit = set.groups[groups.length - 1 - index] ?? "";
    const padded = group.padStart(4, "0");
    if (/^0+$/.test(padded)) {
      zero = out !== "";
      return;
    }
    let part = "";
    for (let place = 0; place < 4; place += 1) {
      const digit = Number(padded[place]);
      if (digit === 0) {
        if (part !== "" || out !== "") zero = true;
        continue;
      }
      if (zero) part += set.digits[0];
      zero = false;
      part += set.digits[digit] + set.units[3 - place];
    }
    out += part + unit;
    zero = false; // 一千二百万三千: a zero only where a group starts with one (一亿○五百万, 一万○一十)
  });
  if (date && /^1\d$/.test(text)) out = out.slice(1);
  return out;
}

function chinese(shown, prepared, set) {
  if (prepared.date) {
    return shown
      .replace(/([^]*)/g, (_, inner) => eachDigit(inner, set))
      .replace(/([^]*)/g, (_, inner) => (/^\d+$/.test(inner) ? withUnits(inner, set, true) : eachDigit(inner, set)));
  }
  if (prepared.general && /^-?\d+(\.\d+)?$/.test(shown)) {
    const [whole, fraction] = shown.replace(/^-/, "").split(".");
    return `${shown.startsWith("-") ? "-" : ""}${withUnits(whole, set)}${fraction === undefined ? "" : `.${eachDigit(fraction, set)}`}`;
  }
  return eachDigit(shown, set);
}

/** Number or text `value` through format code `code` as Excel shows it (never throws: a code that cannot be read is General). */
export function formatValue(code, value, { date1904 = false } = {}) {
  const ready = prepareFormat(code);
  if (typeof value === "string") return ready.plain ? value : safeFormat(ready.code, value);
  let number = value;
  if (ready.date && date1904) number += DAYS_1904;
  const shown = safeFormat(ready.code, number);
  return ready.dbnum ? chinese(shown, ready, NUMERALS[ready.dbnum]) : shown;
}

function safeFormat(code, value) {
  let shown;
  try {
    shown = numfmt.format(code, value, OPTIONS);
  } catch {
    try {
      shown = numfmt.format("General", value, OPTIONS);
    } catch {
      return String(value);
    }
  }
  return shown.includes(FILL) ? shown.replace(/\ue004([\s\S])?/g, (_, char) => char ?? "") : shown;
}

// ---------- ISO dates ----------
const ISO = /^(?:(\d{4})-(\d{2})-(\d{2}))?(?:[T ]?(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
/**
 * An ISO date or time (t="d": 2026-12-15, 2026-12-15T08:30:00, 08:30:00) as a serial of the 1900 system, or null: no date, a day no
 * month has, a year before 1900 (Excel has no serial of one).
 */
export function serialOfIso(text) {
  const match = ISO.exec(String(text ?? "").trim());
  if (!match || (!match[1] && !match[4])) return null;
  let days = 0;
  if (match[1]) {
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (year < 1900) return null;
    const at = Date.UTC(year, month - 1, day);
    const said = new Date(at);
    if (said.getUTCMonth() !== month - 1 || said.getUTCDate() !== day) return null;
    days = Math.round((at - Date.UTC(1899, 11, 30)) / 86_400_000);
    if (days < 61) days -= 1; // Excel's 29 February 1900, which never was: before 1 March 1900 a serial is a day less
  }
  const seconds = match[4] ? Number(match[4]) * 3600 + Number(match[5]) * 60 + Number(match[6] ?? 0) + Number(match[7] ?? 0) : 0;
  return days + seconds / 86_400;
}

// ---------- cells ----------

/** The alignments, across or down, that Excel lays a cell's words out in lines for (its wrapText or not). */
const LINED = new Set(["justify", "distributed"]);
/** A number format's own colours: Excel's names for them ([Color n]: one of the list, ./colors.mjs). */
const COLORED = /\[(?:black|white|red|green|blue|yellow|magenta|cyan|colou?r *\d+)\]/i;
const INKS = { black: "000000", white: "ffffff", red: "ff0000", green: "00ff00", blue: "0000ff", yellow: "ffff00", magenta: "ff00ff", cyan: "00ffff" };

/**
 * How a workbook's cells are shown: book (the reader's catalog: { date1904, fullCalc, styles: { formats, xfs }, strings: { bytes,
 * ends, count, truncated } }), `lang` the reader's language ("zh" or "en": the built-in formats). → { codeOf(xf), show(cell, { most }), string(index, most) }.
 * show(cell) (a store's record: ./store.mjs; `most`: the first characters of its text alone, for a window) → { text, type ("number", "text", "bool", "error" or "empty"), state (null,
 * "uncalculated", "missing" (a shared string the table does not have) or "unread" (one past what the table's limit read)),
 * align (left, center, right, or the file's: fill, justify…), valign (the file's vertical one: top, center, justify, distributed,
 * else bottom, Excel's default), wrap (whether its line breaks are lines: the file's wrapText, or an alignment Excel lays out in
 * lines, justify or distributed either way; else Excel shows the words on one line), bold, italic, ink (the colour of its words as
 * six hex digits, its number format's before its font's; null: the file says none), stored (an uncalculated formula's cached value, shown) }.
 */
export function createDisplay(book, { lang = "zh" } = {}) {
  const builtin = lang === "en" ? BUILTIN_EN : BUILTIN_ZH;
  const codes = new Map((book?.styles?.formats ?? []).map(([id, code]) => [id, code]));
  const xfs = book?.styles?.xfs ?? [];
  const strings = book?.strings ?? null;
  const date1904 = book?.date1904 === true;
  const fullCalc = book?.fullCalc === true;
  const cache = new Map();

  const codeOf = (xf) => {
    const id = xfs[xf]?.format ?? 0;
    return codes.get(id) ?? builtin[id] ?? "General";
  };
  const string = (index, most = Infinity) => {
    if (!strings || !(index >= 0) || index >= strings.count) return null;
    let text = cache.get(index);
    if (text === undefined) {
      text = textOf(strings, index, most);
      if (text.length > CACHED_MOST || text.length >= most - 1) return text; // a long one, or perhaps not all of it
      if (cache.size >= 4096) cache.delete(cache.keys().next().value);
      cache.set(index, text);
    }
    return firstOf(text, most);
  };

  const value = (cell, code, most) => {
    switch (cell.kind) {
      case KIND.NUMBER:
        return { text: formatValue(code, cell.num, { date1904 }), type: "number", state: null };
      case KIND.SHARED: {
        const text = string(cell.num, most);
        if (text === null) return { text: "⋯", type: "text", state: strings?.truncated && cell.num >= (strings?.count ?? 0) ? "unread" : "missing" };
        return { text: formatValue(code, text), type: "text", state: null };
      }
      case KIND.TEXT:
        return { text: formatValue(code, firstOf(cell.text ?? "", most)), type: "text", state: null };
      case KIND.BOOL:
        return { text: cell.num ? "TRUE" : "FALSE", type: "bool", state: null };
      case KIND.ERROR:
        return { text: cell.text ?? "", type: "error", state: null };
      case KIND.ISO: {
        // Excel makes it a serial of the workbook's date system as it opens the file: through General, the number
        const serial = serialOfIso(cell.text);
        if (serial === null) return { text: cell.text ?? "", type: "text", state: null };
        return { text: formatValue(code, date1904 ? serial - DAYS_1904 : serial, { date1904 }), type: "number", state: null };
      }
      default:
        return { text: "", type: "empty", state: "uncalculated" };
    }
  };

  // The colour a number's format gives it ([Red], [Color 3], a section's own: before the font's), or null.
  const formatInk = (cell, code) => {
    if (cell.kind !== KIND.NUMBER || !COLORED.test(code)) return null;
    try {
      const said = numfmt.formatColor(prepareFormat(code).code, cell.num, { throws: false, indexColors: false });
      return typeof said === "number" ? colorOf({ theme: null, rgb: null, indexed: said + 7, tint: 0 }) : INKS[said] ?? null;
    } catch {
      return null;
    }
  };

  const show = (cell, { most = Infinity } = {}) => {
    const style = xfs[cell.xf] ?? null;
    const code = codeOf(cell.xf);
    let shown = value(cell, code, most);
    if (shown.text.length > most) shown.text = firstOf(shown.text, most);
    let stored = null;
    if (cell.formula && (fullCalc || cell.kind === KIND.NONE)) {
      if (cell.kind !== KIND.NONE) stored = shown.text;
      shown = { text: "", type: "empty", state: "uncalculated" };
    }
    const align = style?.align ?? (shown.type === "number" ? "right" : shown.type === "bool" || shown.type === "error" ? "center" : "left");
    const valign = style?.valign ?? "bottom";
    const wrap = style?.wrap === true || LINED.has(style?.align) || LINED.has(valign);
    const ink = formatInk(cell, code) ?? style?.ink ?? null;
    return { ...shown, align, valign, wrap, bold: style?.bold === true, italic: style?.italic === true, ink, stored };
  };

  // A cell's value as Excel's own bar writes it (the page's cell bar, X3): a number in General at 15 digits (0.1+0.2 is 0.3), a
  // date's serial as 2026-12-15 (a time with it 2026-12-15 08:30:00, a time alone 08:30:00) where its format is a date's, a
  // percent's as 12.5%; a text whole; TRUE or FALSE; an error as written; an ISO date as its date and time; null where there is
  // no value (a formula with no result, a shared string the table does not have).
  const raw = (cell) => {
    const code = codeOf(cell.xf);
    const plain = (number) => String(Number(Number(number).toPrecision(15)));
    const dated = (serial) => {
      if (!Number.isFinite(serial) || serial < 0) return plain(serial);
      const whole = Math.floor(serial);
      const time = serial - whole > 1e-9;
      const form = whole === 0 && time ? "hh:mm:ss" : time ? "yyyy-mm-dd hh:mm:ss" : "yyyy-mm-dd";
      return formatValue(form, serial, { date1904 });
    };
    switch (cell.kind) {
      case KIND.NUMBER:
        const ready = prepareFormat(code);
        if (ready.date) return dated(cell.num);
        if (percent(ready.code)) return `${plain(cell.num * 100)}%`;
        return plain(cell.num);
      case KIND.SHARED:
        return string(cell.num);
      case KIND.TEXT:
        return cell.text ?? "";
      case KIND.BOOL:
        return cell.num ? "TRUE" : "FALSE";
      case KIND.ERROR:
        return cell.text ?? "";
      case KIND.ISO: {
        const serial = serialOfIso(cell.text);
        return serial === null ? cell.text ?? "" : dated(date1904 ? serial - DAYS_1904 : serial);
      }
      default:
        return null;
    }
  };

  return { codeOf, show, string, raw };
}

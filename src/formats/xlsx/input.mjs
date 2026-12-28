// How the words typed into a cell are taken (docs/folders.md "Excel workbooks", "Typed words"): as Excel takes them, held to what a
// copy of Excel made of the same words (tests/unit/xlsx-input.mjs, tests/fixtures/xlsx/answers/input/). Pure: no file, no Node.
//
//   readInput(words, { code, date1904, order, year, lang }) →
//     { kind: "empty" }                              nothing typed: the cell is emptied
//     { kind: "text", value }                        the words as typed (a leading ' taken off; line breaks kept, as \n)
//     { kind: "number", value, format?, formatId? }  a number, a date or a time (a serial of the workbook's date system)
//     { kind: "bool", value }                        TRUE, FALSE
//     { kind: "error", value }                       "#N/A" and its kin
//     { kind: "formula", value }                     the text after "=", unread (the caller reads and checks it)
//     { kind: "refused", why: "long" }               more characters than a cell holds
//
// `code` is the cell's number format code (General where it has none), `date1904` the workbook's date system, `order` the reader's
// date order ("ymd", "mdy" or "dmy": dateOrder(locale)), `year` the year of a date typed without one (the current year), `lang` the
// reader's language ("zh" or "en": the code of a built-in format). `format` comes only where the cell is General and the words bring
// one (a date, a time, a percent, money, a thousands separator, an exponent, a fraction), and `formatId` with it where Excel writes
// that built-in id alone, with no code in the file.
//
// Where the words would not give the number they look like, they are kept as text. So, unlike Excel:
//  - more than 15 digits and nothing else (an identity card, an order number): Excel writes zeros for those past the 15th;
//  - a number too small for Excel to hold in full (it makes 1e-308 a 0);
//  - what Excel reads only by stretching: 31/4 as April 1931, Dec 55 as December 1955, 8:60 as 9:00, 8: as 8:00, €5 as 5, US$5;
//  - a cell with a format of its own keeps it (Excel replaces a date's or a percent's format for some words);
//  - "1900-01-00", the words of a midnight in a cell formatted as a date (display.mjs raw), is 0.
// And one thing Excel does only as a person types (never through its object model): in a cell formatted as a percent, a plain
// number of 1 or more is so many percent (12 is 12%), one under 1 is as typed (0.5 is 50%).
import * as numfmt from "numfmt";
import { BUILTIN_EN, BUILTIN_ZH } from "./display.mjs";

/** How many characters a cell's text holds. */
export const TEXT_MOST = 32_767;
// No number or date is longer: what is, is text, and none of the patterns below meets a long text
const VALUE_MOST = 255;
const DIGITS_MOST = 15;
const DAYS_1904 = 1462;
const LARGEST = 9.99999999999999e307;
const SMALLEST = 2.2250738585072014e-308;
const ERRORS = new Set(["#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#GETTING_DATA"]);
// The money formats Excel writes (the codes as it writes them into styles.xml): without and with decimals.
const MONEY = {
  "¥": ['"¥"#,##0;[Red]"¥"\\-#,##0', '"¥"#,##0.00;[Red]"¥"\\-#,##0.00'],
  $: ["\\$#,##0_);[Red]\\(\\$#,##0\\)", "\\$#,##0.00_);[Red]\\(\\$#,##0.00\\)"],
};
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// Every space below is U+0020: a tab, a no-break space or a line break makes the words text, as it does in Excel.
// A number: digits (groups of three or more after a comma, as Excel takes them), a fraction, or a decimal with an exponent; around
// it brackets, a sign, a currency sign and a percent sign (in any order), spaces between them all.
const NUMBER = /^([ (+\-%¥$]*)(?:(\d+(?:,\d{3,})*) (\d+)\/(\d+)|(\d+(?:,\d{3,})*(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?)([ )%]*)$/;
const SEP = "(?: *[-/] *| +)";
const DATE_THREE = /^(\d{1,4}) *[-/] *(\d{1,2}) *[-/] *(\d{1,4})$/;
const DATE_TWO = /^(\d{1,4}) *[-/] *(\d{1,4})$/;
const DAY_MONTH = new RegExp(`^(\\d{1,2})${SEP}([a-z]+)(?:${SEP}(\\d{4}|\\d{2}))?$`, "i");
const MONTH_NUMBER = new RegExp(`^([a-z]+)${SEP}(\\d{4}|\\d{1,2})$`, "i");
const MONTH_DAY_YEAR = /^([a-z]+) +(\d{1,2}) *, +(\d{4}|\d{2})$/i;
const CN_DATE = /^(\d{4}|\d{2})年(\d{1,2})月(\d{1,2})日$/;
const CN_MONTH = /^(\d{4})年(\d{1,2})月$/;
const CN_DAY = /^(\d{1,2})月(\d{1,2})日$/;
const CN_CLOCK = /^(上午|下午)?(\d{1,2})时(\d{1,2})分(?:(\d{1,2})秒)?$/;
// AM and PM as Excel takes them after a time, its Chinese words too
const HALF = "(?:[ap]m?|上午|下午)";
const CLOCK = `\\d{1,4}:\\d{1,2}(?::\\d{1,2})?(?:\\.\\d+)?(?: +${HALF})?`;
const CLOCK_ONLY = new RegExp(`^(\\d{1,4}):(\\d{1,2})(?::(\\d{1,2}))?(\\.\\d+)?(?: +(${HALF}))?$`, "i");
const HOUR_ONLY = new RegExp(`^(\\d{1,2}) +(${HALF})$`, "i");
const CLOCK_LAST = new RegExp(`^(.+?) +(${CLOCK})$`, "i");
const CLOCK_FIRST = new RegExp(`^(${CLOCK}) +(.+)$`, "i");

// Full-width forms of ASCII (１２：ＰＭ) and the ideographic space, as Excel reads them in a number or a date.
const halfWidth = (text) => text.replace(/[\uff01-\uff5e\u3000]/g, (char) => (char === "\u3000" ? " " : String.fromCharCode(char.charCodeAt(0) - 0xfee0)));

const isGeneral = (code) => code === null || code === undefined || /^(\[\$[^\]]*\])*General$/i.test(String(code).trim()) || String(code).trim() === "";
// (numfmt throws for a code it cannot read: such a format is neither text nor percent)
const asks = (test, code) => {
  try {
    return test(String(code));
  } catch {
    return false;
  }
};

// ---------- numbers ----------

// digits × 10^exponent, the digits cut at the 15th as Excel cuts them; null where Excel would not hold the number.
function decimal(digits, exponent) {
  let kept = digits.replace(/^0+/, "");
  if (kept === "") return 0;
  let at = exponent;
  if (kept.length > DIGITS_MOST) {
    at += kept.length - DIGITS_MOST;
    kept = kept.slice(0, DIGITS_MOST);
  }
  const value = Number(`${kept}e${at}`);
  return value >= SMALLEST && value <= LARGEST ? value : null; // (an exponent of many digits reads as NaN: refused too)
}

// { value, id (a built-in format) } or { value, format (a money code) }, or null.
function readNumber(text, percentCell) {
  const match = NUMBER.exec(text);
  if (!match) return null;
  const [, before, whole, numerator, denominator, mantissa, exponent, after] = match;
  const around = before + after;
  const count = (char) => around.split(char).length - 1;
  const signs = count("+") + count("-");
  const money = [...around].filter((char) => char === "¥" || char === "$");
  const percent = count("%");
  const open = count("(");
  if (signs > 1 || money.length > 1 || percent > 1 || open !== count(")") || open > 1 || (open && signs) || (money.length && percent)) return null;
  const minus = open === 1 || around.includes("-");
  const plain = !money.length && !percent && exponent === undefined && numerator === undefined;

  let value;
  let id = null;
  if (numerator !== undefined) {
    const under = Number(denominator);
    if (under < 1 || under > 32_767 || Number(numerator) > 32_767) return null;
    value = Number(whole.replace(/,/g, "")) + Number(numerator) / under;
    if (value > LARGEST) return null;
    if (percent) value /= 100;
    id = percent ? 10 : denominator.length > 1 ? 13 : 12;
  } else {
    const [integer, fraction = ""] = mantissa.split(".");
    const digits = integer.replace(/,/g, "") + fraction;
    // An identity card or an order number: the digits past the 15th would be zeros for good
    if (plain && !open && !mantissa.includes(".") && !mantissa.includes(",") && integer.length > DIGITS_MOST) return null;
    let at = Number(exponent ?? 0) - fraction.length;
    if (percent) at -= 2;
    value = decimal(digits, at);
    if (value !== null && percentCell && plain && value >= 1) value = decimal(digits, at - 2);
    if (value === null) return null;
    const point = mantissa.includes(".");
    if (exponent !== undefined) id = 11;
    else if (percent) id = point ? 10 : 9;
    else if (money.length) return { value: minus && value ? -value : value, format: MONEY[money[0]][point ? 1 : 0] };
    else if (mantissa.includes(",")) id = point ? 4 : 3;
  }
  return { value: minus && value ? -value : value, ...(id === null ? {} : { id }) };
}

// ---------- dates ----------

// The serial of a day in the 1900 system, or null: a year Excel has no date of, a day its month has not.
function serialOf(year, month, day) {
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1) return null;
  if (year === 1900 && month === 2 && day === 29) return 60; // the day Excel has and the calendar has not
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  const days = (Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86_400_000;
  return days < 61 ? days - 1 : days;
}

// A year as typed: four digits as they are, one or two as Windows takes them (00–29 this century, 30–99 the last).
const yearOf = (digits) => (digits.length === 4 ? Number(digits) : digits.length <= 2 ? Number(digits) + (Number(digits) < 30 ? 2000 : 1900) : null);

const monthOf = (word) => (word.length < 3 ? 0 : MONTHS.findIndex((month) => month.startsWith(word.toLowerCase())) + 1);

const dated = (year, month, day, id) => {
  const serial = year === null ? null : serialOf(year, month, day);
  return serial === null ? null : { serial, id };
};

// A date of digits: 2026-12-27, 12/27/2026, 12/27.
function digitDate(text, order, now) {
  const three = DATE_THREE.exec(text);
  if (three) {
    const [, a, b, c] = three;
    if (a.length === 4 || (order !== "mdy" && order !== "dmy")) return c.length <= 2 ? dated(yearOf(a), Number(b), Number(c), 14) : null;
    if (a.length > 2) return null;
    const [month, day] = order === "mdy" ? [a, b] : [b, a];
    return dated(yearOf(c), Number(month), Number(day), 14);
  }
  const two = DATE_TWO.exec(text);
  if (!two) return null;
  const [, a, b] = two;
  const yearFirst = order !== "mdy" && order !== "dmy";
  // a month of a year: 2026/12 where the year comes first, 12/2026 where it comes last
  if (a.length === 4) return yearFirst && b.length <= 2 ? dated(Number(a), Number(b), 1, 17) : null;
  if (b.length === 4) return !yearFirst && a.length <= 2 ? dated(Number(b), Number(a), 1, 17) : null;
  if (a.length > 2 || b.length > 2) return null;
  const id = yearFirst ? 58 : 16;
  const [first, second] = [Number(a), Number(b)];
  if (order === "dmy") return dated(now, second, first, id);
  // where the year comes first, 27/12 is 27 December: no month is 27
  return dated(now, first, second, id) ?? (yearFirst && first > 12 ? dated(now, second, first, id) : null);
}

// A date with an English month name: 27-Dec, Dec 27, 2026, January 2026.
function namedDate(text, now) {
  let match = DAY_MONTH.exec(text);
  if (match) {
    const [, day, word, year] = match;
    return monthOf(word) ? dated(year === undefined ? now : yearOf(year), monthOf(word), Number(day), year === undefined ? 16 : 15) : null;
  }
  match = MONTH_NUMBER.exec(text);
  if (match) {
    const [, word, number] = match;
    if (!monthOf(word)) return null;
    return number.length === 4 ? dated(Number(number), monthOf(word), 1, 17) : dated(now, monthOf(word), Number(number), 16);
  }
  match = MONTH_DAY_YEAR.exec(text);
  if (!match) return null;
  const [, word, day, year] = match;
  return monthOf(word) ? dated(yearOf(year), monthOf(word), Number(day), 15) : null;
}

// 2026年12月27日, 2026年12月, 12月27日 (Excel takes these after a space too)
function chineseDate(text, now) {
  let match = CN_DATE.exec(text);
  if (match) return dated(yearOf(match[1]), Number(match[2]), Number(match[3]), 31);
  match = CN_MONTH.exec(text);
  if (match) return dated(Number(match[1]), Number(match[2]), 1, 57);
  match = CN_DAY.exec(text);
  return match ? dated(now, Number(match[1]), Number(match[2]), 58) : null;
}

// ---------- times ----------

const afternoon = (half) => /^p|下午/i.test(half);
// Seconds as a part of a day, to the millisecond, as Excel holds them
const timeOf = (seconds) => Math.round(seconds * 1000) / 1000 / 86_400;

// A time of day or a length of time as { time (in days), hours, id }, or null. 12:30.5 is minutes and seconds.
function readClock(text) {
  let match = HOUR_ONLY.exec(text);
  if (match) {
    const hour = Number(match[1]);
    const hours = (hour % 12) + (afternoon(match[2]) ? 12 : 0);
    return hour > 12 ? null : { time: timeOf(hours * 3600), hours, id: 18 };
  }
  match = CLOCK_ONLY.exec(text);
  if (!match) return null;
  const [, first, second, third, part, half] = match;
  const fraction = part === undefined ? 0 : Number(part);
  if (part !== undefined && third === undefined) {
    if (half || Number(second) > 59) return null;
    return { time: timeOf(Number(first) * 60 + Number(second) + fraction), hours: 0, id: 47, minutes: true };
  }
  let hours = Number(first);
  if (Number(second) > 59 || Number(third ?? 0) > 59 || (half && hours > 12)) return null;
  if (half) hours = (hours % 12) + (afternoon(half) ? 12 : 0);
  const time = timeOf(hours * 3600 + Number(second) * 60 + Number(third ?? 0) + fraction);
  const id = half ? (third === undefined ? 18 : 19) : part !== undefined ? 47 : hours >= 24 ? 46 : third === undefined ? 20 : 21;
  return { time, hours, id };
}

// 8时30分, 下午8时30分15秒
function chineseClock(text) {
  const match = CN_CLOCK.exec(text);
  if (!match) return null;
  const [, half, first, minute, second] = match;
  let hour = Number(first);
  if (Number(minute) > 59 || Number(second ?? 0) > 59 || (half ? hour < 1 || hour > 12 : hour > 23)) return null;
  if (half) hour = (hour % 12) + (half === "下午" ? 12 : 0);
  return { time: timeOf(hour * 3600 + Number(minute) * 60 + Number(second ?? 0)), id: half ? (second === undefined ? 55 : 56) : second === undefined ? 32 : 33 };
}

// A date and a time, either first, in digits or with a month name: 2026-12-27 8:30.
function dateAndTime(text, order, now) {
  let match = CLOCK_LAST.exec(text);
  let [day, clock] = match ? [match[1], match[2]] : [null, null];
  if (!match) {
    match = CLOCK_FIRST.exec(text);
    if (!match) return null;
    [clock, day] = [match[1], match[2]];
  }
  const date = digitDate(day, order, now) ?? namedDate(day, now);
  const time = readClock(clock);
  if (!date || date.id === 17 || !time || time.minutes || time.hours > 23) return null;
  return { serial: date.serial + time.time, id: 22 };
}

// A date, a time, or both, as a number of the workbook's date system: { value, id }, or null. `led`: a space before the words.
function readWhen(text, led, { date1904, order, year }) {
  let found = chineseDate(text, year);
  if (!found && !led) {
    const clock = readClock(text) ?? chineseClock(text);
    if (clock) return { value: clock.time, id: clock.id };
    // what a midnight in a date's cell reads as (display.mjs raw): Excel's own day 0
    if (text === "1900-01-00" && !date1904) return { value: 0, id: 14 };
    found = digitDate(text, order, year) ?? namedDate(text, year) ?? dateAndTime(text, order, year);
  }
  if (!found) return null;
  const value = date1904 ? found.serial - DAYS_1904 : found.serial;
  return value < 0 ? null : { value, id: found.id };
}

// ---------- the words ----------

const textResult = (value) => (value.length > TEXT_MOST ? { kind: "refused", why: "long" } : { kind: "text", value });

/** The words typed into a cell, taken: see the head of this file. */
export function readInput(words, { code = "General", date1904 = false, order = "ymd", year = new Date().getFullYear(), lang = "zh" } = {}) {
  const typed = String(words ?? "").replace(/\r\n?/g, "\n");
  if (typed === "") return { kind: "empty" };
  if (typed[0] === "'" || typed[0] === "＇") return textResult(typed.slice(1));
  if (asks(numfmt.isTextFormat, code ?? "General")) return textResult(typed);
  if ((typed[0] === "=" || typed[0] === "＝") && typed.length > 1) return { kind: "formula", value: typed.slice(1) };
  if (typed.length > VALUE_MOST) return textResult(typed);

  const half = halfWidth(typed);
  if (/^(true|false)$/i.test(half)) return { kind: "bool", value: half.length === 4 };
  if (typed[0] === "#" && ERRORS.has(half.toUpperCase())) return { kind: "error", value: half.toUpperCase() };

  const trimmed = half.replace(/ +$/, "");
  const inner = trimmed.replace(/^ +/, "");
  const found =
    readNumber(trimmed, asks(numfmt.isPercentFormat, code ?? "General")) ?? readWhen(inner, inner !== trimmed, { date1904, order, year });
  if (!found) return textResult(typed);
  const result = { kind: "number", value: found.value };
  if (isGeneral(code)) {
    if (found.format !== undefined) result.format = found.format;
    else if (found.id !== undefined) Object.assign(result, { format: (lang === "en" ? BUILTIN_EN : BUILTIN_ZH)[found.id], formatId: found.id });
  }
  return result;
}

/**
 * The words that give `text` back as a text when typed: itself, or with a ' before it where typing it would make something else
 * of it (a number, a date, a formula).
 */
export function textWords(text, options) {
  const read = readInput(text, options);
  return read.kind === "text" && read.value === text ? text : `'${text}`;
}

// (The page's too: the reader's order goes with an edit.)
export { dateOrder } from "../../shared/date-order.mjs";

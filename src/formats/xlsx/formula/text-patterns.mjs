import { formatValue } from "../display.mjs";
import { at15, unknown } from "./values.mjs";

// The patterns TEXT is worked out by (docs/folders.md "Excel workbooks", "Its formulas"). numfmt, which shows the cells, does the work,
// but only of the patterns held here to what Excel says, and those only where Excel says the same whatever language it runs in: not the
// names of days and months, AM and PM, a colour, a condition, a locale, a fraction, an exponent, "General", a letter without quotes (a
// Chinese Excel takes "kg" for a mistake), a full-width mark (it makes it a half-width one). A pattern is of numbers or of days.
//
// The marks for the thousands, the decimals, a day's and a time's parts ("," "." "/" ":") are those of a Chinese and an English Excel; one
// set to another country's writes its own, as it does in every cell.

const LONGEST = 255;
/** What stands for itself: a mark, a Han character, a quoted text, a character after \, the room of one after _. */
const SAID = String.raw`(?:[ \-+()$\u00a5\u4e00-\u9fff]|"[^"]*"|\\[\x20-\x7e\u4e00-\u9fff]|_[\x20-\x7e])`;
const CORE = String.raw`(?:#+0*|0+)(?:,(?:#+0*|0+))*(?:\.(?:0+#*|#+))?,*`;
const NUMBER = new RegExp(`^${SAID}*(?:${CORE}%?${SAID}*)?$`);
const GROUPS = new RegExp(`^${SAID}*0+(?:${SAID}+0+)+${SAID}*$`); // 000-0000-0000
const PLAIN = /^[\x20-\x7e\u00a5\u4e00-\u9fff]*$/;

const BETWEEN = String.raw`(?:[ \-/.:]|[\u5e74\u6708\u65e5\u65f6\u5206\u79d2]|"[^"]*"|\\[ \-/.:])*`; // 年月日时分秒
const FIRST = String.raw`(?:[ \u5e74\u6708\u65e5\u65f6\u5206\u79d2]|"[^"]*"|\\[ \-/.:])*`; // (a pattern that begins with a / is a mistake to Excel)
const some = (...parts) => parts.map((part) => `(?:${part}${BETWEEN})?`).join("");
const DAYS = [["yyyy|yy", "mm?", "dd?"], ["mm?", "dd?", "yyyy|yy"], ["dd?", "mm?", "yyyy|yy"]].map((parts) => some(...parts.map((part) => `(?:${part})`)));
const HOURS = `(?:hh?${BETWEEN}(?:mm?${BETWEEN}(?:ss?${BETWEEN})?)?|mm?${BETWEEN}ss?${BETWEEN})`;
const PASSED = `(?:\\[hh?\\]${BETWEEN}(?:mm?${BETWEEN}(?:ss?${BETWEEN})?)?|\\[mm?\\]${BETWEEN}(?:ss?${BETWEEN})?|\\[ss?\\]${BETWEEN})`;
const DATE = new RegExp(`^${FIRST}(?:${DAYS.join("|")})${HOURS}?$`, "i");
const LASTED = new RegExp(`^${FIRST}${PASSED}$`, "i");

// The parts of a pattern between its ";", those inside a quoted text or after a \ left alone.
function sections(code) {
  const out = [""];
  for (const part of code.match(/"[^"]*"|[\\_][\s\S]|[\s\S]/g) ?? []) {
    if (part === ";") out.push("");
    else out[out.length - 1] += part;
  }
  return out;
}

const known = new Map();
/** What pattern `code` is of: "number", "date" or "hours" ([h]:mm); throws { unknown } for one not among those known. */
function kindOf(code) {
  let kind = known.get(code);
  if (kind === undefined) {
    if (known.size > 1_000) known.clear();
    known.set(code, (kind = read(code)));
  }
  if (kind === null) throw unknown("pattern");
  return kind;
}
function read(code) {
  if (code === "" || code.length > LONGEST || !PLAIN.test(code)) return null;
  const parts = sections(code);
  if (parts.length === 4 && parts[3] !== "@") return null;
  const numbers = parts.slice(0, 3);
  if (parts.length > 4 || numbers[0] === "") return null;
  if (numbers.every((part) => NUMBER.test(part) || GROUPS.test(part)) && /[#0]/.test(numbers[0].replace(/"[^"]*"|[\\_][\s\S]/g, ""))) return "number";
  if (parts.length > 2 || (parts[1] ?? "@") !== "@" || !/[ymdhs]/i.test(parts[0].replace(/"[^"]*"|\\[\s\S]/g, ""))) return null;
  return DATE.test(parts[0]) ? "date" : LASTED.test(parts[0]) ? "hours" : null;
}

/**
 * Number `value` as pattern `code` writes it. Where the pattern is a day's, day(whether it counts hours past a day) is called before: to
 * say what is no day of Excel's, or stands too near between two seconds.
 */
export function textBy(code, value, day) {
  const kind = kindOf(code);
  if (kind === "number") return formatValue(code, at15(value)); // its 15 digits, before a % moves them
  day(kind === "hours");
  return formatValue(code, value);
}
/** Whether TEXT's pattern `code` is one of those known (else it throws): a text that is no number is written as it is by any of them. */
export const holds = (code) => kindOf(code) !== null;

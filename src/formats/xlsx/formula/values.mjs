// What a formula's values are and how Excel turns one into another (docs/folders.md "Excel workbooks", "Its formulas"). A value: a
// number, a string, a boolean, null (a blank cell; it stays blank through IF and the lookups) or an error ({ error: "#N/A" }).
// Two things are thrown, plain objects both: an error (the answer of what was being worked out), and { unknown: why }, "Gallery
// does not know what Excel says here", which makes the cell "not calculated". Every rule was tried in Excel (tests/unit/
// xlsx-calculate.mjs has its answers); where a case was not, or the answers differed, it is unknown, never a guess.

const error = (code) => Object.freeze({ error: code });
export const ERROR = Object.freeze({ NULL: error("#NULL!"), DIV: error("#DIV/0!"), VALUE: error("#VALUE!"), REF: error("#REF!"), NAME: error("#NAME?"), NUM: error("#NUM!"), NA: error("#N/A") });
const BY_CODE = new Map(Object.values(ERROR).map((each) => [each.error, each]));
const reasons = new Map();
/** What is thrown where Excel's answer is not known: `why` in a word. */
export function unknown(why) {
  let said = reasons.get(why);
  if (!said) reasons.set(why, (said = Object.freeze({ unknown: why })));
  return said;
}
export const isError = (value) => value !== null && typeof value === "object" && value.error !== undefined;
/** The error a cell or a formula says by its code; the newer ones (#SPILL!, #CALC!) are not known. */
export function errorOf(code) {
  const known = BY_CODE.get(String(code).toUpperCase());
  if (!known) throw unknown("error");
  return known;
}

/** The longest text a cell holds. */
export const TEXT_MOST = 32_767;
/** The smallest number Excel keeps (below it, 0: when exactly was not tried). */
const SMALLEST = 2.2250738585072014e-308;

/** A number worked out as an answer: past a double's range #NUM!, never -0. */
export function finite(number) {
  if (!Number.isFinite(number)) throw ERROR.NUM;
  if (number === 0) return 0;
  if (Math.abs(number) < SMALLEST) throw unknown("small");
  return number;
}
/** `number` as Excel sees it where it looks at 15 digits. */
export const at15 = (number) => (Number.isInteger(number) && Math.abs(number) < 1e15 ? number : Number(number.toPrecision(15)));

/**
 * A number cut to a whole one the way LEFT, INDEX, DATE and most of Excel's functions do it: what is less than 2^-22 short of the next
 * one is that one (0.29*100 is 29), half as much below 0. MID, REPT, CHOOSE, LARGE, EDATE, WORKDAY take the number as it is.
 */
export function cut(number) {
  const near = number < 0 ? 2 ** -23 : 2 ** -22;
  const short = Math.ceil(number) - number;
  if (Math.abs(short - near) < near / 250) throw unknown("digits"); // where exactly was not told
  return (short < near ? Math.ceil(number) : Math.floor(number)) || 0;
}
const buffer = new DataView(new ArrayBuffer(8));
const exponentOf = (number) => {
  buffer.setFloat64(0, number);
  return (buffer.getUint16(0) >> 4) & 0x7ff;
};
/** What is left of `first` when so little is that it is only the rounding: 0 (Excel's: 50 binary places below the first number). */
export const snapped = (first, rest) => (rest !== 0 && exponentOf(first) - exponentOf(rest) >= 50 ? 0 : rest);

// ---------- text ----------

const SURROGATE = /[\ud800-\udfff]/;
/** `text` where its letters are counted, cut or changed: not with characters of two code units (their count changed between versions). */
export function plainText(text) {
  if (SURROGATE.test(text)) throw unknown("characters");
  return text;
}
export function textMade(text) {
  if (text.length > TEXT_MOST) throw unknown("long");
  return text;
}

// The characters whose equality is plain: ASCII, Han, a few Chinese marks that have no ASCII twin. The others are the same or not by
// the way they are compared: "Ａ" is not = "A" and yet MATCH and COUNTIF find it, "ß" is = "ss" and MATCH does not find it.
const PLAIN_CHARACTERS = /^[\x20-\x7e\u4e00-\u9fff\u3001\u3002\u300a\u300b\u3010\u3011]*$/;
const lower = (text) => text.replace(/[A-Z]+/g, (each) => each.toLowerCase());
// A text with every form of one letter as one, its accents and the signs that may count for nothing dropped: two texts of other ones
// are different to Excel whatever way it compares them.
const loose = (text) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .toUpperCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\x20-\x7e\u3001-\u3011]+/gu, "")
    .replace(/[\u3041-\u3096]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) + 0x60))
    .replace(/Æ/g, "AE")
    .replace(/Œ/g, "OE")
    .replace(/Þ/g, "TH");
/** Whether two texts are the same to Excel (their case is not looked at), however it compares them. */
export function sameText(a, b) {
  if (a === b || (a.length === b.length && lower(a) === lower(b))) return true;
  if ((PLAIN_CHARACTERS.test(a) && PLAIN_CHARACTERS.test(b)) || loose(a) !== loose(b)) return false;
  throw unknown("characters");
}
const PARTS = /~[*?~]|[*?]|[^*?~]+|~/g;
/** Whether a text can be a pattern: a * (any letters), a ? (one of any), a ~ before them. */
export const isPattern = (text) => /[*?~]/.test(text);
// A pattern is held to a text piece by piece, never tried again another way (a regular expression with six * in it goes through a text
// of two hundred letters for minutes): what stands between two * is found at the first place it can be, for whatever comes after it has
// most room then; the first piece stands at the text's start, the last at its end. A piece: its letters, and which of them may be any.
const piece = () => ({ text: "", any: null });
const stands = ({ text, any }, within, at) => {
  if (any === null) return within.startsWith(text, at);
  for (let i = 0; i < text.length; i += 1) if (!any.has(i) && text.charCodeAt(i) !== within.charCodeAt(at + i)) return false;
  return true;
};
const foundAt = (each, within, from, end) => {
  const last = end - each.text.length;
  if (each.any === null) {
    const at = within.indexOf(each.text, from);
    return at <= last ? at : -1;
  }
  for (let at = from; at <= last; at += 1) if (stands(each, within, at)) return at;
  return -1;
};
function fits(pieces, within) {
  const [first, last] = [pieces[0], pieces[pieces.length - 1]];
  if (pieces.length === 1) return first.text.length === within.length && stands(first, within, 0);
  const end = within.length - last.text.length;
  let at = first.text.length;
  if (at > end || !stands(first, within, 0) || !stands(last, within, end)) return false;
  for (let i = 1; i < pieces.length - 1; i += 1) {
    const found = foundAt(pieces[i], within, at, end);
    if (found < 0) return false;
    at = found + pieces[i].text.length;
  }
  return true;
}
/** A test of a text by pattern `text`; `any`: of texts of any length (a criterion's; a lookup finds none past 255 letters). */
export function pattern(text, any = false) {
  if (text.length > 255) throw unknown("long");
  const [exact, rough] = [[piece()], [piece()]];
  for (const part of text.match(PARTS) ?? []) {
    if (part === "~" || part === "~~") throw unknown("wildcard"); // MATCH finds a ~ by ~~, COUNTIF does not
    const own = exact[exact.length - 1];
    if (part === "*") exact.push(piece());
    else if (part === "?") {
      (own.any ??= new Set()).add(own.text.length);
      own.text += "?";
    }
    if (part === "*" || part === "?") rough.push(piece());
    else {
      const said = part[0] === "~" ? part[1] : part;
      own.text += lower(said);
      rough[rough.length - 1].text += loose(said);
    }
  }
  const plain = PLAIN_CHARACTERS.test(text);
  return (cell) => {
    // of plain characters alone, loose() changes nothing that lower() does not
    if (plain && (any || cell.length <= 255) && PLAIN_CHARACTERS.test(cell)) return fits(exact, lower(cell));
    if (!fits(rough, loose(cell))) return false;
    if (cell.length > 255 && !any) throw unknown("long");
    if (/[\p{M}\p{C}]/u.test(cell.replace(/\n/g, " "))) throw unknown("characters");
    if (fits(exact, lower(cell))) return true;
    if (plain && PLAIN_CHARACTERS.test(cell)) return false;
    throw unknown("characters");
  };
}
const ORDERED = /^[0-9A-Za-z]*$/;

// A text that is a number, as Excel reads one: digits, a point, a sign, a percent, at most 15 digits, blanks around it (taken off first:
// a text of thirty thousand blanks and a letter is not gone through once for each of them).
const PLAIN = /^([+-]?)(\d*)(?:\.(\d*))?(%?)$/;
const unspaced = (text) => {
  let [from, to] = [0, text.length];
  while (from < to && text[from] === " ") from += 1;
  while (to > from && text[to - 1] === " ") to -= 1;
  return text.slice(from, to);
};
const MONTH = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;
const CURRENCY = /^[A-Za-z]{2,3} *[-+]?[\d.]/;
const NUMERAL = /^[〇零一二三四五六七八九十百千万亿两壹贰叁肆伍陆柒捌玖拾上下公民平昭大令明半第]/;
/** The number text `text` is, or null when it is surely none; unknown when Excel may read one in it (a date, a price, 1e5). */
export function numberIn(text) {
  const match = PLAIN.exec(unspaced(text));
  if (match) {
    const digits = `${match[2]}${match[3] ?? ""}`;
    if (digits === "") {
      if (/^ *$/.test(text) || text === "." || text === "-" || text === "+" || text === "%") return null;
      throw unknown("number");
    }
    if (match[2] === "" || digits.length > 15 || match[3] === "") throw unknown("number");
    const number = Number(`${match[1]}${match[2]}${match[3] ? `.${match[3]}` : ""}`);
    return match[4] ? number / 100 : number || 0;
  }
  // Han numerals alone are none, a day or a time written in them neither (上海, 一组, 二〇二六年一月一日: 12,600 asked)
  if (!/[\p{N}]/u.test(text.replace(/〇/g, ""))) return null;
  if (/^[A-Za-z]/.test(text) && !MONTH.test(text) && !CURRENCY.test(text)) return null;
  if (/^[\u4e00-\u9fff]/.test(text) && !NUMERAL.test(text)) return null;
  throw unknown("number");
}

// ---------- one kind into another ----------

/** Value `value` where a number is meant. */
export function toNumber(value) {
  if (typeof value === "number") return value;
  if (value === null) return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const number = numberIn(value);
    if (number === null) throw ERROR.VALUE;
    return number;
  }
  throw value;
}
/** Value `value` where a text is meant: a number at 15 digits, as General writes it in a text. */
export function toText(value) {
  if (typeof value === "string") return value;
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (value === 0) return "0";
    const size = Math.abs(value);
    if (size >= 1e15 || size < 1e-4) throw unknown("number-text");
    return String(Number(value.toPrecision(15)));
  }
  throw value;
}
/** Value `value` where a yes or no is meant. */
export function toBool(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (value === null) return false;
  if (typeof value === "string") {
    if (/^\s*(?:true|false|真|假)\s*$/i.test(value)) throw unknown("bool");
    throw ERROR.VALUE;
  }
  throw value;
}

const rank = (value) => (typeof value === "number" ? 0 : typeof value === "string" ? 1 : 2);
const emptyLike = (value) => (typeof value === "string" ? "" : typeof value === "boolean" ? false : 0);
/** Whether two numbers are the same to Excel's comparisons: at 15 digits. */
export const sameNumber = (a, b) => a === b || (Math.sign(a) === Math.sign(b) && at15(a) === at15(b));
/** Whether `a` = `b` (values, no errors). */
export function equal(a, b) {
  const x = a === null ? emptyLike(b) : a;
  const y = b === null ? emptyLike(a) : b;
  if (typeof x !== typeof y) return false;
  if (typeof x === "number") return sameNumber(x, y);
  return typeof x === "string" ? sameText(x, y) : x === y;
}
/** Below 0, 0 or above it: `a` before, with or after `b` (numbers before texts before booleans). */
export function compare(a, b) {
  const x = a === null ? emptyLike(b) : a;
  const y = b === null ? emptyLike(a) : b;
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === "number") return sameNumber(x, y) ? 0 : x - y;
  if (typeof x === "boolean") return Number(x) - Number(y);
  if (sameText(x, y)) return 0;
  if (!ORDERED.test(x) || !ORDERED.test(y)) throw unknown("order");
  return lower(x) < lower(y) ? -1 : 1;
}

// ---------- a criterion (SUMIF's ">5", "abc") ----------

/** What a criterion of SUMIF and its like asks of a cell's value: a function of it, true or false; `.blank` its answer of a blank cell. */
export function criterion(asked) {
  const test = criterionOf(asked);
  test.blank = test(null);
  return test;
}
// A cell's text as a number where a number is asked of it.
const numeric = (value) => (typeof value === "number" ? value : typeof value === "string" ? numberIn(value) : null);
function criterionOf(asked) {
  if (isError(asked)) throw unknown("criterion");
  const value = asked === null ? 0 : asked;
  if (typeof value === "boolean") return (cell) => (typeof cell === "string" && /^(?:true|false)$/i.test(cell) ? raise("criterion") : cell === value);
  if (typeof value === "number") return (cell) => numberTest("=", value)(cell);
  const [, said, rest] = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(value);
  const op = said ?? "=";
  if (rest === "") {
    if (!said) return (cell) => cell === null || cell === "";
    if (op === "=") return (cell) => cell === null;
    if (op === "<>") return (cell) => cell !== null;
    throw unknown("criterion");
  }
  if (/^(?:true|false)$/i.test(rest.trim()) || rest.startsWith("#") || rest !== rest.trim()) throw unknown("criterion");
  if (isPattern(rest)) {
    if (op !== "=" && op !== "<>") throw unknown("wildcard");
    const fits = pattern(rest, true);
    return op === "=" ? (cell) => typeof cell === "string" && fits(cell) : (cell) => !(typeof cell === "string" && fits(cell));
  }
  const number = numberIn(rest);
  if (number !== null) return numberTest(op, number);
  if (op === "=") return (cell) => typeof cell === "string" && sameText(cell, rest);
  if (op === "<>") return (cell) => !(typeof cell === "string" && sameText(cell, rest));
  return (cell) => {
    if (typeof cell !== "string") return false;
    const side = compare(cell, rest);
    return op === "<" ? side < 0 : op === ">" ? side > 0 : op === "<=" ? side <= 0 : side >= 0;
  };
}
const raise = (why) => {
  throw unknown(why);
};
function numberTest(op, number) {
  // = finds a text of the number too; <> leaves out the numbers alone
  if (op === "=") {
    return (cell) => {
      const mine = numeric(cell);
      return mine !== null && sameNumber(mine, number);
    };
  }
  if (op === "<>") return (cell) => !(typeof cell === "number" && sameNumber(cell, number));
  return (cell) => {
    if (typeof cell !== "number") return false;
    const side = sameNumber(cell, number) ? 0 : cell - number;
    return op === "<" ? side < 0 : op === ">" ? side > 0 : op === "<=" ? side <= 0 : side >= 0;
  };
}

/** Whether two results are the same as a file keeps them: numbers to 15 digits, texts letter by letter. */
export function sameResult(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    if (a === b) return true;
    if (a === 0 || b === 0) return false;
    const unit = 10 ** (Math.floor(Math.log10(Math.abs(b))) - 14);
    return Math.abs(a - b) <= unit / 2;
  }
  if (isError(a) && isError(b)) return a.error === b.error;
  return a === b;
}

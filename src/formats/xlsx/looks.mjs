import { prepareFormat } from "./display.mjs";
import { ALIGNS } from "./patch/xf.mjs";

// What a cell's look is changed to (docs/folders.md "Editing a workbook", "A look"): bold, italic, where its words stand across it, one of
// the eight number formats the menu has, or one decimal more or fewer. Pure: it says which format is wanted; ./patch/styles.mjs restyle
// writes it, as a format of its own.
//   numberOf(kind, { lang, formats })    the format a kind is (restyle's `number`: an id or a code)
//   withDecimals(code, step)             a code with one decimal more (1) or fewer (-1) → { code } or { why }
//   shownDecimals(text)                  the decimals a number in General shows, plainDecimals(…) the code of so many
//   lookOfFormat(styles, display, xf)    what a format is in the menu's terms: { bold, italic, align: one of ./patch/xf.mjs ALIGNS or
//                                        null (another: over the selection, filled …), number: a kind, or null, ink: six hex digits or
//                                        "auto" (black, as nearly every file writes it, too), ground: the same or "none"; null: a pattern }

/** The number formats the menu has, in its order. */
export const NUMBER_KINDS = Object.freeze(["general", "number", "thousands", "money", "percent", "date", "time", "text"]);
/** The decimals a number is given, at most (the digits a number has). */
export const DECIMALS_MOST = 15;

const CODES = { general: "General", number: "0.00", thousands: "#,##0.00", percent: "0.00%", text: "@" };
// Money as the reader's language says it, a minus before it (Excel's own 货币; a sum typed with its sign has the red one: ./input.mjs).
const MONEY = { zh: '"¥"#,##0.00;"¥"\\-#,##0.00', en: '"$"#,##0.00;\\-"$"#,##0.00' };
// The two that Excel shows in the way of the system it runs on, by their ids, unless the file means something else by them.
const BY_ID = { date: [14, "yyyy/m/d"], time: [21, "h:mm:ss"] };

/** The number format `kind` as restyle takes it. `lang` the reader's ("zh", "en"), `formats` the file's own ([[id, code]]). */
export function numberOf(kind, { lang = "zh", formats = [] } = {}) {
  if (kind === "money") return MONEY[lang] ?? MONEY.en;
  const [id, code] = BY_ID[kind] ?? [];
  if (id === undefined) return CODES[kind];
  return formats.some(([own]) => own === id) ? code : id;
}

// A code cut into its parts (";" between), each a list of [words, whether they are the format's own letters: not in quotes or brackets,
// not after \ _ or *].
function partsOf(code) {
  const parts = [[]];
  for (const [words] of code.matchAll(/"[^"]*"?|[\\_*][^]?|\[[^\]]*\]?|;|[^"\\_*[;]+/g)) {
    if (words === ";") parts.push([]);
    else parts.at(-1).push([words, !/^["\\_*[]/.test(words)]);
  }
  return parts;
}
// A number's places in one run of a part: what is before, its whole digits, its decimals, and what is after (an exponent, a percent sign).
const NUMBER = /^([^0#?.]*)([0#?][0#?,]*)(?:\.([0#?]*))?((?:E[+-][0#?]+)?[^0#?.]*)$/i;

/**
 * `code` with a decimal more or fewer (`step` 1 or -1) in each of its parts that shows a number: { code }, or { why }: "none" (it shows
 * no number whose decimals can be told: a date, a text, a fraction, General), "least" (it has none left), "most".
 */
export function withDecimals(code, step) {
  const ready = prepareFormat(code);
  if (!ready.valid || ready.date || ready.general) return { why: "none" };
  let changed = false;
  let bound = "none";
  const parts = [];
  for (const part of partsOf(code)) {
    const runs = part.flatMap(([words, own], at) => (own && /[0#]/.test(words) ? [at] : []));
    if (!runs.length) {
      parts.push(part);
      continue;
    }
    const found = runs.length === 1 ? NUMBER.exec(part[runs[0]][0]) : null;
    if (!found || found[0].includes("/")) return { why: "none" };
    const [, before, digits, decimals = "", after] = found;
    if (step < 0 ? decimals === "" : decimals.length >= DECIMALS_MOST) {
      bound = step < 0 ? "least" : "most";
      parts.push(part);
      continue;
    }
    const next = step < 0 ? decimals.slice(0, -1) : `${decimals}${decimals.at(-1) ?? "0"}`;
    const whole = found[3] === undefined ? digits.replace(/,+$/, "") : digits; // ("#,##0,": thousands, the commas after the decimals)
    const words = `${before}${whole}${next ? `.${next}` : ""}${digits.slice(whole.length)}${after}`;
    parts.push(part.map((each, at) => (at === runs[0] ? [words, true] : each)));
    changed = true;
  }
  return changed ? { code: parts.map((part) => part.map(([words]) => words).join("")).join(";") } : { why: bound };
}

/** The decimals of a number that General shows as `text`: { places, exponent (it is shown as 1.2E+20) }, or null: no number. */
export function shownDecimals(text) {
  const found = /^-?\d+(?:\.(\d+))?(E[+-]\d+)?$/.exec(text);
  return found ? { places: found[1]?.length ?? 0, exponent: found[2] !== undefined } : null;
}
/** The code of a number with `places` decimals. */
export const plainDecimals = (places, exponent) => `0${places > 0 ? `.${"0".repeat(places)}` : ""}${exponent ? "E+00" : ""}`;

// Which of the menu's formats a code is one of, whatever its decimals; null: none of them (a fraction, a format that shows nothing).
function kindOf(code) {
  const ready = prepareFormat(code);
  if (ready.general) return "general";
  const [first] = partsOf(code);
  const own = first.filter(([, is]) => is).map(([words]) => words).join("");
  if (ready.date) return /[ydaeg年月日]/i.test(own.replace(/AM\/PM|A\/P|上午\/下午/gi, "")) || !/[hs]/i.test(code) ? "date" : "time";
  if (own.trim() === "@") return "text";
  if (!/[0#]/.test(own) || own.includes("/")) return null;
  if (own.includes("%")) return "percent";
  if (first.some(([words]) => /[¥￥$€£]|^\[\$[^-\]]/.test(words))) return "money";
  return own.includes(",") ? "thousands" : "number";
}

/** The colour of the words of a cell format (a catalog's), "auto" for black. */
export const inkOf = (own) => (own?.ink && own.ink !== "000000" ? own.ink : "auto");

/** Format `xf` of a workbook (`styles` its catalog's, `display` ./display.mjs's) in the menu's terms. */
export function lookOfFormat(styles, display, xf) {
  const own = styles?.xfs?.[xf];
  const align = own?.align ?? "auto";
  return { bold: own?.bold === true, italic: own?.italic === true, align: ALIGNS.includes(align) ? align : null, number: kindOf(display.codeOf(xf)), ink: inkOf(own), ground: own?.ground ?? (own?.patterned ? null : "none") };
}

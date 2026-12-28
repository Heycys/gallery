import { PatchError } from "./tags.mjs";

// What a cell is written as (docs/folders.md "Editing a workbook"), the way Excel writes it:
//  - a number in the shortest writing that reads back as the same number;
//  - a text in the cell itself (t="inlineStr"; the shared strings are not touched), xml:space="preserve" where it begins or ends
//    with white space;
//  - true and false as t="b", an error as t="e"; a formula's text as its result as t="str";
//  - the characters XML has no writing for (the control characters, U+FFFE, U+FFFF, half of a pair) and a carriage return as Excel's
//    _xHHHH_, and an underscore that would start such an escape as _x005F_: in a text, a formula and a formula's result alike.
// A date is a number (its look is the cell's format): never the ISO text t="d". Pure.

/** A cell's text at most, in UTF-16 units, and a formula's (Excel's own limits: a longer one it does not open). */
export const TEXT_MOST = 32_767;
export const FORMULA_MOST = 8_192;

// eslint-disable-next-line no-control-regex
const UNWRITABLE = /[\u0000-\u0008\u000b\u000c\u000d\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]|_(?=x[0-9A-Fa-f]{4}_)/g;
const MARKUP = /[&<>]/g;
const ENTITY = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };

/** `text` as it is written between two tags. */
export const escapeText = (text) =>
  text.replace(UNWRITABLE, (char) => `_x${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`).replace(MARKUP, (char) => ENTITY[char]);

/** `text` as it is written in an attribute's quotes. */
export const escapeAttribute = (text) => text.replace(/[&<>"\t\n\r]/g, (char) => ENTITY[char] ?? (char === '"' ? "&quot;" : `&#${char.charCodeAt(0)};`));

const spaced = (text) => (/^[\t\n\r ]|[\t\n\r ]$/.test(text) ? ' xml:space="preserve"' : "");

const LEAST = 2 ** -1022; // a smaller number Excel reads as 0

/** A number as a cell holds one. */
export function numberText(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || (value !== 0 && Math.abs(value) < LEAST)) throw new PatchError("value", { what: "number" });
  return String(value === 0 ? 0 : value).replace("e", "E");
}

/** The errors a cell may hold, as the file writes them (the newer ones, #CALC! and #SPILL!, only with parts of their own behind them). */
export const ERRORS = new Set(["#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#GETTING_DATA"]);

const checkText = (text, most, what) => {
  if (typeof text !== "string") throw new PatchError("value", { what });
  if (text.length > most) throw new PatchError("long", { what, length: text.length, most });
  return text;
};

/**
 * What the value `{ kind, value }` ("number", "text", "bool", "error") is in a cell: { type (the t attribute, null for none), xml }
 * with the elements' `prefix`; as a formula's result when `result` (a text is then a <v> of t="str").
 */
export function valueXml({ kind, value }, prefix, result = false) {
  switch (kind) {
    case "number":
      return { type: null, xml: `<${prefix}v>${numberText(value)}</${prefix}v>` };
    case "bool":
      if (typeof value !== "boolean") throw new PatchError("value", { what: kind });
      return { type: "b", xml: `<${prefix}v>${value ? 1 : 0}</${prefix}v>` };
    case "error":
      if (!ERRORS.has(value)) throw new PatchError("value", { what: kind });
      return { type: "e", xml: `<${prefix}v>${escapeText(value)}</${prefix}v>` };
    case "text": {
      const text = checkText(value, TEXT_MOST, kind);
      if (result) return { type: "str", xml: `<${prefix}v${spaced(text)}>${escapeText(text)}</${prefix}v>` };
      return { type: "inlineStr", xml: `<${prefix}is><${prefix}t${spaced(text)}>${escapeText(text)}</${prefix}t></${prefix}is>` };
    }
    default:
      throw new PatchError("value", { what: String(kind) });
  }
}

/** Formula `text` (without its "=") as a cell's <f>. */
export function formulaXml(text, prefix) {
  checkText(text, FORMULA_MOST, "formula");
  if (text.trim() === "" || text.startsWith("=")) throw new PatchError("value", { what: "formula" });
  return `<${prefix}f>${escapeText(text.replace(/\r\n?/g, "\n"))}</${prefix}f>`;
}

/**
 * Start tag `tag` (its text, "<c r="A1" s="3">" or self-closed) with attributes changed: `changes` [[name, value, after]], a value
 * null takes the attribute away, one the tag has is written over where it is, a new one goes behind the first of `after` there is
 * (else right behind the tag's name). Every other attribute stays as it is written.
 */
export function withAttributes(tag, changes) {
  let out = tag;
  const placeOf = (name) => {
    const found = new RegExp(`(\\s+)${name.replace(/[.:]/g, "\\$&")}\\s*=\\s*("[^"]*"|'[^']*')`).exec(maskValues(out));
    return found ? { from: found.index, to: found.index + found[0].length } : null;
  };
  for (const [name, value, after = []] of changes) {
    const at = placeOf(name);
    if (value === null) {
      if (at) out = out.slice(0, at.from) + out.slice(at.to);
      continue;
    }
    const written = ` ${name}="${escapeAttribute(String(value))}"`;
    if (at) {
      out = out.slice(0, at.from) + written + out.slice(at.to);
      continue;
    }
    const behind = after.map(placeOf).find(Boolean);
    const place = behind ? behind.to : /^<[^\s/>]+/.exec(out)[0].length;
    out = out.slice(0, place) + written + out.slice(place);
  }
  return out;
}

// The tag with what is inside each value's quotes blanked: a name looked for in it is never one a value holds.
const maskValues = (tag) => tag.replace(/"[^"]*"|'[^']*'/g, (value) => value[0] + "_".repeat(value.length - 2) + value[0]);

/** Start tag `tag` as an open one (`<c …/>` made `<c …>`), and as one closed in itself. */
export const opened = (tag) => tag.replace(/\s*\/>$/, ">");
export const closedInItself = (tag) => (tag.endsWith("/>") ? tag : tag.replace(/\s*>$/, "/>"));

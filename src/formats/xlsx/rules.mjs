import { areaNode, fixedOf, FIXED } from "./formula/context.mjs";
import { parseFormula } from "./formula/parse.mjs";
import { FormulaError } from "./formula/tokens.mjs";
import { at15, compare, isError, toText } from "./formula/values.mjs";
import { areaAt, createNumbers, createPlaces, placesInOrder } from "./patch/places.mjs";
import { COL_LAST, ROW_LAST, rangeOf } from "./sheet.mjs";
import { unescapeText } from "./strings.mjs";
import { createXmlReader } from "./xml.mjs";

// The rules a workbook sets for what its cells take (data validation; docs/folders.md "Editing a workbook", "The rules of cells"): read
// out of a sheet's part, found for a cell, and a value held to one. As Excel judges them: every point here was asked of a copy of Excel
// (tests/fixtures/xlsx/edit/rules.mjs, answers/rules.json; tests/unit/xlsx-rules.mjs). Pure: what stands in the cells a rule points at
// is the caller's to bring (src/server/sheet-rules.mjs).
//   readRules(pkg, part)            a sheet's rules, the older ones (dataValidations) and those of its extLst (x14: a rule that points at
//                                   another sheet) together
//   ruleAt(rules, row, col)         the rule of a cell, or null; rulesOf(rules, cells) the same of many (a generator)
//   sourceOf(rule, which, context)  what a list or a limit is made of: a constant, an area of cells, or nothing that can be told
//   createChoices(…)                a list's entries, to be asked whether a value is one of them
//   judge(rule, value, given)       true (it stands), false, or null: Gallery cannot tell
//
// What Excel does, and is done here:
//   - A list written into the rule goes by letters and case, the value's outer spaces left out; a number is its text (1 is "1"), and TRUE
//     is "TRUE". A list of cells goes by the value whatever its case: the number 1 is not the text "1", and spaces count.
//   - A list that is a name for cells with an empty one among them, where the rule ignores blanks, lets everything stand. So does a limit
//     that is an empty cell. Where the rule does not ignore blanks, an empty limit is 0.
//   - TRUE and FALSE are above every number, a text limit above every number and below them. A text is no number, also "5".
//   - Two numbers are the same at 15 digits; a whole number is one to the last digit. A date is any number, and so is a time.
//   - The first limit above the second leaves nothing between them.
//   - Two rules on one cell: the first of the file. A rule on several areas is written as the top left cell of all of them has it.
// Otherwise than Excel's own check (Validation.Value), on purpose:
//   - an entry of a written list is taken without its outer spaces ("a, b": b is one of them);
//   - a value of a written list also stands when it shows as an entry does (10% is the number 0.1, shown 10%);
//   - a * or ? typed is that character, never any text (Excel looks it up as a pattern: * would be on every list).
// What is not judged (null): a formula of one's own, a list or a limit that is worked out (INDIRECT, OFFSET, a sum), points at another
// workbook, has several columns, is an error or a name that is not there, or reads a cell whose result is not known.

/** The rules and the areas kept of a sheet: past either, none is known ("over"). */
export const RULES_MOST = 65_534;
const AREAS_MOST = 500_000;
/** The characters of a rule's formula, and of its words (Excel's own: 255 of the words). */
const FORMULA_MOST = 8_192;
const WORDS_MOST = 1_000;

const yes = (value) => value === "1" || value === "true" || value === "on";
const TYPES = new Set(["whole", "decimal", "list", "date", "time", "textLength", "custom"]);
const STYLES = new Set(["stop", "warning", "information"]);
const OPERATORS = new Set(["between", "notBetween", "equal", "notEqual", "greaterThan", "lessThan", "greaterThanOrEqual", "lessThanOrEqual"]);

/**
 * The rules of sheet part `part`: { list: [rule], areas (runs of five numbers: top, left, bottom, right, the rule's place in the list),
 * over (more of them than are kept: none is known) }. A rule: { type (as the file has it; "none": any value), op, f1, f2 (its formulas'
 * texts, or null), checks (whether a mistake is said at all), style ("stop", "warning", "information"), blank (blanks are ignored),
 * drops (a list is offered beside the cell), hint and alert ({ title, text }, or null: the workbook's own words as the cell is chosen, and
 * for a mistake), at ([row, col]: the cell its formulas are written for) }.
 */
export async function readRules(pkg, part) {
  const list = [];
  const areas = createNumbers();
  let over = false;
  let quiet = false; // <dataValidations disablePrompts="1">: no hint of the sheet is shown
  let own = null; // the rule being read
  let into = null; // "f1", "f2" or "sqref": where the text goes
  let tokens = null;
  const words = (tag, title, text) => {
    const [head, body] = [tag.get(title), tag.get(text)].map((each) => (each ? unescapeText(each).slice(0, WORDS_MOST) : ""));
    return head || body ? { title: head, text: body } : null;
  };
  const finish = () => {
    const rule = own;
    own = null;
    into = null;
    const its = [];
    for (const each of rule.sqref.split(/\s+/)) {
      const area = each ? rangeOf(each) : null;
      if (area) its.push(area);
    }
    if (!its.length || (rule.type === "none" && !rule.hint)) return;
    if (list.length >= RULES_MOST || areas.length / 5 + its.length > AREAS_MOST) {
      over = true;
      return;
    }
    const at = [ROW_LAST, COL_LAST];
    for (const [top, left, bottom, right] of its) {
      areas.add(top, left, bottom, right, list.length);
      if (top < at[0]) at[0] = top;
      if (left < at[1]) at[1] = left;
    }
    const { sqref, f1, f2, ...kept } = rule;
    list.push({ ...kept, f1: f1 === null ? null : unescapeText(f1), f2: f2 === null ? null : unescapeText(f2), at });
  };
  const handler = {
    set tokens(value) {
      tokens = value;
    },
    get tokens() {
      return tokens;
    },
    open(tag) {
      if (tag.name === "dataValidations") quiet = yes(tag.get("disablePrompts"));
      else if (tag.name === "dataValidation") {
        const [type, style, op] = [tag.get("type"), tag.get("errorStyle"), tag.get("operator")];
        own = {
          type: TYPES.has(type) ? type : "none", op: OPERATORS.has(op) ? op : "between", f1: null, f2: null, sqref: tag.get("sqref") ?? "",
          checks: yes(tag.get("showErrorMessage")), style: STYLES.has(style) ? style : "stop", blank: yes(tag.get("allowBlank")), drops: !yes(tag.get("showDropDown")),
          hint: !quiet && yes(tag.get("showInputMessage")) ? words(tag, "promptTitle", "prompt") : null, alert: words(tag, "errorTitle", "error"),
        };
      } else if (own && (tag.name === "formula1" || tag.name === "formula2" || tag.name === "sqref") && !tag.self) {
        into = tag.name === "sqref" ? "sqref" : tag.name === "formula1" ? "f1" : "f2";
        own[into] = "";
        tokens.keepText = true;
      }
    },
    text(text) {
      if (own && into && own[into].length < (into === "sqref" ? Infinity : FORMULA_MOST + 1)) own[into] += text;
    },
    close(name) {
      if (name === "dataValidation" && own) finish();
      else if (into && (name === "formula1" || name === "formula2" || name === "sqref")) {
        tokens.keepText = false;
        into = null;
      }
    },
  };
  await readTail(pkg, part, handler);
  return over ? { list: [], areas: new Uint32Array(0), over } : { list, areas: areas.done(), over };
}

// What comes after a sheet's cells, read through `handler`: the cells themselves (a hundred megabytes of them) are only looked through for
// the tag they end with, none of them read. A part where that is not found as expected is read whole.
const SEAM = 64; // (longer than the tag: one that lies across two blocks is found in the end of the one and the beginning of the other)
async function readTail(pkg, part, handler) {
  let reader = null;
  let last = new Uint8Array(0);
  const begin = (bytes) => {
    reader = createXmlReader(handler);
    reader.write(new TextEncoder().encode("<sheet>"));
    reader.write(bytes);
  };
  try {
    for await (const block of pkg.blocks(part)) {
      if (reader) {
        reader.write(block);
        continue;
      }
      const seam = joined(last, block.subarray(0, SEAM));
      const across = last.length ? endOfCells(seam) - last.length : -1;
      const end = across > 0 ? across : endOfCells(block);
      if (end >= 0) begin(block.subarray(end));
      else last = block.length >= SEAM ? block.slice(-SEAM) : seam.slice(-SEAM);
    }
    if (reader) return void reader.end();
  } catch (error) {
    if (error?.code !== "xml") throw error;
  }
  await pkg.parse(part, handler);
}
const joined = (a, b) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};
// The place just past </sheetData> (or <sheetData/>) in `bytes`, or -1. Looked for by its D, which is rare among cells.
const WORD = [..."sheetData"].map((letter) => letter.charCodeAt(0));
const D = 5;
function endOfCells(bytes) {
  for (let found = bytes.indexOf(WORD[D]); found >= 0; found = bytes.indexOf(WORD[D], found + 1)) {
    const at = found - D;
    if (at < 1 || bytes[at] !== WORD[0] || WORD.some((code, i) => bytes[at + i] !== code)) continue;
    let from = at - 1;
    while (from > 0 && at - from < SEAM / 2 && bytes[from] !== 60) from -= 1; // <
    const to = bytes.indexOf(62, at); // >
    if (bytes[from] !== 60 || to < 0) continue;
    if (bytes[from + 1] === 47 || bytes[to - 1] === 47) return to + 1; // /
  }
  return -1;
}

/** The buffers of a sheet's rules, to hand them over. */
export const rulesBuffers = (rules) => (rules ? [rules.areas.buffer] : []);

/** The rule of the cell at (row, col), or null. */
export function ruleAt({ list, areas }, row, col) {
  for (let at = 0; at < areas.length; at += 5) if (row >= areas[at] && row <= areas[at + 2] && col >= areas[at + 1] && col <= areas[at + 3]) return list[areas[at + 4]];
  return null;
}
/** The rules of many cells ([{ row, col }], each place once), as ruleAt says of each: a generator, as patch/facts.mjs reasonsOf is. */
export function* rulesOf({ list, areas }, cells) {
  const out = new Array(cells.length).fill(null);
  if (!cells.length || !list.length) return out;
  const { order, rows, cols } = placesInOrder(cells);
  const places = createPlaces(rows, cols);
  for (let at = 0; at * 5 < areas.length && places.left; at += 1) {
    const rule = list[areas[at * 5 + 4]];
    places.meet(areaAt(areas, at, 5), (cell) => {
      out[order[cell]] = rule;
      return true;
    });
    if (at % 64 === 63) yield;
  }
  return out;
}

// ---------- what a rule points at ----------

const UNCLEAR = (why) => ({ kind: "unclear", why });
/**
 * What formula `which` ("f1", "f2") of `rule`, of sheet `sheet` (its place in the workbook), is made of: { kind: "value", value } (a
 * constant; of a list written out its words), { kind: "area", s, r1, c1, r2, c2, moves (the corners that go with the cell), named } or
 * { kind: "unclear", why }. `context`: ./formula/context.mjs createContext, the workbook's names.
 */
export function sourceOf(rule, which, sheet, context) {
  const text = rule[which];
  if (text === null || text.trim() === "") return UNCLEAR("none");
  if (text.length > FORMULA_MOST) return UNCLEAR("long");
  let parsed;
  try {
    parsed = parseFormula(text);
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    return UNCLEAR("text");
  }
  const bound = context.bind(parsed, { sheet, row: rule.at[0], col: rule.at[1] });
  let node = parsed.tree;
  while (node.k === "par") node = node.a;
  const constant = constantOf(node);
  if (constant !== undefined) return { kind: "value", value: constant };
  if (bound.external) return UNCLEAR("workbook");
  const area = bound.unclear ? null : areaNode(node);
  if (area) return areaSource(area, node.k !== "ref" && node.k !== "range");
  if (node.k === "name" && node.is) return { kind: "value", value: node.is.v };
  return UNCLEAR(node.k === "err" ? "error" : bound.unclear ?? "worked-out");
}
const areaSource = (ref, named) => ({
  kind: "area", named, s: ref.s, r1: ref.r1, c1: ref.c1, r2: ref.r2, c2: ref.c2, moves: fixedOf(ref) === FIXED ? null : [!ref.ar1, !ref.ac1, !ref.ar2, !ref.ac2],
});
// A constant as a rule writes one: a number (with a sign, a percent), a text, TRUE; undefined for anything else.
function constantOf(node) {
  if (node.k === "num" || node.k === "str" || node.k === "bool") return node.v;
  if (node.k === "un" || node.k === "pct") {
    const inner = constantOf(node.a);
    if (typeof inner !== "number") return undefined;
    return node.k === "pct" ? inner / 100 : node.op === "-" ? 0 - inner : inner;
  }
  return undefined;
}

/** The cells an area source is for the cell at (row, col): { s, r1, c1, r2, c2 } in order; round the sheet's edge, as Excel goes. */
export function areaFor(source, rule, row, col) {
  let { r1, c1, r2, c2 } = source;
  if (source.moves) {
    const [down, over] = [row - rule.at[0], col - rule.at[1]];
    const round = (from, by, last) => (((from + by) % (last + 1)) + last + 1) % (last + 1);
    if (source.moves[0]) r1 = round(r1, down, ROW_LAST);
    if (source.moves[1]) c1 = round(c1, over, COL_LAST);
    if (source.moves[2]) r2 = round(r2, down, ROW_LAST);
    if (source.moves[3]) c2 = round(c2, over, COL_LAST);
  }
  return { s: source.s, r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}

// ---------- a list ----------

/** The entries of a list written into its rule: each without its outer spaces, the empty ones left out. */
export const writtenEntries = (text) => String(text).split(",").map((each) => each.trim()).filter((each) => each !== "");
const folded = (text) => text.toLowerCase();

/**
 * A list to ask: { add(value) (what a cell of it holds: a number, a text, a boolean, null for an empty one, { error }, or undefined for
 * one whose value is not known), has(value, shown) }. `written`: its entries are words. `open`: an empty cell among them lets everything
 * stand (a name's list that ignores blanks). has: true, false, or null where a cell that is not known may be it; `shown` what the value
 * shows as.
 */
export function createChoices({ written = false, open = false } = {}) {
  const [texts, numbers] = [new Set(), new Set()];
  const found = { blank: false, unknown: false, yes: false, no: false };
  return {
    add(value) {
      if (value === undefined) found.unknown = true;
      else if (value === null) found.blank = true;
      else if (typeof value === "string") texts.add(written ? value : folded(value));
      else if (typeof value === "number") numbers.add(at15(value));
      else if (typeof value === "boolean") found[value ? "yes" : "no"] = true;
    },
    has(value, shown = null) {
      if (open && found.blank) return true;
      if (written) {
        const said = isError(value) ? value.error : textIn(value);
        if ((said !== null && texts.has(said.trim())) || (shown !== null && texts.has(shown.trim()))) return true;
        return said === null ? null : false;
      }
      const there = typeof value === "string" ? texts.has(folded(value)) : typeof value === "number" ? numbers.has(at15(value)) : typeof value === "boolean" ? found[value ? "yes" : "no"] : false;
      return there ? true : found.unknown ? null : false;
    },
  };
}
// A value as the text General makes of it, or null where that is not known.
function textIn(value) {
  try {
    return toText(value);
  } catch (error) {
    if (error?.unknown === undefined) throw error;
    return null;
  }
}

// ---------- a value held to a rule ----------

/**
 * Whether `rule` lets `value` (a number, a text, a boolean, { error }) stand: true, false, or null where that cannot be told. `list` the
 * rule's (createChoices; null: not known), `limits` its one or two, each { value } (null: an empty cell) or null (not known), `shown`
 * what the value shows as.
 */
export function judge(rule, value, { list = null, limits = [], shown = null } = {}) {
  if (rule.type === "none") return true;
  if (rule.type === "custom") return null;
  if (rule.type === "list") return list ? list.has(value, shown) : null;
  if (isError(value)) return false;
  let asked = value;
  if (rule.type === "textLength") {
    const text = textIn(value);
    if (text === null) return null;
    asked = text.length;
  } else if (typeof value === "string" || (rule.type === "whole" && typeof value === "number" && !Number.isInteger(value))) return false;
  const [first, second] = limits;
  const two = rule.op === "between" || rule.op === "notBetween";
  const own = two ? [first, second] : [first];
  if (own.some((limit) => !limit || isError(limit.value))) return null;
  if (rule.blank && own.some((limit) => limit.value === null)) return true;
  const side = (limit) => compare(asked, limit.value ?? 0);
  switch (rule.op) {
    case "equal": return side(first) === 0;
    case "notEqual": return side(first) !== 0;
    case "greaterThan": return side(first) > 0;
    case "lessThan": return side(first) < 0;
    case "greaterThanOrEqual": return side(first) >= 0;
    case "lessThanOrEqual": return side(first) <= 0;
    default: return (side(first) >= 0 && side(second) <= 0) === (rule.op === "between");
  }
}

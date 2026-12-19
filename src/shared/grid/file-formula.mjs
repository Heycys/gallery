// A data file's formula columns worked out (a CSV's, a JSONL's: docs/folders.md "A formula column"; ./own-columns.mjs says
// what they are): a row's result of each, its formula naming the row's other columns by id ({c3}), each column read as its
// kind reads the file's words (./types.mjs valueOf: a number's value, a status's option, a date's day; a JSONL's object or
// array its JSON), a formula column by its own result, eight deep at most (getValue: the core's formula language,
// ./formula.mjs, its parse made once for each formula). A column a formula names that is not there (another program took it
// out of the file) is its error: the cell says #错误. Where a row is drawn the page works it out
// (src/editor/page/data-view/formula-column.mjs); a sort, a filter and the calculation row are the server's, by the same
// reading of the row's words (src/server/folder-data.mjs, folder-calc.mjs), read as `formulaWords` says: a number's
// digits, words, nothing for none or an error.
import { compile } from "./formula.mjs";
import { displayText, getValue, isEmpty, isError, valueOf } from "./types.mjs";
import { isOwn, ownSig, refsOf } from "./own-columns.mjs";

/**
 * The formula columns of `columns` (table.json's as shown: a file's column { id, type, at | key, options, dateForm, … }, one of
 * Gallery's own { id, virtual, formula, numberFormat, … }), ready to be worked out row after row; `placeOf(column)` a file
 * column's place in a row (a CSV's at, a JSONL's key). Returns { has(id), prop(id) (the column as the core reads it: type
 * "formula"), byId, sig(id) (./own-columns.mjs ownSig), value(id, wordsAt) (its result in a row whose words at a place
 * `wordsAt(place)` gives: a number, words, true or false, null, or { error }), parsed (each formula's parse, made once as the
 * plan is: Map(id -> node or FormulaError); every row's reads that one, ./formula.mjs compile's) }.
 */
export function formulaPlan(columns, placeOf) {
  const props = (columns ?? []).filter((column) => !column.gone).map((column) => (isOwn(column) ? { ...column, type: "formula" } : column));
  const byId = Object.fromEntries(props.map((prop) => [prop.id, prop]));
  const parsed = new Map(props.filter((prop) => prop.type === "formula" && String(prop.formula ?? "").trim()).map((prop) => [prop.id, compile(prop.formula)]));
  const reads = new Map(); // a formula's id -> the file's columns it reads (through the formulas it names too)
  const sigs = new Map();
  function readsOf(id) {
    let found = reads.get(id);
    if (found) return found;
    found = [];
    const seen = new Set();
    const visit = (at) => {
      if (seen.has(at)) return;
      seen.add(at);
      const prop = byId[at];
      if (!prop) return;
      if (prop.type === "formula") for (const ref of refsOf(prop.formula)) visit(ref);
      else found.push(prop);
    };
    visit(id);
    reads.set(id, found);
    return found;
  }
  return {
    byId,
    parsed,
    has: (id) => Boolean(byId[id]?.virtual),
    prop: (id) => byId[id] ?? null,
    sig(id) {
      if (!sigs.has(id)) sigs.set(id, ownSig(columns, id, placeOf));
      return sigs.get(id);
    },
    value(id, wordsAt) {
      const prop = byId[id];
      if (!prop?.virtual) return null;
      const values = {};
      for (const each of readsOf(id)) values[each.id] = valueOf(wordsAt(placeOf(each)), each);
      return getValue({ id: "", values }, prop, byId);
    },
  };
}

// A number's digits, never an exponent's (1e-7 is 0.0000001): what a formula's number reads back as. What binary fractions
// leave over (3 * 19.9 - 59.7 is -7.1e-15) taken off first: 15 significant digits, and within 1e-9 of 0 is 0 (the cell shows
// 0 too: two decimals unless its format says).
function digitsOf(value) {
  const number = Math.abs(value) < 1e-9 ? 0 : Number(value.toPrecision(15));
  const words = String(number);
  if (!/e/i.test(words)) return words;
  return number.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 });
}

/**
 * A formula's result as the server reads a cell's words (shared/grid/query.mjs fileValue of a formula's column: a number by
 * its digits, any other words as they are): a number's digits, a BigInt's, true and false as they show (是, 否), words; ""
 * for none, a number that is none (Infinity) and an error (a sort puts it last, a filter and the calculation row count it
 * empty, as a database's do).
 */
export function formulaWords(value, prop = { type: "formula" }) {
  if (isError(value) || isEmpty(value)) return "";
  if (typeof value === "number") return Number.isFinite(value) ? digitsOf(value) : "";
  if (typeof value === "bigint") return String(value);
  return displayText(value, prop);
}

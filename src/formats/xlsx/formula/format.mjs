// The number format a formula gives a cell that has none (docs/folders.md "Excel workbooks", "Its formulas"), as Excel does when one is
// typed: =A1+30 beside a date is a date, =TODAY() too, a sum of money is money. What Excel said of 260 formulas (tests/fixtures/xlsx/edit/formats.mjs,
// answers/formats.json):
//   - an address gives its cell's format, an area its first cell's; + and - and the functions of KEEP take the first there is among
//     what they add up; two dates taken from one another (or added) are none, nor is anything times, divided by, or joined to another
//   - a few functions have their own (OWN), every other one none
//   - only of cells on the formula's own sheet; a text's format (@) is not passed on: Excel does, and a formula there is a text the next
//     time somebody edits it

/** A format's id of Excel's own: a date as the reader's system writes it, a date and time, a time, money, whole percents. */
const OWN = new Map([["TODAY", 14], ["DATE", 14], ["NOW", 22], ["TIME", 18], ["IRR", 9], ["MIRR", 9], ["RATE", 9], ...["PMT", "PPMT", "IPMT", "PV", "FV", "NPV", "SLN", "SYD", "DB", "DDB", "VDB"].map((name) => [name, 8])]);
const KEEP = new Set(["SUM", "AVERAGE", "MAX", "MIN", "MEDIAN", "ROUND", "ROUNDUP", "ROUNDDOWN", "INT", "TRUNC", "MOD"]);
const NONE = { none: true }; // no format, whatever it is added to
/** Whether format `id` or its `code` says a day (not a time of the day alone). */
const isDay = ({ id, code }) => (id !== undefined && id >= 14 && id <= 17) || id === 22 || /[yd]/i.test((code ?? "").replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, ""));

const added = (a, b) => (a === NONE || b === NONE ? NONE : a && b ? (isDay(a) && isDay(b) ? NONE : a) : a ?? b);
function of(node, formatAt) {
  switch (node.k) {
    case "par":
      return of(node.a, formatAt);
    case "un":
      return of(node.a, formatAt);
    case "ref":
      return node.sheet === null ? formatAt(Math.min(node.r1, node.r2), Math.min(node.c1, node.c2)) : null;
    case "bin":
      return node.op === "+" || node.op === "-" ? added(of(node.a, formatAt), of(node.b, formatAt)) : NONE;
    case "pct":
      return NONE;
    case "fn":
      if (OWN.has(node.name)) return { id: OWN.get(node.name) };
      return KEEP.has(node.name) ? node.args.reduce((sum, each) => added(sum, of(each, formatAt)), null) : null;
    default:
      return null;
  }
}

/** The format of formula `tree` (parseFormula's), `formatAt(row, col)` a cell's of its sheet ({ id, code }; null: General): { id, code? } or null. */
export function formatOfFormula(tree, formatAt) {
  const found = of(tree, (row, col) => {
    const its = formatAt(row, col);
    return !its || its.code === "General" || its.code === "@" ? null : its;
  });
  return found === NONE ? null : found;
}

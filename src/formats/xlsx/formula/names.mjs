import data from "./names.json" with { type: "json" };

// Excel's own functions, as Excel itself said them (names.json: tests/fixtures/xlsx/edit/names.mjs has it asked).

/** What Excel says of function `name` (in capitals, without the prefix a file writes): { min, max (its arguments), step (only every
 * so many of them), prefix ("_xlfn." of the newer ones, as a file writes it), volatile }, or null: none of Excel's. */
export const excelFunction = (name) => (Object.hasOwn(data.functions, name) ? data.functions[name] : null);

/** All of them. */
export const excelFunctions = () => Object.keys(data.functions);

// What a file writes as a function and Excel's list does not have: `@` and `#` (one cell of an area; a spilled area, by its first
// cell, which is touched whenever the area is), and what Google Sheets leaves of a function Excel has not (#NAME? wherever it is
// opened: IFERROR beside it says the value).
const WRITTEN = new Set(["SINGLE", "ANCHORARRAY", "__XLUDF.DUMMYFUNCTION"]);
/** Whether function `name` reads only what it is given: Excel's own. Any other may be a macro's, which may read any cell. */
export const isExcels = (name) => excelFunction(name) !== null || WRITTEN.has(name);

/**
 * What argument `at` (from 0) of function `name` takes (tests/fixtures/xlsx/edit/args.mjs has Excel asked): "N" cells and nothing
 * else, "A" a whole area, one worked out too, "R" a whole area as it stands (of one worked out, the one cell), "E" the same, and an
 * array value by value, "V" one value; a small letter: so too inside a function that goes over an area. "R" of a function that is none of Excel's: what it takes is not known.
 */
export function takes(name, at) {
  const known = excelFunction(name);
  if (!known?.args) return "R";
  const { args, step = 1 } = known;
  return at < args.length ? args[at] : args[args.length - step + ((at - args.length) % step)];
}

/** The functions that may stand where cells are needed, whatever they come to (asked of Excel: COUNTIF(IF(1,5),1) it takes, COUNTIF(SUM(A1),1) not). */
export const GIVES_CELLS = new Set(["CHOOSE", "DROP", "IF", "IFS", "INDEX", "INDIRECT", "LET", "OFFSET", "REDUCE", "SINGLE", "ANCHORARRAY", "SWITCH", "TAKE", "XLOOKUP", "TRIMRANGE", "GROUPBY", "PIVOTBY"]);
/** The functions that came with formulas whose answer takes as many cells as it has values, and those that go with LAMBDA. */
export const SPILLING = new Set(["BYCOL", "BYROW", "CHOOSECOLS", "CHOOSEROWS", "DROP", "EXPAND", "FILTER", "GROUPBY", "HSTACK", "MAKEARRAY", "MAP", "PIVOTBY", "RANDARRAY", "SCAN", "SEQUENCE", "SORT", "SORTBY", "TAKE", "TEXTSPLIT", "TOCOL", "TOROW", "TRIMRANGE", "UNIQUE", "VSTACK", "WRAPCOLS", "WRAPROWS", "ANCHORARRAY"]);
/** The older functions whose answer is a whole area. */
export const AREAS = new Set(["FREQUENCY", "GROWTH", "LINEST", "LOGEST", "MINVERSE", "MMULT", "MODE.MULT", "MUNIT", "TRANSPOSE", "TREND"]);
/** The functions that go to something outside the workbook: a web page, a program, a data source. */
export const OUTSIDE = new Set(["CALL", "COPILOT", "CUBEKPIMEMBER", "CUBEMEMBER", "CUBEMEMBERPROPERTY", "CUBERANKEDMEMBER", "CUBESET", "CUBESETCOUNT", "CUBEVALUE", "DETECTLANGUAGE", "IMAGE", "IMPORTCSV", "IMPORTTEXT", "PY", "REGISTER.ID", "RTD", "STOCKHISTORY", "TRANSLATE", "WEBSERVICE"]);
/** Excel's own that the copy asked (names.json) does not have, or that need a LAMBDA. */
export const ONLY_EXCEL = new Set(["EUROCONVERT", "FILTERXML", "ISOMITTED", "LAMBDA", "PERCENTOF", "REDUCE", "REGEXEXTRACT", "REGEXREPLACE", "REGEXTEST"]);

// Usage: node tests/probes/xlsx-answers.mjs --dir <folder> [--show <n>] [--json <file>] [--src <folder>]
//
// Workbooks from elsewhere held against Excel's answers: the result a file keeps for a formula is taken for Excel's, and every plain and
// shared formula is given to Gallery's calculator again, as if it had just been typed (docs/folders.md "Excel workbooks", "Its
// formulas"). Counted per workbook and in all: the same result, another result (the first --show of each file are printed), no result of
// Gallery's (by its reason), and no result in the file to hold it to. The workbooks are read as data by Gallery's own reader; nothing
// in them is run or followed. Not part of the automated tests: it needs a folder of workbooks, and what it says is where to look, not
// that anything is wrong (a file may keep a wrong result on purpose, or be written by a program that is not Excel).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const dir = option("--dir");
if (!dir) throw new Error("--dir <folder of workbooks>");
const show = Number(option("--show", 5));
const json = option("--json");
const src = path.resolve(option("--src", path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src")));
const load = (relative) => import(pathToFileURL(path.join(src, relative)).href);

const { KIND, LIMITS, createSheetStore, formulaOf, lettersOf, openPackage, readBook, readSheet, textOf } = await load("formats/xlsx/index.mjs");
const { openZip } = await load("transfer/zip.mjs");
let formula = null;
try {
  formula = { ...(await load("formats/xlsx/formula/index.mjs")), ...(await load("formats/xlsx/formula/values.mjs")) };
} catch (error) {
  if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
  console.log("No calculator here yet: only the formulas are counted.");
}
const known = new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(src, "formats/xlsx/formula/names.json"), "utf8")).functions));

function* workbooks(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* workbooks(full);
    else if (/\.xls[xm]$/i.test(entry.name) && !entry.name.startsWith("~$")) yield full;
  }
}

const functionsOf = (text) => [...text.replace(/"(?:[^"]|"")*"/g, '""').matchAll(/(?:_xlfn\.|_xlws\.)*([A-Z][A-Z0-9.]*)\(/gi)].map((match) => match[1].toUpperCase());
const said = (value) => (value === undefined ? "(nothing)" : value === null ? "(blank)" : typeof value === "object" ? value.error : typeof value === "string" ? JSON.stringify(value) : String(value));
const bump = (tally, key, by = 1) => tally.set(key, (tally.get(key) ?? 0) + by);
const top = (tally, most = 15) => [...tally].sort((a, b) => b[1] - a[1]).slice(0, most).map(([key, count]) => `${key} ${count}`).join(", ");

const totals = { files: 0, unread: 0, formulas: 0, same: 0, differ: 0, unknown: 0, noAnswer: 0 };
const reasons = new Map();
const unsupported = new Map();
const report = [];

async function one(file) {
  const zip = openZip(file);
  try {
    const pkg = openPackage(zip, { inflated: 0, most: LIMITS.INFLATE_MOST, check() {} });
    const book = await readBook(pkg);
    const sheets = [];
    for (const sheet of book.sheets) {
      if (sheet.kind !== "worksheet" || !sheet.part) {
        sheets.push({ name: sheet.name, store: null });
        continue;
      }
      const store = createSheetStore();
      let head = null;
      const meta = await readSheet(pkg, sheet.part, { limits: LIMITS, errors: book.errors, onHead: (each) => (head = each), onBatch: (batch) => store.add(batch) });
      store.finish(meta);
      sheets.push({ name: sheet.name, store, fullCalc: meta.fullCalc, transition: head?.transition });
    }
    // every formula cell, with its own text (a shared formula's cell: the first cell's, moved) and the result the file keeps
    const cells = [];
    const result = (cell) => {
      if (cell.kind === KIND.NUMBER) return cell.num;
      if (cell.kind === KIND.SHARED) return textOf(book.strings, cell.num);
      if (cell.kind === KIND.TEXT) return cell.text;
      if (cell.kind === KIND.BOOL) return cell.num === 1;
      return cell.kind === KIND.ERROR ? { error: cell.text } : undefined;
    };
    sheets.forEach(({ name, store }, sheet) => {
      store?.each(0, 1_048_575, (cell) => {
        if (!cell.formula) return;
        const { type, text, anchor } = cell.formula;
        let own = text;
        if (type === "child" && anchor) {
          const first = store.cell(anchor.row, anchor.col)?.formula?.text;
          own = first && formula ? formula.sharedFormula(first, anchor, cell) : (first ?? null);
        } else if (type === "array" || type === "table") own = null;
        cells.push({ sheet, row: cell.row, col: cell.col, at: `${name}!${lettersOf(cell.col)}${cell.row + 1}`, formula: own, answer: result(cell), type });
      });
    });
    const out = { formulas: cells.length, same: 0, differ: [], unknown: 0, noAnswer: 0, fullCalc: book.fullCalc };
    for (const cell of cells) for (const name of cell.formula ? functionsOf(cell.formula) : []) if (!formula?.calculates(name)) bump(unsupported, known.has(name) ? name : `${name} (not Excel's)`);
    if (!formula) return out;
    const pkgFormulas = await formula.readFormulas(pkg, book, { limits: LIMITS, known });
    if (!pkgFormulas.ok) return { ...out, refused: pkgFormulas.problem };
    const ofBook = { date1904: book.date1904, fullCalc: false, calc: book.calc && { ...book.calc, asShown: false }, strings: book.strings, sheets, depends: formula.formulasOf(book, pkgFormulas, { known }) };
    const changed = cells.filter((cell) => cell.formula !== null).map(({ sheet, row, col, formula: text }) => ({ sheet, row, col, formula: text }));
    const made = await formula.calculate({ book: ofBook, changed, most: 600_000, pause: async () => {} });
    if (made.refused) return { ...out, refused: made.refused };
    const key = ({ sheet, row, col }) => `${sheet}/${row}/${col}`;
    const values = new Map(made.values.map((each) => [key(each), each.value]));
    const unknown = new Map(made.unknown.map((each) => [key(each), each.why]));
    for (const cell of cells) {
      const why = unknown.get(key(cell)) ?? (values.has(key(cell)) ? null : (cell.formula === null ? cell.type : "not asked"));
      if (why) {
        out.unknown += 1;
        bump(reasons, why);
      } else if (cell.answer === undefined) out.noAnswer += 1;
      else if (formula.sameResult(values.get(key(cell)), cell.answer)) out.same += 1;
      else out.differ.push({ at: cell.at, formula: cell.formula, kept: said(cell.answer), gallery: said(values.get(key(cell))) });
    }
    return out;
  } finally {
    zip.close();
  }
}

for (const file of workbooks(path.resolve(dir))) {
  const name = path.relative(path.resolve(dir), file);
  totals.files += 1;
  let out;
  try {
    out = await one(file);
  } catch (error) {
    totals.unread += 1;
    console.log(`${name}: not read: ${String(error?.message ?? error).split("\n")[0]}`);
    continue;
  }
  report.push({ file: name, ...out });
  totals.formulas += out.formulas;
  totals.same += out.same;
  totals.differ += out.differ.length;
  totals.unknown += out.unknown;
  totals.noAnswer += out.noAnswer;
  if (!out.formulas) continue;
  console.log(`${name}: ${out.formulas} formulas, ${out.same} the same, ${out.differ.length} other, ${out.unknown} not known, ${out.noAnswer} with no answer${out.refused ? ` (refused: ${out.refused})` : ""}${out.fullCalc ? " (the file asks for a full calculation: its results may be anything)" : ""}`);
  for (const each of out.differ.slice(0, show)) console.log(`    ${each.at} =${each.formula}  the file ${each.kept}, Gallery ${each.gallery}`);
}

console.log(`\n${totals.files} workbooks (${totals.unread} not read), ${totals.formulas} formulas: ${totals.same} the same, ${totals.differ} another result, ${totals.unknown} not known, ${totals.noAnswer} with no answer in the file.`);
console.log(`Not known, by reason: ${top(reasons) || "none"}`);
console.log(`Functions not calculated, by use: ${top(unsupported, 40) || "none"}`);
if (json) fs.writeFileSync(json, JSON.stringify({ totals, reasons: Object.fromEntries(reasons), unsupported: Object.fromEntries(unsupported), report }, null, 1));

// Usage: node tests/probes/xlsx-edits.mjs --write <folder> [--count 500] [--seed 1] [--books <folder of workbooks>] [--steps 1]
//        powershell -NoProfile -ExecutionPolicy Bypass -File tests\probes\xlsx-edits.ps1 -Folder <folder>
//        node tests/probes/xlsx-edits.mjs --check <folder> [--show 20]
//
// Edits of workbooks made the way the product makes them (tests/fixtures/xlsx/edit/joined.mjs: words taken, formulas worked out, the
// parts patched, the zip spliced), given to a hidden Excel and held to what it says (docs/testing.md): it opens every one without a
// repair, every sheet has the charts, pivot tables, tables, comments, links, shapes and conditional formats the original has, every
// cell reads as Gallery wrote it, and every formula's result the file has is Excel's, or there is none (Gallery shows it as not
// calculated). The workbooks: the edits of tests/fixtures/xlsx/edit/edits.mjs that a person can make, then --count edits at random over
// the samples of tests/fixtures/xlsx (or over the workbooks of --books, read as data), --steps of them one on top of another. A workbook
// from elsewhere that would have Excel run or fetch something is left out (REACHES). Needs Excel on Windows; not part of the automated
// tests.
import fs from "node:fs";
import path from "node:path";
import { KIND } from "../../src/formats/xlsx/index.mjs";
import { sameResult } from "../../src/formats/xlsx/formula/values.mjs";
import { readZip } from "../../src/transfer/zip.mjs";
import { random } from "../fixtures/xlsx/edit/calculations.mjs";
import { openWorkbook } from "../fixtures/xlsx/edit/calculator.mjs";
import { EDITS, EDIT_DIR, applyEdit } from "../fixtures/xlsx/edit/edits.mjs";
import { cellAt, editedWhere, editsOf, randomEdits, refOf, standing } from "../fixtures/xlsx/edit/joined.mjs";
import { EXCEL_DIR, SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";

const option = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const LARGEST = 12e6;
/** The parts, and the functions, that reach out of a workbook. */
const REACHES = [/externalLink|connections|embeddings|activeX|queryTable|vbaProject|customUI|webextension|oleObject|\/model\//i, /\b(?:WEBSERVICE|IMAGE|RTD|CALL|REGISTER(?:\.ID)?|STOCKHISTORY|PY|IMPORT\w+|EXEC|CUBE\w+)\s*\(|\|/i];
const reaches = (bytes, book) => {
  if (readZip(bytes).some(({ name }) => REACHES[0].test(name))) return true;
  let found = book.names.some(({ text }) => REACHES[1].test(text ?? ""));
  for (const { store } of book.sheets) store.each(0, 1 << 20, ({ formula }) => (found ||= REACHES[1].test(formula?.text ?? "")));
  return found;
};
const ERRORS = { 2000: "#NULL!", 2007: "#DIV/0!", 2015: "#VALUE!", 2023: "#REF!", 2029: "#NAME?", 2036: "#NUM!", 2042: "#N/A", 2043: "#GETTING_DATA", 2045: "#SPILL!", 2046: "#CONNECT!", 2047: "#BLOCKED!", 2048: "#UNKNOWN!", 2049: "#FIELD!", 2050: "#CALC!" };

function* workbooks(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* workbooks(full);
    else if (/\.xls[xm]$/i.test(entry.name) && !entry.name.startsWith("~$") && fs.statSync(full).size <= LARGEST) yield full;
  }
}

async function write(folder) {
  const [count, seed, steps, elsewhere] = [Number(option("--count", 500)), Number(option("--seed", 1)), Number(option("--steps", 1)), option("--books")];
  fs.mkdirSync(folder, { recursive: true });
  if (fs.readdirSync(folder).length) throw new Error(`${folder} is not empty`);
  const list = [];
  const originals = new Map(); // the bytes → the name of the copy given to Excel
  const originalOf = (bytes, extension) => {
    const key = bytes.toString("latin1");
    if (!originals.has(key)) {
      originals.set(key, `a${String(originals.size).padStart(4, "0")}${extension}`);
      fs.writeFileSync(path.join(folder, originals.get(key)), bytes);
    }
    return originals.get(key);
  };
  const keep = (about, original, extension, got) => {
    const file = `b${String(list.length).padStart(4, "0")}${extension}`;
    fs.writeFileSync(path.join(folder, file), got.bytes);
    list.push({ file, original: originalOf(original, extension), about, refused: got.refused, edits: got.said });
  };
  const tell = (got) => got.edits.map((edit) => ({ at: refOf(got.book, edit), ...edit, sheet: undefined, row: undefined, col: undefined }));
  const refusals = {};
  if (!elsewhere) {
    for (const edit of EDITS) {
      const { original, extension } = applyEdit(edit);
      const edits = editsOf(await openWorkbook(original), edit.steps);
      const add = edit.steps.find((step) => step.addSheet);
      if (!edits.length && !add) continue;
      try {
        const got = await editedWhere(original, edits, { add: add ? { name: add.addSheet } : null });
        if (got.made) keep(edit.name, original, extension, { ...got, said: tell(got) });
        for (const reason of got.refused) refusals[reason] = (refusals[reason] ?? 0) + 1;
      } catch (error) {
        if (error.code !== "patch") throw error;
        refusals[error.reason] = (refusals[error.reason] ?? 0) + 1;
      }
    }
  }
  const files = elsewhere ? [...workbooks(elsewhere)] : [...workbooks(EXCEL_DIR), ...workbooks(SAMPLES_DIR), ...["base.xlsx", "strict.xlsx", "base.xlsx", "strict.xlsx", "functions.xlsx"].map((name) => path.join(EDIT_DIR, name))];
  const next = random(seed);
  const books = [];
  const unread = {};
  for (const file of files) {
    const bytes = fs.readFileSync(file);
    try {
      const book = await openWorkbook(bytes);
      if (elsewhere && reaches(bytes, book)) throw Object.assign(new Error(), { code: "reaches out" });
      if (book.sheets.some(({ kind, part }) => kind === "worksheet" && part)) books.push({ file, bytes });
    } catch (error) {
      const why = String(error.code ?? error.message).slice(0, 40);
      unread[why] = (unread[why] ?? 0) + 1;
    }
  }
  let turns = 0;
  for (let turn = 0; turn < count && books.length; turn += 1) {
    const from = books[turn % books.length];
    let bytes = from.bytes;
    let last = null;
    const said = [];
    const refused = [];
    try {
      for (let step = 0; step < steps; step += 1) {
        const got = await editedWhere(bytes, randomEdits(next, await openWorkbook(bytes)));
        for (const reason of got.refused) refusals[reason] = (refusals[reason] ?? 0) + 1;
        refused.push(...got.refused);
        if (!got.made) continue;
        ({ bytes } = got);
        said.push(...tell(got));
        last = got;
      }
    } catch (error) {
      if (error.code !== "patch") throw new Error(`${from.file}, turn ${turn}: ${error.stack}`);
      if (error.reason === "check") console.log(`${from.file}, turn ${turn}: what was made does not read as asked, ${JSON.stringify(error.detail)}`);
      refusals[error.reason] = (refusals[error.reason] ?? 0) + 1;
    }
    if (!last) continue;
    keep(elsewhere ? path.relative(elsewhere, from.file) : path.basename(from.file), from.bytes, path.extname(from.file).toLowerCase(), { bytes, refused, said });
    turns += 1;
  }
  fs.writeFileSync(path.join(folder, "list.json"), JSON.stringify(list));
  console.log(`${list.length} workbooks made of ${originals.size} (${turns} at random, seed ${seed}); not opened: ${JSON.stringify(unread)}; not changed, by why: ${JSON.stringify(refusals)}`);
}

// Whether an array without a result stands before cell `ref`: Excel lets it spill there now, and Gallery says of the array alone that it is
// not calculated.
function spills(book, cells, ref) {
  const { sheet, row, col } = cellAt(book, ref);
  let found = false;
  book.sheets[sheet].store.each(0, row, (cell) => (found ||= cell.col <= col && cell.formula?.type === "array" && cells.get(refOf(book, { sheet, ...cell })).value === null));
  return found;
}

async function check(folder) {
  const show = Number(option("--show", 20));
  const said = new Map(fs.readFileSync(path.join(folder, "said.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)).map((each) => [each.file, each]));
  const read = async (file) => {
    const book = await openWorkbook(fs.readFileSync(path.join(folder, file)));
    return { book, cells: standing(book) };
  };
  const plain = (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n") : value);
  const excelOf = (answer) => new Map(answer.sheets.flatMap(({ name, cells }) => cells.map(([row, col, value]) => [refOf({ sheets: [{ name }] }, { sheet: 0, row, col }), value?.error ? { error: ERRORS[value.error] ?? `#${value.error}` } : plain(value)])));
  const objects = ({ sheetCount, names, sheets }) => ({ sheetCount, names, sheets: sheets.map(({ cells, lines, ...rest }) => rest) });
  const tally = { files: 0, refused: 0, notOpenedBefore: 0, objects: 0, values: 0, results: 0, none: 0, spilled: 0, already: 0, wrong: 0 };
  const lines = [];
  const originals = new Map();
  for (const { file, original, about, edits } of JSON.parse(fs.readFileSync(path.join(folder, "list.json"), "utf8"))) {
    const now = said.get(file);
    const before = said.get(original);
    if (!now || !before) continue;
    tally.files += 1;
    const tell = (what) => lines.push(`${file} (${about}): ${what}\n     ${JSON.stringify(edits).slice(0, 400)}`);
    if (!before.opens) {
      tally.notOpenedBefore += 1;
      continue;
    }
    if (!now.opens || now.broke) {
      tally.refused += 1;
      tell(`REFUSED ${now.refusal ?? now.broke}`);
      continue;
    }
    const added = now.sheetCount - before.sheetCount;
    const [a, b] = [objects(before), objects(now)];
    if (before.sheets.some(({ lines: drawn }, i) => drawn > now.sheets[i].lines) || JSON.stringify({ ...a, sheetCount: 0 }) !== JSON.stringify({ ...b, sheetCount: 0, sheets: b.sheets.slice(0, b.sheets.length - added) })) {
      tally.objects += 1;
      const differs = a.sheets.map((sheet, i) => (JSON.stringify(sheet) === JSON.stringify(b.sheets[i]) ? "" : `${JSON.stringify(sheet)} -> ${JSON.stringify(b.sheets[i])}`)).filter(Boolean);
      tell(`objects, names ${JSON.stringify(a.names)} -> ${JSON.stringify(b.names)} ${differs.join("; ")}`);
    }
    if (!originals.has(original)) {
      if (originals.size > 3) originals.clear();
      originals.set(original, { ...(await read(original)), excel: excelOf(before) });
    }
    const was = originals.get(original);
    const { book, cells } = await read(file);
    const excel = excelOf(now);
    for (const [ref, { value, formula, kind }] of cells) {
      const has = excel.get(ref) ?? null;
      if (formula && value === null) {
        tally.none += 1;
        continue;
      }
      if (kind === KIND.ISO) continue; // a Strict workbook's dates are written out: Excel makes numbers of them
      const same = sameResult(plain(value), has) || (has === null && value === "") || (value === null && has === "");
      if (same) tally[formula ? "results" : "values"] += 1;
      // the file came with it: Excel says the same thing of the original's
      else if (JSON.stringify(was.cells.get(ref)?.value) === JSON.stringify(value) && was.cells.get(ref)?.formula === formula && !edits.some(({ at, kind: given }) => at === ref && given)) tally.already += 1, was.odd ??= new Map(), was.odd.set(`${about} ${ref}`, `${JSON.stringify(value)}, Excel ${JSON.stringify(has)} (of the original: ${JSON.stringify(was.excel.get(ref) ?? null)})`);
      else {
        tally.wrong += 1;
        tell(`${ref} ${formula ? "result" : "value"} ${JSON.stringify(value)}, Excel ${JSON.stringify(has)}`);
      }
    }
    for (const [ref, value] of excel) {
      if (cells.has(ref) || value === "") continue;
      if (spills(book, cells, ref)) tally.spilled += 1;
      else {
        tally.wrong += 1;
        tell(`${ref} is ${JSON.stringify(value)} to Excel, and no cell`);
      }
    }
    if (was.odd) for (const [ref, line] of was.odd) seenOdd.set(ref, line);
  }
  console.log(JSON.stringify(tally));
  console.log(lines.slice(0, show).join("\n"));
  if (seenOdd.size) console.log(`As the file came, kept (${seenOdd.size} cells):\n${[...seenOdd].slice(0, show).map((each) => `  ${each.join(" ")}`).join("\n")}`);
  if (tally.refused || tally.objects || tally.wrong) process.exitCode = 1;
}
const seenOdd = new Map();

if (option("--write")) await write(path.resolve(option("--write")));
else if (option("--check")) await check(path.resolve(option("--check")));
else throw new Error("--write <folder> or --check <folder>");

import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createDisplay } from "../../src/formats/xlsx/display.mjs";
import { changeOf, changedBy, editOf } from "../../src/formats/xlsx/edit.mjs";
import { FormulaError, calculate, checkFormula } from "../../src/formats/xlsx/formula/index.mjs";
import { sameResult } from "../../src/formats/xlsx/formula/values.mjs";
import { KIND, addressOf, lettersOf } from "../../src/formats/xlsx/index.mjs";
import { PatchError, resultAt } from "../../src/formats/xlsx/patch/index.mjs";
import { STYLES, book as bookParts, row, ws } from "../fixtures/xlsx/book.mjs";
import { random } from "../fixtures/xlsx/edit/calculations.mjs";
import { openWorkbook, valuesOf } from "../fixtures/xlsx/edit/calculator.mjs";
import { EDITS, EDIT_DIR, applyEdit } from "../fixtures/xlsx/edit/edits.mjs";
import { cellAt, edited, editedWhere, editsOf, never, randomEdits, refOf, standing, typed } from "../fixtures/xlsx/edit/joined.mjs";
import { EXCEL_DIR, SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";
import { applied, cellsOf, entriesOf } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";

// An edit of a workbook through every layer at once (src/formats/xlsx/edit.mjs; docs/folders.md "Editing a workbook"): the words taken,
// the formulas they touch worked out, the parts patched, the zip spliced, the file read back. Held to Excel's answers about the same
// edits (tests/fixtures/xlsx/edit): every result the file has is Excel's, or there is none and Gallery says it is not calculated. Then
// 500 edits at random over the samples, each read back whole. Excel itself is asked about such files by tests/probes/xlsx-edits.mjs.

const answerOf = (name) => JSON.parse(fs.readFileSync(path.join(EDIT_DIR, "answers", `${name}.json`), "utf8"));
const BASE = fs.readFileSync(path.join(EDIT_DIR, "base.xlsx"));
const reasonOf = async (work) => {
  try {
    await work();
  } catch (error) {
    assert.ok(error instanceof PatchError, String(error.stack));
    return [error.reason, error.detail];
  }
  return [null, null];
};
const plain = (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n") : value);
const read = async (bytes) => standing(await openWorkbook(bytes, { formulas: false }));

// ---------- the edits Excel was asked about ----------
// The answers a later step of Excel's says (F9, "enable editing"), and those about a file that kept a wrong or an old result on purpose:
// the same edit's with Excel's own.
const CALCULATED = "05-results-written-calcid-1";
const SAID_BY = Object.fromEntries(["01-number-alone", "02-dependents-cleared", "03-cleared-anchors-only", "07-wrong-result-kept", "08-manual-cleared", "10-manual-fullcalc", "43-cleared-protected-view", "49-wrong-result-protected-view"].map((name) => [name, CALCULATED]));
const REFUSED = { "19-protected-locked": "locked", "27-table-header-part-not": "table-header", "28-pivot-cell-written": "pivot", "30-vm-cell-replaced": "rich", "33-formula-with-equals": "value" };
const tally = { edits: 0, results: 0, none: 0, values: 0 };
for (const edit of EDITS) {
  const { original } = applyEdit(edit);
  const edits = editsOf(await openWorkbook(original), edit.steps);
  if (!edits.length) continue;
  if (REFUSED[edit.name]) {
    assert.equal((await reasonOf(() => edited(original, edits)))[0], REFUSED[edit.name], edit.name);
    continue;
  }
  const { bytes, outcome } = await edited(original, edits);
  const answer = answerOf(SAID_BY[edit.name] ?? edit.name);
  if (!answer.opens) {
    // the list made these the wrong way on purpose; the product's way was opened (tests/probes/xlsx-edits.mjs), but a formula with too few arguments
    assert.ok(["21-formula-to-value-chain-kept", "24-shared-first-naive", "32-formula-too-few-arguments", "37-calcpr-after-pivotcaches"].includes(edit.name), edit.name);
    continue;
  }
  const excel = new Map(answer.sheets.flatMap(({ name, cells }) => cells.map(({ a, t, v }) => [`${name}!${a}`, t === "error" ? { error: v } : plain(v)])));
  for (const [ref, { value, formula, part, kind }] of await read(bytes)) {
    if (part && !excel.has(ref)) continue; // a cell an array spilled into: the answers do not list them
    if (kind === KIND.ISO || (formula && value === null)) {
      tally.none += formula ? 1 : 0;
      continue;
    }
    const said = excel.get(ref) ?? null;
    assert.ok(sameResult(plain(value), said) || (value === null && said === "") || (value === "" && said === null), `${edit.name} ${ref}: ${JSON.stringify(value)}, Excel ${JSON.stringify(said)}`);
    tally[formula ? "results" : "values"] += 1;
  }
  if (edit.name === CALCULATED) assert.deepEqual([outcome.values.length, outcome.unknown.length], [12, 9], "what one number touches: what is known, and the arrays and the data table");
  tally.edits += 1;
}
assert.ok(tally.edits > 20 && tally.results > 700 && tally.none > 150, JSON.stringify(tally));

// ---------- formulas written, as Excel reads them in a file ----------
// None that Excel does not open a file with comes through; those few that Excel takes and are refused: tests/unit/xlsx-formula-check.mjs.
const written = { same: 0, unknown: 0, refused: 0 };
{
  const { cases } = answerOf("written");
  const book = await openWorkbook(BASE);
  const readable = [];
  for (const [ref, formula, said] of cases) {
    const place = { sheet: 0, ...addressOf(ref) };
    try {
      checkFormula(formula);
    } catch (error) {
      assert.ok(error instanceof FormulaError);
      const [reason, { why }] = await reasonOf(() => editOf(place, { kind: "formula", value: formula }));
      assert.deepEqual([reason, why], ["formula", error.reason]);
      written.refused += 1;
      continue;
    }
    if (said?.refused) assert.equal(formula, "Rate()", `${formula}: written, and Excel does not open it`); // (that Rate is a name is the workbook's to say)
    readable.push(formula);
    const got = await calculate({ book, changed: changedBy([editOf(place, { kind: "formula", value: formula })]), ...never });
    const mine = (list) => list.find(({ sheet, row, col }) => sheet === 0 && row === place.row && col === place.col);
    if (mine(got.unknown)) written.unknown += 1;
    else {
      assert.ok(sameResult(mine(got.values).value, said), `=${formula}: ${JSON.stringify(mine(got.values).value)}, Excel ${JSON.stringify(said)}`);
      written.same += 1;
    }
  }
  assert.ok(written.same > 200, JSON.stringify(written));
  // each a cell's, read back letter by letter, whatever is in it
  const { bytes } = await edited(BASE, readable.map((value, at) => ({ sheet: 0, row: 100 + at, col: 30, kind: "formula", value })));
  const back = (await valuesOf(bytes))[book.sheets[0].name];
  readable.forEach((formula, at) => assert.equal(back[`AE${101 + at}`].formula, formula.replace(/\r\n?/g, "\n")));
}

// ---------- the escapes a file writes in a formula, in its result and in a name ----------
{
  // Excel's own: <f>LEN("_x0041_")</f> is =LEN("A"), and it writes =LEN("_x0041_") with _x005F_ before it
  const cells = '<c r="A1"><f>LEN("_x0041_")+B1</f><v>1</v></c><c r="B1"><v>0</v></c><c r="C1"><f>LEN("_x005F_x0041_")+B1</f><v>7</v></c><c r="D1"><f>Own&amp;B1</f><v>_x005F_x0041_0</v></c>'.replace("<f>Own&amp;B1</f>", '<f>Own&amp;B1</f>').replace('<c r="D1">', '<c r="D1" t="str">');
  const parts = bookParts({ sheets: [{ name: "S", xml: ws(row(1, [cells])) }], extra: [], workbook: { defined: '<definedName name="Own">"_x005F_x0041_"</definedName>' } });
  const bytes = zipBuffer(parts.map((part) => (part.name === "xl/workbook.xml" && !String(part.data).includes("definedName") ? { ...part, data: String(part.data).replace("</sheets>", '</sheets><definedNames><definedName name="Own">"_x005F_x0041_"</definedName></definedNames>') } : part)));
  const book = await openWorkbook(bytes);
  assert.deepEqual(book.names, [{ name: "Own", sheet: null, text: '"_x0041_"' }]);
  const was = await valuesOf(bytes);
  assert.deepEqual([was.S.A1.formula, was.S.C1.formula, was.S.D1.value], ['LEN("A")+B1', 'LEN("_x0041_")+B1', "_x0041_0"]);
  const made = await edited(bytes, (open) => typed(open, { "S!B1": "1", "S!E1": '="_x0041_"&B1', "S!F1": "_x0041_" }));
  const now = await valuesOf(made.bytes);
  assert.deepEqual([now.S.A1.value, now.S.E1.formula, now.S.F1.value], [2, '"_x0041_"&B1', "_x0041_"], "read once on the way in, written once on the way out");
  for (const ref of ["C1", "D1", "E1"]) assert.ok(now.S[ref].value === null || now.S[ref].value === { C1: 8, D1: "_x0041_1", E1: "_x0041_1" }[ref], ref);
}

// ---------- a picture in a cell is no error ----------
{
  const strict = fs.readFileSync(path.join(EDIT_DIR, "strict.xlsx"));
  for (const bytes of [BASE, strict]) {
    const { outcome } = await edited(bytes, (open) => typed(open, { "模型!A5": "=VLOOKUP($A$1,B7:C14,2,FALSE)", "模型!A6": "=ISERROR(A1)", "模型!A7": "=COUNTA(A1:A2)", "模型!D1": "=ISERROR(D2)" }));
    assert.deepEqual([outcome.values.map(({ value }) => value), outcome.unknown.filter(({ col }) => col === 0).length], [[false], 3], "the file says #VALUE! for it, Excel does not");
  }
}

// ---------- words typed: the value, and the format that comes with it, shown as Excel would show them ----------
{
  const WORDS = { "50%": "50%", "12.5%": "12.50%", "1,234": "1,234", "¥5.5": "¥5.50", "$1,234": "$1,234 ", "2026-12-27": "2026/12/27", "8:30": "8:30", "2026/12/27 8:30": "2026/12/27 8:30", "1 1/2": "1 1/2", "1.5e10": "1.50E+10", "12月27日": "12月27日", "true": "TRUE", "#n/a": "#N/A", "'007": "007", "110101199003077758": "110101199003077758", "a\nb": "a\nb", " x ": " x " };
  const words = Object.fromEntries(Object.keys(WORDS).map((text, at) => [`销售!Z${50 + at}`, text]));
  const once = await edited(BASE, (open) => typed(open, words));
  const book = await openWorkbook(once.bytes, { formulas: false });
  const { show } = createDisplay(book);
  Object.values(WORDS).forEach((shown, at) => assert.equal(show(book.sheets[0].store.cell(49 + at, 25)).text, shown));
  // the same words again: no format is added twice
  const more = Object.fromEntries(Object.keys(WORDS).map((text, at) => [`销售!Y${50 + at}`, text]));
  const twice = await openWorkbook((await edited(once.bytes, (open) => typed(open, more))).bytes, { formulas: false });
  assert.equal(twice.styles.xfs.length, book.styles.xfs.length);
  assert.ok(book.styles.xfs.length > (await openWorkbook(BASE)).styles.xfs.length + 5);
}

// ---------- what is refused, and what is not said ----------
{
  const place = { sheet: 0, row: 1, col: 2 };
  assert.deepEqual(editOf(place, { kind: "empty" }), { ...place, kind: "empty" });
  assert.deepEqual(editOf(place, { kind: "number", value: 0.5, format: "0%" }), { ...place, kind: "number", value: 0.5, format: { number: "0%" } });
  assert.deepEqual(editOf(place, { kind: "number", value: 46383, format: "yyyy/m/d", formatId: 14 }).format, { number: 14 }, "a format of Excel's own by its number");
  assert.deepEqual(await reasonOf(() => editOf(place, { kind: "refused", why: "long" })), ["long", { row: 1, col: 2 }]);
  assert.deepEqual(await reasonOf(() => editOf(place, { kind: "formula", value: "SUM(1" })), ["formula", { row: 1, col: 2, why: "bracket", at: 5, what: ")" }]);
  assert.deepEqual(changedBy([{ ...place, format: { bold: true } }, { ...place, kind: "error", value: "#N/A" }, { ...place, kind: "empty" }, { ...place, kind: "formula", value: "1" }]), [{ ...place, value: { error: "#N/A" } }, { ...place, value: null }, { ...place, formula: "1" }]);
  const book = { sheets: [{ part: "one.xml" }, { part: "two.xml" }] };
  assert.deepEqual(await reasonOf(() => changeOf(book, [{ ...place, kind: "number", value: 1 }], { refused: "many" })), ["many", {}], "which results are old cannot be told: nothing is written");
  // a result over a cell the change writes: a formula's goes with it, a value's is nobody's; a newer error is said by no cell alone
  const change = changeOf(book, [{ ...place, kind: "formula", value: "B1" }, { ...place, col: 3, kind: "number", value: 1 }, { ...place, sheet: 1, format: { bold: true } }], {
    values: [{ ...place, value: 7 }, { ...place, col: 3, value: 8 }, { ...place, sheet: 1, value: "x" }, { ...place, col: 5, value: { error: "#CALC!" } }],
    unknown: [{ ...place, col: 4, why: "array" }],
  });
  const inWords = ({ part, cells, results }) => ({ part, cells, results: Array.from(results.rows, (row, at) => [row, results.cols[at], resultAt(results, at)]) });
  assert.deepEqual(change.sheets.map(inWords), [
    { part: "one.xml", cells: [{ row: 1, col: 2, kind: "formula", value: "B1", result: { kind: "number", value: 7 } }, { row: 1, col: 3, kind: "number", value: 1 }], results: [[1, 5, null], [1, 4, null]] },
    { part: "two.xml", cells: [{ row: 1, col: 2, format: { bold: true }, kind: "result", result: { kind: "text", value: "x" } }], results: [] },
  ]);
  // every kind of result as it was, in columns; a text with half a character in it too
  const values = [0, -1.5e-300, "", "字", "\ud83d", "a\udc00b", true, false, { error: "#N/A" }];
  const [{ results }] = changeOf(book, [], { values: values.map((value, row) => ({ sheet: 0, row, col: 9, value })), unknown: [] }).sheets;
  assert.deepEqual(values.map((_, at) => resultAt(results, at)?.value), [0, -1.5e-300, "", "字", "\ud83d", "a\udc00b", true, false, "#N/A"]);
  // a workbook with no styles part holds a number, not its look: which cell it was for is said
  const bare = fs.readFileSync(path.join(SAMPLES_DIR, "prefixed-elements.xlsx"));
  assert.deepEqual(await reasonOf(() => edited(bare, (open) => typed(open, { "Sheet1!B9": "50%" }))), ["styles", { sheet: "Sheet1", row: 8, col: 1 }]);
}

// ---------- 500 edits at random, read back ----------
const FILES = [...[EXCEL_DIR, SAMPLES_DIR].flatMap((folder) => fs.readdirSync(folder).filter((name) => /\.xls[xm]$/.test(name)).map((name) => path.join(folder, name))), ...["base.xlsx", "strict.xlsx", "functions.xlsx"].map((name) => path.join(EDIT_DIR, name))];
const turns = { made: 0, results: 0, none: 0, back: 0, refused: new Map() };
{
  const next = random(20261227);
  const books = [];
  for (const file of FILES) {
    const bytes = fs.readFileSync(file);
    const book = await openWorkbook(bytes).catch(() => null); // not a workbook, or one of the broken ones
    if (book?.sheets.some(({ kind, part }) => kind === "worksheet" && part)) books.push({ name: path.basename(file), bytes, book, cells: standing(book), entries: await entriesOf(bytes) });
  }
  assert.ok(books.length > 30);
  for (let turn = 0; turn < 500; turn += 1) {
    const { name, bytes, book, cells: was, entries } = books[turn % books.length];
    let got = null;
    try {
      got = await editedWhere(bytes, randomEdits(next, book), { chunk: [256, 5000, 1 << 16][turn % 3] });
    } catch (error) {
      if (!(error instanceof PatchError) || error.reason === "check") throw new Error(`${name}, turn ${turn}: ${error.stack}`);
      got = { made: null, refused: [error.reason] };
    }
    for (const reason of got.refused) turns.refused.set(reason, (turns.refused.get(reason) ?? 0) + 1);
    if (!got.made) continue;
    turns.made += 1;
    const about = `${name}, turn ${turn}: ${JSON.stringify(got.edits)}`;
    const now = await read(got.bytes);
    const known = new Map(got.outcome.values.map((each) => [refOf(book, each), each.value]));
    const unknown = new Set(got.outcome.unknown.map((each) => refOf(book, each)));
    const asked = new Map(got.edits.map((edit) => [refOf(book, edit), edit]));
    for (const ref of new Set([...was.keys(), ...now.keys()])) {
      const [before, after, edit] = [was.get(ref), now.get(ref), asked.get(ref)];
      const formula = edit?.kind ? edit.kind === "formula" : before?.formula ?? false;
      assert.equal(after?.formula ?? false, formula, `${about}: ${ref}`);
      if (!edit?.format) assert.equal(after?.xf ?? before?.xf ?? 0, before?.xf ?? after?.xf ?? 0, `${about}: ${ref}`);
      let expected = before?.value ?? null;
      if (edit?.kind && edit.kind !== "formula") expected = edit.kind === "empty" ? null : edit.kind === "error" ? { error: edit.value } : edit.value;
      else if (unknown.has(ref) || (known.get(ref)?.error && !["#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#GETTING_DATA"].includes(known.get(ref).error))) expected = null;
      else if (known.has(ref)) expected = known.get(ref);
      assert.deepEqual(after?.value ?? null, expected, `${about}: ${ref}`);
      if (formula && (unknown.has(ref) || known.has(ref))) turns[after?.value === null ? "none" : "results"] += 1;
    }
    // every other part is the same bytes, and the way back leads to the same words
    const after = await entriesOf(got.bytes);
    for (const [part, entry] of entries) if (!got.made.changed.has(part) && !got.made.removed.includes(part)) assert.ok(after.get(part).span.equals(entry.span), `${about}: ${part}`);
    const undone = await entriesOf((await applied(got.bytes, got.made.undo)).bytes);
    for (const part of [...got.made.changed.keys(), ...got.made.removed]) assert.equal(await undone.get(part).text(), await entries.get(part).text(), `${about}: ${part} undone`);
    // the old values typed again: every result said then is the one the file came with
    const values = got.edits.filter(({ kind }) => kind !== undefined);
    if (turn % 2 === 0 && values.length && values.every((edit) => !was.get(refOf(book, edit))?.formula && was.get(refOf(book, edit))?.kind !== KIND.ISO)) {
      const old = values.map(({ sheet, row: r, col }) => {
        const value = was.get(refOf(book, { sheet, row: r, col }))?.value ?? null;
        return { sheet, row: r, col, ...(value === null ? { kind: "empty" } : value.error ? { kind: "error", value: value.error } : { kind: typeof value === "string" ? "text" : typeof value === "boolean" ? "bool" : "number", value }) };
      });
      const again = await read((await edited(got.bytes, old)).bytes);
      for (const [ref, { value, formula }] of again) {
        if (!formula || value === null) continue;
        assert.ok(sameResult(plain(value), plain(was.get(ref).value)), `${about}, and back: ${ref} ${JSON.stringify(value)}, was ${JSON.stringify(was.get(ref).value)}`);
        turns.back += 1;
      }
    }
  }
  assert.ok(turns.made > 440 && turns.results > 100 && turns.none > 300 && turns.back > 400, JSON.stringify({ ...turns, refused: Object.fromEntries(turns.refused) }));
}


console.log(`Checked edits of a workbook through every layer: ${tally.edits} of the edits Excel answered, ${tally.results} formulas' results Excel's own and ${tally.none} not calculated, ${tally.values} other cells as Excel shows them; ${written.same} formulas written with the result Excel gives, ${written.unknown} not known, ${written.refused} refused; a file's escapes, a picture in a cell, words and their formats, what is refused; ${turns.made} edits at random read back whole (${turns.results} new results, ${turns.none} taken away), ${turns.back} results the same again once the old values were back.`);

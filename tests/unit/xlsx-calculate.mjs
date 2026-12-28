import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { calculate, sharedFormula } from "../../src/formats/xlsx/formula/index.mjs";
import { pattern, sameResult } from "../../src/formats/xlsx/formula/values.mjs";
import { addressOf, lettersOf } from "../../src/formats/xlsx/index.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { changedSheets, createMaker, random, randomBook, withCases, workbookOf } from "../fixtures/xlsx/edit/calculations.mjs";
import { EDITS } from "../fixtures/xlsx/edit/edits.mjs";
import { heavy } from "../fixtures/xlsx/edit/heavy.mjs";
import { checkBook, checkCases, openWorkbook } from "../fixtures/xlsx/edit/calculator.mjs";
import { book as bookParts, ws } from "../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";

// Gallery's calculator (docs/folders.md "Excel workbooks", "Its formulas"; src/formats/xlsx/formula/calculate.mjs) held to Excel: the
// formulas of functions.xlsx, those of ./fixtures/xlsx/edit/calculations.mjs and its changed workbooks, each with the result a copy of
// Excel gave. Not one may be another: what it is not sure of it says it does not know. Then random workbooks held to a calculation of
// the whole workbook from nothing, a change at a time and one on top of another: every result the change makes another is said or owned
// up to. And by hand what a workbook may do to it: circles, days that pass, arrays, a result that is not the formula's, no result, a
// sheet that was not read, a time that runs out (one formula's too, wherever its work is), a change that touches too much.

const EDIT = path.join(projectRoot, "tests", "fixtures", "xlsx", "edit");
const answersOf = (name) => JSON.parse(fs.readFileSync(path.join(EDIT, "answers", name), "utf8"));
const FEW = 12; // of the wrong ones, how many are printed

const never = { pause: () => null, now: () => 0 };
const at = (row, col) => `${lettersOf(col)}${row + 1}`;
const isFormula = (value) => value?.f !== undefined || value?.shared !== undefined;
const cellOf = (book, ref) => {
  const [name, address] = ref.split("!");
  return { sheet: book.sheets.findIndex((sheet) => sheet.name === name), ...addressOf(address) };
};
const listed = (book, cells) => cells.map(([ref, value]) => ({ ...cellOf(book, ref), ...(value?.f === undefined ? { value: value ?? null } : { formula: value.f }) }));
const byRef = (book, list) => new Map(list.map((each) => [`${book.sheets[each.sheet].name}!${at(each.row, each.col)}`, each]));
/** What a change to a workbook makes: { "S!A1": value, or "?" and why }. */
async function ask(source, changed, { more = {}, spoil = (book) => book } = {}) {
  const book = spoil(await openWorkbook(Buffer.isBuffer(source) ? source : workbookOf(source)));
  const got = await calculate({ book, changed: listed(book, Object.entries(changed)), ...never, ...more });
  if (got.refused) return got;
  const out = Object.fromEntries([...byRef(book, got.values)].map(([ref, { value }]) => [ref, value]));
  for (const [ref, { why: reason }] of byRef(book, got.unknown)) out[ref] = `?${reason}`;
  return Object.assign(out, got.needs.length ? { needs: got.needs } : {});
}

// ---------- one formula after another ----------
const counts = { same: 0, unknown: 0, wrong: 0 };
const why = {};
const wrong = [];
const take = (said) => {
  for (const key of Object.keys(counts)) counts[key] += said.tally[key];
  for (const [reason, count] of Object.entries(said.why)) why[reason] = (why[reason] ?? 0) + count;
  wrong.push(...said.wrong);
  return said;
};
{
  const { cases } = answersOf("functions.json");
  const bytes = fs.readFileSync(path.join(EDIT, "functions.xlsx"));
  const sheet = (await openWorkbook(bytes, { formulas: false })).sheets.findIndex(({ name }) => name === "f");
  const { col } = addressOf(cases[0][0]);
  const answers = new Map(cases.filter(([, , , type]) => type !== "refused" && type !== "spill").map(([ref, , , type, value]) => [addressOf(ref).row, type === "error" ? { error: value } : value]));
  const said = take(await checkCases(bytes, { sheet, col, answers }));
  assert.ok(said.cases >= 1900, `the formulas of functions.xlsx (${said.cases})`);
  assert.ok(said.tally.same >= 1550, `${said.tally.same} of ${said.cases} calculated: ${JSON.stringify(said.why)}`);
}
const { groups, books } = answersOf("calculations.json");
for (const group of groups) {
  const said = take(await checkCases(workbookOf(withCases(group))));
  assert.equal(said.cases, group.cases.length);
}
assert.deepEqual(wrong.slice(0, FEW), [], `${wrong.length} results are not Excel's`);
assert.ok(counts.same >= 4600, `${counts.same} calculated: ${JSON.stringify(why)}`);

// ---------- Excel's workbooks changed ----------
const changedTally = { changed: 0, same: 0, unknown: 0, wrong: 0, missed: 0 };
for (const { sheets, changes } of books) {
  const said = await checkBook(workbookOf(sheets), changes);
  assert.deepEqual(said.wrong.slice(0, FEW), [], "a workbook changed, and Excel's results");
  for (const key of Object.keys(changedTally)) changedTally[key] += said.tally[key];
}
assert.ok(changedTally.changed > 50 && changedTally.unknown < changedTally.same / 10, JSON.stringify(changedTally));
// The edits of base.xlsx (edits.mjs) that Excel calculated: a table, a name, arrays, a data table, sheets that read one another. Left
// out are those whose file keeps what it had, by its maker's or its reader's wish.
const KEPT = new Set(["01-number-alone", "07-wrong-result-kept", "08-manual-cleared", "10-manual-fullcalc", "43-cleared-protected-view", "49-wrong-result-protected-view"]);
let edited = 0;
{
  const bytes = fs.readFileSync(path.join(EDIT, "base.xlsx"));
  const resultsOf = (name) => new Map(answersOf(`${name}.json`).sheets.flatMap((sheet) => (sheet.cells ?? []).map(({ a, t, v, text }) => [`${sheet.name}!${a}`, t === "error" ? { error: v ?? text } : v])));
  const before = resultsOf("00-same");
  for (const { name, steps, from = "base.xlsx" } of EDITS) {
    if (KEPT.has(name) || from !== "base.xlsx" || !steps.some(({ set }) => set) || steps.some((step) => step.raw || step.addSheet) || !answersOf(`${name}.json`).opens) continue;
    const changed = Object.fromEntries(steps.filter(({ set }) => set).map((step) => [step.set, step.formula !== undefined ? { f: step.formula } : step.clear ? null : step.text ?? step.bool ?? (step.error ? { error: step.error } : step.v)]));
    const results = Object.fromEntries([...resultsOf(name)].filter(([ref, value]) => (ref in changed ? changed[ref]?.f !== undefined : JSON.stringify(value) !== JSON.stringify(before.get(ref)))));
    const said = await checkBook(bytes, [{ changed, results }]);
    assert.deepEqual(said.wrong, [], `${name}, and what Excel shows`);
    edited += 1;
  }
}
assert.ok(edited >= 20, `${edited} edits of base.xlsx`);
// Arrays that spill, grown, shrunk and run into something: none of theirs is worked out, and what reads a cell they may take is not
// known; a cell that holds something of its own is, however near it stands.
{
  const bytes = fs.readFileSync(path.join(EDIT, "spills.xlsx"));
  const { changes } = answersOf("spills.json");
  const said = await checkBook(bytes, changes);
  assert.deepEqual(said.wrong.slice(0, FEW), [], "arrays that spill, and Excel's results");
  assert.ok(changes.some(({ results }) => Object.values(results).some((value) => value?.error === "#SPILL!")), "one runs into something");
  assert.deepEqual(await ask(bytes, { "S!A1": 4 }).then((got) => [got["S!E4"], got["S!E5"], got["S!E6"], got["S!S2"]]), [28, 28, "?array", "4block"]);
  assert.equal(Object.keys(await ask(bytes, { "S!B1": 5 })).filter((ref) => ["S!J1", "S!G4", "S!A1", "S!D8", "S!V3", "S!X1", "S!X2"].includes(ref)).join(), "", "a value, another array's cell are not said to be lost");
}

// ---------- random workbooks: a change and the whole workbook calculated from nothing ----------
/** Every formula of `sheets` worked out from nothing: { ref: its value, or undefined where it is not known }. The formulas are written anew. */
async function whole(sheets) {
  const bare = Object.fromEntries(Object.entries(sheets).map(([name, cells]) => [name, Object.fromEntries(Object.entries(cells).map(([ref, value]) => [ref, isFormula(value) ? { ...value, v: undefined } : value]))]));
  const book = await openWorkbook(workbookOf(bare));
  const written = [];
  book.sheets.forEach(({ store }, sheet) => store.each(0, 1 << 20, (cell) => {
    if (!cell.formula) return;
    const { anchor } = cell.formula; // of a shared formula: its first cell, whose text is meant for this one
    const text = anchor ? sharedFormula(store.cell(anchor.row, anchor.col).formula.text, anchor, cell) : cell.formula.text;
    written.push({ sheet, row: cell.row, col: cell.col, formula: text });
  }));
  const got = await calculate({ book, changed: written, ...never });
  const out = new Map([...byRef(book, got.unknown).keys()].map((ref) => [ref, undefined]));
  for (const [ref, { value }] of byRef(book, got.values)) out.set(ref, value);
  return out;
}
const withResults = (sheets, results) => Object.fromEntries(Object.entries(sheets).map(([name, cells]) => [name, Object.fromEntries(Object.entries(cells).map(([ref, value]) => [ref, isFormula(value) ? { ...value, v: results.get(`${name}!${ref}`) } : value]))]));
const tally = { books: 0, changes: 0, said: 0, unknown: 0, left: 0 };
{
  const maker = createMaker(random(2027));
  for (let n = 0; n < 45; n += 1) {
    const { sheets, changes } = randomBook(maker, 5);
    let now = sheets;
    let results = await whole(now);
    for (const changed of changes) {
      const book = await openWorkbook(workbookOf(withResults(now, results)));
      const got = await calculate({ book, changed: listed(book, Object.entries(changed)), ...never });
      const values = byRef(book, got.values);
      const unknown = byRef(book, got.unknown);
      now = changedSheets(now, changed);
      const full = await whole(now);
      for (const [ref, value] of full) {
        const is = `book ${n}, ${ref} after ${JSON.stringify(changed)}`;
        if (values.has(ref)) {
          assert.ok(value === undefined || sameResult(values.get(ref).value, value), `${is}: ${JSON.stringify(values.get(ref).value)}, from nothing ${JSON.stringify(value)}`);
          tally.said += 1;
        } else if (unknown.has(ref)) {
          assert.notEqual(unknown.get(ref).why, "differs", is);
          tally.unknown += 1;
        } else {
          assert.ok(value === undefined ? results.get(ref) === undefined : results.get(ref) !== undefined && sameResult(results.get(ref), value), `${is}: nothing said, was ${JSON.stringify(results.get(ref))}, from nothing ${JSON.stringify(value)}`);
          tally.left += 1;
        }
      }
      results = full;
      tally.changes += 1;
    }
    tally.books += 1;
  }
}
assert.ok(tally.said > 250, JSON.stringify(tally));

// ---------- by hand ----------
const chain = { A1: 1, B1: { f: "A1*2", v: 2 }, C1: { f: "B1+1", v: 3 }, D1: { f: 'C1&"!"', v: "3!" }, E1: { f: "D1", v: "3!" }, F1: 7, G1: { f: "F1+1", v: 8 } };
assert.deepEqual(await ask({ S: chain }, { "S!A1": 5 }), { "S!B1": 10, "S!C1": 11, "S!D1": "11!", "S!E1": "11!" });
assert.deepEqual(await ask({ S: chain }, { "S!A1": null }), { "S!B1": 0, "S!C1": 1, "S!D1": "1!", "S!E1": "1!" });
assert.deepEqual(await ask({ S: chain }, { "S!B1": 40 }), { "S!C1": 41, "S!D1": "41!", "S!E1": "41!" }, "a formula written over is gone");
assert.deepEqual(await ask({ S: chain }, { "S!A1": "x" }), { "S!B1": { error: "#VALUE!" }, "S!C1": { error: "#VALUE!" }, "S!D1": { error: "#VALUE!" }, "S!E1": { error: "#VALUE!" } });
assert.deepEqual(await ask({ S: chain }, { "S!H1": { f: "SUM(B1:C1)" } }), { "S!H1": 5 }, "a formula written has no result to be held to");
assert.deepEqual(await ask({ S: chain }, { "S!H1": { f: "ROMAN(B1)" } }), { "S!H1": "?ROMAN" });
assert.deepEqual(await ask({ S: chain }, { "S!H1": { f: "1+" } }), { "S!H1": "?text" });
// a result that is not what its formula says of the file's own values: Gallery and Excel do not agree, or Excel has not calculated it
assert.deepEqual(await ask({ S: { ...chain, C1: { f: "B1+1", v: 4 } } }, { "S!A1": 5 }), { "S!B1": 10, "S!C1": "?differs", "S!D1": "?differs", "S!E1": "?reads" });
assert.deepEqual(await ask({ S: { ...chain, C1: { f: "B1+1", v: 3.00000000000001 } } }, { "S!A1": 5 }), { "S!B1": 10, "S!C1": "?differs", "S!D1": "?differs", "S!E1": "?reads" }, "15 digits");
assert.deepEqual(await ask({ S: { ...chain, C1: { f: "B1+1" } } }, { "S!A1": 5 }), { "S!B1": 10, "S!C1": "?none", "S!D1": "?reads", "S!E1": "?reads" }, "no result");
// one that is not known is not in the way of one that does not use it
assert.deepEqual(await ask({ S: { A1: 1, B1: { f: "ROMAN(A1)", v: "I" }, C1: { f: "IF(A1>1,A1,B1)", v: "I" }, D1: { f: "IFERROR(B1,9)", v: "I" } } }, { "S!A1": 5 }), { "S!B1": "?ROMAN", "S!C1": 5, "S!D1": "?reads" });
// circles, a cell of itself, a long chain (no recursion)
{
  const circle = await ask({ S: { A1: 1, B1: { f: "A1+C1", v: 0 }, C1: { f: "B1", v: 0 }, D1: { f: "C1+1", v: 1 }, E1: { f: "A1+E1", v: 0 }, F1: { f: "A1*3", v: 3 } } }, { "S!A1": 2 });
  assert.deepEqual(Object.entries(circle).filter(([, value]) => !String(value).startsWith("?")), [["S!F1", 6]]);
  assert.equal(Object.keys(circle).length, 5);
  const long = { A1: 1 };
  for (let row = 2; row <= 20_000; row += 1) long[`A${row}`] = { f: `A${row - 1}+1`, v: row };
  const got = await ask({ S: long }, { "S!A1": 11 });
  assert.equal(Object.keys(got).length, 19_999);
  assert.equal(got["S!A20000"], 20_010);
}
// what changes by itself: never touched by another cell's change, and nothing that reads it is known
assert.deepEqual(await ask({ S: { A1: 1, B1: { f: "NOW()", v: 46000 }, C1: { f: "B1+A1", v: 46001 }, D1: { f: "A1+1", v: 2 }, E1: { f: "INT(B1)", v: 46000 } } }, { "S!A1": 2 }), { "S!C1": "?volatile", "S!D1": 3 });
assert.deepEqual(await ask({ S: { A1: 1 } }, { "S!B1": { f: "TODAY()+A1" } }), { "S!B1": "?volatile" });
assert.deepEqual(await ask({ S: { A1: 1, B1: { f: "SHEETS()", v: 1 }, C1: { f: "B1+A1", v: 2 } } }, { "S!A1": 2 }), { "S!C1": "?volatile" }, "a sheet may have been put in since");
// what may read any cell is not known after any change
assert.deepEqual(await ask({ S: { A1: 1, B1: { f: 'INDIRECT("Z9")', v: 0 }, C1: { f: "B1+1", v: 1 }, Z9: 1 } }, { "S!A1": 2 }), { "S!B1": "?function", "S!C1": "?reads" });
{
  // arrays: their cells, what reads them, and one that spills
  const base = fs.readFileSync(path.join(EDIT, "base.xlsx"));
  const got = await ask(base, { "销售!C2": 9 });
  assert.deepEqual(["J2", "J3", "J4", "K2", "K3", "K4"].map((ref) => got[`销售!${ref}`]), Array(6).fill("?array"));
  assert.equal(got["销售!E2"], 22.5, "a shared formula's cell");
  assert.deepEqual([got["销售!I2"], got["销售!Q2"], got["填报!D2"], got["透视!H2"]], [10, 135, 18, 1088.5]);
  assert.equal(got["销售!P2"], 1196.25, "through a name");
  assert.equal(got["销售!R2"], "华东-9");
  assert.deepEqual([got["销售!C12"], got["销售!E12"]], [117, 916.5], "a table's row of totals, one of its rows hidden");
  assert.ok(["R5", "R6"].every((ref) => String(got[`销售!${ref}`]).startsWith("?")), JSON.stringify(got));
  assert.equal(got["销售!I3"], undefined, "what does not read it is not said");
}
// a workbook that is to be calculated on opening, as displayed, or whose sheet asks: no result is trusted
for (const spoil of [(book) => ({ ...book, fullCalc: true }), (book) => ({ ...book, calc: { ...book.calc, asShown: true } })]) assert.deepEqual(await ask({ S: chain }, { "S!A1": 5 }, { spoil }), { "S!B1": "?workbook", "S!C1": "?workbook", "S!D1": "?workbook", "S!E1": "?workbook" });
{
  const got = await ask({ S: chain }, { "S!A1": 5 }, { spoil: (book) => ({ ...book, sheets: book.sheets.map((sheet) => ({ ...sheet, fullCalc: true })) }) });
  assert.ok(Object.values(got).every((value) => String(value).startsWith("?")), JSON.stringify(got));
}
// another sheet's cell, whose sheet was not read: said, and asked for
assert.deepEqual(await ask({ S: { A1: 1, B1: { f: "A1+T!A1", v: 3 }, C1: { f: "A1+1", v: 2 } }, T: { A1: 2 } }, { "S!A1": 5 }, { spoil: (book) => ({ ...book, sheets: book.sheets.map((sheet, i) => (i ? { ...sheet, store: null } : sheet)) }) }), { "S!B1": "?unread", "S!C1": 6, needs: [1] });
// (a formula of the change itself that reads one: asked for too)
assert.deepEqual(await ask({ S: { A1: 1 }, T: { A1: 2 } }, { "S!B1": { f: "T!A1*2" } }, { spoil: (book) => ({ ...book, sheets: book.sheets.map((sheet, i) => (i ? { ...sheet, store: null } : sheet)) }) }), { "S!B1": "?unread", needs: [1] });
// one with an array on it that may grow: asked for too, and until it is read what reads any cell the array might take is not known
{
  const book = await openWorkbook(fs.readFileSync(path.join(EDIT, "base.xlsx")));
  const at = book.sheets.findIndex(({ name }) => name === "销售");
  const other = book.sheets.findIndex(({ name }) => name === "模型");
  const unread = { ...book, sheets: book.sheets.map((sheet, i) => (i === at ? { ...sheet, store: null } : sheet)) };
  const got = await calculate({ book: unread, changed: [{ sheet: at, row: 1, col: 2, value: 9 }], ...never });
  assert.deepEqual(got.needs, [at]);
  assert.ok(got.values.every(({ sheet }) => sheet === other) && got.unknown.some(({ sheet, row, col }) => sheet === at && row === 1 && col === 10), JSON.stringify(got.unknown.slice(0, 9)));
}
assert.deepEqual(await ask({ S: { A1: 1, B1: { f: "SUM(T!A1:A9,A1)", v: 3 } }, T: { A1: 2, A2: { f: "S!A1", v: 1 } } }, { "S!A1": 5 }), { "S!B1": "?differs", "T!A2": 5 });
// a formula written over the anchor of a shared one leaves the others what they were
{
  const shared = { A1: 1, A2: 2, A3: 3, B1: { shared: 0, ref: "B1:B3", f: "A1*10", v: 10 }, B2: { shared: 0, v: 20 }, B3: { shared: 0, v: 30 } };
  const book = await openWorkbook(workbookOf({ S: shared }));
  const first = await calculate({ book, changed: listed(book, [["S!B1", { f: "A1*100" }]]), ...never });
  assert.deepEqual(first.values.map(({ row, value }) => [row, value]), [[0, 100]]);
  const second = await calculate({ book: { ...book, depends: first.depends }, changed: listed(book, [["S!A2", 5]]), ...never });
  assert.deepEqual(second.values.map(({ row, col, value }) => [row, col, value]), [[1, 1, 50]]);
}
// the time: what is not worked out when it is over is not known, and others have their turn meanwhile
{
  let clock = 0;
  let turns = 0;
  const got = await ask({ S: chain }, { "S!A1": 5 }, { more: { now: () => (clock += 5), pause: async () => (turns += 1), most: 0 } });
  assert.deepEqual(got, { "S!B1": "?time", "S!C1": "?time", "S!D1": "?time", "S!E1": "?time" });
  const slow = {};
  for (let row = 1; row <= 400; row += 1) slow[`B${row}`] = { f: `$A$1+${row}`, v: 1 + row };
  await ask({ S: { A1: 1, ...slow } }, { "S!A1": 5 }, { more: { now: () => (clock += 3), pause: async () => (turns += 1), most: 1e9 } });
  assert.ok(turns > 5, `${turns} turns given`);
}
// …before a formula is worked out too: many of them on one cell are found, put in order and made ready a stretch at a time
{
  const count = 40_000;
  const book = await openWorkbook(heavy("f10kall", count).bytes);
  const { index } = book.depends.parts[0];
  let [gone, most, turns] = [0, 0, 0];
  book.depends.parts[0].index = { ...index, readers: new Proxy(index.readers, { get: (list, at) => ((gone += 1), list[at]) }) };
  for (const search = book.depends.touched([[0, 0, 3, 0, 3]]); ; turns += 1) {
    const { done, value } = search.next();
    most = Math.max(most, gone);
    gone = 0;
    if (!done) continue;
    assert.equal(value.cells, count);
    break;
  }
  assert.ok(most <= 512, `one cell, ${count} formulas on it: ${most} of them gone over at a stretch`);
  book.depends.parts[0].index = index;
  const { store } = book.sheets[0];
  let [clocks, first] = [0, 0];
  book.sheets[0].store = { ...store, look: (...given) => ((first ||= clocks), store.look(...given)) };
  await calculate({ book, changed: [{ sheet: 0, row: 0, col: 3, value: 3 }], pause: () => null, now: () => ((clocks += 1), clocks), most: 1 });
  assert.ok(first === 0 && clocks - turns >= 10, `${clocks - turns} looks at the clock besides the search's ${turns}`);
}
// a column a formula reads whole is read before it is: the formula has its own time then for the working out
{
  const wide = {};
  for (let row = 1; row <= 200; row += 1) for (const letter of "ABCDE") wide[`${letter}${row}`] = 1;
  const slow = await openWorkbook(workbookOf({ S: { ...wide, G1: { f: "SUM(A:E)", v: 1000 } } }));
  let clock = 0;
  const { store } = slow.sheets[0];
  slow.sheets[0].store = { ...store, column: (...given) => ((clock += 60), store.column(...given)) };
  const got = await calculate({ book: slow, changed: [{ sheet: 0, row: 0, col: 0, value: 2 }], pause: () => null, now: () => clock, most: 1e9 });
  assert.deepEqual([got.unknown, got.values.map(({ value }) => value)], [[], [1001]], "five columns of 60 ms each and the sum of them");
}// once it is over no other formula is begun: the first to find it over is the last
{
  let clock = 0;
  const many = {};
  for (let col = 1; col <= 40; col += 1) many[`${lettersOf(col)}1`] = { f: `$A$1+${col}`, v: 1 + col };
  const got = await ask({ S: { A1: 1, ...many } }, { "S!A1": 5 }, { more: { now: () => (clock += 1000), most: 6500 } });
  const known = Object.values(got).filter((value) => typeof value === "number").length;
  assert.ok(known > 0 && known <= 4, `${known} worked out in a time for three`);
  assert.equal(Object.values(got).filter((value) => value === "?time").length, 40 - known);
}
// one formula has its time as well, looked at while it is at work, whatever that is: cells gone over, looked up one by one, an array, a
// long text, an argument worked out three times inside another that is; the small ones beside it are worked out all the same
{
  const list = Object.fromEntries(Array.from({ length: 5000 }, (_, row) => [`A${row + 1}`, row + 1]));
  const lookups = (deep) => (deep ? `_xlfn.XLOOKUP(${lookups(deep - 1)},A1:A3,A1:A3)` : "A1");
  const long = "甲".repeat(30_000);
  for (const [formula, value, more = {}] of [
    ["SUM(A1:A5000)", 12_502_500],
    ["COUNTIF(A1:A5000,1)", 1],
    ["MATCH(5000,A1:A5000,0)", 5000],
    ["SUMPRODUCT((A1:A5000=1)*A1:A5000)", 1],
    ["MEDIAN(A1:A5000)", 2500.5],
    ["COUNTBLANK(A1:A5000)", 0],
    ["COUNTIF(D1:D3,\"*乙\")+A1", 1, { D1: long, D2: long, D3: long }],
    [lookups(30), 1],
  ]) {
    let clock = 0;
    const got = await ask({ S: { ...list, B1: { f: formula, v: value }, C1: { f: "A1+1", v: 2 }, ...more } }, { "S!A1": 2 }, { more: { now: () => (clock += 100), most: 1e9 } });
    assert.deepEqual(got, { "S!B1": "?time", "S!C1": 3 }, formula);
  }
}
// ---------- letters of any kind ----------
{
  // the same as trying every way there is, which only short ones let one do
  const held = (asked, text) => (asked === "" ? text === "" : asked[0] === "*" ? held(asked.slice(1), text) || (text !== "" && held(asked, text.slice(1))) : text !== "" && (asked[0] === "?" || asked[0] === text[0]) && held(asked.slice(1), text.slice(1)));
  const next = random(20261227);
  const some = (from, most) => Array.from({ length: Math.floor(next() * (most + 1)) }, () => from[Math.floor(next() * from.length)]).join("");
  let met = 0;
  for (let i = 0; i < 40_000; i += 1) {
    const [asked, text] = [some("ab**?", 7), some("aab", 9)];
    const [got, wanted] = [pattern(asked)(text), held(asked, text)];
    assert.equal(got, wanted, `${asked} of ${text}`);
    met += wanted;
  }
  assert.ok(met > 5_000 && met < 35_000, `${met} met`);
  assert.equal(pattern("a~*b?")("A*Bc"), true);
  assert.equal(pattern("a~*b?")("axbc"), false);
  assert.throws(() => pattern("caf?*")("cafe\u0301"), (thrown) => thrown.unknown === "characters");
  assert.throws(() => pattern("*Ä*")("xäx"), (thrown) => thrown.unknown === "characters");
  // many of them in a long text: gone through once, not once for every way to share it out
  assert.equal(pattern(`${"*a".repeat(120)}*b`, true)("a".repeat(32_767)), false);
  const words = "a".repeat(200);
  assert.deepEqual(await ask({ S: { A1: words, B1: "x", C1: { f: 'COUNTIF(A1:B1,"*a*a*a*a*a*a*a*b")', v: 0 } } }, { "S!B1": `${words}b` }), { "S!C1": 1 });
}
// ---------- SUMPRODUCT over whole columns, and what in it is a list ----------
{
  const cells = { A1: 1, A2: 2, A3: 1, B1: 10, B2: 20, B3: 30 };
  const one = async (f, v, changed) => (await ask({ S: { ...cells, D1: { f, v } } }, changed))["S!D1"];
  assert.equal(await one("SUMPRODUCT((A:A=1)*B:B)", 40, { "S!A2": 1 }), 60);
  assert.equal(await one("SUMPRODUCT((A:A=1)*(B:B>5)*B:B)", 40, { "S!B9": 7, "S!A9": 1 }), 47);
  // a row past the cells adds something here: every one of them is counted
  assert.equal(await one('SUMPRODUCT((A:A="")*1)', 1_048_573, { "S!A7": 5 }), 1_048_572);
  assert.equal(await one("SUMPRODUCT(1/A:A)", { error: "#DIV/0!" }, { "S!A2": 1 }), undefined);
  // the rows of several cells are a list there; the first of them is not what Excel takes
  for (const f of ["SUMPRODUCT((A1:A3=1)*ROW(A1:A3))", "SUMPRODUCT(ROW(A1:A3)*A1:A3)"]) assert.equal(await one(f, f.includes("=1") ? 4 : 8, { "S!A2": 1 }), "?array", f);
  assert.equal(await one("SUMPRODUCT((A1:A3=1)*ROW(A2))", 4, { "S!A2": 1 }), 6);
}
// ---------- texts too long to be made ----------
assert.deepEqual(await ask({ S: { A1: "甲".repeat(32_000), B1: "乙", C1: { f: 'SUBSTITUTE(A1,"甲",B1)', v: "乙".repeat(32_000) }, D1: { f: "_xlfn.CONCAT(A1,B1)", v: `${"甲".repeat(32_000)}乙` }, E1: { f: '_xlfn.TEXTJOIN(B1,TRUE,A1,"丙")', v: `${"甲".repeat(32_000)}乙丙` } } }, { "S!B1": "乙".repeat(32_000) }), { "S!C1": "?long", "S!D1": "?long", "S!E1": "?long" });
// a change that touches more than is gone over: nothing is said
{
  const cells = Array.from({ length: 21 }, (_, col) => `<c r="${lettersOf(col + 1)}1"><f t="shared" ref="${lettersOf(col + 1)}1:${lettersOf(col + 1)}100000" si="${col}">$A$1</f><v>1</v></c>`).join("");
  const rows = Array.from({ length: 99_999 }, (_, row) => `<row r="${row + 2}">${Array.from({ length: 21 }, (_, col) => `<c r="${lettersOf(col + 1)}${row + 2}"><f t="shared" si="${col}"/><v>1</v></c>`).join("")}</row>`);
  const big = zipBuffer(bookParts({ sheets: [{ name: "S", xml: ws(`<row r="1"><c r="A1"><v>1</v></c>${cells}</row>${rows.join("")}`) }] }));
  assert.deepEqual(await ask(big, { "S!A1": 5 }), { refused: "many" });
}

console.log(`Checked the calculator against Excel: ${counts.same + counts.unknown} formulas, ${counts.same} calculated and every one Excel's, ${counts.unknown} not known; ${books.length} workbooks changed ${books.reduce((sum, { changes }) => sum + changes.length, 0)} times and ${edited} edits of base.xlsx, ${changedTally.changed} new results right, ${changedTally.unknown} not known, none missed. ${tally.books} random workbooks changed ${tally.changes} times against a calculation from nothing: ${tally.said} results, ${tally.unknown} not known, ${tally.left} left as they were, none missed. Circles, what changes by itself, arrays, results that differ or are missing, sheets not read, the time and too many.`);

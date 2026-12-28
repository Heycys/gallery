import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { calculate } from "../../src/formats/xlsx/formula/index.mjs";
import { less, over, plus, rootOf, times } from "../../src/formats/xlsx/formula/arithmetic.mjs";
import { addressOf, lettersOf } from "../../src/formats/xlsx/index.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { random, workbookOf } from "../fixtures/xlsx/edit/calculations.mjs";
import { check } from "../fixtures/xlsx/edit/more-functions.mjs";
import { openWorkbook } from "../fixtures/xlsx/edit/calculator.mjs";

// The functions of src/formats/xlsx/formula/functions-more.mjs (docs/folders.md "Excel workbooks", "Its formulas") held to Excel: the
// formulas of ./fixtures/xlsx/edit/more-functions.mjs, as they stand and after each change, with the results a copy of Excel gave. Not
// one may be another. Then by hand what these functions say they do not know, the subtotals that come and go in what a SUBTOTAL goes
// over, the time they may take, and the arithmetic that rounds twice, held to exact numbers.

const FEW = 12; // of the wrong ones, how many are printed
const { groups } = JSON.parse(fs.readFileSync(path.join(projectRoot, "tests", "fixtures", "xlsx", "edit", "answers", "more-functions.json"), "utf8"));

// ---------- what Excel said ----------
const all = await check(groups);
assert.deepEqual(all.wrong.slice(0, FEW), [], `${all.wrong.length} results are not Excel's`);
assert.ok(all.written.same >= 5_300, `${all.written.same} calculated: ${JSON.stringify(all.why)}`);
assert.ok(all.changed.changed >= 2_800 && all.changed.missed === 0, JSON.stringify(all.changed));
// each of them is calculated in a good part of its cases, not refused through and through
{
  const name = /^(?:_xlfn\.)?([A-Z.]+)\(/;
  const names = [...new Set(groups.flatMap(({ cases }) => cases.map(([formula]) => name.exec(formula)?.[1])))].filter((each) => /^(?:MAXIFS|MINIFS|SUBTOTAL|TEXT|WORKDAY|NETWORKDAYS|WEEKNUM|ISOWEEKNUM|DATEDIF|RANK|RANK\.EQ|STDEV|STDEVP|STDEV\.[SP]|VAR|VARP|VAR\.[SP]|XMATCH|SEARCH|TIME|HOUR|MINUTE|SECOND|CEILING|FLOOR|CEILING\.MATH|FLOOR\.MATH|MROUND|PMT|NPV)$/.test(each));
  assert.equal(names.length, 32);
  for (const each of names) {
    const own = groups.map((group) => ({ ...group, cases: group.cases.filter(([formula]) => name.exec(formula)?.[1] === each), changes: [] })).filter(({ cases }) => cases.length);
    const { written } = await check(own);
    assert.ok(written.same >= 25 && written.same >= written.unknown, `${each}: ${JSON.stringify(written)}`);
  }
}
// the workbook as people make them: every formula of it is worked out, after every change
{
  const [desk] = groups.filter(({ cases }) => cases.length === 0);
  const { changed } = await check([desk]);
  assert.ok(changed.changed >= 65 && changed.unknown === 0, JSON.stringify(changed));
}

// ---------- by hand ----------
const at = (row, col) => `${lettersOf(col)}${row + 1}`;
/** What a change to a workbook makes: { "S!A1": value, or "?" and why }. */
async function ask(sheets, changed, { spoil = (book) => book, now = () => 0, ...more } = {}) {
  const book = spoil(await openWorkbook(workbookOf(sheets, more)));
  const place = (ref) => ({ sheet: book.sheets.findIndex(({ name }) => name === ref.split("!")[0]), ...addressOf(ref.split("!")[1]) });
  const got = await calculate({ book, changed: Object.entries(changed).map(([ref, value]) => ({ ...place(ref), ...(value?.f === undefined ? { value } : { formula: value.f }) })), pause: () => null, now, most: 1e9 });
  const named = ({ sheet, row, col }) => `${book.sheets[sheet].name}!${at(row, col)}`;
  return Object.fromEntries([...got.values.map((each) => [named(each), each.value]), ...got.unknown.map((each) => [named(each), `?${each.why}`])]);
}
/** The one formula `f` over `cells`, written anew into Z1. */
const one = async (f, cells = {}, more = {}) => (await ask({ S: { A1: 1, ...cells } }, { "S!Z1": { f } }, more))["S!Z1"];

// a cell that becomes a subtotal is passed over from then on, one that is none any more counts
{
  const S = { A1: 1, A2: 2, A3: 3, A4: { f: "SUBTOTAL(9,A1:A2)", v: 3 }, B1: { f: "SUBTOTAL(9,A1:A4)", v: 6 }, B2: { f: "SUBTOTAL(103,A1:A4)", v: 3 } };
  assert.deepEqual(await ask({ S }, { "S!A3": { f: "SUBTOTAL(9,A1:A2)" } }), { "S!A3": 3, "S!B1": 3, "S!B2": 2 });
  assert.deepEqual(await ask({ S }, { "S!A4": 10 }), { "S!B1": 16, "S!B2": 4 });
  assert.deepEqual(await ask({ S }, { "S!A4": { f: "SUM(A1:A2)*1" } }), { "S!A4": 3, "S!B1": 9, "S!B2": 4 });
  assert.deepEqual(await ask({ S }, { "S!A1": 5 }), { "S!A4": 7, "S!B1": 10 });
}
// rows hidden: by hand and by a filter look alike here, so that SUBTOTAL(9 …) does not know, unless nothing stands in them
{
  const S = { A1: 1, A2: 2, B3: 3, A4: 4, C1: { f: "SUBTOTAL(9,A1:A4)", v: 7 }, C2: { f: "SUBTOTAL(109,A1:A4)", v: 5 }, C3: { f: "SUBTOTAL(9,A3:A4)", v: 4 } };
  for (const hides of [' hidden="1"', ' hidden="true"', ' ht="0" customHeight="1"']) assert.deepEqual(await ask({ S }, { "S!A4": 10 }, { rows: { S: { 2: hides, 3: hides } } }), { "S!C1": "?hidden", "S!C2": 11, "S!C3": 10 }, hides);
  for (const shows of [' hidden="0"', ' ht="0"', ' ht="15" customHeight="1"', ' customHeight="1"']) assert.deepEqual(await ask({ S: { ...S, C2: { f: "SUBTOTAL(109,A1:A4)", v: 7 } } }, { "S!A4": 10 }, { rows: { S: { 2: shows } } }), { "S!C1": 13, "S!C2": 13, "S!C3": 10 }, shows);
}
// what is not known, and why
for (const [f, why, cells] of [
  ["PMT(0.4,12,1000)", "rate"], ["PMT(1E-14,12,1000)", "rate"], ["NPV(-1.5,A1:A2)", "rate"], ["WEEKNUM(45000,-1)", "arguments"], ["WEEKNUM(45000,59)", "arguments"], ['DATEDIF(1000,2000,"yd")', "arguments"], ['DATEDIF(30,2000,"md")', "1900"],
  ["SECOND(0.5/86400)", "digits"], ['TEXT(0.5/86400,"hh:mm:ss")', "digits"], ['TEXT(A1,"mmm")', "pattern"], ['TEXT(A1,"General")', "pattern"], ['TEXT(A1,"[Red]0")', "pattern"], ['TEXT(A1,"h:mm AM/PM")', "pattern"], ['TEXT(-1,"[h]:mm")', "large"],
  ["_xlfn.XMATCH(1,A1:A3,0,2)", "arguments"], ["_xlfn.XMATCH(2,A1:A3,1)", "order", { A2: "x" }], ["_xlfn.XMATCH(A9,A1:A3)", "blank"], ["MROUND(7.3,IF(TRUE,))", "arguments"], ["EDATE(45000,)", "arguments"], ['WORKDAY("45000",5)', "text"], ["WORKDAY(45000,5,A1:A3)", "holiday", { A2: "x" }],
  ["HOUR(A1:A2)", "array"], ["SEARCH({1,2},A1)", "array"], ["SUBTOTAL(9,A1:A2,{1,2})", "array"],
]) assert.equal(await one(f, cells), `?${why}`, f);
// a workbook that counts its days from 1904: what is written of a day, and what hour it is, is not known; of a number it is
{
  const spoil = (book) => Object.assign(book, { date1904: true });
  for (const f of ['TEXT(100,"yyyy-mm-dd")', "HOUR(0.3)", "SECOND(0.3)"]) assert.equal(await one(f, {}, { spoil }), "?1904", f);
  assert.equal(await one('TEXT(100,"0.0")', {}, { spoil }), "100.0");
}
// their time runs out as anyone's does
{
  const list = Object.fromEntries(Array.from({ length: 30_000 }, (_, i) => [`D${i + 1}`, i % 7]));
  for (const f of ["SUBTOTAL(9,D1:D30000)", "STDEV(D1:D30000)", "RANK(3,D1:D30000)", "_xlfn.XMATCH(9,D1:D30000)", '_xlfn.MAXIFS(D1:D30000,D1:D30000,">2")', "NPV(0.01,D1:D30000)", "WORKDAY(45000,5,D1:D30000)"]) {
    let clock = 0;
    assert.equal(await one(f, list, { now: () => (clock += 400) }), "?time", f);
  }
}

// ---------- the arithmetic that rounds twice ----------
{
  // a double as a fraction of whole numbers, and such a fraction as a double by way of 64 places
  const bits = new DataView(new ArrayBuffer(8));
  const exact = (value) => {
    bits.setFloat64(0, value);
    const said = bits.getBigUint64(0);
    const exponent = Number((said >> 52n) & 0x7ffn) - 1075;
    const whole = ((said & 0xfffffffffffffn) | (1n << 52n)) * (value < 0 ? -1n : 1n);
    return exponent < 0 ? [whole, 1n << BigInt(-exponent)] : [whole << BigInt(exponent), 1n];
  };
  const cut = (number, exponent, rest, places) => {
    const drop = number.toString(2).length - places;
    if (drop <= 0) return [number, exponent, rest];
    const [half, low] = [1n << BigInt(drop - 1), number & ((1n << BigInt(drop)) - 1n)];
    const kept = number >> BigInt(drop);
    return [low > half || (low === half && (rest || (kept & 1n))) ? kept + 1n : kept, exponent + drop, false];
  };
  const twice = ([over, under]) => {
    if (over === 0n) return 0;
    const size = over < 0n ? -over : over;
    const by = Math.max(0, 130 - size.toString(2).length + under.toString(2).length);
    const long = cut((size << BigInt(by)) / under, -by, (size << BigInt(by)) % under !== 0n, 64);
    const [number, exponent] = cut(...long, 53);
    return Number(number) * 2 ** exponent * (over < 0n ? -1 : 1);
  };
  const next = random(7);
  const pick = () => (next() - 0.4) * 10 ** Math.floor(next() * 12 - 4);
  let moved = 0;
  for (let i = 0; i < 30_000; i += 1) {
    const [a, b] = [pick(), i % 3 ? pick() : Math.round(pick() * 100) / 100 || 1];
    const [[n, d], [m, e]] = [exact(a), exact(b)];
    for (const [got, said, plain] of [[times(a, b), twice([n * m, d * e]), a * b], [over(a, b), twice(m < 0n ? [-n * e, d * -m] : [n * e, d * m]), a / b], [plus(a, b), twice([n * e + m * d, d * e]), a + b], [less(a, b), twice([n * e - m * d, d * e]), a - b]]) {
      assert.equal(got, said, `${a} and ${b}`);
      if (got !== plain) moved += 1;
    }
  }
  assert.ok(moved > 10, `${moved} of them are another number than rounded once`);
  assert.equal(rootOf(2), Math.SQRT2);
  assert.equal(rootOf(0.09), 0.3);
}

console.log(`Checked the calculator's further functions against Excel: ${all.written.same + all.written.unknown} formulas, ${all.written.same} calculated and every one Excel's, ${all.written.unknown} not known; ${groups.reduce((sum, { changes }) => sum + changes.length, 0)} changes, ${all.changed.changed} new results right, ${all.changed.unknown} not known, none missed`);

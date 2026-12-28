import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { anewOf, givenOf, openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { claims } from "../fixtures/xlsx/edit/together.mjs";
import { entriesOf } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { sheetText } from "../../src/formats/xlsx/formula/typed.mjs";
import { SHEET_COLORS } from "../../src/shared/sheet-colors.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// The kinds of edits of a workbook with each other (docs/folders.md "Editing a workbook"; each alone: sheet-formulas, sheet-rules, sheet-looks,
// sheet-add), through the real workers and the real disk write, after each step what a server that reads the file anew gives:
//   - a formula in a cell with a rule: judged by its result; one with no result written and said; a rule that warns; a filled area of them;
//   - a look on a formula with no result, a number format over the one a formula brought, the look a formula finds in its cell;
//   - a sheet not in the file yet named by a formula that is asked about, copied, and written after it;
//   - another program's write in that row: said before the rule, and the rule once the reader's words are to stand;
//   - a command's several at once ("several"): all of them, or the bytes there were, however large the workbook; none from a page; each of
//     the file the one before it left, so nothing written over what another program saved in between (an older copy of its own); what stands
//     said where they cannot be taken back;
//   - all of them at random (a colour, a place, a column's width, a copied cell with its look and a sheet called another name too, asked for
//     by the name it had now and then, as a page does that has not heard), each step back to the very first bytes and on again; and once
//     more with another program writing the file every few steps: nothing kept of the workbook before is of the one there is.

const several = (at, ops, more = { current: true }) => at.sheets.edit("doc", { kind: "several", ops, ...more });
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-together-")));
let folders = 0;
const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, options);
const sheet = "报销";
const look = (at, addresses, change) => at.sheets.edit("doc", { kind: "look", sheet, version: at.sheets.version("doc"), view: "one", cells: addresses.map(placeOf), look: change });
const add = (at, name) => at.sheets.edit("doc", { kind: "add-sheet", name, view: "one" });
const written = async (promise, about = "") => {
  const answer = await promise;
  assert.equal(answer.ok, true, `${about} ${answer.reason} ${answer.message}`);
  return answer;
};
const cellOf = async (at, address, name = sheet) => {
  const index = (await at.sheets.page("doc")).book.sheets.findIndex((each) => each.name === name);
  const { r, c } = placeOf(address);
  return (await at.window(index)).rows.find((each) => each.r === r)?.cells.find((each) => each.c === c) ?? null;
};
const shown = async (at, address, name) => (await cellOf(at, address, name))?.t ?? null;
const xmlOf = async (at, address, part = 1) => new RegExp(`<c r="${address}"(?:[^>]*/>|[^>]*>.*?</c>)`).exec(await (await entriesOf(await at.bytes())).get(`xl/worksheets/sheet${part}.xml`).text())?.[0] ?? "";
/** What a page is given is what a server gives that reads the file now (how far a sheet goes: as far, or further). */
async function same(at, about) {
  const count = (await at.sheets.page("doc")).book.sheets.length;
  const [live, anew] = [await givenOf(at.sheets, count), anewOf(at)];
  const fresh = await givenOf(anew, count);
  anew.close();
  for (const [index, there] of fresh.entries()) {
    const { extent, rows, ...rest } = live[index];
    const { extent: far, rows: its, ...said } = there;
    assert.ok(extent.rows >= far.rows && extent.cols >= far.cols, about);
    assert.deepEqual({ rows: rows.filter(({ r, cells }) => r < far.rows || cells.length), ...rest }, { rows: its, ...said }, about);
  }
}

// ---------- a command's several at once ----------
{
  const at = await desk(claims());
  const first = await at.bytes();
  const slant = { kind: "look", sheet, looks: [{ area: [0, 0, 0, 3], look: { italic: true } }] };
  const right = { kind: "cells", cells: [{ sheet: "小结", r: 0, c: 0, text: "=报销!B2*2" }, { sheet, r: 1, c: 1, text: "120" }] };
  const wrong = { kind: "cells", cells: [{ sheet, r: 1, c: 1, text: "=SUMM(1)" }] };
  for (const [ops, more] of [[[slant], {}], [[slant], { current: false }], [[], undefined], [[{ kind: "rename-sheet", sheet, name: "x" }], undefined], [[{ kind: "several", ops: [slant] }], undefined], [[null], undefined]]) {
    const answer = await several(at, ops, more);
    assert.deepEqual([answer.ok, answer.reason], [false, "body"], JSON.stringify([ops, more]));
  }
  const refusal = await several(at, [{ kind: "add-sheet", name: "小结" }, slant, { kind: "widths", sheet, columns: [{ c: 0, characters: 30 }] }, wrong, right]);
  assert.deepEqual([refusal.ok, refusal.reason, refusal.at, refusal.stands], [false, "formula", 3, undefined], refusal.message);
  assert.ok(first.equals(await at.bytes()), "three written, and taken back to the bytes there were");
  await same(at, "taken back");
  const all = await written(several(at, [{ kind: "add-sheet", name: "小结" }, slant, right, { kind: "widths", sheet: "小结", columns: [{ c: 0, characters: 20 }, { c: 1, fit: true }] }]), "all of them");
  assert.deepEqual([all.answers.length, all.version, await shown(at, "A1", "小结"), (await cellOf(at, "A1")).i], [4, at.sheets.version("doc"), "240", 1]);
  assert.deepEqual(all.answers[3].columns, [{ c: 0, characters: 20 }, { c: 1, characters: null }]);
  await same(at, "all of them");
  const now = await at.bytes();
  assert.deepEqual([(await several(at, [slant])).same, now.equals(await at.bytes())], [true, true], "so already: not a byte");
  for (const { back } of all.answers.toReversed()) await written(at.step(back), "each has its step");
  assert.ok(first.equals(await at.bytes()), "and back again");
  // Another program between two of them: the second is not written over what it saved, right as it is; that stays, and how many of theirs may.
  const between = async () => {
    at.hooks.written = null; // (once)
    const other = anewOf(at, { write: at.write });
    await other.page("doc", { view: "two" });
    await written(other.edit("doc", { kind: "cells", current: true, cells: [{ sheet, r: 1, c: 1, text: "77" }] }), "another program's");
    other.close();
  };
  at.hooks.written = between;
  const change = { kind: "cells", cells: [{ sheet, r: 1, c: 1, text: "120" }] };
  const stood = await several(at, [slant, change]);
  await at.sheets.noticed("doc");
  assert.deepEqual([stood.ok, stood.reason, stood.at, stood.stands, stood.between, await shown(at, "B2"), (await cellOf(at, "A1")).i], [false, "between", 1, undefined, 1, "1900/3/17", 1], JSON.stringify(stood));
  assert.match(stood.message, /^写到一半时别的程序也存了这个文件/);
  await same(at, "another program's");
  at.sheets.close();

  // One that had the file open saves its copy of before over the first of them: nothing of theirs is in the file, and nothing is said to be.
  const again = await desk(claims());
  const saves = (bytes) => async () => {
    again.hooks.written = null;
    await fs.writeFile(again.file, bytes);
  };
  again.hooks.written = saves(first);
  const over = await several(again, [slant, change]);
  assert.deepEqual([over.ok, over.reason, over.at, over.stands, over.between, first.equals(await again.bytes())], [false, "between", 1, undefined, undefined, true], JSON.stringify(over));
  // (a copy with a change of its own in it: whether theirs are in it nobody knows)
  const other = await desk(claims());
  await written(other.type(sheet, { A9: "别的" }));
  const theirs = await other.bytes();
  other.sheets.close();
  again.hooks.written = saves(theirs);
  const lost = await several(again, [slant, { kind: "widths", sheet, columns: [{ c: 0, characters: 30 }] }, change]);
  assert.deepEqual([lost.ok, lost.reason, lost.at, lost.stands, lost.between, theirs.equals(await again.bytes())], [false, "between", 1, undefined, 1, true], JSON.stringify(lost));
  await same(again, "an older copy");
  // Another program holds the file from the second of them on: the first stays, and is said to.
  await fs.writeFile(again.file, first);
  await again.sheets.noticed("doc");
  let writes = 0;
  again.hooks.write = () => {
    writes += 1;
    if (writes > 1) throw Object.assign(new Error("held"), { code: "HELD" });
  };
  const held = await several(again, [slant, change]);
  again.hooks.write = null;
  assert.deepEqual([held.ok, held.reason, held.at, held.stands, held.between, (await cellOf(again, "A1")).i, await shown(again, "B2")], [false, "open", 1, 1, undefined, 1, "2026/12/1"], JSON.stringify(held));
  await same(again, "held");
  again.sheets.close();

  // A workbook larger than what the undo steps may hold: its edits taken back as surely, and the steps within that once all are done.
  const most = Math.round(first.length * 1.5);
  const large = await desk(claims(), { kept: { stepBytes: most } });
  const turned = await several(large, [{ kind: "add-sheet", name: "小结" }, slant, { kind: "widths", sheet, columns: [{ c: 0, characters: 30 }] }, wrong]);
  assert.deepEqual([turned.reason, turned.at, turned.stands, first.equals(await large.bytes())], ["formula", 3, undefined, true], JSON.stringify(turned));
  await large.window(0);
  const before = large.sheets.held();
  const kept = await written(several(large, [slant, { kind: "widths", sheet, columns: [{ c: 0, characters: 30 }] }, change]), "a large one");
  assert.ok(large.sheets.held() - before <= most + 2048, `no more held than may be: ${large.sheets.held() - before} of ${most}`);
  for (const { back } of kept.answers.toReversed()) await written(large.step(back), "the file's own bytes let go of first: each still has its step");
  assert.deepEqual([await shown(large, "B2"), (await cellOf(large, "A1")).i ?? null], ["2026/12/1", null]);
  await same(large, "a large one");
  large.sheets.close();
}

// ---------- a formula and its cell's rule ----------
{
  const at = await desk(claims());
  const refuses = async (words, message, result) => {
    const answer = await at.type(sheet, words);
    assert.deepEqual([answer.ok, answer.reason], [false, "rule"], JSON.stringify(words));
    assert.match(answer.cells[0].message, message);
    assert.equal(answer.cells[0].result, result, "what it comes to, as its cell would show it");
    return answer;
  };
  await refuses({ D3: "=D2*100" }, /^只能填 1 到 5000 的数$/, "10,000.00");
  await refuses({ C3: '="飞"&"机"' }, /^只能填清单里有的：交通/, "飞机");
  await refuses({ D3: "=1/0" }, /1 到 5000/, "#DIV/0!");
  await refuses({ D3: "=A2" }, /1 到 5000/, "张敏");
  assert.equal((await written(at.type(sheet, { D3: "=D2*2", C3: '="交"&"通"' }))).unchecked, undefined, "one that stands: written, nothing to say");
  assert.deepEqual([await shown(at, "D3"), await shown(at, "C3"), await shown(at, "H2")], ["200.00", "交通", "690"]);
  // no result: written, and said why it was not judged
  const unsure = await written(at.type(sheet, { D4: '=INDIRECT("D2")', C4: '=INDIRECT("C2")' }));
  assert.deepEqual(unsure.unchecked, { count: 2, cells: [{ sheet: 0, r: 3, c: 2, waits: true }, { sheet: 0, r: 3, c: 3, waits: true }].sort((a, b) => b.c - a.c) });
  assert.deepEqual([(await cellOf(at, "D4")).s, (await cellOf(at, "H2")).s], ["uncalculated", "uncalculated"]);
  // a rule nobody judges: that is why, whatever the formula
  assert.deepEqual((await written(at.type(sheet, { F2: '=INDIRECT("A2")' }))).unchecked.cells, [{ sheet: 0, r: 1, c: 5, waits: false }].map(({ waits: _, ...cell }) => cell));
  // a limit that stands in a formula that has none now: not judged either, and not for want of this one's result
  assert.deepEqual((await written(at.type(sheet, { G2: "=5+5" }))).unchecked.cells, [{ sheet: 0, r: 1, c: 6 }]);
  // one that warns: asked, then written
  const asked = await refuses({ E3: '=IF(D3>100,"也许","是")' }, /是、否/, "也许");
  assert.equal(asked.ask, true);
  await written(at.type(sheet, { E3: '=IF(D3>100,"也许","是")' }, { warned: true }));
  assert.equal(await shown(at, "E3"), "也许");
  // what a formula comes to later is Excel's as it is Gallery's: a rule is of what is typed, not of what follows
  await written(at.type(sheet, { D2: "4000" }), "D3 is 8,000 then");
  assert.equal(await shown(at, "D3"), "8,000.00");
  await same(at, "formulas and rules");
  // a filled area of copied formulas: all of them or none
  const { back } = await written(at.type(sheet, { D2: "1000", D4: "110" }));
  const filled = (count) => at.sheets.edit("doc", { kind: "cells", sheet, version: at.sheets.version("doc"), view: "one", cells: Array.from({ length: count }, (_, i) => ({ r: 7 + i, c: 3, text: "", file: `D${7 + i}*2+${i === 0 ? 1000 : 0}`, format: 4 })) });
  const none = await filled(4);
  assert.deepEqual([none.ok, none.cells.map(({ r, result }) => [r, result])], [false, [[10, "8,000.00"]]], "the fourth is too much");
  assert.equal(await xmlOf(at, "D8"), "");
  await written(filled(3));
  assert.deepEqual([await shown(at, "D8"), await shown(at, "D10")], ["1,000.00", "4,000.00"], "with the number format they were copied with");
  await written(at.step(at.sheets && (await written(at.type(sheet, { A9: "过" }))).back));
  assert.equal(typeof back, "string");
  await same(at, "a filled area");
  at.sheets.close();
}

// ---------- a formula and a look ----------
{
  const at = await desk(claims());
  await written(at.type(sheet, { K2: "=B2+1" }));
  assert.equal(await shown(at, "K2"), "2026/12/2", "a date: the format of the cell it reads");
  await written(look(at, ["K2"], { number: "thousands" }));
  assert.equal(await shown(at, "K2"), "46,358.00");
  await written(at.type(sheet, { K2: "=B2+2" }));
  assert.equal(await shown(at, "K2"), "46,359.00", "a format chosen stays, whatever the next formula reads");
  await written(look(at, ["K2"], { number: "general" }));
  await written(at.type(sheet, { K2: "=B2+3" }));
  assert.equal(await shown(at, "K2"), "2026/12/4", "taken off: brought again");
  // no result: its look is its own all the same, and it has none after
  const gone = await written(at.type(sheet, { D2: '=INDIRECT("D3")' }));
  assert.deepEqual([(await cellOf(at, "J2")).s, (await cellOf(at, "J2")).b], ["uncalculated", 1]);
  await written(look(at, ["J2"], { bold: false }));
  await written(look(at, ["J2", "H2"], { italic: true, number: "thousands" }));
  assert.deepEqual([(await cellOf(at, "J2")).s, (await cellOf(at, "J2")).b ?? null, (await cellOf(at, "J2")).i], ["uncalculated", null, 1]);
  assert.match(await xmlOf(at, "J2"), /^<c r="J2" s="\d+"><f>D2\*2<\/f><\/c>$/, "its formula as it was, no result");
  await same(at, "looks on formulas with no result");
  await written(at.type(sheet, { D2: "150" }));
  assert.equal((await cellOf(at, "J2")).s, "uncalculated", "one with no result has nothing to be held to: it is Excel's to work out, or the reader's to type again");
  await written(at.type(sheet, { J2: "=D2*2", H2: "=SUM(D2:D6)" }));
  assert.deepEqual([await shown(at, "J2"), await shown(at, "H2"), (await cellOf(at, "H2")).i], ["300.00", "650.00", 1], "typed again: looking as it was made to meanwhile");
  assert.equal((await written(at.type(sheet, { L2: "=J2" }))).ok, true);
  assert.equal((await cellOf(at, "L2")).b ?? null, null, "a formula brings a number format alone");
  assert.equal(typeof gone.back, "string");
  await same(at, "their results back");
  at.sheets.close();
}

// ---------- a formula that names a sheet on its way ----------
{
  const at = await desk(claims());
  const ask = (more = {}) => at.sheets.edit("doc", { kind: "formula", sheet, r: 8, c: 0, text: "=SUM(新表!A1:A9)", ...more });
  assert.equal((await ask()).reason, "formula", "no such sheet");
  assert.equal((await ask({ coming: ["新表"] })).ok, true, "but there is about to be");
  assert.equal((await ask({ coming: ["别的", 3, null] })).reason, "formula");
  assert.equal((await ask({ coming: "新表" })).reason, "formula");
  const moved = (more) => at.sheets.edit("doc", { kind: "moved", from: { sheet, rows: [8], cols: [0] }, to: { sheet, rows: [9, 10], cols: [0] }, cells: [{ i: 0, j: 0, text: "=新表!A1*2" }], ...more });
  assert.equal((await moved({})).reason, "formula");
  assert.deepEqual((await moved({ coming: ["新表"] })).cells.map(({ text }) => text), ["=新表!A2*2", "=新表!A3*2"]);
  await written(add(at, "新表"));
  const typed = await written(at.type(sheet, { A9: "=SUM(新表!A1:A9)", D9: "=新表!A1+5" }));
  assert.equal(typed.unchecked, undefined);
  assert.deepEqual([await shown(at, "A9"), await shown(at, "D9"), (await cellOf(at, "I2")).s], ["0", "5", "uncalculated"]);
  assert.equal((await at.type(sheet, { D9: "=新表!A1" })).reason, "rule", "an empty cell of it is 0: under 1");
  await written(at.type("新表", { A1: "6000" }));
  assert.deepEqual([await shown(at, "A9"), await shown(at, "D9")], ["6000", "6005"]);
  await same(at, "a new sheet read by the others");
  at.sheets.close();
}

// ---------- another program's write, then the rule ----------
{
  const at = await desk(claims());
  const { rows, sheet: { heads } } = await at.window(0);
  const given = { version: at.sheets.version("doc"), marks: { 2: rows.find(({ r }) => r === 2).h }, heads };
  assert.equal(typeof given.marks[2], "string");
  const bytes = await entriesOf(claims());
  const parts = await Promise.all([...bytes].map(async ([name, entry]) => ({ name, data: name.endsWith("sheet1.xml") ? (await entry.text()).replace("<v>110</v>", "<v>111</v>") : await entry.text() })));
  await fs.writeFile(at.file, zipBuffer(parts));
  const answer = await at.type(sheet, { D3: "=D2*100" }, given);
  assert.deepEqual([answer.reason, answer.cells.map(({ now }) => now.raw)], ["changed", ["111"]], "the other program's words first");
  const mine = await at.type(sheet, { D3: "=D2*100" }, { version: answer.version, marks: answer.marks });
  assert.deepEqual([mine.reason, mine.cells[0].result], ["rule", "10,000.00"], "the reader's to stand: the rule then");
  await written(at.type(sheet, { D3: "=D2*10" }, { version: answer.version, marks: answer.marks }));
  await same(at, "after another program's write");
  at.sheets.close();
}

// ---------- all of them, one on another ----------
let seed = 20261227;
const random = (most) => {
  seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
  return Math.floor((seed / 2 ** 32) * most);
};
const one = (list) => list[random(list.length)];
const NAMES = ["开销", "汇 总", "It's 5", "Q1", "2026", "a&b", "<甲>", "汇总", "报销", "TRUE"];
const address = () => `${one("ABCDEFGHJK")}${2 + random(9)}`;
const colour = () => one([...SHEET_COLORS.map(({ name }) => name).slice(0, 4), "none"]);
/**
 * `count` steps at random on `at`'s workbook, whose sheets are called `sheets` now (kept so) and were called `former` (name → place) before:
 * the undo steps of those written, `kinds` counted. After every sixth and each renaming, what a page is given is what the file gives anew.
 */
async function wander(at, count, { sheets, former, kinds, about }) {
  const steps = [];
  // A sheet as a request names it: now and then by a name it had.
  const pick = (index = random(sheets.length)) => {
    const old = [...former].filter(([, place]) => place === index);
    if (!old.length || random(3)) return { index, name: sheets[index] };
    kinds.late += 1;
    return { index, name: one(old)[0] };
  };
  for (let step = 0; step < count; step += 1) {
    const what = random(15);
    const version = at.sheets.version("doc");
    const to = pick();
    let [answer, renamed] = [null, false];
    if (what === 0 && sheets.length < 5) {
      const name = `新表${sheets.length}`;
      answer = await add(at, name);
      if (answer.ok) {
        sheets.push(name);
        former.delete(name);
      }
      kinds.sheet += 1;
    } else if (what < 4) {
      const change = one([{ bold: "toggle" }, { italic: true }, { bold: false }, { number: one(["general", "thousands", "percent", "date", "text"]) }, { decimals: 1 }, { align: one(["auto", "left", "center", "right"]) }, { ink: one(["auto", "red", "blue"]), ground: colour() }]);
      answer = await at.sheets.edit("doc", { kind: "look", sheet: (random(3) ? pick(0) : to).name, version, view: "one", cells: [...new Set([address(), address()])].map(placeOf), look: change });
      kinds.look += 1;
    } else if (what > 12) {
      const name = one(NAMES);
      answer = await at.sheets.edit("doc", { kind: "rename-sheet", sheet: to.name, name, view: "one" });
      if (answer.ok && !answer.same) {
        assert.deepEqual(answer.renamed, { from: sheets[to.index], to: name }, `${about} ${step}`);
        former.set(sheets[to.index], to.index).delete(name);
        sheets[to.index] = name;
        kinds.renamed += 1;
        renamed = true;
      } else if (!answer.ok) assert.equal(answer.reason, "name", answer.message);
    } else if (what === 12) {
      const c = random(11);
      answer = await at.sheets.edit("doc", { kind: "widths", sheet: to.name, version, view: "one", columns: [{ c, px: 24 + random(200) }, { c: c + 1, px: 24 + random(200) }] });
      kinds.widths += 1;
    } else if (what > 9) {
      const from = placeOf(address());
      const cells = [{ ...placeOf(address()), text: one(["交通", "7", "=D2*2", ""]), like: [from.r, from.c] }];
      answer = await at.sheets.edit("doc", { kind: "cells", sheet: to.name, version, marks: {}, view: "one", like: { sheet: pick().name, version, marks: {} }, cells, warned: true });
      kinds.copied += 1;
    } else {
      const words = () => one(["交通", "是", "120", "=D2*2", "=D3+D4", `=SUM(${sheetText(one(sheets))}!A1:D9)`, `=${sheetText(one(sheets))}!D2&"${sheets[0]}"`, '=INDIRECT("D3")', '="交"&"通"', "=SHEETS()", "=IF(D2>100,\"是\",\"否\")", "", "9000", "也许", "=B2+1", "'=字"]);
      const cells = { [address()]: words(), [address()]: words() };
      const { index, name } = random(4) ? pick(0) : to;
      answer = await at.type(name, cells);
      if (answer.reason === "rule") {
        kinds.rule += 1;
        if (answer.ask) {
          answer = await at.type(name, cells, { warned: true });
          kinds.warned += 1;
        }
      }
      if (answer.ok) assert.equal(answer.sheet, index, `${about} ${step}: into the sheet meant, by whichever name`);
      kinds.cells += 1;
    }
    if (!answer.ok) {
      assert.ok(["rule", "decimals", "formula", "nothing"].includes(answer.reason) || answer.message, JSON.stringify(answer));
      assert.notEqual(answer.reason, "sheet", `${about} ${step}: a sheet is found by the name it had`);
      continue;
    }
    if (answer.same) continue;
    steps.push(answer.back);
    if (step % 6 === 0 || renamed) await same(at, `${about} ${step}`);
  }
  assert.deepEqual((await at.sheets.page("doc")).book.sheets.map(({ name }) => name), sheets);
  return steps;
}
const counted = () => ({ cells: 0, rule: 0, warned: 0, look: 0, sheet: 0, widths: 0, copied: 0, renamed: 0, late: 0 });
{
  const at = await desk(claims());
  const first = await at.bytes();
  const partsOf = async (bytes) => new Map(await Promise.all([...(await entriesOf(bytes))].map(async ([name, entry]) => [name, await entry.text()])));
  const kinds = counted();
  const steps = await wander(at, 220, { sheets: ["报销", "汇总"], former: new Map(), kinds, about: "step" });
  assert.ok(steps.length > 110 && kinds.rule > 5 && kinds.sheet > 0 && kinds.warned > 0 && kinds.widths > 4 && kinds.copied > 8 && kinds.renamed > 9 && kinds.late > 9, JSON.stringify([steps.length, kinds]));
  await same(at, "all of them");
  const last = await partsOf(await at.bytes());
  const forth = [];
  for (const [index, step] of steps.reverse().entries()) {
    forth.push((await written(at.step(step), `back ${index}`)).back);
    if (index % 12 === 0) await same(at, `back ${index}`);
  }
  assert.deepEqual(await partsOf(await at.bytes()), await partsOf(first), "every step back: the parts as they were at first");
  await same(at, "at first again");
  for (const [index, step] of forth.reverse().entries()) await written(at.step(step), `on ${index}`);
  assert.deepEqual(await partsOf(await at.bytes()), last, "and on again");
  await same(at, "on again");
  at.sheets.close();
  console.log(`  sheet-together: ${steps.length} of 220 steps written (${JSON.stringify(kinds)}), back to the first bytes and on again`);
}
// ---------- and another program in between ----------
{
  const at = await desk(claims());
  const [mine, theirs] = [counted(), counted()];
  const sheets = ["报销", "汇总"];
  let [own, turns] = [0, 0];
  for (; turns < 24; turns += 1) {
    // (a name a sheet had in a file that is gone leads nowhere)
    own += (await wander(at, 6, { sheets, former: new Map(), kinds: mine, about: `turn ${turns}, step` })).length;
    const other = anewOf(at, { write: at.write });
    await other.page("doc", { view: "one" });
    const type = (name, words, more = {}) => other.edit("doc", { kind: "cells", sheet: name, version: other.version("doc"), view: "one", cells: Object.entries(words).map(([place, text]) => ({ ...placeOf(place), text })), ...more });
    await wander({ ...at, sheets: other, type }, 3, { sheets, former: new Map(), kinds: theirs, about: `turn ${turns}, another program's` });
    other.close();
    if (turns % 2) continue; // (every other time the next write is what finds the file another, before the watcher's word)
    await at.sheets.noticed("doc");
    await same(at, `turn ${turns}: after another program's`);
  }
  assert.ok(own > 80 && theirs.renamed > 4 && theirs.look > 2, JSON.stringify([own, mine, theirs]));
  at.sheets.close();
  console.log(`  sheet-together: another program's 3 steps ${turns} times (${JSON.stringify(theirs)}) between ${own} of ${turns * 6} written (${JSON.stringify(mine)})`);
}
stopSheetPool();
console.log("sheet-together: formulas, rules, looks, new sheets and new names with each other: judged by their results, looks kept through a result lost, a sheet on its way named, and all of them back to the first bytes; the same with another program's writes in between.");

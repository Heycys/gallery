import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openDesk } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { heavy } from "../fixtures/xlsx/edit/heavy.mjs";
import { book, fx, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { entriesOf } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { SAMPLES_DIR } from "../fixtures/xlsx/index.mjs";
import { KIND, LIMITS, createSheetReader, createSheetStore, createXmlReader, limitsOf } from "../../src/formats/xlsx/index.mjs";
import { lettersOf } from "../../src/formats/xlsx/sheet.mjs";
import { createFolderSheets, createSheetBudget } from "../../src/server/folder-sheets.mjs";
import { createSheetOriginals } from "../../src/server/sheet-originals.mjs";
import { HEADS_MOST, blankMark, columnsTold, headsOf, marksOf, rowsOfMarks, standingColumns, standingRows } from "../../src/server/sheet-marks.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// The cells of a workbook changed on the server (src/server/sheet-writes.mjs, folder-sheets.mjs edit; docs/folders.md "Editing a
// workbook"), through the real workers and the real disk write:
//   - many edits at random of a workbook Excel made, and of one that is only read whole by another reader: after each, what the
//     pages are given (the cells written laid over those read) is what a server that reads the file anew gives, no cell of it
//     read again; every step taken back, every part of the file is as it was, to the character (V7); the same where the results are too
//     many to be held and the sheets are read again;
//   - what is refused, and why in a sentence, the file not moving (V8); a cell a merged area covers;
//   - the file changed by another program meanwhile (V6): the same row a conflict, another row's edit and the words both kept, a row
//     put in above never written into, nor a column put in, taken out or moved to the right of all its row holds; two pages; half way
//     through a write;
//   - an empty cell's format, after Gallery's own writes of it too, however its sheet was let go of in between;
//   - what fails once the file is written: the edit answered as done, and what the pages have the file's;
//   - the file open elsewhere, its disk full, its original not kept, a worker that does not answer: nothing written, all of it said;
//   - two edits at once; a request sent twice; the originals, one a day, within their caps, and put beside the workbook.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-write-")));
const base = await fs.readFile(path.join(EDIT_DIR, "base.xlsx"));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let folders = 0;

const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, options);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** A refusal: its reason, a sentence, and the file as it was. */
async function refuses(at, asked, reason, sentence, about = reason) {
  const before = await at.bytes();
  const stat = await fs.stat(at.file);
  const answer = await asked;
  assert.deepEqual([answer.ok, answer.reason], [false, reason], `${about}: ${JSON.stringify(answer).slice(0, 300)}`);
  assert.match(answer.message, sentence, about);
  assert.ok(before.equals(await at.bytes()) && stat.mtimeMs === (await fs.stat(at.file)).mtimeMs, `${about}: the file does not move`);
  return answer;
}

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ---------- the rows' marks ----------
// An empty row's mark names the nearest row above that holds something: gone down one after another, each empty row is looked at once
// (10,000 cells pasted and taken back were 50 million looks), and the answer is the whole look's.
{
  let state = 7;
  const next = () => (state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0) / 2 ** 32;
  const upTo = (most) => Math.floor(next() * most);
  for (let round = 0; round < 60; round += 1) {
    const store = createSheetStore();
    const reader = createSheetReader({ limits: LIMITS, onBatch: (batch) => store.add(batch) });
    const xml = createXmlReader(reader.handler);
    const there = new Set(Array.from({ length: upTo(12) }, () => upTo(60)));
    xml.write(new TextEncoder().encode(ws([...there].sort((a, b) => a - b).map((at) => row(at + 1, [num(`${lettersOf(at % 3)}${at + 1}`, at)])).join(""))));
    xml.end();
    store.finish(reader.finish());
    for (let puts = upTo(3); puts > 0; puts -= 1) {
      store.put(Array.from({ length: 1 + upTo(30) }, () => {
        const [own, col] = [upTo(60), upTo(3)];
        return next() < 0.6 ? { row: own, col, xf: 0, none: true } : { row: own, col, xf: 0, kind: KIND.NUMBER, num: own, text: null, formula: null };
      }));
    }
    const holds = (at) => { let any = false; store.each(at, at, () => (any = true), { most: 1 }); return any; };
    const nearest = (at) => { let up = at - 1; while (up >= 0 && !holds(up)) up -= 1; return up; };
    const rows = Array.from({ length: 64 }, (_, at) => at).filter(() => round % 2 === 0 || next() < 0.7);
    const asked = [];
    const looked = { ...store, above: (at, known = null) => { asked.push([at, known?.row ?? null]); return store.above(at, known); } };
    const drain = (work) => { for (;;) { const { done, value } = work.next(); if (done) return value; } };
    const marks = drain(marksOf(looked, null, rows));
    for (const at of rows) {
      if (holds(at)) assert.ok(!blankMark(marks.get(at)), `round ${round}: row ${at} holds something`);
      else assert.ok(blankMark(marks.get(at)) && marks.get(at).startsWith(`-${nearest(at)}.`), `round ${round}: row ${at} is empty under row ${nearest(at)}, its mark ${marks.get(at)}`);
      assert.equal(marks.get(at), drain(marksOf(store, null, [at])).get(at), `round ${round}: row ${at} the same as asked alone`);
    }
    // The first row of each column with something in it, as a look at every cell finds it.
    const tops = new Array(store.extent.cols).fill(-1);
    store.each(0, 60, ({ row: own, col }) => tops[col] < 0 && (tops[col] = own));
    assert.deepEqual([...store.tops()], tops, `round ${round}: the columns' first rows`);
    assert.ok(asked.every(([, known], index) => known === (index ? asked[index - 1][0] : null)), "each empty row begins where the one before it was");
    // (and asked upward, or a row twice, nothing is taken from the one before)
    const back = [...rows].reverse();
    assert.deepEqual([...drain(marksOf(store, null, [...back, ...back]))].sort((a, b) => a[0] - b[0]), [...marks].sort((a, b) => a[0] - b[0]));
    const filled = rows.filter(holds);
    assert.deepEqual([...drain(rowsOfMarks(store, null, new Set(filled.map((at) => marks.get(at)))))].sort((a, b) => a[1] - b[1]), filled.map((at) => [marks.get(at), at]), "each found where it is, no two alike here");
  }
}
// Where the rows a page saw stand now (standingRows): told by what they held, else by the rows round them, and never when it is not sure.
{
  const hash = (words) => (words === "" ? "" : `h${words}`);
  // The marks of a sheet given as one word a row ("" an empty one).
  const marksOfAll = (sheet, past = 4) => {
    const out = {};
    let above = -1;
    for (let at = 0; at < sheet.length + past; at += 1) {
      if (sheet[at]) out[at] = hash(sheet[(above = at)]);
      else out[at] = `-${above}.${above < 0 ? "" : hash(sheet[above])}`;
    }
    return out;
  };
  const stand = (saw, is, rows, { round = 3 } = {}) => {
    const all = marksOfAll(saw);
    const known = Object.fromEntries(Object.entries(all).filter(([at]) => rows.some((row) => Math.abs(row - at) <= round)));
    const look = standingRows(known, rows);
    const found = new Map();
    is.forEach((words, at) => look.marks.has(hash(words)) && found.set(hash(words), found.has(hash(words)) ? -1 : at));
    const now = marksOfAll(is, 40);
    const place = look.place(found);
    const at = place.at(new Map(place.looks.map((row) => [row, now[row]])));
    return rows.map((row) => at.get(row));
  };
  const saw = ["头", "甲", "乙", "丙", "丁"];
  for (const [is, rows, at, about] of [
    [["头", "甲", "乙", "丙", "丁"], [2], [2], "where it was"],
    [["头", "新", "甲", "乙", "丙", "丁"], [2, 3], [3, 4], "a row put in above"],
    [["头", "新", "甲", "乙二", "丙", "丁"], [2], [3], "and changed itself, between the two it was between"],
    [["头", "甲", "新", "乙二", "丙", "丁"], [2], [null], "changed, and a row put in beside it: which of the two is not known"],
    [["头", "甲", "丙", "丁"], [2], [null], "taken out"],
    [["头", "甲", "乙", "乙", "丙", "丁"], [2], [null], "one more like it"],
    [["头二", "甲", "乙", "丙", "丁"], [0], [0], "the first row changed: the sheet's edge above it"],
    [["新", "头二", "甲", "乙", "丙", "丁"], [0], [null], "and a row put in there"],
    [["头", "甲", "乙", "丙", "丁二"], [4], [4], "the last row changed, the last still"],
    [["头", "甲", "乙", "丙", "丁二", "戊"], [4], [null], "one put in under it as well: not sure"],
    [["头", "丙", "甲", "乙", "丁"], [2, 3], [3, 1], "sorted"],
    [["头", "甲", "乙", "丙", "丁"], [6], [6], "an empty one under the last"],
    [["头", "新", "甲", "乙", "丙", "丁"], [5, 6], [6, 7], "a row put in above: as far under the last as before"],
    [["头", "甲", "乙", "丙", "丁", "戊"], [5, 6], [null, 6], "the place itself empty still, or not"],
    [["头", "", "甲", "乙", "丙", "丁"], [2], [3], "an empty row put in"],
  ]) assert.deepEqual(stand(saw, is, rows), at, `${about}: ${is}`);
  assert.deepEqual(stand(["头", "", "", "甲"], ["头", "新", "", "", "甲"], [2]), [2], "an empty one, another above it filled: its own place, nothing of anybody's in it");
  assert.deepEqual(stand(["甲", "乙", "甲", "丙"], ["甲", "乙", "甲", "丙"], [2]), [2], "two alike, each between its own");
  // Where the columns stand (standingColumns): "=" still in its place, a number where it is now, "?" taken out or not surely known. "_" is a
  // column with nothing in it; the ones past the last are asked of too. After what it is about: rows that are as the page saw them.
  const storeOf = (...lines) => {
    const store = createSheetStore();
    store.put(lines.flatMap((words, row) => words.split(" ").map((word, col) => ({ word, row, col }))).filter(({ word }) => word !== "_").map(({ word, ...at }) => ({ ...at, xf: 0, kind: KIND.TEXT, num: 0, text: word, formula: null })));
    return store;
  };
  const saidBy = (work) => { for (;;) { const { done, value } = work.next(); if (done) return value; } };
  const headsSaid = (words) => saidBy(headsOf(storeOf(words), null));
  for (const [was, is, at, about, ...still] of [
    ["名 数 单 备", "名 数 单 负 备", "= = = 4 5 6", "one put in before the last"],
    ["名 数 单 备", "名 数 单 _ 备", "= = = 4 5 6", "an empty one put in there"],
    ["名 数 单 备", "_ 名 数 单 备", "1 2 3 4 5 6", "one put in before the first"],
    ["名 数 单 备", "名 数 单 甲 乙 备", "= = = 5 6 7", "two put in"],
    ["名 数 单 负 备", "名 数 单 备", "= = = ? 3 4", "one taken out"],
    ["名 数 单 备", "名 数 单", "= = = ? ?", "the last taken out (or emptied: which is not known)"],
    ["名 甲 乙 备", "名 乙 甲 备", "= 2 1 = =", "two in each other's place"],
    ["名 甲 乙 丙 备", "名 乙 丙 甲 备", "= 3 1 2 = =", "one cut and put in further on"],
    ["名 数 单 备", "名 数 单 说", "= = = = =", "the last heading given other words"],
    ["题 数 单 备", "新 数 单 备 又", "= = = = = =", "one given other words, one more after the last"],
    ["名 数 单", "名 数 目 又", "= = = = =", "the last given other words, one more after it"],
    ["名 数 单", "名 数 单 负", "= = = = =", "words put into the first empty one"],
    ["名 _ 备", "名 字 备", "= = = =", "words put into an empty one between two"],
    ["名 _ 备", "名 _ _ 备", "= ? 3 4", "an empty one put in beside an empty one: which of the two is not known"],
    ["名 数 单 备", "名 数 目 负 备", "= = ? ? ?", "one put in, and the one beside it given other words: not sure"],
    ["名 数 单 备", "名 数 目 负 备", "= = ? 4 5", "the same, where a row tells that the first two stand, with the headings they had", "梨 2"],
    ["名 甲 乙 丙 备", "名 丙 乙 甲 备", "= 3 = 1 = =", "two in each other's place, one between them"],
    ["名 甲 乙 丙 备", "名 乙 甲 丙 备", "= 2 1 = = =", "and every row the same: the two hold the same in it", "张 _ _ _ 假", "李 1 1 1"],
    ["名 数 数 数 合", "名 数 数 数 数 合", "= ? ? ? 5 6", "one more of the same heading: not sure"],
    ["1 2 3 4 5", "5 2 3 4 9", "= = = = = =", "no headings: numbers of the first record changed"],
    ["1 2 3 4", "1 2 9 8 7", "= = = = = =", "three of them, one new"],
    ["1 2 3", "9 8 7", "= = = =", "all of them"],
    ["甲 是 否", "乙 否 是", "? ? ? ?", "no headings, another record first: its words are by chance those of the next column"],
    ["甲 是 否", "乙 否 是", "= = = =", "where a row tells each column from the others", "丙 是 否"],
    ["甲 是 否", "乙 否 是", "= = = =", "or two rows together", "丙 是 是", "丁 否 是"],
    ["甲 是 否", "乙 否 是", "= ? ? ?", "and where the rows hold the same in two of them, no place is said", "丙 是 是", "丁 否 否"],
    ["1 2 3 4", "2 3 4 1", "? ? ? ? ?", "every head there still in another column, which a row says is another: neither is taken at its word", "5 6 7 8"],
    ["1 2 3 4", "3 2 1 4", "? = ? = =", "two heads in each other's place, and a row that holds something else in the one than in the other", "5 5 6 6"],
    ["1 2 3", "2 3 1", "? ? ? ?", "the same: nor where the rows hold the same in the two, but tell that a third stands which has another head", "5 5 6"],
    ["名 甲 乙 丙", "名 丙 乙 甲", "= 3 = 1 =", "the last one in another's place: past it all stays as it was"],
    ["名 甲 乙 丙", "丙 名 甲 乙", "1 2 3 0 =", "the last one cut and put in first"],
    ["名 甲 乙 丙", "丙 名 新 乙", "? ? ? ? ?", "that, and a heading given other words: no place is said"],
    ["_", "名 数", "= = =", "a sheet that had nothing in it"],
  ]) {
    const cols = at.split(" ").map((_, col) => col);
    const told = still.length ? saidBy(columnsTold(storeOf(...still), null, still.keys())) : undefined;
    assert.deepEqual([...standingColumns(headsSaid(was), headsSaid(is), cols, told).values()], at.split(" ").map((each, col) => (each === "=" ? col : each === "?" ? null : Number(each))), `${about}: ${was} → ${is}`);
  }
  for (const bad of [undefined, null, 5]) assert.deepEqual([[...standingColumns(bad, "abcd", [0])], [...standingColumns("abcd", bad, [0])]], [[[0, null]], [[0, null]]], "heads that are none");
  // Past the columns said one by one: the same as a whole, or not known.
  const many = Array.from({ length: HEADS_MOST + 40 }, (_, col) => `列${col}`);
  const [all, less] = [headsSaid(many.join(" ")), headsSaid(many.toSpliced(HEADS_MOST + 10, 1).join(" "))];
  assert.ok(all.length < 5 * HEADS_MOST, `${all.length} characters`);
  assert.deepEqual([[...standingColumns(all, all, [HEADS_MOST + 5]).values()], [...standingColumns(all, less, [0, HEADS_MOST - 1, HEADS_MOST + 5]).values()]], [[HEADS_MOST + 5], [0, HEADS_MOST - 1, null]]);
  for (const bad of [undefined, null, [], { x: "h", 1: 5, 2: "-x.y" }]) assert.deepEqual([...standingRows(bad, [2]).place(new Map()).at(new Map([[2, "h"]]))], [[2, null]], "marks that are none");
}

// ---------- the cells written over the ones read are what the file says ----------
// What a page is given of every sheet: its windows (each row's mark with them), its extent, each cell's card, a find.
async function given(sheets, count) {
  const out = [];
  for (let index = 0; index < count; index += 1) {
    let answer;
    do [, answer] = await sheets.rows("doc", { sheet: index, from: 0, to: 60 });
    while (!answer.sheet.done && (await wait(5)) === undefined);
    const cards = [];
    for (const each of answer.rows.slice(0, 24)) for (const { c } of each.cells) cards.push((await sheets.cell("doc", { sheet: index, r: each.r, c }))[1]);
    const [, found] = await sheets.find("doc", { sheet: index, q: "1" });
    out.push({ extent: answer.sheet.extent, rows: answer.rows, merges: answer.merges, cards, found: found.hits });
  }
  return out;
}
const WORDS = ["=SUM(C2:C9)*2", "=B2&\"，\"&C2", "=NOW()", "=sum（C2，1）", "=透视!B5+1", "100", "0", "-3.5", "50%", "2026-12-24", "8:30", "¥1,200.50", "TRUE", "#N/A", "新的字", " 前后有空格 ", "a\nb", "_x0041_", "<&>\"'", "'0012", "\u{1F600}", "110101199003077758", "\u0001\u000b控制字符", "a\r\nb\rc", "半个\ud83d", "\ufffe\uffff", "", "", ""];
async function walk(name, bytes, { seed, steps, ...options }) {
  const at = await desk(bytes, options);
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const names = (await at.sheets.page("doc")).book.sheets.map((sheet) => sheet.name);
  await given(at.sheets, names.length);
  const taken = [];
  const reasons = new Map();
  let released = 0;
  for (let step = 0; step < steps; step += 1) {
    const sheet = Math.floor(next() * names.length);
    const words = {};
    for (let left = 1 + Math.floor(next() * 4); left > 0; left -= 1) words[`${lettersOf(Math.floor(next() * 24))}${1 + Math.floor(next() * 24)}`] = pick(WORDS);
    const before = await at.bytes();
    at.jobs.length = 0;
    const answer = await at.type(names[sheet], words);
    if (!answer.ok) {
      reasons.set(answer.reason, (reasons.get(answer.reason) ?? 0) + 1);
      assert.ok(answer.message && before.equals(await at.bytes()), `${name} ${step}: refused with a sentence, nothing written`);
      continue;
    }
    if (answer.same) continue;
    taken.push(answer.back);
    assert.equal(answer.version, sha(await at.bytes()).slice(0, 16), `${name} ${step}: the version is the file's`);
    assert.ok(!at.jobs.includes("book") && !at.jobs.includes("hash"), `${name} ${step}: its own write reads nothing again (${at.jobs})`);
    const live = await given(at.sheets, names.length);
    if (at.jobs.includes("sheet")) released += 1; // (a shared formula's first cell: the next one is written as the first)
    const anew = createFolderSheets({ fileOf: () => at.file, listening: () => true, budget: createSheetBudget(), limits: limitsOf({}), editing: { write: null, data: at.data } });
    const fresh = await given(anew, names.length);
    fresh.forEach((there, index) => {
      const { extent, ...rest } = live[index];
      // (a sheet's last row emptied: it is no shorter till it is read again)
      assert.ok(extent.rows >= there.extent.rows && extent.cols >= there.extent.cols, `${name} ${step}: ${JSON.stringify(words)}`);
      const { extent: own, ...said } = there;
      const height = own.rows;
      assert.deepEqual({ ...rest, rows: rest.rows.slice(0, there.rows.length) }, said, `${name} ${step}: ${names[index]} after ${names[sheet]} ${JSON.stringify(words)}`);
      assert.ok(rest.rows.slice(height).every(({ cells }) => cells.length === 0));
    });
    anew.close();
    // Now and then a step back and on again.
    if (next() < 0.25) {
      const undone = await at.step(taken.pop());
      assert.ok(undone.ok, `${name} ${step}: undone (${undone.reason})`);
      const again = await at.step(undone.back);
      assert.ok(again.ok, `${name} ${step}: and made again (${again.reason})`);
      assert.deepEqual(await given(at.sheets, names.length), live, `${name} ${step}: undone and made again, the same`);
      taken.push(again.back);
    }
  }
  const after = await at.bytes();
  for (const step of taken.reverse()) {
    const answer = await at.step(step);
    assert.ok(answer.ok, `${name}: ${answer.reason}`);
  }
  // V7: every part as it was, to the character.
  const [was, is] = [await entriesOf(bytes), await entriesOf(await at.bytes())];
  assert.deepEqual([...is.keys()].sort(), [...was.keys()].sort(), `${name}: the same parts`);
  for (const [part, entry] of was) assert.equal(await is.get(part).text(), await entry.text(), `${name}: ${part} as it was`);
  assert.ok(!after.equals(bytes));
  at.sheets.close();
  return { taken: taken.length, released, reasons: Object.fromEntries(reasons) };
}
const walked = [];
for (const [name, seed, steps] of [["base", 7, 60], ["strict", 11, 40]]) walked.push(await walk(name, await fs.readFile(path.join(EDIT_DIR, `${name}.xlsx`)), { seed, steps }));
// The same with every change taken as one of too many results to hold: its sheets let go of and read again, a step the file's bytes alone.
const large = await walk("base", await fs.readFile(path.join(EDIT_DIR, "base.xlsx")), { seed: 23, steps: 30, kept: { recordsMost: 0 } });
assert.ok([...walked, large].every(({ taken }) => taken >= 12) && large.released >= large.taken, JSON.stringify([walked, large]));

const small = (extra = {}, text = "A1") => zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [inl("A1", text), num("B1", 1), fx("C1", "B1*2", 2)]) + row(2, [num("A2", 5)]) + row(3, [inl("A3", "末")])) }], ...extra }));

// ---------- a hundred thousand results of one number ----------
{
  const { bytes, sheet, words } = heavy("down", 100_000);
  const at = await desk(bytes);
  assert.equal((await at.window()).rows[9].cells[0].t, "2");
  const answer = await at.type(sheet, words);
  assert.deepEqual([answer.ok, answer.more, answer.unlisted, answer.cells.map(({ cell }) => cell.t), answer.changed, answer.uncalculated.count], [true, true, true, ["3"], [], 0], "the page asks its windows for the rest");
  assert.deepEqual([await at.shown(0, "B10"), await at.shown(0, "A1")], ["3", "3"]);
  const undone = await at.step(answer.back);
  assert.deepEqual([undone.ok, undone.more, undone.cells.map(({ cell }) => cell.t), await at.shown(0, "B10")], [true, true, ["2"], "2"], "undone all the same");
  const [was, is] = [await entriesOf(bytes), await entriesOf(await at.bytes())];
  for (const [part, entry] of was) assert.equal(await is.get(part).text(), await entry.text(), `${part} as it was`);
  assert.deepEqual([(await at.step(undone.back)).ok, await at.shown(0, "B10")], [true, "3"], "and made again");
  assert.ok(at.sheets.held() < 12 * 1024 * 1024, `${at.sheets.held()} bytes held: the step is the file's words alone`);
  at.sheets.close();
}

// ---------- what an answer says ----------
{
  const at = await desk(base);
  const page = await at.window();
  const saw = page.rows.find((each) => each.r === 1).h;
  const ready = await at.sheets.edit("doc", { kind: "ready", sheet: "销售", r: 1, c: 2 });
  assert.deepEqual([ready.ok, ready.place, ready.why, ready.raw, ready.marks[1], ready.formula], [true, { r: 1, c: 2 }, null, "4", saw, false]);
  assert.deepEqual(Object.keys(ready.marks), ["0", "1", "2", "3", "4"], "the rows round it, by which it is found should it move");
  assert.equal(page.below, (await at.sheets.edit("doc", { kind: "ready", sheet: "销售", r: page.sheet.extent.rows, c: 0 })).marks[page.sheet.extent.rows], "and with a window the mark every row under the last one has");
  const heads = await at.sheets.edit("doc", { kind: "ready", sheet: "销售", r: 0, c: 0 });
  assert.deepEqual([heads.ok, heads.why.reason, heads.why.message], [true, "table-header", "这是表格的表头，改它要用 Excel"], "said before a word is typed");
  at.jobs.length = 0;
  at.said.length = 0;
  const answer = await at.type("销售", { C2: "100" });
  assert.deepEqual(answer.cells, [{ r: 1, c: 2, cell: { c: 2, t: "100", y: "number", a: "right", v: "center" } }]);
  const changed = new Map(answer.changed.map(({ sheet, r, c, cell }) => [`${sheet}!${lettersOf(c)}${r + 1}`, cell.s ?? cell.t]));
  assert.deepEqual([changed.get("0!E2"), changed.get("0!R2"), changed.get("0!J2")], ["250", "华东-100", "uncalculated"], "the formulas of it: the new results, and none where Gallery is not sure (V3)");
  assert.deepEqual([answer.uncalculated.count, answer.uncalculated.first, answer.manual, answer.more, Object.keys(answer.marks).filter((r) => Number(r) !== page.sheet.extent.rows)], [[...changed.values()].filter((each) => each === "uncalculated").length - 3 * 2, { sheet: 0, name: "销售", r: 1, c: 9 }, false, false, ["1"]], "how many are left to calculate (J2:J4 and K2:K4, arrays, and the data table B5:B7 of 模型, a sheet no page had read, are said cell by cell and counted once each), the first of them; the mark of the row now");
  assert.notEqual(answer.marks[1], saw);
  assert.deepEqual(at.said.filter(({ kind }) => kind === "version"), [{ kind: "version", version: answer.version, by: "one" }], "the other pages told, and whose it was");
  assert.deepEqual(at.jobs.filter((job) => job !== "sheet"), ["edit"], "one job, nothing read again (the other sheets its formulas read, once)");
  const same = await at.type("销售", { C2: "100" });
  assert.deepEqual([same.ok, same.same, same.version], [true, true, answer.version], "what the cell holds already: no write");
  const twice = await at.type("销售", { C2: "7" }, { request: "request-0001" });
  const more = await at.type("销售", { C2: "8" });
  assert.deepEqual(await at.type("销售", { C2: "7" }, { request: "request-0001" }), { ...twice, again: true }, "a request sent twice: answered as it was");
  assert.equal(await at.shown(0, "C2"), "8", "and not written twice");
  // Steps: the last first, a redo, a new edit after an undo ends it.
  assert.equal((await at.step(twice.back)).reason, "moved-on", "a step that is not the last");
  const undone = await at.step(more.back);
  assert.deepEqual([undone.cells[0].cell.t, await at.shown(0, "C2")], ["7", "7"]);
  const other = await at.type("销售", { D3: "1" });
  await refuses(at, at.step(undone.back), "moved-on", /撤销不了/, "a redo after another edit");
  assert.ok((await at.step(other.back)).ok);
  assert.ok((await at.step(undone.back)).ok, "that edit undone, the redo is the next again");
  assert.equal(await at.shown(0, "C2"), "8");
  at.sheets.close();
}
{
  // A sheet no page has read, edited (a page goes to it by its name as it is typed into): read, its formula calculated.
  const at = await desk(base);
  const answer = await at.type("模型", { B1: "9" });
  assert.ok(answer.ok, answer.message);
  assert.deepEqual(answer.changed.filter(({ sheet, r }) => sheet === 3 && r === 3).map(({ c, cell }) => [c, cell.t]), [[1, "18"]]);
  at.sheets.close();
}
{
  // An array of several cells and a data table in a sheet nobody has opened: every cell of theirs is left to Excel, not the first alone.
  // (A8 and A9 kept their 40 and 90, though Excel makes 900 of A9.) Nothing else in it is touched, so only they can ask for their sheet.
  const part = (address, value) => `<c r="${address}"><v>${value}</v></c>`;
  const array = `<c r="A7"><f t="array" ref="A7:A9">数!A1:A3*数!B1:B3</f><v>10</v></c>`;
  const table = `<c r="C7"><f t="dataTable" ref="C7:C9" dt2D="0" dtr="0" r1="A1"/><v>1</v></c>`;
  const bytes = zipBuffer(book({ sheets: [
    { name: "数", xml: ws([1, 2, 3].map((r) => row(r, [num(`A${r}`, r), num(`B${r}`, r * 10)])).join("")) },
    { name: "算", xml: ws([row(1, [num("A1", 2)]), row(7, [array, num("B7", 1), table]), row(8, [part("A8", 40), num("B8", 2), part("C8", 2)]), row(9, [part("A9", 90), num("B9", 3), part("C9", 3)])].join("")) },
  ] }));
  const held = async (at) => {
    const xml = await (await entriesOf(await at.bytes())).get("xl/worksheets/sheet2.xml").text();
    return ["A7", "A8", "A9", "C7", "C8", "C9"].map((address) => /<v>(.*?)<\/v>/.exec(new RegExp(`<c r="${address}"(?:[^>]*/>|.*?</c>)`).exec(xml)[0])?.[1] ?? null);
  };
  for (const looked of [false, true]) {
    const at = await desk(bytes);
    await at.window(0);
    if (looked) await at.window(1);
    const answer = await at.type("数", { A3: "30" });
    assert.ok(answer.ok, answer.message);
    assert.deepEqual(await held(at), [null, null, null, null, null, null], `the file keeps no old number (${looked ? "the sheet opened before" : "never opened"})`);
    assert.equal(answer.uncalculated.count, 2, "an array once, a table once");
    assert.deepEqual((await at.window(1)).rows.filter(({ r }) => r >= 6).map(({ cells }) => cells.map(({ s, t }) => s ?? t)), [1, 2, 3].map((n) => ["uncalculated", String(n), "uncalculated"]));
    assert.ok((await at.step(answer.back)).ok);
    assert.deepEqual(await held(at), ["10", "40", "90", "1", "2", "3"], "and the undo gives them back");
    at.sheets.close();
  }
}
{
  // A manual workbook says so.
  const manual = await desk(zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [num("A1", 1), fx("B1", "A1+1", 2), fx("C1", "NoSuch(A1)", 3)])) }], calc: 'calcId="191029" calcMode="manual"' })));
  const answer = await manual.type("一", { A1: "5" });
  assert.deepEqual([answer.ok, answer.manual, answer.uncalculated, answer.changed.map(({ c, cell }) => [c, cell.s ?? cell.t])], [true, true, { count: 1, first: { sheet: 0, name: "一", r: 0, c: 2 } }, [[1, "6"], [2, "uncalculated"]]]);
  manual.sheets.close();
}

// ---------- the format an empty cell has ----------
// A cell of the sheet's part, as the file has it: [its value, the number format its style names].
async function filed(at, address) {
  const entries = await entriesOf(await at.bytes());
  const [, attributes, value] = new RegExp(`<c r="${address}"([^>]*?)(?:/>|><v>(.*?)</v></c>)`).exec(await entries.get("xl/worksheets/sheet1.xml").text()) ?? [];
  const [, xfs] = /<cellXfs[^>]*>(.*)<\/cellXfs>/s.exec(await entries.get("xl/styles.xml").text());
  return attributes === undefined ? null : [value ?? "", /numFmtId="(\d+)"/.exec([...xfs.matchAll(/<xf [^>]*>/g)][Number(/ s="(\d+)"/.exec(attributes)?.[1] ?? 0)][0])[1]];
}
{
  // A 50% typed into an empty cell of no format and cleared leaves the cell a percent; a 12 typed then is 12%, in Excel as here, and not
  // 1200%: when the sheet was read anew in between (the first cell of a shared formula typed over), when it was let go for another
  // one's room, when the emptying was undone, and when nothing happened at all.
  const shared = (r) => `<c r="B${r}"><f t="shared"${r === 1 ? ' ref="B1:B3"' : ""} si="0">${r === 1 ? "A1*2" : ""}</f><v>${r * 2}</v></c>`;
  const bytes = zipBuffer(book({ sheets: [{ name: "一", xml: ws([1, 2, 3].map((r) => row(r, [num(`A${r}`, r), shared(r)])).join("")) }, { name: "二", xml: ws(row(1, [num("A1", 1)])) }] }));
  const one = 3 * 1024 * 1024;
  for (const [name, between, options] of [
    ["at once", async () => {}],
    ["its shared formula's first cell typed over", async (at) => assert.ok((await at.type("一", { B1: "9" })).ok)],
    ["let go for another sheet", async (at) => at.sheets.rows("doc", { sheet: 1, from: 0, to: 5, view: "one" }), { limits: { HELD_BYTES: one, BYTES_MOST: one } }],
    ["a word put in and taken back", async (at) => assert.ok((await at.step((await at.type("一", { D1: "字" })).back)).ok)],
  ]) {
    const at = await desk(bytes, options);
    await at.window();
    assert.ok((await at.type("一", { D1: "50%" })).ok);
    assert.deepEqual(await filed(at, "D1"), ["0.5", "9"]);
    assert.ok((await at.type("一", { D1: "" })).ok);
    at.jobs.length = 0;
    await between(at);
    assert.ok((await at.type("一", { D1: "12" })).ok);
    if (options) assert.equal(at.jobs.filter((job) => job === "sheet").length, 2, `${name}: read again`);
    assert.deepEqual([await filed(at, "D1"), await at.shown(0, "D1")], [["0.12", "9"], "12%"], name);
    at.sheets.close();
  }
  // The other way round: the cell as it was before the 50%, by an undo, is of no format again.
  const back = await desk(bytes);
  await back.window();
  const typed = await back.type("一", { D1: "50%" });
  assert.ok((await back.step(typed.back)).ok);
  assert.ok((await back.type("一", { B1: "9" })).ok);
  assert.ok((await back.type("一", { D1: "12" })).ok);
  assert.deepEqual([await filed(back, "D1"), await back.shown(0, "D1")], [["12", "0"], "12"]);
  back.sheets.close();
}
{
  // More empty cells asked about than are remembered: what one edit needs is never forgotten by that edit.
  const at = await desk(zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [num("A1", 1), '<c r="D1" s="2"/>', num("AN1", 1)])) }] })));
  await at.window();
  const ready = await at.sheets.edit("doc", { kind: "ready", sheet: "一", r: 0, c: 3 });
  assert.equal(ready.code, "0%");
  for (let turn = 0; turn < 8; turn += 1) { // (with the cells round them just past what is remembered)
    const blank = await at.sheets.edit("doc", { kind: "cells", sheet: "一", version: at.sheets.version("doc"), view: "one", cells: Array.from({ length: 10_000 }, (_, i) => ({ r: 1000 + turn * 100 + Math.floor(i / 100), c: 100 + (i % 100), text: "" })) });
    assert.equal(blank.same, true);
  }
  assert.ok((await at.type("一", { D1: "12", D900: "5" })).ok);
  assert.deepEqual([await filed(at, "D1"), await filed(at, "D900"), await at.shown(0, "D1")], [["0.12", "9"], ["5", "0"], "12%"]);
  at.sheets.close();
}

// ---------- the words a cell is opened with, and a copy or a fill inside the workbook goes by ----------
{
  const at = await desk(zipBuffer(book({ sheets: [{ name: "一", xml: ws(
    row(1, [inl("A1", "00123"), num("B1", "0.125", 2), num("C1", "46357", 1), fx("D1", "B1*2", "0.25"), fx("E1", "OFFSET(B1,0,0)", null), inl("F1", "两行\n字"), '<c r="G1" t="b"><v>1</v></c>'])
    + row(2, [inl("A2", "=不是公式"), inl("B2", "2026-12-27"), num("C2", "110101199003077000")])) }] })));
  const before = await at.window();
  const raw = async (r, c) => { const answer = await at.sheets.edit("doc", { kind: "ready", sheet: "一", r, c, order: "ymd" }); return [answer.raw, answer.formula]; };
  assert.deepEqual([await raw(0, 0), await raw(0, 1), await raw(0, 2), await raw(0, 3), await raw(0, 6), await raw(1, 0), await raw(1, 1), await raw(4, 4)], [["'00123", false], ["12.5%", false], ["2026-12-01", false], ["=B1*2", true], ["TRUE", false], ["'=不是公式", false], ["'2026-12-27", false], ["", false]], "typed again, each of them gives the cell as it is: a text of digits its ', the whole number behind 13%, a formula itself");
  const said = await at.sheets.edit("doc", { kind: "words", sheet: "一", rows: [0, 1, 8], cols: [0, 1, 2, 3, 4, 5, 6], order: "ymd" });
  assert.deepEqual([said.ok, said.version, said.formulas], [true, before.version, 2]);
  assert.deepEqual(said.words, [["'00123", "12.5%", "2026-12-01", 0.25, null, "两行\n字", true], ["'=不是公式", "'2026-12-27", 110101199003077000, "", "", "", ""], ["", "", "", "", "", "", ""]], "a formula by its result, null for one that has none; a number itself, which typed again might be read as another");
  // A number as itself goes into a cell as that number, whatever its format makes of one typed (12 typed into a percent cell is 12%).
  const given = await desk(zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [num("A1", 1), num("B1", "0.5", 2), num("C1", "0.5", 2)])) }] })));
  await given.window();
  const copied = await given.sheets.edit("doc", { kind: "cells", sheet: "一", version: given.sheets.version("doc"), view: "one", order: "ymd", cells: [{ r: 0, c: 1, value: 1 }, { r: 0, c: 2, text: "1" }] });
  assert.deepEqual([copied.ok, await given.shown(0, "B1"), await given.shown(0, "C1")], [true, "100%", "1%"]);
  given.sheets.close();
  // Put back where they came from, they are what the cells hold: nothing to write.
  const same = await at.sheets.edit("doc", { kind: "cells", sheet: "一", version: before.version, view: "one", order: "ymd", cells: [[0, 0], [0, 1], [0, 2], [0, 5], [1, 0], [1, 1]].map(([r, c]) => ({ r, c, text: said.words[r][c] })) });
  assert.deepEqual([same.ok, same.same], [true, true], JSON.stringify(same).slice(0, 400));
  for (const [op, reason] of [[{ rows: [0], cols: [] }, "body"], [{ rows: [-1], cols: [0] }, "body"], [{ rows: Array.from({ length: 200 }, (_, r) => r), cols: Array.from({ length: 51 }, (_, c) => c) }, "too-many"], [{ rows: [0], cols: [0], sheet: "没有" }, "sheet"]]) assert.equal((await at.sheets.edit("doc", { kind: "words", sheet: "一", ...op })).reason, reason);
  // What it was written over: a page's own version, or another program's.
  const one = await at.type("一", { A9: "甲" });
  const two = await at.type("一", { A10: "乙" });
  assert.deepEqual([one.was, two.was], [before.version, one.version]);
  at.sheets.close();
}

// ---------- once the file is written, the edit is done ----------
{
  // More formulas without a result than a call takes arguments, in a sheet nobody has read.
  const count = 130_000;
  const at = await desk(zipBuffer(book({ sheets: [{ name: "价格", xml: ws(row(1, [num("B1", 7)])) }, { name: "明细", xml: ws(Array.from({ length: count }, (_, i) => `<row r="${i + 1}"><c r="C${i + 1}"><f>OFFSET(价格!$B$1,0,0)</f><v>7</v></c></row>`).join("")) }] })));
  const was = await entriesOf(await at.bytes());
  const answer = await at.type("价格", { B1: "8" });
  assert.deepEqual([answer.ok, answer.uncalculated, typeof answer.back], [true, { count, first: { sheet: 1, name: "明细", r: 0, c: 2 } }, "string"], "written, how many are left to calculate, and the step back");
  const undone = await at.step(answer.back);
  assert.deepEqual([undone.ok, undone.uncalculated], [true, { count: 0, first: null }]);
  for (const [name, part] of await entriesOf(await at.bytes())) assert.ok((await part.text()) === (await was.get(name).text()), `${name}: as it was`);
  at.sheets.close();
}
{
  const at = await desk(small());
  await at.window();
  // the answer alone not made (8:30 brings a format the workbook has not): done, the step kept, the page to ask its windows
  at.hooks.warned = [];
  at.hooks.written = () => { at.hooks.lang = () => { throw new Error("no language"); }; };
  const first = await at.type("一", { B1: "8:30" }, { request: "request-0002" });
  at.hooks.written = at.hooks.lang = null;
  assert.deepEqual([first.ok, first.version, typeof first.back, first.cells, first.more, first.uncalculated], [true, sha(await at.bytes()).slice(0, 16), "string", [], true, null]);
  assert.match(at.hooks.warned.join("\n"), /written, but .*no language/);
  assert.ok(at.said.some(({ kind, version, by }) => kind === "version" && version === first.version && by === "one"), "the other pages told all the same");
  assert.deepEqual([(await filed(at, "B1"))[1], await at.shown(0, "B1"), await at.shown(0, "C1")], ["20", "8:30", "0.708333333"]);
  assert.deepEqual(await at.type("一", { B1: "8:30" }, { request: "request-0002" }), { ...first, again: true }, "sent again: not written again");
  assert.ok((await at.step(first.back)).ok);
  assert.equal(await at.shown(0, "B1"), "1");
  // what the pages have then not taken: done, and all of it read again
  at.hooks.made = (made) => ({ ...made, get mtimeMs() { throw new Error("half of it"); } });
  at.jobs.length = 0;
  const second = await at.type("一", { B1: "3" });
  at.hooks.made = null;
  assert.deepEqual([second.ok, second.version, second.back, second.cells, second.more, second.uncalculated], [true, sha(await at.bytes()).slice(0, 16), null, [], true, null]);
  assert.ok((await at.type("一", { A2: "6" })).ok, "the next edit goes on from the file");
  assert.deepEqual(at.jobs, ["edit", "book", "hash", "formulas", "sheet", "edit"], "all of it read again, under the version the answer said");
  assert.deepEqual(at.said.filter(({ kind }) => kind === "version").slice(-2).map(({ version }) => version)[0], second.version);
  assert.deepEqual([await at.shown(0, "B1"), await at.shown(0, "C1"), await at.shown(0, "A2")], ["3", "6", "6"]);
  // the write itself saying no, or failing, once the file is the new one
  for (const [words, written] of [["4", () => false], ["5", () => { throw Object.assign(new Error("late"), { code: "EPERM" }); }]]) {
    let writes = 0;
    at.hooks.write = () => { writes += 1; };
    at.hooks.written = written;
    const answer = await at.type("一", { B1: words });
    at.hooks.write = at.hooks.written = null;
    assert.deepEqual([answer.ok, answer.reason, writes, answer.cells?.[0].cell.t, await at.shown(0, "B1")], [true, undefined, 1, words, words]);
  }
  at.sheets.close();
}

// ---------- V8: what may not be changed ----------
{
  const at = await desk(base);
  const one = (sheet, address, reason, sentence, text = "1") => refuses(at, at.type(sheet, { [address]: text }), reason, sentence, `${sheet}!${address}`);
  await one("销售", "J3", "array", /^这一格属于 J2:J4 的数组公式，单独改不了$/);
  await one("销售", "K3", "array", /^这一格属于 K2(?::K4)? 的数组公式，单独改不了$/);
  await one("模型", "B6", "data-table", /模拟运算表/);
  await one("销售", "A1", "table-header", /表头/);
  await one("销售", "C12", "table-totals", /汇总行/);
  await one("透视", "A4", "pivot", /透视表/);
  await one("填报", "A1", "locked", /受保护/);
  await one("模型", "A1", "rich", /不是普通的数或字/);
  await one("销售", "C2", "formula", /^没有 NOSUCH 这个函数$/, "=NOSUCH(1)");
  await one("销售", "C2", "long", /32,767/, "x".repeat(32_768));
  assert.ok((await at.type("填报", { B2: "3" })).ok, "a cell of a protected sheet that is not locked");
  const block = await refuses(at, at.type("销售", { H1: "1", I1: "2", J2: "3", J3: "4" }), "cells", /这一块里有 2 格改不了，所以都没有写/);
  assert.deepEqual([block.why, block.cells.map(({ r, c, reason, message }) => [r, c, reason, Boolean(message)])], ["array", [[1, 9, "array", true], [2, 9, "array", true]]], "which of them, and why each");
  await refuses(at, at.type("没有这张", { A1: "1" }), "sheet", /「没有这张」不在文件里/);
  const many = { kind: "cells", sheet: "销售", version: at.sheets.version("doc"), cells: Array.from({ length: 10_001 }, (_, r) => ({ r: r + 40, c: 1, text: "1" })) };
  await refuses(at, at.sheets.edit("doc", many), "too-many", /10,000 格/);
  // A merged area's covered cell is its first; several words for one of them are not.
  const merged = await at.type("销售", { N2: "写到合并区" });
  assert.deepEqual([merged.ok, merged.cells.map(({ r, c }) => [r, c]), await at.shown(0, "N2")], [true, [[0, 12]], null]);
  assert.equal((await at.window()).merges[0].cell.t, "写到合并区");
  assert.ok((await at.type("销售", { M1: "一", N1: "", M2: "", N2: "" })).ok, "a block over it with one word");
  await refuses(at, at.type("销售", { M1: "一", N2: "二" }), "merged", /^M1:N2 是合并的一格/);
  for (const op of [null, {}, { kind: "cells" }, { kind: "cells", sheet: "销售", cells: [{ r: -1, c: 0, text: "" }] }, { kind: "cells", sheet: "销售", cells: [{ r: 0, c: 0 }] }, { kind: "cells", sheet: "销售", cells: [{ r: 3, c: 3, text: "" }, { r: 3, c: 3, text: "1" }] }, { kind: "ready", sheet: "销售" }, { kind: "toString" }]) assert.equal((await at.sheets.edit("doc", op)).reason, "body", JSON.stringify(op));
  await refuses(at, at.step("s-nothing"), "moved-on", /撤销不了/);
  at.sheets.close();
}
{
  const guarded = (tag) => zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [num("A1", 1)])) }] }).map((part) => (part.name === "xl/workbook.xml" ? { ...part, data: String(part.data).replace(/<sheets>/, `${tag}<sheets>`) } : part)));
  const whole = async (bytes, reason, sentence, options = {}) => {
    const at = await desk(bytes, options);
    await options.first?.(at);
    await refuses(at, at.type("一", { A1: "2" }), reason, sentence);
    assert.deepEqual((await at.sheets.edit("doc", { kind: "ready", sheet: "一", r: 0, c: 0 })).reason, reason, "said before a word is typed too");
    at.sheets.close();
    return at;
  };
  await whole(small({ extraFiles: [{ name: "_xmlsignatures/origin.sigs", data: "" }] }), "signed", /数字签名/);
  await whole(small({ extraFiles: [{ name: "xl/revisions/revisionHeaders.xml", data: "<headers/>" }] }), "shared-book", /旧式的共享工作簿/);
  await whole(guarded('<fileSharing userName="x" reservationPassword="CF7A"/>'), "password", /修改密码/);
  await whole(small(), "file-large", /超过 0\.\d+ MB|超过 .* MB/, { limits: { EDIT_FILE: 100 } });
  const linked = await whole(small(), "link", /硬链接/, { first: (at) => fs.link(at.file, path.join(at.dir, "另一个名字.xlsx")) });
  await fs.rm(path.join(linked.dir, "另一个名字.xlsx"));
  const locked = await whole(small(), "readonly", /只读/, { first: (at) => fs.chmod(at.file, 0o444) });
  await fs.chmod(locked.file, 0o666);
  const partly = await desk(small(), { limits: { CELLS_MOST: 2 } });
  if ((await partly.window()).sheet.degraded) await refuses(partly, partly.type("一", { A1: "2" }), "partial", /只读了一部分/);
  else assert.fail("a sheet read in part");
  partly.sheets.close();
  const large = await desk(small(), { limits: { EDIT_SHEETS: 100 } });
  await refuses(large, large.type("一", { A1: "2" }), "sheets-large", /解压后超过/);
  large.sheets.close();
  // An .xlsm: its cells change, its macros go over as they are, and so does the mark Windows puts on a download (without it Excel would
  // hold its macros back no longer).
  const macros = await fs.readFile(path.join(SAMPLES_DIR, "macro-stub.xlsm"));
  const macro = await desk(macros, { name: "宏.xlsm" });
  const mark = "[ZoneTransfer]\r\nZoneId=3\r\n";
  if (process.platform === "win32") await fs.writeFile(`${macro.file}:Zone.Identifier`, mark);
  const [sheet] = (await macro.sheets.page("doc")).book.sheets;
  assert.ok((await macro.type(sheet.name, { D9: "3" })).ok);
  const parts = [await entriesOf(macros), await entriesOf(await macro.bytes())].map((entries) => entries.get("xl/vbaProject.bin").packed);
  assert.ok(parts[0].equals(parts[1]) && parts[0].length > 0, "the macros, byte for byte");
  if (process.platform === "win32") assert.equal(await fs.readFile(`${macro.file}:Zone.Identifier`, "utf8"), mark, "where it came from, still said");
  macro.sheets.close();
}

// ---------- V6: another program changed the file ----------
{
  const list = (cells) => zipBuffer(book({ sheets: [{ name: "一", xml: ws(cells.map((words, r) => (words ? row(r + 1, words.map((word, c) => (word === "" ? "" : typeof word === "number" ? num(`${lettersOf(c)}${r + 1}`, word) : word.startsWith("=") ? fx(`${lettersOf(c)}${r + 1}`, ...word.slice(1).split("→")) : inl(`${lettersOf(c)}${r + 1}`, word)))) : "")).join("")) }] }));
  const rows = [["名字", "数"], ["甲", 1], ["乙", 2], ["丙", 3]];
  // The page's window, then the file as the other program leaves it, then what the page types: { at, answer(words) }.
  const meanwhile = async (then, first = rows) => {
    const at = await desk(list(first));
    const saw = await at.window();
    const marks = Object.fromEntries(saw.rows.map(({ r, h }) => [r, h]));
    for (let r = saw.rows.length; r < 8; r += 1) marks[r] = (await at.sheets.edit("doc", { kind: "ready", sheet: "一", r, c: 0 })).marks[r];
    await wait(20);
    await fs.writeFile(at.file, list(then));
    return { at, marks, type: (words, more = {}) => at.type("一", words, { version: saw.version, marks, heads: saw.sheet.heads, ...more }) };
  };
  const changed = async (then, words, about, first) => {
    const { at, type } = await meanwhile(then, first);
    const answer = await refuses(at, type(words), "changed", /刚被别的程序/, about);
    assert.equal(answer.version, at.sheets.version("doc"));
    at.sheets.close();
    return answer;
  };
  const kept = async (then, words, about, first) => {
    const { at, type } = await meanwhile(then, first);
    const answer = await type(words);
    assert.ok(answer.ok, `${about}: ${answer.reason}`);
    const now = await at.window();
    at.sheets.close();
    return now.rows.map(({ cells }) => cells.map(({ t }) => t));
  };
  // What the answer says of each row named: where the one the page saw stands now (null: not known), and what is there.
  const stands = ({ rows: list, cells }) => [Object.fromEntries(Object.entries(list).map(([r, { at, words }]) => [r, at ?? words])), cells.map(({ r, c, now, is }) => [r, c, now?.raw ?? null, is])];
  const same = await changed([rows[0], ["甲", 9], rows[2], rows[3]], { B2: "5" }, "the same cell");
  assert.deepEqual(stands(same), [{ 1: 1 }, [[1, 1, "9", false]]]);
  assert.deepEqual(same.cells.map(({ r, c, now }) => [r, c, now.raw, now.cell.t]), [[1, 1, "9", "9"]], "what it holds now, for the card");
  assert.equal(typeof same.marks[1], "string", "and its row's mark now: writing over it knowingly is another edit");
  await changed([rows[0], ["甲一", 1], rows[2], rows[3]], { B2: "5" }, "another cell of its row");
  // A row put in above: found by its words, though the cell now at that address holds the very words typed (or nothing, as a cell emptied).
  const paid = [["名字", "数", "付"], ["甲", 1, "已付"], ["乙", 2, "未付"], ["丙", 3, "已付"]];
  const above = await changed([paid[0], ["新", 0], ...paid.slice(1)], { C3: "已付" }, "a row put in above", paid);
  assert.deepEqual(stands(above), [{ 2: 3 }, [[2, 2, "未付", false]]]);
  assert.deepEqual([typeof above.marks[3], typeof above.marks[4]], ["string", "string"], "the marks of where it stands, and round it: 保留我的 writes there");
  assert.deepEqual(stands(await changed([paid[0], null, ...paid.slice(1)], { C2: "" }, "an empty row put in, a cell emptied", paid)), [{ 1: 2 }, [[1, 2, "已付", false]]]);
  assert.deepEqual(stands(await changed([paid[0], paid[1], ["乙", 2, "已付"], paid[3]], { C3: "已付" }, "what was to be written is there, in the row meant", paid)), [{ 2: 2 }, [[2, 2, "已付", true]]]);
  assert.deepEqual(stands(await changed([paid[0], ["甲甲", 1, "已付"], ["新", 5, "已付"], ["乙二", 2, "未付"], paid[3]], { C3: "已付" }, "changed, and rows put in beside it: which is not known", paid)), [{ 2: ["新", "5", "已付"] }, [[2, 2, "已付", true]]]);
  assert.deepEqual(stands(await changed([rows[0], ...rows.slice(1), ["丁", 4]], { B5: "5" }, "an empty row that has something now")), [{ 4: ["丁", "4"] }, [[4, 1, "4", false]]]);
  // A formula of the reader's: the very one is there already, or another, whose words the card shows.
  const doubled = await changed([rows[0], ["甲", 1, "=B2*2→2"], rows[2], ["丙", 3, "=B4*3→9"]], { C2: "=B2*2", C4: "=B4*2" }, "a formula typed where one was written meanwhile");
  assert.deepEqual([stands(doubled), doubled.cells.map(({ now }) => now.formulaText)], [[{ 1: 1, 3: 3 }, [[1, 2, "2", true], [3, 2, "9", false]]], ["=B2*2", "=B4*3"]]);
  await changed([rows[0], ["新", 0], ...rows.slice(1)], { A7: "x" }, "an empty row below: a row put in above moves what is above it");
  await changed([rows[0], rows[1], rows[1], rows[2], rows[3]], { B2: "5" }, "a row put in that is the same as the one meant: which of the two is not known");
  {
    // (the same of a row whose mark begins with "-", as one hash of 64 does: it is no empty row's)
    const dashed = ["行", 72];
    const at = await desk(list([rows[0], dashed]));
    const mark = (await at.window()).rows[1].h;
    at.sheets.close();
    assert.ok(mark.startsWith("-") && !blankMark(mark), `a row made to have such a mark: ${mark}`);
    await changed([rows[0], dashed, dashed, rows[2]], { B2: "5" }, "two rows alike, their mark beginning with -", [rows[0], dashed, rows[2]]);
  }
  assert.deepEqual(await kept([rows[0], ["甲", 9], rows[2], rows[3]], { B4: "5" }, "another row"), [["名字", "数"], ["甲", "9"], ["乙", "2"], ["丙", "5"]], "another row: both kept");
  assert.deepEqual(await kept([rows[0], ["甲", 9], rows[2], rows[3]], { A5: "丁", B5: "4" }, "a row added below"), [["名字", "数"], ["甲", "9"], ["乙", "2"], ["丙", "3"], ["丁", "4"]]);
  assert.deepEqual(await kept([["名字", "数", "=B2*3→3"], ...rows.slice(1)], { B2: "5" }, "a formula elsewhere"), [["名字", "数", "15"], ["甲", "5"], ["乙", "2"], ["丙", "3"]], "the formula the other program put in reads the words");
  assert.deepEqual(stands(await changed([rows[0], rows[1]], { B4: "5" }, "a row taken out")), [{ 3: [] }, [[3, 1, "", false]]]);
  {
    // A column put in, taken out or moved to the right of all the row holds: the row is as the page saw it, and only the sheet's heads tell.
    // Never into another column; and no question where nothing moved.
    const four = [["名称", "数量", "单价", "备注"], ["苹果", 1, 10], ["梨", 2, 9], ["桃", 3, 8]];
    const across = (list, at, ...put) => list.map((line, r) => (r === 0 ? line.toSpliced(at, 0, ...put) : line));
    for (const [then, words, cols, about, first = four] of [
      [across(four, 3, "负责人"), { D3: "已付" }, { 3: { at: 4 } }, "one put in before the empty last"],
      [across(four, 3, ""), { D3: "已付" }, { 3: { at: 4 } }, "one with no heading"],
      [four, { D3: "小王" }, { 3: { at: null, words: "备注" } }, "one taken out", across(four, 3, "负责人")],
      [four, { E3: "已付" }, { 4: { at: 3 } }, "the one before it taken out", across(four, 3, "负责人")],
      [across(four, 3, "负责人"), { E3: "补" }, { 4: { at: 5 } }, "past the table: as far from its last column as before"],
      [across(four, 3, "负责人"), { B3: "5", D3: "已付" }, { 3: { at: 4 } }, "one cell of two in it: neither is written"],
      [[["十一月报表"], ...across(four, 3, "负责人")], { D4: "已付" }, { 3: { at: 4 } }, "a title above the headings", [["十一月报表"], ...four]],
      [[["梨", 2], ["苹果", 1], ["桃", 3, "", "补"]], { C1: "已付" }, { 2: { at: 3 } }, "no headings: a column of one word far down tells", [["梨", 2], ["苹果", 1], ["桃", 3, "补"]]],
    ]) {
      const answer = await changed(then, words, about, first);
      assert.deepEqual(answer.cols, cols, about);
      assert.equal(typeof answer.heads, "string", "the heads as they are now: 保留我的 goes by them");
    }
    assert.match((await changed(across(four, 3, "负责人"), { D3: "已付" }, "said", four)).message, /这一格所在的列/);
    const found = await changed([["名称", "数量", "单价", "负责人", "备注"], four[1], ["梨", 2, 9, "", "已付"], four[3]], { D3: "已付" }, "there already, in the column meant", four);
    assert.deepEqual([found.rows, found.cells.map(({ is }) => is)], [{ 2: { at: 2 } }, [true]]);
    for (const [then, words, line, about, first = four] of [
      [[four[0], ["苹果", 7, 70, "好"], four[2], four[3], ["李", 4, 7]], { D3: "已付" }, ["梨", "2", "9", "已付"], "cells of other rows, one in this column"],
      [[["名称", "数量", "单价", "说明"], ...four.slice(1)], { D3: "已付" }, ["梨", "2", "9", "已付"], "its heading given other words"],
      [[["品名", "数量", "单价", "备注", "负责人"], ...four.slice(1)], { D3: "已付" }, ["梨", "2", "9", "已付"], "another given other words, one more after the last"],
      [[["名称", "数量", "单价", "备注", "状态"], ...four.slice(1)], { E3: "已付" }, ["梨", "2", "9", "已付"], "the empty column typed in given a heading"],
      [[["苹果", 5, 6], ["梨", 2], ["桃", 3, 8]], { C2: "9" }, ["梨", "2", "9"], "no headings: the first record's numbers changed", [["苹果", 1, 10], ["梨", 2], ["桃", 3, 8]]],
      [[["苹果", 1, 10, "新"], ["梨", 2], ["桃", 3, 8]], { D2: "9" }, ["梨", "2", "9"], "words in the same empty column", [["苹果", 1, 10], ["梨", 2], ["桃", 3, 8]]],
    ]) assert.deepEqual((await kept(then, words, about, first)).find(([name]) => name === "梨"), line, about);
    {
      // No headings: the heads are the first record's own words, and are others once it is sorted away, taken out or has one put in before it.
      // No column moved: the rows that are still as the page saw them say so, and 保留我的 writes into the column the words were typed in.
      const plain = [["甲", "是", "否"], ["乙", "否", "是"], ["丙", "是", "是"]];
      const [first, second, third] = plain;
      assert.deepEqual((await kept([second, first, third], { D3: "已付" }, "the first two records in each other's place", plain))[2], ["丙", "是", "是", "已付"]);
      assert.deepEqual((await kept([third, second, first], { C2: "改" }, "sorted, a filled cell", plain))[1], ["乙", "否", "改"]);
      for (const [then, words, stand, about] of [
        [[second, third], { D3: "已付" }, { 2: { at: 1 } }, "the first record taken out"],
        [[second, third], { C3: "改" }, { 2: { at: 1 } }, "the same, a filled cell"],
        [[["新", "否", "是"], ...plain], { D3: "已付" }, { 2: { at: 3 } }, "a record put in before the first"],
        [[["新", "否", "是"], ...plain], { B2: "改" }, { 1: { at: 2 } }, "the same, a filled cell"],
      ]) {
        const answer = await changed(then, words, about, plain);
        assert.deepEqual([answer.rows, answer.cols], [stand, undefined], `no headings, ${about}: the row moved, no column did`);
      }
      // Where the rows the page saw hold the same in two columns, and the first record is gone, nothing tells the two apart: no place is said.
      const alike = [["甲", 1, 2], ["乙", 2, 9], ["丙", 3, 3], ["丁", 5, 5]];
      const { at, marks, type } = await meanwhile(alike.slice(1), alike);
      const unsure = await refuses(at, type({ C4: "7" }, { marks: { 2: marks[2], 3: marks[3] } }), "changed", /./, "two columns alike");
      assert.deepEqual([unsure.rows, unsure.cols], [{ 3: { at: 2 } }, { 2: { at: null, words: "9" } }], "never the column whose first word is by chance the one this had");
      at.sheets.close();
      // With headings, two columns in each other's place are seen though every row is as it was: they hold the same in it.
      const months = [["姓名", "一月", "二月", "三月", "备注"], ["张三", "", "", "", "请假"], ["李四", 1, 1, 1]];
      for (const [head, words, cols, about] of [
        [["姓名", "二月", "一月", "三月", "备注"], { C2: "5" }, { 2: { at: 1 } }, "side by side"],
        [["姓名", "三月", "二月", "一月", "备注"], { D2: "5" }, { 3: { at: 1 } }, "one between them"],
      ]) assert.deepEqual((await changed([head, ...months.slice(1)], words, `two columns in each other's place, ${about}`, months)).cols, cols, about);
    }
    // A look goes by the same, and says so at the cell.
    const { at, type } = await meanwhile(across(four, 3, "负责人"), four);
    const marks = Object.fromEntries((await at.window()).rows.map(({ r, h }) => [r, h]));
    const bold = (address, more) => type({}, { kind: "look", look: { bold: true }, cells: [{ r: 2, c: address }], marks, ...more });
    await refuses(at, bold(3), "changed", /这一格所在的列刚被别的程序/, "bold for the column that moved");
    assert.ok((await bold(0)).ok, "and for one that stands where it did");
    await refuses(at, type({ A3: "5" }, { heads: undefined, marks }), "changed", /./, "no heads said: never taken for the same");
    at.sheets.close();
  }
  {
    // Rows added under the last one, one after another, Excel saving meanwhile: each goes by the rows its page saw and wrote.
    const { at, type } = await meanwhile([rows[0], ["甲", 9], rows[2], rows[3]]);
    const first = await type({ A5: "丁" });
    assert.ok(first.ok);
    assert.deepEqual([first.marks[4].includes("."), first.marks[5]], [false, `-4.${first.marks[4]}`], "the answer's marks: the row written, and what the rows under it have now");
    at.sheets.close();
  }
  {
    // The file would come out larger than what is edited, and could not be undone: not written.
    const at = await desk(list(rows));
    const size = (await at.bytes()).length;
    at.sheets.close();
    const narrow = await desk(list(rows), { limits: { EDIT_FILE: size + 40 } });
    await narrow.window();
    await refuses(narrow, narrow.type("一", { A2: Array.from({ length: 200 }, (_, i) => String.fromCharCode(0x4e00 + ((i * 7919) % 20000))).join("") }), "large", /./, "past the size that is edited");
    await refuses(narrow, narrow.sheets.edit("doc", { kind: "add-sheet", request: "large-add-1", name: "二" }), "large", /./, "a sheet more too");
    assert.ok((await narrow.type("一", { B2: "5" })).ok, "what fits goes");
    narrow.sheets.close();
  }
  {
    const { at, type } = await meanwhile([rows[0], ["甲", 9], rows[2], rows[3]]);
    await refuses(at, type({ B4: "5" }, { marks: undefined }), "changed", /./, "no mark said: never taken for the same");
    await refuses(at, type({ B2: "5", B4: "5" }), "changed", /./, "one row of several: none of them written");
    // Knowingly over it: the version and marks of the answer.
    const now = await at.window();
    assert.ok((await at.type("一", { B2: "5" }, { version: now.version })).ok);
    at.sheets.close();
  }
  {
    // The steps end with the file they were of.
    const at = await desk(list(rows));
    const answer = await at.type("一", { B2: "5" });
    await wait(20);
    await fs.writeFile(at.file, list([...rows, ["丁", 4]]));
    await refuses(at, at.step(answer.back), "moved-on", /撤销不了/, "a step of a file another program wrote");
    at.sheets.close();
  }
  {
    // Two pages: another cell is no conflict, the same one is; its own page's words after its own write are not.
    const at = await desk(list(rows));
    const { version } = await at.window();
    assert.ok((await at.type("一", { B2: "5" }, { version, view: "one" })).ok);
    assert.ok((await at.type("一", { B3: "6" }, { version, view: "two" })).ok, "another cell of a page that has not heard yet");
    assert.ok((await at.type("一", { B2: "7" }, { version, view: "one" })).ok, "the page's own cell again");
    await refuses(at, at.type("一", { B2: "8" }, { version, view: "two" }), "changed", /./, "a cell the other page wrote");
    const [a, b] = await Promise.all([at.type("一", { A3: "左" }), at.type("一", { A4: "右" })]);
    assert.ok(a.ok && b.ok, "two at once: one after the other");
    assert.deepEqual([await at.shown(0, "A3"), await at.shown(0, "A4"), await at.shown(0, "B2")], ["左", "右", "7"]);
    at.sheets.close();
  }
  {
    // Half way through a write: worked out from a file that is another by then.
    const { at, type } = await meanwhile(rows);
    let once = true;
    at.hooks.write = async () => {
      if (!once) return;
      once = false;
      await fs.writeFile(at.file, list([rows[0], ["甲", 9], rows[2], rows[3]]));
    };
    const answer = await type({ B4: "5" });
    assert.ok(answer.ok, "another row: read again, worked out again, both kept");
    assert.deepEqual([await at.shown(0, "B2"), await at.shown(0, "B4")], ["9", "5"]);
    at.hooks.write = async () => fs.writeFile(at.file, list([rows[0], ["甲", Math.random()], rows[2], ["丙", 5]]));
    const seen = await at.window();
    const never = await at.type("一", { B4: "6" }, { marks: Object.fromEntries(seen.rows.map(({ r, h }) => [r, h])), heads: seen.sheet.heads });
    assert.deepEqual([never.ok, never.reason, Boolean(never.message)], [false, "again", true], "a file written again and again: said, not written");
    at.sheets.close();
  }
  {
    // Written by another program right after: its file is the one shown then.
    const at = await desk(list(rows));
    await at.window();
    at.hooks.written = () => fs.writeFile(at.file, list([["别的"]]));
    assert.ok((await at.type("一", { B2: "5" })).ok);
    at.hooks.written = null;
    for (let left = 200; left > 0 && (await at.shown(0, "A1")) !== "别的"; left -= 1) await wait(20);
    assert.equal(await at.shown(0, "A1"), "别的");
    at.sheets.close();
  }
}

// ---------- V5 and what fails: nothing written, all of it said ----------
{
  const at = await desk(small());
  if (process.platform === "win32") {
    const holder = await fs.open(at.file, "r");
    await refuses(at, at.type("一", { A1: "2" }), "open", /Excel 正开着这个文件，关掉以后会自动存进去/, "open in another program");
    await holder.close();
    assert.ok((await at.type("一", { A1: "2" })).ok, "closed: written");
  }
  const lock = path.join(at.dir, "~$报表.xlsx");
  const mac = await desk(small(), { platform: "darwin" });
  await fs.writeFile(path.join(mac.dir, "~$报表.xlsx"), "owner");
  await refuses(mac, mac.type("一", { A1: "2" }), "open", /Excel 正开着/, "Excel's own lock beside it, where the system does not tell");
  assert.ok((await mac.type("一", { A1: "2" }, { anyway: true })).ok, "one left behind by an Excel that crashed: the reader's word");
  mac.sheets.close();
  await fs.rm(lock, { force: true });

  const failing = async (code, reason, sentence) => {
    at.hooks.write = () => { throw Object.assign(new Error(code), { code }); };
    await refuses(at, at.type("一", { B1: "77" }), reason, sentence, code);
    at.hooks.write = null;
  };
  await failing("ENOSPC", "space", /磁盘空间不够/);
  await failing("HELD", "open", /Excel 正开着/);
  await failing("EPERM", "busy", /占着/);
  await failing("READONLY", "readonly", /只读/);
  at.hooks.write = () => { throw new Error("a bug"); };
  await assert.rejects(at.type("一", { B1: "77" }), /a bug/, "what nobody foresaw is an error, not a sentence");
  at.hooks.write = null;
  for (const [answer, reason] of [[{ timedOut: true }, "time"], [{ failed: "gone" }, "time"], [{ result: { ok: false, reason: "check", detail: {} } }, "check"], [{ result: { ok: false, problem: "busy" } }, "open"], [{ result: { ok: false, reason: "something new" } }, "check"]]) {
    at.hooks.job = (type, own) => (type === "edit" ? answer : own);
    await refuses(at, at.type("一", { B1: "77" }), reason, /./, JSON.stringify(answer));
  }
  at.hooks.job = null;
  assert.ok((await at.type("一", { B1: "77" })).ok, "and after all that it writes");
  assert.equal(await at.shown(0, "C1"), "154");
  at.sheets.close();

  const without = await desk(small(), { originals: { keep: async () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); } } });
  await refuses(without, without.type("一", { A1: "2" }), "keep", /没能留下一份/, "the original not kept");
  without.sheets.close();
}
{
  // A job that comes back half: the worker's own check of what it made (the new file's sheet is not what was asked).
  const at = await desk(small());
  await fs.rm(at.file);
  const gone = await at.type("一", { A1: "2" });
  assert.deepEqual([gone.ok, gone.reason], [false, "missing"]);
  at.sheets.close();
}

// ---------- a sheet being read, a page asking meanwhile ----------
{
  const many = Array.from({ length: 30_000 }, (_, r) => row(r + 1, [num(`A${r + 1}`, r), fx(`B${r + 1}`, `A${r + 1}*2`, r * 2)])).join("");
  const at = await desk(zipBuffer(book({ sheets: [{ name: "一", xml: ws(many) }, { name: "二", xml: ws(row(1, [fx("A1", "SUM(一!B1:B30000)", 899970000)])) }] })));
  let asked = null;
  at.hooks.write = async () => { asked ??= at.sheets.rows("doc", { sheet: 1, from: 0, to: 5 }); await at.sheets.rows("doc", { sheet: 0, from: 0, to: 5 }); };
  const answer = await at.type("一", { A1: "1000" });
  assert.ok(answer.ok, answer.message);
  await asked;
  assert.equal(await at.shown(1, "A1"), "899972000", "a sheet asked for during the write is read from the file it leaves");
  assert.equal(await at.shown(0, "B1"), "2000");
  at.sheets.close();
}

// ---------- the originals ----------
{
  let clock = new Date(2026, 11, 27, 10).getTime();
  const data = path.join(temporary, "originals");
  const file = path.join(temporary, "原件.xlsx");
  const originals = createSheetOriginals({ data, keptCount: 3, keptBytes: 100, now: () => clock });
  const keep = async (id, text) => {
    await fs.writeFile(file, text);
    return originals.keep(id, file, { digest: sha(text) });
  };
  assert.equal(await originals.beside("a", file), null, "none kept yet");
  assert.equal(await keep("a", "早上"), true);
  assert.equal(await keep("a", "下午"), true);
  assert.deepEqual((await originals.list()).map(({ doc, day, name }) => [doc, day, name]), [["a", "2026-12-27", "原件.xlsx"]], "one a day");
  assert.equal(await createSheetOriginals({ data, now: () => clock }).keep("a", file, { digest: sha("下午") }), true);
  assert.equal((await originals.list()).length, 1, "another process the same day: none more");
  await fs.writeFile(file, "别的");
  assert.equal(await originals.keep("b", file, { digest: sha("不是它") }), false, "a file that is another by now is not the original");
  assert.equal((await fs.readdir(path.join(data, "workbooks"))).length, 2, "and nothing of it stays");
  const put = await originals.beside("a", file);
  assert.deepEqual([put.name, await fs.readFile(put.file, "utf8")], ["原件 改之前.xlsx", "早上"]);
  assert.equal((await originals.beside("a", file)).name, "原件 改之前 2.xlsx", "never over anything");
  for (const [day, id] of [[28, "a"], [29, "b"], [30, "c"], [31, "d"]]) {
    clock = new Date(2026, 11, day, 9).getTime();
    assert.equal(await keep(id, id.repeat(20)), true);
  }
  assert.deepEqual((await originals.list()).map(({ doc }) => doc), ["d", "c", "b"], "three at most, the oldest gone");
  clock += 1000;
  assert.equal(await keep("e", "e".repeat(500)), true);
  assert.deepEqual((await originals.list()).map(({ doc }) => doc), ["e"], "within the bytes at most, the newest always");
}
await stopSheetPool();
console.log(`sheet-write: ${walked.map(({ taken }) => taken).join(" and ")} edits at random of two workbooks, after each the pages' cells those of the file read anew and nothing read again, every step taken back to the same XML (V7); what may not be changed and why (V8); another program's writes (V6), another's hold of the file (V5), a full disk, a worker that fails; two edits at once, a request sent twice; the originals.`);

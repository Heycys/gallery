import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { anewOf, givenOf, openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { STYLES, book, fx, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { budget } from "../fixtures/xlsx/colors.mjs";
import { entriesOf } from "../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { BUILTIN_EN, BUILTIN_ZH, formatValue } from "../../src/formats/xlsx/display.mjs";
import { NUMBER_KINDS, lookOfFormat, numberOf, shownDecimals, withDecimals } from "../../src/formats/xlsx/looks.mjs";
import { formatWritten } from "../../src/formats/xlsx/patch/index.mjs";
import { ALIGNS } from "../../src/formats/xlsx/patch/xf.mjs";
import { lettersOf } from "../../src/formats/xlsx/sheet.mjs";
import { SHEET_COLORS } from "../../src/shared/sheet-colors.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// How the cells of a workbook look, changed (src/formats/xlsx/looks.mjs, src/server/sheet-looks.mjs; docs/folders.md "Editing a workbook",
// "A look"), through the real workers and the real disk write:
//   - the codes: one decimal more or fewer of every built-in format and of others, what the menu's eight are, each one Excel opens;
//   - what a page is given right after is what a server that reads the file anew gives, of every kind of cell (the first cell of a shared
//     formula and those after it, an array's, a formula with no result, a table's, a pivot table's, a merged area's, empty ones): what a
//     cell holds, its formula and its result stay; looks and words at random, one on another, and every step back to the first bytes;
//   - selections with both, "toggle", decimals of several formats at once; colours over the ones a maker gave (a theme's, a gradient), and none of them;
//   - a protected sheet, one that lets formats be changed, a workbook calculated as displayed, too many cells, what is no look;
//   - another page's words, another program's write; a step back, on again, and after another edit.

const colourOf = (name, of) => SHEET_COLORS.find((each) => each.name === name)?.[of] ?? null;
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-looks-")));
const base = await fs.readFile(path.join(EDIT_DIR, "base.xlsx"));
let folders = 0;
const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, options);
const lookAt = (at, sheet, addresses, look, more = {}) =>
  at.sheets.edit("doc", { kind: "look", sheet, version: at.sheets.version("doc"), view: "one", cells: addresses.map(placeOf), look, ...more });

// ---------- the codes ----------
{
  const more = (code) => withDecimals(code, 1);
  const fewer = (code) => withDecimals(code, -1);
  for (const [code, up, down] of [
    ["0", "0.0", null], ["0.00", "0.000", "0.0"], ["0.0", "0.00", "0"], ["#,##0.00", "#,##0.000", "#,##0.0"], ["0%", "0.0%", null], ["0.00E+00", "0.000E+00", "0.0E+00"],
    ["0.##", "0.###", "0.#"], ['"约"0.0"元"', '"约"0.00"元"', '"约"0"元"'], ["#,##0,", "#,##0.0,", null], ["0.0,", "0.00,", "0,"],
    ['_ ¥* #,##0.00_ ;_ ¥* -#,##0.00_ ;_ ¥* "-"??_ ;_ @_ ', '_ ¥* #,##0.000_ ;_ ¥* -#,##0.000_ ;_ ¥* "-"??_ ;_ @_ ', '_ ¥* #,##0.0_ ;_ ¥* -#,##0.0_ ;_ ¥* "-"??_ ;_ @_ '],
    ["[$¥-804]#,##0.0;[Red][$¥-804]-#,##0.0", "[$¥-804]#,##0.00;[Red][$¥-804]-#,##0.00", "[$¥-804]#,##0;[Red][$¥-804]-#,##0"], ['0.0;;"零"', '0.00;;"零"', '0;;"零"'],
    ["0.000000000000000", null, "0.00000000000000"],
  ]) assert.deepEqual([more(code).code ?? null, fewer(code).code ?? null], [up, down], code);
  assert.deepEqual([more("0.000000000000000"), fewer("0")], [{ why: "most" }, { why: "least" }]);
  for (const code of ["General", "@", "yyyy/m/d", "h:mm:ss", "mm:ss.0", "# ?/?", "# ??/??", ";;;", "000-0000", '"共"', "[h]:mm"]) assert.deepEqual([more(code), fewer(code)], [{ why: "none" }, { why: "none" }], code);
  // Of the built-in formats every one that shows a number can be given a decimal, and is one that is written (but 48, Excel's ##0.0E+0).
  for (const list of [BUILTIN_ZH, BUILTIN_EN]) {
    list.forEach((code, id) => {
      const { code: made } = more(code);
      if (!made) return;
      assert.equal(formatWritten(made), id !== 48, `${id} ${code}: ${made}`);
      if (id !== 48) assert.equal(formatValue(made, 1234.5).replace(/[^\d]/g, "").length, formatValue(code, 1234.5).replace(/[^\d]/g, "").length + 1, `${id} ${made}`);
    });
  }
  const kind = (code) => lookOfFormat(null, { codeOf: () => code }, 0).number;
  for (const lang of ["zh", "en"]) {
    for (const each of NUMBER_KINDS) {
      const number = numberOf(each, { lang });
      const code = typeof number === "number" ? (lang === "zh" ? BUILTIN_ZH : BUILTIN_EN)[number] : number;
      assert.ok(formatWritten(code), code);
      assert.equal(kind(code), each, `${each} is seen as what it is: ${code}`);
    }
  }
  assert.deepEqual(NUMBER_KINDS.map((each) => numberOf(each)), ["General", "0.00", "#,##0.00", '"¥"#,##0.00;"¥"\\-#,##0.00', "0.00%", 14, 21, "@"]);
  assert.deepEqual([numberOf("date", { formats: [[14, "0"]] }), numberOf("time", { formats: [[21, "0"]] }), numberOf("money", { lang: "en" })], ["yyyy/m/d", "h:mm:ss", '"$"#,##0.00;\\-"$"#,##0.00'], "an id the file means something else by is not used");
  assert.deepEqual(["0.0;-0.0", "[Red]0", "# ?/?", ";;;", 'yyyy"年"m"月"', "上午/下午h\"时\"", "[$-804]General", "$0", "_ * #,##0_ "].map(kind), ["number", "number", null, null, "date", "time", "general", "money", "thousands"]);
  assert.deepEqual(["12", "-1.50", "1.2E+20", "5E-7", "TRUE", "", "2026/1/1"].map(shownDecimals), [{ places: 0, exponent: false }, { places: 2, exponent: false }, { places: 1, exponent: true }, { places: 0, exponent: true }, null, null, null]);
}

// ---------- what a cell holds stays; the pages have what the file says ----------
const placesIn = (page, sheet) => new Map(page[sheet].rows.flatMap((each) => each.cells.map((cell) => [`${each.r}:${cell.c}`, cell])));
/** What the pages have is what a server that reads the file anew gives them. */
async function same(at, count, about) {
  const live = await givenOf(at.sheets, count);
  const anew = anewOf(at);
  const fresh = await givenOf(anew, count);
  anew.close();
  assert.deepEqual(live, fresh, about);
  return live;
}
{
  const at = await desk(base);
  const names = (await at.sheets.page("doc")).book.sheets.map(({ name }) => name);
  const first = await givenOf(at.sheets, names.length);
  const taken = [];
  for (const [sheet, addresses, look] of [
    ["销售", ["E2"], { bold: true }], // the first cell of a shared formula
    ["销售", ["E4", "E5"], { italic: true }], // two of those after it
    ["销售", ["E2", "E3"], { number: "money" }],
    ["销售", ["E4", "A1", "C12", "K2"], { align: "center" }],
    ["销售", ["E4", "B3"], { align: "right" }],
    ["销售", ["E2", "E4", "A1", "J2", "W31"], { ink: "red" }],
    ["销售", ["E3", "E4", "A1", "K2", "V30"], { ground: "yellow" }],
    ["销售", ["E4", "V30"], { ground: "none", ink: "auto", bold: true }],
    ["销售", ["J2"], { bold: true }], ["销售", ["J3"], { bold: true, italic: true }], // an array's
    ["销售", ["K2", "K3"], { bold: true }], // a dynamic array's
    ["销售", ["A1", "C12"], { italic: true }], // a table's header and totals
    ["销售", ["C2", "D3", "O2"], { decimals: 1 }],
    ["模型", ["A1", "B6"], { bold: true }], // several fonts in a cell, a data table
    ["透视", ["A4", "B5"], { bold: true }],
    ["销售", ["V30", "W31"], { bold: true }], // nothing there
  ]) {
    const about = `${sheet} ${addresses} ${JSON.stringify(look)}`;
    const index = names.indexOf(sheet);
    if (index < 0) continue;
    const before = await givenOf(at.sheets, names.length);
    at.jobs.length = 0;
    const answer = await lookAt(at, sheet, addresses, look);
    assert.ok(answer.ok && !answer.same, `${about}: ${answer.reason} ${answer.message}`);
    assert.deepEqual([at.jobs.filter((job) => ["sheet", "book", "hash"].includes(job)), answer.changed, answer.more], [[], [], false], `${about}: one job, no sheet read again, no other cell another`);
    const after = await same(at, names.length, about);
    // The cells asked: their value as the bar has it, their formula. Every other cell just as it was.
    const [was, is] = [placesIn(before, index), placesIn(after, index)];
    assert.deepEqual([...is.keys()], [...was.keys()], `${about}: no cell came or went`);
    const asked = new Set(addresses.map(placeOf).map(({ r, c }) => `${r}:${c}`));
    if (look.align) for (const key of asked) assert.equal(is.get(key).a, look.align, `${about}: ${key}`);
    for (const [key, cell] of is) {
      const { b: bold, i: italic, k: ink = null, ...rest } = cell;
      const { b, i, k = null, ...old } = was.get(key);
      if (!asked.has(key)) assert.deepEqual(cell, was.get(key), `${about}: ${key} is as it was`);
      else if (look.number === undefined && look.decimals === undefined) assert.deepEqual([rest, bold === 1, italic === 1, ink], [{ ...old, a: look.align ?? old.a }, look.bold ?? b === 1, look.italic ?? i === 1, look.ink ? colourOf(look.ink, "ink") : k], `${about}: ${key} but for its look`);
    }
    const cards = (page) => page[index].cards.map(({ address, value, formula, state }) => [address, value, formula, state]);
    assert.deepEqual(cards(after), cards(before), `${about}: what the bar says`);
    after.forEach((each, i) => i !== index && assert.deepEqual(each, before[i]));
    taken.push(answer.back);
  }
  assert.deepEqual([await at.shown(0, "E2"), (await at.window(0)).rows.find(({ r }) => r === 1).cells.find(({ c }) => c === 4).b], [formatValue(numberOf("money"), 10), 1], "a shared formula's result in the new format");
  const last = await givenOf(at.sheets, names.length);
  for (const step of taken.toReversed()) assert.ok((await at.step(step)).ok);
  assert.deepEqual(await givenOf(at.sheets, names.length), first, "every step back: the pages have what they had");
  const [was, is] = [await entriesOf(base), await entriesOf(await at.bytes())];
  assert.deepEqual([...is.keys()].sort(), [...was.keys()].sort());
  for (const [part, entry] of was) assert.equal(await is.get(part).text(), await entry.text(), `${part} as it was`);
  assert.notDeepEqual(first, last);
  at.sheets.close();
}
// Looks and words at random, one on another: after each, the page and the file the same; and all of it back.
for (const [name, seed, steps] of [["base", 5, 60], ["strict", 3, 24]]) {
  let state = seed;
  const next = () => (state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0) / 2 ** 32;
  const upTo = (most) => Math.floor(next() * most);
  const pick = (list) => list[upTo(list.length)];
  const bytes = await fs.readFile(path.join(EDIT_DIR, `${name}.xlsx`));
  const at = await desk(bytes);
  const names = (await at.sheets.page("doc")).book.sheets.map((sheet) => sheet.name);
  await givenOf(at.sheets, names.length);
  const taken = [];
  let looks = 0;
  for (let step = 0; step < steps; step += 1) {
    const sheet = pick(names);
    const addresses = [...new Set(Array.from({ length: 1 + upTo(6) }, () => `${lettersOf(upTo(20))}${1 + upTo(20)}`))];
    const words = next() < 0.35;
    const look = pick([{ bold: "toggle" }, { italic: "toggle" }, { bold: true, italic: false }, { decimals: 1 }, { decimals: -1 }, ...ALIGNS.map((align) => ({ align })), ...["auto", "blue", "red"].map((ink) => ({ ink })), ...["none", "yellow", "green"].map((ground) => ({ ground })), ...NUMBER_KINDS.map((number) => ({ number }))]);
    const answer = words ? await at.type(sheet, Object.fromEntries(addresses.map((each) => [each, pick(["", "12.5", "50%", "字", "2026-12-24"])]))) : await lookAt(at, sheet, addresses, look);
    const about = `${name} ${step}: ${sheet} ${addresses} ${JSON.stringify(look)}`;
    if (!answer.ok) {
      assert.ok(answer.message, `${about}: ${JSON.stringify(answer)}`);
      if (!words) assert.ok(["decimals", "decimals-code", "look-locked"].includes(answer.reason), `${about}: ${answer.reason}`);
      continue;
    }
    if (answer.same) continue;
    taken.push(answer.back);
    if (!words) looks += 1;
    const live = await givenOf(at.sheets, names.length);
    const anew = anewOf(at);
    const fresh = await givenOf(anew, names.length);
    anew.close();
    fresh.forEach(({ extent, ...rest }, index) => {
      const { extent: _, ...own } = live[index];
      assert.deepEqual({ ...own, rows: own.rows.slice(0, rest.rows.length) }, rest, `${about}: ${names[index]}`);
    });
  }
  assert.ok(looks > steps / 8, `${name}: ${looks} looks written`);
  for (const step of taken.reverse()) assert.ok((await at.step(step)).ok);
  const [was, is] = [await entriesOf(bytes), await entriesOf(await at.bytes())];
  for (const [part, entry] of was) assert.equal(await is.get(part).text(), await entry.text(), `${name}: ${part} as it was`);
  at.sheets.close();
}

// ---------- selections ----------
const small = (rows, { head = "", tail = "", ...extra } = {}) => zipBuffer(book({ sheets: [{ name: "一", xml: ws(rows, { head, tail }) }], styles: STYLES, ...extra }));
const cellsOf = async (at) => Object.fromEntries((await at.window()).rows.flatMap(({ r, cells }) => cells.map((cell) => [`${lettersOf(cell.c)}${r + 1}`, cell])));
{
  // A1 bold (5), B1 not, C1 empty, A2 a percent, B2 a date, C2 with thousands, D2 a text, E2 General 1/3, F2 a formula with no result, G2 1E+20
  const at = await desk(small(row(1, [inl("A1", "头", 5), num("B1", 5)]) + row(2, [num("A2", 0.256, 2), num("B2", 46000, 1), num("C2", 1234.567, 4), inl("D2", "字"), num("E2", 1 / 3), fx("F2", "A2*2", null), num("G2", "1.2E+20")])));
  const bolds = async () => Object.entries(await cellsOf(at)).filter(([, cell]) => cell.b).map(([address]) => address);
  await lookAt(at, "一", ["A1", "B1", "C1"], { bold: "toggle" });
  assert.deepEqual(await bolds(), ["A1", "B1"], "some are, some not: all of them are");
  let ready = await at.sheets.edit("doc", { kind: "ready", sheet: "一", r: 0, c: 2 });
  assert.deepEqual(ready.look, { bold: true, italic: false, align: "auto", number: "general", ink: "auto", ground: "none" }, "the empty one too: what is typed there is bold");
  assert.equal((await at.type("一", { C1: "9" })).cells[0].cell.b, 1);
  await lookAt(at, "一", ["A1", "B1", "C1", "D1"], { bold: "toggle" });
  assert.deepEqual(await bolds(), [], "all that hold something are: none is");
  await lookAt(at, "一", ["H9", "I9"], { italic: "toggle" });
  ready = await at.sheets.edit("doc", { kind: "ready", sheet: "一", r: 8, c: 8 });
  assert.equal(ready.look.italic, true, "only empty ones");
  assert.deepEqual((await lookAt(at, "一", ["H9"], { italic: true })), { ok: true, same: true, version: at.sheets.version("doc"), sheet: 0 }, "already so: not written");

  const words = async () => Object.fromEntries(Object.entries(await cellsOf(at)).filter(([address]) => address.endsWith("2")).map(([address, cell]) => [address, cell.s ?? cell.t]));
  assert.deepEqual(await words(), { A2: "26%", B2: "2025/12/9", C2: "1,234.57", D2: "字", E2: "0.333333333", F2: "uncalculated", G2: "1.2E+20" });
  const row2 = ["A2", "B2", "C2", "D2", "E2", "F2", "G2"];
  await lookAt(at, "一", row2, { decimals: 1 });
  assert.deepEqual(await words(), { A2: "25.6%", B2: "2025/12/9", C2: "1,234.567", D2: "字", E2: "0.3333333333", F2: "uncalculated", G2: "1.20E+20" }, "each in its own format; a date, a text and what shows no number stay");
  await lookAt(at, "一", row2, { decimals: -1 });
  const least = await (async () => {
    for (;;) {
      const answer = await lookAt(at, "一", ["A2", "B2", "D2"], { decimals: -1 });
      if (!answer.ok) return answer;
    }
  })();
  assert.deepEqual([least.reason, least.message, (await words()).A2], ["decimals", "已经没有小数位了", "26%"]);
  assert.deepEqual([(await lookAt(at, "一", ["B2", "D2", "F2", "Z9"], { decimals: 1 })).message], ["选中的格子里没有能增减小数位的数"]);
  await lookAt(at, "一", ["B1", "C1"], { number: "general" });
  await at.type("一", { B1: "5", C1: "1.25" });
  await lookAt(at, "一", ["B1", "C1"], { decimals: 1 });
  const both = await cellsOf(at);
  assert.deepEqual([both.B1.t, both.C1.t], ["5.000", "1.250"], "the numbers in General all as many");
  await lookAt(at, "一", ["B1"], { number: "text" });
  assert.deepEqual([(await cellsOf(at)).B1.t, (await at.type("一", { B1: "007" })).cells[0].cell], ["5", { c: 1, t: "007", y: "text", a: "left" }], "a text's format: what is typed next is a text");
  // Across: a number at the right by itself, a text at the left, an empty one as it is typed into; one its maker centered back to automatic.
  const sides = async (...addresses) => addresses.map((address) => both2[address]?.a ?? null);
  let both2 = null;
  const sided = async (addresses, align) => {
    const answer = await lookAt(at, "一", addresses, { align });
    assert.ok(answer.ok, answer.message);
    both2 = await cellsOf(at);
    return sides("A1", "C1", "E2", "H1");
  };
  assert.deepEqual(await sided(["A1", "C1", "E2", "H1"], "center"), ["center", "center", "center", null]);
  assert.equal((await at.type("一", { H1: "8" })).cells[0].cell.a, "center", "typed where nothing was");
  assert.equal((await at.sheets.edit("doc", { kind: "ready", sheet: "一", r: 0, c: 7 })).look.align, "center");
  assert.deepEqual(await sided(["A1", "C1", "E2", "H1"], "left"), ["left", "left", "left", "left"]);
  assert.deepEqual(await sided(["A1", "C1", "E2", "H1"], "auto"), ["left", "right", "right", "right"], "as Excel puts them");
  assert.deepEqual(await lookAt(at, "一", ["A1", "E2"], { align: "auto" }), { ok: true, same: true, version: at.sheets.version("doc"), sheet: 0 }, "already so: not written");
  // Colours: of words and with nothing in them; typed into after; back to none.
  const inked = await lookAt(at, "一", ["A1", "H9"], { ink: "purple", ground: "green" });
  assert.deepEqual(inked.cells.map(({ g, cell }) => [g, cell?.k ?? null]), [["cfead9", "9462b0"], ["cfead9", null]]);
  assert.deepEqual((await at.type("一", { H9: "字" })).cells.map(({ g, cell }) => [g, cell.k]), [["cfead9", "9462b0"]], "typed where nothing was");
  assert.deepEqual((await lookAt(at, "一", ["A1", "H9", "I9"], { ink: "auto", ground: "none" })).cells.map(({ r, c, g = null, cell }) => [r, c, g, cell.k ?? null]), [[0, 0, null, null], [8, 7, null, null]], "none again; the one that has none is not written");
  // English: its own money.
  at.hooks.lang = () => "en";
  const dollars = await lookAt(at, "一", ["C2"], { number: "money" });
  assert.equal(dollars.cells[0].cell.t, "$1,234.57");
  at.hooks.lang = null;
  await at.step(dollars.back);
  await same(at, 1, "and as the file is read anew");
  at.sheets.close();
}

{
  // A budget's own colours: another given to one of them, none; what is not asked stays as the file says it.
  const bytes = zipBuffer(budget());
  const at = await desk(bytes);
  const readyAt = async (address) => (await at.sheets.edit("doc", { kind: "ready", sheet: "预算", ...placeOf(address) })).look;
  const own = async (address) => {
    const { ink, ground } = await readyAt(address);
    return [ink, ground];
  };
  assert.deepEqual([await own("A1"), await own("C3"), await own("F3"), await own("F9"), await own("G7"), await own("H5"), await own("A3")], [["ffffff", "203764"], ["auto", "fff2cc"], ["666666", "none"], ["auto", null], ["auto", "bfbfbf"], ["auto", "e2efda"], ["auto", "none"]], "what they have, a gradient said to be another; blank cells by their row and column");
  const written = async () => (await entriesOf(await at.bytes())).get("xl/styles.xml").text();
  const before = await written();
  const steps = [];
  const give = async (addresses, look) => {
    const answer = await lookAt(at, "预算", addresses, look);
    assert.ok(answer.ok, answer.message);
    if (answer.back) steps.push(answer.back);
    return answer;
  };
  assert.deepEqual((await give(["C3", "D4", "F9", "G7", "H5", "B9"], { ground: "blue" })).cells.map(({ g }) => g), Array(6).fill("cde5fb"));
  assert.equal(((await written()).match(/<fill>/g) ?? []).length, (before.match(/<fill>/g) ?? []).length + 1, "one fill for all of them");
  const page = await same(at, 1, "as the file read anew");
  assert.deepEqual([page[0].rows[2].g, page[0].merges.find(({ area }) => area[0] === 8).g], [[2, 2, "cde5fb", 3, 3, "fff2cc", 7, 7, "e2efda"], "cde5fb"], "the one cell of the area, the merged area");
  assert.deepEqual([(await give(["A1", "F9", "G7", "H5"], { ground: "none" })).cells.map(({ g = null }) => g), await own("G7"), await own("G9")], [[null, null, null, null], ["auto", "none"], ["auto", "none"]], "none of it");
  assert.deepEqual([await own("A1"), (await give(["A1"], { ink: "auto" })).cells[0].cell.k ?? null], [["ffffff", "none"], null], "white words left without their ground, then as any");
  // The gradient is there to be taken away, though it is not shown; a look of another kind leaves it.
  while (steps.length) assert.ok((await at.step(steps.pop())).ok);
  assert.equal(await written(), before, "all of it back");
  await give(["F9", "A1"], { bold: true, ink: "green" });
  assert.deepEqual([(await own("F9"))[1], (await own("A1"))[1]], [null, "203764"], "the gradient and the theme's blue stay");
  assert.equal((await give(["F9"], { ground: "none" })).same, undefined);
  assert.equal((await own("F9"))[1], "none");
  assert.equal((await give(["F9", "A3"], { ground: "none" })).same, true, "none already");
  at.sheets.close();
}

// ---------- refused ----------
const refuses = async (at, asked, reason, sentence) => {
  const before = await at.bytes();
  const answer = await asked;
  assert.deepEqual([answer.ok, answer.reason], [false, reason], JSON.stringify(answer).slice(0, 200));
  assert.match(answer.message ?? "", sentence);
  assert.ok(before.equals(await at.bytes()), `${reason}: the file does not move`);
};
{
  const at = await desk(base);
  await refuses(at, lookAt(at, "填报", ["B2"], { bold: true }), "look-locked", /受保护，也不让改格式/);
  await refuses(at, lookAt(at, "填报", ["B2"], { ground: "yellow" }), "look-locked", /受保护，也不让改格式/);
  const all = Array.from({ length: 10_001 }, (_, i) => ({ r: 100 + i, c: 0 }));
  await refuses(at, lookAt(at, "销售", [], { bold: true }, { cells: all }), "too-many", /10,000 格/);
  await refuses(at, lookAt(at, "没有这张", ["A1"], { bold: true }), "sheet", /不在文件里/);
  for (const look of [null, {}, { bold: 1 }, { number: "0.00" }, { number: "Money" }, { decimals: 2 }, { number: "text", decimals: 1 }, { align: "justify" }, { align: null }, { colour: "red" }, { ink: "cd4a41" }, { ink: "none" }, { ink: "brown" }, { ground: "auto" }, { ground: "ffff00" }, { ground: null }]) await refuses(at, lookAt(at, "销售", ["B2"], look), "body", /^/);
  await refuses(at, lookAt(at, "销售", [], { bold: true }, { cells: [{ r: 1, c: 1 }, { r: 1, c: 1 }] }), "body", /^/);
  await refuses(at, lookAt(at, "销售", [], { bold: true }, { cells: [{ r: -1, c: 1 }] }), "body", /^/);
  at.sheets.close();

  const rows = row(1, [num("A1", 1.25), num("B1", 2)]);
  const open = await desk(small(rows, { tail: '<sheetProtection sheet="1" objects="1" scenarios="1" formatCells="0"/>' }));
  assert.equal((await open.type("一", { A1: "3" })).reason, "locked");
  assert.ok((await lookAt(open, "一", ["A1"], { bold: true, number: "percent" })).ok, "a locked cell of a sheet that lets formats be changed, as in Excel");
  assert.deepEqual((await cellsOf(open)).A1, { c: 0, t: "125.00%", y: "number", a: "right", b: 1 });
  open.sheets.close();
}
{
  const at = await desk(small(row(1, [num("A1", 1.25)]), { calc: 'calcId="191029" fullPrecision="0"' }));
  await refuses(at, lookAt(at, "一", ["A1"], { decimals: -1 }), "as-shown", /改掉原来的数/);
  await refuses(at, lookAt(at, "一", ["A1"], { number: "percent" }), "as-shown", /改掉原来的数/);
  assert.ok((await lookAt(at, "一", ["A1"], { bold: true })).ok, "bold changes no number");
  at.sheets.close();
}

// ---------- a merged area, a formula with no result, a cell emptied ----------
{
  const at = await desk(base);
  const answer = await lookAt(at, "销售", ["M1", "N1", "M2", "N2"], { bold: true });
  assert.deepEqual([answer.ok, answer.cells.map(({ r, c }) => `${lettersOf(c)}${r + 1}`)], [true, ["M1"]], "a merged area's first cell");
  await at.type("销售", { C2: "100" }); // J2:J4 have no result now
  const before = (await at.type("销售", { A20: "x" })).uncalculated;
  const looked = await lookAt(at, "销售", ["J2", "J3", "E2"], { bold: true });
  assert.deepEqual([looked.uncalculated, looked.cells.find(({ c, r }) => c === 9 && r === 1).cell.s], [before, "uncalculated"], "still none, and still counted");
  await same(at, 4, "as the file says");
  await at.type("销售", { E3: "" });
  const [cleared] = (await lookAt(at, "销售", ["E3"], { italic: true })).cells;
  assert.equal(cleared.cell, null);
  assert.equal((await at.type("销售", { E3: "7" })).cells[0].cell.i, 1, "a cell emptied, then italic, then typed into");
  await same(at, 4, "as the file says too");
  at.sheets.close();
}

// ---------- others at it, and the steps ----------
{
  const rows = row(1, [inl("A1", "名"), num("B1", 1)]) + row(2, [inl("A2", "甲"), num("B2", 2)]) + row(3, [inl("A3", "乙"), num("B3", 3)]);
  const at = await desk(small(rows));
  const saw = at.sheets.version("doc");
  const marks = Object.fromEntries((await at.window()).rows.map(({ r, h }) => [r, h]));
  assert.ok((await lookAt(at, "一", ["B2"], { bold: true }, { view: "two" })).ok);
  assert.ok((await at.type("一", { B2: "20" }, { version: saw, marks, view: "one" })).ok, "words typed over a cell another page made bold: no conflict");
  assert.deepEqual((await cellsOf(at)).B2, { c: 1, t: "20", y: "number", a: "right", b: 1 }, "and bold still");
  assert.ok((await lookAt(at, "一", ["B2"], { italic: true }, { version: saw, marks, view: "two" })).ok, "a look over another page's words: they stay");
  assert.equal((await cellsOf(at)).B2.t, "20");
  assert.ok((await lookAt(at, "一", ["B3"], { number: "percent" }, { view: "two" })).ok);
  const typed = await at.type("一", { B3: "5" }, { version: saw, marks, view: "one" });
  assert.equal(typed.reason, "changed", "5 typed where another page has put a percent since would be 5%: asked");

  // Another program writes: the row as the page saw it takes the look, another does not.
  const seen = await at.window();
  const [now, { heads }] = [Object.fromEntries(seen.rows.map(({ r, h }) => [r, h])), seen.sheet];
  const version = at.sheets.version("doc");
  await fs.writeFile(at.file, small(row(1, [inl("A1", "名"), num("B1", 1)]) + row(2, [inl("A2", "新"), num("B2", 9)]) + row(3, [inl("A3", "乙"), num("B3", 3)])));
  await refuses(at, lookAt(at, "一", ["B2"], { bold: true }, { version, marks: now, heads }), "changed", /刚被别的程序改过/);
  assert.ok((await lookAt(at, "一", ["B1"], { bold: true }, { version, marks: now, heads })).ok);
  assert.deepEqual([(await cellsOf(at)).B1.b, (await cellsOf(at)).A2.t], [1, "新"], "beside the other program's");

  const one = await lookAt(at, "一", ["B1", "B2"], { number: "money" });
  const undone = await at.step(one.back);
  assert.deepEqual([undone.cells.map(({ cell }) => cell.t), (await cellsOf(at)).B1.t], [["1", "9"], "1"]);
  const again = await at.step(undone.back);
  assert.deepEqual(again.cells.map(({ cell }) => cell.t), ["¥1.00", "¥9.00"]);
  await same(at, 1, "made again");
  const back = await at.step(again.back);
  await lookAt(at, "一", ["A1"], { bold: true });
  assert.equal((await at.step(back.back)).reason, "moved-on");
  const twice = { request: "request-look-1" };
  const asked = await lookAt(at, "一", ["A3"], { bold: "toggle" }, twice);
  assert.deepEqual(await lookAt(at, "一", ["A3"], { bold: "toggle" }, twice), { ...asked, again: true }, "a request sent twice is one: not bold and off again");
  at.sheets.close();
}

// ---------- ten thousand cells ----------
{
  const at = await desk(small(Array.from({ length: 5_000 }, (_, r) => row(r + 1, [num(`A${r + 1}`, r + 0.5), num(`B${r + 1}`, r)])).join("")));
  await at.window();
  const cells = Array.from({ length: 10_000 }, (_, i) => ({ r: i >> 1, c: i & 1 }));
  const answer = await lookAt(at, "一", [], { bold: true, number: "thousands" }, { cells });
  assert.deepEqual([answer.ok, answer.cells.length, answer.cells.at(-1).cell], [true, 10_000, { c: 1, t: "4,999.00", y: "number", a: "right", b: 1 }]);
  assert.ok((await at.step(answer.back)).ok);
  assert.deepEqual((await cellsOf(at)).A1, { c: 0, t: "0.5", y: "number", a: "right" });
  at.sheets.close();
}

stopSheetPool();
console.log("sheet-looks: ok");

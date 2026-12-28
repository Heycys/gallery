import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { openWorkbook } from "../fixtures/xlsx/edit/calculator.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { RULES, WRITTEN_CELLS, rowsOf, writtenBook } from "../fixtures/xlsx/edit/rules.mjs";
import { book, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { createContext } from "../../src/formats/xlsx/formula/context.mjs";
import { KIND, addressOf, openPackage, textOf } from "../../src/formats/xlsx/index.mjs";
import { areaFor, createChoices, judge, readRules, ruleAt, rulesOf, sourceOf, writtenEntries } from "../../src/formats/xlsx/rules.mjs";
import { readZip } from "../../src/transfer/zip.mjs";

// The rules a workbook sets for its cells (data validation; src/formats/xlsx/rules.mjs), held to what a copy of Excel said of the same
// values (tests/fixtures/xlsx/edit/rules.mjs, answers/rules.json: Validation.Value of each cell):
//   - every rule of rules.xlsx, saved by Excel (lists written out, of cells, of another sheet, of names; whole and decimal numbers, dates,
//     times, lengths, each comparison, limits in cells), judges every value as Excel does, but for the differences named here, one by one;
//   - the rules of a workbook written by hand (attributes left out, two rules on a cell, limits that move), the same;
//   - what cannot be judged is said to be so, never that it stands or does not;
//   - what the file says besides is read: the workbook's own words, the style, a drop-down that is not shown;
//   - the rules are found after a hundred thousand rows without a cell being read, and for many cells as for one.

const answers = JSON.parse(fs.readFileSync(path.join(EDIT_DIR, "answers", "rules.json"), "utf8"));
const packageOf = (bytes, cut = Infinity) => {
  const entries = readZip(bytes).map(({ name, data }) => ({ name, size: data.length, data }));
  const pieces = function* pieces(data) {
    for (let at = 0; at < data.length; at += cut) yield data.subarray(at, Math.min(data.length, at + cut));
  };
  return openPackage({ entries, read: ({ data }) => data, stream: ({ data }) => Readable.from(cut === Infinity ? [data] : pieces(data)) }, { inflated: 0, most: 2 ** 30, check() {} });
};

// Workbook `bytes` with the rules of its first sheet: { rules, context, value(sheet, row, col), stands(address) }.
async function opened(bytes) {
  const open = await openWorkbook(bytes, { formulas: false });
  const rules = await readRules(packageOf(bytes), open.sheets[0].part);
  const context = createContext({ sheets: open.sheets.map(({ name }) => name), names: open.names });
  const value = (sheet, r, c) => {
    const cell = open.sheets[sheet].store.cell(r, c);
    if (!cell) return null;
    if (cell.kind === KIND.NONE) return undefined;
    return { [KIND.NUMBER]: () => cell.num, [KIND.BOOL]: () => cell.num === 1, [KIND.TEXT]: () => cell.text, [KIND.SHARED]: () => textOf(open.strings, cell.num), [KIND.ERROR]: () => ({ error: cell.text }) }[cell.kind]();
  };
  // A list, a limit, as the file has them now (the server's own way of it: tests/unit/sheet-rules.mjs).
  const listOf = (rule, r, c) => {
    const source = sourceOf(rule, "f1", 0, context);
    if (source.kind === "unclear") return null;
    if (source.kind === "value") {
      const own = createChoices({ written: true });
      for (const each of writtenEntries(source.value)) own.add(each);
      return own;
    }
    const area = areaFor(source, rule, r, c);
    if (area.r1 !== area.r2 && area.c1 !== area.c2) return null;
    const own = createChoices({ open: source.named && rule.blank });
    const { rows } = open.sheets[area.s].store.extent;
    if (area.r2 >= rows) own.add(null);
    for (let at = area.r1; at <= Math.min(area.r2, rows - 1); at += 1) for (let col = area.c1; col <= area.c2; col += 1) own.add(value(area.s, at, col));
    return own;
  };
  const limitOf = (rule, which, r, c) => {
    const source = sourceOf(rule, which, 0, context);
    if (source.kind === "unclear") return null;
    if (source.kind === "value") return { value: source.value };
    const area = areaFor(source, rule, r, c);
    const found = area.r1 === area.r2 && area.c1 === area.c2 ? value(area.s, area.r1, area.c1) : undefined;
    return found === undefined ? null : { value: found };
  };
  const stands = (address) => {
    const { row: r, col: c } = addressOf(address);
    const rule = ruleAt(rules, r, c);
    const own = value(0, r, c);
    if (!rule) return "no rule";
    if (own === null) return "empty";
    return judge(rule, own, { list: rule.type === "list" ? listOf(rule, r, c) : null, limits: [limitOf(rule, "f1", r, c), limitOf(rule, "f2", r, c)] });
  };
  return { rules, stands };
}

// Where Gallery says something else than Excel's own check, and why (rules.mjs says each).
const TAKEN = "an entry of a written list without its outer spaces";
const PATTERN = "a * typed is a *";
const UNJUDGED = "not judged";
const DIFFERS = {
  written: { "华南": [true, TAKEN], " 华南 ": [true, TAKEN], "华南 ": [true, TAKEN] },
  area: { "*": [false, PATTERN] },
  name: { "*": [false, PATTERN] },
};
/** The rules whose every value is not judged, and values whose length General's text is not certain of. */
const NONE_JUDGED = new Set(["name-two-columns", "limit-error", "custom", "list-indirect", "list-offset", "limit-worked-out"]);
const UNCERTAIN = new Map([["length-between", [1e20]], ["length-upto", [1e20]], ["length-from", [1e20]], ["length-of", [1e15, 1e20, 1.5e-7]]]);

// ---------- 1. the rules Excel saved ----------
{
  const { rules, stands } = await opened(fs.readFileSync(path.join(EDIT_DIR, "rules.xlsx")));
  assert.equal(rules.list.length, RULES.length, "every rule is read, the ones that point at another sheet too");
  const seen = { same: 0, unjudged: 0, differs: 0 };
  for (const [id, address, type, value, excel] of answers.values) {
    const said = stands(address);
    const about = `${id} ${address} ${JSON.stringify(value)}: Excel says ${excel}, Gallery ${said}`;
    if (type === "empty") {
      assert.equal(said, "empty", about); // (an emptied cell is never held to its rule)
      continue;
    }
    const [other] = DIFFERS[id]?.[value] ?? [];
    if (NONE_JUDGED.has(id) || UNCERTAIN.get(id)?.includes(value)) {
      assert.equal(said, null, about);
      seen.unjudged += 1;
    } else if (other !== undefined) {
      assert.deepEqual([said, excel], [other, !other], about);
      seen.differs += 1;
    } else {
      assert.equal(said, excel, about);
      seen.same += 1;
    }
  }
  assert.equal(seen.differs, 5, "the differences are the ones named");
  assert.ok(seen.same > 560, `${seen.same} values judged as Excel does`);

  // ---------- what the file says besides ----------
  const of = (id) => ruleAt(rules, rowsOf().find(({ rule }) => rule.id === id).row - 1, 1);
  assert.deepEqual([of("warning").style, of("warning").alert, of("warning").hint], ["warning", { title: "请确认", text: "一般只填是或否" }, { title: "填写说明", text: "是 或 否" }]);
  assert.equal(of("information").style, "information");
  assert.deepEqual([of("quiet").checks, of("written").checks], [false, true]);
  assert.deepEqual([of("quiet-hint").drops, of("quiet-hint").hint, of("written").drops], [false, null, true], "a drop-down not shown, a hint switched off");
  assert.deepEqual([of("written-not-blank").blank, of("written").blank], [false, true]);
  console.log(`  xlsx-rules: ${seen.same} values as Excel, ${seen.unjudged} not judged, ${seen.differs} otherwise on purpose`);
}

// ---------- 2. the rules written by hand ----------
{
  const { rules, stands } = await opened(writtenBook());
  assert.equal(answers.writtenOpens, true);
  assert.deepEqual(answers.written.map(([address]) => address), WRITTEN_CELLS);
  // (J: the outer spaces of an entry; L2 … the rest as Excel; N, O, P: a sum, a list that is gone, a name that is not there)
  const other = { J1: [true, TAKEN], J2: [true, TAKEN], N1: [null, UNJUDGED], N2: [null, UNJUDGED], O1: [null, UNJUDGED], O2: [null, UNJUDGED], P1: [null, UNJUDGED], P2: [null, UNJUDGED] };
  for (const [address, , value, type, excel] of answers.written) {
    if (value === null) continue;
    const said = stands(address);
    assert.equal(said, other[address] ? other[address][0] : excel, `${address} ${JSON.stringify(value)} (type ${type}): Excel says ${excel}, Gallery ${said}`);
  }
  const at = (address) => { const { row: r, col: c } = addressOf(address); return ruleAt(rules, r, c); };
  assert.equal(at("B1").checks, false, "showErrorMessage left out: a mistake is not said");
  assert.deepEqual([at("C1").type, at("C1").hint], ["none", { title: "只有提示", text: "说明" }]);
  assert.deepEqual(at("E6").at, [1, 3], "a rule's formulas are the top left cell's of all its areas");
  assert.equal(at("H2").f1, "1", "of two rules on one cell the first");
}

// ---------- 3. many cells, many rows, other prefixes ----------
{
  const rows = Array.from({ length: 30_000 }, (_, at) => row(at + 1, [num(`A${at + 1}`, at), num(`B${at + 1}`, at)])).join("");
  const rule = (attributes, body, tag = "dataValidation") => `<${tag} type="whole" showErrorMessage="1" ${attributes}>${body}</${tag}>`;
  const tail = `<dataValidations count="2">${rule('sqref="A1:A20000 C5"', "<formula1>1</formula1><formula2>9</formula2>")}${rule('sqref="A1:B30000" errorTitle="a_x000a_b" error="1 &lt; 2&#10;x"', "<formula1>1</formula1><formula2>5</formula2>")}</dataValidations>`;
  const more = `<extLst><ext xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}"><x14:dataValidations xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main" count="1">${rule("", "<x14:formula1><xm:f>S!$A$1</xm:f></x14:formula1><x14:formula2><xm:f>S!$A$2</xm:f></x14:formula2><xm:sqref>D1:D4 E1</xm:sqref>", "x14:dataValidation")}</x14:dataValidations></ext></extLst>`;
  const xml = ws(rows, { tail: tail + more });
  const read = async (text) => readRules(packageOf(zipBuffer(book({ sheets: [{ name: "S", xml: text }] }))), "xl/worksheets/sheet1.xml");
  const rules = await read(xml);
  assert.deepEqual(rules.list.map(({ f1, f2 }) => [f1, f2]), [["1", "9"], ["1", "5"], ["S!$A$1", "S!$A$2"]]);
  assert.deepEqual(rules.list[1].alert, { title: "a\nb", text: "1 < 2\nx" });
  assert.deepEqual([...rules.areas], [0, 0, 19_999, 0, 0, 4, 2, 4, 2, 0, 0, 0, 29_999, 1, 1, 0, 3, 3, 3, 2, 0, 4, 0, 4, 2]);
  // the same with the tag of the cells' end written other ways, and where the reader finds none of them
  const prefixed = (await read(xml.replace("<worksheet xmlns=", "<x:worksheet xmlns:x=").replace(/<(\/?)(sheetData|dataValidations?|formula[12]|worksheet|row|c|v|extLst|ext)\b(?!:)/g, "<$1x:$2"))).list;
  assert.deepEqual(prefixed.map(({ f1 }) => f1), ["1", "1", "S!$A$1"]);
  assert.equal((await read(ws("", { tail }).replace("<sheetData></sheetData>", "<sheetData />"))).list.length, 2);
  // and cut anywhere: a tag across two blocks, or several
  const small = zipBuffer(book({ sheets: [{ name: "S", xml: ws(row(1, [num("D1", 1)]), { tail: tail + more }) }] }));
  for (const cut of [1, 5, 13, 63, 64, 65, 127, 129, 200, 331]) assert.deepEqual((await readRules(packageOf(small, cut), "xl/worksheets/sheet1.xml")).list, rules.list, `blocks of ${cut}`);
  // many cells asked at once are answered as each one alone is
  const cells = Array.from({ length: 3_000 }, (_, at) => ({ row: (at * 7_919) % 31_000, col: at % 6 })).filter((each, at, all) => all.findIndex((other) => other.row === each.row && other.col === each.col) === at);
  const work = rulesOf(rules, cells);
  let step = work.next();
  while (!step.done) step = work.next();
  cells.forEach(({ row: r, col: c }, at) => assert.equal(step.value[at], ruleAt(rules, r, c), `${r}, ${c}`));
}

// ---------- 4. what a rule says without a file ----------
{
  const context = createContext({ sheets: ["S"], names: [{ name: "外", sheet: null, text: "[1]S!$A$1:$A$3" }, { name: "常数", sheet: null, text: "5" }] });
  const source = (f1, at = [0, 0]) => sourceOf({ f1, at }, "f1", 0, context);
  for (const text of ["[1]S!$A$1:$A$3", "外", "INDIRECT(A1)", "A1:A3,B1:B3", "没有", "SUM(A1:A3)", "", "1+", "不在!$A$1"]) assert.equal(source(text).kind, "unclear", text);
  assert.deepEqual([source("-5").value, source("50%").value, source("常数").value, source('"a,b"').value, source("TRUE").value], [-5, 0.5, 5, "a,b", true]);
  assert.deepEqual(areaFor(source("$B2:$B$9", [4, 2]), { at: [4, 2] }, 6, 5), { s: 0, r1: 3, c1: 1, r2: 8, c2: 1 });
  assert.equal(judge({ type: "list" }, "x"), null);
  assert.equal(judge({ type: "whole", op: "equal" }, 5, { limits: [null] }), null, "a limit whose result is not known");
  const list = createChoices();
  list.add("甲");
  list.add(undefined);
  assert.deepEqual([list.has("甲"), list.has("乙")], [true, null], "one entry not known: what is not found may be it");
}

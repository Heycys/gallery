import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { RULES } from "../fixtures/xlsx/edit/rules.mjs";
import { book, fx, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// The rules of a workbook's cells held on the server (src/server/sheet-rules.mjs; docs/folders.md "Editing a workbook", "The rules of
// cells"), through the real workers and the real disk write:
//   - what a list or a limit does not allow is refused in a sentence and the file does not move, a pasted block whole; what it allows is
//     written; an emptied cell never held to it; what the file already holds left alone, an undo's too;
//   - every value Excel was asked of (tests/fixtures/xlsx/edit/rules.xlsx) typed again: written or refused as Excel says;
//   - a rule that warns asks, and is written once answered; one whose message is switched off says nothing; one nobody can judge is written
//     and said so;
//   - lists and limits are read as the edit leaves them: changed by the same block, by a formula that follows it, on a sheet nobody opened;
//   - what a chosen cell says of its rule, and the entries of its list with the words that give each.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-rules-")));
let folders = 0;
const desk = (bytes, options) => openDesk(path.join(temporary, `b${(folders += 1)}`), bytes, options);
/** A refusal by a rule: its cells and its sentence, the file as it was. */
async function refuses(at, asked, sentence, cells = null, about = String(sentence)) {
  const before = await at.bytes();
  const { mtimeMs } = await fs.stat(at.file);
  const answer = await asked;
  assert.deepEqual([answer.ok, answer.reason], [false, "rule"], `${about}: ${JSON.stringify(answer).slice(0, 300)}`);
  assert.match(answer.message, sentence, about);
  if (cells) assert.deepEqual(answer.cells.map(({ r, c }) => `${String.fromCharCode(65 + c)}${r + 1}`), cells, about);
  assert.ok(before.equals(await at.bytes()) && mtimeMs === (await fs.stat(at.file)).mtimeMs, `${about}: the file does not move`);
  return answer;
}
const written = async (asked, about = "") => {
  const answer = await asked;
  assert.equal(answer.ok, true, `${about} ${JSON.stringify(answer).slice(0, 300)}`);
  return answer;
};

// ---------- 1. the case it began with ----------
{
  const at = await desk(await fs.readFile(path.join(EDIT_DIR, "base.xlsx")));
  await refuses(at, at.type("销售", { B14: "101" }), /^只能填 1 到 100 的整数$/, ["B14"]);
  await refuses(at, at.type("销售", { B14: "5.5" }), /1 到 100/);
  await refuses(at, at.type("销售", { B14: "'5" }), /1 到 100/, null, "a text of digits is no number");
  await refuses(at, at.type("销售", { A14: "清单外项目" }), /^只能填清单里有的：华东、华北、华南$/, ["A14"]);
  await refuses(at, at.type("销售", { C14: "2025-12-31" }), /^只能填 2026-01-01 到 2026-12-31 的日期$/, ["C14"]);
  const several = await refuses(at, at.type("销售", { A14: "别处", B14: "101", C14: "2026-06-01" }), /^有 2 格不合这个表里的规则，所以都没有写$/, ["A14", "B14"], "a pasted block is written whole or not at all");
  assert.match(several.cells[1].message, /1 到 100/, "each cell says its own");
  assert.equal(several.ask, undefined);
  const done = await written(at.type("销售", { A14: "华北", B14: "100", C14: "2026-06-01" }));
  assert.equal(done.unchecked, undefined);
  await written(at.type("销售", { A14: "", B14: "" }), "an emptied cell");
}

// ---------- 2. every value Excel was asked of ----------
{
  const answers = JSON.parse(await fs.readFile(path.join(EDIT_DIR, "answers", "rules.json"), "utf8"));
  const at = await desk(await fs.readFile(path.join(EDIT_DIR, "rules.xlsx")));
  const all = answers.values.filter(([, , type]) => type !== "empty");
  const cell = ([, address, type, value], sheet = "规则") => ({ sheet, ...placeOf(address), ...(type === "number" || type === "boolean" ? { value } : { text: type === "string" ? `'${value}` : value }) });
  const edit = (cells, more = {}) => at.sheets.edit("doc", { kind: "cells", current: true, cells, ...more });
  // (emptied first, all at once: what a cell already holds is left alone, right or wrong)
  await written(edit(all.map(([, address]) => ({ sheet: "规则", ...placeOf(address), value: null }))), "every value emptied");
  const otherwise = new Map([["written", ["华南", " 华南 ", "华南 "]], ["area", ["*"]], ["name", ["*"]]]);
  const loose = new Set(["name-two-columns", "limit-error", "custom", "list-indirect", "list-offset", "limit-worked-out", "quiet"]); // not judged, or its message switched off
  const uncertain = new Set([1e20, 1e15, 1.5e-7]);
  const stand = (each) => {
    const [id, , , value, excel] = each;
    return loose.has(id) || (id.startsWith("length") && uncertain.has(value)) ? true : otherwise.get(id)?.includes(value) ? !excel : excel;
  };
  let held = 0;
  for (const each of all) {
    if (stand(each)) continue;
    const answer = await edit([cell(each)]);
    assert.deepEqual([answer.ok, answer.reason], [false, "rule"], `${each[0]} ${each[1]} ${JSON.stringify(each[3])}: Excel does not let it stand`);
    held += 1;
  }
  const good = all.filter(stand);
  const answer = await written(edit(good.map((each) => cell(each))), "all of them that stand, in one edit");
  assert.ok(held > 300 && good.length > 300, `${held} refused, ${good.length} written`);
  assert.equal(answer.unchecked.count, good.filter(([id, , , value]) => (loose.has(id) && id !== "quiet") || (id.startsWith("length") && uncertain.has(value))).length, "and those nobody judged are said");
  assert.ok(answer.unchecked.cells.length <= 20);
  console.log(`  sheet-rules: ${held} of Excel's values refused, ${good.length} written`);
}

// ---------- 3. a workbook of its own ----------
const dv = (attributes, f1 = "", f2 = "") => `<dataValidation ${attributes}>${f1 ? `<formula1>${f1}</formula1>` : ""}${f2 ? `<formula2>${f2}</formula2>` : ""}</dataValidation>`;
const LONG = 10_000;
const make = () => {
  const on = 'allowBlank="1" showInputMessage="1" showErrorMessage="1"';
  const rules = [
    dv(`type="list" ${on} promptTitle="部门" prompt="从名单里选" errorTitle="没有这个部门" error="请从名单里选一个部门" sqref="A2:A50"`, "部门"),
    dv(`type="list" errorStyle="warning" ${on} error="一般是 是 或 否" sqref="B2:B50"`, '"是,否"'),
    dv(`type="whole" errorStyle="information" ${on} sqref="C2:C50"`, "1", "100"),
    dv(`type="custom" ${on} sqref="D2:D50"`, "LEN(D2)&gt;3"),
    dv('type="list" allowBlank="1" sqref="E2:E50"', '"甲,乙"'),
    dv(`type="list" showDropDown="1" ${on} sqref="F2:F50"`, '"甲,乙"'),
    dv(`type="decimal" operator="lessThanOrEqual" ${on} sqref="G2:G50"`, "$L$2"), // L2 = L1 * 2
    dv(`type="list" ${on} sqref="H2:H50"`, "$M$1:$M$5"),
    dv(`type="list" ${on} sqref="I2:I50"`, '"001,1-2,10%,2026/1/1,3,TRUE,\'引"'),
    dv(`type="list" ${on} sqref="J2:J50"`, "长"),
    dv(`type="list" ${on} sqref="A60:B61"`, '"甲,乙"'),
    dv(`type="list" ${on} sqref="K20:K30"`, "带空"), // M6 is empty: as Excel has it such a list says no to nothing
  ];
  const sheet = ws([
    row(1, [inl("A1", "部门"), num("L1", 10), inl("M1", "一")]),
    row(2, [inl("A2", "早就不在的"), fx("L2", "L1*2", 20), num("M2", 0.5, 2)]),
    row(3, [num("I3", 1, 6), num("M3", 46023, 1)]),
    row(4, [inl("M4", "007")]),
    row(5, [fx("M5", "M1&\"二\"", "一二", { type: "str" })]),
  ].join(""), { tail: `<mergeCells count="1"><mergeCell ref="A60:B61"/></mergeCells><dataValidations count="${rules.length}">${rules.join("")}</dataValidations>` });
  const lists = ws(Array.from({ length: LONG }, (_, at) => row(at + 1, [...(at < 3 ? [inl(`A${at + 1}`, ["财务", "人事", "Sales"][at])] : []), inl(`B${at + 1}`, `条目 ${at + 1}`)])).join(""));
  return zipBuffer(book({
    sheets: [{ name: "填报", xml: sheet }, { name: "名单", xml: lists, state: "hidden" }],
    bookExtra: `<definedNames><definedName name="部门">名单!$A$1:$A$3</definedName><definedName name="长">名单!$B$1:$B$${LONG}</definedName><definedName name="带空">填报!$M$1:$M$6</definedName></definedNames>`,
  }));
};
{
  const at = await desk(make());
  // the workbook's own words, and a list on a hidden sheet nobody opened
  const own = await refuses(at, at.type("填报", { A3: "市场" }), /^只能填清单里有的：财务、人事、Sales$/, ["A3"]);
  assert.deepEqual(own.cells[0].own, { title: "没有这个部门", text: "请从名单里选一个部门" });
  await written(at.type("填报", { A3: "sales" }), "a list of cells whatever the case");
  await refuses(at, at.type("填报", { J2: "条目 10001" }), /^只能填清单里有的：条目 1、.*条目 8 等 10000 个$/, ["J2"]);
  await written(at.type("填报", { J2: "条目 9999" }));
  // what the file already holds is left alone: another cell of the row, the same words again, an undo
  await written(at.type("填报", { K2: "旁边" }), "beside a cell that is wrong already");
  assert.equal((await written(at.type("填报", { A2: "早就不在的" }))).same, true);
  const { back } = await written(at.type("填报", { A2: "财务" }));
  await written(at.step(back), "an undo is not held to the rule");
  assert.equal(await at.shown(0, "A2"), "早就不在的");

  // ---------- warnings ----------
  const ask = await refuses(at, at.type("填报", { B2: "也许" }), /^只能填清单里有的：是、否$/, ["B2"]);
  assert.deepEqual([ask.ask, ask.cells[0].style, ask.cells[0].own], [true, "warning", { title: "", text: "一般是 是 或 否" }]);
  assert.deepEqual([(await refuses(at, at.type("填报", { C2: "500" }), /1 到 100/)).ask, (await refuses(at, at.type("填报", { B2: "也许", C2: "500" }), /^有 2 格和这个表里的规则不一样$/, ["B2", "C2"])).ask], [true, true]);
  await written(at.type("填报", { B2: "也许", C2: "500" }, { warned: true }), "once the question is answered");
  const stop = await refuses(at, at.type("填报", { A4: "市场", B4: "也许" }, { warned: true }), /^只能填清单里有的：财务/, ["A4"], "a rule that stops is never let through");
  assert.equal(stop.ask, undefined);
  assert.equal((await refuses(at, at.type("填报", { A4: "市场", B4: "也许" }), /^只能填清单里有的：财务/, ["A4"])).ask, undefined, "what stops is said first");

  // ---------- not judged, and not checked ----------
  assert.deepEqual((await written(at.type("填报", { D2: "a", K3: "没有规则" }))).unchecked, { count: 1, cells: [{ sheet: 0, r: 1, c: 3 }] });
  assert.equal((await written(at.type("填报", { E2: "丙" }))).unchecked, undefined, "its message switched off: nothing is checked");
  await refuses(at, at.type("填报", { F2: "丙" }), /甲、乙/, ["F2"], "a list with no drop-down is held to all the same");

  // ---------- as the edit leaves them ----------
  await refuses(at, at.type("填报", { G2: "25" }), /^只能填不大于 20 的数$/, ["G2"]);
  await written(at.type("填报", { G2: "25", L1: "15" }), "a limit that follows the same edit (L2 is 30 then)");
  await refuses(at, at.type("填报", { G3: "25", L1: "5" }), /^只能填不大于 10 的数$/, ["G3"]);
  await refuses(at, at.type("填报", { H2: "三" }), /^只能填清单里有的：一、50%、2026\/1\/1、007、一二$/, ["H2"]);
  await written(at.type("填报", { H2: "三", M1: "三" }), "a list changed by the same block");
  await written(at.type("填报", { H3: "三二" }), "and by the formula after it");
  await refuses(at, at.type("填报", { H4: "一" }), /三、/, ["H4"]);
  await written(at.type("填报", { H5: "", H6: "50%", H7: "2026-01-01", H8: "'007" }), "a number, a date, a text of digits");
  await refuses(at, at.type("填报", { H9: "7" }), /007/, ["H9"]);

  // ---------- a chosen cell ----------
  const ready = async (address, more = {}) => at.sheets.edit("doc", { kind: "ready", sheet: "填报", ...placeOf(address), ...more });
  assert.deepEqual((await ready("A5")).rule, { choices: "1-0-0-2-0", strict: true, hint: { title: "部门", text: "从名单里选" } });
  assert.deepEqual([(await ready("B5")).rule, (await ready("E5")).rule], [{ choices: "rule-1", strict: false }, { choices: "rule-4", strict: false }]);
  assert.deepEqual([(await ready("F5")).rule, (await ready("G5")).rule, (await ready("K5")).rule], [null, null, null], "no drop-down, a limit, no rule");
  const choices = async (address) => at.sheets.edit("doc", { kind: "choices", sheet: "填报", ...placeOf(address) });
  assert.deepEqual((await choices("A5")).items, ["财务", "人事", "Sales"]);
  await written(at.type("填报", { K20: "随便什么" }));
  assert.deepEqual([(await choices("A5")).strict, (await choices("K21")).strict], [true, false], "a name's list with an empty cell: the page is not to call anything unlisted");
  const long = await choices("J5");
  assert.deepEqual([long.total, long.items.length, long.items[LONG - 1], long.strict], [LONG, LONG, `条目 ${LONG}`, true]);
  assert.deepEqual((await choices("I5")).items, [["001", "'001"], ["1-2", "'1-2"], "10%", "2026/1/1", "3", "TRUE", ["'引", "''引"]]);
  assert.deepEqual((await choices("I3")).items.slice(0, 3), ["001", "1-2", "10%"], "in a cell formatted as text every word is one");
  assert.deepEqual((await choices("H5")).items, ["三", "50%", ["2026/1/1", "2026-01-01"], ["007", "'007"], "三二"]);
  assert.deepEqual([(await choices("K5")).items, (await choices("F5")).items], [[], []]);
  const merged = await choices("B61");
  assert.deepEqual([merged.place, merged.items], [{ r: 59, c: 0 }, ["甲", "乙"]], "a merged cell's are its first one's");
  // each entry, typed as its words say, is one the rule lets stand, and shows as the entry does
  for (const column of ["H", "I"]) {
    for (const [i, each] of (await choices(`${column}5`)).items.entries()) {
      const [shown, words] = typeof each === "string" ? [each, each] : each;
      const address = `${column}${20 + i}`;
      await written(at.type("填报", { [address]: words }), `${shown} of ${column}`);
      assert.equal(await at.shown(0, address), shown, `${shown} of ${column}`);
    }
  }
}

// ---------- 4. ten thousand cells of one list ----------
{
  const at = await desk(make());
  await at.type("填报", { K1: "x" }); // (what the workbook holds read once)
  const block = (wrong) => Object.fromEntries(Array.from({ length: 49 }, (_, i) => [`J${i + 2}`, i === wrong ? "没有这条" : `条目 ${(i * 211) % LONG + 1}`]));
  await refuses(at, at.type("填报", block(40)), /10000 个$/, ["J42"]);
  await written(at.type("填报", block(-1)));
  // (a cell typed twice at once is one edit after the other, each held to its rule)
  const [first, second] = await Promise.all([at.type("填报", { A9: "人事" }), at.type("填报", { A9: "没有" })]);
  assert.deepEqual([first.ok, second.ok, second.reason], [true, false, "rule"]);
}
stopSheetPool();

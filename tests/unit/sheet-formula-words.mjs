import assert from "node:assert/strict";
import { addressText, isFormula, nextFixed, offersOf, piecesOf, roomAt, tonesOf, wordAt } from "../../src/editor/page/sheet-view/formula-words.mjs";

// A formula as its field reads it while it is typed (src/editor/page/sheet-view/formula-words.mjs; docs/folders.md "A formula typed"): its
// addresses and their colours, where a cell pressed may go, the word that names are offered for, F4.

const cut = (words) => piecesOf(words).map(({ kind, at, end, open }) => `${kind}${open ? "?" : ""} ${words.slice(at, end)}`);
assert.ok(isFormula("=1") && isFormula("＝A1") && isFormula("=") && !isFormula("") && !isFormula("'=1") && !isFormula("-A1"));
assert.deepEqual(cut("=SUM(A1:B2, 销售!C3)*Rate%"), ["fn SUM", "sign (", "ref A1:B2", "sign ,", "ref 销售!C3", "sign )", "sign *", "name Rate", "sign %"]);
assert.deepEqual(cut("＝sum（a1：a3，“，A1””b”，\"x\"\"y\"）"), ["fn sum", "sign （", "ref a1：a3", "sign ，", "string “，A1””b”", "sign ，", 'string "x""y"', "sign ）"]);
assert.deepEqual(cut("='它''s 一月'!$B$2:B9&2026!A1"), ["ref '它''s 一月'!$B$2:B9", "sign &", "ref 2026!A1"]);
assert.deepEqual(cut("=T1[数量]+T1[[#This Row],[a']b]]+[@价]+T1["), ["table T1[数量]", "sign +", "table T1[[#This Row],[a']b]]", "sign +", "table [@价]", "sign +", "table? T1["]);
assert.deepEqual(cut("=LOG10(1.5e3)+A1B+$C:$D-3:$5+A1.x+XFE1+A0+{1,2}&\"开着"), ["fn LOG10", "sign (", "number 1.5e3", "sign )", "sign +", "name A1B", "sign +", "ref $C:$D", "sign -", "ref 3:$5", "sign +", "name A1.x", "sign +", "name XFE1", "sign +", "name A0", "sign +", "array {1,2}", "sign &", 'string? "开着']);

// What each address says, and its colour: the same cells the same one, whatever way they are written; the seventh begins again.
{
  const [a, b, c, d] = tonesOf(piecesOf("=B3:A1+$A$1:B3+销售!A1:B3+C:C"), 6);
  assert.deepEqual(a.area, { r0: 0, r1: 2, c0: 0, c1: 1 });
  assert.deepEqual([a.tone, b.tone, c.tone, d.tone], [0, 0, 1, 2]);
  assert.deepEqual([c.sheet, a.sheet], ["销售", null]);
  assert.deepEqual(d.area, { r0: 0, r1: 1_048_575, c0: 2, c1: 2 });
  assert.equal(tonesOf(piecesOf("=A1+A2+A3+A4+A5+A6+A7"), 6).at(-1).tone, 0);
}

// Where a cell pressed goes (| the caret, [ ] what is selected): it stands where a value may, or takes an address's place.
for (const [words, wanted] of [
  ["=|", ""], ["=1+|", ""], ["=SUM(|", ""], ["=SUM(|)", ""], ["=SUM(A1,|", ""], ["=A1:|", ""], ["=A1 + |", ""], ["＝sum（|", ""], ["=-|", ""], ["=[A1]+2", "A1"], ["=1+[2]", "2"], ["=|A1+2", "A1"],
  ["=A1|", null], ["=A1+2|", null], ["=SUM(A1)|", null], ["=A1%|", null], ["=SU|", null], ["=T1[|", null], ["=\"a|", null], ["=\"a|b\"", null], ["=销售!|", null], ["|=A1", null], ["销售|", null], ["=|SUM(A1)", null], ["=S[UM](A1)", null],
]) {
  const start = words.search(/[|[]/);
  const selected = /\[([^\]]*)\]/.exec(words);
  const plain = words.includes("|") ? words.replace("|", "") : words.replace(/[[\]]/g, "");
  const room = roomAt(plain, start, start + (words.includes("|") ? 0 : selected[1].length));
  assert.equal(room && plain.slice(room.at, room.end), wanted, words);
}

// The word names are offered for, and what is offered.
const known = {
  functions: [["SUM", true], ["SUMIF", true], ["SUMSQ", false], ["AVERAGE", true], ["LOG10", true], ["RATE", false], ["TRUE", true], ["ROUND", true]],
  names: ["Rate", "单价"], tables: [{ name: "SalesTable", columns: ["数量", "金额 [元]"] }], sheets: ["一月", "二 月", "Sum表"],
};
const about = new Map([["SUM", "求和"], ["SUMIF", "按条件求和"], ["AVERAGE", "求平均"]]);
const offered = (words, caret = words.length) => {
  const found = wordAt(words, caret);
  return found && offersOf(found, known, about).map(({ name }) => name);
};
assert.deepEqual(offered("=su"), ["SUM", "SUMIF", "Sum表", "SUMSQ"], "those known by what they do first");
assert.deepEqual(offered("=求和"), ["SUM", "SUMIF"], "found by what they do");
assert.deepEqual(offered("=rate"), ["Rate", "RATE"], "the workbook's own name before a function of that name");
assert.deepEqual(offered("=1+单"), ["单价"]);
assert.deepEqual(offered("=log10"), ["LOG10"], "a cell's address that is a function's name too");
assert.deepEqual(offered("=true"), []);
assert.deepEqual(offered("=A1"), []);
assert.deepEqual(offered("=SUM(SalesTable["), ["数量", "金额 [元]"]);
assert.deepEqual(offered("=SUM(SalesTable[金]", "=SUM(SalesTable[金".length), ["金额 [元]"]);
assert.deepEqual(offered("=[@"), ["数量", "金额 [元]"]);
for (const [words, caret] of [["=", 1], ["=SUM(", 5], ["=\"su\"", 4], ["=销售!su", 6], ["su", 2], ["=T1[a]", 6]]) assert.equal(wordAt(words, caret), null, words);
assert.equal(offersOf(wordAt("=二", 2), known, about)[0].text, "'二 月'!");
assert.equal(offersOf(wordAt("=SalesTable[金", 13), known, about)[0].text, "金额 '[元']");
assert.deepEqual([offersOf(wordAt("=su", 3), known, about)[0].text, offersOf(wordAt("=su(1)", 3), known, about)[0].text], ["SUM(", "SUM"], "its bracket once");

// F4, and an area as a formula says it.
{
  const turns = [];
  for (let words = "=2*b3+1"; turns.length < 4; ) {
    const next = nextFixed(words, 5);
    words = words.slice(0, next.at) + next.text + words.slice(next.end);
    turns.push(words);
  }
  assert.deepEqual(turns, ["=2*$b$3+1", "=2*b$3+1", "=2*$b3+1", "=2*b3+1"]);
}
assert.equal(nextFixed("=销售!A1:B2", 8).text, "$A$1:$B$2");
assert.equal(nextFixed("=A:B", 2).text, "$A:$B");
assert.equal(nextFixed("=$3:$4", 2).text, "3:4");
assert.equal(nextFixed("=SUM(1)", 3), null);
assert.deepEqual([[0, 0, 0, 0], [1, 1, 3, 2], [0, 2, 1_048_575, 3], [4, 0, 4, 16_383]].map(([r0, c0, r1, c1]) => addressText({ r0, c0, r1, c1 })), ["A1", "B2:C4", "C:D", "5:5"]);
console.log("sheet-formula-words: a formula cut as it is typed, whatever is unfinished in it, an input method's signs too; the addresses' colours; where a cell pressed goes; the names offered, by what they do too; F4.");

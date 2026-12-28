// Usage: node tests/fixtures/xlsx/edit/more-functions.mjs --write <folder> [--seed 1] [--formulas 1200] [--changes 3]
//        node tests/fixtures/xlsx/edit/more-functions.mjs --check <folder>      (Gallery's calculator held to what Excel made of them)
//        node tests/fixtures/xlsx/edit/more-functions.mjs --answers <folder> --excel <its version>      (answers/more-functions.json)
//
// Formulas of the functions of src/formats/xlsx/formula/functions-more.mjs, given to Excel by make-more-functions.ps1, which runs all three:
//   asked     lists written here (ASKED), each beside the cells it reads, with changes of those: what each function does in the plain
//             cases, at its edges and with what is no argument for it; SUBTOTAL over the same cells with nothing hidden, rows hidden
//             by hand, by a filter and by a height of 0
//   desk      a small workbook as people make them, its formulas reading one another
//   random    formulas made at random over a sheet of numbers, days, times, texts and errors, and changes to it
//   odd       plain calls with some of their arguments replaced by anything: another kind, an error, a blank cell, nothing at all
// Of every one its result is kept as the workbook stands and after each change. The seed kept in git is 1; another asks something new.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sameResult } from "../../../../src/formats/xlsx/formula/values.mjs";
import { changedSheets, random, withCases, workbookOf } from "./calculations.mjs";
import { checkBook, checkCases, valuesOf } from "./calculator.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const NA = { error: "#N/A" };
const DIV = { error: "#DIV/0!" };
const quoted = (text) => `"${text.replace(/"/g, '""')}"`;
const X = "_xlfn."; // how a file writes the names of the newer functions
/** `list` down column `col` from row 1. */
const column = (col, list) => Object.fromEntries(list.map((value, i) => [`${col}${i + 1}`, value]).filter(([, value]) => value !== null));
const on = (...pairs) => Object.fromEntries(pairs.map(([ref, value]) => [`S!${ref}`, value]));
/** Each of `lists` with each of the others: every way to call `name`. */
const calls = (name, ...lists) => lists.reduce((all, list) => all.flatMap((said) => list.map((each) => [...said, each])), [[]]).map((args) => `${name}(${args.join(",")})`);

// ---------- the cases asked ----------

const HIDDEN = ' hidden="1"';
const LOW = ' ht="0" customHeight="1"';
const FILTER = '<autoFilter ref="D1:D8"><filterColumn colId="0"><customFilters><customFilter operator="greaterThan" val="3"/></customFilters></filterColumn></autoFilter>';
const TOTALLED = {
  sheets: {
    S: {
      ...column("D", [5, 3, 8, 1, 9, 2, 7, 4]), ...column("E", ["a", 2, null, true, 3, "", NA, 5]),
      F1: 1, F2: 2, F3: { f: "SUBTOTAL(9,F1:F2)" }, F4: 4, F5: { f: "SUBTOTAL(9,F4:F4)" }, F6: { f: "SUBTOTAL(9,F1:F5)" },
      G1: 1, G2: { f: "1+SUBTOTAL(9,G1)" }, G3: { f: "IF(TRUE,10,SUBTOTAL(9,G1))" }, G4: { f: "SUM(G1:G1)" }, G5: { f: `${X}AGGREGATE(9,0,G1:G1)` }, G6: { f: "G3*1" }, G7: { f: "Total*1" }, G8: { f: "IFERROR(SUBTOTAL(9,E7),0)" },
      H1: 1, H2: { f: "SUBTOTAL(9,E7)" }, H3: { f: '"SUBTOTAL(9,"' }, H4: { f: "subtotal(9,H1)" }, I1: 0.1, I2: 0.2, I3: -0.3, I4: 1e300, I5: 1e300, J1: 3, J2: 20,
    },
    T: { A1: 1, A2: { f: "SUBTOTAL(9,A1)" }, A3: 5 },
  },
  names: '<definedNames><definedName name="List">S!$D$1:$D$8</definedName><definedName name="Total">SUBTOTAL(9,S!$G$1:$G$1)</definedName></definedNames>',
  cases: [
    ...calls("SUBTOTAL", ["9", "109"], ["D1:D8", "E1:E6", "E1:E8", "D20:D25", "E1", "F1:F6", "F1:F5", "G1:G2", "G1:G4", "G3", "G6", "G7", "G1:G8", "H1", "H2", "H1:H2", "H1:H4", "I1:I3", "I4:I5", "D1:E2", "D1:H1", "D1:D8,F1:F6", "D:D", "D1:D8,D1", "List", "T!A1:A3"]),
    ...calls("SUBTOTAL", ["1", "2", "3", "4", "5", "6", "7", "8", "10", "11", "101", "102", "103", "104", "105", "106", "107", "108", "110", "111"], ["D1:D8", "E1:E6", "E1:E8", "D20:D25", "F1:F6"]),
    "SUBTOTAL(,D1:D2)", "SUBTOTAL(9.9,D1:D2)", "SUBTOTAL(1/0,D1:D2)", "SUBTOTAL(0,D1:D2)", "SUBTOTAL(12,D1:D2)", "SUBTOTAL(112,D1:D2)", "SUBTOTAL(100,D1:D2)", "SUBTOTAL(-9,D1:D2)", "SUBTOTAL(TRUE,D1:D8)", 'SUBTOTAL("9",D1:D8)', "SUBTOTAL(J1,D1:D8)", "SUBTOTAL(J2,D1:D8)", "SUBTOTAL(9,INDEX(D1:E8,0,1))", "ROUND(SUBTOTAL(1,D1:D8),2)", "SUBTOTAL(9,D1:D8)/SUBTOTAL(2,D1:D8)",
  ],
  changes: [on(["D2", 30], ["F1", 10], ["G1", 5]), on(["D5", null], ["E2", "x"], ["J1", 9]), on(["F3", 7], ["D6", 100], ["E7", 1]), on(["F2", { f: "SUBTOTAL(9,D1:D3)" }], ["D3", DIV]), on(["G4", { f: "SUBTOTAL(9,D1:D2)" }], ["H2", null])],
};
const RATES = ["0", "0.05/12", "0.1", "D1", "-0.05", "0.3", "1E-9"];
const PATTERNS = ["0", "0.0", "0.00", "00000", "#", "#.##", "#,##0", "#,##0.00", "#,###", "0%", "0.00%", "0.0#", "¥#,##0.00", "$#,##0.00", "0元", '0"个"', '"第"0"页"', "0;-0", "0;(0)", "#,##0.00;(#,##0.00);-", "0;-0;;@", "+0;-0;0", "0.0,", "#,##0,", "0.00,,", "000-0000-0000", '"NO."000', "0.00_)", "\\A0", "@", "General", "0.", "0.00E+00", "# ?/?", "[Red]0", "0kg", "[>5]0;1", "",
  "yyyy-mm-dd", "yyyy/m/d", "yyyy年m月d日", 'yyyy"年"m"月"d"日"', "yy-m-d", "yyyymmdd", "yyyy-mm", "yyyy年", "m/d", "mm-dd", "dd/mm/yyyy", "d", "hh:mm", "h:mm", "hh:mm:ss", "h时mm分", "mm:ss", "yyyy-mm-dd hh:mm", "yyyy-mm-dd hh:mm:ss", "yyyymmddhhmmss", "[h]:mm", "[h]:mm:ss", "[m]", "YYYY-MM-DD", "h:mm AM/PM", "aaaa", "mmm", "dddd", "yyyy-mm-dd;@", "/yyyy", "mm hh"];

export const ASKED = [
  ...[{}, { 2: HIDDEN, 5: HIDDEN }, { 2: LOW, 5: LOW }].map((rows) => ({ ...TOTALLED, rows: { S: rows } })),
  { ...TOTALLED, rows: { S: { 2: HIDDEN, 4: HIDDEN, 6: HIDDEN } }, tails: { S: FILTER } },
  {
    sheets: { S: { ...column("D", [5, 3.5, -8, "9", null, true, 7, 7, NA, 0.1 + 0.2]), ...column("E", ["a", "b", "a", "A", "a", "a", "", null, "z", "ab"]), ...column("F", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), G1: "a", G2: 3, G3: ">3", H1: 0.3, H2: DIV } },
    cases: [
      ...["MAXIFS", "MINIFS"].flatMap((name) => calls(X + name, ["D1:D10", "D1:D8"], ["E1:E10,G1", 'E1:E10,"a*"', 'E1:E10,"zz"', 'E1:E10,""', "E1:E10,G9", 'E1:E10,"<>a"', "F1:F10,G3", "F1:F10,G2", 'F1:F10,"<=8",E1:E10,"a"', 'F1:F10,"<100"', 'F1:F8,"<100"', 'E1:E8,"a"', 'F1:F10,"x",E1:E8,"a"', "F1:F10,H2", 'F1:F10,"=9"', "D1:D10,7", "D1:D10,H1", 'D1:D10,"9"'])),
      `${X}MAXIFS(F1:F10,F1:F10,">"&G2)+1`, `${X}MINIFS(D1:E5,E1:F5,"a")`, `${X}MAXIFS(D:D,E:E,"b")`, `${X}MAXIFS(F2:F1,F2:F1,">0")`,
      ...["RANK", `${X}RANK.EQ`].flatMap((name) => calls(name, ["5", "7", "D1", "D3", '"5"', "6", "D5", "TRUE"], ["D1:D8", "D1:D8,0", "D1:D8,1", "D1:D8,-0.5", "D1:D8,", "D1:D8,TRUE", 'D1:D8,"1"', "D1:F8"])),
      "RANK(H1,D1:D8)", "RANK(0.3,D10:D10)", "RANK(D10,D10:D10)", "RANK(5,D1:D10)", "RANK(H2,D1:D10)", "RANK(H2,D1:D8)", "RANK(5,D1:D8,H2)", "RANK(5,D1)", "RANK(D9,D1:D10)", "RANK(4,F1:F10,G9)",
    ],
    changes: [on(["D1", 50], ["G1", "b"], ["F3", 1]), on(["D9", 11], ["E9", "a"], ["G2", 9], ["H1", 7]), on(["D7", NA], ["E3", null], ["G3", "<5"])],
  },
  {
    sheets: { S: { ...column("D", [82.5, 91, 77, "x", null, true, 68.5, 90, "5", 71.25]), ...column("E", [0.1, 0.2, 0.3, 0.7, 0.6, 0.2, 0.2, 0.5, 0.4, 0.9]), ...column("F", [1e6, 1e6 + 1, 1e6 + 2, 1e6, 1e6 + 1, 1e9 + 1, 1e9 + 2, 1e9 + 3, 1e9, 1e9 + 1]), ...column("G", [3, 3, 3, 3, 0, 0, 0, NA]), H1: 5, H2: "a" } },
    cases: ["STDEV", "STDEVP", "VAR", "VARP", `${X}STDEV.S`, `${X}STDEV.P`, `${X}VAR.S`, `${X}VAR.P`].flatMap((name) =>
      calls(name, ["D1:D10", "D1:D3", "D1:D2", "E1:E10", "E2:E7", "F1:F5", "F6:F10", "F1:F10", "G1:G4", "G5:G7", "G5:G8", "D1", "D4", "D1:E10", "D1:D3,E1:E3,4", "1,2,3", "H1", "H1,", "H2", '"5",7', '"a",7', "TRUE,3", "1E200,2E200", "1E200", "TRUE,1E200", "1E-170,3E-170", "D1:D3,1/0"])),
    changes: [on(["D1", 60], ["E1", 0.8], ["F1", 1e6 + 7]), on(["D4", 100], ["E5", null], ["G4", 4], ["H2", 12]), on(["D2", 77], ["D3", 77], ["F6", 5], ["H1", "x"])],
  },
  {
    sheets: { S: { ...column("D", [0.08, -1000, 300, 420, 680, null, "x", true, NA, 0.0375]), E1: 36, E2: 100000, E3: 0, E4: 1, E5: "24" } },
    cases: [
      ...calls("PMT", RATES, ["12", "E1", "360", "0", "2.5", "1"], ["E2", "-E2,5000", "0,10000", "E2,0,1", "E2,-20000,E4", "E2,,", "E2,,TRUE", "E2,E3,E3"]),
      "PMT(0.4,12,1000)", "PMT(-0.4,12,1000)", "PMT(0.01,-12,1000)", 'PMT("0.01",E5,1000)', "PMT(D9,12,1000)", "PMT(0.01,1/0,D9)", "PMT(,12,1000)", "PMT(D7,12,1000)", "PMT(0.05,12,)", "ROUND(PMT(0.049/12,360,1200000),2)", "PMT(0.05/12,36,E2)*36+E2", "PMT(1E-14,12,1000)", "PMT(0.01,100000,1000)",
      ...calls("NPV", ["D1", "0.1", "0", "-0.5", "D10", "0.05/12"], ["D2:D5", "D2:D8", "D2,D3,D4", "D3:D5", "D2:D9", "D6:D7", "100", "100,", '"5",TRUE,3', '"x"', "D2:D5,D3:D4,7"]),
      "NPV(-1,D2:D5)", "NPV(-1.5,D2:D5)", "NPV(D9,D2:D5)", "NPV(D9,1/0)", "NPV(D7,D2:D5)", "NPV(D1,D3:D5)+D2", "NPV(D6,D2:D5)", "NPV(,D2:D5)",
    ],
    changes: [on(["D1", 0.12], ["E1", 60], ["E2", 250000], ["D3", 512.34]), on(["D1", 0], ["D6", 99.9], ["E3", 1], ["D9", 5]), on(["D2", -2500.5], ["E4", 0], ["D7", 3], ["D10", -0.01])],
  },
  {
    sheets: { S: { D1: 7.3, D2: -7.3, D3: 0.05, D4: 0, D5: "2", D6: true, D8: NA, D9: "x", D10: 6.3, E1: 2, E2: 0.1, E3: -2 } },
    cases: [
      ...["CEILING", "FLOOR", "MROUND", `${X}CEILING.MATH`, `${X}FLOOR.MATH`].flatMap((name) => calls(name, ["D1", "D2", "D3", "D4", "6.1", "1.1", "-2.5", "1234567.89", "D10"], ["E1", "E2", "E3", "0.05", "0", "10", "-0.1", "D7"])),
      ...["CEILING", "FLOOR", "MROUND", `${X}CEILING.MATH`, `${X}FLOOR.MATH`].flatMap((name) => [`${name}(D5,E1)`, `${name}(D6,E1)`, `${name}(D7,E1)`, `${name}(D8,E1)`, `${name}(D9,E1)`, `${name}(5,D8)`, `${name}(5,TRUE)`, `${name}(5,)`, `${name}(,5)`, `${name}(1E15,0.001)`, `${name}(D8,1/0)`, `${name}(0.1+0.2,0.1)`, `${name}(7.3,IF(TRUE,))`]),
      // a half of a step, or a hair less
      ...["0.3,0.2", "0.7,0.2", "0.35,0.1", "2.05,0.1", "6.05,0.1", "7.05,0.1", "0.145,0.01", "1.4,0.4", "5.1,0.2", "287.45,0.1", "4030.95,0.1", "-0.7,-0.2"].map((pair) => `MROUND(${pair})`),
      ...[`${X}CEILING.MATH`, `${X}FLOOR.MATH`].flatMap((name) => [`${name}(D1)`, `${name}(D2)`, ...calls(name, ["D1", "D2", "-8.1"], ["2", "-2", ""], ["0", "1", "-1", "D7", "TRUE"])]),
    ],
    changes: [on(["D1", 12.5], ["E1", 5], ["E2", 0.25]), on(["D2", 0.7], ["D4", 3], ["E3", 4]), on(["D3", "5"], ["D10", 2.675], ["D7", 3], ["E2", 0.01])],
  },
  {
    sheets: { S: { ...column("D", [45000, 45000.5, 45292.123456, 0, 0.999999, 0.75, 59, 60, 61, 2958465, 2958466, -1.5, "x", true, null, "45000", 45000 + 3599.4 / 86400]), E1: 9, E2: 30, E3: 75, E4: -1 } },
    cases: [
      ...["HOUR", "MINUTE", "SECOND", "WEEKNUM", `${X}ISOWEEKNUM`].flatMap((name) => Array.from({ length: 17 }, (_, i) => `${name}(D${i + 1})`)),
      ...["HOUR", "MINUTE", "SECOND"].flatMap((name) => [`${name}(1/86400*0.5)`, `${name}(${X}DAYS(3,1)/7)`, `${name}(TIME(E1,E2,E3))`, `${name}("0.5")`, `${name}(NA())`]),
      ...calls("WEEKNUM", ["D1", "D4", "D8", "D10", "36526", "44197"], ["1", "2", "11", "12", "13", "14", "15", "16", "17", "21", "", "0", "3", "10", "18", "2.9", "D15", '"2"', "TRUE"]),
      "WEEKNUM(,2)", "WEEKNUM(IF(TRUE,),2)", "WEEKNUM(1E10,TRUE)", `${X}ISOWEEKNUM(1)`, `${X}ISOWEEKNUM(2)`, `${X}ISOWEEKNUM(TRUE)`, `${X}ISOWEEKNUM(44197)`, `${X}ISOWEEKNUM(44564)`,
      ...calls("TIME", ["E1", "0", "23", "25", "E4", "1.9"], ["E2", "0", "90", "E4"], ["E3", "0", "59.9", "-1"]),
      "TIME(32767,0,0)", "TIME(32768,0,0)", "TIME(0,0,32768)", "TIME(-1,0,0)", "TIME(-1,60,0)", "TIME(,,)", "TIME(TRUE,0,0)", 'TIME("5",0,0)', 'TIME("x",0,0)', "TIME(D15,1,1)", "D1+TIME(E1,E2,0)", "TIME(0,0,-0.5)", "TIME(1,-0.5,0)",
    ],
    changes: [on(["D1", 46387], ["E1", 13], ["E3", 5]), on(["D2", 45000.25], ["D4", 1], ["E2", -5]), on(["D3", 43831], ["D6", 0.25], ["E4", 2], ["D15", 7])],
  },
  {
    sheets: { S: { ...column("D", [45000, 45100, 0, 1, 7, 2958465, "x", true, null, "45000", 45003, 45004.7]), ...column("E", [45005, 45006, null, 45006, 45010.5, 45012]), F1: "x", F2: true, F3: -1, F4: NA, F5: 2958466, G1: 10, G2: -10 } },
    cases: [
      ...calls("NETWORKDAYS", ["D1", "D3", "D4", "D11", "D12"], ["D2", "D1", "D3", "D6", "45004"]), ...calls("WORKDAY", ["D1", "D3", "D4", "D5", "D11", "D12", "D6"], ["G1", "G2", "0", "1", "-1", "5", "250", "1.9", "-1.1"]),
      ...["NETWORKDAYS(D1,D2,X)", "NETWORKDAYS(D2,D1,X)", "WORKDAY(D1,G1,X)", "WORKDAY(D2,-70,X)", "WORKDAY(D1,0,X)"].flatMap((f) => ["E1:E6", "E1", "E3", "", "F1", "F1:F3", "F3", "F4", "F5", "E1:F4", "45005", "TRUE", '"x"'].map((free) => f.replace("X", free))),
      ...["NETWORKDAYS", "WORKDAY"].flatMap((name) => [`${name}(D7,5)`, `${name}(D8,5)`, `${name}(D9,5)`, `${name}(D10,5)`, `${name}(,5)`, `${name}(D1,)`, `${name}(D1,D7)`, `${name}(D1,D8)`, `${name}(D1,D9)`, `${name}(-1,5)`, `${name}(D1,1/0,F4)`, `${name}(D1,3000000)`]),
      "WORKDAY(D1,3000000,1/0)", "WORKDAY(D1,0,1/0)", "NETWORKDAYS(IF(TRUE,),D1)", "WORKDAY(D1,IF(TRUE,))", "EDATE(D1,)", "EOMONTH(D1,)", "EDATE(D1,D9)", "WORKDAY(D1,1000000)", "WORKDAY(D2,-32000)", "WORKDAY(D3,-1)", "WORKDAY(5,-10)",
    ],
    changes: [on(["D1", 45200], ["G1", 33], ["E3", 45009]), on(["D2", 44000], ["E1", 45012], ["G2", -100]), on(["D4", 60], ["D5", 100], ["E2", "x"], ["D11", 45011])],
  },
  {
    sheets: { S: { ...column("D", [36585, 45000, 43861, 45322, 59, 60, 61, 0, 45000.9, "x", null, -1, 2958466, 2958465]), E1: "m" } },
    cases: [
      ...calls("DATEDIF", ["D1", "D3", "D4", "D5", "D7", "D8"], ["D2", "D4", "45350", "45351", "45352", "D6"], ['"y"', '"m"', '"d"', '"ym"', '"md"', '"yd"']),
      'DATEDIF(D2,D9,"d")', 'DATEDIF(D9,45000.1,"d")', 'DATEDIF(D9,D2,"m")', 'DATEDIF(D10,D2,"m")', 'DATEDIF(D11,D2,"y")', 'DATEDIF(D12,D2,"y")', 'DATEDIF(D1,D13,"y")', 'DATEDIF(D1,D14,"m")', "DATEDIF(D1,D2,E1)", 'DATEDIF(D1,D2,"M")', 'DATEDIF(D1,D2,"YM")', 'DATEDIF(D1,D2,"")', 'DATEDIF(D1,D2,"q")', 'DATEDIF(D1,D2," m")', "DATEDIF(D1,D2,E9)", "DATEDIF(D1,D2,1)", 'DATEDIF(D1,1/0,"y")', 'DATEDIF("36585",D2,"y")', 'DATEDIF(TRUE,D2,"y")', 'DATEDIF(,D2,"y")',
    ],
    changes: [on(["D1", 36586], ["D2", 45351], ["E1", "d"]), on(["D3", 44255], ["D4", 45657], ["E1", "Y"]), on(["D4", 44000], ["D7", 366], ["E1", "x"])],
  },
  {
    sheets: { S: { ...column("D", [30, 10, 20, 10, 50, "x", null, 40]), ...column("E", ["apple", "Banana", "a*c", "banana", "abc", "华东", true, NA]), ...column("F", [1, 2, 3, 5, 8]), G1: "ban*", G2: 25, H1: 1, I1: 2, J1: 3 } },
    cases: [
      ...calls(`${X}XMATCH`, ["10", "50", "G2", "99", "-1", '"10"', "D7", "TRUE"], ["D1:D5", "D1:D8"], ["0", "0,-1", "1", "-1", "1,-1", "-1,-1", "2"]),
      ...calls(`${X}XMATCH`, ['"banana"', "G1", '"a?c"', '"a~*c"', '"华东"', '"zz"', '"*"', '"a*c"', "TRUE", "5"], ["E1:E8", "E1:E5"], ["0", "2", "2,-1", "0,-1", "1"]),
      ...calls(`${X}XMATCH`, ["5", "4", "0", "9"], ["F1:F5", "F1:F5,,1", "F1:F5,-1", "F1:F5,1", "F1:F5,0,2", "F1:F5,0,-2", "F1:F5,0,0", "F1:F5,3", "F1:F5,-2", "F1:F5,1.9", "F1:F5,-1.5", "F1:F5,0,-0.1", "D1:F5", "F1:F9,1", "F1:F9,1,-1", "D6:D9,1", "F:F,1", "F:F,-1,-1", "D7:D9,-1", "H1:J1", "F1:F5,TRUE", 'F1:F5,"1"', "F1:F5,,"]),
      `${X}XMATCH(3,H1:J1)`, `${X}XMATCH(E8,D1:D5)`, `${X}XMATCH(3,F1:F5,E8)`, `${X}XMATCH(5,D1)`, `${X}XMATCH(30,D1)`, `INDEX(E1:E5,${X}XMATCH(20,D1:D5))`,
      ...calls("SEARCH", ['"b"', '"B"', '"a*c"', '"?c"', '"~*"', '"~~"', '"~?"', '"~"', '""', '"*"', '"华"', '"zz"', '"*c*b"', '"a?b"', '"~a"'], ['"abc abc"', '"a*c~d?"', '"华东ABC华东"', '""', '"a"', "E1"], ["1", "2", "5"]),
      ...calls("SEARCH", ['"é"', '"É"', '"e"', '"ü"', '"и"', '"ｂ"', '"ß"', '"ss"', '"あ"', '"k"'], ['"café ÜBER"', '"ИЙ ß ａｂ"', '"アあK\u212a"']),
      'SEARCH("b","abc",0)', 'SEARCH("b","abc",-1)', 'SEARCH("b","abc",3.9)', 'SEARCH("b","abc",4)', 'SEARCH("","abc",4)', 'SEARCH("","abc",3)', 'SEARCH("b","abc",)', 'SEARCH("b","abc",E9)', 'SEARCH("b","abc",TRUE)', 'SEARCH("b","abc","2")', "SEARCH(2,123)", 'SEARCH("u",TRUE)', "SEARCH(E9,E1)", "SEARCH(E1,E9)", "SEARCH(E8,E1)", 'SEARCH(E8,E1,"x")', 'SEARCH("b","a"&CHAR(10)&"b")', 'SEARCH("a*b","a"&CHAR(10)&"b")', 'ISNUMBER(SEARCH("ap",E1))', 'SEARCH(REPT("a",256),REPT("a",300))', 'IF(ISNUMBER(SEARCH("华",E6)),"有","无")',
    ],
    changes: [on(["D1", 10], ["E1", "Grape b"], ["G1", "a*"], ["G2", 45]), on(["D3", 99], ["E2", "xx"], ["F3", 5], ["G2", 10]), on(["D4", null], ["E4", "abc"], ["F1", 9], ["G1", "华?"])],
  },
  {
    sheets: { S: { ...column("D", [1234.567, -1234.567, 0, 0.5, 1234567.891, 45123.5, -0.001, 995.9394999999995, 2.414999999999995, 683.5784999999995]), E1: "abc", E2: "5.5", E3: true, E5: "yyyy-mm-dd", E6: "0.00", E7: NA, E8: 45123.5 } },
    cases: [
      ...PATTERNS.flatMap((code) => ["D1", "D2", "D3", "D4", "D5", "D6"].map((ref) => `TEXT(${ref},${quoted(code)})`)),
      ...["0", "0.00", "0;-0;;@", "yyyy-mm-dd", "@", '"x"@'].flatMap((code) => ["E1", "E2", "E3", "E4", "E7", "D7", '""', '"2026-12-27"', "2958466", "1E20", "1E-10"].map((value) => `TEXT(${value},${quoted(code)})`)),
      "TEXT(D1,E5)", "TEXT(D1,E6)", "TEXT(D1,E7)", "TEXT(E7,E7)", "TEXT(D1,E4)", "TEXT(D1,)", "TEXT(,E6)", "TEXT(D1,0)", "TEXT(D1,TRUE)", 'TEXT(1E254,"0")', 'TEXT(-1E254,"0")', 'TEXT(D6,"yyyy")&"年"&TEXT(D6,"m")&"月"', 'VALUE(TEXT(D1,"0.0"))+1', 'TEXT(1.005,"0.00")', 'TEXT(2.675,"0.00")', 'TEXT(0.285,"0%")', 'TEXT(D8,"0.0%")', 'TEXT(D9,"0%")', 'TEXT(D10,"0.0%")', 'TEXT(TIME(9,5,0),"h:mm")', 'TEXT(PMT(0.05/12,360,1000000),"#,##0.00")', 'IF(D1>0,TEXT(D1/D5,"0.0%"),"-")',
    ],
    changes: [on(["D1", 98765.4321], ["D6", 46000.123456], ["E1", "12"], ["E5", "m/d"]), on(["D2", -0.5], ["D3", 3], ["D4", 1.255], ["E6", "#,##0"]), on(["D5", 0.0049], ["D6", 1], ["E3", false], ["E5", "0"])],
  },
  {
    // a number a hair short of a whole one: that one to most functions, not to MID, REPT, CHOOSE, LARGE, EDATE and WORKDAY
    sheets: { S: { ...column("D", [0.29 * 100, 2.9999999, 2.9999997, 0.999999999, -0.99999999, -1.5, 4.0000001]), ...column("E", Array.from({ length: 40 }, (_, i) => i * 3)), F1: 45000.999999, F2: 45000.99999, F3: 45000.9999999999 } },
    cases: [
      ...["D1", "D2", "D3", "D4", "D5", "D6", "D7"].flatMap((ref) => [`LEFT("${"abcdefghij".repeat(4)}",N)`, 'RIGHT("abcdefghij",N)', 'MID("abcdefghij",N,2)', "INDEX(E1:E40,N)", "VLOOKUP(6,E1:H3,N,FALSE)", "DATE(2026,N,1)", "DATE(2026,1,N)", "ROUND(1234567.5678,N)", "ROUNDDOWN(1234567.5678,N)", "CHOOSE(N,1,2,3,4)", 'REPT("a",N)', "LARGE(E1:E40,N)", "SMALL(E1:E40,N)",
        "EDATE(45000,N)", 'FIND("j","abcdefghij",N)', 'SUBSTITUTE("aaaaaa","a","b",N)', 'REPLACE("abcdefghij",N,1,"-")', "WEEKDAY(45000,N)", "TIME(N,0,0)", "TIME(0,0,N)", "WORKDAY(45000,N)", "SUBTOTAL(N,E1:E40)", `${X}XMATCH(6,E1:E40,N)`, 'SEARCH("j","abcdefghij",N)'].map((f) => f.replace(/\bN\b/, ref))),
      ...["F1", "F2", "F3"].flatMap((ref) => ["YEAR(N)", "MONTH(N)", "DAY(N)", "WEEKDAY(N)", "HOUR(N)", 'TEXT(N,"yyyy-mm-dd hh:mm")', "WEEKNUM(N)", "WORKDAY(N,1)", "NETWORKDAYS(45000,N)", 'DATEDIF(44000,N,"d")', "EDATE(N,1)"].map((f) => f.replace(/\bN\b/, ref))),
    ],
    changes: [on(["D1", 0.57 * 100], ["D2", 1.9999999], ["D4", 1.99999995], ["F1", 45016.999998]), on(["D3", 3.9999999], ["D5", 1.1 * 3 - 0.3], ["D7", 0.7 * 10 - 4], ["F2", 45290.9999999])],
  },
  {
    // words that begin with a Han numeral: texts, a date or a time written in Han numerals too
    sheets: { S: { ...column("D", ["上海", "一组", "二组", "一月", 46023, "上海", "第一名", "二〇二六年一月一日", 1, "大连", "公司", "十"]), ...column("E", [3, 14, 15, 92, 65, 35, 89, 79, 32, 38, 46, 26]), F1: "上海", F2: "一组" } },
    cases: ["F1", "F2", '"一月"', '"二〇二六年一月一日"', '"十"', '"第一名"', '"公司"', '"上*"'].flatMap((word) => [`COUNTIF(D1:D12,${word})`, `SUMIF(D1:D12,${word},E1:E12)`, `COUNTIF(D1:D12,"<>"&${word})`, `${X}MAXIFS(E1:E12,D1:D12,${word})`, `${X}MINIFS(E1:E12,D1:D12,${word},E1:E12,">20")`, `MATCH(${word},D1:D12,0)`, `${word}+0`, `IFERROR(VALUE(${word}),"-")`]),
    changes: [on(["D2", "上海"], ["F2", "二组"]), on(["D5", "十"], ["F1", "大连"], ["E8", 100])],
  },
];

// ---------- a workbook as people make them ----------

const desk = () => {
  const S = { D1: "起始", E1: 45292, D2: "年利率", E2: 0.049, D3: "期数", E3: 36, D4: "贷款", E4: 120000, D5: "每月还", E5: { f: "-ROUND(PMT(E2/12,E3,E4),2)" }, D6: "利息合计", E6: { f: "ROUND(-PMT(E2/12,E3,E4)*E3-E4,2)" }, D7: "写成", E7: { f: '"每月 "&TEXT(E5,"#,##0.00")&" 元，"&TEXT(E1,"yyyy年m月d日")&"起"' } };
  const people = ["张三", "李四", "王五", "赵六", "孙七", "周八", "吴九", "郑十"];
  people.forEach((name, i) => {
    const row = 11 + i;
    Object.assign(S, { [`D${row}`]: name, [`E${row}`]: ["一组", "二组"][i % 2], [`F${row}`]: 60 + ((i * 17) % 40), [`G${row}`]: 45292 + i * 9, [`H${row}`]: 45320 + i * 5 });
    Object.assign(S, { [`I${row}`]: { f: `RANK(F${row},$F$11:$F$18)` }, [`J${row}`]: { f: `NETWORKDAYS(G${row},H${row},$M$11:$M$13)` }, [`K${row}`]: { f: `TEXT(WORKDAY(H${row},3,$M$11:$M$13),"m/d")` }, [`L${row}`]: { f: `DATEDIF(G${row},H${row},"d")&"天，第"&WEEKNUM(G${row},2)&"周"` } });
  });
  Object.assign(S, { M11: 45299, M12: 45322, M13: 45330, D20: "一组最高", E20: { f: `${X}MAXIFS(F11:F18,E11:E18,"一组")` }, D21: "二组最低", E21: { f: `${X}MINIFS(F11:F18,E11:E18,"二组")` }, D22: "标准差", E22: { f: `ROUND(${X}STDEV.S(F11:F18),3)` }, D23: "合计", F23: { f: "SUBTOTAL(9,F11:F18)" }, F24: { f: "SUBTOTAL(101,F11:F18)" }, F25: { f: "SUBTOTAL(9,F11:F24)" }, D26: "第一名", E26: { f: `INDEX(D11:D18,${X}XMATCH(1,I11:I18))` }, E27: { f: `IFERROR(SEARCH("组",E11),0)+CEILING(F24,5)` }, E28: { f: "NPV(E2,-E4,E5*12,E5*12,E5*12)" } });
  const changes = [on(["E2", 0.0395]), on(["E3", 240], ["E4", 880000]), on(["E1", 45700], ["F13", 100]), on(["F11", 99], ["E12", "一组"]), on(["G14", 45280], ["M12", 45337]), on(["H11", 45290]), on(["F16", null]), on(["F15", "缺考"], ["E2", 0])];
  return { sheets: { S }, cases: [], changes };
};

// ---------- at random ----------

const ROWS = 40;
const DAY = 86_400;
/** Formulas of these functions over columns D to K of a sheet, and `changes` changes to it, by the numbers of next(). */
export function randomGroup(next, { formulas, changes }) {
  const upTo = (n) => Math.floor(next() * n);
  const pick = (list) => list[upTo(list.length)];
  const VALUE = {
    D: () => (upTo(20000) - 5000) / 100,
    E: () => pick([() => upTo(1000) / 10, () => next() * 100, () => upTo(50), () => "x", () => null, () => String(upTo(90)), () => pick([true, false])])(),
    F: () => pick([() => 44000 + upTo(2500), () => 45000 + upTo(200), () => upTo(40000)])(),
    G: () => pick([() => 45000 + upTo(1000) + upTo(DAY) / DAY, () => upTo(DAY) / DAY, () => (upTo(DAY) + 0.25) / DAY, () => next() * 3])(),
    H: () => pick(["apple", "Banana", "apple pie", "a*b", "华东一组", "华东", "ABC-01", "abc", "b~d", "q?", "", "10", "x y z"]),
    I: () => upTo(12),
    J: () => pick([0.1, 0.2, 0.3, 0.7, 0.25, 0.6]),
    K: () => pick([() => upTo(100) * 100, () => (upTo(2e6) - 1e6) / 100, () => pick([NA, DIV, 3, 4, 5, 6])])(),
  };
  const S = {};
  for (let row = 1; row <= ROWS; row += 1) for (const col of Object.keys(VALUE)) {
    const value = VALUE[col]();
    if (value !== null) S[`${col}${row}`] = value;
  }
  const cell = (col) => `${col}${1 + upTo(ROWS)}`;
  const range = (col, most = 20) => {
    const high = 1 + upTo(most);
    const top = 1 + upTo(ROWS - high + 1);
    return `${col}${top}:${col}${top + high - 1}`;
  };
  const spans = (cols) => {
    const high = 1 + upTo(25);
    const top = 1 + upTo(ROWS - high + 1);
    return cols.map((col) => `${col}${top}:${col}${top + high - 1}`);
  };
  const N = () => pick([() => cell("D"), () => cell("I"), () => cell("J"), () => String(upTo(500) / 10), () => cell("K")])();
  const criterion = (col) => (col === "H" ? pick(['"a*"', '"apple"', '"华东*"', '"<>abc"', cell("H"), '"?*"']) : pick([`">${upTo(8)}"`, `"<=${upTo(12)}"`, cell("I"), String(upTo(12)), `"<>"&${cell("I")}`]));
  const rate = () => pick([() => `${cell("J")}/12`, () => `${(1 + upTo(1200)) / 10000}`, () => `${1 + upTo(20)}%/12`, () => String(Number((next() * 0.3).toPrecision(12)))])(); // (of more than 15 digits Excel reads no more)
  const numbers = ["0", "0.00", "#,##0.00", "0.0%", "#,##0", "0000", "¥#,##0.00;-¥#,##0.00", "0.0元", "#.##", "0.0,"];
  const days = ["yyyy-mm-dd", "yyyy年m月d日", "yyyy/m/d h:mm", "hh:mm:ss", "m/d", "yyyymmdd", "[h]:mm", "h时mm分", "yy.mm.dd", "d", "mm:ss"];
  const MADE = [
    () => ((name, [value, a, b]) => `${X}${name}(${value},${a},${criterion("I")}${pick(["", `,${b},${criterion("H")}`])})`)(pick(["MAXIFS", "MINIFS"]), spans([pick(["D", "E", "J"]), "I", "H"])),
    () => `${pick(["STDEV", "STDEVP", "VAR", "VARP", `${X}STDEV.S`, `${X}STDEV.P`, `${X}VAR.S`, `${X}VAR.P`])}(${pick([range("D"), range("E"), range("J"), range("G"), `${range("D")},${N()}`, range("F", 30)])})`,
    () => `SUBTOTAL(${pick([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])}${pick(["", "", "+100"])},${pick([range("D"), range("E"), range("J"), range("K", 5)])})`,
    () => ((col) => `${pick(["RANK", `${X}RANK.EQ`])}(${cell(col)},${pick([`$${col}$1:$${col}$${ROWS}`, range(col, 30)])}${pick(["", ",0", ",1"])})`)(pick(["D", "I", "J", "E"])),
    () => `PMT(${rate()},${pick([12, 24, 36, 60, 120, 240, 360, 7])},${N()}*1000${pick(["", "", `,${N()}*100`, `,${N()},1`])})`,
    () => `NPV(${rate()},${pick([range("D"), range("K", 5), range("E"), `${N()},${range("J")}`])})`,
    () => `${pick(["CEILING", "FLOOR", `${X}CEILING.MATH`, `${X}FLOOR.MATH`])}(${pick([N, () => `ABS(${N()})`])()},${pick(["0.05", "0.1", "0.5", "1", "5", "10", "100", cell("J"), "0.01"])})`,
    () => `MROUND(${pick([N, () => `ABS(${N()})`])()},${pick(["0.05", "0.1", "0.5", "1", "5", "10", cell("J"), "0.01"])})`,
    () => `TIME(${upTo(30)},${pick([cell("I"), String(upTo(90))])},${upTo(90)})`, () => `${pick(["HOUR", "MINUTE", "SECOND"])}(${pick([cell("G"), cell("G"), `${cell("G")}+${cell("G")}`, cell("J")])})`,
    () => `WEEKNUM(${pick([cell("F"), cell("G")])}${pick(["", ",1", ",2", ",11", ",16", ",21"])})`, () => `${X}ISOWEEKNUM(${cell("F")})`,
    () => `WORKDAY(${cell("F")},${pick([cell("I"), String(upTo(200) - 100), `-${cell("I")}`])}${pick(["", `,${range("F")}`])})`, () => `NETWORKDAYS(${cell("F")},${cell("F")}${pick(["", `,${range("F")}`])})`,
    () => `DATEDIF(${pick([cell("F"), `DATE(${1990 + upTo(30)},${1 + upTo(12)},${1 + upTo(31)})`])},${pick([cell("F"), `DATE(${2020 + upTo(10)},${1 + upTo(12)},${1 + upTo(31)})`])},"${pick(["y", "m", "d", "ym", "md"])}")`,
    () => `${X}XMATCH(${pick([() => `${cell("I")},${range("I", 30)}${pick(["", ",0", ",1", ",-1", ",0,-1", ",-1,-1"])}`, () => `${cell("H")},${range("H", 30)}${pick(["", ",0", ",2"])}`, () => `${N()},${range("D", 30)},${pick(["1", "-1"])}`])()})`,
    () => `SEARCH(${pick([quoted(pick(["a", "P", "*b", "?b", "~*", "华", "B", "0", "东?组", "y*", "ab"])), cell("H")])},${cell("H")}${pick(["", "", ",2", `,${cell("I")}`])})`,
    () => `TEXT(${N()},${quoted(pick(numbers))})`, () => `TEXT(${pick([cell("F"), cell("G")])},${quoted(pick(days))})`,
  ];
  const AROUND = [(f) => f, (f) => f, (f) => f, (f) => `IFERROR(${f},"-")`, (f) => `ROUND(${f},2)`, (f) => `${f}&"!"`, (f) => `(${f})*2`, (f) => `IF(${cell("I")}>5,${f},0)`, (f) => `${f}-${pick(MADE)()}`, (f) => `SUM(${f},${range("D", 5)})`];
  return {
    sheets: { S },
    cases: Array.from({ length: formulas }, () => pick(AROUND)(pick(MADE)())),
    changes: Array.from({ length: changes }, () => on(...Array.from({ length: 12 }, () => pick(Object.keys(VALUE))).map((col) => [`${col}${1 + upTo(ROWS)}`, VALUE[col]()]))),
  };
}

// ---------- with anything for an argument ----------

const ODD_CELLS = { D1: 5, D2: 3, D3: 8, D4: 2, D5: 6, E1: "a", E2: "b", E3: "a", E4: "c", E5: "a", F1: 45000, F2: 45010, F3: 45100, G2: true, G3: "x", G4: "3", G5: NA, G6: DIV, G7: "", G8: { f: '""' }, G9: 0, G10: -2, G11: 1e300, G12: 45006.75, G13: 0.5 };
const PLAIN = {
  [`${X}MAXIFS`]: ["D1:D5", "E1:E5", '"a"'], [`${X}MINIFS`]: ["D1:D5", "E1:E5", '"a"', "D1:D5", '">2"'], [`${X}VAR.S`]: ["D1:D3", "4"], STDEVP: ["D1", "4"], SUBTOTAL: ["9", "D1:D5"], RANK: ["D1", "D1:D5", "1"], NPV: ["0.1", "D1:D3", "7"], PMT: ["0.01", "12", "1000", "50", "1"],
  CEILING: ["7.3", "2"], FLOOR: ["7.3", "2"], [`${X}CEILING.MATH`]: ["7.3", "2", "0"], [`${X}FLOOR.MATH`]: ["-7.3", "2", "1"], MROUND: ["7.3", "2"], TIME: ["9", "30", "15"], HOUR: ["0.7"], MINUTE: ["0.7"], SECOND: ["0.7"], WEEKNUM: ["F1"], [`${X}ISOWEEKNUM`]: ["F1"],
  NETWORKDAYS: ["F1", "F3", "F2"], WORKDAY: ["F1", "7", "F2"], DATEDIF: ["F1", "F3", '"m"'], [`${X}XMATCH`]: ["3", "D1:D5", "0", "1"], SEARCH: ['"b"', '"abcb"', "1"], TEXT: ["D1", '"0.00"'],
};
const ODD = ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8", "G9", "G10", "G11", "G12", "G13", "F2", "E1", '""', '"x"', '"3"', '" 3 "', '"5%"', '"a*"', '"d"', "TRUE", "", "1/0", "-1", "0", "0.5", "1", "2.5", "61", "1E10", "2958465", "D1:D3", "D1:D1", "{1,2}", "IF(TRUE,)", "IF(FALSE,1)", "-G4", "G1+0", 'G1&""', "F3-F2"];
const REFERS = { [`${X}MAXIFS`]: 2, [`${X}MINIFS`]: 2, SUBTOTAL: 2, RANK: 2 }; // Excel takes nothing but cells for some of their first arguments
export function oddGroup(next, formulas) {
  const upTo = (n) => Math.floor(next() * n);
  const pick = (list) => list[upTo(list.length)];
  const cases = Array.from({ length: formulas }, () => {
    const name = pick(Object.keys(PLAIN));
    const args = [...PLAIN[name]];
    for (let left = 1 + upTo(2); left > 0; left -= 1) {
      const at = upTo(args.length);
      const said = pick(ODD);
      if ((at < (REFERS[name] ?? 0) || (name.endsWith("MINIFS") && at === 3)) && !/^[A-Z]\d+(:[A-Z]\d+)?$/.test(said)) continue;
      if (said !== "" || args.length > 1) args[at] = said;
    }
    return `${name}(${args.join(",")})`;
  });
  return { sheets: { S: ODD_CELLS }, cases: [...new Set(cases)], changes: [on(["D1", 4], ["G2", 7], ["G9", "b"], ["G13", 3]), on(["F1", 45020], ["G1", 1], ["G4", null], ["G5", 2])] };
}

// ---------- the files Excel is given, and what it made of them ----------

export const specOf = ({ seed = 1, formulas = 1200, changes = 3 } = {}) => ({ seed, groups: [...ASKED, desk(), randomGroup(random(seed), { formulas, changes }), oddGroup(random(seed + 100), formulas)] });
/** Its workbook, its cases in column A: as the calculator is given it, their results in it once Excel has said them. */
export const bookOf = ({ sheets, cases, rows, tails, names }) => workbookOf(withCases({ sheets, cases }), { rows, tails, names });

function write(folder, spec) {
  for (const each of ["in", "out"]) fs.mkdirSync(path.join(folder, each), { recursive: true });
  const names = [];
  const put = (name, bytes) => {
    fs.writeFileSync(path.join(folder, "in", name), bytes);
    names.push(name);
  };
  spec.groups.forEach((group, i) => {
    put(`${i}.xlsx`, bookOf(group));
    group.changes.forEach((changed, k) => put(`${i}-${k}.xlsx`, bookOf({ ...group, sheets: changedSheets(group.sheets, changed) })));
  });
  fs.writeFileSync(path.join(folder, "spec.json"), JSON.stringify(spec));
  fs.writeFileSync(path.join(folder, "list.txt"), names.join("\r\n"));
  return names.length;
}

/** What Excel saved in `folder`: each group with its cases' and formulas' results, and what each change made another. */
async function answersOf(folder) {
  const spec = JSON.parse(fs.readFileSync(path.join(folder, "spec.json"), "utf8"));
  const values = (name) => valuesOf(fs.readFileSync(path.join(folder, "out", name)));
  const groups = [];
  for (const [i, group] of spec.groups.entries()) {
    const before = await values(`${i}.xlsx`);
    const sheets = Object.fromEntries(Object.entries(group.sheets).map(([name, cells]) => [name, Object.fromEntries(Object.entries(cells).map(([ref, value]) => [ref, value?.f === undefined ? value : { ...value, v: before[name][ref].value }]))]));
    const changes = [];
    for (const [k, changed] of group.changes.entries()) {
      const after = await values(`${i}-${k}.xlsx`);
      const results = {};
      for (const [name, cells] of Object.entries(withCases({ sheets: changedSheets(group.sheets, changed), cases: group.cases }))) {
        for (const [ref, value] of Object.entries(cells)) {
          if (value?.f === undefined) continue;
          const now = after[name][ref].value;
          if (`${name}!${ref}` in changed || !sameResult(now, before[name][ref].value)) results[`${name}!${ref}`] = now;
        }
      }
      changes.push({ changed, results });
    }
    groups.push({ ...group, sheets, cases: group.cases.map((f, k) => [f, before.S[`A${k + 1}`].value]), changes });
  }
  return { seed: spec.seed, groups };
}

/** Gallery's calculator held to such answers: { tally: { written (the cases taken as written anew), changed }, wrong: lines }. */
export async function check(groups) {
  const add = (sum, tally) => {
    for (const [key, count] of Object.entries(tally)) sum[key] = (sum[key] ?? 0) + count;
  };
  const out = { written: {}, changed: {}, why: {}, wrong: [] };
  for (const group of groups) {
    const bytes = bookOf(group);
    const written = await checkCases(bytes);
    const changed = await checkBook(bytes, group.changes);
    add(out.written, written.tally);
    add(out.changed, changed.tally);
    add(out.why, written.why);
    out.wrong.push(...written.wrong, ...changed.wrong);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const said = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  if (said("--write")) console.log(`${write(said("--write"), specOf({ seed: Number(said("--seed") ?? 1), formulas: Number(said("--formulas") ?? 1200), changes: Number(said("--changes") ?? 3) }))} workbooks`);
  else if (said("--check")) {
    const { wrong, ...tally } = await check((await answersOf(said("--check"))).groups);
    console.log(JSON.stringify(tally));
    for (const line of wrong.slice(0, 60)) console.log(`  ${line}`);
    process.exitCode = wrong.length ? 1 : 0;
  } else if (said("--answers")) {
    const { seed, groups } = await answersOf(said("--answers"));
    const lines = (list) => list.map((each) => `  ${JSON.stringify(each)}`).join(",\n");
    const made = groups.map(({ cases, changes, ...group }) => `{${JSON.stringify(group).slice(1, -1)},"cases":[\n${lines(cases)}\n],"changes":[\n${lines(changes)}\n]}`);
    const text = `{"excel":${JSON.stringify(said("--excel") ?? "")},"seed":${seed},"groups":[\n${made.join(",\n")}\n]}\n`;
    fs.writeFileSync(path.join(here, "answers", "more-functions.json"), text);
    console.log(`answers/more-functions.json: ${Math.round(text.length / 1024)} KB, ${groups.reduce((sum, group) => sum + group.cases.length, 0)} formulas`);
  } else throw new Error("--write <folder>, --check <folder> or --answers <folder>");
}

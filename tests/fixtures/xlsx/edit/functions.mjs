// Usage: node tests/fixtures/xlsx/edit/functions.mjs --write <file.json>
//
// The cases of the formula calculator's answers: the data of the sheet d and the formulas (one a row of the sheet f) that
// make-functions.ps1 has Excel calculate. The workbook it saves is functions.xlsx (the formulas and their results as Excel wrote
// them) and Excel's reading of each is answers/functions.json: { cases: [[cell, function, formula, type, value]] }, where the type is
// number, string, boolean, error, empty, or refused (Excel would not take the formula).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ---------- the data sheet ("d") ----------
const column = (letter, values, from = 1) => values.map((value, at) => [`${letter}${from + at}`, value]);
const formula = (f) => ({ f });
const text = (t) => ({ text: t });
export const DATA = Object.freeze([
  ...column("A", [1, 2, 3, 4, 5, -2, 0, 2.5, 100, 7]),
  ...column("B", [1, text("2"), true, null, "abc", 5, formula('=""'), 0, -1, "苹果", false]),
  ...column("C", [1, formula("=NA()"), formula("=1/0"), 3, formula("=SQRT(-1)")]),
  ...column("D", ["苹果", "香蕉", "苹果", "橙子", "apple", "Apple", "ＡＰＰＬＥ", "苹果-红", null, "葡萄"]),
  ...column("E", [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]),
  ...column("F", [1, 59, 60, 61, 44927, 46023, 46387, 2958465, 0, 25569, 45351]),
  ...column("G", [10, 20, 30, 40, 50, 60]),
  ...column("H", ["甲", "乙", "丙", "丁", "戊", "己"]),
  ...column("I", [100, 200, 300, 400, 500, 600]),
  ...column("J", ["id1", "ID2", "苹果", "a*b", "a?b", "abc", null, 100, text("100"), "a~b"]),
  ...column("K", ["é", "e", "ß", "ss", "Ａ", "A", "①", text("1"), "ａ", "a"]),
  ["G15", 1], ["H15", 2], ["I15", 3], ["J15", 4], ["K15", 5], ["L15", 6],
  ["G16", "a"], ["H16", "b"], ["I16", "c"], ["J16", "d"], ["K16", "e"], ["L16", "f"],
  ["G17", 10], ["H17", 20], ["I17", 30], ["J17", 40], ["K17", 50], ["L17", 60],
  // a descending and an unsorted list, for MATCH
  ...column("M", [60, 50, 40, 30, 20, 10]),
  ...column("N", [30, 10, 60, 20, 50, 40]),
]);

// ---------- the cases ----------
const cases = [];
const add = (group, ...formulas) => {
  for (const each of formulas) cases.push([group, each]);
};
const each = (group, list, make) => add(group, ...list.map(make));

// the values tried in one place: numbers, texts that look like numbers, logic, blank, errors
const SCALARS = ["1", "-1", "2.5", "-2.5", "0", "1E+15", "123456.789", '"3"', '"abc"', "TRUE", "FALSE", "d!A1", "d!B4", "d!B2", "d!B3", "d!C2", '""', '"１２"', '"1,234"', '"50%"', '"  7  "', '"1e3"', "d!B7"];

// ---------- operators ----------
add("operator", "=1+2", "=0.1+0.2", "=0.1+0.2-0.3", "=(0.1+0.2)=0.3", "=1/3*3", "=1-1/3-1/3-1/3", "=100*1.1", "=1.1*1.1", "=4.35*100", "=1E+307*10", "=-2^2", "=2^-2", "=2^0.5", "=(-8)^(1/3)", "=0^0", "=0^-1", "=50%", "=50%%", "=-50%", "=(1+2)%", "=2^3^2", "=-d!A1", "=+d!B10", "=--\"3\"");
add("operator", '="1"+1', '=" 1 "+1', '="1,234"+1', '="50%"+1', '="$5"+1', '="¥5"+1', '="2026-1-1"+1', '="1e3"+1', '="abc"+1', '=""+1', "=TRUE+1", "=FALSE*5", "=d!B4+1", "=d!B7+1", "=d!C2+1", "=d!C3+d!C2", "=d!C2+d!C3", '=d!B2*2', "=d!B3*2", '="１２"+1', '="true"+1', '="12:30"+0', '="-5"*2', '="(5)"+0', '="+5"+0');
add("operator", '="a"&"b"', "=1&2", "=1.5&\"\"", "=TRUE&\"x\"", "=d!B4&\"x\"", "=d!C2&\"x\"", "=1/3&\"\"", "=1E+20&\"\"", "=1E-7&\"\"", "=123456789012345&\"\"", "=0.1+0.2&\"\"", "=-0&\"\"", "=100%&\"\"", "=d!F6&\"\"");
add("operator", "=1=1", "=1<>1", "=1<2", "=2<=1", '="a"="A"', '="apple"="Apple"', '="苹果"="苹果 "', '="1"=1', '="abc"<1', '=1<"1"', "=TRUE>1E+307", '=TRUE>"z"', '="a"<"b"', '="Z"<"a"', '="啊"<"苹"', '="Ａ"="A"', '="é"="e"', '="ß"="ss"', "=d!B4=0", '=d!B4=""', "=d!B4=FALSE", "=d!B7=0", "=0.3-0.2=0.1", '="a10"<"a9"', "=d!C2=1", "=1=d!C3");
add("operator", "=1.005*100", "=2.5*3", "=10/4", "=10/0", "=0/0", "=7-3*2", "=(7-3)*2", "=3^2*2", "=2*-3", "=--TRUE", "=1*\"\"", "=123456789*123456789", "=9999999999999999+0", "=1/7", "=5E-324*1", "=1E+308+1E+308");

// ---------- aggregates ----------
for (const fn of ["SUM", "AVERAGE", "MIN", "MAX", "PRODUCT", "MEDIAN", "COUNT", "COUNTA"]) {
  add(fn, ...["d!A1:A10", "d!B1:B11", "d!D1:D10", "d!C1:C5", "d!A1:A3,d!A5", "1,2,3", '"1",2', '"abc",2', "TRUE,1", "d!B2", "d!B3", "d!B4", "d!B4:B4", '"",1', "d!C3,d!C2", "d!C2,d!C3", "d!A1:B10", '"１２",1', "1,,3", "d!F1:F7", "d!C4", "-5,-3", "d!B7", "NA()", "d!A:A"].map((args) => `=${fn}(${args})`));
}
each("COUNTBLANK", ["d!A1:A10", "d!B1:B11", "d!B4", "d!B7", "d!B1:C11", "d!D1:D10", "d!J1:J10", "d!C1:C5", "d!Z1:Z100", "d!A1:N20", "d!B7:B8", "d!A20:A30", "d!B1", "d!B2", "d!D9", "d!E1:E10", "d!M1:M8", "d!N1:N10", "d!F9:F12", "d!C2:C3"], (a) => `=COUNTBLANK(${a})`);
for (const fn of ["LARGE", "SMALL"]) {
  add(fn, ...["d!A1:A10,1", "d!A1:A10,2", "d!A1:A10,10", "d!A1:A10,11", "d!A1:A10,0", "d!A1:A10,-1", "d!A1:A10,2.5", "d!A1:A10,1.2", "d!B1:B11,1", "d!B1:B11,5", "d!C1:C5,1", "d!D1:D10,1", "d!A1:A3,\"2\"", "d!A1:A3,\"a\"", "d!A1:A3,TRUE", "d!A1:A3,d!B4", "d!A8,1", "5,1", "d!E1:E10,3", "d!F1:F11,1", "d!A1:A10,d!C2"].map((args) => `=${fn}(${args})`));
}
each("SUMPRODUCT", [
  "d!A1:A10,d!E1:E10", "d!A1:A5", "d!A1:A5,d!A1:A5", "d!A1:A5,d!E1:E5", "d!A1:A5,d!E1:E4", "d!B1:B11,d!B1:B11", "d!C1:C5,d!A1:A5", "d!D1:D5,d!A1:A5", "d!A1:A5,d!E1:E5,d!A1:A5", "d!A1,d!A2", "3,4", "d!A1:A3,d!G15:I15", "(d!A1:A10>2)*1", "--(d!D1:D10=\"苹果\"),d!E1:E10", "(d!D1:D10=\"苹果\")*(d!E1:E10)", "(d!D1:D10=\"apple\")*1", "d!A1:A10*2", "(d!A1:A10>0)*(d!E1:E10>30)", "d!A1:A10,d!A1:A10*0", "LEN(d!D1:D10)", "d!E1:E10/d!A1:A10", "d!G1:I6", "d!G1:G6,d!I1:I6", "d!G15:L15,d!G17:L17", "d!B4:B5,d!A1:A2", "\"3\",2", "TRUE,1", "{1,2,3},{4,5,6}", "{1;2;3},d!A1:A3", "(d!C1:C5=1)*1",
], (a) => `=SUMPRODUCT(${a})`);

// ---------- criteria ----------
const CRITERIA = ['">5"', '">=40"', '"<30"', '"<>"', '""', '"="', '"=苹果"', '"苹果"', '"<>苹果"', '"苹*"', '"??"', '"*果*"', '"apple"', '"APPLE"', '"a~*b"', '"a?b"', "1", "TRUE", '"TRUE"', '">b"', "100", '"100"', "d!D1", "d!B4", '"~~"', '"=a*"', '"<>*"', '"*"', '"=100"', '">=苹果"', "NA()", '"#N/A"'];
for (const c of CRITERIA) {
  add("COUNTIF", `=COUNTIF(d!D1:D10,${c})`, `=COUNTIF(d!J1:J10,${c})`);
}
add("COUNTIF", '=COUNTIF(d!A1:A10,">2")', "=COUNTIF(d!A1:A10,2)", '=COUNTIF(d!B1:B11,"2")', "=COUNTIF(d!B1:B11,2)", "=COUNTIF(d!B1:B11,TRUE)", '=COUNTIF(d!B1:B11,"<>5")', '=COUNTIF(d!C1:C5,"#N/A")', '=COUNTIF(d!K1:K10,"e")', '=COUNTIF(d!K1:K10,"ss")', '=COUNTIF(d!K1:K10,"a")', '=COUNTIF(d!K1:K10,1)', '=COUNTIF(d!F1:F11,">=1900-3-1")', '=COUNTIF(d!F1:F11,"2026-1-1")', '=COUNTIF(d!A1:A10,">"&d!A2)');
for (const c of CRITERIA.filter((_, at) => at % 2 === 0)) add("SUMIF", `=SUMIF(d!D1:D10,${c},d!E1:E10)`, `=SUMIF(d!A1:A10,${c})`);
add("SUMIF", '=SUMIF(d!D1:D10,"苹果",d!E1)', '=SUMIF(d!D1:D10,"苹果",d!E1:E3)', '=SUMIF(d!D1:D3,"苹果",d!E1:E10)', '=SUMIF(d!A1:A10,">0")', '=SUMIF(d!A1:A10,">0",d!B1:B10)', '=SUMIF(d!A1:A10,"<=0",d!C1:C10)', '=SUMIF(d!B1:B10,"abc",d!A1:A10)', '=SUMIF(d!D1:D10,"*",d!E1:E10)', '=SUMIF(d!D1:D10,"<>苹果",d!E1:E10)', '=SUMIF(d!G1:G6,">25",d!I1:I6)');
for (const c of CRITERIA.filter((_, at) => at % 2 === 1)) add("AVERAGEIF", `=AVERAGEIF(d!D1:D10,${c},d!E1:E10)`, `=AVERAGEIF(d!A1:A10,${c})`);
add("AVERAGEIF", '=AVERAGEIF(d!A1:A10,">1000")', '=AVERAGEIF(d!D1:D10,"葡萄",d!E1:E10)', '=AVERAGEIF(d!D1:D10,"不存在",d!E1:E10)', '=AVERAGEIF(d!A1:A10,">0",d!B1:B10)', '=AVERAGEIF(d!B1:B11,">0")');
add("COUNTIFS", '=COUNTIFS(d!D1:D10,"苹果")', '=COUNTIFS(d!D1:D10,"苹果",d!E1:E10,">10")', '=COUNTIFS(d!D1:D10,"苹*",d!E1:E10,"<=60")', '=COUNTIFS(d!A1:A10,">0",d!E1:E10,">=50")', '=COUNTIFS(d!A1:A10,">0",d!E1:E5,">=50")', '=COUNTIFS(d!D1:D10,"*",d!D1:D10,"<>苹果")', '=COUNTIFS(d!D1:D10,"",d!E1:E10,">0")', '=COUNTIFS(d!A1:A10,"<>0",d!A1:A10,"<5")', '=COUNTIFS(d!C1:C5,">0",d!A1:A5,">0")', '=COUNTIFS(d!D1:D10,"apple",d!E1:E10,">0")', '=COUNTIFS(d!B1:B10,"<>",d!A1:A10,">=0")', '=COUNTIFS(d!D1:D10,"??",d!E1:E10,">0")', '=COUNTIFS(d!E1:E10,">"&d!E3,d!E1:E10,"<"&d!E8)', '=COUNTIFS(d!D1:D10,"橙子",d!E1:E10,40)', '=COUNTIFS(d!G1:G6,">=30",d!H1:H6,"<>丁")', '=COUNTIFS(d!A1:A10,100,d!A1:A10,100)', '=COUNTIFS(d!J1:J10,"a?b")', '=COUNTIFS(d!J1:J10,"a~?b")', '=COUNTIFS(d!K1:K10,"Ａ")', '=COUNTIFS(d!F1:F11,">60",d!F1:F11,"<46000")');
add("SUMIFS", '=SUMIFS(d!E1:E10,d!D1:D10,"苹果")', '=SUMIFS(d!E1:E10,d!D1:D10,"苹果",d!E1:E10,">10")', '=SUMIFS(d!E1:E10,d!D1:D10,"苹*",d!A1:A10,">0")', '=SUMIFS(d!E1:E10,d!A1:A10,">0",d!A1:A10,"<5")', '=SUMIFS(d!E1:E5,d!D1:D10,"苹果")', '=SUMIFS(d!E1:E10,d!D1:D5,"苹果")', '=SUMIFS(d!C1:C5,d!A1:A5,">0")', '=SUMIFS(d!B1:B10,d!A1:A10,">0")', '=SUMIFS(d!E1:E10,d!D1:D10,"不存在")', '=SUMIFS(d!E1:E10,d!D1:D10,"<>苹果")', '=SUMIFS(d!E1:E10,d!D1:D10,"*")', '=SUMIFS(d!E1:E10,d!D1:D10,"")', '=SUMIFS(d!I1:I6,d!G1:G6,">="&d!G3)', '=SUMIFS(d!I1:I6,d!H1:H6,"乙")', '=SUMIFS(d!E1:E10,d!D1:D10,d!D1)', '=SUMIFS(d!E1:E10,d!J1:J10,100)', '=SUMIFS(d!E1:E10,d!J1:J10,"100")', '=SUMIFS(d!E1:E10,d!B1:B10,TRUE)', '=SUMIFS(d!E1:E10,d!D1:D10,"?????")', '=SUMIFS(d!E1:E10,d!A1:A10,"<>")');
add("AVERAGEIFS", '=AVERAGEIFS(d!E1:E10,d!D1:D10,"苹果")', '=AVERAGEIFS(d!E1:E10,d!D1:D10,"苹果",d!E1:E10,">10")', '=AVERAGEIFS(d!E1:E10,d!D1:D10,"不存在")', '=AVERAGEIFS(d!E1:E10,d!A1:A10,">0",d!A1:A10,"<5")', '=AVERAGEIFS(d!E1:E5,d!D1:D10,"苹果")', '=AVERAGEIFS(d!B1:B10,d!A1:A10,">0")', '=AVERAGEIFS(d!C1:C5,d!A1:A5,">0")', '=AVERAGEIFS(d!E1:E10,d!D1:D10,"<>苹果")', '=AVERAGEIFS(d!I1:I6,d!G1:G6,">25")', '=AVERAGEIFS(d!I1:I6,d!H1:H6,"甲")', '=AVERAGEIFS(d!D1:D10,d!E1:E10,">0")', '=AVERAGEIFS(d!E1:E10,d!D1:D10,"*果*")', '=AVERAGEIFS(d!E1:E10,d!D1:D10,"??")', '=AVERAGEIFS(d!E1:E10,d!J1:J10,100)', '=AVERAGEIFS(d!E1:E10,d!K1:K10,"e")', '=AVERAGEIFS(d!E1:E10,d!B1:B10,"abc")', '=AVERAGEIFS(d!E1:E10,d!B1:B10,"<>")', '=AVERAGEIFS(d!E1:E10,d!D1:D10,"")', '=AVERAGEIFS(d!A1:A10,d!A1:A10,">=0")', '=AVERAGEIFS(d!E1:E10,d!F1:F10,">60")');

// ---------- logic ----------
for (const s of SCALARS) add("IF", `=IF(${s},"y","n")`);
add("IF", '=IF(1>0,d!B4,"n")', '=IF(0,"y")', '=IF(1,,2)', '=IF(0,1,)', '=IF(1,d!C2,2)', '=IF(0,d!C2,2)', '=IF(1,"a",1/0)', '=IF("TRUE",1,2)', '=IF("false",1,2)', '=IF(d!A1:A1,1,2)', '=IF(1,d!B7,2)', '=IF(1,d!B1,2)&"x"', '=IF(,1,2)', '=IF(TRUE,)');
add("IFS", '=IFS(TRUE,1)', '=IFS(FALSE,1)', '=IFS(FALSE,1,TRUE,2)', '=IFS(d!A1>0,"正",d!A1<0,"负",TRUE,"零")', '=IFS(d!A6>0,"正",d!A6<0,"负",TRUE,"零")', '=IFS(d!A7>0,"正",d!A7<0,"负",TRUE,"零")', '=IFS(d!C2,1,TRUE,2)', '=IFS(FALSE,d!C2,TRUE,2)', '=IFS(TRUE,d!C2)', '=IFS("abc",1,TRUE,2)', '=IFS("TRUE",1,TRUE,2)', '=IFS("",1,TRUE,2)', '=IFS(d!B4,1,TRUE,2)', '=IFS(0,1,"",2)', '=IFS(1,,TRUE,2)', '=IFS(FALSE,1,TRUE,d!B4)', '=IFS(d!B2,1,TRUE,2)', '=IFS(d!B3,1,TRUE,2)', '=IFS(2,"a",TRUE,"b")', '=IFS(-1,"a",TRUE,"b")', '=IFS(FALSE,1/0,TRUE,3)', '=IFS(1/0,1,TRUE,3)');
const ERRORS = ["1/0", "NA()", "SQRT(-1)", "d!C2", "d!C3", "d!C5", "d!A1", '"x"', "d!B4", "d!B7", "TRUE", "0", "VLOOKUP(99,d!G1:I6,2,FALSE)", '"a"+1', "INDEX(d!A1:A3,9)", "NOSUCH()"];
for (const e of ERRORS) add("IFERROR", `=IFERROR(${e},"错")`, `=IFERROR(${e},d!B4)`);
add("IFERROR", '=IFERROR(1/0,1/0)', '=IFERROR(1,1/0)', "=IFERROR(d!A1*2,0)", '=IFERROR(,"x")', '=IFERROR(1/0,)');
for (const e of ERRORS) add("IFNA", `=IFNA(${e},"缺")`);
add("IFNA", "=IFNA(NA(),d!B4)", "=IFNA(NA(),1/0)", "=IFNA(MATCH(99,d!G1:G6,0),-1)", '=IFNA(MATCH(20,d!G1:G6,0),-1)');
const LOGIC = ["TRUE", "FALSE", "1", "0", "2", '"TRUE"', '"abc"', '""', "d!B4", "d!C2", "d!A1:A10", "d!A7", "d!B1:B11", "d!D1:D10", "d!B1,d!B2", "1,0", "1,1", "0,0", "TRUE,d!C2", "d!C2,TRUE", "FALSE,d!C3", '"x",TRUE', "d!B4,TRUE", "d!B4,d!B4", "d!D1:D3,TRUE"];
for (const l of LOGIC) add("AND", `=AND(${l})`);
for (const l of LOGIC) add("OR", `=OR(${l})`);
for (const s of SCALARS) add("NOT", `=NOT(${s})`);
add("CHOOSE", "=CHOOSE(1,\"a\",\"b\")", "=CHOOSE(2,\"a\",\"b\")", "=CHOOSE(3,\"a\",\"b\")", "=CHOOSE(0,\"a\")", "=CHOOSE(1.9,\"a\",\"b\")", "=CHOOSE(\"2\",\"a\",\"b\")", "=CHOOSE(TRUE,\"a\",\"b\")", "=CHOOSE(d!B4,\"a\")", "=CHOOSE(d!C2,\"a\")", "=CHOOSE(-1,\"a\")", "=CHOOSE(1,d!C2)", "=CHOOSE(2,d!C2,\"b\")", "=CHOOSE(1,d!B4)", "=CHOOSE(1,)", "=SUM(CHOOSE(2,d!A1:A3,d!E1:E3))", "=CHOOSE(d!A2,10,20,30)", "=CHOOSE(1,1/0,2)", "=CHOOSE(2,1/0,2)", "=CHOOSE(\"x\",1)", "=CHOOSE(2.999,1,2,3)", "=CHOOSE(30,1,2)");

// ---------- lookup ----------
const KEYS = ["10", "20", "25", "60", "65", "5", "0", '"20"', '"甲"', '"apple"', "TRUE", "d!B4", "d!C2", "d!G3", '""'];
for (const k of KEYS) add("VLOOKUP", `=VLOOKUP(${k},d!G1:I6,2,FALSE)`, `=VLOOKUP(${k},d!G1:I6,3,TRUE)`);
add("VLOOKUP", "=VLOOKUP(20,d!G1:I6,1)", "=VLOOKUP(20,d!G1:I6,4,FALSE)", "=VLOOKUP(20,d!G1:I6,0,FALSE)", "=VLOOKUP(20,d!G1:I6,-1,FALSE)", "=VLOOKUP(20,d!G1:I6,2.9,FALSE)", '=VLOOKUP(20,d!G1:I6,"2",FALSE)', '=VLOOKUP("ID1",d!J1:J10,1,FALSE)', '=VLOOKUP("id2",d!J1:J10,1,FALSE)', '=VLOOKUP("苹*",d!D1:E10,2,FALSE)', '=VLOOKUP("*果",d!D1:E10,2,FALSE)', '=VLOOKUP("苹?",d!D1:E10,2,FALSE)', '=VLOOKUP("a~*b",d!J1:J10,1,FALSE)', '=VLOOKUP("a?b",d!J1:J10,1,FALSE)', "=VLOOKUP(100,d!J1:J10,1,FALSE)", '=VLOOKUP("100",d!J1:J10,1,FALSE)', '=VLOOKUP("ａｐｐｌｅ",d!D1:E10,2,FALSE)', '=VLOOKUP("Ａ",d!K1:K10,1,FALSE)', '=VLOOKUP("e",d!K1:K10,1,FALSE)', '=VLOOKUP("é",d!K1:K10,1,FALSE)', '=VLOOKUP("ss",d!K1:K10,1,FALSE)', "=VLOOKUP(20,d!G1:I6,2,1)", "=VLOOKUP(20,d!G1:I6,2,0)", '=VLOOKUP(20,d!G1:I6,2,"FALSE")', "=VLOOKUP(20,d!G1:I6,2,d!B4)", "=VLOOKUP(20,d!G1:I6,2,)");
for (const k of ["1", "2", "3.5", "6", "7", "0", '"a"', '"c"', "TRUE", "d!C2"]) add("HLOOKUP", `=HLOOKUP(${k},d!G15:L17,2,FALSE)`, `=HLOOKUP(${k},d!G15:L17,3,TRUE)`);
add("HLOOKUP", "=HLOOKUP(1,d!G15:L17,4,FALSE)", "=HLOOKUP(1,d!G15:L17,0,FALSE)", "=HLOOKUP(1,d!G15:L17,1,FALSE)", '=HLOOKUP("C",d!G16:L17,2,FALSE)', '=HLOOKUP("e*",d!G16:L17,2,FALSE)', "=HLOOKUP(2,d!G15:L17,2)", "=HLOOKUP(d!H15,d!G15:L17,3,FALSE)");
for (const k of KEYS) add("XLOOKUP", `=XLOOKUP(${k},d!G1:G6,d!H1:H6)`, `=XLOOKUP(${k},d!G1:G6,d!I1:I6,"无")`);
add("XLOOKUP", "=XLOOKUP(20,d!G1:G6,d!H1:H5)", "=XLOOKUP(20,d!G1:G5,d!H1:H6)", '=XLOOKUP("ID1",d!J1:J10,d!J1:J10)', '=XLOOKUP("苹*",d!D1:D10,d!E1:E10)', '=XLOOKUP("苹果",d!D1:D10,d!E1:E10)', '=XLOOKUP("APPLE",d!D1:D10,d!E1:E10)', "=XLOOKUP(100,d!J1:J10,d!E1:E10)", '=XLOOKUP("100",d!J1:J10,d!E1:E10)', "=SUM(XLOOKUP(2,d!G15:L15,d!G17:L17))", "=XLOOKUP(2,d!G15:L15,d!G17:L17)", "=XLOOKUP(20,d!G1:G6,d!H1:H6,,0)", "=XLOOKUP(20,d!G1:G6,d!H1:H6,\"无\",0,1)", "=XLOOKUP(20,d!G1:G6,d!H1:H6,\"无\",0,-1)", "=XLOOKUP(\"苹果\",d!D1:D10,d!E1:E10,\"无\",0,-1)", "=XLOOKUP(d!B4,d!J1:J10,d!E1:E10)", "=XLOOKUP(25,d!G1:G6,d!H1:H6,\"无\",-1)", "=XLOOKUP(25,d!G1:G6,d!H1:H6,\"无\",1)", "=XLOOKUP(1,(d!D1:D10=\"橙子\")*1,d!E1:E10)");
add("INDEX", "=INDEX(d!G1:I6,1,1)", "=INDEX(d!G1:I6,6,3)", "=INDEX(d!G1:I6,7,1)", "=INDEX(d!G1:I6,1,4)", "=INDEX(d!G1:I6,0,1)", "=SUM(INDEX(d!G1:I6,0,3))", "=SUM(INDEX(d!G1:I6,2,0))", "=INDEX(d!A1:A10,3)", "=INDEX(d!G15:L15,3)", "=INDEX(d!A1:A10,0)", "=INDEX(d!A1:A10,-1)", "=INDEX(d!A1:A10,2.9)", '=INDEX(d!A1:A10,"2")', "=INDEX(d!A1:A10,TRUE)", "=INDEX(d!A1:A10,d!B4)", "=INDEX(d!A1:A10,d!C2)", "=INDEX(d!B1:B11,4)", "=INDEX(d!B1:B11,4)&\"x\"", "=INDEX(d!B1:B11,7)", "=INDEX(d!C1:C5,2)", "=INDEX(d!G1:I6,2)", "=INDEX(d!G1:G6,2,1)", "=INDEX(d!G1:G6,2,2)", "=INDEX(d!A1:A10,1,1)", "=INDEX({10,20,30},2)", "=INDEX(d!G1:I6,,2)", "=SUM(INDEX(d!A1:A10,2):INDEX(d!A1:A10,4))", "=ROW(INDEX(d!A1:A10,5))", "=INDEX(d!A1,1)", "=INDEX(d!G15:L17,2,3)");
for (const k of KEYS) add("MATCH", `=MATCH(${k},d!G1:G6,0)`, `=MATCH(${k},d!G1:G6,1)`);
for (const k of ["10", "25", "60", "65", "5"]) add("MATCH", `=MATCH(${k},d!M1:M6,-1)`, `=MATCH(${k},d!N1:N6,0)`);
add("MATCH", "=MATCH(20,d!G1:G6)", '=MATCH("apple",d!D1:D10,0)', '=MATCH("苹*",d!D1:D10,0)', '=MATCH("*红",d!D1:D10,0)', '=MATCH("苹?",d!D1:D10,0)', '=MATCH("a~*b",d!J1:J10,0)', '=MATCH("a~?b",d!J1:J10,0)', '=MATCH("ID1",d!J1:J10,0)', "=MATCH(100,d!J1:J10,0)", '=MATCH("100",d!J1:J10,0)', "=MATCH(2,d!G15:L15,0)", "=MATCH(2,d!G15:I16,0)", "=MATCH(TRUE,d!B1:B11,0)", "=MATCH(0,d!B1:B11,0)", '=MATCH("abc",d!B1:B11,0)', '=MATCH("e",d!K1:K10,0)', '=MATCH("Ａ",d!K1:K10,0)', "=MATCH(1,(d!D1:D10=\"橙子\")*1,0)", "=MATCH(20,d!N1:N6,1)", "=MATCH(55,d!N1:N6,1)", "=MATCH(20,d!G1:G6,2)", "=MATCH(20,d!G1:G6,-1)");

// ---------- numbers ----------
const PAIRS = ["2.5,0", "3.5,0", "-2.5,0", "-3.5,0", "1.005,2", "2.675,2", "1234.5678,2", "1234.5678,-2", "-1234.5678,-2", "0.5,0", "-0.5,0", "1.45,1", "1.55,1", "100,-3", "1E+15,2", "123.456,10", "123.456,-10", "5,1.9", "5.55,\"1\"", "d!A8,0", "d!B4,2", "d!C2,2", "2.5,d!C2", "-1.234567,4", "0,2", "99.995,2", "1.0049999999999999,2", "4.35,1", "8.875,2", "\"2.5\",0"];
for (const fn of ["ROUND", "ROUNDUP", "ROUNDDOWN"]) each(fn, PAIRS, (p) => `=${fn}(${p})`);
each("TRUNC", [...SCALARS, "8.9", "-8.9", "3.14159,2", "-3.14159,2", "1234.5,-2", "0.1+0.2,20"], (s) => `=TRUNC(${s})`);
each("INT", [...SCALARS, "8.9", "-8.9", "-0.0000001", "1E+300"], (s) => `=INT(${s})`);
each("ABS", [...SCALARS, "-1E+300"], (s) => `=ABS(${s})`);
each("SQRT", [...SCALARS, "4", "2", "-4", "1E+308"], (s) => `=SQRT(${s})`);
each("MOD", ["7,3", "-7,3", "7,-3", "-7,-3", "7.5,2", "1,0.1", "0.3,0.1", "10,0", "0,5", "5,0.2", "1E+15,7", "123456789012,10", "1E+20,3", "d!A1,d!A2", "d!B4,3", "3,d!B4", "d!C2,3", "\"7\",3", "TRUE,2", "-1,100", "100.5,-1", "3,3", "-3.5,1", "2,0.3", "7,1E-10"], (p) => `=MOD(${p})`);
each("POWER", ["2,10", "2,-1", "0,0", "0,-1", "-8,1/3", "-8,3", "4,0.5", "10,308", "10,309", "1.1,2", "d!A1,d!A2", "d!B4,2", "2,d!B4", "d!C2,2", "\"2\",\"3\"", "TRUE,2", "2,1000", "-2,0.5", "9,0.5", "1,1E+300", "-1,1E+15", "0.1,3"], (p) => `=POWER(${p})`);

// ---------- text ----------
const TEXTS = ['"abcdef"', '"苹果香蕉"', '"ＡＢＣ"', '"a😀b"', '""', '"  a  b  "', "123.45", "TRUE", "d!B4", "d!C2", "d!D7", "d!F6", '"é"', '"ß"', "1/3", "1E+20"];
for (const t of TEXTS) add("LEN", `=LEN(${t})`);
add("LEN", "=LEN(d!A8)", "=LEN(-100)", "=LEN(0.1+0.2)", "=LEN(d!B7)", "=LEN(d!B2)");
for (const fn of ["LEFT", "RIGHT"]) {
  for (const t of ['"abcdef"', '"苹果香蕉"', '"a😀b"', '"ＡＢＣ"']) add(fn, `=${fn}(${t})`, `=${fn}(${t},2)`, `=${fn}(${t},0)`, `=${fn}(${t},100)`);
  add(fn, `=${fn}("abc",-1)`, `=${fn}("abc",2.9)`, `=${fn}("abc","2")`, `=${fn}("abc",TRUE)`, `=${fn}(12345,2)`, `=${fn}(TRUE,2)`, `=${fn}(d!B4,2)`, `=${fn}(d!C2,1)`, `=${fn}("a",d!B4)`, `=${fn}(d!F6,3)`, `=${fn}(1/3,5)`);
}
add("MID", '=MID("abcdef",1,2)', '=MID("abcdef",2,100)', '=MID("abcdef",7,2)', '=MID("abcdef",0,2)', '=MID("abcdef",-1,2)', '=MID("abcdef",1,-1)', '=MID("abcdef",1,0)', '=MID("abcdef",2.9,2.9)', '=MID("苹果香蕉",2,2)', '=MID("a😀b",2,1)', '=MID("a😀b",2,2)', '=MID("a😀b",3,1)', '=MID("ＡＢＣ",2,1)', '=MID(12345,2,2)', '=MID(TRUE,2,2)', "=MID(d!B4,1,1)", "=MID(d!C2,1,1)", '=MID("abc","2","1")', '=MID("abc",TRUE,TRUE)', '=MID("abc",d!B4,1)', '=MID("abc",1,32768)', '=MID("abc",32768,1)', "=MID(d!F6,1,3)", '=MID(-1.5,1,3)');
each("TRIM", ['"  a  b  "', '"a　b"', '"　a　"', '" 苹 果 "', '"a"&CHAR(10)&"b"', '"a"&CHAR(9)&"b"', '"  "', '""', "123", "TRUE", "d!B4", "d!C2", '"a  b   c"', '" a"', '"a "', '"a"&CHAR(160)&"b"', '"  "&CHAR(13)&"  "', "-1.50", '"  1  "', "d!D1"], (t) => `=TRIM(${t})`);
for (const fn of ["UPPER", "LOWER"]) each(fn, ['"abc"', '"ABC"', '"aBc"', '"苹果"', '"ａｂｃ"', '"ＡＢＣ"', '"é"', '"É"', '"ß"', '"İ"', '"ǅ"', '"ﬁ"', '"αβγ"', '"ΑΒΓ"', '"ǆ"', "TRUE", "123", "d!B4", "d!C2", '"a-B c1"'], (t) => `=${fn}(${t})`);
add("CONCATENATE", '=CONCATENATE("a","b")', '=CONCATENATE("a")', "=CONCATENATE(1,2,3)", "=CONCATENATE(TRUE,FALSE)", '=CONCATENATE(d!B4,"x")', "=CONCATENATE(d!C2)", '=CONCATENATE(d!A1,"-",d!D1)', "=CONCATENATE(1/3)", "=CONCATENATE(d!F6)", '=CONCATENATE("苹果",100%)', "=CONCATENATE(1E+20)", "=CONCATENATE(0.1+0.2)", '=CONCATENATE("",)', '=CONCATENATE(d!B7,d!B7)', "=CONCATENATE(d!B1:B2)", "=CONCATENATE(d!C3,d!C2)", "=CONCATENATE(123456789012345)", "=CONCATENATE(1.23456789012345E-9)", "=CONCATENATE(-0.00001)", '=CONCATENATE(d!A8,d!A9)');
add("CONCAT", "=CONCAT(d!A1:A5)", "=CONCAT(d!D1:D10)", "=CONCAT(d!B1:B11)", "=CONCAT(d!C1:C5)", "=CONCAT(d!G1:I2)", '=CONCAT("a","b")', "=CONCAT(1,TRUE)", "=CONCAT(d!B4)", '=CONCAT("")', "=CONCAT(d!A1,d!G15:L15)", "=CONCAT(d!D1:D3,d!E1:E3)", "=CONCAT(NA())", "=CONCAT(d!J1:J10)", "=CONCAT(d!Z1:Z9)", "=CONCAT(1/3,2/3)", "=CONCAT(d!K1:K10)", "=CONCAT(d!F1:F8)", "=CONCAT(d!C3,d!C2)", "=CONCAT(d!A1:A10)", "=CONCAT(d!H1:H6)");
for (const [delimiter, ignore] of [['","', "TRUE"], ['","', "FALSE"], ['""', "TRUE"], ['"、"', "TRUE"], ['"ab"', "FALSE"]]) {
  add("TEXTJOIN", `=TEXTJOIN(${delimiter},${ignore},d!D1:D10)`, `=TEXTJOIN(${delimiter},${ignore},d!B1:B5)`, `=TEXTJOIN(${delimiter},${ignore},"a","","b")`);
}
add("TEXTJOIN", '=TEXTJOIN(",",TRUE,d!C1:C5)', '=TEXTJOIN(1,TRUE,"a","b")', '=TEXTJOIN(TRUE,TRUE,"a","b")', '=TEXTJOIN(",",1,"a",d!B4)', '=TEXTJOIN(",",0,d!B4,d!B7)', '=TEXTJOIN(",",TRUE,d!B4)', '=TEXTJOIN(d!G15:L15,TRUE,d!H1:H6)', '=TEXTJOIN(d!B4,TRUE,"a","b")', "=TEXTJOIN(\",\",TRUE,d!G1:I2)", '=TEXTJOIN(",","x","a")', "=TEXTJOIN(\",\",TRUE,1/3,d!F6)");
const HAY = ['"abcabc"', '"苹果香蕉苹果"', '"a.b*c?"', '"ＡbＣ"', '"a😀b😀"'];
for (const [needle, start] of [['"b"', ""], ['"B"', ""], ['"c"', ",4"], ['"苹"', ",2"], ['"*"', ""], ['""', ""], ['"😀"', ",4"]]) for (const hay of HAY) add("FIND", `=FIND(${needle},${hay}${start})`);
add("FIND", '=FIND("a","abc",0)', '=FIND("a","abc",4)', '=FIND("a","abc",-1)', '=FIND("a","abc",2.9)', "=FIND(1,123.1)", '=FIND("R",TRUE)', '=FIND(d!B4,"abc")', '=FIND("a",d!B4)', '=FIND("a",d!C2)', '=FIND("abcd","abc")', '=FIND("","abc",4)', '=FIND("","abc",5)', '=FIND("é","e")', '=FIND("Ａ","A")');
add("SUBSTITUTE", '=SUBSTITUTE("abcabc","b","x")', '=SUBSTITUTE("abcabc","b","x",2)', '=SUBSTITUTE("abcabc","b","x",3)', '=SUBSTITUTE("abcabc","b","x",0)', '=SUBSTITUTE("abcabc","b","x",-1)', '=SUBSTITUTE("abcabc","B","x")', '=SUBSTITUTE("abc","","x")', '=SUBSTITUTE("abc","b","")', '=SUBSTITUTE("aaaa","aa","b")', '=SUBSTITUTE("aaaa","aa","b",2)', '=SUBSTITUTE("苹果苹果","果","子")', '=SUBSTITUTE("a*b","*","?")', '=SUBSTITUTE(123123,1,9)', "=SUBSTITUTE(TRUE,\"R\",\"r\")", '=SUBSTITUTE(d!B4,"a","b")', '=SUBSTITUTE(d!C2,"a","b")', '=SUBSTITUTE("abc",d!C2,"b")', '=SUBSTITUTE("ＡＡ","A","x")', '=SUBSTITUTE("a😀a","😀","!")', '=SUBSTITUTE("abc","b","x",1.9)', '=SUBSTITUTE("abc","b","x","1")', '=SUBSTITUTE("abc","abc","abcabc")', '=SUBSTITUTE("","a","b")');
add("REPLACE", '=REPLACE("abcdef",2,3,"XY")', '=REPLACE("abcdef",1,0,"XY")', '=REPLACE("abcdef",7,3,"XY")', '=REPLACE("abcdef",100,3,"XY")', '=REPLACE("abcdef",0,1,"XY")', '=REPLACE("abcdef",-1,1,"XY")', '=REPLACE("abcdef",1,-1,"XY")', '=REPLACE("abcdef",2.9,1.9,"X")', '=REPLACE("苹果香蕉",2,2,"子")', '=REPLACE("a😀b",2,1,"x")', '=REPLACE("a😀b",2,2,"x")', '=REPLACE(123456,2,2,"x")', '=REPLACE(TRUE,1,1,"t")', '=REPLACE(d!B4,1,1,"x")', '=REPLACE("abc",2,1,"")', '=REPLACE("abc",2,1,d!C2)', '=REPLACE(d!C2,2,1,"x")', '=REPLACE("abc","2","1","x")', '=REPLACE("abc",TRUE,1,"x")', '=REPLACE("abc",1,100,"x")', '=REPLACE("",1,1,"x")');
each("VALUE", ['"123"', '" 123 "', '"1,234.5"', '"12,34"', '"50%"', '"$5"', '"¥5"', '"￥5"', '"€5"', '"-5"', '"(5)"', '"+5"', '"1e3"', '"1E-3"', '".5"', '"5."', '"1 1/2"', '"abc"', '""', '" "', "TRUE", "123", "d!B4", "d!C2", '"2026-1-1"', '"2026/12/27"', '"2026年12月27日"', '"12月27日"', '"12:30"', '"12:30:45"', '"2026-1-1 8:30"', '"１２３"', '"1.2.3"', '"--5"', '"5%%"', '"0x10"', '"Infinity"', '"1,234,567"', '"1900-2-29"', '"9999-12-31"'], (t) => `=VALUE(${t})`);

// ---------- dates ----------
add("DATE", "=DATE(2026,12,27)", "=DATE(2026,13,1)", "=DATE(2026,0,1)", "=DATE(2026,-1,1)", "=DATE(2026,1,32)", "=DATE(2026,1,0)", "=DATE(2026,1,-1)", "=DATE(2024,2,29)", "=DATE(2025,2,29)", "=DATE(1900,1,1)", "=DATE(1900,1,0)", "=DATE(1900,2,28)", "=DATE(1900,2,29)", "=DATE(1900,3,1)", "=DATE(1899,12,31)", "=DATE(126,1,1)", "=DATE(0,1,1)", "=DATE(-1,1,1)", "=DATE(10000,1,1)", "=DATE(9999,12,31)", "=DATE(9999,12,32)", "=DATE(2026,1.9,1.9)", '=DATE("2026","1","1")', "=DATE(TRUE,1,1)", "=DATE(d!C2,1,1)", "=DATE(d!B4,1,1)", "=DATE(2026,1,100000)", "=DATE(2026,100000,1)", "=DATE(2026,-25,1)", "=DATE(1900,-1,1)");
const SERIALS = ["0", "1", "59", "60", "61", "366", "367", "44927", "46023", "46383", "2958465", "2958466", "-1", "0.5", "46383.75", '"2026-12-27"', '"2026/12/27"', '"12:00"', "TRUE", "d!B4", "d!C2", '"abc"', "d!F10"];
for (const fn of ["YEAR", "MONTH", "DAY"]) each(fn, SERIALS, (s) => `=${fn}(${s})`);
for (const s of SERIALS.slice(0, 14)) add("WEEKDAY", `=WEEKDAY(${s})`);
add("WEEKDAY", "=WEEKDAY(46383,1)", "=WEEKDAY(46383,2)", "=WEEKDAY(46383,3)", "=WEEKDAY(46383,11)", "=WEEKDAY(46383,12)", "=WEEKDAY(46383,13)", "=WEEKDAY(46383,14)", "=WEEKDAY(46383,15)", "=WEEKDAY(46383,16)", "=WEEKDAY(46383,17)", "=WEEKDAY(46383,4)", "=WEEKDAY(46383,0)", "=WEEKDAY(46383,18)", "=WEEKDAY(46383,2.9)", '=WEEKDAY(46383,"2")', "=WEEKDAY(46383,d!B4)", '=WEEKDAY("2026-12-27",2)');
add("EDATE", "=EDATE(46023,1)", "=EDATE(46023,-1)", "=EDATE(46023,12)", "=EDATE(46053,1)", "=EDATE(45321,1)", "=EDATE(45322,1)", "=EDATE(46112,-1)", "=EDATE(46023,0)", "=EDATE(46023,1.9)", "=EDATE(46023,-1.9)", '=EDATE("2026-1-31",1)', "=EDATE(1,1)", "=EDATE(1,-1)", "=EDATE(60,1)", "=EDATE(2958465,1)", "=EDATE(d!B4,1)", "=EDATE(46023,d!B4)", "=EDATE(d!C2,1)", "=EDATE(46023.75,1)", "=EDATE(TRUE,1)", '=EDATE(46023,"1")', "=EDATE(46023,100000)", "=EDATE(46023,-100000)");
add("EOMONTH", "=EOMONTH(46023,0)", "=EOMONTH(46023,1)", "=EOMONTH(46023,-1)", "=EOMONTH(45321,0)", "=EOMONTH(45321,1)", "=EOMONTH(46023,12)", "=EOMONTH(46023,1.9)", '=EOMONTH("2026-2-10",0)', "=EOMONTH(1,0)", "=EOMONTH(1,1)", "=EOMONTH(32,0)", "=EOMONTH(60,0)", "=EOMONTH(61,0)", "=EOMONTH(1,-1)", "=EOMONTH(2958465,0)", "=EOMONTH(d!B4,0)", "=EOMONTH(46023,d!B4)", "=EOMONTH(d!C2,0)", "=EOMONTH(46023.75,0)", "=EOMONTH(46023,100000)", '=EOMONTH(46023,"2")', "=EOMONTH(TRUE,0)", "=EOMONTH(0,0)", "=EOMONTH(-1,0)");
add("DAYS", "=DAYS(46383,46023)", "=DAYS(46023,46383)", "=DAYS(46023,46023)", '=DAYS("2026-12-31","2026-1-1")', '=DAYS("2026/1/1","1900/1/1")', "=DAYS(61,59)", "=DAYS(60,1)", "=DAYS(46383.9,46023.1)", "=DAYS(d!F1,d!F4)", "=DAYS(d!B4,0)", "=DAYS(d!C2,1)", "=DAYS(1,d!C2)", "=DAYS(-1,1)", "=DAYS(2958466,1)", "=DAYS(TRUE,1)", '=DAYS("abc",1)', "=DAYS(2958465,0)", "=DAYS(0,0)", '=DAYS("46023",46000)', "=DAYS(46023.5,46023)");

// ---------- information ----------
for (const fn of ["ISBLANK", "ISNUMBER", "ISTEXT", "ISERROR", "ISNA"]) {
  for (const s of [...SCALARS, "d!D9", "NA()", "1/0", "d!C3", "d!A1:A1", "d!B7&\"\"", "VLOOKUP(99,d!G1:I6,2,FALSE)"]) add(fn, `=${fn}(${s})`);
}
add("ROW", "=ROW()", "=ROW(d!A1)", "=ROW(d!C7)", "=ROW(d!A5:A9)", "=ROW(d!C3:F3)", "=ROW(d!XFD1048576)", "=ROW(d!A:A)", "=ROW(d!3:3)", "=ROW(INDEX(d!A1:A10,3))", "=ROW()+1", "=SUM(ROW(d!A1:A3))", "=ROW(d!$A$7)", "=ROW(d!B2:C4)", "=ROW(OFFSET(d!A1,2,0))", "=ROW(d!A1048576)", "=ROW()*2", "=ROW(d!A2)-ROW(d!A1)", "=ROW(d!N20)", "=ROW(d!ZZ100)", "=ROW(d!A1)=1");
add("COLUMN", "=COLUMN()", "=COLUMN(d!A1)", "=COLUMN(d!G7)", "=COLUMN(d!C3:F3)", "=COLUMN(d!A5:A9)", "=COLUMN(d!XFD1)", "=COLUMN(d!A:A)", "=COLUMN(d!3:3)", "=COLUMN(INDEX(d!A1:D1,3))", "=COLUMN()+1", "=SUM(COLUMN(d!A1:C1))", "=COLUMN(d!$C$1)", "=COLUMN(d!B2:C4)", "=COLUMN(OFFSET(d!A1,0,3))", "=COLUMN(d!ZZ1)", "=COLUMN()*3", "=COLUMN(d!B1)-COLUMN(d!A1)", "=COLUMN(d!N20)", "=COLUMN(d!AA100)", "=COLUMN(d!A1)=1");

export const CASES = Object.freeze(cases);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--write");
  if (at < 0) throw new Error("--write <file.json>");
  fs.writeFileSync(args[at + 1], JSON.stringify({ data: DATA, cases: CASES }));
  const counts = {};
  for (const [group] of CASES) counts[group] = (counts[group] ?? 0) + 1;
  console.log(`${CASES.length} cases of ${Object.keys(counts).length} functions`);
  const thin = Object.entries(counts).filter(([, n]) => n < 20);
  if (thin.length) console.log("under 20: " + thin.map(([k, n]) => `${k} ${n}`).join(", "));
}

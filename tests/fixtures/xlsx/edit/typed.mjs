// Usage: node tests/fixtures/xlsx/edit/typed.mjs --list <file.json>          the formulas ask.ps1 asks Excel about
//        node tests/fixtures/xlsx/edit/typed.mjs --answers <said.json>       answers/typed.json
//
// Formulas as a person types them into base.xlsx, and what Excel makes of each: whether it takes it, whether its answer takes several
// cells, what it comes to, and whether the same words as a plain formula of a file say something else (Excel then puts an @ where it
// takes one cell of an area). What Gallery writes for a formula somebody typed is held to it (tests/unit/xlsx-formula-check.mjs).
// answers/typed.json: { excel, cases: [[cell, formula, its value ({ error } | { refused: true }), "spill" | "else" | "same", its value as a
// file's plain formula where that is another]] }.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Numbers from 0 to 1, the same ones for a seed (mulberry32).
const randomFrom = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** Typed by hand: into a cell far from everything (X30), and beside the table in one of its rows (H3). */
const BY_HAND = {
  H3: [
    "SUM(C2:C4)", "SUM（C2：C4）", "sum(c2:c4)", "IF（C2>1，\"是\"，\"否\"）", "１＋２", "50％", "C2＊2", "C2＝4", "A2＆\"！\"", "SUM(C2:C4*2)", "SUM(C2:C4*D2:D4)", "SUMPRODUCT(C2:C4*D2:D4)", "SUMPRODUCT((C2:C4>3)*D2:D4)", "C2:C4", "C2:C4*2", "@C2:C4",
    "SUM(@C2:C4)", "@C2:C4*2", "ABS(@C2:C4)", "ABS(C2:C4)", "SUMPRODUCT(@C2:C4)", "SUMPRODUCT(@C2:C4*2)", "@C2", "SUM(@C2)", "-@C2:C4", "@SUM(C2:C4)", "INDEX(C2:C9,3)", "INDEX(C2:C9,0)", "INDEX(C2:C9,D1)", "INDEX(C2:C9,C2)", "INDEX(C2:D9,2)", "INDEX(C2:D9,2,1)", "INDEX(C2:D9,2,0)",
    "INDEX(C2:D9,0,1)", "INDEX(C2:D2,2)", "SUM(INDEX(C2:D9,0,1))", "INDEX(C2:C9,MATCH(\"产品3\",B2:B9,0))", "SalesTable[@数量]", "SalesTable[@数量]*2", "SalesTable[@[数量]]", "SUM(SalesTable[@[数量]:[单价]])", "SalesTable[@[数量]:[单价]]", "SalesTable[数量]", "SUM(SalesTable[数量])",
    "SalesTable[数量]*2", "SUM(SalesTable)", "SalesTable", "SUM(SalesTable[#All])", "SalesTable[[#Totals],[数量]]", "SalesTable[[#Headers],[数量]]", "SalesTable[@]", "SUM(SalesTable[@])", "SUM(salestable[数量])", "Rate", "rate*2", "Rate:Rate", "SUM(Rate)", "ABS(Rate)", "LET(x,1,x+1)", "LET(x,C2,x*x)",
    "LET(x,C2:C4,SUM(x))", "LET(x,C2:C4,x)", "LET(x,C2:C4*2,SUM(x))", "LET(x,C2:C4,SUM(x*2))", "LET(x,C2:C4,ABS(x))", "LET(x,1,y,2,x+y)", "LET(x,C2:C4,y,SUM(x),y*2)", "SUM(LET(x,C2:C4,x))", "SUM(LET(x,C2:C4,x*2))", "K2#", "SUM(K2#)", "SUM(K2#*2)", "ABS(K2#)", "FILTER(C2:C9,C2:C9>5)", "SUM(FILTER(C2:C9,C2:C9>5))",
    "SORT(C2:C9)", "UNIQUE(B2:B9)", "SEQUENCE(3)", "TRANSPOSE(C2:C4)", "SUM(TRANSPOSE(C2:C4))", "SUMPRODUCT(TRANSPOSE(C2:C4))", "MMULT(C2:D3,C2:D3)", "SUM(MMULT(C2:D3,C2:D3))", "FREQUENCY(C2:C9,D2:D4)", "SUM(FREQUENCY(C2:C9,D2:D4))", "INDEX(LINEST(C2:C9,D2:D9),1)", "LINEST(C2:C9,D2:D9)", "TREND(C2:C9)", "MUNIT(2)", "MODE.MULT(C2:C9)",
    "IF(C2:C4>1,1,0)", "SUM(IF(C2:C4>1,1,0))", "SUM(IF(C2>1,C2:C4,D2:D4))", "IF(C2>1,C2:C4,D2:D4)", "SUMPRODUCT(IF(C2:C4>1,1,0))", "IF(C2>1,C2,D2)", "IFERROR(C2:C4,0)", "IFERROR(C2,0)", "SUM(IFERROR(C2:C4,0))", "IFNA(C2,0)", "IFERROR(VLOOKUP(\"产品3\",B2:C11,2,FALSE),\"\")", "VLOOKUP(B2:B4,B2:C11,2,0)", "SUM(VLOOKUP(B2:B4,B2:C11,2,0))",
    "VLOOKUP(B2,B2:C11,{1,2},0)", "SUM(VLOOKUP(B2,B2:C11,{1,2},0))", "CHOOSE(1,C2:C4,D2:D4)", "SUM(CHOOSE(1,C2:C4,D2:D4))", "CHOOSE(2,C2,D2)", "CHOOSE({1,2},C2,D2)", "IFS(C2>1,C2,TRUE,D2)", "IFS(C2>1,C2:C4,TRUE,D2)", "SWITCH(C2,4,\"a\",\"b\")", "SWITCH(C2,4,C2:C4,\"b\")", "OFFSET(C2,1,0)", "OFFSET(C2,1,0,3,1)", "OFFSET(C2:C4,1,0)", "SUM(OFFSET(C2,0,0,3,1))", "OFFSET(C2,1,0,1,1)", "INDIRECT(\"C2\")", "INDIRECT(\"C2:C4\")",
    "SUM(INDIRECT(\"C2:C4\"))", "INDIRECT(\"C\"&2)", "INDIRECT(\"C2:C\"&4)", "XLOOKUP(\"产品3\",B2:B11,C2:C11)", "XLOOKUP(\"产品3\",B2:B11,C2:D11)", "XLOOKUP(B2:B4,B2:B11,C2:C11)", "SUM(XLOOKUP(B2:B4,B2:B11,C2:C11))", "XLOOKUP(\"nope\",B2:B11,C2:C11,\"没有\")", "XMATCH(\"产品3\",B2:B11)", "MATCH(1,(B2:B11=\"产品3\")*1,0)", "MATCH(\"产品3\",B2:B11,0)", "LOOKUP(1,0/(B2:B11=\"产品3\"),C2:C11)",
    "MAX(C2:C11*(B2:B11=\"产品3\"))", "MAX(IF(B2:B11=\"产品3\",C2:C11))", "COUNTIF(B2:B11,B2:B4)", "SUM(COUNTIF(B2:B11,B2:B4))", "SUM(1/COUNTIF(B2:B11,B2:B11))", "SUMPRODUCT(1/COUNTIF(B2:B11,B2:B11))", "SUM(COUNTIF(B2:B11,{\"产品1\",\"产品2\"}))", "SUM({1,2}*2)", "SUM({1,2}*C2)", "{1,2}*2", "{1,2,3}", "{5}", "SUM({1,2,3})", "LEN(B2:B4)", "SUM(LEN(B2:B4))",
    "SUMPRODUCT(LEN(B2:B4))", "AND(C2:C4>1)", "AND(C2>1,D2>1)", "OR(C2:C4=4)", "TEXTJOIN(\",\",TRUE,B2:B4)", "TEXTJOIN(\",\",TRUE,IF(C2:C4>4,B2:B4,\"\"))", "CONCAT(B2:B4)", "CONCAT(B2:B4&\",\")", "CONCATENATE(B2:B4,\"a\")", "ROW(C2:C4)", "SUM(ROW(C2:C4))", "SUMPRODUCT(ROW(C2:C4))", "ROW(C2)", "ROW()", "COLUMN(C2)", "COLUMNS(C2:D2)", "ROWS(C2:C9*1)", "SMALL(C2:C9,{1,2})", "SUM(SMALL(C2:C9,{1,2}))", "SMALL(C2:C9,ROW(C2))", "LARGE(C2:C9,1)",
    "LARGE(IF(C2:C9>1,C2:C9),1)", "NETWORKDAYS(46000,46010)", "WORKDAY(46000,3)", "EDATE(46000,C2:C4)", "EOMONTH(46000,0)", "WEEKNUM(46000)", "CONVERT(1,\"km\",\"m\")", "GCD(C2:C4)", "YEARFRAC(46000,46100)", "ROUND(C2:C4,0)", "SUM(ROUND(C2:C4,0))", "SUMPRODUCT(ROUND(C2:C4,0))", "SUM(C2:C4)/COUNT(C2:C4)", "SUM((C2:C4,D2))", "(C2,D2)", "C2:C4 C3:D3", "SUM(C2:C4 C3:D3)", "SUM(C2:INDEX(C2:C9,3))", "C2:INDEX(C2:C9,3)",
    "SUM(A:A)", "A:A", "SUM(3:3)", "SUM(透视!B4,C2)", "'销售'!C2", "销售！C2", "\"a\"\"b\"", "SUBTOTAL(9,C2:C11)", "AGGREGATE(9,6,C2:C11)", "AGGREGATE(14,6,C2:C11/(B2:B11=\"产品3\"),1)", "COUNTIFS(C2:C11,\">5\",D2:D11,\">2\")", "SUMIFS(C2:C11,B2:B11,\"产品1\")", "SUMIFS(C2:C11,B2:B11,B2:B4)", "SUM(SUMIFS(C2:C11,B2:B11,{\"产品1\",\"产品2\"}))", "MAXIFS(C2:C11,D2:D11,\">2\")", "SUMIF(B2:B11,\"产品1\",C2)", "AVERAGEIF(C2:C11,\">5\")",
    "HLOOKUP(\"数量\",A1:F12,3,FALSE)", "RANK(C2,C2:C11)", "PMT(0.05/12,12,-1000)", "NPV(0.1,C2:C4)", "IRR({-100,60,60})", "FV(0.1,2,-100)", "TEXT(C2,\"0.00\")", "TEXT(C2:C4,\"0.00\")", "MID(B2,1,1)", "MID(B2,{1,2},1)", "SUM(--MID(\"123\",{1,2,3},1))", "SUBSTITUTE(B2,\"产品\",\"\")", "HYPERLINK(\"https://example.com\",\"a\")", "ISBLANK(C99)", "ISNUMBER(C2:C4)", "SUM(--ISNUMBER(C2:C4))", "SUM(N(OFFSET(C2,{0,1},0)))", "TYPE(C2:C4)", "TYPE({1,2})",
    "NOSUCH(1)", "NoName", "COUNTIF(5,1)", "IF(1,2,3,4)", "SUM()", "1E400", "SUM(C2:C4", "(1+2", "C2；C3", "==C2", "\"abc", "SUM(1 2)", "ROW(5)", "TRUE", "true", "MOD(C2,3)=0", "NOT(C2)", "C2^2", "-C2", "+C2", "C2%", "C2&B2", "C2>=4", "C2<>4",
  ],
  X30: ["SalesTable[@数量]", "@C2:C4", "@Rate:Rate", "SUM(@C:C)", "@30:30", "SUM(@30:30)", "@X:X"],
};

const FUNCTIONS = [
  ["SUM", 1, 3], ["AVERAGE", 1, 2], ["MAX", 1, 2], ["MIN", 1, 2], ["COUNT", 1, 2], ["COUNTA", 1, 2], ["PRODUCT", 1, 2], ["SUMPRODUCT", 1, 2], ["MEDIAN", 1, 1], ["AND", 1, 2], ["OR", 1, 2], ["CONCAT", 1, 2], ["STDEV.S", 1, 1], ["LARGE", 2, 2], ["RANK", 2, 2, "cells"],
  ["ABS", 1, 1], ["ROUND", 2, 2], ["INT", 1, 1], ["MOD", 2, 2], ["LEN", 1, 1], ["LEFT", 1, 2], ["MID", 3, 3], ["TRIM", 1, 1], ["TEXT", 2, 2], ["VALUE", 1, 1], ["ISNUMBER", 1, 1], ["ISERROR", 1, 1], ["NOT", 1, 1], ["YEAR", 1, 1], ["DATE", 3, 3], ["EDATE", 2, 2], ["SQRT", 1, 1], ["POWER", 2, 2], ["EXACT", 2, 2],
  ["IF", 2, 3], ["IFERROR", 2, 2], ["IFNA", 2, 2], ["CHOOSE", 2, 3], ["INDEX", 2, 3], ["MATCH", 2, 3], ["VLOOKUP", 3, 4], ["LOOKUP", 2, 3], ["SUMIF", 2, 3, "cells"], ["COUNTIF", 2, 2, "cells"], ["ROW", 1, 1, "cells"], ["ROWS", 1, 1], ["COLUMNS", 1, 1], ["SUBTOTAL", 2, 2, "nine"], ["N", 1, 1], ["T", 1, 1], ["TYPE", 1, 1],
  ["TEXTJOIN", 3, 3], ["IFS", 2, 2], ["SWITCH", 3, 3], ["XLOOKUP", 3, 3], ["OFFSET", 3, 3, "cells"], ["CORREL", 2, 2], ["MDETERM", 1, 1], ["TRANSPOSE", 1, 1], ["FREQUENCY", 2, 2], ["NPV", 2, 2], ["COUNTBLANK", 1, 1, "cells"], ["XOR", 1, 2], ["WEEKDAY", 1, 2], ["CHAR", 1, 1], ["PROPER", 1, 1],
];
/** `count` formulas made at random, the same for a seed. */
export function madeUp(seed, count) {
  const random = randomFrom(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const cells = () => pick(["C2", "D3", "C2:C4", "C2:C4", "D2:D4", "C2:D3", "C3:D3", "$C$2:$C$4", "SalesTable[数量]", "Rate", "C2:C11"]);
  const leaf = () => (random() < 0.62 ? cells() : pick(["1", "2", "0", "3.5", "\"a\"", "TRUE", "{1,2}", "{1;2;3}", "{4}", "B2", "B2:B4", "SalesTable[@数量]", "C99"]));
  const make = (deep) => {
    if (deep === 0 || random() < 0.22) return leaf();
    const way = random();
    if (way < 0.26) return `${make(deep - 1)}${pick(["+", "-", "*", "/", "&", ">", "=", "<="])}${make(deep - 1)}`;
    if (way < 0.3) return `(${make(deep - 1)})`;
    if (way < 0.34) return `-${leaf()}`;
    if (way < 0.36) return `@${cells()}`;
    const [name, least, most, first] = pick(FUNCTIONS);
    const args = Array.from({ length: least + Math.floor(random() * (most - least + 1)) }, (_, at) => {
      if (at === 0 && first === "cells") return random() < 0.8 ? cells() : `OFFSET(${cells()},1,0)`;
      if (at === 0 && first === "nine") return "9";
      if ((name === "RANK" || name === "SUBTOTAL") && at === 1) return cells();
      if (name === "SUMIF" && at === 2) return cells();
      return make(deep - 1);
    });
    if (name === "RANK") args[0] = make(deep - 1);
    return `${name}(${args.join(",")})`;
  };
  return [...new Set(Array.from({ length: count }, () => make(3)))].filter((text) => text.length < 200);
}
// One function in another: whether an area a function takes further in is gone over hangs on every one round it.
const WITHIN = ["1+ABS(#)", "ABS(#*2)", "ABS(1*ABS(#))", "-ABS(#)", "(ABS(#))", "ABS((#))", "ABS(-#)", "SUM(ABS(#))", "SUM(#*2)", "IRR(ABS(#))", "EDATE(ABS(#),1)", "EDATE(#*2,1)", "SUMPRODUCT(ABS(#))", "INDEX(ABS(#),1)", "ABS(EDATE(#,1))", "IF(TRUE,ABS(#))", "IFERROR(ABS(#),1)", "ROUND(ABS(#),1)", "ROUND(1.5,#)", "ABS(ROUND(#*2,1))", "ABS({1,2})", "ABS(SUM(#*2))", "ABS(SUM(ABS(#)))", "COUNTIF(#,#)", "COUNTIF(#,#*1)", "1*COUNTIF(#,#)", "1/COUNTIF(#,#)", "LEN(#)*1", "LEN(#&\"\")", "ABS(#)>5", "N(#)", "N(#*2)", "LARGE(#,ROW(#))", "ROW(#)", "LEFT(#,1)*1", "VLOOKUP(#,C2:D9,2)", "MOD(#,2)", "MOD(ROW(#),2)", "INDIRECT(\"C\"&ROW(#))"].map((text) => text.replaceAll("#", "C2:C4"));
const ROUND = ["#", "SUM(#)", "SUMPRODUCT(#)", "SUMPRODUCT(SUM(#))", "SUMPRODUCT(ABS(#))", "SUMPRODUCT(EDATE(#,1))", "SUMPRODUCT(IRR(#))", "SUMPRODUCT(INDEX(#,1))", "SUMPRODUCT(MATCH(1,#,0))", "SUMPRODUCT(COUNTIF(C2:C4,#))", "SUMPRODUCT(IFERROR(#,1))", "SUMPRODUCT(IF(1,#))", "SUMPRODUCT(1*(#))", "SUM(SUMPRODUCT(#))", "MMULT(#,1)", "MATCH(1,#,0)", "INDEX(#,1)", "SUMPRODUCT(CHOOSE(1,#))", "AND(#)", "LOOKUP(2,1/(#))", "SUMPRODUCT(SUM(1*(#)))", "SUMPRODUCT(MATCH(#,C2:C4,0))"];
export const TYPED = [...Object.entries(BY_HAND).flatMap(([at, list]) => list.map((text) => [at, text])), ...madeUp(6, 700).map((text) => ["H3", text]), ...ROUND.flatMap((outer) => WITHIN.map((inner) => ["X30", outer.replace("#", () => inner)]))];

const [what, file, seed, count] = process.argv.slice(2);
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (what === "--list") {
    const list = seed ? madeUp(Number(seed), Number(count ?? 3000)).map((text) => ["H3", text]) : TYPED;
    fs.writeFileSync(file, JSON.stringify(list.map(([at, text]) => [at, `=${text}`])));
    console.log(`${list.length} formulas`);
  } else if (what === "--answers") {
    const { excel, said } = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(path.join(HERE, "answers", "typed.json"), `{\n "excel": ${JSON.stringify(excel)},\n "cases": [\n${casesOf(TYPED, said).map((each) => `  ${JSON.stringify(each)}`).join(",\n")}\n ]\n}\n`);
  } else throw new Error("--list <file> | --answers <said.json>");
}
/** The cases of answers/typed.json for formulas `list` and what ask.ps1 said of them. */
export function casesOf(list, said) {
  const value = ({ t, v }) => (t === "error" ? { error: v } : v);
  return list.map(([at, text], index) => {
    const { typed, plain } = said[index];
    if (!typed) return [at, text, { refused: true }];
    const its = value(typed);
    const other = plain ? value(plain) : { refused: true };
    const way = typed.spill || typed.v === "#SPILL!" ? "spill" : !plain || typed.f !== plain.f ? "else" : "same";
    return [at, text, its, way, ...(JSON.stringify(its) === JSON.stringify(other) ? [] : [other])];
  });
}

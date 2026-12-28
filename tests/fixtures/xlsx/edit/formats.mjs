// Usage: node tests/fixtures/xlsx/edit/formats.mjs --list <file.json>     what make-formats.ps1 types into cells that have no format
//        node tests/fixtures/xlsx/edit/formats.mjs --answers <said.json>  answers/formats.json
//
// The number format Excel gives a cell of none when a formula is typed into it, asked of Excel (src/formats/xlsx/formula/format.mjs is
// held to it by tests/unit/xlsx-formula-check.mjs). answers/formats.json: { excel, cells: { address: its format }, cases: [[formula, the
// format its cell has then ("" for none)]] }.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The cells the formulas read: [address, value, format]. */
export const CELLS = [
  ["A1", 46000, "yyyy-mm-dd"], ["A2", 46001, "m/d/yyyy"], ["A3", 0.125, "0.0%"], ["A4", 1200.5, "#,##0.00"], ["A5", 1200.5, "\u00a5#,##0.00"], ["A6", 0.4, "h:mm"], ["A7", 7, ""], ["A8", "x", "@"], ["A9", 9, "0.00"],
  ["B2", null, "yyyy-mm-dd"], ["B3", 5, "0.000"],
];
export const FORMATS = [
  "A1", "A1+30", "30+A1", "A1-A2", "A2-A1", "A1-A7", "A7+A1", "A7+A2+A1", "A1*2", "A1/2", "-A1", "A1&\"\"", "A1>A2", "(A1)", "A1+A3", "A3", "A3*A7", "A7*A3", "A3+A3", "A3/A3", "A3+1", "1+A3", "A4",
  "A4*A7", "A7*A4", "A4+A4", "A4+A7", "A7+A4", "A4/A4", "A4*A3", "A3*A4", "A5", "A5*2", "A5*A3", "A5+A7", "A7+A5", "A5/A5", "A5-A4", "A4-A5", "A6", "A6+A6", "A6-A6", "A6*24", "A1+A6", "A6+A1", "A8", "A9",
  "A9+A7", "A7+A9", "A9*A7", "SUM(A1:A2)", "SUM(A7,A1)", "SUM(A1,A7)", "SUM(A3:A4)", "SUM(A4:A5)", "SUM(A5:A7)", "SUM(A6:A7)", "SUM(A7:A9)", "AVERAGE(A1:A2)", "AVERAGE(A5:A7)", "MAX(A1:A2)", "MIN(A1:A2)",
  "MAX(A7,A1)", "MEDIAN(A5,A5)", "COUNT(A1:A2)", "COUNTA(A3:A5)", "ROUND(A5,1)", "ROUND(A3,2)", "INT(A1)", "ABS(A5)", "MOD(A5,2)", "IF(TRUE,A1,A2)", "IF(A7>1,A5,0)", "IF(A7>1,0,A5)", "IFERROR(A5,0)",
  "IFERROR(A1,\"\")", "INDEX(A1:A5,1)", "INDEX(A1:A5,3)", "VLOOKUP(1,A1:A5,1)", "SUMIF(A1:A5,\">0\",A5)", "SUMIF(A5:A6,\">0\")", "SUMIFS(A5:A5,A7:A7,7)", "SUMPRODUCT(A5:A5,A7:A7)", "SUMPRODUCT(A3,A5)",
  "LOOKUP(1,A3:A5)", "OFFSET(A1,0,0)", "INDIRECT(\"A1\")", "CHOOSE(1,A1,A2)", "TODAY()", "NOW()", "TODAY()+1", "1+TODAY()", "TODAY()-A1", "A1-TODAY()", "NOW()-A1", "DATE(2026,1,1)", "DATE(2026,1,1)+1",
  "TIME(1,2,3)", "TIME(1,2,3)+1", "DATEVALUE(\"2026-1-1\")", "TIMEVALUE(\"1:00\")", "EDATE(A1,1)", "EOMONTH(A1,0)", "WORKDAY(A1,3)", "NETWORKDAYS(A1,A2)", "YEAR(A1)", "MONTH(A1)", "DAY(A1)",
  "WEEKDAY(A1)", "DATEDIF(A1,A2,\"d\")", "DAYS(A2,A1)", "HOUR(A6)", "MAX(TODAY(),A1)", "IF(TRUE,TODAY(),1)", "PMT(A3,12,A5)", "PMT(0.01,12,1000)", "PV(0.01,12,100)", "FV(0.01,12,100)", "NPV(0.01,A5:A5)",
  "IRR(A4:A7)", "RATE(12,-100,1000)", "SLN(100,10,5)", "DB(100,10,5,1)", "DOLLAR(1)", "PERCENTRANK(A7:A9,8)", "RANK(A7,A7:A9)", "A1+B1", "B1+A1", "A1:A2", "SUM(A5)*A3", "SUM(A5)*2", "2*SUM(A5)",
  "SUM(A7)*A5", "SUM(A5)/SUM(A5)", "SUM(A5)/SUM(A7)", "A5/A7", "A3/A7", "A7/A3", "ROUND(A5*A3,2)", "ROUND(A7*A3,2)", "A1^2", "A5^2", "A3%", "5%", "A7*5%", "10%+1", "A7%", "\"a\"", "TRUE", "A1=A1",
  "N(A1)", "T(A1)", "SUBTOTAL(9,A5:A5)", "SUBTOTAL(109,A1:A2)", "AGGREGATE(9,0,A5:A5)", "LARGE(A1:A2,1)", "SMALL(A5:A5,1)", "MODE(A5,A5)", "PRODUCT(A5,A7)", "SQRT(A5)", "SUMSQ(A5)", "STDEV(A5:A7)",
  "TRUNC(A1)", "ROUNDUP(A5,0)", "ROUNDDOWN(A5,0)", "CEILING(A5,1)", "FLOOR(A5,1)", "MAXIFS(A1:A2,A1:A2,\">0\")", "AVERAGEIF(A5:A5,\">0\")", "XLOOKUP(7,A7,A5)", "LET(x,A5,x)", "SUM(A3,A5)", "SUM(A7,A5)",
  "SUM(1,A5)", "SUM(B1,A5)", "SUM(B1:B9,A5)", "SUM(A7:A9,A5)", "A7", "A7+A7", "B1", "B1*A5", "(A1+A7)*1", "IFS(TRUE,A1)", "SWITCH(1,1,A1)", "TEXT(A1,\"yyyy\")", "VALUE(\"1%\")", "VALUE(\"2026-1-1\")",
  "A1+1*2", "2*3+A1", "A5+A3", "A3+A5", "A6+A7", "A7+A6", "A6*A7", "A1+A7*A5", "A7*A5+A1", "A5*A7+A1", "Day", "Day+1", "SUM(Days)", "MAX(Days)", "Other!A1", "Other!A1+1", "SUM(Other!A1:A2)", "@A1:A2",
  "A1-A6", "A6-A1", "A3-A3", "A5-A5", "A4-A3", "A5+A4", "A4+A5", "A1+TRUE", "A1+\"1\"", "A1+(A7)", "(A1)+1", "-A1+1", "A1-1-A2", "A1-1", "1-A1", "A7-A1", "A3-1", "1-A3", "A7-A3", "A6-1", "B2", "B2+1",
  "B3", "SUM(B2,A7)", "SUM(B1:B3)", "SUM(A1,A5)", "SUM(A5,A1)", "MAX(A3,A5)", "AVERAGE(A7,A5)", "MIN(1,A1)", "MAX(A1+1,A7)", "SUM(A5+1)", "SUM(-A5)", "SUM((A5))", "SUM(A7*2,A5)", "SUM(\"1\",A5)",
  "SUM({1,2},A5)", "ROUND(A5+A4,1)", "ROUND(2,A5)", "INT(A5)", "INT(2.5)", "MOD(7,A5)", "SUM(SUM(A5))", "SUM(A5)+1", "SUM(A5)+SUM(A5)", "SUM(A5)-A5", "SUM(A1:A2)-1", "MAX(A1:A2)-MIN(A1:A2)",
  "MAX(A1:A2)-A1", "TODAY()-1", "TODAY()-7", "TODAY()+A7", "TODAY()+B1", "A7+TODAY()", "TODAY()+TODAY()", "TODAY()-DATE(2026,1,1)", "NOW()+1", "NOW()-1", "NOW()-TODAY()", "NOW()+TIME(1,0,0)",
  "DATE(YEAR(A1),MONTH(A1)+1,1)", "DATE(2026,1,1)-A1", "DATE(2026,1,1)-DATE(2025,1,1)", "DATE(2026,1,1)+TIME(1,0,0)", "TODAY()*1", "(TODAY())", "-TODAY()", "+A1", "A1+A7+A7", "A7+A7+A1", "A1+A7-A2",
  "A5+A7+A7", "A5+A5+A5", "A5+A4+A5", "A5-A7*2", "A5%", "A4+2^2", "A5+LEN(\"a\")", "A5+SUM(A7)", "A5+SUM(A5)", "A5+ROUND(A7,1)", "A5+IF(TRUE,1,2)", "COUNT(A5)+A5", "PRODUCT(A5)", "GEOMEAN(A5)",
  "VAR(A5:A7)", "SUMIF(A5:A5,\">0\")+A5", "MAXA(A5)", "MINA(A5)", "AVERAGEA(A5)", "TRUNC(A5,1)", "EVEN(A5)", "ODD(A5)", "MROUND(A5,2)", "ABS(A1)", "SUM(A9)", "MIN(A9,A5)", "PPMT(0.01,1,12,100)",
  "IPMT(0.01,1,12,100)", "DDB(100,10,5,1)", "SYD(100,10,5,1)", "VDB(100,10,5,0,1)", "NPER(0.01,-10,100)", "MIRR(A4:A7,1,1)", "XIRR(A4:A5,A1:A2)", "XNPV(0.1,A4:A5,A1:A2)", "EFFECT(0.1,12)",
  "NOMINAL(0.1,12)", "CUMIPMT(0.1,12,100,1,2,0)", "PERCENTILE(A5:A5,0.5)", "QUARTILE(A5:A5,1)", "TODAY()&\"\"", "SUM(1:1)", "SUM(A5:A5)+A1", "HOUR(NOW())", "A7*TODAY()", "TIME(1,0,0)-TIME(0,30,0)",
  "A6+TIME(1,0,0)", "A6*2", "A1+0.5", "IF(TRUE,A5,A5)", "IFERROR(A5,A5)", "MAX(TODAY())", "SUM(TODAY(),1)", "SUM(A5,TODAY())", "SalesTable[@日期]", "SalesTable[@日期]+1", "SUM(SalesTable[金额])",
  "MAX(SalesTable[日期])", "MAX(A1,A2)", "SUM(A1,A2)", "SUM(A5*A3,A5)", "SUM(A5,A5*A3)", "MAX(A5,A7*2)",
];

const [what, file] = process.argv.slice(2);
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (what === "--list") fs.writeFileSync(file, JSON.stringify({ cells: CELLS, formulas: FORMATS }));
  else if (what === "--answers") {
    const { excel, general, said } = JSON.parse(fs.readFileSync(file, "utf8"));
    const cases = FORMATS.map((formula, index) => [formula, said[index] === general ? "" : said[index]]);
    fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "answers", "formats.json"), `{\n "excel": ${JSON.stringify(excel)},\n "cells": ${JSON.stringify(Object.fromEntries(CELLS.map(([at, , format]) => [at, format])))},\n "cases": [\n${cases.map((each) => `  ${JSON.stringify(each)}`).join(",\n")}\n ]\n}\n`);
  } else throw new Error("--list <file> | --answers <said.json>");
}

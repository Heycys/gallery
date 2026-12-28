// Usage: node tests/fixtures/xlsx/edit/written.mjs --write <folder>                       base.xlsx with one formula written, a file of each
//        node tests/fixtures/xlsx/edit/written.mjs --answers <folder> --excel <its version>   answers/written.json
//
// Formulas as somebody may type them, written into a file's <f> as they are (make-written.ps1 has Excel open each file): which of them a
// file may hold, what Excel reads them as and what they come to. A formula Excel takes when it is typed is not always one it takes from
// a file (Table[@x], SORT without its prefix), and one it does not take there is a workbook it does not open at all.
// answers/written.json: { excel, cases: [[cell, formula, its value or { refused: true }, the formula as Excel then says it where that is another]] }.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { patched, placeOf } from "../patched.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const nested = (times) => `${"IF(1,".repeat(times)}1${")".repeat(times)}`;
/** The formulas by the cell of base.xlsx's first sheet each is written into: far from everything, and in the rows of its table. */
export const WRITTEN = {
  X30: [
    "C2+1", "Nope!A1", "'No pe'!A1", "[1]S!A1", "[1]销售!A1", "[Book.xlsx]S!A1", "Nope[x]", "SalesTable[没有]", "SalesTable[@数量]", "SalesTable[[#This Row],[数量]]", "[数量]", "@A1", "A1#", "K2#", "SUM(A1,,)",
    "{1,2;3}", "{1,2}", "SUM({1,2;3,4})", "销售:透视!A1", "SUM(销售:透视!A1)", "SUM(Nope:透视!A1)", "NoName", "NoSheet!NoName", "销售!NoName", "A1 B2", "SUM((A1,B2))", "(A1,B2)", "IF(1,2,3,4)", "SUM()", "PI(1)",
    "TRUE()", "TRUE(1)", "LEFT()", nested(64), nested(65), nested(63), "1E400", "1E-400", "12345678901234567890", `LEN("${"a".repeat(255)}")`, `LEN("${"a".repeat(256)}")`, "#SPILL!", "#CALC!",
    "#GETTING_DATA", "#FIELD!", "#N/A", "_xlfn.SUM(A1)", "_xlfn.NOPE(1)", "SUMIFS(A1:A3,B1:B3)", "COUNTIF(5,1)", "COUNTIF({1,2},1)", "COUNTIF((C2:C3),1)", "COUNTIF(IF(1,C2:C3),4)", "SUMIF({1,2},1)",
    "ROW(5)", "ROW(\"a\")", "COLUMN(1)", "ROWS(5)", "LET(x,1,x)", "_xlfn.LET(_xlpm.x,1,_xlpm.x)", "_xlfn.LET(x,1,x)", "_xlfn.LAMBDA(_xlpm.x,_xlpm.x)(1)", "SUM(A1:A3:B5)", "A1048577", "XFE1", "R1C1",
    "R", "C", "1+\u00a02", "1+\t2", "a.b", "a?b", "\\a", "{-1}", "{+1}", "{\"a\",TRUE,#N/A}", "SINGLE(A1)", "_xlfn.SINGLE(A1:A3)", "_xlfn.ANCHORARRAY(K2)", "_xlfn.ANCHORARRAY(A1)",
    "CALL(1)", "IF(A1,,)", "A1%%", "Rate()", "Rate", "SUM(", "-", "SUM(1 2)", "sum(c2:c3)", "If(1,2,3)", "SUM(C2:C3)+", "_xlws.SORT(C2:C3)", "_xlfn._xlws.SORT(C2:C3)", "_xlfn.SORT(C2:C3)",
    "SORT(C2:C3)", "OFFSET(1,1,1)", "OFFSET(C2,1,1)", "SUBTOTAL(9,1)", "SUBTOTAL(9,C2:C3)", "AREAS(1)", "ISREF(1)", "RANK(1,{1,2})", "CELL(\"row\",1)", "SUM(#REF!)", "SUM(#REF!A1)", "销售!#REF!",
    "#REF!!A1", "C2:C3", "C2:C3*2", "SUM(C2:INDEX(C2:C9,3))", "INDEX(C2:C9,3):C2", "A1:Rate", "Rate:Rate", "1:1", "SUM(1:1)", "SUM(A:A)", "SalesTable", "SUM(SalesTable)", "SalesTable[]",
    "SalesTable[#All]", "SUM(SalesTable[[数量]:[单价]])", "SUM(SalesTable[[#All],[数量]:[单价]])", "SUM(SalesTable[数量]:SalesTable[单价])", "SalesTable[[#Data],[#This Row],[数量]]",
    "SalesTable[[#This Row],[#Totals],[数量]]", "SalesTable[ 数量 ]", "__xludf.DUMMYFUNCTION(\"a\")", "A1&\"\u0001\"", "\"a\nb\"", "1/3", "ERROR.TYPE(#N/A)", "GETPIVOTDATA(\"数量\",透视!A3)",
    "_xlfn.FORMULATEXT(C2)", "_xlfn.FORMULATEXT(1)", "PHONETIC(1)", "ISFORMULA(1)", "_xlfn.ISFORMULA(1)", "_xlfn.SHEET(1)", "AVERAGEIFS(C2:C3,1,1)", "COUNTIFS(1,1)", "SUMIFS(1,C2:C3,1)",
    "AVERAGEIF(1,1)", "COUNTBLANK(1)", "COUNTBLANK({1})", "COUNTBLANK(C2:C3)", "MATCH(1,1)", "VLOOKUP(1,1,1)", "LOOKUP(1,1)", "INDEX(1,1)", "INDIRECT(1)", "MULTIPLE.OPERATIONS(1)",
    "EUROCONVERT(1,\"DEM\",\"EUR\")", "_xlfn.CONCAT(1)", "_xlfn.IFS(1)", "_xlfn.IFS(1,2)", "_xlfn.IFS(1,2,3)", "_xlfn.SWITCH(1,2,3,4)", "TEXT(1)", "TEXT(1,\"0\",3)", "DATEDIF(1,2,\"d\")",
    "DATEDIF(1,2)", "SUM(,)", "SUM(1,)", "NOW(1)",
  ],
  H3: [
    "SalesTable[@数量]", "SalesTable[@[数量]]", "SalesTable[[#This Row],[数量]]", "SalesTable[[#This Row], [数量]]", "SalesTable[ [#This Row],[数量] ]", "SUM(SalesTable[[#This Row],[数量]:[单价]])",
    "SUM(SalesTable[[#This Row], [数量]:[单价]])", "SUM(SalesTable[@[数量]:[单价]])", "SUM(SalesTable[[数量]:[单价]])", "SUM(SalesTable[[数量] : [单价]])", "SUM(SalesTable[ 数量])", "SUM(SalesTable[数量 ])",
    "SUM(SalesTable[[数量]])", "SUM(salestable[数量])", "SUM(SalesTable[#Data])", "SUM(SalesTable[#data])", "SUM(SalesTable[[#Data],[数量]])", "SUM(SalesTable[[#All],[数量]])",
    "SUM(SalesTable[[#Headers],[#Data],[数量]])", "SUM(SalesTable[[#Data],[#Totals],[数量]])", "SUM(SalesTable[[#Totals],[#Data],[数量]])", "SUM(SalesTable[[#Headers],[#Totals],[数量]])",
    "SalesTable[[#Totals],[数量]]", "SUM(SalesTable[@])", "SUM(SalesTable[[#This Row]])", "SUM(SalesTable[#This Row])", "SUM(SalesTable[[#This Row],[数量]],1)", "SalesTable [数量]", "SUM( SalesTable[数量] )",
    "SUM (C2:C3)", " C2 + 1 ", "C2 +1", "SUM(C2 :C3)", "SUM(C2: C3)", "SUM(C2,C3 )", "-C2^2", "2^-1", "2^3^2", "C2%", "C2 %", "50%%", "1.5E3", "1.5e3", "1E+3", ".5", "5.", "01", "1,5", "TRUE+1",
    "true", "True", "FALSE()", "\"a\"\"b\"", "\"a\"&1", "\"\"", "\" \"&\" \"", "1=1", "\"a\"=\"A\"", "1<>2", "1>=2", "1=>2", "1<2<3", "C2=C3=FALSE", "--\"5\"", "-\"5\"", "\"5\"+1", "\"5%\"+0",
    "\"1,000\"+0", "\"abc\"+1", "1/0", "0/0", "0^0", "C99", "C99&\"\"", "C99=0", "C99=\"\"", "IF(C99,1,2)", "IF(\"a\",1,2)", "IF(1,,3)", "IF(1,2,)", "IF(0,2)", "IF(0,2,)", "c2", "$c$2", "销售!C2",
    "'销售'!C2", "'销售'!$C$2:$C$4", "SUM('销售'!$C$2:$C$4)", "SUM('销售'!$C$2:'销售'!$C$4)", "SUM(销售!C2:销售!C4)", "SUM(C2:销售!C4)", "SUM(销售!C2:C4)", "SUM(销售!C2:透视!C4)", "SUM(A:A!B1)", "SUM(C4:C2)", "SUM(D4:C2)", "SUM($C4:C$2)", "SUM(c:c)", "SUM($3:$3)", "SUM(3:3)", "rate",
    "RATE", "Rate*2", "-Rate", "+C2", "++C2", "-+C2", "C2--1", "C2+-1", "(C2)", "((C2))", "(C2,C3)", "SUM((C2,C3))", "SUM((C2:C4,C3))", "MAX((C2,C3),9)", "SUM(C2:C4 C3:C5)", "C2:C4 C3",
    "SUM(C2:C4  C3)", "ROUND(2.5,0)", "ROUND(-2.5,0)", "ROUND(1.005,2)", "ROUND(C2,)", "SUM(\"5\",1)", "SUM(TRUE,1)", "SUM(C2:C4,\"a\")", "MAX()", "MAX(\"a\")", "COUNT(1,\"2\",\"a\",TRUE)",
    "COUNTA(C99,\"\")", "COUNTIF(C2:C11,\">5\")", "COUNTIF(B2:B11,\"产品*\")", "COUNTIF(B2:B11,\"产品1\")", "SUMIF(B2:B11,\"产品1\",C2:C11)", "SUMIF(B2:B11,\"产品1\",C2)", "AVERAGE(C2:C11)", "AVERAGE(\"a\")",
    "AVERAGE(C99)", "MIN(C99)", "VLOOKUP(\"产品3\",B2:C11,2,FALSE)", "VLOOKUP(\"产品3\",B2:C11,2,0)", "VLOOKUP(\"产品3\",B2:C11,3,0)", "VLOOKUP(\"nope\",B2:C11,2,0)", "INDEX(C2:C11,3)", "INDEX(C2:C11,99)",
    "MATCH(\"产品3\",B2:B11,0)", "LEFT(\"abc\",2)", "LEFT(\"abc\")", "LEFT(\"abc\",-1)", "MID(\"abc\",2,9)", "RIGHT(\"abc\",5)", "LEN(\"中文a\")", "UPPER(\"abc\")", "TRIM(\"  a  b \")",
    "CONCATENATE(\"a\",1,TRUE)", "_xlfn.CONCAT(C2:C4)", "_xlfn.TEXTJOIN(\",\",TRUE,C2:C4)", "TEXT(1.5,\"0.00\")", "TEXT(46000,\"yyyy-mm-dd\")", "DATE(2026,2,30)", "DATE(26,1,1)", "YEAR(46000)",
    "MONTH(C99)", "DAY(0)", "WEEKDAY(46000)", "WEEKDAY(46000,2)", "ISBLANK(C99)", "ISNUMBER(C2)", "ISERROR(1/0)", "IFERROR(1/0,\"x\")", "IFERROR(C2,\"x\")", "_xlfn.IFNA(#N/A,1)", "NOT(C2)",
    "AND(TRUE,C2)", "AND(\"a\")", "OR(C99)", "AND(C99)", "MOD(5,3)", "MOD(-5,3)", "MOD(5,0)", "INT(-1.5)", "ABS(-2)", "SQRT(-1)", "SQRT(2)", "POWER(2,10)", "EXP(1)", "LN(0)", "PI()", "0.1+0.2",
    "0.1+0.2-0.3", "1-0.9-0.1", "1.1*3", "C2/3", "ROW()", "COLUMN()", "ROW(C5)", "COLUMN(C5)", "ROWS(C2:C5)", "CHOOSE(2,\"a\",\"b\")", "CHOOSE(3,\"a\",\"b\")", "SUBSTITUTE(\"aaa\",\"a\",\"b\",2)",
    "FIND(\"b\",\"abc\")", "SEARCH(\"B\",\"abc\")", "VALUE(\"12\")", "VALUE(\"a\")", "SUMPRODUCT(C2:C4,D2:D4)", "SUMPRODUCT((C2:C4>3)*D2:D4)", "SUM(C2:C4*2)", "MEDIAN(C2:C5)", "LARGE(C2:C11,2)",
    "SMALL(C2:C11,1)", "EDATE(46000,1)", "EOMONTH(46000,0)", "ROUNDUP(1.21,1)", "ROUNDDOWN(-1.29,1)", "TRUNC(1.9)", "SIGN(-3)", "PRODUCT(C2:C4)", "N(\"a\")", "T(5)", "EXACT(\"a\",\"A\")",
    "PROPER(\"ab cd\")", "REPT(\"ab\",3)", "CHAR(65)", "CODE(\"A\")", "SUBTOTAL(9,C2:C11)", "SUBTOTAL(109,C2:C11)", "RANK(C2,C2:C11)", "STDEV(C2:C11)", "HLOOKUP(\"数量\",A1:F12,3,FALSE)",
    "SUMIFS(C2:C11,C2:C11,\">5\",C2:C11,\"<20\")", "COUNTIFS(C2:C11,\">5\")", "AVERAGEIF(C2:C11,\">5\")", "MAX(C2:C11)", "SUM(C2:C11)/COUNT(C2:C11)", "TODAY()-TODAY()", "Rate&\"\"", "\"_x0041_\"",
    "LEN(\"_x0041_\")", "\"_x005F_x0041_\"", "\"a\u200bb\"", "\"😀\"", "LEN(\"😀\")", "IF(C2>1,\"yes\",\"no\")", "if(c2>1,\"yes\",\"no\")", "sum(C2,C3)", "Sum(C2;C3)", "SUM(C2,C3", "NOSUCH(1)",
    "销售!A1&销售!B2", "'销售'!A1&\"!\"", "透视!B4", "模型!B1", "填报!B2", "SUM(透视!B4,C2)",
  ],
  // what is odd in the writing itself: signs, numbers, errors, names, tables, other workbooks, macros, arrays, what stands where only cells may, how deep and how long
  X31: [
    "1+\n2", "1+\r\n2", "SUM(C2,\nC3)", "\n1+2", "1+2\n", "1+\u30002", "1+\u200b2", "1+\u20092", "A1&\"\t\"", "A1&\"\u00a0\"", "1E307", "9.99999999999999E307",
    "9.999999999999999E307", "1E308", "1.7E308", "1.7976931348623157E308", "1E-307", "2.3E-308", "2.2250738585072014E-308", "1E-308", "1E-310", "4.9E-324", "0E400",
    "0.0000000000000000000000000000001", "123456789012345678901234567890", "1.", "1.E3", "1e", "1E+", "٣+1", "１+1", "#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!",
    "#BLOCKED!", "#CONNECT!", "#BUSY!", "#UNKNOWN!", "#EXTERNAL!", "#PYTHON!", "#TIMEOUT!", "#n/a", "IFERROR(#REF!,1)", "{#REF!}", "{#SPILL!}", "{#GETTING_DATA}", "{#n/a}",
    "ISERROR(#SPILL!)", "RC", "R1C", "RC1", "R[1]C[1]", "R[1]C", "r1c1", "rc", "r", "c", "R1C1+1", "SUM(R1C1:R2C2)", "R1048577C1", "R2000000C1", "RCX", "R1C1X", "R.C", "R_",
    "C_1", "销售!R1C1", "销售!R", "A1B1", "A1.", "A1_", "XFD1048576", "XFD1048577", "XFE1048576", "AAAA1", "A0", "A01", "$A01", "A$0", "$XFE1", "_1", ".a", "a..b", "1a", "a1a",
    "é", "名称", "名称１", "😀", "a\\b", "\\", "_", "?a", "a!A1", "A1!A1", "2026!A1", "2026年!A1", "年2026!A1", "a.b!A1", "a_b!A1", "_a!A1", "R!A1", "RC!A1", "R1C1!A1", "TRUE!A1",
    "AB!A1", "XFD1!A1", "XFE1!A1", "a-b!A1", "a b!A1", "销售·!A1", "销售。!A1", "销售（1）!A1", "'销售 '!A1", "''!A1", "'销售'!A1", "'a''b'!A1", "'a[b'!A1", "'销售:透视'!A1", "'A1'!A1",
    "SUM(SalesTable[[#All],[#Data],[数量]])", "SUM(SalesTable[[#All],[#Totals],[数量]])", "SUM(SalesTable[[#Headers],[#Data],[#Totals],[数量]])",
    "SUM(SalesTable[[#Headers],[#Data]])", "SUM(SalesTable[[#Headers]])", "SUM(SalesTable[[#Data],[#Headers],[数量]])", "SUM(SalesTable[[数量],[单价]])",
    "SUM(SalesTable[[数量]:[没有]])", "SUM(SalesTable[数量]:[单价])", "SUM(SalesTable[[#Data],[数量],[单价]])", "SUM(SalesTable[数量,单价])", "SUM(SalesTable[数量:单价])",
    "SUM(SalesTable[[#All]])", "SUM(SalesTable[[数量]:[单价]:[数量]])", "SUM(SalesTable[[#This Row],[#Data],[数量]])", "SUM(SalesTable[[#this row],[数量]])", "SUM(SalesTable[#Nope])",
    "SUM(SalesTable[@数量])", "SUM(SalesTable[@ 数量])", "SUM(SalesTable[[ 数量 ]])", "SUM(SalesTable[[数量],[#Data]])", "SUM(SalesTable[数量]:SalesTable[数量])",
    "SUM(SalesTable[数量]) + 1", "SUM(SalesTable[#Totals])", "SUM(SalesTable[[#Headers]:[#Data]])", "SUM(销售!SalesTable[数量])", "SUM(Nope[@[x]])", "SUM(SalesTable[数'[量])",
    "SUM(SalesTable[数[量])", "SUM(SalesTable[])", "SUM(SalesTable[ ])", "[1]!A1", "[0]销售!A1", "[0]!Rate", "[2]S!A1", "'[1]S'!A1", "'[Book.xlsx]S'!A1",
    "Book.xlsx!Rate", "'Book.xlsx'!Rate", "[Book.xlsx]!Rate", "DDE(1)", "NoSuchProgQ|Topic!Item", "NoSuchProgQ|Topic!'It em'", "REGISTER.ID(1)",
    "EVALUATE(\"1\")", "GET.CELL(1,A1)", "GET.WORKBOOK(1)", "EXEC(1)", "FILES()", "ALERT(\"a\")", "HALT()", "RETURN(1)", "SET.VALUE(A1,1)", "ARGUMENT(\"a\")", "RESULT(1)",
    "INDIRECT.EXT(1)", "SELECTION()", "ACTIVE.CELL()", "CALLER()", "ERROR(1)", "ECHO(1)", "RUN(1)", "FOPEN(1)", "Rate(1)", "RATE(1,2,3)", "销售!NOSUCH(1)", "Book!NOSUCH(1)",
    "名称(1)", "a.b(1)", "a?(1)", "_a(1)", "_xlfn(1)", "_xludf.FOO(1)", "_xlfn._xlws.FOO(1)", "_xlfn.sum(C2)", "_xlfn.sort(C2:C3)", "SUM (C2)", "SUM\n(C2)", "TRUE", "TRUE ()",
    "A1(1)", "AB12(1)", "LOG10(100)", "LOG(100)", "R(1)", "C(1)", "RC(1)", "ATAN2(1,1)", "T(1)", "N(1)",
    "((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((1))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))",
    "(((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((1)))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))",
    "((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((((1))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))))",
    "----------------------------------------------------------------------------------------------------1", "{1}", "{}", "{1,}", "{,1}", "{1;2,3}", "{1,2;3,4}", "{ 1 , 2 }",
    "{1.5E3}", "{--1}", "{A1}", "{1+1}", "{TRUE}", "{true}", "{\"a\"}", "{1%}", "{- 1}", "{(1)}", "SUM({1,2}:C2)", "{{1}}", "{1E400}", "+", "1+", "*1", "1**2", "1+*2", "1 +2",
    "1= 2", "1< >2", "1<=>2", "1==2", "1!=2", "%", "%1", "1%2", "1 %", "-%", "()", "(1", "1)", "(1,2)", "(A1,2)", "(A1,)", "(,A1)", "A1:", ":A1", "A1::A2", "A1 :A2", "A1: A2",
    "A1:A2:A3", "A1:A2 A3:A4", "(A1):(A2)", "A1:(A2)", "A1:1", "1:A1", "A:1", "1:A", "A:A1", "A1:A", "$A:B", "$1:2", "1:0", "0:1", "A:XFE", "A1,A2", "@A1:A3", "@(A1:A3)",
    "SUM(@A1:A3)", "@SUM(A1)", "@@A1", "@1", "-@A1", "@Rate", "A1 @A1", "A1#", "(A1)#", "A1 #", "SUM(A1#)", "K2#:K3", "COUNTIF(1,1)", "COUNTIF(\"a\",1)", "COUNTIF((1),1)",
    "COUNTIF(A1+1,1)", "COUNTIF(+A1,1)", "COUNTIF(-A1,1)", "COUNTIF(A1%,1)", "COUNTIF(SUM(A1),1)", "COUNTIF(TRUE,1)", "COUNTIF(#N/A,1)", "COUNTIF(#REF!,1)", "COUNTIF({1},1)",
    "COUNTIF(IF(1,5),1)", "COUNTIF(CHOOSE(1,5),1)", "COUNTIF(INDEX(5,1),1)", "COUNTIF(INDEX(A1:A3,1),1)", "COUNTIF(OFFSET(A1,1,1),1)", "COUNTIF(INDIRECT(\"A1\"),1)",
    "COUNTIF(_xlfn.IFS(1,A1),1)", "COUNTIF(_xlfn.SWITCH(1,2,A1),1)", "COUNTIF(_xlfn.XLOOKUP(1,A1,A1),1)", "COUNTIF(_xlfn.XLOOKUP(1,{1},{1}),1)", "COUNTIF(IFERROR(A1,A1),1)",
    "COUNTIF(NOSUCH(1),1)", "COUNTIF(@A1,1)", "COUNTIF(_xlfn.SINGLE(A1:A3),1)", "COUNTIF(Rate,1)", "COUNTIF(NoName,1)", "COUNTIF(SalesTable[数量],1)", "COUNTIF((A1,A2),1)",
    "COUNTIF(A1:A3 A2:A4,1)", "COUNTIF(,1)", "COUNTIF(_xlfn.LET(_xlpm.x,A1,_xlpm.x),1)", "COUNTIF(_xlfn.LET(_xlpm.x,1,_xlpm.x),1)", "COUNTIF(_xlfn.TAKE(A1:A3,1),1)",
    "COUNTIF(HYPERLINK(\"a\"),1)", "COUNTIF(销售:透视!A1,1)", "COUNTIF(Nope!A1,1)", "COUNTIF([Book.xlsx]S!A1,1)", "COUNTIF(_xlfn._xlws.FILTER(A1:A3,A1:A3),1)", "COUNTIF(T(A1),1)",
    "COUNTIF((A1),1)", "COUNTIF(((A1:A3)),1)", "ROW(1)", "SUBTOTAL(9,1)", "SUBTOTAL(9,A1,1)", "OFFSET(1,1,1)", "RANK(1,1)", "CELL(\"row\",1)", "DSUM(1,1,A1:A3)",
    "SUMIF(A1:A3,1,1)", "SUMIFS(C2:C3,1,1)", "SUM(A1:1)", "SUM((A1,1))", "SUM(A1 1)", "_xlfn.AGGREGATE(9,6,1)", "_xlfn.AGGREGATE(9,6,A1,1)", "_xlfn.AGGREGATE(14,6,1,1)",
    "_xlfn.AGGREGATE(9,6,A1,A2,1)", "_xlfn.AGGREGATE(9,6,1,A2,A3)", "_xlfn.RANK.EQ(1,1)", "_xlfn.MAXIFS(C2:C3,1,1)", "AREAS(1)", "COUNTBLANK(1)", "GETPIVOTDATA(\"数量\",1)",
    "SIN(1)", "SUM(1)", "ROW(IF(1,5))", "SUBTOTAL(9,IF(1,5))", "SUBTOTAL(9,A1,IF(1,5))", "OFFSET(IF(1,5),1,1)", "RANK(1,IF(1,5))", "CELL(\"row\",IF(1,5))",
    "DSUM(IF(1,5),1,A1:A3)", "SUMIF(A1:A3,1,IF(1,5))", "SUMIFS(C2:C3,IF(1,5),1)", "SUM(A1:IF(1,5))", "SUM((A1,IF(1,5)))", "SUM(A1 IF(1,5))", "_xlfn.AGGREGATE(9,6,IF(1,5))",
    "_xlfn.AGGREGATE(9,6,A1,IF(1,5))", "_xlfn.AGGREGATE(14,6,IF(1,5),1)", "_xlfn.AGGREGATE(9,6,A1,A2,IF(1,5))", "_xlfn.AGGREGATE(9,6,IF(1,5),A2,A3)",
    "_xlfn.RANK.EQ(1,IF(1,5))", "_xlfn.MAXIFS(C2:C3,IF(1,5),1)", "AREAS(IF(1,5))", "COUNTBLANK(IF(1,5))", "GETPIVOTDATA(\"数量\",IF(1,5))", "SIN(IF(1,5))", "SUM(IF(1,5))",
    "ROW(SUM(A1))", "SUBTOTAL(9,SUM(A1))", "SUBTOTAL(9,A1,SUM(A1))", "OFFSET(SUM(A1),1,1)", "RANK(1,SUM(A1))", "CELL(\"row\",SUM(A1))", "DSUM(SUM(A1),1,A1:A3)",
    "SUMIF(A1:A3,1,SUM(A1))", "SUMIFS(C2:C3,SUM(A1),1)", "SUM(A1:SUM(A1))", "SUM((A1,SUM(A1)))", "SUM(A1 SUM(A1))", "_xlfn.AGGREGATE(9,6,SUM(A1))",
    "_xlfn.AGGREGATE(9,6,A1,SUM(A1))", "_xlfn.AGGREGATE(14,6,SUM(A1),1)", "_xlfn.AGGREGATE(9,6,A1,A2,SUM(A1))", "_xlfn.AGGREGATE(9,6,SUM(A1),A2,A3)",
    "_xlfn.RANK.EQ(1,SUM(A1))", "_xlfn.MAXIFS(C2:C3,SUM(A1),1)", "AREAS(SUM(A1))", "COUNTBLANK(SUM(A1))", "GETPIVOTDATA(\"数量\",SUM(A1))", "SIN(SUM(A1))", "SUM(SUM(A1))",
    "ROW(\"a\")", "SUBTOTAL(9,\"a\")", "SUBTOTAL(9,A1,\"a\")", "OFFSET(\"a\",1,1)", "RANK(1,\"a\")", "CELL(\"row\",\"a\")", "DSUM(\"a\",1,A1:A3)", "SUMIF(A1:A3,1,\"a\")",
    "SUMIFS(C2:C3,\"a\",1)", "SUM(A1:\"a\")", "SUM((A1,\"a\"))", "SUM(A1 \"a\")", "_xlfn.AGGREGATE(9,6,\"a\")", "_xlfn.AGGREGATE(9,6,A1,\"a\")",
    "_xlfn.AGGREGATE(14,6,\"a\",1)", "_xlfn.AGGREGATE(9,6,A1,A2,\"a\")", "_xlfn.AGGREGATE(9,6,\"a\",A2,A3)", "_xlfn.RANK.EQ(1,\"a\")", "_xlfn.MAXIFS(C2:C3,\"a\",1)",
    "AREAS(\"a\")", "COUNTBLANK(\"a\")", "GETPIVOTDATA(\"数量\",\"a\")", "SIN(\"a\")", "SUM(\"a\")", "ROW()", "SUBTOTAL(9,)", "SUBTOTAL(9,A1,)", "OFFSET(,1,1)", "RANK(1,)",
    "CELL(\"row\",)", "DSUM(,1,A1:A3)", "SUMIF(A1:A3,1,)", "SUMIFS(C2:C3,,1)", "SUM(A1:)", "SUM((A1,))", "SUM(A1 )", "_xlfn.AGGREGATE(9,6,)", "_xlfn.AGGREGATE(9,6,A1,)",
    "_xlfn.AGGREGATE(14,6,,1)", "_xlfn.AGGREGATE(9,6,A1,A2,)", "_xlfn.AGGREGATE(9,6,,A2,A3)", "_xlfn.RANK.EQ(1,)", "_xlfn.MAXIFS(C2:C3,,1)", "AREAS()", "COUNTBLANK()",
    "GETPIVOTDATA(\"数量\",)", "SIN()", "SUM()", "ROW((A1,A2))", "SUBTOTAL(9,(A1,A2))", "SUBTOTAL(9,A1,(A1,A2))", "OFFSET((A1,A2),1,1)", "RANK(1,(A1,A2))",
    "CELL(\"row\",(A1,A2))", "DSUM((A1,A2),1,A1:A3)", "SUMIF(A1:A3,1,(A1,A2))", "SUMIFS(C2:C3,(A1,A2),1)", "SUM(A1:(A1,A2))", "SUM((A1,(A1,A2)))", "SUM(A1 (A1,A2))",
    "_xlfn.AGGREGATE(9,6,(A1,A2))", "_xlfn.AGGREGATE(9,6,A1,(A1,A2))", "_xlfn.AGGREGATE(14,6,(A1,A2),1)", "_xlfn.AGGREGATE(9,6,A1,A2,(A1,A2))",
    "_xlfn.AGGREGATE(9,6,(A1,A2),A2,A3)", "_xlfn.RANK.EQ(1,(A1,A2))", "_xlfn.MAXIFS(C2:C3,(A1,A2),1)", "AREAS((A1,A2))", "COUNTBLANK((A1,A2))", "GETPIVOTDATA(\"数量\",(A1,A2))",
    "SIN((A1,A2))", "SUM((A1,A2))", "GETPIVOTDATA(\"数量\",透视!A3,\"地区\",\"华东\")", "GETPIVOTDATA(\"数量\",透视!A3,\"地区\")", "GETPIVOTDATA(A1,A1,A1,1)", "GETPIVOTDATA(A1,A1,1,1)",
    "GETPIVOTDATA(A1,A1,A1,1,A1,A1)", "GETPIVOTDATA(A1,A1,A1,1,1,1)", "GETPIVOTDATA(A1,A1,A1:A3,1)", "_xlfn.LET(_xlpm.x,1)", "_xlfn.LET(1,1,1)", "_xlfn.LET(_xlpm.x,1,y)",
    "_xlfn.LET(_xlpm.x,1,x)", "_xlfn.LET(_xlpm.x,1,_xlpm.y,2,_xlpm.x+_xlpm.y)", "_xlfn.LET(_xlpm.x,1,_xlpm.x,2,_xlpm.x)", "_xlfn.LET(_xlpm.a1,1,_xlpm.a1)",
    "_xlfn.LET(_xlpm.r,1,_xlpm.r)", "_xlfn.LET(_xlpm.x,1,_xlpm.y)", "_xlfn.LET(_xlpm.x,_xlpm.x,1)", "_xlpm.x", "_xlfn.LAMBDA(_xlpm.x,_xlpm.x)", "_xlfn.LAMBDA(1)",
    "_xlfn.LAMBDA(x,x)(1)", "_xlfn.LET(_xlpm.f,_xlfn.LAMBDA(_xlpm.x,_xlpm.x+1),_xlpm.f(1))", "SUM(1)(2)", "_xlfn.LET(_xlpm.中文,1,_xlpm.中文)", "_xlfn.LET(_xlpm.x,1,)",
    "_xlfn.LET(A1,1,A1)", "_xlfn.LET(_xlpm.x.y,1,_xlpm.x.y)", "_xlfn.LET(_xlpm.Rate,1,_xlpm.Rate)", "ARRAYTOTEXT(A1)", "CEILING.MATH(A1)", "CONCAT(A1)", "FILTER(A1,A1)",
    "IFS(A1,A1)", "LET(A1,A1,A1)", "MAXIFS(A1,A1,A1)", "PERCENTILE.INC(A1,A1)", "RANK.EQ(A1,A1)", "SEQUENCE(A1)", "SORT(A1)", "STDEV.S(A1)", "SWITCH(A1,A1,A1)", "TAKE(A1,A1)",
    "TEXTJOIN(A1,A1,A1)", "TEXTSPLIT(A1,A1)", "TOCOL(A1)", "UNIQUE(A1)", "VSTACK(A1)", "WRAPROWS(A1,A1)", "XLOOKUP(A1,A1,A1)", "GROUPBY(A1,A1)", "PIVOTBY(A1,A1)",
    "TRIMRANGE(A1,A1)", "PERCENTOF(A1,A1)", "REGEXTEST(A1,A1)", "REGEXEXTRACT(A1,A1)", "REGEXREPLACE(A1,A1)", "PY(A1,A1)", "COPILOT(A1,A1)", "IMPORTTEXT(A1,A1)",
    "IMPORTCSV(A1,A1)", "ISOMITTED(A1,A1)", "ANCHORARRAY(A1,A1)", "SINGLE(A1,A1)", "_xlfn.SORT(A1,A1)", "_xlfn.FILTER(A1,A1)", "_xlfn._xlws.UNIQUE(A1,A1)",
    "_xlws.FILTER(A1,A1)",
    "1".repeat(400), `0.${"1".repeat(400)}`, `LEN("${"😀".repeat(127)}")`, `LEN("${"😀".repeat(128)}")`, `LEN("${'""'.repeat(255)}")`, `LEN("${"中".repeat(255)}")`, `LEN("${"中".repeat(256)}")`,
    `LEN("${"a".repeat(255)}"&"${"b".repeat(255)}")`, `LEN({"${"a".repeat(255)}"})`, `LEN({"${"a".repeat(256)}"})`, nested(66), nested(80), nested(180), `${"(".repeat(190)}1${")".repeat(190)}`, `${"-".repeat(300)}1`,
    `SUM(${"1,".repeat(254)}1)`, `SUM(${"1,".repeat(255)}1)`, `${"1+".repeat(1000)}1`, `${"1+".repeat(4000)}1`, `${"A1&".repeat(2700)}A1`, `${"SUM(1)+".repeat(1100)}1`,
  ],
};

const option = (name) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? null : process.argv[at + 1];
};
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const list = Object.entries(WRITTEN).flatMap(([at, formulas]) => formulas.map((formula) => [at, formula]));
  const nameOf = (index) => `${String(index).padStart(3, "0")}.xlsx`;
  if (option("--write")) {
    const base = fs.readFileSync(path.join(HERE, "base.xlsx"));
    fs.mkdirSync(option("--write"), { recursive: true });
    for (const [index, [at, value]] of list.entries()) {
      const { bytes } = await patched(base, { sheets: [{ part: "xl/worksheets/sheet1.xml", cells: [{ ...placeOf(at), kind: "formula", value, result: null }] }] });
      fs.writeFileSync(path.join(option("--write"), nameOf(index)), bytes);
    }
    fs.writeFileSync(path.join(option("--write"), "list.json"), JSON.stringify(list.map(([at], index) => [nameOf(index), at])));
    console.log(`${list.length} workbooks`);
  } else if (option("--answers")) {
    const said = JSON.parse(fs.readFileSync(path.join(option("--answers"), "said.json"), "utf8"));
    const cases = list.map(([at, formula], index) => {
      const { opens, f, t, v } = said[index];
      return [at, formula, opens ? (t === "error" ? { error: v } : v) : { refused: true }, ...(opens && f !== `=${formula}` ? [f.slice(1)] : [])];
    });
    fs.writeFileSync(path.join(HERE, "answers", "written.json"), `{\n "excel": ${JSON.stringify(option("--excel"))},\n "cases": [\n${cases.map((each) => `  ${JSON.stringify(each)}`).join(",\n")}\n ]\n}\n`);
  } else throw new Error("--write <folder> or --answers <folder> --excel <version>");
}

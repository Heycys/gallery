// Usage: node tests/fixtures/xlsx/edit/names.mjs --list <file.json>                        the function names make-names.ps1 asks Excel about
//        node tests/fixtures/xlsx/edit/names.mjs --build <probe.json> <probe.xlsx> <probe-calculated.xlsx> <out>   src/formats/xlsx/formula/names.json from what Excel said
//
// names.json: for every function Excel knows, how many arguments it takes (min, max, and step where only every other count is taken:
// SUMIFS takes 3, 5, 7…), the prefix Excel writes it with in a file (_xlfn., _xlfn._xlws.) and whether it is volatile (Excel marks
// the cell ca="1"). Excel itself refuses a formula whose count is not one of these, and a file that holds one does not open.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readZip } from "../../../../src/transfer/zip.mjs";

const NAMES = `
BETADIST BETAINV BINOMDIST CEILING CHIDIST CHIINV CHITEST CONFIDENCE COVAR CRITBINOM EXPONDIST FDIST FINV FLOOR FORECAST FTEST
GAMMADIST GAMMAINV HYPGEOMDIST LOGINV LOGNORMDIST MODE NEGBINOMDIST NORMDIST NORMINV NORMSDIST NORMSINV PERCENTILE PERCENTRANK
POISSON QUARTILE RANK STDEV STDEVP TDIST TINV TTEST VAR VARP WEIBULL ZTEST
CUBEKPIMEMBER CUBEMEMBER CUBEMEMBERPROPERTY CUBERANKEDMEMBER CUBESET CUBESETCOUNT CUBEVALUE
DAVERAGE DCOUNT DCOUNTA DGET DMAX DMIN DPRODUCT DSTDEV DSTDEVP DSUM DVAR DVARP
DATE DATEDIF DATEVALUE DAY DAYS DAYS360 EDATE EOMONTH HOUR ISOWEEKNUM MINUTE MONTH NETWORKDAYS NETWORKDAYS.INTL NOW SECOND TIME
TIMEVALUE TODAY WEEKDAY WEEKNUM WORKDAY WORKDAY.INTL YEAR YEARFRAC
BESSELI BESSELJ BESSELK BESSELY BIN2DEC BIN2HEX BIN2OCT BITAND BITLSHIFT BITOR BITRSHIFT BITXOR COMPLEX CONVERT DEC2BIN DEC2HEX
DEC2OCT DELTA ERF ERF.PRECISE ERFC ERFC.PRECISE GESTEP HEX2BIN HEX2DEC HEX2OCT IMABS IMAGINARY IMARGUMENT IMCONJUGATE IMCOS IMCOSH
IMCOT IMCSC IMCSCH IMDIV IMEXP IMLN IMLOG10 IMLOG2 IMPOWER IMPRODUCT IMREAL IMSEC IMSECH IMSIN IMSINH IMSQRT IMSUB IMSUM IMTAN
OCT2BIN OCT2DEC OCT2HEX
ACCRINT ACCRINTM AMORDEGRC AMORLINC COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM COUPPCD CUMIPMT CUMPRINC DB DDB DISC DOLLARDE
DOLLARFR DURATION EFFECT FV FVSCHEDULE INTRATE IPMT IRR ISPMT MDURATION MIRR NOMINAL NPER NPV ODDFPRICE ODDFYIELD ODDLPRICE
ODDLYIELD PDURATION PMT PPMT PRICE PRICEDISC PRICEMAT PV RATE RECEIVED RRI SLN SYD TBILLEQ TBILLPRICE TBILLYIELD VDB XIRR XNPV
YIELD YIELDDISC YIELDMAT
CELL ERROR.TYPE INFO ISBLANK ISERR ISERROR ISEVEN ISFORMULA ISLOGICAL ISNA ISNONTEXT ISNUMBER ISODD ISREF ISTEXT ISOMITTED N NA
SHEET SHEETS TYPE
AND BYCOL BYROW FALSE IF IFERROR IFNA IFS LAMBDA LET MAKEARRAY MAP NOT OR REDUCE SCAN SWITCH TRUE XOR
ADDRESS AREAS CHOOSE CHOOSECOLS CHOOSEROWS COLUMN COLUMNS DROP EXPAND FILTER FORMULATEXT GETPIVOTDATA GROUPBY HLOOKUP HSTACK
HYPERLINK IMAGE INDEX INDIRECT LOOKUP MATCH OFFSET PERCENTOF PIVOTBY ROW ROWS RTD SORT SORTBY TAKE TOCOL TOROW TRANSPOSE TRIMRANGE
UNIQUE VLOOKUP VSTACK WRAPCOLS WRAPROWS XLOOKUP XMATCH
ABS ACOS ACOSH ACOT ACOTH AGGREGATE ARABIC ASIN ASINH ATAN ATAN2 ATANH BASE CEILING.MATH CEILING.PRECISE COMBIN COMBINA COS COSH
COT COTH CSC CSCH DECIMAL DEGREES EVEN EXP FACT FACTDOUBLE FLOOR.MATH FLOOR.PRECISE GCD INT ISO.CEILING LCM LN LOG LOG10 MDETERM
MINVERSE MMULT MOD MROUND MULTINOMIAL MUNIT ODD PI POWER PRODUCT QUOTIENT RADIANS RAND RANDARRAY RANDBETWEEN ROMAN ROUND
ROUNDDOWN ROUNDUP SEC SECH SEQUENCE SERIESSUM SIGN SIN SINH SQRT SQRTPI SUBTOTAL SUM SUMIF SUMIFS SUMPRODUCT SUMSQ SUMX2MY2
SUMX2PY2 SUMXMY2 TAN TANH TRUNC
AVEDEV AVERAGE AVERAGEA AVERAGEIF AVERAGEIFS BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV CHISQ.DIST CHISQ.DIST.RT
CHISQ.INV CHISQ.INV.RT CHISQ.TEST CONFIDENCE.NORM CONFIDENCE.T CORREL COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS COVARIANCE.P
COVARIANCE.S DEVSQ EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FISHER FISHERINV FORECAST.ETS FORECAST.ETS.CONFINT
FORECAST.ETS.SEASONALITY FORECAST.ETS.STAT FORECAST.LINEAR FREQUENCY GAMMA GAMMA.DIST GAMMA.INV GAMMALN GAMMALN.PRECISE GAUSS
GEOMEAN GROWTH HARMEAN HYPGEOM.DIST INTERCEPT KURT LARGE LINEST LOGEST LOGNORM.DIST LOGNORM.INV MAX MAXA MAXIFS MEDIAN MIN MINA
MINIFS MODE.MULT MODE.SNGL NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV PEARSON PERCENTILE.EXC PERCENTILE.INC
PERCENTRANK.EXC PERCENTRANK.INC PERMUT PERMUTATIONA PHI POISSON.DIST PROB QUARTILE.EXC QUARTILE.INC RANK.AVG RANK.EQ RSQ SKEW
SKEW.P SLOPE SMALL STANDARDIZE STDEV.P STDEV.S STDEVA STDEVPA STEYX T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TREND
TRIMMEAN VAR.P VAR.S VARA VARPA WEIBULL.DIST Z.TEST
ARRAYTOTEXT ASC BAHTTEXT CHAR CLEAN CODE CONCAT CONCATENATE DBCS DOLLAR EXACT FIND FINDB FIXED LEFT LEFTB LEN LENB LOWER MID MIDB
NUMBERSTRING NUMBERVALUE PHONETIC PROPER REPLACE REPLACEB REPT RIGHT RIGHTB SEARCH SEARCHB SUBSTITUTE T TEXT TEXTAFTER
TEXTBEFORE TEXTJOIN TEXTSPLIT TRIM UNICHAR UNICODE UPPER VALUE VALUETOTEXT JIS REGEXTEST REGEXEXTRACT REGEXREPLACE TRANSLATE
DETECTLANGUAGE
ENCODEURL FILTERXML WEBSERVICE STOCKHISTORY
CALL REGISTER.ID EUROCONVERT
`.trim().split(/\s+/);

// these take names, not values, so a count of references cannot be tried: what Excel's own help says
const BY_HAND = { LET: { min: 3, max: 253, step: 2, prefix: "_xlfn." }, LAMBDA: { min: 1, max: 253, prefix: "_xlfn." } };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--list") fs.writeFileSync(args[1], JSON.stringify([...new Set(NAMES)].filter((name) => !(name in BY_HAND))));
  else if (args[0] === "--build") {
    const probe = JSON.parse(fs.readFileSync(args[1], "utf8").replace(/^\uFEFF/, ""));
    const cellsOf = (file) => {
      const sheet = readZip(fs.readFileSync(file)).find((entry) => entry.name === "xl/worksheets/sheet1.xml").data.toString("utf8");
      return new Map([...sheet.matchAll(/<c r="B(\d+)"[^>]*>(?:<f([^>]*)>([^<]*)<\/f>)/g)].map(([, row, attrs, text]) => [Number(row), { attrs, text }]));
    };
    const written = cellsOf(args[2]); // the prefix, as a manual workbook holds it
    const calculated = cellsOf(args[3]); // ca="1": volatile
    const functions = {};
    const unknown = [];
    const refused = [];
    for (const each of probe.functions) {
      const counts = [...each.counts].sort((a, b) => a - b);
      if (!counts.length) { refused.push(each.name); continue; }
      // a name Excel does not know takes every count and gives #NAME?
      if (each.unknown) { unknown.push(each.name); continue; }
      const min = counts[0];
      const max = counts.at(-1);
      const low = counts.filter((n) => n <= 12);
      const step = low.length > 1 && low.every((n, at) => at === 0 || n - low[at - 1] === 2) ? 2 : undefined;
      const prefix = /^_xlfn\.(?:_xlws\.)?/.exec(written.get(each.row)?.text ?? "")?.[0];
      const volatile = /\bca="1"/.test(calculated.get(each.row)?.attrs ?? "");
      functions[each.name] = { min, max, ...(step ? { step } : {}), ...(prefix ? { prefix } : {}), ...(volatile ? { volatile: true } : {}) };
    }
    Object.assign(functions, BY_HAND);
    const sorted = Object.fromEntries(Object.entries(functions).sort(([a], [b]) => (a < b ? -1 : 1)));
    const body = Object.entries(sorted).map(([name, value]) => `    ${JSON.stringify(name)}: ${JSON.stringify(value)}`).join(",\n");
    fs.mkdirSync(path.dirname(args[4]), { recursive: true });
    fs.writeFileSync(args[4], `{\n  "excel": ${JSON.stringify(probe.excel)},\n  "functions": {\n${body}\n  }\n}\n`);
    console.log(`${Object.keys(sorted).length} functions; this Excel does not know: ${unknown.join(", ") || "none"}; refused every count: ${refused.join(", ") || "none"}`);
  } else throw new Error("--list <file> | --build <probe.json> <probe.xlsx> <probe-calculated.xlsx> <out>");
}

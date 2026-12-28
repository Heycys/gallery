// Usage: node tests/fixtures/xlsx/edit/args.mjs --list <file.json>      the formulas ask.ps1 asks Excel about
//        node tests/fixtures/xlsx/edit/args.mjs --build <said.json>     `args` of every function in src/formats/xlsx/formula/names.json
//
// What each argument of Excel's functions takes, asked of Excel (names.mjs asks how many there are; run this after it). A letter an
// argument, the last ones said again for as many as follow (every `step` of them):
//   N   cells and nothing else: COUNTIF(5,1) is no formula to Excel, and a file with it does not open
//   A   a whole area, one worked out too: SUMPRODUCT(A1:A9*2) goes over nine cells
//   R   a whole area as it stands, of one worked out the one cell: SUM(A1:A9*2) in a file is SUM(@A1:A9*2)
//       (inside a function that goes over an area: what is worked out there goes over it, what a function there takes does not)
//   E   the same, but each value of an array one after another: N(A1:A9) looks at A1, N({1,2}) at both
//   V   one value: ABS(A1:A9) in a file is ABS(@A1:A9)
// A small letter: so too inside a function that goes over an area (SUMPRODUCT(IF(A1:A9>1,1)) is SUMPRODUCT(IF(@A1:A9>1,1))).
// A formula somebody types has no @ in it and means every cell: where the two differ, the plain formula of a file cannot say it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "src", "formats", "xlsx", "formula", "names.json");
/** What goes out to something else, or takes names, is not asked; nor what reads a data source. */
const NEVER = new Set(["WEBSERVICE", "CALL", "REGISTER.ID", "RTD", "IMAGE", "STOCKHISTORY", "TRANSLATE", "DETECTLANGUAGE", "EUROCONVERT", "LET", "LAMBDA"]);
// Not by the pattern: AGGREGATE's third is an area to work through when there are four, and cells when there are more; the pairs of
// GETPIVOTDATA may be anything, as a file may hold them.
const BY_HAND = { AGGREGATE: "VVARN", GETPIVOTDATA: "RRV" };

const data = JSON.parse(fs.readFileSync(FILE, "utf8"));
const asks = [];
for (const [name, f] of Object.entries(data.functions)) {
  if (NEVER.has(name) || name.startsWith("CUBE") || BY_HAND[name]) continue;
  const step = f.step ?? 1;
  const last = f.max > 12 ? f.min + 3 * step : f.max;
  const call = (count, at, what) => `${name}(${Array.from({ length: count }, (_, i) => (i === at ? what : "Z1")).join(",")})`;
  for (let at = 0; at < last; at += 1) {
    let count = f.min;
    while (count <= at) count += step;
    const forms = { whole: call(count, -1), value: call(count, at, "1"), area: call(count, at, "C2:C4"), worked: call(count, at, "C2:C4*2"), inside: `SUMPRODUCT(${call(count, at, "C2:C4*2")})`, within: `SUMPRODUCT(${call(count, at, "C2:C4")})`, array: call(count, at, "{1,2}") };
    for (const [form, text] of Object.entries(forms)) asks.push({ name, at, form, text });
  }
}

const [what, file] = process.argv.slice(2);
if (what === "--list") {
  fs.writeFileSync(file, JSON.stringify(asks.map((each) => ["X30", `=${each.text}`])));
  console.log(`${asks.length} formulas`);
} else if (what === "--build") {
  const { said } = JSON.parse(fs.readFileSync(file, "utf8"));
  const got = new Map(); // name → [{ form: Excel's formula or null }]
  asks.forEach(({ name, at, form }, index) => {
    if (!got.has(name)) got.set(name, []);
    const { typed, plain } = said[index];
    (got.get(name)[at] ??= {})[form] = form === "array" ? Boolean(typed?.spill || typed?.v === "#SPILL!") : (plain?.f ?? null);
  });
  const cut = (text) => /@C2:C4/.test(text);
  for (const [name, f] of Object.entries(data.functions)) {
    delete f.args;
    let letters = BY_HAND[name] ?? "";
    for (const each of got.get(name) ?? []) {
      if (each.whole === null) break; // so many arguments it does not take with cells for all of them
      if (each.value === null) letters += "N";
      else {
        const letter = cut(each.area) ? "V" : !cut(each.worked) ? "A" : each.array ? "E" : "R";
        letters += cut(each.inside) || (letter === "V" && cut(each.within)) ? letter.toLowerCase() : letter;
      }
    }
    // the shortest that says the same: what follows is the last `step` letters again
    const step = f.step ?? 1;
    while (letters.length > Math.max(step, f.min) && letters.at(-1) === letters.at(-1 - step)) letters = letters.slice(0, -1);
    if (letters) f.args = letters;
  }
  const body = Object.entries(data.functions).map(([name, value]) => `    ${JSON.stringify(name)}: ${JSON.stringify(value)}`).join(",\n");
  fs.writeFileSync(FILE, `{\n  "excel": ${JSON.stringify(data.excel)},\n  "functions": {\n${body}\n  }\n}\n`);
  console.log(`${Object.values(data.functions).filter((f) => f.args).length} functions`);
} else throw new Error("--list <file> | --build <said.json>");

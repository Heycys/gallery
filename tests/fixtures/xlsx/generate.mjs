// Usage: node tests/fixtures/xlsx/generate.mjs <kind> [--rows N] [--cols N] [--strings N] [--merges N] [--mib N] [--out <file>]
//        node tests/fixtures/xlsx/generate.mjs --list
//
// The big workbooks of the xlsx corpus (X0 of the Excel work): made by this script when a probe or a test wants them, never kept in
// git (tests/fixtures/xlsx/README.md). Every kind is deterministic (a seeded generator: the same arguments, the same entries) and the
// sheet is written to the zip as it is made, in 64 KiB pieces, so that a million rows is no memory. Kinds:
//   grid      `--rows` rows of `--cols` columns of every kind of cell (a number, a shared string, a decimal, a date, a formula with its
//             cached result, a boolean, a percentage, a text with a number format): 1,000,000 x 12 by default (10.7 million cells)
//   wide      `--rows` (20) rows of `--cols` (16384: the sheet's last column) columns of numbers
//   strings   a shared string table of `--strings` (5,000,000) unique texts, each used once, one column of them
//   merges    `--merges` (100,000) merged areas, A1:B1, A2:B2 ...
//   sparse    the two-cell workbook of samples/sparse-corners.xlsx (A1 and XFD1048576), for the five-kinds run of the probe
//   bomb      a workbook whose sheet part's headers say 1,024 bytes and that inflates to `--mib` MiB (64 by default, at most 1,024) of zeros
// The functions are exported for the probe that measures a reader on them (tests/probes) and the tests.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ZipFileWriter, zipBuffer } from "./zipwrite.mjs";
import { MAIN, REL, XML, book, esc, stringTable } from "./book.mjs";
import { sampleOf } from "./index.mjs";

/** The folder the big files go to when no --out is given: under the system's temporary folder, never in the repository. */
export const defaultOutDir = () => path.join(os.tmpdir(), "gallery-xlsx-big");

/** A seeded generator of numbers in [0, 1) (the same in every run and on every machine). */
export function rngOf(seed = 1) {
  let state = (seed >>> 0) || 1;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

export const columnName = (index) => {
  let name = "";
  for (let at = index; at > 0; at = Math.floor((at - 1) / 26)) name = String.fromCharCode(65 + ((at - 1) % 26)) + name;
  return name;
};

const WORDS = "alpha beta gamma delta 销售 华东 华北 成本 费用 利润 季度 合同 项目 客户 发票 订单 汇总 明细 2026".split(" ");
const CITIES = ["上海", "北京", "广州", "Shenzhen", "Hangzhou", "成都"];
const POOL = 4096;
const poolText = (at) => `${CITIES[at % CITIES.length]}-${WORDS[at % WORDS.length]}-${at}`;

// One row of the grid kind: row `at`, `cols` columns. The kinds of cell go round with the column, so a row has all of them
// (style 1 a date, 2 a percentage, 4 a decimal with a thousands separator: ../xlsx/book.mjs STYLES).
function gridRow(at, cols, random) {
  const cells = [];
  for (let col = 1; col <= cols; col += 1) {
    const ref = `${columnName(col)}${at}`;
    switch ((col - 1) % 8) {
      case 0: cells.push(`<c r="${ref}"><v>${at}</v></c>`); break;
      case 1: cells.push(`<c r="${ref}" t="s"><v>${(at * 7 + col) % POOL}</v></c>`); break;
      case 2: cells.push(`<c r="${ref}" s="4"><v>${(Math.floor(random() * 1e8) / 100).toFixed(2)}</v></c>`); break;
      case 3: cells.push(`<c r="${ref}" s="1"><v>${45000 + (at % 1500)}</v></c>`); break;
      case 4: cells.push(`<c r="${ref}"><f>A${at}*2</f><v>${at * 2}</v></c>`); break;
      case 5: cells.push(`<c r="${ref}" t="b"><v>${at % 2}</v></c>`); break;
      case 6: cells.push(`<c r="${ref}" s="2"><v>${(Math.floor(random() * 1000) / 1000).toFixed(3)}</v></c>`); break;
      default: cells.push(`<c r="${ref}" t="inlineStr"><is><t>${esc(`行 ${at} 列 ${col}`)}</t></is></c>`);
    }
  }
  return `<row r="${at}">${cells.join("")}</row>`;
}

// The pieces of a sheet part: its head, the rows from `next(at)`, its tail; each piece about 64 KiB.
async function* sheetPieces({ head = "", rows, rowAt, tail = "" }) {
  yield `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${head}<sheetData>`;
  let piece = "";
  for (let at = 1; at <= rows; at += 1) {
    piece += rowAt(at);
    if (piece.length >= 65536) {
      yield piece;
      piece = "";
    }
  }
  if (piece) yield piece;
  yield `</sheetData>${tail}</worksheet>`;
}

async function writeWorkbook(file, files, sheetPartName, pieces, streams = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const writer = new ZipFileWriter(file);
  try {
    for (const each of files) {
      if (each.name === sheetPartName) await writer.add(each.name, pieces());
      else if (streams[each.name]) await writer.add(each.name, streams[each.name]());
      else await writer.add(each.name, [Buffer.from(each.data, "utf8")]);
    }
  } finally {
    writer.finish();
  }
  return fs.statSync(file).size;
}

const pool = () => Array.from({ length: POOL }, (_, at) => poolText(at));

/** A workbook of `rows` x `cols` cells of every kind, written to `file`; the size of the file. */
export function writeGrid(file, { rows = 1000000, cols = 12, seed = 1 } = {}) {
  const files = book({ sheets: [{ name: "Sheet1", xml: "" }], strings: stringTable(pool()) });
  const random = rngOf(seed);
  return writeWorkbook(file, files, "xl/worksheets/sheet1.xml", () =>
    sheetPieces({ head: `<dimension ref="A1:${columnName(cols)}${rows}"/>`, rows, rowAt: (at) => gridRow(at, cols, random) }));
}

/** A workbook of `rows` rows of `cols` numbers (16384 columns is the sheet's last). */
export function writeWide(file, { rows = 20, cols = 16384 } = {}) {
  const files = book({ sheets: [{ name: "Sheet1", xml: "" }] });
  return writeWorkbook(file, files, "xl/worksheets/sheet1.xml", () =>
    sheetPieces({
      head: `<dimension ref="A1:${columnName(cols)}${rows}"/>`,
      rows,
      rowAt: (at) => `<row r="${at}">${Array.from({ length: cols }, (_, col) => `<c r="${columnName(col + 1)}${at}"><v>${at * 1000 + col}</v></c>`).join("")}</row>`,
    }));
}

/** A workbook whose shared string table has `strings` unique texts, one column of them (the table written as it is made too). */
export function writeStrings(file, { strings = 5000000 } = {}) {
  const files = book({ sheets: [{ name: "Sheet1", xml: "" }], strings: "<sst/>" }); // the table itself is written as it is made
  async function* table() {
    yield `${XML}<sst xmlns="${MAIN}" count="${strings}" uniqueCount="${strings}">`;
    let piece = "";
    for (let at = 0; at < strings; at += 1) {
      piece += `<si><t>${esc(poolText(at % POOL))} #${at}</t></si>`;
      if (piece.length >= 65536) {
        yield piece;
        piece = "";
      }
    }
    yield `${piece}</sst>`;
  }
  return writeWorkbook(
    file,
    files,
    "xl/worksheets/sheet1.xml",
    () => sheetPieces({ rows: strings, rowAt: (at) => `<row r="${at}"><c r="A${at}" t="s"><v>${at - 1}</v></c></row>` }),
    { "xl/sharedStrings.xml": table },
  );
}

/** The two-cell workbook of the sample sparse-corners.xlsx (A1 and XFD1048576); the size of the file. */
export function writeSparse(file) {
  const bytes = sampleOf("sparse-corners.xlsx").make();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return bytes.length;
}

/** A workbook of `merges` merged areas (A1:B1, A2:B2 ...) with a text in the left cell of each. */
export function writeMerges(file, { merges = 100000 } = {}) {
  const files = book({ sheets: [{ name: "Sheet1", xml: "" }] });
  const refs = () => Array.from({ length: merges }, (_, at) => `<mergeCell ref="A${at + 1}:B${at + 1}"/>`).join("");
  return writeWorkbook(file, files, "xl/worksheets/sheet1.xml", () =>
    sheetPieces({
      rows: merges,
      rowAt: (at) => `<row r="${at}"><c r="A${at}" t="inlineStr"><is><t>merged ${at}</t></is></c><c r="B${at}"/></row>`,
      tail: `<mergeCells count="${merges}">${refs()}</mergeCells>`,
    }));
}

/** A zip bomb: the sheet part's headers say 1,024 bytes, it inflates to `mib` MiB of zeros; the size of the file. */
export function writeBomb(file, { mib = 64 } = {}) {
  if (!(mib > 0 && mib <= 1024)) throw new Error("--mib is a number up to 1024");
  const files = book({ sheets: [{ name: "Sheet1", xml: Buffer.alloc(mib * 1024 * 1024) }] }).map((each) => (each.name === "xl/worksheets/sheet1.xml" ? { ...each, lieSize: 1024 } : each));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, zipBuffer(files));
  return fs.statSync(file).size;
}

export const KINDS = Object.freeze({
  grid: { make: writeGrid, name: (o) => `grid-${o.rows ?? 1000000}x${o.cols ?? 12}.xlsx` },
  wide: { make: writeWide, name: (o) => `wide-${o.rows ?? 20}x${o.cols ?? 16384}.xlsx` },
  strings: { make: writeStrings, name: (o) => `strings-${o.strings ?? 5000000}.xlsx` },
  sparse: { make: writeSparse, name: () => "sparse-corners.xlsx" },
  merges: { make: writeMerges, name: (o) => `merges-${o.merges ?? 100000}.xlsx` },
  bomb: { make: writeBomb, name: (o) => `bomb-${o.mib ?? 64}mib.xlsx` },
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => {
    const at = args.indexOf(`--${name}`);
    return at === -1 ? undefined : args[at + 1];
  };
  const number = (name) => (option(name) === undefined ? undefined : Number(option(name)));
  if (args.includes("--list") || args.length === 0) {
    console.log(Object.keys(KINDS).join("\n"));
  } else {
    const kind = KINDS[args[0]];
    if (!kind) throw new Error(`no such kind: ${args[0]} (node tests/fixtures/xlsx/generate.mjs --list)`);
    const options = {};
    for (const name of ["rows", "cols", "strings", "merges", "mib", "seed"]) if (number(name) !== undefined) options[name] = number(name);
    const out = option("out") ?? path.join(defaultOutDir(), kind.name(options));
    const started = Date.now();
    const size = await kind.make(out, options);
    console.log(`${out}  ${size} bytes  ${Date.now() - started} ms`);
  }
}

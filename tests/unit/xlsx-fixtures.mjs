import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { JSDOM } from "jsdom";
import { projectRoot } from "../../src/shared/paths.mjs";
import { readZip } from "../../src/transfer/zip.mjs";
import { ANSWERS_DIR, EXCEL_DIR, SAMPLES, SAMPLES_DIR, TRAITS, XLSX_DIR, answerOf, excelFiles, readSample, readmeWithTable, samplesWith } from "../fixtures/xlsx/index.mjs";
import { COPIES, WORKBOOKS } from "../fixtures/xlsx/excel-specs.mjs";
import { KINDS, columnName, defaultOutDir, writeBomb, writeGrid, writeMerges, writeSparse, writeStrings, writeWide } from "../fixtures/xlsx/generate.mjs";
import { ZipFileWriter } from "../fixtures/xlsx/zipwrite.mjs";
import { oleFile } from "../fixtures/xlsx/ole.mjs";
import { leaks, scrub } from "../fixtures/xlsx/scrub.mjs";
import { EDIT_DIR, EDITS, RESULTS_OF_C2, editedBytes } from "../fixtures/xlsx/edit/edits.mjs";
import { CASES } from "../fixtures/xlsx/edit/functions.mjs";
import { WRITTEN } from "../fixtures/xlsx/edit/written.mjs";

// The xlsx corpus (X0 of the xlsx-view work; docs/testing.md "The xlsx corpus"): what tests/fixtures/xlsx/ holds is what its index says
// (the samples as index.mjs makes them, the README's table, one sentence of each), the workbooks a copy of Excel wrote and Excel's
// answers about them agree with each other (the sheets, their states, the merged areas, the hidden rows and columns, the frozen
// panes, the active sheet, the date system, the numbers), nothing of a person or a machine is in any of it (the author, a drive
// path, absPath, custom properties), the scrubber and the generator do what they say; the edit cases (edit/) each have Excel's
// answer, which says of the made file what the case says, and the answers about formulas and the table of functions fit each other.
// No browser, no Excel: only the files.

const problems = [];
const expect = (ok, what) => {
  if (!ok) problems.push(what);
};
const unesc = (text) => text.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const attr = (tag, name) => {
  const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return found ? unesc(found[1]) : undefined;
};
const walk = (directory, base = directory) =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(directory, entry.name), base) : [path.relative(base, path.join(directory, entry.name)).split(path.sep).join("/")]));
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const utf16 = (text) => Buffer.from(text, "utf16le");

// ---------- the workbook of a zip: its sheets, as the file says ----------
function workbookOf(entries) {
  const get = (name) => entries.find((entry) => entry.name === name)?.data.toString("utf8") ?? "";
  const workbook = get("xl/workbook.xml");
  const rels = get("xl/_rels/workbook.xml.rels");
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((found) => [attr(found[0], "Id"), attr(found[0], "Target")]));
  const sheets = [...workbook.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)].map((found) => {
    const state = attr(found[0], "state");
    return { name: attr(found[0], "name"), state: state === "hidden" ? 0 : state === "veryHidden" ? 2 : -1, part: `xl/${target.get(attr(found[0], "r:id")).replace(/^\/?(xl\/)?/, "")}` };
  });
  const view = /<(?:\w+:)?workbookView\b[^>]*>/.exec(workbook)?.[0] ?? "";
  return { sheets, active: Number(attr(view, "activeTab") ?? 0), date1904: /<(?:\w+:)?workbookPr\b[^>]*date1904="(1|true)"/.test(workbook), get };
}

// What a sheet part says of its merged areas, hidden rows and columns, frozen pane and numbers.
function sheetFacts(xml) {
  const merges = new Set([...xml.matchAll(/<(?:\w+:)?mergeCell\b[^>]*>/g)].map((found) => attr(found[0], "ref")));
  const hiddenRows = [];
  for (const found of xml.matchAll(/<(?:\w+:)?row\b[^>]*>/g)) if (/\shidden="(1|true)"/.test(found[0])) hiddenRows.push(Number(attr(found[0], "r")));
  const hiddenCols = [];
  for (const found of xml.matchAll(/<(?:\w+:)?col\b[^>]*>/g)) {
    if (!/\shidden="(1|true)"/.test(found[0])) continue;
    for (let at = Number(attr(found[0], "min")); at <= Math.min(Number(attr(found[0], "max")), 200); at += 1) hiddenCols.push(at);
  }
  const pane = /<(?:\w+:)?pane\b[^>]*>/.exec(xml)?.[0];
  const freeze = pane && ["frozen", "frozenSplit"].includes(attr(pane, "state")) ? { rows: Number(attr(pane, "ySplit") ?? 0), cols: Number(attr(pane, "xSplit") ?? 0) } : undefined;
  const numbers = new Map();
  for (const found of xml.matchAll(/<c\b([^>]*?)>(?:<f\b[^>]*?(?:\/>|>[^<]*<\/f>))?<v>([^<]*)<\/v>/g)) if (attr(found[1], "t") === undefined) numbers.set(attr(found[1], "r"), Number(found[2]));
  return { merges, hiddenRows, hiddenCols, freeze, numbers };
}

const addressOk = (address) => /^[A-Z]{1,3}[1-9][0-9]{0,6}$/.test(address);
const rangeOk = (range) => range.split(":").every(addressOk);

// ---------- 1. the samples are what index.mjs says, and each is one sentence ----------
function samplesCheck() {
  const onDisk = walk(SAMPLES_DIR).sort();
  expect(JSON.stringify(onDisk) === JSON.stringify(SAMPLES.map((sample) => sample.file).sort()), `samples/ holds exactly the files the index lists (extra: ${onDisk.filter((name) => !SAMPLES.some((sample) => sample.file === name))}; missing: ${SAMPLES.map((sample) => sample.file).filter((name) => !onDisk.includes(name))})`);
  const outcomes = new Set(["ok", "encrypted", "xls", "xlsb", "corrupt", "empty", "text", "html", "not-a-workbook"]);
  for (const sample of SAMPLES) {
    const committed = fs.existsSync(path.join(SAMPLES_DIR, ...sample.file.split("/"))) ? readSample(sample) : null;
    expect(committed !== null && sample.same(sample.make(), committed), `${sample.file} is not what its make() says (node tests/fixtures/xlsx/index.mjs --write)`);
    expect(sample.note.length > 30 && /[.)]$/.test(sample.note), `${sample.file} has a sentence of what it tests`);
    expect(outcomes.has(sample.outcome), `${sample.file} has an outcome`);
    expect(sample.traits.length > 0 && sample.traits.every((trait) => trait in TRAITS), `${sample.file}'s traits are all in TRAITS`);
    expect(sample.make().equals(sample.make()) || sample.traits.includes("zip"), `${sample.file}: make() is deterministic`);
  }
  expect(new Set(SAMPLES.map((sample) => sample.file)).size === SAMPLES.length, "no sample is listed twice");
  const readme = fs.readFileSync(path.join(XLSX_DIR, "README.md"), "utf8");
  expect(readme === readmeWithTable(readme), "README.md's table is what index.mjs says (node tests/fixtures/xlsx/index.mjs --readme)");
  for (const sample of SAMPLES) expect(readme.includes(`\`${sample.file}\``), `README.md names ${sample.file}`);
  const attributes = fs.readFileSync(path.join(projectRoot, ".gitattributes"), "utf8");
  for (const folder of ["samples", "excel"]) expect(new RegExp(`^tests/fixtures/xlsx/${folder}/\\*\\* binary$`, "m").test(attributes), `.gitattributes says binary for ${folder}/`);
  expect(/^tests\/fixtures\/xlsx\/answers\/\*\* text eol=lf$/m.test(attributes), ".gitattributes says LF for answers/");
  return SAMPLES.length;
}

// ---------- 2. what each sample is: the shape its sentence promises ----------
function shapesCheck() {
  const zipOf = (id) => readZip(readSample(id));
  const part = (id, name) => zipOf(id).find((entry) => entry.name === name)?.data;
  const text = (id, name) => part(id, name)?.toString("utf8") ?? "";
  for (const sample of SAMPLES.filter((each) => each.outcome === "ok")) {
    let entries = null;
    try {
      entries = zipOf(sample.file);
    } catch (error) {
      expect(false, `${sample.file} reads as a zip: ${error.message}`);
      continue;
    }
    expect(entries.some((entry) => entry.name === "[Content_Types].xml") && entries.some((entry) => /^xl\/workbook\.xml$/i.test(entry.name)), `${sample.file} has [Content_Types].xml and xl/workbook.xml`);
    for (const entry of entries.filter((each) => /\.(xml|rels)$/.test(each.name) && each.data.length < 2_000_000)) {
      try {
        new JSDOM(entry.data.toString("utf8").replace(/^\uFEFF/, ""), { contentType: "text/xml" });
      } catch (error) {
        expect(false, `${sample.file}: ${entry.name} is not well-formed XML (${String(error.message).split("\n")[0]})`);
      }
    }
  }
  expect(readSample("empty.xlsx").length === 0, "empty.xlsx has no bytes");
  expect(!OLE.equals(readSample("text-renamed.xlsx").subarray(0, 8)) && readSample("text-renamed.xlsx").readUInt32LE(0) !== 0x04034b50 && readSample("text-renamed.xlsx").toString("utf8").includes("\t") && !readSample("text-renamed.xlsx").toString("utf8").includes("\uFFFD"), "text-renamed.xlsx is tab-separated UTF-8 text");
  expect(/<html[^>]*urn:schemas-microsoft-com:office:excel/.test(readSample("html-renamed.xlsx").toString("utf8")) && readSample("html-renamed.xlsx").toString("utf8").includes("<table>"), "html-renamed.xlsx is an Excel-style HTML table");
  for (const id of ["ole-workbook.xlsx", "ole-encrypted.xlsx"]) expect(OLE.equals(readSample(id).subarray(0, 8)) && readSample(id).length % 512 === 0, `${id} is an OLE compound file of whole sectors`);
  expect(readSample("ole-workbook.xlsx").includes(utf16("Workbook")) && !readSample("ole-workbook.xlsx").includes(utf16("EncryptedPackage")), "ole-workbook.xlsx has a Workbook stream and no EncryptedPackage");
  expect(readSample("ole-encrypted.xlsx").includes(utf16("EncryptionInfo")) && readSample("ole-encrypted.xlsx").includes(utf16("EncryptedPackage")), "ole-encrypted.xlsx has EncryptionInfo and EncryptedPackage streams");
  const small = oleFile([{ name: "A", data: Buffer.from("x") }]);
  expect(OLE.equals(small.subarray(0, 8)) && small.readUInt16LE(30) === 9 && small.length >= 1024, "oleFile writes a compound file header (512-byte sectors)");
  for (const id of ["lock/~$report.xlsx", "lock/.~report.xlsx"]) expect(readSample(id).length === 165 && readSample(id).readUInt32LE(0) !== 0x04034b50, `${id} is 165 bytes and not a zip`);
  expect(readSample("lock/~$report.xlsx").equals(readSample("lock/.~report.xlsx")), "the two owner files are the same bytes");
  expect(!readSample("lock/~$report.xlsx").includes(Buffer.from(os.userInfo().username)) || os.userInfo().username.length < 3, "the owner files carry no real name");
  expect(zipOf("binary-workbook.xlsx").some((entry) => entry.name === "xl/workbook.bin") && !zipOf("binary-workbook.xlsx").some((entry) => entry.name === "xl/workbook.xml"), "binary-workbook.xlsx holds xl/workbook.bin and no workbook.xml");
  expect(text("macro-stub.xlsm", "[Content_Types].xml").includes("macroEnabled.main+xml") && part("macro-stub.xlsm", "xl/vbaProject.bin")?.includes("GALLERY-TEST-MARKER") && text("macro-stub.xlsm", "xl/_rels/workbook.xml.rels").includes("vbaProject"), "macro-stub.xlsm: macro-enabled main type, a vbaProject part and its relationship");
  expect(text("external-links.xlsx", "xl/_rels/workbook.xml.rels").includes('TargetMode="External"') && text("external-links.xlsx", "xl/externalLinks/_rels/externalLink1.xml.rels").includes("other-book.xlsx") && text("external-links.xlsx", "xl/connections.xml").includes("example.invalid"), "external-links.xlsx: an external target, an external link and a connection, none of them real");
  expect(text("doctype-entities.xlsx", "xl/worksheets/sheet1.xml").includes("<!DOCTYPE") && text("doctype-entities.xlsx", "xl/worksheets/sheet1.xml").includes("<!ENTITY"), "doctype-entities.xlsx declares entities");
  expect(text("strict-ooxml.xlsx", "xl/workbook.xml").includes("purl.oclc.org") && text("strict-ooxml.xlsx", "xl/worksheets/sheet1.xml").includes("purl.oclc.org"), "strict-ooxml.xlsx uses the strict namespaces");
  expect(/<x:c\b/.test(text("prefixed-elements.xlsx", "xl/worksheets/sheet1.xml")) && !/\sxmlns="/.test(text("prefixed-elements.xlsx", "xl/worksheets/sheet1.xml")), "prefixed-elements.xlsx has x:c and no default namespace");
  expect(!/<row\b[^>]*\sr=/.test(text("no-r-attrs.xlsx", "xl/worksheets/sheet1.xml").split("</row>")[0]) && /<row r="4"/.test(text("no-r-attrs.xlsx", "xl/worksheets/sheet1.xml")), "no-r-attrs.xlsx: rows with no r, then one that says 4");
  expect(text("iso-dates.xlsx", "xl/worksheets/sheet1.xml").includes('t="d"'), "iso-dates.xlsx has t=\"d\" cells");
  expect(text("inline-strings.xlsx", "xl/worksheets/sheet1.xml").includes('t="inlineStr"') && !zipOf("inline-strings.xlsx").some((entry) => /sharedStrings/.test(entry.name)), "inline-strings.xlsx has no sharedStrings part");
  expect(/fullCalcOnLoad="1"/.test(text("formulas-openpyxl.xlsx", "xl/workbook.xml")) && /<c r="C1"><f>SUM\(A1:B1\)<\/f><v><\/v><\/c>/.test(text("formulas-openpyxl.xlsx", "xl/worksheets/sheet1.xml")) && !/<c r="C2"><f>A2\*B2<\/f><v>/.test(text("formulas-openpyxl.xlsx", "xl/worksheets/sheet1.xml")), "formulas-openpyxl.xlsx: no cached result, fullCalcOnLoad");
  expect(/fullCalcOnLoad="1"/.test(text("formulas-xlsxwriter.xlsx", "xl/workbook.xml")) && /<f>SUM\(A1:B1\)<\/f><v>0<\/v>/.test(text("formulas-xlsxwriter.xlsx", "xl/worksheets/sheet1.xml")), "formulas-xlsxwriter.xlsx: cached 0 and fullCalcOnLoad");
  expect(!/fullCalcOnLoad/.test(text("formulas-no-cache.xlsx", "xl/workbook.xml")) && /<c r="C1"><f>SUM\(A1:B1\)<\/f><\/c>/.test(text("formulas-no-cache.xlsx", "xl/worksheets/sheet1.xml")), "formulas-no-cache.xlsx: no <v> and no full calculation");
  expect(/<rPh\b/.test(text("rich-text-phonetic.xlsx", "xl/sharedStrings.xml")) && text("rich-text-phonetic.xlsx", "xl/sharedStrings.xml").includes("_x000D_") && text("rich-text-phonetic.xlsx", "xl/sharedStrings.xml").includes("_x005F_"), "rich-text-phonetic.xlsx: phonetic runs and escapes");
  expect(text("absolute-targets.xlsx", "xl/_rels/workbook.xml.rels").includes('Target="/xl/worksheets/sheet1.xml"') && text("absolute-targets.xlsx", "_rels/.rels").includes('Target="/xl/workbook.xml"'), "absolute-targets.xlsx: absolute relationship targets");
  expect(zipOf("part-name-case.xlsx").some((entry) => entry.name === "xl/worksheets/Sheet1.xml") && text("part-name-case.xlsx", "xl/_rels/workbook.xml.rels").includes("../xl/worksheets/sheet1.xml"), "part-name-case.xlsx: the part's case and its target differ");
  expect(zipOf("bom-parts.xlsx").filter((entry) => /\.(xml|rels)$/.test(entry.name)).every((entry) => entry.data[0] === 0xef && entry.data[1] === 0xbb && entry.data[2] === 0xbf), "bom-parts.xlsx: every XML part starts with a byte-order mark");
  expect(/A1:XFD1048576/.test(text("sparse-corners.xlsx", "xl/worksheets/sheet1.xml")) && /<row r="1048576">/.test(text("sparse-corners.xlsx", "xl/worksheets/sheet1.xml")) && (text("sparse-corners.xlsx", "xl/worksheets/sheet1.xml").match(/<c /g) ?? []).length === 2, "sparse-corners.xlsx: two cells and the whole sheet's dimension");
  expect((text("many-merges.xlsx", "xl/worksheets/sheet1.xml").match(/<mergeCell /g) ?? []).length === 5000, "many-merges.xlsx: 5,000 merged areas");
  expect(/<row r="3">[\s\S]*<row r="1">[\s\S]*<row r="2">/.test(text("unordered-rows.xlsx", "xl/worksheets/sheet1.xml")) && text("unordered-rows.xlsx", "xl/worksheets/sheet1.xml").indexOf('r="C1"') < text("unordered-rows.xlsx", "xl/worksheets/sheet1.xml").indexOf('r="A1"'), "unordered-rows.xlsx: rows and cells out of order");
  expect(/state="frozen"/.test(text("views-and-columns.xlsx", "xl/worksheets/sheet1.xml")) && /state="split"/.test(text("views-and-columns.xlsx", "xl/worksheets/sheet2.xml")) && /<col min="5" max="16384"/.test(text("views-and-columns.xlsx", "xl/worksheets/sheet1.xml")), "views-and-columns.xlsx: a frozen pane, a split pane, a column style to the last column");
  expect(zipOf("chart-and-dialog-sheets.xlsx").some((entry) => entry.name.startsWith("xl/chartsheets/")) && zipOf("chart-and-dialog-sheets.xlsx").some((entry) => entry.name.startsWith("xl/dialogsheets/")), "chart-and-dialog-sheets.xlsx has a chart sheet and a dialog sheet");
  expect(text("shared-and-array-formulas.xlsx", "xl/worksheets/sheet1.xml").includes('t="shared" ref="C2:C4"') && text("shared-and-array-formulas.xlsx", "xl/worksheets/sheet1.xml").includes('t="array" ref="E2:E3"'), "shared-and-array-formulas.xlsx: a shared and an array formula");
  expect(text("shared-string-past-the-table.xlsx", "xl/worksheets/sheet1.xml").includes("<v>99</v>") && text("shared-string-past-the-table.xlsx", "xl/sharedStrings.xml").includes('count="4294967295"'), "shared-string-past-the-table.xlsx: index 99 and a count that lies");
  expect((text("builtin-formats.xlsx", "xl/styles.xml").match(/<xf numFmtId=/g) ?? []).length === 60 && !/<numFmts/.test(text("builtin-formats.xlsx", "xl/styles.xml")), "builtin-formats.xlsx: 59 xfs of built-in ids and no <numFmts>");
  expect(/date1904="1"/.test(text("date1904-synthetic.xlsx", "xl/workbook.xml")), "date1904-synthetic.xlsx says date1904");
  expect(/t="e"><v>#SPILL!/.test(text("error-values.xlsx", "xl/worksheets/sheet1.xml")) && /t="e"><v>#CALC!/.test(text("error-values.xlsx", "xl/worksheets/sheet1.xml")), "error-values.xlsx holds #SPILL! and #CALC! as the file writes them");
  // the zip that lies, and the cut one
  const liar = readSample("zip-liar.xlsx");
  const end = liar.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = liar.readUInt32LE(end + 16);
  let declared = null;
  let packed = null;
  let local = null;
  for (let index = 0; index < liar.readUInt16LE(end + 10); index += 1) {
    const nameLength = liar.readUInt16LE(at + 28);
    if (liar.toString("utf8", at + 46, at + 46 + nameLength) === "xl/worksheets/sheet1.xml") ({ declared, packed, local } = { declared: liar.readUInt32LE(at + 24), packed: liar.readUInt32LE(at + 20), local: liar.readUInt32LE(at + 42) });
    at += 46 + nameLength + liar.readUInt16LE(at + 30) + liar.readUInt16LE(at + 32);
  }
  const data = local + 30 + liar.readUInt16LE(local + 26) + liar.readUInt16LE(local + 28);
  expect(declared === 1024 && zlib.inflateRawSync(liar.subarray(data, data + packed)).length === 16 * 1024 * 1024 && liar.length < 64 * 1024, "zip-liar.xlsx says 1,024 bytes, inflates to 16 MiB and is itself small");
  expect(!liar.subarray(0, 4).equals(Buffer.alloc(4)), "zip-liar.xlsx is a zip");
  expect((() => { try { readZip(readSample("truncated.xlsx")); return false; } catch { return true; } })(), "truncated.xlsx does not read as a zip");
  expect(readSample("truncated.xlsx").readUInt32LE(0) === 0x04034b50, "truncated.xlsx starts like a zip");
  return "shapes";
}

// ---------- 3. the workbooks Excel wrote, Excel's answers about them, and the two agree ----------
function excelCheck() {
  const specNames = WORKBOOKS.map((spec) => spec.file);
  const expectedFiles = [...specNames, ...COPIES.map((copy) => copy.to)].sort();
  expect(JSON.stringify(excelFiles()) === JSON.stringify(expectedFiles), `excel/ holds exactly the workbooks excel-specs.mjs lists and the copies (${JSON.stringify(excelFiles())})`);
  const answered = WORKBOOKS.filter((spec) => spec.answer).map((spec) => spec.file).sort();
  const answerFiles = (folder) => (fs.existsSync(path.join(ANSWERS_DIR, folder)) ? fs.readdirSync(path.join(ANSWERS_DIR, folder)).map((name) => name.replace(/\.json$/, "")).sort() : []);
  expect(JSON.stringify(answerFiles("excel")) === JSON.stringify(answered), `answers/excel/ has an answer for each workbook that has one (${JSON.stringify(answerFiles("excel"))})`);
  expect(JSON.stringify(answerFiles("samples")) === JSON.stringify(samplesWith("excel").map((sample) => sample.file).sort()), "answers/samples/ has an answer for each sample Excel was made to open");
  expect(!fs.existsSync(path.join(ANSWERS_DIR, "excel", "encrypted.xlsx.json")), "the encrypted workbook has no answer (nothing can be read of it)");
  const bytes = (name) => fs.readFileSync(path.join(EXCEL_DIR, name));
  expect(bytes("legacy.xls").equals(bytes("legacy-renamed.xlsx")) && bytes("binary.xlsb").equals(bytes("binary-renamed.xlsx")), "the renamed copies are the files they copy");
  for (const name of ["legacy.xls", "encrypted.xlsx"]) expect(OLE.equals(bytes(name).subarray(0, 8)), `${name} is an OLE compound file`);
  expect(bytes("legacy.xls").includes(utf16("Workbook")) && bytes("encrypted.xlsx").includes(utf16("EncryptedPackage")) && bytes("encrypted.xlsx").includes(utf16("EncryptionInfo")), "legacy.xls has a Workbook stream; encrypted.xlsx an EncryptedPackage and an EncryptionInfo");
  expect(readZip(bytes("binary.xlsb")).some((entry) => entry.name === "xl/workbook.bin") && !readZip(bytes("binary.xlsb")).some((entry) => entry.name === "xl/workbook.xml"), "binary.xlsb is a zip with xl/workbook.bin");
  expect(readZip(bytes("macro.xlsm")).some((entry) => entry.name === "[Content_Types].xml") && readZip(bytes("macro.xlsm")).find((entry) => entry.name === "[Content_Types].xml").data.toString("utf8").includes("macroEnabled"), "macro.xlsm has the macro-enabled content type");

  let checked = 0;
  for (const name of answered) {
    const answer = answerOf(`excel/${name}`);
    expect(answer?.file === `excel/${name}` && answer.excel?.locale && Array.isArray(answer.sheets) && answer.sheets.length > 0, `answers/excel/${name}.json has its shape`);
    const sheetNames = answer.sheets.map((sheet) => sheet.name);
    expect(new Set(sheetNames).size === sheetNames.length, `${name}: sheet names are unique in the answer`);
    for (const [position, sheet] of answer.sheets.entries()) {
      expect(sheet.index === position + 1 && [-1, 0, 2].includes(sheet.state) && rangeOk(sheet.used), `${name}/${sheet.name}: index, state and used range are well-formed`);
      const seen = new Set();
      for (const cell of sheet.cells) {
        expect(addressOk(cell.a) && !seen.has(cell.a), `${name}/${sheet.name}: ${cell.a} is an address and is told once`);
        seen.add(cell.a);
        expect(["number", "string", "boolean", "error", "empty"].includes(cell.t) && typeof cell.text === "string" && typeof cell.nf === "string", `${name}/${sheet.name}!${cell.a} has a type, a text and a format`);
        expect(!/^#+$/.test(cell.text), `${name}/${sheet.name}!${cell.a} shows ${cell.text}: a column too narrow for it`);
        if (cell.t === "error") expect(/^#[A-Z/0-9_?!]+$/.test(cell.fileText ?? "") && (cell.text === cell.fileText || cell.known), `${name}/${sheet.name}!${cell.a}: an error with the file's own spelling, and a note when Excel says it another way`);
        if (cell.t === "number") expect(Number.isFinite(cell.v), `${name}/${sheet.name}!${cell.a} is a finite number`);
      }
      for (const merge of sheet.merges) expect(/^[A-Z]+\d+:[A-Z]+\d+$/.test(merge), `${name}/${sheet.name}: ${merge} is a range`);
    }
  }

  // the answer and the file say the same of everything a zip workbook writes in clear
  const checkAgainstFile = (label, entries, answer) => {
    const book = workbookOf(entries);
    expect(JSON.stringify(book.sheets.map((sheet) => [sheet.name, sheet.state])) === JSON.stringify(answer.sheets.map((sheet) => [sheet.name, sheet.state])), `${label}: the sheets, their order and states are the file's`);
    expect(book.sheets[book.active]?.name === answer.activeSheet, `${label}: the active sheet is the file's (${book.sheets[book.active]?.name} / ${answer.activeSheet})`);
    expect(book.date1904 === answer.date1904, `${label}: the date system is the file's`);
    for (const sheet of answer.sheets) {
      const mine = book.sheets.find((each) => each.name === sheet.name);
      if (!mine) {
        expect(false, `${label}: the file has no sheet called ${sheet.name} (it has ${book.sheets.map((each) => each.name)})`);
        continue;
      }
      const xml = book.get(mine.part);
      const facts = sheetFacts(xml);
      expect(JSON.stringify([...facts.merges].sort()) === JSON.stringify([...sheet.merges].sort()), `${label}/${sheet.name}: the merged areas are the file's (${[...facts.merges]} / ${sheet.merges})`);
      const lastRow = Number(/(\d+)$/.exec(sheet.used)?.[1] ?? 0);
      expect(JSON.stringify(facts.hiddenRows.filter((row) => row <= lastRow).sort((a, b) => a - b)) === JSON.stringify(sheet.hiddenRows), `${label}/${sheet.name}: the hidden rows are the file's (${facts.hiddenRows} / ${sheet.hiddenRows})`);
      const lastColumn = sheet.colWidths.length || 0;
      expect(JSON.stringify(facts.hiddenCols.filter((column) => column <= lastColumn).sort((a, b) => a - b)) === JSON.stringify(sheet.hiddenCols), `${label}/${sheet.name}: the hidden columns are the file's (${facts.hiddenCols} / ${sheet.hiddenCols})`);
      expect(JSON.stringify(facts.freeze) === JSON.stringify(sheet.freeze), `${label}/${sheet.name}: the frozen pane is the file's (${JSON.stringify(facts.freeze)} / ${JSON.stringify(sheet.freeze)})`);
      for (const cell of sheet.cells) {
        if (cell.t !== "number" || !facts.numbers.has(cell.a)) continue;
        const written = facts.numbers.get(cell.a);
        expect(Math.abs(written - cell.v) <= 1e-9 * Math.max(1, Math.abs(cell.v)), `${label}/${sheet.name}!${cell.a}: the number is the file's (${written} / ${cell.v})`);
        checked += 1;
      }
    }
  };
  for (const name of answered.filter((each) => /\.(xlsx|xlsm)$/.test(each))) checkAgainstFile(`excel/${name}`, readZip(bytes(name)), answerOf(`excel/${name}`));
  for (const sample of samplesWith("excel")) checkAgainstFile(`samples/${sample.file}`, readZip(readSample(sample)), answerOf(`samples/${sample.file}`));

  // what each sample says is certain by construction is what Excel says
  let said = 0;
  for (const sample of samplesWith("excel")) {
    const answer = answerOf(`samples/${sample.file}`);
    expect(JSON.stringify(sample.expect.sheets) === JSON.stringify(answer.sheets.map((sheet) => sheet.name)), `${sample.file}: the sheets it expects are Excel's`);
    for (const [reference, text] of Object.entries(sample.expect.cells ?? {})) {
      const [sheetName, address] = reference.split("!");
      const cell = answer.sheets.find((sheet) => sheet.name === sheetName)?.cells.find((each) => each.a === address);
      expect(cell?.text === text, `${sample.file} ${reference}: it expects ${JSON.stringify(text)}, Excel says ${JSON.stringify(cell?.text)}`);
      said += 1;
    }
  }

  // a few things that make the corpus worth having
  const basic = answerOf("excel/zh-basic.xlsx");
  expect(basic.sheets.length === 5 && JSON.stringify(basic.sheets.map((sheet) => sheet.state)) === "[-1,-1,-1,0,2]" && basic.activeSheet === "销售", "zh-basic.xlsx: five sheets, one hidden, one very hidden, the second active");
  const sales = basic.sheets.find((sheet) => sheet.name === "销售");
  expect(sales.cells.filter((cell) => cell.text.includes("华东")).length === 12, "zh-basic.xlsx: twelve cells say 华东 (what a search must find)");
  const frozen = answerOf("excel/merges-hidden-frozen.xlsx").sheets[0];
  expect(JSON.stringify(frozen.freeze) === '{"rows":2,"cols":1}' && frozen.merges.length === 5 && frozen.hiddenRows.length === 3 && frozen.hiddenCols.length === 1, "merges-hidden-frozen.xlsx: two rows and a column frozen, five merges, three hidden rows, one hidden column");
  const formulas = answerOf("excel/formulas.xlsx");
  const formulaCells = formulas.sheets.flatMap((sheet) => sheet.cells.filter((cell) => cell.f));
  expect(formulaCells.some((cell) => cell.array) && formulaCells.some((cell) => cell.spill) && formulaCells.some((cell) => /\[other-book\.xlsx\]/.test(cell.f)) && formulaCells.filter((cell) => cell.t === "error").length >= 8, "formulas.xlsx: array, spill, external link and at least eight errors");
  expect(formulaCells.every((cell) => !/[A-Za-z]:\\/.test(cell.f)), "formulas.xlsx: no drive path in a formula");
  expect(answerOf("excel/date1904.xlsx").date1904 === true && answerOf("excel/date1904.xlsx").sheets[0].cells.some((cell) => cell.text === "1904/1/1"), "date1904.xlsx: the 1904 system, serial 0 is 1904/1/1");
  expect(answerOf("excel/scroll-long.xlsx").sheets[0].cells.length > 1500, "scroll-long.xlsx: a long sheet");
  expect(Object.keys(answerOf("excel/sparse-corners.xlsx")).length > 0 && answerOf("excel/sparse-corners.xlsx").sheets[0].cells.some((cell) => cell.a === "XFD1048576"), "sparse-corners.xlsx: a cell at the last corner");
  expect(["旧版", "旧版隐藏"].every((sheetName, position) => answerOf("excel/legacy.xls").sheets[position]?.name === sheetName && answerOf("excel/binary.xlsb").sheets[position]?.name === sheetName), "legacy.xls and binary.xlsb: two sheets, their names");
  expect(answerOf("excel/macro.xlsm").sheets.length === 1, "macro.xlsm has an answer");
  expect(answerOf("samples/builtin-formats.xlsx").sheets[0].cells.filter((cell) => cell.a.startsWith("B")).length === 59, "builtin-formats.xlsx: Excel's text for each of the 59 ids");
  return `${checked} numbers of the answers found in their files, ${said} things the samples say found in Excel's answers`;
}

// ---------- 4. nothing of a person or a machine is in any of it ----------
function privacyCheck() {
  const ordinary = new Set(["gallery", "excel", "office", "sheet", "workbook", "admin", "administrator", "user", "users", "test", "tester", "runner", "build", "builder", "ubuntu", "docker", "github", "actions", "localhost", "default"]);
  const names = [os.userInfo().username, os.hostname().split(".")[0]].filter((name) => name && name.length >= 5 && !ordinary.has(name.toLowerCase()));
  let files = 0;
  for (const folder of [SAMPLES_DIR, EXCEL_DIR]) {
    for (const file of walk(folder)) {
      const found = leaks(fs.readFileSync(path.join(folder, ...file.split("/"))), names);
      expect(found.length === 0, `${path.basename(folder)}/${file}: ${found.join("; ")}`);
      files += 1;
    }
  }
  for (const file of walk(ANSWERS_DIR)) {
    const raw = fs.readFileSync(path.join(ANSWERS_DIR, ...file.split("/")), "utf8");
    const found = leaks(Buffer.from(raw, "utf8"), names);
    expect(found.length === 0 && !raw.includes("absPath"), `answers/${file}: ${found.join("; ")}`);
    expect(!/\r/.test(raw) && raw.charCodeAt(0) !== 0xfeff, `answers/${file} has LF line ends and no byte-order mark`);
    files += 1;
  }
  // every workbook says Gallery wrote it, on one fixed day
  for (const file of walk(EXCEL_DIR).filter((name) => /\.(xlsx|xlsm)$/.test(name) && !/^(legacy|encrypted)/.test(name))) {
    const core = readZip(fs.readFileSync(path.join(EXCEL_DIR, file))).find((entry) => entry.name === "docProps/core.xml")?.data.toString("utf8") ?? "";
    expect(/<dc:creator>Gallery<\/dc:creator>/.test(core) && /<cp:lastModifiedBy>Gallery<\/cp:lastModifiedBy>/.test(core) && /2026-12-15T00:00:00Z/.test(core), `excel/${file}: Gallery, one fixed day`);
  }
  return `${files} files with no name, drive path or absPath in them`;
}

// ---------- 5. the scrubber, the zip writers and the generator ----------
async function toolsCheck() {
  // planted: a workbook with an author, a last editor, a saved-from path, custom properties, a drive path in a formula's link
  const { zipBuffer } = await import("../fixtures/xlsx/zipwrite.mjs");
  const { book } = await import("../fixtures/xlsx/book.mjs");
  const parts = book({ sheets: [{ name: "Sheet1", xml: '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>' }] });
  const dirty = parts.map((part) =>
    part.name === "docProps/core.xml"
      ? { ...part, data: '<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Jane Roe</dc:creator><cp:lastModifiedBy>Jane Roe</cp:lastModifiedBy></cp:coreProperties>' }
      : part.name === "xl/workbook.xml"
        ? { ...part, data: part.data.replace("<bookViews>", '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="x15"><x15ac:absPath xmlns:x15ac="http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac" url="C:/Users/me/Documents/"/></mc:Choice></mc:AlternateContent><bookViews>') }
        : part,
  );
  dirty.push({ name: "docProps/custom.xml", data: "<Properties><property name=\"owner\">Jane Roe</property></Properties>" });
  dirty.push({ name: "xl/note.txt", data: "saved from D:/work/SampleRepo/q4.xlsx by Jane Roe" });
  const before = zipBuffer(dirty);
  const found = leaks(before, ["Jane Roe"]);
  for (const what of ["a name", "absPath", "custom properties", "a drive path", "dc:creator"]) expect(found.some((line) => line.includes(what.replace("dc:creator", "creator")) || line.includes(what)), `the leak check sees ${what} in a planted workbook (${found.join(" | ")})`);
  const after = scrub(before, ["Jane Roe"]);
  expect(leaks(after, ["Jane Roe"]).length === 0, `scrub leaves nothing planted (${leaks(after, ["Jane Roe"]).join(" | ")})`);
  expect(readZip(after).length === dirty.length - 1 && readZip(after).every((entry) => entry.name !== "docProps/custom.xml"), "scrub takes docProps/custom.xml out and nothing else");
  expect(scrub(after, ["Jane Roe"]).equals(after), "scrub is idempotent");
  const binary = Buffer.concat([Buffer.from("xx"), Buffer.from("Jane Roe"), Buffer.from([0]), Buffer.from("C:/Users/me/a.xlsx"), utf16("Jane Roe"), Buffer.alloc(40, 0x61)]);
  const cleanBinary = scrub(binary, ["Jane Roe"]);
  expect(cleanBinary.length === binary.length && leaks(cleanBinary, ["Jane Roe"]).length === 0, "scrub of a binary file keeps its length and takes the name, the user folder and the drive path out");
  expect(leaks(Buffer.from("see http://example.com/a and https://example.org/b"), []).length === 0, "a URL is not a drive path");

  // the streaming zip writer: read back, with its CRCs
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xlsx-fixtures-"));
  try {
    const target = path.join(directory, "stream.zip");
    const writer = new ZipFileWriter(target);
    await writer.add("a.txt", ["hello ", "world"]);
    await writer.add("empty.txt", []);
    await writer.add("big.txt", (async function* () { for (let at = 0; at < 50; at += 1) yield Buffer.alloc(100_000, 97 + (at % 3)); })());
    await writer.add("stored.bin", [Buffer.from([1, 2, 3])], { method: "store" });
    writer.finish();
    const entries = readZip(fs.readFileSync(target));
    expect(entries.map((entry) => entry.name).join() === "a.txt,empty.txt,big.txt,stored.bin" && entries[0].data.toString() === "hello world" && entries[1].data.length === 0 && entries[2].data.length === 5_000_000 && entries[3].data.equals(Buffer.from([1, 2, 3])), "ZipFileWriter writes entries the repo's reader reads back whole (deflated, empty, stored)");

    // the generator: every kind, small, readable, deterministic, sized as it says
    const sheetOf = (file) => readZip(fs.readFileSync(file)).find((entry) => entry.name === "xl/worksheets/sheet1.xml").data.toString("utf8");
    await writeGrid(path.join(directory, "grid.xlsx"), { rows: 40, cols: 12 });
    await writeGrid(path.join(directory, "grid2.xlsx"), { rows: 40, cols: 12 });
    const grid = readZip(fs.readFileSync(path.join(directory, "grid.xlsx")));
    expect(grid.length === readZip(fs.readFileSync(path.join(directory, "grid2.xlsx"))).length && grid.every((entry, position) => entry.data.equals(readZip(fs.readFileSync(path.join(directory, "grid2.xlsx")))[position].data)), "generate grid: the same arguments, the same entries");
    const gridSheet = sheetOf(path.join(directory, "grid.xlsx"));
    expect(gridSheet.includes('<dimension ref="A1:L40"/>') && (gridSheet.match(/<row /g) ?? []).length === 40 && (gridSheet.match(/<c /g) ?? []).length === 480 && /<c r="H40" t="inlineStr">/.test(gridSheet) && gridSheet.includes("<f>A40*2</f><v>80</v>"), "generate grid: 40 rows of 12 columns of every kind of cell, a formula with its cached result");
    expect(workbookOf(grid).sheets.length === 1 && grid.some((entry) => entry.name === "xl/sharedStrings.xml"), "generate grid: a workbook with a shared string table");
    await writeWide(path.join(directory, "wide.xlsx"), { rows: 2, cols: 16384 });
    expect(sheetOf(path.join(directory, "wide.xlsx")).includes('<c r="XFD2"><v>18383</v>') && columnName(16384) === "XFD" && columnName(27) === "AA" && columnName(702) === "ZZ" && columnName(703) === "AAA", "generate wide: a row to column XFD (columnName 16384 is XFD)");
    await writeStrings(path.join(directory, "strings.xlsx"), { strings: 300 });
    const strings = readZip(fs.readFileSync(path.join(directory, "strings.xlsx"))).find((entry) => entry.name === "xl/sharedStrings.xml").data.toString("utf8");
    expect((strings.match(/<si>/g) ?? []).length === 300 && strings.includes('uniqueCount="300"') && strings.endsWith("</sst>"), "generate strings: a table of the unique strings asked for");
    await writeMerges(path.join(directory, "merges.xlsx"), { merges: 70 });
    expect((sheetOf(path.join(directory, "merges.xlsx")).match(/<mergeCell /g) ?? []).length === 70, "generate merges: the merged areas asked for");
    writeSparse(path.join(directory, "sparse.xlsx"));
    expect(readSample("sparse-corners.xlsx").equals(fs.readFileSync(path.join(directory, "sparse.xlsx"))), "generate sparse: the sample's bytes");
    writeBomb(path.join(directory, "bomb.xlsx"), { mib: 2 });
    const bombBytes = fs.readFileSync(path.join(directory, "bomb.xlsx"));
    expect(bombBytes.length < 20_000 && bombBytes.includes(Buffer.from([0x00, 0x04, 0x00, 0x00])), "generate bomb: a small file whose sheet declares 1,024 bytes");
    expect((() => { try { writeBomb(path.join(directory, "x.xlsx"), { mib: 5000 }); return false; } catch { return true; } })(), "generate bomb: over 1,024 MiB is refused");
    expect(Object.keys(KINDS).join() === "grid,wide,strings,sparse,merges,bomb", `generate has the kinds the plan wants (${Object.keys(KINDS)})`);
    expect(path.resolve(defaultOutDir()).startsWith(path.resolve(os.tmpdir())), "generate writes under the system's temporary folder unless told another");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  return "scrub, the zip writer and the generator";
}

// ---------- 6. the edits of a workbook (the writer's cases) and Excel's answers about them; the formulas' answers ----------
const ANSWERS_OF_EDITS = path.join(EDIT_DIR, "answers");
const editAnswer = (name) => JSON.parse(fs.readFileSync(path.join(ANSWERS_OF_EDITS, `${name}.json`), "utf8"));
const cellsOf = (list) => new Map((list ?? []).map((cell) => [`${cell.sheet}!${cell.a}`, cell]));
const sheetCells = (answer) => cellsOf(answer.sheets?.flatMap((sheet) => sheet.cells.map((cell) => ({ ...cell, sheet: sheet.name }))));

// the functions a formula calls and the number of arguments each is given: a string, a quoted sheet name and an array are one piece
function callsOf(formula) {
  const calls = [];
  const stack = [];
  let name = "";
  for (let at = 0; at < formula.length; at += 1) {
    const c = formula[at];
    const top = stack[stack.length - 1];
    if (top && c !== " " && c !== ")") top.filled = true;
    if (c === '"' || c === "'") {
      for (at += 1; at < formula.length && !(formula[at] === c && formula[at + 1] !== c); at += 1) if (formula[at] === c) at += 1;
      name = "";
    } else if (c === "{") {
      at = formula.indexOf("}", at);
      name = "";
    } else if (c === "(") {
      stack.push({ name: name.toUpperCase(), commas: 0, filled: false });
      name = "";
    } else if (c === ")") {
      const done = stack.pop();
      if (done.name) calls.push({ name: done.name, given: done.filled || done.commas ? done.commas + 1 : 0 });
      name = "";
    } else if (c === ",") {
      if (top) top.commas += 1;
      name = "";
    } else name = /[A-Za-z0-9_.]/.test(c) ? name + c : "";
  }
  return calls;
}

function editsCheck() {
  const attributes = fs.readFileSync(path.join(projectRoot, ".gitattributes"), "utf8");
  expect(/^tests\/fixtures\/xlsx\/edit\/\*\.xlsx binary$/m.test(attributes) && /^tests\/fixtures\/xlsx\/edit\/answers\/\*\* text eol=lf$/m.test(attributes), ".gitattributes says binary for edit/*.xlsx and LF for edit/answers/");
  const answers = fs.readdirSync(ANSWERS_OF_EDITS).map((name) => name.replace(/\.json$/, "")).sort();
  expect(JSON.stringify(answers) === JSON.stringify([...EDITS.map((edit) => edit.name), "calculations", "formats", "functions", "more-functions", "rules", "spills", "typed", "written"].sort()), `edit/answers/ has one answer for each edit, the formulas' seven and the rules' (${answers.filter((name) => !EDITS.some((edit) => edit.name === name))} / ${EDITS.filter((edit) => !answers.includes(edit.name)).map((edit) => edit.name)})`);
  const names = [os.userInfo().username, os.hostname().split(".")[0]].filter((name) => name && name.length >= 5);
  for (const file of fs.readdirSync(EDIT_DIR).filter((name) => name.endsWith(".xlsx"))) {
    const found = leaks(fs.readFileSync(path.join(EDIT_DIR, file)), names);
    expect(found.length === 0, `edit/${file}: ${found.join("; ")}`);
  }
  for (const name of answers) {
    const raw = fs.readFileSync(path.join(ANSWERS_OF_EDITS, `${name}.json`), "utf8");
    const found = leaks(Buffer.from(raw, "utf8"), names);
    expect(found.length === 0 && !/\r/.test(raw), `edit/answers/${name}.json: LF, no name, no drive path ${found.join("; ")}`);
  }

  // every edit makes its file, well-formed but for the control's; Excel opens what the case says it opens
  for (const edit of EDITS) {
    const entries = readZip(editedBytes(edit));
    for (const entry of entries.filter((each) => /\.(xml|rels)$/.test(each.name))) {
      let well = true;
      try {
        new JSDOM(entry.data.toString("utf8").replace(/^\uFEFF/, ""), { contentType: "text/xml" });
      } catch {
        well = false;
      }
      expect(well || (edit.name === "42-broken-control" && entry.name === "xl/worksheets/sheet1.xml"), `${edit.name}: ${entry.name} is well-formed XML`);
    }
    if (!answers.includes(edit.name)) continue;
    const answer = editAnswer(edit.name);
    expect(answer.file === `edit/${edit.name}` && answer.opens === !edit.refused, `${edit.name}: Excel ${edit.refused ? "refuses" : "opens"} it (the answer says opens: ${answer.opens})`);
  }

  // what the writer is built on, said once so that an answer made again that says otherwise is seen
  const value = (name, ref, part) => (part ? cellsOf(editAnswer(name)[part]) : sheetCells(editAnswer(name))).get(ref)?.v;
  const H2 = "销售!H2";
  expect(value("00-same", H2) === 1075 && value("01-number-alone", H2) === 1075, "an old result is shown as it is");
  expect(value("06-wrong-result-calcid-1", H2) === 1315 && value("07-wrong-result-kept", H2) === 1, "calcId=1 has a wrong result put right; left as it was, it is shown");
  expect([undefined, ""].includes(value("08-manual-cleared", H2)) && value("08-manual-cleared", H2, "afterF9") === 1315, "a manual workbook's cleared result is blank until F9");
  expect([undefined, ""].includes(value("43-cleared-protected-view", H2)) && value("43-cleared-protected-view", H2, "afterEnableEditing") === 1315, "in protected view a cleared result is blank until editing is enabled");
  expect(value("49-wrong-result-protected-view", H2) === 1 && value("49-wrong-result-protected-view", H2, "afterEnableEditing") === 1315, "in protected view a wrong result shows until editing is enabled");
  for (const name of ["02-dependents-cleared", "04-cleared-calcid-1", "05-results-written-calcid-1", "06-wrong-result-calcid-1", "35-no-calcpr-cleared", "36-calcpr-inserted", "45-strict-cleared"]) {
    const cells = sheetCells(editAnswer(name));
    // the spill's further cells are not told of their own, and the two volatile formulas are cleared in these cases
    const other = Object.entries(RESULTS_OF_C2).filter(([ref, result]) => !/!(K[34]|R[56])$/.test(ref) && cells.get(ref)?.v !== result);
    expect(other.length === 0, `${name}: Excel has every result that depends on C2 (${other.map(([ref]) => ref)})`);
  }

  // the formulas' answers: a case for a case, and the table of functions takes every count of arguments Excel took
  const functions = editAnswer("functions");
  expect(functions.cases.length === CASES.length, `answers/functions.json answers every case (${functions.cases.length} of ${CASES.length})`);
  const table = JSON.parse(fs.readFileSync(path.join(projectRoot, "src", "formats", "xlsx", "formula", "names.json"), "utf8")).functions;
  let calls = 0;
  const kinds = new Set(["number", "string", "boolean", "error", "empty", "refused", "spill"]);
  functions.cases.forEach(([ref, group, formula, type], at) => {
    expect(ref === `B${at + 1}` && CASES[at]?.[0] === group && CASES[at]?.[1] === formula && kinds.has(type), `functions case ${at + 1}: ${formula} is the case's and has a kind`);
    if (type === "refused") return;
    for (const { name, given } of callsOf(formula.slice(1)).filter((call) => call.name !== "NOSUCH")) { // the cases of a name nobody knows
      const takes = table[name];
      expect(takes && given >= takes.min && given <= takes.max && (given - takes.min) % (takes.step ?? 1) === 0, `names.json: ${name} takes ${given} arguments (${formula}: ${JSON.stringify(takes)})`);
      calls += 1;
    }
  });
  expect(["XLOOKUP", "IFS", "IFNA", "TEXTJOIN", "CONCAT", "DAYS"].every((name) => table[name]?.prefix === "_xlfn.") && table.SUM.prefix === undefined && table.SORT.prefix === "_xlfn._xlws.", "names.json: the prefixes Excel writes");
  expect(["NOW", "TODAY", "RAND", "OFFSET", "INDIRECT"].every((name) => table[name]?.volatile) && !table.SUM.volatile && !table.IF.volatile, "names.json: the volatile functions, and not the others");
  const written = JSON.parse(fs.readFileSync(path.join(ANSWERS_OF_EDITS, "written.json"), "utf8"));
  expect(JSON.stringify(written.cases.map(([at, formula]) => [at, formula])) === JSON.stringify(Object.entries(WRITTEN).flatMap(([at, formulas]) => formulas.map((formula) => [at, formula]))), "answers/written.json answers every formula of written.mjs, in its order");
  return `${EDITS.length} edits and Excel's answers, ${CASES.length} formula cases (${calls} calls), ${Object.keys(table).length} functions`;
}

const samples = samplesCheck();
const shapes = shapesCheck();
const excel = excelCheck();
const privacy = privacyCheck();
const tools = await toolsCheck();
const edits = editsCheck();
assert.deepEqual(problems, [], problems.join("\n"));
console.log(`Checked the xlsx corpus: ${samples} samples as made, ${excelFiles().length} workbooks from Excel and their answers (${excel}); ${privacy}; ${tools}; ${edits}.`);

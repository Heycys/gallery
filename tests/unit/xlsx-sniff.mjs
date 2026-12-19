import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { oleNames, sniffText, sniffWorkbook } from "../../src/formats/xlsx/sniff.mjs";
import { bookJob } from "../../src/server/sheet-worker.mjs";
import { EXCEL_DIR, SAMPLES, SAMPLES_DIR, excelFiles } from "../fixtures/xlsx/index.mjs";
import { oleFile } from "../fixtures/xlsx/ole.mjs";

// What a file named a workbook is before it is read as one (src/formats/xlsx/sniff.mjs; docs/folders.md "Excel workbooks"), E1 of the
// xlsx-view work: a zip (a workbook, or a binary one, which its package says), an old .xls and a password-protected workbook under
// any name (two OLE files told apart by the streams of their directory), no bytes, text, a web page, anything else. Every file of the
// corpus, the same answer through the catalog's job (src/server/sheet-worker.mjs), files whose OLE directory is damaged or goes round
// in circles (bounded, never a hang), and text in the encodings people's files come in.

const ofBuffer = (buffer) => [(position, length) => buffer.subarray(Math.min(position, buffer.length), Math.min(position + length, buffer.length)), buffer.length];
const sniff = (buffer) => sniffWorkbook(...ofBuffer(buffer));

// ---------- the corpus ----------
const EXCEL_KIND = { "binary.xlsb": "zip", "binary-renamed.xlsx": "zip", "encrypted.xlsx": "encrypted", "legacy.xls": "xls", "legacy-renamed.xlsx": "xls" };
for (const name of excelFiles()) assert.equal(sniff(fs.readFileSync(path.join(EXCEL_DIR, name))), EXCEL_KIND[name] ?? "zip", `excel/${name}`);
const OUTCOME_KIND = { ok: "zip", corrupt: "zip", xlsb: "zip" };
for (const sample of SAMPLES) {
  const file = path.join(SAMPLES_DIR, ...sample.file.split("/"));
  assert.equal(sniff(fs.readFileSync(file)), OUTCOME_KIND[sample.outcome] ?? sample.outcome, `samples/${sample.file}`);
  const job = await bookJob({ file });
  if (OUTCOME_KIND[sample.outcome]) continue;
  assert.deepEqual([job.ok, job.problem], [false, sample.outcome], `samples/${sample.file} through the catalog's job`);
}
assert.deepEqual([(await bookJob({ file: path.join(EXCEL_DIR, "encrypted.xlsx") })).problem, (await bookJob({ file: path.join(EXCEL_DIR, "legacy-renamed.xlsx") })).problem, (await bookJob({ file: path.join(EXCEL_DIR, "binary-renamed.xlsx") })).problem], ["encrypted", "xls", "xlsb"], "Excel's own encrypted, old and binary workbooks under an .xlsx name");
assert.equal((await bookJob({ file: path.join(EXCEL_DIR, "no-such.xlsx") })).problem, "missing", "no such file");

// ---------- OLE files ----------
const stream = (name) => ({ name, data: Buffer.alloc(16) });
assert.deepEqual(oleNames(...ofBuffer(oleFile([stream("Workbook"), stream("\u0005SummaryInformation")]))), ["Root Entry", "Workbook", "\u0005SummaryInformation"], "the directory's names");
assert.equal(sniff(oleFile([stream("Book")])), "xls", "an Excel 5 workbook (Book)");
assert.equal(sniff(oleFile([stream("WORKBOOK")])), "xls", "any case");
assert.equal(sniff(oleFile([stream("WordDocument")])), "not-a-workbook", "a Word document");
assert.equal(sniff(oleFile([stream("EncryptedPackage"), stream("Workbook")])), "encrypted", "encrypted first");
{
  // the directory's chain in a circle, its first sector past the file, a FAT count past the file: bounded, read by the names
  const circle = oleFile([stream("Workbook"), stream("a"), stream("b"), stream("c"), stream("d"), stream("e")]);
  const fat = 512; // the FAT sector is the file's first
  circle.writeUInt32LE(1, fat + 4 * 2); // the directory's second sector points at its first
  assert.equal(sniff(circle), "xls", "a directory in a circle: read once");
  const past = oleFile([stream("Workbook")]);
  past.writeUInt32LE(0x7ffffff0, 48);
  assert.equal(sniff(past), "xls", "a directory past the file: the names in its first bytes");
  const counted = oleFile([stream("EncryptedPackage")]);
  counted.writeUInt32LE(0xfffffff0, 44);
  assert.equal(sniff(counted), "encrypted", "a FAT larger than the file: the names in its first bytes");
  const shifted = oleFile([stream("Workbook")]);
  shifted.writeUInt16LE(30, 30); // a sector of 2^30 bytes
  assert.equal(sniff(shifted), "xls", "a sector size that is none");
  const cut = oleFile([stream("Workbook")]).subarray(0, 300);
  assert.equal(sniff(cut), "not-a-workbook", "an OLE file cut in its header");
}

// ---------- text, a web page, anything else ----------
const utf8 = (text) => Buffer.from(text, "utf8");
assert.equal(sniffText(utf8("")), "empty");
for (const [text, kind] of [["姓名,数量\n苹果,3\n", "text"], ["﻿name\tqty\n", "text"], ["   \n<!DOCTYPE html><html>", "html"], ["﻿<html><body>", "html"], ["<table><tr><td>1</td></tr></table>", "html"], ['<?xml version="1.0"?>\n<?mso-application progid="Excel.Sheet"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">', "text"]]) {
  assert.equal(sniff(utf8(text)), kind, JSON.stringify(text.slice(0, 40)));
}
assert.equal(sniff(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("名称\t数量", "utf16le")])), "text", "UTF-16 with its mark (Excel's Unicode text)");
assert.equal(sniff(Buffer.from([0xd0, 0xd5, 0xc3, 0xfb, 0x2c, 0x31, 0x0a])), "text", "GBK text");
assert.equal(sniff(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0x01, 0x02])), "not-a-workbook", "bytes with a zero");
assert.equal(sniff(Buffer.from([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0])), "not-a-workbook", "an empty zip is no workbook");

console.log(`Checked what a workbook's file is before it is read: the corpus (${excelFiles().length} of Excel's, ${SAMPLES.length} samples), the same through the catalog's job; old, encrypted and other OLE files by their directory, one in a circle or past its file bounded; text in UTF-8, UTF-16 and GBK, a web page, an XML spreadsheet, no bytes, others.`);

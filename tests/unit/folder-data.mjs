import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { formatOf } from "../../src/formats/registry.mjs";
import { cellsOf, detectDialect, detectEncoding, dialectOf, recordsOf, view as csvView } from "../../src/formats/csv/index.mjs";
import { lineOf, view as jsonlView } from "../../src/formats/jsonl/index.mjs";
import { bigInteger, cellOf, compactOf, keysOf, parseJson, valuesOf } from "../../src/shared/json-tree.mjs";
import { createRowIndex, rule, walk } from "../../src/server/row-index.mjs";
import { passes, querySpec, sortOrder } from "../../src/server/folder-data.mjs";
import { fileColumn, fileOps, fileSortKey, fileValue } from "../../src/shared/grid/query.mjs";
import { valueOf } from "../../src/shared/grid/types.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";

// A local folder's CSV and JSONL (stage P7; docs/folders.md "CSV
// and JSONL"): the formats in the registry; RFC 4180 (a quoted delimiter, line break and quote; a quote closed early, one
// never closed; an empty last cell); records cut by quotes; the dialect (delimiter, quote, header) and the encoding
// detected; a JSON line read without losing a number's digits or a key written twice, a bad line's reason and place; the
// sparse row index (a checkpoint every so many rows, chunks split inside a quoted line break and a CRLF, UTF-16, a last
// line with no line ending, the file appended to); a window read from a checkpoint; sorting and filtering (numbers, an
// integer past 2^53, words as a person reads them, empty cells last; by a column's kind: 1,234.5, 60% and ¥12 numbers, a
// day however it is written, a status by its options' order, every filter of each kind). Then through a folder's runtime: the page with its
// first rows, windows, a sort and filters, the 文件格式 kept in meta.json, a bad line, a big integer and a duplicate key as
// they are, the file appended to and written anew, its history up to 2 MB, a sort and filters by the kinds chosen (sorted
// again when one changes); and the folder's fingerprint: sorting, filtering and choosing a dialect change not one byte of
// it. The 1 GB gate is folder-data-large.mjs.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-")));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const TOKEN = "e".repeat(32);

// ---------- the formats ----------
{
  for (const [name, id] of [["a.csv", "csv"], ["A.TSV", "csv"], ["log.jsonl", "jsonl"], ["x.NDJSON", "jsonl"], ["a.json", "json"], ["a.txt", "text"], ["a.xml", "code"], ["a.bin", null]]) assert.equal(formatOf(name)?.id ?? null, id, name);
  assert.equal(formatOf("a.csv").edit, false, "shown, never written");
  assert.equal(formatOf("a.jsonl").family, "table");
}

// ---------- RFC 4180 ----------
{
  const csv = (text, dialect = {}) => cellsOf(text, dialect);
  assert.deepEqual(csv('a,"b,c","d""e"'), { cells: ["a", "b,c", 'd"e'], loose: false }, "a quoted delimiter, a doubled quote");
  assert.deepEqual(csv('"多\r\n行",2').cells, ["多\r\n行", "2"], "a quoted line break kept");
  assert.deepEqual(csv("a,b,").cells, ["a", "b", ""], "a delimiter last: an empty cell after it");
  assert.deepEqual(csv(",").cells, ["", ""]);
  assert.deepEqual(csv("").cells, [""], "an empty record: one empty cell");
  assert.deepEqual(csv('"x"y,z'), { cells: ["xy", "z"], loose: true }, "words after a closing quote kept, the record loose");
  assert.deepEqual(csv('"never'), { cells: ["never"], loose: true }, "a quote never closed runs to the end");
  assert.deepEqual(csv('ab"c,d').cells, ['ab"c', "d"], "a quote inside an unquoted cell is a word");
  assert.deepEqual(csv(" \"a\",b").cells, [' "a"', "b"], "a space before a quote: the cell is not quoted (RFC 4180)");
  assert.deepEqual(csv("a\tb\t", { delimiter: "\t" }).cells, ["a", "b", ""]);
  assert.deepEqual(csv("'a;b';c", { delimiter: ";", quote: "'" }).cells, ["a;b", "c"]);
  assert.deepEqual(csv('"a,b",c', { quote: "" }).cells, ['"a', 'b"', "c"], "no quote: a quote is a word");

  const records = recordsOf('h1,h2\r\n"a\nb",2\r\nc,3');
  assert.deepEqual(records.map((record) => record.text), ["h1,h2", '"a\nb",2', "c,3"], "a line break inside quotes stays in its record; CRLF ends one");
  assert.deepEqual(recordsOf("a\nb\n").map((record) => record.text), ["a", "b"], "nothing after the last line ending is a record");
  assert.deepEqual(recordsOf("a\nb", { cut: true }).map((record) => record.text), ["a"], "a cut sample's last record left out");
  assert.deepEqual(recordsOf("a\rb\r", { eol: "\r" }).map((record) => record.text), ["a", "b"], "a file of CRs alone");
}

// ---------- the dialect, the encoding ----------
{
  assert.deepEqual(detectDialect("name;age\nAnn;3\nBob;40\n"), { delimiter: ";", quote: '"', header: true });
  assert.deepEqual(detectDialect('id,name,amount\n1,"张三, 李四",12.5\n2,王五,7\n'), { delimiter: ",", quote: '"', header: true }, "a comma in quotes is no delimiter's vote");
  assert.equal(detectDialect("a\tb\n1\t2\n", { name: "x.tsv" }).delimiter, "\t");
  assert.equal(detectDialect("a|b|c\n1|2|3\n4|5|6\n").delimiter, "|");
  assert.equal(detectDialect("名称;价格\n苹果;1,5\n梨;2,25\n").delimiter, ";", "decimal commas under a semicolon delimiter");
  assert.equal(detectDialect("1,2,3\n4,5,6\n7,8,9\n").header, false, "numbers in the first record: no header");
  assert.equal(detectDialect("城市,人口\n上海,2487\n北京,2189\n").header, true, "words over numbers: a header");
  assert.equal(detectDialect("'a b',c\n'd e',f\n").quote, "'", "cells quoted with single quotes, no double quote in the sample");
  assert.equal(detectDialect("a,b\n1,2\n").quote, '"');

  assert.equal(detectEncoding(Buffer.from("名称,价格\n", "utf8")), "utf-8");
  assert.equal(detectEncoding(Buffer.from([0xef, 0xbb, 0xbf, 0x61])), "utf-8", "a UTF-8 BOM");
  assert.equal(detectEncoding(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("a,b\n", "utf16le")])), "utf-16le");
  assert.equal(detectEncoding(Buffer.from("a,b\n1,2\n", "utf16le")), "utf-16le", "UTF-16 with no BOM, by its zero bytes");
  const gbk = Buffer.from([0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xbc, 0xdb, 0xb8, 0xf1, 0x0a]); // 名称,价格 in GBK
  assert.equal(detectEncoding(gbk), "gb18030", "GBK: not UTF-8, read strictly as GB18030");
  assert.equal(new TextDecoder("gb18030").decode(gbk), "名称,价格\n");
  assert.equal(detectEncoding(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a, 0xff, 0x80, 0xfe])), "windows-1252", "neither: Windows-1252");
  assert.equal(detectEncoding(Buffer.from("名称", "utf8").subarray(0, 4), { cut: true }), "utf-8", "a sample cut inside a character");
  assert.deepEqual(dialectOf({ delimiter: "x", quote: '"', header: "yes", encoding: "utf-8", detected: false }), { delimiter: ",", quote: '"', header: true, encoding: "utf-8", detected: false }, "a stored dialect made safe");
}

// ---------- a JSON line, losslessly ----------
{
  const read = parseJson('{"id":12345678901234567890,"k":1,"k":2,"n":1.50,"e":1e5,"s":"\\u4e2d\\n","a":[true,false,null],"o":{}}');
  assert.ok(read.value, "it reads");
  assert.deepEqual(valuesOf(read.value, "id"), [["n", "12345678901234567890"]], "a number past 2^53: its digits, as written");
  assert.notEqual(String(JSON.parse("12345678901234567890")), "12345678901234567890", "(JSON.parse would round it)");
  assert.deepEqual(valuesOf(read.value, "k"), [["n", "1"], ["n", "2"]], "a key written twice: twice, in order");
  assert.deepEqual(keysOf(read.value), ["id", "k", "n", "e", "s", "a", "o"], "keys once each, in the order they came");
  assert.equal(cellOf(valuesOf(read.value, "n")[0]), "1.50", "a number's text as the file writes it");
  assert.equal(cellOf(valuesOf(read.value, "s")[0]), "中\n", "a string's escapes read");
  assert.equal(compactOf(read.value), '{"id":12345678901234567890,"k":1,"k":2,"n":1.50,"e":1e5,"s":"中\\n","a":[true,false,null],"o":{}}', "written back as the file says it");
  assert.ok(bigInteger("12345678901234567890") && bigInteger("-9007199254740993") && !bigInteger("9007199254740991") && !bigInteger("1.5"));
  const bad = (text) => parseJson(text).error;
  assert.deepEqual(bad('{"a":1,}'), { reason: "unexpected", at: 7, char: "}" }, "a comma before a closing brace");
  assert.equal(bad("[1,2").reason, "end");
  assert.equal(bad("1 2").reason, "trailing");
  assert.equal(bad('{"a":01}').reason, "number");
  assert.equal(bad("+1").reason, "number");
  assert.equal(bad('"a\\x"').reason, "escape");
  assert.equal(bad('"a\tb"').reason, "control");
  assert.equal(bad("[".repeat(500) + "]".repeat(500)).reason, "deep");
  assert.equal(bad("not json").reason, "unexpected");
  assert.deepEqual(lineOf("  \r"), { blank: true });
  assert.ok(lineOf('{"a":1}\r').value, "a CR before the line ending taken off");
  assert.match(jsonlView('{"a":12345678901234567890}\nbad\n', { name: "x.jsonl" }).text, /12345678901234567890[\s\S]*bad/, "the search's words: values as written, a bad line as it is");
  assert.match(csvView('名,数\n"甲,乙",1\n', { name: "a.csv" }).text, /甲,乙/);
}

// ---------- sorting, filtering ----------
{
  const order = (keys, desc) => [...sortOrder(keys, desc)].map((at) => keys[at]);
  assert.deepEqual(order(["10", "2", "", "1.5", "-3"]), ["-3", "1.5", "2", "10", ""], "numbers by value, an empty cell last");
  assert.deepEqual(order(["10", "2", "", "1.5", "-3"], true), ["10", "2", "1.5", "-3", ""], "descending: an empty cell still last");
  assert.deepEqual(order(["12345678901234567891", "12345678901234567890", "9"]), ["9", "12345678901234567890", "12345678901234567891"], "integers past 2^53 compared exactly");
  assert.deepEqual(order(["第10章", "第2章", "北京", "上海"]), ["第2章", "第10章", "北京", "上海"].sort((a, b) => new Intl.Collator("zh-Hans-CN", { numeric: true }).compare(a, b)), "words as a person reads them");
  assert.deepEqual(order(["b", "a", "b", "a"]).join(""), "aabb");
  assert.deepEqual([...sortOrder(["x", "x", "x"])], [0, 1, 2], "one key: the file's order");
  assert.ok(passes({ op: "contains", value: "SH" }, "上海 sh") && !passes({ op: "not-contains", value: "sh" }, "SH"));
  assert.ok(passes({ op: "gt", value: "10" }, "1,200") && !passes({ op: "gt", value: "10" }, "abc") && passes({ op: "lt", value: "1e3" }, "999"));
  assert.ok(passes({ op: "empty", value: "" }, "  ") && passes({ op: "is", value: "a" }, " a ") && passes({ op: "is-not", value: "a" }, "b"));
  assert.deepEqual(querySpec('{"sort":{"col":2,"desc":true},"filters":[{"col":1,"op":"contains","value":"x"},{"col":1,"op":"contains","value":""},{"col":"k","op":"is","value":"1"}],"search":" 上海 "}', "csv"),
    { sort: { col: 2, desc: true }, filters: [{ col: 1, op: "contains", value: "x" }], search: "上海" }, "a CSV's columns by place; a filter with no value or a key's column left out");
  assert.deepEqual(querySpec({ sort: { col: "ms" }, filters: [{ col: "level", op: "empty" }] }, "jsonl"), { sort: { col: "ms", desc: false }, filters: [{ col: "level", op: "empty", value: "" }], search: "" });
  assert.deepEqual(querySpec("not json", "csv"), { sort: null, filters: [], search: "" });

  // By the column's kind (table.json's: shared/grid/query.mjs fileColumn, fileSortKey, fileFilter): a number's value, a
  // date's day, a status's option's place; words that read as none of it after its values either way, an empty cell last.
  const typed = (words, column, desc = false) => [...sortOrder(words.map((each) => fileSortKey(each, fileColumn(column)) ?? undefined), desc, true)].map((at) => words[at]);
  assert.deepEqual(typed(["1,234.5", "", "60%", "n/a", "¥12", "7"], { type: "number" }), ["60%", "7", "¥12", "1,234.5", "n/a", ""], "1,234.5, 60% and ¥12 by value; n/a after them, an empty cell last");
  assert.deepEqual(typed(["1,234.5", "", "60%", "n/a", "¥12", "7"], { type: "number" }, true), ["1,234.5", "¥12", "7", "60%", "n/a", ""], "descending: words and empty cells still after");
  assert.deepEqual(typed(["12345678901234567891", "9", "12345678901234567890", "-12345678901234567890"], { type: "number" }), ["-12345678901234567890", "9", "12345678901234567890", "12345678901234567891"], "integers past 2^53 exactly");
  // A plain numeral read at once (fileValue's quick way) as valueOf reads it: a leading 0, a minus zero, commas anywhere,
  // 15 digits and 16, a point at either end, a plus, an exponent, spaces.
  for (const words of ["0123", "-0", "1,2,3", "1,234.50", "123456789012345", "1234567890123456", "9007199254740993", "12,345,678,901,234,567", "1.", ".5", "+5", "1e3", " 7 ", "-1,000", ",", "1,,0"]) {
    const read = valueOf(words, { type: "number" });
    const quick = fileValue(words, fileColumn({ type: "number" }));
    assert.ok(Object.is(quick.number, read) || (typeof read === "string" && quick.words === read), `${words}: ${String(quick.number ?? quick.words)} as valueOf's ${String(read)}`);
  }
  assert.deepEqual(typed(["2026.08.30", "2026/8/3", "", "2026-08-28", "8月", "2026-01-05"], { type: "date" }), ["2026-01-05", "2026/8/3", "2026-08-28", "2026.08.30", "8月", ""], "three ways of writing a day, one order");
  assert.deepEqual(typed(["2026/8/28", "2026-08-28"], { type: "date" }), ["2026/8/28", "2026-08-28"], "one day: the file's order");
  const status = { type: "select", options: [{ id: "o1", name: "待发货" }, { id: "o2", name: "已付款" }, { id: "o3", name: "已完成" }] };
  assert.deepEqual(typed(["已完成", "已付款", "其他", "待发货", ""], status), ["待发货", "已付款", "已完成", "其他", ""], "a status by its options' order, one not among them after");
  assert.deepEqual(typed(["已完成", "已付款", "待发货"], status, true), ["已完成", "已付款", "待发货"]);
  assert.deepEqual(typed(["b", "a10", "a2", ""], { type: "text" }), ["a2", "a10", "b", ""], "a text's words as a person reads them");
  const ready = (column) => fileColumn(column);
  const number = ready({ type: "number" });
  const check = (column, cases) => {
    for (const [op, value, cell, pass] of cases) assert.equal(passes({ op, value }, cell, column), pass, `${column.type} ${cell} ${op} ${value}`);
  };
  check(number, [
    ["is", "1234.5", "1,234.50", true], ["is", "1,234.5", "1234.5", true], ["is", "0.6", "60%", true], ["is", "12", "¥12", true], ["is", "12", "12.5", false],
    ["is-not", "7", "7.0", false], ["is-not", "7", "", true], ["is-not", "7", "n/a", true], ["is", "n/a", "n/a", true],
    ["gt", "10", "1,200", true], ["gt", "10", "9.99", false], ["gt", "10", "", false], ["gt", "10", "n/a", false], ["gt", "x", "12", false],
    ["lt", "1e3", "999", true], ["lt", "100%", "60%", true], ["gt", "12345678901234567890", "12345678901234567891", true], ["lt", "12345678901234567890", "12345678901234567891", false],
    ["empty", "", "  ", true], ["empty", "", "0", false], ["not-empty", "", "0", true], ["contains", "%", "60%", true],
  ]);
  check(ready({ type: "number", numberFormat: { format: "percent" } }), [["is", "60", "60%", true], ["is", "60%", "0.6", true], ["gt", "50", "60%", true], ["lt", "50", "0.6", false]]);
  check(ready({ type: "date" }), [
    ["is", "2026-08-28", "2026/8/28", true], ["is", "2026.08.28", "2026-08-28", true], ["is", "2026/8/28", "2026-08-29", false],
    ["gt", "2026/8/28", "2026.08.30", true], ["gt", "2026/8/28", "2026-08-28", false], ["lt", "2026-08-03", "2026/8/3", false], ["lt", "2026-08-03", "2026-01-05", true],
    ["gt", "2026-01-01", "8月", false], ["gt", "2026-01-01", "", false], ["empty", "", "", true], ["not-empty", "", "2026/8/3", true], ["is", "today", "2026-08-28", false],
  ]);
  check(ready(status), [["is", "已付款", "已付款", true], ["is", "已付款", " 已付款 ", true], ["is-not", "已付款", "待发货", true], ["is-not", "已付款", "已付款", false], ["is", "其他", "其他", true], ["empty", "", "", true]]);
  check(ready({ type: "text" }), [["contains", "SH", "上海 sh", true], ["not-contains", "sh", "SH", false], ["is", "a", " a ", true], ["is-not", "a", "b", true], ["gt", "a2", "a10", true], ["lt", "b", "a10", true], ["empty", "", " ", true]]);
  check(ready({ type: "url" }), [["contains", "example", "https://example.com", true], ["is", "https://a.b", "https://a.b", true]]);
  assert.deepEqual([fileOps("number"), fileOps("date"), fileOps("select"), fileOps("text")], [
    ["is", "is-not", "gt", "lt", "empty", "not-empty"], ["is", "gt", "lt", "empty", "not-empty"], ["is", "is-not", "empty", "not-empty"], ["contains", "not-contains", "is", "is-not", "empty", "not-empty", "gt", "lt"],
  ], "what a data file's filter offers of each kind: no relative dates");
}

// ---------- the row index ----------
{
  const file = path.join(temporary, "index.csv");
  let text = "h1,h2\r\n";
  for (let at = 0; at < 3000; at++) text += at % 7 === 0 ? `"多\r\n行 ${at}","q""${at}"\r\n` : `${at},v${at}\r\n`;
  text += 'tail,"no line ending';
  await write(file, text);
  const cut = rule({ quote: 34 });
  // Chunks of 64 bytes: a quoted line break and many a CRLF split across two reads.
  const index = createRowIndex({ file, cut, chunk: 64 });
  const first = await index.read(0, 3);
  assert.deepEqual(first.map((row) => row.bytes.toString()), ["h1,h2", '"多\r\n行 0","q""0"', "1,v1"], "the first rows read with no index (a 1 GB file's first screen)");
  await index.run();
  assert.equal(index.count, 3002, "every record, the last one with no line ending counted once the index is whole");
  assert.ok(index.done && index.checkpoints >= 3000 / 256, "a checkpoint every 256 rows at most");
  assert.deepEqual((await index.read(2500, 3)).map((row) => [row.row, row.bytes.toString()]), [[2500, '"多\r\n行 2499","q""2499"'], [2501, "2500,v2500"], [2502, "2501,v2501"]], "a window read from the checkpoint before it, a quoted line break in it");
  const last = await index.read(3001, 5);
  assert.deepEqual(last.map((row) => [row.bytes.toString(), row.tail]), [['tail,"no line ending', true]]);
  assert.equal(await index.startOf(2), Buffer.byteLength('h1,h2\r\n"多\r\n行 0","q""0"\r\n'), "where row 2 starts, in bytes");
  await fs.appendFile(file, '"\r\nnew,1\r\n');
  index.grow();
  await index.run();
  assert.equal(index.count, 3003, "appended: the last row read again from its start, one more after it");
  assert.deepEqual((await index.read(3001, 5)).map((row) => row.bytes.toString()), ['tail,"no line ending"', "new,1"]);

  const lines = path.join(temporary, "index.jsonl");
  await write(lines, Array.from({ length: 1000 }, (_, at) => `{"n":${at}}`).join("\n") + "\n");
  const jsonl = createRowIndex({ file: lines, cut: rule(), chunk: 128 });
  await jsonl.run();
  assert.equal(jsonl.count, 1000, "a last line ending makes no row of its own");
  assert.deepEqual((await jsonl.read(999, 3)).map((row) => row.bytes.toString()), ['{"n":999}']);

  const wide = path.join(temporary, "index.tsv");
  await write(wide, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('a\tb\r\n"1\n2"\t3\r\n中\t文', "utf16le")]));
  const utf16 = createRowIndex({ file: wide, cut: rule({ unit: 2, quote: 34 }), start: 2, chunk: 6 });
  await utf16.run();
  assert.deepEqual((await utf16.read(0, 9)).map((row) => new TextDecoder("utf-16le").decode(row.bytes)), ["a\tb", '"1\n2"\t3', "中\t文"], "UTF-16: rows by its two-byte units, a chunk of an odd unit count");

  const told = [];
  await walk(file, { cut, offset: 0, row: 0, chunk: 64, visit: (row, start, end, bytes, facts) => { told.push(facts.size); return row < 2; } });
  assert.equal(told.length, 3, "a walk stops when its visit says so");

  // Where the next quote is, once found, is kept for the rows of its chunk and forgotten with it: a file with a few quotes
  // ends its rows alike read in chunks of any size, and one with none is not scanned to its chunk's end for each row (a
  // 40 MB CSV of two million rows held the server's one thread for 22 s while its index was built, 2026-12-07).
  const mixed = path.join(temporary, "mixed.csv");
  let body = "";
  for (let at = 0; at < 4000; at++) body += at % 97 === 5 ? `${at},"a\r\nb ""${at}""",x\r\n` : at % 211 === 3 ? `${at},"y",z\n` : `${at},v${at},w\r\n`;
  await write(mixed, body);
  const bounds = async (chunk) => {
    const found = [];
    await walk(mixed, { cut, offset: 0, row: 0, chunk, visit: (row, start, end, made) => { found.push([start, end, made.toString()]); } });
    return JSON.stringify(found);
  };
  const whole = await bounds(1 << 20);
  assert.equal(JSON.parse(whole).length, 4000, "every record of a file with quoted line breaks here and there");
  for (const chunk of [7, 64, 1000, 4096]) assert.equal(await bounds(chunk), whole, `the same rows read in chunks of ${chunk} bytes`);
  const plain = path.join(temporary, "plain.csv");
  await write(plain, `${Array.from({ length: 500000 }, (_, at) => `${at},name${at},${at}`).join("\n")}\n`);
  let counted = 0;
  const began = Date.now();
  await walk(plain, { cut, offset: 0, row: 0, bytes: false, visit: () => { counted++; } });
  assert.equal(counted, 500000, "every row of a file with no quote at all");
  assert.ok(Date.now() - began < 1000, `a file with no quote is walked in a moment, not scanned to the end of its chunk for each row (${Date.now() - began} ms)`);
}

// ---------- a folder: its runtime ----------
const root = path.join(temporary, "data");
const state = path.join(temporary, "data-state");
const csvText = '订单,城市,金额,备注\r\n1,上海,12.5,"发票, 抬头"\r\n2,北京,7,\r\n3,上海,100,"多\r\n行"\r\n10,广州,,"他说""好"""\r\n';
await write(path.join(root, "orders.csv"), csvText);
await write(path.join(root, "log.jsonl"), '{"id":1,"big":12345678901234567890,"k":1,"k":2}\n{bad json\n\n{"id":2,"msg":"hi","big":9}\n');
await write(path.join(root, "semi.csv"), "a;b\n1;2\n3;4\n");
await write(path.join(root, "notes.md"), "# 笔记\n");
const quiet = { warn() {}, info() {} };
const updated = [];
const runtime = createFolderRuntime({ id: "fp-dd0001", root, state, watch: false, token: TOKEN, logger: quiet, onUpdated: (docId) => updated.push(docId) });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
// An idle socket the server closes at its keep-alive timeout (5 s) just as fetch takes it again resets the request: the
// waits of this test cross it now and then (ECONNRESET on a POST, which fetch does not send again).
server.keepAliveTimeout = 60000;
const origin = `http://127.0.0.1:${server.address().port}`;
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const get = (route) => fetch(`${origin}${route}`).then(async (response) => ({ status: response.status, body: response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text(), headers: response.headers }));
// A window (with a view: asked again while its query still reads, as the page asks again: a query not done in 150 ms is
// answered `pending`, a sort's with no rows yet, which a busy machine met here now and then).
const rows = async (doc, { from = 0, count = 50, view = null } = {}) => {
  const ask = () => get(`/__gallery/folder/rows?doc=${doc}&from=${from}&count=${count}${view ? `&view=${encodeURIComponent(JSON.stringify(view))}` : ""}`).then((answer) => answer.body);
  let answer = await ask();
  for (const until = Date.now() + 10000; view && answer?.pending && Date.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    answer = await ask();
  }
  return answer;
};
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const configOf = (html) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
async function fingerprint(folder) {
  const found = {};
  for (const name of (await fs.readdir(folder, { recursive: true })).sort()) {
    const full = path.join(folder, name);
    const stat = await fs.stat(full);
    if (stat.isFile()) found[name] = `${createHash("sha256").update(await fs.readFile(full)).digest("hex")} ${stat.mtimeMs}`;
  }
  return found;
}
function stream(slug) {
  const heard = [];
  const controller = new AbortController();
  const done = fetch(`${origin}/__gallery/events?slug=${slug}`, { signal: controller.signal }).then(async (response) => {
    const decoder = new TextDecoder();
    for await (const chunk of response.body) for (const line of decoder.decode(chunk).split("\n")) if (line.startsWith("data: ")) heard.push(line.slice(6));
  }).catch(() => {});
  return { heard, close: () => { controller.abort(); return done; } };
}
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) if (await test()) return true;
  return false;
};

try {
  const before = await fingerprint(root);
  const tree = (await get("/__gallery/folder/tree?dir=")).body.documents.map((each) => [each.name, each.format]);
  assert.deepEqual(tree.filter(([, format]) => format !== "markdown"), [["log.jsonl", "jsonl"], ["orders.csv", "csv"], ["semi.csv", "csv"]], "listed with their formats");
  const orders = idOf("orders.csv");
  const log = idOf("log.jsonl");

  // The page: Gallery's own, the viewer's module, its first rows in it (no window asked for), the file's words never markup.
  const page = await get(`/generated/${orders}.html`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") ?? "", /frame-ancestors 'self'/);
  // (A CSV's page starts at table.mjs, which fetches the table's parts beside index.mjs; a JSONL's at index.mjs: below.)
  assert.match(page.body, /src\/editor\/page\/data-view\/table\.mjs/);
  const config = configOf(page.body);
  assert.equal(config.format, "csv");
  assert.deepEqual(config.dialect, { delimiter: ",", quote: '"', header: true, encoding: "utf-8", detected: true }, "its dialect detected");
  assert.deepEqual(config.first.header, ["订单", "城市", "金额", "备注"]);
  assert.deepEqual(config.first.rows.map((row) => row.cells), [["1", "上海", "12.5", "发票, 抬头"], ["2", "北京", "7", ""], ["3", "上海", "100", "多\r\n行"], ["10", "广州", "", '他说"好"']], "RFC 4180 through the server");
  assert.equal(config.first.total, 4);
  assert.equal(config.first.done, true, "a small file read whole by its first window");
  assert.ok(!page.body.includes('"发票, 抬头"<'), "no word of the file in the markup but the escaped config");
  // What Gallery keeps of a document is by its file id (the DocumentStateStore: documents/<file id>/meta.json, stage 1b).
  const metaOf = async (docId) => JSON.parse(await fs.readFile(createDocumentStates().for(docId).meta, "utf8"));
  assert.deepEqual((await metaOf(orders)).csv, config.dialect, "the dialect kept in Gallery's data folder, by the document's file id");

  // Windows, a sort, filters, the search.
  assert.deepEqual((await rows(orders, { from: 2, count: 1 })).rows.map((row) => row.n), [3]);
  const sorted = await rows(orders, { view: { sort: { col: 2, desc: true } } });
  assert.deepEqual(sorted.rows.map((row) => row.cells[2]), ["100", "12.5", "7", ""], "a column of numbers by value, descending, an empty cell last");
  assert.deepEqual(sorted.rows.map((row) => row.n), [3, 1, 2, 4], "each row its number in the file");
  const filtered = await rows(orders, { view: { filters: [{ col: 1, op: "is", value: "上海" }] } });
  assert.deepEqual([filtered.total, filtered.rows.map((row) => row.n)], [2, [1, 3]]);
  assert.deepEqual((await rows(orders, { view: { filters: [{ col: 2, op: "gt", value: "10" }], sort: { col: 2 } } })).rows.map((row) => row.cells[2]), ["12.5", "100"]);
  assert.deepEqual((await rows(orders, { view: { search: "抬头" } })).rows.map((row) => row.n), [1]);
  assert.deepEqual((await rows(orders, { view: { filters: [{ col: 3, op: "empty" }] } })).rows.map((row) => row.n), [2]);

  // A JSONL: a bad line as it is, an empty one, a big integer and a duplicate key as they are; sorted by a key.
  const jsonlBody = (await get(`/generated/${log}.html`)).body;
  assert.match(jsonlBody, /src\/editor\/page\/data-view\/index\.mjs/, "a JSONL's page starts at index.mjs: its records load none of the table's parts");
  const jsonlPage = configOf(jsonlBody);
  const [first, bad, blank, last] = jsonlPage.first.rows;
  assert.deepEqual(first.tree, ["o", [["id", ["n", "1"]], ["big", ["n", "12345678901234567890"]], ["k", ["n", "1"]], ["k", ["n", "2"]]]], "a big integer's digits, a key written twice, as written");
  assert.deepEqual([bad.n, bad.raw, bad.bad.reason, bad.bad.at], [2, "{bad json", "unexpected", 1], "a bad line: its words as they are, why and where");
  assert.deepEqual([blank.n, blank.blank], [3, true]);
  assert.equal(last.n, 4);
  assert.deepEqual(jsonlPage.first.keys, ["id", "big", "k", "msg"]);
  const byBig = await rows(log, { view: { sort: { col: "big", desc: true } } });
  assert.deepEqual(byBig.rows.map((row) => row.n), [1, 4, 2, 3], "by a key: the big integer first, lines without the key last");
  assert.deepEqual((await rows(log, { view: { filters: [{ col: "msg", op: "contains", value: "HI" }] } })).rows.map((row) => row.n), [4]);
  assert.deepEqual((await rows(log, { view: { search: "bad" } })).rows.map((row) => row.raw), ["{bad json"], "the search reads a bad line's words too");

  // 文件格式: chosen, kept in meta.json (never the file), the document read again under it; detected again.
  const semi = idOf("semi.csv");
  assert.equal(configOf((await get(`/generated/${semi}.html`)).body).dialect.delimiter, ";");
  const refused = await fetch(`${origin}/__gallery/folder/table-dialect`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ slug: semi, dialect: { header: false } }) });
  assert.equal(refused.status, 403, "no token: refused");
  const chosen = await post("/__gallery/folder/table-dialect", { slug: semi, dialect: { header: false, delimiter: "," } });
  assert.equal(chosen.status, 200);
  assert.deepEqual(chosen.body.dialect, { delimiter: ",", quote: '"', header: false, encoding: "utf-8", detected: false });
  const plain = await rows(semi);
  assert.deepEqual([plain.header, plain.rows.map((row) => row.cells)], [null, [["a;b"], ["1;2"], ["3;4"]]], "no header, every record a row, a comma's cells");
  assert.equal((await metaOf(semi)).csv.detected, false, "the reader's choice kept");
  configOf((await get(`/generated/${semi}.html`)).body);
  assert.equal((await metaOf(semi)).csv.delimiter, ",", "opened again: the choice stays, no detection over it");
  const again = await post("/__gallery/folder/table-dialect", { slug: semi, dialect: null });
  assert.deepEqual([again.body.dialect.delimiter, again.body.dialect.header, again.body.dialect.detected], [";", true, true], "自动识别: detected again");
  assert.equal((await post("/__gallery/folder/table-dialect", { slug: log, dialect: null })).status, 404, "a JSONL has no dialect");

  // Not one byte of the folder changed by any of it, not a file more.
  assert.deepEqual(await fingerprint(root), before, "sorting, filtering, the search and 文件格式 wrote nothing into the folder");

  // Appended: the index goes on from its last row, its pages told; written anew: read again (another generation).
  const heard = stream(log);
  await until(() => heard.heard.some((line) => line.startsWith("report ")));
  const gen = (await rows(log)).gen;
  await fs.appendFile(path.join(root, "log.jsonl"), '{"id":3}\n');
  await runtime.noticed(["log.jsonl"]);
  const grown = await rows(log, { from: 3, count: 5 });
  assert.deepEqual([grown.gen, grown.total, grown.rows.map((row) => row.n)], [gen, 5, [4, 5]], "appended: the same generation, one more row");
  assert.ok(await until(() => heard.heard.filter((line) => line.startsWith("report ")).length >= 2), "its page told");
  assert.deepEqual(updated, [log], "the sidebar's dot: a file opened changed");
  const sortedAfter = await rows(log, { view: { sort: { col: "id", desc: true } } });
  assert.deepEqual(sortedAfter.rows.map((row) => row.n).slice(0, 2), [5, 4], "a sort goes on with the rows appended");
  await fs.writeFile(path.join(root, "log.jsonl"), '{"id":9}\n{"id":8}\n');
  await runtime.noticed(["log.jsonl"]);
  const anew = await rows(log);
  assert.ok(anew.gen !== gen && anew.total === 2 && anew.rows[0].tree[1][0][1][1] === "9", "written anew: read again, another generation");
  await heard.close();

  // Its history: the file's own text, a version of each change once it was opened (2 MB at most).
  const versions = (await post("/__gallery/edit/history", { slug: log, action: "versions" })).body;
  assert.ok(versions.ok && versions.versions.length >= 2 && versions.versions.every((version) => version.lines), "versions of its text, counted in lines");
  const shown = await get(versions.versions.at(-1).view.replace(/^\/~fp-dd0001/, ""));
  assert.equal(shown.status, 200);
  assert.match(shown.body, /data-doc-ready/);
  const big = path.join(root, "big.csv");
  await write(big, `a,b\n${"1,2\n".repeat(600_000)}`);
  await runtime.noticed(["big.csv"]);
  const bigId = idOf("big.csv");
  configOf((await get(`/generated/${bigId}.html`)).body);
  const none = (await post("/__gallery/edit/history", { slug: bigId, action: "versions" })).body;
  assert.deepEqual([none.versions.length, none.large], [0, true], "over 2 MB: no version kept, 历史版本 says why");
  assert.equal((await post("/__gallery/edit/commit", { slug: orders, opening: "x", texts: {}, units: [] })).status >= 400, true, "the edit service takes no data file");

  // Sorted and filtered by the columns' kinds (table.json's), a kind chosen sorting again.
  await write(path.join(root, "typed.csv"), '名称,金额,日期,状态,编号\n甲,"1,234.5",2026-08-28,待发货,12345678901234567891\n乙,60%,2026/8/3,已付款,9\n丙,¥12,2026.08.30,已完成,12345678901234567890\n丁,,2026/8/28,已付款,100\n戊,n/a,,待发货,\n己,7,2026-01-05,已完成,8\n');
  await runtime.noticed(["typed.csv"]);
  const typedId = idOf("typed.csv");
  const typedPage = configOf((await get(`/generated/${typedId}.html`)).body);
  const idAt = (at) => typedPage.table.columns.find((column) => column.at === at).id;
  const names = async (view) => (await rows(typedId, { view })).rows.map((row) => row.cells[0]);
  const byStatusGuessed = await names({ sort: { col: 3 } });
  assert.deepEqual(byStatusGuessed, ["甲", "戊", "乙", "丁", "丙", "己"], "状态 guessed a status: its options as they first come");
  for (const [at, set] of [[1, { type: "number" }], [2, { type: "date" }], [4, { type: "number" }], [3, { type: "select", options: [{ id: "o3", name: "已完成" }, { id: "o1", name: "待发货" }, { id: "o2", name: "已付款" }] }]]) {
    assert.equal((await post("/__gallery/folder/data-table", { slug: typedId, column: idAt(at), set })).status, 200);
  }
  assert.deepEqual(await names({ sort: { col: 1 } }), ["乙", "己", "丙", "甲", "戊", "丁"], "金额 by value: 60%, 7, ¥12, 1,234.5; n/a after; empty last");
  assert.deepEqual(await names({ sort: { col: 1, desc: true } }), ["甲", "丙", "己", "乙", "戊", "丁"]);
  assert.deepEqual(await names({ sort: { col: 2 } }), ["己", "乙", "甲", "丁", "丙", "戊"], "日期 by the day, however it is written");
  assert.deepEqual(await names({ sort: { col: 4 } }), ["己", "乙", "丁", "丙", "甲", "戊"], "编号 past 2^53 exactly");
  const byStatus = await names({ sort: { col: 3 } });
  assert.deepEqual(byStatus, ["丙", "己", "甲", "戊", "乙", "丁"], "its options put in another order: sorted again by it (the query's key holds the options)");
  const typedBy = async (filter) => names({ filters: [filter] });
  assert.deepEqual(await typedBy({ col: 1, op: "gt", value: "10" }), ["甲", "丙"]);
  assert.deepEqual(await typedBy({ col: 1, op: "lt", value: "10" }), ["乙", "己"]);
  assert.deepEqual(await typedBy({ col: 1, op: "is", value: "1234.50" }), ["甲"]);
  assert.deepEqual(await typedBy({ col: 1, op: "is-not", value: "7" }), ["甲", "乙", "丙", "丁", "戊"]);
  assert.deepEqual(await typedBy({ col: 1, op: "empty" }), ["丁"]);
  assert.deepEqual(await typedBy({ col: 2, op: "is", value: "2026/8/28" }), ["甲", "丁"], "one day, two ways of writing it");
  assert.deepEqual(await typedBy({ col: 2, op: "gt", value: "2026-08-28" }), ["丙"]);
  assert.deepEqual(await typedBy({ col: 2, op: "lt", value: "2026.08.03" }), ["己"]);
  assert.deepEqual(await typedBy({ col: 3, op: "is-not", value: "已付款" }), ["甲", "丙", "戊", "己"]);
  assert.deepEqual(await typedBy({ col: 4, op: "gt", value: "12345678901234567890" }), ["甲"]);
  assert.deepEqual(await names({ filters: [{ col: 3, op: "is", value: "已付款" }], sort: { col: 1, desc: true } }), ["乙", "丁"]);

  // A folder on their way swapped for a link to one outside, before the watcher says so: nothing out there shown, looked up or written, of one
  // open before either (404, as a Markdown file there); its own folder back, as they were.
  {
    const inner = path.join(root, "换");
    const outer = path.join(temporary, "swapped-outside");
    const names = ["开过.csv", "没开过.csv", "开过.jsonl", "没开过.jsonl"];
    for (const name of names) {
      await write(path.join(inner, name), name.endsWith(".csv") ? "名称,数\n里面,1\n" : '{"名称":"里面"}\n');
      await write(path.join(outer, name), name.endsWith(".csv") ? "名称,数\n外面的,1\n外面的,2\n" : '{"名称":"外面的"}\n{"名称":"外面的"}\n');
    }
    await runtime.noticed(names.map((name) => `换/${name}`));
    const ids = new Map(names.map((name) => [name, idOf(`换/${name}`)]));
    for (const name of names) if (!name.startsWith("没")) assert.match((await get(`/generated/${ids.get(name)}.html`)).body, /里面/);
    const outside = async () => Promise.all(names.map((name) => fs.readFile(path.join(outer, name), "utf8")));
    const was = await outside();
    await fs.rename(inner, path.join(temporary, "swapped-was"));
    await fs.symlink(outer, inner, "junction");
    try {
      for (const [name, doc] of ids) {
        const answers = [await get(`/generated/${doc}.html`), await get(`/__gallery/folder/rows?doc=${doc}&from=0&count=9`)];
        for (const [route, body] of [["data-calc", { view: null, calc: {}, go: true }], ["data-table", { redetect: true }], ["data-edit", { op: { kind: "delete", row: 1, h: "0".repeat(16) } }], ...(name.endsWith(".csv") ? [["table-dialect", { dialect: null }]] : [])]) answers.push(await post(`/__gallery/folder/${route}`, { slug: doc, ...body }));
        assert.deepEqual(answers.map(({ status }) => status), answers.map(() => 404), `${name}: ${JSON.stringify(answers.map(({ status, body }) => [status, String(JSON.stringify(body)).slice(0, 120)]))}`);
        assert.doesNotMatch(JSON.stringify(answers), /外面的/, name);
      }
      assert.equal(await runtime.data().noticed(ids.get("开过.csv")), "gone", "its news while it is open: gone, never the rows out there");
      assert.deepEqual(await outside(), was, "nothing written outside");
    } finally {
      await fs.rm(inner, { force: true }).catch(() => fs.rmdir(inner)); // (the link alone)
      await fs.rename(path.join(temporary, "swapped-was"), inner);
    }
    for (const [name, doc] of ids) assert.match((await get(`/generated/${doc}.html`)).body, /里面/, `${name}: its own again`);
  }
  assert.equal((await get(`/__gallery/folder/rows?doc=${idOf("notes.md")}`)).status, 404, "a Markdown document has no rows");
} finally {
  server.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true });
}

console.log("Checked CSV and JSONL in a local folder: RFC 4180, records, the dialect and the encoding detected, a JSON line read losslessly (big integers, keys written twice, a bad line's reason), sorting and filtering (by the columns' kinds too), the sparse row index (chunks split in quotes and CRLFs, UTF-16, a last line, appended), and through the runtime the page's first rows, windows, a sort and filters, 文件格式 in meta.json, an append followed and a rewrite read again, the history up to 2 MB, not a byte of the folder written.");

import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { cellText, cellsOf } from "../../src/formats/csv/index.mjs";
import { encodeText } from "../../src/formats/csv/encode.mjs";
import { asciiStyle, nodeAt, parseJson, quoteJson, spanAt, typedNode } from "../../src/shared/json-tree.mjs";
import { createRowIndex, rule } from "../../src/server/row-index.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { JSDOM } from "jsdom";

// A local folder's CSV and JSONL written a cell at a time (docs/folders.md "Writing a data file", the reader's
// 2026-12-06 feedback): what a cell's words become in the record (quoted when they must be, or when the cell was), a
// JSON value's place in its line, a typed value's kind, a text in a CSV's own encoding; the row index moved by a write;
// then through a folder's runtime: a CSV's cell in each dialect (comma, semicolon, tab, single quotes, none), a header
// renamed and a column named, a row put at the end and taken out, a BOM, CRLF and a last line with no line ending kept,
// GBK and UTF-16 written as they are; a JSONL's value beside a big integer and a key written twice, a key renamed and
// one added, a bad line written whole; the bytes of every other row unchanged; 撤销 and 重做 through the journal byte for
// byte; a row changed outside (refused, its words said), one moved by a row put in above (found), 保留我的; the rows a
// sort and a filter show after a write; the version told, its history before and after, the sidebar's dot not lit. A
// cell's field of lines on the page (areaField, in jsdom): its line breaks as the file has them.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-edit-")));
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const TOKEN = "f".repeat(32);

// ---------- what a cell becomes ----------
{
  const comma = { delimiter: ",", quote: '"' };
  assert.equal(cellText("上海", comma), "上海");
  assert.equal(cellText("a,b", comma), '"a,b"', "a delimiter: quoted");
  assert.equal(cellText('他说"好"', comma), '"他说""好"""', "a quote: quoted, doubled");
  assert.equal(cellText("两\n行", comma), '"两\n行"', "a line break: quoted");
  assert.equal(cellText("x", comma, { quoted: true }), '"x"', "a cell that was quoted stays quoted");
  assert.equal(cellText("a;b", { delimiter: ";", quote: "'" }), "'a;b'");
  assert.equal(cellText("it's", { delimiter: ",", quote: "'" }), "'it''s'");
  assert.equal(cellText("a,b", { delimiter: ",", quote: "" }), null, "no quote: a delimiter cannot be written");
  assert.equal(cellText("a b", { delimiter: "\t", quote: '"' }), "a b");
  const { spans } = cellsOf('1,"a,b",,x', comma, { spans: true });
  assert.deepEqual(spans.map(({ start, end, quoted }) => [start, end, quoted]), [[0, 1, false], [2, 7, true], [8, 8, false], [9, 10, false]], "each cell's place in the record, its quotes in");
  assert.deepEqual(cellsOf("a,", comma, { spans: true }).spans.at(-1), { start: 2, end: 2, quoted: false }, "a delimiter last: an empty cell after it");

  assert.deepEqual(encodeText("名称,价格", "gb18030"), Buffer.from([0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xbc, 0xdb, 0xb8, 0xf1]), "GBK's two bytes a character");
  assert.equal(encodeText("😀", "gb18030"), null, "a character GBK has no two bytes for: refused");
  assert.deepEqual(encodeText("ab", "utf-16be"), Buffer.from([0, 0x61, 0, 0x62]));
  assert.deepEqual(encodeText("café", "windows-1252"), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  assert.equal(encodeText("中", "windows-1252"), null);

  // A JSON value's place in its line; a typed value's kind.
  const line = '{"id":1, "big":12345678901234567890,"k":"a","k":"b","n":{"x":[1,"二"]}}';
  const read = parseJson(line, { spans: true });
  const at = (path) => line.slice(...spanAt(read.spans, path).at);
  assert.equal(at([1]), "12345678901234567890");
  assert.equal(at([3]), '"b"', "the second of a key written twice, by its place");
  assert.equal(at([4, 0, 1]), '"二"', "nested: an object's entry, an array's item");
  assert.equal(line.slice(...spanAt(read.spans, [2], { entry: true }).key), '"k"', "a key's place, its quotes in");
  assert.deepEqual(nodeAt(read.value, [4, 0]), ["a", [["n", "1"], ["s", "二"]]]);
  assert.deepEqual(typedNode("12", ["n", "1"]), ["n", "12"]);
  assert.deepEqual(typedNode("abc", ["n", "1"]), ["s", "abc"], "a number typed over with words: a string");
  assert.deepEqual(typedNode("", ["n", "1"]), ["z"], "a number emptied: null");
  assert.deepEqual(typedNode("12", ["s", "x"]), ["s", "12"], "a string stays a string");
  assert.deepEqual(typedNode("true", null), ["b", true], "a new value: true reads as true");
  assert.deepEqual(typedNode("12345678901234567891", null), ["n", "12345678901234567891"], "digits kept as typed");
  assert.equal(quoteJson("中文", { ascii: true }), '"\\u4e2d\\u6587"', "Python's style kept");
  assert.equal(asciiStyle('"\\u4e2d"'), true);
  assert.equal(asciiStyle('"中"'), false);
}

// ---------- the row index moved by a write ----------
{
  const file = path.join(temporary, "index.jsonl");
  const lines = Array.from({ length: 1000 }, (_, at) => `{"n":${at}}`);
  await write(file, `${lines.join("\n")}\n`);
  const index = createRowIndex({ file, cut: rule({ quote: null }), chunk: 64 });
  await index.run();
  assert.equal(index.count, 1000);
  // Row 10's words 3 bytes longer: written, then told.
  const text = await fs.readFile(file, "utf8");
  const start = text.indexOf('{"n":10}');
  await fs.writeFile(file, `${text.slice(0, start)}{"n":10000}${text.slice(start + 8)}`);
  index.edited({ row: 10, delta: 3 });
  const [row900] = await index.read(900, 1);
  assert.equal(row900.bytes.toString(), '{"n":900}', "a row far after it read where it is now");
  // Row 500 taken out.
  const now = await fs.readFile(file, "utf8");
  const gone = now.indexOf('{"n":500}\n');
  await fs.writeFile(file, now.slice(0, gone) + now.slice(gone + 10));
  index.edited({ row: 500, delta: -10, rows: -1 });
  assert.equal(index.count, 999);
  assert.equal((await index.read(500, 1))[0].bytes.toString(), '{"n":501}');
  assert.equal((await index.read(998, 1))[0].bytes.toString(), '{"n":999}');
  // Halted in the middle, a write before where it stood, then on.
  const big = path.join(temporary, "halt.jsonl");
  await write(big, `${Array.from({ length: 20000 }, (_, at) => `{"n":${at}}`).join("\n")}\n`);
  const slow = createRowIndex({ file: big, cut: rule({ quote: null }), chunk: 4096 });
  const running = slow.run();
  await new Promise((resolve) => setTimeout(resolve, 1));
  await slow.halt();
  await running;
  assert.equal(slow.done, false, "halted before its end");
  const bigText = await fs.readFile(big, "utf8");
  await fs.writeFile(big, `{"n":"zero"}${bigText.slice(7)}`);
  slow.edited({ row: 0, delta: 5 });
  await slow.run();
  assert.equal(slow.count, 20000);
  assert.equal((await slow.read(19999, 1))[0].bytes.toString(), '{"n":19999}', "the build went on from where it stood, moved by the write");
}

// ---------- through a folder's runtime ----------
const root = path.join(temporary, "folder");
const state = path.join(temporary, "state");
const files = {
  "orders.csv": '\uFEFF订单,城市,金额,备注\r\n1,上海,12.5,"发票, 抬头"\r\n2,北京,7,\r\n3,上海,100,"多\r\n行"\r\n',
  "semi.csv": "a;b\n1;x\n2;y",
  "single.csv": "name,note\n'Ann','a b'\n",
  "plain.tsv": "a\tb\n1\t2\n",
  "gbk.csv": Buffer.concat([Buffer.from([0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xbc, 0xdb, 0xb8, 0xf1, 0x0d, 0x0a]), Buffer.from([0xc6, 0xbb, 0xb9, 0xfb, 0x2c, 0x33, 0x0d, 0x0a])]), // 名称,价格 / 苹果,3
  "wide.csv": Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("a,b\r\n1,2\r\n", "utf16le")]),
  "log.jsonl": '{"id":1, "big":12345678901234567890,"k":"a","k":"b","msg":"\\u4f60\\u597d"}\n{bad json\n\n{"id":2,"tags":["x","y"],"user":{"name":"张三"}}\n',
  "small.jsonl": '{"a": 1, "b": "x"}\r\n{"a": 2}',
  "escaped.jsonl": '{"k\\u0065y":"a\\u0062C","url":"http:\\/\\/a\\/b","n":1}\n',
};
for (const [name, data] of Object.entries(files)) await write(path.join(root, name), data);
const quiet = { warn() {}, info() {} };
const updated = [];
const runtime = createFolderRuntime({ id: "fp-de0001", root, state, watch: false, token: TOKEN, logger: quiet, onUpdated: (docId) => updated.push(docId) });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.keepAliveTimeout = 60000; // an idle socket closed at 5 s as fetch takes it again resets a POST (folder-data.mjs)
const origin = `http://127.0.0.1:${server.address().port}`;
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const get = (route) => fetch(`${origin}${route}`).then(async (response) => ({ status: response.status, body: response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text() }));
const post = (route, body, headers = {}) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN, ...headers }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
// The version of each file this test knows, as a page knows it (from the page, the windows, the answers): an edit says it,
// as the page's does, unless the op names its own (or none: version null).
const versions = new Map();
const knew = (slug, answer) => {
  if (answer?.version) versions.set(slug, answer.version);
  return answer;
};
const rows = (doc, { from = 0, count = 50, view = null } = {}) => get(`/__gallery/folder/rows?doc=${doc}&from=${from}&count=${count}${view ? `&view=${encodeURIComponent(JSON.stringify(view))}` : ""}`).then((answer) => knew(doc, answer.body));
const edit = (slug, op) => post("/__gallery/folder/data-edit", { slug, op: op.version === undefined ? { ...op, version: versions.get(slug) } : op.version === null ? { ...op, version: undefined } : op }).then((answer) => knew(slug, answer.body));
const step = (slug, id) => post("/__gallery/folder/data-edit", { slug, step: id }).then((answer) => knew(slug, answer.body));
const bytes = (name) => fs.readFile(path.join(root, name));
const text = async (name) => (await bytes(name)).toString("utf8");
const rowAt = async (doc, n) => (await rows(doc, { from: n - 1, count: 1 })).rows[0];
const configOf = (html) => {
  const config = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
  versions.set(config.slug, config.version);
  return config;
};

try {
  const orders = idOf("orders.csv");
  const page = configOf((await get(`/generated/${orders}.html`)).body);
  assert.ok(page.first.rows.every((row) => typeof row.h === "string" && row.h.length === 16), "each row its bytes' hash, which an edit names");
  assert.equal(typeof page.first.hh, "string", "the header's too");

  // A CSV's cell: its words alone replaced, quoted as the dialect wants, every other byte the same.
  const refused = await fetch(`${origin}/__gallery/folder/data-edit`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ slug: orders, op: { kind: "insert" } }) });
  assert.equal(refused.status, 403, "no token: refused");
  const first = page.first.rows[0];
  const city = await edit(orders, { kind: "cell", n: 1, h: first.h, col: 1, words: "广州" });
  assert.equal(city.ok, true, JSON.stringify(city));
  assert.equal(await text("orders.csv"), '\uFEFF订单,城市,金额,备注\r\n1,广州,12.5,"发票, 抬头"\r\n2,北京,7,\r\n3,上海,100,"多\r\n行"\r\n', "one cell's words, the BOM, CRLF and the rest as they were");
  assert.deepEqual(city.rows[0].cells, ["1", "广州", "12.5", "发票, 抬头"], "the row as it reads now, in the answer");
  assert.equal(city.n, 1);
  const quoted = await edit(orders, { kind: "cell", n: 2, h: (await rowAt(orders, 2)).h, col: 3, words: '他说"好", 行' });
  assert.ok(quoted.ok);
  assert.match(await text("orders.csv"), /\r\n2,北京,7,"他说""好"", 行"\r\n/, "a quote and a comma: quoted, the quote doubled");
  const kept = await edit(orders, { kind: "cell", n: 1, h: city.rows[0].h, col: 3, words: "抬头" });
  assert.match(await text("orders.csv"), /\r\n1,广州,12.5,"抬头"\r\n/, "a cell that was quoted stays quoted");
  const lines = await edit(orders, { kind: "cell", n: 3, h: (await rowAt(orders, 3)).h, col: 3, words: "三\r\n行" });
  assert.ok(lines.ok);
  assert.deepEqual((await rowAt(orders, 3)).cells[3], "三\r\n行", "a line break in quotes: still one row");
  assert.equal((await rows(orders)).total, 3);

  // 撤销 and 重做: the journal's steps, byte for byte.
  const beforeUndo = await bytes("orders.csv");
  const undone = await step(orders, lines.back);
  assert.ok(undone.ok, JSON.stringify(undone));
  assert.deepEqual((await rowAt(orders, 3)).cells[3], "多\r\n行", "undone: the cell as it was");
  const redone = await step(orders, undone.back);
  assert.ok(redone.ok);
  assert.deepEqual(await bytes("orders.csv"), beforeUndo, "redone: byte for byte");
  assert.equal((await step(orders, lines.back)).reason, "moved-on", "a step taken once is gone");

  // The header renamed (n 0), a column named after the last; a query whose words the header holds keeps no header row.
  assert.equal((await rows(orders, { view: { search: "金额" } })).total, 0, "the header is no row of a search");
  const named = await edit(orders, { kind: "cell", n: 0, h: kept.hh, col: 2, words: "金额（元）" });
  assert.ok(named.ok, JSON.stringify(named));
  assert.equal((await rows(orders, { view: { search: "金额" } })).total, 0, "renamed, still none: the search's rows moved, the header not put among them");
  assert.deepEqual(named.header, ["订单", "城市", "金额（元）", "备注"], "the header as it reads now");
  const column = await edit(orders, { kind: "column", h: named.hh, words: "状态" });
  assert.ok(column.ok, JSON.stringify(column));
  assert.ok((await text("orders.csv")).startsWith("\uFEFF订单,城市,金额（元）,备注,状态\r\n1,广州"), "the header a cell longer, the BOM kept");
  assert.equal(column.width, 5);
  // A cell past a row's last: the row made long enough.
  const padded = await edit(orders, { kind: "cell", n: 2, h: (await rowAt(orders, 2)).h, col: 4, words: "已发货" });
  assert.ok(padded.ok);
  assert.match(await text("orders.csv"), /\r\n2,北京,7,"他说""好"", 行",已发货\r\n/);

  // A row put at the end (the file's line ending after it, as before), a row taken out.
  const added = await edit(orders, { kind: "insert" });
  assert.ok(added.ok, JSON.stringify(added));
  assert.equal(added.n, 4);
  assert.ok((await text("orders.csv")).endsWith('"三\r\n行"\r\n,,,,\r\n'), "a row of empty cells, CRLF after it");
  const filled = await edit(orders, { kind: "cell", n: 4, h: added.rows[0].h, col: 0, words: "4" });
  assert.ok((await text("orders.csv")).endsWith("\r\n4,,,,\r\n"));
  const removed = await edit(orders, { kind: "delete", n: 2, h: (await rowAt(orders, 2)).h });
  assert.ok(removed.ok);
  assert.equal(removed.total, 3);
  assert.deepEqual((await rows(orders)).rows.map((row) => row.cells[0]), ["1", "3", "4"], "the row and its line ending gone");
  const back = await step(orders, removed.back);
  assert.ok(back.ok);
  assert.deepEqual((await rows(orders)).rows.map((row) => row.cells[0]), ["1", "2", "3", "4"], "撤销: it is back where it was");
  assert.match(await text("orders.csv"), /\r\n2,北京,7,"他说""好"", 行",已发货\r\n3,/, "byte for byte");
  const undoAdd = await step(orders, filled.back);
  assert.ok(undoAdd.ok);
  void undoAdd;

  // A file with no line ending after its last row: kept so.
  const semi = idOf("semi.csv");
  configOf((await get(`/generated/${semi}.html`)).body);
  const semiRow = await rowAt(semi, 2);
  assert.ok((await edit(semi, { kind: "cell", n: 2, h: semiRow.h, col: 1, words: "y;z" })).ok);
  assert.equal(await text("semi.csv"), 'a;b\n1;x\n2;"y;z"', "a semicolon's file: the delimiter quoted, no line ending added");
  const appended = await edit(semi, { kind: "insert" });
  assert.equal(await text("semi.csv"), 'a;b\n1;x\n2;"y;z"\n;', "a row after the last: a line ending before it, none after");
  assert.ok((await edit(semi, { kind: "delete", n: 3, h: appended.rows[0].h })).ok);
  assert.equal(await text("semi.csv"), 'a;b\n1;x\n2;"y;z"', "the last row taken out with the line ending before it");
  assert.equal((await rows(semi)).total, 2);

  // Single quotes, a tab, GBK, UTF-16: each as the file writes it.
  const single = idOf("single.csv");
  configOf((await get(`/generated/${single}.html`)).body);
  assert.ok((await edit(single, { kind: "cell", n: 1, h: (await rowAt(single, 1)).h, col: 1, words: "it's" })).ok);
  assert.equal(await text("single.csv"), "name,note\n'Ann','it''s'\n");
  const tsv = idOf("plain.tsv");
  configOf((await get(`/generated/${tsv}.html`)).body);
  assert.ok((await edit(tsv, { kind: "cell", n: 1, h: (await rowAt(tsv, 1)).h, col: 0, words: "a b,c" })).ok);
  assert.equal(await text("plain.tsv"), "a\tb\na b,c\t2\n", "a tab's file: a comma and a space need no quotes");
  const gbk = idOf("gbk.csv");
  const gbkPage = configOf((await get(`/generated/${gbk}.html`)).body);
  assert.equal(gbkPage.dialect.encoding, "gb18030");
  assert.ok((await edit(gbk, { kind: "cell", n: 1, h: gbkPage.first.rows[0].h, col: 0, words: "梨" })).ok);
  assert.deepEqual(await bytes("gbk.csv"), Buffer.concat([Buffer.from([0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xbc, 0xdb, 0xb8, 0xf1, 0x0d, 0x0a]), Buffer.from([0xc0, 0xe6, 0x2c, 0x33, 0x0d, 0x0a])]), "written in GBK, the rest byte for byte");
  const emoji = await edit(gbk, { kind: "cell", n: 1, h: (await rowAt(gbk, 1)).h, col: 0, words: "😀" });
  assert.equal(emoji.reason, "encoding", "a character GBK cannot write: refused, nothing written");
  const wide = idOf("wide.csv");
  configOf((await get(`/generated/${wide}.html`)).body);
  assert.ok((await edit(wide, { kind: "cell", n: 1, h: (await rowAt(wide, 1)).h, col: 1, words: "二" })).ok);
  assert.deepEqual(await bytes("wide.csv"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("a,b\r\n1,二\r\n", "utf16le")]), "UTF-16 with its BOM");
  assert.ok((await edit(wide, { kind: "insert" })).ok);
  assert.deepEqual(await bytes("wide.csv"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("a,b\r\n1,二\r\n,\r\n", "utf16le")]), "a row put in UTF-16");

  // A JSONL: a value replaced in its line (beside a big integer, the second of a key written twice), its kind kept.
  const log = idOf("log.jsonl");
  const logPage = configOf((await get(`/generated/${log}.html`)).body);
  const line1 = logPage.first.rows[0];
  const second = await edit(log, { kind: "cell", n: 1, h: line1.h, path: [3], words: "B" });
  assert.ok(second.ok, JSON.stringify(second));
  assert.equal((await text("log.jsonl")).split("\n")[0], '{"id":1, "big":12345678901234567890,"k":"a","k":"B","msg":"\\u4f60\\u597d"}', "the second k alone; the big integer, the space, the order as they were");
  const number = await edit(log, { kind: "cell", n: 1, h: second.rows[0].h, path: [0], words: "12345678901234567891" });
  assert.equal((await text("log.jsonl")).split("\n")[0], '{"id":12345678901234567891, "big":12345678901234567890,"k":"a","k":"B","msg":"\\u4f60\\u597d"}', "a number's digits as typed");
  const ascii = await edit(log, { kind: "cell", n: 1, h: number.rows[0].h, path: [4], words: "再见" });
  assert.match((await text("log.jsonl")).split("\n")[0], /"msg":"\\u518d\\u89c1"\}$/, "a string written as the one it replaced was: \\u escapes");
  const renamed = await edit(log, { kind: "key", n: 1, h: ascii.rows[0].h, path: [1], words: "大" });
  assert.match((await text("log.jsonl")).split("\n")[0], /, "\\u5927":12345678901234567890,/, "a key renamed, its value untouched");
  const addKey = await edit(log, { kind: "cell", n: 1, h: renamed.rows[0].h, path: [], add: "level", words: "warn" });
  assert.ok(addKey.ok, JSON.stringify(addKey));
  assert.match((await text("log.jsonl")).split("\n")[0], /"msg":"\\u518d\\u89c1","level":"warn"\}$/, "a key added after the last, its separators the line's own");
  assert.equal((await edit(log, { kind: "cell", n: 4, h: logPage.first.rows[3].h, path: [1], words: "x" })).reason, "value", "an array is edited a value at a time");
  const nested = await edit(log, { kind: "cell", n: 4, h: logPage.first.rows[3].h, path: [1, 0], words: "甲" });
  assert.ok(nested.ok);
  const user = await edit(log, { kind: "cell", n: 4, h: nested.rows[0].h, path: [2, 0], words: "李四" });
  assert.equal((await text("log.jsonl")).split("\n")[3], '{"id":2,"tags":["甲","y"],"user":{"name":"李四"}}', "values in an array and in an object, by their places");
  void user;
  // A bad line written whole; an empty one filled.
  const bad = logPage.first.rows[1];
  assert.equal((await edit(log, { kind: "cell", n: 2, h: bad.h, path: [0], words: "x" })).reason, "bad", "a bad line has no values: written whole");
  const fixed = await edit(log, { kind: "line", n: 2, h: bad.h, words: '{"bad":false}' });
  assert.ok(fixed.ok);
  assert.deepEqual(fixed.rows[0].tree, ["o", [["bad", ["b", false]]]], "the line reads now");
  assert.equal((await edit(log, { kind: "line", n: 3, h: logPage.first.rows[2].h, words: "a\nb" })).reason, "line", "a line break would make two lines: refused");
  assert.ok((await edit(log, { kind: "line", n: 3, h: logPage.first.rows[2].h, words: "{}" })).ok);
  const logNow = (await text("log.jsonl")).split("\n");
  assert.deepEqual([logNow[1], logNow[2], logNow.length], ['{"bad":false}', "{}", 5], "each line its own, the last line ending kept");
  const newLine = await edit(log, { kind: "insert" });
  assert.equal(newLine.n, 5);
  assert.ok((await text("log.jsonl")).endsWith("}\n{}\n"), "a new line: {} and the file's line ending");
  const filledLine = await edit(log, { kind: "cell", n: 5, h: newLine.rows[0].h, path: [], add: "id", words: "3" });
  assert.ok((await text("log.jsonl")).endsWith('\n{"id":3}\n'), "an empty object's first key");
  void filledLine;
  // Astra's review of 2026-12-12, Medium 2: a value's and a key's characters that change alone, the others as the line spells
  // them (its escapes kept); a value read as the same words writes nothing.
  const BS = "\\";
  const escaped = idOf("escaped.jsonl");
  const escapedRow = configOf((await get(`/generated/${escaped}.html`)).body).first.rows[0];
  const lastOnly = await edit(escaped, { kind: "cell", n: 1, h: escapedRow.h, path: [0], words: "abD" });
  assert.ok(lastOnly.ok, JSON.stringify(lastOnly));
  assert.equal(await text("escaped.jsonl"), `{"k${BS}u0065y":"a${BS}u0062D","url":"http:${BS}/${BS}/a${BS}/b","n":1}\n`, "its last character alone: the escape of b kept");
  const slashes = await edit(escaped, { kind: "cell", n: 1, h: lastOnly.rows[0].h, path: [1], words: "http://a/c" });
  assert.equal(await text("escaped.jsonl"), `{"k${BS}u0065y":"a${BS}u0062D","url":"http:${BS}/${BS}/a${BS}/c","n":1}\n`, "escaped slashes kept");
  const keyEdit = await edit(escaped, { kind: "key", n: 1, h: slashes.rows[0].h, path: [0], words: "keys" });
  assert.equal(await text("escaped.jsonl"), `{"k${BS}u0065ys":"a${BS}u0062D","url":"http:${BS}/${BS}/a${BS}/c","n":1}\n`, "a key's escape kept");
  const sameWords = await edit(escaped, { kind: "cell", n: 1, h: keyEdit.rows[0].h, path: [0], words: "abD" });
  assert.ok(sameWords.ok && sameWords.same, JSON.stringify(sameWords));
  // CRLF and a last line with no line ending; separators with spaces.
  const small = idOf("small.jsonl");
  const smallPage = configOf((await get(`/generated/${small}.html`)).body);
  assert.ok((await edit(small, { kind: "cell", n: 2, h: smallPage.first.rows[1].h, path: [], add: "b", words: "y" })).ok);
  assert.equal(await text("small.jsonl"), '{"a": 1, "b": "x"}\r\n{"a": 2, "b": "y"}', "a key added as the line writes its keys, no line ending added");
  assert.ok((await edit(small, { kind: "insert" })).ok);
  assert.equal(await text("small.jsonl"), '{"a": 1, "b": "x"}\r\n{"a": 2, "b": "y"}\r\n{}', "CRLF before the new last line");

  // A row changed outside: refused, the row there now said; one moved by a row put in above: found where it went.
  // (Its neighbours as a page sends them: the rows beside it it saw; the header's hash above the first.)
  const outside = idOf("orders.csv");
  const nearOf = async (n) => {
    const shown = await rows(outside, { from: 0, count: 20 });
    return { prev: n === 1 ? shown.hh ?? "" : shown.rows.find((row) => row.n === n - 1)?.h ?? "", next: shown.rows.find((row) => row.n === n + 1)?.h ?? "" };
  };
  const row1 = await rowAt(outside, 1);
  const near1 = await nearOf(1);
  const was = await text("orders.csv");
  await fs.writeFile(path.join(root, "orders.csv"), was.replace("1,广州,12.5", "1,深圳,12.5"));
  const clash = await edit(outside, { kind: "cell", n: 1, h: row1.h, ...near1, col: 1, words: "佛山", seen: "广州" });
  assert.equal(clash.reason, "changed", "the row changed outside since the page saw it");
  assert.deepEqual(clash.row.cells.slice(0, 2), ["1", "深圳"], "the row as the file holds it now, for the card");
  assert.equal(clash.line, "1,深圳,12.5,\"抬头\"", "and its words, for the card");
  assert.equal((await edit(outside, { kind: "cell", n: 1, h: row1.h, ...near1, col: 1, words: "佛山", seen: "广州", force: true })).reason, "changed", "no force: a row is never written by its number alone");
  const forced = await edit(outside, { kind: "cell", n: clash.row.n, h: clash.row.h, col: 2, words: "99", version: null });
  assert.ok(forced.ok, "保留我的: written over the row the card shows, by its hash");
  assert.match(await text("orders.csv"), /\r\n1,深圳,99,/);
  const row3 = await rowAt(outside, 3);
  const near3 = await nearOf(3);
  const now = await text("orders.csv");
  await fs.writeFile(path.join(root, "orders.csv"), now.replace("\r\n1,深圳", "\r\n0,外部加的一行,,,\r\n1,深圳"));
  const moved = await edit(outside, { kind: "cell", n: 3, h: row3.h, ...near3, col: 1, words: "南京" });
  assert.ok(moved.ok, JSON.stringify(moved));
  assert.equal(moved.n, 4, "found a row down, where the row put in above moved it");
  assert.equal((await rowAt(outside, 4)).cells[1], "南京");

  // A sort and a filter after a write: the row in or out as it reads now, moved where it sorts.
  const sorted = await rows(outside, { view: { sort: { col: 0, desc: true } } });
  assert.deepEqual(sorted.rows.map((row) => row.cells[0]), ["3", "2", "1", "0", ""], "the row put at the end emptied again by 撤销: last");
  const filter = { filters: [{ col: 1, op: "is", value: "南京" }] };
  assert.equal((await rows(outside, { view: filter })).total, 1);
  const top = sorted.rows[0];
  await edit(outside, { kind: "cell", n: top.n, h: top.h, col: 0, words: "-1" });
  assert.deepEqual((await rows(outside, { view: { sort: { col: 0, desc: true } } })).rows.map((row) => row.cells[0]), ["2", "1", "0", "-1", ""], "sorted again by its new value");
  const nanjing = (await rows(outside, { view: filter })).rows[0];
  await edit(outside, { kind: "cell", n: nanjing.n, h: nanjing.h, col: 1, words: "苏州" });
  assert.equal((await rows(outside, { view: filter })).total, 0, "filtered out by its new words");
  assert.equal((await rows(outside, { view: { filters: [{ col: 1, op: "is", value: "苏州" }] } })).total, 1, "and into another filter");

  // Its version told, the sidebar's dot not lit (the reader's own write), its history before and after.
  assert.deepEqual(updated, [], "no dot: the reader's own writes");
  const versions = (await post("/__gallery/edit/history", { slug: outside, action: "versions" })).body;
  assert.ok(versions.versions.some((version) => version.by === "reader"), "a version of the reader's");
  assert.ok(versions.versions.some((version) => version.by === "agent"), "the outside write kept before the reader's next edit, as someone else's");
} finally {
  server.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true });
}

// ---------- a cell's field of lines (data-view/editors.mjs areaField): its line breaks as the file has them ----------
// Left as it was: given back as it was (a lone CR, CRLF and LF mixed never rewritten by opening and closing it); changed:
// a cell all of CRLF gets them back, one of a lone CR or of breaks mixed is written LF, said on the card as it opens; the
// caret at the words' end (their LF length) when opened by a key.
{
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
  const saved = { window: globalThis.window, document: globalThis.document, Node: globalThis.Node, getSelection: globalThis.getSelection, requestAnimationFrame: globalThis.requestAnimationFrame };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, Node: dom.window.Node, getSelection: () => dom.window.getSelection(), requestAnimationFrame: (run) => setTimeout(run, 0) });
  try {
    const { areaField } = await import("../../src/editor/page/data-view/editors.mjs");
    const open = (text) => {
      const card = document.body.appendChild(document.createElement("div"));
      let said = null;
      const field = areaField(card, { text, now: true, onDone: (done) => (said = done) });
      return { card, field, said: () => said };
    };
    for (const [name, text, typed, written, noted] of [
      ["CRLF", "a\r\nb", "a\nb\nc", "a\r\nb\r\nc", false],
      ["LF", "a\nb", "a\nb\nc", "a\nb\nc", false],
      ["a lone CR", "a\rb", "a\nb!", "a\nb!", true],
      ["CRLF and LF", "a\r\nb\nc", "a\nb\nc!", "a\nb\nc!", true],
      ["CR, CRLF", "x\r\r\ny", "x\n\ny!", "x\n\ny!", true],
    ]) {
      const same = open(text);
      assert.equal(getSelection().anchorOffset, text.replace(/\r\n?/g, "\n").length, `${name}: the caret at the words' end`);
      same.field.finish({ close: true });
      assert.equal(same.said().words, text, `${name}: opened and closed, given back as it was`);
      assert.equal(Boolean(same.card.querySelector(".dv-area-note")), noted, `${name}: ${noted ? "said" : "nothing said"} on the card`);
      const changed = open(text);
      changed.field.area.textContent = typed;
      changed.field.finish({ close: true });
      assert.equal(changed.said().words, written, `${name}: changed`);
    }
  } finally {
    Object.assign(globalThis, saved);
  }
}

console.log("Checked writing a local folder's CSV and JSONL a cell at a time: cells quoted by the dialect (comma, semicolon, tab, single quotes, none), GBK and UTF-16 written as they are, a JSON value replaced in its line beside big integers and a key written twice, \\u escapes kept, keys renamed and added, a bad line written whole, rows put at the end and taken out with BOMs, CRLF and a last line kept, 撤销 and 重做 byte for byte, the row index moved and halted, a row changed outside refused and one moved found, sorts and filters after a write, the history before and after; a cell's field of lines given back as it was unless changed (a lone CR, breaks mixed: said), CRLF kept.");

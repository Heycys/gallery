import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PASTE_BYTES, PASTE_CELLS, createDataDocs } from "../../src/server/folder-data.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { createRowIndex, rule } from "../../src/server/row-index.mjs";
import { JSDOM } from "jsdom";
import { createPaste } from "../../src/editor/page/data-view/paste.mjs";
import { parseTsv, tableOf } from "../../src/shared/grid/clipboard.mjs";
import { createWriter } from "../../src/editor/page/data-view/writer.mjs";
import { countSaid } from "../../src/editor/page/data-view/model.mjs";
import { t } from "../../src/shared/i18n/index.mjs";
import { eolOf, lineEnding } from "../../src/formats/csv/index.mjs";
import { storeWriter } from "./fixtures/data-writes.mjs";

// A block of a CSV's cells pasted (MF-14; docs/folders.md "Pasting a block"):
// the clipboard's text read as TSV (Excel's, Sheets', Numbers', Gallery's own: a quoted cell holding line breaks and tabs,
// CRLF, a last line ending); then through a folder's runtime: the block's rows written in one splice of many cuts, every
// other byte the same (a BOM, CRLF, quoted cells, a last line with no line ending, GBK, a semicolon's dialect), rows put
// after the last, as wide as the file's; all or nothing (a cell the encoding cannot spell, a cell changed outside, a record
// whose quotes break RFC 4180: none written, each such cell named); the limits (10,000 cells, 4 MiB); 撤销 and 重做 one step,
// byte for byte, its rows put after the last taken away and put again; a step whose rows moved on refused; the same request
// answered again, not written twice; a sort's rows after a paste; a file seen appended to a moment ago (a longer paste held,
// one of the same length written in place); a large write's progress told on the page's stream; the index's editedMany.
// The page's paste (paste.mjs, writer.mjs as they are, in jsdom; the review of MF-14's fixes): its place in the writes'
// queue taken at Ctrl+V (Ctrl+Z after it undoes it), the record each row of its answer was asked as (a field on a row it
// moved writes its own record), 撤销 refused for a while kept to try again, a sorted view's rows of one reading or none,
// a block past the limit said from its text alone.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-paste-")));
const TOKEN = "p".repeat(32);
const quiet = { warn() {}, info() {} };

// ---------- the clipboard's text as TSV; its table (text/html) ----------
{
  assert.deepEqual(parseTsv("a\tb\nc\td\n"), [["a", "b"], ["c", "d"]], "rows by line endings, cells by tabs, one last line ending dropped");
  assert.deepEqual(parseTsv("a\tb\r\nc\td\r\n"), [["a", "b"], ["c", "d"]], "CRLF");
  assert.deepEqual(parseTsv("a\tb\rc\td"), [["a", "b"], ["c", "d"]], "a CR alone (Numbers on an old Mac)");
  assert.deepEqual(parseTsv('"two\nlines"\tx\n"say ""hi""\nbye"\ty'), [["two\nlines", "x"], ['say "hi"\nbye', "y"]], "a quoted cell (it holds a line break): its line breaks and doubled quotes");
  assert.deepEqual(parseTsv('"a\tb"\tc'), [["a\tb", "c"]], "a tab inside quotes");
  // Excel and Sheets quote a cell only when it holds a tab or a line break (MF-14's review, its #8): any other as it is.
  assert.deepEqual(parseTsv('"Hello"\tx\r\n'), [['"Hello"', "x"]], "a quoted title: its quotes kept");
  assert.deepEqual(parseTsv('""\tx\r\n'), [['""', "x"]], "two quotes alone: kept");
  assert.deepEqual(parseTsv('"say ""hi"""\t5" screen'), [['"say ""hi"""', '5" screen']], "doubled quotes and no line break, a bare quote beside: as it is");
  assert.deepEqual(parseTsv('"say ""hi"""\ty'), [['say "hi"', "y"]], "every quote doubled inside quotes, none bare: read as LibreOffice writes it (the text alone cannot tell it from Excel's)");
  assert.deepEqual(parseTsv('5" screen\tx'), [['5" screen', "x"]], "a quote not at a cell's start: as it is");
  assert.deepEqual(parseTsv('"open\tx'), [['"open', "x"]], "a quote that never closes: as it is");
  assert.deepEqual(parseTsv('"a"b\tc'), [['"a"b', "c"]], "a quote closed before something other than a tab or a line ending: as it is");
  assert.deepEqual(parseTsv('Pen\t6"\r\n"\t8"\r\n"\t9"\r\n'), [["Pen", '6"'], ['"', '8"'], ['"', '9"']], "ditto marks: never two cells read as one across a tab (the block a rectangle)");
  assert.deepEqual(parseTsv('"Tall\t6"\r\nx\ty\r\n'), [['"Tall', '6"'], ["x", "y"]], "an open quote and an inch mark: two cells");
  assert.deepEqual(parseTsv('"""Hello"""\tx\n""""\t"a\nb"\n'), [['"Hello"', "x"], ['"', "a\nb"]], "quoted as LibreOffice quotes (every cell with a quote quoted, doubled): read so");
  assert.deepEqual(parseTsv("a\t\tc\n\n"), [["a", "", "c"], [""]], "an empty cell; a blank line before the last line ending is a row of one empty cell");
  assert.deepEqual(parseTsv("only"), [["only"]], "one cell");
  assert.deepEqual(parseTsv(""), [[""]], "nothing: one empty cell");
  assert.deepEqual(parseTsv("a\tb\nc"), [["a", "b"], ["c"]], "ragged: as it came");
  // Real clipboards (tests/unit/fixtures/paste/spreadsheet-clipboards.json: Excel 365's UnicodeText and HTML Format, Google
  // Sheets' text/plain and text/html): the table read gives the block the sheet held; its text alone the same block, but
  // Sheets' whose last rows are empty (its text has no line ending after the last row: the review's #13, the table keeps them).
  const { DOMParser } = new JSDOM("").window;
  const clipboards = JSON.parse(await fs.readFile(new URL("./fixtures/paste/spreadsheet-clipboards.json", import.meta.url), "utf8"));
  for (const [app, cases] of Object.entries({ excel: clipboards.excel, sheets: clipboards.sheets })) {
    for (const [name, { cells, plain, html }] of Object.entries(cases)) {
      assert.deepEqual(tableOf(html, DOMParser), cells, `${app} ${name}: its table`);
      if (app === "sheets" && cells.at(-1).every((each) => each === "") && cells.length > 1 && cells.at(-1).length === 1) assert.deepEqual(parseTsv(plain), cells.slice(0, -1), `${app} ${name}: its text loses the last empty row`);
      else assert.deepEqual(parseTsv(plain), cells, `${app} ${name}: its text, the same block`);
    }
  }
  assert.deepEqual(clipboards.excel["quoted words"].cells, [['"Hello"', "x"], ['5" screen', '"a"b']], "the fixture: Excel's quoted words");
  assert.deepEqual(clipboards.excel["tab and newline"].cells[0], ["x\ty", 'say "hi"\nbye'], "the fixture: a tab, a line break in a cell");
  assert.deepEqual(clipboards.excel["trailing empty"].cells, [["a", "", ""], ["b", "c", ""]], "the fixture: trailing empty cells");
  // A table's markup as other sources write it: merged cells spread (their words in the first), a cell's <br>, <p>s, white
  // space; a script never run, its words not taken; words outside the table (a page's selection): its text instead.
  assert.deepEqual(tableOf('<table><tr><td colspan="2">a</td><td rowspan="2">b</td></tr><tr><td>c</td><td>d</td></tr></table>', DOMParser), [["a", "", "b"], ["c", "d", ""]], "colspan and rowspan as Excel's text writes them");
  assert.deepEqual(tableOf("<table><tr><td>\n  one\n  two<br>\n  three </td><td><p>p1</p><p>p2</p></td><td style='white-space:pre'> a  b </td></tr></table>", DOMParser), [["one two\nthree", "p1\np2", " a  b "]], "the markup's spaces one, a <br> and the bounds of <p>s line breaks, pre kept");
  assert.deepEqual(tableOf("<table><tr><td>x<script>globalThis.ran = 1</script></td></tr></table>", DOMParser), [["x"]], "a script's words not taken");
  assert.equal(globalThis.ran, undefined, "nor run");
  assert.equal(tableOf("<p>see</p><table><tr><td>x</td></tr></table>", DOMParser), null, "words outside the table: its text instead");
  assert.equal(tableOf("<b>no table</b>", DOMParser), null, "no table");
  // Word's table (its clipboard's markup as Word 365 writes it, its cells' paragraphs): an empty cell is a paragraph of
  // Word's mark alone (<o:p>&nbsp;</o:p>): "", never U+00A0 (the review of MF-14's fixes, its #7); its mso-spacerun spaces.
  const word = "<html xmlns:o=\"urn:schemas-microsoft-com:office:office\"><body lang=ZH-CN>\r\n<!--StartFragment-->\r\n\r\n<table class=MsoNormalTable border=0 cellspacing=0 cellpadding=0>\r\n"
    + " <tr style='mso-yfti-irow:0;mso-yfti-firstrow:yes'>\r\n"
    + "  <td width=185 valign=top><p class=MsoNormal><span lang=EN-US>name<o:p></o:p></span></p>\r\n  </td>\r\n"
    + "  <td width=185 valign=top><p class=MsoNormal><span lang=EN-US><o:p>&nbsp;</o:p></span></p>\r\n  </td>\r\n"
    + "  <td width=185 valign=top><p class=MsoNormal><span lang=EN-US>note<o:p></o:p></span></p>\r\n  </td>\r\n </tr>\r\n"
    + " <tr style='mso-yfti-irow:1'>\r\n"
    + "  <td width=185 valign=top><p class=MsoNormal><span lang=EN-US>a<span style='mso-spacerun:yes'>\u00a0\r\n  </span>b<o:p></o:p></span></p>\r\n  </td>\r\n"
    + "  <td width=185 valign=top><p class=MsoNormal><span lang=EN-US><o:p>&nbsp;</o:p></span></p>\r\n  </td>\r\n"
    + "  <td width=185 valign=top><p class=MsoNormal><span lang=EN-US><span\r\n  style='mso-spacerun:yes'>\u00a0</span>lead<o:p></o:p></span></p>\r\n  </td>\r\n </tr>\r\n"
    + " <tr style='mso-yfti-irow:2;mso-yfti-lastrow:yes'>\r\n"
    + "  <td width=185 valign=top><p class=MsoNormal><span lang=EN-US>p1<o:p></o:p></span></p>\r\n  <p class=MsoNormal><span lang=EN-US>p2<o:p></o:p></span></p>\r\n  </td>\r\n"
    + "  <td width=185 valign=top><p class=MsoNormal><span lang=EN-US>x<o:p></o:p></span></p>\r\n  </td>\r\n"
    + "  <td width=185 valign=top><p class=MsoNormal><span lang=EN-US><o:p>&nbsp;</o:p></span></p>\r\n  </td>\r\n </tr>\r\n</table>\r\n\r\n<!--EndFragment-->\r\n</body>\r\n\r\n</html>";
  assert.deepEqual(tableOf(word, DOMParser), [["name", "", "note"], ["a  b", "", " lead"], ["p1\np2", "x", ""]], "Word's table: its empty cells empty, its paragraphs lines, its spacerun spaces");
  assert.deepEqual(tableOf("<table><tr><td><p>x<o:p></o:p></p><p><o:p>&nbsp;</o:p></p><p>y<o:p></o:p></p></td></tr></table>", DOMParser), [["x\ny"]], "an empty paragraph between two: no line of its own");
  assert.deepEqual(tableOf("<table><tr><td><br></td><td>&nbsp;</td><td><p><span style='mso-spacerun:yes'>&nbsp;&nbsp;</span></p></td><td><p>&nbsp;<img src=x></p></td></tr></table>", DOMParser), [["", "\u00a0", "  ", "\u00a0"]], "a cell of one <br>: empty; a cell's own &nbsp; (Excel's <td>&nbsp;</td>), spacerun spaces, a paragraph with a picture: kept");
  assert.equal(tableOf(`<table><tr><td colspan="1000" rowspan="300">x</td></tr>${"<tr></tr>".repeat(299)}</table>`, DOMParser), null, "merged cells past 10,000: its text instead");
  assert.deepEqual(tableOf("<table><tr><td>a</td></tr><tr></tr><tr><td>b</td></tr></table>", DOMParser), [["a"], [""], ["b"]], "an empty <tr>: a row of one empty cell, as Excel's text writes it");
  assert.equal(tableOf(`<table>${"<tr></tr>".repeat(20000)}</table>`, DOMParser), null, "20,000 empty <tr>s: each a cell, past 10,000, its text instead (the review of MF-14's fixes, its #11)");
}

// ---------- the index moved by many rows at once ----------
{
  const file = path.join(temporary, "many.csv");
  const lines = Array.from({ length: 3000 }, (_, at) => `${at},v${at}`);
  await fs.writeFile(file, `${lines.join("\n")}\n`);
  const index = createRowIndex({ file, cut: rule({ quote: 34 }), chunk: 256 });
  await index.run();
  assert.ok(index.checkpoints > 4);
  // Rows 10, 1000 and 2500 longer, shorter, longer.
  let text = await fs.readFile(file, "utf8");
  const swap = (row, words) => {
    const start = text.indexOf(`\n${row},v${row}\n`) + 1;
    text = `${text.slice(0, start)}${words}${text.slice(start + `${row},v${row}`.length)}`;
  };
  swap(10, "10,a much longer value");
  swap(1000, "1000,");
  swap(2500, "2500,longer again");
  await fs.writeFile(file, text);
  index.editedMany([{ row: 10, delta: "10,a much longer value".length - "10,v10".length }, { row: 1000, delta: -4 }, { row: 2500, delta: "2500,longer again".length - "2500,v2500".length }]);
  for (const row of [9, 10, 11, 999, 1000, 1001, 2499, 2500, 2999]) {
    const [found] = await index.read(row, 1);
    assert.equal(found.bytes.toString(), text.split("\n")[row], `row ${row} read where it is now`);
  }
}

// ---------- through a folder's runtime ----------
const root = path.join(temporary, "folder");
const state = path.join(temporary, "state");
const files = {
  "p.csv": '\uFEFFid,name,city,note\r\n1,a,x,"q, 1"\r\n2,b,y,\r\n3,c,z,"two\r\nlines"\r\n4,d,w,plain\r\n',
  "semi.csv": "a;b\n1;x\n2;y",
  "gbk.csv": Buffer.concat([Buffer.from([0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xbc, 0xdb, 0xb8, 0xf1, 0x0d, 0x0a]), Buffer.from([0xc6, 0xbb, 0xb9, 0xfb, 0x2c, 0x33, 0x0d, 0x0a]), Buffer.from([0xc0, 0xe6, 0x2c, 0x34, 0x0d, 0x0a])]), // 名称,价格 / 苹果,3 / 梨,4
  "odd.csv": 'a,b,c\n1,x"y"z,w\n2,p,q\n',
  "sort.csv": `k,v\n${Array.from({ length: 50 }, (_, at) => `${at + 1},${String(at + 1).padStart(3, "0")}`).join("\n")}\n`,
  "limits.csv": "a,b\n1,2\n",
  "log.jsonl": '{"a":1}\n{"a":2}\n',
};
for (const [name, data] of Object.entries(files)) await fs.writeFile(path.join(root, name), data).catch(async () => {
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, name), data);
});
const runtime = createFolderRuntime({ id: "fp-pa0001", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.keepAliveTimeout = 60000;
const origin = `http://127.0.0.1:${server.address().port}`;
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const get = (route) => fetch(`${origin}${route}`).then((response) => response.json());
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const window = (doc, view = null) => get(`/__gallery/folder/rows?doc=${doc}&from=0&count=200${view ? `&view=${encodeURIComponent(JSON.stringify(view))}` : ""}`);
const bytes = (name) => fs.readFile(path.join(root, name));
const text = async (name) => (await bytes(name)).toString("utf8");
const step = (slug, id) => post("/__gallery/folder/data-edit", { slug, step: id }).then((answer) => answer.body);
let requests = 0;
// A paste as the page sends it: the block's rows `cells` ({ n: [[col, words]] }) named by what the window shows (each row's
// hash, the ones beside it, the version), the rows after the last `append`.
async function paste(slug, cells, { append = null, shown = null, request = null, version = null } = {}) {
  const seen = shown ?? (await window(slug));
  const byN = new Map(seen.rows.map((row) => [row.n, row]));
  const hashOf = (n) => (n === 0 ? seen.hh ?? "" : byN.get(n)?.h ?? "");
  const rows = Object.entries(cells).map(([n, list]) => ({
    n: Number(n), h: byN.get(Number(n))?.h ?? "", prev: hashOf(Number(n) - 1), next: hashOf(Number(n) + 1), version: version ?? seen.version,
    cells: list.map(([col, words]) => ({ col, words, seen: byN.get(Number(n))?.cells?.[col] ?? null })),
  }));
  const last = seen.rows.at(-1);
  const op = { kind: "paste", request: request ?? `paste-${++requests}-${Date.now()}`, gen: seen.gen, rows, append: append ? { after: last ? { n: last.n, h: last.h } : null, ...append } : null };
  return (await post("/__gallery/folder/data-paste", { slug, op })).body;
}

try {
  // ---------- a block: its cells alone, one write, one step ----------
  const p = idOf("p.csv");
  const before = await bytes("p.csv");
  const block = await paste(p, { 1: [[1, "A"], [2, "X, comma"]], 2: [[1, "B"], [2, "Y"]], 3: [[3, "three"]] });
  assert.equal(block.ok, true, JSON.stringify(block));
  assert.equal(block.type, "batch");
  assert.equal(await text("p.csv"), '\uFEFFid,name,city,note\r\n1,A,"X, comma","q, 1"\r\n2,B,Y,\r\n3,c,z,"three"\r\n4,d,w,plain\r\n', "its cells alone: quoted where they must be (a quoted cell stays quoted), the BOM, CRLF and the rest as they were");
  assert.deepEqual(block.rows.map((row) => [row.n, row.cells]), [[1, ["1", "A", "X, comma", "q, 1"]], [2, ["2", "B", "Y", ""]], [3, ["3", "c", "z", "three"]]], "each row written as it reads now");
  assert.ok(block.rows.every((row) => typeof row.h === "string"), "each its hash (the page's next edit names it)");
  assert.equal(typeof block.back, "string", "one step of the journal");
  const pasted = await bytes("p.csv");
  const undone = await step(p, block.back);
  assert.equal(undone.ok, true, JSON.stringify(undone));
  assert.equal(undone.type, "batch");
  assert.deepEqual(await bytes("p.csv"), before, "撤销: the whole paste, byte for byte");
  const redone = await step(p, undone.back);
  assert.equal(redone.ok, true, JSON.stringify(redone));
  assert.deepEqual(await bytes("p.csv"), pasted, "重做: the whole paste again, byte for byte");
  assert.equal((await step(p, block.back)).reason, "moved-on", "a step taken once is gone");

  // The same request sent again (its answer lost): answered again, not written twice.
  const once = await paste(p, { 4: [[1, "D1"]] }, { request: "paste-request-same-01" });
  assert.ok(once.ok);
  const after = await bytes("p.csv");
  const again = await paste(p, { 4: [[1, "D2"]] }, { request: "paste-request-same-01" });
  assert.equal(again.again, true, "the receipt's answer");
  assert.deepEqual(await bytes("p.csv"), after, "not written again");
  // Nothing changes: same, nothing written, no step.
  const same = await paste(p, { 4: [[1, "D1"]] });
  assert.deepEqual([same.ok, same.same], [true, true]);

  // ---------- rows put after the last ----------
  const withRows = await bytes("p.csv");
  const grown = await paste(p, { 4: [[2, "w2"], [3, "last"]] }, { append: { col: 2, rows: [["r5", "n5"], ["r6"]] } });
  assert.equal(grown.ok, true, JSON.stringify(grown));
  assert.equal(await text("p.csv"), `${withRows.toString("utf8").replace("4,D1,w,plain\r\n", "4,D1,w2,last\r\n")},,r5,n5\r\n,,r6,\r\n`, "rows as wide as the file's, the cells before the block's first empty, its line endings the file's");
  assert.deepEqual(grown.put, { n: 5, count: 2 });
  assert.equal(grown.total, 6);
  assert.deepEqual(grown.rows.map((row) => row.n), [4, 5, 6]);
  const grownBytes = await bytes("p.csv");
  const shrunk = await step(p, grown.back);
  assert.ok(shrunk.ok, JSON.stringify(shrunk));
  assert.deepEqual(shrunk.taken, { n: 5, count: 2 });
  assert.deepEqual(await bytes("p.csv"), withRows, "撤销: the rows put after the last taken away, the row before as it was");
  assert.equal((await window(p)).total, 4);
  assert.ok((await step(p, shrunk.back)).ok);
  assert.deepEqual(await bytes("p.csv"), grownBytes, "重做: put again");
  assert.equal((await window(p)).total, 6);
  // A file with no line ending after its last row: the rows put after it so too.
  const semi = idOf("semi.csv");
  const semiPasted = await paste(semi, { 2: [[1, "Y"]] }, { append: { col: 0, rows: [["3", "z"], ["4"]] } });
  assert.ok(semiPasted.ok, JSON.stringify(semiPasted));
  assert.equal(await text("semi.csv"), "a;b\n1;x\n2;Y\n3;z\n4;", "a line ending before each new row, none after the last");
  assert.ok((await step(semi, semiPasted.back)).ok);
  assert.equal(await text("semi.csv"), files["semi.csv"], "撤销: byte for byte");
  // The file's end moved on since the page read it (another program put a row after the last): refused, nothing written.
  const shownSemi = await window(semi);
  await fs.appendFile(path.join(root, "semi.csv"), "\n9;outside");
  const ended = await paste(semi, {}, { shown: shownSemi, append: { col: 0, rows: [["5", "five"]] } }).catch((error) => ({ error }));
  assert.equal(ended.ok, false);
  assert.equal(await text("semi.csv"), `${files["semi.csv"]}\n9;outside`, "nothing written");

  // ---------- all or nothing ----------
  // GBK: a character it has no bytes for; every other cell of the paste not written either.
  const gbk = idOf("gbk.csv");
  const gbkBefore = await bytes("gbk.csv");
  const spelt = await paste(gbk, { 1: [[0, "香蕉"], [1, "😀"]], 2: [[0, "桃"], [1, "5"]] });
  assert.equal(spelt.ok, false);
  assert.equal(spelt.reason, "cells");
  assert.deepEqual(spelt.cells, [{ n: 1, col: 1, reason: "encoding" }], "the one cell, and why");
  assert.deepEqual(await bytes("gbk.csv"), gbkBefore, "nothing written");
  const gbkPasted = await paste(gbk, { 1: [[0, "香蕉"], [1, "6"]], 2: [[0, "桃"], [1, "5"]] });
  assert.ok(gbkPasted.ok, JSON.stringify(gbkPasted));
  assert.deepEqual(await bytes("gbk.csv"), Buffer.concat([Buffer.from([0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xbc, 0xdb, 0xb8, 0xf1, 0x0d, 0x0a]), Buffer.from([0xcf, 0xe3, 0xbd, 0xb6, 0x2c, 0x36, 0x0d, 0x0a]), Buffer.from([0xcc, 0xd2, 0x2c, 0x35, 0x0d, 0x0a])]), "written in GBK");
  // A record whose quotes break RFC 4180: its cells named (quoted), none of the paste written.
  const odd = idOf("odd.csv");
  const oddAnswer = await paste(odd, { 1: [[0, "9"]], 2: [[0, "8"]] });
  assert.deepEqual([oddAnswer.ok, oddAnswer.reason, oddAnswer.cells], [false, "cells", [{ n: 1, col: 0, reason: "quoted" }]]);
  assert.equal(await text("odd.csv"), files["odd.csv"]);
  // A cell changed outside since the page read it: that cell named (changed), nothing written; another cell of the row
  // changed outside: the paste written over it, that cell kept.
  const pShown = await window(p);
  const pNow = await text("p.csv");
  await fs.writeFile(path.join(root, "p.csv"), pNow.replace("\r\n2,B,Y,\r\n", "\r\n2,B,outside,\r\n"));
  const conflict = await paste(p, { 1: [[1, "AA"]], 2: [[2, "mine"]] }, { shown: pShown });
  assert.deepEqual([conflict.ok, conflict.reason, conflict.cells], [false, "cells", [{ n: 2, col: 2, reason: "changed" }]], "the cell changed outside");
  assert.match(await text("p.csv"), /\r\n1,A,"X, comma"/, "the other row not written either");
  const besides = await paste(p, { 2: [[1, "BB"]] }, { shown: pShown });
  assert.ok(besides.ok, JSON.stringify(besides));
  assert.match(await text("p.csv"), /\r\n2,BB,outside,\r\n/, "another cell of the row changed outside: kept, the paste's written");

  // ---------- the limits ----------
  const limits = idOf("limits.csv");
  const many = await paste(limits, { 1: Array.from({ length: 2 }, (_, col) => [col, "x"]) }, { append: { col: 0, rows: Array.from({ length: PASTE_CELLS / 2 }, () => ["y", "z"]) } });
  assert.deepEqual([many.ok, many.reason], [false, "many"], `more than ${PASTE_CELLS} cells`);
  const large = await paste(limits, { 1: [[0, "x".repeat(PASTE_BYTES + 1)]] });
  assert.deepEqual([large.ok, large.reason, large.cells], [false, "cells", [{ n: 1, col: 0, reason: "large" }]], "a row made longer than 1 MiB: that cell named (MF-14's review, its #3)");
  const much = await paste(limits, {}, { append: { col: 0, rows: Array.from({ length: 5 }, () => ["x".repeat(900_000)]) } });
  assert.deepEqual([much.ok, much.reason], [false, "much"], "more than 4 MiB put in");
  assert.equal(await text("limits.csv"), files["limits.csv"], "nothing written");
  const most = await paste(limits, { 1: [[0, "x"], [1, "y"]] }, { append: { col: 0, rows: Array.from({ length: PASTE_CELLS / 2 - 1 }, (_, at) => [`r${at}`, "z"]) } });
  assert.ok(most.ok, `${PASTE_CELLS} cells: written (${JSON.stringify(most).slice(0, 200)})`);
  assert.equal((await window(limits)).total, PASTE_CELLS / 2);
  assert.ok((await step(limits, most.back)).ok);
  assert.equal(await text("limits.csv"), files["limits.csv"], "撤销 of 5,000 rows put after the last: byte for byte");

  // ---------- a sort's rows after a paste ----------
  const sorted = idOf("sort.csv");
  const view = { sort: { col: 1, desc: true } };
  const top = await window(sorted, view);
  assert.equal(top.rows[0].cells[1], "050");
  const sortPasted = await paste(sorted, { 3: [[1, "999"]], 7: [[1, "000"]], 20: [[1, "500"]] });
  assert.ok(sortPasted.ok, JSON.stringify(sortPasted));
  const resorted = await window(sorted, view);
  assert.deepEqual(resorted.rows.slice(0, 3).map((row) => [row.n, row.cells[1]]), [[3, "999"], [20, "500"], [50, "050"]], "the sort's order made again");
  assert.deepEqual(resorted.rows.at(-1).cells, ["7", "000"]);
  const file = (await text("sort.csv")).split("\n");
  for (const row of resorted.rows) assert.equal(`${row.cells[0]},${row.cells[1]}`, file[row.n], `row ${row.n} read where the file holds it`);

  // ---------- JSONL: its values by top-level key (folder-data-structure.mjs), never by a column's place ----------
  const log = idOf("log.jsonl");
  assert.equal((await post("/__gallery/folder/data-paste", { slug: log, op: { kind: "paste", rows: [{ n: 1, h: "", cells: [{ col: 0, words: "x" }] }] } })).body.reason, "body");
} finally {
  server.close();
  await runtime.close();
}

// ---------- a file seen appended to a moment ago; a large write's progress ----------
{
  const folder = path.join(temporary, "live");
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, "log.csv"), "t,msg\n1,aaa\n2,bbb\n3,ccc\n");
  const big = `id,value\n${Array.from({ length: 400000 }, (_, at) => `${at + 1},value${String(at + 1).padStart(7, "0")}`).join("\n")}\n`; // some 8 MB: two copies' chunks and more
  await fs.writeFile(path.join(folder, "big.csv"), big);
  const live = createFolderRuntime({ id: "fp-pa0002", root: folder, state: path.join(temporary, "live-state"), watch: false, token: TOKEN, logger: quiet });
  await live.ready;
  const store = live.store();
  const said = [];
  const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, write: storeWriter(store), logger: quiet, say: (docId, line) => said.push(line) });
  const id = (name) => store.list().find((doc) => doc.path === name).id;
  const log = id("log.csv");
  await docs.opened(log);
  await fs.appendFile(path.join(folder, "log.csv"), "4,ddd\n");
  assert.equal(await docs.noticed(log), "appended");
  const opOf = async (cells) => {
    const shown = await docs.rows(log);
    const byN = new Map(shown.rows.map((row) => [row.n, row]));
    return { op: { kind: "paste", gen: shown.gen, rows: Object.entries(cells).map(([n, list]) => ({ n: Number(n), h: byN.get(Number(n)).h, prev: byN.get(Number(n) - 1)?.h ?? "", next: byN.get(Number(n) + 1)?.h ?? "", version: shown.version, cells: list.map(([col, words]) => ({ col, words, seen: byN.get(Number(n)).cells[col] })) })) } };
  };
  const longer = await docs.paste(log, await opOf({ 1: [[1, "a longer one"]], 3: [[1, "c"]] }));
  assert.equal(longer.reason, "held", "appended to a moment ago: a paste that changes the file's length held");
  assert.equal(await fs.readFile(path.join(folder, "log.csv"), "utf8"), "t,msg\n1,aaa\n2,bbb\n3,ccc\n4,ddd\n");
  const inode = async () => String((await fs.stat(path.join(folder, "log.csv"), { bigint: true })).ino);
  const was = await inode();
  const several = await docs.paste(log, await opOf({ 1: [[1, "AAA"]], 3: [[1, "CCC"]] }));
  assert.equal(several.reason, "held", "several rows, each of as many bytes: held too (MF-14's review, its #0)");
  const sameLength = await docs.paste(log, await opOf({ 1: [[1, "AAA"]] }));
  assert.ok(sameLength.ok, JSON.stringify(sameLength));
  assert.equal(await fs.readFile(path.join(folder, "log.csv"), "utf8"), "t,msg\n1,AAA\n2,bbb\n3,ccc\n4,ddd\n", "one row of as many bytes: written");
  assert.equal(await inode(), was, "where they stand (the logger's file never renamed over)");
  assert.ok(!said.some((line) => line.startsWith("writing ")), "nothing copied: no progress");
  // A large file's longer paste: copied, how far it has gone told as it goes, the last of it the whole.
  const large = id("big.csv");
  await docs.opened(large);
  const shown = await docs.rows(large, { from: 0, count: 5 });
  const row = (n) => shown.rows.find((each) => each.n === n);
  const grown = await docs.paste(large, { op: { kind: "paste", gen: shown.gen, rows: [1, 2].map((n) => ({ n, h: row(n).h, prev: row(n - 1)?.h ?? "", next: row(n + 1).h, version: shown.version, cells: [{ col: 1, words: `longer value ${n}`, seen: row(n).cells[1] }] })) } });
  assert.ok(grown.ok, JSON.stringify(grown));
  const writing = said.filter((line) => line.startsWith("writing ")).map((line) => JSON.parse(line.slice(8)));
  assert.ok(writing.length >= 1, "its progress told");
  assert.equal(writing.at(-1).done, writing.at(-1).total, "the last of it: the whole");
  assert.equal(writing.at(-1).total, (await fs.stat(path.join(folder, "big.csv"))).size);
  const after = await fs.readFile(path.join(folder, "big.csv"), "utf8");
  assert.equal(after, big.replace("1,value0000001\n2,value0000002\n", "1,longer value 1\n2,longer value 2\n"));
  const back = await docs.edit(large, { step: grown.back });
  assert.ok(back.ok, JSON.stringify(back));
  assert.equal(await fs.readFile(path.join(folder, "big.csv"), "utf8"), big, "撤销: byte for byte");
  docs.close();
  await live.close();
}

// ---------- MF-14's review: what a paste, its 撤销 and 新建一行 do at a file's edges ----------
{
  const folder = path.join(temporary, "edges");
  await fs.mkdir(folder, { recursive: true });
  const big = "z".repeat(900_000);
  const sources = {
    "q.csv": `k,v\n1,${"L".repeat(300)}\n2,b\n3,c\n4,d\n`, // #4
    "openq.csv": 'a,b\n1,"never closed\n2,x\n', // #6: the index ends inside a quote
    "loose.csv": 'a,b\n1,x"y"z\n', // #6: the last row's quotes break RFC 4180
    "one.csv": "v\nx\ny", // #7: one column, no last line ending
    "bare.csv": "v\nx\ny", // #7: the same, its dialect no quote
    "wide.csv": "h1,h2\n1,2,3,4,5\n6,7\n", // #12: a row wider than the header
    "grow.csv": `a,b\n${[1, 2, 3, 4, 5].map((n) => `${n},${big}`).join("\n")}\n`, // #3, #5
    "cr.csv": "name,note\r1,a\r2,b\r", // #9: CRs alone
    "crlater.csv": '"x\ry",z', // #9: no line ending outside quotes yet (its rule's "\n" taken), rows of CRs appended later
    "undo.csv": "k,v\n1,a\n2,b\n3,c\n4,d\n", // 撤销 after other writes
    "swap.csv": `k,v\n${Array.from({ length: 40 }, (_, at) => `${at + 1},v${at + 1}`).join("\n")}\n`, // two rows swapped outside
  };
  for (const [name, data] of Object.entries(sources)) await fs.writeFile(path.join(folder, name), data);
  const edges = createFolderRuntime({ id: "fp-pa0003", root: folder, state: path.join(temporary, "edges-state"), watch: false, token: TOKEN, logger: quiet });
  await edges.ready;
  const store = edges.store();
  const kept = new Map();
  const meta = { read: async (ids) => Object.fromEntries(ids.map((id) => [id, kept.get(id) ?? {}])), change: async (id, patch) => void kept.set(id, { ...(kept.get(id) ?? {}), ...patch }) };
  const make = () => createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta, write: storeWriter(store), logger: quiet });
  let docs = make();
  const id = (name) => store.list().find((doc) => doc.path === name).id;
  const read = (name) => fs.readFile(path.join(folder, name), "utf8");
  const shownOf = async (doc, options = {}) => {
    for (;;) {
      const shown = await docs.rows(doc, { from: 0, count: 50, ...options });
      if (!shown.pending) return shown;
    }
  };
  // A paste as the page sends it (as paste() above, through docs).
  const pasteOn = async (doc, cells, { append = null, shown = null, view = null } = {}) => {
    const seen = shown ?? (await shownOf(doc, view ? { view } : {}));
    const byN = new Map(seen.rows.map((row) => [row.n, row]));
    const rows = Object.entries(cells).map(([n, list]) => ({ n: Number(n), h: byN.get(Number(n)).h, prev: view ? "" : byN.get(Number(n) - 1)?.h ?? "", next: view ? "" : byN.get(Number(n) + 1)?.h ?? "", version: seen.version, cells: list.map(([col, words]) => ({ col, words, seen: byN.get(Number(n)).cells[col] ?? null })) }));
    const last = seen.rows.at(-1);
    return docs.paste(doc, { op: { kind: "paste", gen: seen.gen, rows, append: append ? { after: last ? { n: last.n, h: last.h } : null, ...append } : null } });
  };

  // #4: a sorted view read to its end, a paste of its first row shorter and its last longer, then a row appended outside:
  // the view goes on from where its end is now (each row moved where it stood before the write, never twice).
  const q = id("q.csv");
  await docs.opened(q);
  const view = { sort: { col: 0, desc: true } };
  const qPasted = await pasteOn(q, { 1: [[1, "s"]], 4: [[1, "dddddd"]] }, { view });
  assert.ok(qPasted.ok, JSON.stringify(qPasted));
  await fs.appendFile(path.join(folder, "q.csv"), "5,e\n");
  assert.equal(await docs.noticed(q), "appended");
  const qAfter = await shownOf(q, { view });
  assert.deepEqual(qAfter.rows.map((row) => [row.n, row.cells]), [[5, ["5", "e"]], [4, ["4", "dddddd"]], [3, ["3", "c"]], [2, ["2", "b"]], [1, ["1", "s"]]], "the sorted view after the append: the file's rows, each once");

  // #6: rows put after a last row whose quote never closes, or whose quotes break RFC 4180: refused (a paste's, 新建一行's),
  // the row named, nothing written.
  for (const [name, n] of [["openq.csv", 1], ["loose.csv", 1]]) {
    const doc = id(name);
    await docs.opened(doc);
    const refused = await pasteOn(doc, {}, { append: { col: 0, rows: [["9", "nine"]] } });
    assert.deepEqual([refused.ok, refused.reason, refused.n], [false, "last-quoted", n], `${name}: rows after its last refused (${JSON.stringify(refused)})`);
    const inserted = await docs.edit(doc, { op: { kind: "insert" } });
    assert.deepEqual([inserted.ok, inserted.reason], [false, "last-quoted"], `${name}: 新建一行 refused`);
    assert.equal(await read(name), sources[name], `${name}: nothing written`);
  }

  // #7: one column, no last line ending: its last row left empty is "" (else no row at all); a dialect of no quote refuses it.
  const one = id("one.csv");
  await docs.opened(one);
  await docs.setDialect(one, { header: true }); // one column: its header told (detection cannot)
  const emptied = await pasteOn(one, { 1: [[0, "X"]], 2: [[0, ""]] });
  assert.ok(emptied.ok, JSON.stringify(emptied));
  assert.equal(await read("one.csv"), 'v\nX\n""', "the last row empty: written as an empty quoted cell");
  assert.equal((await shownOf(one)).total, 2, "still two rows");
  assert.ok((await docs.edit(one, { step: emptied.back })).ok);
  assert.equal(await read("one.csv"), sources["one.csv"], "撤销: byte for byte");
  const appendedEmpty = await pasteOn(one, {}, { append: { col: 0, rows: [["n"], [""]] } });
  assert.ok(appendedEmpty.ok, JSON.stringify(appendedEmpty));
  assert.equal(await read("one.csv"), 'v\nx\ny\nn\n""', "rows put after the last, the last of them empty: \"\"");
  assert.equal((await shownOf(one)).total, 4);
  assert.ok((await docs.edit(one, { step: appendedEmpty.back })).ok);
  const insertedOne = await docs.edit(one, { op: { kind: "insert" } });
  assert.ok(insertedOne.ok, JSON.stringify(insertedOne));
  assert.equal(await read("one.csv"), 'v\nx\ny\n""', "新建一行 after a last row of no line ending: \"\"");
  assert.ok((await docs.edit(one, { step: insertedOne.back })).ok);
  const shownOne = await shownOf(one);
  const cellEmptied = await docs.edit(one, { op: { kind: "cell", n: 2, h: shownOne.rows[1].h, col: 0, words: "", gen: shownOne.gen } });
  assert.ok(cellEmptied.ok, JSON.stringify(cellEmptied));
  assert.equal(await read("one.csv"), 'v\nx\n""', "a cell's edit: the same");
  const bare = id("bare.csv");
  await docs.opened(bare);
  await docs.setDialect(bare, { quote: "", header: true });
  const bareRefused = await pasteOn(bare, { 1: [[0, "X"]], 2: [[0, ""]] });
  assert.deepEqual([bareRefused.ok, bareRefused.reason, bareRefused.cells], [false, "cells", [{ n: 2, col: 0, reason: "empty-end" }]], "no quote to write it with: refused, that cell named");
  const bareInsert = await docs.edit(bare, { op: { kind: "insert" } });
  assert.deepEqual([bareInsert.ok, bareInsert.reason], [false, "empty-end"], "新建一行 too");
  assert.equal(await read("bare.csv"), sources["bare.csv"], "nothing written");

  // #12: rows put after the last as wide as the header (never the widest row read), the block's right edge at least.
  const wide = id("wide.csv");
  await docs.opened(wide);
  const narrow = await pasteOn(wide, {}, { append: { col: 0, rows: [["x"]] } });
  assert.ok(narrow.ok, JSON.stringify(narrow));
  assert.equal(await read("wide.csv"), `${sources["wide.csv"]}x,\n`, "the header's width");
  assert.ok((await docs.edit(wide, { step: narrow.back })).ok);
  const wider = await pasteOn(wide, {}, { append: { col: 1, rows: [["p", "q", "r"]] } });
  assert.ok(wider.ok, JSON.stringify(wider));
  assert.equal(await read("wide.csv"), `${sources["wide.csv"]},p,q,r\n`, "the block's right edge past it");

  // #3: a row a paste would make longer than 1 MiB: its cells refused (large), nothing written; a cell's edit too.
  const grow = id("grow.csv");
  await docs.opened(grow);
  const tooLong = await pasteOn(grow, { 1: [[0, "y".repeat(200_000)]] }, { append: { col: 0, rows: [["n", "w".repeat(1_100_000)]] } });
  assert.equal(tooLong.reason, "cells", JSON.stringify(tooLong).slice(0, 300));
  assert.deepEqual(tooLong.cells, [{ n: 1, col: 0, reason: "large" }, { n: 6, col: 0, reason: "large" }, { n: 6, col: 1, reason: "large" }], "each such cell named");
  const growShown = await shownOf(grow);
  const cellTooLong = await docs.edit(grow, { op: { kind: "cell", n: 1, h: growShown.rows[0].h, col: 0, words: "y".repeat(200_000), gen: growShown.gen } });
  assert.deepEqual([cellTooLong.ok, cellTooLong.reason], [false, "large"], "a cell's edit");
  assert.equal(await read("grow.csv"), sources["grow.csv"], "nothing written");
  // #5: what the file grows by counted (rows rewritten at the same length add nothing), past 4 MiB refused at once.
  const swapped = await pasteOn(grow, Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, [[1, "q".repeat(900_000)]]])));
  assert.ok(swapped.ok, `five rows of 900 KB rewritten at their length: written (${JSON.stringify(swapped).slice(0, 200)})`);
  const grown = await pasteOn(grow, {}, { append: { col: 0, rows: Array.from({ length: 5 }, (_, at) => [String(at), big]) } });
  assert.deepEqual([grown.ok, grown.reason], [false, "much"], "4.5 MB of rows after the last");
  assert.ok(grown.added > PASTE_BYTES, "what it would add, told");

  // #9: a file of CRs alone, a cell of two lines pasted into it: still a file of CRs when read anew.
  const cr = id("cr.csv");
  await docs.opened(cr);
  const crPasted = await pasteOn(cr, { 1: [[1, "first line\nsecond line"]], 2: [[1, "plain"]] });
  assert.ok(crPasted.ok, JSON.stringify(crPasted));
  assert.equal(await read("cr.csv"), 'name,note\r1,"first line\nsecond line"\r2,plain\r');
  assert.equal(eolOf(await read("cr.csv")), "\r", "eolOf: the line break inside quotes is the cell's");
  assert.equal(lineEnding('a\r"b\nc"\r'), "\r");
  assert.equal(lineEnding('"b\r\nc"\nd\n'), "\n", "the first line ending outside quotes");
  assert.equal(lineEnding("a\nb", ""), "\n");
  docs.close();
  docs = make(); // a server started again: the file read anew
  const crAgain = await shownOf(cr);
  assert.deepEqual(crAgain.rows.map((row) => row.cells), [["1", "first line\nsecond line"], ["2", "plain"]], "read anew: its two rows");
  assert.ok((await docs.edit(cr, { step: crPasted.back })).reason, "the journal is the server's: gone with it");
  // A file whose line ending was never seen outside quotes, rows ending with CRs alone appended by another program: read anew
  // (the review's fuzz, seed 23: grown on with the rule of "\n" it was one row).
  const later = id("crlater.csv");
  await shownOf(later);
  await fs.appendFile(path.join(folder, "crlater.csv"), "\ra,b\rc,d\r");
  assert.equal(await docs.noticed(later), "rewritten", "its line ending not seen before: read anew, not grown on");
  const laterShown = await shownOf(later);
  const laterAll = [...(Array.isArray(laterShown.header) ? [laterShown.header] : []), ...laterShown.rows.map((row) => row.cells)];
  assert.deepEqual(laterAll, [["x\ry", "z"], ["a", "b"], ["c", "d"]], "its three rows, a CR inside quotes the cell's");
  await fs.appendFile(path.join(folder, "crlater.csv"), "e,f\r");
  assert.equal(await docs.noticed(later), "appended", "seen now: appended to as ever");

  // Two rows swapped by another program, the cells the paste writes the same in both (past each row's last): the record
  // the page meant near but beside none of its neighbours, another where it stood: none told apart, every cell `changed`,
  // nothing written (the review's fuzz, seeds 22 to 27: written into the other record before).
  const swap = id("swap.csv");
  const swapSeen = await shownOf(swap);
  const rowsSwapped = sources["swap.csv"].replace("\n8,v8\n", "\n@\n").replace("\n20,v20\n", "\n8,v8\n").replace("\n@\n", "\n20,v20\n");
  await fs.writeFile(path.join(folder, "swap.csv"), rowsSwapped);
  const swapPaste = await pasteOn(swap, { 20: [[2, ""], [3, "X"]] }, { shown: swapSeen });
  assert.equal(swapPaste.reason, "cells", JSON.stringify(swapPaste));
  assert.deepEqual(swapPaste.cells.map(({ n, col, reason }) => [n, col, reason]), [[20, 2, "changed"], [20, 3, "changed"]], "two rows swapped: refused, never written into the record swapped in");
  assert.equal(await read("swap.csv"), rowsSwapped, "nothing written");

  // 撤销 of a paste after another write (no row moved: its rows read again by their numbers), after a row appended outside
  // (its rows where it left them), after another program's rewrite (moved-on when a row is not what it left).
  const undo = id("undo.csv");
  await docs.opened(undo);
  const first = await pasteOn(undo, { 1: [[1, "A"]], 3: [[1, "C"]] });
  assert.ok(first.ok);
  const other = await pasteOn(undo, { 2: [[1, "BB"]] });
  assert.ok(other.ok);
  const firstBack = await docs.edit(undo, { step: first.back });
  assert.ok(firstBack.ok, JSON.stringify(firstBack));
  assert.equal(await read("undo.csv"), "k,v\n1,a\n2,BB\n3,c\n4,d\n", "撤销 after another write");
  const second = await pasteOn(undo, { 1: [[1, "Z"]] });
  assert.ok(second.ok);
  await fs.appendFile(path.join(folder, "undo.csv"), "5,outside\n");
  assert.equal(await docs.noticed(undo), "appended");
  const secondBack = await docs.edit(undo, { step: second.back });
  assert.ok(secondBack.ok, JSON.stringify(secondBack));
  assert.equal(await read("undo.csv"), "k,v\n1,a\n2,BB\n3,c\n4,d\n5,outside\n", "撤销 after a row appended outside (its one row of the same length, in place)");
  const third = await pasteOn(undo, { 1: [[1, "x"]] });
  assert.ok(third.ok, JSON.stringify(third));
  await fs.writeFile(path.join(folder, "undo.csv"), "k,v\n0,new\n1,x\n2,BB\n3,c\n4,d\n5,outside\n");
  assert.equal(await docs.noticed(undo), "rewritten");
  assert.equal((await docs.edit(undo, { step: third.back })).reason, "moved-on", "a row put before it outside: its row is another now, refused");
  // A file appended to a moment ago: a paste of several rows held at once (spliceFile: several cuts HELD), nothing written.
  await fs.appendFile(path.join(folder, "undo.csv"), "6,more\n");
  assert.equal(await docs.noticed(undo), "appended");
  const heldMany = await pasteOn(undo, { 2: [[1, "Y"]], 3: [[1, "W"]] });
  assert.equal(heldMany.reason, "held", JSON.stringify(heldMany));
  docs.close();
  await edges.close();
}

// ---------- the page's paste through its writer (the review of MF-14's fixes, its #0, #2, #5, #6, #9, #10) ----------
// paste.mjs and writer.mjs as they are, in a document of jsdom's; the pieces of index.mjs they are given (its pages of
// rows, carried, prepareOp, the parts of its onAnswer a paste goes through) as index.mjs has them; the server's docs
// answering their requests, each kind held or answered as a test says (a large file's copy and rename: a slow answer).
{
  const folder = path.join(temporary, "page");
  await fs.mkdir(folder, { recursive: true });
  const tableOfRows = (count, row) => ["id,name,note", ...Array.from({ length: count }, (_, at) => row(at + 1)), ""].join("\n");
  const sources = {
    "order-A.csv": tableOfRows(40, (n) => `${n},n${n},note${n}`),
    "order-B.csv": tableOfRows(40, (n) => `${n},n${n},note${n}`),
    "order-C.csv": tableOfRows(40, (n) => `${n},n${n},note${n}`),
    "undo-order.csv": tableOfRows(12, (n) => `${n},a${n},b${n}`),
    "held-undo.csv": tableOfRows(8, (n) => `${n},a${n},b${n}`),
    "writing.csv": tableOfRows(8, (n) => `${n},a${n},b${n}`),
    "sorted.csv": tableOfRows(300, (n) => `${n},n${n},v${n}`),
    "many.csv": tableOfRows(3, (n) => `${n},a,b`),
    "records.jsonl": ['{"id":1,"v":"a"}', '{"id":2,"v":"b","w":5}', '{"id":3,"v":{"deep":1}}', '{"id":4,"v":"d"}', ""].join("\n"),
  };
  for (const [name, data] of Object.entries(sources)) await fs.writeFile(path.join(folder, name), data);
  const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>", { pretendToBeVisual: true });
  const saved = { window: globalThis.window, document: globalThis.document, MutationObserver: globalThis.MutationObserver, requestAnimationFrame: globalThis.requestAnimationFrame, fetch: globalThis.fetch, Node: globalThis.Node };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, MutationObserver: dom.window.MutationObserver, requestAnimationFrame: (run) => setTimeout(run, 0), Node: dom.window.Node });
  const runtime = createFolderRuntime({ id: "fp-pa0004", root: folder, state: path.join(temporary, "page-state"), watch: false, token: TOKEN, logger: quiet });
  await runtime.ready;
  const store = runtime.store();
  const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, write: storeWriter(store), logger: quiet });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // `hold(kind, body)`: a promise a request of that kind waits on before it is answered, or { answer } answered so.
  let hold = () => null;
  globalThis.fetch = async (address, init = {}) => {
    const url = new URL(address, "http://page.test");
    if (url.pathname.endsWith("/folder/rows")) {
      const answer = await docs.rows(url.searchParams.get("doc"), { from: url.searchParams.get("from"), count: url.searchParams.get("count"), view: url.searchParams.get("view") });
      return { json: async () => answer };
    }
    const body = JSON.parse(init.body);
    const held = hold(body.op?.kind ?? "step", body);
    if (held?.answer) return { json: async () => held.answer };
    if (held) await held;
    const answer = url.pathname.endsWith("data-paste") ? await docs.paste(body.slug, body) : await docs.edit(body.slug, body);
    return { json: async () => answer };
  };
  const DEFAULT_VIEW = JSON.stringify({ sort: null, filters: [], search: "" });
  // A page on CSV `name` (its first 200 rows drawn), sorted or filtered by `view`.
  async function pageOn(name, { view = null, keys = null } = {}) {
    const doc = store.list().find((each) => each.path === name)?.id ?? null;
    assert.ok(doc, `${name}: listed`);
    const key = view ? JSON.stringify(view) : DEFAULT_VIEW;
    const read = async () => {
      for (;;) {
        const got = await docs.rows(doc, { from: 0, count: 200, view: view ? key : null });
        if (!got.pending) return got;
        await sleep(2);
      }
    };
    const first = await read();
    const state = { mode: "grid", gen: first.gen, version: first.version, dialect: { encoding: "utf-8", header: true }, done: true };
    const PAGE = 200;
    const pages = new Map([[0, { rows: first.rows.map((row) => ({ ...row, v: first.version })), at: 0, partial: false }]]);
    const rowAt = (place) => pages.get(Math.floor(place / PAGE))?.rows[place % PAGE] ?? null;
    const rowNumbered = (n) => {
      for (const kept of pages.values()) for (const row of kept.rows) if (row?.n === n) return row;
      return null;
    };
    const hashOfRow = (n) => (n === 0 ? "" : rowNumbered(n)?.h ?? "");
    const ownHashes = new Map();
    const ownVersions = new Map();
    const carried = (n, h) => {
      let at = h;
      for (let step = 0; step < 64 && typeof at === "string" && ownHashes.has(`${n}|${at}`); step++) at = ownHashes.get(`${n}|${at}`);
      return at;
    };
    const carriedVersion = (version) => {
      let at = version;
      for (let step = 0; step < 64 && ownVersions.has(at); step++) at = ownVersions.get(at);
      return at;
    };
    const sameVersion = (a, b) => a === b || carriedVersion(a) === b || carriedVersion(b) === a;
    const openedOn = (row) => ({ n: row.n, h: row.h ?? "", prev: hashOfRow(row.n - 1), next: hashOfRow(row.n + 1), version: row.v ?? state.version, gen: state.gen });
    const log = [];
    const notices = [];
    const cards = [];
    // refresh(true): the pages kept (stale) until the window's answer lands, a round trip later.
    let refreshed = Promise.resolve();
    const refresh = () => {
      for (const kept of pages.values()) kept.at = 0, kept.partial = true;
      refreshed = (async () => {
        await sleep(15);
        const got = await read();
        state.gen = got.gen;
        state.version = got.version;
        pages.set(0, { rows: got.rows.map((row) => ({ ...row, v: got.version })), at: 0, partial: false });
      })();
    };
    let paste = null;
    const prepareOp = (op) => {
      if (op.kind === "insert") return op;
      if (op.kind === "paste") return paste.prepare(op);
      return { ...op, h: carried(op.n, op.h), prev: carried(op.n - 1, op.prev), next: carried(op.n + 1, op.next), ...(op.version === undefined ? {} : { version: carriedVersion(op.version) }) };
    };
    const writer = createWriter({
      base: "", slug: doc, token: TOKEN,
      onState: () => {
        if (!writer.saving) paste.settled(); // as the page's (data-view/index.mjs): a write's progress goes with it
      },
      onAnswer(answer, task) {
        log.push(`${task.sent?.kind ?? task.way}: ${answer.type ?? "same"}`);
        if (answer.same) return;
        if (task.sent && answer.type === "replace") {
          const left = answer.rows[0]?.h ?? null;
          if (left && task.sent.h) {
            ownHashes.set(`${task.sent.n}|${task.sent.h}`, left);
            if (answer.n !== task.sent.n) ownHashes.set(`${answer.n}|${task.sent.h}`, left);
          }
        }
        if (answer.type === "replace" && answer.was && answer.version && answer.was !== answer.version) ownVersions.set(answer.was, answer.version);
        if (answer.gen !== state.gen) {
          state.gen = answer.gen;
          return void refresh();
        }
        state.version = answer.version;
        if (answer.type === "batch") {
          const stale = paste.answered(answer, task);
          if (stale || answer.put || answer.taken || view) refresh();
        } else if (answer.type !== "replace" || view) refresh();
      },
      onRefused(answer, task) {
        log.push(`${task.op?.kind ?? task.way}: refused ${answer.reason}`);
        if (task.op?.kind === "paste" && paste.refused(answer, task)) return;
        if (task.kept) cards.push({ way: task.way, back: task.step, reason: answer.reason });
      },
    });
    const columns = keys ? keys.map((own) => ({ key: own, name: own })) : [0, 1, 2].map((col) => ({ key: col, name: `c${col}` }));
    let cursor = { place: 0, col: 0 };
    let shownKey = key;
    // Its own scroll (each page's paste listens on its scroll: one page's Ctrl+V never another's).
    const scroll = document.body.appendChild(document.createElement("div"));
    const stage = scroll.appendChild(document.createElement("div"));
    paste = createPaste({
      format: keys ? "jsonl" : "csv", scroll, stage, body: document.body, state,
      active: () => Boolean(view), columns: () => columns, cursor: () => cursor, count: () => first.total, rowAt, view: () => key, shownKey: () => shownKey,
      base: "", slug: doc, writer, ownHashes, ownVersions, carried, carriedVersion, sameVersion, hashOfRow, openedOn, writable: () => true,
      writeCell: () => {}, waitPaste: () => {}, finishEditing: () => {}, pages: () => pages, redraw: () => {}, notice: (said) => notices.push(said.text),
      waiting: () => false, withPending: (row) => row,
    });
    const ctrlV = (text, { html = null } = {}) => {
      const event = new dom.window.Event("paste", { bubbles: true, cancelable: true });
      const types = ["text/plain", ...(html ? ["text/html"] : [])];
      Object.defineProperty(event, "clipboardData", { value: { types, getData: (type) => (type === "text/plain" ? text : type === "text/html" && html ? html() : "") } });
      scroll.dispatchEvent(event);
    };
    const edit = (row, col, words, seen) => writer.edit({ kind: "cell", ...openedOn(row), col, words, seen }, { prepare: prepareOp });
    const lines = async () => (await fs.readFile(path.join(folder, name), "utf8")).split("\n");
    return { doc, rowAt, rowNumbered, openedOn, writer, log, notices, cards, refreshed: () => refreshed, ctrlV, edit, lines, prepareOp,
      writing: (json) => paste.writing(json), gen: () => state.gen,
      at: (place, col) => void (cursor = { place, col }), shown: (made) => void (shownKey = made) };
  }
  try {
    // #0, #5: 删除这一行 on row 10 on its way (its answer slow), Ctrl+V on rows 20 and 21's name, a field on row 20's note
    // (record 20) opened while the delete goes and finished while the paste goes (A) or after all settled (B), or opened
    // once the window came again (record 20 at row 19 now) while the paste goes (C): the words typed in record 20, record
    // 21's note never touched. Before: A and B wrote record 21's note (its own record's hash carried to the next one).
    for (const variant of ["A", "B", "C"]) {
      const page = await pageOn(`order-${variant}.csv`);
      let pasteSent = null;
      const sent = new Promise((resolve) => (pasteSent = resolve));
      hold = (kind) => {
        if (kind === "delete") return sleep(150);
        if (kind !== "paste") return null;
        pasteSent();
        return sleep(200);
      };
      page.writer.edit({ kind: "delete", ...page.openedOn(page.rowNumbered(10)) }, { prepare: page.prepareOp });
      page.at(19, 1);
      page.ctrlV("P20\nP21");
      let field = variant === "C" ? null : page.openedOn(page.rowAt(19)); // record 20 (n=20: the delete not answered yet)
      await sent;
      if (variant === "A") {
        page.writer.edit({ kind: "cell", ...field, col: 2, words: "typed-in-20", seen: "note20" }, { prepare: page.prepareOp });
        field = null;
      }
      if (variant === "C") {
        await page.refreshed();
        const row = page.rowAt(18);
        assert.deepEqual(row.cells, ["20", "n20", "note20"], "C: record 20 at row 19 once the window came again, the paste still on its way");
        field = page.openedOn(row);
      }
      await page.writer.settled();
      if (variant === "B") await page.refreshed();
      if (field) page.writer.edit({ kind: "cell", ...field, col: 2, words: "typed-in-20", seen: "note20" }, { prepare: page.prepareOp });
      await page.writer.settled();
      hold = () => null;
      const lines = await page.lines();
      assert.equal(lines.find((line) => line.startsWith("20,")), "20,P20,typed-in-20", `${variant}: the words typed in record 20, on its pasted name (${page.log.join(" / ")})`);
      assert.equal(lines.find((line) => line.startsWith("21,")), "21,P21,note21", `${variant}: record 21's note untouched`);
      assert.ok(!lines.some((line) => line.startsWith("10,")), `${variant}: row 10 deleted`);
    }

    // #9: an edit on its way (held), Ctrl+V, Ctrl+Z at once: the paste undone, the edit before it kept (before: the edit
    // undone, the paste written after it and nothing to redo).
    {
      const page = await pageOn("undo-order.csv");
      let release = null;
      const gate = new Promise((resolve) => (release = resolve));
      hold = (kind) => (kind === "cell" ? gate : null);
      page.edit(page.rowAt(0), 2, "EARLIER", "b1");
      page.at(2, 1);
      page.ctrlV("P3\nP4");
      page.writer.undo();
      await sleep(30);
      release();
      await page.writer.settled();
      hold = () => null;
      assert.deepEqual((await page.lines()).slice(1, 5), ["1,a1,EARLIER", "2,a2,b2", "3,a3,b3", "4,a4,b4"], `Ctrl+Z right after Ctrl+V: the paste undone, the edit before it kept (${page.log.join(" / ")})`);
      page.writer.redo();
      await page.writer.settled();
      assert.deepEqual((await page.lines()).slice(1, 5), ["1,a1,EARLIER", "2,a2,b2", "3,P3,b3", "4,P4,b4"], "重做: the paste again");
    }

    // #2: 撤销 refused for a while (held): its step put back, a card to try it again (再试一次: the paste undone, never the
    // edit before it); the card's step tried again once done already: nothing; refused for its rows (moved-on): dropped.
    {
      const page = await pageOn("held-undo.csv");
      page.edit(page.rowAt(0), 2, "done", "b1");
      await page.writer.settled();
      page.at(2, 1);
      page.ctrlV("W3\nW4");
      await page.writer.settled();
      let refusals = 1;
      hold = (kind) => (kind === "step" && refusals-- > 0 ? { answer: { ok: false, reason: "held" } } : null);
      page.writer.undo();
      await page.writer.settled();
      assert.deepEqual(page.cards.map(({ way, reason }) => `${way} ${reason}`), ["undo held"], "held: a card to try again");
      assert.ok(page.writer.canUndo, "its step back on the stack");
      assert.deepEqual((await page.lines()).slice(3, 5), ["3,W3,b3", "4,W4,b4"], "nothing undone yet");
      page.writer.again("undo", page.cards[0].back);
      await page.writer.settled();
      assert.deepEqual((await page.lines()).slice(1, 5), ["1,a1,done", "2,a2,b2", "3,a3,b3", "4,a4,b4"], `再试一次: the paste undone, the edit before it kept (${page.log.join(" / ")})`);
      page.writer.again("undo", page.cards[0].back);
      await page.writer.settled();
      assert.equal((await page.lines())[1], "1,a1,done", "the card's step tried again once done: the edit before it not undone");
      hold = (kind) => (kind === "step" ? { answer: { ok: false, reason: "moved-on" } } : null);
      page.writer.undo();
      await page.writer.settled();
      hold = () => null;
      assert.ok(!page.writer.canUndo, "moved-on: the step dropped");
      assert.equal(page.cards.length, 1, "and no card to try it again");
    }

    // #6: sorted by id, the first 200 rows drawn; another page's write puts record 1 last (its id 1000: in place, the same
    // generation, a new version); Ctrl+V of 20 rows at row 191 (10 drawn, 10 read now in the new order): the rows read again,
    // those the reader saw no longer where they were: refused, said, nothing written (before: the block split across two
    // orders, its first half written one row off).
    {
      const view = { sort: { col: 0, desc: false }, filters: [], search: "" };
      const page = await pageOn("sorted.csv", { view });
      assert.deepEqual(page.rowAt(190).cells, ["191", "n191", "v191"], "sorted: row 191 drawn at place 190");
      const plain = await docs.rows(page.doc, { from: 0, count: 2 });
      const other = await docs.edit(page.doc, { op: { kind: "cell", request: "another-page-1", n: 1, h: plain.rows[0].h, prev: "", next: plain.rows[1].h, version: plain.version, gen: plain.gen, col: 0, words: "1000", seen: "1" } });
      assert.ok(other.ok, JSON.stringify(other));
      const before = await page.lines();
      page.at(190, 2);
      page.ctrlV(Array.from({ length: 20 }, (_, at) => `S${at}`).join("\n"));
      await page.writer.settled();
      assert.deepEqual(await page.lines(), before, `nothing written (${page.log.join(" / ")})`);
      assert.deepEqual(page.notices, [t("要粘贴到的这些行刚刚变了（排好的顺序或文件里的内容），没有粘贴，请再粘贴一次")], "said why");
      // A view being made (the rows drawn the last view's): refused at once, nothing queued.
      page.shown("the last view");
      page.at(10, 2);
      page.ctrlV("x\ny");
      assert.equal(page.notices.at(-1), t("视图还在更新，等它显示出来再粘贴；这次没有粘贴"));
      assert.ok(!page.writer.pending, "nothing queued");
    }

    // #10, #11: a block past 10,000 cells said from its text, its html never read; 150,000 rows of one cell said too.
    {
      const page = await pageOn("many.csv");
      let read = 0;
      page.ctrlV(Array.from({ length: 5000 }, () => "a\tb\tc").join("\r\n"), { html: () => (read++, "<table><tr><td>x</td></tr></table>") });
      assert.equal(read, 0, "its html never read");
      assert.equal(page.notices.at(-1), t("一次最多粘贴 {0} 格，这次有 {1} 格，没有粘贴", countSaid(10000), countSaid(15000)));
      page.ctrlV("x\n".repeat(150_000));
      assert.equal(page.notices.at(-1), t("一次最多粘贴 {0} 格，这次有 {1} 格，没有粘贴", countSaid(10000), countSaid(150000)));
      assert.ok(!page.writer.pending, "nothing queued");
    }

    // T4 U7: a block pasted into a JSONL's table, each value by its key (a string stays one, a key not there put in, a
    // number typed as one), one step of 撤销; a record whose value there is an object marked, nothing written.
    {
      const page = await pageOn("records.jsonl", { keys: ["id", "v", "w"] });
      page.at(0, 1);
      page.ctrlV("x1\t7\nx2\t");
      await page.writer.settled();
      assert.deepEqual((await page.lines()).slice(0, 2), ['{"id":1,"v":"x1","w":7}', '{"id":2,"v":"x2","w":null}'], `written by key (${page.log.join(" / ")})`);
      page.writer.undo();
      await page.writer.settled();
      assert.deepEqual((await page.lines()).slice(0, 2), ['{"id":1,"v":"a"}', '{"id":2,"v":"b","w":5}'], "one step of 撤销");
      await page.refreshed();
      page.at(1, 1);
      page.ctrlV("y2\ny3");
      await page.writer.settled();
      assert.equal((await page.lines())[2], '{"id":3,"v":{"deep":1}}', "an object's value never written over");
      assert.equal((await page.lines())[1], '{"id":2,"v":"b","w":5}', "nothing of the block written");
      assert.match(page.notices.at(-1), new RegExp(t("格子里是对象或数组，只能在详情里改")));
      page.at(3, 1);
      page.ctrlV("z\nz");
      assert.equal(page.notices.at(-1), t("JSONL 文件粘贴的内容不能超出最后一行，没有粘贴"));
    }

    // MF-15: a write that is no paste and copies the file (the stream's "writing" words) shows how far it has gone once it
    // has gone on 300 ms, never for a quick one; its pill goes with its last word and with the writer's end; words that
    // come when nothing is written, or of another generation of the file, show nothing.
    {
      const page = await pageOn("writing.csv");
      const pill = () => dom.window.document.querySelector(".dv-paste-status")?.textContent ?? null;
      const total = 100 * 1024 * 1024;
      const word = (done, gen = page.gen()) => JSON.stringify({ gen, done, total });
      page.writing(word(8 * 1024 * 1024));
      assert.equal(pill(), null, "no write going: a word shows nothing");
      let release = null;
      const gate = new Promise((resolve) => (release = resolve));
      hold = (kind) => (kind === "cell" ? gate : null);
      page.edit(page.rowAt(0), 2, "slow", "b1");
      await sleep(30); // its request held: the writer is saving
      page.writing(word(4 * 1024 * 1024));
      assert.equal(pill(), null, "a write's first word: no pill yet");
      await sleep(350);
      page.writing(word(8 * 1024 * 1024, "another-generation"));
      assert.equal(pill(), null, "a word of another generation of the file: nothing");
      page.writing(word(8 * 1024 * 1024));
      assert.equal(pill(), t("正在写入文件… {0}%", 8), "300 ms on: how far it has gone");
      page.writing(word(50 * 1024 * 1024));
      assert.equal(pill(), t("正在写入文件… {0}%", 50));
      page.writing(word(total));
      assert.equal(pill(), null, "its last word: the pill goes");
      page.writing(word(4 * 1024 * 1024)); // the next write's first word (fewer bytes than the last said): its count starts again
      page.writing(word(6 * 1024 * 1024));
      assert.equal(pill(), null, "…a quick one shows none");
      await sleep(350);
      page.writing(word(20 * 1024 * 1024));
      assert.equal(pill(), t("正在写入文件… {0}%", 20), "…until it goes on");
      release();
      await page.writer.settled();
      hold = () => null;
      assert.equal(pill(), null, "the writer has nothing left to send: the pill goes");
      page.writing(word(30 * 1024 * 1024));
      assert.equal(pill(), null, "a word that comes after: nothing");
      assert.equal((await page.lines())[1], "1,a1,slow", "the edit itself written");
    }
  } finally {
    hold = () => null;
    docs.close();
    await runtime.close();
    Object.assign(globalThis, saved);
  }
}

await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
console.log(`Checked a pasted block of a CSV's cells: the clipboard's table read (Excel's, Sheets' real ones, merged cells, white space, no script run) and its TSV (quotes as Excel and Sheets write them, ditto marks, LibreOffice's, CRLF, a CR alone, a last line ending, ragged rows), the index moved by many rows at once, the block written in one splice (BOM, CRLF, quotes, GBK, a semicolon's dialect, a last line with no ending kept), rows put after the last, all or nothing (encoding, a record's odd quotes, a cell changed outside named; another cell changed outside kept), the limits (${PASTE_CELLS} cells, ${PASTE_BYTES / 1024 / 1024} MiB of growth, a row past 1 MiB), 撤销 and 重做 one step byte for byte, a request answered again, a sort's order after it, a JSONL refused, a file appended to a moment ago (several rows held, one of the same length in place), a large write's progress told; the review's edges: a sorted view going on after an append, rows after an open or odd last row refused, an empty last row of one column, the header's width, growth counted, a file of CRs read anew, 撤销 after other writes; Word's table (its empty cells empty); the page's paste through its writer: its place taken at Ctrl+V (Ctrl+Z after it undoes it), a field on a row it moved writing its own record (three orders), 撤销 held kept to try again, a sorted view's rows moved since refused, a view being made refused, a block past the limit said from its text alone.`);

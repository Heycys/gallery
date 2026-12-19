import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { POINT_BYTES, RAW_COPY_BYTES, RAW_COPY_ROWS, countBreaks, lineRule } from "../../src/server/folder-data-raw.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { TEXT_LIMITED_LIMIT } from "../../src/shared/text-tiers.mjs";

// A data file's raw records (A7 of the workbench plan; docs/folders.md "Raw records"; src/server/folder-data-raw.mjs): the line
// breaks counted as the source view's page counts them (CodeMirror's up to 20 MB: LF, CRLF and a CR alone each one; the stream's
// past it: LF, or a CR alone for a file of CRs), a CRLF split between two reads counted once, UTF-16 by its units. Then through a
// folder's runtime (POST /__gallery/folder/data-raw): a record found by its number and the hash of its bytes, where it is (its
// lines, a CSV's line break inside quotes its record's, a byte order mark no line's, CRLF and a CR alone, UTF-16) and its words as
// the file holds them (joined by the file's line ending, in the order asked); a record longer than the page reads (past ROW_MOST),
// one past RAW_COPY_BYTES refused, a JSONL's line not UTF-8 refused; a row put in above it since: found among those round it,
// bytes no longer anywhere: `changed`; a file past 20 MB counted the stream's way, from the counts kept (POINT_BYTES) as from the
// start; the requests refused; and not one byte of the folder written.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-data-raw-")));
const TOKEN = "f".repeat(32);

// ---------- the line breaks ----------
{
  const b = (text) => Buffer.from(text, "latin1");
  const any = (text, state) => countBreaks(b(text), 0, text.length, { mode: "any" }, state);
  assert.equal(any("a\nb\r\nc\rd"), 3, "CodeMirror's: LF, CRLF and a CR alone each one");
  assert.equal(any("\r\n\r\n"), 2);
  assert.equal(any("\r\r\n"), 2, "a CR alone, then a CRLF");
  assert.equal(countBreaks(b("a\nb\r\nc\rd"), 0, 8, { mode: "lf" }), 2, "the stream's LF rule: a CR alone none");
  assert.equal(countBreaks(b("a\rb\rc\r\n"), 0, 7, { mode: "cr" }), 3, "the stream's CR rule: each CR");
  assert.equal(countBreaks(b("abc"), 1, 1, { mode: "any" }), 0, "an empty range");
  // A CRLF split between two reads: counted once.
  const state = { cr: false };
  assert.equal(any("a\r", state), 1);
  assert.equal(state.cr, true, "the read ended on a CR");
  assert.equal(countBreaks(b("\nb\n"), 0, 3, { mode: "any" }, state), 1, "its LF the same break: the next LF alone counted");
  assert.equal(state.cr, false);
  // Every split of a text read in two: the same as read whole.
  const mixed = "x\r\n\r\ry\n\r\n\rz\r";
  for (let cut = 0; cut <= mixed.length; cut++) {
    const each = { cr: false };
    const count = countBreaks(b(mixed), 0, cut, { mode: "any" }, each) + countBreaks(b(mixed), cut, mixed.length, { mode: "any" }, each);
    assert.equal(count, any(mixed), `split at ${cut}`);
  }
  // UTF-16, little- and big-endian: units, a byte of 10 or 13 inside another character none.
  const le = Buffer.from("a\r\nb\rc\nਊഊ", "utf16le"); // U+0A0A and U+0D0A: bytes 0x0A and 0x0D that are no line break
  assert.equal(countBreaks(le, 0, le.length, { unit: 2, mode: "any" }), 3);
  assert.equal(countBreaks(le, 0, le.length, { unit: 2, mode: "lf" }), 2);
  assert.equal(countBreaks(le, 0, le.length, { unit: 2, mode: "cr" }), 2);
  const be = Buffer.from(le).swap16();
  assert.equal(countBreaks(be, 0, be.length, { unit: 2, big: true, mode: "any" }), 3, "big-endian");
  const split = { cr: false };
  assert.equal(countBreaks(le, 0, 4, { unit: 2, mode: "any" }, split) + countBreaks(le, 4, le.length, { unit: 2, mode: "any" }, split), 3, "a UTF-16 CRLF split between two reads");
  // The rule: CodeMirror's up to TEXT_LIMITED_LIMIT, the stream's past it.
  assert.equal(lineRule(TEXT_LIMITED_LIMIT, b("a\rb")), "any");
  assert.equal(lineRule(TEXT_LIMITED_LIMIT + 1, b("a\rb\r")), "cr", "a sample of CRs and no LF");
  assert.equal(lineRule(TEXT_LIMITED_LIMIT + 1, b("a\rb\n")), "lf");
  assert.equal(lineRule(TEXT_LIMITED_LIMIT + 1, b("ab")), "lf", "no line break: LF");
  assert.equal(lineRule(TEXT_LIMITED_LIMIT + 1, Buffer.from("﻿a\rb", "utf16le"), { unit: 2, bom: 2 }), "cr", "UTF-16 after its byte order mark");
}

// ---------- a folder: its runtime ----------
const root = path.join(temporary, "data");
const state = path.join(temporary, "data-state");
const files = new Map();
const put = async (name, bytes) => {
  files.set(name, Buffer.from(bytes));
  await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
  await fs.writeFile(path.join(root, name), bytes);
};
await put("orders.csv", Buffer.from('﻿订单,备注\r\n1,"多\r\n行"\r\n2,x\r\n3,"他说""好"""\r\n'));
await put("cr.csv", 'a,b\r1,"p\rq"\r2,z\r');
await put("wide.csv", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('a,b\r\n1,"x\r\ny"\r\n2,z\r\n', "utf16le")]));
await put("log.jsonl", Buffer.concat([Buffer.from('{"a":1}\n{"b":"x\\ny"}\r\n{bad\n{"c":"'), Buffer.from([0xff, 0xfe]), Buffer.from('"}\n{"d":4}')]));
const longLine = `{"t":"${"长".repeat(500_000)}"}`; // 1.5 MB: past what the page reads of a row (ROW_MOST)
await put("long.jsonl", `{"i":1}\n${longLine}\n{"i":3}\n`);
await put("huge.jsonl", `{"i":1}\n{"t":"${"x".repeat(RAW_COPY_BYTES + 1000)}"}\n`);
await put("moving.jsonl", '{"i":1}\n{"i":2}\n{"i":3}\n');
await put("many.jsonl", Array.from({ length: RAW_COPY_ROWS + 1 }, (_, at) => `{"i":${at}}`).join("\n"));
await put("notes.md", "# 笔记\n");
// Past 20 MB: the stream's lines. A CSV of LF with a quoted line break every 997th record; one of CRs alone.
const bigRows = (count, eol, every) => {
  const parts = [`id,note${eol}`];
  for (let at = 1; at <= count; at++) parts.push(at % every === 0 ? `${at},"two${eol}lines ${"·".repeat(12)}"${eol}` : `${at},plain words of row ${at} ${"-".repeat(20)}${eol}`);
  return Buffer.from(parts.join(""));
};
await put("big.csv", bigRows(430_000, "\n", 997));
await put("big-cr.csv", bigRows(430_000, "\r", 1201));
assert.ok(files.get("big.csv").length > TEXT_LIMITED_LIMIT && files.get("big-cr.csv").length > TEXT_LIMITED_LIMIT, "both past 20 MB");

const quiet = { warn() {}, info() {} };
const runtime = createFolderRuntime({ id: "fp-dr0001", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
server.keepAliveTimeout = 60000;
const origin = `http://127.0.0.1:${server.address().port}`;
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const get = (route) => fetch(`${origin}${route}`).then((response) => response.json());
const post = (body, { token = TOKEN } = {}) => fetch(`${origin}/__gallery/folder/data-raw`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const until = async (test, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) if (await test()) return true;
  return false;
};
// The rows the page has (from place `from`: no sort, the file's order), its index read to the end first.
async function shown(docId, from = 0, count = 50) {
  let answer = null;
  await until(async () => (answer = await get(`/__gallery/folder/rows?doc=${docId}&from=0&count=1`))?.done === true);
  answer = await get(`/__gallery/folder/rows?doc=${docId}&from=${from}&count=${count}`);
  assert.ok(answer?.ok, `rows of ${docId}`);
  return answer;
}
const recordOf = (row) => ({ n: row.n, h: row.h ?? "" });
const place = async (slug, row) => (await post({ slug, rows: [recordOf(row)], want: "place" })).body;
const words = async (slug, rows) => (await post({ slug, rows: rows.map(recordOf), want: "words" })).body;
async function fingerprint(folder) {
  const found = {};
  for (const name of (await fs.readdir(folder, { recursive: true })).sort()) {
    const full = path.join(folder, name);
    const stat = await fs.stat(full);
    if (stat.isFile()) found[name] = `${createHash("sha256").update(await fs.readFile(full)).digest("hex")} ${stat.mtimeMs}`;
  }
  return found;
}
// The line (from 1) byte `offset` of `bytes` is on, its breaks counted in `pattern` (an independent count: a regular expression).
const lineAt = (bytes, offset, pattern) => (bytes.subarray(0, offset).toString("latin1").match(pattern)?.length ?? 0) + 1;

try {
  const before = await fingerprint(root);

  // A CSV with a byte order mark, CRLF, a line break inside quotes and quotes doubled: each record's lines and its words.
  {
    const slug = idOf("orders.csv");
    const { rows } = await shown(slug);
    assert.deepEqual(rows.map((row) => row.n), [1, 2, 3]);
    const start = files.get("orders.csv").indexOf(Buffer.from('1,"多'));
    const size = Buffer.byteLength('1,"多\r\n行"');
    assert.deepEqual(await place(slug, rows[0]), { ok: true, n: 1, start, end: start + size, size, line: 2, endLine: 3, lines: "text" },"the record of a quoted line break: its two lines (the header the first; the byte order mark no line's)");
    assert.deepEqual([(await place(slug, rows[1])).line, (await place(slug, rows[1])).endLine], [4, 4]);
    assert.deepEqual([(await place(slug, rows[2])).line, (await place(slug, rows[2])).endLine], [5, 5]);
    assert.deepEqual(await words(slug, [rows[0]]), { ok: true, text: '1,"多\r\n行"', count: 1, bytes: Buffer.byteLength('1,"多\r\n行"') }, "its words as the file holds them: quotes, the CRLF inside them");
    const both = await words(slug, [rows[2], rows[0]]);
    assert.equal(both.text, '3,"他说""好"""\r\n1,"多\r\n行"', "several: in the order asked, joined by the file's CRLF; quotes doubled as they are");
    const file = files.get("orders.csv");
    const at = await place(slug, rows[0]);
    assert.equal(file.subarray(at.start, at.end).toString("utf8"), '1,"多\r\n行"', "its range: the record's bytes, the line ending left out");
  }

  // A CSV of CRs alone; a UTF-16 one with its byte order mark.
  {
    const slug = idOf("cr.csv");
    const { rows } = await shown(slug);
    assert.deepEqual([(await place(slug, rows[0])).line, (await place(slug, rows[0])).endLine, (await place(slug, rows[1])).line], [2, 3, 4], "CRs alone: each a line");
    assert.equal((await words(slug, rows)).text, '1,"p\rq"\r2,z', "joined by the file's CR");
    const wide = idOf("wide.csv");
    const shownWide = await shown(wide);
    assert.deepEqual(shownWide.rows.map((row) => row.cells), [["1", "x\r\ny"], ["2", "z"]], "read as UTF-16");
    const first = await place(wide, shownWide.rows[0]);
    assert.deepEqual([first.line, first.endLine, (await place(wide, shownWide.rows[1])).line], [2, 3, 4], "UTF-16: its units counted");
    assert.equal((await words(wide, shownWide.rows)).text, '1,"x\r\ny"\r\n2,z', "UTF-16 read as its own encoding, joined by its CRLF");
  }

  // A JSONL: a line each, its CR before the LF no word of it, a line that does not read as it is, one not UTF-8 refused.
  {
    const slug = idOf("log.jsonl");
    const { rows } = await shown(slug);
    assert.deepEqual(rows.map((row) => row.n), [1, 2, 3, 4, 5]);
    assert.deepEqual([(await place(slug, rows[1])).line, (await place(slug, rows[4])).line], [2, 5]);
    assert.equal((await words(slug, [rows[1]])).text, '{"b":"x\\ny"}', "a JSON line's escaped line break as it is, the CR before its LF left out");
    assert.equal((await words(slug, [rows[2], rows[4]])).text, '{bad\n{"d":4}', "a line that does not read: its words as they are; the last line with no line ending");
    const bad = await post({ slug, rows: [recordOf(rows[3])], want: "words" });
    assert.deepEqual([bad.status, bad.body.reason, bad.body.n], [422, "encoding", 4], "a line not UTF-8: refused, never its replacement characters");
  }

  // A record longer than the page reads of a row: no hash, the row at its number; its words whole. One past RAW_COPY_BYTES: refused.
  {
    const slug = idOf("long.jsonl");
    const { rows } = await shown(slug);
    assert.ok(rows[1].cut && !rows[1].h, "the long line cut on the page, no hash");
    const words2 = await words(slug, [rows[1]]);
    assert.equal(words2.text, longLine, "its words whole, past what the page read");
    assert.equal(words2.bytes, Buffer.byteLength(longLine));
    assert.deepEqual([(await place(slug, rows[1])).line, (await place(slug, rows[2])).line], [2, 3]);
    const huge = idOf("huge.jsonl");
    const hugeRows = (await shown(huge)).rows;
    const refused = await post({ slug: huge, rows: [recordOf(hugeRows[1])], want: "words" });
    assert.deepEqual([refused.status, refused.body.reason, refused.body.most], [413, "large", RAW_COPY_BYTES]);
    assert.equal((await place(huge, hugeRows[1])).line, 2, "where it is: told whatever its size");
  }

  // A row put in above it since the page read it: found among those round it by its bytes; bytes no longer there: changed.
  {
    const slug = idOf("moving.jsonl");
    const { rows } = await shown(slug);
    await fs.writeFile(path.join(root, "moving.jsonl"), '{"i":0}\n{"i":1}\n{"i":2}\n{"i":3}\n');
    files.set("moving.jsonl", await fs.readFile(path.join(root, "moving.jsonl")));
    await runtime.noticed(["moving.jsonl"]);
    await shown(slug);
    const moved = await place(slug, rows[2]);
    assert.deepEqual([moved.n, moved.line], [4, 4], "found a row down: its number now and its line");
    assert.equal((await words(slug, [rows[2]])).text, '{"i":3}');
    const gone = await post({ slug, rows: [{ n: 2, h: "0123456789abcdef" }], want: "place" });
    assert.deepEqual([gone.status, gone.body.reason], [409, "changed"], "bytes nowhere near: changed");
    const goneWords = await post({ slug, rows: [recordOf(rows[0]), { n: 2, h: "0123456789abcdef" }], want: "words" });
    assert.deepEqual([goneWords.status, goneWords.body.reason, goneWords.body.n], [409, "changed", 2], "words: the one changed named");
  }

  // Past 20 MB: the stream's lines (LF; CRs alone), counted from the counts kept as from the start.
  for (const [name, pattern, every] of [["big.csv", /\n/g, 997], ["big-cr.csv", /\r/g, 1201]]) {
    const slug = idOf(name);
    const file = files.get(name);
    const total = (await shown(slug)).total;
    assert.equal(total, 430_000, `${name}: every record (a quoted line break within its record)`);
    const quoted = (await shown(slug, every * 300 - 1, 1)).rows[0];
    const late = (await shown(slug, total - 1, 1)).rows[0];
    const early = (await shown(slug, every - 1, 1)).rows[0];
    const middle = (await shown(slug, 200_000, 1)).rows[0];
    const began = Date.now();
    const lastAt = await place(slug, late);
    const coldMs = Date.now() - began;
    assert.equal(lastAt.lines, "stream", `${name}: counted the stream's way`);
    assert.deepEqual([lastAt.line, lastAt.endLine], [lineAt(file, lastAt.start, pattern), lineAt(file, lastAt.start, pattern)], `${name}: the last record's line`);
    for (const row of [quoted, early, middle]) {
      const at = await place(slug, row);
      const line = lineAt(file, at.start, pattern);
      assert.deepEqual([at.n, at.line, at.endLine], [row.n, line, line + (row.n % every === 0 ? 1 : 0)], `${name}: record ${row.n} (a quoted line break: two lines)`);
    }
    assert.ok(file.length > 4 * POINT_BYTES, "counts kept on the way");
    console.log(`${name}: ${(file.length / 1e6).toFixed(1)} MB, the last record placed in ${coldMs} ms`);
  }

  // Refused: a body not of records, too many, a document not a data file, a request without the token.
  {
    const slug = idOf("many.jsonl");
    const { rows } = await shown(slug, 0, 1);
    const all = Array.from({ length: RAW_COPY_ROWS + 1 }, (_, at) => ({ n: at + 1, h: "" }));
    const many = await post({ slug, rows: all, want: "words" });
    assert.deepEqual([many.status, many.body.reason, many.body.most], [413, "many", RAW_COPY_ROWS]);
    assert.equal((await post({ slug, rows: all.slice(0, RAW_COPY_ROWS), want: "words" })).body.count, RAW_COPY_ROWS, "RAW_COPY_ROWS at once");
    for (const body of [{ slug }, { slug, rows: [] }, { slug, rows: [{ n: 0 }] }, { slug, rows: [{ n: 1.5 }] }, { slug, rows: [{ n: 1, h: 7 }] }, { slug, rows: [recordOf(rows[0])], want: "all" }]) {
      assert.equal((await post(body)).status, 400, `refused: ${JSON.stringify(body).slice(0, 60)}`);
    }
    assert.equal((await post({ slug: idOf("notes.md"), rows: [{ n: 1 }] })).status, 404, "not a data file");
    assert.equal((await post({ slug: "../orders.csv", rows: [{ n: 1 }] })).status, 404, "not a document's id");
    assert.ok((await post({ slug, rows: [{ n: 1 }] }, { token: "x".repeat(32) })).status >= 400, "without the token: refused");
  }

  assert.deepEqual(await fingerprint(root), { ...before, "moving.jsonl": (await fingerprint(root))["moving.jsonl"] }, "not one byte of the folder written (but the file the test wrote itself)");
  console.log("folder-data-raw: ok");
} finally {
  server.close();
  await runtime.close();
}

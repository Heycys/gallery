import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { sha256Of } from "../../src/core/snapshots.mjs";
import { createBufferStore } from "../../src/server/buffer-store.mjs";
import { bufferContent, snapshotContent } from "../../src/server/embed-content.mjs";
import { createEmbedSource } from "../../src/server/embed-source.mjs";
import { WINDOW_FIRST, WINDOW_MOST, WHOLE_MOST, createTextWindows, endingUnits, windowAsk, windowedOf } from "../../src/server/embed-window.mjs";
import { createSnapshotStore } from "../../src/server/snapshot-store.mjs";
import { EMBED_SCRIPT, EMBED_STREAM_SCRIPT, EMBED_TEXT_SCRIPT } from "../../src/shared/embed.mjs";
import { EMBED_LIMITS } from "../../src/shared/host-capabilities.mjs";
import { countedText, lineCount, lineStarts } from "../../src/shared/text-lines.mjs";
import { TEXT_LINE_SHOWN } from "../../src/shared/text-tiers.mjs";

// A large text in an embedded panel (docs/folders.md "A large text in the embed"; the multi-host plan's H17, 3.8), in Node:
//   - which texts the windowed page shows (windowedOf: past EMBED_LIMITS.edit, up to EMBED_LIMITS.window, a text's source or a data
//     file's raw lines, never a picture);
//   - a window's request held to the text (windowAsk): decimal digits alone, each key once, a line past the last, a count of none or
//     past WINDOW_MOST, an offset past the end refused, a count cut to the lines left, the version a SHA-256;
//   - the windows of texts of every line ending (LF, CRLF, a CR alone, none at the end, a byte order mark, characters past the BMP),
//     read in memory (a buffer's words) and by parts of bytes (a snapshot's object), each line's words, its ending, its offset the
//     embed's own (src/shared/text-lines.mjs lineStarts, lineCount), a long line cut (TEXT_LINE_SHOWN, its characters cut said
//     exactly), whole (a quote's) to WHOLE_MOST; the line of every offset; bytes of another hash no version; an object changed on
//     the disk (another stamp): "changed", its index made again; the indexes kept by version, so many at most;
//   - the store's part of a source (range): read off the disk, held to its size, none once withdrawn;
//   - the embed source's page of a large text (a grant's panel): sent with its first lines alone, never the rest, its policy fetching
//     of its own origin (connect-src 'self'), its scripts its own; its module served as a script to a grant's panel alone; a small
//     text's page as before (connect-src 'none');
//   - its route /e/<capability>/window: its lines, the line of an offset; a key of none, a number past the text, another version, a
//     frame's load, another site's fetch, a panel of v1, a small text's panel, a withdrawn snapshot, a disposed panel each refused;
//     a panel's window its own snapshot's lines, never another's.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "embed-large-")));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const utf8 = new TextEncoder();

// ---------- which texts ----------
assert.equal(windowedOf({ size: EMBED_LIMITS.edit, format: "text" }), false, "2 MB: shown whole, as before");
assert.equal(windowedOf({ size: EMBED_LIMITS.edit + 1, format: "text" }), true, "past 2 MB: a window at a time");
assert.equal(windowedOf({ size: EMBED_LIMITS.window, format: "code" }), true, "up to 20 MB");
assert.equal(windowedOf({ size: EMBED_LIMITS.window + 1, format: "text" }), false, "past 20 MB: none (too-large)");
assert.equal(windowedOf({ size: 3_000_000, format: "csv" }), true, "a data file's raw lines");
assert.equal(windowedOf({ size: 3_000_000, format: "markdown" }), true, "a Markdown document's source");
assert.equal(windowedOf({ size: 3_000_000, format: "image" }), false, "never a picture");
assert.equal(windowedOf({ size: 3_000_000, format: "pdf" }), false, "never a format of no lines");
assert.equal(windowedOf({ size: Number.NaN, format: "text" }), false);

// ---------- a window's request ----------
const q = (words) => new URLSearchParams(words);
const index = { total: 3, length: 10 };
const V = "a".repeat(64);
assert.deepEqual(windowAsk(q("from=0&count=5"), index), { ok: true, kind: "lines", from: 0, count: 3, whole: false, version: null }, "a count cut to the lines left");
assert.deepEqual(windowAsk(q(`from=1&v=${V}`), index), { ok: true, kind: "lines", from: 1, count: 2, whole: false, version: V }, "no count: WINDOW_FIRST, cut");
assert.equal(windowAsk(q("from=0"), { total: 1000, length: 10_000 }).count, WINDOW_FIRST);
assert.deepEqual(windowAsk(q("from=0&count=2&whole=1"), index).whole, true);
assert.deepEqual(windowAsk(q("offset=10"), index), { ok: true, kind: "offset", offset: 10, version: null }, "an offset at the text's end");
for (const [words, reason, what] of [
  ["from=3", "range", "a line past the last"],
  ["from=0&count=0", "range", "a count of none"],
  [`from=0&count=${WINDOW_MOST + 1}`, "range", "a count past WINDOW_MOST"],
  ["offset=11", "range", "an offset past the end"],
  ["from=-1", "shape", "a negative number"],
  ["from=1.5", "shape", "a fraction"],
  ["from=1e3", "shape", "an exponent"],
  ["from=0x10", "shape", "hex"],
  ["from= 1", "shape", "a space"],
  ["from=12345678901", "shape", "past ten digits"],
  ["from=", "shape", "none"],
  ["from=0&from=1", "shape", "a key twice"],
  ["from=0&path=x", "shape", "a key of no window"],
  ["count=4", "shape", "no line"],
  ["from=0&whole=2", "shape", "whole not 1"],
  ["offset=1&from=0", "shape", "an offset and a line"],
  [`from=0&v=${"A".repeat(64)}`, "shape", "a version not lowercase hex"],
  ["from=0&v=abc", "shape", "a version not a SHA-256"],
]) assert.deepEqual(windowAsk(q(words), index), { ok: false, reason }, what);
assert.deepEqual([endingUnits(0), endingUnits(1), endingUnits(2), endingUnits(3)], [0, 1, 2, 1]);

// ---------- the windows of texts ----------
// A source of `text` in memory (a buffer's: text()), and one of its bytes read by parts of a few bytes (a snapshot's: bytes()).
const textSource = (text) => {
  const digest = sha(utf8.encode(text));
  return { text: async () => ({ ok: true, meta: { sha256: digest }, text }), meta: async () => ({ ok: true, sha256: digest, size: utf8.encode(text).length, version: "v" }) };
};
let seed = 7;
const random = (n) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % n;
};
const bytesSource = (text, { stamp = () => 1, digest = null } = {}) => {
  const all = utf8.encode(text);
  return {
    bytes: async (start, end) => ({ ok: true, bytes: all.subarray(start, Math.min(end, start + 7 + random(50))), size: all.length, stamp: stamp() }),
    meta: async () => ({ ok: true, sha256: digest ?? sha(all), size: all.length, version: "v" }),
  };
};
const PIECES = ["a", "\n", "\r\n", "\r", "中", "😀", "x".repeat(30), "", "\n\n", "\r\r\n"];
for (let round = 0; round < 150; round++) {
  let text = random(5) === 0 ? "﻿" : "";
  const n = random(round < 30 ? 10 : 900);
  for (let at = 0; at < n; at++) text += PIECES[random(PIECES.length)];
  const { md } = countedText(text);
  const starts = lineStarts(md);
  const total = lineCount(md, starts);
  for (const make of [textSource, bytesSource]) {
    const windows = createTextWindows();
    const content = make(text);
    const made = await windows.of(content);
    assert.ok(made.ok, "its index");
    assert.equal(made.index.total, total, `its lines counted as the embed counts them (${make.name}): ${JSON.stringify(text.slice(0, 40))}`);
    assert.equal(made.index.length, md.length, "its length, without its byte order mark");
    for (let from = 0; from < total; from += 1 + random(200)) {
      const count = 1 + random(300);
      const window = await windows.lines(content, made.index, { from, count });
      assert.ok(window.ok);
      assert.equal(window.at, starts[from], "its first line's offset");
      assert.equal(window.lines.length, Math.min(count, total - from));
      let offset = window.at;
      window.lines.forEach((row, at) => {
        const line = from + at;
        const end = line + 1 < starts.length ? starts[line + 1] : md.length;
        const body = md.slice(starts[line], end).replace(/\r\n$|\r$|\n$/, "");
        assert.equal(row.t, body.slice(0, row.t.length), "its words");
        assert.equal(row.t.length + (row.m ?? 0), body.length, "its length");
        assert.equal(offset, starts[line], "each line where it starts");
        offset += body.length + endingUnits(row.e ?? 1);
      });
    }
    for (let tries = 0; tries < 12; tries++) {
      const offset = random(md.length + 1);
      const found = await windows.lineAt(content, made.index, offset);
      let line = 0;
      while (line + 1 < starts.length && starts[line + 1] <= offset) line++;
      assert.equal(found.line, Math.min(line + 1, total), `offset ${offset}'s line (${make.name}): ${JSON.stringify(text.slice(0, 40))}`);
    }
  }
}
{
  // A long line: cut, its characters cut said exactly; whole (a quote's): all of it, to WHOLE_MOST in all.
  const long = `${"字".repeat(TEXT_LINE_SHOWN + 5)}😀`;
  const text = `第一行\r\n${long}\n末行`;
  for (const make of [textSource, bytesSource]) {
    const windows = createTextWindows();
    const content = make(text);
    const { index: made } = await windows.of(content);
    const cut = await windows.lines(content, made, { from: 0, count: 3 });
    assert.deepEqual(cut.lines.map((row) => [row.t.length, row.m ?? 0, row.e ?? 1]), [[3, 0, 2], [TEXT_LINE_SHOWN, 7, 1], [2, 0, 0]], `a long line cut, a CRLF's line, the last line's no ending (${make.name})`);
    const whole = await windows.lines(content, made, { from: 1, count: 2, whole: true });
    assert.equal(whole.lines[0].t, long, "whole: its words all");
    assert.equal(whole.lines[0].m, undefined);
  }
  const big = `${"a".repeat(WHOLE_MOST - 10)}\n${"b".repeat(100)}\nc`;
  const windows = createTextWindows();
  const content = textSource(big);
  const { index: made } = await windows.of(content);
  const most = await windows.lines(content, made, { from: 0, count: 3, whole: true });
  assert.equal(most.lines.length, 1, "whole lines to WHOLE_MOST in all: the next one, which it cannot hold whole, left out");
}
{
  // Bytes that are not the version's hash: no version of it. An object changed on the disk: changed, its index made again.
  const windows = createTextWindows();
  assert.deepEqual(await windows.of(bytesSource("甲\n乙\n", { digest: "0".repeat(64) })), { ok: false, reason: "missing" }, "bytes of another hash");
  let stamp = 1;
  const content = bytesSource("甲\n乙\n丙\n", { stamp: () => stamp });
  const { index: made } = await windows.of(content);
  assert.equal(windows.kept().length, 1);
  stamp = 2;
  assert.deepEqual(await windows.lines(content, made, { from: 0, count: 2 }), { ok: false, reason: "changed" }, "another stamp: changed");
  assert.equal(windows.kept().length, 0, "its index let go");
  assert.ok((await windows.of(content)).ok, "made again at the next ask");
  // A buffer's words of another version than its meta's: changed.
  const moved = { text: async () => ({ ok: true, meta: { sha256: "1".repeat(64) }, text: "x" }), meta: async () => ({ ok: true, sha256: "2".repeat(64), size: 1 }) };
  assert.deepEqual(await windows.of(moved), { ok: false, reason: "changed" });
  // Panels of one version opened at once: its index made once, of one read.
  const once = createTextWindows();
  let reads = 0;
  const all = utf8.encode("丁\n".repeat(5000));
  const reading = { meta: async () => ({ ok: true, sha256: sha(all), size: all.length }), bytes: async (start, end) => { reads++; return { ok: true, bytes: all.subarray(start, end), size: all.length, stamp: 1 }; } };
  const [first, second] = await Promise.all([once.of(reading), once.of(reading)]);
  const alone = reads;
  await createTextWindows().of(reading);
  assert.ok(first.ok && second.ok && first.index === second.index && alone === reads - alone, "one index, one read", JSON.stringify({ alone, reads }));
  // So many indexes at most, by version: the one used longest ago let go first; two panels of one version, one index.
  const few = createTextWindows({ most: 2 });
  for (const words of ["一\n", "二\n", "三\n"]) await few.of(textSource(words));
  assert.equal(few.kept().length, 2, "two kept");
  await few.of(textSource("三\n"));
  assert.equal(few.kept().length, 2, "the same version again: no other index");
}

// ---------- the store's part of a source ----------
const store = createSnapshotStore({ data: path.join(root, "data") });
const HOST_ID = "h-0123456789abcdef0123";
// A text of `lines` lines, each its number (`tag` in each, two snapshots told apart), past 2 MB.
function largeText(tag, lines = 60_000) {
  const all = [];
  for (let n = 1; n <= lines; n++) all.push(`${tag} 第 ${n} 行：日志，状态 ok，耗时 ${n % 211} ms`);
  return all.join("\n");
}
const bundleOf = ({ file, format, text, id }) => {
  const source = new Uint8Array(Buffer.from(text, "utf8"));
  return { artifact: { id, sha256: sha256Of(source) }, path: file, format, source, resources: [] };
};
const words = largeText("甲");
const other = largeText("乙", 70_000);
assert.ok(Buffer.byteLength(words) > EMBED_LIMITS.edit && Buffer.byteLength(other) > EMBED_LIMITS.edit, "both past 2 MB");
const put = async (bundle) => {
  const made = await store.put(bundle, { host: HOST_ID });
  assert.equal(made.ok, true, JSON.stringify(made));
  return made.id;
};
const big = await put(bundleOf({ file: "logs/a.log", format: "text", text: words, id: "v-large-a" }));
const big2 = await put(bundleOf({ file: "logs/b.log", format: "text", text: other, id: "v-large-b" }));
const small = await put(bundleOf({ file: "memo/small.txt", format: "text", text: "一\n二\n", id: "v-small" }));
const bytes = Buffer.from(words, "utf8");
const part = await store.range(big, 100, 200, { host: HOST_ID });
assert.deepEqual([part.ok, Buffer.from(part.bytes).equals(bytes.subarray(100, 200)), part.size, typeof part.stamp], [true, true, bytes.length, "number"], "a part off the disk");
assert.equal((await store.range(big, bytes.length - 5, bytes.length + 99, { host: HOST_ID })).bytes.length, 5, "held to its size");
assert.equal((await store.range(big, 10, 5, { host: HOST_ID })).bytes.length, 0, "an end before its start: nothing");
assert.equal((await store.range(big, 0, 10, { host: "h-ffffffffffffffffffff" })).ok, false, "another host's: none");
assert.equal((await snapshotContent({ store, id: big, host: HOST_ID }).bytes(0, 4)).bytes.length, 4, "a snapshot's content reads its parts of the store");

// ---------- through the embed source ----------
const kit = path.join(root, "kit");
const vendor = path.join(root, "vendor");
fs.mkdirSync(path.join(vendor, "katex", "fonts"), { recursive: true });
fs.mkdirSync(kit, { recursive: true });
for (const file of ["runtime.js", "state.js", "tokens.js", "ui.js", "math.js", "tables.js", "code.js", "sheets.js", "dialogs.js", "charts.js", EMBED_SCRIPT, EMBED_TEXT_SCRIPT, EMBED_STREAM_SCRIPT]) fs.writeFileSync(path.join(kit, file), `/* ${file} */`);
fs.writeFileSync(path.join(kit, "report.css"), "body{}");
fs.writeFileSync(path.join(vendor, "katex", "katex.min.css"), ".katex{}");
const HOST = "http://127.0.0.1:5173";
const GRANT = "G".repeat(24);
const embed = createEmbedSource({ store, files: { kit, vendor }, granted: (host, grant) => grant === GRANT, logger: { warn() {} } });
const ask = (port, pathname, { headers = {} } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: "127.0.0.1", port, path: pathname, method: "GET", setHost: false, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end();
});
const configOf = (answer) => JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(answer.text)[1]);
const FRAME = { "Sec-Fetch-Dest": "iframe" };
const OWN = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "empty" };
const open = async (snapshot, { grant = GRANT } = {}) => {
  const made = await embed.open({ snapshot, origin: HOST, host: HOST_ID, ...(grant ? { grant, actions: ["view", "quote"] } : {}) });
  return { ...made, port: Number(new URL(made.address).port), base: new URL(made.address).pathname };
};

const panel = await open(big);
const shown = await ask(panel.port, panel.base, { headers: FRAME });
assert.equal(shown.status, 200);
const config = configOf(shown);
const { md } = countedText(words);
const starts = lineStarts(md);
const total = lineCount(md, starts);
assert.deepEqual([config.view, config.count, config.windowed.total, config.windowed.size, config.windowed.length, config.windowed.lines.length], ["source", total, total, bytes.length, md.length, WINDOW_FIRST], "a large text's page: its lines counted, its first lines alone");
assert.equal(config.md, "", "its words never in its data");
assert.equal(config.textModule, `${panel.base}${EMBED_STREAM_SCRIPT}`, "its module the windowed page's");
assert.equal(config.surface, undefined, "no text surface");
assert.equal(config.doc.sha256, sha(bytes));
assert.ok(shown.text.length < 100_000 && !shown.text.includes("甲 第 60000 行") && shown.text.includes("甲 第 100 行"), "its page sent with its first lines, never the rest");
const policy = shown.headers["content-security-policy"];
assert.match(policy, /connect-src 'self'/, "its policy fetches of its own origin (its windows)");
assert.match(policy, /script-src 'self'(;|$)/, "its scripts its own");
assert.equal(shown.headers["x-content-type-options"], "nosniff");
assert.ok(!config.wire.abilities.by.locate.includes("heading") && !config.wire.abilities.by.locate.includes("block"), "no heading, no block to put the reader at");
const small1 = await open(small);
const smallPage = await ask(small1.port, small1.base, { headers: FRAME });
assert.match(smallPage.headers["content-security-policy"], /connect-src 'none'/, "a small text's page as before: no fetch");
assert.equal(configOf(smallPage).windowed, undefined);
// Its module: a script, to a grant's panel alone.
const script = await ask(panel.port, `${panel.base}${EMBED_STREAM_SCRIPT}`, { headers: { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "script" } });
assert.deepEqual([script.status, script.headers["content-type"]?.startsWith("text/javascript")], [200, true], "its module served as a script");
assert.equal((await ask(panel.port, `${panel.base}${EMBED_STREAM_SCRIPT}`, { headers: { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "document" } })).status, 403, "never as a page");
const v1 = await open(big, { grant: null });
assert.equal((await ask(v1.port, `${v1.base}${EMBED_STREAM_SCRIPT}`, { headers: { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "script" } })).status, 404, "a panel of v1's: none");

// Its windows.
const V1 = sha(bytes);
const windowOf = async (made, query, headers = OWN) => {
  const answer = await ask(made.port, `${made.base}window?${query}`, { headers });
  return { status: answer.status, json: answer.headers["content-type"]?.startsWith("application/json") ? JSON.parse(answer.text) : null, headers: answer.headers };
};
const at = 299;
const lines = await windowOf(panel, `from=${at}&count=3&v=${V1}`);
assert.equal(lines.status, 200);
assert.deepEqual(lines.json.lines.map((row) => row.t), [`甲 第 300 行：日志，状态 ok，耗时 ${300 % 211} ms`, `甲 第 301 行：日志，状态 ok，耗时 ${301 % 211} ms`, `甲 第 302 行：日志，状态 ok，耗时 ${302 % 211} ms`], "its lines");
assert.deepEqual([lines.json.from, lines.json.at, lines.json.total, lines.json.sha256], [at, starts[at], total, V1], "where they start, of which version");
assert.equal(lines.headers["content-security-policy"], "default-src 'none'");
assert.equal(lines.headers["x-content-type-options"], "nosniff");
const last = await windowOf(panel, `from=${total - 1}&count=${WINDOW_MOST}&v=${V1}`);
assert.deepEqual([last.status, last.json.lines.length, last.json.lines[0].t, last.json.lines[0].e], [200, 1, `甲 第 ${total} 行：日志，状态 ok，耗时 ${total % 211} ms`, 0], "its last line: a count cut to it");
const line = await windowOf(panel, `offset=${starts[41_999] + 4}&v=${V1}`);
assert.deepEqual([line.status, line.json.line, line.json.start], [200, 42_000, starts[41_999]], "an offset's line");
assert.equal((await windowOf(panel, `offset=${md.length}`)).json.line, total, "the text's end: its last line");
for (const [query, status, what] of [
  [`from=${total}&v=${V1}`, 400, "a line past the last"],
  [`from=0&count=${WINDOW_MOST + 1}&v=${V1}`, 400, "past 400 lines"],
  [`from=0&count=0&v=${V1}`, 400, "no line"],
  [`offset=${md.length + 1}&v=${V1}`, 400, "an offset past the end"],
  [`from=-1&v=${V1}`, 400, "a negative line"],
  [`from=0&from=1&v=${V1}`, 400, "a key twice"],
  [`from=0&snapshot=${small}&v=${V1}`, 400, "another snapshot named: a key of no window"],
  [`from=0&v=${"0".repeat(64)}`, 409, "another version"],
]) assert.equal((await windowOf(panel, query)).status, status, what);
assert.deepEqual((await windowOf(panel, `from=0&v=${"0".repeat(64)}`)).json, { ok: false, reason: "changed", sha256: V1 }, "another version: changed, and which one is");
assert.equal((await windowOf(panel, `from=0&v=${V1}`, FRAME)).status, 403, "a frame's load: refused");
assert.equal((await windowOf(panel, `from=0&v=${V1}`, { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "empty" })).status, 403, "another site's fetch: refused");
assert.equal((await windowOf(panel, `from=0&v=${V1}`, { ...OWN, Origin: HOST })).status, 403, "a fetch of the host's origin: refused");
assert.equal((await windowOf(v1, `from=0&v=${V1}`)).status, 404, "a panel of v1: none");
assert.deepEqual((await windowOf(small1, "from=0")).json, { ok: false, reason: "reload" }, "a small text's panel: its page made again");
// A panel's own snapshot alone: another's lines never through it.
const panel2 = await open(big2);
const V2 = sha(Buffer.from(other, "utf8"));
assert.equal((await windowOf(panel2, `from=0&count=1&v=${V2}`)).json.lines[0].t.startsWith("乙 第 1 行"), true, "the other panel: its own");
assert.equal((await windowOf(panel, `from=0&count=1&v=${V2}`)).status, 409, "the other's version asked of this one: refused");
assert.equal((await windowOf(panel, `from=${total + 5}&v=${V1}`)).status, 400, "the other's lines past this one's: refused");
// Withdrawn, disposed: nothing.
const withdrawn = store.revoke({ id: big2 }, { host: HOST_ID });
embed.revoked(await withdrawn, { host: HOST_ID });
const gone = await windowOf(panel2, `from=0&v=${V2}`);
assert.ok(gone.status === 410 || gone.status === 404, `a withdrawn snapshot's window: none (${gone.status})`);
assert.equal(embed.dispose(panel.panel, { host: HOST_ID }), true);
assert.equal((await windowOf(panel, `from=0&v=${V1}`)).status, 404, "a disposed panel's window: none");

// A buffer's words of a version before written back (an undo): a newer generation of the panel's, never the one its index was first
// made with (the stream page drops an answer of a generation below the one it holds: those words would never be shown again).
const buffers = createBufferStore({ snapshots: store });
const putBuffer = (version, text) => buffers.put(HOST_ID, { id: "undo", path: "logs/undo.md", format: "markdown", version, text });
assert.equal((await putBuffer("1", words)).ok, true);
const undoMade = await embed.open({ content: bufferContent({ buffers, id: "undo", host: HOST_ID }), origin: HOST, host: HOST_ID, view: "source", grant: GRANT, actions: ["view", "quote"] });
const undo = { ...undoMade, port: Number(new URL(undoMade.address).port), base: new URL(undoMade.address).pathname };
const undoPage = configOf(await ask(undo.port, undo.base, { headers: FRAME }));
const firstOf = async (version) => {
  const answer = await windowOf(undo, `from=0&count=1&v=${version}`);
  return { status: answer.status, gen: answer.json?.gen, words: answer.json?.lines?.[0]?.t ?? null };
};
const S1 = sha(Buffer.from(words, "utf8"));
const S2 = sha(Buffer.from(other, "utf8"));
const g1 = await firstOf(S1);
assert.deepEqual([g1.status, g1.gen, g1.words?.startsWith("甲 第 1 行")], [200, undoPage.windowed.gen, true], "a buffer's large text: its page's generation its windows'");
assert.equal((await putBuffer("2", other)).ok, true);
const g2 = await firstOf(S2);
assert.ok(g2.status === 200 && g2.gen > g1.gen && g2.words.startsWith("乙 第 1 行"), `another version: a newer generation (${JSON.stringify([g1, g2])})`);
assert.equal((await putBuffer("3", words)).ok, true);
const g3 = await firstOf(S1);
assert.ok(g3.status === 200 && g3.gen > g2.gen && g3.words.startsWith("甲 第 1 行"), `the first version's words written back: a newer generation still (${JSON.stringify([g1, g2, g3])})`);
assert.equal((await firstOf(S2)).status, 409, "the version before asked: changed");
assert.equal((await firstOf(S1)).gen, g3.gen, "the same words asked again: the same generation");
assert.equal((await windowOf(undo, `offset=5&v=${S1}`)).json.gen, g3.gen, "an offset's line: the same generation");
const freshPage = await ask(undo.port, `${undo.base}fresh/source`, { headers: OWN });
assert.equal(freshPage.status, 200);
assert.equal(configOf(freshPage).windowed.gen, g3.gen, "its page fetched as it is now (a follow's): the generation of its windows");
// (Another panel of the same words: its own generations, the index shared.)
const undo2Made = await embed.open({ content: bufferContent({ buffers, id: "undo", host: HOST_ID }), origin: HOST, host: HOST_ID, view: "source", grant: GRANT, actions: ["view", "quote"] });
const undo2 = { ...undo2Made, port: Number(new URL(undo2Made.address).port), base: new URL(undo2Made.address).pathname };
const undo2Page = configOf(await ask(undo2.port, undo2.base, { headers: FRAME }));
assert.equal((await windowOf(undo2, `from=0&count=1&v=${S1}`)).json.gen, undo2Page.windowed.gen, "another panel of the same words: its page's generation its windows'");

await embed.close();
console.log("embed-large: ok");

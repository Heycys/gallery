import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { textDigest, withUnits } from "../../src/shared/text-units.mjs";

// The size tiers of 2026-12-12 (docs/folders.md "The tiers"; src/shared/text-tiers.mjs textAbilities, one rule for the page, the
// writes, the receipts, the commands and the sidebar), through a folder's runtime, one byte either side of each bound, a .txt, a
// .yaml and a .json each:
//   - the size: up to 20,000,000 bytes edited (its page small past 1,000,000: its text fetched, its version, its hash and whether
//     it edits of that one read), 20,000,001 streamed; versions kept up to 2,000,000 (each the whole text), none at 2,000,001;
//     a JSON's tree edited up to 10,000,000 (the page opening in it), past it built when asked, read only (the page opening in its
//     text, its text edited), an edit of the tree refused ("tree-large");
//   - the longest line: up to 100,000 bytes shown as ever, past it a JSON's or YAML's simplified (no colors, no wrapping), edited
//     up to 1,000,000; past that read only (the limited tier; a JSON's tree up to 10 MB still edits it);
//   - the writes across the bounds: an edit that leaves 20,000,000 bytes written, one that would leave 20,000,001 refused
//     ("large"); a JSON tree edit that makes the file 10,000,001 bytes written, its answer saying its tree no longer edits;
//   - writeback fidelity on a file of 12 MB (a byte-order mark, LF, CRLF and lone CR line endings, characters past the BMP): one
//     batch of three edits, the file byte for byte the one it was with those edits' bytes alone changed;
//   - the page's read of its text (src/editor/page/text-view/reading.mjs loadText): taken whole, a hash not the version's or not
//     its text's refused ("version"), a read refused while busy or offline asked again, a failure said, a read of another shape
//     made again once (a long line simplified taken as it is);
//   - the JSON tree's undo and redo within a budget of their texts (json.mjs trimmedSteps);
//   - a .log of 8 MB another program appends a line to every 15 ms (the review of the size tiers, its first: read twice and
//     compared, its page was "missing" and its reads "busy"): every read and page answered, each read's version of its own bytes,
//     an edit of a read's text never "busy".

// ---------- the page's read of its text (loadText) and the tree's undo budget ----------
globalThis.addEventListener ??= () => {};
const session = new Map();
globalThis.sessionStorage ??= { getItem: (key) => session.get(key) ?? null, setItem: (key, value) => void session.set(key, String(value)), removeItem: (key) => void session.delete(key) };
const { loadText } = await import("../../src/editor/page/text-view/reading.mjs");
const { trimmedSteps, UNDO_TEXT_MOST } = await import("../../src/editor/page/text-view/json.mjs");
{
  const pageOf = (more = {}) => ({ slug: `s${Math.random().toString(36).slice(2)}`, fetch: true, text: "", version: null, sse: null, editable: false, tier: "edit", view: false, tree: false, simple: false, ...more });
  const sse = await textDigest("文本 😀\n");
  const whole = { ok: true, text: "文本 😀\n", version: { source: `h:${sse}`, interpretation: "i", location: "l", grant: "g" }, sse, editable: true, why: null, size: 12, problem: null, tier: "edit", view: false, tree: false, treeEdit: false, simple: false, opens: "text" };
  const postOf = (...answers) => {
    const asked = [];
    return { asked, post: async (route, body) => (asked.push([route, body]), answers.length > 1 ? answers.shift() : answers[0]) };
  };
  const noWait = { wait: async () => {}, reload: () => assert.fail("not made again") };
  // Taken whole: its text, version, hash and whether it edits, of the one read.
  let page = pageOf();
  let read = postOf(whole);
  await loadText(page, read.post, noWait);
  assert.deepEqual([page.text, page.version, page.sse, page.editable, page.fetch, read.asked.length, read.asked[0][0]], [whole.text, whole.version, sse, true, false, 1, "/__gallery/folder/text-read"]);
  // A version not of the hash, or a hash not of the text (cut on the way): a page that says so, nothing of it edits.
  for (const [got, said] of [[{ ...whole, version: { ...whole.version, source: "h:0000000000000000" } }, "a version of other bytes"], [{ ...whole, text: "文本 😀" }, "a text not whole"], [{ ...whole, version: { ...whole.version, source: "s:12 1" } }, "a version of no hash"]]) {
    page = pageOf();
    await loadText(page, postOf(got).post, noWait);
    assert.deepEqual([page.problem, page.failed, page.editable, page.text, page.version, page.sse, page.fetch], ["read", "version", false, "", null, null, false], said);
  }
  // Busy or offline: asked again (three times in all), taken once whole; offline all the while, or refused: said.
  page = pageOf();
  read = postOf({ ok: false, reason: "offline" }, { ok: false, reason: "busy" }, whole);
  await loadText(page, read.post, noWait);
  assert.deepEqual([read.asked.length, page.editable, page.text], [3, true, whole.text], "asked again");
  page = pageOf();
  read = postOf({ ok: false, reason: "offline" });
  await loadText(page, read.post, noWait);
  assert.deepEqual([read.asked.length, page.problem, page.failed, page.editable], [3, "read", "offline", false], "offline all the while");
  page = pageOf();
  read = postOf({ ok: false, reason: "missing" });
  await loadText(page, read.post, noWait);
  assert.deepEqual([read.asked.length, page.problem, page.failed], [1, "read", "missing"], "refused: asked once");
  // Of another shape (the file changed since the page was made: past 20 MB now, or a tree): the page made again, once in 5 s; the
  // second time it says so. A long line simplified (or no longer) is taken as it is, the editor not made yet.
  page = pageOf();
  let reloads = 0;
  await loadText(page, postOf({ ...whole, tier: "stream", view: true }).post, { wait: async () => {}, reload: () => reloads++ });
  assert.deepEqual([reloads, page.fetch, page.problem ?? null], [1, true, null], "made again");
  await loadText(page, postOf({ ...whole, tier: "stream", view: true }).post, { wait: async () => {}, reload: () => reloads++ });
  assert.deepEqual([reloads, page.problem, page.failed, page.editable], [1, "read", "moved", false], "again at once: said, not made again");
  page = pageOf({ language: "lang-yaml" });
  await loadText(page, postOf({ ...whole, simple: true }).post, noWait);
  assert.deepEqual([page.simple, page.editable], [true, true], "simplified: taken as it is");
  // Shown, never edited (the limited tier): no version, no hash checked, its text taken.
  page = pageOf({ tier: "limited", view: true });
  await loadText(page, postOf({ ...whole, version: null, editable: false, why: "long-line", tier: "limited", view: true, cut: 1 }).post, noWait);
  assert.deepEqual([page.text, page.editable, page.cut, page.problem], [whole.text, false, 1, null], "shown: taken");
  // In its markup (not fetched, no encoding chosen before): nothing asked.
  read = postOf(whole);
  await loadText(pageOf({ fetch: false, text: "x" }), read.post, noWait);
  assert.equal(read.asked.length, 0);

  // The tree's undo: its texts together within UNDO_TEXT_MOST (each text once), the oldest steps going first, the last one kept.
  assert.equal(UNDO_TEXT_MOST, 40_000_000);
  const [a, b, c, d] = ["a", "b", "c", "d"].map((letter) => letter.repeat(10));
  let steps = trimmedSteps([{ before: a, after: b }, { before: b, after: c }], [], 30);
  assert.equal(steps.undos.length, 2, "a text both steps hold counted once: 30");
  steps = trimmedSteps([{ before: a, after: b }, { before: b, after: c }, { before: c, after: d }], [], 30);
  assert.deepEqual(steps.undos.map((step) => step.after), [c, d], "past it: the oldest gone");
  steps = trimmedSteps([{ before: a, after: b }], [{ before: c, after: d, left: "e".repeat(10) }], 25);
  assert.deepEqual([steps.undos.length, steps.redos.length], [1, 0], "undo's last kept before redo's");
  steps = trimmedSteps([{ before: "x".repeat(100), after: "y".repeat(100) }], [], 25);
  assert.equal(steps.undos.length, 1, "the last step always kept");
}

// ---------- the bounds through a folder's runtime ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-text-tiers-"));
const root = path.join(temporary, "folder");
const state = path.join(temporary, "state");
await fs.mkdir(root, { recursive: true });
// A file of `size` bytes exactly, of lines of 100 bytes (its first a little longer or shorter): a .txt's, a YAML's sequence, a
// JSON's array of strings.
const SHAPES = {
  txt: { over: 1, make: (pad, count) => `${"x".repeat(pad)}\n${`${"y".repeat(99)}\n`.repeat(count)}` },
  yaml: { over: 3, make: (pad, count) => `- ${"x".repeat(pad)}\n${`- ${"v".repeat(97)}\n`.repeat(count)}` },
  json: { over: 6, make: (pad, count) => `["${"x".repeat(pad)}"${`,\n"${"v".repeat(96)}"`.repeat(count)}\n]\n` },
};
const sized = (kind, size) => {
  const { over, make } = SHAPES[kind];
  const count = Math.floor((size - over - 50) / 100);
  const text = make(size - over - 100 * count, count);
  assert.equal(Buffer.byteLength(text), size, `${kind} of ${size}`);
  return text;
};
// A file whose longest line is `bytes` bytes (and a short one after it).
const LINED = {
  txt: (bytes) => `${"x".repeat(bytes)}\nend\n`,
  yaml: (bytes) => `a: ${"x".repeat(bytes - 3)}\nb: 1\n`,
  json: (bytes) => `["${"x".repeat(bytes - 4)}"]\n`,
};
const files = {};
for (const kind of ["txt", "yaml", "json"]) {
  for (const size of [2_000_000, 2_000_001, 20_000_000, 20_000_001]) {
    files[`${kind}-${size}`] = `size-${size}.${kind}`;
    await fs.writeFile(path.join(root, files[`${kind}-${size}`]), sized(kind, size));
  }
  for (const bytes of [100_000, 100_001, 1_000_000, 1_000_001]) {
    files[`${kind}-line-${bytes}`] = `line-${bytes}.${kind}`;
    await fs.writeFile(path.join(root, files[`${kind}-line-${bytes}`]), LINED[kind](bytes));
  }
}
for (const size of [10_000_000, 10_000_001]) {
  files[`tree-${size}`] = `tree-${size}.json`;
  await fs.writeFile(path.join(root, files[`tree-${size}`]), sized("json", size));
}
// 12 MB: a byte-order mark, LF, CRLF and a lone CR, characters past the BMP and of three bytes.
const CHUNK = "第一行 😀 abc\r\nsecond 𠮷 line\nthird\rfourth 中文 x\r\n";
const FIDELITY = `﻿${CHUNK.repeat(Math.ceil(12_000_000 / Buffer.byteLength(CHUNK)))}`;
await fs.writeFile(path.join(root, "fidelity.txt"), FIDELITY);
// 8 MB of a log's lines, appended to while it is read.
const LOG_LINE = `2026-12-12T10:00:00.000Z INFO request handled in 12 ms ${"x".repeat(40)}\n`;
await fs.writeFile(path.join(root, "server.log"), LOG_LINE.repeat(Math.ceil(8_000_000 / LOG_LINE.length)));
// GPT's cross-check S4-8 and S4-9b (text-tiers, 2026-12-13): a Markdown file and a .txt at 2,000,000 bytes that grow by a byte
// while they are read, and a Markdown file of 2,000,001 (one code block: a cheap parse).
const fenced = (size) => {
  const text = `\`\`\`\n${"x".repeat(size - 9)}\n\`\`\`\n`;
  assert.equal(Buffer.byteLength(text), size);
  return text;
};
await fs.writeFile(path.join(root, "grow.md"), fenced(2_000_000));
await fs.writeFile(path.join(root, "past.md"), fenced(2_000_001));
await fs.writeFile(path.join(root, "grow.txt"), sized("txt", 2_000_000));
const TOKEN = "c".repeat(32);
const runtime = createFolderRuntime({ id: "fp-ttt777", root, state, watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const RUN = Math.random().toString(36).slice(2, 8);
let requests = 0;
const request = () => `req-${RUN}-${(++requests).toString(36).padStart(8, "0")}`;
const readOf = async (key) => (await post("/__gallery/folder/text-read", { slug: idOf(files[key] ?? key) })).body;
const pageOf = async (key) => {
  const page = await fetch(`${origin}/generated/${idOf(files[key] ?? key)}.html`).then((response) => response.text());
  return JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(page)[1]);
};
const facts = (read) => ({ tier: read.tier, editable: read.editable, view: read.view, why: read.why, tree: read.tree, treeEdit: read.treeEdit, simple: read.simple, opens: read.opens });

try {
  // ---------- a file read and its size, its hash and its tier of the same bytes (GPT's cross-check S4-8, S4-9b) ----------
  {
    // The `nth` read of `name` grows it by a byte first (between the runtime's stat and its read: another program appending).
    const readFile = fs.readFile;
    const growing = (name, nth = 1) => {
      let grown = false;
      let reads = 0;
      fs.readFile = async function (file, ...rest) {
        if (!grown && path.basename(String(file)) === name && ++reads === nth) {
          grown = true;
          fs.readFile = readFile;
          await fs.appendFile(file, "z");
        }
        return readFile.call(this, file, ...rest);
      };
      return () => {
        fs.readFile = readFile;
        return grown;
      };
    };
    // A .txt of 2,000,000 bytes grown to 2,000,001 while it is read: the size its read answers is that of the text it gives.
    let done = growing("grow.txt");
    const read = await readOf("grow.txt");
    assert.ok(done(), "grow.txt grew while it was read");
    assert.deepEqual([read.size, read.text.length], [2_000_001, 2_000_001], `the size of the bytes read, not of the stat before: ${JSON.stringify({ size: read.size, text: read.text.length })}`);
    assert.equal(read.sse, await textDigest(read.text), "its hash its text's");
    // A Markdown file of 2,000,000 bytes grown past 2 MB while a commit reads it (its second read: the first is the wait for a
    // file half written, the service's whenTaken; main took the 2,000,001 bytes into the engine, the commit answered 200): none
    // of it read into the engine, the commit answered "large" (409), never "missing" nor taken.
    const commit = (relative) => post("/__gallery/edit/commit", { slug: idOf(relative), texts: [], units: [], touch: [] });
    done = growing("grow.md", 2);
    const grown = await commit("grow.md");
    assert.ok(done(), "grow.md grew while it was read");
    assert.deepEqual([grown.status, grown.body?.reason], [409, "large"], `grown past 2 MB while read: ${JSON.stringify(grown.body).slice(0, 300)}`);
    // A Markdown file of 2,000,001 bytes (grown past 2 MB since its page opened): its commit and its property table's write
    // answered "large" (409, its words: the page says why), never "missing" (the page said its file was gone).
    const past = await commit("past.md");
    assert.deepEqual([past.status, past.body?.reason, typeof past.body?.message], [409, "large", "string"], `2,000,001 bytes: ${JSON.stringify(past.body).slice(0, 300)}`);
    const property = await post("/__gallery/md/properties", { slug: idOf("past.md"), op: { op: "text", at: [0, 0], text: "x" } });
    assert.deepEqual([property.status, property.body?.reason], [409, "large"], `its property table's write: ${JSON.stringify(property.body).slice(0, 300)}`);
    assert.equal((await fs.stat(path.join(root, "past.md"))).size, 2_000_001, "nothing written");
  }

  for (const kind of ["txt", "yaml", "json"]) {
    const json = kind === "json";
    // 20,000,000 bytes: edited (a JSON's in its text, its tree past 10 MB built when asked, read only); its page small.
    const atLimit = await readOf(`${kind}-20000000`);
    assert.deepEqual(facts(atLimit), { tier: "edit", editable: true, view: false, why: null, tree: json, treeEdit: false, simple: false, opens: "text" }, `${kind}: 20,000,000 bytes`);
    assert.equal(atLimit.version.source, `h:${atLimit.sse}`, `${kind}: its version of its bytes' hash (20 MB, never a fence)`);
    assert.equal(atLimit.sse, await textDigest(atLimit.text), `${kind}: its hash its text's`);
    const atPage = await pageOf(`${kind}-20000000`);
    assert.deepEqual([atPage.fetch, atPage.text, atPage.version, atPage.sse, atPage.editable, atPage.history, atPage.tier, atPage.opens], [true, "", null, null, false, false, "edit", "text"], `${kind}: its page small, nothing edited before its read`);
    // 20,000,001: streamed, its text never read whole.
    const past = await readOf(`${kind}-20000001`);
    assert.deepEqual([past.tier, past.editable, past.view, past.why, past.text, past.version, past.treeEdit], ["stream", false, true, "large", "", null, false], `${kind}: 20,000,001 bytes`);
    const pastPage = await pageOf(`${kind}-20000001`);
    assert.deepEqual([pastPage.fetch, pastPage.tier, pastPage.editable, pastPage.history], [false, "stream", false, false], `${kind}: its page the stream's`);
    // 2,000,000: its versions kept; 2,000,001: none (each the whole text), its text edited all the same.
    const small = await pageOf(`${kind}-2000000`);
    const large = await pageOf(`${kind}-2000001`);
    assert.deepEqual([small.history, small.fetch, large.history, large.fetch], [true, true, false, true], `${kind}: versions up to 2 MB`);
    const versionsOf = async (key) => (await post("/__gallery/edit/history", { slug: idOf(files[key]), action: "versions" })).body;
    // Its first served kept in the background (the page's answer not held for it): asked till it is there, 5 s at most.
    let smallVersions = await versionsOf(`${kind}-2000000`);
    for (let waited = 0; !smallVersions.versions?.length && waited < 50; waited++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      smallVersions = await versionsOf(`${kind}-2000000`);
    }
    const largeVersions = await versionsOf(`${kind}-2000001`);
    assert.deepEqual([smallVersions.ok, smallVersions.versions.length >= 1, smallVersions.large ?? false], [true, true, false], `${kind}: 2,000,000 its first served kept ${JSON.stringify(smallVersions).slice(0, 200)}`);
    assert.deepEqual([largeVersions.ok, largeVersions.versions.length, largeVersions.large], [true, 0, true], `${kind}: 2,000,001 none ${JSON.stringify(largeVersions).slice(0, 200)}`);
    const largeRead = await readOf(`${kind}-2000001`);
    const largeEdit = await post("/__gallery/folder/text-edit", { slug: idOf(files[`${kind}-2000001`]), version: largeRead.version, request: request(), base: largeRead.sse, units: [{ start: 3, end: 4, text: "z" }] });
    assert.deepEqual([largeEdit.body.wrote, (await versionsOf(`${kind}-2000001`)).versions.length], [true, 0], `${kind}: 2,000,001 edited, no version kept`);

    // The longest line.
    for (const bytes of [100_000, 100_001, 1_000_000, 1_000_001]) {
      const read = await readOf(`${kind}-line-${bytes}`);
      const simple = bytes > 100_000 && kind !== "txt";
      if (bytes <= 1_000_000) {
        assert.deepEqual([read.tier, read.editable, read.view, read.simple, read.treeEdit], ["edit", true, false, simple, json], `${kind}: a line of ${bytes}`);
        const page = await pageOf(`${kind}-line-${bytes}`);
        assert.deepEqual([page.simple, page.editable || page.fetch, page.language], [simple, true, kind === "txt" ? null : `lang-${kind}`], `${kind}: a line of ${bytes}, its page`);
        // `wrap` is the format's on this tier (the page leaves it off while `simple`, and puts it back once the long line goes).
        assert.equal(page.wrap, true, `${kind}: a line of ${bytes}, its format wraps`);
      } else if (json) {
        // A minified JSON up to 10 MB: its tree edits, its text read only (shown simplified).
        assert.deepEqual([read.tier, read.editable, read.why, read.view, read.simple, read.treeEdit, read.opens], ["edit", false, "long-line", false, true, true, "tree"], `json: a line of ${bytes}`);
      } else {
        assert.deepEqual([read.tier, read.editable, read.why, read.view], ["limited", false, "long-line", true], `${kind}: a line of ${bytes}`);
      }
    }
  }

  // ---------- the writes across 20 MB: one that leaves 20,000,000 bytes written, 20,000,001 refused ----------
  {
    const slug = idOf(files["txt-20000000"]);
    const file = path.join(root, files["txt-20000000"]);
    let now = await readOf("txt-20000000");
    const shorter = await post("/__gallery/folder/text-edit", { slug, version: now.version, request: request(), base: now.sse, units: [{ start: 0, end: 1, text: "" }] });
    assert.deepEqual([shorter.body.wrote, shorter.body.size, shorter.body.editable], [true, 19_999_999, true], JSON.stringify(shorter.body).slice(0, 300));
    now = await readOf("txt-20000000");
    const over = await post("/__gallery/folder/text-edit", { slug, version: now.version, request: request(), base: now.sse, units: [{ start: 0, end: 0, text: "ab" }] });
    assert.equal(over.body.conflicts?.[0]?.reason, "large", `would be 20,000,001: refused ${JSON.stringify(over.body).slice(0, 300)}`);
    assert.equal((await fs.stat(file)).size, 19_999_999, "nothing written");
    const back = await post("/__gallery/folder/text-edit", { slug, version: now.version, request: request(), base: now.sse, units: [{ start: 0, end: 0, text: "a" }] });
    assert.deepEqual([back.body.wrote, back.body.size, back.body.tier, back.body.editable], [true, 20_000_000, "edit", true], JSON.stringify(back.body).slice(0, 300));
    assert.equal((await fs.stat(file)).size, 20_000_000);
  }

  // ---------- a JSON's tree across 10 MB ----------
  {
    const PAD = (size) => size - 6 - 100 * Math.floor((size - 6 - 50) / 100);
    const valueOp = (pad, put) => ({ kind: "value", path: [0], keys: [0], was: ["s", "x".repeat(pad)], node: ["s", put] });
    const atSlug = idOf(files["tree-10000000"]);
    let now = await readOf("tree-10000000");
    assert.deepEqual(facts(now), { tier: "edit", editable: true, view: false, why: null, tree: true, treeEdit: true, simple: false, opens: "tree" }, "10,000,000 bytes: its tree edits");
    const pad = PAD(10_000_000);
    const same = await post("/__gallery/folder/text-edit", { slug: atSlug, version: now.version, request: request(), base: now.sse, tree: valueOp(pad, "z".repeat(pad)) });
    assert.deepEqual([same.body.wrote, same.body.size, same.body.treeEdit, same.body.opens], [true, 10_000_000, true, "tree"], JSON.stringify(same.body).slice(0, 300));
    now = await readOf("tree-10000000");
    const grown = await post("/__gallery/folder/text-edit", { slug: atSlug, version: now.version, request: request(), base: now.sse, tree: { ...valueOp(pad, "z".repeat(pad + 1)), was: ["s", "z".repeat(pad)] } });
    assert.deepEqual([grown.body.wrote, grown.body.size, grown.body.treeEdit, grown.body.opens, grown.body.editable], [true, 10_000_001, false, "text", true], `past 10 MB: its answer says its tree no longer edits ${JSON.stringify(grown.body).slice(0, 300)}`);
    const pastSlug = idOf(files["tree-10000001"]);
    now = await readOf("tree-10000001");
    assert.deepEqual(facts(now), { tier: "edit", editable: true, view: false, why: null, tree: true, treeEdit: false, simple: false, opens: "text" }, "10,000,001 bytes: its tree read only");
    const before = await fs.readFile(path.join(root, files["tree-10000001"]));
    const pastPad = PAD(10_000_001);
    const refused = await post("/__gallery/folder/text-edit", { slug: pastSlug, version: now.version, request: request(), base: now.sse, tree: valueOp(pastPad, "z".repeat(pastPad)) });
    assert.deepEqual([refused.status, refused.body.reason], [400, "tree-large"], JSON.stringify(refused.body).slice(0, 300));
    assert.ok(before.equals(await fs.readFile(path.join(root, files["tree-10000001"]))), "nothing written");
    // Its text edits (the text view, past 10 MB).
    const typed = await post("/__gallery/folder/text-edit", { slug: pastSlug, version: now.version, request: request(), base: now.sse, units: [{ start: 2, end: 3, text: "q" }] });
    assert.deepEqual([typed.body.wrote, typed.body.treeEdit], [true, false], JSON.stringify(typed.body).slice(0, 300));
    const pastPage = await pageOf("tree-10000001");
    assert.deepEqual([pastPage.tree, pastPage.treeEdit, pastPage.opens, pastPage.fetch], [true, false, "text", true], "its page opens in its text");
  }

  // ---------- writeback fidelity: 12 MB, a mark, three line endings, characters past the BMP ----------
  {
    const slug = idOf("fidelity.txt");
    const file = path.join(root, "fidelity.txt");
    const original = await fs.readFile(file);
    const now = await readOf("fidelity.txt");
    assert.deepEqual([now.editable, now.tier, now.size], [true, "edit", original.length]);
    const text = now.text;
    const lead = text.charCodeAt(0) === 0xfeff ? 0 : 3; // the mark's bytes when the text leaves it out
    const middle = Math.floor(text.length / 2);
    const emoji = text.indexOf("😀", middle);
    const han = text.indexOf("中", emoji);
    const lone = text.indexOf("third\r", han) + 5;
    const units = [{ start: emoji, end: emoji + 2, text: "Z" }, { start: han, end: han + 1, text: "国" }, { start: lone, end: lone, text: "新" }];
    const answer = await post("/__gallery/folder/text-edit", { slug, version: now.version, request: request(), base: now.sse, units });
    assert.equal(answer.body.wrote, true, JSON.stringify(answer.body).slice(0, 300));
    const byteOf = (at) => lead + Buffer.byteLength(text.slice(0, at));
    const pieces = [];
    let at = 0;
    for (const unit of units) {
      pieces.push(original.subarray(at, byteOf(unit.start)), Buffer.from(unit.text));
      at = byteOf(unit.end);
    }
    pieces.push(original.subarray(at));
    const expected = Buffer.concat(pieces);
    const written = await fs.readFile(file);
    assert.equal(written.length, original.length - 4 + 1 - 3 + 3 + 3);
    assert.ok(written.equals(expected), "byte for byte: the edits' bytes alone changed");
    assert.equal(written.toString("utf8"), withUnits(lead ? `﻿${text}` : text, lead ? units.map((unit) => ({ ...unit, start: unit.start + 1, end: unit.end + 1 })) : units), "the text the units make");
    assert.equal(answer.body.version.source, `h:${await textDigest(written.toString("utf8"))}`, "its version of the bytes written");
  }
  // ---------- a .log another program appends to all the while ----------
  // Its text, its hash and its version of one read of its bytes (the mount hashes the bytes read, never the file a second time):
  // every read answered with its own text's version, every page served; an edit of a read's text written, or held while the file
  // is appended to, never "busy".
  {
    const slug = idOf("server.log");
    const file = path.join(root, "server.log");
    let appended = 0;
    // Another program: a line every 15 ms, its own open and close each time (as a logger's).
    const timer = setInterval(() => appendFileSync(file, `line ${++appended} ${"y".repeat(60)}\n`), 15);
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      for (let round = 0; round < 6; round++) {
        const got = await post("/__gallery/folder/text-read", { slug });
        assert.equal(got.status, 200, `a read while appended to: ${JSON.stringify(got.body).slice(0, 200)}`);
        assert.deepEqual([got.body.tier, got.body.editable, got.body.version.source], ["edit", true, `h:${got.body.sse}`], "its version of the bytes it read");
        assert.equal(got.body.sse, await textDigest(got.body.text), "its hash its text's");
      }
      for (let round = 0; round < 4; round++) {
        const response = await fetch(`${origin}/generated/${slug}.html`);
        const page = await response.text();
        assert.equal(response.status, 200, `its page while appended to: ${page.slice(0, 100)}`);
        const config = JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(page)[1]);
        assert.deepEqual([config.fetch, config.tier, config.problem], [true, "edit", null], "its page small, its text fetched");
      }
      const now = (await post("/__gallery/folder/text-read", { slug })).body;
      const edit = await post("/__gallery/folder/text-edit", { slug, version: now.version, request: request(), base: now.sse, units: [{ start: 0, end: 4, text: "2027" }] });
      assert.notEqual(edit.body?.reason, "busy", `an edit while appended to: ${JSON.stringify(edit.body).slice(0, 300)}`);
      assert.ok(edit.status === 200 || (edit.status === 409 && edit.body?.reason === "held"), `written, or held: ${edit.status} ${JSON.stringify(edit.body).slice(0, 300)}`);
      assert.ok(appended >= 10, `appended to all the while (${appended} lines)`);
    } finally {
      clearInterval(timer);
    }
  }
} finally {
  server.close();
  await runtime.close?.();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked the size tiers (2026-12-12): a .txt, .yaml and .json one byte either side of 2 MB (versions), 10 MB (a JSON's tree), 20 MB (edited or streamed) and lines of 100,000 and 1,000,000 bytes (simplified, read only); an edit that leaves 20,000,000 bytes written and one that would leave 20,000,001 refused; a JSON's tree edit across 10 MB said, one past it refused; one batch on 12 MB (a mark, LF, CRLF, a lone CR, characters past the BMP) written byte for byte; the page's read of its text (whole, a version or hash not its text's, busy and offline, of another shape); the tree's undo within its budget; a log of 8 MB appended to every 15 ms read, served and edited (never busy, never missing); a .txt and a Markdown file grown while read (the size the bytes', the Markdown commit 'large'), a Markdown file past 2 MB committed: 'large', never 'missing'.");

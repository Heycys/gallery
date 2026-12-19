import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { sha256Of } from "../../src/core/snapshots.mjs";
import { BUFFER_LIMITS, EVICTED_MOST, bufferRoot, checkBuffer, createBufferStore } from "../../src/server/buffer-store.mjs";
import { BUFFER_KIND, bufferContent, contentProblem, pageFeatures } from "../../src/server/embed-content.mjs";
import { embedPolicy } from "../../src/server/embed-source.mjs";
import { createEmbedService } from "../../src/server/embed-service.mjs";
import { HOSTS_ROUTE, HOST_BODY_MOST, HOST_ROUTES_V2, createHostRoutes, hostKey } from "../../src/server/host-routes.mjs";
import { createSnapshotStore } from "../../src/server/snapshot-store.mjs";
import { EMBED_SCRIPT } from "../../src/shared/embed.mjs";
import { EMBED_BUILT, effective } from "../../src/shared/host-capabilities.mjs";

// The hosts' buffers (src/server/buffer-store.mjs; docs/folders.md "The buffers"): a host's words kept in memory alone, its own
// files or a snapshot's borrowed, each host's its own (another host's of the same id none to it, nothing of one's put, drop or
// eviction touching another's), held to its bounds (its buffers used longest ago let go, never the one just put), a version one put;
// what listens to one told of each change; its source (src/server/embed-content.mjs bufferContent) read at each ask, never a disk's.
// Then through the hosts' routes (v2/buffer: put, update, drop, list), the grants and the embed source: a buffer's panel whose page
// follows it (its policy fetching of its own origin alone, fresh/<view> its page as it is now, its generation not moved), a buffer
// put again or dropped seen at the next fetch, a snapshot's panel as it was; and the in-process service's buffer. Every host and
// document here is made up.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "buffer-store-")));
const folder = (name) => path.join(root, name);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
const PNG_B = Buffer.concat([PNG, Buffer.from("another")]);
const A = `h-${"a".repeat(20)}`;
const B = `h-${"b".repeat(20)}`;
const WORDS = "只在宿主内存里的稿子";
const text = (n = 1) => `# 草稿\n\n${WORDS}，第 ${n} 版。\n\n![图](./a.png)\n`;
const put = (over = {}) => ({ id: "draft-1", path: "docs/draft.md", version: "v1", text: text(1), ...over });
const bytesOf = (value) => new Uint8Array(Buffer.from(value));

// ---------- a put checked ----------
{
  const good = checkBuffer(put({ resources: [{ path: "docs/a.png", bytes: new Uint8Array(PNG) }] }));
  assert.ok(good.ok);
  assert.deepEqual([good.wanted.format, good.wanted.sha256, good.wanted.size], ["markdown", sha256Of(Buffer.from(text(1))), Buffer.byteLength(text(1))], "Markdown by default, its hash and its bytes Gallery's own");
  assert.equal(good.wanted.bytes, Buffer.byteLength(text(1)) + PNG.length, "what it holds of its host's bounds: its words and its files");
  assert.equal(checkBuffer(put({ text: "﻿# 带 BOM\n" })).wanted.sha256, sha256Of(Buffer.from("﻿# 带 BOM\n")), "its byte order mark kept");
  assert.equal(checkBuffer(put({ version: "😀".repeat(256) })).ok, true, "a version of 256 code points");
  assert.equal(checkBuffer(put({ id: "b".repeat(256) })).ok, true, "an id of 256 characters");
  for (const [what, body, reason] of [
    ["no buffer", null, "shape"], ["no id", put({ id: undefined }), "shape"], ["an empty id", put({ id: "" }), "shape"], ["an id past 256", put({ id: "b".repeat(257) }), "shape"],
    ["an id with a control character", put({ id: "a\u0007" }), "shape"], ["no path", put({ path: undefined }), "shape"], ["an absolute path", put({ path: "/docs/a.md" }), "shape"],
    ["a path out", put({ path: "../a.md" }), "shape"], ["a path of a backslash", put({ path: "docs\\a.md" }), "shape"], ["a format not built", put({ format: "csv", path: "a.csv" }), "unsupported"],
    ["a format of no row", put({ format: "nothing" }), "unsupported"], ["a name not its format's", put({ path: "docs/a.txt" }), "unsupported"], ["no version", put({ version: undefined }), "shape"],
    ["an empty version", put({ version: "" }), "shape"], ["a version past 256 code points", put({ version: "😀".repeat(257) }), "shape"], ["a version with a DEL", put({ version: "v\u007f" }), "shape"],
    ["a version of a number", put({ version: 3 }), "shape"], ["no words", put({ text: undefined }), "shape"], ["words of bytes", put({ text: bytesOf("x") }), "shape"],
    ["a lone surrogate", put({ text: "a\uD800b" }), "shape"], ["a hash of other words", put({ sha256: sha256Of("other") }), "digest"], ["a hash of no shape", put({ sha256: "x" }), "shape"],
    ["a dialect not an object", put({ dialect: "yes" }), "shape"], ["files of both kinds", put({ resources: [], resourcesFrom: "f".repeat(64) }), "shape"], ["borrowed of no snapshot's id", put({ resourcesFrom: "nope" }), "shape"],
    ["files not a list", put({ resources: {} }), "shape"], ["a file of no path", put({ resources: [{ bytes: new Uint8Array(PNG) }] }), "shape"], ["a file out", put({ resources: [{ path: "../a.png", bytes: new Uint8Array(PNG) }] }), "shape"],
    ["a file of no bytes", put({ resources: [{ path: "docs/a.png", bytes: "iVBOR" }] }), "shape"], ["two files of one path in two cases", put({ resources: [{ path: "docs/a.png", bytes: new Uint8Array(PNG) }, { path: "docs/A.png", bytes: new Uint8Array(PNG) }] }), "conflict"],
    ["a file at the document's path", put({ resources: [{ path: "docs/DRAFT.md", bytes: new Uint8Array(PNG) }] }), "conflict"], ["a file's hash of other bytes", put({ resources: [{ path: "docs/a.png", sha256: sha256Of("other"), bytes: new Uint8Array(PNG) }] }), "digest"],
  ]) assert.equal(checkBuffer(body).reason, reason, what);
  const small = { ...BUFFER_LIMITS, source: 10, resource: 70, resources: 2, files: 100 };
  assert.equal(checkBuffer(put({ text: "12345678901" }), small).reason, "too-large", "its words past their bound");
  assert.equal(checkBuffer(put({ text: "一二三四" }), small).reason, "too-large", "counted as UTF-8 (12 bytes)");
  assert.equal(checkBuffer(put({ text: "1234567890" }), small).ok, true, "at it");
  assert.equal(checkBuffer(put({ text: "#", resources: [{ path: "a.png", bytes: new Uint8Array(PNG_B) }] }), small).reason, "too-large", "a file past its bound");
  assert.equal(checkBuffer(put({ text: "#", resources: [1, 2, 3].map((n) => ({ path: `${n}.png`, bytes: new Uint8Array(10) })) }), small).reason, "too-large", "more files than its bound");
  assert.equal(checkBuffer(put({ text: "#", resources: [1, 2].map((n) => ({ path: `${n}.png`, bytes: new Uint8Array(60) })) }), small).reason, "too-large", "its files together past their bound");
  assert.deepEqual(EMBED_BUILT.buffer, ["markdown"], "a buffer's panel shows Markdown today");
  assert.equal(bufferRoot(A, "draft-1"), bufferRoot(A, "draft-1"));
  assert.notEqual(bufferRoot(A, "draft-1"), bufferRoot(B, "draft-1"), "each host's root its own");
}

// ---------- a host's buffers: put, again, another version, drop; another host's none ----------
{
  let clock = 1000;
  const buffers = createBufferStore({ now: () => clock });
  const first = await buffers.put(A, put());
  assert.deepEqual(first, { ok: true, buffer: "draft-1", version: "v1", sha256: sha256Of(Buffer.from(text(1))), size: Buffer.byteLength(text(1)), path: "docs/draft.md", format: "markdown", added: true, changed: true, evicted: [] });
  assert.deepEqual(await buffers.put(A, put()), { ...first, added: false, changed: false }, "the same put again: no change");
  assert.deepEqual([(await buffers.put(A, put({ text: text(2) }))).reason, buffers.get(A, "draft-1").text], ["conflict", text(1)], "another put under a version held: refused, nothing changed");
  assert.equal((await buffers.put(A, put({ path: "docs/other.md" }))).reason, "conflict", "another path under it too");
  const second = await buffers.put(A, put({ version: "v2", text: text(2) }));
  assert.deepEqual([second.added, second.changed, buffers.get(A, "draft-1").text, buffers.get(A, "draft-1").version], [false, true, text(2), "v2"], "another version: its words now");
  // Another host's: none, whatever its id; its own of the same id another.
  assert.deepEqual([buffers.state(B, "draft-1"), buffers.get(B, "draft-1"), (await buffers.read(B, "draft-1")).reason, (await buffers.resource(B, "draft-1", "docs/a.png")).reason], ["missing", null, "missing", "missing"]);
  await buffers.put(B, put({ version: "b1", text: "# 乙的\n" }));
  assert.deepEqual([buffers.get(A, "draft-1").text, buffers.get(B, "draft-1").text], [text(2), "# 乙的\n"], "two hosts, two buffers of one id");
  assert.equal(buffers.drop(B, "draft-1"), true);
  assert.deepEqual([buffers.state(B, "draft-1"), buffers.state(A, "draft-1")], ["missing", "held"], "a drop of one host's touches no other's");
  assert.equal(buffers.drop(B, "draft-1"), false, "dropped once");
  assert.deepEqual(buffers.list(A), [{ id: "draft-1", path: "docs/draft.md", format: "markdown", version: "v2", sha256: sha256Of(Buffer.from(text(2))), size: Buffer.byteLength(text(2)) }]);
  assert.deepEqual(buffers.usage(A), { buffers: 1, bytes: Buffer.byteLength(text(2)) });
  assert.deepEqual(buffers.usage(B), { buffers: 0, bytes: 0 });
  assert.deepEqual(buffers.forget(A), ["draft-1"], "a host removed: its buffers gone");
  assert.deepEqual([buffers.state(A, "draft-1"), buffers.usage(A).buffers], ["missing", 0]);
  assert.throws(() => buffers.state("", "x"), /host/);
  clock += 1;
}

// ---------- the bounds: used longest ago let go first, never the one just put, never another host's ----------
{
  let clock = 0;
  const buffers = createBufferStore({ limits: { ...BUFFER_LIMITS, buffers: 3, total: 100 }, now: () => ++clock });
  const words = (size) => "x".repeat(size);
  for (const id of ["one", "two", "three"]) await buffers.put(A, put({ id, text: words(10) }));
  await buffers.put(B, put({ id: "theirs", text: words(90) }));
  buffers.get(A, "one"); // used: the one used longest ago is "two" now
  const fourth = await buffers.put(A, put({ id: "four", text: words(10) }));
  assert.deepEqual(fourth.evicted, ["two"], "past its count: the one used longest ago");
  assert.deepEqual(["one", "two", "three", "four"].map((id) => buffers.state(A, id)), ["held", "evicted", "held", "held"]);
  assert.equal((await buffers.read(A, "two")).reason, "evicted", "let go: evicted to its host");
  const big = await buffers.put(A, put({ id: "big", text: words(95) }));
  assert.deepEqual([big.ok, big.evicted.sort()], [true, ["four", "one", "three"].sort()], "past its bytes: as many as it takes");
  assert.deepEqual(buffers.usage(A), { buffers: 1, bytes: 95 });
  assert.equal(buffers.state(B, "theirs"), "held", "never another host's (its own bytes its own)");
  const again = await buffers.put(A, put({ id: "two", text: words(5) }));
  assert.deepEqual([again.added, buffers.state(A, "two"), buffers.state(A, "big")], [true, "held", "held"], "handed in again: held");
  // A put again of a buffer held, larger: the others go, never it.
  const grown = await buffers.put(A, put({ id: "two", version: "v2", text: words(100) }));
  assert.deepEqual([grown.ok, grown.evicted, buffers.usage(A)], [true, ["big"], { buffers: 1, bytes: 100 }]);
  // What it remembers of those let go: the last EVICTED_MOST.
  const one = createBufferStore({ limits: { ...BUFFER_LIMITS, buffers: 1 } });
  for (let at = 0; at <= EVICTED_MOST + 1; at++) await one.put(A, put({ id: `d-${at}`, text: "#" }));
  assert.deepEqual([one.state(A, "d-0"), one.state(A, "d-1"), one.state(A, "d-2"), one.state(A, `d-${EVICTED_MOST + 1}`)], ["missing", "evicted", "evicted", "held"], "past what it remembers: missing");
}

// ---------- what listens to a buffer ----------
{
  const buffers = createBufferStore({ limits: { ...BUFFER_LIMITS, buffers: 1 } });
  const heard = [];
  const stop = buffers.subscribe(A, "draft-1", (change) => heard.push(change));
  buffers.subscribe(A, "draft-1", () => { throw new Error("a listener's fault"); });
  const other = [];
  buffers.subscribe(B, "draft-1", (change) => other.push(change));
  await buffers.put(A, put());
  await buffers.put(A, put());
  await buffers.put(A, put({ version: "v2", text: text(2) }));
  await buffers.put(A, put({ id: "next" }));
  await buffers.put(A, put({ version: "v3", text: text(3) }));
  buffers.drop(A, "draft-1");
  assert.deepEqual(heard, [
    { state: "held", version: "v1", sha256: sha256Of(Buffer.from(text(1))) }, { state: "held", version: "v2", sha256: sha256Of(Buffer.from(text(2))) },
    { state: "evicted" }, { state: "held", version: "v3", sha256: sha256Of(Buffer.from(text(3))) }, { state: "missing" },
  ], "each change once (the same put again none), a listener's fault none of the others'");
  assert.deepEqual(other, [], "another host's of the same id: told nothing");
  stop();
  await buffers.put(A, put({ version: "v4", text: text(4) }));
  assert.equal(heard.length, 5, "stopped: told nothing more");
  assert.throws(() => buffers.subscribe(A, "draft-1", null), /function/);
}

// ---------- its files: its own, or a snapshot's borrowed ----------
{
  const store = createSnapshotStore({ data: folder("store") });
  const snapText = Buffer.from("# 快照\n\n![图](a.png)\n");
  const snap = await store.put({ artifact: { id: "s-1", sha256: sha256Of(snapText) }, path: "docs/draft.md", format: "markdown", source: snapText, resources: [{ path: "docs/a.png", sha256: sha256Of(PNG), bytes: new Uint8Array(PNG) }, { path: "docs/b.png", sha256: sha256Of(PNG_B), bytes: new Uint8Array(PNG_B) }] }, { host: A });
  assert.ok(snap.ok);
  const buffers = createBufferStore({ snapshots: store });
  // Its own.
  await buffers.put(A, put({ id: "own", resources: [{ path: "docs/a.png", bytes: new Uint8Array(PNG_B) }, { path: "docs/notes.txt", bytes: bytesOf("字") }] }));
  const read = await buffers.read(A, "own");
  assert.deepEqual([read.ok, read.manifest.id, read.manifest.path, Object.keys(read.manifest.resources).sort(), read.manifest.revoked], [true, bufferRoot(A, "own"), "docs/draft.md", ["docs/a.png", "docs/notes.txt"], []]);
  const own = await buffers.resource(A, "own", "docs/a.png");
  assert.deepEqual([own.ok, own.type, Buffer.from(own.bytes).equals(PNG_B), own.sha256], [true, "image/png", true, sha256Of(PNG_B)], "its own file, not the snapshot's of the same path");
  assert.equal((await buffers.resource(A, "own", "docs/notes.txt")).reason, "type", "a file of a type a picture is not");
  assert.equal((await buffers.resource(A, "own", "docs/A.png")).reason, "missing", "exactly its path");
  assert.equal((await buffers.resource(A, "own", "docs/c.png")).reason, "missing");
  // Borrowed of the host's snapshot, as it holds it now.
  assert.equal((await buffers.put(B, put({ id: "borrowed", resourcesFrom: snap.id }))).reason, "missing", "another host's snapshot: none to borrow of");
  assert.equal((await buffers.put(A, put({ id: "borrowed", resourcesFrom: "e".repeat(64) }))).reason, "missing", "a snapshot of none");
  const borrowed = await buffers.put(A, put({ id: "borrowed", resourcesFrom: snap.id }));
  assert.ok(borrowed.ok);
  assert.deepEqual(Object.keys((await buffers.read(A, "borrowed")).manifest.resources).sort(), ["docs/a.png", "docs/b.png"]);
  assert.ok(Buffer.from((await buffers.resource(A, "borrowed", "docs/a.png")).bytes).equals(PNG), "the snapshot's bytes");
  await store.revoke({ id: snap.id, path: "docs/a.png" }, { host: A });
  assert.deepEqual([(await buffers.read(A, "borrowed")).manifest.revoked, (await buffers.resource(A, "borrowed", "docs/a.png")).reason], [["docs/a.png"], "revoked"], "a file of it withdrawn: revoked");
  await store.revoke({ id: snap.id }, { host: A });
  assert.deepEqual([Object.keys((await buffers.read(A, "borrowed")).manifest.resources), (await buffers.resource(A, "borrowed", "docs/b.png")).reason], [[], "missing"], "withdrawn whole: nothing borrowed, its words still shown");
  assert.equal((await buffers.read(A, "borrowed")).buffer.text, text(1));
  await store.settled();
}

// ---------- its source: read at each ask, never a disk's ----------
{
  const buffers = createBufferStore();
  const content = bufferContent({ buffers, id: "draft-1", host: A });
  assert.equal(contentProblem(content), null, "a content source of the interface's shape");
  assert.deepEqual([content.kind, content.doc], [BUFFER_KIND, { provider: "buffer", id: "draft-1" }]);
  assert.deepEqual([await content.meta(), await content.read(), await content.bytes()], [{ ok: false, reason: "missing" }, { ok: false, reason: "missing" }, { ok: false, reason: "missing" }], "none put yet");
  // A file of the disk at the place's path of the same name: never read (the root is no disk's).
  const disk = folder("disk");
  fs.mkdirSync(path.join(disk, "docs"), { recursive: true });
  fs.writeFileSync(path.join(disk, "docs", "a.png"), PNG_B);
  await buffers.put(A, put({ text: `﻿${text(1)}`, resources: [{ path: "docs/a.png", bytes: new Uint8Array(PNG) }], dialect: { wikilinks: true } }));
  const heard = [];
  const stop = content.subscribe((change) => heard.push(change.state));
  const meta = await content.meta();
  assert.deepEqual(meta, { ok: true, path: "docs/draft.md", format: "markdown", size: Buffer.byteLength(`﻿${text(1)}`), version: "v1", sha256: sha256Of(Buffer.from(`﻿${text(1)}`)), dialect: { wikilinks: true, breaks: false } });
  const read = await content.read();
  assert.ok(read.ok && read.text.startsWith("﻿") && Buffer.from(read.bytes).equals(Buffer.from(`﻿${text(1)}`)), "its words with their byte order mark, its bytes");
  assert.ok(read.place.fileId.startsWith("buffer-") && !read.place.sourcePath.startsWith(disk) && read.place.relativePath === "docs/draft.md", "a place of no disk");
  assert.deepEqual(read.resolve("./a.png"), { ok: true, path: "docs/a.png", sha256: sha256Of(PNG), size: PNG.length, type: "image/png" });
  assert.deepEqual([read.resolve("../../a.png").ok, read.resolve("c.png").reason], [false, "missing"], "nothing out of its root, nothing it does not hold");
  const range = await content.bytes(2, 5);
  assert.deepEqual([range.size, Buffer.from(range.bytes).equals(Buffer.from(`﻿${text(1)}`).subarray(2, 5))], [Buffer.byteLength(`﻿${text(1)}`), true]);
  assert.ok(Buffer.from((await content.resource("docs/a.png")).bytes).equals(PNG), "its file, not the disk's");
  await buffers.put(A, put({ version: "v2", text: text(2) }));
  assert.equal((await content.read()).text, text(2), "another version: read at the next ask");
  assert.equal((await content.resource("docs/a.png")).reason, "missing", "its files the last put's");
  content.close();
  await buffers.put(A, put({ version: "v3", text: text(3) }));
  assert.deepEqual(heard, ["held"], "told of each change until its close (v2, not v3)");
  stop();
  buffers.drop(A, "draft-1");
  assert.deepEqual(await content.read(), { ok: false, reason: "missing" }, "dropped: missing");
  assert.throws(() => bufferContent({ buffers: {}, id: "x" }), /buffer store/);
  assert.throws(() => bufferContent({ buffers, id: "" }), /id/);
  // What its page offers: a buffer of Markdown shows, quotes and saves (as granted: its edit built, the embed's text page).
  const md = { path: "docs/draft.md", format: "markdown", size: 100 };
  assert.deepEqual(pageFeatures({ kind: "buffer", meta: md, actions: ["view", "quote", "edit"] }), ["quote", "save", "actions", "links"]);
  assert.deepEqual(pageFeatures({ kind: "buffer", meta: md, actions: ["view", "quote"] }), ["quote", "actions", "links"]);
  assert.equal(effective({ name: "docs/draft.md", size: 100, provider: "buffer" }).actions.view, true);
  assert.equal(effective({ name: "docs/draft.md", size: 100, provider: "buffer", grant: ["view", "quote", "edit"] }).actions.edit, true, "its edit built");
  assert.match(embedPolicy("http://127.0.0.1:5173", { follows: true }), /connect-src 'self'/);
  assert.match(embedPolicy("http://127.0.0.1:5173"), /connect-src 'none'/);
}

// ---------- through the routes: v2/buffer, its grant, its panel, its page that follows it ----------
{
  const data = folder("server");
  const kit = folder("kit");
  const vendor = folder("vendor");
  fs.mkdirSync(path.join(vendor, "katex"), { recursive: true });
  fs.mkdirSync(kit, { recursive: true });
  fs.writeFileSync(path.join(kit, EMBED_SCRIPT), "/* the page's script */");
  const log = [];
  const say = (line) => log.push(String(line));
  const routes = createHostRoutes({ data, logger: { warn: say, log: say, info: say, error: say }, embedOptions: { files: { kit, vendor } } });
  const server = http.createServer((request, response) => void routes.handle(request, response, new URL(request.url, "http://localhost")));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const ask = (where, { key = null, body = {} } = {}) => new Promise((resolve, reject) => {
    const sent = JSON.stringify(body);
    const request = http.request({ host: "127.0.0.1", port, path: where, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(sent), ...(key ? { Authorization: `Bearer ${key}` } : {}) } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
    });
    request.on("error", reject);
    request.end(sent);
  });
  const v2 = (name, key, body) => ask(`/__gallery/host/v2/${name}`, { key, body });
  const open = (address, headers = {}) => new Promise((resolve, reject) => {
    const where = new URL(address);
    http.get({ host: where.hostname, port: where.port, path: where.pathname, headers: { Host: where.host, ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject);
  });
  const configOf = (page) => JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(page.text)[1]);
  const FETCH = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "same-origin" };
  try {
    assert.ok(HOST_ROUTES_V2.includes("/__gallery/host/v2/buffer"), "the plan's request among v2's");
    assert.ok(HOST_BODY_MOST.buffer >= BUFFER_LIMITS.source * 2 && HOST_BODY_MOST.buffer < HOST_BODY_MOST.snapshot, "a buffer's request: its words as JSON writes them and its own files");
    const management = await hostKey(data);
    const hosts = (action, body = {}) => v2("hosts", management, { action, ...body });
    const [one, two] = [await hosts("add", { name: "甲" }), await hosts("add", { name: "乙" })];
    const [keyA, keyB] = [one.json.key, two.json.key];
    const ORIGIN = "http://127.0.0.1:5173";
    const sent = { action: "put", ...put({ resources: [{ path: "docs/a.png", bytes: PNG.toString("base64") }] }) };

    // Put, again, another version, update, list, drop.
    const first = await v2("buffer", keyA, sent);
    assert.deepEqual([first.status, first.json.buffer, first.json.added, first.json.changed, first.json.version, first.json.panels], [201, "draft-1", true, true, "v1", []]);
    assert.deepEqual([(await v2("buffer", keyA, sent)).status, (await v2("buffer", keyA, sent)).json.changed], [200, false], "the same again");
    for (const [what, body, status, reason] of [
      ["no action", { ...sent, action: undefined }, 400, "shape"], ["an action of none", { ...sent, action: "constructor" }, 400, "shape"],
      ["a file's bytes not base64", { ...sent, resources: [{ path: "docs/a.png", bytes: "!!" }] }, 400, "shape"], ["another put under its version", { ...sent, text: text(9) }, 409, "conflict"],
      ["a hash of other words", { ...sent, version: "v9", sha256: sha256Of("x") }, 422, "digest"], ["a format not built", { ...sent, path: "a.json", format: "json", version: "v9" }, 415, "unsupported"],
      ["an update of none", { ...sent, action: "update", id: "never" }, 404, "missing"], ["a drop of none", { action: "drop", buffer: "never" }, 404, "missing"], ["a drop of no id", { action: "drop" }, 400, "shape"],
    ]) {
      const answer = await v2("buffer", keyA, body);
      assert.deepEqual([answer.status, answer.json.reason], [status, reason], what);
    }
    const listed = await v2("buffer", keyA, { action: "list" });
    assert.deepEqual([listed.json.buffers.map((each) => each.id), listed.json.usage.buffers], [["draft-1"], 1]);
    assert.deepEqual((await v2("buffer", keyB, { action: "list" })).json.buffers, [], "another host's: none");
    assert.equal((await v2("buffer", management, { action: "list" })).status, 403, "the management key is no host's");

    // A grant of it: its host's alone.
    assert.deepEqual([(await v2("grant", keyB, { workspace: "w", doc: { provider: "buffer", id: "draft-1" }, actions: ["view"], origin: ORIGIN })).status], [404], "another host's buffer: missing to it");
    const granted = await v2("grant", keyA, { workspace: "w", doc: { provider: "buffer", id: "draft-1" }, actions: ["view", "quote"], origin: ORIGIN });
    assert.equal(granted.status, 201);
    const support = await v2("supports", keyA, { name: "docs/draft.md", size: 100, grant: granted.json.grant.id });
    assert.deepEqual([support.json.answers.buffer.actions.view, support.json.answers.buffer.actions.quote, support.json.answers.buffer.actions.edit.no], [true, true, "grant"], "what a panel of it can do, as its grant lets it (its edit not granted)");
    const made = await v2("panel", keyA, { grant: granted.json.grant.id });
    assert.equal(made.status, 201);
    const page = await open(made.json.address, { "Sec-Fetch-Dest": "iframe" });
    assert.equal(page.status, 200);
    assert.match(page.headers["content-security-policy"], /connect-src 'self'/, "its page fetches of its own origin");
    assert.match(page.headers["content-security-policy"], /frame-ancestors http:\/\/127\.0\.0\.1:5173/);
    const config = configOf(page);
    assert.deepEqual([config.follows, config.gen, config.snapshot, config.features], [true, 1, null, ["quote", "actions", "links"]], "a page that follows its words, quoting as granted");
    assert.deepEqual(config.doc, { provider: "buffer", id: "draft-1", path: "docs/draft.md", format: "markdown", version: "v1", sha256: sha256Of(Buffer.from(text(1))) });
    assert.ok(page.text.includes(`${WORDS}，第 1 版`), "its words");
    const base = new URL(made.json.address);
    const picture = await open(`${base.origin}${base.pathname}r/docs/a.png`, { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "image" });
    assert.deepEqual([picture.status, picture.headers["content-type"]], [200, "image/png"], "its own picture");

    // fresh/<view>: its page as it is now, to its own fetch alone, its generation not moved.
    const fresh = (view = "rendered", headers = FETCH) => open(`${base.origin}${base.pathname}fresh/${view}`, headers);
    const now = await fresh();
    assert.deepEqual([now.status, configOf(now).gen, configOf(now).doc.version], [200, 1, "v1"]);
    for (const [what, headers] of [["a frame", { ...FETCH, "Sec-Fetch-Dest": "iframe" }], ["a document", { ...FETCH, "Sec-Fetch-Dest": "document" }], ["a picture", { ...FETCH, "Sec-Fetch-Dest": "image" }], ["another site", { ...FETCH, "Sec-Fetch-Site": "cross-site" }], ["a page of no site", { ...FETCH, "Sec-Fetch-Site": "none" }]]) assert.equal((await fresh("rendered", headers)).status, 403, what);
    assert.equal((await fresh("other")).status, 404, "a view of none");
    assert.equal(configOf(await open(made.json.address, { "Sec-Fetch-Dest": "iframe" })).gen, 2, "a page sent: one generation on");
    assert.equal(configOf(await fresh()).gen, 2, "its fetch: the page's own");
    const v2Put = await v2("buffer", keyA, { ...sent, version: "v2", text: text(2) });
    assert.deepEqual([v2Put.status, v2Put.json.changed, v2Put.json.panels], [200, true, [made.json.panel]], "another version: the panels to tell");
    const after = await fresh();
    assert.ok(after.text.includes(`${WORDS}，第 2 版`) && configOf(after).doc.version === "v2" && configOf(after).gen === 2, "the next fetch: its new words, the same page");
    assert.match((await fresh("source")).text, /class="ln"/, "the source view's");
    const updated = await v2("buffer", keyA, { ...sent, action: "update", version: "v3", text: text(3) });
    assert.deepEqual([updated.status, updated.json.version], [200, "v3"], "an update of one held");

    // A snapshot's panel: as it was (no fetch, no such address).
    const snapText = Buffer.from("# 快照\n");
    const snap = await v2("snapshot", keyA, { artifact: { id: "s-1", sha256: sha256Of(snapText) }, path: "docs/s.md", format: "markdown", source: snapText.toString("base64"), resources: [] });
    const snapGrant = await v2("grant", keyA, { workspace: "w", doc: { provider: "snapshot", id: snap.json.snapshot }, actions: ["view"], origin: ORIGIN });
    const snapPanel = await v2("panel", keyA, { grant: snapGrant.json.grant.id });
    const snapPage = await open(snapPanel.json.address, { "Sec-Fetch-Dest": "iframe" });
    assert.match(snapPage.headers["content-security-policy"], /connect-src 'none'/, "a snapshot's page fetches nothing");
    assert.equal(configOf(snapPage).follows, undefined);
    assert.equal((await open(`${snapPanel.json.address}fresh/rendered`, FETCH)).status, 404, "and has no such address");

    // Borrowed of the host's snapshot; another host's never.
    assert.equal((await v2("buffer", keyB, { action: "put", ...put({ id: "b", resourcesFrom: snap.json.snapshot }) })).status, 404);
    assert.equal((await v2("buffer", keyA, { action: "put", ...put({ id: "b", resourcesFrom: snap.json.snapshot }) })).status, 201);

    // Dropped: its page's next fetch the page of its problem.
    const dropped = await v2("buffer", keyA, { action: "drop", buffer: "draft-1" });
    assert.deepEqual([dropped.status, dropped.json.panels], [200, [made.json.panel]]);
    const gone = configOf(await fresh());
    assert.deepEqual([gone.problem, gone.wire.code, gone.gen], ["missing", "missing", 2], "dropped: missing");
    assert.equal((await v2("panel", keyA, { grant: granted.json.grant.id })).status, 404, "no panel made of it any more");

    // The hosts: their buffers counted, and let go with a host removed.
    const all = (await hosts("list")).json.hosts;
    assert.deepEqual([all.find((each) => each.id === one.json.host.id).buffers, all.find((each) => each.id === two.json.host.id).buffers], [1, 0]);
    const removed = await hosts("remove", { host: one.json.host.id });
    assert.deepEqual([removed.status, removed.json.buffers], [200, ["b"]]);
    assert.equal(routes.buffers.state(one.json.host.id, "b"), "missing");
    assert.equal(HOSTS_ROUTE, "/__gallery/host/v2/hosts");
    assert.ok(!log.some((line) => line.includes(WORDS)), "no word of a buffer in the log");
  } finally {
    await routes.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

// ---------- the in-process service's buffers ----------
{
  const kit = folder("service-kit");
  fs.mkdirSync(kit, { recursive: true });
  fs.writeFileSync(path.join(kit, EMBED_SCRIPT), "/* the page's script */");
  const service = await createEmbedService({ data: folder("service"), language: "zh", logger: { warn() {}, log() {} }, files: { kit, vendor: folder("service-vendor") } });
  try {
    const made = await service.buffer({ action: "put", ...put({ resources: [{ path: "docs/a.png", bytes: new Uint8Array(PNG) }] }) });
    assert.deepEqual([made.status, made.added], [201, true], "handed in as bytes");
    const grant = await service.grant({ workspace: "w", doc: { provider: "buffer", id: "draft-1" }, actions: ["view"], origin: "http://127.0.0.1:5173" });
    const panel = await service.panel({ grant: grant.grant.id });
    const page = await new Promise((resolve, reject) => {
      const at = new URL(panel.address);
      http.get({ host: "127.0.0.1", port: at.port, path: at.pathname, headers: { "Sec-Fetch-Dest": "iframe" } }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      }).on("error", reject);
    });
    assert.ok(page.includes(`${WORDS}，第 1 版`), "its panel shows it");
    assert.deepEqual([(await service.buffer({ action: "drop", buffer: "draft-1" })).status, (await service.buffer({ action: "list" })).buffers], [200, []]);
    assert.ok(!(fs.existsSync(folder("service")) ? fs.readdirSync(folder("service"), { recursive: true }) : []).some((name) => String(name).includes("draft")), "nothing of it written in its folder");
  } finally {
    await service.close();
  }
}

console.log("Checked the hosts' buffers: a put checked (its id, path, format, version, words, hash, files of its own or borrowed), each host's its own, its bounds (its buffers used longest ago let go, never the one just put or another host's; what it remembers of them), a version one put, what listens to one told of each change, its files its own or its snapshot's as the host holds it now, its source read at each ask and never a disk's; through the routes its put, update, list and drop, its grant and panel, its page that follows it (its policy, fresh/<view> as it is now with its generation not moved, its words put again or dropped seen at the next fetch) beside a snapshot's that fetches nothing; and the in-process service's.");

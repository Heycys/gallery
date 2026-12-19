import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { makePlace } from "../../src/core/documents/place.mjs";
import { sha256Of } from "../../src/core/snapshots.mjs";
import { CONTENT_KINDS, SNAPSHOT_KIND, contentProblem, nextGen, pageFeatures, panelKey, snapshotContent, snapshotMeta, snapshotRead } from "../../src/server/embed-content.mjs";
import { createEmbedSource } from "../../src/server/embed-source.mjs";
import { GRANT_PROVIDERS } from "../../src/server/host-grants.mjs";
import { snapshotPage, snapshotView } from "../../src/server/snapshot-page.mjs";
import { createSnapshotStore } from "../../src/server/snapshot-store.mjs";
import { EMBED_COUNT_MOST, EMBED_SCRIPT } from "../../src/shared/embed.mjs";
import { WIRE_FEATURES } from "../../src/shared/embed-wire.mjs";
import { parseDocKey } from "../../src/shared/view-sessions.mjs";

// The content sources of the embed (docs/embed.md "Sources": src/server/embed-content.mjs)
// and the embed source made of them (src/server/embed-source.mjs, "The embed"). A snapshot's source reads its store for one host
// alone, its words with their BOM, a range of its bytes, where a reference leads and its files by exactly their paths, a withdrawn
// file revoked, another host's snapshot missing, one let go for the quota evicted. A source of another shape is refused. What a
// page offers its host (pageFeatures) follows what the panel can do (src/shared/host-capabilities.mjs) and the grant's actions. A
// panel is a grant, a source, a view and a generation: its page's generation from 1, one more for each page a GET is sent (a HEAD
// spends none), its document's key the sessions' docKey; a panel of a source of the test's own, in memory, is served through that
// source alone (the store is never read), its pictures its own, the source closed with the panel however it ends. What the first
// protocol's page and host see is held by tests/unit/embed-guard.mjs, tests/unit/host-routes.mjs and the embed* scenarios, as before.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "embed-content-")));
const kit = path.join(root, "kit");
const vendor = path.join(root, "vendor");
fs.mkdirSync(path.join(vendor, "katex", "fonts"), { recursive: true });
fs.mkdirSync(kit, { recursive: true });
for (const file of ["runtime.js", "state.js", "tokens.js", "ui.js", "math.js", "tables.js", "code.js", "sheets.js", "dialogs.js", "charts.js"]) fs.writeFileSync(path.join(kit, file), `/* ${file} */`);
fs.writeFileSync(path.join(kit, "report.css"), "body{}");
fs.writeFileSync(path.join(kit, EMBED_SCRIPT), "/* the page's script */");
fs.writeFileSync(path.join(vendor, "katex", "katex.min.css"), ".katex{}");
const files = { kit, vendor };

const encode = (text) => new TextEncoder().encode(text);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
const PNG_B = Buffer.concat([PNG, Buffer.from("another")]);
const TEXT = "﻿# 标题\n\n正文一段。\n\n![图](assets/a.png)\n\n![旧图](assets/b.png)\n";
const source = encode(TEXT);
const bundle = { artifact: { id: "v-1", sha256: sha256Of(source) }, path: "docs/report.md", format: "markdown", source, resources: [{ path: "docs/assets/a.png", sha256: sha256Of(PNG), bytes: PNG }, { path: "docs/assets/b.png", sha256: sha256Of(PNG_B), bytes: PNG_B }] };
const OTHER = "h-0123456789abcdef0123";
const THIRD = "h-fedcba9876543210fedc";

const store = createSnapshotStore({ data: path.join(root, "data") });
const put = await store.put(bundle);
assert.ok(put.ok, JSON.stringify(put));
const snapshot = put.id;
assert.ok((await store.put(bundle, { host: OTHER })).ok);

// ---------- a snapshot's source ----------
const content = snapshotContent({ store, id: snapshot });
assert.equal(contentProblem(content), null, "a snapshot's source is a content source");
assert.deepEqual(CONTENT_KINDS, GRANT_PROVIDERS, "a source's kinds are a grant's providers");
assert.equal(content.kind, SNAPSHOT_KIND);
assert.deepEqual(content.doc, { provider: "snapshot", id: snapshot });
assert.ok(Object.isFrozen(content) && Object.isFrozen(content.doc));
assert.equal(content.subscribe, undefined, "a snapshot never changes: nothing to be told of");
const meta = await content.meta();
assert.deepEqual(meta, { ok: true, path: "docs/report.md", format: "markdown", size: source.length, version: "v-1", sha256: sha256Of(source), artifact: { id: "v-1", sha256: sha256Of(source) }, dialect: { wikilinks: false, breaks: false } });
const read = await content.read();
assert.equal(read.ok, true);
assert.equal(read.text, TEXT, "its words with their byte order mark");
assert.deepEqual(Buffer.from(read.bytes), Buffer.from(source));
assert.deepEqual({ ok: true, ...read.meta }, meta, "what it read is what it is");
assert.equal(read.place.relativePath, "docs/report.md", "composed at its place in a root of no disk");
assert.deepEqual(read.resolve("assets/a.png"), { ok: true, path: "docs/assets/a.png", sha256: sha256Of(PNG), size: PNG.length, type: "image/png" });
assert.equal(read.resolve("./assets/a.png").path, "docs/assets/a.png");
assert.equal(read.resolve("/docs/assets/a.png").path, "docs/assets/a.png", "from its root");
for (const ref of ["assets/none.png", "assets/A.png", "../../out.png", "report.md", ""]) assert.equal(read.resolve(ref).ok, false, `nothing of that name: ${ref}`);
// A range of its bytes, held to them.
assert.deepEqual([...(await content.bytes(0, 3)).bytes], [0xef, 0xbb, 0xbf], "the first three bytes, its BOM");
assert.equal((await content.bytes(0, 3)).size, source.length);
assert.deepEqual(Buffer.from((await content.bytes(3, 9)).bytes), Buffer.from(source.subarray(3, 9)));
assert.equal((await content.bytes(-10, 1e12)).bytes.length, source.length, "held to the whole");
assert.equal((await content.bytes(9, 3)).bytes.length, 0, "an end before its start: nothing");
assert.equal((await content.bytes()).bytes.length, source.length, "the whole, by default");
// Its files by exactly their paths.
const picture = await content.resource("docs/assets/a.png");
assert.equal(picture.ok, true);
assert.equal(picture.type, "image/png");
assert.deepEqual(Buffer.from(picture.bytes), PNG);
for (const relative of ["docs/assets/A.png", "assets/a.png", "docs/report.md", "docs/assets/none.png", "../x.png"]) assert.equal((await content.resource(relative)).ok, false, `no file there: ${relative}`);
// Another host's: what it holds alone.
const elsewhere = snapshotContent({ store, id: snapshot, host: THIRD });
assert.deepEqual(await elsewhere.meta(), { ok: false, reason: "missing" }, "a snapshot another host holds is none to this one");
assert.deepEqual(await elsewhere.read(), { ok: false, reason: "missing" });
assert.equal((await elsewhere.resource("docs/assets/a.png")).ok, false);
assert.equal((await elsewhere.bytes(0, 3)).ok, false);
// A file withdrawn by one host: revoked to it, at the next ask (nothing kept between them), and as it was to the other.
assert.ok((await store.revoke({ id: snapshot, path: "docs/assets/b.png" })).ok);
assert.equal((await content.read()).resolve("assets/b.png").reason, "revoked");
assert.equal((await content.resource("docs/assets/b.png")).reason, "revoked");
const other = snapshotContent({ store, id: snapshot, host: OTHER });
assert.equal((await other.read()).resolve("assets/b.png").ok, true, "the other host's as it was");
assert.equal((await other.resource("docs/assets/b.png")).ok, true);
// Let go for the quota: evicted.
const small = createSnapshotStore({ data: path.join(root, "small"), quota: source.length + PNG.length + PNG_B.length + 10 });
const first = await small.put(bundle);
const laterSource = encode(`${TEXT}\n第二版多了一段，图也换了。\n`);
const later = await small.put({ ...bundle, artifact: { id: "v-2", sha256: sha256Of(laterSource) }, source: laterSource, resources: [{ path: "docs/assets/a.png", sha256: sha256Of(PNG_B), bytes: PNG_B }] });
assert.ok(first.ok && later.ok && first.id !== later.id);
const evicted = snapshotContent({ store: small, id: first.id });
assert.deepEqual(await evicted.meta(), { ok: false, reason: "evicted" });
assert.deepEqual(await evicted.read(), { ok: false, reason: "evicted" });
assert.equal((await snapshotContent({ store: small, id: later.id }).meta()).version, "v-2");
// Made of a store and an id alone.
assert.throws(() => snapshotContent({ store: null, id: snapshot }), TypeError);
assert.throws(() => snapshotContent({ store, id: "" }), TypeError);
content.close();

// ---------- a source of another shape ----------
const fine = { kind: "buffer", doc: { provider: "buffer", id: "b-1" }, meta() {}, read() {}, bytes() {}, resource() {}, close() {} };
assert.equal(contentProblem(fine), null);
for (const [what, wrong] of [
  ["none", null], ["a string", "snapshot"], ["another kind", { ...fine, kind: "web" }], ["a doc of another provider", { ...fine, doc: { provider: "file", id: "b-1" } }],
  ["a doc without an id", { ...fine, doc: { provider: "buffer", id: "" } }], ["no doc", { ...fine, doc: undefined }], ["no read", { ...fine, read: undefined }],
  ["no resource", { ...fine, resource: "x" }], ["no close", { ...fine, close: null }], ["no bytes", { ...fine, bytes: undefined }], ["a subscribe of no function", { ...fine, subscribe: 1 }],
]) assert.notEqual(contentProblem(wrong), null, what);

// ---------- what a page offers its host ----------
const md = { path: "docs/report.md", format: "markdown", size: 1000 };
assert.deepEqual(WIRE_FEATURES, ["quote", "save", "actions", "links"], "the features this checks");
assert.deepEqual(pageFeatures({ kind: "snapshot" }), ["actions"], "a page of a problem: its ways on alone");
assert.deepEqual(pageFeatures({ kind: "snapshot", meta: md }), ["quote", "actions", "links"], "v1's panel: it views and quotes");
assert.deepEqual(pageFeatures({ kind: "snapshot", meta: md, actions: ["view"] }), ["actions", "links"], "a grant of view alone: no quote");
assert.deepEqual(pageFeatures({ kind: "snapshot", meta: md, actions: ["view", "quote"] }), ["quote", "actions", "links"]);
assert.deepEqual(pageFeatures({ kind: "snapshot", meta: md, actions: ["view", "quote", "edit", "export", "commit"] }), ["quote", "actions", "links"], "a snapshot is never saved, whatever is granted");
assert.deepEqual(pageFeatures({ kind: "snapshot", meta: { ...md, size: 25_000_000 } }), ["actions", "links"], "past the panel's bounds: no quote");
assert.deepEqual(pageFeatures({ kind: "snapshot", meta: { ...md, format: "no-such-format" } }), ["actions"], "of no kind of file");
assert.deepEqual(pageFeatures({ kind: "buffer", meta: md, actions: ["view", "quote", "edit"] }), ["quote", "save", "actions", "links"], "a buffer of Markdown shows, quotes and saves as granted (host-capabilities.mjs EMBED_BUILT: its edit built)");
assert.deepEqual(pageFeatures({ kind: "buffer", meta: md, actions: ["view", "quote"] }), ["quote", "actions", "links"], "a grant that edits nothing: no save");
assert.deepEqual(pageFeatures({ kind: "file", meta: md, actions: ["view", "quote", "edit"] }), ["quote", "save", "actions", "links"], "a file's Markdown shows, quotes and saves as granted (H14: src/server/embed-file.mjs)");
assert.deepEqual(pageFeatures({ kind: "file", meta: { ...md, path: "site/page.html", format: "web-html" }, actions: ["view", "quote", "edit"] }), ["actions", "links"], "a file's page of HTML: not built (Gallery's own page edits it)");

// ---------- a panel's key and generation ----------
const key = panelKey({ host: "local", content });
assert.deepEqual(parseDocKey(key), { host: "local", workspace: null, provider: "snapshot", id: snapshot });
assert.notEqual(panelKey({ host: OTHER, workspace: "a", content }), panelKey({ host: OTHER, workspace: "b", content }), "two workspaces, two documents");
assert.notEqual(panelKey({ host: OTHER, content }), key, "two hosts, two documents");
assert.ok(!key.includes("report"), "a path is never part of it");
assert.deepEqual([nextGen(0), nextGen(1), nextGen(41), nextGen(-3), nextGen(null), nextGen(1.5), nextGen(EMBED_COUNT_MOST)], [1, 2, 42, 1, 1, 1, EMBED_COUNT_MOST]);

// ---------- the page made of what a source read ----------
const address = (relative) => `/e/cap/r/${relative}`;
const kept = await store.source(snapshot);
const byManifest = await snapshotPage({ manifest: kept.manifest, text: kept.text, address });
const byRead = await snapshotPage({ read: snapshotRead(kept.manifest, kept.text), address });
assert.equal(byRead.html, byManifest.html, "a manifest and its source's read make one page");
assert.deepEqual(byRead.lines, byManifest.lines);
assert.ok(byRead.html.includes('src="/e/cap/r/docs/assets/a.png"') && byRead.html.includes('data-snapshot-missing="revoked"'), "a picture the source leads, one withdrawn grey");
assert.deepEqual(snapshotMeta(kept.manifest), (await content.read()).meta);
// The pictures are where the source says, whatever its words name.
const elsewhereRead = { ...snapshotRead(kept.manifest, kept.text), resolve: () => ({ ok: true, path: "x/y.png" }) };
const led = await snapshotPage({ read: elsewhereRead, address });
assert.equal([...led.html.matchAll(/src="\/e\/cap\/r\/x\/y\.png"/g)].length, 2, "each picture where the source's resolve leads it");
assert.ok(snapshotView('<img src="a.png">', { resolve: () => ({ ok: false, reason: "missing" }), address }).includes('data-snapshot-missing="missing"'));
await assert.rejects(snapshotPage({ text: "# x", address }), /content source/, "no read and no manifest: no page");

// ---------- through the embed source ----------
const ask = (port, pathname, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: "127.0.0.1", port, path: pathname, method, setHost: false, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks), text: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end();
});
const configOf = (answer) => JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(answer.text)[1]);
const HOST = "http://127.0.0.1:5173";
const GRANT = "G".repeat(24);
const GONE = "X".repeat(24);
const warned = [];
const logger = { warn: (line) => warned.push(line) };
const embed = createEmbedSource({ store, files, granted: (host, grant) => grant === GRANT, logger });

// A panel of v1's: its grant none, its source the snapshot's, its view the first one, no page yet.
const made = await embed.open({ snapshot, origin: HOST });
const port = Number(new URL(made.address).port);
const page = new URL(made.address).pathname;
const said = embed.describe(made.panel);
assert.deepEqual({ ...said, doc: { ...said.doc } }, { id: made.panel, host: "local", grant: null, actions: null, doc: { provider: "snapshot", id: snapshot }, key, view: "rendered", gen: 0 });
assert.equal(embed.describe(made.panel, { host: OTHER }), null, "another host's: none");
assert.ok(!JSON.stringify(said).includes(page.split("/")[2]), "nothing that opens it");
// Each page a GET is sent one generation more; a HEAD spends none.
const one = await ask(port, page, { headers: { "Sec-Fetch-Dest": "iframe" } });
assert.equal(one.status, 200);
const config = configOf(one);
assert.equal(config.gen, 1, "the first page: generation 1");
assert.deepEqual(config.features, ["quote", "actions", "links"]);
assert.deepEqual(config.doc, { provider: "snapshot", id: snapshot, path: "docs/report.md", format: "markdown", version: "v-1", sha256: sha256Of(source) });
// The second protocol's part: the document's session and what the page answers ready with (tests/unit/embed-page.mjs reads the rest).
assert.ok(/^[A-Za-z0-9_-]{43}$/.test(config.wire?.session ?? "") && config.wire.abilities?.actions?.view === true && Array.isArray(config.wire.abilities.views) && config.wire.words?.problems?.revoked, "its wire part: session, abilities, words");
assert.equal(config.snapshot, snapshot, "the first protocol's fields as they were");
assert.deepEqual(config.artifact, { id: "v-1", sha256: sha256Of(source) });
assert.equal(config.v, 1);
assert.deepEqual(config.versions, [1, 2], "a panel of v1's: either protocol");
assert.ok(one.text.includes(`src="/e/${page.split("/")[2]}/r/docs/assets/a.png"`), "its picture at the panel's address");
assert.equal(configOf(await ask(port, page)).gen, 2, "a reload: the next generation");
assert.equal((await ask(port, page, { method: "HEAD" })).status, 200);
assert.equal(embed.describe(made.panel).gen, 2, "a HEAD spends none");
const sourceView = configOf(await ask(port, `${page}source`));
assert.deepEqual([sourceView.view, sourceView.gen], ["source", 3], "the other view: the next generation");
assert.equal((await ask(port, `${page}r/docs/assets/a.png`, { headers: { "Sec-Fetch-Site": "same-origin" } })).status, 200, "its picture through its source");
assert.equal((await ask(port, `${page}r/docs/assets/b.png`, { headers: { "Sec-Fetch-Site": "same-origin" } })).status, 404, "a file withdrawn: nothing");
// A problem's page: its generation, its ways on alone, its document's provider and id alone.
const whole = await store.revoke({ id: snapshot });
assert.deepEqual(embed.revoked(whole), [made.panel]);
const notice = configOf(await ask(port, page));
assert.deepEqual([notice.problem, notice.gen, notice.features, notice.doc, notice.versions], ["revoked", 4, ["actions"], { provider: "snapshot", id: snapshot }, [1, 2]]);
assert.ok((await store.put(bundle)).ok);

// A panel of a grant's: its actions held to what the grant gives, its workspace in its document's key.
const granted = await embed.open({ snapshot, origin: HOST, host: OTHER, grant: GRANT });
assert.deepEqual(embed.describe(granted.panel, { host: OTHER }).actions, ["view"], "a grant whose actions were not said: view alone");
const grantedConfig = configOf(await ask(port, new URL(granted.address).pathname));
assert.deepEqual([grantedConfig.features, grantedConfig.versions], [["actions", "links"], [2]], "a grant's panel: the second protocol alone (v1 has no grant to hold it to)");
const quoting = await embed.open({ snapshot, origin: HOST, host: OTHER, grant: GRANT, actions: ["quote", "view"], workspace: "ws-1" });
const quotingSaid = embed.describe(quoting.panel, { host: OTHER });
assert.deepEqual(quotingSaid.actions, ["view", "quote"], "in the grants' order");
assert.deepEqual(parseDocKey(quotingSaid.key), { host: OTHER, workspace: "ws-1", provider: "snapshot", id: snapshot });
assert.deepEqual(configOf(await ask(port, new URL(quoting.address).pathname)).features, ["quote", "actions", "links"]);
assert.equal(await embed.open({ snapshot, origin: HOST, host: OTHER, grant: GONE }), null, "a grant gone: no panel");
for (const [what, wanted] of [
  ["actions of no grant", { snapshot, actions: ["view", "fly"] }], ["actions not a list", { snapshot, actions: "view" }], ["a workspace of no shape", { snapshot, workspace: "" }],
  ["no snapshot and no source", {}], ["a source of another shape", { content: { ...fine, read: undefined } }],
]) await assert.rejects(embed.open({ origin: HOST, ...wanted }), /panel/, what);

// A source of the test's own, in memory: the panel served through it alone (the store never read), its pictures its own.
const memoryText = "# 内存里的稿子\n\n一段字。\n\n![图](pic.png)\n";
const memoryBytes = encode(memoryText);
const memory = ({ id = "buf-1", read: reading, resource } = {}) => {
  const source = {
    closed: 0,
    kind: "buffer",
    doc: { provider: "buffer", id },
    async meta() { return { ok: true, path: "drafts/memo.md", format: "markdown", size: memoryBytes.length, version: "m-3", sha256: sha256Of(memoryBytes) }; },
    async read() {
      if (reading) return reading;
      const place = makePlace({ fileId: "memory-1", folderId: null, sourcePath: path.resolve(path.sep, "gallery-memory", "drafts", "memo.md"), baseDir: path.resolve(path.sep, "gallery-memory", "drafts"), resourceRoot: path.resolve(path.sep, "gallery-memory"), locationRevision: "m-3", relativePath: "drafts/memo.md" });
      return { ok: true, meta: (await source.meta()), text: memoryText, bytes: memoryBytes, place, resolve: (ref) => (ref === "pic.png" ? { ok: true, path: "drafts/pic.png", sha256: sha256Of(PNG), size: PNG.length, type: "image/png" } : { ok: false, reason: "missing" }) };
    },
    async bytes(start, end) { return { ok: true, bytes: memoryBytes.subarray(start, end), size: memoryBytes.length }; },
    async resource(relative) { return resource ? resource(relative) : relative === "drafts/pic.png" ? { ok: true, path: relative, sha256: sha256Of(PNG), size: PNG.length, type: "image/png", bytes: PNG } : { ok: false, reason: "missing" }; },
    close() { source.closed += 1; },
  };
  return source;
};
const untouched = new Proxy({}, { get() { throw new Error("the store is read for a panel of another source"); } });
const apart = createEmbedSource({ store: untouched, files, granted: (host, grant) => grant === GRANT, logger });
const buffer = memory();
const shown = await apart.open({ content: buffer, origin: HOST, view: "source" });
const apartPort = Number(new URL(shown.address).port);
const apartPage = new URL(shown.address).pathname;
const cap = apartPage.split("/")[2];
const rendered = await ask(apartPort, `${apartPage}rendered`);
assert.equal(rendered.status, 200);
assert.ok(rendered.text.includes("内存里的稿子") && rendered.text.includes(`src="/e/${cap}/r/drafts/pic.png"`), "its words, its picture where its source leads it");
const memoryConfig = configOf(rendered);
assert.deepEqual([memoryConfig.snapshot, memoryConfig.gen, memoryConfig.view], [null, 1, "rendered"], "no snapshot's id for another source");
assert.deepEqual(memoryConfig.doc, { provider: "buffer", id: "buf-1", path: "drafts/memo.md", format: "markdown", version: "m-3", sha256: sha256Of(memoryBytes) });
assert.deepEqual(memoryConfig.features, ["quote", "actions", "links"], "a host's buffer of Markdown: quoted (a panel of v1's), nothing saved");
assert.equal(memoryConfig.follows, undefined, "a source of no subscribe: its page follows nothing");
assert.match(rendered.headers["content-security-policy"], /connect-src 'none'/);
assert.deepEqual(memoryConfig.artifact, {}, "no artifact of a source that has none");
assert.match((await ask(apartPort, apartPage)).text, /class="ln"/, "first shown in the view its maker asked for");
const memoryPicture = await ask(apartPort, `${apartPage}r/drafts/pic.png`, { headers: { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "image" } });
assert.equal(memoryPicture.status, 200);
assert.equal(memoryPicture.headers["content-type"], "image/png");
assert.deepEqual(memoryPicture.body, PNG);
assert.equal((await ask(apartPort, `${apartPage}r/drafts/other.png`, { headers: { "Sec-Fetch-Site": "same-origin" } })).status, 404);
assert.deepEqual(apart.describe(shown.panel).doc, { provider: "buffer", id: "buf-1" });
assert.deepEqual(apart.revoked({ snapshots: ["buf-1"], paths: [{ id: "buf-1", path: "drafts/pic.png" }] }), [], "a withdrawal of snapshots touches no other source's panel");
// A file of no bytes, or of no type: nothing.
const careless = await apart.open({ content: memory({ id: "buf-2", resource: (relative) => ({ ok: true, path: relative, type: "image/png", bytes: "not bytes" }) }), origin: HOST });
assert.equal((await ask(apartPort, `${new URL(careless.address).pathname}r/drafts/pic.png`)).status, 404);
const typeless = await apart.open({ content: memory({ id: "buf-3", resource: (relative) => ({ ok: true, path: relative, bytes: PNG }) }), origin: HOST });
assert.equal((await ask(apartPort, `${new URL(typeless.address).pathname}r/drafts/pic.png`)).status, 404);
// A source that cannot read: the first protocol's words (it has no evicted), its ways on alone.
const failing = await apart.open({ content: memory({ id: "buf-4", read: { ok: false, reason: "evicted" } }), origin: HOST });
const failed = configOf(await ask(apartPort, new URL(failing.address).pathname));
assert.deepEqual([failed.problem, failed.features, failed.gen, failed.doc], ["missing", ["actions"], 1, { provider: "buffer", id: "buf-4" }]);

// The source closed with its panel, however the panel ends, once.
assert.ok(apart.dispose(shown.panel));
assert.equal(buffer.closed, 1, "disposed: closed");
assert.equal(apart.dispose(shown.panel), false);
assert.equal(buffer.closed, 1, "once");
assert.equal((await ask(apartPort, apartPage)).status, 404);
const ofGrant = memory({ id: "buf-5" });
const ofGrantPanel = await apart.open({ content: ofGrant, origin: HOST, host: OTHER, grant: GRANT });
assert.deepEqual(apart.closeGrants([GRANT]), [ofGrantPanel.panel]);
assert.equal(ofGrant.closed, 1, "its grant withdrawn: closed");
const ofHost = memory({ id: "buf-6" });
await apart.open({ content: ofHost, origin: HOST, host: OTHER, grant: GRANT });
apart.closeHost(OTHER);
assert.equal(ofHost.closed, 1, "its host removed: closed");
const refused = memory({ id: "buf-7" });
assert.equal(await apart.open({ content: refused, origin: HOST, host: OTHER, grant: GONE }), null);
assert.equal(refused.closed, 1, "no panel made of it (its grant gone): closed at once");
const faulty = { ...memory({ id: "buf-8" }), close() { throw Object.assign(new Error("secret words of the document"), { code: "EFAULTY" }); } };
const faultyPanel = await apart.open({ content: faulty, origin: HOST });
assert.ok(apart.dispose(faultyPanel.panel), "a source whose close fails: the panel goes all the same");
await new Promise((resolve) => setImmediate(resolve));
assert.ok(warned.some((line) => line.includes("EFAULTY")) && !warned.some((line) => line.includes("secret")), "its fault logged by its code, never its words");
const last = [memory({ id: "buf-9" }), memory({ id: "buf-10" })];
for (const each of last) await apart.open({ content: each, origin: HOST });
await apart.close();
assert.deepEqual(last.map((each) => each.closed), [1, 1], "the server stopped: every source closed");
for (const each of [careless, typeless, failing]) assert.equal(apart.has(each.panel), false);

await embed.close();
console.log("Checked the embed's content sources: a snapshot's for one host alone (its words with their BOM, a range of its bytes, where a reference leads, its files by exactly their paths, a withdrawn file revoked at the next ask, another host's missing, one let go evicted), a source of another shape refused, a page's features held to what the panel can do and its grant gives (never save for a snapshot, its ways on alone for a problem), a panel's key the sessions' docKey and its generation one more for each page a GET is sent (none for a HEAD); the page made of a source's read the same as of its manifest, its pictures where the source leads; a panel of a source in memory served by that source alone, its pictures its own, the source closed once however the panel ends (disposed, its grant withdrawn, its host removed, no panel made, the server stopped), its close's fault logged by its code alone.");

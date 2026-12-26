import "./workspace-env.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import * as documents from "../../src/core/documents/index.mjs";
import { BASE32, ID_LENGTH, base32, idBytes, isBlockId, isFileId, isFolderId, isNativeId, nativeIdOf, newFileId, newFolderId, newNativeId } from "../../src/core/ids.mjs";
import { CAPABILITIES, EDIT_PLANS, applyTextPlan, createFormatRegistry, memorySource, planProblems } from "../../src/core/formats.mjs";
import { PURPOSES, REFUSALS as RESOURCE_REFUSALS, UPLOAD_FOLDER, referenceKind, uploadName } from "../../src/core/resources.mjs";
import { CHART_SCRIPT_KINDS, FRAME_CHANNEL, FRAME_MESSAGES, LIMITS, OFFLINE_POLICY, PAGE_CHANNEL, framePolicy, frameMessage, isNonce, nonceAttribute, pageMessage, pagePolicy, policyText, scriptRuns } from "../../src/core/security.mjs";
import { mediaAddress, mediaUrl } from "../../src/shared/media.mjs";

// The core's contracts (src/core/, docs/internals.md "Core contracts", locked by 1a′): the pure parts the stages that
// fill them (1b, 1c, 1d, 1e) build on. The ids made and checked, the documents' shapes, the edit plans, the references'
// words, the trusted page's policy as text and the messages a chart frame may send.

// ---------- ids ----------
{
  const bytes = (fill) => () => new Uint8Array(16).fill(fill);
  assert.equal(newFileId(bytes(0)), "a".repeat(ID_LENGTH), "all zeros: the alphabet's first letter");
  assert.equal(newFileId(bytes(255)), `${"7".repeat(ID_LENGTH - 1)}4`, "all ones: its last, the last character's two low bits zero");
  assert.equal(ID_LENGTH, 26);
  for (let round = 0; round < 200; round++) {
    const id = newFileId();
    assert.ok(isFileId(id) && id.length === 26 && id === id.toLowerCase(), id);
    assert.equal(base32(idBytes(id)), id, "one spelling: its bytes give it back");
  }
  assert.notEqual(newFileId(), newFileId(), "random");
  assert.ok(isFolderId(newFolderId()), "a folder id: the same shape");
  for (const value of ["", "a".repeat(25), "a".repeat(27), "A".repeat(26), `${"a".repeat(25)}b`, `${"a".repeat(25)}8`, "ws-0a1b2c", "fp-0a1b2c", "doc-0a1b2c3d", null, undefined, 42]) {
    assert.ok(!isFileId(value) && !isFolderId(value), `not an id: ${value}`);
  }
  assert.equal(idBytes("not an id"), null);
  assert.deepEqual([...BASE32].sort().join(""), "234567abcdefghijklmnopqrstuvwxyz", "lower case: a folder named by it is one on a volume that does not tell case apart");
  // Native ID: a standard UUID, version 4 when Gallery makes one; any version, either case, read.
  const native = newNativeId();
  assert.match(native, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(newNativeId(), native);
  assert.equal(newNativeId(() => new Uint8Array(16)), "00000000-0000-4000-8000-000000000000");
  assert.ok(isNativeId("0190A8C2-7B1E-7C3D-9E4F-0A1B2C3D4E5F") && nativeIdOf("0190A8C2-7B1E-7C3D-9E4F-0A1B2C3D4E5F") === "0190a8c2-7b1e-7c3d-9e4f-0a1b2c3d4e5f", "another tool's, its case made Gallery's");
  for (const value of ["", "0190a8c27b1e7c3d9e4f0a1b2c3d4e5f", "{0190a8c2-7b1e-7c3d-9e4f-0a1b2c3d4e5f}", newFileId(), null]) assert.ok(!isNativeId(value) && nativeIdOf(value) === null, `no Native ID: ${value}`);
  assert.ok(!isNativeId(newFileId()) && !isFileId(native), "the identities never pass for each other");
  assert.ok(isBlockId("ab12cd34") && !isBlockId("12abcd34") && !isBlockId("ab12cd3"), "a block id as it is");
}

// ---------- the documents' contracts ----------
{
  const place = documents.makePlace({ fileId: newFileId(), folderId: newFolderId(), sourcePath: "/f/a.html", baseDir: "/f", resourceRoot: "/f", locationRevision: "r1", relativePath: "a.html" });
  assert.ok(documents.isPlace(place) && Object.isFrozen(place));
  assert.ok(!documents.isPlace({ ...place, folderId: 7 }) && !documents.isPlace({ ...place, locationRevision: undefined }));
  assert.throws(() => documents.makePlace({ ...place, relativePath: 3 }), /needs relativePath/);
  assert.equal(documents.shardOf(null), "loose/files.json", "where 0.5.3 kept a file opened by itself: the loose shard");
  assert.equal(documents.shardOf("abc"), "folders/abc/files.json", "a folder's files: its own shard");
  assert.deepEqual(documents.evidenceOf({ size: 3, sha256: "x", other: 1 }), { size: 3, mtimeMs: null, ino: null, dev: null, birthtimeNs: null, sha256: "x", nativeId: null });
  assert.deepEqual(documents.FILE_STATES, ["present", "missing", "pending"]);
  const kept = documents.statePaths("/data", "abc");
  assert.equal(kept.history, path.join("/data", "documents", "abc", "history"));
  assert.equal(kept.annotations, path.join("/data", "documents", "abc", "annotations.json"));
  assert.equal(kept.agent, path.join("/data", "documents", "abc", "agent.json"), "发送给 Agent's binding and deliveries (0.5.2): kept with the file id");
  assert.ok(Object.values(documents.STATE_KINDS).every((kind) => kind.kept), "every kind of a document's state is kept: the caches are apart");
  assert.equal(documents.cachePath("/data", "search"), path.join("/data", "cache", "search"));
  assert.deepEqual(documents.CACHE_NAMES, ["tree", "search", "formats", "links", "facts", "mentions"], "the backlinks' index (0.5.2), the cards' facts (0.5.4) and which notes name a file caches of their own");
  assert.equal(documents.cachePath("/data", "links"), path.join("/data", "cache", "links"));
  assert.throws(() => documents.cachePath("/data", "history"), /no cache history/);
  const version = documents.makeVersion({ source: "s", interpretation: "i", location: "l", grant: "g" });
  assert.deepEqual(documents.versionStep(version, version), { step: "go", parts: [] });
  assert.deepEqual(documents.versionStep(version, { ...version, source: "t" }), { step: "merge", parts: ["source"] });
  assert.deepEqual(documents.versionStep(version, { ...version, interpretation: "j" }), { step: "check", parts: ["interpretation"] }, "the same bytes read another way: checked again");
  assert.deepEqual(documents.versionStep(version, { ...version, source: "t", location: "m" }).step, "check");
  assert.throws(() => documents.makeVersion({ source: "s" }), /needs interpretation, location, grant/);
  assert.deepEqual(documents.lockOrder(["b", "a", "c", "a"]), ["a", "b", "c"], "each once, in one order: no two coordinated operations wait on each other");
  assert.equal(documents.lockName("abc"), "locks/abc.lock");
}

// ---------- formats: the edit plans, the source handle, the registry ----------
{
  assert.deepEqual(EDIT_PLANS, ["splice", "units", "whole", "rewrite"]);
  assert.ok(planProblems({ kind: "rewrite", edit: null, expect: { size: 1, mtimeMs: 1 } }).length, "a rewrite says its new file");
  assert.deepEqual(planProblems({ kind: "rewrite", edit: async () => {}, expect: { size: 1, mtimeMs: 1 } }), []);
  assert.ok(["edit", "review", "revert", "history", "export", "annotate", "source"].every((name) => name in CAPABILITIES));
  const units = { kind: "units", base: "h", edits: [{ start: 0, end: 1, text: "A" }, { start: 3, end: 3, text: "!" }] };
  assert.deepEqual(planProblems(units, 5), []);
  assert.equal(applyTextPlan("abcde", units), "Abc!de");
  assert.equal(applyTextPlan("abcde", { kind: "whole", text: "x", expect: "abcde" }), "x");
  assert.ok(planProblems({ kind: "units", base: "h", edits: [{ start: 3, end: 4, text: "" }, { start: 1, end: 2, text: "" }] }).length, "out of order");
  assert.ok(planProblems({ kind: "units", base: "h", edits: [{ start: 0, end: 9, text: "" }] }, 5).length, "past the end");
  assert.ok(planProblems({ kind: "units", edits: [] }).length, "no base");
  assert.ok(planProblems({ kind: "whole", text: "x" }).length, "no expect");
  assert.ok(planProblems({ kind: "splice", splices: [{ start: 0, end: 1, bytes: "x" }], expect: { size: 1, mtimeMs: 1, around: [] } }).length, "a splice's bytes are bytes");
  assert.deepEqual(planProblems({ kind: "splice", splices: [{ start: 0, end: 1, bytes: new Uint8Array([65]) }], expect: { size: 1, mtimeMs: 1, around: [] } }, 1), []);
  assert.ok(planProblems({ kind: "rewrite" }).length && planProblems(null).length);
  assert.throws(() => applyTextPlan("x", { kind: "splice" }), /not put into a text/);
  const source = memorySource("Gallery 文档");
  assert.equal(source.size, new TextEncoder().encode("Gallery 文档").length);
  assert.equal(await source.text(), "Gallery 文档");
  assert.equal(new TextDecoder().decode(await source.bytes(0, 7)), "Gallery");
  const chunks = [];
  for await (const chunk of source.stream(8)) chunks.push(...chunk);
  assert.equal(new TextDecoder().decode(new Uint8Array(chunks)), "文档");
  const html = { id: "gallery-html" };
  const web = { id: "web-html" };
  const markdown = { id: "markdown" };
  const registry = createFormatRegistry([html, web, markdown], { "gallery-html": (name) => /\.html?$/i.test(name), "web-html": (name) => /\.html?$/i.test(name), markdown: (name) => /\.md$/i.test(name) });
  assert.deepEqual(registry.forName("a.HTML"), [html, web], "an .html is either until it is looked at (lazy)");
  assert.equal(registry.formatOf("a.html"), null, "a name alone does not settle it");
  assert.equal(registry.formatOf("a.md"), markdown);
  assert.equal(registry.byId("web-html"), web);
}

// ---------- resources: the words of a resolution, the default upload ----------
{
  assert.ok(["picture", "file", "embed", "icon", "link"].every((purpose) => purpose in PURPOSES));
  assert.ok(["root", "outside", "escape", "scheme", "type"].every((reason) => reason in RESOURCE_REFUSALS));
  assert.deepEqual(["assets/a.png", "../figures/a.png", "https://x/a.png", "data:image/png;base64,", "javascript:x", "mailto:a@b", ""].map(referenceKind), ["file", "file", "web", "data", "none", "none", "none"]);
  assert.equal(UPLOAD_FOLDER, "assets");
  assert.equal(uploadName({ kind: "image", sha256: "0123456789abcdef", extension: "png" }), "image-0123456789ab.png", "the media store's names, by the content");
  // What makes an address and what reads one back are one module's (src/shared/media.mjs).
  const made = mediaUrl("asset", "alpha", "assets/a.png");
  assert.deepEqual(mediaAddress(made), { route: "asset", id: "alpha", value: "assets/a.png" });
  assert.deepEqual(mediaAddress(`http://127.0.0.1:8080${made}?v=0123ab`, { routes: ["asset"], whole: true }), { route: "asset", id: "alpha", value: "assets/a.png" });
  assert.equal(mediaAddress(`http://127.0.0.1:8080${made}`), null, "a path alone (a request's pathname): no origin before it");
  assert.equal(mediaAddress("/__gallery/edit/file/alpha/assets/a.pdf", { routes: ["asset"], whole: true }), null);
}

// ---------- security: the trusted page's policy, the chart frames' messages ----------
{
  const nonce = "AAAAAAAAAAAAAAAAAAAAAA";
  assert.ok(isNonce(nonce) && isNonce("abc-_DEF0123456789abcdefg==") && !isNonce("short") && !isNonce("has space in it 0123456789") && !isNonce("'nonce'0123456789012345"));
  assert.equal(policyText(pagePolicy(nonce)), [
    "default-src 'self'", `script-src 'nonce-${nonce}'`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:", "connect-src 'self' data:",
    "media-src 'self' data: blob:", "frame-src 'none'", "worker-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'",
  ].join("; "), "a document's scripts never run: the nonce alone, never 'self' or 'strict-dynamic'");
  const opened = pagePolicy(nonce, { remoteImages: true, embeds: "http://127.0.0.1:8080/__gallery/edit/embed/", web: true, sandbox: "http://127.0.0.1:8081" });
  assert.deepEqual([opened["img-src"].at(-1), opened["frame-src"]], ["https:", ["http://127.0.0.1:8080/__gallery/edit/embed/", "http://127.0.0.1:8081", "https:"]]);
  assert.ok(!policyText(opened).includes("'self' 'unsafe-eval'") && !/script-src[^;]*'self'/.test(policyText(opened)));
  assert.throws(() => pagePolicy("guess"), /needs a nonce/);
  assert.throws(() => pagePolicy(nonce, { sandbox: "http://x; script-src *" }), /no source a policy takes/, "nothing given adds a directive");
  assert.throws(() => pagePolicy(nonce, { embeds: "/__gallery/edit/embed/" }), /no source a policy takes/, "a bare path is no source CSP reads");
  assert.equal(nonceAttribute(nonce), ` nonce="${nonce}"`);
  const frame = policyText(framePolicy("http://127.0.0.1:8080"));
  assert.ok(frame.startsWith("sandbox allow-scripts; default-src 'none'") && frame.includes("connect-src 'none'") && frame.endsWith("frame-ancestors http://127.0.0.1:8080"), frame);
  assert.throws(() => framePolicy([]), /names the Gallery origins/);
  assert.ok(policyText(OFFLINE_POLICY).includes("connect-src 'none'") && !policyText(OFFLINE_POLICY).includes("'self'"), "an offline page reaches no network and no origin");
  // The frames' messages: only what a frame sends the page, from the frame that sends it, its fields held.
  const sent = new Set(["c1"]);
  const from = (data, kind = "live") => frameMessage({ g: FRAME_CHANNEL, ...data }, { from: kind, sent });
  assert.deepEqual(from({ t: "ready" }), { ok: true, message: { t: "ready" } });
  assert.deepEqual(from({ t: "size", height: 120.6 }), { ok: true, message: { t: "size", height: 121 } });
  assert.deepEqual(from({ t: "size", height: 1e9 }).message.height, LIMITS.height, "held to the tallest");
  assert.deepEqual(from({ t: "size", height: -5 }).message.height, 0);
  for (const height of [Number.NaN, Infinity, "120", null]) assert.equal(from({ t: "size", height }).ok, false, `no height: ${height}`);
  assert.deepEqual(from({ t: "drawn", id: "c1", html: "<svg></svg>", height: 80, live: "a listener", extra: "dropped" }, "render"), { ok: true, message: { t: "drawn", id: "c1", html: "<svg></svg>", height: 80, live: "a listener" } }, "nothing else of it kept");
  assert.equal(from({ t: "drawn", id: "c2", html: "<svg></svg>", height: 80 }, "render").ok, false, "a chart the page did not send");
  assert.equal(from({ t: "drawn", id: "c1", html: "<svg></svg>", height: 80 }, "live").ok, false, "a live frame draws no render frame's charts");
  assert.equal(from({ t: "size", height: 1 }, "render").ok, false, "nor the render frame a live one's size");
  // A drawing longer than the page takes is never shown cut (a chart missing its last points, its legend, with nothing said):
  // it is drawn in a live frame of its own instead; one that failed says its error.
  assert.equal(from({ t: "drawn", id: "c1", html: "x".repeat(LIMITS.html), height: 1 }, "render").message.html.length, LIMITS.html, "as long as the page takes: whole");
  assert.deepEqual(from({ t: "drawn", id: "c1", html: "x".repeat(LIMITS.html + 10), height: 1 }, "render"), { ok: true, message: { t: "drawn", id: "c1", html: "", height: 1, live: `its drawing is longer than the page takes (${LIMITS.html} characters)` } }, "longer: no markup, live");
  assert.deepEqual(from({ t: "drawn", id: "c1", html: "x".repeat(LIMITS.html + 10), height: 1, live: "a listener" }, "render").message, { t: "drawn", id: "c1", html: "", height: 1, live: "a listener" }, "live already: its own reason");
  assert.deepEqual(from({ t: "drawn", id: "c1", html: "x".repeat(LIMITS.html + 10), height: 1, error: "e" }, "render").message, { t: "drawn", id: "c1", html: "", height: 1, error: "e" }, "failed: its error");
  assert.equal(from({ t: "error", message: "e".repeat(900) }).message.message.length, LIMITS.error);
  assert.deepEqual(from({ t: "none", type: "bars" }), { ok: true, message: { t: "none", type: "bars" } });
  for (const data of [{ t: "init" }, { t: "render" }, { t: "boot" }, { t: "__proto__" }, { t: "toString" }, {}]) assert.equal(from(data).ok, false, `not a frame's: ${data.t}`);
  assert.equal(frameMessage({ g: PAGE_CHANNEL, t: "ready" }, { from: "live" }).ok, false, "the page's own channel is not a frame's");
  assert.equal(frameMessage("ready", { from: "live" }).ok, false);
  assert.deepEqual(pageMessage("render", { items: [] }), { items: [], g: PAGE_CHANNEL, t: "render" });
  assert.throws(() => pageMessage("drawn"), /no message drawn the page sends/);
  assert.ok(Object.values(FRAME_MESSAGES).every(({ from: sender, to }) => (sender === "page") !== (to === "page")), "each message goes one way, between the page and a frame");
  assert.deepEqual(Object.entries(CHART_SCRIPT_KINDS).filter(([, kind]) => kind.framed).map(([name]) => name), ["chart", "helper", "mixed"], "missing a chart is worse than framing a helper");
  assert.ok(scriptRuns("") && scriptRuns(" Module ") && scriptRuns("text/javascript") && !scriptRuns("application/json") && !scriptRuns("text/x-template"));
}

console.log("Checked the core's contracts: ids made and read, a place made whole, the registry's shards and evidence, the state's kinds, the version's steps and the lock order, the edit plans and the source handle, the format registry, the references' words and addresses, the trusted page's policy and the chart frames' messages.");

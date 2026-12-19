import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { checkSnapshot, sha256Of } from "../../src/core/snapshots.mjs";
import { lineStarts, unitLines } from "../../src/formats/markdown/lines.mjs";
import { EMBED_ENTRY } from "../../src/render/embed-build.mjs";
import { pageAbilities } from "../../src/server/embed-content.mjs";
import { EMBED_PROTOCOL, embedEnvelope } from "../../src/shared/embed.mjs";
import { RECOVERY_ACTIONS, WIRE_PROBLEMS, problemFields, wireCheck, wireEnvelope, wireReceipt } from "../../src/shared/embed-wire.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { receiptFor, receiptOf } from "../../src/shared/save-receipt.mjs";

// The embed page's second protocol (docs/folders.md "The embed's second protocol", "Its page": src/editor/page/embed-page/, as
// kit/embed.js is built of it). First what of src/shared/embed-wire.mjs the page needs to say every message it makes: a problem's
// detail with a control character in it, a receipt whose version is an object (a text page's, the DocumentService's four parts)
// and a document's long path all said, never a message the checker drops.

const PANEL = "p".repeat(24);
const said = (type, fields, { gen = 3, re } = {}) => wireCheck(wireEnvelope(type, { panel: PANEL, gen, re }, fields), "page", { panel: PANEL, gen, features: ["quote", "save", "actions", "links"] });

// ---------- a problem's detail ----------
{
  const problem = problemFields("internal", { detail: "line one\nline two\u0000\u001b[31m\u007f end" });
  assert.equal(problem.detail, "line one line two[31m end", "control characters out of a problem's detail (a line break a space)");
  assert.equal(said("problem", problem).ok, true, "a problem with such a detail is one the checker takes");
  const long = problemFields("internal", { detail: "😀".repeat(600) });
  assert.equal([...long.detail].length, 500, "a detail cut at 500 code points");
  assert.ok(!/[\ud800-\udbff]$/.test(long.detail), "never half a pair");
  assert.equal(said("problem", long).ok, true);
  assert.equal(problemFields("busy").detail, undefined, "no detail given, none said");
}

// ---------- a receipt ----------
{
  // A text page's: its version the DocumentService's, an object of four parts.
  const version = { mtimeMs: 1734260000000.5, size: 120, ino: "12", sha256: "a".repeat(64) };
  const raw = receiptFor({ waited: true }, version);
  assert.equal(said("closeReady", { receipt: raw, state: "written", place: null, canClose: true }, { re: "r1" }).ok, false, "the object as it is: refused");
  const wire = wireReceipt(raw);
  assert.equal(typeof wire.version, "string", "an object's version said as a string");
  assert.deepEqual(JSON.parse(wire.version), version, "its stable JSON");
  assert.equal(wireReceipt(receiptFor({ waited: true }, { size: 120, mtimeMs: 1734260000000.5, sha256: "a".repeat(64), ino: "12" })).version, wire.version, "the same whatever its keys' order");
  assert.equal(said("closeReady", { receipt: wire, state: "written", place: null, canClose: true }, { re: "r1" }).ok, true, "said: taken");
  assert.equal(wireReceipt(receiptFor({}, null)).version, null, "none: null");
  assert.equal(wireReceipt(receiptFor({ waited: true }, "v-7")).version, "v-7", "a string as it is");
  assert.equal(wireReceipt(receiptFor({ waited: true }, 42)).version, "42", "a number as a string");
  assert.equal(wireReceipt(receiptFor({ waited: true }, "")).version, null, "an empty one none");
  assert.equal(wireReceipt(receiptFor({ waited: true }, { words: "x".repeat(300) })).version, null, "one past 256 characters none");
  assert.equal(wireReceipt(receiptFor({ waited: true }, "a\u0000b")).version, null, "a string with a control character none");
  // Its words: a reason and a name plain and in bounds, unstored never stored, text kept.
  const lost = wireReceipt({ ...receiptOf({ outcome: "unstored", reason: "unkept\u0001", stored: true, text: "我的字", name: "a\nb.md" }) });
  assert.deepEqual([lost.outcome, lost.stored, lost.reason, lost.text, lost.name], ["unstored", false, "unkept", "我的字", "a b.md"]);
  assert.equal(said("closeReady", { receipt: lost, state: "unsaved", place: null, canClose: false }, { re: "r1" }).ok, true);
  assert.equal(wireReceipt(null).outcome, "unstored", "no receipt at all: read as receiptOf reads none");
  assert.equal(wireReceipt({ outcome: "nothing", version: null, stored: true, ok: true }).outcome, "nothing");
}

// ---------- a document's path ----------
{
  const readyFields = (path) => ({
    session: "s".repeat(16), view: "source", views: ["source"], mode: "read",
    actions: { view: true, source: true, locate: true, quote: true, annotate: { no: "host-owned", words: "w", actions: [] }, edit: { no: "read-only-source", words: "w", actions: ["copy"] }, export: { no: "format", words: "w", actions: [] } },
    limits: [], doc: { provider: "snapshot", id: "x", path, format: "markdown", version: "v-1" }, lines: 1, keys: [],
  });
  const ready = (path) => said("ready", readyFields(path), { re: "r1" });
  assert.equal(ready("docs/a.md").ok, true);
  const deep = `${"目录/".repeat(500)}a.md`;
  assert.ok([...deep].length > 1024);
  assert.equal(ready(deep).ok, true, "a path past 1,024 code points (a deep folder's) is said");
  assert.equal(ready(`${"a/".repeat(2100)}a.md`).ok, false, "past 4,096: refused (the page says a problem instead)");
  const quote = { doc: { provider: "snapshot", path: deep, version: "v-1" }, view: "source", text: "甲", lines: { start: 1, end: 1 }, locate: { start: 0, end: 1, quote: "甲", prefix: "", suffix: "" } };
  assert.equal(said("quote", { quote }, { re: "r2" }).ok, true, "a quote of it too");
  // What the store takes, a ready says: an artifact's id (the version) and a path at their bounds; what it refuses, past them
  // (code points past 256, a DEL, a C0 control).
  const source = new TextEncoder().encode("# 甲\n");
  const bundleOf = (id, docPath = "docs/a.md") => ({ artifact: { id, sha256: sha256Of(source) }, path: docPath, format: "markdown", source, resources: [] });
  for (const [id, docPath] of [["v".repeat(256), "docs/a.md"], ["😀".repeat(256), "docs/a.md"], ["v-1", `${"目/".repeat(510)}a.md`]]) {
    const checked = checkSnapshot(bundleOf(id, docPath));
    assert.equal(checked.ok, true, `the store takes ${[...id].length} code points of id, ${docPath.length} of path`);
    assert.equal(ready(checked.manifest.path).ok, true, "a ready of its path said");
    assert.equal(said("ready", { ...readyFields(checked.manifest.path), doc: { provider: "snapshot", id: checked.manifest.id, path: checked.manifest.path, format: "markdown", version: checked.manifest.artifact.id, sha256: checked.manifest.source.sha256 } }, { re: "r1" }).ok, true, "a ready of its version said");
  }
  for (const [what, id, docPath] of [["an id of 257 code points", "v".repeat(257)], ["of 257 pairs", "😀".repeat(257)], ["a DEL in the id", "v\u007f1"], ["a C0 in the id", "v\u00011"], ["a DEL in the path", "v-1", "docs/c\u007f.md"]]) {
    assert.equal(checkSnapshot(bundleOf(id, docPath)).reason, "shape", `the store refuses ${what}`);
  }
}

// ---------- the page, in a page whose parent the test holds ----------
const script = (await build({ absWorkingDir: projectRoot, entryPoints: [EMBED_ENTRY], bundle: true, write: false, format: "iife", platform: "browser", target: "es2022", logLevel: "silent" })).outputFiles[0].text;
const HOST = "http://127.0.0.1:5173";
const HASH = "a".repeat(64);
const SNAPSHOT = "b".repeat(64);
const GEN = 4;
const md = "# 标题\n\n第一段\n第二行\n\n- 甲\n- 乙\n\n收入增长\n\n收入增长\n";
const units = [{ start: 0, end: 4 }, { start: 6, end: 13 }, { start: 15, end: 22 }, { start: 15, end: 18 }, { start: 19, end: 22 }, { start: 24, end: 28 }, { start: 30, end: 34 }];
const ids = ["h1aaaaaa", "p1aaaaaa", "ul1aaaaa", "li1aaaaa", "li2aaaaa", "p2aaaaaa", "p3aaaaaa"];
const lines = unitLines({ md, units, ids });
const meta = { path: "docs/report.md", format: "markdown", size: Buffer.byteLength(md), version: "art-1", sha256: HASH };
const abilities = pageAbilities({ kind: "snapshot", meta, actions: ["view", "quote"], lang: "zh" });
const WORDS = {
  problems: Object.fromEntries(WIRE_PROBLEMS.map((code) => [code, `P:${code}`])),
  actions: Object.fromEntries(RECOVERY_ACTIONS.map((name) => [name, `A:${name}`])),
  notes: { ambiguous: "N:{0}", lost: "N:lost", line: "L{0}", lines: "L{0}-{1}", close: "N:close", copied: "N:copied", version: "v {0}", revoked: "N:revoked" },
};
const docOf = (more = {}) => ({ provider: "snapshot", id: SNAPSHOT, path: meta.path, format: "markdown", version: "art-1", sha256: HASH, ...more });

// A page of the script: `config` the server's (above) with `change`; framed by a parent window of the test's (what it is posted and
// to which origin recorded), or at the top of a window of its own.
async function pageOf({ view = "rendered", problem = null, code = null, framed = true, features = ["quote", "actions", "links"], change = {}, url = "http://127.0.0.1:4000/e/cap/" } = {}) {
  const config = {
    protocol: EMBED_PROTOCOL, v: 1, panel: PANEL, host: HOST, base: "/e/cap/", snapshot: SNAPSHOT, versions: [1, 2], gen: GEN, features, doc: problem ? { provider: "snapshot", id: SNAPSHOT } : docOf(),
    artifact: { id: "art-1", sha256: HASH }, view, fallback: null, lang: "zh", md, count: 13, lines, headings: [{ id: "h1aaaaaa", depth: 1, text: "标题", anchor: "标题" }], header: null, place: null,
    words: { digest: "D", revoked: "R", missing: "M", "too-large": "T", unsupported: "U" },
    wire: problem ? { session: "session-1234", code, words: WORDS } : { session: "session-1234", abilities: abilities.all, abilitiesRead: abilities.read, words: WORDS },
    ...(problem ? { problem } : {}), ...change,
  };
  const body = problem ? `<main class="embed-problem"><p>${WORDS.problems[code ?? "missing"]}</p></main>`
    : view === "source"
      ? `<main class="doc-page web-source">${md.replace(/\n$/, "").split("\n").map((line, at) => `<div class="ln" data-kind="same"><span></span><span>${at + 1}</span><span></span><span>${line || " "}</span></div>`).join("")}</main>`
      : `<main class="doc-page"><h1 data-block-id="h1aaaaaa">标题</h1><p data-block-id="p1aaaaaa">第一段 第二行</p><ul data-block-id="ul1aaaaa"><li data-block-id="li1aaaaa">甲</li><li data-block-id="li2aaaaa">乙</li></ul><p data-block-id="p2aaaaaa">收入增长</p><p data-block-id="p3aaaaaa">收入增长</p><p><a id="web" href="https://example.com/x">外</a></p></main>`;
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${body}<script type="application/json" id="gallery-embed">${JSON.stringify(config)}</script></body></html>`, { url, runScripts: "outside-only", pretendToBeVisual: true });
  const parent = new JSDOM("", { url: `${HOST}/` }).window;
  const posted = [];
  parent.postMessage = (message, target) => posted.push({ message: JSON.parse(JSON.stringify(message)), target });
  const opened = [];
  dom.window.open = (...args) => opened.push(args);
  dom.window.scrollTo = () => {};
  const themes = [];
  dom.window.addEventListener("doc-theme-request", (event) => themes.push(event.detail.theme));
  if (framed) Object.defineProperty(dom.window, "parent", { value: parent, configurable: true });
  await new Promise((resolve) => (dom.window.document.readyState === "loading" ? dom.window.document.addEventListener("DOMContentLoaded", resolve, { once: true }) : resolve()));
  dom.window.eval(script);
  // A window's message, as the browser makes one: of `source` (the parent by default), `origin`, with `ports`.
  const send = (data, { origin = HOST, source = parent, ports = [] } = {}) => {
    const event = new dom.window.Event("message");
    for (const [key, value] of Object.entries({ data, origin, source, ports })) Object.defineProperty(event, key, { value });
    dom.window.dispatchEvent(event);
  };
  const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
  const of = (type) => posted.filter((each) => each.message.type === type).map((each) => each.message);
  return { dom, window: dom.window, document: dom.window.document, config, parent, posted, opened, themes, send, settle, of };
}
const host = (type, fields = {}, { gen = GEN, id } = {}) => wireEnvelope(type, { panel: PANEL, gen: type === "hello" || type === "port" ? undefined : gen, id }, fields);
const hello = (features = ["quote", "save", "actions", "links"]) => host("hello", { versions: [1, 2], features, container: { transport: "frame", storage: "session", keys: [], clipboard: true } }, { id: "h1" });
// A port of the test's: what the page posts on it, and a way to send it a message.
const portOf = () => {
  const sent = [];
  let heard = null;
  return { sent, postMessage: (message) => sent.push(JSON.parse(JSON.stringify(message))), addEventListener: (type, run) => { if (type === "message") heard = run; }, removeEventListener: () => { heard = null; }, start() {}, close() { heard = null; }, say: (data) => heard?.({ data }) };
};
const select = (page, node, from, to, endNode = node) => {
  const range = page.document.createRange();
  range.setStart(node, from);
  range.setEnd(endNode, to);
  page.window.getSelection().removeAllRanges();
  page.window.getSelection().addRange(range);
  page.document.dispatchEvent(new page.window.Event("selectionchange"));
};

{
  // The first word: a v2 hello. Answered with the features both have and the page's generation, to the declared origin alone.
  const page = await pageOf();
  assert.equal(page.document.documentElement.style.visibility, "hidden", "nothing shown before an open");
  page.send(hello(), { origin: "http://127.0.0.1:9999" });
  page.send(hello(), { source: new JSDOM("", { url: `${HOST}/` }).window });
  page.send({ ...hello(), panel: "q".repeat(24) });
  assert.deepEqual(page.posted, [], "another origin's, window's or panel's hello: nothing said");
  page.send(hello(["quote", "save", "actions", "links", "x-later"]));
  assert.deepEqual(page.of("hello"), [{ protocol: EMBED_PROTOCOL, v: 2, type: "hello", panel: PANEL, gen: GEN, re: "h1", features: ["quote", "actions", "links"] }], "the features both have (no save: a snapshot edits nothing)");
  assert.ok(page.posted.every((each) => each.target === HOST), "posted to the declared origin alone");
  // Locked: a v1 init now is no word of this page's.
  page.send(embedEnvelope("init", PANEL, { snapshot: SNAPSHOT }));
  assert.equal(page.posted.length, 1, "a v1 message once v2 spoke: dropped");
  // Of another generation: dropped. Of its own: ready.
  page.send(host("open", { mode: "edit" }, { gen: GEN - 1, id: "o0" }));
  assert.equal(page.of("ready").length, 0, "an open of the page before: dropped");
  page.send(host("open", { mode: "edit", look: { theme: "dark", zoom: 1.25 }, place: { view: "rendered", line: 3 } }, { id: "o1" }));
  const [ready] = page.of("ready");
  assert.ok(ready, "ready");
  assert.equal(ready.re, "o1");
  assert.equal(ready.gen, GEN);
  assert.deepEqual([ready.session, ready.view, ready.views, ready.mode, ready.lines, ready.keys], ["session-1234", "rendered", ["rendered", "source"], "read", 13, []], "read only: a snapshot's page edits nothing");
  assert.deepEqual(ready.doc, docOf(), "its document, with its format");
  assert.equal(ready.actions.view, true);
  assert.equal(ready.actions.quote, true);
  assert.equal(ready.actions.edit.no, "read-only-source", "edit refused, with its reason and the ways on");
  assert.deepEqual(ready.actions.edit.actions, ["copy", "apply"]);
  assert.deepEqual(ready.by.locate, ["line", "heading", "offset", "block"]);
  assert.equal(page.document.documentElement.style.visibility, "", "shown once open");
  assert.equal(page.document.documentElement.dataset.embedTheme, "dark", "the host's theme");
  assert.deepEqual(page.themes, ["dark"], "told the kit's page as a workbench tells it");
  assert.equal(page.document.documentElement.style.zoom, "1.25", "the host's zoom");
  page.send(host("look", { theme: "system", zoom: 1 }));
  assert.equal(page.document.documentElement.style.zoom, "", "zoom 1: the page's own");
  assert.deepEqual(page.themes, ["dark", null], "system: the reader's or the system's again");

  // A selection: its lines and characters, never its words; a quote only when asked, of the words selected alone.
  const paragraph = page.document.querySelector("p");
  select(page, paragraph.firstChild, 4, 6);
  await page.settle();
  const [changed] = page.of("selectionChanged");
  assert.deepEqual(changed.selection, { view: "rendered", lines: { start: 4, end: 4 }, chars: 2, kind: "text" }, "the lines of the words selected, how many, no word");
  assert.ok(!JSON.stringify(changed).includes("第二"), "no word of the selection said");
  page.send(host("quoteRequest", {}, { id: "q1" }));
  const [quoted] = page.of("quote");
  assert.equal(quoted.re, "q1");
  assert.equal(quoted.quote.text, "第二", "two characters selected: those two");
  assert.deepEqual(quoted.quote.lines, { start: 4, end: 4 });
  assert.equal(quoted.quote.context, undefined, "no context unless asked");
  assert.deepEqual(quoted.quote.doc, { provider: "snapshot", id: SNAPSHOT, path: meta.path, version: "art-1", sha256: HASH });
  page.send(host("quoteRequest", { context: "lines" }, { id: "q2" }));
  assert.deepEqual(page.of("quote")[1].quote.context, { lines: { start: 3, end: 4 }, text: "第一段\n第二行" }, "asked: the whole lines too");
  page.window.getSelection().removeAllRanges();
  page.send(host("quoteRequest", {}, { id: "q3" }));
  assert.equal(page.of("quote")[2].quote, null, "nothing selected: null");

  // Reveals: a line, a heading of none, a quote of this version, of another found once, twice, never.
  page.send(host("reveal", { line: 9 }, { id: "r1" }));
  assert.equal(page.of("place").at(-1).re, "r1");
  assert.ok(page.document.querySelector('[data-block-id="p2aaaaaa"]').hasAttribute("data-embed-reveal"), "the block marked");
  page.send(host("reveal", { heading: "没有这个" }, { id: "r2" }));
  assert.deepEqual(page.of("place").at(-1).found, { state: "lost" }, "a heading of none: lost");
  const quoteOf = (doc, text, lineSpan, locate) => ({ doc, view: "source", text, lines: lineSpan, locate });
  page.send(host("reveal", { quote: quoteOf({ provider: "snapshot", id: SNAPSHOT, version: "art-1", sha256: HASH }, "第二行", { start: 4, end: 4 }, { start: 10, end: 13, quote: "第二行", prefix: "", suffix: "" }) }, { id: "r3" }));
  assert.deepEqual(page.of("place").at(-1).found, { state: "exact", lines: { start: 4, end: 4 } }, "of this version: exactly");
  const older = { provider: "snapshot", id: SNAPSHOT, version: "art-0", sha256: "c".repeat(64) };
  page.send(host("reveal", { quote: quoteOf(older, "第一段", { start: 1, end: 1 }, { start: 0, end: 3, quote: "第一段", prefix: "", suffix: "" }) }, { id: "r4" }));
  assert.deepEqual(page.of("place").at(-1).found, { state: "relocated", lines: { start: 3, end: 3 } }, "of another version, found once: relocated, its new lines");
  assert.equal(page.document.querySelector(".embed-note"), null, "no note for one found again");
  const before = page.of("problem").length;
  page.send(host("reveal", { quote: quoteOf(older, "收入增长", { start: 1, end: 1 }, { start: 0, end: 4, quote: "收入增长", prefix: "", suffix: "" }) }, { id: "r5" }));
  assert.deepEqual(page.of("place").at(-1).found, { state: "ambiguous", count: 2 });
  const note = page.document.querySelector(".embed-note");
  assert.ok(note, "a note of its places");
  assert.equal(note.querySelector(".embed-note-text").textContent, "N:2");
  const choices = [...note.querySelectorAll('[data-way="relocate"]')];
  assert.deepEqual(choices.map((each) => each.textContent), ["L9", "L11"], "each place a button");
  assert.ok(note.querySelector('[data-way="open-version"]'), "the version it is of: the host's way on");
  assert.deepEqual(page.of("problem").slice(before).map((each) => [each.code, each.actions, each.re]), [["version-mismatch", ["relocate", "open-version"], undefined]], "said as version-mismatch, its ways");
  choices[1].dispatchEvent(new page.window.MouseEvent("click", { bubbles: true }));
  assert.deepEqual(page.of("place").at(-1).found, { state: "relocated", lines: { start: 11, end: 11 } }, "the place chosen");
  assert.equal(page.document.querySelector(".embed-note"), null, "the note gone");
  page.send(host("reveal", { quote: quoteOf(older, "没有的字", { start: 1, end: 1 }, { start: 0, end: 4, quote: "没有的字", prefix: "", suffix: "" }) }, { id: "r6" }));
  assert.deepEqual(page.of("place").at(-1).found, { state: "lost" });
  assert.equal(page.document.querySelector(".embed-note-text").textContent, "N:lost");
  page.document.querySelector('.embed-note [data-way="open-version"]').dispatchEvent(new page.window.MouseEvent("click", { bubbles: true }));
  assert.deepEqual(page.of("action").at(-1), { protocol: EMBED_PROTOCOL, v: 2, type: "action", panel: PANEL, gen: GEN, name: "open-version", doc: docOf() }, "a way of the host's: said as action");

  // A link of the web: the host's, which agreed links.
  page.document.getElementById("web").dispatchEvent(new page.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(page.of("link").at(-1).href, "https://example.com/x");
  assert.deepEqual(page.opened, [], "not opened by the page");
  // Closing: nothing waited, it may close.
  page.send(host("prepareClose", { reason: "close" }, { id: "c1" }));
  const [closing] = page.of("closeReady");
  assert.deepEqual([closing.re, closing.state, closing.canClose, closing.receipt.outcome, closing.receipt.version, closing.receipt.stored], ["c1", "nothing", true, "nothing", null, true]);
  // Withdrawn: nothing of the document left, the way on to ask again.
  page.send(host("revoke"));
  assert.ok(!page.document.body.textContent.includes("第一段"), "nothing of the document after a revoke");
  assert.equal(page.document.querySelector(".embed-problem p").textContent, "N:revoked");
  assert.deepEqual(page.of("problem").at(-1).actions, ["request-grant"], "the reader's words' ways none: nothing was typed");
  page.send(host("quoteRequest", {}, { id: "q4" }));
  assert.equal(page.of("problem").at(-1).re, "q4", "asked after: revoked");
  page.document.querySelector('[data-way="request-grant"]').dispatchEvent(new page.window.MouseEvent("click", { bubbles: true }));
  assert.equal(page.of("action").at(-1).name, "request-grant");
  // Disposed: nothing more.
  page.send(host("dispose"));
  const count = page.posted.length;
  page.send(host("reveal", { line: 1 }, { id: "r9" }));
  page.send(hello());
  await page.settle();
  assert.equal(page.posted.length, count, "nothing said after a dispose");
}
{
  // A host without quote, actions or links: no selection said, no quote answered, its links the page's to open, a problem's ways
  // the page's own alone.
  const page = await pageOf();
  page.send(hello([]));
  assert.deepEqual(page.of("hello")[0].features, []);
  page.send(host("open", { mode: "read" }, { id: "o1" }));
  select(page, page.document.querySelector("p").firstChild, 0, 2);
  await page.settle();
  assert.equal(page.of("selectionChanged").length, 0, "no quote agreed: no selection said");
  page.send(host("quoteRequest", {}, { id: "q1" }));
  assert.equal(page.of("quote").length, 0, "nor a quote request taken");
  page.document.getElementById("web").dispatchEvent(new page.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(page.opened, [["https://example.com/x", "_blank", "noopener,noreferrer"]], "links not agreed: opened apart, no opener");
  page.send(host("revoke"));
  assert.deepEqual(page.of("problem").at(-1).actions, [], "no host's way without actions");
  assert.equal(page.document.querySelector(".embed-ways"), null);
  // A hello of no version 2.
  const old = await pageOf();
  old.send(host("hello", { versions: [1] }, { id: "h1" }));
  assert.deepEqual(old.of("problem").map((each) => each.code), ["unsupported"]);
  assert.equal(old.of("hello").length, 0);
}
{
  // The page of a problem: its code (evicted, the first protocol's missing), its ways as buttons, answered to the open.
  const page = await pageOf({ problem: "missing", code: "evicted" });
  assert.equal(page.document.documentElement.style.visibility, "", "a problem shows at once");
  page.send(hello());
  assert.deepEqual([...page.document.querySelectorAll(".embed-way")].map((each) => [each.dataset.way, each.textContent, each.hasAttribute("data-primary")]), [["reprovide", "A:reprovide", true]]);
  page.send(host("open", { mode: "read" }, { id: "o1" }));
  assert.deepEqual(page.of("problem").map((each) => [each.code, each.actions, each.re]), [["evicted", ["reprovide"], "o1"]]);
  assert.equal(page.of("ready").length, 0);
  page.document.querySelector('[data-way="reprovide"]').dispatchEvent(new page.window.MouseEvent("click", { bubbles: true }));
  assert.deepEqual(page.of("action"), [{ protocol: EMBED_PROTOCOL, v: 2, type: "action", panel: PANEL, gen: GEN, name: "reprovide", doc: { provider: "snapshot", id: SNAPSHOT } }]);
  // Unsupported: Gallery's and the system's ways; a v1 host is told as v1 was.
  const other = await pageOf({ problem: "unsupported", code: "unsupported" });
  other.send(hello());
  assert.deepEqual([...other.document.querySelectorAll(".embed-way")].map((each) => each.dataset.way), ["open-in-gallery", "open-externally"]);
  const v1 = await pageOf({ problem: "missing", code: "evicted" });
  v1.send(embedEnvelope("init", PANEL, { snapshot: SNAPSHOT }));
  assert.deepEqual(v1.posted.map((each) => each.message), [embedEnvelope("problem", PANEL, { reason: "missing" })]);
  assert.equal(v1.document.querySelector(".embed-ways"), null, "a v1 host's page: no buttons");
}
{
  // A ready the checker would drop (a path with a control character): problem internal instead, never the ready.
  const page = await pageOf({ change: { doc: docOf({ path: "a\u0007b.md" }) } });
  page.send(hello());
  page.send(host("open", { mode: "read" }, { id: "o1" }));
  assert.equal(page.of("ready").length, 0);
  const [problem] = page.of("problem");
  assert.deepEqual([problem.code, problem.re, problem.detail], ["internal", "o1", "ready: field doc.path"], "its detail the field alone");
  assert.ok(!problem.detail.includes("a\u0007b"), "no word of the document in it");
  // Not ready: nothing shown, no place, no selection said; asked for a quote or a place, internal again (not busy: it stays so).
  assert.equal(page.document.documentElement.style.visibility, "hidden", "a ready not said: the page stays hidden");
  select(page, page.document.querySelector("p").firstChild, 0, 2);
  page.window.dispatchEvent(new page.window.Event("scroll"));
  await page.settle();
  assert.deepEqual([page.of("place").length, page.of("selectionChanged").length], [0, 0], "no place, no selection said");
  page.send(host("quoteRequest", {}, { id: "q1" }));
  page.send(host("reveal", { line: 3 }, { id: "r1" }));
  assert.deepEqual(page.of("problem").slice(1).map((each) => [each.code, each.re]), [["internal", "q1"], ["internal", "r1"]], "asked after: internal");
  assert.equal(page.of("quote").length, 0);
}
{
  // A grant's panel (its data's versions [2]) of view alone (its features no quote): a v1 init, a view loaded as v1 loads one
  // (#embed-ready), are no words of its page's: nothing said, nothing of the reader's selection.
  for (const url of ["http://127.0.0.1:4000/e/cap/", "http://127.0.0.1:4000/e/cap/rendered#embed-ready"]) {
    const page = await pageOf({ features: ["actions", "links"], change: { versions: [2] }, url });
    page.send(embedEnvelope("init", PANEL, { snapshot: SNAPSHOT }));
    select(page, page.document.querySelector("p").firstChild, 0, 3);
    await page.settle();
    assert.deepEqual(page.posted, [], `a grant's panel spoken to in v1 (${url}): nothing said`);
    assert.equal(page.document.documentElement.style.visibility, "hidden", "nothing shown");
    // v2 still: as the grant says.
    page.send(hello());
    page.send(host("open", { mode: "read" }, { id: "o1" }));
    assert.equal(page.of("ready").length, 1, "v2: ready");
  }
  // Data of no versions (none said): v1 is no word of it either.
  const bare = await pageOf({ change: { versions: undefined } });
  bare.send(embedEnvelope("init", PANEL, { snapshot: SNAPSHOT }));
  assert.deepEqual(bare.posted, [], "no versions said: no v1");
  // A v1 panel: a quote said only where its features offer one (a panel of v1's offers it; one whose features do not, none).
  for (const [features, quoted] of [[["quote", "actions", "links"], true], [["actions", "links"], false]]) {
    const page = await pageOf({ features });
    page.send(embedEnvelope("init", PANEL, { snapshot: SNAPSHOT }));
    select(page, page.document.querySelector("p").firstChild, 0, 3);
    await page.settle(400);
    assert.equal(page.of("ready").length, 1, "v1: ready");
    assert.equal(page.of("quote").some((each) => each.quote), quoted, `v1 with features ${features}: a quote ${quoted ? "" : "never "}said`);
    assert.equal(JSON.stringify(page.posted).includes("第一段"), quoted);
  }
}
{
  // The source view: a selection of two characters quoted as them, by the lines of the source.
  const page = await pageOf({ view: "source" });
  page.send(hello());
  page.send(host("open", { mode: "read", want: { view: "source" } }, { id: "o1" }));
  assert.equal(page.of("ready")[0].view, "source");
  const rows = page.document.querySelectorAll(".ln");
  select(page, rows[2].lastElementChild.firstChild, 1, 2, rows[3].lastElementChild.firstChild);
  page.send(host("quoteRequest", {}, { id: "q1" }));
  const [quoted] = page.of("quote");
  assert.deepEqual([quoted.quote.view, quoted.quote.text, quoted.quote.lines], ["source", "一段\n第二", { start: 3, end: 4 }]);
  assert.deepEqual(quoted.quote.source, { start: lineStarts(md)[2] + 1, end: lineStarts(md)[3] + 2, text: "一段\n第二" });
}
{
  // A port: in a frame, from the parent of the declared origin, then every word over it (the window's no more).
  const page = await pageOf();
  const port = portOf();
  page.send(host("port"), { ports: [port], origin: "http://127.0.0.1:9999" });
  page.send(host("port"), { ports: [port], source: new JSDOM("", { url: `${HOST}/` }).window });
  port.say(hello());
  assert.deepEqual(port.sent, [], "a port of another origin or window: not taken");
  page.send(host("port"), { ports: [port] });
  page.send(hello());
  assert.equal(page.posted.length, 0, "a window's hello once a port is held: dropped");
  port.say(hello());
  port.say(host("open", { mode: "read" }, { id: "o1" }));
  assert.deepEqual(port.sent.map((each) => each.type), ["hello", "ready"], "answered over the port");
  assert.deepEqual(page.posted, [], "nothing posted to the window");
  const later = portOf();
  page.send(host("port"), { ports: [later] });
  later.say(hello());
  assert.deepEqual(later.sent, [], "a second port: not taken");
}
{
  // At the top of a window of its own: shown at once; a port posted by that window itself (a host's preload), of the page's own
  // origin, taken; one of another window, another origin, a hello with no port, nothing.
  const page = await pageOf({ framed: false });
  assert.equal(page.document.documentElement.style.visibility, "");
  const own = "http://127.0.0.1:4000";
  const stray = portOf();
  page.send(host("port"), { ports: [stray], source: new JSDOM("", { url: `${own}/` }).window, origin: own });
  page.send(host("port"), { ports: [stray], source: page.window, origin: HOST });
  page.send(hello(), { source: page.window, origin: own });
  page.send(embedEnvelope("init", PANEL, { snapshot: SNAPSHOT }), { source: page.window, origin: own });
  stray.say(hello());
  assert.deepEqual([stray.sent, page.posted], [[], []], "none of those taken");
  const port = portOf();
  page.send(host("port"), { ports: [port], source: page.window, origin: own });
  port.say(hello());
  port.say(host("open", { mode: "read" }, { id: "o1" }));
  assert.deepEqual(port.sent.map((each) => each.type), ["hello", "ready"], "the window's own port: spoken over");
  assert.deepEqual(page.posted, []);
}


console.log("Checked the embed page's second protocol: what embed-wire gives the page to say (a problem's detail without control characters, cut by code points; a receipt's version an object said as its stable JSON, a string, a number, none; a path to 4,096 code points in a ready and a quote; what the store takes said in a ready, what it refuses past its bounds); and the page's script: a hello of another origin, window or panel dropped, the features both have answered with the page's generation, a v1 message dropped once v2 spoke, an open of the page before dropped, ready read only with its session, views, actions and reasons, document and lines, the host's theme and zoom, a selection said by its lines and characters with no word, a quote of the words selected alone (their lines only when asked), a reveal of a line, a heading of none, a quote of this version exact, of another relocated, ambiguous (its places a note's buttons, the one chosen said) or lost, a way of the host's said as action, a link the host's when agreed and opened apart when not, closing with nothing waited, a revoke leaving nothing of the document, nothing after a dispose; a host without quote, actions or links, one of no version 2; the page of a problem (evicted, unsupported) with its ways as buttons and its answer to the open, the same page as v1 had it for a v1 host; a ready the checker would drop said as internal with no word of the document, the page then hidden and saying no place or selection, its asks answered internal; a grant's panel of view alone (versions [2]) spoken to in v1, by an init or a view loaded as v1's, saying nothing, nor data of no versions, a v1 page quoting only where its features offer a quote; the source view's quote; a port from the frame's parent alone, then everything over it, a second port not taken; at the top, the window's own port alone.");

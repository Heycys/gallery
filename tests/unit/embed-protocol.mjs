import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { EMBED_ENTRY } from "../../src/render/embed-build.mjs";
import { EMBED_EXCERPT_MOST, EMBED_PROTOCOL, EMBED_REASONS, EMBED_VERSION, embedEnvelope, embedMessage, embedPlace, hostOrigin, quoteShapeProblems } from "../../src/shared/embed.mjs";
import { lineStarts, unitLines } from "../../src/formats/markdown/lines.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// The embed's messages (docs/embed.md "The embed and its two protocols": src/shared/embed.mjs) and the page's script that
// speaks them (src/editor/page/embed-page.mjs, as kit/embed.js is built of it): each message checked (protocol, version, type,
// the side that may send it, the panel's id, each field's shape, no field of another message's); the origin a host declares; a
// quote in the host's exact shape. Then the page's script in a page of its own whose parent is a window the test holds: it
// takes a message of that window and that origin alone and of its own panel alone (another panel's, an old one's, dropped),
// posts each of its own to the declared origin alone (never "*"), shows nothing until an init of its version, says a version
// not the host's as `digest` and shows nothing, quotes a selection by whole lines of its blocks, and after a dispose says nothing.

const HASH = "a".repeat(64);
const OTHER = "b".repeat(64);
const PANEL = "p".repeat(24);

// ---------- the origin a host declares ----------
for (const [given, origin] of [["http://127.0.0.1:5173", "http://127.0.0.1:5173"], ["https://Host.Example", "https://host.example"], ["http://[::1]:8000", "http://[::1]:8000"], ["http://localhost:3000", "http://localhost:3000"], ["app://local", "app://local"]]) {
  assert.equal(hostOrigin(given), origin, given);
}
for (const bad of ["*", "'self'", "http://a.test/path", "http://a.test/", "http://a.test?x=1", "http://a.test#x", "http://user@example.com", "http://a.test:0", "http://a.test:65536", "http://a test", "http://a.test;script-src *", "http://a.test, http://b.test", "javascript://a.test", "data://a.test", "file://a.test", "blob://a.test", "about://blank", "null", "", " ", null, 3, "http://", "a.test", `http://${"a".repeat(300)}.test`]) {
  assert.equal(hostOrigin(bad), null, JSON.stringify(bad));
}

// ---------- each message ----------
const envelope = (type, fields = {}) => ({ protocol: EMBED_PROTOCOL, v: EMBED_VERSION, type, panel: PANEL, ...fields });
assert.deepEqual(embedMessage(envelope("init", { snapshot: HASH }), "host"), envelope("init", { snapshot: HASH }));
assert.deepEqual(embedMessage(envelope("init", { snapshot: HASH, sha256: OTHER, view: "source", place: { view: "rendered", line: 3, top: 12.6, more: 1 }, extra: "x" }), "host"), envelope("init", { snapshot: HASH, sha256: OTHER, view: "source", place: { view: "rendered", line: 3, top: 13 } }), "fields cleaned: none of another's, a place's own alone");
for (const [what, data] of [
  ["another protocol", { ...envelope("init", { snapshot: HASH }), protocol: "gallery/session" }],
  ["another version", { ...envelope("init", { snapshot: HASH }), v: 2 }],
  ["no panel", { ...envelope("init", { snapshot: HASH }), panel: undefined }],
  ["a panel id of no shape", { ...envelope("init", { snapshot: HASH }), panel: "short" }],
  ["a panel id with a quote", { ...envelope("init", { snapshot: HASH }), panel: `${"p".repeat(20)}"abc` }],
  ["a type of none", envelope("open", { snapshot: HASH })],
  ["a snapshot not a hash", envelope("init", { snapshot: "abc" })],
  ["a version's hash not one", envelope("init", { snapshot: HASH, sha256: "ABC" })],
  ["a view of none", envelope("init", { snapshot: HASH, view: "edit" })],
  ["a place of no line", envelope("init", { snapshot: HASH, place: { view: "rendered", line: 0 } })],
  ["a reveal of two", envelope("reveal", { line: 3, heading: "x" })],
  ["a reveal of none", envelope("reveal")],
  ["a reveal of line 0", envelope("reveal", { line: 0 })],
  ["a reveal of a blank heading", envelope("reveal", { heading: "  " })],
  ["a reveal of a long heading", envelope("reveal", { heading: "x".repeat(501) })],
  ["a reveal of an offset not a count", envelope("reveal", { offset: -1 })],
  ["not an object", "init"],
  ["an array", [envelope("init", { snapshot: HASH })]],
]) assert.equal(embedMessage(data, "host"), null, what);
assert.deepEqual(embedMessage(envelope("reveal", { heading: "数字" }), "host"), envelope("reveal", { heading: "数字" }));
assert.deepEqual(embedMessage(envelope("reveal", { offset: 0 }), "host"), envelope("reveal", { offset: 0 }));
assert.deepEqual(embedMessage(envelope("dispose", { snapshot: HASH }), "host"), envelope("dispose"));
// Each side sends its own alone: a page's message a host would never take as its own, nor the other way.
for (const type of ["init", "reveal", "dispose"]) assert.equal(embedMessage(envelope(type, { snapshot: HASH, line: 1 }), "page"), null, `a page never sends ${type}`);
for (const type of ["ready", "place", "quote", "problem"]) assert.equal(embedMessage(envelope(type), "host"), null, `a host never sends ${type}`);
const ready = envelope("ready", { version: { id: "art", sha256: HASH, more: 1 }, snapshot: HASH, view: "rendered", lines: 3 });
assert.deepEqual(embedMessage(ready, "page"), envelope("ready", { version: { id: "art", sha256: HASH }, snapshot: HASH, view: "rendered", lines: 3 }));
assert.equal(embedMessage({ ...ready, lines: 0 }, "page"), null, "a source has a line at least");
for (const reason of EMBED_REASONS) assert.deepEqual(embedMessage(envelope("problem", { reason }), "page"), envelope("problem", { reason }));
assert.equal(embedMessage(envelope("problem", { reason: "nope" }), "page"), null);
assert.deepEqual(embedMessage(envelope("place", { place: { view: "source", line: 9, top: -40 } }), "page"), envelope("place", { place: { view: "source", line: 9, top: -40 } }));
assert.equal(embedMessage(envelope("place", { place: { view: "source" } }), "page"), null);
assert.deepEqual(embedPlace({ view: "rendered", line: 2, top: Infinity }), { view: "rendered", line: 2 });
assert.deepEqual(embedEnvelope("ready", PANEL, { lines: 1 }), { protocol: EMBED_PROTOCOL, v: EMBED_VERSION, type: "ready", panel: PANEL, lines: 1 });

// ---------- a quote, the host's shape ----------
const quote = { artifact: { id: "art", sha256: HASH }, anchor: { kind: "text_range", startLine: 2, endLine: 3 }, excerpt: "二\n三", locate: { start: 2, end: 5, quote: "二", prefix: "", suffix: "" } };
assert.deepEqual(quoteShapeProblems(quote), []);
assert.deepEqual(embedMessage(envelope("quote", { quote }), "page").quote, quote);
assert.deepEqual(embedMessage(envelope("quote", { quote: null }), "page"), envelope("quote", { quote: null }), "nothing selected");
assert.deepEqual(quoteShapeProblems({ ...quote, anchor: { kind: "whole" } }), []);
for (const [what, bad] of [
  ["an image region", { ...quote, anchor: { kind: "image_region", x: 0, y: 0, width: 1, height: 1 } }],
  ["a key more in a range", { ...quote, anchor: { ...quote.anchor, note: "x" } }],
  ["a key more in a whole one", { ...quote, anchor: { kind: "whole", startLine: 1 } }],
  ["an end before its start", { ...quote, anchor: { kind: "text_range", startLine: 3, endLine: 2 } }],
  ["line 0", { ...quote, anchor: { kind: "text_range", startLine: 0, endLine: 2 } }],
  ["an empty excerpt", { ...quote, excerpt: "" }],
  ["an excerpt too long", { ...quote, excerpt: "字".repeat(EMBED_EXCERPT_MOST + 1) }],
  ["a key of no quote", { ...quote, more: 1 }],
  ["no locate", { ...quote, locate: undefined }],
  ["an artifact of an object", { ...quote, artifact: { id: { a: 1 } } }],
]) {
  assert.ok(quoteShapeProblems(bad).length > 0, what);
  assert.equal(embedMessage(envelope("quote", { quote: bad }), "page"), null, what);
}
// 20,000 characters as the host counts them: code points (a pair is one).
assert.deepEqual(quoteShapeProblems({ ...quote, excerpt: "😀".repeat(EMBED_EXCERPT_MOST) }), []);

// ---------- the page's script, in a page whose parent the test holds ----------
const script = (await build({ absWorkingDir: projectRoot, entryPoints: [EMBED_ENTRY], bundle: true, write: false, format: "iife", platform: "browser", target: "es2022", logLevel: "silent" })).outputFiles[0].text;
const md = "# 标题\n\n第一段\n第二行\n\n- 甲\n- 乙\n";
// The view's units as the server would hand them (each unit's offsets of the source).
const units = [{ start: 0, end: 4 }, { start: 6, end: 13 }, { start: 15, end: 22 }, { start: 15, end: 18 }, { start: 19, end: 22 }];
const ids = ["h1aaaaaa", "p1aaaaaa", "ul1aaaaa", "li1aaaaa", "li2aaaaa"];
const lines = unitLines({ md, units, ids });
assert.equal(lines.length, 5, "the view's lines");
const HOST = "http://127.0.0.1:5173";
const artifact = { id: "art-1", sha256: HASH };

// One page of the script: its config, the parent window (a window of its own: the only `source` a message may name) whose
// postMessage records what it is sent and to which origin.
async function pageOf({ view = "rendered", problem = null, framed = true } = {}) {
  const config = { protocol: EMBED_PROTOCOL, v: EMBED_VERSION, panel: PANEL, host: HOST, base: "/e/cap/", snapshot: OTHER, versions: [1, 2], features: ["quote", "actions", "links"], artifact, view, fallback: null, lang: "zh", md, count: 7, lines, headings: [{ id: "h1aaaaaa", depth: 1, text: "标题", anchor: "标题" }], header: null, place: null, words: { digest: "D", revoked: "R", missing: "M", "too-large": "T", unsupported: "U" }, ...(problem ? { problem } : {}) };
  const body = view === "source"
    ? `<main class="doc-page web-source">${md.replace(/\n$/, "").split("\n").map((line, at) => `<div class="ln" data-kind="same"><span></span><span>${at + 1}</span><span></span><span>${line || " "}</span></div>`).join("")}</main>`
    : `<main class="doc-page"><h1 data-block-id="h1aaaaaa">标题</h1><p data-block-id="p1aaaaaa">第一段 第二行</p><ul data-block-id="ul1aaaaa"><li data-block-id="li1aaaaa">甲</li><li data-block-id="li2aaaaa">乙</li></ul><p><a id="web" href="https://example.com/x">外</a></p></main>`;
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${body}<script type="application/json" id="gallery-embed">${JSON.stringify(config)}</script></body></html>`, { url: "http://127.0.0.1:4000/e/cap/", runScripts: "outside-only", pretendToBeVisual: true });
  const parent = new JSDOM("", { url: `${HOST}/` }).window;
  const posted = [];
  parent.postMessage = (message, target) => posted.push({ message: JSON.parse(JSON.stringify(message)), target });
  const opened = [];
  dom.window.open = (...args) => opened.push(args);
  dom.window.scrollTo = () => {};
  if (framed) Object.defineProperty(dom.window, "parent", { value: parent, configurable: true });
  // The script runs as the page's last one does: once its document is read.
  await new Promise((resolve) => (dom.window.document.readyState === "loading" ? dom.window.document.addEventListener("DOMContentLoaded", resolve, { once: true }) : resolve()));
  dom.window.eval(script);
  const send = (data, { origin = HOST, source = parent } = {}) => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data, origin, source }));
  const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
  return { dom, window: dom.window, document: dom.window.document, parent, posted, opened, send, settle };
}

{
  const page = await pageOf();
  assert.equal(page.document.documentElement.style.visibility, "hidden", "framed: nothing shown before an init");
  // Messages of another origin, another window, another panel (an old one's), another protocol: dropped, nothing said.
  page.send(envelope("init", { snapshot: OTHER }), { origin: "http://127.0.0.1:9999" });
  page.send(envelope("init", { snapshot: OTHER }), { source: new JSDOM("", { url: `${HOST}/` }).window });
  page.send({ ...envelope("init", { snapshot: OTHER }), panel: "q".repeat(24) });
  page.send({ ...envelope("init", { snapshot: OTHER }), protocol: "gallery/session" });
  page.send(envelope("init", { snapshot: OTHER }), { origin: "null" });
  assert.deepEqual(page.posted, [], "a message of another origin, window, panel or protocol: nothing said");
  assert.equal(page.document.documentElement.style.visibility, "hidden");
  page.send(envelope("init", { snapshot: OTHER, sha256: HASH }));
  assert.equal(page.document.documentElement.style.visibility, "", "shown once its version is the host's");
  const said = page.posted.find((each) => each.message.type === "ready");
  assert.ok(said, "ready");
  assert.deepEqual(said.message, envelope("ready", { version: artifact, snapshot: OTHER, view: "rendered", lines: 7 }));
  assert.ok(page.posted.every((each) => each.target === HOST), "every message posted to the declared origin alone (never *)");
  // A selection of the paragraph's second line: the whole paragraph's lines, 3 to 4.
  const paragraph = page.document.querySelector("p");
  const range = page.document.createRange();
  range.setStart(paragraph.firstChild, 4);
  range.setEnd(paragraph.firstChild, 6);
  page.window.getSelection().removeAllRanges();
  page.window.getSelection().addRange(range);
  page.document.dispatchEvent(new page.window.Event("selectionchange"));
  await page.settle();
  const quoted = page.posted.filter((each) => each.message.type === "quote").at(-1);
  assert.ok(quoted, "a quote of the selection");
  assert.deepEqual(quoted.message.quote.anchor, { kind: "text_range", startLine: 3, endLine: 4 }, "aligned to the paragraph's whole lines");
  assert.equal(quoted.message.quote.excerpt, "第一段\n第二行");
  assert.deepEqual(quoted.message.quote.artifact, artifact);
  assert.equal(quoted.message.quote.locate.quote, "第二", "locate keeps the page's words selected");
  // Across the list's two items: lines 6 to 7.
  const items = page.document.querySelectorAll("li");
  range.setStart(items[0].firstChild, 0);
  range.setEnd(items[1].firstChild, 1);
  page.document.dispatchEvent(new page.window.Event("selectionchange"));
  await page.settle();
  assert.deepEqual(page.posted.filter((each) => each.message.type === "quote").at(-1).message.quote.anchor, { kind: "text_range", startLine: 6, endLine: 7 });
  page.window.getSelection().removeAllRanges();
  page.document.dispatchEvent(new page.window.Event("selectionchange"));
  await page.settle();
  assert.equal(page.posted.filter((each) => each.message.type === "quote").at(-1).message.quote, null, "nothing selected: null");
  // A link of the web: a window of its own, no opener; the frame stays.
  page.document.getElementById("web").dispatchEvent(new page.window.MouseEvent("click", { bubbles: true, cancelable: true }));
  assert.deepEqual(page.opened, [["https://example.com/x", "_blank", "noopener,noreferrer"]]);
  // Disposed: emptied, and nothing more said, whatever it is sent.
  page.send(envelope("dispose"));
  assert.equal(page.document.body.childElementCount, 0, "a disposed page is emptied");
  const count = page.posted.length;
  page.send(envelope("init", { snapshot: OTHER }));
  page.send(envelope("reveal", { line: 1 }));
  await page.settle();
  assert.equal(page.posted.length, count, "nothing said after a dispose");
}
{
  // A version not the host's: digest, nothing shown; a snapshot not the panel's: missing.
  const page = await pageOf();
  page.send(envelope("init", { snapshot: OTHER, sha256: "c".repeat(64) }));
  assert.deepEqual(page.posted.map((each) => each.message), [envelope("problem", { reason: "digest" })]);
  assert.ok(!page.document.body.textContent.includes("第一段"), "nothing of the version shown");
  assert.equal(page.document.querySelector(".embed-problem")?.textContent, "D");
  const other = await pageOf();
  other.send(envelope("init", { snapshot: HASH }));
  assert.deepEqual(other.posted.map((each) => each.message), [envelope("problem", { reason: "missing" })]);
}
{
  // The page of a problem says it as it is asked, and shows its words.
  const page = await pageOf({ problem: "revoked" });
  page.send(envelope("init", { snapshot: OTHER }));
  assert.deepEqual(page.posted.map((each) => each.message), [envelope("problem", { reason: "revoked" })]);
  assert.equal(page.posted[0].target, HOST);
}
{
  // The source view: a selection quoted by the lines it touches.
  const page = await pageOf({ view: "source" });
  page.send(envelope("init", { snapshot: OTHER }));
  assert.equal(page.posted.find((each) => each.message.type === "ready").message.view, "source");
  const rows = page.document.querySelectorAll(".ln");
  const range = page.document.createRange();
  range.setStart(rows[2].lastElementChild.firstChild, 1);
  range.setEnd(rows[3].lastElementChild.firstChild, 2);
  page.window.getSelection().addRange(range);
  page.document.dispatchEvent(new page.window.Event("selectionchange"));
  await page.settle();
  const quoted = page.posted.filter((each) => each.message.type === "quote").at(-1).message.quote;
  assert.deepEqual(quoted.anchor, { kind: "text_range", startLine: 3, endLine: 4 });
  assert.equal(quoted.excerpt, "一段\n第二", "the source's own words selected");
  assert.deepEqual([quoted.locate.start, quoted.locate.end], [lineStarts(md)[2] + 1, lineStarts(md)[3] + 2]);
}
{
  // Opened at the top of a window of its own: shown at once, nothing said.
  const page = await pageOf({ framed: false });
  assert.equal(page.document.documentElement.style.visibility, "");
  page.send(envelope("init", { snapshot: OTHER }), { source: page.window });
  await page.settle();
  assert.deepEqual(page.posted, []);
}

console.log("Checked the embed's messages (gallery/embed v1): a host's origin as declared (scheme://host[:port], nothing else); each message's protocol, version, type, side, panel and fields, a quote in the host's exact shape (no image region, 20,000 code points at most); and the page's script: nothing shown framed before an init of its version, every message of another origin, window, panel or protocol dropped, each of its own posted to the declared origin alone, a version not the host's said as digest with nothing shown, a selection quoted by whole lines of its blocks (by the lines it touches in the source view), a link of the web opened apart with no opener, nothing said after a dispose or opened at the top.");

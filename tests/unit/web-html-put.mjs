import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "parse5";
import { makePlace } from "../../src/core/documents/place.mjs";
import { applyTextPlan, bytesWithUnits, createFormatRegistry, memorySource, planProblems, textBaseline } from "../../src/core/formats.mjs";
import { formats as galleryFormats, galleryInterpretation } from "../../src/formats/registry.mjs";
import { ATTRIBUTES_MOST, attributeRemovalOf, charsetOfContent, countedTexts, crowdedTag, DEPTH_MOST, EDIT_MOST, PRESCAN_BYTES, prescanCharsets, projectPage, readPage, removalOf, scriptAddress, tableOf, textHash } from "../../src/formats/web-html/projection.mjs";
import { pageCharsets } from "../../src/shared/page-charset.mjs";
import { PLAIN_PAGE, REFUSALS, planEdit, planTextEdit, webInterpretation } from "../../src/formats/web-html/put.mjs";
import { INLINE_TAGS, PARAGRAPH_NODES_MOST, PARAGRAPH_TEXTS_MOST, paragraphOf, signatureOf } from "../../src/formats/web-html/paragraph.mjs";
import { runWritten } from "../../src/shared/web-run.mjs";
import { rngOf } from "../fixtures/formats/generate.mjs";
import { listVersionsIn } from "../../src/editor/history.mjs";
import { createDocumentService } from "../../src/server/document-service.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";
import { readSample, samplesOf } from "../fixtures/formats/index.mjs";
import { createTally } from "./format-corpus-kit.mjs";
import { chromeTexts, judgePlan, judgeTexts, judgeWritten, leftovers, operationsFor } from "./fixtures/web-html-judge.mjs";

// The write-back kernel of a plain web page (MF-5a; docs/folders.md "Plain
// HTML"): src/formats/web-html/projection.mjs (the editing projection and its table) and put.mjs (a reader's words written
// back where the file has them):
//   1. the projection: every kind of thing that runs, reaches the network or leaves the page taken out, in the spellings a
//      browser reads (case, white space and control characters, character references), what stays, the file untouched;
//   2. the table: text nodes by ordinal in document order, their hashes, what it never counts, what it tells a frame;
//   3. writes: the words alone changed, every other byte as it was (line endings of each kind, the byte-order mark, the last
//      newline, quoting, the character references around, a character beyond the BMP, a <pre>'s first newline, the title);
//   4. every refusal, by its code, at least once;
//   5. the plan as the core writes it (its base, its interpretation, planProblems, bytesWithUnits), planEdit's reading of a
//      source, webInterpretation;
//   6. the three rates on the corpus's plain pages (MF-0's: tests/fixtures/formats/), judged apart from the planner
//      (tests/unit/fixtures/web-html-judge.mjs), silent corruption none; the judge shown to see the corruptions it is for;
//   7. through a real DocumentService, a web-html adapter of the test's own (the wiring is MF-5b's): committed, its history
//      kept, a stale version a conflict, a Gallery document refused, a restore (save) of a plain page written, which
//      interpretationOf = galleryInterpretation would refuse (why the adapter's is webInterpretation);
//   8. what the review found, each shown to fail with its fix taken out: a
//      projection that reads back otherwise never given (mXSS through MathML and nested forms); a page of 150,000 siblings;
//      the texts after a <select> Chrome reads by the customizable select's rules; an iframe's src in an <svg>; a declarative
//      shadow root between two texts; the bounds of parse5's work; the encoding a browser's prescan of the bytes finds;
//   9. a paragraph's words in one write (W4a: src/formats/web-html/paragraph.mjs
//      and put.mjs's paragraph operation): what a paragraph is, its words written through its bold, links and line breaks with
//      every other byte as it was (references, CRLF), every refusal of it (another structure, past the bounds, one text refused
//      and none written), and paragraphs at random (GALLERY_PARAGRAPH_CASES, GALLERY_PARAGRAPH_SEED) judged apart from the planner;
//  10. a paragraph's emptied inline elements dropped with it (hi-put: put.mjs's `drop`): a <b>, a link, a <code> with its
//      attributes, a <br>, an <a><b> dropped, their bytes alone gone with the words changed (CRLF, a byte-order mark, references
//      inside them), every refusal of a drop (words still in it, past its elements, twice, out of order, inner and outer, a tag
//      the parser made, a foster child the table's tag comes right after, a paragraph that does not edit; hi-put's review: a
//      stray </form> or another token in it none of its own, an element that held no words), without one the plan as it was;
//      ../shared/web-run.mjs runWritten's signatures the page's and the file's; drops at random (GALLERY_DROP_CASES,
//      GALLERY_DROP_SEED) and drops among stray tags at random (GALLERY_STRAY_CASES, GALLERY_STRAY_SEED) judged apart from the
//      planner (judgeDropped).

const settled = { settled: true };
const plan = (text, ops, options = settled) => planTextEdit(text, ops, options);
const reasonOf = (text, ops, options = settled) => plan(text, ops, options).refused?.[0]?.reason ?? null;
const ordinalOf = (text, value) => {
  const entry = readPage(text).texts.find((each) => each.value === value);
  assert.ok(entry, `no text ${JSON.stringify(value)}`);
  return entry.ordinal;
};
const textOp = (text, value, after) => ({ op: "text", ordinal: ordinalOf(text, value), before: value, after });
// The text written: the plan applied, and the judge's word on it (the bytes outside, the references, the page read again).
const written = (text, ops) => {
  const made = plan(text, ops);
  assert.equal(made.refused, undefined, JSON.stringify(made.refused));
  for (const op of Array.isArray(ops) ? [] : [ops]) {
    const verdict = judgePlan(Buffer.from(text), op, made);
    assert.equal(verdict.outcome, "correct", verdict.why);
  }
  return applyTextPlan(text, made);
};
const edit = (text, value, after) => written(text, textOp(text, value, after));

// ---------- 1. the projection: what is taken out ----------
const HTML_NS = "http://www.w3.org/1999/xhtml";
const page = (body, head = "") => `<!DOCTYPE html>\n<html><head><meta charset="utf-8">${head}</head><body>${body}<p>kept words</p></body></html>\n`;
const CLEANING = [
  // [what, the page, the kind counted in `removed`]
  ["a script", page("<script>alert(1)</script>"), "script"],
  ["a script in capitals, with a source", page("<SCRIPT SRC=x.js></SCRIPT>"), "script"],
  ["a module", page('<script type="module">import "x"</script>'), "script"],
  ["a data block", page('<script type="application/ld+json">{"a":1}</script>'), "script"],
  ["a script in the head", page("", "<script>x</script>"), "script"],
  ["an SVG script", page('<svg><script href="x.js"/><script>alert(1)</script></svg>'), "script"],
  ["a script in a template", page("<template><p>t</p><script>x</script></template>"), "script"],
  ["a script in a declarative shadow root", page('<div><template shadowrootmode="open"><script>x</script></template></div>'), "script"],
  ["an onerror", page("<img src=x onerror=alert(1)>"), "handler"],
  ["an onload in capitals", page('<div ONLOAD="x">d</div>'), "handler"],
  ["an SVG onload", page("<svg onload=alert(1)><circle r=1 /></svg>"), "handler"],
  ["an ontoggle", page("<details open ontoggle=x><summary>s</summary></details>"), "handler"],
  ["a handler in a template", page("<template><img onerror=x></template>"), "handler"],
  ["javascript:", page('<a href="javascript:alert(1)">a</a>'), "url"],
  ["javascript: in mixed case", page('<a href="JaVaScRiPt:alert(1)">a</a>'), "url"],
  ["javascript: with white space in it", page('<a href=" \tjava\nscript:alert(1)">a</a>'), "url"],
  ["javascript: after a control character", page('<a href="\u0001javascript:alert(1)">a</a>'), "url"],
  ["javascript: by decimal reference", page('<a href="&#106;avascript:alert(1)">a</a>'), "url"],
  ["javascript: by hex reference and &colon;", page('<a href="&#x6A;avascript&colon;alert(1)">a</a>'), "url"],
  ["javascript: with &Tab; in it", page('<a href="java&Tab;script:alert(1)">a</a>'), "url"],
  ["vbscript:", page('<a href="vbscript:msgbox">a</a>'), "url"],
  ["javascript: in an SVG xlink:href", page('<svg><a xlink:href="javascript:alert(1)"><text>t</text></a></svg>'), "url"],
  ["javascript: in MathML", page('<math href="javascript:alert(1)"><mi>x</mi></math>'), "url"],
  ["javascript: in a picture's src", page('<img src="javascript:alert(1)">'), "url"],
  ["a refresh", page("", '<meta http-equiv="refresh" content="0;url=https://example.com/">'), "meta"],
  ["a refresh in capitals", page("", "<META HTTP-EQUIV=Refresh CONTENT=0>"), "meta"],
  ["a page's own CSP", page("", "<meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'none'\">"), "meta"],
  ["a cookie", page("", '<meta http-equiv="set-cookie" content="a=b">'), "meta"],
  ["a <base>", page("", '<base href="https://example.com/">'), "base"],
  ["a <base> in capitals", page("", "<BASE TARGET=_top>"), "base"],
  ["an <object>", page('<object data="x.swf"><p>fallback</p></object>'), "plugin"],
  ["an <embed>", page('<embed src="x.swf">'), "plugin"],
  ["an <applet>", page('<applet code="x.class">a</applet>'), "plugin"],
  ["an iframe's srcdoc", page('<iframe srcdoc="<script>alert(1)</script>"></iframe>'), "frame"],
  ["an iframe's src", page('<iframe src="https://example.com/"></iframe>'), "frame"],
  ["a frame's src", '<!DOCTYPE html><html><head></head><frameset><frame src="https://example.com/"></frameset><noframes>kept words</noframes></html>', "frame"],
  ["a <portal>", page('<portal src="https://example.com/"></portal>'), "frame"],
  ["a <fencedframe>", page("<fencedframe></fencedframe>"), "frame"],
  ["a form's action", page('<form action="https://example.com/" method="post"><input name=a></form>'), "form"],
  ["a button's formaction", page('<form><button formaction="https://example.com/">b</button></form>'), "form"],
  ["an <animate>", page('<svg><a><animate attributeName="href" values="javascript:alert(1)"/><text>t</text></a></svg>'), "animation"],
  ["a <set>", page('<svg><a><set attributeName="href" to="javascript:alert(1)"/><text>t</text></a></svg>'), "animation"],
  ["an <animateMotion> and <animateTransform>", page("<svg><rect><animateMotion path='M0 0'/><animateTransform attributeName=transform /></rect></svg>"), "animation"],
  ["an import", page("", '<link rel="import" href="x.html">'), "link"],
  ["a preloaded script", page("", '<link rel="preload" as="script" href="x.js">'), "link"],
  ["a module preload", page("", '<link rel="modulepreload" href="x.js">'), "link"],
  ["a preconnect, a dns-prefetch, a prefetch", page("", '<link rel="preconnect" href="https://a"><link rel="dns-prefetch" href="https://b"><link rel="prefetch" href="c">'), "link"],
  ["a style sheet preloaded", page("", '<link rel="stylesheet preload" href="a.css">'), "link"],
  ["an icon, a manifest", page("", '<link rel="icon" href="i.png"><link rel="manifest" href="m.json">'), "link"],
  ["a ping", page('<a href="https://example.com/" ping="https://tracker.example/">a</a>'), "ping"],
  ["a nonce", page("", '<style nonce="abc">p{}</style>'), "nonce"],
  ["contenteditable", page("<div contenteditable>d</div>"), "editable"],
  // MF-5b's review, its third: Chrome preconnects for a <link> of any namespace, and a <meta name=referrer> would send the
  // projection's address on; its fifth: an interestfor shows an element of the page's over the bridge's card.
  ["an SVG's preconnect", page('<svg><link rel="preconnect" href="https://a.example/"/><circle r="1"/></svg>'), "link"],
  ["a MathML preconnect", page('<math><link rel="preconnect" href="https://a.example/"/><mi>x</mi></math>'), "link"],
  ["an SVG's preconnect in capitals", page('<svg><LINK REL="PRECONNECT" HREF="https://a.example/"/></svg>'), "link"],
  ["an SVG's dns-prefetch and preconnect", page('<svg><link rel="dns-prefetch preconnect" href="https://a.example/"/></svg>'), "link"],
  ["an SVG's style sheet", page('<svg><link rel="stylesheet" href="https://a.example/s.css"/></svg>'), "link"],
  ["a preconnect in a declarative shadow root's SVG", page('<div><template shadowrootmode="open"><svg><link rel="preconnect" href="https://a.example/"/></svg><p>s</p></template></div>'), "link"],
  ["a preconnect in capitals, many words", page("", '<LINK REL="Preconnect Dns-Prefetch" HREF="https://a.example/">'), "link"],
  ["a referrer policy", page("", '<meta name="referrer" content="unsafe-url">'), "meta"],
  ["an SVG's meta and base", page('<svg><meta name="referrer" content="unsafe-url"/><base href="https://a.example/"/></svg>'), "meta"],
  ["an interestfor", page('<button interestfor="p">b</button><div id="p" popover>p</div>'), "invoker"],
];
for (const [what, text, kind] of CLEANING) {
  const projection = projectPage(text);
  assert.equal(projection.ok, true, what);
  assert.ok((projection.removed[kind] ?? 0) >= 1, `${what}: counted as ${kind} (${JSON.stringify(projection.removed)})`);
  assert.deepEqual(leftovers(projection.html), [], `${what}: nothing of it left in the projection`);
  assert.match(projection.html, /kept words/, `${what}: the page's words stay`);
  assert.equal(projection.stable, true, `${what}: the projection reads back as written`);
}
// What stays: style sheets and style attributes, pictures, addresses that are no script, forms and links (their addresses
// renamed: below), comments, boxes. Every <meta> goes (MF-5b's review, its third: a referrer policy, a charset the projection
// does not need).
{
  const text = page('<style>p { color: red }</style><p style="margin:0" title="about javascript: a word">t</p><img src="a.png" alt="a"><a href="https://example.com/">l</a><form method="post"><input name="q"></form><!-- a comment --><noscript>n</noscript><iframe title="box"></iframe><svg><circle r="1"/></svg>', '<link rel="stylesheet" href="a.css"><link rel="alternate stylesheet" href="b.css"><meta http-equiv="Content-Type" content="text/html; charset=utf-8"><meta name="viewport" content="width=device-width">');
  const projection = projectPage(text);
  for (const kept of ['<link rel="stylesheet" href="a.css">', '<link rel="alternate stylesheet" href="b.css">', "<style>p { color: red }</style>", 'style="margin:0"', 'title="about javascript: a word"', '<img src="a.png" alt="a">', '<a data-gallery-href="https://example.com/">l</a>', '<form method="post">', "<!-- a comment -->", "<noscript>n</noscript>", '<iframe title="box"></iframe>', '<circle r="1"></circle>']) assert.ok(projection.html.includes(kept), `kept: ${kept}`);
  assert.doesNotMatch(projection.html, /<meta/i);
  assert.deepEqual(projection.removed, { meta: 3, href: 1 });
  assert.equal(scriptAddress("https://example.com/javascript:"), false);
  assert.equal(scriptAddress(" \u0000JAVASCRIPT:x"), true);
}
// A removed element leaves a comment: the texts on either side stay two, as in the file and in a browser.
{
  const text = "<p>before<script>x</script>after</p>";
  const projection = projectPage(text);
  assert.ok(projection.html.includes("before<!-- gallery: script removed -->after"));
  assert.deepEqual(readPage(text).texts.map((each) => each.value), ["before", "after"]);
}
// Pure: the bytes given never change, and the projection is data alone (no header, no policy: MF-5b's).
{
  const bytes = Buffer.from(page("<script>x</script>"));
  const copy = Buffer.from(bytes);
  const projection = projectPage(bytes);
  assert.equal(Buffer.compare(bytes, copy), 0);
  assert.deepEqual(Object.keys(projection).sort(), ["html", "images", "links", "ok", "page", "removed", "stable", "texts", "title"]);
  // The removal rules as functions (the bridge's host may hold a frame's DOM to them).
  assert.equal(removalOf({ tagName: "script", namespaceURI: "http://www.w3.org/2000/svg", attrs: [] }), "script");
  assert.equal(attributeRemovalOf({ tagName: "a", namespaceURI: HTML_NS }, { name: "onclick", value: "" }), "handler");
  assert.equal(attributeRemovalOf({ tagName: "a", namespaceURI: HTML_NS }, { name: "href", value: "https://example.com/" }), null);
}

// ---------- 2. the table ----------
{
  assert.equal(textHash(""), "0.811c9dc5");
  assert.equal(textHash("abc"), "3.1a47e90b", "FNV-1a of its UTF-16 code units, after its length");
  const text = '<!DOCTYPE html><html><head><title>T</title><style>s{}</style></head><body>a<b>b</b><select><option>o</option></select><template><p>in template</p></template><script>x</script><svg><text>v</text></svg>c</body></html>';
  const read = readPage(text);
  assert.deepEqual(read.texts.map((each) => each.value), ["T", "s{}", "a", "b", "v", "c"], "document order; never a select's, a template's or a script's");
  assert.deepEqual(read.texts.map((each) => each.ordinal), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(read.texts.map((each) => each.reason ?? null), ["title", "context", null, null, "foreign", null]);
  const projection = projectPage(text);
  assert.deepEqual(tableOf(projection), read.texts.map((each) => [textHash(each.value), each.editable]), "a frame is sent hashes and yes or no alone");
  assert.equal(projection.texts[2].range.start, text.indexOf(">a<") + 1, "the range a place of the file");
  assert.deepEqual(projection.title, { text: "T", editable: true });
  // The texts counted on the projection's own HTML parsed again are the table's (what a frame's DOM holds; Chrome's DOM was
  // checked against it once by hand on the corpus and the parser's hard cases).
  assert.deepEqual(countedTexts(parse(projection.html)).map((node) => textHash(node.value)), projection.texts.map((each) => each.hash));
}

// ---------- 3. writes: the words alone ----------
{
  // The words changed, the rest byte for byte (attribute quoting of every kind, the last newline or none).
  const text = "<!doctype html>\n<p class='x' data-a=1 title=\"t\">Hello world</p>\n";
  assert.equal(edit(text, "Hello world", "Hello there"), "<!doctype html>\n<p class='x' data-a=1 title=\"t\">Hello there</p>\n");
  assert.equal(edit("<p>Hello</p>", "Hello", "Hi"), "<p>Hi</p>", "no last newline: none written");
  // Line endings: the file's own at the place, a new line of a CRLF page CRLF, of a CR page CR; the next one, else the last before.
  assert.equal(edit("<p>a</p>\r\n<p>b</p>\r\n", "a", "a\nc"), "<p>a\r\nc</p>\r\n<p>b</p>\r\n");
  assert.equal(edit("<p>a</p>\n<p>b</p>\n", "a", "a\nc"), "<p>a\nc</p>\n<p>b</p>\n");
  assert.equal(edit("<p>a</p>\r<p>b</p>\r", "a", "a\nc"), "<p>a\rc</p>\r<p>b</p>\r");
  assert.equal(edit("<p>a</p>\n<p>b</p>\r\n", "b", "b\nc"), "<p>a</p>\n<p>b\r\nc</p>\r\n", "a mixed file: the next line ending");
  assert.equal(edit("\r\n<p>a</p>", "a", "a\nc"), "\r\n<p>a\r\nc</p>", "none after: the last before");
  assert.equal(edit("<p>a</p>", "a", "a\nc"), "<p>a\nc</p>", "none at all: LF");
  assert.equal(edit("<p>line1\r\nline2</p>\r\n", "line1\nline2", "line1\nLINE2"), "<p>line1\r\nLINE2</p>\r\n", "a CRLF inside the text kept");
  assert.equal(edit("<p>line1\r\nline2</p>\r\n", "line1\nline2", "line1\nnew\nline2"), "<p>line1\r\nnew\r\nline2</p>\r\n");
  // A file of mixed endings: a new line beside a line ending of the other kind never joins it into one CRLF.
  assert.equal(edit("<p>a\rb</p>\n", "a\nb", "a\n\nb"), "<p>a\r\rb</p>\n", "after a CR, an LF would have made it CRLF");
  assert.equal(edit("<p>x\ny</p>\r", "x\ny", "x\n\ny"), "<p>x\n\ry</p>\r", "the next line ending's kind, an LF and a CR two");
  assert.equal(edit("<p>a\rb\nc</p>", "a\nb\nc", "aX\n\nc"), "<p>aX\n\nc</p>", "before an LF, a CR would have made it CRLF");
  // The byte-order mark kept, the places after it right.
  assert.equal(edit("\ufeff<p>x</p>\r\n", "x", "y"), "\ufeff<p>y</p>\r\n");
  // A character beyond the BMP never halved.
  assert.equal(edit("<p>a😀b</p>", "a😀b", "a😃b"), "<p>a😃b</p>");
  assert.equal(edit("<p>😀</p>", "😀", "😀😀"), "<p>😀😀</p>");
  // Character references elsewhere in the text kept as written.
  assert.equal(edit("<p>Tom &amp; Jerry</p>", "Tom & Jerry", "Tom & Spike"), "<p>Tom &amp; Spike</p>");
  assert.equal(edit("<p>Tom &amp; Jerry</p>", "Tom & Jerry", "Tom &Jerry"), "<p>Tom &amp;Jerry</p>", "a reference with its semicolon: what follows it is free");
  assert.equal(edit("<p>a&nbsp;b &#169; &#x4E2D;</p>", "a\u00a0b © 中", "a\u00a0c © 中"), "<p>a&nbsp;c &#169; &#x4E2D;</p>");
  // A bare & that the new words would make a reference: written again with them.
  assert.equal(edit("<p>AT& T</p>", "AT& T", "AT&T"), "<p>AT&amp;T</p>");
  assert.equal(edit("<p>AT& T</p>", "AT& T", "AT&x T"), "<p>AT&amp;x T</p>");
  // The new words escaped: & and <, nothing else.
  assert.equal(edit("<p>Hello</p>", "Hello", "3 < 5 & 6 > 2 \"q\" 'a'"), "<p>3 &lt; 5 &amp; 6 > 2 \"q\" 'a'</p>");
  assert.equal(edit("<p>Hello</p>", "Hello", "<script>alert(1)</script>"), "<p>&lt;script>alert(1)&lt;/script></p>");
  assert.equal(edit("<p>Hello</p>", "Hello", "&amp; &#38;"), "<p>&amp;amp; &amp;#38;</p>");
  // A reference of an &, a < or a > (Gallery's own escaping, or the file's) wholly in the change: written over, the new words
  // escaped as ever (W3's review #1: 撤销 of new words with an & or a < was refused).
  assert.equal(edit("<p>Tom &amp; Jerry</p>", "Tom & Jerry", "Tom and Jerry"), "<p>Tom and Jerry</p>");
  assert.equal(edit("<p>研发 &amp; 测试部</p>", "研发 & 测试部", "研发部"), "<p>研发部</p>");
  assert.equal(edit("<p>研发部&lt;北京></p>", "研发部<北京>", "研发部"), "<p>研发部</p>");
  assert.equal(edit("<p>1 &#60; 2 &gt; 0 &#x26; x</p>", "1 < 2 > 0 & x", "1 to 0 x"), "<p>1 to 0 x</p>");
  assert.equal(edit("<p>a &amp; b &copy; c</p>", "a & b © c", "a + b © c"), "<p>a + b &copy; c</p>", "the & alone in the change, the © kept");
  assert.equal(edit("<p>a &amp b</p>", "a & b", "a and b"), "<p>a and b</p>", "one with no semicolon");
  // A <pre>'s first newline (dropped by the parser) kept, the words after it.
  assert.equal(edit("<pre>\nfoo</pre>", "foo", "bar"), "<pre>\nbar</pre>");
  assert.equal(edit("<pre>\nfoo</pre>", "foo", "Xfoo"), "<pre>\nXfoo</pre>");
  assert.equal(edit("<pre>\n\nfoo</pre>", "\nfoo", "X\nfoo"), "<pre>\nX\nfoo</pre>");
  assert.equal(edit("<pre>\r\n  foo</pre>", "  foo", "  bar"), "<pre>\r\n  bar</pre>");
  // Emptied: the node goes, its tags stay.
  assert.equal(edit("<p>a</p><p>b</p>", "a", ""), "<p></p><p>b</p>");
  // White space between blocks, a text after a table, a quirks page's.
  assert.equal(edit("<p>a</p>\n<p>b</p>", "\n", "\n\n"), "<p>a</p>\n\n<p>b</p>");
  const quirks = '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN"><p>a<table><tr><td>b</td></tr></table>';
  assert.equal(edit(quirks, "b", "c"), quirks.replace("<td>b", "<td>c"));
  // The title: its words in RCDATA (references read, < a word), an empty one filled, one emptied.
  const titled = "<html><head><title>Old &amp; new</title></head><body><p>x</p></body></html>";
  assert.equal(written(titled, { op: "title", before: "Old & new", after: "Old & new!" }), titled.replace("new</title>", "new!</title>"));
  assert.equal(written(titled, { op: "title", before: "Old & new", after: "Old & x<y & z" }), titled.replace("Old &amp; new", "Old &amp; x&lt;y &amp; z"));
  assert.equal(written("<title>a < b</title><p>x</p>", { op: "title", before: "a < b", after: "a < c" }), "<title>a < c</title><p>x</p>");
  assert.equal(written("<title></title><p>x</p>", { op: "title", before: "", after: "New" }), "<title>New</title><p>x</p>");
  assert.equal(written("<title>x</title><p>x</p>", { op: "title", before: "x", after: "" }), "<title></title><p>x</p>");
  // Two texts in one plan; the same words again: a plan of no edits.
  const two = "<p>a</p><p>b</p>";
  const both = plan(two, [{ op: "text", ordinal: 0, before: "a", after: "A" }, { op: "text", ordinal: 1, before: "b", after: "B" }]);
  assert.equal(applyTextPlan(two, both), "<p>A</p><p>B</p>");
  assert.equal(both.edits.length, 2);
  const titledTwo = "<title>T</title><p>a</p>";
  assert.equal(applyTextPlan(titledTwo, plan(titledTwo, [{ op: "text", ordinal: 1, before: "a", after: "b" }, { op: "title", before: "T", after: "U" }])), "<title>U</title><p>b</p>", "the title and a text in one plan, the edits in the file's order");
  const same = plan(two, { op: "text", ordinal: 0, before: "a", after: "a" });
  assert.deepEqual(same.edits, []);
  assert.equal(applyTextPlan(two, same), two);
}

// ---------- 4. every refusal, by its code ----------
{
  const ok = "<!DOCTYPE html><html><head><title>T</title></head><body><p>words</p></body></html>";
  const words = { op: "text", ordinal: 1, before: "words", after: "new" };
  assert.equal(reasonOf(ok, words), null, "the page these start from writes");
  const cases = [
    // [code, the page, the operation(s), options]
    ["unsure", ok, words, {}],
    ["unsure", ok, words, { settled: "yes" }],
    ["operation", ok, { op: "html", before: "", after: "" }],
    ["operation", ok, { op: "text", ordinal: 1, after: "x" }],
    ["operation", ok, []],
    ["operation", ok, [words, { ...words, after: "other" }]],
    ["encoding", Buffer.from([0x3c, 0x70, 0x3e, 0xff, 0x3c, 0x2f, 0x70, 0x3e]), { op: "text", ordinal: 0, before: "", after: "x" }],
    ["encoding", "<p>\ud800</p>", { op: "text", ordinal: 0, before: "\ud800", after: "x" }],
    ["charset", '<meta charset="windows-1252"><p>words</p>', { op: "text", ordinal: 0, before: "words", after: "x" }],
    ["charset", '<meta http-equiv="Content-Type" content="text/html; charset=Shift_JIS"><p>words</p>', { op: "text", ordinal: 0, before: "words", after: "x" }],
    ["large", `<p>${"a".repeat(EDIT_MOST)}</p>`, { op: "text", ordinal: 0, before: "a", after: "b" }],
    ["interpretation", '<html><head><meta name="gallery:format" content="1"></head><body><p>words</p></body></html>', { op: "text", ordinal: 0, before: "words", after: "x" }],
    ["deep", `${"<div>".repeat(600)}deep${"</div>".repeat(600)}`, { op: "text", ordinal: 0, before: "deep", after: "x" }],
    ["costly", `<p ${Array.from({ length: ATTRIBUTES_MOST + 1 }, (_, index) => `a${index}=1`).join(" ")}>words</p>`, { op: "text", ordinal: 0, before: "words", after: "x" }],
    ["select", "<!DOCTYPE html><p>a</p><select><xmp></select><p>A &amp; B</p>", { op: "text", ordinal: 1, before: "A & B", after: "A & B!" }],
    ["unstable", "<p>a</p><plaintext><b>raw</b>", { op: "text", ordinal: 0, before: "a", after: "x" }],
    ["context", "<style>p{}</style><p>a</p>", { op: "text", ordinal: 0, before: "p{}", after: "x" }],
    ["context", "<p>a</p><textarea>t</textarea>", { op: "text", ordinal: 1, before: "t", after: "x" }],
    ["context", "<p>a</p><noscript>n</noscript>", { op: "text", ordinal: 1, before: "n", after: "x" }],
    ["title", ok, { op: "text", ordinal: 0, before: "T", after: "x" }],
    ["foreign", "<svg><text>t</text></svg>", { op: "text", ordinal: 0, before: "t", after: "x" }],
    ["foreign", "<math><mi>m</mi></math>", { op: "text", ordinal: 0, before: "m", after: "x" }],
    ["foreign", "<svg><foreignObject><title>t</title></foreignObject></svg><p>x</p>", { op: "title", before: "t", after: "x" }],
    ["attributes", '<div class="a" class="b"><p>t</p></div>', { op: "text", ordinal: 0, before: "t", after: "x" }],
    ["attributes", "<body><p>t</p><body a=1 a=2>", { op: "text", ordinal: 0, before: "t", after: "x" }],
    ["parser", "<p>a\u0000b</p>", { op: "text", ordinal: 0, before: "ab", after: "x" }],
    ["parser", "<title>runs to the end", { op: "title", before: "runs to the end", after: "x" }],
    ["markup", "x<table>y<tr><td>z</td></tr></table>", { op: "text", ordinal: 0, before: "xy", after: "x" }],
    ["markup", "<p>a</span>b</p>", { op: "text", ordinal: 0, before: "ab", after: "x" }],
    ["ordinal", ok, { op: "text", ordinal: 99, before: "", after: "x" }],
    ["ordinal", ok, { op: "text", ordinal: -1, before: "", after: "x" }],
    ["ordinal", ok, { op: "text", ordinal: "1", before: "words", after: "x" }],
    ["before", ok, { ...words, before: "word" }],
    ["entity", "<p>Tom &copy; Jerry</p>", { op: "text", ordinal: 0, before: "Tom © Jerry", after: "Tom and Jerry" }],
    ["entity", "<p>a&nbsp;b</p>", { op: "text", ordinal: 0, before: "a\u00a0b", after: "a b" }],
    ["entity", "<p>&NotEqualTilde;</p>", { op: "text", ordinal: 0, before: "\u2242\u0338", after: "\u2242" }],
    ["entity", "<p>&not here</p>", { op: "text", ordinal: 0, before: "¬ here", after: "¬in here" }],
    ["entity", "<p>&not here</p>", { op: "text", ordinal: 0, before: "¬ here", after: "¬here" }],
    ["entity", "<title>a &copy; b</title><p>x</p>", { op: "title", before: "a © b", after: "a and b" }],
    ["text", ok, { ...words, after: "a\u0000b" }],
    ["text", ok, { ...words, after: "a\rb" }],
    ["text", ok, { ...words, after: "a\ud800" }],
    ["notitle", "<p>x</p>", { op: "title", before: "", after: "x" }],
    ["notitle", "<svg><title>svg's</title></svg><p>x</p>", { op: "title", before: "svg's", after: "x" }],
    // A paragraph's (W4a; every case in section 9).
    ["crowded", `<p>${Array.from({ length: 65 }, (_, index) => `t${index}`).join("<br>")}</p>`, { op: "paragraph", ordinal: 0, signature: "#", before: ["t0"], after: ["x"] }],
    ["structure", "<p>a<b>b</b></p>", { op: "paragraph", ordinal: 0, signature: "#<i>#</i>", before: ["a", "b"], after: ["x", "b"] }],
    ["verify", "<html><head>\n<meta charset=utf-8>\n</head><body><p>x</p></body></html>", { op: "text", ordinal: 0, before: "\n", after: "words" }],
    ["verify", "<p><b>bold<p>more</b> after</p>", { op: "text", ordinal: 1, before: "more", after: "" }],
    ["verify", "<p>1 < 2</p>", { op: "text", ordinal: 0, before: "1 < 2", after: "1 <x 2" }],
    ["verify", "<pre>foo</pre>", { op: "text", ordinal: 0, before: "foo", after: "\nfoo" }],
    ["verify", "<table>\n<tr><td>a</td></tr></table>", { op: "text", ordinal: 0, before: "\n", after: "\nx" }],
    // A picture's or a link's address (MF-11; every case in tests/unit/web-html-attributes.mjs).
    ["srcset", '<img src="a.png" srcset="b.png 2x">', { op: "attribute", kind: "image", ordinal: 0, before: "a.png", after: "c.png" }],
    ["unaddressed", "<a>x</a>", { op: "attribute", kind: "link", ordinal: 0, before: "", after: "y.html" }],
    ["scripted", '<a href="javascript:x">x</a>', { op: "attribute", kind: "link", ordinal: 0, before: "", after: "y.html" }],
    ["projected", '<a href="y.html" data-gallery-href="z">x</a>', { op: "attribute", kind: "link", ordinal: 0, before: "z", after: "y.html" }],
    ["address", '<img src="a.png">', { op: "attribute", kind: "image", ordinal: 0, before: "a.png", after: "" }],
    ["scheme", '<img src="a.png">', { op: "attribute", kind: "image", ordinal: 0, before: "a.png", after: "data:image/png;base64,AA" }],
    ["outside", '<img src="a.png">', { op: "attribute", kind: "image", ordinal: 0, before: "a.png", after: "../a.png" }],
    ["remade", '<p><a href="x.html">x</p><p>y</p>', { op: "attribute", kind: "link", ordinal: 0, before: "x.html", after: "y.html" }],
    ["based", '<base href="../"><img src="a.png">', { op: "attribute", kind: "image", ordinal: 0, before: "a.png", after: "b.png" }],
  ];
  const seen = new Set();
  for (const [code, text, ops, options = settled] of cases) {
    const made = plan(text, ops, options);
    assert.equal(made.refused?.[0]?.reason, code, `${code}: ${JSON.stringify(ops).slice(0, 80)} on ${JSON.stringify(String(text).slice(0, 60))} -> ${JSON.stringify(made).slice(0, 200)}`);
    assert.equal(made.refused[0].message, REFUSALS[code]);
    assert.equal(made.refused[0].block, null);
    seen.add(code);
  }
  assert.deepEqual([...seen].sort(), Object.keys(REFUSALS).sort(), "every refusal code met at least once");
  // A page with a byte-order mark and another encoding's <meta>: the mark wins, as in a browser.
  assert.equal(reasonOf('\ufeff<meta charset="gbk"><p>words</p>', { op: "text", ordinal: 0, before: "words", after: "x" }), null);
  assert.equal(reasonOf('<meta charset="utf-16"><p>words</p>', { op: "text", ordinal: 0, before: "words", after: "x" }), null, "a UTF-16 <meta> in a UTF-8 file is read as UTF-8");
  // The corpus's page in GBK refused whole.
  assert.equal(projectPage(readSample("web/gbk-meta.html")).reason, "encoding");
}

// ---------- 5. the plan as the core writes it ----------
{
  const text = "\ufeff<!DOCTYPE html>\r\n<title>T</title>\r\n<p>中文 words</p>\r\n";
  const made = plan(text, { op: "text", ordinal: textOp(text, "中文 words", "").ordinal, before: "中文 words", after: "中文 new words" });
  assert.equal(made.kind, "units");
  assert.equal(made.base, createHash("sha256").update(Buffer.from(text)).digest("hex").slice(0, 16), "the hash of the file's bytes, its mark too");
  assert.equal(made.interpretation, PLAIN_PAGE);
  assert.deepEqual(planProblems(made, text.length), []);
  const bytes = Buffer.from(text);
  assert.equal(Buffer.compare(Buffer.from(bytesWithUnits(textBaseline(bytes), made.edits)), Buffer.from(applyTextPlan(text, made))), 0, "the units as bytes: the same file");
  // planEdit: an adapter's (its source read once its size allows), `settled` the context's or its view's.
  const op = { op: "text", ordinal: 2, before: "中文 words", after: "x" };
  assert.equal(readPage(text).texts[2].value, "中文 words");
  assert.deepEqual(await planEdit({ source: memorySource(bytes), settled: true }, op), plan(text, op));
  assert.deepEqual(await planEdit({ source: memorySource(bytes), view: { settled: true } }, op), plan(text, op));
  assert.equal((await planEdit({ source: memorySource(bytes) }, op)).refused[0].reason, "unsure");
  let read = false;
  const huge = { size: EDIT_MOST + 1, text: async () => { read = true; return ""; } };
  assert.equal((await planEdit({ source: huge, settled: true }, op)).refused[0].reason, "large");
  assert.equal(read, false, "a large file's text never read");
  const notUtf8 = memorySource(Buffer.from([0xff, 0xfe, 0x3c]));
  assert.equal((await planEdit({ source: notUtf8, settled: true }, op)).refused[0].reason, "encoding");
  // webInterpretation: a plain page's word for any text that declares no Gallery format, null for one that does.
  assert.equal(webInterpretation(text), PLAIN_PAGE);
  assert.equal(webInterpretation('<head><meta name="gallery:format" content="1"></head>'), null);
  assert.equal(galleryInterpretation(text), null, "the registry's own word for a plain page: none (what the write port reads as not of the format)");
}

// ---------- 6. the three rates on the corpus's plain pages ----------
{
  const tally = createTally();
  const reasons = {};
  for (const sample of samplesOf("html")) {
    const bytes = readSample(sample);
    let input;
    try {
      input = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      input = bytes; // not UTF-8: given as bytes
    }
    for (const op of operationsFor(bytes, { seed: 7 + sample.id.length, count: 8, perText: 3 })) {
      const made = planTextEdit(input, op, settled);
      if (made.refused) {
        assert.ok(made.refused[0].reason in REFUSALS, `a refusal of a known code: ${made.refused[0].reason}`);
        reasons[made.refused[0].reason] = (reasons[made.refused[0].reason] ?? 0) + 1;
      }
      tally.add(sample, judgePlan(bytes, op, made), JSON.stringify(op).slice(0, 160));
    }
  }
  tally.assertNoSilentCorruption({ minimum: 400 });
  const rates = tally.rates();
  assert.ok(rates.correct > rates.refused, `more written than refused: ${tally.line()}`);
  console.log(`web-html put, the corpus's plain pages: ${tally.line()} (refused: ${Object.entries(reasons).map(([code, count]) => `${code} ${count}`).join(", ")})`);
}
// The judge sees what it is for: a reference written again, a byte outside, a tag, a line ending changed, other words.
{
  const text = "<p class=a>Tom &amp; Jerry</p>\r\n<p>b</p>\r\n";
  const op = { op: "text", ordinal: 0, before: "Tom & Jerry", after: "Tom & Spike" };
  const at = (needle) => text.indexOf(needle);
  const units = (edits) => ({ kind: "units", base: "0".repeat(16), edits, interpretation: PLAIN_PAGE });
  const bad = [
    ["a reference written again", units([{ start: at("&amp;"), end: at("Jerry") + 5, text: "&#38; Spike" }])],
    ["a byte outside", units([{ start: at("a>"), end: at("a>") + 1, text: "b" }, { start: at("Jerry"), end: at("Jerry") + 5, text: "Spike" }])],
    ["a tag", units([{ start: at("Jerry"), end: at("Jerry") + 5, text: "<i>Spike</i>" }])],
    ["other words", units([{ start: at("Jerry"), end: at("Jerry") + 5, text: "Spike!" }])],
    ["no edits", units([])],
  ];
  for (const [what, made] of bad) assert.equal(judgePlan(Buffer.from(text), op, made).outcome, "corrupt", what);
  const crlf = "<p>a\r\nb</p>\r\n";
  assert.equal(judgePlan(Buffer.from(crlf), { op: "text", ordinal: 0, before: "a\nb", after: "a\nb!" }, units([{ start: 4, end: 7, text: "\nb!" }])).outcome, "corrupt", "a CRLF page's line ending made LF");
  assert.equal(judgePlan(Buffer.from(text), op, plan(text, op)).outcome, "correct");
  assert.equal(judgePlan(Buffer.from(text), op, { refused: [{ reason: "verify" }] }).outcome, "refused");
}

// ---------- 7. through a real DocumentService ----------
{
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-web-html-put-"));
  // The web-html adapter as MF-5b would make it: its words edit, its plans this kernel's, its reading webInterpretation.
  const registryWith = (interpretationOf) => {
    const adapters = galleryFormats.adapters.map((adapter) => (adapter.id !== "web-html" ? adapter : Object.freeze({
      ...adapter,
      interpretationOf,
      capabilities: () => ({ edit: true, history: true }),
      read: async (source) => ({ text: await source.text(), settled: true }),
      planEdit,
    })));
    return createFormatRegistry(adapters, Object.fromEntries(galleryFormats.adapters.map((adapter) => [adapter.id, (name) => galleryFormats.forName(name).includes(adapter)])));
  };
  const mounted = async (name, files, formats) => {
    const base = path.join(temporary, name);
    const root = path.join(base, "folder");
    await fs.mkdir(root, { recursive: true });
    for (const [file, text] of Object.entries(files)) await fs.writeFile(path.join(root, file), text);
    const states = createDocumentStates({});
    const store = await openFolderStore({ id: `fw-${name.padEnd(6, "0").slice(0, 6)}`, root, state: path.join(base, "state"), states });
    await store.reconcile(new Map(Object.keys(files).map((file) => [file, "web-html"])));
    const service = createDocumentService({ data: states.data, formats, logger: { warn() {}, info() {} } });
    service.mount({
      id: store.folderId,
      kind: "folder",
      placeOf: (docId) => {
        const file = store.fileOf(docId);
        const record = file ? store.registry.get(docId) : null;
        return record ? makePlace({ fileId: docId, folderId: store.folderId, sourcePath: file, baseDir: path.dirname(file), resourceRoot: root, locationRevision: String(record.revision), relativePath: record.relativePath }) : null;
      },
      allowed: (file) => store.allowed(file) && store.isSource(file),
      tmp: store.tmp,
      platform: store.platform,
      written: (docId, evidence) => store.written(docId, evidence),
      formatOf: (docId) => store.recordOf(docId)?.format ?? null,
      interpretation: () => null,
      grant: () => "here",
      states,
    });
    return { service, states, id: (file) => store.list().find((doc) => doc.path === file)?.id, file: (file) => path.join(root, file) };
  };
  const PAGE = "\ufeff<!DOCTYPE html>\r\n<html><head><title>页</title><script>x()</script></head>\r\n<body><p class='a'>Tom &amp; Jerry</p>\r\n</body></html>\r\n";
  const f = await mounted("service", { "page.html": PAGE, "gallery.html": PAGE.replace("<title>", '<meta name="gallery:format" content="1"><title>') }, registryWith(webInterpretation));
  const id = f.id("page.html");
  const opened = await f.service.open(id);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.format.id, "web-html");
  const ordinal = readPage(opened.view.text).texts.find((each) => each.value === "Tom & Jerry").ordinal;
  const op = { op: "text", ordinal, before: "Tom & Jerry", after: "Tom & Spike\n& Tyke" };
  const committed = await f.service.commit({ fileId: id, version: opened.version, requestId: "webput01", operations: op, by: "reader" });
  assert.deepEqual([committed.ok, committed.wrote, committed.conflicts], [true, true, []], JSON.stringify(committed));
  const after = await fs.readFile(f.file("page.html"));
  assert.equal(after.toString("utf8"), PAGE.replace("Tom &amp; Jerry", "Tom &amp; Spike\r\n&amp; Tyke"), "the words alone, the mark, the CRLF, the script and the quoting kept");
  assert.deepEqual([...after.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const versions = await listVersionsIn(f.states.for(id).history, { text: true });
  assert.deepEqual(versions.map((version) => version.text), [PAGE, after.toString("utf8")], "its history kept");
  // A version the file is no longer: a conflict, nothing written.
  const stale = await f.service.commit({ fileId: id, version: opened.version, requestId: "webput02", operations: { ...op, before: "Tom & Spike\n& Tyke", after: "x" } });
  assert.equal(stale.wrote, false);
  assert.equal((await fs.readFile(f.file("page.html"), "utf8")), after.toString("utf8"));
  // A refusal: a conflict by its code, nothing written (a CR in the words; the &amp; Gallery wrote, taken whole, is no longer one:
  // W3's review #1).
  const now = await f.service.open(id);
  const refused = await f.service.commit({ fileId: id, version: now.version, requestId: "webput03", operations: { ...op, before: "Tom & Spike\n& Tyke", after: "Tom\rSpike" } });
  assert.deepEqual([refused.wrote, refused.conflicts.map((each) => [each.key, each.reason])], [false, [[ordinal, "text"]]]);
  // A file that declares Gallery HTML while its record still says a plain page: refused, nothing written.
  const gallery = f.id("gallery.html");
  const galleryOpened = await f.service.open(gallery);
  const asPlain = await f.service.commit({ fileId: gallery, version: galleryOpened.version, requestId: "webput04", operations: { op: "text", ordinal: 0, before: "页", after: "x" } });
  assert.deepEqual([asPlain.wrote, asPlain.conflicts.map((each) => each.reason)], [false, ["interpretation"]]);
  // A restore (save: a whole plan, no interpretation) of a plain page: written with webInterpretation...
  const restored = await f.service.save(id, PAGE, { expect: after.toString("utf8") });
  assert.equal(restored.ok, true, JSON.stringify(restored));
  assert.equal(await fs.readFile(f.file("page.html"), "utf8"), PAGE);
  // ...and refused were the adapter's interpretationOf galleryInterpretation (null for a plain page: "not of the format").
  const g = await mounted("strict", { "page.html": PAGE }, registryWith(galleryInterpretation));
  const strictSave = await g.service.save(g.id("page.html"), `${PAGE}<!-- x -->`, { expect: PAGE });
  assert.deepEqual([strictSave.ok, strictSave.reason], [false, "changed"], "galleryInterpretation on web-html: a plain page's restore refused");
  assert.equal(await fs.readFile(g.file("page.html"), "utf8"), PAGE);
  await fs.rm(temporary, { recursive: true, force: true });
}

// ---------- 8. what the review found ----------
// 8.1 A projection that reads back otherwise is never given (its texts refused, `unstable`): the cleaning saw one tree, a
// browser builds another. Namespace confusion through MathML (an <img onerror> that was a <style>'s text in an <mglyph>)
// and nested forms: parse5 and Chrome alike read an <img onerror> back out of these projections.
{
  const confused = [
    "<!DOCTYPE html><p>x</p><math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
    '<!DOCTYPE html><p>x</p><math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;/mglyph&gt;&lt;img src=1 onerror=alert(1)&gt;">',
    "<!DOCTYPE html><p>x</p><form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>",
  ];
  for (const text of confused) {
    const projection = projectPage(text);
    assert.equal(projection.ok, true);
    assert.equal(projection.stable, false, text);
    assert.equal(projection.html, null, `no projection given: ${text}`);
    assert.equal(projection.page, "unstable");
    assert.ok(projection.texts.every((each) => !each.editable && each.reason === "unstable"));
    assert.equal(reasonOf(text, { op: "text", ordinal: 0, before: "x", after: "y" }), "unstable");
  }
  // Whatever a projection is given of, it reads back as written: the cleaning's pages, the corpus's.
  const pages = [...CLEANING.map(([, text]) => text)];
  for (const sample of samplesOf("html")) {
    try {
      pages.push(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readSample(sample)));
    } catch {
      // not UTF-8: refused whole
    }
  }
  for (const text of pages) {
    const projection = projectPage(text);
    if (projection.ok && projection.html !== null) assert.equal(projection.stable, true);
  }
}
// 8.2 A page of 150,000 siblings: read without a stack's overflow (no push(...children) of a whole parent).
{
  const paragraphs = readPage("<p>x</p>".repeat(150000));
  assert.equal(paragraphs.ok, true);
  assert.equal(paragraphs.texts.length, 150000);
  assert.equal(paragraphs.texts[149999].editable, true);
  const breaks = readPage(`<meta charset="utf-8"><p>x</p>${"<br>".repeat(150000)}<p a=1 a=2>y</p>`);
  assert.equal(breaks.ok, true);
  assert.deepEqual(breaks.texts.map((each) => [each.value, each.reason ?? null]), [["x", null], ["y", "attributes"]], "an attribute written twice among them found");
}
// 8.3 A <select> that holds a tag the older rules drop, or has no end tag: Chrome reads it (and what follows: an <xmp>'s raw
// text, a formatting element reopened) by the customizable select's rules, parse5 by the older ones; the texts after it are
// refused, those before it and after a select of options alone write.
{
  const xmp = "<!DOCTYPE html><p>a</p><select><xmp></select><p>A &amp; B</p>";
  assert.deepEqual(readPage(xmp).texts.map((each) => [each.value, each.reason ?? null]), [["a", null], ["A & B", "select"]]);
  assert.equal(reasonOf(xmp, { op: "text", ordinal: 1, before: "A & B", after: "A & B!" }), "select", "in Chrome the words are an <xmp>'s raw text");
  assert.equal(reasonOf(xmp, { op: "text", ordinal: 0, before: "a", after: "b" }), null, "a text before it writes");
  const bold = "<!DOCTYPE html><p>a</p><select><b></select>after<p>z</p>";
  assert.deepEqual(readPage(bold).texts.map((each) => [each.value, each.reason ?? null]), [["a", null], ["after", "select"], ["z", "select"]]);
  assert.equal(reasonOf(bold, { op: "text", ordinal: 1, before: "after", after: "" }), "select", "emptied, Chrome's tree changes past the words");
  const options = "<!DOCTYPE html><p>a</p><select><option>o</option><hr><optgroup label=g><option>p</option></optgroup><script>s</script><template>t</template></select><p>b</p>";
  assert.deepEqual(readPage(options).texts.map((each) => each.reason ?? null), [null, null], "options, groups, rules, scripts and templates: both read it alike");
  assert.deepEqual(readPage("<!DOCTYPE html><p>a</p><select><option>o<p>b</p>").texts.map((each) => each.reason ?? null), [null], "no end tag: nothing after it counted is edited");
  assert.deepEqual(readPage("<!DOCTYPE html><p>a</p><select><option>o</select><input><p>b</p>").texts.map((each) => each.reason ?? null), [null, null], "closed by its end tag, an <input> after it is outside");
  assert.deepEqual(readPage("<!DOCTYPE html><p>a</p><select><option>o<input><p>b</p>").texts.map((each) => each.reason ?? null), [null, "select"], "closed by an <input>: no end tag");
  assert.deepEqual(readPage("<!DOCTYPE html><p>a</p><template><select><xmp></template><p>b</p>").texts.map((each) => each.reason ?? null), [null, "select"], "a select in a template's content too");
  const titled = readPage("<!DOCTYPE html><select><style></select><title>T</title><p>b</p>");
  assert.equal(titled.title.reason, "select", "a title after it too");
}
// 8.4 An iframe's or frame's src in any namespace (an <iframe> in an <svg> is one of SVG's, which Chrome loads nothing of:
// dropped all the same, so that no check of the projection need know the namespace).
{
  for (const text of ['<svg><iframe src="https://example.com/">x</iframe></svg><p>kept words</p>', '<math><iframe src="https://example.com/"></iframe></math><p>kept words</p>', '<svg><frame src="https://example.com/"/></svg><p>kept words</p>']) {
    const projection = projectPage(text);
    assert.equal(projection.removed.frame, 1, text);
    assert.doesNotMatch(projection.html, /example\.com/);
    assert.deepEqual(leftovers(projection.html), []);
  }
  assert.equal(attributeRemovalOf({ tagName: "iframe", namespaceURI: "http://www.w3.org/2000/svg" }, { name: "src", value: "x" }), "frame");
  assert.equal(attributeRemovalOf({ tagName: "IFRAME", namespaceURI: HTML_NS }, { name: "src", value: "x" }), "frame");
}
// 8.5 A declarative shadow root: Chrome attaches the <template shadowrootmode> to its host, never as a child, and would join
// the texts on either side of it into one; the projection puts an empty comment after it, so that the frame's DOM has the
// table's texts. Chrome's reading imitated (the judge's chromeTexts): such a template taken out, the texts beside joined.
{
  for (const text of ["<div>a<template shadowrootmode=open>x</template>b</div>", "<div>a<template shadowrootmode=closed><p>s</p></template>b<template shadowrootmode=open>y</template>c</div>", '<p>light<template shadowrootmode="OPEN">s</template></p><p>next</p>']) {
    const projection = projectPage(text);
    assert.equal(projection.stable, true, text);
    assert.deepEqual(chromeTexts(projection.html), projection.texts.map((each) => each.hash), `the frame's texts are the table's: ${text}`);
    assert.match(projection.html, /<\/template><!---->/);
  }
  assert.deepEqual(readPage("<div>a<template shadowrootmode=open>x</template>b</div>").texts.map((each) => [each.value, each.editable]), [["a", true], ["b", true]], "the file's texts edit as before");
}
// 8.6 The bounds of parse5's work: a page past them is refused whole before it is parsed or as soon as it is seen, never
// parsed for seconds or minutes; one within them read as before.
{
  const outcome = (read) => [read.ok, read.ok ? read.page : read.reason]; // never the whole tree in a failure's message
  const tag = (count) => `<p ${Array.from({ length: count }, (_, index) => `a${index}=1`).join(" ")}>words</p>`;
  assert.deepEqual(outcome(readPage(tag(ATTRIBUTES_MOST + 1))), [false, "costly"], "a tag with too many attributes");
  assert.equal(readPage(tag(ATTRIBUTES_MOST)).texts[0].editable, true, "as many as the bound: read");
  // A raw text's words scanned as markup (MF-5b, MF-5a's review (1)): parse5 drops a <script> or <plaintext> tag in a <select> or
  // a <frameset>, so a crowded tag after one was parsed for 50 s; words of a script that read as a crowded tag count, on the safe
  // side (a real script has a > long before 500 words), and a <plaintext> is no end of the scan.
  assert.equal(crowdedTag(`<script>var a = [${Array.from({ length: 3000 }, (_, index) => index).join(", ")}]; if (a<b) x = ${Array.from({ length: 3000 }, (_, index) => `v${index}`).join(" + ")};</script><p>x</p>`), true, "a script's words that read as a crowded tag count");
  assert.equal(crowdedTag(`<script>for (let i = 0; i < n; i++) x = a > b ? 1 : 2; ${"y = 1; ".repeat(3000)}</script><p>x</p>`), false, "a script's comparisons, a > soon after");
  assert.equal(crowdedTag(`<select><plaintext><p ${"a ".repeat(ATTRIBUTES_MOST + 1)}>x</p></select>`), true, "a <plaintext> in a <select> (dropped by parse5): no end of the scan");
  assert.equal(crowdedTag(`<frameset><script><p ${"a ".repeat(ATTRIBUTES_MOST + 1)}></script></frameset>`), true, "a <script> in a <frameset> (dropped): its words scanned");
  assert.equal(crowdedTag(`<!-- <p ${"a ".repeat(ATTRIBUTES_MOST + 1)}> --><p>x</p>`), false, "nor a comment's");
  assert.equal(crowdedTag(`<svg><style><p ${"a ".repeat(ATTRIBUTES_MOST + 1)}></style></svg>`), true, "an SVG's <style> is no raw text");
  assert.equal(crowdedTag(`</p ${"a ".repeat(ATTRIBUTES_MOST + 1)}>`), true, "an end tag's attributes are read too");
  // Formatting misnested over and over: each repeat opens three more elements, past DEPTH_MOST at once (8.7 s parsed whole).
  assert.deepEqual(outcome(readPage("<b><i><u><s>x</b>".repeat(40000))), [false, "deep"]);
  assert.deepEqual(outcome(readPage("<div>".repeat(20000))), [false, "deep"]);
  assert.equal(readPage(`${"<div>".repeat(DEPTH_MOST - 5)}deep${"</div>".repeat(DEPTH_MOST - 5)}`).texts[0].editable, true, "just within: read");
  // Fonts of a hundred sizes left open, remade in every paragraph: elements made again past CLONES_MOST.
  assert.deepEqual(outcome(readPage(Array.from({ length: 20000 }, (_, index) => `<p><font size=${index % 100}>x`).join(""))), [false, "costly"]);
  assert.equal(readPage(`<font color=red>${"<p>x".repeat(2000)}`).ok, true, "a font left open over 2,000 paragraphs: read");
  // A <b> closed over a <div>: the div's children given to the <b> made again all at once (guarded-parse.mjs's _adoptNodes;
  // md-fix-html's review 2026-12-12: one at a time, 560 KB of comments in it were 13.8 s of the parse). Read, at once.
  for (const children of ["<!---->".repeat(280000), "<br>".repeat(480000)]) {
    const started = performance.now();
    assert.equal(readPage(`<p>a</p><b><div>${children}</b></div><p>z</p>`).ok, true);
    assert.ok(performance.now() - started < 3000, `a <b> closed over a <div> of ${children.length} bytes: ${Math.round(performance.now() - started)} ms`);
  }
  // A <body>'s attributes merged from tags of one each.
  assert.deepEqual(outcome(readPage(Array.from({ length: 2000 }, (_, index) => `<body a${index}=1>`).join(""))), [false, "costly"]);
  // An attribute written twice on a formatting element made again in the next paragraph: the copy's texts refused too.
  assert.deepEqual(readPage("<p><b class=a class=b>x</p><p>y</p>").texts.map((each) => each.reason ?? null), ["attributes", "attributes"]);
}
// 8.7 The encoding a browser finds in the bytes (the HTML standard's prescan of the first PRESCAN_BYTES): a <meta> in a
// script's string or a <noscript> counts there, though the parsed page has no such <meta>; one in a comment does not.
{
  const refused = (text) => readPage(text).page === "charset";
  assert.equal(refused(`<!DOCTYPE html><html><head><script>var s='<meta charset="gbk">';</script><title>T</title></head><body><p>trap</p></body></html>`), true, "in a script's string");
  assert.equal(refused(`<!DOCTYPE html><html><head><noscript><meta charset="windows-1252"></noscript><title>T</title></head><body><p>ns trap</p></body></html>`), true, "in a <noscript>");
  assert.equal(refused('<meta/charset=gbk><p>x</p>'), true, "a / before the attribute");
  assert.equal(refused('<meta content="text/html; charset=gbk" http-equiv="Content-Type"><p>x</p>'), true, "the pragma after the content");
  assert.equal(refused(`<!DOCTYPE html><!-- <meta charset="gbk"> --><title>T</title><p>c</p>`), false, "in a comment: not");
  assert.equal(refused('<meta content="text/html; charset=gbk"><p>x</p>'), false, "a content without the pragma: not");
  assert.equal(refused(`<script>${" ".repeat(PRESCAN_BYTES)}var s='<meta charset="gbk">';</script><p>x</p>`), false, "past the prescan's bytes, in a script: neither way");
  assert.equal(refused(`<p>${"x".repeat(PRESCAN_BYTES)}</p><meta charset="gbk"><p>y</p>`), true, "past them, a <meta> of the page: the tree's");
  assert.equal(refused(`\ufeff<script>var s='<meta charset="gbk">';</script><p>x</p>`), false, "a byte-order mark wins");
  assert.equal(readPage(Buffer.from(`<script>var s='<meta charset="gbk">';</script><p>x</p>`)).page, "charset", "the bytes given");
  assert.deepEqual(prescanCharsets(Buffer.from('<meta charset="UTF-8"><meta charset=gbk>')), ["utf-8", "gbk"]);
  assert.deepEqual(prescanCharsets(Buffer.from('<meta charset=" gbk ">')), ["gbk"]);
  assert.deepEqual(prescanCharsets(Buffer.from('<p title="<meta charset=gbk>">x</p>')), [], "inside an attribute's value: not");
  assert.deepEqual(prescanCharsets(Buffer.from("<!--><meta charset=gbk>")), ["gbk"], "<!--> is a whole comment");
  assert.deepEqual(prescanCharsets(Buffer.from([0x3c, 0x00, 0x3f, 0x00])), ["xml:utf-16le"]);
  assert.equal(charsetOfContent("text/html; charset=GBK"), "gbk");
  assert.equal(charsetOfContent("text/html; charset = 'Shift_JIS' "), "shift_jis");
  assert.equal(charsetOfContent('charset="unclosed'), null);
  assert.equal(charsetOfContent("charsetx; charset=koi8-r;"), "koi8-r");
  // MF-5b's recheck, its third to fifth: the bytes read as Chrome reads them too (src/shared/page-charset.mjs, the preview's
  // reading), every value of an attribute written twice, any control character white space in a content attribute: what a
  // browser may take for an encoding not UTF-8's refused; a declaration where a browser reads one alone said (the edit bar
  // tells of a page that has none).
  const pad = `<style>/*${"x".repeat(1100)}*/</style>`;
  const page = (head, rest = "") => `<!doctype html><html><head>${head}<title>T</title></head><body>${rest}<p>中文字</p></body></html>`;
  const read = (text) => {
    const answer = readPage(Buffer.from(text));
    return [answer.page, answer.declared];
  };
  for (const [name, text] of [
    ["dupHttpEquiv", page('<meta http-equiv="x" http-equiv="Content-Type" content="text/html; charset=gbk">')],
    ["vtabContent", page('<meta http-equiv="Content-Type" content="text/html; charset\u000b=gbk">')],
    ["ctrl1fContent", page('<meta http-equiv="Content-Type" content="text/html; charset\u001f=gbk">')],
    ["dupCharset", page('<meta charset="utf-8" charset="gbk">')],
    ["dupContent", page('<meta http-equiv="Content-Type" content="text/html" content="text/html; charset=gbk">')],
    ["noscriptLate", page(`${pad}<noscript><meta charset="gbk"></noscript>`)],
    ["dupHttpEquivLate", page(`${pad}<meta http-equiv="x" http-equiv="Content-Type" content="text/html; charset=gbk">`)],
    ["xmlDecl", `<?xml version="1.0" encoding="Shift_JIS"?>${page("")}`],
  ]) assert.equal(read(text)[0], "charset", name);
  assert.deepEqual(read(page('<meta property="og:description" content="How to set charset=utf-8 in a page">')), [null, false], "og:description: no declaration");
  assert.deepEqual(read(page('<meta name="Content-Type" content="text/html; charset=utf-8">')), [null, false], "a content with no http-equiv: none");
  assert.deepEqual(read(page("", `<div>${"x".repeat(1100)}</div><meta charset="utf-8">`)), [null, false], "lateUtf8Meta: a body's past the prescan, which Chrome never reads");
  assert.deepEqual(read(page(`${pad}<meta charset="utf-8">`)), [null, true], "a head's past it, read on while the head goes on");
  assert.deepEqual(read(`<?xml version="1.0" encoding="UTF-8"?>${page("")}`), [null, true], "xmlDecl of UTF-8: declared");
  assert.deepEqual(read(page('<meta charset="utf-8">')), [null, true]);
  assert.deepEqual(read(page("")), [null, false]);
  assert.deepEqual(pageCharsets(Buffer.from(page('<meta http-equiv="Content-Type" http-equiv="x" content="text/html; charset=gbk">'))).labels, ["gbk"], "the standard's order: the first http-equiv");
  // The preview's header (src/server/content-source.mjs): charset=utf-8 said of a page that says none Chrome reads, by the same reading.
  assert.equal(pageCharsets(Buffer.from(page('<meta property="og:description" content="charset=utf-8 教程">'))).declared, false);
  assert.equal(pageCharsets(Buffer.from(page(`<script>var s = "<div>";</script>${pad}<meta charset="utf-8">`))).declared, true, "a script's words no tag of Chrome's prescan");
  assert.equal(pageCharsets(Buffer.from(page('<!-- <meta charset="utf-8"> -->'))).declared, false, "nor a comment's");
  // Linear: a <head> of 2 MB of what a head holds.
  const started = performance.now();
  pageCharsets(Buffer.from(`<head>${"<link rel=x><!-- c --><script>a<b</script>".repeat(50000)}`));
  assert.ok(performance.now() - started < 1000, "linear");
}
// 8.8 MF-5b's review.
{
  const crowd = (count) => Array.from({ length: count }, (_, index) => `a${index}`).join(" ");
  // Its eighth: a quote, a comment, a CDATA section or a bogus comment never closed was the end of crowdedTag's scan, and the
  // crowded tag after it was parsed until the worker's time ran out. The scan goes on after it now.
  assert.equal(crowdedTag(`<script>var s = "<a b='";</script><p>字</p><i ${crowd(ATTRIBUTES_MOST + 1)}>x</i>`), true, "after a quote never closed");
  assert.equal(crowdedTag(`<script>var s = "<!--";</script><i ${crowd(ATTRIBUTES_MOST + 1)}>x</i>`), true, "after a comment never closed");
  assert.equal(crowdedTag(`<svg><![CDATA[ x </svg><i ${crowd(ATTRIBUTES_MOST + 1)}>x</i>`), true, "after a CDATA never closed");
  assert.equal(crowdedTag(`<?x <i ${crowd(ATTRIBUTES_MOST + 1)}>x</i>`), false, "a tag inside a bogus comment (closed by its >) is the comment's, as a parser reads it");
  assert.equal(crowdedTag(`<?x a='> <i ${crowd(ATTRIBUTES_MOST + 1)}>x</i>`), true, "a bogus comment ends at its first >, a quote in it or not");
  assert.equal(crowdedTag(`<p title='a>b'>${"x".repeat(1000)}<i ${crowd(ATTRIBUTES_MOST)}>x</i>`), false, "as many as the bound: none");
  // Linear: a page of quotes and tags never closed is scanned at once.
  let started = performance.now();
  crowdedTag("<a b='".repeat(300000));
  crowdedTag("<a<a<a".repeat(300000) + " b='");
  crowdedTag("<!-- -- ".repeat(200000));
  assert.ok(performance.now() - started < 2000, "linear");
  // A comment's end of either kind (MF-5b's recheck, its seventh): hundreds of KB of comments closed by "-->" and one "--!>" after
  // them (or the other way about) were a search to the text's end at each comment, 100 KB 1.3 s, 400 KB 21 s.
  for (const [text, why] of [[`${"<!-- c -->".repeat(60000)}<p>--!></p>`, "--> then a --!>"], [`${"<!-- c --!>".repeat(60000)}<p>--></p>`, "--!> then a -->"]]) {
    started = performance.now();
    assert.equal(crowdedTag(text), false, why);
    assert.ok(performance.now() - started < 200, `${why}: ${Math.round(performance.now() - started)} ms`);
  }
  assert.equal(crowdedTag(`<!-- c --!><i ${crowd(ATTRIBUTES_MOST + 1)}>x</i><!-- d -->`), true, "a comment closed by its --!>, the tag after it read");
  assert.equal(crowdedTag(`<!-- <i ${crowd(ATTRIBUTES_MOST + 1)}> --!> -->`), false, "a comment's first end of either kind: inside, no tag");
  // And the bound itself is parse5's tokenizer's (../../src/shared/guarded-parse.mjs): a crowded tag the scan misses (a quote it
  // reads closed later on) is stopped as the tokenizer reads its 501st attribute, never parsed whole.
  const missed = `<script>var s = "<a b='";</script><p>字</p><i ${crowd(150000)}>x</i><p title='q'>z</p>`;
  assert.equal(crowdedTag(missed), false, "the scan misses this one");
  started = performance.now();
  assert.deepEqual([readPage(missed).ok, readPage(missed).reason], [false, "costly"]);
  assert.ok(performance.now() - started < 2000, "stopped at once");
  // Its third: a <link> of any namespace, every <meta>, a <base> of any namespace; an HTML style sheet's <link> alone kept.
  const svgLink = { tagName: "link", namespaceURI: "http://www.w3.org/2000/svg", attrs: [{ name: "rel", value: "stylesheet" }] };
  assert.equal(removalOf(svgLink), "link");
  assert.equal(removalOf({ tagName: "meta", namespaceURI: HTML_NS, attrs: [{ name: "charset", value: "utf-8" }] }), "meta");
  assert.equal(removalOf({ tagName: "base", namespaceURI: "http://www.w3.org/1998/Math/MathML", attrs: [] }), "base");
  assert.equal(removalOf({ tagName: "link", namespaceURI: HTML_NS, attrs: [{ name: "rel", value: "stylesheet" }] }), null);
  // Its fourth: a link's address written as data-gallery-href (an HTML <a>'s and <area>'s href, an SVG <a>'s href or
  // xlink:href, one of them), its words and the table as they were.
  const linked = projectPage(page('<a href="https://a.example/">one</a><map name="m"><area href="https://b.example/" alt="b"></map><svg><a href="https://c.example/" xlink:href="https://d.example/"><text>two</text></a></svg><a data-gallery-href="mine" href="https://e.example/">three</a>'));
  assert.equal(linked.stable, true);
  assert.deepEqual(leftovers(linked.html), []);
  assert.ok(linked.html.includes('<a data-gallery-href="https://a.example/">one</a>') && linked.html.includes('<area data-gallery-href="https://b.example/" alt="b">'));
  assert.ok(linked.html.includes('<a data-gallery-href="https://c.example/"><text>two</text></a>'), "an SVG <a>: its first address alone");
  assert.ok(linked.html.includes('<a data-gallery-href="mine">three</a>'), "one that has the name already keeps its own");
  assert.equal(linked.removed.href, 5, "every address taken out of the projection counted: the SVG <a>'s two, the one beside data-gallery-href");
  assert.deepEqual(projectPage(page('<a href="https://a.example/">one</a>')).texts.map((each) => each.hash), projectPage(page("<a>one</a>")).texts.map((each) => each.hash));
  // The recheck: a MathML element's href too (Firefox follows MathML 3's links), written as data-gallery-href.
  const mathLinked = projectPage(page('<math><mi href="https://m.example/">x</mi></math><p>p</p>'));
  assert.ok(mathLinked.html.includes('<mi data-gallery-href="https://m.example/">x</mi>') && !mathLinked.html.includes(' href="https://m.example/"'), "a MathML href renamed");
  assert.equal(mathLinked.removed.href, 1);
  // Its first: the place right after the <head>'s start tag (where the bridge goes), the HTML the same; its tenth: whether the
  // page says its encoding.
  for (const text of ['<!DOCTYPE html><html lang="zh"><head><title>T</title></head><body><p>a</p></body></html>', "<p>no head at all", '<!--c--><html><!--x--><head class="h">  <style>p{}</style></head><body>x</body></html>']) {
    const read = readPage(text);
    assert.ok(read.head > 0 && /<head\b[^>]*>$/.test(read.html.slice(0, read.head)), `the head's place: ${text}`);
  }
  assert.equal(readPage("<title>T</title><p>ascii</p>").declared, false);
  assert.equal(readPage('<meta charset="utf-8"><p>x</p>').declared, true);
  assert.equal(readPage("\ufeff<p>x</p>").declared, true, "a byte-order mark says it");
  assert.equal(readPage('<meta http-equiv="Content-Type" content="text/html; charset=utf-8"><p>x</p>').declared, true);
}

// ---------- 9. a paragraph's words in one write (W4a) ----------
// The page of these: two paragraphs of words, bold and words, two links of the same words, a price a script writes.
const PLANS = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>套餐对比</title></head><body>
<h1>套餐对比</h1>
<section class="plan"><h2>基础版</h2><p class="price">¥99/月</p>
  <p>适合个人，<strong>五万</strong>字以内。</p><a href="#basic">查看详情</a></section>
<section class="plan"><h2>专业版</h2><p class="price" id="pro-price"></p>
  <p>适合团队，预算<strong>五万</strong>元。</p><a href="#pro">查看详情</a></section>
<script>document.getElementById("pro-price").textContent = "¥" + 299 + "/月";</script>
</body></html>
`;
// The paragraph the `nth` text of words `value` stands in, and the operation that writes `after` (one string a text) over it.
const paragraphAt = (text, value, nth = 0) => {
  const read = readPage(text);
  const entry = read.texts.filter((each) => each.value === value)[nth];
  assert.ok(entry, `no text ${JSON.stringify(value)}`);
  return paragraphOf(read, entry.ordinal);
};
const paragraphOp = (found, after) => ({ op: "paragraph", ordinal: found.ordinal, signature: found.signature, before: found.texts.map((each) => each.words), after });
const rewrite = (text, value, after, nth = 0) => written(text, paragraphOp(paragraphAt(text, value, nth), after));
const refusalOf = (text, op) => plan(text, op).refused?.[0] ?? null;

// 9.1 What a paragraph is (paragraphOf): the run of texts through the inline elements, between what is none of them.
{
  const pro = paragraphAt(PLANS, "适合团队，预算");
  const ordinal = readPage(PLANS).texts.find((each) => each.value === "适合团队，预算").ordinal;
  assert.deepEqual(pro, {
    ordinal, whole: true, container: "p",
    texts: [{ ordinal, words: "适合团队，预算", editable: true }, { ordinal: ordinal + 1, words: "五万", editable: true }, { ordinal: ordinal + 2, words: "元。", editable: true }],
    structure: [0, ["strong", 1], 2], signature: "#<strong>#</strong>#", editable: true,
  });
  assert.deepEqual(paragraphAt(PLANS, "五万", 1), pro, "the same paragraph from its bold");
  assert.deepEqual(paragraphAt(PLANS, "元。"), pro, "and from its last words");
  assert.deepEqual(JSON.parse(JSON.stringify(pro)), pro, "plain data: what a worker posts");
  assert.equal(paragraphAt(PLANS, "五万", 0).texts[0].words, "适合个人，", "the first section's bold is in its own paragraph");
  // A link straight in the section: its words alone (a <p> before it, the section's end after it).
  const link = paragraphAt(PLANS, "查看详情", 1);
  assert.deepEqual([link.container, link.structure, link.signature, link.texts.map((each) => each.words)], ["section", [["a", 0]], "<a>#</a>", ["查看详情"]]);
  assert.deepEqual(paragraphAt(PLANS, "¥99/月").structure, [0]);
  assert.deepEqual(paragraphAt(PLANS, "\n  ").texts.map((each) => each.words), ["\n  "], "white space between blocks: a run of its own");
  const title = paragraphAt(PLANS, "套餐对比", 0);
  assert.deepEqual([title.container, title.editable, title.reason], ["title", false, "title"], "the <title>'s text: its table's reason");
  // The bounds of a run: a block inside (an item's list), a picture, a comment, an element not of INLINE_TAGS.
  const item = "<ul><li>Item <strong>x</strong><ul><li>sub</li></ul> tail</li></ul>";
  assert.deepEqual(paragraphAt(item, "Item ").texts.map((each) => each.words), ["Item ", "x"]);
  assert.deepEqual(paragraphAt(item, " tail").texts.map((each) => each.words), [" tail"]);
  assert.equal(paragraphAt(item, "sub").container, "li");
  const pictured = '<p>see <a href="x.html">link <img src="y.png"> here</a> bye</p>';
  assert.deepEqual([paragraphAt(pictured, "link ").container, paragraphAt(pictured, "link ").structure], ["a", [0]], "inside a link that holds a picture: the run within it");
  assert.deepEqual(paragraphAt(pictured, "see ").structure, [0], "the link with a picture is no part of the run beside it");
  assert.deepEqual(paragraphAt(pictured, " bye").structure, [0]);
  assert.deepEqual(paragraphAt("<p>a<!-- c -->b<em>c</em></p>", "b").texts.map((each) => each.words), ["b", "c"], "a comment ends a run");
  assert.deepEqual(paragraphAt("<p>a<small>b</small>c</p>", "a").structure, [0], "<small> is none of INLINE_TAGS");
  assert.equal(paragraphAt("<p>a<small>b</small>c</p>", "b").container, "small");
  assert.deepEqual(paragraphAt("<table><tr><td>a<b>b</b></td><td>c</td></tr></table>", "a").texts.map((each) => each.words), ["a", "b"]);
  // Line breaks and a link with bold in it.
  const broken = "<p>line one<br>line two<br>\nline three</p>";
  assert.deepEqual([paragraphAt(broken, "line two").structure, paragraphAt(broken, "line two").signature], [[0, ["br"], 1, ["br"], 2], "#<br></br>#<br></br>#"]);
  const nested = '<p>see <a href="#x" class="k"><strong>bold link</strong> and more</a>.</p>';
  assert.deepEqual(paragraphAt(nested, "bold link").structure, [0, ["a", ["strong", 1], 2], 3]);
  assert.equal(signatureOf(paragraphAt(nested, ".").structure), "#<a><strong>#</strong>#</a>#");
  for (const tag of INLINE_TAGS.filter((each) => each !== "br")) assert.equal(paragraphAt(`<p>a<${tag}>b</${tag}>c</p>`, "a").signature, `#<${tag}>#</${tag}>#`, tag);
  // A text of it that does not edit (words the parser joined across an end tag it dropped): the paragraph says so.
  const joined = "<p>a<b>b</b>c</span>d</p>";
  assert.deepEqual([paragraphAt(joined, "a").editable, paragraphAt(joined, "a").reason, paragraphAt(joined, "cd").texts[2].reason], [false, "markup", "markup"]);
  // The bounds: 64 texts whole, 65 not (the text given alone); a few texts among 300 line breaks not either.
  const run = (count) => `<p>${Array.from({ length: count }, (_, index) => `t${index}`).join("<br>")}</p>`;
  assert.equal(PARAGRAPH_TEXTS_MOST, 64);
  assert.deepEqual([paragraphAt(run(64), "t63").whole, paragraphAt(run(64), "t63").texts.length], [true, 64]);
  const crowded = paragraphAt(run(65), "t40");
  assert.deepEqual([crowded.whole, crowded.cut, crowded.texts.map((each) => each.words), crowded.structure, crowded.editable], [false, "crowded", ["t40"], [0], true]);
  assert.equal(paragraphAt(`<p>a${"<br>".repeat(300)}b</p>`, "a").cut, "crowded", "texts and elements past PARAGRAPH_NODES_MOST");
  assert.equal(paragraphAt(`<p>x<b>${"<i>y</i>".repeat(70)}</b></p>`, "y").cut, "crowded", "a bold of 70 texts: crowded on the way up");
  // An element hidden by its own attributes (W4a's review, W4b): no part of a run, its words never in a paragraph's card.
  for (const hidden of ["<span hidden>内部价</span>", '<span HIDDEN="">内部价</span>', '<span style="display: none">内部价</span>', '<b style="color:red;display:none!important">内部价</b>']) {
    const html = `<p>价格${hidden}面议<em>详询</em></p>`;
    assert.deepEqual(paragraphAt(html, "价格").texts.map((each) => each.words), ["价格"], `${hidden}: a bound before it`);
    assert.deepEqual(paragraphAt(html, "面议").texts.map((each) => each.words), ["面议", "详询"], `${hidden}: and after it`);
    assert.deepEqual(paragraphAt(html, "内部价").texts.map((each) => each.words), ["内部价"], `${hidden}: its own words alone`);
  }
  for (const shown of ['<span style="display: inline">可见</span>', '<span style="visibility:hidden">可见</span>', '<span data-hidden="1">可见</span>', '<span style="content: \'display:none\'">可见</span>']) {
    assert.deepEqual(paragraphAt(`<p>价格${shown}面议</p>`, "价格").texts.map((each) => each.words), ["价格", "可见", "面议"], `${shown}: no bound`);
  }
  assert.deepEqual(paragraphAt("<p>a<b>b<span hidden>c</span></b>d</p>", "a").texts.map((each) => each.words), ["a"], "a bold holding a hidden span is not pure: the run stops at it");
  assert.equal(paragraphOf(readPage(PLANS), 999), null);
  assert.equal(paragraphOf(readPage(PLANS), -1), null);
  assert.equal(paragraphOf(readPage(PLANS), "1"), null);
}

// 9.2 Written: the words alone, every other byte as it was (the judge's: judgePlan, judgeTexts).
{
  // The plan's acceptance: 五万 → 六万 in the second paragraph, one character of the file, the bold still there.
  const six = rewrite(PLANS, "适合团队，预算", ["适合团队，预算", "六万", "元。"]);
  assert.equal(six, PLANS.replace("预算<strong>五万", "预算<strong>六万"));
  assert.equal(plan(PLANS, paragraphOp(paragraphAt(PLANS, "元。"), ["适合团队，预算", "六万", "元。"])).edits.length, 1);
  // Across the bold's edges: the words on each side of it and in it, each text its own.
  assert.equal(rewrite(PLANS, "元。", ["适合团队，费用", "十万", "元整。"]), PLANS.replace("预算<strong>五万</strong>元。", "费用<strong>十万</strong>元整。"));
  // A link's words, its address (a reference in it) as it was.
  const linked = '<p>详见<a href="https://x.example/?a=1&amp;b=2">使用说明</a>第三节。</p>';
  assert.equal(rewrite(linked, "详见", ["详见", "用户手册", "第三节。"]), linked.replace("使用说明", "用户手册"));
  // References in the words that do not change, and in the parts of a text that do not, kept as written.
  const refs = "<p>Tom&nbsp;&amp;&nbsp;Jerry <b>are</b> friends &amp; rivals</p>";
  assert.equal(rewrite(refs, "are", ["Tom & Jerry ", "were", " friends & foes"]), "<p>Tom&nbsp;&amp;&nbsp;Jerry <b>were</b> friends &amp; foes</p>");
  assert.equal(rewrite(refs, "are", ["Tom & Jerry!", "are", " friends & rivals"]), "<p>Tom&nbsp;&amp;&nbsp;Jerry!<b>are</b> friends &amp; rivals</p>");
  // A CRLF file: a new line in it CRLF, the rest as it was.
  const crlf = "<!DOCTYPE html>\r\n<p>第一行，<strong>粗体</strong>\r\n第二行。</p>\r\n";
  assert.equal(rewrite(crlf, "粗体", ["第一行，", "粗体", "\n第二行，\n第三行。"]), "<!DOCTYPE html>\r\n<p>第一行，<strong>粗体</strong>\r\n第二行，\r\n第三行。</p>\r\n");
  // The plan's variant of its page: CRLF, &nbsp; and &amp; in the paragraph, all kept but the one character.
  const variant = PLANS.replace("预算<strong>五万</strong>元。", "预算&nbsp;<strong>五万</strong>&amp;元。").replace(/\n/g, "\r\n");
  assert.equal(rewrite(variant, "五万", ["适合团队，预算 ", "六万", "&元。"], 1), variant.replace("&nbsp;<strong>五万", "&nbsp;<strong>六万"));
  // Line breaks: the words on each line, the <br>s as they were.
  const broken = "<p>line one<br>line two<br>\nline three</p>";
  assert.equal(rewrite(broken, "line one", ["line 1", "line 2", "\nline 3"]), "<p>line 1<br>line 2<br>\nline 3</p>");
  // A link with bold in it.
  const nested = '<p>see <a href="#x" class="k"><strong>bold link</strong> and more</a>.</p>';
  assert.equal(rewrite(nested, "see ", ["参见", "粗链接", "等等", "。"]), '<p>参见<a href="#x" class="k"><strong>粗链接</strong>等等</a>。</p>');
  // A text emptied goes, its elements stay (the card refuses a bold emptied: it is the card's to say).
  assert.equal(rewrite("<p>a<strong>b</strong>c</p>", "a", ["", "b", "c"]), "<p><strong>b</strong>c</p>");
  assert.equal(rewrite("<p>a<strong>b</strong>c</p>", "a", ["a", "", "c"]), "<p>a<strong></strong>c</p>");
  // The new words escaped where each goes, a < typed in one of them no tag.
  assert.equal(rewrite("<p>a<em>b</em>c</p>", "b", ["1 < 2 & ", "<b>", "x"]), "<p>1 &lt; 2 &amp; <em>&lt;b></em>x</p>");
  // The same words: a plan of no edits. A text of the paragraph that does not edit, its words the same: the rest written.
  assert.deepEqual(plan(PLANS, paragraphOp(paragraphAt(PLANS, "元。"), ["适合团队，预算", "五万", "元。"])).edits, []);
  const joined = "<p>a<b>b</b>c</span>d</p>";
  assert.equal(rewrite(joined, "a", ["A", "B", "cd"]), "<p>A<b>B</b>c</span>d</p>");
  // A paragraph and its link's address in one plan (the card's one 保存).
  const both = '<p>详见<a href="a.html">说明</a>。</p>';
  const found = paragraphAt(both, "说明");
  const plannedBoth = plan(both, [paragraphOp(found, ["详见", "手册", "。"]), { op: "attribute", kind: "link", ordinal: 0, before: "a.html", after: "b.html" }]);
  assert.equal(applyTextPlan(both, plannedBoth), '<p>详见<a href="b.html">手册</a>。</p>');
  // Through planEdit (the adapter's reading of a source), as the DocumentService asks it.
  const viaSource = await planEdit({ source: memorySource(Buffer.from(PLANS)), settled: true }, paragraphOp(paragraphAt(PLANS, "元。"), ["适合团队，预算", "六万", "元。"]));
  assert.equal(applyTextPlan(PLANS, viaSource), six);
}

// 9.3 Refused: the paragraph is not the one the edit was made of; past the bounds; one text refused, none written.
{
  const pro = paragraphAt(PLANS, "元。");
  const six = ["适合团队，预算", "六万", "元。"];
  const refused = (op, reason, unit) => {
    const made = plan(PLANS, op);
    assert.equal(made.refused?.[0]?.reason, reason, `${reason}: ${JSON.stringify(op).slice(0, 160)} -> ${JSON.stringify(made).slice(0, 200)}`);
    if (unit !== undefined) assert.equal(made.refused[0].unit, unit);
    assert.equal(judgePlan(Buffer.from(PLANS), op, made).outcome, "refused", "nothing written");
  };
  // The structure: another signature, another count of texts, another first text.
  refused({ ...paragraphOp(pro, six), signature: "#<em>#</em>#" }, "structure", pro.ordinal);
  refused({ ...paragraphOp(pro, six), before: pro.texts.slice(0, 2).map((each) => each.words), after: six.slice(0, 2) }, "structure", pro.ordinal);
  refused({ ...paragraphOp(pro, six), ordinal: pro.ordinal + 1 }, "structure", pro.ordinal + 1);
  // The file changed meanwhile (the same words, the bold now italic; a line break more): the operation made of the old one refused.
  const op = paragraphOp(pro, six);
  assert.equal(refusalOf(PLANS.replace("<strong>五万</strong>元。", "<em>五万</em>元。"), op)?.reason, "structure");
  assert.equal(refusalOf(PLANS.replace("<strong>五万</strong>元。", "<strong>五万</strong><br>元。"), op)?.reason, "structure");
  assert.equal(refusalOf(PLANS.replace("预算<strong>", "预算！<strong>"), op)?.reason, "before");
  // Malformed: arrays of unlike lengths, a word not a string, none at all; a text named twice.
  for (const bad of [{ ...op, after: six.slice(0, 2) }, { ...op, before: [...op.before.slice(0, 2), 3] }, { ...op, before: [], after: [] }, { ...op, signature: undefined }, { ...op, before: "x", after: "y" }]) refused(bad, "operation");
  // A word missing (an array with a hole, which every() passes over: the review's M1, a TypeError before): refused, never thrown.
  const holed = (words, at) => {
    const list = [...words];
    delete list[at];
    assert.deepEqual([list.length, Object.hasOwn(list, at)], [words.length, false], "a hole made");
    return list;
  };
  for (const bad of [{ ...op, after: holed(six, 1) }, { ...op, before: holed(op.before, 0) }, { ...op, before: holed(op.before, 2), after: holed(six, 2) }]) refused(bad, "operation");
  refused([op, { op: "text", ordinal: pro.ordinal + 1, before: "五万", after: "七万" }], "operation", pro.ordinal + 1);
  refused([{ op: "text", ordinal: pro.ordinal + 1, before: "五万", after: "七万" }, op], "operation", pro.ordinal + 1);
  refused({ ...op, ordinal: 999 }, "ordinal");
  // One text refused, the paragraph none: a reference touched in the second text, a CR in the third, the words of the first not
  // the file's; each with the others' changes that would write.
  const refs = "<p>甲<b>Tom &copy; Jerry</b>乙</p>";
  const refsParagraph = paragraphAt(refs, "甲");
  const touched = paragraphOp(refsParagraph, ["甲甲", "Tom and Jerry", "乙乙"]);
  const escaped = "<p>甲<b>Tom &amp; Jerry</b>乙</p>";
  assert.equal(refusalOf(escaped, paragraphOp(paragraphAt(escaped, "甲"), ["甲甲", "Tom and Jerry", "乙乙"])), null, "an & of the escaping, taken whole: written");
  assert.deepEqual(refusalOf(refs, touched), { block: null, unit: refsParagraph.ordinal + 1, reason: "entity", message: REFUSALS.entity });
  assert.equal(judgePlan(Buffer.from(refs), touched, plan(refs, touched)).outcome, "refused");
  assert.equal(refusalOf(refs, paragraphOp(refsParagraph, ["甲甲", "Tom © Jerry", "乙\r乙"]))?.reason, "text");
  assert.equal(refusalOf(refs, { ...paragraphOp(refsParagraph, ["甲甲", "Tom © Jerry", "乙"]), before: ["甲!", "Tom © Jerry", "乙"] })?.reason, "before");
  const joined = "<p>a<b>b</b>c</span>d</p>";
  assert.deepEqual(refusalOf(joined, paragraphOp(paragraphAt(joined, "a"), ["A", "b", "CD"])), { block: null, unit: 2, reason: "markup", message: REFUSALS.markup });
  // The page read again otherwise: a bold the parser made again, its words emptied (it is then not made); with another text of
  // the paragraph changed too, the whole of it refused, and said of no one text.
  const remade = "<p><b>bold<p>more</b> after</p>";
  const again = paragraphAt(remade, "more");
  assert.deepEqual(again.structure, [["b", 0], 1]);
  assert.deepEqual(refusalOf(remade, paragraphOp(again, ["", " after"])), { block: null, unit: again.ordinal, reason: "verify", message: REFUSALS.verify });
  assert.deepEqual(refusalOf(remade, paragraphOp(again, ["", " later"])), { block: null, unit: null, reason: "verify", message: REFUSALS.verify });
  assert.equal(refusalOf(remade, paragraphOp(again, ["much more", " later"])), null, "the same paragraph, its words not emptied: written");
  // The bounds: a paragraph of 65 texts (the 65th text refused with the rest), a write of 65 texts; 64 written.
  const run = (count) => `<p>${Array.from({ length: count }, (_, index) => `t${index}`).join("<br>")}</p>`;
  const words = (count, mark = "") => Array.from({ length: count }, (_, index) => `t${index}${mark}`);
  const sixtyFive = { op: "paragraph", ordinal: 0, signature: signatureOf(Array.from({ length: 65 }, (_, index) => (index ? [["br"], index] : [index])).flat()), before: words(65), after: words(65, "!") };
  assert.equal(refusalOf(run(65), sixtyFive)?.reason, "crowded", "65 texts named");
  assert.equal(refusalOf(run(65), { ...sixtyFive, before: words(64), after: words(64, "!") })?.reason, "crowded", "a paragraph of 65 texts is not given whole");
  const sixtyFour = paragraphAt(run(64), "t0");
  assert.equal(applyTextPlan(run(64), plan(run(64), paragraphOp(sixtyFour, words(64, "!")))), `<p>${words(64, "!").join("<br>")}</p>`);
  const separate = (count) => `${Array.from({ length: count }, (_, index) => `<p>t${index}</p>`).join("")}`;
  assert.equal(refusalOf(separate(65), words(65).map((value, ordinal) => ({ op: "text", ordinal, before: value, after: `${value}!` })))?.reason, "crowded", "65 text operations in one plan");
  assert.equal(refusalOf(separate(64), words(64).map((value, ordinal) => ({ op: "text", ordinal, before: value, after: `${value}!` }))), null);
  assert.equal(refusalOf(run(65), { op: "text", ordinal: 64, before: "t64", after: "t64!" }), null, "the 65th text of a crowded paragraph still edits alone");
}

// 9.4 The judge of several texts (judgeTexts) sees the corruptions it is for: a byte between them changed, a reference written
// otherwise, another text's words, markup in the words, a text emptied that stays.
{
  const page = "<p>Tom&nbsp;&amp; <strong>五万</strong>元</p>";
  const op = paragraphOp(paragraphAt(page, "五万"), ["Tom\u00a0& ", "六万", "元"]);
  const judged = (after) => judgeTexts(Buffer.from(page), [{ ordinal: op.ordinal + 1, after: "六万" }], Buffer.from(after)).outcome;
  assert.equal(judged("<p>Tom&nbsp;&amp; <strong>六万</strong>元</p>"), "correct");
  assert.equal(judged("<p>Tom&nbsp;&amp; <b>六万</b>元</p>"), "corrupt", "a tag between the texts");
  assert.equal(judged("<p>Tom\u00a0&amp; <strong>六万</strong>元</p>"), "corrupt", "a reference of the bytes before them");
  assert.equal(judged("<p>Tom&nbsp;&amp; <strong>六万</strong>圆</p>"), "corrupt", "the bytes after them");
  assert.equal(judged("<p>Tom&nbsp;&amp; <strong>六<i>万</i></strong>元</p>"), "corrupt", "markup in the words");
  assert.equal(judgeTexts(Buffer.from(page), [{ ordinal: op.ordinal, after: "Bob\u00a0& " }], Buffer.from("<p>Bob&nbsp;&amp; <strong>五万</strong>元</p>")).outcome, "correct");
  assert.equal(judgeTexts(Buffer.from(page), [{ ordinal: op.ordinal, after: "Bob\u00a0& " }], Buffer.from("<p>Bob\u00a0&amp; <strong>五万</strong>元</p>")).outcome, "corrupt", "a reference of the text's own not kept");
  assert.equal(judgeTexts(Buffer.from(page), [{ ordinal: op.ordinal + 2, after: "" }], Buffer.from("<p>Tom&nbsp;&amp; <strong>五万</strong>元</p>")).outcome, "corrupt", "said written, nothing changed");
  assert.equal(judgeTexts(Buffer.from(page), [{ ordinal: op.ordinal + 2, after: "" }], Buffer.from("<p>Tom&nbsp;&amp; <strong>五万</strong></p>")).outcome, "correct");
  assert.equal(judgeTexts(Buffer.from(page), [{ ordinal: op.ordinal + 2, after: "圆" }], Buffer.from("<p>Tom&nbsp;&amp; <strong>六万</strong>圆</p>")).outcome, "corrupt", "another text's words");
}

// 9.5 At random (the plan's property: random paragraphs of words, bold, links and line breaks, random changes; what is written
// read again is the old page with those words alone changed, by the judge's own reading; and its paragraph the same one).
{
  const cases = Number(process.env.GALLERY_PARAGRAPH_CASES ?? 120);
  const seed = Number(process.env.GALLERY_PARAGRAPH_SEED ?? 1214);
  const random = rngOf(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const WORDS = ["预算", "五万", "元。", "Tom", "alpha", "文档", "说明", "适合团队", "beta ", "价格", "Jerry", "套餐", "&amp;", "&nbsp;", "&lt;", "&#169;", "&copy;", "&not", "AT&T", " ", "\n", "  ", "1 < 2", "😀", "x", "，", "a&b", "&#x4E2D;"];
  const ATTRIBUTES = ["", ' class="k"', " class=k", ' href="https://e.example/?a=1&amp;b=2"', " title='t'", ' data-x=""', ' style="color: red"'];
  const OUTSIDE = ['<img src="p.png">', "<!-- c -->", "<small>s</small>", "<input>", "<wbr>"];
  const PUT = ["六", "x", " ", "\n", "&", "&amp;", "<", "<b>", ";", "AT&T", "😃", " ", "in", "&notin", "；", "1 < 2", "</p>", ""];
  const wordsOf = () => Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(WORDS)).join("");
  const inline = (depth) => Array.from({ length: 1 + Math.floor(random() * 4) }, () => {
    const roll = random();
    if (roll < 0.45 || depth > 2) return wordsOf();
    if (roll < 0.55) return "<br>";
    if (roll < 0.62) return pick(OUTSIDE);
    const tag = pick(INLINE_TAGS.filter((each) => each !== "br" && (depth === 0 || each !== "a")));
    return `<${tag}${pick(ATTRIBUTES)}>${inline(depth + 1)}</${tag}>`;
  }).join("");
  const block = () => {
    const roll = random();
    if (roll < 0.4) return `<p>${inline(0)}</p>`;
    if (roll < 0.55) return `<ul><li>${inline(0)}</li><li>${inline(0)}</li></ul>`;
    if (roll < 0.68) return `<table><tr><td>${inline(0)}</td><td>${inline(0)}</td></tr></table>`;
    if (roll < 0.78) return `<h2>${inline(0)}</h2>`;
    if (roll < 0.86) return `<pre>\n${inline(0)}</pre>`;
    if (roll < 0.94) return `<div>${inline(0)}<p>${inline(0)}</p>${inline(0)}</div>`;
    return `<blockquote><p>${inline(0)}</p></blockquote>`;
  };
  const cut = (value, place) => (place > 0 && place < value.length && /[\udc00-\udfff]/.test(value[place]) && /[\ud800-\udbff]/.test(value[place - 1]) ? place - 1 : place);
  const changed = (value) => {
    const roll = random();
    if (roll < 0.06) return "";
    const a = cut(value, Math.floor(random() * (value.length + 1)));
    const b = cut(value, Math.min(value.length, a + Math.floor(random() * 4)));
    return value.slice(0, a) + (roll < 0.25 ? "" : pick(PUT) + (random() < 0.3 ? pick(PUT) : "")) + value.slice(b);
  };
  const tally = { tried: 0, written: 0, refused: {}, crowded: 0, pages: 0 };
  for (let made = 0; tally.tried < cases && made < cases * 4; made++) {
    const eol = pick(["\n", "\n", "\r\n", "\r"]);
    const page = `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>T</title></head><body>\n${Array.from({ length: 2 + Math.floor(random() * 4) }, block).join("\n")}\n</body></html>\n`.replace(/\n/g, eol);
    const read = readPage(page);
    if (!read.ok || read.page) continue;
    tally.pages += 1;
    const firsts = new Set();
    for (let tries = 0; tries < 4 && tally.tried < cases; tries++) {
      const found = paragraphOf(read, Math.floor(random() * read.texts.length));
      if (!found.whole) tally.crowded += 1;
      if (!found.whole || !found.editable || found.texts.length < 2 || firsts.has(found.ordinal)) continue;
      firsts.add(found.ordinal);
      const after = found.texts.map((each) => (random() < 0.5 ? changed(each.words) : each.words));
      const op = paragraphOp(found, after);
      const planned = planTextEdit(page, op, settled);
      tally.tried += 1;
      const verdict = judgePlan(Buffer.from(page), op, planned);
      assert.notEqual(verdict.outcome, "corrupt", `seed ${seed}, page ${made}: ${verdict.why}\n${JSON.stringify(page)}\n${JSON.stringify(op)}`);
      if (planned.refused) {
        const { reason } = planned.refused[0];
        assert.ok(["entity", "verify", "text"].includes(reason), `a refusal of the words alone: ${reason}\n${JSON.stringify(page)}\n${JSON.stringify(op)}`);
        tally.refused[reason] = (tally.refused[reason] ?? 0) + 1;
        continue;
      }
      tally.written += 1;
      // Read again: its paragraph the same one, of the same signature, with the new words (none emptied: an emptied text goes).
      if (after.every((each) => each !== "")) {
        const again = paragraphOf(readPage(applyTextPlan(page, planned)), found.ordinal);
        assert.deepEqual([again.signature, again.texts.map((each) => each.words)], [found.signature, after], `the paragraph read again\n${JSON.stringify(page)}\n${JSON.stringify(op)}`);
      }
    }
  }
  assert.ok(tally.tried >= cases * 0.9, `enough paragraphs tried: ${JSON.stringify(tally)}`);
  assert.ok(tally.written >= tally.tried * 0.4, `enough written: ${JSON.stringify(tally)}`);
  console.log(`web-html put: ${tally.tried} paragraphs at random (seed ${seed}), ${tally.written} written, refused ${JSON.stringify(tally.refused)}, ${tally.crowded} past the bounds, ${tally.pages} pages`);
}

// ---------- 10. a paragraph's emptied inline elements dropped (hi-put) ----------
// The operation of 9's paragraphOp with `drop` (the places of the elements among the paragraph's, in document order).
const dropOp = (text, value, after, drop, nth = 0) => ({ ...paragraphOp(paragraphAt(text, value, nth), after), drop });
const dropped = (text, value, after, drop, nth = 0) => written(text, dropOp(text, value, after, drop, nth));

// 10.1 Written: the elements' bytes alone gone, with the words changed; the judge's (judgeDropped) on each.
{
  // A bold the reader emptied: its tags gone with it (the plan's acceptance, 1).
  assert.equal(dropped(PLANS, "五万", ["适合团队，预算", "", "元。"], [0], 1), PLANS.replace("预算<strong>五万</strong>元", "预算元"));
  // A link with its address (a reference in it) and a class.
  const linked = '<p>详见<a href="https://x.example/?a=1&amp;b=2" class="k">使用说明</a>第三节。</p>';
  assert.equal(dropped(linked, "详见", ["详见", "", "第三节。"], [0]), "<p>详见第三节。</p>");
  // A <code> with its attributes and references inside it (&nbsp;, &amp;: gone with it, no `entity`), a word outside changed too.
  const code = '<p>运行 <code class="cmd" style="padding: 2px 4px; background: #eee">npm&nbsp;run &amp;&amp; x</code> 即可</p>';
  assert.equal(dropped(code, "运行 ", ["执行 ", "", " 即可"], [0]), "<p>执行  即可</p>");
  // A <br> the browser took out: the lines joined, a space typed where it was.
  const broken = "<p>line one<br>line two<br>\nline three</p>";
  assert.equal(dropped(broken, "line one", ["line one", "line two", "\nline three"], [0]), "<p>line oneline two<br>\nline three</p>");
  assert.equal(dropped(broken, "line one", ["line one ", "line two", "\nline three"], [0]), "<p>line one line two<br>\nline three</p>");
  assert.equal(dropped(broken, "line one", ["line one", "line two", "\nline three"], [1]), "<p>line one<br>line two\nline three</p>");
  // A link with bold in it, emptied: the link named (the outer), both gone.
  const nested = '<p>see <a href="#x" class="k"><strong>bold link</strong></a>.</p>';
  assert.equal(dropped(nested, "see ", ["see ", "", "."], [0]), "<p>see .</p>");
  // The inner alone: the link stays, empty (the host's to name the outer).
  assert.equal(dropped(nested, "see ", ["see ", "", "."], [1]), '<p>see <a href="#x" class="k"></a>.</p>');
  // Several in one write; a text emptied beside them goes as before, its element (not dropped) stays.
  const several = "<p>a<b>b</b>c<i>d</i>e<br>f<em>g</em></p>";
  assert.equal(dropped(several, "a", ["a", "", "c", "", "e", "f", ""], [0, 1, 2]), "<p>acef<em></em></p>");
  // Words put at the end of a text right before an element dropped (one place, the insertion first), and at the start after it.
  assert.equal(dropped("<p>foo<b>bar</b>baz</p>", "foo", ["foo!", "", "?baz"], [0]), "<p>foo!?baz</p>");
  // A span with a margin (the plan's sample 15): gone, its room with it. A tag in capitals, a ">" in a quoted value.
  assert.equal(dropped('<p>前<span style="margin-left: 6px">中</span>后</p>', "前", ["前", "", "后"], [0]), "<p>前后</p>");
  assert.equal(dropped('<p>x<B title="a>b">y</B>z</p>', "x", ["x", "", "z"], [0]), "<p>xz</p>");
  // The whole paragraph emptied: its container stays.
  assert.equal(dropped("<div><p><b>only</b></p></div>", "only", [""], [0]), "<div><p></p></div>");
  // A link emptied with an icon in it: the icon goes with the link (the outer named, which held words). A literal < in the words
  // dropped, a < in an attribute's value: no token of anything else's (hi-put's review).
  assert.equal(dropped('<p>a<a href="#">x<i class="icon"></i></a>c</p>', "a", ["a", "", "c"], [0]), "<p>ac</p>");
  assert.equal(dropped("<p>a<b>1 &lt; 2 < 3</b>c</p>", "a", ["a", "", "c"], [0]), "<p>ac</p>");
  assert.equal(dropped('<p>a<b title="<i>">x</b>c</p>', "a", ["a", "", "c"], [0]), "<p>ac</p>");
  // A <br> in a <b> dropped alone: the <b> stays, empty (the host's: the <b> held no words, never dropped itself).
  assert.equal(dropped("<p>a<b><br></b>c</p>", "a", ["a", "c"], [1]), "<p>a<b></b>c</p>");
  // A <table>'s foster child followed by a foster text: its own bytes, written; the tree's check the judge of it (the text stays
  // before the table, as it was read). One the table's start tag comes right after is refused (10.2).
  assert.equal(dropped("<div><table><b>y</b>z<tr><td>q</td></tr></table></div>", "z", ["", "z"], [0]), "<div><table>z<tr><td>q</td></tr></table></div>");
  // A CRLF file: a new line CRLF, the rest as it was. A byte-order mark kept.
  const crlf = "<!DOCTYPE html>\r\n<p>第一行，<strong>粗体</strong>\r\n第二行。</p>\r\n";
  assert.equal(dropped(crlf, "第一行，", ["第一行，", "", "\n第二行，\n第三行。"], [0]), "<!DOCTYPE html>\r\n<p>第一行，\r\n第二行，\r\n第三行。</p>\r\n");
  const marked = '﻿<!DOCTYPE html>\n<p>甲<em class="x">乙</em>丙</p>\n';
  assert.equal(dropped(marked, "甲", ["甲", "", "丙"], [0]), "﻿<!DOCTYPE html>\n<p>甲丙</p>\n");
  // None dropped (an empty list): the plan of no drop, byte for byte; a paragraph's write without it as it was (section 9).
  const op = paragraphOp(paragraphAt(PLANS, "元。"), ["适合团队，预算", "六万", "元。"]);
  assert.deepEqual(plan(PLANS, { ...op, drop: [] }), plan(PLANS, op));
  // Through planEdit (the adapter's reading of a source), as the DocumentService asks it.
  const viaSource = await planEdit({ source: memorySource(Buffer.from(linked)), settled: true }, dropOp(linked, "详见", ["详见", "", "第三节。"], [0]));
  assert.equal(applyTextPlan(linked, viaSource), "<p>详见第三节。</p>");
  // The judge (judgeDropped) sees what a drop must not do: a byte more gone, the element's tags left, words not asked, outside it.
  const small = "<p>foo <b>bar</b> baz</p>";
  const smallOp = dropOp(small, "foo ", ["foo ", "", " baz"], [0]);
  const judged = (after) => judgeWritten(Buffer.from(small), smallOp, Buffer.from(after));
  assert.equal(judged("<p>foo  baz</p>").outcome, "correct");
  for (const [after, why] of [["<p>foo baz</p>", "a byte more gone"], ["<p>foo <b></b> baz</p>", "its tags left"], ["<p>fo  baz</p>", "words not asked"], ["<div>foo  baz</div>", "outside it"], ["<p>foo <i>x</i> baz</p>", "markup put"]]) {
    assert.equal(judged(after).outcome, "corrupt", why);
  }
}

// 10.2 Refused, nothing written (the judge's word: refused): every way a drop is not one of these elements emptied.
{
  const refusedAs = (text, op, reason, unit) => {
    const made = plan(text, op);
    assert.equal(made.refused?.[0]?.reason, reason, `${reason}: ${JSON.stringify(op).slice(0, 200)} -> ${JSON.stringify(made).slice(0, 200)}`);
    if (unit !== undefined) assert.equal(made.refused[0].unit, unit);
    assert.equal(judgePlan(Buffer.from(text), op, made).outcome, "refused");
  };
  const page = "<p>a<b>b</b>c</p><p>x<i>y</i></p>";
  const found = paragraphAt(page, "a");
  // Words still in it: refused of that text.
  refusedAs(page, { ...paragraphOp(found, ["a", "b!", "c"]), drop: [0] }, "structure", found.ordinal + 1);
  // Past its elements (the next paragraph's <i>, a block after it: none of this paragraph's).
  refusedAs(page, { ...paragraphOp(found, ["a", "", "c"]), drop: [1] }, "structure", found.ordinal);
  // Of no shape: twice, out of order, not whole numbers, too many, past the most places, not a list.
  for (const drop of [[0, 0], [1, 0], ["0"], [0.5], [-1], [PARAGRAPH_NODES_MOST], Array.from({ length: PARAGRAPH_NODES_MOST + 1 }, (_, index) => index), {}, "0", null]) {
    refusedAs(page, { ...paragraphOp(found, ["a", "", "c"]), drop }, "operation");
  }
  const holed = [0, 1];
  delete holed[1];
  refusedAs(page, { ...paragraphOp(found, ["a", "", "c"]), drop: holed }, "operation");
  // The outer and the inner both named.
  const nested = '<p>x<a href="#"><b>y</b></a>z</p>';
  refusedAs(nested, dropOp(nested, "x", ["x", "", "z"], [0, 1]), "structure");
  // Tags the parser made, or not where its tree has them: an end tag left out, a <br> of a </br>, a bold made again in the next
  // paragraph (its start tag the first one's), a <table>'s foster child (its tags inside the table's).
  refusedAs("<p>a<b>b</p>", dropOp("<p>a<b>b</p>", "a", ["a", ""], [0]), "structure");
  refusedAs("<p>a</br>b</p>", dropOp("<p>a</br>b</p>", "a", ["a", "b"], [0]), "structure");
  const remade = "<p><b>bold<p>more</b> after</p>";
  refusedAs(remade, dropOp(remade, "more", ["", " after"], [0]), "structure");
  const fostered = "<table><b>x</b><tr><td>c</td></tr></table>";
  refusedAs(fostered, dropOp(fostered, "x", [""], [0]), "structure");
  const fosteredAfter = "<div>w<table><b>y</b><tr><td>q</td></tr></table></div>";
  refusedAs(fosteredAfter, dropOp(fosteredAfter, "w", ["w", ""], [0]), "structure");
  // A token in it that is none of its own (hi-put's review): a stray </form> in a <b> is the form's end tag to parse5 and the end
  // of the form element pointer to Chrome (the <input> after the form is owned by none; written without it, by the form, which
  // the tree's check never sees); one the parser ignores where the form is not in scope (a cell's) still sets the pointer to
  // none; a </sarcasm> the parser drops.
  const strayForm = '<div><form id="f"><p>a<b></form>x</b>c</p></div><input name="q">';
  refusedAs(strayForm, dropOp(strayForm, "a", ["a", "", "c"], [0]), "structure", paragraphAt(strayForm, "a").ordinal);
  const strayCell = '<div><form id="f"><table><tr><td>a<b></form>x</b>c</td></tr></table></div><input name="q">';
  refusedAs(strayCell, dropOp(strayCell, "a", ["a", "", "c"], [0]), "structure");
  const stray = "<p>a<b></sarcasm>x</b>c</p>";
  refusedAs(stray, dropOp(stray, "a", ["a", "", "c"], [0]), "structure");
  // The texts the parser joined across one (yx, its bytes y</form>x): the paragraph does not edit (`markup`), never dropped.
  const strayJoined = '<div><form id="f"><p>a<b>y</form>x</b>c</p></div><input name="q">';
  refusedAs(strayJoined, dropOp(strayJoined, "a", ["a", "", "c"], [0]), "markup");
  // One that held no words (hi-put's review): an anchor's target, an icon, an empty styled <span>, a <b> of a <br> alone, with
  // no word changed (the host's to send no such drop: the reader emptied nothing there); a link's icon alone, its words kept.
  const anchor = '<p>See <a href="#sec2">below</a>.</p><p>Part two<a id="sec2"></a> starts here, <b>bold</b> words.</p>';
  refusedAs(anchor, dropOp(anchor, "Part two", ["Part two", " starts here, ", "bold", " words."], [0]), "structure");
  const icon = '<p>Click <i class="fa fa-star"></i> to star, <b>then</b> save.</p>';
  refusedAs(icon, dropOp(icon, "Click ", ["Click ", " to star, ", "then", " save."], [0]), "structure");
  const dot = '<p>Status: <span class="dot" style="display:inline-block;width:8px"></span> down</p>';
  refusedAs(dot, dropOp(dot, "Status: ", ["Status: ", " down"], [0]), "structure");
  refusedAs("<p>a<b><br></b>c</p>", dropOp("<p>a<b><br></b>c</p>", "a", ["a", "c"], [0]), "structure");
  const linkIcon = '<p>a<a href="#">x<i class="icon"></i></a>c</p>';
  refusedAs(linkIcon, dropOp(linkIcon, "a", ["a", "x", "c"], [1]), "structure");
  // A paragraph that does not edit whole (a text of it the parser joined across an end tag it dropped): its reason, of that text.
  const joined = "<p>a<b>b</b>c</span>d</p>";
  refusedAs(joined, dropOp(joined, "a", ["a", "", "cd"], [0]), "markup", 2);
  // The page's own reason.
  const gbk = '<meta charset="gbk"><p>a<b>b</b>c</p>';
  refusedAs(gbk, dropOp(gbk, "a", ["a", "", "c"], [0]), "charset");
  // Written, the page reads otherwise: a <pre>'s first newline after a bold dropped (the parser takes it out); a bare & and the
  // words after the bold made a reference.
  refusedAs("<pre><b>x</b>\nfoo</pre>", dropOp("<pre><b>x</b>\nfoo</pre>", "x", ["", "\nfoo"], [0]), "verify", null);
  refusedAs("<p>R&<b>x</b>amp;</p>", dropOp("<p>R&<b>x</b>amp;</p>", "R&", ["R&", "", "amp;"], [0]), "verify", null);
  // A change outside the elements dropped that touches a reference the file has: refused as before.
  const refs = "<p>Tom&nbsp;Jerry<b>x</b></p>";
  refusedAs(refs, dropOp(refs, "Tom Jerry", ["Tom Jerry", ""], [0]), "entity", 0);
}

// 10.3 What the page shows once written, and the file read again (../shared/web-run.mjs runWritten: a retext's `written`, and
// the signature of the paragraph the next target finds).
{
  assert.deepEqual(runWritten([0, ["b", 1], 2], ["foo ", "", " baz"], [0]), { kept: [0, 2], structure: [0, 1], signature: "##", joined: "#" });
  assert.deepEqual(runWritten([0, ["a", ["b", 1]], 2], ["x", "", "z"], [1]), { kept: [0, 2], structure: [0, ["a"], 1], signature: "#<a></a>#", joined: "#<a></a>#" });
  assert.deepEqual(runWritten([0, ["br"], 1], ["a", "b"], [0]).signature, "##");
  assert.deepEqual(runWritten([0, ["b", 1], 2, ["i", 3]], ["a", "", "c", ""], [0]), { kept: [0, 2], structure: [0, 1, ["i"]], signature: "##<i></i>", joined: "#<i></i>" });
  assert.deepEqual(runWritten([0, ["b", 1], 2], ["a", "b", "c"]), { kept: [0, 1, 2], structure: [0, ["b", 1], 2], signature: "#<b>#</b>#", joined: "#<b>#</b>#" }, "none dropped: as it was");
  for (const [after, drop, why] of [[["a", "b", "c"], [0], "words still in it"], [["a", "", "c"], [1], "past its elements"], [["a", "", "c"], [1, 0], "out of order"], [["a", "", "c"], [0, 0], "twice"], [["a", "", "c"], ["0"], "not a number"]]) {
    assert.equal(runWritten([0, ["b", 1], 2], after, drop), null, why);
  }
  assert.equal(runWritten([0, ["a", ["b", 1]], 2], ["x", "", "z"], [0, 1]), null, "the outer and the inner");
  assert.equal(runWritten("x", [], []), null, "no structure");
  // One that held no words, but a <br> (put.mjs's rule, hi-put's review): an anchor's target, an icon, a <b> of a <br> alone.
  assert.equal(runWritten([0, ["a"], 1, ["b", 2], 3], ["x", "y", "z", "w"], [0]), null, "an anchor's target");
  assert.equal(runWritten([0, ["b", ["br"]], 1], ["a", "c"], [0]), null, "a <b> of a <br> alone");
  assert.deepEqual(runWritten([0, ["b", ["br"]], 1], ["a", "c"], [1]), { kept: [0, 1], structure: [0, ["b"], 1], signature: "#<b></b>#", joined: "#<b></b>#" }, "its <br> alone");
  assert.deepEqual(runWritten([0, ["a", 1, ["i"]], 2], ["a", "", "c"], [0]), { kept: [0, 2], structure: [0, 1], signature: "##", joined: "#" }, "a link emptied with its icon");
  // The file written, read again: its paragraph `joined`, its words those side by side made one.
  const page = "<p>foo <b>bar</b> baz<i>qux</i></p>";
  const found = paragraphAt(page, "foo ");
  const after = ["fooo ", "", " baz", "quux"];
  const now = dropped(page, "foo ", after, [0]);
  const again = paragraphOf(readPage(now), found.ordinal);
  assert.deepEqual([again.signature, again.texts.map((each) => each.words)], [runWritten(found.structure, after, [0]).joined, ["fooo  baz", "quux"]]);
}

// 10.4 At random (random paragraphs of words, bold, links and line breaks; random elements of them emptied and dropped, other words
// changed; what is written judged apart from the planner by judgeDropped, its paragraph read again runWritten's `joined`).
{
  const cases = Number(process.env.GALLERY_DROP_CASES ?? 150);
  const seed = Number(process.env.GALLERY_DROP_SEED ?? 1217);
  const random = rngOf(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const WORDS = ["预算", "五万", "元。", "Tom", "alpha", "文档", "beta ", " ", "\n", "  ", "&amp;", "&nbsp;", "&lt;", "&#169;", "&copy;", "&not", "AT&T", "1 < 2", "😀", "a&b", "x"];
  const ATTRIBUTES = ["", ' class="k"', " class=k", ' href="https://e.example/?a=1&amp;b=2"', " title='t>u'", ' style="margin-left: 6px"'];
  const OUTSIDE = ['<img src="p.png">', "<!-- c -->", "<small>s</small>"];
  const PUT = ["六", "x", " ", "\n", "&", "&amp;", "<", ";", "in", "&notin", "；", ""];
  const wordsOf = () => Array.from({ length: 1 + Math.floor(random() * 2) }, () => pick(WORDS)).join("");
  const inline = (depth) => Array.from({ length: 1 + Math.floor(random() * 4) }, () => {
    const roll = random();
    if (roll < 0.35 || depth > 2) return wordsOf();
    if (roll < 0.5) return "<br>";
    if (roll < 0.55) return pick(OUTSIDE);
    const tag = pick(INLINE_TAGS.filter((each) => each !== "br" && (depth === 0 || each !== "a")));
    return `<${tag}${pick(ATTRIBUTES)}>${inline(depth + 1)}</${tag}>`;
  }).join("");
  const block = () => {
    const roll = random();
    if (roll < 0.45) return `<p>${inline(0)}</p>`;
    if (roll < 0.6) return `<ul><li>${inline(0)}</li></ul>`;
    if (roll < 0.72) return `<table><tr><td>${inline(0)}</td></tr></table>`;
    if (roll < 0.82) return `<h2>${inline(0)}</h2>`;
    if (roll < 0.9) return `<pre>\n${inline(0)}</pre>`;
    return `<div>${inline(0)}<p>${inline(0)}</p></div>`;
  };
  // The elements of a structure in document order: each one's tag, its outer element's place and its texts.
  const elementsOf = (structure) => {
    const out = [];
    const walk = (items, outer) => {
      for (const item of items) {
        if (typeof item === "number") {
          for (let at = outer; at >= 0; at = out[at].outer) out[at].texts.push(item);
          continue;
        }
        walk(item.slice(1), out.push({ tag: item[0], outer, texts: [] }) - 1);
      }
    };
    walk(structure, -1);
    return out;
  };
  // The words of a written paragraph's texts (runWritten's), those side by side made one.
  const joinedWords = (shown, after) => {
    const out = [];
    let side = false;
    const walk = (items) => {
      for (const item of items) {
        if (typeof item === "number") {
          const words = after[shown.kept[item]];
          if (side) out[out.length - 1] += words;
          else out.push(words);
          side = true;
          continue;
        }
        side = false;
        walk(item.slice(1));
        side = false;
      }
    };
    walk(shown.structure);
    return out;
  };
  const changed = (value) => {
    const a = Math.floor(random() * (value.length + 1));
    const b = Math.min(value.length, a + Math.floor(random() * 3));
    const put = value.slice(0, a) + pick(PUT) + value.slice(b);
    return put.isWellFormed() ? put : value;
  };
  const tally = { tried: 0, written: 0, refused: {}, dropped: 0, pages: 0 };
  for (let made = 0; tally.tried < cases && made < cases * 6; made++) {
    const eol = pick(["\n", "\n", "\r\n"]);
    const page = `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>T</title></head><body>\n${Array.from({ length: 2 + Math.floor(random() * 3) }, block).join("\n")}\n</body></html>\n`.replace(/\n/g, eol);
    const read = readPage(page);
    if (!read.ok || read.page) continue;
    tally.pages += 1;
    const firsts = new Set();
    for (let tries = 0; tries < 4 && tally.tried < cases; tries++) {
      const found = paragraphOf(read, Math.floor(random() * read.texts.length));
      if (!found.whole || !found.editable || firsts.has(found.ordinal)) continue;
      const elements = elementsOf(found.structure);
      if (!elements.length) continue;
      firsts.add(found.ordinal);
      // Some elements dropped (an outer one alone), at least one, each one that held words or a <br> (one of none is refused:
      // 10.2); their texts emptied; other words changed or not.
      const droppable = elements.map((_, place) => place).filter((place) => elements[place].tag === "br" || elements[place].texts.length);
      if (!droppable.length) continue;
      const chosen = new Set(droppable.filter(() => random() < 0.35));
      if (!chosen.size) chosen.add(pick(droppable));
      const drop = [...chosen].filter((place) => {
        for (let at = elements[place].outer; at >= 0; at = elements[at].outer) if (chosen.has(at)) return false;
        return true;
      }).sort((a, b) => a - b);
      const emptied = new Set(drop.flatMap((place) => elements[place].texts));
      const after = found.texts.map((each, index) => (emptied.has(index) ? "" : random() < 0.4 ? changed(each.words) : each.words));
      const op = { ...paragraphOp(found, after), drop };
      const planned = planTextEdit(page, op, settled);
      tally.tried += 1;
      const verdict = judgePlan(Buffer.from(page), op, planned);
      assert.notEqual(verdict.outcome, "corrupt", `seed ${seed}, page ${made}: ${verdict.why}\n${JSON.stringify(page)}\n${JSON.stringify(op)}`);
      if (planned.refused) {
        const { reason } = planned.refused[0];
        assert.ok(["entity", "verify", "text"].includes(reason), `a refusal of the words alone: ${reason}\n${JSON.stringify(page)}\n${JSON.stringify(op)}`);
        tally.refused[reason] = (tally.refused[reason] ?? 0) + 1;
        continue;
      }
      tally.written += 1;
      tally.dropped += drop.length;
      const shown = runWritten(found.structure, after, drop);
      if (!shown.kept.length) continue;
      const again = paragraphOf(readPage(applyTextPlan(page, planned)), found.ordinal);
      assert.deepEqual([again.signature, again.texts.map((each) => each.words)], [shown.joined, joinedWords(shown, after)], `the paragraph read again\n${JSON.stringify(page)}\n${JSON.stringify(op)}`);
    }
  }
  assert.ok(tally.tried >= cases * 0.9, `enough drops tried: ${JSON.stringify(tally)}`);
  assert.ok(tally.written >= tally.tried * 0.5, `enough written: ${JSON.stringify(tally)}`);
  console.log(`web-html put: ${tally.tried} drops at random (seed ${seed}), ${tally.written} written (${tally.dropped} elements), refused ${JSON.stringify(tally.refused)}, ${tally.pages} pages`);
}

// 10.5 Stray tags at random (hi-put's review: a stray </form> in a dropped <b> is the form's end tag, and its going makes a control
// after the form the form's): paragraphs whose inline elements hold end tags of nothing open, a doctype, a </form> of a form
// left open, each element dropped in turn with its texts emptied; judged by judgeDropped, which finds corrupt any drop whose
// bytes hold a tag of an element not in it, a byte none of its own tokens cover, or a token inside a text of it, and one of an
// element that held no words (GALLERY_STRAY_CASES pages, default 300; GALLERY_STRAY_SEED, default 77).
{
  const pages = Number(process.env.GALLERY_STRAY_CASES ?? 300);
  const seed = Number(process.env.GALLERY_STRAY_SEED ?? 77);
  const random = rngOf(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const STRAYS = ["</form>", "</div>", "</span>", "</i>", "<!DOCTYPE html>", "</body>", "</html>", "</td>", "</li>", "</sarcasm>", "</a>", "</table>", "</template>", "</>"];
  const TAGS = ["b", "i", "span", "code", "a", "em", "strong", "u"];
  const word = () => pick(["x", "y", "预算", "AT&amp;T", " ", "z z", "1 < 2"]);
  const inline = (depth) => Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
    const roll = random();
    if (roll < 0.35 || depth > 2) return word();
    if (roll < 0.45) return "<br>";
    if (roll < 0.6) return pick(STRAYS);
    const tag = pick(TAGS.filter((each) => depth === 0 || each !== "a"));
    return `<${tag}>${inline(depth + 1)}</${tag}>`;
  }).join("");
  const containers = [
    (inner) => `<div><form id="f"><p>${inner}</p></div><input name="q">`,
    (inner) => `<div><form id="f"><table><tr><td>${inner}</td></tr></table></div><input name="q">`,
    (inner) => `<p>${inner}</p>`,
    (inner) => `<ul><li>${inner}</li></ul>`,
    (inner) => `<div>${inner}<table><tr><td>t</td></tr></table></div>`,
  ];
  const tally = { pages: 0, tried: 0, written: 0, refused: {} };
  for (let made = 0; made < pages; made++) {
    const page = `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>T</title></head><body>\n${pick(containers)(inline(0))}\n</body></html>\n`;
    const read = readPage(page);
    if (!read.ok) continue;
    tally.pages += 1;
    const firsts = new Set();
    for (const entry of read.texts) {
      const found = paragraphOf(read, entry.ordinal);
      if (!found?.whole || firsts.has(found.ordinal)) continue;
      firsts.add(found.ordinal);
      const elements = [];
      const walk = (items, outer) => {
        for (const item of items) {
          if (typeof item === "number") {
            for (let at = outer; at >= 0; at = elements[at].outer) elements[at].texts.push(item);
            continue;
          }
          walk(item.slice(1), elements.push({ outer, texts: [] }) - 1);
        }
      };
      walk(found.structure, -1);
      for (const [place, element] of elements.entries()) {
        const before = found.texts.map((each) => each.words);
        const op = { ...paragraphOp(found, before.map((words, index) => (element.texts.includes(index) ? "" : words))), drop: [place] };
        const planned = planTextEdit(page, op, settled);
        tally.tried += 1;
        const verdict = judgePlan(Buffer.from(page), op, planned);
        assert.notEqual(verdict.outcome, "corrupt", `seed ${seed}, page ${made}: ${verdict.why}\n${JSON.stringify(page)}\n${JSON.stringify(op)}`);
        if (planned.refused) tally.refused[planned.refused[0].reason] = (tally.refused[planned.refused[0].reason] ?? 0) + 1;
        else tally.written += 1;
      }
    }
  }
  assert.ok(tally.written >= tally.tried * 0.4 && tally.refused.structure > 0, `enough written, and strays refused: ${JSON.stringify(tally)}`);
  console.log(`web-html put: ${tally.tried} drops among stray tags at random (seed ${seed}), ${tally.written} written, refused ${JSON.stringify(tally.refused)}, ${tally.pages} pages`);
}

console.log("web-html put: ok");

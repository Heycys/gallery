import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Parser, defaultTreeAdapter, parse, parseFragment, serialize } from "parse5";
import { guardedFragment, guardedParse } from "../../src/shared/guarded-parse.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { HTML_DEEPEST, sanitizeHtml } from "../../src/formats/markdown/sanitize.mjs";
import { sanitizeHtml as before } from "../fixtures/markdown/sanitize-before.mjs";

// The Markdown view's sanitizer made linear (md-fix-html, 2026-12-12; docs/folders.md "The safe preview"): parse5's fragment
// handed over all at once (src/shared/guarded-parse.mjs guardedFragment and its parser's _adoptNodes, never one at a time) and the
// safe HTML built by a loop over a stack of its own. The same safety as before, held piece for piece: the old sanitizer as main
// had it (tests/fixtures/markdown/sanitize-before.mjs) and the new give the same { html, words, shows } for a list of fixed
// samples (misnested tags, tables, SVG, scripts, entities, addresses not let through, the <div> context, words) in every
// combination of options, and for random inputs of a fixed seed. And parse5's own shape, which guardedFragment reads where
// parse5's parseFragment does: pinned to 8.0.1, its tree the same as parseFragment's node for node, or an error said aloud.
// The bounds themselves (a block nested too deep, too costly) are tests/unit/markdown-deep-html.mjs's.

// ---------- parse5: pinned, and read where its own parseFragment reads it ----------
{
  const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, "package.json"), "utf8"));
  const pinned = manifest.dependencies?.parse5 ?? manifest.devDependencies?.parse5; // a devDependency: the release bundles it (release-build.mjs)
  assert.equal(pinned, "8.0.1", "package.json pins parse5 (guardedFragment reads its fragment parser where parseFragment does)");
  const installed = JSON.parse(fs.readFileSync(path.join(projectRoot, "node_modules", "parse5", "package.json"), "utf8")).version;
  assert.equal(installed, "8.0.1", "the parse5 installed is the one pinned");
  assert.equal(typeof Parser.getFragmentParser, "function", "parse5's fragment parser");
  const probe = Parser.getFragmentParser(null, {});
  assert.equal(defaultTreeAdapter.getTagName(defaultTreeAdapter.getFirstChild(probe.document)), "html", "its document's first child the root it parses into");
  assert.equal(typeof probe.tokenizer?.write, "function", "its tokenizer written to");
  assert.equal(typeof Parser.prototype._adoptNodes, "function", "parse5 moves a node's children by _adoptNodes (guarded-parse.mjs moves them all at once)");
  assert.equal(typeof Parser.prototype.getFragment, "function", "its getFragment");

  // The same tree as parseFragment's, every node and every location.
  const DIV = defaultTreeAdapter.createElement("div", "http://www.w3.org/1999/xhtml", []);
  const located = (node, out = []) => {
    if (node.sourceCodeLocation) out.push([node.nodeName, node.sourceCodeLocation.startOffset, node.sourceCodeLocation.endOffset]);
    for (const child of node.childNodes ?? []) located(child, out);
    return out;
  };
  // The adoption agency's among them (a formatting element closed over a block: the block's children given to the formatting
  // element made again, guarded-parse.mjs's _adoptNodes all at once), of many children too.
  const misnested = ["<b><div>" + "<!---->x<i>y</i>".repeat(50) + "</b>z", "<a><p>1<div>2<a>3</a>4</div></p>", "<b><i><u><div>a<p>b</p>c</b>d</i>e</u>", "<p><b><div>x</div>y</b>z", "<table><b><tr><td>a</b>b",
    "<b><div>" + "<br>w<!---->".repeat(300) + "</b>after", "<font><p>" + "<span>s</span>".repeat(200) + "</font>t"];
  const samples = ["<p>a<p>b", "<b><i>c</b>d</i>", "<table>x<tr><td>1</table>", "<svg><g><path/></g></svg>", "<!-- c --><a href=x>y", "", "words alone", "<tr><td>a", "<select><option>o</select>", "<p>" + "<span>w</span>".repeat(500), ...misnested];
  for (const sample of samples) {
    for (const context of [DIV, null]) {
      for (const sourceCodeLocationInfo of [false, true]) {
        const mine = guardedFragment(context, sample, { sourceCodeLocationInfo }).fragment;
        const theirs = parseFragment(context, sample, { sourceCodeLocationInfo });
        assert.equal(serialize(mine), serialize(theirs), `${sample}: the same tree`);
        assert.deepEqual(located(mine), located(theirs), `${sample}: the same locations`);
        assert.ok(mine.childNodes.every((child) => child.parentNode === mine), `${sample}: each top node the fragment's`);
      }
    }
  }
  // A whole page too (guardedParse: the web page's projection, an .html's identity), the same tree as parse5's parse.
  const parents = (node) => (node.childNodes ?? []).every((child) => child.parentNode === node && parents(child));
  for (const sample of misnested) {
    for (const sourceCodeLocationInfo of [false, true]) {
      const page = `<!doctype html><html><head><title>t</title></head><body>${sample}</body></html>`;
      const mine = guardedParse(page, { sourceCodeLocationInfo }).document;
      const theirs = parse(page, { sourceCodeLocationInfo });
      assert.equal(serialize(mine), serialize(theirs), `${sample}: the same page`);
      assert.deepEqual(located(mine), located(theirs), `${sample}: the same locations in the page`);
      assert.ok(parents(mine), `${sample}: each node its parent's`);
    }
  }
}

// ---------- the adoption agency in time: a block's children given all at once ----------
// md-fix-html's review (2026-12-12): parse5 gives a block's children to the formatting element made again one at a time, the
// first each time, and the adapter looked each up from the end: comments, <br>s, short paragraphs counted by no bound, 1.1 MB
// were 37 s (42 s, and 13.6 s for the old sanitizer's getFragment), a page's 560 KB 13.8 s. 2 MB now within a second (best
// of three, a busy machine), the fragment, the Markdown block's sanitizer and a whole page alike; the square would be minutes.
{
  const DIV = defaultTreeAdapter.createElement("div", "http://www.w3.org/1999/xhtml", []);
  const within = (label, run) => {
    let best = Infinity;
    for (let tries = 0; tries < 3; tries++) {
      const started = performance.now();
      run();
      best = Math.min(best, performance.now() - started);
      if (best < 1000 || best >= 10_000) break; // within, or far past it (the square: said at once, not tried again)
    }
    assert.ok(best < 1000, `${label}: ${Math.round(best)} ms`);
  };
  for (const [label, children] of [["comments", "<!---->".repeat(290_000)], ["<br>s", "<br>".repeat(500_000)], ["paragraphs", "<p>w</p>".repeat(250_000)]]) {
    const block = `<b><div>${children}</b></div>`;
    assert.ok(block.length >= 2_000_000, label);
    within(`2 MB of ${label} under a <b> closed too soon: guardedFragment`, () => {
      const parsed = guardedFragment(DIV, block, {}, { depth: HTML_DEEPEST, elements: 1_000_000 });
      assert.equal(parsed.reason, undefined);
    });
    within(`the same, the Markdown block's sanitizer`, () => sanitizeHtml(block, { words: true }));
    within(`the same in a page: guardedParse`, () => assert.ok(guardedParse(`<body>${block}</body>`).document));
  }
}

// ---------- the old sanitizer and the new: the same, piece for piece ----------
const OPTIONS = [{}, { words: true }, { inline: true }, { inline: true, links: false }, { words: true, links: false }];
const same = (html, label = html.slice(0, 60)) => {
  for (const options of OPTIONS) assert.deepEqual(sanitizeHtml(html, options), before(html, options), `${label} ${JSON.stringify(options)}`);
};
let compared = 0;
const FIXED = [
  // Misnested, unclosed, stray.
  "<b><i>test</b> end</i>", "<a><a>x</a>y</a>", "<p>a<div>b</p>c</div>", "<p>x<p>y</p>", "</p>", "</br>", "<b>1<p>2</b>3</p>", "<em><strong>a</em>b</strong>",
  "<p><b>x<p>y<p>z", "<ul><li>a<li>b<ul><li>c</ul></ul>", "<h1>a<h2>b</h1>", "<details><summary>s</summary>body<details><summary>t</summary>inner</details></details>",
  // Tables, inside and out of one.
  "<table>foster<tr><td>&amp;</td></tr></table>", "<table><caption>c</caption><tr><td>1</td></tr></table>", "<tr> is a row; it holds <td> cells.", "<col> sets a column; more words",
  "<td>cell</td> after", "<table><td>a<td>b<tr><th colspan=2 rowspan='3' align=center>h</table>", "<table><tr><td><table><tr><td>inner</td></tr></table></td></tr></table>",
  // What runs, and SVG.
  "<script>a</script>", "<svg><script>alert(1)</script></svg>", "<svg onload=x><a href=javascript:y><text>t</text></a></svg>", "<math><mi>x</mi></math>", "<template><p>a</p></template>",
  "<iframe src=x></iframe>after", "<style>p{}</style><p>p</p>", "<noscript><p>n</p></noscript>", "<object><embed src=x></object>", "<form><input value=v><button>b</button></form>",
  "<scr<script>ipt>alert(1)</script>", "<img onerror=bad src=\"https://example.com\">", "<img src=\"data:image/png;base64,AAAA\">", "<img src=x.png alt='a \"b\"' width=40 height=50%>",
  // Addresses and attributes.
  "<a href=\"javascript:alert(1)\">a</a>", "<a href=\"java\tscript:x\">a</a>", "<a href=\" https://x.y/ \">a</a>", "<a href=\"mailto:a@b\">m</a>", "<a href=\"#top\" title=t>t</a>",
  "<a href=\"vbscript:x\">v</a>", "<a href=\"//evil.example\">p</a>", "<img src=\"javascript:x\">", "<p align=justify width=10px>x</p>", "<p align=\"evil\" width=\"1e9\">x</p>", "<td rowspan=9999>r</td>",
  // Entities, CR and LF, spaces, pre.
  "<div>abc\r\n &amp; a</div>", "&lt;b&gt; &amp;amp; &nbsp; &#x41; &#65; &unknown; & alone", "<pre> a \n  b </pre>", "<pre>\n\nlead</pre>", "<p>  spaced  </p>", "\n\n<p>\r\n</p>\r\n",
  "<kbd>Ctrl</kbd>+<del>d</del><s>s</s><sub>1</sub><sup>2</sup><code>c</code>", "<span title=x>t</span><span>plain</span>", "<center>c</center><font color=red>f</font>",
  // Words to be edited where they show.
  "<p>one</p><p>two <b>three</b> four</p>", "<div>\n  <p>indented</p>\n</div>", "<p>a<br>b<br/>c</p>", "<!-- note --><p>after</p>", "<p>中文的字 &amp; 标点。</p>",
  "", "   ", "plain words", "<p></p>", "<hr><hr/>", "<br>",
];
for (const html of FIXED) {
  same(html);
  compared++;
}

// Random inputs of a fixed seed: tags of every kind (kept, dropped, table parts, formats, void, unknown), attributes of every
// address, words, entities and line endings, closed or not, in any order.
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const next = random(20261212);
const pick = (list) => list[Math.floor(next() * list.length)];
const TAGS = ["p", "div", "span", "a", "b", "i", "em", "strong", "s", "del", "kbd", "code", "sub", "sup", "br", "hr", "img", "pre", "ul", "ol", "li", "table", "thead", "tbody", "tr", "td", "th", "caption", "col",
  "details", "summary", "h1", "h3", "blockquote", "script", "style", "svg", "math", "template", "iframe", "form", "input", "button", "select", "option", "textarea", "title", "noscript", "font", "center", "u", "x-tag", "plaintext", "xmp"];
const ATTRS = [" href=\"https://a.example/x?y=1&z=2\"", " href=\"javascript:alert(1)\"", " href=\"rel/path.md\"", " href=#anchor", " href=\"data:text/html,x\"", " src=\"pic.png\"", " src=\"data:image/png;base64,AA\"",
  " src=\"https://p.example/a.png\"", " title='t \"q\" &amp;'", " alt=\"a<b\"", " width=40", " height=\"50%\"", " width=\"1e9\"", " align=center", " align=evil", " colspan=2", " rowspan=x", " onclick=\"x()\"", " style=\"color:red\"", " class=c", ""];
const WORDS = ["word", " ", "  two words  ", "中文", "&amp;", "&lt;", "&", "<", ">", "\"", "\n", "\r\n", "&nbsp;", "&#x1F600;", "\t", "<!-- c -->", "]]>", "&unknown;", "`x`", "*y*"];
function randomHtml(size) {
  let out = "";
  for (let at = 0; at < size; at++) {
    const roll = next();
    if (roll < 0.35) out += `<${pick(TAGS)}${next() < 0.4 ? pick(ATTRS) : ""}${next() < 0.15 ? pick(ATTRS) : ""}${next() < 0.05 ? "/" : ""}>`;
    else if (roll < 0.6) out += `</${pick(TAGS)}>`;
    else out += pick(WORDS);
  }
  return out;
}
const RANDOM = 12_000;
for (let index = 0; index < RANDOM; index++) {
  const html = randomHtml(1 + Math.floor(next() * 40));
  same(html, `random ${index}: ${JSON.stringify(html).slice(0, 80)}`);
  compared++;
}

// Large, side by side and nested within the bounds: the same as the old (which was quadratic in the side by side: these are
// small enough for it), and nested to the deepest read.
for (const [html, label] of [
  ["<p>word</p>".repeat(3000), "3,000 paragraphs side by side"],
  ["<span>w</span>".repeat(3000), "3,000 spans side by side"],
  ["<p>word</p>".repeat(1500) + "<span title=t>x</span>".repeat(1500), "both, with words"],
  ["<div>".repeat(HTML_DEEPEST - 1) + "deepest read" + "</div>".repeat(HTML_DEEPEST - 1), `${HTML_DEEPEST - 1} <div>s nested`],
  ["<table><tr><td>".repeat(60) + "cell" + "</td></tr></table>".repeat(60), "60 tables nested"],
  ["<b><div>" + "<!---->w<br>".repeat(2000) + "</b>after</div>", "a <b> closed over a block of 6,000 children"],
]) {
  same(html, label);
  compared++;
}
console.log(`markdown-sanitize: parse5 pinned and read where parseFragment reads it; ${compared} inputs (${FIXED.length} fixed, ${RANDOM} random, 6 large) × ${OPTIONS.length} options the same as before; 2 MB under a <b> closed too soon within a second.`);

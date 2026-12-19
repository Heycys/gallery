import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { parseFragment } from "parse5";
import { JSDOM } from "jsdom";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { colourOf, lookStyle, sanitizeHtml } from "../../src/formats/markdown/sanitize.mjs";
import { escapeAttribute } from "../../src/shared/escape.mjs";

// S12 of the Obsidian alignment (ob-inline-html; docs/folders.md "The safe preview", the audit's D16): a vault's inline HTML drawn
// as Obsidian 1.15.0's reading view draws it. On a vault's Markdown page alone (the view's `vaultPage`, sanitize.mjs `looks`) the
// preview of an atom amid words and of an HTML block keeps <small> <big> <var> <samp> <tt> <abbr> <q> <cite> (each marked
// doc-md-look), <u> <ins> <mark> as the view's formats, a <font color> as a span of its colour, and of every element's style its
// colour and fill alone, each a colour of a closed grammar written anew; nothing else of a style or a tag (no handler, no
// url(), expression(), var(), escape, position…) ever comes through, the words' ranges are the same as without, the view stays
// the editor's fixed point, the file is written as it was; outside a vault (and in a conversion's reading) the view is as before.

const VAULT = { obsidian: true, wikilinks: true, breaks: true };
const OBSIDIAN_SYNTAX = { wikilinks: true, breaks: true };
const options = (dialect = {}, extra = {}) => ({ doc: "abcd1234", name: "note.md", dialect, ...extra });
const mainOf = (text) => text.slice(text.indexOf("</header>") + 9, text.indexOf("</main>")).trim();
const bare = (html) => html.replace(/ data-block-id="[^"]*"/g, "").replace(/ data-md="[0-9a-f]{8}"/g, "");
const seal = (source) => hashOf(`test:${source}`);

// The four rules (3.4 of the local folders' plan) on `md`: the view returned.
function checked(md, dialect = VAULT, label = md.slice(0, 40)) {
  const first = view(md, options(dialect));
  assert.equal(view(md, options(dialect)).text, first.text, `${label}: the same twice`);
  assert.equal(shownSource(first.text).text, first.text, `${label}: the editor's fixed point`);
  const scanned = scan(first.text);
  assert.ok(scanned.units.every((unit) => unit.blockId), `${label}: an id on every unit`);
  assert.deepEqual(scanned.locks, [], `${label}: no text block locked`);
  assert.deepEqual(first.stats.imprecise, [], `${label}: every text node lines up with its source`);
  assert.equal(put(md, first, first.text).file, md, `${label}: put of the view unchanged gives the file`);
  return first;
}

// ---------- the colour grammar ----------
{
  for (const [value, read] of [
    ["red", "red"], [" RED ", "red"], ["RebeccaPurple", "rebeccapurple"], ["transparent", "transparent"], ["currentColor", "currentcolor"],
    ["#fff", "#fff"], ["#FFF3", "#fff3"], ["#e93147", "#e93147"], ["#11223344", "#11223344"], ["red !important", "red"], ["red ! IMPORTANT", "red"],
    ["rgb(0, 0, 255)", "rgb(0, 0, 255)"], ["rgb(0,0,255)", "rgb(0, 0, 255)"], ["rgba(0, 0, 0, .5)", "rgba(0, 0, 0, .5)"], ["RGB( 10% , 20% , 30% )", "rgb(10%, 20%, 30%)"],
    ["hsl(120, 100%, 25%)", "hsl(120, 100%, 25%)"], ["hsl(120deg 100% 25% / 50%)", "hsl(120deg 100% 25% / 50%)"], ["rgb(1 2 3)", "rgb(1 2 3)"], ["rgb(1e2, 0, 0)", "rgb(1e2, 0, 0)"],
  ]) assert.equal(colourOf(value), read, `${JSON.stringify(value)}: a colour, ${read}`);
  for (const value of [
    "", "reddish", "inherit", "initial", "unset", "var(--text-accent)", "url(x)", "url(javascript:alert(1))", "expression(alert(1))", "red url(x)", "#fff url(x)",
    "#ff", "#fffff", "#ggg", "rgb(0, 0)", "rgb(0, 0, 0, 0, 0)", "rgb(0 0 0, 1)", "rgb(0, 0, 255", "rgb(0, 0, 255))", "rgb((0), 0, 0)", "rgb(calc(1), 0, 0)", "rgb(var(--x), 0, 0)",
    "oklch(0.5 0.1 120)", "color-mix(in oklch, red, blue)", "light-dark(red, blue)", "r\\65 d", "\\72 ed", "red;", "red; position: fixed", "red\" onclick=\"x", "'red'", "\"red\"",
    "rgb(0, 0, 255) /* x */", "red/**/", "rgb(0,\n0, 0)\u0000", "-moz-binding", "behavior: url(x)", "red}", "{red}", "e", "1", "rgb(a, b, c)", "blac\u212A", "red\u00a0", "\u00a0red",
  ]) assert.equal(colourOf(value), null, `${JSON.stringify(value)}: no colour`);
  assert.equal(colourOf("rgb(0, 0, 255)\n"), "rgb(0, 0, 255)", "spaces around it (a line ending among them) trimmed as CSS does");
}

// ---------- a long run of white space: read in a time of its length (the S12 check: an unanchored [ws]+$ took 2 s at 32,000) ----------
{
  const spaces = " \t\n".repeat(17_000);
  const line = " \t".repeat(25_000); // (one line of a note: a line of white space would end its paragraph)
  const timed = (label, run, expected) => {
    const start = performance.now();
    assert.equal(run(), expected, label);
    const took = performance.now() - start;
    assert.ok(took < 250, `${label}: ${Math.round(took)} ms for ${spaces.length} spaces (before the fix 8 s)`);
  };
  timed("a value with spaces amid it", () => colourOf(`a${spaces}b`), null);
  timed("a value with spaces round its !important", () => colourOf(`red${spaces}!${spaces}important${spaces}`), "red");
  timed("a style's value", () => lookStyle(parseFragment(`<span style="color: a${spaces}b; background: ${spaces}orange${spaces}">x</span>`).childNodes[0]), "background-color: orange");
  timed("a style's name", () => lookStyle(parseFragment(`<span style="a${spaces}b: red">x</span>`).childNodes[0]), "");
  timed("a <font>'s color", () => lookStyle(parseFragment(`<font color="a${spaces}b">x</font>`).childNodes[0]), "");
  timed("a vault's view of such a note", () => /<span class="doc-md-look" style="color: red">红/.test(view(`前 <span style="color: a${line}b">字</span> <span style="color:${line}red${line}">红</span> 后\n`, options(VAULT)).text), true);
}

// ---------- a style's colours, a <font>'s ----------
{
  const node = (html) => parseFragment(html).childNodes[0];
  const style = (html) => lookStyle(node(html));
  assert.equal(style('<span style="color: red">x</span>'), "color: red");
  assert.equal(style('<span style="color: #e93147; background-color: #fff3">x</span>'), "color: #e93147; background-color: #fff3", "both kept, in that order");
  assert.equal(style('<span style="background-color: #fff3; color: #e93147">x</span>'), "color: #e93147; background-color: #fff3", "in that order whatever the file's");
  assert.equal(style('<span style="background: orange">x</span>'), "background-color: orange", "a background of one colour: its fill");
  assert.equal(style('<span style="background: url(x) red">x</span>'), "", "a background of more than a colour: none");
  assert.equal(style('<span style="color: red; position: fixed; background: url(x)">x</span>'), "color: red", "the plan's: color alone left");
  assert.equal(style('<span style="color: red; color: blue">x</span>'), "color: blue", "the last a browser reads wins");
  assert.equal(style('<span style="color: blue; color: var(--x)">x</span>'), "color: blue", "one it cannot read passed over");
  assert.equal(style('<span style="background-color: red; background: blue">x</span>'), "background-color: blue", "a fill and a background: the last");
  assert.equal(style('<span style="COLOR: RED !important">x</span>'), "color: red", "names and keywords in any case, !important dropped");
  assert.equal(style('<span style="x: &quot;a;color: blue;b&quot;; color: red">x</span>'), "color: red", "a ; inside a string splits nothing");
  assert.equal(style('<span style="x: f(a;color: blue); color: red">x</span>'), "color: red", "nor one inside parentheses");
  assert.equal(style('<span style="/* ; color: blue */ color: red">x</span>'), "color: red", "nor one inside a comment, read as a space");
  assert.equal(style('<span style="col/**/or: blue">x</span>'), "", "a comment inside a name breaks it, as in CSS");
  assert.equal(style('<span style="colo\\72: blue; c\\olor: blue">x</span>'), "", "an escape in a name: none");
  assert.equal(style('<span style="\u00a0color: red; bac\u212Aground-color: blue">x</span>'), "", "a name by CSS\'s own white space and ASCII case alone");
  assert.equal(style('<span style="color: red ! IMPORTANT">x</span>'), "color: red");
  assert.equal(style('<span style="font-size: 40px; font-weight: bold; text-decoration: underline">x</span>'), "", "no other property");
  assert.equal(style('<span>x</span>'), "", "no style: none");
  assert.equal(style('<font color="red">x</font>'), "color: red", "a <font>'s color");
  assert.equal(style('<font color="#00FF00">x</font>'), "color: #00ff00");
  assert.equal(style('<font color="ff0000">x</font>'), "color: #ff0000", "rrggbb without its # as a browser's legacy colour reads it");
  assert.equal(style('<font color="#f00">x</font>'), "color: #f00");
  for (const odd of ["rgb(0,0,255)", "transparent", "#ff000", "javascript:x", "red; background: url(x)", ""]) assert.equal(style(`<font color="${odd}">x</font>`), "", `a <font color="${odd}">: none (a browser makes up what else it reads)`);
  assert.equal(style('<font color="red" style="color: blue">x</font>'), "color: blue", "a style's colour over the <font>'s");
  assert.equal(style('<font color="red" style="color: var(--x)">x</font>'), "color: red", "the <font>'s where the style's cannot be read");
  assert.equal(style('<span color="red">x</span>'), "", "a color attribute is a <font>'s alone");
}

// ---------- what comes through: never more than the grammar (a corpus, then a soup of its tokens) ----------
const TAGS = new Set(["p", "div", "hr", "details", "summary", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre",
  "span", "img", "a", "br", "sub", "sup", "code", "b", "strong", "i", "em", "s", "small", "big", "samp", "var", "tt", "abbr", "q", "cite", "u"]);
const NAMES = new Set(["href", "src", "alt", "title", "width", "height", "align", "colspan", "rowspan", "class", "style"]);
const CLASSES = new Set(["doc-md-look", "doc-md-words", "doc-md-comment", "doc-underline-plain", "doc-underline-thin", "doc-highlight-yellow"]);
const STYLE = /^(?:color: ([^;]+))?(?:; )?(?:background-color: ([^;]+))?$/;
function safe(html, label) {
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      if (!child.tagName) continue;
      assert.ok(TAGS.has(child.tagName), `${label}: <${child.tagName}> is not one let through (${html})`);
      for (const { name, value } of child.attrs) {
        assert.ok(NAMES.has(name), `${label}: ${name}= on <${child.tagName}> is not one let through (${html})`);
        if (name === "class") assert.ok(value.split(" ").every((each) => CLASSES.has(each)), `${label}: class ${value} (${html})`);
        if (name === "style") {
          const read = STYLE.exec(value);
          assert.ok(read && value !== "", `${label}: a style of color and background-color alone (${value})`);
          for (const colour of read.slice(1)) if (colour !== undefined) assert.equal(colourOf(colour), colour, `${label}: ${colour} a colour of the grammar, as written anew`);
          assert.ok(!/url|expression|var\(|javascript|\\|\/\*|["'<>]/i.test(value), `${label}: nothing but a colour in ${value}`);
        }
        if (name === "href" || name === "src") assert.ok(!/^\s*(?:javascript|vbscript|data):/i.test(value), `${label}: ${name} ${value}`);
      }
      walk(child);
    }
  };
  walk(parseFragment(html));
}
const CORPUS = [
  '<span style="color: red; position: fixed; background: url(x)">危险</span>', '<font color="red" onclick="x">点</font>', '<span style="color: expression(alert(1))">e</span>',
  '<span style="background: url(javascript:alert(1))">b</span>', '<span style="color: red" onmouseover="alert(1)">m</span>', '<span style="color:red;behavior:url(x.htc)">h</span>',
  '<span style="-moz-binding: url(x); color: red">m</span>', '<span style="color: red</span><img src=x onerror=alert(1)>">t</span>', '<span style="color: red&quot; onclick=&quot;x">q</span>',
  "<span style='color: red\" onclick=\"x'>q2</span>", '<span style="color: \\72 ed">esc</span>', '<span style="color: red; } body { background: url(x)">br</span>',
  '<span style="@import url(x); color: red">im</span>', '<span style="color: rgb(0, 0, 255) url(x)">f</span>', '<span style="color: #fff\\3b position: fixed">s</span>',
  '<span style="color: red\u0000; position: fixed">nul</span>', '<span style="color: ｒｅｄ">fw</span>', '<span style="color:\nred">nl</span>', '<span style="color: red; color: url(x)">last</span>',
  '<font color="red" face="x" size="7" style="position: absolute">f</font>', '<font color="javascript:alert(1)">j</font>', '<mark style="background: url(x)">mk</mark>', '<u onclick="x" style="color: blue">u</u>',
  '<small onclick="x" class="evil" id="i" style="font-size: 99px">s</small>', '<abbr title="&quot;><script>alert(1)</script>">a</abbr>', '<q cite="javascript:x">q</q>', '<cite style="color: red">c</cite>',
  '<span style="color: red"><script>alert(1)</script></span>', '<span style="color: red"><iframe src="javascript:x"></iframe></span>', '<span style="color: red"><svg onload=alert(1)><a href="javascript:x">s</a></svg></span>',
  '<font color="red"><a href="javascript:alert(1)">link</a></font>', '<span style="color: red"><img src="data:image/png;base64,x" onerror="alert(1)"></span>', '<span style="color: red"><style>*{x:url(y)}</style>t</span>',
  '<div style="position: absolute; top: 0; left: 0; width: 100vw; height: 100vh; background: red">over</div>', '<p style="background-color: #ff0; background-image: url(x)">p</p>',
  '<table><tr><td style="background-color: #ff0; position: fixed">c</td></tr></table>', '<a href="https://x" style="color: red; position: fixed">a</a>', '<img src="x.png" style="position: fixed">',
  '<span style="color: rgb(1, 2, 3); background-color: hsla(1, 2%, 3%, .5); position: sticky">ok</span>', '<span style="background-color: red !important">imp</span>',
];
for (const html of CORPUS) for (const inline of [true, false]) safe(sanitizeHtml(html, { inline, looks: true, words: !inline }).html, `${inline ? "inline" : "block"}: ${html}`);
{
  // A soup of a style's tokens (a fixed seed: the same strings each run), each put in a style as a file writes one, through parse5.
  const TOKENS = ["color", "background", "background-color", "position", "behavior", ":", ";", " ", "\n", "red", "#fff", "#e93147", "rgb(", "hsl(", "0", "1", ".5", "%", "deg", ",", "/",
    ")", "(", "url(", "javascript:alert(1)", "expression(", "var(--x)", "\\", "\\72", "/*", "*/", "\"", "'", "!important", "fixed", "&quot;", "&#59;", "<", ">", "}", "{", "@import", "e", "-moz-binding", "\u0000"];
  let seed = 12;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let round = 0; round < 4000; round++) {
    let style = "";
    for (let count = 1 + Math.floor(random() * 12); count > 0; count--) style += TOKENS[Math.floor(random() * TOKENS.length)];
    const tag = ["span", "font", "b", "small", "div", "td", "mark"][round % 7];
    const html = `${tag === "td" ? "<table><tr>" : ""}<${tag} style="${escapeAttribute(style)}"${tag === "font" ? ` color="${escapeAttribute(style)}"` : ""}>w</${tag}>${tag === "td" ? "</tr></table>" : ""}`;
    for (const inline of [true, false]) safe(sanitizeHtml(html, { inline, looks: true }).html, `soup ${round}: ${JSON.stringify(style)}`);
  }
}

// ---------- the same words in the same order, with the looks or without ----------
{
  const blocks = [
    ...CORPUS,
    '<div style="color: #086ddd">块 <mark>标记</mark> <small>小</small> <font color="green">绿</font> 尾</div>',
    "<p><big>大</big> <var>v</var> <samp>s</samp> <tt>t</tt> <abbr title=\"t\">ab</abbr> <q>q</q> <cite>c</cite> <ins>i</ins> <u>u</u></p>",
    '<table><tr><td style="background-color: #ff0">格 <small>注</small></td><td><font>无色</font> 二</td></tr></table>',
    '<details><summary><font color="red">标题</font></summary><p>正文 <small>小</small></p></details>',
    "<pre><small>代码里的</small> 字</pre>",
  ];
  for (const html of blocks) {
    const plain = sanitizeHtml(html, { words: true });
    const looked = sanitizeHtml(html, { words: true, looks: true });
    assert.deepEqual(looked.words, plain.words, `${html}: the words' ranges the same`);
    const texts = (out) => [...new JSDOM(`<div>${out}</div>`).window.document.querySelectorAll(".doc-md-words")].map((node) => node.textContent);
    assert.deepEqual(texts(looked.html), texts(plain.html), `${html}: the same words shown`);
    assert.equal(looked.shows, plain.shows, `${html}: shows alike`);
  }
}

// ---------- the view: in a vault, what Obsidian draws; elsewhere as before ----------
{
  const LINE = '<small>小字</small> <big>大字</big> <var>变量</var> <samp>样例</samp> <tt>打字机</tt> <font color="red">红字</font> <span style="color: #e93147; background-color: #fff3">两项</span> <span style="color: red; position: fixed; background: url(x)">危险</span> <font color="red" onclick="x">点击</font> 结尾。\n';
  const shown = bare(mainOf(checked(LINE).text));
  const atom = (inner) => `<span class="doc-md-atom" data-md-kind="html">${inner}</span>`;
  assert.equal(shown, `<p>${[
    atom('<small class="doc-md-look">小字</small>'), atom('<big class="doc-md-look">大字</big>'), atom('<var class="doc-md-look">变量</var>'), atom('<samp class="doc-md-look">样例</samp>'),
    atom('<tt class="doc-md-look">打字机</tt>'), atom('<span class="doc-md-look" style="color: red">红字</span>'), atom('<span class="doc-md-look" style="color: #e93147; background-color: #fff3">两项</span>'),
    atom('<span class="doc-md-look" style="color: red">危险</span>'), atom('<span class="doc-md-look" style="color: red">点击</span>'),
  ].join(" ")} 结尾。</p>`, "a vault: each drawn as Obsidian draws it, a style its colour and fill alone, no handler");
  // Outside a vault: the same line as before S12 (its atoms' words alone), in a plain folder and with Obsidian's syntax alone.
  const before = `<p>${["小字", "大字", "变量", "样例", "打字机", "红字", "两项", "危险", "点击"].map(atom).join(" ")} 结尾。</p>`;
  assert.equal(bare(mainOf(checked(LINE, {}).text)), before, "a plain folder: as before");
  assert.equal(bare(mainOf(checked(LINE, OBSIDIAN_SYNTAX).text)), before, "Obsidian's syntax outside a vault: as before");
  assert.equal(bare(mainOf(view(LINE, options(VAULT, { page: false })).text)), before, "a conversion's reading of a vault's note (page: false): as before");
  // The formats written as HTML stay the formats they were (P2e), in a vault too; inside an atom they take the view's look of them.
  const formats = bare(mainOf(checked("<b>b</b> <u>u</u> <ins>i</ins> <mark>m</mark> <kbd>K</kbd> <sup>2</sup> 与 <small><u>小u</u> <mark>小m</mark> <kbd>小K</kbd></small> <b style=\"color: red\">粗红</b>\n").text));
  assert.equal(formats, '<p><strong>b</strong> <u class="doc-underline-plain doc-underline-thin">u</u> <u class="doc-underline-plain doc-underline-thin">i</u> <span class="doc-highlight-yellow">m</span> <code>K</code> <sup>2</sup> 与 '
    + `${atom('<small class="doc-md-look"><u class="doc-underline-plain doc-underline-thin">小u</u> <span class="doc-highlight-yellow">小m</span> <code>小K</code></small>')} ${atom('<b class="doc-md-look" style="color: red">粗红</b>')}</p>`, "formats as before; in an atom the view's looks of them");
  // An HTML block: its words edited where they show inside the elements of looks, its style's colours on its elements.
  const BLOCK = '<div style="color: #086ddd; position: fixed">块 <mark>标记</mark>、<small>小字</small>、<font color="#08b94e">绿字</font></div>\n\n<table><tr><td style="background-color: #ff0">格</td></tr></table>\n';
  const blockView = bare(mainOf(checked(BLOCK).text));
  assert.match(blockView, /<div class="doc-md-look" style="color: #086ddd"><span class="doc-md-words">块<\/span> <span class="doc-highlight-yellow"><span class="doc-md-words">标记<\/span><\/span><span class="doc-md-words">、<\/span><small class="doc-md-look"><span class="doc-md-words">小字<\/span><\/small><span class="doc-md-words">、<\/span><span class="doc-md-look" style="color: #08b94e"><span class="doc-md-words">绿字<\/span><\/span><\/div>/, "an HTML block's preview drawn so, its words its own");
  assert.match(blockView, /<td class="doc-md-look" style="background-color: #ff0"><span class="doc-md-words">格<\/span><\/td>/, "a cell's fill");
  assert.ok(!bare(mainOf(checked(BLOCK, {}).text)).includes("doc-md-look") && !bare(mainOf(checked(BLOCK, {}).text)).includes("style="), "outside a vault: none of it");
  assert.equal(bare(mainOf(checked(BLOCK, {}).text)), bare(mainOf(view(BLOCK, options(VAULT, { page: false })).text)), "a conversion's reading: a plain folder's");
}

// ---------- written back: the file as it was, but where words were typed ----------
let lastStudio = null;
function studio(md) {
  lastStudio?.window?.close();
  const state = { md, removed: new Map() };
  lastStudio = state;
  state.view = view(state.md, options(VAULT));
  const { html, map } = instrument(state.view.text);
  state.window = new JSDOM(html).window;
  const { document } = state.window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  Object.assign(state, { document });
  state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  state.opening = state.view.text;
  state.commit = () => {
    const built = state.commits.build();
    if (!built) return null;
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
    return put(state.md, state.view, receipt.text, { removed: state.removed });
  };
  return state;
}
{
  const MD = '行内 <small>小字</small> <font color="red">红字</font> <span style="color: red; position: fixed">样式</span> 结尾。\n\n<div style="color: #086ddd"><small>块里小字</small> 和 <font color="green">绿</font></div>\n';
  const untouched = studio(MD);
  assert.equal(untouched.commit(), null, "opened, nothing changed: nothing to commit");
  const typed = studio(MD);
  const paragraph = [...typed.document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes("结尾"));
  const last = [...paragraph.childNodes].at(-1);
  last.data = last.data.replace("结尾", "结尾了");
  const written = typed.commit();
  assert.ok(written && !written.refused, `typed beside the atoms: written (${JSON.stringify(written?.refused)})`);
  assert.equal(written.file, MD.replace("结尾。", "结尾了。"), "typed beside the atoms: the atoms' bytes as they were, the words typed alone");
  const inBlock = studio(MD);
  const words = [...inBlock.document.querySelectorAll(".doc-md-words")].find((node) => node.textContent === "块里小字");
  assert.ok(words?.parentElement.matches("small.doc-md-look"), "the block's words inside its <small>");
  words.textContent = "块里的小字";
  const blockWritten = inBlock.commit();
  assert.ok(blockWritten && !blockWritten.refused, `an HTML block's words in its <small>: written (${JSON.stringify(blockWritten?.refused)})`);
  assert.equal(blockWritten.file, MD.replace("<small>块里小字</small>", "<small>块里的小字</small>"), "only those characters, the tags and the style as they were");
}

console.log("markdown inline html: ok");

import "./folder-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { openFolder, TOKEN } from "./folder-env.mjs";
import { ANSWER_MOST, BATCH_CHARS, BATCH_ITEMS, LONG_CHARS, MARKDOWN_MOST, READ_MOST, RENDER_MS, SHOW_MOST, cutAt, dialogueOf, guessKind, isLong, markdownPart, readableOf, roleKind } from "../../src/shared/long-text.mjs";
import { OUT_BASE, OUT_MOST, OUT_TIMES, outMost, snippetHtml } from "../../src/formats/markdown/snippet.mjs";
import { createLongText } from "../../src/server/long-text.mjs";

// A JSONL's long words read in a panel (MF-10, D16: docs/folders.md "Reading long words"): which strings offer it, which way
// they start (a guess), the messages of a dialogue, the caps; the Markdown made safe HTML (the server's snippet.mjs, its worker
// ended after a few seconds) and rebuilt by the page from its own elements (long-text.mjs adopt); the route (checked as a page's
// POST, bounded); the panel in jsdom with the words of the attacks (never a live element, never markup from a record).

const node = (words) => ["s", words];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const message = (role, content, more = []) => ["o", [["role", node(role)], ["content", content === null ? ["z"] : node(content)], ...more]];

// ---------- which strings offer 展开阅读 ----------
{
  assert.equal(isLong("x".repeat(LONG_CHARS)), false, "200 characters are no more than a cell shows");
  assert.equal(isLong("x".repeat(LONG_CHARS + 1)), true, "one past it is long");
  assert.equal(isLong("one\ntwo"), true, "two lines");
  assert.equal(isLong("one\r\ntwo"), true, "two lines, CRLF");
  assert.equal(isLong("a line\n"), false, "a line ending after one line is none");
  assert.equal(isLong("a line\r\n\r\n"), false, "nor are several after it");
  assert.equal(isLong(""), false);
  assert.equal(isLong(12), false, "no string");
  assert.equal(readableOf(node("x".repeat(300))), "text");
  assert.equal(readableOf(node("short")), null);
  assert.equal(readableOf(["n", "1"]), null);
  assert.equal(readableOf(["a", [node("a")]]), null, "an array of words is no dialogue");
  const long = node("y".repeat(300));
  assert.equal(readableOf(long), "text");
  assert.equal(readableOf(long), "text", "asked again: the same (a table draws a cell at every scroll)");
}

// ---------- the caps ----------
{
  const cut = cutAt("a".repeat(SHOW_MOST + 5));
  assert.deepEqual([cut.text.length, cut.total, cut.cut], [SHOW_MOST, SHOW_MOST + 5, true], "past a million characters: the first million, said cut");
  assert.deepEqual(cutAt("abc", 10), { text: "abc", total: 3, cut: false });
  const pair = "ab😀cd"; // a surrogate pair at [2, 3]
  assert.equal(cutAt(pair, 3).text, "ab", "never cuts a character in two");
  assert.equal(cutAt(pair, 4).text, "ab😀");
  const part = markdownPart(`${"line of words\n".repeat(10000)}tail`);
  assert.ok(part.cut && part.text.length <= MARKDOWN_MOST && part.text.endsWith("words"), "Markdown: cut at the end of a line", part.text.slice(-20));
  assert.equal(markdownPart("# small").cut, false);
}

// ---------- a dialogue ----------
{
  const plain = ["a", [message("user", "你好"), message("assistant", "您好\n有什么可以帮您？")]];
  assert.deepEqual(dialogueOf(plain), [{ role: "user", content: "你好", place: 0 }, { role: "assistant", content: "您好\n有什么可以帮您？", place: 1 }], "messages of a role and a content");
  assert.equal(readableOf(plain), "dialogue");
  const more = ["a", [message("tool", "ok", [["tool_call_id", node("c1")], ["n", ["n", "3"]]])]];
  assert.equal(dialogueOf(more)?.length, 1, "other keys are no hindrance");
  const none = ["a", [message("user", "ask"), message("assistant", null)]];
  assert.equal(dialogueOf(none)?.[1].content, "", "a content of null (a message that calls a tool) reads as no words");
  for (const [name, value] of [
    ["an empty array", ["a", []]],
    ["words", node("hi")],
    ["an object", ["o", []]],
    ["an item that is no object", ["a", [message("user", "a"), node("b")]]],
    ["no role", ["a", [["o", [["content", node("x")]]]]]],
    ["no content", ["a", [["o", [["role", node("user")]]]]]],
    ["a role of a number", ["a", [["o", [["role", ["n", "1"]], ["content", node("x")]]]]]],
    ["a content of an array", ["a", [["o", [["role", node("user")], ["content", ["a", [node("x")]]]]]]]],
    ["a role twice", ["a", [["o", [["role", node("user")], ["role", node("tool")], ["content", node("x")]]]]]],
    ["a content twice", ["a", [["o", [["role", node("user")], ["content", node("x")], ["content", node("y")]]]]]],
    ["one message of the wrong shape among good ones", ["a", [message("user", "a"), ["o", [["role", node("assistant")]]], message("user", "b")]]],
  ]) assert.equal(dialogueOf(value), null, `not a dialogue: ${name}`);
  assert.equal(dialogueOf(["a", Array.from({ length: 20_001 }, () => message("user", "x"))]), null, "past 20,000 messages it is not read as one");
  assert.deepEqual(["user", "Human", " ASSISTANT ", "system", "tool", "narrator", "<img src=x onerror=1>", ""].map(roleKind), ["user", "user", "assistant", "system", "tool", "other", "other", "other"], "a role's look is chosen from a fixed list, never the role's own words");
}

// ---------- which way words start ----------
{
  const cases = [
    ["a Markdown answer", "# 总结\n\n这里有 **三点**：\n\n- 第一\n- 第二\n- 第三\n", "markdown"],
    ["a fence alone", "```python\nprint(1)\n```", "markdown"],
    ["prose with a fence", "Here is how:\n\n```js\nconst a = 1;\n```\n\nThat is all.", "markdown"],
    ["a table", "| a | b |\n| --- | --- |\n| 1 | 2 |\n", "markdown"],
    ["a link and a list", "See [the docs](https://example.com/docs) for:\n\n- one\n- two\n", "markdown"],
    ["JSON", JSON.stringify({ a: 1, list: [1, 2, 3], nested: { ok: true } }, null, 2), "code"],
    ["a JSON array on a line", '[{"a":1},{"a":2}]', "code"],
    ["Python", "import os\n\ndef main(args):\n    if args:\n        return os.getcwd()\n    return None\n\nclass A:\n    pass\n", "code"],
    ["Python whose comments look like headings", "# setup\nimport sys\n# run\ndef go():\n    return sys.argv\n", "code"],
    ["JavaScript", "const a = 1;\nfunction f(x) {\n  return x + a;\n}\nexport default f;\n", "code"],
    ["HTML", "<!doctype html>\n<html><body><p>hi</p></body></html>\n", "code"],
    ["XML", '<?xml version="1.0"?>\n<a><b>1</b></a>', "code"],
    ["SQL", "SELECT id, name\nFROM users\nWHERE id > 3;\nUPDATE users SET name = 'x';\n", "code"],
    ["a diff", "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-a\n+b\n", "code"],
    ["a shell script", "#!/bin/sh\necho hi\n", "code"],
    ["plain words", "这是一段普通的话。\n它有两行，没有任何格式。\n第三行也是。", "text"],
    ["a log line", `2026-12-11 10:00:00 INFO worker started pid=1234 ${"x".repeat(250)}`, "text"],
    ["a single bullet", "- just one thing\nand then some", "text"],
    ["a mention of code in words", "Run `npm test` and tell me what you see on the screen.", "text"],
    ["an invalid JSON that begins with a brace", "{ this is not json, just a sentence in braces }", "text"],
  ];
  for (const [name, words, expected] of cases) assert.equal(guessKind(words), expected, `guessed ${expected}: ${name}`);
  assert.equal(guessKind(`{"a":"${"x".repeat(900)}"}`), "code", "a long JSON");
  // A million characters: the guess reads a part of it (fast).
  const started = Date.now();
  guessKind(`${"word ".repeat(200_000)}`);
  assert.ok(Date.now() - started < 1500, "a long text is guessed from its first part");
  // Words made to be slow to guess (MF-10's review: the link pattern read on from every "[" to the line's end, 50,000 of them 1.1 s on
  // the page's main thread, a dialogue's twenty 20 s where a browser's engine has no way out): each scan ends at the next "[".
  for (const [name, words] of [["50,000 [", "[".repeat(50_000)], ['"[a](/" 10,000 times', "[a](/".repeat(10_000)], ['"[x" 25,000 times', "[x".repeat(25_000)], ["50,000 [ then ]", `${"[".repeat(50_000)}${"]".repeat(49_999)}`], ['"[a](#" 10,000 times', "[a](#".repeat(10_000)]]) {
    const began = performance.now();
    guessKind(words);
    const took = performance.now() - began;
    assert.ok(took < 80, `guessed at once: ${name} (${took.toFixed(1)} ms)`);
  }
  assert.ok(["[docs](https://example.com/a)\n\n- one\n- two", "[a](/b) and [c](#d)\n\n- one\n- two"].every((words) => guessKind(words) === "markdown"), "a link still counts");
}

// ---------- the Markdown, made safe ----------
// What the server's HTML may hold: snippet.mjs's own list (MF-10's review: the raw HTML went through the Markdown view's longer one, a
// relative and a protocol-relative address, <div>, <details>, title and width kept where the code's own comment said none were).
const SERVER_ELEMENTS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "s", "a", "br", "hr", "table", "thead", "tbody", "tr", "th", "td", "img", "sup", "sub"]);
const SERVER_ATTRIBUTES = new Set(["href", "src", "alt", "start"]);
const ATTACKS = [
  '<img src=x onerror="window.__pwned=1">',
  "<script>window.__pwned=1</script>",
  "[click](javascript:window.__pwned=1)",
  "[click](JaVaScRiPt:alert(1))",
  "[x](java\tscript:alert(1))",
  "[x](&#106;avascript:alert(1))",
  "[x](data:text/html,<script>alert(1)</script>)",
  "![x](javascript:alert(1))",
  "![x](data:image/svg+xml;base64,PHN2Zz4=)",
  '<iframe src="https://evil.example/"></iframe>',
  '<svg onload="window.__pwned=1"><script>window.__pwned=1</script></svg>',
  '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
  '<a href="javascript:alert(1)" onclick="window.__pwned=1">x</a>',
  '<details open ontoggle="window.__pwned=1">x</details>',
  "<math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>",
  '<object data="x"></object><embed src="x">',
  '<form action="https://evil.example"><input name=a><button>go</button></form>',
  '<style>@import "https://evil.example/x.css";body{display:none}</style>',
  '<base href="https://evil.example/">',
  '<meta http-equiv="refresh" content="0;url=https://evil.example/">',
  '<link rel="stylesheet" href="https://evil.example/x.css">',
  "&lt;script&gt;window.__pwned=1&lt;/script&gt;",
  "&#x3C;script&#x3E;window.__pwned=1&#x3C;/script&#x3E;",
  "<IMG SRC=JaVaScRiPt:alert(1)>",
  '<a href="//evil.example">protocol relative</a>',
  "<video src=x onerror=alert(1)><source onerror=alert(1)></video>",
  '<p style="background:url(javascript:alert(1))" onmouseover="alert(1)">x</p>',
  "```\n</code></pre><script>window.__pwned=1</script>\n```",
  "[x][ref]\n\n[ref]: javascript:alert(1)",
  "<https://evil.example/>",
  "[a](<javascript:alert(1)>)",
  "<div><div><div><img src=x onerror=alert(1)></div></div></div>",
  '<a href="https://ok.example/" target="_self" rel="opener">ok</a>',
  '<input autofocus onfocus="window.__pwned=1">',
  '<textarea autofocus onfocus="window.__pwned=1"></textarea>',
  '<body onload="window.__pwned=1">',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
  "<template><script>window.__pwned=1</script></template>",
  "# <img src=x onerror=alert(1)>\n\n- <script>x</script>\n\n> <iframe></iframe>\n\n| a |\n| - |\n| <img src=x onerror=alert(1)> |",
  "$$<script>alert(1)</script>$$\n\n$<img src=x onerror=1>$",
  "[^1]: <img src=x onerror=alert(1)>\n\ntext[^1]",
  // Of MF-10's review: what the first ones did not try (a global named by an id or a name, the addresses of srcset, ping, background and
  // formaction, MathML's and SVG's links, a picture written <image>, a declarative shadow root, a link in SVG in a link, a frame's srcdoc,
  // relative and protocol-relative addresses, a handler on <details>).
  "<p id=x name=y>p</p>",
  '<a id="defaultView" name="cards" href="https://a.example/">clobber</a>',
  '<img src="https://a.example/p.png" srcset="https://evil.example/q 1x">',
  '<a href="https://a.example/" ping="https://evil.example/">ping</a>',
  '<table><tr><td background="https://evil.example/">bg</td></tr></table>',
  '<button formaction="javascript:window.__pwned=1">b</button>',
  '<math><a href="javascript:window.__pwned=1">m</a></math>',
  '<math href="javascript:window.__pwned=1"><mi>x</mi></math>',
  '<svg><use href="data:image/svg+xml,%3Csvg%20id=%22x%22%3E%3C/svg%3E#x"></use><animate attributeName="href" to="javascript:window.__pwned=1" /></svg>',
  '<image src="https://a.example/p.png" onerror="window.__pwned=1">',
  '<template shadowrootmode="open"><img src=x onerror="window.__pwned=1"></template>after',
  '<a href="https://a.example/"><svg><a href="javascript:window.__pwned=1">x</a></svg></a>',
  '<form id=f></form><button form=f formaction="javascript:window.__pwned=1">go</button>',
  '<iframe srcdoc="<script>parent.__pwned=1</script>"></iframe>',
  '<img src="//evil.example/beacon.png"> <a href="/__gallery/folder/tree">rel</a> <img src="\\\\evil.example\\a.png"> <img src="/\\evil.example/a.png">',
  '<div title="t" align="center"><details open ontoggle="window.__pwned=1"><summary>s</summary><sub>2</sub></details></div>',
];
{
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const walk = (parent, visit) => {
    for (const child of parent.children) {
      visit(child);
      walk(child, visit);
    }
  };
  for (const attack of ATTACKS) {
    const { html } = snippetHtml(attack);
    const parsed = new JSDOM(`<!doctype html><body>${html}`).window.document.body;
    walk(parsed, (element) => {
      const name = element.localName;
      assert.ok(SERVER_ELEMENTS.has(name) && element.namespaceURI === "http://www.w3.org/1999/xhtml", `the server's HTML holds no <${name}>: ${JSON.stringify(attack)} -> ${html}`);
      for (const attribute of element.attributes) {
        assert.ok(SERVER_ATTRIBUTES.has(attribute.name), `no attribute ${attribute.name}: ${JSON.stringify(attack)} -> ${html}`);
        if (attribute.name === "href") assert.match(attribute.value, /^(?:https?:\/\/|mailto:)/i, `a link's address: http, https or mailto: ${JSON.stringify(attack)} -> ${html}`);
        if (attribute.name === "src") assert.match(attribute.value, /^https?:\/\//i, `a picture's address: http or https: ${JSON.stringify(attack)} -> ${html}`);
        if (attribute.name === "href" || attribute.name === "src") assert.equal(element.localName, attribute.name === "href" ? "a" : "img");
      }
    });
  }
  // What a Markdown makes of its own words.
  const made = snippetHtml("# 标题\n\n一段 **粗** 和 *斜* 和 ~~删~~ 和 `代码`，[链接](https://example.com/a?b=1&c=2)。\n\n1. 一\n2. 二\n\n- [x] 完成\n- [ ] 未完\n\n> 引用\n\n```\nlet a = 1 < 2;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n---\n\n![图](https://example.com/p.png)").html;
  for (const piece of ["<h1>标题</h1>", "<strong>粗</strong>", "<em>斜</em>", "<s>删</s>", "<code>代码</code>", '<a href="https://example.com/a?b=1&amp;c=2">链接</a>', "<ol><li>", "<li>☑ 完成</li>", "<li>☐ 未完</li>", "<blockquote>", "<pre><code>let a = 1 &lt; 2;</code></pre>", "<table><thead><tr><th>a</th>", "<td>1</td>", "<hr>", '<img src="https://example.com/p.png" alt="图">']) assert.ok(made.includes(piece), `renders ${piece}`, made);
  assert.ok(!snippetHtml("[x](relative/path.md)").html.includes("<a"), "a relative link leads nowhere here: its words alone");
  assert.ok(!snippetHtml("![x](relative.png)").html.includes("<img"), "nor does a relative picture: its alt");
  assert.equal(snippetHtml("![替代文字](relative.png)").html, "<p>替代文字</p>");
  assert.ok(snippetHtml("[a](mailto:me@example.com)").html.includes('href="mailto:me@example.com"'), "mailto stays");
  assert.deepEqual(snippetHtml("").html, "", "nothing");
  // The raw HTML built to the snippet's list (MF-10's review), and a paragraph's pieces of HTML read with the words between them.
  for (const [words, expected, why] of [
    ['<img src="//evil.example/beacon.png">', "", "a protocol-relative picture: none"],
    ['see <a href="//evil.example/x">here</a> now', "<p>see here now</p>", "a protocol-relative link: its words"],
    ['<img src="/__gallery/folder/tree?dir=">', "", "a picture of Gallery's own route: none"],
    ['<img src="relative.png" alt="r">', "r", "a relative picture: its alt"],
    ['<a href="#top">top</a> <a href="relative.md">r</a>', "<p>top r</p>", "an anchor, a relative link: their words"],
    ['<img src="/\\evil.example/a.png" alt="bs">', "bs", "a backslash a browser reads as //: its alt"],
    ['<div title="t" align="center"><details><summary>s</summary><sub>2</sub></details></div>', "s<sub>2</sub>", "no div, details, summary, title or align"],
    ['<table><tr><td colspan="2" width="50%">x</td></tr></table>', "<table><tbody><tr><td>x</td></tr></tbody></table>", "no colspan or width"],
    ['<a href="https://ok.example/" title="t" target="_self">ok</a>', '<p><a href="https://ok.example/">ok</a></p>', "a link's href alone"],
    ["<ol start=3><li>x</li></ol>", '<ol start="3"><li>x</li></ol>', "an ordered list's start"],
    ["H<sub>2</sub>O, <b>bold</b>, <i>it</i>, <kbd>K</kbd>", "<p>H<sub>2</sub>O, <strong>bold</strong>, <em>it</em>, <code>K</code></p>", "inline HTML read whole, not tag by tag"],
    ["[see <a href=\"https://b.example/\">b</a>](https://a.example/)", '<p><a href="https://a.example/">see b</a></p>', "no link inside a link"],
    [`[a](https://${"x".repeat(4000)})`, "<p>a</p>", "an address past 4,000 characters (the page's own most): the words"],
  ]) assert.equal(snippetHtml(words).html, expected, why);
  // A tag left open amid words (prose about HTML, as an AI's answer writes it, with no backticks) is taken away alone: the tag and
  // nothing after it, the words in their order (MF-10's second look: read with the words, a <form>, <button>, <title>, <script>,
  // <textarea> or <svg> took every word after it in the paragraph, the heading, the cell or the link away, a <td> moved them about).
  for (const [words, expected, why] of [
    ["Why does my <form> not submit when I click the <button>? I tried **everything** and [the docs](https://developer.mozilla.org/).", '<p>Why does my  not submit when I click the ? I tried <strong>everything</strong> and <a href="https://developer.mozilla.org/">the docs</a>.</p>', "a <form> and a <button> left open"],
    ["```html\n<form></form>\n```\n\nThen add a <form> with a `name`, and **submit** it.", "<pre><code>&lt;form&gt;&lt;/form&gt;</code></pre><p>Then add a  with a <code>name</code>, and <strong>submit</strong> it.</p>", "after a fence (自动 reads it as Markdown)"],
    ["# About the <form> element and its fields", "<h1>About the  element and its fields</h1>", "in a heading"],
    ["| tag | what |\n| --- | --- |\n| x | the <button> tag submits the form |", "<table><thead><tr><th>tag</th><th>what</th></tr></thead><tbody><tr><td>x</td><td>the  tag submits the form</td></tr></tbody></table>", "in a table's cell"],
    ["See [the <form> docs](https://example.com/) for more.", '<p>See <a href="https://example.com/">the  docs</a> for more.</p>', "in a link's words"],
    ["Use a <table> for data and a <ul> for lists; a <td> is a cell and a <tr> a row.", "<p>Use a  for data and a  for lists; a  is a cell and a  a row.</p>", "a table's tags: the words in their order"],
    ["Set the <title> in the head so the tab shows the name.", "<p>Set the  in the head so the tab shows the name.</p>", "<title>, whose words a browser reads as text"],
    ["Put the <script> tag at the end of the body.", "<p>Put the  tag at the end of the body.</p>", "<script>"],
    ["A <textarea> lets the user type several lines.", "<p>A  lets the user type several lines.</p>", "<textarea>"],
    ["A <style> block in the head applies to the page.", "<p>A  block in the head applies to the page.</p>", "<style>"],
    ["An inline <svg> scales with the text.", "<p>An inline  scales with the text.</p>", "<svg>"],
    ["Use a <select> when there are many options.", "<p>Use a  when there are many options.</p>", "<select>"],
    ["- item with <iframe> then words\n- next", "<ul><li>item with  then words</li><li>next</li></ul>", "in a list's item"],
    ["Press <button>OK</button> to continue, then read **this**.", "<p>Press OK to continue, then read <strong>this</strong>.</p>", "one closed: its tags taken away, the words between them words"],
    ["Hi <script>window.__pwned=1</script> there", "<p>Hi window.__pwned=1 there</p>", "a script amid words: its words as words, never a script"],
    ["an <b>open bold and the rest", "<p>an open bold and the rest</p>", "a format never closed: its tag alone"],
    ["a </b> stray close and <i>x</i>", "<p>a  stray close and <em>x</em></p>", "a closing tag alone"],
    ["<b>bold <i>both</b> italic</i> end", "<p><strong>bold both</strong> italic end</p>", "formats closed across each other: the outer kept, the words in order"],
    ["<b>Why <form> not</b> after", "<p><strong>Why  not</strong> after</p>", "inside a format: the <form> alone"],
    ['x<br>y<img src="https://a.example/p.png" alt="p">z<img src="rel.png" alt="r">', '<p>x<br>y<img src="https://a.example/p.png" alt="p">zr</p>', "a line break and pictures read alone"],
  ]) assert.equal(snippetHtml(words).html, expected, why);
  // A block of HTML (MF-10's third look). CommonMark opens one at a line that starts with <textarea>, <script> or <style> (to the
  // line of the closing tag, else to the text's end, and it breaks the paragraph before it off) and with <form>, <title>,
  // <iframe>… (to the next blank line): the dropped element took the rest of the paragraph or of the text with it, in silence
  // (`To add a multi-line field:` was all the panel showed of the first). A tag of an element dropped opens no block here: its
  // line is words, the tag taken away alone as amid words, the Markdown after it Markdown. A block is read as what a <div> holds
  // (parse5's own context, a <template>, read `<col>` as a table's and dropped the words, and moved those around `<tr>`/`<td>`).
  // Each: all the source's words outside its tags shown, in their order, and the HTML exactly.
  const shownWords = (html) => html.replace(/<[^>]*>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").match(/[A-Za-z0-9']+/g) ?? [];
  const sourceWords = (words) => words.replace(/<\/?[A-Za-z][^>]*>/g, " ").match(/[A-Za-z0-9']+/g) ?? [];
  for (const [words, expected, why] of [
    ["To add a multi-line field:\n<textarea> is the element you want; give it a `name` and **rows**.\n\n## Example\n\n- Set `rows=\"4\"`\n- Wrap it in a form\n\nThat's it, the **rest** of the answer.", '<p>To add a multi-line field:\n is the element you want; give it a <code>name</code> and <strong>rows</strong>.</p><h2>Example</h2><ul><li>Set <code>rows="4"</code></li><li>Wrap it in a form</li></ul><p>That\'s it, the <strong>rest</strong> of the answer.</p>', "a <textarea> at a line's start: no block to the text's end"],
    ["Where does the code go?\n<script> tags hold it, at the end of the body.\n\n## Why\n\nSo the page **draws first**.", "<p>Where does the code go?\n tags hold it, at the end of the body.</p><h2>Why</h2><p>So the page <strong>draws first</strong>.</p>", "a <script> at a line's start"],
    ["The form element:\n<form> wraps the inputs, and the **submit** button sends them.\nMore words here.\n\nNext paragraph survives.", "<p>The form element:\n wraps the inputs, and the <strong>submit</strong> button sends them.\nMore words here.</p><p>Next paragraph survives.</p>", "a <form> at a line's start: no block to the blank line"],
    ["- <title> in a list's item\n- next", "<ul><li> in a list's item</li><li>next</li></ul>", "a <title> at the start of a list's item"],
    ["Intro\n\n<col> sets a column; more words\n\nafter", "<p>Intro</p> sets a column; more words<p>after</p>", "a <col> opening a block: its words kept"],
    ["Intro\n\n<tr> is a row; it holds <td> cells.\n\nafter", "<p>Intro</p> is a row; it holds  cells.<p>after</p>", "a <tr> and a <td> in a block: the words in their order"],
  ]) {
    const html = snippetHtml(words).html;
    assert.deepEqual(shownWords(html), sourceWords(words), `${why}: every word, in its order`);
    assert.equal(html, expected, why);
  }
  for (const [words, expected, why] of [
    // Read as a browser reads them (MF-10's third look: both were taken away whole).
    ['A picture <image src="https://a.example/p.png" alt="P"> and <IMAGE src="javascript:alert(1)" alt="not a link"> here.', '<p>A picture <img src="https://a.example/p.png" alt="P"> and not a link here.</p>', "an <image> is an <img>: its http or https picture, else its alt"],
    ["one</br>two <br/> three", "<p>one<br>two <br> three</p>", "a </br> is a <br>"],
    // In a block, the tags of GFM's tagfilter are words (their "<" escaped before parse5 reads it): the words after one stay.
    ["<div>\nUse a <textarea> for input, then <b>more</b> words.\n</div>", "\nUse a &lt;textarea&gt; for input, then <strong>more</strong> words.\n", "a <textarea> in a block: words"],
    // A block that would show none of the words it holds shows its source as code; one of no words, nothing.
    ["<div><form>only a form's words</form></div>\n\nafter", "<pre><code>&lt;div&gt;&lt;form&gt;only a form's words&lt;/form&gt;&lt;/div&gt;</code></pre><p>after</p>", "a block whose words would all go: its source"],
    ["<!-- a note to no one -->\n\nafter", "<p>after</p>", "a comment: nothing"],
    ['<div><svg><circle r="4"/></svg></div>', "", "a block of no words: nothing"],
  ]) assert.equal(snippetHtml(words).html, expected, why);
  // The elements parse5 builds are counted as it builds them (MF-10's second look: 4,000 <b> of their own attributes, then <p> after <p>,
  // each <p> opening them all again, built tens of millions of elements, 2.2 GB in a worker whose heap was the process's flag's, before
  // the walk counted one): past NODES_MOST, refused at once.
  let opened = "<p>";
  for (let at = 0; at < 4000; at++) opened += `<b a=${at}>`;
  const began = Date.now();
  assert.throws(() => snippetHtml(`${opened}${"<p>x".repeat(60)}`), /too many nodes/, "a few open formats made again for each block: refused");
  assert.ok(Date.now() - began < 3000, `at once (${Date.now() - began} ms)`);
  dom.window.close();
}

// ---------- the most HTML a text makes, counted as it is made ----------
{
  // MF-10's review: a reference to a long address written thousands of times was built whole (470 million characters, a process at
  // 1.1 GB, a worker's heap no hindrance to one string) before the check at the end saw it. Now no piece is ever built past the most.
  const join = Array.prototype.join;
  let longest = 0;
  Array.prototype.join = function (...args) {
    const joined = join.apply(this, args);
    if (joined.length > longest) longest = joined.length;
    return joined;
  };
  let error = null;
  const many = `[a]: https://x.example/${"中".repeat(3960)}\n\n${"[a] ".repeat(24_000)}`; // 24,000 links to an address of 3,983 characters
  try {
    snippetHtml(many);
  } catch (thrown) {
    error = thrown;
  } finally {
    Array.prototype.join = join;
  }
  assert.equal(error?.message, "too much markup", "a text past the most: refused");
  assert.ok(longest <= OUT_MOST + 10_000, `and nothing of it built past the most on the way: the longest piece ${longest} characters`);
  // The most of a text: OUT_MOST, and OUT_TIMES its length and OUT_BASE.
  assert.equal(outMost("x".repeat(10)), 10 * OUT_TIMES + OUT_BASE);
  assert.equal(outMost("x".repeat(MARKDOWN_MOST)), OUT_MOST);
  // A small text that makes a lot (the review's 5,933 characters made 1,931,031 of HTML, 25 of them 143 MB in one answer): refused.
  assert.throws(() => snippetHtml(`[a]: http://x.com/1${"中".repeat(1900)}\n\n${"[a] ".repeat(1000)}\n\n\`\`\`\nx\n\`\`\`\n`), /too much markup/, "a small text that would make 300 times itself");
  // What Markdown makes of its own words is well under it: a table of one-letter cells, a list, emphasis, escapes.
  const dense = `| a | b | c |\n| - | - | - |\n${"| 1 | 2 | 3 |\n".repeat(2000)}\n${"- *x* & **y** <z>\n".repeat(2000)}`;
  assert.ok(snippetHtml(dense).html.length < outMost(dense), "Markdown's own words: made");
}

// ---------- no innerHTML on a record's words (the plan's: "页面上绝不对记录字符串用 innerHTML") ----------
{
  // Every line of the data viewer's modules that names a way of making markup (innerHTML and outerHTML however they are written,
  // insertAdjacentHTML, setHTML and setHTMLUnsafe, parseHTMLUnsafe, a contextual fragment, document.write, srcdoc, a node imported,
  // adopted or cloned, an attribute set by a name that is not one word written there: setAttribute or setAttributeNS whose first
  // argument is anything but one quoted word followed by its comma, setAttributeNode, setNamedItem, createAttribute, setAttribute
  // reached by call, apply or bind, Reflect.set, a member named by words joined or a template) is one statement that sets one of the
  // viewer's own icons (ICONS, icons.mjs) and nothing else: `x.innerHTML = ICONS.name;` or `x.insertAdjacentHTML("place", ICONS[…]);`.
  // A record's words never (MF-10's review: the first guard let `+=`, `ICONS.copy + words`, `el["innerHTML"]`, Object.assign and
  // setHTMLUnsafe by; its second look: `setAttribute("on" + x, …)`, `.setAttribute.call`, setAttributeNode). A pattern over lines
  // cannot see every way a name can be made; what is drawn is checked too (assertPlain, noneLive below: no attribute of a handler on
  // any element of the panel). An inert document is read in one place, adopt (long-text.mjs), which makes every element it keeps by
  // createElement.
  const { readFileSync, readdirSync } = await import("node:fs");
  const folder = new URL("../../src/editor/page/data-view/", import.meta.url);
  const SETS = /innerHTML|outerHTML|insertAdjacentHTML|setHTML|parseHTMLUnsafe|createContextualFragment|document\.write|srcdoc|importNode|adoptNode|cloneNode|setAttribute(?:NS|Node)?\b(?!\(\s*["'][\w-]*["']\s*,)|setNamedItem|createAttribute|Reflect\.(?:set|apply|defineProperty)|\[\s*(?:["'][^"'\]]*["']\s*\+|`[^`\]]*\$\{)/;
  const ICON_ONLY = /^\s*[\w$.]+(?:\.innerHTML\s*=\s*|\.insertAdjacentHTML\(\s*"(?:beforebegin|afterbegin|beforeend|afterend)"\s*,\s*)ICONS(?:\.\w+|\[[^\]]+\])\)?;\s*$/;
  // A column's kind's icon (index.mjs kindIcon, U3a: ICONS' own, by a name its kind picks; held to that below), alone.
  const KIND_ICON = /^\s*[\w$.]+\.insertAdjacentHTML\(\s*"(?:beforebegin|afterbegin|beforeend|afterend)"\s*,\s*kindIcon\(\w+\)\);\s*$/;
  const COMMENT = /^\s*(?:\/\/|\/\*|\*)/;
  const passes = (line) => COMMENT.test(line) || !SETS.test(line) || ICON_ONLY.test(line) || KIND_ICON.test(line);
  // The guard itself: what it must stop, what it must let by.
  for (const bad of [
    "holder.innerHTML = result.html;",
    "holder.innerHTML += result.html;",
    "holder.outerHTML += words;",
    "holder.innerHTML =",
    "button.innerHTML = ICONS.copy + message.role;",
    'button.insertAdjacentHTML("afterbegin", ICONS.copy + words);',
    'button.insertAdjacentHTML("afterbegin", words);',
    "holder.setHTMLUnsafe(result.html);",
    "holder.setHTML(result.html);",
    'holder["innerHTML"] = result.html;',
    "Object.assign(holder, { innerHTML: result.html });",
    "Object.assign(holder, { innerHTML });",
    "node.setAttribute(attribute.name, attribute.value);",
    // (MF-10's second look: a name made of words joined, reached by call, set as a node)
    'role.setAttribute("on" + "focus", message.content);',
    "node.setAttribute('on' + attribute.name.slice(2), attribute.value);",
    'node.setAttribute("" + attribute.name, attribute.value);',
    "node.setAttribute (attribute.name, attribute.value);",
    "Element.prototype.setAttribute.call(node, attribute.name, attribute.value);",
    "HTMLElement.prototype.setAttribute.apply(node, [attribute.name, attribute.value]);",
    "const set = node.setAttribute.bind(node);",
    'node.setAttributeNS(null, "on" + type, value);',
    "node.setAttributeNode(made);",
    "const made = document.createAttribute(attribute.name);",
    "node.attributes.setNamedItem(made);",
    'holder["inner" + "HTML"] = words;',
    "holder[`inner${kind}`] = words;",
    'Reflect.set(holder, "inner" + "HTML", words);',
    "holder.append(document.importNode(inert.body, true));",
    "holder.append(inert.body.cloneNode(true));",
    "frame.srcdoc = words;",
    "const page = Document.parseHTMLUnsafe(words);",
    "holder.append(range.createContextualFragment(words));",
    'th.insertAdjacentHTML("beforeend", kindIcon(column) + column.name);',
    'th.insertAdjacentHTML("beforeend", kindIcon(column.name + words));',
  ]) assert.equal(passes(bad), false, `the guard stops: ${bad}`);
  for (const good of ["add.innerHTML = ICONS.plus;", 'th.insertAdjacentHTML("beforeend", ICONS[kind === "number" ? "number" : "text"]);', "  // a comment naming innerHTML", 'node.setAttribute("rel", "noopener noreferrer");', "node.setAttribute('aria-pressed', String(on));", 'const value = child.getAttribute("src");', 'th.insertAdjacentHTML("beforeend", kindIcon(column));']) assert.equal(passes(good), true, `and lets by: ${good}`);
  // kindIcon is ICONS' markup, the name a lookup of names: never a column's words.
  {
    const made = readFileSync(new URL("index.mjs", folder), "utf8").split("\n").filter((line) => /^\s*const (?:kindIcon|KIND_ICONS) = /.test(line));
    assert.deepEqual(made.map((line) => line.trim().replace(/ = .*/, "")), ["const KIND_ICONS", "const kindIcon"], "index.mjs: kindIcon and its names, once each");
    assert.match(made[0], /^const KIND_ICONS = \{(?: \w+: "\w+",?)+ \};$/, "its names: words of its own");
    assert.match(made[1], /^const kindIcon = \(column\) => ICONS\[KIND_ICONS\[[^\]]+\] \?\? "text"\];$/, "an icon of ICONS by one of them");
  }
  let seen = 0;
  for (const name of readdirSync(folder).filter((each) => each.endsWith(".mjs"))) {
    const lines = readFileSync(new URL(name, folder), "utf8").split("\n");
    for (const line of lines) {
      if (!COMMENT.test(line) && SETS.test(line)) seen++;
      assert.ok(passes(line), `data-view/${name} makes markup of something other than an icon: ${line.trim()}`);
    }
    const inert = lines.filter((line) => !COMMENT.test(line) && /DOMParser|parseFromString/.test(line));
    // long-text.mjs adopts the server's cleaned markup through one (a paste's table is read by a table's core: below).
    assert.equal(inert.length, name === "long-text.mjs" ? 1 : 0, `data-view/${name}: an inert document read in adopt alone`);
  }
  // A paste's table (MF-14) read by a table's core (src/shared/grid/clipboard.mjs tableOf): a clipboard's table's words read
  // out of an inert document (its parameter's default and its parse), nothing of it put into the page.
  {
    const lines = readFileSync(new URL("../../src/shared/grid/clipboard.mjs", import.meta.url), "utf8").split("\n");
    assert.equal(lines.filter((line) => !COMMENT.test(line) && /DOMParser|parseFromString/.test(line)).length, 2, "grid/clipboard.mjs: an inert document read in tableOf alone");
    assert.ok(!lines.some((line) => !COMMENT.test(line) && /importNode|adoptNode|\.cloneNode\(/.test(line)), "grid/clipboard.mjs: no node of the clipboard's document taken into the page");
    for (const line of lines) assert.ok(passes(line), `grid/clipboard.mjs makes markup: ${line.trim()}`);
  }
  assert.ok(seen > 5, "the guard looked at the viewer's icons");
}


// ---------- the page rebuilds what the server says ----------
// The page's scripts run here (runScripts): a handler an element kept would run when its event comes, so "nothing ran" is a check that
// can fail (MF-10's review: with none run, window.__pwned was never set whatever the page kept). An alert counts as having run.
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1/", pretendToBeVisual: true, runScripts: "dangerously" });
dom.window.alert = () => { dom.window.__pwned = "alert"; };
const EVENTS = ["click", "dblclick", "mousedown", "mouseover", "mouseenter", "pointerover", "focus", "focusin", "blur", "error", "load", "toggle", "beforetoggle", "input", "change", "submit", "animationstart", "transitionend"];
// Every event a handler could wait for, on every element of `container` (a plain Event: a click that runs a handler, never a link's own way).
const fire = (container, events = EVENTS) => {
  for (const element of [container, ...container.querySelectorAll("*")]) for (const type of events) element.dispatchEvent(new dom.window.Event(type));
};
{
  // The check sees a handler run: one kept on purpose.
  const probe = dom.window.document.createElement("div");
  probe.innerHTML = '<p onmouseover="window.__pwned = 1">x</p><details ontoggle="window.__pwned = 2"></details>';
  fire(probe);
  assert.equal(dom.window.__pwned, 2, "a handler kept runs here, and is seen");
  delete dom.window.__pwned;
}
for (const name of ["document", "DOMParser", "window", "Node", "HTMLElement"]) Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true });
// The page speaks the browser's language: Chinese here, as the words of the tests are.
Object.defineProperty(globalThis, "navigator", { value: { language: "zh-CN" }, configurable: true, writable: true });
globalThis.addEventListener = dom.window.addEventListener.bind(dom.window);
globalThis.removeEventListener = dom.window.removeEventListener.bind(dom.window);
const { adopt, createReader, linkAddress, pictureAddress } = await import("../../src/editor/page/data-view/long-text.mjs");
const ELEMENTS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "s", "a", "br", "hr", "table", "thead", "tbody", "tr", "th", "td", "img", "sup", "sub"]);
const ATTRIBUTES = new Set(["href", "target", "rel", "src", "alt", "referrerpolicy", "loading", "decoding", "start"]);
function assertPlain(container, where) {
  const walk = (parent) => {
    for (const child of parent.children) {
      assert.ok(ELEMENTS.has(child.localName), `${where}: an element the page does not make: <${child.localName}>`);
      assert.equal(child.namespaceURI, "http://www.w3.org/1999/xhtml", `${where}: an element of HTML's own`);
      for (const attribute of child.attributes) assert.ok(ATTRIBUTES.has(attribute.name), `${where}: attribute ${attribute.name} on <${child.localName}>`);
      if (child.localName === "a" && child.hasAttribute("href")) {
        assert.match(child.getAttribute("href"), /^(?:https?:\/\/|mailto:)/i, `${where}: a link's address`);
        assert.equal(child.getAttribute("target"), "_blank", `${where}: a link opens in another tab`);
        assert.equal(child.getAttribute("rel"), "noopener noreferrer", `${where}: and takes nothing along`);
      }
      if (child.localName === "img") {
        assert.match(child.getAttribute("src"), /^https?:\/\//i, `${where}: a picture's address`);
        assert.equal(child.getAttribute("referrerpolicy"), "no-referrer", `${where}: a picture is asked for with no referrer`);
      }
      walk(child);
    }
  };
  walk(container);
}
{
  assert.equal(linkAddress("javascript:alert(1)"), null);
  assert.equal(linkAddress("java\tscript:alert(1)"), null);
  assert.equal(linkAddress("//evil.example"), null);
  assert.equal(linkAddress("data:text/html,x"), null);
  assert.equal(linkAddress("relative.md"), null);
  assert.equal(linkAddress("https://a.example/x"), "https://a.example/x");
  assert.equal(linkAddress("mailto:a@b.c"), "mailto:a@b.c");
  assert.equal(pictureAddress("mailto:a@b.c"), null, "a picture is not a mailto");
  assert.equal(pictureAddress("data:image/png;base64,AA"), null);
  assert.equal(pictureAddress("https://a.example/p.png"), "https://a.example/p.png");
  // Each attack: what the server says of it and, to be sure, the attack itself as if the server had said it as it is.
  for (const attack of ATTACKS) {
    for (const [name, markup] of [["from the server", snippetHtml(attack).html], ["as it is", attack]]) {
      const { fragment } = adopt(markup);
      const holder = document.createElement("div");
      holder.append(fragment);
      assertPlain(holder, `${name}: ${JSON.stringify(attack).slice(0, 60)}`);
      document.body.append(holder);
      fire(holder);
      holder.remove();
      assert.equal(window.__pwned, undefined, `nothing ran: ${name}: ${JSON.stringify(attack).slice(0, 60)}`);
    }
  }
  // Markup the server never makes and the page still takes none of.
  const odd = document.createElement("div");
  odd.append(adopt('<p onclick="x()">a<b onmouseover="y()">b</b><script>window.__pwned=1</script><a href="javascript:1" target="_self">c</a><img src="//x.example/p.png"><svg><circle/></svg><span style="x">d</span><i>e</i></p>').fragment);
  assert.equal(odd.innerHTML, "<p>a<strong>b</strong><a>c</a>d<em>e</em></p>", "the page's own elements and words alone", odd.innerHTML);
  const deep = adopt(`${"<blockquote>".repeat(200)}x${"</blockquote>".repeat(200)}`);
  assert.equal(deep.whole, false, "nested past what is drawn: said cut short");
}

// ---------- the panel ----------
const SERVER = (texts) => ({ ok: true, results: texts.map((text) => ({ html: snippetHtml(text).html })) });
const asked = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  asked.push({ url: String(url), headers: options.headers, texts: body.texts });
  return { json: async () => SERVER(body.texts) };
};
const settle = async (test, ms = 3000) => {
  const until = Date.now() + ms;
  while (!test()) {
    assert.ok(Date.now() < until, "timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
{
  let closed = 0;
  const reader = createReader({ base: "/~fp-x", slug: "doc1", token: "tok", onClose: () => closed++ });
  const body = () => document.querySelector(".dv-reader-body");
  const pressed = () => [...document.querySelectorAll(".dv-seg-b")].find((button) => button.getAttribute("aria-pressed") === "true")?.dataset.kind;
  const press = (kind) => document.querySelector(`.dv-seg-b[data-kind="${kind}"]`).click();
  const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script><svg onload="window.__pwned=1"></svg><a href="javascript:alert(1)">x</a>';
  const noneLive = (where) => {
    // (the panel's own icons are SVG: those of its buttons are the page's, none else.)
    assert.equal([...document.querySelectorAll(".dv-reader script, .dv-reader iframe, .dv-reader svg, .dv-reader object, .dv-reader embed, .dv-reader form, .dv-reader style")].filter((each) => !each.closest("button")).length, 0, `${where}: no live element`);
    assert.equal([...document.querySelectorAll(".dv-reader button")].filter((each) => !each.className.startsWith("dv-")).length, 0, `${where}: no button of a record's`);
    // No handler anywhere on the panel: every attribute of every element, its title, its roles and its notes too (MF-10's second look:
    // four names asked for, an onfocus set on a role went unseen).
    for (const element of document.querySelectorAll(".dv-reader, .dv-reader *")) for (const attribute of element.attributes) assert.ok(!/^on/i.test(attribute.name), `${where}: no handler: ${attribute.name} on <${element.localName}>`);
    // (no click: a link's press is the panel's own, opening a tab)
    for (const drawn of document.querySelectorAll(".dv-reader-body")) fire(drawn, EVENTS.filter((type) => type !== "click"));
    assert.equal(window.__pwned, undefined, `${where}: nothing ran`);
  };

  // A string as plain words: its line breaks and spaces kept, set as text.
  const words = `第一行\n  缩进的第二行\n${evil}\n${"x".repeat(300)}`;
  reader.open({ title: "msg · 第 3 行", node: node(words) });
  assert.ok(reader.isOpen && document.querySelector(".dv-reader[role=dialog]"), "the panel is open");
  assert.equal(pressed(), "text", "plain words start as 文本");
  assert.equal(body().querySelector(".dv-read-text").textContent, words, "the words are the file's, whole, as text");
  assert.equal(body().querySelector(".dv-read-text").children.length, 0, "no element in them");
  noneLive("text");
  assert.deepEqual([...document.querySelectorAll(".dv-seg-b")].map((button) => button.dataset.kind), ["text", "code", "markdown"], "three ways for a string");
  press("code");
  assert.equal(body().dataset.kind, "code");
  assert.equal(body().querySelector(".dv-read-code").textContent, words, "as code: the same words, as text");
  noneLive("code");
  assert.equal(asked.length, 0, "no request for words that are not Markdown");

  // As Markdown: asked of the server, what comes back rebuilt.
  reader.open({ title: "md", node: node(`# 标题\n\n正文 **粗** [链接](https://example.com/)\n\n${evil}\n\n[bad](javascript:alert(1))`) });
  assert.equal(pressed(), "markdown", "a Markdown answer starts as Markdown");
  await settle(() => body().querySelector(".dv-read-md h1"));
  assert.equal(asked.length, 1);
  assert.ok(asked[0].url.endsWith("/~fp-x/__gallery/folder/long-text") && asked[0].headers["X-Gallery-Token"] === "tok", "asked of the folder's route with the token");
  for (const drawn of body().querySelectorAll(".dv-read-md")) assertPlain(drawn, "markdown");
  noneLive("markdown");
  assert.equal(body().querySelector("a[href^='https://example.com/']")?.getAttribute("rel"), "noopener noreferrer", "a link opens elsewhere");
  assert.equal(body().querySelector("a[href^='javascript']"), null);
  // A link pressed opens a tab and never takes the page.
  const opened = [];
  window.open = (...args) => opened.push(args);
  body().querySelector("a").click();
  assert.deepEqual(opened, [["https://example.com/", "_blank", "noopener,noreferrer"]], "a link opens a tab of its own");
  // Switched back and forth.
  press("text");
  assert.equal(body().dataset.kind, "text");
  assert.ok(!body().querySelector(".dv-read-md"), "no Markdown left in the plain view");
  press("markdown");
  await settle(() => body().querySelector(".dv-read-md h1"));
  // The server's answer is lost: the words stay, as text.
  const fetched = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };
  reader.open({ title: "md", node: node(`# 另一份\n\n${"字".repeat(300)}`) });
  assert.equal(pressed(), "text", "a heading alone is not enough to be taken for Markdown");
  press("markdown");
  await settle(() => document.querySelector(".dv-reader-note.warn"));
  assert.ok(body().querySelector(".dv-read-text")?.textContent.startsWith("# 另一份"), "no answer: the words as text, said");
  globalThis.fetch = fetched;

  // A very long string: the first million characters, said; 复制原文 copies it all.
  const huge = `${"长".repeat(SHOW_MOST)}尾`;
  let copied = null;
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async (text) => { copied = text; } }, configurable: true });
  reader.open({ title: "huge", node: node(huge) });
  assert.equal(pressed(), "text");
  assert.equal(body().querySelector(".dv-read-text").textContent.length, SHOW_MOST, "only the first million characters drawn");
  assert.ok(/1,000,000/.test(document.querySelector(".dv-reader-note").textContent), "and said", document.querySelector(".dv-reader-note").textContent);
  document.querySelector(".dv-reader-copy").click();
  await settle(() => copied !== null);
  assert.equal(copied, huge, "复制原文: the string whole, not what is shown");
  assert.ok(document.querySelector(".dv-reader-copy[data-copied]"), "said copied");

  // A dialogue: each message its role and its words; a role of odd words is text.
  const hostile = "<b onmouseover=1>user</b>".repeat(30);
  const dialogue = ["a", [
    message("user", "请总结一下"),
    message("assistant", "# 结论\n\n- 一\n- 二\n- 三\n\n**完毕**"),
    message("tool", `{"ok":true,"items":[1,2,3],"note":"${"n".repeat(40)}"}`),
    message(hostile, evil),
    message("assistant", null),
    // (words that are code: a handler of them that ran would say so, window.__pwned)
    message("user", "alert(1)"),
  ]];
  reader.open({ title: "messages · 第 2 行", node: dialogue });
  assert.equal(pressed(), "auto", "a dialogue starts as 自动");
  assert.deepEqual([...document.querySelectorAll(".dv-seg-b")].map((button) => button.dataset.kind), ["auto", "text", "code", "markdown"]);
  const messages = [...document.querySelectorAll(".dv-msg")];
  assert.equal(messages.length, 6, "a message each");
  assert.deepEqual(messages.map((each) => each.dataset.role), ["user", "assistant", "tool", "other", "assistant", "user"], "a fixed class for each role");
  assert.equal(messages[0].querySelector(".dv-msg-role").textContent, "user");
  assert.equal(messages[0].querySelector(".dv-msg-body").textContent, "请总结一下");
  await settle(() => messages[1].querySelector(".dv-read-md h1"));
  assert.ok(messages[1].querySelectorAll(".dv-read-md li").length === 3 && messages[1].querySelector("strong")?.textContent === "完毕", "the Markdown message drawn as Markdown (自动 guesses each)");
  assert.ok(messages[2].querySelector(".dv-read-code"), "the JSON message as code");
  const role = messages[3].querySelector(".dv-msg-role");
  assert.equal(role.textContent, `${hostile.slice(0, 40)}…`, "a long role shortened, as text");
  assert.equal(role.title, hostile.slice(0, 400), "its own words in the tip, as an attribute value");
  assert.equal(role.children.length, 0, "no element from a role");
  assert.equal(messages[3].querySelector(".dv-msg-body").textContent, evil, "a message of markup: its words");
  assert.equal(messages[4].querySelector(".dv-msg-empty")?.textContent, "（没有内容）", "no content said");
  noneLive("dialogue");
  press("text");
  assert.ok([...document.querySelectorAll(".dv-msg-body")].every((each) => !each.querySelector(".dv-read-md, .dv-read-code") || each.querySelector(".dv-msg-empty")), "all as text now");
  assert.equal([...document.querySelectorAll(".dv-msg")][1].querySelector(".dv-read-text").textContent, "# 结论\n\n- 一\n- 二\n- 三\n\n**完毕**", "the words as the file has them");
  noneLive("dialogue as text");
  press("markdown");
  await settle(() => document.querySelectorAll(".dv-msg .dv-read-md:not(.loading)").length === 5);
  noneLive("dialogue as Markdown");
  for (const drawn of body().querySelectorAll(".dv-read-md")) assertPlain(drawn, "dialogue as Markdown");
  copied = null;
  document.querySelector(".dv-reader-copy").click();
  await settle(() => copied !== null);
  assert.ok(copied.startsWith('[{"role":"user","content":"请总结一下"}'), "复制原文 of a dialogue: its JSON", copied.slice(0, 60));
  messages[1].querySelector(".dv-msg-copy").click();
  await settle(() => copied.startsWith("# 结论"));

  // Many messages: all of them, the words past a million characters said.
  const many = ["a", Array.from({ length: 30 }, (_, at) => message(at % 2 ? "assistant" : "user", `${"x".repeat(60_000)}`))];
  reader.open({ title: "many", node: many });
  const drawn = document.querySelectorAll(".dv-msg").length;
  assert.ok(drawn < 30 && drawn >= 16 && /还有 \d+ 条消息没有显示/.test(document.querySelector(".dv-reader-notes").textContent), "a dialogue past a million characters: the first messages, the rest said", String(drawn));

  // A message drawn as Markdown in part says so where it stands, as a string's panel does (MF-10's review: a dialogue's were cut in
  // silence): past the 100,000 characters one text is rendered of, and past the nodes the page builds.
  const fence = "```";
  const longMarkdown = `${fence}\ncode\n${fence}\n\n${"一段很长的话。".repeat(23_000)}TAILMARK`;
  reader.open({ title: "long", node: ["a", [message("user", "看看"), message("assistant", longMarkdown)]] });
  assert.equal(pressed(), "auto");
  await settle(() => document.querySelector(".dv-msg .dv-read-md:not(.loading) pre"));
  const longOne = document.querySelectorAll(".dv-msg")[1];
  assert.ok(!longOne.querySelector(".dv-read-md").textContent.includes("TAILMARK"), "the Markdown of its first part");
  assert.match(longOne.querySelector(".dv-reader-note")?.textContent ?? "", /按 Markdown 只渲染了前 [\d,]+ 个字符（共 [\d,]+ 个），切到文本可以看全部/, "and the message says so");
  reader.open({ title: "nodes", node: ["a", [message("assistant", "a\n\n".repeat(30_000))]] });
  press("markdown");
  await settle(() => document.querySelector(".dv-msg .dv-read-md:not(.loading) p"));
  assert.ok(document.querySelectorAll(".dv-msg .dv-read-md p").length < 30_000, "past the nodes the page builds: a part");
  assert.match(document.querySelector(".dv-msg .dv-reader-note.warn")?.textContent ?? "", /这段 Markdown 太复杂，只显示了一部分/, "said in the message");

  // One drawing takes in READ_MOST characters of HTML at most, and that is a cap (MF-10's review: a dialogue of a megabyte took in 585
  // MB, the page held for seconds at a time; its second look: the batch that crossed the line was taken in whole, about twice it): each
  // request asks for what is left of it (`most`), the server answers no more (a text that does not fit is `room`), and the page takes in
  // none past it whatever it is sent. The message that does not fit and those after it stay their words, said, and are not asked for.
  const server = globalThis.fetch;
  const tenth = `<p>${"y".repeat(READ_MOST / 40 - 7)}</p>`; // 100,000 characters, 100,002 bytes in an answer
  let asks = [];
  const answering = (obeys) => async (url, options) => {
    const { texts, most } = JSON.parse(options.body);
    asks.push({ texts: texts.length, most });
    let room = obeys ? most : Infinity;
    const results = texts.map(() => {
      const size = Buffer.byteLength(JSON.stringify(tenth));
      if (size > room) return { error: "room" };
      room -= size;
      return { html: tenth };
    });
    return { json: async () => ({ ok: true, results }) };
  };
  const drawnOf = () => [...document.querySelectorAll(".dv-msg .dv-read-md")].filter((holder) => holder.firstElementChild?.localName === "p");
  const fifty = ["a", Array.from({ length: 50 }, (_, at) => message("assistant", `${fence}\n${at}\n${fence}`))];
  globalThis.fetch = answering(true);
  reader.open({ title: "much", node: fifty });
  await settle(() => /后面 11 条消息按文本显示/.test(document.querySelector(".dv-reader-notes").textContent));
  assert.deepEqual(asks, [{ texts: BATCH_ITEMS, most: ANSWER_MOST }, { texts: BATCH_ITEMS, most: READ_MOST - BATCH_ITEMS * tenth.length }], "the second batch asks for what is left");
  assert.equal(drawnOf().length, 39, "what fits drawn");
  assert.ok(drawnOf().length * tenth.length <= READ_MOST, "no more than READ_MOST taken in");
  assert.equal(document.querySelectorAll(".dv-msg .dv-read-md.loading").length, 0, "none left waiting");
  assert.equal(document.querySelectorAll(".dv-msg")[49].querySelector(".dv-read-text")?.textContent, `${fence}\n49\n${fence}`, "the rest: their words");
  assert.equal(document.querySelectorAll(".dv-msg")[39].querySelector(".dv-read-text")?.textContent, `${fence}\n39\n${fence}`, "the one that did not fit too");
  // Sent more than it asked for: the page takes in no more all the same.
  asks = [];
  globalThis.fetch = answering(false);
  reader.open({ title: "more", node: fifty });
  await settle(() => /后面 10 条消息按文本显示/.test(document.querySelector(".dv-reader-notes").textContent));
  assert.equal(drawnOf().length, READ_MOST / tenth.length, "READ_MOST taken in, not a character past it");
  assert.equal(asks.length, 2);
  // An answer `large` (past the server's own most): the words, said.
  globalThis.fetch = async (url, options) => ({ json: async () => ({ ok: true, results: JSON.parse(options.body).texts.map(() => ({ error: "large" })) }) });
  reader.open({ title: "large", node: node("# 一\n\n# 二\n\n- a\n- b\n- c") });
  await settle(() => document.querySelector(".dv-reader-note.warn"));
  assert.match(document.querySelector(".dv-reader-note.warn").textContent, /没能按 Markdown 显示/);
  globalThis.fetch = server;

  // 修改 shuts the panel and hands back; Esc and the dimmed page shut it.
  let edited = 0;
  reader.open({ title: "edit", node: node(words), edit: () => edited++ });
  closed = 0; // (opening shut the one before it)
  document.querySelector(".dv-reader-edit").click();
  assert.deepEqual([reader.isOpen, edited, closed], [false, 1, 1], "修改: shut, then handed back");
  assert.equal(document.querySelector(".dv-reader"), null);
  reader.open({ title: "esc", node: node(words) });
  assert.ok(!document.querySelector(".dv-reader-edit"), "no 修改 where nothing is handed back");
  document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(reader.isOpen, false, "Esc shuts it");
  reader.open({ title: "back", node: node(words) });
  document.querySelector(".dv-reader-back").dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true }));
  assert.equal(reader.isOpen, false, "a press on the dimmed page shuts it");
  reader.open({ title: "inside", node: node(words) });
  document.querySelector(".dv-reader").dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true }));
  assert.equal(reader.isOpen, true, "a press inside does not");
  reader.close();
  assert.equal(document.querySelector(".dv-reader-back"), null, "nothing of it left on the page");
}
globalThis.fetch = realFetch;

// ---------- the worker and its time ----------
{
  const longText = createLongText({ timeout: 1500 });
  const [one, two] = await longText.render(["# a\n\nb", "- x\n- y"]);
  assert.ok(one.html.includes("<h1>a</h1>") && two.html.includes("<li>x</li>"), "made in a worker");
  const again = Date.now();
  await longText.render(["# a\n\nb"]);
  assert.ok(Date.now() - again < 50, "the last answers kept: no worker the second time");
  // Words the parser takes seconds over (a reference link's corner: 2 s at 100 KB, 9 s at 130 KB; the route takes no more than 100,000
  // characters, the worker itself no cap): the worker ended at the time, the server's loop never held.
  let slowest = 0;
  let last = Date.now();
  const tick = setInterval(() => {
    slowest = Math.max(slowest, Date.now() - last);
    last = Date.now();
  }, 25);
  const slow = "[a][b] ".repeat(40000);
  const started = Date.now();
  const [late, fine] = await longText.render([slow, "ok"]);
  const took = Date.now() - started;
  clearInterval(tick);
  assert.deepEqual(late, { error: "timeout" }, "the text that takes too long: timeout");
  assert.ok(took < 1500 + 2500, `back at the time, not when the parser is done: ${took} ms`);
  assert.ok(slowest < 800, `the loop was never held: its longest silence ${slowest} ms`);
  assert.ok(fine.html !== undefined || fine.error === "timeout", "the others of the batch: made or timed out");
  // Nested past the parser's stack: an error, the worker gone, the next one fine.
  const [deepest] = await longText.render([`${"> ".repeat(70000)}x`]);
  assert.ok(deepest.error, "words nested past the stack: no HTML, an error");
  const [after] = await longText.render(["# after"]);
  assert.ok(after.html?.includes("<h1>after</h1>"), "and the next text is made");
  // The waiting ones are bounded.
  const slower = createLongText({ timeout: 800 });
  const crowd = await Promise.all(Array.from({ length: 12 }, (_, at) => slower.render([`${"[a][b] ".repeat(40000)}${at}`])));
  assert.ok(crowd.some(([answer]) => answer.error === "busy"), "past a few waiting, `busy`");
  assert.ok(crowd.every(([answer]) => answer.error), "none of those made");

  // One answer carries ANSWER_MOST bytes of HTML at most: in order, a text that does not fit in what is left is `room`.
  const narrow = createLongText({ answerMost: 1000 });
  const fitted = await narrow.render(["# a", "x".repeat(2000), "# b"]);
  assert.deepEqual(fitted.map((answer) => answer.html ?? answer.error), ["<h1>a</h1>", "room", "<h1>b</h1>"], "past the answer's most: room, the rest that fit made");
  const [alone] = await narrow.render(["x".repeat(2000)]);
  assert.equal(alone.error, "room", "kept, and still past it the next time");
  const [made] = await createLongText().render(["x".repeat(2000)]);
  assert.equal(made.html?.length, 2007, "where it fits: made");
  const [tooMuch] = await createLongText().render([`[a]: http://x.com/1${"中".repeat(1900)}\n\n${"[a] ".repeat(1000)}`]);
  assert.equal(tooMuch.error, "large", "a text past its own most: large");
  // Open formats made again for each block, at the full size a text may be: refused by the count of parse5's elements (the worker's
  // heap is no bound when the process has --max-old-space-size: MF-10's second look), `large`, not `failed` at the heap's end.
  let reopened = "<p>";
  for (let at = 0; at < 4000; at++) reopened += `<b a=${at}>`;
  while (reopened.length + 4 <= MARKDOWN_MOST) reopened += "<p>x";
  const [refused] = await createLongText().render([reopened]);
  assert.equal(refused.error, "large", "open formats made again for each block: large");
  // A budget smaller than the answer's own: no more than it (the page's READ_MOST, what is left of it), the rest `room`.
  const budget = await createLongText().render(["# a", "x".repeat(2000), "# b"], { most: 100 });
  assert.deepEqual(budget.map((answer) => answer.html ?? answer.error), ["<h1>a</h1>", "room", "<h1>b</h1>"], "the page's budget: what fits in it");
  // The bytes of the answer as its JSON carries them (MF-10's second look: a backslash counts two, a lone surrogate six).
  const escaped = createLongText({ answerMost: 100 });
  assert.deepEqual((await escaped.render(["\\x".repeat(35)])).map((answer) => answer.error), ["room"], "35 backslashes: 77 bytes of UTF-8, 114 in the answer");
  assert.deepEqual((await escaped.render(["\ud800".repeat(20)])).map((answer) => answer.error), ["room"], "20 lone surrogates: 67 bytes of UTF-8, 129 in the answer");
  assert.ok((await escaped.render(["中".repeat(20)]))[0].html, "20 Chinese characters: 60 bytes in the answer as in UTF-8, made");

  // A request whose page went away (MF-10's review: six given up on ran 4 s each, every other one meanwhile `busy`).
  const crawl = "[a]".repeat(33_333); // about 9 s in a worker here
  const lines = createLongText({ timeout: 3000 });
  // Given up while its worker runs: the worker ended at once, the next text made at once.
  const away = new AbortController();
  let since = Date.now();
  const pending = lines.render([crawl], { signal: away.signal });
  await pause(200);
  away.abort();
  const [given] = await pending;
  assert.equal(given.error, "cancelled", "given up: cancelled");
  assert.ok(Date.now() - since < 1500, `at once, not at its time: ${Date.now() - since} ms`);
  since = Date.now();
  const [next] = await lines.render(["# next"]);
  assert.ok(next.html?.includes("<h1>next</h1>") && Date.now() - since < 2000, `the next one made at once: ${Date.now() - since} ms`);
  // Six given up (one running, five waiting): the line empty at once, none of theirs made after.
  const crowded = Array.from({ length: 6 }, (_, at) => {
    const leaving = new AbortController();
    return { leaving, answer: lines.render([`${crawl}${at}`], { signal: leaving.signal }) };
  });
  await pause(200);
  for (const { leaving } of crowded) leaving.abort();
  assert.ok((await Promise.all(crowded.map(({ answer }) => answer))).every(([answer]) => answer.error === "cancelled"), "all six cancelled");
  since = Date.now();
  const [short] = await lines.render(["# short"]);
  assert.ok(short.html?.includes("<h1>short</h1>") && Date.now() - since < 2000, `then a short one: made at once, not busy: ${Date.now() - since} ms`);
  // Given up before its turn: never made.
  const [early] = await lines.render(["# never"], { signal: AbortSignal.abort() });
  assert.equal(early.error, "cancelled");
  // A text that failed is remembered for a while: asked again, the same answer at once, no worker. (The time long enough that the
  // slow text has most of it to itself, the worker's modules read: below.)
  const brief = createLongText({ timeout: 2000 });
  const [first, behind] = await brief.render([crawl, "# after it"]);
  assert.deepEqual([first, behind], [{ error: "timeout" }, { error: "timeout" }], "a timeout, and the text after it never tried");
  since = Date.now();
  const [remembered, tried] = await brief.render([crawl, "# after it"]);
  assert.equal(remembered.error, "timeout", "the same answer");
  assert.ok(tried.html?.includes("<h1>after it</h1>"), "the one never tried is made now");
  assert.ok(Date.now() - since < 1500, `with no time spent on the slow one again: ${Date.now() - since} ms`);
  const [deepAgain] = await brief.render([`${"> ".repeat(70000)}x`]);
  since = Date.now();
  assert.deepEqual(await brief.render([`${"> ".repeat(70000)}x`]), [deepAgain], "past the stack, remembered too");
  assert.ok(Date.now() - since < 200, "at once");
  // The time is the request's: the text it runs out on is remembered only when it had most of it to itself (MF-10's second look: a
  // fine text after one that took 3 s of the 4 was remembered as a timeout for a minute, every drawing of it text). A worker whose
  // texts take a known time: the first takes 1.2 s of 2, the second is left the rest.
  const timed = createLongText({ timeout: 2000, script: new URL("./fixtures/long-text-slow-worker.mjs", import.meta.url) });
  const [hog, cutShort] = await timed.render(["1200 most of the time", "1000 a fine one"]);
  assert.deepEqual([hog, cutShort], [{ html: "<p>1200 most of the time</p>" }, { error: "timeout" }], "the batch ran out on the second");
  const [fineAlone] = await timed.render(["1000 a fine one"]);
  assert.deepEqual(fineAlone, { html: "<p>1000 a fine one</p>" }, "asked again alone: made, never remembered as a timeout");
  const [slowAlone] = await timed.render(["9000 too slow even alone"]);
  assert.deepEqual(slowAlone, { error: "timeout" });
  since = Date.now();
  assert.deepEqual(await timed.render(["9000 too slow even alone"]), [{ error: "timeout" }], "one that had the time to itself: remembered");
  assert.ok(Date.now() - since < 300, `at once (${Date.now() - since} ms)`);
}

// ---------- the route ----------
{
  const folder = await openFolder({ files: { "log.jsonl": '{"a":1}\n', "table.csv": "a,b\n1,2\n", "notes.md": "# n\n" } });
  try {
    const route = "/__gallery/folder/long-text";
    const jsonl = folder.idOf("log.jsonl");
    const csv = folder.idOf("table.csv");
    const headers = { Origin: folder.origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN };
    const send = (body, extra = {}) => fetch(`${folder.origin}${route}`, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
    const good = await send({ slug: jsonl, texts: ["# 标题\n\n<script>window.__pwned=1</script>\n\n[x](javascript:1)"] });
    assert.equal(good.status, 200, JSON.stringify(good));
    assert.ok(good.body.results[0].html.includes("<h1>标题</h1>") && !/<script|href=/i.test(good.body.results[0].html), "its HTML made safe", good.body.results[0].html);
    assert.equal((await folder.get(route)).status, 405, "a GET is none of its routes");
    assert.equal((await send({ slug: jsonl, texts: ["x"] }, { "X-Gallery-Token": "nope" })).status, 403, "no token");
    assert.equal((await send({ slug: jsonl, texts: ["x"] }, { Origin: "http://evil.example" })).status, 403, "another origin");
    assert.equal((await fetch(`${folder.origin}${route}`, { method: "POST", headers: { Origin: folder.origin, "Content-Type": "application/json" }, body: "{}" })).status, 403, "no token header at all");
    assert.equal((await fetch(`${folder.origin}${route}`, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "{}" })).status, 415, "not JSON");
    assert.equal((await send({ slug: csv, texts: ["x"] })).status, 404, "a CSV's is none: a JSONL's alone");
    assert.equal((await send({ slug: "nope", texts: ["x"] })).status, 404, "no such file");
    assert.equal((await send({ texts: ["x"] })).status, 404, "no file named");
    for (const [name, texts] of [
      ["no texts", []],
      ["no array", "x"],
      ["a text that is no string", ["x", 1]],
      ["too many texts", Array.from({ length: BATCH_ITEMS + 1 }, () => "x")],
      ["a text of more than a Markdown render takes", ["x".repeat(MARKDOWN_MOST + 1)]],
    ]) assert.equal((await send({ slug: jsonl, texts })).status, 400, `refused: ${name}`);
    assert.ok(BATCH_CHARS < 4 * MARKDOWN_MOST, "the request's total is under four texts of the most");
    assert.equal((await send({ slug: jsonl, texts: Array.from({ length: 4 }, () => "x".repeat(MARKDOWN_MOST)) })).status, 400, "more characters in all than a request takes");
    // The body's own limit.
    assert.equal((await fetch(`${folder.origin}${route}`, { method: "POST", headers, body: JSON.stringify({ slug: jsonl, texts: ["\u0001".repeat(400_000)] }) })).status, 413, "a body past the limit");
    // The time: the longest words the route takes (100,000 characters of a parser's slow corner: about 2 s here) come back made or as a
    // timeout (RENDER_MS), the server's loop free and answering others meanwhile; the worker's own timeout is held above.
    let silence = 0;
    let at = Date.now();
    const ticker = setInterval(() => {
      silence = Math.max(silence, Date.now() - at);
      at = Date.now();
    }, 25);
    const started = Date.now();
    const slow = await send({ slug: jsonl, texts: ["[a][b] ".repeat(Math.floor(MARKDOWN_MOST / 7))] });
    const took = Date.now() - started;
    clearInterval(ticker);
    assert.ok(slow.body.results[0].html !== undefined || slow.body.results[0].error === "timeout", "slow words: made, or a timeout");
    assert.ok(took < RENDER_MS + 3000 && silence < 800, `ended at the time (${took} ms), the server's loop free (${silence} ms)`);
    // The size of an answer (MF-10's review: 25 texts of 5,933 characters, a request of 243 KB, were answered with 143 MB, the server's
    // loop held 0.3 s to write it): each text's own most, then the answer's.
    const sized = async (texts, more = {}) => {
      const response = await fetch(`${folder.origin}${route}`, { method: "POST", headers, body: JSON.stringify({ slug: jsonl, texts, ...more }) });
      const raw = await response.text();
      return { status: response.status, bytes: Buffer.byteLength(raw), results: JSON.parse(raw).results };
    };
    const fence = "```";
    const swelling = await sized(Array.from({ length: BATCH_ITEMS }, (_, at) => `[a]: http://x.com/${at}${"中".repeat(1900)}\n\n${"[a] ".repeat(1000)}\n\n${fence}\nx\n${fence}\n`));
    assert.ok(swelling.bytes < 64 * 1024 && swelling.results.every((answer) => answer.error === "large"), `the review's request: each text past its own most, the answer small (${swelling.bytes} bytes)`);
    // Each text just under its own most (about 240 KB of HTML from 3,000 characters), 25 of them: the answer stops at its most.
    const full = await sized(Array.from({ length: BATCH_ITEMS }, (_, at) => `[a]: http://x.com/${at}${"中".repeat(3000)}\n\n${"[a] ".repeat(26)}`));
    assert.ok(full.bytes <= ANSWER_MOST + 8 * 1024, `an answer of at most ${ANSWER_MOST} bytes of HTML (${full.bytes} bytes)`);
    assert.ok(full.results.some((answer) => answer.html) && full.results.some((answer) => answer.error === "room"), "those that fit made, the rest room", JSON.stringify(full.results.map((answer) => answer.error ?? answer.html.length)));
    // Counted as the answer carries them (MF-10's second look: addresses of backslashes, two bytes each in the JSON, and of lone
    // surrogates, six, made answers of 7.7 and 7.4 MB counted as 3.9 and 3.7).
    const slashed = await sized(Array.from({ length: BATCH_ITEMS }, (_, at) => `[a]: http://x.com/${at}/${"\\\\".repeat(3970)}\n\n${"[a] ".repeat(44)}`));
    assert.ok(slashed.bytes <= ANSWER_MOST + 8 * 1024, `backslashes: an answer of at most ${ANSWER_MOST} bytes (${slashed.bytes} bytes)`);
    assert.ok(slashed.results.some((answer) => answer.html?.includes("\\\\")) && slashed.results.some((answer) => answer.error === "room"), "backslashes: those that fit made, the rest room", JSON.stringify(slashed.results.map((answer) => answer.error ?? answer.html.length)));
    const lone = await sized(Array.from({ length: BATCH_ITEMS }, (_, at) => `[a]: http://x.com/${at}/${"\ud800".repeat(3970)}\n\n${"[a] ".repeat(24)}`));
    assert.ok(lone.bytes <= ANSWER_MOST + 8 * 1024, `lone surrogates: an answer of at most ${ANSWER_MOST} bytes (${lone.bytes} bytes)`);
    assert.ok(lone.results.some((answer) => answer.html?.includes("\ud800")) && lone.results.some((answer) => answer.error === "room"), "lone surrogates: those that fit made, the rest room", JSON.stringify(lone.results.map((answer) => answer.error ?? answer.html.length)));
    // `most`, what the page still takes in: the answer carries no more, the rest `room`; a `most` that is no number, or below 0, refused.
    const little = await sized(["# a", "# b"], { most: 20 });
    assert.deepEqual(little.results.map((answer) => answer.html ?? answer.error), ["<h1>a</h1>", "room"], "an answer of `most` bytes at most");
    for (const most of ["4000000", -1, null, [1]]) assert.equal((await sized(["# a"], { most })).status, 400, `refused: a most of ${JSON.stringify(most)}`);
    // A page that went away: its request dropped, the worker it ran in ended (the slowest words take about 9 s), the next one made at once.
    const leaving = new AbortController();
    const given = fetch(`${folder.origin}${route}`, { method: "POST", headers, body: JSON.stringify({ slug: jsonl, texts: ["[a]".repeat(33_333)] }), signal: leaving.signal }).catch((error) => error.name);
    await pause(300);
    leaving.abort();
    assert.equal(await given, "AbortError");
    const shortly = Date.now();
    const quick = await send({ slug: jsonl, texts: ["# a heading\n\n- an item"] });
    assert.ok(quick.body.results[0].html?.includes("<h1>a heading</h1>") && Date.now() - shortly < 2500, `the next request made at once, not after the one given up (${Date.now() - shortly} ms)`, JSON.stringify(quick.body));
    assert.equal((await folder.get(`/__gallery/folder/rows?doc=${jsonl}&from=0&count=10`)).status, 200, "the server answers after it");
    assert.equal(await folder.file("log.jsonl"), '{"a":1}\n', "the file untouched");
  } finally {
    await folder.close();
  }
}
dom.window.close();

console.log("Checked reading long words (MF-10): which strings offer 展开阅读 (past 200 characters or of more than one line), the caps (a million characters shown, Markdown 100,000 cut at a line's end, no character cut in two), a dialogue ({ role, content } messages: other keys no hindrance, a null content no words, every other shape refused), the guess of how words start (Markdown, code, text: 20 samples) and its being only a start; the Markdown made safe HTML (41 attacks: scripts, handlers, javascript: and data: addresses, frames, SVG, forms, styles, entity bypasses, nested markup: only listed elements and attributes) and rebuilt by the page from its own elements (each attack as the server says it and as it is: links of three schemes opening in a tab of their own, pictures with no referrer), the panel in jsdom (text, code and Markdown from one string, a lost answer, a million-character string cut and copied whole, a dialogue with hostile role and content in every view, many messages, 修改, Esc and the dimmed page), the worker ended at its time with the loop free (a reference-link corner, a stack overflow, the waiting ones bounded), and the route (token, Host and Origin, a JSONL of the folder, sizes, nothing written); of the second look: a tag left open amid words taken away alone (20 sentences), parse5's elements counted, READ_MOST a cap (most asked for, room), the answer counted as its JSON (backslashes, lone surrogates), a timeout remembered only of a text that had the time, the guard's new shapes and every attribute of the panel looked at; of the third look: a dropped element's tag at a line's start opening no block (textarea, script, form, title), a block read as what a <div> holds (col, tr), the tagfilter's tags words in a block, a block that would show none of its words its source, <image> and </br> as a browser reads them.");

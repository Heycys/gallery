import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { editFenceInfo, fenceInfo, infoChange, openingFence, readFenceInfo, titleFits, titleRefusal } from "../../src/shared/code-fence.mjs";
import { view } from "../../src/formats/markdown/index.mjs";
import { codeTitled } from "../../src/shared/code-view.mjs";
import { JSDOM } from "jsdom";

// A code fence's info string as Gallery reads and writes it (0.5.2, notes 6.4; src/shared/code-fence.mjs): its first word the
// language unless it is an attribute; title="…" (also '…' and bare), showtitle=false and wrap=false of Gallery's own; every
// other word the file's, kept byte for byte by a change, which writes only the characters it changes. And the Markdown page's
// view of them (src/formats/markdown/render.mjs): every code block holds its title element, doc-code--notitle where its fence
// has no title or showtitle=false, doc-code--nowrap for wrap=false, the title's words mapped to the inside of its quotes.

// ---------- reading ----------
const read = (info) => {
  const { language, title, showTitle, wrap, rest } = readFenceInfo(info);
  return { language, title, showTitle, wrap, rest };
};
assert.deepEqual(read(""), { language: "", title: null, showTitle: true, wrap: true, rest: "" }, "an empty info string");
assert.deepEqual(read("python"), { language: "python", title: null, showTitle: true, wrap: true, rest: "" }, "a language alone");
assert.deepEqual(read('python title="demo.py" wrap=false'), { language: "python", title: "demo.py", showTitle: true, wrap: false, rest: "" }, "the spec's probe");
assert.equal(read(' title="notes.txt"').language, "", "an attribute first: no language");
assert.equal(read('title="notes.txt"').language, "", "an attribute first with no space: no language");
assert.equal(read("python title='a \"b\"'").title, 'a "b"', "single quotes");
assert.equal(read("python title=demo.py").title, "demo.py", "a bare value");
assert.equal(read('python title=""').title, "", "an empty title");
assert.equal(read('python TITLE="x" ShowTitle=false').showTitle, false, "keys of any case");
assert.equal(read('python title="x" showtitle=false').title, "x", "a hidden title keeps its words");
assert.equal(read('js {1,3} title="a b c" showLineNumbers').title, "a b c", "a quoted value with spaces among another tool's words");
assert.equal(read("js showtitle=true").showTitle, true, "showtitle=true is no hidden row");
assert.equal(read("js wrap=true").wrap, true, "wrap=true scrolls nothing");

// What other tools write beside the language (0.5.5): lines to light and VitePress's word right against it, a file's name in
// square brackets the title.
assert.deepEqual(read("js{1,3}"), { language: "js", title: null, showTitle: true, wrap: true, rest: "{1,3}" }, "lines right against the language");
assert.deepEqual(read("js{1, 3} wrap=false"), { language: "js", title: null, showTitle: true, wrap: false, rest: "{1, 3}" }, "a space in them");
assert.deepEqual(read("ts:line-numbers {1}"), { language: "ts", title: null, showTitle: true, wrap: true, rest: ":line-numbers {1}" }, "VitePress's word");
assert.deepEqual(read("ts [src/a.ts]{1} x"), { language: "ts", title: "src/a.ts", showTitle: true, wrap: true, rest: "{1} x" }, "a name in brackets");
assert.equal(read("ts:src/a.ts").language, "ts:src/a.ts", "a path after the language stays with it");
assert.equal(read("ts [a.ts").title, null, "brackets of no end: none");
assert.equal(read("ts [1-3|5]").title, null, "a list of lines in brackets: none");
assert.equal(read('json{"a":1}').language, 'json{"a":1}', "code on the fence's line stays in sight");
assert.equal(read('ts [a.ts] title="b"').title, "b", "title= first");

// ---------- writing ----------
const edit = (info, want, expected, label) => assert.equal(editFenceInfo(info, want), expected, label);
edit('python title="demo.py" wrap=false', { title: "main.py" }, 'python title="main.py" wrap=false', "a title replaced inside its quotes");
edit('python title="demo.py" {1,3} wrap=false', { title: "main.py" }, 'python title="main.py" {1,3} wrap=false', "another tool's words stay where they were");
edit("python title='a'", { title: 'say "hi"' }, "python title='say \"hi\"'", "single quotes kept for a double quote");
edit('python title="a"', { title: "it's" }, "python title=\"it's\"", "double quotes kept for a single quote");
edit("python title='a'", { title: "b" }, "python title='b'", "single quotes kept where they can");
edit('python title="a"', { title: 'x"y' }, "python title='x\"y'", "quotes changed only where the words need it");
edit("python title=a", { title: "b" }, "python title=b", "a bare value stays bare");
edit("python title=a", { title: "b c" }, 'python title="b c"', "a bare value quoted for a space");
edit("python", { title: "demo.py" }, 'python title="demo.py"', "a title put in last");
edit("python {1,3}", { title: "demo.py" }, 'python {1,3} title="demo.py"', "a title put in after another tool's words");
edit('python title="demo.py" wrap=false', { title: null }, "python wrap=false", "a title taken out with the space before it");
edit('python title="demo.py" wrap=false', { language: "" }, ' title="demo.py" wrap=false', "the language cleared: its attributes stay");
// A word of no "=" left first would be read as the language: out with it, up to the first attribute (the review of 2026-12-20:
// ```js {1,3} turned 自动识别 was refused by the write's check). Lines to light are no language (0.5.5): they stay.
edit("js showLineNumbers", { language: "" }, "", "the language cleared: another tool's word after it goes too");
edit("js {1,3}", { language: "" }, " {1,3}", "the language cleared: the lines to light stay");
edit('js showLineNumbers title="x" {1}', { language: "" }, ' title="x" {1}', "the language cleared: words of no \"=\" up to the first attribute go");
edit('js title="a.js" showLineNumbers', { language: "" }, ' title="a.js" showLineNumbers', "the language cleared: a word after an attribute stays");
edit(' title="" {1}', { title: null, showTitle: true }, "{1}", "a title taken out that leaves lines to light first");
edit(' title="" showLineNumbers', { title: null, showTitle: true }, "", "a title taken out that leaves a word of no \"=\" first");
edit("js {1}", { language: "ts" }, "ts {1}", "a language changed: the words after it stay");
// Two words taken out side by side (the first's spaces after it the second's before it): neither eats a byte of the third.
edit('title=""   showtitle=false wrap=false', { title: null, showTitle: true }, " wrap=false", "two words taken out side by side (a space first: no language)");
edit('js title="a"   wrap=false {1}', { title: null, wrap: true }, "js {1}", "two words taken out, another tool's after them kept");
edit(' title="demo.py"', { language: "js" }, 'js title="demo.py"', "a language put in first");
edit('title="demo.py"', { language: "js" }, 'js title="demo.py"', "a language put in before an attribute with no space");
edit(' title="x" wrap=false', { language: "js", title: null }, "js wrap=false", "a language put in and the title taken out at once");
edit('python title="x"', { showTitle: false }, 'python title="x" showtitle=false', "showtitle=false put in");
edit('python title="x" showtitle=false', { showTitle: true }, 'python title="x"', "showtitle=false taken out");
edit('python title="x" showtitle=true', { showTitle: false }, 'python title="x" showtitle=false', "showtitle=true written false");
edit("python", { wrap: false }, "python wrap=false", "wrap=false put in");
edit("python wrap=false {1,3}", { wrap: true }, "python {1,3}", "wrap=false taken out");
edit("python", {}, "python", "no change");
edit("  ", { language: "" }, "", "spaces alone: none");
edit("js{1,3}", { language: "ts" }, "ts{1,3}", "the language alone, what is right against it kept");
edit("js{1,3}", { language: "" }, "{1,3}", "the language cleared: what was against it stays");
edit("{1,3}", { language: "js" }, "js{1,3}", "a language put in right against the lines");
edit(":line-numbers {1}", { language: "ts" }, "ts:line-numbers {1}", "and against VitePress's word");
edit("js [a.js] {1}", { title: "b c.js" }, "js [b c.js] {1}", "a title in brackets: the words in them");
edit("js [a.js]", { title: "a[0].js" }, "js [a[0].js]", "brackets in pairs stay");
edit("js [a.js] {1}", { title: "a]b" }, 'js title="a]b" {1}', "what they cannot hold: title=");
edit("js [a.js]{1}", { title: "a]b" }, 'js title="a]b" {1}', "a space before what stood against the brackets");
edit("js [a.js]", { title: "12" }, 'js title="12"', "what would read as a list of lines: title=");
edit("js [a.js]", { title: "" }, "js []", "no words");
edit("js [a.js] {1}", { title: null }, "js {1}", "taken out with the space before it");
edit("python", { title: 'a"b\'c' }, null, "both kinds of quote: unwritable");
edit("python", { title: "a\nb" }, null, "two lines: unwritable");
assert.equal(fenceInfo({ language: "py", title: "a.py" }), 'py title="a.py"', "a new info string");
assert.equal(fenceInfo({ title: "notes.txt" }), ' title="notes.txt"', "no language: a space first");
assert.equal(fenceInfo({ language: "py", title: "", showTitle: true }), 'py title=""', "an empty title shown");
assert.equal(fenceInfo({ language: "py", title: "a", showTitle: false, wrap: false }), 'py title="a" showtitle=false wrap=false', "every attribute");
assert.equal(fenceInfo({ language: "py", title: null, showTitle: false }), "py", "no title: no showtitle");
assert.equal(fenceInfo({ language: "py", title: 'a"b\'c' }), null, "unwritable");
assert.equal(fenceInfo({ language: "py", title: 'a"b\'c\nd' }, { lossy: true }), "py title=\"a'b'c d\"", "lossy: one line, the double quotes made single");
assert.deepEqual(infoChange('python title="demo.py"', 'python title="main.py"'), { start: 14, end: 18, text: "main" }, "the change: the bytes that differ");
assert.equal(infoChange("a", "a"), null, "the same: no change");
assert.ok(titleFits("a 'b'") && !titleFits("a'b\"") && !titleFits("a\nb"), "titleFits");
assert.equal(titleRefusal("a`b"), "backtick");
assert.equal(titleRefusal("a'b\"c"), "quotes");
assert.equal(titleRefusal("a'b"), null);
assert.deepEqual(openingFence("```js title=\"a\"\nx\n```\n", 0), { fence: 0, run: "```", infoStart: 3, infoEnd: 15, info: 'js title="a"' }, "the opening fence");
assert.equal(openingFence("  ~~~~ js\r\nx\n", 0).info, " js", "tildes, indented, a CRLF line");
assert.equal(openingFence("    x\n", 0), null, "an indented block: none");

// ---------- the Markdown page's view ----------
const shown = (md) => {
  const { document } = new JSDOM(view(md, { doc: "abcd1234", name: "note.md" }).text).window;
  return [...document.querySelectorAll(".doc-code")].map((block) => ({
    classes: [...block.classList].filter((name) => name !== "doc-code").join(" "),
    title: block.querySelector(":scope > .doc-code-title")?.textContent ?? null,
    language: block.getAttribute("data-language"),
    titled: codeTitled(block),
  }));
};
assert.deepEqual(shown('```python title="demo.py" wrap=false\nx\n```\n'), [{ classes: "doc-code--nowrap", title: "demo.py", language: "python", titled: true }], "a titled fence: its title row, scrolled");
assert.deepEqual(shown("```js\nx\n```\n"), [{ classes: "doc-code--notitle", title: "", language: "js", titled: false }], "a fence of no title: an empty title, its row hidden");
assert.deepEqual(shown('```js title=""\nx\n```\n'), [{ classes: "", title: "", language: "js", titled: true }], "title=\"\": its row shown, empty");
assert.deepEqual(shown('```js title="a.js" showtitle=false\nx\n```\n'), [{ classes: "doc-code--notitle", title: "a.js", language: "js", titled: false }], "showtitle=false: its words kept, its row hidden");
assert.deepEqual(shown(' ``` title="a.js"\nx\n```\n'), [{ classes: "", title: "a.js", language: null, titled: true }], "a title with no language");
assert.deepEqual(shown("    x\n"), [{ classes: "doc-code--notitle", title: "", language: null, titled: false }], "an indented block: no title row");
{
  // A diff folds as it did, its title or none (its header is drawn either way); a code block of no title element does not.
  const { document } = new JSDOM('<div class="doc-diff"><script type="application/json">{}</script></div><div class="doc-code"><pre><code>x</code></pre></div>').window;
  assert.equal(codeTitled(document.querySelector(".doc-diff")), true, "a diff of no title: still folds");
  assert.equal(codeTitled(document.querySelector(".doc-code")), false, "a code block of no title element: never folded");
}
console.log("code-fence-info: the info string read and written, every other byte kept; the Markdown page's view of it.");

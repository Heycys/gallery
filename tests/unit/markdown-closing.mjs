import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { projectRoot } from "../../src/shared/paths.mjs";
import { parseMarkdown, renderView, view } from "../../src/formats/markdown/index.mjs";
import { closingName, closingsOf, openingTag } from "../../src/formats/markdown/sanitize.mjs";
import { closingTag, closingsOf as closingsBefore } from "../fixtures/markdown/closing-before.mjs";

// Which closing tag closes an inline element of a Markdown file's own HTML, found in one pass (md-closing, 2026-12-12; docs/folders.md
// "Read-only atoms"): render.mjs scanned on from every opening tag to the run's end counting its name's depth, a new RegExp at each node
// it passed, so a paragraph of many tags left unclosed was quadratic (20,000 unclosed <span>s, 120 KB: 30 seconds). sanitize.mjs
// closingsOf pairs a run's tags with a stack for each name instead. Held to the old scan (tests/fixtures/markdown/closing-before.mjs):
// the same index for every node of random runs; and the same view, field for field (its HTML, its units, each block's words and their
// offsets into the file, its atoms and marks), of fixed samples and of random paragraphs of inline HTML, the view rendered by
// render.mjs as it is now and by the same render.mjs with the old scan put back in place of closingsOf (made below, in a temporary
// folder: nothing else of render.mjs differs between the two, so the pairing alone is compared). And the time it now takes.

let seed = 20261212;
const random = (n) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % Math.max(1, n);
};
const pick = (list) => list[random(list.length)];

// ---------- the pairing: closingsOf against the old scan, node for node ----------
// Tags of every kind: case, spaces and line endings inside, attributes (one with a > in its value: no opening tag for
// openingTag), self-closing, void, names with digits and hyphens, a name one letter longer, letters a case-insensitive
// RegExp might fold (ſ, the Kelvin sign), comments, processing instructions, CDATA, a declaration.
const HTML = ["<span>", "</span>", "<SPAN>", "</Span >", "</span\n>", "</span\t \r\n>", "<span title=\"a>b\">", "<span title='t'>", "<span class=c>", "<span/>", "<span />",
  "<kbd>", "</kbd>", "<KBD>", "</KbD>", "<kbd >", "</kbd\t>", "<b>", "</b>", "<B>", "</B>", "<i>", "</i>", "<em>", "</em>", "<strong>", "</strong>", "<a href=\"u\">", "</a>", "<A HREF=x>", "</A>",
  "<x-tag>", "</x-tag>", "<x-tag-2>", "</x-tag-2>", "<h1>", "</h1>", "<h1x>", "</h1x>", "<div>", "</div>", "<p>", "</p>", "<br>", "</br>", "<br/>", "<img src=p.png>", "</img>", "<hr>", "<wbr>", "</wbr>",
  "<input>", "</input>", "<!-- c -->", "<!---->", "<?pi?>", "<![CDATA[x]]>", "<!DOCTYPE x>", "</ span>", "</span x>", "</span/>", "<span\n>", " <span> ", "</span> ", "<1span>", "</1span>",
  "<span-x>", "</span-x>", "</spanx>", "<spanx>", "<ſpan>", "</ſpan>", "</Kbd>", "<Kbd>", "<>", "</>", "<", ">", "", "<span><b>", "</b></span>"];
const NAMES = ["span", "kbd", "b", "i", "em", "strong", "a", "x-tag", "x-tag-2", "h1", "h1x", "div", "p", "spanx", "span-x"];
// closingName is the old closingTag read the other way: the name it gives is the one name closingTag says the tag closes.
for (const value of HTML) for (const name of NAMES) assert.equal(closingName(value) === name, closingTag(value, name), JSON.stringify([value, name]));
const nodeOf = () => {
  const roll = random(10);
  if (roll < 7) return { type: "html", value: pick(HTML) };
  if (roll < 9) return { type: "text", value: pick(["词", "<span>", "</span>", "</kbd>", " "]) }; // a tag in words is no tag
  return { type: pick(["emphasis", "strong", "link", "inlineCode"]), value: "</b>", children: [] };
};
const RUNS = 20_000;
let paired = 0;
for (let round = 0; round < RUNS; round++) {
  const nodes = Array.from({ length: random(40) }, nodeOf);
  const now = closingsOf(nodes);
  assert.deepEqual(now, closingsBefore(nodes), JSON.stringify(nodes.map((node) => (node.type === "html" ? node.value : `(${node.type})`))));
  paired += now.filter((at) => at >= 0).length;
}
// Runs of one name only, deep and crossed: the depth the old scan counted.
for (let round = 0; round < 2000; round++) {
  const nodes = Array.from({ length: 1 + random(60) }, () => ({ type: "html", value: pick(["<b>", "</b>", "<B>", "</b >", "<i>", "</i>"]) }));
  assert.deepEqual(closingsOf(nodes), closingsBefore(nodes), JSON.stringify(nodes.map((node) => node.value)));
}
assert.ok(paired > 10_000, `pairs found among the runs (${paired})`);
assert.deepEqual(closingsOf([]), []);

// ---------- the view: render.mjs as it is, and with the old scan in place of closingsOf ----------
const RENDER = path.join(projectRoot, "src/formats/markdown/render.mjs");
let before = fs.readFileSync(RENDER, "utf8");
assert.equal(before.split("closingsOf(children)").length - 1, 1, "render.mjs pairs a run's tags at one place, closingsOf(children): if that moved, move this test's splice with it");
before = before.replace("closingsOf(children)", "closingsBefore(children)").replace(/from "(\.{1,2}\/[^"]+)"/g, (_, specifier) => `from "${new URL(specifier, pathToFileURL(RENDER)).href}"`);
assert.ok(!/from "\./.test(before) && !/import\(/.test(before), "every import of render.mjs made absolute, none loaded later");
before = `import { closingsOf as closingsBefore } from "${pathToFileURL(path.join(projectRoot, "tests/fixtures/markdown/closing-before.mjs")).href}";\n${before}`;
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-closing-"));
fs.writeFileSync(path.join(folder, "render-before.mjs"), before);
const { renderView: renderBefore } = await import(pathToFileURL(path.join(folder, "render-before.mjs")).href);
fs.rmSync(folder, { recursive: true, force: true });

const DIALECTS = [{}, { wikilinks: true, breaks: true }, { obsidian: true, wikilinks: true }];
let compared = 0;
// The same view, field for field, of `md` in every dialect (the two renders given the one parse, which they only read).
function same(md, label = JSON.stringify(md).slice(0, 100)) {
  const parsed = parseMarkdown(md);
  for (const dialect of DIALECTS) {
    const options = { doc: "abcd1234", name: "note.md", dialect };
    const now = renderView(parsed, options);
    const old = renderBefore(parsed, options);
    assert.equal(now.text, old.text, `${label} ${JSON.stringify(dialect)}: its HTML`);
    assert.deepStrictEqual(now, old, `${label} ${JSON.stringify(dialect)}: the view`);
    assert.equal(JSON.stringify(now), JSON.stringify(old), `${label} ${JSON.stringify(dialect)}: byte for byte`);
    compared++;
  }
}

// Fixed samples, one for each way a pair is found or not.
const FIXED = [
  "Press <kbd>Ctrl</kbd> and <kbd>C</kbd>.", // closed, side by side
  "An <span>unclosed span and <kbd>K</kbd> after it.", // unclosed, a closed one after
  "Crossed <b>bold <i>both</b> italic</i> end.", // crossed: each pairs with its own name
  "Nested <span>out <span>in</span> out</span> and <span>again</span>.", // the same name nested
  "Case <KBD>k</kbd> and <Span>s</SPAN > and <b>B</B>.", // case, spaces before >
  "Self-closing <span/> and <span /> then </span> alone.", // self-closing opens nothing
  "Attribute <span title=\"a>b\">x</span> and <span title='ok'>y</span>.", // a > in a value: no opening tag
  "Comment <!-- c --> amid <b>bold <!-- x --> words</b>.", // comments
  "Void <br> and <img src=p.png> and <wbr> and </br>.",
  "In emphasis *<kbd>a</kbd> and <b>b* c</b>.", // a pair within the emphasis, a tag whose close is outside it
  "In a link [<kbd>k</kbd> and <span>s](https://a.example) </span>.", // the same in a link
  "Two runs <kbd>x\n\ny</kbd> never paired across blocks.",
  "# Heading <kbd>H</kbd> and <span>open\n\n| a <kbd>b</kbd> | <span>c |\n| - | - |\n| <b>d | e</b> |\n",
  "- item <b>bold</b> <span>\n  - nested <i>i</i></span>\n> quote <kbd>q</kbd> <mark>m</mark>\n",
  "Formats <strong>s</strong> <em>e</em> <del>d</del> <s>s</s> <strike>k</strike> <u>u</u> <ins>i</ins> <sup>1</sup> <sub>2</sub> <mark>m</mark> <code>c</code> <b></b> <i> </i>.",
  "Empty <span></span> and holding a picture <span>![p](p.png)</span> and <b>![p](p.png)</b>.",
  "Code <kbd>`x`</kbd> and <code>*y*</code> and <kbd>words</kbd>.",
  "Wiki [[page|名]] <b>[[other]]</b> <span>![[pic.png]]</span>\nline two <kbd>k</kbd>",
  "Footnote[^1] <b>in[^1]</b> <span>[^1]</span>\n\n[^1]: The <kbd>note</kbd> <span>open.",
  "Hard break <b>a  \nb</b> and <span>c\\\nd</span> <i>soft\nbreak</i>.",
  "Unknown <x-tag>x</x-tag> <x-tag-2>y</x-tag> <h1x>z</h1x> <div>d</div> inline.",
  "中文 <b>粗体</b>，<i>斜体</i>。<span>没闭合 <kbd>键</kbd>。",
  `Many ${"<span>".repeat(50)} open ${"</span>".repeat(20)} some closed ${"<b>x</b>".repeat(10)}.`,
  `${"<b>".repeat(30)}deep${"</b>".repeat(30)} and ${"<b><i>".repeat(15)}x${"</b></i>".repeat(15)}`,
];
for (const md of FIXED) same(md);

// Random paragraphs of inline HTML amid Markdown's own inline syntax, in paragraphs, headings, items, quotes and tables.
const TAGS = ["span", "kbd", "b", "i", "em", "strong", "del", "s", "u", "sup", "sub", "mark", "code", "abbr", "x-tag", "div", "a", "strike", "ins"];
const ATTRIBUTES = ["", "", "", " title=\"t\"", " title=\"a>b\"", " class=c", " href=\"https://a.example\"", " href=\"javascript:x\"", " style='x'"];
const tag = () => {
  const name = pick(TAGS);
  const shown = random(5) === 0 ? name.toUpperCase() : name;
  const roll = random(14);
  if (roll < 6) return `<${shown}${pick(ATTRIBUTES)}${random(12) === 0 ? "/" : ""}>`;
  if (roll < 12) return `</${shown}${random(8) === 0 ? " " : ""}>`;
  return pick(["<br>", "<img src=\"p.png\" alt=\"a\">", "<!-- c -->", "<wbr>", "<img src=\"javascript:x\">", "</br>"]);
};
const piece = () => {
  const roll = random(20);
  if (roll < 9) return tag();
  return pick(["词", "word ", " ", "中文，标点。", "*em*", "**strong**", "~~del~~", "`code`", "[link](https://a.example)", "[ref][r]", "![img](p.png)", "\\*", "&amp;",
    "[^1]", "  \n", "\n", "[[wiki]]", "*", "**", "_", "[", "](u)", "<https://auto.example>", "$x$"]);
};
const paragraphOf = (size) => Array.from({ length: size }, piece).join("").replace(/^\s+/, "") || "x";
const blockOf = () => {
  const words = () => paragraphOf(1 + random(24)).replace(/\n+/g, " ");
  const roll = random(10);
  if (roll < 5) return paragraphOf(1 + random(30));
  if (roll === 5) return `${"#".repeat(1 + random(3))} ${words()}`;
  if (roll === 6) return `- ${words()}\n  - ${words()}`;
  if (roll === 7) return `> ${words()}\n> ${words()}`;
  if (roll === 8) return `| ${words().replaceAll("|", "\\|")} | b |\n| - | - |\n| ${words().replaceAll("|", "\\|")} | ${tag()} |`;
  return `1. ${words()}`;
};
const RANDOM = 4000;
for (let index = 0; index < RANDOM; index++) {
  const md = `${Array.from({ length: 1 + random(3) }, blockOf).join("\n\n")}\n\n[r]: https://r.example\n\n[^1]: note ${tag()} words\n`;
  same(md, `random ${index}: ${JSON.stringify(md).slice(0, 100)}`);
}

// ---------- the time ----------
// The best of three, so that a busy machine does not fail it (the old scan: 30 s, 51 s; now about 0.15 s, 0.35 s here).
const best = (md) => {
  let least = Infinity;
  let shown = null;
  for (let run = 0; run < 3; run++) {
    const started = performance.now();
    shown = view(md, { doc: "abcd1234", name: "note.md" });
    least = Math.min(least, performance.now() - started);
  }
  return { least, shown };
};
{
  const { least, shown } = best(`段落 ${"<span>".repeat(20_000)} 结束。\n`);
  assert.ok(least < 1000, `20,000 unclosed <span>s viewed in ${Math.round(least)} ms`);
  assert.equal(shown.stats.atoms.html, 20_000, "each its own atom");
}
{
  const { least, shown } = best(`段落 ${"<span> 词 <kbd>x</kbd> ".repeat(10_000)} 结束。\n`);
  assert.ok(least < 2000, `10,000 unclosed <span>s, each beside a closed <kbd>, viewed in ${Math.round(least)} ms`);
  assert.equal(shown.stats.atoms.html, 10_000, "each <span> an atom, each <kbd> code");
}

console.log(`markdown-closing: ${RUNS + 2000} random runs paired as the old scan pairs them (${paired} pairs); ${compared} views (${FIXED.length} fixed, ${RANDOM} random, × ${DIALECTS.length} dialects) the same as with the old scan; 20,000 unclosed <span>s within a second.`);

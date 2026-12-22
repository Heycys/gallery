import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { markdownFindings } from "../../src/formats/markdown/check.mjs";
import { MARKDOWN_DEEPEST, MARKDOWN_RUN_MOST, deepLines, maskLines } from "../../src/formats/markdown/deep.mjs";
import { parseMarkdown, put, view } from "../../src/formats/markdown/index.mjs";
import { parseTree } from "../../src/formats/markdown/parse.mjs";
import { closingsOf } from "../../src/formats/markdown/sanitize.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { removeUnit } from "./page-harness.mjs";

// A Markdown file nested past what Gallery reads (md-closing's second step, 2026-12-12; the user's word of that day, said of HTML
// blocks and held to Markdown's own nesting: 嵌套极深的 HTML 块显示成灰色的提示块，原文不动; src/formats/markdown/deep.mjs,
// docs/folders.md "Nested too deep"). Before it, 20,000 * around a word or 20,000 "> " overflowed the stack (RangeError) in the
// parse's own transforms, 4,500 <b> in the view, and 2,500 <b> around 15,000 <kbd> filled a heap of 1.5 GB (the process gone,
// past any catch). Now: a file within the bound is read into parseTree's very tree (the transforms after the bound, in their
// order) and shown as it was; a block of the top level past it is a read-only block of one grey line (div.doc-md-limit in a
// div.doc-md-raw of data-md-kind="deep"), its source byte for byte through every write; each shape of nesting (formats, *, >,
// list items, ordered items, indented lists, quotes of lines, emphasis of short runs, a table's cell, a footnote, footnotes in
// footnotes by labels of every spelling micromark reads, links and emphasis in one another) large in a process of its own with
// a heap of 1.5 GB, of a medium size here, and at the bound exactly (one level within shown, one past grey). The line bound
// (deepLines) masks nothing of an ordinary line, and reads a line once (a thematic break of many long runs too). render.mjs
// reads a run of inline nodes once (a format's inside a part of it, never a copy): the pairs of that part are the run's that
// close inside it, as closingsOf of the part alone. gallery check says it, gallery read --format markdown gives it as it is.

const options = (dialect = {}) => ({ doc: "abcd1234", name: "note.md", dialect });
const seal = (source) => hashOf(`test:${source}`);
const DEEP_BLOCK = /<div class="doc-md-raw" data-md-kind="deep" data-md="[0-9a-f]{8}" data-block-id="[a-z][a-z0-9]{7}"><div class="doc-md-limit" contenteditable="false"><\/div><\/div>/;
let seed = 12;
const random = (n) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * n);
};
const pick = (list) => list[random(list.length)];

// ---------- within the bound: parseTree's very tree, nothing masked ----------
const TAGS = ["span", "kbd", "b", "i", "em", "strong", "del", "s", "u", "sup", "mark", "code", "abbr", "a"];
const tag = () => {
  const name = pick(TAGS);
  const roll = random(14);
  if (roll < 6) return `<${random(5) ? name : name.toUpperCase()}${pick(["", "", ' title="t"'])}>`;
  if (roll < 12) return `</${name}>`;
  return pick(["<br>", '<img src="p.png">', "<!-- c -->"]);
};
const word = () => pick(["词", "word ", " ", "中文，标点。", "*em*", "**strong**", "~~del~~", "`code`", "[link](https://a.example)", "[ref][r]", "![img](p.png)", "\\*", "[^1]", "  \n", "\n", "*", "**", "_", "[", "](u)", "$x$", "https://www.example.com/x", "a@b.example.com"]);
const formats = (depth) => {
  let held = pick(["x", "词", "**b**", "`c`"]);
  for (let level = 0; level < depth; level++) held = pick([`*${held}*`, `**${held}**`, `~~${held}~~`, `[${held}](https://u.example/${level})`, `<b>${held}</b>`, `<span>${held}</span>`]);
  return held;
};
const inline = () => Array.from({ length: 1 + random(12) }, () => (random(3) === 0 ? tag() : random(4) === 0 ? formats(random(30)) : word())).join("").replace(/^\s+/, "") || "x";
const line = () => inline().replace(/\n+/g, " ");
const block = (depth = 0) => {
  const roll = random(14);
  if (roll < 4 || depth > 9) return inline();
  if (roll === 4) return `${"#".repeat(1 + random(4))} ${line()}`;
  if (roll === 5) return `${block(depth + 1).split("\n").map((each, index) => (index === 0 ? "- " : "  ") + each).join("\n")}${random(2) ? `\n- ${line()}` : ""}`;
  if (roll === 6) return block(depth + 1).split("\n").map((each) => `> ${each}`).join("\n");
  if (roll === 7) return `| ${line().replaceAll("|", "\\|")} | b |\n| - | - |\n| ${line().replaceAll("|", "\\|")} | ${tag()} |`;
  if (roll === 8) return `1. ${line()}\n2. ${line()}`;
  if (roll === 9) return `\`\`\`js\nconst x = 1; // ${line()}\n\`\`\``;
  if (roll === 10) return `<div>\n${line()}\n</div>`;
  if (roll === 11) return `> [!NOTE]\n> ${line()}`;
  if (roll === 12) return `- [ ] ${line()}\n- [x] ${line()}`;
  return "> ".repeat(1 + random(12)) + line();
};
const randomFile = () => `${random(6) === 0 ? "---\ntitle: T\n---\n\n" : ""}${Array.from({ length: 1 + random(5) }, () => block()).join("\n\n")}\n\n[r]: https://r.example\n\n[^1]: note ${inline()}\n`;
const ORDINARY = [
  "# 标题\n\n一段 **粗体** 和 *斜体*，[链接](https://a.example)。\n",
  "- 一\n  - 二\n    - 三\n      - 四\n        - 五\n",
  "> 引用\n> > 引用里的引用\n> > > 第三层\n",
  "1. 一\n   1. 二\n      - 三\n        > 四\n",
  `${"> ".repeat(20)}二十层引用\n\n${"- ".repeat(20)}二十层列表\n`,
  `${"*".repeat(40)}x${"*".repeat(40)} 和 ${"<b>".repeat(40)}y${"</b>".repeat(40)}\n`,
  "---\ntitle: 有属性\ntags: [a, b]\n---\n\n正文\n",
  `代码：\n\n\`\`\`\n${" ".repeat(600)}很深的缩进只是代码\n- ${" ".repeat(600)}- 列表号后面的空格是它的内容\n\`\`\`\n`,
  `> ${" ".repeat(400)}│ 引用里画的框\n`,
  `${"*".repeat(400)}\n\n> ${"_".repeat(400)}\n\n- ${"*".repeat(400)}\n`,
  `| a | b |\n| - | - |\n| ${"<b>".repeat(30)}c${"</b>".repeat(30)} | **d** |\n`,
  "x[^1]\n\n[^1]: 脚注里\n    > 引用\n    > - 列表\n",
];
let trees = 0;
for (const [index, md] of [...ORDINARY, ...Array.from({ length: 1500 }, randomFile)].entries()) {
  assert.deepEqual(deepLines(md), [], `${index}: no line of an ordinary file masked: ${JSON.stringify(md.slice(0, 80))}`);
  assert.equal(JSON.stringify(parseMarkdown(md).tree), JSON.stringify(parseTree(md)), `${index}: parseTree's very tree: ${JSON.stringify(md.slice(0, 80))}`);
  trees++;
}

// ---------- a run's pairs inside a pair: those of the part alone (render.mjs reads a format's inside off the run's table) ----------
let parts = 0;
{
  const VALUES = ["<b>", "</b>", "<i>", "</i>", "<span>", "</span>", "<B>", "</b >", "<kbd>", "</kbd>", "<br>", "<!-- c -->", '<span title="x">'];
  for (let round = 0; round < 20000; round++) {
    const nodes = Array.from({ length: 1 + random(40) }, () => (random(6) ? { type: "html", value: pick(VALUES) } : { type: "text", value: "w" }));
    const all = closingsOf(nodes);
    all.forEach((close, index) => {
      if (close <= index) return;
      const alone = closingsOf(nodes.slice(index + 1, close));
      const read = alone.map((_, at) => {
        const paired = all[index + 1 + at];
        return paired >= 0 && paired < close ? paired - index - 1 : -1;
      });
      assert.deepEqual(read, alone, JSON.stringify(nodes.map((node) => node.value)));
      parts++;
    });
  }
}

// ---------- the line bound ----------
{
  const masked = (md) => deepLines(md).map(([start, end]) => md.slice(start, end));
  const K = MARKDOWN_DEEPEST;
  assert.deepEqual(masked(`${"> ".repeat(K)}x\n`), [], `${K} > on a line: within the line bound`);
  assert.deepEqual(masked(`${"> ".repeat(K + 1)}x\n`), [`${"> ".repeat(K + 1)}x`], `${K + 1}: masked, from its first marker to its end`);
  assert.deepEqual(masked(`${"- ".repeat(K + 1)}x\n`).length, 1, "list markers");
  assert.deepEqual(masked(`${"1. ".repeat(K + 1)}x\n`).length, 1, "ordered markers");
  assert.deepEqual(masked(`${"> - ".repeat(65)}x\n`).length, 1, "quotes and items");
  assert.deepEqual(masked(`  ${" ".repeat(2 * K)}- x\n`).length, 1, "an item past as many items of indentation");
  assert.deepEqual(masked(`${"\t".repeat(K / 2)}- x\n`).length, 1, "tabs, four columns each");
  assert.deepEqual(masked(`${" ".repeat(2 * K)}x\n`), [], "indentation and no marker: it opens nothing");
  assert.deepEqual(masked(`- ${" ".repeat(4 * K)}- x\n`), [], "spaces after a list marker are its item's, no container's");
  assert.deepEqual(masked(`a ${"*".repeat(MARKDOWN_RUN_MOST + 1)}b\n`).length, 1, `a run of ${MARKDOWN_RUN_MOST + 1} *`);
  assert.deepEqual(masked(`a ${"_".repeat(MARKDOWN_RUN_MOST + 1)}b\n`).length, 1, "of _");
  assert.deepEqual(masked(`a ${"*".repeat(MARKDOWN_RUN_MOST)}b\n`), [], `${MARKDOWN_RUN_MOST}: within`);
  assert.deepEqual(masked(`${"*".repeat(1000)}\n- ${"- ".repeat(5)}${"-".repeat(1000)}\n`), [], "thematic breaks, in an item too");
  assert.deepEqual(masked(`${"*".repeat(MARKDOWN_RUN_MOST + 1)} ${"_".repeat(MARKDOWN_RUN_MOST + 1)}\n`).length, 1, "runs of * and of _ in one line: no thematic break");
  // A thematic break of many runs each past the most (the review: each run read the line to its end, 43 s for one line of
  // 15,000 runs of 129 *): the line is asked once a character, linear.
  for (const prefix of ["", "- "]) {
    const runs = `${prefix}${`${"*".repeat(MARKDOWN_RUN_MOST + 1)} `.repeat(15000)}`.trimEnd();
    const at = performance.now();
    const found = deepLines(`前一段。\n\n${runs}\n\n后一段。\n`);
    const ms = performance.now() - at;
    assert.deepEqual(found, [], `a thematic break of 15,000 runs${prefix ? ", in an item" : ""}: no line masked`);
    assert.ok(ms < 1000, `15,000 runs of ${MARKDOWN_RUN_MOST + 1} * (${Math.round(runs.length / 1024)} KB) in one line read in ${Math.round(ms)} ms`);
  }
  // A footnote's label as micromark reads it, or more (the review: [^\]]:, a no-break space's and an ideographic space's labels
  // went uncounted, and 20,000 of them in a line nested 20,000 footnotes in micromark, 3.4 s; 100,000 60 s): every label
  // micromark-extension-gfm-footnote reads as one, the line of 129 of them masked; random labels of the characters it treats
  // apart from the rest, and the longest it reads.
  // Whether micromark reads all of `label` as a footnote's (its definition's paragraph just past the label and ": ").
  const readsLabel = (label) => {
    const definition = parseTree(`[^${label}]: x\n`).children[0];
    return definition?.type === "footnoteDefinition" && definition.children[0]?.position.start.offset === label.length + 5;
  };
  for (const label of ["\\]", "\u00a0", "\u3000", "a\\[b", "\\\\", "\u2028", "x".repeat(999), `${"x".repeat(997)}\\]`]) {
    assert.ok(readsLabel(label), `micromark reads [^${JSON.stringify(label).slice(0, 20)}]: as a footnote's`);
    assert.equal(masked(`${`[^${label}]: `.repeat(K + 1)}x\n`).length, 1, `129 labels [^${JSON.stringify(label).slice(0, 20)}]: in a line: masked`);
  }
  const LABEL_CHARACTERS = ["a", "\\", "[", "]", " ", "\t", "\u00a0", "\u3000", "\u2028", ":", "^", "*", "é", "\u{1F600}"];
  let labels = 0;
  for (let round = 0; round < 4000; round++) {
    const label = Array.from({ length: 1 + random(6) }, () => pick(LABEL_CHARACTERS)).join("");
    if (!readsLabel(label)) continue;
    assert.equal(masked(`${`[^${label}]: `.repeat(K + 1)}x\n`).length, 1, `the label ${JSON.stringify(label)}, which micromark reads: counted`);
    labels++;
  }
  assert.ok(labels > 500, `${labels} random labels micromark reads`);
  const front = `---\nlist:\n${Array.from({ length: 3 }, () => `  ${"- ".repeat(K + 5)}x`).join("\n")}\n---\n\n${"> ".repeat(K + 1)}x\n`;
  assert.deepEqual(masked(front), [`${"> ".repeat(K + 1)}x`], "nothing of the front matter, the line after it");
  const crlf = `a\r\n${"> ".repeat(K + 1)}x\r\nb\rc\n`;
  const lines = deepLines(crlf);
  assert.equal(maskLines(crlf, lines), `a\r\n${"x".repeat(2 * K + 3)}\r\nb\rc\n`, "masked: an x for each code unit, the line endings kept");
  assert.equal(maskLines("中文", []), "中文");
}

// ---------- each shape past the bound: a grey block, the blocks beside it as they were ----------
// What a shape makes of n; and at what n it is one level past the bound (the tree's depth: a quote one level, a list two, a
// format one, a pair of the file's HTML one; a run of * past the most masked).
const SHAPES = {
  formats: (n) => `${"<b>".repeat(n)}x${"</b>".repeat(n)}`,
  stars: (n) => `${"*".repeat(n)}x${"*".repeat(n)}`,
  quotes: (n) => `${"> ".repeat(n)}x`,
  lists: (n) => `${"- ".repeat(n)}x`,
  ordered: (n) => `${"1. ".repeat(n)}x`,
  indented: (n) => Array.from({ length: n }, (_, level) => `${"  ".repeat(level)}- x`).join("\n"),
  quoteLines: (n) => Array.from({ length: n }, (_, level) => `${">".repeat(level + 1)} x`).join("\n"),
  emphasis: (n) => `${"*a ".repeat(n)}x${" b*".repeat(n)}`,
  cell: (n) => `| a |\n| - |\n| ${"*a ".repeat(n)}x${" b*".repeat(n)} |`,
  footnote: (n) => `[^1]: ${"> ".repeat(n)}x`,
  footnoteList: (n) => `[^1]: ${"- ".repeat(n)}x`,
  footnoteLabels: (n) => `${"[^\\]]: ".repeat(n)}x`,
  footnoteSpaces: (n) => `${Array.from({ length: n }, (_, index) => (index % 2 ? "[^\u3000]: " : "[^\u00a0]: ")).join("")}x`,
  mixed: (n) => `${"> - ".repeat(Math.ceil(n / 3))}${"**a ~~b ".repeat(n)}x${" b~~ a**".repeat(n)}`,
  wide: (n) => `${"<b>".repeat(n)}${"<kbd>k</kbd>".repeat(6 * n)}${"</b>".repeat(n)}`,
};
const PAST = { formats: 127, stars: MARKDOWN_RUN_MOST + 1, quotes: 127, lists: 64, ordered: 64, indented: 64, quoteLines: 127, emphasis: 127, cell: 125, footnote: 126, footnoteList: 63, footnoteLabels: 127, footnoteSpaces: 127 };
const fileOf = (shape, n) => `# 深\n\n前一段的字。\n\n${SHAPES[shape](n)}\n\n后一段的字。\n${shape === "footnote" ? "\n脚注在这[^1]。\n" : ""}`;
const deepIn = (md, shown, shape, n) => {
  const units = shown.units.filter((unit) => unit.type === "deep");
  assert.equal(units.length, 1, `${shape} ${n}: one block past the bound`);
  assert.match(shown.text, DEEP_BLOCK, `${shape} ${n}: a read-only block, its grey line`);
  assert.equal(md.slice(units[0].start, units[0].end), SHAPES[shape](n), `${shape} ${n}: its unit the block's source exactly`);
  assert.ok(!shown.text.includes("<b><b>") && !/(?:<blockquote[^>]*>\s*){3}/.test(shown.text), `${shape} ${n}: nothing of it shown`);
};
const edited = (md, shown, label) => {
  const result = shown.text.replace("后一段的字。", "后一段的字，改过。");
  const written = put(md, shown, result);
  assert.ok(!written.refused, `${label}: ${JSON.stringify(written.refused)}`);
  assert.equal(written.file, md.replace("后一段的字。", "后一段的字，改过。"), `${label}: the paragraph beside it written alone, the block byte for byte`);
  return written;
};
const timed = (run) => {
  const at = performance.now();
  const value = run();
  return { value, ms: performance.now() - at };
};
// At the bound: one level within shown as it was, one past grey.
for (const [shape, past] of Object.entries(PAST)) {
  const within = view(fileOf(shape, past - 1), options());
  assert.equal(within.units.filter((unit) => unit.type === "deep").length, 0, `${shape} ${past - 1}: within, shown`);
  assert.equal(shownSource(within.text).text, within.text, `${shape} ${past - 1}: the editor's fixed point`);
  const md = fileOf(shape, past);
  const shown = view(md, options());
  deepIn(md, shown, shape, past);
  assert.equal(shownSource(shown.text).text, shown.text, `${shape} ${past}: the editor's fixed point`);
  assert.deepEqual(scan(shown.text).locks, [], `${shape} ${past}: no text block locked`);
  edited(md, shown, `${shape} ${past}`);
}
// What the line bound cannot tell, reading no Markdown: a fenced code block holding a line of more markers than the bound is read
// as deep too (its source as it was, the blocks beside it written); none of the 30,575 Markdown files measured has one.
{
  const md = `前一段的字。\n\n\`\`\`\n${"> ".repeat(MARKDOWN_DEEPEST + 1)}代码里的引用号\n\`\`\`\n\n后一段的字。\n`;
  const shown = view(md, options());
  const unit = shown.units.find((each) => each.type === "deep");
  assert.ok(unit && md.slice(unit.start, unit.end).startsWith("```\n> > ") && md.slice(unit.start, unit.end).endsWith("```"), "the code block: deep, whole");
  edited(md, shown, "a code block past the line bound");
}
// A medium size, here.
for (const [shape, n] of [["formats", 3000], ["stars", 3000], ["quotes", 3000], ["lists", 3000], ["ordered", 3000], ["indented", 300], ["quoteLines", 300], ["emphasis", 400], ["cell", 400], ["footnote", 3000], ["footnoteList", 3000], ["footnoteLabels", 3000], ["footnoteSpaces", 3000], ["mixed", 300], ["wide", 300]]) {
  const md = fileOf(shape, n);
  const { value: shown, ms } = timed(() => view(md, options()));
  deepIn(md, shown, shape, n);
  assert.ok(ms < 3000, `${shape} ${n}: ${Math.round(ms)} ms`);
  edited(md, shown, `${shape} ${n}`);
}

// Large, each in a process of its own with a heap of 1.5 GB (the case the review found filled one: 2,500 <b> around 15,000
// <kbd>, gone at 1.5 GB with exit code 134 before). Its view and a write beside it, the time each took.
const CHILD = `
const [root, shape, n] = process.argv.slice(1);
const { put, view } = await import(new URL("src/formats/markdown/index.mjs", root));
const SHAPES = { ${Object.entries(SHAPES).map(([name, make]) => `${JSON.stringify(name)}: ${make.toString()}`).join(", ")} };
const md = \`# 深\\n\\n前一段的字。\\n\\n\${SHAPES[shape](Number(n))}\\n\\n后一段的字。\\n\`;
let at = performance.now();
const shown = view(md, { doc: "abcd1234", name: "note.md" });
const viewed = performance.now() - at;
at = performance.now();
const written = put(md, shown, shown.text.replace("后一段的字。", "后一段的字，改过。"));
console.log(JSON.stringify({ bytes: md.length, viewed, put: performance.now() - at, deep: shown.units.filter((unit) => unit.type === "deep").length, grey: shown.text.includes('data-md-kind="deep"'), kept: written.file === md.replace("后一段的字。", "后一段的字，改过。") }));
`;
const large = [];
for (const [shape, n, most] of [
  ["formats", 20000, 5000], ["stars", 200000, 5000], ["quotes", 20000, 5000], ["lists", 20000, 5000], ["ordered", 20000, 5000],
  ["indented", 1000, 8000], ["quoteLines", 1000, 8000], ["emphasis", 2000, 15000], ["footnote", 20000, 5000], ["footnoteList", 20000, 5000], ["footnoteLabels", 20000, 5000], ["footnoteSpaces", 20000, 5000],
  ["wide", 2500, 8000],
]) {
  const child = spawnSync(process.execPath, ["--max-old-space-size=1536", "--input-type=module", "-e", CHILD, `${pathToFileURL(projectRoot).href}/`, shape, String(n)], { encoding: "utf8", timeout: 120000 });
  assert.equal(child.status, 0, `${shape} ${n}: the process ended well (${child.status} ${child.signal ?? ""}: ${child.stderr.slice(-400)})`);
  const said = JSON.parse(child.stdout.trim().split("\n").at(-1));
  assert.ok(said.deep === 1 && said.grey && said.kept, `${shape} ${n}: ${JSON.stringify(said)}`);
  assert.ok(said.viewed + said.put < most, `${shape} ${n} (${Math.round(said.bytes / 1024)} KB): view ${Math.round(said.viewed)} ms, put ${Math.round(said.put)} ms`);
  large.push(`${shape} ${Math.round(said.bytes / 1024)} KB ${Math.round(said.viewed)}+${Math.round(said.put)} ms`);
}

// ---------- through the page: the block's source byte for byte ----------
const DEEP = SHAPES.quotes(500);
const MD = `# 深\n\n前一段的字。\n\n${DEEP}\n\n后一段的字。\n`;
let lastStudio = null;
function studio(md) {
  lastStudio?.window?.close();
  const state = { md, removed: new Map() };
  lastStudio = state;
  state.view = view(state.md, options());
  const { html, map } = instrument(state.view.text);
  state.window = new JSDOM(html).window;
  const { document: page } = state.window;
  const baselines = new Map();
  for (const each of map.blocks) baselines.set(each.id, prepareBlock(page.querySelector(`[data-ge-block="${each.id}"]`), each));
  let layout = captureLayout(page, map);
  Object.assign(state, { document: page, map, baselines });
  state.commits = createCommits({ root: page, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  state.opening = state.view.text;
  state.commit = () => {
    const built = state.commits.build();
    if (!built) return null;
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
    const written = put(state.md, state.view, receipt.text, { removed: state.removed });
    state.last = { receipt, written };
    if (!written.refused) {
      state.md = written.file;
      state.view = written.view;
      state.commits.apply(built.pending, receipt);
      state.opening = written.view.text;
    }
    return state.last;
  };
  state.host = (words) => [...page.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  state.unit = (words) => state.host(words).closest("[data-ge-unit]");
  state.deep = () => page.querySelector(".doc-md-limit").parentElement;
  return state;
}
{
  const typed = studio(MD);
  assert.equal(typed.deep().getAttribute("data-md-kind"), "deep");
  typed.host("后一段").textContent = "后一段的字，改过。";
  assert.ok(!typed.commit().written.refused);
  assert.equal(typed.md, MD.replace("后一段的字。", "后一段的字，改过。"), "the paragraph beside it typed: only its words");
  typed.host("前一段").textContent = "前一段。";
  assert.ok(!typed.commit().written.refused);
  assert.equal(typed.md, MD.replace("后一段的字。", "后一段的字，改过。").replace("前一段的字。", "前一段。"), "and the one before it");

  const moved = studio(MD);
  moved.unit("后一段").after(moved.deep());
  assert.ok(!moved.commit().written.refused, JSON.stringify(moved.last.written.refused));
  assert.equal(moved.md, `# 深\n\n前一段的字。\n\n后一段的字。\n\n${DEEP}\n`, "moved whole: its source as written");

  const changed = studio(MD);
  changed.deep().querySelector(".doc-md-limit").textContent = "写进提示里的字";
  const answer = changed.commit();
  assert.ok(!answer || answer.written.refused?.some((each) => each.reason === "readonly"), `its inside changed: nothing to write (${JSON.stringify(answer?.written.refused)})`);
  assert.equal(changed.md, MD, "nothing written");
  changed.host("后一段").textContent = "后一段的字，又改过。";
  const beside = changed.commit();
  assert.ok(beside && !beside.written.refused, JSON.stringify(beside?.written.refused));
  assert.equal(changed.md, MD.replace("后一段的字。", "后一段的字，又改过。"), "the words beside it written alone");

  const undone = studio(MD);
  const main = undone.document.querySelector("main");
  const children = [...main.childNodes];
  removeUnit(undone.deep());
  assert.ok(!undone.commit().written.refused);
  assert.equal(undone.md, "# 深\n\n前一段的字。\n\n后一段的字。\n", "deleted: its lines and the blank line after them");
  main.replaceChildren(...children);
  assert.ok(!undone.commit().written.refused, JSON.stringify(undone.last.written.refused));
  assert.equal(undone.md, MD, "put back: byte for byte");
  lastStudio?.window?.close();
}

// ---------- gallery check says it; gallery read --format markdown gives it as it is ----------
{
  const shown = view(MD, options());
  const found = markdownFindings(parseMarkdown(MD), shown).filter((each) => each.message.includes("嵌套"));
  assert.equal(found.length, 1, "gallery check: one note of it");
  assert.equal(MD.slice(found[0].start, found[0].end), DEEP, "at the block");
  assert.equal(found[0].message, `嵌套太深的块在 Gallery 里改不了（超过 ${MARKDOWN_DEEPEST} 层，页面上只显示一行灰色的提示，原文不动）：读者只能整块移动或删除`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-deep-"));
  try {
    const file = path.join(dir, "deep.md");
    fs.writeFileSync(file, MD);
    const run = (...args) => spawnSync(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), ...args], { encoding: "utf8", env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_LANGUAGE: "zh" }, timeout: 60000 });
    const read = run("read", file, "--format", "markdown");
    assert.equal(read.status, 0, read.stderr);
    assert.ok(read.stdout.includes(DEEP), "gallery read --format markdown: the block as the file has it");
    const check = run("check", file);
    assert.match(check.stdout + check.stderr, new RegExp(`超过 ${MARKDOWN_DEEPEST} 层`), "gallery check: says it");
    assert.equal(fs.readFileSync(file, "utf8"), MD, "neither command wrote the file");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log(`markdown-deep: ${trees} files within the bound read into parseTree's tree, nothing masked; ${parts} pairs' insides paired as alone; at the bound one level within shown and one past grey for ${Object.keys(PAST).length} shapes; large in 1.5 GB: ${large.join(", ")}; through the page and the commands byte for byte.`);

import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { shownSource } from "../../src/editor/source/natural.mjs";
import { newNames } from "../../src/shared/new-names.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { mappedView } from "../../src/editor/source/in-place/map.mjs";
import { inPlacePut, wholePut } from "../../src/editor/source/in-place/put.mjs";
import { tokenDiff } from "../../src/editor/source/in-place/diff.mjs";
import { rewroteOf } from "../../src/editor/formats.mjs";
import { FINISH, closePages, measure, studio, typeAfter } from "../measure/html-put-pages.mjs";
import { removeUnit } from "./page-harness.mjs";

// The in-place write of Gallery HTML (src/editor/source/in-place/, G5;
// docs/editor.md "Writing back in place"), the gate:
//   1. every rule of natural HTML and every old name changes the text by splices alone: on tests/fixtures/gallery-html/
//      (rules.html holds one of each rule; a rule naturalize gains with no sample there fails here) and the skill's example,
//      the map makes the view (mappedView's text = shownSource's) and every character it copies is the file's;
//   2. the page's edits (tests/measure/html-put-pages.mjs: words typed, a 批注's id, runs of random edits) on each fixture:
//      the three counts of every format's write-back (正确写回率, 安全拒绝率, 静默损坏率: the last 0), every file written in
//      place opening as the whole put's view, no block the commit did not touch losing its bytes but where the design couples
//      it (a caption's table, a task list, a block moved), a document of the kit's markup written as the whole put writes it;
//   3. the edges: a card written outside main edited where the file has it, a BOM and CRLF kept, old names kept outside
//      what changed, a stale map refused (the refusal's shape the service's), the rules a write rewrote.

const FIXTURES = path.join(projectRoot, "tests", "fixtures", "gallery-html");
const fixture = (name) => fs.readFileSync(path.join(FIXTURES, name), "utf8");
const corpus = [
  ...fs.readdirSync(FIXTURES).filter((name) => name.endsWith(".html")).sort().map((name) => ({ name, file: path.join(FIXTURES, name) })),
  { name: "example-report.html", file: path.join(projectRoot, "skills", "gallery", "references", "example-report.html") },
  { name: "component-catalog", file: path.join(projectRoot, "tests", "fixtures", "component-catalog", "doc.html") },
];

// ---------- 1. the splice discipline ----------
{
  const natural = fs.readFileSync(path.join(projectRoot, "src", "editor", "source", "natural.mjs"), "utf8");
  // The rules naturalize names: change(node, "rule") and { rule: "…" }; the inline elements by their tags (their change(node, tag)).
  const named = new Set([...natural.matchAll(/change\([^;]*?, "([a-z][a-z -]+)"/g), ...natural.matchAll(/rule: "([a-z][a-z -]+)"/g)].map((match) => match[1]));
  const INLINE = ["mark", "del", "strike", "ins", "kbd", "samp", "tt", "var", "small", "q", "abbr", "cite", "dfn", "time", "bdi", "data", "span", "font"];
  for (const tag of INLINE) named.add(tag);
  // A rule written another way than these (a count changed) is one this gate does not see yet: add its sample to rules.html and its name here.
  assert.equal((natural.match(/\bchange\(/g) ?? []).length, 24, "naturalize's change() calls: a new rule needs its sample in tests/fixtures/gallery-html/rules.html");
  assert.equal((natural.match(/rule: "/g) ?? []).length, 7, "naturalize's rules pushed by name: a new one needs its sample in rules.html");
  const seen = new Set();
  for (const { name, file } of corpus) {
    const source = fs.readFileSync(file, "utf8");
    const shown = shownSource(source, { finish: FINISH });
    const mapped = mappedView(source, { finish: FINISH });
    assert.equal(mapped.text, shown.text, `${name}: the map makes the view`);
    let bad = 0;
    for (let i = 0; i < mapped.text.length; i++) if (mapped.origin[i] >= 0 && source[mapped.origin[i]] !== mapped.text[i]) bad++;
    assert.equal(bad, 0, `${name}: every character the map copies is the file's`);
    for (const change of shown.changes) seen.add(change.rule);
  }
  const missing = [...named].filter((rule) => !seen.has(rule));
  assert.deepEqual(missing, [], `rules with no sample in tests/fixtures/gallery-html/: ${missing.join(", ")}`);
  // The old names (newNames' edits): the map of a file in them makes its view too, and says each edit.
  const old = fixture("old-names.html");
  const edits = [];
  const made = newNames(old, { edits });
  assert.ok(edits.length > 5 && made !== old, "old-names.html holds old names");
  let rebuilt = old;
  for (const { start, end, text } of [...edits].sort((a, b) => b.start - a.start)) rebuilt = rebuilt.slice(0, start) + text + rebuilt.slice(end);
  assert.equal(rebuilt, made, "newNames says the edits it made");
}

// ---------- 2. the page's edits on the corpus ----------
const totals = { commits: 0, written: 0, refused: 0, corrupt: 0, linesWhole: 0, linesInPlace: 0, lostUncoupled: 0 };
for (const { name, file } of corpus) {
  const original = fs.readFileSync(file, "utf8");
  const records = measure(original, name, { runs: 2, steps: 6, words: 10, annotations: 5, seed: 20261207 + name.length });
  const errors = records.filter((record) => record.error);
  assert.deepEqual(errors.map((record) => `${record.label}: ${record.error}`), [], `${name}: the page's edits run`);
  const commits = records.filter((record) => !record.session && !record.error);
  const refused = commits.filter((record) => record.refused);
  const written = commits.filter((record) => !record.refused);
  const corrupt = written.filter((record) => !record.sameView);
  // Block by block (the first review's low 5): a lost untouched block that is none of a coupled element counts, whatever else the commit coupled.
  const lost = written.filter((record) => record.lostUncoupled > 0 && !/move/i.test(record.op ?? ""));
  totals.commits += commits.length;
  totals.written += written.length;
  totals.refused += refused.length;
  totals.corrupt += corrupt.length;
  totals.lostUncoupled += lost.length;
  totals.linesWhole += written.reduce((sum, record) => sum + record.whole.lines, 0);
  totals.linesInPlace += written.reduce((sum, record) => sum + record.inplace.lines, 0);
  assert.equal(corrupt.length, 0, `${name}: a file written in place opens as the whole put's view (${corrupt.map((record) => record.label).join("; ")})`);
  assert.deepEqual(lost.map((record) => `${record.label}: ${record.lostPieces.join(" | ").slice(0, 300)}`), [], `${name}: no untouched block loses its bytes`);
  // The corpus's refusals: none (a refusal is safe, and counted; this corpus has none to show).
  assert.deepEqual(refused.map((record) => `${record.label}: ${record.refused}`), [], `${name}: every commit written in place`);
  // A document of the kit's markup (its view the file): written as the whole put writes it.
  if (shownSource(original, { finish: FINISH }).text === original) for (const record of written) assert.equal(record.inplace.lines, record.whole.lines, `${name} ${record.label}: the kit's markup written as the whole put writes it`);
}
assert.ok(totals.commits > 150, `enough commits (${totals.commits})`);
assert.ok(totals.linesInPlace < totals.linesWhole / 2, `the lines written in place (${totals.linesInPlace}) well below the whole put's (${totals.linesWhole})`);

// ---------- 3. the edges ----------
// A card written outside main: shown at main's end, edited there, written where the file has it.
{
  const source = fixture("card-outside.html");
  const s = studio(source, "card-outside");
  assert.ok(typeAfter(s, "一次完整的实验记录", "（改）"), "the card's paragraph is on the page");
  const record = s.commit("card outside main");
  assert.ok(record && !record.refused && record.sameView, JSON.stringify(record?.refusedAt ?? null));
  const at = source.indexOf("</main>");
  assert.ok(record.splices.every(({ start }) => start > at), "written after </main>, where the card is in the file");
  assert.ok(s.source.indexOf("实验记录（改）") > s.source.indexOf("</main>"), "the card stays outside main");
  assert.equal(s.source.slice(0, at), source.slice(0, at), "main as the Agent wrote it");
  closePages();
}
// A BOM and CRLF line endings kept; only the paragraph typed in changes.
{
  const source = fixture("crlf-natural.html");
  assert.ok(source.startsWith("﻿") && source.includes("\r\n"));
  const typeIn = (words) => {
    const s = studio(source, "crlf-natural");
    assert.ok(typeAfter(s, words, "（改）"));
    return { s, record: s.commit("crlf") };
  };
  const { s, record } = typeIn("最后一段");
  assert.ok(record && !record.refused && record.sameView);
  assert.ok(s.source.startsWith("﻿"), "the BOM kept");
  assert.equal(s.source.split("\r\n").length, source.split("\r\n").length, "every CRLF kept");
  assert.equal(s.source.replace(/\r\n/g, "").includes("\n"), false, "no bare LF written");
  assert.equal(record.inplace.lines, 2, "one line changed");
  // In a tab of a Sheet area written the short way: the area's frame (its row of tabs, its panels' tags) written in the
  // kit's markup, its blocks as they are (the design's frame step): far less than the whole file.
  const sheet = typeIn("按月汇总").record;
  assert.ok(sheet && !sheet.refused && sheet.sameView && sheet.steps.includes("frame") && sheet.inplace.lines < sheet.whole.lines / 2, JSON.stringify(sheet?.steps));
  assert.ok(sheet.splices.every(({ text }) => !text.includes("准备的") && !/\n/.test(text.replace(/\r\n/g, ""))), "its blocks' words untouched, CRLF kept");
  closePages();
}
// Old names kept outside what changed; the block written is in the new names.
{
  const source = fixture("old-names.html");
  const s = studio(source, "old-names");
  assert.ok(typeAfter(s, "第二节最后一段", "（改）"));
  const record = s.commit("old names");
  assert.ok(record && !record.refused && record.sameView);
  assert.ok(s.source.includes('<main class="report-page" data-report-id="old-names">') && s.source.includes('<p class="report-note">一段小字说明。</p>'), "the old names outside the edit kept");
  assert.ok(/<p data-block-id="[a-z0-9]{8}">第二节最后一段（改）。<\/p>/.test(s.source), "the paragraph edited");
  assert.ok(record.inplace.lines <= 4, `a line or two (${record.inplace.lines})`);
  closePages();
}
// An id the file spells as an old name keeps that spelling in a block the write touches (the view has it new: written so,
// id="doc-note" no longer met href="#report-note", aria-describedby and the <style> of the blocks not touched; the scenario
// renamedReport), and a reference the write makes to it is spelled as the file spells the id; one to no such id as the view has it.
{
  const source = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>旧的 id</title><style>#report-note { color: gray; }</style></head>
<body>
  <main class="report-page">
    <header class="report-header"><h1 class="report-title">旧的 id</h1></header>
    <section class="report-section">
      <h2 id="own-results">结果</h2>
      <p>见<a href="#own-results">结果</a>和<a href="#report-note">说明</a>。</p>
      <p class="report-note" id="report-note">说明的文字</p>
      <div class="mine" role="note" aria-describedby="report-note own-results">自己的</div>
    </section>
  </main>
</body>
</html>
`;
  const s = studio(source, "old-ids");
  assert.ok(typeAfter(s, "说明的", "新"));
  const record = s.commit("an old id's block");
  assert.ok(record && !record.refused && record.sameView, JSON.stringify(record));
  assert.match(s.source, /<p class="doc-note" id="report-note" data-block-id="[a-z0-9]{8}">说明的新文字<\/p>/, "the block written in the new names but its id, as the file spells it");
  assert.ok(s.source.includes('<a href="#report-note">说明</a>') && s.source.includes('aria-describedby="report-note own-results"') && s.source.includes("#report-note { color: gray; }"), "what names it as written: they meet");
  assert.ok(!s.source.includes('id="doc-note"') && !s.source.includes("#doc-note") && !s.source.includes('"doc-note '), "no id or reference spelled doc-note");
  closePages();
  // A link to it the write makes: #report-note, as the file's id; one to an id the file does not spell so (#doc-callout) as the view has it.
  const view = shownSource(source, { finish: FINISH }).text;
  const linked = view.replace('和<a href="#doc-note">说明</a>。', '和<a href="#doc-note">说明</a>，另见<a href="#doc-note">此处</a>和<a href="#doc-callout">别处</a>。');
  assert.notEqual(linked, view);
  const out = inPlacePut(source, { text: view }, linked, { finish: FINISH });
  assert.ok(!out.refused && out.view.text === FINISH(linked), JSON.stringify(out.refused));
  assert.ok(out.file.includes('，另见<a href="#report-note">此处</a>和<a href="#doc-callout">别处</a>。'), out.file.match(/<p>见[^\n]*/)?.[0]);
  assert.equal(shownSource(out.file, { finish: FINISH }).text, FINISH(linked), "the file so spelled shows as the commit's view");
}
// A map that is not of the view the caller holds: refused, nothing written, the refusal the service's (withoutRefused).
{
  const source = fixture("hand-natural.html");
  const view = shownSource(source, { finish: FINISH }).text;
  const out = inPlacePut(source, { text: view }, view.replace("本季度收入", "本季度营收"), { finish: FINISH, mapped: mappedView(fixture("rules.html"), { finish: FINISH }) });
  assert.ok(out.refused && out.refused.length === 1, JSON.stringify(out));
  assert.deepEqual(out.refused[0], { block: null, unit: null, reason: "html", why: "stale" });
  // Nothing changed: the file as it is; a file that is its view: the whole put's text.
  assert.equal(inPlacePut(source, { text: view }, view, { finish: FINISH }).same, true);
  const kit = fs.readFileSync(path.join(projectRoot, "tests", "fixtures", "component-catalog", "doc.html"), "utf8");
  const typed = kit.replace("</main>", "<p>新的一段。</p>\n</main>");
  const whole = wholePut(kit, { text: kit }, typed, { finish: FINISH });
  assert.equal(inPlacePut(kit, { text: kit }, typed, { finish: FINISH }).file, whole.file);
}
// What a write rewrote of the Agent's natural HTML: the rules whose lines a splice touches.
{
  const file = "a\nb\nc\nd\n";
  const changes = [{ line: 1, rule: "x" }, { line: 2, rule: "y" }, { line: 4, rule: "z" }];
  assert.deepEqual(rewroteOf(file, changes, [{ start: 2, end: 3 }]).map((change) => change.rule), ["y"]);
  assert.deepEqual(rewroteOf(file, changes, [{ start: 0, end: 4 }]).map((change) => change.rule), ["x", "y"]);
  assert.deepEqual(rewroteOf(file, changes, []), []);
}
// The diff's hunks: a word typed in a long paragraph is a small hunk, a block moved a deletion and an insertion.
{
  const a = "<p>one two three four five</p>\n<p>six</p>\n<p>seven</p>";
  const hunks = tokenDiff(a, a.replace("three", "three and a half"));
  assert.equal(hunks.length, 1);
  assert.ok(hunks[0].aEnd - hunks[0].aStart <= "three".length + 1, JSON.stringify(hunks));
  const moved = tokenDiff(a, "<p>six</p>\n<p>one two three four five</p>\n<p>seven</p>");
  assert.ok(moved.length >= 1 && moved.every((hunk) => hunk.aEnd - hunk.aStart <= 40), JSON.stringify(moved));
}

// A block deleted whose neighbours share its tokens (rules.html: three paragraphs of words and 、 between them, the one
// above natural HTML): the deletion slid to the block's own edges (diff.mjs slid), its tail and the next one's start never
// taken for it, so the paragraph above, untouched, keeps its bytes (it was rewritten in the kit's markup before, 2a).
{
  const source = fs.readFileSync(path.join(projectRoot, "tests", "fixtures", "gallery-html", "rules.html"), "utf8");
  const s = studio(source, "rules-slide");
  const unit = [...s.document.querySelectorAll("main [data-ge-unit]")].find((node) => node.textContent.startsWith("红字"));
  removeUnit(unit);
  const record = s.commit("delete beside");
  assert.ok(record && !record.refused && record.sameView, JSON.stringify(record));
  const above = '<p><small>小字</small>、<q>引语</q>、<abbr title="全称">缩写</abbr>、<cite>书名</cite>、<dfn>定义</dfn>、<time datetime="2026-12-07">今天</time>、<bdi>双向</bdi>、<data value="7">七</data>。</p>';
  assert.ok(s.source.includes(above) && !s.source.includes("红字"), s.source.slice(s.source.indexOf("<section"), s.source.indexOf("</section>")));
  assert.equal(record.lostInplace, 0, JSON.stringify(record.lostPieces));
  closePages();
}

const rate = (n) => `${((100 * n) / totals.commits).toFixed(1)}%`;
console.log(`Checked the in-place write of Gallery HTML: every rule of natural HTML and every old name a splice (${corpus.length} documents), then ${totals.commits} commits of the page's edits: written in place ${totals.written} (${rate(totals.written)}), refused safely ${totals.refused} (${rate(totals.refused)}), silently corrupted ${totals.corrupt} (${rate(totals.corrupt)}), lines ${totals.linesWhole} (whole) -> ${totals.linesInPlace} (in place), no untouched block lost outside the design's couplings; a card outside main, a BOM and CRLF, old names (an id spelled as one kept so where a write names it), a stale map, the rules rewritten, the diff's hunks, a deletion slid to its block's edges.`);

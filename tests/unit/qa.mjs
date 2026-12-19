import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import {
  ADVICE, CODE_SIDEWAYS, KINDS, MOVED_PART, MOVED_WHOLE, NEIGHBOUR_EDGE, PICTURED_INFO, SCROLLS, adoptIdless, missedWidths, adviceOf, baselineOf, baselineSaid, blocksOf, blocksToPicture, describeLooks, disclosuresSaid, pageOf, seenOf,
  findingLevel, layoutNotesOf, levelOf, movedBlocks, movedClips, nextBaseline, picturedAt, picturesSaid, placeOf, rankOf, readBaseline, sourceIndex, timeOf, urlName,
  wordsOf, inventory, notPicturedLine, startFailure, unopenedSaid,
  CHANGED_PICTURES,
} from "../../src/cli/qa.mjs";
import { exportedSource } from "../../src/editor/source.mjs";
import { noteInWords } from "../../src/shared/qa-levels.mjs";
import { withExportPolicy } from "../../src/render/pipeline.mjs";
import { checkPanel } from "../../src/render/preview-checks.mjs";
import { exportSourceOf, sourceMeta } from "../../src/shared/export-wrap.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { cellColumns } from "../../src/shared/table-hides.mjs";
import { slotsOf } from "../../src/shared/table-slots.mjs";
import { startBrowser } from "../../src/transfer/browser.mjs";
import { newNames } from "../../src/shared/new-names.mjs";

// The look engine of gallery check (src/cli/qa.mjs: gallery qa itself is retired, 0.5.0; docs/render.md "Quality check"), and
// the preview's note (src/cli/preview.mjs): the levels of the findings (a table's columns and rows out of sight, and a
// code or formula block that scrolls, warn only where a reader has room for them; the kit's
// data-missing fails, its notes of a table's columns and rows are those columns and rows, its other
// notes are info; a drawing's text its viewBox scales below 11px warns), the sha256 an export says of the file it was made from,
// the blocks pictured (what the Agent draws first, then columns and other figures, then tables; a card
// in another folded into its picture; the moved first, each with its neighbours; the blocks changed
// and the cards not changed in groups of their own; every card when the report's script or style
// changed) and what is kept of them for the next run (blocks.json read whatever it holds, a table chart's card changed with its
// table, a moved block not pictured still moved until a run pictures it, however many moved; the cards a first
// look left unpictured kept as unseen, and a block held that no picture showed; nothing kept after a
// run that failed; where a moved block is pictured), the baseline (the text the export before was made from; none of a
// starter), times with their zone, the columns each cell ends in as the kit's slots tile them, how an address is named, a
// finding's place in the document (a block id's line, a card's title, a table by its name, the words of the
// element or of what holds it, the second of two equal paragraphs at its own line), the text printed
// (the pictures first, a block a line, their looks in braces; the tables that scroll by line and name,
// each said as information; the findings, each kind's advice at any level; each look's counts,
// disclosures closed in the file and opened for the pictures, a finding seen in several looks said and counted once), and the
// preview's note listing the kit's layout notes that fail as they come and go (said in Chinese). What runs in a browser
// is tests/unit/check-look.mjs's and the scenarios'.

// ---------- levels ----------
assert.equal(levelOf("table-columns", 1024), "warn");
assert.equal(levelOf("table-columns", 736), "warn");
assert.equal(levelOf("table-columns", 360), "info", "columns out of sight on a phone are the table scrolling");
assert.deepEqual(["error", "blocked", "image", "chart-empty", "chart-text-clipped", "raw-formula", "overflow"].map((kind) => levelOf(kind, 360)), Array(7).fill("fail"));
assert.deepEqual(["ticks", "chart-text-overlap", "svg-text-small", "overflow-in-block", "cut-in-block", "layout-note", "table-scrolls", "table-rows", "unverified", "anything-new"].map((kind) => levelOf(kind, 1024)), ["warn", "warn", "warn", "warn", "warn", "info", "info", "warn", "unverified", "warn"]);
assert.deepEqual(["svg-text-small", "overflow-in-block", "cut-in-block"].map((kind) => levelOf(kind, 360)), ["warn", "warn", "warn"], "at every width");
assert.ok(!("labels-hidden" in KINDS), "no kind of the shared charts' notes");
// A code block or a formula block whose content scrolls in its frame warns where a reader has room
// for it, and is info on a phone, where it is pictured all the same; a code block's title cut is info.
assert.deepEqual(["code-scrolls", "formula-scrolls", "code-title-cut"].map((kind) => [1024, 736, 360].map((width) => levelOf(kind, width))), [["warn", "warn", "info"], ["warn", "warn", "info"], ["info", "info", "info"]]);
assert.deepEqual([...PICTURED_INFO].sort(), ["code-scrolls", "formula-scrolls"]);
// A finding may say its own level: code or a formula scrolling as the author or the reader chose (a
// code block's own frame height, its lines left unwrapped) or in a disclosure closed in the file is
// info at every width, and pictured on a phone alone, as any that scrolls there is.
assert.deepEqual([1024, 360].map((width) => findingLevel({ kind: "code-scrolls" }, width)), ["warn", "info"]);
assert.deepEqual([1024, 360].map((width) => findingLevel({ kind: "code-scrolls", level: "info" }, width)), ["info", "info"]);
assert.deepEqual([1024, 360].map((width) => picturedAt({ kind: "code-scrolls" }, width)), [true, true], "its kind's level: pictured at every width");
assert.deepEqual([1024, 736, 360].map((width) => picturedAt({ kind: "formula-scrolls", level: "info" }, width)), [false, false, true], "its own: on a phone alone");
assert.deepEqual([picturedAt({ kind: "layout-note" }, 1024), picturedAt({ kind: "chart-empty" }, 360), picturedAt({ kind: "ticks" }, 360)], [false, true, true]);
// The kit's notes as it writes them: one a line, "<name>: <message>", each at its level at a width
// (the preview's note reads them with the same function: below).
assert.deepEqual(layoutNotesOf('data-missing: its table has merged cells: write each value in its own cell, the category on every row\nlabels-truncated: 2 category names cut to fit').map(({ name, kind, note }) => [name, kind, note]), [
  ["data-missing", "chart-empty", "data-missing: its table has merged cells: write each value in its own cell, the category on every row"],
  ["labels-truncated", "layout-note", "labels-truncated: 2 category names cut to fit"],
]);
assert.deepEqual(layoutNotesOf("columns-hidden: of 9 columns, 4 out of sight (\"a\") (scroll sideways)\r\nrows-hidden: the frame shows 12 of 40 rows (scroll down)\n").map(({ kind }) => kind), ["table-columns", "table-rows"]);
assert.deepEqual(["table-columns", "table-rows"].map((kind) => levelOf(kind, 360)), ["info", "info"], "a phone's scrolling table is no warning");
// The preview's note says the notes that fail in Chinese (noteInWords), or English: a chart that drew
// nothing; a note it does not know, as it is.
assert.deepEqual([
  'data-missing: no table carries data-doc-chart-source="t1": put the table back, or delete the card',
  "labels-hidden: 3 of 8 value labels did not fit; the chart shows none",
  "something-new: as it is",
].map((note) => noteInWords(note)), [
  "图表没有画出来：从表格里没读到能画的数据",
  "labels-hidden: 3 of 8 value labels did not fit; the chart shows none",
  "something-new: as it is",
]);
assert.equal(noteInWords("data-missing: x", { english: true }), "The chart was not drawn: its table gave it nothing to draw");

const notes = "data-missing: its table has merged cells\ncolumns-hidden: of 9 columns, 1 cut at the frame's edge (\"b\") (scroll sideways)\nrows-hidden: the frame shows 12 of 40 rows (scroll down)\nlabels-thinned: 4 of 12 category names left out to fit (one in 2 shown)";
assert.deepEqual([1024, 736, 360].map((width) => layoutNotesOf(notes, width).map(({ level }) => level)), [
  ["fail", "warn", "warn", "info"], ["fail", "warn", "warn", "info"], ["fail", "info", "info", "info"],
], "data-missing fails, a table's columns and rows warn where a reader has room for them, any other note is info");
assert.deepEqual(layoutNotesOf("labels-rotated").map(({ name, kind, level }) => [name, kind, level]), [["labels-rotated", "layout-note", "info"]]);
assert.deepEqual(layoutNotesOf(['data-missing: no table carries data-doc-chart-source="t1"', "data-skipped: row 2 has no name in the first column"].join("\n")).map(({ name, kind, level }) => [name, kind, level]), [["data-missing", "chart-empty", "fail"], ["data-skipped", "layout-note", "info"]], "a table chart with nothing to draw fails, what it left out is info");
assert.deepEqual(layoutNotesOf(""), []);
// A note of the shared charts there were (labels-hidden, label-collision): any other note, info.
assert.deepEqual(layoutNotesOf('label-collision: the reference line\'s label "All" lies over the line of "损失"\nlabels-hidden: 3 of 8 value labels did not fit', 360).map(({ kind, level }) => [kind, level]), [["layout-note", "info"], ["layout-note", "info"]]);

// ---------- which report.html an export was made from ----------
{
  // The export says the sha256 of the report.html it was made from right after its policy, where
  // exportSourceOf reads it (not a code sample's, nor an older export's that says none).
  const page = '<!-- <head> -->\n<HEAD data-x="1" ><title>t</title></HEAD><body><pre>&lt;meta name="doc-export-source" content="sha256:x"&gt;</pre></body>';
  assert.equal(sourceMeta("b".repeat(64)), `<meta name="doc-export-source" content="sha256:${"b".repeat(64)}">`, "named as the view copy's doc-export-id is");
  const hash = "a".repeat(64);
  const exported = withExportPolicy("alpha", page, hash);
  assert.ok(exported.includes(`<HEAD data-x="1" >\n  <meta name="generator" content="Gallery">\n  <meta http-equiv="Content-Security-Policy" content=`), exported);
  assert.ok(exported.includes(`">\n  ${sourceMeta(hash)}<title>`), exported);
  assert.equal(exportSourceOf(exported), hash);
  assert.equal(exportSourceOf(exported.replace('content="Gallery"', 'content="HTML Report Studio"')), hash, "an export made before the product's rename (2026-10-26, its generator HTML Report Studio) says it alike: not stale for that");
  assert.equal(exportSourceOf(withExportPolicy("alpha", page)), null, "an export made before exports said it says none");
  assert.equal(exportSourceOf(`<head><p>${sourceMeta(hash)}</p></head>`), null, "only where the export writes it");
  // One made before the kit's names were doc-* (2026-10-26) says none: its page is in the old names, which gallery qa does not read.
  assert.equal(exportSourceOf(exported.replace('name="doc-export-source"', 'name="report-export-source"')), null, "an export in the old names says none");
}

// ---------- the blocks pictured ----------
{
  const html = `<!doctype html><html><head><title>t</title></head><body><main class="doc-page">
<section class="doc-section" data-block-id="s1"><h2 data-block-id="h1">一节</h2>
<p data-block-id="p1">一段  话</p>
<div class="doc-table-wrap" data-block-id="t1"><table class="doc-table"><tr><td>1</td></tr></table></div>
<figure class="doc-image" data-block-id="i1"><img src="assets/a.png" alt=""></figure>
<figure class="doc-figure" data-block-id="f1"><h3>图</h3><div data-doc-chart="dots"><script type="application/json">[]</script></div></figure>
<ul data-block-id="u1"><li data-block-id="l1">一</li></ul>
<div class="doc-code" data-block-id="k1"><div class="doc-code-title">a.js</div><pre><code>x</code></pre></div>
<template><p data-block-id="x1">模板里的</p></template>
</section></main></body></html>`;
  const blocks = blocksOf(html);
  assert.deepEqual([...blocks.keys()], ["s1", "h1", "p1", "t1", "i1", "f1", "u1", "l1", "k1"], "every block of the page in the file's order, none of a template");
  assert.deepEqual([...blocks].filter(([, { card }]) => card).map(([id]) => id), ["t1", "i1", "f1", "k1"], "the cards: tables, figures, code blocks");
  assert.deepEqual(["f1", "k1", "i1", "t1", "p1"].map((id) => blocks.get(id).rank), [0, 0, 1, 2, 3], "chart cards and code blocks first, then other figures, then tables, then the rest");
  assert.deepEqual([blocks.get("t1").tag, blocks.get("p1").tag], ["div.doc-table-wrap", "p"]);
  assert.deepEqual(["s1", "h1", "p1", "k1", "l1"].map((id) => [blocks.get(id).parent, blocks.get(id).at]), [[null, 0], ["s1", 0], ["s1", 1], ["s1", 6], ["u1", 0]], "each block's parent block and its place among that parent's blocks");
  const look = (found) => ({ blocks: Object.fromEntries([...found].map(([id, { hash }]) => [id, hash])), places: Object.fromEntries([...found].map(([id, { parent, at }]) => [id, [parent, at]])), moved: [], unseen: [] });
  const before = look(blocks);
  const cards = "the cards (chart cards, code blocks, whole blocks, components, flowcharts and Sheet areas, then columns and the other figures, then tables)";
  const first = blocksToPicture(blocks, null);
  assert.deepEqual([first.ids, first.why, first.rest, first.unknown, first.moved.size, first.around.size], [["f1", "k1", "i1", "t1"], `${cards}: no earlier look to compare with`, [], [], 0, 0]);
  assert.deepEqual(first.groups, [{ kind: "cards", why: `${cards}: no earlier look to compare with`, ids: ["f1", "k1", "i1", "t1"], rest: [] }], "one group, pictured into cards/");
  assert.deepEqual(blocksToPicture(blocks, before).ids, ["f1", "k1", "i1", "t1"], "nothing changed: the cards again, in the same order");
  assert.equal(blocksToPicture(blocks, before).why, `${cards}: no block changed since the last look`);
  // A flowchart, a Sheet area and columns are cards too (a first look pictured none of them).
  const figures = blocksOf(`<main class="doc-page"><p data-block-id="a">话</p><ol class="doc-flow" data-block-id="b"><li data-block-id="b1"><p>一步</p></li></ol>
<section class="doc-sheet-shell" data-doc-sheets="x" data-block-id="c"></section><div class="doc-columns" data-block-id="d"><div class="doc-column" data-block-id="d1"></div></div>
<ol data-block-id="e"><li data-block-id="e1">条</li></ol><figure class="doc-figure" data-block-id="f"></figure></main>`);
  assert.deepEqual(blocksToPicture(figures, null).ids, ["b", "c", "f", "d"], "the flowchart, the Sheet area and the chart card, then the columns; no list, item, column or paragraph");
  assert.deepEqual(["b", "c", "d", "b1", "d1", "e", "e1", "a", "f"].map((id) => figures.get(id).rank), [0, 0, 1, 3, 3, 3, 3, 3, 0]);
  assert.equal(rankOf({ tagName: "section", attrs: [{ name: "data-doc-sheets", value: "x" }] }), 0, "a Sheet area by its attribute too");
  // A whole block (an element of a class of the report's own, a bare <svg>: a layout or a drawing of
  // the Agent's own) is a card too, pictured on a first look; a kit block with a class of its own
  // beside the kit's is not one.
  const drawings = blocksOf(`<main class="doc-page"><p data-block-id="a">话</p><div class="arch" data-block-id="b"><p>应用层</p></div>
<svg viewBox="0 0 10 10" data-block-id="c"><text>图</text></svg><p class="lead" data-block-id="d">导语</p></main>`);
  assert.deepEqual(["a", "b", "c", "d"].map((id) => drawings.get(id).rank), [3, 0, 0, 3]);
  assert.deepEqual(["a", "b", "c", "d"].map((id) => drawings.get(id).whole), [false, true, true, false], "the whole blocks, whose words qa measures");
  assert.deepEqual(blocksToPicture(drawings, null).ids, ["b", "c"]);
  // An instance of a component package is one too, laid out by its package's style (found testing the
  // skill with Agents, 2026-11-02: a metric strip's two instances were in no picture of a plain run).
  const instances = blocksOf(`<main class="doc-page"><p data-block-id="a">话</p><div class="strip" data-doc-component="local/strip" data-block-id="b"><h3>指标</h3></div></main>`);
  assert.deepEqual([instances.get("b").rank, instances.get("b").card, blocksToPicture(instances, null).ids], [0, true, ["b"]], "an instance: a card of the first rank");
  // A block's own words changed, a block added to another: only those, not what holds them; a chart
  // card or code block changed before a paragraph.
  const changed = blocksOf(html.replace("一段  话", "一段 新的 话").replace(`<li data-block-id="l1">一</li>`, `<li data-block-id="l1">一</li><li data-block-id="l2">二</li>`).replace("<code>x</code>", "<code>y</code>"));
  const picked = blocksToPicture(changed, before);
  assert.deepEqual([picked.ids, picked.why, picked.moved.size], [["k1", "p1", "l2"], "the blocks changed since the last look", 0], "a block added after the others moves none of them");
  // A baseline the export or the preview wrote of the report before a round of changes: its blocks as
  // they were there, said with when (timeOf, its zone in it), its cards unseen (no look has seen that
  // text: two exports before the first look, or a first look that failed, which keeps it): the blocks
  // changed first, then every card.
  const exportedAt = Date.UTC(2026, 9, 25, 6, 3, 59);
  const ofExport = baselineOf(html, { from: "export", time: exportedAt });
  assert.deepEqual(ofExport, { ...before, unseen: ["t1", "i1", "f1", "k1"], from: "export", time: exportedAt, page: "" }, "its script and style kept too (none)");
  const sinceExport = blocksToPicture(changed, readBaseline(JSON.stringify(ofExport)));
  // Those changed, then, under a heading of their own (an Agent took them for blocks it changed),
  // the cards no look has pictured yet.
  assert.deepEqual([sinceExport.ids, sinceExport.groups], [["k1", "p1", "l2", "f1", "i1", "t1"], [
    { kind: "changed", why: `the blocks changed since the export of ${timeOf(exportedAt)} (the document before these changes)`, ids: ["k1", "p1", "l2"], rest: [] },
    { kind: "cards", why: "the cards no look has pictured yet (not changed themselves)", ids: ["f1", "i1", "t1"], rest: [] },
  ]]);
  assert.equal(nextBaseline(changed, ofExport, sinceExport, { failed: true }), null, "a look that failed keeps them unseen");
  assert.deepEqual(nextBaseline(changed, ofExport, sinceExport).unseen, [], "a look that passed has seen them");
  // Blocks with no id in the file (since 2a an export never writes one: it gives them in memory, the same at every export of
  // the same file, each of its own markup, editor/source/natural.mjs exportedSource): the baseline knows each by the id its
  // export gives, the section by its own; what the round changed of them pictured, then the cards no look has seen.
  const draft = `<!doctype html><html><head><title>t</title></head><body><main class="doc-page">
<section class="doc-section" data-block-id="s1"><h2>一节</h2>
<p>一段话</p>
<table><tr><th>甲</th></tr><tr><td>1</td></tr></table>
<p>一段话</p>
</section></main></body></html>`;
  const ofDraft = readBaseline(JSON.stringify(baselineOf(draft, { from: "preview", time: exportedAt })));
  const draftExported = blocksOf(exportedSource(draft).text);
  const wrap = [...draftExported].find(([, { tag }]) => tag === "div.doc-table-wrap")[0];
  assert.deepEqual([Object.keys(ofDraft.blocks).sort(), ofDraft.blocks.s1, ofDraft.idless, ofDraft.unseen], [[...draftExported.keys()].sort(), draftExported.get("s1").hash, undefined, [wrap]], "every block by the id its export gives, the section by its own, the card unseen");
  assert.deepEqual(blocksOf(exportedSource(draft).text), draftExported, "the same ids at every export of the same file");
  const asWas = blocksToPicture(draftExported, adoptIdless(draftExported, ofDraft));
  assert.deepEqual([asWas.ids, asWas.why], [[wrap], `${cards}, those no look has pictured yet first: no block changed since gallery open of ${timeOf(exportedAt)} (the document before these changes)`]);
  const draftEdited = blocksOf(exportedSource(draft.replace(/<p>一段话<\/p>\n<\/section>/, "<p>一段改过的话</p>\n</section>")).text);
  const editedPara = [...draftEdited].find(([, { tag }], at, all) => tag === "p" && at === all.length - 1)[0];
  assert.ok(draftEdited.has(wrap) && !ofDraft.blocks[editedPara], "a block left as it was keeps its id; the one changed has a new one");
  assert.deepEqual(blocksToPicture(draftEdited, adoptIdless(draftEdited, ofDraft)).ids, [editedPara, wrap], "the paragraph changed, then the table no look has seen");
  // A text of no block at all: nothing a look could compare with (writeBaseline writes none).
  assert.deepEqual(baselineOf("<main class=\"doc-page\"></main>", { from: "preview", time: 0 }).blocks, {});
  assert.equal(adoptIdless(blocks, null), null);
  assert.equal(baselineSaid({ from: "preview", time: exportedAt }), `gallery open of ${timeOf(exportedAt)} (the document before these changes)`);
  assert.equal(baselineSaid({ from: "export", time: null }), "the export (the document before these changes)");
  assert.match(blocksToPicture(blocks, ofExport).why, /^the cards .*: no block changed since the export of /);
  assert.match(timeOf(exportedAt), /^2026-10-2[456]T\d\d:\d\d:59[+-]\d\d:\d\d$/, "a time with its zone");
  const zone = -new Date(exportedAt).getTimezoneOffset();
  assert.equal(new Date(timeOf(exportedAt)).getTime(), exportedAt, `read back as the same instant (zone ${zone} minutes)`);
  assert.deepEqual(blocksToPicture(blocksOf(html.replace("一段  话", "一段\n话")), before).ids, ["f1", "k1", "i1", "t1"], "blanks are one");
  // A no-break space is a character a reader sees, not a blank: a space made one is a change (found testing
  // the skill with Agents, 2026-11-02: spaces after ▲ made no-break ones, "no block changed").
  for (const space of ["\u00a0", "&nbsp;", "\u3000"]) assert.deepEqual(blocksToPicture(blocksOf(html.replace("一段  话", `一段 ${space}话`)), before).ids, ["p1"], `${JSON.stringify(space)} is no blank`);
  const named = blocksToPicture(blocks, before, ["t1", "nope", "p1", "t1"]);
  assert.deepEqual([named.ids, named.why, named.unknown], [["t1", "p1"], "the blocks named", ["nope"]], "those named, in the order named");
  const many = blocksOf(`<main class="doc-page">${Array.from({ length: 15 }, (_, at) => `<figure data-block-id="c${at}"></figure>`).join("")}</main>`);
  assert.deepEqual([blocksToPicture(many, null).ids.length, blocksToPicture(many, null).rest], [12, ["c12", "c13", "c14"]], "twelve at most, the rest named");
  // gallery qa's own runs (complete): every block changed or moved, not twelve (a second run asked of the
  // Agent no more), CHANGED_PICTURES at most, and the cards that are left of the twelve; a plain call, as
  // the rest of this file calls it, still twelve at most.
  {
    const ids = Array.from({ length: 20 }, (_, at) => `q${String(at).padStart(2, "0")}`);
    const twenty = (order) => blocksOf(`<main class="doc-page"><section class="doc-section" data-block-id="s"><h2 data-block-id="h">一节</h2>${order.map((id) => `<p data-block-id="${id}">段落 ${id}</p>`).join("")}</section></main>`);
    const start = readBaseline(JSON.stringify(nextBaseline(twenty(ids), null, blocksToPicture(twenty(ids), null))));
    const reversed = twenty([...ids].reverse());
    const plain = blocksToPicture(reversed, start);
    const whole = blocksToPicture(reversed, start, null, { complete: true });
    assert.deepEqual([plain.ids.length, plain.rest.length], [12, 7], "as before");
    assert.deepEqual([whole.ids.length, whole.rest, whole.moved.size, whole.groups.length], [19, [], 19, 1], "all nineteen moved, none left for a second run");
    assert.deepEqual(whole.ids.slice(0, 12), plain.ids, "in the same order");
    // The cards take what the changed blocks left of the twelve; the rest need no look and stay unseen.
    const first = blocksToPicture(many, null, null, { complete: true });
    assert.deepEqual([first.ids.length, first.rest], [12, ["c12", "c13", "c14"]], "a first look: twelve cards, the rest need none");
    const seen = readBaseline(JSON.stringify(nextBaseline(many, null, first)));
    const edited = (count) => blocksOf(`<main class="doc-page">${Array.from({ length: 15 }, (_, at) => `<figure data-block-id="c${at}">${at < count ? "改过" : ""}</figure>`).join("")}</main>`);
    const mixed = blocksToPicture(edited(5), seen, null, { complete: true });
    assert.deepEqual(mixed.groups.map(({ kind, ids: each, rest }) => [kind, each.length, rest.length]), [["changed", 5, 0], ["cards", 3, 0]], "five changed, and the cards no look has pictured");
    const wide = blocksToPicture(edited(14), seen, null, { complete: true });
    assert.deepEqual(wide.groups.map(({ kind, ids: each, rest }) => [kind, each.length, rest.length]), [["changed", 14, 0], ["cards", 0, 1]], "fourteen changed: all of them, and no room for a card");
    const crowd = (count, words) => blocksOf(`<main class="doc-page">${Array.from({ length: count }, (_, at) => `<figure data-block-id="x${at}">${words}</figure>`).join("")}</main>`);
    const sixty = CHANGED_PICTURES + 3;
    const crowded = blocksToPicture(crowd(sixty, "改过"), readBaseline(JSON.stringify(nextBaseline(crowd(sixty, ""), null, blocksToPicture(crowd(sixty, ""), null)))), null, { complete: true });
    assert.deepEqual([crowded.ids.length, crowded.rest.length], [CHANGED_PICTURES, 3], "past CHANGED_PICTURES the rest is named, as before");
  }
  assert.equal(blocksToPicture(blocksOf("<main><p>没有身份</p></main>"), null).tiles, true, "a report without block ids is pictured whole");
  const tiled = blocksToPicture(changed, before, null, { tiles: true });
  assert.deepEqual([tiled.ids, tiled.why, tiled.tiles], [[], null, true], "a run of tiles alone pictures no block");

  // A block moved: among its parent's blocks (the fewest whose moving explains the new order), or
  // into another block; counted as changed, pictured with the block before it and the block after it.
  const swap = (text, a, b) => text.replace(a, "\u0000").replace(b, a).replace("\u0000", b);
  const paragraph = `<p data-block-id="p1">一段  话</p>`;
  const list = `<ul data-block-id="u1"><li data-block-id="l1">一</li></ul>`;
  const down = blocksOf(html.replace(`${paragraph}\n`, "").replace(list, `${list}\n${paragraph}`));
  assert.deepEqual([...movedBlocks(down, before)], ["p1"], "a paragraph moved down past four blocks: it moved, not they");
  const movedDown = blocksToPicture(down, before);
  assert.deepEqual([movedDown.ids, [...movedDown.moved], movedDown.around.get("p1")], [["p1"], ["p1"], ["u1", "k1"]], "pictured between the blocks now before and after it");
  assert.match(movedDown.why, /a moved block pictured with the edges of the blocks before and after it/);
  assert.deepEqual([...movedBlocks(blocksOf(swap(html, paragraph, `<h2 data-block-id="h1">一节</h2>`)), before)].length, 1, "two blocks swapped: one moved");
  const wrapped = blocksOf(html.replace(paragraph, `<div class="doc-columns" data-block-id="c1"><div class="doc-column" data-block-id="c2">${paragraph}</div></div>`));
  assert.deepEqual([...movedBlocks(wrapped, before)], ["p1"], "into a column: moved (the columns are new)");
  // The new columns' picture shows the column and the paragraph moved into it: no picture of their own.
  const intoNew = blocksToPicture(wrapped, before);
  assert.deepEqual([intoNew.ids, [...intoNew.held]], [["c1"], [["c1", ["c2", "p1"]]]]);
  assert.deepEqual(nextBaseline(wrapped, before, intoNew), look(wrapped), "pictured in it: looked at, moved no longer");
  // A new flowchart (a card) with its new nodes and paragraphs: the flowchart alone; a block changed
  // in a card not changed itself is pictured on its own.
  const flow = (title) => blocksOf(`<main class="doc-page"><p data-block-id="p0">话</p><ol class="doc-flow" data-block-id="fl"><li data-block-id="n1"><p data-block-id="t1">${title}</p></li></ol></main>`);
  const flowBefore = look(blocksOf(`<main class="doc-page"><p data-block-id="p0">话</p></main>`));
  assert.deepEqual([blocksToPicture(flow("一步"), flowBefore).ids, [...blocksToPicture(flow("一步"), flowBefore).held]], [["fl"], [["fl", ["n1", "t1"]]]]);
  assert.deepEqual(blocksToPicture(flow("改过的一步"), look(flow("一步"))).ids, ["t1"]);
  // A block (not a card) most of whose blocks changed, three at least and half of those in it or
  // more: pictured once, whole, with the changed blocks it holds, though its own words are as they
  // were (found testing the skill with Agents, 2026-10-29: a summary rewritten took 8 of the 12 pictures, an item
  // each, and left a changed disclosure and every card unpictured); fewer, or under half: each on
  // its own, as before. A --blocks run says it the same as left.
  const summary = (items, rest = "<p data-block-id=\"x1\">别的</p>") => blocksOf(`<main class="doc-page"><section class="doc-summary" data-block-id="sm"><p data-block-id="q1">问题</p><ul data-block-id="ul">${items.map((item, at) => `<li data-block-id="i${at}">${item}</li>`).join("")}</ul></section>${rest}<figure class="doc-figure" data-block-id="fg"></figure></main>`);
  const summaryBefore = { ...look(summary(["一", "二", "三", "四"])), unseen: ["fg"] }; // its card never pictured yet
  const rewritten = blocksToPicture(summary(["一改", "二改", "三改", "四"]), summaryBefore);
  assert.deepEqual([rewritten.groups[0].ids, rewritten.held.get("sm")], [["sm"], ["i0", "i1", "i2"]], "three of the six blocks in it changed: the summary whole (its list, three of four, in it)");
  assert.deepEqual(rewritten.ids, ["sm", "fg"], "the card no look pictured yet has room");
  assert.deepEqual(blocksToPicture(summary(["一改", "二改", "三", "四"]), summaryBefore).ids, ["i0", "i1", "fg"], "two: each on its own");
  const manyHeld = summary(["一", "二", "三", "四", "五", "六", "七", "八"]);
  assert.deepEqual(blocksToPicture(summary(["一改", "二改", "三改", "四", "五", "六", "七", "八"]), { ...look(manyHeld), unseen: ["fg"] }).ids, ["i0", "i1", "i2", "fg"], "three of ten: under half, each on its own");
  assert.deepEqual(blocksToPicture(summary(["一改", "二改", "三改", "四"]), summaryBefore, ["fg"]).left.changed, ["sm"], "--blocks: the summary left, as a plain run pictures it");
  assert.deepEqual(movedBlocks(blocks, { ...before, places: {} }).size, 0, "a file of an earlier version, with no places, has no move to tell");
  assert.deepEqual(blocksToPicture(down, null).moved.size, 0, "nothing to compare with: nothing moved");
  // Two blocks swapped: the smaller moved, the larger kept its place, whichever of them comes first
  // (a section swapped with a paragraph is the paragraph moved, pictured with the section's edge).
  const pair = (...parts) => blocksOf(`<main class="doc-page">${parts.join("")}</main>`);
  const large = `<section class="doc-section" data-block-id="large"><h2 data-block-id="lh">大的一节</h2><p data-block-id="lp">${"很长的一段话。".repeat(60)}</p></section>`;
  const small = `<p data-block-id="small">短的一段</p>`;
  assert.deepEqual([...movedBlocks(pair(small, large), look(pair(large, small)))], ["small"], "the smaller moved up");
  assert.deepEqual([...movedBlocks(pair(large, small), look(pair(small, large)))], ["small"], "the smaller moved down");
  assert.ok(pair(large, small).get("large").size > pair(large, small).get("small").size * 10, "a block's size is its markup's, what it holds with it");

  // A chart drawn from a table changes with its table (its card's own markup does not).
  const charted = `<main class="doc-page"><p data-block-id="p1">话</p><figure class="doc-figure" data-block-id="f1"><h3>表格画的图</h3><div data-doc-chart="dots" data-doc-chart-data="t1"></div></figure>
<div class="doc-table-wrap" data-doc-chart-source="t1" data-block-id="t1"><table class="doc-table"><tr><th>组</th><th>值</th></tr><tr><td>甲</td><td>15</td></tr></table></div>
<figure class="doc-figure" data-block-id="f2"><div data-doc-chart="dots" data-doc-chart-data="t9"></div></figure></main>`;
  const chartLook = look(blocksOf(charted));
  assert.deepEqual(blocksToPicture(blocksOf(charted.replace("<td>15</td>", "<td>95</td>")), chartLook).ids, ["f1", "t1"], "a table's cell changed: its chart's card too");
  assert.deepEqual(blocksToPicture(blocksOf(charted.replace("<h3>表格画的图</h3>", "<h3>改过的图</h3>")), chartLook).ids, ["f1"], "the card's own title: the card alone");

  // What is kept for the next run: blocks.json read whatever it holds (cut short, null, not this
  // command's: nothing to compare with; an earlier version's, hashes alone: no places).
  assert.deepEqual(readBaseline('{"blocks":{"p1":"aa","f1":"bb","x":3}}\n'), { blocks: { p1: "aa", f1: "bb" }, places: {}, moved: [], unseen: [] });
  assert.deepEqual(readBaseline('{"blocks":{"p1":"aa"},"places":{"p1":["s1",2],"q":[null,0],"bad":["s1"],"worse":[1,2]},"moved":["p1",3,null,"q"],"unseen":["f1",2]}'), { blocks: { p1: "aa" }, places: { p1: ["s1", 2], q: [null, 0] }, moved: ["p1", "q"], unseen: ["f1"] });
  assert.deepEqual(readBaseline('{"blocks":{},"moved":"p1"}').moved, [], "moved ids are a list");
  assert.deepEqual(['{"blocks":{},"from":"export","time":5}', '{"blocks":{},"from":"preview","time":"x"}', '{"blocks":{},"from":"qa","time":5}'].map((text) => [readBaseline(text).from, readBaseline(text).time]), [["export", 5], ["preview", null], [undefined, undefined]], "who wrote it, of the tools that write one before a round of changes");
  assert.deepEqual(['{"export":"abc","blocks":{"x":', "null", "[]", '{"blocks":[1]}', '{"blocks":null}', "", null].map(readBaseline), Array(7).fill(null));
  assert.deepEqual(readBaseline(JSON.stringify(before)), before, "what a run writes reads back as it was");
  assert.deepEqual(nextBaseline(blocks, null, blocksToPicture(blocks, null)), before, "a first look takes every block as it is");
  assert.deepEqual(nextBaseline(blocks, null, blocksToPicture(blocks, null, null, { tiles: true })), before, "a first look in tiles too");
  assert.equal(nextBaseline(blocks, null, blocksToPicture(blocks, null, ["t1"]), { named: ["t1"] }), null, "a first look at blocks named keeps nothing");
  // A paragraph edited, then a look at another block named, or a run of tiles: the paragraph is
  // still changed after it.
  const edited = blocksOf(html.replace("一段  话", "一段 新的 话"));
  const afterNamed = nextBaseline(edited, before, blocksToPicture(edited, before, ["t1"]), { named: ["t1"] });
  assert.equal(afterNamed.blocks.p1, before.blocks.p1, "the paragraph not pictured keeps its last look");
  assert.deepEqual(blocksToPicture(edited, afterNamed).ids, ["p1"], "so the next run pictures it");
  assert.deepEqual(blocksToPicture(edited, nextBaseline(edited, before, blocksToPicture(edited, before, null, { tiles: true }))).ids, ["p1"], "after tiles too");
  assert.deepEqual(nextBaseline(edited, afterNamed, blocksToPicture(edited, afterNamed)), look(edited), "pictured, it is looked at");
  assert.equal(nextBaseline(edited, before, blocksToPicture(edited, before), { verified: false }), null, "a look not verified keeps what was kept");
  // A look that found a failure keeps what was kept: the run after the fix pictures the block
  // changed before it again, with the fix, not the fix alone.
  assert.equal(nextBaseline(edited, before, blocksToPicture(edited, before), { failed: true }), null);
  assert.equal(nextBaseline(edited, null, blocksToPicture(edited, null), { failed: true }), null, "a first look that failed writes none");
  const fixed = blocksOf(html.replace("一段  话", "一段 新的 话").replace("<code>x</code>", "<code>z</code>"));
  assert.deepEqual(blocksToPicture(fixed, before).ids, ["k1", "p1"]);
  // A block moved and not pictured (a run of other blocks named) is still moved at the next run, and
  // pictured, it is looked at where it is now.
  const afterMove = nextBaseline(down, before, blocksToPicture(down, before, ["t1"]), { named: ["t1"] });
  assert.deepEqual([...movedBlocks(down, afterMove)], ["p1"], "still moved");
  assert.deepEqual(movedBlocks(down, nextBaseline(down, afterMove, blocksToPicture(down, afterMove))).size, 0, "pictured: no longer moved");
  const intoColumn = nextBaseline(wrapped, before, blocksToPicture(wrapped, before, ["t1"]), { named: ["t1"] });
  assert.deepEqual([...movedBlocks(wrapped, intoColumn)], ["p1"], "into a column and not pictured: still moved");
  assert.deepEqual([intoColumn.places.p1, intoColumn.moved], [["c2", 0], ["p1"]], "kept where it is now, as moved and not pictured");
  // More blocks moved than a run pictures (twenty paragraphs reversed): those pictured are looked at
  // where they are now, the rest pictured at the next run, or at the run --blocks names them in, as
  // the line under the blocks says; then nothing has moved (each run as blocks.json keeps it).
  const ids = Array.from({ length: 20 }, (_, at) => `q${String(at).padStart(2, "0")}`);
  const twenty = (order) => blocksOf(`<main class="doc-page"><section class="doc-section" data-block-id="s"><h2 data-block-id="h">一节</h2>${order.map((id) => `<p data-block-id="${id}">段落 ${id}</p>`).join("")}</section></main>`);
  const kept = (value) => readBaseline(JSON.stringify(value));
  const start = kept(nextBaseline(twenty(ids), null, blocksToPicture(twenty(ids), null)));
  const reversed = twenty([...ids].reverse());
  const runOne = blocksToPicture(reversed, start);
  assert.deepEqual([movedBlocks(reversed, start).size, runOne.ids.length, runOne.rest.length], [19, 12, 7]);
  const afterOne = kept(nextBaseline(reversed, start, runOne));
  assert.deepEqual([...afterOne.moved].sort(), [...runOne.rest].sort(), "the moved blocks not pictured, kept as moved");
  const runTwo = blocksToPicture(reversed, afterOne);
  assert.deepEqual([[...runTwo.ids].sort(), runTwo.rest, runTwo.moved.size], [[...runOne.rest].sort(), [], 7], "the next run pictures the rest, as moved");
  const afterTwo = kept(nextBaseline(reversed, afterOne, runTwo));
  assert.deepEqual([movedBlocks(reversed, afterTwo).size, afterTwo.moved], [0, []]);
  assert.match(blocksToPicture(reversed, afterTwo).why, /no block changed since the last look/, "then nothing has moved");
  const namedRest = blocksToPicture(reversed, afterOne, runOne.rest);
  const afterNamedRest = kept(nextBaseline(reversed, afterOne, namedRest, { named: runOne.rest }));
  assert.match(blocksToPicture(reversed, afterNamedRest).why, /no block changed since the last look/, "nor after --blocks named the rest");
  const tiledRun = kept(nextBaseline(reversed, start, blocksToPicture(reversed, start, null, { tiles: true })));
  assert.equal(blocksToPicture(reversed, tiledRun).ids.length, 12, "a run of tiles alone pictures none of them: all still moved");
  // A moved block taken out before it was pictured is moved no longer.
  assert.deepEqual(movedBlocks(twenty([...ids].reverse().filter((id) => !runOne.rest.includes(id))), afterOne).size, 0, "the moved ones gone");
  // Past twelve changed, those not pictured stay changed; a block gone is no longer kept.
  const manyLook = look(many);
  manyLook.blocks = Object.fromEntries(Object.keys(manyLook.blocks).map((id) => [id, "old"]));
  const manyAfter = nextBaseline(many, { blocks: { ...manyLook.blocks, gone: "x" }, places: manyLook.places }, blocksToPicture(many, manyLook));
  assert.deepEqual([Object.values(manyAfter.blocks).filter((hash) => hash === "old").length, "gone" in manyAfter.blocks], [3, false]);
  assert.deepEqual(blocksToPicture(many, manyAfter).ids, ["c12", "c13", "c14"]);
  // A first look takes the cards it did not picture as unseen, not as looked at: the runs after
  // picture them after what changed, or first when nothing did, until one has.
  const firstOfMany = nextBaseline(many, null, blocksToPicture(many, null));
  assert.deepEqual([Object.keys(firstOfMany.blocks).length, firstOfMany.unseen], [15, ["c12", "c13", "c14"]]);
  const unchangedRun = blocksToPicture(many, firstOfMany);
  assert.deepEqual([unchangedRun.ids.slice(0, 4), unchangedRun.ids.length, unchangedRun.rest], [["c12", "c13", "c14", "c0"], 12, ["c9", "c10", "c11"]]);
  assert.match(unchangedRun.why, /^the cards .*, those no look has pictured yet first: no block changed since the last look$/);
  assert.deepEqual(nextBaseline(many, firstOfMany, unchangedRun).unseen, [], "pictured: seen");
  const manyEdited = blocksOf(`<main class="doc-page">${Array.from({ length: 15 }, (_, at) => `<figure data-block-id="c${at}">${at === 3 ? "改过" : ""}</figure>`).join("")}</main>`);
  const editedRun = blocksToPicture(manyEdited, firstOfMany);
  assert.deepEqual([editedRun.ids, editedRun.groups.map(({ kind, ids }) => [kind, ids])], [["c3", "c12", "c13", "c14"], [["changed", ["c3"]], ["cards", ["c12", "c13", "c14"]]]]);
  assert.equal(editedRun.why, "the blocks changed since the last look");
  assert.deepEqual(nextBaseline(manyEdited, firstOfMany, blocksToPicture(manyEdited, firstOfMany, ["c3"]), { named: ["c3"] }).unseen, ["c12", "c13", "c14"], "a run of others named keeps them unseen");
  assert.deepEqual(nextBaseline(manyEdited, firstOfMany, editedRun, { failed: true }), null);

  // A card in another card is folded into its picture, at a first look too (twelve places went
  // to the tables of a Sheet area and the pictures of columns already pictured whole): the tables of
  // a Sheet area and a chart in columns are no picture of their own, so the whole block, the
  // flowchart and the code block after twenty tables all come before the tables.
  const nestedHtml = () => `<main class="doc-page"><section class="doc-section" data-block-id="s"><h2 data-block-id="h">一节</h2>
${Array.from({ length: 20 }, (_, at) => `<div class="doc-table-wrap" data-block-id="t${at}"><table class="doc-table"><tr><td>${at}</td></tr></table></div>`).join("")}
<section class="doc-sheet-shell" data-doc-sheets="x" data-block-id="sh"><div data-doc-sheet="a"><div class="doc-table-wrap" data-block-id="st1"><table class="doc-table"><tr><td>甲</td></tr></table></div></div><div data-doc-sheet="b"><div class="doc-table-wrap" data-block-id="st2"><table class="doc-table"><tr><td>乙</td></tr></table></div></div></section>
<div class="doc-columns" data-block-id="co"><div class="doc-column" data-block-id="cc"><figure class="doc-figure" data-block-id="cf"><h3>图</h3></figure></div></div>
<div class="layers" data-block-id="wb"><p>层</p></div><ol class="doc-flow" data-block-id="fl"><li data-block-id="fn"><p>一步</p></li></ol>
<div class="doc-code" data-block-id="cd"><pre><code>x</code></pre></div></section></main>`;
  const nested = blocksOf(nestedHtml());
  const nestedFirst = blocksToPicture(nested, null);
  assert.deepEqual(nestedFirst.ids, ["sh", "wb", "fl", "cd", "co", "t0", "t1", "t2", "t3", "t4", "t5", "t6"], "what the Agent drew first, then the columns, then the tables");
  assert.deepEqual([...nestedFirst.held], [["sh", ["st1", "st2"]], ["co", ["cf"]]], "the Sheet area's tables and the columns' chart held");
  assert.deepEqual([nestedFirst.groups[0].rest.length, nestedFirst.cards.length], [13, 28], "the rest are tables; every card meant, held ones too");
  // What the looks really pictured: a block held whose holder's pictures did not show it (the
  // middle of a tall section moved) is not seen, though a picture at another width showed it (found
  // testing the skill with Agents, 2026-10-30: a section's changed blocks pictured at 1024 and 736px, in none at
  // 360px); one shown by a Sheet panel's picture, or in none (hidden from readers), is.
  const nestedLooks = [{ width: 360, held: { covered: ["st1"], missed: ["st2", "cf"] } }, { width: 1024, held: { covered: ["cf"], missed: [] } }];
  assert.deepEqual([...missedWidths(nestedLooks)], [["st2", ["360"]], ["cf", ["360"]]], "each block missed with the widths where");
  assert.deepEqual([...missedWidths([{ label: "1024×768", held: { covered: ["a"], missed: ["a", "b"] } }])], [["b", ["1024×768"]]], "a look's own picture of it counts; its label names it");
  const lookedAt = seenOf(nestedFirst, nestedLooks);
  assert.deepEqual([lookedAt.has("sh"), lookedAt.has("st1"), lookedAt.has("st2"), lookedAt.has("cf"), lookedAt.has("t7")], [true, true, false, false, false]);
  const afterNested = nextBaseline(nested, null, nestedFirst, { seen: lookedAt, page: "p1" });
  assert.deepEqual([afterNested.unseen, afterNested.page], [["t7", "t8", "t9", "t10", "t11", "t12", "t13", "t14", "t15", "t16", "t17", "t18", "t19", "st2", "cf"], "p1"], "the cards not pictured unseen, those held that a width's pictures did not show among them; the script and style as they are");
  // After a revision: a changed table in a Sheet area not changed is among the blocks changed (not
  // held by the area, which is no changed card), and the area, unseen, among the cards; an unseen
  // card that a changed card holds is held by it. A moved block comes first, before the blocks
  // changed earlier in the file (the section the user asked to move fell past the twelve).
  const nestLook = look(nested);
  const inSheet = blocksOf(nestedHtml().replace("<td>乙</td>", "<td>丙</td>"));
  const sheetRun = blocksToPicture(inSheet, { ...nestLook, unseen: ["sh"] });
  assert.deepEqual(sheetRun.groups.map(({ kind, ids }) => [kind, ids]), [["changed", ["st2"]], ["cards", ["sh"]]]);
  assert.deepEqual([...sheetRun.held], [], "the table changed is pictured on its own, as the Sheet panel that holds it shows it");
  const columnsNew = blocksToPicture(blocksOf(nestedHtml().replace("<h3>图</h3>", "<h3>新图</h3>").replace('class="doc-column" data-block-id="cc">', 'class="doc-column" data-block-id="cc"><p data-block-id="np">新的</p>')), { ...nestLook, unseen: ["cf"] });
  assert.deepEqual([columnsNew.groups.map(({ kind, ids }) => [kind, ids]), [...columnsNew.held]], [[["changed", ["cf", "np"]]], []], "a changed chart and paragraph in columns not changed: their own pictures");
  const twelve = Array.from({ length: 13 }, (_, at) => `<p data-block-id="w${at}">段${at}</p>`).join("");
  const movedLast = (order) => blocksOf(`<main class="doc-page">${order.join("")}</main>`);
  const sectionMoved = `<section class="doc-section" data-block-id="mv"><h2 data-block-id="mh">挪动的节</h2><p data-block-id="mp">节里的话</p><div class="doc-table-wrap" data-block-id="mt"><table class="doc-table"><tr><td>1</td></tr></table></div></section>`;
  const beforeMove = look(movedLast([sectionMoved, twelve]));
  const afterMoveRun = blocksToPicture(movedLast([twelve.replace(/段/g, "改过的段"), sectionMoved.replace("节里的话", "节里改过的话")]), beforeMove);
  assert.deepEqual([afterMoveRun.ids[0], [...afterMoveRun.held]], ["mv", [["mv", ["mp"]]]], "the section moved first, the paragraph changed in it held by it");
  assert.equal(afterMoveRun.ids.length, 12);
  // The blocks named hold all they hold: a Sheet area named is pictured with each of its panels.
  assert.deepEqual([...blocksToPicture(nested, nestLook, ["sh"]).held], [["sh", ["st1", "st2"]]]);

  // The report's own script or style changed with no block ("no block changed" over a list of
  // cards read as a contradiction): every card, said so, and those past the twelve kept unseen; a run
  // of the blocks named keeps the script and style it was compared with.
  const scripted = (code) => `<main class="doc-page"><figure class="doc-figure" data-block-id="f1"><h3>图</h3><div data-doc-chart="own"></div></figure><p data-block-id="p1">话</p></main><script>DocCharts.define("own", () => { ${code} });</script>`;
  assert.equal(pageOf(scripted("a()")), pageOf(scripted("a()").replace("<p", "\n<p")), "blocks are none of it");
  assert.notEqual(pageOf(scripted("a()")), pageOf(scripted("b()")));
  assert.equal(pageOf("<main><p data-block-id=\"p\">话</p><template><script>x()</script></template></main>"), "", "none, nor a template's");
  const scriptLook = { ...look(blocksOf(scripted("a()"))), page: pageOf(scripted("a()")) };
  const scriptRun = blocksToPicture(blocksOf(scripted("b()")), scriptLook, null, { page: pageOf(scripted("b()")) });
  assert.deepEqual([scriptRun.ids, scriptRun.pageChanged, scriptRun.groups[0].kind], [["f1"], true, "cards"]);
  assert.equal(scriptRun.why, `${cards.replace("the cards", "the cards, not changed themselves")}: the document's own <script> or <style> changed since the last look, which may draw any of them`);
  assert.equal(nextBaseline(blocksOf(scripted("b()")), scriptLook, scriptRun, { page: pageOf(scripted("b()")) }).page, pageOf(scripted("b()")));
  assert.equal(nextBaseline(blocksOf(scripted("b()")), scriptLook, blocksToPicture(blocksOf(scripted("b()")), scriptLook, ["p1"]), { named: ["p1"], page: pageOf(scripted("b()")) }).page, scriptLook.page);
  // A run of the blocks named says what it did not picture that a plain run would, before its
  // verdict (found testing the skill with Agents, 2026-10-28: a run of named tables after a fix never pictured the
  // chart the fix redrew, and said nothing): the cards the changed script may draw again, outside
  // those named, and the blocks changed or moved outside them, each the outermost; nothing when it
  // named them, or when nothing changed.
  const namedRun = blocksToPicture(blocksOf(scripted("b()")), scriptLook, ["p1"], { page: pageOf(scripted("b()")) });
  assert.deepEqual([namedRun.ids, namedRun.pageChanged, namedRun.left], [["p1"], true, { changed: [], cards: ["f1"], since: "the last look", first: false }]);
  const tagsOf = (found) => new Map([...found].map(([id, { tag }]) => [id, tag]));
  assert.equal(notPicturedLine({ ...namedRun, tags: tagsOf(blocksOf(scripted("b()"))) }, "demo"), "Not pictured by this run, which pictures the blocks named alone: 1 card the change of the document's own <script> or <style> since the last look may draw again (figure.doc-figure f1). gallery qa demo pictures them.");
  assert.equal(blocksToPicture(blocksOf(scripted("b()")), scriptLook, ["f1"], { page: pageOf(scripted("b()")) }).left.cards.length, 0, "the card named: nothing left");
  assert.equal(notPicturedLine(blocksToPicture(blocksOf(scripted("a()")), scriptLook, ["p1"], { page: pageOf(scripted("a()")) })), null, "nothing changed: no line");
  assert.equal(notPicturedLine(scriptRun), null, "a plain run: no line");
  // No earlier look (a review of 2026-10-29: a --blocks run on a document exported and never looked
  // at said nothing of the cards a plain run then pictured): every card outside those named.
  const neverLooked = blocksToPicture(blocksOf(scripted("b()")), null, ["p1"], { page: pageOf(scripted("b()")) });
  assert.deepEqual(neverLooked.left, { changed: [], cards: ["f1"], since: "", first: true });
  assert.equal(notPicturedLine({ ...neverLooked, tags: tagsOf(blocksOf(scripted("b()"))) }, "demo"), "Not pictured by this run, which pictures the blocks named alone: no earlier look: 1 card never pictured (figure.doc-figure f1). gallery qa demo pictures them.");
  assert.deepEqual(blocksToPicture(blocksOf(scripted("b()")), null, ["f1"]).left.cards, [], "the only card named: nothing left");
  const outside = blocksOf(html.replace("一段  话", "改过的一段话").replace("<li data-block-id=\"l1\">一</li>", "<li data-block-id=\"l1\">改过的一</li>"));
  const namedEdited = blocksToPicture(outside, before, ["t1"]);
  assert.deepEqual([namedEdited.left.changed, namedEdited.left.cards], [["p1", "l1"], []], "the changed blocks outside the one named; no card, the script the same");
  assert.equal(notPicturedLine({ ...namedEdited, tags: tagsOf(outside) }, "demo"), "Not pictured by this run, which pictures the blocks named alone: 2 blocks changed or moved since the last look (p p1, li l1). gallery qa demo pictures them.");
  assert.deepEqual(blocksToPicture(outside, before, ["s1"]).left.changed, [], "held by the section named: pictured with it");
  // Each line of a run's output a separate line: the not-pictured line last before the verdict.
  const namedLines = describeLooks([{ width: 1024, findings: [], counts: null, pictures: [] }], sourceIndex(html), { ...namedEdited, tags: tagsOf(outside) }, { slug: "demo" }).lines;
  assert.equal(namedLines.at(-1), notPicturedLine({ ...namedEdited, tags: tagsOf(outside) }, "demo"));
  const sameRun = blocksToPicture(blocksOf(scripted("a()")), scriptLook, null, { page: pageOf(scripted("a()")) });
  assert.equal(sameRun.why, `${cards}: no block changed since the last look, nor the document's own <script> or <style>`);
  const manyScripted = (code) => `<main class="doc-page">${Array.from({ length: 15 }, (_, at) => `<figure data-block-id="c${at}"></figure>`).join("")}</main><style>${code}</style>`;
  const manyStyled = blocksToPicture(many, { ...look(many), page: pageOf(manyScripted("a{}")) }, null, { page: pageOf(manyScripted("b{}")) });
  assert.deepEqual(nextBaseline(many, { ...look(many), page: "x" }, manyStyled, { page: "y" }).unseen, ["c12", "c13", "c14"], "past the twelve: unseen, pictured at the next run");

  // A package changed since the last look (its stamp), its instances' markup as it was (found testing
  // the skill with Agents, 2026-11-05: a board's style changed and nothing of it was pictured): its instances changed
  // blocks, under a heading of their own naming it, into changed/; with a paragraph changed too, both;
  // a baseline that says nothing of packages, or a package it does not know, pictures as before; a run
  // of the blocks named says them among what it left; and what is kept takes the stamp only once every
  // instance of it was pictured.
  const boarded = (words = "话") => blocksOf(`<main class="doc-page"><p data-block-id="p1">${words}</p><div class="board" data-doc-component="local/board" data-block-id="b1"><h3>板</h3></div><div class="board" data-doc-component="local/board" data-block-id="b2"><h3>另一块</h3></div><div class="strip" data-doc-component="local/strip" data-block-id="s1"><h3>条</h3></div></main>`);
  assert.deepEqual([boarded().get("b1").package, boarded().get("p1").package], ["local/board", null]);
  const boardLook = { ...look(boarded()), unseen: [], packages: { "local/board": "aaaa", "local/strip": "cccc" } };
  const restyledRun = blocksToPicture(boarded(), boardLook, null, { packages: { "local/board": "bbbb", "local/strip": "cccc" } });
  assert.deepEqual([restyledRun.ids, restyledRun.groups.map(({ kind, why }) => [kind, why]), [...restyledRun.restyled]], [["b1", "b2"], [["changed", "the instances of a custom block changed since the last look (local/board)"]], [["local/board", ["b1", "b2"]]]], JSON.stringify(restyledRun.groups));
  const withWords = blocksToPicture(boarded("改过的话"), boardLook, null, { packages: { "local/board": "bbbb", "local/strip": "cccc" } });
  assert.deepEqual(withWords.groups.filter(({ kind }) => kind === "changed").map(({ why, ids }) => [why, ids]), [["the blocks changed since the last look", ["p1"]], ["the instances of a custom block changed since the last look (local/board)", ["b1", "b2"]]], "a paragraph changed besides: both into changed/");
  assert.deepEqual(blocksToPicture(boarded(), look(boarded()), null, { packages: { "local/board": "bbbb" } }).ids, ["b1", "b2", "s1"], "a baseline with no packages: as it pictured before, every card");
  assert.deepEqual(blocksToPicture(boarded(), { ...boardLook, packages: { "local/strip": "cccc" } }, null, { packages: { "local/board": "bbbb", "local/strip": "cccc" } }).ids, ["b1", "b2", "s1"], "a package the baseline does not know: as it was");
  assert.deepEqual(readBaseline(JSON.stringify({ blocks: {}, packages: { "local/board": "aaaa", "local/x": 3 } })).packages, { "local/board": "aaaa" }, "blocks.json read whatever it holds");
  assert.equal(readBaseline(JSON.stringify({ blocks: {} })).packages, undefined);
  const restyledNamed = blocksToPicture(boarded(), boardLook, ["p1"], { packages: { "local/board": "bbbb", "local/strip": "cccc" } });
  assert.deepEqual([restyledNamed.left.changed, restyledNamed.left.restyled, restyledNamed.left.packages], [[], ["b1", "b2"], ["local/board"]]);
  assert.equal(notPicturedLine({ ...restyledNamed, tags: tagsOf(boarded()) }, "demo"), "Not pictured by this run, which pictures the blocks named alone: 2 instances of a custom block changed since the last look, local/board (div.board b1, div.board b2). gallery qa demo pictures them.");
  assert.deepEqual(nextBaseline(boarded(), boardLook, restyledRun, { packages: { "local/board": "bbbb", "local/strip": "cccc" } }).packages, { "local/board": "bbbb", "local/strip": "cccc" }, "pictured: taken as it is now");
  assert.deepEqual(nextBaseline(boarded(), boardLook, restyledRun, { seen: new Set(["b1"]), packages: { "local/board": "bbbb", "local/strip": "cccc" } }).packages, { "local/board": "aaaa", "local/strip": "cccc" }, "an instance of it not pictured: the stamp it was compared with");
  assert.deepEqual(nextBaseline(boarded(), boardLook, restyledNamed, { named: ["p1"], packages: { "local/board": "bbbb", "local/strip": "cccc" } }).packages, boardLook.packages, "a run of the blocks named keeps the packages it was compared with");

  // Where a moved block is pictured (page pixels): with the last NEIGHBOUR_EDGE px of the block before
  // it and the first of the block after it, however tall they are; a block taller than MOVED_WHOLE
  // as its two joins, its first and its last MOVED_PART px each with its neighbour's edge.
  const box = (top, bottom, left = 16, right = 728) => ({ left, right, top, bottom });
  assert.deepEqual(movedClips({ block: box(5000, 5300), above: box(1000, 5000), below: box(5300, 9000) }), [{ part: "", clip: { x: 16, y: 5000 - NEIGHBOUR_EDGE, width: 712, height: 300 + 2 * NEIGHBOUR_EDGE } }], "a short block between two tall ones");
  assert.deepEqual(movedClips({ block: box(100, 300), above: box(40, 90), below: null }), [{ part: "", clip: { x: 16, y: 40, width: 712, height: 260 } }], "a short neighbour whole, none after");
  assert.deepEqual(movedClips({ block: box(0, 300, 380, 728), above: box(0, 900, 16, 360), below: null }), [{ part: "", clip: { x: 16, y: 0, width: 712, height: 300 } }], "a column beside it: the part of it level with the block");
  const tall = movedClips({ block: box(2000, 2000 + MOVED_WHOLE + 1), above: box(0, 2000), below: box(2000 + MOVED_WHOLE + 1, 9000) });
  assert.deepEqual(tall.map(({ part, clip }) => [part, clip.y, clip.height]), [
    ["top", 2000 - NEIGHBOUR_EDGE, NEIGHBOUR_EDGE + MOVED_PART], ["bottom", 2000 + MOVED_WHOLE + 1 - MOVED_PART, MOVED_PART + NEIGHBOUR_EDGE],
  ], "a tall block: its two joins");
  assert.deepEqual(movedClips({ block: box(10, 20) }).map(({ clip }) => clip.height), [10], "alone");
}

// ---------- the columns each cell ends in, as the kit's slots tile them ----------
{
  const tables = [
    "<tr><th>a</th><th>b</th><th>c</th></tr><tr><td>1</td><td>2</td><td>3</td></tr>",
    "<tr><th rowspan=\"2\">a</th><th colspan=\"2\">b</th></tr><tr><th>b1</th><th>b2</th></tr><tr><td>1</td><td>2</td><td>3</td></tr>",
    "<tr><td rowspan=\"3\">a</td><td>b</td><td colspan=\"2\">c</td></tr><tr><td colspan=\"2\">d</td><td rowspan=\"2\">e</td></tr><tr><td>f</td><td>g</td></tr>",
    "<tr><td colspan=\"3\">all</td></tr><tr><td>1</td><td rowspan=\"2\" colspan=\"2\">big</td></tr><tr><td>2</td></tr>",
  ];
  const { document } = new JSDOM(`<!doctype html><body>${tables.map((rows) => `<table><tbody>${rows}</tbody></table>`).join("")}</body>`).window;
  for (const table of document.querySelectorAll("table")) {
    const slots = slotsOf([...table.rows]);
    assert.ok(slots, table.outerHTML);
    const { columnOf, columns } = cellColumns(table);
    assert.equal(columns, slots.columns, table.outerHTML);
    for (const [cell, { c, cols }] of slots.places) assert.equal(columnOf.get(cell), c + cols - 1, `${cell.textContent} in ${table.outerHTML}`);
  }
}

// ---------- an address named ----------
{
  const base = "file:///C:/Users/a/studio/exports/report.html";
  assert.equal(urlName("file:///C:/Users/a/studio/exports/missing/local%20pic.png", base), "missing/local pic.png", "a file beside the export by its path from there");
  assert.equal(urlName(`data:image/png;base64,${"A".repeat(100)}`, base), `data:image/png;base64,AAAAAAAA… (122 characters)`);
  assert.equal(urlName("https://example.com/bg.png", base), "https://example.com/bg.png");
  const long = `file:///C:/Users/a/elsewhere/${"deep/".repeat(12)}picture.png`;
  assert.equal(urlName(long, base), `…${long.slice(-59)}`, "a long one by its end, where the file's name is");
  assert.ok(urlName(long, base).endsWith("/picture.png"));
}

// ---------- a finding's place ----------
{
  const html = `<!doctype html>
<html><head><title>t</title></head>
<body>
<main class="doc-page">
  <section class="doc-section">
    <h2>第一节</h2>
    <p data-block-id="p1">有身份的段落</p>
    <p>没有身份的
      一段话（含 code 和中文）</p>
    <figure class="doc-figure">
      <h3>季度 收入</h3>
      <div data-doc-chart="dots"><script type="application/json">[]</script></div>
    </figure>
    <table><thead><tr><th>地区</th><th>收入</th></tr></thead></table>
    <div id="own-widget"><span></span></div>
    <template><p>模板里的段落</p></template>
    <p>重复的一段</p>
    <div>
      <div>套着的字</div></div>
    <p>重复的一段</p>
  </section>
</main>
</body></html>`;
  const index = sourceIndex(html);
  const text = (tag, words) => ({ tag, words: wordsOf(words), text: words });
  assert.equal(placeOf(null, index), "the page");
  assert.equal(placeOf({ blocks: ["p1"], element: "p", tag: "p" }, index), 'doc.html:7 [data-block-id="p1"]', "a block id's line");
  assert.equal(placeOf({ blocks: ["gone"], card: text("h3", "季度收入"), element: "svg", tag: "svg" }, index), 'doc.html:11 card "季度收入"', "a card by its title, its blanks aside");
  assert.equal(placeOf({ header: text("th", "地区"), element: "div.doc-table-wrap", tag: "div" }, index), 'doc.html:14 table "地区"');
  assert.equal(placeOf({ header: text("th", "地区"), table: "各地区收入", element: "div.doc-table-wrap", tag: "div" }, index), 'doc.html:14 table "各地区收入"', "a table by its name (its caption), found by its first header cell");
  assert.equal(placeOf({ blocks: ["p1"], header: text("th", "地区"), table: "各地区收入", element: "td", tag: "td" }, index), 'doc.html:7 [data-block-id="p1"] table "各地区收入"');
  assert.equal(placeOf({ texts: [text("p", "没有身份的 一段话（含 code 和中文）")], element: "p", tag: "p" }, index), 'doc.html:8 <p> "没有身份的 一段话（含 code 和中文）"', "the element by its words, across lines");
  assert.equal(placeOf({ texts: [text("p", "没有身份的一段话（含code和中文）")], element: "img", tag: "img" }, index), 'doc.html:8 img in <p> "没有身份的一段话（含code和中文）"', "what holds the element");
  assert.equal(placeOf({ ids: ["own-widget"], element: "span", tag: "span" }, index), "doc.html:15 #own-widget");
  assert.equal(placeOf({ section: text("h2", "第一节"), element: "span", tag: "span" }, index), 'doc.html:6 span in the section "第一节"');
  assert.equal(placeOf({ texts: [text("p", "模板里的段落")], element: "p", tag: "p" }, index), "p (not found in doc.html)", "a template's content is not the page");
  assert.equal(placeOf({ blocks: ["p1"], card: text("h3", "季度收入"), element: "svg", tag: "svg" }, index), 'doc.html:7 [data-block-id="p1"] card "季度收入"', "a block id first, the card named");
  // Equal elements are as many places, by which of them the page found (nth, in the file's order).
  const nth = (tag, words, at) => ({ texts: [{ ...text(tag, words), nth: at }], element: tag, tag });
  assert.deepEqual([0, 1, 5].map((at) => placeOf(nth("p", "重复的一段", at), index)), ['doc.html:17 <p> "重复的一段"', 'doc.html:20 <p> "重复的一段"', 'doc.html:20 <p> "重复的一段"']);
  assert.deepEqual([0, 1].map((at) => placeOf(nth("div", "套着的字", at), index)), ['doc.html:18 <div> "套着的字"', 'doc.html:19 <div> "套着的字"'], "the outer one first, as the page counts");

  // The text: a line a look (the laptop's window saying only what it added; the disclosures closed in
  // the file and opened for the pictures), a finding seen alike in several looks (or by two elements
  // at one place) said once, and counted once in the levels the command's last line says; info said
  // but what a table that scrolls does (the kit's other notes, a code block scrolling on a phone with
  // its picture, a code title cut), the tables that scroll listed by line and name with their
  // directions, the pictures of this run: the flagged elements', then the blocks' (a moved one with
  // its neighbours), then the tiles' folder.
  const finding = (kind, what, extra = {}) => ({ kind, what, anchor: null, shot: null, state: "", ...extra });
  const card = { blocks: [], card: text("h3", "季度收入"), element: "svg", tag: "svg" };
  const table = { blocks: [], header: text("th", "地区"), table: "各地区收入", element: "div.doc-table-wrap", tag: "div" };
  const code = { blocks: ["p1"], element: "div.doc-code", tag: "div" };
  const picture = (name) => path.join(os.tmpdir(), name);
  const looks = [1024, 360].map((width) => ({
    width,
    counts: { charts: 1, tables: 1, details: 2, closed: 2, sheets: 0, cards: width === 360 ? 1 : 0, cardsOpened: width === 360 ? 1 : 0, height: 900 },
    pictures: [
      { shot: 1, file: picture(`${width}-01-chart-empty.png`) }, { shot: 7, file: picture(`${width}-07-code-scrolls.png`) },
      { block: "p1", file: picture(`${width}-p1.png`) }, { block: "p1", part: "sheet2", file: picture(`${width}-p1-sheet2.png`) }, { tile: true, file: picture(path.join("tiles", `${width}-01.png`)) },
    ],
    held: { covered: ["h1", "h2"], missed: width === 360 ? ["h3", "h2"] : [] },
    findings: [
      finding("chart-empty", "the bar chart drew nothing", { anchor: card, shot: 1 }),
      finding("chart-empty", "the bar chart drew nothing", { anchor: card, shot: 1, state: "" }), // seen again in another state
      finding("chart-empty", "the bar chart drew nothing", { anchor: card, shot: 3 }), // another element at the same place
      finding("table-scrolls", "800px wide in a 336px frame", { anchor: table, shot: 2, scroll: { sideways: true, down: width === 360, name: "各地区收入" } }),
      finding("table-columns", "of 2 columns, 1 out of sight (\"收入\")", { anchor: table, shot: 2 }),
      finding("layout-note", "the kit notes labels-thinned: 2 of 8 category names left out to fit (one in 2 shown)", { anchor: card, shot: 5 }),
      finding("code-scrolls", `the code is ${width === 360 ? 1300 : 860}px tall, its frame 820px: a reader scrolls inside it for the rest`, { anchor: code, shot: 7 }),
      ...(width === 1024 ? [finding("code-scrolls", "the code is 1119px wide, its frame 712px, its lines left unwrapped: a reader scrolls sideways for the rest", { anchor: code, shot: 7, level: "info" })] : []),
      ...(width === 360 ? [finding("code-title-cut", 'its title "src/editor/input/text-input.js" is cut to fit its header (176px of words in 127px)', { anchor: code, shot: 7 })] : []),
    ],
  }));
  looks.splice(1, 0, { width: 1024, label: "1024×768", laptop: true, counts: null, pictures: [], findings: [
    finding("table-rows", "the frame shows 5 of 9 rows: …", { anchor: table, shot: 2 }),
    finding("table-scrolls", "400px tall in a 300px frame", { anchor: table, shot: 2, scroll: { sideways: false, down: true, name: "各地区收入" } }),
  ] });
  const folder = os.tmpdir();
  const groups = [
    { kind: "changed", why: "the blocks changed since the last look", ids: ["p1", "f9"], rest: ["q1", "q2"] },
    { kind: "cards", why: "the cards no look has pictured yet (not changed themselves)", ids: [], rest: ["c7"] },
  ];
  const chosen = { ids: ["p1", "f9"], why: groups[0].why, groups, rest: ["q1", "q2", "c7"], unknown: [], moved: new Set(["p1"]), held: new Map([["p1", ["h1", "h2", "h3"]]]), changed: new Set(["h1", "h2"]), tags: new Map([["p1", "p"], ["c7", "div.doc-table-wrap"]]) };
  const described = describeLooks(looks, index, chosen, { folder, slug: "demo" });
  const { lines, levels } = described;
  assert.deepEqual(levels, { fail: 1, warn: 3, unverified: 0, info: 5 });
  assert.deepEqual(described.looks, [{ label: "1024", fail: 2, warn: 2 }, { label: "1024×768", fail: 0, warn: 1 }, { label: "360", fail: 2, warn: 0 }], "each look's counts, for the verdict");
  // The pictures first (the blocks', a line each; the flagged ones; the tiles), the tables that
  // scroll as information, the findings, then each look's counts (an Agent that read the first
  // lines or the last ones of a long output missed half of it).
  const counts = lines.slice(-3);
  assert.equal(counts[0], "1024px  fail 2 · warn 2 · unverified 0 · 1 table scrolls (→ 1); 1 chart, 1 table, 2 disclosures (closed in the file, opened for the pictures), 0 Sheets shown besides the first, page 900px tall");
  assert.equal(counts[1], "1024×768  fail 0 · warn 1 · unverified 0 · 1 table scrolls (↓ 1); only what the 1024px look did not find");
  assert.ok(counts[2].startsWith(" 360px  fail 2 · warn 0 · unverified 0 · 1 table scrolls (→ 1, ↓ 1);"), counts[2]);
  assert.ok(counts[2].endsWith("0 Sheets shown besides the first, 1 detail card (closed in the file, opened in turn), page 900px tall"), counts[2]);
  // The pictures are named nowhere in the lines (the list at the end names them once): the blocks past
  // the sixty a run pictures are said with the command that pictures them; the tables that scroll as
  // information; the findings, each without its pictures; the counts.
  assert.deepEqual(lines.slice(0, -3), [
    "2 changed blocks past the 60 a run pictures, not pictured (q1, q2): gallery qa demo --blocks q1,q2",
    `INFO       table-scrolls: doc.html:14 "各地区收入": → 1024, 360px; ↓ 1024×768, 360px (${SCROLLS})`,
    'FAIL       chart-empty: doc.html:11 card "季度收入"',
    "           1024, 360px: the bar chart drew nothing",
    'WARN       table-columns: doc.html:14 table "各地区收入"',
    '           1024px: of 2 columns, 1 out of sight ("收入")',
    `           ${ADVICE["table-columns"]}`,
    'WARN       code-scrolls: doc.html:7 [data-block-id="p1"]',
    "           1024px: the code is 860px tall, its frame 820px: a reader scrolls inside it for the rest",
    `           ${ADVICE["code-scrolls"]}`,
    'WARN       table-rows: doc.html:14 table "各地区收入"',
    "           1024×768px: the frame shows 5 of 9 rows: …",
    'INFO       layout-note: doc.html:11 card "季度收入"',
    "           1024, 360px: the kit notes labels-thinned: 2 of 8 category names left out to fit (one in 2 shown)",
    'INFO       code-scrolls: doc.html:7 [data-block-id="p1"]',
    "           1024px: the code is 1119px wide, its frame 712px, its lines left unwrapped: a reader scrolls sideways for the rest",
    "           360px: the code is 1300px tall, its frame 820px: a reader scrolls inside it for the rest",
    // Down and sideways: what to do of each, the height's first (found testing the skill with Agents, 2026-10-28).
    `           ${ADVICE["code-scrolls"]}`,
    `           ${CODE_SIDEWAYS}`,
    'INFO       code-title-cut: doc.html:7 [data-block-id="p1"]',
    '           360px: its title "src/editor/input/text-input.js" is cut to fit its header (176px of words in 127px)',
  ]);
  // The pictures to open, for the list at the end, in sections: each place a FAIL or a WARN names, one
  // picture of it, the narrowest width it was flagged at (INFO needs none), then the tiles asked for; a
  // plain run's pictures of the blocks changed and the cards are kept, not listed (the user's 2026-11-13:
  // a dozen pictures opened for each change), and said under what needs no look.
  const listing = described.pictures;
  assert.deepEqual([listing.slug, listing.folder], ["demo", folder]);
  assert.deepEqual(listing.sections.map(({ title, items }) => [title, items.map(({ count, names, text: words }) => [count, names, words])]), [
    ["The elements flagged in the findings above", [
      [1, ["360-01-chart-empty.png"], 'FAIL chart-empty doc.html:11 card "季度收入"'],
      [1, ["1024-07-code-scrolls.png"], 'WARN code-scrolls doc.html:7 [data-block-id="p1"]'],
    ]],
    ["The page in tiles", [[2, ["tiles/<width>-<n>.png"], "the page as it opens (each Sheet area with the panel it shows first): 2 tiles"]]],
  ]);
  assert.equal(listing.kept, 4, "the changed block's four pictures kept, not listed");
  // The pictures kept, hidden blocks and the INFO notes need no look (found testing the skill with Agents,
  // 2026-10-29: "pictured" over no picture at all).
  assert.deepEqual(listing.unneeded, [
    "这次给 1 个改动的块拍的 4 张图，检查已经看过，标出的问题都在上面，不用打开",
    "一个块在任何宽度都不显示，读者看不到（f9）",
    "另有 1 个没改过的卡片这次没有拍，没有改动也没有警告（div.doc-table-wrap c7）",
    "INFO 的 5 条（它们不是问题，读者会自己滚动表格等）",
  ]);
  // Without the folder, each picture by its whole path.
  const bare = describeLooks(looks, index).pictures;
  assert.equal(bare.sections[0].items[0].names[0], path.join(folder, "360-01-chart-empty.png").split(path.sep).join("/"));
  // A run of tiles alone says nothing of blocks; the disclosures as the files have them. Each Sheet
  // panel shown in turn is tiled apart and counted apart, by its tab's number and words.
  const sheetTile = (width, n) => ({ tile: true, sheet: { number: 3, label: "第二页" }, file: path.join(folder, "tiles", `${width}-sheet3-0${n}.png`) });
  const tiledLooks = [{ ...looks[0], pictures: [...looks[0].pictures, sheetTile(1024, 1), sheetTile(1024, 2)] }];
  const cardTile = (n) => ({ tile: true, card: { number: 1, label: "敕版" }, file: path.join(folder, "tiles", `1024-card1-0${n}.png`) });
  tiledLooks[0].pictures.push(cardTile(1), cardTile(2));
  const tilesOnly = describeLooks(tiledLooks, index, { ids: [], why: null, rest: [], unknown: [], tiles: true, moved: new Set(), groups: [], tags: new Map() }, { folder });
  assert.ok(!tilesOnly.lines.some((line) => /^The blocks|^ {2}and \d+ blocks? more/.test(line)), tilesOnly.lines.join("\n"));
  assert.deepEqual(tilesOnly.pictures.sections.find(({ title }) => title === "The page in tiles").items.map(({ count, names, text: words }) => [count, names, words]), [
    [1, ["tiles/<width>-<n>.png"], "the page as it opens (each Sheet area with the panel it shows first): 1 tile"],
    [2, ["tiles/<width>-sheet<i>-<n>.png"], 'each other Sheet panel, shown in turn: sheet3 "第二页" 2 tiles'],
    [2, ["tiles/<width>-card<i>-<n>.png"], 'each detail card, opened in turn as the window shows it, its content scrolled a tile at a time: card1 "敕版" 2 tiles'],
  ]);
  // The pictures named by their looks in braces, from the run's folder; others whole.
  assert.deepEqual(picturesSaid([path.join(folder, "changed", "1024-ab.png"), path.join(folder, "changed", "736-ab.png"), path.join(folder, "changed", "360-ab.png"), path.join(folder, "changed", "1024-ab-top.png"), path.join(folder, "flagged", "1024x768-03-table-rows.png"), path.join(folder, "flagged", "1024x768-03-table-rows.png")], folder), [
    "changed/{1024,736,360}-ab.png", "changed/1024-ab-top.png", "flagged/1024x768-03-table-rows.png",
  ]);
  assert.deepEqual(picturesSaid([path.join(path.dirname(folder), "elsewhere.png")], folder), [path.join(path.dirname(folder), "elsewhere.png").split(path.sep).join("/")]);
  // What the summary counts as a chart: a declared one; none inside a developer's frame.
  {
    const had = globalThis.document;
    globalThis.document = new JSDOM('<main><div data-doc-chart="x"></div><div data-doc-dev><div data-doc-chart="y"></div></div><div class="doc-table-wrap"></div></main>').window.document;
    try {
      assert.deepEqual([inventory().charts, inventory().tables], [1, 1]);
    } finally {
      if (had === undefined) delete globalThis.document;
      else globalThis.document = had;
    }
  }
  // Before the verdict, the pictures of a check or a trial in one hint: how many and where, those that show it
  // whole (`first`) named, the looks of a block in braces; none needs opening (the user's 2026-11-13: the
  // commands can show, the workflow asks no look of the Agent); none taken, no line.
  const other = path.join(path.dirname(folder), "other");
  const firstOnes = [path.join(folder, "changed", "1024-ab.png"), path.join(folder, "changed", "360-ab.png")];
  assert.equal(unopenedSaid([{ folder, files: [...firstOnes, path.join(folder, "flagged", "736-01-overflow.png"), path.join(folder, "changed", "1024-ab.png")] }, { folder: other, files: [path.join(other, "cards", "1024-c7.png")] }], { first: firstOnes }), `提示：4 pictures in ${folder.split(path.sep).join("/")}/, ${other.split(path.sep).join("/")}/ (the whole of it: ${folder.split(path.sep).join("/")}/changed/{1024,360}-ab.png): none needs opening; open one when you want to see it`);
  assert.equal(unopenedSaid([{ folder, files: [path.join(folder, "after.png")] }]), `提示：1 picture in ${folder.split(path.sep).join("/")}/: none needs opening; open one when you want to see it`, "a hint, nothing asked");
  assert.ok(!/\/ \S/.test(unopenedSaid([{ folder, files: [path.join(folder, "check", "1280-light.png")] }])), "no space after a folder: each picture is one path to copy");
  assert.equal(unopenedSaid([{ folder, files: [] }]), null);
  assert.equal(unopenedSaid([]), null);
  // The browser qa looks with (startBrowser): a launch that fails is tried once more, in a fresh
  // profile of its own, each profile removed (a trial install of the skill alone, 2026-10-28: a browser
  // installed did not start once, puppeteer blaming a profile in use); both failing, the error holds
  // each attempt's message, said without puppeteer's advice on the profile.
  {
    const profiles = [];
    let closed = 0;
    const exists = (folder) => fs.access(folder).then(() => true, () => false);
    const flaky = async ({ profile }) => {
      profiles.push(profile);
      assert.ok(await exists(profile), "a profile folder made for each attempt");
      if (profiles.length === 1) throw new Error("The browser is already running for x. Use a different `userDataDir` or stop the running browser first.");
      return { browser: "the browser", stop: async () => void (closed += 1) };
    };
    const started = await startBrowser({ executablePath: "chrome", start: flaky });
    assert.deepEqual([started.browser, profiles.length, new Set(profiles).size, started.failures.length], ["the browser", 2, 2, 1], "tried once more, in another profile");
    assert.equal(await exists(profiles[0]), false, "the failed attempt's profile removed");
    await started.close();
    assert.deepEqual([closed, await exists(profiles[1])], [1, false], "closed, then its profile removed");
    const tries = [];
    const failing = async ({ profile }) => {
      tries.push(profile);
      throw new Error(`no start ${tries.length}. Use a different \`userDataDir\` or stop the running browser first.`);
    };
    const error = await startBrowser({ executablePath: "chrome", start: failing }).then(() => null, (thrown) => thrown);
    assert.deepEqual([tries.length, error?.failures.length, startFailure(error)], [2, 2, "no start 2."], "twice, then the last reason without the advice");
    assert.ok(!(await Promise.all(tries.map(exists))).some(Boolean), "no profile left");
  }
  assert.deepEqual([{ details: 0, closed: 0 }, { details: 1, closed: 1 }, { details: 3, closed: 1 }, { details: 2, closed: 0 }].map(disclosuresSaid), [
    "0 disclosures", "1 disclosure (closed in the file, opened for the pictures)", "3 disclosures (1 closed in the file, opened for the pictures)", "2 disclosures (open in the file)",
  ]);
  // A column out of sight is no failure: what to do when the reader must see it is said once under
  // its lines (an Agent read "keep the columns" as leaving a header it could have shortened),
  // its long values first (found testing the skill with Agents, 2026-10-29: two rounds of shorter headers left the
  // table too wide, its cells of "0.691907 ± 0.001012" setting the column's width).
  assert.equal(ADVICE["table-columns"], "not a failure. If the reader must see the column on a desktop, write its long values compactly (a cell of numbers stays on one line, so its longest value sets the column's width: a range as a–b, fewer digits), move a unit out of its header into the line above the table, shorten the header, or split the table; never delete a column to silence this");
  // A page wider than the window says what to do with words that cannot break; text over text,
  // and text a viewBox scales small, how to give it room, never to drop it.
  assert.equal(ADVICE["labels-hidden"], undefined);
  assert.match(ADVICE["chart-text-overlap"], /shorten the labels.*move one.*more room.*never delete a label/);
  assert.match(ADVICE["svg-text-small"], /^not a failure\. The viewBox scales the drawing's text with it: give the text a larger font-size in the viewBox's units.*never drop the labels to silence this$/);
  assert.match(ADVICE.overflow, /wrap each in <code>.*max-width: 100%.*never cut or rewrite a path/);
  // Code that scrolls says what to do in the Agent's terms, on its <pre>, never by the kit's classes
  // (a doc-code--folded on a plain <pre> does nothing); sideways, of its lines (found testing the skill with Agents, 2026-10-28).
  assert.ok(ADVICE["code-scrolls"].includes('style="--doc-code-height: none" on its <pre>') && !/div\.doc-code|doc-code--folded|folded/.test(ADVICE["code-scrolls"]), ADVICE["code-scrolls"]);
  assert.match(CODE_SIDEWAYS, /^not a failure\. .*let them wrap \(take data-wrap="false" off its <pre>\).*may scroll; never cut a line/);
  const scrolling = (...said) => ({ kind: "code-scrolls", said: new Map(said.map((words) => [words, {}])) });
  assert.deepEqual([
    adviceOf(scrolling("the code is 900px tall, its frame 820px: …")), adviceOf(scrolling("the code is 900px wide, its frame 712px: …")),
    adviceOf(scrolling("the code is 900px wide, its frame 712px: …", "the code is 900px tall, its frame 820px: …")), adviceOf({ kind: "table-rows", said: new Map() }),
  ], [[ADVICE["code-scrolls"]], [CODE_SIDEWAYS], [ADVICE["code-scrolls"], CODE_SIDEWAYS], []]);
  assert.deepEqual(Object.keys(KINDS).filter((kind) => levelOf(kind, 1024) === "warn" && !ADVICE[kind]?.startsWith("not a failure. ")), ["table-rows"]);
}

// ---------- the preview's note: the kit's layout notes that fail, as they come and go ----------
{
  const gallery = newNames(await fs.readFile(path.join(projectRoot, "tests", "fixtures", "component-catalog", "doc.html"), "utf8")); // as the tools read it (its old names new)
  const note = checkPanel("component-catalog", gallery, {}, { directory: path.join(projectRoot, "tests", "fixtures", "component-catalog") });
  const dom = new JSDOM(`<!doctype html><html><body><main><figure class="doc-figure"><h3>各题得分</h3><div data-doc-chart="dots"><svg></svg></div></figure></main>${note}</body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
  const { document } = dom.window;
  const frame = () => new Promise((resolve) => dom.window.requestAnimationFrame(() => resolve()));
  const panel = document.querySelector("details.doc-checks");
  const chart = document.querySelector("[data-doc-chart]");
  const items = () => [...panel.querySelectorAll(".doc-checks-live li")].map((item) => item.textContent);
  assert.equal(panel.hidden, true, "hidden while there is nothing to say");
  assert.equal(document.querySelectorAll("script").length, 0, "its script took itself out of the page");
  assert.equal(panel.querySelector(".doc-checks-layout"), null, "no list of 排版提示: what is no failure is gallery qa's, for the Agent");
  // Notes that are no failure (labels shortened or left out to fit) show nothing.
  chart.setAttribute("data-doc-layout", "labels-truncated: 1 category name cut to fit\nlabels-thinned: 2 of 8 category names left out to fit (one in 2 shown)");
  await frame();
  await frame();
  assert.equal(panel.hidden, true, "notes that are no failure: nothing shown");
  // What gallery qa fails (a chart that drew nothing) is a failure, as qa reads it (layoutNotesOf),
  // said in Chinese (noteInWords), the kit's words in its tooltip; a note beside it that is no
  // failure is left out.
  chart.setAttribute("data-doc-layout", "data-missing: its table has merged cells: write each value in its own cell, the category on every row\nlabels-truncated: 1 category name cut to fit");
  await frame();
  await frame();
  assert.deepEqual([panel.hidden, panel.querySelector("summary").textContent], [false, "检查未通过 · 1 项"]);
  assert.deepEqual(items(), ["图形「各题得分」：图表没有画出来：从表格里没读到能画的数据"]);
  assert.equal(panel.querySelector(".doc-checks-live li").title, "data-missing: its table has merged cells: write each value in its own cell, the category on every row", "the kit's own words in its tooltip");
  chart.removeAttribute("data-doc-layout");
  await frame();
  await frame();
  assert.equal(panel.hidden, true, "gone with the kit's note");
  // A chart with nothing to draw (a table chart's table gone: data-missing) is a failure, as the full
  // checks say, said by its card's own line of why; a card without a title is named a chart card.
  document.querySelector("h3").remove();
  chart.setAttribute("data-doc-layout", 'data-missing: no table carries data-doc-chart-source="t1": put the table back, or delete the card\ndata-skipped: row 2 has no name in the first column');
  await frame();
  await frame();
  assert.deepEqual([panel.hidden, panel.querySelector("summary").textContent, items()], [false, "检查未通过 · 1 项", ["图形：图表没有画出来：从表格里没读到能画的数据"]], "no line in the card: the note in words");
  chart.removeAttribute("data-doc-layout");
  chart.append(Object.assign(document.createElement("div"), { className: "doc-chart-message", textContent: "这张图的数据表格不在页面上了。" }));
  chart.setAttribute("data-doc-layout", 'data-missing: no table carries data-doc-chart-source="t1": put the table back, or delete the card');
  await frame();
  await frame();
  assert.deepEqual(items(), ["图形：这张图的数据表格不在页面上了。"], "the card's own line of why");
  chart.removeAttribute("data-doc-layout");
  await frame();
  await frame();
  assert.equal(panel.hidden, true, "gone with it");
  // With a failure of the fast checks, a table's columns out of sight add nothing.
  const broken = checkPanel("component-catalog", gallery.replace('data-doc-show="filter:done"', 'data-doc-show="flter:done"'), {}, { directory: path.join(projectRoot, "tests", "fixtures", "component-catalog") });
  const failing = new JSDOM(`<!doctype html><html><body><table><tr><th>地区</th></tr></table>${broken}</body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
  failing.window.document.querySelector("table").setAttribute("data-doc-layout", "columns-hidden: of 5 columns, 3 out of sight (\"a\", \"b\", \"c\") (scroll sideways)");
  await new Promise((resolve) => failing.window.requestAnimationFrame(() => failing.window.requestAnimationFrame(resolve)));
  assert.equal(failing.window.document.querySelector("details.doc-checks summary").textContent, "检查未通过 · 1 项");
  assert.equal(failing.window.document.querySelector(".doc-checks-live").hidden, true);
  dom.window.close();
  failing.window.close();
}

console.log("Checked gallery check's look engine (src/cli/qa.mjs): the findings' levels and the kit's notes, a drawing's text scaled small and a figure's words past their box and words or marks cut at the bottom of a box, the sha256 an export says of its file, the blocks pictured (by rank, what the Agent draws first, a card in another folded into it, the moved first with its neighbours' edges, of two swapped the smaller, the changed and the cards not changed in groups, every card when the script or style changed) and what is kept of them for the next run (however many moved), the column each cell ends in, an address named, a finding's place in the document (block id, card, table, words and which of equal ones, id, section), the text printed (pictures first), the preview's note of the kit's layout notes that fail, said in Chinese, and the baseline kept (none of a starter, the text the export before was made from, its cards unseen, blocks without ids known by their markup).");

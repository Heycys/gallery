import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { EditMap } from "micromark-util-edit-map";
import { editMapFixed, originalConsume } from "../../src/formats/markdown/micromark-fix.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { put, renderView, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { commonIds, commonIdsWhole } from "../../src/formats/markdown/diff.mjs";
import { lineAt, lineCounter } from "../../src/render/report-tree.mjs";
import { documentScripts } from "../../src/render/chart-scripts.mjs";
import { LAST_SCANS, LAST_SCAN_BYTES, SCAN_BYTES_A_CHARACTER, SCAN_BYTES_A_NODE, forgetLastScan, forgetLastScans, innermostUnits, keepLastScan, keepScan, lastScansHeld, scan, scanOnce, scanScope, scanWeight, withScans } from "../../src/editor/source/blocks.mjs";
import { commitEdits } from "../../src/editor/source/commit.mjs";
import { hashOf } from "../../src/editor/source/html.mjs";
import { currentCatalog } from "../../src/shared/component-catalog.mjs";
import { groupsOf } from "../../src/editor/source/units.mjs";
import { refs, withRefs, ruleRefs } from "../../src/shared/document-refs.mjs";
import { KEPT_VIEWS, VIEW_BYTES_A_CHARACTER, VIEW_BYTES_A_FACT, VIEW_BYTES_A_NODE, factsWeight, keptViews, markdownFormat, weightOf } from "../../src/editor/formats.mjs";
import { rowsOf } from "../../src/editor/source/changes.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";

// What made a large Markdown slow on the server, each made linear without changing what it gives (2026-12-12;
// docs/folders.md "Large files"): micromark's EditMap (micromark-fix.mjs: no copy of
// every event at each container it closes), the lines of a page's checks (report-tree.mjs lineCounter), each block's unit
// (blocks.mjs innermostUnits), a unit's shell (units.mjs groupsOf), the LCS of a page's units (diff.mjs), one commit's
// scans shared (blocks.mjs withScans) and the scan of what a document's pages see kept across requests (keepLastScan, N1:
// the opening version of a commit naming its units by their ids never scanned, commit.mjs), the views a format keeps
// (formats.mjs keptViews: by the heap they hold) and the view a write made kept as the file's (render.mjs `parsed`,
// put.mjs, formats.mjs put), never one of other options.

let seed = 20261212;
const random = (n) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % Math.max(1, n);
};

// ---------- micromark's EditMap ----------
{
  assert.ok(editMapFixed(), "the parse's module put Gallery's consume in");
  const own = originalConsume();
  assert.equal(typeof own, "function", "micromark's own kept");
  assert.notEqual(EditMap.prototype.consume, own);
  // Random edits of random lists: the same events, in the same order, as micromark's own consume leaves.
  for (let round = 0; round < 400; round++) {
    const length = random(40);
    const events = Array.from({ length }, (_, at) => ["enter", { type: `e${at}` }, null]);
    const edits = Array.from({ length: random(6) }, () => [random(length + 1), random(4), Array.from({ length: random(3) }, (_, at) => ["exit", { type: `n${round}-${at}` }, null])]);
    const run = (consume) => {
      const map = new EditMap();
      for (const [at, remove, add] of edits) map.add(at, Math.min(remove, length - at), add.slice()); // add() merges into an edit of the same place: a copy each run
      const list = events.slice();
      consume.call(map, list);
      return JSON.stringify(list.map((event) => event[1].type));
    };
    assert.equal(run(EditMap.prototype.consume), run(own), JSON.stringify(edits));
  }
  // The version it was made against: a new micromark-util-edit-map fails here, for someone to look at its consume() again
  // (micromark-fix.mjs replaces it only when it leaves agrees()'s events alike, but agrees() cannot foresee every change).
  const manifest = JSON.parse(await fs.readFile(new URL("../../node_modules/micromark-util-edit-map/package.json", import.meta.url), "utf8"));
  assert.equal(manifest.version, "1.0.0", "micromark-util-edit-map was upgraded: read its consume() against src/formats/markdown/micromark-fix.mjs, then move this");
  // An upgraded consume() it must keep, the module loaded again on it: one that moves a field of the tokens (links shifted, as
  // its own comment foresees), one that reads a context agrees()'s events do not hold, one that throws. Kept every time, the
  // module's import never failing (every Markdown parse imports it); one that does what micromark's does is replaced.
  {
    const proto = EditMap.prototype;
    const MARK = Symbol.for("gallery.editMapConsume");
    const ORIGINAL = Symbol.for("gallery.editMapConsumeOriginal");
    const saved = proto.consume;
    const upgrades = {
      links(events) { own.call(this, events); for (const event of events) if (event[1]) event[1].shifted = (event[1].shifted ?? 0) + 1; },
      reads(events) { for (const event of events) void event[2].parser.constructs; own.call(this, events); },
      throws() { throw new Error("an upgraded consume that throws"); },
      same(events) { own.call(this, events); },
    };
    try {
      for (const [name, upgraded] of Object.entries(upgrades)) {
        delete proto[MARK];
        delete proto[ORIGINAL];
        proto.consume = upgraded;
        const again = await import(`../../src/formats/markdown/micromark-fix.mjs?upgrade=${name}`);
        if (name === "same") {
          assert.ok(again.editMapFixed() && proto.consume !== upgraded, "one that does what micromark's does is replaced");
          assert.equal(again.originalConsume(), upgraded);
        } else {
          assert.equal(proto.consume, upgraded, `${name}: micromark's kept`);
          assert.equal(again.editMapFixed(), false, name);
          assert.equal(again.originalConsume(), null, name);
        }
      }
    } finally {
      proto.consume = saved;
      proto[ORIGINAL] = own;
      proto[MARK] = true;
    }
    assert.ok(editMapFixed() && EditMap.prototype.consume === saved && originalConsume() === own, "put back as the parse's module left it");
  }
  // A file of many quotes and nested lists: each container closed copied every event before it (O(n²): 17 s for 500 KB,
  // 1.7 s with Gallery's consume). The bound leaves room for a busy machine.
  let md = "";
  for (let at = 0; md.length < 400 * 1024; at++) md += `> quote ${at} with some words here\n> second line ${at}\n\n- item ${at}\n  - nested\n\n`;
  const started = performance.now();
  const parsed = parseMarkdown(md);
  const took = performance.now() - started;
  assert.ok(took < 7000, `400 KB of quotes parsed in ${Math.round(took)} ms`);
  assert.ok(parsed.tree.children.length > 1000);
}

// ---------- the lines a page's checks report ----------
{
  for (const text of ["", "\n", "a\nb\r\nc\rd\n\n", "\r\n\r\n", "<p>\r<b>\n</b>\r\n</p>"]) {
    const line = lineCounter(text);
    for (let offset = 0; offset <= text.length + 1; offset++) assert.equal(line(offset), lineAt(text, offset), JSON.stringify([text, offset]));
  }
  for (let round = 0; round < 50; round++) {
    const text = Array.from({ length: random(300) }, () => ["a", "\n", "\r", "\r\n", "<"][random(5)]).join("");
    const line = lineCounter(text);
    for (let at = 0; at < 40; at++) {
      const offset = random(text.length + 2);
      assert.equal(line(offset), lineAt(text, offset));
    }
  }
  // A page's scripts, handlers and javascript: addresses on the lines lineAt counts, under LF, CRLF and a lone CR.
  const page = (eol) => ["<!doctype html>", "<html><head><title>x</title></head><body>", '<p onclick="go()">a</p>', '<a href="javascript:run()">b</a>', "<script>let x = 1;</script>", "</body></html>"].join(eol);
  for (const eol of ["\n", "\r\n"]) {
    const html = page(eol);
    const found = documentScripts(html);
    assert.deepEqual(found.handlers.map((each) => each.line), [3], eol === "\n" ? "LF" : "CRLF");
    assert.deepEqual(found.addresses.map((each) => each.line), [4]);
    assert.deepEqual(found.scripts.map((each) => each.line), [5]);
    for (const each of [...found.handlers, ...found.addresses, ...found.scripts]) assert.equal(typeof each.line, "number");
  }
  const lone = documentScripts(page("\r"));
  assert.deepEqual([lone.handlers[0].line, lone.addresses[0].line, lone.scripts[0].line], [1, 1, 1], "a lone CR starts no line, as lineAt counts");
}

// ---------- each block's unit ----------
{
  // What the loop over every unit found: the unit around the block's start that starts last, the first of those.
  const slowly = (blocks, units) => new Map(blocks.map((block) => {
    let inner = null;
    for (const unit of units) if (unit.start <= block.start && block.start < unit.end && (!inner || unit.start > inner.start)) inner = unit;
    return [block, inner];
  }));
  for (let round = 0; round < 300; round++) {
    const units = [];
    const nested = random(2) === 0;
    const open = [[0, 400]];
    for (let id = 0; id < random(30); id++) {
      let start;
      let end;
      if (nested) {
        // Ranges in one another or apart (HTML elements), some of one start.
        const [from, to] = open[random(open.length)];
        start = from + random(Math.max(1, to - from));
        end = Math.min(to, start + 1 + random(to - start));
        open.push([start, end]);
      } else {
        start = random(400);
        end = start + 1 + random(120);
      }
      units.push({ id, start, end });
    }
    // Ids in no order in a round of two: of one start, the first in `units` wins, whatever its id.
    if (random(2) === 0) {
      const ids = units.map((unit) => unit.id).sort(() => random(3) - 1);
      units.forEach((unit, at) => (unit.id = ids[at]));
    }
    const blocks = Array.from({ length: random(40) }, () => ({ start: random(420) }));
    const fast = innermostUnits(blocks, units);
    const slow = slowly(blocks, units);
    for (const block of blocks) assert.equal(fast.get(block), slow.get(block), JSON.stringify({ units, block }));
  }
  // A page's scan: every block's unit the loop's (nested lists, a quote, a card with a heading, a table, units of one start).
  const html = `<main class="doc-page"><header class="doc-header"><h1 class="doc-title" data-block-id="t">T</h1></header>
<p data-block-id="a">one</p>
<ul data-block-id="l"><li data-block-id="i1">x<ul><li data-block-id="i2">y<ol><li data-block-id="i3">z</li></ol></li></ul></li><li data-block-id="i4">w</li></ul>
<blockquote data-block-id="q"><p data-block-id="q1">quoted</p><ul><li data-block-id="q2">in a quote</li></ul></blockquote>
<div class="doc-callout" data-block-id="c"><p data-block-id="c1">a callout</p></div>
<table data-block-id="tb"><tbody><tr><td>a</td><td>b</td></tr></tbody></table>
<p data-block-id="z">last</p></main>`;
  const scanned = scan(html);
  const owners = slowly(scanned.blocks, scanned.units);
  for (const block of scanned.blocks) assert.equal(block.unit, owners.get(block)?.id ?? null);
  assert.ok(scanned.blocks.length >= 8 && scanned.units.length >= 8);
  // A unit's blocks and the units in it, by the scan's index of them: what filtering every block and unit for it gave.
  const groups = groupsOf(scanned);
  assert.equal(groupsOf(scanned), groups, "once a scan");
  for (const unit of scanned.units) {
    assert.deepEqual(groups.blocks.get(unit.id) ?? [], scanned.blocks.filter((block) => block.unit === unit.id));
    assert.deepEqual(groups.units.get(unit.id) ?? [], scanned.units.filter((other) => other !== unit && other.parent === unit.id));
  }
  // A Markdown view's own: every block's unit the loop's.
  const big = view(markdownOfSize(60 * 1024), { doc: "d", name: "a.md" });
  const its = scan(big.text);
  const theirs = slowly(its.blocks, its.units);
  for (const block of its.blocks) assert.equal(block.unit, theirs.get(block)?.id ?? null);
}

// ---------- the LCS of a page's units ----------
{
  for (let round = 0; round < 600; round++) {
    const unique = random(3) !== 0;
    const pool = Array.from({ length: 30 }, (_, at) => `u${at}`);
    const pick = (length) => {
      if (!unique) return Array.from({ length }, () => pool[random(8)]);
      const out = [];
      const left = pool.slice();
      for (let at = 0; at < length && left.length; at++) out.push(left.splice(random(left.length), 1)[0]);
      return out;
    };
    let a = pick(random(20));
    let b = random(2) ? pick(random(20)) : a.filter(() => random(5) !== 0);
    if (random(2)) {
      // A head and a tail alike, a middle changed: what a save of a large page is.
      const middle = unique ? pool.filter((id) => !a.includes(id)).slice(0, random(4)) : [pool[random(8)]];
      b = [...a.slice(0, random(a.length + 1)), ...middle, ...a.slice(a.length - random(a.length + 1))];
      if (unique && new Set(b).size !== b.length) b = [...new Set(b)];
    }
    assert.deepEqual(commonIds(a, b), commonIdsWhole(a, b), JSON.stringify({ a, b }));
  }
  const many = Array.from({ length: 5000 }, (_, at) => `u${at}`);
  const changed = [...many.slice(0, 2500), "new", ...many.slice(2501)];
  const started = performance.now();
  assert.deepEqual(commonIds(many, changed), [...many.slice(0, 2500), ...many.slice(2501)]);
  assert.ok(performance.now() - started < 1000, "5,000 units, one changed: no table of 25 million places");
}

// ---------- one step's scans shared ----------
{
  const text = '<main class="doc-page"><p data-block-id="a">one</p><p data-block-id="b">two</p></main>';
  assert.notEqual(scan(text), scan(text), "outside a step: a scan each time");
  const folder = ruleRefs("relative");
  withScans(() => {
    const one = scan(text);
    assert.equal(scan(text), one, "the same text, the same scan");
    assert.equal(withScans(() => scan(text)), one, "nested: the outer step's");
    assert.notEqual(scan(`${text} `), one, "another text, its own");
    const other = withRefs(folder, () => scan(text));
    assert.notEqual(other, one, "under another rule of references: another scan");
    assert.equal(withRefs(folder, () => scan(text)), other);
  });
  assert.notEqual(withScans(() => scan(text)), withScans(() => scan(text)), "a step's scans end with it");
  // A put's rounds (scanOnce): the step's scan taken when there is one, never one kept for them but the one kept after all.
  withScans(() => {
    const one = scan(text);
    assert.equal(scanOnce(text), one, "a text the step scanned: its scan");
    const round = scanOnce(`${text}
`);
    assert.notEqual(scanOnce(`${text}
`), round, "a round's text: not kept");
    assert.notEqual(scan(`${text}
`), round);
    const written = scanOnce(`${text}

`);
    keepScan(`${text}

`, written);
    assert.equal(scan(`${text}

`), written, "the round written, kept: the next scan of it");
    keepScan(`${text}

`, scanOnce(`${text} `));
    assert.equal(scan(`${text}

`), written, "kept once");
  });
  assert.notEqual(scanOnce(text), scanOnce(text), "outside a step: a scan each time");
}

// ---------- the scan of what a document's pages see, kept across requests (N1) ----------
{
  const text = '<main class="doc-page"><p data-block-id="a">kept</p><p data-block-id="b">across</p></main>';
  const scope = scanScope();
  const made = withScans(() => scan(text), scope);
  assert.equal(scope.get(text)?.[0]?.scanned, made, "a scope the caller holds: its scans once the step ended");
  keepLastScan("doc-1", scope, text);
  assert.equal(lastScansHeld().count, 1);
  assert.equal(withScans(() => scan(text)), made, "a later step: the scan kept of that very text, none made");
  assert.equal(withScans(() => [scan(text), scanOnce(text)])[1], made, "scanOnce too");
  assert.notEqual(scan(text), made, "outside a step: a scan each time, the kept one never given");
  assert.notEqual(withRefs(ruleRefs("relative"), () => withScans(() => scan(text))), made, "under another rule of references: another scan");
  assert.notEqual(withScans(() => scan(`${text} `)), made, "another text: its own");
  // Kept again from a scope that took it: the same scan, one entry; a text the scope never scanned: none kept for it.
  const again = scanScope();
  withScans(() => scan(text), again);
  keepLastScan("doc-1", again, text);
  assert.deepEqual([lastScansHeld().count, lastScansHeld().entries[0].scanned], [1, made]);
  keepLastScan("doc-1", again, `${text}\n`);
  assert.equal(lastScansHeld().count, 0, "a text the step has no scan of: the one before forgotten, nothing kept");
  // Forgotten unless its text is the one given (a read of what the pages see now), by key, by its service's prefix.
  keepLastScan("doc-1", again, text);
  forgetLastScan("doc-1", text);
  assert.equal(lastScansHeld().count, 1, "the same text: kept");
  forgetLastScan("doc-1", `${text} `);
  assert.equal(lastScansHeld().count, 0, "another: forgotten");
  keepLastScan("e9 a", again, text);
  keepLastScan("e9 b", again, text);
  keepLastScan("e10 a", again, text);
  forgetLastScans("e9 ");
  assert.deepEqual(lastScansHeld().entries.map(({ key }) => key), ["e10 a"], "a service's own alone");
  forgetLastScan("e10 a");
  // LAST_SCANS documents at most, the one kept (or used) longest ago going first; LAST_SCAN_BYTES by their weight; one
  // heavier than all of it never kept.
  const fake = (source) => {
    const held = scanScope();
    held.set(source, [{ tests: refs(), catalog: currentCatalog(), scanned: { blocks: [], units: [], boxes: [], locks: [], source: source.length } }]);
    return held;
  };
  const texts = Array.from({ length: LAST_SCANS + 1 }, (_, at) => `<p>${at}</p>`);
  texts.forEach((each, at) => keepLastScan(`n${at}`, fake(each), each));
  assert.deepEqual(lastScansHeld().entries.map(({ key }) => key), texts.slice(1).map((_, at) => `n${at + 1}`), "by count: the first out");
  withScans(() => scan(texts[1])); // used: now the last
  keepLastScan("n-new", fake("<p>new</p>"), "<p>new</p>");
  assert.ok(lastScansHeld().entries.some(({ key }) => key === "n1") && !lastScansHeld().entries.some(({ key }) => key === "n2"), "a scan taken is the one used last");
  texts.forEach((_, at) => forgetLastScan(`n${at}`));
  forgetLastScan("n-new");
  const third = Math.floor(LAST_SCAN_BYTES / SCAN_BYTES_A_CHARACTER / 3) + 1; // three of these weigh more than all of it
  const big = ["a", "b", "c"].map((letter) => letter.repeat(third));
  big.forEach((each, at) => keepLastScan(`big${at}`, fake(each), each));
  assert.deepEqual(lastScansHeld().entries.map(({ key }) => key), ["big1", "big2"], "by weight: the first out");
  assert.ok(lastScansHeld().bytes <= LAST_SCAN_BYTES);
  const huge = "x".repeat(Math.floor(LAST_SCAN_BYTES / SCAN_BYTES_A_CHARACTER) + 1);
  keepLastScan("huge", fake(huge), huge);
  assert.ok(!lastScansHeld().entries.some(({ key }) => key === "huge"), "heavier than all of it: not kept");
  forgetLastScan("big1");
  forgetLastScan("big2");
  assert.deepEqual([lastScansHeld().count, lastScansHeld().bytes], [0, 0]);
}

// ---------- a kept scan weighs its parse5 tree, not its text's length (the review of N1) ----------
{
  // A table of short cells holds far more of the heap a character than a paragraph of long words (137 bytes a character
  // against some 25, 2026-12-12): its weight its nodes and their strings' characters (scanWeight), what keepLastScan counts.
  const cells = `<main class="doc-page"><table><tbody>${"<tr><td>1</td><td>2</td><td>3</td></tr>".repeat(200)}</tbody></table></main>`;
  const prose = `<main class="doc-page"><p>${"words of a paragraph ".repeat(400)}</p></main>`;
  const weighed = (text) => {
    const held = scanScope();
    const made = withScans(() => scan(text), held);
    keepLastScan("weighed", held, text);
    const { bytes } = lastScansHeld();
    forgetLastScan("weighed");
    assert.equal(bytes, scanWeight(made, text), "kept at its weight");
    assert.equal(scanWeight(made, text), bytes, "weighed once, the same again");
    return bytes;
  };
  const table = weighed(cells);
  const words = weighed(prose);
  assert.ok(table >= SCAN_BYTES_A_NODE * 200 * 7, `a node of each cell, row and text counted: ${table}`);
  assert.ok(table / cells.length > 4 * (words / prose.length), `a character of short cells weighs more: ${table / cells.length} against ${words / prose.length}`);
  assert.ok(words >= SCAN_BYTES_A_CHARACTER * 400 * "words of a paragraph ".length, "its text node's characters counted");
  assert.deepEqual([lastScansHeld().count, lastScansHeld().bytes], [0, 0]);
}

// ---------- a commit names its units by their ids: the version it opened on never scanned ----------
{
  const opening = '<main class="doc-page"><p data-block-id="pa000001">甲段。</p><p data-block-id="pa000002">乙段。</p></main>';
  const current = opening.replace("乙段。", "乙段（别人改）。");
  const ref = (source, id) => {
    const unit = scan(source).units.find((each) => each.blockId === id);
    return { key: `u${unit.id}`, id, open: unit.id, openHash: hashOf(source.slice(unit.start, unit.end)) };
  };
  const by = (unit) => ({ current, opening, ids: false, texts: [{ key: "t", block: { unit, self: true, before: "甲段。" }, parts: [{ keep: true, html: "甲段（人）。" }] }] });
  const first = ref(opening, "pa000001"); // (its scan made outside the commit's step)
  const scope = scanScope();
  const named = withScans(() => commitEdits(by(first)), scope);
  assert.equal(named.texts[0].status, "applied");
  assert.ok(scope.has(current) && !scope.has(opening), "by its id: the opening version not scanned");
  // Named by where it stood when the page opened (no id the file has): the opening version scanned, the same answer as before.
  const gone = current.replace(' data-block-id="pa000001"', "");
  const where = scanScope();
  const placed = withScans(() => commitEdits({ ...by({ key: "u0", open: 0, hash: first.openHash }), current: gone }), where);
  assert.equal(placed.texts[0].status, "applied", JSON.stringify(placed.texts));
  assert.ok(where.has(opening), "by its place then: scanned");
  assert.ok(placed.text.includes("甲段（人）。"));
}

// ---------- the views a format keeps ----------
{
  const views = keptViews({ max: 4, maxBytes: 1000 });
  const sized = (characters) => ({ text: "x".repeat(characters), md: "" });
  const unit = weightOf(sized(1));
  assert.ok(unit >= 2, "a view weighs more than its text");
  const fits = Math.floor(1000 / unit);
  views.set("a", sized(Math.floor(fits / 4)));
  views.set("b", sized(Math.floor(fits / 4)));
  views.set("c", sized(Math.floor(fits / 4)));
  assert.equal(views.size, 3);
  assert.ok(views.get("a"), "a used: the newest");
  views.set("d", sized(Math.floor(fits / 2))); // over the bytes: b, the oldest used, goes
  assert.equal(views.get("b"), undefined);
  assert.ok(views.get("a") && views.get("c") && views.get("d"));
  assert.ok(views.bytes <= 1000);
  views.set("huge", sized(fits * 3)); // heavier than all of it: kept alone, the newest
  assert.equal(views.size, 1);
  assert.ok(views.get("huge"));
  for (const name of ["p", "q", "r", "s", "t"]) views.set(name, sized(1));
  assert.equal(views.size, 4, "the count's cap");
  views.delete("t");
  assert.equal(views.size, 3);
  assert.equal(KEPT_VIEWS, 16);
}

// ---------- a view counted by its tree and what is kept with it (md-agent-save) ----------
{
  // A table of short cells: many nodes of its parse, few characters (147 MB held of a file of 400 KB, counted 39 MB by its
  // characters alone): counted no less than its tree's nodes.
  const md = ["| a | b | c | d | e | f | g | h |", "|---|---|---|---|---|---|---|---|", ...Array.from({ length: 600 }, (_, i) => `| ${i % 10} | x | y | z | 1 | 2 | 3 | 4 |`)].join("\n");
  const made = view(md, { doc: "doc-tree", name: "t.md" });
  assert.ok(made.parsed?.tree, "a view of an adapter in this thread keeps its parse");
  let nodes = 0;
  for (const stack = [made.parsed.tree]; stack.length; ) {
    const node = stack.pop();
    nodes += 1;
    for (const child of node.children ?? []) stack.push(child);
  }
  const characters = made.text.length + made.md.length;
  assert.ok(weightOf(made) >= VIEW_BYTES_A_NODE * nodes, "its tree counted");
  assert.ok(weightOf(made) > VIEW_BYTES_A_CHARACTER * characters, "more than its characters say");
  const light = { ...made }; // its parse not enumerable: a view as the worker sends it
  assert.equal(light.parsed, undefined);
  assert.equal(weightOf(light), Math.max(VIEW_BYTES_A_CHARACTER * characters, 2 * characters + 384 * light.units.length + 192 * light.blocks.length), "a light view: its characters or its parts");
  assert.equal(weightOf(light, 1e9), 2 * characters + 384 * light.units.length + 192 * light.blocks.length + 1e9, "what is kept with it counted");
  // Facts: a fact each and their characters.
  assert.equal(factsWeight([{ id: "ab", kind: "p", parent: null, full: "h1", own: "h2", words: "four" }]), VIEW_BYTES_A_FACT + 2 * (2 + 2 + 2 + 4));
  // Grown where it is kept: its weight, the cache's bytes, the oldest let go when over.
  const unit = weightOf({ ...made });
  const views = keptViews({ max: 8, maxBytes: 3 * unit });
  const [first, second] = [{ ...made }, { ...made }];
  views.set("first", first);
  views.set("second", second);
  assert.equal(views.bytes, 2 * unit);
  views.grow(second, 10); // under its characters' count: nothing more
  assert.equal(views.bytes, weightOf(second, 10) + unit);
  views.grow(first, 2 * unit); // first, the oldest, now over it all
  assert.equal(views.get("first"), undefined, "the oldest let go");
  assert.ok(views.get("second") && views.size === 1 && views.bytes <= 3 * unit);
  views.set("again", first); // kept again: counted with what was kept with it
  assert.equal(views.size, 1, "heavier than all of it: kept alone");
  assert.equal(views.bytes, weightOf(first, 2 * unit));
  views.grow({ ...made }, 5); // a view not kept: nothing
  assert.equal(views.bytes, weightOf(first, 2 * unit));
}

// ---------- a diff's rows: each one's ids found among its own range's (md-agent-save) ----------
{
  // Lists in lists, quotes, a table: every unit an id; no row's own words keep one (the ids a row cuts out are those in its
  // range, found by halving: spansIn), the same rows as cutting out all of the text's.
  const md = ["# T", "", ...Array.from({ length: 60 }, (_, i) => [`- item ${i}`, `  - inner ${i}`, `    - deep ${i}`, "", `> quote ${i}`, "", `para ${i}`, ""].join("\n")), "| a | b |", "|---|---|", "| 1 | 2 |"].join("\n");
  const text = view(md, { doc: "doc-rows", name: "r.md" }).text;
  const { rows } = rowsOf(text);
  const units = scan(text).units.length;
  assert.equal(rows.filter((row) => row.unit).length, units, "a row each unit");
  assert.ok(units > 400);
  for (const row of rows) assert.ok(!row.own.includes("data-block-id"), `no id left in a row's words: ${row.own.slice(0, 80)}`);
  assert.ok(rows.some((row) => row.own.includes("deep 59")) && rows.some((row) => row.own.includes("quote 0")));
}

// ---------- the view a write made, kept as the file's ----------
{
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-markdown-speed-"));
  const DOC = "doc-aaaaaaaa";
  let options = { doc: DOC, name: "a.md", lang: "zh-CN", dialect: { obsidian: false, wikilinks: false, breaks: false } };
  let rendered = 0;
  const format = markdownFormat({
    adapter: { view: (...args) => (rendered++, view(...args)), render: (...args) => (rendered++, renderView(...args)), put, normalForm },
    optionsOf: (slug) => (slug === DOC ? options : null),
    idsDirectory: path.join(temporary, "ids"),
    write: (file, text) => fs.writeFile(file, text),
  });
  const md = "# Title\n\nFirst paragraph, about apples.\n\nSecond line\nof a paragraph.\n\n- one\n- two\n";
  const before = format.view(md, DOC, { file: true });
  // The parse a view was made of goes with it, never sent or compared (not enumerable).
  assert.ok(before.view.parsed && !Object.keys(before.view).includes("parsed"));
  const edited = before.view.text.replace("apples", "apples and pears");
  const written = await format.put(md, before, edited, DOC);
  assert.equal(written.same, false);
  const count = rendered;
  const after = format.view(written.file, DOC, { file: true });
  assert.equal(rendered, count, "the file written: its view the one the write made, not made again");
  const again = view(written.file, { ...options, ids: after.view.ids });
  assert.equal(after.view.text, again.text, "…the same, byte for byte, as a view made again of the file");
  assert.deepEqual(after.view.ids, again.ids);
  assert.deepEqual(after.view.options, again.options);
  // put, given the view of the very text it writes into, reads that view's parse; the same file and view as parsing it again.
  const plain = put(written.file, { ...after.view }, after.view.text.replace("pears", "plums"));
  const reused = put(written.file, after.view, after.view.text.replace("pears", "plums"));
  assert.equal(reused.file, plain.file);
  assert.equal(reused.view.text, plain.view.text);
  assert.ok(put(`${written.file}\n`, after.view, after.view.text.replace("pears", "plums")).refused, "another text than the view's: stale, as ever");
  // The dialect changed (文件夹设置…, the Obsidian vault found): a view kept of the old one is no view of the file now.
  options = { ...options, dialect: { obsidian: true, wikilinks: true, breaks: true } };
  const changed = format.view(written.file, DOC, { file: true });
  assert.equal(changed.view.options.dialect.breaks, true, "made again with the dialect of now");
  assert.match(changed.view.text, /<br>/, "a soft line break shown as one");
  // A save from a page opened before the dialect changed back: the view its write made, of the old options, is not kept
  // as the file's.
  options = { ...options, dialect: { obsidian: false, wikilinks: false, breaks: false } };
  const saved = await format.put(written.file, { view: changed.view }, changed.view.text.replace("apples", "apricots"), DOC);
  assert.equal(saved.same, false);
  assert.match(saved.file, /apricots and pears/);
  const shown = format.view(saved.file, DOC, { file: true });
  assert.equal(shown.view.options.dialect.breaks, false, "the file's view of the options of now, not the write's");
  assert.doesNotMatch(shown.view.text, /<br>/);
  await fs.rm(temporary, { recursive: true, force: true });
}

console.log("markdown-speed: ok");

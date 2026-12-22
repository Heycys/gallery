import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getHeapStatistics } from "node:v8";
import * as bounded from "../../src/formats/markdown/bounded.mjs";
import { lightView, weightOf } from "../../src/formats/markdown/bounded-jobs.mjs";
import { put as putHere, view as viewHere } from "../../src/formats/markdown/index.mjs";
import { formatById, loadFormat } from "../../src/formats/registry.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";

// A Markdown file read and written within a bound (md-parse-bound, 2026-12-12; docs/folders.md "A file too costly to read"):
// the format's adapter (src/formats/markdown/bounded.mjs) gives what the format gives in this thread, its jobs run in a worker;
// a file micromark takes too long over, or whose trees outgrow the worker's heap, is answered within the limit as one too
// costly to read (its text as it is, read only; a write of it refused), the process goes on and the next file reads as before;
// an ordinary file of 512 KB of any shape is never one.

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OPTIONS = { doc: "abcd1234", name: "周报.md", lang: "zh-CN", dialect: {} };
const SAMPLES = [
  "# 标题\n\n一段 **粗** 和 *斜*，`代码`，[链接](https://example.com)，![图](a.png)。\n\n- 一\n  - 二\n- [ ] 待办\n\n> 引用\n> - 项\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```js\nlet x = 1;\n```\n\n脚注[^1]。\n\n[^1]: 注。\n",
  "---\ntitle: 前言\ntags: [a, b]\n---\n\n正文 $x^2$ 和 <kbd>Ctrl</kbd>。\r\n\r\n> [!NOTE]\r\n> 提示\r\n\r\n1. 甲\r\n2. 乙\r\n",
  "﻿<div>\nHTML 块\n</div>\n\n[[维基]] 和 ![[图.png]]\n\n<!-- 注释 -->\n\n[r]: https://r.example\n",
];

// ---------- the registry loads it ----------
assert.equal((await loadFormat(formatById("markdown"))).view, bounded.view, "the Markdown format's adapter is the bounded one");
assert.equal(bounded.REFUSALS.costly.length > 0, true);

// ---------- the same views and writes as in this thread ----------
const sameView = (there, here, label) => assert.equal(JSON.stringify(there), JSON.stringify(lightView(here)), `${label}: the view as in this thread, but for its blocks' maps`);
for (const [index, text] of [...SAMPLES, markdownOfSize(60_000)].entries()) {
  for (const dialect of [{}, { wikilinks: true, breaks: true }, { obsidian: true, wikilinks: true }]) {
    const options = { ...OPTIONS, dialect };
    const here = viewHere(text, options);
    const there = bounded.view(text, options);
    sameView(there, here, `sample ${index} ${JSON.stringify(dialect)}`);
    assert.equal(there.costly, undefined);
    for (const block of there.blocks) assert.deepEqual(Object.keys(block).sort(), ["at", "end", "items", "kind", "start", "stop", "unit"]);
    // With the ids given (a page's), a read kept nowhere (the search's) the same.
    sameView(bounded.view(text, { ...options, ids: here.ids }), viewHere(text, { ...options, ids: here.ids }), `sample ${index}: ids given`);
    sameView(bounded.view(text, { ...options, keep: false }), here, `sample ${index}: kept nowhere`);
  }
}
// Writes: a word typed in the first paragraph, a block deleted (its lines in `removed`), both at once; the file, the view
// written and what is removed byte for byte what put gives in this thread.
{
  const text = SAMPLES[0];
  const here = viewHere(text, OPTIONS);
  const there = bounded.view(text, OPTIONS);
  const typed = here.text.replace(/(<p\b[^>]*>)/, "$1Z");
  const deleted = here.text.replace(/<blockquote\b[\s\S]*?<\/blockquote>\n?/, "");
  assert.notEqual(typed, here.text);
  assert.notEqual(deleted, here.text);
  for (const [label, result] of [["typed", typed], ["deleted", deleted], ["both", deleted.replace(/(<p\b[^>]*>)/, "$1Z")]]) {
    const removedHere = new Map();
    const removedThere = new Map();
    const a = putHere(text, here, result, { removed: removedHere });
    const b = bounded.put(text, there, result, { removed: removedThere });
    assert.ok(!a.refused, `${label}: written here`);
    assert.equal(b.file, a.file, `${label}: the same file`);
    assert.equal(JSON.stringify(b.view), JSON.stringify(lightView(a.view)), `${label}: the same view written`);
    assert.equal(JSON.stringify([b.changes, b.normalized, b.tier]), JSON.stringify([a.changes, a.normalized, a.tier]), `${label}: the same splices`);
    assert.equal(JSON.stringify([...removedThere]), JSON.stringify([...removedHere]), `${label}: the same units removed`);
    // The next save starts from the view the write made (kept in the worker): the same again.
    const next = a.view.text.replace("一段", "一段又");
    const removedAtPause = new Map(removedThere);
    const again = bounded.put(b.file, b.view, next, { removed: removedThere });
    assert.equal(again.file, putHere(a.file, a.view, next, { removed: removedHere }).file, `${label}: the next save the same`);
    if (label === "both") {
      // A worker can go away between two saves of the same page. The document, its
      // identities and the removed units travel with the job even on a cold worker.
      bounded.boundedState({ reset: true });
      const cold = await bounded.putLater(b.file, b.view, next, { removed: removedAtPause });
      assert.equal(cold.file, again.file);
      assert.deepEqual(cold.view, again.view);
      assert.deepEqual(removedAtPause, removedThere);
    }
  }
  // A view of another file: stale, as put says it.
  assert.deepEqual(bounded.put(`${text}\nmore\n`, there, typed).refused.map((each) => each.reason), ["stale"]);
  // The property table's write.
  const front = SAMPLES[1];
  const { editProperties, frontMatterOf } = await import("../../src/formats/markdown/index.mjs");
  const op = { hash: frontMatterOf(front).hash, op: "text", at: [0, 0], text: "后记" };
  const property = editProperties(front, op);
  assert.ok(!property.refused && property.file !== front, "the property table's write written here");
  assert.deepStrictEqual(bounded.editProperties(front, op), property, "the property table's write the same (its model linked as here)");
}
// gallery check's and a relink's reads.
{
  const text = SAMPLES[2];
  const checked = bounded.checkMarkdown(text, OPTIONS, { wikilinks: true });
  assert.ok(Array.isArray(checked.findings) && Array.isArray(checked.references) && Array.isArray(checked.headings));
  assert.ok(checked.references.some((each) => each.kind === "wikilink"));
  const named = bounded.referencesIn(text, { wikilinks: true });
  assert.equal(named.bom, true);
  for (const each of named.references) assert.equal(typeof each.source, "string");
  assert.deepEqual(bounded.headingsOf("# a\n\n## b\n", OPTIONS).map((each) => each.text), ["a", "b"]);
}

// ---------- the notes' places and a selection of the source as an anchor (md-note-places: note-places.mjs), in the worker ----------
{
  const { notePlaces, blockPlaces, sourceAnchor } = await import("../../src/formats/markdown/note-places.mjs");
  const { reportUnits } = await import("../../src/editor/annotations.mjs");
  const { checkAnnotations, excerptOf } = await import("../../src/shared/annotations.mjs");
  const VERSION = "0123456789abcdef";
  const text = SAMPLES[0];
  const here = viewHere(text, OPTIONS);
  const units = reportUnits(here.text);
  const note = (quote, id) => {
    const unit = units.filter((each) => each.text.includes(quote)).sort((a, b) => a.text.length - b.text.length)[0];
    const at = unit.text.indexOf(quote);
    return { id, text: "x", anchor: { kind: "text", blocks: [unit.id], ...excerptOf(unit.text, at, at + quote.length) } };
  };
  const checked = checkAnnotations([note("粗", "abcd0001"), note("二", "abcd0002"), note("引用", "abcd0003"), note("let x", "abcd0004")], units, { searchAll: true });
  const texts = new Map(units.map((unit) => [unit.id, unit.text]));
  const args = { items: checked.items, states: checked.states, texts, version: VERSION };
  const there = bounded.notePlacesIn(text, OPTIONS, args, bounded.view(text, OPTIONS));
  assert.equal(there.whole, false, "worked out in the worker");
  assert.deepEqual(there.places, notePlaces({ view: here, ...args }), "the places as in this thread");
  assert.ok(Object.values(there.places).every((place) => place?.exact && place.version === VERSION), "each exact, of the version given");
  assert.deepEqual(bounded.notePlacesIn(text, OPTIONS, { items: [] }), { places: {}, whole: false }, "no notes: no job");
  const at = here.md.indexOf("**粗**");
  assert.deepEqual(bounded.sourceAnchorIn(text, OPTIONS, { start: at, end: at + 5, texts }), sourceAnchor({ view: here, start: at, end: at + 5, texts }), "a selection of the source: the anchor as in this thread");
  // Past a read's time (a file of 300 KB the worker has not read, a limit of 1 ms, the worker loaded): each note's blocks' lines
  // whole (blockPlaces of the light view), the worker ended at the limit, the text never remembered as too costly; within its time
  // again, exact.
  const big = `${text}\n${markdownOfSize(300_000)}`;
  const bigLight = lightView(viewHere(big, OPTIONS));
  const items = [0, 1, 2].map((ordinal) => ({ id: `abcd100${ordinal}`, text: "x", anchor: { kind: "text", blocks: [bigLight.ids[bigLight.blocks.find((block) => Number.isInteger(block.unit) && block.unit >= ordinal).unit]], quote: "粗", prefix: "", suffix: "" } }));
  bounded.boundedState({ reset: true });
  assert.equal(bounded.headingsOf("# a\n", OPTIONS).length, 1, "the worker loaded");
  process.env.GALLERY_MARKDOWN_LIMIT = "1";
  const slow = bounded.notePlacesIn(big, OPTIONS, { items, version: VERSION }, bigLight);
  delete process.env.GALLERY_MARKDOWN_LIMIT;
  assert.equal(slow.whole, true, "past its time: whole");
  assert.deepEqual(slow.places, blockPlaces({ view: bigLight, items, version: VERSION }));
  assert.ok(Object.values(slow.places).every((place) => place && place.exact === false));
  assert.deepEqual([bounded.boundedState().ended, bounded.boundedState().remembered], [1, 0], "the worker ended, the text not remembered as too costly");
  assert.equal(bounded.notePlacesIn(big, OPTIONS, { items, version: VERSION }, bigLight).whole, false, "within its time again: worked out");
  // A file too costly to read (its light view `costly`): whole of nothing, no job.
  assert.deepEqual(bounded.notePlacesIn(big, OPTIONS, { items }, { ...bigLight, costly: { limit: 1 }, units: [], ids: [] }).places, { abcd1000: null, abcd1001: null, abcd1002: null });
  bounded.boundedState({ reset: true });
}

// ---------- the check of the notes after a write, in the worker, this thread waiting on none of it (md-notes-bound) ----------
{
  const { notePlaces } = await import("../../src/formats/markdown/note-places.mjs");
  const { reportUnits } = await import("../../src/editor/annotations.mjs");
  const { unitsNamed } = await import("../../src/editor/source/report-units.mjs");
  const { checkAnnotations, excerptOf } = await import("../../src/shared/annotations.mjs");
  const VERSION = "fedcba9876543210";
  const text = `${SAMPLES[0]}\n同样的一句话在这里。\n\n同样的一句话在这里。\n`;
  const here = viewHere(text, OPTIONS);
  const units = reportUnits(here.text);
  const note = (quote, id, kind = "text") => {
    const unit = units.filter((each) => each.text.includes(quote)).sort((a, b) => a.text.length - b.text.length)[0];
    const at = unit.text.indexOf(quote);
    return kind === "blocks" ? { id, text: "x", anchor: { kind, blocks: [unit.id], quote: unit.text } } : { id, text: "x", anchor: { kind, blocks: [unit.id], ...excerptOf(unit.text, at, at + quote.length) } };
  };
  // Found (a word, a block), lost (its words nowhere), ambiguous (its block gone, its words in two places), waited for (new).
  const items = [
    note("二", "abcd2001"),
    note("引用", "abcd2002", "blocks"),
    { ...note("let x", "abcd2003"), anchor: { ...note("let x", "abcd2003").anchor, quote: "没有的字" } },
    { id: "abcd2004", text: "x", anchor: { kind: "text", blocks: ["zzzz9999"], quote: "一句话", prefix: "同样的", suffix: "在这里。" } },
    { id: "abcd2005", text: "x", anchor: { kind: "text", blocks: ["yyyy8888"], quote: "待办", prefix: "", suffix: "" } },
  ];
  const keep = ["abcd2005"];
  // What this thread made of them before (../../src/editor/annotations.mjs check: reportUnits, checkAnnotations, the places).
  const expected = (html) => {
    const all = reportUnits(html);
    const checked = checkAnnotations(items, all, { keep: new Set(keep), searchAll: true });
    const states = Object.fromEntries(checked.states);
    const named = new Set(checked.items.flatMap((item) => item.anchor.blocks ?? []));
    const texts = Object.fromEntries(all.filter((unit) => unit.id && named.has(unit.id)).map((unit) => [unit.id, unit.text]));
    const read = unitsNamed(all, checked);
    return { items: checked.items, changed: checked.changed, places: read.places, waiting: checked.waiting, states: checked.states, units: read.units, lines: notePlaces({ view: here, items: checked.items, states, texts, version: VERSION }) };
  };
  const light = bounded.view(text, OPTIONS);
  bounded.boundedState({ reset: true });
  assert.equal(bounded.headingsOf("# a\n", OPTIONS).length, 1, "the worker loaded");
  const there = await bounded.noteCheckIn(text, OPTIONS, { items, keep, searchAll: true, version: VERSION }, light);
  const want = expected(here.text);
  assert.deepEqual(there, want, "the check, its units read and its lines as this thread made them");
  assert.deepEqual([...there.states].map(([id, state]) => [id, state.state]).sort(), [["abcd2003", "lost"], ["abcd2004", "ambiguous"]], "lost, ambiguous");
  assert.deepEqual([...there.waiting], ["abcd2005"], "the new one waited for");
  assert.ok(there.units.length < units.length && there.units.every((unit) => unit.parent === null), "only the units its caller reads");
  assert.ok(there.lines.abcd2001?.exact && there.lines.abcd2001.version === VERSION, "a found one's lines, exact");
  // The text its pages see given (the engine's own write shown): its units those of that text.
  const shown = here.text.replace("引用", "引用了");
  const otherwise = await bounded.noteCheckIn(text, OPTIONS, { html: shown, items, keep, searchAll: true, version: VERSION }, light);
  assert.deepEqual(otherwise.units, expected(shown).units, "the units of the text given");
  // A job of this thread's own that comes meanwhile waits for it (the one worker), on its own time: both answered.
  const both = bounded.noteCheckIn(text, OPTIONS, { items, keep, searchAll: true, version: VERSION }, light);
  assert.equal(bounded.headingsOf("# b\n", OPTIONS)[0].text, "b", "a job of this thread's meanwhile");
  assert.deepEqual(await both, want, "and the check");
  // Past a read's time (a limit of 1 ms, the worker loaded): { unchecked: "slow" }, the worker ended at the limit, the text never
  // remembered as too costly; within its time again, checked.
  const big = `${text}\n${markdownOfSize(300_000)}`;
  const bigLight = bounded.view(big, OPTIONS);
  // This thread goes on while the worker checks (a file of 300 KB, its page's units read there): a timer runs before the answer,
  // where a job waited on with Atomics.wait (notePlacesIn's) runs none until it is answered.
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const checked = await bounded.noteCheckIn(big, OPTIONS, { items, keep, searchAll: true, version: VERSION }, bigLight);
  clearInterval(timer);
  assert.ok(Array.isArray(checked.items) && checked.items.length === items.length, "checked");
  assert.ok(ticks > 0, `this thread ran while the worker checked (${ticks} ticks of a 1 ms timer)`);
  process.env.GALLERY_MARKDOWN_LIMIT = "1";
  const slow = await bounded.noteCheckIn(big, OPTIONS, { items, keep, searchAll: true, version: VERSION }, bigLight);
  delete process.env.GALLERY_MARKDOWN_LIMIT;
  assert.deepEqual(slow, { unchecked: "slow" }, "past its time: unchecked");
  assert.deepEqual([bounded.boundedState().ended, bounded.boundedState().remembered], [1, 0], "the worker ended, the text not remembered as too costly");
  assert.ok(Array.isArray((await bounded.noteCheckIn(big, OPTIONS, { items, keep, searchAll: true, version: VERSION }, bigLight)).items), "within its time again: checked");
  // A file too costly to read: unchecked, no job.
  const started = bounded.boundedState().started;
  assert.deepEqual(await bounded.noteCheckIn(big, OPTIONS, { items }, { ...bigLight, costly: { limit: 1 } }), { unchecked: "costly" });
  assert.equal(bounded.boundedState().started, started, "no worker started for it");
  bounded.boundedState({ reset: true });
}

// ---------- a file shown as its text: its notes looked for in its lines, a window at a time, in a worker of its own (md-notes-raw) ----------
{
  const fs = await import("node:fs");
  const os = await import("node:os");
  const { createHash } = await import("node:crypto");
  const { rawPlaces } = await import("../../src/formats/markdown/note-places.mjs");
  const hash16 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-raw-places-"));
  try {
    const head = "\ufeff# 大文件\r\n\r\n这是**粗体**里的字，[链接](https://example.com)后面。\r\n\r\n<div\r\nclass=\"x\">块里的话</div>\r\n\r\n";
    const tail = "结尾的一句话。\n";
    // Past 3 MB: windows of 1 MB, a note's words across where two meet (the line of 200 000 characters is cut in none).
    const md = `${head}${"普通的一行字。\n".repeat(150_000)}${"长".repeat(200_000)}跨过窗口的字${"长".repeat(200_000)}\n${tail}`;
    const file = path.join(folder, "大.md");
    fs.writeFileSync(file, md);
    const bytes = fs.readFileSync(file);
    const items = [
      { id: "rawp0001", anchor: { kind: "text", quote: "粗体里的字，链接后面" } },
      { id: "rawp0002", anchor: { kind: "text", quote: "块里的话" } },
      { id: "rawp0003", anchor: { kind: "text", quote: "跨过窗口的字" } },
      { id: "rawp0004", anchor: { kind: "text", quote: "结尾的一句话" } },
      { id: "rawp0005", anchor: { kind: "text", quote: "普通的一行字" }, place: { startLine: 9, endLine: 9, exact: true, version: "0123456789abcdef" } },
      { id: "rawp0006", anchor: { kind: "text", quote: "没有的字" } },
    ];
    bounded.boundedState({ reset: true });
    bounded.rawState({ reset: true });
    let ticks = 0;
    const timer = setInterval(() => ticks++, 1);
    const found = await bounded.rawPlacesIn(file, { items, size: bytes.length });
    clearInterval(timer);
    assert.equal(found.version, hash16(bytes), "the version of the file's bytes, its byte order mark too (the page's)");
    assert.equal(found.bytes, bytes.length);
    assert.deepEqual(found.places, rawPlaces({ md, items, version: found.version }), "the places the whole text gives");
    assert.deepEqual([found.places.rawp0003.startLine, found.places.rawp0004.startLine], [150_008, 150_009], "words across two windows found once, the lines after them counted");
    assert.equal(found.places.rawp0005.stale, true, "found many times: its place as kept, stale");
    assert.equal(found.places.rawp0006, null);
    assert.ok(ticks > 0, `this thread ran meanwhile (${ticks} ticks of a 1 ms timer)`);
    assert.deepEqual([bounded.boundedState().started, bounded.rawState().started], [0, 1], "a worker of its own: never the one a file is read and written in");
    // Not UTF-8, gone: said, none found.
    const gbk = path.join(folder, "gbk.md");
    fs.writeFileSync(gbk, Buffer.concat([Buffer.from("# 标题\n\n"), Buffer.from([0xc4, 0xe3, 0xba, 0xc3, 0x0a])]));
    assert.deepEqual(await bounded.rawPlacesIn(gbk, { items }), { encoding: true });
    assert.deepEqual(await bounded.rawPlacesIn(path.join(folder, "没有.md"), { items }), { missing: true });
    // Past its time (1 ms): unchecked, the worker ended; within it again, found.
    process.env.GALLERY_MARKDOWN_RAW_LIMIT = "1";
    assert.deepEqual(await bounded.rawPlacesIn(file, { items, size: bytes.length }), { unchecked: "slow" });
    delete process.env.GALLERY_MARKDOWN_RAW_LIMIT;
    assert.deepEqual([bounded.rawState().ended, bounded.rawState().running], [1, false], "the worker ended at its limit");
    assert.deepEqual((await bounded.rawPlacesIn(file, { items, size: bytes.length })).places, found.places, "within its time again");
    // One at a time: two asked together both answered.
    const [one, two] = await Promise.all([bounded.rawPlacesIn(file, { items, size: bytes.length }), bounded.rawPlacesIn(gbk, { items })]);
    assert.deepEqual([one.version, two], [found.version, { encoding: true }]);
  } finally {
    bounded.rawState({ reset: true });
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

// ---------- a page too large to edit, a write that would make one, a write past its time (the review of md-parse-bound) ----------
{
  const env = (name, value) => (value === null ? delete process.env[name] : (process.env[name] = String(value)));
  bounded.boundedState({ reset: true });
  // The weight a page may have: PAGE.most, and PAGE.perMB of each MB of this thread's heap.
  assert.equal(bounded.pageMost(), Math.min(bounded.PAGE.most, Math.floor((getHeapStatistics().heap_size_limit / 2 ** 20) * bounded.PAGE.perMB)));
  const list = `# 清单\n\n${Array.from({ length: 40 }, (_, i) => `- 第 ${i} 项，[链接](第${i}.md)`).join("\n")}\n`;
  const weight = weightOf(viewHere(list, OPTIONS));
  assert.equal(weight, 41 + 41 + Math.ceil(viewHere(list, OPTIONS).text.length / 100), "a unit and a text block for each item and the title, a hundredth of the HTML");
  // One weight past it: its text as it is, read only, the line saying so; a write refused.
  env("GALLERY_MARKDOWN_PAGE", weight - 1);
  const large = bounded.view(list, OPTIONS);
  assert.deepEqual(large.costly, { weight, most: weight - 1 }, "too large to edit");
  assert.match(large.text, /<div data-folder-banner="md-large"><\/div>/, "the line saying so");
  assert.match(large.text, /<pre contenteditable="false" data-text-view="markdown"/, "its text, read only");
  assert.equal(large.units.length + large.blocks.length + large.ids.length, 0);
  assert.deepEqual(bounded.put(list, large, `${large.text} `).refused.map((each) => each.reason), ["costly"], "a write refused");
  assert.deepEqual(bounded.editProperties(list, { op: "text", at: [0, 0], text: "x" }), { refused: "costly" }, "the property table's too");
  // gallery check reads it as any file (saying its page is read only), a relink its links, the headings are there: only a read's
  // time says a file is too costly for those.
  const checked = bounded.checkMarkdown(list, OPTIONS, {});
  assert.deepEqual(checked.large, { weight, most: weight - 1 }, "gallery check says its page is too large");
  assert.ok(Array.isArray(checked.findings) && checked.references.length === 40, "and checks it");
  assert.equal(bounded.referencesIn(list).references.length, 40, "a relink finds its links");
  assert.equal(bounded.headingsOf(list, OPTIONS).length, 1);
  assert.equal(bounded.boundedState().remembered, 1, "remembered: said at once");
  // At its own weight, a page as ever (another text: the one remembered stays so for its time).
  env("GALLERY_MARKDOWN_PAGE", weight);
  assert.equal(bounded.view(`${list}\n`, OPTIONS).costly, undefined, "a page at the most");
  bounded.boundedState({ reset: true });

  // A block pasted into a small file: its write's time that of what it adds (the small file's alone was 8 s: the review's
  // table of 60,000 rows, 9 to 21 s, refused, and the small file then remembered as too costly), and a file written past the
  // page's weight refused ("large"), the small file as it was, edited as ever after.
  const small = "# 标题\n\n一段字。\n";
  const before = bounded.view(small, OPTIONS);
  const inner = (view) => view.text.slice(view.text.indexOf("</header>\n") + 10, view.text.indexOf("</main>"));
  const pasted = before.text.replace("一段字。</p>\n", () => `一段字。</p>\n${inner(viewHere(list, OPTIONS))}`);
  assert.equal(bounded.writeLimitOf(small, before, pasted), bounded.limitOf("write", small.length + pasted.length - before.text.length), "the write's time: what it adds");
  assert.equal(bounded.writeLimitOf(small, before, before.text.replace("一段", "一")), bounded.limitOf("write", small.length), "the file's, where it adds nothing");
  env("GALLERY_MARKDOWN_PAGE", weightOf(viewHere(small, OPTIONS)) + 10);
  assert.deepEqual(bounded.put(small, before, pasted, { removed: new Map() }).refused.map((each) => each.reason), ["large"], "a file past the page's weight not written");
  assert.equal(bounded.boundedState().remembered, 0, "the small file not remembered");
  assert.equal(bounded.view(small, OPTIONS).costly, undefined, "its page as ever");
  const letter = bounded.put(small, before, before.text.replace("一段字。", "一段字。Z"), { removed: new Map() });
  assert.equal(letter.file, "# 标题\n\n一段字。Z\n", "a letter typed after: written");
  env("GALLERY_MARKDOWN_PAGE", null);
  assert.equal(bounded.put(small, before, pasted, { removed: new Map() }).file, putHere(small, viewHere(small, OPTIONS), pasted, { removed: new Map() }).file, "within the page's weight: written as here");

  // A write past its time: refused this once ("slow"), nothing remembered of the file; read and written as ever after.
  const text = markdownOfSize(200_000);
  const view = bounded.view(text, OPTIONS);
  const typed = view.text.replace(/(<p\b[^>]*>)/, "$1Z");
  env("GALLERY_MARKDOWN_LIMIT", 1);
  assert.deepEqual(bounded.put(text, view, typed, { removed: new Map() }).refused.map((each) => each.reason), ["slow"], "a write past its time refused");
  env("GALLERY_MARKDOWN_LIMIT", null);
  assert.deepEqual([bounded.boundedState().remembered, bounded.boundedState().ended], [0, 1], "the worker ended, the file not remembered");
  assert.equal(bounded.view(text, OPTIONS).costly, undefined, "read as ever");
  assert.equal(bounded.checkMarkdown(text, OPTIONS, {}).costly, undefined, "checked as ever");
  assert.ok(bounded.put(text, view, typed, { removed: new Map() }).file.includes("Z"), "written the next time");
  bounded.boundedState({ reset: true });
}

// ---------- files too costly, and ordinary ones: in a process of their own ----------
// Each shape micromark takes the square of its length over (or more), and files that outgrow the worker's heap: answered within
// the limit (and the worker's start), read only, a write refused, said at once the second time; the process goes on, and the
// next file reads as before. `limit`: GALLERY_MARKDOWN_LIMIT (none: the real limits).
const CHILD = `
const [root, shape, kb] = process.argv.slice(1);
const b = await import(new URL("src/formats/markdown/bounded.mjs", root).href);
const { markdownOfSize } = await import(new URL("tests/fixtures/formats/generate.mjs", root).href);
const n = Number(kb) * 1024;
const rep = (unit) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const half = (a, z) => rep(a).slice(0, n / 2) + rep(z).slice(0, n / 2);
const lines = (make) => Array.from({ length: Math.ceil(n / make(0).length) }, (_, i) => make(i)).join("\\n").slice(0, n);
const SHAPES = {
  starNest: () => half("*a ", " a*"), underNest: () => half("_a ", " a_"), starClose: () => rep("a* "), bracketLink: () => half("[a", "](b)"),
  bracketNest: () => half("[", "]"), closeBracket: () => rep("a] "), emLine: () => "# 一行\\n\\n" + rep("word *em* "),
  mixed: () => markdownOfSize(n), paragraphs: () => lines((i) => "第 " + i + " 段：一些字 some words here, and *more* of them.\\n"),
  list: () => lines((i) => "- item number " + i + " with a few more words"), table: () => "| a | b | c |\\n| - | - | - |\\n" + lines((i) => "| " + i + " | cell " + i + " | **b** |"),
};
const text = SHAPES[shape]();
const options = { doc: "abcd1234", name: "note.md" };
if (process.env.WARM) {
  b.view("# 先读的\\n\\n一段。\\n", options);
  await new Promise((resolve) => setTimeout(resolve, 50));
}
let at = performance.now();
const view = b.view(text, options);
const viewed = performance.now() - at;
at = performance.now();
const again = b.view(text, options);
const second = performance.now() - at;
let written = null;
if (!view.costly) {
  // A letter typed before the first word of the second half of the page (a paragraph's, an item's, a cell's).
  const word = /<(?:p|li|td)\\b[^>]*>(?=[A-Za-z0-9\\u4e00-\\u9fff])/g;
  word.lastIndex = view.text.length >> 1;
  const start = word.exec(view.text).index;
  const typed = view.text.indexOf(">", start) + 1;
  at = performance.now();
  const out = b.put(text, view, view.text.slice(0, typed) + "Z" + view.text.slice(typed), { removed: new Map() });
  written = { ms: performance.now() - at, ok: !out.refused && out.file.length === text.length + 1, refused: out.refused?.map((each) => each.reason) };
}
const refused = view.costly ? b.put(text, view, view.text + " ").refused?.map((each) => each.reason) ?? null : null;
at = performance.now();
const next = b.view("# 下一篇\\n\\n照常。\\n", options);
const nextMs = performance.now() - at;
const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const page = view.costly ? { head: view.text.slice(0, 2000), marked: /<(?:em|strong|a)\\b/.test(view.text), whole: view.text.includes(esc(text.slice(0, 300))) } : null;
console.log(JSON.stringify({ bytes: text.length, costly: view.costly ?? null, viewed, second, againCostly: Boolean(again.costly), written, refused, page, units: view.units.length, next: { ms: nextMs, units: next.units.length, costly: Boolean(next.costly) }, limits: { view: b.limitOf("view", text.length), write: b.limitOf("write", text.length) }, state: b.boundedState() }));
`;
// (A process started with --max-old-space-size gives its worker that heap, whatever the worker asks: V8's flags are the
// process's. The one of the heap's own test is started without.)
const runChild = (shape, kb, env = {}, flags = ["--max-old-space-size=1536"]) => {
  const child = spawnSync(process.execPath, [...flags, "--input-type=module", "-e", CHILD, `${pathToFileURL(projectRoot).href}/`, shape, String(kb)], { encoding: "utf8", timeout: 240000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GALLERY_MARKDOWN_LIMIT: "", GALLERY_MARKDOWN_HEAP: "", WARM: "", ...env } });
  assert.equal(child.status, 0, `${shape} ${kb} KB: the process went on and ended well (${child.status} ${child.signal ?? ""}: ${child.stderr.slice(-600)})`);
  return JSON.parse(child.stdout.trim().split("\n").at(-1));
};
const STARTUP = 3000; // bounded.mjs STARTUP: a worker's first job's time to load
const SLACK = 1500; // the worker's start after the one ended, and a busy machine's
const said = [];
for (const [shape, kb, limit] of [["starNest", 64, null], ["underNest", 64, 2000], ["starClose", 96, 2000], ["bracketLink", 96, 2000], ["bracketNest", 128, 2000], ["closeBracket", 96, 2000], ["emLine", 1900, 2000]]) {
  const got = runChild(shape, kb, limit ? { GALLERY_MARKDOWN_LIMIT: String(limit) } : {});
  assert.ok(got.costly, `${shape}: too costly to read (${JSON.stringify(got).slice(0, 300)})`);
  assert.equal(got.costly.limit, got.limits.view, `${shape}: the view's limit`);
  assert.ok(got.viewed < got.limits.view + STARTUP + SLACK, `${shape}: answered within the limit (${Math.round(got.viewed)} ms, limit ${got.limits.view})`);
  assert.ok(got.againCostly && got.second < 200, `${shape}: said at once the second time (${Math.round(got.second)} ms)`);
  assert.deepEqual(got.refused, ["costly"], `${shape}: a write refused`);
  assert.equal(got.units, 0);
  assert.match(got.page.head, /<div data-folder-banner="md-costly" data-folder-limit="\d+"><\/div>/, `${shape}: the line saying why`);
  assert.match(got.page.head, /<pre contenteditable="false" data-text-view="markdown"/, `${shape}: its text, read only`);
  assert.ok(got.page.whole && !got.page.marked, `${shape}: its text (each line cut as a plain text file's), none of it read as Markdown`);
  assert.ok(!got.next.costly && got.next.units === 1, `${shape}: the next file read as before`);
  assert.deepEqual([got.state.started, got.state.ended, got.state.costly], [2, 1, 1], `${shape}: one worker ended by the limit, another started`);
  said.push(`${shape} ${kb} KB ${Math.round(got.viewed)} ms`);
}
// A file whose trees outgrow the worker's heap (a heap of 64 MB here): the worker ends. A worker this thread has heard is online
// (it has answered since the worker started: `warm`, a small file read first) is seen ended within a few tenths of a second;
// one started for this very job, at the limit. Either way too costly, and the next file read by another worker.
for (const warm of [true, false]) {
  const limit = warm ? 20000 : 6000;
  const got = runChild("table", 1024, { GALLERY_MARKDOWN_HEAP: "64", GALLERY_MARKDOWN_LIMIT: String(limit), WARM: warm ? "1" : "" }, []);
  assert.ok(got.costly, `out of the worker's heap: too costly (${JSON.stringify(got).slice(0, 300)})`);
  if (warm) assert.ok(got.viewed < 3000 && got.state.died === 1 && got.state.ended === 0, `out of the worker's heap, online: seen at once (${Math.round(got.viewed)} ms, ${JSON.stringify(got.state)})`);
  else assert.ok(got.viewed < limit + STARTUP + SLACK && got.state.ended === 1, `out of the worker's heap: answered within the limit (${Math.round(got.viewed)} ms)`);
  assert.ok(!got.next.costly && got.next.units === 1, "out of the worker's heap: the next file read as before");
  said.push(`heap of 64 MB: table 1 MB ${Math.round(got.viewed)} ms${warm ? " (online)" : ""}`);
}
// Ordinary files of 512 KB, with the real limits: read and written, never too costly.
for (const shape of ["mixed", "paragraphs", "list", "table"]) {
  const got = runChild(shape, 512);
  assert.equal(got.costly, null, `${shape} 512 KB: read (${Math.round(got.viewed)} ms)`);
  assert.ok(got.written?.ok, `${shape} 512 KB: written (${JSON.stringify(got.written)})`);
  assert.ok(got.viewed < got.limits.view && got.written.ms < got.limits.write);
  assert.equal(got.state.ended, 0);
  said.push(`${shape} 512 KB ${Math.round(got.viewed)}+${Math.round(got.written.ms)} ms`);
}

// ---------- to the page (the review of md-parse-bound): a folder runtime's page of each file, in a process of its own ----------
// The view the worker made within its time is a page the server's thread makes then (the edit map, the page's HTML parsed and
// served), held to no time: files of many small blocks the worker read within its limit ran that thread out of its heap (1.5 GB:
// a table of 1.95 MB, 195,376 cells; `- item N` 1.5 MB; `- x` 512 KB; 400 columns of 1 MB) or held it 15 s (`- x` 256 KB). Each
// is a page too large to edit now (its weight past pageMost: its text, read only, the line saying so), the thread held no longer
// than the view's limit, the process on, the folder's other file opened and saved as ever; an ordinary file of 512 KB is
// edited and saved on its page.
const PAGE_CHILD = `
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
const [root, shape, kb] = process.argv.slice(1);
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "md-bounded-page-"));
for (const [name, dir] of Object.entries({ GALLERY_DATA_DIR: "data", GALLERY_ASSETS_DIR: "assets", GALLERY_DEFAULT_WORKSPACE: "home", GALLERY_SYSTEM_TRASH: "trash" })) process.env[name] = path.join(tmp, dir);
Object.assign(process.env, { GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1" });
const { markdownOfSize } = await import(new URL("tests/fixtures/formats/generate.mjs", root).href);
const n = Number(kb) * 1024;
const lines = (make) => { const out = []; let length = 0; for (let i = 0; length + 200 < n; i++) { const line = make(i); out.push(line); length += line.length + 1; } return out.join("\\n") + "\\n"; };
const SHAPES = {
  table: () => "| a | b | c |\\n| - | - | - |\\n" + lines((i) => "| " + i + " | cell " + i + " | **b** |"),
  shortList: () => lines((i) => "- item " + i), dashX: () => lines(() => "- x"),
  cellsWide: () => "|" + " a |".repeat(400) + "\\n|" + " - |".repeat(400) + "\\n" + lines(() => "|" + " x |".repeat(400)),
  mixed: () => markdownOfSize(n),
};
const text = SHAPES[shape]();
const folder = path.join(tmp, "notes");
await fs.mkdir(folder, { recursive: true });
await fs.writeFile(path.join(folder, "big.md"), text);
const OK = "# 普通\\n\\n第一段，原来的字。\\n";
await fs.writeFile(path.join(folder, "ok.md"), OK);
const { createFolderRuntime } = await import(new URL("src/server/folder-runtime.mjs", root).href);
const { findBlocks, findUnits, hashOf } = await import(new URL("src/editor/source.mjs", root).href);
const b = await import(new URL("src/formats/markdown/bounded.mjs", root).href);
const id = "fp-ffffffffffffffffffffffffff";
const runtime = createFolderRuntime({ id, root: folder, state: path.join(tmp, "data", "folders", id.slice(3)), data: path.join(tmp, "data"), watch: false, token: "a".repeat(32), logger: { warn() {}, info() {} } });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
const idOf = (name) => runtime.store().list().find((doc) => doc.path === name).id;
// The longest this thread was held while a page was asked for: the largest gap of a 20 ms ticker.
const held = async (run) => {
  let last = performance.now(), worst = 0;
  const tick = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 20);
  const value = await run();
  await new Promise((resolve) => setTimeout(resolve, 60));
  clearInterval(tick);
  return { value, held: Math.max(worst, performance.now() - last) };
};
const pageOf = async (name) => held(async () => (await fetch(origin + "/generated/" + idOf(name) + ".html")).text());
// A file too large to edit is the raw text page (A6: the source view's, its reason "heavy" in its config), not the editor's page.
const look = (page) => ({ bytes: page.length, large: page.includes('"fallback":"heavy"') && page.includes("src/editor/page/text-view/index.mjs"), editor: page.includes("src/editor/page/editor.mjs") });
// A letter typed into a text block of file \`name\` that is its unit's own (the middle one), saved as the page's commit saves it.
const save = async (name) => {
  const edits = runtime.edits();
  const report = await edits.read(idOf(name));
  edits.opened(report.text);
  const units = new Map(findUnits(report.text).units.map((unit) => [unit.id, unit]));
  const own = findBlocks(report.text).filter((each) => each.self !== undefined && each.self !== null && units.get(each.self)?.blockId && report.text.slice(each.innerStart, each.innerEnd).trim());
  const block = own[own.length >> 1];
  const unit = units.get(block.self);
  const before = report.text.slice(block.innerStart, block.innerEnd);
  const [status, receipt] = await edits.handleCommit({ slug: idOf(name), opening: report.version, known: report.version, texts: [{ key: "t", block: { unit: { key: "u1", id: unit.blockId, open: unit.id, openHash: hashOf(report.text.slice(unit.start, unit.end)) }, self: true, before }, parts: [{ keep: true, html: "Z" + before }] }] }, Date.now() + 120000);
  const after = await fs.readFile(path.join(folder, name), "utf8");
  return { status, wrote: receipt?.wrote ?? null, one: after.length === (name === "ok.md" ? OK : text).length + 1 && after.replace("Z", "") === (name === "ok.md" ? OK : text) };
};
const big = await pageOf("big.md");
const out = { bytes: text.length, big: { ...look(big.value), held: big.held }, limits: { view: b.limitOf("view", text.length), most: b.pageMost() } };
if (out.big.editor) out.big.save = await save("big.md");
const ok = await pageOf("ok.md");
out.ok = { ...look(ok.value), held: ok.held, save: await save("ok.md") };
out.found = (await runtime.search("原来", { wait: 120000 })).results.map((each) => each.doc.path).join();
out.state = b.boundedState();
server.close();
await runtime.close?.();
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
process.stdout.write("\\n" + JSON.stringify(out) + "\\n", () => process.exit(0));
`;
const runPage = (shape, kb) => {
  const child = spawnSync(process.execPath, ["--max-old-space-size=1536", "--input-type=module", "-e", PAGE_CHILD, `${pathToFileURL(projectRoot).href}/`, shape, String(kb)], { encoding: "utf8", timeout: 300000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GALLERY_MARKDOWN_LIMIT: "", GALLERY_MARKDOWN_HEAP: "", GALLERY_MARKDOWN_PAGE: "" } });
  assert.equal(child.status, 0, `${shape} ${kb} KB, its page: the process went on and ended well (${child.status} ${child.signal ?? ""}: ${child.stderr.slice(-600)})`);
  return JSON.parse(child.stdout.trim().split("\n").at(-1));
};
for (const [shape, kb] of [["table", 1950], ["shortList", 1536], ["dashX", 512], ["cellsWide", 1024], ["dashX", 256]]) {
  const got = runPage(shape, kb);
  assert.ok(got.big.large && !got.big.editor && got.big.bytes < got.bytes * 2 + 20000, `${shape} ${kb} KB: too large to edit, its text read only (a page past 1 MB holds none of it, one below it in its config, escaped) (${JSON.stringify(got).slice(0, 400)})`);
  assert.ok(got.big.held < got.limits.view + STARTUP + SLACK, `${shape} ${kb} KB: the server's thread held no longer than the view's limit (${Math.round(got.big.held)} ms, limit ${got.limits.view})`);
  assert.ok(got.ok.editor && got.ok.save.status === 200 && got.ok.save.wrote && got.ok.save.one, `${shape} ${kb} KB: the other file opened and saved as ever (${JSON.stringify(got.ok)})`);
  assert.equal(got.found, "ok.md", `${shape} ${kb} KB: the folder searched`);
  assert.deepEqual([got.state.ended, got.state.died], [0, 0], `${shape} ${kb} KB: within the worker's time and heap`);
  said.push(`page of ${shape} ${kb} KB: large, held ${Math.round(got.big.held)} ms`);
}
{
  const got = runPage("mixed", 512);
  assert.ok(!got.big.large && got.big.editor, `mixed 512 KB: its page edited (${JSON.stringify(got).slice(0, 400)})`);
  assert.ok(got.big.save.status === 200 && got.big.save.wrote && got.big.save.one, `mixed 512 KB: saved on its page (${JSON.stringify(got.big.save)})`);
  assert.ok(got.ok.editor && got.ok.save.one, "mixed 512 KB: the other file as ever");
  said.push(`page of mixed 512 KB: edited, held ${Math.round(got.big.held)} ms`);
}

bounded.boundedState({ reset: true });
console.log(`markdown-bounded: the views, writes, the property table's, gallery check's and a relink's reads as in this thread; too costly within the limit and the process on: ${said.join(", ")}`);

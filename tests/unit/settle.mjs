import { asGallery, openFolder, openedDoc } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { rewriteLines, takeRewrites } from "../../src/editor/rewrites.mjs";
import { createSettle } from "../../src/editor/settle.mjs";
import { halfWritten, hashOf, naturalize } from "../../src/editor/source.mjs";
import { createAnnouncer } from "../../src/server/announce.mjs";
import { unpackMap } from "../../src/shared/edit-map.mjs";

// The preview never takes a half-written file (docs/editor.md, "Writing"): an Agent changes a
// structure in several edits, and between two of them the file is a page its author does not mean.
// halfWritten (source/whole.mjs) tells such a file by a few signs only (a block element not closed,
// an end tag closing nothing, a Sheet area's tabs and panels not paired), never by what a browser
// takes as its author meant (an unclosed <p>) nor by what is no markup (a comment, a script, code);
// createSettle (settle.mjs) holds such a file until it is whole or has been so a while, and the
// announcer (src/server/announce.mjs) tells pages of a write once the file is taken and has not
// changed for a moment; the edit service applies no commit, clean or reader's hand-in to a held file
// (it waits, then answers busy), serves a page's load what it last took, and keeps what a reader's
// commit or hand-in wrote of the Agent's natural HTML as the kit's markup for gallery check and
// gallery export to say once.
// The edit service is a registered folder's (5a-D-单元: the unified folders' switch on, as a user's Gallery runs since 4b):
// its page a Gallery document (demo.html, its head declaring the format: tests/unit/folder-env.mjs asGallery), its engine the
// folder runtime's (src/server/folder-runtime.mjs galleryEdits), its requests the folder's routes, its state (history, 批注,
// rewrites) the DocumentStateStore's by its file id (<data>/documents/<file id>/).


const page = (body) => asGallery(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>报告</title></head><body>
<main class="doc-page" data-doc-id="demo">
  <header class="doc-header"><h1 class="doc-title">报告</h1></header>
${body}</main>
</body></html>
`);
const keys = (source) => halfWritten(source).map((sign) => sign.key);

const SECTION = `<section class="doc-section">
  <h2>结果</h2>
  <p>第一段。</p>
  <ul><li>一项</li><li>二项</li></ul>
</section>
`;
const SHEET = (panels) => `<section class="doc-sheet-shell" data-doc-sheets="answers">
  <div class="doc-sheet-tabs">
    <button class="doc-sheet-tab" type="button" data-sheet-tab="opus">Opus</button>
    <button class="doc-sheet-tab" type="button" data-sheet-tab="fable">Fable</button>
    <button class="doc-sheet-tab" type="button" data-sheet-tab="gpt">GPT</button>
  </div>
${panels.map((key) => `  <div data-doc-sheet="${key}"><p>${key} 的回答</p></div>\n`).join("")}</section>
`;

// ---------- the signs ----------
{
  assert.deepEqual(halfWritten(page(SECTION)), [], "a whole report");
  assert.deepEqual(halfWritten(page(SHEET(["opus", "fable", "gpt"]))), [], "a whole Sheet area");

  // Wrapping the section's blocks in a disclosure, in two edits: either one first.
  const opened = page(SECTION.replace("  <p>第一段。</p>", "  <details><summary>收起</summary>\n  <p>第一段。</p>"));
  assert.deepEqual(keys(opened), ["<details> not closed"], "the disclosure opened, its end not written yet");
  assert.equal(halfWritten(opened)[0].line, 7, "at the line of its start tag");
  assert.match(halfWritten(opened)[0].text, /^<details> not closed \(line 7\)$/);
  const closed = page(SECTION.replace("</ul>", "</ul>\n  </details>"));
  assert.deepEqual(keys(closed), ["</details> closes nothing"], "its end written first");
  assert.deepEqual(halfWritten(page(SECTION.replace("  <p>第一段。</p>", "  <details><summary>收起</summary>\n  <p>第一段。</p>").replace("</ul>", "</ul>\n  </details>"))), [], "both edits made: whole");
  // A whole section wrapped, and one moved: its start and end in two places.
  assert.deepEqual(keys(page(`<details><summary>附录</summary>\n${SECTION}`)), ["<details> not closed"], "a section wrapped, half way");
  assert.deepEqual(keys(page(SECTION.replace("</section>\n", ""))), ["<section> not closed"], "a section's end cut away first");
  assert.deepEqual(keys(page(`${SECTION}</section>\n`)), ["</section> closes nothing"], "an end pasted before its start");
  assert.deepEqual(halfWritten(page(`<p>前言。</p>\n`)), [], "a section cut out whole is a whole file (only the quiet before telling pages covers it)");
  assert.deepEqual(keys(page(SECTION).replace("</main>", "")), ["<main> not closed"], "the main element not closed");
  assert.deepEqual(keys(page(SECTION.replace("<ul>", "<div><ul>"))), ["<div> not closed"], "a div opened, not closed");
  // A table not closed holds what follows it (the parser drops the ends of what holds it, as a browser does).
  assert.deepEqual(keys(page(`<div class="doc-table-wrap"><table class="doc-table"><tr><td>1</td></tr>\n</div>\n`)), ["<main> not closed", "<div> not closed", "<table> not closed", "</div> closes nothing", "</main> closes nothing"], "a table's end not written");

  // A Sheet area written tabs first.
  assert.deepEqual(keys(page(SHEET([]))), ["sheets: tabs and panels do not pair"], "tabs, no panels yet");
  assert.deepEqual(keys(page(SHEET(["opus"]))), ["sheets: tabs and panels do not pair"], "three tabs, one panel");
  assert.deepEqual(keys(page(SHEET(["opus", "fable", "gpt", "extra"]))), ["sheets: tabs and panels do not pair"], "a panel without its tab");
  assert.deepEqual(keys(page(SHEET(["opus", "opus", "gpt"]))), ["sheets: tabs and panels do not pair"], "a panel twice, one missing");
  assert.equal(halfWritten(page(SHEET(["opus"])))[0].line, 5, "at the area's line");

  // What a browser takes as its author meant, and what is no markup: no sign.
  assert.deepEqual(halfWritten(page(`<section class="doc-section">
  <h2>结果</h2>
  <p>没有闭合的段落
  <p>又一段
  <ul><li>一项<li>二项</ul>
  <div class="doc-table-wrap"><table class="doc-table"><thead><tr><th>A<th>B<tbody><tr><td>1<td>2<tr><td>3<td>4</table></div>
  <dl><dt>词<dd>解释</dl>
</section>
`)), [], "an unclosed <p>, <li>, <td>, <tr>, <th>, <thead>, <tbody>, <dt>, <dd>: a browser closes each where its author meant");
  assert.deepEqual(halfWritten(page(`<!-- <div class="draft"> 这里以后放一节 -->
<!-- </section> 旧的结尾 -->
<section class="doc-section">
  <!-- <details><summary>草稿</summary> -->
  <h2>结果</h2><!-- </div> -->
  <p>一段。<!-- <section> --></p>
  <!--[if IE]><div><![endif]-->
</section>
<!-- </details> -->
`)), [], "comments that spell block tags (a comment-heavy file of the Agent's own)");
  assert.deepEqual(halfWritten(page(`<section class="doc-section"><h2>结果</h2><p>一段。</p></section>
<script>
  const shell = "<div class='x'>"; // an element as text
  document.body.insertAdjacentHTML("beforeend", "<details><summary>" + shell);
  if (1 < 2 && "</section>") console.log("</div>");
</script>
<script type="application/json">{"html": "<div><section>"}</script>
<style>/* </div> */ .x::after { content: "<details>"; }</style>
`)), [], "a script containing \"<div>\" and end tags, a JSON script, a style");
  assert.deepEqual(halfWritten(page(`<div class="doc-code"><div class="doc-code-title"></div><pre><code><div class="card">
  <section>未闭合的示例
</details></code></pre></div>
<p>行内 <code>&lt;div&gt;</code> 和 <code></section></code>。</p>
`)), [], "code samples written with their tags as they are (pre, code)");
  // A block's start tag in a paragraph's inline code is no sample: a browser ends the paragraph there and opens the block.
  assert.deepEqual(keys(page(`<p>行内 <code><div></code>。</p>\n`)), ["<div> not closed"], "a <div> written raw in a paragraph's inline code is one");
  assert.deepEqual(halfWritten(page(`<p title="</div></section>">属性里的结束标签</p>
<p><textarea></div><details></textarea></p>
<svg viewBox="0 0 10 10"><g><rect width="1" height="1"/></svg>
<template><div><section></template>
`)), [], "an attribute's value, a textarea, a drawing, a template");
  assert.deepEqual(halfWritten(page(`<p>\u6309 <kbd></div></kbd>\uFF0C\u8F93\u51FA <samp></section></samp>\uFF0C\u53D8\u91CF <var></details></var>\u3002</p>\n`)), [], "end tags written raw in a key, a program's output, a variable (samples, as in code)");
  assert.deepEqual(halfWritten(`\uFEFF${page(SECTION)}`), [], "a byte order mark first");
  assert.deepEqual(halfWritten(page(`<section class="doc-section"><h2>  </h2></section>\n`).replace("<main", "<main\n")), [], "start tags across lines");
  // Each sign with its tag as written (its blanks one): what tells it from another of its kind.
  assert.deepEqual(halfWritten(page(SECTION.replace("<ul>", '<div class="own"\n   data-x="1"><ul>'))).map((sign) => sign.tag), ['<div class="own" data-x="1">'], "a start tag");
  assert.deepEqual(halfWritten(page(`${SECTION}</section >\n`)).map((sign) => sign.tag), ["</section >"], "an end tag");
  assert.deepEqual(halfWritten(page(SHEET(["opus"]))).map((sign) => sign.tag), ['<section class="doc-sheet-shell" data-doc-sheets="answers">'], "a component's area");
}

// ---------- a file caught empty ----------
// A write empties the file and then fills it: caught between, it is the one half-written file with
// no end tag missing. Taken, what a reader is served and what 批注 are checked against would be
// nothing, the file there again, whole or half written, a moment later.
{
  assert.deepEqual(keys(""), ["no <main> in the file"], "nothing");
  assert.deepEqual(keys(" \n\t\n"), ["no <main> in the file"], "white space");
  assert.deepEqual(keys("\uFEFF"), ["no <main> in the file"], "a byte order mark");
  // Cut anywhere a report's file is a sign, however early: its head alone is as much a page of nothing.
  const entire = page(SECTION);
  for (let at = 1; at < entire.indexOf("</main>"); at += 7) assert.ok(keys(entire.slice(0, at)).length > 0, `cut at ${at}: ${JSON.stringify(entire.slice(0, at))}`);
  assert.deepEqual(keys('<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<title>话'), ["no <main> in the file"], "cut in the head");
  assert.deepEqual(keys("<template><main></main></template><p>字</p>"), ["no <main> in the file"], "a template's is none of the page's");
  assert.deepEqual(keys(page("")), [], "a page of no blocks is a page");
  let clock = 100000;
  const settle = createSettle({ now: () => clock, hold: 30000, quiet: 1500 });
  const whole = page(SECTION);
  const half = page(SECTION.replace("  <p>第一段。</p>", "  <details><summary>收起</summary>\n  <p>第一段。</p>"));
  settle.judge("demo", { source: whole, mtime: clock - 5000 });
  let state = settle.judge("demo", { source: "", mtime: clock });
  assert.ok(state.held && state.taken === whole && state.wait === 30000, `held, what was last taken still what its pages show (${JSON.stringify(state)})`);
  clock += 50;
  state = settle.judge("demo", { source: half, mtime: clock });
  assert.ok(state.held && state.taken === whole, `then half written: what its pages show is the file before it, no empty text (${JSON.stringify(state)})`);
  clock += 50;
  state = settle.judge("demo", { source: whole, mtime: clock });
  assert.ok(!state.held, `then whole: taken (${JSON.stringify(state)})`);
  state = settle.judge("demo", { source: "", mtime: clock });
  assert.ok(state.held, "and empty again: held again");
  clock += 30000;
  state = settle.judge("demo", { source: "", mtime: clock - 30000 });
  assert.ok(!state.held, `left so past HOLD: its author's, taken (${JSON.stringify(state)})`);
  assert.ok(!settle.judge("demo", { source: "", mtime: clock - 30000 }).held, "and no longer held");

  const note = { id: "note0001", text: "补一句", created: "2026-10-31T00:00:00.000Z", anchor: { kind: "text", blocks: ["paraaaaa"], quote: "第一段", prefix: "", suffix: "。" } };
  const report = page('<p data-block-id="paraaaaa">第一段。</p>\n');
  const folder = await openFolder({ files: { "demo.html": report }, settling: { wait: 0 } });
  try {
    const { id, file, engine: service, state } = await openedDoc(folder, "demo.html");
    // Its 批注 in its state (documents/<file id>/annotations.json), none beside it in the folder.
    const notes = state.annotations;
    await fs.mkdir(path.dirname(notes), { recursive: true });
    await fs.writeFile(notes, `${JSON.stringify({ v: 1, items: [note] }, null, 2)}\n`);
    const count = async () => JSON.parse(await fs.readFile(notes, "utf8").catch(() => '{"items":[]}')).items.length;
    assert.equal((await service.readTaken(id)).text, report, "taken");
    await service.checkAnnotations(id);
    assert.equal(await count(), 1, "its 批注 found");
    await fs.writeFile(file, "");
    assert.equal((await service.readTaken(id)).text, report, "caught empty: a reader is served what was last taken");
    await service.checkAnnotations(id);
    assert.equal(await count(), 1, "its 批注 stay");
    await fs.writeFile(file, report.replace("</main>", "  <details><summary>收起</summary>\n</main>"));
    assert.equal((await service.readTaken(id)).text, report, "then half written: the same");
    await service.checkAnnotations(id);
    assert.equal(await count(), 1, "and they stay");
    await fs.writeFile(file, report);
    await service.checkAnnotations(id);
    assert.equal(await count(), 1, "and are there once it is whole");
    assert.deepEqual(await fs.readdir(folder.root), ["demo.html"], "nothing of its state in the folder");
  } finally {
    await folder.close();
  }
}

// ---------- when a file is taken ----------
{
  let clock = 100000;
  const settle = createSettle({ now: () => clock, hold: 30000, quiet: 1500 });
  const whole = page(SECTION);
  const half = page(SECTION.replace("  <p>第一段。</p>", "  <details><summary>收起</summary>\n  <p>第一段。</p>"));
  const judge = (source, mtime) => settle.judge("demo", { source, mtime });

  let state = judge(whole, clock);
  assert.ok(!state.held && state.wait === 1500 && !state.own, `a write just made: told its pages after the quiet (${JSON.stringify(state)})`);
  clock += 600;
  assert.equal(judge(whole, clock - 600).wait, 900, "the rest of the quiet");
  clock += 900;
  assert.equal(judge(whole, clock - 1500).wait, 0, "quiet: told now");
  // The first edit of a change, then the second.
  const firstEdit = clock;
  state = judge(half, firstEdit);
  assert.ok(state.held && state.wait === 30000 && state.signs.length === 1 && state.signs[0].key === "<details> not closed", `half written: held (${JSON.stringify(state)})`);
  clock += 1000;
  state = judge(half.replace("第一段", "第一段（改）"), clock);
  assert.ok(state.held && state.wait === 30000, `an edit in the half-written file: held from its last write (${JSON.stringify(state)})`);
  clock += 1000;
  const done = half.replace("</ul>", "</ul>\n  </details>");
  state = judge(done, clock);
  assert.ok(!state.held && state.wait === 1500, "the second edit: whole, told its pages after the quiet");
  // A file that stays so: held a while, then taken as it is, and what made it odd holds it no more.
  const odd = page(SECTION.replace("<ul>", "<div class=\"own\"><ul>")); // the Agent's own markup, never closed
  const oddSince = clock;
  assert.ok(judge(odd, oddSince).held, "odd: held at first");
  clock += 29999;
  assert.ok(judge(odd, oddSince).held, "held until HOLD");
  clock += 1;
  state = judge(odd, oddSince);
  assert.ok(!state.held && state.wait === 0, "then taken as it is (the checks speak of it)");
  clock += 5000;
  const oddEdited = odd.replace("第一段", "第一段（改）");
  state = judge(oddEdited, clock);
  assert.ok(!state.held && state.wait === 1500, "a later edit of it: its old sign holds it no more");
  const oddHalf = oddEdited.replace("  <p>第一段（改）。</p>", "  <details><summary>收起</summary>\n  <p>第一段（改）。</p>");
  assert.ok(judge(oddHalf, clock).held, "a new sign of a half-written change still does");
  assert.ok(!judge(oddEdited, clock).held, "and once that change is whole, it is taken");
  // The old div closed and, in the same edit, a new one opened elsewhere (its end in the next edit):
  // as many divs not closed as were taken, yet a new one.
  const wrapping = oddEdited.replace('<div class="own"><ul>', "<ul>").replace("<h2>结果</h2>", '<div class="wrap"><h2>结果</h2>');
  state = judge(wrapping, clock);
  assert.ok(state.held && state.signs.map((sign) => sign.tag).join() === '<div class="wrap">', `a div opened where the taken one is gone: held (${JSON.stringify(state.signs)})`);
  assert.ok(!judge(oddEdited, clock).held, "the taken file again: taken");
  // A file seen half written for the first time long after it was written (the server started since): taken.
  const fresh = createSettle({ now: () => clock, hold: 30000, quiet: 1500 });
  assert.ok(!fresh.judge("old", { source: half, mtime: clock - 60000 }).held, "half written for longer than HOLD: taken at once");
  assert.ok(fresh.judge("new", { source: half, mtime: clock - 1000 }).held, "half written a moment ago: held");
  // Its quiet counted from when it was asked (`at`: the edit service's settled asks the clock before it reads the file), not
  // from when it is judged (C3: a busy server, a large document's telling seconds long, came back to a file written every
  // second after more than its quiet, and took it for quiet in the middle of its run).
  {
    const asked = clock;
    const late = createSettle({ now: () => asked + 3000, hold: 30000, quiet: 1500 });
    assert.equal(late.judge("late", { source: whole, mtime: asked - 500, at: asked }).wait, 1000, "judged 3 s late: its quiet still 1 s off, as when it was read");
    assert.equal(late.peek("late", { source: whole, mtime: asked - 500, at: asked }).wait, 1000, "peek the same");
    assert.equal(late.judge("now", { source: whole, mtime: asked - 500 }).wait, 0, "no `at`: counted from now");
    assert.equal(late.judge("ahead", { source: whole, mtime: asked + 200, at: asked }).wait, 1500, "written after it was asked: the whole quiet to wait");
  }
  // A slow change (a Sheet area written in four edits over 29s, 14s apart at most): held
  // from its last write, so never given up between two edits less than HOLD apart; at most LIMIT from
  // the write that made it half written (a file its Agent keeps writing so is taken then).
  {
    let at = 0;
    const slow = createSettle({ now: () => at, hold: 30000, limit: 120000, quiet: 1500 });
    const look = (source, mtime) => slow.judge("slow", { source, mtime });
    assert.ok(!look(whole, -60000).held, "whole");
    assert.ok(look(half, 0).held, "the change's first edit");
    at = 20000;
    const second = half.replace("第一段", "第一段（二）");
    assert.ok(look(second, 20000).held, "its second edit, 20s later: still half written");
    at = 30500;
    state = look(second, 20000);
    assert.ok(state.held && state.wait === 19500, `30.5s after the first edit, 10.5s after the last: held (${JSON.stringify(state)})`);
    for (let written = 40000; written <= 100000; written += 20000) {
      at = written;
      assert.ok(look(half.replace("第一段", `第一段（${written}）`), written).held, `written half again at ${written / 1000}s: held`);
    }
    at = 119999;
    state = look(half.replace("第一段", "第一段（100000）"), 100000);
    assert.ok(state.held && state.wait === 1, `held until LIMIT from the first edit (${JSON.stringify(state)})`);
    at = 120000;
    assert.ok(!look(half.replace("第一段", "第一段（100000）"), 100000).held, "then taken as it is");
  }
  // The service's own write: whole, told at once.
  settle.wrote("demo", whole);
  state = judge(whole, clock);
  assert.ok(!state.held && state.wait === 0 && state.own, "the service's own write: told at once");
  assert.ok(!judge(null, clock).held, "no file: nothing held");
  assert.equal(judge(half, clock - 1).held, true, "another's write after it is judged as any");
}

// ---------- telling pages ----------
// The announcer (src/server/announce.mjs) looks where a report's file stands after each change and
// tells its pages once the file is taken and quiet. A change that comes while it looks at an earlier
// one (the Agent's second edit, its event handled while the half-written first is judged) is looked
// at in its own time: the earlier look, finding the file it read held, puts nothing off for the
// hold. A file held is looked at again within `recheck` (a change no event said is found then).
{
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const held = { held: true, wait: 30000, signs: [] };
  let file = "half";
  let looks = 0;
  const told = [];
  const announce = createAnnouncer({
    delay: 50,
    recheck: 1000,
    settled: async () => {
      looks++;
      const read = file;
      if (looks === 1) {
        file = "whole";
        announce("demo"); // the second edit's event, while the first is judged (done before the second is looked at)
        await sleep(5);
      }
      return read === "half" ? { source: read, ...held } : { source: read, held: false, wait: 0 };
    },
    tell: (_slug, state) => told.push(state.source),
  });
  announce("demo");
  await sleep(300);
  assert.deepEqual(told, ["whole"], `told of the second edit at once, not after the first's hold (${looks} looks)`);

  // The change that makes the file whole again said by no event: found within `recheck`.
  file = "half";
  told.length = 0;
  const quiet = createAnnouncer({ delay: 20, recheck: 200, settled: async () => (file === "half" ? { source: file, ...held } : { source: file, held: false, wait: 0 }), tell: (_slug, state) => told.push(state.source) });
  quiet("demo");
  await sleep(100);
  file = "whole";
  await sleep(400);
  assert.deepEqual(told, ["whole"], "a held file looked at again within recheck");
  // A file taken but not quiet yet: told once its quiet is over, no sooner.
  told.length = 0;
  let quietLeft = 150;
  const later = createAnnouncer({
    delay: 20,
    settled: async () => {
      const wait = quietLeft;
      quietLeft = 0;
      return { source: "whole", held: false, wait };
    },
    tell: (_slug, state) => told.push(state.source),
  });
  later("demo");
  await sleep(100);
  assert.deepEqual(told, [], "not told within the quiet");
  await sleep(200);
  assert.deepEqual(told, ["whole"], "told after it");
}

// ---------- a run of changes told while it goes on (C3, announce.mjs MOST) ----------
// A file written again and again, each write within the quiet of the one before (a script's log, an Agent writing as it
// goes), was told its pages once it stopped (a minute of writing: a minute of nothing). Now a run is told `most` after its
// first change at the latest (`early`), and again every `most` while it goes on, and once more when it is quiet (its last
// take the run's, as before). A lone write is told as before; a file held starts its run again (once it is whole its quiet
// is waited for); a document whose telling takes long waits `stretch` times that after its end; a text told early is not
// told early again (a file whose time is ahead of the clock), and told once quiet as any (its pages may have taken in a
// later write meanwhile); a telling that told no page (`tell` resolving false: none listens) leaves nothing told early.
{
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const QUIET_MS = 150;
  // A file an Agent writes, settled as the edit service says (settle.mjs: its wait the quiet left since its last write), held
  // while `half(text)` says so; `cost`: what each telling takes (ms).
  const sim = ({ most, delay = 10, stretch = 0, cost = 0, half = () => false, tellResult = () => undefined }) => {
    const file = { text: "v0", mtime: Date.now() - 60000 };
    const told = [];
    const announce = createAnnouncer({
      delay,
      recheck: 100,
      most,
      stretch,
      settled: async () => (half(file.text) ? { source: file.text, held: true, wait: 30000, signs: [] } : { source: file.text, held: false, wait: Math.min(QUIET_MS, Math.max(0, QUIET_MS - (Date.now() - file.mtime))) }),
      tell: async (_slug, state) => {
        const at = Date.now();
        if (cost) await sleep(cost);
        told.push({ at, ended: Date.now(), text: state.source, early: state.early === true, closing: state.closing === true });
        return tellResult(state);
      },
    });
    const write = (text) => {
      file.text = text;
      file.mtime = Date.now();
      announce("demo");
    };
    return { file, told, write, announce };
  };
  const shown = (list) => JSON.stringify(list.map(({ at, text, early }) => ({ at: at % 100000, text, early })));

  // A lone write: told once its quiet is over, as before (no cap: the same).
  for (const most of [400, Infinity]) {
    const run = sim({ most });
    const at = Date.now();
    run.write("v1");
    await sleep(500);
    assert.ok(run.told.length === 1 && run.told[0].text === "v1" && !run.told[0].early && !run.told[0].closing, `a lone write told once (${most}): ${shown(run.told)}`);
    assert.ok(run.told[0].at - at >= QUIET_MS - 5, `once its quiet is over (${run.told[0].at - at} ms)`);
  }

  // A run of writes 40 ms apart for 1.2 s: told every `most` while it goes on, the newest each time, and once quiet; with no cap, once.
  for (const most of [400, Infinity]) {
    const run = sim({ most });
    const start = Date.now();
    let last = start;
    for (let n = 1; n <= 30; n++) {
      run.write(`v${n}`);
      last = Date.now();
      await sleep(40);
    }
    await sleep(600);
    const early = run.told.filter((each) => each.early);
    const end = run.told.at(-1);
    assert.ok(end && end.text === "v30" && !end.early && end.at - last >= QUIET_MS - 5, `the run's last told once it is quiet (${most}): ${shown(run.told)}`);
    // The telling that closes a run told early says so (`closing`: its pages told whatever it is, C3b's second review); none else.
    assert.ok(end.closing === (most !== Infinity) && run.told.slice(0, -1).every((each) => !each.closing), `closing: the run's last alone, once told early (${most})`);
    if (most === Infinity) {
      assert.equal(run.told.length, 1, `no cap: told once, when the run stopped (${shown(run.told)})`);
      continue;
    }
    assert.ok(early.length >= 2, `told while it goes on (${shown(run.told)})`);
    assert.ok(early[0].at - start <= most + 200, `the first ${most} ms after its first change, at the latest (${early[0].at - start} ms)`);
    for (let index = 1; index < early.length; index++) assert.ok(early[index].at - early[index - 1].ended >= most - 15, `then every ${most} ms (${shown(early)})`);
    for (const each of early) assert.match(each.text, /^v\d+$/, "each the text the file held then");
    assert.ok(early.every((each, index) => index === 0 || Number(each.text.slice(1)) > Number(early[index - 1].text.slice(1))), `the newest each time (${shown(early)})`);
  }

  // Writes closer together than the moment a look waits (`delay`, longer here than the whole run): each puts the look off, never
  // past `most`, so the run is told while it goes on all the same (0.5.4: told nothing until it stopped, once the folder's batches
  // came quicker than `delay`).
  {
    const run = sim({ most: 400, delay: 5000 });
    const start = Date.now();
    let last = start;
    for (let n = 1; Date.now() - start < 1200; n++) {
      run.write(`v${n}`);
      last = Date.now();
      await sleep(20);
    }
    const early = run.told.filter((each) => each.early && each.at <= last);
    assert.ok(early.length >= 1 && early[0].at - start >= 400 - 15, `writes closer than the look's delay told while they go on, not before 400 ms (${shown(run.told)})`);
  }

  // A file held for a while (half written, written again and again), then whole: its quiet waited for, its run started again
  // (the first look that found it whole), never told at once for a run that started while it was held. Found by an event and
  // by the recheck alike.
  for (const event of [true, false]) {
    const run = sim({ most: 300, half: (text) => text.startsWith("half") });
    for (let n = 1; n <= 12; n++) {
      run.write(`half${n}`);
      await sleep(50);
    }
    const whole = Date.now();
    if (event) run.write("whole");
    else Object.assign(run.file, { text: "whole", mtime: Date.now() });
    await sleep(600);
    assert.deepEqual(run.told.map(({ text }) => text), ["whole"], `told whole alone (${shown(run.told)})`);
    assert.ok(!run.told[0].early && run.told[0].at - whole >= QUIET_MS - 5, `its quiet waited for, as ever (${run.told[0].at - whole} ms, ${event ? "an event" : "the recheck"})`);
  }

  // A telling that takes long: the next waits `stretch` times what it took, from its end.
  {
    const run = sim({ most: 200, stretch: 2, cost: 150 });
    for (let n = 1; n <= 40; n++) {
      run.write(`v${n}`);
      await sleep(40);
    }
    await sleep(900);
    const early = run.told.filter((each) => each.early);
    assert.ok(early.length >= 2, `told while it goes on (${shown(run.told)})`);
    for (let index = 1; index < early.length; index++) {
      const took = early[index - 1].ended - early[index - 1].at;
      assert.ok(early[index].at - early[index - 1].ended >= 2 * took - 15, `${2 * took} ms after the one before ended at least (${early[index].at - early[index - 1].ended})`);
    }
  }

  // A file whose time is ahead of the clock (never quiet): told early once, not again while it holds the text told; told once
  // its quiet comes, as any telling (no flag: its pages may have taken in a later write between, the file since put back).
  {
    const run = sim({ most: 200 });
    Object.assign(run.file, { text: "ahead", mtime: Date.now() + 60000 });
    run.announce("demo");
    await sleep(900);
    assert.deepEqual(run.told.map(({ text, early }) => [text, early]), [["ahead", true]], `told early once (${shown(run.told)})`);
    run.file.mtime = Date.now() - 1000;
    await sleep(500);
    assert.deepEqual(run.told.map(({ text, early }) => [text, early]), [["ahead", true], ["ahead", false]], `then once quiet, as any (${shown(run.told)})`);
    // A telling that told no page (none listening: false) leaves nothing told early: told once quiet as any.
    const none = sim({ most: 200, tellResult: (state) => (state.early ? false : undefined) });
    Object.assign(none.file, { text: "ahead", mtime: Date.now() + 60000 });
    none.announce("demo");
    await sleep(500);
    none.file.mtime = Date.now() - 1000;
    await sleep(400);
    const end = none.told.at(-1);
    assert.ok(none.told.some((each) => each.early) && end && !end.early, `none listening: told once quiet as any (${shown(none.told)})`);
  }
}

// A run told early whose file is put back to the very text told early before it is quiet (a write after it taken in by a page
// meanwhile, an Agent's edit undone): told once quiet all the same, as any write ("other", no "early"), so that a page that took
// the later write in is told the file has it no more (it stayed on that write, which the file never had again). Early ones are
// said so on the stream ("other early"). The file's time ahead of the clock keeps it from being quiet until the test says.
{
  const folder = await openFolder({ files: { "笔记.md": "# 笔记\n\n第 0 段。\n" }, settling: { quiet: 300 } });
  const stream = new AbortController();
  try {
    const id = folder.idOf("笔记.md");
    const file = path.join(folder.root, "笔记.md");
    await folder.page(id);
    const told = [];
    fetch(`${folder.origin}/__gallery/events?slug=${id}`, { signal: stream.signal }).then(async (response) => {
      const decoder = new TextDecoder();
      for await (const chunk of response.body) for (const line of decoder.decode(chunk).split("\n")) if (line.startsWith("data: report ")) told.push({ at: Date.now(), line });
    }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 300));
    told.length = 0;
    const ahead = new Date(Date.now() + 60000);
    const written = async (text, time) => {
      await fs.writeFile(file, text);
      await fs.utimes(file, time, time);
      await folder.runtime.noticed(["笔记.md"]);
    };
    const first = "# 笔记\n\n第 0 段。\n\nAgent 写的第 1 段。\n";
    await written(first, ahead);
    for (const until = Date.now() + 5000; Date.now() < until && told.length === 0; ) await new Promise((resolve) => setTimeout(resolve, 50));
    const timeline = () => JSON.stringify(told.map((each) => each.line.slice(13)));
    assert.ok(told.length === 1 && / other early$/.test(told[0].line), `told early, said so (${timeline()})`);
    const version = told[0].line.split(" ")[2];
    await written("# 笔记\n\n第 0 段。\n\nAgent 写的第 1 段。\n\n多出来的一段。\n", ahead);
    await new Promise((resolve) => setTimeout(resolve, 30));
    await written(first, new Date(Date.now() - 10000));
    for (const until = Date.now() + 3000; Date.now() < until && told.length < 2; ) await new Promise((resolve) => setTimeout(resolve, 50));
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.ok(told.length === 2 && told[1].line === `data: report ${version} other`, `then the very text told once quiet, as any write (${timeline()})`);
  } finally {
    stream.abort();
    await folder.close();
  }
}

// A folder's Markdown document an Agent writes 100 ms apart for 5 s, a page listening (its event stream): its pages told while
// the run goes on (MOST 2000 after its start; settle's quiet 900 ms here, so that a busy machine's stall between two writes is no quiet), once more when it is quiet; one version kept for the
// run (its last), however often its page is served and its review read meanwhile (as each telling is taken in), one edit counted in the record of
// edits (the Agent's), as before the cap.
{
  const folder = await openFolder({ files: { "笔记.md": "# 笔记\n\n第 0 段。\n" }, settling: { quiet: 900 } });
  const { statePaths } = await import("../../src/core/documents/state.mjs");
  const today = new Date().toISOString().slice(0, 10);
  const activity = async () => {
    const { body } = await folder.get(`/__gallery/workspace/query?kind=activity&options=${encodeURIComponent(JSON.stringify({ days: 1 }))}`);
    return body.data.at(-1);
  };
  const stream = new AbortController();
  try {
    const id = folder.idOf("笔记.md");
    await folder.page(id); // served: the record knows it, its engine has taken it
    const told = [];
    fetch(`${folder.origin}/__gallery/events?slug=${id}`, { signal: stream.signal }).then(async (response) => {
      const decoder = new TextDecoder();
      for await (const chunk of response.body) for (const line of decoder.decode(chunk).split("\n")) if (line.startsWith("data: report ")) told.push({ at: Date.now(), line });
    }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 300));
    const history = statePaths(process.env.GALLERY_DATA_DIR, id).history;
    const versions = async () => (await fs.readdir(history).catch(() => [])).filter((name) => name.endsWith(".md")).length;
    const kept = await versions();
    const before = await activity();
    told.length = 0;
    const start = Date.now();
    let text = "";
    let served = 0;
    for (let n = 1; Date.now() - start < 5000; n++) {
      text = `# 笔记\n\n第 0 段。\n\n${Array.from({ length: n }, (_, at) => `Agent 写的第 ${at + 1} 段。`).join("\n\n")}\n`;
      await folder.write("笔记.md", text);
      // Its page served again each time it is told, and the review its bar reads then (the page's pull and its bar's read of
      // a telling): no version kept of a text told early.
      if (told.length > served) {
        served = told.length;
        await folder.page(id);
        await folder.post("/__gallery/edit/changes", { slug: id, action: "read" });
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const last = Date.now();
    const timeline = () => JSON.stringify(told.map((each) => [each.at - start, each.line.slice(13)]));
    const during = told.filter((each) => each.at < last);
    assert.ok(during.length >= 1 && during.every((each) => / other early$/.test(each.line)), `its page told while the run went on, said so (${timeline()})`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    // The version a page opening now is told (its stream says it as it connects): the one its page was told last.
    const opening = new AbortController();
    const now = await fetch(`${folder.origin}/__gallery/events?slug=${id}`, { signal: opening.signal }).then(async (response) => {
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        const said = decoder.decode(chunk).split("\n").find((line) => line.startsWith("data: report "));
        if (said) return said.slice("data: report ".length).trim();
      }
      return null;
    }).finally(() => opening.abort());
    assert.ok(now && told.at(-1)?.line.startsWith(`data: report ${now}`), `its page told the run's last (${now}; ${timeline()})`);
    assert.ok((await folder.page(id)).includes(`Agent 写的第 ${text.split("Agent 写的").length - 1} 段`), "which is the file's");
    assert.equal(await versions(), kept + 1, `one version kept for the run (${kept} before)`);
    const after = await activity();
    assert.equal(after.agent.edits - (before?.agent.edits ?? 0), 1, `one edit of the Agent's counted for the run (${JSON.stringify([before, after])}, ${today})`);
  } finally {
    stream.abort();
    await folder.close();
  }
}

// ---------- the edit service ----------
// A commit waits while the file is half written and is applied once it is whole; one that waited
// WAIT in all is answered busy, nothing written; the revert check waits as well; a page is served
// the file once it is whole (whenTaken); a file that stays so is taken after HOLD.
{
  const whole = page(`${SECTION}<p>另一段。</p>\n`);
  const folder = await openFolder({ files: { "demo.html": whole }, settling: { wait: 1200, hold: 5000 } });
  const { id, file, engine: service, state } = await openedDoc(folder, "demo.html");
  // The page's requests: the folder's routes (its runtime answers commit and reverted by the document's engine).
  const post = async (body, route = "commit") => folder.post(`/__gallery/edit/${route}`, { slug: id, ...body });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    const report = await service.read(id);
    const map = unpackMap(JSON.parse(service.preview(id, report.text).snippet.match(/<script type="application\/json"[^>]*>([^<]*)<\/script>/)[1]));
    const paragraph = (words) => map.blocks.find((entry) => entry.inner.includes(words));
    const unitOf = (words) => ({ key: paragraph(words).unit, open: paragraph(words).unit, hash: map.units[paragraph(words).unit].hash });
    const typing = (html) => ({ opening: map.version, known: map.version, texts: [{ key: "t", block: { unit: unitOf("另一段"), self: true, before: "另一段。" }, parts: [{ keep: true, html }] }] });
    const half = whole.replace("  <p>第一段。</p>", "  <details><summary>收起</summary>\n  <p>第一段。</p>");
    const both = half.replace("</ul>", "</ul>\n  </details>");

    // The Agent's first edit, a commit, the second edit 400ms later: the commit goes to the whole file.
    await fs.writeFile(file, half);
    const started = Date.now();
    const answered = post(typing("另一段（一）。"));
    await sleep(400);
    assert.equal(await fs.readFile(file, "utf8"), half, "nothing written while the file is half written");
    await fs.writeFile(file, both);
    const first = await answered;
    const text = await fs.readFile(file, "utf8");
    assert.ok(first.status === 200 && first.body.ok && first.body.wrote && first.body.foreign, JSON.stringify(first.body));
    assert.ok(Date.now() - started >= 400 && text.includes("另一段（一）。") && text.includes("<details><summary>收起</summary>") && text.includes("</ul>\n  </details>"), "applied once whole: both edits and the typing in the file, the disclosure as the Agent wrote it (written back in place)");
    assert.ok(/<details class="doc-details">[\s\S]*<\/ul>\n {2}<\/div><\/details>/.test((await service.read(id)).text), "which its pages see as the kit's");
    assert.deepEqual(halfWritten(text), [], "whole");
    // The versions kept, not a write in flight (its temporary file, renamed away between the listing
    // and its reading: the gate once failed on one at random).
    const history = (await fs.readdir(state.history).catch(() => [])).filter((name) => name.endsWith(".html")); // not who made each (.json), nor a write in flight (.tmp)
    assert.ok(history.length > 0, "its versions kept in its state (documents/<file id>/history)");
    for (const name of history) {
      const kept = await fs.readFile(path.join(state.history, name), "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
      if (kept !== null) assert.deepEqual(halfWritten(kept), [], `no version kept of the half-written file (${name})`);
    }
    const own = await service.settled(id);
    assert.ok(own.own && !own.held && own.wait === 0, "the commit's write: the service's own, told its pages at once");

    // Half written for longer than the commit waits: busy, nothing written; the revert check too.
    const now = text.replace('<section class="doc-section">', '<div class="own">\n<section class="doc-section">');
    await fs.writeFile(file, now);
    const busy = await post({ opening: map.version, known: hashOf(text), texts: [] });
    assert.ok(busy.status === 409 && busy.body.reason === "busy", JSON.stringify(busy));
    assert.equal(await fs.readFile(file, "utf8"), now, "nothing written");
    const asked = await post({ opening: map.version, texts: [] }, "reverted");
    assert.ok(asked.status === 409 && asked.body.reason === "busy", `the revert check: busy (${JSON.stringify(asked)})`);
    // The page's load waits for it too, and gets it as it is once its time is up.
    let served = await service.whenTaken(id, Date.now() + 300);
    assert.ok(served.held && served.source === now && served.signs[0]?.key === "<div> not closed", "still held when the wait ends: as it is");
    // Held for HOLD from the write that made it so: taken as it is (the Agent's own odd markup).
    await sleep(Math.max(0, 5000 - (Date.now() - (await fs.stat(file)).mtimeMs)) + 50);
    served = await service.whenTaken(id);
    assert.ok(!served.held, "taken after HOLD");
    const later = await post({ opening: map.version, known: hashOf(now), texts: [] });
    assert.ok(later.status === 200 && later.body.ok && later.body.foreign === false, `then committed to (${JSON.stringify(later.body)})`);
    const revert = await post({ opening: map.version, texts: [] }, "reverted");
    assert.ok(revert.status === 200 && revert.body.ok, "and the revert check answered");
  } finally {
    await service.stored();
    await folder.close();
  }
}

// ---------- what else waits for a held file ----------
// A page's load while the file stays held is served what the preview last took (readTaken; the file
// as it is when it has taken none); a commit sent again whose answer is kept gets it at once, held
// file or not; the reader's hand-in (the workbench's 导出, the export dialog) is never of a held file
// (busy, nothing exported) and, since 2a, writes nothing of it either way (an export is made of the file in memory).
{
  const natural = page(`${SECTION}<p>另一段。</p>\n<p>带 <mark>标记</mark> 的段。</p>\n`);
  // A disclosure opened under the section's heading, its end not written yet.
  const halfOf = (text) => {
    const half = text.replace("</h2>", "</h2>\n  <details><summary>收起</summary>");
    assert.ok(halfWritten(half).length, "half written");
    return half;
  };
  const folder = await openFolder({ files: { "demo.html": natural }, settling: { wait: 600 } });
  const { id, file, engine: service } = await openedDoc(folder, "demo.html");
  const post = async (body, route = "commit") => folder.post(`/__gallery/edit/${route}`, { slug: id, ...body });
  try {
    // A page's load.
    assert.equal((await service.readTaken(id)).source, natural, "the file, taken");
    await fs.writeFile(file, halfOf(natural));
    let started = Date.now();
    let served = await service.readTaken(id);
    assert.ok(served.source === natural && Date.now() - started >= 550, `held: after the wait, what the preview last took (${Date.now() - started}ms)`);
    started = Date.now();
    served = await service.readTaken(id, { wait: 0 });
    assert.ok(served.source === natural && Date.now() - started < 300, "asked not to wait (复制页面内容): at once");
    // A server that has taken none of it (another folder's runtime, its file written half a moment ago, opened as Gallery opens it).
    const other = await openFolder({ files: { "demo.html": halfOf(natural) }, settling: { wait: 0 } });
    try {
      const fresh = await openedDoc(other, "demo.html");
      assert.equal((await fresh.engine.readTaken(fresh.id)).source, halfOf(natural), "a server that has taken none of it: the file as it is");
    } finally {
      await other.close();
    }

    // A commit sent again.
    await fs.writeFile(file, natural);
    const report = await service.read(id);
    const map = unpackMap(JSON.parse(service.preview(id, report.text).snippet.match(/<script type="application\/json"[^>]*>([^<]*)<\/script>/)[1]));
    const block = map.blocks.find((entry) => entry.inner.includes("另一段"));
    const commit = { request: "again12345", opening: map.version, known: map.version, texts: [{ key: "t", block: { unit: { key: block.unit, open: block.unit, hash: map.units[block.unit].hash }, self: true, before: "另一段。" }, parts: [{ keep: true, html: "另一段（人）。" }] }] };
    const first = await post(commit);
    assert.ok(first.status === 200 && first.body.wrote, JSON.stringify(first.body));
    const committed = await fs.readFile(file, "utf8");
    await fs.writeFile(file, halfOf(committed));
    started = Date.now();
    const again = await post(commit);
    assert.ok(again.status === 200 && again.body.again && Date.now() - started < 400, `answered at once from what it kept (${Date.now() - started}ms, ${JSON.stringify(again.body)})`);
    assert.equal(await fs.readFile(file, "utf8"), halfOf(committed), "nothing written");
    await service.takeRewrites(id); // the commit's: said elsewhere

    // The reader's hand-in.
    const handed = await service.handIn(id, { reader: true });
    assert.ok(!handed.ok && handed.reason === "busy", `the reader's hand-in of a held file: busy (${JSON.stringify(handed)})`);
    assert.equal(await fs.readFile(file, "utf8"), halfOf(committed), "nothing written");
    await fs.writeFile(file, natural);
    // Once whole: handed in, nothing written (2a: an export is made of the file in memory), so nothing kept for the Agent.
    const handedIn = await service.handIn(id, { reader: true });
    assert.ok(handedIn.ok && !handedIn.written && handedIn.text.includes("doc-highlight-yellow") && (await fs.readFile(file, "utf8")) === natural, JSON.stringify(handedIn));
    assert.deepEqual(await service.takeRewrites(id), [], "the reader's hand-in wrote nothing of the natural HTML: nothing kept");
    assert.ok((await service.handIn(id)).ok && (await fs.readFile(file, "utf8")) === natural, "the Agent's own hand-in writes nothing either");

  } finally {
    await service.stored();
    await folder.close();
  }
}

// ---------- what the preview wrote, said once ----------
// A reader's commit in a report of natural HTML writes what it changed in place (2a): the rules of the lines it rewrote, the
// service keeps when and what (each rule at its line; a chart with its key, when its table is written), in the document's state
// (documents/<file id>/rewrites/) where gallery check and gallery export take it (rewrites.mjs); taken once.
{
  const natural = page(`  <p>带 <mark>标记</mark> 的段落。</p>
  <table data-doc-chart="dots"><tr><th>模型</th><th>得分</th></tr><tr><td>A</td><td>1</td></tr></table>
  <p>另一段。</p>
`);
  const chart = naturalize(natural).changes.find((change) => change.rule === "chart");
  assert.ok(chart && chart.key === "t1" && chart.line === 6, `a chart's change carries its key (${JSON.stringify(chart)})`);
  {
    const folder = await openFolder({ files: { "demo.html": natural } });
    const { id, file, engine: service, state } = await openedDoc(folder, "demo.html");
    try {
      const report = await service.read(id);
      const map = unpackMap(JSON.parse(service.preview(id, report.text).snippet.match(/<script type="application\/json"[^>]*>([^<]*)<\/script>/)[1]));
      const block = map.blocks.find((entry) => entry.inner.includes("的段落"));
      const response = await folder.post("/__gallery/edit/commit", { slug: id, opening: map.version, known: map.version, texts: [{ key: "t", block: { unit: { key: block.unit, open: block.unit, hash: map.units[block.unit].hash }, self: true, before: block.inner }, parts: [{ keep: true, html: block.inner.replace("的段落", "的段落（人）") }] }] });
      assert.ok(response.body.wrote, JSON.stringify(response.body));
      await service.stored();
      const entries = await takeRewrites({ folder: state.rewrites });
      assert.equal(entries.length, 1, "one write kept");
      assert.ok(Math.abs(Date.parse(entries[0].time) - Date.now()) < 60000, "with its time");
      const said = entries[0].changes.map(({ line, rule, key }) => `${line} ${rule}${key ? ` ${key}` : ""}`).sort();
      assert.deepEqual(said, ["5 mark"], `each rule of the lines it wrote, at its line, the table not (${said})`);
      const again = await takeRewrites({ folder: state.rewrites });
      assert.deepEqual(again, [], "said once: taken away");
      assert.deepEqual(await service.takeRewrites(id), [], "the engine's own take: the same place, nothing left");
      const lines = rewriteLines(file, entries, { today: new Date(entries[0].time) });
      assert.match(lines[0], /^preview \S*demo\.html: at \d\d:\d\d, when the reader edited the page, the preview wrote your natural HTML as the kit's markup: line 5 mark$/, lines[0]);
      assert.equal(lines.at(-1), "  those lines are the file's as you had left it");
      assert.match(rewriteLines(file, entries, { today: new Date(Date.parse(entries[0].time) + 3 * 86400000) })[0], / at \d{4}-\d\d-\d\d \d\d:\d\d, /, "another day: with its date");
      assert.deepEqual(rewriteLines(file, []), [], "nothing kept: nothing said");
      // A kept write that cannot be taken away (locked: here a folder by an entry's name) stops nothing.
      const locked = path.join(state.rewrites, "20261022T000000Z-abcdef12.json");
      await fs.mkdir(locked, { recursive: true });
      assert.deepEqual(await takeRewrites({ folder: state.rewrites }), [], "one not taken away: the rest said, no error");
      await fs.rm(locked, { recursive: true });
    } finally {
      await service.stored();
      await folder.close();
    }
  }
}


console.log("Checked half-written files: the signs (a block element not closed, an end tag closing nothing, a Sheet area's tabs and panels not paired, each with its tag; not an unclosed <p>, comments, scripts, styles, code, attributes, drawings, templates), when a file is taken (held until whole, HOLD from its last write or LIMIT from the first, its odd signs then holding no more but a new one of its kind, told after the quiet, the service's own writes at once), pages told by the announcer (a change during a look not put off, a held file looked at again; a file's quiet counted from when it was asked, a run of writes told every MOST while it goes on and once quiet, a lone write as before, a held file starting its run again, a slow telling stretching it, a text told early not told early again and told once quiet as any; on a folder said early on the stream, one version and one edit for the run, the very text told early told again once quiet), a commit and the revert check waiting for it (applied once whole, busy after WAIT; a commit sent again answered at once), a page's load served what was last taken, the reader's hand-in busy on it, and what a reader's commit or hand-in wrote of natural HTML kept and said once.");

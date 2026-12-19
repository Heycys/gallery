import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { makePlace } from "../../src/core/documents/place.mjs";
import { markdownFormat } from "../../src/editor/formats.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { hashOf, instrument } from "../../src/editor/source.mjs";
import * as bounded from "../../src/formats/markdown/bounded.mjs";
import { weightOf } from "../../src/formats/markdown/bounded-jobs.mjs";
import { put as putHere, view as viewHere } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { sharedDocumentService } from "../../src/server/document-service.mjs";
import { writeAtomic } from "../../src/shared/files.mjs";
import { markdownOfSize } from "../fixtures/formats/generate.mjs";
import { removeUnit } from "./page-harness.mjs";

// A save's put of a Markdown file not waited on by the server's thread (md-async-put, 2026-12-16; docs/folders.md "Saving a large
// file again and again", docs/editor.md "Commits"): bounded.mjs putLater gives put()'s very answers (the file, the view written,
// its splices, the units it removed), refuses as put() refuses (stale, a file too costly, a write too large, past its time, the
// worker ended while it puts, in a process of its own: out of its heap), and lets the thread run meanwhile (a synchronous job
// of its own then waits for it first, both answered). Through an edit engine of one document: a script of commits (words typed,
// a block taken out and put back, a change Markdown cannot say, someone else's write between two saves, and one landing while
// the put runs, the file read meanwhile) writes the same bytes, gives the same answers and keeps the same shadow ids with the
// put waited on and not; while one save's put runs, its request sent again is answered once it is done with the same answer
// (the file written once), the next save of the file waits for it (one at a time a file), someone else's text read as the file
// settles nothing (the newest as it was), and another document's read and save are answered meanwhile.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-async-put-")));
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OPTIONS = { doc: "abcd1234", name: "周报.md", lang: "zh-CN", dialect: {} };
const SAMPLE = "# 周报\n\n第一段，**粗**的字和 [链接](a.md)。\n\n> 引用的一段话\n\n- 一项\n- 二项\n\n```js\nlet x = 1;\n```\n\n最后一段话。\n";
const reasons = (out) => out.refused?.map((each) => each.reason) ?? null;

// ---------- bounded.mjs putLater: put()'s answers, this thread not waiting ----------
{
  bounded.boundedState({ reset: true });
  const here = viewHere(SAMPLE, OPTIONS);
  const there = bounded.view(SAMPLE, OPTIONS);
  const typed = here.text.replace(/(<p\b[^>]*>)/, "$1Z");
  const deleted = here.text.replace(/<blockquote\b[\s\S]*?<\/blockquote>\n?/, "");
  for (const [label, result] of [["typed", typed], ["deleted", deleted], ["both", deleted.replace(/(<p\b[^>]*>)/, "$1Z")]]) {
    const removedNow = new Map();
    const removedLater = new Map();
    const now = bounded.put(SAMPLE, there, result, { removed: removedNow });
    const later = await bounded.putLater(SAMPLE, there, result, { removed: removedLater });
    assert.ok(!later.refused, `${label}: written`);
    assert.equal(JSON.stringify(later), JSON.stringify(now), `${label}: put()'s answer, the view written and its splices`);
    assert.equal(JSON.stringify([...removedLater]), JSON.stringify([...removedNow]), `${label}: the same units removed`);
    assert.equal(later.file, putHere(SAMPLE, here, result, { removed: new Map() }).file, `${label}: the file this thread's put writes`);
    const next = later.view.text.replace("最后一段话", "最后一段话又");
    assert.equal((await bounded.putLater(later.file, later.view, next, { removed: removedLater })).file, bounded.put(now.file, now.view, next, { removed: removedNow }).file, `${label}: the next save the same`);
    // The view it answers is the view of the file it wrote with its ids (what the format keeps of it for the file's next read and
    // for a review's baseline: formats.mjs put, review.rebase), as a view made again (its parse alone left out).
    const { parsed: _, ...answered } = later.view;
    const { parsed: __, ...again } = bounded.view(later.file, { ...OPTIONS, ids: later.view.ids });
    assert.equal(JSON.stringify(answered), JSON.stringify(again), `${label}: its view the file's`);
  }
  assert.deepEqual(await bounded.putLater(SAMPLE, there, there.text), { file: SAMPLE, view: null, changes: [], normalized: [], tier: 0 }, "nothing changed: no job");
  assert.deepEqual(reasons(await bounded.putLater(`${SAMPLE}\nmore\n`, there, typed)), ["stale"], "a view of another file: stale");

  // This thread runs while the worker puts (a 1 ms timer ticks), and a synchronous job of its own meanwhile (a view, call's
  // drain) waits for it first: both answered, the put as alone.
  const text = markdownOfSize(400_000);
  const view = bounded.view(text, OPTIONS);
  const word = view.text.replace(/(<p\b[^>]*>)/, "$1Z");
  const alone = bounded.put(text, view, word, { removed: new Map() });
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const answered = await bounded.putLater(text, view, word, { removed: new Map() });
  clearInterval(timer);
  assert.equal(answered.file, alone.file, "written as put() writes it");
  assert.ok(ticks > 0, `this thread ran while the worker put (${ticks} ticks of a 1 ms timer)`);
  const putting = bounded.putLater(text, view, word, { removed: new Map() });
  assert.equal(bounded.headingsOf("# 另一篇\n", OPTIONS)[0].text, "另一篇", "a job of this thread's meanwhile answered");
  assert.equal((await putting).file, alone.file, "and the put");
  // Two at once and a card's read between them (each waits its turn: one job in flight): each answered as alone.
  const other = view.text.replace(/(<\/p>)/, "Y$1");
  const [one, two, card] = await Promise.all([bounded.putLater(text, view, word, { removed: new Map() }), bounded.putLater(text, view, other, { removed: new Map() }), bounded.peekText("# 卡片\n\n一段。\n", OPTIONS)]);
  assert.equal(one.file, alone.file);
  assert.equal(two.file, bounded.put(text, view, other, { removed: new Map() }).file);
  assert.match(card, /卡片/);

  // Past its time: refused this once ("slow"), the worker ended at its deadline, nothing remembered of the file; written after.
  bounded.boundedState({ reset: true });
  assert.equal(bounded.headingsOf("# a\n", OPTIONS).length, 1, "the worker loaded");
  process.env.GALLERY_MARKDOWN_LIMIT = "1";
  assert.deepEqual(reasons(await bounded.putLater(text, view, word, { removed: new Map() })), ["slow"], "past its time: refused this once");
  delete process.env.GALLERY_MARKDOWN_LIMIT;
  assert.deepEqual([bounded.boundedState().ended, bounded.boundedState().remembered], [1, 0], "the worker ended at its limit, the file not remembered");
  assert.equal((await bounded.putLater(text, view, word, { removed: new Map() })).file, alone.file, "written the next time");
  // The worker ended while it puts (as one seen ended of itself: stop): refused this once ("slow"), the next one written.
  const ended = bounded.putLater(text, view, word, { removed: new Map() });
  bounded.boundedState({ reset: true });
  assert.deepEqual(reasons(await ended), ["slow"], "the worker ended meanwhile: refused this once");
  assert.equal((await bounded.putLater(text, view, word, { removed: new Map() })).file, alone.file, "written by the next worker");
  // A file too large to edit (its page past pageMost), and a write that would make one: refused as put() refuses them.
  const list = `# 清单\n\n${Array.from({ length: 40 }, (_, i) => `- 第 ${i} 项`).join("\n")}\n`;
  process.env.GALLERY_MARKDOWN_PAGE = "10";
  const large = bounded.view(list, OPTIONS);
  assert.ok(large.costly, "too large to edit");
  assert.deepEqual(reasons(await bounded.putLater(list, large, `${large.text} `)), ["costly"], "a file too large to edit: refused");
  delete process.env.GALLERY_MARKDOWN_PAGE;
  const small = "# 标题\n\n一段字。\n";
  const before = bounded.view(small, OPTIONS);
  const listed = viewHere(list, OPTIONS).text;
  const pasted = before.text.replace("一段字。</p>\n", () => `一段字。</p>\n${listed.slice(listed.indexOf("</header>\n") + 10, listed.indexOf("</main>"))}`);
  process.env.GALLERY_MARKDOWN_PAGE = String(weightOf(viewHere(small, OPTIONS)) + 10);
  assert.deepEqual(reasons(await bounded.putLater(small, before, pasted, { removed: new Map() })), reasons(bounded.put(small, before, pasted, { removed: new Map() })), "a write past the page's weight: refused as put() refuses it");
  assert.deepEqual(reasons(await bounded.putLater(small, before, pasted, { removed: new Map() })), ["large"]);
  delete process.env.GALLERY_MARKDOWN_PAGE;
  bounded.boundedState({ reset: true });
}

// ---------- out of the worker's heap while it puts: in a process of its own (no --max-old-space-size: the worker's own heap) ----------
{
  const CHILD = `
const root = process.argv[1];
const b = await import(new URL("src/formats/markdown/bounded.mjs", root).href);
const { view: viewHere } = await import(new URL("src/formats/markdown/index.mjs", root).href);
const { lightView } = await import(new URL("src/formats/markdown/bounded-jobs.mjs", root).href);
const options = { doc: "abcd1234", name: "note.md" };
const n = 1024 * 1024;
const rows = [];
for (let i = 0, length = 0; length < n; i++) { const row = "| " + i + " | cell " + i + " | **b** |"; rows.push(row); length += row.length + 1; }
const text = "| a | b | c |\\n| - | - | - |\\n" + rows.join("\\n") + "\\n";
b.view("# 先读的\\n\\n一段。\\n", options);
await new Promise((resolve) => setTimeout(resolve, 50));
const before = lightView(viewHere(text, options));
const typed = before.text.replace(/(<td\\b[^>]*>)/, "$1Z");
let ticks = 0;
const timer = setInterval(() => ticks++, 1);
const at = performance.now();
const out = await b.putLater(text, before, typed, { removed: new Map() });
const ms = performance.now() - at;
clearInterval(timer);
const next = await b.putLater("# 下一篇\\n\\n照常。\\n", b.view("# 下一篇\\n\\n照常。\\n", options), b.view("# 下一篇\\n\\n照常。\\n", options).text.replace("照常", "照常Z"), { removed: new Map() });
console.log(JSON.stringify({ refused: out.refused?.map((each) => each.reason) ?? null, ms, ticks, state: b.boundedState(), next: next.file ?? null }));
`;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", CHILD, `${pathToFileURL(projectRoot).href}/`], { encoding: "utf8", timeout: 240000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GALLERY_MARKDOWN_HEAP: "64", GALLERY_MARKDOWN_LIMIT: "", NODE_OPTIONS: "" } });
  assert.equal(child.status, 0, `the process went on and ended well (${child.status} ${child.signal ?? ""}: ${child.stderr.slice(-600)})`);
  const got = JSON.parse(child.stdout.trim().split("\n").at(-1));
  assert.deepEqual(got.refused, ["slow"], `out of the worker's heap while it puts: refused this once (${JSON.stringify(got)})`);
  assert.ok(got.state.died === 1 && got.state.ended === 0, `the worker seen ended of itself, not at the limit (${JSON.stringify(got.state)})`);
  assert.ok(got.ms < 20000, `answered well within the write's limit (${Math.round(got.ms)} ms)`);
  assert.ok(got.ticks > 0, "the thread ran meanwhile");
  assert.equal(got.next, "# 下一篇\n\n照常Z。\n", "the next file written by another worker");
}

// ---------- through an edit engine: the same bytes, the same answers, the same ids, the put waited on or not ----------
const TOKEN = "a".repeat(32);
const SLUG = "doc-aaaaaaaa";
const NOW = { view: bounded.view, put: bounded.put, normalForm, properties: bounded.editProperties };
const LATER = { ...NOW, putLater: bounded.putLater };

// An edit engine of one Markdown document holding `text` (as tests/unit/folder-edit.mjs single(): a folder and a mount of its own
// in the process's DocumentService), its format's adapter `adapter`, the ids it gives new blocks counted (the same in every
// engine), its writes listed (`writes`: "ids" | "file"), `hook(where)` awaited before each.
async function engineOf(name, text, adapter, { hook = null } = {}) {
  const folder = path.join(temporary, name);
  await fs.mkdir(folder, { recursive: true });
  const target = path.join(folder, "a.md");
  await fs.writeFile(target, text);
  const writes = [];
  const record = (where) => async (to, written, options) => {
    writes.push(where);
    await hook?.(where);
    return writeAtomic(to, written, options);
  };
  const state = path.join(temporary, `${name}-state`);
  const reviewOf = async (file) => fs.readFile(path.join(state, "changes", SLUG, file), "utf8").catch(() => null);
  const format = markdownFormat({ adapter, optionsOf: (slug) => (slug === SLUG ? { doc: slug, name: "a.md" } : null), idsDirectory: path.join(state, "ids"), write: record("ids") });
  const store = {
    valid: (slug) => slug === SLUG,
    fileOf: (slug) => (slug === SLUG ? target : null),
    idOf: (to) => (path.resolve(to) === path.resolve(target) ? SLUG : null),
    isSource: (to) => path.resolve(to) === path.resolve(target),
    bornOf: async () => 0,
    read: (to) => fs.readFile(to, "utf8").catch(() => null),
    write: record("file"),
    folderOf: () => state,
  };
  const mount = sharedDocumentService().mount({
    id: `async-${name}`,
    kind: "folder",
    placeOf: (slug) => (store.valid(slug) ? makePlace({ fileId: slug, folderId: null, sourcePath: target, baseDir: folder, resourceRoot: folder, locationRevision: createHash("sha256").update(target).digest("hex").slice(0, 16) }) : null),
    allowed: (file) => store.isSource(file),
    writeText: (to, written, options) => store.write(to, written, options),
    formatOf: () => "markdown",
    grant: () => folder,
  });
  let given = 0;
  const service = mount.engine({ token: TOKEN, stateDirectory: state, format, store, ids: () => `blk${String(++given).padStart(5, "0")}` });
  const idsFile = path.join(state, "ids", `${SLUG}.json`);
  return { service, mount, format, writes, target, idsFile, file: () => fs.readFile(target, "utf8"), reviewOf };
}

let requests = 0; // each commit's request id its own, across pages
// A page of the engine's document as its service serves it, editing (the real page's commits: src/editor/page/commit.mjs in
// jsdom); `build()` a commit's body (null for none), `apply(built, receipt)` its answer taken in.
async function pageOf(engine) {
  const report = await engine.service.read(SLUG);
  const { html, map } = instrument(report.text);
  map.profile = "markdown";
  engine.service.opened(report.text);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  const commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  const page = { document, known: report.version, opened: report.version };
  page.host = (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  page.type = (words, html) => (page.host(words).innerHTML = html);
  page.remove = (words) => removeUnit(page.host(words).closest("[data-ge-unit]"));
  page.build = () => {
    const built = commits.build();
    if (!built) return null;
    return { built, body: { slug: SLUG, opening: map.version, known: page.known, ...built.request, request: `req${String(++requests).padStart(5, "0")}` } };
  };
  // In the file's queue, as the commit route sends it (respondSettled: the DocumentService's, one task at a time a file).
  page.send = (made) => engine.mount.queue(SLUG, () => engine.service.handleCommit(made.body, Date.now() + 20000));
  page.apply = (made, [status, receipt]) => {
    assert.equal(status, 200, JSON.stringify(receipt));
    page.known = receipt.version;
    commits.apply(made.built.pending, receipt);
    return receipt;
  };
  page.commit = async () => {
    const made = page.build();
    return made && page.apply(made, await page.send(made));
  };
  return page;
}
const settle = (engine) => engine.service.drain?.() ?? Promise.resolve();
const BIG = `# 长文\n\nAlpha paragraph here, with a few words.\n\nBeta paragraph here, with a few more words in it.\n\n> A quote of one line.\n\n- item one\n- item two\n\nGamma paragraph here, the last of the first part.\n\n第二段有 *强调* 和 \`code\`。\n\n${markdownOfSize(60_000)}`;

{
  // One script on two engines: the put waited on (NOW) and not (LATER).
  const pair = await Promise.all([engineOf("same-now", BIG, NOW), engineOf("same-later", BIG, LATER)]);
  const pages = await Promise.all(pair.map(pageOf));
  const step = async (label, edit, outside = null) => {
    const answers = [];
    for (const [index, engine] of pair.entries()) {
      if (outside) await fs.writeFile(engine.target, outside(await engine.file()));
      edit(pages[index]);
      answers.push(await pages[index].commit());
      await settle(engine);
    }
    assert.equal(JSON.stringify(answers[1]), JSON.stringify(answers[0]), `${label}: the same answer`);
    assert.equal(await pair[1].file(), await pair[0].file(), `${label}: the same bytes`);
    assert.equal(await fs.readFile(pair[1].idsFile, "utf8"), await fs.readFile(pair[0].idsFile, "utf8"), `${label}: the same shadow ids kept`);
    assert.equal(pair[1].format.lastHash(SLUG), pair[0].format.lastHash(SLUG), `${label}: the same newest`);
    return answers[0];
  };
  assert.equal((await step("words typed", (page) => page.type("Alpha paragraph", "Alpha paragraph here, with a few words, mine."))).wrote, true);
  await step("two blocks at once", (page) => {
    page.type("Beta paragraph", "Beta paragraph here, with <strong>more</strong> words in it.");
    page.type("Gamma paragraph", "Gamma paragraph here, the last of the first part, and more.");
  });
  await step("a block taken out", (page) => page.remove("A quote of one line"));
  const refused = await step("what Markdown cannot say", (page) => page.type("第二段有", "第二段有 <em>强调</em> 和 <code>co`de</code>。"));
  assert.deepEqual(refused.texts.map(({ status, reason }) => [status, reason ?? null]), [["conflict", "markdown"]], "a conflict of its own, both ways");
  await step("someone else's write between two saves", (page) => page.type("item one", "item one, mine"), (file) => file.replace("item two", "item two, theirs"));
  await step("the words typed after", (page) => page.type("item two", "item two, theirs, and mine"));
  await step("and more under review", (page) => page.type("Alpha paragraph", "Alpha paragraph here, with a few words, mine, again."));
  for (const engine of pair) await settle(engine);
  // The review of their write: each save replayed on its baseline (the put of the whole baseline awaited, its view kept), the
  // same baseline and ids both ways.
  const reviewed = await Promise.all(pair.map(async (engine) => [await engine.reviewOf("base.md"), await engine.reviewOf("ids.json")]));
  assert.ok(reviewed[0][0]?.includes("Alpha paragraph here, with a few words, mine, again."), "their write under review, the reader's saves replayed on its baseline");
  assert.deepEqual(reviewed[1], reviewed[0], "the same baseline and ids");
}

// ---------- while a save's put runs ----------
{
  // The put held back once the worker answered (`gate`), each call to it counted.
  let gate = null;
  const calls = [];
  const held = (adapter) => ({
    ...adapter,
    putLater: async (...args) => {
      calls.push("asked");
      const out = await adapter.putLater(...args);
      if (gate) await gate.promise;
      calls.push("answered");
      return out;
    },
  });
  const close = () => {
    let open;
    gate = { promise: new Promise((resolve) => (open = resolve)) };
    gate.open = () => {
      const opening = gate;
      gate = null;
      open();
      return opening;
    };
  };
  const until = async (test, what) => {
    for (let at = Date.now(); !test(); ) {
      if (Date.now() - at > 20000) throw new Error(`waited too long for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  const released = [];
  const engine = await engineOf("flight", BIG, held({ ...LATER, releasePage: (doc) => { released.push(doc); bounded.releasePage(doc); } }));
  const besideEngine = await engineOf("flight-beside", "# 旁边\n\n旁边的一段字。\n", LATER);
  const page = await pageOf(engine);
  const second = await pageOf(engine); // another pane of the same document
  const beside = await pageOf(besideEngine);
  const startHash = engine.format.lastHash(SLUG);
  engine.writes.length = 0;

  close();
  page.type("Alpha paragraph", "Alpha paragraph here, with a few words, first.");
  const first = page.build();
  const sending = page.send(first);
  await until(() => calls.length === 1, "the first put");
  engine.format.releasePage(SLUG);
  assert.deepEqual(released, [], "an eviction cannot pass a held write");
  // Its request sent again (its answer lost) while the put runs: answered once it is done, the same, written once.
  const again = page.send(first);
  // The next save of the file (another pane's) waits for it: its put not asked until the first's is answered.
  second.type("Gamma paragraph", "Gamma paragraph here, the last of the first part, second.");
  const next = second.build();
  const nextSending = second.send(next);
  // The file read meanwhile (as the file: the announcement's, a page's), and another document read and saved.
  const read = await engine.service.read(SLUG);
  assert.equal(read.version, page.opened, "the file read while the put runs: as it was");
  assert.equal(engine.format.lastHash(SLUG), startHash, "the newest as it was");
  beside.type("旁边的一段字", "旁边的一段字，改过。");
  const besideAnswer = await beside.commit();
  assert.equal(besideAnswer.wrote, true, "another document saved while the put runs");
  assert.equal(await besideEngine.file(), "# 旁边\n\n旁边的一段字，改过。\n");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(calls, ["asked"], "the next save of the file waits: its put not asked");
  assert.deepEqual(engine.writes, [], "nothing of the file written yet");
  gate.open();
  const firstAnswer = page.apply(first, await sending);
  assert.equal(firstAnswer.wrote, true);
  const [againStatus, againAnswer] = await again;
  assert.equal(againStatus, 200);
  assert.deepEqual(againAnswer, { ...firstAnswer, again: true }, "sent again: the same answer (said again)");
  const secondAnswer = second.apply(next, await nextSending);
  assert.deepEqual(secondAnswer.texts.map((entry) => entry.status), ["applied"], "the other pane's save applied after it");
  assert.deepEqual(calls, ["asked", "answered", "asked", "answered"], "one put at a time a file");
  assert.equal(engine.writes.filter((where) => where === "file").length, 2, "the file written once for each save (none for the request sent again)");
  const written = await engine.file();
  assert.ok(written.includes("with a few words, first.") && written.includes("first part, second."), "both saves in the file");
  assert.equal(engine.format.lastHash(SLUG), hashOf(written), "the newest the file written");
  const shown = engine.format.view(written, SLUG);
  const old = engine.format.view(BIG, SLUG).view;
  engine.format.releasePage(SLUG);
  assert.deepEqual(released, [SLUG]);
  assert.equal(engine.format.view(written, SLUG).view, shown.view, "still ready to match an outside change");
  const historical = engine.format.view(BIG, SLUG).view;
  assert.notEqual(historical, old, "old views released");
  assert.deepEqual(historical.ids, old.ids, "old ids retained");
  assert.equal(engine.format.view(written, SLUG).text, shown.text);
  assert.equal(engine.format.lastHash(SLUG), hashOf(written));
  const reopened = await pageOf(engine);
  reopened.type("Gamma paragraph", "Gamma paragraph reopened.");
  const built = reopened.build();
  assert.equal(reopened.apply(built, await reopened.send(built)).wrote, true);
  assert.equal(await engine.file(), written.replace("Gamma paragraph here, the last of the first part, second.", "Gamma paragraph reopened."));
  await settle(engine);
  await settle(besideEngine);
}

// ---------- someone else's write landing while the put runs, the file read meanwhile: as when it landed before the write ----------
{
  // Theirs takes the quote out (a unit noted taken out: put back as it was, its id again) and changes a paragraph; the reader's
  // save is applied to theirs. With the put waited on (NOW) their write lands after it, right before the file is written
  // (`hook`: its ids kept, its write in flight), the file read then; with it not (LATER) while it runs, the file read then. Then theirs puts the quote back.
  const theirs = (file) => file.replace("> A quote of one line.\n\n", "").replace("Beta paragraph here", "Beta paragraph, theirs,");
  let gate = null;
  let asked = 0;
  const heldBack = {
    ...LATER,
    putLater: async (...args) => {
      asked++;
      const out = await LATER.putLater(...args);
      if (gate) await gate;
      return out;
    },
  };
  let landed = false;
  let armed = false; // (the ids written as the page opens are no commit's)
  let nowEngine = null;
  const now = (nowEngine = await engineOf("theirs-now", BIG, NOW, {
    hook: async (where) => {
      if (where !== "file" || landed || !armed) return;
      landed = true;
      await fs.writeFile(nowEngine.target, theirs(await nowEngine.file()));
      await nowEngine.service.read(SLUG);
    },
  }));
  const later = await engineOf("theirs-later", BIG, heldBack);
  const [nowPage, laterPage] = await Promise.all([pageOf(now), pageOf(later)]);
  const quoteId = (text) => /<blockquote\b[^>]*data-block-id="([^"]+)"/.exec(text)?.[1] ?? null;
  const quoteBefore = quoteId((await later.service.read(SLUG)).text);
  assert.ok(quoteBefore, "the quote has an id");
  nowPage.type("Gamma paragraph", "Gamma paragraph here, the last of the first part, mine.");
  armed = true;
  const nowAnswer = await nowPage.commit();
  assert.ok(landed, "their write landed before the file was written");

  let open;
  gate = new Promise((resolve) => (open = resolve));
  laterPage.type("Gamma paragraph", "Gamma paragraph here, the last of the first part, mine.");
  const made = laterPage.build();
  const sending = laterPage.send(made);
  for (let at = Date.now(); asked === 0; ) {
    if (Date.now() - at > 20000) throw new Error("waited too long for the put");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const before = later.format.lastHash(SLUG);
  await fs.writeFile(later.target, theirs(await later.file()));
  await later.service.read(SLUG);
  assert.equal(later.format.lastHash(SLUG), before, "their text read as the file while the put runs settles nothing");
  gate = null;
  open();
  const laterAnswer = laterPage.apply(made, await sending);
  assert.equal(JSON.stringify(laterAnswer), JSON.stringify(nowAnswer), "the same answer");
  assert.equal(await later.file(), await now.file(), "the same bytes: the save applied to theirs");
  assert.ok((await later.file()).includes("Beta paragraph, theirs,") && (await later.file()).includes("first part, mine."), "both writes in the file");
  assert.equal(await fs.readFile(later.idsFile, "utf8"), await fs.readFile(now.idsFile, "utf8"), "the same shadow ids");
  // Theirs puts the quote back as it was: its id the one it had (noted taken out as their write was read for good), both ways.
  for (const engine of [now, later]) await fs.writeFile(engine.target, (await engine.file()).replace("- item one", "> A quote of one line.\n\n- item one"));
  const [nowRead, laterRead] = await Promise.all([now.service.read(SLUG), later.service.read(SLUG)]);
  assert.equal(laterRead.text, nowRead.text, "the file put back: the same page, the same ids");
  assert.equal(quoteId(laterRead.text), quoteBefore, "the quote put back: the id it had");
  await settle(now);
  await settle(later);
}

console.log("Checked a Markdown save's put not waited on: put()'s answers and refusals in the worker, the thread running meanwhile, the same bytes, answers and ids through an edit engine, one put at a time a file, a request sent again answered once, someone else's write read meanwhile settling nothing.");

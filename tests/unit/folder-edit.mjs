import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { captureLayout, newHost, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { HALF_LIMIT, markdownFormat, markdownSigns } from "../../src/editor/formats.mjs";
import { createSettle } from "../../src/editor/settle.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { sharedDocumentService } from "../../src/server/document-service.mjs";
import { hashOf, instrument, revertedUnits } from "../../src/editor/source.mjs";
import { editProperties, frontMatterOf, put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { SHADOW_IDS_FILE, createDocumentStates } from "../../src/server/document-states.mjs";
import { writeAtomic } from "../../src/shared/files.mjs";
import { removeUnit } from "./page-harness.mjs";
import { lastScansHeld, scan, withScans } from "../../src/editor/source/blocks.mjs";
import { MARKDOWN_REFS, withRefs } from "../../src/shared/document-refs.mjs";

// A local folder's Markdown edited through the edit service (stage P2a-1; docs/folders.md "Editing", docs/editor.md "Formats"): the page's commits (the real page, src/editor/page/commit.mjs
// in jsdom, as tests/unit/commit.mjs does) sent to the folder's edit service (its runtime's: editor/formats.mjs
// markdownFormat and the folder's store), which commits on the view and puts the result into the .md. A word typed
// changes the file in that paragraph alone; what Markdown cannot say exactly is refused, nothing written, a conflict of
// its own (`markdown`); the shadow ids are kept before the file is written; the versions are the .md's own text; a revert
// is refused; spaces the page writes that Markdown keeps none of are no change; a CRLF file with a BOM keeps both; the
// commit route checks the page's token; and the folder holds nothing but the edited files changed.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-edit-")));
const root = path.join(temporary, "notes");
const state = path.join(temporary, "state");
const BOM = String.fromCharCode(0xfeff);
const PLAN = "# 计划\n\n第一段，原来的字。\n\n第二段有 *强调* 和 `code`。\n\n- 项一\n- 项二\n";
await fs.mkdir(path.join(root, "sub"), { recursive: true });
await fs.writeFile(path.join(root, "plan.md"), PLAN);
await fs.writeFile(path.join(root, "sub", "crlf.md"), `${BOM}# Title\r\n\r\nFirst line\r\nsecond line\r\n\r\nLast words.\r\n`);
await fs.writeFile(path.join(root, "keep.md"), "Nobody edits this.\n");

async function fingerprint(folder) {
  const found = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { found[`${path.relative(folder, full)}/`] = "dir"; await walk(full); }
      else found[path.relative(folder, full)] = createHash("sha256").update(await fs.readFile(full)).digest("hex");
    }
  };
  await walk(folder);
  return found;
}
const before = await fingerprint(root);

const TOKEN = "a".repeat(32);
const runtime = createFolderRuntime({ id: "fp-abc123", root, state, watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
await runtime.ready;
const edits = runtime.edits();
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative).id;
const planId = idOf("plan.md");
const crlfId = idOf("sub/crlf.md");

// A page opened on document `slug` as the edit service serves it (its text, its version kept as a commit's opening),
// editing, with its commits; `commit()` builds one, has the service apply it, takes in the answer. `tests`: its page's tests of
// its references (the edit map's `rule`, as editor.mjs setRefs; none, the old layout's), around each of its page's steps alone.
async function opened(slug, service = edits, { tests = null } = {}) {
  const onPage = (run) => withRefs(tests, run);
  const report = await service.read(slug);
  const { html, map } = onPage(() => instrument(report.text));
  map.profile = "markdown"; // as the service's preview says of a Markdown document's page
  service.opened(report.text);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  onPage(() => {
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  });
  let layout = captureLayout(document, map);
  const page = { document, known: report.version };
  page.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  page.commit = async () => {
    const built = onPage(() => page.commits.build());
    if (!built) return null;
    const [status, receipt] = await service.handleCommit({ slug, opening: map.version, known: page.known, ...built.request }, Date.now() + 10000);
    assert.equal(status, 200, JSON.stringify(receipt));
    page.known = receipt.version;
    onPage(() => page.commits.apply(built.pending, receipt));
    return receipt;
  };
  page.host = (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  page.type = (words, html) => {
    page.host(words).innerHTML = html;
  };
  return page;
}
const file = (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8");
const bytes = (relative) => fs.readFile(path.join(root, ...relative.split("/")));

// ---------- a word typed: the file changes in that paragraph alone ----------
const plan = await opened(planId);
plan.type("原来的字", "第一段，改过的字。");
let receipt = await plan.commit();
assert.deepEqual([receipt.ok, receipt.wrote, receipt.texts.map((entry) => entry.status)], [true, true, ["applied"]]);
assert.equal(await file("plan.md"), PLAN.replace("原来的字", "改过的字"), "the .md changed in that paragraph's words alone");
assert.equal(receipt.version, (await edits.read(planId)).version, "the answer's version is the one the file's pages are told");

// The versions kept are the .md's own text, each a .md file: as it was before the write, as the commit left it.
await edits.drain();
// What Gallery keeps of it is by its file id (the DocumentStateStore: documents/<file id>/, stage 1b).
const kinds = createDocumentStates().for(planId);
const history = kinds.history;
const kept = (await fs.readdir(history)).filter((name) => !name.endsWith(".json") && name !== "summaries.json");
assert.ok(kept.length >= 2 && kept.every((name) => name.endsWith(".md")), `versions as .md files: ${kept}`);
assert.deepEqual(await Promise.all(kept.sort().map((name) => fs.readFile(path.join(history, name), "utf8"))), [PLAN, PLAN.replace("原来的字", "改过的字")], "the file's own text, before and after");
const [, listed] = await edits.historyAction({ slug: planId, action: "versions", all: true });
assert.equal(listed.versions.length, 2);
assert.equal(listed.versions[0].counts.changed, 1, "what a version changed, worked out on the views (one paragraph)");

// The shadow ids: kept for the new text before the file was written, the page's ids for it.
const table = JSON.parse(await fs.readFile(path.join(kinds.ids, SHADOW_IDS_FILE), "utf8"));
const written = await file("plan.md");
const entry = table.versions.find((each) => each.hash === hashOf(written));
assert.ok(entry, "the new text's ids kept in documents/<file id>/ids/versions.json");
const pageIds = [...plan.document.querySelectorAll("[data-block-id]")].map((node) => node.getAttribute("data-block-id"));
assert.ok(pageIds.length > 0 && pageIds.every((id) => entry.ids.includes(id)), "the ids the page knows its blocks by");
const shown = await edits.read(planId);
assert.ok(pageIds.every((id) => shown.text.includes(`data-block-id="${id}"`)), "and the view of the new file carries them");
assert.notDeepEqual(view(written, { doc: planId, name: "plan.md" }).ids, entry.ids, "where the table had none, the ids would be others (the text's hash seeds them)");

// ---------- the spaces the page writes that Markdown keeps none of: no change, no conflict after ----------
plan.type("改过的字", "第一段，改过的字。 ");
receipt = await plan.commit();
assert.deepEqual([receipt.wrote, receipt.texts.map((entry) => entry.status)], [false, ["applied"]], "a space at the paragraph's end: nothing written, the page's words stand");
assert.equal(await file("plan.md"), PLAN.replace("原来的字", "改过的字"));
assert.equal(receipt.version, (await edits.read(planId)).version, "the text its pages see of the file is the page's, the space and all");
plan.type("改过的字", "第一段，改过的字。 再加几个字");
receipt = await plan.commit();
assert.deepEqual([receipt.wrote, receipt.texts.map((entry) => entry.status)], [true, ["applied"]], "the next words go on from there, no merge, no conflict");
assert.equal(await file("plan.md"), PLAN.replace("原来的字。", "改过的字。 再加几个字"));

// ---------- what Markdown cannot say exactly: refused, nothing written, a conflict of its own ----------
const now = await bytes("plan.md");
const mtime = (await fs.stat(path.join(root, "plan.md"))).mtimeMs;
plan.type("第二段", "第二段有 <em>强调</em> 和 <code>co`de</code>。");
receipt = await plan.commit();
assert.equal(receipt.wrote, false, "nothing written");
assert.deepEqual(receipt.texts.map(({ status, reason }) => [status, reason]), [["conflict", "markdown"]], "the block a conflict of its own: Markdown cannot say it");
assert.deepEqual(await bytes("plan.md"), now, "the file byte for byte as it was");
assert.equal((await fs.stat(path.join(root, "plan.md"))).mtimeMs, mtime, "not even written again");

// ---------- the reader's own writes: nothing under review, 撤回 has nothing to write (stage P3b) ----------
const [readStatus, review] = await edits.changesAction({ slug: planId, action: "read" });
assert.deepEqual([readStatus, review.pending], [200, false], "nothing under review");
const [revertStatus, reverted] = await edits.changesAction({ slug: planId, action: "revert", stamp: null });
assert.deepEqual([revertStatus, reverted.none], [200, true], "a revert with nothing under review writes nothing");
assert.equal(await file("plan.md"), PLAN.replace("原来的字。", "改过的字。 再加几个字"), "and the .md untouched");
assert.equal((await edits.handIn(planId)).reason, "format", "no hand-in");
assert.equal((await edits.renameReport(planId, "新名字")).reason, "format", "no rename through the document's title here");

// ---------- a CRLF file with a BOM: both kept ----------
const crlf = await opened(crlfId);
crlf.type("Last words", "Last words, and more.");
receipt = await crlf.commit();
assert.equal(receipt.wrote, true);
assert.equal(await file("sub/crlf.md"), `${BOM}# Title\r\n\r\nFirst line\r\nsecond line\r\n\r\nLast words, and more.\r\n`, "its BOM and line endings as they were");

// ---------- the commit route: the folder's, through the edit service's checks ----------
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const page = await (await fetch(`${origin}/generated/${crlfId}.html`)).text();
const map = JSON.parse(/<script type="application\/json" id="doc-edit-map"[^>]*>([\s\S]*?)<\/script>/.exec(page)[1]);
assert.deepEqual([map.profile, map.token], ["markdown", TOKEN], "the editor's page, its map the Markdown profile and the server's token");
const routed = await opened(crlfId);
routed.type("First line", "First line again second line");
const built = routed.commits.build();
const post = (headers) => fetch(`${origin}/__gallery/edit/commit`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...headers }, body: JSON.stringify({ slug: crlfId, opening: map.version, ...built.request }) });
assert.equal((await post({ "X-Gallery-Token": "b".repeat(32) })).status, 403, "another token refused");
const answered = await (await post({ "X-Gallery-Token": TOKEN })).json();
assert.equal(answered.ok, true, JSON.stringify(answered));
assert.equal(await file("sub/crlf.md"), `${BOM}# Title\r\n\r\nFirst line\r\nagain second line\r\n\r\nLast words, and more.\r\n`, "the words typed after a soft line break (a space on the page) written after its line ending, which stays");
assert.equal((await fetch(`${origin}/__gallery/folder/tree?dir=`, { method: "POST" })).status, 405, "the rest reads only");
server.close();

// ---------- the folder: only the edited files changed, no file added ----------
const after = await fingerprint(root);
assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort(), "no file added to the folder (temp files in Gallery's state folder)");
assert.deepEqual(Object.keys(after).filter((name) => after[name] !== before[name]).sort(), ["plan.md", path.join("sub", "crlf.md")].sort(), "only the edited .md files changed");

await runtime.close();

// An edit engine of one Markdown document `name` holding `text`, in a folder of its own and a mount of its own in the process's
// DocumentService (the way a folder's runtime makes its engine: a mount's engine), its writes listed in `writes`
// (["ids" | "file", where]), its format's put `putOf(real)` (the format's own by default); `hook(where)` awaited before each
// of them (someone else's write landing between a commit's read of the file and its write), `after(where, done)` right after
// each (the file in place, before the write is answered: someone else's write, a read, a failure of what follows).
async function single(name, text, { putOf = (real) => real, settings = {}, hook = null, after = null, tests = null } = {}) {
  const folder = path.join(temporary, name);
  await fs.mkdir(folder, { recursive: true });
  const target = path.join(folder, "a.md");
  await fs.writeFile(target, text);
  const writes = [];
  const record = (where) => async (to, written, options) => {
    writes.push([where, path.relative(temporary, to)]);
    await hook?.(where);
    const done = await writeAtomic(to, written, options);
    await after?.(where, done);
    return done;
  };
  const format = markdownFormat({
    adapter: { view, put: putOf(put), normalForm, properties: editProperties },
    optionsOf: (slug) => (slug === "doc-aaaaaaaa" ? { doc: slug, name: "a.md" } : null),
    idsDirectory: path.join(temporary, `${name}-state`, "ids"),
    write: record("ids"),
  });
  const store = {
    valid: (slug) => slug === "doc-aaaaaaaa",
    fileOf: (slug) => (slug === "doc-aaaaaaaa" ? target : null),
    idOf: (to) => (path.resolve(to) === path.resolve(target) ? "doc-aaaaaaaa" : null),
    isSource: (to) => path.resolve(to) === path.resolve(target),
    bornOf: async () => 0,
    read: (to) => fs.readFile(to, "utf8").catch(() => null),
    write: record("file"),
    folderOf: () => path.join(temporary, `${name}-state`),
  };
  const mount = sharedDocumentService().mount({
    id: `single-${name}`,
    kind: "folder",
    placeOf: (slug) => (store.valid(slug) ? makePlace({ fileId: slug, folderId: null, sourcePath: store.fileOf(slug), baseDir: folder, resourceRoot: folder, locationRevision: createHash("sha256").update(target).digest("hex").slice(0, 16) }) : null),
    allowed: (file) => store.isSource(file),
    writeText: (to, written, options) => store.write(to, written, options),
    formatOf: () => "markdown",
    grant: () => folder,
  });
  const service = mount.engine({ token: TOKEN, stateDirectory: path.join(temporary, `${name}-state`), format, store, ...settings });
  return { service, writes, target, page: await opened("doc-aaaaaaaa", service, { tests }) };
}

// ---------- the order of the writes: the shadow ids before the file ----------
{
  const { service, writes, target, page: one } = await single("order", "One paragraph.\n");
  assert.deepEqual(writes, [["ids", path.join("order-state", "ids", "doc-aaaaaaaa.json")]], "the file read as its page opened: its ids kept, the version the next one is matched to (P3a)");
  writes.length = 0;
  one.type("One paragraph", "One paragraph, typed.");
  const answer = await one.commit();
  assert.equal(answer.wrote, true);
  assert.deepEqual(writes, [["ids", path.join("order-state", "ids", "doc-aaaaaaaa.json")], ["file", path.join("order", "a.md")]], "the ids kept first, then the file");
  assert.equal(await fs.readFile(target, "utf8"), "One paragraph, typed.\n");
  await service.drain();
}

// ---------- a refusal naming one block of several: the commit again without it, that block the conflict ----------
{
  const calls = [];
  const { service, target, page: two } = await single("refused", "First paragraph.\n\nSecond paragraph.\n", {
    // The format's put refusing the first paragraph once (whatever put itself would say of it), as put.mjs names a block.
    putOf: (real) => (current, before, result, options) => {
      calls.push(result);
      if (calls.length > 1) return real(current, before, result, options);
      const first = before.units.findIndex((unit) => unit.type === "paragraph");
      return { refused: [{ block: 1, unit: before.ids[first], reason: "verify" }] };
    },
  });
  two.type("First paragraph", "First paragraph, mine.");
  two.type("Second paragraph", "Second paragraph, mine.");
  const answer = await two.commit();
  assert.equal(answer.wrote, true);
  assert.deepEqual(answer.texts.map(({ status, reason }) => [status, reason ?? null]), [["applied", null], ["conflict", "markdown"]], "the other block written, the refused one a conflict of its own");
  assert.equal(await fs.readFile(target, "utf8"), "First paragraph.\n\nSecond paragraph, mine.\n", "the first paragraph as it was");
  assert.equal(calls.length, 2, "put asked again of the commit without it");
  assert.ok(!calls[1].includes("First paragraph, mine."), "the second commit without the refused block's change");
  await service.drain();
}

// ---------- a refusal naming no unit: nothing of the commit, every block of it a conflict ----------
{
  const { service, target, page: whole } = await single("whole", "Only paragraph.\n", { putOf: () => () => ({ refused: [{ block: null, unit: null, reason: "structure" }] }) });
  whole.type("Only paragraph", "Only paragraph, mine.");
  const answer = await whole.commit();
  assert.deepEqual([answer.wrote, answer.texts.map(({ status, reason }) => [status, reason])], [false, [["conflict", "markdown"]]]);
  assert.equal(await fs.readFile(target, "utf8"), "Only paragraph.\n");
  await service.drain();
}

// ---------- P3a: written outside, the shadow ids matched again: the page's commits by its old ids go on ----------
const THREE = "Alpha paragraph here, with a few words.\n\nBeta paragraph here, with a few more words in it.\n\nGamma paragraph here, the last one.\n";
{
  // Another paragraph written outside: the page's change, named by the ids it opened with, written as ever.
  const { service, target, page } = await single("outside", THREE);
  await fs.writeFile(target, THREE.replace("Beta paragraph here", "Beta paragraph, changed outside,"));
  page.type("Gamma paragraph", "Gamma paragraph here, the last one, mine.");
  const answer = await page.commit();
  assert.deepEqual(answer.texts.map(({ status }) => status), ["applied"], "applied, no card: its block found by its id");
  assert.equal(await fs.readFile(target, "utf8"), THREE.replace("Beta paragraph here", "Beta paragraph, changed outside,").replace("the last one.", "the last one, mine."), "both changes in the file");
  const shown = await service.read("doc-aaaaaaaa");
  const ids = [...page.document.querySelectorAll("[data-block-id]")].map((node) => node.getAttribute("data-block-id"));
  assert.ok(ids.length === 3 && ids.every((id) => shown.text.includes(`data-block-id="${id}"`)), "the file's view keeps every id the page opened with");
  // The same paragraph changed outside while the page's change waits: the same place on both sides, a conflict of
  // both changing it (`changed`), not a block taken for gone.
  await fs.writeFile(target, (await fs.readFile(target, "utf8")).replace("Alpha paragraph here, with a few words.", "Alpha paragraph here, with a few words, theirs."));
  page.type("Alpha paragraph", "Alpha paragraph here, with a few words, mine.");
  const both = await page.commit();
  assert.deepEqual(both.texts.map(({ status, reason }) => [status, reason]), [["conflict", "changed"]], "a conflict of the same words changed on both sides");
  assert.ok((await fs.readFile(target, "utf8")).includes("words, theirs."), "the file keeps the outside words");
  await service.drain();
}
{
  // An old copy written over the reader's saved words (an Agent writing the whole file from what it read before): the
  // revert check lists the text put back (恢复我的 / 用文件里的); and a block the reader made, gone with it, put back (never
  // `seen`: Markdown's ids say nothing of what the writer saw); a write keeping them lists nothing.
  const { service, target, page } = await single("old-copy", THREE);
  page.type("Alpha paragraph", "Alpha paragraph here, with a few words, the reader's.");
  const made = newHost(page.document, "paragraph");
  made.textContent = "A paragraph the reader made.";
  page.host("Gamma paragraph").after(made);
  const answer = await page.commit();
  assert.equal(answer.wrote, true);
  const saved = await fs.readFile(target, "utf8");
  assert.ok(saved.includes("the reader's.") && saved.includes("A paragraph the reader made."), "the reader's words and block saved");
  const ask = async () => {
    const [status, body] = await service.handleReverted({ slug: "doc-aaaaaaaa", opening: null, texts: page.commits.committed(), units: page.commits.placedUnits(), pageIds: page.commits.pageIds(), taken: page.commits.takenOut() }, Date.now() + 5000);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  // The old copy, exactly the text before the commit.
  await fs.writeFile(target, THREE);
  let check = await ask();
  assert.equal(check.reverted.length, 1, "the reader's text put back as it was: listed");
  assert.deepEqual(check.units.map((entry) => [Boolean(entry.gone), Boolean(entry.seen)]), [[true, false]], "the block the reader made gone: listed, never taken for one the writer saw");
  // The old copy with a change of the writer's own elsewhere (a text never seen: matched to the version before).
  await fs.writeFile(target, THREE.replace("Beta paragraph here", "Beta paragraph, the Agent's"));
  check = await ask();
  assert.equal(check.reverted.length, 1, "listed still");
  assert.equal(check.units.filter((entry) => entry.gone && !entry.seen).length, 1);
  // A write that kept the reader's words and block: nothing listed.
  await fs.writeFile(target, saved.replace("Beta paragraph here", "Beta paragraph, the Agent's"));
  check = await ask();
  assert.deepEqual([check.reverted.length, check.units.length], [0, 0], "the reader's words and block kept: nothing listed");
  await service.drain();
  // Words the page committed with a space at their start (typed after one: the page keeps it, Markdown none), put back
  // by an old copy, which holds them without it: found put back all the same (the format's `alikeWords`).
  await fs.writeFile(target, saved);
  const spaced = newHost(page.document, "paragraph");
  spaced.textContent = " typed after a space";
  page.host("Beta paragraph").after(spaced);
  await page.commit();
  const first = await fs.readFile(target, "utf8");
  assert.ok(first.includes("\n\ntyped after a space\n"), "the space at its start not in the file");
  spaced.textContent = " typed after a space, and more";
  await page.commit();
  await fs.writeFile(target, first);
  check = await ask();
  assert.ok(check.reverted.some((entry) => entry.theirs === "typed after a space"), `the words put back found though the page wrote them with a space: ${JSON.stringify(check.reverted)}`);
  // `externalSeesIds`: one of the ids the commit that made a block gave a unit of the file, there now, says the writer saw
  // it (HTML: no card); a format whose ids are the server's alone (false) says nothing by it.
  const entry = { key: 1, id: "zzzzzzzz", parent: null, given: [page.commits.pageIds()[0]], between: [null, null] };
  const shown = (await service.read("doc-aaaaaaaa")).text;
  assert.equal(revertedUnits({ current: shown, units: [entry] })[0].seen, true, "seen where the writer sees the ids");
  assert.equal(revertedUnits({ current: shown, units: [entry], externalSeesIds: false })[0].seen, undefined, "not where it does not");
}
{
  // A run of one alignment emptied outside (its one paragraph deleted, its two tags left), then the paragraph the reader made
  // beside it deleted outside, the page taking neither write in (held by a card: the Markdown fuzz's seed 6 of 0.5.2,
  // 052-md-align-loss). The tags the first left are two HTML blocks of the file's view, which the page does not show; asked
  // with the version it last knew (`knew`: the first write's, its check's answer), they stood beside the reader's paragraph
  // before the second write took it out: the paragraph put back, a card, not taken for one the writer replaced.
  const ALIGNED = "# Plan\n\n## Heading\n\n<div align=\"center\">\n\nCentred paragraph here.\n\n</div>\n\nLast paragraph here.\n";
  const { service, target, page } = await single("align-emptied", ALIGNED);
  const made = newHost(page.document, "paragraph");
  made.textContent = "A paragraph the reader made.";
  page.host("Heading").after(made);
  assert.equal((await page.commit()).wrote, true);
  const saved = await fs.readFile(target, "utf8");
  assert.equal(saved, ALIGNED.replace("## Heading\n\n", "## Heading\n\nA paragraph the reader made.\n\n"), "the reader's paragraph saved");
  const madeId = page.commits.placedUnits()[0]?.id;
  const ask = async (knew = null) => {
    const [status, body] = await service.handleReverted({ slug: "doc-aaaaaaaa", opening: null, ...(knew ? { knew } : {}), texts: page.commits.committed(), units: page.commits.placedUnits(), pageIds: page.commits.pageIds(), taken: page.commits.takenOut() }, Date.now() + 5000);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  await fs.writeFile(target, saved.replace("Centred paragraph here.\n\n", ""));
  const first = await ask(page.known);
  assert.deepEqual([first.units, first.replaced], [[], []], "the run emptied: nothing of the reader's taken out");
  const tags = (await service.read("doc-aaaaaaaa")).text.match(/data-md-kind="html"/g) ?? [];
  assert.equal(tags.length, 2, "the run's two tags read as two HTML blocks, new to the page");
  await fs.writeFile(target, saved.replace("Centred paragraph here.\n\n", "").replace("A paragraph the reader made.\n\n", ""));
  const second = await ask(first.version);
  assert.deepEqual([second.units.map((entry) => [entry.gone, entry.seen]), second.replaced], [[[true, undefined]], []], "the reader's paragraph deleted, the tags beside it before: put back, a card");
  assert.deepEqual((await ask()).replaced, [madeId], "not told the version it last knew (a page of before): taken for the writer's replacement, as before");
  await fs.writeFile(target, saved.replace("Centred paragraph here.\n\n", "").replace("A paragraph the reader made.", "<p align=\"center\"><img src=\"shot.png\"></p>"));
  assert.deepEqual((await ask(first.version)).replaced, [madeId], "a picture that write put in its place: the writer's replacement still");
  // Each unit with its own version (the page's `keptWith`, autosave.mjs: the newest a check answered about that held it), as the
  // page asks since 052-md-align-loss's review: the paragraph deleted again, then a write of nothing of the reader's after its
  // card came. Asked with the version of that card's check (the page's `seen` then, the paragraph not in it): its place the
  // page's, the tags taken for its replacement, the card withdrawn; asked with its own, the version that held it: a card still.
  const own = async (version) => {
    const [status, body] = await service.handleReverted({ slug: "doc-aaaaaaaa", opening: null, texts: page.commits.committed(), units: page.commits.placedUnits().map((entry) => ({ ...entry, knew: version })), pageIds: page.commits.pageIds(), taken: page.commits.takenOut() }, Date.now() + 5000);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  const without = saved.replace("Centred paragraph here.\n\n", "").replace("A paragraph the reader made.\n\n", "");
  await fs.writeFile(target, without);
  const carded = await own(first.version);
  assert.deepEqual([carded.units.map((entry) => entry.gone), carded.replaced], [[true], []], "its own version: a card");
  await fs.writeFile(target, `${without}\nAnother paragraph at the end.\n`);
  assert.deepEqual((await own(carded.version)).replaced, [madeId], "after the card, the version without it: taken for replaced, the card withdrawn (the branch as it came)");
  const kept = await own(first.version);
  assert.deepEqual([kept.units.map((entry) => entry.gone), kept.replaced], [[true], []], "after the card, its own version: the card stays");
  await service.drain();
}
{
  // The reader's table cell saved, then its whole row deleted by someone else writing from a fresh read (it saw the reader's
  // words), another row's cell holding the cell's words of before: the writer's choice, nothing listed (the second review of
  // md-fuzz-10, 2026-12-17: a card 改回去了, and its 恢复我的 wrote the reader's words in that other row). A copy from before,
  // the row back as it was: listed.
  const TABLE = "开头。\n\n| 名字 | 状态 |\n| --- | --- |\n| 甲 | 完成 |\n| 乙 | 待定 |\n| 丙 | 待定 |\n\n结尾。\n";
  const { service, target, page } = await single("row-deleted", TABLE);
  page.type("待定", "已定"); // 乙's, the first
  assert.equal((await page.commit()).wrote, true);
  const saved = await fs.readFile(target, "utf8");
  assert.ok(saved.includes("| 乙 | 已定 |\n| 丙 | 待定 |"), saved);
  const ask = async () => {
    const [status, body] = await service.handleReverted({ slug: "doc-aaaaaaaa", opening: null, texts: page.commits.committed(), units: page.commits.placedUnits(), pageIds: page.commits.pageIds(), taken: page.commits.takenOut() }, Date.now() + 5000);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  await fs.writeFile(target, saved.replace("| 乙 | 已定 |\n", ""));
  assert.deepEqual((await ask()).reverted, [], "the reader's row deleted from a fresh read, 丙's cell of its words of before: nothing listed");
  await fs.writeFile(target, TABLE);
  assert.deepEqual((await ask()).reverted.map(({ theirs }) => theirs), ["待定"], "a copy from before, the row as it was: listed");
  await service.drain();
}
{
  // A cell holding a picture of a folder of its own (pics/, not assets/: a Markdown document's cell picture, 052-md-table-cells,
  // its page told the document's tests): the reader's words in it saved, then an old copy written over them: listed, as any
  // cell's are (the review of 052-md-table-cells: the revert check took the old layout's tests, under which that cell is no
  // block, and listed nothing, no card, the reader's words gone).
  const TABLE = "| 名字 | 图 |\n| --- | --- |\n| 甲 ![p](pics/p.png) | 乙 |\n";
  const { service, target, page } = await single("cell-picture-reverted", TABLE, { tests: MARKDOWN_REFS });
  const img = page.host("甲").querySelector("img");
  assert.equal(img?.getAttribute("data-ge-src"), "pics/p.png", "the cell's picture on the page");
  page.type("甲", `甲，读者的字 ${img.outerHTML}`);
  assert.equal((await page.commit()).wrote, true);
  assert.equal(await fs.readFile(target, "utf8"), TABLE.replace("甲 ", "甲，读者的字 "), "the reader's words saved beside the picture");
  await fs.writeFile(target, TABLE);
  const [status, check] = await service.handleReverted({ slug: "doc-aaaaaaaa", opening: null, texts: page.commits.committed(), units: page.commits.placedUnits(), pageIds: page.commits.pageIds(), taken: page.commits.takenOut() }, Date.now() + 5000);
  assert.equal(status, 200, JSON.stringify(check));
  assert.deepEqual(check.reverted.map(({ theirs }) => theirs), ['甲 <img src="pics/p.png" alt="p">'], "the old copy over the reader's words in that cell: listed");
  await service.drain();
}
{
  // Enter at a paragraph's end, the paragraph it leaves empty (Markdown holds none): nothing to commit, no card, the
  // file as it was; its words written once typed.
  const { service, target, page } = await single("empty", "First words.\n\nSecond words.\n");
  const host = page.host("First words");
  const range = page.document.createRange();
  range.setStart(host.firstChild, host.firstChild.data.length);
  splitBlock(host, range);
  assert.equal(page.document.querySelectorAll("p[data-ge-new]").length, 1, "a new empty paragraph on the page");
  assert.equal(await page.commit(), null, "nothing to commit: no card, nothing written");
  assert.equal(page.commits.counts().drafts, 0, "and no draft said");
  assert.equal(await fs.readFile(target, "utf8"), "First words.\n\nSecond words.\n");
  page.document.querySelector("p[data-ge-new]").textContent = "Typed after Enter.";
  const answer = await page.commit();
  assert.equal(answer.wrote, true, JSON.stringify(answer));
  assert.equal(await fs.readFile(target, "utf8"), "First words.\n\nTyped after Enter.\n\nSecond words.\n", "written once it has words");
  // One put in by itself (the "+" below a block): the same.
  const made = newHost(page.document, "paragraph");
  page.host("Second words").after(made);
  assert.equal(await page.commit(), null, "an empty paragraph put in: nothing to commit");
  await service.drain();
}
{
  // A paragraph of the file emptied (md-empty-para, 2026-12-13; main refused it, a card of 文档存不下): deleted from the
  // file, its lines and one blank line beside them, no card; the page keeps it, made there, nothing to commit while it is
  // empty; typed in, written where it stood. Someone else's write meanwhile keeps its rules: another paragraph changed,
  // both in the file; the same one changed, a card of both changing it, their words kept; the same one deleted, nothing
  // of the reader's to lose, no card.
  const TEXT = "One words.\n\nTwo words.\n\nThree words.\n";
  const emptied = async (name, outside) => {
    const { service, target, page } = await single(name, TEXT);
    if (outside !== null) await fs.writeFile(target, outside);
    const host = page.host("Two words");
    host.textContent = "";
    const answer = await page.commit();
    return { service, target, page, host, answer, file: () => fs.readFile(target, "utf8") };
  };
  {
    const { service, page, host, answer, file } = await emptied("emptied", null);
    assert.deepEqual([answer.wrote, answer.texts.map(({ status }) => status)], [true, ["applied"]], JSON.stringify(answer));
    assert.equal(await file(), "One words.\n\nThree words.\n", "deleted from the file, one blank line with it");
    assert.ok(host.isConnected && host.hasAttribute("data-ge-new"), "kept on the page, made there");
    assert.equal(await page.commit(), null, "nothing to commit while it is empty");
    host.textContent = "Typed again.";
    const typed = await page.commit();
    assert.equal(typed.wrote, true, JSON.stringify(typed));
    assert.equal(await file(), "One words.\n\nTyped again.\n\nThree words.\n", "typed in: written where it stood");
    await service.drain();
  }
  {
    const { service, answer, file } = await emptied("emptied-other", TEXT.replace("Three words.", "Three words, theirs."));
    assert.deepEqual(answer.texts.map(({ status }) => status), ["applied"], JSON.stringify(answer.texts));
    assert.equal(await file(), "One words.\n\nThree words, theirs.\n", "another paragraph changed outside: both in the file");
    await service.drain();
  }
  {
    const { service, answer, file } = await emptied("emptied-same", TEXT.replace("Two words.", "Two words, theirs."));
    assert.deepEqual(answer.texts.map(({ status, reason }) => [status, reason]), [["conflict", "changed"]], JSON.stringify(answer.texts));
    assert.equal(await file(), TEXT.replace("Two words.", "Two words, theirs."), "the same one changed outside: a card, their words kept");
    await service.drain();
  }
  {
    const { service, answer, file } = await emptied("emptied-gone", TEXT.replace("Two words.\n\n", ""));
    assert.ok(answer.texts.every(({ status }) => status !== "conflict"), JSON.stringify(answer.texts));
    assert.equal(await file(), "One words.\n\nThree words.\n", "the same one deleted outside: no card, the file as they left it");
    await service.drain();
  }
  // Emptied, saved, words of the reader's own typed there and saved, then an old copy of the file (an Agent writing back
  // what it read before) puts the paragraph back as it was: the reader's block listed by the revert check (a card), as
  // one made on the page and saved is. It is written under an id of its own, not the one of the paragraph it replaced
  // (the review of md-empty-para: under that one, the old copy's paragraph, matched to it, hid it, no card, the reader's
  // words gone); words put back as they were (undo) under that one, its bytes written again (put.mjs `removed`).
  for (const [label, text, words] of [
    ["a paragraph", TEXT, "Two words"],
    ["a quote's only paragraph", "One words.\n\n> Two words.\n\nThree words.\n", "Two words"],
    ["a task", "- [ ] One words.\n- [ ] Two words.\n- [ ] Three words.\n", "Two words"],
  ]) {
    const { service, target, page } = await single(`emptied-old-${label.replace(/\W+/g, "-")}`, text);
    const host = page.host(words);
    host.textContent = "";
    assert.equal((await page.commit()).wrote, true, `${label}: emptied, deleted`);
    host.textContent = "The reader's new words.";
    assert.equal((await page.commit()).wrote, true, `${label}: typed in, written`);
    const saved = await fs.readFile(target, "utf8");
    assert.ok(saved.includes("The reader's new words.") && !saved.includes("Two words"), `${label}: ${JSON.stringify(saved)}`);
    await fs.writeFile(target, text);
    const [status, check] = await service.handleReverted({ slug: "doc-aaaaaaaa", opening: null, texts: page.commits.committed(), units: page.commits.placedUnits(), pageIds: page.commits.pageIds(), taken: page.commits.takenOut() }, Date.now() + 5000);
    assert.equal(status, 200, JSON.stringify(check));
    assert.ok(check.reverted.length + check.units.filter((entry) => entry.gone && !entry.seen).length > 0, `${label}: the old copy over the reader's words listed: ${JSON.stringify(check)}`);
    await service.drain();
  }
  {
    // Undone: the words put back as they were, under the id they had: their bytes again, nothing listed of them.
    const md = "One words.\n\n*Two* words\nwrapped.\n\nThree words.\n";
    const { service, target, page } = await single("emptied-undone", md);
    const host = page.host("Two");
    const html = host.innerHTML;
    host.textContent = "";
    await page.commit();
    host.innerHTML = html;
    await page.commit();
    assert.equal(await fs.readFile(target, "utf8"), md, "undone: the bytes as they were");
    await service.drain();
  }
}
{
  // What a Markdown document's deletes keep for an undo (put.mjs `removed`): REMOVED_KEPT at most, REMOVED_FOR at most.
  let clock = 1000;
  const { service, page } = await single("removed", "One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.\n", { settings: { removedLimits: { kept: 2, for: 60000, now: () => clock } } });
  for (const words of ["One.", "Two.", "Three."]) {
    removeUnit(page.host(words).closest("[data-ge-unit]"));
    const answer = await page.commit();
    assert.equal(answer.wrote, true, JSON.stringify(answer));
  }
  assert.equal(service.removedHeld("doc-aaaaaaaa"), 2, "two kept (the last deleted, the last writes), the oldest gone");
  clock += 60001;
  page.type("Five", "Five, typed.");
  await page.commit();
  assert.equal(service.removedHeld("doc-aaaaaaaa"), 1, "none older than its time: the last writes alone (put.mjs keepWrite), of which this commit is one");
  await service.drain();
}

// ---------- a commit's write refused (written outside between its read and its write), applied again ----------
// Seed 5 of the --markdown fuzz: the reader splits a task item they saved words in,
// and someone else's write (a paragraph elsewhere taken out, the page not told yet) lands after the commit read the file and
// before it wrote it. The commit's first try kept the shadow ids of the text it would have written; that text was never
// the file's, so the commit applied again to the file now matches its units to the version written before, not to that
// one: the item the reader saved keeps its id, the item split off is made, and no block of theirs is taken for gone. Its
// words as typed (`r14x 段2…`) and as the fuzz types them (a space at their start, which the page keeps and the file none of:
// the file's view of their write no longer the one the service wrote, the item's words there are the page's all the same as
// Markdown holds words, commitEdits `alike`, no block someone else changed); and their write landing before the commit reads
// the file (`during` false: no write refused, the space alone).
for (const [name, typed, during] of [["refused-write", "r14x 段2 桃子和梨子，还有柠檬", true], ["refused-write-space", " r14x 段2 桃子和梨子，还有柠檬", true], ["outside-split-space", " r14x 段2 桃子和梨子，还有柠檬", false]]) {
  const LIST = "# 笔记\n\n- [ ] 段1 苹果和香蕉，还有橙子\n- [ ] 段2 桃子和梨子，还有柠檬\n- [x] 段3 西瓜和葡萄，还有桃子\n\n段6 西瓜和桃子，还有梨子。\n\n段7 柠檬和葡萄，还有西瓜。\n";
  const THEIRS = "段6 西瓜和桃子，还有梨子。\n\n"; // the paragraph someone else takes out
  let outside = null; // the text someone else writes as the next commit keeps its ids
  const at = path.join(temporary, name, "a.md");
  const { service, target, page } = await single(name, LIST, {
    hook: async (where) => {
      if (where !== "ids" || outside === null) return;
      const text = outside;
      outside = null;
      await fs.writeFile(at, text);
    },
  });
  const slug = "doc-aaaaaaaa";
  page.type("段2 桃子", typed);
  let answer = await page.commit();
  assert.equal(answer.wrote, true, JSON.stringify(answer));
  const saved = await fs.readFile(target, "utf8");
  assert.ok(saved.includes("- [ ] r14x 段2 桃子和梨子，还有柠檬\n"), saved);
  const item = page.host("r14x 段2");
  const itemId = item.closest("[data-block-id]").getAttribute("data-block-id");
  // Enter before "段2": the item split in two on the page.
  const range = page.document.createRange();
  range.setStart(item.firstChild, typed.indexOf("段2"));
  const split = splitBlock(item, range);
  assert.equal(split.textContent, "段2 桃子和梨子，还有柠檬");
  if (during) outside = saved.replace(THEIRS, "");
  else await fs.writeFile(target, saved.replace(THEIRS, ""));
  answer = await page.commit();
  assert.equal(outside, null, "the outside write landed in the commit");
  assert.deepEqual(answer.texts.map(({ status, reason }) => [status, reason ?? null]), [["applied", null]], `${name}: the split applied, no card: ${JSON.stringify(answer.texts)}`);
  const written = await fs.readFile(target, "utf8");
  assert.equal(written, saved.replace(THEIRS, "").replace("- [ ] r14x 段2", "- [ ] r14x\n- [ ] 段2"), `${name}: both, the item split and their paragraph gone`);
  const madeId = split.getAttribute("data-block-id");
  const shown = new JSDOM((await service.read(slug)).text).window.document;
  const idOfWords = (words) => [...shown.querySelectorAll("li[data-block-id]")].find((node) => node.textContent.trim() === words)?.getAttribute("data-block-id");
  assert.equal(idOfWords("r14x"), itemId, `${name}: the item the reader saved keeps its id`);
  assert.equal(idOfWords("段2 桃子和梨子，还有柠檬"), madeId, `${name}: the item split off the one the page made`);
  // The next commit by those ids: the reader's saved words stay in the file.
  split.textContent = "段2 桃子和梨子，还有柠檬 r15x";
  answer = await page.commit();
  assert.deepEqual(answer.texts.map(({ status }) => status), ["applied"], `${name}: ${JSON.stringify(answer.texts)}`);
  assert.ok((await fs.readFile(target, "utf8")).includes("- [ ] r14x\n- [ ] 段2 桃子和梨子，还有柠檬 r15x\n"), await fs.readFile(target, "utf8"));
  await service.drain();
}

// ---------- a commit's write in place: told made at once, whatever is read or fails around it (written-window) ----------
// Seed 6 of the --markdown fuzz (tests/probes/markdown-written-window.mjs):
// a paragraph the page made by Enter (`r14x`) written by commit A; someone else writes the file right after it (a word put
// in another line, `r14x` kept byte for byte), and the file is read as the file (a watcher's readTaken, a page's request,
// the activity record) before the service has finished with A's write. The format is told A made the moment the file is
// in place (editor/formats.mjs `written`, by the DocumentService's `landed`), so that the text someone else wrote is matched
// to A's: the page's next commit (`r15x` in that paragraph) is applied, no card saying it was deleted outside. The same with
// the file read just before A's write lands (`read-before`: the file as it was then, never the version after A's), with no
// read (`noread`), and with the steps after A's rename failing (`throws`: A in place, its ids A's all the same, the commit
// sent again making no second `r14x`).
for (const name of ["read-after", "read-before", "noread", "throws"]) {
  const NOTE = "# 随机笔记\n\n段10 香蕉和梨子，还有葡萄。 r13x\n\n段11 柠檬和西瓜，还有香蕉。\n\n- 段6 葡萄和桃子，还有柠檬\n- 段7 桃子和橙子，还有桃子\n";
  const slug = "doc-aaaaaaaa";
  let armed = false; // A's write the next of the file
  let service = null;
  const { service: made, target, page } = await single(`written-${name}`, NOTE, {
    hook: async (where) => {
      if (where === "file" && armed && name === "read-before") await service.read(slug);
    },
    after: async (where) => {
      if (where !== "file" || !armed) return;
      armed = false;
      if (name === "throws") throw Object.assign(new Error("what follows the rename failed"), { code: "EIO" });
      const now = await fs.readFile(target, "utf8");
      await fs.writeFile(target, now.replace("- 段6 葡萄和桃子，还有柠檬", "- 段6 葡萄和桃子，还有柠檬 e2y"));
      if (name === "read-after") await service.read(slug);
    },
  });
  service = made;
  // Enter at the end of 段10's paragraph, r14x typed in the new one: commit A.
  const ten = page.host("段10");
  const range = page.document.createRange();
  range.setStart(ten.firstChild, ten.firstChild.data.length);
  const paragraph = splitBlock(ten, range);
  paragraph.textContent = "r14x";
  armed = true;
  if (name === "throws") {
    // Its answer an error; the page sends it again as it is (autosave.mjs `parked`): its paragraph found made, once.
    const built = page.commits.build();
    const body = { slug, opening: page.known, known: page.known, ...built.request };
    await assert.rejects(service.handleCommit(body, Date.now() + 10000), /what follows the rename failed/, "the commit's answer an error");
    assert.ok((await fs.readFile(target, "utf8")).includes("\n\nr14x\n\n"), "A in place all the same");
    const [status, again] = await service.handleCommit(body, Date.now() + 10000);
    assert.equal(status, 200, JSON.stringify(again));
    assert.deepEqual(again.texts.concat(again.units).map(({ status: each }) => each).filter((each) => each !== "applied"), [], `sent again: ${JSON.stringify(again.texts)}`);
    page.known = again.version;
    page.commits.apply(built.pending, again);
  } else {
    const first = await page.commit();
    assert.equal(first.wrote, true, `${name}: ${JSON.stringify(first)}`);
  }
  assert.equal(armed, false, `${name}: the write landed in the window`);
  const madeId = paragraph.getAttribute("data-block-id");
  const shown = new JSDOM((await service.read(slug)).text).window.document;
  const idOf = (words) => [...shown.querySelectorAll("[data-block-id]")].find((node) => node.textContent.trim() === words)?.getAttribute("data-block-id") ?? null;
  if (name !== "throws") assert.equal(idOf("r14x"), madeId, `${name}: r14x's id in the file's view the one A gave it`);
  // r15x typed in it, committed until nothing is left.
  paragraph.textContent = "r14x r15x";
  for (let round = 0, answer; round < 3 && (answer = await page.commit()); round++) {
    assert.deepEqual(answer.texts.concat(answer.units).map(({ status, reason }) => [status, reason ?? null]).filter(([status]) => status !== "applied"), [], `${name}: applied, no card: ${JSON.stringify(answer.texts)}`);
  }
  assert.equal(page.commits.build(), null, `${name}: nothing left to commit`);
  const end = await fs.readFile(target, "utf8");
  assert.equal(end.split("r14x").length - 1, 1, `${name}: r14x written once: ${JSON.stringify(end)}`);
  assert.ok(end.includes("\n\nr14x r15x\n\n"), `${name}: ${JSON.stringify(end)}`);
  if (name !== "throws") assert.ok(end.includes("还有柠檬 e2y"), `${name}: their word kept`);
  await service.drain();
}

// ---------- a held file's read: the text last taken shown, never settled the newest (written-window review) ----------
// Commit A writes `r14x` (the paragraph made by Enter); someone else then writes the file whole the way fs.writeFile does,
// emptied first (a Markdown file emptied is half written: settle holds it), and a page's read comes in that moment
// (readTaken with wait 0: a page's load, the review's read, the keep route's). It is given the text the preview last took
// (settle's `last`, the file before A: the service's own write takes nothing), whose view is no read of the file: the
// newest stays A's, so the file written back (A's paragraph kept, a word put in another line) is matched to A's, `r14x`
// keeps the id A gave it, and the page's next commit (`r15x` in it) is applied, no card saying it was deleted outside.
{
  const NOTE = "# 随机笔记\n\n段10 香蕉和梨子，还有葡萄。 r13x\n\n段11 柠檬和西瓜，还有香蕉。\n\n- 段6 葡萄和桃子，还有柠檬\n- 段7 桃子和橙子，还有桃子\n";
  const slug = "doc-aaaaaaaa";
  const { service, target, page } = await single("written-taken", NOTE);
  const ten = page.host("段10");
  const range = page.document.createRange();
  range.setStart(ten.firstChild, ten.firstChild.data.length);
  const paragraph = splitBlock(ten, range);
  paragraph.textContent = "r14x";
  const first = await page.commit();
  assert.equal(first.wrote, true, JSON.stringify(first));
  const madeId = paragraph.getAttribute("data-block-id");
  const now = await fs.readFile(target, "utf8");
  await fs.writeFile(target, "");
  const during = await service.readTaken(slug, { wait: 0 });
  assert.equal(during?.held, true, "the emptied file held");
  assert.ok(!during.text.includes("r14x"), "the text last taken shown: the file before A (the service's own write takes nothing)");
  await fs.writeFile(target, now.replace("- 段6 葡萄和桃子，还有柠檬", "- 段6 葡萄和桃子，还有柠檬 e2y"));
  const shown = new JSDOM((await service.read(slug)).text).window.document;
  const idOf = (words) => [...shown.querySelectorAll("[data-block-id]")].find((node) => node.textContent.trim() === words)?.getAttribute("data-block-id") ?? null;
  assert.equal(idOf("r14x"), madeId, "r14x's id in the file's view the one A gave it");
  paragraph.textContent = "r14x r15x";
  for (let round = 0, answer; round < 3 && (answer = await page.commit()); round++) {
    assert.deepEqual(answer.texts.concat(answer.units).map(({ status, reason }) => [status, reason ?? null]).filter(([status]) => status !== "applied"), [], `applied, no card: ${JSON.stringify(answer.texts)}`);
  }
  assert.equal(page.commits.build(), null, "nothing left to commit");
  const end = await fs.readFile(target, "utf8");
  assert.equal(end.split("r14x").length - 1, 1, `r14x written once: ${JSON.stringify(end)}`);
  assert.ok(end.includes("\n\nr14x r15x\n\n") && end.includes("还有柠檬 e2y"), JSON.stringify(end));
  await service.drain();
}

// ---------- someone else's spaces in a block the reader types in: theirs kept, never taken for what Markdown drops ----------
// (commitEdits `alike` given the block's kind, held-rematch review.) A code block's spaces are words: someone else indents its
// first line, or puts spaces at the end of its last, while the reader types in it. And a non-breaking space someone else puts
// in a paragraph: the page writes none, so the file's is no space the page wrote. Each a change of theirs the commit keeps
// (merged, or a card): the page's words never written over it.
{
  const CODE = "# 笔记\n\n```py\nx = 1\ny = 2\n```\n\n段7 柠檬和葡萄，还有西瓜。\n";
  const NB = String.fromCharCode(0xa0);
  for (const [name, text, theirs, typed, kept] of [
    ["code-indent", CODE, CODE.replace("```py\nx = 1", "```py\n    x = 1"), (host) => { host.textContent = "x = 1\ny = 2\nz = 3"; }, ["```py\n    x = 1\n", "z = 3\n"]],
    ["code-trailing", CODE, CODE.replace("y = 2\n```", "y = 2   \n```"), (host) => { host.textContent = "z = 0\nx = 1\ny = 2"; }, ["y = 2   \n```", "z = 0\n"]],
    ["nbsp", "# 笔记\n\n段6 西瓜和桃子 还有梨子。\n\n段7 柠檬和葡萄，还有西瓜。\n", null, (host) => { host.firstChild.data = `${host.firstChild.data} r15x`; }, [`西瓜和桃子${NB}还有梨子`, "r15x"]],
  ]) {
    const { service, target, page } = await single(name, text);
    const host = page.host(name === "nbsp" ? "段6" : "x = 1");
    await fs.writeFile(target, theirs ?? text.replace("西瓜和桃子 还有", `西瓜和桃子${NB}还有`));
    typed(host);
    const answer = await page.commit();
    const [status] = answer.texts.map((entry) => entry.status);
    assert.ok(status === "merged" || status === "conflict", `${name}: their change seen, not written over: ${JSON.stringify(answer.texts)}`);
    const written = await fs.readFile(target, "utf8");
    for (const words of status === "merged" ? kept : kept.slice(0, 1)) assert.ok(written.includes(words), `${name}: ${JSON.stringify(words)} in ${JSON.stringify(written)}`);
    await service.drain();
  }
}

// ---------- P3b: someone else's write under review (docs/folders.md "The review") ----------
{
  const { service, target, page } = await single("review", THREE);
  const slug = "doc-aaaaaaaa";
  const read = async () => (await service.changesAction({ slug, action: "read" }))[1];
  assert.equal((await read()).pending, false, "the file as first taken: the starting point, nothing marked");
  // Another program changes a paragraph and adds a link's definition (shows nowhere on the page).
  const theirs = `${THREE.replace("Beta paragraph here", "Beta paragraph, changed outside,")}\n[site]: https://example.com\n`;
  await fs.writeFile(target, theirs);
  let review = await read();
  assert.equal(review.pending, true, "under review");
  assert.deepEqual(review.counts, { added: 0, changed: 1, removed: 0 }, `one paragraph changed: ${JSON.stringify(review.counts)}`);
  assert.equal(review.hidden, true, "and something that shows nowhere on the page");
  const shown = (await service.read(slug)).text;
  assert.ok(review.changed.every(({ ref }) => !ref.id || shown.includes(`data-block-id="${ref.id}"`)), "its blocks named by the ids its pages show");
  const [, lines] = await service.changesAction({ slug, action: "lines" });
  assert.ok(lines.rows.some((row) => row.kind === "add" && row.text === "[site]: https://example.com"), `the file's lines compared: ${JSON.stringify(lines.rows)}`);
  assert.ok(lines.rows.some((row) => row.kind === "del" && row.text.startsWith("Beta paragraph here")), "the paragraph's line too");
  // The reader writes meanwhile: the baseline takes it (base.md, put back from its view), so it is never theirs.
  page.type("Gamma paragraph", "Gamma paragraph here, the last one, the reader's.");
  const answer = await page.commit();
  assert.equal(answer.wrote, true, JSON.stringify(answer));
  await service.stored();
  review = await read();
  assert.deepEqual(review.counts, { added: 0, changed: 1, removed: 0 }, `the reader's paragraph is none of theirs: ${JSON.stringify(review.counts)}`);
  // 撤回: base.md written, the reader's words kept, theirs gone; 撤销 puts theirs back.
  const [status, reverted] = await service.changesAction({ slug, action: "revert", stamp: review.stamp });
  assert.equal(status, 200, JSON.stringify(reverted));
  assert.equal(await fs.readFile(target, "utf8"), THREE.replace("the last one.", "the last one, the reader's."), "the file as before their write, the reader's words in it");
  assert.equal((await read()).pending, false, "nothing under review");
  const [undone, undoAnswer] = await service.changesAction({ slug, action: "undo", undo: reverted.undo });
  assert.equal(undone, 200, JSON.stringify(undoAnswer));
  assert.equal(await fs.readFile(target, "utf8"), theirs.replace("the last one.", "the last one, the reader's."), "撤销: their write back");
  assert.equal((await read()).pending, true, "and its review");
  // 确认: no more marks; the file as it is the next starting point.
  const [kept] = await service.changesAction({ slug, action: "accept", stamp: (await read()).stamp });
  assert.equal(kept, 200);
  assert.equal((await read()).pending, false, "确认: nothing under review");
  // Only what shows nowhere changed (line endings): under review all the same, no block counted.
  await fs.writeFile(target, (await fs.readFile(target, "utf8")).replace(/\n/g, "\r\n"));
  review = await read();
  assert.deepEqual([review.pending, review.hidden, review.counts], [true, true, { added: 0, changed: 0, removed: 0 }], "line endings alone: a review, hidden, no block");
  const [, eol] = await service.changesAction({ slug, action: "lines" });
  assert.deepEqual([eol.rows.length, eol.file.eol], [0, ["lf", "crlf"]], "the lines the same, the line endings said apart");
  await service.changesAction({ slug, action: "accept", stamp: review.stamp });
  // A block's markup that draws the same (another emphasis mark): hidden too.
  await fs.writeFile(target, "Some *word* here.\r\n");
  await service.changesAction({ slug, action: "accept", stamp: (await read()).stamp });
  await fs.writeFile(target, "Some _word_ here.\r\n");
  review = await read();
  assert.deepEqual([review.pending, review.hidden, review.counts.changed], [true, true, 0], "another emphasis mark: hidden, no block changed");
  await service.drain();
}
{
  // Stage P2f: a property someone else changed is under review, counted as a block, marked by the property table (the
  // read's `front`: the baseline's front matter), no longer hidden; a comment of the front matter is. The reader's own
  // property changed meanwhile is theirs: the baseline takes it three ways (another property changed outside), and the
  // answer says the baseline's front matter now.
  const NOTE = "---\ntitle: 笔记\nstatus: 在读\nrating: 4\n---\n\nAlpha paragraph.\n";
  const { service, target } = await single("review-props", NOTE);
  const slug = "doc-aaaaaaaa";
  const read = async () => (await service.changesAction({ slug, action: "read" }))[1];
  assert.equal((await read()).pending, false);
  await fs.writeFile(target, NOTE.replace("status: 在读", "status: 读完"));
  let review = await read();
  assert.deepEqual([review.pending, review.hidden ?? false, review.counts], [true, false, { added: 0, changed: 1, removed: 0 }], `a property changed: counted, not hidden: ${JSON.stringify(review)}`);
  assert.match(review.front?.before ?? "", /"status"/, "the baseline's front matter, which the table is compared with");
  assert.ok(JSON.parse(review.front.before).rows.some((row) => row.key === "status" && row.text === "在读"), "as it was");
  // The reader changes another property: theirs, never marked.
  const hash = frontMatterOf(await fs.readFile(target, "utf8")).hash;
  const [status, answer] = await service.handleProperties({ slug, hash, op: "text", at: [2, 0], text: "5" }, Date.now() + 10000);
  assert.equal(status, 200, JSON.stringify(answer));
  assert.match(answer.baseline ?? "", /"rating"/, "the answer says the baseline's front matter");
  assert.ok(JSON.parse(answer.baseline).rows.some((row) => row.key === "rating" && row.text === "5") && JSON.parse(answer.baseline).rows.some((row) => row.key === "status" && row.text === "在读"), `the baseline took the reader's change, not the outside's: ${answer.baseline}`);
  await service.stored();
  review = await read();
  assert.deepEqual(review.counts, { added: 0, changed: 1, removed: 0 }, `still the one outside change: ${JSON.stringify(review.counts)}`);
  // 撤回: the front matter as before the outside write, the reader's rating in it.
  await service.changesAction({ slug, action: "revert", stamp: review.stamp });
  assert.equal(await fs.readFile(target, "utf8"), NOTE.replace("rating: 4", "rating: 5"), "撤回: the outside change gone, the reader's kept");
  // A comment of the front matter changed alone: hidden, nothing counted.
  await fs.writeFile(target, (await fs.readFile(target, "utf8")).replace("rating: 5\n", "rating: 5\n# 一行注释\n"));
  review = await read();
  assert.deepEqual([review.pending, review.hidden, review.counts, review.front ?? null], [true, true, { added: 0, changed: 0, removed: 0 }, null], `a comment alone: hidden, no row: ${JSON.stringify(review)}`);
  await service.drain();
}
{
  // An empty file (Gallery's 新建) filled by someone else: no review, as a new document's starter.
  const { service, target } = await single("review-new", "");
  const read = async () => (await service.changesAction({ slug: "doc-aaaaaaaa", action: "read" }))[1];
  assert.equal((await read()).pending, false);
  await fs.writeFile(target, "# Written\n\nAll of it new.\n");
  assert.equal((await read()).pending, false, "an empty file filled: nothing marked");
  await fs.writeFile(target, "# Written\n\nAll of it new, then changed.\n");
  assert.equal((await read()).pending, true, "its next write reviewed");
  await service.drain();
}
{
  // Half written (3.7 of the plan): emptied, a code fence left open; each held HALF_LIMIT at most.
  assert.deepEqual(markdownSigns("").map(({ key }) => key), ["empty"], "an empty file");
  assert.deepEqual(markdownSigns("# A\n\n```js\nlet a;\n").map(({ key }) => key), ["fence"], "a fence left open");
  assert.deepEqual(markdownSigns("# A\n\n```js\nlet a;\n```\n"), [], "closed");
  assert.deepEqual(markdownSigns("> ~~~\n> x\n> ~~~\n- ```\n  y\n  ```\n"), [], "in a quote and a list item, closed");
  assert.deepEqual(markdownSigns("Some ```inline``` code.\n"), [], "inline code is no fence");
  assert.deepEqual(markdownSigns("````\n```\n````\n"), [], "a shorter run inside does not close it, the long one does");
  assert.ok(markdownSigns("```\n").every((sign) => sign.limit === HALF_LIMIT), "held HALF_LIMIT at most");
  let clock = 100000;
  const settle = createSettle({ now: () => clock, halfWritten: markdownSigns });
  assert.equal(createSettle({ now: () => clock, halfWritten: markdownSigns }).judge("new", { source: "", mtime: clock }).held, false, "a file empty as it is first taken (Gallery's 新建): not held");
  assert.equal(settle.judge("d", { source: "# A\n", mtime: clock }).held, false, "whole: taken");
  assert.equal(settle.judge("d", { source: "", mtime: clock }).held, true, "emptied: held");
  clock += HALF_LIMIT - 1000;
  assert.equal(settle.judge("d", { source: "", mtime: clock - HALF_LIMIT + 1000 }).held, true, "still, within its limit");
  clock += 1001;
  assert.equal(settle.judge("d", { source: "", mtime: clock - HALF_LIMIT }).held, false, "taken once its limit is over (an empty file is its writer's)");
  assert.equal(settle.judge("d", { source: "", mtime: clock }).held, false, "and not held again while it stays so");
  assert.equal(settle.judge("d", { source: "# A\n\n```\n", mtime: clock }).held, true, "a fence opened: held");
  assert.equal(settle.judge("d", { source: "# A\n\n```\nx\n```\n", mtime: clock }).held, false, "closed: taken at once");
}

// ---------- N1: the scan of what a Markdown document's pages see, kept across requests ----------
// Its page made (preview) and each commit keep the scan of the text its pages see (editor/service.mjs keepScanOf), which the
// next commit's step takes as its base's; a read that finds another text (someone else's write) forgets it, so do its last
// page gone a while (`scanLeftFor`, unless a page listens again by then) and its runtime closed.
{
  const scanRoot = path.join(temporary, "scans");
  await fs.mkdir(scanRoot, { recursive: true });
  const NOTE = "# 记录\n\n第一段文字。\n\n第二段文字。\n";
  await fs.writeFile(path.join(scanRoot, "note.md"), NOTE);
  await fs.writeFile(path.join(scanRoot, "big.md"), NOTE + "\n" + "大段正文。".repeat(28000));
  const at = createFolderRuntime({ id: "fp-scans1", root: scanRoot, state: path.join(temporary, "scans-state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} }, scanLeftFor: 1500 });
  await at.ready;
  const service = at.edits();
  const noteId = at.store().list().find((doc) => doc.path === "note.md").id;
  const note = () => fs.readFile(path.join(scanRoot, "note.md"), "utf8");
  const keptOf = () => lastScansHeld().entries.filter(({ key }) => key.endsWith(` ${noteId}`));
  const report = await service.read(noteId);
  service.preview(noteId, report.text);
  assert.deepEqual(keptOf().map(({ text }) => text), [report.text], "its page made: the scan of what it sees kept");
  const first = keptOf()[0].scanned;
  // (Under a Markdown document's tests of its references, as each step of it is: 052-md-table-cells' MARKDOWN_REFS.)
  assert.equal(withRefs(MARKDOWN_REFS, () => withScans(() => scan(report.text))), first, "which a later step takes, none made");
  const reader = await opened(noteId, service);
  reader.type("第一段", "第一段文字，改过。");
  let answer = await reader.commit();
  assert.deepEqual([answer.wrote, answer.texts.map(({ status }) => status)], [true, ["applied"]]);
  assert.equal(await note(), NOTE.replace("第一段文字。", "第一段文字，改过。"), "the same bytes written");
  const now = (await service.read(noteId)).text;
  assert.deepEqual(keptOf().map(({ text }) => text), [now], "after the commit: the scan of what its pages see of the file written");
  assert.notEqual(keptOf()[0].scanned, first);
  // Someone else's write, announced: its review's look compared it with what its pages saw, which scanned the view they see of
  // it now, kept for the next commit (md-agent-save: service.mjs noteTaken keepHeldScan).
  const theirs = (await note()).replace("第二段文字。", "第二段文字，别人写的。");
  await fs.writeFile(path.join(scanRoot, "note.md"), theirs);
  await at.noticed(["note.md"]);
  for (const end = Date.now() + 8000; (await service.seenHash(noteId)) !== hashOf(theirs); await new Promise((resolve) => setTimeout(resolve, 20))) if (Date.now() > end) assert.fail("the write never taken");
  await service.drain();
  assert.deepEqual(keptOf().map(({ text }) => text), [(await service.read(noteId)).text], "someone else's write looked at: the scan of what its pages see of it kept");
  // Written again, read before any look: a read of the file finds its pages see another text, the scan forgotten.
  await fs.writeFile(path.join(scanRoot, "note.md"), theirs.replace("别人写的。", "别人又写的。"));
  await service.read(noteId);
  assert.equal(keptOf().length, 0, "someone else's write read: forgotten");
  reader.type("第一段", "第一段文字，又改过。");
  answer = await reader.commit();
  assert.deepEqual(answer.texts.map(({ status }) => status), ["applied"]);
  assert.equal(await note(), NOTE.replace("第一段文字。", "第一段文字，又改过。").replace("第二段文字。", "第二段文字，别人又写的。"), "both changes in the file");
  assert.deepEqual(keptOf().map(({ text }) => text), [(await service.read(noteId)).text], "kept again of the file this commit wrote");
  await service.drain();
  // Its last page's events closed: forgotten `scanLeftFor` later, unless a page of it listens again meanwhile.
  const server = http.createServer((request, response) => at.handle(request, response, () => { response.statusCode = 404; response.end(); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const listen = async (doc = noteId) => {
    const stop = new AbortController();
    const response = await fetch(`http://127.0.0.1:${server.address().port}/__gallery/events?slug=${doc}`, { signal: stop.signal });
    assert.equal(response.status, 200);
    // The answer kept with its end: one nobody holds is closed by the collector (undici cancels its body), a page gone the test never closed.
    return Object.assign(() => stop.abort(), { response });
  };
  const settled = async (test) => {
    for (const end = Date.now() + 8000; !test(); await new Promise((resolve) => setTimeout(resolve, 50))) if (Date.now() > end) return false;
    return true;
  };
  const one = await listen();
  one();
  const two = await listen(); // a page loaded again
  await new Promise((resolve) => setTimeout(resolve, 2000));
  assert.equal(keptOf().length, 1, "a page listening again before the time: kept");
  two();
  assert.ok(await settled(() => keptOf().length === 0), "its last page gone a while: forgotten");
  const big = at.store().list().find((doc) => doc.path === "big.md").id;
  const keptBig = () => lastScansHeld().entries.some(({ key }) => key.endsWith(` ${big}`));
  const bigReport = await service.read(big);
  service.preview(big, bigReport.text);
  assert.ok(keptBig());
  const firstPane = await listen(big);
  const secondPane = await listen(big);
  firstPane();
  await new Promise((resolve) => setTimeout(resolve, 1800));
  assert.ok(keptBig(), "another pane is listening to the same large document");
  secondPane();
  const back = await listen(big);
  await new Promise((resolve) => setTimeout(resolve, 1800));
  assert.ok(keptBig(), "a quick return cancels eviction");
  back();
  assert.ok(await settled(() => !keptBig()), "closing the last pane releases the heavy scan");
  assert.equal((await service.read(big)).text, bigReport.text);
  // Its runtime closed: every scan its engines kept forgotten.
  service.preview(noteId, (await service.read(noteId)).text);
  assert.equal(keptOf().length, 1);
  server.close();
  await at.close();
  assert.equal(keptOf().length, 0, "its runtime closed: forgotten");
}

// A vault's #tag (S6 of the Obsidian alignment, its check of 2026-12-17) under the reader's words, through the commit route's checks:
// a letter typed right after one the file reads as a longer tag (`#abcx`), the space before one deleted as words (`x#def`), words
// typed as one (`#新标签`). The answer merged, the reader's own (`own`: the page says nothing of a change of someone else's), where its
// atoms are in the file's words: the page shows them, the pill built again (a chip of the page's, not one to type in), the caret
// kept, and the next words go on from there. The page still showing the pill the file has no more (words typed meanwhile, the
// block not as it was sent): the next commit sends it, written as its words (editor/components/markdown/index.mjs `atoms`), never
// refused as `invalid` (the block held, the reader's words in no file).
{
  const vaultRoot = path.join(temporary, "vault");
  await fs.mkdir(path.join(vaultRoot, ".obsidian"), { recursive: true });
  await fs.writeFile(path.join(vaultRoot, ".obsidian", "app.json"), "{}\n");
  const NOTE = "甲段 #abc 尾。\n\n乙段 x #def 尾。\n\n新的一段。\n";
  await fs.writeFile(path.join(vaultRoot, "note.md"), NOTE);
  const at = createFolderRuntime({ id: "fp-tags001", root: vaultRoot, state: path.join(temporary, "vault-state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
  await at.ready;
  const service = at.edits();
  const noteId = at.store().list().find((doc) => doc.path === "note.md").id;
  const note = () => fs.readFile(path.join(vaultRoot, "note.md"), "utf8");
  const reader = await opened(noteId, service);
  const pillOf = (host) => host.querySelector('.doc-md-atom[data-md-kind="tag"]');
  const chip = (pill) => Boolean(pill) && pill.hasAttribute("data-ge-atom") && pill.getAttribute("contenteditable") === "false";
  // A letter typed right after the pill.
  const first = reader.host("甲段");
  assert.ok(chip(pillOf(first)), "the file's tag a chip of the page's");
  pillOf(first).after(reader.document.createTextNode("x"));
  let answer = await reader.commit();
  assert.equal(await note(), NOTE.replace("#abc", "#abcx"), "x typed after #abc: #abcx, a longer tag, as Obsidian reads it");
  assert.deepEqual(answer.texts.map(({ status, own }) => [status, own]), [["merged", true]], "merged, the reader's own words");
  assert.ok(Array.isArray(answer.texts[0].atoms) && answer.texts[0].atoms.length === 1, "where its atom is in the file's words");
  assert.equal(pillOf(reader.host("甲段"))?.textContent, "#abcx", "the page shows the file's: one pill of #abcx");
  assert.ok(chip(pillOf(reader.host("甲段"))), "built again as a load builds it, a chip");
  assert.equal(reader.host("甲段").textContent, "甲段 #abcx 尾。");
  reader.host("甲段").append(reader.document.createTextNode("再写"));
  answer = await reader.commit();
  assert.deepEqual(answer.texts.map(({ status }) => status), ["applied"], "the next words: no conflict");
  assert.equal(await note(), NOTE.replace("#abc 尾。", "#abcx 尾。再写"));
  // #新标签 typed: written as typed, the page's pill a chip, nothing said.
  reader.type("新的一段", "新的一段。 #新标签");
  answer = await reader.commit();
  assert.equal(await note(), NOTE.replace("#abc 尾。", "#abcx 尾。再写").replace("新的一段。", "新的一段。 #新标签"));
  assert.deepEqual(answer.texts.map(({ status, own }) => [status, own]), [["merged", true]]);
  assert.ok(chip(pillOf(reader.host("新的一段"))) && pillOf(reader.host("新的一段")).textContent === "#新标签", "the words typed a pill, a chip of the page's");
  // The space before a pill deleted while words were typed after the commit went (the block not as it was sent): the pill stays on
  // the page meanwhile, which the next commit sends; written as its words, x#def, Obsidian's words too.
  const second = reader.host("乙段");
  second.firstChild.data = "乙段 x";
  const built = reader.commits.build();
  const [status, sent] = await service.handleCommit({ slug: noteId, opening: built.request.opening, known: reader.known, ...built.request }, Date.now() + 10000);
  assert.equal(status, 200);
  assert.equal(await note(), NOTE.replace("#abc 尾。", "#abcx 尾。再写").replace("新的一段。", "新的一段。 #新标签").replace("x #def", "x#def"), "the space deleted: x#def");
  reader.host("乙段").append(reader.document.createTextNode("又"));
  reader.known = sent.version;
  reader.commits.apply(built.pending, sent);
  assert.ok(chip(pillOf(reader.host("乙段"))), "typed on meanwhile: the pill still on the page");
  answer = await reader.commit();
  assert.deepEqual(answer.texts.map(({ status, reason }) => [status, reason]).filter(([status]) => status === "conflict"), [], "the pill the file has no more sent: no conflict (invalid before the check of 2026-12-17)");
  assert.equal(await note(), NOTE.replace("#abc 尾。", "#abcx 尾。再写").replace("新的一段。", "新的一段。 #新标签").replace("x #def 尾。", "x#def 尾。又"), "written as its words, the reader's words in the file");
  await at.close();
}

await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
console.log("Checked a local folder's Markdown edited through the edit service: a word typed changing the file in its paragraph alone, the versions kept as the .md's own text, the shadow ids kept for the new text before the file is written and carried by its view, the page's spaces Markdown keeps none of no change and no conflict after, a change Markdown cannot say refused as a conflict of its own (markdown) with nothing written and the rest of the commit written, with nothing under review a revert writing nothing, a hand-in and a rename refused, a CRLF file's BOM and line endings kept, the commit route through the token's check, and the folder holding nothing but the edited files changed; P3a: written outside, the page's commit by its old ids applied with both changes in the file, the same words changed on both sides a conflict of both changing them (not a block gone), an old copy over the reader's saved words and block listed by the revert check (the block never seen), a write keeping them listing nothing, externalSeesIds, an empty paragraph left by Enter or put in nothing to commit and written once it has words, a paragraph of the file emptied deleted from it with no card (kept on the page, written where it stood once typed in; written outside meanwhile: another paragraph both in the file, the same one a card of both changing it, the same one deleted nothing to lose; the words typed there after, an old copy over them listed, undone its bytes again), and the deletes kept for an undo bounded; P3b: someone else's write under review (a paragraph changed counted, a link's definition hidden, the file's lines compared, the reader's commit taken by the baseline, 撤回 writing base.md with the reader's words, 撤销, 确认), line endings and an emphasis mark alone hidden reviews, an empty file filled no review, and a file half written (emptied, a fence open) held HALF_LIMIT at most; P2f: a property changed outside counted and marked by the table (the read's front), not hidden, a comment of the front matter hidden, the reader's property meanwhile taken by the baseline three ways and answered, 撤回 keeping it; N1: the scan of what its pages see kept from its page made, each commit and the look at someone else's write, taken by the next step, the same bytes written, forgotten when a read finds another text, its last page gone a while (not when one listens again) and its runtime closed; S6's check: a vault's #tag a letter typed right after (#abcx), #新标签 typed, both shown as the file reads them, the pill a chip again, the reader's own merge, and a pill the file has no more sent with the next words, written as its words, no conflict.");

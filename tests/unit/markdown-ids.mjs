import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { markdownFormat } from "../../src/editor/formats.mjs";
import { makePlace } from "../../src/core/documents/place.mjs";
import { createDocumentService } from "../../src/server/document-service.mjs";
import { hashOf } from "../../src/editor/source.mjs";
import { rematch, unitFacts } from "../../src/editor/source/rematch.mjs";
import { editProperties, frontMatterOf, put, view } from "../../src/formats/markdown/index.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";

// A local folder's Markdown written outside (an Agent, Obsidian, an editor, git): the shadow ids of the new text matched
// to the version before (stage P3a; src/editor/source/rematch.mjs,
// editor/formats.mjs markdownFormat; docs/folders.md "Shadow ids"). Each block left as it was keeps its id (in order in
// its box, moved across boxes), one changed a little keeps it as a guess (Dice's coefficient of its words at least one
// half, the best by a clear margin both ways), a list one item of which changed keeps its own (its markup the same),
// a tie pairs nothing (of two blocks the same, one of which went, neither keeps its id), any other block a new id. The
// table of the new text's ids is kept before its pages are told its version; a text read only as a version of the
// history becomes no newest; the guesses go to the page's map.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-markdown-ids-"));
const DOC = "doc-aaaaaaaa";
const options = { doc: DOC, name: "a.md" };

// The ids of `next` matched to those of `md` (the view of each, as the format makes them), by the first line of each
// unit's source: { ids: { line: id }, before: { line: id }, guessed: [line], moved: [line] }.
function matched(md, next) {
  const [one, two] = [view(md, options), view(next, options)];
  const out = rematch(unitFacts(one.text, { ids: one.ids, units: one.units }), unitFacts(two.text, { ids: two.ids, units: two.units }));
  const line = (v, ordinal) => `${v.units[ordinal].type}:${v.md.slice(v.units[ordinal].start, v.units[ordinal].end).split("\n")[0]}`;
  const byLine = (v, ids) => Object.fromEntries(ids.map((id, ordinal) => [line(v, ordinal), id]));
  return { ids: byLine(two, out.ids), before: byLine(one, one.ids), guessed: out.guessed.map((ordinal) => line(two, ordinal)), moved: out.moved.map((ordinal) => line(two, ordinal)), raw: out };
}

// ---------- the algorithm ----------
const BASE = "# Title\n\nFirst paragraph, about apples.\n\nSecond paragraph, about pears and plums.\n\n- item one\n- item two\n- item three\n\nThird paragraph, the last.\n";
{
  // Another paragraph changed: every other block keeps its id; the changed one keeps its own as a guess.
  const m = matched(BASE, BASE.replace("about pears and plums.", "about pears, plums and figs."));
  assert.equal(m.ids["paragraph:First paragraph, about apples."], m.before["paragraph:First paragraph, about apples."], "an untouched paragraph keeps its id");
  assert.equal(m.ids["paragraph:Third paragraph, the last."], m.before["paragraph:Third paragraph, the last."]);
  assert.equal(m.ids["list:- item one"], m.before["list:- item one"], "the list keeps its id");
  for (const item of ["one", "two", "three"]) assert.equal(m.ids[`listItem:- item ${item}`], m.before[`listItem:- item ${item}`], `item ${item} keeps its id`);
  assert.equal(m.ids["paragraph:Second paragraph, about pears, plums and figs."], m.before["paragraph:Second paragraph, about pears and plums."], "the changed paragraph keeps its id, its words alike");
  assert.deepEqual(m.guessed, ["paragraph:Second paragraph, about pears, plums and figs."], "and that one is a guess");
}
{
  // A paragraph put in: every old block keeps its id, the new one has a new one.
  const m = matched(BASE, BASE.replace("\n\nThird", "\n\nA new paragraph in between.\n\nThird"));
  assert.ok(Object.entries(m.before).every(([line, id]) => m.ids[line] === id), "all of the old blocks keep their ids");
  assert.ok(m.ids["paragraph:A new paragraph in between."] === null, "the new paragraph none (a new id)");
  assert.deepEqual(m.guessed, []);
  // One taken out: the others keep theirs.
  const gone = matched(BASE, BASE.replace("Second paragraph, about pears and plums.\n\n", ""));
  assert.ok(Object.entries(gone.ids).every(([line, id]) => id === gone.before[line]), "the rest keep their ids");
  // An item put in a list, another taken out: the list keeps its id (its markup the same, sure), the items theirs.
  const items = matched(BASE, BASE.replace("- item two\n", "- item one and a half\n"));
  assert.equal(items.ids["list:- item one"], items.before["list:- item one"]);
  assert.equal(items.ids["listItem:- item three"], items.before["listItem:- item three"]);
  assert.ok(!items.guessed.includes("list:- item one"), "the list's own markup the same: no guess");
}
{
  // The order changed: two paragraphs swapped keep their ids (one in order, the other moved); a paragraph moved into a
  // quote keeps its id (moved across boxes, unchanged).
  const m = matched(BASE, BASE.replace("First paragraph, about apples.\n\nSecond paragraph, about pears and plums.", "Second paragraph, about pears and plums.\n\nFirst paragraph, about apples."));
  assert.equal(m.ids["paragraph:First paragraph, about apples."], m.before["paragraph:First paragraph, about apples."]);
  assert.equal(m.ids["paragraph:Second paragraph, about pears and plums."], m.before["paragraph:Second paragraph, about pears and plums."]);
  assert.equal(m.moved.length, 1, "one of them moved");
  const quoted = matched("Quote me here.\n\n> Already quoted.\n", "> Already quoted.\n>\n> Quote me here.\n");
  assert.equal(quoted.ids["paragraph:Quote me here."], quoted.before["paragraph:Quote me here."], "a paragraph moved into a quote keeps its id");
  assert.deepEqual(quoted.moved, ["paragraph:Quote me here."]);
}
{
  // Ties pair nothing. Two paragraphs the same, one of which went: the one left gets a new id (no telling which went).
  const twins = matched("Same words.\n\nSame words.\n\nOther words.\n", "Same words.\n\nOther words.\n");
  assert.equal(twins.ids["paragraph:Same words."], null, "the twin left gets a new id");
  assert.equal(twins.ids["paragraph:Other words."], twins.before["paragraph:Other words."], "the rest keep theirs");
  // Twins both still there, something else changed: each keeps its id, in order.
  const kept = view("Same words.\n\nSame words.\n\nOther words.\n", options);
  const next = view("Same words.\n\nSame words.\n\nOther words, changed.\n", options);
  const out = rematch(unitFacts(kept.text, { ids: kept.ids, units: kept.units }), unitFacts(next.text, { ids: next.ids, units: next.units }));
  assert.deepEqual(out.ids.slice(0, 2), kept.ids.slice(0, 2), "two the same, both there: each keeps its id, the first the first");
  // Three to-dos the same, one more put in after them: as many on each side no more, none keeps its id but the list.
  const todos = matched("- [ ] call\n- [ ] call\n- [ ] call\n", "- [ ] call\n- [ ] call\n- [ ] call\n- [ ] call\n");
  assert.equal(todos.ids["list:- [ ] call"], todos.before["list:- [ ] call"], "the list keeps its id");
  assert.equal(todos.ids["listItem:- [ ] call"], null, "the items the same, one more of them: new ids");
  // A changed paragraph two others are as alike to (a tie of likeness): no guess.
  const alike = matched("Start.\n\nThe cat sat on the mat.\n\nEnd.\n", "Start.\n\nThe cat sat on the hat.\n\nThe cat sat on the bat.\n\nEnd.\n");
  assert.equal(alike.ids["paragraph:The cat sat on the hat."], null, "two as alike: neither takes its id");
  assert.equal(alike.ids["paragraph:The cat sat on the bat."], null);
}
{
  // Words too little alike (less than one half): a new id. Another kind: a new id.
  const other = matched(BASE, BASE.replace("Second paragraph, about pears and plums.", "Something else entirely: oranges."));
  assert.equal(other.ids["paragraph:Something else entirely: oranges."], null, "words not alike: a new id");
  const kind = matched(BASE, BASE.replace("Second paragraph, about pears and plums.", "## Second paragraph, about pears and plums."));
  assert.equal(kind.ids["heading:## Second paragraph, about pears and plums."], null, "a paragraph made a heading: another kind, a new id");
}

// ---------- the format: the table kept before the version is told ----------
const folder = path.join(temporary, "notes");
await fs.mkdir(folder, { recursive: true });
const target = path.join(folder, "a.md");
await fs.writeFile(target, BASE);
const order = []; // what was written and read, in order
let release = null; // a write of the ids held until released
const format = markdownFormat({
  adapter: { view, put, normalForm },
  optionsOf: (slug) => (slug === DOC ? options : null),
  idsDirectory: path.join(temporary, "ids"),
  write: async (file, text) => {
    order.push(["ids start", hashOf(text)]);
    if (release) await new Promise((resolve) => { const go = release; release = null; go(resolve); });
    await fs.writeFile(file, text);
    order.push(["ids written"]);
  },
});
const store = {
  valid: (slug) => slug === DOC,
  fileOf: (slug) => (slug === DOC ? target : null),
  idOf: (file) => (path.resolve(file) === path.resolve(target) ? DOC : null),
  isSource: (file) => path.resolve(file) === path.resolve(target),
  bornOf: async () => 0,
  read: (file) => fs.readFile(file, "utf8").catch(() => null),
  write: async (file, text, { expect } = {}) => {
    if (expect !== undefined && (await fs.readFile(file, "utf8")) !== expect) return false;
    await fs.writeFile(file, text);
    return true;
  },
  folderOf: () => path.join(temporary, "state"),
};
// The engine of a mount of the DocumentService (src/server/document-service.mjs: the one writer of a document's file), the file's
// place the one the test names.
const documents = createDocumentService({ data: path.join(temporary, "data"), logger: { warn() {}, info() {} } });
const mount = documents.mount({
  id: "fp-markdownids",
  kind: "folder",
  placeOf: (slug) => (slug === DOC ? makePlace({ fileId: DOC, folderId: "fp-markdownids", sourcePath: target, baseDir: folder, resourceRoot: folder, locationRevision: "1", relativePath: "a.md" }) : null),
  allowed: (file) => path.resolve(file) === path.resolve(target),
});
const service = mount.engine({ token: "a".repeat(32), stateDirectory: path.join(temporary, "state"), format, store });
const first = await service.read(DOC);
const idsOf = (text) => [...text.matchAll(/data-block-id="([a-z0-9]{8})"/g)].map((match) => match[1]);
const firstIds = idsOf(first.text);
{
  // Written outside: the read that tells its version resolves once the matched ids are written.
  const next = BASE.replace("about pears and plums.", "about pears, plums and figs.");
  await fs.writeFile(target, next);
  let held = null;
  release = (go) => { held = go; };
  let told = false;
  const reading = service.read(DOC).then((report) => { told = true; order.push(["told"]); return report; });
  while (!held) await new Promise((resolve) => setTimeout(resolve, 5));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(told, false, "its version not told while its ids are being written");
  held();
  const report = await reading;
  assert.deepEqual(order.slice(-3).map(([what]) => what), ["ids start", "ids written", "told"], "the ids written, then the version told");
  const stored = JSON.parse(await fs.readFile(path.join(temporary, "ids", `${DOC}.json`), "utf8"));
  const newest = stored.versions.at(-1);
  assert.equal(newest.hash, hashOf(next), "the newest version the file's text");
  assert.equal(newest.source, next, "its Markdown kept, the next is matched to");
  assert.ok(stored.versions.slice(0, -1).every((entry) => entry.source === undefined), "the older ones keep their ids alone");
  assert.deepEqual(idsOf(report.text), firstIds, "every block kept its id");
  assert.equal(newest.guessed?.length, 1, "one of them a guess");
  assert.deepEqual(format.guessed(DOC, report.text), newest.guessed, "said to the page's map of that text");
  assert.equal(format.guessed(DOC, first.text), null, "and of no other");
  // The page served the new text: its map names the guess.
  const { snippet } = service.preview(DOC, report.text);
  assert.ok(snippet.includes(`"guessed":["${newest.guessed[0]}"]`), "the page's map carries the guessed ids");
}
{
  // A text read as a version of the history (not the file's) is matched the same way, and kept nowhere: the next write
  // is matched to the file's newest still.
  const before = JSON.parse(await fs.readFile(path.join(temporary, "ids", `${DOC}.json`), "utf8"));
  const old = "# Title\n\nAn old version.\n";
  format.view(old, DOC); // as the history's views are made: without `file`
  await format.kept(DOC);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(temporary, "ids", `${DOC}.json`), "utf8")), before, "a version of the history kept nowhere");
  // The file back to a text seen before: its ids as they were, and it the newest again.
  await fs.writeFile(target, BASE);
  const back = await service.read(DOC);
  assert.deepEqual(idsOf(back.text), firstIds, "a text seen before: its own ids");
  const stored = JSON.parse(await fs.readFile(path.join(temporary, "ids", `${DOC}.json`), "utf8"));
  assert.equal(stored.versions.at(-1).hash, hashOf(BASE), "the newest again");
}
{
  // The ids file lost: new ids worked out of the text (a page open on it shown anew), and kept from then on.
  await fs.rm(path.join(temporary, "ids"), { recursive: true, force: true });
  const lost = markdownFormat({ adapter: { view, put, normalForm }, optionsOf: (slug) => (slug === DOC ? options : null), idsDirectory: path.join(temporary, "ids"), write: (file, text) => fs.writeFile(file, text) });
  const again = lost.view(BASE, DOC, { file: true });
  await lost.kept(DOC);
  assert.deepEqual(again.view.ids, view(BASE, options).ids, "the ids of the text itself (shadowIds)");
  assert.ok(JSON.parse(await fs.readFile(path.join(temporary, "ids", `${DOC}.json`), "utf8")).versions.length === 1);
}
{
  // Taken out and put back as it was (C3b's review: a section an Agent moves in two edits, the file read in between, its page
  // told while it writes): each block of it its id again, as a Gallery HTML file's keeps its own; before, new ones, and the
  // reader's words typed in it meanwhile met it as deleted. One changed meanwhile, or of words the text has twice, a new id;
  // never an id a block has now; a block of those words written anew where none was taken out, a new id.
  const back = markdownFormat({ adapter: { view, put, normalForm }, optionsOf: (slug) => (slug === DOC ? options : null), idsDirectory: path.join(temporary, "ids-back"), write: (file, text) => fs.writeFile(file, text) });
  const read = (text) => back.view(text, DOC, { file: true }).view;
  const line = (v, ordinal) => `${v.units[ordinal].type}:${v.md.slice(v.units[ordinal].start, v.units[ordinal].end).split("\n")[0]}`;
  const byLine = (v) => Object.fromEntries(v.ids.map((id, ordinal) => [line(v, ordinal), id]));
  const SECTION = "## Moved\n\nThe reader types here.\n\n- an item\n- another\n\n";
  const FULL = `# Title\n\nAn opening paragraph.\n\n${SECTION}## Last\n\nThe last paragraph.\n`;
  const at = byLine(read(FULL));
  const cut = FULL.replace(SECTION, "");
  const out = byLine(read(cut));
  assert.ok(!Object.values(out).includes(at["paragraph:The reader types here."]), "taken out: its id gone");
  const more = byLine(read(`${cut}\nAn Agent's paragraph.\n`)); // read again while it is out
  assert.equal(more["paragraph:The last paragraph."], at["paragraph:The last paragraph."]);
  const putBack = byLine(read(`${cut.replace("## Last", `${SECTION}## Last`)}\nAn Agent's paragraph.\n\nAnother of the Agent's.\n`));
  for (const each of ["heading:## Moved", "paragraph:The reader types here.", "list:- an item", "listItem:- an item", "listItem:- another"]) assert.equal(putBack[each], at[each], `put back: ${each} its id again`);
  assert.equal(putBack["paragraph:An Agent's paragraph."], more["paragraph:An Agent's paragraph."], "the rest as matched");
  assert.equal(new Set(Object.values(putBack)).size, Object.values(putBack).length, "no id twice");
  // Moved elsewhere (above the opening): the same.
  const moved = byLine(read(`# Title\n\n${SECTION}An opening paragraph.\n\n## Last\n\nThe last paragraph.\n\nAn Agent's paragraph.\n\nAnother of the Agent's.\n`));
  assert.equal(moved["paragraph:The reader types here."], at["paragraph:The reader types here."], "moved above: its id");
  // Changed while it was out: a new id (and the blocks the same, theirs).
  read(cut);
  const changed = byLine(read(`${cut.replace("## Last", `${SECTION.replace("types here.", "typed here.")}## Last`)}`));
  assert.notEqual(changed["paragraph:The reader typed here."], at["paragraph:The reader types here."], "changed: a new id");
  assert.equal(changed["heading:## Moved"], at["heading:## Moved"], "the heading the same: its id");
  // Twice in the text put back: neither.
  read(cut);
  const twice = byLine(read(cut.replace("## Last", `${SECTION}${SECTION}## Last`)));
  assert.notEqual(twice["paragraph:The reader types here."], at["paragraph:The reader types here."], "two of it: a new id");
  // An id a block has now never given again: back once (its id), then its words written a second time, that one a new id.
  read(cut);
  const once = read(FULL);
  assert.equal(byLine(once)["paragraph:The reader types here."], at["paragraph:The reader types here."], "back: its id");
  const again = read(`${FULL}\nThe reader types here.\n`);
  const ids = again.ids.filter((_, ordinal) => line(again, ordinal) === "paragraph:The reader types here.");
  assert.equal(ids.length, 2);
  assert.ok(ids.includes(at["paragraph:The reader types here."]) && new Set(again.ids).size === again.ids.length, "one of them its id, the other a new one, no id twice");
}
{
  // The reader's own deletion is none of those (C3b's second review): a block their commit took out (put), an Agent's old copy
  // of the file then writing it back as it was, is a new one, as before `revived`: the reader's page holds the block it took
  // out in its undo, which puts it back by that id (two blocks of one id on the page, the second's words never written). And
  // a block put back so once (its id again), then taken out by the reader, the same: what was noted of it is spent.
  const own = markdownFormat({ adapter: { view, put, normalForm }, optionsOf: (slug) => (slug === DOC ? options : null), idsDirectory: path.join(temporary, "ids-own"), write: (file, text) => fs.writeFile(file, text) });
  const idOf = (shown, words) => shown.view.ids[shown.view.units.findIndex((unit) => shown.view.md.slice(unit.start, unit.end).startsWith(words))];
  const deleted = async (file, shown, words) => {
    const id = idOf(shown, words);
    const text = shown.text.replace(new RegExp(`<p data-block-id="${id}">[^<]*</p>\\n`), "");
    assert.notEqual(text, shown.text, `${words}: on the page`);
    const out = await own.put(file, shown, text, DOC, { removed: new Map() });
    assert.ok(out.file && !out.file.includes(words), `the reader's commit takes ${words} out`);
    own.written(DOC, out.file, true);
    await own.kept(DOC);
    own.view(out.file, DOC, { file: true });
    return { id, file: out.file };
  };
  const FULL = "# Title\n\nAn opening paragraph.\n\nThe reader deletes this one.\n\nThe last paragraph.\n";
  const opened = own.view(FULL, DOC, { file: true });
  await own.kept(DOC);
  const agent = `${FULL}\nAn Agent's paragraph.\n`;
  const first = own.view(agent, DOC, { file: true }); // (an Agent's write first: the newest matched to the version before)
  await own.kept(DOC);
  own.review.beyond(FULL, opened.view.ids, agent, DOC); // (its review read: the newest's facts worked out, as in the service)
  const { id } = await deleted(agent, first, "The reader deletes this one.");
  const old = own.view(`${agent}\nAnother of the Agent's.\n`, DOC, { file: true });
  assert.ok(idOf(old, "The reader deletes this one.") && idOf(old, "The reader deletes this one.") !== id, `an old copy puts back what the reader deleted: a new id (${id})`);
  assert.equal(idOf(old, "An Agent's paragraph."), idOf(first, "An Agent's paragraph."), "the rest as matched");
  // Taken out by the Agent, put back (its id again), then deleted by the reader, an old copy again: a new id.
  const LIST = "# Title\n\nAn opening paragraph.\n\nThe Agent moves this one.\n\nThe last paragraph.\n";
  const start = own.view(LIST, DOC, { file: true });
  const moved = idOf(start, "The Agent moves this one.");
  own.view(LIST.replace("The Agent moves this one.\n\n", ""), DOC, { file: true });
  const back = own.view(`${LIST}\nAn Agent's paragraph.\n`, DOC, { file: true });
  assert.equal(idOf(back, "The Agent moves this one."), moved, "taken out and put back by the Agent: its id");
  await own.kept(DOC);
  await deleted(`${LIST}\nAn Agent's paragraph.\n`, back, "The Agent moves this one.");
  const older = own.view(`${LIST}\nAn Agent's paragraph.\n\nAnother of the Agent's.\n`, DOC, { file: true });
  assert.ok(idOf(older, "The Agent moves this one.") !== moved, "then deleted by the reader, an old copy putting it back: a new id");
}

await service.drain();

// ---------- a write's ids: published with its file, or dropped as a whole (written-window; GPT S2-10, S4-6) ----------
// What a write keeps before the file is written (put, properties, resplice: the table, the view of the text, what its pages
// see) is the file's from the moment it lands, and none of it when it does not: the table as it was, no view of its text
// left with its ids (S2-10a: a text the table already had, written back with other ids by blocks made anew), however it
// failed (S2-10b: its table's own write failing, the file never tried); a property changed or a link written again keeps
// the new text's Markdown as the newest's, as a commit's write does, so that what someone else writes next is matched to it
// (S2-10c). Each read the same by this instance and by one made anew on the table on disk (a server started again).
{
  const idsHere = path.join(temporary, "ids-published");
  let failing = false; // the table's next write fails (the disk full)
  const made = () => markdownFormat({
    adapter: { view, put, normalForm, properties: editProperties },
    optionsOf: (slug) => (slug === DOC ? options : null),
    idsDirectory: idsHere,
    write: async (file, text) => {
      if (failing) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
      await fs.writeFile(file, text);
    },
  });
  const blockIds = (shown) => shown.view.ids;
  const tableOf = async () => JSON.parse(await fs.readFile(path.join(idsHere, `${DOC}.json`), "utf8")).versions;
  const A = "# T\n\nOne paragraph, the first.\n\nTwo paragraph, the second.\n";
  const B = "# T\n\nOne paragraph, the first.\n\nTwo paragraph, the second, changed.\n";
  // S2-10a: the file at B, A before it; a commit's put writes A's bytes back with the second paragraph made anew (another
  // id), its write refused. A read as A's: A's own ids, here and in an instance made anew.
  {
    const f = made();
    const a = f.view(A, DOC, { file: true });
    await f.kept(DOC);
    const b = f.view(B, DOC, { file: true });
    await f.kept(DOC);
    const two = b.view.ids[1];
    const text = b.text.replace(`<p data-block-id="${two}">Two paragraph, the second, changed.</p>`, `<p data-block-id="zz000001">Two paragraph, the second.</p>`);
    assert.notEqual(text, b.text);
    const out = await f.put(B, b, text, DOC, { removed: new Map() });
    assert.equal(out.file, A, "the put writes A's bytes");
    f.written(DOC, out.file, false);
    await f.kept(DOC);
    assert.deepEqual(blockIds(f.view(A, DOC)), blockIds(a), "S2-10a: A's own ids, not the refused write's");
    assert.deepEqual(blockIds(made().view(A, DOC)), blockIds(a), "the same in an instance made anew");
    assert.equal(f.lastHash(DOC), hashOf(B), "B the newest still");
  }
  // S2-10b: the table's write fails as a put keeps its ids (the file never tried): nothing of it kept. The newest B still (its
  // Markdown the reference), what someone else writes next matched to B, here and anew.
  {
    await fs.rm(idsHere, { recursive: true, force: true });
    const f = made();
    const b = f.view(B, DOC, { file: true });
    await f.kept(DOC);
    const text = b.text.replace("Two paragraph, the second, changed.", "Two paragraph, the second, changed again.");
    failing = true;
    await assert.rejects(f.put(B, b, text, DOC, { removed: new Map() }), /no space left/, "the put refused with its table's write");
    failing = false;
    await f.kept(DOC); // (its table's writes settled: one made anew reads it whole)
    assert.equal(f.lastHash(DOC), hashOf(B), "S2-10b: B the newest, not the text never written");
    assert.deepEqual((await tableOf()).map((entry) => entry.hash), [hashOf(B)], "the table on disk as it was");
    const theirs = B.replace("One paragraph, the first.", "One paragraph, the first, theirs.");
    const hot = blockIds(f.view(theirs, DOC));
    assert.deepEqual(hot, blockIds(b), "someone else's text matched to B: every block its id");
    assert.deepEqual(blockIds(made().view(theirs, DOC)), hot, "S2-10b: the same anew");
    // The next put (the commit tried again) starts from B: its write refused, the table goes back to B alone, never to the
    // text the failed one kept.
    const next = await f.put(B, b, b.text.replace("One paragraph, the first.", "One paragraph, the first, mine."), DOC, { removed: new Map() });
    f.written(DOC, next.file, false);
    await f.kept(DOC);
    assert.deepEqual([f.lastHash(DOC), (await tableOf()).map((entry) => entry.hash)], [hashOf(B), [hashOf(B)]], "B alone, in memory and on disk");
  }
  // S2-10c: a property changed, then the body changed outside before any read of the property's file; and a link's address
  // written again, the same. Every block keeps its id, here and anew.
  {
    await fs.rm(idsHere, { recursive: true, force: true });
    const NOTE = "---\ntitle: 笔记\nstatus: 在读\n---\n\nAlpha paragraph here, with a few words.\n\nBeta paragraph here, with a few more words.\n";
    const f = made();
    const first = f.view(NOTE, DOC, { file: true });
    await f.kept(DOC);
    const out = await f.properties(NOTE, DOC, { hash: frontMatterOf(NOTE).hash, op: "text", at: [1, 0], text: "读完" });
    assert.ok(out.file && !out.refused && out.file !== NOTE, JSON.stringify(out));
    f.written(DOC, out.file, true);
    await f.kept(DOC);
    assert.equal((await tableOf()).at(-1).source, out.file, "S2-10c: the property's file the newest, its Markdown kept");
    const theirs = out.file.replace("Beta paragraph here, with a few more words.", "Beta paragraph here, with a few more words, theirs.");
    const anew = made(); // a server started again before anyone read their write
    anew.lastHash(DOC); // (its table read now, as it was on disk then)
    const hot = blockIds(f.view(theirs, DOC, { file: true }));
    assert.deepEqual(hot, blockIds(first), `their body change after a property: every block its id: ${hot} ${blockIds(first)}`);
    assert.deepEqual(blockIds(anew.view(theirs, DOC)), hot, "S2-10c: the same anew (a property)");
    // A link's address written again (stage P4b's resplice), then someone else's change of the body.
    await fs.rm(idsHere, { recursive: true, force: true });
    const LINKS = "# T\n\nSee [the plan](old.md) for more, with words.\n\nAnother paragraph here, with words.\n";
    const g = made();
    const before = g.view(LINKS, DOC, { file: true });
    await g.kept(DOC);
    const at = LINKS.indexOf("old.md");
    const relinked = LINKS.replace("old.md", "new-name.md");
    await g.resplice(LINKS, relinked, [{ start: at, end: at + "old.md".length, after: "new-name.md" }], DOC);
    g.written(DOC, relinked, true);
    await g.kept(DOC);
    assert.equal((await tableOf()).at(-1).source, relinked, "the relinked file the newest, its Markdown kept");
    const changed = relinked.replace("Another paragraph here, with words.", "Another paragraph here, with words, theirs.");
    const again = made();
    again.lastHash(DOC);
    const linkedIds = blockIds(g.view(changed, DOC, { file: true }));
    assert.deepEqual(linkedIds, blockIds(before), "their body change after a link written again: every block its id");
    assert.deepEqual(blockIds(again.view(changed, DOC)), linkedIds, "S2-10c: the same anew (a link)");
  }
}

// ---------- a text whose ids an earlier version of Gallery kept, read into other units since (ids.mjs rereadIds; 0.5.5) ----------
{
  const reader = () => markdownFormat({ idsFileOf: (slug) => path.join(temporary, "reread", slug, "versions.json"), write: (file, text) => fs.writeFile(file, text), adapter: { view, put, properties: editProperties, frontMatter: frontMatterOf }, optionsOf: () => options });
  const kept = async (md, ids, extra = {}) => {
    await fs.mkdir(path.join(temporary, "reread", DOC), { recursive: true });
    await fs.writeFile(path.join(temporary, "reread", DOC, "versions.json"), JSON.stringify({ version: 1, versions: [{ hash: hashOf(md), ids, ...extra, source: md }] }));
  };
  const id = (name) => `k${hashOf(name).replace(/[^a-z0-9]/g, "").slice(-7)}`;
  // The ids of `md` as the page it is served as has them, and each by its unit's first line.
  const read = (md) => reader().review.ids(md, DOC);
  const named = (ids, md) => view(md, options).units.map((unit, ordinal) => [md.slice(unit.start, unit.end).split("\n")[0], ids[ordinal]]);
  // Callouts with a title in a folder that is no vault: quotes before, the title's line a paragraph of its own where a blank line (or
  // nothing) comes after it, one with the words under it otherwise. Every block after them its own id, as every block in them.
  const TITLES = "一\n\n> [!info]- 标题\n>\n> 二\n\n> [!tip] 只有标题\n\n三\n\n> [!WARNING] 标题\n> 四\n\n- 五\n\n  > [!注意]\n  >\n  > 六\n\n七\n";
  const before = ["一", "info", "info的标题", "二", "tip", "tip的标题", "三", "warn", "四", "列表", "五", "注意", "注意的标题", "六", "七"];
  assert.equal(before.length, view(TITLES, options).units.length + 3, "three paragraphs of a title alone");
  await kept(TITLES, before.map(id));
  const made = read(TITLES);
  assert.deepEqual(Object.fromEntries(named(made, TITLES).filter(([line]) => ["一", "二", "三", "七"].includes(line) || line.startsWith("> [!"))), Object.fromEntries([["一", "一"], ["> [!info]- 标题", "info"], ["二", "二"], ["> [!tip] 只有标题", "tip"], ["三", "三"], ["> [!WARNING] 标题", "warn"], ["> [!注意]", "注意"], ["七", "七"]].map(([line, name]) => [line, id(name)])), "each block the id it had");
  assert.ok(["info的标题", "tip的标题", "注意的标题"].every((name) => !made.includes(id(name))), "a title's paragraph is none now: its id no other block's");
  // A fold read of tags that were blocks of their own before: how many units it was is not known. The blocks before it and after it
  // theirs, those in it ids of their own (none kept: not a neighbour's), the same each time.
  const FOLD = "一\n\n<details><summary>标题</summary>二</details>\n\n三\n\n> [!info] 标题\n> 四\n\n五\n";
  await kept(FOLD, ["一", "标签", "二", "标签完", "又一个", "三", "引用", "四", "五"].map(id));
  const [folded, again] = [read(FOLD), read(FOLD)];
  const of = Object.fromEntries(named(folded, FOLD));
  assert.deepEqual([of["一"], of["<details><summary>标题</summary>二</details>"], of["五"]], [id("一"), id("标签"), id("五")], "before it, it and after the last so read: their own");
  assert.ok([of["二"], of["三"]].every((each) => /^[a-z][a-z0-9]{7}$/.test(each) && !["二", "标签完", "又一个", "三", "引用", "四"].map(id).includes(each)), `in between: no neighbour's (${JSON.stringify(of)})`);
  assert.deepEqual(again, folded, "the same each time");
  // So with a container between two lines of colons, but that what its lines were is known: one paragraph with the words under them, or
  // paragraphs of their own. It has its opening's, each block that was one then its own, wherever it stands.
  const COLONS = "一\n\n::: tip 标题\n二\n:::\n\n三\n\n::: details 折\n\n四\n\n:::\n\n五\n";
  await kept(COLONS, ["一", "提示一段", "三", "折的开头", "四", "折的收尾", "五"].map(id));
  const boxes = read(COLONS);
  const at = Object.fromEntries(named(boxes, COLONS));
  assert.deepEqual([at["一"], at["::: tip 标题"], at["三"], at["::: details 折"], at["四"], at["五"]], ["一", "提示一段", "三", "折的开头", "四", "五"].map(id), "each its own, between them too");
  assert.ok(/^[a-z][a-z0-9]{7}$/.test(at["二"]) && !["提示一段", "三", "折的开头", "四", "折的收尾"].map(id).includes(at["二"]), `the words that were no block: no neighbour's: ${JSON.stringify(at)}`);
  assert.deepEqual(read(COLONS), boxes, "the same each time");
  // A page's version from then on: as they are, however many (its table says what it read).
  const shown = reader();
  const first = shown.view(COLONS, DOC, { file: true }).view.ids;
  assert.deepEqual(first, boxes, "read as the file");
  await shown.kept(DOC);
  const stored = JSON.parse(await fs.readFile(path.join(temporary, "reread", DOC, "versions.json"), "utf8")).versions.at(-1);
  assert.deepEqual([stored.ids, stored.read], [boxes, 3], "kept so");
  assert.deepEqual(read(COLONS), boxes, "and read again as they are");
  assert.deepEqual(reader().review.view(COLONS, DOC, ["一", "提示一段", "三", "折的开头", "四", "折的收尾", "五"].map(id)).ids, boxes, "a review's version of the same text, its ids kept before: the same");
  // With callouts of a title and a container in a list too; and where as many ids are not kept as there were units: as with a fold.
  const MIXED = "一\n\n> [!info] 标题\n>\n> 二\n\n三\n\n- 项\n\n  ::: tip\n  四\n  :::\n\n  > [!NOTE]\n  > 五\n\n六\n\n::: warning 尾\n七\n\n:::\n\n八\n";
  const MIXED_WAS = ["一", "引用", "引用的标题", "二", "三", "列表", "项", "提示一段", "注", "五", "六", "尾和七", "收尾", "八"];
  await kept(MIXED, MIXED_WAS.map(id));
  const mixed = Object.fromEntries(named(read(MIXED), MIXED));
  assert.deepEqual(["一", "> [!info] 标题", "二", "三", "::: tip", "> [!NOTE]", "六", "::: warning 尾", "八"].map((line) => mixed[line]), ["一", "引用", "二", "三", "提示一段", "注", "六", "尾和七", "八"].map(id), "each its own");
  await kept(MIXED, [...MIXED_WAS, "多一个"].map(id));
  const odd = Object.fromEntries(named(read(MIXED), MIXED));
  assert.deepEqual([odd["一"], odd["八"]], [id("一"), id("多一个")], "by their places from the two ends");
  assert.ok(!MIXED_WAS.map(id).includes(odd["六"]), "in between an id of its own");
  // This version's own, as many as the units: as they are.
  await kept(FOLD, folded, { read: 3 });
  assert.deepEqual(read(FOLD), folded, "this version's own: as they are");
  // One written by its indentation: its opening and the lines right under it one paragraph, those after a blank line a block of code (none of those now:
  // an id of their own). What an earlier copy of this version kept (`read` lower) is read again too.
  const MARKED = '一\n\n!!! tip "标题"\n    二\n\n三\n\n??? note "折"\n\n    四\n\n- 项\n\n    !!! info\n        五\n\n六\n';
  const MARKED_WAS = ["一", "提示一段", "三", "折的开头", "折的代码", "列表", "项", "项里一段", "六"];
  for (const extra of [{}, { read: 2 }]) {
    await kept(MARKED, MARKED_WAS.map(id), extra);
    const marked = read(MARKED);
    const its = Object.fromEntries(named(marked, MARKED));
    assert.deepEqual([its["一"], its['!!! tip "标题"'], its["三"], its['??? note "折"'], its["- 项"], its["!!! info"], its["六"]], ["一", "提示一段", "三", "折的开头", "项", "项里一段", "六"].map(id), "each its own");
    assert.ok(["二", "四", "五"].every((line) => /^[a-z][a-z0-9]{7}$/.test(its[line]) && !MARKED_WAS.map(id).includes(its[line])), "what was no such block: no neighbour's");
    assert.deepEqual(read(MARKED), marked, "the same each time");
  }
  // Formulas in the spellings read as blocks since: `$$x$$` alone on its line was a paragraph's words, `\[` … `\]` a paragraph or lines of one, a ```math fence
  // a code block. Every block that was one its own; what was no block, an id of its own.
  const FORMULAS = "一\n\n公式：\n$$x^2$$\n二\n\n\\[\nx^2\n\\]\n\n三\n\n```math\nx^2\n```\n\n$$\nx^2\n$$\n\n- 项\n\n  \\[ x^2 \\]\n\n四\n";
  const FORMULAS_WAS = ["一", "公式那段", "方括号", "三", "围栏", "原来的", "列表", "项", "项的公式", "四"];
  await kept(FORMULAS, FORMULAS_WAS.map(id));
  const formulas = read(FORMULAS);
  const units = view(FORMULAS, options).units;
  const by = (type, nth = 0) => formulas[units.map((unit, ordinal) => (unit.type === type ? ordinal : -1)).filter((ordinal) => ordinal >= 0)[nth]];
  assert.deepEqual([by("paragraph"), by("paragraph", 1), by("math", 1), by("paragraph", 3), by("math", 2), by("math", 3), by("list"), by("listItem"), by("math", 4), by("paragraph", 4)], FORMULAS_WAS.map(id), "each its own");
  assert.ok([by("math"), by("paragraph", 2)].every((each) => /^[a-z][a-z0-9]{7}$/.test(each) && !FORMULAS_WAS.map(id).includes(each)), "the formula in a paragraph's lines and the words after it: no neighbour's");
  assert.deepEqual(read(FORMULAS), formulas, "the same each time");
  // A closing `$$` beside its TeX, or none: a formula to the file's end before, everything after it in it. The blocks before it and it their own.
  for (const text of ["一\n\n$$\nx^2 $$\n\n二\n\n三\n", "一\n\n$$ x^2\n\n二\n\n三\n"]) {
    await kept(text, ["一", "公式"].map(id));
    const ids = read(text);
    assert.deepEqual([ids.length, ...ids.slice(0, 2)], [4, id("一"), id("公式")], text);
    assert.equal(new Set(ids).size, 4, "each its own");
  }
}

await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
console.log("Checked the shadow ids of a Markdown document matched to the version before after a write outside: blocks left as they were keeping their ids (one changed elsewhere, one put in, one taken out, an item put in a list, two swapped, one moved into a quote), one changed a little keeping its id as a guess, a list keeping its own, ties pairing nothing (twins one of which went, to-dos the same one more of them, two as alike), words not alike and another kind new ids; the table of the new text kept before its version is told, its Markdown kept for the next, the guesses in the page's map, a version of the history kept nowhere, a text seen before its own ids, and a lost table worked out anew.");

import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import nodeFs, { readdirSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { newFileId, newFolderId } from "../../src/core/ids.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { contentEvidence, createFileRegistry, evidenceAt, sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { openRegistryStoreSync } from "../../src/server/registry-store.mjs";
import { sqlite } from "../../src/server/sqlite.mjs";
import { changeOnDisk, recordsOnDisk } from "../registry-records.mjs";

// The FileRegistry where something goes wrong (docs/folders.md "The FileRegistry", "origin.json"): files.db broken and made again of a
// backup hours old, whichever process comes first; a write that fails; another process writing the same folder while a change of it is
// worked out. What is held to is that each document keeps its file id, and with it its history, its notes and what links to it.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-registry-mend-")));
const quiet = { warn() {}, info() {} };
const words = (what) => `# ${what}\n\n${`The words of ${what}. `.repeat(60)}\n`;
const page = (uuid, what) => `<!doctype html><html><head><meta name="gallery:format" content="1"><meta name="gallery:id" content="${uuid}"></head><body><main class="doc-page" data-doc-id="${uuid}"><p>${what.repeat(200)}</p></main></body></html>`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, test, ms = 5000) {
  for (const end = Date.now() + ms; ; await wait(10)) {
    const answer = await test();
    if (answer) return answer;
    if (Date.now() > end) assert.fail(`${what}: not within ${ms} ms`);
  }
}

// A data folder, a folder of notes, and what is done to them; `start` opens a registry as a server does, `command` as a command does.
async function bench(name, options = {}) {
  const base = path.join(temporary, name);
  const [data, root] = [path.join(base, "data"), path.join(base, "notes")];
  await fs.mkdir(data, { recursive: true });
  await fs.mkdir(root, { recursive: true });
  const F = newFolderId();
  const states = createDocumentStates({ data });
  const at = (relative) => (path.isAbsolute(relative) ? relative : path.join(root, ...relative.split("/")));
  const given = { data, rootOf: (id) => (id === F ? root : null), replaced: () => false, referenced: () => false, logger: quiet };
  const start = async (more = {}) => {
    const reg = createFileRegistry({ ...given, states, server: true, ...options, ...more });
    await reg.load();
    return reg;
  };
  const list = async () => new Map((await fs.readdir(root)).filter((each) => /\.(md|html)$/.test(each)).sort().map((each) => [each, each.endsWith(".md") ? "markdown" : "gallery-html"]));
  const read = async (reg, more = {}) => reg.reconcile(F, await list(), { full: true, explicit: new Set(), statOf: (relative) => evidenceAt(at(relative)), readOf: async (relative) => contentEvidence(await fs.readFile(at(relative)), relative), ...more });
  // Written as Gallery and most programs write: another file, renamed into its place.
  const put = async (relative, text) => {
    await fs.writeFile(`${at(relative)}.tmp`, text);
    await fs.rename(`${at(relative)}.tmp`, at(relative));
  };
  const save = async (reg, id, text) => {
    const file = at(reg.get(id).relativePath);
    await put(file, text);
    await reg.written(id, { ...(await evidenceAt(file)), ...contentEvidence(await fs.readFile(file), file) });
  };
  const rename = async (reg, id, to) => {
    await fs.rename(at(reg.get(id).relativePath), at(to));
    await reg.move(id, { relativePath: to });
  };
  const keep = async (id, what = "history") => {
    await fs.mkdir(path.join(data, "documents", id, what), { recursive: true });
    await fs.writeFile(path.join(data, "documents", id, what, "v1.txt"), `of ${id}`);
  };
  const saidAt = (id, relative) => until(`origin.json of ${relative}`, async () => (await states.originOf(id))?.relativePath === relative);
  // files.db no more a database, not a row of it to be read; `backups` false: nor anything it could be made again of.
  const breakIt = async ({ backups = true } = {}) => {
    for (const each of await fs.readdir(data)) {
      if (each === "files.db-wal" || each === "files.db-shm") await fs.rm(path.join(data, each));
      if (!backups && (each.startsWith("files.db.") || each.startsWith("files.json"))) await fs.rm(path.join(data, each), { recursive: true });
    }
    const file = path.join(data, "files.db");
    await fs.writeFile(file, Buffer.alloc((await fs.stat(file)).size));
  };
  // The same under a registry that runs, whose next change finds it: SQLite reads the file anew once another connection has written.
  const breakUnder = async () => {
    const file = path.join(data, "files.db");
    const { DatabaseSync } = sqlite();
    const other = new DatabaseSync(file);
    other.exec("PRAGMA wal_checkpoint(FULL)"); // (all of it in the file itself)
    other.exec("BEGIN IMMEDIATE; INSERT INTO facts VALUES ('written', '1') ON CONFLICT(name) DO UPDATE SET value = value || '1'");
    const handle = await fs.open(file, "r+");
    await handle.write(Buffer.alloc((await handle.stat()).size, 0x5a), 0);
    await handle.close();
    other.exec("COMMIT");
    other.close();
  };
  const lost = () => {
    const store = openRegistryStoreSync({ data, logger: quiet });
    const said = [F, ""].filter((shard) => store.lost(shard));
    void store.close();
    return said;
  };
  return { data, root, F, states, at, given, start, list, read, put, save, rename, keep, saidAt, breakIt, breakUnder, lost };
}

const unread = (b) => readdirSync(b.data).filter((each) => each.startsWith("files.db.unread-")).join();

// ---------- files.db breaks: a command comes before the server ----------
{
  const b = await bench("command-first");
  await b.put("a.md", words("a"));
  await b.put("bare.md", words("bare"));
  let reg = await b.start();
  await b.read(reg);
  const [a, bare] = [reg.at(b.F, "a.md").fileId, reg.at(b.F, "bare.md").fileId];
  await b.keep(a);
  await b.save(reg, a, words("a, saved"));
  await b.saidAt(a, "a.md");
  await reg.close();

  // No backup: only origin.json knows. A registry that has no document states cannot ask it: it takes nothing for mended.
  await b.breakIt({ backups: false });
  const none = createFileRegistry({ ...b.given });
  assert.equal(none.records(b.F).length, 0);
  await none.flush();
  await none.close();
  assert.deepEqual(b.lost(), [b.F, ""], "read by one that cannot ask origin.json: still said to be lost");
  // A command, which opens the document it is given by its path: its id, and its history.
  const command = sharedFileRegistry({ ...b.given });
  assert.equal(command.at(b.F, "a.md")?.fileId, a, "a command: the document it is given has its id");
  assert.equal((await command.register({ folderId: b.F, relativePath: "a.md" })).fileId, a);
  assert.equal(command.get(a).format, "markdown");
  await command.close();
  reg = await b.start();
  await b.read(reg);
  assert.equal(reg.at(b.F, "a.md").fileId, a, "the server after it: the same");
  assert.notEqual(reg.at(b.F, "bare.md").fileId, bare, "one nothing is kept of: a new id");
  assert.equal(reg.records(b.F).length, 2);
  assert.deepEqual(b.lost(), [], "mended");

  // The same by its id alone, before any folder is read.
  await b.saidAt(a, "a.md");
  await reg.close();
  await b.breakIt({ backups: false });
  const byId = sharedFileRegistry({ ...b.given });
  assert.equal(byId.get(a)?.relativePath, "a.md", "asked for by its id");
  await byId.close();
}

// ---------- files.db breaks: the names went to others since the backup ----------
{
  const b = await bench("names");
  const [N1, N2] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  for (const each of ["plan", "diary", "todo", "still"]) await b.put(`${each}.md`, words(each));
  await b.put("one.html", page(N1, "one "));
  let reg = await b.start();
  await b.read(reg);
  const id = Object.fromEntries(["plan.md", "diary.md", "todo.md", "still.md", "one.html"].map((each) => [each.split(".")[0], reg.at(b.F, each).fileId]));
  for (const each of Object.values(id)) await b.keep(each);
  for (const each of ["plan", "diary", "todo", "still"]) await b.save(reg, id[each], words(`${each}, saved`));
  await b.save(reg, id.one, page(N1, "one, saved "));
  await reg.close(); // (the day's backup)
  assert.ok((await fs.readdir(b.data)).some((each) => each.startsWith("files.db.backup-")));

  reg = await b.start();
  await b.read(reg);
  await b.rename(reg, id.plan, "plan 2026.md");
  await b.save(reg, id.plan, words("plan, written on"));
  await b.rename(reg, id.todo, "todo old.md");
  await b.rename(reg, id.diary, "todo.md"); // the name given to another
  await b.save(reg, id.todo, words("todo, written on"));
  await b.save(reg, id.diary, words("diary, written on"));
  await b.rename(reg, id.one, "first.html");
  // What was made since, where one that is known was: its own id.
  await b.put("plan.md", words("another plan"));
  await b.read(reg);
  const second = reg.at(b.F, "plan.md").fileId;
  await b.keep(second);
  await b.save(reg, second, words("another plan, saved"));
  const now = { "plan 2026.md": id.plan, "todo old.md": id.todo, "todo.md": id.diary, "still.md": id.still, "first.html": id.one, "plan.md": second };
  for (const [relative, each] of Object.entries(now)) await b.saidAt(each, relative);
  await reg.close();

  await b.breakIt();
  const command = sharedFileRegistry({ ...b.given });
  for (const [relative, each] of Object.entries(now)) assert.equal(command.at(b.F, relative)?.fileId, each, `a command, before the folder is read again: ${relative}`);
  await command.close();
  reg = await b.start();
  await b.read(reg);
  for (const [relative, each] of Object.entries(now)) assert.equal(reg.at(b.F, relative)?.fileId, each, `the server: ${relative} has its own history`);
  assert.deepEqual(reg.records(b.F).map((each) => each.state), Object.keys(now).map(() => "present"), "and no record besides");
  await reg.close();

  // Another document at the path one was said to be at (another Native ID): not taken for it.
  await b.breakIt({ backups: false });
  await fs.rm(b.at("first.html"));
  await b.put("first.html", page(N2, "another "));
  reg = await b.start();
  assert.equal(reg.get(id.one).state, "missing", "another document there now");
  await b.read(reg);
  assert.notEqual(reg.at(b.F, "first.html").fileId, id.one);
  assert.equal(reg.at(b.F, "todo.md").fileId, id.diary);
  await reg.close();
}

// ---------- files.db breaks: a name nothing kept had, an old file put in another's place, one forgotten ----------
{
  const b = await bench("contested");
  for (const each of ["kept", "bare", "copied", "other", "forgotten"]) await b.put(`${each}.md`, words(each));
  let reg = await b.start();
  await b.read(reg);
  const id = Object.fromEntries(["kept", "bare", "copied", "other", "forgotten"].map((each) => [each, reg.at(b.F, `${each}.md`).fileId]));
  for (const each of ["kept", "copied"]) {
    await b.keep(id[each]);
    await b.save(reg, id[each], words(`${each}, saved`));
  }
  await b.saidAt(id.copied, "copied.md");
  await reg.close(); // (the day's backup)
  reg = await b.start();
  await b.read(reg);
  // Another document's name since, whose file is gone and of which nothing is kept.
  await fs.rm(b.at("bare.md"));
  await b.read(reg);
  await b.rename(reg, id.kept, "bare.md");
  await b.saidAt(id.kept, "bare.md");
  // A document goes on in another file; the one it was in at the backup is put in another document's place.
  await fs.copyFile(b.at("copied.md"), b.at("copied on.md"));
  await reg.move(id.copied, { relativePath: "copied on.md" });
  await fs.rename(b.at("copied.md"), b.at("other.md"));
  await b.put("copied on.md", words("copied, written on"));
  await b.saidAt(id.copied, "copied on.md");
  await reg.forget(id.forgotten);
  await fs.rm(b.at("forgotten.md"));

  const there = (of, relative) => of.records(b.F).filter((each) => each.state === "present" && each.relativePath === relative).map((each) => each.fileId);
  await reg.close();
  await b.breakIt();
  const command = sharedFileRegistry({ ...b.given });
  assert.deepEqual(there(command, "bare.md"), [id.kept], "one present record of a file: the one said there last");
  assert.equal(command.get(id.bare).state, "missing");
  await command.close();
  reg = await b.start();
  await b.read(reg);
  assert.deepEqual(there(reg, "bare.md"), [id.kept]);
  assert.equal(reg.at(b.F, "copied on.md").fileId, id.copied, "the document where it is said to be");
  assert.equal(reg.at(b.F, "other.md").fileId, id.other, "not where the file of the backup went: another's place");
  // (Forgotten since the backup, nothing kept of it: known again, its file gone.)
  assert.equal(reg.get(id.forgotten).state, "missing");

  // Broken while the server runs: what it took out stays out, though the backup has it.
  await reg.forget(id.forgotten);
  const before = unread(b);
  await b.breakUnder();
  await reg.update(id.kept, { format: "text" });
  assert.notEqual(unread(b), before, "found broken, set aside");
  await b.read(reg);
  assert.equal(reg.get(id.forgotten), null, "forgotten, not back");
  await reg.close();
  assert.equal(recordsOnDisk(b.data, b.F)[id.forgotten], undefined, "nor on the disk");
}

// ---------- files.db breaks: what the reader decided since the backup stays decided ----------
{
  const b = await bench("decided");
  await b.put("a.md", words("a"));
  await b.put("k.md", words("k"));
  let reg = await b.start();
  await b.read(reg);
  const a = reg.at(b.F, "a.md").fileId;
  await b.keep(a);
  await b.save(reg, a, words("a, saved"));
  await fs.rm(b.at("a.md"));
  await b.put("new.md", words("written anew"));
  await b.read(reg);
  const x = reg.at(b.F, "new.md").fileId;
  await b.keep(x, "changes");
  await b.saidAt(a, "a.md");
  await reg.close(); // (the backup: two records)
  reg = await b.start();
  await b.read(reg);
  await reg.merge(x, a); // 待确认: new.md is a.md's
  await b.saidAt(a, "new.md");

  // Broken while the server runs, the next change finds it.
  await b.breakUnder();
  const k = reg.at(b.F, "k.md").fileId;
  await reg.update(k, { format: "text" });
  assert.notEqual(unread(b), "", "found broken, set aside");
  await reg.update(k, { format: "markdown" });
  await reg.flush();
  assert.deepEqual(b.lost(), [], "all of it written back, nothing lost any more");
  await b.read(reg);
  const told = (of) => of.records(b.F).map((each) => [each.relativePath, each.state, each.fileId]).sort(([p], [q]) => (p < q ? -1 : 1));
  assert.deepEqual(told(reg), [["k.md", "present", k], ["new.md", "present", a]], "the server that runs: as it was");
  assert.equal(reg.resolve(x), a, "the id merged names it still");
  await reg.close();
  reg = await b.start();
  await b.read(reg);
  assert.deepEqual(told(reg), [["k.md", "present", k], ["new.md", "present", a]], "and started again");
  await reg.close();

  // Broken while none runs: made again of the backup of before.
  await b.saidAt(a, "new.md");
  await b.breakIt();
  reg = await b.start();
  await b.read(reg);
  assert.deepEqual(told(reg), [["k.md", "present", k], ["new.md", "present", a]], "the decision is in origin.json");
  assert.equal(reg.resolve(x), a);
  await reg.close();
}

// ---------- files.db breaks: a file taken to another folder, and one opened by itself ----------
{
  const b = await bench("places");
  const G = newFolderId();
  const other = path.join(temporary, "places", "other");
  await fs.mkdir(other, { recursive: true });
  const rootOf = (id) => (id === b.F ? b.root : id === G ? other : null);
  const alone = path.join(temporary, "places", "alone.md");
  await b.put("m.md", words("m"));
  await b.put(alone, words("alone"));
  let reg = await b.start({ rootOf });
  await b.read(reg);
  const m = reg.at(b.F, "m.md").fileId;
  const l = (await reg.register({ relativePath: alone, format: "markdown", evidence: await evidenceAt(alone) })).fileId;
  await reg.register({ folderId: G, relativePath: "there.md", format: "markdown" });
  await b.keep(m);
  await b.keep(l);
  await b.save(reg, m, words("m, saved"));
  await b.saidAt(m, "m.md");
  await reg.close();
  reg = await b.start({ rootOf });
  await fs.rename(b.at("m.md"), path.join(other, "m.md"));
  await reg.move(m, { folderId: G, relativePath: "m.md" });
  const renamed = path.join(temporary, "places", "alone, renamed.md");
  await fs.rename(alone, renamed);
  await reg.move(l, { relativePath: renamed });
  await until("said to be in the other folder", async () => (await b.states.originOf(m))?.folderId === G);
  await b.saidAt(l, renamed);
  await reg.close();
  for (const backups of [true, false]) {
    await b.breakIt({ backups });
    const command = sharedFileRegistry({ ...b.given, rootOf });
    assert.equal(command.get(m)?.folderId, G, `by its id: in the other folder (a backup: ${backups})`);
    assert.equal(command.at(null, renamed)?.fileId, l, "the file opened by itself: its id");
    assert.equal(command.get(l).format, "markdown");
    await command.close();
    reg = await b.start({ rootOf });
    assert.deepEqual([reg.at(b.F, "m.md"), reg.at(G, "m.md")?.fileId, reg.at(null, renamed)?.fileId, reg.records(null).length], [null, m, l, 1], "the server: the same");
    await b.saidAt(l, renamed);
    await reg.close();
  }
}

// ---------- files.db breaks: a document whose file is gone, and one that came back ----------
{
  const DAY = 24 * 60 * 60 * 1000;
  const b = await bench("gone");
  const G = newFolderId();
  const other = path.join(temporary, "gone", "other");
  await fs.mkdir(other, { recursive: true });
  const rootOf = (id) => (id === b.F ? b.root : id === G ? other : null);
  const readBoth = async (reg) => {
    await b.read(reg);
    const there = new Map((await fs.readdir(other)).map((each) => [each, "markdown"]));
    await reg.reconcile(G, there, { full: true, explicit: new Set(), statOf: (each) => evidenceAt(path.join(other, each)), readOf: async (each) => contentEvidence(await fs.readFile(path.join(other, each)), each) });
  };
  const said = (id, test) => until(`origin.json of ${id}`, async () => test((await b.states.originOf(id)) ?? {}));
  await b.put("plan.md", words("plan"));
  await b.put("letter.md", words("letter"));
  await b.put(path.join(other, "draft.md"), words("draft"));
  let reg = await b.start({ rootOf });
  await readBoth(reg);
  const [plan, letter, draft] = [reg.at(b.F, "plan.md").fileId, reg.at(b.F, "letter.md").fileId, reg.at(G, "draft.md").fileId];
  for (const id of [plan, letter]) await b.keep(id);
  await b.save(reg, plan, words("plan, saved"));
  await b.save(reg, letter, words("letter, saved"));
  await reg.close(); // (the day's backup)

  // Renamed since and deleted outside, a file nothing is kept of put there from another folder; renamed and put in Gallery's trash, a new
  // file made there. Neither document is given the file that has its name now.
  reg = await b.start({ rootOf });
  await b.rename(reg, plan, "final.md");
  await b.rename(reg, letter, "sent.md");
  await b.saidAt(plan, "final.md");
  assert.equal((await b.states.originOf(plan)).missing, null, "its file there: said so");
  await fs.rm(b.at("final.md"));
  await fs.rename(b.at("sent.md"), path.join(temporary, "gone", "t-1"));
  await reg.update(letter, { state: "missing", trashed: "t-1" });
  await readBoth(reg);
  await fs.rename(path.join(other, "draft.md"), b.at("final.md"));
  await reg.move(draft, { folderId: b.F, relativePath: "final.md" });
  await b.put("sent.md", words("another letter"));
  await readBoth(reg);
  assert.deepEqual([reg.at(b.F, "final.md").fileId, reg.get(plan).state], [draft, "missing"]);
  await said(plan, ({ missing }) => missing === reg.get(plan).missingSince);
  await said(letter, ({ trashed }) => trashed === "t-1");
  await reg.close();
  await b.breakIt();
  reg = await b.start({ rootOf });
  await readBoth(reg);
  const told = (id) => (({ relativePath, state, trashed }) => [relativePath, state, trashed])(reg.get(id));
  assert.deepEqual(told(plan), ["final.md", "missing", undefined], "deleted: not in the file that has its name now");
  assert.equal(reg.at(b.F, "final.md").fileId, draft, "which is who it was");
  assert.deepEqual(told(letter), ["sent.md", "missing", "t-1"], "in Gallery's trash still");
  assert.ok(![letter, plan].includes(reg.at(b.F, "sent.md").fileId), "and the new file its own");
  await reg.close();

  // No backup, two documents of one path, the one deleted 40 days ago said last (a folder taken to another place has them all said again).
  const c = await bench("one-path");
  await c.put("p.md", words("p of then"));
  let own = await c.start({ now: () => Date.now() - 40 * DAY });
  await c.read(own);
  const then = own.at(c.F, "p.md").fileId;
  await c.keep(then);
  await c.save(own, then, words("p of then, saved"));
  await fs.rm(c.at("p.md"));
  await c.read(own);
  const since = own.get(then).missingSince;
  await own.close();
  await c.put("p.md", words("p of now"));
  own = await c.start();
  await c.read(own);
  const today = own.at(c.F, "p.md").fileId;
  assert.notEqual(today, then);
  await c.keep(today);
  await c.save(own, today, words("p of now, saved"));
  await c.saidAt(today, "p.md");
  await own.close();
  const file = path.join(c.data, "documents", then, "origin.json");
  const origin = JSON.parse(await fs.readFile(file, "utf8"));
  await fs.writeFile(file, JSON.stringify({ ...origin, at: new Date(Date.now() + 1000).toISOString() }));
  await c.breakIt({ backups: false });
  own = await c.start();
  assert.deepEqual([own.get(then).state, own.get(then).missingSince], ["missing", since], "gone since then, not since the store broke");
  await c.read(own);
  assert.equal(own.at(c.F, "p.md").fileId, today, "the file is the document's of now");

  // Given back at its own path since the backup (待确认), the backup saying it gone 40 days ago: there, under its id.
  await own.close(); // (the day's backup: `then` missing, `today` there)
  own = await c.start();
  await c.read(own);
  await own.merge(today, then);
  await until("said to be there", async () => (({ missing, merged }) => missing === null && merged?.includes(today))((await c.states.originOf(then)) ?? {}));
  await own.close();
  await c.breakIt();
  own = await c.start();
  await c.read(own);
  assert.deepEqual([own.at(c.F, "p.md").fileId, own.get(then).state, own.resolve(today)], [then, "present", then], "what the reader decided, not a third id");
  await own.close();

  // An origin.json of an older Gallery does not say whether the file is there: there where one is. Of a file that is there it is not written again.
  const old = await bench("old-origins");
  for (const each of ["is.md", "was.md"]) await old.put(each, words(each));
  own = await old.start();
  await old.read(own);
  const [is, was] = ["is.md", "was.md"].map((each) => own.at(old.F, each).fileId);
  for (const id of [is, was]) await old.keep(id);
  await old.save(own, is, words("is, saved"));
  await old.save(own, was, words("was, saved"));
  await old.saidAt(is, "is.md");
  await old.saidAt(was, "was.md");
  await own.close();
  const texts = new Map();
  for (const id of [is, was]) {
    const at = path.join(old.data, "documents", id, "origin.json");
    const { missing, ...before } = JSON.parse(await fs.readFile(at, "utf8"));
    assert.equal(missing, null);
    texts.set(at, JSON.stringify(before));
    await fs.writeFile(at, texts.get(at));
  }
  own = await old.start();
  await old.read(own);
  await own.close();
  for (const [at, text] of texts) assert.equal(await fs.readFile(at, "utf8"), text, "as it was: not written again for the new field");
  await fs.rm(old.at("was.md"));
  await old.breakIt({ backups: false });
  own = await old.start();
  assert.deepEqual([own.get(is).state, own.get(was).state], ["present", "missing"]);
  await own.close();
}

// ---------- files.db breaks: a folder that is not there, a file in the cloud alone ----------
{
  const b = await bench("away");
  const drive = path.join(temporary, "away", "drive");
  await fs.mkdir(drive);
  const alone = path.join(drive, "alone.md");
  const uuid = "3b1f7a52-6a5e-4f0b-9f6e-0d3a5b7c9e11";
  await b.put("p.md", words("p"));
  await b.put("cloud.html", page(uuid, "cloud "));
  await b.put(alone, words("alone"));
  let reg = await b.start();
  await b.read(reg);
  const [p, cloud] = [reg.at(b.F, "p.md").fileId, reg.at(b.F, "cloud.html").fileId];
  const l = (await reg.register({ relativePath: alone, format: "markdown", evidence: await evidenceAt(alone) })).fileId;
  for (const id of [p, cloud, l]) await b.keep(id);
  await b.save(reg, p, words("p, saved"));
  await b.save(reg, cloud, page(uuid, "cloud, saved "));
  await b.save(reg, l, words("alone, saved"));
  await b.saidAt(l, alone);
  await reg.close();

  // The drives they are on are away while the records are made again, and there again 40 days later: their files are the documents'.
  await fs.rename(b.root, `${b.root}, away`);
  await fs.rename(drive, `${drive}, away`);
  await b.breakIt({ backups: false });
  reg = await b.start();
  assert.deepEqual([p, cloud, l].map((id) => reg.get(id)?.state), ["present", "present", "present"], "of files that cannot be looked at: not said to be gone");
  await reg.close();
  await fs.rename(`${b.root}, away`, b.root);
  await fs.rename(`${drive}, away`, drive);
  reg = await b.start({ now: () => Date.now() + 40 * 24 * 60 * 60 * 1000 });
  await b.read(reg);
  assert.deepEqual([reg.at(b.F, "p.md").fileId, reg.at(null, alone)?.fileId], [p, l]);
  await reg.close();

  // A page only in the cloud (its size, no block on the disk) is not read: that would fetch it.
  await b.saidAt(cloud, "cloud.html");
  await b.breakIt({ backups: false });
  const { statSync, readFileSync } = nodeFs;
  const fetched = [];
  nodeFs.statSync = (file, ...rest) => {
    const stat = statSync(file, ...rest);
    if (/cloud\.html$/.test(file)) stat.blocks = typeof stat.blocks === "bigint" ? 0n : 0;
    return stat;
  };
  nodeFs.readFileSync = (file, ...rest) => {
    if (/\.html$/.test(file)) fetched.push(path.basename(file));
    return readFileSync(file, ...rest);
  };
  syncBuiltinESMExports();
  try {
    reg = await b.start();
    assert.deepEqual([reg.get(cloud).state, fetched], ["present", []]);
  } finally {
    Object.assign(nodeFs, { statSync, readFileSync });
    syncBuiltinESMExports();
  }
  await reg.close();
}

// ---------- origin.json written by two processes: the last word is of the place that is so ----------
{
  // A command takes a rename in and keeps the first thing of the document; the server, which looks at documents/ then, knows the old name alone.
  const b = await bench("two-say", { pace: { kept: 150 } });
  for (const each of ["a.md", "z.md"]) await b.put(each, words(each));
  let reg = await b.start();
  await b.read(reg);
  const a = reg.at(b.F, "a.md").fileId;
  await reg.flush();
  await wait(1100); // (the server has looked lately, and not since)
  reg.records(b.F);
  const command = sharedFileRegistry({ ...b.given });
  await fs.rename(b.at("a.md"), b.at("b.md"));
  await b.read(command);
  await b.keep(a, "annotations");
  await b.save(command, a, words("a, by a command"));
  await command.close();
  await b.saidAt(a, "b.md");
  await wait(600); // (several looks of the server's)
  assert.equal((await b.states.originOf(a)).relativePath, "b.md", "the server does not say the name of before again");
  await reg.close();

  // The server said a.md, a command then b.md; the server takes the file back to a.md: said, though it is what the server said last.
  const c = await bench("said-again", { pace: { kept: 3_600_000 } });
  for (const each of ["a.md", "z.md"]) await c.put(each, words(each));
  reg = await c.start();
  await c.read(reg);
  const d = reg.at(c.F, "a.md").fileId;
  await c.keep(d);
  await c.save(reg, d, words("a, saved"));
  await c.saidAt(d, "a.md");
  await fs.rename(c.at("a.md"), c.at("b.md"));
  const outside = sharedFileRegistry({ ...c.given });
  await c.read(outside);
  await outside.close();
  await c.saidAt(d, "b.md");
  await c.read(reg);
  await c.rename(reg, d, "a.md");
  await c.saidAt(d, "a.md");
  await reg.close();
}

// ---------- what is known of a document is on the disk soon after there is something to lose ----------
{
  const b = await bench("soon", { pace: { kept: 40, backup: 60 } });
  // What 0.5.3 left: a files.json, no backup.
  const [a, c] = [newFileId(), newFileId()];
  const record = (relativePath) => ({ relativePath, format: "markdown", evidence: {}, state: "present", nativeId: null, created: "2026-12-01T00:00:00.000Z", revision: "000000000000" });
  await fs.mkdir(path.join(b.data, "folders", b.F), { recursive: true });
  await fs.writeFile(path.join(b.data, "folders", b.F, "files.json"), JSON.stringify({ version: 1, files: { [a]: record("a.md"), [c]: record("c.md") } }));
  await b.put("a.md", words("a"));
  await b.put("c.md", words("c"));
  await b.keep(c);
  const reg = await b.start();
  await until("the first backup, the server not closed", async () => (await fs.readdir(b.data)).some((each) => each.startsWith("files.db.backup-")));
  await b.saidAt(c, "c.md"); // (kept while no server ran)
  assert.equal(await b.states.originOf(a), null, "nothing kept of it: none");
  // A note written: its folder made, its record not touched.
  await fs.mkdir(b.states.folder(a), { recursive: true });
  await wait(100);
  await fs.writeFile(b.states.for(a).annotations, "[]");
  await b.saidAt(a, "a.md");
  await reg.close();

  // What is merged into a document nothing was kept of: said to be where it is once it has the other's.
  const d = await bench("merged-into", { pace: { kept: 3_600_000 } });
  await d.put("n.md", words("n"));
  await d.put("gone.md", words("gone"));
  const own = await d.start();
  await d.read(own);
  const [n, gone] = [own.at(d.F, "n.md").fileId, own.at(d.F, "gone.md").fileId];
  await fs.rm(d.at("gone.md"));
  await d.read(own);
  await d.keep(n);
  await own.merge(n, gone);
  await d.saidAt(gone, "n.md");
  assert.deepEqual((await d.states.originOf(gone)).merged, [n]);
  await own.close();

  // A file taken from a folder to another: the folder it left is a changed one, its first pass is made (0.5.3 wrote both).
  const e = await bench("left", { pace: { kept: 3_600_000 } });
  const G = newFolderId();
  const other = path.join(temporary, "left", "other");
  await fs.mkdir(other, { recursive: true });
  const rootOf = (id) => (id === e.F ? e.root : id === G ? other : null);
  for (const each of ["goes.md", "stays.md"]) await e.put(each, words(each));
  let both = await e.start({ rootOf });
  await e.read(both);
  const [goes, stays] = [both.at(e.F, "goes.md").fileId, both.at(e.F, "stays.md").fileId];
  await both.close();
  await e.keep(stays); // (a command's note, no server there)
  both = await e.start({ rootOf });
  await fs.rename(e.at("goes.md"), path.join(other, "goes.md"));
  await both.move(goes, { folderId: G, relativePath: "goes.md" });
  await e.saidAt(stays, "stays.md");
  await both.close();
}

// ---------- another process writes the folder while its files are taken in ----------
{
  const record = (relativePath) => ({ relativePath, format: "markdown", evidence: {}, state: "present", nativeId: null, created: new Date().toISOString(), revision: "000000000000" });
  const warned = [];
  let between = null; // done just before a write, once
  let writes = 0;
  const open = (options) => {
    const store = openRegistryStoreSync(options);
    return Object.create(store, { write: { value: async (change) => {
      writes++;
      const now = between;
      between = null;
      await now?.();
      return store.write(change);
    } } });
  };
  const b = await bench("meanwhile", { server: false, open, logger: { warn: (line) => warned.push(line), info() {} } });
  await b.put("known.md", words("known"));
  const reg = await b.start();
  await b.read(reg);
  const known = reg.at(b.F, "known.md").fileId;
  const seen = new Map();
  const look = async () => {
    for (const relative of (await b.list()).keys()) seen.set(relative, reg.at(b.F, relative)?.fileId ?? null);
  };

  // What it wrote is of other files: the change stands, and is written once more.
  for (const each of ["x.md", "y.md"]) await b.put(each, words(each));
  const theirs = newFileId();
  writes = 0;
  between = async () => {
    await look();
    await changeOnDisk(b.data, b.F, (records) => ({ [theirs]: record("elsewhere.md"), [known]: { ...records[known], evidence: { ...records[known].evidence, sha256: "0".repeat(64) } } }));
  };
  await b.read(reg);
  assert.equal(writes, 2);
  assert.deepEqual(warned, [], "nothing made again");
  for (const relative of ["x.md", "y.md"]) assert.equal(reg.at(b.F, relative).fileId, seen.get(relative), `${relative}: the id whoever looked was given`);
  assert.equal(reg.get(theirs).relativePath, "elsewhere.md", "and what the other wrote taken in");
  assert.equal(reg.get(known).evidence.sha256, "0".repeat(64));
  assert.deepEqual(Object.keys(recordsOnDisk(b.data, b.F)).sort(), [known, theirs, seen.get("x.md"), seen.get("y.md")].sort());

  // It took one of the new files itself: made again, its id for that one, the others' as they were given.
  for (const each of ["p.md", "q.md", "r.md"]) await b.put(each, words(each));
  const q = newFileId();
  between = async () => {
    await look();
    await changeOnDisk(b.data, b.F, () => ({ [q]: record("q.md") }));
  };
  await b.put("elsewhere.md", words("elsewhere"));
  await b.read(reg);
  assert.equal(warned.length, 1, "made again");
  assert.equal(reg.at(b.F, "q.md").fileId, q, "the other's record stands");
  for (const relative of ["p.md", "r.md"]) assert.equal(reg.at(b.F, relative).fileId, seen.get(relative), `${relative}: the same id as before it was made again`);
  const records = Object.values(recordsOnDisk(b.data, b.F));
  assert.equal(new Set(records.map((each) => each.relativePath)).size, records.length, "one record a path");

  // A folder written the whole time: taken in all the same.
  for (let count = 0; count < 5; count++) await b.put(`many ${count}.md`, words(`many ${count}`));
  let foreign = 0;
  const again = async () => {
    await changeOnDisk(b.data, b.F, () => ({ [newFileId()]: record(`foreign ${foreign++}.md`) }));
    if (foreign < 60) between = again;
  };
  between = again;
  await b.read(reg);
  assert.ok(foreign >= 60 && reg.at(b.F, "many 4.md"), `another process's writes between, ${foreign} of them`);
  await reg.close();
}

// ---------- a write that fails ----------
{
  let failing = 0;
  const open = (options) => {
    const store = openRegistryStoreSync(options);
    return Object.create(store, { write: { value: async (change) => {
      if (failing > 0 && failing--) throw Object.assign(new Error("database is locked"), { code: "BUSY" });
      return store.write(change);
    } } });
  };
  let clock = Date.now();
  const b = await bench("fails", { server: false, open, now: () => clock });
  await b.put("a.md", words("a"));
  await b.put("b.md", words("b"));
  const reg = await b.start();
  await b.read(reg);
  const a = reg.at(b.F, "a.md").fileId;
  const there = (relative) => reg.records(b.F).filter((each) => each.state === "present" && each.relativePath === relative).map((each) => each.fileId);
  const record = (relativePath) => ({ relativePath, format: "markdown", evidence: {}, state: "present", nativeId: null, created: new Date().toISOString(), revision: "000000000000" });

  // Alone: what did not get written is with the next change, as it was.
  failing = 1;
  await assert.rejects(reg.register({ folderId: b.F, relativePath: "c.md" }), { code: "BUSY" });
  const [c] = there("c.md");
  await reg.update(a, { format: "text" });
  assert.equal(recordsOnDisk(b.data, b.F)[c]?.relativePath, "c.md", "written with the next change");

  // Another process took the same file meanwhile: one record of it, never two.
  failing = 1;
  await assert.rejects(reg.register({ folderId: b.F, relativePath: "d.md" }), { code: "BUSY" });
  const d = newFileId();
  await changeOnDisk(b.data, b.F, () => ({ [d]: record("d.md") }));
  clock += 5000;
  assert.deepEqual([reg.at(b.F, "d.md").fileId, there("d.md")], [d, [d]], "the one that is written");
  await reg.update(a, { format: "markdown" });
  assert.equal(Object.values(recordsOnDisk(b.data, b.F)).filter((each) => each.relativePath === "d.md").length, 1, "and on the disk");

  // The same of a rename that was not written: the record is where the disk has it, and is told again by the next reading.
  failing = 1;
  await fs.rename(b.at("a.md"), b.at("a, renamed.md"));
  await assert.rejects(reg.move(a, { relativePath: "a, renamed.md" }), { code: "BUSY" });
  const e = newFileId();
  await changeOnDisk(b.data, b.F, () => ({ [e]: record("e.md") }));
  clock += 5000;
  assert.deepEqual([reg.at(b.F, "e.md").fileId, reg.get(a).relativePath], [e, "a.md"]);
  await b.put("e.md", words("e"));
  await b.put("c.md", words("c"));
  await b.put("d.md", words("d"));
  await b.read(reg);
  assert.deepEqual([reg.get(a).relativePath, reg.get(a).state], ["a, renamed.md", "present"], "its id with it");
  // Evidence waiting (a read of the file) is no such change: it stays, over what the other wrote.
  await b.put("b.md", words("b, saved"));
  const own = reg.at(b.F, "b.md").fileId;
  reg.touch(own, contentEvidence(await fs.readFile(b.at("b.md")), "b.md"));
  const { sha256 } = reg.get(own).evidence;
  await changeOnDisk(b.data, b.F, (records) => ({ [own]: { ...records[own], format: "text" } }));
  clock += 5000;
  assert.deepEqual([reg.get(own).format, reg.get(own).evidence.sha256], ["text", sha256]);
  await reg.close();
  assert.equal(recordsOnDisk(b.data, b.F)[own].evidence.sha256, sha256);
}

console.log("file-registry-mend ok");
await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});

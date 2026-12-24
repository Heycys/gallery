import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";
import { PerformanceObserver, performance } from "node:perf_hooks";
import { CROSS_RECENT, matchFiles } from "../../src/core/documents/registry.mjs";
import { ORIGIN_FILE } from "../../src/core/documents/state.mjs";
import { newFileId, newFolderId } from "../../src/core/ids.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { MISSING_KEPT, contentEvidence, createFileRegistry, evidenceAt } from "../../src/server/file-registry.mjs";
import { fileReferences, moveReferences, referencesTo } from "../../src/server/file-references.mjs";

// 3p: the
// FileRegistry following a file moved to another registered folder by its inode (the record of the other folder's shard gone in
// this very while, either folder read first), a file put in the system's recycle bin told back by its inode alone (never by its
// path: a file made there meanwhile is another), one record merged into another (its state the DocumentStateStore's to merge,
// both kept where they clash; its id resolving to the other's), a record 待确认 decided (a candidate accepted, or none), what names
// a file keeping it past MISSING_KEPT (a favorite), and origin.json: written where something is kept of a file, read back to
// make a shard that does not read again.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-registry-3p-")));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const quiet = { warn() {}, info() {} };
const long = (words) => `${words}\n\n${"Words enough for a content hash to tell which file this is, line after line.\n".repeat(16)}`;

// Two registered folders over one data folder, driven as their runtimes drive the registry.
async function pair(name, options = {}) {
  const data = path.join(temporary, name, "data");
  const roots = { [newFolderId()]: path.join(temporary, name, "A"), [newFolderId()]: path.join(temporary, name, "B") };
  const [A, B] = Object.keys(roots);
  for (const root of Object.values(roots)) await fs.mkdir(root, { recursive: true });
  const states = createDocumentStates({ data });
  const reg = createFileRegistry({ data, rootOf: (id) => roots[id] ?? null, states, logger: quiet, ...options });
  const at = (folder, relative) => path.join(roots[folder], ...relative.split("/"));
  const list = async (folder) => {
    const present = new Map();
    for (const entry of await fs.readdir(roots[folder], { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue;
      const relative = path.relative(roots[folder], path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join("/");
      if (/\.(md|html)$/i.test(relative)) present.set(relative, /\.html$/i.test(relative) ? "gallery-html" : "markdown");
    }
    return present;
  };
  const sync = async (folder, rest = {}) => reg.reconcile(folder, await list(folder), {
    full: true, statOf: (relative) => evidenceAt(at(folder, relative)), readOf: async (relative) => contentEvidence(await fs.readFile(at(folder, relative)), relative), ...rest,
  });
  return { data, roots, A, B, at, reg, states, sync };
}

try {
  // ---------- matchFiles: inodeOnly ----------
  {
    const evidence = (ino, extra = {}) => ({ size: 10, mtimeMs: 5, ino, dev: "1", birthtimeNs: "9", sha256: "h", nativeId: null, ...extra });
    const recycled = { fileId: "r", relativePath: "a.md", evidence: evidence("7"), inodeOnly: true, missingSince: new Date().toISOString() };
    // At its own path with its content: never by the path or content tiers (a file made there meanwhile).
    assert.deepEqual(matchFiles([recycled], [{ relativePath: "a.md", evidence: evidence("8", { birthtimeNs: "10" }) }], { now: Date.now() }).pairs, [], "a recycled record: not by its path, nor its content");
    assert.deepEqual(matchFiles([recycled], [{ relativePath: "a.md", evidence: evidence("7") }], { now: Date.now() }).pairs.map((p) => p.by), ["inode"], "by its inode: put back from the bin");
    // inodeOnly as an option: the inode tiers alone, whoever the candidates are.
    const plain = { fileId: "p", relativePath: "b.md", evidence: evidence(null, { nativeId: "n" }), recent: true };
    assert.deepEqual(matchFiles([plain], [{ relativePath: "c.md", evidence: evidence(null, { nativeId: "n" }) }], { inodeOnly: true }).pairs, [], "inodeOnly: no Native ID tier");
    assert.equal(matchFiles([plain], [{ relativePath: "c.md", evidence: evidence(null, { nativeId: "n" }) }]).pairs.length, 1, "else the Native ID tier pairs it");
  }

  // ---------- across shards: a file moved from folder A to folder B ----------
  for (const order of ["B first", "A first"]) {
    const t = await pair(`across-${order.replace(" ", "-")}`);
    await write(t.at(t.A, "memos/a.md"), long("# A"));
    await write(t.at(t.A, "stay.md"), long("# stays"));
    await t.sync(t.A);
    await t.sync(t.B);
    const id = t.reg.at(t.A, "memos/a.md").fileId;
    const revision = t.reg.get(id).revision;
    await fs.mkdir(t.at(t.B, "in"), { recursive: true });
    await fs.rename(t.at(t.A, "memos/a.md"), t.at(t.B, "in/a.md")); // one volume: the same inode
    if (order === "A first") {
      const lost = await t.sync(t.A);
      assert.deepEqual(lost.lost.map((each) => each.fileId), [id], `${order}: A finds it gone first (missing)`);
      assert.equal(t.reg.get(id).state, "missing");
    }
    const done = await t.sync(t.B);
    assert.deepEqual(done.moved.map(({ fileId, to, by, fromFolder }) => ({ fileId, to, by, fromFolder })), [{ fileId: id, to: "in/a.md", by: "inode", fromFolder: t.A }], `${order}: B takes it by its inode, from A`);
    assert.equal(done.verdicts.get("in/a.md"), "moved");
    const record = t.reg.get(id);
    assert.deepEqual([record.folderId, record.relativePath, record.state], [t.B, "in/a.md", "present"], `${order}: its file id the same, in B's shard now`);
    assert.notEqual(record.revision, revision, "a new location revision");
    assert.ok(!t.reg.records(t.A).some((each) => each.fileId === id), `${order}: out of A's shard`);
    assert.equal(t.reg.placeOf(id).folderId, t.B);
    // A read again: nothing of it lost or made.
    const again = await t.sync(t.A);
    assert.deepEqual([again.lost, again.made], [[], []], `${order}: A read again after: nothing`);
    // On disk: each shard as the registry has it (a new registry reads the same).
    await t.reg.close();
    const fresh = createFileRegistry({ data: t.data, rootOf: (folder) => t.roots[folder] ?? null, logger: quiet });
    await fresh.load();
    assert.equal(fresh.get(id).folderId, t.B, `${order}: written`);
  }

  // A copy to B (another inode), and a record gone longer than CROSS_RECENT: nothing taken across; candidates() offers it.
  {
    let clock = Date.now();
    const t = await pair("across-not", { now: () => clock });
    await write(t.at(t.A, "a.md"), long("# copied"));
    await write(t.at(t.A, "old.md"), long("# old"));
    await t.sync(t.A);
    await t.sync(t.B);
    const a = t.reg.at(t.A, "a.md").fileId;
    const old = t.reg.at(t.A, "old.md").fileId;
    await fs.copyFile(t.at(t.A, "a.md"), t.at(t.B, "a.md"));
    const copied = await t.sync(t.B);
    assert.deepEqual([copied.moved, copied.made], [[], ["a.md"]], "a copy in B: a new file (another inode), A's stays");
    assert.equal(t.reg.get(a).folderId, t.A);
    await fs.rename(t.at(t.A, "old.md"), t.at(t.B, "old.md"));
    await t.sync(t.A);
    clock += CROSS_RECENT + 1000;
    const late = await t.sync(t.B);
    assert.deepEqual([late.moved, late.made], [[], ["old.md"]], "gone from A longer ago than CROSS_RECENT: a new file in B");
    const come = t.reg.at(t.B, "old.md").fileId;
    const offered = t.reg.candidates(old);
    assert.equal(offered[0]?.fileId, come, "candidates(): the file in B offered for the record of A");
    assert.ok(offered[0].why.includes("inode") && offered[0].why.includes("name"), JSON.stringify(offered[0]));

    // ---------- decide: accept (a merge), fresh ----------
    await fs.mkdir(path.join(t.states.folder(old), "history"), { recursive: true });
    await write(path.join(t.states.folder(old), "history", "20261201T000000000Z-aaaaaaaaaaaaaaaa.md"), "old version");
    await write(path.join(t.states.folder(old), "annotations.json"), JSON.stringify([{ id: "n1", text: "旧批注" }]));
    await write(path.join(t.states.folder(old), "meta.json"), JSON.stringify({ version: 1, icon: "📘" }));
    await write(path.join(t.states.folder(old), "changes", "base.md"), "the old review's baseline");
    await write(path.join(t.states.folder(old), "changes", "state.json"), JSON.stringify({ v: 1, born: 1, seen: "1111111111111111" }));
    await write(path.join(t.states.folder(old), "ids", "versions.json"), JSON.stringify({ version: 1, versions: [{ hash: "1111111111111111", ids: ["o1"], source: "# old" }] }));
    // The file as it is now (its text's hash, as the edit engine keeps it): the candidate's review saw it.
    const nowHash = createHash("sha256").update(await fs.readFile(t.at(t.B, "old.md"))).digest("hex").slice(0, 16);
    await write(path.join(t.states.folder(come), "changes", "state.json"), JSON.stringify({ v: 1, born: 2, seen: nowHash }));
    await write(path.join(t.states.folder(come), "changes", "seen.md"), "the file as the candidate saw it");
    await write(path.join(t.states.folder(come), "ids", "versions.json"), JSON.stringify({ version: 1, versions: [{ hash: nowHash, ids: ["n1", "n2"], source: "# now" }] }));
    await write(path.join(t.states.folder(come), "history", "20261208T000000000Z-bbbbbbbbbbbbbbbb.md"), "new version");
    await write(path.join(t.states.folder(come), "annotations.json"), JSON.stringify([{ id: "n2", text: "新批注" }, { id: "n1", text: "旧批注" }]));
    await write(path.join(t.states.folder(come), "meta.json"), JSON.stringify({ version: 1, icon: "🔥", look: { width: "wide" } }));
    await write(path.join(t.states.folder(come), "changes", "base.md"), "the new review's baseline");
    await assert.rejects(t.reg.decide(come, { fresh: true }), { code: "PRESENT" }, "a record that is there needs no decision");
    const decided = await t.reg.decide(old, { accept: come });
    assert.deepEqual([decided.fileId, decided.folderId, decided.relativePath, decided.state], [old, t.B, "old.md", "present"], "accepted: the old record takes the file's place (its history back)");
    assert.equal(t.reg.get(come), null, "the candidate's record merged away");
    assert.equal(t.reg.resolve(come), old, "its id resolves to the record that merged it");
    assert.equal(t.reg.resolve(old), old);
    assert.equal(t.reg.at(t.B, "old.md").fileId, old);
    const kept = t.states.folder(old);
    assert.deepEqual((await fs.readdir(path.join(kept, "history"))).sort(), ["20261201T000000000Z-aaaaaaaaaaaaaaaa.md", "20261208T000000000Z-bbbbbbbbbbbbbbbb.md"], "both histories");
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(kept, "annotations.json"), "utf8")).map((note) => note.id), ["n1", "n2"], "批注 of both, once each by id");
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(kept, "meta.json"), "utf8")), { version: 1, icon: "📘", look: { width: "wide" } }, "meta: the kept record's choices, the other's added");
    // The review one whole (the review's M3): the one that saw the file as it is now (the candidate's) is changes/, the other aside whole.
    assert.equal(JSON.parse(await fs.readFile(path.join(kept, "changes", "state.json"), "utf8")).seen, nowHash, "the review that saw the file as it is now");
    assert.deepEqual((await fs.readdir(path.join(kept, "changes"))).sort(), ["base.md", "seen.md", "state.json"], "its files alone, none of the other's mixed in");
    assert.equal(await fs.readFile(path.join(kept, "changes", "base.md"), "utf8"), "the new review's baseline");
    assert.equal(await fs.readFile(path.join(kept, `changes.kept-${old.slice(0, 8)}`, "base.md"), "utf8"), "the old review's baseline", "the other review aside whole, never lost");
    assert.equal(JSON.parse(await fs.readFile(path.join(kept, `changes.kept-${old.slice(0, 8)}`, "state.json"), "utf8")).seen, "1111111111111111");
    // A Markdown file's shadow ids: both, version by version.
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(kept, "ids", "versions.json"), "utf8")).versions.map((each) => each.hash), ["1111111111111111", nowHash], "the shadow ids of both versions");
    assert.ok((await fs.readdir(path.join(t.data, "archive"))).some((name) => name.startsWith(`${come}-merged-`)), "what was left of the merged one set aside in archive/");
    await assert.rejects(t.reg.merge(old, old), { code: "SAME" });

    // fresh: a pending record whose candidate is a new file after all: it stays missing, that candidate never offered again.
    await write(t.at(t.A, "x.md"), long("# x"));
    await t.sync(t.A);
    const x = t.reg.at(t.A, "x.md").fileId;
    t.reg.touch(x, contentEvidence(await fs.readFile(t.at(t.A, "x.md")), "x.md")); // opened once: its content known
    await fs.copyFile(t.at(t.A, "x.md"), t.at(t.B, "x-copy.md"));
    await fs.rm(t.at(t.A, "x.md"));
    await t.sync(t.A);
    await t.sync(t.B);
    const copy = t.reg.at(t.B, "x-copy.md").fileId;
    t.reg.touch(copy, contentEvidence(await fs.readFile(t.at(t.B, "x-copy.md")), "x-copy.md")); // candidates() go by the evidence known: the copy opened once
    assert.ok(t.reg.candidates(x).some((each) => each.fileId === copy), "the copy offered for x (its content)");
    const declined = await t.reg.decide(x, { fresh: true });
    assert.deepEqual([declined.state, declined.declined], ["missing", [copy]], "fresh: missing, that candidate declined");
    assert.deepEqual(t.reg.candidates(x), [], "never offered again");
    assert.equal(t.reg.get(copy).state, "present", "the new file as it was");
    await t.reg.close();
  }

  // ---------- recycled: told back by its inode alone ----------
  {
    const t = await pair("recycled");
    await write(t.at(t.A, "a.md"), long("# 回收"));
    await t.sync(t.A);
    const id = t.reg.at(t.A, "a.md").fileId;
    const bin = path.join(temporary, "recycled", "bin");
    await fs.mkdir(bin, { recursive: true });
    await fs.rename(t.at(t.A, "a.md"), path.join(bin, "a.md"));
    await t.reg.update(id, { state: "missing", recycled: new Date().toISOString(), placeholder: null });
    assert.ok(t.reg.get(id).recycled, "marked: in the system's recycle bin");
    // Another file made at its path, of the same words even: a new file, never the recycled record.
    await write(t.at(t.A, "a.md"), long("# 回收"));
    const made = await t.sync(t.A);
    assert.deepEqual([made.made, made.moved], [["a.md"], []], "a file made at its path while it is in the bin: a new one");
    const other = t.reg.at(t.A, "a.md").fileId;
    assert.notEqual(other, id);
    assert.equal(t.reg.get(id).state, "missing");
    // That one deleted, the recycled one put back (renamed back: the same inode, size and time): its record again.
    await fs.rm(t.at(t.A, "a.md"));
    await t.sync(t.A);
    await fs.rename(path.join(bin, "a.md"), t.at(t.A, "a.md"));
    const back = await t.sync(t.A);
    assert.equal(t.reg.at(t.A, "a.md")?.fileId, id, "put back from the bin: its own record, by its inode");
    assert.equal(back.verdicts.get("a.md"), "same");
    assert.equal(t.reg.get(id).recycled, undefined, "no more in the bin");
    await t.reg.close();
  }

  // ---------- what names a file keeps its record past MISSING_KEPT (favorites) ----------
  {
    let clock = Date.now();
    const t = await pair("references", { now: () => clock });
    await write(t.at(t.A, "starred.md"), "# s\n");
    await write(t.at(t.A, "plain.md"), "# p\n");
    await t.sync(t.A);
    const starred = t.reg.at(t.A, "starred.md").fileId;
    const plain = t.reg.at(t.A, "plain.md").fileId;
    const entry = `~fp-${t.A}/${starred}`;
    await write(path.join(t.data, "favorites.json"), JSON.stringify({ version: 1, workspaces: { "ws-000000": [entry, "docs"] } }));
    assert.ok(fileReferences({ data: t.data }).has(starred) && !fileReferences({ data: t.data }).has(plain));
    assert.deepEqual(referencesTo(starred, { data: t.data }), [{ kind: "favorite", entry }]);
    await fs.rm(t.at(t.A, "starred.md"));
    await fs.rm(t.at(t.A, "plain.md"));
    await t.sync(t.A);
    clock += MISSING_KEPT + 1000;
    const swept = await t.sync(t.A);
    assert.deepEqual(swept.dropped, [plain], "missing past MISSING_KEPT: the one nothing names dropped, the favorite kept");
    assert.equal(t.reg.get(starred).state, "missing");
    // A move across folders carries a favorite along (moveReferences).
    const renamed = await moveReferences(new Map([[entry, `~fp-${t.B}/${starred}`]]), { data: t.data });
    assert.equal(renamed, 1);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(t.data, "favorites.json"), "utf8")).workspaces["ws-000000"], [`~fp-${t.B}/${starred}`, "docs"]);
    await t.reg.close();
  }

  // ---------- origin.json: written where something is kept, read back for a shard that does not read ----------
  {
    const t = await pair("origin");
    await write(t.at(t.A, "kept.html"), `<!doctype html><html><head><meta name="gallery:id" content="11111111-1111-4111-8111-111111111111"></head><body><main class="doc-page" data-doc-id="11111111-1111-4111-8111-111111111111"><p>${"x".repeat(2000)}</p></main></body></html>`);
    await write(t.at(t.A, "bare.md"), "# no history\n");
    await t.sync(t.A);
    const kept = t.reg.at(t.A, "kept.html").fileId;
    const bare = t.reg.at(t.A, "bare.md").fileId;
    await write(path.join(t.states.folder(kept), "history", "20261208T000000000Z-cccccccccccccccc.html"), "v");
    await t.reg.written(kept, { ...(await evidenceAt(t.at(t.A, "kept.html"))), ...contentEvidence(await fs.readFile(t.at(t.A, "kept.html")), "kept.html") });
    const until = Date.now() + 3000;
    while (!(await t.states.originOf(kept)) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20));
    const origin = await t.states.originOf(kept);
    assert.deepEqual([origin?.folderId, origin?.relativePath, origin?.nativeId, origin?.root], [t.A, "kept.html", "11111111-1111-4111-8111-111111111111", t.roots[t.A]], "origin.json: its folder, its path, its Native ID, the root");
    assert.equal(await t.states.originOf(bare), null, "none for a file nothing is kept of");
    // In the system's bin: origin.json keeps the mark, and a shard made again of it keeps it (the review's low).
    await t.reg.update(kept, { state: "missing", recycled: "2026-12-08T00:00:00.000Z" });
    const binned = Date.now() + 3000;
    while ((await t.states.originOf(kept))?.recycled !== "2026-12-08T00:00:00.000Z" && Date.now() < binned) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await t.states.originOf(kept))?.recycled, "2026-12-08T00:00:00.000Z", "origin.json: in the bin");
    await t.reg.update(kept, { state: "present" });
    const unbinned = Date.now() + 3000;
    while ((await t.states.originOf(kept))?.recycled && Date.now() < unbinned) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await t.states.originOf(kept))?.recycled, undefined, "out of the bin: the mark gone");
    assert.equal(t.states.has(bare), false);
    // Moved within its folder: origin.json follows.
    await fs.mkdir(t.at(t.A, "sub"), { recursive: true });
    await fs.rename(t.at(t.A, "kept.html"), t.at(t.A, "sub/kept.html"));
    await t.sync(t.A);
    const moved = Date.now() + 3000;
    while ((await t.states.originOf(kept))?.relativePath !== "sub/kept.html" && Date.now() < moved) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await t.states.originOf(kept)).relativePath, "sub/kept.html", "origin.json follows a move");
    // What 0.5.3 left torn and with no previous version (its files.json of the folder, moved in by the first start of 0.5.4): its records made
    // again of origin.json, the folder read gives the file its id back.
    await t.reg.close();
    const shard = path.join(t.data, "folders", t.A, "files.json");
    for (const name of await fs.readdir(t.data)) if (name.startsWith("files.db")) await fs.rm(path.join(t.data, name));
    await fs.rm(shard, { recursive: true, force: true });
    await fs.writeFile(shard, "{ torn");
    const reread = createFileRegistry({ data: t.data, rootOf: (folder) => t.roots[folder] ?? null, states: t.states, logger: quiet });
    assert.deepEqual([reread.get(kept)?.relativePath, reread.get(kept)?.state], ["sub/kept.html", "present"], "made again of its origin.json: at its path, its file there");
    const list = new Map([["sub/kept.html", "gallery-html"], ["bare.md", "markdown"]]);
    await reread.reconcile(t.A, list, { full: true, statOf: (relative) => evidenceAt(t.at(t.A, relative)), readOf: async (relative) => contentEvidence(await fs.readFile(t.at(t.A, relative)), relative) });
    assert.equal(reread.at(t.A, "sub/kept.html")?.fileId, kept, "the folder read: its file id back (its history with it)");
    assert.notEqual(reread.at(t.A, "bare.md")?.fileId, bare, "one with nothing kept: a new file id");
    await reread.close();
    // recover(): the data folder's documents/ taken to another machine (no shard of it there), the folder added anew under
    // another id at the same root: its records made again by the root origin.json names, the next read gives the ids back.
    const elsewhere = path.join(temporary, "origin", "elsewhere-data");
    await fs.cp(path.join(t.data, "documents"), path.join(elsewhere, "documents"), { recursive: true });
    const other = newFolderId();
    const there = createFileRegistry({ data: elsewhere, rootOf: (folder) => (folder === other ? t.roots[t.A] : null), states: createDocumentStates({ data: elsewhere }), logger: quiet });
    await there.load();
    assert.equal(await there.recover(other, { root: t.roots[t.A] }), 1, "one record made again, by its root");
    await there.reconcile(other, list, { full: true, statOf: (relative) => evidenceAt(t.at(t.A, relative)), readOf: async (relative) => contentEvidence(await fs.readFile(t.at(t.A, relative)), relative) });
    assert.equal(there.at(other, "sub/kept.html")?.fileId, kept, "its file id on the other machine as on this one");
    assert.equal(await there.recover(other, { root: t.roots[t.A] }), 0, "done again: nothing (its record is there)");
    await there.close();
    assert.equal(ORIGIN_FILE, "origin.json");
  }

  // ---------- origin.json over 160,000 records: documents/ read once, the loop never one long block (052-ft5-origins) ----------
  // A folder's first read: syncOrigins looks at every record once. It reads documents/ once (keptIds) and asks has() with what it
  // read, so a record with no folder there is passed without a look at the disk, and it lets the event loop turn every 2,000
  // records: its longest synchronous stretch is a few ms, not the 3.3 s of 160,000 existsSync in a row (052-ft5-report). Those
  // with something kept still have their origin.json written; one of no history (none, an empty folder, origin.json alone) not.
  {
    const COUNT = 160_000;
    const data = path.join(temporary, "origins-160k", "data");
    const root = path.join(temporary, "origins-160k", "root");
    await fs.mkdir(root, { recursive: true });
    const folder = newFolderId();
    const ids = Array.from({ length: COUNT }, () => newFileId());
    let next = 0;
    const real = createDocumentStates({ data });
    const kept = [ids[0], ids[COUNT >> 1], ids[COUNT - 1]];
    for (const id of kept) await write(path.join(real.folder(id), "history", "20261221T000000000Z-cccccccccccccccc.html"), "v");
    const originAlone = ids[1];
    const stale = `${JSON.stringify({ version: 1, folderId: folder, relativePath: "elsewhere.md", nativeId: null, root, at: "2026-12-01T00:00:00.000Z" }, null, 1)}\n`;
    await write(path.join(real.folder(originAlone), ORIGIN_FILE), stale);
    const empty = ids[2];
    await fs.mkdir(real.folder(empty), { recursive: true });
    // The pass watched from its first step (keptIds, or has where there is none) to its last has(): a ticker of setImmediate
    // (one turn of the loop each) gives each stretch between two turns; the stretch the pass is in when it ends counts. A
    // collection of V8's inside a stretch (a scavenge of the young records' strings: 17 to 27 ms, measured) is the heap's, not the
    // loop's: the limit is held to each stretch less the collections in it, the whole one said beside.
    const collections = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) collections.push([entry.startTime, entry.duration]);
    });
    observer.observe({ entryTypes: ["gc"] });
    const stretches = [];
    let calls = 0;
    let withSet = 0;
    let longest = 0;
    let last = 0;
    let ticking = false;
    let started = 0;
    let ended = 0;
    const writes = [];
    let finish;
    const done = new Promise((resolve) => (finish = resolve));
    const tick = () => {
      const at = performance.now();
      longest = Math.max(longest, at - last);
      if (at - last > 1) stretches.push([last, at]);
      last = at;
      if (ticking) setImmediate(tick);
    };
    const start = () => {
      if (started) return;
      started = last = performance.now();
      ticking = true;
      setImmediate(tick);
    };
    const states = Object.freeze({
      ...real,
      keptIds: async () => {
        start();
        return real.keptIds();
      },
      has: (fileId, among) => {
        start();
        if (among instanceof Set) withSet++;
        const answer = real.has(fileId, among);
        if (++calls === COUNT) {
          ended = performance.now();
          longest = Math.max(longest, ended - last);
          stretches.push([last, ended]);
          ticking = false;
          finish();
        }
        return answer;
      },
      origin: (...args) => {
        const written = real.origin(...args);
        writes.push(written);
        return written;
      },
    });
    const reg = createFileRegistry({ data, rootOf: (id) => (id === folder ? root : null), states, logger: quiet, newId: () => ids[next++] ?? newFileId() });
    const present = new Map(Array.from({ length: COUNT }, (_, at) => [`b${Math.floor(at / 10_000)}/d${Math.floor(at / 100) % 100}/n${at}.md`, "markdown"]));
    await reg.reconcile(folder, present, { full: true, statOf: async () => ({ size: 10, mtimeMs: 5, ino: null, dev: "1" }) });
    assert.equal(next, COUNT, "every record made of the ids given");
    await done;
    await Promise.all(writes);
    await new Promise((resolve) => setTimeout(resolve, 20)); // the observer's last entries
    observer.disconnect();
    const own = Math.max(...stretches.map(([from, to]) => to - from - collections.filter(([at, ms]) => at >= from && at + ms <= to + 1).reduce((sum, [, ms]) => sum + ms, 0)));
    assert.ok(own <= 50, `syncOrigins over ${COUNT} records: its longest synchronous stretch ${own.toFixed(1)} ms (at most 50; ${longest.toFixed(1)} ms with V8's collections)`);
    assert.equal(withSet, COUNT, "every record asked with the ids documents/ held (no existsSync for those not there)");
    for (const id of kept) {
      const origin = await real.originOf(id);
      assert.deepEqual([origin?.folderId, origin?.relativePath, origin?.root], [folder, reg.get(id).relativePath, root], "origin.json written where something is kept");
    }
    assert.equal(await fs.readFile(path.join(real.folder(originAlone), ORIGIN_FILE), "utf8"), stale, "a folder of origin.json alone: nothing kept, not written again");
    assert.deepEqual(await fs.readdir(real.folder(empty)), [], "an empty folder: nothing kept, no origin.json made");
    assert.equal(await real.originOf(ids[3]), null, "no folder: none made");
    assert.equal((await fs.readdir(path.join(data, "documents"))).length, 5, "documents/ holds the five folders it held, no other");
    console.log(`file-registry-3p: syncOrigins over ${COUNT} records, ${(ended - started).toFixed(0)} ms, longest stretch ${own.toFixed(1)} ms (${longest.toFixed(1)} ms with V8's collections)`);
    await reg.close();
    await fs.rm(path.join(temporary, "origins-160k"), { recursive: true, force: true });
  }

  // No documents/ yet: the same empty snapshot as an empty directory. Other failures still check each record on disk.
  {
    const lone = createDocumentStates({ data: path.join(temporary, "origins-none", "data") });
    assert.equal(await lone.keptIds(), null, "a missing data folder cannot confirm that there is no history");
    await fs.mkdir(lone.data, { recursive: true });
    const first = await lone.keptIds();
    assert.deepEqual(first, new Set(), "a fresh data folder skips per-record disk checks even before the first history");
    const later = newFileId();
    await write(path.join(lone.folder(later), "history", "x.html"), "v");
    assert.equal(lone.has(later, first), false, "the snapshot stays empty for the first pass");
    assert.equal(lone.has(later, await lone.keptIds()), true, "the next pass sees history made since that snapshot");
    await write(path.join(temporary, "origins-file", "data", "documents"), "not a folder");
    assert.equal(await createDocumentStates({ data: path.join(temporary, "origins-file", "data") }).keptIds(), null, "documents/ a file: null");
    const some = createDocumentStates({ data: path.join(temporary, "origins-some", "data") });
    const [withHistory, alone] = [newFileId(), newFileId()];
    await write(path.join(some.folder(withHistory), "history", "x.html"), "v");
    await write(path.join(some.folder(alone), ORIGIN_FILE), "{}");
    const read = await some.keptIds();
    assert.deepEqual([...read].sort(), [withHistory, alone].sort(), "the folders under documents/, by name");
    assert.equal(some.has(withHistory, read), true, "among them, something kept: kept");
    assert.equal(some.has(alone, read), false, "among them, origin.json alone: nothing kept (looked at as before)");
    assert.equal(some.has(withHistory, new Set()), false, "not among them: nothing kept, the disk not looked at");
    assert.equal(some.has(withHistory), true, "asked alone: the disk as before");
    for (const [name, failing] of [["null", async () => null], ["throws", () => { throw new Error("EACCES"); }]]) {
      const t = await pair(`origins-fallback-${name}`);
      let asked = 0;
      let withSet = 0;
      const states = Object.freeze({ ...t.states, keptIds: failing, has: (fileId, among) => { asked++; if (among) withSet++; return t.states.has(fileId, among); } });
      const reg = createFileRegistry({ data: t.data, rootOf: (id) => t.roots[id] ?? null, states, logger: quiet });
      await write(t.at(t.A, "kept.md"), long("# kept"));
      await write(t.at(t.A, "bare.md"), long("# bare"));
      const list = new Map([["kept.md", "markdown"], ["bare.md", "markdown"]]);
      const sync = () => reg.reconcile(t.A, list, { full: true, statOf: (relative) => evidenceAt(t.at(t.A, relative)) });
      await sync();
      const keptId = reg.at(t.A, "kept.md").fileId;
      await write(path.join(t.states.folder(keptId), "history", "20261221T000000000Z-cccccccccccccccc.html"), "v");
      await fs.rename(t.at(t.A, "kept.md"), t.at(t.A, "moved.md"));
      list.delete("kept.md");
      list.set("moved.md", "markdown");
      await sync();
      const until = Date.now() + 3000;
      while ((await t.states.originOf(keptId))?.relativePath !== "moved.md" && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal((await t.states.originOf(keptId))?.relativePath, "moved.md", `documents/ not read (keptIds ${name}): its origin.json written all the same`);
      assert.equal(await t.states.originOf(reg.at(t.A, "bare.md").fileId), null, "and none for one of no history");
      assert.ok(asked >= 3 && withSet === 0, `each record asked of the disk (${asked} asked, ${withSet} with a set)`);
      await reg.close();
    }
  }
  console.log("file-registry-3p ok");
} finally {
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

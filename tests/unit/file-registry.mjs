import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isFileId, isFolderId, newFileId, newFolderId, nativeIdOf } from "../../src/core/ids.mjs";
import { CONTENT_EVIDENCE_MIN, PATH_KEPT, matchFiles, nativeIdIn } from "../../src/core/documents/registry.mjs";
import { isPlace } from "../../src/core/documents/place.mjs";
import { STATE_KINDS } from "../../src/core/documents/state.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { MISSING_KEPT, contentEvidence, createFileRegistry, evidenceAt, probeCase } from "../../src/server/file-registry.mjs";
import { openRegistryStoreSync } from "../../src/server/registry-store.mjs";
import { scanFolder } from "../../src/server/folder-scan.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";
import { migrateAlone, migrateFolderState, needsFolderMigration } from "../../src/server/state-migration.mjs";
import { addFolder, canonicalRoot, folderEntry, folderFacts, folderId, folderKey, folderRefusal, foldersOf, forgetFolder, readFolders, readdFolderRoot, rejoinFolderRoot, rootReplaced } from "../../src/shared/folders.mjs";
import { assetsDirectory, dataDirectory, galleryPaths, namedDefaultFolder } from "../../src/shared/gallery-paths.mjs";
import { randomBase32Id } from "../../src/shared/ids.mjs";
import { pageId, pagesOfLink } from "../../src/shared/page-links.mjs";
import { folderProjectId } from "../../src/shared/project-id.mjs";
import { serviceLocation } from "../../src/shared/service-location.mjs";
import { withLock } from "../../src/shared/file-lock.mjs";
import { changeOnDisk, recordsOnDisk } from "../registry-records.mjs";
import { SYSTEM_TEMP } from "../sweep-temp.mjs";

// Stage 1b: the path
// service, the FolderRegistry (random ids kept, real paths, no folder in another, aliases told, a folder moved known by its
// identity), the FileRegistry (who each file is, by its evidence: renamed, moved, replaced atomically, deleted and made
// again, copied outside, another file of the same name, duplicate content; what is no evidence; conflicting paths, Unicode
// and case; its lock and its writes; two data folders on one file never rewriting its Native ID), the DocumentStateStore
// (each file's kept state by its file id, the caches apart), and the one-time move of the local folders' data of before 1b
// (its record, done again harmlessly, taken up after a cut, only while no server runs, its data come back moved too). The
// review of 1b (H1, H2, M1 to M6, L1 to L9) is checked case by case below, each where its system is.

// (In the system's temporary folder, the user's own: elsewhere Windows may refuse to make a folder tell case apart, and says so with exit code 0.)
const temporary = removedAtExit(await fs.mkdtemp(path.join(SYSTEM_TEMP, "gallery-file-registry-")));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const quiet = { warn() {}, info() {} };
// Words long enough for their content hash to say which file they are (CONTENT_EVIDENCE_MIN bytes or more).
const long = (words) => `${words}\n\n${"These are the words of a note long enough for its content hash to tell which file it is.\n".repeat(12)}`;
assert.ok(Buffer.byteLength(long("")) >= CONTENT_EVIDENCE_MIN);
const N1 = "11111111-1111-4111-8111-111111111111";
const N2 = "22222222-2222-4222-8222-222222222222";
const N3 = "33333333-3333-4333-8333-333333333333";
const page = (uuid, words) => `<!doctype html><html><head><meta name="gallery:id" content="${uuid}"><title>${words}</title></head><body><main data-doc-id="${uuid}"><p>${words}</p></main></body></html>`;

// A folder of its own and a registry over it (a data folder of its own), driven as a folder's runtime drives it: reconcile
// with every file the folder lists (statOf evidenceAt, readOf contentEvidence), touch after a read of a document.
async function bench(name, options = {}) {
  const root = path.join(temporary, "bench", name);
  const data = path.join(temporary, "bench-data", name);
  await fs.mkdir(root, { recursive: true });
  const folderId = newFolderId();
  const make = () => createFileRegistry({ data, rootOf: () => root, logger: quiet, ...options });
  let reg = make();
  const at = (relative) => path.join(root, ...relative.split("/"));
  const list = async () => {
    const present = new Map();
    const walk = async (dir, base = "") => {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const relative = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory() && !entry.isSymbolicLink()) await walk(path.join(dir, entry.name), relative);
        else if (entry.isFile() && /\.(md|html)$/i.test(entry.name)) present.set(relative, /\.html$/i.test(entry.name) ? "web-html" : "markdown");
      }
    };
    await walk(root);
    return present;
  };
  const sync = async ({ present = null, ...rest } = {}) => reg.reconcile(folderId, present ?? (await list()), {
    statOf: (relative) => evidenceAt(at(relative)), readOf: async (relative) => contentEvidence(await fs.readFile(at(relative)), relative), ...rest,
  });
  const open = async (relative) => {
    const record = reg.at(folderId, relative);
    reg.touch(record.fileId, contentEvidence(await fs.readFile(at(relative)), relative));
    await reg.flush();
    return record.fileId;
  };
  return {
    root, data, folderId, at, list, sync, open,
    get reg() {
      return reg;
    },
    idAt: (relative) => reg.at(folderId, relative)?.fileId ?? null,
    async restart() {
      await reg.close();
      reg = make();
      await reg.load();
    },
    // The process ended without closing its registry: a new one reads what is on disk.
    kill() {
      reg = make();
    },
  };
}

try {
  // ---------- the path service ----------
  {
    const home = path.join(temporary, "home");
    const env = { GALLERY_DATA_DIR: path.join(temporary, "d") };
    assert.equal(dataDirectory({ env }), path.join(temporary, "d"), "GALLERY_DATA_DIR");
    assert.equal(dataDirectory({ env: {}, platform: "win32", home }), path.join(home, "AppData", "Local", "gallery"), "else %LOCALAPPDATA%\\gallery");
    assert.equal(assetsDirectory({ env: {}, home }), path.join(home, ".gallery"), "the assets: ~/.gallery");
    assert.equal(assetsDirectory({ env: { GALLERY_ASSETS_DIR: "assets" }, home, cwd: temporary }), path.join(temporary, "assets"), "GALLERY_ASSETS_DIR, from where the process runs");
    assert.equal(namedDefaultFolder({ env: {} }), null);
    assert.equal(namedDefaultFolder({ env: { GALLERY_DEFAULT_WORKSPACE: "w" }, cwd: temporary }), path.join(temporary, "w"), "GALLERY_DEFAULT_WORKSPACE, as before");
    assert.equal(namedDefaultFolder({ env: { GALLERY_DEFAULT_WORKSPACE: "w", GALLERY_DEFAULT_FOLDER: "f" }, cwd: temporary }), path.join(temporary, "f"), "GALLERY_DEFAULT_FOLDER, its new name, first");
    const roots = galleryPaths({ env: {}, home, cwd: temporary, platform: "linux", documents: () => path.join(home, "文档") });
    assert.deepEqual(roots, { data: path.join(home, ".local", "state", "gallery"), assets: path.join(home, ".gallery"), defaultFolder: path.join(home, "文档", "Gallery") }, "the three roots at once");
    assert.ok(Object.isFrozen(roots));
    // A folder id made where src/shared/ makes it (./ids.mjs) is the core's shape: the core's encoder is src/shared/'s.
    for (let at = 0; at < 50; at++) assert.ok(isFolderId(randomBase32Id()) && isFolderId(newFolderId()));
    const bytes = new Uint8Array(16).map((_, at) => (at * 37 + 11) % 256);
    assert.equal(randomBase32Id(() => bytes), newFolderId(() => bytes), "the same 128 bits, the same id");
  }

  // ---------- the FolderRegistry: random ids, real paths, none in another, aliases ----------
  const data = path.join(temporary, "data");
  process.env.GALLERY_DATA_DIR = data;
  const notes = path.join(temporary, "notes");
  await write(path.join(notes, "a.md"), "# A\n");
  await fs.mkdir(path.join(notes, "inner"), { recursive: true });
  const added = await addFolder(notes);
  assert.ok(added.added && /^fp-[a-z2-7]{26}$/.test(added.id), "fp- and a random folder id");
  assert.equal(readFolders().folders[0].root, canonicalRoot(notes), "its root its real path");
  assert.match(readFolders().folders[0].identity, /^\d+:\d+$/, "and the identity of its root on its disk");
  assert.equal(folderId(notes), added.id);
  assert.equal(folderId(notes.toUpperCase()) === added.id, process.platform === "win32" || process.platform === "darwin", "another case names it where the disk takes either");
  // A junction to it (Windows' alias; a symbolic link elsewhere): the same folder, never a second registration.
  const alias = path.join(temporary, "alias");
  await fs.symlink(notes, alias, "junction");
  assert.deepEqual(await folderRefusal(alias), { reason: "added", root: canonicalRoot(notes), id: added.id }, "an alias of a registered folder: that folder");
  assert.equal((await addFolder(alias)).id, added.id, "added under its alias: answered, not registered twice");
  const innerAlias = path.join(temporary, "inner-alias");
  await fs.symlink(path.join(notes, "inner"), innerAlias, "junction");
  assert.equal((await folderRefusal(innerAlias))?.reason, "overlap", "an alias of a folder inside: refused, by its real path");
  assert.equal((await folderRefusal(path.join(notes, "inner")))?.reason, "overlap");
  assert.equal((await folderRefusal(temporary, { data: path.join(os.tmpdir(), "elsewhere") }))?.reason, "overlap", "a folder holding one");
  assert.equal(readFolders().folders.length, 1);
  // L1: a folder and one inside it added at once (the workbench's 添加 and a command): judged under the lock, one refused.
  {
    const file = path.join(temporary, "addrace-data", "folders.json");
    const outer = path.join(temporary, "addrace", "outer");
    await fs.mkdir(path.join(outer, "inner"), { recursive: true });
    const results = await Promise.allSettled([addFolder(outer, { file }), addFolder(path.join(outer, "inner"), { file })]);
    assert.deepEqual(results.map((each) => each.status).sort(), ["fulfilled", "rejected"], "one added, one refused");
    assert.equal(results.find((each) => each.status === "rejected").reason.refusal.reason, "overlap");
    assert.equal(readFolders({ file }).folders.length, 1, "never both registered");
  }
  // M6: a folder renamed (or moved) and added again by its new path is the one registered (by the identity of its root), its
  // id kept; forgotten, then moved, then added: back with its id; another folder made at a forgotten one's path: a new id.
  {
    const file = path.join(temporary, "moved-data", "folders.json");
    const first = path.join(temporary, "moved", "Project");
    await fs.mkdir(first, { recursive: true });
    const one = await addFolder(first, { file });
    const second = path.join(temporary, "moved", "Project renamed");
    await fs.rename(first, second);
    const again = await addFolder(second, { file });
    assert.deepEqual([again.id, again.added, folderKey(again.moved)], [one.id, false, folderKey(canonicalRoot(path.dirname(first)) + path.sep + "Project")], "renamed, added by its new path: the same id, its root moved there");
    assert.deepEqual(readFolders({ file }).folders.map((each) => [each.id, folderKey(each.root)]), [[one.id.slice(3), folderKey(canonicalRoot(second))]], "one entry, its new root");
    await forgetFolder(one.id, { file });
    const third = path.join(temporary, "moved", "Project moved again");
    await fs.rename(second, third);
    await fs.mkdir(second, { recursive: true }); // another folder made where it was
    const other = await addFolder(second, { file });
    assert.ok(other.added && other.id !== one.id, "another folder at a forgotten one's path: a new id (its state not taken)");
    const back = await addFolder(third, { file });
    assert.deepEqual([back.id, back.added], [one.id, true], "the forgotten one, moved meanwhile, added by its new path: back with its id");
  }
  // Must 3 of the second review: a registered folder's root renamed away and another folder made at its path (a fresh clone):
  // its column asks, no runtime takes the new folder's files into the old one's records; 接回 joins it, 重新添加 a new id.
  {
    const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
    const clone = path.join(temporary, "clone");
    await write(path.join(clone, "README.md"), "# My notes\n\nmine, with a history in Gallery\n");
    const made = await addFolder(clone);
    const bare = made.id.slice(3);
    const root = canonicalRoot(clone);
    const first = createFolderRuntime({ id: made.id, root, watch: false, logger: quiet });
    await first.ready;
    const known = createFileRegistry({ data, logger: quiet }).at(bare, "README.md");
    assert.ok(known, "read as its runtime starts");
    await first.close();
    await fs.rename(clone, path.join(temporary, "clone-archive"));
    await write(path.join(clone, "README.md"), "# Someone else's project (a fresh git clone)\n");
    assert.ok(rootReplaced(folderEntry(made.id)) && folderFacts()[made.id].replaced === true, "its root another folder now: said (the column's facts)");
    const second = createFolderRuntime({ id: made.id, root, watch: false, logger: quiet });
    await second.ready;
    const records = createFileRegistry({ data, logger: quiet }).records(bare);
    assert.deepEqual(records.map((each) => [each.fileId, each.evidence.ino, each.state]), [[known.fileId, known.evidence.ino, "present"]], "nothing taken: the new README is not the old record's");
    await second.close();
    const joined = await rejoinFolderRoot(made.id);
    assert.ok(joined && !rootReplaced(folderEntry(made.id)) && folderEntry(made.id).identity, "接回: the folder there taken as the one it was, its id kept");
    await fs.rename(clone, path.join(temporary, "clone-other"));
    await write(path.join(clone, "README.md"), "# A third folder\n");
    assert.ok(rootReplaced(folderEntry(made.id)));
    const readded = await readdFolderRoot(made.id);
    assert.ok(readded && readded.id !== made.id && readded.was === made.id && folderEntry(made.id) === null && folderEntry(readded.id)?.root === root, "重新添加: a new id at the same root");
    assert.ok(readFolders().forgotten.some((each) => each.id === bare), "the one it was kept among the forgotten, its state where it was");
    assert.equal(rootReplaced(folderEntry(readded.id)), false);
  }

  // ---------- the FileRegistry ----------
  const registry = createFileRegistry({ data, logger: quiet });
  await registry.load();
  const folder = added.id.slice(3);
  const file = (relative) => path.join(notes, ...relative.split("/"));
  const scan = async () => {
    const present = new Map();
    const walk = async (dir, base = "") => {
      for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const relative = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory() && !entry.isSymbolicLink()) await walk(path.join(dir, entry.name), relative);
        else if (entry.isFile() && /\.(md|html)$/.test(entry.name)) present.set(relative, entry.name.endsWith(".md") ? "markdown" : "web-html");
      }
    };
    await walk(notes);
    return present;
  };
  const readOf = async (relative) => contentEvidence(await fs.readFile(file(relative)), relative);
  const reconcile = async (touched = new Set(), expected = () => null) => registry.reconcile(folder, await scan(), { touched, statOf: (relative) => evidenceAt(file(relative)), readOf, expected });
  const idAt = (relative) => registry.at(folder, relative)?.fileId ?? null;

  let done = await reconcile();
  assert.deepEqual(done.made, ["a.md"], "a file first seen: a new record");
  const a = idAt("a.md");
  assert.ok(isFileId(a), "its file id: 128 random bits in lower-case base32");
  const record = registry.get(a);
  assert.deepEqual([record.folderId, record.relativePath, record.format, record.state], [folder, "a.md", "markdown", "present"]);
  assert.ok(record.evidence.size === 4 && record.evidence.ino && record.evidence.dev && Number.isFinite(record.evidence.mtimeMs), "its evidence: size, time, inode, device");
  assert.equal(recordsOnDisk(data, folder)[a]?.relativePath, "a.md", "written down among the folder's (<data>/files.db)");
  assert.equal(nodeFs.existsSync(path.join(notes, ".gallery")), false, "nothing in the user's folder");
  assert.ok(isPlace(registry.placeOf(a)) && registry.placeOf(a).sourcePath === file("a.md") && registry.placeOf(a).resourceRoot === canonicalRoot(notes), "its place: from its folder's root (the FolderRegistry's) and its path");

  // Renamed outside (one volume): the same inode, size and time.
  const revision = registry.get(a).revision;
  await fs.rename(file("a.md"), file("b.md"));
  done = await reconcile();
  assert.deepEqual(done.moved.map(({ fileId, from, to, by }) => [fileId, from, to, by]), [[a, "a.md", "b.md", "inode"]], "a rename: its record moves, told by its inode");
  assert.notEqual(registry.get(a).revision, revision, "a new location revision");
  // Moved into a folder.
  await fs.rename(file("b.md"), file("inner/b.md"));
  done = await reconcile();
  assert.equal(idAt("inner/b.md"), a, "a move into a folder: the same");
  // Replaced atomically at its path (a program that writes a new file over the old one): the same file, another inode; its
  // location revision kept (L8: only a move, a rename and a return from missing make a new one).
  const before = registry.get(a).evidence.ino;
  const placed = registry.get(a).revision;
  await fs.writeFile(file("inner/.b.md.tmp"), long("# A, saved by an editor"));
  await fs.rename(file("inner/.b.md.tmp"), file("inner/b.md"));
  done = await reconcile(new Set(["inner/b.md"]));
  assert.deepEqual([idAt("inner/b.md"), done.verdicts.get("inner/b.md"), registry.get(a).evidence.ino !== before], [a, "replaced", true], "replaced at its path: the same record, its new inode taken");
  assert.equal(registry.get(a).revision, placed, "a replacement taken in keeps the location revision");
  // A move across volumes (a copy under its own name in another folder, the original deleted, in one batch): another inode,
  // its content as Gallery last read it (CONTENT_EVIDENCE_MIN bytes or more), its name the same.
  registry.touch(a, await readOf("inner/b.md"));
  const moved = await fs.readFile(file("inner/b.md"));
  await fs.rm(file("inner/b.md"));
  await write(file("c/b.md"), moved);
  done = await reconcile();
  assert.deepEqual(done.moved.map(({ fileId, by }) => [fileId, by]), [[a, "content"]], "told by its content hash");
  // Deleted: kept, missing. Made again at its path in a later batch, with other words (M4): the same record, back.
  await fs.rm(file("c/b.md"));
  done = await reconcile();
  assert.deepEqual([done.lost.map((each) => each.fileId), registry.get(a).state, Boolean(registry.get(a).missingSince)], [[a], "missing", true], "deleted: kept, missing, since when");
  const away = registry.get(a).revision;
  await write(file("c/b.md"), "# Other words, the same name\n");
  done = await reconcile();
  assert.deepEqual([idAt("c/b.md"), done.verdicts.get("c/b.md"), registry.get(a).state], [a, "same", "present"], "made again at its path: the same record (the path tier), whatever its words");
  assert.ok(registry.get(a).revision !== away && !registry.get(a).missingSince, "back from missing: a new location revision");
  // Deleted again; its words put back elsewhere in a later batch, under another name and under its own: not it (H1: a record
  // of before is told by its content only at its own path).
  await fs.writeFile(file("c/b.md"), moved);
  await reconcile(new Set(["c/b.md"]));
  registry.touch(a, await readOf("c/b.md"));
  await fs.rm(file("c/b.md"));
  await reconcile();
  await write(file("d.md"), moved);
  await write(file("e/b.md"), moved);
  done = await reconcile();
  const other = idAt("d.md");
  assert.ok(other && other !== a && idAt("e/b.md") !== a && registry.get(a).state === "missing" && done.moved.length === 0, "its words elsewhere later: other files, the old record kept missing");
  await fs.rm(file("e/b.md"));
  // Moved in one batch under another name (neither its inode): its words say nothing (a template's, a README's).
  registry.touch(other, await readOf("d.md"));
  await fs.rm(file("d.md"));
  await write(file("renamed-copy.md"), moved);
  done = await reconcile();
  assert.ok(idAt("renamed-copy.md") !== other && done.moved.length === 0, "another name in one batch: another file");
  await fs.rm(file("renamed-copy.md"));
  await write(file("d.md"), moved);
  done = await reconcile();
  assert.equal(idAt("d.md"), other, "put back at its own path: it");
  // Copied outside: a new file id, the same content; the original keeps its own (nothing shared).
  await fs.copyFile(file("d.md"), file("copy.md"));
  done = await reconcile();
  const copy = idAt("copy.md");
  assert.ok(copy && copy !== other && idAt("d.md") === other, "a copy: its own file id, the original's untouched");
  // Two of the same content and name where one went in this batch (neither its inode): no telling which, a new record each,
  // pending.
  registry.touch(other, await readOf("d.md"));
  await fs.rm(file("copy.md"));
  await write(file("x/d.md"), moved);
  await write(file("y/d.md"), moved);
  await fs.rm(file("d.md"));
  done = await reconcile();
  assert.ok(idAt("x/d.md") !== other && idAt("y/d.md") !== other, "two candidates: neither inherits");
  assert.deepEqual([done.verdicts.get("x/d.md"), registry.get(other).state], ["pending", "pending"], "said pending (待确认), both ways");
  // Gallery's own rename, said beforehand (expectMove): taken as said, whatever the evidence (the file written as it moves).
  const e1 = idAt("x/d.md");
  await fs.rename(file("x/d.md"), file("f.md"));
  await fs.writeFile(file("f.md"), "changed as it moved\n");
  done = await reconcile(new Set(), (relative) => (relative === "x/d.md" ? "f.md" : null));
  assert.deepEqual(done.moved.map(({ fileId, by }) => [fileId, by]), [[e1, "expected"]]);
  // Conflicting paths: a move onto a present record's path refused; a missing record's given up (its own path kept for recovery).
  await assert.rejects(registry.move(e1, { relativePath: "y/d.md" }), { code: "TAKEN" });
  await registry.move(e1, { relativePath: "inner/b.md" });
  assert.deepEqual([idAt("inner/b.md"), registry.get(e1).relativePath], [e1, "inner/b.md"], "onto the path a missing record had: it holds it");
  await fs.rename(file("f.md"), file("inner/b.md"));
  done = await reconcile();
  assert.equal(idAt("inner/b.md"), e1);
  // Unicode and case: a name in Chinese and with an emoji, renamed; another case of a name (M5: compared as spelt, a lookup
  // in another case found where the disk takes either).
  await write(file("周报 📘.md"), "周报\n");
  done = await reconcile();
  const weekly = idAt("周报 📘.md");
  await fs.rename(file("周报 📘.md"), file("周报 2.md"));
  done = await reconcile();
  assert.equal(idAt("周报 2.md"), weekly, "a name of any script, renamed: the same");
  if (process.platform === "win32" || process.platform === "darwin") {
    await fs.rename(file("周报 2.md"), file("tmp-case.md"));
    await fs.rename(file("tmp-case.md"), file("Weekly.md"));
    await reconcile();
    await fs.rename(file("Weekly.md"), file("WEEKLY.md"));
    done = await reconcile();
    assert.deepEqual([idAt("WEEKLY.md"), registry.get(weekly).relativePath, done.moved.map((each) => each.by)], [weekly, "WEEKLY.md", ["inode"]], "another case alone: the same file (its inode), its spelling as the disk has it");
    assert.equal(idAt("weekly.md"), weekly, "looked up in another case: found, the disk taking either");
  }
  // A folder registered by its junction: the shards and places go by the real root; the scan never follows a link inside.
  await fs.symlink(path.join(temporary, "elsewhere-notes"), file("link-out"), "junction").catch(() => {});
  await write(path.join(temporary, "elsewhere-notes", "x.md"), "outside\n");
  done = await reconcile();
  assert.equal(idAt("link-out/x.md"), null, "a file behind a junction in the folder: none of its");

  // The shard read again by another registry (another process: a command), and its lock: a write of one seen by the other.
  const second = createFileRegistry({ data, logger: quiet });
  await second.load();
  assert.equal(second.at(folder, "inner/b.md")?.fileId, e1, "the shard as written");
  const late = await second.register({ folderId: folder, relativePath: "late.md", evidence: null, format: "markdown" });
  await write(file("late.md"), "late\n");
  done = await reconcile();
  assert.equal(idAt("late.md"), late.fileId, "registered by another process first: the same record, never two for one path");
  // Evidence alone kept in memory, written within a few seconds and as the registry closes.
  registry.touch(late.fileId, { sha256: "0".repeat(64) });
  await registry.flush();
  assert.equal(recordsOnDisk(data, folder)[late.fileId].evidence.sha256, "0".repeat(64));
  // A files.json of 0.5.3 that does not read, and none before it: put away, never written over; its folder's files found again as new ones.
  {
    const broken = path.join(temporary, "broken-data");
    await write(path.join(broken, "folders", folder, "files.json"), "{not json");
    const fresh = createFileRegistry({ data: broken, logger: quiet });
    assert.deepEqual(fresh.records(folder), []);
    assert.equal(await fs.readFile(path.join(broken, "folders", folder, "files.json.before-0.5.4"), "utf8"), "{not json", "kept beside");
    await fresh.close();
  }
  // A loose file (opened by itself): a record of no folder, by its absolute path; its place's root the assets/ beside it (2b: 6.9's smallest scope).
  const loose = path.join(temporary, "loose.md");
  await write(loose, "loose\n");
  const looseRecord = await registry.register({ folderId: null, relativePath: loose, evidence: await evidenceAt(loose), format: "markdown" });
  assert.ok(recordsOnDisk(data)[looseRecord.fileId]?.relativePath === loose && registry.at(null, loose).fileId === looseRecord.fileId);
  assert.equal(registry.placeOf(looseRecord.fileId).resourceRoot, path.join(temporary, "assets"), "the smallest scope: itself and the assets/ beside it");
  assert.equal(registry.placeOf(looseRecord.fileId).baseDir, temporary, "its references read from its folder");

  // ---------- H1: what is no evidence ----------
  {
    const b = await bench("h1");
    // An empty file deleted, then weeks later a new empty file elsewhere (another start between).
    await write(b.at("drafts/untitled.md"), "");
    await b.sync();
    const untitled = await b.open("drafts/untitled.md");
    await fs.rm(b.at("drafts/untitled.md"));
    await b.sync();
    await b.restart();
    await write(b.at("journal/2026-12-07.md"), "");
    let made = await b.sync();
    assert.ok(b.idAt("journal/2026-12-07.md") !== untitled && made.moved.length === 0, "a new empty file: not the one deleted long ago (an empty file is no evidence)");
    // A daily note of a template's few lines deleted, then the next day's from the same template.
    const template = "## Tasks\n\n- [ ] \n\n## Notes\n";
    await write(b.at("daily/2026-12-01.md"), template);
    await b.sync();
    const day = await b.open("daily/2026-12-01.md");
    await fs.rm(b.at("daily/2026-12-01.md"));
    await b.sync();
    await write(b.at("daily/2026-12-07.md"), template);
    made = await b.sync();
    assert.ok(b.idAt("daily/2026-12-07.md") !== day && made.moved.length === 0, "a note of the same template: another file");
    // A README of a template's headings (73 bytes, under CONTENT_EVIDENCE_MIN) deleted with its folder, the same made in
    // another folder in a later batch: another file.
    const readme = "# Project\n\n## Goals\n\n## Decisions\n\n## Open questions\n\n## Risks\n\n## Links\n";
    await write(b.at("projectA/README.md"), readme);
    await b.sync();
    const projectA = await b.open("projectA/README.md");
    await fs.rm(b.at("projectA"), { recursive: true });
    await b.sync();
    await write(b.at("projectB/README.md"), readme);
    made = await b.sync();
    assert.ok(b.idAt("projectB/README.md") !== projectA && made.moved.length === 0, "a template README in another folder: another file");
    // A long note deleted; its words in a later batch under another name, and under its own name in another folder: not it
    // (a record of before is told by its content at its own path alone).
    const words = long("# Plan");
    await write(b.at("plan.md"), words);
    await b.sync();
    const plan = await b.open("plan.md");
    await fs.rm(b.at("plan.md"));
    await b.sync();
    await write(b.at("ideas/other.md"), words);
    await write(b.at("archive/plan.md"), words);
    made = await b.sync();
    assert.ok(b.idAt("ideas/other.md") !== plan && b.idAt("archive/plan.md") !== plan && made.moved.length === 0, "its words elsewhere later, under any name: other files");
    // In one batch, deleted and a note of its words made under another name (Obsidian's delete and new from a template): not it.
    const daily = long("## Tasks");
    await write(b.at("journal/a.md"), daily);
    await b.sync();
    const dayA = await b.open("journal/a.md");
    await fs.rm(b.at("journal/a.md"));
    await write(b.at("journal/b.md"), daily);
    made = await b.sync();
    assert.ok(b.idAt("journal/b.md") !== dayA && made.moved.length === 0, "one batch, another name: another file");
    // A file of a present one's words (a copy's original still there) where one of them went, of its name: which moved
    // cannot be told.
    const twin = long("# Twin");
    await write(b.at("z.md"), twin);
    await write(b.at("x.md"), twin);
    await b.sync();
    await b.open("z.md");
    const x = await b.open("x.md");
    await fs.rm(b.at("x.md"));
    await write(b.at("elsewhere/x.md"), twin);
    made = await b.sync();
    assert.deepEqual([b.idAt("elsewhere/x.md") !== x, made.verdicts.get("elsewhere/x.md"), b.reg.get(x).state], [true, "pending", "pending"], "a present file of the same content: nothing inherited, pending both ways");
  }

  // ---------- H2: edited while Gallery was not running, renamed while it runs ----------
  {
    const b = await bench("h2");
    await write(b.at("plan.md"), "# Plan\n\nfirst words\n");
    await b.sync();
    const plan = await b.open("plan.md");
    await b.restart(); // Gallery stops
    await fs.appendFile(b.at("plan.md"), "\nmore words, typed in another editor while Gallery was not running\n");
    await b.restart(); // and starts: the folder read whole
    await b.sync({ full: true });
    assert.equal(b.reg.get(plan).evidence.size, (await fs.stat(b.at("plan.md"))).size, "a full read takes in every file's evidence as it is now");
    await fs.rename(b.at("plan.md"), b.at("plan-v2.md"));
    const made = await b.sync({ touched: new Set(["plan.md", "plan-v2.md"]) });
    assert.deepEqual([b.idAt("plan-v2.md"), made.verdicts.get("plan-v2.md"), b.reg.get(plan).state], [plan, "moved", "present"], "renamed while it runs: followed");
    // Renamed and written in one batch: its inode and its time of making tell it (both kept by a rename and a write in place);
    // where the disk keeps no time of making (FAT's inodes are a directory entry's place, made again), not enough: pending.
    const c = await bench("h2-born");
    await write(c.at("a.md"), "v1\n");
    await c.sync();
    const it = c.idAt("a.md");
    assert.match(c.reg.get(it).evidence.birthtimeNs ?? "", /^\d+$/, "its time of making, in ns");
    await fs.rename(c.at("a.md"), c.at("renamed.md"));
    await fs.appendFile(c.at("renamed.md"), "edited in place\n");
    let again = await c.sync();
    assert.deepEqual([c.idAt("renamed.md"), again.moved.map((each) => each.by)], [it, ["inode"]], "the same inode and time of making, one gone and one come: the file");
    const noBirth = (relative) => evidenceAt(c.at(relative)).then((evidence) => evidence && { ...evidence, birthtimeNs: null });
    await fs.rename(c.at("renamed.md"), c.at("again.md"));
    await fs.appendFile(c.at("again.md"), "and again\n");
    again = await c.reg.reconcile(c.folderId, await c.list(), { statOf: noBirth });
    assert.deepEqual([c.idAt("again.md") !== it, again.verdicts.get("again.md")], [true, "pending"], "no time of making: its inode with another size is not enough");
  }

  // ---------- M1 (the reviews' M2 rule, 2026-12-07): another Native ID at a known document's path ----------
  {
    const b = await bench("m1");
    await write(b.at("report.html"), page(N1, "the first document"));
    await write(b.at("other.html"), page(N3, "another document"));
    await b.sync();
    const first = b.idAt("report.html");
    const other = b.idAt("other.html");
    await b.open("report.html");
    await b.open("other.html"); // both read (both pages open): each one's Native ID known
    assert.equal(b.reg.get(first).nativeId, N1);
    // Rewritten whole with a Native ID no other record has (an Agent's draft with another UUID, a made-up one), renamed over it:
    // the same file, the new Native ID taken (never a split).
    await fs.writeFile(b.at(".incoming"), page(N2, "the first, rewritten"));
    await fs.rename(b.at(".incoming"), b.at("report.html"));
    let made = await b.sync({ touched: new Set(["report.html"]) });
    assert.deepEqual([b.idAt("report.html"), b.reg.get(first).state, b.reg.get(first).nativeId], [first, "present", N2], "an unknown Native ID at its path: the same file, its Native ID taken");
    // A read between two batches that brings an unknown one: taken too (touch), the record answered.
    await fs.writeFile(b.at(".incoming"), page("44444444-4444-4444-8444-444444444444", "the first, again"));
    await fs.rename(b.at(".incoming"), b.at("report.html"));
    assert.equal(b.reg.touch(first, contentEvidence(await fs.readFile(b.at("report.html")), "report.html"))?.nativeId, "44444444-4444-4444-8444-444444444444", "touch: an unknown Native ID taken");
    await b.sync({ touched: new Set(["report.html"]) });
    // The two files swapped (the other document's Native ID, which another record has, at this path): told apart, by the batch
    // alone (touch says null, none split there: F1 M1), each record then where its own file went.
    const swap = b.at(".swap");
    await fs.rename(b.at("report.html"), swap);
    await fs.rename(b.at("other.html"), b.at("report.html"));
    await fs.rename(swap, b.at("other.html"));
    assert.equal(b.reg.touch(first, contentEvidence(await fs.readFile(b.at("report.html")), "report.html")), null, "touch: another known document there, null");
    assert.deepEqual([b.reg.get(first).state, b.reg.get(first).relativePath], ["present", "report.html"], "and nothing split by the read");
    made = await b.sync({ touched: new Set(["report.html", "other.html"]) });
    assert.deepEqual([b.idAt("report.html"), b.idAt("other.html")], [other, first], "swapped: each record where its own file is", JSON.stringify(made));
    // A register at a path whose present record now has another known document's Native ID, that document still in its own
    // place (a template, a copy): the path's record, the Native ID taken (two of one in a folder are copies; the coordinator's
    // rule on the recheck of 2a). The swap above, where it had left its place, is told apart.
    const registered = await b.reg.register({ folderId: b.folderId, relativePath: "report.html", evidence: { nativeId: "44444444-4444-4444-8444-444444444444" } });
    assert.deepEqual([registered.fileId, b.reg.get(other).state, b.reg.get(other).nativeId], [other, "present", "44444444-4444-4444-8444-444444444444"], JSON.stringify(registered));
  }

  // ---------- M4: a path's missing record claimed back; a folder away or read in part gives nothing up ----------
  {
    const b = await bench("m4");
    await write(b.at("a.md"), "first file\n");
    await b.sync();
    const first = await b.open("a.md");
    await fs.rm(b.at("a.md"));
    await b.sync(); // the watcher's first batch: the deletion
    await write(b.at("a.md"), "first file, edited back\n");
    let made = await b.sync(); // a later batch: the file there again
    assert.deepEqual([b.idAt("a.md"), made.verdicts.get("a.md")], [first, "same"], "deleted, then made again at its path in a later batch: the same, as in one batch");
    await write(b.at("b.md"), "b\n");
    await write(b.at("c.md"), "c\n");
    await b.sync();
    const ids = ["a.md", "b.md", "c.md"].map(b.idAt);
    // Its root away (a drive unplugged): read meanwhile (its scan lists nothing), nothing given up.
    await fs.rename(b.root, `${b.root}-away`);
    made = await b.sync({ present: new Map() });
    assert.deepEqual([made.skipped, made.lost.length, b.reg.records(b.folderId).map((each) => each.state)], ["absent", 0, ["present", "present", "present"]], "a root not there: nothing done");
    await fs.rename(`${b.root}-away`, b.root);
    await fs.appendFile(b.at("b.md"), "edited on another computer\n");
    // A listing whose root it did not read whole (partial ""): nothing given up for what it lacks.
    made = await b.sync({ present: new Map([["a.md", "markdown"]]), partial: [""] });
    assert.deepEqual([made.lost.length, b.reg.records(b.folderId).filter((each) => each.state === "present").length], [0, 3], "a listing said incomplete: no record given up");
    await b.sync({ full: true });
    assert.deepEqual(["a.md", "b.md", "c.md"].map(b.idAt), ids, "back whole: each the same");
    // One subfolder that did not read (its rights deny a listing), a file elsewhere deleted: that one given up, those under the
    // subfolder kept.
    await write(b.at("private/secret.md"), "secret\n");
    await write(b.at("memos/kept.md"), "kept\n");
    await b.sync();
    const secret = b.idAt("private/secret.md");
    await fs.rm(b.at("b.md"));
    const listed = new Map([...(await b.list())].filter(([relative]) => !relative.startsWith("private/")));
    made = await b.sync({ present: listed, full: true, partial: ["private"] });
    assert.deepEqual([made.lost.map((each) => each.path), b.reg.get(secret).state], [["b.md"], "present"], "the unread subfolder's documents kept, the deleted one elsewhere given up");
    // A scan says which folders it did not read whole: one past its limit, and (where the rights can be set) one it may not read.
    const cut = await scanFolder(b.root, { settings: { version: 1, exclude: [], gitignore: true }, limit: 1 });
    assert.ok(!cut.complete && cut.partial.length > 0 && !cut.partial.includes(""), `cut at its limit: the folders not reached said (${JSON.stringify(cut.partial)})`);
    if (process.platform === "win32") {
      const user = os.userInfo().username;
      let denied = false;
      try {
        execFileSync("icacls", [b.at("private"), "/deny", `${user}:(RD)`], { stdio: "ignore" });
        denied = true;
        const scan = await scanFolder(b.root, { settings: { version: 1, exclude: [], gitignore: true } });
        assert.deepEqual([scan.complete, scan.partial], [false, ["private"]], "a folder it may not read: said by its path");
      } finally {
        if (denied) execFileSync("icacls", [b.at("private"), "/remove:d", user], { stdio: "ignore" });
      }
    }
    // Deleted, and more than PATH_KEPT later another file made at its path: a new file (an unrelated note months on).
    let clock = Date.now();
    const d = await bench("m4-later", { now: () => clock });
    await write(d.at("memos/todo.md"), "# March todo\n");
    await d.sync();
    const march = await d.open("memos/todo.md");
    await fs.rm(d.at("memos/todo.md"));
    await d.sync();
    clock += PATH_KEPT + 60_000;
    await write(d.at("memos/todo.md"), "# Quarterly plan, written months later\n");
    made = await d.sync();
    assert.deepEqual([d.idAt("memos/todo.md") !== march, made.verdicts.get("memos/todo.md")], [true, "new"], "past PATH_KEPT: another file at its path");
  }

  // ---------- M5: names told apart only by case or by Unicode normalisation: two files ----------
  {
    const nf = path.join(temporary, "bench", "nf");
    await write(path.join(nf, "café.md".normalize("NFC")), "NFC file\n");
    await write(path.join(nf, "café.md".normalize("NFD")), "NFD file, another one\n");
    const names = await fs.readdir(nf);
    if (names.length === 2) {
      const reg = createFileRegistry({ data: path.join(temporary, "bench-data", "nf"), rootOf: () => nf, logger: quiet });
      const id = newFolderId();
      await reg.reconcile(id, new Map(names.map((name) => [name, "markdown"])), { statOf: (relative) => evidenceAt(path.join(nf, relative)) });
      const records = reg.records(id);
      assert.equal(new Set(records.map((each) => each.fileId)).size, 2, "NFC and NFD: two records");
      assert.notEqual(reg.at(id, names[0]).fileId, reg.at(id, names[1]).fileId, "each found by its own spelling");
    }
    const plain = path.join(temporary, "bench", "case-plain");
    await write(path.join(plain, "Readme.md"), "x\n");
    if (process.platform === "win32" || process.platform === "darwin") assert.equal(probeCase(plain), false, "an ordinary folder here takes a name in either case");
    if (process.platform === "win32") {
      const sensitive = path.join(temporary, "bench", "case-sensitive");
      await fs.mkdir(sensitive, { recursive: true });
      let made = false;
      try {
        execFileSync("fsutil", ["file", "setCaseSensitiveInfo", sensitive, "enable"], { stdio: "ignore" });
        made = true;
      } catch {}
      if (made) {
        await write(path.join(sensitive, "Notes.md"), "upper\n");
        await write(path.join(sensitive, "notes.md"), "lower, another file\n");
        assert.equal(probeCase(sensitive), true, "NTFS's case-sensitive folder told");
        const reg = createFileRegistry({ data: path.join(temporary, "bench-data", "case"), rootOf: () => sensitive, logger: quiet });
        const id = newFolderId();
        await reg.reconcile(id, new Map([["Notes.md", "markdown"], ["notes.md", "markdown"]]), { statOf: (relative) => evidenceAt(path.join(sensitive, relative)) });
        assert.deepEqual([reg.records(id).length, reg.at(id, "Notes.md").fileId !== reg.at(id, "notes.md").fileId], [2, true], "two names of two cases: two records, each its own place");
        assert.equal(reg.placeOf(reg.at(id, "notes.md").fileId).sourcePath, path.join(sensitive, "notes.md"));
        assert.equal(reg.at(id, "NOTES.md"), null, "no lookup in another case where the disk tells case apart");
      }
    }
  }

  // ---------- M2: the lock, a shard written under it, the cost of telling ----------
  {
    const lockFile = path.join(temporary, "locks", "x.json");
    await fs.mkdir(path.dirname(lockFile), { recursive: true });
    // Left by a process that ended: taken over at once.
    const ended = spawnSync(process.execPath, ["-e", "0"]).pid;
    await fs.writeFile(`${lockFile}.lock`, `${ended} gone`);
    let started = Date.now();
    await withLock(lockFile, async () => {});
    assert.ok(Date.now() - started < 2000, "a lock whose process ended: taken over at once");
    // Held by a process that runs (this one, for the test): waited for until it is let go, never taken from it.
    await fs.writeFile(`${lockFile}.lock`, `${process.pid} another-holder`);
    setTimeout(() => void fs.rm(`${lockFile}.lock`, { force: true }), 600);
    started = Date.now();
    await withLock(lockFile, async () => {});
    assert.ok(Date.now() - started >= 500, "a lock whose process runs: waited for");
    // One whose process runs but untouched for longer than a holder ever leaves it (its number used again): taken over.
    await fs.writeFile(`${lockFile}.lock`, `${process.pid} another-holder`);
    const past = new Date(Date.now() - 120_000);
    await fs.utimes(`${lockFile}.lock`, past, past);
    started = Date.now();
    await withLock(lockFile, async () => {});
    assert.ok(Date.now() - started < 2000, "untouched for minutes: taken over");

    // Another process's write between what a change was worked out of and its own write (a record it was worked out of renamed): that one is
    // refused, the other's taken in, the change made again; both changes kept. (One of other files alone: file-registry-mend.mjs.)
    const warned = [];
    let between = null; // (what comes in just before the next write)
    const open = (options) => {
      const store = openRegistryStoreSync(options);
      return Object.create(store, { write: { value: async (changes) => (await between?.(), store.write(changes)) } });
    };
    const b = await bench("m2", { logger: { warn: (line) => warned.push(line), info() {} }, open });
    await write(b.at("a.md"), "a\n");
    await b.sync();
    const one = (await b.reg.register({ folderId: b.folderId, relativePath: "one.md" })).fileId;
    const foreign = newFileId();
    between = async () => {
      between = null;
      await changeOnDisk(b.data, b.folderId, (records) => ({ [one]: { ...records[one], relativePath: "one more.md" }, [foreign]: { relativePath: "theirs.md", format: "markdown", evidence: {}, state: "present", nativeId: null, created: new Date().toISOString(), revision: "000000000000" } }));
    };
    await b.reg.register({ folderId: b.folderId, relativePath: "two.md" });
    assert.deepEqual(Object.values(recordsOnDisk(b.data, b.folderId)).map((each) => each.relativePath).sort(), ["a.md", "one more.md", "theirs.md", "two.md"], "the other process's changes and this one's, both");
    assert.deepEqual(b.reg.records(b.folderId).map((each) => each.relativePath).sort(), ["a.md", "one more.md", "theirs.md", "two.md"], "and here");
    assert.ok(warned.some((line) => line.includes("another process wrote the files' records meanwhile")), "said");
    // Telling 6000 gone from 6000 come, nothing alike: linear (nothing else is answered meanwhile).
    const many = (n, base, sha) => Array.from({ length: n }, (_, at) => ({ fileId: `c${at}`, relativePath: `${base}${at}.md`, evidence: { ino: String(base === "p" ? 9e6 + at : 1e6 + at), dev: "1", size: at, mtimeMs: at, sha256: `${sha}${at}`, nativeId: null }, recent: true }));
    started = performance.now();
    matchFiles(many(6000, "c", "s"), many(6000, "p", "t"));
    assert.ok(performance.now() - started < 1000, `matchFiles linear (${Math.round(performance.now() - started)} ms)`);
  }

  // ---------- L2, L3: the records' backup; Gallery's own write written at once ----------
  {
    const b = await bench("l2", { server: true }); // (a server's: the day's backup made as it closes)
    await write(b.at("x.md"), "x\n");
    await b.sync();
    const x = b.idAt("x.md");
    await write(b.at("y.md"), "y\n");
    await b.sync();
    await b.reg.close();
    const stored = path.join(b.data, "files.db");
    const backups = async () => (await fs.readdir(b.data)).filter((name) => name.startsWith("files.db.backup-"));
    assert.equal((await backups()).length, 1, "the day's backup kept beside it");
    await fs.writeFile(stored, "{torn");
    for (const beside of ["-wal", "-shm"]) await fs.rm(`${stored}${beside}`, { force: true });
    const again = createFileRegistry({ data: b.data, rootOf: () => b.root, logger: quiet });
    assert.equal(again.at(b.folderId, "x.md")?.fileId, x, "a database that does not read: its backup read instead, its ids kept");
    assert.ok(recordsOnDisk(b.data, b.folderId)[x], "and put back in its place");
    assert.ok((await fs.readdir(b.data)).some((name) => name.startsWith("files.db.unread-")), "the torn one kept beside");
    await again.close();

    const c = await bench("l3");
    await write(c.at("a.md"), "v1\n");
    await c.sync();
    const it = c.idAt("a.md");
    // Gallery saves (a temp file renamed over: another inode), its evidence written at once; the process ends right after
    // (never closed, no flush); the file is renamed while Gallery is not running; the next start still knows it.
    await fs.writeFile(c.at(".a.md.tmp"), "v2 written by Gallery\n");
    await fs.rename(c.at(".a.md.tmp"), c.at("a.md"));
    await c.reg.written(it, { ...(await evidenceAt(c.at("a.md"))), ...contentEvidence(await fs.readFile(c.at("a.md")), "a.md") });
    c.kill();
    await fs.rename(c.at("a.md"), c.at("b.md"));
    const made = await c.sync({ full: true });
    assert.deepEqual([c.idAt("b.md"), made.moved.map((each) => each.by)], [it, ["inode"]], "saved, ended at once, renamed while off: known by the inode its save wrote");
  }

  // ---------- a server's start reads the records in slices: the same as read at once, whoever asks meanwhile ----------
  {
    const b = await bench("slices");
    const record = (relativePath) => ({ relativePath, format: "markdown", evidence: { size: 1 }, state: "present", nativeId: null, created: "2026-12-23T00:00:00.000Z", revision: "000000000000" });
    await changeOnDisk(b.data, b.folderId, () => Object.fromEntries(Array.from({ length: 3000 }, (_, at) => [newFileId(), record(`n${at}.md`)])));
    const told = (reg) => JSON.stringify(reg.records(b.folderId));
    const atOnce = told(b.reg);
    assert.equal(b.reg.records(b.folderId).length, 3000);
    const server = (options = {}) => createFileRegistry({ data: b.data, rootOf: () => b.root, logger: quiet, server: true, ...options });
    // On a clock of the test's own, 5 ms gone at each look at it: these 3,000 are read within one slice (16 ms) on a quick machine,
    // which owes nobody a turn. The store then gives one each 500 rows (2 looks, its slice 8 ms), the registry's laying down of
    // them one each 256 (4 looks 64 apart, its slice 20 ms), twice over (by their first letters, then each group).
    let laid = 0;
    let sliced = server({ pace: { turn: () => { laid++; return new Promise((resolve) => setImmediate(resolve)); } } });
    let turns = 0;
    let on = true;
    const tick = () => { turns++; if (on) setImmediate(tick); };
    let clock = 0;
    performance.now = () => (clock += 5);
    try {
      setImmediate(tick);
      await sliced.load();
    } finally {
      delete performance.now; // the prototype's again
      on = false;
    }
    assert.ok(laid >= 20 && turns - laid >= 5, `the event loop had its turns as the rows were read and as they were laid down (${turns}, ${laid} of them the latter's)`);
    assert.equal(told(sliced), atOnce, "every record, in the same order (their ids')");
    await sliced.close();
    // Asked for while it is read: answered whole, and a change made then stays.
    sliced = server();
    const loading = sliced.load();
    for (let at = 0; at < 3; at++) await new Promise((resolve) => setImmediate(resolve));
    const one = b.idAt("n7.md");
    assert.equal(sliced.get(one)?.relativePath, "n7.md", "one asked for meanwhile");
    await sliced.update(one, { format: "text" });
    await loading;
    assert.equal(sliced.get(one).format, "text", "a change made meanwhile");
    assert.equal(sliced.records(b.folderId).length, 3000);
    assert.equal(recordsOnDisk(b.data, b.folderId)[one].format, "text", "and written");
    await sliced.close();
    await b.reg.close();
  }

  // ---------- L4: the trash: the file moved first, its records after ----------
  {
    const b = await bench("l4");
    await write(b.at("gone.md"), "to the trash\n");
    await b.sync();
    const it = b.idAt("gone.md");
    const store = await openFolderStore({ id: folderProjectId(b.folderId), root: b.root, state: path.join(b.data, "folders", b.folderId), data: b.data, registry: b.reg, states: createDocumentStates({ data: b.data }) });
    const trash = path.join(b.data, "folders", b.folderId, "trash", "e1", "item");
    await fs.mkdir(trash, { recursive: true });
    assert.ok(await store.moveOut("gone.md", path.join(trash, "gone.md")));
    await b.sync(); // the watcher's batch between the two: the file gone, never a new one at its path
    await store.trashDocs([it], "e1");
    assert.deepEqual([b.reg.records(b.folderId).length, b.reg.get(it).state, b.reg.get(it).trashed], [1, "missing", "e1"], "one record, in the trash");
  }

  // ---------- L7: two documents whose page ids are alike ----------
  {
    // Two file ids whose eight-character page ids (a hash) meet, found once by trying 1.75 million.
    const [one, two] = ["ncw2l4a2iwhoj3exls4v5dgai4", "khulvqfgfr5lh22zyhcmiaaqne"];
    assert.equal(pageId(one), pageId(two));
    const links = new Map([[one, pageId(one)], [two, pageId(two)], [newFileId(), "x"]]);
    assert.deepEqual(pagesOfLink(links, `Title-${pageId(one)}`).sort(), [one, two].sort(), "both named: the caller says so, never the first taken");
    assert.deepEqual(pagesOfLink(links, one), [one], "by the file id itself: that one");
  }

  // ---------- L9: missing records with nothing kept are dropped after a while ----------
  {
    let clock = Date.now();
    const states = createDocumentStates({ data: path.join(temporary, "bench-data", "l9") });
    const b = await bench("l9", { now: () => clock, states });
    await write(b.at("kept.md"), "kept\n");
    await write(b.at("bare.md"), "bare\n");
    await b.sync();
    const [kept, bare] = [b.idAt("kept.md"), b.idAt("bare.md")];
    await write(path.join(states.for(kept).history, "1.md"), "a version");
    await fs.rm(b.at("kept.md"));
    await fs.rm(b.at("bare.md"));
    await b.sync();
    clock += MISSING_KEPT + 1000;
    let made = await b.sync();
    assert.deepEqual([made.dropped, Boolean(b.reg.get(bare))], [[], true], "only a full read drops");
    made = await b.sync({ full: true });
    assert.deepEqual([made.dropped, b.reg.get(bare), b.reg.get(kept)?.state], [[bare], null, "missing"], "missing past MISSING_KEPT with nothing kept: dropped; one with its history: kept");
  }

  // ---------- two data folders, one Gallery document: its Native ID read, never written ----------
  {
    const shared = path.join(temporary, "shared");
    const nativeId = "6f9619ff-8b86-4d01-b42d-00cf4fc964ff";
    const html = `<!doctype html><html><head><meta name="gallery:id" content="${nativeId.toUpperCase()}"><title>t</title></head><body><main class="doc-page" data-doc-id="${nativeId}"><p>x</p></main></body></html>\n`;
    await write(path.join(shared, "doc.html"), html);
    assert.equal(nativeIdIn(html), nativeId, "the <head>'s gallery:id, lower case");
    assert.equal(nativeIdIn('<main data-doc-id="not-a-uuid">'), null);
    const one = createFileRegistry({ data: path.join(temporary, "data-one"), rootOf: () => shared, logger: quiet });
    const two = createFileRegistry({ data: path.join(temporary, "data-two"), rootOf: () => shared, logger: quiet });
    const options = { statOf: (relative) => evidenceAt(path.join(shared, relative)), readOf: async (relative) => contentEvidence(await fs.readFile(path.join(shared, relative)), relative) };
    const listed = new Map([["doc.html", "web-html"]]);
    await one.reconcile(folder, listed, options);
    await two.reconcile(folder, listed, options);
    const [first, again] = [one.at(folder, "doc.html"), two.at(folder, "doc.html")];
    for (const [reg, record] of [[one, first], [two, again]]) reg.touch(record.fileId, contentEvidence(await fs.readFile(path.join(shared, "doc.html")), "doc.html"));
    assert.ok(first.fileId !== again.fileId, "a file id each, of each machine's own");
    assert.deepEqual([one.get(first.fileId).nativeId, two.get(again.fileId).nativeId], [nativeId, nativeId], "the one Native ID, read alike");
    assert.equal(await fs.readFile(path.join(shared, "doc.html"), "utf8"), html, "never rewritten (its upper case kept)");
    // Another Native ID at its path that no other record has (an Agent's rewrite with another UUID): the same file, the new one
    // taken (the reviews' M2 rule, 2026-12-07; two files swapped are told apart: M1 above).
    const replaced = html.replaceAll(nativeId.toUpperCase(), "11111111-2222-4333-8444-555555555555").replaceAll(nativeId, "11111111-2222-4333-8444-555555555555");
    await fs.writeFile(path.join(shared, "doc.html"), replaced);
    const after = await one.reconcile(folder, listed, { ...options, touched: new Set(["doc.html"]) });
    const now = one.at(folder, "doc.html");
    assert.ok(now.fileId === first.fileId && after.verdicts.get("doc.html") !== "new" && one.get(first.fileId).state === "present", "an unknown Native ID at its path: the same file");
    assert.equal(nativeIdOf(now.nativeId), "11111111-2222-4333-8444-555555555555");
  }

  // ---------- the rules alone (matchFiles, the contract's) ----------
  {
    const ev = (fields) => ({ size: null, mtimeMs: null, ino: null, dev: null, birthtimeNs: null, sha256: null, nativeId: null, ...fields });
    const reused = matchFiles([{ fileId: "x", relativePath: "o.md", evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1 }) }], [{ relativePath: "n.md", evidence: ev({ ino: "7", dev: "1", size: 9, mtimeMs: 2 }) }]);
    assert.deepEqual([reused.pairs, [...reused.unsure.fileIds], [...reused.unsure.paths]], [[], ["x"], ["n.md"]], "the same inode, another size, no time of making: unsure");
    // Must 1 of the second review: the same inode alone tells a file only with the same time of making.
    const born = matchFiles([{ fileId: "x", relativePath: "o.md", recent: true, evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1, birthtimeNs: "100" }) }], [{ relativePath: "n.md", evidence: ev({ ino: "7", dev: "1", size: 9, mtimeMs: 2, birthtimeNs: "100" }) }]);
    assert.deepEqual(born.pairs, [{ fileId: "x", relativePath: "n.md", by: "inode" }], "gone in this batch, the same inode and time of making: the file");
    const remade = matchFiles([{ fileId: "x", relativePath: "o.md", recent: true, evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1, birthtimeNs: "100" }) }], [{ relativePath: "n.md", evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1, birthtimeNs: "200" }) }]);
    assert.deepEqual([remade.pairs, remade.unsure.fileIds.size], [[], 0], "the same inode, another time of making (FAT, a share: an inode given again): another file, even of the same size and time");
    // NTFS's tunnelling (the recheck of 2a): a -> c, then b -> a within 15 s; a.html takes a's time of making, b's inode, size and time.
    const rotated = matchFiles([
      { fileId: "A", relativePath: "a.html", recent: true, not: "a.html", evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1, birthtimeNs: "100" }) },
      { fileId: "B", relativePath: "b.html", recent: true, evidence: ev({ ino: "8", dev: "1", size: 4, mtimeMs: 2, birthtimeNs: "200" }) },
    ], [{ relativePath: "c.html", evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1, birthtimeNs: "100" }) }, { relativePath: "a.html", evidence: ev({ ino: "8", dev: "1", size: 4, mtimeMs: 2, birthtimeNs: "100" }) }]);
    assert.deepEqual(rotated.pairs.map((each) => `${each.fileId} ${each.relativePath}`).sort(), ["A c.html", "B a.html"], "tunnelled: the time of making another's that was at its path, its own inode, size and time tell it");
    const noTime = matchFiles([{ fileId: "x", relativePath: "o.md", recent: true, evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1 }) }], [{ relativePath: "n.md", evidence: ev({ ino: "7", dev: "1", size: 9, mtimeMs: 2 }) }]);
    assert.deepEqual([noTime.pairs, noTime.unsure.fileIds.size], [[], 1], "a disk that keeps no time of making: its inode alone not enough");
    const old = matchFiles([{ fileId: "x", relativePath: "o.md", evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1, birthtimeNs: "100" }) }], [{ relativePath: "n.md", evidence: ev({ ino: "7", dev: "1", size: 9, mtimeMs: 2, birthtimeNs: "100" }) }]);
    assert.deepEqual([old.pairs, old.unsure.fileIds.size], [[], 1], "one gone before: its inode alone not enough");
    // (0.5.4: a burst of changes tells that it is gone, and its new name is found a moment after.)
    const justGone = (birthtimeNs) => matchFiles([{ fileId: "x", relativePath: "o.md", justGone: true, evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1, birthtimeNs: "100" }) }], [{ relativePath: "n.md", evidence: ev({ ino: "7", dev: "1", size: 9, mtimeMs: 2, birthtimeNs }) }]);
    assert.deepEqual([justGone("100").pairs, justGone("200").pairs], [[{ fileId: "x", relativePath: "n.md", by: "inode" }], []], "one gone a moment before: its inode and its time of making, as one gone in this batch");
    // (Two records of one file, the first given up a moment before: the one that went in this batch is it, and the other is left.)
    const two = matchFiles([
      { fileId: "before", relativePath: "p.md", justGone: true, evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1, birthtimeNs: "100" }) },
      { fileId: "now", relativePath: "o.md", recent: true, evidence: ev({ ino: "7", dev: "1", size: 4, mtimeMs: 2, birthtimeNs: "100" }) },
    ], [{ relativePath: "n.md", evidence: ev({ ino: "7", dev: "1", size: 9, mtimeMs: 5, birthtimeNs: "100" }) }]);
    assert.deepEqual(two.pairs, [{ fileId: "now", relativePath: "n.md", by: "inode" }], "the one gone in this batch first");
    // (One file at two names, both given up a moment before: which it is at another name is not known, but one back at its own path is itself.)
    const linked = { ino: "7", dev: "1", size: 3, mtimeMs: 1, birthtimeNs: "100" };
    const went = (fileId, relativePath) => ({ fileId, relativePath, justGone: true, missingSince: new Date(1000).toISOString(), evidence: ev(linked) });
    const own = [{ fileId: "p", relativePath: "p.md", by: "path" }];
    assert.deepEqual(matchFiles([went("p", "p.md")], ["n.md", "p.md"].map((relativePath) => ({ relativePath, evidence: ev({ ...linked, size: 9, mtimeMs: 5 }) })), { now: 2000 }), { pairs: own, unsure: { fileIds: new Set(), paths: new Set() } }, "two names now");
    assert.deepEqual(matchFiles([went("p", "p.md"), went("o", "o.md")], [{ relativePath: "n.md", evidence: ev({ ...linked, size: 9, mtimeMs: 5 }) }, { relativePath: "p.md", evidence: ev({ ...linked, ino: "8", size: 0 }) }], { now: 2000 }).pairs, own, "two names before");
    // The native tier (the reviews' M3, the user's 9.7, 5th): a record gone in this batch by its Native ID alone; one gone before
    // with its name, path or content alike too, else both pending.
    const nativeOld = matchFiles([{ fileId: "x", relativePath: "a/o.html", evidence: ev({ nativeId: "u1" }) }], [{ relativePath: "b/n.html", evidence: ev({ nativeId: "u1" }) }]);
    assert.deepEqual([nativeOld.pairs, [...nativeOld.unsure.fileIds], [...nativeOld.unsure.paths]], [[], ["x"], ["b/n.html"]], "a Native ID alone, of a record gone before: left pending");
    assert.deepEqual(matchFiles([{ fileId: "x", relativePath: "a/n.html", evidence: ev({ nativeId: "u1" }) }], [{ relativePath: "b/n.html", evidence: ev({ nativeId: "u1" }) }]).pairs.map((each) => each.by), ["native"], "with its name alike too: it");
    assert.deepEqual(matchFiles([{ fileId: "x", relativePath: "a/o.html", recent: true, evidence: ev({ nativeId: "u1" }) }], [{ relativePath: "b/n.html", evidence: ev({ nativeId: "u1" }) }]).pairs.map((each) => each.by), ["native"], "gone in this batch: its Native ID enough");
    // The content tier: a candidate gone in this batch of its name, or one from before at its own path.
    const big = CONTENT_EVIDENCE_MIN;
    const content = (candidate, relativePath) => matchFiles([{ fileId: "x", evidence: ev({ sha256: "s" }), ...candidate }], [{ relativePath, evidence: ev({ sha256: "s", size: big }) }]).pairs.map((each) => each.by);
    assert.deepEqual(content({ relativePath: "a/n.md", recent: true }, "b/n.md"), ["content"], "gone in this batch, its name elsewhere: it");
    assert.deepEqual(content({ relativePath: "a/n.md", recent: true }, "a/other.md"), [], "gone in this batch, another name: not it");
    assert.deepEqual(content({ relativePath: "a/n.md", recent: true, nativeId: "u" }, "a/other.md").length, 0, "a Native ID the file lacks: not it");
    assert.deepEqual(content({ relativePath: "a/n.md" }, "b/n.md"), [], "from before, its name elsewhere: not it");
    assert.deepEqual(content({ relativePath: "a/n.md" }, "a/n.md"), ["content"], "from before, at its own path: it");
    // The path tier: within PATH_KEPT of now.
    const at = Date.parse("2026-12-07T00:00:00Z");
    const pathTier = (days) => matchFiles([{ fileId: "x", relativePath: "p.md", missingSince: new Date(at - days * 86_400_000).toISOString(), evidence: ev({}) }], [{ relativePath: "p.md", evidence: ev({}) }], { now: at }).pairs.map((each) => each.by);
    assert.deepEqual([pathTier(29), pathTier(31)], [["path"], []], "gone 29 days: its path claims it back; 31: not");
    const native = matchFiles([{ fileId: "x", relativePath: "x.html", nativeId: "u", evidence: ev({}) }, { fileId: "y", relativePath: "y.html", nativeId: "u", evidence: ev({}) }], [{ relativePath: "n.html", evidence: ev({ nativeId: "u" }) }]);
    assert.deepEqual([native.pairs, native.unsure.fileIds.size], [[], 2], "one Native ID, two records not there: neither");
    const held = matchFiles([{ fileId: "x", relativePath: "x.html", nativeId: "u", evidence: ev({}) }], [{ relativePath: "n.html", evidence: ev({ nativeId: "u" }) }], { held: { nativeIds: new Set(["u"]) } });
    assert.deepEqual([held.pairs, held.unsure.fileIds.size], [[], 1], "a Native ID a present file has: it says nothing, unsure");
    const otherDevice = matchFiles([{ fileId: "x", relativePath: "o.md", evidence: ev({ ino: "7", dev: "1", size: 3, mtimeMs: 1 }) }], [{ relativePath: "n.md", evidence: ev({ ino: "7", dev: "2", size: 3, mtimeMs: 1 }) }]);
    assert.deepEqual([otherDevice.pairs, otherDevice.unsure.fileIds.size], [[], 0], "the same inode on another device: another file");
    const short = matchFiles([{ fileId: "x", relativePath: "o.md", recent: true, evidence: ev({ sha256: "s" }) }], [{ relativePath: "n.md", evidence: ev({ sha256: "s", size: CONTENT_EVIDENCE_MIN - 1 }) }]);
    assert.deepEqual(short.pairs, [], "a content too short: no evidence");
    // Two put back at their own paths, of one content: the content says nothing between them, their paths do.
    const back = matchFiles([{ fileId: "x", relativePath: "x.md", evidence: ev({ sha256: "s" }) }, { fileId: "y", relativePath: "y.md", evidence: ev({ sha256: "s" }) }], [{ relativePath: "x.md", evidence: ev({ sha256: "s", size: 100 }) }, { relativePath: "y.md", evidence: ev({ sha256: "s", size: 100 }) }]);
    assert.deepEqual(back.pairs.map((each) => [each.fileId, each.relativePath, each.by]).sort(), [["x", "x.md", "path"], ["y", "y.md", "path"]]);
    const vetoed = matchFiles([{ fileId: "x", relativePath: "p.html", nativeId: "u", evidence: ev({}) }], [{ relativePath: "p.html", evidence: ev({ nativeId: "v" }) }]);
    assert.deepEqual(vetoed.pairs, [], "the same path, another Native ID: another file");
  }

  // ---------- the DocumentStateStore ----------
  {
    const states = createDocumentStates({ data });
    const kinds = states.for(a);
    assert.deepEqual(Object.keys(kinds).sort(), Object.keys(STATE_KINDS).sort(), "each kind of the contract");
    assert.equal(kinds.history, path.join(data, "documents", a, "history"));
    assert.equal(kinds.meta, path.join(data, "documents", a, "meta.json"));
    assert.equal(states.cache("search"), path.join(data, "cache", "search"), "the caches apart");
    assert.throws(() => states.for("../../etc"), /no file id/, "no request's word becomes a path");
    assert.throws(() => states.for("doc-abcdefgh"), /no file id/);
    await write(path.join(kinds.history, "x.md"), "kept");
    const forgotten = await createFileRegistry({ data, states, logger: quiet }).forget(copy);
    assert.equal(forgotten.fileId, copy);
    await write(path.join(states.for(other).history, "y.md"), "kept");
    const archived = await states.archive(other);
    assert.ok(archived.startsWith(path.join(data, "archive")) && nodeFs.existsSync(path.join(archived, "history", "y.md")) && !states.has(other), "set aside, never deleted");
  }

  // ---------- a folder store over the registry: the runtime's view of it ----------
  {
    const store = await openFolderStore({ id: added.id, root: notes, data, registry });
    assert.ok(store.list().every((doc) => isFileId(doc.id)));
    assert.equal(store.fileOf(e1), file("inner/b.md"));
    assert.equal(store.idOf(file("inner/b.md")), e1);
    assert.equal(store.recordOf(a).gone, true, "a record not there: gone to the folder's list");
  }

  // ---------- L5: a command while a server runs reads the registry alone ----------
  {
    const { scannedDocs } = await import("../../src/cli/markdown-docs.mjs");
    const announcement = serviceLocation().serverFile;
    await write(announcement, JSON.stringify({ port: 1, pid: process.pid, token: "t", home: temporary }));
    try {
      await write(file("unseen.md"), "made while the server runs\n");
      const docs = await scannedDocs(added.id, notes);
      assert.ok(![...docs.values()].some((doc) => doc.path === "unseen.md"), "no file taken in by the command");
      assert.equal(createFileRegistry({ data, logger: quiet }).at(folder, "unseen.md"), null, "nothing written to the shard (the server's watcher takes it in)");
    } finally {
      await fs.rm(announcement, { force: true });
      await fs.rm(file("unseen.md"), { force: true });
    }
  }

  // ---------- the one-time move of the data of before 1b ----------
  {
    const old = path.join(temporary, "old-data");
    const oldRoot = path.join(temporary, "old-notes");
    await write(path.join(oldRoot, "a.md"), "# A\n");
    await write(path.join(oldRoot, "sub", "b.md"), "# B\n");
    const key = process.platform === "win32" || process.platform === "darwin" ? path.resolve(oldRoot).toLowerCase() : path.resolve(oldRoot);
    const oldId = `fp-${(await import("node:crypto")).createHash("sha256").update(key).digest("hex").slice(0, 6)}`;
    const state = path.join(old, "folders", oldId);
    await write(path.join(old, "folders.json"), JSON.stringify({ version: 1, folders: [{ root: oldRoot, added: "2026-12-05T00:00:00.000Z" }] }));
    await write(path.join(state, "project.json"), JSON.stringify({ version: 1, exclude: [], gitignore: true, trust: "trusted" }));
    await write(path.join(state, "docs.json"), JSON.stringify({ version: 1, docs: {
      "doc-aaaaaaaa": { path: "a.md", format: "markdown", born: "2026-12-05T01:00:00.000Z" },
      "doc-bbbbbbbb": { path: "sub/b.md", format: "markdown", born: "2026-12-05T02:00:00.000Z", placeholder: "sub/b.md" },
      "doc-cccccccc": { path: "c.md", format: "markdown", born: "2026-12-05T03:00:00.000Z", gone: true, trashed: "e1-abc" },
    }, dirs: ["empty"] }));
    await write(path.join(state, "meta.json"), JSON.stringify({ version: 1, docs: { "doc-aaaaaaaa": { icon: "📘", look: { font: "serif" } } }, dirs: { sub: { icon: "📁" } } }));
    await write(path.join(state, "order.json"), JSON.stringify({ version: 1, dirs: { "": { docs: ["doc-bbbbbbbb", "doc-aaaaaaaa"], folders: ["sub"] } } }));
    await write(path.join(state, "ids", "doc-aaaaaaaa.json"), JSON.stringify({ version: 1, versions: [{ hash: "h", ids: ["abcdefgh"] }] }));
    await write(path.join(state, "state", "history", "doc-aaaaaaaa", "1.md"), "# A old\n");
    await write(path.join(state, "state", "receipts", "doc-aaaaaaaa", "r.json"), "{}");
    await write(path.join(state, "state", "snapshots", "0123456789abcdef.html"), "x");
    await write(path.join(state, "search.json"), "{}");
    await write(path.join(state, "trash", "e1-abc", "entry.json"), JSON.stringify({ version: 1, id: "e1-abc", kind: "folder-doc", path: "c.md", docs: [{ id: "doc-cccccccc", path: "", format: "markdown" }] }));
    // The sidebar's file (the data folder's workbench.json) holding the folder's column.
    const sidebar = path.join(old, "workbench.json");
    await write(sidebar, JSON.stringify({ version: 2, groups: [{ id: "docs" }, { id: oldId, folder: oldId }, { id: "fp-000000", folder: "fp-000000" }, { id: "g-x" }], children: { "": [] } }));
    assert.ok(needsFolderMigration({ data: old }));
    // Cut short once: the folder moved, a document's id given and its meta.json written (L6: written again the same, nothing
    // is said left behind), nothing else.
    const cutId = randomBase32Id();
    const cutA = newFileId();
    await write(path.join(old, "migrations", "unify-1b-folders.json"), JSON.stringify({ id: "unify-1b-folders", at: "2026-12-07T00:00:00.000Z", folders: [{ root: oldRoot, from: oldId, to: cutId, added: "2026-12-05T00:00:00.000Z", docs: { "doc-aaaaaaaa": cutA }, left: [], done: false }] }));
    await write(createDocumentStates({ data: old }).for(cutA).meta, `${JSON.stringify({ version: 1, icon: "📘", look: { font: "serif" } }, null, 2)}\n`);
    await fs.rename(state, path.join(old, "folders", cutId));
    const moved = await migrateFolderState({ data: old, logger: quiet, });
    const entry = moved.folders[0];
    assert.equal(entry.to, cutId, "taken up where it stopped: the id the record gave");
    assert.deepEqual([entry.docs["doc-aaaaaaaa"], entry.left], [cutA, []], "its documents' ids as given; what a run cut short did already is nothing left behind");
    const now = foldersOf(await fs.readFile(path.join(old, "folders.json"), "utf8"));
    assert.deepEqual([now.version, now.folders.map((each) => each.id), now.legacy], [2, [cutId], []], "the registry of version 2, its id the random one");
    assert.match(now.folders[0].identity, /^\d+:\d+$/, "its root's identity kept");
    const fresh = path.join(old, "folders", cutId);
    assert.ok(nodeFs.existsSync(path.join(fresh, "settings.json")) && !nodeFs.existsSync(path.join(fresh, "project.json")) && !nodeFs.existsSync(path.join(fresh, "docs.json")), "settings.json; no docs.json");
    const shard = recordsOnDisk(old, cutId);
    const ids = entry.docs;
    assert.ok(Object.values(ids).every(isFileId) && Object.keys(ids).length === 3, "each doc id a new file id");
    assert.deepEqual([shard[ids["doc-aaaaaaaa"]].relativePath, shard[ids["doc-aaaaaaaa"]].created, shard[ids["doc-bbbbbbbb"]].placeholder, shard[ids["doc-cccccccc"]].state, shard[ids["doc-cccccccc"]].trashed], ["a.md", "2026-12-05T01:00:00.000Z", "sub/b.md", "missing", "e1-abc"], "path, birth, placeholder, the trash's");
    const kinds = createDocumentStates({ data: old }).for(ids["doc-aaaaaaaa"]);
    assert.equal(await fs.readFile(path.join(kinds.history, "1.md"), "utf8"), "# A old\n", "its history by its file id");
    assert.ok(nodeFs.existsSync(path.join(kinds.receipts, "r.json")) && nodeFs.existsSync(path.join(kinds.ids, "versions.json")), "its receipts, its shadow ids");
    assert.deepEqual(JSON.parse(await fs.readFile(kinds.meta, "utf8")), { version: 1, icon: "📘", look: { font: "serif" } }, "its icon and look");
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(fresh, "meta.json"), "utf8")), { version: 1, dirs: { sub: { icon: "📁" } } }, "the folders' icons stay the folder's");
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(fresh, "order.json"), "utf8")).dirs[""].docs, [ids["doc-bbbbbbbb"], ids["doc-aaaaaaaa"]], "the order by file ids");
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(fresh, "made.json"), "utf8")).dirs, ["empty"], "the folders Gallery made");
    assert.equal(JSON.parse(await fs.readFile(path.join(fresh, "trash", "e1-abc", "entry.json"), "utf8")).docs[0].id, ids["doc-cccccccc"], "the trash's entry by file ids");
    assert.ok(!nodeFs.existsSync(path.join(fresh, "state")) && !nodeFs.existsSync(path.join(fresh, "ids")) && !nodeFs.existsSync(path.join(fresh, "search.json")), "the old places gone (the search index a cache, the snapshots merge bases)");
    assert.ok(nodeFs.existsSync(path.join(old, "migrations", "unify-1b-folders", cutId, "docs.json")), "the old docs.json kept in the record's folder");
    const outline = JSON.parse(await fs.readFile(sidebar, "utf8"));
    assert.deepEqual(outline.groups, [{ id: "docs" }, { id: folderProjectId(cutId), folder: folderProjectId(cutId) }, { id: "g-x" }], "the column by its new id, where it was; one of no folder dropped");
    const record = JSON.parse(await fs.readFile(path.join(old, "migrations", "unify-1b-folders.json"), "utf8"));
    assert.ok(record.finished && record.folders[0].done, "its record");
    assert.equal(await migrateFolderState({ data: old, logger: quiet }), null, "done again: nothing to do");
    assert.equal(needsFolderMigration({ data: old }), false);
    // The registry reads the moved records: the runtime's documents as they were, by their new ids.
    const after = createFileRegistry({ data: old, rootOf: () => oldRoot, logger: quiet });
    assert.equal(after.at(cutId, "a.md")?.fileId, ids["doc-aaaaaaaa"]);
    assert.equal(folderKey(after.placeOf(ids["doc-aaaaaaaa"]).sourcePath), folderKey(path.join(oldRoot, "a.md")));

    // M3: a Gallery of before 1b run since writes its layout back (folders.json of version 1, its ids dropped; its data
    // folder fp-<6 hex>/ with a document made meanwhile and one known): each start moves it in again, by the record's ids.
    await write(path.join(old, "folders.json"), JSON.stringify({ version: 1, folders: [{ root: oldRoot, added: "2026-12-05T00:00:00.000Z" }] }));
    await write(path.join(state, "docs.json"), JSON.stringify({ version: 1, docs: {
      "doc-aaaaaaaa": { path: "a.md", format: "markdown", born: "2026-12-05T01:00:00.000Z" },
      "doc-dddddddd": { path: "sub/b.md", format: "markdown", born: "2026-12-05T02:00:00.000Z" },
      "doc-eeeeeeee": { path: "n.md", format: "markdown", born: "2026-12-08T00:00:00.000Z" },
    } }));
    await write(path.join(state, "state", "history", "doc-eeeeeeee", "1.md"), "# N, written by the old Gallery\n");
    await write(path.join(state, "state", "history", "doc-aaaaaaaa", "2.md"), "# A, a version the old Gallery kept after the move\n");
    assert.ok(needsFolderMigration({ data: old }), "the old layout come back: to be moved");
    const again = await migrateFolderState({ data: old, logger: quiet, outlines: [] });
    const back = again.folders[0];
    assert.deepEqual([foldersOf(await fs.readFile(path.join(old, "folders.json"), "utf8")).folders.map((each) => each.id), back.docs["doc-dddddddd"], back.docs["doc-aaaaaaaa"]], [[cutId], ids["doc-bbbbbbbb"], ids["doc-aaaaaaaa"]], "the same folder id; a document of a path known keeps its file id");
    const n = back.docs["doc-eeeeeeee"];
    assert.ok(isFileId(n) && recordsOnDisk(old, cutId)[n].relativePath === "n.md", "one made meanwhile: a new record");
    assert.equal(await fs.readFile(path.join(createDocumentStates({ data: old }).for(n).history, "1.md"), "utf8"), "# N, written by the old Gallery\n", "its history moved in");
    assert.deepEqual((await fs.readdir(createDocumentStates({ data: old }).for(ids["doc-aaaaaaaa"]).history)).sort(), ["1.md", "2.md"], "a version kept by the old Gallery joined to the history moved before, file by file");
    assert.ok(!back.left.some((each) => each.includes("history")), "nothing of the history left aside");
    assert.ok(!nodeFs.existsSync(state) && !needsFolderMigration({ data: old }), "the old data folder gone again");

    // A command moves it only while no server runs, holding the data folder's lease meanwhile (migrateAlone).
    const lone = path.join(temporary, "lone-data");
    const loneRoot = path.join(temporary, "lone-notes");
    await fs.mkdir(loneRoot, { recursive: true });
    await write(path.join(lone, "folders.json"), JSON.stringify({ version: 1, folders: [{ root: loneRoot, added: "2026-12-05T00:00:00.000Z" }] }));
    const was = process.env.GALLERY_DATA_DIR;
    process.env.GALLERY_DATA_DIR = lone;
    try {
      await write(path.join(lone, "server.json"), JSON.stringify({ port: 1, pid: process.pid, token: "t", home: temporary }));
      assert.equal(await migrateAlone({ data: lone, logger: quiet }), null, "a server runs: left to it");
      assert.ok(needsFolderMigration({ data: lone }));
      await fs.rm(path.join(lone, "server.json"));
      await write(path.join(lone, "server.lock"), JSON.stringify({ pid: process.pid, port: null, kind: "migration", nonce: "x" }));
      assert.equal(await migrateAlone({ data: lone, logger: quiet }), null, "another holds the lease: left to it");
      await fs.rm(path.join(lone, "server.lock"));
      const done = await migrateAlone({ data: lone, logger: quiet });
      assert.ok(done?.finished && !needsFolderMigration({ data: lone }), "no server: moved");
      assert.equal(nodeFs.existsSync(path.join(lone, "server.lock")), false, "the lease let go");
    } finally {
      process.env.GALLERY_DATA_DIR = was;
    }
  }

  // ---------- a flush, or the registry closing, waits for a write under way: what it wrote is on the disk after ----------
  {
    const b = await bench("flush-waits");
    await fs.writeFile(b.at("a.md"), long("a"));
    await b.sync();
    const id = b.idAt("a.md");
    for (let turns = 0; turns < 60; turns++) {
      const sha256 = turns.toString(16).padStart(64, "0");
      const writing = b.reg.written(id, { ...(await evidenceAt(b.at("a.md"))), sha256 }); // (its write starts, and is caught at each point of it)
      for (let turn = 0; turn < turns; turn++) await new Promise((resolve) => setImmediate(resolve));
      await (turns === 59 ? b.reg.close() : b.reg.flush());
      assert.equal(recordsOnDisk(b.data, b.folderId)[id].evidence.sha256, sha256, `asked ${turns} turns into a write: on the disk once it answers`);
      await writing;
    }
  }
} finally {
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log("Checked stage 1b's identity and state: the path service's three roots, a folder id of src/shared/ the core's shape, the FolderRegistry's random kept ids, real roots, aliases, two adds at once judged under its lock, a folder renamed or forgotten and moved known by its root's identity; the FileRegistry telling each file by its evidence (renamed and moved by its inode, replaced atomically at its path keeping its revision, moved across volumes by its content, deleted and made again at its path, put back under its name, copied outside a new one, two of one content pending both ways, Gallery's own rename as said), what is no evidence (an empty file, a template's lines, a present file's words), a file edited while Gallery was off and renamed while it runs, renamed and written in one batch on a stable disk, another Gallery document at a known one's path never taking its Native ID, a folder away or read in part giving nothing up, names of two cases or two normalisations two files, the shared lock judged by its holder, another process's write under a change taken in and the change made again, telling linear, the records' backup, Gallery's own write written at once, the trash's order, page ids alike said, missing records dropped after a while, conflicting paths, a junction inside never followed, another process's records, a loose file's record; matchFiles' rules; two data folders on one Gallery document each their own file id; the DocumentStateStore; a folder store over the registry; a command reading alone while a server runs; and the one-time move of the local folders' data, taken up after a cut, done again harmlessly, moved again when an old Gallery wrote it back, by a command only while no server runs.");

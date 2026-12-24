import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createFileRegistry, evidenceAt } from "../../src/server/file-registry.mjs";
import { createLightFiles } from "../../src/server/folder-light.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";
import { ListingMap } from "../../src/server/folder-tree-index.mjs";
import { createFileRegistry as createReference } from "../fixtures/registry-reference/file-registry.mjs";
import { DISKS, Disk, openDisks, randomOf } from "../registry-oracle.mjs";

// reconcile's `offered` (src/server/file-registry.mjs): files that may be a record's and are given none of their own (a folder of very
// many files registers a .json, a .txt or a log only once it is used). On a made-up disk (tests/registry-oracle.mjs): first each case by
// itself, then random sequences against the registry of 0.5.3 given every file: a document with a record is found at the same place by
// both, whatever is offered and not listed. Then the same with what a folder knows of the files it offers (src/server/folder-light.mjs):
// copies, two of them swapped, a log turned over.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-registry-offered-")));
const close = openDisks();
const formatOf = (relative) => (/\.json$/.test(relative) ? "json" : /\.txt$/.test(relative) ? "text" : "markdown");
let worlds = 0;
let texts = 0;
const text = (size = 2000) => ({ sha256: createHash("sha256").update(`text ${++texts}`).digest("hex"), size: size + texts, nativeId: null });

/**
 * Two registered folders on a made-up disk and a registry: `take(folder, …)` reads one as its runtime would, .md files listed, the others
 * offered unless a record is at them. `knowing`: they are offered by a createLightFiles, which knows of them what it was told before.
 */
function world({ kind = "ntfs", random = () => 0.99, make = createFileRegistry, light = true, knowing = false, platform = "linux" } = {}) {
  const key = `offered-${++worlds}-${process.pid}`;
  const disk = new Disk(key, kind, random);
  const folders = ["A", "B"].map((name) => ({ id: newFolderId(), root: disk.rootOf(name), docs: new ListingMap(), claimed: new Set() }));
  const data = path.join(temporary, key);
  const open = () => make({ data, rootOf: (id) => folders.find((folder) => folder.id === id)?.root ?? null, logger: { warn() {} }, platform, now: () => Math.round(disk.now), probe: () => true, replaced: () => false, referenced: () => false });
  const at = (folder, relative) => path.join(folder.root, ...relative.split("/"));
  const filesIn = (folder) => [...disk.files.keys()].filter((target) => target.startsWith(folder.root + path.sep)).map((target) => target.slice(folder.root.length + 1).split(path.sep).join("/")).sort();
  const offering = (folder) => createLightFiles({
    recorded: (relative) => w.reg.holds(folder.id, relative), large: true, limits: { over: 0, under: 0 }, seen: folder.seen ?? null, tell: async (time) => { folder.seen = time; },
  });
  const w = {
    disk, folders, at, filesIn, reg: open(),
    put: (folder, relative, words = text()) => disk.write(at(folder, relative), words),
    evidence: (folder, relative) => ({ ...disk.evidence(at(folder, relative)), ...disk.content(at(folder, relative)) }),
    /** The file at `relative` used: a record of its own from then on (its content read: a document opened). */
    async use(folder, relative) {
      folder.light?.use(relative);
      const record = await w.reg.register({ folderId: folder.id, relativePath: relative, evidence: disk.evidence(at(folder, relative)), format: formatOf(relative) });
      w.reg.touch(record.fileId, w.evidence(folder, relative));
      folder.light?.known(relative);
      return record.fileId;
    },
    // (`unseen`: a folder the read did not get into; `blind`: a file it could not look at.)
    async take(folder, { touched = new Set(), full = false, offered = null, partial = [], unseen = null, blind = null } = {}) {
      if (knowing) {
        folder.light ??= offering(folder);
        folder.docs.replaceAll(filesIn(folder).map((relative) => [relative, formatOf(relative)]));
        const { present, ...parted } = folder.light.part(folder.docs, touched);
        const done = await w.reg.reconcile(folder.id, present, {
          touched, full, explicit: new Map(), ...parted,
          statOf: async (relative) => disk.evidence(at(folder, relative)), readOf: async (relative) => disk.content(at(folder, relative)),
        });
        folder.light.given(done.claimed, done.known, { whole: full });
        await folder.light.saw(disk.now + 1, true); // (a time of making is a part of a millisecond past the clock)
        return done;
      }
      const recorded = new Set(w.reg.records(folder.id).filter((record) => record.state === "present").map((record) => record.relativePath));
      const all = filesIn(folder).filter((relative) => unseen === null || !relative.startsWith(`${unseen}/`));
      const listed = all.filter((relative) => !light || /\.md$/.test(relative) || recorded.has(relative));
      folder.docs.replaceAll(listed.map((relative) => [relative, formatOf(relative)]));
      const others = new Map((offered ?? all.filter((relative) => !folder.docs.has(relative))).map((relative) => [relative, formatOf(relative)]));
      const looked = [];
      const done = await w.reg.reconcile(folder.id, folder.docs, {
        touched, full, partial, explicit: new Map(), ...(light ? { offered: others } : {}),
        statOf: async (relative) => (looked.push(relative), relative === blind ? null : disk.evidence(at(folder, relative))), readOf: async (relative) => disk.content(at(folder, relative)),
      });
      return { ...done, looked };
    },
    async again() {
      await w.reg.close();
      w.reg = open();
      disk.pass(5000);
      for (const folder of folders) Object.assign(folder, { docs: new ListingMap(), light: null });
    },
    async end() {
      await w.reg.close();
      disk.close();
    },
  };
  return w;
}
const place = (record) => record && { folder: record.folderId, path: record.relativePath, state: record.state };

// ---------- each case by itself ----------
{
  const w = world();
  const [A, B] = w.folders;
  w.put(A, "words/one.md");
  w.put(A, "data/a.json");
  w.put(A, "data/b.json");
  let done = await w.take(A, { full: true });
  assert.deepEqual(done.made, ["words/one.md"], "a file offered is given no record");
  assert.deepEqual([done.claimed, [...done.verdicts.keys()]], [[], ["words/one.md"]], "nor is anything said of it");
  assert.deepEqual(w.reg.records(A.id).map((record) => record.relativePath), ["words/one.md"]);

  // Used: a record of its own, listed from then on; its file renamed among files that are offered: followed there, its neighbour never touched.
  const a = await w.use(A, "data/a.json");
  done = await w.take(A, { full: true });
  assert.deepEqual([done.moved, done.made, done.lost], [[], [], []]);
  w.disk.rename(w.at(A, "data/a.json"), w.at(A, "elsewhere/c.json"));
  done = await w.take(A, { touched: new Set(["data/a.json", "elsewhere/c.json"]) });
  assert.deepEqual(done.moved, [{ fileId: a, from: "data/a.json", to: "elsewhere/c.json", by: "inode" }], "followed to a file that is offered");
  assert.deepEqual(done.claimed, ["elsewhere/c.json"], "which the caller lists from then on");
  assert.equal(done.verdicts.get("elsewhere/c.json"), "moved");
  assert.equal(w.reg.at(A.id, "data/b.json"), null);

  // Away for one read, then back as another file of the same name (a branch checked out, then the one before again).
  const words = w.disk.files.get(w.at(A, "elsewhere/c.json")).text;
  w.disk.leave(w.at(A, "elsewhere/c.json"));
  done = await w.take(A, { touched: new Set(["elsewhere/c.json"]) });
  assert.deepEqual(done.lost, [{ fileId: a, path: "elsewhere/c.json" }]);
  assert.equal(w.reg.get(a).state, "missing");
  w.put(A, "elsewhere/c.json", words);
  done = await w.take(A, { touched: new Set(["elsewhere/c.json"]) });
  assert.deepEqual([done.claimed, w.reg.get(a).state, done.made], [["elsewhere/c.json"], "present", []], "the same document again");

  // Renamed to another format and written meanwhile, while Gallery was not running.
  await w.again();
  w.disk.rename(w.at(A, "elsewhere/c.json"), w.at(A, "elsewhere/c.txt"));
  w.disk.rewrite(w.at(A, "elsewhere/c.txt"), text());
  done = await w.take(A, { full: true });
  assert.deepEqual(place(w.reg.get(a)), { folder: A.id, path: "elsewhere/c.txt", state: "present" });
  assert.equal(w.reg.get(a).format, "text", "of the format it is offered as");

  // Moved into another registered folder while Gallery was not running: that folder read first, or last.
  await w.take(B, { full: true });
  for (const [first, last, from, to] of [[B, A, A, B], [B, A, B, A]]) {
    await w.again();
    w.disk.rename(w.at(from, "elsewhere/c.txt"), w.at(to, "elsewhere/c.txt"));
    await w.take(first, { full: true });
    done = await w.take(last, { full: true });
    assert.deepEqual(place(w.reg.get(a)), { folder: to.id, path: "elsewhere/c.txt", state: "present" }, "across folders, as any file");
  }
  await w.end();
}
{
  // Five things that befall a document of such a format, on each kind of disk: the registry of 0.5.3, given every file of the folder, and
  // this one, given the listed ones and offered the others, keep the same document at the same path (the large folders' plan, 10).
  const words = text();
  const away = {
    "gone for one read, then back (a branch checked out, then the one before)": async (w, [A]) => {
      w.disk.leave(w.at(A, "data/used.json"));
      await w.take(A, { full: true });
      w.put(A, "data/used.json", words);
      await w.take(A, { full: true });
      return "A data/used.json";
    },
    "moved into another added folder, Gallery not running": async (w, [A, B]) => {
      await w.again();
      w.disk.rename(w.at(A, "data/used.json"), w.at(B, "in/used.json"));
      await w.take(B, { full: true });
      await w.take(A, { full: true });
      return "B in/used.json";
    },
    "to another format and written, Gallery not running": async (w, [A]) => {
      await w.again();
      w.disk.rename(w.at(A, "data/used.json"), w.at(A, "data/used.txt"));
      w.disk.rewrite(w.at(A, "data/used.txt"), text());
      await w.take(A, { full: true });
      return "A data/used.txt";
    },
    "written again by its program": async (w, [A]) => {
      w.disk.rewrite(w.at(A, "data/used.json"), text());
      await w.take(A, { touched: new Set(["data/used.json"]) });
      await w.again();
      w.disk.rewrite(w.at(A, "data/used.json"), text());
      await w.take(A, { full: true });
      return "A data/used.json";
    },
    "its folder not read for once, then the file itself not looked at": async (w, [A]) => {
      await w.take(A, { full: true, unseen: "data", partial: ["data"] });
      await w.take(A, { full: true, blind: "data/used.json" });
      await w.again();
      await w.take(A, { full: true });
      return "A data/used.json";
    },
  };
  const lost = []; // what neither tells
  for (const [what, befalls] of Object.entries(away)) for (const kind of Object.keys(DISKS)) {
    const said = [];
    let where = null;
    for (const [make, light] of [[createReference, false], [createFileRegistry, true]]) {
      const w = world({ kind, make, light });
      const [A, B] = w.folders;
      w.put(A, "data/used.json", words);
      for (const relative of ["data/a.json", "data/b.txt", "note.md"]) w.put(A, relative);
      w.put(B, "other.json");
      await w.take(A, { full: true });
      await w.take(B, { full: true });
      const id = await w.use(A, "data/used.json");
      where = await befalls(w, w.folders);
      const record = w.reg.get(id);
      said.push(`${record?.folderId === A.id ? "A" : "B"} ${record?.relativePath} ${record?.state}`);
      if (light) assert.deepEqual([w.reg.at(A.id, "data/a.json"), w.reg.at(A.id, "data/b.txt"), w.reg.at(B.id, "other.json")], [null, null, null], `${what}: the others still have none`);
      await w.end();
    }
    // On a disk that keeps no time of making (FAT, a share) nothing tells a file of another name and other words for sure: neither finds it.
    // 0.5.3, which made the new file a document, says it may be that one ("pending"); here there is none to choose ("missing"), as below.
    assert.equal(said[1], DISKS[kind].born ? said[0] : said[0].replace("pending", "missing"), `${what} (${kind}): as 0.5.3 had it`);
    if (DISKS[kind].born) assert.equal(said[1], `${where} present`, `${what} (${kind})`);
    else lost.push(...(said[1] === `${where} present` ? [] : [`${kind}: ${what}`]));
  }
  assert.deepEqual(lost, ["share: moved into another added folder, Gallery not running", "fat: to another format and written, Gallery not running", "share: to another format and written, Gallery not running"]);
}
{
  // Two files alike where the document's own is gone: it is neither's; nothing is made of them, so nothing is to be chosen: "missing". One
  // of them used later is offered as what may be its file.
  const w = world();
  const [A] = w.folders;
  const words = text();
  w.put(A, "a.json", words);
  await w.take(A, { full: true });
  const a = await w.use(A, "a.json");
  w.put(A, "x/a.json", words);
  w.put(A, "y/a.json", words);
  w.disk.leave(w.at(A, "a.json"));
  let done = await w.take(A, { touched: new Set(["a.json", "x/a.json", "y/a.json"]) });
  assert.deepEqual([w.reg.get(a).state, done.claimed, done.made, w.reg.candidates(a)], ["missing", [], [], []]);
  const x = await w.use(A, "x/a.json");
  assert.deepEqual(w.reg.candidates(a).map((each) => each.fileId), [x]);
  await w.end();
}
{
  // The same with a listed one among them: that one is made a record, and the document waits to be told (待确认), as with two listed.
  const w = world();
  const [A] = w.folders;
  const words = text();
  w.put(A, "a.md", words);
  await w.take(A, { full: true });
  const { fileId } = w.reg.at(A.id, "a.md");
  w.reg.touch(fileId, w.evidence(A, "a.md"));
  w.put(A, "x/a.md", words);
  w.put(A, "y/a.md", words);
  w.disk.leave(w.at(A, "a.md"));
  A.docs.replaceAll([["x/a.md", "markdown"]]);
  const done = await w.reg.reconcile(A.id, new Map([["x/a.md", "markdown"]]), { full: true, offered: new Map([["y/a.md", "markdown"]]), statOf: async (relative) => w.disk.evidence(w.at(A, relative)), readOf: async (relative) => w.disk.content(w.at(A, relative)) });
  assert.deepEqual([w.reg.get(fileId).state, done.made, done.verdicts.get("x/a.md"), w.reg.at(A.id, "y/a.md")], ["pending", ["x/a.md"], "pending", null]);
  await w.end();
}
{
  // What is offered and the folder's own notes: gone over without the rest, and a record at a path offered is kept until it is neither
  // listed nor offered.
  const w = world();
  const [A] = w.folders;
  for (let n = 0; n < 50; n++) w.put(A, `n${n}.md`);
  w.put(A, "a.json");
  w.put(A, "b.json");
  await w.take(A, { full: true });
  const a = await w.use(A, "a.json");
  const ask = (offered, touched = []) => {
    const looked = [];
    return w.reg.reconcile(A.id, A.docs, { touched: new Set(touched), explicit: new Map(), offered: new Map(offered.map((relative) => [relative, "json"])), statOf: async (relative) => (looked.push(relative), w.disk.evidence(w.at(A, relative))) }).then((done) => ({ ...done, looked }));
  };
  let done = await ask(["a.json", "b.json"]);
  assert.deepEqual([done.claimed, done.lost, done.looked], [["a.json"], [], ["b.json"]], "offered again though a record is at it: kept; the fifty notes not looked at");
  done = await ask(["b.json"]);
  assert.deepEqual([done.claimed, done.lost], [[], [{ fileId: a, path: "a.json" }]], "neither listed nor offered: gone, though nothing else came or went");
  done = await ask([]);
  assert.deepEqual([done.looked, done.lost, done.made], [[], [], []], "none offered: as ever");
  await w.end();
}
{
  // What the registry cannot tell of files it has no record of, it asks of who offers them (`stayed`, `cameFrom`; src/server/folder-light.mjs
  // knows it of a folder's: `knowing`). By each: a folder whose every file is registered (0.5.3's), one that offers and knows, one that
  // offers and does not. Each on Windows' disk, where a name left takes its time of making to the next file of it, and on one that has none
  // of that; while Gallery runs, and not.
  const cases = {
    // A copy of a used file, there before, the used one away for a while: the document is not the copy's.
    "a copy of its name in another folder, itself deleted": {
      make: (w, [A], words) => { w.put(A, "a.json", words); w.put(A, "x/a.json", words); },
      befalls: (w, [A]) => w.disk.leave(w.at(A, "a.json")), news: ["a.json"], every: ["a.json", "missing"], unknown: ["x/a.json", "present"],
    },
    "that one put back": {
      make: (w, [A], words) => { w.put(A, "a.json", words); w.put(A, "x/a.json", words); },
      befalls: async (w, [A], words, said) => {
        w.disk.leave(w.at(A, "a.json"));
        await said(["a.json"]);
        w.put(A, "a.json", words);
      },
      news: ["a.json"], every: ["a.json", "present"], unknown: ["x/a.json", "present"],
    },
    // Another file put where a used one was, that one still there by another name: the document is its file's. (Of three files 0.5.3 told it
    // or not by the order it came upon their records in, which after a start is their ids': `either`.)
    "a log turned over": {
      either: true,
      make: (w, [A], words) => { w.put(A, "a.json", words); w.put(A, "b.json"); },
      befalls: (w, [A]) => { w.disk.rename(w.at(A, "a.json"), w.at(A, "c.json")); w.disk.rename(w.at(A, "b.json"), w.at(A, "a.json")); w.put(A, "b.json"); },
      news: ["a.json", "b.json", "c.json"], every: ["c.json", "present"], unknown: ["a.json", "present"],
    },
    "two of them swapped": {
      make: (w, [A], words) => { w.put(A, "a.json", words); w.put(A, "b.json"); },
      befalls: (w, [A]) => { w.disk.rename(w.at(A, "a.json"), w.at(A, "a.tmp")); w.disk.rename(w.at(A, "b.json"), w.at(A, "a.json")); w.disk.rename(w.at(A, "a.tmp"), w.at(A, "b.json")); },
      news: ["a.json", "b.json"], every: ["b.json", "present"], unknown: ["a.json", "present"],
    },
    "set aside as a note, another in its place": {
      make: (w, [A], words) => { w.put(A, "a.json", words); w.put(A, "b.json"); },
      befalls: (w, [A]) => { w.disk.rename(w.at(A, "a.json"), w.at(A, "c.md")); w.disk.rename(w.at(A, "b.json"), w.at(A, "a.json")); },
      news: ["a.json", "b.json", "c.md"], every: ["c.md", "present"], unknown: ["a.json", "present"],
    },
    // (Where Gallery was not running it is not told from the three above: it was there before, by a name nobody knows.)
    "set aside, another from outside the folder in its place": {
      make: (w, [A], words) => { w.put(A, "a.json", words); w.disk.write(path.join(A.root, "..", "outside.json"), text()); },
      befalls: (w, [A]) => { w.disk.rename(w.at(A, "a.json"), w.at(A, "c.json")); w.disk.pass(20_000); w.disk.rename(path.join(A.root, "..", "outside.json"), w.at(A, "a.json")); },
      news: ["a.json", "c.json"], every: ["a.json", "present"], unknown: ["a.json", "present"], known: ["a.json", "present"], again: ["c.json", "present"],
    },
    // Written by a program through a new file, the old one kept beside it: the document is what is at its path, as ever.
    "saved through a new file, the old one kept": {
      make: (w, [A], words) => { w.put(A, "a.json", words); w.put(A, "b.json"); },
      befalls: (w, [A]) => { w.put(A, "a.json.tmp"); w.disk.rename(w.at(A, "a.json"), w.at(A, "a.bak.json")); w.disk.rename(w.at(A, "a.json.tmp"), w.at(A, "a.json")); },
      news: ["a.json", "a.bak.json"], every: ["a.json", "present"], unknown: ["a.json", "present"],
    },
  };
  for (const [what, { make, befalls, news, every, unknown, known = every, again = known, either = false }] of Object.entries(cases)) for (const kind of ["ntfs", "ext"]) for (const how of ["told at once", "read whole", "Gallery not running"]) {
    for (const [who, options, wanted] of [["every file registered", { make: createReference, light: false }, every], ["offered, nothing known of them", {}, unknown], ["offered and known", { knowing: true }, how === "Gallery not running" ? again : known]]) {
      const w = world({ kind, platform: kind === "ntfs" ? "win32" : "linux", ...options });
      const [A] = w.folders;
      const words = text();
      w.put(A, "z.json");
      await make(w, w.folders, words);
      await w.take(A, { full: true });
      const a = await w.use(A, "a.json");
      await w.take(A, { full: true });
      w.disk.pass(60_000);
      if (how === "Gallery not running") await w.again();
      const said = (relatives) => w.take(A, how === "told at once" ? { touched: new Set(relatives) } : { full: true });
      await befalls(w, w.folders, words, said);
      await said(news);
      const record = w.reg.get(a);
      const at = either && options.make && how === "Gallery not running" && record.relativePath === "a.json" ? unknown : wanted;
      assert.deepEqual([record.relativePath, record.state], at, `${what} (${kind}, ${how}): ${who}`);
      await w.end();
    }
  }
}
{
  // Renamed on Windows onto the name a file nobody used left a moment ago (its time of making that one's): told by its inode, size and time.
  for (const light of [true, false]) {
    const w = world({ light, platform: "win32" });
    const [A] = w.folders;
    w.put(A, "a.json");
    w.put(A, "b.json");
    await w.take(A, { full: true });
    const a = await w.use(A, "a.json");
    w.disk.leave(w.at(A, "b.json"));
    w.disk.rename(w.at(A, "a.json"), w.at(A, "b.json"));
    await w.take(A, { touched: new Set(["a.json", "b.json"]) });
    assert.deepEqual([w.reg.get(a).relativePath, w.reg.get(a).state], ["b.json", "present"], `onto the name of one ${light ? "offered" : "registered"}`);
    await w.end();
  }
}

// ---------- random sequences: every file listed (0.5.3's registry), the .json ones offered until used (the registry of now) ----------
// Left out, for there the two differ by what 0.5.3 knew of a file nobody used, and the registry of now does not:
//   - two files of one content (above);
//   - such a file renamed to where a document is or was: 0.5.3 knows it by its record and calls the document gone; here it is what is at
//     the document's path now: that document, as any new file there is;
//   - a document come from the other folder at the path of such a file gone before: 0.5.3 takes it for that file; here it is followed;
//   - a document renamed, on Windows, onto the name such a file left less than 15 s before (NTFS gives it that one's time of making):
//     0.5.3 sees through it by that file's record; here (a registry that takes itself for Linux's) there is none, and it is "missing".
// `knowing`: offered by a folder that knows them, to the registry as it is on Windows where the disk is Windows': copies of what is there,
// a file nobody used swapped with a document, a document written through a new file, the old one kept beside it, the same too. (Left out
// there: a document renamed onto any name left less than 15 s before: told now, where 0.5.3 told it only if that one left in the same news.)
async function sequence(seed, steps, knowing = false) {
  const random = randomOf(seed * 104729 + 7);
  const chance = (part) => random() < part;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const kind = pick(knowing ? ["ntfs", "ext"] : ["ntfs", "ext", "ext", "fat"]);
  const platform = knowing && kind === "ntfs" ? "win32" : "linux";
  const now = world({ kind, platform, knowing, random: () => 0.99 });
  const then = world({ kind, platform, random: () => 0.99, make: createReference, light: false });
  const both = [now, then];
  const log = [];
  const known = new Map(); // a file id of now's -> the one of the reference's
  let followed = 0;
  const ways = { rename: 0, away: 0, across: 0, copy: 0, swap: 0, save: 0 };
  const compare = () => {
    for (const [mine, theirs] of known) {
      const [a, b] = [now.reg.get(mine), then.reg.get(theirs)];
      const said = (world, record) => record && { folder: world.folders.findIndex((folder) => folder.id === record.folderId), path: record.relativePath, there: record.state === "present" };
      assert.deepEqual(said(now, a), said(then, b), `seed ${seed} (${kind})\n  ${log.join("\n  ")}`);
    }
    // Each record of now's is one of the reference's, always the same one.
    now.folders.forEach((folder, at) => {
      for (const record of now.reg.records(folder.id)) {
        if (record.state !== "present") continue;
        const other = then.reg.at(then.folders[at].id, record.relativePath);
        assert.ok(other, `seed ${seed}: ${record.relativePath} is no file of the reference's\n  ${log.join("\n  ")}`);
        if (!known.has(record.fileId)) known.set(record.fileId, other.fileId);
        assert.equal(known.get(record.fileId), other.fileId, `seed ${seed}: ${record.relativePath} is another document\n  ${log.join("\n  ")}`);
      }
    });
  };
  const NAMES = ["a.json", "b.json", "c.json", "d.md", "e.json"];
  const somewhere = () => `${pick(["", "x/", "y/", "x/z/"])}${pick(NAMES)}`;
  const news = [new Set(), new Set()];
  const onBoth = (task) => both.forEach((w) => task(w));
  const settle = async (at, full = false) => {
    const touched = new Set(news[at]);
    news[at].clear();
    for (const w of both) followed += (await w.take(w.folders[at], { touched, full })).claimed?.length ?? 0;
  };
  for (let n = 0; n < 8; n++) {
    const [at, relative, words] = [pick([0, 1]), somewhere(), text()];
    if (!now.disk.files.has(now.at(now.folders[at], relative))) onBoth((w) => w.put(w.folders[at], relative, words));
  }
  for (const at of [0, 1]) await settle(at, true);
  compare();
  for (let step = 0; step < steps; step++) {
    const at = pick([0, 1]);
    const there = now.filesIn(now.folders[at]);
    const relative = there.length ? pick(there) : null;
    const what = pick(["make", "use", "use", "rename", "rename", "rename", "write", "remove", "away", "across", "restart", "folder", "pass", ...(knowing ? ["copy", "copy", "swap", "swap", "save"] : [])]);
    const to = somewhere();
    const free = (which) => !now.disk.files.has(now.at(now.folders[which], to));
    const unused = (from) => !now.reg.at(now.folders[at].id, from);
    const left = (which) => {
      const gone = kind === "ntfs" ? now.disk.left.get(now.at(now.folders[which], to)) : null;
      return Boolean(gone) && now.disk.now - gone.at < 16_000 && (knowing || !documents(which, to));
    };
    const documents = (which, path) => now.reg.records(now.folders[which].id).some((record) => record.relativePath === path);
    if (what === "make" && free(at)) {
      const words = text();
      onBoth((w) => w.put(w.folders[at], to, words));
      news[at].add(to);
    } else if (what === "use" && relative && !now.reg.at(now.folders[at].id, relative) && then.reg.at(then.folders[at].id, relative) && !news[at].size) {
      for (const w of both) await w.use(w.folders[at], relative);
    } else if (what === "rename" && relative && free(at) && !(unused(relative) ? documents(at, to) : left(at))) {
      const words = chance(0.2) ? text() : null;
      onBoth((w) => {
        w.disk.rename(w.at(w.folders[at], relative), w.at(w.folders[at], to));
        if (words) w.disk.rewrite(w.at(w.folders[at], to), words);
      });
      news[at].add(relative).add(to);
      ways.rename++;
    } else if (what === "write" && relative) {
      const words = text();
      onBoth((w) => w.disk.rewrite(w.at(w.folders[at], relative), words));
      news[at].add(relative);
    } else if (what === "remove" && relative) {
      onBoth((w) => w.disk.leave(w.at(w.folders[at], relative)));
      news[at].add(relative);
    } else if (what === "away" && relative) {
      const words = now.disk.files.get(now.at(now.folders[at], relative)).text;
      onBoth((w) => w.disk.leave(w.at(w.folders[at], relative)));
      news[at].add(relative);
      await settle(at);
      compare();
      const back = chance(0.8) ? words : text();
      onBoth((w) => w.put(w.folders[at], relative, back));
      news[at].add(relative);
      ways.away++;
    } else if (what === "across" && relative && free(1 - at) && !news[0].size && !news[1].size && !then.reg.records(then.folders[1 - at].id).some((record) => record.state !== "present" && record.relativePath === to) && !(unused(relative) ? documents(1 - at, to) : left(1 - at))) {
      onBoth((w) => w.disk.rename(w.at(w.folders[at], relative), w.at(w.folders[1 - at], to)));
      news[at].add(relative);
      news[1 - at].add(to);
      ways.across++;
    } else if (what === "folder") {
      const list = there.filter((each) => each.startsWith("x/"));
      if (!list.length || there.some((each) => each.startsWith("w/")) || list.some((each) => unused(each) ? documents(at, `w/${each.slice(2)}`) : kind === "ntfs")) continue;
      for (const each of list) {
        onBoth((w) => w.disk.rename(w.at(w.folders[at], each), w.at(w.folders[at], `w/${each.slice(2)}`)));
        news[at].add(each).add(`w/${each.slice(2)}`);
      }
    } else if (what === "copy" && relative && free(at)) {
      onBoth((w) => w.put(w.folders[at], to, w.disk.files.get(w.at(w.folders[at], relative)).text));
      news[at].add(to);
      ways.copy++;
    } else if (what === "swap" && there.length > 1 && !news[at].size) {
      const other = pick(there.filter((each) => each !== relative));
      onBoth((w) => {
        const [one, two] = [w.at(w.folders[at], relative), w.at(w.folders[at], other)];
        w.disk.rename(one, `${one}~`);
        w.disk.rename(two, one);
        w.disk.rename(`${one}~`, two);
      });
      news[at].add(relative).add(other);
      await settle(at); // (then deleted in the same news: the other is what is at the document's path, as above; renamed again: 0.5.3 loses it)
      ways.swap++;
    } else if (what === "save" && relative && !unused(relative) && free(at) && !left(at) && !news[at].size) {
      const words = text();
      onBoth((w) => {
        const target = w.at(w.folders[at], relative);
        w.disk.write(`${target}~`, words);
        w.disk.rename(target, w.at(w.folders[at], to));
        w.disk.rename(`${target}~`, target);
      });
      news[at].add(relative).add(to);
      await settle(at);
      ways.save++;
    } else if (what === "pass") onBoth((w) => w.disk.pass(20_000));
    else if (what === "restart") {
      for (const w of both) await w.again();
      for (const which of chance(0.5) ? [0, 1] : [1, 0]) await settle(which, true);
      compare();
    } else continue;
    log.push(`${what} ${at ? "B" : "A"} ${relative} ${to}`);
    if (chance(0.7)) for (const which of chance(0.5) ? [0, 1] : [1, 0]) if (news[which].size) await settle(which);
    if (!news[0].size && !news[1].size) compare();
  }
  for (const w of both) await w.end();
  return { documents: known.size, followed, ...ways };
}
const SEQUENCES = Number(process.env.GALLERY_REGISTRY_OFFERED) || 150;
const told = [];
for (const knowing of [false, true]) {
  const sums = {};
  let next = 1;
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next <= SEQUENCES) for (const [what, count] of Object.entries(await sequence(next++, 24, knowing))) sums[what] = (sums[what] ?? 0) + count;
  }));
  assert.ok(sums.followed > SEQUENCES / 4, `files offered that were a document's: ${sums.followed}`);
  told.push(sums);
}
close();

// ---------- through a folder's store, on this disk ----------
{
  const [root, data] = [path.join(temporary, "real"), path.join(temporary, "real-data")];
  const folderId = newFolderId();
  await fs.mkdir(path.join(root, "later"), { recursive: true });
  await fs.writeFile(path.join(root, "a.json"), "{}\n");
  const registry = createFileRegistry({ data, rootOf: () => root, replaced: () => false, referenced: () => false });
  const store = await openFolderStore({ id: `fp-${folderId}`, root, state: path.join(data, "folders", folderId), data, registry });
  const a = await registry.register({ folderId, relativePath: "a.json", format: "json", evidence: await evidenceAt(path.join(root, "a.json")) });
  await fs.rename(path.join(root, "a.json"), path.join(root, "later", "b.json"));
  await fs.writeFile(path.join(root, "c.json"), "{}\n");
  const done = await store.reconcile(new Map(), { full: true, offered: new Map([["later/b.json", "json"], ["c.json", "json"]]) });
  assert.deepEqual([done.moved, done.claimed, done.made, done.lost], [[{ docId: a.fileId, from: "a.json", to: "later/b.json" }], ["later/b.json"], [], []]);
  assert.deepEqual(store.list().map((each) => each.path), ["later/b.json"], "c.json is no document of the folder's");
  await registry.close();
}
console.log(`file-registry-offered: ${SEQUENCES} sequences of each, ${told.map((sums) => JSON.stringify(sums)).join("; knowing them, ")}`);

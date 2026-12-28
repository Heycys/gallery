import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// ② of the file tree's plan (0.5.2; docs/folders.md "The tree's index"): the column's tree kept by parent.
//   1. the index alone (src/server/folder-tree-index.mjs createTreeIndex): a level's documents and folders, the counts (assets/ passed
//      over), an old Gallery document listed at its folder, the folders made, a format hidden; `revision` (a level's members: not a
//      count below it), `dirsSince` (the levels a change touched, the ones above for their counts), the first making quiet;
//   2. the same against 0.5.1's rules copied here (the oracle: tree()'s level and counts, shownFolders/recordFolders' folders), ten seeds
//      of 200 random steps (a record come, gone, renamed, moved, of another format, put last; a format hidden or shown; a folder made or
//      forgotten), each step's changes alone taken in (0.5.4): every level the same, in the same order (by path now), nothing kept
//      that one made anew has not, and every level whose answer changed among those dirsSince names; the feed's own steps, the many
//      and the rules in pieces, are folder-tree-feed.mjs's;
//   3. the listing's notes (ListingMap): a set of the same value, a delete of no key, a key deleted and set again as it was are no change;
//      replaceAll notes what differs alone, in the new order; let go past its bound (null);
//   4. the event's words (src/shared/folder-events.mjs): written and read back, too many levels none, a word not read none;
//   5. the registry's structure (src/server/file-registry.mjs): a record come, moved, gone counts; evidence alone does not; another
//      process's write of the shard read again counts;
//   6. a folder's runtime: a level asked again reads no record but those that changed (the registry's records() never called), a batch tells
//      the levels it changed (onTree's `dirs`: its own and those above it, not a level beside it; a change of the records no word
//      told, the registry's first, named by the next word too: the review of ②), a drag's order its level alone, an
//      icon its row's level; the folders the routes check by are the index's (a record a read did not reach keeps its folder's row).

const { createTreeIndex, ListingMap } = await import("../../src/server/folder-tree-index.mjs");
const { foldersHolding, listedPath } = await import("../../src/server/folder-scan.mjs");
const { folderChangeWords, readFolderChange, FOLDER_DIRS_NAMED } = await import("../../src/shared/folder-events.mjs");
const { createFileRegistry } = await import("../../src/server/file-registry.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");

const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");

// ---------- 0.5.1's rules (the oracle): folder-runtime.mjs tree(), recordFolders()/shownFolders() as they were ----------
function oracle(records, made, listed) {
  const shown = records.filter(listed).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const folders = foldersHolding([...shown.map((doc) => listedPath(doc.path, doc.format)), ...made.map((dir) => `${dir}/-`)]);
  const counts = new Map();
  for (const doc of shown) {
    const parts = listedPath(doc.path, doc.format).split("/").slice(0, -1);
    if (parts.some((part) => part.toLowerCase() === "assets")) continue;
    for (let at = 1; at <= parts.length; at++) {
      const folder = parts.slice(0, at).join("/");
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
  }
  return {
    folders,
    level: (dir) => ({
      docs: shown.filter((doc) => parentOf(listedPath(doc.path, doc.format)) === dir).map((doc) => `${doc.id}:${doc.path}:${doc.format}`),
      folders: [...folders].filter((folder) => parentOf(folder) === dir).sort().map((folder) => `${folder}=${counts.get(folder) ?? 0}`),
    }),
  };
}
const indexLevel = (index, dir) => ({
  docs: index.docsIn(dir).map((doc) => `${doc.id}:${doc.path}:${doc.format}`),
  folders: index.foldersIn(dir).sort().map((folder) => `${folder}=${index.count(folder)}`),
});

// What a feed does for an index (./folder-tree-feed.mjs's): of `records` those that are others than the last time (or that the rule lists
// otherwise now) taken in, and the folders made.
const follow = (index) => {
  let last = new Map();
  return (records, made) => {
    const now = new Map(records.map((doc) => [doc.id, doc]));
    const changed = [...new Set([...last.keys(), ...now.keys()])].filter((id) => JSON.stringify(last.get(id)) !== JSON.stringify(now.get(id)) || index.differs(id, now.get(id) ?? null));
    last = now;
    return index.take(changed, (id) => now.get(id) ?? null, made);
  };
};

// ---------- 1. the index alone ----------
{
  const hidden = new Set();
  const index = createTreeIndex({ listedPath, parentOf, listed: (doc) => !hidden.has(doc.format) });
  const records = [
    { id: "a", path: "top.md", format: "markdown" },
    { id: "b", path: "Notes/one.md", format: "markdown" },
    { id: "c", path: "Notes/deep/two.md", format: "markdown" },
    { id: "d", path: "Notes/assets/pic-note.md", format: "markdown" },
    { id: "e", path: "Old/doc.html", format: "gallery-legacy" },
    { id: "f", path: "Data/rows.csv", format: "csv" },
  ];
  const sync = follow(index);
  let told = sync(records, ["Made/inner"]);
  assert.ok(told.changed, "the first records are a change");
  assert.deepEqual(index.docsIn("").map((doc) => doc.id), ["e", "a"], "the root: its document and the old Gallery document listed at its folder");
  assert.deepEqual(index.foldersIn("").sort(), ["Data", "Made", "Notes"], "the root's folders: those holding a document, and the one made above the made folder");
  assert.equal(index.has("Old"), false, "an old Gallery document's folder is its row, no folder of the column");
  assert.equal(index.count("Notes"), 2, "a folder's count: every depth, none in assets/");
  assert.equal(index.count("Notes/assets"), 0, "a document in assets/ counts for no folder, the assets/ folder's own neither (as 0.5.1)");
  assert.ok(index.has("Notes/assets"), "the assets/ folder listed all the same (the sidebar passes it over)");
  assert.deepEqual(index.foldersIn("Made"), ["Made/inner"], "a made folder listed though empty");
  assert.equal(index.count("Made/inner"), 0);
  assert.ok(index.folders().has("Notes/deep") && index.folders().size === 6, "the folders the column lists");
  assert.deepEqual([...index.folders()].sort(), [...oracle(records, ["Made/inner"], () => true).folders].sort(), "the same folders 0.5.1's rule gives");

  // A level's members changed: its revision; a count below it alone: none.
  const before = { root: index.revision(""), notes: index.revision("Notes"), deep: index.revision("Notes/deep") };
  let mark = index.version;
  told = sync([...records, { id: "g", path: "Notes/deep/three.md", format: "markdown" }], ["Made/inner"]);
  assert.ok(told.changed);
  assert.equal(index.revision("Notes/deep"), before.deep + 1, "a document come: its level's revision");
  assert.equal(index.revision("Notes"), before.notes, "a count changed below a level: not its revision");
  assert.equal(index.revision(""), before.root);
  assert.deepEqual([...index.dirsSince(mark)].sort(), ["", "Notes", "Notes/deep"], "the levels touched: its own and those above it (their counts)");
  assert.deepEqual([...told.dirs].sort(), ["", "Notes", "Notes/deep"]);
  assert.equal(index.count("Notes"), 3);

  // Nothing changed: no change, no level (every record said again as it was, too).
  mark = index.version;
  told = index.take(records.map((doc) => doc.id), (id) => ({ ...records.find((doc) => doc.id === id) }), ["Made/inner"]);
  assert.equal(told.changed, false, "the same records: nothing changed");
  assert.equal(index.version, mark);
  assert.equal(index.dirsSince(mark).size, 0);

  // A format hidden: its documents out, a folder of them alone gone (MF-1), its level marked read again.
  hidden.add("csv");
  mark = index.version;
  const rootBefore = index.revision("");
  assert.ok(index.differs("f", records[5]) && !index.differs("a", records[0]) && index.differs("a", null) && !index.differs("none", null), "whom the rule lists otherwise now: found by differs");
  sync([...records, { id: "g", path: "Notes/deep/three.md", format: "markdown" }], ["Made/inner"]);
  assert.equal(index.has("Data"), false, "a folder of a hidden format's documents alone is not listed");
  assert.equal(index.revision(""), rootBefore + 1, "a folder gone from a level: its revision");
  assert.ok(index.dirsSince(mark).has("Data") && index.dirsSince(mark).has(""), "the gone folder's own level and its parent's marked");
  assert.deepEqual(index.docsIn("Data"), [], "nothing listed there");
  assert.deepEqual(index.docsIn("Data", { all: true }).map((doc) => doc.id), ["f"], "every record there, listed or not (新建's anchors)");

  // A rename: gone from one level, come to another; a made folder forgotten.
  hidden.clear();
  const renamed = records.map((doc) => (doc.id === "b" ? { ...doc, path: "Elsewhere/one.md" } : doc));
  mark = index.version;
  sync(renamed, []);
  assert.ok(!index.has("Made") && index.has("Elsewhere") && index.count("Notes") === 1);
  const dirs = index.dirsSince(mark);
  for (const dir of ["", "Notes", "Elsewhere", "Made", "Made/inner", "Data"]) assert.ok(dirs.has(dir), `${dir || "the root"} marked`);

  // Made anew: the same answers. Quiet (the first making: nobody read anything before it): no level marked, its version none's.
  const again = createTreeIndex({ listedPath, parentOf });
  again.take(renamed.map((doc) => doc.id), (id) => renamed.find((doc) => doc.id === id), [], { quiet: true });
  assert.equal(again.version, 0);
  assert.deepEqual([...again.dirsSince(0)], []);
  for (const dir of ["", "Notes", "Elsewhere", "Notes/deep", "Data"]) assert.deepEqual(indexLevel(again, dir), indexLevel(index, dir), `one made anew agrees at ${dir || "the root"}`);
  assert.equal(index.kept, again.kept, "nothing kept of the folders gone");
  told = sync(renamed.filter((doc) => doc.id !== "c"), []);
  assert.ok(told.changed && told.dirs.has("Notes/deep") && told.dirs.has("Notes") && told.dirs.has(""), "a document gone: its level and those above it");
  assert.equal(index.has("Notes/deep"), false);

  // A level's documents by their paths, whatever order they came in (two names the level sorts as one keep it).
  const ordered = createTreeIndex({ listedPath, parentOf });
  follow(ordered)([{ id: "x", path: "b.md", format: "markdown" }, { id: "y", path: "a.md", format: "markdown" }], []);
  assert.deepEqual(ordered.docsIn("").map((doc) => doc.id), ["y", "x"]);
}

// ---------- 2. against 0.5.1's rules, random steps ----------
{
  let rng = 1;
  const random = () => {
    rng ^= rng << 13;
    rng ^= rng >>> 17;
    rng ^= rng << 5;
    return (rng >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const NAMES = ["a", "b", "Notes", "assets", "Assets", "深", "x y"];
  const FORMATS = ["markdown", "markdown", "web-html", "gallery-html", "csv"];
  const somePath = () => {
    const depth = Math.floor(random() * 4);
    const parts = Array.from({ length: depth }, () => pick(NAMES));
    if (random() < 0.08) return { path: [...parts, pick(["c", "d"]), "doc.html"].join("/"), format: "gallery-legacy" };
    const format = pick(FORMATS);
    const extension = { markdown: "md", "web-html": "html", "gallery-html": "html", csv: "csv" }[format];
    return { path: [...parts, `${pick(["n", "m", "o", "p", "q"])}${Math.floor(random() * 6)}.${extension}`].join("/"), format };
  };
  const someDir = () => Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(NAMES)).join("/");
  let steps = 0;
  for (const seed of [1, 2, 3, 5, 8, 13, 21, 34, 55, 89]) {
    rng = seed * 2654435761 >>> 0 || 1;
    const hidden = new Set();
    const listed = (doc) => !hidden.has(doc.format);
    const index = createTreeIndex({ listedPath, parentOf, listed });
    let records = [];
    let made = new Set();
    let next = 0;
    const sync = follow(index);
    const take = () => sync(records.map((doc) => ({ ...doc })), [...made]);
    take();
    const allDirs = () => {
      const dirs = new Set([""]);
      for (const doc of records) for (let at = parentOf(listedPath(doc.path, doc.format)); ; at = parentOf(at)) { dirs.add(at); if (!at) break; }
      for (const dir of made) for (let at = dir; ; at = parentOf(at)) { dirs.add(at); if (!at) break; }
      return dirs;
    };
    for (let step = 0; step < 200; step++) {
      const was = oracle(records, [...made], listed);
      const dirsBefore = allDirs();
      const mark = index.version;
      const kind = random();
      if (kind < 0.3 || !records.length) {
        const doc = { id: `r${next++}`, ...somePath() };
        if (!records.some((each) => each.path === doc.path)) records.push(doc);
      } else if (kind < 0.42) records.splice(Math.floor(random() * records.length), 1);
      else if (kind < 0.6) {
        const at = Math.floor(random() * records.length);
        const moved = somePath();
        if (!records.some((each) => each.path === moved.path)) records[at] = { ...records[at], path: moved.path, format: moved.format };
      } else if (kind < 0.68) {
        const at = Math.floor(random() * records.length);
        if (records[at].format !== "gallery-legacy") records[at] = { ...records[at], format: pick(FORMATS.filter((format) => format !== "gallery-html" || /\.html$/.test(records[at].path))) };
      } else if (kind < 0.74) {
        const [doc] = records.splice(Math.floor(random() * records.length), 1);
        records.push(doc); // a record taken away and put back: last
      } else if (kind < 0.82) {
        const format = pick(["csv", "web-html", "markdown"]);
        if (hidden.has(format)) hidden.delete(format);
        else hidden.add(format);
      } else if (kind < 0.92) made.add(someDir());
      else if (made.size) made.delete(pick([...made]));
      take();
      steps++;
      const now = oracle(records, [...made], listed);
      assert.deepEqual([...index.folders()].sort(), [...now.folders].sort(), `seed ${seed} step ${step}: the folders`);
      const touched = index.dirsSince(mark);
      for (const dir of new Set([...dirsBefore, ...allDirs()])) {
        const level = now.level(dir);
        assert.deepEqual(indexLevel(index, dir), level, `seed ${seed} step ${step}: level "${dir}"`);
        // Changed as the column shows it (its rows sorted by name: the records' order alone is no change of it).
        const shown = (answer) => JSON.stringify({ docs: [...answer.docs].sort(), folders: answer.folders });
        if (touched && shown(level) !== shown(was.level(dir))) assert.ok(touched.has(dir), `seed ${seed} step ${step}: level "${dir}" changed, so it is among the levels told`);
      }
      if (step % 20 === 19) {
        const anew = createTreeIndex({ listedPath, parentOf, listed });
        follow(anew)(records, [...made]);
        assert.deepEqual([index.kept, index.size], [anew.kept, anew.size], `seed ${seed} step ${step}: nothing kept that one made anew has not`);
      }
    }
  }
  assert.equal(steps, 2000);
}

// ---------- 3. the listing's notes ----------
{
  const docs = new ListingMap();
  docs.set("a.md", "markdown");
  docs.set("b/c.md", "markdown");
  let mark = docs.version;
  docs.set("a.md", "markdown");
  assert.equal(docs.version, mark, "a set of the same value: no change");
  assert.equal(docs.delete("none.md"), false);
  assert.equal(docs.version, mark, "a delete of no key: no change");
  docs.delete("b/c.md");
  docs.set("b/c.md", "markdown");
  assert.deepEqual([...docs.changedSince(mark)], [], "deleted and set again as it was: none changed");
  docs.set("a.md", "web-html");
  docs.set("d.md", "markdown");
  assert.deepEqual([...docs.changedSince(mark)].sort(), ["a.md", "d.md"]);
  docs.forget();
  mark = docs.version;
  await docs.replaceAll(new Map([["d.md", "markdown"], ["a.md", "web-html"], ["e.md", "markdown"]]));
  assert.deepEqual([...docs.changedSince(mark)].sort(), ["b/c.md", "e.md"], "a whole read: what differs alone");
  assert.deepEqual([...docs.keys()], ["d.md", "a.md", "e.md"], "in the read's order");
  mark = docs.version;
  await docs.replaceAll(new Map([["d.md", "markdown"], ["a.md", "web-html"], ["e.md", "markdown"]]));
  assert.equal(docs.version, mark, "a read that found what it held: nothing");
  // In pieces (0.5.4): nothing of it seen before it is made so at once; changed meanwhile (a new document's): gone over again.
  {
    const some = new ListingMap();
    for (let n = 0; n < 6; n++) some.set(`n${n}.md`, "markdown");
    const from = some.version;
    let turns = 0;
    const seen = [];
    await some.replaceAll(new Map([["n5.md", "markdown"], ["n1.md", "csv"], ["new.md", "markdown"]]), { due: () => true, taken: async () => {
      seen.push([...some.keys()].join());
      if (turns++ === 4) some.set("meanwhile.md", "markdown");
    } });
    assert.ok(turns > 9, "a turn given between, and gone over again");
    assert.deepEqual([...new Set(seen)], ["n0.md,n1.md,n2.md,n3.md,n4.md,n5.md", "n0.md,n1.md,n2.md,n3.md,n4.md,n5.md,meanwhile.md"]);
    assert.deepEqual([...some], [["n5.md", "markdown"], ["n1.md", "csv"], ["new.md", "markdown"]], "what the read found, in its order");
    assert.deepEqual([...some.changedSince(from)].sort(), ["n0.md", "n1.md", "n2.md", "n3.md", "n4.md", "new.md"]);
  }
  mark = docs.version;
  docs.clear();
  assert.equal(docs.size, 0);
  assert.deepEqual([...docs.changedSince(mark)].sort(), ["a.md", "d.md", "e.md"]);
  // Two readers: settle forgets, the registry's reconcile keeps what changed since the listing it took in.
  docs.set("a.md", "markdown");
  const taken = docs.version;
  docs.keep(taken);
  docs.set("b.md", "markdown");
  docs.forget();
  assert.deepEqual([...docs.changedSince(taken)], ["b.md"], "forgotten by one, kept for the other");
  docs.set("c.md", "markdown");
  docs.forget();
  docs.delete("a.md");
  assert.deepEqual([...docs.changedSince(taken)].sort(), ["a.md", "b.md", "c.md"], "over several of the other's marks");
  docs.keep(docs.version);
  docs.forget();
  assert.equal(docs.changedSince(taken), null, "taken in: let go");
  assert.deepEqual([...docs.changedSince(docs.version)], []);
  // Readers of the same notes, each its own (0.5.4: the registry's reconcile, a take's .html files, the extras): none takes another's.
  const [first, second] = [docs.version, docs.version];
  docs.keep(first, "registry");
  docs.keep(second, "htmls");
  docs.set("f.md", "markdown");
  docs.keep(docs.version, "registry");
  docs.set("g.md", "markdown");
  docs.forget();
  assert.deepEqual([...docs.changedSince(second)].sort(), ["f.md", "g.md"], "the one that read last keeps nothing from the one behind it");
  docs.keep(docs.version, "htmls");
  docs.forget();
  assert.equal(docs.changedSince(second), null);
  assert.equal([...docs.changedSince(docs.version)].length, 0);
  const big = new ListingMap();
  big.keep(big.version);
  mark = big.version;
  for (let at = 0; at < 50001; at++) big.set(`n${at}.md`, "markdown");
  assert.equal(big.changedSince(mark), null, "past its bound, let go, kept or not: everything changed");
}

// ---------- 4. the event's words ----------
{
  assert.equal(folderChangeWords("fp-x"), "fp-x");
  assert.equal(folderChangeWords("fp-x", ["d1", "d2"]), "fp-x d1 d2");
  const words = folderChangeWords("fp-x", ["d1"], ["笔记/深 层", "", "a"]);
  assert.match(words, /^fp-x d1 dirs:\S+$/, "the levels one word after the ids");
  assert.deepEqual(readFolderChange(words), { id: "fp-x", moved: ["d1"], dirs: ["", "a", "笔记/深 层"] });
  assert.deepEqual(readFolderChange("fp-x"), { id: "fp-x", moved: [], dirs: null });
  assert.deepEqual(readFolderChange("fp-x d1 d2"), { id: "fp-x", moved: ["d1", "d2"], dirs: null });
  assert.equal(folderChangeWords("fp-x", [], Array.from({ length: FOLDER_DIRS_NAMED + 1 }, (_, at) => `d${at}`)), "fp-x", "too many levels: none named (every one)");
  assert.equal(folderChangeWords("fp-x", [], []), "fp-x", "no level: every one");
  assert.deepEqual(readFolderChange("fp-x dirs:%7Bbad"), { id: "fp-x", moved: [], dirs: null }, "a word not read: every level");
}

// ---------- 5. the registry's structure ----------
{
  const DATA = process.env.GALLERY_DATA_DIR;
  const root = path.join(DATA, "structure-root");
  const data = path.join(DATA, "structure-data");
  await fs.mkdir(root, { recursive: true });
  const folderId = newFolderId();
  let clock = Date.now();
  const make = () => createFileRegistry({ data, rootOf: () => root, logger: { warn() {}, info() {} }, now: () => clock });
  const registry = make();
  const write = async (relative, text) => {
    await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await fs.writeFile(path.join(root, ...relative.split("/")), text);
  };
  await write("one.md", "# one\n");
  await write("two.md", "# two\n");
  const statOf = async (relative) => {
    const stat = await fs.stat(path.join(root, ...relative.split("/"))).catch(() => null);
    return stat ? { size: stat.size, mtimeMs: stat.mtimeMs, ino: String(stat.ino), dev: String(stat.dev) } : null;
  };
  let at = registry.structure(folderId);
  const since = (version) => [...registry.changedSince(folderId, version)].map((docId) => registry.get(docId)?.relativePath ?? docId).sort();
  await registry.reconcile(folderId, new Map([["one.md", "markdown"], ["two.md", "markdown"]]), { full: true, statOf });
  assert.ok(registry.structure(folderId) > at, "records come: counted");
  assert.deepEqual(since(at), ["one.md", "two.md"], "and said which (changedSince)");
  assert.deepEqual(registry.ids(folderId).map((docId) => registry.get(docId).relativePath).sort(), ["one.md", "two.md"]);
  at = registry.structure(folderId);
  await registry.reconcile(folderId, new Map([["one.md", "markdown"], ["two.md", "markdown"]]), { full: true, statOf });
  assert.equal(registry.structure(folderId), at, "the same files again: not counted");
  const one = registry.records(folderId).find((record) => record.relativePath === "one.md");
  registry.touch(one.fileId, { size: 99, mtimeMs: 1 });
  assert.equal(registry.structure(folderId), at, "evidence alone: not counted");
  await registry.move(one.fileId, { folderId, relativePath: "moved.md" });
  assert.ok(registry.structure(folderId) > at, "a record moved: counted");
  assert.deepEqual(since(at), ["moved.md"], "that one alone");
  // To another folder: both folders' notes say it.
  const beyond = newFolderId();
  const [here, there] = [registry.structure(folderId), registry.structure(beyond)];
  await registry.move(one.fileId, { folderId: beyond, relativePath: "moved.md" });
  assert.deepEqual([[...registry.changedSince(folderId, here)], [...registry.changedSince(beyond, there)]], [[one.fileId], [one.fileId]], "one taken to another folder: gone from here, come there");
  assert.deepEqual([registry.ids(folderId).includes(one.fileId), registry.ids(beyond)], [false, [one.fileId]]);
  await registry.move(one.fileId, { folderId, relativePath: "moved.md" });
  at = registry.structure(folderId);
  // Another process's write of the shard, read again once the stamp is looked at (FRESH_EVERY).
  const other = make();
  const two = other.records(folderId).find((record) => record.relativePath === "two.md");
  await other.update(two.fileId, { state: "missing" });
  clock += 5000;
  assert.ok(registry.structure(folderId) > at, "another process's write read again: counted");
  assert.deepEqual([...registry.changedSince(folderId, at)], [two.fileId], "that record alone");
  assert.equal(registry.records(folderId).find((record) => record.fileId === two.fileId).state, "missing");
}

// ---------- 6. a folder's runtime ----------
{
  const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
  const told = [];
  const at = await openFolder({
    files: { "top.md": "# top\n", "Notes/one.md": "# one\n", "Notes/deep/two.md": "# two\n", "Other/three.md": "# three\n", "Other/x.md": "# x\n" },
    onTree: (moved = [], dirs = null) => told.push({ moved, dirs }),
  });
  // The registry the runtime reads (the process's of the data folder), its records() counted.
  const shared = sharedFileRegistry({ data: process.env.GALLERY_DATA_DIR });
  const real = shared.records;
  let reads = 0;
  shared.records = (...args) => {
    reads++;
    return real.apply(shared, args);
  };
  try {
    const level = (dir) => at.get(`/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`);
    const first = await level("");
    assert.equal(first.status, 200);
    // A folder's row has no count since 0.5.2 (the sidebar shows none: workbench.md "Local folder columns"); the index's counts are
    // the page's subpages' kids.count, checked above against the model.
    assert.deepEqual(first.body.folders.map((folder) => [folder.path, "count" in folder]), [["Notes", false], ["Other", false]]);
    reads = 0;
    const again = await level("");
    await level("Notes");
    await level("Notes/deep");
    assert.deepEqual(again.body, first.body, "the same level again: the same answer");
    assert.equal(reads, 0, "levels asked with nothing changed: no record of the registry read (records() not called)");
    // A change of the records (the registry's own: a record moved, its file left where it is), then levels asked again and again:
    // the record moved alone read, never all of them (0.5.4; once in all before).
    const topId = at.idOf("top.md");
    const folderId = at.id.slice(3);
    await shared.move(topId, { folderId, relativePath: "Other/top.md" });
    reads = 0;
    for (let round = 0; round < 3; round++) for (const dir of ["", "Other", "Notes"]) await level(dir);
    assert.equal(reads, 0, "one change of the registry's records: records() not called, however many levels are asked");
    assert.ok((await level("Other")).body.documents.some((doc) => doc.id === topId), "the moved record in its new level");
    await shared.move(topId, { folderId, relativePath: "top.md" });

    // The two moves above no word told (as another folder's runtime or another process makes them): the next word names their
    // levels too (the review of ②: Other, read while top was in it, would stay so), beside its own.
    told.length = 0;
    await at.write("Notes/deep/three.md", "# three\n");
    await until(() => told.length > 0, 5000);
    assert.deepEqual([...told.at(-1).dirs].sort(), ["", "Notes", "Notes/deep", "Other"], "the levels of the changes no word told named too");
    assert.ok((await level("Notes/deep")).body.documents.some((doc) => doc.path === "Notes/deep/three.md"), "its level read again");

    // A batch (a file come in a deep folder): its level and those above it told, not the level beside it.
    told.length = 0;
    await at.write("Notes/deep/four.md", "# four\n");
    await until(() => told.length > 0, 5000);
    const said = told.at(-1);
    assert.ok(Array.isArray(said.dirs), "a batch names the levels it changed");
    assert.deepEqual([...said.dirs].sort(), ["", "Notes", "Notes/deep"], "its own and those above it (their counts), not Other");
    assert.ok((await level("Notes/deep")).body.documents.some((doc) => doc.path === "Notes/deep/four.md"), "its level read again");

    // Another folder's runtime took a file of this one across (or a command of another process moved it): the registry changed
    // before this folder's batch heard the paths, whose own ensureIndex took it in first. The batch's word names the levels of
    // that change, not only the folders of the paths it heard (the review's repro: the root's rows of "Notes" and "Gone" told
    // "Notes/deep" and "Gone" alone, the root and Notes left as they were read).
    const twoId = at.idOf("Notes/deep/two.md");
    await shared.move(twoId, { folderId, relativePath: "Gone/two.md" });
    await fs.mkdir(path.join(at.root, "Gone"), { recursive: true });
    await fs.rename(path.join(at.root, "Notes", "deep", "two.md"), path.join(at.root, "Gone", "two.md"));
    await level("Notes"); // a level asked meanwhile: the index takes the records in, no word said
    told.length = 0;
    await at.runtime.noticed(["Notes/deep/two.md", "Gone/two.md"]);
    await until(() => told.length > 0, 5000);
    assert.ok(Array.isArray(told.at(-1).dirs), "the batch names levels");
    for (const dir of ["", "Notes", "Notes/deep", "Gone"]) assert.ok(told.at(-1).dirs.includes(dir), `the change taken in before the batch: ${JSON.stringify(dir)} named`);
    assert.ok((await level("")).body.folders.some((folder) => folder.path === "Gone"), "the folder come listed at the root");

    // A batch that changed nothing of the tree (a document's words): nothing told.
    told.length = 0;
    await at.write("Notes/one.md", "# one, again\n");
    assert.equal(told.length, 0, "words written: the tree as it was, nothing told");

    // A drag's order: that level alone; an icon: its row's level.
    told.length = 0;
    const ordered = await at.post("/__gallery/folder/order", { dir: "Other", docs: [at.idOf("Other/x.md"), at.idOf("Other/three.md")] });
    assert.equal(ordered.status, 200);
    assert.deepEqual(told.at(-1).dirs, ["Other"]);
    const iconed = await at.post("/__gallery/workspace/icon", { slug: at.idOf("Notes/one.md"), icon: "📌" });
    assert.equal(iconed.status, 200);
    assert.deepEqual(told.at(-1).dirs, ["Notes"]);
    const dirIcon = await at.post("/__gallery/folder/dir-icon", { dir: "Notes/deep", icon: "📁" });
    assert.equal(dirIcon.status, 200);
    assert.deepEqual(told.at(-1).dirs, ["Notes"]);

    // A folder made (made.json): listed, the routes find it by the index's folders.
    told.length = 0;
    const madeDir = await at.post("/__gallery/folder/mkdir", { dir: "Notes" });
    assert.equal(madeDir.status, 200, JSON.stringify(madeDir.body));
    assert.ok((await level("Notes")).body.folders.some((folder) => folder.path === madeDir.body.dir), "the made folder listed though empty");
    assert.equal((await level(madeDir.body.dir)).status, 200, "its level answered");
  } finally {
    shared.records = real;
    await at.close();
  }
}

// ---------- 6b. a record a read did not reach keeps its folder's row (fact 1 of the plan) ----------
{
  const root = path.join(process.env.GALLERY_DATA_DIR, "partial-root");
  const files = { "kept/a.md": "# a\n", "kept/b.md": "# b\n", "seen.md": "# seen\n" };
  const first = await openFolder({ root, files });
  const id = first.id;
  await first.close();
  // Read again with `kept` unread (a read cut there): its records kept, its folder a row of the column with them in it.
  const { readLevel } = await import("../../src/server/folder-scan.mjs");
  // ③: the level of `kept` read with an error of no system code (not read again), every other as the disk has it.
  const cut = async (folder, dir, rules, options) => (dir === "kept" ? { files: [], dirs: [], extra: 0, gitignored: 0, error: "io", code: null } : readLevel(folder, dir, rules, options));
  const at = await openFolder({ root, id, read: cut });
  try {
    const top = await at.get("/__gallery/folder/tree?dir=");
    assert.equal(top.status, 200);
    const kept = top.body.folders.find((folder) => folder.path === "kept");
    assert.ok(kept, "the kept records' folder is a row (0.5.1: their documents had no folder to be in)");
    assert.equal(kept.count, undefined, "no count on a folder's row (0.5.2); its records are its level's documents, below");
    assert.equal(kept.partial, true, "said not read whole below it");
    const inside = await at.get("/__gallery/folder/tree?dir=kept");
    assert.equal(inside.status, 200);
    assert.deepEqual(inside.body.documents.map((doc) => doc.name).sort(), ["a.md", "b.md"]);
  } finally {
    await at.close();
  }
}

// ---------- 7. the workbench: the levels named read again alone, a level's documents learned by that level alone ----------
{
  const { build } = await import("esbuild");
  const { fileURLToPath } = await import("node:url");
  const bench = (globalThis.__reloadBench = { trees: [], docs: [], levels: {}, known: {}, heard: null });
  bench.folderLevel = async (id, { view, dir, start, limit, version }) => {
    bench.trees.push(dir);
    const level = bench.levels[dir];
    if (!level) throw Object.assign(new Error("gone"), { reason: "dir" });
    const rows = [
      ...level.folders.map((folder) => ({ kind: "dir", key: `dir:${folder.path}`, ...folder })),
      ...level.documents.map((doc) => view === "documents" ? { kind: "doc", key: `doc:${doc.id}`, ...doc }
        : { kind: "file", key: `doc:${doc.id}`, name: doc.name, path: doc.path, doc }),
    ];
    const current = level.version ?? "v1";
    return { view, dir, start, version: current, stale: Boolean(version && version !== current), total: rows.length, rows: rows.slice(start, start + limit), ...(level.pending ? { pending: true } : {}) };
  };
  const stubs = {
    name: "stubs",
    setup(on) {
      on.onResolve({ filter: /components\/Toast$/ }, () => ({ path: "toast", namespace: "stub" }));
      on.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "stub" }));
      on.onResolve({ filter: /workspace\/api$|^\.\/api$/ }, () => ({ path: "api", namespace: "stub" }));
      on.onResolve({ filter: /state\/iconTheme$/ }, () => ({ path: "iconTheme", namespace: "stub" }));
      on.onResolve({ filter: /^\.\/navigation$/ }, () => ({ path: "navigation", namespace: "stub" }));
      on.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
        loader: "js",
        contents: args.path === "toast" ? "export const toast = () => 1;"
          : args.path === "react" ? "export const useSyncExternalStore = () => undefined;"
          : args.path === "iconTheme" ? "export const followIconTheme = () => {};"
          : args.path === "navigation" ? "export const currentEntry = () => null; export const openReport = async () => {};"
          : `const bench = globalThis.__reloadBench;
export const folderLevel = (...args) => bench.folderLevel(...args);
export const folderDoc = async (id, doc) => { bench.docs.push(doc); const known = bench.known[doc]; if (!known) throw Object.assign(new Error("missing"), { reason: "missing" }); return known; };
export const folderTrashWarm = async () => {};
export const resolvePage = async () => null;
export const onFolderChange = (heard) => { bench.heard = heard; return () => {}; };
export const onEntriesChange = () => () => {};
export const onEventsOpened = (heard) => { bench.opened = heard; };
export const onWorkspaceChange = () => () => {};`,
      }));
    },
  };
  const area = new Map();
  globalThis.localStorage ??= { getItem: (key) => area.get(key) ?? null, setItem: (key, value) => void area.set(key, String(value)), removeItem: (key) => void area.delete(key), key: () => null, get length() { return area.size; } };
  const bundled = await build({
    stdin: {
      contents: [
        'export { followFolders, loadLevel, loadEntries, foldersStore, levelSlots, levelKeys } from "./src/workbench/app/state/folders.ts";',
        'export { learnFolderDocs, workspaceStore } from "./src/workbench/app/workspace/store.ts";',
      ].join("\n"),
      resolveDir: fileURLToPath(new URL("../../", import.meta.url)),
      loader: "ts",
      sourcefile: "folder-reload-entry.ts",
    },
    bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", plugins: [stubs],
    define: { "import.meta.env.DEV": "false" },
  });
  const { followFolders, loadLevel, loadEntries, foldersStore, levelSlots, levelKeys, learnFolderDocs, workspaceStore } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
  const id = "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa";
  const doc = (docId, rel) => ({ id: docId, name: rel.slice(rel.lastIndexOf("/") + 1), path: rel, format: "markdown" });
  workspaceStore.set((s) => ({ ...s, folders: { [id]: { name: "f", root: "/f", there: true } } }));
  bench.levels[""] = { folders: [{ name: "A", path: "A", count: 2 }, { name: "B", path: "B", count: 1 }, { name: "C", path: "C", count: 1 }], documents: [doc("d0", "top.md")] };
  bench.levels.A = { folders: [], documents: [doc("d1", "A/one.md"), doc("d2", "A/two.md")] };
  bench.levels.B = { folders: [], documents: [doc("d3", "B/three.md")] };
  for (const dir of ["", "A", "B"]) await loadLevel(id, dir);
  // Known by itself (its level, C, never read: a tab's document): asked again only where its level is named.
  bench.known.d4 = doc("d4", "C/four.md");
  learnFolderDocs(id, null, [bench.known.d4]);
  followFolders();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const { folderChangeWords: words } = await import("../../src/shared/folder-events.mjs");

  bench.trees.length = 0;
  bench.levels.A = { folders: [], documents: [doc("d1", "A/one.md")] }; // two.md gone
  bench.heard(words(id, [], ["A", ""]));
  await settle();
  assert.deepEqual(bench.trees.sort(), ["", "A"], "the levels named and read alone (B not)");
  assert.equal(bench.docs.length, 0, "a document known by itself in a level not named: not asked");
  assert.equal(workspaceStore.get().reports[`~${id}/d2`], undefined, "the gone document taken out of the reports with its level read again");
  assert.ok(workspaceStore.get().reports[`~${id}/d3`] && workspaceStore.get().reports[`~${id}/d1`], "the others kept");

  bench.trees.length = 0;
  bench.heard(words(id, [], ["C"]));
  await settle();
  assert.deepEqual(bench.trees, [], "a level never read: nothing read");
  assert.deepEqual(bench.docs, ["d4"], "the one known by itself in it asked again");

  bench.trees.length = 0;
  bench.docs.length = 0;
  bench.heard(words(id));
  await settle();
  assert.deepEqual(bench.trees.sort(), ["", "A", "B"], "no level named: every level read again, as before");
  assert.deepEqual(bench.docs, ["d4"]);

  // 0.5.5: the page's events open only now, the end of the folder's read said before: a level answered while it was read (`pending`) is
  // asked again, one on its way too once it is answered so; the others not.
  bench.levels.A.pending = bench.levels.B.pending = true;
  await loadLevel(id, "A", true);
  const flying = loadLevel(id, "B", true);
  delete bench.levels.A.pending;
  delete bench.levels.B.pending;
  bench.trees.length = 0;
  bench.opened();
  await flying;
  await settle();
  assert.deepEqual(bench.trees.sort(), ["A", "B"], "the two answered while the folder was read, asked once more");
  assert.deepEqual(["A", "B"].map((dir) => foldersStore.get().levels[id][dir].pending), [undefined, undefined]);
  bench.trees.length = 0;
  bench.opened();
  await settle();
  assert.deepEqual(bench.trees, [], "none pending: nothing asked");

  // learnFolderDocs by its level alone: a level read again takes out what it no longer holds there, nothing of another level.
  learnFolderDocs(id, "B", [doc("d5", "B/five.md")]);
  const reports = workspaceStore.get().reports;
  assert.ok(!reports[`~${id}/d3`] && reports[`~${id}/d5`], "B's gone one out, its new one in");
  assert.ok(reports[`~${id}/d1`] && reports[`~${id}/d0`] && reports[`~${id}/d4`], "the other levels' as they were");
  // A document moved to another level (the same id): kept by its new level, taken out by neither's read of before.
  learnFolderDocs(id, null, [doc("d1", "B/one.md")]);
  learnFolderDocs(id, "A", []);
  assert.equal(workspaceStore.get().reports[`~${id}/d1`]?.rel, "B/one.md", "A read empty: the one moved to B kept");
  learnFolderDocs(id, "B", [doc("d5", "B/five.md")]);
  assert.equal(workspaceStore.get().reports[`~${id}/d1`], undefined, "B read without it: out");

  // A scroll and a Shift selection are still waiting for the old tail when a refresh has already
  // read the new level whole (or found it gone). Release the replies in that order in both views.
  const serve = bench.folderLevel;
  for (const view of ["documents", "all"]) {
    const load = view === "documents" ? loadLevel : loadEntries;
    for (const gone of [false, true]) {
      const dir = `${view}-${gone ? "gone" : "smaller"}`;
      const level = () => foldersStore.get()[view === "documents" ? "levels" : "entries"][id][dir];
      const documents = Array.from({ length: 500 }, (_, i) => doc(`${dir}-${i}`, `${dir}/${i}.md`));
      bench.levels[dir] = { folders: [], documents };
      await load(id, dir);
      assert.equal(level().pages.total, 500);
      const late = Promise.withResolvers();
      bench.folderLevel = async (root, ask) => {
        const reply = serve(root, ask);
        if (ask.start === 400) await late.promise;
        return reply;
      };
      const scroll = levelSlots(view, id, dir, 400, 401);
      const range = levelKeys(view, id, dir, 400, 10);
      if (gone) delete bench.levels[dir];
      else bench.levels[dir] = { version: "v2", folders: [], documents: documents.slice(0, 20) };
      await load(id, dir, true);
      const refreshed = level();
      if (gone) assert.equal(refreshed, undefined);
      else assert.equal((refreshed.documents ?? refreshed.files).length, 20);
      late.resolve();
      await scroll;
      assert.equal(level(), refreshed, `${dir}: a late page cannot restore the old level`);
      assert.equal(workspaceStore.get().reports[`~${id}/${dir}-400`], undefined, "never learn a document from a discarded page");
      assert.equal(await range, null, "never select keys returned for the old level");
      bench.folderLevel = serve;
    }
  }
  // A row's place as folder/where says it is of the level's version now; the page may hold the one before (a file dropped in, the level
  // not read again yet), where that place is another row, or past its end with nothing left to read: read anew from that page.
  for (const view of ["documents", "all"]) {
    const dir = `${view}-behind`;
    const level = () => foldersStore.get()[view === "documents" ? "levels" : "entries"][id][dir];
    const documents = Array.from({ length: 500 }, (_, i) => doc(`${dir}-${i}`, `${dir}/${i}.md`));
    bench.levels[dir] = { version: "v1", folders: [], documents };
    await (view === "documents" ? loadLevel : loadEntries)(id, dir);
    assert.ok(await levelSlots(view, id, dir, 400, 401));
    bench.levels[dir] = { version: "v2", folders: [], documents: [...documents.slice(0, 450), doc(`${dir}-new`, `${dir}/new.md`), ...documents.slice(450)] };
    assert.equal(level().pages.version, "v1", "not read again yet");
    assert.ok(await levelSlots(view, id, dir, 450, 451, "v2"));
    assert.equal(level().pages.version, "v2");
    assert.ok(level().pages.rows[450]?.item.path === `${dir}/new.md`, `${view}: the row at its place now`);
    bench.levels[dir] = { version: "v3", folders: [], documents: [...bench.levels[dir].documents, doc(`${dir}-last`, `${dir}/last.md`)] };
    assert.ok(await levelSlots(view, id, dir, 501, 502, "v3"), "past the end of the level held");
    assert.equal(level().pages.rows[501]?.item.path, `${dir}/last.md`);
    bench.levels[dir] = { ...bench.levels[dir], version: "v4" };
    assert.equal(await levelSlots(view, id, dir, 501, 502, "v5"), false, "a version the server no longer has: said, the place asked for again (treeModel.ts locate)");
  }
}

console.log("Checked the tree's index: levels, counts, made folders, hidden formats, revisions and the levels a change touched; 2,000 random steps against 0.5.1's rules; the listing's notes; the event's words; the registry's structure; a runtime never reading all the records for a level, telling a batch's, an order's and an icon's levels, a kept record's folder a row; the workbench reading the levels named alone and learning a level's documents by that level.");

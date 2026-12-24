import { openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";

// 0.5.4 (the large folders' plan, 3.6; docs/folders.md "The tree's index"): what a change costs follows the change, not the folder.
//   1. the notes (src/server/change-notes.mjs): any number of readers, the oldest let go past the bound;
//   2. the feed (src/server/folder-tree-feed.mjs): a few changes taken in at once, only those records read; many in pieces, the index
//      answering meanwhile; a rule changed: as before until every record was looked at; the first making finished at once for who cannot
//      wait; who waits is told nothing, who does not is; notes let go, none noted, a record that throws, closed on its way;
//   3. against one made anew: seeds of random steps (records come, gone, renamed, of another format, hundreds at once; formats hidden and
//      shown; folders made; the turns given or not between them): the levels, their order, counts, folders and what is kept the same,
//      each level whose answer changed among those dirsSince names;
//   3b. the same with files that have no record until they are used (src/server/folder-light.mjs), a source of the feed of their own: they
//      come, go, are used, are given their record by another process, are renamed, their folder renamed or taken away, the folder starts and
//      stops being a very large one, a format is hidden, the registry's part of each seen half done: each file one row, never two or none;
//   4. the extras (src/server/folder-extras.mjs) against going over everything at each step;
//   5. a listing that changes while the registry copies it with turns given (src/server/file-registry.mjs scopeOf): nothing of it missed;
//   6. a folder's runtime: one file more, one opened, a format hidden: the registry asked of those files, not of every one.

const { NOTES_KEPT, createChangeNotes } = await import("../../src/server/change-notes.mjs");
const { createExtras } = await import("../../src/server/folder-extras.mjs");
const { createTreeFeed } = await import("../../src/server/folder-tree-feed.mjs");
const { createLightFiles, lightId } = await import("../../src/server/folder-light.mjs");
const { ListingMap, createTreeIndex } = await import("../../src/server/folder-tree-index.mjs");
const { listedPath } = await import("../../src/server/folder-scan.mjs");

const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const tick = () => new Promise((resolve) => setImmediate(resolve));

// ---------- 1. the notes ----------
{
  const notes = createChangeNotes();
  const start = notes.version;
  assert.deepEqual([...notes.since(start)], []);
  for (const id of ["a", "b", "a"]) notes.add(id);
  const later = notes.version;
  notes.add("c");
  assert.deepEqual([[...notes.since(start)], [...notes.since(later)], [...notes.since(notes.version)]], [["a", "b", "c"], ["c"], []], "each reader what changed since it read");
  assert.equal(notes.since(notes.version + 1), null, "a version it never had: everything may have");
  notes.all();
  assert.ok(notes.version > later);
  assert.equal(notes.since(later), null, "all of them may have changed");
  assert.deepEqual([...notes.since(notes.version)], []);
  const from = notes.version;
  for (let n = 0; n <= NOTES_KEPT; n++) notes.add(`n${n}`);
  assert.equal(notes.since(from), null, "past the bound the oldest let go");
  assert.ok(notes.since(notes.version - NOTES_KEPT / 4).size === NOTES_KEPT / 4, "the later half kept");
  const more = createChangeNotes({ kept: () => 3 * NOTES_KEPT });
  const first = more.version;
  for (let n = 0; n <= NOTES_KEPT; n++) more.add(`n${n}`);
  assert.equal(more.since(first).size, NOTES_KEPT + 1, "more kept for more things");
}

// ---------- 2. the feed ----------
// Records { id, path, format } in memory, a feed over them; `slice` 0: a piece is 64 of them. `reads`: the ids read since it was emptied.
function world({ many = 100, count = 0, slice = 0, noted = true } = {}) {
  const w = { records: new Map(), notes: createChangeNotes(), hidden: new Set(), made: new Set(), madeAt: 0, rule: 0, told: 0, warned: [], reads: [], broken: null, turns: 0 };
  w.set = (id, path, format = "markdown") => (w.records.set(id, { id, path, format }), w.notes.add(id));
  w.drop = (id) => (w.records.delete(id), w.notes.add(id));
  for (let n = 0; n < count; n++) w.set(`r${n}`, `d${n % 7}/e${n % 11}/n${n}.${n % 3 ? "md" : "csv"}`, n % 3 ? "markdown" : "csv");
  w.index = createTreeIndex({ listedPath, parentOf, listed: (doc) => !w.hidden.has(doc.format) });
  w.feed = createTreeFeed({
    index: w.index, ids: () => w.records.keys(), many, slice,
    record: (id) => {
      if (w.broken === id) throw new Error("not read");
      w.reads.push(id);
      return w.records.has(id) ? { ...w.records.get(id) } : null;
    },
    madeDirs: () => w.made, madeVersion: () => w.madeAt, rules: () => w.rule,
    sources: [noted ? w.notes : { version: null, since: () => null }],
    tell: () => { w.told++; }, warn: (error) => w.warned.push(error.message),
    turn: async () => { w.turns++; await tick(); },
  });
  w.anew = () => {
    const index = createTreeIndex({ listedPath, parentOf, listed: (doc) => !w.hidden.has(doc.format) });
    index.take(w.records.keys(), (id) => ({ ...w.records.get(id) }), w.made, { quiet: true });
    return index;
  };
  return w;
}
const levelOf = (index, dir) => ({ docs: index.docsIn(dir).map((doc) => `${doc.id}:${doc.path}:${doc.format}`), folders: index.foldersIn(dir).sort().map((folder) => `${folder}=${index.count(folder)}`) });
const allOf = (index, dirs = null) => {
  const out = {};
  for (const dir of dirs ?? ["", ...index.folders()].sort()) out[dir] = levelOf(index, dir);
  return out;
};
{
  // Its first making, a piece at a time; one who cannot wait has it whole at once.
  const w = world({ count: 1000 });
  const making = w.feed.made();
  assert.equal(w.index.size, 64, "the first piece at once, the rest after the others' turn");
  await tick();
  assert.ok(w.index.size > 64 && w.index.size < 1000, "a piece more");
  w.set("late", "late.md");
  assert.equal(w.feed.now().size, 1001, "asked meanwhile by who cannot wait: finished at once, with what came since");
  await making;
  await w.feed.settled();
  await tick(); // (the pieces' own turn over)
  assert.deepEqual([w.index.version, w.told], [0, 0], "nobody read anything before it: no level marked, nothing told");
  assert.deepEqual(allOf(w.index), allOf(w.anew()));

  // A few changes: at once, those records alone read.
  w.reads.length = 0;
  w.set("r5", "moved/n5.md");
  w.drop("r6");
  assert.ok(w.feed.now().has("moved"));
  assert.deepEqual(w.reads.sort(), ["r5", "r6"], "the two records that changed read, and no other");
  w.reads.length = 0;
  w.feed.now();
  assert.deepEqual(w.reads, [], "nothing changed: none read");
  w.made.add("empty/one");
  w.madeAt++;
  assert.ok(w.feed.now().has("empty/one"), "a folder made");

  // Many at once: as before but for the pieces taken in, each record whole; told once they all are.
  for (let n = 100; n < 500; n++) w.set(`r${n}`, `away/n${n}.md`);
  assert.equal(w.feed.now().count("away"), 64, "the first piece in");
  w.set("r7", "moved/n7.md");
  assert.equal(w.feed.now().count("moved"), 2, "one more that changes meanwhile: not behind the many");
  while (w.index.count("away") < 400) await tick();
  await tick();
  assert.equal(w.told, 1, "nobody waited for it: told once it is in");
  assert.deepEqual(allOf(w.index), allOf(w.anew()));
  for (let n = 100; n < 500; n++) w.drop(`r${n}`);
  await w.feed.settled();
  assert.equal(w.index.has("away"), false, "who waits has all of it");
  assert.equal(w.told, 1, "and is told nothing");

  // A format hidden: everything looked at first, the tree as it was meanwhile.
  const before = allOf(w.index);
  w.hidden.add("csv");
  w.rule++;
  w.feed.now();
  assert.deepEqual(allOf(w.index), before, "as before while the records are looked at");
  await w.feed.settled();
  assert.deepEqual(allOf(w.index), allOf(w.anew()), "then without them");
  // Hidden and shown again before it was through; a record that came between by the rule of now.
  w.hidden.delete("csv");
  w.rule++;
  w.feed.now();
  await tick();
  w.set("new", "new.csv", "csv");
  assert.ok(w.feed.now().docsIn("").some((doc) => doc.id === "new"));
  w.hidden.add("csv");
  w.rule++;
  await w.feed.settled();
  assert.deepEqual(allOf(w.index), allOf(w.anew()), "the last word counts");

  // The notes let go (another process wrote everything): every record looked at, those gone too, in pieces.
  w.records.delete("r8");
  w.records.set("r9", { id: "r9", path: "other/n9.md", format: "markdown" });
  w.notes.all();
  await w.feed.settled();
  assert.deepEqual(allOf(w.index), allOf(w.anew()));

  // A record that cannot be read: said, the rest as it was; read once it can be.
  w.broken = "r10";
  for (let n = 10; n < 300; n++) if (w.records.has(`r${n}`)) w.set(`r${n}`, `b/n${n}.md`);
  await assert.rejects(w.feed.settled(), /not read/);
  w.broken = null;
  await w.feed.settled();
  assert.deepEqual(allOf(w.index), allOf(w.anew()), "gone on with where it stopped");

  // Closed on its way: nobody left waiting.
  w.notes.all();
  const waited = w.feed.settled();
  w.feed.close();
  await waited;
  assert.equal(w.feed.now(), w.index);
}
{
  // Of a registry that notes nothing (a file opened by itself): every record at each look.
  const w = world({ count: 3, noted: false, slice: 8 });
  assert.equal(w.feed.now().size, 3);
  w.records.delete("r1");
  w.records.set("r2", { id: "r2", path: "z.md", format: "markdown" });
  assert.deepEqual(allOf(w.feed.now()), allOf(w.anew()));
  // An ordinary folder's rule changed: done with in the first piece, at once.
  const small = world({ count: 300, slice: 1000 });
  small.feed.now();
  small.hidden.add("csv");
  small.rule++;
  assert.deepEqual(allOf(small.feed.now()), allOf(small.anew()));
  await small.feed.settled();
  assert.deepEqual([small.turns, small.told], [0, 0]);
}

// ---------- 3. against one made anew, random steps ----------
let rng = 1;
const random = () => {
  rng ^= rng << 13;
  rng ^= rng >>> 17;
  rng ^= rng << 5;
  return (rng >>> 0) / 4294967296;
};
const below = (n) => Math.floor(random() * n);
const pick = (list) => list[below(list.length)];
{
  const NOTHING = { docs: [], folders: [] }; // a level of no row, and one there is not
  const NAMES = ["a", "b", "Notes", "assets", "Assets", "深", "x y"];
  const somePath = () => {
    const parts = Array.from({ length: below(4) }, () => pick(NAMES));
    if (random() < 0.06) return [[...parts, pick(["c", "d", "e"]), "doc.html"].join("/"), "gallery-legacy"];
    const [extension, format] = pick([["md", "markdown"], ["html", "web-html"], ["html", "gallery-html"], ["csv", "csv"], ["json", "json"]]);
    return [[...parts, `n${below(400)}.${extension}`].join("/"), format];
  };
  let steps = 0;
  let checks = 0;
  for (let seed = 1; seed <= 24; seed++) {
    rng = (seed * 2654435761) >>> 0 || 1;
    const w = world({ many: pick([5, 40, 1000]), slice: pick([0, 0, 1000]) });
    const taken = new Set();
    let next = 0;
    const come = () => {
      const [path, format] = somePath();
      if (taken.has(path)) return;
      taken.add(path);
      w.set(`${below(1000)}-${next++}`, path, format);
    };
    const any = () => [...w.records.keys()][below(w.records.size)];
    const go = (id) => {
      taken.delete(w.records.get(id).path);
      w.drop(id);
    };
    for (let n = below(300); n > 0; n--) come();
    if (random() < 0.5) void w.feed.made();
    let answer = allOf(w.feed.now());
    let mark = w.index.version;
    for (let step = 0; step < 220; step++, steps++) {
      const kind = random();
      if (kind < 0.25 || !w.records.size) come();
      else if (kind < 0.35) go(any());
      else if (kind < 0.5) {
        const id = any();
        const [path, format] = somePath();
        if (!taken.has(path)) {
          taken.delete(w.records.get(id).path);
          taken.add(path);
          w.set(id, path, format);
        }
      } else if (kind < 0.6) {
        const { id, path, format } = w.records.get(any());
        if (/\.html$/.test(path) && format !== "gallery-legacy") w.set(id, path, format === "web-html" ? "gallery-html" : "web-html");
      } else if (kind < 0.64) for (let n = below(200); n > 0; n--) come();
      else if (kind < 0.67) for (const id of [...w.records.keys()].slice(0, below(150))) go(id);
      else if (kind < 0.75) {
        const format = pick(["csv", "web-html", "markdown", "json"]);
        if (!w.hidden.delete(format)) w.hidden.add(format);
        w.rule++;
      } else if (kind < 0.85) {
        const dir = Array.from({ length: 1 + below(3) }, () => pick(NAMES)).join("/");
        if (!w.made.delete(dir)) w.made.add(dir);
        w.madeAt++;
      } else if (kind < 0.86) w.notes.all();
      if (random() < 0.4) w.feed.now();
      if (random() < 0.2) await tick();
      if (random() > 0.25) continue;
      await w.feed.settled();
      checks++;
      const anew = w.anew();
      const now = allOf(w.index);
      assert.deepEqual(now, allOf(anew), `seed ${seed} step ${step}: every level, its order and counts`);
      assert.deepEqual([w.index.size, w.index.kept, w.index.folders().size], [anew.size, anew.kept, anew.folders().size], `seed ${seed} step ${step}: what is kept`);
      const dirs = w.index.dirsSince(mark);
      if (dirs) for (const dir of new Set([...Object.keys(answer), ...Object.keys(now)])) {
        if (JSON.stringify(answer[dir] ?? NOTHING) !== JSON.stringify(now[dir] ?? NOTHING)) assert.ok(dirs.has(dir), `seed ${seed} step ${step}: level "${dir}" changed, so it is among the levels told`);
      }
      answer = now;
      mark = w.index.version;
    }
    assert.deepEqual(w.warned, []);
    w.feed.close();
  }
  assert.equal(steps, 5280);
  assert.ok(checks > 1000);
}

// ---------- 3b. with files that have no record ----------
// A folder's listing (`docs`), the registry's records in memory as a reconcile leaves them, the files with none beside them, the feed over both.
const seen = { light: 0, used: 0, large: 0, plain: 0, checks: 0, given: 0 };
function folderOf({ many, slice, limits }) {
  const f = { docs: new ListingMap(), records: new Map(), byPath: new Map(), notes: createChangeNotes(), hidden: new Set(), rule: 0, next: 0, warned: [] };
  const put = (path) => {
    const id = `r${String(f.next++).padStart(5, "0")}`;
    f.records.set(id, { id, path, format: f.docs.get(path) });
    f.byPath.set(path, id);
    f.notes.add(id);
  };
  const drop = (id) => {
    f.byPath.delete(f.records.get(id).path);
    f.records.delete(id);
    f.notes.add(id);
  };
  let at = null;
  f.light = createLightFiles({
    recorded: (path) => f.byPath.has(path), limits,
    come: (asked) => {
      const before = at;
      at = f.notes.version;
      if (!asked || before === at) return [];
      const since = f.notes.since(before);
      return since && [...since].map((id) => f.records.get(id)?.path).filter(Boolean);
    },
  });
  const options = { listedPath, parentOf, listed: (doc) => !f.hidden.has(doc.format), instead: (doc) => (doc.light ? null : lightId(doc.path)) };
  const listed = (id) => f.light.listed(id) ?? (f.records.has(id) ? { ...f.records.get(id) } : null);
  const ids = () => [...f.records.keys(), ...f.light.ids()];
  f.index = createTreeIndex(options);
  f.feed = createTreeFeed({
    index: f.index, ids, record: listed, many, slice, rules: () => f.rule, warn: (error) => f.warned.push(error.message),
    sources: [f.notes, { get version() { return f.light.version; }, since: (version) => f.light.since(version) }],
  });
  f.anew = () => {
    void f.light.version;
    const index = createTreeIndex(options);
    index.take(ids(), listed, [], { quiet: true });
    return index;
  };
  // The listing taken in (the runtime's take): parted, each record made or gone by itself, `between` called at each.
  f.take = async (between = async () => {}) => {
    const { present, offered } = f.light.part(f.docs);
    await between();
    for (const id of [...f.records.keys()]) if (!f.docs.has(f.records.get(id).path)) drop(id);
    for (const [path, format] of [...present]) {
      const id = f.byPath.get(path);
      if (!id) put(path);
      else if (f.records.get(id).format !== format) f.records.set(id, { id, path, format }), f.notes.add(id);
      if (random() < 0.05) await between();
    }
    f.light.given([...offered?.keys() ?? []].filter((path) => f.byPath.has(path)), new Map());
  };
  // Files used (the runtime's useFiles): said beforehand, each given its record, said again.
  f.use = async (paths, between) => {
    for (const path of paths) if (!f.light.use(path)) throw new Error(`${path} is none of them`);
    for (const path of paths) {
      put(path);
      if (random() < 0.2) await between();
    }
    for (const path of paths) f.light.known(path);
  };
  f.byAnother = put;
  f.gone = (path) => {
    for (const each of [...f.docs.keys()]) if (each === path || each.startsWith(`${path}/`)) f.docs.delete(each);
    for (const [each, id] of [...f.byPath]) if (each === path || each.startsWith(`${path}/`)) drop(id);
    f.light.gone(path);
  };
  // Folder `from` renamed by Gallery: its records first, the files with none as store.moveDirs says it, its documents' paths of the listing.
  f.rename = (from, to) => {
    const inside = [...f.byPath].filter(([path]) => path.startsWith(`${from}/`));
    for (const [path, id] of inside) {
      f.byPath.delete(path);
      const next = `${to}${path.slice(from.length)}`;
      f.records.set(id, { ...f.records.get(id), path: next });
      f.byPath.set(next, id);
      f.notes.add(id);
    }
    f.light.movedDir(from, to);
    for (const path of [...f.docs.keys()].filter((path) => path.startsWith(`${from}/`))) {
      f.docs.set(`${to}${path.slice(from.length)}`, f.docs.get(path));
      f.docs.delete(path);
    }
  };
  return f;
}
{
  const DIRS = ["", "a", "a/b", "a/b/c", "logs", "logs/old", "assets", "深/x y", "e"];
  const KINDS = [["json", "json"], ["json", "json"], ["json", "json"], ["log", "text"], ["yaml", "yaml"], ["md", "markdown"], ["csv", "csv"], ["html", "web-html"]];
  for (let seed = 1; seed <= 30; seed++) {
    rng = (seed * 1640531527) >>> 0 || 1;
    const f = folderOf({ many: pick([4, 30, 1000]), slice: pick([0, 0, 1000]), limits: { over: 60, under: 40, ...(seed % 5 === 0 ? { most: 25 } : {}) } });
    const newPath = () => {
      const [extension, format] = pick(KINDS);
      const dir = pick(DIRS);
      return [`${dir ? `${dir}/` : ""}n${below(300)}.${extension}`, format];
    };
    const come = (count) => { for (let n = 0; n < count; n++) f.docs.set(...newPath()); };
    const lights = () => [...f.light.docs()].map((doc) => doc.path);
    // Every file one row, as it is now: while its record is being made, after, and while what is many is taken in.
    const once = (what) => {
      const rows = [...f.index.folders(), ""].flatMap((dir) => f.index.docsIn(dir, { all: true }).map((doc) => doc.path));
      assert.equal(new Set(rows).size, rows.length, `seed ${seed}: ${what}: no file twice`);
    };
    const between = async () => {
      if (random() < 0.5) f.feed.now();
      if (random() < 0.3) await tick();
      once("part way");
    };
    come(below(90));
    if (random() < 0.5) void f.feed.made();
    let answer = allOf(f.feed.now());
    let mark = f.index.version;
    for (let step = 0; step < 160; step++) {
      const kind = random();
      const paths = [...f.docs.keys()];
      const none = lights();
      if (kind < 0.25 || !paths.length) come(1);
      else if (kind < 0.35) f.docs.delete(pick(paths));
      else if (kind < 0.45 && none.length) { // renamed outside: the listing says one gone, one come
        const path = pick(none);
        const format = f.docs.get(path);
        f.docs.delete(path);
        if (format) f.docs.set(`${pick(DIRS.slice(1))}/moved${below(300)}.json`, format);
      } else if (kind < 0.6 && none.length) {
        const some = [...new Set(Array.from({ length: random() < 0.2 ? 20 : 1 }, () => pick(none)))].filter((path) => f.docs.has(path));
        seen.used += some.length;
        await f.use(some, between);
      } else if (kind < 0.65 && none.length) {
        const path = pick(none);
        if (f.docs.has(path)) seen.given++, f.byAnother(path);
      } else if (kind < 0.7) {
        const from = pick(DIRS.slice(1));
        await f.take(between); // (Gallery's own renames are of a folder as it was taken in)
        f.rename(from, `${pick(["", "z/"])}renamed${step}`); // (a name nothing has: Gallery puts no folder over another)
      } else if (kind < 0.74) f.gone(random() < 0.6 ? pick(paths) : pick(DIRS.slice(1)));
      else if (kind < 0.8) come(below(80));
      else if (kind < 0.84) for (const path of paths.slice(0, below(80))) f.docs.delete(path);
      else if (kind < 0.88) {
        const path = pick(paths);
        if (/\.(?:json|log)$/.test(path)) f.docs.set(path, f.docs.get(path) === "json" ? "text" : "json");
      } else if (kind < 0.93) {
        const format = pick(["json", "text", "markdown", "csv"]);
        if (!f.hidden.delete(format)) f.hidden.add(format);
        f.rule++;
      } else await f.light.ended(f.docs.size, random() < 0.8); // a read of it all: whether it is a very large one, from the next take on
      if (random() < 0.3) f.feed.now();
      if (random() < 0.5) continue;
      await f.take(between);
      await f.feed.settled();
      seen.checks++;
      seen[f.light.large ? "large" : "plain"]++;
      seen.light = Math.max(seen.light, f.light.size);
      once("taken in");
      const anew = f.anew();
      const now = allOf(f.index);
      assert.deepEqual(now, allOf(anew), `seed ${seed} step ${step}: every level, its order and counts`);
      assert.deepEqual([f.index.size, f.index.kept, f.index.folders().size], [anew.size, anew.kept, anew.folders().size], `seed ${seed} step ${step}: what is kept`);
      const rows = [...f.docs.keys()].map((path) => parentOf(path)).filter((dir, n, all) => all.indexOf(dir) === n).flatMap((dir) => f.index.docsIn(dir, { all: true }).map((doc) => [doc.path, doc.format, doc.light ? null : f.byPath.get(doc.path)]));
      assert.deepEqual(rows.map(([path, format]) => `${path} ${format}`).sort(), [...f.docs].map(([path, format]) => `${path} ${format}`).sort(), `seed ${seed} step ${step}: the files of the listing, each once`);
      assert.equal(rows.every(([path, , id]) => (id === null) === !f.byPath.has(path)), true, "each by its record's id where it has one");
      const dirs = f.index.dirsSince(mark);
      if (dirs) for (const dir of new Set([...Object.keys(answer), ...Object.keys(now)])) {
        if (JSON.stringify(answer[dir] ?? { docs: [], folders: [] }) !== JSON.stringify(now[dir] ?? { docs: [], folders: [] })) assert.ok(dirs.has(dir), `seed ${seed} step ${step}: level "${dir}" changed, so it is among the levels told`);
      }
      answer = now;
      mark = f.index.version;
    }
    assert.deepEqual(f.warned, []);
    f.feed.close();
  }
  assert.ok(seen.checks > 1500 && seen.large > 400 && seen.plain > 200 && seen.light > 100 && seen.used > 800 && seen.given > 100, `what the seeds went through: ${JSON.stringify(seen)}`);
}

// ---------- 4. the extras ----------
{
  rng = 77;
  let looked = 0;
  let asks = 0;
  let naive = 0;
  for (let round = 0; round < 40; round++) {
    const things = [new Map(), new Map()]; // key -> whether it is one
    const notes = [createChangeNotes(), createChangeNotes()];
    let at = [];
    const extras = createExtras({
      kinds: things.map((map, n) => ({ all: () => map.keys(), is: (key) => (looked++, map.get(key) ?? false), since: () => notes[n].since(at[n]) })),
      none: () => { at = notes.map((each) => each.version); },
    });
    for (let step = 0; step < 200; step++) {
      const n = below(2);
      const key = `k${below(60)}`;
      if (random() < 0.7) things[n].set(key, random() < 0.02);
      else things[n].delete(key);
      if (random() < 0.99) notes[n].add(key);
      else notes[n].all();
      if (random() < 0.5) continue;
      asks++;
      naive += things[0].size + things[1].size;
      assert.equal(extras.any(), things.some((map) => [...map.values()].includes(true)), `round ${round} step ${step}`);
    }
  }
  assert.ok(looked < naive / 5, `what changed alone looked at: ${looked} of ${naive} in ${asks} asks`);
}

// ---------- 5. a listing copied with turns given ----------
{
  const path = await import("node:path");
  const { createFileRegistry } = await import("../../src/server/file-registry.mjs");
  const { newFolderId } = await import("../../src/core/ids.mjs");
  const { mkdirSync } = await import("node:fs");
  const base = path.join(process.env.GALLERY_DATA_DIR, "copied");
  mkdirSync(base, { recursive: true });
  let turns = 0;
  let then = null;
  const registry = createFileRegistry({ data: base, rootOf: () => base, logger: { warn() {}, info() {} }, pace: { stretch: 0, step: 1, turn: async () => { await tick(); then?.(++turns); } } });
  for (let when = 1; when <= 90; when += 1) {
    const folderId = newFolderId();
    const docs = new ListingMap();
    for (let n = 0; n < 20; n++) docs.set(`n${n}.md`, "markdown");
    turns = 0;
    then = (turn) => {
      if (turn !== when) return;
      docs.delete("n3.md");
      docs.set("n5.md", "web-html");
      docs.set("late.md", "markdown");
    };
    const statOf = async () => ({ size: 1, mtimeMs: 1 });
    await registry.reconcile(folderId, docs, { full: true, statOf });
    const known = () => registry.records(folderId).filter((record) => record.state === "present").map((record) => `${record.relativePath} ${record.format}`).sort();
    if (when === 10) assert.ok(turns > 60, `the listing changed at every one of its turns, the last rounds after it: ${turns}`);
    then = null;
    await registry.reconcile(folderId, docs, { statOf });
    assert.deepEqual(known(), [...docs].map(([relative, format]) => `${relative} ${format}`).sort(), `changed at turn ${when}: what the listing says, by the next batch at the latest`);
  }
  await registry.close();
}

// ---------- 6. a folder's runtime ----------
{
  const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
  const files = {};
  for (let n = 0; n < 300; n++) files[`site/s${n % 20}/p${n}.html`] = `<!doctype html><title>${n}</title><p>words ${n}`;
  files["data/rows.csv"] = "a,b\n1,2\n";
  files["Notes/one.md"] = "# one\n";
  const at = await openFolder({ files });
  const shared = sharedFileRegistry({ data: process.env.GALLERY_DATA_DIR });
  const real = { at: shared.at, records: shared.records };
  let asked = 0;
  shared.at = (...args) => (asked++, real.at.apply(shared, args));
  shared.records = (...args) => (asked += 1000, real.records.apply(shared, args));
  const level = async (dir) => (await at.get(`/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).body;
  try {
    await level("");
    await at.write("site/s1/new.html", "<!doctype html><p>new");
    asked = 0;
    await at.write("site/s1/newer.html", "<!doctype html><p>newer");
    assert.ok(asked < 60, `one .html more: the registry asked of it and what is around it, not of each of the 300 (${asked})`);
    assert.equal((await level("site/s1")).documents.length, 17);

    // One of them opened: found to be a plain page for sure.
    const opened = at.idOf("site/s2/p2.html");
    asked = 0;
    assert.equal((await at.get(`/generated/${opened}.html`)).status, 200);
    await level("site/s2");
    assert.ok(asked < 60, `one .html opened: ${asked}`);

    // What 全部文件 lists more: a format hidden, its folder gone from the column by the answer of the settings.
    assert.equal((await level("")).extras, "no");
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: ["csv"] })).status, 200);
    const root = await level("");
    assert.deepEqual([root.extras, root.folders.map((folder) => folder.path)], ["yes", ["Notes", "site"]]);
    assert.equal((await at.post("/__gallery/folder/settings", { hidden: [] })).status, 200);
    const again = await level("");
    assert.deepEqual([again.extras, again.folders.map((folder) => folder.path)], ["no", ["data", "Notes", "site"]]);
  } finally {
    Object.assign(shared, real);
    await at.close();
  }
}

console.log("Checked the tree's feed: the notes of what changed; a few changes at once, many and the rules in pieces with the tree as it was meanwhile; 5,280 random steps against one made anew, 4,800 more with files that have no record until they are used; the extras; a runtime asking the registry of what changed alone.");

// The column's tree of a local folder, kept by parent (② of the file tree's plan, 0.5.2; docs/folders.md "The tree's index").
//
// Before it, each level of the column (`folder/tree`) copied the folder's whole registry, kept the documents of that level and
// counted every document's folders, depth after depth: a level of ten documents cost as much as the folder's 160,000 records.
// The index keeps what a level asks for by parent, made once from the records and changed as they change: the documents of a
// level, the folders under a folder, how many documents a folder holds at any depth. A level is then only its own rows.
//
// It is pure: no disk, no registry. Its owner (the folder's runtime) hands it the registry's records (`sync`, `rebuild`) and the
// folders Gallery made (made.json's); what each record is shown as, and whether the column lists it, is the owner's word
// (`listed`, `shown`). What it answers is the same as the column's rules of before:
//   - a document is in the level of its listed path's parent (an old Gallery document's listed path is its folder's: `listedPath`);
//   - the folders the column lists are those holding a document it lists (each folder above it) and those Gallery made (each
//     folder down to it): `foldersHolding` of folder-scan.mjs;
//   - a folder's count is the documents it lists below it at any depth, none of those in an attachments' `assets/` folder.
//
// `revision(dir)` counts the changes of the level's members (a document or a folder come, gone, renamed, or shown as another
// format): a count, an icon or a title changing leaves it. `version` counts every change of the index. Each change marks the
// levels whose rows changed (the level of what changed and every level above it, whose counts did) with the version it made:
// `dirsSince(version)` gives them back, which the workbench reads again (`onTree`'s `dirs`), null where the marks were let go.

const parentOfPath = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");

// The folders above `relative` (a listed path: each prefix but the path itself), nearest the root first.
const foldersAbove = (relative) => {
  const out = [];
  for (let at = relative.indexOf("/"); at >= 0; at = relative.indexOf("/", at + 1)) out.push(relative.slice(0, at));
  return out;
};

// How many levels' marks are kept before they are let go (dirsSince then null: the workbench reads every level it has).
const MARKS_KEPT = 20000;

/**
 * The tree's index (see above). `listedPath(path, format)`: the path the column lists a record by (folder-scan.mjs's);
 * `parentOf(relative)`: its folder's ("" the root); `listed(record)`: whether the column lists record `{ id, path, format }`
 * (its format shown, not a migration's left file); `shown(record)`: the format its row shows (an .html its first 8 KB declare a
 * Gallery document shown as one). `observer` (2.1 of the plan, quick open's names: ./folder-names.mjs): told each record the column
 * lists as it comes in (`added(record)`) and goes (`removed(record)`: gone, moved, of a format hidden now), and `cleared()` before a
 * rebuild adds them all again, so that what it keeps of them follows the index change by change, never the whole registry read again.
 */
export function createTreeIndex({ listedPath = (relative) => relative, parentOf = parentOfPath, listed = () => true, shown = (record) => record.format, observer = null } = {}) {
  let byId = new Map(); // record id -> { doc, path, parent, listed, shown, counted, seq (its place among the records) }
  let byParent = new Map(); // level -> Set of the ids of the records there (listed or not)
  let holds = new Map(); // folder -> how many listed documents below it and made folders at or below it (listed while > 0)
  let counts = new Map(); // folder -> how many listed documents below it it counts (none in an assets/ folder)
  let kids = new Map(); // level -> Set of the folders right in it
  let made = new Set();
  const revisions = new Map();
  let version = 0;
  const marks = new Map(); // level -> the version that last changed its rows
  let floor = 0; // marks before it let go
  let marking = 0; // the version the change on its way marks with
  let current = null; // the levels marked by the change on its way
  let quiet = false; // a rebuild's adding: nothing marked, nothing counted as a change

  const mark = (dir) => {
    if (quiet) return;
    for (let at = dir; ; at = parentOf(at)) {
      if (marks.get(at) === marking && current.has(at)) break; // marked with each one above it already
      marks.set(at, marking);
      current.add(at);
      if (at === "") break;
    }
  };
  const bump = (dir) => {
    if (!quiet) revisions.set(dir, (revisions.get(dir) ?? 0) + 1);
  };
  // A level's members changed: its revision, and its rows and those of the levels above it (their counts) marked.
  const touch = (dir) => {
    bump(dir);
    mark(dir);
  };
  const hold = (folder, delta) => {
    const before = holds.get(folder) ?? 0;
    const after = before + delta;
    if (after > 0) holds.set(folder, after);
    else holds.delete(folder);
    if (before > 0 === after > 0) return;
    const parent = parentOf(folder);
    let set = kids.get(parent);
    if (after > 0) {
      if (!set) kids.set(parent, (set = new Set()));
      set.add(folder);
    } else {
      set?.delete(folder);
      if (set && !set.size) kids.delete(parent);
      counts.delete(folder);
      mark(folder); // its own level gone: read again (none there now)
    }
    touch(parent);
  };
  const entryOf = (doc) => {
    const at = listedPath(doc.path, doc.format);
    return { doc, path: at, parent: parentOf(at), listed: Boolean(listed(doc)), shown: shown(doc), counted: !inAssets(at) };
  };
  const view = folderView(() => holds);
  const same = (a, b) => a.path === b.path && a.listed === b.listed && a.shown === b.shown && a.doc.path === b.doc.path && a.doc.format === b.doc.format;
  const add = (entry) => {
    byId.set(entry.doc.id, entry);
    let set = byParent.get(entry.parent);
    if (!set) byParent.set(entry.parent, (set = new Set()));
    set.add(entry.doc.id);
    if (!entry.listed) return;
    observer?.added(entry.doc);
    touch(entry.parent);
    for (const folder of foldersAbove(entry.path)) {
      hold(folder, 1);
      if (entry.counted) counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
  };
  const remove = (entry) => {
    byId.delete(entry.doc.id);
    const set = byParent.get(entry.parent);
    set?.delete(entry.doc.id);
    if (set && !set.size) byParent.delete(entry.parent);
    if (!entry.listed) return;
    observer?.removed(entry.doc);
    touch(entry.parent);
    for (const folder of foldersAbove(entry.path)) {
      if (entry.counted) {
        const left = (counts.get(folder) ?? 0) - 1;
        if (left > 0) counts.set(folder, left);
        else counts.delete(folder);
      }
      hold(folder, -1);
    }
  };
  const addMade = (dir) => {
    made.add(dir);
    for (const folder of [...foldersAbove(dir), dir]) hold(folder, 1);
  };
  const removeMade = (dir) => {
    made.delete(dir);
    for (const folder of [...foldersAbove(dir), dir]) hold(folder, -1);
  };
  const begin = () => {
    marking = version + 1;
    current = new Set();
  };
  const end = () => {
    const dirs = current;
    current = null;
    const changed = dirs.size > 0;
    if (changed) version = marking;
    if (marks.size > MARKS_KEPT) {
      marks.clear();
      floor = version;
    }
    return { dirs, changed };
  };

  return {
    /**
     * The records now (`records`: [{ id, path, format }], the folder store's list) and the folders Gallery made (`madeDirs`) taken
     * in, record by record against what the index had: { dirs (the levels whose rows changed), changed }.
     */
    sync(records, madeDirs = []) {
      begin();
      const seen = new Set();
      let seq = 0;
      for (const doc of records) {
        if (seen.has(doc.id)) continue;
        seen.add(doc.id);
        const next = entryOf(doc);
        next.seq = seq++;
        const before = byId.get(doc.id);
        if (before && same(before, next)) {
          before.doc = doc;
          before.seq = next.seq;
          continue;
        }
        if (before) remove(before);
        add(next);
      }
      if (seen.size !== byId.size) for (const [id, entry] of [...byId]) if (!seen.has(id)) remove(entry);
      const wanted = new Set(madeDirs);
      for (const dir of [...made]) if (!wanted.has(dir)) removeMade(dir);
      for (const dir of wanted) if (!made.has(dir)) addMade(dir);
      return end();
    },
    /**
     * Made again from nothing (what the column lists may have changed for every record: the formats it hides, the hints, a
     * migration's left files folded, a whole read of the folder), then compared with what it had: { dirs, changed } as sync's.
     */
    rebuild(records, madeDirs = []) {
      const old = { byId, holds, counts };
      byId = new Map();
      byParent = new Map();
      holds = new Map();
      counts = new Map();
      kids = new Map();
      made = new Set();
      observer?.cleared();
      quiet = true;
      try {
        let seq = 0;
        for (const doc of records) {
          if (byId.has(doc.id)) continue;
          const entry = entryOf(doc);
          entry.seq = seq++;
          add(entry);
        }
        for (const dir of new Set(madeDirs)) addMade(dir);
      } finally {
        quiet = false;
      }
      begin();
      for (const [id, entry] of byId) {
        const was = old.byId.get(id);
        if (was && same(was, entry)) continue;
        if (was?.listed) touch(was.parent);
        if (entry.listed) touch(entry.parent);
      }
      for (const [id, was] of old.byId) if (!byId.has(id) && was.listed) touch(was.parent);
      for (const folder of holds.keys()) if (!old.holds.has(folder)) touch(parentOf(folder));
      for (const folder of old.holds.keys()) {
        if (holds.has(folder)) continue;
        touch(parentOf(folder));
        mark(folder);
      }
      for (const [folder, count] of counts) if (old.counts.get(folder) !== count) mark(parentOf(folder));
      for (const folder of old.counts.keys()) if (!counts.has(folder)) mark(parentOf(folder));
      return end();
    },
    /**
     * The records the column lists in level `dir` ([{ id, path, format }], in the records' order: what the level sorts by name
     * keeps them so where two names are one); `all`: every record there, listed or not.
     */
    docsIn(dir, { all = false } = {}) {
      const out = [];
      for (const id of byParent.get(dir) ?? []) {
        const entry = byId.get(id);
        if (entry && (all || entry.listed)) out.push(entry);
      }
      return out.sort((a, b) => a.seq - b.seq).map((entry) => entry.doc);
    },
    /** The folders right in level `dir` (their paths). */
    foldersIn: (dir) => [...(kids.get(dir) ?? [])],
    /** How many documents folder `folder` lists below it, at any depth (none in an assets/ folder). */
    count: (folder) => counts.get(folder) ?? 0,
    /** Whether the column lists folder `folder`. */
    has: (folder) => holds.has(folder),
    /** The folders the column lists (a set's has, size and iteration; read only). */
    folders: () => view,
    /** How many times level `dir`'s members changed. */
    revision: (dir) => revisions.get(dir) ?? 0,
    /** How many times the index changed. */
    get version() {
      return version;
    },
    /** The levels whose rows changed after version `since` (a Set), or null where their marks were let go. */
    dirsSince(since) {
      if (since < floor) return null;
      const out = new Set();
      for (const [dir, at] of marks) if (at > since) out.add(dir);
      return out;
    },
    /** How many records it holds (listed or not). */
    get size() {
      return byId.size;
    },
  };
}

const ABSENT = Symbol("absent");
// How many changes a listing notes before it lets them go (changedSince then null: the caller takes everything as changed).
const NOTES_KEPT = 50000;

/**
 * The folder's listing (the runtime's `docs`: relative path -> format id, as the reads found it), a Map that notes what changes in
 * it (② of the file tree's plan: settle compared the whole listing before and after each batch, a JSON of 160,000 paths twice).
 * A set of the same value and a delete of no key change nothing. `version` counts the changes; `changedSince(version)` gives the
 * keys whose value is another now than it was at that version (a key deleted and set again as it was is none), null where the
 * notes were let go; `forget()` lets them go (the one reader, settle, marks its start). `replaceAll(entries)` makes it `entries`,
 * in their order, noting only what differs (a whole read of the folder that found what it held: nothing changed).
 */
export class ListingMap extends Map {
  #notes = [];
  #floor = 0;
  #count = 0;
  #note(key) {
    this.#notes.push([key, super.has(key) ? super.get(key) : ABSENT]);
    this.#count += 1;
    if (this.#notes.length > NOTES_KEPT) this.forget();
  }
  // Made empty (`new ListingMap()`): the Map constructor's entries would be set before the notes are there.
  set(key, value) {
    if (super.has(key) && super.get(key) === value) return this;
    this.#note(key);
    return super.set(key, value);
  }
  delete(key) {
    if (!super.has(key)) return false;
    this.#note(key);
    return super.delete(key);
  }
  clear() {
    for (const key of super.keys()) this.#note(key);
    super.clear();
  }
  /** It made `entries` ([key, value] pairs), in their order. */
  replaceAll(entries) {
    const next = new Map(entries);
    for (const key of super.keys()) if (!next.has(key)) this.#note(key);
    for (const [key, value] of next) if (!super.has(key) || super.get(key) !== value) this.#note(key);
    super.clear();
    for (const [key, value] of next) super.set(key, value);
  }
  get version() {
    return this.#count;
  }
  forget() {
    this.#notes = [];
    this.#floor = this.#count;
  }
  changedSince(since) {
    if (since < this.#floor) return null;
    const first = new Map();
    for (let at = since - this.#floor; at < this.#notes.length; at++) {
      const [key, before] = this.#notes[at];
      if (!first.has(key)) first.set(key, before);
    }
    const out = new Set();
    for (const [key, before] of first) if ((super.has(key) ? super.get(key) : ABSENT) !== before) out.add(key);
    return out;
  }
}

// Whether listed path `relative` is in an attachments' assets/ folder (any part of its folders so named, in any case): the sidebar
// lists none of them, so no folder counts it.
const inAssets = (relative) => {
  const parts = relative.split("/");
  for (let at = 0; at < parts.length - 1; at++) if (parts[at].toLowerCase() === "assets") return true;
  return false;
};

// The read-only view of the folders the column lists (`holdsOf`: the index's map now).
function folderView(holdsOf) {
  return Object.freeze({
    has: (folder) => holdsOf().has(folder),
    get size() {
      return holdsOf().size;
    },
    keys: () => holdsOf().keys(),
    values: () => holdsOf().keys(),
    [Symbol.iterator]: () => holdsOf().keys(),
    forEach(each) {
      for (const folder of holdsOf().keys()) each(folder, folder, this);
    },
  });
}

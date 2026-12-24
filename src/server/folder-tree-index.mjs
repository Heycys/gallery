// The column's tree of a local folder, kept by parent (② of the file tree's plan, 0.5.2; docs/folders.md "The tree's index").
//
// Before it, each level of the column (`folder/tree`) copied the folder's whole registry, kept the documents of that level and
// counted every document's folders, depth after depth: a level of ten documents cost as much as the folder's 160,000 records.
// The index keeps what a level asks for by parent, changed as the records change: the documents of a level, the folders under a
// folder, how many documents a folder holds at any depth. A level is then only its own rows, and a change its own rows and the
// folders above it (0.5.4: before, each change went over every record again).
//
// It is pure: no disk, no registry. Its owner (./folder-tree-feed.mjs, the folder runtime's) says which records changed (`take`) and
// the folders Gallery made (made.json's); what each record is shown as, and whether the column lists it, is the owner's word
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

// How many levels' marks are kept before they are let go (dirsSince then null: the workbench reads every level it has).
const MARKS_KEPT = 20000;

/**
 * The tree's index (see above), empty. `listedPath(path, format)`: the path the column lists a record by (folder-scan.mjs's);
 * `parentOf(relative)`: its folder's ("" the root); `listed(record)`: whether the column lists record `{ id, path, format }`
 * (its format shown, not a migration's left file); `shown(record)`: the format its row shows (an .html its first 8 KB declare a
 * Gallery document shown as one). `observer` (2.1 of the plan, quick open's names: ./folder-names.mjs): told each record the column
 * lists as it comes in (`added(record)`) and goes (`removed(record)`: gone, moved, of a format hidden now), so that what it keeps of
 * them follows the index change by change, never the whole registry read again. `instead(record)`: the id of the row a record that comes
 * takes the place of, or null (a file listed with no record of its own until it is used, 0.5.4: ./folder-light.mjs): gone as this one is
 * there, so that no answer has the file twice, however many are taken in and in whatever order.
 */
export function createTreeIndex({ listedPath = (relative) => relative, parentOf = parentOfPath, listed = () => true, shown = (record) => record.format, observer = null, instead = () => null } = {}) {
  const rows = new Map(); // record id -> { doc, path (its listed one), node (its level's), listed, shown }
  // A folder ("" the root): `up` the one it is in; `ids` the records right in it, listed or not; `kids` the folders right in it that the
  // column lists; `holds` how many listed documents below it and made folders at or below it (listed while > 0); `counts` how many of
  // those documents it counts (none in an assets/ folder: `assets`, whether it is one or in one); `below` how many of the folders kept
  // are right in it. Only those with something of these are kept.
  const root = { path: "", up: null, ids: null, kids: null, holds: 0, counts: 0, below: 0, assets: false };
  const nodes = new Map([["", root]]);
  let held = 0; // how many folders the column lists
  const made = new Set();
  const revisions = new Map();
  let version = 0;
  const marks = new Map(); // level -> the version that last changed its rows
  let floor = 0; // marks before it let go
  let current = null; // the levels marked by the change on its way, with version + 1; null: a quiet one's

  const nodeOf = (dir) => {
    const known = nodes.get(dir);
    if (known) return known;
    const up = nodeOf(parentOf(dir));
    const node = { path: dir, up, ids: null, kids: null, holds: 0, counts: 0, below: 0, assets: up.assets || dir.slice(dir.lastIndexOf("/") + 1).toLowerCase() === "assets" };
    nodes.set(dir, node);
    up.below += 1;
    return node;
  };
  // `node`, and those above it, no longer kept where nothing is left of them.
  const letGo = (node) => {
    for (let at = node; at.up && !at.ids && !at.holds && !at.below; at = at.up) {
      nodes.delete(at.path);
      at.up.below -= 1;
    }
  };
  const mark = (node) => {
    if (!current) return;
    for (let at = node; at && !current.has(at.path); at = at.up) { // (one marked already: each one above it too)
      current.add(at.path);
      marks.set(at.path, version + 1);
    }
  };
  // A level's members changed: its revision, and its rows and those of the levels above it (their counts) marked.
  const touch = (node) => {
    if (!current) return;
    revisions.set(node.path, (revisions.get(node.path) ?? 0) + 1);
    mark(node);
  };
  const hold = (node, by) => {
    const before = node.holds;
    node.holds += by;
    if (before > 0 === node.holds > 0) return;
    const { up } = node;
    if (node.holds > 0) {
      (up.kids ??= new Set()).add(node);
      held += 1;
    } else {
      up.kids.delete(node);
      if (!up.kids.size) up.kids = null;
      held -= 1;
      mark(node); // its own level gone: read again (none there now)
    }
    touch(up);
  };
  // One listed document more or fewer in level `node`: the folders down to it.
  const weigh = (node, by) => {
    for (let at = node; at.up; at = at.up) {
      if (!node.assets) at.counts += by;
      hold(at, by);
    }
  };
  const same = (row, doc, at) => row.path === at && row.listed === Boolean(listed(doc)) && row.shown === shown(doc) && row.doc.path === doc.path && row.doc.format === doc.format;
  // Record `id` as `doc` says (null: none of the folder's any more). What came is there before what went is gone, so that a folder whose
  // one document is another now is no folder gone and come.
  const put = (id, doc) => {
    const was = rows.get(id) ?? null;
    const at = doc ? listedPath(doc.path, doc.format) : null;
    if (was && doc && same(was, doc, at)) {
      was.doc = doc;
      return;
    }
    if (was) {
      was.node.ids.delete(id);
      if (!was.node.ids.size) was.node.ids = null;
      if (was.listed) observer?.removed(was.doc);
    }
    const row = doc ? { doc, path: at, node: nodeOf(parentOf(at)), listed: Boolean(listed(doc)), shown: shown(doc) } : null;
    if (row) {
      rows.set(id, row);
      (row.node.ids ??= new Set()).add(id);
      if (row.listed) observer?.added(doc);
    } else rows.delete(id);
    const before = row && instead(doc);
    if (row?.listed) {
      touch(row.node);
      weigh(row.node, 1);
    }
    if (before && rows.has(before)) put(before, null);
    if (!was) return;
    if (was.listed) {
      if (!row?.listed || row.node !== was.node) touch(was.node);
      weigh(was.node, -1);
    }
    letGo(was.node);
  };
  const putMade = (dir, by) => {
    const node = nodeOf(dir);
    for (let at = node; at.up; at = at.up) hold(at, by);
    letGo(node);
  };
  const view = Object.freeze({
    has: (folder) => (nodes.get(folder)?.holds ?? 0) > 0,
    get size() {
      return held;
    },
    *keys() {
      for (const node of nodes.values()) if (node.holds > 0) yield node.path;
    },
    [Symbol.iterator]: () => view.keys(),
    values: () => view.keys(),
    forEach(each) {
      for (const folder of view.keys()) each(folder, folder, view);
    },
  });

  return {
    /**
     * Records `ids` (each its id) taken in as `docOf(id)` says they are now ({ id, path, format }, or null: gone), and the folders
     * Gallery made (`madeDirs`; null: as they were). `quiet`: the first making, of what nobody read before: no level marked, no version.
     * { dirs (the levels whose rows changed), changed }.
     */
    take(ids, docOf, madeDirs = null, { quiet = false } = {}) {
      current = quiet ? null : new Set();
      const dirs = current ?? new Set();
      try {
        for (const id of ids) put(id, docOf(id));
        if (madeDirs) {
          const wanted = new Set(madeDirs);
          for (const dir of wanted) if (!made.has(dir)) {
            made.add(dir);
            putMade(dir, 1);
          }
          for (const dir of [...made]) if (!wanted.has(dir)) {
            made.delete(dir);
            putMade(dir, -1);
          }
        }
      } finally {
        current = null;
        if (dirs.size) version += 1;
        if (marks.size > MARKS_KEPT) {
          marks.clear();
          floor = version;
        }
      }
      return { dirs, changed: dirs.size > 0 };
    },
    /** Whether record `id` as `doc` says it is now (null: gone) is another than the one it has: what take would change. */
    differs(id, doc) {
      const row = rows.get(id);
      return doc ? !row || !same(row, doc, listedPath(doc.path, doc.format)) : Boolean(row);
    },
    /** The ids of the records it has, listed or not (as they are while they are gone through). */
    ids: () => rows.keys(),
    /**
     * The records the column lists in level `dir` ([{ id, path, format }], by their paths: what the level sorts by name keeps them so
     * where two names are one); `all`: every record there, listed or not.
     */
    docsIn(dir, { all = false } = {}) {
      const out = [];
      for (const id of nodes.get(dir)?.ids ?? []) {
        const row = rows.get(id);
        if (all || row.listed) out.push(row.doc);
      }
      return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.id < b.id ? -1 : 1));
    },
    /** The folders right in level `dir` (their paths). */
    foldersIn: (dir) => [...(nodes.get(dir)?.kids ?? [])].map((node) => node.path),
    /** How many documents folder `folder` lists below it, at any depth (none in an assets/ folder). */
    count: (folder) => nodes.get(folder)?.counts ?? 0,
    /** Whether the column lists folder `folder`. */
    has: view.has,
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
      return rows.size;
    },
    /** How many folders it keeps something of (the tests': none left behind). */
    get kept() {
      return nodes.size;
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
 * notes were let go; `forget()` lets them go (settle marks its start), but those since the version `keep(version, reader)` was last
 * told by each reader that goes on from one look to the next: the FileRegistry's reconcile, which goes over what changed since the
 * listing it last took in, and the runtime's own (what a take looks at again, what the extras go by); none takes another's.
 * `replaceAll(entries, breath)` makes it `entries` (a Map, or [key, value] pairs), in their order, noting only what differs (a whole read
 * of the folder that found what it held: nothing changed): gone over with turns given (`breath`: { due(), taken() }; none: in one go),
 * then made so at once.
 */
export class ListingMap extends Map {
  #notes = [];
  #floor = 0;
  #count = 0;
  #kept = new Map(); // reader -> the version it read last
  #note(key) {
    this.#notes.push([key, super.has(key) ? super.get(key) : ABSENT]);
    this.#count += 1;
    if (this.#notes.length > NOTES_KEPT) {
      this.#kept.clear();
      this.forget();
    }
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
  /** It made `entries` (above). */
  async replaceAll(entries, breath = { due: () => false }) {
    const next = entries instanceof Map ? entries : new Map(entries);
    for (;;) {
      const at = this.#count;
      const differ = [];
      let moved = next.size !== super.size;
      const order = next.keys();
      for (const key of super.keys()) {
        if (breath.due()) await breath.taken();
        if (!next.has(key)) differ.push(key);
        if (!moved && order.next().value !== key) moved = true;
      }
      for (const [key, value] of next) {
        if (breath.due()) await breath.taken();
        if (!super.has(key) || super.get(key) !== value) differ.push(key);
      }
      if (this.#count !== at) continue; // it changed meanwhile: gone over again
      for (const key of differ) this.#note(key);
      if (moved) super.clear();
      for (const [key, value] of moved ? next : differ.map((key) => [key, next.get(key)])) super.set(key, value);
      return;
    }
  }
  get version() {
    return this.#count;
  }
  forget() {
    let from = this.#count;
    for (const version of this.#kept.values()) if (version >= this.#floor && version < from) from = version;
    if (from === this.#floor) return;
    this.#notes = this.#notes.slice(from - this.#floor);
    this.#floor = from;
  }
  /** What changed since `version` is asked for later by `reader`: forget() leaves those notes (until they are too many). */
  keep(version, reader = "registry") {
    this.#kept.set(reader, version);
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

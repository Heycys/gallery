import fs from "node:fs/promises";
import path from "node:path";

// A local folder's own order of the rows of its folders (stage P6;
// docs/folders.md "Dragging"): a document or a folder dragged up or down in the folder it is in changes where its row
// shows, never a file. Kept in Gallery's data folder, <data>/folders/<id>/order.json, never in the user's folder:
//   { "version": 1, "dirs": { "<dir>": { "docs": ["doc-…", …], "folders": ["<name>", …] } } }
// "" the root. A document by its id (a rename or a move by Gallery keeps the id, so a rename keeps its place), a folder by
// its name (a folder renamed or moved: moveDir). What a list does not name comes after what it names, by name as the
// column lists them (2.9: 没排过的文件按名字排在排过的后面); a name the folder no longer has is passed over. Folders stay before
// documents (2.2): each kind has its own list. Read once as the runtime starts, written whole through `write` (the store's:
// the state folder is inside its fence), one change at a time.
// A folder's `after` (tree-place, the user's 2026-12-17 item 37; docs/workbench.md "Where a new file goes"): where 新建 put a new
// document, { "<its id>": "<the id of the one it went below>" | "" (the folder's end) }, nothing else of the folder fixed: its other
// rows by the list or by name as before, the new one moved below that one wherever it shows (its rename by its first title keeps
// it there), "" after all the rest. One whose anchor is no longer in that folder: by the list or by name. Gone when a list of
// that folder is written whole (a drag: the column's order of then, the new one where it showed) and when it moves out.
//   { "<dir>": { "docs": [...], "folders": [...], "after": { "doc-…": "doc-…" | "" } } }

/** Names at most a list keeps (a folder of more rows than that has the rest by name). */
export const ORDER_MOST = 5000;
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const strings = (value) => (Array.isArray(value) ? [...new Set(value.filter((each) => typeof each === "string" && each))].slice(0, ORDER_MOST) : []);
/** A folder's `after` as read: { id: anchor id | "" }, ORDER_MOST at most (the latest kept), none of an id below itself. */
const anchors = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const kept = Object.entries(value).filter(([id, anchor]) => id && typeof anchor === "string" && anchor !== id);
  return Object.fromEntries(kept.slice(-ORDER_MOST));
};
const hasAfter = (own) => Boolean(own?.after && Object.keys(own.after).length);

/**
 * `rows` (in the order they show, each `idOf` its document's id, undefined for a row of no document) with a folder's `after` put in:
 * each anchored row moved right below its anchor (the latest made nearest it, the ones made below a new one after it in turn), those
 * of "" at the end in the order they were made; one whose anchor is not among `rows` (or that goes round) left where it was.
 * One pass over the rows (a folder of thousands of rows and anchors alike).
 */
export function placeAfter(rows, after, idOf) {
  const entries = Object.entries(after ?? {});
  if (!entries.length) return rows;
  const present = new Set(rows.map(idOf).filter((id) => id !== undefined));
  const below = new Map(); // anchor id -> the ids made below it, the latest first
  const last = [];
  const anchored = new Set();
  for (const [id, anchor] of entries) {
    if (!present.has(id)) continue;
    if (anchor === "") { last.push(id); anchored.add(id); continue; }
    if (!present.has(anchor)) continue;
    below.set(anchor, [id, ...(below.get(anchor) ?? [])]);
    anchored.add(id);
  }
  if (!anchored.size) return rows;
  const byId = new Map(rows.map((row) => [idOf(row), row]));
  const out = [];
  const put = new Set();
  const emit = (row) => {
    out.push(row);
    const id = idOf(row);
    if (id === undefined) return;
    put.add(id);
    for (const next of below.get(id) ?? []) if (!put.has(next)) emit(byId.get(next));
  };
  for (const row of rows) if (!anchored.has(idOf(row))) emit(row);
  for (const id of last) if (!put.has(id)) emit(byId.get(id));
  // What goes round (one below another below it: never made so, a hand-written file): where it was, after the rest.
  for (const row of rows) { const id = idOf(row); if (id !== undefined && !put.has(id)) { put.add(id); out.push(row); } }
  return out;
}

/** The order of the folder whose state folder is `state`; `write(file, text)` the store's. */
export function createFolderOrder({ state, write }) {
  const file = path.join(state, "order.json");
  let dirs = new Map(); // dir -> { docs: [ids], folders: [names] }
  let queue = Promise.resolve();

  /** Read order.json (none, or one that does not read: no order). */
  async function load() {
    dirs = new Map();
    try {
      const stored = JSON.parse(await fs.readFile(file, "utf8"));
      for (const [dir, own] of Object.entries(stored?.dirs ?? {})) {
        const docs = strings(own?.docs);
        const folders = strings(own?.folders);
        const after = anchors(own?.after);
        if (docs.length || folders.length || Object.keys(after).length) dirs.set(dir, { docs, folders, after });
      }
    } catch {}
  }

  const save = () => {
    const run = queue.then(async () => {
      const sorted = Object.fromEntries([...dirs].filter(([, own]) => own.docs.length || own.folders.length || hasAfter(own)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([dir, own]) => [dir, { docs: own.docs, folders: own.folders, ...(hasAfter(own) ? { after: own.after } : {}) }]));
      await fs.mkdir(state, { recursive: true });
      await write(file, `${JSON.stringify({ version: 1, dirs: sorted }, null, 2)}\n`);
    });
    queue = run.catch(() => {});
    return run;
  };

  /** Folder `dir`'s lists ({ docs: [], folders: [] } for none; its `after` too where it has one). */
  const of = (dir) => {
    const own = dirs.get(dir);
    return { docs: [...(own?.docs ?? [])], folders: [...(own?.folders ?? [])], ...(hasAfter(own) ? { after: { ...own.after } } : {}) };
  };

  /**
   * Folder `dir`'s level as the column lists it (`level`: { folders: [{ name }], documents: [{ id }] }, each by name already)
   * in the reader's order: what a list names first, in its order, then the rest as they were.
   */
  function sort(dir, level) {
    const own = dirs.get(dir);
    if (!own) return level;
    const by = (list, keyOf) => {
      const at = new Map(list.map((key, index) => [key, index]));
      return (a, b) => (at.get(keyOf(a)) ?? Infinity) - (at.get(keyOf(b)) ?? Infinity);
    };
    // Array.prototype.sort is stable: the rows a list does not name keep the order by name they came in. Then 新建's (`after`).
    const documents = own.docs.length ? [...level.documents].sort(by(own.docs, (doc) => doc.id)) : level.documents;
    return {
      ...level,
      folders: own.folders.length ? [...level.folders].sort(by(own.folders, (folder) => folder.name)) : level.folders,
      documents: placeAfter(documents, own.after, (doc) => doc.id),
    };
  }

  /** Folder `dir`'s rows as 全部文件 lists them (by the disk's names; the lists not read there) with 新建's `after` put in. */
  const placed = (dir, rows, idOf) => placeAfter(rows, dirs.get(dir)?.after, idOf);

  /**
   * A document 新建 made in folder `dir` (`docId`), put right below `anchor` (a document's id) or at the folder's end (""): its
   * `after` (no list written), those of documents `present` no longer has (the ids folder `dir` lists now) taken away. Written.
   */
  function anchor(dir, docId, anchor, present = null) {
    const own = of(dir);
    const after = Object.fromEntries(Object.entries(own.after ?? {}).filter(([id]) => id !== docId && (!present || present.has(id))));
    after[docId] = anchor === docId ? "" : anchor;
    own.after = anchors(after);
    dirs.set(dir, own);
    return save();
  }

  /** In folder `dir`, document `toId` taking the place of `fromId` (a conversion and its undo): in its list and its `after`. */
  function swapId(dir, fromId, toId) {
    const own = dirs.get(dir);
    if (!own) return Promise.resolve();
    let changed = false;
    if (own.docs.includes(fromId)) { own.docs = own.docs.map((each) => (each === fromId ? toId : each)); changed = true; }
    if (hasAfter(own) && Object.entries(own.after).some(([id, anchor]) => id === fromId || anchor === fromId)) {
      own.after = Object.fromEntries(Object.entries(own.after).map(([id, anchor]) => [id === fromId ? toId : id, anchor === fromId ? toId : anchor]));
      changed = true;
    }
    return changed ? save() : Promise.resolve();
  }

  /**
   * Folder `dir`'s lists set (`docs`: ids, `folders`: names; a kind left out kept as it was), written. A list of its documents
   * written whole (a drag's: the column's order of then) takes 新建's `after` of that folder away: the new ones are in it where they showed.
   */
  function set(dir, { docs = undefined, folders = undefined }) {
    const own = of(dir);
    if (docs !== undefined) { own.docs = strings(docs); delete own.after; }
    if (folders !== undefined) own.folders = strings(folders);
    dirs.set(dir, own);
    return save();
  }

  /** The folders with lists at `dir` or under it. */
  const under = (dir) => [...dirs.keys()].filter((key) => dir !== "" && (key === dir || key.startsWith(`${dir}/`)));
  /** What the folders `list` hold now, to put back as it was (restore): { dir: lists or null }. */
  const snapshot = (list) => Object.fromEntries([...new Set(list)].map((dir) => [dir, dirs.has(dir) ? of(dir) : null]));
  /** The folders of `taken` (snapshot's) as they were then, written. */
  function restore(taken) {
    for (const [dir, own] of Object.entries(taken)) {
      if (own) dirs.set(dir, { docs: [...own.docs], folders: [...own.folders], ...(hasAfter(own) ? { after: { ...own.after } } : {}) });
      else dirs.delete(dir);
    }
    return save();
  }

  /**
   * The order following a move (or a rename): `docs` [{ docId, from, to }] the documents moved (one whose folder changed taken
   * out of its old folder's list; its id stays its own), `dir` { from, to } a folder moved or renamed (its own lists and those of
   * the folders under it under their new paths; its name in its folder's list renamed where it stays, taken out where it
   * leaves), `place` { dir, docs?, folders? } where the reader dropped it (the lists of the folder it came to). Written when
   * anything changed.
   */
  function moved({ docs = [], dir = null, place = null } = {}) {
    let changed = false;
    for (const { docId, from, to } of docs) {
      if (parentOf(from) === parentOf(to)) continue;
      const own = dirs.get(parentOf(from));
      if (own && hasAfter(own) && docId in own.after) { delete own.after[docId]; changed = true; }
      if (!own?.docs.includes(docId)) continue;
      own.docs = own.docs.filter((each) => each !== docId);
      changed = true;
    }
    if (dir && dir.from !== dir.to) {
      const next = new Map();
      for (const [key, own] of dirs) {
        if (key === dir.from || key.startsWith(`${dir.from}/`)) {
          next.set(`${dir.to}${key.slice(dir.from.length)}`, own);
          changed = true;
        } else next.set(key, own);
      }
      dirs = next;
      const parent = dirs.get(parentOf(dir.from));
      const name = nameOf(dir.from);
      if (parent?.folders.includes(name)) {
        parent.folders = parentOf(dir.from) === parentOf(dir.to) ? parent.folders.map((each) => (each === name ? nameOf(dir.to) : each)) : parent.folders.filter((each) => each !== name);
        changed = true;
      }
    }
    if (place) {
      const own = of(place.dir);
      if (place.docs !== undefined) { own.docs = strings(place.docs); delete own.after; }
      if (place.folders !== undefined) own.folders = strings(place.folders);
      dirs.set(place.dir, own);
      changed = true;
    }
    return changed ? save() : Promise.resolve();
  }

  return { file, load, of, sort, placed, anchor, swapId, set, under, snapshot, restore, moved };
}

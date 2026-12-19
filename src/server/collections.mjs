import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { isFileId, isFolderId } from "../core/ids.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { globalPlaces } from "../shared/gallery-paths.mjs";
import { withOutlineLock } from "../shared/outline.mjs";

// The sidebar's custom collections (合集; stage 3b;
// docs/folders.md "Collections"): an arrangement of the user's own of references to files of any added folder, kept apart from the
// folders' trees. A collection holds no file: a document's reference names its file by its file id (the FileRegistry's, the one
// key: ./file-registry.mjs), its Native ID, last path and name only hints to find it again. A collection may hold collections
// (子合集, the user's word of 2026-12-13: 合集本来就是可以变成子合集的, 不然又多了一个什么分组概念; the groups, 分组, of before are
// read as sub-collections): one is a collection as a top-level one is, its title, its 默认新建位置 and its items its own. A
// reference may hold items of its own too (a reference under a reference). One file once in a collection (adding it again finds
// the one there: only a drag moves it), as often as it likes across collections, a sub-collection one of them.
//
// Kept in the data folder's workbench.json (the sidebar's, beside its columns and head: src/shared/outline.mjs writes keep this
// key), under `collections`, written under the outline's lock (workbench.lock beside it) as the rest of the file is:
//
//   { version: 1, list: [ { id: "c-<10 hex>", title, home?: { folder: <folder id>, dir, name? }, items: [item, …] } ] }
//   item: { file: <file id>, hint?: { native?, folder?, path?, name? }, children?: [item, …] }   a document's reference
//       | { collection: "c-<10 hex>", title, home?, children?: [item, …] }                       a sub-collection, its items
//                                                                                                  its children
//
// A group of before 2026-12-13 ({ group: "g-<8 hex>", title, children? }) is read as a sub-collection of its id, what it held its
// items (written back so). `home` is the collection's 默认新建位置 (where its ＋ makes a new file: a registered folder's id, bare,
// and a folder in it, "" its root), absent until the user ticks 记住. The migration of stage 4a writes an old workspace's nested
// pages as collections in this shape (collectionsOf reads it, changeCollections writes it). What is read that does not hold to
// the shape is left out (an item of no file id, a second reference to one file in a collection: its children kept in its place),
// never a reason to drop the rest.

export const COLLECTIONS_VERSION = 1;
/** At most this many collections (of the top level), items in one (sub-collections and theirs among them), and levels of items. */
export const COLLECTIONS_AT_MOST = 200;
export const ITEMS_AT_MOST = 5000;
export const DEPTH_AT_MOST = 12;
const TITLE_AT_MOST = 200;

const COLLECTION_ID = /^c-[0-9a-f]{10}$/;
// A group's id (分组, until 2026-12-13): the id of the sub-collection it is read as.
const GROUP_ID = /^g-[0-9a-f]{8}$/;

/** A collection's id: c- and ten hex digits, or the g- and eight of a group read as one. */
export const isCollectionId = (value) => typeof value === "string" && (COLLECTION_ID.test(value) || GROUP_ID.test(value));
/** An item's key in its collection: a reference's file id, a sub-collection's id. */
export const itemKey = (item) => item.file ?? item.collection;
/** Whether item `item` is a sub-collection (its children its own items). */
export const isSubCollection = (item) => typeof item?.collection === "string";
export const newCollectionId = () => `c-${randomBytes(5).toString("hex")}`;

/** A title as kept: a string, trimmed, no line breaks, at most TITLE_AT_MOST characters; "" when none. */
export const titleOf = (value) => (typeof value === "string" ? value.replace(/[\r\n\t]+/g, " ").trim().slice(0, TITLE_AT_MOST) : "");

const hintOf = (value) => {
  if (!value || typeof value !== "object") return null;
  const hint = {};
  if (typeof value.native === "string" && value.native.length <= 200) hint.native = value.native;
  if (isFolderId(value.folder)) hint.folder = value.folder;
  if (typeof value.path === "string" && value.path.length <= 4096) hint.path = value.path;
  if (typeof value.name === "string" && value.name.length <= 1024) hint.name = value.name;
  return Object.keys(hint).length ? hint : null;
};

/** A collection's `home` as kept ({ folder, dir, name? }: `name` its folder's name when it was set, to say which it was once it is gone), or null. */
export const homeOf = (value) => {
  if (!value || typeof value !== "object" || !isFolderId(value.folder)) return null;
  const dir = typeof value.dir === "string" ? value.dir.split(/[\\/]+/).filter(Boolean).join("/") : "";
  if (dir.split("/").some((part) => part === ".." || part === ".")) return null;
  const name = typeof value.name === "string" ? value.name.slice(0, 300) : "";
  return { folder: value.folder, dir, ...(name ? { name } : {}) };
};

/**
 * The collections as `value` (workbench.json's `collections`) holds them, in the shape above: what does not hold to it left out,
 * a file once a collection (each sub-collection its own), a group read as a sub-collection, an id once in all of them, the limits
 * kept. Never throws.
 */
export function collectionsOf(value) {
  const list = [];
  const ids = new Set();
  for (const raw of Array.isArray(value?.list) ? value.list : []) {
    if (list.length >= COLLECTIONS_AT_MOST) break;
    if (!raw || typeof raw !== "object" || !isCollectionId(raw.id) || ids.has(raw.id)) continue;
    ids.add(raw.id);
    let count = 0;
    // `seen`: the files of the collection these items are in (a sub-collection's items begin a set of their own).
    const itemsOf = (items, depth, seen) => {
      const out = [];
      for (const item of Array.isArray(items) ? items : []) {
        if (!item || typeof item !== "object" || count >= ITEMS_AT_MOST) continue;
        const sub = isCollectionId(item.collection) ? item.collection : GROUP_ID.test(item.group ?? "") ? item.group : null;
        if (sub !== null && !ids.has(sub)) {
          ids.add(sub);
          count++;
          const children = depth + 1 < DEPTH_AT_MOST ? itemsOf(item.children, depth + 1, new Set()) : [];
          const home = homeOf(item.home);
          out.push({ collection: sub, title: titleOf(item.title), ...(home ? { home } : {}), ...(children.length ? { children } : {}) });
          continue;
        }
        const children = depth + 1 < DEPTH_AT_MOST ? itemsOf(item.children, depth + 1, seen) : [];
        if (sub === null && isFileId(item.file)) {
          // A second reference to the file: its children stay where it was.
          if (seen.has(item.file)) { out.push(...children); continue; }
          seen.add(item.file);
          count++;
          const hint = hintOf(item.hint);
          out.push({ file: item.file, ...(hint ? { hint } : {}), ...(children.length ? { children } : {}) });
        } else out.push(...children);
      }
      return out;
    };
    const home = homeOf(raw.home);
    list.push({ id: raw.id, title: titleOf(raw.title), ...(home ? { home } : {}), items: itemsOf(raw.items, 0, new Set()) });
  }
  return { version: COLLECTIONS_VERSION, list };
}

// ---------- an item in a collection's tree ----------

/** The items collection `node` holds itself: a top-level one's `items`, a sub-collection's `children` (made where it has none). */
const ownList = (node) => (Array.isArray(node.items) ? node.items : (node.children ??= []));

/**
 * Where item `key` is in `items`, the items of one collection (any level of it, not into a sub-collection it holds, whose items
 * are its own): { list (the array that holds it), index, item, parent (its parent item, or null) }, or null.
 */
export function findItem(items, key, parent = null) {
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (itemKey(item) === key) return { list: items, index, item, parent };
    if (isSubCollection(item) || !item.children) continue;
    const below = findItem(item.children, key, item);
    if (below) return below;
  }
  return null;
}

/** Every item of `items`, each level, in order, sub-collections' items among them. */
export function* allItems(items) {
  for (const item of items) {
    yield item;
    if (item.children) yield* allItems(item.children);
  }
}

/** The items of one collection, each level, in order: a sub-collection it holds among them, not what that one holds. */
function* ownItems(items) {
  for (const item of items) {
    yield item;
    if (!isSubCollection(item) && item.children) yield* ownItems(item.children);
  }
}

/** The file ids collection `collection` references (its sub-collections' too). */
export const filesIn = (collection) => [...allItems(collection.items)].filter((item) => item.file).map((item) => item.file);

/**
 * Collection `id` among `value`'s (of the top level or a sub-collection at any depth): { node (it), top (the top-level one it is
 * in, itself for one), parent (the collection it sits in: null for a top-level one) }, or null.
 */
export function findCollection(value, id) {
  const inside = (items, top, parent) => {
    for (const item of ownItems(items)) {
      if (!isSubCollection(item)) continue;
      if (item.collection === id) return { node: item, top, parent };
      const below = inside(item.children ?? [], top, item);
      if (below) return below;
    }
    return null;
  };
  for (const top of value.list) {
    if (top.id === id) return { node: top, top, parent: null };
    const below = inside(top.items, top, top);
    if (below) return below;
  }
  return null;
}

const depthOf = (item) => 1 + Math.max(0, ...(item.children ?? []).map(depthOf));
/** How deep item `target` sits in `items` (1 at the top; sub-collections' levels counted), 0 where it is not there. */
const levelOf = (items, target, level = 1) => {
  for (const item of items) {
    if (item === target) return level;
    const below = item.children ? levelOf(item.children, target, level + 1) : 0;
    if (below) return below;
  }
  return 0;
};

/**
 * Item `node` put into collection `scope` (of top-level collection `top`, `scope` itself by default) at `pos` of item `ref`
 * (null: its own top level): "before" or "after" it in its list, "inside" (its last child) or "inside-start" (its first), or at
 * the top level's "start" or "end" (the default). Throws code PLACE where `ref` is not among its items, is a sub-collection
 * `pos` puts it inside of, or where the item would sit deeper than DEPTH_AT_MOST.
 */
export function placeItem(scope, node, ref = null, pos = "end", top = scope) {
  const refuse = (message) => { throw Object.assign(new Error(message), { code: "PLACE" }); };
  const list = ownList(scope);
  const base = scope === top ? 0 : levelOf(top.items, scope);
  if (ref === null || ref === undefined || ref === "") {
    if (base + depthOf(node) > DEPTH_AT_MOST) refuse("too deep");
    if (pos === "start") list.unshift(node);
    else list.push(node);
    return;
  }
  const at = findItem(list, ref);
  if (!at) refuse(`no item ${ref}`);
  const level = levelOf(top.items, at.item);
  if (pos === "before" || pos === "after") {
    if (level - 1 + depthOf(node) > DEPTH_AT_MOST) refuse("too deep");
    at.list.splice(at.index + (pos === "after" ? 1 : 0), 0, node);
    return;
  }
  if (pos !== "inside" && pos !== "inside-start") refuse(`no place ${pos}`);
  // Into a sub-collection: its own items, named by its id (its files once there: applyCollectionOp's `to`, `id`), never so.
  if (isSubCollection(at.item)) refuse("inside a collection");
  if (level + depthOf(node) > DEPTH_AT_MOST) refuse("too deep");
  at.item.children ??= [];
  if (pos === "inside-start") at.item.children.unshift(node);
  else at.item.children.push(node);
}

/** Item `key` taken out of collection `scope` with what it holds; its children moved up into its place instead with `lift`. Resolves to it, or null. */
export function takeItem(scope, key, { lift = false } = {}) {
  const at = findItem(ownList(scope), key);
  if (!at) return null;
  at.list.splice(at.index, 1, ...(lift ? at.item.children ?? [] : []));
  return at.item;
}

// ---------- the file ----------

const readDocument = (file) => {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

/** The file collections are kept in: workbench.json of the data folder (GALLERY_DATA_DIR in the tests), or of `data`. */
export const collectionsFile = (data = null) => (data ? path.join(data, "workbench.json") : globalPlaces().workbench);

/** The collections as the file holds them now (read alone, never written). */
export function readCollections({ data = null } = {}) {
  return collectionsOf(readDocument(collectionsFile(data))?.collections);
}

/**
 * Collections changed under the outline's lock (workbench.lock, as every write of workbench.json): `change(value)` gets them as
 * read ({ version, list }, its own copy) and changes them in place; what it returns is resolved to (an answer of { unchanged:
 * true } writes nothing). The file's other keys stay as they are. A change that throws writes nothing.
 */
export function changeCollections(change, { data = null } = {}) {
  const file = collectionsFile(data);
  return withOutlineLock(async () => {
    const document = readDocument(file) ?? {};
    const value = collectionsOf(document.collections);
    const result = await change(value);
    if (result?.unchanged) return result;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeAtomic(file, `${JSON.stringify({ ...document, collections: collectionsOf(value) }, null, 2)}\n`);
    return result;
  });
}

// ---------- what the sidebar is told ----------

/**
 * The collections as the sidebar shows them: each reference with where its file is now (`files`: the FileRegistry; `folderOf(id)`
 * a registered folder's entry or null; `there(id)` whether its root is there). A reference follows its file by its file id (a
 * merge of records too: resolve); one whose file is not in an added folder now (not there, in the bin, its folder removed or not
 * there) is `missing` with what was last known of it. Each reference: { kind: "doc", key, file (the id it goes by now), folder
 * (fp-…), path, name, format, missing?, why? ("gone" | "trashed" | "folder" | "away"), children }; a sub-collection: { kind:
 * "coll", key (its id), id, title, home?, count, children (its items) }. A collection's `count`: the files it references, its
 * sub-collections' among them, each once.
 */
export function resolvedCollections(value, { files, folderOf, there }) {
  const project = (folderId) => (folderId ? `fp-${folderId}` : null);
  const nameOf = (relative) => String(relative ?? "").split(/[\\/]/).pop() ?? "";
  const homeShown = (home) => (home ? { home: { folder: project(home.folder), dir: home.dir, name: home.name ?? null } } : {});
  const countOf = (items) => new Set([...allItems(items)].filter((item) => item.file).map((item) => files.resolve(item.file) ?? item.file)).size;
  const resolve = (item) => {
    const children = (item.children ?? []).map(resolve);
    if (isSubCollection(item)) return { kind: "coll", key: item.collection, id: item.collection, title: item.title, ...homeShown(item.home), count: countOf(item.children ?? []), children };
    const id = files.resolve(item.file) ?? item.file;
    const record = files.get(id);
    const hint = item.hint ?? {};
    const base = { kind: "doc", key: item.file, file: id, children };
    // (A Native ID in the hint is a Gallery document's: named without .html as a record's would be, below.)
    if (!record) return { ...base, missing: true, why: "gone", folder: project(hint.folder), path: hint.path ?? null, name: hint.name ?? nameOf(hint.path), ...(hint.native ? { native: hint.native, format: "gallery-html" } : {}) };
    // A loose file (opened by itself: its path absolute, its project fp-<file id>).
    const folder = record.folderId ? project(record.folderId) : `fp-${record.fileId}`;
    // An .html with a Native ID is a Gallery document though no read told it yet (the format is told lazily: 2a): named so (its
    // name without .html) also while it shows missing; a present one's format is its folder runtime's (collectionsNow's facts).
    const told = record.format === "web-html" && (record.nativeId ?? record.evidence?.nativeId) ? "gallery-html" : record.format ?? null;
    const facts = { folder, path: record.relativePath, name: nameOf(record.relativePath), format: told };
    if (record.state !== "present" || record.trashed) return { ...base, ...facts, missing: true, why: record.trashed || record.recycled ? "trashed" : "gone" };
    if (record.folderId && !folderOf(record.folderId)) return { ...base, ...facts, missing: true, why: "folder" };
    if (record.folderId && !there(record.folderId)) return { ...base, ...facts, missing: true, why: "away" };
    return { ...base, ...facts, entry: `~${folder}/${record.fileId}` };
  };
  return value.list.map((collection) => ({ id: collection.id, title: collection.title, ...homeShown(collection.home), count: countOf(collection.items), items: collection.items.map(resolve) }));
}

/** The hint kept with a reference to file `fileId` as the registry knows it now (Native ID, folder, path, name), or null. */
export function hintFor(files, fileId) {
  const record = files.get(fileId);
  if (!record) return null;
  return hintOf({ native: record.nativeId ?? record.evidence?.nativeId ?? undefined, folder: record.folderId ?? undefined, path: record.relativePath, name: String(record.relativePath ?? "").split(/[\\/]/).pop() });
}

/** The collections (of the top level) that reference file `fileId` (or any of `ids`): [{ id, title, count }] (count: how many of them it holds). */
export function collectionsNaming(ids, { data = null } = {}) {
  const wanted = new Set(Array.isArray(ids) ? ids : [ids]);
  const out = [];
  for (const collection of readCollections({ data }).list) {
    const count = filesIn(collection).filter((file) => wanted.has(file)).length;
    if (count) out.push({ id: collection.id, title: collection.title, count });
  }
  return out;
}

// ---------- what the sidebar changes ----------

const refusal = (code, message) => Object.assign(new Error(message), { code });
const POSITIONS = new Set(["before", "after", "inside", "inside-start", "start", "end"]);

/**
 * One change the sidebar asks for (`body.op`), made to collections `value` (in place, under changeCollections' lock), the files
 * it names checked by `files` (the FileRegistry) and `addable(record)` (a document of an added folder, not an old layout's).
 * `id` names a collection of the top level or a sub-collection alike, and `ref` an item of that collection's own (not of a
 * sub-collection it holds). Resolves to its answer ({ unchanged: true } where nothing changed); throws code BODY (a request not
 * in the shape), MISSING (no such collection or item), FILE (a file it cannot take), PLACE (no such place), FULL (a limit reached).
 *
 *   create  { title, file?, parent?, ref?, pos? }  a new collection (at the end of the top level), file's reference in it; with
 *                                                `parent`, a sub-collection of that one (`pos` of item `ref`)  -> { id }
 *   rename  { id, title }                 its title
 *   order   { id, index }                 moved to place `index` among the collections of the top level (a sub-collection
 *                                         lifted out there, a collection of its own with what it holds)
 *   nest    { id, to, ref?, pos? }        a collection of the top level put into collection `to` (`pos` of item `ref`), a
 *                                         sub-collection of it with what it holds (never into itself)
 *   delete  { id }                        taken out, its files as they are: a top-level one -> { removed, index } (restore's);
 *                                         a sub-collection with what it holds -> { before } (its top-level one as it was);
 *                                         each with `gone`, the ids of the collections taken out
 *   restore { collection, index }         one put back as it was (delete's, or an item's undo): the one of its id replaced
 *   add     { id, file, ref?, pos? }      file's reference put in (`pos` of item `ref`; the top's end) -> { added } | { already: key }
 *   move    { id, item, to?, ref?, pos? } an item (a reference or a sub-collection) moved, with what it holds, within collection
 *                                         `id` or into collection `to` (never into itself; a file `to` holds not taken twice)
 *   remove  { id, item }                  a reference taken out (移出合集), what it held moved up into its place -> { before } (restore's)
 *   home    { id, home: { folder, dir, name } | null }   its 默认新建位置 (folder: a folder id, bare or fp-)
 *   repoint { id, item, to }              a reference of a file that is not there pointed at file `to` instead (one it holds
 *                                         already: this one taken out)                              -> { before }
 */
export function applyCollectionOp(value, body, { files, addable = () => true }) {
  const op = body?.op;
  const collection = (id = body.id) => {
    const found = typeof id === "string" ? findCollection(value, id) : null;
    if (!found) throw refusal("MISSING", "找不到这个合集");
    return found;
  };
  const position = () => {
    const pos = body.pos ?? "end";
    if (!POSITIONS.has(pos)) throw refusal("BODY", "请求格式不对");
    const ref = body.ref ?? null;
    if (ref !== null && typeof ref !== "string") throw refusal("BODY", "请求格式不对");
    return { ref, pos: ref === null && pos !== "start" ? "end" : pos };
  };
  const fileOf = (id) => {
    const resolved = typeof id === "string" ? files.resolve(id) : null;
    const record = resolved ? files.get(resolved) : null;
    if (!record || record.state !== "present" || record.trashed || !addable(record)) throw refusal("FILE", "这份文档不能放进合集");
    return record;
  };
  const same = (file) => files.resolve(file) ?? file;
  // The references collection `node` holds itself (not those of a sub-collection it holds), by the file id each goes by now.
  const filesOwn = (node) => new Set([...ownItems(ownList(node))].filter((item) => item.file).map((item) => same(item.file)));
  const counted = (top) => [...allItems(top.items)].length;
  const reference = (record) => { const hint = hintFor(files, record.fileId); return { file: record.fileId, ...(hint ? { hint } : {}) }; };
  const snapshot = (collection) => JSON.parse(JSON.stringify(collection));
  const index = () => {
    if (!Number.isInteger(body.index)) throw refusal("BODY", "请求格式不对");
    return body.index;
  };
  switch (op) {
    case "create": {
      const title = titleOf(body.title);
      if (body.parent === undefined || body.parent === null) {
        if (value.list.length >= COLLECTIONS_AT_MOST) throw refusal("FULL", "合集太多了");
        const made = { id: newCollectionId(), title, items: [] };
        if (body.file !== undefined) made.items.push(reference(fileOf(body.file)));
        value.list.push(made);
        return { id: made.id };
      }
      const { node: parent, top } = collection(body.parent);
      if (counted(top) >= ITEMS_AT_MOST) throw refusal("FULL", "这个合集放不下更多了");
      const made = { collection: newCollectionId(), title };
      if (body.file !== undefined) made.children = [reference(fileOf(body.file))];
      const { ref, pos } = position();
      placeItem(parent, made, ref, pos, top);
      return { id: made.collection };
    }
    case "rename": {
      const { node } = collection();
      const title = titleOf(body.title);
      if (!title) throw refusal("BODY", "合集要有名字");
      if (node.title === title) return { unchanged: true };
      node.title = title;
      return {};
    }
    case "order": {
      const found = collection();
      const at = index();
      if (!found.parent) {
        const to = Math.max(0, Math.min(at, value.list.length - 1));
        const from = value.list.indexOf(found.node);
        if (from === to) return { unchanged: true };
        value.list.splice(from, 1);
        value.list.splice(to, 0, found.node);
        return {};
      }
      // A sub-collection lifted out to the top level: a collection of its own, what it holds its items.
      if (value.list.length >= COLLECTIONS_AT_MOST) throw refusal("FULL", "合集太多了");
      takeItem(found.parent, found.node.collection);
      const { collection: id, children = [], ...rest } = found.node;
      value.list.splice(Math.max(0, Math.min(at, value.list.length)), 0, { id, ...rest, items: children });
      return {};
    }
    case "nest": {
      const found = collection();
      if (found.parent) throw refusal("BODY", "请求格式不对");
      const target = collection(body.to);
      if (target.top === found.node) throw refusal("PLACE", "不能放进它自己里面");
      if (counted(target.top) + counted(found.node) + 1 > ITEMS_AT_MOST) throw refusal("FULL", "这个合集放不下更多了");
      const { ref, pos } = position();
      const { id, items, ...rest } = found.node;
      const sub = { collection: id, ...rest, ...(items.length ? { children: items } : {}) };
      const from = value.list.indexOf(found.node);
      value.list.splice(from, 1);
      try {
        placeItem(target.node, sub, ref, pos, target.top);
      } catch (error) {
        value.list.splice(from, 0, found.node);
        throw error;
      }
      return {};
    }
    case "delete": {
      const found = collection();
      // `gone`: the ids of the collections taken out (its sub-collections' too), so that a folder one of them showed gets its column back.
      const gone = [body.id, ...[...allItems(ownList(found.node))].filter(isSubCollection).map((item) => item.collection)];
      if (!found.parent) {
        const at = value.list.indexOf(found.node);
        value.list.splice(at, 1);
        return { removed: snapshot(found.node), index: at, gone };
      }
      const before = snapshot(found.top);
      takeItem(found.parent, found.node.collection);
      return { before, gone };
    }
    case "restore": {
      const [kept] = collectionsOf({ list: [body.collection] }).list;
      if (!kept) throw refusal("BODY", "请求格式不对");
      const at = value.list.findIndex((each) => each.id === kept.id);
      if (at >= 0) value.list.splice(at, 1, kept);
      else {
        if (value.list.length >= COLLECTIONS_AT_MOST) throw refusal("FULL", "合集太多了");
        // Its sub-collections taken out of where they stand since (a lifted one, say), so that an id stays once.
        for (const item of allItems(kept.items)) if (isSubCollection(item)) {
          const there = findCollection(value, item.collection);
          if (there && !there.parent) value.list.splice(value.list.indexOf(there.node), 1);
          else if (there) takeItem(there.parent, item.collection);
        }
        value.list.splice(Number.isInteger(body.index) ? Math.max(0, Math.min(body.index, value.list.length)) : value.list.length, 0, kept);
      }
      return {};
    }
    case "add": {
      const { node, top } = collection();
      const record = fileOf(body.file);
      // Once a collection: the one there is found (only a drag moves it). A reference by an id merged since counts as the file's.
      const there = [...ownItems(ownList(node))].find((item) => item.file && same(item.file) === record.fileId);
      if (there) return { unchanged: true, already: there.file };
      if (counted(top) >= ITEMS_AT_MOST) throw refusal("FULL", "这个合集放不下更多了");
      const { ref, pos } = position();
      placeItem(node, reference(record), ref, pos, top);
      return { added: record.fileId };
    }
    case "move": {
      const from = collection();
      const target = body.to === undefined || body.to === null ? from : collection(body.to);
      const { ref, pos } = position();
      if (typeof body.item !== "string") throw refusal("BODY", "请求格式不对");
      const at = findItem(ownList(from.node), body.item);
      if (!at) throw refusal("MISSING", "合集里没有这一项");
      const moving = at.item;
      const across = target.node !== from.node;
      if (!across && (ref === body.item || (ref && !isSubCollection(moving) && findItem(moving.children ?? [], ref)))) throw refusal("PLACE", "不能放进它自己里面");
      if (isSubCollection(moving) && (target.node === moving || [...allItems(moving.children ?? [])].includes(target.node))) throw refusal("PLACE", "不能放进它自己里面");
      if (across) {
        // Into another collection: none of the references it carries (its own, not a sub-collection's) there already.
        const have = filesOwn(target.node);
        if ([...ownItems([moving])].some((item) => item.file && have.has(same(item.file)))) throw refusal("PLACE", "那个合集里已经有这篇文档");
        if (target.top !== from.top && counted(target.top) + [...allItems([moving])].length > ITEMS_AT_MOST) throw refusal("FULL", "这个合集放不下更多了");
      }
      const tops = [...new Set([from.top, target.top])];
      const before = tops.map((top) => JSON.stringify(top.items));
      at.list.splice(at.index, 1);
      try {
        placeItem(target.node, moving, ref, pos, target.top);
      } catch (error) {
        tops.forEach((top, n) => { top.items = JSON.parse(before[n]); });
        throw error;
      }
      return tops.every((top, n) => JSON.stringify(top.items) === before[n]) ? { unchanged: true } : {};
    }
    case "remove": {
      const found = collection();
      const at = typeof body.item === "string" ? findItem(ownList(found.node), body.item) : null;
      if (!at || isSubCollection(at.item)) throw refusal("MISSING", "合集里没有这一项");
      const before = snapshot(found.top);
      takeItem(found.node, body.item, { lift: true });
      return { before };
    }
    case "home": {
      const { node } = collection();
      if (body.home === null) {
        if (!node.home) return { unchanged: true };
        delete node.home;
        return {};
      }
      const home = homeOf({ ...body.home, folder: typeof body.home?.folder === "string" ? body.home.folder.replace(/^fp-/, "") : null });
      if (!home) throw refusal("BODY", "请求格式不对");
      node.home = home;
      return {};
    }
    case "repoint": {
      const found = collection();
      const at = typeof body.item === "string" ? findItem(ownList(found.node), body.item) : null;
      if (!at?.item.file) throw refusal("MISSING", "合集里没有这一项");
      const record = fileOf(body.to);
      const before = snapshot(found.top);
      const other = [...ownItems(ownList(found.node))].find((item) => item !== at.item && item.file && same(item.file) === record.fileId);
      if (other) takeItem(found.node, at.item.file, { lift: true });
      else Object.assign(at.item, reference(record));
      return { before };
    }
    default:
      throw refusal("BODY", "请求格式不对");
  }
}

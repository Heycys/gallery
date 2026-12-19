import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./files.mjs";
import { extensionColumnIds } from "./extensions.mjs";
import { DOCS, extensionGroupId, GROUP_LIMITS, groupIdPattern, groupOf, sourceParts, topOf, validGroups } from "./outline-shape.mjs";
import { globalPlaces, internalWorkspace } from "./gallery-paths.mjs";
import { folderEntry, folderKey, foldersShown, readFolders } from "./folders.mjs";
import { WORKSPACE_ID } from "./project-id.mjs";
import { storedHead } from "./sidebar-head.mjs";

// The sidebar's outline: workbench.json of the data folder (./gallery-paths.mjs globalPlaces().workbench, docs/workbench.md
// "Workspace commands"; its columns' shape: ./outline-shape.mjs). The file, version 2:
//   { version: 2, children: { "": [] }, groups: [{ id: "docs" }, { id: "fp-…", folder: "fp-…" }, { id: "ext-<source>", extension }, { id, title? }],
//     head?: [the head's rows: ./sidebar-head.mjs], collections?: { … }: src/server/collections.mjs }
// Columns and their order alone: a local folder's column for each registered folder (withFolders), an extension's for each
// extension with a sidebar.json (withExtensions), 文档's (kept for the shape, drawn not) and the user's own. No column holds an
// entry: a folder's rows are its files, an extension's its sidebar.json's. What else a file written before 0.5.0 holds (the
// documents' tree under `children`, a column's own `children`, an old workspace's column: `workspace`) is kept in the file as it
// is and never read but for an old workspace's column's place (withOldColumns: its section drawn there). The head's order
// (`head`) is written by writeHead alone (a drag of a head row, a new page), and the collections by src/server/collections.mjs;
// a write of the columns keeps both.
// Written by the app host's service (src/workbench/service.mjs: the workbench's columns, a folder added) and by a gallery command
// with no server running (gallery page move: the head), each change read, made and written under the outline's lock
// (withOutlineLock: a file that two processes cannot both make), which the favorites' (./favorites.mjs), the collections', the
// global settings' writes and the migration (src/migrations/globals.mjs, run.mjs) take too, so that two writers never lose each
// other's change.

/** The outline file's lock (workbench.lock beside it): who holds it, until when it counts. */
const LOCK_STALE = 10_000; // a lock older than this was left by a process that ended: taken over
const LOCK_WAIT = 15_000;

/**
 * Run `task` holding the outline's lock (workbench.lock of the data folder): a file made with "wx", which one process alone can
 * make, removed after; one older than 10 s is a crashed writer's and is taken over. A live writer refreshes its lock. Waits 15 s
 * at most and then refuses rather than stealing it.
 */
export async function withOutlineLock(task) {
  const lock = globalPlaces().workbenchLock;
  const mine = `${process.pid} ${randomBytes(4).toString("hex")}`;
  await fs.mkdir(path.dirname(lock), { recursive: true });
  for (const until = Date.now() + LOCK_WAIT; ;) {
    try {
      await fs.writeFile(lock, mine, { flag: "wx" });
      break;
    } catch (error) {
      // Windows can briefly keep a just-unlinked lock delete-pending. Wait for the
      // handle to close; do not remove a live writer's lock or treat it as stale.
      if (process.platform === 'win32' && ['EPERM', 'EBUSY'].includes(error.code) && Date.now() <= until) {
        await new Promise(resolve => setTimeout(resolve, 20));
        continue;
      }
      if (error.code !== "EEXIST") throw error;
      const age = await fs.stat(lock).then(({ mtimeMs }) => Date.now() - mtimeMs, () => 0);
      if (age > LOCK_STALE) await fs.rm(lock, { force: true });
      else if (Date.now() > until) throw Object.assign(new Error("文档目录刚在别处改过"), { code: "stale" });
      else await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  const heartbeat = setInterval(() => fs.utimes(lock, new Date(), new Date()).catch(() => {}), LOCK_STALE / 3);
  heartbeat.unref();
  try {
    return await task();
  } finally {
    clearInterval(heartbeat);
    // Removed only while it is still this writer's (one taken over meanwhile is the next writer's).
    if ((await fs.readFile(lock, "utf8").catch(() => null)) === mine) await fs.rm(lock, { force: true });
  }
}

const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);

// 文档's column's name before it was 默认文档 (文档, Documents in English), which a rename of it confirmed unchanged wrote as its
// title: read as no title. A title of another column, or any other, is the user's.
const OLD_DOCS_NAMES = ["文档", "Documents"];

/**
 * What workbench.json's value `file` holds of the columns: { groups, children (each column's top, empty) }, or null for a file
 * that is not there or holds no columns. 文档's column is always among them (first when the file has none); an old workspace's
 * column (`workspace`: a file written before 0.5.0) is none (kept in the file: writeAppOutline).
 */
export function storedOf(file) {
  if (!file || typeof file !== "object" || Array.isArray(file)) return null;
  // A file that holds the head's order alone (writeHead's, before any column was written) holds no columns.
  if (!Object.hasOwn(file, "children") && !Object.hasOwn(file, "groups")) return null;
  const groups = [];
  for (const value of Array.isArray(file.groups) ? file.groups : []) {
    if (value && typeof value === "object" && value.workspace !== undefined) continue;
    const group = groupOf(value);
    if (!group || groups.some(({ id }) => id === group.id)) continue;
    if (group.id === DOCS && OLD_DOCS_NAMES.includes(group.title)) delete group.title;
    groups.push(group);
  }
  if (!groups.some(({ id }) => id === DOCS)) groups.unshift({ id: DOCS });
  return { groups, children: Object.fromEntries(groups.map(({ id }) => [topOf(id), []])) };
}

// The ids of the old workspaces' columns file `value` keeps (storedOf passes them over): no column the workbench writes takes one.
const heldIds = (value) => new Set((Array.isArray(value?.groups) ? value.groups : []).filter((group) => group && typeof group === "object" && group.workspace !== undefined && typeof group.id === "string").map(({ id }) => id));

// An old workspace's id (src/migrations/legacy-ids.mjs workspaceId: ws- and six hex digits), as its column names it.
const OLD_WORKSPACE = new RegExp(`^${WORKSPACE_ID}$`);
/** Whether column `group` is an old workspace's (`workspace`: one the sidebar draws its migration section at, never a column of its own). */
export const isOldColumn = (group) => Boolean(group) && typeof group === "object" && Object.hasOwn(group, "workspace");

/**
 * Outline `value` ({ groups, children }, as a workbench posts it) without the old workspaces' columns: those columns gone from
 * `groups` and their tops gone from `children` (the workbench gives every column it draws a top, theirs too: meta.ts outlineOf),
 * so what is left reads as any outline (validOutline). Only an empty one goes (an entry under it is refused as any entry is), and a
 * top another column has too stays. Anything not an outline as it is.
 */
export function withoutOldColumns(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.groups)) return value;
  const groups = value.groups.filter((group) => !isOldColumn(group));
  const kept = new Set(groups.map((group) => (group && typeof group.id === "string" ? topOf(group.id) : null)));
  const gone = new Set(value.groups.filter(isOldColumn).map((group) => (typeof group.id === "string" ? topOf(group.id) : null)).filter((top) => top !== null && !kept.has(top)));
  const children = value.children && typeof value.children === "object" && !Array.isArray(value.children) ? Object.fromEntries(Object.entries(value.children).filter(([key, list]) => !(gone.has(key) && Array.isArray(list) && list.length === 0))) : value.children;
  return { ...value, groups, children };
}

/**
 * Columns `base` (the file's: storedOf's) with the old workspaces' among them (5a-G: the sidebar draws an old workspace's section
 * where its column stands, the design of 4a-2, 9.7), `old`: { workspaces: [{ ws, root, default }] (the old ones still),
 * migrated: [{ ws, root, default }] (the ones a migration has done) } (src/migrations/survey.mjs oldColumnsOf); the default
 * workspace while it is old none (its section, 我的文档, is drawn first whatever the columns). Each that the file `raw` keeps stands
 * where the file has it, among the others in their order; one with none comes where the outline of before 5a-G put it
 * (withWorkspaces then): the default workspace's right after 文档's (first: 文档's is drawn not), another's last. An old one's
 * column is { id, workspace }; a migrated one's { id, workspace, root } holds its place for the folder its migration registered
 * (placeMigrated), and is never answered.
 */
function withOldColumns(base, raw, old) {
  const wanted = new Map([...old.workspaces.filter((each) => !each.default).map((each) => [each.ws, each]), ...old.migrated.filter(({ ws }) => !old.workspaces.some((each) => each.ws === ws)).map((each) => [each.ws, { ...each, gone: true }])]);
  const shaped = (id, each) => ({ id, workspace: each.ws, ...(each.gone ? { root: each.root } : {}) });
  const result = [];
  const seen = new Set();
  for (const value of Array.isArray(raw?.groups) ? raw.groups : []) {
    if (isOldColumn(value)) {
      const each = wanted.get(value.workspace);
      if (each && typeof value.id === "string" && !seen.has(each.ws) && !result.some(({ id }) => id === value.id) && !base.some(({ id }) => id === value.id)) {
        seen.add(each.ws);
        result.push(shaped(value.id, each));
      }
      continue;
    }
    const group = base.find(({ id }) => id === value?.id);
    if (group && !result.includes(group)) result.push(group);
  }
  for (const group of base) if (!result.includes(group)) result.splice(group.id === DOCS ? 0 : result.length, 0, group);
  for (const each of wanted.values()) {
    if (seen.has(each.ws) || result.length >= GROUP_LIMITS.groups) continue;
    const id = result.some((group) => group.id === each.ws) ? `${each.ws}-old` : each.ws;
    result.splice(each.default ? result.findIndex((group) => group.id === DOCS) + 1 : result.length, 0, shaped(id, each));
  }
  return result;
}

// Each migrated workspace's place (withOldColumns: { workspace, root }) taken by the column of the folder its migration registered
// (the same root) while the file places that column nowhere yet (`placed`: the ids it places; a new folder's column comes last
// otherwise, and one the reader has moved since stays where it was moved to); the places no folder's column takes dropped.
// Resolves to { groups, moved (the ids of the columns put in a place) }.
function placeMigrated(groups, placed) {
  const at = new Map(groups.filter((group) => isOldColumn(group) && group.root).map((group) => [folderKey(group.root), group]));
  const moved = new Map();
  const registry = at.size ? readFolders() : null;
  for (const group of at.size ? groups : []) {
    if (!group.folder || placed.has(group.id)) continue;
    const root = folderEntry(group.folder, registry)?.root;
    const place = root ? at.get(folderKey(root)) : null;
    if (place && !moved.has(place)) moved.set(place, group);
  }
  const taken = new Set(moved.values());
  const result = groups.flatMap((group) => (moved.has(group) ? [moved.get(group)] : (isOldColumn(group) && group.root) || taken.has(group) ? [] : [group]));
  return { groups: result, moved: new Set([...taken].map(({ id }) => id)) };
}

/**
 * The sidebar's outline as the workbench shows it: { outline: { version: 2, groups, children (every column's top, empty) },
 * stored (the file's columns as the outline has them, compared with writtenAs, or null), held (the ids of the old workspaces'
 * columns the file keeps: storedOf) }. Its columns are the file's, in its order, with the local folders' (withFolders:
 * foldersShown's, a folder a collection shows with none) and the extensions' (withExtensions) it places not yet last, a folder's
 * before an extension's. With `old` (the server's: src/migrations/survey.mjs oldColumnsOf), the old workspaces' columns among
 * them too ({ id, workspace }: withOldColumns), and the folder a migration registered where its workspace's stood (placeMigrated).
 */
export async function appOutlineAndFile({ old = null } = {}) {
  const raw = await readJson(globalPlaces().workbench);
  const extensions = await extensionColumnIds(internalWorkspace());
  // Every collection's id, a sub-collection's too (one put into another still shows its folder: 2026-12-13), a group's of before read as one.
  const collections = new Set();
  const gather = (items, depth = 0) => {
    for (const item of Array.isArray(items) ? items : []) {
      for (const id of [item?.collection, item?.group]) if (typeof id === "string") collections.add(id);
      if (depth < 12) gather(item?.children, depth + 1);
    }
  };
  for (const each of Array.isArray(raw?.collections?.list) ? raw.collections.list : []) {
    if (typeof each?.id === "string") collections.add(each.id);
    gather(each?.items);
  }
  const tops = (groups) => Object.fromEntries(groups.map(({ id }) => [topOf(id), []]));
  const stored = storedOf(raw);
  const base = old ? withOldColumns(stored?.groups ?? [{ id: DOCS }], raw, old) : stored?.groups ?? [{ id: DOCS }];
  const placed = new Set(base.map(({ id }) => id));
  const { groups: made, moved } = placeMigrated(withFolders(withExtensions(base, extensions), foldersShown({ columns: true, collections })), placed);
  // The columns the file places not yet come last, a folder's before an extension's (5a-T): the documents first, as 文档's column
  // stood before the extensions' (a migrated workspace's folder where the workspace's stood: placeMigrated).
  const fresh = (group) => !placed.has(group.id) && !moved.has(group.id) && Boolean(group.folder || group.extension);
  const groups = [...made.filter((group) => !fresh(group)), ...made.filter((group) => fresh(group) && group.folder), ...made.filter((group) => fresh(group) && group.extension)];
  return { outline: { version: 2, groups, children: tops(groups) }, stored, held: heldIds(raw) };
}

/**
 * Write the outline `value` ({ groups, children }: appOutlineAndFile's, its columns changed: made, renamed, ordered, removed) into
 * workbench.json, under the outline's lock the caller holds: its columns in that order, every other thing the file holds kept as
 * it is (the documents' tree and a column's own `children` of a file written before 0.5.0, the head's order, the collections). An old
 * workspace's column among `value`'s ({ id, workspace }: appOutlineAndFile's with `old`, the caller's service having checked it is
 * one of those) is written where it stands, as the file kept it (or { id, workspace }: one the outline put where the outline of
 * before 5a-G did); one the file keeps that `value` does not hold stays right after the column it followed (a writer that
 * knows no old workspace's column moves none), else after the others. Resolves to writeAtomic's answer.
 */
export async function writeAppOutline(value) {
  const file = globalPlaces().workbench;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const before = await readJson(file);
  const kept = before && typeof before === "object" && !Array.isArray(before) ? before : {};
  const old = Array.isArray(kept.groups) ? kept.groups : [];
  const held = heldIds(kept);
  const keptOld = (id) => old.find((each) => isOldColumn(each) && each.id === id);
  const groups = value.groups.flatMap((value) => {
    if (isOldColumn(value)) {
      if (typeof value.id !== "string" || !OLD_WORKSPACE.test(value.workspace) || !groupIdPattern.test(value.id)) return [];
      const was = keptOld(value.id);
      return [was && was.workspace === value.workspace ? was : { id: value.id, workspace: value.workspace }];
    }
    const own = groupOf(value);
    if (!own || held.has(own.id)) return [];
    if (own.id === DOCS || own.extension || own.folder) return [own];
    const was = old.find((each) => each?.id === own.id);
    return [{ ...own, children: was?.children && typeof was.children === "object" ? was.children : { "": [] } }];
  }).filter((group, index, all) => all.findIndex(({ id }) => id === group.id) === index);
  // The old workspaces' columns the file keeps and `value` holds not: each after the column before it in the file, else last.
  for (const [index, each] of old.entries()) {
    if (!isOldColumn(each) || !held.has(each.id) || groups.some(({ id }) => id === each.id)) continue;
    const before = old.slice(0, index).reverse().map((value) => groups.findIndex((group) => group.id === value?.id)).find((at) => at >= 0) ?? groups.length - 1;
    groups.splice(before + 1, 0, each);
  }
  return writeAtomic(file, `${JSON.stringify({ ...kept, version: 2, children: kept.children && typeof kept.children === "object" ? kept.children : { "": [] }, groups }, null, 2)}\n`);
}

/**
 * Whether outline `value` ({ groups, children }) is what `stored` holds (appOutlineAndFile's outline or stored): the same columns
 * in the same order. Also whether an outline a workbench changed (POST outline's `base`) is the one read now.
 */
export function writtenAs(value, stored) {
  if (!stored || typeof stored !== "object" || !value || typeof value !== "object" || !Array.isArray(value.groups)) return false;
  const same = (groups) => JSON.stringify((groups ?? []).map(groupOf));
  return same(value.groups) === same(stored.groups);
}

/**
 * `groups` with the columns of the extensions `ids` (those with a sidebar.json): the extension columns the
 * outline kept stay where it put them, once each and only while their extension is there; an extension
 * with none comes last, while there is room (50 columns at most: validGroups, or no change of the outline
 * would be written).
 */
function withExtensions(groups, ids) {
  const wanted = new Set(ids);
  const seen = new Set();
  const kept = groups.filter((group) => {
    if (!group.extension) return true;
    if (!wanted.has(group.extension) || seen.has(group.extension)) return false;
    seen.add(group.extension);
    return true;
  });
  const coming = ids.filter((id) => !seen.has(id)).map((id) => ({ id: extensionGroupId(id), extension: id }));
  return [...kept, ...coming.slice(0, Math.max(0, GROUP_LIMITS.groups - kept.length))];
}

/**
 * `groups` with the columns of the local folders `ids` (./folders.mjs foldersShown's `columns`: those registered, but one a
 * migration's collection shows), as withExtensions does: a folder's column the outline kept stays where it put it, once each and
 * while its folder is registered; a registered one with none comes last, while there is room (docs/folders.md "Columns"). `ids`
 * null (local folders off: GALLERY_FOLDERS=0): the columns stay as the outline has them, neither made nor taken out, and the
 * sidebar draws none of them.
 */
export function withFolders(groups, ids) {
  if (ids === null) return groups;
  const wanted = new Set(ids);
  const seen = new Set();
  // A registered folder's column as an older Gallery wrote it back ({ id } alone, a column of the user's to it): the folder's
  // again, where it stands.
  const read = groups.map((group) => (!group.folder && !group.extension && wanted.has(group.id) ? { id: group.id, folder: group.id } : group));
  const kept = read.filter((group) => {
    if (!group.folder) return true;
    if (!wanted.has(group.folder) || seen.has(group.folder)) return false;
    seen.add(group.folder);
    return true;
  });
  const coming = ids.filter((id) => !seen.has(id) && !kept.some((group) => group.id === id)).map((id) => ({ id, folder: id }));
  return [...kept, ...coming.slice(0, Math.max(0, GROUP_LIMITS.groups - kept.length))];
}

/**
 * Whether `value` ({ groups, children }) is an outline to store: its columns valid (validGroups: 文档 among them), each key of
 * `children` a column's top, and every list empty (no column holds an entry); no column an old workspace's (one with a `workspace`:
 * the file keeps those as they were, appOutlineAndFile's `held`, and none is made anew).
 */
export function validOutline(value) {
  const children = value?.children;
  if (!children || typeof children !== "object" || Array.isArray(children)) return false;
  if (!validGroups(value.groups) || value.groups.some((group) => Object.hasOwn(group, "workspace"))) return false;
  const tops = new Set(value.groups.map(({ id }) => topOf(id)));
  return Object.entries(children).every(([key, list]) => tops.has(key) && Array.isArray(list) && list.length === 0);
}

/**
 * The names in the extensions' folder (a folder, a link, anything of that name: never less than is there), lower case on
 * Windows; an empty set when there is none; null when it does not read (the disk's refusal: nothing is known gone then).
 */
async function extensionNames() {
  try {
    const names = (await fs.readdir(globalPlaces().extensions)).map((name) => (process.platform === "win32" ? name.toLowerCase() : name));
    return new Set(names);
  } catch (error) {
    return error.code === "ENOENT" ? new Set() : null;
  }
}

/**
 * Take out of workbench.json the columns of extensions that are gone: a group that is an extension's (groupOf: `extension`, and
 * the id ext-<it>; the old ext-<id> of a sidebar.json's as much as ext-<id>:<column> of a columns/ file's; never a column of the
 * user's, whatever its id) whose extension's folder is no longer in the extensions' folder, taken away by hand or by gallery
 * extension remove. A disabled extension's folder is there: its column's place is kept, as the read keeps it while the file does
 * (withExtensions hides it meanwhile). The read outline never shows such a column; this keeps the file from holding it, as Gallery
 * starts, as the watcher hears an extension's folder go (src/server/app-routes.mjs) and as an extension is removed. The file's
 * other fields stay as they are; written atomically and only when it is still what was read (writeAtomic's expect), under the
 * outline's lock (`locked`: the caller holds it, as removeExtension does). Resolves to the ids of the columns taken out ([]:
 * nothing written).
 */
export async function dropGoneExtensions({ locked = false } = {}) {
  const file = globalPlaces().workbench;
  const gone = async () => {
    const text = await fs.readFile(file, "utf8").catch(() => null);
    let value = null;
    try {
      value = text === null ? null : JSON.parse(text);
    } catch {}
    if (!value || typeof value !== "object" || !Array.isArray(value.groups)) return null;
    const groups = value.groups.filter((group) => groupOf(group)?.extension);
    if (!groups.length) return null;
    const names = await extensionNames();
    if (!names) return null;
    const fold = (name) => (process.platform === "win32" ? name.toLowerCase() : name);
    const dropped = groups.filter((group) => !names.has(fold(sourceParts(group.extension).extension)));
    return dropped.length ? { text, value, dropped } : null;
  };
  const drop = async () => {
    const found = await gone();
    if (!found) return [];
    const { text, value, dropped } = found;
    const next = { ...value, groups: value.groups.filter((group) => !dropped.includes(group)) };
    return (await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`, { expect: text })) ? dropped.map(({ id }) => id) : [];
  };
  if (locked) return drop();
  // A look without the lock first: the watcher asks at every write of an extension's columns.
  if (!(await gone())) return [];
  return withOutlineLock(drop);
}

/** The head's order as workbench.json keeps it (./sidebar-head.mjs storedHead), or null where it keeps none. */
export async function readStoredHead() {
  return storedHead((await readJson(globalPlaces().workbench))?.head);
}

/**
 * Write the head's order `head` (a stored head: ./sidebar-head.mjs) into workbench.json, all else it holds as it was (a file there
 * is none of yet holds it alone, which reads as no columns: storedOf). Run under the outline's lock (withOutlineLock), as every
 * write of the file is.
 */
export async function writeHead(head) {
  const file = globalPlaces().workbench;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const value = await readJson(file);
  const kept = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return writeAtomic(file, `${JSON.stringify({ ...kept, head: storedHead(head) ?? [] }, null, 2)}\n`);
}

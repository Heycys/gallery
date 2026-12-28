import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeAtomic } from "./files.mjs";
import { FORMATS, PREVIEWS } from "./format-rows.mjs";
import { formatsOf } from "./custom-formats.mjs";
import { withLock } from "./file-lock.mjs";
import { assetsDirectory, dataDirectory, folderDataDirectory } from "./gallery-paths.mjs";
import { randomBase32Id } from "./ids.mjs";
import { oldWorkspaceAt } from "./places.mjs";
import { bareFolderId, folderProjectId, isFolderId } from "./project-id.mjs";
import { sameIdentity } from "./same-file.mjs";

// The local folders added to the sidebar (docs/folders.md): 添加本地文件夹… registers a folder of the user's own files
// (Markdown first), and the sidebar shows a column of it, its real folders and the documents Gallery reads in them. Nothing
// of Gallery's is put in that folder: what Gallery keeps of one is in its data folder (./gallery-paths.mjs dataDirectory:
// %LOCALAPPDATA%\gallery on Windows; GALLERY_DATA_DIR in its place, which the tests set).
//
// The FolderRegistry:
//   <data>/folders.json            { "version": 2, "folders": [{ "id": "<folder id>", "root": "<real path>", "added": "<ISO time>",
//                                    "identity"?: "<device>:<inode>" }], "forgotten"?: [{ "id", "root", "added", "identity"?,
//                                    "forgotten": "<ISO time>" }] }
//   <data>/folders/<folder id>/    what Gallery keeps of the folder as a whole: settings.json (its settings), order.json,
//                                  meta.json (its folders' icons), made.json (the folders Gallery made in it), trash/, tmp/,
//                                  assets/ (its documents' picture icons), content.json (its content source's port). Who each of
//                                  its files is, the FileRegistry keeps in <data>/files.db (src/server/file-registry.mjs); each
//                                  file's own state is by its file id under <data>/documents/ (src/core/documents/state.mjs)
// A folder's id is 128 random bits in lower-case base32 (src/core/ids.mjs: the shape of isFolderId; made by ./ids.mjs
// randomBase32Id), given once as it is registered and kept: never a hash of its path (a folder registered again under a
// path that names the same folder is the one registered). A folder taken off the sidebar (forgetFolder) is kept among the
// `forgotten`, its id with it, so that added again it is the same folder, its documents' ids and all Gallery kept of them
// there again (as a folder forgotten kept its state before 1b). The identity of its root on its disk (device and inode, where
// the disk gives one) is kept as it is registered: a folder renamed or moved and added again by its new path is the one
// registered (its root moved there, its id kept), or the one forgotten (back with its id); another folder made at a
// forgotten one's path is not (a new id). Its project id, which every address and column goes by, is
// fp-<folder id> (./project-id.mjs). Its root is kept as its real path (realpath: a symbolic link, a junction, a short
// name and a case written otherwise all resolved), compared as one key (folderKey: NFC, and lower case on Windows and
// macOS, whose disks take a name in either case). Registered folders never hold one another (5 point 12 of the plan): a
// folder in a registered one, or holding one, is refused, by its real path and by the identity of each folder on the way
// (the device and the inode of every folder above it: an alias realpath does not resolve, a bind mount, a second drive
// letter, is told so); what cannot be told is refused.
// The registry is read, changed and written whole under its lock (folders.json.lock: ./file-lock.mjs withLock), so that two
// writers keep each other's change. A registry of version 1 (the entries of before 1b:
// { root, added }, their ids worked out of their paths) is read with those entries set apart as `legacy`: a server or a
// command moves them and what Gallery kept of them once (src/server/state-migration.mjs), and until then no column shows them.
// Local folders were behind a switch while they were built;
// since stage P4b they are on in the release too (foldersEnabled), GALLERY_FOLDERS=0 alone turning them off (a way out,
// should a machine need one); GALLERY_FOLDERS=1, which turned them on before, is taken as it is and changes nothing. Since the
// unified folders (0.5.0) every folder is one of these, the default one (我的文档)
// too, and GALLERY_FOLDERS=0 is passed over: local folders are always on (foldersEnabled).

export const FOLDERS_FILE = "folders.json";
/** The registry's version: 2 since stage 1b (each entry its random id). */
export const FOLDERS_VERSION = 2;
/** A folder's settings, in its data folder. */
export const SETTINGS_FILE = "settings.json";
/** The size of a document Gallery reads (bytes): a larger one says why it is not shown. */
export const FOLDER_READ_LIMIT = 2_000_000;
/**
 * How large a folder's Gallery document (gallery-html) may be read and edited (the reviews' F1 mid 4): as an old layout's
 * document, which has no read limit of its own (a picture inlined in it makes it megabytes), at most this much; the 2 MB above
 * stays a data file's and a plain page's.
 */
export const GALLERY_READ_LIMIT = 64 * 1024 * 1024;
/**
 * How large a folder's Gallery document may be edited on its page (the recheck's mid 4): a commit of one this large takes about
 * 2 s on a laptop of 2026 (each is parsed whole several times: its map, its write in place, its check; an inlined picture's
 * data: URL is most of it), and the server answers nothing else meanwhile; a larger one is shown read-only, saying so.
 */
export const GALLERY_EDIT_LIMIT = 2_000_000;
// A folder id as src/core/ids.mjs isFolderId reads one (src/shared/ may not import the core): 26 characters, the last one's two low bits zero.
const FOLDER_ID = /^[a-z2-7]{25}[aeimquy4]$/;

/** Whether local folders are on: always (every folder is one since the unified folders; GALLERY_FOLDERS=0 is passed over). */
export const foldersEnabled = () => true;

/** The registry's file: <data>/folders.json. Only a path. */
export const foldersFile = (options = {}) => path.join(dataDirectory(options), FOLDERS_FILE);

/** A folder's path as one key: absolute, NFC, lower case on Windows and macOS. */
export const folderKey = (root, platform = process.platform) => {
  const resolved = path.resolve(root).normalize("NFC");
  return platform === "win32" || platform === "darwin" ? resolved.toLowerCase() : resolved;
};

/** A folder's real path (realpath: links, junctions, short names, the case on the disk), or null where it does not resolve. */
export function canonicalRoot(written) {
  try {
    return realpathSync.native(path.resolve(written));
  } catch {
    return null;
  }
}

/**
 * A folder as one key whatever spelling names it: its real path's key (canonicalRoot, folderKey), or its path's where it does
 * not resolve. What tells whether two paths are one folder where a junction, a symbolic link, an 8.3 name or the case may
 * spell it two ways (the security review of 4a-2, H1: the migration plans a workspace by its real path, the registry and the
 * server's runtimes keep the spelling it was registered by).
 */
export const realFolderKey = (root, platform = process.platform) => folderKey(canonicalRoot(root) ?? root, platform);
/** Whether paths `a` and `b` are one folder (realFolderKey). */
export const sameFolder = (a, b, platform = process.platform) => realFolderKey(a, platform) === realFolderKey(b, platform);

/**
 * What Gallery keeps of folder `id` as a whole (its project id fp-<folder id>, or the folder id itself):
 * <data>/folders/<folder id>/ (only a path).
 */
export const folderStateDirectory = (id, options = {}) => folderDataDirectory(bareFolderId(id), options);

const goodTime = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : new Date(0).toISOString());
// An entry's identity field as kept (`{ identity }`, or nothing for none or one that is none).
const identityIn = (entry) => (typeof entry?.identity === "string" && /^\d+:\d+$/.test(entry.identity) ? { identity: entry.identity } : {});
// Several folders may have last stood at one path. Only a folder without an identity goes by that path alone.
const forgottenKey = (entry, platform) => identityIn(entry).identity ?? folderKey(entry.root, platform);
function withForgotten(previous, leaving, when) {
  const keys = new Set(leaving.map((entry) => forgottenKey(entry)));
  return [...previous.filter((entry) => !keys.has(forgottenKey(entry))), ...leaving.map((entry) => ({ ...entry, forgotten: when }))];
}
// A folder the migration registered for an old workspace whose sidebar nested pages (4a; 9.7's 8 of the unified folders' plan:
// 旧栏有实际虚拟组织关系时，默认保留为合集，真实目录登记但不重复展示): `collection` the id of the collection that shows its documents.
// Registered all the same (search, the cards, the page references, every route know its documents), but no column of its own
// in the sidebar (foldersShown's `columns`) until it is added again by hand (addFolder's `show`: 添加文件夹…, gallery folder add).
const collectionIn = (entry) => (typeof entry?.collection === "string" && /^[\w-]{1,80}$/.test(entry.collection) ? { collection: entry.collection } : {});

/**
 * The registry as `text` holds it: { version: 2, folders: [{ id, root, added, identity?, collection? }], forgotten: [{ id, root, added, forgotten }],
 * legacy: [{ root, added }] }, each id and each registered path once, each forgotten identity once, in
 * the file's order; an entry of version 1 (no id) among `legacy`, for the
 * one-time move; an entry that is none left out, a file that does not read an empty registry.
 */
export function foldersOf(text, platform = process.platform) {
  let stored = null;
  try {
    stored = JSON.parse(String(text ?? "").replace(/^﻿/, ""));
  } catch {}
  const folders = [];
  const legacy = [];
  const forgotten = [];
  const keys = new Set();
  const ids = new Set();
  const entries = [...(Array.isArray(stored?.folders) ? stored.folders : []), ...(Array.isArray(stored?.legacy) ? stored.legacy.map(({ id: _, ...entry }) => entry) : [])];
  for (const entry of entries) {
    if (typeof entry?.root !== "string" || !path.isAbsolute(entry.root)) continue;
    const key = folderKey(entry.root, platform);
    if (keys.has(key)) continue;
    keys.add(key);
    const added = goodTime(entry.added);
    if (typeof entry.id === "string" && FOLDER_ID.test(entry.id) && !ids.has(entry.id)) {
      ids.add(entry.id);
      folders.push({ id: entry.id, root: path.resolve(entry.root), added, ...identityIn(entry), ...collectionIn(entry) });
    } else if (entry.id === undefined) legacy.push({ root: path.resolve(entry.root), added });
  }
  const forgottenKeys = new Set();
  for (const entry of Array.isArray(stored?.forgotten) ? stored.forgotten : []) {
    if (typeof entry?.root !== "string" || !path.isAbsolute(entry.root) || typeof entry.id !== "string" || !FOLDER_ID.test(entry.id)) continue;
    const key = forgottenKey(entry, platform);
    if (forgottenKeys.has(key) || ids.has(entry.id)) continue;
    forgottenKeys.add(key);
    ids.add(entry.id);
    forgotten.push({ id: entry.id, root: path.resolve(entry.root), added: goodTime(entry.added), ...identityIn(entry), forgotten: goodTime(entry.forgotten) });
  }
  return { version: FOLDERS_VERSION, folders, forgotten, legacy };
}

/** The registry as read now (none there: an empty one). */
export function readFolders({ file = foldersFile() } = {}) {
  try {
    return foldersOf(readFileSync(file, "utf8"));
  } catch {
    return { version: FOLDERS_VERSION, folders: [], forgotten: [], legacy: [] };
  }
}

/** The registry's text: version 2, the folders forgotten after them, its legacy entries kept until they are moved. */
const registryText = ({ folders, forgotten = [], legacy = [] }) => `${JSON.stringify({
  version: FOLDERS_VERSION, folders: folders.map(({ id, root, added, identity, collection }) => ({ id, root, added, ...identityIn({ identity }), ...collectionIn({ collection }) })),
  ...(forgotten.length ? { forgotten: forgotten.map(({ id, root, added, identity, forgotten: when }) => ({ id, root, added, ...identityIn({ identity }), forgotten: when })) } : {}), ...(legacy.length ? { legacy } : {}),
}, null, 2)}\n`;

/**
 * Change the registry under its lock: `change(registry)` gives the registry to write, or null for nothing (or a promise of
 * either: what it judges, it judges under the lock, on the registry as it is; what it throws is thrown, nothing written).
 * Read, changed and written whole (a file beside it renamed over it), made again when the file changed
 * between the read and the rename. Resolves to the registry as it stands after.
 */
export async function updateFolders(change, { file = foldersFile() } = {}) {
  return withLock(file, async () => {
    for (let tries = 0; tries < 8; tries++) {
      const text = await fs.readFile(file, "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
      const current = foldersOf(text);
      const next = await change(current);
      if (!next) return current;
      const written = { folders: next.folders, forgotten: next.forgotten ?? current.forgotten, legacy: next.legacy ?? current.legacy };
      if (await writeAtomic(file, registryText(written), { expect: text })) return { version: FOLDERS_VERSION, ...written };
    }
    throw new Error(`${file} kept changing while it was written: try again.`);
  });
}

/** The registered folders by their project ids (fp-<folder id>): a Map of project id to [root] (one root each). */
export function folderIds(registry = readFolders()) {
  return new Map(registry.folders.map(({ id, root }) => [folderProjectId(id), [root]]));
}

/** Registered folder `id`'s entry (its project id, or its folder id): { id, root, added, identity? }, or null. */
export function folderEntry(id, registry = readFolders()) {
  const bare = bareFolderId(id);
  return FOLDER_ID.test(bare) ? registry.folders.find((entry) => entry.id === bare) ?? null : null;
}

/** Folder `folder`'s identity on its disk now ("<device>:<inode>", read at once), or null: not there, or the disk gives none. */
export function folderIdentityNow(folder) {
  try {
    const stat = statSync(folder, { bigint: true });
    return stat.isDirectory() && stat.ino !== 0n ? `${stat.dev}:${stat.ino}` : null;
  } catch {
    return null;
  }
}

/**
 * Whether registered folder `entry`'s root is another folder now than the one registered: the identity kept as it was
 * registered, not the one there (the folder renamed away and another made at its path: a fresh clone, a folder made
 * again). Its column says so and asks (joined back: rejoinFolderRoot; added again as a new folder: readdFolderRoot); no
 * runtime takes the new one's files into the old one's records meanwhile. One with no identity kept, or not there, is not.
 */
export function rootReplaced(entry) {
  if (!entry?.identity) return false;
  const now = folderIdentityNow(entry.root);
  return now !== null && !sameIdentity(now, entry.identity);
}

/** Registered folder `id`'s root's identity kept where none was (an entry of before identities, or of a disk that gave none). */
export async function rememberFolderRoot(id, { file = foldersFile() } = {}) {
  const bare = bareFolderId(id);
  return updateFolders((registry) => {
    const entry = registry.folders.find((each) => each.id === bare);
    const identity = entry && !entry.identity ? folderIdentityNow(entry.root) : null;
    return identity ? { ...registry, folders: registry.folders.map((each) => (each === entry ? { ...each, identity } : each)) } : null;
  }, { file });
}

/** 接回: registered folder `id`, whose root is another folder now (rootReplaced), taken as the one it was: its identity this one's. */
export async function rejoinFolderRoot(id, { file = foldersFile() } = {}) {
  const bare = bareFolderId(id);
  let done = null;
  await updateFolders((registry) => {
    const entry = registry.folders.find((each) => each.id === bare);
    const identity = entry ? folderIdentityNow(entry.root) : null;
    if (!identity) return null;
    done = { id: folderProjectId(bare), root: entry.root };
    return { ...registry, folders: registry.folders.map((each) => (each === entry ? { ...each, identity } : each)) };
  }, { file });
  return done;
}

/**
 * 重新添加: registered folder `id`, whose root is another folder now (rootReplaced), forgotten (kept among the forgotten
 * with the identity it had, its state where it was) and the folder now at its root registered as a new one (a new id), in
 * its place in the registry. Resolves to { id (the new project id), root, was (the old one's) }, or null for none.
 */
export async function readdFolderRoot(id, { file = foldersFile(), now = Date.now(), newId = randomBase32Id } = {}) {
  const bare = bareFolderId(id);
  let done = null;
  await updateFolders((registry) => {
    const entry = registry.folders.find((each) => each.id === bare);
    const identity = entry ? folderIdentityNow(entry.root) : null;
    if (!identity) return null;
    let fresh = newId();
    while ([...registry.folders, ...registry.forgotten].some((each) => each.id === fresh)) fresh = newId();
    done = { id: folderProjectId(fresh), root: entry.root, was: folderProjectId(bare) };
    const when = new Date(now).toISOString();
    return {
      ...registry,
      folders: registry.folders.map((each) => (each === entry ? { id: fresh, root: entry.root, added: when, identity } : each)),
      forgotten: withForgotten(registry.forgotten, [entry], when),
    };
  }, { file });
  if (!done) return null;
  const state = folderStateDirectory(done.id);
  await fs.mkdir(state, { recursive: true });
  const settings = path.join(state, SETTINGS_FILE);
  if (!(await fs.access(settings).then(() => true, () => false))) await writeAtomic(settings, `${JSON.stringify(DEFAULT_SETTINGS, null, 2)}\n`);
  return done;
}

/** The root of registered folder `id` (its project id, or its folder id), or null. */
export function folderRoot(id, registry = readFolders()) {
  const bare = bareFolderId(id);
  if (!FOLDER_ID.test(bare)) return null;
  return registry.folders.find((entry) => entry.id === bare)?.root ?? null;
}

/**
 * The project id (fp-<folder id>) of the registered folder at `root` (any spelling of its path: by its key, and by its real
 * path's), or null for none registered there.
 */
export function folderId(root, { registry = readFolders(), platform = process.platform } = {}) {
  const keys = new Set([folderKey(root, platform), ...(canonicalRoot(root) ? [folderKey(canonicalRoot(root), platform)] : [])]);
  const found = registry.folders.find((entry) => keys.has(folderKey(entry.root, platform)));
  return found ? folderProjectId(found.id) : null;
}

/**
 * The project ids of the registered folders, in the registry's order, or null while local folders are off
 * (GALLERY_FOLDERS=0: shared/outline.mjs withFolders then leaves their columns as they are). `columns`: only those the sidebar
 * has a column of (one a migration's collection shows, `collection`, has none: collectionIn above); `collections`, the ids of
 * the collections there are (a Set), hides only a folder whose collection is one of them (its collection gone: a column again;
 * the security review of 4a-2, L4), none given hiding each that names one.
 */
export function foldersShown({ env = process.env, registry = null, columns = false, collections = null } = {}) {
  if (!foldersEnabled(env)) return null;
  const read = registry ?? readFolders();
  const hidden = (entry) => Boolean(entry.collection) && (!collections || collections.has(entry.collection));
  return [...folderIds(columns ? { ...read, folders: read.folders.filter((entry) => !hidden(entry)) } : read).keys()];
}

const isDirectory = (folder) => {
  try {
    return statSync(folder).isDirectory();
  } catch {
    return false;
  }
};

/**
 * What of the folders taken off the sidebar (the `forgotten`) is folder `id`'s now (one folder inside another; docs/folders.md
 * "One folder inside another"): a file belongs to the innermost registered folder that holds it, so that the files of a folder taken
 * off that holds this one, or is inside it, are this one's as far as it holds them. Null for a folder not registered, and where none
 * taken off holds it or is in it; else { added (when it was added last: ms), holds(relative): whether the file at a path of this folder
 * is this one's, not another registered folder's inside it, removed: [{ id, root, identity, off (when it was taken off: ms), to(relative):
 * a path of that folder as this one's, or null where this one does not hold it, from(relative): the reverse, its names as they are spelled }],
 * the one taken off last first }. One taken off at this very path is none of them (another folder made there and added: 重新添加). By their paths alone, no
 * disk read.
 */
export function foldersAround(id, registry = readFolders(), platform = process.platform) {
  const own = folderEntry(id, registry);
  if (!own) return null;
  const placed = registry.forgotten.map((entry) => ({ entry, ...placedAt(entry.root, own.root, platform) })).filter((each) => each.to);
  if (!placed.length) return null;
  const deeper = registry.folders.filter((entry) => entry !== own).map((entry) => placedAt(own.root, entry.root, platform)).filter((each) => each.to && !each.deeper);
  return {
    added: Date.parse(own.added),
    holds: (relative) => !deeper.some((each) => each.to(relative) !== null),
    removed: placed.sort((a, b) => Date.parse(b.entry.forgotten) - Date.parse(a.entry.forgotten)).map(({ entry, to, from }) => ({ id: entry.id, root: entry.root, identity: entry.identity ?? null, off: Date.parse(entry.forgotten), to, from })),
  };
}
/** Whether folder `id` was taken off the sidebar and a registered one holds it, or is in it: its files are that one's to register. */
export function handedOver(id, registry = readFolders(), platform = process.platform) {
  const gone = registry.forgotten.find((entry) => entry.id === bareFolderId(id));
  return Boolean(gone && registry.folders.some((entry) => placedAt(gone.root, entry.root, platform).to));
}
// How the paths of folder `one` read in folder `other`, where one of the two holds the other: { deeper (whether `one` is the one
// inside), to(relative), from(relative) }; {} where neither does, or they are one path. Names compared as folderKey does going to
// `other`; from it, as they are spelled.
function placedAt(one, other, platform) {
  if (folderKey(one, platform) === folderKey(other, platform)) return {};
  const deeper = within(one, other, platform);
  if (!deeper && !within(other, one, platform)) return {};
  const partsOf = (root) => path.resolve(root).split(path.sep).filter(Boolean);
  const [long, short] = deeper ? [one, other] : [other, one];
  const rest = partsOf(long).slice(partsOf(short).length);
  const added = `${rest.join("/")}/`;
  const cut = (alike) => {
    const names = rest.map(alike);
    return (relative) => {
      const parts = relative.split("/");
      return parts.length > names.length && names.every((name, at) => alike(parts[at]) === name) ? parts.slice(names.length).join("/") : null;
    };
  };
  const spelled = (name) => name.normalize("NFC");
  const folded = (name) => (platform === "win32" || platform === "darwin" ? spelled(name).toLowerCase() : spelled(name));
  const into = (relative) => added + relative;
  return deeper ? { deeper, to: into, from: cut(spelled) } : { deeper, to: cut(folded), from: into };
}

/**
 * What the sidebar says of each registered folder (GET outline's `folders`): { [project id]: { name, root, there,
 * replaced?, collection? } }, `name` the folder's own name (a drive's root: its path), `there` whether it is a folder now (an
 * external drive away: its column says so), `replaced` its root another folder now than the one added (rootReplaced: its
 * column asks whether to join it back or add it again), `collection` the migration's collection that shows it (no column).
 */
export function folderFacts(registry = readFolders()) {
  const facts = {};
  for (const entry of registry.folders) {
    const there = isDirectory(entry.root);
    facts[folderProjectId(entry.id)] = { name: path.basename(entry.root) || entry.root, root: entry.root, there, ...(there && rootReplaced(entry) ? { replaced: true } : {}), ...collectionIn(entry) };
  }
  return facts;
}

/**
 * The files opened by themselves (2b; docs/folders.md "Files opened by themselves"), `records` being the FileRegistry's of them
 * (src/server/file-registry.mjs records(null)): { "fp-<file id>": { name (its file's name), root (the folder it is in), there,
 * loose: { file (its absolute path), format } } }, none trashed. Each is opened at fp-<its file id> (src/server/loose-files.mjs).
 */
export function looseFacts(records) {
  const facts = {};
  for (const { fileId, relativePath: file, state, trashed, format } of records) {
    if (!trashed) facts[folderProjectId(fileId)] = { name: path.basename(file), root: path.dirname(file), there: state === "present" && existsSync(file), loose: { file, format: format ?? "web-html" } };
  }
  return facts;
}

const real = (target) => canonicalRoot(target) ?? path.resolve(target);
const within = (inner, outer, platform) => {
  const [a, b] = [folderKey(inner, platform), folderKey(outer, platform)];
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
};
// A folder's identity on its disk ("<device>:<inode>", exact: bigint), or null where the disk gives none (an inode of 0:
// some network shares, FAT): what tells an alias realpath does not resolve.
async function identityOf(folder) {
  const stat = await fs.stat(folder, { bigint: true }).catch(() => null);
  return stat?.isDirectory() && stat.ino !== 0n ? `${stat.dev}:${stat.ino}` : null;
}
/** Folder `folder`'s identity on its disk ("<device>:<inode>"), or null where the disk gives none or it is not there. */
export const folderIdentity = identityOf;
// The identities of `folder` and of every folder above it, up to its disk's root (nulls left out).
async function identitiesUp(folder) {
  const found = new Set();
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    const identity = await identityOf(at);
    if (identity) found.add(identity);
    if (path.dirname(at) === at) return found;
  }
}

/**
 * Whether path `target` is Gallery's own (one set of rules for a folder added and a file opened by itself: Astra's security
 * review of 2026-12-12, its finding on files opened by themselves): "data" in Gallery's data folder (`data`: the registries, every document's state, the
 * token, the server's announcement), "assets" in its asset folder (`assets`, ~/.gallery: the blocks, extensions and custom pages
 * whose code runs as Gallery's, the 写作偏好, which its own dialog edits), or, a folder (`file` false), one holding either; else
 * null. By real paths (a junction, a link, a short name, a case written otherwise name the same folder). A file opened by itself
 * there would be a document of the sidebar's, its history kept and its words written by a runtime of its own beside Gallery's.
 */
export function internalPlace(target, { file = false, data = dataDirectory(), assets = assetsDirectory(), platform = process.platform } = {}) {
  const at = real(target);
  const own = real(data);
  if (within(at, own, platform) || (!file && within(own, at, platform))) return "data";
  if (assets) {
    const gallery = real(assets);
    if (within(at, gallery, platform) || (!file && within(gallery, at, platform))) return "assets";
  }
  return null;
}

/**
 * Why folder `written` (the path the user wrote) cannot be added (2.1 of the local folders' plan; 5 point 12 of the unified
 * one), or null when it can: { reason, root?, id? } with `reason` one of
 *   relative   not a full path
 *   missing    nothing there, or it does not read, or its real path does not resolve
 *   file       a file, not a folder
 *   drive      a disk's root
 *   home       the user's home folder
 *   data       Gallery's data folder, a folder in it, or one holding it
 *   assets     Gallery's asset folder (~/.gallery, GALLERY_ASSETS_DIR: the blocks, the extensions and the custom pages whose
 *              code runs as Gallery's, the 写作偏好 Agents follow), a folder in it, or one holding it: added, its runtime would
 *              make, rename, move and delete files there, a file of another folder moved in becoming an installed block or a
 *              trusted page with no install (the 3a security review); its own reason, for the card to say why (stage 3c)
 *   legacy     an old Gallery workspace (its gallery.json Gallery's: ./places.mjs oldWorkspaceAt), which the migration makes a
 *              plain folder (gallery migrate, the migration card: stage 4a); `root` is it
 *   overlap    in a registered local folder, or holding one (one file would be two folders', each writing it): `root` is
 *              that folder, `other` where it is, "around" the folder asked or "inside" it, `count` how many are inside
 *              (./overlap-said.mjs says which and what to do). By real paths, and by the identity of every folder on the way (an
 *              alias realpath does not resolve is told by its device and inode)
 *   added      registered already, under this path or another that names the same folder (`root` the folder as
 *              registered, `id` its project id: the sidebar goes to its column)
 * `registry`, `home`, `data`, `assets` (the asset folder; null: none): the tests'.
 */
export async function folderRefusal(written, { registry = readFolders(), home = os.homedir(), data = dataDirectory(), assets = assetsDirectory(), platform = process.platform } = {}) {
  const typed = String(written ?? "").trim().replace(/^"(.*)"$/, "$1");
  if (!typed || !path.isAbsolute(typed)) return { reason: "relative" };
  const stat = await fs.stat(typed).catch(() => null);
  if (!stat) return { reason: "missing" };
  if (!stat.isDirectory()) return { reason: "file" };
  // Whether it can be listed: opened and closed, its names not read (a folder of 50,000 entries at its root answers at once).
  if (!(await fs.opendir(typed).then((dir) => dir.close().then(() => true, () => true), () => false))) return { reason: "missing" };
  const root = canonicalRoot(typed);
  if (!root) return { reason: "missing" };
  if (path.parse(root).root === root || path.dirname(root) === root) return { reason: "drive" };
  if (folderKey(root, platform) === folderKey(real(home), platform)) return { reason: "home" };
  const internal = internalPlace(root, { data, assets, platform });
  if (internal) return { reason: internal };
  if (oldWorkspaceAt(root)) return { reason: "legacy", root };
  const entries = [...registry.folders, ...(registry.legacy ?? []).map((entry) => ({ ...entry, id: null }))];
  const identity = await identityOf(root);
  const above = await identitiesUp(path.dirname(root));
  for (const entry of entries) {
    const other = real(entry.root);
    const same = folderKey(other, platform) === folderKey(root, platform) || (identity !== null && identity === (await identityOf(other)));
    if (same) return entry.id ? { reason: "added", root: entry.root, id: folderProjectId(entry.id) } : { reason: "overlap", other: "around", root: entry.root };
  }
  const inside = [];
  for (const entry of entries) {
    const other = real(entry.root);
    // By identity too: the registered folder is one of those above it, or it is one of those above the registered folder.
    const theirs = await identityOf(other);
    if (within(root, other, platform) || (theirs !== null && above.has(theirs))) return { reason: "overlap", other: "around", root: entry.root };
    if (within(other, root, platform) || (identity !== null && (await identitiesUp(path.dirname(other))).has(identity))) inside.push(entry.root);
  }
  return inside.length ? { reason: "overlap", other: "inside", count: inside.length, root: inside[0] } : null;
}

/** The folder settings a new folder starts with (settings.json; 文件夹设置… changes them: stage P4b). */
export const DEFAULT_SETTINGS = Object.freeze({ version: 1, exclude: [], gitignore: true });
/**
 * The formats a folder's column may leave out (settings.json `hidden`: 文件夹设置…'s 显示哪些格式, MF-1; docs/folders.md "Which
 * formats show"), in the order the card lists them: every format its scan lists (a row's `register` "scan") but a Gallery
 * document's (gallery-html, and an old one, gallery-legacy: `hideable` false), which is always listed; and since 0.5.5 the files
 * Gallery only looks at (PREVIEWS: a picture, a PDF, a sound, a video). Made of the format registry's rows (./format-rows.mjs); the
 * card's switches are held to it by tests/unit/folder-formats.mjs.
 */
export const HIDEABLE_FORMATS = Object.freeze([...FORMATS.filter((row) => row.hideable && row.register === "scan"), ...PREVIEWS].map((row) => row.id));
/**
 * The ids of `asked` a folder may hide with its own formats `formats`: of HIDEABLE_FORMATS, then of `formats`, each in its order (what
 * settings.json's `hidden` keeps, read or written).
 */
export const hiddenOf = (asked, formats = []) => [...HIDEABLE_FORMATS, ...formats.map((each) => each.id)].filter((each) => asked.includes(each));
/** How far a folder's plain HTML pages are trusted (settings.json `trust`, stage P5 reads it): scripts run, the network is not reached; or it is. */
export const TRUST = Object.freeze(["restricted", "trusted"]);

/**
 * Folder `id`'s settings: its settings.json over DEFAULT_SETTINGS (exclude: relative paths, .gitignore's syntax; gitignore:
 * whether .gitignore files count; attachments: where pasted pictures go, as Obsidian writes its own; remoteImages: whether
 * pictures of the web show, true unless false; trust: trustOf's, "restricted" unless "trusted"; dialect;
 * formats: the folder's own formats ([{ id, name, extensions }]: ./custom-formats.mjs formatsOf, none where it says none:
 * 0.5.2, 添加新格式); hidden: the formats its column does not list, of HIDEABLE_FORMATS and then of its own, in their order, none by
 * default: MF-1; subpages: whether a page
 * and the folder beside it of its name are a page and its subpages, true unless false, docs/folders.md "Subpages"; a `newFormat` an earlier
 * build kept, the kind 新建's ＋ made last, is no longer read: the ＋ asks the kind each time, MF-17).
 */
export function folderSettings(id, options = {}) {
  return folderSettingsIn(folderStateDirectory(id, options));
}

/** The settings of the folder whose data folder is `state` (its settings.json): folderSettings's. */
export function folderSettingsIn(state) {
  let stored = null;
  try {
    stored = JSON.parse(readFileSync(path.join(state, SETTINGS_FILE), "utf8"));
  } catch {}
  const exclude = Array.isArray(stored?.exclude) ? stored.exclude.filter((each) => typeof each === "string" && each.trim()).slice(0, 200) : [];
  const formats = formatsOf(stored?.formats);
  return {
    version: 1, exclude, gitignore: stored?.gitignore !== false, ...(typeof stored?.attachments === "string" && stored.attachments.trim() ? { attachments: stored.attachments.trim() } : {}),
    remoteImages: stored?.remoteImages !== false, trust: trustOf(stored?.trust), dialect: dialectOf(stored?.dialect),
    formats,
    hidden: Array.isArray(stored?.hidden) ? hiddenOf(stored.hidden, formats) : [],
    subpages: stored?.subpages !== false,
  };
}

/** The trust settings may keep (settings.json's `trust`, 2.10 of the plan): restricted (the default) or trusted. */
export const TRUSTS = Object.freeze(["restricted", "trusted"]);
/** What `stored` (settings.json's `trust`) says: "trusted" alone opens the network to the folder's plain pages; anything else is "restricted" (their scripts run, the network shut: stage P5's content source, read for each answer by the folder's runtime, since 文件夹设置… writes it while the server runs). */
export const trustOf = (stored) => (stored === "trusted" ? "trusted" : "restricted");


/**
 * The Markdown dialect a folder's settings keep (settings.json's `dialect`, 3.4 of the plan): { obsidian, wikilinks,
 * breaks, attachments?, vault?, detected }. Worked out from the folder as its runtime starts (server/folder-scan.mjs
 * detectDialect) and written while `detected` is not false (a later stage's settings card sets it false to keep
 * what the reader chose); none kept: CommonMark with GFM alone. `vault`: a folder of an Obsidian vault added alone (K2 of
 * the Obsidian alignment, 2026-12-16), the way up to its vault ("..", "../.." … VAULT_UP of them at most).
 */
export function dialectOf(stored) {
  const value = stored && typeof stored === "object" ? stored : {};
  return {
    obsidian: value.obsidian === true,
    wikilinks: value.wikilinks === true,
    breaks: value.breaks === true,
    ...(typeof value.attachments === "string" && value.attachments.trim() ? { attachments: value.attachments.trim() } : {}),
    ...(typeof value.vault === "string" && /^\.\.(?:\/\.\.){0,7}$/.test(value.vault) ? { vault: value.vault } : {}),
    detected: value.detected !== false,
  };
}

/**
 * Register folder `written` (added last, `added` now, a new random id) and make its data folder with settings.json (its
 * settings, when it has none). Judged under the registry's lock, on the registry as it is then (two adds at once, a folder
 * and one inside it, never both registered). Resolves to { id (its project id), root, added: true } or, for one registered
 * already (under any path naming it), { id, root, added: false }, or, for a registered folder renamed or moved (its root no
 * longer it; this folder's identity the one it was registered with), { id, root, added: false, moved: <its root before> }:
 * its root is this one from now on. A folder forgotten before comes back with its id: by its identity (moved meanwhile
 * too), else by its path when no other identity was kept for it (another folder made there since: a new id). Throws
 * { refusal } (folderRefusal's) for one that cannot be added. `collection`: a new entry registered with no column of its own,
 * that collection showing it (the migration's: collectionIn above); `show`: one registered with none given its column (its
 * `collection` taken off: { id, root, added: false, shown: true }), as 添加文件夹… and gallery folder add ask. `newId`: the tests'.
 */
export async function addFolder(written, { file = foldersFile(), now = Date.now(), newId = randomBase32Id, collection = null, show = false, ...options } = {}) {
  let done = null;
  const typed = String(written ?? "").trim().replace(/^"(.*)"$/, "$1");
  await updateFolders(async (registry) => {
    const refusal = await folderRefusal(typed, { registry, ...options });
    if (refusal && refusal.reason !== "added") throw Object.assign(new Error(refusal.reason), { refusal });
    if (refusal?.reason === "added") {
      done = { id: refusal.id, root: refusal.root, added: false };
      const hidden = show ? registry.folders.find((entry) => folderProjectId(entry.id) === refusal.id && entry.collection) : null;
      if (!hidden) return null;
      done.shown = true;
      return { ...registry, folders: registry.folders.map((entry) => (entry === hidden ? (({ collection: _, ...rest }) => rest)(entry) : entry)) };
    }
    const root = canonicalRoot(typed);
    const identity = await identityOf(root);
    // Registered, and renamed or moved since: the identity it was registered with is this folder's, its root no longer it.
    let moved = null;
    if (identity) for (const entry of registry.folders) if (entry.identity === identity && (await identityOf(entry.root)) !== identity) moved = entry;
    if (moved) {
      done = { id: folderProjectId(moved.id), root, added: false, moved: moved.root };
      return { ...registry, folders: registry.folders.map((entry) => (entry === moved ? { ...entry, root, identity } : entry)) };
    }
    // When an identity was kept, a path alone cannot tell the folder from a replacement.
    const back = (identity && registry.forgotten.find((entry) => entry.identity === identity))
      ?? registry.forgotten.find((entry) => !entry.identity && folderKey(entry.root) === folderKey(root));
    let id = back?.id ?? newId();
    while (!back && [...registry.folders, ...registry.forgotten].some((entry) => entry.id === id)) id = newId();
    done = { id: folderProjectId(id), root, added: true };
    return { ...registry, folders: [...registry.folders, { id, root, added: new Date(now).toISOString(), ...identityIn({ identity }), ...collectionIn({ collection }) }], forgotten: registry.forgotten.filter((entry) => entry !== back) };
  }, { file });
  const state = folderStateDirectory(done.id);
  await fs.mkdir(state, { recursive: true });
  const settings = path.join(state, SETTINGS_FILE);
  if (!(await fs.access(settings).then(() => true, () => false))) await writeAtomic(settings, `${JSON.stringify(DEFAULT_SETTINGS, null, 2)}\n`);
  return done;
}

/**
 * Forget registered folder `target` (its project id or a path): only the registry changes, the folder kept among the
 * forgotten (its id, for when it is added again), its state where it was. Resolves to the roots forgotten.
 */
export async function forgetFolder(target, { file = foldersFile() } = {}) {
  const named = (entry) => (isFolderId(target) ? folderProjectId(entry.id) === target : folderKey(entry.root) === folderKey(target) || folderKey(entry.root) === folderKey(real(target)));
  let forgotten = [];
  await updateFolders((registry) => {
    const leaving = registry.folders.filter(named);
    forgotten = leaving.map((entry) => entry.root);
    const when = new Date().toISOString();
    return leaving.length ? { ...registry, folders: registry.folders.filter((entry) => !named(entry)), forgotten: withForgotten(registry.forgotten, leaving, when) } : null;
  }, { file });
  return forgotten;
}

/**
 * A document's path in its folder as one key: "/" between its parts, NFC, lower case on Windows and macOS
 * (a name in another case is the same file there).
 */
export function relativeKey(relative, platform = process.platform) {
  const joined = String(relative).split(/[\\/]+/).filter(Boolean).join("/").normalize("NFC");
  return platform === "win32" || platform === "darwin" ? joined.toLowerCase() : joined;
}

import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { statePaths } from "../core/documents/state.mjs";
import { newFileId } from "../core/ids.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { canonicalRoot, folderIdentity, folderKey, readFolders, updateFolders, SETTINGS_FILE } from "../shared/folders.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { randomBase32Id } from "../shared/ids.mjs";
import { folderProjectId } from "../shared/project-id.mjs";
import { readAnnouncement } from "../shared/preview-server.mjs";
import { recordHolds } from "../shared/server-record.mjs";
import { serviceLocation } from "../shared/service-location.mjs";
import { withLock } from "../shared/file-lock.mjs";
import { SHADOW_IDS_FILE } from "./document-states.mjs";
import { MADE_FILE } from "./folder-store.mjs";
import { openRegistryStoreSync } from "./registry-store.mjs";

// The one-time move of what Gallery kept of the local folders before stage 1b (local folders were never released, so a developer's machine alone has such data, and no migration tool is offered
// for it): run as a server starts, and by a command that reads the local folders, before either reads them; done once, its
// record kept (migrations/unify-1b-folders.json), nothing of the old layout read again afterwards.
// Only by the process that holds the data folder's lease (<data>/server.lock: the server, once it listens, or a command while
// no server runs, which holds the lease for as long as the move takes: migrateAlone), so that no Gallery of before 1b and no
// second process write the old layout or the registry meanwhile. Each start looks again: an old folder's data come back (a
// Gallery of before 1b run since, which writes folders/fp-<6 hex>/ and folders.json version 1 again) is moved too, by the
// ids the record gave (its documents' already known by their paths keep theirs); what cannot be put where it goes is said.
//
// Before: folders.json version 1 ({ root, added }: an id fp-<6 hex> worked out of the path), each folder's
// folders/fp-<6 hex>/ holding docs.json (ids doc-<8> worked out of the paths), project.json, meta.json (each document's icon,
// look and CSV dialect by its doc id, the folders' icons), order.json (doc ids), search.json, ids/<doc id>.json, state/
// (history, receipts, changes, rewrites, dropped-annotations by doc id; snapshots), trash/<entry>/entry.json (doc ids),
// assets/, content.json, tmp/; the sidebar's outline columns { id: "fp-<6 hex>", folder }.
// After: folders.json version 2 (each folder a random id), its documents records of the FileRegistry's store (./registry-store.mjs:
// each a random file id, its path, format, state, created as it was born, trashed and placeholder as they were),
// folders/<folder id>/ holding settings.json, meta.json (the folders' icons alone), made.json, order.json and trash entries by file ids, assets/,
// content.json; each document's state under documents/<file id>/ (history, receipts, changes, rewrites,
// dropped-annotations, ids/versions.json, meta.json); the outline columns by the new project ids. The search index and the
// open pages' snapshots are not carried (a cache, and merge bases of pages that load again). What could not be put where it
// goes (its place taken) stays where it was and is said in the log; the old docs.json and meta.json are kept in the record's
// folder (migrations/unify-1b-folders/<folder id>/), never deleted. A folder forgotten before (its state kept, no entry in
// the registry) has no root to go by and is left as it was.
// Each step can be done again: interrupted, the next run takes up where it stopped (the ids given are in the record first).

/** The record of this move, in migrations/. */
export const FOLDERS_MIGRATION = "unify-1b-folders";
// An old folder id: fp- and the first six hex digits of the SHA-256 of its path as one key (absolute, lower case on Windows and macOS).
const oldFolderId = (root, platform = process.platform) => {
  const resolved = path.resolve(root);
  return `fp-${createHash("sha256").update(platform === "win32" || platform === "darwin" ? resolved.toLowerCase() : resolved).digest("hex").slice(0, 6)}`;
};
const OLD_FOLDER = /^fp-[0-9a-f]{6}$/;
const OLD_DOC = /^doc-[a-z][a-z0-9]{7}$/;
const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
const exists = (target) => fs.access(target).then(() => true, () => false);
const writeJson = async (file, value) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
};

/** Whether data folder `data` holds what this move takes: a registry of version 1 entries, or an old folder's data (back). */
export function needsFolderMigration({ data = dataDirectory() } = {}) {
  if (readFolders({ file: path.join(data, "folders.json") }).legacy.length > 0) return true;
  return reappeared(data).length > 0;
}
// The old folders' data folders there again (folders/fp-<6 hex>/ of a folder the record moved): a Gallery of before 1b ran since.
function reappeared(data) {
  let record = null;
  try {
    record = JSON.parse(readFileSync(path.join(data, "migrations", `${FOLDERS_MIGRATION}.json`), "utf8"));
  } catch {
    return [];
  }
  return (Array.isArray(record?.folders) ? record.folders : []).filter((each) => typeof each?.from === "string" && OLD_FOLDER.test(each.from) && existsSync(path.join(data, "folders", each.from)));
}

/**
 * The move done (migrateFolderState) by a command, only while no server runs: the data folder's lease (<data>/server.lock)
 * held meanwhile, so that a server starting waits for it. Resolves to the record, null for nothing moved (none to move, a
 * server running: the server moves it, or another process holding the lease: said, `logger.notice`, since what the command
 * reads meanwhile is the registry not moved yet, its folders not there). An error is said (`logger.warn`), never thrown.
 */
export const MOVING_SAID = "Gallery 正在把本地文件夹的数据搬到新的位置（另一个进程在搬），这次读到的本地文件夹可能不全，稍后再试。";
export async function migrateAlone({ data = dataDirectory(), logger = console } = {}) {
  if (!needsFolderMigration({ data })) return null;
  const notice = () => (logger.notice ?? logger.warn)?.(MOVING_SAID);
  if (await readAnnouncement()) {
    notice();
    return null;
  }
  const lease = path.join(path.dirname(serviceLocation().serverFile), "server.lock");
  const nonce = randomBytes(8).toString("hex");
  const mine = `${JSON.stringify({ pid: process.pid, port: null, kind: "migration", nonce, started: new Date().toISOString() })}\n`;
  await fs.mkdir(path.dirname(lease), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.writeFile(lease, mine, { flag: "wx", mode: 0o600 });
      break;
    } catch (error) {
      if (error.code !== "EEXIST" || attempt > 1) return null;
      const judged = await fs.readFile(lease, "utf8").catch(() => null);
      let owner = null;
      try { owner = JSON.parse(judged); } catch {}
      // A server's while it answers as that server, another command's while its process runs (../shared/server-record.mjs: a
      // number used again by another program holds nothing); one nobody holds taken away only while it is still the one judged.
      if (!owner || (await recordHolds(owner))) {
        notice(); // a server, or another command moving it
        return null;
      }
      if ((await fs.readFile(lease, "utf8").catch(() => null)) === judged) await fs.rm(lease, { force: true }).catch(() => {});
    }
  }
  try {
    return await migrateFolderState({ data, logger });
  } catch (error) {
    logger.warn?.(`[gallery] the local folders' data not moved: ${error.message}`);
    return null;
  } finally {
    const owner = await fs.readFile(lease, "utf8").then(JSON.parse).catch(() => null);
    if (owner?.nonce === nonce) await fs.rm(lease, { force: true }).catch(() => {});
  }
}

/**
 * The move done in data folder `data` (above), once: resolves to null when there was nothing to move, else the record
 * ({ id, at, folders: [{ root, from, to, docs: { <doc id>: <file id> }, left: [what stayed] }] }). `logger`: { info, warn };
 * `outlines`: the sidebar files whose columns are rewritten (the data folder's workbench.json: the sidebar's since the unified
 * folders; an old workspace's .gallery/outline.json is the migration's, src/migrations/, which carries what it holds).
 */
export async function migrateFolderState({ data = dataDirectory(), logger = console, outlines = null } = {}) {
  const foldersFile = path.join(data, "folders.json");
  if (!needsFolderMigration({ data })) return null;
  // migrations/ of the data folder (src/shared/gallery-paths.mjs migrationsDirectory's place).
  const recordFile = path.join(data, "migrations", `${FOLDERS_MIGRATION}.json`);
  return withLock(recordFile, async () => {
    const registry = readFolders({ file: foldersFile });
    const back = reappeared(data);
    if (!registry.legacy.length && !back.length) return null;
    const record = (await readJson(recordFile)) ?? { id: FOLDERS_MIGRATION, at: new Date().toISOString(), folders: [] };
    const saveRecord = () => writeJson(recordFile, record);
    const taken = new Set([...registry.folders, ...registry.forgotten].map((entry) => entry.id).concat(record.folders.map((entry) => entry.to)));
    for (const entry of registry.legacy) {
      const from = oldFolderId(entry.root);
      let moving = record.folders.find((each) => each.from === from && folderKey(each.root) === folderKey(entry.root));
      if (!moving) {
        let to = randomBase32Id();
        while (taken.has(to)) to = randomBase32Id();
        taken.add(to);
        moving = { root: entry.root, from, to, added: entry.added, docs: {}, left: [], done: false };
        record.folders.push(moving);
        await saveRecord();
      }
      if (!moving.done) {
        await moveFolder(data, moving, { logger, saveRecord, recordDirectory: path.join(path.dirname(recordFile), FOLDERS_MIGRATION, moving.to) });
        moving.done = true;
        await saveRecord();
      }
    }
    // An old folder's data there again (a Gallery of before 1b ran since the move): moved in as well, by the record's ids.
    for (const moving of record.folders) {
      if (!moving.done || !(await exists(path.join(data, "folders", moving.from)))) continue;
      logger.warn?.(`[gallery] ${path.join(data, "folders", moving.from)} is there again (a Gallery of before stage 1b ran since its data moved): moved in too`);
      moving.again = (moving.again ?? 0) + 1;
      const recordDirectory = path.join(path.dirname(recordFile), FOLDERS_MIGRATION, moving.to, `again-${moving.again}`);
      await moveFolder(data, moving, { logger, saveRecord, recordDirectory });
      // What could not go in (its place taken by the new layout's own) kept in the record's folder, never read again.
      const leftover = path.join(data, "folders", moving.from);
      if (await exists(leftover)) {
        await fs.mkdir(recordDirectory, { recursive: true });
        await fs.rename(leftover, path.join(recordDirectory, "left")).then(() => logger.warn?.(`[gallery] what of ${leftover} could not be moved in is kept in ${path.join(recordDirectory, "left")}`), (error) => logger.warn?.(`[gallery] ${leftover}: ${error.message}`));
      }
      await saveRecord();
    }
    // The sidebar's columns by the new ids, the old ones of no folder dropped.
    const ids = new Map(record.folders.map((each) => [each.from, folderProjectId(each.to)]));
    for (const file of outlines ?? [path.join(data, "workbench.json")]) await rewriteOutline(file, ids, logger);
    // The registry last: the legacy entries become entries of their own ids.
    await updateFolders(async (current) => {
      const legacy = current.legacy.filter((each) => !record.folders.some((moved) => moved.done && folderKey(moved.root) === folderKey(each.root)));
      const added = [];
      for (const each of current.legacy.filter((one) => !legacy.includes(one))) {
        const moved = record.folders.find((one) => folderKey(one.root) === folderKey(each.root));
        const root = canonicalRoot(each.root) ?? each.root;
        const identity = await folderIdentity(root);
        if (!current.folders.some((other) => other.id === moved.to || folderKey(other.root) === folderKey(root))) added.push({ id: moved.to, root, added: each.added, ...(identity ? { identity } : {}) });
      }
      return { folders: [...current.folders, ...added], legacy };
    }, { file: foldersFile });
    record.finished = new Date().toISOString();
    await saveRecord();
    logger.info?.(`[gallery] local folders moved to the layout of stage 1b: ${record.folders.map((each) => `${each.root} (${each.from} -> ${folderProjectId(each.to)}, ${Object.keys(each.docs).length} documents)`).join("; ")}`);
    return record;
  });
}

// Sidebar file `file` with each old folder column given its new id (`ids`: old project id -> new); a column of an old
// id no folder moved to dropped (a folder forgotten before: no column would show it).
async function rewriteOutline(file, ids, logger) {
  const text = await fs.readFile(file, "utf8").catch(() => null);
  if (text === null) return;
  let outline = null;
  try {
    outline = JSON.parse(text);
  } catch {
    return;
  }
  if (!Array.isArray(outline?.groups)) return;
  let changed = false;
  const groups = [];
  for (const group of outline.groups) {
    const old = typeof group?.folder === "string" && OLD_FOLDER.test(group.folder) ? group.folder : !group?.folder && typeof group?.id === "string" && OLD_FOLDER.test(group.id) && ids.has(group.id) ? group.id : null;
    if (!old) {
      groups.push(group);
      continue;
    }
    changed = true;
    if (ids.has(old)) groups.push({ ...group, id: ids.get(old), folder: ids.get(old) });
  }
  if (!changed) return;
  const written = await writeAtomic(file, `${JSON.stringify({ ...outline, groups }, null, 2)}\n`, { expect: text }).catch((error) => {
    logger.warn?.(`[gallery] ${file}: its local folders' columns not rewritten (${error.message})`);
    return true;
  });
  if (!written) logger.warn?.(`[gallery] ${file} changed while its local folders' columns were rewritten: they show at the end of the sidebar`);
}

// A file or folder moved where it goes, unless that place is taken (then it stays, said in `left`).
// A folder whose place holds one already is put in file by file (a document's history moved before, and versions an old
// Gallery wrote since: their names carry their time and hash, they do not meet); a file whose place holds the same bytes
// is done; one whose place holds other bytes stays, said in `left`.
async function carry(from, to, moving, logger) {
  const what = await fs.stat(from).catch(() => null);
  if (!what) return false;
  const there = await fs.stat(to).catch(() => null);
  if (there) {
    if (what.isDirectory() && there.isDirectory()) {
      for (const name of await fs.readdir(from)) await carry(path.join(from, name), path.join(to, name), moving, logger);
      await fs.rmdir(from).catch(() => {});
      return true;
    }
    if (what.isFile() && there.isFile() && (await fs.readFile(from)).equals(await fs.readFile(to))) {
      await fs.rm(from, { force: true });
      return true;
    }
    moving.left.push(from);
    logger.warn?.(`[gallery] ${from} not moved: ${to} is there already`);
    return false;
  }
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rename(from, to);
  return true;
}

// One folder's state moved (see the head of this file). Each step can be done again.
async function moveFolder(data, moving, { logger, saveRecord, recordDirectory }) {
  const oldState = path.join(data, "folders", moving.from);
  const state = path.join(data, "folders", moving.to);
  if (await exists(oldState)) {
    if (await exists(state)) {
      // Taken up again after the folder itself moved but nothing else: what is left of the old one goes in, file by file.
      for (const name of await fs.readdir(oldState)) await carry(path.join(oldState, name), path.join(state, name), moving, logger);
      await fs.rmdir(oldState).catch(() => {});
    } else {
      await fs.mkdir(path.dirname(state), { recursive: true });
      await fs.rename(oldState, state);
    }
  }
  await fs.mkdir(state, { recursive: true });
  // project.json -> settings.json.
  if (await exists(path.join(state, "project.json"))) {
    if (await exists(path.join(state, SETTINGS_FILE))) await fs.rm(path.join(state, "project.json"), { force: true });
    else await fs.rename(path.join(state, "project.json"), path.join(state, SETTINGS_FILE));
  }
  // docs.json -> the folder's records in the FileRegistry's store, and made.json; each doc id its file id (given in the record first).
  const docsFile = path.join(state, "docs.json");
  const docs = await readJson(docsFile);
  if (docs) {
    const store = openRegistryStoreSync({ data, logger });
    try {
      const known = store.read(moving.to);
      // A document whose path has a record already (one the new layout made meanwhile: data come back) keeps that id.
      const byPath = new Map([...known].map(([fileId, raw]) => [raw.relativePath, fileId]));
      for (const [docId, raw] of Object.entries(docs.docs ?? {})) {
        if (!OLD_DOC.test(docId) || moving.docs[docId]) continue;
        moving.docs[docId] = (typeof raw?.path === "string" && byPath.get(raw.path)) || newFileId();
      }
      await saveRecord();
      const put = new Map();
      for (const [docId, raw] of Object.entries(docs.docs ?? {})) {
        const fileId = moving.docs[docId];
        if (!fileId || typeof raw?.path !== "string" || !raw.path || known.has(fileId) || put.has(fileId)) continue;
        put.set(fileId, {
          relativePath: raw.path, format: typeof raw.format === "string" ? raw.format : "markdown",
          evidence: { size: null, mtimeMs: null, ino: null, dev: null, sha256: null, nativeId: null },
          state: raw.gone === true ? "missing" : "present", nativeId: null,
          created: typeof raw.born === "string" ? raw.born : new Date(0).toISOString(), revision: randomBytes(6).toString("hex"),
          ...(typeof raw.placeholder === "string" && raw.placeholder ? { placeholder: raw.placeholder } : {}),
          ...(raw.gone === true && typeof raw.trashed === "string" ? { trashed: raw.trashed } : {}),
        });
      }
      const { written } = await store.write({ put: [...put].map(([id, record]) => ({ id, shard: moving.to, record })) });
      if (!written) throw new Error("another process wrote the files' records meanwhile"); // (done again at the next start)
    } finally {
      await store.close();
    }
    if (Array.isArray(docs.dirs) && docs.dirs.length && !(await exists(path.join(state, MADE_FILE)))) await writeJson(path.join(state, MADE_FILE), { version: 1, dirs: docs.dirs });
  }
  const fileOf = (docId) => moving.docs[docId] ?? null;
  // Each document's state: state/<kind>/<doc id>/ -> documents/<file id>/<kind>/; ids/<doc id>.json -> documents/<file id>/ids/versions.json.
  const kinds = { history: "history", changes: "changes", receipts: "receipts", rewrites: "rewrites", "dropped-annotations": "droppedAnnotations" };
  for (const [folder, kind] of Object.entries(kinds)) {
    const from = path.join(state, "state", folder);
    for (const docId of await fs.readdir(from).catch(() => [])) {
      const fileId = fileOf(docId);
      if (fileId) await carry(path.join(from, docId), statePaths(data, fileId)[kind], moving, logger);
    }
  }
  for (const name of await fs.readdir(path.join(state, "ids")).catch(() => [])) {
    const fileId = fileOf(name.replace(/\.json$/, ""));
    if (fileId) await carry(path.join(state, "ids", name), path.join(statePaths(data, fileId).ids, SHADOW_IDS_FILE), moving, logger);
  }
  // meta.json: each document's own (icon, look, CSV dialect) to its documents/<file id>/meta.json; the folders' icons stay.
  const metaFile = path.join(state, "meta.json");
  const meta = await readJson(metaFile);
  if (meta && meta.docs && Object.keys(meta.docs).length) {
    await fs.mkdir(recordDirectory, { recursive: true });
    if (!(await exists(path.join(recordDirectory, "meta.json")))) await fs.copyFile(metaFile, path.join(recordDirectory, "meta.json"));
    for (const [docId, own] of Object.entries(meta.docs)) {
      const fileId = fileOf(docId);
      const target = fileId && statePaths(data, fileId).meta;
      if (!target || !own || typeof own !== "object") continue;
      const wanted = { version: 1, ...own };
      if (await exists(target)) {
        // One a run cut short wrote already (the same) is done; one that says otherwise is left, said.
        if (JSON.stringify(await readJson(target)) !== JSON.stringify(wanted)) moving.left.push(`${metaFile} (${docId})`);
      } else await writeJson(target, wanted);
    }
    await writeJson(metaFile, { version: 1, ...(meta.dirs && Object.keys(meta.dirs).length ? { dirs: meta.dirs } : {}) });
  }
  // order.json and the trash's entries: doc ids -> file ids.
  const orderFile = path.join(state, "order.json");
  const order = await readJson(orderFile);
  if (order?.dirs) {
    let changed = false;
    for (const own of Object.values(order.dirs)) if (Array.isArray(own?.docs)) {
      const next = own.docs.map((docId) => fileOf(docId) ?? docId);
      if (next.some((each, at) => each !== own.docs[at])) changed = true;
      own.docs = next;
    }
    if (changed) await writeJson(orderFile, order);
  }
  for (const entryId of await fs.readdir(path.join(state, "trash")).catch(() => [])) {
    const entryFile = path.join(state, "trash", entryId, "entry.json");
    const entry = await readJson(entryFile);
    if (!Array.isArray(entry?.docs) || !entry.docs.some((doc) => OLD_DOC.test(doc?.id ?? ""))) continue;
    entry.docs = entry.docs.map((doc) => ({ ...doc, id: fileOf(doc.id) ?? doc.id }));
    await writeJson(entryFile, entry);
  }
  // What is not carried: the search index (a cache, built again), the open pages' snapshots (merge bases of pages that load again).
  await fs.rm(path.join(state, "search.json"), { force: true });
  await fs.rm(path.join(state, "state", "snapshots"), { recursive: true, force: true });
  // Folders left empty go; docs.json last (kept in the record's folder), so that a run cut short gives the same ids again.
  for (const folder of [...Object.keys(kinds).map((each) => path.join(state, "state", each)), path.join(state, "state"), path.join(state, "ids")]) await fs.rmdir(folder).catch(() => {});
  if (docs) {
    await fs.mkdir(recordDirectory, { recursive: true });
    if (!existsSync(path.join(recordDirectory, "docs.json"))) await fs.rename(docsFile, path.join(recordDirectory, "docs.json"));
    else await fs.rm(docsFile, { force: true });
  }
}

// The FileRegistry as 0.5.3 had it, kept unchanged but for the paths it imports from (docs/testing.md "The registry held to its reference"):
// what tests/registry-oracle.mjs holds the registry of now to. Never edited: a judgment meant to change is changed in src/ and said in that file.
import { createHash, randomBytes } from "node:crypto";
import { constants, copyFileSync, readFileSync, readdirSync, renameSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { CONTENT_EVIDENCE_MIN, CROSS_RECENT, FILE_STATES, FOLDERS_SHARDS, LOOSE_SHARD, REGISTRY_FILE, REGISTRY_VERSION, evidenceOf, matchFiles, mergedEvidence, nativeIdIn, shardOf } from "./registry.mjs";
import { makePlace } from "../../../src/core/documents/place.mjs";
import { isFileId, isFolderId as isBareFolderId, nativeIdOf, newFileId } from "../../../src/core/ids.mjs";
import { writeAtomic } from "../../../src/shared/files.mjs";
import { folderEntry, folderRoot, rootReplaced } from "../../../src/shared/folders.mjs";
import { dataDirectory } from "../../../src/shared/gallery-paths.mjs";
import { withLock } from "../../../src/shared/file-lock.mjs";
import { folderPageIndex } from "../../../src/shared/page-links.mjs";
import { bareFolderId, folderProjectId, isFolderId } from "../../../src/shared/project-id.mjs";
import { fileReferences } from "../../../src/server/file-references.mjs";

// The FileRegistry (src/core/documents/registry.mjs is its contract, matchFiles there its rules of who a file is;
// docs/folders.md "The FileRegistry"): who each file this
// machine manages is, and where it is now. Stage 1b. The one source of a file's identity: a folder's documents, their
// history, review, notes, icons and order go by the file id it gives.
//
// On disk, in the data folder: one shard a registered folder (folders/<folder id>/files.json) and one for files opened by
// themselves (loose/files.json), each { version: 1, files: { <file id>: record } }, read as it is first asked for (load()
// reads them all) and written whole under its lock (<shard>.lock, src/shared/file-lock.mjs withLock: held by a
// process that runs, never taken from it), read again first when another process wrote it since; written only over the
// text it read (a write that finds another there reads it again and makes its change again), synced to the disk before it
// is renamed over; the version a process first replaces kept beside it (files.json.prev: once a process, not at each
// write, so that an autosave of a large folder writes the shard once). A change of where a file is, of its state or
// of what it is, is written at once; a change of its evidence alone (a read of its content) is kept in memory and written
// within EVIDENCE_FLUSH ms, and as the registry closes; Gallery's own write of a file (written()) at once. A shard that does
// not read is set aside beside it (files.json.unread-<time>), its previous version read instead, or, with none, its
// folder's files found again as new ones, said in the log.
//
// A record is the contract's FileRecord, and three fields of a local folder's besides: `placeholder` (the path 新建 made it
// at, while its name is that one: its first title may rename it once), `trashed` (the entry of the folder's own trash that
// holds it; its state "missing") and `missingSince` (when it was last found gone: "missing" or "pending").
//
// Paths are compared as they are spelled (NFC and NFD, two cases, two files), but for a lookup by a path in another case
// (at()) in a folder whose disk takes either (probed once a folder: one of its names looked up in another case).
//
// How a file is told (reconcile; 6.1: evidence that agrees inherits a record, else a new file and the old record kept):
//   - A file at the path of a present record is that file (verdict "same"; "replaced" when its inode changed: a program
//     that saves by writing a new file over the old one), unless both carry a Native ID and the two differ: another
//     Gallery document there now (同名不同文件), a new record, the old one "missing". The content of a file whose size,
//     time or inode changed is read where its record has a Native ID or it is an .html, so that this is seen.
//   - A file at a path no present record holds: a path Gallery said it brings a document back to (arriving) or moves one
//     to (expected) is that document; else matchFiles (the contract) tells it among the records gone in this batch and
//     those missing or pending from before (the folder's trash aside), one to one both ways. Matched: the record moves
//     there (verdict "moved", or "same" when it came back to its own path), a new location revision. Unsure: nothing
//     inherited, the file a new record (verdict "pending"), the records it might be "pending" (待确认). Else "new".
//   - A record whose file is not where it was and that matched nothing is "missing": kept, its history and notes under its
//     file id, for recovery; a candidate from then on by its inode (with its size and time), its Native ID, its content at
//     its own path, and its path (for PATH_KEPT, the contract's). One missing MISSING_KEPT ms that has nothing kept under
//     its file id (the DocumentStateStore's) is dropped from its shard by a full read of its folder; one with something
//     kept stays. A collection (stage 3b) that names a file by its file id must count as something kept, or show the file
//     missing: a dropped record's id names nothing.
//   - A folder whose root is another folder now than the one registered (src/shared/folders.mjs rootReplaced: renamed away
//     and another made at its path) is not taken at all: its column asks whether to join it back or add it again.
//   - A folder whose root is not there (a drive away) gives no record up; nor does a listing for the subfolders it says it
//     did not read whole (`partial`: a folder it may not read, those past the scan's limit; "" the whole folder), whose
//     records stay as they were until they read again; elsewhere a listing is taken as it is.
// Opening never writes the file; a file id is never made of a path or a Native ID.

/** A change of evidence alone is written within this many ms (and as the registry closes). */
export const EVIDENCE_FLUSH = 5000;
/** A shard read is looked at again for another process's write at most this often (ms); a change always looks first. */
const FRESH_EVERY = 1000;
/** The files read at most in one batch to tell a file by its content (reconcile's readOf). */
export const READS_AT_MOST = 200;
/** How long a record stays "missing" with nothing kept under its file id before a full read of its folder drops it (ms). */
export const MISSING_KEPT = 30 * 24 * 60 * 60 * 1000;
/** How many times a change is made again on a shard another process wrote under it (its lock taken: a hung holder). */
const WRITE_TRIES = 5;
/** The records syncOrigins looks at between two turns of the event loop (documents/ read once: a few ms of them). */
const ORIGINS_SLICE = 2000;
/** The same when documents/ did not read and each record is asked of the disk (an existsSync each, about 20 µs). */
const ORIGINS_SLICE_DISK = 500;

const goodTime = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : new Date(0).toISOString());
const newRevision = () => randomBytes(6).toString("hex");
/** A path as one key, as it is spelled: "/" between its parts. */
const exactKey = (relativePath) => String(relativePath).split(/[\\/]+/).filter(Boolean).join("/");
/** A path as a disk that takes either case reads it (macOS's normalisation too): what at() falls back to. */
const foldKey = (relativePath, platform) => (platform === "darwin" ? exactKey(relativePath).normalize("NFC") : exactKey(relativePath)).toLowerCase();

/**
 * The evidence a stat gives of a file (`stat`: fs.stat's with { bigint: true }, exact inodes): size, time (ms, as a number
 * with its fraction), inode and device as strings (an inode of 0, which some disks give, is none), its time of making in
 * ns as a string (none where the disk keeps none: Node gives 0 there).
 */
export function statEvidence(stat) {
  if (!stat) return evidenceOf({});
  const big = typeof stat.ino === "bigint";
  const mtimeMs = big ? Number(stat.mtimeNs) / 1e6 : stat.mtimeMs;
  const ino = String(stat.ino);
  const birth = big ? stat.birthtimeNs : Math.round((stat.birthtimeMs ?? 0) * 1e6);
  return evidenceOf({ size: Number(stat.size), mtimeMs, ino: ino === "0" ? null : ino, dev: String(stat.dev), birthtimeNs: birth && String(birth) !== "0" ? String(birth) : null });
}

/** The evidence of the file at `file` now (fs.stat, exact), or null where there is none. */
export async function evidenceAt(file) {
  const stat = await fs.stat(file, { bigint: true }).catch(() => null);
  return stat?.isFile() ? statEvidence(stat) : null;
}

// What of an HTML file's bytes its identity is read in (src/core/documents/identity.mjs nativeIdIn): its head whole, however long
// (a <style> of more than 64 KiB before its gallery:id: the recheck's low 5), and 256 KiB after it, where its main starts.
function identityText(bytes) {
  const ends = ["</head", "</HEAD", "<body", "<BODY"].map((mark) => bytes.indexOf(mark)).filter((at) => at >= 0);
  const headEnd = ends.length ? Math.min(...ends) : Math.min(bytes.length, 2_000_000);
  return bytes.subarray(0, Math.min(bytes.length, headEnd + 256 * 1024)).toString("utf8");
}

/** The content evidence of `bytes` (a file read whole): its SHA-256, its size, and the Native ID of an HTML file's. */
export function contentEvidence(bytes, relativePath = "") {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const nativeId = /\.html?$/i.test(relativePath) ? nativeIdIn(identityText(Buffer.from(bytes))) : null;
  return { sha256, nativeId, size: bytes.length };
}

// The contract's pure parts, where the tests and the probes of before looked for them.
export { matchFiles, mergedEvidence, nativeIdIn };

/**
 * Whether the names of folder `root` are told apart by case: one of its names with letters looked up in the other case
 * (the same file: no; nothing there, or another file: yes). Null where it cannot be told (no such name, unreadable).
 */
export function probeCase(root) {
  const swap = (name) => [...name].map((character) => (character === character.toLowerCase() ? character.toUpperCase() : character.toLowerCase())).join("");
  let names;
  try {
    names = readdirSync(root);
  } catch {
    return null;
  }
  for (const name of names) {
    const other = swap(name);
    if (other === name) continue;
    if (names.includes(other)) return true;
    try {
      const mine = statSync(path.join(root, name), { bigint: true });
      const theirs = statSync(path.join(root, other), { bigint: true });
      return !(mine.ino === theirs.ino && mine.dev === theirs.dev);
    } catch (error) {
      if (error.code === "ENOENT") return true;
    }
  }
  return null;
}

// A record as a shard keeps it, made whole: the contract's fields and the three of a folder's; null for one that is none.
function recordOf(fileId, raw, folderId) {
  if (!isFileId(fileId) || !raw || typeof raw !== "object" || typeof raw.relativePath !== "string" || !raw.relativePath) return null;
  const record = {
    fileId, folderId, relativePath: raw.relativePath, format: typeof raw.format === "string" ? raw.format : null,
    evidence: evidenceOf(raw.evidence ?? {}), state: FILE_STATES.includes(raw.state) ? raw.state : "missing",
    nativeId: nativeIdOf(raw.nativeId), created: goodTime(raw.created), revision: typeof raw.revision === "string" && raw.revision ? raw.revision : newRevision(),
  };
  if (typeof raw.placeholder === "string" && raw.placeholder) record.placeholder = raw.placeholder;
  if (typeof raw.trashed === "string" && raw.trashed) record.trashed = raw.trashed;
  // A file opened by its path where the folder's scan does not reach (A3: a dot folder, node_modules, .gitignore's, the settings'
  // exclusions; a format registered only when opened): its record kept, never listed (the folder store's list passes it by).
  if (raw.explicit === true) record.explicit = true;
  if (record.state !== "present" && typeof raw.missingSince === "string" && Number.isFinite(Date.parse(raw.missingSince))) record.missingSince = raw.missingSince;
  // 3p: a file put in the system's recycle bin by Gallery (when), the records merged into this one (their ids resolve to it),
  // the candidates the reader said are not this record's file (待确认: never offered again).
  if (record.state !== "present" && typeof raw.recycled === "string" && Number.isFinite(Date.parse(raw.recycled))) record.recycled = raw.recycled;
  const ids = (value) => (Array.isArray(value) ? [...new Set(value.filter((each) => isFileId(each) && each !== fileId))] : []);
  if (ids(raw.merged).length) record.merged = ids(raw.merged);
  if (ids(raw.declined).length) record.declined = ids(raw.declined);
  return record;
}
const copyOf = (record) => (record ? Object.freeze({ ...record, evidence: evidenceOf(record.evidence), ...(record.merged ? { merged: Object.freeze([...record.merged]) } : {}), ...(record.declined ? { declined: Object.freeze([...record.declined]) } : {}) }) : null);
const stored = ({ fileId: _, folderId: __, ...rest }) => rest;
// Whether a record and evidence read of the file at its path name two documents (the reviews' M2, the user's rule of 2026-12-07):
// another Native ID than the record's that another record of the folder (`shard`) has, or the inode of another one of its
// records: two files swapped, another one moved here. A Native ID no other record has is this file's still (an Agent's rewrite
// with another UUID, a made-up one): taken, never a split.
// The rule (the coordinator's of 2026-12-07, on the recheck): the file at a record's path is that record's when its inode is
// the record's (written over in place, whatever it says now); else it is another record's only where that record has left
// its own place (`away(other)`: no file at its path, or another file there: it really moved here) and the file carries its
// Native ID or its inode. Another record still where it was (an Agent writing b.html after a.html, a's Native ID with it) or
// missing from before (a document deleted last week taken as a template) never takes it: the path's own record does, its
// Native ID taken (two files of one Native ID in a folder are allowed: copies are so). A record whose own Native ID is
// unknown is held to this the same (the recheck's mid 1: a document of none swapped with one of one).
const inodeOf = (evidence) => (evidence?.ino && evidence?.dev ? `${evidence.dev}:${evidence.ino}` : null);
const conflicts = (record, evidence, shard = null, away = () => false) => {
  if (!shard || !evidence) return false;
  const inode = inodeOf(evidence);
  if (inode && inode === inodeOf(record.evidence)) return false; // the same file, written over in place
  const theirs = nativeIdOf(evidence.nativeId);
  const mine = record.nativeId ?? record.evidence.nativeId;
  const others = [...shard.records.values()].filter((other) => other.fileId !== record.fileId && !other.trashed && other.state === "present");
  if (theirs && theirs !== mine && others.some((other) => (other.nativeId ?? other.evidence.nativeId) === theirs && away(other))) return true;
  return Boolean(inode && others.some((other) => inodeOf(other.evidence) === inode && away(other)));
};

/**
 * A FileRegistry of data folder `data` (the contract's interface, src/core/documents/registry.mjs, and what a folder's
 * runtime asks besides: records, reconcile, touch, written, update, flush, close). `rootOf(folderId)`: a registered folder's
 * root (the FolderRegistry's, src/shared/folders.mjs folderRoot); `states`: the DocumentStateStore forget() hands what is
 * kept of a file to, and which says whether a missing record has anything kept (./document-states.mjs); `logger`: { warn };
 * `replaced(folderId)`: whether a folder's root is another folder now than the one registered (rootReplaced of its entry);
 * `platform`, `now`, `newId`, `probe` (probeCase's): the tests'.
 */
export function createFileRegistry({ data = dataDirectory(), rootOf = (folderId) => folderRoot(folderId), states = null, logger = console, platform = process.platform, now = () => Date.now(), newId = () => newFileId(), probe = probeCase, replaced = (folderId) => rootReplaced(folderEntry(folderId)), referenced = null } = {}) {
  // Whether something names file `fileId` by its id (a favorite; stage 3b's collections): a record "missing" for
  // MISSING_KEPT that is referenced stays, as one with something kept does (./file-references.mjs: read once a full read); named by
  // an id it merged (merge, decide: a collection's reference keeps the id it was added by, resolve() follows it) the same.
  const referencesNow = () => {
    if (referenced) return referenced;
    const named = fileReferences({ data });
    return (fileId) => named.has(fileId);
  };
  const shards = new Map(); // shard key ("" loose, else the folder id) -> { file, records, byKey, byFold, stamp, text, signed, dirty, queue, checked, folds }
  const where = new Map(); // file id -> its shard's key
  let timer = null;
  let closed = false;

  const shardKey = (folderId) => (folderId === null || folderId === undefined ? "" : String(folderId));
  // A folder's root as the runtime that opened it said it (knowRoot: a folder of a test, or one the FolderRegistry has not yet
  // written), else the FolderRegistry's.
  const roots = new Map();
  const rootFor = (key) => roots.get(key) ?? rootOf(key);
  // Whether record `other` has left its own place (leftPlace): no file at its path, or a file there of another inode than the one it
  // knows (it moved: the file that is its own is elsewhere). A record of no inode known is where its file is.
  const leftPlace = (other) => {
    const key = shardKey(other.folderId);
    const root = key === "" ? "" : rootFor(key);
    if (key !== "" && !root) return false;
    try {
      const stat = statSync(key === "" ? other.relativePath : path.join(root, ...other.relativePath.split("/")), { bigint: true });
      if (!stat.isFile()) return true;
      const known = inodeOf(other.evidence);
      return Boolean(known && known !== `${stat.dev}:${stat.ino}`);
    } catch {
      return true;
    }
  };
  // Whether record `record` of shard `key` has its file where it says (a loose file's path is absolute).
  const fileThere = (key, record) => {
    if (!record || record.state !== "present") return false;
    const root = key === "" ? "" : rootFor(key);
    if (key !== "" && !root) return false;
    try {
      return statSync(key === "" ? record.relativePath : path.join(root, ...record.relativePath.split("/"))).isFile();
    } catch {
      return false;
    }
  };
  const shardFile = (key) => path.join(data, ...shardOf(key === "" ? null : key).split("/"));
  const stampOf = (file) => {
    try {
      const stat = statSync(file);
      return `${stat.size}:${stat.mtimeMs}`;
    } catch {
      return "none";
    }
  };
  const aliases = new Map(); // a file id merged into another (3p) -> the record's id that merged it
  let addressIndex = null;
  const indexed = (shard) => {
    addressIndex = null;
    shard.byKey.clear();
    shard.byFold.clear();
    for (const record of shard.records.values()) {
      for (const old of record.merged ?? []) aliases.set(old, record.fileId);
      if (record.state !== "present" || record.trashed) continue;
      shard.byKey.set(exactKey(record.relativePath), record.fileId);
      const fold = foldKey(record.relativePath, platform);
      if (!shard.byFold.has(fold)) shard.byFold.set(fold, new Set());
      shard.byFold.get(fold).add(record.fileId);
    }
  };
  // What a change compares to say whether its shard is written: each record's fields but its evidence (a change of that is `dirty`).
  const signature = (shard) => JSON.stringify([...shard.records.values()].map((record) => [record.fileId, record.folderId, record.relativePath, record.format, record.state, record.nativeId, record.revision, record.placeholder ?? null, record.trashed ?? null, record.missingSince ?? null, record.recycled ?? null, record.merged ?? null, record.declined ?? null, record.explicit ?? null]));
  // ② of the file tree's plan (0.5.2; docs/folders.md "The tree's index"): each shard counts the changes of its records' fields but
  // their evidence (`structure`: each time its signature is another than the one it last counted), so that what lists the folder
  // (the runtime's tree index) reads its records again only once they changed. Counted as a change takes them in (before it is
  // written: what reads the records meanwhile already sees them), as they are read again from the file (another process wrote it),
  // and as a record is taken out of the shard by another's read (shardFor: a move across folders cut short).
  const restructured = (shard, signed) => {
    if (signed === shard.shaped) return;
    shard.shaped = signed;
    shard.structure += 1;
  };
  // The records shard `key`'s file holds now ({ records: Map, text: what was read, null for no file }); one that does not
  // read set aside (said), its previous version put back in its place where that reads.
  function readShard(key, file) {
    const parsed = (text) => {
      try {
        const value = JSON.parse(text);
        return value && typeof value === "object" && value.files && typeof value.files === "object" ? value : null;
      } catch {
        return null;
      }
    };
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return { records: new Map(), text: null };
      throw error;
    }
    let value = parsed(text);
    if (!value) {
      // Kept beside, never written over; its previous version (files.json.prev) put back where that reads.
      const aside = `${file}.unread-${now()}`;
      try {
        renameSync(file, aside);
      } catch {}
      text = null;
      let previous = null;
      try {
        previous = readFileSync(`${file}.prev`, "utf8");
      } catch {}
      value = previous === null ? null : parsed(previous);
      if (value) {
        try {
          copyFileSync(`${file}.prev`, file, constants.COPYFILE_EXCL);
          text = previous;
        } catch {}
      }
      // None to read: its records made again of what each file with something kept says of where it was (origin.json,
      // 3p): "missing" at their paths, so that the folder read again gives them back by their paths and Native IDs.
      const recovered = value ? null : recoveredRecords(key);
      logger.warn?.(`[gallery] ${file} does not read: set aside as ${path.basename(aside)}, ${value ? "its previous version (files.json.prev) read instead" : recovered.size ? `${recovered.size} of its records made again of their origin.json, the rest of its files found again as new ones` : "its folder's files are found again as new ones"}`);
      if (!value) return { records: recovered, text: null };
    }
    const records = new Map();
    const folderId = key === "" ? null : key;
    for (const [fileId, raw] of Object.entries(value.files)) {
      const record = recordOf(fileId, raw, folderId);
      if (record) records.set(fileId, record);
    }
    return { records, text };
  }
  // Shard `key`, read the first time it is asked for, and again when another process wrote it (looked at once a second at most).
  function shardFor(key) {
    let shard = shards.get(key);
    if (shard) {
      if (now() - shard.checked > FRESH_EVERY) {
        shard.checked = now();
        fresh(shard);
      }
      return shard;
    }
    const file = shardFile(key);
    const stamp = stampOf(file);
    const { records, text } = readShard(key, file);
    shard = { key, file, records, byKey: new Map(), byFold: new Map(), stamp: text === null ? stampOf(file) : stamp, text, signed: "", dirty: new Set(), queue: Promise.resolve(), checked: now(), folds: undefined, prevKept: false, structure: 1, shaped: null };
    for (const [fileId, record] of shard.records) {
      // A file id in two shards (a move across folders cut short): the one whose file is there keeps it (the reviews' L6), the
      // one first read where both or neither are.
      if (where.has(fileId) && where.get(fileId) !== key) {
        const other = shards.get(where.get(fileId));
        if (other && fileThere(key, record) && !fileThere(other.key, other.records.get(fileId))) {
          other.records.delete(fileId);
          other.structure += 1;
          where.set(fileId, key);
        } else shard.records.delete(fileId);
      } else where.set(fileId, key);
    }
    shard.signed = signature(shard);
    shard.shaped = shard.signed;
    indexed(shard);
    shards.set(key, shard);
    return shard;
  }
  // Shard `key` read again when another process wrote it since (its stamp changed; `force`: whatever its stamp): its records as
  // the file has them, a change of evidence kept here and not written yet laid over a record still where it was.
  function fresh(shard, force = false) {
    const stamp = stampOf(shard.file);
    if (!force && stamp === shard.stamp) return;
    const kept = new Map([...shard.dirty].map((fileId) => [fileId, shard.records.get(fileId)]).filter(([, record]) => record));
    const { records, text } = readShard(shard.key, shard.file);
    for (const [fileId, mine] of kept) {
      const theirs = records.get(fileId);
      if (theirs && theirs.relativePath === mine.relativePath && theirs.state === mine.state) {
        theirs.evidence = mergedEvidence(theirs.evidence, mine.evidence);
        if (mine.nativeId) theirs.nativeId = mine.nativeId; // what this process read or wrote last is the file's (M2)
      } else shard.dirty.delete(fileId);
    }
    for (const fileId of shard.records.keys()) if (!records.has(fileId) && where.get(fileId) === shard.key) where.delete(fileId);
    for (const fileId of records.keys()) where.set(fileId, shard.key);
    shard.records = records;
    shard.text = text;
    shard.stamp = text === null ? stampOf(shard.file) : stamp;
    shard.signed = signature(shard);
    restructured(shard, shard.signed);
    indexed(shard);
  }
  // The shard written whole over the text it was read as (false: another text there, nothing written), synced, renamed over;
  // the version this process first replaces kept beside (files.json.prev), once.
  async function writeShard(shard, signed) {
    const files = Object.fromEntries([...shard.records].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([fileId, record]) => [fileId, stored(record)]));
    const text = `${JSON.stringify({ version: REGISTRY_VERSION, files }, null, 1)}\n`;
    await fs.mkdir(path.dirname(shard.file), { recursive: true });
    if (shard.text !== null && !shard.prevKept) {
      await fs.writeFile(`${shard.file}.prev`, shard.text).catch(() => {});
      shard.prevKept = true;
    }
    if (!(await writeAtomic(shard.file, text, { expect: shard.text, sync: true }))) return false;
    shard.text = text;
    shard.stamp = stampOf(shard.file);
    shard.signed = signed;
    shard.dirty.clear();
    return true;
  }
  // `task(shard)` run on shard `key`, one at a time in this process and under its lock across processes, the shard read
  // again first when another process wrote it; written after when it changed (or evidence is waiting), over the text read:
  // another there (written under it, its lock taken from a hung holder), read again and `task` run again.
  function change(key, task) {
    const shard = shardFor(key);
    const run = shard.queue.then(() => withLock(shard.file, async () => {
      for (let tries = 0; ; tries++) {
        fresh(shard, tries > 0);
        const before = shard.signed;
        let answer;
        try {
          answer = await task(shard);
        } catch (error) {
          restructured(shard, signature(shard)); // a task that changed records before it threw: they are as it left them
          throw error;
        }
        indexed(shard);
        const after = signature(shard);
        restructured(shard, after);
        if (!shard.dirty.size && after === before) return answer;
        const touched = new Set(shard.dirty);
        if (await writeShard(shard, after)) {
          void syncOrigins(shard, touched).catch(() => {});
          return answer;
        }
        if (tries + 1 >= WRITE_TRIES) throw new Error(`${shard.file} kept changing while it was written: try again.`);
        logger.warn?.(`[gallery] ${shard.file} was written by another process meanwhile: read again, the change made again`);
      }
    }));
    shard.queue = run.catch(() => {});
    return run;
  }
  const scheduleFlush = () => {
    if (timer || closed) return;
    timer = setTimeout(() => {
      timer = null;
      void flush().catch((error) => logger.warn?.(`[gallery] the file registry's evidence not written: ${error.message}`));
    }, EVIDENCE_FLUSH);
    timer.unref?.();
  };
  async function flush() {
    clearTimeout(timer);
    timer = null;
    await Promise.all([...shards.values()].filter((shard) => shard.dirty.size).map((shard) => change(shard.key, () => {})));
  }
  // Whether the disk of shard `shard`'s folder takes a name in either case (probed once; a loose file's: the platform's).
  const folds = (shard) => {
    if (shard.folds === undefined) {
      const root = shard.key === "" ? null : rootOf(shard.key);
      const sensitive = root ? probe(root) : null;
      shard.folds = sensitive === null ? platform === "win32" || platform === "darwin" : !sensitive;
    }
    return shard.folds;
  };
  // The present record at `relativePath`: as it is spelled; else, where the disk takes either case (`fold`), the one record
  // whose path is it in another case.
  const recordAt = (shard, relativePath, { fold = true } = {}) => {
    const fileId = shard.byKey.get(exactKey(relativePath));
    if (fileId) return shard.records.get(fileId) ?? null;
    if (!fold || !folds(shard)) return null;
    const alike = shard.byFold.get(foldKey(relativePath, platform));
    return alike?.size === 1 ? shard.records.get([...alike][0]) ?? null : null;
  };
  // `wanted`: a file id asked for (the migration tool's, src/migrations: the id its plan wrote down), taken when no record has it.
  const make = (shard, { relativePath, evidence = null, format = null, placeholder = false, created = null, wanted = null, explicit = false }) => {
    let fileId = isFileId(wanted) && !where.has(wanted) ? wanted : newId();
    while (where.has(fileId)) fileId = newId();
    const given = evidenceOf(evidence ?? {});
    const record = {
      fileId, folderId: shard.key === "" ? null : shard.key, relativePath, format, evidence: given, state: "present",
      nativeId: nativeIdOf(given.nativeId), created: created ?? new Date(now()).toISOString(), revision: newRevision(),
      ...(placeholder ? { placeholder: relativePath } : {}),
      ...(explicit ? { explicit: true } : {}),
    };
    shard.records.set(fileId, record);
    where.set(fileId, shard.key);
    // A record not there that held the path gives it up (it keeps the path it had, for recovery; the index is the present one's).
    shard.byKey.set(exactKey(relativePath), fileId);
    return record;
  };
  // A record's evidence taken in (a change of it marks the record to be written: its shard's `dirty`). Its Native ID is never
  // written over: evidence of another (another document at its path) is not taken, false said.
  const take = (record, evidence, { adopt = false } = {}) => {
    if (!evidence) return true;
    if (!adopt && conflicts(record, evidence, shards.get(shardKey(record.folderId)), leftPlace)) return false;
    const before = JSON.stringify(record.evidence);
    record.evidence = mergedEvidence(record.evidence, evidence);
    // A Native ID read that no other record has (or Gallery's own write, `adopt`): the file's from now on.
    const read = nativeIdOf(evidence.nativeId);
    if (read && read !== record.nativeId) record.nativeId = read;
    else if (!record.nativeId && record.evidence.nativeId) record.nativeId = record.evidence.nativeId;
    if (JSON.stringify(record.evidence) !== before) shards.get(shardKey(record.folderId))?.dirty.add(record.fileId);
    return true;
  };
  const gone = (record, state = "missing") => {
    record.state = state;
    record.missingSince ??= new Date(now()).toISOString();
  };
  const moveTo = (record, relativePath) => {
    if (record.relativePath === relativePath && record.state === "present") return;
    if (record.placeholder && record.placeholder !== relativePath) delete record.placeholder;
    record.relativePath = relativePath;
    record.state = "present";
    delete record.trashed;
    delete record.recycled;
    delete record.missingSince;
    record.revision = newRevision();
  };
  // Another Gallery document at the path of present record `record` (its evidence read there, its Native ID not the
  // record's): the record "missing" (its path kept, for recovery; requests by its id refused: no place), a new one there.
  const split = (shard, record, evidence) => {
    gone(record);
    logger.warn?.(`[gallery] ${record.relativePath}: another Gallery document there now (another Native ID): a new file, the one known before kept as missing`);
    return make(shard, { relativePath: record.relativePath, evidence, format: record.format });
  };
  // Which shard holds file `fileId`: every shard read first when none read so far does (load()'s, once).
  let loadedAll = false;
  const loadAll = () => {
    loadedAll = true;
    for (const name of readdirSafe(path.join(data, FOLDERS_SHARDS))) if (isBareFolderId(name) || /^[\w-]+$/.test(name)) shardFor(name);
    shardFor("");
  };
  const keyOfId = (fileId) => {
    if (!where.has(fileId) && !loadedAll && isFileId(fileId)) loadAll();
    return where.get(fileId);
  };
  const shardOfId = (fileId) => (keyOfId(fileId) !== undefined ? shardFor(keyOfId(fileId)) : null);
  // Whether folder `folderId`'s root is a folder now (none registered: not to be told, taken as there).
  const rootThere = async (folderId) => {
    if (folderId === null) return true;
    const root = rootOf(folderId);
    if (!root) return true;
    return fs.stat(root).then((stat) => stat.isDirectory(), () => false);
  };

  // documents/<file id>/origin.json (3p, F2's L4: ./document-states.mjs origin): where each file Gallery keeps something of
  // is (its folder id, its path, its Native ID, its folder's root), so that a shard that does not read, or a data folder
  // taken to another machine, finds its records again (recoveredRecords, recover). Written after its shard is, for a record
  // whose place or Native ID changed since this process last looked (or whose evidence a write of the shard took in: a
  // commit, which keeps its history first), and only where something is kept of the file (states.has): never a folder made
  // for a file of no history. Each record looked at once a place (a large folder's shard written at each evidence flush never
  // looks at its thousands of files again); one whose state comes later has its origin.json at its next write or move.
  // A pass reads documents/ once as it starts (states.keptIds) and asks has() with what it read: a record of no folder there is
  // passed without a look at the disk (052-ft5-origins: 160,000 existsSync in a row were 3.3 s of a large folder's first
  // read); a folder made there after it started is one whose state came later. documents/ that does not read: each record
  // asked of the disk, as before. The loop lets the event loop turn every ORIGINS_SLICE records (ORIGINS_SLICE_DISK when it
  // asks the disk), each record taken as the shard holds it then (a change made meanwhile is the one looked at).
  const origins = new Map(); // file id -> the origin last looked at (its JSON)
  async function syncOrigins(shard, touched = new Set()) {
    if (!states?.origin) return;
    const root = shard.key === "" ? null : rootFor(shard.key) ?? null;
    const read = states.keptIds ? await Promise.resolve().then(() => states.keptIds()).catch(() => null) : null;
    const kept = read instanceof Set ? read : null;
    const slice = kept ? ORIGINS_SLICE : ORIGINS_SLICE_DISK;
    let count = 0;
    for (const fileId of [...shard.records.keys()]) {
      if (++count % slice === 0) await new Promise((resolve) => setImmediate(resolve));
      const record = shard.records.get(fileId);
      if (!record) continue;
      const origin = { folderId: record.folderId, relativePath: record.relativePath, nativeId: record.nativeId ?? null, root, recycled: record.recycled ?? null };
      const key = JSON.stringify(origin);
      if (origins.get(record.fileId) === key && !touched.has(record.fileId)) continue;
      origins.set(record.fileId, key);
      if (states.has(record.fileId, kept)) await states.origin(record.fileId, origin);
    }
  }
  // The records of shard `key` made again of the origin.json files that name its folder: "missing" at their paths (none
  // whose file id another shard holds).
  function recoveredRecords(key, { root = null } = {}) {
    const records = new Map();
    if (!states?.originsSync || key === "") return records;
    const rootKey = root ? path.resolve(root).toLowerCase() : null;
    for (const { fileId, origin } of states.originsSync()) {
      if (where.has(fileId) && where.get(fileId) !== key) continue;
      const mine = origin.folderId === key || (rootKey && typeof origin.root === "string" && path.resolve(origin.root).toLowerCase() === rootKey);
      if (!mine || typeof origin.relativePath !== "string" || !origin.relativePath) continue;
      // One in the system's bin keeps that mark (told back by its inode alone: the review's low).
      const record = recordOf(fileId, { relativePath: origin.relativePath, state: "missing", nativeId: origin.nativeId ?? null, evidence: { nativeId: origin.nativeId ?? null }, missingSince: new Date(now()).toISOString(), ...(typeof origin.recycled === "string" ? { recycled: origin.recycled } : {}) }, key);
      if (record) records.set(fileId, record);
    }
    return records;
  }
  // The pairs across shards (3p) of files `come` of shard `key` that nothing of it is: [{ fileId, relativePath, from (the
  // shard key the record is in) }], by matchFiles' inode tiers alone over the records of the other shards gone in this very
  // while: present with their file away from their path (leftPlace: the other folder's watcher has not said so yet), or
  // "missing" for less than CROSS_RECENT; each of the same device and inode as one of `come` (looked up by it first: no
  // other record's place is looked at).
  function acrossPairs(key, come) {
    const withInode = come.filter((each) => inodeOf(each.evidence));
    if (!withInode.length) return [];
    if (!loadedAll) loadAll();
    const inodes = new Set(withInode.map((each) => inodeOf(each.evidence)));
    const candidates = [];
    for (const other of shards.values()) {
      if (other.key === key) continue;
      for (const record of other.records.values()) {
        if (record.trashed || !inodes.has(inodeOf(record.evidence))) continue;
        const gone = Date.parse(record.missingSince ?? "");
        const recent = record.state === "present" ? leftPlace(record) : Number.isFinite(gone) && now() - gone <= CROSS_RECENT;
        if (recent) candidates.push({ ...record, recent: true, inodeOnly: true, shard: other.key });
      }
    }
    if (!candidates.length) return [];
    const { pairs } = matchFiles(candidates, withInode, { inodeOnly: true, now: now() });
    return pairs.map((pair) => ({ ...pair, from: candidates.find((c) => c.fileId === pair.fileId).shard }));
  }
  // A record's Native ID, known or read.
  const nativeOfRecord = (record) => record.nativeId ?? record.evidence.nativeId ?? null;
  const baseName = (relative) => String(relative).split(/[\\/]/).pop();

  const registry = {
    data,
    /** Folder `folderId`'s root as the runtime that opens it knows it (./folder-store.mjs): what the registry's look at another record's place reads. */
    knowRoot(folderId, root) {
      if (folderId !== null && folderId !== undefined && typeof root === "string") roots.set(shardKey(folderId), root);
    },
    /** Every shard read (the folders' and the loose one's). */
    async load() {
      loadAll();
      return registry;
    },
    /** Record `fileId` (a frozen copy), or null. */
    get(fileId) {
      const shard = shardOfId(fileId);
      return copyOf(shard?.records.get(fileId));
    },
    /** The present record at `relativePath` of folder `folderId` (a loose file's: folderId null, its absolute path), or null. */
    at(folderId, relativePath) {
      return copyOf(recordAt(shardFor(shardKey(folderId)), relativePath));
    },
    /** Every record of folder `folderId` (copies; each state, the trash's too). */
    records(folderId) {
      return [...shardFor(shardKey(folderId)).records.values()].map(copyOf);
    },
    /**
     * How many times the records of folder `folderId` changed (② of the file tree's plan: their fields but their evidence, as this
     * process changed them or read them again from the file; restructured above): the same number while records() would list the
     * same records, so that a reader keeping what it worked out of them reads them again only once it is another.
     */
    structure(folderId) {
      return shardFor(shardKey(folderId)).structure;
    },
    // A cold eight-character link needs only the local registry. No folder runtime or directory
    // walk, including for slow, filtered and collection-only folders. No persistent link records.
    pageAddresses(projects) {
      const keys = [...new Set(projects)].filter(isFolderId).map(bareFolderId).sort();
      const signature = keys.join("/");
      const active = [];
      for (const key of [...keys, ""]) {
        try {
          active.push(shardFor(key));
        } catch (error) {
          // A local registry shard may itself be unreadable. Keep the outline available, and
          // signal unknown uniqueness (null) so other folders can still issue full addresses.
          const shard = shards.get(key);
          if (shard) shard.checked = -Infinity;
          logger.warn?.(`[gallery] Cannot read file ids for short links: ${error.message}`);
          return { conflicts: null, resolve: () => null };
        }
      }
      if (addressIndex?.signature !== signature) {
        function* entries() {
          for (const shard of active) {
            for (const { fileId, state, trashed } of shard.records.values()) {
              if (state === "present" && !trashed) yield [folderProjectId(shard.key || fileId), fileId];
            }
          }
        }
        addressIndex = { signature, ...folderPageIndex(entries()) };
      }
      return addressIndex;
    },
    /**
     * A new file at `relativePath` of `folderId` (or the present record there already, unless another Native ID is there now): a new file id.
     * `fileId`: the id wanted for a new record (the migration tool's, src/migrations: its plan's), taken when no record has it;
     * `created`: a new record's creation time (an old document's, carried over), else now. `explicit`: a file opened by its path
     * where the folder's scan does not reach (A3): its record marked so (listed by no column, kept by reconcile while its runtime
     * says it is there); false leaves a known record's mark as it is.
     */
    register({ folderId = null, relativePath, evidence = null, format = null, placeholder = false, fileId = null, created = null, explicit = false }) {
      return change(shardKey(folderId), (shard) => {
        const known = recordAt(shard, relativePath, { fold: false });
        if (known) {
          if (!take(known, evidence)) return copyOf(split(shard, known, evidenceOf(evidence)));
          if (format) known.format = format;
          if (explicit) known.explicit = true;
          return copyOf(known);
        }
        return copyOf(make(shard, { relativePath, evidence, format, placeholder, created, wanted: fileId, explicit }));
      });
    },
    /**
     * What folder `folderId` holds now (`present`: a Map of relative path to its format's id: every file it lists) taken in, by
     * the rules above. `touched`: the paths whose evidence is looked at again (a watcher's batch; a path of no present record is
     * looked at whatever it says); `full`: every listed path's looked at again (a folder read whole: a start, 刷新);
     * `partial`: the subfolders the listing may lack files of (scanFolder's: a folder that did not read, those past its
     * limit; "" the whole folder): no record under them given up;
     * `statOf(relativePath)`: its evidence (evidenceAt's); `readOf(relativePath)`: its content evidence (contentEvidence's, or
     * null: too large, unreadable), asked of READS_AT_MOST files at most; `expected(relativePath)`: where Gallery said it moves
     * the file at that path itself (the folder store's expectMove), or null; `arriving(relativePath)`: the record Gallery said
     * a path is coming to hold (a document brought back from the folder's trash: expectArrival), or null; `skip(relativePath)`:
     * a path Gallery is making a document at (新建: its record is made by register, with its placeholder), left alone.
     * `explicit`: the paths of `present` that are there only because they were opened by their path (A3: the folder's scan passes
     * them by; its runtime looks at each itself): the record at each marked `explicit`, the mark taken off every other present
     * record of `present` (a file the scan lists again: listed as any). One of them gone is gone as any (missing, told again by
     * its evidence: a rename in its folder). Null (not given): the caller says nothing of which are, so an explicit record whose
     * path `present` does not hold is left as it is (never made missing by a read that knows nothing of it: the review of A3).
     * `heard`: paths of records the caller looked at itself and found no longer holding their file, which may leave them though
     * `partial` covers them (C1: a file located while the folder's first full read is on its way, `partial` the whole folder, and
     * the record of its inode whose own path holds it no more: renamed while Gallery was not running, followed, never made anew).
     * `defer` (③, a folder's first read taken in part way: ./folder-discover.mjs): a listed path no record holds whose file may be one of
     * the records `partial` keeps (the same device and inode, the same content hash or Native ID as one of them: a file moved while
     * Gallery was not running into a folder read before the one it left) is left out for now, no record made of it, so that it is
     * followed as one once its old folder is read (a later reconcile of the same read, the last one whole) and never split in two
     * records; `deferred` lists them.
     * Resolves to { moved: [{ fileId, from, to, by }], made: [paths of new records], lost: [{ fileId, path }] (present before,
     * not now), verdicts: Map(path -> verdict), dropped: [file ids], deferred: [paths left out by `defer`], skipped: "absent" (the folder's root not there: nothing
     * done), "replaced" (its root another folder now than the one registered: nothing done) or absent }.
     */
    async reconcile(folderId, present, { touched = new Set(), full = false, partial = [], statOf = async () => null, readOf = null, expected = () => null, arriving = () => null, skip = () => false, explicit = null, heard = new Set(), defer = false } = {}) {
      const key = shardKey(folderId);
      const told = explicit !== null; // A3: whether the caller says which are explicit (else those not in `present` left alone)
      explicit ??= new Set();
      if (!(await rootThere(folderId))) return { moved: [], made: [], lost: [], verdicts: new Map(), dropped: [], skipped: "absent" };
      if (folderId !== null && replaced(folderId)) return { moved: [], made: [], lost: [], verdicts: new Map(), dropped: [], skipped: "replaced" };
      const shard = shardFor(key);
      fresh(shard);
      // What is looked at outside the lock: the evidence of each new path, each touched one, each one (full); the content of
      // a file that changed where another Gallery document may be there now, and of new ones where a record not there may be
      // told by it.
      const looked = new Map();
      const lookedAt = [...present.keys()].filter((relative) => full || touched.has(relative) || !recordAt(shard, relative, { fold: false }));
      await inBatches(lookedAt, async (relative) => looked.set(relative, evidenceOf((await statOf(relative)) ?? {})));
      if (readOf) {
        const listed = new Set([...present.keys()].map(exactKey));
        const changed = (record, seen) => Boolean(seen && (seen.size !== record.evidence.size || seen.mtimeMs !== record.evidence.mtimeMs || (seen.ino && record.evidence.ino && seen.ino !== record.evidence.ino)));
        const reads = [];
        for (const relative of lookedAt) {
          const record = recordAt(shard, relative, { fold: false });
          if (record && (record.nativeId || record.evidence.nativeId || /\.html?$/i.test(relative)) && changed(record, looked.get(relative))) reads.push(relative);
        }
        const tellable = [...shard.records.values()].some((record) => !record.trashed && (record.state !== "present" || !listed.has(exactKey(record.relativePath))) && (record.evidence.sha256 || record.nativeId || record.evidence.nativeId));
        if (tellable) reads.push(...lookedAt.filter((relative) => !recordAt(shard, relative, { fold: false })));
        await inBatches(reads.slice(0, READS_AT_MOST), async (relative) => {
          const content = await readOf(relative).catch(() => null);
          if (content) looked.set(relative, evidenceOf({ ...looked.get(relative), ...content }));
        });
      }
      return change(key, (shard) => {
        const moved = [];
        const made = [];
        const lost = [];
        const dropped = [];
        const verdicts = new Map();
        const listed = new Map([...present.keys()].map((relative) => [exactKey(relative), relative]));
        // A file at a present record's path: that file (its format as read now), but another Native ID.
        const vanished = [];
        const apart = new Map(); // file id -> the path another Native ID now holds (never matched to it)
        // Whether `relativePath` is under a subfolder the listing did not read whole: its record not given up. (③: `partial` may hold
        // thousands of folders, a first read part way: each record's folders above it looked up in a set, never every folder of it.)
        const unreadDirs = new Set(partial);
        const unread = (relativePath) => {
          if (heard.has(relativePath)) return false;
          if (unreadDirs.has("")) return true;
          for (let dir = relativePath; dir.includes("/"); ) {
            dir = dir.slice(0, dir.lastIndexOf("/"));
            if (unreadDirs.has(dir)) return true;
          }
          return unreadDirs.has(relativePath);
        };
        for (const record of shard.records.values()) {
          if (record.state !== "present" || record.trashed) continue;
          const relative = listed.get(exactKey(record.relativePath));
          if (relative === undefined) {
            if (!unread(record.relativePath) && (told || !record.explicit)) vanished.push(record);
            continue;
          }
          const seen = looked.get(relative);
          if (seen && conflicts(record, seen, shard, leftPlace)) {
            vanished.push(record);
            apart.set(record.fileId, relative);
            continue;
          }
          const verdict = seen && record.evidence.ino && seen.ino && record.evidence.ino !== seen.ino ? "replaced" : "same";
          if (seen) take(record, seen);
          record.format = present.get(relative) ?? record.format;
          verdicts.set(relative, verdict);
        }
        const away = new Set(vanished);
        const staying = [...shard.records.values()].filter((record) => record.state === "present" && !record.trashed && !away.has(record));
        const holds = new Set(staying.map((record) => exactKey(record.relativePath)));
        const come = [];
        for (const [pathKey, relative] of listed) if (!holds.has(pathKey) && !skip(relative)) come.push({ relativePath: relative, evidence: looked.get(relative) ?? evidenceOf({}) });
        // Gallery's own moves, as it said them: a file it moves (expected: from where to where) and one it brings back
        // (arriving: the record a path is coming to hold, from its own trash); a path it is making (skip: 新建's) left to it.
        const pairs = [];
        const said = new Set();
        for (const each of come) {
          const fileId = arriving(each.relativePath);
          const record = fileId ? shard.records.get(fileId) : null;
          if (record && (record.state !== "present" || away.has(record)) && !pairs.some((pair) => pair.fileId === fileId)) {
            pairs.push({ fileId, relativePath: each.relativePath, by: "expected" });
            said.add(each.relativePath);
          }
        }
        for (const record of vanished) {
          if (pairs.some((pair) => pair.fileId === record.fileId)) continue;
          const to = expected(record.relativePath);
          const target = to && come.find((each) => foldKey(each.relativePath, platform) === foldKey(to, platform) && !said.has(each.relativePath));
          if (target) {
            pairs.push({ fileId: record.fileId, relativePath: target.relativePath, by: "expected" });
            said.add(target.relativePath);
          }
        }
        // The rest by their evidence (the contract's matchFiles): those gone in this batch, and those missing or pending from
        // before; a hash or a Native ID a present file that stays has (a copy's original) tells nothing.
        const paired = new Set(pairs.map((pair) => pair.fileId));
        const candidates = [
          ...vanished.filter((record) => !paired.has(record.fileId)).map((record) => ({ ...record, recent: true, ...(apart.has(record.fileId) ? { not: apart.get(record.fileId) } : {}) })),
          // A record whose file went to the system's recycle bin (`recycled`): told back by its inode alone (put back from the
          // bin, the same file), never by its path, name, content or Native ID (another file made there meanwhile).
          ...[...shard.records.values()].filter((record) => record.state !== "present" && !record.trashed && !paired.has(record.fileId)).map((record) => ({ ...record, recent: false, ...(record.recycled ? { inodeOnly: true } : {}) })),
        ];
        const held = { sha256: new Set(), nativeIds: new Set() };
        for (const record of staying) {
          if (record.evidence.sha256) held.sha256.add(record.evidence.sha256);
          const native = record.nativeId ?? record.evidence.nativeId;
          if (native) held.nativeIds.add(native);
        }
        const matched = matchFiles(candidates, come.filter((each) => !said.has(each.relativePath)), { held, now: now() });
        pairs.push(...matched.pairs);
        // Across shards (3p, F2's M4): a file come here that nothing of this folder is, and a record of another folder's
        // shard (or the loose one's) gone in this very while, its file away from its path or missing for less than
        // CROSS_RECENT, of the same device and inode: the inode tiers of matchFiles alone (1b's rules), one to one. That
        // record moves into this shard, its file id and its state the same; taken out of its own after (across).
        const left = come.filter((each) => !said.has(each.relativePath) && !matched.pairs.some((pair) => pair.relativePath === each.relativePath) && !matched.unsure.paths.has(each.relativePath));
        const across = [];
        for (const pair of acrossPairs(key, left)) {
          const other = shards.get(pair.from);
          const record = other?.records.get(pair.fileId);
          if (!record) continue;
          const next = { ...record, evidence: evidenceOf(record.evidence), folderId: key === "" ? null : key, relativePath: record.relativePath };
          shard.records.set(pair.fileId, next);
          where.set(pair.fileId, key);
          pairs.push({ fileId: pair.fileId, relativePath: pair.relativePath, by: "inode", fromFolder: other.key === "" ? null : other.key, fromPath: record.relativePath });
          across.push({ fileId: pair.fileId, from: other.key });
        }
        for (const { fileId, relativePath, by, fromFolder } of pairs) {
          const record = shard.records.get(fileId);
          const from = record.relativePath;
          const back = fromFolder === undefined && exactKey(from) === exactKey(relativePath) && record.state !== "present";
          if (fromFolder !== undefined) record.revision = newRevision(); // another folder's: a new place whatever its path
          moveTo(record, relativePath);
          take(record, looked.get(relativePath));
          record.format = present.get(relativePath) ?? record.format;
          verdicts.set(relativePath, back ? "same" : "moved");
          if (!back) moved.push({ fileId, from, to: relativePath, by, ...(fromFolder !== undefined ? { fromFolder } : {}) });
        }
        const taken = new Set(pairs.map((pair) => pair.relativePath));
        // ③ (`defer`): a path whose file may be a record kept under `partial` (by its inode, its hash, its Native ID) left for later.
        const deferred = [];
        const kept = defer ? staying.filter((record) => !listed.has(exactKey(record.relativePath))) : [];
        const keptBy = { inodes: new Set(), sha256: new Set(), nativeIds: new Set() };
        for (const record of kept) {
          if (record.evidence.ino) keptBy.inodes.add(`${record.evidence.dev ?? ""}:${record.evidence.ino}`);
          if (record.evidence.sha256) keptBy.sha256.add(record.evidence.sha256);
          const native = record.nativeId ?? record.evidence.nativeId;
          if (native) keptBy.nativeIds.add(native);
        }
        const mayBeKept = (evidence) => Boolean(kept.length && evidence && ((evidence.ino && keptBy.inodes.has(`${evidence.dev ?? ""}:${evidence.ino}`)) || (evidence.sha256 && keptBy.sha256.has(evidence.sha256)) || (evidence.nativeId && keptBy.nativeIds.has(evidence.nativeId))));
        for (const each of come) {
          if (taken.has(each.relativePath)) continue;
          if (mayBeKept(each.evidence)) {
            deferred.push(each.relativePath);
            continue;
          }
          make(shard, { relativePath: each.relativePath, evidence: each.evidence, format: present.get(each.relativePath) ?? null, explicit: explicit.has(each.relativePath) });
          made.push(each.relativePath);
          verdicts.set(each.relativePath, matched.unsure.paths.has(each.relativePath) ? "pending" : "new");
        }
        const pairedNow = new Set(pairs.map((pair) => pair.fileId));
        for (const record of vanished) {
          if (pairedNow.has(record.fileId)) continue;
          gone(record, matched.unsure.fileIds.has(record.fileId) ? "pending" : "missing");
          lost.push({ fileId: record.fileId, path: record.relativePath });
        }
        for (const fileId of matched.unsure.fileIds) {
          const record = shard.records.get(fileId);
          if (record && record.state === "missing") record.state = "pending";
        }
        // Each present record at a path of `present`: marked explicit when its path is one opened by its path alone, else not
        // (A3: one the scan lists now, a file moved out of a passed-over folder into a listed one, is listed as any).
        for (const record of shard.records.values()) {
          if (record.state !== "present" || record.trashed) continue;
          const relative = listed.get(exactKey(record.relativePath));
          if (relative === undefined) continue;
          if (explicit.has(relative)) record.explicit = true;
          else delete record.explicit;
        }
        // Missing records: their time gone known from now (one of before had none); one gone MISSING_KEPT ms with nothing kept
        // under its file id, and nothing naming it (a favorite; a collection, stage 3b), dropped by a full read (one with
        // history, notes, review stays, for recovery; one in the system's recycle bin too, the same way).
        let named = null;
        for (const record of [...shard.records.values()]) {
          if (record.state === "present") continue;
          record.missingSince ??= new Date(now()).toISOString();
          if (full && states && record.state === "missing" && !record.trashed && now() - Date.parse(record.missingSince) > MISSING_KEPT && !states.has(record.fileId) && ![record.fileId, ...(record.merged ?? [])].some(named ??= referencesNow())) {
            shard.records.delete(record.fileId);
            where.delete(record.fileId);
            dropped.push(record.fileId);
          }
        }
        return { moved, made, lost, verdicts, dropped, across, deferred };
      }).then(async (done) => {
        // The records taken across: out of their own shards now (a cut short leaves one in both: the shard whose file is
        // there keeps it as it is read, shardFor).
        for (const { fileId, from } of done.across ?? []) {
          await change(from, (other) => {
            other.records.delete(fileId);
          }).catch((error) => logger.warn?.(`[gallery] ${fileId}: not taken out of the shard it came from: ${error.message}`));
          where.set(fileId, key);
        }
        const { across: _, ...answer } = done;
        return answer;
      });
    },
    /** Record `fileId` known at `relativePath` of its folder (a rename or a move Gallery made): a new revision. Throws (code TAKEN) where a present record holds the path. */
    move(fileId, { folderId, relativePath }) {
      const from = keyOfId(fileId);
      if (from === undefined) return Promise.resolve(null);
      const to = folderId === undefined ? from : shardKey(folderId);
      if (to === from) {
        return change(from, (shard) => {
          const record = shard.records.get(fileId);
          if (!record) return null;
          const holder = recordAt(shard, relativePath, { fold: false });
          if (holder && holder.fileId !== fileId) throw Object.assign(new Error(`${relativePath} is another file's`), { code: "TAKEN" });
          moveTo(record, relativePath);
          return copyOf(record);
        });
      }
      // Across folders: added to the other shard first, then taken out of this one (a cut short leaves it in both: the one
      // read first keeps it).
      return (async () => {
        const record = shardFor(from).records.get(fileId);
        if (!record) return null;
        const moving = { ...record, evidence: evidenceOf(record.evidence) };
        const made = await change(to, (shard) => {
          const holder = recordAt(shard, relativePath, { fold: false });
          if (holder) throw Object.assign(new Error(`${relativePath} is another file's`), { code: "TAKEN" });
          const next = { ...moving, folderId: to === "" ? null : to };
          moveTo(next, relativePath);
          shard.records.set(fileId, next);
          return copyOf(next);
        });
        await change(from, (shard) => {
          shard.records.delete(fileId);
        });
        where.set(fileId, to);
        return made;
      })();
    },
    /** Record `fileId`'s state set (`state`: one of FILE_STATES; `trashed`: its trash entry, with "missing"). */
    mark(fileId, state, { trashed } = {}) {
      if (!FILE_STATES.includes(state)) throw new Error(`no state ${state} (src/core/documents/registry.mjs FILE_STATES)`);
      const key = keyOfId(fileId);
      if (key === undefined) return Promise.resolve(null);
      return change(key, (shard) => {
        const record = shard.records.get(fileId);
        if (!record) return null;
        if (state === "present") {
          record.state = "present";
          delete record.trashed;
          delete record.recycled;
          delete record.missingSince;
        } else {
          gone(record, state);
          if (typeof trashed === "string") {
            record.trashed = trashed;
            delete record.placeholder;
          }
        }
        return copyOf(record);
      });
    },
    /**
     * Record `fileId` changed by `fields` (a folder store's: `relativePath`, `state`, `trashed` (null takes it off),
     * `placeholder` (null takes it off), `format`, `evidence`, `created`: an old document's creation time the migration carries
     * over, src/migrations/run.mjs), written at once. Throws (code TAKEN) where a present record
     * holds the path it goes to, (code NATIVE) for evidence of another Native ID than the record's.
     */
    update(fileId, fields) {
      const key = keyOfId(fileId);
      if (key === undefined) return Promise.resolve(null);
      return change(key, (shard) => {
        const record = shard.records.get(fileId);
        if (!record) return null;
        if (fields.evidence && conflicts(record, fields.evidence, shard, leftPlace)) throw Object.assign(new Error(`${record.relativePath}: another Gallery document's evidence`), { code: "NATIVE" });
        if (typeof fields.relativePath === "string" && fields.relativePath !== record.relativePath) {
          const holder = recordAt(shard, fields.relativePath, { fold: false });
          if (holder && holder.fileId !== fileId && (fields.state ?? record.state) === "present") throw Object.assign(new Error(`${fields.relativePath} is another file's`), { code: "TAKEN" });
          record.relativePath = fields.relativePath;
          record.revision = newRevision();
        }
        if (fields.state === "present") {
          if (record.state !== "present") record.revision = newRevision();
          record.state = "present";
          delete record.missingSince;
          delete record.recycled;
        } else if (FILE_STATES.includes(fields.state)) gone(record, fields.state);
        // In the system's recycle bin (3p): when it went there (null: no more); "missing" with it.
        if (typeof fields.created === "string" && goodTime(fields.created)) record.created = goodTime(fields.created);
        if (fields.recycled === null) delete record.recycled;
        else if (typeof fields.recycled === "string" && record.state !== "present") record.recycled = fields.recycled;
        if (Array.isArray(fields.declined)) {
          const declined = [...new Set([...(record.declined ?? []), ...fields.declined.filter((each) => isFileId(each) && each !== fileId)])];
          if (declined.length) record.declined = declined;
        }
        if (fields.trashed === null) delete record.trashed;
        else if (typeof fields.trashed === "string") record.trashed = fields.trashed;
        if (fields.placeholder === null) delete record.placeholder;
        else if (typeof fields.placeholder === "string") record.placeholder = fields.placeholder;
        if (typeof fields.format === "string") record.format = fields.format;
        if (fields.evidence) take(record, fields.evidence);
        return copyOf(record);
      });
    },
    /**
     * Record `fileId`'s evidence changed (`evidence`: a read of its content): kept now, written within EVIDENCE_FLUSH ms. Its
     * Native ID is its record's from then on (one read where none was known). Evidence of another Native ID than the record's
     * (another Gallery document at its path now): the record "missing", a new one at its path (written at once), null
     * returned: the old id has no place any more. Returns the record.
     */
    touch(fileId, evidence) {
      const shard = shardOfId(fileId);
      const record = shard?.records.get(fileId);
      if (!record || !evidence) return copyOf(record);
      // Another known document at its path now (two files swapped, another moved here: conflicts): not split here, ahead of
      // the watcher's batch (the reviews' F1 M1), which pairs both by their evidence (reconcile); null said meanwhile, so that
      // what reads it for this record (a page's text, a commit) takes it as gone.
      if (conflicts(record, evidence, shard, leftPlace)) return null;
      const before = JSON.stringify(record.evidence);
      take(record, evidence);
      if (JSON.stringify(record.evidence) !== before) {
        shard.dirty.add(fileId);
        scheduleFlush();
      }
      return copyOf(record);
    },
    /**
     * A write of Gallery's own of file `fileId` (`evidence`: the file's after it): taken in at once (a read of the registry
     * right after sees it) and its shard's write started at once, not left for EVIDENCE_FLUSH, so that a process ended right
     * after never leaves its record with the evidence of before (the next start would not know the file). Resolves to the
     * record once written.
     */
    // `now` false (the server's DocumentService, 1c review L7): taken in memory at once, which the watcher's next batch
    // judges by, and the shard written with the other evidence within EVIDENCE_FLUSH (and as the registry closes), so that
    // typing in a data file's cell does not write and sync the folder's whole shard each time; true (a command with no
    // server, before it lets the file's lock go): written now.
    written(fileId, evidence, { now = true } = {}) {
      const shard = shardOfId(fileId);
      const record = shard?.records.get(fileId);
      if (!record || !evidence) return Promise.resolve(copyOf(record));
      take(record, evidence, { adopt: true }); // Gallery's own write: what it wrote is the file's (its Native ID too), never a conflict
      if (!now) {
        shard.dirty.add(fileId);
        scheduleFlush();
        return Promise.resolve(copyOf(record));
      }
      // Written now (a reread of the shard meanwhile keeps the evidence waiting: `dirty`).
      return change(shard.key, (current) => copyOf(current.records.get(fileId)));
    },
    /**
     * Whether file evidence `evidence` read at record `fileId`'s path (its stat's: statEvidence; a read's) is another record's file
     * (the rule above: a swap, another one moved here): what the DocumentService's write refuses (the recheck's mid 1).
     */
    another(fileId, evidence) {
      const shard = shardOfId(fileId);
      const record = shard?.records.get(fileId);
      return Boolean(record && conflicts(record, evidence, shard, leftPlace));
    },
    /** Record `fileId`'s place (src/core/documents/place.mjs), from its folder's root; null for one not present, or a folder not registered. */
    placeOf(fileId) {
      const record = shardOfId(fileId)?.records.get(fileId);
      if (!record || record.state !== "present" || record.trashed) return null;
      if (record.folderId === null) {
        // A file opened by itself (6.9, 2b): the smallest scope, itself and the assets/ beside it (its references read from its
        // folder, held to that assets/ folder: anything else of its folder is refused until the folder is added).
        return makePlace({ fileId, folderId: null, sourcePath: record.relativePath, baseDir: path.dirname(record.relativePath), resourceRoot: path.join(path.dirname(record.relativePath), "assets"), locationRevision: record.revision });
      }
      const root = rootOf(record.folderId);
      if (!root) return null;
      const sourcePath = path.join(root, ...record.relativePath.split("/"));
      return makePlace({ fileId, folderId: record.folderId, sourcePath, baseDir: path.dirname(sourcePath), resourceRoot: root, locationRevision: record.revision, relativePath: record.relativePath });
    },
    /** Record `fileId` forgotten: out of its shard, what is kept of it handed to the state store to set aside (never deleted here). Resolves to the record it was. */
    async forget(fileId) {
      const key = keyOfId(fileId);
      if (key === undefined) return null;
      const record = await change(key, (shard) => {
        const was = shard.records.get(fileId);
        shard.records.delete(fileId);
        return copyOf(was);
      });
      where.delete(fileId);
      if (states) await states.archive(fileId).catch((error) => logger.warn?.(`[gallery] ${fileId}: its state not set aside: ${error.message}`));
      return record;
    },
    // ---------- 3p: merged records, 待确认's decisions, a shard made again ----------
    /**
     * The file id a request by `fileId` goes to now: `fileId` itself while a record has it; else the record that merged it
     * (merge, decide: followed, a merge of a merge too); null for one no record has or had.
     */
    resolve(fileId) {
      if (!isFileId(fileId)) return null;
      const seen = new Set();
      let id = fileId;
      while (!seen.has(id)) {
        seen.add(id);
        if (keyOfId(id) !== undefined) return id;
        if (!aliases.has(id) && !loadedAll) loadAll();
        if (!aliases.has(id)) return null;
        id = aliases.get(id);
      }
      return null;
    },
    /**
     * Record `fromId` (甲) merged into record `intoId` (乙): 甲's record taken out of its shard; 乙's takes 甲's place
     * where 乙 has none (not present) and 甲 has one (the file is 甲's: 乙's history came back to it), its revision made
     * new, its evidence 甲's; 乙 names 甲 among those it merged (`merged`: resolve(甲) is 乙 from then on); what is
     * kept of 甲 merged into 乙's by the DocumentStateStore (its merge: both kept where they clash, nothing lost), done
     * after the records are written. Resolves to { record: 乙's, state: the state store's answer }. Throws code SAME (one
     * record), MISSING (either has no record), TAKEN (乙 takes a place another present record holds).
     */
    async merge(fromId, intoId) {
      if (fromId === intoId) throw Object.assign(new Error("a record is not merged into itself"), { code: "SAME" });
      const fromKey = keyOfId(fromId);
      const intoKey = keyOfId(intoId);
      if (fromKey === undefined || intoKey === undefined) throw Object.assign(new Error(`no record ${fromKey === undefined ? fromId : intoId}`), { code: "MISSING" });
      const from = shardFor(fromKey).records.get(fromId);
      const into = shardFor(intoKey).records.get(intoId);
      const takesPlace = into.state !== "present" && from.state === "present" && !from.trashed;
      const named = [...new Set([...(into.merged ?? []), fromId, ...(from.merged ?? [])])].filter((each) => each !== intoId);
      const declined = [...new Set([...(into.declined ?? []), ...(from.declined ?? [])])].filter((each) => each !== intoId && each !== fromId);
      // In 甲's shard at once: 甲 out and, taking its place, 乙 in (two present records never at one path); 乙 out of its
      // own shard after (a cut short leaves 乙 in both: the shard whose file is there keeps it as it is read).
      const target = takesPlace ? fromKey : intoKey;
      const record = await change(target, (shard) => {
        const next = target === intoKey ? shard.records.get(intoId) : { ...into, evidence: evidenceOf(into.evidence), folderId: fromKey === "" ? null : fromKey };
        if (!next) throw Object.assign(new Error(`no record ${intoId}`), { code: "MISSING" });
        if (target === fromKey) shard.records.delete(fromId);
        if (takesPlace) {
          const holder = recordAt(shard, from.relativePath, { fold: false });
          if (holder && holder.fileId !== fromId && holder.fileId !== intoId) throw Object.assign(new Error(`${from.relativePath} is another file's`), { code: "TAKEN" });
          next.relativePath = from.relativePath;
          next.state = "present";
          delete next.trashed;
          delete next.recycled;
          delete next.missingSince;
          next.revision = newRevision();
          next.evidence = mergedEvidence(next.evidence, from.evidence);
          next.format = from.format ?? next.format;
          if (from.nativeId) next.nativeId = from.nativeId;
        }
        if (named.length) next.merged = named;
        if (declined.length) next.declined = declined;
        else delete next.declined;
        shard.records.set(intoId, next);
        where.set(intoId, target);
        return copyOf(next);
      });
      if (target !== fromKey) await change(fromKey, (shard) => { shard.records.delete(fromId); });
      if (target !== intoKey) await change(intoKey, (shard) => { shard.records.delete(intoId); });
      where.set(intoId, target);
      where.delete(fromId);
      for (const old of named) aliases.set(old, intoId);
      // What is kept of 甲 merged into 乙's by the state store, told the file as it is now (the hash of its text, as the edit
      // engine's review keeps it: the review that saw it stays, the review's M3) and whose file it is (`own`).
      const root = target === "" ? "" : rootFor(target);
      const file = record && (target === "" ? record.relativePath : root ? path.join(root, ...record.relativePath.split("/")) : null);
      const bytes = file ? await fs.readFile(file).catch(() => null) : null;
      const current = bytes ? createHash("sha256").update(bytes).digest("hex").slice(0, 16) : null;
      const state = states?.merge ? await states.merge(fromId, intoId, { current, own: takesPlace ? "from" : "into" }).catch((error) => ({ error: error.message })) : null;
      return { record, state };
    },
    /**
     * Record `fileId` (待确认, or "missing") decided (the user's 9.7, 5th: candidates, never a guess): `accept` one of its
     * candidates (a present record's file id: that file is this record's: merge(accept, fileId), its history back with it);
     * `fresh` none is (the file that came is a new one: this record stays "missing", its candidates of now, or `declined`
     * given, never offered again). Resolves to the record. Throws code MISSING, PRESENT (a record that is there needs no
     * decision), CANDIDATE (accept names no present record).
     */
    async decide(fileId, { accept = null, fresh = false, declined = null } = {}) {
      const record = registry.get(fileId);
      if (!record) throw Object.assign(new Error(`no record ${fileId}`), { code: "MISSING" });
      if (record.state === "present") throw Object.assign(new Error(`${fileId} is there: nothing to decide`), { code: "PRESENT" });
      if (accept) {
        const candidate = registry.get(accept);
        if (!candidate || candidate.state !== "present" || candidate.trashed) throw Object.assign(new Error(`${accept} is no file that is there`), { code: "CANDIDATE" });
        return (await registry.merge(accept, fileId)).record;
      }
      if (!fresh) throw Object.assign(new Error("decide takes accept or fresh"), { code: "BODY" });
      const ids = Array.isArray(declined) ? declined : registry.candidates(fileId).map((each) => each.fileId);
      return registry.update(fileId, { state: "missing", declined: ids });
    },
    /**
     * What may be the file of record `fileId` (one "pending" or "missing"): the present records of any folder of the same
     * device and inode, the same Native ID, the same content (CONTENT_EVIDENCE_MIN bytes or more), each with its name alike
     * besides or not (a name alone is none), those it `declined` left out. [{ fileId, folderId, relativePath, why: ["inode"
     * | "native" | "content" | "name"], created }], the strongest first.
     */
    candidates(fileId) {
      const record = shardOfId(fileId)?.records.get(fileId);
      if (!record || record.state === "present") return [];
      if (!loadedAll) loadAll();
      const strength = { inode: 8, native: 4, content: 2, name: 1 };
      const out = [];
      for (const shard of shards.values()) {
        for (const other of shard.records.values()) {
          if (other.fileId === fileId || other.state !== "present" || other.trashed || record.declined?.includes(other.fileId)) continue;
          const why = [];
          if (inodeOf(record.evidence) && inodeOf(record.evidence) === inodeOf(other.evidence)) why.push("inode");
          if (nativeOfRecord(record) && nativeOfRecord(record) === nativeOfRecord(other)) why.push("native");
          if (record.evidence.sha256 && record.evidence.sha256 === other.evidence.sha256 && (other.evidence.size ?? 0) >= CONTENT_EVIDENCE_MIN) why.push("content");
          if (!why.length) continue;
          if (baseName(record.relativePath).toLowerCase() === baseName(other.relativePath).toLowerCase()) why.push("name");
          out.push({ fileId: other.fileId, folderId: other.folderId, relativePath: other.relativePath, why, created: other.created, score: why.reduce((sum, each) => sum + strength[each], 0) });
        }
      }
      return out.sort((a, b) => b.score - a.score || (a.created < b.created ? 1 : a.created > b.created ? -1 : 0)).map(({ score: _, ...each }) => each);
    },
    /** Every record "pending" (待确认) of every shard (copies). */
    pending() {
      if (!loadedAll) loadAll();
      return [...shards.values()].flatMap((shard) => [...shard.records.values()].filter((record) => record.state === "pending")).map(copyOf);
    },
    /**
     * The records of folder `folderId` made again of the origin.json files that name it, or whose folder's root was `root`
     * (a data folder taken to another machine, the folder added there anew): "missing" at their paths, for its next read to
     * give back by their paths and Native IDs; none whose file id a record has. Resolves to how many.
     */
    recover(folderId, { root = null } = {}) {
      const key = shardKey(folderId);
      if (!loadedAll) loadAll();
      return change(key, (shard) => {
        let count = 0;
        for (const [fileId, record] of recoveredRecords(key, { root })) {
          if (where.has(fileId)) continue;
          shard.records.set(fileId, record);
          where.set(fileId, key);
          count++;
        }
        return count;
      });
    },
    /** What is kept in memory and not written yet, written now. */
    flush,
    /** Written, and no more timers. */
    async close() {
      closed = true;
      await flush();
    },
  };
  return registry;
}

// `task` of each of `items`, LOOKS_AT_ONCE at a time (a folder's first read stats every file: one after another would be slow).
const LOOKS_AT_ONCE = 32;
async function inBatches(items, task) {
  for (let at = 0; at < items.length; at += LOOKS_AT_ONCE) await Promise.all(items.slice(at, at + LOOKS_AT_ONCE).map(task));
}

function readdirSafe(folder) {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

// One registry a data folder in a process: the folders' runtimes, the server and the commands of one process share it.
const registries = new Map();
/** The FileRegistry of data folder `data` this process shares (made the first time it is asked for). */
export function sharedFileRegistry({ data = dataDirectory(), ...options } = {}) {
  const key = path.resolve(data);
  if (!registries.has(key)) {
    const registry = createFileRegistry({ data, ...options });
    void registry.load();
    registries.set(key, registry);
  }
  return registries.get(key);
}

export { LOOSE_SHARD, REGISTRY_FILE };

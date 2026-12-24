import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { CONTENT_EVIDENCE_MIN, CROSS_RECENT, EVIDENCE_FIELDS, FILE_STATES, FOLDERS_SHARDS, PATH_KEPT, evidenceOf, matchFiles, mergedEvidence, nativeIdIn } from "../core/documents/registry.mjs";
import { makePlace } from "../core/documents/place.mjs";
import { DOCUMENTS_FOLDER } from "../core/documents/state.mjs";
import { isFileId, nativeIdOf, newFileId } from "../core/ids.mjs";
import { FOLDERS_FILE, folderEntry, folderIdentityNow, folderRoot, foldersAround, handedOver, readFolders, rootReplaced } from "../shared/folders.mjs";
import { formatOf } from "../shared/format-rows.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { folderPageIndex } from "../shared/page-links.mjs";
import { bareFolderId, folderProjectId, isFolderId } from "../shared/project-id.mjs";
import { UNSAID, lookAt, saysGone } from "../shared/there.mjs";
import { createChangeNotes } from "./change-notes.mjs";
import { createDocumentStates } from "./document-states.mjs";
import { fileReferences } from "./file-references.mjs";
import { openRegistryStore, openRegistryStoreSync } from "./registry-store.mjs";

// The FileRegistry (src/core/documents/registry.mjs is its contract, matchFiles there its rules of who a file is;
// docs/folders.md "The FileRegistry"): who each file this
// machine manages is, and where it is now. Stage 1b. The one source of a file's identity: a folder's documents, their
// history, review, notes, icons and order go by the file id it gives.
//
// Kept in the data folder's one database (<data>/files.db: ./registry-store.mjs; until 0.5.3 a files.json a folder), a row a record, in
// shards: one a registered folder, one for files opened by themselves ("": folderId null, their absolute paths). A shard is read whole
// as it is first asked for (load() reads them all, a server's in slices) and held in memory from then on; a record asked for by its
// file id alone, of a shard not read, is read by itself (one command, one file).
//   - Every change of a record is written in the one transaction of what made it (change: an action, a reconcile's batch) and is on the
//     disk before its answer. A record that goes from one folder to another (a move, a file followed there, a merge) is one row that
//     says another folder: never in both, never in neither, however it is cut short. What a read says of a file's content alone (touch)
//     waits EVIDENCE_FLUSH ms at most, and is written as the registry closes.
//   - Another process may write the same records (a command beside the server). What it wrote is taken in (takeOthers) before each
//     change, and within FRESH_EVERY ms for who only reads. A change worked out without it is not written (the store says so): where
//     it is of other files the change stands and is written after it (apart); else the records changed are put back as the store has
//     them (takeBack) and the change is made again, a file given a record in it given the same file id.
//   - A write that fails (a full disk) leaves its change waiting for the next one, unless another process writes the shard first: then its records
//     are put back as the store has them, so that one file never has two.
//   - `where` says which shard has a file id; a shard writes no record that `where` says is another's.
//   - Where the store lost records (a database that broke, made again of a backup hours old: ./registry-prepare.mjs), what each file
//     with something kept says of where it is (origin.json) is held against what the store has, and the later one holds (restore), before
//     anything of it is read.
//
// A record is the contract's FileRecord, and three fields of a local folder's besides: `placeholder` (the path 新建 made it
// at, while its name is that one: its first title may rename it once), `trashed` (the entry of the folder's own trash that
// holds it; its state "missing") and `missingSince` (when it was last found gone: "missing" or "pending"). A field this Gallery does
// not know (a later one's) stays with its record (MORE).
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
//   - A file the disk does not say anything of now (EACCES, EBUSY, EIO: ../shared/there.mjs UNSAID) is neither there nor gone, and
//     nor is what depends on it (reconcile, "Three answers"): nothing is made, moved or given up on it until it is said.
//   - One folder inside another: a file is the innermost registered folder's that holds it. A record of a folder taken off the sidebar
//     whose file a registered one holds now goes to that one, its file id with it (handedPairs, below).
//   - A folder whose root is not there (a drive away) gives no record up; nor does a listing for the subfolders it says it
//     did not read whole (`partial`: a folder it may not read, those past the scan's limit; "" the whole folder), whose
//     records stay as they were until they read again; elsewhere a listing is taken as it is.
// Opening never writes the file; a file id is never made of a path or a Native ID.
//
// What a reconcile costs is what changed (0.5.4), and who a file is told as is the same whatever is gone over. The records are
// looked up, never gone through for one (LOOKUPS: by path, inode, Native ID, content hash), the look-ups kept up with by the one
// place a record changes (alter, add, remove); a listing that notes its changes (./folder-tree-index.mjs ListingMap) is read from
// where the last reconcile of it left it (scopeOf); the rules are asked of the files and the records with something alike, no others.
// A read of the whole folder (`full`), and the first of a listing, go over everything.
//
// In slices: a reconcile holds the server STRETCH ms at a time and gives the others their turn between. Its shard is in its queue
// meanwhile, so no other change of a record of it (a register, a rename, the trash, another reconcile) comes between, and what another
// process wrote of it waits for its end (`busy`, `others`). What does come between is what never waited:
//   - who asks (get, at, records, structure) sees each record as it was or as it is taken in: as just before the batch, or just after;
//   - the evidence of a read or of Gallery's own write (touch, written) is taken at once, and again after the reconcile's own, which was
//     looked at before it (`during`): what was read last stays;
//   - a change of another folder may take a record of this one with it (a file moved there: letGo): the next reconcile goes over
//     everything (`era`).
// Who is who, the records moved and the records gone are decided and written down in one go, with nobody's turn between: a document
// renamed is never seen at neither of its places. The new files' records are made after, in slices again.

/** A change of evidence alone is written within this many ms (and as the registry closes). */
export const EVIDENCE_FLUSH = 5000;
/** Who only reads sees another process's write this late at most (ms); a change always looks first. */
const FRESH_EVERY = 1000;
/**
 * How long what may be told by a file the disk does not say anything of now waits for it (ms): a record gone in that very while, a file
 * come that is like one. Past it they are told as if that file were none of them; the file itself is left alone as long as nothing is said of it.
 */
export const UNSAID_WAIT = 30_000;
/** The files read at most in one batch to tell a file by its content (reconcile's readOf). */
export const READS_AT_MOST = 200;
/** The same of new files that have the name and the size of a record whose file is gone and whose content is known: each may well be that one. */
export const LIKELY_AT_MOST = 2000;
/** The contents kept of new files left for a later round (`defer`), so that none is read again at each: past them, forgotten. */
const CONTENTS_KEPT = 4000;
/** How long a record stays "missing" with nothing kept under its file id before a full read of its folder drops it (ms). */
export const MISSING_KEPT = 30 * 24 * 60 * 60 * 1000;
/** How many times a change is made on a shard other processes keep writing under it, and how long is waited before the next (ms, times the tries). */
const WRITE_TRIES = 20;
const TRY_AFTER = 5;
/** When a server first asks for the day's backup (ms after its records are read), and how often while it runs: one ended with the computer never closes. */
const BACKUP_FIRST = 60_000;
const BACKUP_EVERY = 6 * 60 * 60 * 1000;
/** How often a server looks whether something has come to be kept of a file nothing was kept of (ms): the time of documents/ alone, while nothing has. */
const KEPT_EVERY = 10_000;
/** How long a registry that closes waits for the origin.json on their way (ms): a folder's first pass may be of thousands. */
const SAID_BY = 1000;
/** A folder changed less than this ago (ms) may change again without its time saying so, or be one still being made: looked at once more. */
const JUST_NOW = 3000;
/** The records syncOrigins looks at between two turns of the event loop (documents/ read once: a few ms of them). */
const ORIGINS_SLICE = 2000;
/** The same when documents/ did not read and each record is asked of the disk (an existsSync each, about 20 µs). */
const ORIGINS_SLICE_DISK = 500;
/** The records a pass of a few looks at with an existsSync each: documents/ is read once for more. */
const ORIGINS_FEW = 50;
/** How long a reconcile holds the server at a time (ms), and how many records or paths it goes over between two looks at the clock. */
const STRETCH = 20;
const STEP = 64;
/** The paths kept of what changed since a folder's last reading (its `base`) at most: past them its next reconcile goes over all. */
const BASE_KEPT = 50_000;

const goodTime = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : new Date(0).toISOString());
// Random bytes, taken from the system 8 KB at a time: a folder's first read makes an id and a revision for each of its files, and a
// call of the system's for each was a quarter of it.
let pool = null;
let used = 0;
const randomFrom = (n) => {
  if (!pool || used + n > pool.length) [pool, used] = [randomBytes(8192), 0];
  return pool.subarray(used, (used += n));
};
const newRevision = () => randomFrom(6).toString("hex");
/** A path as one key, as it is spelled: "/" between its parts. */
const exactKey = (relativePath) => {
  const spelled = String(relativePath);
  if (!spelled.includes("\\") && !spelled.includes("//") && !spelled.startsWith("/") && !spelled.endsWith("/")) return spelled;
  return spelled.split(/[\\/]+/).filter(Boolean).join("/");
};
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

/**
 * The evidence of the file at `file` now (fs.stat, exact), or null where there is none. Where the disk does not say now (../shared/there.mjs
 * UNSAID): `unsaid`, null unless given: who acts on a file being gone asks for it.
 */
export async function evidenceAt(file, { unsaid = null } = {}) {
  const stat = await lookAt(file, { follow: true, bigint: true });
  if (stat === UNSAID) return unsaid;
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

// The fields of a record kept in the store that this Gallery does not know, by themselves: written back as they were.
const MORE = Symbol("more");
const KNOWN = new Set(["relativePath", "format", "evidence", "state", "nativeId", "created", "revision", "placeholder", "trashed", "explicit", "missingSince", "recycled", "merged", "declined"]);
// The file ids of a list, each once, none `fileId`'s own.
const idsIn = (value, fileId = null) => (Array.isArray(value) ? [...new Set(value.filter((each) => isFileId(each) && each !== fileId))] : []);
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
  const [merged, declined] = [idsIn(raw.merged, fileId), idsIn(raw.declined, fileId)];
  if (merged.length) record.merged = merged;
  if (declined.length) record.declined = declined;
  for (const key in raw) if (!KNOWN.has(key)) (record[MORE] ??= {})[key] = raw[key];
  return record;
}
// (a record's evidence is frozen, another object at each change: a copy has the same one)
const copyOf = (record) => (record ? Object.freeze({ ...record, ...(record.merged ? { merged: Object.freeze([...record.merged]) } : {}), ...(record.declined ? { declined: Object.freeze([...record.declined]) } : {}) }) : null);
const stored = ({ fileId: _, folderId: __, [MORE]: more, ...rest }) => (more ? { ...more, ...rest } : rest);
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
// Those others are looked up by their Native ID and their inode (the shard's look-ups, LOOKUPS below), never gone through.
// UNSAID where the answer hangs on another record whose own place the disk does not say anything of now (who takes any answer but
// false for a yes, as a write does, refuses then as before).
const inodeOf = (evidence) => (evidence?.ino && evidence?.dev ? `${evidence.dev}:${evidence.ino}` : null);
// Whether two pieces of evidence say two times of making.
const bornApart = (a, b) => Boolean(a.birthtimeNs && b.birthtimeNs && a.birthtimeNs !== b.birthtimeNs);
const conflicts = (record, evidence, shard = null, away = () => false) => {
  if (!shard || !evidence) return false;
  if (evidence.ino && evidence.dev && evidence.ino === record.evidence.ino && evidence.dev === record.evidence.dev) return false; // the same file, written over in place
  const inode = inodeOf(evidence);
  const theirs = nativeIdOf(evidence.nativeId);
  const mine = record.nativeId ?? record.evidence.nativeId;
  let unsaid = false;
  const left = (other) => {
    if (other.fileId === record.fileId || !isThere(other)) return false;
    const answer = away(other);
    if (answer === UNSAID) unsaid = true;
    return answer === true;
  };
  if (theirs && theirs !== mine && some(shard.by.native, theirs, left)) return true;
  if (inode && some(shard.by.ino, evidence.ino, (other) => inodeOf(other.evidence) === inode && left(other))) return true;
  return unsaid ? UNSAID : false;
};

// ---------- a shard's records, and what looks them up ----------
// Whether a record's file is where it says, as far as the registry knows.
const isThere = (record) => record.state === "present" && !record.trashed;
// The look-ups each shard keeps of its records (every state's), changed with each change of a record (alter, add, remove), so that
// what a change costs is its own records' and never the folder's: a record's path as a key, its inode (the device compared where it
// is asked: `${dev}:${ino}` for each would be another string a record), its Native ID (known, or read), its content's hash.
const LOOKUPS = Object.freeze({
  path: (record) => exactKey(record.relativePath),
  ino: (record) => record.evidence.ino,
  native: (record) => record.nativeId ?? record.evidence.nativeId,
  sha256: (record) => record.evidence.sha256,
});
const NAMES = Object.freeze(Object.keys(LOOKUPS));
// A look-up: a Map of a key to its record, or to a Set of them where several have it (most have one: a Set each would be their weight again).
function put(map, key, record) {
  if (key === null || key === undefined || key === "") return;
  const has = map.get(key);
  if (has === undefined) map.set(key, record);
  else if (has instanceof Set) has.add(record);
  else if (has !== record) map.set(key, new Set([has, record]));
}
function drop(map, key, record) {
  const has = map.get(key);
  if (has === record) map.delete(key);
  else if (has instanceof Set && has.delete(record) && has.size === 1) map.set(key, [...has][0]);
}
const each = (map, key) => {
  const has = key === null || key === undefined ? undefined : map.get(key);
  return has === undefined ? [] : has instanceof Set ? has : [has];
};
const some = (map, key, test) => {
  for (const record of each(map, key)) if (test(record)) return true;
  return false;
};
// A record's fields but its evidence, compared as values.
const FIELDS = Object.freeze(["folderId", "relativePath", "format", "state", "nativeId", "created", "revision", "placeholder", "trashed", "explicit", "missingSince", "recycled", "merged", "declined"]);
const alike = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, at) => value === b[at]));
// Whether evidence `given` says anything `old` does not (else mergedEvidence of the two is `old` as it is).
const saysMore = (old, given) => {
  for (const key of EVIDENCE_FIELDS) if (given[key] !== old[key] && given[key] !== null && given[key] !== undefined) return true;
  return false;
};

/**
 * A FileRegistry of data folder `data` (the contract's interface, src/core/documents/registry.mjs, and what a folder's
 * runtime asks besides: records, reconcile, touch, written, update, flush, close). `rootOf(folderId)`: a registered folder's
 * root (the FolderRegistry's, src/shared/folders.mjs folderRoot); `states`: the DocumentStateStore forget() hands what is
 * kept of a file to, and which says whether a missing record has anything kept (./document-states.mjs); `origins`: the one whose
 * origin.json are written, and read back where the store lost records (`states`; a command's, which has none for the rest: sharedFileRegistry); `logger`: { warn };
 * `replaced(folderId)`: whether a folder's root is another folder now than the one registered (rootReplaced of its entry);
 * `folders()`: the FolderRegistry as it is now (whose files a folder taken off the sidebar's are: handedPairs);
 * `platform`, `now`, `newId`, `probe` (probeCase's), `pace` (how long a reconcile holds the server: STRETCH, STEP, and what gives
 * the others their turn; its first backup, its looks at documents/: ms), `open` (what opens the store at once): the tests'. `server`: a server's, which is not held: load() opens the store and reads it in slices, what is
 * long is written in the store's worker, and the day's backup is made while it runs and as it closes. A command's opens it as a record is first asked for.
 */
export function createFileRegistry({ data = dataDirectory(), rootOf = (folderId) => folderRoot(folderId), states = null, origins: said = states, logger = console, platform = process.platform, now = () => Date.now(), newId = () => newFileId(randomFrom), probe = probeCase, replaced = (folderId) => rootReplaced(folderEntry(folderId)), folders = () => readFolders({ file: path.join(data, FOLDERS_FILE) }), referenced = null, pace = {}, open = openRegistryStoreSync, server = false, onClose = () => {} } = {}) {
  const { stretch = STRETCH, step = STEP, turn = () => new Promise((resolve) => setImmediate(resolve)), backup: backupFirst = BACKUP_FIRST, kept: keptEvery = KEPT_EVERY } = pace;
  // Whether something names file `fileId` by its id (a favorite; stage 3b's collections): a record "missing" for
  // MISSING_KEPT that is referenced stays, as one with something kept does (./file-references.mjs: read once a full read); named by
  // an id it merged (merge, decide: a collection's reference keeps the id it was added by, resolve() follows it) the same.
  const referencesNow = () => {
    if (referenced) return referenced;
    const named = fileReferences({ data });
    return (fileId) => named.has(fileId);
  };
  const shards = new Map(); // shard key ("" loose, else the folder id) -> its shard (shardFor, load)
  const coming = new Map(); // the same of one load() is reading in slices, nobody's yet
  const where = new Map(); // file id -> the key of the shard that has it, of those read
  let timer = null;
  let closed = false;
  let store = null; // the store, open (kept)
  let lookedAt = -Infinity; // when the others' writes were last taken in
  let loading = null; // a server's load(), on its way or done
  let timers = []; // a server's: its backups, its looks at documents/
  const out = new Set(); // the file ids whose records were taken out of the store since it was opened, here or by another process
  let owed = false; // whether the store may lack records it lost (restore), not looked at yet

  const shardKey = (folderId) => (folderId === null || folderId === undefined ? "" : String(folderId));
  const folderOf = (key) => (key === "" ? null : key);
  // A folder's root as the runtime that opened it said it (knowRoot: a folder of a test, or one the FolderRegistry has not yet
  // written), else the FolderRegistry's.
  const roots = new Map();
  const rootFor = (key) => roots.get(key) ?? rootOf(key);
  // Whether record `other` has left its own place (leftPlace): no file at its path, or a file there of another inode than the one it
  // knows (it moved: the file that is its own is elsewhere). A record of no inode known is where its file is. UNSAID where the disk does
  // not say now what is at its path. `from`: its folder's root where the FolderRegistry has none any more (taken off the sidebar: handedPairs).
  const leftPlace = (other, from = null) => {
    const key = shardKey(other.folderId);
    const root = key === "" ? "" : from ?? rootFor(key);
    if (key !== "" && !root) return false;
    try {
      const stat = statSync(key === "" ? other.relativePath : path.join(root, ...other.relativePath.split("/")), { bigint: true });
      if (!stat.isFile()) return true;
      const known = inodeOf(other.evidence);
      return Boolean(known && known !== `${stat.dev}:${stat.ino}`);
    } catch (error) {
      return saysGone(error) ? true : UNSAID;
    }
  };
  const aliases = new Map(); // a file id merged into another (3p) -> the record's id that merged it
  let addressIndex = null;

  // ---------- the one place a record changes ----------
  // Every change of a record goes through alter, add and remove (keep, which takes in a shard's as it is read, apart), which keep up
  // with it what is worked out of the records:
  //   - which shard has it (`where`), the shard's look-ups (`by`), the records not present (`absent`), those of them with no time gone (`undated`);
  //   - what is to be written: `unwritten`, the file ids whose records changed (made, taken out: no record of that id any more) since
  //     the shard was last written, and `dirty`, those whose evidence did (alone, it may wait: EVIDENCE_FLUSH). unwrittenIds gives both;
  //   - `notes` (② of the file tree's plan, 0.5.2; docs/folders.md "The tree's index"; ./change-notes.mjs): the records a field of which
  //     but their evidence changed, so that what lists the folder (the runtime's tree index) reads those alone again;
  //   - `base.paths`: the paths whose records changed since the folder was last read (reconcile's scope below).
  const changedRecord = (shard, record, paths) => {
    shard.unwritten.add(record.fileId);
    shard.notes.add(record.fileId);
    if (!shard.base) return;
    for (const pathKey of paths) shard.base.paths.add(pathKey);
    if (shard.base.paths.size > BASE_KEPT) shard.base = null;
  };
  // What the state of a record (`there` before; now) changes besides: the records not present, the paths in another case, the short links.
  const standing = (shard, record, was = null) => {
    if (record.state === "present") shard.absent.delete(record);
    else shard.absent.add(record);
    if (record.state !== "present" && !record.missingSince) shard.undated.add(record);
    else shard.undated.delete(record);
    const there = isThere(record);
    if (shard.byFold && (was === null || was.there !== there || was.path !== record.relativePath)) {
      if (was?.there) drop(shard.byFold, foldKey(was.path, platform), record);
      if (there) put(shard.byFold, foldKey(record.relativePath, platform), record);
    }
    if (there !== (was?.there ?? false)) addressIndex = null;
    for (const old of record.merged ?? []) aliases.set(old, record.fileId);
  };
  /** `record` of `shard` with `fields` (undefined: the field taken off): nothing where it is so already. */
  function alter(shard, record, fields) {
    let field = false;
    let evidence = false;
    for (const key in fields) {
      if (fields[key] === undefined ? !(key in record) : alike(record[key], fields[key])) continue;
      if (key === "evidence") evidence = true;
      else field = true;
    }
    if (!field && !evidence) return;
    const keys = NAMES.map((name) => LOOKUPS[name](record));
    const was = { path: record.relativePath, there: isThere(record) };
    for (const key in fields) {
      if (fields[key] === undefined) delete record[key];
      else record[key] = fields[key];
    }
    NAMES.forEach((name, at) => {
      const key = LOOKUPS[name](record);
      if (key === keys[at]) return;
      drop(shard.by[name], keys[at], record);
      put(shard.by[name], key, record);
    });
    if (evidence) shard.dirty.add(record.fileId);
    if (!field) return;
    standing(shard, record, was);
    changedRecord(shard, record, [keys[0], LOOKUPS.path(record)]);
  }
  /** `record` one of `shard`'s from now on (out of the one that had it first: letGo). */
  function add(shard, record) {
    const before = shard.records.get(record.fileId);
    if (before) remove(shard, record.fileId);
    out.delete(record.fileId);
    shard.records.set(record.fileId, record);
    where.set(record.fileId, shard.key);
    for (const name of NAMES) put(shard.by[name], LOOKUPS[name](record), record);
    standing(shard, record);
    changedRecord(shard, record, [LOOKUPS.path(record)]);
  }
  /** Record `fileId` none of `shard`'s any more. */
  function remove(shard, fileId) {
    const record = shard.records.get(fileId);
    if (!record) return;
    shard.records.delete(fileId);
    if (where.get(fileId) === shard.key) where.delete(fileId);
    shard.dirty.delete(fileId);
    for (const name of NAMES) drop(shard.by[name], LOOKUPS[name](record), record);
    shard.absent.delete(record);
    shard.undated.delete(record);
    if (isThere(record)) {
      if (shard.byFold) drop(shard.byFold, foldKey(record.relativePath, platform), record);
      addressIndex = null;
    }
    changedRecord(shard, record, [LOOKUPS.path(record)]);
  }
  /** Record `fileId` out of `shard` with nothing of it to write there: another shard's from now on (whose write says so), or as another process left it. */
  function letGo(shard, fileId) {
    remove(shard, fileId);
    shard.unwritten.delete(fileId);
    shard.era += 1;
  }
  /** The file ids of `shard` whose records changed since it was last written: each its record as it is now, or none (taken out). */
  const unwrittenIds = ({ unwritten, dirty }) => (dirty.size ? new Set([...unwritten, ...dirty]) : unwritten);
  const isUnwritten = (shard) => shard.unwritten.size > 0 || shard.dirty.size > 0;
  // Shard `key` with nothing in it yet. `busy`: a change of it under way; `others`: the file ids another process wrote meanwhile, `again`:
  // any may be another (taken in as it ends); `during`: the evidence taken in while a reconcile goes over its records; `era`: another
  // number once a record was taken out of it under a reconcile (letGo); `given`: the records a change of it made so far, by their paths
  // (make); `behind`: the store was made again after it broke, what is held here is what holds and is to be written whole; `mended`: with
  // it, that nothing of it is lost any more; `foreign`: the file ids another process wrote whose origin.json is to be looked at (syncOrigins).
  const blank = (key) => ({
    key, records: new Map(), by: Object.fromEntries(NAMES.map((name) => [name, new Map()])), byFold: null, absent: new Set(), undated: new Set(), // (byFold made as a path in another case is first asked for)
    queue: Promise.resolve(), folds: undefined, dirty: new Set(), unwritten: new Set(), notes: createChangeNotes({ kept: () => 4 * (shards.get(key)?.records.size ?? 0) }), base: null, era: 0,
    busy: false, others: new Set(), again: false, during: null, given: null, behind: false, mended: false, mixed: false, foreign: new Set(), originsOf: undefined,
    unsaid: new Map(), waiting: new Map(), // (a path nothing was said of, one that waits for such a one -> since when: reconcile)
  });
  // Records `rows` (of the store, of a shard) in the order of their ids. A shard is in that order as it is read and once another process
  // changed it (`mixed`), those made here since at its end: where several of its files changed places at once, the one gone over first tells.
  const byId = (rows) => [...rows].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const inTurn = (shard) => {
    if (shard.mixed) shard.records = new Map(byId(shard.records));
    shard.mixed = false;
  };
  // Record `raw` the store has of `fileId` one of `shard`'s as it is read: nothing changed.
  const keep = (shard, fileId, raw) => {
    const record = recordOf(fileId, raw, folderOf(shard.key));
    if (!record) return;
    shard.records.set(fileId, record);
    for (const name of NAMES) put(shard.by[name], LOOKUPS[name](record), record);
    standing(shard, record);
  };
  // `records` (a Set of some of `shard`'s) in the order the shard has them, gone through once where there are several.
  const inOrder = (shard, records) => {
    if (records.size < 2) return [...records];
    const out = [];
    for (const record of shard.records.values()) if (records.has(record)) out.push(record);
    return out;
  };
  // ---------- the store ----------
  // The store, opened as it is first needed: a command's; a server's by load(), and here where something asks before it.
  const kept = () => {
    if (!store) use(open({ data, logger }));
    return store;
  };
  // Store `next` this registry's from now on. What was read of another opening of it may be behind: read again.
  const use = (next) => {
    store = next;
    owed = true;
    lookedAt = now();
    for (const shard of shards.values()) readAgain(shard);
  };
  // What `ask` answers of the store, what it lost made good first; asked again where it was found broken, and made again, as it was asked.
  const asked = (ask) => {
    kept();
    if (owed) restore();
    const answer = ask(store);
    if (!store.behind) return answer;
    takeOthers();
    return ask(store);
  };
  /**
   * What the store has of `fileId` (`row`: { shard, record }, or null) after another process wrote it, taken in: where it is now, and out of
   * where it was. A shard a change is going over has it said (`others`), and it is taken in as that ends (settle).
   */
  function arrive(fileId, row) {
    origins.delete(fileId); // (its origin.json is as whoever wrote it said, not as this process said last)
    const to = row?.record ? row.shard : undefined;
    const at = where.get(fileId);
    if (to === undefined) out.add(fileId);
    for (const shard of coming.values()) shard.others.add(fileId);
    if (at !== undefined && at !== to) {
      const holder = shards.get(at);
      holder.mixed = true;
      if (holder.busy) holder.others.add(fileId);
      else letGo(holder, fileId);
      where.delete(fileId);
    }
    if (to === undefined) return;
    const shard = shards.get(to);
    if (!shard) loadedAll = false; // (a folder come since: read as all are next asked for)
    else if (shard.busy) shard.others.add(fileId);
    else {
      const theirs = recordOf(fileId, row.record, folderOf(to));
      const mine = shard.records.get(fileId);
      // Evidence taken in here and not written yet is laid over a record still where it was: what this process read or wrote last is
      // the file's (M2).
      const waiting = theirs && mine && shard.dirty.has(fileId) && theirs.relativePath === mine.relativePath && theirs.state === mine.state;
      if (waiting) {
        theirs.evidence = mergedEvidence(theirs.evidence, mine.evidence);
        if (mine.nativeId) theirs.nativeId = mine.nativeId;
      }
      if (!theirs) letGo(shard, fileId);
      else if (!mine) add(shard, theirs);
      else {
        alter(shard, mine, { ...Object.fromEntries(FIELDS.map((key) => [key, theirs[key]])), evidence: theirs.evidence });
        if (theirs[MORE]) mine[MORE] = theirs[MORE];
        else delete mine[MORE];
      }
      if (!waiting) shard.dirty.delete(fileId);
      shard.unwritten.delete(fileId);
      shard.foreign.add(fileId);
      shard.mixed = true;
    }
  }
  // Every record of `shard` as the store has it now (what is not written of it here stays); a shard a change is going over, as that ends.
  function readAgain(shard) {
    if (shard.busy) {
      shard.again = true;
      return;
    }
    const rows = kept().read(shard.key);
    for (const fileId of new Set([...shard.records.keys(), ...rows.keys()])) {
      if (shard.unwritten.has(fileId)) continue;
      arrive(fileId, rows.has(fileId) ? { shard: shard.key, record: rows.get(fileId) } : kept().get(fileId));
    }
    inTurn(shard);
  }
  // Records `ids` of `shard` as the store has them, whatever was changed of them here (the evidence of one still where it was stays: arrive).
  function takeBack(shard, ids) {
    for (const fileId of [...ids]) {
      const row = kept().get(fileId);
      if (shard.records.has(fileId) && row?.shard !== shard.key) letGo(shard, fileId);
      shard.unwritten.delete(fileId);
      arrive(fileId, row);
    }
  }
  /**
   * What other processes wrote since the last look, taken in; what a write that failed left changed of a shard they wrote is as the store has
   * it from then on (as until 0.5.3, which read the folder's records anew: else two present records of one file). "older" where the store was made again
   * after it broke: it may be behind what is held here, so only what is not known here is taken from it, and all that is held is to be
   * written back.
   */
  function takeOthers() {
    const changed = kept().changes();
    lookedAt = now();
    if (!changed) return null;
    if (!changed.older) {
      const wrote = new Set();
      for (const { id, shard, record } of changed.rows) {
        wrote.add(shard).add(where.get(id));
        arrive(id, record === null ? null : { shard, record });
      }
      if (changed.whole) for (const shard of [...shards.values(), ...coming.values()]) readAgain(shard);
      for (const shard of shards.values()) {
        if (shard.busy) continue; // (as its change ends: settle)
        if ((changed.whole || wrote.has(shard.key)) && !shard.behind) takeBack(shard, shard.unwritten);
        inTurn(shard);
      }
      return changed.whole ? "whole" : "rows";
    }
    // (What it lost made good first, of all but what is held here; that not done, the rest is all the same.)
    let failed = null;
    owed = true;
    try {
      restore();
    } catch (error) {
      failed = error;
    }
    for (const shard of coming.values()) shard.again = true;
    for (const shard of shards.values()) {
      for (const [fileId, raw] of kept().read(shard.key)) {
        if (where.has(fileId)) continue;
        shard.unwritten.add(fileId); // (one taken out here since the backup: out again)
        const record = out.has(fileId) || aliases.has(fileId) ? null : recordOf(fileId, raw, folderOf(shard.key));
        if (!record) continue;
        const held = isThere(record) && some(shard.by.path, LOOKUPS.path(record), isThere);
        add(shard, record);
        if (held) gone(record);
      }
      for (const fileId of shard.records.keys()) shard.unwritten.add(fileId);
      shard.behind = true;
      shard.mended = !owed && Boolean(said?.originsSync);
    }
    scheduleFlush();
    if (failed) throw failed;
    return "older";
  }
  // What another process wrote of `shard` while a change of it was worked out (`others`), taken in where it is of other files than the
  // change: the evidence of a record that is there and the change left as it is (one gone may be who a file come is, by it), a new record at a path none here has. Whether it was all so: the change
  // stands, and is written; else it is made again.
  function apart(shard) {
    if (shard.again || shard.behind) return false;
    const rows = [...shard.others].map((fileId) => [fileId, kept().get(fileId)]);
    const clear = ([fileId, row]) => {
      if (shard.unwritten.has(fileId)) return false;
      const mine = shard.records.get(fileId);
      if (row?.shard !== shard.key) return !mine;
      const theirs = recordOf(fileId, row.record, folderOf(shard.key));
      if (!theirs) return false;
      return mine ? isThere(mine) && FIELDS.every((key) => alike(mine[key], theirs[key])) : !shard.by.path.has(LOOKUPS.path(theirs));
    };
    if (!rows.every(clear)) return false;
    shard.others = new Set();
    shard.busy = false; // (arrive takes them in at once)
    for (const [fileId, row] of rows) arrive(fileId, row);
    shard.busy = true;
    return true;
  }

  // ---------- what the store lost ----------
  // Where the store broke it is made again of its last backup, hours old at most, and what of the broken one still reads
  // (./registry-prepare.mjs); a files.json of before that did not read is in it with nothing. Its shards are then said to be `lost`. What has
  // happened since to a document something is kept of is in its own origin.json (syncOrigins): where it is, and which records were
  // merged into it. So, once, before anything of those shards is read, by whichever process comes first (a command or the server):
  //   - an origin.json and a record that name two places: the one written last holds. A record put elsewhere so keeps its evidence
  //     but where the file there has another inode (a name that went to another file: the old inode would tell the wrong one);
  //   - an origin.json that says its file is gone (`missing`, `trashed`): gone, since then, whatever file has its name now;
  //   - an origin.json with no record: the record made again, there when its file is (a Native ID read there and another: not) or its folder
  //     cannot be looked at now, else "missing";
  //   - two there at one path: the one said to be there last, the other "missing" (its file went from there since);
  //   - a record merged into another since: out again, the other one naming it.
  // A file nothing is kept of is as the backup has it, or found again as a new one: no history to lose.
  // Not by a registry with no `origins`, nor in a data folder that is only read: the mark stays for the next.
  function restore() {
    for (let tries = 1; owed; tries++) {
      const lost = new Set(JSON.parse(kept().fact("lost") ?? "[]"));
      const records = lost.size && said?.originsSync && !store.only ? lostRecords(lost) : null;
      if (!records || store.writeNow({ ...records, mended: [...lost].filter((key) => !shards.has(key)) }, { beside: true }).written) {
        owed = false;
        if (records?.put.length) logger.warn?.(`[gallery] ${records.put.length} records made again, or put where their files are now, of what is kept of the files (origin.json)`);
      } else if (tries >= WRITE_TRIES) throw new Error("the files' records kept changing while those lost were made again: try again.");
      else takeOthers();
    }
  }
  // The file at `file` for a document of Native ID `native`: its evidence; null for none there; false for another document. One that is in
  // the cloud alone (a size, no block on the disk) is taken for the document's: read, it would be fetched.
  function documentAt(file, native) {
    try {
      const stat = statSync(file, { bigint: true });
      if (!stat.isFile()) return null;
      const read = native && /\.html?$/i.test(file) && !(stat.size > 1024n && stat.blocks === 0n) ? contentEvidence(readFileSync(file), file).nativeId : null;
      return read && read !== native ? false : statEvidence(stat);
    } catch {
      return null;
    }
  }
  // What of shards `lost` is to be written by those rules: { put, remove } (the store's write). What is held here is left out (takeOthers' "older").
  function lostRecords(lost) {
    const since = new Date(now()).toISOString();
    const timeOf = (value) => Date.parse(value ?? "") || 0;
    const known = new Map(); // file id -> what its origin.json says; `gone`: its file is not there (since when, its trash entry), null: it is, undefined: not said (an older Gallery's)
    for (const { fileId, origin } of said.originsSync()) {
      if (typeof (origin.folderId ?? "") !== "string" || typeof origin.relativePath !== "string" || !origin.relativePath) continue;
      const gone = !("missing" in origin) ? undefined : typeof origin.missing === "string" ? { missingSince: origin.missing, trashed: typeof origin.trashed === "string" ? origin.trashed : undefined } : null;
      known.set(fileId, { key: origin.folderId ?? "", relativePath: origin.relativePath, native: nativeIdOf(origin.nativeId), recycled: typeof origin.recycled === "string" ? origin.recycled : null, merged: idsIn(origin.merged, fileId), gone, at: timeOf(origin.at) });
    }
    const merged = new Map(); // file id -> when it was said last to be merged into another
    for (const { merged: ids, at } of known.values()) for (const fileId of ids) merged.set(fileId, Math.max(merged.get(fileId) ?? 0, at));
    const passed = (fileId) => where.has(fileId) || out.has(fileId) || aliases.has(fileId);
    const remove = new Set([...merged].filter(([fileId, at]) => {
      const row = passed(fileId) ? null : store.get(fileId);
      return row && lost.has(row.shard) && store.writtenAt(fileId) < at;
    }).map(([fileId]) => fileId));
    const come = new Map(); // file id -> { record, at }
    // The file at a place, or null where its folder is not there now (a drive away, a folder out of the sidebar), which says nothing of its files.
    const there = new Map(); // a folder -> whether it is
    const fileAt = (key, relativePath) => {
      const folder = key === "" ? path.dirname(relativePath) : rootFor(key);
      if (folder && !there.has(folder)) there.set(folder, existsSync(folder));
      return !there.get(folder) ? null : key === "" ? relativePath : path.join(folder, ...relativePath.split("/"));
    };
    for (const [fileId, { key, relativePath, native, recycled, merged: ids, gone, at }] of known) {
      if (passed(fileId) || merged.has(fileId)) continue;
      const row = store.get(fileId);
      if (!lost.has(key) && !(row && lost.has(row.shard))) continue;
      if (!row && shards.has(key) && !said.has(fileId)) continue; // (a folder held here, which knows it no more, and nothing is kept of it: given up)
      const was = row ? recordOf(fileId, row.record, folderOf(row.shard)) : null;
      const all = [...new Set([...(was?.merged ?? []), ...ids])];
      const elsewhere = !was || row.shard !== key || LOOKUPS.path(was) !== exactKey(relativePath) || (was.recycled ?? null) !== recycled
        || (gone !== undefined && ((was.state === "present") === Boolean(gone) || was.trashed !== gone?.trashed));
      const wrote = store.writtenAt(fileId);
      if (was && !(elsewhere && at > wrote)) {
        if (all.length > (was.merged?.length ?? 0)) come.set(fileId, { record: { ...was, merged: all }, at: wrote });
        continue;
      }
      const nativeId = native ?? was?.nativeId ?? null;
      const file = fileAt(key, relativePath);
      const found = file && documentAt(file, nativeId);
      const record = recordOf(fileId, {
        ...(was ? stored(was) : { format: (nativeId && /\.html?$/i.test(relativePath) ? "gallery-html" : formatOf(path.basename(relativePath))?.id) ?? null, created: new Date(at).toISOString() }),
        relativePath, nativeId, revision: newRevision(), placeholder: undefined, trashed: gone?.trashed,
        evidence: was && !(found && inodeOf(found) !== inodeOf(was.evidence)) ? was.evidence : { nativeId },
        state: recycled || gone || found === false ? "missing" : found || !file ? "present" : was?.state,
        missingSince: gone?.missingSince ?? was?.missingSince ?? since, recycled, merged: all,
      }, folderOf(key));
      if (record) come.set(fileId, { record, at });
    }
    // Where one gone was, the file there now may be another's, put there since the backup: the record the store has of its inode is there then
    // (matchFiles' inode tiers), else the next reading would give the file to the one gone, by its path. Of no record known, that rule holds.
    const names = new Map(); // a place -> { key, relativePath, evidence }, the file there now
    for (const { key, relativePath, gone } of known.values()) {
      const file = gone && lost.has(key) ? fileAt(key, relativePath) : null;
      const evidence = file && documentAt(file, null);
      if (evidence) names.set(`${key}\n${relativePath}`, { key, relativePath, evidence });
    }
    if (names.size) {
      const inodes = new Set([...names.values()].map(({ evidence }) => evidence.ino));
      const left = ({ fileId, evidence }) => inodes.has(evidence.ino) && !passed(fileId) && !come.has(fileId) && !remove.has(fileId);
      const theirs = [...lost].flatMap((key) => [...store.read(key)].map(([fileId, raw]) => recordOf(fileId, raw, folderOf(key)))).filter((record) => record && left(record) && (!isThere(record) || leftPlace(record)));
      const { pairs } = matchFiles(theirs.map((record) => ({ ...record, recent: true })), [...names].map(([relativePath, { evidence }]) => ({ relativePath, evidence })), { inodeOnly: true });
      for (const { fileId, relativePath: place } of pairs) {
        const { key, relativePath } = names.get(place);
        const record = theirs.find((each) => each.fileId === fileId);
        come.set(fileId, { record: recordOf(fileId, { ...stored(record), relativePath, state: "present", trashed: undefined, revision: newRevision() }, folderOf(key)), at: Infinity });
      }
    }
    const places = new Map(); // shard key -> Map(a path -> those there: [{ record, at }])
    for (const one of come.values()) {
      if (!isThere(one.record)) continue;
      const key = shardKey(one.record.folderId);
      if (!places.has(key)) places.set(key, new Map());
      const at = LOOKUPS.path(one.record);
      places.get(key).set(at, [...(places.get(key).get(at) ?? []), one]);
    }
    for (const [key, there] of places) {
      for (const [fileId, raw] of store.read(key)) {
        if (passed(fileId) || come.has(fileId) || remove.has(fileId)) continue;
        const record = recordOf(fileId, raw, folderOf(key));
        const others = record && isThere(record) ? there.get(LOOKUPS.path(record)) : null;
        if (!others) continue;
        const origin = known.get(fileId);
        others.push({ record, at: Math.max(store.writtenAt(fileId), origin?.key === key && exactKey(origin.relativePath) === LOOKUPS.path(record) ? origin.at : 0) });
      }
      for (const those of there.values()) for (const { record, at } of those.sort((a, b) => b.at - a.at).slice(1)) come.set(record.fileId, { record: { ...record, state: "missing", missingSince: since }, at });
    }
    return { put: [...come].map(([id, { record }]) => ({ id, shard: shardKey(record.folderId), record: stored(record) })), remove: [...remove] };
  }
  // The same for who only reads: at most once in FRESH_EVERY (`every`; -Infinity: now); one that cannot be looked at now goes by what is held here.
  let unread = null; // why the last look failed, said once
  function look(every = FRESH_EVERY) {
    if (!store || now() - lookedAt <= every) return; // (closed: as it was)
    try {
      takeOthers();
      unread = null;
    } catch (error) {
      lookedAt = now();
      if (error.message !== unread) logger.warn?.(`[gallery] what another process may have written of the files' records was not read: ${error.message}`);
      unread = error.message;
    }
  }
  // Shard `shard`, read whole, this registry's from now on.
  function settledIn(shard) {
    for (const fileId of [...shard.records.keys()]) {
      // Another shard has it here: taken there by a change not written yet, or before another process moved it (its row comes: takeOthers).
      if (where.has(fileId)) letGo(shard, fileId);
      else where.set(fileId, shard.key);
    }
    shards.set(shard.key, shard);
    addressIndex = null;
    return shard;
  }
  // Shard `key`, read the first time it is asked for.
  function shardFor(key) {
    if (shards.has(key)) {
      look();
      return shards.get(key);
    }
    const shard = blank(key);
    for (const [fileId, raw] of byId(asked((store) => store.read(key)))) keep(shard, fileId, raw);
    return settledIn(shard);
  }
  // Every change of `shard` written (one transaction; the records `where` says are another shard's are that one's to write): what
  // changes while it is written is the next write's; not written (an error), they are waiting as before. Resolves to whether they are: not where
  // another process wrote what they were worked out of (apart).
  async function writeChanges(shard) {
    for (;;) {
      if (!isUnwritten(shard) && !shard.mended) return true;
      if ((shard.others.size || shard.again) && !apart(shard)) return false;
      const { dirty, unwritten, mended } = shard;
      Object.assign(shard, { dirty: new Set(), unwritten: new Set(), mended: false });
      const put = [];
      const remove = [];
      for (const fileId of unwrittenIds({ dirty, unwritten })) {
        const record = shard.records.get(fileId);
        if (record && where.get(fileId) === shard.key) put.push({ id: fileId, shard: shard.key, record: stored(record) });
        else if (!where.has(fileId)) remove.push(fileId);
      }
      let written = false;
      try {
        ({ written } = await kept().write({ put, remove, mended: mended ? [shard.key] : [] }));
      } finally {
        if (!written) {
          for (const fileId of dirty) if (shard.records.has(fileId)) shard.dirty.add(fileId);
          for (const fileId of unwritten) shard.unwritten.add(fileId);
          shard.mended ||= mended;
        }
      }
      if (written) {
        if (!shard.unwritten.size) shard.behind = false; // (broken again meanwhile: all of it once more)
        for (const fileId of remove) out.add(fileId);
        void syncOrigins(shard, { dirty, unwritten }).catch(() => {});
        return true;
      }
      if (takeOthers() !== "older" && !(shard.others.size && apart(shard))) return false; // (made again after it broke: the same written to it)
    }
  }
  // A change of `shard` over: what other processes wrote meanwhile taken in, and, where they wrote or it is to be made again (`redo`),
  // the records it changed as the store has them, those it took from another shard back in that one; not where the store is `behind`: what
  // is held here holds, and the change is made again on it.
  function settle(shard, redo) {
    const { others, again, unwritten, dirty } = shard;
    shard.others = new Set();
    shard.again = false;
    const back = !shard.behind && (redo || others.size > 0 || again);
    takeBack(shard, back ? new Set([...others, ...unwritten, ...(redo ? dirty : [])]) : others);
    if (again) readAgain(shard);
    else inTurn(shard);
  }
  // `task(shard)` run on shard `key`, one at a time in this process, what other processes wrote taken in first, and written after (with the evidence
  // that was waiting) before it is answered. The same file's written by another meanwhile: put back, and `task` run again, the files it gives
  // records given the same (`given`: whoever asked in between was told their ids).
  function change(key, task) {
    const shard = shardFor(key);
    const run = shard.queue.then(async () => {
      const given = new Map();
      for (let tries = 1; ; tries++) {
        takeOthers();
        inTurn(shard);
        shard.busy = true;
        shard.given = given;
        let answer;
        let done = true; // (a task that throws, or a write that fails, is not made again: what it changed waits)
        try {
          answer = await task(shard);
          done = await writeChanges(shard);
        } finally {
          shard.during = null;
          shard.given = null;
          shard.busy = false;
          settle(shard, !done);
        }
        if (done) return answer;
        if (tries >= WRITE_TRIES) throw new Error("the files' records kept changing while this was written: try again.");
        logger.warn?.("[gallery] another process wrote the files' records meanwhile: read again, the change made again");
        await new Promise((resolve) => setTimeout(resolve, Math.ceil(Math.random() * TRY_AFTER * tries)));
      }
    });
    shard.queue = run.catch(() => {});
    return run;
  }
  // What a change of another shard left waiting in shards `keys` written with it (their evidence): not written, it waits.
  const writeWaiting = async (keys) => {
    for (const key of keys) {
      if (!shards.has(key)) continue;
      if (isUnwritten(shards.get(key))) await change(key, () => {}).catch((error) => logger.warn?.(`[gallery] the file registry's evidence not written: ${error.message}`));
      void syncOrigins(shards.get(key), { dirty: new Set(), unwritten: new Set() }).catch(() => {}); // (a folder a file was taken from is a changed one: its first pass)
    }
  };
  const scheduleFlush = () => {
    if (timer || closed || store?.only) return;
    timer = setTimeout(() => {
      timer = null;
      void flush().catch((error) => logger.warn?.(`[gallery] the file registry's evidence not written: ${error.message}`));
    }, EVIDENCE_FLUSH);
    timer.unref?.();
  };
  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (store?.only) return; // (a data folder that is only read: what a read said of a file is not kept, a change was refused as it was made)
    // One being written has handed its changes to the write (writeChanges): waited for too, and written here where that one fails.
    await Promise.all([...shards.values()].filter((shard) => isUnwritten(shard) || shard.mended || shard.busy).map((shard) => change(shard.key, () => {})));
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
  // The present record at `relativePath`: as it is spelled (the last of the shard's where two are there); else, where the disk takes
  // either case (`fold`), the one record whose path is it in another case.
  const recordAt = (shard, relativePath, { fold = true } = {}) => {
    const here = [...each(shard.by.path, exactKey(relativePath))].filter(isThere);
    if (here.length) return here.length === 1 ? here[0] : inOrder(shard, new Set(here)).at(-1);
    if (!fold || !folds(shard)) return null;
    if (!shard.byFold) {
      shard.byFold = new Map();
      for (const record of shard.records.values()) if (isThere(record)) put(shard.byFold, foldKey(record.relativePath, platform), record);
    }
    const alikes = [...each(shard.byFold, foldKey(relativePath, platform))];
    return alikes.length === 1 ? alikes[0] : null;
  };
  // `wanted`: a file id asked for (the migration tool's, src/migrations: the id its plan wrote down), taken when no record has it.
  const make = (shard, { relativePath, evidence = null, format = null, placeholder = false, created = null, wanted = null, explicit = false }) => {
    const before = shard.given?.get(relativePath); // (made as this change was made the first time)
    const same = before && !where.has(before.fileId) && !kept().get(before.fileId) ? before : null;
    let fileId = isFileId(wanted) && keyOfId(wanted) === undefined ? wanted : same?.fileId ?? newId();
    while (where.has(fileId)) fileId = newId();
    const given = evidenceOf(evidence ?? {});
    const record = {
      fileId, folderId: shard.key === "" ? null : shard.key, relativePath, format, evidence: given, state: "present",
      nativeId: nativeIdOf(given.nativeId), created: created ?? same?.created ?? new Date(now()).toISOString(), revision: same?.revision ?? newRevision(),
      ...(placeholder ? { placeholder: relativePath } : {}),
      ...(explicit ? { explicit: true } : {}),
    };
    shard.given?.set(relativePath, record);
    add(shard, record); // (a record not there that held the path keeps it, for recovery)
    return record;
  };
  const shardOfRecord = (record) => shards.get(shardKey(record.folderId));
  // A record's evidence taken in (a change of it marks the record to be written: its shard's `dirty`). Its Native ID is never
  // written over: evidence of another (another document at its path) is not taken, false said.
  const take = (record, evidence, { adopt = false } = {}) => {
    if (!evidence) return true;
    if (!adopt && conflicts(record, evidence, shardOfRecord(record), leftPlace)) return false;
    takeIn(record, evidence);
    return true;
  };
  // The same, known to be the record's own.
  const takeIn = (record, evidence) => {
    const next = saysMore(record.evidence, evidence) ? mergedEvidence(record.evidence, evidence) : record.evidence;
    // A Native ID read that no other record has (or Gallery's own write, `adopt`): the file's from now on.
    const read = nativeIdOf(evidence.nativeId);
    const nativeId = read || record.nativeId || next.nativeId || record.nativeId;
    if (next !== record.evidence || nativeId !== record.nativeId) alter(shardOfRecord(record), record, { evidence: next, nativeId });
  };
  const gone = (record, state = "missing", since = new Date(now()).toISOString()) => alter(shardOfRecord(record), record, { state, missingSince: record.missingSince ?? since });
  const moveTo = (record, relativePath) => {
    if (record.relativePath === relativePath && record.state === "present") return;
    alter(shardOfRecord(record), record, {
      relativePath, state: "present", trashed: undefined, recycled: undefined, missingSince: undefined, revision: newRevision(),
      ...(record.placeholder && record.placeholder !== relativePath ? { placeholder: undefined } : {}),
    });
  };
  // Another Gallery document at the path of present record `record` (its evidence read there, its Native ID not the
  // record's): the record "missing" (its path kept, for recovery; requests by its id refused: no place), a new one there.
  const split = (shard, record, evidence) => {
    gone(record);
    logger.warn?.(`[gallery] ${record.relativePath}: another Gallery document there now (another Native ID): a new file, the one known before kept as missing`);
    return make(shard, { relativePath: record.relativePath, evidence, format: record.format });
  };
  // Every shard there is, the folders' in the order of their ids, the loose one last.
  const keysThere = () => [...new Set([...readdirSafe(path.join(data, FOLDERS_SHARDS)).filter((name) => /^[\w-]+$/.test(name)), ...kept().shards().filter(Boolean)])].sort().concat("");
  let loadedAll = false;
  const loadAll = () => {
    for (const key of keysThere()) shardFor(key);
    loadedAll = true;
  };
  // A server's load: the store opened and every shard read with the others given their turn between.
  async function loadSlowly() {
    const opened = await openRegistryStore({ data, logger });
    const before = store;
    use(opened);
    await before?.close();
    restore();
    for (const key of keysThere()) {
      if (shards.has(key)) continue;
      const shard = blank(key);
      shard.busy = true;
      coming.set(key, shard);
      try {
        let rows = await store.readSlices(key);
        if (store.behind) {
          takeOthers();
          rows = await store.readSlices(key);
        }
        const clock = clockOf();
        // By their ids, as byId, but not sorted in one go: those of the same first two letters together, then each group.
        const groups = new Map();
        for (const row of rows) {
          if (clock.due()) await clock.turn();
          const head = row[0].slice(0, 2);
          const group = groups.get(head);
          if (group) group.push(row);
          else groups.set(head, [row]);
        }
        for (const head of [...groups.keys()].sort()) {
          for (const [fileId, raw] of byId(groups.get(head))) {
            if (clock.due()) await clock.turn();
            keep(shard, fileId, raw);
          }
        }
      } finally {
        coming.delete(key);
      }
      if (shards.has(key)) continue; // (asked for meanwhile, and read at once)
      shard.busy = false;
      settle(settledIn(shard), false);
    }
    loadedAll = true;
    timers = [setTimeout(() => void store?.backup(), backupFirst), setInterval(() => void store?.backup(), BACKUP_EVERY), setInterval(() => void lookKept().catch(() => {}), keptEvery)];
    for (const each of timers) each.unref?.();
    return registry;
  }
  // The key of the shard that has file `fileId`, one not read asked of the store; undefined where none has.
  const keyOfId = (fileId) => {
    look();
    const key = where.get(fileId);
    if (key !== undefined || !isFileId(fileId) || (!store && loadedAll)) return key;
    const row = asked((store) => store.get(fileId));
    return row && !shards.has(row.shard) ? row.shard : where.get(fileId); // (a shard read has it no more: taken out here, not written yet)
  };
  const shardOfId = (fileId) => {
    const key = keyOfId(fileId);
    return key === undefined ? null : shardFor(key);
  };
  // Record `fileId`, for who only looks at it: of a shard not read, by itself from the store.
  const recordOfId = (fileId) => {
    const key = keyOfId(fileId);
    if (key === undefined) return undefined;
    if (shards.has(key)) return shards.get(key).records.get(fileId);
    return recordOf(fileId, kept().get(fileId)?.record, folderOf(key)) ?? undefined;
  };
  // Whether folder `folderId`'s root is a folder now (none registered: not to be told, taken as there); UNSAID where the disk does not say.
  const rootThere = async (folderId) => {
    if (folderId === null) return true;
    const root = rootOf(folderId);
    if (!root) return true;
    const stat = await lookAt(root, { follow: true });
    return stat === UNSAID ? UNSAID : Boolean(stat?.isDirectory());
  };

  // documents/<file id>/origin.json (3p, F2's L4: ./document-states.mjs origin): where each file Gallery keeps something of
  // is (its folder id, its path, its Native ID, its folder's root, whether its file is gone, the records merged into it), so that a store that lost records, or a data folder
  // taken to another machine, finds them again (restore, recover). Written after its shard is, for a record
  // whose place, Native ID or being there changed since this process last looked (or whose evidence a write of the shard took in: a
  // commit, which keeps its history first), and only where something is kept of the file (states.has): never a folder made
  // for a file of no history. Each record looked at once a place (a large folder's shard written at each evidence flush never
  // looks at its thousands of files again); one whose state comes later has its origin.json at its next write or move, or a server's next look at documents/ (lookKept).
  // A pass reads documents/ once as it starts (states.keptIds) and asks has() with what it read: a record of no folder there is
  // passed without a look at the disk (052-ft5-origins: 160,000 existsSync in a row were 3.3 s of a large folder's first
  // read); a folder made there after it started is one whose state came later. documents/ that does not read: each record
  // asked of the disk, as before. The loop lets the event loop turn every ORIGINS_SLICE records (ORIGINS_SLICE_DISK when it
  // asks the disk), each record taken as the shard holds it then (a change made meanwhile is the one looked at).
  // Every record of a shard is looked at once a process (its first write; again once its root is another); from then on those a write
  // changed (`changes`: writeChanges') and those another process wrote since (`foreign`), so that a change costs its own records (`dirty`: those whose
  // evidence it took in, looked at whatever was written last). A command's (none of its own `states`) never goes over a whole shard: its own
  // changes alone. One pass after another, so that what is said last is what is so last.
  const origins = new Map(); // file id of one with something kept -> the origin last written (its JSON)
  let saying = Promise.resolve();
  const syncOrigins = (shard, changes) => (saying = saying.catch(() => {}).then(() => sayOrigins(shard, changes)));
  async function sayOrigins(shard, changes) {
    if (!said?.origin) return;
    const root = shard.key === "" ? null : rootFor(shard.key) ?? null;
    const whole = Boolean(states) && shard.originsOf !== root;
    if (whole) shard.originsOf = root; // (a write meanwhile looks at its own records alone)
    try {
      const ids = whole ? [...shard.records.keys()] : [...new Set([...unwrittenIds(changes), ...shard.foreign])];
      shard.foreign = new Set();
      const read = said.keptIds && (whole || ids.length > ORIGINS_FEW) ? await Promise.resolve().then(() => said.keptIds()).catch(() => null) : null;
      const kept = read instanceof Set ? read : null;
      const slice = kept ? ORIGINS_SLICE : ORIGINS_SLICE_DISK;
      let count = 0;
      for (const fileId of ids) {
        if (++count % slice === 0) await new Promise((resolve) => setImmediate(resolve));
        if (!shard.records.has(fileId) || !said.has(fileId, kept)) continue;
        look(-Infinity); // (what another process wrote since: its place of before is never said after the one that process said)
        const record = shard.records.get(fileId);
        if (!record || shard.others.has(fileId)) continue; // (another folder's now, or taken in as a change under way ends)
        const origin = { folderId: record.folderId, relativePath: record.relativePath, nativeId: record.nativeId ?? null, root, missing: record.state === "present" ? null : goodTime(record.missingSince), trashed: record.trashed ?? null, recycled: record.recycled ?? null, merged: record.merged ?? null };
        const key = JSON.stringify(origin);
        if (origins.get(fileId) === key && !changes.dirty.has(fileId)) continue;
        origins.set(fileId, key);
        await said.origin(fileId, origin);
      }
    } catch (error) {
      if (whole) shard.originsOf = undefined;
      throw error;
    }
  }
  // What a server does now and then (KEPT_EVERY): a document whose first note, version or picture is kept with nothing of its record written
  // (or by a command while no server ran: the first look goes over them all) has its origin.json too. One look at a folder's time where
  // nothing is new.
  let keptThen = { time: null, ids: new Set() };
  let looking = false;
  async function lookKept() {
    if (looking || !said?.keptIds) return;
    looking = true;
    try {
      const time = (await fs.stat(path.join(data, DOCUMENTS_FOLDER)).catch(() => null))?.mtimeMs;
      if (time === undefined || time === keptThen.time) return;
      const ids = await said.keptIds();
      if (!ids) return;
      look(-Infinity); // (one a command made known since)
      const come = new Map(); // shard -> the file ids of it come since the last look
      for (const fileId of ids) {
        const shard = keptThen.ids.has(fileId) ? null : shards.get(where.get(fileId));
        if (shard) come.set(shard, [...(come.get(shard) ?? []), fileId]);
      }
      // (Date.now, not `now`: against the disk's own clock.)
      const settled = Date.now() - time > JUST_NOW;
      if (!settled) for (const fileId of [...come.values()].flat()) if (!said.has(fileId)) ids.delete(fileId);
      for (const [shard, those] of come) await syncOrigins(shard, { dirty: new Set(), unwritten: new Set(those) });
      keptThen = { time: settled ? time : null, ids };
    } finally {
      looking = false;
    }
  }
  // The pairs across shards (3p) of files `come` of shard `key` that nothing of it is: [{ fileId, relativePath, from (the
  // shard key the record is in) }], by matchFiles' inode tiers alone over the records of the other shards gone in this very
  // while: present with their file away from their path (leftPlace: the other folder's watcher has not said so yet), or
  // "missing" for less than CROSS_RECENT; each of the same device and inode as one of `come` (looked up by it first: no
  // other record's place is looked at). `unsaid`: the inodes (inodeOf) of those records whose path the disk does not say anything of now.
  function acrossPairs(key, come) {
    const unsaid = new Set();
    const withInode = come.filter(({ evidence }) => evidence.ino && evidence.dev);
    if (!withInode.length) return { pairs: [], unsaid };
    if (!loadedAll) loadAll();
    let inodes = null;
    const candidates = [];
    const rooted = new Map(); // shard key -> its root, asked once (null: a folder taken off, whose records leftPlace would read the FolderRegistry for one by one)
    const left = (record, { key: its }) => {
      if (!rooted.has(its)) rooted.set(its, its === "" ? "" : rootFor(its) ?? null);
      return rooted.get(its) !== null && leftPlace(record, rooted.get(its));
    };
    const consider = (record, other) => {
      if (record.trashed) return;
      const gone = Date.parse(record.missingSince ?? "");
      const recent = record.state === "present" ? left(record, other) : Number.isFinite(gone) && now() - gone <= CROSS_RECENT;
      if (recent === UNSAID) unsaid.add(inodeOf(record.evidence));
      else if (recent) candidates.push({ ...record, recent: true, inodeOnly: true, shard: other.key });
    };
    for (const other of shards.values()) {
      if (other.key === key) continue;
      // The fewer of the two gone through: the files come looked up among its records, or its records among them.
      if (withInode.length <= other.records.size) {
        const found = new Set();
        for (const one of withInode) for (const record of each(other.by.ino, one.evidence.ino)) if (inodeOf(record.evidence) === inodeOf(one.evidence)) found.add(record);
        for (const record of found) consider(record, other);
      } else {
        if (other.records.size) inodes ??= new Set(withInode.map((one) => one.evidence.ino)); // (matchFiles compares the devices)
        for (const record of other.records.values()) if (record.evidence.ino && inodes.has(record.evidence.ino)) consider(record, other);
      }
    }
    if (!candidates.length) return { pairs: [], unsaid };
    const { pairs } = matchFiles(candidates, withInode, { inodeOnly: true, now: now() });
    const from = new Map(candidates.map(({ fileId, shard }) => [fileId, shard]));
    return { pairs: pairs.map((pair) => ({ ...pair, from: from.get(pair.fileId) })), unsaid };
  }
  // ---------- one folder inside another ----------
  // The pairs of files `come` of folder `key` that nothing of it is with the records of the folders taken off the sidebar that hold it
  // or are inside it (docs/folders.md "One folder inside another"; ../shared/folders.mjs foldersAround): a file is the innermost
  // registered folder's that holds it, so that such a record counts as gone from the folder it was of. Resolves to [{ fileId, relativePath,
  // by, from (that folder's id), unread?, late? }], one to one:
  //   - "inode": the same inode, at the very place the record names (written over in place or not, as in one folder), or left by its file for
  //     this path (matchFiles' tiers; a record whose file is there still is never another path's: a hard link of it is a new file); after every
  //     one of these a record missing from before whose file is back (from the recycle bin: the same size and time too). `late`: a file told
  //     so for having the time of making of the one that left its name (matchFiles: NTFS's tunnelling), that one not told yet;
  //   - "path" (`place`): the file at the very path the record names, on the same device, whatever its inode (another program replaced it
  //     whole meanwhile), as a file at the path of a present record of its own folder is that record's. Only while that folder is the one
  //     that was taken off (its identity), while nothing of this one's has been known at that path since that one was taken off, within
  //     PATH_KEPT of this one being added (later its own records would have been, and might be no more), and never a file that is another
  //     record's of either folder by its inode or its Native ID (conflicts: b renamed onto the name a left).
  // Never one of another Native ID. `unread`: a Gallery document's file that changed since the record's evidence, its content not read:
  // not known to be that document, not to be taken until it is (readHanded); one at its own place with its own inode is, where it does not
  // read (`sure`). Look-ups alone, by the files come: the records of a folder taken off are never gone through.
  // `quiet`: a Set, given the inode (inodeOf) of each file come whose pair hangs on a place the disk does not say anything of now.
  function handedPairs(key, come, { place = true, quiet = null } = {}) {
    const around = key === "" || !come.length ? null : foldersAround(key, folders());
    if (!around) return [];
    const own = shardFor(key);
    const ours = come.filter(({ relativePath }) => around.holds(relativePath));
    const pairs = [];
    const used = { records: new Set(), paths: new Set() };
    const otherDocument = (record, { evidence }) => Boolean(nativeOfRecord(record) && evidence.nativeId && nativeOfRecord(record) !== evidence.nativeId);
    const pair = (record, { relativePath, evidence }, by, from, { sure = false, late = false } = {}) => {
      const same = evidence.ino === record.evidence.ino && evidence.size === record.evidence.size && evidence.mtimeMs === record.evidence.mtimeMs;
      const unread = nativeOfRecord(record) && !evidence.nativeId && !evidence.sha256 && !same;
      pairs.push({ fileId: record.fileId, relativePath, by, from, ...(unread ? { unread: true, sure } : {}), ...(late ? { late } : {}) });
      used.records.add(record.fileId);
      used.paths.add(relativePath);
    };
    const taken = around.removed.map((folder) => ({ ...folder, shard: shardFor(folder.id) })).filter(({ shard }) => shard.records.size);
    // The records of `shard` at the place `relativePath` names in its folder.
    const at = ({ from, shard }, relativePath) => {
      const there = from(relativePath);
      return there === null ? [] : [...each(shard.by.path, exactKey(there))].filter((record) => !used.records.has(record.fileId));
    };
    const thereIn = (folder, relativePath) => at(folder, relativePath).filter(isThere);
    for (const folder of taken) for (const one of ours) {
      const inode = used.paths.has(one.relativePath) ? null : inodeOf(one.evidence);
      const record = inode && thereIn(folder, one.relativePath).find((known) => inodeOf(known.evidence) === inode && !otherDocument(known, one));
      if (record) pair(record, one, "inode", folder.id, { sure: true });
    }
    for (const gone of [false, true]) for (const folder of taken) {
      const { id, root, to, shard } = folder;
      // Those of an inode it knows elsewhere: renamed, or moved within the two.
      const moved = ours.filter(({ relativePath, evidence }) => !used.paths.has(relativePath) && inodeOf(evidence) && shard.by.ino.has(evidence.ino));
      const candidates = new Map();
      const beside = new Map(); // the records at the paths of `moved`: whether a file's time of making is that of the one that left its name (matchFiles)
      for (const one of moved) {
        for (const record of each(shard.by.ino, one.evidence.ino)) {
          if (candidates.has(record.fileId) || used.records.has(record.fileId) || record.trashed || isThere(record) === gone || inodeOf(record.evidence) !== inodeOf(one.evidence)) continue;
          const here = to(record.relativePath);
          const recased = here !== null && foldKey(here, platform) === foldKey(one.relativePath, platform);
          const left = gone || recased || leftPlace(record, root);
          if (left === UNSAID) quiet?.add(inodeOf(record.evidence));
          else if (left) candidates.set(record.fileId, { ...record, relativePath: here ?? "", recent: !gone, inodeOnly: true });
        }
        for (const record of [...at(folder, one.relativePath), ...each(own.by.path, exactKey(one.relativePath))]) beside.set(record.fileId, { ...record, relativePath: one.relativePath, recent: false, inodeOnly: true });
      }
      if (!candidates.size) continue;
      const files = new Map(moved.map((one) => [one.relativePath, one]));
      const others = [...beside.values()].filter(({ fileId }) => !candidates.has(fileId));
      const unmet = new Set(others.map(({ relativePath }) => relativePath));
      for (const { fileId, relativePath } of matchFiles([...candidates.values(), ...others], moved, { inodeOnly: true, now: now() }).pairs) {
        if (!candidates.has(fileId)) continue;
        const [record, one] = [shard.records.get(fileId), files.get(relativePath)];
        pair(record, one, "inode", id, { late: unmet.has(relativePath) && bornApart(record.evidence, one.evidence) });
      }
    }
    if (!place || !(now() - around.added <= PATH_KEPT)) return pairs;
    const still = taken.filter(({ root, identity }) => !identity || folderIdentityNow(root) === identity);
    for (const one of still.length ? ours : []) {
      const { relativePath, evidence } = one;
      if (used.paths.has(relativePath) || !evidence.dev) continue;
      const mine = [...each(own.by.path, exactKey(relativePath))]; // this folder's own there: gone before the other was taken off, or since
      for (const folder of still) {
        if (mine.some((known) => isThere(known) || !(Date.parse(known.missingSince) < folder.off))) continue;
        const record = thereIn(folder, relativePath).find((known) => known.evidence.dev === evidence.dev);
        if (!record || otherDocument(record, one)) continue;
        const clashes = [conflicts(record, evidence, folder.shard, (other) => leftPlace(other, folder.root)), conflicts(record, evidence, own, leftPlace)];
        if (clashes.includes(UNSAID) && !clashes.includes(true)) quiet?.add(inodeOf(evidence));
        if (clashes.some(Boolean)) continue;
        pair(record, one, "path", folder.id);
        break;
      }
    }
    return pairs;
  }
  // The content of the files among `relatives` that a folder taken off may have as a Gallery document and that changed since
  // (handedPairs' `unread`), read into `looked`: which document each is now. `unreadable(relative)`: told of one that does not read now.
  async function readHanded(shard, relatives, looked, readOf, unreadable) {
    const come = relatives.filter((relative) => looked.has(relative) && !recordAt(shard, relative, { fold: false })).map((relativePath) => ({ relativePath, evidence: looked.get(relativePath) }));
    await inBatches(handedPairs(shard.key, come).filter((each) => each.unread), async ({ relativePath }) => {
      const content = await readOf(relativePath).catch(() => null);
      if (content === UNSAID) unreadable(relativePath);
      else if (content) looked.set(relativePath, evidenceOf({ ...looked.get(relativePath), ...content }));
    });
  }
  // Every pair of files `come` of folder `key` with a record of another shard that a reconcile takes: { pairs, handed, waiting }. Those that a
  // folder taken off that holds it or is in it has there still, by their inode (handedPairs); then those moved here (acrossPairs: a record
  // missing since a while among them); then the others of the folders taken off (`handed`: the first and these alone). `later(relativePath)`:
  // whether more is to be known of the files there soon (a first read part way, a file the disk says nothing of now): those told by their path
  // alone, and the `late`, are `waiting` (their paths), the file that is the record's own may be read yet. `unsaid`: the inodes of those come
  // that hang on a record's place the disk does not say anything of now.
  function pairsElsewhere(key, come, later) {
    const unsaid = new Set();
    const handed = handedPairs(key, come, { quiet: unsaid }).filter((each) => !each.unread || each.sure);
    const there = handed.filter((each) => each.by === "inode" && isThere(shards.get(each.from).records.get(each.fileId)));
    const taken = new Set(there.flatMap((each) => [each.fileId, each.relativePath]));
    const free = (each) => !taken.has(each.fileId) && !taken.has(each.relativePath);
    const elsewhere = acrossPairs(key, taken.size ? come.filter(free) : come);
    for (const inode of elsewhere.unsaid) unsaid.add(inode);
    const across = elsewhere.pairs.filter(free);
    for (const each of across) taken.add(each.fileId).add(each.relativePath);
    const waits = ({ by, late, relativePath }) => (by === "path" || late) && later(relativePath);
    const theirs = [...there, ...handed.filter(free)];
    const told = theirs.filter((each) => !waits(each));
    return { pairs: [...told, ...across], handed: told, waiting: new Set(theirs.filter(waits).map((each) => each.relativePath)), unsaid };
  }
  // The record of `handed` (one of handedPairs) this shard's from now on, at its file's path, `evidence` taken in.
  function takeHanded(shard, { fileId, relativePath, from }, evidence) {
    const other = shards.get(from);
    const record = { ...other.records.get(fileId), folderId: folderOf(shard.key) };
    letGo(other, fileId);
    add(shard, record);
    alter(shard, record, { revision: newRevision() });
    moveTo(record, relativePath);
    take(record, evidence);
    return record;
  }
  // ---------- what a reconcile goes over ----------
  // A clock for a long loop: due() once it has held the server `stretch` ms (looked at each `step` calls), turn() gives the others theirs.
  const clockOf = (deciding = false) => {
    let since = performance.now();
    let count = 0;
    return {
      start: () => void (since = performance.now()),
      due: () => ++count % step === 0 && performance.now() - since >= stretch,
      turn: async () => {
        await turn(deciding);
        since = performance.now();
      },
    };
  };
  // Evidence taken in of a file while a reconcile goes over its shard: said again after the reconcile's own, read before it.
  const noteDuring = (shard, fileId, taken) => {
    if (shard.during) shard.during.set(fileId, [...(shard.during.get(fileId) ?? []), taken]);
  };
  // A present record at a listed path: of the format it is listed as, marked explicit when its path is one opened by its path alone,
  // else not (A3: one the scan lists now, a file moved out of a passed-over folder into a listed one, is listed as any).
  const settled = (shard, record, format, explicit) => {
    if ((format ?? record.format) !== record.format || explicit !== Boolean(record.explicit)) alter(shard, record, { format: format ?? record.format, explicit: explicit ? true : undefined });
  };
  // A copy of listing `present` as it is when this resolves, the others given their turn while it is copied.
  async function listingOf(present, clock) {
    if (typeof present.changedSince !== "function") return new Map(present);
    const at = present.version;
    const files = new Map();
    for (const [relative, format] of present) {
      if (clock.due()) await clock.turn();
      files.set(relative, format);
    }
    const since = present.changedSince(at);
    if (!since) return new Map(present);
    for (const relative of since) {
      if (present.has(relative)) files.set(relative, present.get(relative));
      else files.delete(relative);
    }
    return files;
  }
  /**
   * What a reconcile of `shard` goes over: every listed path and every record, or only what may be otherwise than the folder's last
   * reading left it. After a reconcile of a listing that notes its changes (./folder-tree-index.mjs ListingMap) each of its paths is held
   * by a present record of its format, each present record is at one of them, but for what `base` names: { listing, version (its
   * notes from there), paths (whose records changed since: changedRecord), unheld (listed with no record: one being made, one deferred),
   * unlisted (present records the listing has not: a folder that did not read), opened (the paths opened by themselves then) }. So the
   * next one of the same listing looks at those, at the paths the listing's notes name and at the touched ones alone: at any other path the
   * same record, the same format, nothing to say. Everything is gone over for `full`, another listing, one whose notes were let go, and
   * where a path is not plainly spelled. A listing of a few with the whole folder unread (`partial` "": a file located by itself, C1)
   * gives up no record but those `heard`: it and they are all there is to look at, and the folder's own base stands.
   * `opened`: the explicit paths, each with its format where `present` has it not. Resolves to
   * { files: Map(path -> format) of those gone over, in the listing's order; entries(): [a path's key, the path] of each; at(key): the
   * path of that key; lists(key): whether the listing has it, gone over or not; few: whether it is a listing of a few alone; records(): the records to go over, in the shard's order
   * (every state's); telling(): those a content could tell among the ones that may be off the listing; version: the listing's as it was
   * read; offers: the paths of `offered` the listing has not; rebased: whether the folder's base is made again after }.
   */
  async function scopeOf(shard, { present, opened, offered, touched, full, partial, heard }, clock) {
    const { base } = shard;
    const noting = typeof present.changedSince === "function";
    const plain = (relative) => exactKey(relative) === relative;
    let paths = null;
    let few = false;
    const since = !full && noting && base?.listing === present ? present.changedSince(base.version) : null;
    if (since) {
      paths = new Set([...since, ...base.paths, ...base.unheld, ...base.unlisted, ...touched, ...heard]);
      for (const [relative, format] of opened) if (!base.opened.has(relative) || base.opened.get(relative) !== format) paths.add(relative);
      for (const relative of base.opened.keys()) if (!opened.has(relative)) paths.add(relative);
    } else if (!full && partial.includes("")) {
      few = true;
      paths = new Set([...present.keys(), ...opened.keys(), ...heard]);
    }
    if (paths) for (const relative of offered.keys()) paths.add(relative);
    if (paths && ![...paths].every(plain)) paths = null;
    if (!paths) few = false;
    // The listing as it is now (it may change while the others have their turn), and the records then.
    const files = paths ? new Map() : await listingOf(present, clock);
    const version = noting ? present.version : null;
    if (paths?.size === 1) for (const relative of paths) if (present.has(relative)) files.set(relative, present.get(relative));
    if (paths?.size > 1) for (const [relative, format] of present) if (paths.has(relative)) files.set(relative, format);
    for (const [relative, format] of opened) if (format !== undefined && (!paths || paths.has(relative))) files.set(relative, format);
    // A path offered (reconcile's `offered`) is none of the listing's; one a present record is at is gone over as a listed one.
    const offers = new Set([...offered.keys()].filter((relative) => !files.has(relative) && !present.has(relative)));
    for (const relative of offers) if (recordAt(shard, relative, { fold: false })) files.set(relative, offered.get(relative));
    let odd = false; // a path not plainly spelled
    if (!paths) for (const relative of files.keys()) {
      if (clock.due()) await clock.turn();
      if ((odd = !plain(relative))) break;
    }
    const spelled = odd ? new Map([...files.keys()].map((relative) => [exactKey(relative), relative])) : null; // a path's key -> the path
    const at = (pathKey) => (spelled ? spelled.get(pathKey) : files.has(pathKey) ? pathKey : undefined);
    return {
      files, offers, at, version, few, rebased: noting && !few && !spelled,
      lists: (pathKey) => (paths && !few && !paths.has(pathKey) ? true : at(pathKey) !== undefined),
      *entries() {
        if (spelled) yield* spelled;
        else for (const relative of files.keys()) yield [relative, relative];
      },
      records: () => {
        if (!paths) return shard.records.values();
        const found = new Set();
        for (const pathKey of paths) for (const record of each(shard.by.path, pathKey)) found.add(record);
        return inOrder(shard, found);
      },
      *telling() {
        const tells = (record) => record.evidence.sha256 || LOOKUPS.native(record);
        if (paths && !few) {
          for (const record of shard.absent) if (tells(record)) yield record;
          for (const pathKey of paths) for (const record of each(shard.by.path, pathKey)) if (tells(record)) yield record;
        } else for (const map of [shard.by.sha256, shard.by.native]) for (const key of map.keys()) yield* each(map, key);
      },
    };
  }
  // Whether file `seen`, at record `record`'s path, is another one than the record's (null: no record, or nothing looked at).
  const anotherFile = (record, seen) => Boolean(record?.evidence.ino && seen?.ino && record.evidence.ino !== seen.ino);
  // Whether a record of `shard` has no file: gone from before, or present at a path that is none of those there (`there`: Maps of them).
  const lacksFile = (shard, ...there) => {
    for (const record of shard.absent) if (!record.trashed) return true;
    for (const record of shard.records.values()) if (isThere(record) && !there.some((paths) => paths.has(record.relativePath))) return true;
    return false;
  };
  // Evidence `seen` of an offered file, its time of making that of the record of this shard its inode, size and time are. NTFS gives a file
  // renamed onto a name another left within 15 s that one's time of making: of a listed file the record of the one that left says so
  // (matchFiles, `tunnelled`); an offered one had none. (An inode of NTFS says which use of it, so it is never a later file's.)
  const ownBirth = (shard, seen) => {
    if (platform !== "win32" || !seen.ino || !seen.birthtimeNs) return seen;
    for (const { evidence } of each(shard.by.ino, seen.ino)) {
      if (evidence.birthtimeNs && evidence.birthtimeNs !== seen.birthtimeNs && evidence.dev === seen.dev && evidence.size === seen.size && evidence.mtimeMs === seen.mtimeMs) return evidenceOf({ ...seen, birthtimeNs: evidence.birthtimeNs });
    }
    return seen;
  };
  // A record's Native ID, known or read.
  const nativeOfRecord = (record) => record.nativeId ?? record.evidence.nativeId ?? null;
  const baseName = (relative) => String(relative).split(/[\\/]/).pop();

  const registry = {
    data,
    /** Folder `folderId`'s root as the runtime that opens it knows it (./folder-store.mjs): what the registry's look at another record's place reads. */
    knowRoot(folderId, root) {
      if (folderId !== null && folderId !== undefined && typeof root === "string") roots.set(shardKey(folderId), root);
    },
    /** Every shard read (the folders' and the loose one's); a server's in slices, once, a rejection being why its store does not open. */
    async load() {
      if (!server) {
        loadAll();
        return registry;
      }
      loading ??= loadSlowly().catch((error) => {
        loading = null;
        throw error;
      });
      return loading;
    },
    /** Record `fileId` (a frozen copy), or null. */
    get(fileId) {
      return copyOf(recordOfId(fileId));
    },
    /** The present record at `relativePath` of folder `folderId` (a loose file's: folderId null, its absolute path), or null. */
    at(folderId, relativePath) {
      return copyOf(recordAt(shardFor(shardKey(folderId)), relativePath));
    },
    /** Every record of folder `folderId` (copies; each state, the trash's too); `which(record)`: those it answers true for alone. */
    records(folderId, which = null) {
      const records = [...shardFor(shardKey(folderId)).records.values()];
      return (which ? records.filter(which) : records).map(copyOf);
    },
    /**
     * How many times the records of folder `folderId` changed (② of the file tree's plan: their fields but their evidence, as this
     * process changed them or took in another's change; `notes` above): the same number while records() would list the
     * same records, so that a reader keeping what it worked out of them reads them again only once it is another.
     */
    structure(folderId) {
      return shardFor(shardKey(folderId)).notes.version;
    },
    /** The file ids of the records of folder `folderId` that changed after `structure` was `version` (a Set; one no longer there among them), or null: any may have. */
    changedSince(folderId, version) {
      return shardFor(shardKey(folderId)).notes.since(version);
    },
    /** The paths those of them are at that are there and that the folder lists (changedSince; none opened by its path where its scan does not reach), no copy made of any; null: any record may have changed. */
    pathsSince(folderId, version) {
      const shard = shardFor(shardKey(folderId));
      const since = shard.notes.since(version);
      return since && [...since].map((fileId) => shard.records.get(fileId)).filter((record) => record && isThere(record) && !record.explicit).map((record) => record.relativePath);
    },
    /** The file ids of every record of folder `folderId`. */
    ids(folderId) {
      return [...shardFor(shardKey(folderId)).records.keys()];
    },
    /** Whether a present record of folder `folderId` is at `relativePath` as it is spelled (what at() answers of it, no copy made). */
    holds(folderId, relativePath) {
      return some(shardFor(shardKey(folderId)).by.path, exactKey(relativePath), isThere); // (asked of every file of a listing: folder-light.mjs)
    },
    /** The paths of the present records of folder `folderId` whose file is the one of evidence `evidence` (its device and inode) and has left that path; UNSAID where one of them is not said now. */
    leftBy(folderId, evidence) {
      const shard = shardFor(shardKey(folderId));
      const inode = inodeOf(evidence);
      const those = inode ? [...each(shard.by.ino, evidence.ino)].filter((record) => isThere(record) && inodeOf(record.evidence) === inode).map((record) => [record.relativePath, leftPlace(record)]) : [];
      return those.some(([, seen]) => seen === UNSAID) ? UNSAID : those.filter(([, seen]) => seen).map(([relativePath]) => relativePath);
    },
    /** What is kept of folder `folderId` by `name` besides its records (note), a string, or null. */
    noted(folderId, name) {
      return kept().fact(`${name}-${shardKey(folderId)}`);
    },
    /** `value` (a string; null: none) kept so. Written when it resolves. */
    async note(folderId, name, value) {
      while (value !== registry.noted(folderId, name)) {
        const { written } = await kept().write({ facts: { [`${name}-${shardKey(folderId)}`]: value } });
        if (!written) takeOthers();
      }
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
          // The registry's store may itself be unreadable. Keep the outline available, and
          // signal unknown uniqueness (null) so folders can still issue full addresses.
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
     * says it is there); false leaves a known record's mark as it is. A file of a folder taken off the sidebar that holds this one or is
     * inside it keeps its record (handedPairs): by its inode, and, `found` (a file that was there, not one Gallery just made), by its path.
     */
    register({ folderId = null, relativePath, evidence = null, format = null, placeholder = false, fileId = null, created = null, explicit = false, found = false }) {
      const from = new Set(); // the folder taken off it came from
      return change(shardKey(folderId), (shard) => {
        const known = recordAt(shard, relativePath, { fold: false });
        if (known) {
          // (whether it is another's file not to be said now: left as it was, what is there taken in by the next reconcile)
          const clash = evidence ? conflicts(known, evidence, shard, leftPlace) : false;
          if (clash === true) return copyOf(split(shard, known, evidenceOf(evidence)));
          if (evidence && clash === false) takeIn(known, evidence);
          alter(shard, known, { ...(format ? { format } : {}), ...(explicit ? { explicit: true } : {}) });
          return copyOf(known);
        }
        const [handed] = fileId || placeholder ? [] : handedPairs(shard.key, [{ relativePath, evidence: evidenceOf(evidence ?? {}) }], { place: found });
        if (handed && (!handed.unread || handed.sure)) {
          from.add(handed.from);
          const record = takeHanded(shard, handed, evidence);
          settled(shard, record, format, explicit);
          return copyOf(record);
        }
        return copyOf(make(shard, { relativePath, evidence, format, placeholder, created, wanted: fileId, explicit }));
      }).then(async (record) => {
        await writeWaiting(from);
        return record;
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
     * record of `present` (a file the scan lists again: listed as any). A Map gives each one's format, and `present` need not hold them
     * (the runtime's: its listing stays the scan's own); a Set names some of `present`'s. One of them gone is gone as any (missing, told
     * again by its evidence: a rename in its folder). Null (not given): the caller says nothing of which are, so an explicit record whose
     * path `present` does not hold is left as it is (never made missing by a read that knows nothing of it: the review of A3).
     * `heard`: paths of records the caller looked at itself and found no longer holding their file, which may leave them though
     * `partial` covers them (C1: a file located while the folder's first full read is on its way, `partial` the whole folder, and
     * the record of its inode whose own path holds it no more: renamed while Gallery was not running, followed, never made anew).
     * `defer` (③, a folder's first read taken in part way: ./folder-discover.mjs): a listed path no record holds whose file may be one of
     * the records `partial` keeps (the same device and inode, the same content hash or Native ID as one of them: a file moved while
     * Gallery was not running into a folder read before the one it left) is left out for now, no record made of it, so that it is
     * followed as one once its old folder is read (a later reconcile of the same read, the last one whole) and never split in two
     * records; `deferred` lists them.
     * `offered`: a Map of paths `present` does not hold, each to its format's id, that may be a record's file but are given no record of
     * their own (0.5.4's plan for large folders, 3.2.3: a file registered only once it is used). Each is told as a new file at a listed path
     * is, by the same rules and together with those: a record that lost its file goes to it, from this folder or another; two alike leave
     * it in doubt. One that is no record's stays without one, nothing said of it. `claimed` lists those a present record is at now, which
     * the caller lists from then on: a path neither listed nor offered is a file gone. Each is looked at (statOf) every time it is offered:
     * the caller offers those come since. Not given: none. Of an offered file the content is read only where it has the size of a record without
     * its file. `aside`: a Map of every file there with no record (each { format }; those offered among them): with `full`, all of them are
     * offered where a record of the folder has no file, or another file is where a record's was; and a record somebody else gave one of them
     * (another process) is no file gone, but `claimed`.
     * What the registry cannot know of files it has no record of, it asks of who offers them: `stayed(relative, evidence)`: whether an offered
     * file was there, by that name, before the news now taken in: a copy, no file moved: its content tells nothing (as a copy's that has a
     * record). `cameFrom(evidence, own)`: of a file found where a record's was (`own`: that one's evidence), the path it was at before, true
     * where it was there before by a name not known, null for a new one. It was there before, and the record's own file has another
     * name now, one with no record (its inode, by the inode tiers of matchFiles): the two were renamed (a log turned over, a file set aside and another put in
     * its place), and the record goes with its file. A file written anew at the path (a program that saves by a new file, the old one kept
     * beside it) is the record's, as ever.
     * `older`: the listing may be older than what the disk says now (a level read before another program renamed what is in it, taken in
     * after): a listed path `statOf` says none is at (null) is taken as not listed. `nowhere` lists those, for the caller to take out of it.
     * Three answers (../shared/there.mjs): `statOf` and `readOf` may say UNSAID, and `unsaid` names paths of the folder the caller could not
     * look at itself (a file or a folder, listed or not): the disk does not say now what is there. Such a path is left out whole: a record at
     * or under it stays as it is, no record is made for it, it takes no other's place. And what may hang on it waits (UNSAID_WAIT at most, from
     * when it first did): a record whose file is gone, the file may be there; a file come that is like one of those, or whose own record is at such
     * a path; a file at a record's path that is another's; one of a record in another folder whose place is not to be said. Only a file told by its
     * inode is followed meanwhile. The answer's `unsaid` lists all of these, for the caller to look at again a little later (./folder-unsaid.mjs).
     * A file of `aside` that may be the one of a record that waits is offered again at each round until that is told, and named in `unsaid`.
     * `present` noting its own changes (./folder-tree-index.mjs ListingMap: `version`, `changedSince`, `keep`): only what changed since the
     * last reconcile of it is gone over (scopeOf), `touched` naming the files whose content may have; any other Map, everything. The
     * listing is read as the reconcile starts on the shard: what changes in it after is the next one's.
     * Resolves to { moved: [{ fileId, from, to, by }], made: [paths of new records], lost: [{ fileId, path }] (present before,
     * not now), verdicts: Map(path -> verdict) of the paths gone over (one it does not name is "same"), dropped: [file ids], deferred: [listed paths given no record for now: by `defer`, or nothing said of them], claimed: [paths of `offered` a
     * record is at], unsaid: [paths to look at again soon], silent: [those of them nothing is said of themselves, the others waiting for one], nowhere: [listed paths nothing is at], empty: [paths not told of, looked at too since a file told of is their record's by its inode], known: Map(path -> evidence) of the other offered ones looked at and told, skipped: "absent" (the folder's root not there, or not to be said: nothing
     * done), "replaced" (its root another folder now than the one registered: nothing done) or absent }.
     */
    async reconcile(folderId, present, { touched = new Set(), full = false, partial = [], statOf = async () => null, readOf = null, expected = () => null, arriving = () => null, skip = () => false, explicit = null, heard = new Set(), defer = false, offered = new Map(), aside = new Map(), stayed = () => false, cameFrom = () => null, unsaid = new Set(), older = false } = {}) {
      const key = shardKey(folderId);
      const told = explicit !== null; // A3: whether the caller says which are explicit (else those not in `present` left alone)
      const opened = explicit instanceof Map ? new Map(explicit) : new Map([...(explicit ?? [])].map((relative) => [relative, undefined])); // (as they are now)
      const root = await rootThere(folderId);
      if (root !== true) return { moved: [], made: [], lost: [], verdicts: new Map(), dropped: [], unsaid: root === UNSAID ? [...new Set([...touched, ...unsaid])] : [], silent: root === UNSAID ? [...unsaid] : [], skipped: "absent" };
      if (folderId !== null && replaced(folderId)) return { moved: [], made: [], lost: [], verdicts: new Map(), dropped: [], unsaid: [], silent: [], skipped: "replaced" };
      const shard = shardFor(key);
      takeOthers();
      const silent = new Set(unsaid); // the paths nothing is said of now
      // Those nothing was said of before, and those that wait for them, the caller's news not naming them (it is of some files alone, or of
      // none: a level read, a change of Gallery's own): looked at again as well, so that no answer comes while half of a rename is known.
      const still = new Set(full ? [] : [...shard.unsaid.keys(), ...shard.waiting.keys()].filter((relative) => !touched.has(relative) && !silent.has(relative)));
      const ask = { present, opened, offered, touched: silent.size || still.size ? new Set([...touched, ...silent, ...still]) : touched, full, partial, heard };
      // (Those of `aside` that wait for one, among them: told once that is, so offered until then.)
      const again = aside.size ? [...still].filter((relative) => aside.has(relative)) : [];
      if (again.length) ask.offered = new Map([...offered, ...again.map((relative) => [relative, aside.get(relative).format])]);
      const everyAside = () => new Map([...aside].map(([relative, { format }]) => [relative, format]));
      if (full && aside.size && lacksFile(shard, present, opened, aside)) ask.offered = everyAside();
      // What is looked at outside the lock: the evidence of each new path, each touched one, each one (full); the content of
      // a file that changed where another Gallery document may be there now, and of new ones where a record not there may be
      // told by it.
      const looked = new Map();
      const clock = clockOf();
      let before = await scopeOf(shard, ask, clock);
      // Listed, and none there (a level read before another program renamed a file of it, and taken in after): as one not listed, so that
      // its record goes with its file. Never one opened by its path alone, nor one Gallery is moving (each said by its own way).
      const nowhere = new Set();
      const lookedAt = [];
      for (const relative of before.files.keys()) {
        if (clock.due()) await clock.turn();
        if (!silent.has(relative) && (full || touched.has(relative) || still.has(relative) || !recordAt(shard, relative, { fold: false }))) lookedAt.push(relative);
      }
      const look = (relatives) => inBatches(relatives, async (relative) => {
        const seen = await statOf(relative);
        if (seen === UNSAID || (!seen && still.has(relative))) silent.add(relative); // (listed, and gone since: the caller's to say)
        else looked.set(relative, evidenceOf(seen ?? {}));
        if (older && seen === null && !still.has(relative) && present.has(relative) && !opened.has(relative) && expected(relative) === null) nowhere.add(relative);
      });
      for (const relative of before.offers) if (!before.files.has(relative) && !silent.has(relative)) lookedAt.push(relative);
      await look(lookedAt);
      // Another file where a record's was, found by a read of everything: the record's own may be any of those with none.
      if (full && ask.offered.size < aside.size && lookedAt.some((relative) => anotherFile(recordAt(shard, relative, { fold: false }), looked.get(relative)))) {
        ask.offered = everyAside();
        before = await scopeOf(shard, ask, clock);
        const rest = [...before.offers].filter((relative) => !looked.has(relative) && !silent.has(relative));
        await look(rest);
        lookedAt.push(...rest);
      }
      // A file told of that is, by its inode, the file of a record still at a path nobody has said it left (the watch lost that name, or
      // tells it a moment after: docs/folders.md "Bursts"): that path looked at in this round too, so that the file keeps its record and
      // never has two. One by one, as each may lead to the next (three documents that changed their names round).
      const more = new Set();
      if (older && !full) {
        const leftOf = (relative) => {
          const seen = looked.get(relative);
          const left = [];
          if (seen?.ino) for (const record of each(shard.by.ino, seen.ino)) {
            const at = record.relativePath;
            if (at === relative || !isThere(record) || inodeOf(record.evidence) !== inodeOf(seen) || looked.has(at) || silent.has(at) || nowhere.has(at) || opened.has(at) || expected(at) !== null) continue;
            // (Its name's case alone changed: a disk that tells no case apart finds the file at its old name still.)
            const away = foldKey(at, platform) === foldKey(relative, platform) || leftPlace(record);
            if (away === UNSAID) silent.add(at);
            else if (away) left.push(at);
          }
          return left;
        };
        for (let these = [...looked.keys()]; these.length; ) {
          const next = new Set();
          for (const relative of these) {
            if (clock.due()) await clock.turn();
            for (const at of leftOf(relative)) next.add(at);
          }
          these = [...next];
          for (const relative of these) more.add(relative);
          await look(these);
        }
        if (more.size) {
          heard = ask.heard = new Set([...heard, ...more]);
          ask.touched = new Set([...ask.touched, ...more]);
          before = await scopeOf(shard, ask, clock);
          lookedAt.push(...[...more].filter((relative) => before.files.has(relative)));
        }
      }
      if (nowhere.size && (await rootThere(folderId)) !== true) nowhere.clear();
      // One of those the listing has no more (its folder renamed or taken away: the news named that alone): gone where the disk says so. A
      // folder, or a file no record is at, stays not said until the caller looks at it.
      const goneSince = new Set();
      await inBatches(before.few ? [] : [...still].filter((relative) => shard.unsaid.has(relative) && !before.files.has(relative) && recordAt(shard, relative, { fold: false })), async (relative) => {
        if ((await statOf(relative)) === null) goneSince.add(relative);
      });
      if (readOf && lookedAt.length) {
        const changed = (record, seen) => Boolean(seen && (seen.size !== record.evidence.size || seen.mtimeMs !== record.evidence.mtimeMs || (seen.ino && record.evidence.ino && seen.ino !== record.evidence.ino)));
        const reads = [];
        const come = [];
        clock.start();
        for (const relative of lookedAt) {
          if (clock.due()) await clock.turn();
          if (silent.has(relative)) continue;
          const record = recordAt(shard, relative, { fold: false });
          if (!record) come.push(relative);
          else if ((record.nativeId || record.evidence.nativeId || /\.html?$/i.test(relative)) && changed(record, looked.get(relative))) reads.push(relative);
        }
        // Whether a record without its file here (or whose place is not said now) could be told by its content: only then are the new files read for theirs.
        // An offered one, of which there may be tens of thousands, only where it has the size of such a record's (or is a page, told by its
        // Native ID too), and none that was there before (`stayed`).
        const quiet = (relative) => silent.has(relative) || shard.unsaid.has(relative) || shard.waiting.has(relative);
        // By its content a record is told only by a file of its own name (src/core/documents/registry.mjs, its tiers), by its Native ID by any
        // page: those of its name and its size are read first, and are no part of the `READS_AT_MOST`.
        const nameAt = (relative) => foldKey(relative.slice(relative.lastIndexOf("/") + 1), platform);
        const sizes = new Set();
        const alike = new Set();
        if (come.length) for (const record of before.telling()) {
          if (clock.due()) await clock.turn();
          if (record.trashed || (record.state === "present" && before.lists(LOOKUPS.path(record)) && !quiet(record.relativePath))) continue;
          sizes.add(record.evidence.size);
          alike.add(`${record.evidence.size}:${nameAt(record.relativePath)}`);
        }
        const likely = [];
        if (sizes.size) for (const relative of come) {
          if (clock.due()) await clock.turn();
          const size = looked.get(relative)?.size;
          const like = alike.has(`${size}:${nameAt(relative)}`);
          const page = /\.html?$/i.test(relative);
          if (before.offers.has(relative) && ((!sizes.has(size) && !page) || stayed(relative, looked.get(relative)))) continue;
          if (like && likely.length < LIKELY_AT_MOST) likely.push(relative);
          else reads.push(relative);
        }
        // There, and what it holds does not read now: left out too, and taken by its stat alone where that lasts.
        const unreadable = (relative) => {
          const since = shard.unsaid.get(relative);
          if (since !== undefined && now() - since >= UNSAID_WAIT) return;
          silent.add(relative);
          looked.delete(relative);
        };
        const contents = (shard.contents ??= new Map());
        if (contents.size > CONTENTS_KEPT) contents.clear();
        await inBatches([...likely, ...reads.slice(0, READS_AT_MOST)], async (relative) => {
          const seen = looked.get(relative);
          const as = seen && `${seen.size}:${seen.mtimeMs}:${seen.ino}`;
          const kept = contents.get(relative);
          const content = kept && kept.as === as ? kept.content : await readOf(relative).catch(() => null);
          if (content === UNSAID) return unreadable(relative);
          if (!content) return;
          looked.set(relative, evidenceOf({ ...seen, ...content }));
          if (defer && as) contents.set(relative, { as, content });
        });
        if (!defer) contents.clear();
        await readHanded(shard, lookedAt, looked, readOf, unreadable);
      }
      return change(key, async (shard) => {
        const moved = [];
        const made = [];
        const lost = [];
        const dropped = [];
        const verdicts = new Map();
        const clock = clockOf(true);
        const { era } = shard;
        const during = new Map(); // file id -> the evidence of it taken in while its shard is gone over: [{ evidence, adopt }]
        shard.during = during;
        const scope = await scopeOf(shard, ask, clock);
        const { files, offers } = scope;
        await inBatches([...nowhere], async (relative) => { if ((await statOf(relative)) !== null) nowhere.delete(relative); }); // (made again meanwhile)
        if (scope.rebased) shard.base = null; // (made again at the end: a reconcile cut short leaves none)
        // A file at a present record's path: that file (its format as read now), but another Native ID.
        const vanished = [];
        const apart = new Map(); // file id -> the path another Native ID now holds (never matched to it)
        const unlisted = new Set(); // the paths of present records the listing has not, kept
        const found = []; // those of `aside` with a record all the same
        const swapped = new Map(); // file id -> the path its own file is at now, another one put where it was
        const unheld = new Set(); // the paths listed with no record, or whose file was not taken in: to be looked at again
        // Three answers (above): what is not said now, since when, and who waits for it.
        const time = now();
        for (const relative of [...shard.unsaid.keys()]) if ((full || touched.has(relative) || goneSince.has(relative) || looked.has(relative)) && !silent.has(relative)) shard.unsaid.delete(relative);
        for (const relative of silent) {
          if (!shard.unsaid.has(relative)) shard.unsaid.set(relative, time);
          if (!offers.has(relative)) unheld.add(relative);
        }
        const holding = shard.unsaid.size > 0 && [...shard.unsaid.values()].some((since) => time - since < UNSAID_WAIT);
        const waits = new Set();
        // (each path by its own time: one that waited long enough is decided then, by all there is to tell it, whatever else is not said yet)
        const over = (relative) => shard.waiting.has(relative) && time - shard.waiting.get(relative) >= UNSAID_WAIT;
        const wait = (relative) => {
          const since = shard.waiting.get(relative) ?? time;
          if (time - since >= UNSAID_WAIT) return false;
          shard.waiting.set(relative, since);
          waits.add(relative);
          return true;
        };
        // Whether `relativePath` is under a subfolder the listing did not read whole: its record not given up. (③: `partial` may hold
        // thousands of folders, a first read part way: each record's folders above it looked up in a set, never every folder of it.)
        const unreadDirs = new Set(partial);
        const unread = (relativePath) => {
          if (heard.has(relativePath)) return false;
          if (unreadDirs.has("")) return true;
          for (let dir = relativePath; dir.includes("/"); ) {
            dir = dir.slice(0, dir.lastIndexOf("/"));
            if (unreadDirs.has(dir) || shard.unsaid.has(dir)) return true;
          }
          return unreadDirs.has(relativePath) || shard.unsaid.has(relativePath);
        };
        // Whether another record of the folder has left its place: gone by this round's own listing too, where the disk does not say of it
        // (the two said alike: that one is given up or followed in this very round).
        const leftHere = (other) => {
          const seen = leftPlace(other);
          return seen === UNSAID && !scope.lists(LOOKUPS.path(other)) && !unread(other.relativePath) ? true : seen;
        };
        // The one path with no record the file of `record` is at now, by the inode tiers, or null. (Those looked at by their inode, as one is first asked for.)
        let byInode = null;
        const ownNow = (record) => {
          if (!byInode) {
            byInode = new Map();
            for (const [relative, seen] of looked) if (seen.ino && !some(shard.by.path, exactKey(relative), isThere)) put(byInode, inodeOf(seen), relative);
          }
          const those = [...each(byInode, inodeOf(record.evidence))];
          if (those.length !== 1) return null;
          return matchFiles([{ ...record, recent: true }], [{ relativePath: those[0], evidence: ownBirth(shard, looked.get(those[0])) }], { inodeOnly: true }).pairs[0]?.relativePath ?? null;
        };
        // The files at present records' places with another inode than theirs that are, by it, a document a folder taken off had there last (one
        // folder inside another): that one's, never the record's (what a folder taken off keeps may be of a file gone long since).
        const others = [];
        for (const [relative, seen] of looked) {
          if (clock.due()) await clock.turn();
          if (seen.ino && anotherFile(recordAt(shard, relative, { fold: false }), seen)) others.push({ relativePath: relative, evidence: seen });
        }
        const doubtful = new Set(); // the inodes of those that may be
        const theirs = new Set(handedPairs(key, others, { place: false, quiet: doubtful }).map((each) => each.relativePath));
        // The present records, one after another, the others given their turn between (./file-registry.mjs's head, "In slices").
        for (const record of scope.records()) {
          if (clock.due()) await clock.turn();
          if (!isThere(record) || shard.records.get(record.fileId) !== record) continue;
          const pathKey = LOOKUPS.path(record);
          const relative = scope.at(pathKey);
          if (relative === undefined || nowhere.has(relative)) {
            if (aside.has(record.relativePath)) { // given its record by somebody else since the caller looked: there, and to be listed
              found.push(record.relativePath);
              unlisted.add(pathKey);
            } else if (!unread(record.relativePath) && (told || !record.explicit)) vanished.push(record);
            else unlisted.add(pathKey);
            continue;
          }
          const seen = looked.get(relative);
          const clash = theirs.has(relative) || (seen ? (doubtful.has(inodeOf(seen)) ? UNSAID : conflicts(record, seen, shard, leftHere)) : false);
          if (clash && (clash === UNSAID || holding) && wait(relative)) {
            unheld.add(relative);
            verdicts.set(relative, "same");
            continue;
          }
          if (clash === true) {
            vanished.push(record);
            apart.set(record.fileId, relative);
            continue;
          }
          const verdict = anotherFile(record, seen) ? "replaced" : "same";
          const own = verdict === "replaced" && (offers.size || aside.size) ? ownNow(record) : null;
          const mayHave = verdict === "replaced" && holding && own === null && aside.size > 0; // (its own file may be where nothing is said of)
          const from = own === null && !mayHave ? null : cameFrom(seen, record.evidence);
          const left = typeof from === "string" ? leftPlace({ folderId: record.folderId, relativePath: from, evidence: seen }) : from === true;
          if (left && (left === UNSAID || mayHave) && wait(relative)) {
            unheld.add(relative);
            verdicts.set(relative, "same");
            continue;
          }
          if (left === true && own !== null) {
            vanished.push(record);
            apart.set(record.fileId, relative);
            swapped.set(record.fileId, own);
            continue;
          }
          if (seen) {
            takeIn(record, seen);
            for (const { evidence, adopt } of during.get(record.fileId) ?? []) take(record, evidence, { adopt }); // read after what is taken in here
          }
          settled(shard, record, files.get(relative), opened.has(relative));
          verdicts.set(relative, verdict);
        }
        const away = new Set(vanished);
        const staying = (record) => isThere(record) && !away.has(record);
        const come = [];
        const deferred = []; // the files listed that no record is made of now
        for (const [pathKey, relative] of scope.entries()) {
          if (clock.due()) await clock.turn();
          if (some(shard.by.path, pathKey, staying)) continue;
          if (silent.has(relative)) deferred.push(relative);
          else if (skip(relative) || nowhere.has(relative)) unheld.add(relative);
          else come.push({ relativePath: relative, evidence: looked.get(relative) ?? evidenceOf({}) });
        }
        for (const relative of offers) {
          if (clock.due()) await clock.turn();
          if (!files.has(relative) && !skip(relative) && !silent.has(relative)) come.push({ relativePath: relative, evidence: ownBirth(shard, looked.get(relative) ?? evidenceOf({})) });
        }
        // ---- From here to the records gone, at once: who is who is decided and written down with nobody's turn between.
        // Gallery's own moves, as it said them: a file it moves (expected: from where to where) and one it brings back
        // (arriving: the record a path is coming to hold, from its own trash); a path it is making (skip: 新建's) left to it.
        const pairs = [];
        const paired = new Set(); // the file ids of `pairs`
        const said = new Set();
        const pair = (each) => {
          pairs.push(each);
          paired.add(each.fileId);
        };
        for (const each of come) {
          const fileId = arriving(each.relativePath);
          const record = fileId ? shard.records.get(fileId) : null;
          if (record && (record.state !== "present" || away.has(record)) && !paired.has(fileId)) {
            pair({ fileId, relativePath: each.relativePath, by: "expected" });
            said.add(each.relativePath);
          }
        }
        for (const record of vanished) {
          if (paired.has(record.fileId)) continue;
          const to = expected(record.relativePath);
          const target = to && come.find((each) => foldKey(each.relativePath, platform) === foldKey(to, platform) && !said.has(each.relativePath));
          if (target) {
            pair({ fileId: record.fileId, relativePath: target.relativePath, by: "expected" });
            said.add(target.relativePath);
          }
        }
        for (const [fileId, relativePath] of swapped) {
          if (paired.has(fileId) || said.has(relativePath)) continue;
          pair({ fileId, relativePath, by: "inode" });
          said.add(relativePath);
        }
        // The rest by their evidence (the contract's matchFiles): those gone in this batch, and those missing or pending from
        // before; a hash or a Native ID a present file that stays has (a copy's original) tells nothing. Told only of the files and the
        // records that have something alike (their inode, Native ID, content or path): it pairs, and doubts, no others.
        const near = new Set();
        const asked = new Map(); // a look-up -> Map(key -> whether one of its records may be a file come): a content many files have asked of once
        const mayBe = (record) => !paired.has(record.fileId) && (away.has(record) ? isThere(record) : record.state !== "present" && !record.trashed);
        // (three answers: a file of the inode of a record whose own path is not said may be that one's, whoever else it is like: none is told it)
        const quietAt = (record) => isThere(record) && (shard.unsaid.has(record.relativePath) || waits.has(record.relativePath));
        const quietOnes = new Set(holding ? come.filter(({ relativePath, evidence }) => !over(relativePath) && some(shard.by.ino, evidence.ino, quietAt)).map((each) => each.relativePath) : []);
        const untold = !shard.absent.size && !vanished.length ? [] : come.filter(({ relativePath, evidence }) => {
          if (said.has(relativePath) || quietOnes.has(relativePath)) return false;
          let close = false;
          for (const [map, key] of [[shard.by.ino, evidence.ino], [shard.by.native, evidence.nativeId], [shard.by.sha256, evidence.sha256], [shard.by.path, exactKey(relativePath)]]) {
            if (!map.has(key)) continue;
            if (!asked.has(map)) asked.set(map, new Map());
            let found = asked.get(map).get(key);
            if (found === undefined) {
              const those = [...each(map, key)].filter(mayBe);
              for (const record of those) near.add(record);
              asked.get(map).set(key, (found = those.length > 0));
            }
            close ||= found;
          }
          return close;
        });
        // Of those, a file that a folder taken off has the record of (one folder inside another) is that record's before a path, a Native ID or
        // a content makes it one of this folder's own gone: that record was its file's after. Where one of this folder's has its inode: that
        // one's if it went in this very batch; if it was gone before, the other's only if that is not.
        const alike = (record, { evidence }) => mayBe(record) && inodeOf(record.evidence) === inodeOf(evidence) && !bornApart(record.evidence, evidence);
        const hasIts = (each, may) => some(shard.by.ino, each.evidence.ino, (record) => alike(record, each) && may(record));
        const later = (relative) => defer || (holding && !over(relative));
        const first = pairsElsewhere(key, untold.filter((each) => !hasIts(each, (record) => away.has(record))), later);
        const before = new Set(untold.filter((each) => hasIts(each, (record) => !away.has(record))).map((each) => each.relativePath));
        const handed = first.handed.filter((each) => !before.has(each.relativePath) || (each.by === "inode" && isThere(shards.get(each.from).records.get(each.fileId))));
        for (const relative of before) first.waiting.delete(relative);
        const candidates = [...near].map((record) => (away.has(record)
          ? { ...record, recent: true, ...(apart.has(record.fileId) ? { not: apart.get(record.fileId) } : {}) }
          // A record whose file went to the system's recycle bin (`recycled`): told back by its inode alone (put back from the
          // bin, the same file), never by its path, name, content or Native ID (another file made there meanwhile).
          // One gone a moment ago in an earlier batch (`justGone`: a burst's news with no names, the new name found by a look after it):
          // told by its inode and its time of making though it was written since, as one gone in this batch is.
          : { ...record, recent: false, justGone: !record.trashed && now() - Date.parse(record.missingSince) <= CROSS_RECENT, ...(record.recycled ? { inodeOnly: true } : {}) }));
        const held = { sha256: { has: (hash) => some(shard.by.sha256, hash, staying) }, nativeIds: { has: (native) => some(shard.by.native, native, staying) } };
        const across = new Set(); // the shards records were taken from
        const bring = (each) => {
          const other = shards.get(each.from);
          const record = other?.records.get(each.fileId);
          if (!record) return;
          letGo(other, each.fileId);
          add(shard, { ...record, folderId: folderOf(key) });
          pair({ fileId: each.fileId, relativePath: each.relativePath, by: each.by, fromFolder: each.from === "" ? null : each.from });
          across.add(each.from);
        };
        handed.forEach(bring);
        const early = new Set([...handed.map((each) => each.relativePath), ...first.waiting]);
        for (const each of first.unsaid.size ? untold : []) if (first.unsaid.has(inodeOf(each.evidence)) && !over(each.relativePath)) early.add(each.relativePath); // (that one's or not: not to be said yet)
        const matched = matchFiles(candidates, early.size ? untold.filter((each) => !early.has(each.relativePath)) : untold, { held, now: now() });
        // (While something is not said, by the inode alone; one that waited long enough, or whose file did, by whatever tells it.)
        for (const each of matched.pairs) if (!holding || each.by === "inode" || over(each.relativePath) || over(shard.records.get(each.fileId).relativePath)) pair(each);
        // Across shards (3p, F2's M4): a file come here that nothing of this folder is, and a record of another folder's
        // shard (or the loose one's) gone in this very while, its file away from its path or missing for less than
        // CROSS_RECENT, of the same device and inode: the inode tiers of matchFiles alone (1b's rules), one to one. That
        // record moves into this shard, its file id and its state the same, out of its own at once (one row written: the two folders' change).
        const taken = new Set(pairs.map((each) => each.relativePath));
        const left = come.filter((each) => !taken.has(each.relativePath) && !matched.unsure.paths.has(each.relativePath) && !quietOnes.has(each.relativePath));
        const elsewhere = pairsElsewhere(key, left, later); // and those of a folder taken off that holds this one, or is inside it
        elsewhere.pairs.forEach(bring);
        for (const each of pairs) taken.add(each.relativePath);
        const waiting = new Set([...first.waiting, ...elsewhere.waiting]);
        for (const { fileId, relativePath, by, fromFolder } of pairs) {
          const record = shard.records.get(fileId);
          if (!record) continue; // (another folder's by now: a move made meanwhile)
          const from = record.relativePath;
          const back = fromFolder === undefined && exactKey(from) === exactKey(relativePath) && record.state !== "present";
          if (fromFolder !== undefined) alter(shard, record, { revision: newRevision() }); // another folder's: a new place whatever its path
          moveTo(record, relativePath);
          take(record, looked.get(relativePath));
          settled(shard, record, files.get(relativePath) ?? ask.offered.get(relativePath), opened.has(relativePath));
          verdicts.set(relativePath, back ? "same" : "moved");
          if (!back) moved.push({ fileId, from, to: relativePath, by, ...(fromFolder !== undefined ? { fromFolder } : {}) });
        }
        // A record in doubt is "pending" (待确认) where one of the files it may be is given a record; in doubt for offered files alone
        // (`offered`: none is made of them, there would be nothing to choose from) it is "missing".
        const doubted = new Set(matched.unsure.fileIds);
        if (offers.size && doubted.size) {
          const theirs = come.filter((each) => matched.unsure.paths.has(each.relativePath) && !offers.has(each.relativePath));
          for (const fileId of matched.unsure.fileIds) {
            const record = shard.records.get(fileId);
            const like = record && theirs.some((each) => (record.evidence.ino && record.evidence.ino === each.evidence.ino) || (record.evidence.sha256 && record.evidence.sha256 === each.evidence.sha256) || (nativeOfRecord(record) && nativeOfRecord(record) === each.evidence.nativeId) || record.relativePath === each.relativePath);
            if (!like) doubted.delete(fileId);
          }
        }
        const since = new Date(now()).toISOString();
        for (const record of vanished) {
          if (paired.has(record.fileId) || shard.records.get(record.fileId) !== record) continue;
          if (holding && wait(record.relativePath)) { // its file may be where nothing is said of
            unlisted.add(LOOKUPS.path(record));
            continue;
          }
          gone(record, doubted.has(record.fileId) ? "pending" : "missing", since);
          lost.push({ fileId: record.fileId, path: record.relativePath });
        }
        for (const fileId of doubted) {
          const record = shard.records.get(fileId);
          if (record && record.state === "missing" && !holding) alter(shard, record, { state: "pending" });
        }
        // Missing records: their time gone known from now (one of before had none).
        for (const record of [...shard.undated]) alter(shard, record, { missingSince: since });
        // ---- Decided. The new files' records made, the others given their turn between.
        // ③ (`defer`): a path whose file may be a record kept under `partial` (by its inode, its hash, its Native ID) left for later.
        const kept = (record) => staying(record) && !scope.lists(LOOKUPS.path(record));
        const mayBeKept = ({ ino, dev, sha256, nativeId }) => (Boolean(ino) && some(shard.by.ino, ino, (record) => (record.evidence.dev ?? "") === (dev ?? "") && kept(record))) || some(shard.by.sha256, sha256, kept) || some(shard.by.native, nativeId, kept);
        // Three answers: a file like a record gone, waiting, or at a path nothing is said of (by its inode, its hash, its Native ID; a record gone
        // before at its path too), or of a record in another folder whose place is not said: it may be that one's, no record made of it yet.
        const doubting = holding || elsewhere.unsaid.size > 0 || first.unsaid.size > 0;
        const inDoubt = ({ relativePath, evidence }) => {
          if (elsewhere.unsaid.has(inodeOf(evidence)) || first.unsaid.has(inodeOf(evidence))) return true;
          if (!holding) return false;
          const waiting = (record) => (isThere(record) ? quietAt(record) : !record.trashed);
          return quietOnes.has(relativePath) || some(shard.by.ino, evidence.ino, waiting) || some(shard.by.native, evidence.nativeId, waiting) || some(shard.by.sha256, evidence.sha256, waiting) || some(shard.by.path, exactKey(relativePath), (record) => !isThere(record) && !record.trashed);
        };
        // (None made where this folder was taken off and its files are another's now: its runtime is about to close.) An offered one is made none
        // either; where it may be the file of a record that waits, it waits with it.
        for (const each of come.length && handedOver(key, folders()) ? [] : come) {
          const offered = offers.has(each.relativePath);
          if (taken.has(each.relativePath) || (offered && !doubting)) continue;
          if (clock.due()) await clock.turn();
          if ((inDoubt(each) || (waiting.has(each.relativePath) && !defer)) && wait(each.relativePath)) {
            if (offered) continue;
            deferred.push(each.relativePath);
            unheld.add(each.relativePath);
            continue;
          }
          if (offered) continue;
          if (defer && (waiting.has(each.relativePath) || mayBeKept(each.evidence))) {
            deferred.push(each.relativePath);
            unheld.add(each.relativePath);
            continue;
          }
          make(shard, { relativePath: each.relativePath, evidence: each.evidence, format: files.get(each.relativePath) ?? null, explicit: opened.has(each.relativePath) });
          made.push(each.relativePath);
          verdicts.set(each.relativePath, matched.unsure.paths.has(each.relativePath) ? "pending" : "new");
        }
        // One gone MISSING_KEPT ms with nothing kept under its file id, and nothing naming it (a favorite; a collection, stage 3b),
        // dropped by a full read (one with history, notes, review stays, for recovery; one in the system's recycle bin too, the same way).
        if (full && states) {
          let named = null;
          for (const record of inOrder(shard, shard.absent)) {
            if (clock.due()) await clock.turn();
            if (record.state !== "missing" || record.trashed || !(now() - Date.parse(record.missingSince) > MISSING_KEPT) || shard.records.get(record.fileId) !== record) continue;
            if (states.has(record.fileId) || [record.fileId, ...(record.merged ?? [])].some(named ??= referencesNow())) continue;
            remove(shard, record.fileId);
            dropped.push(record.fileId);
          }
        }
        // The offered paths a record is at now: the caller lists them from here on (until it does, they are looked at each time).
        const claimed = found;
        const known = new Map();
        for (const relative of offers) {
          if (clock.due()) await clock.turn();
          if (some(shard.by.path, exactKey(relative), isThere)) claimed.push(relative);
          else if (looked.has(relative) && !waits.has(relative)) known.set(relative, looked.get(relative)); // (one that waits: come still, as far as is told)
        }
        for (const relative of claimed) unlisted.add(exactKey(relative));
        if (!partial.includes("")) for (const relative of [...shard.waiting.keys()]) if (!waits.has(relative)) shard.waiting.delete(relative);
        if (scope.rebased && shard.era === era) {
          shard.base = { listing: present, version: scope.version, paths: new Set(), unheld, unlisted, opened };
          present.keep?.(scope.version);
        }
        return { moved, made, lost, verdicts, dropped, across, deferred, claimed, known, unsaid: [...new Set([...silent, ...waits])], silent: [...silent], nowhere: [...nowhere], empty: [...more] };
      }).then(async ({ across, ...answer }) => {
        await writeWaiting(across);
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
      // Across folders: one row, which says the other folder from then on.
      shardFor(from);
      return change(to, (shard) => {
        const own = shards.get(where.get(fileId));
        const record = own?.records.get(fileId);
        if (!record) return null;
        const holder = recordAt(shard, relativePath, { fold: false });
        if (holder && holder.fileId !== fileId) throw Object.assign(new Error(`${relativePath} is another file's`), { code: "TAKEN" });
        let next = record;
        if (own !== shard) {
          letGo(own, fileId);
          add(shard, (next = { ...record, folderId: folderOf(to) }));
        }
        moveTo(next, relativePath);
        return copyOf(next);
      }).then(async (moved) => {
        await writeWaiting([from]);
        return moved;
      });
    },
    /** Record `fileId`'s state set (`state`: one of FILE_STATES; `trashed`: its trash entry, with "missing"). */
    mark(fileId, state, { trashed } = {}) {
      if (!FILE_STATES.includes(state)) throw new Error(`no state ${state} (src/core/documents/registry.mjs FILE_STATES)`);
      const key = keyOfId(fileId);
      if (key === undefined) return Promise.resolve(null);
      return change(key, (shard) => {
        const record = shard.records.get(fileId);
        if (!record) return null;
        if (state === "present") alter(shard, record, { state, trashed: undefined, recycled: undefined, missingSince: undefined });
        else {
          gone(record, state);
          if (typeof trashed === "string") alter(shard, record, { trashed, placeholder: undefined });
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
          alter(shard, record, { relativePath: fields.relativePath, revision: newRevision() });
        }
        if (fields.state === "present") alter(shard, record, { state: "present", missingSince: undefined, recycled: undefined, ...(record.state !== "present" ? { revision: newRevision() } : {}) });
        else if (FILE_STATES.includes(fields.state)) gone(record, fields.state);
        const set = {};
        if (typeof fields.created === "string" && goodTime(fields.created)) set.created = goodTime(fields.created);
        // In the system's recycle bin (3p): when it went there (null: no more); "missing" with it.
        if (fields.recycled === null) set.recycled = undefined;
        else if (typeof fields.recycled === "string" && record.state !== "present") set.recycled = fields.recycled;
        if (Array.isArray(fields.declined)) {
          const declined = [...new Set([...(record.declined ?? []), ...fields.declined.filter((each) => isFileId(each) && each !== fileId)])];
          if (declined.length) set.declined = declined;
        }
        if (fields.trashed === null) set.trashed = undefined;
        else if (typeof fields.trashed === "string") set.trashed = fields.trashed;
        if (fields.placeholder === null) set.placeholder = undefined;
        else if (typeof fields.placeholder === "string") set.placeholder = fields.placeholder;
        if (typeof fields.format === "string") set.format = fields.format;
        alter(shard, record, set);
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
      const before = record.evidence;
      take(record, evidence);
      noteDuring(shard, fileId, { evidence, adopt: false });
      if (record.evidence !== before) scheduleFlush();
      return copyOf(record);
    },
    /**
     * A write of Gallery's own of file `fileId` (`evidence`: the file's after it): taken in at once (a read of the registry
     * right after sees it) and its shard's write started at once, not left for EVIDENCE_FLUSH, so that a process ended right
     * after never leaves its record with the evidence of before (the next start would not know the file). Resolves to the
     * record once written.
     */
    // `now` false (the server's DocumentService): the write is not waited for, and one that fails waits for the next. True (a command with no
    // server, before it lets the file's lock go): it is.
    written(fileId, evidence, { now = true } = {}) {
      const shard = shardOfId(fileId);
      const record = shard?.records.get(fileId);
      if (!record || !evidence) return Promise.resolve(copyOf(record));
      take(record, evidence, { adopt: true }); // Gallery's own write: what it wrote is the file's (its Native ID too), never a conflict
      noteDuring(shard, fileId, { evidence, adopt: true });
      const writing = change(shard.key, (current) => copyOf(current.records.get(fileId)));
      if (now) return writing;
      writing.catch((error) => {
        logger.warn?.(`[gallery] the file registry's evidence not written: ${error.message}`);
        scheduleFlush();
      });
      return Promise.resolve(copyOf(record));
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
      const record = recordOfId(fileId);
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
        remove(shard, fileId);
        return copyOf(was);
      });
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
      // One write, whichever folders they are of: 甲's row out and, taking its place, 乙's with 甲's folder (two present records never at one path).
      const target = takesPlace ? fromKey : intoKey;
      const record = await change(target, (shard) => {
        const theirs = shards.get(where.get(fromId));
        const own = shards.get(where.get(intoId));
        if (!theirs || !own) throw Object.assign(new Error(`no record ${theirs ? intoId : fromId}`), { code: "MISSING" });
        const from = theirs.records.get(fromId);
        const into = own.records.get(intoId);
        const fields = { ...(named.length ? { merged: named } : {}), declined: declined.length ? declined : undefined };
        if (takesPlace) {
          if (some(shard.by.path, exactKey(from.relativePath), (holder) => isThere(holder) && holder.fileId !== fromId && holder.fileId !== intoId)) throw Object.assign(new Error(`${from.relativePath} is another file's`), { code: "TAKEN" });
          Object.assign(fields, {
            relativePath: from.relativePath, state: "present", trashed: undefined, recycled: undefined, missingSince: undefined, revision: newRevision(),
            evidence: mergedEvidence(into.evidence, from.evidence), format: from.format ?? into.format, ...(from.nativeId ? { nativeId: from.nativeId } : {}),
          });
        }
        letGo(theirs, fromId);
        shard.unwritten.add(fromId); // (no shard's from now on: its row taken out by this write)
        let next = into;
        if (own !== shard) {
          letGo(own, intoId);
          add(shard, (next = { ...into, folderId: folderOf(target) }));
        }
        alter(shard, next, fields);
        return copyOf(next);
      });
      await writeWaiting(new Set([fromKey, intoKey]));
      for (const old of named) aliases.set(old, intoId);
      // What is kept of 甲 merged into 乙's by the state store, told the file as it is now (the hash of its text, as the edit
      // engine's review keeps it: the review that saw it stays, the review's M3) and whose file it is (`own`).
      const root = target === "" ? "" : rootFor(target);
      const file = record && (target === "" ? record.relativePath : root ? path.join(root, ...record.relativePath.split("/")) : null);
      const bytes = file ? await fs.readFile(file).catch(() => null) : null;
      const current = bytes ? createHash("sha256").update(bytes).digest("hex").slice(0, 16) : null;
      const state = states?.merge ? await states.merge(fromId, intoId, { current, own: takesPlace ? "from" : "into" }).catch((error) => ({ error: error.message })) : null;
      const holder = shards.get(where.get(intoId));
      if (holder) void syncOrigins(holder, { dirty: new Set([intoId]), unwritten: new Set() }).catch(() => {}); // (one nothing was kept of has 甲's now)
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
        const alikes = new Set([...each(shard.by.ino, record.evidence.ino), ...each(shard.by.native, nativeOfRecord(record)), ...each(shard.by.sha256, record.evidence.sha256)]);
        for (const other of inOrder(shard, alikes)) {
          if (other.fileId === fileId || !isThere(other) || record.declined?.includes(other.fileId)) continue;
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
      return [...shards.values()].flatMap((shard) => inOrder(shard, new Set([...shard.absent].filter((record) => record.state === "pending")))).map(copyOf);
    },
    /**
     * The records of folder `folderId` made again of the origin.json files that name it, or whose folder's root was `root`
     * (a data folder taken to another machine, the folder added there anew): "missing" at their paths, for its next read to
     * give back by their paths and Native IDs; none whose file id a record has. Resolves to how many.
     */
    recover(folderId, { root = null } = {}) {
      const key = shardKey(folderId);
      if (!loadedAll) loadAll();
      const rootKey = root ? path.resolve(root).toLowerCase() : null;
      return change(key, (shard) => {
        let count = 0;
        for (const { fileId, origin } of key === "" ? [] : said?.originsSync?.() ?? []) {
          const mine = origin.folderId === key || (rootKey && typeof origin.root === "string" && path.resolve(origin.root).toLowerCase() === rootKey);
          if (!mine || typeof origin.relativePath !== "string" || !origin.relativePath || keyOfId(fileId) !== undefined) continue;
          // One in the system's bin keeps that mark (told back by its inode alone: the review's low).
          const record = recordOf(fileId, { relativePath: origin.relativePath, state: "missing", nativeId: origin.nativeId ?? null, evidence: { nativeId: origin.nativeId ?? null }, missingSince: new Date(now()).toISOString(), recycled: origin.recycled, merged: origin.merged }, key);
          if (!record) continue;
          add(shard, record);
          count++;
        }
        return count;
      });
    },
    /** What is kept in memory and not written yet, written now. */
    flush,
    /** Written, the store closed (a server's backed up first), and no more timers. What was read is answered as it was; a change opens it again. */
    async close() {
      closed = true;
      onClose();
      await loading?.catch(() => {});
      loading = null;
      for (const each of timers) clearTimeout(each); // (an interval's too)
      try {
        await flush();
      } finally {
        await Promise.race([saying.catch(() => {}), new Promise((resolve) => setTimeout(resolve, SAID_BY).unref?.())]); // (where each file is: not left for the process's end)
        if (server) await store?.backup();
        const was = store;
        store = null;
        await was?.close();
      }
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

// One registry a data folder in a process: the folders' runtimes, the server and the commands of one process share it, until it is closed.
const registries = new Map();
/**
 * The FileRegistry of data folder `data` this process shares (made the first time it is asked for; nothing is read until a record is).
 * One asked for without `states` (a command's) gives no record up and sets nothing aside, and writes and reads origin.json all the same.
 */
export function sharedFileRegistry({ data = dataDirectory(), ...options } = {}) {
  const key = path.resolve(data);
  if (!registries.has(key)) {
    const registry = createFileRegistry({ data, ...(options.states ? {} : { origins: createDocumentStates({ data }) }), ...options, onClose: () => void (registries.get(key) === registry && registries.delete(key)) });
    registries.set(key, registry);
  }
  return registries.get(key);
}

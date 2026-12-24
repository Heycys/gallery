// The FileRegistry: who each file this machine manages is, and where it is now (docs/internals.md "Core contracts"). The one source of a file's identity: the folders' docs.json
// becomes a cache of their trees, never a second truth. Built in 1b; this is its contract, types and the pure parts.
//
// On disk, in the data folder (GALLERY_DATA_DIR): one database, files.db (src/server/registry-store.mjs), a row a record, so that a
// change writes the records it changed and no others. Each is of one shard: a registered folder's, or that of the files opened by
// themselves (gallery open <path>: no folder of theirs registered, the smallest scope, 6.9). The registry holds in memory what it has read.
//
// A record (FileRecord):
//   fileId        ../ids.mjs: 128 random bits, never reused
//   folderId      the folder it is in, or null for a loose one
//   relativePath  where it is in its folder ("/" between the parts, the folder's spelling); a loose one's: its absolute path
//   format        the id of the format the folder's runtime last listed it as (../formats.mjs): an .html the format it was
//                 found as when it was opened or made (6.3: told apart lazily), never its name's guess over that (the runtime's
//                 detection, else this, F2 M1); another file its name's format; checked again on opening
//   evidence      what tells this file from another, none of it an identity by itself (6.1): { size, mtimeMs, ino, dev
//                 (as strings: a 64-bit inode), birthtimeNs (when it was made, in ns, a string; none on a disk that keeps
//                 no such time), sha256 (of its bytes, where read), nativeId (a Gallery document's gallery:id, where
//                 read) }; any field null where not known
//   state         "present" (在: there as recorded), "missing" (缺失: not found where recorded; the record kept for its
//                 history and its notes to be recovered), "pending" (待确认: something like it seen elsewhere, evidence
//                 not enough to say it is the same file; the user or a later look decides)
//   nativeId      the Native ID last read of it (a Gallery document's), or null: a copy of it, wherever, carries the same
//   created       the ISO time Gallery first knew it (a Gallery document's 建立时间, 6.7)
//   revision      its location revision: the opaque token a DocumentPlace carries (./place.mjs locationRevision), made new
//                 by a move, a rename and a record coming back from "missing" or "pending", never by a write: a file
//                 replaced at its path (an atomic save) keeps it, and whether what was read of it is stale is its content's
//                 to say (evidence.sha256, and the version the document service keeps), not its place's
//
// Rules the registry keeps (6.1): opening never writes the file; evidence that agrees inherits a record (a rename the
// watcher saw, an atomic replacement that kept the content's identity); evidence that does not is a new file, the old
// record "missing", never merged by a guess; two files never share a record (an outside copy is a new file id, its
// Native ID the same); a file id is never derived from a path or a Native ID. Who a file is when it comes at a path no
// present record holds is matchFiles' (below): its tiers, which records each tier may give a file, what is not evidence.
//
// The interface (1b):
//   load()                                -> Promise: every shard read
//   get(fileId)                           -> FileRecord | null
//   at(folderId, relativePath)            -> FileRecord | null: the record of what is there now (a loose file's by
//                                            folderId null and its absolute path)
//   register({ folderId, relativePath, evidence, format? })   -> FileRecord: a new file id
//   reconcile(folderId, present, options) -> { moved, made, lost, verdicts }: what a folder holds now (`present`: every
//                                            path it lists) taken in by the rules, `verdicts` a path's one of VERDICTS;
//                                            a folder whose root is not there, or a listing said incomplete, gives no
//                                            record up
//   move(fileId, { folderId, relativePath })                   -> FileRecord: where it is now, a new revision
//   mark(fileId, state)                   -> FileRecord
//   placeOf(fileId)                       -> DocumentPlace | null: its place (./place.mjs), from its folder's root (the
//                                            FolderRegistry's) and its relative path; null for a record "missing"
//   forget(fileId)                        -> what was kept of it handed to the state store to archive, never deleted by
//                                            the registry alone
// What 3p added (made before 3b and 3d started; F2's M4, L4):
//   reconcile across shards               a file come in one folder and a record of another folder's shard gone in this
//                                            very while (its file away from its path, or missing for less than CROSS_RECENT)
//                                            of the same device and inode (the inode tiers of matchFiles alone, 1b's rules):
//                                            that record, its file id and its state the same, moved into this folder's shard
//   resolve(fileId)                       -> the file id a request by `fileId` goes to now (itself; the record that merged it)
//   merge(fromId, intoId)                 -> record甲 (from) merged into乙 (into): from's state the DocumentStateStore's to
//                                            merge (both kept where they clash), from's id resolving to into's from then on
//   decide(fileId, { accept } | { fresh }) -> a record "pending" (待确认) decided: one of its candidates (candidates()) is
//                                            its file (merge: the candidate's record into it, its place taken), or none is
//                                            (it stays "missing", those candidates `declined`, never offered again)
//   candidates(fileId), pending()         -> what may be the file of a pending or missing record; every pending record
//   recycled                              a record whose file went to the system's recycle bin (Gallery's own delete, not
//                                            Gallery's trash): "missing", told back only by its inode (a file put back from
//                                            the bin is the same file), never by its path, name, content or Native ID (a file
//                                            made at its path in the next 30 days is another one)


/** Where the registry's shards were until 0.5.3, a file each, relative to the data folder (moved into the database: src/server/registry-prepare.mjs). */
export const REGISTRY_FILE = "files.json";
export const FOLDERS_SHARDS = "folders";
export const LOOSE_SHARD = "loose";

/** The states of a record. */
export const FILE_STATES = Object.freeze(["present", "missing", "pending"]);
/** What reconcile() may say of a file it lists: the record it is ("same"), the record it is after a move or rename ("moved"),
 * after an atomic replacement ("replaced"), a new file ("new"), or one evidence cannot tell ("pending"). */
export const VERDICTS = Object.freeze(["same", "moved", "replaced", "new", "pending"]);
/** The evidence of a file, each field null where not known. */
export const EVIDENCE_FIELDS = Object.freeze(["size", "mtimeMs", "ino", "dev", "birthtimeNs", "sha256", "nativeId"]);

/**
 * @typedef {{ size: number | null, mtimeMs: number | null, ino: string | null, dev: string | null, birthtimeNs: string | null, sha256: string | null, nativeId: string | null }} Evidence
 * @typedef {object} FileRecord
 * @property {string} fileId
 * @property {string | null} folderId
 * @property {string} relativePath
 * @property {string | null} format
 * @property {Evidence} evidence
 * @property {"present" | "missing" | "pending"} state
 * @property {string | null} nativeId
 * @property {string} created
 * @property {string} revision
 */

/**
 * The file a record of folder `folderId` was kept in until 0.5.3, relative to the data folder ("/" between the parts):
 * folders/<folder id>/files.json, or loose/files.json for a file opened by itself (folderId null).
 */
export const shardOf = (folderId) => (folderId === null || folderId === undefined ? `${LOOSE_SHARD}/${REGISTRY_FILE}` : `${FOLDERS_SHARDS}/${folderId}/${REGISTRY_FILE}`);

/** Evidence of these fields, every other field null (a record keeps no other). */
export const evidenceOf = (given = {}) => Object.freeze({
  size: given.size ?? null, mtimeMs: given.mtimeMs ?? null, ino: given.ino ?? null, dev: given.dev ?? null, birthtimeNs: given.birthtimeNs ?? null, sha256: given.sha256 ?? null, nativeId: given.nativeId ?? null,
}); // (EVIDENCE_FIELDS, spelled out: made for every record read, every file looked at)

/** The fewest bytes a file's content must have for its hash to say which file it is: an empty file, a template's lines,
 * a README's headings, are many files' alike, never evidence of one. */
export const CONTENT_EVIDENCE_MIN = 1024;
/** How long a missing record may be claimed back by a file made at its path (ms): 30 days, as long as one with nothing kept
 * is kept at all (src/server/file-registry.mjs MISSING_KEPT); after, a file at its path is a new one. */
export const PATH_KEPT = 30 * 24 * 60 * 60 * 1000;
/** How long a record of another folder's shard counts as gone "in this very while" for a file come in another folder to be
 * told it by its inode (ms): two folders' runtimes read their own watchers' news, one a moment after the other, or each
 * as it starts. Older, a file come elsewhere is a new one, the record left for candidates() (待确认). */
export const CROSS_RECENT = 5 * 60 * 1000;

/** The Native ID an HTML text declares (./identity.mjs nativeIdIn: its head's gallery:id, else its main's data-doc-id, by a parse tree). */
export { nativeIdIn } from "./identity.mjs";

/**
 * Evidence `given` laid over `old`: a field `given` knows replaces it; size and time say a file is another version, so a
 * hash read of the old version goes when they changed and `given` has none.
 */
export function mergedEvidence(old, given) {
  if (!given) return old;
  const next = { ...old };
  for (const key of EVIDENCE_FIELDS) if (given[key] !== null && given[key] !== undefined) next[key] = given[key];
  const known = (value) => value !== null && value !== undefined;
  const changed = (known(given.size) && given.size !== old.size) || (known(given.mtimeMs) && given.mtimeMs !== old.mtimeMs);
  if (changed && !known(given.sha256)) next.sha256 = null;
  return evidenceOf(next);
}

/**
 * Who of `candidates` (records not where they were) each of `come` (files at paths no present record holds) is: one to one
 * both ways, tier by tier. Pure; linear (each tier groups both sides by its key).
 *
 *   candidates  [{ fileId, relativePath, evidence, nativeId?, recent?, justGone?, not?, missingSince?, inodeOnly? }]: `recent` one whose
 *               file went in this very batch (present before it); else one missing or pending from before, `justGone` where that is
 *               less than CROSS_RECENT ago (0.5.4: a burst of changes tells of a file gone, and its new name is found a moment after). `not`: the path it
 *               was told apart from (another Native ID there now), never given to it. `inodeOnly`: one the inode tiers alone
 *               may give a file (a record whose file went to the system's recycle bin; one of another folder's shard)
 *   come        [{ relativePath, evidence }]
 *   options     held: { sha256, nativeIds } (Sets): the hashes and Native IDs of present files that stay (a copy's original
 *               still there); now: the time (ms) the path tier measures a record's missingSince from (none: no bound);
 *               inodeOnly: true for the inode tiers alone (a pairing across shards)
 *
 * The tiers, in order (a record and a file whose Native IDs are both known and differ are never paired; nor, at an inode
 * tier, two whose times of making are both known and differ: an inode a disk gave again; save, at the first, a file whose time
 * of making is that of another candidate that was at its path: NTFS's tunnelling gives a file renamed onto a name another
 * left within 15 s that one's time of making, a.html -> c.html then b.html -> a.html):
 *   inode    the same device and inode, with the same size and time (a rename, a move on one volume): any candidate; of several, the one
 *            that had it last (0.5.4: the others were given up before)
 *   inode    the same device, inode and time of making (renamed and written meanwhile, or while Gallery was off): a
 *            candidate gone in this batch, then of what is left one gone just before it (`justGone`); never where either has no time of making (a disk that keeps none: FAT's
 *            inodes are a directory entry's place, made again for the next file there)
 *   native   the same Native ID: a candidate gone in this batch, or one from before with its name, its path or its content's
 *            hash alike too (else both left pending: the user's 9.7, 5th); it says nothing where a present file that stays
 *            has it (copies)
 *   content  the same SHA-256 of a file of CONTENT_EVIDENCE_MIN bytes or more: a candidate gone in this batch of the same
 *            name or the same Native ID (a move across volumes), or one from before at its own path (a file put back);
 *            it says nothing where a present file that stays has it
 *   path     the same path (deleted, then made again there, with other words or not): a candidate from before gone within
 *            PATH_KEPT of `now`, the latest gone (missingSince) where two are
 * Two or more on either side at an inode tier: those are unsure at once. Those `justGone` are left to the tiers after, as if not looked at. At the native and content tiers (and where they
 * say nothing), a later tier may still pair them (two files put back at their own paths, of one content); one no later tier
 * pairs is unsure. Last, a file and a candidate left that share an inode with another size or time (an inode used again,
 * an edit after a move) are unsure, unless their times of making tell them apart. Unsure ones inherit nothing (the file a
 * new record, said "pending", the record "pending"). Returns { pairs: [{ fileId, relativePath, by }], unsure: { fileIds:
 * Set, paths: Set } }.
 */
export function matchFiles(candidates, come, { held = {}, now = null, inodeOnly = false } = {}) {
  const heldHashes = held.sha256 ?? new Set();
  const heldNatives = held.nativeIds ?? new Set();
  const pairs = [];
  const used = { fileIds: new Set(), paths: new Set() };
  const unsure = { fileIds: new Set(), paths: new Set() };
  const doubted = { fileIds: new Set(), paths: new Set() }; // unsure unless a later tier pairs them
  const nativeOf = (c) => c.nativeId ?? c.evidence.nativeId ?? null;
  const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
  const known = (value) => value !== null && value !== undefined;
  const allowed = (c, p) => c.not !== p.relativePath && !(nativeOf(c) && p.evidence.nativeId && nativeOf(c) !== p.evidence.nativeId);
  const free = () => [candidates.filter((c) => !used.fileIds.has(c.fileId) && !unsure.fileIds.has(c.fileId)), come.filter((p) => !used.paths.has(p.relativePath) && !unsure.paths.has(p.relativePath))];
  const groups = (items, key) => {
    const map = new Map();
    for (const item of items) {
      const at = key(item);
      if (at === null || at === undefined) continue;
      if (!map.has(at)) map.set(at, []);
      map.get(at).push(item);
    }
    return map;
  };
  const doubt = (cs, ps, soft) => {
    const into = soft ? doubted : unsure;
    for (const c of cs) into.fileIds.add(c.fileId);
    for (const p of ps) into.paths.add(p.relativePath);
  };
  const pair = (c, p, by) => {
    pairs.push({ fileId: c.fileId, relativePath: p.relativePath, by });
    used.fileIds.add(c.fileId);
    used.paths.add(p.relativePath);
  };
  // One tier: `keyOf(item, side)` its key at this tier (null: none), `may(c, p)` whether this tier may pair them, `blocked(key)`
  // whether the key says nothing here (a present file that stays has it), `soft` whether two or more on a side leave them to
  // a later tier, `leave` whether two or more say nothing at all, `pick(cs)`: of several candidates for one file, the one to take (the path tier's latest gone), or null.
  const tier = (by, keyOf, { may = () => true, blocked = () => false, soft = false, leave = false, pick = () => null } = {}) => {
    if (inodeOnly && by !== "inode") return;
    const [all, ps] = free();
    // A candidate the inode tiers alone may give a file (inodeOnly: a record whose file went to the recycle bin, one of
    // another folder's shard) is none of the other tiers'.
    const cs = by === "inode" ? all : all.filter((c) => !c.inodeOnly);
    const byKey = groups(cs, (c) => keyOf(c, "candidate"));
    for (const [key, theirs] of groups(ps, (p) => keyOf(p, "come"))) {
      const mine = byKey.get(key);
      if (!mine) continue;
      if (blocked(key) || (mine.length > 1 && theirs.length > 1)) {
        if (!leave) doubt(mine, theirs, soft);
        continue;
      }
      if (theirs.length === 1) {
        const p = theirs[0];
        const able = mine.filter((c) => allowed(c, p) && may(c, p));
        const chosen = able.length === 1 ? able[0] : able.length ? pick(able) : null;
        if (chosen) pair(chosen, p, by);
        else if (able.length && !leave) doubt(able, theirs, soft);
        continue;
      }
      const c = mine[0];
      const able = theirs.filter((p) => allowed(c, p) && may(c, p));
      if (able.length === 1) pair(c, able[0], by);
      else if (able.length > 1 && !leave) doubt([c], able, soft);
    }
  };
  const inode = (item) => (item.evidence.ino && item.evidence.dev ? `${item.evidence.dev}:${item.evidence.ino}` : null);
  const born = (item) => item.evidence.birthtimeNs ?? null;
  // Two whose times of making are both known and differ: another file, whatever their inodes.
  const bornApart = (c, p) => Boolean(born(c) && born(p) && born(c) !== born(p));
  // A file whose time of making is another candidate's that was at its path: tunnelled (Windows), its own inode, size and
  // time still telling it (the recheck of 2a: two documents rotated, a -> c and b -> a, the second followed by its inode).
  const tunnelled = (c, p) => candidates.some((o) => o !== c && o.relativePath === p.relativePath && born(o) === born(p));
  // Records that say they are one file (a document renamed over another, whose place kept its own: the first's record, given up, says the same
  // file): the one that had it last, gone in this batch or given up the latest; none where two went at once (two names of one file).
  const lastHeld = (cs) => {
    const since = (c) => Date.parse(c.missingSince ?? "") || (c.recent ? Infinity : 0);
    const last = Math.max(...cs.map(since));
    const these = cs.filter((c) => since(c) === last);
    return these.length === 1 ? these[0] : null;
  };
  tier("inode", (item) => (inode(item) && known(item.evidence.size) && known(item.evidence.mtimeMs) ? `${inode(item)}:${item.evidence.size}:${item.evidence.mtimeMs}` : null), { may: (c, p) => !bornApart(c, p) || tunnelled(c, p), pick: lastHeld });
  // (Those gone in this batch first: a record given up a moment before may be of the same file, and is no reason to doubt the one that had it since;
  // nor is a doubt about one given up before a reason to give no file back at its own path, a later tier's: what is left at the end is unsure all the same.)
  for (const lately of ["recent", "justGone"]) {
    tier("inode", (item, side) => ((side === "candidate" && !item[lately]) || !inode(item) || !born(item) ? null : `${inode(item)}:${born(item)}`), { leave: lately === "justGone" });
  }
  // A Native ID alone tells a file only of a record gone in this batch (the user's 9.7, 5th: a copy has the same one); one gone
  // before takes it with one thing more alike (its name, its path, its content's hash), else it is left to be confirmed (pending).
  const alsoAlike = (c, p) => c.recent || c.relativePath === p.relativePath || nameOf(c.relativePath) === nameOf(p.relativePath) || Boolean(c.evidence.sha256 && c.evidence.sha256 === p.evidence.sha256);
  const nativeKey = (item, side) => (side === "candidate" ? nativeOf(item) : item.evidence.nativeId);
  tier("native", nativeKey, { may: alsoAlike, blocked: (key) => heldNatives.has(key), soft: true });
  if (!inodeOnly) {
    const [all, ps] = free();
    const cs = all.filter((c) => !c.inodeOnly);
    const byKey = groups(cs, (c) => nativeKey(c, "candidate"));
    for (const [key, theirs] of groups(ps, (p) => nativeKey(p, "come"))) {
      const mine = (byKey.get(key) ?? []).filter((c) => !c.recent && !heldNatives.has(key));
      if (mine.length) doubt(mine, theirs, true);
    }
  }
  tier("content", (item, side) => (item.evidence.sha256 && (side === "candidate" || (known(item.evidence.size) && item.evidence.size >= CONTENT_EVIDENCE_MIN)) ? item.evidence.sha256 : null), {
    may: (c, p) => (c.recent ? nameOf(c.relativePath) === nameOf(p.relativePath) || Boolean(nativeOf(c) && nativeOf(c) === p.evidence.nativeId) : c.relativePath === p.relativePath),
    blocked: (key) => heldHashes.has(key), soft: true,
  });
  const gone = (c) => Date.parse(c.missingSince ?? "");
  const latest = (cs) => {
    const times = cs.map((c) => gone(c) || 0);
    const top = Math.max(...times);
    return times.filter((time) => time === top).length === 1 ? cs[times.indexOf(top)] : null;
  };
  // A record from before, gone within PATH_KEPT of `now` (none known: when `now` is given, not claimed).
  const lately = (c) => now === null || (Number.isFinite(gone(c)) && now - gone(c) <= PATH_KEPT);
  tier("path", (item, side) => (side === "candidate" && (item.recent || !lately(item)) ? null : item.relativePath), { pick: latest });
  // Doubted at a tier and paired by none after: unsure.
  for (const fileId of doubted.fileIds) if (!used.fileIds.has(fileId)) unsure.fileIds.add(fileId);
  for (const relative of doubted.paths) if (!used.paths.has(relative)) unsure.paths.add(relative);
  // The same inode on the same device left over (another size or time; a recent one where the disk may give it again): not
  // enough, unless they were told apart (another Native ID, the path it was told apart from).
  const [cs, ps] = free();
  const byInode = groups(cs, inode);
  for (const [key, theirs] of groups(ps, inode)) {
    for (const c of byInode.get(key) ?? []) {
      const alike = theirs.filter((p) => allowed(c, p) && !bornApart(c, p));
      if (alike.length) doubt([c], alike, false);
    }
  }
  return { pairs, unsure };
}

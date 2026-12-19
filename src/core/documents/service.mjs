// The DocumentService: the one way a document is opened, checked, committed and written, for the whole server
// (docs/internals.md "Core contracts"). Built in 1c
// (src/server/document-service.mjs createDocumentService, one a process: sharedDocumentService; a command's with no server
// offlineDocumentService), out of what each runtime's edit service did of its own before. This file is its contract and its
// pure parts (the version, its two tiers of source, the refusal a stale version gets, the locks of one process); the disk
// is the server's (src/server/document-writes.mjs, document-source.mjs).
//
// The interface (1c, as built):
//   mount(binding)                  -> Mount: a folder (a folder's runtime: its folder id) mounted once: { placeOf(slug), allowed(file) (the
//                                      grant), tmp, writeText (a whole text's disk write), written(slug, evidence) (the
//                                      FileRegistry told), formatOf, interpretation, grant(), states }. A runtime keeps its
//                                      scan, its watcher, its tree and its index, and asks through its Mount: no queue,
//                                      writer or receipts of its own. Its edit engine (src/editor/service.mjs
//                                      createEditEngine: Gallery HTML's and Markdown's view, put, review, history) is the
//                                      Mount's (engine()), never one a runtime makes
//   open(fileId)                    -> Promise<Opened | Refusal>: { ok, place, format, capabilities, version, view }. Never writes
//   commit(request)                 -> Promise<Receipt | Refusal>: a CommitRequest planned by its format (planEdit) and
//                                      written, in the file's queue, its version stepped (versionStep, stepRefusal), its
//                                      history kept by the DocumentStateStore, its receipt kept
//   save(fileId, text, { expect, by, requestId, version })  -> Promise<Receipt | Refusal>: a whole new text (a restore, a
//                                      migration's write), checked as a commit is
//   queue(key, task)                -> Promise: `task` run in the file's queue, one at a time a file, files apart in
//                                      parallel (its mount held shared)
//   coordinate(keys, task)          -> Promise: `task` run holding every one of those files' queues, taken in lockOrder
//                                      after their mounts (a move with its links, a folder renamed, several documents at
//                                      once): a bounded set, held for the task alone, so that a long task of other files
//                                      never holds this one
//   whole(mountId, task)            -> Promise: the mount held alone (a request whose files are not named: an upload, a
//                                      bookmark, an emoji added); never another mount
//   Mount.write(slug, text, { expect }), Mount.writePlan(slug, plan)   the one write (below)
//   answered(key, id, digest), keep(key, id, digest, answer)   the receipts: one sent again with the same contents answered
//                                      as it was (`again`), with others refused ("request"); in memory and the file's receipts/
//   close(), idle()                 -> the queues drained, what is kept on disk
// A key is a file's id (a local folder's), or <mount id>-<slug> for the old layout's documents, whose slugs are no file ids.
//
// The write: the place resolved again now by the file's id (moved since, by Gallery or another program: followed, since the
// plan's own fence, its content, proves it the same file: 安全地重新解析; gone: not written, "MISSING"); the grant (the
// mount's fence still lets it reach the file: "FENCE"); the plan's fence (a whole text's `expect`, a units plan's `base`, a
// splice's size, time and bytes round each cut: false, nothing written); the disk (writeWhole, spliceFile, the old layout's
// writeAtomic) under the file's cross-process lock (LOCKS_FOLDER: a command with no server holds it for its whole task, a
// server for its write; a key too long to name a file by, a hash of it; a data folder whose locks/ cannot be made or
// written, an Agent's sandbox, EPERM, EACCES, EROFS: said once in a line, and each write held to its own fence alone, as
// before 1c); then, still under the lock, the file as the write left it (its stat; its bytes, those written when it was
// written whole) gives the FileRegistry its evidence (in memory at once, which the watcher's next batch judges by, its
// shard written within the registry's flush; a command's written before it lets the lock go) and the receipt its version
// (the source part of the bytes written: never a read after another program may have written). A version asked of a
// request (commit, save) is stepped first: the same, go; its source alone changed, the format plans again on the file as it
// is (merge: a units plan must still be of the asked version, so an adapter that cannot merge says a conflict); its
// interpretation changed (the format, or what it reads the file as), refused ("interpretation"); its grant, refused
// ("grant"); its location alone, followed. A request id is asked for its receipt before the queue and again in it, so that
// the same request sent twice at once is written once. That is a check, not a lock: a writer outside that keeps no
// lock can still change the file between the check and the rename; the docs say so and claim no more. A crash that leaves
// an operation one cannot tell was written keeps its evidence and says so, never replays it blind.
//
// The review's 撤回 and the history's 恢复 are two operations (6.3): 撤回 writes the review's baseline with the reader's commits
// since replayed on it (the engine's changes, src/editor/changes.mjs: its own conflicts when they do not replay), 恢复 writes a
// version kept whole over the file as it is now (expect: the text read in the queue), its undo only while the file is still
// what it wrote ("moved-on" otherwise). Neither puts an old baseline over newer words unasked.
//
// How the edit engine fits (1c): createEditEngine's handleCommit is commit() for a Gallery HTML or Markdown document (its body
// { slug, opening, known, texts, units, touch, pageIds, request, agent }: the request's `fileId`, `operations` and
// `requestId`; its answer { ok, version, frame, texts, units, foreign, wrote, notes } the receipt, its version the hash of
// the view, which is what its pages compare), its settledRun is queue() (Mount.queue), its write(file, text, { expect }, by)
// is Mount.write, its receipts the service's; its versions, reviews and snapshots go to the DocumentStateStore (./state.mjs)
// by file id (0.5.0: no workspace, 5a-G).

/**
 * A document's version: four parts, any of which changing makes an operation of the old one stale (6.3).
 *   source          the file's bytes (原文的版本): "h:<hash>" of a file of SOURCE_HASH_LIMIT (2,000,000) bytes or fewer, a hash of
 *                   all of them; "f:<size>:<mtimeMs>:<edges>" of a larger one, a fence (its size, time and the hash of its
 *                   first and last SOURCE_FENCE_BYTES), never its whole hash (sourcePart, below)
 *   interpretation  what the format read them as: its id and its own settings (a CSV's dialect, an HTML file's
 *                   gallery:format), a hash of them (格式解释的版本). The same bytes read another way are another version
 *   location        the place's location revision (位置的版本: ./place.mjs)
 *   grant           what the file's folder may reach now (授权的变化): the FolderRegistry's revision of its scope
 * @typedef {{ source: string, interpretation: string, location: string, grant: string }} Version
 */
export const VERSION_PARTS = Object.freeze(["source", "interpretation", "location", "grant"]);

/** A version of these parts (each a string), frozen; throws for one missing. */
export function makeVersion(parts) {
  const missing = VERSION_PARTS.filter((part) => typeof parts?.[part] !== "string");
  if (missing.length) throw new Error(`a version needs ${missing.join(", ")} (src/core/documents/service.mjs)`);
  return Object.freeze(Object.fromEntries(VERSION_PARTS.map((part) => [part, parts[part]])));
}

/**
 * What a request made on version `asked` must do now that the file is at `now`: "go" (the same version), "merge" (only
 * the source changed: the format merges the operations into the file as it is, or says which are conflicts), or
 * "check" (the interpretation, the location or the grant changed: the operation is checked again before anything, and
 * refused when it no longer holds; the source being the same proves nothing then). `parts`: those that differ.
 */
export function versionStep(asked, now) {
  const parts = VERSION_PARTS.filter((part) => asked?.[part] !== now?.[part]);
  if (parts.length === 0) return { step: "go", parts };
  return { step: parts.every((part) => part === "source") ? "merge" : "check", parts };
}

/**
 * A commit (CommitRequest): `fileId`; `version`, the Version the page edits; `requestId` (src/shared/ids.mjs REQUEST_ID:
 * one sent again is answered from its receipt, one sent again with other contents refused); `operations`, the format's
 * (Gallery HTML's and Markdown's today's commit body: opening, known, texts, units, touch, pageIds); `by`, "reader" or
 * "agent" (whose version the history keeps).
 * @typedef {{ fileId: string, version: Version, requestId: string | null, operations: object, by: "reader" | "agent" }} CommitRequest
 */

/**
 * A commit's answer (Receipt): `ok` true; `version`, the version written (the one asked when nothing was); `wrote`,
 * whether the file changed; `conflicts`, each a Conflict; `again`, true for an answer kept from the same request sent
 * before; `notes`, what the reader is told; and what the format adds of its own (HTML's frame, texts, units, foreign).
 * @typedef {{ ok: true, version: Version, wrote: boolean, conflicts: Conflict[], again?: boolean, notes: string[] }} Receipt
 */

/**
 * A part of a commit not written: `key` (the format's: a text block's or a unit's), `status` "conflict", `reason` one of
 * CONFLICT_REASONS. The page shows a card of it; the rest of the commit is written.
 * @typedef {{ key: unknown, status: "conflict", reason: string }} Conflict
 */
export const CONFLICT_REASONS = Object.freeze([
  "changed",    // the file changed it too, and the words do not merge
  "deleted",    // the file deleted what the page changed, or changed what the page deleted
  "structure",  // the structure along a field's path changed: only its words could say which one it is
  "ambiguous",  // more than one place in the file is it
  "markdown",   // the format cannot write the change exactly (a Markdown file)
  "html",       // the in-place write of a Gallery HTML file could not be verified (2a)
]);

/**
 * A request not taken (Refusal): `ok` false, `reason` one of REFUSALS, `message` in the reader's words where there is one.
 * @typedef {{ ok: false, reason: string, message?: string }} Refusal
 */
export const REFUSALS = Object.freeze([
  "missing",         // no such file (gone since)
  "busy",            // held half written by its writer, or written again under the commit more often than it merges
  "moved",           // the location changed since the version asked (a stale place)
  "interpretation",  // the format, or what it reads the file as, changed: the operations do not hold
  "grant",           // the folder may no longer reach it
  "format",          // the format cannot do this (a read-only one, a revert it cannot replay)
  "request",         // a request id sent again with other contents
  "body",            // a request that does not read
  "locked",          // another process holds the file (offline: another command's lock; Windows: a program has it open)
]);

/** The order a coordinated operation takes the queues of `fileIds` in: each once, by code unit. */
export const lockOrder = (fileIds) => [...new Set(fileIds)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** The folder of the cross-process locks, relative to the data folder, and the lock of file `fileId` in it. */
export const LOCKS_FOLDER = "locks";
export const lockName = (fileId) => `${LOCKS_FOLDER}/${fileId}.lock`;

/**
 * A file of this many bytes or fewer has its version's `source` from a hash of all its bytes; a larger one from a fence,
 * so that opening a large data file never reads it whole for its version (the first window comes first). The same bound
 * as what Gallery reads of a file as one text (src/shared/folders.mjs FOLDER_READ_LIMIT) and keeps of it in its history. A
 * plain text file that edits larger (a .txt, .log, JSON or YAML up to 20 MB: src/shared/text-tiers.mjs TEXT_EDIT_LIMIT, the
 * size tiers of 2026-12-12) is hashed up to that bound instead, its caller's `limit`: a reliable hash of the whole file for the
 * files that edit, never for a larger one.
 */
export const SOURCE_HASH_LIMIT = 2_000_000;
/** The bytes a large file's fence reads at its start and at its end. */
export const SOURCE_FENCE_BYTES = 4096;
/** Whether the `source` of a file of `size` bytes is a fence (larger than `limit`, SOURCE_HASH_LIMIT by default), not a hash. */
export const fencedSource = (size, limit = SOURCE_HASH_LIMIT) => size > limit;
/**
 * The `source` part of a version: "h:<digest>" of a file of SOURCE_HASH_LIMIT bytes or fewer (`digest`, the hash of all its
 * bytes); "f:<size>:<mtimeMs>:<edges>" of a larger one (`edges`, the hash of its first and its last SOURCE_FENCE_BYTES).
 * The fence is what it says, no more: a write of another program that keeps the size, the time and both ends (a FAT
 * volume's time, a tool that sets it back) is not seen by it; what a write of such a file holds it to besides is its plan's
 * own fence (a splice's bytes around each cut). Pure: the caller reads and hashes.
 */
export function sourcePart({ size, mtimeMs = null, digest = null, edges = null, limit = SOURCE_HASH_LIMIT }) {
  if (!Number.isInteger(size) || size < 0) throw new Error("a source part needs the file's size");
  if (!fencedSource(size, limit)) {
    if (typeof digest !== "string" || !digest) throw new Error(`a file of ${size} bytes is versioned by the hash of its bytes`);
    return `h:${digest}`;
  }
  if (!Number.isFinite(mtimeMs) || typeof edges !== "string" || !edges) throw new Error(`a file of ${size} bytes is versioned by its size, time and edges`);
  return `f:${size}:${mtimeMs}:${edges}`;
}

/**
 * What a request of version `asked` is refused for now that the file is at `now` (versionStep's step "check"), or null
 * when it goes on: the interpretation changed ("interpretation": the format, or what it reads the file as, is another; the
 * same bytes prove nothing), the grant ("grant"), the location alone ("moved", or null with `follow`: the plan is fenced by
 * the file's own content, which proves it the same file wherever it went: the place is resolved again, 安全地重新解析).
 */
export function stepRefusal(asked, now, { follow = false } = {}) {
  const { step, parts } = versionStep(asked, now);
  if (step !== "check") return null;
  if (parts.includes("interpretation")) return "interpretation";
  if (parts.includes("grant")) return "grant";
  return follow ? null : "moved";
}

/**
 * The locks of one process's queues (pure: no disk; the cross-process ones are the server's, LOCKS_FOLDER): each a name
 * held "shared" by any number of tasks at once or "exclusive" by one, taken first come first served (a shared one waits
 * behind an exclusive one asked before it). `hold(list, task)` takes each of `list` ([{ name, mode }]) in the order given,
 * runs `task`, gives them back however it ends; `held(name)` whether anything holds or waits for it; `idle()` resolves once
 * nothing is held. Who takes several takes them in one order (a folder's before its files, each class in lockOrder), so that
 * no two wait on each other.
 */
export function createLocks() {
  const locks = new Map(); // name -> { mode, count, waiting: [{ mode, resolve }] }
  let active = 0;
  let quiet = [];
  const grant = (name, lock) => {
    while (lock.waiting.length) {
      const next = lock.waiting[0];
      if (lock.count !== 0 && !(lock.mode === "shared" && next.mode === "shared")) break;
      lock.waiting.shift();
      lock.mode = next.mode;
      lock.count += 1;
      next.resolve();
    }
    if (lock.count === 0 && lock.waiting.length === 0) locks.delete(name);
  };
  const take = (name, mode) => new Promise((resolve) => {
    if (!locks.has(name)) locks.set(name, { mode: null, count: 0, waiting: [] });
    const lock = locks.get(name);
    lock.waiting.push({ mode, resolve });
    grant(name, lock);
  });
  const give = (name) => {
    const lock = locks.get(name);
    lock.count -= 1;
    if (lock.count === 0) lock.mode = null;
    grant(name, lock);
  };
  return Object.freeze({
    async hold(list, task) {
      active += 1;
      const taken = [];
      try {
        for (const { name, mode } of list) {
          if (mode !== "shared" && mode !== "exclusive") throw new Error(`a lock is held shared or exclusive, not ${mode}`);
          await take(name, mode);
          taken.push(name);
        }
        return await task();
      } finally {
        for (const name of taken.reverse()) give(name);
        active -= 1;
        if (active === 0) {
          const waiting = quiet;
          quiet = [];
          for (const resolve of waiting) resolve();
        }
      }
    },
    held: (name) => locks.has(name),
    idle: () => (active === 0 ? Promise.resolve() : new Promise((resolve) => quiet.push(resolve))),
  });
}

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { LOCKS_FOLDER, SOURCE_HASH_LIMIT, createLocks, fencedSource, lockOrder, makeVersion, sourcePart, stepRefusal } from "../core/documents/service.mjs";
import { isFileId } from "../core/ids.mjs";
import { nativeIdIn } from "../core/documents/identity.mjs";
import { applyTextPlan, planProblems, strictText, textBaseline } from "../core/formats.mjs";
import { createEditEngine } from "../editor/service.mjs";
import { historyNotes, keepVersionTold } from "../editor/history.mjs";
import { formats as galleryFormats } from "../formats/registry.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { folderKey } from "../shared/folders.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { withLock } from "../shared/file-lock.mjs";
import { TEXT_EDIT_LIMIT, TEXT_HISTORY_LIMIT } from "../shared/text-tiers.mjs";
import { said } from "../shared/i18n/index.mjs";
import { diskSource, sourceVersionOf } from "./document-source.mjs";
import { reachedPlainly, rewriteFile, spliceFile, writeWhole } from "./document-writes.mjs";
import { contentEvidence, statEvidence } from "./file-registry.mjs";
import { isSheetPlan } from "./sheet-plan.mjs";

// The DocumentService (src/core/documents/service.mjs is its contract; docs/internals.md "Core contracts", docs/folders.md "The DocumentService"): one a process (sharedDocumentService), the
// one door every write of a document's file goes through, every folder's alike (0.5.0: no workspace, 5a-G).
//
// Who comes to it: a runtime mounts its folder once (mount: a folder's runtime, src/server/folder-runtime.mjs; a command
// through the runtime it starts) and asks through that mount; the folder's runtime keeps its scan, its watcher, its tree and
// its index, and no queue or writer of its own.
//
//   queue(key, task)          one task at a time a file (its key: its file id, or <mount>-<name> for another of the mount's), files
//                             apart in parallel; each also holds its mount shared (below)
//   coordinate(keys, task)    a task holding every one of those files (a move with its links, a folder renamed or put in the
//                             trash, several documents at once): a bounded set, taken in lockOrder after the mounts, held for
//                             the task alone, so that a long task of other files (a data file's 1 GB copy, a restore) never
//                             holds these, nor these it
//   whole(mount, task)        the mount held alone (every file of it waits): what a request whose files are not named does
//                             (the edit engine's respond: an upload, a bookmark, an emoji added); never another mount's
//   write(key, plan)          the one write: the place resolved again now (a file moved since by Gallery or another program
//                             is followed by its file id: the plan's fence is its own content, which proves it the same file,
//                             安全地重新解析; one that is gone is not written), the grant (the folder's fence still lets it
//                             reach the file: a document's file of a folder still registered), the plan's fence (a whole
//                             text's `expect`, a units plan's `base`, a splice's size, time and bytes round each cut), then
//                             the disk (./document-writes.mjs: writeWhole, spliceFile, or the mount's own writeText),
//                             under the file's cross-process lock (locks/<key>.lock: a command with no server holds it for
//                             its whole task, the server for the write); then, before the queue goes on, the FileRegistry
//                             told the file's evidence after it (its stat, its content's hash), so that the watcher's next
//                             batch finds the same file, never one replaced
//   answered / keep           the receipts of requests sent with an id: one sent again with the same contents answered as it
//                             was (`again`), with others refused ("request"); in memory and in the file's receipts folder
//   open, commit, save        the contract's (src/core/documents/service.mjs): a file of a format of the registry opened (its
//                             place, format, version, view), an edit committed as the format plans it (planEdit), a whole
//                             new text saved, each in the file's queue, its version checked (versionStep: an interpretation,
//                             a grant or a location of another version refused or followed), its history kept by the
//                             DocumentStateStore, its receipt kept. The editor's two block formats come in through their
//                             engine (a mount's engine(): src/editor/service.mjs createEditEngine, which plans by view and
//                             put and writes through its mount); a data file's edits through ./folder-data.mjs, which plans splices;
//                             a plain page's and a data file's history through ./folder-web.mjs createWebHistory, which
//                             saves whole texts
//
// A version (versionOf) has the contract's four parts: `source` the hash of the file's bytes, or past SOURCE_HASH_LIMIT
// (2,000,000 bytes) its size, time and edges (./document-source.mjs sourceVersionOf: a large data file never read whole to
// open it), a plain text file's hashed up to the size it edits instead (20 MB, hashLimit: the size tiers of 2026-12-12); `interpretation` the format's id and the settings it reads by (a CSV's dialect, a folder's Markdown dialect);
// `location` the place's location revision (the FileRegistry's); `grant` what the mount says of its reach now.
// What the service is not: a lock against a writer that keeps none. A program that writes the file between a whole write's last
// check (writeWhole's `expect`, right before its rename) and the rename loses its write: Gallery's temp file is renamed over
// whatever is there then, an atomic write of the other program's (its own temp file renamed over the file) too, and nothing
// after it sees that it was ever there (MF-5b's review, its sixth: this said it was seen by the next check, which it is not).
// The moment is that between two system calls; docs/folders.md "The write" says so.

const RECEIPTS_KEPT = 200; // receipts kept on disk of each file (the newest)
const RECEIPTS_IN_MEMORY = 2000;
// And no more than this of the heap by their JSON (two bytes a character), the newest kept whatever it weighs; one let go is
// still answered from its directory where it has one. A receipt is kept in memory as its JSON (the very text its directory
// gets), never as the answer itself: an answer's strings can be slices of the whole text the commit wrote (an edit engine's
// facts of each block, `file`, are pieces of the text its pages see), each holding all of it, so that a server kept a whole
// text of 2.6 MB for each save of a Markdown file of 1 MB it answered, 2,000 of them at most (md-save-memory, 2026-12-16).
const RECEIPT_BYTES_IN_MEMORY = 64 * 1024 * 1024;
const EVENTS_KEPT = 400;
const MERGES = 3; // a commit of the contract's planned again on a file changed meanwhile at most this often
const digestOf = (value) => createHash("sha256").update(value).digest("hex").slice(0, 16);
const RECEIPT_ID = /^[\w-]{8,64}$/;
const MOUNT_ID = /^[\w-]{1,120}$/;
// A key a lock file is named by as it is (letters, digits, - and _, at most this long); any other (a long name) by a hash of it.
const LOCK_NAME = /^[\w-]{1,100}$/;
// What a folder that cannot be written says (an Agent's sandbox that lets a command write its project alone, a read-only data
// folder): no cross-process lock then, each write held to what it replaces alone, as before 1c (the review's H1).
const UNWRITABLE = new Set(["EPERM", "EACCES", "EROFS"]);

/**
 * What a write's error (writeDetailed's, the disk's: ./document-writes.mjs) says to the reader: { status, reason, why?, message }
 * (the reader's words, the text page's card and 历史版本's toast say them), or null for one that says nothing of theirs (a 500).
 * The text surface's edit (commit) and a plain page's, a data file's and a text file's restore (./folder-web.mjs createWebHistory)
 * answer by it; before it, a restore onto a file with a hard link said 文件一再被修改 (the review of MF-3, its third).
 */
export function writeRefused(error) {
  switch (error?.code) {
    case "LINKED": return { status: 400, reason: "format", why: "link", message: "这个文件还有别的名字（硬链接），Gallery 只能看、不改它" };
    case "FORMAT": return { status: 400, reason: "format", message: "这种文件在 Gallery 里只能看，不能改" };
    // A plain text file's write and a restore are never in place since Astra's review (High 3): held, nothing of it is written.
    case "HELD": return { status: 409, reason: "held", message: "这个文件正被别的程序打开着或刚被写入，修改没有保存" };
    case "READONLY": return { status: 409, reason: "readonly", message: "这个文件是只读的，没有保存" };
    case "TORN": return { status: 409, reason: "torn", message: "写的时候这个文件被别的程序同时改写了，这一处可能没写完整，请打开文件看一下" };
    // An in-place write that failed half way and could not be put back (./document-writes.mjs brokenWrite: High 3), its range said.
    case "BROKEN": return { status: 500, reason: "broken", range: error.range, ...said("写到一半出错，没能恢复原样：文件从第 {0} 个字节到第 {1} 个字节之间可能坏了，请打开文件看一下", error.range?.[0] ?? 0, error.range?.[1] ?? 0) };
    case "EBUSY": case "EPERM": case "EACCES": return { status: 409, reason: "locked", message: "这个文件被别的程序占着（例如 Excel 开着它），没有保存" };
    // The grant's, or a link on the way to the file (writeDetailed's `plainly`): the file at that path is not the folder's now.
    case "FENCE": case "MISSING": return { status: 404, reason: "missing", message: "找不到这份文档" };
    default: return null;
  }
}

/**
 * The DocumentService of data folder `data` (above): `formats` the registry (src/formats/registry.mjs formats; a test adds a
 * third), `offline` a command's with no server (each task holds its files' cross-process locks while it runs), `logger`;
 * `receiptMemory`: the bytes of receipts kept in memory (RECEIPT_BYTES_IN_MEMORY, a test's other).
 */
export function createDocumentService({ data = dataDirectory(), formats = galleryFormats, offline = false, logger = console, states = null, receiptMemory = RECEIPT_BYTES_IN_MEMORY } = {}) {
  const locks = createLocks();
  const mounts = new Map(); // id -> mount
  const owners = new Map(); // key -> mount
  const receipts = new Map(); // "<key> <id>" -> { digest, json, weight }, the one kept last last
  let receiptBytes = 0; // their weights
  const forgetReceipt = (name) => {
    const entry = receipts.get(name);
    if (!entry) return;
    receipts.delete(name);
    receiptBytes -= entry.weight;
  };
  // Receipt `json` (the JSON of { digest, answer }, `digest` its contents') kept in memory under `name`, the newest; the oldest
  // let go past RECEIPTS_IN_MEMORY of them or `receiptMemory` of their weight. Its answer is read again of it when asked (`again`).
  const holdReceipt = (name, digest, json) => {
    forgetReceipt(name);
    const weight = 2 * json.length;
    receipts.set(name, { digest, json, weight });
    receiptBytes += weight;
    while (receipts.size > 1 && (receipts.size > RECEIPTS_IN_MEMORY || receiptBytes > receiptMemory)) forgetReceipt(receipts.keys().next().value);
  };
  const events = [];
  const crossHeld = new Set(); // keys this process holds the cross-process lock of (a command's task)
  let disk = Promise.resolve();
  let closed = false;

  const note = (event) => {
    events.push({ at: Date.now(), ...event });
    while (events.length > EVENTS_KEPT) events.shift();
  };
  const lockFile = (key) => path.join(data, LOCKS_FOLDER, LOCK_NAME.test(key) ? key : `h-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`);
  // `task` holding file `key`'s cross-process lock (locks/<key>.lock). Where the data folder's locks/ cannot be made or
  // written (EPERM, EACCES, EROFS: an Agent's sandbox), said once in a line and that task run with no lock,
  // each write held to the text it replaces alone (its expect), as before 1c; an error of the task itself is the task's.
  // Said once (lockless), but tried again at each write (the reviews' F1 low 3: a data folder writable again, or a passing
  // EPERM of an antivirus, never leaves the process without locks for good).
  let lockless = false;
  const underLock = async (key, task) => {
    let entered = false;
    try {
      return await withLock(lockFile(key), async () => {
        entered = true;
        return task();
      });
    } catch (error) {
      if (entered || !UNWRITABLE.has(error.code)) throw error;
      if (!lockless) logger.warn?.(`[gallery] ${path.join(data, LOCKS_FOLDER)} cannot be written (${error.code}): no cross-process lock, each write held to the text it replaces alone`);
      lockless = true;
      return task();
    }
  };
  // `task` holding the cross-process locks of `keys` (in lockOrder), those this process holds already passed over.
  const crossLocked = async (keys, task) => {
    const wanted = lockOrder(keys).filter((key) => !crossHeld.has(key));
    const step = async (at) => {
      if (at === wanted.length) return task();
      return underLock(wanted[at], async () => {
        crossHeld.add(wanted[at]);
        try {
          return await step(at + 1);
        } finally {
          crossHeld.delete(wanted[at]);
        }
      });
    };
    return step(0);
  };
  const mountName = (id) => `mount:${id}`;
  const fileName = (key) => `file:${key}`;
  // `task` holding mounts `shared` shared and files `keys` exclusive (each class in lockOrder), the cross-process locks too for a command's.
  // A task asking again for a file it holds (a queue's task queuing the same file: it would wait for itself for ever) is told so
  // at once, code REENTRANT (the reviews' F1 low 7): the files each running task holds, by its async context.
  const holding = new AsyncLocalStorage();
  const hold = (mountIds, keys, task) => {
    if (closed) return Promise.reject(Object.assign(new Error("the DocumentService is closed"), { code: "CLOSED" }));
    const held = holding.getStore();
    const again = held ? keys.filter((key) => held.has(key)) : [];
    if (again.length) return Promise.reject(Object.assign(new Error(`a task holding ${again.join(", ")} asked for it again: it would wait for itself`), { code: "REENTRANT" }));
    const list = [...lockOrder(mountIds).map((id) => ({ name: mountName(id), mode: "shared" })), ...lockOrder(keys).map((key) => ({ name: fileName(key), mode: "exclusive" }))];
    const mine = new Set([...(held ?? []), ...keys]);
    return locks.hold(list, () => holding.run(mine, () => (offline && keys.length ? crossLocked(keys, task) : task())));
  };
  const queue = (key, task, { mount = owners.get(key)?.id ?? null } = {}) => hold(mount ? [mount] : [], [key], task);
  const coordinate = (keys, task, { mounts: mountIds = null } = {}) => hold(mountIds ?? [...new Set(keys.map((key) => owners.get(key)?.id).filter(Boolean))], keys, task);
  const whole = (mountId, task) => {
    if (closed) return Promise.reject(Object.assign(new Error("the DocumentService is closed"), { code: "CLOSED" }));
    return locks.hold([{ name: mountName(mountId), mode: "exclusive" }], () => (offline ? crossLocked([`${mountId}-all`], task) : task()));
  };

  // ---------- receipts ----------
  // The receipt of `id` in `directory`: { digest, json } (the file's text), or null for none (or one not a receipt's).
  const keptOnDisk = async (directory, id) => {
    try {
      const json = await fs.readFile(path.join(directory, `${id}.json`), "utf8");
      const kept = JSON.parse(json);
      return typeof kept?.digest === "string" && kept.answer?.ok ? { digest: kept.digest, json } : null;
    } catch {
      return null;
    }
  };
  /**
   * The answer kept of request `id` of file `key` (`directory`: its receipts folder, for one kept before a restart; none: in
   * memory alone): { again: answer } for one with the same contents (`digest`), { refused } for one with others, null for none.
   */
  async function answered(key, id, digest, directory = null) {
    if (typeof id !== "string" || !RECEIPT_ID.test(id)) return null;
    let kept = receipts.get(`${key} ${id}`) ?? null;
    if (!kept && directory) {
      await disk;
      kept = await keptOnDisk(directory, id);
      if (kept) holdReceipt(`${key} ${id}`, kept.digest, kept.json);
    }
    if (!kept) return null;
    if (kept.digest !== digest) {
      note({ kind: "refused", key, reason: "request" });
      return { refused: { ok: false, reason: "request", message: "同一次保存的内容不一致" } };
    }
    note({ kind: "again", key, id });
    return { again: { ...JSON.parse(kept.json).answer, again: true } };
  }
  /**
   * Request `id`'s answer `answer` of file `key` kept (its contents' `digest`), in memory (holdReceipt: its JSON, a copy of its
   * own) and in `directory` (the newest RECEIPTS_KEPT there). Sent again, it is answered as its JSON reads, in memory as after a
   * restart (what JSON drops of it, an undefined, dropped either way: an answer is sent as JSON).
   */
  function keep(key, id, digest, answer, directory = null) {
    if (typeof id !== "string" || !RECEIPT_ID.test(id)) return;
    let json;
    try {
      json = JSON.stringify({ digest, answer });
    } catch {
      return; // (none that is no JSON: every answer is sent as JSON)
    }
    holdReceipt(`${key} ${id}`, digest, json);
    if (!directory) return;
    disk = disk.then(async () => {
      await fs.mkdir(directory, { recursive: true });
      await writeAtomic(path.join(directory, `${id}.json`), json);
      const names = (await fs.readdir(directory)).filter((name) => name.endsWith(".json") && RECEIPT_ID.test(name.slice(0, -5)));
      if (names.length <= RECEIPTS_KEPT) return;
      const timed = await Promise.all(names.map(async (name) => ({ name, time: (await fs.stat(path.join(directory, name))).mtimeMs })));
      timed.sort((a, b) => a.time - b.time);
      await Promise.all(timed.slice(0, timed.length - RECEIPTS_KEPT).map(({ name }) => fs.rm(path.join(directory, name), { force: true })));
    }).catch(() => {}); // not writable: the answer is kept as long as the process runs
  }

  // ---------- writes ----------
  /**
   * Plan `plan` (src/core/formats.mjs EDIT_PLANS: whole, units, splice, rewrite) written to file `slug` of mount `mount` (above).
   * Resolves { done: true, source } (written; `source` the version's source part of the bytes this write left, worked out
   * under the file's lock, never a read after it that another program's write could have come before) or { done: false }
   * (its fence does not hold: the file changed, nothing written); throws for a file the grant does not reach (code "FENCE"), a
   * plain text file (its record's format of planner "text": "FORMAT", MF-1) by a plan not made for its format (MF-3: below), a
   * file of bytes (an Excel workbook, row.binary: "FORMAT" by any plan but its own: ./sheet-plan.mjs),
   * a place gone ("MISSING"), and what the disk says (EBUSY, HELD, TORN, READONLY, LINKED). `file`: the path the caller
   * read it at (one the file is no longer at: followed by its id, said in the events). `progress({ done, total })`: a splice
   * copied told as it goes (document-writes.mjs spliceFile; a data file's page shows it, MF-14). `landed()`: called once, the
   * moment the file holds what this write put (a whole text's: by the disk write right after its rename, nothing awaited between;
   * a mount's own writeText that does not, or a splice: as it resolves), before the stat, the registry and the lock that
   * follow, whatever they come to (an edit engine's format told its write made before anything can read what follows it:
   * the --markdown fuzz's seed 6, editor/formats.mjs `written`); never for a write not made. Its errors are said, never thrown.
   */
  async function writeDetailed(mount, slug, plan, { file = null, by = "reader", progress = null, landed = null } = {}) {
    const key = mount.key(slug);
    let told = typeof landed !== "function";
    const land = () => {
      if (told) return;
      told = true;
      try {
        landed();
      } catch (error) {
        logger.warn?.(`[gallery] a write's landing not told (${error.message})`);
      }
    };
    // A whole text with no `expect` (a write the caller made unchecked, as the store wrote it before: never a commit's).
    const unchecked = plan?.kind === "whole" && plan.expect === undefined && typeof plan.text === "string";
    const problems = unchecked ? [] : planProblems(plan);
    if (problems.length) throw Object.assign(new Error(`not a plan the core writes: ${problems.join("; ")}`), { code: "PLAN" });
    const place = mount.placeOf(slug);
    if (!place) {
      note({ kind: "refused", key, reason: "missing" });
      throw Object.assign(new Error(`no file of ${slug} to write`), { code: "MISSING" });
    }
    const target = place.sourcePath;
    if (file && folderKey(path.resolve(file)) !== folderKey(path.resolve(target))) note({ kind: "followed", key, from: file, to: target });
    // A file its folder shows and never writes (A3: one in .git, one of no format of Gallery's shown as text): READONLY, said
    // before the grant (the folder store's fence refuses .git's files too, under it: the review of A3).
    if (mount.readOnly(target)) {
      note({ kind: "refused", key, reason: "readonly" });
      throw Object.assign(new Error(`${target} is shown read only: Gallery writes nothing there`), { code: "READONLY" });
    }
    if (!mount.allowed(target)) {
      note({ kind: "refused", key, reason: "grant" });
      throw Object.assign(new Error(`Gallery writes no file of this folder but its documents: ${target}`), { code: "FENCE" });
    }
    // The grant above goes by the path; the disk may hold a link on it (a folder of it swapped for a junction or a symbolic link
    // to one outside, before the watcher's batch: the review of MF-3, its first). Asked under the lock before the file is read,
    // and again right before its bytes go in (the disk writes' `guard`): reached through a link, or outside the folder's real
    // path, nothing read or written (code FENCE, as the grant's). A mount with no root (a test's) has none asked.
    const plainly = async () => {
      if (!mount.root || (await reachedPlainly(mount.root, target, { platform: mount.platform }))) return;
      note({ kind: "refused", key, reason: "link" });
      throw Object.assign(new Error(`${target} is reached through a link (a symbolic link or a junction) or lies outside its folder: Gallery writes nothing there`), { code: "FENCE" });
    };
    // Under the lock: the write, then the file as it left it (its stat, its bytes: the registry's evidence and the version's
    // source), and the registry told (in memory at once; a command's shard written before the lock goes).
    // What a write of a block format's text is held to besides its fence (2a, the reviews' F1 M1, F2 L2 and the first's mid 3), the
    // text the plan was made of (a units plan's base, a whole plan's expect): a file its format interprets (a Gallery document's
    // declaration: the adapter's interpretationOf) read as the plan was made (`plan.interpretation`, the page's version's), or,
    // a whole plan made with none, still of the format its record says (a plain page now: refused, the record asked to be told
    // again, `restale`); and a file whose Native ID the record knows holding that one (another known document there now: two
    // files swapped before the watcher's batch; a file without one goes by the fence alone). The reason, or null.
    const refusalOf = (text) => {
      if (typeof text !== "string") return null;
      const adapter = formats.byId(mount.formatOf?.(slug) ?? null);
      if (adapter?.interpretationOf) {
        const now = adapter.interpretationOf(text);
        if (plan.interpretation !== undefined ? now !== plan.interpretation : now === null) {
          mount.restale?.(slug);
          return "interpretation";
        }
      }
      const known = mount.nativeIdOf?.(slug) ?? null;
      const there = known ? nativeIdIn(text) : null;
      return known && there && known !== there ? "identity" : null;
    };
    const run = async () => {
      await plainly();
      // A file its record says is a plain text file (MF-1: text, json, yaml, the registry's planner "text"): Gallery writes it only
      // by a plan made for it (MF-3): one that names the record's format (`plan.format`: the text row's planEdit, the text page's
      // history restore) of a format that edits a file of its size now (its capabilities' edit, a .txt, .log, JSON or YAML up to 20 MB);
      // whatever else the plan (a whole text, a splice, a write unchecked, one made for another format), nothing. Asked under the
      // lock, as the record is now: a caller that looked at the format before it queued (a plain page's history restore) and a file
      // renamed meanwhile (page.html to page.txt, a.txt to a.json) write nothing into it (MF-1's review). Thrown, code FORMAT, as a
      // grant's refusal is.
      const textFormat = formats.byId(mount.formatOf?.(slug) ?? null);
      // A file its record says is of bytes (an Excel workbook: the registry's row.binary): Gallery writes none of it but by the one
      // plan made for it (./sheet-plan.mjs, of a cell's edit or its undo: isSheetPlan knows the plans that module made, no other's
      // word is taken for one), whoever made any other (a restore, a whole text, a splice). Asked under the lock as the record is now,
      // as the plain text file's below: a .csv renamed to .xlsx meanwhile writes nothing either, nor does a workbook's plan into a
      // workbook renamed to .csv (docs/folders.md "Excel workbooks", the second of its layers).
      if (textFormat?.row?.binary ? !isSheetPlan(plan, textFormat.id) : isSheetPlan(plan)) {
        note({ kind: "refused", key, reason: "format" });
        throw Object.assign(new Error(`Gallery writes an Excel workbook (${target}) by an edit of its cells alone`), { code: "FORMAT" });
      }
      const plainText = textFormat?.row?.planner === "text";
      if (plainText) {
        const size = plan.format === textFormat.id ? (await fs.stat(target).catch(() => null))?.size : undefined;
        if (size === undefined || textFormat.capabilities({ size }).edit !== true) {
          note({ kind: "refused", key, reason: "format" });
          throw Object.assign(new Error(`Gallery writes no plain text file (${target}) but by its own edits: shown as its text, read only`), { code: "FORMAT" });
        }
      }
      // The file at its path another record's (a swap or another one moved here before the watcher's batch: its inode or Native
      // ID another's that left its own place, the recheck's mid 1): nothing written, whatever it holds.
      const there = await fs.stat(target, { bigint: true }).catch(() => null);
      if (there && mount.another?.(slug, statEvidence(there))) {
        note({ kind: "refused", key, reason: "identity" });
        return { done: false, refused: "identity" };
      }
      let written = null; // the bytes this write put, when it put the file whole
      if (plan.kind === "splice") {
        if (!(await spliceFile(target, plan.splices, { expect: plan.expect, live: plan.expect.live === true, tmp: mount.tmp, progress, platform: mount.platform, guard: plainly }))) return { done: false };
        land();
      } else if (plan.kind === "rewrite") {
        // A data file's every row written again (folder-data.mjs's structure ops): never a plain text file's (above).
        if (plainText) return { done: false };
        const made = await rewriteFile(target, plan.edit, { expect: plan.expect, digest: plan.expect.digest ?? null, live: plan.expect.live === true, tmp: mount.tmp, progress, platform: mount.platform, guard: plainly });
        if (!made) return { done: false };
        land();
        plan.written?.(made); // the new file's size and digest (a journal's step that undoes it holds the file to them)
      } else if (plainText) {
        // A plain text file's (MF-3: a .txt, a .log; its units, its restore's whole text) spliced as a data file's are (the review
        // of MF-3, its fourth: a whole temp file renamed over a log another program appends to lost the lines appended between
        // the check and the rename, every side told it was written): its bytes read under the lock, the plan held to them (a
        // units plan's base, a whole text's expect), its units cut where their places' bytes are (a whole text: one cut of the
        // file), then ./document-writes.mjs spliceFile, `atomic` (High 3 of Astra's review of 2026-12-12: as many bytes as they
        // replace were written in place, and a write that failed half way left half of them, a restore of a version of the same
        // length a whole file's worth): copied into a temp file, another program's open looked for before the rename (HELD),
        // the size, time and bytes checked again right before it, never written in place; a rename Windows keeps refusing is
        // its error (locked), never a write in place instead. A file seen appended to a moment ago (the mount's `live`: the text
        // surface's, ./folder-text.mjs) takes nothing (a rename would lose the logger's next lines): HELD at once, the page
        // waiting it out (its `waiting`) until the file is quiet. What it left is read back under the lock (below), as a splice's.
        const stat = await fs.stat(target).catch(() => null);
        const bytes = stat ? await fs.readFile(target).catch(() => null) : null;
        if (!stat || !bytes || bytes.length !== stat.size) return { done: false };
        let baseline;
        try {
          baseline = textBaseline(bytes);
        } catch {
          return { done: false };
        }
        let cuts;
        if (plan.kind === "units") {
          if (digestOf(baseline.text) !== plan.base) return { done: false };
          cuts = plan.edits.map(({ start, end, text: put }) => ({ start: baseline.byteOf(start), end: baseline.byteOf(end), bytes: Buffer.from(put) }));
        } else {
          if (plan.expect !== undefined && (typeof plan.expect !== "string" || !bytes.equals(Buffer.from(plan.expect)))) return { done: false };
          cuts = [{ start: 0, end: bytes.length, bytes: Buffer.from(plan.text) }];
        }
        const refused = refusalOf(baseline.text);
        if (refused) {
          note({ kind: "refused", key, reason: refused });
          return { done: false, refused };
        }
        const expect = { size: stat.size, mtimeMs: stat.mtimeMs, around: [{ at: 0, bytes }] };
        if (!(await spliceFile(target, cuts, { expect, atomic: true, live: plan.kind === "units" && mount.live?.(slug) === true, tmp: mount.tmp, platform: mount.platform, guard: plainly }))) return { done: false };
        land();
      } else {
        let text = plan.text;
        let expect = plan.expect;
        if (plan.kind === "units") {
          const bytes = await fs.readFile(target).catch(() => null);
          if (!bytes) return { done: false };
          let current;
          try {
            current = strictText(bytes);
          } catch {
            return { done: false };
          }
          if (digestOf(current) !== plan.base) return { done: false };
          expect = current;
          text = applyTextPlan(current, plan);
        }
        const refused = refusalOf(plan.kind === "units" ? expect : plan.expect);
        if (refused) {
          note({ kind: "refused", key, reason: refused });
          return { done: false, refused };
        }
        if (!(await mount.writeText(target, text, { expect, guard: plainly, landed: land }))) return { done: false };
        land(); // (a mount's own writeText that does not call it)
        written = Buffer.from(text);
      }
      const stat = await fs.stat(target, { bigint: true }).catch(() => null);
      const limit = plainText ? TEXT_EDIT_LIMIT : SOURCE_HASH_LIMIT;
      const bytes = written ?? (stat && !fencedSource(Number(stat.size), limit) ? await fs.readFile(target).catch(() => null) : null);
      const source = bytes && !fencedSource(bytes.length, limit) ? sourcePart({ size: bytes.length, digest: digestOf(bytes), limit }) : await sourceVersionOf(target, { limit }).catch(() => null);
      if (mount.written && stat) {
        const evidence = { ...statEvidence(stat), ...(bytes ? contentEvidence(bytes, place.relativePath ?? path.basename(target)) : {}) };
        try {
          const told = mount.written(slug, evidence, { now: offline });
          if (offline) await told;
          else if (told && typeof told.catch === "function") told.catch((error) => logger.warn?.(`[gallery] the file registry not written: ${error.message}`));
        } catch (error) {
          logger.warn?.(`[gallery] the file registry not written: ${error.message}`);
        }
      }
      return { done: true, source };
    };
    // Under the file's cross-process lock: held already by a command's task (crossHeld), else taken for the write alone.
    const outcome = crossHeld.has(key) ? await run() : await underLock(key, run);
    note({ kind: outcome.done ? "write" : "fence", key, plan: plan.kind, by });
    return outcome;
  }
  /** writeDetailed's answer as a yes or no (an engine's, a data file's write): true written, false its fence held it. */
  const writePlan = async (mount, slug, plan, options) => (await writeDetailed(mount, slug, plan, options)).done;

  // The size of file `slug` of mount `handle` its version hashes whole: a plain text file's (the registry's planner "text"), the
  // size it edits up to (src/shared/text-tiers.mjs TEXT_EDIT_LIMIT, 20 MB: a write of it is held to the hash of its whole text);
  // any other's SOURCE_HASH_LIMIT (a large data file fenced, never read whole for its version).
  const hashLimit = (handle, slug) => (formats.byId(handle.formatOf?.(slug) ?? null)?.row?.planner === "text" ? TEXT_EDIT_LIMIT : SOURCE_HASH_LIMIT);

  // ---------- mounts ----------
  /**
   * Mount a folder (`binding`): { id (its folder id, or a runtime's own: the 写作偏好 page's), kind ("folder"),
   * placeOf(slug) (its place now, null for none), allowed(file) (the grant: may Gallery write it), root (the folder's root: a
   * file written reached from it through plain folders alone), live(slug) (a plain text file seen appended to a moment ago),
   * tmp (where temp files go),
   * writeText(file, text, { expect, guard, landed }) (a whole text's disk write: writeWhole by default; `landed()` called right
   * after its rename, nothing awaited between: writeDetailed's), written(slug, evidence, { now })
   * (the FileRegistry told, a folder's: `now` false in a server, in memory and
   * its shard at the flush; true in a command, written before the lock goes), interpretation(slug) (what the format reads
   * it by, or a promise of it), formatOf(slug) (its format's id), grant() (a word of the folder's reach now), states (the DocumentStateStore's
   * for(slug), a folder's) }. Resolves to its Mount (the same one for an id mounted again: its binding replaced).
   */
  function mount(binding) {
    const id = binding.id;
    if (typeof id !== "string" || !MOUNT_ID.test(id)) throw new Error(`a mount needs an id of letters and digits, not ${JSON.stringify(id)}`);
    const keyOf = binding.keyOf ?? ((slug) => (binding.kind === "folder" && isFileId(slug) ? slug : `${id}-${slug}`));
    const handle = {
      id,
      kind: binding.kind,
      documents: service,
      key(slug) {
        const key = keyOf(slug);
        owners.set(key, handle);
        return key;
      },
      placeOf: (slug) => binding.placeOf(slug),
      allowed: (file) => (binding.allowed ? binding.allowed(file) : true),
      // A file of the mount shown and never written (A3: a folder's .git, a file of no format of Gallery's), or not.
      readOnly: (file) => binding.readOnly?.(file) === true,
      // The folder's root (a write's file reached from it through plain folders alone: writeDetailed's `plainly`), or null.
      get root() { return binding.root ?? null; },
      // Whether file `slug` was seen appended to a moment ago (a plain text file's: its writes the same length alone, HELD else).
      live: (slug) => binding.live?.(slug) === true,
      get tmp() { return binding.tmp ?? null; },
      get platform() { return binding.platform ?? process.platform; },
      writeText: (file, text, options) => (binding.writeText ? binding.writeText(file, text, options) : writeWhole(file, text, { ...options, tmp: binding.tmp ?? null })),
      written: binding.written ?? null,
      states: binding.states ?? null,
      /** `task` in file `slug`'s queue (its mount held shared). */
      queue: (slug, task) => queue(handle.key(slug), task, { mount: id }),
      /** `task` holding files `slugs` (and the mount shared): a bounded set, in lockOrder. `extra`: keys of the mount's own (its tree). */
      coordinate: (slugs, task, { extra = [] } = {}) => coordinate([...slugs.map((slug) => handle.key(slug)), ...extra.map((name) => `${id}-${name}`)], task, { mounts: [id] }),
      /** `task` holding the whole mount (every file of it waits). */
      whole: (task) => whole(id, task),
      /**
       * A whole text `text` written to file `slug` (an engine's write): true, false (its `expect` no longer holds), or an error.
       * `format`: the format it was made for (a plain text file's restore, MF-3: the write port lets it through for that format alone).
       * `landed`: called the moment the file holds it (writeDetailed's).
       */
      write: (slug, text, { expect, file = null, by = "reader", format = undefined, landed = null } = {}) => writePlan(handle, slug, { kind: "whole", text, expect, ...(format ? { format } : {}) }, { file, by, landed }),
      /** Plan `plan` written to file `slug` (a data file's splice). */
      writePlan: (slug, plan, options = {}) => writePlan(handle, slug, plan, options),
      answered: (slug, id2, digest, directory = null) => answered(handle.key(slug), id2, digest, directory),
      keep: (slug, id2, digest, answer, directory = null) => keep(handle.key(slug), id2, digest, answer, directory),
      /**
       * File `slug`'s version now (Version: four parts), or null for none. `bytes`: the file's bytes its caller just read (a text
       * page's read, ./folder-text.mjs state): their hash its source, the file not read a second time (a log appended to all the
       * while has the version of the very bytes its page shows: the review of the size tiers, its first).
       */
      version: (slug, options = {}) => versionOf(handle, slug, options),
      /** Resolves once nothing of this process's queues runs. */
      idle: () => locks.idle(),
      interpretation: (slug) => binding.interpretation?.(slug) ?? null,
      formatOf: (slug) => binding.formatOf?.(slug) ?? null,
      // The Native ID its record knows (null for none: a file without one, a format without them), and a record told to be
      // detected again (a whole write refused for a file no longer of the format its record says): the write's checks above.
      nativeIdOf: (slug) => binding.nativeIdOf?.(slug) ?? null,
      another: (slug, evidence) => binding.another?.(slug, evidence) ?? false,
      restale: (slug) => binding.restale?.(slug),
      grant: () => binding.grant?.() ?? id,
      /** The edit engine of this mount (src/editor/service.mjs createEditEngine): its block formats' commits, review, history. */
      engine: (options = {}) => createEditEngine({ ...options, mount: handle }),
    };
    mounts.set(id, handle);
    return handle;
  }

  // File `slug`'s version now; `source` given (the source part of the bytes a write just left, its own), the file not read;
  // `bytes` given (the file's bytes its caller just read), the source of them (hashed up to the format's limit, as a read of
  // the file would be; more than that, the file's fence read).
  async function versionOf(handle, slug, { source: given = null, bytes = null } = {}) {
    const place = handle.placeOf(slug);
    if (!place) return null;
    const source = given ?? (await sourceVersionOf(place.sourcePath, { bytes: Buffer.isBuffer(bytes) ? bytes : null, limit: hashLimit(handle, slug) }));
    if (source === null) return null;
    return makeVersion({
      source,
      interpretation: `i:${digestOf(JSON.stringify([handle.formatOf(slug), (await handle.interpretation(slug)) ?? null]))}`,
      location: String(place.locationRevision),
      grant: `g:${digestOf(String(handle.grant()))}`,
    });
  }

  // ---------- the contract's open, commit, save ----------
  // The mount whose place of file `fileId` there is.
  const mountOf = (fileId) => {
    for (const handle of mounts.values()) if (handle.placeOf(fileId)) return handle;
    return null;
  };
  const historyOf = (handle, fileId) => {
    try {
      return handle.states?.for(fileId)?.history ?? states?.for(fileId)?.history ?? null;
    } catch {
      return null;
    }
  };
  const receiptsOf = (handle, fileId) => {
    try {
      return handle.states?.for(fileId)?.receipts ?? states?.for(fileId)?.receipts ?? null;
    } catch {
      return null;
    }
  };
  /** File `fileId` opened (never written): { ok: true, place, format (its adapter), capabilities, version, view }, or a Refusal. */
  async function open(fileId, options = {}) {
    const handle = mountOf(fileId);
    const place = handle?.placeOf(fileId);
    if (!place) return { ok: false, reason: "missing" };
    const adapter = formats.byId(handle.formatOf(fileId));
    if (!adapter) return { ok: false, reason: "format" };
    const source = await diskSource(place.sourcePath);
    if (!source) return { ok: false, reason: "missing" };
    try {
      const version = await versionOf(handle, fileId);
      const settings = (await handle.interpretation(fileId)) ?? null;
      const view = await adapter.read(source, { ...options, place, settings });
      return { ok: true, place, format: adapter, capabilities: adapter.capabilities({ place, size: source.size, settings }), version, view };
    } finally {
      await source.close();
    }
  }
  /**
   * Request `request` (CommitRequest: { fileId, version, requestId, operations, by }) committed (above): a Receipt ({ ok,
   * version, wrote, conflicts, notes, again? }) or a Refusal ({ ok: false, reason }).
   */
  async function commit(request) {
    const { fileId, version: asked = null, requestId = null, operations, by = "reader" } = request ?? {};
    const handle = typeof fileId === "string" ? mountOf(fileId) : null;
    if (!handle) return { ok: false, reason: "missing" };
    const key = handle.key(fileId);
    const digest = digestOf(JSON.stringify([asked, operations ?? null]));
    const directory = receiptsOf(handle, fileId);
    const kept = await answered(key, requestId, digest, directory);
    if (kept) return kept.again ?? kept.refused;
    return queue(key, async () => {
      // Asked again in the queue: the same request sent twice at once (a retry while the first was in the queue) is answered
      // from the first's receipt, never written twice (the review's M1, as the engine's handleCommit does).
      const first = await answered(key, requestId, digest, directory);
      if (first) return first.again ?? first.refused;
      for (let attempt = 1; ; attempt++) {
        const now = await versionOf(handle, fileId);
        if (!now) return { ok: false, reason: "missing" };
        const refusal = asked ? stepRefusal(asked, now, { follow: true }) : null;
        if (refusal) {
          note({ kind: "refused", key, reason: refusal });
          return { ok: false, reason: refusal };
        }
        const adapter = formats.byId(handle.formatOf(fileId));
        const place = handle.placeOf(fileId);
        const settings = (await handle.interpretation(fileId)) ?? null;
        const source = await diskSource(place.sourcePath);
        if (!source) return { ok: false, reason: "missing" };
        let plan;
        let before = null;
        try {
          const capabilities = adapter?.capabilities({ place, size: source.size, settings }) ?? {};
          if (!adapter?.planEdit || capabilities.edit !== true) return { ok: false, reason: "format", message: typeof capabilities.edit === "string" ? capabilities.edit : undefined };
          const view = await adapter.read(source, { place, settings });
          // The file's own text (never its view, which a block format's is not: F1 mid 5): what history keeps and a units plan's
          // offsets are of (a source too large to be read whole has none: no version kept, the plan the adapter's alone). A plain
          // text file's view is its text (read once: a 20 MB file decoded once, not twice).
          before = adapter?.row?.planner === "text" && typeof view?.text === "string" ? view.text : await source.text().catch(() => null);
          plan = await adapter.planEdit({ place, source, view, version: now, asked }, operations);
        } finally {
          await source.close();
        }
        // A units plan is of the version its operations were made on: its `base` the hash of that text, which must be the
        // version asked (a file of a hash's size) and the file as it is at the write. One planned on the file as it is now
        // while the request was made on another (its offsets of a text it never saw) is no plan of the request's: a conflict,
        // nothing written (the review's M2; an adapter that merges plans a whole text, or answers `refused`).
        const ofAnother = plan?.kind === "units" && asked?.source?.startsWith("h:") && `h:${plan.base}` !== asked.source;
        if (plan?.refused || ofAnother) {
          const conflicts = ofAnother ? [{ key: null, status: "conflict", reason: "changed" }] : plan.refused.map((each) => ({ key: each.unit ?? each.block ?? null, status: "conflict", reason: each.reason ?? "changed" }));
          if (ofAnother) note({ kind: "refused", key, reason: "changed" });
          const answer = { ok: true, version: now, wrote: false, conflicts, notes: [] };
          keep(key, requestId, digest, answer, directory);
          return answer;
        }
        // Versions kept of a file up to TEXT_HISTORY_LIMIT of a plain text file (2 MB: each version the whole text, the history's
        // own rule, src/shared/text-tiers.mjs; a larger one keeps none, its edits worked out without the text they leave).
        const plainText = adapter?.row?.planner === "text";
        const history = plainText && source.size > TEXT_HISTORY_LIMIT ? null : historyOf(handle, fileId);
        const after = plan.kind === "whole" ? plan.text : plan.kind === "units" && before !== null && (history || !plainText) ? applyTextPlan(before, plan) : null;
        const same = after !== null ? after === before : plan.kind === "units" && before !== null && plan.edits.every((edit) => before.slice(edit.start, edit.end) === edit.text);
        if (same) {
          const answer = { ok: true, version: now, wrote: false, conflicts: [], notes: [] };
          keep(key, requestId, digest, answer, directory);
          return answer;
        }
        // The text before and after kept among its versions; one that could not be kept is said in the answer's notes (Astra's
        // review of 2026-12-12, Medium 1: the file was written and nothing said), never a reason to hold the write back (the
        // reader's words are at greater risk unsaved). A request sent again is answered from its receipt, its notes with it,
        // never written twice.
        const extension = path.extname(place.sourcePath) || ".txt";
        const keptBefore = history && before !== null ? await keepVersionTold(history, before, { kind: "write" }, { extension }) : null;
        let written;
        try {
          written = await writeDetailed(handle, fileId, plan, { by });
        } catch (error) {
          // A plain text file whose record is of another format now (renamed meanwhile: a.txt to a.json), or larger than it edits.
          if (error?.code === "FORMAT") return { ok: false, reason: "format", message: error.message };
          // What the disk said (a hard link made meanwhile, another program's open or append, read-only, a link on the way):
          // its reason and the reader's words (writeRefused), never a 500 with an absolute path (the review of MF-3, its third).
          const refused = writeRefused(error);
          if (refused) return { ok: false, reason: refused.reason, ...(refused.why ? { why: refused.why } : {}), message: refused.message };
          throw error;
        }
        if (!written.done) {
          if (attempt >= MERGES) return { ok: false, reason: "busy" };
          continue;
        }
        // A plain text's version written past TEXT_HISTORY_LIMIT (an edit that made it larger) not kept either: each is the whole
        // text (nothing said of it: a version not tried, as none is of a file past the limit).
        const keptAfter = history && after !== null && (!plainText || Buffer.byteLength(after) <= TEXT_HISTORY_LIMIT) ? await keepVersionTold(history, after, { by, kind: "commit" }, { extension }) : null;
        // Its version the one of the bytes it wrote (taken under the lock), never a read after another program may have written.
        const answer = { ok: true, version: await versionOf(handle, fileId, { source: written.source }), wrote: true, conflicts: [], notes: historyNotes(keptBefore, keptAfter) };
        keep(key, requestId, digest, answer, directory);
        return answer;
      }
    });
  }
  /** A whole new text `text` saved to file `fileId` (a restore's, a migration's), `expect` the text it replaces: as commit() does with a whole plan. */
  async function save(fileId, text, { expect, by = "reader", requestId = null, version = null } = {}) {
    const handle = typeof fileId === "string" ? mountOf(fileId) : null;
    if (!handle) return { ok: false, reason: "missing" };
    const key = handle.key(fileId);
    const digest = digestOf(JSON.stringify(["save", version, expect, text]));
    const directory = receiptsOf(handle, fileId);
    const kept = await answered(key, requestId, digest, directory);
    if (kept) return kept.again ?? kept.refused;
    return queue(key, async () => {
      const first = await answered(key, requestId, digest, directory); // sent twice at once: the first's receipt (M1)
      if (first) return first.again ?? first.refused;
      const now = await versionOf(handle, fileId);
      if (!now) return { ok: false, reason: "missing" };
      const refusal = version ? stepRefusal(version, now, { follow: true }) : null;
      if (refusal) {
        note({ kind: "refused", key, reason: refusal });
        return { ok: false, reason: refusal };
      }
      let written;
      try {
        written = await writeDetailed(handle, fileId, { kind: "whole", text, expect }, { by });
      } catch (error) {
        if (error?.code === "FORMAT") return { ok: false, reason: "format", message: error.message }; // a plain text file (above)
        throw error;
      }
      if (!written.done) return { ok: false, reason: "changed" };
      const plainText = formats.byId(handle.formatOf(fileId))?.row?.planner === "text";
      const history = plainText && Buffer.byteLength(text) > TEXT_HISTORY_LIMIT ? null : historyOf(handle, fileId);
      const kept = history ? await keepVersionTold(history, text, { by, kind: "restore" }, { extension: path.extname(handle.placeOf(fileId)?.sourcePath ?? "") || ".txt" }) : null;
      const answer = { ok: true, version: await versionOf(handle, fileId, { source: written.source }), wrote: true, conflicts: [], notes: historyNotes(null, kept) };
      keep(key, requestId, digest, answer, directory);
      return answer;
    });
  }

  const service = {
    data,
    offline,
    formats,
    queue,
    coordinate,
    /** Whether the task running now holds every one of `keys` already (one that took them for longer: the lifecycle asks before it takes them, 3p). */
    holding: (keys) => {
      const held = holding.getStore();
      return Boolean(held) && keys.every((key) => held.has(key));
    },
    whole,
    mount,
    /** Mount `handle` let go (its runtime closed): its files' queues stay the service's, its binding forgotten. */
    unmount(handle) {
      if (mounts.get(handle?.id) === handle) mounts.delete(handle.id);
      for (const [key, owner] of owners) if (owner === handle) owners.delete(key);
    },
    mounts: () => [...mounts.values()],
    answered,
    keep,
    open,
    commit,
    save,
    /** The last few things the service did ({ kind: write | fence | refused | again | followed, key, … }), oldest first: the tests', a probe's. */
    events: () => events.slice(),
    /** Resolves once nothing runs and what is kept is on disk. */
    idle: async () => {
      await locks.idle();
      await disk;
    },
    async close() {
      await locks.idle();
      await disk;
      closed = true;
    },
  };
  return service;
}

const shared = new Map(); // data folder -> its service
/** The DocumentService of this process for data folder `data` (one a data folder: the server's, a test process's). */
export function sharedDocumentService({ data = dataDirectory(), ...options } = {}) {
  const key = path.resolve(data);
  if (!shared.has(key)) shared.set(key, createDocumentService({ data, ...options }));
  return shared.get(key);
}

/**
 * A command's DocumentService with no server running (offline: each task holds its files' cross-process locks in the data
 * folder's locks/, as the server's writes do theirs), one a process.
 */
export function offlineDocumentService({ data = dataDirectory(), ...options } = {}) {
  const key = `offline ${path.resolve(data)}`;
  if (!shared.has(key)) shared.set(key, createDocumentService({ data, offline: true, ...options }));
  return shared.get(key);
}


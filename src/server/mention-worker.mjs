import fs from "node:fs";
import path from "node:path";
import { parentPort } from "node:worker_threads";
import zlib from "node:zlib";
import { FOLDER_READ_LIMIT } from "../shared/folders.mjs";
import { marksOf, marksSay, mentionsOf } from "./mentions.mjs";
import { sqlite } from "./sqlite.mjs";

// The worker that says which documents of a folder may name what is renamed, moved or deleted (docs/folders.md "Which notes are read"): one
// for all of a process's folders, started by ./mention-index.mjs with the first such question and ended a while after the last. The release bundles
// it as dist/mention-worker.mjs (src/cli/release-build.mjs).
//
// Told:
//   ask     { n, file, root, names, paths, kinds }   which of the documents at `paths` (from the root, posix, one string with a U+0000 between
//           them; "" one that is not asked about) may name one of `names`; `kinds` a byte each: 0 a Markdown file, 1 a
//           Gallery document, 2 another HTML page. `file`: the folder's database
//   prepare { n, file, root, paths, kinds }          the marks of those documents made where they are not known, behind every question
//   close   { n, file }                              no more of this folder: nothing of it is prepared, its database let go
//   end
// Says { n, wanted, reads } (`wanted` a byte for each path: 1 its text is to be read; null: every one is, for this folder), { n } of the others.
//
// What is kept of a document is its marks (./mentions.mjs) and its file's stamp as it was read: size, times of its last write and last change (to the
// 100 ns), inode, volume. It is asked only while the file on the disk has that very stamp now: each file of the folder is looked at in each
// question (its stat, some 10 µs), none is believed for having been read once. "" is said for sure in no other way than by such marks or by the text
// itself, read here. Everything else is "to be read" by the server, which reads and says what it always did: a file that is not there, does not read now, is reached
// through a link, is too large, changed while it was read.
// The database is a cache of the folder's (<data>/cache/mentions/<folder id>.db), opened to be read or written and closed after it, each row with a sum
// over all of it: a row that is not whole is none, a database that is broken is made again.

const VERSION = 2; // (2: a Markdown file's marks hold its pieces of HTML as they are read, mentions.mjs readingsOf)
const READ_AT_ONCE = 8;
const PREPARE_AT_ONCE = 2;
const PREPARE_SLICE = 200; // documents, before a question that came is looked for
const PREPARE_WRITTEN = 2000; // documents written to the database at once
// A file written so lately may be written again in the same tick of its disk's clock (2 s on some), its times the same: nothing is kept of it.
const SETTLED = 3000;
const FREE = 200_000_000; // bytes left on the disk: past them nothing is written
const HELD = 32_000_000; // bytes of marks written before the answer, of a very large folder's first question
const LARGEST = 8_000_000; // bytes of a Gallery document read here: a larger one is the server's (eight at once, within this worker's heap)
const LAST = 64_000_000; // bytes of marks kept in memory
const SPARE = 200; // rows of files no longer there, before they are taken away
// Shares: what a file's stat says is kept for some seconds by the system, and another computer may have written it since.
const SHARES = new Set([0x6969, 0x517b, 0xff534d42, 0xfe534d42, 0x01021997, 0x65735546, 0x00c36400, 0x5346414f, 0x73757245]); // nfs, smb, cifs, smb2, 9p, fuse, ceph, afs, coda

const say = (message, move) => parentPort.postMessage(message, move);
const jobs = []; // told, not begun: in the order told, what is to be prepared behind all else
let now = null; // the one done now
let ending = false;

parentPort.on("message", (message) => {
  if (message.type === "end") ending = true;
  // (No more of this folder: what is prepared of it is given up, the one under way at its next slice.)
  if (message.type !== "ask" && message.type !== "prepare") for (const job of [now, ...jobs]) if (job?.type === "prepare" && (ending || job.file === message.file)) job.over = true;
  if (message.type !== "end") jobs.push(message);
  void work();
});
const urgent = () => jobs.some((job) => job.type !== "prepare");

async function work() {
  if (now) return;
  while (jobs.length) {
    now = jobs.splice(Math.max(0, jobs.findIndex((job) => job.type !== "prepare")), 1)[0];
    try {
      if (now.type === "ask") await answer(now);
      else if (now.type === "prepare" && !(await prepare(now))) jobs.push(now); // (a question came: the rest after it)
      else {
        if (now.type === "close" && last?.file === now.file) last = null;
        say({ n: now.n });
      }
    } catch (error) {
      say({ n: now.n, wanted: null, reads: 0, failed: error?.message ?? String(error) });
    }
    now = null;
  }
  if (ending) parentPort.close();
}

// ---------- the database ----------

const SCHEMA = `CREATE TABLE mark(path TEXT PRIMARY KEY, html INTEGER NOT NULL, stamp TEXT NOT NULL, sum INTEGER NOT NULL, marks BLOB NOT NULL); PRAGMA user_version = ${VERSION};`;
const sumOf = (relative, html, stamp, marks) => zlib.crc32(marks, zlib.crc32(`${relative}\0${html}\0${stamp}`));
const remove = (file) => {
  for (const beside of ["", "-wal", "-shm", "-journal"]) fs.rmSync(file + beside, { force: true, maxRetries: 3, retryDelay: 50 });
};
function opened(file) {
  const db = new (sqlite().DatabaseSync)(file);
  try {
    db.exec("PRAGMA busy_timeout = 2000");
    const made = db.prepare("SELECT count(*) AS n FROM sqlite_schema").get().n > 0;
    if (made && db.prepare("PRAGMA user_version").get().user_version !== VERSION) throw new Error("another version");
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -4096");
    if (!made) db.exec(`BEGIN; ${SCHEMA} COMMIT`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
/** The database at `file`, made where there is none, made again where it is not one; null where none can be had. */
function openBase(file) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return opened(file);
  } catch {
    try {
      remove(file);
      return opened(file);
    } catch {
      return null;
    }
  }
}
const closed = (db) => {
  try {
    db?.close();
  } catch {}
};
/**
 * What is kept of the folder whose database is `file`, by path: Map(relative -> { html, stamp, marks }), its rows that are whole. The last folder's
 * stays in memory while the worker lives (LAST bytes of marks at most): a move is asked about, then made, both a question.
 */
let last = null; // { file, known, bytes }
function knownOf(file) {
  if (last?.file === file) return last.known;
  last = null;
  let known = new Map();
  let bytes = 0;
  let db = openBase(file);
  try {
    for (const { path: relative, html, stamp, sum, marks } of db?.prepare("SELECT path, html, stamp, sum, marks FROM mark").iterate() ?? []) {
      if (sumOf(relative, html, stamp, marks) !== sum) continue;
      known.set(relative, { html, stamp, marks });
      bytes += marks.length;
    }
  } catch { // broken further in than its first pages: nothing of it is believed
    closed(db);
    db = null;
    [known, bytes] = [new Map(), 0];
    try {
      remove(file);
    } catch {}
  }
  closed(db);
  if (bytes <= LAST) last = { file, known, bytes };
  return known;
}
/** `rows` [{ relative, html, stamp, marks }] written, those at `gone` taken away. What cannot be written is read again next time. */
function keep(file, rows, gone = []) {
  if (!rows.length && !gone.length) return;
  if (last?.file === file) {
    for (const relative of gone) last.known.delete(relative);
    for (const { relative, html, stamp, marks } of rows) {
      last.known.set(relative, { html, stamp, marks });
      last.bytes += marks.length;
    }
    if (last.bytes > LAST) last = null;
  }
  try {
    const { bavail, bsize } = fs.statfsSync(path.dirname(file));
    if (bavail * bsize < FREE) return;
  } catch {}
  const db = openBase(file);
  try {
    db?.exec("BEGIN IMMEDIATE");
    const put = db?.prepare("INSERT OR REPLACE INTO mark(path, html, stamp, sum, marks) VALUES(?, ?, ?, ?, ?)");
    const drop = db?.prepare("DELETE FROM mark WHERE path = ?");
    for (const relative of gone) drop?.run(relative);
    for (const { relative, html, stamp, marks } of rows) put?.run(relative, html, stamp, sumOf(relative, html, stamp, marks), marks);
    db?.exec("COMMIT");
  } catch {} // (closed below: a transaction not ended is rolled back)
  closed(db);
}

// ---------- the files ----------

const stampOf = (stat) => `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.ino}:${stat.dev}`;
const lookAt = (file) => {
  try {
    return fs.lstatSync(file, { bigint: true });
  } catch {
    return null;
  }
};
// Whether the files of `root` are on a disk of this computer, whose stat is how they are now.
function near(root) {
  try {
    const real = fs.realpathSync.native(root);
    if (process.platform === "win32") return !real.startsWith("\\\\");
    if (process.platform === "darwin") return !real.startsWith("/Volumes/"); // (where shares are; other disks too, which are read then)
    return !SHARES.has(fs.statfsSync(real).type >>> 0);
  } catch {
    return false;
  }
}
/** The volume of `root`, where what its files' stats say can be believed; else null. */
function volumeOf(root) {
  try {
    return near(root) ? fs.statSync(root, { bigint: true }).dev : null;
  } catch {
    return null;
  }
}
/** Whether a file of `root` is reached through plain folders alone: (relative) => boolean, each folder looked at once a question. */
function plainWays(root) {
  const ways = new Map([["", true]]);
  const plain = (dir) => {
    let said = ways.get(dir);
    if (said === undefined) {
      const at = dir.lastIndexOf("/");
      const stat = plain(at < 0 ? "" : dir.slice(0, at)) ? lookAt(`${root}/${dir}`) : null;
      ways.set(dir, said = Boolean(stat?.isDirectory()));
    }
    return said;
  };
  return (relative) => plain(relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
}
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/**
 * The document at `relative`, whose stat was `stat` just now, read: { text (null: no UTF-8, its marks none at all), row (what may be kept of it: null, nothing) },
 * or null for one that is not to be read here (the server says what it is).
 */
async function read(root, volume, relative, kind, stat) {
  if (!stat?.isFile() || stat.size > (kind === 1 ? LARGEST : FOLDER_READ_LIMIT)) return null;
  const html = kind > 0;
  const file = `${root}/${relative}`;
  const began = Date.now();
  const bytes = await fs.promises.readFile(file).catch(() => null);
  const after = bytes && lookAt(file);
  if (!after || stampOf(after) !== stampOf(stat) || BigInt(bytes.length) !== stat.size) return null;
  let text = null;
  try {
    text = decoder.decode(bytes);
  } catch {} // (another encoding: the server's to look at, which names it to who moves something: document-lifecycle.mjs relinkPlan)
  // Kept only where the stamp will tell the next change: a disk that has a time of the last change of any kind, and it is some seconds old.
  const latest = Number((stat.ctimeNs > stat.mtimeNs ? stat.ctimeNs : stat.mtimeNs) / 1_000_000n);
  const settled = stat.ctimeNs > 0n && stat.dev === volume && latest < began - SETTLED;
  return { text, row: settled ? { relative, html: Number(html), stamp: stampOf(stat), marks: text === null ? new Uint8Array(0) : marksOf(text, { html }) } : null };
}
async function eachAtOnce(list, most, task) {
  let at = 0;
  const lane = async () => {
    while (at < list.length) await task(list[at++]);
  };
  await Promise.all(Array.from({ length: Math.min(most, list.length) }, lane));
}

// ---------- the jobs ----------

async function answer({ n, file, root, names, paths, kinds }) {
  const volume = volumeOf(root);
  if (volume === null) return say({ n, wanted: null, reads: 0 });
  const list = paths.split("\0");
  const wanted = new Uint8Array(list.length);
  const mentions = mentionsOf(names);
  const marksMay = marksSay(names);
  const known = knownOf(file);
  const plain = plainWays(root);
  const toRead = [];
  for (let at = 0; at < list.length; at++) {
    const relative = list[at];
    if (!relative) continue;
    if (!plain(relative)) {
      wanted[at] = 1;
      continue;
    }
    const kept = known.get(relative);
    const stat = lookAt(`${root}/${relative}`);
    const same = Boolean(kept && stat && kept.html === Number(kinds[at] > 0) && kept.stamp === stampOf(stat));
    if (!same || !kept.marks.length || marksMay(kept.marks)) toRead.push({ at, relative, stat, same });
  }
  let rows = [];
  let held = 0; // bytes of marks not written yet
  let reads = 0;
  await eachAtOnce(toRead, READ_AT_ONCE, async ({ at, relative, stat, same }) => {
    const html = kinds[at] > 0;
    const got = await read(root, volume, relative, kinds[at], stat);
    if (!got) {
      wanted[at] = 1;
      return;
    }
    reads++;
    if (got.text === null || mentions(got.text, { html })) wanted[at] = 1;
    if (!got.row || same) return;
    rows.push(got.row);
    held += got.row.marks.length;
    if (held < HELD) return;
    keep(file, rows);
    [rows, held] = [[], 0];
  });
  // (Which of its rows are of files no longer there, before the answer: `known` takes the new ones in.)
  const there = new Set(list);
  const gone = known.size - there.size > SPARE ? [...known.keys()].filter((relative) => !there.has(relative)) : [];
  say({ n, wanted, reads }, [wanted.buffer]);
  keep(file, rows, gone); // once it is answered: who asked waits for none of it
}

/** The marks of a folder's documents made, a slice of them at a time: whether it is done (false: a question waits). */
async function prepare(job) {
  const { file, root, paths, kinds } = job;
  if (job.over) return true;
  job.list ??= paths.split("\0");
  job.from ??= 0;
  const volume = volumeOf(root);
  if (volume === null) return true;
  const known = knownOf(file);
  const plain = plainWays(root);
  let rows = [];
  const put = () => {
    keep(file, rows);
    rows = [];
  };
  while (job.from < job.list.length) {
    if (job.over || urgent()) {
      put();
      return Boolean(job.over);
    }
    const toRead = [];
    for (; job.from < job.list.length && toRead.length < PREPARE_SLICE; job.from++) {
      const relative = job.list[job.from];
      const stat = relative && plain(relative) ? lookAt(`${root}/${relative}`) : null;
      // (Not one only in the cloud: reading it would download it, which a question may have to and this never does.)
      if (!stat || (stat.size > 1024n && stat.blocks === 0n)) continue;
      const kept = known.get(relative);
      if (kept?.html !== Number(kinds[job.from] > 0) || kept.stamp !== stampOf(stat)) toRead.push({ relative, stat, kind: kinds[job.from] });
    }
    await eachAtOnce(toRead, PREPARE_AT_ONCE, async ({ relative, stat, kind }) => {
      const row = (await read(root, volume, relative, kind, stat))?.row;
      if (row) rows.push(row);
    });
    if (rows.length >= PREPARE_WRITTEN) put();
    await new Promise((resolve) => setImmediate(resolve)); // what was told meanwhile
  }
  put();
  return true;
}

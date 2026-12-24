import { spawnSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FOLDERS_SHARDS, shardOf } from "../core/documents/registry.mjs";
import { DOCUMENTS_FOLDER, ORIGIN_FILE } from "../core/documents/state.mjs";
import { isFileId } from "../core/ids.mjs";
import { holdLock } from "../shared/file-lock.mjs";
import { readFolders } from "../shared/folders.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { distribution } from "../shared/paths.mjs";
import { processRuns } from "../shared/server-record.mjs";
import { compareVersions } from "../shared/versions.mjs";
import { sqlite } from "./sqlite.mjs";
import { GONE_KEPT, STORE_VERSION, cannotOpen, connect, create, factOf, isBroken, rowsOf, seqOf, setFact, storeError, storeFile, transaction } from "./registry-db.mjs";

// What is done to a data folder before its files' records can be read from <data>/files.db (./registry-store.mjs, which asks for
// it as it opens and says what of it is promised): the database made where there is none, the records of before 0.5.4 moved into
// it, one that is broken set aside and made again, and the day's backup. Everything here holds the thread it runs on: a command's
// own, or the server's worker (./registry-store-worker.mjs). One process at a time (files.db.lock, ../shared/file-lock.mjs).
//
// **The move.** Until 0.5.3 the records were in files.json files, one a shard (folders/<folder id>/files.json, loose/files.json).
//  1. Under the old locks (<shard>/files.json.lock, which an older Gallery takes for each change) every one is read; one that does
//     not parse is read from its files.json.prev, as the older Gallery did; neither: its shard is `lost` (below).
//  2. In one transaction every record is written, with its fields as they are, read back and compared with what the files said, all
//     of them. Only a commit makes it count; until then nothing of the old has been touched.
//  3. Each files.json is renamed files.json.before-0.5.4 (its .prev beside it, files.json.before-0.5.4.prev), never deleted.
//  4. In its place is made a folder of the same name with a note in it: an older Gallery stops there (it cannot read a folder),
//     where a file it could not read it would have set aside and begun a second registry. The loose files' first, and also where
//     there was none: every older Gallery reads that one as it starts.
//  5. Cut short before the commit, the next start begins again; after it, `unfinished` names the shards whose files are still to be
//     put away, and each file still there is known by its hash (`moved:<shard>`): put away, never read in twice.
// An older Gallery that is running (server.json, asked at its port) still writes files.json: nothing is moved under it (OLDER).
// Nor by a Gallery run from its source in the data folder of the one installed (SOURCE; fromSource below): on 2026-12-23 a test of
// the unreleased 0.5.4 moved the owner's own records, and the 0.5.3 installed there could read none of them.
//
// **A files.json that comes back** (an old one put back by hand, a data folder restored over this one, an older Gallery run on it
// after its folder was taken away) is read in as well, at the next start, by this rule:
//   - its text is the one moved last: nothing in it is new; it is put away again;
//   - else a record the database does not have is taken in; one it has is taken from whichever was written last, the row's own time
//     (`at`) against the file's time of change; the time of a moved row is its file's, so that an old copy never wins over what
//     came after it. One merged into another (`merged`) is not brought back;
//   - no record of the database is removed because the file does not have it;
//   - where two records are then present at one path of a shard, the one Gallery keeps something of (documents/<id>/) stays there,
//     the one written last where both or neither are; the other becomes "pending" (待确认) when something is kept of it, else
//     "missing": in both its id, its history and its notes stay.
//
// **A file id in two files** (an older Gallery's move across folders cut short) goes where its file is, the first read where both or
// neither have one, as the registry read it; the other copy stays in the renamed file.
//
// **A broken database** is renamed files.db.unread-<time> with its -wal, never deleted. A new one is made, as files.db.making until
// it is whole, of all that can be had: the newest backup that passes a check, or, with none, the renamed files.json files; over
// it every row of the broken one that still reads and is newer; and all its shards marked `lost`: the registry holds them
// against what the files' origin.json say (documents/<id>/), before any process reads one (./file-registry.mjs restore). The same where files.db is gone and any of
// these is there. The log says which.
//
// **The backup**: files.db.backup-<day>, two kept, made by VACUUM INTO, which reads every row (a broken database makes none and
// takes no good one's place).

/** The first version whose records are in files.db. */
export const FIRST_VERSION = "0.5.4";
/** What a moved files.json is renamed. */
export const BEFORE = `.before-${FIRST_VERSION}`;
/** The note in the folder that takes a files.json's place. */
export const NOTE_FILE = "说明 README.txt";
const NOTE = `这个文件夹是 Gallery 放在这里的，请不要删掉它，也不要把旧的 files.json 放回来。

从 ${FIRST_VERSION} 起，Gallery 把每个文件的记录存在数据文件夹的 files.db 里，不再用 files.json。旧版本的 Gallery 看到这个文件夹会停下来，这样新旧两个版本不会各记一份。
如果是旧版本打不开了，请把它升级到最新版本。搬走以前的记录还在旁边，名字是 files.json${BEFORE}。

Gallery put this folder here. Please leave it, and don't put an old files.json back in its place.

Since ${FIRST_VERSION}, Gallery keeps its record of each file in files.db in the data folder, not in files.json. An older Gallery stops when it meets this folder, so the two versions never keep separate records.
If an older version no longer starts, update it to the latest one. The records from before the move are next to this folder, in files.json${BEFORE}.
`;
/** How many backups are kept. */
export const BACKUPS_KEPT = 2;
const BACKUP = /^files\.db\.backup-\d{4}-\d{2}-\d{2}$/;
const ASIDE = /^files\.db\.unread-\d+$/;
const BESIDE = ["-wal", "-shm", "-journal"];
/** The rows done between two touches of the locks held. */
const ROWS = 2000;

const stat = (file) => fs.statSync(file, { throwIfNoEntry: false }) ?? null;
const isFile = (file) => stat(file)?.isFile() === true;
const drop = (file) => fs.rmSync(file, { force: true });
const names = (folder) => {
  try {
    return fs.readdirSync(folder);
  } catch {
    return [];
  }
};
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// A rename another program may hold up for a moment (Windows: a scanner, an indexer).
function rename(from, to) {
  for (let tries = 0; ; tries++) {
    try {
      return fs.renameSync(from, to);
    } catch (error) {
      if (tries >= 9 || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) throw error;
      pause(40 * (tries + 1));
    }
  }
}
export const inodeOf = (file) => {
  const found = fs.statSync(file, { bigint: true, throwIfNoEntry: false });
  return found ? `${found.dev}:${found.ino}` : null;
};
/** The number one opening of the store writes its rows by. */
export const newStore = () => randomInt(1, 2 ** 47);

// ---------- what is there ----------

const oldFile = (data, shard) => path.join(data, ...shardOf(shard === "" ? null : shard).split("/"));
// Every shard's place: the folders' in the order the disk lists them, the loose files' last (the order the registry read them in).
const places = (data) => [...names(path.join(data, FOLDERS_SHARDS)).filter((name) => /^[\w-]+$/.test(name)), ""].map((shard) => ({ shard, file: oldFile(data, shard) }));
// Whether a shard of before is at `file`: the file itself, or its previous version alone (the file set aside, a cut before that was put back).
const isOld = (file) => {
  const there = stat(file);
  return there ? there.isFile() : isFile(`${file}.prev`);
};
const oldFiles = (data) => places(data).filter(({ file }) => isOld(file));

/**
 * What data folder `data` holds, looked at without opening anything: { there (a database), files (the shards of before that are
 * files, { shard, file }), work (whether prepare() has anything to do) }. Throws NEWER where the database is a newer Gallery's.
 */
export function survey(data) {
  const head = Buffer.alloc(100);
  let size = 0;
  try {
    const handle = fs.openSync(storeFile(data), "r");
    try {
      size = fs.readSync(handle, head, 0, 100, 0);
    } finally {
      fs.closeSync(handle);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (size === 100 && head.toString("latin1", 0, 15) === "SQLite format 3" && head.readUInt32BE(60) > STORE_VERSION) throw storeError("NEWER");
  const files = oldFiles(data);
  return { there: size > 0, files, work: size === 0 || files.length > 0 || !stat(oldFile(data, "")) };
}

/** Whether a file can be made in folder `data`. */
export function canWrite(data) {
  const probe = path.join(data, `.files.db.try-${process.pid}-${randomInt(1e9)}`);
  try {
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(probe, "", { flag: "wx" });
    drop(probe);
    return true;
  } catch {
    return false;
  }
}

/**
 * The version of an older Gallery whose server runs on data folder `data` now, or null: it goes on writing files.json, so that they
 * are not moved under it. What its record says is held true once its port answers as it (../shared/server-record.mjs: a number of a
 * process alone says too little); asked by a process of its own, since this one waits.
 */
export function olderRunning(data) {
  for (const name of ["server.lock", "server.json"]) {
    let found = null;
    try {
      found = JSON.parse(fs.readFileSync(path.join(data, name), "utf8"));
    } catch {}
    if (!Number.isInteger(found?.pid) || !Number.isInteger(found.port) || found.pid === process.pid || typeof found.version !== "string") continue;
    if (compareVersions(found.version, FIRST_VERSION) >= 0 || !processRuns(found.pid)) continue;
    const ask = `const f = JSON.parse(process.env.GALLERY_ASK); fetch("http://127.0.0.1:" + f.port + "/__gallery/workspace/info", { redirect: "error", signal: AbortSignal.timeout(3000) }).then((r) => r.json()).then((i) => process.exit(i.token === f.token && i.server?.pid === f.pid ? 0 : 1), (e) => process.exit(e?.name === "TimeoutError" ? 0 : 1))`;
    const answer = spawnSync(process.execPath, ["-e", ask], { env: { ...process.env, GALLERY_ASK: JSON.stringify(found), ELECTRON_RUN_AS_NODE: "1" }, timeout: 6000, windowsHide: true, stdio: "ignore" });
    if (answer.status !== 1) return found.version;
  }
  return null;
}

/**
 * Whether this Gallery runs from its source (a test, an Agent's command, npm run dev:local) on the data folder of the Gallery
 * installed for this user, which may be an older one that stops at a moved record: the installed one moves them, or whoever sets
 * GALLERY_MOVE_RECORDS=1. The home is the system's own answer: a test's USERPROFILE or HOME says another. `installed`: the tests'.
 */
export function fromSource(data, { installed = null, env = process.env } = {}) {
  if (distribution !== "dev" || env.GALLERY_MOVE_RECORDS === "1") return false;
  const [one, other] = [data, installed ?? dataDirectory({ env: {}, home: os.userInfo().homedir })].map((folder) => (process.platform === "win32" ? path.resolve(folder).toLowerCase() : path.resolve(folder)));
  return one === other;
}

// ---------- the old files read, and taken in ----------

// One shard of before read (`file`, else its previous version): { shard, file, files: its records by id, or null where neither
// reads, sha256, size, at (its time of change, ms), from }.
function readOld({ shard, file }) {
  for (const from of [file, `${file}.prev`]) {
    let bytes;
    try {
      bytes = fs.readFileSync(from);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    let value = null;
    try {
      value = JSON.parse(bytes.toString("utf8"));
    } catch {}
    if (!value || typeof value !== "object" || !value.files || typeof value.files !== "object") continue;
    return { shard, file, files: value.files, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, at: Math.floor(stat(from)?.mtimeMs ?? 0), from };
  }
  return { shard, file, files: null };
}

/** The files.json that are there now, read ({ shard, files, at, … }): what bring() takes. */
export const oldSources = (data) => oldFiles(data).map(readOld);

const pathKey = (relativePath) => relativePath.split(/[\\/]+/).filter(Boolean).join("/");
const holds = (record) => record.state === "present" && !record.trashed;

/**
 * The records of `sources` (readOld's) taken into `db` by the rules above, in one transaction, read back and compared before it is
 * committed (else UNMOVED, nothing written). `known`: files the database may have moved before, by their hash (not the renamed ones
 * a database is made again of). Returns { records: how many were written, kept: how many the database knew better, lost }.
 */
export function bring(db, sources, { data, now = Date.now, wait = 0, known = true, say = () => {}, step = () => {}, touch = () => {} } = {}) {
  const registered = readFolders({ file: path.join(data, "folders.json") });
  const roots = new Map([...registered.forgotten, ...registered.folders].map((entry) => [entry.id, entry.root]));
  const there = (shard, record) => holds(record) && (shard === "" ? isFile(record.relativePath) : roots.has(shard) && isFile(path.join(roots.get(shard), ...record.relativePath.split("/"))));
  const kept = (id) => names(path.join(data, DOCUMENTS_FOLDER, id)).some((name) => name !== ORIGIN_FILE);
  const by = newStore();
  const counts = { records: 0, kept: 0, lost: sources.filter(({ files }) => !files).map(({ shard }) => shard) };
  transaction(db, wait, () => {
    const seq = seqOf(db) + 1;
    const rows = new Map(); // id -> { shard, record, at }
    let passed = 0;
    let twice = 0;
    for (const { shard, files, sha256, at } of sources) {
      if (!files || (known && JSON.parse(factOf(db, `moved:${shard}`) ?? "null")?.sha256 === sha256)) continue;
      for (const [id, record] of Object.entries(files)) {
        if (!isFileId(id) || typeof record?.relativePath !== "string" || !record.relativePath) {
          passed++;
          continue;
        }
        const other = rows.get(id);
        if (other) {
          if (other.shard !== shard) twice++;
          if (other.shard === shard ? other.at >= at : !there(shard, record) || there(other.shard, other.record)) continue;
        }
        rows.set(id, { shard, record, at });
      }
    }
    const before = new Set(db.prepare("SELECT DISTINCT shard FROM records WHERE record IS NOT NULL").all().map(({ shard }) => shard));
    if (before.size) {
      const merged = new Set(db.prepare(`SELECT record FROM records WHERE record LIKE '%"merged":%'`).all().flatMap(({ record }) => JSON.parse(record).merged ?? []));
      const row = db.prepare("SELECT at FROM records WHERE id = ?");
      for (const [id, { at }] of rows) {
        const mine = row.get(id);
        if (mine ? mine.at < at : !merged.has(id)) continue;
        rows.delete(id);
        counts.kept++;
      }
    }
    // Written in the order of their paths: what changes together in a folder lies together, and a later write of it touches few pages.
    const { put } = rowsOf(db);
    const written = new Map();
    const write = (id, shard, record, at) => {
      const text = JSON.stringify(record);
      put(id, shard, seq, by, at, text);
      written.set(id, [shard, text]);
      if (written.size % ROWS === 0) touch();
    };
    const keyed = [...rows].map(([id, row]) => [`${row.shard}\n${row.record.relativePath}`, id, row]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    for (const [, id, { shard, record, at }] of keyed) write(id, shard, record, at);
    // Two present at one path, of what was there and what came: one stays, the other keeps its id and what is kept of it.
    for (const shard of new Set([...rows.values()].map((row) => row.shard))) {
      if (!before.has(shard)) continue;
      const at = new Map(); // path -> [{ id, record, at }]
      for (const row of db.prepare("SELECT id, at, record FROM records WHERE shard = ? AND record IS NOT NULL").all(shard)) {
        const record = JSON.parse(row.record);
        if (!holds(record)) continue;
        const key = pathKey(record.relativePath);
        if (!at.has(key)) at.set(key, []);
        at.get(key).push({ id: row.id, record, at: row.at });
      }
      for (const [key, two] of at) {
        if (two.length < 2 || !two.some(({ id }) => rows.has(id))) continue;
        const [stays, ...others] = two.map((each) => ({ ...each, kept: kept(each.id) })).sort((a, b) => b.kept - a.kept || b.at - a.at);
        for (const each of others) write(each.id, shard, { ...each.record, state: each.kept ? "pending" : "missing", missingSince: new Date(now()).toISOString() }, now());
        say(`${key}: two records were present there (${two.map(({ id }) => id).join(", ")}); ${stays.id} keeps the path, the other is kept as ${others.map((each) => (each.kept ? "pending" : "missing")).join(", ")}`);
      }
    }
    // Read back, all of it, and compared with what the files say.
    let same = 0;
    const read = db.prepare("SELECT n, id, shard, record FROM records WHERE seq = ? AND n > ? ORDER BY n LIMIT ?");
    for (let last = 0; ;) {
      const back = read.all(seq, last, ROWS);
      if (!back.length) break;
      last = back.at(-1).n;
      touch();
      for (const { id, shard, record } of back) if (written.get(id)?.[0] === shard && written.get(id)[1] === record) same++;
    }
    if (same !== written.size) throw storeError("UNMOVED", [data]);
    for (const { shard, files, sha256, size, at } of sources) if (known && files) setFact(db, `moved:${shard}`, JSON.stringify({ sha256, size, at, records: Object.keys(files).length, moved: new Date(now()).toISOString() }));
    if (known) setFact(db, "unfinished", JSON.stringify([...new Set([...JSON.parse(factOf(db, "unfinished") ?? "[]"), ...sources.map(({ shard }) => shard)])]));
    if (counts.lost.length) setFact(db, "lost", JSON.stringify([...new Set([...JSON.parse(factOf(db, "lost") ?? "[]"), ...counts.lost])]));
    setFact(db, "seq", seq);
    counts.records = written.size;
    if (passed) say(`${passed} entries of files.json that name no file were not taken in (they stay in the renamed file)`);
    if (twice) say(`${twice} records were in two folders' files.json (a move cut short): each kept where its file is`);
    step("written");
    return true;
  });
  return counts;
}

// The folder that stands where a files.json was, its note in it.
export function bar(file) {
  try {
    fs.mkdirSync(file, { recursive: true });
  } catch (error) {
    if (error.code !== "EEXIST" || !stat(file)?.isDirectory()) throw error;
  }
  if (!stat(path.join(file, NOTE_FILE))) fs.writeFileSync(path.join(file, NOTE_FILE), NOTE);
}
/** That folder made for shard `shard` where nothing is (a folder added since the move): an older Gallery finds no place to begin a registry of its own. */
export function barShard(data, shard) {
  if (!stat(oldFile(data, shard))) bar(oldFile(data, shard));
}

// The old files of `shards` renamed and the folder made in their place, the loose files' first. Returns the shards that could not be.
function putAway(data, shards, { say, step }) {
  const left = [];
  for (const shard of [...shards].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : 0))) {
    const file = oldFile(data, shard);
    try {
      const prev = isFile(`${file}.prev`);
      if (isFile(file) || prev) {
        let name = `${file}${BEFORE}`;
        for (let n = 2; stat(name) || (prev && stat(`${name}.prev`)); n++) name = `${file}${BEFORE}-${n}`;
        if (prev) rename(`${file}.prev`, `${name}.prev`);
        step(`prev:${shard}`);
        if (isFile(file)) rename(file, name);
        step(`put:${shard}`);
      }
      bar(file);
      step(`bar:${shard}`);
    } catch (error) {
      left.push(shard);
      say(`${file} could not be put away (${error.message}): its records are in files.db already, the next start tries again`);
    }
  }
  return left;
}

// Steps 1 to 5 above, of the files that are there now.
function moveIn(db, data, { say, step, now, wait }) {
  const files = oldFiles(data);
  const unfinished = JSON.parse(factOf(db, "unfinished") ?? "[]");
  const shards = [...new Set([...files.map(({ shard }) => shard), ...unfinished])];
  if (shards.length) {
    const locks = [];
    try {
      for (const shard of shards) locks.push(holdLock(oldFile(data, shard)));
      const touch = () => locks.forEach((lock) => lock.touch());
      step("locked");
      const sources = files.map((each) => {
        touch();
        return readOld(each);
      });
      step("read");
      if (sources.length) {
        const done = bring(db, sources, { data, now, wait, say, step, touch });
        step("committed");
        for (const { file, from } of sources) if (from && from !== file && isFile(file)) say(`${file} does not read: its previous version (files.json.prev) was taken in`);
        if (done.records || done.kept) say(`${done.records} records moved from ${sources.length} files.json into ${storeFile(data)}${done.kept ? ` (${done.kept} it already had are as it has them)` : ""}`);
        if (done.lost.length) say(`${done.lost.map((shard) => oldFile(data, shard)).join(", ")}: neither it nor its previous version reads: its records are made again of the files' origin.json`);
      }
      const left = putAway(data, shards, { say, step });
      transaction(db, wait, () => {
        setFact(db, "unfinished", left.length ? JSON.stringify(left) : null);
        return true;
      });
    } finally {
      for (const lock of locks) lock.release();
    }
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  }
  // Not a folder's data of before 0.5.0 under its old id, which waits for its own move (./state-migration.mjs).
  for (const { shard } of places(data)) if (!/^fp-[0-9a-f]{6}$/.test(shard)) barShard(data, shard);
}

// ---------- a database made, or made again ----------

const newest = (data, pattern) => names(data).filter((name) => pattern.test(name)).sort().reverse().map((name) => path.join(data, name));
const backups = (data) => newest(data, BACKUP);

// The database set aside under a name of its own, its -wal with it.
function setAside(data, now, say) {
  const file = storeFile(data);
  const aside = `${file}.unread-${now()}`;
  try {
    rename(file, aside);
    for (const each of BESIDE) if (stat(`${file}${each}`)) rename(`${file}${each}`, `${aside}${each}`);
  } catch (error) {
    throw storeError("BROKEN", [data], error);
  }
  say(`${file} is broken: set aside as ${path.basename(aside)}`);
}

// Every row of database `aside` that still reads and is newer than what `db` has of it, put over it. Its table is walked by the
// rows' numbers, a hundred at a time and one by one where a page does not read, so that a broken page costs its own rows alone.
function salvage(db, aside) {
  const { DatabaseSync } = sqlite();
  let broken = null;
  let count = 0;
  try {
    broken = new DatabaseSync(aside, { readOnly: true });
    const read = broken.prepare("SELECT id, shard, seq, by, at, record FROM records WHERE n > ? AND n <= ?");
    const rows = (from, to) => {
      try {
        return read.all(from, to);
      } catch {
        return null;
      }
    };
    let top = null;
    try {
      top = broken.prepare("SELECT max(n) AS top FROM records").get().top;
    } catch {}
    let highest = 0;
    transaction(db, 0, () => {
      const { put } = rowsOf(db);
      const mine = db.prepare("SELECT seq FROM records WHERE id = ?");
      for (let from = 0, empty = 0; top === null ? empty < 50 : from < top; from += 100) {
        const found = rows(from, from + 100) ?? Array.from({ length: 100 }, (_, at) => rows(from + at, from + at + 1) ?? []).flat();
        empty = found.length ? 0 : empty + 1;
        for (const { id, shard, seq, by, at, record } of found) {
          if (!isFileId(id) || typeof shard !== "string" || ![seq, by, at].every(Number.isSafeInteger)) continue;
          if ((mine.get(id)?.seq ?? -1) >= seq) continue;
          try {
            if (record !== null && typeof JSON.parse(record).relativePath !== "string") continue;
          } catch {
            continue;
          }
          put(id, shard, seq, by, at, record);
          highest = Math.max(highest, seq);
          count++;
        }
      }
      try {
        for (const { name, value } of broken.prepare("SELECT name, value FROM facts").all()) if (!["seq", "backup"].includes(name) && typeof value === "string") setFact(db, name, value);
      } catch {}
      setFact(db, "seq", Math.max(highest, seqOf(db)));
      return true;
    });
  } catch {} // nothing of it opens
  try {
    broken?.close();
  } catch {}
  return count;
}

// A database where there is none that opens: a new one, or, where there was one, all that can be had of it (above). Built beside and
// renamed into its place whole: cut short, the next start builds it again.
function make(data, { say, now, step, settings }) {
  const file = storeFile(data);
  const making = `${file}.making`;
  for (const each of ["", ...BESIDE]) drop(`${making}${each}`);
  const [aside] = newest(data, ASIDE);
  const renamed = places(data).flatMap(({ shard, file: old }) => names(path.dirname(old)).filter((name) => name.startsWith(`${path.basename(old)}${BEFORE}`) && !name.endsWith(".prev")).map((name) => ({ shard, file: path.join(path.dirname(old), name) })));
  let db = null;
  for (const backup of backups(data)) {
    try {
      fs.copyFileSync(backup, making);
      db = connect(making, settings);
      if (db.prepare("PRAGMA quick_check(1)").get().quick_check !== "ok") throw new Error("it does not pass the check");
      say(`made again of ${path.basename(backup)}`);
      break;
    } catch (error) {
      db?.close();
      db = null;
      drop(making);
      say(`${path.basename(backup)} was not used: ${error.message.split("\n")[0]}`);
    }
  }
  const backed = db !== null;
  db ??= create(making, settings);
  const earlier = backed || Boolean(aside) || renamed.length > 0 || stat(oldFile(data, ""))?.isDirectory();
  if (aside) say(`${salvage(db, aside)} records read out of ${path.basename(aside)}`);
  if (!backed && renamed.length) say(`${bring(db, renamed.map(readOld), { data, now, known: false, say }).records} records taken from the renamed files.json`);
  if (earlier) {
    transaction(db, 0, () => {
      setFact(db, "lost", JSON.stringify(places(data).map(({ shard }) => shard)));
      return true;
    });
    say(`${db.prepare("SELECT count(*) AS n FROM records WHERE record IS NOT NULL").get().n} records in all, to be held against what the files' origin.json say`);
  }
  db.close();
  step("made");
  // A -wal of a database that is gone would be read as this one's.
  for (const each of BESIDE) if (stat(`${file}${each}`)) rename(`${file}${each}`, `${file}.unread-${now()}${each}`);
  rename(making, file);
  step("placed");
}

// The database opened with a WAL, or, on a disk that has none (a share that maps no memory between processes), with an ordinary journal.
// Said in the database (the fact `plain`), so that no later start tries a WAL there under another process that reads it.
function plain(file, settings) {
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA locking_mode = EXCLUSIVE"); // a WAL read with no shared memory, by this process alone, to leave it
    db.prepare("PRAGMA journal_mode = DELETE").get();
    db.exec("PRAGMA locking_mode = NORMAL");
    setFact(db, "plain", 1);
  } finally {
    db.close();
  }
  return connect(file, settings);
}
function withWal(file, settings) {
  let db = null;
  try {
    db = connect(file, settings);
    if (factOf(db, "plain") === null && db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal") {
      db.prepare("PRAGMA journal_mode = WAL").get();
      seqOf(db);
    }
    return db;
  } catch (error) {
    db?.close();
    if (!cannotOpen(error)) throw error;
    return plain(file, settings);
  }
}

/**
 * Data folder `data` made ready (above): its files.db there, whole, and every files.json moved in. `broken`: the inode of a database
 * found broken as it was read (one that opens and has a bad page: only its reader knows). Returns what is to be said in the log.
 * Throws the store's errors (./registry-db.mjs storeError). `step(name)`: called between the steps, the tests'.
 */
export function prepare({ data, broken = null, now = Date.now, wait = 30_000, settings = {}, step = () => {} }) {
  const file = storeFile(data);
  const lines = [];
  const say = (line) => lines.push(line);
  if (!canWrite(data)) throw storeError("READONLY", [data]);
  const lock = holdLock(file);
  let db = null;
  try {
    const { there, files } = survey(data);
    if (files.length && fromSource(data, settings)) throw storeError("SOURCE");
    const older = files.length ? olderRunning(data) : null;
    if (older) throw storeError("OLDER", [older]);
    if (there) {
      try {
        if (broken !== null && broken === inodeOf(file)) throw Object.assign(new Error("broken"), { code: "ERR_SQLITE_ERROR", errcode: 11 });
        db = withWal(file, settings);
      } catch (error) {
        if (!isBroken(error)) throw error;
        setAside(data, now, say);
      }
      step("aside");
    }
    if (!db) {
      make(data, { say, now, step, settings });
      db = withWal(file, settings);
    }
    lock.touch();
    moveIn(db, data, { say, step, now, wait });
    step("finished");
    return lines;
  } finally {
    db?.close();
    lock.release();
  }
}

// ---------- the backup ----------

/**
 * The day's backup of `data`'s database, where there is none of today and something was written since the last:
 * { made (its path) } or { kept (why none was made) }. Rows removed longer ago than GONE_KEPT are pruned first.
 */
export function backUp({ data, now = Date.now, wait = 30_000 }) {
  const file = storeFile(data);
  const date = new Date(now());
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const target = `${file}.backup-${day}`;
  if (stat(target)) return { kept: "today" };
  const lock = holdLock(file);
  const making = `${file}.backup.making`;
  try {
    if (stat(target)) return { kept: "today" };
    for (const each of ["", ...BESIDE]) drop(`${making}${each}`);
    const db = connect(file);
    try {
      const seq = seqOf(db);
      if (backups(data).length && factOf(db, "backup") === String(seq)) return { kept: "unchanged" };
      const gone = db.prepare("SELECT max(seq) AS seq FROM records WHERE record IS NULL AND at < ?").get(now() - GONE_KEPT).seq;
      transaction(db, wait, () => {
        if (gone !== null) {
          db.prepare("DELETE FROM records WHERE record IS NULL AND at < ?").run(now() - GONE_KEPT);
          setFact(db, "pruned", Math.max(gone, Number(factOf(db, "pruned"))));
        }
        setFact(db, "backup", seq);
        return true;
      });
      lock.touch();
      db.exec(`VACUUM INTO '${making.replaceAll("'", "''")}'`);
    } finally {
      db.close();
    }
    const handle = fs.openSync(making, "r+");
    try {
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    rename(making, target);
    for (const old of backups(data).slice(BACKUPS_KEPT)) drop(old);
    return { made: target };
  } finally {
    drop(making);
    lock.release();
  }
}

import path from "node:path";
import { inLanguage, said, t } from "../shared/i18n/index.mjs";
import { sqlite } from "./sqlite.mjs";

// The database the files' records are kept in (<data>/files.db), its shape and what every hand on it shares: one connection opened,
// the rows of one change written, what an error of it means and how it is said. ./registry-store.mjs is what the FileRegistry uses
// (what is promised is said there), ./registry-prepare.mjs what is done before it opens.
//
//   records   n       the row's own number, in the order the rows came (a shard is read in slices by it)
//             id      the file id: one row each, whatever its shard, so that no record can be in two places
//             shard   the folder id it is in, "" a file opened by itself
//             seq     the number of the write that last changed it (all the rows of one write the same)
//             by      which opening of the store wrote it (a random number each), so that one tells the others' rows from its own
//             at      when it was written (ms): what a files.json that comes back later is judged against
//             record  the record as JSON, every field as it was given; NULL: removed (kept so that the others learn of it, pruned
//                     after GONE_KEPT)
//   facts     name, value: seq (the last write's number), pruned (the greatest number a removed row was pruned at), moved:<shard>,
//             unfinished, lost, backup, plain (./registry-prepare.mjs), and what the registry keeps by a name of its own
// Its version is PRAGMA user_version (STORE_VERSION).

export const STORE_FILE = "files.db";
/** The version of the database's shape. A greater one is a newer Gallery's: refused, never written. */
export const STORE_VERSION = 1;
/** How long a removed record's row stays (ms), so that every process open meanwhile learns of it. */
export const GONE_KEPT = 30 * 24 * 60 * 60 * 1000;
/** How long a read waits for a database held whole (ms): the moment of a commit where there is no WAL, of the last one closing. */
const READ_WAIT = 5000;

const SCHEMA = `
CREATE TABLE records (n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, shard TEXT NOT NULL, seq INTEGER NOT NULL, by INTEGER NOT NULL, at INTEGER NOT NULL, record TEXT);
CREATE INDEX records_shard ON records(shard);
CREATE INDEX records_seq ON records(seq, by);
CREATE TABLE facts (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
INSERT INTO facts VALUES ('seq', '0'), ('pruned', '0');
PRAGMA user_version = ${STORE_VERSION};`;

export const storeFile = (data) => path.join(data, STORE_FILE);

// ---------- what goes wrong ----------

// Each error by its code: the words the interface looks up (said), of the values given. A command prints both languages.
const WORDS = {
  NEWER: () => said("这些数据是更新版本的 Gallery 写的，这个版本读不了。请先把 Gallery 升级到最新版本。"),
  OLDER: (version) => said("正在运行的 Gallery 是旧版本（{0}），还在用这些数据，所以没有保存。请先升级或退出它，再试一次。", version),
  SOURCE: () => said("从源码运行的 Gallery 不会搬动装好的 Gallery 的数据，所以没有保存。请把 GALLERY_DATA_DIR 指到别的文件夹；确定要搬，就设 GALLERY_MOVE_RECORDS=1。"),
  BUSY: () => said("另一个 Gallery 正在写入数据，等了很久还没有写完。请稍后再试。"),
  FULL: (data) => said("磁盘满了，Gallery 的数据没有保存。请腾出一些空间再试：{0}", data),
  READONLY: (data) => said("Gallery 的数据文件夹不能写入，所以没有保存：{0}", data),
  BROKEN: (data) => said("Gallery 的数据文件坏了，又正被另一个 Gallery 占用，没法修复。请退出所有 Gallery 再打开：{0}", data),
  UNMOVED: (data) => said("旧版本的数据搬过来以后对不上，所以没有搬，旧的数据还在原处。请重新打开 Gallery 再试：{0}", data),
  DISK: (data, why) => said("Gallery 的数据读写出错（{1}）。请检查这个文件夹所在的磁盘：{0}", data, why),
};
/** The name of each of these errors: its message is for a person to read (a command prints it alone, never as a stack: src/cli/gallery.mjs). */
export const STORE_ERROR = "GalleryDataError";
/** The error said by `code` (one of WORDS), of `values`: { name, code, message (both languages), text, values (said()'s) }. */
export function storeError(code, values = [], cause = undefined) {
  const words = WORDS[code](...values);
  const english = inLanguage("en", () => t(words.text, ...words.values));
  return Object.assign(new Error(`${words.message}\n${english}`, cause ? { cause } : undefined), { name: STORE_ERROR, code, text: words.text, values: words.values });
}

const primary = (error) => (error?.code === "ERR_SQLITE_ERROR" && Number.isInteger(error.errcode) ? error.errcode & 0xff : null);
/** Whether `error` says the database itself is no good: not one, malformed, its tables not there. */
export const isBroken = (error) => [11, 26].includes(primary(error)) || (primary(error) === 1 && /no such (table|column)/.test(error.message));
/** Whether `error` says another process holds the database. */
export const isBusy = (error) => [5, 6].includes(primary(error));
/** Whether `error` may be a disk where the database cannot be opened as it is: no WAL there, or a folder that takes no file. */
export const cannotOpen = (error) => [10, 14, 15].includes(primary(error)) || cannotWrite(error);
/** Whether `error` says the folder or the file may not be written. */
export const cannotWrite = (error) => [3, 8].includes(primary(error)) || ["EACCES", "EPERM", "EROFS"].includes(error?.code) || error?.code === "READONLY";
/** `error` as the store says it: one of its own as it is, else by what SQLite or the disk answered. */
export function asStoreError(error, data) {
  if (Object.hasOwn(WORDS, error?.code ?? "")) return error;
  if (isBusy(error) || error?.code === "ELOCKED") return storeError("BUSY", [], error);
  if (primary(error) === 13 || error?.code === "ENOSPC") return storeError("FULL", [data], error);
  if (cannotWrite(error)) return storeError("READONLY", [data], error);
  if (primary(error) !== null) return storeError("DISK", [data, error.message], error);
  return error;
}

// ---------- one connection ----------

/** Fact `name` of `db`, or null. */
export const factOf = (db, name) => db.prepare("SELECT value FROM facts WHERE name = ?").get(name)?.value ?? null;
export const setFact = (db, name, value) => (value === null ? db.prepare("DELETE FROM facts WHERE name = ?").run(name) : db.prepare("INSERT INTO facts VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value").run(name, String(value)));
/** The number of the last write. */
export const seqOf = (db) => Number(factOf(db, "seq"));

/** What each connection is set to. `cache`: its pages in memory (KB); `checkpoint`: the WAL's pages past which a commit carries them over itself (0: never, a worker does). */
function settle(db, { cache = 8000, checkpoint = 1000, most = null } = {}) {
  db.exec(`PRAGMA busy_timeout = ${READ_WAIT}; PRAGMA synchronous = FULL; PRAGMA cache_size = -${cache}; PRAGMA wal_autocheckpoint = ${checkpoint}`);
  if (most !== null) db.exec(`PRAGMA max_page_count = ${most}`); // (the tests': a disk that is full)
}

/** Database `file`, there already, opened: refused where it is a newer Gallery's; throws what SQLite says of one that is no good. */
export function connect(file, { readOnly = false, ...settings } = {}) {
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(file, readOnly ? { readOnly: true } : {});
  try {
    db.exec(`PRAGMA busy_timeout = ${READ_WAIT}`);
    if (db.prepare("PRAGMA user_version").get().user_version > STORE_VERSION) throw storeError("NEWER");
    settle(db, settings);
    seqOf(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** A new database of no records at `file` (":memory:": one kept nowhere). */
export function create(file, settings = {}) {
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(file);
  try {
    settle(db, settings);
    db.exec(`BEGIN IMMEDIATE; ${SCHEMA} COMMIT`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** `run()` in one transaction of `db`, the right to write waited for `wait` ms; nothing written when it throws or answers `false`. */
export function transaction(db, wait, run) {
  db.exec(`PRAGMA busy_timeout = ${Math.round(wait)}`);
  try {
    db.exec("BEGIN IMMEDIATE");
  } finally {
    db.exec(`PRAGMA busy_timeout = ${READ_WAIT}`);
  }
  let answer;
  try {
    answer = run();
    db.exec(answer === false ? "ROLLBACK" : "COMMIT");
    return answer;
  } catch (error) {
    try {
      db.exec("ROLLBACK"); // (a full disk's has rolled back already)
    } catch {}
    throw error;
  }
}

/** What puts a row in (or in its place, its number kept), and what takes one out: { put(id, shard, seq, by, at, text), remove(id, seq, by, at) }. */
export function rowsOf(db) {
  const put = db.prepare("INSERT INTO records (id, shard, seq, by, at, record) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET shard = excluded.shard, seq = excluded.seq, by = excluded.by, at = excluded.at, record = excluded.record");
  const remove = db.prepare("UPDATE records SET record = NULL, seq = ?, by = ?, at = ? WHERE id = ? AND record IS NOT NULL");
  return {
    put: (id, shard, seq, by, at, text) => put.run(id, shard, seq, by, at, text),
    remove: (id, seq, by, at) => remove.run(seq, by, at, id),
  };
}

/**
 * One change written: `rows` ([id, shard, JSON]; [id, null, null] takes the record out), `facts` ({ name: value, null none }),
 * `mended` (shards no longer among the lost), by store `by`, which knows the others' rows up to number `seen`. Nothing is
 * written, { written: false }, where another store has since changed one of these records or another of these shards (or may have:
 * a removed row pruned past `seen`): what is written was worked out without it. Else { written: true, seq, clear }: `clear`, nobody else wrote anything since `seen`.
 */
export function writeChange(db, { rows, facts = {}, mended = [], seen, by, at, wait }) {
  let result = null;
  transaction(db, wait, () => {
    if (Number(factOf(db, "pruned")) > seen) {
      result = { written: false };
      return false;
    }
    const others = db.prepare("SELECT id, shard FROM records WHERE seq > ? AND by <> ?").all(seen, by);
    if (others.length) {
      const ids = new Set(rows.map(([id]) => id));
      const shards = new Set(rows.map(([, shard]) => shard));
      const taken = rows.some(([, shard]) => shard === null) ? db.prepare("SELECT shard FROM records WHERE id = ?") : null;
      for (const [id, shard] of rows) if (shard === null) shards.add(taken.get(id)?.shard);
      if (others.some((other) => ids.has(other.id) || shards.has(other.shard))) {
        result = { written: false };
        return false;
      }
    }
    const seq = seqOf(db) + 1;
    const { put, remove } = rowsOf(db);
    for (const [id, shard, text] of rows) {
      if (shard === null) remove(id, seq, by, at);
      else put(id, shard, seq, by, at, text);
    }
    for (const [name, value] of Object.entries(facts)) setFact(db, name, value);
    if (mended.length) {
      const left = JSON.parse(factOf(db, "lost") ?? "[]").filter((shard) => !mended.includes(shard));
      setFact(db, "lost", left.length ? JSON.stringify(left) : null);
    }
    setFact(db, "seq", seq);
    result = { written: true, seq, clear: others.length === 0 };
    return true;
  });
  return result;
}

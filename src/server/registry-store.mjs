import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { asStoreError, cannotOpen, cannotWrite, connect, create, factOf, isBroken, rowsOf, seqOf, setFact, storeFile, writeChange } from "./registry-db.mjs";
import { backUp, barShard, bring, canWrite, inodeOf, newStore, oldSources, prepare, survey } from "./registry-prepare.mjs";

// The registry's store: where the FileRegistry (./file-registry.mjs) keeps its records, since 0.5.4 one database for the whole data
// folder, <data>/files.db (docs/folders.md "The registry's store"; its tables: ./registry-db.mjs; how it is made, moved in from the
// files.json of before and made again when broken: ./registry-prepare.mjs). It keeps, and nothing else: who is who, what a record
// means and every look-up stay the registry's, whose memory holds all the records it has read.
//
// What it promises:
//  - **A record is kept as it was given**: its JSON, with fields this Gallery does not know. One row a file id, so that a record is in
//    one shard at any moment; a move across folders is one write.
//  - **A write is whole or not at all**, over any number of shards, and on the disk when it is answered (WAL, synchronous=FULL; an
//    ordinary journal on a disk that has no WAL: `mode`).
//  - **Never over what it has not seen.** Another process may write the same data folder (a command beside the server). `changes()`
//    gives what the others wrote since it last answered; a write that touches a record or a shard the others changed since is not
//    made and answers { written: false }: take changes() in, work the change out again, write again.
//  - **The server is not held.** Opened by openRegistryStore, what takes long (a change of more than SMALL records, the move of the old
//    files, the database made again, carrying the WAL over, the backup) runs in a worker, and a shard is read in slices of
//    SLICE_MS; another process's write in the way is waited for there too. Opened by openRegistryStoreSync (a command) all of it runs at
//    once on the caller's thread. Both read at once by read(), get(), changes(), as the registry's synchronous callers need.
//  - **A database of a newer Gallery is refused** (NEWER) before anything of it is read, never written, never set aside.
//  - **A broken one loses what cannot be read, and that alone**: set aside, made again of its rows that read, the newest backup and the
//    renamed files.json; `lost(shard)` then asks the registry to hold them against the files' origin.json. Found while it is
//    open, the same is done at once; the next changes() says { whole: true, older: true }.
//  - **Reading always works where it did before**: a data folder that may not be written (an Agent's sandbox), or that an older
//    Gallery's server is using, is read as it is, nothing moved or made (`only` says why), and a write is refused with that reason.
//  - **Each refusal is an error of words a person understands**, in Chinese and English, with a `code` (./registry-db.mjs WORDS: NEWER,
//    OLDER, BUSY after `wait` ms, FULL, READONLY, BROKEN, UNMOVED, DISK) and said()'s text and values for the interface.
//
// A shard is named as the registry names it: the folder id, or "" for the files opened by themselves.
//
// What it costs, in ms, in a database of 117,400 records (65 MB; Node 24, a laptop with an NVMe disk, 2026-12-23;
// tests/probes/registry-store-scale.mjs; in brackets the longest the server's event loop was held):
//   of so many records                          1          3,000        117,400
//   read()                                      0.2        6.4          333
//   readSlices()                                0.1        5.4 (5.4)    358 (20)
//   write(), a server's                         8.1 (8.1)  96 (5)       1,349 (22)     3,000 here and there: 300 (12)
//   writeNow() and write(), a command's         2.8        29           1,675
//   changes(), so many by others                0.2        7.2          444            none: 0.003
//   a files.json of before, one change          5.2        8.0          239
// get() 0.02; open 1 to 2 where nothing is to be done, and the move of 117,400 records 2,166 (a server's 2,294, held 15); shards()
// 0.3; backup() 311, in the worker; close() 4 to 13.

/** The most records a change writes on the caller's own thread; more go to the worker. */
export const SMALL = 100;
/** How long a slice of a shard's reading holds the thread before the event loop has its turn (ms), and the rows read between two looks at the clock. */
const SLICE_MS = 8;
const SLICE_ROWS = 250;
/** How long another process's write is waited for (ms), and on the server's thread before the worker waits instead. */
const WAIT = 30_000;
const WAIT_HERE = 20;
/** The WAL's pages, about, after which the worker is asked to carry them over. */
const CARRY = 1000;
/** A worker with nothing to do for this long is ended (ms). */
const IDLE = 10_000;

const turn = () => new Promise((resolve) => setImmediate(resolve));

// The stores open in this process, closed as it ends (a command never closes its own): before anything else that waits for the end, which
// may take the data folder away (a trial's, a test's: Windows deletes no open file).
const opened = new Set();
const closeAll = () => {
  for (const store of opened) {
    try {
      void store.close();
    } catch {}
  }
};

// The worker of one store: { ask(job, options, rows) }, one job after another, started when the first comes, ended when idle.
function createHelper() {
  let worker = null;
  let idle = null;
  let serial = 0;
  let last = Promise.resolve();
  const waiting = new Map(); // job id -> { resolve, reject }
  const end = () => {
    clearTimeout(idle);
    const ending = worker;
    worker = null;
    return ending?.terminate();
  };
  function start() {
    const execArgv = process.execArgv.filter((flag) => !/^--(input-type|eval|print|test|max-old-space-size|max-semi-space-size|max-young-generation-size|stack-size|title|expose-gc)(=|$)/.test(flag));
    const make = (flags) => new Worker(new URL("./registry-store-worker.mjs", import.meta.url), { execArgv: flags });
    let made;
    try {
      made = make(execArgv);
    } catch (error) {
      if (error?.code !== "ERR_WORKER_INVALID_EXEC_ARGV") throw Object.assign(new Error(`no worker for the registry's store: ${error.message}`), { code: "WORKER" });
      made = make([]);
    }
    worker = made;
    made.on("message", ({ id, answer, error }) => {
      const job = waiting.get(id);
      waiting.delete(id);
      if (error) job?.reject(Object.assign(new Error(error.message), JSON.parse(JSON.stringify(error))));
      else job?.resolve(answer);
    });
    const died = (why) => {
      if (worker === made) worker = null;
      for (const job of waiting.values()) job.reject(Object.assign(new Error(`the store's worker ended: ${why}`), { code: "WORKER" }));
      waiting.clear();
    };
    made.on("error", (error) => died(error?.message ?? "error"));
    made.on("exit", (code) => {
      if (worker === made || waiting.size) died(`exit ${code}`);
    });
  }
  async function run(job, options, rows) {
    clearTimeout(idle);
    if (!worker) start();
    const mine = worker;
    mine.ref();
    const id = ++serial;
    try {
      for (let at = 0, since = performance.now(); at < rows.length; at += SLICE_ROWS) {
        mine.postMessage({ id, job: "rows", rows: rows.slice(at, at + SLICE_ROWS).map(([fileId, shard, record]) => [fileId, shard, record === null ? null : JSON.stringify(record)]) });
        if (performance.now() - since > SLICE_MS) {
          await turn();
          since = performance.now();
        }
      }
      if (worker !== mine) throw Object.assign(new Error("the store's worker ended"), { code: "WORKER" });
      return await new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        mine.postMessage({ id, job, options });
      });
    } finally {
      mine.unref();
      idle = setTimeout(end, IDLE);
      idle.unref?.();
    }
  }
  return {
    ask(job, options, rows = []) {
      const asked = last.then(() => run(job, options, rows));
      last = asked.catch(() => {});
      return asked;
    },
    end,
  };
}

// The database of `data` opened, whatever has to be done first asked for (yielded: prepare()'s `broken`) and done by the caller, at
// once or in its worker: so that both ways of opening are one.
function* arriving(data, settings) {
  const file = storeFile(data);
  if (survey(data).work) yield null;
  for (let tries = 0; ; tries++) {
    let db = null;
    try {
      db = connect(file, settings);
      if (tries > 0 || factOf(db, "unfinished") === null) return db;
      db.close();
      yield null;
    } catch (error) {
      if (tries > 1 || !(isBroken(error) || cannotOpen(error)) || cannotWrite(error)) throw error;
      yield null;
    }
  }
}

// The records read where nothing may be written: { db, only (why), drop() }. The database itself (openRead); where files.json are there
// that were not moved, they and what the database has, in memory.
function reading(data, only, settings) {
  const { there, files } = survey(data);
  const own = there ? openRead(data, settings) : null;
  if (own && !files.length) return { ...own, only };
  const db = create(":memory:");
  if (own) {
    const { put } = rowsOf(db);
    for (const { id, shard, seq, by, at, record } of own.db.prepare("SELECT id, shard, seq, by, at, record FROM records").all()) put(id, shard, seq, by, at, record);
    for (const { name, value } of own.db.prepare("SELECT name, value FROM facts").all()) setFact(db, name, value);
    own.db.close();
    own.drop();
  }
  bring(db, oldSources(data), { data, known: Boolean(own) });
  return { db, only, drop() {} };
}
// The database opened for reading alone, or a copy of it where it does not open without a file made beside it.
function openRead(data, settings) {
  const file = storeFile(data);
  try {
    return { db: connect(file, { ...settings, readOnly: true }), drop() {} };
  } catch (error) {
    if (!cannotOpen(error)) throw error;
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-files-"));
  const drop = () => {
    try {
      fs.rmSync(folder, { recursive: true, force: true });
    } catch {}
  };
  try {
    const copy = path.join(folder, path.basename(file));
    fs.copyFileSync(file, copy);
    fs.chmodSync(copy, 0o600);
    if (fs.existsSync(`${file}-wal`)) fs.copyFileSync(`${file}-wal`, `${copy}-wal`);
    process.once("exit", drop);
    return { db: connect(copy, settings), drop };
  } catch (error) {
    drop();
    throw error;
  }
}

function refusedWhy(error, data) {
  if (error.code === "OLDER") return "older";
  if (error.code === "SOURCE") return "source";
  return cannotWrite(error) || (cannotOpen(error) && !canWrite(data)) ? "folder" : null;
}

/**
 * The store of data folder `data` (above), whatever it takes done first on this thread: a command's. `logger`: { warn } (what was moved,
 * set aside, made again); `wait`: how long another process's write is waited for (ms). `now`, `settings` ({ most: pages, a full
 * disk }), `step`: the tests'.
 */
export function openRegistryStoreSync({ data = dataDirectory(), logger = console, now = Date.now, wait = WAIT, settings = {}, step } = {}) {
  const tell = (lines) => lines.forEach((line) => logger.warn?.(`[gallery] ${line}`));
  const opens = arriving(data, settings);
  try {
    let next = opens.next();
    while (!next.done) {
      tell(prepare({ data, broken: next.value, now, wait, settings, ...(step ? { step } : {}) }));
      next = opens.next();
    }
    return createStore({ db: next.value, data, logger, now, wait, settings });
  } catch (error) {
    const only = refusedWhy(error, data);
    if (!only) throw asStoreError(error, data);
    return createStore({ ...reading(data, only, settings), data, logger, now, wait, settings, refusal: asStoreError(error, data) });
  }
}

/** The same, for a server: resolves once it is open, what takes long done in a worker, then and later (above). */
export async function openRegistryStore({ data = dataDirectory(), logger = console, now = Date.now, wait = WAIT, settings = {} } = {}) {
  const own = { ...settings, checkpoint: 0 };
  const helper = createHelper();
  const opens = arriving(data, own);
  try {
    let next = opens.next();
    while (!next.done) {
      const options = { data, broken: next.value, wait, settings };
      const lines = await helper.ask("prepare", options).catch((error) => {
        if (error.code !== "WORKER") throw error;
        logger.warn?.(`[gallery] ${error.message}: done here instead`);
        return prepare({ ...options, now });
      });
      lines.forEach((line) => logger.warn?.(`[gallery] ${line}`));
      next = opens.next();
    }
    return createStore({ db: next.value, data, logger, now, wait, settings: own, helper });
  } catch (error) {
    const only = refusedWhy(error, data);
    await helper.end();
    if (!only) throw asStoreError(error, data);
    return createStore({ ...reading(data, only, settings), data, logger, now, wait, settings, refusal: asStoreError(error, data) });
  }
}

function createStore({ db, data, logger, now, wait, settings, helper = null, only = null, refusal = null, drop = () => {} }) {
  const file = storeFile(data);
  const by = newStore();
  const barred = new Set(); // shards whose place of before is known to be taken (barShard)
  let inode = only ? null : inodeOf(file);
  let seen = seqOf(db); // the others' rows up to this number are known here
  let looked = db.prepare("PRAGMA data_version").get().data_version;
  let whole = null; // null, or { older }: said by the next changes()
  let owed = 0; // the WAL's pages written since it was last carried over, about
  let away = 0; // writes on their way in the worker
  let closed = null;
  let asks = {};
  // Each statement prepared once a connection.
  const ask = (sql) => (asks[sql] ??= db.prepare(sql));

  // Another database than the one known here so far (made again): everything is to be read again, and what is held here may be newer.
  const reopen = () => {
    asks = {};
    db?.close();
    db = null;
    db = connect(file, settings);
    inode = inodeOf(file);
    looked = -1;
    whole = { older: true };
  };
  // The database made again of what can be had (./registry-prepare.mjs), on this thread: it is rare, and nothing can be answered without it.
  const mend = () => {
    asks = {};
    db?.close();
    db = null; // (where another process keeps the broken one open it cannot be set aside: BROKEN, tried again by the next call)
    prepare({ data, broken: inode, now, wait, settings }).forEach((line) => logger.warn?.(`[gallery] ${line}`));
    reopen();
  };
  // `run()` on a database that is this store's still, made again once when it is found broken.
  const sound = (run) => {
    if (closed) throw new Error("the registry's store is closed");
    try {
      // Another process set it aside and made it again meanwhile (nowhere on Windows, which renames no open file).
      if (!db || (!only && process.platform !== "win32" && inodeOf(file) !== inode)) reopen();
      return run();
    } catch (error) {
      if (only || !isBroken(error)) throw asStoreError(error, data);
      try {
        mend();
        return run();
      } catch (again) {
        throw asStoreError(again, data);
      }
    }
  };

  // Record `text` of `id`, or null for one that does not parse (said; a row of its own, the rest are read).
  const parsed = (id, text) => {
    try {
      return JSON.parse(text);
    } catch {
      logger.warn?.(`[gallery] the record of ${id} in ${file} does not read: passed by`);
      return null;
    }
  };

  // Shard `shard`'s records as a Map (id -> record), SLICE_ROWS at a time; what was written meanwhile laid over at the end, so that it is
  // the shard at one moment however long it took.
  function* slices(shard) {
    const records = new Map();
    const from = seqOf(db);
    for (let last = 0; ;) {
      const rows = ask("SELECT n, id, record FROM records WHERE shard = ? AND n > ? AND record IS NOT NULL ORDER BY n LIMIT ?").all(shard, last, SLICE_ROWS);
      if (!rows.length) break;
      last = rows.at(-1).n;
      for (const { id, record } of rows) {
        const value = parsed(id, record);
        if (value) records.set(id, value);
      }
      yield;
    }
    for (const { id, shard: at, record } of ask("SELECT id, shard, record FROM records WHERE seq > ?").all(from)) {
      const value = at === shard && record !== null ? parsed(id, record) : null;
      if (value) records.set(id, value);
      else records.delete(id);
    }
    return records;
  }

  // A change as rows, the records as they are at this moment (a copy: the registry goes on changing its own).
  const rowsOfChange = ({ put = [], remove = [] }) => {
    const rows = [];
    for (const { id, shard, record } of put) rows.push([id, shard, { ...record }]);
    for (const id of remove) rows.push([id, null, null]);
    return rows;
  };
  const optionsOf = ({ facts = {}, mended = [] }) => ({ facts, mended, seen, by, at: now() });
  const wrote = (result, count) => {
    if (result.written) {
      if (result.clear) seen = Math.max(seen, result.seq);
      owed += 4 + count * 3;
      if (helper && owed > CARRY) {
        owed = 0;
        void helper.ask("checkpoint", { data }).catch((error) => {
          if (error.code === "WORKER" && !closed) db.exec("PRAGMA wal_autocheckpoint = 1000"); // no worker: a commit carries it over itself
        });
      }
    }
    return { written: result.written };
  };
  const nothing = (rows, { facts = {}, mended = [] }) => !rows.length && !Object.keys(facts).length && !mended.length;
  // An older Gallery finds a folder in the place of each shard's files.json (./registry-prepare.mjs, step 4), a new folder's too.
  const barAll = (rows) => {
    for (const [, shard] of rows) {
      if (shard === null || barred.has(shard)) continue;
      barred.add(shard);
      try {
        barShard(data, shard);
      } catch (error) {
        logger.warn?.(`[gallery] ${error.message}`);
      }
    }
  };
  const here = (rows, change, patience) => sound(() => {
    if (whole) return { written: false };
    const texts = rows.map(([id, shard, record]) => [id, shard, record === null ? null : JSON.stringify(record)]);
    return wrote(writeChange(db, { rows: texts, ...optionsOf(change), wait: patience }), rows.length);
  });
  async function inWorker(rows, change) {
    away++;
    try {
      if (sound(() => whole)) return { written: false };
      const result = await helper.ask("write", { data, settings, ...optionsOf(change), wait }, rows);
      return wrote(result, 0);
    } catch (error) {
      if (error.code === "WORKER" || isBroken(error)) return here(rows, change, wait); // (a write made twice is the same rows again)
      throw asStoreError(error, data);
    } finally {
      away--;
    }
  }

  const store = {
    data,
    /** "wal", or another journal's name on a disk that has no WAL. */
    get mode() {
      return db.prepare("PRAGMA journal_mode").get().journal_mode;
    },
    /** Null; or why this store only reads: "folder" (the data folder may not be written), "older" (an older Gallery's server uses it), "source" (the installed Gallery's, this one run from its source). */
    only,
    /** The shards that hold a record, or held one. */
    shards: () => sound(() => ask("WITH RECURSIVE one(shard) AS (SELECT min(shard) FROM records UNION ALL SELECT (SELECT min(shard) FROM records WHERE shard > one.shard) FROM one WHERE one.shard IS NOT NULL) SELECT shard FROM one WHERE shard IS NOT NULL").all().map(({ shard }) => shard)),
    /** The records of `shard`, a Map of file id to record, read at once. */
    read: (shard) => sound(() => {
      const steps = slices(shard);
      for (;;) {
        const { done, value } = steps.next();
        if (done) return value;
      }
    }),
    /** The same, the event loop given its turn each SLICE_MS. Resolves to the shard as it is when it is done. */
    async readSlices(shard) {
      for (let tries = 0; ; tries++) {
        sound(() => {});
        const from = inode;
        const steps = slices(shard);
        for (let since = performance.now(); ;) {
          const { done, value } = sound(() => steps.next());
          if (inode !== from && tries < 3) break; // another database now (made again after it broke): read again from its start
          if (done) return value ?? new Map();
          if (performance.now() - since > SLICE_MS) {
            await turn();
            since = performance.now();
          }
        }
      }
    },
    /** Record `id`: { shard, record }, or null. */
    get: (id) => sound(() => {
      const row = ask("SELECT shard, record FROM records WHERE id = ? AND record IS NOT NULL").get(id);
      const record = row ? parsed(id, row.record) : null;
      return record ? { shard: row.shard, record } : null;
    }),
    /** When the row of record `id` was written (ms; one moved in from a files.json: when that file was), 0 for none. */
    writtenAt: (id) => sound(() => ask("SELECT at FROM records WHERE id = ?").get(id)?.at ?? 0),
    /** Whether the database was found to be another than the one read so far (made again after it broke), which the next changes() says ("older"). */
    get behind() {
      return whole !== null;
    },
    /**
     * What the others wrote since this last answered (since the store was opened, the first time): null for nothing, which costs one look
     * at a number; else { whole: false, rows: [{ id, shard, record }] }, `record` null for one removed, each id once, as it is now (one
     * that went to another shard says the new one). { whole: true, older } where the rows cannot say it: read every shard again;
     * with `older` the database was made again after it broke and may be behind what the registry holds: keep each record it
     * holds, take in only those it does not have, and write all it holds back.
     */
    changes: () => sound(() => {
      if (only) return null;
      if (whole) {
        const { older } = whole;
        seen = seqOf(db);
        whole = null;
        return { whole: true, older, rows: [] };
      }
      const version = ask("PRAGMA data_version").get().data_version;
      if (version === looked) return null;
      db.exec("BEGIN");
      let rows;
      let seq;
      let pruned;
      try {
        seq = seqOf(db);
        pruned = Number(factOf(db, "pruned"));
        rows = ask("SELECT id, shard, record FROM records WHERE seq > ? AND by <> ? ORDER BY seq, n").all(seen, by);
      } finally {
        db.exec("COMMIT");
      }
      looked = version;
      const behind = pruned > seen;
      seen = seq;
      if (behind) return { whole: true, older: false, rows: [] };
      return rows.length ? { whole: false, rows: rows.map(({ id, shard, record }) => ({ id, shard, record: record === null ? null : parsed(id, record) })) } : null;
    }),
    /**
     * One change: `put` ([{ id, shard, record }], each new or in the place of the one it has, in another shard too), `remove` (file ids),
     * `facts` ({ name: string, null to drop it }: small things the registry keeps besides, by names with no ":"), `mended` (shards lost()
     * named, their records made again with this change). All of it or nothing, on the disk when it resolves to { written: true };
     * { written: false }: nothing written, others changed one of these records or shards since the last changes().
     * The records are taken as they are at the call. SMALL of them or fewer are written before it returns (unless a write is on its way).
     */
    async write(change) {
      if (refusal) throw refusal;
      const rows = rowsOfChange(change);
      if (nothing(rows, change)) return { written: true };
      barAll(rows);
      if (!helper) return here(rows, change, wait);
      if (rows.length > SMALL || away) return inWorker(rows, change);
      try {
        return here(rows, change, WAIT_HERE);
      } catch (error) {
        if (error.code !== "BUSY") throw error;
        return inWorker(rows, change);
      }
    },
    /**
     * The same at once, on this thread, whatever its size: for what cannot wait (a process about to end). Not while a write() is on its way,
     * which would be written over it; `beside`: whatever is on its way, for a change of records no write() of this store has.
     */
    writeNow(change, { beside = false } = {}) {
      if (refusal) throw refusal;
      if (away && !beside) throw new Error("a write of the registry's store is on its way: wait for it");
      const rows = rowsOfChange(change);
      if (nothing(rows, change)) return { written: true };
      barAll(rows);
      return here(rows, change, wait);
    },
    /** Fact `name` the registry keeps (write's `facts`), or null. */
    fact: (name) => sound(() => factOf(db, name)),
    /** Whether records of `shard` may be missing here, or be of before (a database that broke, a files.json that did not read; fact "lost" lists them all): hold them against what the files' origin.json say, and write that with `mended`. */
    lost: (shard) => sound(() => JSON.parse(factOf(db, "lost") ?? "[]").includes(shard)),
    /** The day's backup, asked for as Gallery closes: made where none is today's and something was written since the last. Never throws: { made }, { kept } or { failed }. */
    async backup() {
      if (refusal) return { kept: only };
      try {
        const options = { data, wait };
        return helper ? await helper.ask("backup", options) : backUp({ ...options, now });
      } catch (error) {
        logger.warn?.(`[gallery] ${file} not backed up: ${asStoreError(error, data).message}`);
        return { failed: error.message };
      }
    },
    /** Closed, once what is on its way is done (nothing on its way: before it returns). */
    close() {
      if (closed) return closed;
      opened.delete(store);
      const end = () => {
        asks = {};
        db?.close();
        drop();
        return helper?.end();
      };
      if (!away) {
        const ending = end();
        closed = Promise.resolve(ending).then(() => {});
      } else closed = helper.ask("checkpoint", { data }).catch(() => {}).then(end).then(() => {});
      return closed;
    },
  };
  if (!opened.size) process.off("exit", closeAll).prependListener("exit", closeAll);
  opened.add(store);
  return store;
}

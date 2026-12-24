import { parentPort } from "node:worker_threads";
import { connect, storeFile, writeChange } from "./registry-db.mjs";
import { backUp, prepare } from "./registry-prepare.mjs";

// The registry's store's long work, away from the server's thread (./registry-store.mjs starts this worker and says when): the
// database made ready, a change of many records, what the WAL holds carried over into the database, the day's backup. One job
// at a time, each with a connection of its own; the rows of a change come in parts before it is asked for ("rows"), so that the
// database is never held while the server's thread is waited for.

const parts = new Map(); // job id -> its rows so far

const JOBS = {
  prepare: (options) => prepare(options),
  backup: (options) => backUp(options),
  write({ data, settings, ...change }, rows) {
    const db = connect(storeFile(data), { ...settings, cache: 32_000, checkpoint: 1000 });
    try {
      return writeChange(db, { ...change, rows });
    } finally {
      db.close();
    }
  },
  checkpoint({ data }) {
    const db = connect(storeFile(data));
    try {
      return db.prepare("PRAGMA wal_checkpoint(PASSIVE)").get();
    } finally {
      db.close();
    }
  },
};

parentPort.on("message", ({ id, job, rows, options }) => {
  if (job === "rows") {
    if (!parts.has(id)) parts.set(id, []);
    for (const row of rows) parts.get(id).push(row);
    return;
  }
  const own = parts.get(id) ?? [];
  parts.delete(id);
  try {
    parentPort.postMessage({ id, answer: JOBS[job](options, own) });
  } catch (error) {
    // An error's own fields do not cross by themselves: those the store judges it by are sent beside its message.
    parentPort.postMessage({ id, error: { message: error.message, code: error.code, errcode: error.errcode, text: error.text, values: error.values } });
  }
});

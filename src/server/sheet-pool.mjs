import { Worker } from "node:worker_threads";
import { LIMITS } from "../formats/xlsx/index.mjs";

// Where Excel workbooks are read (docs/folders.md "Excel workbooks"): WORKERS workers of ./sheet-worker.mjs at most, a job at a
// time each, as parse-pool (src/formats/web-html/parse-pool.mjs) does for plain pages. A job is a workbook's catalog ("book"), a
// sheet's cells ("sheet"), the file's hash ("hash"), or an edit's: what may be changed and the formulas ("formulas"), a cell's format
// ("styles"), the new file worked out ("edit"); its sheets as CSV files ("csv"); jobs of one workbook (their `key`) one after another, of two workbooks at
// once. What waits goes by kind (an edit's first: somebody typed; then a catalog: a page waits for it; then a sheet, the one asked
// last first: the one a page switched to; a hash last) and then the newest first.
//  - Time: a job is given its time (a catalog BOOK_TIME, a sheet SHEET_TIME, an edit's EDIT_TIME, START_TIME more when its worker starts for it). The
//    worker keeps to it itself (its reading stops at the deadline and says so: what it read stands); one that does not answer by
//    then and GRACE more is ended, the job answered { timedOut: true }.
//  - The worker's heap is HEAP_OLD and HEAP_YOUNG: past it the worker dies, its job answered { failed }. A sheet's batches
//    already handed over (`onEvent`) are the caller's: they stand when the worker dies.
//  - Cancel (`cancel()` of a job's handle): a job waiting is taken off; a running one is told by a shared flag, which the worker
//    looks at between the chunks it reads, and ended if it does not answer within GRACE. Either answers { cancelled: true }.
//  - A worker with nothing to do for WORKER_IDLE is ended; the next job starts another (trimSheetPool ends the idle ones at once: the
//    server's, after it let go of a large workbook).
// runSheet(type, payload, { key, limits, onEvent }) → { done (a promise of { result } | { timedOut } | { failed } |
// { cancelled }), cancel() }. (`grace`, GRACE by default, is the tests'.)

/** How long a worker that does not answer a cancel or its time is given before it is ended (ms). */
const GRACE = 2000;
/** A worker with nothing to do is ended after this (ms). */
const WORKER_IDLE = 60_000;
const ORDER = { edit: 4, styles: 4, formulas: 4, csv: 4, book: 3, sheet: 2, hash: 1 };
const TIME = { book: "BOOK_TIME", sheet: "SHEET_TIME", hash: "SHEET_TIME", edit: "EDIT_TIME", styles: "EDIT_TIME", formulas: "EDIT_TIME", csv: "EDIT_TIME" };

const slots = []; // { worker, job, idleTimer, fresh }
const waiting = []; // jobs not started
const running = new Set(); // keys with a job running
let serial = 0;
const facts = { started: 0, ran: 0, cancelled: 0, timedOut: 0, failed: 0 };

function endWorker(slot) {
  const stopping = slot.worker;
  slot.worker = null;
  clearTimeout(slot.idleTimer);
  if (!stopping) return;
  stopping.removeAllListeners();
  stopping.on("error", () => {});
  void stopping.terminate();
}

function startWorker(slot, limits) {
  // As parse-pool: the process's flags but a string-only --eval's and the heap's (a worker refuses them: its heap is its own).
  const execArgv = process.execArgv.filter((flag) => !/^--(input-type|max-old-space-size|max-semi-space-size|max-young-generation-size|stack-size|title)(=|$)/.test(flag));
  const make = (flags) => new Worker(new URL("./sheet-worker.mjs", import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: limits.HEAP_OLD, maxYoungGenerationSizeMb: limits.HEAP_YOUNG }, execArgv: flags });
  let made;
  try {
    made = make(execArgv);
  } catch (error) {
    if (error?.code !== "ERR_WORKER_INVALID_EXEC_ARGV") throw error;
    made = make([]); // another flag of the process a worker refuses (--expose-gc): it needs none of them
  }
  facts.started += 1;
  slot.worker = made;
  slot.fresh = true;
  made.on("message", (message) => {
    const job = slot.job;
    if (!job || message?.id !== job.id) return;
    if (message.event) {
      try {
        job.onEvent(message.event, message.data);
      } catch {
        // the caller's: a batch it could not take is its own to say
      }
      return;
    }
    finish(slot, message.error ? { failed: message.error.message } : message.result?.cancelled ? { cancelled: true } : { result: message.result });
  });
  const died = (why) => {
    if (slot.worker !== made) return;
    slot.worker = null;
    clearTimeout(slot.idleTimer);
    if (slot.job) finish(slot, slot.job.cancelling ? { cancelled: true } : { failed: why });
  };
  made.on("error", (error) => died(error?.code === "ERR_WORKER_OUT_OF_MEMORY" ? "heap" : error?.message ?? "error"));
  made.on("exit", (code) => died(`exit ${code}`));
}

function finish(slot, answer) {
  const job = slot.job;
  if (!job) return;
  slot.job = null;
  clearTimeout(job.timer);
  clearTimeout(job.graceTimer);
  running.delete(job.key);
  if (answer.cancelled) facts.cancelled += 1;
  else if (answer.timedOut) facts.timedOut += 1;
  else if (answer.failed) facts.failed += 1;
  else facts.ran += 1;
  job.resolve(answer);
  if (slot.worker) {
    slot.worker.unref();
    clearTimeout(slot.idleTimer);
    slot.idleTimer = setTimeout(() => {
      if (!slot.job) endWorker(slot);
    }, WORKER_IDLE);
    slot.idleTimer.unref?.();
  }
  pump();
}

function pick() {
  let best = -1;
  for (let at = 0; at < waiting.length; at += 1) {
    const job = waiting[at];
    if (running.has(job.key)) continue;
    if (best < 0) {
      best = at;
      continue;
    }
    const other = waiting[best];
    if (ORDER[job.type] > ORDER[other.type] || (ORDER[job.type] === ORDER[other.type] && job.id > other.id)) best = at;
  }
  return best < 0 ? null : waiting.splice(best, 1)[0];
}

function pump() {
  for (;;) {
    let slot = slots.find((each) => !each.job);
    if (!slot && slots.length < Math.max(1, waiting[0]?.limits.WORKERS ?? LIMITS.WORKERS)) {
      slot = { worker: null, job: null, idleTimer: 0, fresh: false };
      slots.push(slot);
    }
    if (!slot) return;
    const job = pick();
    if (!job) return;
    run(slot, job);
  }
}

function run(slot, job) {
  clearTimeout(slot.idleTimer);
  slot.job = job;
  running.add(job.key);
  if (!slot.worker) {
    try {
      startWorker(slot, job.limits);
    } catch (error) {
      finish(slot, { failed: error?.message ?? "no worker" });
      return;
    }
  }
  const startTime = slot.fresh ? job.limits.START_TIME : 0;
  slot.fresh = false;
  const time = job.limits[TIME[job.type]] + startTime;
  const payload = { ...job.payload, limits: job.limits, deadline: Date.now() + time };
  job.timer = setTimeout(() => {
    if (slot.job !== job) return;
    endWorker(slot);
    finish(slot, { timedOut: true });
  }, time + job.grace);
  slot.worker.ref();
  slot.worker.postMessage({ id: job.id, type: job.type, payload, cancel: job.flag.buffer });
}

/** Job `type` ("book", "sheet", "hash", "formulas", "styles", "edit", "csv") with `payload` (./sheet-worker.mjs) for workbook `key`: { done, cancel() } (above). */
export function runSheet(type, payload, { key = "", limits = LIMITS, onEvent = () => {}, grace = GRACE } = {}) {
  if (!(type in ORDER)) throw new Error(`no sheet job ${type}`);
  let resolve;
  const done = new Promise((ok) => (resolve = ok));
  const job = { id: ++serial, type, payload, key: String(key ?? ""), limits, onEvent, grace, resolve, flag: new Int32Array(new SharedArrayBuffer(4)), timer: 0, graceTimer: 0, cancelling: false };
  waiting.push(job);
  pump();
  const cancel = () => {
    const at = waiting.indexOf(job);
    if (at >= 0) {
      waiting.splice(at, 1);
      facts.cancelled += 1;
      resolve({ cancelled: true });
      return;
    }
    const slot = slots.find((each) => each.job === job);
    if (!slot || job.cancelling) return;
    job.cancelling = true;
    Atomics.store(job.flag, 0, 1);
    job.graceTimer = setTimeout(() => {
      if (slot.job !== job) return;
      endWorker(slot);
      finish(slot, { cancelled: true });
    }, job.grace);
  };
  return { done, cancel };
}

/**
 * Every worker with no job ended (a worker idle keeps its heap, the shared strings it read among it, until WORKER_IDLE: five million
 * strings left the server 70 MB larger for a minute after their page was closed); the one with a job runs on, and the next job
 * starts another where it is needed.
 */
export function trimSheetPool() {
  for (const slot of slots) if (!slot.job && slot.worker) endWorker(slot);
}

/** The tests': how many workers were started, jobs ran (answered), cancelled, timed out and failed; workers alive; jobs waiting. */
export const sheetPoolFacts = () => ({ ...facts, workers: slots.filter((slot) => slot.worker).length, busy: slots.filter((slot) => slot.job).length, waiting: waiting.length });

/** The tests': the workers alive (to end one as a crash would). */
export const sheetPoolWorkers = () => slots.map((slot) => slot.worker).filter(Boolean);

/** Every worker ended and every job answered { cancelled: true } (the tests', the server's at its end). */
export function stopSheetPool() {
  for (const job of waiting.splice(0)) job.resolve({ cancelled: true });
  for (const slot of slots) {
    const job = slot.job;
    endWorker(slot);
    if (job) {
      slot.job = null;
      clearTimeout(job.timer);
      clearTimeout(job.graceTimer);
      running.delete(job.key);
      job.resolve({ cancelled: true });
    }
  }
  slots.length = 0;
}

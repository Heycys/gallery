import { Worker } from "node:worker_threads";
import { refusal, said } from "../shared/i18n/index.mjs";

// The conversion worker (worker.mjs): started when a job comes, one job after another, stopped when
// idle for a minute (its jsdom documents with it). A job that fails rejects with the worker's message
// (said()'s text and values with it, when the error carried them: worker.mjs). Its heap is held to WORKER_HEAP:
// a file made to fill the memory ends the worker (its job failing, 转换进程意外退出), never the server it runs in.
// A job given a time (`limit`, ms: a conversion of Markdown, docs/folders.md "Converting") runs in a worker of its own, ended
// when the time is up (the job failing with `limit: "time"`, its words said()'s) or when it runs out of its heap (`limit:
// "exit"`): the others' jobs never wait on it nor end with it. One that answered in time is kept for the next such job, as
// the shared one is, until idle for a minute.

const IDLE = 60_000;
const WORKER_HEAP = { maxOldGenerationSizeMb: 2048, maxYoungGenerationSizeMb: 64 };
let worker = null;
let serial = 0;
let timer = 0;
const pending = new Map(); // id -> { resolve, reject }

// Of the process's own flags, none that only an --eval's string takes (--input-type: a process run as
// node --input-type=module -e …, the tests' way, would have the worker refuse its file), nor V8's heap and stack flags a
// worker refuses with its own resourceLimits (a process run with --max-old-space-size); a flag it still refuses, none.
const newWorker = () => {
  const url = new URL("./worker.mjs", import.meta.url);
  const execArgv = process.execArgv.filter((flag) => !/^--(input-type|max-old-space-size|max-semi-space-size|max-young-generation-size|stack-size|title|expose[-_]gc)(=|$)/.test(flag));
  try {
    return new Worker(url, { resourceLimits: WORKER_HEAP, execArgv });
  } catch (error) {
    if (error?.code !== "ERR_WORKER_INVALID_EXEC_ARGV") throw error;
    return new Worker(url, { resourceLimits: WORKER_HEAP, execArgv: [] });
  }
};

function start() {
  worker = newWorker();
  worker.on("message", ({ id, result, error }) => {
    const job = pending.get(id);
    if (!job) return;
    pending.delete(id);
    if (error) job.reject(Object.assign(new Error(error.message), error));
    else job.resolve(result);
    if (pending.size === 0) {
      worker?.unref(); // nothing to wait for: the process may end
      idle();
    }
  });
  const fail = (error) => {
    for (const job of pending.values()) job.reject(error);
    pending.clear();
    worker = null;
  };
  worker.on("error", fail);
  worker.on("exit", (code) => fail(refusal(said("转换进程意外退出（{0}）", code))));
}

function idle() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (pending.size === 0 && worker) {
      const stopping = worker;
      worker = null;
      stopping.removeAllListeners("exit");
      stopping.terminate();
    }
  }, IDLE);
  timer.unref?.();
}

/** Run job `type` with `payload` in the worker (one of its own given `limit`, ms: timed below); its result. */
export function runJob(type, payload, { limit = 0 } = {}) {
  if (limit > 0) return runTimed(type, payload, limit);
  clearTimeout(timer);
  if (!worker) start();
  const id = ++serial;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.ref(); // a job pending keeps the process
    worker.postMessage({ id, type, payload });
  });
}

// A timed job's worker that answered within its time, kept for the next timed job (its modules loaded: a worker's start is about
// a second of jsdom and the editor's modules) until IDLE with nothing to do; one that ran past its time or died is never kept.
let spare = null;
let spareTimer = 0;
const quiet = () => {};
function takeSpare() {
  const taken = spare;
  spare = null;
  clearTimeout(spareTimer);
  return taken;
}
function keepSpare(own) {
  if (spare) {
    own.terminate().catch(quiet);
    return;
  }
  spare = own;
  own.on("error", quiet);
  own.on("exit", () => {
    if (spare === own) takeSpare();
  });
  own.unref(); // nothing to wait for: the process may end
  spareTimer = setTimeout(() => {
    if (spare === own) takeSpare().terminate().catch(quiet);
  }, IDLE);
  spareTimer.unref?.();
}

/** Job `type` in a worker of its own, ended after `limit` ms (rejecting with `limit: "time"`) or when it dies (`limit: "exit"`). */
function runTimed(type, payload, limit) {
  return new Promise((resolve, reject) => {
    const own = takeSpare() ?? newWorker();
    own.removeAllListeners();
    own.ref(); // the job pending keeps the process
    let done = false;
    const finish = (settle, value, keep) => {
      if (done) return;
      done = true;
      clearTimeout(clock);
      own.removeAllListeners();
      if (keep) keepSpare(own);
      else {
        own.on("error", quiet);
        own.terminate().catch(quiet);
      }
      settle(value);
    };
    const clock = setTimeout(() => finish(reject, refusal(said("转换用的时间超过了 {0} 秒，没有转换", Math.ceil(limit / 1000)), { limit: "time" }), false), limit);
    own.on("message", ({ result, error }) => (error ? finish(reject, Object.assign(new Error(error.message), error), true) : finish(resolve, result, true)));
    own.on("error", (error) => finish(reject, Object.assign(refusal(said("转换进程意外退出（{0}）", error?.code ?? error?.message ?? "")), { limit: "exit" }), false));
    own.on("exit", (code) => finish(reject, Object.assign(refusal(said("转换进程意外退出（{0}）", code)), { limit: "exit" }), false));
    own.postMessage({ id: 1, type, payload });
  });
}

/** How long 复制为富文本 and Word may convert a document in the worker (ms): past it the job fails, `limit: "time"`. */
export const RICH_LIMIT = 60_000;
// (GALLERY_RICH_LIMIT: another time in ms, the tests' of a conversion past it.)
const richLimit = () => {
  const given = Number(process.env.GALLERY_RICH_LIMIT);
  return Number.isFinite(given) && given > 0 ? given : RICH_LIMIT;
};
/** Job `rich` (src/transfer/rich/job.mjs) in a worker of its own, held to RICH_LIMIT. */
export const richConverted = (payload) => runJob("rich", payload, { limit: richLimit() });
/** Job `docx` (src/transfer/rich/docx.mjs: a Word file of the Word dialect's HTML) in a worker of its own, held to RICH_LIMIT. */
export const docxMade = (payload) => runJob("docx", payload, { limit: richLimit() });

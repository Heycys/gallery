import { SHARE_ENV, Worker } from "node:worker_threads";

// Which documents of a folder may name what is renamed, moved or deleted (docs/folders.md "Which notes are read"): asked by the folder's runtime
// for the lifecycle's plans (./document-lifecycle.mjs relinkPlan, acrossPlan), so that of twenty thousand notes the few that name it are read, not
// all of them. The work is a worker's (./mention-worker.mjs, one for all of the process's folders, ended IDLE ms after the last question); here is
// the server's end of it. No answer (a small folder, one on a share, no worker to be had): every document is read, as ever.

const IDLE = 60_000;
const HEAP = { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 16 };
/** A folder of fewer documents is read whole: sooner done than the worker is started. */
export const FEWEST = 300;

let host = null; // { ask, … }, one for the process

function startHost() {
  const worker = new Worker(new URL("./mention-worker.mjs", import.meta.url), { resourceLimits: HEAP, execArgv: [], env: SHARE_ENV });
  const waiting = new Map(); // n -> resolve
  let count = 0;
  let idle = null;
  const mine = {
    /** `message` told: its answer, or null where the worker ended first. (The process stays for one that is `held`, for nothing else of the worker.) */
    ask(message, { held = true, move = [] } = {}) {
      const n = ++count;
      clearTimeout(idle);
      return new Promise((resolve) => {
        waiting.set(n, { resolve, held });
        if (held) worker.ref();
        worker.postMessage({ ...message, n }, move);
      });
    },
    end() {
      if (host === mine) host = null;
      clearTimeout(idle);
      return new Promise((resolve) => {
        worker.once("exit", resolve);
        worker.ref();
        worker.postMessage({ type: "end" });
      });
    },
  };
  const over = () => {
    if (host === mine) host = null;
    clearTimeout(idle);
    for (const { resolve } of waiting.values()) resolve(null);
    waiting.clear();
  };
  worker.on("message", (answer) => {
    waiting.get(answer.n)?.resolve(answer);
    waiting.delete(answer.n);
    if (![...waiting.values()].some((each) => each.held)) worker.unref();
    if (waiting.size) return;
    clearTimeout(idle);
    idle = setTimeout(() => void mine.end(), IDLE);
    idle.unref();
  });
  worker.on("error", over);
  worker.on("exit", over);
  worker.unref();
  return mine;
}
const hostNow = () => {
  try {
    return (host ??= startHost());
  } catch {
    return null;
  }
};

/**
 * The questions of the folder at `root` (absolute), what is kept of its documents in the database `file` (a cache). `fewest`: FEWEST, the tests' own.
 */
export function createMentionIndex({ root, file, logger = console, fewest = FEWEST }) {
  let closed = false;
  let used = false; // its database was asked for: closed before the folder is
  let reads = 0;
  // The documents as the worker is told them: their paths in one string, a byte each for how it reads them. One of no path is passed over.
  const told = (docs) => ({ root, file, paths: docs.map((doc) => doc.path ?? "").join("\0"), kinds: Uint8Array.from(docs, (doc) => (doc.format === "markdown" ? 0 : doc.format === "gallery-html" ? 1 : 2)) });
  return {
    fewest,
    /**
     * Which of `docs` ([{ path, format }], a path from the root; none: not asked about) are to be read, for who looks for the documents whose
     * text may name one of `names` (./mentions.mjs mentionsOf's): a byte each, 1 for one that names one of them and for each that nothing is
     * known for sure of; null: every one is.
     */
    async wanted(names, docs) {
      if (closed || docs.length < fewest) return null;
      const to = hostNow();
      if (!to) return null;
      used = true;
      const said = await to.ask({ type: "ask", names, ...told(docs) });
      if (said?.failed) logger.warn?.(`[gallery] ${root}: which notes name it is not known, every one is read: ${said.failed}`);
      reads += said?.reads ?? 0;
      return said?.wanted ?? null;
    },
    /** What is kept of `docs` made ahead of the first question, behind everything else (none only in the cloud is read for it). */
    async prepare(docs) {
      if (closed || docs.length < fewest) return;
      used = true;
      await hostNow()?.ask({ type: "prepare", ...told(docs) }, { held: false });
    },
    /** How many documents the worker read so far (the tests'). */
    get reads() { return reads; },
    /** Its database let go, what was asked before answered. */
    async close() {
      closed = true;
      if (used) await host?.ask({ type: "close", file });
    },
  };
}

/** The worker ended now, as IDLE ms after the last question (the tests'). */
export async function endMentions() {
  await host?.end();
}

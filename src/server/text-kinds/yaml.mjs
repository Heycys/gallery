import { Worker } from "node:worker_threads";

// A YAML file's outline on the text surface (MF-8; docs/folders.md "Plain text"):
// what ../folder-text.mjs answers a YAML page that asks for it (POST /__gallery/folder/text-outline), read by
// src/formats/yaml/outline.mjs within its budget. This module is imported by ../folder-text.mjs only when a YAML page asks, and it
// starts the outline's worker only then too: no page of another format (a Markdown file with front matter included) loads either,
// and the server's own thread never loads the outline's module at all.
//
// The outline is read in a worker thread (./yaml-outline-worker.mjs; MF-8's recheck), one for the whole server: started when an
// outline is asked, ended after IDLE_MS with nothing to read. Its heap is held to HEAP (a text the budget lets through but the
// `yaml` package makes far more of, as %TAG handles copied into each document once did, ran the server's process out of memory:
// now only the worker ends, its answer `over` "memory") and it is ended past TIMEOUT_MS (its composer is one run the outline's
// own clock never stops: `over` "time"); a reading that threw, `over` "failed". The heap holds only when the process was started
// without --max-old-space-size or --max-heap-size (NODE_OPTIONS too): such a flag is the whole process's, the worker's heap then
// the flag's (as ../long-text.mjs says); what bounds a text first is the budget's counting, the heap a second bound.
//
// One outline is read at a time in the whole server, whatever folder or file it is of (MF-8's recheck: a queue a folder let the
// pages of eight folders' files read eight texts together, their trees in memory at once), the rest waiting their turn. The
// outline of a text is kept by the hash of its bytes (the page's `sse`: the version it asks of; the same bytes the same outline,
// whatever folder they are in), the last KEPT, so that two pages of one file, or the same page asking again after a write it made
// itself, read the text once; two asks of the same text at once share one reading. An answer past the clock or one whose
// reading failed is not kept (`over` "time", "failed": not a count of the text's): the next ask reads it again.

const KEPT = 8;
const HEAP = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 }; // the heaviest texts the budget lets through read in 96 MB (MF-8's recheck)
const TIMEOUT_MS = 15_000; // past the outline's own clock (10 s), which it looks at only between its slices
const IDLE_MS = 30_000;

// What the server's outlines cost (tests/unit/fixtures/yaml-zero-load.mjs): the workers started, the outlines they read.
const COUNTER = Symbol.for("gallery.yaml-kind");
globalThis[COUNTER] ??= { workers: 0, outlines: 0 };
/** { workers, outlines }: how many outline workers this process started and how many outlines they read. */
export const kindCounter = () => ({ ...globalThis[COUNTER] });

const notChecked = (over) => ({ over, checked: false, rows: null, problems: [], errors: 0, warnings: 0, least: false, documents: 0 });

/**
 * The outlines' worker and its queue: { outline(text, hash) → Promise of the answer (yamlOutline's), never rejected }. `script`
 * (the worker's module: a test's own), `heap` (its resourceLimits), `timeout`, `idle` (ms), `kept` (the answers kept).
 */
export function createOutlineRunner({ script = new URL("./yaml-outline-worker.mjs", import.meta.url), heap = HEAP, timeout = TIMEOUT_MS, idle = IDLE_MS, kept: keptMost = KEPT } = {}) {
  const kept = new Map(); // hash -> Promise of the answer, the newest last
  let turn = Promise.resolve(); // the outline being read (the next waits for it)
  let thread = null; // the worker while one is up
  let idleTimer = null;
  let ids = 0;

  const stop = (worker = thread) => {
    if (worker === thread) {
      thread = null;
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    worker?.terminate().catch(() => {});
  };
  const started = () => {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (!thread) {
      thread = new Worker(script, { resourceLimits: heap, execArgv: [] });
      thread.unref(); // a process with nothing else to do is not kept alive by it (a job's own timer keeps it while one runs)
      thread.on("error", () => {}); // what a job listening hears; one between jobs ends it all the same
      thread.on("exit", function gone() {
        if (thread === this) thread = null;
      });
      globalThis[COUNTER].workers++;
    }
    return thread;
  };

  // Text `text` read in the worker: its answer, or `over` "time", "memory" or "failed".
  const read = (text) =>
    new Promise((resolve) => {
      let worker;
      try {
        worker = started();
      } catch {
        return resolve(notChecked("failed"));
      }
      const id = ++ids;
      let done = false;
      const finish = (answer, end) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        worker.off("message", heard);
        worker.off("error", fell);
        worker.off("exit", exited);
        if (end) stop(worker);
        else if (worker === thread) {
          idleTimer = setTimeout(() => stop(worker), idle);
          idleTimer.unref?.();
        }
        resolve(answer);
      };
      const heard = (message) => {
        if (message?.id !== id) return;
        globalThis[COUNTER].outlines++;
        finish(message.answer && typeof message.answer === "object" ? message.answer : notChecked("failed"), false);
      };
      const fell = (error) => finish(notChecked(error?.code === "ERR_WORKER_OUT_OF_MEMORY" ? "memory" : "failed"), true);
      const exited = () => finish(notChecked("failed"), true);
      const timer = setTimeout(() => finish(notChecked("time"), true), timeout);
      worker.on("message", heard);
      worker.on("error", fell);
      worker.on("exit", exited);
      worker.postMessage({ id, text });
    });

  const drop = (hash, made) => {
    if (kept.get(hash) === made) kept.delete(hash);
  };
  return {
    outline(text, hash) {
      const known = kept.get(hash);
      if (known) {
        kept.delete(hash);
        kept.set(hash, known);
        return known;
      }
      const made = turn.then(() => read(text));
      turn = made.then(() => {}, () => {});
      kept.set(hash, made);
      made.then((answer) => (answer?.over === "time" || answer?.over === "failed") && drop(hash, made), () => drop(hash, made));
      while (kept.size > keptMost) kept.delete(kept.keys().next().value);
      return made;
    },
  };
}

// The server's one runner (every folder's kind asks it), made when the first YAML page asks.
let shared = null;

/** The kind: { outline(text, hash) → the outline's answer (yamlOutline's: { over, checked, rows, problems, errors, warnings, least, documents }), runner }. */
export function createYamlKind({ runner = null } = {}) {
  const use = runner ?? (shared ??= createOutlineRunner());
  return { outline: (text, hash) => use.outline(text, hash), runner: use };
}

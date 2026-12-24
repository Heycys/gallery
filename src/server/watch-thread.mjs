import { EventEmitter } from "node:events";
import { Worker } from "node:worker_threads";

// fs.watch(root, { recursive: true }) in a thread of its own (0.5.4, docs/folders.md "Watching"): what ./folder-watch.mjs watches a folder with
// on Windows, where each thing a watch tells of costs the thread it is on up to half a millisecond. One worker (./watch-worker.mjs) for all
// the folders of the process, started with the first watch and ended a while after the last. It never keeps the process alive but for an
// answer that is waited for.

/** How long the worker stays once no folder is watched (ms). */
const IDLE = 10_000;
const HEAP = { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 };

let thread = null; // { worker, watches: Map(id -> watch), waited (answers waited for), idle (its timer) }
let count = 0;

function threadNow() {
  if (thread) return thread;
  const worker = new Worker(new URL("./watch-worker.mjs", import.meta.url), { resourceLimits: HEAP, execArgv: [] });
  const made = { worker, watches: new Map(), waited: 0, idle: null };
  // It ended (out of memory, a fault of its own): each of its watches failed, and the next one starts another.
  const over = (error) => {
    if (thread === made) thread = null;
    clearTimeout(made.idle);
    const those = [...made.watches.values()];
    made.watches.clear();
    for (const watch of those) watch.ended(error ?? new Error("the watch's thread ended"));
  };
  worker.on("message", (said) => {
    const id = said.heard ?? said.listening ?? said.closed ?? said.failed;
    const watch = made.watches.get(id);
    if (!watch) return;
    if (said.heard !== undefined) watch.heard(said.news);
    else if (said.listening !== undefined) watch.began();
    else {
      made.watches.delete(id);
      rest(made);
      watch.ended(said.failed === undefined ? null : Object.assign(new Error(said.message), { code: said.code }));
    }
  });
  worker.on("error", over);
  worker.on("exit", () => over(null));
  worker.unref();
  thread = made;
  return made;
}
function rest(made) {
  clearTimeout(made.idle);
  if (made.watches.size) return;
  made.idle = setTimeout(() => {
    if (made.watches.size || thread !== made) return;
    thread = null;
    made.worker.postMessage({ end: true });
  }, IDLE);
  made.idle.unref();
}

/**
 * Watch folder `root` and all below it: `listener(type, name, seen)` as fs.watch's, `seen` besides: of a "change" of a file that nothing has
 * changed since this watch began (it was read: ./watch-worker.mjs), { size, mtimeMs, ino }, else null. Returns an EventEmitter:
 * "error" once, where it could not begin or failed as it ran (nothing more is heard of it); listening: a promise of whether it began, what
 * changes from then on being heard; close(): nothing more is heard from now on, and resolves once the folder is held no more.
 */
export function threadWatch(root, options, listener) {
  const made = threadNow();
  const id = ++count;
  const watch = new EventEmitter();
  const began = Promise.withResolvers();
  const ended = Promise.withResolvers();
  let closing = false;
  // The process stays for an answer waited for alone.
  const wait = (promise) => {
    if (made.waited++ === 0) made.worker.ref();
    const done = () => { if (--made.waited === 0) made.worker.unref(); };
    promise.then(done, done);
    return promise;
  };
  clearTimeout(made.idle);
  made.watches.set(id, {
    heard(news) {
      for (let at = 0; at < news.length && !closing; at += 3) listener(news[at], news[at + 1], news[at + 2]);
    },
    began: () => began.resolve(true),
    ended(error) {
      began.resolve(false);
      ended.resolve();
      if (!closing && error) watch.emit("error", error);
      closing = true;
    },
  });
  wait(began.promise);
  made.worker.postMessage({ watch: id, root });
  watch.listening = began.promise;
  watch.close = () => {
    if (closing) return ended.promise;
    closing = true;
    made.worker.postMessage({ close: id });
    return wait(ended.promise);
  };
  return watch;
}

/** The worker the watches are in now, or null: none started (the tests'). */
export const watchWorker = () => thread?.worker ?? null;

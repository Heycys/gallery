import fs from "node:fs/promises";
import path from "node:path";
import { SHARE_ENV, Worker } from "node:worker_threads";
import { pageMost } from "../formats/markdown/bounded.mjs";

// The search of a local folder (docs/folders.md "Search"; 8 of the plan's risks): what 搜索文档 finds in its documents, each read as its
// page shows it (its format's view, then the lines shared/search.mjs reads of any page), its title the page's big title. Never read as
// the folder's runtime starts: the first search starts it, and each search answers with what is read so far and how many documents are
// still to read (`pending`, which the workbench asks again for). Kept by each file's size and time in a database of the folder's
// (./search-base.mjs, cache/search/<folder id>.db): a file not changed since is not read again, at the next start either; one the
// watcher says changed is read again (touch), and one gone is dropped.
// Since 0.5.4 all of it (the files looked at and read, the views drawn, the database written and asked) is done by one worker for all of
// the process's folders (./search-worker.mjs), the server never held and none of the words in its memory: before, they were a JSON of
// every line, all of it in memory, and a folder of more than half a thousand million characters ended the server. Here is the server's
// end of it: the folder's documents told (again only once `version` says they changed, in slices), the questions asked, and what the
// worker needs of the server answered: the options a view is drawn with, and what the page blocks of a Gallery document name (5a-L: it
// is read as its page draws them, by the title of the document each names, never by the words its file writes in them; a document's
// title changed, one come or one gone, those holding a page block are read again, unchanged as their files are).
// C1: only the documents `scope` takes are read, counted as still to read and found (the folder's runtime's: none of a format its
// settings hide, 显示哪些格式); one hidden keeps what was read of it, and is looked at again once it is shown.
// The worker is started by the first search and ended once nobody has searched for IDLE ms and nothing is left to read (its memory given
// back); the next search starts another, which takes the database as it was left, but for what was told since. One that dies (a document
// that fills its heap) is started again, that document found by its name alone from then on.

const SLICE = 2000; // documents told at once
const IDLE = 180_000;
// The worker's heap (MB): a document's text, its page and its lines, one at a time (GALLERY_SEARCH_HEAP: the tests' of one that fills it).
const HEAP = 1024;
const DIED_MOST = 20; // workers that died over a document, in DIED_IN ms (one that died over none counts for five): names alone until then
const DIED_IN = 600_000;
const NAMED_MOST = 20_000; // what a page's page blocks name is waited for so long (ms), then they are read as its file writes them

const stemOf = (relative) => {
  const name = relative.slice(relative.lastIndexOf("/") + 1);
  return name.lastIndexOf(".") > 0 ? name.slice(0, name.lastIndexOf(".")) : name;
};
const turn = () => new Promise((resolve) => setImmediate(resolve));

// ---------- the worker ----------

let host = null; // { worker, indexes, post, ask, … }, one for the process
let serial = 0;
const died = []; // when a worker died

function startHost(logger) {
  while (died.length && Date.now() - died[0] > DIED_IN) died.shift();
  if (died.length >= DIED_MOST) return null;
  // (The process's flags but those a worker refuses, as ./sheet-pool.mjs; its environment shared, as the Markdown worker's, which this
  // one starts another of for itself.)
  const execArgv = process.execArgv.filter((flag) => !/^--(input-type|max-old-space-size|max-semi-space-size|max-young-generation-size|stack-size|title|expose[-_]gc)(=|$)/.test(flag));
  const reading = new Uint8Array(new SharedArrayBuffer(4002)); // the document it reads now (search-worker.mjs mark)
  const heap = Number(process.env.GALLERY_SEARCH_HEAP) || HEAP;
  const make = (flags) => new Worker(new URL("./search-worker.mjs", import.meta.url), { workerData: { here: reading, pageMost: pageMost() }, resourceLimits: { maxOldGenerationSizeMb: heap, maxYoungGenerationSizeMb: 32 }, execArgv: flags, env: SHARE_ENV });
  let worker;
  try {
    worker = make(execArgv);
  } catch (error) {
    if (error?.code !== "ERR_WORKER_INVALID_EXEC_ARGV") throw error;
    worker = make([]);
  }
  const asked = new Map(); // n -> { resolve, reject }
  let count = 0;
  let idle = null;
  const mine = {
    indexes: new Map(), // key -> what the worker tells or asks of it
    post: (message) => worker.postMessage(message),
    /** `message` asked: its answer, or a rejection where the worker died. (The process does not end while one is waited for, and is held by nothing else of the worker.) */
    ask(message) {
      const n = ++count;
      worker.ref();
      return new Promise((resolve, reject) => {
        asked.set(n, { resolve, reject });
        worker.postMessage({ ...message, n });
      }).finally(() => {
        if (!asked.size) worker.unref();
        mine.rest();
      });
    },
    /** Used now: ended IDLE ms after the last use, if nothing is left to do. */
    rest() {
      clearTimeout(idle);
      if (host !== mine) return;
      idle = setTimeout(() => {
        if (asked.size || [...mine.indexes.values()].some((index) => index.busy())) mine.rest();
        else void mine.end();
      }, IDLE);
      idle.unref?.();
    },
    /** Ended, its databases closed first; the next search starts another. */
    end() {
      if (host === mine) host = null;
      clearTimeout(idle);
      for (const index of mine.indexes.values()) index.left();
      mine.indexes.clear();
      return new Promise((resolve) => {
        worker.ref();
        worker.once("exit", resolve);
        worker.postMessage({ type: "end" });
      });
    },
  };
  const answer = async ({ n, key, ...message }) => {
    const index = mine.indexes.get(key);
    const value = await index?.need(message);
    worker.postMessage({ type: "given", n, value: value ?? null });
  };
  worker.on("message", (message) => {
    if (message.type === "found" || message.type === "closed") {
      asked.get(message.n)?.resolve(message);
      asked.delete(message.n);
    } else if (message.type === "state") mine.indexes.get(message.key)?.state(message.facts);
    else if (message.type === "need") void answer(message);
    else if (message.type === "warn") (mine.indexes.get(message.key) ?? { warn: logger.warn }).warn?.(`[gallery] search: ${message.text}`);
  });
  worker.on("error", (error) => {
    mine.why = error?.message ?? String(error);
  });
  worker.on("exit", () => {
    clearTimeout(idle);
    const lost = [...asked.values()];
    asked.clear();
    for (const { reject } of lost) reject(Object.assign(new Error("the search's worker ended"), { ended: true }));
    if (host !== mine) return;
    host = null;
    const length = reading[0] + (reading[1] << 8);
    const [, key, relative] = /^(\d+) ([^]*)$/.exec(new TextDecoder().decode(reading.slice(2, 2 + length))) ?? [];
    (mine.indexes.get(Number(key)) ?? { warn: logger.warn }).warn?.(`[gallery] the search's worker ended (${mine.why ?? "exit"})${relative ? `, reading ${relative}: found by its name alone from now on` : ""}`);
    died.push(...Array(relative ? 1 : 5).fill(Date.now()));
    for (const [each, index] of mine.indexes) index.died(String(each) === key ? relative : null);
  });
  worker.unref();
  return mine;
}

/**
 * The search index of a folder's documents: { search(words), touch(docId), touchAll(), progress(), close(), build() }. `store`: the
 * folder's (folder-store.mjs); `file`: its database, a cache (the DocumentStateStore's cache/search/<folder id>.db: cleared, it is
 * built again); `options(doc)`: the view's options of a document ({ doc, name, lang, dialect }) as its page is drawn; `targets(links,
 * doc)`: what the page blocks of a document name, as data ({ [render/page-chips.mjs chipKey]: { title } | { gone } | { unsure } | null }),
 * or null where its page draws none; `scope(doc)`: whether a document of the store's list is searched (C1: read, found, pending);
 * `version()`: what the list and the scope are now, told again once it is another (null: told at each search); `limits`: the worker's
 * (LIMITS), the tests' lower.
 */
export function createFolderIndex({ store, file, options, targets = async () => null, logger = console, scope = () => true, version = () => store.structure?.() ?? null, limits = {} }) {
  const key = ++serial;
  const skip = new Set(); // paths a worker died over
  let mine = null; // the worker this index is told to
  let started = false;
  let closed = false;
  let at; // the version told last
  let listing = null;
  let listed = 0; // how long telling the documents took (ms)
  let soon = null;
  let touched = new Set(); // ids told by the watcher, not yet passed on
  let everything = false;
  let kept = null; // once its worker was ended with everything read: { except: ids told of since }
  let facts = { documents: 0, pending: 0, reads: 0 };
  let read = 0; // the documents read by workers before this one
  const searched = () => store.list().filter((doc) => scope(doc));

  const index = {
    warn: (text) => logger.warn?.(text),
    async need({ docs, doc, links }) {
      if (docs) return docs.map(([id, relative, format]) => {
        try {
          return options({ id, path: relative, format });
        } catch (error) {
          index.warn(`[gallery] ${relative}: ${error.message}`);
          return {};
        }
      });
      let late;
      const named = Promise.resolve(targets(links, { id: doc[0], path: doc[1], format: doc[2] })).catch((error) => index.warn(`[gallery] ${doc[1]}: ${error.message}`));
      const value = await Promise.race([named, new Promise((resolve) => {
        late = setTimeout(resolve, NAMED_MOST);
        late.unref?.();
      })]);
      clearTimeout(late);
      return value;
    },
    state(now) {
      facts = now;
    },
    busy: () => facts.pending > 0 || listing !== null || touched.size > 0 || everything,
    /** Its worker is ended: the next takes the database as it is, but for what is told until then. */
    left() {
      kept = { except: new Set() };
      gone();
    },
    died(relative) {
      if (relative) skip.add(relative);
      const more = facts.pending > 0;
      gone();
      if (more && !closed) setTimeout(() => void tell().catch(() => {}), 1000).unref?.();
    },
  };
  function gone() {
    mine = null;
    at = undefined;
    read += facts.reads;
    facts = { ...facts, reads: 0 };
  }

  function pass() {
    if (!mine || (!touched.size && !everything)) return;
    mine.post(everything ? { type: "touch", key, all: true } : { type: "touch", key, ids: [...touched] });
    if (touched.size && !everything) facts = { ...facts, pending: Math.max(1, facts.pending) };
    touched = new Set();
    everything = false;
  }
  // The folder's documents told, a slice at a time, the server given its turn between them.
  async function list(to) {
    const now = version();
    if (now !== null && now === at) return;
    at = now;
    const began = performance.now();
    const docs = store.list();
    const number = ++serial;
    for (let from = 0; from === 0 || from < docs.length; from += SLICE) {
      if (from) await turn();
      if (mine !== to) return;
      const part = [];
      for (const doc of docs.slice(from, from + SLICE)) {
        const where = store.fileOf && !store.root ? store.fileOf(doc.id) : null;
        part.push(doc.path, doc.id, doc.format, scope(doc) ? 0 : 1, where);
      }
      to.post({ type: "docs", key, turn: number, first: from === 0, last: from + SLICE >= docs.length, docs: part });
    }
    listed = performance.now() - began;
  }
  /** The worker with this folder's documents as they are now, or null: closed, or no worker to be had. */
  async function tell() {
    if (closed) return null;
    started = true;
    host ??= startHost(logger);
    if (!host) return null;
    if (mine !== host) {
      mine = host;
      at = undefined;
      mine.indexes.set(key, index);
      mine.post({ type: "open", key, file, root: store.root ?? "", limits, skip: [...skip], kept: kept && { except: [...kept.except] } });
      kept = null;
    }
    const to = mine;
    pass();
    // (One telling at a time; what changed while it went on is told by another.)
    while (listing) await listing;
    if (mine === to && !closed) await (listing = list(to).finally(() => {
      listing = null;
    }));
    return mine === to && !closed ? to : null;
  }
  // The documents changed (a file come, gone or renamed): told soon, the many of a burst at once.
  function tellSoon() {
    if (soon || closed || !mine) return;
    soon = setTimeout(() => {
      soon = null;
      if (mine) void tell().catch((error) => logger.warn?.(`[gallery] search: ${error.message}`));
    }, Math.max(50, listed * 10));
    soon.unref?.();
  }
  /** `message` asked of the worker; asked again of another one where it died, null where those did too. */
  async function ask(message) {
    for (let tries = 0; tries < 3; tries += 1) {
      const to = await tell();
      if (!to) return null;
      try {
        const answer = await to.ask({ ...message, key });
        if (answer.facts?.documents !== undefined) facts = pick(answer.facts);
        return answer;
      } catch (error) {
        if (!error?.ended) throw error;
      }
    }
    return null;
  }
  const pick = ({ documents, pending, reads }) => ({ documents, pending, reads });

  return {
    /**
     * Where `words` occur: { results: [{ doc (its id, path, format), title (the page's big title), titled (the words in it), count,
     * hits }], pending, and only where it is so: unread, cloud, room, named, more, looking }. Waits at most `wait` ms for the read to go
     * on. A document not read yet is found by its file's name alone, and so are: `unread` (①), those the last read could not read (no
     * access, gone meanwhile; not `pending`); `cloud`, those only in the cloud, which reading would download; `room`, those past what the
     * search keeps of a folder; `named`, those whose words cannot be written (a full disk) — each how many. `more`: more documents hold
     * them than are answered (the worker's LIMITS.most, the best by title, then by how often). `asker`: who asks (a search panel): its
     * question before, of other words, is given up, and one that takes long is answered with what was found so far (`looking`: it goes on,
     * and is asked again). Without one the answer is whole. `unsure`: files may have changed that nobody named (./folder-look.mjs): each file
     * found is looked at before it is answered, one not as it was read left out and read again (`changed`: how many), those a slow disk
     * said nothing of in time (the worker's LIMITS.check) answered as they were read (`unlooked`: how many; asked again, it goes on with them).
     */
    async search(words, { wait = 0, asker = null, unsure = false } = {}) {
      const answer = await ask({ type: "ask", words, wait, asker, unsure });
      if (answer) {
        const { documents, reads, ...rest } = answer.facts;
        return { results: answer.results.map(([id, relative, format, title, titled, count, hits]) => ({ doc: { id, path: relative, format }, title, titled, count, hits })), pending: 0, ...rest };
      }
      if (closed) return { results: [], pending: 0 };
      // No worker: by the names (asked again where another may do better: `pending`).
      const lower = words.toLowerCase();
      const docs = searched();
      const results = docs.filter((doc) => stemOf(doc.path).toLowerCase().includes(lower)).slice(0, 200);
      return { results: results.map((doc) => ({ doc: { id: doc.id, path: doc.path, format: doc.format }, title: stemOf(doc.path), titled: true, count: 0, hits: [] })), pending: died.length < DIED_MOST ? docs.length : 0, named: docs.length };
    },
    /** Document `docId`'s file changed (or went): read again at the next search, or now when the index is built. */
    touch(docId) {
      if (kept) kept.except.add(docId);
      if (!mine) return;
      if (!touched.size && !everything) setImmediate(pass);
      touched.add(docId);
      tellSoon();
    },
    /** Every document's file looked at again (a folder read again whole): those changed read again. */
    touchAll() {
      kept = null;
      if (!mine) return;
      if (!touched.size && !everything) setImmediate(pass);
      everything = true;
      tellSoon();
    },
    /** How far the read is: { documents, read }. */
    progress() {
      if (started) return { documents: facts.documents, read: facts.documents - facts.pending };
      return { documents: searched().length, read: 0 };
    },
    /** How many documents' files were read so far (C1: none of a format hidden; the tests'). */
    get reads() { return read + facts.reads; },
    /** Resolves once everything told so far is read (the tests', and the scale probe's). */
    async build() {
      await ask({ type: "ask", words: null, wait: null, asker: null });
    },
    /** Its database closed, what was read kept (on Windows only then can it be taken away). */
    async close() {
      if (closed) return;
      closed = true;
      clearTimeout(soon);
      const to = mine;
      mine = null;
      if (!to) return;
      await to.ask({ type: "close", key }).catch(() => {});
      to.indexes.delete(key);
    },
  };
}

/** The worker ended now, as IDLE ms after the last search (the tests'): resolves once it is gone. */
export async function endWorker() {
  await host?.end();
}

/**
 * What a cache keeps in `directory` (the search's cache/search, the cards' cache/facts) of the folders with these ids taken away: those taken
 * off the sidebar, their runtimes closed (Windows takes no database away while it is open). Added again, a folder is read again.
 */
export async function forgetIndexes(directory, ids) {
  const gone = new Set(ids);
  if (!gone.size) return;
  const names = await fs.readdir(directory).catch(() => []);
  await Promise.all(names.filter((name) => gone.has(name.split(".")[0])).map((name) => fs.rm(path.join(directory, name), { force: true, maxRetries: 3 }).catch(() => {})));
}

import { createHash } from "node:crypto";
import { getHeapStatistics } from "node:v8";
import { MessageChannel, SHARE_ENV, Worker, receiveMessageOnPort } from "node:worker_threads";
import { currentCatalog } from "../../shared/component-catalog.mjs";
import { escapeAttribute } from "../../shared/escape.mjs";
import { plainView } from "../text/index.mjs";
import { blockPlaces } from "./note-places.mjs";
import { hashText, lineEnding } from "./parse.mjs";
import { REFUSALS as WRITE_REFUSALS } from "./put.mjs";

// A Markdown file read and written within a bound (md-parse-bound, 2026-12-12; docs/folders.md "A file too costly to read"):
// the Markdown format's adapter as the server and the commands load it (src/formats/registry.mjs), each of its jobs (the view,
// a save's put, the property table's write, gallery check's and a relink's reads) run in a worker thread of its own
// (./markdown-worker.mjs, its jobs ./bounded-jobs.mjs) while this thread waits on a flag they share (Atomics.wait, then the
// answer taken off the port: receiveMessageOnPort), so that every caller stays as synchronous as it was; but a save's put
// (putLater: md-async-put, 2026-12-16), a card's read (peekText) and the notes' check (noteCheckIn), which this thread waits on
// none of, their answers taken as messages while it serves the rest. A card's read of a long file has a worker of its own (APART), so that no
// page and no save waits behind one. A job is held to a
// time (limitOf: so much for a job and so much more for each MB of the file), the worker to a heap (HEAP); past either the
// worker is ended (the next job starts another) and the file is one too costly to read: its view is its text as it is, read
// only (costlyView: the page of a plain text file, ../text/index.mjs plainView, with a line saying why on top, which the folder
// page's module puts the words in: data-folder-banner="md-costly"), a write of it is refused ("costly"), and so is every job
// of that very text for COSTLY_FOR after (no file waited for twice). A server reading a file micromark takes minutes over
// (emphasis nested ten thousand deep: a minute for 64 KB; a paragraph of 2 MB of emphasis: 30 s) or one whose trees outgrow
// the heap answers within the limit and goes on, every other file as before. What a job answers is plain data: a view's
// blocks without their maps of each character (bounded-jobs.mjs lightView), never its trees; put runs where the view it
// writes from was made (the worker keeps a few views and parses: bounded-jobs.mjs), its `removed` sent there and back.
// The worker ends after IDLE with nothing to do, sooner if it has served only cards; while someone has Gallery open (keepWarm)
// one waits instead, its modules loaded and its code run once: the first file read by a new worker waited 330 ms for that.
// A view the worker made within its time is a page this thread then makes (the edit map, the page's HTML parsed and served:
// src/server/folder-runtime.mjs editorPage), held to no time and no heap but this thread's: a view weighing more than pageMost
// (bounded-jobs.mjs weightOf: its units, its text blocks, a hundredth of its HTML) is answered as a file too large to edit (costlyView again,
// its line saying so: data-folder-banner="md-large"), and a write whose file would weigh more is refused ("large", the file as
// it was). A write past its time is refused once ("slow"): the file is not then one too costly to read (only a read says that).

/** How long a job may take (ms): `base` for any, `perMB` more for each MB of the file's text (GALLERY_MARKDOWN_LIMIT: one number of ms for every job, the tests'). */
export const LIMITS = Object.freeze({ view: Object.freeze({ base: 5000, perMB: 3000 }), write: Object.freeze({ base: 8000, perMB: 8000 }) });
/** What a worker that has not loaded yet is given on top of its first job's time (ms). */
const STARTUP = 3000;
/**
 * The worker's heap: V8's own for this machine, the one the server's thread has (a quarter of its memory, some 4 GB at most), so
 * that a file that would have run the server out of memory ends the worker instead, and every file the server read before is
 * read as it was (a 2 MB table's save, the most of the ordinary shapes, needs more than 2 GB: md-parse-bound's measures). A
 * process started with --max-old-space-size (NODE_OPTIONS too) gives its worker that heap instead: V8's flags are the whole
 * process's.
 */
const HEAP = Object.freeze({});
// (GALLERY_MARKDOWN_HEAP: another heap in MB, the tests' of a worker that runs out of it, in a process started without that flag.)
// `heapMost`: this thread's own (boundHeap): the search's worker reads files nobody asked to see, within less.
let heapMost = null;
/** The heap (MB) of a worker this thread starts from now on. */
export function boundHeap(most) {
  heapMost = most;
}
const heapOf = () => {
  const most = Number(process.env.GALLERY_MARKDOWN_HEAP || heapMost || NaN);
  return Number.isFinite(most) && most >= 16 ? { maxOldGenerationSizeMb: most, maxYoungGenerationSizeMb: Math.min(64, Math.max(4, Math.floor(most / 8))) } : HEAP;
};
const IDLE = 5 * 60_000;
const CARD_IDLE = 15_000;
/**
 * A card's read (peekText) of a text of more characters than this is made in a worker apart from the pages': a job begun is ended by nothing
 * but its limit, and a page opened, or a save, meanwhile waited for it (call's drain), this thread with it: notes of 120 to 400 KB read for the
 * home page's cards held a small page's opening up for 270 ms, 800 at most, where it takes 40 (0.5.4). One this short takes some 30 ms, and
 * goes with the pages': no other worker started for the few words of a note just written.
 */
const APART = 16_000;
// Keep the ordinary worker hot, but do not pin a large parsing heap for five minutes after
// the last save. The port is idle then and a later job can reconstruct its view from the text.
const LARGE_HEAP = 256 * 2 ** 20;
const LARGE_IDLE = 60_000;
// A worker kept for the next file (keepWarm) is another one once its heap has grown past this (a new one's is some 30 MB).
const WARM_HEAP = 64 * 2 ** 20;
/** How long a text found too costly is answered so at once (ms), and how many are remembered. */
const COSTLY_FOR = 10 * 60_000;
const COSTLY_MOST = 100;

/** Why a write is refused: put.mjs's, a file too costly to read or too large to edit, and a write past its time. */
export const REFUSALS = {
  ...WRITE_REFUSALS,
  costly: "the file takes Gallery too long to read or too much memory, or is too large to edit: shown read only",
  large: "the file written would be too large to edit (its page weighs more than pageMost): not written, the file as it was",
  slow: "the write took longer than its limit: not written this time, the file as it was",
};

const fixed = () => {
  const value = Number(process.env.GALLERY_MARKDOWN_LIMIT);
  return Number.isFinite(value) && value > 0 ? value : null;
};
/** The time a job of `kind` ("view": a read; "write") may take on a text of `characters` (ms). */
export function limitOf(kind, characters) {
  const one = fixed();
  if (one !== null) return one;
  const { base, perMB } = LIMITS[kind] ?? LIMITS.view;
  return Math.round(base + (perMB * characters) / 1_000_000);
}

/**
 * How much of a page this thread makes of a view (the review of md-parse-bound, 2026-12-12): a view's weight (bounded-jobs.mjs
 * weightOf: its units, its text blocks and a hundredth of its HTML's characters, weighed in the worker) at most
 * `most`, and `perMB` for each MB (MiB) of this thread's heap. Making the page of a view (editorPage: the edit service's read,
 * its edit map, the page's HTML parsed and served) took this machine 0.07 to 0.11 ms of this thread for each of its weight, and
 * up to 11 KB of its heap at the peak (a heap of 1.5 GB: `- x` 192 KB, 49,103 items, weight 116,000: 9.5 s, 1.25 GB; a table of
 * 768 KB, 78,244 cells, weight 96,000: 9.4 s, 1.2 GB; `- x` 512 KB, a table of 1.95 MB ran the process out of memory: the progress
 * file's numbers). `most`: some 15 s at most here, past every ordinary file of 2 MB (a list's 137,000, mixed 115,000, HTML blocks
 * 138,000); `perMB`: the peak some half of the heap (a heap of 4 GB, this machine's V8's own, 171,000: `most` it is; of 2 GB,
 * a computer of 8 GB, 89,000; the tests' 1.5 GB, 69,000). GALLERY_MARKDOWN_PAGE: another `most`, the tests'.
 */
export const PAGE = Object.freeze({ most: 150_000, perMB: 40 });
/** The weight a view's page may have in this thread (PAGE). */
export function pageMost() {
  const given = Number(process.env.GALLERY_MARKDOWN_PAGE);
  if (Number.isFinite(given) && given > 0) return given;
  return Math.min(PAGE.most, Math.floor((getHeapStatistics().heap_size_limit / 2 ** 20) * PAGE.perMB));
}

// ---------- the worker ----------

// The lanes, a worker each while it has something to do, one job in flight in each: the pages', the saves', the commands' and the short reads'
// of the cards (`pages`), and the cards' long reads (APART). `held`: { lane, worker, port, flag, idle, online, pending, cardsOnly }, or null.
const pages = { held: null };
const cards = { held: null };
let serial = 0;
const counts = { started: 0, ended: 0, died: 0, costly: 0 }; // the tests': workers started, ended at the limit, seen ended of themselves (out of memory), texts found too costly

function stop(why = "stop", lane = pages) {
  const { held } = lane;
  lane.held = null;
  if (!held) return;
  held.pending?.finish(null);
  clearTimeout(held.idle);
  held.port.close();
  held.worker.removeAllListeners("exit");
  void held.worker.terminate().catch(() => {});
  if (why === "limit") counts.ended++;
  if (why === "died") counts.died++;
}

function start(lane = pages) {
  const { port1, port2 } = new MessageChannel();
  const flag = new Int32Array(new SharedArrayBuffer(8));
  // Of the process's own flags, none of V8's heap (a worker refuses them: its heap is HEAP) nor an --eval's alone (as
  // ../web-html/parse-pool.mjs), and none at all where the worker refuses another of them (a V8 flag: --expose-gc); the
  // process's environment shared (the folders' roots a test sets after it started).
  const execArgv = process.execArgv.filter((flag) => !/^--(input-type|max-old-space-size|max-semi-space-size|max-young-generation-size|stack-size|title|expose[-_]gc)(=|$)/.test(flag));
  const options = { workerData: { port: port2, flag }, transferList: [port2], resourceLimits: heapOf(), env: SHARE_ENV };
  let worker;
  try {
    worker = new Worker(new URL("./markdown-worker.mjs", import.meta.url), { ...options, execArgv });
  } catch (error) {
    if (error?.code !== "ERR_WORKER_INVALID_EXEC_ARGV") throw error;
    worker = new Worker(new URL("./markdown-worker.mjs", import.meta.url), { ...options, execArgv: [] });
  }
  worker.unref();
  port1.unref();
  // An error of its own (out of memory) is told after the job it ended has been answered so (the flag never set): nothing more.
  worker.on("error", () => {});
  const made = { lane, worker, port: port1, flag, idle: 0, online: false, pending: null, cardsOnly: true };
  worker.on("exit", () => {
    if (lane.held === made) stop("died", lane);
  });
  // Told once this thread has waited no more since the worker started (a job of a server that has answered since): from then
  // on a worker ended while this thread waits (out of memory) is seen within DEAD_CHECK (gone, below) and not at the limit.
  worker.once("online", () => {
    made.online = true;
  });
  counts.started++;
  lane.held = made;
  return made;
}

let wanted = null; // whether a Markdown file may be opened any moment (keepWarm)

/**
 * A worker kept ready while `open()` says someone has Gallery open (src/server/app-routes.mjs: its workbench pages): started
 * now, before the first file is asked for, its modules loaded and a small sample read (./markdown-worker.mjs), so that the
 * first Markdown file opened, and the first after IDLE, are read as the ones after them are (28 KB: 330 ms of waiting for the
 * worker, 10 without). One that has read much is ended as it is without this, another taking its place (WARM_HEAP).
 */
export function keepWarm(open) {
  wanted = open;
  if (!pages.held && open()) warm();
}
function warm() {
  const held = start();
  held.port.postMessage({ warm: true });
  idle(held, { heap: 0 });
}

function send(op, args, limit, { card = false, lane = pages } = {}) {
  const held = lane.held ?? start(lane);
  if (!card) held.cardsOnly = false;
  clearTimeout(held.idle);
  const id = ++serial;
  const seen = Atomics.load(held.flag, 0);
  const loading = Atomics.load(held.flag, 1) !== 1;
  held.port.postMessage({ id, op, args });
  const until = performance.now() + limit + (loading ? STARTUP : 0);
  return { held, id, seen, until };
}

// A cache eviction is ordered behind any current write on the same port. It never opens a
// worker, changes its idle deadline, or takes a place in the request/answer protocol.
export function releasePage(doc) {
  if (doc) pages.held?.port.postMessage({ release: doc });
}

function idle(held, message) {
  const delay = held.cardsOnly ? CARD_IDLE : message.heap >= LARGE_HEAP ? LARGE_IDLE : IDLE;
  held.idle = setTimeout(() => {
    if (held.lane.held !== held) return;
    const open = held.lane === pages && Boolean(wanted?.());
    if (open && message.heap < WARM_HEAP) return idle(held, message); // as good as a new one
    stop("stop", held.lane);
    if (open) warm();
  }, delay);
  held.idle.unref?.();
}

// The answer to the one job in flight, or null if it passed its deadline or the worker died.
function receive({ held, id, seen, until }) {
  for (;;) {
    const got = receiveMessageOnPort(held.port);
    if (got?.message?.id === id) {
      idle(held, got.message);
      return got.message;
    }
    const left = until - performance.now();
    if (left <= 0) break;
    if (gone(held)) {
      const last = receiveMessageOnPort(held.port);
      if (last?.message?.id === id) return last.message;
      stop("died", held.lane);
      return null;
    }
    Atomics.wait(held.flag, 0, seen, Math.ceil(held.online ? Math.min(left, DEAD_CHECK) : left));
  }
  stop("limit", held.lane);
  return null;
}

// One worker for the pages and one job in flight there, including while the home page reads a folder. A
// synchronous Markdown request takes over waiting for that one reply (on its original
// deadline) before posting its own. It never waits behind the rest of the folder.
function call(op, args, limit) {
  const pending = pages.held?.pending;
  if (pending) pending.drain();
  return receive(send(op, args, limit));
}

// Job `op` sent once no other is in flight (as peekText's), its answer taken as a message (background): this thread waits on
// none of it, and a synchronous job of its own meanwhile takes over waiting for it first (call's drain), on its deadline. Its
// message, or null past its deadline or with the worker ended (as receive's).
async function later(op, args, limit) {
  while (pages.held?.pending) await pages.held.pending.done;
  return background(send(op, args, limit));
}

function background(job) {
  const { held, until } = job;
  let resolve;
  const done = new Promise((answer) => { resolve = answer; });
  const finish = (message) => {
    clearTimeout(timer);
    held.port.off("message", answered);
    held.port.unref();
    held.pending = null;
    resolve(message);
  };
  const answered = (message) => {
    idle(held, message);
    finish(message);
  };
  const drain = () => {
    const message = receive(job);
    if (message) finish(message); // stop() settled it otherwise
  };
  const timer = setTimeout(drain, Math.ceil(until - performance.now()));
  held.pending = { done, finish, drain };
  held.port.once("message", answered);
  return done;
}

// Whether worker `held`, online, has ended: the idle time of its event loop reads -1 once its thread has stopped (node's
// Worker::LoopIdleTime; node 24's worker.js passes it on, an older one gives all naught), and never while it runs (its loop
// started before it was online).
const DEAD_CHECK = 100;
function gone(held) {
  if (!held.online) return false;
  const use = held.worker.performance.eventLoopUtilization();
  return use.idle < 0 || use.idle + use.active === 0;
}

const answerOf = (message) => {
  if (message.ok) return message.value;
  const error = new Error(message.error?.message ?? "the Markdown worker failed");
  error.name = message.error?.name ?? "Error";
  throw error;
};

// ---------- texts too costly ----------

// A text too costly to read ({ at, limit }: a read of it past its time or the worker's heap), or too large to edit ({ at, weight,
// most }: its view weighs more than pageMost).
const costly = new Map(); // text's hash -> { at, limit } | { at, weight, most }
const keyOf = (text) => createHash("sha256").update(String(text)).digest("base64url");
function costlyOf(text, key = keyOf(text)) {
  const found = costly.get(key);
  if (!found) return null;
  if (Date.now() - found.at <= COSTLY_FOR) return found;
  costly.delete(key);
  return null;
}
function markCostly(key, why) {
  costly.delete(key);
  costly.set(key, { at: Date.now(), ...why });
  counts.costly++;
  while (costly.size > COSTLY_MOST) costly.delete(costly.keys().next().value);
  return costly.get(key);
}
// Job `op` of `text` within the time `kind` and its size give it (`limit`: another): its answer ({ value }), { costly } (the text found too
// costly to read now or within COSTLY_FOR before; one too large to edit for a job of its page: `page`, a view's or a write's),
// or { slow } (a write past its time: refused this once, nothing remembered of the text, for a write's time says nothing of a
// read's; a machine busy for a moment, or a write that adds much, the review of md-parse-bound).
function bounded(text, op, args, kind, { page = false, limit = limitOf(kind, text.length) } = {}) {
  const key = keyOf(text);
  const known = costlyOf(text, key);
  if (known && (known.limit !== undefined || page)) return { costly: known, key };
  return outcome(call(op, args, limit), kind, limit, key);
}
// bounded()'s answers, this thread waiting on none of the job (later: md-async-put, 2026-12-16).
async function boundedLater(text, op, args, kind, { page = false, limit = limitOf(kind, text.length) } = {}) {
  const key = keyOf(text);
  const known = costlyOf(text, key);
  if (known && (known.limit !== undefined || page)) return { costly: known, key };
  return outcome(await later(op, args, limit), kind, limit, key);
}
function outcome(message, kind, limit, key) {
  if (!message) return kind === "write" ? { slow: { limit }, key } : { costly: markCostly(key, { limit }), key };
  return { value: answerOf(message), key };
}

const nameOf = (file) => String(file ?? "").replace(/^.*[\\/]/, "").replace(/\.(?:md|markdown|mdown|mkd)$/i, "");
/**
 * The view of Markdown file `file` (its BOM and all) too costly to read (`costly`: { limit }) or too large to edit ({ weight,
 * most }): its page that of a plain text file (its name the big title, its text in a <pre> no one edits) with the line saying
 * why on top (data-folder-banner: "md-costly" with its seconds, "md-large"), no unit and no block, and what a view says of its
 * file ({ bom, eol, finalNewline, hash }, its Markdown), `costly` set ({ limit } or { weight, most }).
 */
export function costlyView(file, options = {}, { limit, weight, most } = {}) {
  const { doc = "", name = "", lang = "zh-CN", dialect = {} } = options;
  const text = String(file ?? "");
  const bom = text.startsWith("﻿");
  const md = bom ? text.slice(1) : text;
  const title = nameOf(name);
  const large = weight !== undefined;
  const line = large
    ? `<div data-folder-banner="md-large"></div>`
    : `<div data-folder-banner="md-costly" data-folder-limit="${escapeAttribute(String(Math.round((limit ?? 0) / 1000)))}"></div>`;
  const page = plainView(text, { doc, name: title, lang, format: "markdown" }).text
    .replace("<pre ", '<pre contenteditable="false" ')
    .replace("</header>\n", () => `</header>\n${line}\n`);
  return {
    text: page, ids: [], units: [], blocks: [], title: { text: title, source: "file", start: -1, end: -1 }, frontMatter: null, headings: [],
    file: { bom, eol: lineEnding(md), finalNewline: /(?:\r\n|\n|\r)$/.test(md), hash: hashText(md) }, md,
    stats: { units: 0, raw: {}, atoms: {}, texts: 0, aligned: 0, imprecise: [], hidden: 0 }, options: { doc, name, lang, dialect }, notes: [],
    costly: large ? { weight, most } : { limit: limit ?? 0 },
  };
}

// ---------- the adapter ----------

/**
 * The view of Markdown file `file` (index.mjs view's, its blocks light: bounded-jobs.mjs lightView), or costlyView's: of a file
 * too costly to read, or of one whose view weighs more than pageMost (the worker answers its weight alone, the view never sent).
 * `options.keep`: false for a read kept nowhere (the search's: wordsLater, which holds nobody).
 */
export function view(file, options = {}) {
  const { keep = true, ...rest } = options ?? {};
  const text = String(file ?? "");
  const out = bounded(text, "view", { text, options: rest, keep, most: pageMost() }, "view", { page: true });
  if (out.costly) return costlyView(text, rest, out.costly);
  if (out.value.large) return costlyView(text, rest, markCostly(out.key, out.value.large));
  return out.value;
}

/** A card needs only the HTML, never a page's edit map. Let the server answer other
 * requests while reading it, and leave no trees of unopened files in the worker. */
export const peekText = async (text, options = {}) => (await wordsLater(text, { ...options, apart: text.length > APART })).text;

/** view()'s `text` and `title` alone (a card's, the search's), kept nowhere, this thread waiting on none of the read. `most`: the weight
 * its page may have, pageMost of the thread that makes it (the search's worker, src/server/search-worker.mjs, is told the server's). `apart`:
 * in the cards' own worker (APART). */
export async function wordsLater(text, { most = pageMost(), apart = false, ...options } = {}) {
  const lane = apart ? cards : pages;
  while (lane.held?.pending) await lane.held.pending.done;
  const key = keyOf(text);
  const known = costlyOf(text, key);
  if (known) return costlyView(text, options, known);
  const limit = limitOf("view", text.length);
  const job = send("view", { text, options, keep: false, most, textOnly: true }, limit, { card: true, lane });
  const message = await background(job);
  const view = message && answerOf(message);
  if (view && !view.large) return view;
  return costlyView(text, options, markCostly(key, view?.large ?? { limit }));
}

// The catalog of blocks a write is read under, by a number the worker knows it by (one read again there when it changes).
const catalogs = new WeakMap();
let catalogSerial = 0;
const catalogOf = () => {
  const catalog = currentCatalog();
  if (!catalogs.has(catalog)) catalogs.set(catalog, ++catalogSerial);
  return catalogs.get(catalog);
};

const refusal = (reason) => Object.freeze({ refused: Object.freeze([Object.freeze({ block: null, unit: null, reason })]) });
const REFUSED = refusal("costly");
const SLOW = refusal("slow");

/**
 * The time a write of file `current` from its view `before` to the page's text `result` may take (ms): a write's of the file and
 * what the page's text grew by, a Markdown file growing by no more than the HTML of its view does (put's work is the file it
 * writes: a block pasted into a small file, a table of 60,000 rows, took 9 to 21 s, past the 8 s of the small file; the review
 * of md-parse-bound, 2026-12-12).
 */
export const writeLimitOf = (current, before, result) => limitOf("write", current.length + Math.max(0, result.length - before.text.length));

/**
 * put.mjs put, in the worker (`options.removed`, the caller's Map, read there and set here): a file too costly to read or too
 * large to edit refused ("costly"), a write whose file would weigh more than pageMost too ("large", the worker's), and one past
 * its time (writeLimitOf) refused this once ("slow").
 */
export function put(current, before, result, options = {}) {
  if (before?.costly) return REFUSED;
  if (result === before.text) return { file: current, view: null, changes: [], normalized: [], tier: 0 };
  const store = options.removed ?? null;
  return putAnswer(bounded(current, "put", putArgs(current, before, result, store), "write", { page: true, limit: writeLimitOf(current, before, result) }), store);
}

/**
 * put()'s, this thread waiting on none of it (md-async-put, 2026-12-16: a save of a Markdown file of 1 MB held the server's one
 * thread some 1.4 s of the worker's put, every other request, a split view's other pane's, another file's, waiting with it): a
 * promise of the very answer put() gives, the job sent once no other is in flight and its answer taken as a message (later),
 * `removed` read when it is asked and set once it is answered, a file too costly, a write too large and one past its time (the
 * worker ended at its deadline or of itself) refused as put() refuses them. A synchronous job of this thread's meanwhile (a view,
 * the property table's write) takes over waiting for it first, on its deadline, as for any job in flight (call's drain).
 */
export async function putLater(current, before, result, options = {}) {
  if (before?.costly) return REFUSED;
  if (result === before.text) return { file: current, view: null, changes: [], normalized: [], tier: 0 };
  const store = options.removed ?? null;
  return putAnswer(await boundedLater(current, "put", putArgs(current, before, result, store), "write", { page: true, limit: writeLimitOf(current, before, result) }), store);
}
// What the worker's put is sent (the view `before` by what names it, `removed` the caller's entries as they are now), and what
// its answer is here (`removed` the entries it set, in the caller's Map).
const putArgs = (current, before, result, store) => ({ current, before: { text: before.text, ids: before.ids, options: before.options, file: before.file }, result, removed: store ? [...store] : [], catalog: catalogOf(), most: pageMost() });
function putAnswer(out, store) {
  if (out.costly) return REFUSED;
  if (out.slow) return SLOW;
  const { removed = [], ...answer } = out.value;
  if (store) for (const [id, entry] of removed) store.set(id, entry);
  return answer;
}

/** properties.mjs editProperties, in the worker; a file too costly to read or too large to edit refused ("costly"), a write past its time ("slow", this once). */
export function editProperties(file, op, extra = {}) {
  const out = bounded(String(file ?? ""), "properties", { file, op, extra }, "write", { page: true });
  return out.costly ? { refused: "costly" } : out.slow ? { refused: "slow" } : out.value;
}

/**
 * gallery check's reading of Markdown file `text`: { findings, references, headings, large } (bounded-jobs.mjs check; `large`:
 * { weight, most } when its view weighs more than pageMost, its page then read only), or { costly } (too costly to read).
 */
export function checkMarkdown(text, options = {}, dialect = {}) {
  const out = bounded(String(text ?? ""), "check", { text, options, dialect, most: pageMost() }, "view");
  return out.costly ? { costly: out.costly } : out.value;
}

/** The headings of Markdown file `text`'s view, or null for a file too costly. */
export function headingsOf(text, options = {}) {
  const out = bounded(String(text ?? ""), "headings", { text, options }, "view");
  return out.costly ? null : out.value;
}

/**
 * What a link's `#…` may name in Markdown file `text`'s view: { headings (as headingsOf's), blocks (the block ids it names,
 * ./block-ids.mjs: a vault's `#^id`) }, or null for a file too costly.
 */
export function anchorsOf(text, options = {}) {
  const out = bounded(String(text ?? ""), "anchors", { text, options }, "view");
  return out.costly ? null : out.value;
}

/** The links and pictures Markdown file `text` names: { bom, references (check.mjs referencesOf's, each with its `source`; `html`: its pieces of HTML too, `spaced`: the addresses with a space that make no link), front (its front matter's { kind, start, end }, or null: a vault's links in it are read by src/server/folder-relink.mjs) }, or null for a file too costly. */
export function referencesIn(text, dialect = {}, { html = false, spaced = false } = {}) {
  const out = bounded(String(text ?? ""), "references", { text, dialect, html, spaced }, "view");
  return out.costly ? null : out.value;
}

/**
 * The places of Markdown file `text`'s notes (note-places.mjs notePlaces: the lines of the .md each is on, exact or its blocks'
 * whole), worked out in the worker on the view of `text` with `options` (the very options its page's view was read with: the view
 * the worker keeps, its map and all, which never comes here) within a read's time: { places, whole: false }. Past that time, the
 * job failing, or a file too costly to read, each note's blocks' lines of `light` (its view as this thread has it, light:
 * blockPlaces), { places, whole: true }; the text is not then remembered as too costly (its view was read within its time: the
 * notes' job is no read of the file), only the worker ended at the limit. `items`, `states`: a check's (shared/annotations.mjs
 * checkAnnotations); `texts`: id -> a unit's text as the check read it, of the notes' blocks (optional).
 */
export function notePlacesIn(text, options, { items = [], states = null, texts = null, version = "" } = {}, light = null) {
  const value = String(text ?? "");
  const whole = () => ({ places: blockPlaces({ view: light ?? {}, items, states, version }), whole: true });
  if (items.length === 0) return { places: {}, whole: false };
  if (light?.costly || costlyOf(value)) return whole();
  const message = call("notePlaces", { text: value, options, items, states, texts, version }, limitOf("view", value.length));
  return message?.ok ? { places: message.value, whole: false } : whole();
}

/**
 * The blocks a selection of a Markdown file's source is in (note-places.mjs sourceUnits: offsets of `view.md`), on a light view as
 * this thread has it (its units and ids, no map): the blocks whose texts, as the check read them, sourceAnchorIn is given.
 */
export { sourceUnits } from "./note-places.mjs";

/**
 * The check of Markdown file `text`'s notes after a write (md-notes-bound; docs/folders.md "Notes on a Markdown file"): its page's
 * units (src/editor/source/report-units.mjs reportUnits of `html`, the text its pages see; none given: its view's own, the view
 * of `text` with `options` the worker keeps), checkAnnotations of the notes `items` against them (`keep`, `searchAll`) and the
 * lines of each (note-places.mjs notePlaces, of file version `version`), one job in the worker (bounded-jobs.mjs noteCheck) that
 * this thread does not wait on (as peekText's: a job of a page's own in the meantime waits for it, on its own time, as for any
 * job in flight). Within a read's time of `text`: a promise of { items, changed, places (Map), waiting (Set), states (Map),
 * units (report-units.mjs unitsNamed's: those the caller reads), lines (the places by id, or null where notePlaces failed: each
 * keeps the lines it had) }; past that time or the worker's heap ("slow"), the job failing ("failed"), or a file too costly to
 * read ("costly"): { unchecked }, the text not then remembered as too costly (the notes' job is no read of the file: as
 * notePlacesIn), only the worker ended at the limit. `light`: its view as this thread has it.
 */
export async function noteCheckIn(text, options, { html = null, items = [], keep = [], searchAll = false, version = "" } = {}, light = null) {
  const value = String(text ?? "");
  if (light?.costly || costlyOf(value)) return { unchecked: "costly" };
  while (pages.held?.pending) await pages.held.pending.done;
  const job = send("noteCheck", { text: value, options, html, items, keep, searchAll, version, catalog: catalogOf() }, limitOf("view", value.length));
  const message = await background(job);
  if (!message) return { unchecked: "slow" };
  if (!message.ok) return { unchecked: "failed" };
  const { places, waiting, states, ...rest } = message.value;
  return { ...rest, places: new Map(places), waiting: new Set(waiting), states: new Map(Object.entries(states)) };
}

/**
 * A selection of Markdown file `text`'s source (offsets `start` to `end` of its text without its byte order mark) as a note's anchor
 * (note-places.mjs sourceAnchor, in the worker on the view of `text` with `options`, its page's), or { reason }: "none" (no block's
 * words), "costly" (a file too costly to read: shown as its text, where no note is made), "slow" (past a read's time). `texts`: id
 * -> a unit's text as the check read it, of the blocks note-places.mjs sourceUnits names (optional).
 */
export function sourceAnchorIn(text, options, { start, end, texts = null } = {}) {
  const value = String(text ?? "");
  if (costlyOf(value)) return { reason: "costly" };
  const message = call("noteAnchor", { text: value, options, start, end, texts }, limitOf("view", value.length));
  return message ? answerOf(message) : { reason: "slow" };
}

// ---------- a file shown as its text: its notes (md-notes-raw) ----------

/**
 * How long the notes of a file shown as its text are looked for in it (ms): `base`, `perMB` more for each MB of the file, `most`
 * at most, its worker's start on top (GALLERY_MARKDOWN_RAW_LIMIT: one number of ms, the tests').
 */
export const RAW_LIMIT = Object.freeze({ base: 5000, perMB: 500, most: 60_000 });
// Its heap: a window of the file at a time (bounded-jobs.mjs RAW_WINDOW), whatever its size.
const RAW_HEAP = Object.freeze({ maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 32 });
const RAW_IDLE = 15_000;
const rawCounts = { started: 0, ended: 0, died: 0 };
let rawHeld = null; // { worker, port, idle }
let rawLine = Promise.resolve(); // one scan at a time

const rawLimitOf = (size) => {
  const given = Number(process.env.GALLERY_MARKDOWN_RAW_LIMIT);
  if (Number.isFinite(given) && given > 0) return given;
  return Math.min(RAW_LIMIT.most, Math.round(RAW_LIMIT.base + (RAW_LIMIT.perMB * Math.max(0, Number(size) || 0)) / 1_000_000)) + STARTUP;
};
function stopRaw(why = "stop") {
  const held = rawHeld;
  rawHeld = null;
  if (!held) return;
  clearTimeout(held.idle);
  held.port.close();
  held.worker.removeAllListeners("exit");
  void held.worker.terminate().catch(() => {});
  if (why === "limit") rawCounts.ended++;
  if (why === "died") rawCounts.died++;
}
// A worker of its own (./markdown-worker.mjs, its job bounded-jobs.mjs rawPlaces), apart from the one a file is read and written
// in: a scan of a file of 20 MB is never a job this thread's synchronous ones wait behind (call's drain), and no view or parse of
// that worker's is let go for it.
function startRaw() {
  const { port1, port2 } = new MessageChannel();
  const flag = new Int32Array(new SharedArrayBuffer(8));
  const execArgv = process.execArgv.filter((flag) => !/^--(input-type|max-old-space-size|max-semi-space-size|max-young-generation-size|stack-size|title|expose[-_]gc)(=|$)/.test(flag));
  const options = { workerData: { port: port2, flag }, transferList: [port2], resourceLimits: RAW_HEAP, env: SHARE_ENV };
  let worker;
  try {
    worker = new Worker(new URL("./markdown-worker.mjs", import.meta.url), { ...options, execArgv });
  } catch (error) {
    if (error?.code !== "ERR_WORKER_INVALID_EXEC_ARGV") throw error;
    worker = new Worker(new URL("./markdown-worker.mjs", import.meta.url), { ...options, execArgv: [] });
  }
  worker.unref();
  port1.unref();
  worker.on("error", () => {});
  const made = { worker, port: port1, idle: 0 };
  worker.on("exit", () => {
    if (rawHeld === made) stopRaw("died");
  });
  rawCounts.started++;
  rawHeld = made;
  return made;
}
function scanRaw(file, items, size) {
  const held = rawHeld ?? startRaw();
  clearTimeout(held.idle);
  const id = ++serial;
  return new Promise((resolve) => {
    let timer = null;
    const done = (answer) => {
      clearTimeout(timer);
      held.port.off("message", answered);
      held.worker.off("exit", died);
      held.port.unref();
      resolve(answer);
    };
    const answered = (message) => {
      if (message?.id !== id) return;
      held.idle = setTimeout(() => rawHeld === held && stopRaw(), RAW_IDLE);
      held.idle.unref?.();
      done(message.ok ? message.value : { unchecked: "failed" });
    };
    const died = () => done({ unchecked: "failed" });
    timer = setTimeout(() => {
      if (rawHeld === held) stopRaw("limit");
      done({ unchecked: "slow" });
    }, rawLimitOf(size));
    held.port.on("message", answered);
    held.worker.once("exit", died);
    held.port.postMessage({ id, op: "rawPlaces", args: { file, items } });
  });
}

/**
 * The notes `items` of a Markdown file shown as its text (A6: past 2 MB, too slow or too heavy to read; docs/folders.md "Notes on
 * a Markdown file"), looked for in file `file` (its path; `size` its bytes, what its time is reckoned by: RAW_LIMIT): read a window
 * of its lines at a time in a worker of its own (bounded-jobs.mjs rawPlaces: never held whole, never a view of it made), this
 * thread waiting on none of it, one scan at a time. A promise of { places (note-places.mjs rawPlaces's, by id: found once, the
 * lines it spans, `raw`; else its place as kept, `stale` unless of the file's version now), version (the file's now), bytes },
 * { encoding: true } (a byte that is not UTF-8), { missing: true } (no file there), or { unchecked } ("slow": past its time, the
 * worker ended; "failed": the worker failed or ran out of its heap).
 */
export function rawPlacesIn(file, { items = [], size = 0 } = {}) {
  const run = rawLine.then(() => scanRaw(String(file ?? ""), items, size));
  rawLine = run.catch(() => {});
  return run;
}

/** The tests': how many workers the scans of files shown as their text started, were ended at their limit or seen ended of themselves; `reset` forgets them, and ends the worker. */
export function rawState({ reset = false } = {}) {
  const state = { ...rawCounts, running: rawHeld !== null };
  if (reset) {
    stopRaw();
    Object.assign(rawCounts, { started: 0, ended: 0, died: 0 });
  }
  return state;
}

/** The tests': how many workers started, were ended by a limit or were seen ended of themselves, how many texts were found too costly; `reset` forgets them, and ends the worker. */
export function boundedState({ reset = false } = {}) {
  const state = { ...counts, running: pages.held !== null, apart: cards.held !== null, remembered: costly.size };
  if (reset) {
    stop();
    stop("stop", cards);
    costly.clear();
    Object.assign(counts, { started: 0, ended: 0, died: 0, costly: 0 });
  }
  return state;
}

/** The probes': the heap the worker uses now (MB, V8's own count of it; none running: null). */
export async function workerHeap() {
  const { held } = pages;
  if (!held || typeof held.worker.getHeapStatistics !== "function") return null;
  const stats = await held.worker.getHeapStatistics().catch(() => null);
  return stats ? Math.round(stats.used_heap_size / 2 ** 20) : null;
}

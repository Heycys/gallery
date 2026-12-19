import { Worker } from "node:worker_threads";
import { EDIT_MOST } from "./projection.mjs";
import { REFUSALS, depthOf } from "./put.mjs";

// Where a plain web page is parsed for its words' editing (docs/folders.md
// "Editing a plain page's words"): a worker of its own (./web-parse.mjs) for each folder (a lane: its jobs one after another,
// each held to PARSE_TIME and the worker's heap to PARSE_HEAP). A job past either ends its lane's worker (the lane's next starts
// another) and is answered as a page too costly to parse (`costly`), never a server that stops answering: parse5's work on a
// page is bounded by ../../shared/guarded-parse.mjs (its tokenizer counting each tag's attributes, its tree adapter), and what a
// page slips past them by this. A lane of its own for each folder (MF-5b's review, its eighth: one worker for all, a page that
// ran to its time held every other page's open and write behind it, of any folder): a slow page holds its own folder's at most.
// A lane stopped after IDLE with nothing to do.
//   projectInWorker(bytes, { lane })  the page read for editing and its frame's table (web-parse.mjs project); `lane` its folder id
//   planInWorker(ctx, operations)     the web-html adapter's planEdit (src/formats/registry.mjs: the DocumentService's commit asks
//                                     it): `operations` the folder runtime's { settled, edits } (never a page's: the runtime made
//                                     them of a message it checked, `settled` its own detection of the file), the file read
//                                     strictly from ctx.source, planned in the worker (put.mjs planTextEdit), in the lane of
//                                     ctx.place's folder

/** How long one parse may take (ms): an ordinary page of 2 MB is read in under a second (MF-5a: 0.3–0.85 s). */
export const PARSE_TIME = 8000;
/** The worker's heap: a page of 2 MB at most, its trees bounded by CLONES_MOST and DEPTH_MOST. */
const PARSE_HEAP = { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 64 };
const IDLE = 60_000;

const lanes = new Map(); // lane key -> { worker, serial, idleTimer, chain, pending: id -> { resolve, timer } }
const started = { count: 0 }; // the tests': how many workers were started

const laneOf = (key) => {
  let lane = lanes.get(key);
  if (!lane) {
    lane = { key, worker: null, serial: 0, idleTimer: 0, chain: Promise.resolve(), pending: new Map() };
    lanes.set(key, lane);
  }
  return lane;
};

function stop(lane) {
  const stopping = lane.worker;
  lane.worker = null;
  if (!stopping) return;
  stopping.removeAllListeners();
  stopping.on("error", () => {});
  void stopping.terminate();
}

function start(lane) {
  // Of the process's own flags, none an --eval's string alone takes (as src/transfer/jobs.mjs), and none of V8's heap or the
  // process's (a worker refuses them all: its heap is PARSE_HEAP; a test run with --max-old-space-size started none before).
  const execArgv = process.execArgv.filter((flag) => !/^--(input-type|max-old-space-size|max-semi-space-size|max-young-generation-size|stack-size|title)(=|$)/.test(flag));
  const made = new Worker(new URL("./web-parse.mjs", import.meta.url), { resourceLimits: PARSE_HEAP, execArgv });
  started.count += 1;
  lane.worker = made;
  made.on("message", ({ id, result, error }) => {
    const job = lane.pending.get(id);
    if (!job) return;
    lane.pending.delete(id);
    clearTimeout(job.timer);
    job.resolve(error ? { failed: error.message } : { result });
  });
  const fail = (why) => {
    if (lane.worker !== made) return;
    lane.worker = null;
    for (const job of lane.pending.values()) {
      clearTimeout(job.timer);
      job.resolve({ failed: why });
    }
    lane.pending.clear();
  };
  made.on("error", (error) => fail(error?.message ?? "error"));
  made.on("exit", (code) => fail(`exit ${code}`));
}

function idle(lane) {
  clearTimeout(lane.idleTimer);
  lane.idleTimer = setTimeout(() => {
    if (lane.pending.size > 0) return;
    stop(lane);
    if (lanes.get(lane.key) === lane) lanes.delete(lane.key);
  }, IDLE);
  lane.idleTimer.unref?.();
}

/**
 * Job `type` with `payload` run in lane `lane`'s worker (a folder's id; "" for none), after the ones asked of that lane before
 * it: { result }, or { timedOut: true } (past `time` ms: the worker ended), or { failed } (the worker died: its heap, an error).
 */
export function runParse(type, payload, { time = PARSE_TIME, lane: key = "" } = {}) {
  const lane = laneOf(String(key ?? ""));
  const run = () => new Promise((resolve) => {
    clearTimeout(lane.idleTimer);
    if (!lane.worker) start(lane);
    const id = ++lane.serial;
    const timer = setTimeout(() => {
      if (!lane.pending.has(id)) return;
      lane.pending.delete(id);
      stop(lane);
      resolve({ timedOut: true });
    }, time);
    lane.pending.set(id, { resolve, timer });
    lane.worker.ref(); // a job pending keeps the process
    lane.worker.postMessage({ id, type, payload });
  }).finally(() => {
    if (lane.pending.size > 0) return;
    lane.worker?.unref(); // nothing to wait for: the process may end
    idle(lane);
  });
  const done = lane.chain.then(run, run);
  lane.chain = done.catch(() => {});
  return done;
}

const costly = { ok: false, reason: "costly" };

/** Page `bytes` (a Uint8Array, at most EDIT_MOST) read for editing in the worker (web-parse.mjs project), or { ok: false, reason }. */
export async function projectInWorker(bytes, options = {}) {
  if (!(bytes instanceof Uint8Array)) return { ok: false, reason: "encoding" };
  if (bytes.length > EDIT_MOST) return { ok: false, reason: "large" };
  const answer = await runParse("project", { bytes }, options);
  if (answer.timedOut || answer.failed) return costly;
  return answer.result;
}

const refuse = (reason, unit = null) => ({ refused: [{ block: null, unit, reason, message: REFUSALS[reason] }] });

/** The web-html adapter's planEdit (above): a units plan or { refused }. */
export async function planInWorker(ctx, operations, options = {}) {
  const source = ctx?.source;
  if (!source || typeof source.text !== "function") return refuse("operation");
  if (!operations || typeof operations !== "object" || !Array.isArray(operations.edits)) return refuse("operation");
  if (Number(source.size) > EDIT_MOST) return refuse("large");
  let text;
  try {
    text = await source.text();
  } catch {
    return refuse("encoding");
  }
  const answer = await runParse("plan", { text, edits: operations.edits, settled: operations.settled === true, depth: depthOf(ctx?.place) }, { lane: ctx?.place?.folderId ?? "", ...options });
  if (answer.timedOut || answer.failed) return refuse("costly");
  return answer.result;
}

/**
 * Where a plain page's 批注 (`anchors`: [{ quote, prefix, suffix, hint }], an element's or an area's with its `target`, its
 * `element` and whether its hint is of this version, `fresh`: W5) are in its file's text `text` (web-parse.mjs places,
 * ./notes.mjs sourcePlaces), in the worker of lane `lane`: [{ line, column, offset, occurrence?, of?, moved?, scripted?,
 * readdressed? } | { ambiguous } | { unread } (an element of a tag the page has too many of to check) | null] in their order, or null (the page not read: past EDIT_MOST, too costly to parse, the worker past its time).
 */
export async function placesInWorker(text, anchors, options = {}) {
  if (typeof text !== "string" || text.length > EDIT_MOST || !Array.isArray(anchors)) return null;
  if (anchors.length === 0) return [];
  const sent = ({ quote, prefix, suffix, hint, target, element, fresh }) => ({ quote, prefix, suffix, hint: hint ?? null, ...(target === "element" || target === "area" ? { target, element, fresh: fresh === true } : {}) });
  const answer = await runParse("places", { text, anchors: anchors.map(sent) }, options);
  return answer.result?.places ?? null;
}

/**
 * What words selected in a plain page's live preview (`anchor`: { quote, prefix, suffix, hint }) are in its file `bytes` and
 * whether they edit there (W3: web-parse.mjs target, ./target.mjs webTarget), in the worker of lane `lane`: webTarget's answer,
 * or { editable: false, reason: "large" | "costly" }.
 */
export async function targetInWorker(bytes, anchor, options = {}) {
  if (!(bytes instanceof Uint8Array)) return { editable: false, reason: "encoding" };
  if (bytes.length > EDIT_MOST) return { editable: false, reason: "large" };
  const answer = await runParse("target", { bytes, anchor }, options);
  if (answer.timedOut || answer.failed || !answer.result) return { editable: false, reason: "costly" };
  return answer.result;
}

/** The tests': how many workers were started so far, whether any (or lane `lane`'s) runs, and every lane stopped now. */
export const poolFacts = (lane = null) => ({ started: started.count, running: lane === null ? [...lanes.values()].some((each) => Boolean(each.worker)) : Boolean(lanes.get(lane)?.worker), lanes: lanes.size });
export const stopPool = () => {
  for (const lane of lanes.values()) {
    clearTimeout(lane.idleTimer);
    stop(lane);
  }
  lanes.clear();
};

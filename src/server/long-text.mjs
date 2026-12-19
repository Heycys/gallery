import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { ANSWER_MOST, RENDER_MS } from "../shared/long-text.mjs";

// The Markdown of a JSONL's long string, made safe HTML for the data viewer's reading panel (MF-10, docs/folders.md "Reading
// long words"): src/formats/markdown/snippet.mjs in a worker thread (none of the process's own flags passed: a V8 option such
// as --max-old-space-size is one a worker refuses) that ends when a request takes longer than `timeout` (the parser has corners
// that take seconds on words made to; the server's loop is never one of them). Its heap is held to HEAP only when the process
// was started without --max-old-space-size or --max-heap-size (NODE_OPTIONS too): such a flag is the whole process's, and the
// worker's heap is then the flag's (MF-10's second look), so what bounds a text is snippet.mjs's own counting (the HTML it
// makes, the nodes, parse5's elements: past its most refused, never built), the heap only a second bound. One request at a
// time (the next ones wait their turn, a few at most); a request whose page went away (`signal`: the route's, aborted when the
// connection closes) leaves the line at once if it is waiting, and its worker is ended if it is running (MF-10's review: six
// requests a page had given up on ran 4 s each after it, every other one meanwhile `busy`). The answers of the last texts are
// kept by their hash, and so, for a minute, are the texts that failed (a timeout it had most of the request's time for, past
// the stack, too large): asked again, the same answer at once, no worker. One answer carries `most` bytes at most (ANSWER_MOST
// or less: what the page still takes in), counted as the answer's JSON carries them: a text whose HTML does not fit in what is
// left of it is `room`.
//   render(texts, { signal, most }) -> [{ html } | { error: "timeout" | "deep" | "large" | "room" | "failed" | "busy" |
//                                "cancelled" }, …] one for each text, in order

const HEAP = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 };
const WAITING_MOST = 6;
const KEPT_MOST = 64;
const KEPT_CHARS = 16_000_000;
const FAILED_MOST = 256;
const FAILED_MS = 60_000;
// The part of a request's time a text must have had to itself to be remembered as one that takes too long.
const BLAME = 0.75;

// `script`: the worker's module (a test's own, to take a known time over each text).
export function createLongText({ timeout = RENDER_MS, answerMost = ANSWER_MOST, failedFor = FAILED_MS, script = new URL("./long-text-worker.mjs", import.meta.url) } = {}) {
  const kept = new Map(); // hash -> html
  const failed = new Map(); // hash -> { error, until }
  let keptChars = 0;
  const queue = []; // the requests waiting their turn: { start }
  let running = false;

  const hashOf = (text) => createHash("sha256").update(text).digest("hex");
  const keep = (hash, html) => {
    if (kept.has(hash)) return;
    kept.set(hash, html);
    keptChars += html.length;
    for (const [oldest, old] of kept) {
      if (kept.size <= KEPT_MOST && keptChars <= KEPT_CHARS) break;
      kept.delete(oldest);
      keptChars -= old.length;
    }
  };
  const remember = (hash, error) => {
    failed.delete(hash);
    failed.set(hash, { error, until: Date.now() + failedFor });
    for (const oldest of failed.keys()) {
      if (failed.size <= FAILED_MOST) break;
      failed.delete(oldest);
    }
  };
  // What is known of the text of hash `hash`: { html } kept, { error } of a failure not yet forgotten, or null.
  const known = (hash) => {
    if (kept.has(hash)) return { html: kept.get(hash) };
    const failure = failed.get(hash);
    if (failure && failure.until > Date.now()) return { error: failure.error };
    if (failure) failed.delete(hash);
    return null;
  };

  // The texts `texts` made in a worker that is ended after `timeout`, or when `signal` aborts: { out (an array of { html } |
  // { error }), tried (for each, whether its own words made the error: those it answered, and the one the worker was on when
  // it was ended if that one had the most of the time to itself; those after it were never tried) }.
  function work(texts, signal) {
    return new Promise((resolve) => {
      const out = texts.map(() => ({ error: "timeout" }));
      const tried = texts.map(() => false);
      let next = 0; // the text the worker is on
      let since = null; // when the worker began it (it had read its modules and took the texts, or answered the one before it)
      let done = false;
      let worker;
      const finish = (why) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        worker?.terminate();
        // The time is the request's: the text it ran out on is to blame only when it had most of it (MF-10's second look: a
        // text that took 3 s before it left a fine one 1 s, remembered as a timeout for a minute). One not to blame is
        // answered `timeout` now and tried again by the next request; one that alone takes longer is remembered then.
        if (why === "timeout" && next < texts.length && since !== null && Date.now() - since >= timeout * BLAME) tried[next] = true;
        if (why === "fell" && next < texts.length) {
          out[next] = { error: "failed" };
          tried[next] = true;
        }
        for (let at = next; at < texts.length; at++) {
          if (why === "cancelled") out[at] = { error: "cancelled" };
          else if (why === "fell" && at > next) out[at] = { error: "failed" };
        }
        resolve({ out, tried });
      };
      const cancel = () => finish("cancelled");
      const timer = setTimeout(() => finish("timeout"), timeout);
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        worker = new Worker(script, { resourceLimits: HEAP, execArgv: [] });
      } catch {
        for (let at = 0; at < out.length; at++) out[at] = { error: "failed" };
        next = texts.length;
        return finish("made");
      }
      worker.on("message", (message) => {
        if (message.began) {
          since = Date.now();
          return;
        }
        if (message.done) {
          next = texts.length;
          return finish("made");
        }
        out[message.at] = message.html === undefined ? { error: message.error ?? "failed" } : { html: message.html };
        tried[message.at] = true;
        next = message.at + 1;
        since = Date.now();
      });
      // A worker that fell (its heap, its stack): the text it was on says so (as do those it had not got to).
      worker.on("error", () => finish("fell"));
      worker.on("exit", () => finish("fell"));
      worker.postMessage({ id: 1, texts });
    });
  }

  // The worker's turn for one request after another.
  const turn = () => {
    if (running) return;
    const job = queue.shift();
    if (!job) return;
    running = true;
    job.start().finally(() => {
      running = false;
      turn();
    });
  };

  // `answers` as one answer carries them: in order, a text's HTML whose bytes in the answer (its JSON: a backslash two, a lone
  // surrogate six, MF-10's second look found answers of 7.7 MB counted as 3.9 by the bytes of the HTML) do not fit in what is
  // left of `most` (answerMost at most) is `room`.
  const fit = (answers, most) => {
    let room = Number.isFinite(most) ? Math.min(answerMost, Math.max(0, most)) : answerMost;
    return answers.map((answer) => {
      if (answer.html === undefined) return answer;
      const size = Buffer.byteLength(JSON.stringify(answer.html));
      if (size > room) return { error: "room" };
      room -= size;
      return answer;
    });
  };

  /**
   * Texts `texts` (strings) as HTML, each { html } or { error }; `signal`: the request's, aborted when its page went away;
   * `most`: the bytes of HTML the page still takes in (what is left of READ_MOST for its drawing; answerMost at most).
   */
  async function render(texts, { signal = null, most = answerMost } = {}) {
    const hashes = texts.map(hashOf);
    const answers = hashes.map(known);
    if (!answers.every(Boolean)) {
      if (signal?.aborted) return answers.map((answer) => answer ?? { error: "cancelled" });
      if (queue.length + (running ? 1 : 0) >= WAITING_MOST) return fit(answers.map((answer) => answer ?? { error: "busy" }), most);
      await new Promise((resolve) => {
        let started = false;
        const leave = () => {
          // Given up while waiting: never made, its place in the line freed at once.
          if (started) return;
          const place = queue.indexOf(job);
          if (place >= 0) queue.splice(place, 1);
          resolve();
        };
        const job = {
          start: async () => {
            started = true;
            signal?.removeEventListener("abort", leave);
            try {
              // The ones another request made (or failed) while this waited are not made again.
              const missing = [];
              hashes.forEach((hash, at) => {
                answers[at] ??= known(hash);
                if (!answers[at]) missing.push(at);
              });
              if (!missing.length || signal?.aborted) return;
              const { out, tried } = await work(missing.map((at) => texts[at]), signal);
              missing.forEach((at, index) => {
                const answer = out[index];
                answers[at] = answer;
                if (answer.html !== undefined) keep(hashes[at], answer.html);
                else if (tried[index] && answer.error !== "cancelled") remember(hashes[at], answer.error);
              });
            } finally {
              resolve();
            }
          },
        };
        signal?.addEventListener("abort", leave, { once: true });
        queue.push(job);
        turn();
      });
    }
    return fit(answers.map((answer, at) => answer ?? known(hashes[at]) ?? { error: signal?.aborted ? "cancelled" : "failed" }), most);
  }

  return { render };
}

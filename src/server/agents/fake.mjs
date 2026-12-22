import { appendFileSync, readFileSync } from "node:fs";
import { said } from "../../shared/i18n/index.mjs";

// The fake Agent tool (GALLERY_AGENTS=fake: every test environment, docs/testing.md): an adapter of ./providers.mjs's shape that
// starts no program and reaches no real session, its sessions and how each behaves described by GALLERY_AGENT_FAKE: a JSON text,
// or the path of a JSON file read again at each call (a scenario changes a session's working folder, or wakes one, by writing it).
//
//   { "listsSessions": true, "reportsCwd": true, "receipts": "query", "idempotent": false, "check": true, "available": true,
//     "log": "<a file the fake appends what it was given and what it did to, a JSON line each>",
//     "sessions": [{ "id", "title", "cwd", "updatedAt", "active", "awake", "behavior" }] }
//
// A session's behavior, a word or { steps: [[state, ms]…], delay, duplicate, silent, queue, lose, throw, refuse }:
//   "normal"        accepted, running, done, `delay` ms apart (20)
//   "duplicate"     each of those said twice (a receipt heard twice)
//   "silent"        those taken, none said (check() tells where it stands: a timeout that finds it)
//   "queue"         queued and said, nothing else until it wakes ("awake": true in the file, or wake(sessionId)): then it runs
//                   once and is done (a session that was not woken: the user's 8.3)
//   "lose"          the first send of each delivery never arrives (nothing taken, nothing said: check() finds none); `lose`: how many
//   "fail"          accepted, failed
//   "needs-input"   accepted, running, needs-input
//   "throw"         the send throws once it started ({ throw: "unsent" }: one that says nothing was handed over)
//   "handed-over"   accepted, and settled (nothing more will be heard: Antigravity's way); { settle: true } settles the last step
// A session with "elsewhere": true is refused by ready() (busy-elsewhere: Claude Code's session open in a terminal).
// A delivery it has is never done twice (`executed` counts the runs of each: a retry of one it has does nothing more), whatever the
// adapter says of itself (`idempotent`, which the service reads).

const NORMAL = (delay) => [["accepted", delay], ["running", delay], ["done", delay]];
const PRESETS = {
  normal: {},
  duplicate: { duplicate: true },
  silent: { silent: true },
  queue: { queue: true },
  lose: { lose: 1 },
  fail: { steps: [["accepted"], ["failed"]] },
  "needs-input": { steps: [["accepted"], ["running"], ["needs-input"]] },
  throw: { throw: "sent" },
  "handed-over": { steps: [["accepted"]], settle: true },
};

const behaviourOf = (written) => {
  const value = typeof written === "string" ? PRESETS[written] ?? {} : written && typeof written === "object" ? written : {};
  const delay = Number.isFinite(value.delay) ? Math.max(0, value.delay) : 20;
  const steps = Array.isArray(value.steps) ? value.steps.filter((step) => Array.isArray(step) && typeof step[0] === "string").map(([state, ms]) => [state, Number.isFinite(ms) ? ms : delay]) : NORMAL(delay);
  return { steps, duplicate: Boolean(value.duplicate), silent: Boolean(value.silent), queue: Boolean(value.queue), lose: Number.isInteger(value.lose) ? value.lose : 0, throw: typeof value.throw === "string" ? value.throw : null, settle: Boolean(value.settle) };
};

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new Error("aborted"));
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener?.("abort", () => { clearTimeout(timer); reject(new Error("aborted")); }, { once: true });
});

/**
 * The fake adapter: `config` its description (above) as an object, or `from` GALLERY_AGENT_FAKE's value (JSON, or a file's path).
 * Besides the adapter's own: wake(sessionId) (a queued delivery of it runs once), seen() ({ received: [{ delivery, sessionId, attempt,
 * text }], executed: { <delivery id>: runs } }), what the tests read.
 */
export function createFakeProvider({ config = null, from = undefined } = {}) {
  let inline = config;
  if (!inline && typeof from === "string" && from.trim().startsWith("{")) {
    try {
      inline = JSON.parse(from);
    } catch {
      inline = {};
    }
  }
  const file = !inline && typeof from === "string" && from.trim() ? from.trim() : null;
  const read = () => {
    if (inline) return inline;
    if (!file) return {};
    try {
      const value = JSON.parse(readFileSync(file, "utf8"));
      return value && typeof value === "object" ? value : {};
    } catch {
      return {};
    }
  };
  const first = read();
  const received = [];
  const executed = new Map(); // delivery id -> runs
  const held = new Map(); // delivery id -> { sessionId, state }
  const attempts = new Map(); // delivery id -> sends of it
  const sessionOf = (id) => (Array.isArray(read().sessions) ? read().sessions : []).find((each) => each && each.id === id) ?? null;
  const log = (entry) => {
    const to = read().log;
    if (typeof to !== "string" || !to) return;
    try {
      appendFileSync(to, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
    } catch {}
  };
  const run = (id, sessionId) => {
    executed.set(id, (executed.get(id) ?? 0) + 1);
    log({ event: "executed", delivery: id, sessionId });
  };
  // A queued delivery of `sessionId` woken: run once, done.
  const wake = (sessionId) => {
    for (const [id, entry] of held) {
      if (entry.sessionId !== sessionId || entry.state !== "queued") continue;
      run(id, sessionId);
      entry.state = "done";
    }
  };

  const adapter = {
    id: "fake",
    label: "Fake Agent",
    listsSessions: first.listsSessions !== false,
    reportsCwd: first.reportsCwd !== false,
    receipts: ["events", "query", "exit", "none"].includes(first.receipts) ? first.receipts : "query",
    idempotent: first.idempotent === true,
    startsPrograms: false,
    sessionId: /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/,
    available() {
      return read().available === false ? { ok: false, why: said("测试用的假 Agent 设成了不可用") } : { ok: true };
    },
    sessions() {
      const list = Array.isArray(read().sessions) ? read().sessions : [];
      return list.filter((each) => each && typeof each.id === "string").map((each) => ({ id: each.id, title: typeof each.title === "string" ? each.title : "", cwd: typeof each.cwd === "string" ? each.cwd : null, updatedAt: typeof each.updatedAt === "string" ? each.updatedAt : null, active: Boolean(each.active) }));
    },
    async *send({ delivery, text, sessionId, signal }) {
      const id = delivery.id;
      const attempt = (attempts.get(id) ?? 0) + 1;
      attempts.set(id, attempt);
      const behaviour = behaviourOf(sessionOf(sessionId)?.behavior);
      if (behaviour.lose >= attempt) return void log({ event: "lost", delivery: id, sessionId, attempt });
      received.push({ delivery: id, sessionId, attempt, text });
      log({ event: "received", delivery: id, sessionId, attempt, text });
      if (behaviour.throw) {
        throw Object.assign(new Error("the fake Agent broke off"), behaviour.throw === "unsent" ? { notSent: true } : {});
      }
      // One it has already: nothing done again, where it stands said.
      if (held.has(id)) {
        yield { state: held.get(id).state };
        return;
      }
      const entry = { sessionId, state: "sending" };
      held.set(id, entry);
      if (behaviour.queue) {
        entry.state = "queued";
        yield { state: "queued", receipt: { kind: "queue", ref: id } };
        return;
      }
      for (const [index, [state, ms]] of behaviour.steps.entries()) {
        await sleep(ms, signal);
        if (state === "running" && entry.state !== "running" && !executed.has(id)) run(id, sessionId);
        entry.state = state;
        if (behaviour.silent) continue;
        const event = { state, ...(state === "accepted" ? { receipt: { kind: "turn", ref: id } } : {}), ...(behaviour.settle && index === behaviour.steps.length - 1 ? { settled: true } : {}) };
        yield event;
        if (behaviour.duplicate) yield { ...event };
      }
    },
    ready({ sessionId }) {
      return sessionOf(sessionId)?.elsewhere === true ? { ok: false, reason: "busy-elsewhere", ...said("这个会话正开着（在终端里，或者在后台跑）：Gallery 不往开着的会话里另发一份。先复制批注，贴到那边") } : { ok: true };
    },
    check({ delivery }) {
      const now = read();
      if (now.check === false || adapter.receipts === "exit" || adapter.receipts === "none") return null;
      const entry = held.get(delivery.id);
      if (entry && entry.state === "queued" && sessionOf(entry.sessionId)?.awake === true) wake(entry.sessionId);
      return entry ? { found: true, state: entry.state } : { found: false };
    },
    wake,
    seen() {
      return { received: received.map((each) => ({ ...each })), executed: Object.fromEntries(executed) };
    },
  };
  return adapter;
}

import os from "node:os";
import path from "node:path";
import { said } from "../../shared/i18n/index.mjs";
import { galleryVersion } from "../../shared/preview-server.mjs";
import { argvFits, lastWords, notSent, runTool, startTool } from "./process.mjs";
import { findProgram } from "./programs.mjs";

// Codex (发送给 Agent, docs/workbench.md "Sending notes to an Agent"; the plan's 3.3): its app-server's JSON-RPC (newline-delimited
// JSON, the "jsonrpc" field left out as Codex does), on the daemon that runs already (`codex app-server proxy`, which joins its control
// socket), never one started here to write a session (two writers of one session's record: the desktop app's and ours).
//
//   sessions   thread/list on the daemon, or (none running) on a `codex app-server` of stdio started for the list alone and closed
//              after it: the threads whose working folder is the document's folder or one above it first (the cwd filter), then the
//              latest by their update; { id, title: name ?? preview, cwd, updatedAt, active }.
//   send       on the daemon: initialize (experimentalApi), thread/queue/add with the delivery's id as clientUserMessageId (queued),
//              thread/resume (the thread loaded there, its events ours), thread/queue/start (accepted; a thread that runs a turn
//              already takes it when that one ends: queued until then); a Codex with no queue: thread/resume and turn/start
//              (accepted). Its events then: turn/started, and the item/started of the delivery's own message, running;
//              thread/status/changed waiting on an approval or the user's input, needs-input; turn/completed, done (completed) or
//              failed (failed, interrupted). A request of Codex's (an approval) is never answered here: the reader's own Codex does.
//              Listened to IDLE_MS with nothing heard, LISTEN_MS at most: the service's watch asks (check) after that.
//              No daemon: `codex queue --thread <id> --message <words> --resume` (Codex's own command, which the AI 批注 extension
//              used too: the words an argument of their own, no shell), queued alone, as Codex wakes the session or not.
//   check      the daemon's, or a stdio app-server's started for it: thread/queue/list has it (its clientUserMessageId, or the
//              delivery's marker in its words): queued; a turn of thread/turns/list (or thread/read's) holds its message: as that
//              turn stands. found: false only when both were read.
//   idempotent not by Codex (turn/start's clientUserMessageId is not what it dedupes by), but a retry (the service's) asks first and
//              sends again only when neither the queue nor the thread has it, by the same id.

/** A Codex thread's id (a UUID: v7). */
export const CODEX_THREAD = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
/** How long each step may take (ms). */
/** The most of one JSON-RPC line read (a thread's turns read whole can be long): longer, it is not read, and the request times out. */
export const CODEX_LINE_MOST = 32 * 1024 * 1024;
export const CODEX_TIMES = Object.freeze({ connect: 8_000, request: 15_000, list: 25_000, check: 25_000, queueCommand: 60_000, idle: 30 * 60_000, listen: 2 * 3600_000 });

const words = (value, most = 200) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, most) : "");
const isoOf = (seconds) => (Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null);
/** Whether `text` carries delivery `id`'s marker (service.mjs deliveryMarker). */
export const markedBy = (text, id) => typeof text === "string" && typeof id === "string" && new RegExp(`Gallery (?:投递|delivery) ${id}(?![a-z2-7])`).test(text);
const inputMarked = (input, id) => Array.isArray(input) && input.some((part) => part && part.type === "text" && markedBy(part.text, id));
/** Whether a queued submission, or a turn's user message item, is the delivery `id`'s. */
const queuedIsMine = (queued, id) => Boolean(queued) && (queued.clientUserMessageId === id || inputMarked(queued.input, id));
const itemIsMine = (item, id) => Boolean(item) && item.type === "userMessage" && (item.clientId === id || inputMarked(item.content, id));

/** The folder and those above it (the thread list's cwd filter: a thread whose folder holds the document's). */
export function folderAndAbove(folder, platform = process.platform) {
  const join = platform === "win32" ? path.win32 : path.posix;
  const list = [];
  let at = join.resolve(folder);
  for (let index = 0; index < 32; index += 1) {
    list.push(at);
    const up = join.dirname(at);
    if (up === at) break;
    at = up;
  }
  return list;
}

/** A turn's state as a delivery's: `thread` its thread's status (waiting on the reader: needs-input). */
export function turnState(turn, threadStatus = null) {
  const waiting = threadStatus?.type === "active" && Array.isArray(threadStatus.activeFlags) && threadStatus.activeFlags.some((flag) => flag === "waitingOnApproval" || flag === "waitingOnUserInput");
  if (turn?.status === "completed") return "done";
  if (turn?.status === "failed" || turn?.status === "interrupted") return "failed";
  if (turn?.status === "inProgress") return waiting ? "needs-input" : "running";
  return "accepted";
}

/**
 * A JSON-RPC connection over tool `tool` (./process.mjs startTool's, its standard input open): { request(method, params, ms),
 * notify(method, params), next(ms) (the next message Codex sent that is no answer: a notification or a request of its own; null once
 * it closed, undefined when `ms` went by), close() }.
 */
export function rpcConnection(tool, { requestMs = CODEX_TIMES.request } = {}) {
  let next = 1;
  let closed = false;
  const pending = new Map();
  const messages = [];
  let waiting = null;
  const deliver = (item) => {
    if (waiting) {
      const resolve = waiting;
      waiting = null;
      resolve(item);
    } else messages.push(item);
  };
  void (async () => {
    for await (const line of tool.lines) {
      if (line.cut) continue;
      let message;
      try {
        message = JSON.parse(line.text);
      } catch {
        continue;
      }
      if (!message || typeof message !== "object" || Array.isArray(message)) continue;
      const answer = message.id !== undefined && message.id !== null && typeof message.method !== "string" && (Object.hasOwn(message, "result") || Object.hasOwn(message, "error"));
      if (answer) {
        const entry = pending.get(message.id);
        if (!entry) continue;
        pending.delete(message.id);
        clearTimeout(entry.timer);
        if (message.error) entry.reject(Object.assign(new Error(words(message.error?.message, 300) || "Codex refused it"), { rpc: true, code: message.error?.code ?? null }));
        else entry.resolve(message.result ?? null);
      } else if (typeof message.method === "string") deliver(message);
    }
    closed = true;
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(Object.assign(new Error("Codex closed the connection"), { closed: true }));
    }
    pending.clear();
    deliver(null);
  })();
  const send = (message) => tool.write(`${JSON.stringify(message)}\n`);
  return {
    request(method, params, ms = requestMs) {
      if (closed) return Promise.reject(Object.assign(new Error("Codex closed the connection"), { closed: true }));
      const id = next++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(Object.assign(new Error(`Codex did not answer ${method}`), { timedOut: true }));
        }, ms);
        timer.unref?.();
        pending.set(id, { resolve, reject, timer });
        send({ id, method, ...(params === undefined ? {} : { params }) });
      });
    },
    notify(method, params) {
      if (!closed) send({ method, ...(params === undefined ? {} : { params }) });
    },
    next(ms) {
      if (messages.length) return Promise.resolve(messages.shift());
      if (closed) return Promise.resolve(null);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (waiting === take) waiting = null;
          resolve(undefined);
        }, ms);
        timer.unref?.();
        const take = (item) => {
          clearTimeout(timer);
          resolve(item);
        };
        waiting = take;
      });
    },
    async close() {
      tool.end();
      const ended = await Promise.race([tool.exit.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), 2000).unref?.())]);
      if (!ended) await tool.stop();
    },
  };
}

/**
 * The Codex adapter. `env` (the server's: its PATH, the child's environment), `data` (the data folder: agent-programs.json), `platform`,
 * `home`, `times` (CODEX_TIMES', the tests' shorter ones): read when it is asked, never before.
 */
export function createCodexProvider({ env = undefined, data = undefined, platform = process.platform, home = undefined, times = {} } = {}) {
  const TIMES = { ...CODEX_TIMES, ...times };
  const envNow = () => env ?? process.env;
  const homeNow = () => home ?? os.homedir();
  const program = () => findProgram("codex", {
    names: platform === "win32" ? ["codex.exe", "codex.cmd"] : ["codex"],
    places: platform === "darwin" ? ["/Applications/Codex.app/Contents/Resources"] : [],
    ...(data ? { data } : {}), env: envNow(), platform, home: homeNow(),
  });

  // A connection initialized: to the daemon (`proxy`) or to a stdio app-server of its own (`stdio`, a list's or a check's alone).
  async function open(kind, { cwd = homeNow(), signal } = {}) {
    const found = program();
    if (!found.ok) throw notSent(found.why);
    const tool = startTool(found, kind === "proxy" ? ["app-server", "proxy"] : ["app-server"], { cwd, env: envNow(), signal, platform, lineMost: CODEX_LINE_MOST });
    const rpc = rpcConnection(tool, { requestMs: TIMES.request });
    try {
      await rpc.request("initialize", { clientInfo: { name: "gallery", title: "Gallery", version: galleryVersion }, capabilities: { experimentalApi: true, requestAttestation: false } }, TIMES.connect);
      rpc.notify("initialized");
      return rpc;
    } catch (error) {
      await rpc.close();
      throw Object.assign(error, { connectFailed: true });
    }
  }
  // The daemon's, else a stdio app-server's (only to read: a list, a check).
  async function reader(signal) {
    try {
      return await open("proxy", { signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      return open("stdio", { signal });
    }
  }
  // A step bounded by `ms`: its signal aborted (the program ended) once it is up.
  async function bounded(ms, step) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    timer.unref?.();
    try {
      return await step(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  async function turnsOf(rpc, threadId) {
    try {
      const page = await rpc.request("thread/turns/list", { threadId, limit: 30, sortDirection: "desc", itemsView: "full" });
      if (Array.isArray(page?.data)) return page.data;
    } catch {}
    try {
      const read = await rpc.request("thread/read", { threadId, includeTurns: true });
      if (Array.isArray(read?.thread?.turns)) return read.thread.turns.slice(-30);
    } catch {}
    return null;
  }
  async function statusOf(rpc, threadId) {
    try {
      return (await rpc.request("thread/read", { threadId, includeTurns: false }))?.thread?.status ?? null;
    } catch {
      return null;
    }
  }

  // The listen after a delivery was handed over (above): its events as a delivery's states.
  async function* listen(rpc, { threadId, delivery, turnId: given }) {
    let turnId = given ?? null;
    let state = turnId ? "accepted" : "queued";
    const began = Date.now();
    const say = (next, extra = {}) => {
      state = next;
      return { state: next, ...extra };
    };
    for (;;) {
      const left = TIMES.listen - (Date.now() - began);
      if (left <= 0) return;
      const message = await rpc.next(Math.min(TIMES.idle, left));
      if (!message) return; // closed, or nothing for so long: the service's watch asks from here on
      const params = message.params && typeof message.params === "object" ? message.params : {};
      if (params.threadId !== threadId) continue;
      if (message.id !== undefined && message.id !== null) {
        // A request of Codex's on this thread (an approval, a question): the reader's own Codex answers it.
        if (turnId && state !== "needs-input" && /approval|userinput|elicitation/i.test(message.method)) yield say("needs-input");
        continue;
      }
      switch (message.method) {
        case "item/started":
          if (itemIsMine(params.item, delivery.id)) {
            turnId ??= typeof params.turnId === "string" ? params.turnId : null;
            if (state !== "running") yield say("running", turnId ? { receipt: { kind: "turn", ref: turnId } } : {});
          }
          break;
        case "turn/started":
          if (turnId && params.turn?.id === turnId && state !== "running") yield say("running");
          break;
        case "thread/status/changed":
          if (turnId && (state === "running" || state === "needs-input" || state === "accepted") && params.status?.type === "active") {
            const next = turnState({ status: "inProgress" }, params.status);
            if (next !== state) yield say(next);
          }
          break;
        case "turn/completed":
          if (turnId && params.turn?.id === turnId) {
            const ended = turnState(params.turn);
            yield { state: ended, ...(ended === "failed" ? { detail: words(params.turn?.error?.message, 200) || params.turn?.status } : {}) };
            return;
          }
          break;
        default:
          break;
      }
    }
  }

  async function* byDaemon(rpc, { delivery, text, sessionId }) {
    const input = [{ type: "text", text, text_elements: [] }];
    let queuedId = null;
    let queued = false;
    try {
      const added = await rpc.request("thread/queue/add", { threadId: sessionId, input, clientUserMessageId: delivery.id });
      queued = true;
      queuedId = typeof added?.queuedSubmission?.id === "string" ? added.queuedSubmission.id : null;
      yield { state: "queued", receipt: { kind: "queue", ref: queuedId ?? delivery.id } };
    } catch (error) {
      // Not answered: whether it was queued is not known (unknown, the watch asks); refused: a Codex with no queue, turn/start below.
      if (!error.rpc) throw error;
    }
    if (queued) {
      try {
        await rpc.request("thread/resume", { threadId: sessionId, excludeTurns: true });
      } catch {
        return; // queued: it runs once Codex opens the session
      }
      let turnId = null;
      try {
        const started = await rpc.request("thread/queue/start", { threadId: sessionId, ...(queuedId ? { queuedSubmissionId: queuedId } : {}) });
        turnId = typeof started?.turn?.id === "string" ? started.turn.id : null;
        if (turnId) yield { state: "accepted" };
      } catch {
        // A turn runs already ("thread already has an active or pending turn"): the queue starts it after that one.
      }
      yield* listen(rpc, { threadId: sessionId, delivery, turnId });
      return;
    }
    try {
      await rpc.request("thread/resume", { threadId: sessionId, excludeTurns: true });
    } catch (error) {
      if (error.rpc) throw notSent(said("Codex 没有接上这个会话：{0}", error.message));
      throw error;
    }
    let started;
    try {
      started = await rpc.request("turn/start", { threadId: sessionId, input, clientUserMessageId: delivery.id });
    } catch (error) {
      if (error.rpc) throw notSent(said("Codex 没有收下：{0}", error.message));
      throw error;
    }
    const turnId = typeof started?.turn?.id === "string" ? started.turn.id : null;
    yield { state: "accepted", receipt: { kind: "turn", ref: turnId ?? delivery.id } };
    yield* listen(rpc, { threadId: sessionId, delivery, turnId });
  }

  async function* byQueueCommand(found, { text, cwd, sessionId, signal }) {
    const args = ["queue", "--thread", sessionId, "--message", text, "--resume"];
    if (!argvFits(found.command, [...found.args, ...args], platform)) throw notSent(said("要发的字太长，没有 Codex 的守护进程时只能从命令行交给它：少发几条，或者复制过去"));
    const out = await runTool(found, args, { cwd, env: envNow(), signal, timeoutMs: TIMES.queueCommand, platform });
    if (out.aborted) return;
    if (out.error) throw notSent(said("Codex 没有收下：{0}", out.error.message));
    if (out.timedOut) throw new Error("codex queue did not end in time");
    if (out.code !== 0) throw notSent(said("Codex 没有收下：{0}", lastWords(out.stderr) || lastWords(out.stdout) || `exit ${out.code}`));
    yield { state: "queued", detail: "queue-command", receipt: { kind: "queue", ref: null } };
  }

  return {
    id: "codex",
    label: "Codex",
    listsSessions: true,
    reportsCwd: true,
    receipts: "events",
    idempotent: true,
    startsPrograms: true,
    sessionId: CODEX_THREAD,
    available() {
      const found = program();
      return found.ok ? { ok: true, program: found.program } : { ok: false, why: found.why };
    },
    async sessions({ near = null, limit = 50 } = {}) {
      return bounded(TIMES.list, async (signal) => {
        const rpc = await reader(signal);
        try {
          const base = { limit: Math.min(100, Math.max(1, Number(limit) || 50)), sortKey: "updated_at", sortDirection: "desc" };
          const pages = [];
          if (near) {
            try {
              pages.push(await rpc.request("thread/list", { ...base, cwd: folderAndAbove(near, platform) }));
            } catch {}
          }
          pages.push(await rpc.request("thread/list", base));
          const seen = new Map();
          for (const page of pages) {
            for (const thread of Array.isArray(page?.data) ? page.data : []) {
              if (!thread || typeof thread.id !== "string" || seen.has(thread.id)) continue;
              seen.set(thread.id, { id: thread.id, title: words(thread.name) || words(thread.preview), cwd: typeof thread.cwd === "string" ? thread.cwd : null, updatedAt: isoOf(thread.updatedAt), active: thread.status?.type === "active" });
            }
          }
          return [...seen.values()];
        } finally {
          await rpc.close();
        }
      });
    },
    async *send({ delivery, text, cwd, sessionId, signal }) {
      const found = program();
      if (!found.ok) throw notSent(found.why);
      let rpc = null;
      try {
        rpc = await open("proxy", { cwd, signal });
      } catch (error) {
        if (signal?.aborted) return;
        if (!error.connectFailed) throw error;
      }
      if (!rpc) {
        yield* byQueueCommand(found, { text, cwd, sessionId, signal });
        return;
      }
      try {
        yield* byDaemon(rpc, { delivery, text, sessionId });
      } finally {
        await rpc.close();
      }
    },
    async check({ delivery, sessionId }) {
      try {
        return await bounded(TIMES.check, async (signal) => {
          const rpc = await reader(signal);
          try {
            let queue = null;
            try {
              const page = await rpc.request("thread/queue/list", { threadId: sessionId, limit: 100 });
              queue = Array.isArray(page?.data) ? page.data : null;
            } catch {}
            if (queue?.some((each) => queuedIsMine(each, delivery.id))) return { found: true, state: "queued" };
            const turns = await turnsOf(rpc, sessionId);
            if (turns === null) return null;
            const turn = turns.find((each) => Array.isArray(each?.items) && each.items.some((item) => itemIsMine(item, delivery.id)));
            if (!turn) return queue === null ? null : { found: false };
            const state = turnState(turn, turn.status === "inProgress" ? await statusOf(rpc, sessionId) : null);
            return { found: true, state, receipt: { kind: "turn", ref: typeof turn.id === "string" ? turn.id : null } };
          } finally {
            await rpc.close();
          }
        });
      } catch {
        return null;
      }
    },
  };
}

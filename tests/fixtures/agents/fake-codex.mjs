// A fake `codex` for tests/unit/agent-adapters.mjs (src/server/agents/codex.mjs): run by the adapter as Codex is (on Windows through
// an npm-style .cmd shim beside it, run by Node; elsewhere as the program itself), never the reader's own. What it does is read from
// the JSON file FAKE_AGENT_CONFIG names (its "codex" part, read again at each call); every call and what it was given is a line of
// JSON appended to FAKE_AGENT_LOG. Its queue and its turns are kept in the file "store" names, so that a check (another process)
// finds what a send left.
//
//   { "daemon": true,        `app-server proxy` joins a daemon (false: it says there is none and ends 1)
//     "initFails": false,    initialize refused
//     "queue": true,         thread/queue/* known (false: unknown, as an older Codex)
//     "busy": false,         thread/queue/start refused as a thread with a turn running; the queue starts it `drainMs` later
//     "turn": "complete",    complete | fail | needs-input (an approval asked, thread/status/changed) | silent (nothing more)
//     "queueCommandFails": false,
//     "padding": 0,           characters of a field more in thread/read's answer (a long line, as a long thread's turns read whole)
//     "threads": [{ id, name, preview, cwd, updatedAt, status }], "store": "<file>" }

import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
const config = () => {
  try {
    return JSON.parse(fs.readFileSync(process.env.FAKE_AGENT_CONFIG, "utf8")).codex ?? {};
  } catch {
    return {};
  }
};
const log = (entry) => {
  if (process.env.FAKE_AGENT_LOG) fs.appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify({ tool: "codex", pid: process.pid, argv: args, cwd: process.cwd(), ...entry })}\n`);
};
const cfg = config();
const load = () => {
  try {
    return JSON.parse(fs.readFileSync(cfg.store, "utf8"));
  } catch {
    return { queue: {}, turns: {}, next: 1 };
  }
};
const save = (store) => {
  if (cfg.store) fs.writeFileSync(cfg.store, JSON.stringify(store));
};
const nextId = (store, prefix) => `${prefix}-${store.next++}`;

if (args[0] === "--version") {
  process.stdout.write("codex-cli 0.0.0-fake\n");
  process.exit(0);
}

if (args[0] === "queue") {
  const thread = args[args.indexOf("--thread") + 1];
  const message = args[args.indexOf("--message") + 1];
  log({ event: "queue-command", thread, message });
  if (cfg.queueCommandFails) {
    process.stderr.write("error: thread not found\n");
    process.exit(3);
  }
  const store = load();
  (store.queue[thread] ??= []).push({ id: nextId(store, "q"), clientUserMessageId: `cli-${store.next}`, input: [{ type: "text", text: message, text_elements: [] }] });
  save(store);
  process.stderr.write("warning: could not resume the thread: no running daemon\n");
  process.exit(0);
}

if (args[0] === "app-server" && args[1] === "proxy" && !cfg.daemon) {
  log({ event: "no-daemon" });
  process.stderr.write("error: no app-server daemon is running\n");
  process.exit(1);
}
if (args[0] !== "app-server") {
  process.stderr.write(`fake codex: ${args.join(" ")}\n`);
  process.exit(2);
}

log({ event: "serve", daemon: args[1] === "proxy" });
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const loaded = new Set();
const answered = new Set();
const thread = (id) => (cfg.threads ?? []).find((each) => each.id === id) ?? null;
const later = (ms, step) => setTimeout(step, ms);

function startTurn(threadId, item) {
  const store = load();
  const turn = { id: nextId(store, "t"), status: "inProgress", items: [{ type: "userMessage", id: nextId(store, "i"), clientId: item.clientUserMessageId ?? null, content: item.input }] };
  (store.turns[threadId] ??= []).push(turn);
  save(store);
  log({ event: "executed", threadId, clientId: turn.items[0].clientId, text: item.input?.[0]?.text });
  later(10, () => {
    send({ method: "turn/started", params: { threadId, turn: { ...turn, items: [] } } });
    send({ method: "item/started", params: { threadId, turnId: turn.id, item: turn.items[0], startedAtMs: Date.now() } });
    const how = config().turn ?? "complete";
    const end = (status, error = null) => {
      const now = load();
      const kept = now.turns[threadId].find((each) => each.id === turn.id);
      kept.status = status;
      save(now);
      send({ method: "turn/completed", params: { threadId, turn: { ...turn, items: [], status, error } } });
    };
    if (how === "complete") later(20, () => end("completed"));
    else if (how === "fail") later(20, () => end("failed", { message: "the model broke off" }));
    else if (how === "needs-input") {
      later(20, () => {
        send({ method: "thread/status/changed", params: { threadId, status: { type: "active", activeFlags: ["waitingOnApproval"] } } });
        send({ id: 9001, method: "item/commandExecution/requestApproval", params: { threadId, turnId: turn.id, command: "rm -rf build" } });
      });
    }
  });
  return turn;
}

const handlers = {
  initialize() {
    if (config().initFails) throw { code: -32600, message: "experimentalApi is not supported" };
    return { userAgent: "fake/0", codexHome: "/fake", platformFamily: "unix", platformOs: "fake" };
  },
  "thread/list"(params) {
    const wanted = params?.cwd === undefined || params.cwd === null ? null : Array.isArray(params.cwd) ? params.cwd : [params.cwd];
    const data = (config().threads ?? []).filter((each) => !wanted || wanted.includes(each.cwd)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, params?.limit ?? 50);
    return { data: data.map((each) => ({ preview: "", name: null, status: { type: "notLoaded" }, ...each, turns: [] })), nextCursor: null, backwardsCursor: null };
  },
  "thread/queue/add"(params) {
    if (config().queue === false) throw { code: -32601, message: "unknown variant `thread/queue/add`" };
    if (!thread(params.threadId)) throw { code: -32600, message: "thread not found" };
    const store = load();
    const item = { id: nextId(store, "q"), input: params.input, clientUserMessageId: params.clientUserMessageId, responsesapiClientMetadata: null };
    (store.queue[params.threadId] ??= []).push(item);
    save(store);
    return { queuedSubmission: item };
  },
  "thread/queue/list"(params) {
    if (config().queue === false) throw { code: -32601, message: "unknown variant `thread/queue/list`" };
    if (!thread(params.threadId)) throw { code: -32603, message: `failed to read thread: no rollout found for thread id ${params.threadId}` };
    return { data: load().queue[params.threadId] ?? [], nextCursor: null };
  },
  "thread/resume"(params) {
    if (!thread(params.threadId)) throw { code: -32600, message: "thread not found" };
    loaded.add(params.threadId);
    return { thread: { ...thread(params.threadId), turns: [] } };
  },
  "thread/queue/start"(params) {
    if (!loaded.has(params.threadId)) throw { code: -32600, message: "resume the thread before starting a queued message" };
    if (config().busy) {
      later(config().drainMs ?? 100, () => {
        const store = load();
        const item = (store.queue[params.threadId] ?? []).shift();
        save(store);
        if (item) startTurn(params.threadId, item);
      });
      throw { code: -32600, message: "thread already has an active or pending turn" };
    }
    const store = load();
    const queue = store.queue[params.threadId] ?? [];
    const at = params.queuedSubmissionId ? queue.findIndex((each) => each.id === params.queuedSubmissionId) : 0;
    const [item] = queue.splice(Math.max(0, at), 1);
    save(store);
    if (!item) throw { code: -32600, message: "queued submission not found" };
    const turn = startTurn(params.threadId, item);
    return { turn: { ...turn, items: [], itemsView: "notLoaded" } };
  },
  "turn/start"(params) {
    if (!loaded.has(params.threadId)) throw { code: -32600, message: "thread not loaded" };
    const turn = startTurn(params.threadId, { input: params.input, clientUserMessageId: params.clientUserMessageId });
    return { turn: { ...turn, items: [] } };
  },
  "thread/turns/list"(params) {
    // As Codex 0.174: a thread this app-server has not loaded is refused (thread/read's turns are read instead).
    if (!loaded.has(params.threadId)) throw { code: -32600, message: `thread not loaded: ${params.threadId}` };
    return { data: [...(load().turns[params.threadId] ?? [])].reverse(), nextCursor: null, backwardsCursor: null };
  },
  "thread/read"(params) {
    const turns = load().turns[params.threadId] ?? [];
    const running = turns.some((each) => each.status === "inProgress");
    if (!thread(params.threadId)) throw { code: -32600, message: "thread not found" };
    return { padding: "x".repeat(config().padding ?? 0), thread: { ...thread(params.threadId), status: running && config().turn === "needs-input" ? { type: "active", activeFlags: ["waitingOnApproval"] } : { type: "idle" }, turns: params.includeTurns ? turns : [] } };
  },
};

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.id !== undefined && message.method === undefined) {
    answered.add(message.id);
    log({ event: "answered", id: message.id });
    return;
  }
  log({ event: "request", method: message.method, params: message.params ?? null, id: message.id ?? null });
  if (message.id === undefined) return; // a notification (initialized)
  const handler = handlers[message.method];
  if (!handler) return send({ id: message.id, error: { code: -32601, message: `unknown method ${message.method}` } });
  try {
    send({ id: message.id, result: handler(message.params ?? {}) });
  } catch (error) {
    send({ id: message.id, error: { code: error.code ?? -32603, message: error.message ?? String(error) } });
  }
}).on("close", () => {
  log({ event: "closed" });
  setTimeout(() => process.exit(0), 20);
});

import { said } from "../../shared/i18n/index.mjs";
import { systemOpenOff } from "../../workbench/reveal.mjs";
import { createAntigravityProvider } from "./antigravity.mjs";
import { createClaudeCodeProvider } from "./claude-code.mjs";
import { createCodexProvider } from "./codex.mjs";
import { createDroidProvider } from "./droid.mjs";
import { createFakeProvider } from "./fake.mjs";

// 发送给 Agent (0.5.2, docs/workbench.md "Sending notes to an Agent"): the adapters, one per kind of Agent tool, that the server
// core (./service.mjs) hands a delivery to. No other part of Gallery (the file tree, the text, the document service) calls an
// Agent's own commands: only an adapter does, and only from here (the user's notes 03 §2).
//
// An adapter (checkProvider holds the shape):
//   id, label            its id (codex, claude-code, droid, antigravity, fake) and the name the dialog shows
//   listsSessions        whether sessions() lists this machine's sessions (false: the dialog asks for an id)
//   reportsCwd           whether a session it lists says its working folder (false: the document's folder's root is the one)
//   receipts             what it can tell of a delivery: "events" (it streams how it goes, and check() asks again),
//                        "query" (check() asks), "exit" (a process's end is all it says; nothing to ask later), "none"
//   idempotent           whether the same delivery sent again with its id is done once (a retry is offered only then)
//   startsPrograms       whether it starts a program of this machine (every real one; the fake starts none): such an adapter is
//                        not available while GALLERY_NO_SYSTEM_OPEN is set (tests, an environment with no one at the screen)
//   sessionId            a RegExp a session id of it is (sessionIdOk adds the common rules)
//   available(env)       { ok, program?, why? }: why said() in the reader's words
//   sessions({ near, limit })                                  -> [{ id, title, cwd, updatedAt, active? }]
//   send({ delivery, text, cwd, sessionId, signal })           -> an async iterable of { state, detail?, receipt?: { kind, ref } }
//   check({ delivery, cwd, sessionId })                        -> null (it cannot tell), { found: false }, or
//                                                                 { found: true, state, detail?, receipt? }
//   ready({ sessionId, cwd })    optional: asked before a send (and a retry) holds the session: { ok: true } or { ok: false, reason,
//                                ...said } (POST send's 409 with that reason: Claude Code's session open in a terminal, busy-elsewhere)
// An event of send() may say `settled: true`: nothing more will ever be heard of the delivery (Antigravity, which says only that it
// took it; a run that ended asking for a permission): its state stays as it is, its session is let go, and it is never asked again.
// Every one of them bounds its own time (a program it starts, a list it reads): ./process.mjs.
//
// Which adapters there are: GALLERY_AGENTS. "fake" the fake one alone (./fake.mjs: every test environment sets it, so that no
// test reaches the user's own tools), "off" none, anything else the real ones (REAL_PROVIDERS: Codex ./codex.mjs, Claude Code
// ./claude-code.mjs, Factory Droid ./droid.mjs and Antigravity ./antigravity.mjs).

/** The states a delivery goes through (never back, but needs-input ⇄ running; unknown is left only by what a check finds, or a retry). */
export const STATES = Object.freeze(["sending", "queued", "accepted", "running", "needs-input", "failed", "done", "unknown"]);
/** The kinds of receipt an adapter can give. */
export const RECEIPTS = Object.freeze(["events", "query", "exit", "none"]);
/** The most a session id may be (and the least: 1). */
export const SESSION_ID_MOST = 128;

/** The real adapters: each reads the server's environment when it is asked (its program, its records), and starts nothing before. */
export const REAL_PROVIDERS = Object.freeze([createCodexProvider(), createClaudeCodeProvider(), createDroidProvider(), createAntigravityProvider()]);

const set = (value) => !["", "0", undefined].includes(value);

/** Whether `adapter` has the shape of one (above): the reasons it has not, none for one that has. */
export function checkProvider(adapter) {
  const wrong = [];
  if (!adapter || typeof adapter !== "object") return ["not an object"];
  if (typeof adapter.id !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(adapter.id)) wrong.push("id");
  if (typeof adapter.label !== "string" || !adapter.label) wrong.push("label");
  for (const key of ["listsSessions", "reportsCwd", "idempotent", "startsPrograms"]) if (typeof adapter[key] !== "boolean") wrong.push(key);
  if (!RECEIPTS.includes(adapter.receipts)) wrong.push("receipts");
  if (!(adapter.sessionId instanceof RegExp)) wrong.push("sessionId");
  for (const key of ["available", "sessions", "send", "check"]) if (typeof adapter[key] !== "function") wrong.push(key);
  if (adapter.ready !== undefined && typeof adapter.ready !== "function") wrong.push("ready");
  return wrong;
}

/**
 * Whether `id` may be a session id of `adapter`: a string of 1 to SESSION_ID_MOST characters, not beginning with - or . (no program
 * reads it as a switch, no path is made of it), with no white space, control character, / or \, and of the adapter's own pattern.
 */
export function sessionIdOk(adapter, id) {
  if (typeof id !== "string" || id.length < 1 || id.length > SESSION_ID_MOST) return false;
  if (/^[-.]/.test(id) || /[\s\p{Cc}\p{Cf}/\\]/u.test(id)) return false;
  return adapter?.sessionId instanceof RegExp ? new RegExp(adapter.sessionId.source, adapter.sessionId.flags.replace(/[gy]/g, "")).test(id) : false;
}

/** The adapters GALLERY_AGENTS names (above); `fake` the fake's options (its sessions and their behaviour: ./fake.mjs). */
export function providersFor({ env = process.env, fake = undefined } = {}) {
  const which = String(env.GALLERY_AGENTS ?? "").trim().toLowerCase();
  if (which === "off") return [];
  if (which === "fake") return [createFakeProvider(fake ?? { from: env.GALLERY_AGENT_FAKE })];
  return [...REAL_PROVIDERS];
}

/** How long the service waits on an adapter's sessions(), check(), ready() and available() (ms): one that hangs is taken as
 * one that cannot tell (each adapter bounds its own steps shorter; this is the service's last word, so that GET state, a send or a
 * retry never waits on a tool that does not answer). */
export const ADAPTER_MS = 45_000;
/** `value` (a promise or not) if it settles within `ms`, else a rejection. */
export function timeLimited(value, ms = ADAPTER_MS) {
  let timer;
  const late = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("the tool did not answer in time"), { timedOut: true })), ms);
    timer.unref?.();
  });
  return Promise.race([Promise.resolve(value), late]).finally(() => clearTimeout(timer));
}

/**
 * Whether `adapter` can be used now: its own available(env), held back while GALLERY_NO_SYSTEM_OPEN is set for one that starts a
 * program (052-reveal's switch: no program of the system started at all; GALLERY_NO_BROWSER, a browser opened by itself, is none of
 * this: a send is the reader's own click). { ok, program?, why? }.
 */
export async function availability(adapter, { env = process.env } = {}) {
  if (adapter.startsPrograms && set(env.GALLERY_NO_SYSTEM_OPEN)) return { ok: false, why: systemOpenOff() };
  try {
    const answer = await timeLimited(adapter.available(env));
    return answer && typeof answer === "object" ? { ok: Boolean(answer.ok), ...(answer.program ? { program: answer.program } : {}), ...(answer.why ? { why: answer.why } : {}) } : { ok: false, why: said("这个工具现在用不了") };
  } catch {
    return { ok: false, why: said("这个工具现在用不了") };
  }
}

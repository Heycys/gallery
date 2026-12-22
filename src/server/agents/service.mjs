import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isFileId, newFileId } from "../../core/ids.mjs";
import { folderRoot } from "../../shared/folders.mjs";
import { dataDirectory } from "../../shared/gallery-paths.mjs";
import { sendJson } from "../../shared/http.mjs";
import { said } from "../../shared/i18n/index.mjs";
import { createDocumentStates } from "../document-states.mjs";
import { hostAllowed } from "../request-check.mjs";
import { availability, providersFor, sessionIdOk, timeLimited } from "./providers.mjs";
import { createAgentStore } from "./store.mjs";
import { cwdVerdict, folderNow, placeNow, sessionVerdict, verifyBinding, within } from "./verify.mjs";

// 发送给 Agent, the server's core (0.5.2; docs/workbench.md "Sending notes to an Agent"; the user's notes 排查记录 8.3 and 03 §2): a
// document bound to one session of one Agent tool (file id + tool + a working folder that can be checked + session id), its notes
// sent there, and where each delivery stands. The tools are the adapters' (./providers.mjs): nothing here starts a program.
//
//   routes      GET  /__gallery/agents/providers                   every tool: { id, label, available, why?, listsSessions, reportsCwd, receipts, idempotent }
//               GET  /__gallery/agents/sessions?provider=&fileId=  a tool's sessions, those whose working folder holds the document first, 50 at most
//               GET  /__gallery/agents/state?fileId=[&verify=1]    { binding, verdict, deliveries } (verify=1: the tool asked for its sessions too)
//               POST /__gallery/agents/bind      { fileId, provider, sessionId, cwd? }
//               POST /__gallery/agents/unbind    { fileId }
//               POST /__gallery/agents/send      { fileId, notes: [ids], text, confirmMoved?, language? }
//               POST /__gallery/agents/check     { fileId, delivery }
//               POST /__gallery/agents/retry     { fileId, delivery, text }
//               A GET by the Host and the token (a GET carries no Origin: the workbench service's TOKENED), a POST checked as any
//               change (./request-check.mjs: the Host, Gallery's Origin, the token, JSON, BODY_MOST at most); none queued behind the
//               saves. Never in a sandbox (gallery sandbox: 403 sandbox), as the external editor.
//   a delivery  fixed as it goes: the notes' ids, the document's version (its bytes' sha-256, 16 hex), their quotes, its id
//               (d-<26 base32>) and the text's hash; the text is the workbench's (复制批注's Markdown), a line before it saying
//               which delivery and which document (deliveryMarker: what an adapter looks for in a session's record). Sent by
//               the adapter as it says; its state goes forward only (STATES of ./providers.mjs: needs-input and running either way;
//               done and failed stay), a receipt heard twice taken once. The notes' own 未处理 / 已完成 never changed here: a turn
//               that ended is no note done (the Agent's gallery notes done, or the reader's).
//   one at a time  a session has one delivery that has not ended at a time (sending, queued, accepted, running, needs-input);
//               another to it 409 busy. The adapter's ready asked first, where it has one: its refusal the send's 409 with its reason
//               (Claude Code's session open in a terminal: busy-elsewhere).
//   settled     an event of the adapter's may say nothing more will be heard of the delivery (Antigravity, which only says it took
//               it; a run that ended asking for a permission): its state kept, its session let go, never asked again (no timeout's
//               ask, no restart's).
//   a timeout   not accepted WAIT_MS after it went: the adapter asked (check). Found: as found (still queued: asked again later, less
//               often). Not found where it can be asked: another round, CHECK_ROUNDS at most, then unknown. Cannot be asked: unknown
//               (a queued one stays queued). Never sent again by itself: a retry is the reader's (POST retry), and only for a tool
//               whose sends are idempotent, asked first and found without it, by the same id.
//   a restart   a server starting reads every agent.json (start()): each delivery not ended asked once, as found or unknown; one
//               that goes on, asked again later. One whose program this server ran when it closed: unknown ("closed").

/** The most a POST's body may be, and the text of a delivery (its bytes, UTF-8). */
export const BODY_MOST = 128 * 1024;
export const TEXT_MOST = 64 * 1024;
/** The most notes one delivery carries, and of a quote kept of each. */
export const NOTES_MOST = 200;
const QUOTE_MOST = 200;
/** How long a delivery may go unaccepted before its receipt is asked for (GALLERY_TEST_AGENT_WAIT: the tests' shorter one). */
export const WAIT_MS = 60_000;
/** How many times a receipt not found is asked for again before the delivery is unknown. */
export const CHECK_ROUNDS = 3;
/** The longest wait between two asks of a delivery that goes on (queued, or running after a restart). */
const WAIT_MOST = 10 * 60_000;
/** The most sessions GET sessions answers. */
export const SESSIONS_MOST = 50;

const RANK = { sending: 0, queued: 1, accepted: 2, running: 3, "needs-input": 3, done: 9, failed: 9 };
const ACTIVE = new Set(["sending", "queued", "accepted", "running", "needs-input"]);
const ENDED = new Set(["done", "failed"]);
const NOTE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const DELIVERY_ID = /^d-[a-z2-7]{26}$/;
const STATES_KEPT = 30;

/** The line a delivery's text starts with: which delivery, which document ("en": in English). */
export const deliveryMarker = (id, ref, language = "zh") => (language === "en" ? `(Gallery delivery ${id}, document ${ref})` : `（Gallery 投递 ${id}，文档 ${ref}）`);
/** The marker found in a session's record (an adapter's check): its delivery id in group 1. */
export const MARKER = /Gallery (?:投递|delivery) (d-[a-z2-7]{26})/;

const hash = (text) => createHash("sha256").update(text).digest("hex");
const failure = (status, reason, words, extra = {}) => [status, { ok: false, reason, ...(words ?? {}), ...extra }];
const keyOf = (provider, sessionId) => `${provider}\u0000${sessionId}`;

/**
 * Delivery `delivery` (a copy, changed in place) moved on by `event` ({ state, detail?, receipt? }) at `at`: whether it changed.
 * Forward only (RANK), needs-input and running either way, done and failed never left, the same state again nothing; unknown from
 * any state not ended, and left by what is found (any state but sending); sending again only by a retry (`retry`).
 */
export function advance(delivery, event, at = new Date().toISOString(), { retry = false } = {}) {
  const next = event?.state;
  if (!Object.hasOwn(RANK, next) && next !== "unknown") return false;
  const now = delivery.state;
  let moves = false;
  if (next !== now && !ENDED.has(now)) {
    if (retry) moves = now === "unknown" && next === "sending";
    else if (next === "unknown") moves = ACTIVE.has(now);
    else if (now === "unknown") moves = next !== "sending";
    else moves = RANK[next] > RANK[now] || (RANK[next] === RANK[now] && RANK[now] === 3);
  }
  if (moves) {
    delivery.state = next;
    const entry = { state: next, at, ...(typeof event.detail === "string" && event.detail ? { detail: event.detail.slice(0, 200) } : {}) };
    delivery.states = [...(Array.isArray(delivery.states) ? delivery.states : []), entry].slice(-STATES_KEPT);
    const receipt = event.receipt;
    if (receipt && typeof receipt === "object" && typeof receipt.kind === "string" && !delivery.receipt) delivery.receipt = { kind: receipt.kind.slice(0, 20), ref: typeof receipt.ref === "string" ? receipt.ref.slice(0, 200) : null };
  }
  // Settled (the adapter's word, ./providers.mjs: nothing more will be heard of it): the state it is in kept, its session let go,
  // never asked again. Only for a state not ended that this event says (or moved it to).
  if (event.settled === true && !delivery.settled && ACTIVE.has(delivery.state) && delivery.state === next) {
    delivery.settled = at;
    return true;
  }
  return moves;
}

/** A document's version: the sha-256 of its bytes, 16 hex (gallery status's and gallery read's); null past 64 MB or unread. */
async function versionOf(file) {
  try {
    const stat = await fs.stat(file);
    if (stat.size > 64 * 1024 * 1024) return null;
    return hash(await fs.readFile(file)).slice(0, 16);
  } catch {
    return null;
  }
}

/** The notes of file `fileId` (its annotations.json, `states`'), by their ids. */
async function notesOf(states, fileId) {
  try {
    const value = JSON.parse(await fs.readFile(states.for(fileId).annotations, "utf8"));
    const items = Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : Array.isArray(value?.annotations) ? value.annotations : [];
    return new Map(items.filter((item) => item && typeof item.id === "string").map((item) => [item.id, item]));
  } catch {
    return new Map();
  }
}

/**
 * The agents' routes and their work: { handle(request, response) (true for a route of theirs), start() (a server's start: the
 * deliveries not ended asked again), close() (live sends ended: unknown), providers }. `edits`: the request checks
 * (./request-check.mjs); `files`: the FileRegistry; `states`: the DocumentStateStore; `providers`: the adapters (GALLERY_AGENTS');
 * `sandbox`: a sandbox's server; `waitMs`: WAIT_MS (the tests' GALLERY_TEST_AGENT_WAIT); `rootOf`: a folder's root by its id.
 */
export function createAgents({ edits, files, data = dataDirectory(), states = createDocumentStates({ data }), providers = providersFor(), env = process.env, sandbox = Boolean(env.GALLERY_SANDBOX), waitMs = Number(env.GALLERY_TEST_AGENT_WAIT) || WAIT_MS, rootOf = folderRoot, platform = process.platform, logger = console }) {
  const store = createAgentStore({ states });
  const byId = new Map(providers.map((adapter) => [adapter.id, adapter]));
  const active = new Map(); // provider + session -> { fileId, id }: the delivery of a session not ended
  const live = new Map(); // delivery id -> { controller }: a send this server runs
  const timers = new Map(); // delivery id -> its timer
  const known = new Map(); // provider -> Map(session id -> { id, title, cwd, updatedAt }): the sessions Gallery sent to (a tool that lists none)
  let closed = false;
  let started = null;
  const iso = () => new Date().toISOString();

  const remember = (provider, session) => {
    if (!session?.sessionId) return;
    const list = known.get(provider) ?? new Map();
    list.set(session.sessionId, { id: session.sessionId, title: session.title ?? "", cwd: session.cwd ?? null, updatedAt: session.at ?? null });
    known.set(provider, list);
  };
  const hold = (delivery, fileId) => {
    if (ACTIVE.has(delivery.state) && !delivery.settled) active.set(keyOf(delivery.provider, delivery.sessionId), { fileId, id: delivery.id });
  };
  const release = (delivery) => {
    const key = keyOf(delivery.provider, delivery.sessionId);
    if (active.get(key)?.id === delivery.id) active.delete(key);
  };
  const clearTimer = (id) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };

  // The file id a delivery's record is under now: a record merged into another while it went (待确认 decided) followed, its
  // agent.json merged there (src/server/document-states.mjs MERGES), so that what is heard of it is written, and its session let go.
  const current = (fileId) => files.resolve(fileId) ?? fileId;

  // Delivery `id` of file `fileId` moved on by `event` (advance), written; the delivery as it is after, or null for none.
  async function apply(asked, id, event, options = {}) {
    const fileId = current(asked);
    let after = null;
    const written = await store.update(fileId, (record) => {
      const delivery = record.deliveries.find((each) => each.id === id);
      if (!delivery) return null;
      after = delivery;
      if (options.change) options.change(delivery, record);
      if (!advance(delivery, event, iso(), options) && !options.change) return null;
      return record;
    }).catch((error) => {
      logger.warn?.(`[gallery] agent.json of ${fileId}: ${error.message}`);
      return null;
    });
    const delivery = written?.deliveries?.find((each) => each.id === id) ?? after;
    if (delivery) {
      if (ACTIVE.has(delivery.state) && !delivery.settled) hold(delivery, fileId);
      else {
        release(delivery);
        clearTimer(id);
      }
    }
    return delivery;
  }

  // The adapter's word before a send holds the session (./providers.mjs ready): null for go on (none asked, or it could not tell),
  // else the refusal: [409, { ok: false, reason, message… }].
  const readyOf = async (adapter, sessionId, cwd) => {
    if (typeof adapter?.ready !== "function") return null;
    let answer;
    try {
      answer = await timeLimited(adapter.ready({ sessionId, cwd }));
    } catch {
      return null;
    }
    if (!answer || typeof answer !== "object" || answer.ok !== false) return null;
    const reason = typeof answer.reason === "string" && /^[a-z][a-z-]{0,39}$/.test(answer.reason) ? answer.reason : "unavailable";
    return [409, { ok: false, reason, ...(typeof answer.message === "string" ? { message: answer.message } : {}), ...(typeof answer.text === "string" && Array.isArray(answer.values) ? { text: answer.text, values: answer.values } : {}) }];
  };

  const safeCheck = async (adapter, delivery) => {
    if (typeof adapter?.check !== "function" || adapter.receipts === "exit" || adapter.receipts === "none") return null;
    try {
      const found = await timeLimited(adapter.check({ delivery, cwd: delivery.cwd, sessionId: delivery.sessionId }));
      if (!found || typeof found !== "object") return null;
      return found.found ? { found: true, state: found.state, detail: found.detail, receipt: found.receipt } : { found: false };
    } catch {
      return null;
    }
  };

  // Delivery `id` of file `fileId` watched: asked again `wait` ms from now (above: a timeout's rounds, a delivery that goes on).
  function watch(fileId, id, { wait = waitMs, round = 0, backoff = 0 } = {}) {
    if (closed) return;
    clearTimer(id);
    const timer = setTimeout(() => void look(fileId, id, { round, backoff }).catch((error) => logger.warn?.(`[gallery] agent delivery ${id}: ${error.message}`)), wait);
    timer.unref?.();
    timers.set(id, timer);
  }
  async function look(asked, id, { round, backoff }) {
    timers.delete(id);
    if (closed) return;
    const fileId = current(asked);
    const delivery = (await store.read(fileId)).deliveries.find((each) => each.id === id);
    if (!delivery || !ACTIVE.has(delivery.state) || delivery.settled) return;
    const streaming = live.has(id);
    // A send that streams says the rest itself once it was accepted.
    if (streaming && RANK[delivery.state] >= RANK.accepted) return;
    const adapter = byId.get(delivery.provider);
    const found = await safeCheck(adapter, delivery);
    if (found === null) {
      // Nothing to ask: one the tool took into its queue stays queued (its receipt said so), one with no receipt at all is unknown.
      if (delivery.state === "queued") return;
      return void (await apply(fileId, id, { state: "unknown", detail: "no-receipt" }));
    }
    if (!found.found) {
      if (round + 1 >= CHECK_ROUNDS) return void (await apply(fileId, id, { state: "unknown", detail: "not-found" }));
      return watch(fileId, id, { round: round + 1 });
    }
    const after = await apply(fileId, id, { state: found.state, detail: found.detail, receipt: found.receipt });
    if (after && ACTIVE.has(after.state) && !after.settled && !(live.has(id) && RANK[after.state] >= RANK.accepted)) watch(fileId, id, { wait: Math.min(WAIT_MOST, waitMs * 2 ** (backoff + 1)), backoff: backoff + 1 });
  }

  // Delivery `delivery` of file `fileId` handed to `adapter`: its events written as they come; watched (above) meanwhile.
  function run(fileId, delivery, adapter, text) {
    const controller = new AbortController();
    live.set(delivery.id, { controller });
    watch(fileId, delivery.id);
    void (async () => {
      try {
        const events = adapter.send({ delivery: structuredClone(delivery), text, cwd: delivery.cwd, sessionId: delivery.sessionId, signal: controller.signal });
        for await (const event of events) {
          if (controller.signal.aborted) break;
          if (event && typeof event === "object") await apply(fileId, delivery.id, event);
        }
      } catch (error) {
        if (!controller.signal.aborted) await apply(fileId, delivery.id, { state: error?.notSent ? "failed" : "unknown", detail: String(error?.message ?? error).slice(0, 200) });
      } finally {
        if (live.get(delivery.id)?.controller === controller) live.delete(delivery.id);
      }
      // A send whose events ended with its delivery not ended and not settled (a tool that stopped telling: Codex's listen given
      // up after its idle time, a turn still waiting on the reader): the watch asks from here on, as after a restart. One not
      // accepted yet has its timer already (look() asks once nothing streams).
      if (controller.signal.aborted || closed || timers.has(delivery.id)) return;
      try {
        const now = (await store.read(current(fileId))).deliveries.find((each) => each.id === delivery.id);
        if (now && ACTIVE.has(now.state) && !now.settled && !live.has(delivery.id) && !timers.has(delivery.id)) watch(fileId, delivery.id);
      } catch (error) {
        logger.warn?.(`[gallery] agent delivery ${delivery.id}: ${error.message}`);
      }
    })();
  }

  // ---------- the routes ----------
  const providerOf = (id) => (typeof id === "string" ? byId.get(id) ?? null : null);
  async function providerFacts(adapter) {
    const can = await availability(adapter, { env });
    return { id: adapter.id, label: adapter.label, available: can.ok, ...(can.why ? { why: can.why } : {}), listsSessions: adapter.listsSessions, reportsCwd: adapter.reportsCwd, receipts: adapter.receipts, idempotent: adapter.idempotent };
  }
  const sessionFacts = (each) => ({ id: each.id, title: typeof each.title === "string" ? each.title.slice(0, 200) : "", cwd: typeof each.cwd === "string" ? each.cwd : null, updatedAt: typeof each.updatedAt === "string" ? each.updatedAt : null, active: Boolean(each.active) });

  const GET = {
    async providers() {
      return [200, { ok: true, providers: await Promise.all(providers.map(providerFacts)) }];
    },
    async sessions(query) {
      const adapter = providerOf(query.get("provider"));
      if (!adapter) return failure(404, "provider", said("没有这个工具"));
      const can = await availability(adapter, { env });
      if (!can.ok) return failure(409, "unavailable", can.why);
      const fileId = query.get("fileId");
      const here = fileId ? await placeNow({ files, fileId }).catch(() => null) : null;
      const near = here && !here.missing ? here.file : null;
      let list = [];
      if (adapter.listsSessions) {
        try {
          list = await timeLimited(adapter.sessions({ near: here && !here.missing ? path.dirname(here.file) : null, limit: SESSIONS_MOST * 4 }));
        } catch {
          list = [];
        }
      } else list = [...(known.get(adapter.id)?.values() ?? [])].map((each) => ({ ...each, fromGallery: true }));
      const sessions = (Array.isArray(list) ? list : [])
        .filter((each) => each && sessionIdOk(adapter, each.id))
        .map((each) => ({ ...sessionFacts(each), ...(each.fromGallery ? { fromGallery: true } : {}), near: Boolean(near && typeof each.cwd === "string" && within(near, each.cwd, platform)) }))
        .sort((a, b) => Number(b.near) - Number(a.near) || String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))
        .slice(0, SESSIONS_MOST);
      return [200, { ok: true, provider: adapter.id, listsSessions: adapter.listsSessions, sessions }];
    },
    async state(query) {
      const asked = query.get("fileId");
      if (!isFileId(asked)) return failure(400, "fileId", said("请求格式不对"));
      await start();
      const here = await placeNow({ files, fileId: asked });
      const fileId = here?.fileId ?? asked;
      const record = await store.read(fileId);
      const adapter = record.binding ? providerOf(record.binding.provider) : null;
      const verdict = record.binding ? await verifyBinding({ binding: record.binding, here, adapter, sessions: query.get("verify") === "1", platform, rootOf }) : null;
      return [200, { ok: true, fileId, binding: record.binding, verdict, deliveries: record.deliveries }];
    },
  };

  const POST = {
    async bind(body) {
      const adapter = providerOf(body.provider);
      if (!adapter) return failure(404, "provider", said("没有这个工具"));
      const can = await availability(adapter, { env });
      if (!can.ok) return failure(409, "unavailable", can.why);
      if (!sessionIdOk(adapter, body.sessionId)) return failure(400, "session", said("会话 ID 不对"));
      const here = typeof body.fileId === "string" ? await placeNow({ files, fileId: body.fileId }) : null;
      if (!here || here.missing) return failure(404, "missing", said("找不到这篇文档了"));
      let session = null;
      if (adapter.listsSessions) {
        const list = await timeLimited(adapter.sessions({ near: path.dirname(here.file), limit: 200 })).catch(() => []);
        session = (Array.isArray(list) ? list : []).find((each) => each && each.id === body.sessionId) ?? null;
        if (!session) return failure(404, "session", said("找不到这个会话"));
      }
      let folder;
      if (adapter.reportsCwd && typeof session?.cwd === "string" && session.cwd) {
        folder = await folderNow(session.cwd);
        if (!folder) return failure(409, "cwd", said("会话的工作目录不在了：请重新选择会话"));
      } else {
        const asked = typeof body.cwd === "string" && body.cwd ? body.cwd : here.root;
        folder = await folderNow(asked);
        const root = await folderNow(here.root);
        if (!folder || !root || !within(root.real, folder.real, platform)) return failure(400, "cwd", said("工作目录要是这篇文档所在的文件夹，或者它的上级文件夹"));
      }
      const at = iso();
      const binding = { provider: adapter.id, sessionId: body.sessionId, title: typeof session?.title === "string" ? session.title.slice(0, 200) : "", cwd: folder.real, cwdId: folder.ino ? { dev: folder.dev, ino: folder.ino } : null, fileAt: here.at, boundAt: at, checkedAt: at };
      await store.update(here.fileId, (record) => ({ ...record, binding }));
      remember(adapter.id, { sessionId: binding.sessionId, title: binding.title, cwd: binding.cwd, at });
      return [200, { ok: true, fileId: here.fileId, binding, verdict: { ok: true, ...(adapter.listsSessions ? {} : { unverified: true }) } }];
    },
    async unbind(body) {
      const fileId = isFileId(body.fileId) ? files.resolve(body.fileId) ?? body.fileId : null;
      if (!fileId) return failure(400, "fileId", said("请求格式不对"));
      await store.update(fileId, (record) => (record.binding ? { ...record, binding: null } : null));
      return [200, { ok: true, fileId }];
    },
    async send(body) {
      await start();
      const text = body.text;
      if (typeof text !== "string" || !text.trim() || Buffer.byteLength(text) > TEXT_MOST) return failure(400, "text", said("要发的字太长，或者是空的"));
      const ids = body.notes;
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > NOTES_MOST || ids.some((id) => typeof id !== "string" || !NOTE_ID.test(id)) || new Set(ids).size !== ids.length) return failure(400, "notes", said("请求格式不对"));
      const here = typeof body.fileId === "string" ? await placeNow({ files, fileId: body.fileId }) : null;
      if (!here || here.missing) return failure(409, "missing", said("找不到这篇文档了"));
      const record = await store.read(here.fileId);
      const binding = record.binding;
      if (!binding) return failure(409, "unbound", said("这篇文档还没有选会话"));
      const adapter = providerOf(binding.provider);
      if (!adapter) return failure(409, "provider", said("这个工具现在用不了"));
      const can = await availability(adapter, { env });
      if (!can.ok) return failure(409, "unavailable", can.why);
      const verdict = await verifyBinding({ binding, here, adapter, sessions: true, confirmMoved: body.confirmMoved === true, platform, rootOf });
      if (!verdict.ok) {
        const { ok, reason, ...rest } = verdict;
        return [409, { ok: false, reason, verdict, ...rest }];
      }
      const notes = await notesOf(states, here.fileId);
      const unknown = ids.filter((id) => !notes.has(id));
      if (unknown.length) return failure(404, "notes", said("有的批注找不到了：请重新打开批注列表"), { ids: unknown });
      // The tool's own word on the session (Claude Code's open in a terminal: busy-elsewhere), before it is held.
      const refused = await readyOf(adapter, binding.sessionId, binding.cwd);
      if (refused) return refused;
      // One at a time to a session: taken here, at once (nothing awaited between the look and the hold).
      const key = keyOf(binding.provider, binding.sessionId);
      if (closed) return failure(503, "closing", said("Gallery 正在关闭"));
      if (active.has(key)) return failure(409, "busy", said("这个会话还有一次投递没结束：等它结束，或者去原会话核对"), { delivery: active.get(key).id });
      const id = `d-${newFileId()}`;
      active.set(key, { fileId: here.fileId, id });
      try {
        const at = iso();
        const delivery = {
          id, provider: binding.provider, sessionId: binding.sessionId, cwd: binding.cwd, cwdId: binding.cwdId ?? null, ref: here.ref, notes: [...ids],
          version: await versionOf(here.file),
          quotes: ids.map((note) => ({ id: note, quote: String(notes.get(note)?.anchor?.quote ?? "").replace(/\s+/g, " ").trim().slice(0, QUOTE_MOST) })),
          textHash: hash(text), createdAt: at, state: "sending", states: [{ state: "sending", at }], receipt: null, attempts: 1,
        };
        await store.update(here.fileId, (now) => {
          now.deliveries.push(delivery);
          if (now.binding && now.binding.sessionId === binding.sessionId && now.binding.provider === binding.provider) now.binding = { ...now.binding, checkedAt: at, ...(verdict.moved ? { fileAt: here.at } : {}) };
          return now;
        });
        remember(binding.provider, { sessionId: binding.sessionId, title: binding.title, cwd: binding.cwd, at });
        run(here.fileId, delivery, adapter, `${deliveryMarker(id, here.ref, body.language === "en" ? "en" : "zh")}\n\n${text}`);
        return [200, { ok: true, fileId: here.fileId, delivery, verdict }];
      } catch (error) {
        if (active.get(key)?.id === id) active.delete(key);
        throw error;
      }
    },
    async check(body) {
      const found = await deliveryOf(body);
      if (found.refused) return found.refused;
      const { fileId, delivery } = found;
      const adapter = providerOf(delivery.provider);
      const answer = await safeCheck(adapter, delivery);
      if (!answer) return [200, { ok: true, fileId, delivery, found: null }];
      if (!answer.found) return [200, { ok: true, fileId, delivery, found: false }];
      const after = await apply(fileId, delivery.id, { state: answer.state, detail: answer.detail, receipt: answer.receipt });
      return [200, { ok: true, fileId, delivery: after ?? delivery, found: true }];
    },
    async retry(body) {
      await start();
      const found = await deliveryOf(body);
      if (found.refused) return found.refused;
      const { fileId, delivery } = found;
      if (delivery.state !== "unknown") return failure(409, "state", said("只有结果未知的投递才能重发"), { delivery });
      const adapter = providerOf(delivery.provider);
      const cannot = failure(409, "unknown", said("没法确认这次投递有没有送到，重发可能会做两遍：请去原会话核对，或者复制批注贴过去"), { delivery });
      if (!adapter || !adapter.idempotent) return cannot;
      if (typeof body.text !== "string" || hash(body.text) !== delivery.textHash) return failure(409, "changed", said("批注在那之后改过：请重新发送"), { delivery });
      const can = await availability(adapter, { env });
      if (!can.ok) return failure(409, "unavailable", can.why);
      // Looked at again as a send is (./verify.mjs): the working folder it went to (its real path, device and inode), and the
      // session still the tool's in that folder.
      const cwd = await cwdVerdict(delivery, { platform });
      if (!cwd.ok) return [409, { ...cwd, ok: false, delivery }];
      const here = await placeNow({ files, fileId }).catch(() => null);
      const session = await sessionVerdict({ held: delivery, adapter, near: here && !here.missing ? path.dirname(here.file) : delivery.cwd, platform });
      if (!session.ok) return [409, { ...session, ok: false, delivery }];
      const refused = await readyOf(adapter, delivery.sessionId, delivery.cwd);
      if (refused) return [refused[0], { ...refused[1], delivery }];
      const key = keyOf(delivery.provider, delivery.sessionId);
      if (closed) return failure(503, "closing", said("Gallery 正在关闭"));
      if (active.has(key)) return failure(409, "busy", said("这个会话还有一次投递没结束：等它结束，或者去原会话核对"), { delivery: active.get(key).id });
      active.set(key, { fileId, id: delivery.id });
      let answer;
      try {
        answer = await safeCheck(adapter, delivery);
      } finally {
        if (!answer || answer.found !== false) active.delete(key);
      }
      if (!answer) return cannot;
      if (answer.found) {
        const after = await apply(fileId, delivery.id, { state: answer.state, detail: answer.detail, receipt: answer.receipt });
        return failure(409, "found", said("这次投递已经送到了，不用重发"), { delivery: after ?? delivery });
      }
      const after = await apply(fileId, delivery.id, { state: "sending", detail: "retry" }, { retry: true, change: (each) => { each.attempts = (Number(each.attempts) || 1) + 1; } });
      if (!after || after.state !== "sending") {
        active.delete(key);
        return failure(409, "state", said("只有结果未知的投递才能重发"), { delivery: after ?? delivery });
      }
      run(fileId, after, adapter, `${deliveryMarker(after.id, after.ref, body.language === "en" ? "en" : "zh")}\n\n${body.text}`);
      return [200, { ok: true, fileId, delivery: after }];
    },
  };
  // The delivery a check or a retry names: { fileId, delivery } or { refused }.
  async function deliveryOf(body) {
    const fileId = isFileId(body.fileId) ? files.resolve(body.fileId) ?? body.fileId : null;
    if (!fileId || typeof body.delivery !== "string" || !DELIVERY_ID.test(body.delivery)) return { refused: failure(400, "body", said("请求格式不对")) };
    const delivery = (await store.read(fileId)).deliveries.find((each) => each.id === body.delivery);
    return delivery ? { fileId, delivery } : { refused: failure(404, "delivery", said("找不到这次投递")) };
  }

  /** A server's start: every delivery not ended asked once (as found, or unknown), those that go on watched. Once; awaited by the routes that need it. */
  function start() {
    started ??= (async () => {
      let found = [];
      try {
        found = await store.scan();
      } catch (error) {
        logger.warn?.(`[gallery] the agents' records not read: ${error.message}`);
      }
      for (const { fileId, record } of found) {
        if (record.binding) remember(record.binding.provider, { sessionId: record.binding.sessionId, title: record.binding.title, cwd: record.binding.cwd, at: record.binding.checkedAt });
        for (const delivery of record.deliveries) {
          // One a server closed on (its program ended with it): asked once by the next start, found or not (rechecked: never again).
          const closedHere = delivery.state === "unknown" && delivery.states?.at(-1)?.detail === "closed" && !delivery.rechecked;
          if ((!ACTIVE.has(delivery.state) || delivery.settled) && !closedHere) continue;
          if (live.has(delivery.id)) continue;
          hold(delivery, fileId);
          const adapter = byId.get(delivery.provider);
          const answer = adapter ? await safeCheck(adapter, delivery) : null;
          if (closed) return;
          if (!answer || !answer.found) {
            if (!closedHere) await apply(fileId, delivery.id, { state: "unknown", detail: "restart" });
            else await apply(fileId, delivery.id, { state: "unknown" }, { change: (each) => { each.rechecked = iso(); } });
            continue;
          }
          const after = await apply(fileId, delivery.id, { state: answer.state, detail: answer.detail, receipt: answer.receipt });
          if (after && ACTIVE.has(after.state) && !after.settled) watch(fileId, delivery.id, { backoff: 0 });
        }
      }
    })();
    return started;
  }

  async function handle(request, response) {
    const url = new URL(request.url ?? "/", "http://localhost");
    const match = /^\/__gallery\/agents\/([a-z]+)$/.exec(url.pathname);
    if (!match && !url.pathname.startsWith("/__gallery/agents")) return false;
    const name = match?.[1] ?? "";
    try {
      if (sandbox) {
        request.resume();
        sendJson(response, ...failure(403, "sandbox", said("沙盒里不能发给 Agent")));
        return true;
      }
      if (request.method === "GET" && Object.hasOwn(GET, name)) {
        if (!hostAllowed(request)) return sendJson(response, 403, { ok: false, reason: "host" }), true;
        if (request.headers["x-gallery-token"] !== edits.token) return sendJson(response, 403, { ok: false, reason: "token" }), true;
        sendJson(response, ...(await GET[name](url.searchParams)));
        return true;
      }
      if (request.method === "POST" && Object.hasOwn(POST, name)) {
        const checked = await edits.check(request, BODY_MOST);
        if (checked.error) return sendJson(response, ...checked.error), true;
        const body = checked.body && typeof checked.body === "object" && !Array.isArray(checked.body) ? checked.body : {};
        sendJson(response, ...(await POST[name](body)));
        return true;
      }
      request.resume();
      sendJson(response, Object.hasOwn(GET, name) || Object.hasOwn(POST, name) ? 405 : 404, { ok: false, reason: Object.hasOwn(GET, name) || Object.hasOwn(POST, name) ? "method" : "unknown" });
      return true;
    } catch (error) {
      logger.warn?.(`[gallery] ${url.pathname}: ${error.message}`);
      if (!response.headersSent) sendJson(response, 500, { ok: false, reason: "agents", ...said("没能完成：{0}", String(error.message ?? error).slice(0, 200)) });
      return true;
    }
  }

  /** The sends this server runs ended (their programs with them), each delivery unknown ("closed": a restart asks again). */
  async function close() {
    if (closed) return;
    closed = true;
    for (const id of timers.keys()) clearTimer(id);
    const running = [...live.entries()];
    for (const [, { controller }] of running) controller.abort();
    await Promise.all(running.map(async ([id]) => {
      const owner = [...active.values()].find((held) => held.id === id);
      if (owner) await apply(owner.fileId, id, { state: "unknown", detail: "closed" });
    }));
    live.clear();
    await started?.catch(() => {});
  }

  return { handle, start, close, providers, store, get busy() { return new Map(active); } };
}

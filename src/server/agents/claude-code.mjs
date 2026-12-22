import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { said } from "../../shared/i18n/index.mjs";
import { lastWords, notSent, runTool, startTool } from "./process.mjs";
import { findProgram } from "./programs.mjs";

// Claude Code (发送给 Agent, docs/workbench.md "Sending notes to an Agent"; the plan's 3.3): this machine's own `claude` command, its
// sessions' records read and never written (their format is Claude Code's own: what does not read is passed over). The Agent SDK is
// not bundled (Gallery's package has four dependencies, and the SDK comes with Claude Code's terms): the reader has `claude` already.
//
//   sessions  the records under CLAUDE_CONFIG_DIR (else ~/.claude): projects/<folder>/<session id>.jsonl, those of the document's
//             folder and the folders above it first (Claude Code names a project's folder by its path, every character not a letter
//             or a digit a -), then the latest, `limit` of them; of each its first HEAD bytes and its last TAIL: its working folder,
//             its title (the reader's /rename, its name, its summary, else its first prompt), its last activity. `claude agents
//             --json` says which run now (active).
//   ready     a session `claude agents --json` lists (open in a terminal, or running in the background) is not sent to: 409
//             busy-elsewhere, the reader copies the notes there (a second `claude -p --resume` beside an open session writes the same
//             record twice over). Where the command does not answer, it cannot tell, and the send goes on.
//   send      `claude -p --resume <id> --output-format stream-json --verbose`, the words on its standard input, in the session's own
//             working folder; no switch that widens what it may do (no --permission-mode, no --dangerously-*). Its init: accepted (of
//             another session id: accepted, new-session, that id the receipt); an assistant message: running; its result: done
//             (success), failed (error_*), needs-input and settled where it was denied a permission (permission_denials: the reader
//             gives it in Claude Code). Not `--bg` (its output and receipts not looked at yet).
//   check     the session's record: its user message with the delivery's marker (the last RECORD_MOST of it): what came after it,
//             nothing (accepted), the assistant's (running), the assistant's end of a turn or the reader's next prompt (done).
//   idempotent  no: a retry is never offered.

/** A Claude Code session's id (a UUID). */
export const CLAUDE_SESSION = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;
/** How long each step may take (ms): `run`, a send's whole turn. */
export const CLAUDE_TIMES = Object.freeze({ agents: 10_000, run: 6 * 3600_000 });
const HEAD = 64 * 1024;
const TAIL = 16 * 1024;
/** The most of one line of its stream read (a result's words can be long). */
const STREAM_LINE_MOST = 16 * 1024 * 1024;
/** The most of a session's record a check reads (its end). */
const RECORD_MOST = 32 * 1024 * 1024;
const DIRS_MOST = 5000;
const FILES_MOST = 50_000;
const RECORD_NAME = /^([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})\.jsonl$/;
const TURN_ENDS = new Set(["end_turn", "stop_sequence", "max_tokens", "refusal"]);

const words = (value, most = 200) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, most) : "");
/** The folder name Claude Code keeps a project's sessions under: its path, every character not a letter or digit a -. */
export const projectFolderName = (folder) => String(folder).replace(/[^A-Za-z0-9]/g, "-");
/** Whether `text` carries delivery `id`'s marker (service.mjs deliveryMarker). */
const markedBy = (text, id) => typeof text === "string" && new RegExp(`Gallery (?:投递|delivery) ${id}(?![a-z2-7])`).test(text);

async function readSlice(file, start, length) {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}
const parseLines = (text, { dropFirst = false, dropLast = false } = {}) => {
  let lines = text.split("\n");
  if (dropFirst) lines = lines.slice(1);
  if (dropLast) lines = lines.slice(0, -1);
  const out = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object" && !Array.isArray(value)) out.push(value);
    } catch {}
  }
  return out;
};
/** The words of a user line of a record: its text, none for a tool's result. */
const userText = (line) => {
  const content = line?.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((part) => part && part.type === "text" && typeof part.text === "string").map((part) => part.text).join("\n");
};
const isPrompt = (line) => line?.type === "user" && !line.isMeta && !line.isSidechain && line.message?.role === "user" && userText(line).trim() !== "";

/** What a session's record says of it (its first HEAD and last TAIL bytes): { id, title, cwd, updatedAt, active: false }. */
export async function sessionOfRecord(file, id, { size, mtimeMs } = {}) {
  const stat = size === undefined ? await fs.stat(file) : { size, mtimeMs };
  const head = parseLines(await readSlice(file, 0, Math.min(stat.size, HEAD)), { dropLast: stat.size > HEAD });
  const tail = stat.size > HEAD ? parseLines(await readSlice(file, Math.max(HEAD, stat.size - TAIL), Math.min(TAIL, stat.size - HEAD)), { dropFirst: true }) : [];
  const both = [...head, ...tail];
  const last = (pick) => {
    for (let index = both.length - 1; index >= 0; index -= 1) {
      const value = pick(both[index]);
      if (value) return value;
    }
    return "";
  };
  const cwd = both.find((line) => typeof line.cwd === "string" && line.cwd)?.cwd ?? null;
  const prompt = head.filter(isPrompt).map(userText).find((text) => !text.trimStart().startsWith("<")) ?? "";
  const title = words(last((line) => (line.type === "custom-title" ? line.customTitle : ""))) || words(last((line) => (line.type === "agent-name" ? line.agentName : ""))) || words(last((line) => (line.type === "summary" ? line.summary : ""))) || words(prompt);
  const at = last((line) => (typeof line.timestamp === "string" && !Number.isNaN(Date.parse(line.timestamp)) ? line.timestamp : ""));
  return { id, title, cwd, updatedAt: at ? new Date(at).toISOString() : Number.isFinite(stat.mtimeMs) ? new Date(stat.mtimeMs).toISOString() : null, active: false };
}

/**
 * The Claude Code adapter. `env` (the server's: CLAUDE_CONFIG_DIR, its PATH, the child's environment), `data` (agent-programs.json's
 * folder), `platform`, `home`, `times` (CLAUDE_TIMES', the tests' shorter ones): read when it is asked, never before.
 */
export function createClaudeCodeProvider({ env = undefined, data = undefined, platform = process.platform, home = undefined, times = {} } = {}) {
  const TIMES = { ...CLAUDE_TIMES, ...times };
  const envNow = () => env ?? process.env;
  const homeNow = () => home ?? os.homedir();
  const join = platform === "win32" ? path.win32 : path.posix;
  const fold = (value) => (platform === "win32" || platform === "darwin" ? value.toLowerCase() : value);
  const configDir = () => (envNow().CLAUDE_CONFIG_DIR ? join.resolve(envNow().CLAUDE_CONFIG_DIR) : join.join(homeNow(), ".claude"));
  const projects = () => join.join(configDir(), "projects");
  const program = () => findProgram("claude-code", {
    names: platform === "win32" ? ["claude.exe", "claude.cmd"] : ["claude"],
    places: [join.join(homeNow(), ".claude", "local"), join.join(homeNow(), ".claude", "local", "node_modules", ".bin")],
    ...(data ? { data } : {}), env: envNow(), platform, home: homeNow(),
  });

  // The sessions `claude agents --json` lists (open in a terminal, or in the background): Map(id → its entry), or null where it does not answer.
  async function running() {
    const found = program();
    if (!found.ok) return null;
    try {
      const out = await runTool(found, ["agents", "--json"], { cwd: homeNow(), env: envNow(), timeoutMs: TIMES.agents, platform });
      if (out.code !== 0 || out.cut) return null;
      const list = JSON.parse(out.stdout);
      if (!Array.isArray(list)) return null;
      return new Map(list.filter((each) => each && typeof each.sessionId === "string").map((each) => [each.sessionId, each]));
    } catch {
      return null;
    }
  }

  // The records, the document's folder's (and those above it) first, then the latest: [{ file, id, mtimeMs, size }], `limit` of them.
  async function records({ near = null, limit = 50 } = {}) {
    let dirs;
    try {
      dirs = await fs.readdir(projects(), { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
      throw error;
    }
    const nearName = near ? fold(projectFolderName(near)) : null;
    const found = [];
    for (const dir of dirs.slice(0, DIRS_MOST)) {
      if (!dir.isDirectory() || found.length >= FILES_MOST) continue;
      let names;
      try {
        names = await fs.readdir(join.join(projects(), dir.name));
      } catch {
        continue;
      }
      const name = fold(dir.name);
      const close = Boolean(nearName) && (name === nearName || nearName.startsWith(`${name}-`));
      for (const each of names) {
        const match = RECORD_NAME.exec(each);
        if (match) found.push({ file: join.join(projects(), dir.name, each), id: match[1], close });
      }
    }
    for (let index = 0; index < found.length; index += 64) {
      await Promise.all(found.slice(index, index + 64).map(async (entry) => {
        try {
          const stat = await fs.stat(entry.file);
          entry.mtimeMs = stat.mtimeMs;
          entry.size = stat.size;
        } catch {
          entry.mtimeMs = -1;
        }
      }));
    }
    return found.filter((entry) => entry.mtimeMs >= 0).sort((a, b) => Number(b.close) - Number(a.close) || b.mtimeMs - a.mtimeMs).slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
  }

  // Session `id`'s record: its path, false for none, null where the records cannot be read. `cwd` names the folder looked in first.
  async function recordOf(id, cwd = null) {
    try {
      await fs.access(projects());
    } catch {
      return null;
    }
    if (cwd) {
      const first = join.join(projects(), projectFolderName(cwd), `${id}.jsonl`);
      if (await fs.stat(first).then((stat) => stat.isFile(), () => false)) return first;
    }
    let dirs;
    try {
      dirs = await fs.readdir(projects(), { withFileTypes: true });
    } catch {
      return null;
    }
    for (const dir of dirs.slice(0, DIRS_MOST)) {
      if (!dir.isDirectory()) continue;
      const file = join.join(projects(), dir.name, `${id}.jsonl`);
      if (await fs.stat(file).then((stat) => stat.isFile(), () => false)) return file;
    }
    return false;
  }

  return {
    id: "claude-code",
    label: "Claude Code",
    listsSessions: true,
    reportsCwd: true,
    receipts: "events",
    idempotent: false,
    startsPrograms: true,
    sessionId: CLAUDE_SESSION,
    available() {
      const found = program();
      return found.ok ? { ok: true, program: found.program } : { ok: false, why: found.why };
    },
    async sessions({ near = null, limit = 50 } = {}) {
      const list = await records({ near, limit });
      const sessions = [];
      for (let index = 0; index < list.length; index += 16) {
        sessions.push(...(await Promise.all(list.slice(index, index + 16).map((entry) => sessionOfRecord(entry.file, entry.id, entry).catch(() => ({ id: entry.id, title: "", cwd: null, updatedAt: new Date(entry.mtimeMs).toISOString(), active: false }))))));
      }
      const now = await running();
      if (now) for (const session of sessions) session.active = now.has(session.id);
      return sessions;
    },
    async ready({ sessionId }) {
      const now = await running();
      if (now?.has(sessionId)) return { ok: false, reason: "busy-elsewhere", ...said("这个会话正开着（在终端里，或者在后台跑）：Gallery 不往开着的会话里另发一份。先复制批注，贴到那边") };
      return { ok: true };
    },
    async *send({ text, cwd, sessionId, signal }) {
      const found = program();
      if (!found.ok) throw notSent(found.why);
      // The session's working folder as Claude Code wrote it (it finds a session by its project's folder name), where it is the one bound.
      let folder = cwd;
      try {
        const file = await recordOf(sessionId, cwd);
        const own = file ? (await sessionOfRecord(file, sessionId)).cwd : null;
        if (own && fold(await fs.realpath(own)) === fold(await fs.realpath(cwd))) folder = own;
      } catch {}
      const tool = startTool(found, ["-p", "--resume", sessionId, "--output-format", "stream-json", "--verbose"], { cwd: folder, env: envNow(), input: text, signal, timeoutMs: TIMES.run, platform, lineMost: STREAM_LINE_MOST });
      let accepted = false;
      let ran = false;
      let result = null;
      for await (const line of tool.lines) {
        if (line.cut) continue;
        let event;
        try {
          event = JSON.parse(line.text);
        } catch {
          continue;
        }
        if (!event || typeof event !== "object") continue;
        if (event.type === "system" && event.subtype === "init" && !accepted) {
          accepted = true;
          const own = typeof event.session_id === "string" ? event.session_id : null;
          yield own && own !== sessionId ? { state: "accepted", detail: "new-session", receipt: { kind: "session", ref: words(own, 128) } } : { state: "accepted", receipt: { kind: "session", ref: sessionId } };
        } else if (event.type === "assistant" && !ran) {
          ran = true;
          yield { state: "running" };
        } else if (event.type === "result") result = event;
      }
      const end = await tool.exit;
      if (end.aborted) return;
      if (result) {
        if (Array.isArray(result.permission_denials) && result.permission_denials.length) {
          yield { state: "needs-input", detail: "permission", settled: true };
          return;
        }
        if (result.subtype === "success" && result.is_error !== true) yield { state: "done" };
        else yield { state: "failed", detail: words(String(result.subtype ?? "error"), 60) };
        return;
      }
      if (end.timedOut) throw new Error("Claude Code ran past its time");
      if (end.error) throw notSent(said("Claude Code 没有启动：{0}", end.error.message));
      if (!accepted) throw notSent(said("Claude Code 没有接上这个会话：{0}", lastWords(end.stderr) || `exit ${end.code}`));
      throw new Error(lastWords(end.stderr) || `Claude Code ended (${end.code}) with no result`);
    },
    async check({ delivery, sessionId }) {
      try {
        const id = delivery?.receipt?.kind === "session" && CLAUDE_SESSION.test(delivery.receipt.ref ?? "") ? delivery.receipt.ref : sessionId;
        const file = await recordOf(id, delivery?.cwd ?? null);
        if (file === null) return null;
        if (file === false) return { found: false };
        const { size } = await fs.stat(file);
        const whole = size <= RECORD_MOST;
        const lines = parseLines(await readSlice(file, whole ? 0 : size - RECORD_MOST, Math.min(size, RECORD_MOST)), { dropFirst: !whole }).filter((line) => !line.isSidechain);
        let at = -1;
        for (let index = lines.length - 1; index >= 0; index -= 1) {
          if (lines[index].type === "user" && markedBy(userText(lines[index]), delivery.id)) {
            at = index;
            break;
          }
        }
        if (at < 0) return whole ? { found: false } : null;
        const after = lines.slice(at + 1).filter((line) => line.type === "user" || line.type === "assistant");
        if (!after.length) return { found: true, state: "accepted" };
        if (after.some(isPrompt)) return { found: true, state: "done" };
        const last = after.at(-1);
        if (last.type === "assistant" && TURN_ENDS.has(last.message?.stop_reason)) return { found: true, state: "done" };
        return { found: true, state: "running" };
      } catch {
        return null;
      }
    },
  };
}

import os from "node:os";
import path from "node:path";
import { said } from "../../shared/i18n/index.mjs";
import { argvFits, lastWords, notSent, startTool } from "./process.mjs";
import { findProgram } from "./programs.mjs";

// Factory Droid (发送给 Agent, docs/workbench.md "Sending notes to an Agent"; the plan's 3.3), by its documentation alone
// (docs.factory.com/droid-exec/overview: not installed on the machine this was written on): `droid exec -s <session id> -o stream-json
// --cwd <folder> <words>`, the words one argument of their own (its documentation gives no other way in), no shell, and no --auto
// (what it may do is the reader's to widen: a run that needs more ends failed, and the reader goes on in Droid).
//
//   sessions  none: Droid lists none (the dialog asks for the id; the service offers the sessions Gallery sent to).
//   send      its stream: system, accepted (of another session id: new-session, that id the receipt); message, tool_call or
//             tool_result, running; completion, done. Its end: 0 with no completion done; another code failed (nothing taken
//             before it: not sent).
//   check     none (receipts "exit": what its process says is all; a send lost with Gallery is unknown).

/** A Droid session's id (its documentation names none's shape: letters, digits, - and _). */
export const DROID_SESSION = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** How long a run may take (ms). */
export const DROID_TIMES = Object.freeze({ run: 6 * 3600_000 });

const words = (value, most = 200) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, most) : "");

/** The Factory Droid adapter: `env`, `data`, `platform`, `home`, `times` as the others'. */
export function createDroidProvider({ env = undefined, data = undefined, platform = process.platform, home = undefined, times = {} } = {}) {
  const TIMES = { ...DROID_TIMES, ...times };
  const envNow = () => env ?? process.env;
  const homeNow = () => home ?? os.homedir();
  const join = platform === "win32" ? path.win32 : path.posix;
  const program = () => findProgram("droid", {
    names: platform === "win32" ? ["droid.exe", "droid.cmd"] : ["droid"],
    places: [join.join(homeNow(), ".factory", "bin")],
    ...(data ? { data } : {}), env: envNow(), platform, home: homeNow(),
  });
  return {
    id: "droid",
    label: "Factory Droid",
    listsSessions: false,
    reportsCwd: false,
    receipts: "exit",
    idempotent: false,
    startsPrograms: true,
    sessionId: DROID_SESSION,
    available() {
      const found = program();
      return found.ok ? { ok: true, program: found.program } : { ok: false, why: found.why };
    },
    sessions() {
      return [];
    },
    async *send({ text, cwd, sessionId, signal }) {
      const found = program();
      if (!found.ok) throw notSent(found.why);
      const args = ["exec", "-s", sessionId, "-o", "stream-json", "--cwd", cwd, text];
      if (!argvFits(found.command, [...found.args, ...args], platform)) throw notSent(said("要发的字太长，Droid 只能从命令行收字：少发几条，或者复制过去"));
      const tool = startTool(found, args, { cwd, env: envNow(), input: null, signal, timeoutMs: TIMES.run, platform, lineMost: 16 * 1024 * 1024 });
      let accepted = false;
      let ran = false;
      let done = false;
      let told = "";
      for await (const line of tool.lines) {
        if (line.cut) continue;
        let event;
        try {
          event = JSON.parse(line.text);
        } catch {
          continue;
        }
        if (!event || typeof event !== "object") continue;
        if (event.type === "system" && !accepted) {
          accepted = true;
          const own = typeof event.session_id === "string" ? event.session_id : typeof event.sessionId === "string" ? event.sessionId : null;
          yield own && own !== sessionId ? { state: "accepted", detail: "new-session", receipt: { kind: "session", ref: words(own, 128) } } : { state: "accepted", receipt: { kind: "session", ref: sessionId } };
        } else if ((event.type === "message" || event.type === "tool_call" || event.type === "tool_result") && !ran) {
          ran = true;
          yield { state: "running" };
        } else if (event.type === "completion" && !done) {
          done = true;
          yield { state: "done" };
        } else if (event.type === "error") told = words(event.message ?? event.error, 200);
      }
      const end = await tool.exit;
      if (end.aborted || done) return;
      if (end.timedOut) throw new Error("Droid ran past its time");
      if (end.error) throw notSent(said("Droid 没有启动：{0}", end.error.message));
      if (end.code === 0) {
        yield { state: "done" };
        return;
      }
      const why = told || lastWords(end.stderr) || `exit ${end.code}`;
      if (!accepted) throw notSent(said("Droid 没有接上这个会话：{0}", why));
      yield { state: "failed", detail: why };
    },
    check() {
      return null;
    },
  };
}

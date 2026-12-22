import os from "node:os";
import path from "node:path";
import { said } from "../../shared/i18n/index.mjs";
import { argvFits, lastWords, notSent, runTool } from "./process.mjs";
import { PROGRAMS_FILE, findProgram, fixedLauncher } from "./programs.mjs";
import { dataDirectory } from "../../shared/gallery-paths.mjs";

// Antigravity (发送给 Agent, docs/workbench.md "Sending notes to an Agent"; the plan's 3.3), by its documentation alone
// (antigravity.google/docs/sidecars/): `agentapi send-message <conversation id> -- <words>`, the words one argument of their own, no
// shell. Antigravity hands agentapi to its own sidecars' PATH alone: it is looked for in agent-programs.json ("antigravity"), the PATH
// and ~/.gemini/antigravity/bin, where Antigravity keeps it (on Windows a one-line agentapi.bat that runs its language_server.exe with
// the word agentapi: that .exe run with it, the .bat never: ./programs.mjs fixedLauncher). Not found: unavailable, said so, and the
// reader copies the notes there.
//
//   sessions  none: the conversation's id is the reader's to give (a sidecar's bridge, which would list them, needs a configuration
//             written into ~/.gemini: not done).
//   send      exit 0: accepted and settled (handed to Antigravity, which says nothing more: its progress is seen there); another code,
//             failed.
//   check     none (receipts "none").

/** An Antigravity conversation's id (its documentation names none's shape: letters, digits, - and _). */
export const ANTIGRAVITY_CONVERSATION = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** How long agentapi may take to hand it over (ms). */
export const ANTIGRAVITY_TIMES = Object.freeze({ send: 60_000 });

/** The Antigravity adapter: `env`, `data`, `platform`, `home`, `times` as the others'. */
export function createAntigravityProvider({ env = undefined, data = undefined, platform = process.platform, home = undefined, times = {} } = {}) {
  const TIMES = { ...ANTIGRAVITY_TIMES, ...times };
  const envNow = () => env ?? process.env;
  const homeNow = () => home ?? os.homedir();
  const join = platform === "win32" ? path.win32 : path.posix;
  // agentapi.bat of Antigravity's own shape alone: "<…>.exe" agentapi %*.
  const shim = (file, io) => {
    const own = fixedLauncher(file, io);
    return own && own.args.length === 1 && own.args[0].toLowerCase() === "agentapi" ? own : null;
  };
  const program = () => {
    const found = findProgram("antigravity", {
      names: platform === "win32" ? ["agentapi.exe", "agentapi.cmd", "agentapi.bat"] : ["agentapi"],
      places: [join.join(homeNow(), ".gemini", "antigravity", "bin")],
      ...(data ? { data } : {}), env: envNow(), platform, home: homeNow(), shim,
    });
    if (!found.missing) return found;
    return { ok: false, why: said("没找到 agentapi：Antigravity 只把它交给自己的 sidecar。先复制批注贴过去，或者在 {0} 里写上 agentapi 的完整路径", join.join(data ?? dataDirectory(), PROGRAMS_FILE)) };
  };
  return {
    id: "antigravity",
    label: "Antigravity",
    listsSessions: false,
    reportsCwd: false,
    receipts: "none",
    idempotent: false,
    startsPrograms: true,
    sessionId: ANTIGRAVITY_CONVERSATION,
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
      const args = ["send-message", sessionId, "--", text];
      if (!argvFits(found.command, [...found.args, ...args], platform)) throw notSent(said("要发的字太长，agentapi 只能从命令行收字：少发几条，或者复制过去"));
      const out = await runTool(found, args, { cwd, env: envNow(), signal, timeoutMs: TIMES.send, platform });
      if (out.aborted) return;
      if (out.error) throw notSent(said("agentapi 没有启动：{0}", out.error.message));
      if (out.timedOut) throw new Error("agentapi did not end in time");
      if (out.code !== 0) throw notSent(said("Antigravity 没有收下：{0}", lastWords(out.stderr) || lastWords(out.stdout) || `exit ${out.code}`));
      yield { state: "accepted", detail: "handed-over", receipt: { kind: "exit", ref: null }, settled: true };
    },
    check() {
      return null;
    },
  };
}

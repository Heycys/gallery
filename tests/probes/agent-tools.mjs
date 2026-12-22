// Usage: node tests/probes/agent-tools.mjs [--out <file.json>]
//
// What this machine's Agent tools are, for 发送给 Agent (src/server/agents/codex.mjs, claude-code.mjs, droid.mjs, antigravity.mjs;
// docs/workbench.md "Sending notes to an Agent"): run by hand, never by kit:check. Read only: it sends nothing to any session, and
// writes nothing under ~/.codex or ~/.claude (nor the data folder: agent-programs.json is read). What it prints is counts and shapes,
// never a session's id, title or words.
//
//   each      whether the adapter finds its program (where, and how: agent-programs.json, the PATH, a usual place, npm's .cmd, a
//             launcher) and its --version
//   codex     `codex app-server daemon version` (a daemon runs?); `codex app-server proxy` initialized only where one runs (then
//             thread/list: how many); else proxy to a socket that is not there (how fast it fails: no daemon started by it); a stdio
//             `codex app-server` with CODEX_HOME a temporary folder (never the reader's): initialize, thread/list with a cwd filter of
//             folders, thread/queue/list and thread/turns/list of a thread there is none of (whether this Codex knows them)
//   claude    `claude agents --json` (read, its entries' kinds counted); the adapter's sessions(): how many, how many with a folder
//             and a title
//   droid, antigravity   found or not; agentapi's launcher (Antigravity's agentapi.bat) as programs.mjs reads it

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAntigravityProvider } from "../../src/server/agents/antigravity.mjs";
import { createClaudeCodeProvider } from "../../src/server/agents/claude-code.mjs";
import { createCodexProvider, rpcConnection } from "../../src/server/agents/codex.mjs";
import { createDroidProvider } from "../../src/server/agents/droid.mjs";
import { runTool, startTool } from "../../src/server/agents/process.mjs";
import { findProgram, fixedLauncher } from "../../src/server/agents/programs.mjs";

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const out = outAt >= 0 ? args[outAt + 1] : null;
// The probe starts programs: GALLERY_NO_SYSTEM_OPEN (a test environment's) left out of theirs.
const env = { ...process.env };
delete env.GALLERY_NO_SYSTEM_OPEN;
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-agent-probe-"));
const report = { at: new Date().toISOString(), platform: process.platform, node: process.version, tools: {} };
const firstLine = (text) => String(text ?? "").split(/\r?\n/).map((line) => line.trim()).find(Boolean)?.slice(0, 200) ?? "";
const timed = async (step) => {
  const began = Date.now();
  try {
    const answer = await step();
    return { ok: true, ...answer, ms: Date.now() - began };
  } catch (error) {
    return { ok: false, ms: Date.now() - began, error: firstLine(error?.message ?? error) };
  }
};
const version = async (found) => {
  const run = await runTool(found, ["--version"], { env, timeoutMs: 15_000, cwd: temporary });
  return { code: run.code, timedOut: run.timedOut, line: firstLine(run.stdout) || firstLine(run.stderr) };
};
const whereFrom = (found) => (found.ok ? { found: true, program: found.program, from: found.from, command: path.basename(found.command), args: found.args.length } : { found: false, why: found.why?.message ?? null });

try {
  // ---------- each: found? ----------
  const names = {
    codex: ["codex.exe", "codex.cmd", "codex"],
    "claude-code": ["claude.exe", "claude.cmd", "claude"],
    droid: ["droid.exe", "droid.cmd", "droid"],
  };
  const adapters = { codex: createCodexProvider({ env }), "claude-code": createClaudeCodeProvider({ env }), droid: createDroidProvider({ env }), antigravity: createAntigravityProvider({ env }) };
  for (const [id, adapter] of Object.entries(adapters)) {
    const available = adapter.available();
    report.tools[id] = { available: available.ok, program: available.program ?? null, why: available.why?.message ?? null };
  }
  for (const [id, list] of Object.entries(names)) {
    const found = findProgram(id, { names: process.platform === "win32" ? list.filter((name) => name.includes(".")) : list.filter((name) => !name.includes(".")), env, places: id === "claude-code" ? [path.join(os.homedir(), ".claude", "local")] : id === "droid" ? [path.join(os.homedir(), ".factory", "bin")] : [] });
    report.tools[id].where = whereFrom(found);
    if (found.ok) report.tools[id].version = await timed(() => version(found));
  }

  // ---------- Codex ----------
  const codexFound = findProgram("codex", { names: process.platform === "win32" ? ["codex.exe", "codex.cmd"] : ["codex"], env });
  if (codexFound.ok) {
    const codex = (report.tools.codex.probe = {});
    const daemon = await runTool(codexFound, ["app-server", "daemon", "version"], { env, timeoutMs: 20_000, cwd: temporary });
    codex.daemonVersion = { code: daemon.code, line: firstLine(daemon.stdout) || firstLine(daemon.stderr) };
    let running = false;
    try {
      running = daemon.code === 0 && Boolean(JSON.parse(daemon.stdout)) && !/failed to connect/i.test(daemon.stderr);
    } catch {}
    codex.daemonRuns = running;
    const rpcOver = async (argv, childEnv, steps) => {
      const tool = startTool(codexFound, argv, { env: childEnv, cwd: temporary, timeoutMs: 60_000 });
      const rpc = rpcConnection(tool, { requestMs: 20_000 });
      try {
        const init = await rpc.request("initialize", { clientInfo: { name: "gallery-probe", title: "Gallery probe", version: "0" }, capabilities: { experimentalApi: true, requestAttestation: false } });
        rpc.notify("initialized");
        const answers = { initialize: Object.keys(init ?? {}).sort() };
        for (const [name, method, params, shape] of steps) {
          try {
            answers[name] = { ok: true, ...shape(await rpc.request(method, params)) };
          } catch (error) {
            answers[name] = { ok: false, error: firstLine(error.message), code: error.code ?? null };
          }
        }
        return answers;
      } finally {
        await rpc.close();
      }
    };
    if (running) {
      codex.proxy = await timed(() => rpcOver(["app-server", "proxy"], env, [["threads", "thread/list", { limit: 20, sortKey: "updated_at", sortDirection: "desc" }, (page) => ({ count: Array.isArray(page?.data) ? page.data.length : null })]]));
    } else {
      const none = path.join(temporary, "none.sock");
      const proxy = await runTool(codexFound, ["app-server", "proxy", "--sock", none], { env, timeoutMs: 20_000, cwd: temporary, input: "" });
      codex.proxyWithoutDaemon = { code: proxy.code, timedOut: proxy.timedOut, line: firstLine(proxy.stderr) || firstLine(proxy.stdout) };
    }
    const home = path.join(temporary, "codex-home");
    await fs.mkdir(home, { recursive: true });
    const nobody = "019a0000-0000-7000-8000-00000000abcd";
    codex.stdio = await timed(() => rpcOver(["app-server"], { ...env, CODEX_HOME: home }, [
      ["threadListByFolders", "thread/list", { limit: 5, sortKey: "updated_at", sortDirection: "desc", cwd: [temporary, path.dirname(temporary)] }, (page) => ({ count: Array.isArray(page?.data) ? page.data.length : null })],
      ["threadList", "thread/list", { limit: 5, sortKey: "updated_at", sortDirection: "desc" }, (page) => ({ count: Array.isArray(page?.data) ? page.data.length : null })],
      ["queueList", "thread/queue/list", { threadId: nobody, limit: 5 }, (page) => ({ keys: Object.keys(page ?? {}).sort() })],
      ["turnsList", "thread/turns/list", { threadId: nobody, limit: 5, sortDirection: "desc", itemsView: "full" }, (page) => ({ keys: Object.keys(page ?? {}).sort() })],
    ]));
    codex.stdioHomeLeft = (await fs.readdir(home).catch(() => [])).sort();
  }

  // ---------- Claude Code ----------
  const claudeFound = findProgram("claude-code", { names: process.platform === "win32" ? ["claude.exe", "claude.cmd"] : ["claude"], env, places: [path.join(os.homedir(), ".claude", "local")] });
  if (claudeFound.ok) {
    const claude = (report.tools["claude-code"].probe = {});
    const agents = await runTool(claudeFound, ["agents", "--json"], { env, timeoutMs: 20_000, cwd: temporary });
    let list = null;
    try {
      list = JSON.parse(agents.stdout);
    } catch {}
    claude.agentsJson = { code: agents.code, parsed: Array.isArray(list), count: Array.isArray(list) ? list.length : null, kinds: Array.isArray(list) ? [...new Set(list.map((each) => each?.kind))].sort() : null, keys: Array.isArray(list) && list[0] ? Object.keys(list[0]).sort() : null, error: Array.isArray(list) ? null : firstLine(agents.stderr) };
    claude.configDir = env.CLAUDE_CONFIG_DIR ? "CLAUDE_CONFIG_DIR" : "~/.claude";
    claude.sessions = await timed(async () => {
      const sessions = await adapters["claude-code"].sessions({ near: process.cwd(), limit: 50 });
      return { count: sessions.length, withFolder: sessions.filter((each) => each.cwd).length, withTitle: sessions.filter((each) => each.title).length, active: sessions.filter((each) => each.active).length };
    });
  }

  // ---------- Antigravity's launcher ----------
  const geminiBin = path.join(os.homedir(), ".gemini", "antigravity", "bin");
  for (const name of process.platform === "win32" ? ["agentapi.bat", "agentapi.cmd", "agentapi.exe"] : ["agentapi"]) {
    const file = path.join(geminiBin, name);
    const there = await fs.stat(file).then((stat) => stat.isFile(), () => false);
    if (!there) continue;
    const launcher = name.endsWith(".exe") || !name.includes(".") ? null : fixedLauncher(file);
    report.tools.antigravity.launcher = { file: name, readAs: launcher ? { command: path.basename(launcher.command), args: launcher.args } : null };
  }
} finally {
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

const text = `${JSON.stringify(report, null, 2)}\n`;
if (out) await fs.writeFile(out, text);
process.stdout.write(text);

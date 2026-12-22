// A fake `claude` for tests/unit/agent-adapters.mjs (src/server/agents/claude-code.mjs), never the reader's own: `agents --json` and
// `-p --resume <id> --output-format stream-json --verbose` (its words read from its standard input). What it does is read from the
// JSON file FAKE_AGENT_CONFIG names (its "claude" part); every call is a line of JSON appended to FAKE_AGENT_LOG. A send writes the
// session's record as Claude Code does (CLAUDE_CONFIG_DIR/projects/<its folder's name>/<id>.jsonl), so that a check finds its marker.
//
//   { "agents": [{ sessionId, cwd, kind, status }], "agentsFail": false,
//     "missing": false (no such conversation: it ends 1 before its init), "initSession": "<another id>" (a new session),
//     "result": "success" | "error" | "none", "denials": [], "exitCode": 0 }

import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const cfg = (() => {
  try {
    return JSON.parse(fs.readFileSync(process.env.FAKE_AGENT_CONFIG, "utf8")).claude ?? {};
  } catch {
    return {};
  }
})();
const log = (entry) => {
  if (process.env.FAKE_AGENT_LOG) fs.appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify({ tool: "claude", pid: process.pid, argv: args, cwd: process.cwd(), ...entry })}\n`);
};
const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

if (args[0] === "--version") {
  process.stdout.write("0.0.0 (Claude Code fake)\n");
  process.exit(0);
}
if (args[0] === "agents") {
  log({ event: "agents" });
  if (cfg.agentsFail) {
    process.stderr.write("error: unknown command 'agents'\n");
    process.exit(2);
  }
  process.stdout.write(`${JSON.stringify(cfg.agents ?? [], null, 2)}\n`);
  process.exit(0);
}
if (!args.includes("-p")) {
  process.stderr.write("fake claude: interactive sessions are not faked\n");
  process.exit(2);
}

const id = args[args.indexOf("--resume") + 1];
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  log({ event: "print", session: id, stdin: input });
  if (cfg.missing) {
    process.stderr.write(`No conversation found with session ID: ${id}\n`);
    process.exit(1);
  }
  const session = cfg.initSession ?? id;
  const cwd = process.cwd();
  const folder = path.join(process.env.CLAUDE_CONFIG_DIR, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(folder, { recursive: true });
  const record = path.join(folder, `${session}.jsonl`);
  const at = () => new Date().toISOString();
  const write = (line) => fs.appendFileSync(record, `${JSON.stringify({ sessionId: session, cwd, timestamp: at(), ...line })}\n`);
  say({ type: "system", subtype: "init", session_id: session, cwd, tools: [] });
  write({ type: "user", message: { role: "user", content: input } });
  say({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "我来看一下" }] }, session_id: session });
  if (cfg.result !== "none") write({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "改好了" }], stop_reason: "end_turn" } });
  if (cfg.result === "error") say({ type: "result", subtype: "error_during_execution", is_error: true, session_id: session, permission_denials: [] });
  else if (cfg.result !== "none") say({ type: "result", subtype: "success", is_error: false, result: "改好了", session_id: session, permission_denials: cfg.denials ?? [] });
  process.exit(cfg.exitCode ?? 0);
});

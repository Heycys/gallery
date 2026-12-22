// A fake `agentapi` for tests/unit/agent-adapters.mjs (src/server/agents/antigravity.mjs), never Antigravity's own:
// `agentapi send-message <conversation id> -- <words>` (its first word `agentapi` too, as Antigravity's launcher runs it). What it does
// is read from the JSON file FAKE_AGENT_CONFIG names (its "agentapi" part: { "exitCode": 0 }); every call is a line of JSON appended
// to FAKE_AGENT_LOG.

import fs from "node:fs";

const args = process.argv.slice(2);
const cfg = (() => {
  try {
    return JSON.parse(fs.readFileSync(process.env.FAKE_AGENT_CONFIG, "utf8")).agentapi ?? {};
  } catch {
    return {};
  }
})();
if (process.env.FAKE_AGENT_LOG) fs.appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify({ tool: "agentapi", pid: process.pid, argv: args, cwd: process.cwd() })}\n`);
const words = args[0] === "agentapi" ? args.slice(1) : args;
if (words[0] !== "send-message" || words[2] !== "--" || words.length !== 4) {
  process.stderr.write("usage: agentapi send-message <conversation_id> <prompt>\n");
  process.exit(2);
}
const code = cfg.exitCode ?? 0;
if (code !== 0) process.stderr.write(`Error: conversation ${words[1]} not found\n`);
else process.stdout.write("sent\n");
process.exit(code);

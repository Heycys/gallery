// A fake `droid` for tests/unit/agent-adapters.mjs (src/server/agents/droid.mjs), never the reader's own: `droid exec -s <id> -o
// stream-json --cwd <folder> <words>`, its stream as Factory documents it. What it does is read from the JSON file FAKE_AGENT_CONFIG
// names (its "droid" part); every call is a line of JSON appended to FAKE_AGENT_LOG.
//
//   { "run": "complete" | "no-completion" | "fail-before" (no such session: it ends 1 before saying anything) | "fail-after" (an error
//     once it started: it ends 2), "initSession": "<another id>" }

import fs from "node:fs";

const args = process.argv.slice(2);
const cfg = (() => {
  try {
    return JSON.parse(fs.readFileSync(process.env.FAKE_AGENT_CONFIG, "utf8")).droid ?? {};
  } catch {
    return {};
  }
})();
if (process.env.FAKE_AGENT_LOG) fs.appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify({ tool: "droid", pid: process.pid, argv: args, cwd: process.cwd() })}\n`);
const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
if (args[0] === "--version") {
  process.stdout.write("droid 0.0.0-fake\n");
  process.exit(0);
}
if (args[0] !== "exec") process.exit(2);
const session = args[args.indexOf("-s") + 1];
const run = cfg.run ?? "complete";
if (run === "fail-before") {
  process.stderr.write(`Error: session ${session} not found\n`);
  process.exit(1);
}
say({ type: "system", subtype: "init", session_id: cfg.initSession ?? session, cwd: args[args.indexOf("--cwd") + 1] });
say({ type: "message", role: "assistant", id: "m1", text: "我来看一下", session_id: session });
say({ type: "tool_call", id: "c1", toolName: "Read", parameters: {}, session_id: session });
if (run === "fail-after") {
  say({ type: "error", message: "this needs a higher autonomy level (--auto)" });
  process.exit(2);
}
if (run === "complete") say({ type: "completion", finalText: "改好了", session_id: session });
process.exit(0);

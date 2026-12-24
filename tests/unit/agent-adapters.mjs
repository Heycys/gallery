import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { createRequestCheck } from "../../src/server/request-check.mjs";
import { createFileRegistry } from "../../src/server/file-registry.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { REAL_PROVIDERS, checkProvider, sessionIdOk } from "../../src/server/agents/providers.mjs";
import { advance, createAgents } from "../../src/server/agents/service.mjs";
import { createFakeProvider } from "../../src/server/agents/fake.mjs";
import { CODEX_THREAD, createCodexProvider, folderAndAbove, turnState } from "../../src/server/agents/codex.mjs";
import { createClaudeCodeProvider, projectFolderName } from "../../src/server/agents/claude-code.mjs";
import { createDroidProvider } from "../../src/server/agents/droid.mjs";
import { createAntigravityProvider } from "../../src/server/agents/antigravity.mjs";
import { OUTPUT_MOST, argvFits, lineSplitter, runTool, startTool, tailKeeper } from "../../src/server/agents/process.mjs";
import { findProgram, fixedLauncher } from "../../src/server/agents/programs.mjs";

// 发送给 Agent's four tools (0.5.2; src/server/agents/codex.mjs, claude-code.mjs, droid.mjs, antigravity.mjs; docs/workbench.md
// "Sending notes to an Agent"), each run against a fake of its program (tests/fixtures/agents/fake-*.mjs: on Windows through an
// npm-style .cmd beside it, which the adapters run as Node and its script, the way they run the real ones), never the reader's own:
// the test's environment has an empty PATH, a home and an APPDATA of its own, and agent-programs.json names the fakes. Each walks its
// states: Codex on a daemon (its queue, a thread busy with another turn, an approval it never answers, a failed turn, a Codex with no
// queue), with no daemon (`codex queue`) and with initialize refused; Claude Code's sessions read from records, its init of another
// session, a permission denied, an error, a session open in a terminal (busy-elsewhere), its receipt found in the session's record;
// Droid's stream and its ends; Antigravity handed over and settled, agentapi not found, Antigravity's own launcher. Neither the session
// id nor the words are ever a command line's but as one argument of their own (the words never but where the tool has no other way:
// Droid, agentapi, codex queue); a .cmd that is not npm's is refused; an output past its bound keeps its tail. Then the service with
// them: settled deliveries let their session go and are never asked again, ready's refusal is the send's 409, and Codex end to end.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-agent-adapters-")));
const win = process.platform === "win32";
const fixtures = path.join(projectRoot, "tests", "fixtures", "agents");
const home = path.join(temporary, "home");
const data = path.join(temporary, "data");
const bin = path.join(temporary, "bin");
const work = path.join(temporary, "work");
const docs = path.join(work, "docs");
const elsewhere = path.join(temporary, "elsewhere");
const claudeDir = path.join(temporary, "claude");
const configFile = path.join(temporary, "fakes.json");
const logFile = path.join(temporary, "calls.jsonl");
const store = path.join(temporary, "codex-store.json");
for (const folder of [home, data, bin, docs, elsewhere, claudeDir, path.join(temporary, "appdata")]) await fs.mkdir(folder, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(test, what, { ms = 10_000 } = {}) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`waited ${ms} ms for ${what}`);
    await sleep(25);
  }
}

// The fakes put where the adapters find them: agent-programs.json names each.
async function install(name, script) {
  if (win) {
    const modules = path.join(bin, "node_modules", "fake-agents");
    await fs.mkdir(modules, { recursive: true });
    await fs.copyFile(path.join(fixtures, script), path.join(modules, script));
    const shim = (await fs.readFile(path.join(fixtures, "npm-shim.cmd"), "utf8")).replace("@openai\\codex\\bin\\codex.js", `fake-agents\\${script}`);
    await fs.writeFile(path.join(bin, `${name}.cmd`), shim);
    return path.join(bin, `${name}.cmd`);
  }
  const file = path.join(bin, name);
  await fs.writeFile(file, `#!${process.execPath}\n${await fs.readFile(path.join(fixtures, script), "utf8")}`);
  await fs.chmod(file, 0o755);
  return file;
}
const programs = { codex: await install("codex", "fake-codex.mjs"), "claude-code": await install("claude", "fake-claude.mjs"), droid: await install("droid", "fake-droid.mjs"), antigravity: await install("agentapi", "fake-agentapi.mjs") };
await fs.writeFile(path.join(data, "agent-programs.json"), JSON.stringify(programs));

// The tools' environment: nothing of the reader's (an empty PATH, the test's own home, APPDATA and Claude Code's folder).
const env = Object.fromEntries(Object.entries({
  SystemRoot: process.env.SystemRoot, SYSTEMROOT: process.env.SYSTEMROOT, windir: process.env.windir, TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR,
  [win ? "Path" : "PATH"]: "", HOME: home, USERPROFILE: home, APPDATA: path.join(temporary, "appdata"),
  CLAUDE_CONFIG_DIR: claudeDir, FAKE_AGENT_CONFIG: configFile, FAKE_AGENT_LOG: logFile,
}).filter(([, value]) => typeof value === "string"));
const options = { env, data, home };
const fakes = (value) => fs.writeFile(configFile, JSON.stringify(value));
const calls = async (tool) => (await fs.readFile(logFile, "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => !tool || entry.tool === tool);
const forget = () => fs.writeFile(logFile, "");
const collect = async (iterable) => {
  const out = [];
  for await (const event of iterable) out.push(event);
  return out;
};
const states = (events) => events.map((event) => event.state);
let serial = 0;
const deliveryId = () => `d-${String(++serial).padStart(2, "a").replace(/\d/g, (digit) => "abcdefghij"[digit])}${"q".repeat(24)}`;
// The words as the service sends them: the marker, then the notes, with what a shell would read as its own.
const wordsOf = (id) => `（Gallery 投递 ${id}，文档 ~fp-x/y）\n\n## 批注\n\n1. 把分母补上 & "引号" 'single' $HOME %PATH% | > < ^ \`tick\``;
const sending = (id, sessionId, cwd = work) => ({ delivery: { id, sessionId, cwd }, text: wordsOf(id), cwd, sessionId });
const onlyOwnArgument = (argv, value, what) => {
  assert.ok(argv.includes(value), `${what}: an argument of its own`);
  assert.ok(!argv.some((each) => each !== value && each.includes(value)), `${what}: in no other argument`);
};

// ---------- the pieces ----------
{
  for (const adapter of REAL_PROVIDERS) assert.deepEqual(checkProvider(adapter), [], `${adapter.id}: an adapter's shape`);
  assert.deepEqual(REAL_PROVIDERS.map((each) => each.id), ["codex", "claude-code", "droid", "antigravity"]);
  assert.ok(REAL_PROVIDERS.every((each) => each.startsPrograms), "each starts a program (none while GALLERY_NO_SYSTEM_OPEN is set)");
  const [codex, claude, droid, antigravity] = REAL_PROVIDERS;
  assert.deepEqual([codex.listsSessions, claude.listsSessions, droid.listsSessions, antigravity.listsSessions], [true, true, false, false]);
  assert.deepEqual([codex.receipts, claude.receipts, droid.receipts, antigravity.receipts], ["events", "events", "exit", "none"]);
  assert.deepEqual([codex.idempotent, claude.idempotent, droid.idempotent, antigravity.idempotent], [true, false, false, false], "Codex alone: a retry asks first and sends by the same id");
  for (const bad of ["-rf", "--resume", "a b", "../x", "x".repeat(129)]) for (const adapter of REAL_PROVIDERS) assert.equal(sessionIdOk(adapter, bad), false, `${adapter.id}: ${bad}`);
  assert.equal(sessionIdOk(codex, "019a2b3c-4d5e-7f70-8192-a3b4c5d6e7f8"), true);
  assert.equal(sessionIdOk(codex, "my session"), false, "Codex: a thread's id, never its name");
  assert.equal(sessionIdOk(droid, "abc_123-x"), true);
  assert.equal(sessionIdOk(antigravity, "conv:1"), false);

  // Lines: a long one keeps its tail; \r\n; the last without its newline.
  const split = lineSplitter(10);
  assert.deepEqual(split.push("ab\r\ncd"), [{ text: "ab", cut: false }]);
  assert.deepEqual(split.push(`${"x".repeat(25)}\nlast`), [{ text: "x".repeat(10), cut: true }], "a line past its bound: its tail, said cut");
  assert.deepEqual(split.end(), [{ text: "last", cut: false }]);
  const tail = tailKeeper(5);
  tail.push("abcdefgh");
  assert.deepEqual([tail.text(), tail.cut], ["defgh", true]);
  assert.equal(argvFits("C:\\x\\droid.exe", ["exec", "x".repeat(40_000)], "win32"), false, "Windows: past its command line");
  assert.equal(argvFits("C:\\x\\droid.exe", ["exec", "x".repeat(10_000)], "win32"), true);
  assert.equal(argvFits("/usr/bin/droid", ["exec", "x".repeat(130 * 1024)], "linux"), false, "Linux: one argument past 128 KB");
  assert.equal(argvFits("/usr/bin/droid", ["exec", "x".repeat(64 * 1024)], "linux"), true);

  // A program: never while GALLERY_NO_SYSTEM_OPEN is set; its output past OUTPUT_MOST keeps its tail; aborted, it ends.
  const node = { command: process.execPath, args: [] };
  assert.throws(() => startTool(node, ["-e", "0"], { env: { ...env, GALLERY_NO_SYSTEM_OPEN: "1" } }), (error) => error.notSent === true, "GALLERY_NO_SYSTEM_OPEN: nothing started");
  const big = await runTool(node, ["-e", `const line = "y".repeat(1023) + "\\n"; let n = ${Math.ceil(OUTPUT_MOST / 1024) + 512}; const go = () => { while (n > 0) { n--; if (!process.stdout.write(line)) return process.stdout.once("drain", go); } process.stdout.write("the end\\n"); }; go();`], { env, timeoutMs: 60_000 });
  assert.equal(big.code, 0);
  assert.ok(big.cut && big.stdout.length <= OUTPUT_MOST, "past OUTPUT_MOST: its tail alone");
  assert.ok(big.stdout.endsWith("the end\n"), "…the tail");
  const longLine = await runTool(node, ["-e", `process.stdout.write("z".repeat(${1.5 * 1024 * 1024}) + "\\nok\\n")`], { env, timeoutMs: 60_000 });
  assert.ok(longLine.cut && longLine.stdout.endsWith("ok\n"), "a line past LINE_MOST: cut");
  const controller = new AbortController();
  const waiting = startTool(node, ["-e", "setTimeout(() => {}, 60000)"], { env, signal: controller.signal, input: null });
  setTimeout(() => controller.abort(), 200);
  const ended = await waiting.exit;
  assert.equal(ended.aborted, true, "aborted: the program ended");
  const timed = await runTool(node, ["-e", "setTimeout(() => {}, 60000)"], { env, timeoutMs: 300 });
  assert.equal(timed.timedOut, true);

  assert.deepEqual(folderAndAbove("/a/b", "linux"), ["/a/b", "/a", "/"]);
  assert.deepEqual(folderAndAbove("C:\\a\\b", "win32"), ["C:\\a\\b", "C:\\a", "C:\\"]);
  assert.equal(turnState({ status: "inProgress" }, { type: "active", activeFlags: ["waitingOnUserInput"] }), "needs-input");
  assert.equal(turnState({ status: "interrupted" }), "failed");
  assert.equal(projectFolderName("/srv/sample_repo.v2"), "-srv-sample-repo-v2", "Claude Code's name for a project's folder: each character not a letter or a digit a -");
  assert.equal(projectFolderName("/srv/报告"), "-srv---", "…a Chinese one too");

  // The service's settled: a state not ended kept, once.
  const handed = { state: "sending", states: [] };
  assert.equal(advance(handed, { state: "accepted", settled: true }), true);
  assert.ok(handed.settled, "settled");
  assert.equal(advance(handed, { state: "accepted", settled: true }), false, "once");
  const ended_ = { state: "done", states: [] };
  assert.equal(advance(ended_, { state: "done", settled: true }), false, "an ended one: nothing to settle");
  assert.equal(ended_.settled, undefined);
}

// ---------- finding a program: Antigravity's launcher ----------
{
  const none = createAntigravityProvider({ env, data: path.join(temporary, "no-data"), home });
  const answer = none.available();
  assert.equal(answer.ok, false, "agentapi nowhere: not available");
  assert.match(answer.why.message, /agentapi/);
  assert.match(answer.why.message, /复制批注/, "…and the reader copies the notes");
  if (win) {
    const launchers = path.join(temporary, "launchers");
    await fs.mkdir(launchers, { recursive: true });
    const write = (name, text) => fs.writeFile(path.join(launchers, name), text);
    await write("good.bat", `@echo off\r\n"${process.execPath}" agentapi %*\r\n`);
    await write("two.bat", `@echo off\r\n"${process.execPath}" agentapi %*\r\ndel x\r\n`);
    await write("switch.bat", `"${process.execPath}" /c %*\r\n`);
    await write("relative.bat", `"node.exe" agentapi %*\r\n`);
    assert.deepEqual(fixedLauncher(path.join(launchers, "good.bat")), { command: process.execPath, args: ["agentapi"] }, "Antigravity's agentapi.bat: its .exe and the word");
    for (const name of ["two.bat", "switch.bat", "relative.bat"]) assert.equal(fixedLauncher(path.join(launchers, name)), null, `${name}: not of that shape`);
    const shim = (file) => fixedLauncher(file);
    const found = findProgram("antigravity", { names: ["agentapi.exe", "agentapi.bat"], data: path.join(temporary, "no-data"), env: { Path: "" }, places: [launchers], shim, home });
    assert.equal(found.ok, false, "good.bat is not named agentapi.bat");
    await write("agentapi.bat", `@echo off\r\n"${process.execPath}" agentapi %*\r\n`);
    const viaLauncher = findProgram("antigravity", { names: ["agentapi.exe", "agentapi.bat"], data: path.join(temporary, "no-data"), env: { Path: "" }, places: [launchers], shim, home });
    assert.deepEqual([viaLauncher.ok, viaLauncher.command, viaLauncher.args], [true, process.execPath, ["agentapi"]], "the .exe run with the word, the .bat never");
    assert.equal(findProgram("antigravity", { names: ["agentapi.bat"], data: path.join(temporary, "no-data"), env: { Path: "" }, places: [launchers], home }).ok, false, "with no shim: a .bat refused");
    await write("agentapi.bat", `@echo off\r\n"${path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe")}" agentapi %*\r\n`);
    assert.equal(findProgram("antigravity", { names: ["agentapi.bat"], data: path.join(temporary, "no-data"), env: { Path: "" }, places: [launchers], shim, home }).ok, false, "a launcher of cmd.exe: refused");
    // Where Antigravity keeps it: ~/.gemini/antigravity/bin.
    const geminiHome = path.join(temporary, "gemini-home");
    await fs.mkdir(path.join(geminiHome, ".gemini", "antigravity", "bin"), { recursive: true });
    await fs.writeFile(path.join(geminiHome, ".gemini", "antigravity", "bin", "agentapi.bat"), `@echo off\r\n"${process.execPath}" agentapi %*\r\n`);
    assert.equal(createAntigravityProvider({ env, data: path.join(temporary, "no-data"), home: geminiHome }).available().ok, true, "Antigravity's own place, its launcher");
    // Another .cmd than npm's, named in agent-programs.json: refused, said.
    const otherData = path.join(temporary, "other-data");
    await fs.mkdir(otherData, { recursive: true });
    await write("droid.cmd", "@echo off\r\nnode droid.js %*\r\n");
    await fs.writeFile(path.join(otherData, "agent-programs.json"), JSON.stringify({ droid: path.join(launchers, "droid.cmd") }));
    const refused = createDroidProvider({ env, data: otherData, home }).available();
    assert.equal(refused.ok, false, "a .cmd that is not npm's: refused");
    assert.match(refused.why.message, /\.cmd/);
  }
}

// ---------- Codex ----------
const T1 = "019a0000-0000-7000-8000-000000000001";
const T2 = "019a0000-0000-7000-8000-000000000002";
const T3 = "019a0000-0000-7000-8000-000000000003";
assert.ok([T1, T2, T3].every((id) => CODEX_THREAD.test(id)));
const threads = [
  { id: T1, name: "报告的会话", preview: "写一份报告", cwd: work, updatedAt: 1_797_000_100, status: { type: "idle" } },
  { id: T2, name: null, preview: "别的项目\n第二行", cwd: elsewhere, updatedAt: 1_797_000_300, status: { type: "active", activeFlags: [] } },
  { id: T3, name: null, preview: "文档文件夹里的", cwd: docs, updatedAt: 1_797_000_200, status: { type: "notLoaded" } },
];
const codexFakes = (extra = {}) => fakes({ codex: { daemon: true, queue: true, turn: "complete", threads, store, ...extra } });
const codex = createCodexProvider({ ...options, times: { connect: 5000, request: 5000, idle: 1500, listen: 20_000, list: 15_000, check: 15_000, queueCommand: 15_000 } });
{
  await codexFakes();
  assert.deepEqual(codex.available(), { ok: true, program: programs.codex });
  await forget();
  const sessions = await codex.sessions({ near: docs, limit: 50 });
  assert.deepEqual(sessions.map((each) => each.id), [T3, T1, T2], "the threads whose folder holds the document's first (the cwd filter), then the rest");
  assert.deepEqual(sessions.find((each) => each.id === T1), { id: T1, title: "报告的会话", cwd: work, updatedAt: new Date(1_797_000_100 * 1000).toISOString(), active: false });
  assert.equal(sessions.find((each) => each.id === T2).title, "别的项目 第二行", "no name: its preview, on one line");
  assert.equal(sessions.find((each) => each.id === T2).active, true);
  const listed = (await calls("codex")).filter((each) => each.event === "request" && each.method === "thread/list");
  assert.ok(listed.some((each) => Array.isArray(each.params.cwd) && each.params.cwd.includes(docs) && each.params.cwd.includes(work)), "asked by the document's folder and those above it");
  assert.ok((await calls("codex")).every((each) => JSON.stringify(each.argv) === JSON.stringify(["app-server", "proxy"])), "the daemon's, by its proxy");

  // On the daemon: the queue, then its turn.
  await forget();
  const first = deliveryId();
  const events = await collect(codex.send(sending(first, T1)));
  assert.deepEqual(states(events), ["queued", "accepted", "running", "done"], JSON.stringify(events));
  assert.equal(events[0].receipt.kind, "queue");
  const log = await calls("codex");
  const added = log.find((each) => each.method === "thread/queue/add");
  assert.equal(added.params.clientUserMessageId, first, "the delivery's id its clientUserMessageId");
  assert.equal(added.params.input[0].text, wordsOf(first), "the words as they are, on its standard input");
  assert.ok(log.some((each) => each.method === "thread/resume"), "the thread loaded on the daemon");
  assert.ok(log.every((each) => !each.argv.some((arg) => arg.includes(first) || arg.includes(T1))), "neither the words nor the thread on a command line");
  assert.equal(log.filter((each) => each.event === "executed").length, 1, "run once");
  const firstTurn = JSON.parse(await fs.readFile(store, "utf8")).turns[T1].at(-1).id;
  assert.deepEqual(await codex.check({ delivery: { id: first }, sessionId: T1 }), { found: true, state: "done", receipt: { kind: "turn", ref: firstTurn } }, "its check: the turn that holds its message");
  assert.deepEqual(await codex.check({ delivery: { id: deliveryId() }, sessionId: T1 }), { found: false }, "neither queued nor in a turn: not found");
  assert.ok((await calls("codex")).some((each) => each.method === "thread/read" && each.params.includeTurns === true), "a thread not loaded there: its turns read by thread/read (as Codex 0.174 answers thread/turns/list)");
  await codexFakes({ padding: 3 * 1024 * 1024 });
  assert.equal((await codex.check({ delivery: { id: first }, sessionId: T1 })).state, "done", "an answer of a line past 1 MB read");
  await codexFakes();
  assert.equal(await codex.check({ delivery: { id: first }, sessionId: "019a0000-0000-7000-8000-0000000000ff" }), null, "a thread Codex has none of: it cannot tell");

  // A thread running a turn already: queued until the queue starts it.
  await codexFakes({ busy: true, drainMs: 150 });
  assert.deepEqual(states(await collect(codex.send(sending(deliveryId(), T1)))), ["queued", "running", "done"], "queued, then run as the queue drains");

  // An approval asked: needs-input, never answered here; the listen ends after its idle time (the watch asks from then on).
  await codexFakes({ turn: "needs-input" });
  await forget();
  const asking = deliveryId();
  const began = Date.now();
  assert.deepEqual(states(await collect(codex.send(sending(asking, T1)))), ["queued", "accepted", "running", "needs-input"]);
  assert.ok(Date.now() - began >= 1400, "listened until its idle time");
  assert.ok(!(await calls("codex")).some((each) => each.event === "answered"), "Codex's approval request never answered by Gallery");
  assert.deepEqual((await codex.check({ delivery: { id: asking }, sessionId: T1 })).state, "needs-input", "its check: waiting on the reader");

  // A turn that failed.
  await codexFakes({ turn: "fail" });
  const failed = await collect(codex.send(sending(deliveryId(), T1)));
  assert.deepEqual(states(failed), ["queued", "accepted", "running", "failed"]);
  assert.match(failed.at(-1).detail, /broke off/);

  // A Codex with no queue: thread/resume and turn/start.
  await codexFakes({ queue: false });
  await forget();
  const direct = deliveryId();
  assert.deepEqual(states(await collect(codex.send(sending(direct, T1)))), ["accepted", "running", "done"]);
  assert.equal((await calls("codex")).find((each) => each.method === "turn/start").params.clientUserMessageId, direct);

  // A thread Codex has none of: refused, nothing handed over.
  await codexFakes();
  await assert.rejects(collect(codex.send(sending(deliveryId(), "019a0000-0000-7000-8000-0000000000ff"))), (error) => error.notSent === true);

  // initialize refused, or no daemon: codex queue (the words one argument of their own), queued alone.
  for (const extra of [{ initFails: true }, { daemon: false }]) {
    await codexFakes(extra);
    await forget();
    const id = deliveryId();
    const queued = await collect(codex.send(sending(id, T1)));
    assert.deepEqual(queued.map((each) => [each.state, each.detail]), [["queued", "queue-command"]], JSON.stringify(extra));
    const command = (await calls("codex")).find((each) => each.event === "queue-command");
    assert.deepEqual(command.argv, ["queue", "--thread", T1, "--message", wordsOf(id), "--resume"], "codex queue: the thread and the words each one argument, verbatim");
    onlyOwnArgument(command.argv, wordsOf(id), "the words");
    if (extra.daemon === false) {
      assert.deepEqual(await codex.check({ delivery: { id }, sessionId: T1 }), { found: true, state: "queued" }, "no daemon: a stdio app-server finds it in the queue by its marker");
      assert.ok((await calls("codex")).some((each) => each.event === "serve" && each.daemon === false), "…one of its own, to read");
      assert.equal((await codex.sessions({ near: null, limit: 10 })).length, 3, "the list too");
    }
  }
  await codexFakes({ daemon: false, queueCommandFails: true });
  await assert.rejects(collect(codex.send(sending(deliveryId(), T1))), (error) => error.notSent === true && /thread not found/.test(error.message), "codex queue refused: not sent, said");
}

// ---------- Claude Code ----------
const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const S3 = "33333333-3333-4333-8333-333333333333";
const S4 = "44444444-4444-4444-8444-444444444444";
const S9 = "99999999-9999-4999-8999-999999999999";
{
  const record = async (folder, id, lines) => {
    const dir = path.join(claudeDir, "projects", projectFolderName(folder));
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, `${id}.jsonl`), lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n") + "\n");
  };
  await record(work, S1, [
    { type: "user", sessionId: S1, cwd: work, timestamp: "2026-12-20T08:00:00.000Z", message: { role: "user", content: "请帮我写报告" } },
    { type: "assistant", sessionId: S1, cwd: work, timestamp: "2026-12-20T08:01:00.000Z", message: { role: "assistant", content: [{ type: "text", text: "好" }], stop_reason: "end_turn" } },
    { type: "custom-title", sessionId: S1, customTitle: "报告的会话" },
  ]);
  await record(elsewhere, S2, [
    { type: "user", sessionId: S2, cwd: elsewhere, timestamp: "2026-12-20T09:00:00.000Z", message: { role: "user", content: "<command-name>/clear</command-name>" } },
    { type: "user", sessionId: S2, cwd: elsewhere, timestamp: "2026-12-20T09:01:00.000Z", message: { role: "user", content: [{ type: "text", text: "第二个项目" }] } },
  ]);
  await record(elsewhere, S3, ["not json at all", "{broken"]);
  await record(docs, S4, [
    { type: "user", sessionId: S4, cwd: docs, timestamp: "2026-12-20T07:00:00.000Z", message: { role: "user", content: "很长的会话" } },
    ...Array.from({ length: 200 }, (_, index) => ({ type: "assistant", sessionId: S4, cwd: docs, timestamp: "2026-12-20T07:30:00.000Z", message: { role: "assistant", content: [{ type: "text", text: `${index} ${"字".repeat(200)}` }] } })),
    { type: "custom-title", sessionId: S4, customTitle: "长会话的名字" },
    { type: "assistant", sessionId: S4, cwd: docs, timestamp: "2026-12-20T07:45:00.000Z", message: { role: "assistant", content: [{ type: "text", text: "完" }], stop_reason: "end_turn" } },
  ]);
  const agents = [{ pid: 1, cwd: elsewhere, kind: "interactive", startedAt: 1, sessionId: S2, name: "第二个项目", status: "busy" }];
  await fakes({ claude: { agents } });
  const claude = createClaudeCodeProvider(options);
  assert.equal(claude.available().ok, true);
  const sessions = await claude.sessions({ near: docs, limit: 50 });
  assert.deepEqual(sessions.slice(0, 2).map((each) => each.id).sort(), [S1, S4].sort(), "the document's folder's and those above it first");
  const one = sessions.find((each) => each.id === S1);
  assert.deepEqual(one, { id: S1, title: "报告的会话", cwd: work, updatedAt: "2026-12-20T08:01:00.000Z", active: false }, "its title (/rename), folder, last activity");
  assert.equal(sessions.find((each) => each.id === S2).title, "第二个项目", "no title: its first prompt, past a command's wrapper");
  assert.equal(sessions.find((each) => each.id === S2).active, true, "claude agents --json: it runs");
  assert.deepEqual(sessions.find((each) => each.id === S3), { id: S3, title: "", cwd: null, updatedAt: sessions.find((each) => each.id === S3).updatedAt, active: false }, "a record that does not read: its id alone");
  assert.equal(sessions.find((each) => each.id === S4).title, "长会话的名字", "a long record's title from its end");
  assert.equal(sessions.find((each) => each.id === S4).updatedAt, "2026-12-20T07:45:00.000Z");

  // Open in a terminal: busy-elsewhere; where claude agents does not answer, it cannot tell.
  const open = await claude.ready({ sessionId: S2 });
  assert.deepEqual([open.ok, open.reason], [false, "busy-elsewhere"]);
  assert.match(open.message, /复制批注/);
  assert.deepEqual(await claude.ready({ sessionId: S1 }), { ok: true });
  await fakes({ claude: { agentsFail: true } });
  assert.deepEqual(await claude.ready({ sessionId: S2 }), { ok: true }, "claude agents unanswered: it cannot tell");

  // A send: the words on its standard input, the session one argument of its own, in the session's own folder.
  await fakes({ claude: {} });
  await forget();
  const first = deliveryId();
  const events = await collect(claude.send(sending(first, S1)));
  assert.deepEqual(states(events), ["accepted", "running", "done"]);
  assert.deepEqual(events[0].receipt, { kind: "session", ref: S1 });
  const printed = (await calls("claude")).find((each) => each.event === "print");
  assert.deepEqual(printed.argv, ["-p", "--resume", S1, "--output-format", "stream-json", "--verbose"], "no switch that widens what it may do");
  assert.equal(printed.stdin, wordsOf(first), "the words on its standard input, as they are");
  assert.equal(await fs.realpath(printed.cwd), await fs.realpath(work), "in the session's own folder");
  assert.deepEqual(await claude.check({ delivery: { id: first, cwd: work }, sessionId: S1 }), { found: true, state: "done" }, "its marker in the session's record, the turn ended");
  assert.deepEqual(await claude.check({ delivery: { id: deliveryId(), cwd: work }, sessionId: S1 }), { found: false });
  assert.deepEqual(await claude.check({ delivery: { id: first, cwd: work }, sessionId: S9 }), { found: false }, "a session with no record");
  assert.equal(await createClaudeCodeProvider({ ...options, env: { ...env, CLAUDE_CONFIG_DIR: path.join(temporary, "none") } }).check({ delivery: { id: first }, sessionId: S1 }), null, "no records at all: it cannot tell");

  // Another session's init: accepted, new-session, that id the receipt.
  await fakes({ claude: { initSession: S9 } });
  const forked = await collect(claude.send(sending(deliveryId(), S1)));
  assert.deepEqual(forked[0], { state: "accepted", detail: "new-session", receipt: { kind: "session", ref: S9 } });
  // A permission denied: needs-input, settled.
  await fakes({ claude: { denials: [{ tool_name: "Bash" }] } });
  const denied = await collect(claude.send(sending(deliveryId(), S1)));
  assert.deepEqual(denied.at(-1), { state: "needs-input", detail: "permission", settled: true });
  // An error.
  await fakes({ claude: { result: "error" } });
  assert.deepEqual(states(await collect(claude.send(sending(deliveryId(), S1)))), ["accepted", "running", "failed"]);
  // No such conversation: not sent; ended with no result once it took it: thrown (unknown).
  await fakes({ claude: { missing: true } });
  await assert.rejects(collect(claude.send(sending(deliveryId(), S1))), (error) => error.notSent === true && /No conversation found/.test(error.message));
  await fakes({ claude: { result: "none", exitCode: 1 } });
  await assert.rejects(collect(claude.send(sending(deliveryId(), S1))), (error) => !error.notSent);
}

// ---------- Factory Droid ----------
{
  const droid = createDroidProvider(options);
  assert.equal(droid.available().ok, true);
  assert.deepEqual(await droid.sessions(), []);
  assert.equal(await droid.check({ delivery: { id: "d-x" } }), null, "nothing to ask");
  await fakes({ droid: { run: "complete" } });
  await forget();
  const id = deliveryId();
  assert.deepEqual(states(await collect(droid.send(sending(id, "droid-1")))), ["accepted", "running", "done"]);
  const run = (await calls("droid")).at(-1);
  assert.deepEqual(run.argv, ["exec", "-s", "droid-1", "-o", "stream-json", "--cwd", work, wordsOf(id)], "no --auto; the words its last argument, verbatim");
  onlyOwnArgument(run.argv, wordsOf(id), "the words");
  await fakes({ droid: { run: "no-completion" } });
  assert.deepEqual(states(await collect(droid.send(sending(deliveryId(), "droid-1")))), ["accepted", "running", "done"], "ended 0 with no completion: done");
  await fakes({ droid: { run: "fail-after" } });
  const failed = await collect(droid.send(sending(deliveryId(), "droid-1")));
  assert.deepEqual(states(failed), ["accepted", "running", "failed"]);
  assert.match(failed.at(-1).detail, /--auto/, "what it said, said");
  await fakes({ droid: { run: "fail-before" } });
  await assert.rejects(collect(droid.send(sending(deliveryId(), "droid-1"))), (error) => error.notSent === true, "nothing taken: not sent");
  if (win) {
    const long = { ...sending(deliveryId(), "droid-1"), text: "x".repeat(40_000) };
    await assert.rejects(collect(droid.send(long)), (error) => error.notSent === true && /太长/.test(error.message), "past Windows' command line: not sent, said");
  }
}

// ---------- Antigravity ----------
{
  const antigravity = createAntigravityProvider(options);
  assert.equal(antigravity.available().ok, true);
  await fakes({ agentapi: { exitCode: 0 } });
  await forget();
  const id = deliveryId();
  const events = await collect(antigravity.send(sending(id, "conv-1")));
  assert.deepEqual(events, [{ state: "accepted", detail: "handed-over", receipt: { kind: "exit", ref: null }, settled: true }], "handed over and settled");
  assert.deepEqual((await calls("agentapi")).at(-1).argv, ["send-message", "conv-1", "--", wordsOf(id)]);
  await fakes({ agentapi: { exitCode: 3 } });
  await assert.rejects(collect(antigravity.send(sending(deliveryId(), "conv-1"))), (error) => error.notSent === true && /not found/.test(error.message));
}

// ---------- the service with them ----------
{
  const proj = path.join(temporary, "space", "proj");
  const projId = newFolderId();
  const workId = newFolderId();
  const roots = { [projId]: proj, [workId]: work };
  const rootOf = (id) => roots[String(id).replace(/^fp-/, "")] ?? null;
  const serviceData = path.join(temporary, "service-data");
  await fs.mkdir(serviceData, { recursive: true });
  await fs.copyFile(path.join(data, "agent-programs.json"), path.join(serviceData, "agent-programs.json"));
  const documentStates = createDocumentStates({ data: serviceData });
  const files = createFileRegistry({ data: serviceData, states: documentStates, rootOf, logger: { warn() {}, info() {}, log() {}, error: console.error } });
  const page = `<!doctype html><html><head><meta name="gallery:format" content="doc"><title>A</title></head><body><main><p data-block-id="abcdefgh">比例是 30%</p></main></body></html>`;
  await fs.mkdir(proj, { recursive: true });
  await fs.writeFile(path.join(proj, "报告.html"), page);
  await fs.writeFile(path.join(docs, "报告.html"), page);
  const docA = (await files.register({ folderId: projId, relativePath: "报告.html" })).fileId;
  const docW = (await files.register({ folderId: workId, relativePath: "docs/报告.html" })).fileId;
  const noteFile = (id) => ({ v: 1, items: [{ id, created: 1, updated: 1, text: "把分母补上", anchor: { kind: "text", blocks: ["abcdefgh"], quote: "比例是 30%" }, status: "open" }] });
  await fs.mkdir(path.dirname(documentStates.for(docA).annotations), { recursive: true });
  await fs.writeFile(documentStates.for(docA).annotations, JSON.stringify(noteFile("n1")));
  await fs.mkdir(path.dirname(documentStates.for(docW).annotations), { recursive: true });
  await fs.writeFile(documentStates.for(docW).annotations, JSON.stringify(noteFile("w1")));
  const token = "t".repeat(40);
  const edits = createRequestCheck({ token });
  const fake = createFakeProvider({ config: { sessions: [{ id: "sess-hand", title: "交出去就不管", cwd: proj, behavior: "handed-over" }, { id: "sess-open", title: "开在终端里", cwd: proj, elsewhere: true }] } });
  const codexHere = createCodexProvider({ ...options, data: serviceData, times: { connect: 5000, request: 5000, idle: 1500, listen: 20_000, list: 15_000, check: 15_000 } });
  const make = () => createAgents({ edits, files, data: serviceData, states: documentStates, providers: [fake, codexHere], env: {}, waitMs: 150, rootOf, logger: { warn() {}, info() {}, log() {} } });
  async function serve(agents) {
    const server = http.createServer(async (request, response) => {
      if (!(await agents.handle(request, response))) {
        response.statusCode = 404;
        response.end();
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const raw = (method, route, body) => new Promise((resolve, reject) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const request = http.request({ host: "127.0.0.1", port, method, path: route, headers: { Host: `127.0.0.1:${port}`, "X-Gallery-Token": token, ...(text ? { "Content-Type": "application/json", Origin: `http://127.0.0.1:${port}` } : {}) } }, (response) => {
        let answer = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (answer += chunk));
        response.on("end", () => resolve({ status: response.statusCode, body: answer ? JSON.parse(answer) : null }));
      });
      request.on("error", reject);
      request.end(text);
    });
    return { get: (route) => raw("GET", route), post: (route, body) => raw("POST", route, body), close: () => new Promise((resolve) => server.close(resolve)) };
  }
  let agents = make();
  let api = await serve(agents);
  const state = async (fileId) => (await api.get(`/__gallery/agents/state?fileId=${fileId}`)).body;
  try {
    // Settled: accepted and kept so, its session let go at once, never asked again (no timeout's unknown).
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-hand" })).status, 200);
    const sent = await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n1"], text: "## 批注\n\n1. 把分母补上" });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const handed = await until(async () => (await state(docA)).deliveries.find((each) => each.id === sent.body.delivery.id && each.settled), "the delivery settled");
    assert.equal(handed.state, "accepted");
    const again = await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n1"], text: "## 批注\n\n1. 再看一遍" });
    assert.equal(again.status, 200, "a settled delivery holds its session no more");
    await sleep(150 * 5);
    assert.deepEqual((await state(docA)).deliveries.map((each) => each.state), ["accepted", "accepted"], "past the timeout: still accepted, never unknown");
    // ready's refusal: 409 busy-elsewhere, nothing sent.
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-open" })).status, 200);
    const refused = await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n1"], text: "## 批注" });
    assert.deepEqual([refused.status, refused.body.reason], [409, "busy-elsewhere"]);
    assert.match(refused.body.message, /复制批注/);
    assert.equal(refused.body.text, "这个会话正开着（在终端里，或者在后台跑）：Gallery 不往开着的会话里另发一份。先复制批注，贴到那边", "said(): the UI says it in its language");
    assert.equal((await state(docA)).deliveries.length, 2, "nothing sent");
    assert.equal(fake.seen().received.filter((each) => each.sessionId === "sess-open").length, 0);

    // Codex end to end: its sessions near the document first, bound, sent, done.
    await codexFakes();
    await forget();
    const sessions = (await api.get(`/__gallery/agents/sessions?provider=codex&fileId=${docW}`)).body;
    assert.equal(sessions.ok, true, JSON.stringify(sessions));
    assert.deepEqual(sessions.sessions.filter((each) => each.near).map((each) => each.id).sort(), [T1, T3].sort(), "those whose folder holds work/docs/报告.html");
    const bound = await api.post("/__gallery/agents/bind", { fileId: docW, provider: "codex", sessionId: T1 });
    assert.equal(bound.status, 200, JSON.stringify(bound.body));
    assert.equal(bound.body.binding.cwd, await fs.realpath(work), "the thread's own folder");
    const viaCodex = await api.post("/__gallery/agents/send", { fileId: docW, notes: ["w1"], text: "## 批注\n\n1. 把分母补上" });
    assert.equal(viaCodex.status, 200, JSON.stringify(viaCodex.body));
    const done = await until(async () => (await state(docW)).deliveries.find((each) => each.state === "done"), "the Codex delivery done");
    assert.deepEqual(done.states.map((each) => each.state), ["sending", "queued", "accepted", "running", "done"]);
    assert.deepEqual(done.receipt.kind, "queue");
    const executed = (await calls("codex")).filter((each) => each.event === "executed" && each.clientId === done.id);
    assert.equal(executed.length, 1, "run once");
    assert.match(executed[0].text, new RegExp(`^（Gallery 投递 ${done.id}，文档 ~fp-`), "the words start with the delivery's marker");
    // Every list asked by the document's own folder: GET sessions, bind and the send's own check (verifyBinding) alike (Codex's cwd
    // filter is exact: the root's would miss a thread of work/docs older than the latest).
    const filtered = (await calls("codex")).filter((each) => each.method === "thread/list" && Array.isArray(each.params?.cwd));
    assert.ok(filtered.length >= 3 && filtered.every((each) => each.params.cwd.includes(docs)), "thread/list's cwd: the document's folder and those above it, each time");

    // The listen given up (its idle time) while the turn waits on the reader: the watch asks from then on, and once Codex says the
    // turn ended the delivery is done and its session let go (it was held until a restart).
    await codexFakes({ turn: "needs-input" });
    const asking = await api.post("/__gallery/agents/send", { fileId: docW, notes: ["w1"], text: "## 批注\n\n1. 再看一遍" });
    assert.equal(asking.status, 200, JSON.stringify(asking.body));
    await until(async () => (await state(docW)).deliveries.find((each) => each.id === asking.body.delivery.id)?.state === "needs-input", "needs-input");
    await sleep(1500 + 500);
    const kept = JSON.parse(await fs.readFile(store, "utf8"));
    for (const turn of kept.turns[T1]) turn.status = "completed";
    await fs.writeFile(store, JSON.stringify(kept));
    const after = await until(async () => (await state(docW)).deliveries.find((each) => each.id === asking.body.delivery.id && each.state === "done"), "the delivery done after its listen ended", { ms: 20_000 });
    // (Said running in between where the watch asks at the moment the turn's line is written.)
    assert.deepEqual(after.states.map((each) => each.state).filter((each, at, all) => at >= all.indexOf("needs-input") && each !== "running"), ["needs-input", "done"]);
    await codexFakes();
    const next = await api.post("/__gallery/agents/send", { fileId: docW, notes: ["w1"], text: "## 批注\n\n1. 第三次" });
    assert.equal(next.status, 200, "the session let go");
    await until(async () => (await state(docW)).deliveries.find((each) => each.id === next.body.delivery.id)?.state === "done", "the third delivery done");
  } finally {
    await agents.close();
    await api.close();
  }
  // A restart: the settled ones never asked again (not unknown).
  agents = make();
  api = await serve(agents);
  try {
    await agents.start();
    assert.deepEqual((await state(docA)).deliveries.map((each) => each.state), ["accepted", "accepted"], "a restart leaves a settled delivery as it was");
  } finally {
    await agents.close();
    await api.close();
  }
}

console.log("Checked 发送给 Agent's four tools against their fakes: Codex on a daemon (its queue, a busy thread, an approval never answered, a failed turn, no queue) and without (codex queue), Claude Code's records, ready and stream, Droid's stream and ends, Antigravity handed over and settled and its launcher; the words never a command line's but as one argument of their own; output past its bound kept as its tail; settled deliveries and ready's refusal in the service; Codex end to end.");

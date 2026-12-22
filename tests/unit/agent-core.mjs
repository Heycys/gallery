import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { createRequestCheck } from "../../src/server/request-check.mjs";
import { createFileRegistry } from "../../src/server/file-registry.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { STATE_KINDS } from "../../src/core/documents/state.mjs";
import { createFakeProvider } from "../../src/server/agents/fake.mjs";
import { REAL_PROVIDERS, availability, checkProvider, providersFor, sessionIdOk } from "../../src/server/agents/providers.mjs";
import { CHECK_ROUNDS, MARKER, advance, createAgents, deliveryMarker } from "../../src/server/agents/service.mjs";
import { DELIVERIES_KEPT, keptDeliveries, mergeAgentRecords } from "../../src/server/agents/store.mjs";
import { agentProgramsConfig, findProgram, npmShimScript, startOf } from "../../src/server/agents/programs.mjs";
import { programRefusal } from "../../src/shared/program-guard.mjs";

// 发送给 Agent, the server's core (0.5.2; src/server/agents/, docs/workbench.md "Sending notes to an Agent"): the acceptance of the
// user's notes 排查记录 8.3 and 03 §2 with the fake tool (tests/fixtures/agents/fake-sessions.json, its {root} this test's folder).
// Two documents of one name in two folders of one project bound to two sessions: a note of the first reaches the first session alone.
// A receipt heard twice is written once and nothing is sent again. A timeout asks for the receipt: found, as found (not sent again);
// not to be asked, unknown and no retry (409); a tool whose sends are idempotent, asked and not found, the same delivery id sent once
// more. A session that was not woken stays queued, its note open; woken, run once, done, the note still open. A file moved to another
// folder is said (sent with confirmMoved alone); a working folder made again under its name, cwd; a session whose working folder is
// another, session. Session ids that would be a switch, a path or two words refused; no token, another Origin, another Host, a
// sandbox: 403. agent.json of two records merged keeps the target's binding and both's deliveries. A server closed marks its live
// sends unknown; one started again asks each delivery not ended once (found: as found; not: unknown). And the pieces: the states'
// order, the adapters' shape and registry, GALLERY_NO_SYSTEM_OPEN, finding a program (agent-programs.json, the PATH, npm's .cmd shim
// run by this Node, another .cmd and an interpreter refused), the deliveries kept. Then the route wired in a real server.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-agent-core-")));
const quiet = { warn() {}, info() {}, log() {}, error: console.error };
const write = async (file, content) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(test, what, { ms = 5000 } = {}) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`waited ${ms} ms for ${what}`);
    await sleep(25);
  }
}

// ---------- the pieces ----------
{
  const fake = createFakeProvider({ config: { sessions: [] } });
  assert.deepEqual(checkProvider(fake), [], "the fake has an adapter's shape");
  assert.deepEqual(checkProvider({ id: "X" }).includes("id"), true);
  for (const bad of ["-rf", "--resume", "a b", "a\tb", "x".repeat(129), "../x", "a/b", "a\\b", ".hidden", "", "a\u0000b", "a\u200bb", 7, null]) assert.equal(sessionIdOk(fake, bad), false, `${JSON.stringify(bad)}: no session id`);
  for (const good of ["sess-a", "x".repeat(128), "019a2b3c-4d5e-6f70-8192-a3b4c5d6e7f8", "a:b.c_d"]) assert.equal(sessionIdOk(fake, good), true, good);
  assert.equal(sessionIdOk({ sessionId: /^[0-9a-f-]+$/ }, "sess-a"), false, "the adapter's own pattern too");

  assert.deepEqual(providersFor({ env: { GALLERY_AGENTS: "off" } }), [], "off: none");
  assert.deepEqual(providersFor({ env: { GALLERY_AGENTS: "fake" } }).map((each) => each.id), ["fake"], "fake: the fake alone");
  assert.deepEqual(providersFor({ env: {} }).map((each) => each.id), REAL_PROVIDERS.map((each) => each.id), "unset: the real ones");
  assert.ok(!providersFor({ env: {} }).some((each) => each.id === "fake"), "never the fake but asked for");
  assert.equal(process.env.GALLERY_AGENTS, "fake", "every unit test's environment: the fake (tests/unit/workspace-env.mjs)");
  const starts = { ...fake, startsPrograms: true, available: () => ({ ok: true }) };
  assert.equal((await availability(starts, { env: { GALLERY_NO_SYSTEM_OPEN: "1" } })).ok, false, "one that starts a program: none while GALLERY_NO_SYSTEM_OPEN is set");
  assert.equal((await availability(starts, { env: { GALLERY_NO_BROWSER: "1" } })).ok, true, "GALLERY_NO_BROWSER is no concern of it (052-reveal)");
  assert.equal((await availability(fake, { env: { GALLERY_NO_SYSTEM_OPEN: "1" } })).ok, true, "the fake starts none");

  // The states: forward only, a receipt heard twice once.
  const d = { state: "sending", states: [] };
  assert.equal(advance(d, { state: "accepted", receipt: { kind: "turn", ref: "r" } }), true);
  assert.equal(advance(d, { state: "accepted" }), false, "the same receipt again: nothing");
  assert.equal(advance(d, { state: "queued" }), false, "never back");
  assert.equal(advance(d, { state: "running" }), true);
  assert.equal(advance(d, { state: "needs-input" }), true, "running to needs-input");
  assert.equal(advance(d, { state: "running" }), true, "and back");
  assert.equal(advance(d, { state: "done" }), true);
  assert.equal(advance(d, { state: "failed" }), false, "done stays");
  assert.equal(advance(d, { state: "unknown" }), false, "done is no unknown");
  assert.deepEqual(d.states.map((each) => each.state), ["accepted", "running", "needs-input", "running", "done"]);
  assert.deepEqual(d.receipt, { kind: "turn", ref: "r" });
  const u = { state: "sending", states: [] };
  assert.equal(advance(u, { state: "unknown" }), true);
  assert.equal(advance(u, { state: "sending" }), false, "unknown to sending: a retry's alone");
  assert.equal(advance(u, { state: "sending" }, undefined, { retry: true }), true);
  assert.equal(advance(u, { state: "unknown" }), true);
  assert.equal(advance(u, { state: "done" }), true, "unknown left by what is found");
  assert.equal(advance({ state: "sending" }, { state: "bogus" }), false);

  // The marker: which delivery, which document; found again in a session's record.
  const id = `d-${"a".repeat(25)}e`;
  assert.equal(deliveryMarker(id, "~fp-x/y"), `（Gallery 投递 ${id}，文档 ~fp-x/y）`);
  assert.equal(MARKER.exec(`hello\n${deliveryMarker(id, "~fp-x/y", "en")}\n`)?.[1], id);

  // The deliveries kept: the oldest ended ones go first.
  const many = Array.from({ length: 60 }, (_, index) => ({ id: `d${index}`, state: index === 0 ? "queued" : "done" }));
  const kept = keptDeliveries(many);
  assert.equal(kept.length, DELIVERIES_KEPT);
  assert.equal(kept[0].id, "d0", "one not ended kept, however old");
  assert.equal(kept.at(-1).id, "d59");

  // agent.json is a kind of a document's kept state.
  assert.equal(STATE_KINDS.agent.path, "agent.json");
  assert.equal(STATE_KINDS.agent.kept, true);
}

// ---------- finding a program ----------
{
  const data = path.join(temporary, "programs-data");
  const bin = path.join(temporary, "programs-bin");
  const npm = path.join(temporary, "programs-npm");
  await write(path.join(bin, "tool.exe"), "x");
  await write(path.join(bin, "other.cmd"), "@echo off\r\nsomething.exe %*\r\n");
  const script = path.join(npm, "node_modules", "@openai", "codex", "bin", "codex.js");
  await write(script, "console.log(1)\n");
  await write(path.join(npm, "codex.cmd"), readFileSync(path.join(projectRoot, "tests/fixtures/agents/npm-shim.cmd"), "utf8"));
  await write(path.join(npm, "evil.cmd"), '@ECHO off\r\n"%_prog%"  "%dp0%\\..\\programs-bin\\evil.js" %*\r\n');
  await write(path.join(temporary, "programs-bin", "evil.js"), "x");
  if (process.platform === "win32") {
    const shim = startOf(path.join(npm, "codex.cmd"));
    assert.equal(shim.command, process.execPath, "npm's shim: run by this Node");
    assert.deepEqual(shim.args, [await fs.realpath(script)], "…its script, never the .cmd");
    assert.deepEqual(startOf(path.join(bin, "other.cmd")), { refused: "script" }, "another .cmd: refused");
    assert.equal(npmShimScript(path.join(npm, "evil.cmd")), null, "a shim whose script is out of its node_modules: none");
    assert.deepEqual(startOf("C:\\Windows\\System32\\cmd.exe"), { refused: "interpreter" });
    assert.deepEqual(startOf(path.join(bin, "tool.exe")), { command: path.join(bin, "tool.exe"), args: [] });
  }
  assert.equal(programRefusal("linux", ["/bin/bash"]), "interpreter");
  assert.equal(programRefusal("darwin", ["/usr/local/bin/codex"]), null);
  assert.equal(programRefusal("win32", ["C:\\x\\run.bat. "]), "script", "a .bat with Windows' trailing dots and spaces");
  // agent-programs.json: read, never written; a relative path or a missing file said.
  await write(path.join(data, "agent-programs.json"), JSON.stringify({ tool: path.join(bin, "tool.exe"), rel: "tool.exe", gone: path.join(bin, "none.exe"), "Bad Key": "x", num: 3 }));
  assert.deepEqual(Object.keys(agentProgramsConfig({ data })).sort(), ["gone", "rel", "tool"], "only names and strings");
  assert.equal(findProgram("tool", { names: ["nothing"], data, env: {} }).program, path.join(bin, "tool.exe"), "the reader's file first");
  assert.equal(findProgram("rel", { names: ["tool.exe"], data, env: {} }).ok, false, "a relative path there: refused");
  assert.equal(findProgram("gone", { names: ["tool.exe"], data, env: {} }).ok, false);
  const viaPath = findProgram("other", { names: ["tool.exe"], data, env: { PATH: bin, Path: bin }, places: [] });
  assert.equal(viaPath.ok, true);
  assert.equal(viaPath.from, "path");
  const viaPlace = findProgram("other", { names: ["tool.exe"], data, env: {}, places: [bin] });
  assert.equal(viaPlace.from, "usual", "the usual places after the PATH");
  if (process.platform === "win32") {
    const npmFound = findProgram("codex", { names: ["codex.exe", "codex.cmd"], data, env: { Path: npm } });
    assert.equal(npmFound.command, process.execPath, "found on the PATH as npm's shim");
    assert.equal(findProgram("evil", { names: ["evil.cmd", "other.cmd"], data, env: { Path: `${npm};${bin}` } }).ok, false, "only .cmd that are not npm's: none");
  }
  assert.ok(!findProgram("nothing", { names: ["nothing.exe"], data, env: {} }).ok);
  assert.match(findProgram("nothing", { names: ["nothing.exe"], data, env: {} }).why.text, /agent-programs|\{1\}/, "says where to write it");
}

// ---------- the service, with the fake tool ----------
const data = path.join(temporary, "data");
const root = path.join(temporary, "space");
const proj = path.join(root, "proj");
const other = path.join(root, "other");
await fs.mkdir(path.join(root, "work"), { recursive: true });
const projId = newFolderId();
const otherId = newFolderId();
const roots = { [projId]: proj, [otherId]: other };
const rootOf = (id) => roots[String(id).replace(/^fp-/, "")] ?? null;
const states = createDocumentStates({ data });
const files = createFileRegistry({ data, states, rootOf, logger: quiet });
const page = (title) => `<!doctype html><html><head><meta name="gallery:format" content="doc"><title>${title}</title></head><body><main><p data-block-id="abcdefgh">比例是 30%</p></main></body></html>`;
await write(path.join(proj, "a", "报告.html"), page("A"));
await write(path.join(proj, "b", "报告.html"), page("B"));
await fs.mkdir(other, { recursive: true });
const docA = (await files.register({ folderId: projId, relativePath: "a/报告.html" })).fileId;
const docB = (await files.register({ folderId: projId, relativePath: "b/报告.html" })).fileId;
const notes = (ids) => ({ v: 1, items: ids.map((id) => ({ id, created: 1, updated: 1, text: `把分母补上（${id}）`, anchor: { kind: "text", blocks: ["abcdefgh"], quote: "比例是 30%" }, status: "open" })) });
await write(states.for(docA).annotations, JSON.stringify(notes(["n1", "n2", "n3"])));
await write(states.for(docB).annotations, JSON.stringify(notes(["m1"])));
const notesBefore = readFileSync(states.for(docA).annotations, "utf8");

// The fixture's sessions, {root} this test's folder; written to a file the fake reads at each call (a session's folder changed by it).
const fixture = readFileSync(path.join(projectRoot, "tests/fixtures/agents/fake-sessions.json"), "utf8");
const configFile = path.join(temporary, "fake-sessions.json");
const config = (change = (value) => value) => write(configFile, JSON.stringify(change(JSON.parse(fixture.replaceAll("{root}", root.replaceAll("\\", "/"))))));
await config();
const token = "t".repeat(40);
const edits = createRequestCheck({ token });

// One agents' service on a port of its own: its requests by Host, Origin and token as a page of the server sends them.
async function serve(agents) {
  const server = http.createServer(async (request, response) => {
    if (!(await agents.handle(request, response))) {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const raw = (method, route, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const request = http.request({ host: "127.0.0.1", port, method, path: route, headers: { Host: `127.0.0.1:${port}`, ...(text ? { "Content-Type": "application/json" } : {}), ...headers } }, (response) => {
      let answer = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => (answer += chunk));
      response.on("end", () => resolve({ status: response.statusCode, body: answer ? JSON.parse(answer) : null }));
    });
    request.on("error", reject);
    request.end(text);
  });
  const get = (route, headers = {}) => raw("GET", route, { headers: { "X-Gallery-Token": token, ...headers } });
  const post = (route, body, headers = {}) => raw("POST", route, { body, headers: { Origin: `http://127.0.0.1:${port}`, "X-Gallery-Token": token, ...headers } });
  const state = async (fileId, query = "") => (await get(`/__gallery/agents/state?fileId=${fileId}${query}`)).body;
  const delivery = async (fileId, id) => (await state(fileId)).deliveries.find((each) => each.id === id);
  const settled = (fileId, id, wanted) => until(async () => { const now = await delivery(fileId, id); return now && wanted.includes(now.state) ? now : null; }, `${id} to be ${wanted.join(" or ")}`);
  return { port, raw, get, post, state, delivery, settled, close: () => new Promise((resolve) => server.close(resolve)) };
}

const wait = 150;
const fakeOf = (extra = {}) => createFakeProvider({ from: configFile, ...extra });
let slow; // the delivery a server closed on (below), asked once by the next start
const make = (fake, options = {}) => createAgents({ edits, files, data, states, providers: [fake], env: { GALLERY_AGENTS: "fake" }, waitMs: wait, rootOf, logger: quiet, ...options });

{
  const fake = fakeOf();
  const agents = make(fake);
  const api = await serve(agents);
  try {
    // ---------- the requests' checks ----------
    assert.equal((await api.get("/__gallery/agents/providers", { "X-Gallery-Token": "wrong" })).status, 403, "a GET with no token: 403");
    assert.equal((await api.raw("GET", "/__gallery/agents/providers", { headers: { Host: "evil.example:80", "X-Gallery-Token": token } })).status, 403, "another Host: 403");
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-a" }, { "X-Gallery-Token": "wrong" })).status, 403, "a POST with no token: 403");
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-a" }, { Origin: "http://evil.example" })).body.reason, "origin", "another Origin: 403");
    assert.equal((await api.get("/__gallery/agents/nothing")).status, 404);

    const providers = (await api.get("/__gallery/agents/providers")).body.providers;
    assert.deepEqual(providers.map((each) => [each.id, each.available, each.listsSessions, each.reportsCwd, each.receipts, each.idempotent]), [["fake", true, true, true, "query", false]]);

    // Sessions: those whose working folder holds the document first.
    const sessions = (await api.get(`/__gallery/agents/sessions?provider=fake&fileId=${docA}`)).body.sessions;
    assert.equal(sessions[0].id, "sess-a", "the one whose folder holds a/报告.html first");
    assert.ok(sessions.find((each) => each.id === "sess-b").near === false, "b's folder does not hold a's document");
    assert.ok(sessions.findIndex((each) => each.id === "sess-dup") < sessions.findIndex((each) => each.id === "sess-b"), "the project's folder holds it too");

    // ---------- binding ----------
    for (const bad of ["-rf", "a b", "x".repeat(129), "../x"]) {
      const refused = await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: bad });
      assert.deepEqual([refused.status, refused.body.reason], [400, "session"], `${JSON.stringify(bad)}: refused`);
    }
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-none" })).status, 404, "a session the tool lists none of");
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "codex", sessionId: "sess-a" })).status, 404, "a tool there is none of");
    const boundA = await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-a" });
    assert.equal(boundA.status, 200, JSON.stringify(boundA.body));
    assert.equal(boundA.body.binding.cwd, await fs.realpath(path.join(proj, "a")), "the session's own working folder");
    assert.deepEqual(boundA.body.binding.fileAt, { folderId: projId, relativePath: "a/报告.html" });
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docB, provider: "fake", sessionId: "sess-b" })).status, 200);
    assert.equal((await api.state(docA)).binding.sessionId, "sess-a");
    assert.equal((await api.state(docB)).binding.sessionId, "sess-b");

    // ---------- 8.3's acceptance: two documents of one name, two sessions; one note of the first reaches the first alone ----------
    const textA = "## 批注\n\n1. 把分母补上";
    const refusedNotes = await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n9"], text: textA });
    assert.deepEqual([refusedNotes.status, refusedNotes.body.reason, refusedNotes.body.ids], [404, "notes", ["n9"]], "a note the document has none of");
    assert.equal((await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n1"], text: "x".repeat(64 * 1024 + 1) })).body.reason, "text", "past 64 KB");
    const sent = await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n1"], text: textA });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const first = sent.body.delivery;
    assert.match(first.id, /^d-[a-z2-7]{26}$/);
    assert.equal(first.state, "sending");
    assert.deepEqual(first.notes, ["n1"]);
    assert.deepEqual(first.quotes, [{ id: "n1", quote: "比例是 30%" }], "the note's quote fixed as it goes");
    assert.match(first.version, /^[0-9a-f]{16}$/, "the document's version: its bytes'");
    assert.equal(first.ref, `~fp-${projId}/${docA}`);
    const done = await api.settled(docA, first.id, ["done"]);
    assert.deepEqual(done.states.map((each) => each.state), ["sending", "accepted", "running", "done"]);
    const seen = fake.seen();
    assert.deepEqual(seen.received.map((each) => each.sessionId), ["sess-a"], "the first session alone received it");
    assert.ok(!seen.received.some((each) => each.sessionId === "sess-b"), "the second session nothing");
    assert.ok(seen.received[0].text.startsWith(deliveryMarker(first.id, first.ref)), "the text starts with the delivery's marker");
    assert.ok(seen.received[0].text.endsWith(textA), "…then the workbench's text as it was");
    assert.equal(readFileSync(states.for(docA).annotations, "utf8"), notesBefore, "a turn done is no note done: annotations.json as it was");
    assert.equal((await api.state(docB)).deliveries.length, 0, "the second document sent nothing");

    // ---------- a receipt heard twice: written once, nothing sent again ----------
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-dup" })).status, 200);
    const twice = (await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n2"], text: textA })).body.delivery;
    const twiceDone = await api.settled(docA, twice.id, ["done"]);
    assert.deepEqual(twiceDone.states.map((each) => each.state), ["sending", "accepted", "running", "done"], "accepted, running and done heard twice: once each");
    assert.equal(fake.seen().received.filter((each) => each.delivery === twice.id).length, 1, "sent once");
    assert.equal(fake.seen().executed[twice.id], 1);

    // ---------- a session not woken: queued, the note open; woken: run once, done, the note still open ----------
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-queue" })).status, 200);
    const queued = (await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n3"], text: textA })).body.delivery;
    await api.settled(docA, queued.id, ["queued"]);
    const busy = await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n3"], text: textA });
    assert.deepEqual([busy.status, busy.body.reason, busy.body.delivery], [409, "busy", queued.id], "one delivery of a session at a time");
    await sleep(wait * 3);
    const stillQueued = await api.delivery(docA, queued.id);
    assert.equal(stillQueued.state, "queued", "past the timeout: asked, still queued (never unknown, never sent again)");
    assert.equal(fake.seen().received.filter((each) => each.delivery === queued.id).length, 1, "not sent again");
    assert.equal(fake.seen().executed[queued.id], undefined, "not run");
    assert.equal(readFileSync(states.for(docA).annotations, "utf8"), notesBefore, "its note open");
    fake.wake("sess-queue");
    const checked = await api.post("/__gallery/agents/check", { fileId: docA, delivery: queued.id });
    assert.deepEqual([checked.body.found, checked.body.delivery.state], [true, "done"], "woken: done");
    assert.equal(fake.seen().executed[queued.id], 1, "run once");
    assert.equal(readFileSync(states.for(docA).annotations, "utf8"), notesBefore, "its note still open: the Agent's gallery notes done marks it");
    assert.equal((await api.post("/__gallery/agents/check", { fileId: docA, delivery: "d-nothing" })).status, 400);

    // ---------- a timeout that finds it: as found, not sent again ----------
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-silent" })).status, 200);
    const silent = (await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n1"], text: textA })).body.delivery;
    const silentDone = await api.settled(docA, silent.id, ["done"]);
    assert.deepEqual(silentDone.states.map((each) => each.state), ["sending", "done"], "no event heard; the receipt asked for found it done");
    assert.equal(fake.seen().received.filter((each) => each.delivery === silent.id).length, 1, "not sent again");

    // ---------- moved to another folder: said, sent with confirmMoved alone ----------
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-dup" })).status, 200);
    await fs.rename(path.join(proj, "a", "报告.html"), path.join(other, "报告.html"));
    await files.move(docA, { folderId: otherId, relativePath: "报告.html" });
    const moved = await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n1"], text: textA });
    assert.deepEqual([moved.status, moved.body.reason], [409, "moved"]);
    assert.deepEqual(moved.body.from, { folderId: projId, folder: proj, relativePath: "a/报告.html" }, "where it was bound");
    assert.deepEqual(moved.body.to, { folderId: otherId, folder: other, relativePath: "报告.html" }, "where it is now");
    const confirmed = await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n1"], text: textA, confirmMoved: true });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal(confirmed.body.delivery.ref, `~fp-${otherId}/${docA}`, "the document's address now");
    assert.deepEqual((await api.state(docA)).binding.fileAt, { folderId: otherId, relativePath: "报告.html" }, "the binding follows the move once confirmed");
    await api.settled(docA, confirmed.body.delivery.id, ["done"]);

    // ---------- a session whose working folder is another, or gone from the list: session ----------
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docB, provider: "fake", sessionId: "sess-b" })).status, 200);
    await config((value) => ({ ...value, sessions: value.sessions.map((each) => (each.id === "sess-b" ? { ...each, cwd: path.join(root, "work") } : each)) }));
    const otherCwd = await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text: "m" });
    assert.deepEqual([otherCwd.status, otherCwd.body.reason], [409, "session"], "the session's working folder is another now");
    assert.equal((await api.state(docB, "&verify=1")).verdict.reason, "session", "GET state with verify=1 says it too");
    assert.equal((await api.state(docB)).verdict.ok, true, "…and without it the tool is not asked");
    await config((value) => ({ ...value, sessions: value.sessions.filter((each) => each.id !== "sess-b") }));
    assert.equal((await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text: "m" })).body.reason, "session", "a session the tool no longer lists");
    await config();

    // ---------- a working folder made again under its name: cwd ----------
    const work = path.join(root, "work");
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docB, provider: "fake", sessionId: "sess-work" })).status, 200);
    const workId = (await api.state(docB)).binding.cwdId;
    await fs.rm(work, { recursive: true });
    const gone = await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text: "m" });
    assert.deepEqual([gone.status, gone.body.reason], [409, "cwd"], "the working folder gone");
    await fs.mkdir(work);
    if (workId?.ino) {
      const again = await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text: "m" });
      assert.deepEqual([again.status, again.body.reason], [409, "cwd"], "another folder of its name: its inode another");
    }
    // Bound again: the folder as it is now.
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docB, provider: "fake", sessionId: "sess-work" })).status, 200);
    const workSent = await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text: "m" });
    assert.equal(workSent.status, 200);
    await api.settled(docB, workSent.body.delivery.id, ["done"]);

    // A missing document; unbound.
    assert.equal((await api.post("/__gallery/agents/unbind", { fileId: docB })).status, 200);
    assert.equal((await api.state(docB)).binding, null, "unbound");
    assert.equal((await api.state(docB)).deliveries.length, 1, "its deliveries kept");
    assert.deepEqual([(await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text: "m" })).body.reason], ["unbound"]);
    assert.equal((await api.post("/__gallery/agents/send", { fileId: "a".repeat(25) + "e", notes: ["m1"], text: "m" })).body.reason, "missing");

    // ---------- a server closed: its live sends unknown ("closed") ----------
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-slow" })).status, 200);
    slow = (await api.post("/__gallery/agents/send", { fileId: docA, notes: ["n2"], text: textA })).body.delivery;
    await api.settled(docA, slow.id, ["running"]);
    await agents.close();
    const slowAfter = JSON.parse(readFileSync(states.for(docA).agent, "utf8")).deliveries.find((each) => each.id === slow.id);
    assert.deepEqual([slowAfter.state, slowAfter.states.at(-1).detail], ["unknown", "closed"], "closed with its program: unknown");
  } finally {
    await agents.close();
    await api.close();
  }
}

// ---------- a timeout where the receipt cannot be asked: unknown, and no retry ----------
{
  await config((value) => ({ ...value, check: false }));
  const fake = fakeOf();
  const agents = make(fake);
  const api = await serve(agents);
  try {
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docB, provider: "fake", sessionId: "sess-lose" })).status, 200);
    const text = "## 批注\n\n1. m1";
    const lost = (await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text })).body.delivery;
    const unknown = await api.settled(docB, lost.id, ["unknown"]);
    assert.equal(unknown.states.at(-1).detail, "no-receipt");
    const retry = await api.post("/__gallery/agents/retry", { fileId: docB, delivery: lost.id, text });
    assert.deepEqual([retry.status, retry.body.reason], [409, "unknown"], "a tool whose sends are not idempotent: never sent again by a retry");
    assert.equal(fake.seen().received.length, 0, "nothing reached it, nothing sent again");
    // unknown does not hold the session: another delivery may go.
    assert.equal((await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text })).status, 200, "unknown holds no session");
  } finally {
    await agents.close();
    await api.close();
    await config();
  }
}

// ---------- idempotent: asked, not found, the same id sent once more ----------
{
  await config((value) => ({ ...value, idempotent: true }));
  const fake = fakeOf();
  assert.equal(fake.idempotent, true);
  const agents = make(fake);
  const api = await serve(agents);
  try {
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docB, provider: "fake", sessionId: "sess-lose" })).status, 200);
    const text = "## 批注\n\n1. m1 again";
    const lost = (await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text })).body.delivery;
    const unknown = await api.settled(docB, lost.id, ["unknown"]);
    assert.equal(unknown.states.at(-1).detail, "not-found", `asked ${CHECK_ROUNDS} times, found nowhere`);
    assert.equal((await api.post("/__gallery/agents/retry", { fileId: docB, delivery: lost.id, text: `${text}!` })).body.reason, "changed", "another text: no retry");
    const retry = await api.post("/__gallery/agents/retry", { fileId: docB, delivery: lost.id, text });
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.delivery.id, lost.id, "the same delivery id");
    assert.equal(retry.body.delivery.attempts, 2);
    const done = await api.settled(docB, lost.id, ["done"]);
    assert.deepEqual(done.states.map((each) => [each.state, each.detail ?? null]).slice(-5), [["unknown", "not-found"], ["sending", "retry"], ["accepted", null], ["running", null], ["done", null]]);
    assert.deepEqual(fake.seen().received.map((each) => [each.delivery, each.attempt]), [[lost.id, 2]], "the first never arrived; the second did, by the same id");
    assert.equal(fake.seen().executed[lost.id], 1, "run once");
    const again = await api.post("/__gallery/agents/retry", { fileId: docB, delivery: lost.id, text });
    assert.deepEqual([again.status, again.body.reason], [409, "state"], "a delivery done is never sent again");
  } finally {
    await agents.close();
    await api.close();
    await config();
  }
}

// ---------- a retry looked at again as a send is: the working folder made again under its name (cwd), the session moved (session) ----------
{
  const work = path.join(root, "work");
  const slash = (value) => value.replaceAll("\\", "/");
  const withWork = (cwd) => config((value) => ({ ...value, idempotent: true, sessions: [...value.sessions, { id: "sess-lose-work", title: "w", cwd: slash(cwd), behavior: "lose" }] }));
  await withWork(work);
  const fake = fakeOf();
  const agents = make(fake);
  const api = await serve(agents);
  try {
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docB, provider: "fake", sessionId: "sess-lose-work" })).status, 200);
    const workId = (await api.state(docB)).binding.cwdId;
    const text = "## 批注\n\n1. m1 to work";
    const lost = (await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text })).body.delivery;
    assert.deepEqual(lost.cwdId, workId, "a delivery keeps the binding's device and inode");
    await api.settled(docB, lost.id, ["unknown"]);
    if (workId?.ino) {
      await fs.rm(work, { recursive: true });
      await fs.mkdir(work);
      const refused = await api.post("/__gallery/agents/retry", { fileId: docB, delivery: lost.id, text });
      assert.deepEqual([refused.status, refused.body.reason], [409, "cwd"], "a retry to a folder made again under its name: refused");
      assert.equal(fake.seen().received.length, 0, "nothing sent");
      // Bound again to the folder as it is now, sent, lost: then the session's folder another.
      assert.equal((await api.post("/__gallery/agents/bind", { fileId: docB, provider: "fake", sessionId: "sess-lose-work" })).status, 200);
    }
    const second = (await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text })).body.delivery;
    await api.settled(docB, second.id, ["unknown"]);
    await withWork(proj);
    const moved = await api.post("/__gallery/agents/retry", { fileId: docB, delivery: second.id, text });
    assert.deepEqual([moved.status, moved.body.reason], [409, "session"], "a retry to a session whose folder is another now: refused");
    assert.equal(fake.seen().received.length, 0, "nothing sent");
    await withWork(work);
    const again = await api.post("/__gallery/agents/retry", { fileId: docB, delivery: second.id, text });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    await api.settled(docB, second.id, ["done"]);
  } finally {
    await agents.close();
    await api.close();
    await config();
  }
}

// ---------- a record merged into another while its delivery goes (a match decided): heard there, its session let go ----------
{
  await config((value) => ({ ...value, sessions: [...value.sessions, { id: "sess-steady", title: "s", cwd: value.sessions[0].cwd.replace(/\/a$/, ""), behavior: { steps: [["accepted", 300], ["running", 20], ["done", 20]] } }] }));
  const fake = fakeOf();
  const agents = make(fake);
  const api = await serve(agents);
  try {
    await write(path.join(proj, "lost.html"), page("L"));
    const lostId = (await files.register({ folderId: projId, relativePath: "lost.html" })).fileId;
    await files.mark(lostId, "missing");
    await fs.rm(path.join(proj, "lost.html"));
    await write(path.join(proj, "came.html"), page("C"));
    const cameId = (await files.register({ folderId: projId, relativePath: "came.html" })).fileId;
    await write(states.for(cameId).annotations, JSON.stringify(notes(["c1"])));
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: cameId, provider: "fake", sessionId: "sess-steady" })).status, 200);
    const going = (await api.post("/__gallery/agents/send", { fileId: cameId, notes: ["c1"], text: "c" })).body.delivery;
    await files.merge(cameId, lostId);
    assert.equal(files.resolve(cameId), lostId);
    const done = await api.settled(cameId, going.id, ["done"]);
    assert.deepEqual(done.states.map((each) => each.state), ["sending", "accepted", "running", "done"], "what was heard after the merge written to the record it went into");
    assert.equal(agents.busy.size, 0, "its session let go");
  } finally {
    await agents.close();
    await api.close();
    await config();
  }
}

// ---------- a restart: each delivery not ended asked once; found as found, else unknown ----------
{
  const fake = fakeOf();
  const before = make(fake);
  const api = await serve(before);
  let queued;
  try {
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docB, provider: "fake", sessionId: "sess-queue" })).status, 200);
    queued = (await api.post("/__gallery/agents/send", { fileId: docB, notes: ["m1"], text: "q" })).body.delivery;
    await api.settled(docB, queued.id, ["queued"]);
  } finally {
    await before.close();
    await api.close();
  }
  assert.equal(JSON.parse(readFileSync(states.for(docB).agent, "utf8")).deliveries.find((each) => each.id === queued.id).state, "queued", "a queued one has no program to end: it stays queued");
  // One the server ran when it ended without closing (a crash): running, which the tool has none of.
  const orphan = `d-${"b".repeat(25)}e`;
  const record = JSON.parse(readFileSync(states.for(docB).agent, "utf8"));
  record.deliveries.push({ id: orphan, provider: "fake", sessionId: "sess-a", cwd: proj, ref: "~fp-x/y", notes: ["m1"], version: null, quotes: [], textHash: "x", createdAt: new Date().toISOString(), state: "running", states: [{ state: "running", at: new Date().toISOString() }], receipt: null, attempts: 1 });
  record.deliveries.push({ id: `d-${"c".repeat(25)}e`, provider: "gone", sessionId: "sess-a", cwd: proj, ref: "~fp-x/y", notes: ["m1"], version: null, quotes: [], textHash: "x", createdAt: new Date().toISOString(), state: "sending", states: [], receipt: null, attempts: 1 });
  await write(states.for(docB).agent, JSON.stringify(record));
  fake.wake("sess-queue"); // the session woke meanwhile: the tool has it done
  const after = make(fake);
  try {
    await after.start();
    const now = JSON.parse(readFileSync(states.for(docB).agent, "utf8")).deliveries;
    assert.equal(now.find((each) => each.id === queued.id).state, "done", "found done: done");
    assert.deepEqual([now.find((each) => each.id === orphan).state, now.find((each) => each.id === orphan).states.at(-1).detail], ["unknown", "restart"], "the tool has none of it: unknown");
    assert.equal(now.find((each) => each.provider === "gone").state, "unknown", "a tool no longer there: unknown");
    assert.equal(after.busy.size, 0, "no session held");
    const closedOne = JSON.parse(readFileSync(states.for(docA).agent, "utf8")).deliveries.find((each) => each.id === slow.id);
    assert.deepEqual([closedOne.state, closedOne.states.at(-1).detail, typeof closedOne.rechecked], ["unknown", "closed", "string"], "one a server closed on: asked once, not found, never asked again");
    const again = make(fake);
    await again.start();
    assert.equal(JSON.parse(readFileSync(states.for(docA).agent, "utf8")).deliveries.find((each) => each.id === slow.id).rechecked, closedOne.rechecked, "the next start leaves it");
    await again.close();
  } finally {
    await after.close();
  }
}

// ---------- a sandbox: nothing ----------
{
  const agents = make(fakeOf(), { sandbox: true });
  const api = await serve(agents);
  try {
    const refused = await api.get("/__gallery/agents/providers");
    assert.deepEqual([refused.status, refused.body.reason], [403, "sandbox"]);
    assert.equal((await api.post("/__gallery/agents/bind", { fileId: docA, provider: "fake", sessionId: "sess-a" })).status, 403);
  } finally {
    await agents.close();
    await api.close();
  }
}

// ---------- agent.json of two records merged (a record 待确认 decided): the target's binding, both's deliveries ----------
{
  const into = { version: 1, binding: { provider: "fake", sessionId: "sess-a", cwd: proj }, deliveries: [{ id: "d-1", state: "done", createdAt: "2026-12-20T01:00:00.000Z" }, { id: "d-2", state: "done", createdAt: "2026-12-20T03:00:00.000Z" }] };
  const from = { version: 1, binding: { provider: "fake", sessionId: "sess-b", cwd: proj }, deliveries: [{ id: "d-2", state: "failed", createdAt: "2026-12-20T03:00:00.000Z" }, { id: "d-3", state: "queued", createdAt: "2026-12-20T02:00:00.000Z" }] };
  const merged = mergeAgentRecords(into, from);
  assert.equal(merged.binding.sessionId, "sess-a", "the target's binding");
  assert.deepEqual(merged.deliveries.map((each) => [each.id, each.state]), [["d-1", "done"], ["d-3", "queued"], ["d-2", "done"]], "both's, the target's where both have one, in the order made");
  assert.equal(mergeAgentRecords({ ...into, binding: null }, from).binding.sessionId, "sess-b", "the source's where the target has none");
  assert.equal(mergeAgentRecords([], from), null, "not agent.json: kept beside");
  // Through the state store's merge.
  const intoId = "q".repeat(25) + "a";
  const fromId = "r".repeat(25) + "a";
  await write(states.for(intoId).agent, JSON.stringify(into));
  await write(states.for(fromId).agent, JSON.stringify(from));
  const answer = await states.merge(fromId, intoId);
  assert.equal(answer.merged, 1);
  const written = JSON.parse(readFileSync(states.for(intoId).agent, "utf8"));
  assert.equal(written.binding.sessionId, "sess-a");
  assert.deepEqual(written.deliveries.map((each) => each.id).sort(), ["d-1", "d-2", "d-3"]);
}

// ---------- a file that does not read: set aside, never written over ----------
{
  const id = "s".repeat(25) + "a";
  await write(states.for(id).agent, "{ not json");
  const agents = make(fakeOf());
  try {
    await agents.store.update(id, (record) => ({ ...record, binding: { provider: "fake", sessionId: "sess-a", cwd: proj } }));
    const names = await fs.readdir(path.dirname(states.for(id).agent));
    assert.ok(names.some((name) => /^agent\.broken-.*\.json$/.test(name)), "the broken one beside");
    assert.equal(JSON.parse(readFileSync(states.for(id).agent, "utf8")).binding.sessionId, "sess-a");
  } finally {
    await agents.close();
  }
}

// ---------- the route in a real server (src/server/projects.mjs): the fake tool, its checks ----------
{
  process.env.GALLERY_NO_BROWSER = "1";
  process.env.GALLERY_AGENT_FAKE = configFile;
  const { startProductionServer } = await import("../../src/server/production.mjs");
  const service = await startProductionServer({ port: 0, web: null, signals: false, log: { log() {}, warn() {}, info() {}, error: console.error } });
  try {
    const origin = `http://127.0.0.1:${service.port}`;
    const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
    const listed = await fetch(`${origin}/__gallery/agents/providers`, { headers: { "X-Gallery-Token": info.token } });
    assert.equal(listed.status, 200);
    assert.deepEqual((await listed.json()).providers.map((each) => each.id), ["fake"], "GALLERY_AGENTS=fake: the fake alone");
    assert.equal((await fetch(`${origin}/__gallery/agents/providers`)).status, 403, "no token");
    const post = await fetch(`${origin}/__gallery/agents/bind`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(post.status, 403, "a POST with no token");
  } finally {
    await service.close();
  }
}

console.log("agent-core ok");

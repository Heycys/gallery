import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { Worker } from "node:worker_threads";
import { createHostClient } from "../../src/embed/host.mjs";

// The SDK's Node side's requests (src/embed/host.mjs createHostClient; docs/folders.md "The SDK", "A host's connections"): a
// server whose thread stands still for a while after an answer, as Gallery's does reading or making a large document, resets a
// request asked at once on the connection that answer came on (Node's keep-alive agent, which the SDK asked with until 2026-12-16:
// its keep-alive timer runs out while the thread is busy, and runs before the read); the SDK's own requests, each on a connection
// of its own, are all answered there. A request that reaches no answer says its code and whether it may be asked again; a large
// bundle refused before it is read is answered still (each request says keep-alive: the server reads the rest away).

const KEY = "a".repeat(64);
const RESET = new Set(["ECONNRESET", "EPIPE"]);

// A server on a thread of its own (its event loop apart from the test's): its keep-alive timer 2 s (no extra: Node 24's
// keepAliveTimeoutBuffer 0), said as `Keep-Alive: timeout=2`, so that Node's agent keeps an idle connection a second and asks the
// next request on it; once each answer is out, its thread stands still 2.5 s after that turn's I/O (a setImmediate), so the timer
// runs out meanwhile. `count` answers the connections it took and the requests' Connection headers since the last count.
const BUSY = `
const http = require("node:http");
const { parentPort, workerData } = require("node:worker_threads");
let connections = 0;
let said = [];
const server = http.createServer((request, response) => {
  request.resume();
  request.on("end", () => {
    said.push(request.headers.connection ?? null);
    response.on("finish", () => setImmediate(() => { const until = Date.now() + workerData.still; while (Date.now() < until) {} }));
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ ok: true, n: said.length }));
  });
});
server.on("connection", () => { connections += 1; });
server.keepAliveTimeout = workerData.keepAlive;
if ("keepAliveTimeoutBuffer" in server) server.keepAliveTimeoutBuffer = 0;
parentPort.on("message", (asked) => {
  if (asked !== "count") return;
  parentPort.postMessage({ connections, said });
  connections = 0;
  said = [];
});
server.listen(0, "127.0.0.1", () => parentPort.postMessage({ port: server.address().port }));
`;
const worker = new Worker(BUSY, { eval: true, workerData: { keepAlive: 2000, still: 2500 } });
const { port } = await new Promise((resolve) => worker.once("message", resolve));
const count = () => new Promise((resolve) => {
  worker.once("message", resolve);
  worker.postMessage("count");
});

try {
  // 1. Node's keep-alive agent (the SDK's requests until now): the second request, asked on the connection the first answer came
  //    on while the server stands still, is reset; the server never read it.
  const keeping = new http.Agent({ keepAlive: true });
  const plainAsk = () => new Promise((resolve) => {
    const asked = http.request({ host: "127.0.0.1", port, path: "/__gallery/host/v2/grant", method: "POST", agent: keeping, headers: { "Content-Type": "application/json", "Content-Length": 2 } }, (response) => {
      response.resume();
      response.on("end", () => resolve({ status: response.statusCode, reused: asked.reusedSocket }));
    });
    asked.on("error", (error) => resolve({ status: 0, code: error.code, reused: asked.reusedSocket }));
    asked.end("{}");
  });
  const first = await plainAsk();
  assert.deepEqual(first, { status: 200, reused: false }, "Node's agent: the first request answered");
  const second = await plainAsk();
  assert.equal(second.status, 0, `Node's agent: the request asked at once on the kept connection is reset (${JSON.stringify(second)})`);
  assert.ok(RESET.has(second.code) && second.reused === true, `…on the connection kept, ECONNRESET or EPIPE: ${JSON.stringify(second)}`);
  keeping.destroy();
  const control = await count();
  assert.deepEqual(control, { connections: 1, said: ["keep-alive"] }, "…the server took one connection and read the first request alone");

  // 2. The SDK's requests, one at once after the other: each answered, each on a connection of its own, each saying keep-alive.
  const client = createHostClient({ url: `http://127.0.0.1:${port}`, key: KEY });
  const granted = await client.grant({ workspace: "w" });
  assert.deepEqual(granted, { ok: true, n: 1, status: 200 }, "the SDK: the first request answered");
  const made = await client.panel({ grant: "g" });
  assert.deepEqual(made, { ok: true, n: 2, status: 200 }, "the SDK: the request asked at once after it answered too, the server busy meanwhile");
  const disposed = await client.dispose("p");
  assert.deepEqual(disposed, { ok: true, n: 3, status: 200 }, "the SDK: a third the same");
  const counted = await count();
  assert.deepEqual(counted, { connections: 3, said: ["keep-alive", "keep-alive", "keep-alive"] }, "…each on a connection of its own, each saying keep-alive");
} finally {
  await worker.terminate();
}

// 3. A request that reaches no answer: `disconnected`, its code, and `retry` whether asking it again is safe (one asked twice doing
//    what it did once): a server that resets each connection as its request comes in, and a port where none listens.
const resetting = net.createServer((socket) => socket.once("data", () => socket.resetAndDestroy()));
await new Promise((resolve) => resetting.listen(0, "127.0.0.1", resolve));
const none = net.createServer();
await new Promise((resolve) => none.listen(0, "127.0.0.1", resolve));
const nonePort = none.address().port;
await new Promise((resolve) => none.close(resolve));
// Every request of the client's by its name (and of buffer and hosts by its action): whether it may be asked again.
const SAFE = {
  snapshot: [() => ({ source: new Uint8Array([104, 105]) }), true],
  grant: [() => ({ workspace: "w" }), false],
  panel: [() => ({ grant: "g" }), false],
  revoke: [() => ({ grant: "g" }), true],
  dispose: [() => "p", true],
  receipt: [() => ({ grant: "g", requestId: "r" }), true],
  supports: [() => ({ name: "a.md", size: 1 }), true],
  apply: [() => ({ panel: "p", grant: "g" }), true],
  buffer: [() => ({ action: "put", id: "b", path: "a.md", version: "1", text: "x" }), true],
  hosts: [() => ({ action: "add", name: "h" }), false],
};
const OF = {
  buffer: { put: true, update: true, drop: true, list: true, other: false },
  hosts: { list: true, grants: true, remove: true, revoke: true, add: false, other: false },
};
for (const [where, detail] of [[resetting.address().port, RESET], [nonePort, new Set(["ECONNREFUSED"])]]) {
  const client = createHostClient({ url: `http://127.0.0.1:${where}`, key: KEY });
  const requests = Object.keys(client).filter((name) => !["url", "copyToBuffer", "applyToFile"].includes(name)).sort();
  assert.deepEqual(requests, Object.keys(SAFE).sort(), "every request of the client's says whether it may be asked again (one added: say it in SAFE and in host.mjs AGAIN)");
  for (const [name, [body, retry]] of Object.entries(SAFE)) {
    const answer = await client[name](body());
    assert.equal(answer.ok, false, `${name}: no answer`);
    assert.equal(answer.reason, "disconnected", `${name}: disconnected`);
    assert.equal(answer.status, 0, `${name}: status 0`);
    assert.ok(detail.has(answer.detail), `${name}: its code (${answer.detail})`);
    assert.equal(answer.retry, retry, `${name}: ${retry ? "may" : "may not"} be asked again`);
  }
  for (const [name, actions] of Object.entries(OF)) {
    for (const [action, retry] of Object.entries(actions)) {
      const answer = await client[name]({ action, id: "b", buffer: "b", host: "h", name: "h" });
      assert.equal(answer.retry, retry, `${name} ${action}: ${retry ? "may" : "may not"} be asked again`);
    }
  }
  const copied = await client.copyToBuffer({ id: "b", path: "a.md", text: "x", version: "1", workspace: "w", origin: "http://127.0.0.1:1" });
  assert.deepEqual([copied.step, copied.reason, copied.retry], ["buffer", "disconnected", true], "copyToBuffer: the step that got no answer, with its retry");
  const applied = await client.applyToFile({ panel: "p", path: "/a.md", workspace: "w", origin: "http://127.0.0.1:1" });
  assert.deepEqual([applied.step, applied.reason, applied.retry], ["grant", "disconnected", false], "applyToFile: the grant that got no answer may not be asked again");
}
await new Promise((resolve) => resetting.close(resolve));

// 4. A large bundle refused before any of it is read (a wrong key, as a host's route refuses one) is answered as refused, not
//    reset: the request says keep-alive, so the server reads the rest away (told to close, it would close on the bytes unread,
//    which on Windows resets the connection before the answer is read).
const refusing = http.createServer((request, response) => {
  response.statusCode = 401;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ ok: false, reason: "key" }));
});
await new Promise((resolve) => refusing.listen(0, "127.0.0.1", resolve));
try {
  const client = createHostClient({ url: `http://127.0.0.1:${refusing.address().port}`, key: KEY });
  for (let at = 0; at < 3; at++) {
    const answer = await client.snapshot({ source: new Uint8Array(5 * 1024 * 1024).fill(97) });
    assert.deepEqual(answer, { ok: false, reason: "key", status: 401 }, `a 5 MB bundle refused unread: the refusal heard (${at + 1} of 3)`);
  }
} finally {
  refusing.close();
  refusing.closeAllConnections();
}

console.log("Checked the SDK's host requests: a request asked at once on a kept connection while the server stands still is reset (Node's keep-alive agent), each of the SDK's on a connection of its own answered; a request with no answer says disconnected, its code and whether it may be asked again (every request, buffer's and hosts' by action, copyToBuffer's and applyToFile's step); a large bundle refused unread heard as refused.");

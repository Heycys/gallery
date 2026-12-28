import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

// 5a-W (docs/internals.md "Where things live", src/shared/server-record.mjs): the
// records a server that ended without closing leaves behind (the machine restarted, the process killed), <data>/server.json and
// <data>/server.lock, naming a process number Windows has since handed to another program. Here that program is a node that
// sleeps, and the records name it with a port where nothing listens. What reads them takes them for no server: the announcement
// (readAnnouncement, findPreviewServer); a start takes the lease and announces itself (on 2026-12-09 every start stopped at
// "Gallery already runs on port 8080 (pid 236048)"). A lease whose port answers as its server (the record's token and number)
// still refuses a start, as does one whose port takes the request and gives no answer in LEASE_ASK ms (a server busy or stuck);
// one whose port answers as another server is nobody's. Then for real: with the records left behind, gallery open starts the
// server, which holds the lease; a start beside it is refused; gallery stop stops it.
// Its own data folder, 我的文档, asset folder and system trash, each in a temporary folder; ports from GALLERY_TEST_PORTS.

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = path.join(repo, "src", "cli", "bin.mjs");
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-server-lease-"));
const data = path.join(base, "data");
const mine = path.join(base, "我的文档");
const temp = path.join(base, "tmp");
await fs.mkdir(temp, { recursive: true });
const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4400, 4439]).slice(1).map(Number);
const own = {
  GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_ASSETS_DIR: path.join(base, "assets"), GALLERY_SYSTEM_TRASH: path.join(base, "trash"),
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_LANGUAGE: "zh",
};
const away = ["GALLERY_WORKSPACE", "GALLERY_SANDBOX", "GALLERY_NO_PREVIEW", "GALLERY_PORT"];
const kept = Object.fromEntries([...Object.keys(own), ...away].map((name) => [name, process.env[name]]));
Object.assign(process.env, own);
for (const name of away) delete process.env[name];

const { SERVER_KNOWS, LEASE_ASK, announcePreviewServer, answerOf, findPreviewServer, portIsFree, processRuns, readAnnouncement } = await import("../../src/shared/preview-server.mjs");
const { askRecord, recordHolds } = await import("../../src/shared/server-record.mjs");

const lease = path.join(data, "server.lock");
const announcement = path.join(data, "server.json");
const read = (file) => fs.readFile(file, "utf8").catch(() => null);
async function freePort(from) {
  for (let port = from; port <= high; port++) if (await portIsFree(port)) return port;
  throw new Error(`no free port in ${from}-${high}`);
}
const listen = async (handler) => {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
};
// A command of the source checkout's, run as a user runs it (asynchronously: this process's stand-ins answer meanwhile).
const gallery = (args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [bin, ...args], { cwd: base, env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp, GALLERY_PORT: String(serverPort) }, windowsHide: true });
  let said = "";
  child.stdout.on("data", (chunk) => { said += chunk; });
  child.stderr.on("data", (chunk) => { said += chunk; });
  const timer = setTimeout(() => child.kill(), 180_000);
  child.on("close", (code) => { clearTimeout(timer); resolve({ code, said }); });
});

// A program that runs and is no Gallery: the number the records name.
const sleeper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)"], { stdio: "ignore", windowsHide: true });
await new Promise((resolve) => sleeper.once("spawn", resolve));
const deadPort = await freePort(low + 20); // nothing listens on it
const serverPort = await freePort(deadPort + 1);
// The records as a server writes them (one text in both), of a server gone, its number the sleeper's.
const recordOf = (fields = {}) => `${JSON.stringify({ port: deadPort, pid: sleeper.pid, home: mine, token: "f".repeat(32), nonce: "leftbehind", kind: "dev", version: "0.4.3", started: "2026-12-09T02:49:00.000Z", ...fields })}\n`;
const leaveBehind = async (fields) => {
  const text = recordOf(fields);
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(announcement, text);
  await fs.writeFile(lease, text);
  return text;
};

const servers = [];
try {
  assert.ok(processRuns(sleeper.pid), "the number the records name runs (no Gallery's)");

  // ---------- what reads the records: no server ----------
  await leaveBehind();
  assert.equal(await recordHolds(JSON.parse(recordOf())), false, "a record of a number used again, nothing answering on its port: holds nothing");
  assert.equal(await readAnnouncement(), null, "the announcement left behind read as none");
  assert.equal(await findPreviewServer(), null, "found as none (gallery export's way, without the answer)");
  assert.equal(await findPreviewServer({ answering: true }), null, "found as none (gallery open's way)");
  assert.equal(await recordHolds(JSON.parse(recordOf({ pid: process.pid }))), true, "one of this very process holds, nothing asked");
  assert.equal(await recordHolds(JSON.parse(recordOf({ port: null, kind: "migration" }))), true, "a command's lease (no port): held by its process");

  // ---------- a start takes the lease left behind ----------
  const close = await announcePreviewServer({ home: mine, port: 1, token: "1".repeat(32), every: 0 });
  const taken = JSON.parse(await read(lease));
  assert.deepEqual([taken.pid, taken.port, taken.token], [process.pid, 1, "1".repeat(32)], "the lease this start's");
  assert.equal(JSON.parse(await read(announcement)).pid, process.pid, "the announcement this start's");
  await close();
  assert.deepEqual([await read(lease), await read(announcement)], [null, null], "both let go as it closes");

  // ---------- a lease whose port answers ----------
  // As its server (the record's token and number: a stand-in here, its process the sleeper by what it says): a start refused, the
  // lease left as it is.
  const asItself = await listen((request, response) => response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, token: "f".repeat(32), server: { pid: sleeper.pid } })));
  servers.push(asItself);
  let text = await leaveBehind({ port: asItself.address().port });
  await assert.rejects(announcePreviewServer({ home: mine, port: 2, token: "2".repeat(32), every: 0 }), new RegExp(`^Error: Gallery already runs on port ${asItself.address().port} \\(pid ${sleeper.pid}\\)\\.$`), "a server answering as the lease's: refused");
  assert.equal(await read(lease), text, "its lease left");
  assert.ok((await readAnnouncement())?.port === asItself.address().port, "and its announcement read as a server");
  // As another server (another token): the lease nobody's, taken.
  const asAnother = await listen((request, response) => response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, token: "e".repeat(32), server: { pid: sleeper.pid } })));
  servers.push(asAnother);
  await leaveBehind({ port: asAnother.address().port });
  const closeAgain = await announcePreviewServer({ home: mine, port: 3, token: "3".repeat(32), every: 0 });
  assert.equal(JSON.parse(await read(lease)).port, 3, "a port answering as another server: the lease taken");
  await closeAgain();
  // Taking the request and giving no answer (a server busy or stuck): refused after LEASE_ASK ms, the lease left.
  const silent = await listen(() => {});
  servers.push(silent);
  text = await leaveBehind({ port: silent.address().port });
  const asked = Date.now();
  await assert.rejects(announcePreviewServer({ home: mine, port: 4, token: "4".repeat(32), every: 0 }), new RegExp(`^Error: Gallery already runs on port ${silent.address().port} \\(pid ${sleeper.pid}\\); it took the request and gave no answer in ${LEASE_ASK / 1000}s\\.$`), "a port that gives no answer: refused");
  assert.ok(Date.now() - asked >= LEASE_ASK - 100, "after LEASE_ASK ms");
  assert.equal(await read(lease), text, "its lease left");
  silent.closeAllConnections();
  // Not let out at all (a sandbox's: the socket refused as EPERM): nothing known, held by its process as before (the start refused
  // saying so, the announcement read as a server's); answerOf "no", as it always said of a request that failed.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect EPERM"), { code: "EPERM" }) }); };
  try {
    text = await leaveBehind();
    assert.deepEqual(await askRecord(JSON.parse(text)), { answer: "unknown", info: null, code: "EPERM" });
    assert.equal(await recordHolds(JSON.parse(text)), true, "a port not to be asked: held by its process");
    assert.equal((await readAnnouncement())?.pid, sleeper.pid, "read as a server's");
    assert.equal(await answerOf(JSON.parse(text)), "no");
    await assert.rejects(announcePreviewServer({ home: mine, port: 6, token: "6".repeat(32), every: 0 }), new RegExp(`^Error: Gallery already runs on port ${deadPort} \\(pid ${sleeper.pid}\\); its port could not be asked \\(EPERM\\)\\.$`));
    assert.equal(await read(lease), text, "its lease left");
  } finally {
    globalThis.fetch = realFetch;
  }

  // ---------- for real ----------
  // The records left behind: gallery open starts the server, which takes the lease.
  await leaveBehind();
  const opened = await gallery(["open", "--no-browser"]);
  assert.equal(opened.code, 0, opened.said);
  const started = JSON.parse(await read(announcement));
  assert.notEqual(started.pid, sleeper.pid, "a server of its own announced");
  assert.equal(JSON.parse(await read(lease)).nonce, started.nonce, "the lease that server's");
  assert.ok(opened.said.includes(`http://127.0.0.1:${started.port}/`), opened.said);
  const info = await (await fetch(`http://127.0.0.1:${started.port}/__gallery/workspace/info`)).json();
  assert.deepEqual([info.token, info.server.pid], [started.token, started.pid], "it answers as its announcement says");
  assert.deepEqual(await findPreviewServer(), { port: started.port, token: started.token, pid: started.pid, keeper: null, knows: [...SERVER_KNOWS] }, "and is the one found, with what it knows");
  // A start beside it (npm run dev:local while it runs): refused, as ever.
  await assert.rejects(announcePreviewServer({ home: mine, port: 5, token: "5".repeat(32), every: 0 }), new RegExp(`^Error: Gallery already runs on port ${started.port} \\(pid ${started.pid}\\)\\.$`));
  assert.equal(JSON.parse(await read(lease)).nonce, started.nonce, "its lease kept");
  const stopped = await gallery(["stop"]);
  assert.equal(stopped.code, 0, stopped.said);
  for (const until = Date.now() + 15_000; processRuns(started.pid) && Date.now() < until;) await delay(100);
  assert.ok(!processRuns(started.pid), "stopped");
  assert.equal(await read(lease), null, "its lease let go");
  console.log("server lease: records left behind naming a number another program runs, nothing answering as a server on their port, read as no server (the announcement) and the lease taken by a start; one answering as its server, or taking the request without answering, still refuses a start; for real, gallery open starts a server of its own past them, and a start beside it is refused");
} finally {
  sleeper.kill();
  for (const server of servers) server.close();
  // A server a command started here (its announcement's number) and left running, stopped.
  let pid = 0;
  try { pid = JSON.parse(readFileSync(announcement, "utf8")).pid; } catch {}
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && pid !== sleeper.pid && processRuns(pid)) {
    try { process.kill(pid); } catch {}
    for (const until = Date.now() + 10_000; processRuns(pid) && Date.now() < until;) await delay(100);
  }
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

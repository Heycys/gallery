// The desktop app's download of an update (desktop/main/update-download.cjs, update-net.cjs, update-mac.cjs; docs/desktop.md "Check
// for updates") against servers of this file's own on 127.0.0.1: a steady one, a slow, a cutting, a hanging and a lying one; the
// proxy the variables and the system name; and the hand-over to macOS's updater, a stand-in that fetches as Squirrel does. Counted in
// connections and bytes, never by the clock: the download's second is made short.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { download, QUIET, TRIES, AWAY } = require("../../desktop/main/update-download.cjs");
const { createUpdateNet, proxyFrom } = require("../../desktop/main/update-net.cjs");
const { askGitHub } = require("../../desktop/main/updates.cjs");
const { handOver } = require("../../desktop/main/update-mac.cjs");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-update-download-"));
const SECOND = 5;
const whole = randomBytes(1_000_000);
const digest = createHash("sha256").update(whole).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let answer = null; // (request, response, from) of the case at hand
let asked = []; // the Range of each request
const server = http.createServer((request, response) => {
  asked.push(request.headers.range ?? null);
  answer(request, response, Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? "")?.[1] ?? 0));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = `http://127.0.0.1:${server.address().port}/file`;
/** The head of an honest answer from byte `from` on. */
const head = (response, from) => (from
  ? response.writeHead(206, { "Content-Range": `bytes ${from}-${whole.length - 1}/${whole.length}`, "Content-Length": whole.length - from })
  : response.writeHead(200, { "Content-Length": whole.length }));
const honest = (_request, response, from) => head(response, from).end(whole.subarray(from));

let folders = 0;
/** One download in a folder of its own (or `dir`): { file, reason, dir, said, asked, left }. */
async function fetched(how, { dir = path.join(root, String(++folders)), asset = {} } = {}) {
  answer = how;
  asked = [];
  const said = [];
  const wanted = { url: address, name: "Gallery-Setup-9.9.9-x64.exe", size: whole.length, digest, ...asset };
  let file = null, reason = null;
  try {
    file = await download(wanted, { dir, fetchImpl: fetch, second: SECOND, progress: (each) => said.push(each) });
  } catch (error) { reason = error.reason; assert.ok(reason, error.stack); }
  if (file) assert.ok(fs.readFileSync(file).equals(whole), "the file is the release's");
  return { file, reason, dir, said, asked, left: fs.readdirSync(dir) };
}
const NAME = "Gallery-Setup-9.9.9-x64.exe";
const PART = `${NAME}.${digest.slice(0, 16)}.part`;

try {
  // ---- a steady server -----------------------------------------------------------------------------------------------------------
  let got = await fetched(honest);
  assert.deepEqual([got.asked, got.left], [[null], [NAME]]);
  assert.ok(got.said.every((each, at) => !at || each.bytes >= got.said[at - 1].bytes) && got.said.at(-1).bytes === whole.length && !got.said.some((each) => each.slow), "the bytes said grow to the whole");
  got = await fetched(honest, { dir: got.dir });
  assert.deepEqual([got.asked, Boolean(got.file)], [[], true], "a file that is there and right is not fetched again");
  fs.writeFileSync(got.file, whole.subarray(1));
  got = await fetched(honest, { dir: got.dir });
  assert.deepEqual([got.asked, got.left], [[null], [NAME]], "one that is not right is");

  // ---- a cutting one: each connection brings 300,000 bytes -------------------------------------------------------------------------
  let sent = 0;
  const cutting = (_request, response, from) => {
    const some = whole.subarray(from, from + 300_000);
    sent += some.length;
    head(response, from).write(some, () => (from + some.length < whole.length ? response.socket.destroySoon() : response.end()));
  };
  got = await fetched(cutting);
  assert.ok(got.file && got.left.join() === NAME);
  assert.ok(got.asked.length >= 4 && got.asked[0] === null && got.asked.slice(1).every((range) => /^bytes=[1-9]\d*-$/.test(range)), `taken up again where it stopped (${got.asked.join(" ")})`);
  assert.ok(got.said.every((each, at) => !at || each.bytes >= got.said[at - 1].bytes), "never back to the start");
  // more cuts than it has tries, each bringing something
  got = await fetched((request, response, from) => {
    head(response, from).write(whole.subarray(from, from + 80_000), () => (from + 80_000 < whole.length ? response.socket.destroySoon() : response.end()));
  });
  assert.ok(got.file && got.asked.length > TRIES * 2, `${got.asked.length} connections, ${TRIES} tries: a cut that brought something is not counted`);
  // a server that knows no ranges: the whole again
  let first = true;
  got = await fetched((_request, response) => {
    response.writeHead(200, { "Content-Length": whole.length });
    if (first) response.write(whole.subarray(0, 300_000), () => response.socket.destroySoon());
    else response.end(whole);
    first = false;
  });
  assert.ok(got.file && got.asked.length === 2);
  // busy, then there
  let busy = 2;
  got = await fetched((request, response, from) => (busy-- > 0 ? response.writeHead(503).end("busy") : honest(request, response, from)));
  assert.deepEqual([Boolean(got.file), got.asked.length], [true, 3]);
  // the network away for longer than the six tries take, after some of it had come: nobody answers, then the server is there again
  let away = 12;
  got = await fetched((request, response, from) => {
    if (!from) head(response, from).write(whole.subarray(0, 300_000), () => response.socket.destroySoon());
    else if (away-- > 0) request.socket.destroy();
    else honest(request, response, from);
  });
  assert.deepEqual([Boolean(got.file), got.asked.length, new Set(got.asked.slice(1)).size], [true, 14, 1], "gone on with where it stopped, by itself");
  // away from the start: said soon
  got = await fetched((request) => request.socket.destroy());
  assert.deepEqual([got.reason, got.asked.length], ["network", TRIES]);
  // away for good: not asked for ever
  {
    let calls = 0;
    const once = async () => { if (++calls > 1) throw new Error("no network"); return new Response(whole.subarray(0, 1000)); };
    const dir = path.join(root, String(++folders));
    await assert.rejects(download({ url: address, name: NAME, size: whole.length, digest }, { dir, fetchImpl: once, second: 0.01 }), { reason: "network" });
    assert.deepEqual([calls, fs.readdirSync(dir)], [AWAY + 1, [PART]]);
  }
  // ends as if whole, and is not
  got = await fetched((_request, response, from) => (from ? response.writeHead(503).end() : response.writeHead(200).end(whole.subarray(0, 300_000))));
  assert.deepEqual([got.reason, got.left], ["network", [PART]], "half a file is never taken for a whole one");
  // the app that quit there: the next one goes on
  got = await fetched(honest, { dir: got.dir });
  assert.deepEqual([got.asked, got.left], [["bytes=300000-"], [NAME]]);

  // ---- a slow one: longer than the limit in all, never quiet as long -----------------------------------------------------------------
  let pieces = 0;
  got = await fetched(async (_request, response, from) => {
    head(response, from);
    let at = from;
    for (; pieces < 60; pieces += 1, at += 100) {
      response.write(whole.subarray(at, at + 100));
      await sleep(SECOND * 3);
    }
    response.end(whole.subarray(at));
  });
  assert.ok(got.file && got.asked.length === 1, `one connection, 60 pieces of 100 bytes over ${60 * 3} of its seconds, though it waits ${QUIET} for the next byte`);
  assert.ok(got.said.some((each) => each.slow), "and said to be slow");

  // a computer asleep for twice the limit: nothing of this process runs, the clock goes on; the connection is not given up for it
  got = await fetched(async (_request, response, from) => {
    head(response, from).write(whole.subarray(0, 300_000));
    await sleep(SECOND * 3);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, SECOND * QUIET * 2);
    await sleep(SECOND * 3);
    response.end(whole.subarray(300_000));
  });
  assert.deepEqual([Boolean(got.file), got.asked], [true, [null]]);

  // ---- a hanging one ---------------------------------------------------------------------------------------------------------------
  got = await fetched(() => {});
  assert.deepEqual([got.reason, got.asked.length], ["network", TRIES], "given up after its tries, not at once and not never");
  assert.ok(got.said.some((each) => each.slow));
  let hung = false;
  got = await fetched((request, response, from) => {
    if (hung) return honest(request, response, from);
    hung = true;
    head(response, from).write(whole.subarray(0, 300_000));
  });
  assert.deepEqual([Boolean(got.file), got.asked], [true, [null, "bytes=300000-"]], "hangs half way: left, and taken up there");

  // ---- a lying one -----------------------------------------------------------------------------------------------------------------
  const other = randomBytes(whole.length);
  const lies = {
    "other bytes, as many": (_request, response) => response.writeHead(200, { "Content-Length": other.length }).end(other),
    "more bytes": (_request, response) => response.writeHead(200).end(Buffer.concat([whole, Buffer.from("more")])),
    "a part from another place": (_request, response, from) => (from ? response.writeHead(206, { "Content-Range": `bytes ${from + 5}-${whole.length - 1}/${whole.length}` }).end(whole.subarray(from + 5)) : cutting(_request, response, from)),
    "a part of a longer file": (_request, response, from) => (from ? response.writeHead(206, { "Content-Range": `bytes ${from}-${whole.length}/${whole.length + 1}` }).end(whole.subarray(from)) : cutting(_request, response, from)),
    "a part that names no place": (_request, response, from) => (from ? response.writeHead(206).end(whole.subarray(from)) : cutting(_request, response, from)),
    "nothing from there on": (_request, response, from) => (from ? response.writeHead(416).end() : cutting(_request, response, from)),
  };
  for (const [name, how] of Object.entries(lies)) {
    got = await fetched(how);
    assert.deepEqual([got.file, got.reason, got.left], [null, "integrity", []], `${name}: refused, nothing kept`);
  }
  // A part of an earlier run that is damaged: thrown away and fetched once more; the liar is asked twice, not for ever.
  const damaged = (dir) => { fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, PART), Buffer.alloc(500_000)); return dir; };
  got = await fetched(honest, { dir: damaged(path.join(root, "damaged")) });
  assert.deepEqual([got.asked, got.left], [["bytes=500000-", null], [NAME]]);
  got = await fetched(lies["other bytes, as many"], { dir: damaged(path.join(root, "damaged-lied")) });
  assert.deepEqual([got.reason, got.asked.length, got.left], ["integrity", 2, []]);
  // A part of the same name's earlier file (its digest another) is not gone on with.
  const renamed = path.join(root, "replaced");
  fs.mkdirSync(renamed);
  fs.writeFileSync(path.join(renamed, `${NAME}.${"0".repeat(16)}.part`), "of another file");
  assert.deepEqual((await fetched(honest, { dir: renamed })).asked, [null]);

  // ---- the proxy -------------------------------------------------------------------------------------------------------------------
  assert.equal(proxyFrom({}), null);
  assert.equal(proxyFrom({ HTTP_PROXY: "http://127.0.0.1:1", NO_PROXY: "*" }), null, "GitHub is https: HTTP_PROXY is not for it");
  assert.deepEqual(proxyFrom({ HTTPS_PROXY: "http://127.0.0.1:7890", ALL_PROXY: "socks5://127.0.0.1:7891" }), { proxy: "http://127.0.0.1:7890", bypass: "" });
  assert.deepEqual(proxyFrom({ all_proxy: "socks5h://127.0.0.1:7891/", no_proxy: "localhost, .corp.example,*.lan 10.0.0.0/8,*,a.example:8443" }),
    { proxy: "socks5://127.0.0.1:7891", bypass: "localhost;*.localhost;corp.example;*.corp.example;lan;*.lan;10.0.0.0/8;*;a.example:8443;*.a.example:8443" });
  assert.equal(proxyFrom({ https_proxy: "proxy.example:3128" }).proxy, "http://proxy.example:3128");
  for (const value of ["http://name:secret@example.com:3128", "ftp://proxy.example", "http://", "::"]) assert.equal(proxyFrom({ HTTPS_PROXY: value }), null, value);
  {
    // The two ways out, a stand-in session each: the one with rules set is the variables' proxy, which `does` something of its own;
    // the system's answers as the server above. `by` is who was asked, in turn; `left` who was given up while it had said nothing.
    let by = [], left = [], filters = [], system = null;
    const rules = [], lines = [];
    const heard = (name, signal, answered) => new Promise((resolve, reject) => {
      signal.throwIfAborted();
      let waiting = true;
      signal.addEventListener("abort", () => { if (waiting) left.push(name); reject(signal.reason); }, { once: true });
      answered().finally(() => { waiting = false; }).then(resolve, reject);
    });
    const never = () => new Promise(() => {});
    const quiet = { silent: 500 };
    const until = async (holds) => { while (!holds()) await sleep(1); };
    const failing = (message) => async () => { throw new Error(message); };
    const sessionOf = (does) => ({ fromPartition: (partition, options) => {
      assert.ok(!partition.startsWith("persist:") && options.cache === false, "nothing of it on the disk");
      let named = false;
      const whose = () => (named ? "variables" : "system");
      return {
        webRequest: { onBeforeRequest: (listener) => { filters.push(listener); } },
        setProxy: async (config) => { rules.push(config); await sleep(1); named = true; },
        fetch: (url, init) => { by.push(whose()); return heard(whose(), init.signal, () => (named ? does.now : system ?? fetch)(url, init)); },
        whose,
      };
    } });
    const net = { request: ({ session: own, ...options }) => {
      by.push(own.whose());
      return Object.assign(new EventEmitter(), { setHeader() {}, abort() {}, end() { queueMicrotask(() => (own.whose() === "variables" ? this.emit("error", new Error("net::ERR_TUNNEL_CONNECTION_FAILED")) : this.emit("redirect", 302, options.method, "https://github.com/y"))); } });
    } };
    // How long a way may say nothing is out of reach, but where a silence is the case ("quiet"): a busy computer is not one.
    const out = (does, { env = { HTTPS_PROXY: "http://127.0.0.1:7890", NO_PROXY: "example.org" }, silent = 60_000 } = {}) => {
      [by, left, filters] = [[], [], []];
      return createUpdateNet({ net, session: sessionOf(does), env, log: (line) => lines.push(line), silent });
    };
    const asks = async (way, signal = new AbortController().signal) => { by = []; return (await way.fetch(address, { signal })).status; };
    answer = honest;

    const plain = out({}, { env: {} });
    assert.deepEqual([await asks(plain), by, rules], [200, ["system"], []], "no variables: one session, which follows the system by itself");
    for (const [url, cancel] of [["https://release-assets.githubusercontent.com/x", false], ["http://github.com/x", true], ["file:///x", true]]) filters[0]({ url }, (said) => assert.equal(said.cancel, cancel, url));

    const good = out({ now: fetch });
    assert.equal(filters.length, 2, "nothing but https by either");
    assert.deepEqual([await asks(good), by, rules], [200, ["variables"], [{ mode: "fixed_servers", proxyRules: "http://127.0.0.1:7890", proxyBypassRules: "example.org;*.example.org" }]], "theirs, its rules set before anything is asked; the system's is not troubled");
    await asks(good);
    assert.deepEqual([by, rules.length], [["variables"], 1]);

    // A proxy that is there and does not let GitHub through: the system's way answers the same request, and is the first from then on.
    for (const [name, now, given, how] of [
      ["it refuses the connection", failing("net::ERR_PROXY_CONNECTION_FAILED"), []],
      ["502 or 403 to CONNECT", failing("net::ERR_TUNNEL_CONNECTION_FAILED"), []],
      ["it wants a sign-in", async () => new Response(null, { status: 407 }), []],
      ["it takes the connection and says nothing", never, ["variables"], quiet],
    ]) {
      const does = { now };
      const way = out(does, how);
      lines.length = 0;
      assert.deepEqual([await asks(way), by], [200, ["variables", "system"]], name);
      assert.deepEqual([left, lines.length], [given, 1], `${name}: given up, and a line in the log`);
      assert.deepEqual([await asks(way), by], [200, ["system"]], `${name}: it is not asked again`);
      const checked = await askGitHub({ version: "0.5.4", platform: "win32", arch: "x64", env: {}, fetchImpl: async (url, init) => { await out(does, how).fetch(address, init); return Response.json({ tag_name: "v0.5.4", assets: [] }); } });
      assert.deepEqual([checked.state, by], ["latest", ["variables", "system"]], `${name}: the check has its answer within its limit`);
      const loaded = out(does, how);
      const file = await download({ url: address, name: NAME, size: whole.length, digest }, { dir: path.join(root, `proxy-${name}`), fetchImpl: loaded.fetch, second: 100 }); // its 30 "seconds" are longer than a way may say nothing, as in the app
      assert.deepEqual([fs.readFileSync(file).equals(whole), by], [true, ["variables", "system"]], `${name}: the download is whole over one connection`);
    }

    // The system's way fails later, and theirs works by now: asked again, and the first again.
    const does = { now: failing("net::ERR_TUNNEL_CONNECTION_FAILED") };
    const turned = out(does, quiet);
    await asks(turned);
    does.now = fetch;
    system = failing("net::ERR_INTERNET_DISCONNECTED");
    assert.deepEqual([await asks(turned), by], [200, ["system", "variables"]]);
    assert.deepEqual([await asks(turned), by], [200, ["variables"]]);
    // Slow and working: it is not given up while the other is only asked, or fails.
    does.now = async (url, init) => { await until(() => by.length === 2); await sleep(20); return fetch(url, init); };
    left = [];
    assert.deepEqual([await asks(turned), by, left], [200, ["variables", "system"], []], "slow: its answer counts when the other has none");
    system = never;
    assert.deepEqual([await asks(turned), by, left], [200, ["variables", "system"], ["system"]]);
    assert.deepEqual([await asks(turned), by[0]], [200, "variables"], "and it stays the first");
    // Neither: one error, once each; and the caller's limit ends both and starts nothing more.
    does.now = system = failing("net::ERR_NAME_NOT_RESOLVED");
    await assert.rejects(asks(turned), /ERR_NAME_NOT_RESOLVED/);
    assert.deepEqual(by, ["variables", "system"]);
    does.now = system = never;
    const both = new AbortController(), early = new AbortController();
    left = [];
    const given = assert.rejects(asks(turned, both.signal), /the limit/);
    await until(() => by.length === 2);
    both.abort(new Error("the limit"));
    await given;
    assert.deepEqual([by, left.sort()], [["variables", "system"], ["system", "variables"]]);
    setTimeout(() => early.abort(new Error("the limit")), 5);
    await assert.rejects(asks(turned, early.signal), /the limit/);
    assert.deepEqual(by, ["variables"], "the limit before the other's turn");
    // The releases' page, by Electron's net.request, goes the same ways.
    system = null;
    const page = out({});
    assert.deepEqual([await page.hop("https://github.com/x", { signal: new AbortController().signal, headers: {} }), by], [{ status: 302, location: "https://github.com/y" }, ["variables", "system"]]);

    lines.length = 0;
    out({}, { env: { GALLERY_UPDATE_FEED: "http://127.0.0.1:1", HTTPS_PROXY: "http://name:secret@example.com" } });
    assert.ok(filters.length === 0 && lines.length === 1 && !lines[0].includes("secret"), "a proxy that wants a password: said in the log without it");
  }

  // ---- the hand-over to macOS's updater ----------------------------------------------------------------------------------------------
  const zip = path.join(root, "update.zip");
  fs.writeFileSync(zip, whole);
  const squirrel = (check) => Object.assign(new EventEmitter(), { setFeedURL({ url }) { this.feed = url; }, checkForUpdates() { void check(this, this.feed); } });
  const over = (updater) => handOver(zip, { latest: "9.9.9", updater, second: SECOND });
  let feed = null;
  const good = squirrel(async (updater, url) => {
    feed = new URL(url);
    const said = await (await fetch(url)).json();
    assert.deepEqual([said.name, new URL(said.url).origin], ["9.9.9", feed.origin]);
    for (const [place, options] of [["/", {}], ["/feed", {}], ["/zip", {}], [`${feed.pathname}/../../update.zip`, {}], [`/${"0".repeat(64)}/zip`, {}], [feed.pathname, { method: "POST" }]]) assert.equal((await fetch(new URL(place, feed), options)).status, 404, place);
    const response = await fetch(said.url);
    assert.equal(Number(response.headers.get("content-length")), whole.length);
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(whole));
    updater.emit("update-downloaded");
  });
  await over(good);
  assert.ok(feed.hostname === "127.0.0.1" && /^\/[0-9a-f]{64}\/feed$/.test(feed.pathname));
  await assert.rejects(fetch(feed), "the server lives only as long as it is needed");
  const old = feed.pathname;
  await over(good);
  assert.notEqual(feed.pathname, old, "another secret each time");
  assert.equal(["error", "update-not-available", "update-downloaded"].reduce((sum, name) => sum + good.listenerCount(name), 0), 0);
  for (const [name, check, wanted] of [
    ["a signature refused", (updater) => updater.emit("error", new Error("signature")), /signature/],
    ["nothing to update", (updater) => updater.emit("update-not-available"), /no update/],
    ["silent", () => {}, /said nothing/],
    ["throws", () => { throw new Error("no feed"); }, null],
  ]) {
    const updater = squirrel(check);
    if (name === "throws") updater.setFeedURL = () => { throw new Error("no feed"); };
    await assert.rejects(over(updater), wanted ?? /no feed/, name);
  }
} finally {
  server.closeAllConnections();
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
}
console.log("desktop-update-download passed");

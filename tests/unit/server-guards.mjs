import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";

// Astra's server security review of 2026-12-12 (docs/folders.md "One
// entry", "Files opened by themselves", "Plain HTML", "The settings", "Cards across folders"), each finding held here:
//   1 (high) a file opened by itself is granted itself and the assets/ beside it alone: its content source serves no other file of
//     its folder (a sibling, a path under a junction in assets/ that leads elsewhere in it, anything under assets/ when assets/
//     itself is a junction to the folder or to a folder in it); once its folder is added, the folder's rules;
//   2 the server's whole entry refuses another Host before any runtime is made, any folder or file registered or mounted;
//   3 a GET of a document's notes without the token is refused before its file is read (its format detected, kept);
//   4 a query of the cards keeps nothing; what a document's blocks asked is said by its page (POST workspace/asked), checked;
//   5 a file of Gallery's own (the data folder, the asset folder) is opened by itself no more than it is added as a folder;
//   6 a folder's .gitignore and Obsidian app.json read by their handle, 1 MB at most, a link out of the folder none of them, said
//     in the settings' answer;
//   7, 8 the content source and the media route read the very file they checked from its handle, which every answer closes (a
//     range, a HEAD, a 304, a reader gone, before the sending began too), the media route sending a large file as it is read;
//   9 the lows: the streams of news a GET alone and the reads of files a GET or a HEAD; a JSON body past its limit answered 413 at
//     once and read before it joins a queue; server.json written whole and made whole again by its lease's server.

const temporary = removedAtExit(await fsp.mkdtemp(path.join(os.tmpdir(), "gallery-server-guards-")));
const data = process.env.GALLERY_DATA_DIR;
const assets = process.env.GALLERY_ASSETS_DIR;
const write = async (file, content) => {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content);
};
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (await test()) return true;
  return false;
};
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const quiet = { log() {}, warn() {}, info() {}, error: console.error };
// A request with its headers as given (Host among them, which fetch cannot set).
const raw = (url, { method = "GET", headers = {}, body = null, host = null } = {}) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const request = http.request({ host: "127.0.0.1", port: target.port, path: target.pathname + target.search, method, headers: { Host: host ?? target.host, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks), body: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end(body ?? undefined);
});
// A junction to `target` at `at`, where the machine makes one (false where it does not).
const junction = async (target, at) => {
  try {
    await fsp.symlink(target, at, "junction");
    return true;
  } catch {
    return false;
  }
};
// Every file handle opened from here on, by the file it opened: that each answer closes its own (a FileHandle's fd is -1 once closed).
const opened = [];
const realOpen = fsp.open;
fsp.open = async function open(file, ...rest) {
  const handle = await realOpen.call(this, file, ...rest);
  opened.push({ file: String(file), handle });
  return handle;
};
const handlesOf = (name) => opened.filter((each) => path.basename(each.file) === name);
const allClosed = (name) => until(() => handlesOf(name).every((each) => each.handle.fd === -1), 3000);

// ---------- 9: a body past its limit answered at once; a body read before the queue ----------
const { readBody, createRequestCheck } = await import("../../src/server/request-check.mjs");
{
  const fake = (headers = {}) => Object.assign(new PassThrough(), { headers });
  // Its Content-Length past the limit: refused before anything of it is sent.
  assert.equal(await readBody(fake({ "content-length": "5000" }), 1000).then(() => "read", (error) => error.message), "too-large", "declared larger: refused at once, its body never awaited");
  // None declared: refused as soon as what it sent passes the limit, the rest read and let go.
  const streamed = fake();
  const read = readBody(streamed, 10).then(() => "read", (error) => error.message);
  streamed.write(Buffer.alloc(20));
  assert.equal(await read, "too-large", "refused as soon as it passed the limit, before its end");
  streamed.end(Buffer.alloc(5));
  const small = fake({ "content-length": "7" });
  const fine = readBody(small, 10);
  small.end('{"a":1}');
  assert.equal(await fine, '{"a":1}', "one within its limit read whole");

  // respond: checked and read before it joins the chain. A sender that is slow holds back no other write; one too large never
  // joins it.
  const check = createRequestCheck({ token: "t", maxBody: 1000 });
  const handled = [];
  const server = http.createServer(check.respond(async (request) => {
    const checked = await check.check(request);
    if (checked.error) return checked.error;
    handled.push(checked.body.name);
    return [200, { ok: true, name: checked.body.name }];
  }));
  await listen(server);
  const port = server.address().port;
  const headers = { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, "X-Gallery-Token": "t", "Content-Type": "application/json" };
  const send = (body, more = {}) => new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, method: "POST", path: "/", headers: { ...headers, ...more } }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, text }));
    });
    request.on("error", reject);
    request.end(body);
  });
  try {
    // The chain held by a write that takes long: a body too large is answered meanwhile.
    let release;
    const holding = check.serial(() => new Promise((resolve) => { release = resolve; }));
    const big = await Promise.race([send(JSON.stringify({ name: "x".repeat(5000) })), new Promise((resolve) => setTimeout(() => resolve("held"), 3000))]);
    assert.equal(big?.status, 413, "too large: answered while the chain is held, never joining it");
    release();
    await holding;
    // A sender that sends its body slowly: another write goes before it.
    const slowBody = JSON.stringify({ name: "slow" });
    let slowAnswer;
    const slow = new Promise((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port, method: "POST", path: "/", headers: { ...headers, "Content-Length": Buffer.byteLength(slowBody) } }, (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      });
      request.on("error", reject);
      request.write(slowBody.slice(0, 4));
      slowAnswer = () => request.end(slowBody.slice(4));
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const quick = await Promise.race([send(JSON.stringify({ name: "quick" })), new Promise((resolve) => setTimeout(() => resolve("held"), 3000))]);
    assert.equal(quick?.status, 200, "a write goes in while another's body is still on its way");
    slowAnswer();
    assert.equal(await slow, 200);
    assert.deepEqual(handled, ["quick", "slow"], "in the order their bodies came whole");
  } finally {
    server.close();
  }
}

// ---------- 9: server.json written whole, and made whole again by its lease's server ----------
{
  const own = path.join(temporary, "announce");
  const kept = process.env.GALLERY_DATA_DIR;
  process.env.GALLERY_DATA_DIR = own;
  try {
    const { announcePreviewServer, UNREADABLE_LOOKS } = await import("../../src/shared/preview-server.mjs");
    assert.ok(UNREADABLE_LOOKS >= 2, "a write of another server's in the middle is waited for a look or more");
    const close = await announcePreviewServer({ port: 1, token: "t", every: 20 });
    const file = path.join(own, "server.json");
    const first = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(first.port, 1);
    assert.deepEqual(readdirSync(own).filter((name) => name.endsWith(".tmp")), [], "no file of a write left beside it");
    await fsp.writeFile(file, "{");
    assert.ok(await until(() => { try { return JSON.parse(readFileSync(file, "utf8")).nonce === first.nonce; } catch { return false; } }, 3000), "an announcement that stays unreadable written whole again by the server whose lease it is");
    // Another server's (another nonce, a process that runs) is left as it is.
    await fsp.writeFile(file, `${JSON.stringify({ ...first, nonce: "other" })}\n`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(JSON.parse(readFileSync(file, "utf8")).nonce, "other", "one that reads is never written over by a look");
    await fsp.writeFile(file, `${JSON.stringify(first)}\n`);
    await close();
    assert.equal(existsSync(file), false, "taken away as it closes");
  } finally {
    process.env.GALLERY_DATA_DIR = kept;
  }
}

// ---------- 5: Gallery's own files (pure) ----------
const { internalPlace, folderRefusal } = await import("../../src/shared/folders.mjs");
{
  await fsp.mkdir(path.join(data, "documents"), { recursive: true });
  await fsp.mkdir(assets, { recursive: true });
  assert.equal(internalPlace(path.join(data, "documents", "x.html"), { file: true }), "data", "a file in the data folder");
  // The asset folder apart from the data folder (the tests' own is inside it: workspace-env.mjs), as a user's ~/.gallery is.
  const apart = { data: path.join(temporary, "own-data"), assets: path.join(temporary, "own-assets") };
  await fsp.mkdir(apart.data, { recursive: true });
  await fsp.mkdir(path.join(apart.assets, "pages"), { recursive: true });
  assert.equal(internalPlace(path.join(apart.assets, "pages", "x.md"), { file: true, ...apart }), "assets", "a file in the asset folder");
  assert.equal(internalPlace(path.join(apart.data, "x.html"), { file: true, ...apart }), "data");
  assert.equal(internalPlace(temporary, apart), "data", "a folder holding them both: the data folder's first");
  assert.equal(internalPlace(path.join(temporary, "plain", "x.html"), { file: true }), null, "a file elsewhere");
  assert.equal(internalPlace(path.dirname(data)), "data", "a folder holding the data folder (a folder's rule)");
  assert.equal(internalPlace(path.dirname(data), { file: true }), null, "a file is never the data folder's parent");
  assert.equal((await folderRefusal(path.join(data, "documents")))?.reason, "data", "folderRefusal says the same");
}

// ---------- 6: a folder's own configuration read by its handle, 1 MB at most ----------
const { CONFIG_MOST, readFolderConfig, rulesOf } = await import("../../src/server/folder-scan.mjs");
const { readObsidianApp, obsidianApp } = await import("../../src/server/folder-attachments.mjs");
const vault = path.join(temporary, "vault");
const elsewhere = path.join(temporary, "elsewhere");
let linked = false;
{
  await write(path.join(vault, ".gitignore"), "ignored/\n");
  await write(path.join(vault, "ignored", "a.md"), "# a\n");
  assert.deepEqual(await readFolderConfig(vault, ".gitignore"), { text: "ignored/\n" });
  assert.deepEqual(await readFolderConfig(vault, "none/.gitignore"), { text: null, problem: "missing" });
  await fsp.mkdir(path.join(vault, "dir", ".gitignore"), { recursive: true });
  assert.deepEqual(await readFolderConfig(vault, "dir/.gitignore"), { text: null, problem: "unreadable" }, "a folder by that name");
  await write(path.join(vault, "big", ".gitignore"), Buffer.alloc(CONFIG_MOST + 1, 0x61));
  assert.deepEqual(await readFolderConfig(vault, "big/.gitignore"), { text: null, problem: "large" }, "past 1 MB");
  assert.equal((await readFolderConfig(vault, "big/.gitignore", { limit: CONFIG_MOST + 1 })).text.length, CONFIG_MOST + 1, "a limit of its own");
  await write(path.join(elsewhere, ".obsidian", "app.json"), '{"newLinkFormat":"absolute"}');
  linked = await junction(path.join(elsewhere, ".obsidian"), path.join(vault, ".obsidian"));
  if (linked) {
    assert.deepEqual(await readFolderConfig(vault, ".obsidian/app.json"), { text: null, problem: "outside" }, "a junction out of the folder: none of its configuration");
    assert.deepEqual(await readObsidianApp(vault), { app: {}, problem: "outside" }, "a vault whose settings lead out of it: Obsidian's defaults, said");
    await fsp.rm(path.join(vault, ".obsidian"), { recursive: false }).catch(() => fsp.rmdir(path.join(vault, ".obsidian")));
  }
  await write(path.join(vault, ".obsidian", "app.json"), `{"newLinkFormat":"absolute","pad":"${"x".repeat(CONFIG_MOST)}"}`);
  assert.deepEqual(await readObsidianApp(vault), { app: {}, problem: "large" }, "an app.json past 1 MB: the defaults");
  await write(path.join(vault, ".obsidian", "app.json"), '{"newLinkFormat":"absolute"}');
  assert.deepEqual(await readObsidianApp(vault), { app: { newLinkFormat: "absolute" }, problem: null });
  assert.equal(obsidianApp(vault)?.newLinkFormat, "absolute", "what a synchronous step asks: what was read last");
  assert.equal((await readObsidianApp(path.join(temporary, "no-vault"))).app, null, "no vault: null");
  // A .gitignore too large counts for nothing, and the rules say so.
  const rules = rulesOf(vault, { exclude: [], gitignore: true });
  await rules.load("", [".gitignore", "ignored"]);
  assert.equal(rules.check("ignored", true), "gitignore", "a .gitignore read: its rules count");
  await rules.load("big", [".gitignore"]);
  assert.deepEqual(rules.problems(), [{ file: "big/.gitignore", problem: "large" }]);
  rules.forget("big");
  assert.deepEqual(rules.problems(), [], "forgotten with its folder");
}

// ---------- 7: the content source's handle (a file swapped between its check and its read) ----------
const { openServable } = await import("../../src/server/content-source.mjs");
{
  const a = path.join(temporary, "swap", "a.css");
  const b = path.join(temporary, "swap", "b.css");
  await write(a, "a");
  await write(b, "b");
  let calls = 0;
  const swapping = async () => (++calls === 1 ? a : b); // checked as a, the path naming b by the time it is looked at again
  assert.equal(await openServable(swapping, "a.css"), null, "the file there now is not the one opened: nothing served");
  assert.ok(await allClosed("a.css"), "the handle it opened closed");
  const steady = await openServable(async () => a, "a.css");
  assert.equal(String(await steady.handle.readFile()), "a", "the one checked, read from its handle");
  await steady.handle.close();
  assert.equal(await openServable(async () => null, "a.css"), null, "one the check refuses is never opened");
}

// ---------- 8: the media route sends a large file from its handle ----------
const { serveStamped, WHOLE_MOST } = await import("../../src/server/media-route.mjs");
{
  const film = path.join(temporary, "media", "film.bin");
  const size = WHOLE_MOST * 3 + 123;
  await write(film, Buffer.alloc(size, 7));
  const still = async () => film;
  const server = http.createServer((request, response) => serveStamped(request, response, film, { "Content-Type": "application/octet-stream" }, still));
  await listen(server);
  const at = `http://127.0.0.1:${server.address().port}/film`;
  try {
    const whole = await raw(at);
    assert.equal(whole.status, 200);
    assert.equal(whole.bytes.length, size, "sent whole, a chunk at a time");
    assert.equal(Number(whole.headers["content-length"]), size);
    assert.ok(whole.headers.etag, "its tag as before");
    assert.ok(await allClosed("film.bin"), "its handle closed once sent");
    assert.equal((await raw(at, { headers: { "If-None-Match": whole.headers.etag } })).status, 304, "a tag held: 304");
    const head = await raw(at, { method: "HEAD" });
    assert.deepEqual([head.status, head.bytes.length, Number(head.headers["content-length"])], [200, 0, size], "a HEAD: its headers alone");
    assert.ok(await allClosed("film.bin"), "a 304's and a HEAD's handles closed");
    // The reader gone after its first bytes: nothing more read, its handle closed.
    await new Promise((resolve) => {
      const request = http.get(at, (response) => response.once("data", () => { request.destroy(); resolve(); }));
      request.on("error", () => {});
    });
    assert.ok(await allClosed("film.bin"), "a reader gone mid-way: its handle closed");
    // The file written while it is sent: the answer cut off, never one of bytes its tag does not name.
    const cut = await new Promise((resolve) => {
      let got = 0;
      const request = http.get(at, (response) => {
        response.pause();
        fsp.appendFile(film, "more").then(() => {
          response.on("data", (chunk) => { got += chunk.length; });
          response.on("end", () => resolve({ got, complete: response.complete }));
          response.on("aborted", () => resolve({ got, complete: false }));
          response.on("error", () => resolve({ got, complete: false }));
          response.resume();
        });
      });
      request.on("error", () => resolve({ got: -1, complete: false }));
    });
    assert.equal(cut.complete, false, `changed while it was sent: cut off (${cut.got} of ${size} bytes)`);
    assert.ok(await allClosed("film.bin"), "and its handle closed");
    const small = path.join(temporary, "media", "small.bin");
    await write(small, Buffer.alloc(1000, 1));
    const smallServer = http.createServer((request, response) => serveStamped(request, response, small, { "Content-Type": "application/octet-stream" }, async () => small));
    await listen(smallServer);
    const got = await raw(`http://127.0.0.1:${smallServer.address().port}/small`);
    assert.deepEqual([got.status, got.bytes.length, Boolean(got.headers.etag)], [200, 1000, true], "one of 1 MB or less read whole as before");
    smallServer.close();
  } finally {
    server.close();
  }
}

// ---------- 7, 8: a reader gone before the sending began (the review of 2026-12-12) ----------
// The file opened and its check slow (a file a sync service fetches as it is opened, a scan): the reader gone meanwhile, its
// response destroyed before anything is written, whose "close" is never heard again. The handle closed all the same.
const dropEarly = (url, headers = {}) => new Promise((resolve) => {
  const request = http.get(url, { headers }, () => {});
  request.on("error", () => {});
  setTimeout(() => { request.destroy(); resolve(); }, 50);
});
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
{
  const reel = path.join(temporary, "early", "reel.bin");
  await write(reel, Buffer.alloc(WHOLE_MOST * 2 + 7, 3));
  const slowStill = async () => { await pause(300); return reel; };
  const server = http.createServer((request, response) => void serveStamped(request, response, reel, { "Content-Type": "application/octet-stream" }, slowStill));
  await listen(server);
  try {
    await dropEarly(`http://127.0.0.1:${server.address().port}/reel`);
    await pause(500);
    assert.ok(handlesOf("reel.bin").length >= 1, "the media route opened it");
    assert.ok(await allClosed("reel.bin"), "the media route: a reader gone before its first chunk, its handle closed");
  } finally {
    server.close();
  }
  const { createContentSource } = await import("../../src/server/content-source.mjs");
  const take = path.join(temporary, "early", "take.mp4");
  await write(take, Buffer.alloc(2 * 1024 * 1024, 1));
  let calls = 0;
  // Its second look (openServable's, after the open) slow.
  const servable = async (relative) => { if (++calls % 2 === 0) await pause(300); return relative === "take.mp4" ? take : null; };
  const source = createContentSource({ id: "fp-early", servable, portFile: path.join(temporary, "early", "content.json"), logger: { warn() {}, info() {} } });
  try {
    const address = await source.address("take.mp4", "http://127.0.0.1:1");
    for (const headers of [{ Range: "bytes=0-" }, {}]) {
      await dropEarly(address, headers);
      await pause(500);
    }
    assert.ok(handlesOf("take.mp4").length >= 2, "the content source opened it each time");
    assert.ok(await allClosed("take.mp4"), "the content source: a reader gone before the stream began, its handle closed (a range and a whole)");
  } finally {
    await source.close();
  }
}

// ---------- 3: a GET of a document's notes without the token reads nothing ----------
const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
const { galleryStarter } = await import("../../src/server/gallery-starter.mjs");
const TOKEN = "f".repeat(64);
{
  const root = path.join(temporary, "notes-folder");
  await write(path.join(root, "a.html"), await galleryStarter({ title: "一篇" }));
  const runtime = createFolderRuntime({ id: "fp-ccc333", root, state: path.join(temporary, "notes-state"), watch: false, token: TOKEN, logger: quiet });
  await runtime.ready;
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
  await listen(server);
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const doc = runtime.store().list().find((each) => each.path === "a.html");
    const formatNow = () => runtime.store().list().find((each) => each.id === doc.id)?.format;
    // Listed by its name (an .html) until an opening reads it whole and says what it is (detectOpened): a GET of its notes would
    // have. Whichever it was listed as, the file says the other.
    const before = formatNow();
    assert.ok(before === "web-html" || before === "gallery-html", before);
    const after = before === "web-html" ? "gallery-html" : "web-html";
    if (after === "web-html") await fsp.writeFile(path.join(root, "a.html"), "<!doctype html><title>plain</title><p>一页普通网页</p>\n");
    const refused = await raw(`${origin}/__gallery/edit/annotations?slug=${doc.id}`);
    assert.equal(refused.status, 403, refused.body);
    assert.equal(JSON.parse(refused.body).reason, "token");
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(formatNow(), before, "refused before its file was read: no format detected, nothing kept");
    const asked = await raw(`${origin}/__gallery/edit/annotations?slug=${doc.id}`, { headers: { "X-Gallery-Token": TOKEN } });
    assert.equal(asked.status, 200, asked.body);
    assert.ok(await until(() => formatNow() === after), `with the token: the file read, as it says it is (${formatNow()})`);
    // A stream of news is a GET alone (a HEAD would hold one open for nothing).
    assert.equal((await raw(`${origin}/__gallery/events?slug=${doc.id}`, { method: "HEAD" })).status, 405);
  } finally {
    server.close();
    await runtime.close();
  }
}

// ---------- the server: 2, 1, 4, 5, 6, 7, 9 ----------
const { startProductionServer } = await import("../../src/server/production.mjs");
const { addFolder, readFolders } = await import("../../src/shared/folders.mjs");
const { mountFile } = await import("../../src/server/file-mount.mjs");
const ports = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
const service = await startProductionServer({ port: ports ? Number(ports[1]) + 37 : 0, web: null, signals: false, log: quiet });
try {
  const port = service.port;
  const origin = `http://127.0.0.1:${port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = (route, body, { token = info.token, host = null } = {}) => raw(`${origin}${route}`, { method: "POST", host, headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) })
    .then((answer) => ({ status: answer.status, body: (() => { try { return JSON.parse(answer.body); } catch { return answer.body; } })() }));
  const EVIL = `evil.example:${port}`;

  // ---------- 2: another Host refused at the entry, nothing made ----------
  const site = path.join(temporary, "site");
  await write(path.join(site, "笔记.md"), "# 笔记\n");
  const added = await addFolder(site);
  const runtimesBefore = service.routes.runtimeCount;
  const registryBefore = JSON.stringify(readFolders());
  for (const [pathname, method] of [
    [`/~${added.id}/__gallery/folder/tree?dir=`, "GET"],
    [`/~${added.id}/generated/x.html`, "GET"],
    ["/~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/__gallery/folder/tree", "GET"],
    ["/~ws-abcdef/report.html", "GET"],
    ["/__gallery/workspace/folders", "GET"],
    ["/__gallery/extensions/x/icon", "GET"],
    ["/", "GET"],
  ]) {
    const answer = await raw(`${origin}${pathname}`, { method, host: EVIL });
    assert.equal(answer.status, 403, `${pathname} with another Host: ${answer.body.slice(0, 200)}`);
  }
  for (const [route, body] of [["/__gallery/workspace/folder-add", { path: path.join(temporary, "never") }], ["/__gallery/workspace/loose", { path: path.join(site, "笔记.md") }]]) {
    assert.equal((await post(route, body, { host: EVIL })).status, 403, `${route} with another Host`);
  }
  assert.equal(service.routes.runtimeCount, runtimesBefore, "no runtime made for a request of another Host");
  assert.equal(JSON.stringify(readFolders()), registryBefore, "nothing registered");
  assert.equal(existsSync(path.join(data, "loose", "files.json")), false, "no file opened by itself");
  assert.equal((await raw(`${origin}/~${added.id}/__gallery/folder/tree?dir=`)).status, 200, "this computer's Host: answered");
  assert.equal(service.routes.runtimeCount, runtimesBefore + 1, "its runtime made then");

  // ---------- 9: methods, and a body past its limit ----------
  for (const [pathname, method, status] of [
    ["/__gallery/events", "HEAD", 405],
    ["/__gallery/events", "POST", 405],
    ["/__gallery/edit/icon?value=%F0%9F%93%9D", "POST", 405],
    ["/__gallery/edit/mhchem.js", "POST", 405],
    ["/__gallery/edit/mhchem.js", "GET", 200],
    ["/__gallery/components/gallery/x/a.js", "PUT", 405],
    ["/__gallery/edit/src/shared/http.mjs", "DELETE", 405],
    ["/pages/home/assets/a.png", "POST", 405],
    ["/__gallery/extensions/x/icon", "POST", 405],
    [`/~${added.id}/__gallery/events`, "HEAD", 405],
  ]) {
    const answer = await raw(`${origin}${pathname}`, { method, headers: { Origin: origin } });
    assert.equal(answer.status, status, `${method} ${pathname}: ${answer.body.slice(0, 120)}`);
  }
  const early = await new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, method: "POST", path: "/__gallery/workspace/outline", headers: { Host: `127.0.0.1:${port}`, Origin: origin, "X-Gallery-Token": info.token, "Content-Type": "application/json", "Content-Length": 3 * 1024 * 1024 } }, (response) => {
      response.resume();
      resolve(response.statusCode);
      request.destroy();
    });
    request.on("error", () => {});
    request.write("{");
    setTimeout(() => reject(new Error("no answer before the body was sent")), 5000);
  });
  assert.equal(early, 413, "declared past the limit: 413 before its body is sent");

  // ---------- 5: Gallery's own files opened by themselves: refused, nothing registered ----------
  await write(path.join(data, "stray.html"), "<!doctype html><title>x</title>");
  await write(path.join(assets, "pages", "stray.md"), "# x\n");
  await write(path.join(assets, "preferences", "mine.md"), "# 偏好\n");
  for (const [file, reason] of [[path.join(data, "stray.html"), "internal"], [path.join(assets, "pages", "stray.md"), "internal"], [path.join(assets, "preferences", "mine.md"), "preference"]]) {
    const answer = await post("/__gallery/workspace/loose", { path: file });
    assert.deepEqual([answer.status, answer.body.reason], [409, reason], `${file}: ${JSON.stringify(answer.body)}`);
    assert.equal((await mountFile(file, { server: null })).refused, reason, `the commands' mount of ${file}`);
  }
  assert.equal(existsSync(path.join(data, "loose", "files.json")), false, "none of them registered");

  // ---------- 1: a plain page opened by itself: itself and its assets/ alone ----------
  const lone = path.join(temporary, "lone");
  await write(path.join(lone, "page.html"), '<!doctype html><html><head><meta charset="utf-8"><title>单页</title><link rel="stylesheet" href="assets/style.css"></head><body><p>一页</p></body></html>\n');
  await write(path.join(lone, "assets", "style.css"), "p { color: red }\n");
  await write(path.join(lone, "assets", "clip.mp4"), Buffer.alloc(3 * 1024 * 1024 + 5, 9));
  await write(path.join(lone, "other.html"), "<!doctype html><title>另一页</title>");
  await write(path.join(lone, "secret.css"), "secret");
  await write(path.join(lone, "private", "data.json"), '{"secret":true}');
  const inner = await junction(path.join(lone, "private"), path.join(lone, "assets", "inner"));
  const loneOpened = await post("/__gallery/workspace/loose", { path: path.join(lone, "page.html") });
  assert.equal(loneOpened.status, 200, JSON.stringify(loneOpened.body));
  const looseId = loneOpened.body.id;
  const docId = loneOpened.body.doc.id;
  const frameOf = async (projectId, fileId) => {
    const hosted = await raw(`${origin}/~${projectId}/generated/${fileId}.html`);
    assert.equal(hosted.status, 200, hosted.body.slice(0, 300));
    return JSON.parse(/<script type="application\/json" id="gallery-web">([^<]*)<\/script>/.exec(hosted.body)[1]).src;
  };
  const looseSrc = await frameOf(looseId, docId);
  const looseAt = (relative, options) => raw(new URL(relative, looseSrc).href, options);
  assert.equal((await looseAt("page.html")).status, 200, "the file itself");
  assert.equal((await looseAt("assets/style.css")).status, 200, "what is under its assets/");
  for (const relative of ["other.html", "secret.css", "private/data.json"]) assert.equal((await looseAt(relative)).status, 404, `${relative}: none of the file's`);
  if (inner) assert.equal((await looseAt("assets/inner/data.json")).status, 404, "a junction in assets/ leading elsewhere in its folder: none of the file's");
  // assets/ itself a junction: to the page's own folder (assets -> .) or to another folder in it (assets -> private/). Nothing
  // under it granted, or every file beside the page would be read as assets/<name> (the review of 2026-12-12).
  for (const [name, target, asks] of [["self", "", ["assets/secret.css", "assets/private/data.json"]], ["sub", "private", ["assets/data.json"]]]) {
    const folder = path.join(temporary, `lone-${name}`);
    await write(path.join(folder, "page.html"), '<!doctype html><html><head><meta charset="utf-8"><title>单页</title></head><body><p>一页</p></body></html>\n');
    await write(path.join(folder, "secret.css"), "secret");
    await write(path.join(folder, "private", "data.json"), '{"secret":true}');
    if (!(await junction(path.join(folder, target), path.join(folder, "assets")))) continue;
    const answer = await post("/__gallery/workspace/loose", { path: path.join(folder, "page.html") });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const src = await frameOf(answer.body.id, answer.body.doc.id);
    assert.equal((await raw(new URL("page.html", src).href)).status, 200, `assets -> ${target || "."}: the file itself still`);
    for (const relative of asks) assert.equal((await raw(new URL(relative, src).href)).status, 404, `assets -> ${target || "."}: ${relative} none of the file's`);
  }

  // ---------- 7: every answer of the content source closes its handle ----------
  const clip = (options) => looseAt("assets/clip.mp4", options);
  const ranged = await clip({ headers: { Range: "bytes=0-9" } });
  assert.deepEqual([ranged.status, ranged.bytes.length], [206, 10], "a range");
  assert.ok(await allClosed("clip.mp4"), "a range's handle closed");
  const clipHead = await clip({ method: "HEAD" });
  assert.equal(clipHead.status, 200);
  assert.equal((await clip({ headers: { "If-None-Match": clipHead.headers.etag } })).status, 304);
  assert.ok(await allClosed("clip.mp4"), "a HEAD's and a 304's handles closed");
  await new Promise((resolve) => {
    const request = http.get(new URL("assets/clip.mp4", looseSrc), (response) => response.once("data", () => { request.destroy(); resolve(); }));
    request.on("error", () => {});
  });
  assert.ok(await allClosed("clip.mp4"), "a reader gone mid-way: its handle closed");
  assert.ok(handlesOf("clip.mp4").length >= 4, "each answer read the file by a handle of its own");

  // Its folder added: the folder's rules, its other files served.
  const folderAdded = await post("/__gallery/workspace/folder-add", { path: lone });
  assert.equal(folderAdded.status, 200, JSON.stringify(folderAdded.body));
  const folderSrc = await frameOf(folderAdded.body.id, docId);
  assert.equal((await raw(new URL("secret.css", folderSrc).href)).status, 200, "its folder added: the folder's rules");

  // ---------- 6: the settings say what of the folder's configuration counted for nothing ----------
  await write(path.join(site, ".gitignore"), Buffer.alloc(CONFIG_MOST + 10, 0x62));
  await write(path.join(site, ".obsidian", "app.json"), `{"pad":"${"y".repeat(CONFIG_MOST)}"}`);
  assert.equal((await post(`/~${added.id}/__gallery/folder/refresh`, {})).status, 200);
  const settings = JSON.parse((await raw(`${origin}/~${added.id}/__gallery/folder/settings`)).body);
  assert.deepEqual(settings.unread, [{ file: ".gitignore", problem: "large" }, { file: ".obsidian/app.json", problem: "large" }], JSON.stringify(settings));
} finally {
  await service.close();
  fsp.open = realOpen;
}

await fsp.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
console.log("Checked the server's guards of Astra's review of 2026-12-12: a file opened by itself granted itself and its assets/ alone, another Host refused at the entry with no runtime made, a notes GET without the token reading nothing, a query keeping nothing, Gallery's own files never opened by themselves, a folder's configuration read by its handle within 1 MB, the content source and the media route reading the file they checked from its handle and closing it, the streams and the reads of files by their methods, a body too large answered at once and read before the queue, server.json written whole and made whole again.");

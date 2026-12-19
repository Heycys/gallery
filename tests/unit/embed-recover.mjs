import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ChangeSet } from "@codemirror/state";
import { build } from "esbuild";
import { POST_MOST, createGalleryTransport, draftOver } from "../../src/editor/page/embed-text.mjs";
import { LINES_SAID, lineRuns } from "../../src/editor/page/text-view/saving.mjs";
import { statePaths } from "../../src/core/documents/state.mjs";
import { createEmbedDrafts } from "../../src/server/embed-drafts.mjs";
import { WRITER_GRACE, receiptState } from "../../src/server/embed-file.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { HOSTS_ROUTE, createHostRoutes } from "../../src/server/host-routes.mjs";
import { EMBED_SCRIPT, EMBED_STREAM_GONE } from "../../src/shared/embed.mjs";
import { EMBED_ACTIONS, PROBLEM_ACTIONS, REQUEST_TIMEOUT, wireCheck, wireEnvelope } from "../../src/shared/embed-wire.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// What became of the reader's words a panel sent (docs/folders.md "Editing in the embed", "A file in the embed"; the multi-host
// plan's 3.7 and H16):
//   - the wire: a page's dirty and closeReady say the batch out (`request`: its request's id and the edits it holds), checked as any
//     field; save-as the page's (the reader's words a file the browser saves), revoked's ways copy-mine, save-as, request-grant;
//   - an edit's answer as a host is told it (receiptState): written with its version, nothing, a conflict, refused with its reason;
//   - POST /__gallery/host/v2/receipt of a file grant's panel's edit: written (the book's, its version the file's), the same request
//     sent again written once and answered the same, one of none 404, another host's 404, a buffer's grant 404 (the host's own
//     records), a batch written before sent again after writing went to another panel answered by its receipt (never not-writer, never
//     written twice), the grant withdrawn since answered still; a server started again (no book): the DocumentService's receipt of the
//     file on disk, by a new grant of the same file;
//   - the page's stream a WebSocket (the review of H16: an event stream took one of the six connections a browser keeps to one
//     origin): of its own origin alone (another, none, another site 403), its writer and version said, a handover told, a panel none
//     has closed EMBED_STREAM_GONE, withdrawn so too, the routes' close closing it, a page gone with a FIN alone closing it too (its
//     writer let go past WRITER_GRACE);
//   - a draft found after the words changed (用我的草稿): draftOver puts the reader's changes of the draft's basis into the words now
//     (the review's 30 lines, ten changed since: all kept; a line both changed the reader's), a draft keeps its basis by its hash;
//   - a file panel's post not answered in its time: offline (sent again, the same id), never waited on for ever;
//   - the SDK (src/embed/client.ts, bundled as the release bundles it): confirm() of a buffer's batch by the saves it answered
//     (applied: clean; none: retry, dirty still), of a file's by the host's onReceipt; prepareClose of an unconfirmed close asks
//     first: written with nothing typed after it may close, typed after it may not, never taken the page asked once more (the same
//     batch sent again), a lookup's failure never said saved; confirm: false asks nothing.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "embed-recover-")));

// ---------- the wire ----------
{
  const head = { panel: "p".repeat(24), gen: 1 };
  const dirty = wireEnvelope("dirty", head, { dirty: true, editGen: 3, state: "unconfirmed", request: { id: "rq-1", editGen: 2 } });
  assert.equal(wireCheck(dirty, "page").ok, true, JSON.stringify(wireCheck(dirty, "page")));
  assert.equal(wireCheck(wireEnvelope("dirty", head, { dirty: true, editGen: 3, state: "unconfirmed" }), "page").ok, true, "request is optional");
  for (const request of [{ id: "", editGen: 1 }, { id: "a b", editGen: 1 }, { id: "x".repeat(65), editGen: 1 }, { id: "rq", editGen: -1 }, { id: "rq" }]) {
    assert.equal(wireCheck(wireEnvelope("dirty", head, { dirty: true, editGen: 3, state: "unconfirmed", request }), "page").ok, false, JSON.stringify(request));
  }
  const ready = wireEnvelope("closeReady", { ...head, re: "c1" }, { receipt: { outcome: "unstored", version: null, stored: false, reason: "", text: null, name: null }, state: "unconfirmed", place: null, canClose: false, request: { id: "rq-1", editGen: 2 } });
  assert.equal(wireCheck(ready, "page").ok, true, JSON.stringify(wireCheck(ready, "page")));
  assert.equal(EMBED_ACTIONS["save-as"], "page", "save-as the page's own: the reader's words a file the browser saves");
  assert.deepEqual(PROBLEM_ACTIONS.revoked, ["copy-mine", "save-as", "request-grant"]);
}

// ---------- an edit's answer as a host is told it ----------
assert.deepEqual(receiptState({ ok: true, wrote: true, version: { source: "h:0123456789abcdef" }, conflicts: [] }), { state: "written", version: "h:0123456789abcdef" });
assert.deepEqual(receiptState({ ok: true, wrote: false, conflicts: [] }), { state: "nothing" });
assert.deepEqual(receiptState({ ok: true, wrote: false, conflicts: [{ reason: "changed" }] }), { state: "conflict" });
assert.deepEqual(receiptState({ ok: false, reason: "request" }), { state: "refused", reason: "request" });
assert.deepEqual(receiptState({ ok: false, reason: "No Such <b>" }), { state: "refused", reason: "write" }, "a reason not of the wire's words: write");
assert.deepEqual(receiptState(null), { state: "refused", reason: "write" });

// ---------- POST /__gallery/host/v2/receipt ----------
const quiet = { warn() {}, info() {}, log() {} };
const data = path.join(root, "data");
const project = path.join(root, "project");
fs.mkdirSync(path.join(project, "docs"), { recursive: true });
const note = path.join(project, "docs", "note.md");
fs.writeFileSync(note, "# 周报\n\n第一段。\n");
const FOLDER = "fp-rrr555";
const runtime = createFolderRuntime({ id: FOLDER, root: project, state: path.join(root, "project-state"), data, watch: false, token: "r".repeat(32), logger: quiet });
await runtime.ready;
const realProject = fs.realpathSync.native(project);
const opener = {
  placeOf: (target) => {
    const relative = path.relative(realProject, target);
    return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? { folder: FOLDER, relative: relative.split(path.sep).join("/") } : null;
  },
  folder: async (id) => (id === FOLDER ? runtime : null),
  openLoose: async () => [404, { ok: false, reason: "missing" }],
};
const kit = path.join(root, "kit");
fs.mkdirSync(kit, { recursive: true });
for (const file of ["runtime.js", "state.js", "tokens.js", "ui.js", "math.js", "tables.js", "code.js", "sheets.js", "dialogs.js", "charts.js"]) fs.writeFileSync(path.join(kit, file), `/* ${file} */`);
fs.writeFileSync(path.join(kit, "report.css"), "body{}");
fs.writeFileSync(path.join(kit, EMBED_SCRIPT), "/* the page's script */");
const vendor = path.join(root, "vendor");
fs.mkdirSync(path.join(vendor, "katex", "fonts"), { recursive: true });
fs.writeFileSync(path.join(vendor, "katex", "katex.min.css"), ".katex{}");
const routesOf = () => createHostRoutes({ data, logger: quiet, embedOptions: { files: { kit, vendor } }, files: opener });
const ORIGIN = "http://127.0.0.1:9";
const request = (address, origin, { method = "GET", body = null } = {}) => new Promise((resolve, reject) => {
  const url = new URL(address);
  const text = body === null ? null : JSON.stringify(body);
  const asked = http.request({ host: url.hostname, port: url.port, path: url.pathname, method, headers: text === null ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), Origin: origin } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => {
      let json = null;
      try {
        json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {}
      resolve({ status: response.statusCode, json });
    });
  });
  asked.on("error", reject);
  asked.end(text ?? undefined);
});
const routes = routesOf();
const host = (await routes.call(HOSTS_ROUTE, { action: "add", name: "editor" })).body.host.id;
const other = (await routes.call(HOSTS_ROUTE, { action: "add", name: "another" })).body.host.id;
const call = (route, body, by = host, through = routes) => through.call(`/__gallery/host/v2/${route}`, body, { host: by });
const granted = await call("grant", { workspace: "w-1", doc: { provider: "file", path: note }, actions: ["view", "edit"], origin: ORIGIN });
assert.equal(granted.status, 201, JSON.stringify(granted.body));
const grant = granted.body.grant.id;
const fileId = granted.body.grant.doc.id;
const panel = (await call("panel", { grant, view: "source" })).body;
const post = (route, body) => request(`${panel.address}${route}`, panel.origin, { method: "POST", body });
const read = (await post("read", {})).json;
const at = read.text.indexOf("第一段。") + "第一段。".length;
const edit = { version: read.version, request: "rq-recover-1", base: read.sse, units: [{ start: at, end: at, text: "读者的字。" }] };
const wrote = await post("edit", edit);
assert.equal(wrote.json?.wrote, true, JSON.stringify(wrote.json));
const version = wrote.json.version.source;
{
  const asked = await call("receipt", { grant, requestId: "rq-recover-1" });
  assert.deepEqual([asked.status, asked.body.state, asked.body.version, asked.body.from, asked.body.requestId], [200, "written", version, "book", "rq-recover-1"], JSON.stringify(asked.body));
  // Sent again (its answer lost): written once, answered the same, the receipt the same.
  const again = await post("edit", edit);
  assert.equal(again.status, 200);
  assert.equal((fs.readFileSync(note, "utf8").match(/读者的字。/g) ?? []).length, 1, "the same request again: written once");
  assert.equal((await call("receipt", { grant, requestId: "rq-recover-1" })).body.state, "written");
  // None of it, another host's, a shape of none.
  assert.deepEqual([(await call("receipt", { grant, requestId: "rq-none" })).status, (await call("receipt", { grant, requestId: "rq-none" })).body.reason], [404, "missing"], "a request none took");
  assert.equal((await call("receipt", { grant, requestId: "rq-recover-1" }, other)).status, 404, "another host's: none of its");
  assert.equal((await call("receipt", { grant, requestId: "a b" })).status, 400);
  assert.equal((await call("receipt", { requestId: "rq-recover-1" })).status, 400);
  // A buffer's grant: its saves the host's own records.
  assert.equal((await call("buffer", { action: "put", id: "draft-1", path: "docs/draft.md", version: "v1", text: "# 草稿\n" })).status, 201);
  const ofBuffer = await call("grant", { workspace: "w-1", doc: { provider: "buffer", id: "draft-1" }, actions: ["view", "edit"], origin: ORIGIN });
  assert.equal(ofBuffer.status, 201, JSON.stringify(ofBuffer.body));
  const buffered = await call("receipt", { grant: ofBuffer.body.grant.id, requestId: "rq-recover-1" });
  assert.deepEqual([buffered.status, buffered.body.reason], [404, "missing"]);
  // Writing handed to another panel since: the first's batch written before, sent again (its answer lost), answered by its receipt,
  // never not-writer (its words were written) nor written twice; a new batch of the first's not-writer as ever.
  const second = (await call("panel", { grant, view: "source" })).body;
  const handed = await call("writer", { panel: second.panel });
  assert.equal(handed.status, 200, JSON.stringify(handed.body));
  const late = await post("edit", edit);
  assert.deepEqual([late.status, late.json?.ok, late.json?.wrote], [200, true, true], JSON.stringify(late.json));
  assert.equal((fs.readFileSync(note, "utf8").match(/读者的字。/g) ?? []).length, 1, "sent again after the handover: written once");
  const fresh = (await post("read", {})).json;
  const next = await post("edit", { version: fresh.version, request: "rq-recover-2", base: fresh.sse, units: [{ start: 0, end: 0, text: "x" }] });
  assert.deepEqual([next.status, next.json?.reason], [409, "not-writer"], "a new batch of the panel that writes no more");
  assert.equal(fs.readFileSync(note, "utf8").startsWith("x"), false);
  // Withdrawn since (a batch out as it was): answered still.
  assert.equal((await call("revoke", { grant })).status, 200);
  assert.equal((await post("read", {})).status, 404, "its panel answers nothing more");
  const after = await call("receipt", { grant, requestId: "rq-recover-1" });
  assert.deepEqual([after.status, after.body.state, after.body.version], [200, "written", version], "withdrawn: its edit answered still");
}
// A server started again (another routes' instance, no book): the DocumentService's receipt of the file on disk, by a new grant.
{
  const kept = path.join(statePaths(data, fileId).receipts, "rq-recover-1.json");
  for (const end = Date.now() + 5000; !fs.existsSync(kept) && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(fs.existsSync(kept), "the DocumentService kept its receipt on disk");
  const again = routesOf();
  const fresh = await call("grant", { workspace: "w-1", doc: { provider: "file", path: note }, actions: ["view", "edit"], origin: ORIGIN }, host, again);
  assert.equal(fresh.status, 201, JSON.stringify(fresh.body));
  assert.equal(fresh.body.grant.doc.id, fileId, "the same file id");
  const asked = await call("receipt", { grant: fresh.body.grant.id, requestId: "rq-recover-1" }, host, again);
  assert.deepEqual([asked.status, asked.body.state, asked.body.from], [200, "written", "disk"], JSON.stringify(asked.body));
  assert.equal((await call("receipt", { grant: fresh.body.grant.id, requestId: "rq-recover-none" }, host, again)).status, 404);
  // The old grant (gone with the server that made it): none known of it.
  assert.equal((await call("receipt", { grant, requestId: "rq-recover-1" }, host, again)).status, 404);
  await again.close?.();
}
// The page's stream as a WebSocket (H16's review: an event stream took one of the six connections a browser keeps to the page's
// origin, a host's sixth file panel's the last): of the page's own origin alone, its writer and versions a text frame each, a
// handover told on it, a panel Gallery has not closed with EMBED_STREAM_GONE, the routes' close closing it.
{
  const socketOf = (address, origin, headers = {}) => new Promise((resolve, reject) => {
    const url = new URL(address);
    const asked = http.request({ host: url.hostname, port: url.port, path: url.pathname, headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": randomBytes(16).toString("base64"), ...(origin ? { Origin: origin } : {}), ...headers } });
    asked.on("upgrade", (response, socket, head) => {
      const lines = [];
      let closed = null;
      let taken = head;
      const take = () => {
        while (taken.length >= 2) {
          const op = taken[0] & 15;
          let length = taken[1] & 127;
          let at = 2;
          if (length === 126) {
            if (taken.length < 4) return;
            length = taken.readUInt16BE(2);
            at = 4;
          }
          if (taken.length < at + length) return;
          const payload = taken.subarray(at, at + length);
          taken = taken.subarray(at + length);
          if (op === 1) lines.push(payload.toString("utf8"));
          if (op === 8) closed = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        }
      };
      take();
      socket.on("data", (chunk) => {
        taken = Buffer.concat([taken, chunk]);
        take();
      });
      let ended = false;
      socket.on("close", () => { ended = true; });
      resolve({ status: response.statusCode, lines, get closed() { return closed; }, get ended() { return ended; }, socket });
    });
    asked.on("response", (response) => {
      response.resume();
      resolve({ status: response.statusCode, lines: [], closed: null, ended: true });
    });
    asked.on("error", reject);
    asked.end();
  });
  const until = async (ready, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (ready()) return true;
    return Boolean(ready());
  };
  const ofStream = await call("grant", { workspace: "w-2", doc: { provider: "file", path: note }, actions: ["view", "edit"], origin: ORIGIN });
  assert.equal(ofStream.status, 201, JSON.stringify(ofStream.body));
  const first = (await call("panel", { grant: ofStream.body.grant.id, view: "source" })).body;
  const events = `${first.address}events`;
  assert.equal((await socketOf(events, ORIGIN)).status, 403, "a WebSocket of another origin: refused");
  assert.equal((await socketOf(events, null)).status, 403, "one that names no origin: refused");
  assert.equal((await socketOf(events, first.origin, { "Sec-Fetch-Site": "cross-site" })).status, 403, "one of another site: refused");
  const open = await socketOf(events, first.origin, { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "websocket", "Sec-Fetch-Dest": "websocket" });
  assert.equal(open.status, 101, "the page's own: its stream");
  const now = (await request(`${first.address}read`, first.origin, { method: "POST", body: {} })).json?.sse ?? null;
  assert.ok(await until(() => open.lines.includes("writer 1") && open.lines.includes(`changed ${now}`)), `its writer and its version said: ${open.lines.join(" | ")}`);
  // Writing handed to another panel: told on it (writer 0).
  const second = (await call("panel", { grant: ofStream.body.grant.id, view: "source" })).body;
  assert.equal((await call("writer", { panel: second.panel })).status, 200);
  assert.ok(await until(() => open.lines.includes("writer 0")), `the handover told: ${open.lines.join(" | ")}`);
  // The writer's page gone with no close said, a TCP FIN alone (its process killed on macOS or Linux; the second review of H16):
  // its stream closed on Gallery's side too, so that past WRITER_GRACE the other panel whose page is open writes again (an event
  // stream's was; a server's socket of Node's HTTP server keeps its side open past the other's end).
  const writing = await socketOf(`${second.address}events`, first.origin);
  assert.ok(writing.status === 101 && (await until(() => writing.lines.includes("writer 1"))), `the new writer's stream: ${writing.lines.join(" | ")}`);
  writing.socket.end();
  assert.ok(await until(() => writing.ended, 3000), "a FIN alone: the stream closed on Gallery's side too");
  assert.ok(await until(() => open.lines.lastIndexOf("writer 1") > open.lines.lastIndexOf("writer 0"), WRITER_GRACE + 3000), `past WRITER_GRACE the open panel writes again: ${open.lines.join(" | ")}`);
  // A panel Gallery has not: closed with EMBED_STREAM_GONE, never a stream.
  const none = await socketOf(`${first.address.replace(/\/e\/[^/]+\//, "/e/nosuchcapability0000000/")}events`, first.origin);
  assert.ok(none.status === 101 && (await until(() => none.closed !== null)), "a panel Gallery has not: closed");
  assert.equal(none.closed, EMBED_STREAM_GONE);
  // Withdrawn: the panel answers nothing more; its stream asked again closed so too. The routes' close ends the first's.
  assert.equal((await call("revoke", { grant: ofStream.body.grant.id })).status, 200);
  const after = await socketOf(events, first.origin);
  assert.ok(after.status === 101 && (await until(() => after.closed !== null)) && after.closed === EMBED_STREAM_GONE, "withdrawn: its stream asked again closed as gone");
  routes.files.close();
  assert.ok(await until(() => open.closed !== null || open.ended), "the routes closed: the stream closed");
}
await routes.close?.();
await runtime.close?.();

// ---------- a draft found after the words changed (用我的草稿) ----------
// The review of H16: the card showed six places at most and said nothing of more, and 用我的草稿 put the draft's whole text in, so
// that every change made since was taken back, those never shown too. Now the draft keeps the words it was typed over (its basis)
// and the reader's changes of them alone go into the words now (draftOver), what was changed since elsewhere kept.
{
  const base = Array.from({ length: 30 }, (_, index) => `line ${index + 1}: original words`).join("\n") + "\n";
  const draft = base.replace("line 15: original words", "line 15: original words + THE READER'S SENTENCE");
  const now = base.split("\n").map((line, index) => ((index + 1) % 3 === 2 ? `${line} [agent fixed]` : line)).join("\n");
  assert.ok((lineRuns(now, draft) ?? []).length > LINES_SAID, "the review's case: more places differ than the card shows");
  const merged = draftOver({ basis: base, draft, now, ChangeSet });
  assert.equal((merged.text.match(/\[agent fixed\]/g) ?? []).length, 10, "every change made since kept (none taken back unshown)");
  assert.ok(merged.text.includes("THE READER'S SENTENCE"), "the reader's sentence in");
  assert.equal(merged.both, 0);
  assert.equal(lineRuns(now, merged.text)?.length, 1, "what 用我的草稿 changes: the reader's one line alone");
  assert.equal(merged.text, now.replace("line 15: original words", "line 15: original words + THE READER'S SENTENCE"));
  // A line both changed: the reader's there (said: both), everything else of the words now kept.
  const both = draftOver({ basis: base, draft: base.replace("line 14: original words", "line 14: THE READER'S"), now, ChangeSet });
  assert.deepEqual([both.both, (both.text.match(/\[agent fixed\]/g) ?? []).length, both.text.split("\n")[13]], [1, 9, "line 14: THE READER'S"]);
  // Lines both put at one place, lines put after a last line with no break, a line the reader took away the other changed.
  assert.equal(draftOver({ basis: "x\ny\n", draft: "x\ny\nmine\n", now: "x\ny\ntheirs\n", ChangeSet }).text, "x\ny\ntheirs\nmine\n");
  assert.equal(draftOver({ basis: "a\nb\nc", draft: "a\nb\nc and more", now: "a\nB\nc\nd", ChangeSet }).text, "a\nB\nc and more\nd");
  assert.deepEqual(draftOver({ basis: "x\ny\n", draft: "x\n", now: "x\nY\n", ChangeSet }), { text: "x\n", both: 1 });
  assert.deepEqual(draftOver({ basis: "same\n", draft: "mine\n", now: "same\n", ChangeSet }), { text: "mine\n", both: 0 }, "nothing changed since: the draft itself");

  // The draft keeps its basis where its SHA-256 is the draft's base (within the bound), else none (the whole draft, as before).
  const drafts = createEmbedDrafts({ data: path.join(root, "drafts-data"), logger: quiet });
  const sha = (text) => createHash("sha256").update(text).digest("hex");
  assert.equal((await drafts.put("k", "local", { base: sha(base), version: "v1", text: draft, editGen: 1, basis: base })).ok, true);
  assert.equal((await drafts.get("k", "local")).draft.basis, base, "its basis kept");
  assert.equal((await drafts.put("k", "local", { base: sha(base), version: "v1", text: draft, editGen: 1, basis: now })).ok, true);
  assert.equal("basis" in (await drafts.get("k", "local")).draft, false, "a basis not of its base: none kept");
  const small = createEmbedDrafts({ data: path.join(root, "drafts-small"), logger: quiet, most: 64 });
  assert.equal((await small.put("k", "local", { base: sha(base), version: "v1", text: "short", editGen: 1, basis: base })).ok, true);
  assert.equal("basis" in (await small.get("k", "local")).draft, false, "a basis past the bound: none kept, the draft still");
}

// ---------- a file panel's request not answered ----------
// (The review of H16: a host's sixth file panel left none of the browser's connections; a post waited for ever, unconfirmed.)
{
  const sent = [];
  const transport = createGalleryTransport({ base: "http://127.0.0.1:1/e/c/", fetcher: (address, options) => (sent.push([address, Boolean(options.signal)]), new Promise(() => {})), wait: 60 });
  await transport.know("text");
  const started = Date.now();
  const answer = await transport.send({ version: { source: "h:0" }, request: "rq-wait", base: "0".repeat(16), units: [] });
  assert.deepEqual(answer, { ok: false, reason: "offline" }, "not answered in its time: offline (the saver sends it again, the same id)");
  assert.ok(Date.now() - started < 2000, "never waited on for ever");
  assert.deepEqual((await transport.read()).reason, "offline");
  assert.deepEqual(sent.map(([, signal]) => signal), [true, true], "each request abortable");
  assert.ok(POST_MOST >= 10_000, "its time a long one (a 2 MB file's write)");
}

// ---------- the SDK: what became of a batch ----------
const bundled = await build({ entryPoints: [path.join(projectRoot, "src", "embed", "client.ts")], bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", target: "es2022" });
const sdkFile = path.join(root, "client.mjs");
fs.writeFileSync(sdkFile, bundled.outputFiles[0].text);
const { connectPanel } = await import(pathToFileURL(sdkFile).href);
const EMBED = "http://127.0.0.1:45001";
const PANEL = "p".repeat(24);
const flush = async (times = 6) => {
  for (let step = 0; step < times; step++) await new Promise((resolve) => setImmediate(resolve));
};
function makeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    schedule(run, ms) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    cancel: (id) => timers.delete(id),
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
        await flush();
      }
      now = until;
      await flush();
    },
  };
}
function makeWindow() {
  const listeners = new Set();
  return { addEventListener: (type, fn) => type === "message" && listeners.add(fn), removeEventListener: (type, fn) => listeners.delete(fn), dispatch: (event) => [...listeners].forEach((fn) => fn(event)) };
}
function makeFrame(win) {
  const loads = new Set();
  const inbox = [];
  const contentWindow = { postMessage: (message) => inbox.push(JSON.parse(JSON.stringify(message))) };
  const frame = {
    contentWindow, src: "", gen: 0, inbox,
    addEventListener: (type, fn) => type === "load" && loads.add(fn),
    removeEventListener: (type, fn) => loads.delete(fn),
    load() {
      frame.gen += 1;
      for (const fn of [...loads]) fn();
    },
    last: (type) => [...inbox].reverse().find((each) => each.type === type) ?? null,
    all: (type) => inbox.filter((each) => each.type === type),
    say(type, head = {}, fields = {}) {
      const message = wireEnvelope(type, { panel: PANEL, gen: frame.gen, ...head }, fields);
      const checked = wireCheck(message, "page");
      assert.ok(checked.ok, `the test's ${type}: ${checked.why} ${checked.at ?? ""}`);
      win.dispatch({ data: message, origin: EMBED, source: contentWindow });
    },
  };
  return frame;
}
const ACTIONS = { view: true, source: true, locate: true, quote: true, annotate: { no: "host-owned", words: "x", actions: [] }, edit: true, export: { no: "not-in-embed", words: "x", actions: [] } };
const READY = { session: "s".repeat(32), view: "source", views: ["rendered", "source"], actions: ACTIONS, limits: [], doc: { provider: "buffer", path: "docs/a.md", format: "markdown", version: "v1" }, lines: 3, keys: [] };
const UNSTORED = { outcome: "unstored", version: null, stored: false, reason: "", text: null, name: null };
async function opened(options = {}) {
  const win = makeWindow();
  const clock = makeClock();
  const frame = makeFrame(win);
  const made = connectPanel({ frame, panel: PANEL, origin: EMBED, window: win, clock, onSave: () => ({ state: "applied", version: "v2" }), onRead: () => ({ text: "", version: "v1" }), ...options });
  frame.load();
  const opening = made.open({ mode: "edit" });
  const hello = frame.last("hello");
  frame.say("hello", { re: hello.id }, { features: hello.features });
  await flush();
  frame.say("ready", { re: frame.last("open").id }, { ...READY, mode: "edit" });
  assert.equal((await opening).state, "ready");
  return { clock, frame, panel: made };
}
const PLAN = { kind: "units", base: "b".repeat(64), edits: [{ start: 0, end: 0, text: "x" }] };
// A buffer's: by the saves it answered.
{
  const { frame, panel } = await opened();
  assert.deepEqual(await panel.confirm(), { request: null, lookup: null, retry: false, clean: false }, "no batch out: nothing asked");
  frame.say("save", { id: "s1" }, { editGen: 1, plan: PLAN, version: "v1" });
  await flush();
  assert.equal(frame.last("receipt").state, "applied");
  // Its receipt lost on the way (the page's time out): unconfirmed, the batch said.
  frame.say("dirty", {}, { dirty: true, editGen: 1, state: "unconfirmed", request: { id: "s1", editGen: 1 } });
  assert.deepEqual(panel.state.request, { id: "s1", editGen: 1 });
  const done = await panel.confirm();
  assert.deepEqual([done.lookup.state, done.retry, done.clean, panel.state.dirty, panel.state.saveState], ["applied", false, true, false, "applied"], JSON.stringify(done));
  // One never taken: sent again, the panel dirty still.
  frame.say("dirty", {}, { dirty: true, editGen: 2, state: "unconfirmed", request: { id: "s2", editGen: 2 } });
  const none = await panel.confirm();
  assert.deepEqual([none.lookup.state, none.retry, none.clean, panel.state.dirty], ["none", true, false, true]);
  // Taken, but typed after it: not clean.
  frame.say("save", { id: "s3" }, { editGen: 3, plan: PLAN, version: "v2" });
  await flush();
  frame.say("dirty", {}, { dirty: true, editGen: 4, state: "unconfirmed", request: { id: "s3", editGen: 3 } });
  const typed = await panel.confirm();
  assert.deepEqual([typed.lookup.state, typed.clean, panel.state.dirty], ["applied", false, true], "typed after the batch: dirty still");
  panel.dispose();
}
// A file's: by the host's onReceipt; prepareClose asks first.
{
  const looked = [];
  let answer = { state: "written", version: "h:1" };
  const { clock, frame, panel } = await opened({ onReceipt: (ask) => (looked.push(ask), answer) });
  frame.say("dirty", {}, { dirty: true, editGen: 2, state: "unconfirmed", request: { id: "f1", editGen: 2 } });
  const closing = panel.prepareClose("close");
  frame.say("closeReady", { re: frame.last("prepareClose").id }, { receipt: UNSTORED, state: "unconfirmed", place: null, canClose: false, request: { id: "f1", editGen: 2 } });
  const closed = await closing;
  assert.deepEqual([closed.canClose, closed.state, closed.confirmed?.state, looked.at(-1)], [true, "written", "written", { id: "f1", editGen: 2 }], JSON.stringify(closed));
  assert.equal(panel.state.dirty, false, "written: clean");
  // Never taken: the page asked once more (it sends the batch again, the same id), its answer the close's.
  answer = { state: "none" };
  frame.say("dirty", {}, { dirty: true, editGen: 3, state: "unconfirmed", request: { id: "f2", editGen: 3 } });
  const asks = frame.all("prepareClose").length;
  const second = panel.prepareClose("close");
  frame.say("closeReady", { re: frame.last("prepareClose").id }, { receipt: UNSTORED, state: "unconfirmed", place: null, canClose: false, request: { id: "f2", editGen: 3 } });
  await flush();
  assert.equal(frame.all("prepareClose").length, asks + 2, "asked once more");
  frame.say("closeReady", { re: frame.last("prepareClose").id }, { receipt: { outcome: "written", version: "h:2", stored: true, reason: "", text: null, name: null }, state: "written", place: null, canClose: true });
  const retried = await second;
  assert.deepEqual([retried.canClose, retried.state, retried.confirmed?.state], [true, "written", "none"]);
  // Pending (being written): never said saved, not asked again.
  answer = { state: "pending" };
  frame.say("dirty", {}, { dirty: true, editGen: 4, state: "unconfirmed", request: { id: "f3", editGen: 4 } });
  const pendingAsks = frame.all("prepareClose").length;
  const third = panel.prepareClose("close");
  frame.say("closeReady", { re: frame.last("prepareClose").id }, { receipt: UNSTORED, state: "unconfirmed", place: null, canClose: false, request: { id: "f3", editGen: 4 } });
  const waiting = await third;
  assert.deepEqual([waiting.canClose, waiting.state, waiting.confirmed?.state, frame.all("prepareClose").length], [false, "unconfirmed", "pending", pendingAsks + 1]);
  assert.equal(panel.state.dirty, true);
  // A lookup that throws: none known, never said saved (the page asked once more).
  const failing = await opened({ onReceipt: () => { throw new Error("offline"); } });
  failing.frame.say("dirty", {}, { dirty: true, editGen: 1, state: "unconfirmed", request: { id: "g1", editGen: 1 } });
  const failed = await failing.panel.confirm();
  assert.deepEqual([failed.lookup.state, failed.clean, failing.panel.state.dirty], ["none", false, true]);
  // confirm: false: nothing asked.
  const before = looked.length;
  const plainClose = panel.prepareClose("close", { confirm: false });
  frame.say("closeReady", { re: frame.last("prepareClose").id }, { receipt: UNSTORED, state: "unconfirmed", place: null, canClose: false, request: { id: "f3", editGen: 4 } });
  const unasked = await plainClose;
  assert.deepEqual([unasked.canClose, unasked.confirmed, looked.length], [false, undefined, before]);
  // Its time out: unconfirmed, nothing looked up (no batch said).
  const timed = panel.prepareClose("close");
  await clock.advance(REQUEST_TIMEOUT);
  assert.equal((await timed).canClose, false);
  panel.dispose();
  failing.panel.dispose();
}

console.log("Checked what became of the reader's words a panel sent: the wire's request of dirty and closeReady (its id and edits, checked), save-as the page's, revoked's ways; an edit's answer as a host is told it; v2/receipt of a file grant's edit written (the book's, its version), sent again written once, none 404, another host's 404, a buffer's 404, withdrawn answered still, a server started again the DocumentService's on disk by a new grant; the page's stream a WebSocket of its own origin alone (its writer, versions, a handover, a FIN alone closing it and its writer let go, 4404 for a panel none has); draftOver keeping every change made since, a draft's basis kept by its hash; a post not answered offline in its time; the SDK's confirm of a buffer's batch by the saves it answered (applied clean, none retry, typed after not clean), of a file's by onReceipt, prepareClose asking first (written may close, none asked once more, pending never saved, a failing lookup never saved, confirm false asks nothing).");

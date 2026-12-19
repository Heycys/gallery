import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { askRecord } from "../shared/server-record.mjs";

// The embed's Node side for a host's process (docs/folders.md "The SDK"; the multi-host plan's 3.9): finding the Gallery server
// of this computer's user, starting one when none runs, and the hosts' requests of v2 asked of it (src/server/host-routes.mjs),
// so a host's main process hands Gallery its documents and makes the panels its windows show (embed/client.mjs speaks with them).
// The npm package carries it built as embed/host.mjs (the release build: src/cli/release-build.mjs); it needs Node alone.
//   findGallery({ data, timeout })  the server the data folder's server.json names, answering as it (its token and process, GET
//                                   /__gallery/workspace/info) and speaking the embed's second protocol (GET /__gallery/about's
//                                   host.protocols has 2) → { ok: true, url, port, pid, version, protocols } or { ok: false, reason:
//                                   "none" (no server), "busy" (one that gave no answer in time), "unknown" (the request not let
//                                   out), "old" (a Gallery whose panels do not speak 2: its version) }
//   startGallery({ launcher, env, timeout })  a server started where none runs (gallery open --json --no-browser, which starts it
//                                   in the background, its keeper keeping it, and answers once it does): { ok: true, url, port, pid,
//                                   started, version, protocols }; its failure as it said it ({ ok: false, reason, message }, word for
//                                   word), or one of findGallery's
//   createHostClient({ url, key })  the requests of v2 by key `key` (a registered host's own; the management key's for hosts()): each
//                                   answers its JSON with its HTTP `status` beside it; a request that reached no answer
//                                   { ok: false, reason: "disconnected", status: 0, detail (its code: ECONNRESET, ECONNREFUSED,
//                                   ETIMEDOUT…), retry (whether asking it again is safe: AGAIN below) }; each on a connection of
//                                   its own (`agent` below)
//   client.copyToBuffer({ … })      编辑副本 (a snapshot panel's action copy): the snapshot's words a buffer of the host's, of its
//                                   pictures (resourcesFrom), granted and shown in a panel: { ok, buffer, grant, panel, address, … }
//                                   (its grant as Gallery gave it) or { ok: false, step, … } (the step that refused, its answer)
//   client.applyToFile({ … })       应用到工作区 (action apply): a file of the host's granted (view, commit) and bound to the snapshot
//                                   panel (v2/apply): { ok, grant (its id), address (the panel's page of the card: embed/client's showApply
//                                   loads it), path, format } or { ok: false, step, … }; nothing is written until the reader confirms
//   managementKey({ data })         the management key of the data folder (<data>/host.key; null where none is made yet), which
//                                   registers a host: hosts({ action: "add", name }) answers its own key, once
// The host never stops the shared server: other hosts, the reader's workbench and the Agent's commands use it too.

/** The embed's protocol a host's SDK speaks (src/shared/embed-wire.mjs WIRE_VERSION). */
export const HOST_PROTOCOL = 2;
/** How long a request of the server is waited for, and a start. */
export const ASK_TIMEOUT = 10_000;
export const START_TIMEOUT = 60_000;
const V2 = ["snapshot", "grant", "panel", "revoke", "dispose", "receipt", "supports", "hosts", "buffer", "apply"];
const KEY = /^[0-9a-f]{64}$/;
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// One connection a request: a connection an answer came on is never asked on again (`keepSocketAlive` false: closed by this side
// once its answer is read). A host's process that asked on a kept one (Node's keep-alive agent) right after an answer, while the
// server's thread stood still for seconds (a large document read or made), was reset (ECONNRESET, status 0): the server's
// keep-alive timer ran out while its thread was busy, and as the thread came back it ran its timers before it read, so it closed
// the connection with the request unread in it (tests/unit/embed-host.mjs makes it happen). A shorter idle time on this side would
// not help: Node's agent lets an idle one go a second before the server's `Keep-Alive: timeout=…` already, and this one was asked
// within milliseconds. A new connection has no keep-alive timer before its first request, so the server reads whatever it carries,
// a grant or a panel (each makes something new: never asked twice by itself) as much as a read; and a retry of the requests that
// may be asked twice would have left those two out. Each request still says keep-alive (the agent's `keepAlive`): a server that
// refuses a large bundle before reading it (a wrong key) reads the rest away and answers, where one told to close would close on
// the bytes unread, which on Windows resets the connection before its answer is read. A connection on the loopback a request costs
// nothing beside the request's own work (a panel's opening asks three or four).
class OneEach extends http.Agent {
  keepSocketAlive() {
    return false;
  }
}
const agent = new OneEach({ keepAlive: true });

// Whether a request asked a second time does what it did the first time, so that one whose connection failed before any answer
// (status 0: done or not, none can tell) may be asked again: the second answering the same, or `missing` of what the first took
// away. By its name, and of `buffer` and `hosts` by its action:
//   snapshot  a bundle's id is of its content: the same again `added: false`
//   revoke, dispose, hosts remove and revoke  what the first took away the second finds gone (404 missing of one named)
//   receipt, supports, buffer list, hosts list and grants  they read
//   buffer put and update  one version is one put: the same again `changed: false`; drop as revoke
//   apply     the snapshot panel's target set again to the same grant
//   grant, panel, hosts add  never: each makes one of its own (asked twice, two, the first one's id never heard)
const AGAIN = { snapshot: true, grant: false, panel: false, revoke: true, dispose: true, receipt: true, supports: true, apply: true };
const AGAIN_OF = { buffer: new Set(["put", "update", "drop", "list"]), hosts: new Set(["list", "grants", "remove", "revoke"]) };
const again = (name, body) => (Object.hasOwn(AGAIN_OF, name) ? AGAIN_OF[name].has(body.action) : AGAIN[name] === true);

// GET or POST `pathname` of 127.0.0.1:`port` (no Origin: a process's, as a host's requests must be): { status, json } or { status: 0, code }.
function request(port, pathname, { method = "GET", body = null, key = null, timeout = ASK_TIMEOUT } = {}) {
  return new Promise((resolve) => {
    const text = body === null ? null : JSON.stringify(body);
    const headers = { Accept: "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(text === null ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) }) };
    const asked = http.request({ host: "127.0.0.1", port, path: pathname, method, headers, timeout, agent }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        let json = null;
        try {
          json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {}
        resolve({ status: response.statusCode ?? 0, json });
      });
      response.on("error", (error) => resolve({ status: 0, code: error.code ?? "error" }));
    });
    asked.on("timeout", () => asked.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    asked.on("error", (error) => resolve({ status: 0, code: error.code ?? "error" }));
    asked.end(text ?? undefined);
  });
}

/** The Gallery server of data folder `data` (above). */
export async function findGallery({ data = dataDirectory(), timeout = 3000 } = {}) {
  let found;
  try {
    found = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8"));
  } catch {
    return { ok: false, reason: "none" };
  }
  if (!plain(found) || !Number.isInteger(found.port) || !Number.isInteger(found.pid) || typeof found.token !== "string") return { ok: false, reason: "none" };
  const { answer } = await askRecord(found, timeout);
  if (answer === "busy" || answer === "unknown") return { ok: false, reason: answer };
  if (answer !== "yes") return { ok: false, reason: "none" };
  const about = await request(found.port, "/__gallery/about", { timeout });
  if (about.status === 0) return { ok: false, reason: about.code === "ETIMEDOUT" ? "busy" : "none" };
  const protocols = Array.isArray(about.json?.host?.protocols) ? about.json.host.protocols.filter(Number.isInteger) : [];
  const version = typeof about.json?.version === "string" ? about.json.version : null;
  if (!protocols.includes(HOST_PROTOCOL)) return { ok: false, reason: "old", version };
  return { ok: true, url: `http://127.0.0.1:${found.port}`, port: found.port, pid: found.pid, version, protocols };
}

// The gallery command of the package this file is of: its launcher beside it (the package's bin/gallery.mjs; a checkout's src/cli/bin.mjs).
function launcherHere() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const file of [path.join(here, "..", "bin", "gallery.mjs"), path.join(here, "..", "cli", "bin.mjs")]) if (existsSync(file)) return file;
  return null;
}

/**
 * A Gallery server running for the data folder `env` names (above): the one there, else one started by `launcher` ({ command,
 * args }: gallery's own, to which `open --json --no-browser` is added; this package's by default, run by this Node). `env` the
 * command's (this process's by default: GALLERY_DATA_DIR and the other roots it names are the server's).
 */
export async function startGallery({ launcher, env = process.env, timeout = START_TIMEOUT } = {}) {
  const data = dataDirectory({ env });
  const there = await findGallery({ data });
  if (there.ok) return { ...there, started: false };
  if (there.reason === "old" || there.reason === "busy") return there; // (never a second server beside one that runs)
  const file = launcher ? null : launcherHere();
  if (!launcher && !file) return { ok: false, reason: "missing", message: "no gallery command beside the SDK" };
  const command = launcher?.command ?? process.execPath;
  const args = [...(launcher?.args ?? [file]), "open", "--json", "--no-browser"];
  const said = await new Promise((resolve) => {
    let out = "";
    let done = false;
    const child = spawn(command, args, { env: { ...env, GALLERY_NO_BROWSER: "1" }, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      child.kill();
      resolve({ ok: false, reason: "timeout", message: `gallery open gave no answer in ${Math.round(timeout / 1000)} s` });
    }, timeout);
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("error", (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: false, reason: "launch", message: error.code ?? "error" });
    });
    child.on("close", () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const line = out.trim().split(/\r?\n/).pop() ?? "";
      try {
        const json = JSON.parse(line);
        resolve(plain(json) ? json : { ok: false, reason: "answer", message: "gallery open answered no JSON" });
      } catch {
        resolve({ ok: false, reason: "answer", message: "gallery open answered no JSON" });
      }
    });
  });
  if (!said.ok) return said; // its reason and message as it said them
  const found = await findGallery({ data });
  return found.ok ? { ...found, started: Boolean(said.started) } : found;
}

/** The management key of data folder `data`, or null where none is made yet (the server makes it at the first host's request). */
export async function managementKey({ data = dataDirectory() } = {}) {
  const kept = (await fs.readFile(path.join(data, "host.key"), "utf8").catch(() => "")).trim();
  return KEY.test(kept) ? kept : null;
}

// Bytes as a request carries them: base64.
const base64Of = (value) => (value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64") : value);

/** The requests of v2 of the server at `url` (http://127.0.0.1:<port>) by key `key` (above). */
export function createHostClient({ url, key, timeout = ASK_TIMEOUT } = {}) {
  const at = (() => {
    try {
      return new URL(url);
    } catch {
      return null;
    }
  })();
  if (!at || at.protocol !== "http:" || at.hostname !== "127.0.0.1" || !at.port || at.pathname !== "/" || at.search || at.hash) throw new TypeError("createHostClient: url, http://127.0.0.1:<port> (findGallery's)");
  if (typeof key !== "string" || !KEY.test(key)) throw new TypeError("createHostClient: key, a host's key (64 of 0-9a-f)");
  const port = Number(at.port);
  const ask = async (name, body) => {
    if (!plain(body)) throw new TypeError(`${name}: a request, an object`);
    const answer = await request(port, `/__gallery/host/v2/${name}`, { method: "POST", body, key, timeout: name === "snapshot" ? Math.max(timeout, 60_000) : timeout });
    if (answer.status === 0) return { ok: false, reason: "disconnected", detail: answer.code, status: 0, retry: again(name, body) };
    return { ...(plain(answer.json) ? answer.json : { ok: false, reason: "answer" }), status: answer.status };
  };
  const client = Object.fromEntries(V2.map((name) => [name, (body) => ask(name, body)]));
  return Object.freeze({
    ...client,
    /** A bundle (src/core/snapshots.mjs checkSnapshot's), its bytes Uint8Arrays (or base64). */
    snapshot(bundle) {
      if (!plain(bundle)) throw new TypeError("snapshot: a bundle");
      const resources = Array.isArray(bundle.resources) ? bundle.resources.map((each) => (plain(each) ? { ...each, bytes: base64Of(each.bytes) } : each)) : bundle.resources;
      return ask("snapshot", { ...bundle, source: base64Of(bundle.source), ...(resources === undefined ? {} : { resources }) });
    },
    /** A buffer put, updated, dropped or listed (src/server/host-routes.mjs v2/buffer), its own files' bytes Uint8Arrays (or base64). */
    buffer(body) {
      if (!plain(body)) throw new TypeError("buffer: a request, an object");
      const resources = Array.isArray(body.resources) ? body.resources.map((each) => (plain(each) ? { ...each, bytes: base64Of(each.bytes) } : each)) : body.resources;
      return ask("buffer", { ...body, ...(resources === undefined ? {} : { resources }) });
    },
    dispose: (panel) => ask("dispose", { panel }),
    /**
     * 编辑副本 (above): snapshot `snapshot`'s words `text` (the host's: it handed them in) put as its buffer `id` (`path`, `format`,
     * `version` its own words for it; its pictures the snapshot's), granted to `origin` in workspace `workspace` (`actions`: view,
     * quote, edit by default) and shown in a panel (`view`, `lang`). Each step's answer as it came: the first that refused, with
     * `step` ("buffer", "grant", "panel").
     */
    async copyToBuffer({ snapshot, id, path: where, text, format = "markdown", version, workspace, origin, actions = ["view", "quote", "edit"], view = "source", lang } = {}) {
      const put = await ask("buffer", { action: "put", id, path: where, format, version, text, ...(snapshot ? { resourcesFrom: snapshot } : {}) });
      if (!put.ok) return { ...put, step: "buffer" };
      const granted = await ask("grant", { workspace, doc: { provider: "buffer", id: put.buffer }, actions, origin });
      if (!granted.ok) return { ...granted, step: "grant" };
      const made = await ask("panel", { grant: granted.grant.id, view, ...(lang ? { lang } : {}) });
      if (!made.ok) return { ...made, step: "panel" };
      return { ...made, ok: true, buffer: put.buffer, version: put.version, grant: granted.grant };
    },
    /**
     * 应用到工作区 (above): the file at `path` (absolute; of `root`, a folder of Gallery's, where given) granted to `origin` in
     * workspace `workspace` (view and commit: the card shows its words, the confirm writes it) and bound to snapshot panel `panel`.
     * Its grant's id `grant` where the host holds one already (else one asked). Each step's answer as it came: the first that refused, with
     * `step` ("grant", "apply").
     */
    async applyToFile({ panel, path: where, root, workspace, origin, grant } = {}) {
      let id = grant;
      if (!id) {
        const granted = await ask("grant", { workspace, doc: { provider: "file", path: where, ...(root ? { root } : {}) }, actions: ["view", "commit"], origin });
        if (!granted.ok) return { ...granted, step: "grant" };
        id = granted.grant.id;
      }
      const bound = await ask("apply", { panel, grant: id });
      if (!bound.ok) return { ...bound, step: "apply", grant: id };
      return { ...bound, grant: id };
    },
    url: at.origin,
  });
}

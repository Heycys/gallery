import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SNAPSHOT_LIMITS, isSha256 } from "../core/snapshots.mjs";
import { EMBED_VIEWS, PANEL_ID, embedPlace, hostOrigin } from "../shared/embed.mjs";
import { fileLanguage } from "../shared/file-language.mjs";
import { supportsAnswer, supportsProblem } from "../shared/host-capabilities.mjs";
import { sendJson } from "../shared/http.mjs";
import { BUFFER_LIMITS, createBufferStore } from "./buffer-store.mjs";
import { bufferContent } from "./embed-content.mjs";
import { createApplyRoutes } from "./embed-apply.mjs";
import { createEmbedDrafts } from "./embed-drafts.mjs";
import { createFileRoutes, fileContent, fileDocAsked, resolveFile } from "./embed-file.mjs";
import { createEmbedSource } from "./embed-source.mjs";
import { GRANT_ID, checkGrant, createHostGrants, errorCode, grantDoc, isWorkspace, redactLine } from "./host-grants.mjs";
import { LOCAL_HOST, createHostRegistry, isHostId } from "./host-registry.mjs";
import { UPLOAD_LIMITS, UPLOAD_ROUTE, UPLOAD_STATUS, createHostUploads, uploadPart } from "./host-upload.mjs";
import { createSnapshotStore } from "./snapshot-store.mjs";

// A host's requests (docs/embed.md "Hosts, keys and requests"): a program of this computer that keeps
// versions of documents and shows one in a window of its own hands Gallery each version as a bundle (the snapshot store:
// ./snapshot-store.mjs), withdraws what it no longer grants, and makes and disposes the panels that show one (the embed source:
// ./embed-source.mjs, an origin of its own). Routes of the main server, each a POST of JSON; first the four of v1:
//   POST /__gallery/host/snapshot   a bundle (src/core/snapshots.mjs checkSnapshot's, its bytes in base64) -> { ok, snapshot,
//                                   added, path, resources }
//   POST /__gallery/host/revoke     { snapshot, path? } (a file of it, or all of it) or { object } (every file of that content)
//                                   -> { ok, snapshots, paths, objects, panels (the panels to load again) }
//   POST /__gallery/host/panel      { snapshot, origin (the host page's, which alone may frame it), view?, place?, lang? } ->
//                                   { ok, panel, address, origin (the embed source's), addresses }
//   POST /__gallery/host/dispose    { panel } -> { ok }
// Who asks them has the management key: <data>/host.key, 32 random bytes in hex, made the first time any route is asked
// (hostKey), readable by this computer's user alone, apart from the token of Gallery's pages (a page of Gallery's holds the
// token and never this key). It stands for the built-in host (./host-registry.mjs LOCAL_HOST), and registers the others.
//
// Then v2's, for a host with a key of its own (./host-registry.mjs), which says who asks. Every answer is of that host's alone: a
// snapshot, a grant or a panel of another's is answered as one that is not there (404 "missing").
//   POST /__gallery/host/v2/snapshot  a bundle, as v1's, held by the host that hands it in -> v1's answer
//   POST /__gallery/host/v2/grant     { workspace, doc: { provider, id }, actions, origin, life? } (./host-grants.mjs checkGrant) ->
//                                     { ok, grant }; a file's: doc { provider: "file", path, root? } (absolute paths: ./embed-file.mjs
//                                     resolveFile, the file Gallery opens by its own rules), its grant's doc { provider: "file", id }
//                                     (its file id)
//   POST /__gallery/host/v2/panel     { grant, view?, place?, lang? } -> v1's answer and `grant`
//   POST /__gallery/host/v2/revoke    grants: { grant }, { workspace }, { doc }, { workspace, doc } or { all: true } -> { ok, grants,
//                                     closed (their panels, which answer nothing more) }; or what it holds of snapshots, as v1's:
//                                     { snapshot, path? } or { object } -> { ok, snapshots, paths, objects, panels (to load again) }
//   POST /__gallery/host/v2/dispose   { panel } -> { ok }: the panel alone (its grant stays)
//   POST /__gallery/host/v2/receipt   { grant, requestId } -> what became of an edit a file grant's panel sent (H16; ./embed-file.mjs
//                                     receipt): { ok, grant, requestId, state: "pending" | "written" | "nothing" | "conflict" |
//                                     "refused", version?, reason?, from: "book" | "disk" } (a grant ended since, revoked: its edits
//                                     answered still); 404 "missing" of a request none knows (never taken: sending it again writes
//                                     it once, the DocumentService answering one it took from its receipt), and of a buffer's or a
//                                     snapshot's grant (a buffer's saves are the host's own records)
//   POST /__gallery/host/v2/writer    { panel } -> { ok, panel, writer, was }: writing of the file the panel shows handed to that panel
//                                     (./embed-file.mjs: of one host, workspace and file id, its writer alone edits; the others 409)
//   POST /__gallery/host/v2/apply     { panel, grant } -> { ok, panel, address, path, format }: a file grant of the host's that gives
//                                     commit bound to its snapshot panel, the address of the panel's page of 应用到工作区's card
//                                     (./embed-apply.mjs: the snapshot's words written to the file once the reader confirms there)
//   POST /__gallery/host/v2/supports  { name, size, grant? (one of its grants' ids), provider?, format?, version?, runtime?, width?,
//                                     height?, encoding?, lang? } -> what a panel can do with that file (src/shared/host-capabilities.mjs
//                                     supportsAnswer: { ok, name, size, kind, format, label, answers: { <provider>: … } }) as the grant
//                                     lets it; 400 { reason: "shape", problem } of a request of another shape
//   POST /__gallery/host/v2/buffer    a host's words kept in memory (./buffer-store.mjs; docs/folders.md "The buffers"): { action:
//                                     "put", id, path, format?, version, text, sha256?, dialect?, resources? (its own files, each
//                                     `bytes` in base64) | resourcesFrom? (a snapshot of the host's) } (new or again) or { action:
//                                     "update", … } (the same of one held, else 404 missing or 410 evicted, nothing put) -> { ok,
//                                     buffer, version, sha256, size, path, format, added, changed, evicted (the host's let go for its
//                                     bounds), panels (the host's panels of it: their pages to be told `changed`) }; { action:
//                                     "drop", buffer } -> { ok, buffer, panels (to be loaded again: missing from now on) }; { action:
//                                     "list" } -> { ok, buffers: [{ id, path, format, version, sha256, size }], usage }
//   POST /__gallery/host/v2/upload    a bundle too large for one request, handed in a part at a time (./host-upload.mjs): its plan
//                                     (the bundle, each `bytes` a `size`) -> { ok, upload, missing, bytes, expires }; then
//                                     PUT .../upload/<upload>/<sha256> each object missing, its bytes as they are (application/
//                                     octet-stream), POST .../upload/<upload>/commit (JSON) -> v2 snapshot's answer, DELETE
//                                     .../upload/<upload> to let it go
//   POST /__gallery/host/v2/hosts     the management key's alone, and the one route of v2 it opens: { action: "list" }, { action:
//                                     "add", name } (its key in the answer, once), { action: "remove", host }, { action: "grants",
//                                     host? }, { action: "revoke", host, … } (a host's grants, as its own revoke)
// Every request is refused before anything of it is read when it carries an Origin (a page's request: a host's process sends
// none), a Sec-Fetch-Site but "none" (a browser's), comes from another address than this computer's, or has no key of the route's
// (Authorization: Bearer <key>). How a real host is handed the key is the host's side's (it reads the file). A host removed while
// its request was coming in is refused as one never registered.
// The log has a request's route and what went wrong by its code (./host-grants.mjs errorCode): no key, address, or word of a document.

/** The management key's file under the data folder. */
export const HOST_KEY_FILE = "host.key";
/** The routes of v1, by their path. */
export const HOST_ROUTES = Object.freeze(["/__gallery/host/snapshot", "/__gallery/host/revoke", "/__gallery/host/panel", "/__gallery/host/dispose"]);
/** The routes of v2 a host asks by its own key. */
export const HOST_ROUTES_V2 = Object.freeze(["snapshot", "grant", "panel", "revoke", "dispose", "receipt", "supports", "upload", "buffer", "writer", "apply"].map((name) => `/__gallery/host/v2/${name}`));
/** The route of the management key's: the hosts. */
export const HOSTS_ROUTE = "/__gallery/host/v2/hosts";
const KEY = /^[0-9a-f]{64}$/;
/**
 * A bundle's request at most (its bytes in base64, and room for the rest); a buffer's (its words as JSON writes them, twice their
 * bytes at most, and its own files in base64); every other request's.
 */
export const HOST_BODY_MOST = {
  snapshot: Math.ceil(((SNAPSHOT_LIMITS.total + SNAPSHOT_LIMITS.source) * 4) / 3) + 1024 * 1024,
  buffer: BUFFER_LIMITS.source * 2 + Math.ceil((BUFFER_LIMITS.files * 4) / 3) + 1024 * 1024,
  other: 64 * 1024,
};
const STATUS = { shape: 400, conflict: 409, digest: 422, "too-large": 413, unsupported: 415, missing: 404, revoked: 410, evicted: 410, registry: 500 };
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * The management key of data folder `data`: the one its file holds, else a new one written there first (owner alone may read it).
 * Two requests at once make one key.
 */
export async function hostKey(data) {
  const file = path.join(data, HOST_KEY_FILE);
  const read = async () => (await fs.readFile(file, "utf8").catch(() => "")).trim();
  const kept = await read();
  if (KEY.test(kept)) return kept;
  const made = randomBytes(32).toString("hex");
  await fs.mkdir(data, { recursive: true });
  try {
    await fs.writeFile(file, `${made}\n`, { flag: kept ? "w" : "wx", mode: 0o600 });
    return made;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const other = await read();
    if (KEY.test(other)) return other;
    throw error;
  }
}

// Strict base64 (what a bundle's bytes are written in): the standard alphabet, padded to a length of four, at most two `=` at its
// end and nothing else; its bytes, or null. One character class and its length, never a group repeated: an expression that
// repeats one overflows V8's stack on a long string (from about 4 MB in the server: a phone's photo refused as an error).
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const bytesOf = (value) => (typeof value === "string" && value.length % 4 === 0 && BASE64.test(value) ? new Uint8Array(Buffer.from(value, "base64")) : null);
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const refusal = (response, status, reason, detail = "") => sendJson(response, status, { ok: false, reason, ...(detail ? { detail } : {}) });

// The body of `request`, at most `most` bytes: { text } or { too: true } (more than that: what is left is read away, unkept).
function bodyOf(request, most) {
  const said = Number(request.headers["content-length"]);
  if (Number.isFinite(said) && said > most) {
    request.resume();
    return Promise.resolve({ too: true });
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    request.on("data", (chunk) => {
      if (over) return;
      size += chunk.length;
      if (size > most) {
        over = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(over ? { too: true } : { text: Buffer.concat(chunks).toString("utf8") }));
    request.on("error", reject);
  });
}

/**
 * The hosts' routes of data folder `data`: { handle(request, response, url) (one of HOST_ROUTES, HOST_ROUTES_V2, an upload's part
 * under UPLOAD_ROUTE or HOSTS_ROUTE: the caller checks the path's start), store, buffers, registry, grants, uploads, embed (the
 * embed source, made as the first panel is), close() }.
 * `embedOptions`, `grantOptions`, `storeOptions`, `uploadOptions`, `bufferOptions`: the embed source's, the grants', the store's,
 * the uploads' and the buffers' (the tests'). `files`: how a file a host grants is opened (./embed-file.mjs resolveFile's opener,
 * and `unsaved(fileId)`: whether Gallery's own pages have edits of it not saved yet); none, a file's grant is unsupported.
 */
export function createHostRoutes({ data, logger = console, embedOptions = {}, grantOptions = {}, storeOptions = {}, uploadOptions = {}, bufferOptions = {}, files = null }) {
  const registry = createHostRegistry({ data });
  const store = createSnapshotStore({ data, registered: registry.ids, ...storeOptions });
  const buffers = createBufferStore({ snapshots: store, ...bufferOptions });
  const grants = createHostGrants(grantOptions);
  const uploads = createHostUploads({ store, ...uploadOptions });
  let embed = null;
  // A file's panels' own requests and writers (./embed-file.mjs), and what each file grant opened (its grant's id -> its scope).
  const fileRoutes = createFileRoutes({ logger, unsaved: (fileId) => Boolean(files?.unsaved?.(fileId)), data });
  const fileScopes = new Map();
  // 应用到工作区 (./embed-apply.mjs): a snapshot panel's target, a file grant of the host's (its scope the one above).
  const applyRoutes = createApplyRoutes({ logger, grantOf: (host, id) => (grants.use(host, id) ? grants.get(host, id) : null), scopeOf: (id) => fileScopes.get(id) ?? null });
  // (Its panels' recovery drafts in the data folder: ./embed-drafts.mjs.)
  const embedSource = () => (embed ??= createEmbedSource({ store, logger, granted: (host, grant) => grants.use(host, grant), drafts: createEmbedDrafts({ data, logger }), fileRoutes, applyRoutes, ...embedOptions }));

  // Who asks, by the key a request carries: { host } for what `by` lets in ("management": the management key, the built-in host;
  // "host": a registered host's own), or { status, reason }.
  async function asker(request, by) {
    const given = /^Bearer ([0-9a-f]{64})$/.exec(String(request.headers.authorization ?? "").trim())?.[1] ?? "";
    const registered = by === "host" ? await registry.hostOf(given) : null;
    if (registered) return { host: registered.id };
    const key = await hostKey(data);
    const management = given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));
    if (by === "management") return management ? { host: LOCAL_HOST } : { status: 401, reason: "key" };
    return management ? { status: 403, reason: "management" } : { status: 401, reason: "key" };
  }

  // Who asks `request`, once nothing of where it comes from refuses it: { host }, or null (answered).
  async function admitted(request, response, by) {
    if (!LOOPBACK.has(request.socket?.remoteAddress ?? "")) return refusal(response, 403, "address");
    if (request.headers.origin !== undefined) return refusal(response, 403, "origin");
    const site = request.headers["sec-fetch-site"];
    if (site !== undefined && site !== "none") return refusal(response, 403, "site");
    const who = await asker(request, by);
    if (!who.host) return refusal(response, who.status, who.reason);
    return who;
  }

  // What `request` asks, once nothing above refuses it: { body, host (who asks) }, or null (answered).
  async function taken(request, response, { most, by }) {
    if (request.method !== "POST") return refusal(response, 405, "method");
    const who = await admitted(request, response, by);
    if (!who) return null;
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(String(request.headers["content-type"] ?? "").trim())) return refusal(response, 415, "type");
    const body = await bodyOf(request, most);
    if (body.too) return refusal(response, 413, "too-large");
    let value;
    try {
      value = JSON.parse(body.text);
    } catch {
      return refusal(response, 400, "json");
    }
    if (!plain(value)) return refusal(response, 400, "shape", "a JSON object");
    // (A bundle takes a while to come in: a host removed meanwhile is none.)
    if (who.host !== LOCAL_HOST && !(await registry.has(who.host))) return refusal(response, 401, "key");
    return { body: value, host: who.host };
  }

  // POST snapshot: the bundle, its bytes decoded, kept and held by the host that asks.
  async function snapshot(response, body, host) {
    const source = bytesOf(body.source);
    if (!source) return refusal(response, 400, "shape", "source: its bytes in base64");
    const resources = body.resources ?? [];
    if (!Array.isArray(resources)) return refusal(response, 400, "shape", "resources");
    const files = [];
    for (const [at, each] of resources.entries()) {
      const bytes = plain(each) ? bytesOf(each.bytes) : null;
      if (!bytes) return refusal(response, 400, "shape", `resources[${at}].bytes: its bytes in base64`);
      files.push({ path: each.path, sha256: each.sha256, bytes });
    }
    const put = await store.put({ artifact: body.artifact, path: body.path, format: body.format ?? "markdown", source, resources: files, dialect: body.dialect ?? null }, { host });
    if (!put.ok) return refusal(response, STATUS[put.reason] ?? 400, put.reason, put.detail);
    return sendJson(response, put.added ? 201 : 200, { ok: true, snapshot: put.id, added: put.added, path: put.manifest.path, resources: Object.keys(put.manifest.resources).sort() });
  }

  // POST revoke (v1), and v2's of what a host holds of snapshots: a file of one, all of it, or every file of one content withdrawn.
  async function revoke(response, body, host) {
    const { snapshot: id = null, path: relative = null, object = null } = body;
    if (object !== null ? !isSha256(object) || id !== null : !isSha256(id) || (relative !== null && typeof relative !== "string")) return refusal(response, 400, "shape", "{ snapshot, path? } or { object }");
    const done = await store.revoke(object !== null ? { object } : { id, path: relative }, { host });
    if (!done.ok) return refusal(response, STATUS[done.reason] ?? 404, done.reason);
    const panels = embed ? embed.revoked(done, { host }) : [];
    return sendJson(response, 200, { ok: true, snapshots: done.snapshots, paths: done.paths, objects: done.objects, panels });
  }

  // How a panel is first shown, as a request says it: { view, place, language }, or the field that is of no such shape.
  function shownAs(body) {
    if (body.view !== undefined && !EMBED_VIEWS.includes(body.view)) return { wrong: "view" };
    const place = body.place === undefined || body.place === null ? null : embedPlace(body.place);
    if (body.place !== undefined && body.place !== null && !place) return { wrong: "place" };
    if (body.lang !== undefined && body.lang !== "zh" && body.lang !== "en") return { wrong: "lang" };
    return { view: body.view ?? "rendered", place, language: body.lang ?? null };
  }

  // POST panel (v1): a panel of a snapshot the built-in host holds, framed by the origin it names alone.
  async function panel(response, body, host) {
    if (!isSha256(body.snapshot)) return refusal(response, 400, "shape", "snapshot");
    const origin = hostOrigin(body.origin);
    if (!origin) return refusal(response, 400, "origin", "scheme://host[:port], nothing after it");
    const { wrong, ...shown } = shownAs(body);
    if (wrong) return refusal(response, 400, "shape", wrong);
    if (!(await store.manifest(body.snapshot, { host }))) return refusal(response, 404, "missing");
    const made = await embedSource().open({ snapshot: body.snapshot, origin, ...shown, host });
    return sendJson(response, 201, { ok: true, ...made });
  }

  // POST dispose: a panel of the host that asks answers nothing more.
  function dispose(response, body, host) {
    if (typeof body.panel !== "string" || !PANEL_ID.test(body.panel)) return refusal(response, 400, "shape", "panel: a panel's id");
    if (!embed?.dispose(body.panel, { host })) return refusal(response, 404, "missing");
    return sendJson(response, 200, { ok: true });
  }

  // ---------- v2: a host by its own key ----------

  // Why host `host` can make no panel of document `doc` (a grant's), or null: what its source says of it to that host.
  async function unavailable(doc, host) {
    if (doc.provider === "buffer") {
      const state = buffers.state(host, doc.id);
      return state === "held" ? null : state;
    }
    if (doc.provider === "file") return files ? null : "unsupported";
    if (doc.provider !== "snapshot") return "unsupported";
    const state = isSha256(doc.id) ? await store.state(doc.id, { host }) : "missing";
    return state === "held" ? null : state;
  }
  // What a panel of document `doc` (a grant's) of host `host` shows it from: a snapshot by its id (the embed source makes its
  // source), a buffer's source of its own.
  const shownFrom = (doc, host) => (doc.provider === "buffer" ? { content: bufferContent({ buffers, id: doc.id, host }) } : { snapshot: doc.id });

  // POST v2/grant: what one of the host's windows may do with one document.
  async function grant(response, body, host) {
    if (body.doc?.provider === "file") return fileGrant(response, body, host);
    const asked = checkGrant(body);
    if (!asked.ok) return refusal(response, 400, asked.reason, asked.detail);
    const why = await unavailable(asked.wanted.doc, host);
    if (why) return refusal(response, STATUS[why], why, why === "unsupported" ? `no panel of a ${asked.wanted.doc.provider} yet` : "");
    const made = grants.issue(host, asked.wanted);
    if (!made) return refusal(response, 401, "key");
    return sendJson(response, 201, { ok: true, grant: made });
  }

  // POST v2/grant of a file (./embed-file.mjs): the path the host names opened by Gallery's own rules, its grant of its file id.
  async function fileGrant(response, body, host) {
    if (!files) return refusal(response, STATUS.unsupported, "unsupported", "no panel of a file here");
    const asked = fileDocAsked(body.doc);
    if (asked.wrong) return refusal(response, 400, "shape", asked.wrong);
    // (Its shape checked before the file is looked for: a grant asked wrongly opens nothing.)
    const shaped = checkGrant({ ...body, doc: { provider: "file", id: "file" } });
    if (!shaped.ok) return refusal(response, 400, shaped.reason, shaped.detail);
    const found = await resolveFile(asked, files);
    if (!found.ok) return refusal(response, found.status, found.reason, found.detail);
    const checked = checkGrant({ ...body, doc: { provider: "file", id: found.scope.fileId } });
    if (!checked.ok) return refusal(response, 400, checked.reason, checked.detail);
    const made = grants.issue(host, checked.wanted);
    if (!made) return refusal(response, 401, "key");
    const live = new Set(grants.list().map((each) => each.id)); // (the scopes of grants that ended meanwhile let go)
    for (const id of [...fileScopes.keys()]) if (!live.has(id)) fileScopes.delete(id);
    fileScopes.set(made.id, found.scope);
    return sendJson(response, 201, { ok: true, grant: made, file: { format: found.scope.format } });
  }
  // A file grant's panel's source: its scope's file, or null for a grant whose scope is gone.
  const fileShown = (held) => {
    const scope = fileScopes.get(held.id);
    return scope && scope.fileId === held.doc.id ? { content: fileContent(scope) } : null;
  };

  // POST v2/panel: a panel of one of the host's grants: its document, framed by its origin alone, as long as it holds.
  async function grantedPanel(response, body, host) {
    if (typeof body.grant !== "string" || !GRANT_ID.test(body.grant)) return refusal(response, 400, "shape", "grant: a grant's id");
    const { wrong, ...shown } = shownAs(body);
    if (wrong) return refusal(response, 400, "shape", wrong);
    const held = grants.get(host, body.grant);
    if (!held) return refusal(response, 404, "missing");
    if (!held.actions.includes("view")) return refusal(response, 403, "grant", "the grant does not let it be viewed");
    const why = await unavailable(held.doc, host);
    if (why) return refusal(response, STATUS[why], why);
    const from = held.doc.provider === "file" ? fileShown(held) : shownFrom(held.doc, host);
    if (!from) return refusal(response, 404, "missing");
    const made = await embedSource().open({ ...from, origin: held.origin, ...shown, host, grant: held.id, actions: held.actions, workspace: held.workspace });
    if (!made) return refusal(response, 404, "missing");
    if (held.doc.provider === "file") fileRoutes.opened(made.panel);
    return sendJson(response, 201, { ok: true, grant: held.id, ...made });
  }

  // The grants a revoke names (`body`: { grant }, { workspace }, { doc }, both, or { all: true }), or null for none of those. One
  // of them has to be said: an empty request is never every grant.
  function grantsNamed(body) {
    const has = (key) => Object.hasOwn(body, key);
    if (has("all")) return body.all === true && !["grant", "workspace", "doc"].some(has) ? { all: true } : null;
    if (has("grant")) return typeof body.grant === "string" && GRANT_ID.test(body.grant) && !["workspace", "doc"].some(has) ? { grant: body.grant } : null;
    if (!has("workspace") && !has("doc")) return null;
    const doc = has("doc") ? grantDoc(body.doc) : null;
    if ((has("workspace") && !isWorkspace(body.workspace)) || (has("doc") && !doc)) return null;
    return { ...(has("workspace") ? { workspace: body.workspace } : {}), ...(doc ? { doc } : {}) };
  }
  // Those of host `host`'s grants withdrawn, their panels closed.
  function revokeGrants(response, body, host) {
    const named = grantsNamed(body);
    if (!named) return refusal(response, 400, "shape", "{ grant }, { workspace }, { doc }, { workspace, doc } or { all: true }");
    const ids = grants.revoke(host, named);
    for (const id of ids) fileScopes.delete(id);
    if (named.grant && !ids.length) return refusal(response, 404, "missing");
    return sendJson(response, 200, { ok: true, grants: ids, closed: embed ? embed.closeGrants(ids) : [] });
  }

  // POST v2/revoke: the host's grants, or what it holds of snapshots: never both in one request.
  function revokeOwn(response, body, host) {
    const ofSnapshots = ["snapshot", "path", "object"].some((key) => Object.hasOwn(body, key));
    if (!ofSnapshots) return revokeGrants(response, body, host);
    if (["grant", "workspace", "doc", "all"].some((key) => Object.hasOwn(body, key))) return refusal(response, 400, "shape", "grants, or snapshots");
    return revoke(response, body, host);
  }

  // POST v2/receipt: what became of an edit a panel of one of the host's file grants sent (by its request's id: ./embed-file.mjs
  // receipt), the grant live (its file's edits, the book's or the DocumentService's on disk) or ended (the edits it took); a
  // buffer's saves the host's own records. Asking is no use of the grant (its idle time does not move).
  async function receipt(response, body, host) {
    if (typeof body.grant !== "string" || !GRANT_ID.test(body.grant) || typeof body.requestId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(body.requestId)) return refusal(response, 400, "shape", "{ grant, requestId }");
    const held = grants.get(host, body.grant);
    // (A live grant not of a file (no scope of one): a snapshot's has no saves, a buffer's are the host's own records.)
    const scope = held ? fileScopes.get(held.id) ?? null : null;
    if (held && !scope) return refusal(response, 404, "missing", "no such request (a buffer's saves are the host's own records)");
    const found = await fileRoutes.receipt({ host, grant: body.grant, requestId: body.requestId, fileId: scope ? scope.fileId : null });
    if (!found) return refusal(response, 404, "missing", "no such request");
    return sendJson(response, 200, { ok: true, grant: body.grant, requestId: body.requestId, ...found });
  }

  // POST v2/supports: what a panel can do with a file of a name and a size (src/shared/host-capabilities.mjs, the one table the
  // embed's ready and the command line answer from too), as the host's grant it names lets it: that grant's actions and its
  // document (whose provider is the one asked of when none is said), one of another host's answered as none. Asking is no use of
  // the grant (its idle time does not move). The words in the request's language, else the one Gallery writes files in (the
  // server knows no reader's). 400 { reason: "shape", problem } of a request of another shape, before any grant is looked at.
  function supports(response, body, host) {
    const shape = (problem) => sendJson(response, STATUS.shape, { ok: false, reason: "shape", problem });
    if (body.grant !== undefined && (typeof body.grant !== "string" || !GRANT_ID.test(body.grant))) return shape("grant: a grant's id");
    const asked = { ...body, grant: undefined, lang: body.lang === undefined ? fileLanguage() : body.lang };
    const problem = supportsProblem(asked);
    if (problem) return shape(problem);
    const held = body.grant === undefined ? null : grants.get(host, body.grant);
    if (body.grant !== undefined && !held) return refusal(response, 404, "missing");
    const answer = supportsAnswer({ ...asked, grant: held ? { actions: [...held.actions], doc: { ...held.doc } } : undefined });
    return answer.ok ? sendJson(response, 200, answer) : shape(answer.problem);
  }

  // POST v2/writer: writing of the file a panel of the host's shows handed to that panel (./embed-file.mjs handOver).
  function writer(response, body, host) {
    if (typeof body.panel !== "string" || !PANEL_ID.test(body.panel)) return refusal(response, 400, "shape", "panel: a panel's id");
    const done = embed ? fileRoutes.handOver(host, body.panel) : { ok: false, status: 404, reason: "missing" };
    if (!done.ok) return refusal(response, done.status, done.reason, done.detail);
    return sendJson(response, 200, done);
  }

  // POST v2/apply: a file grant of the host's bound to its snapshot panel as the target of 应用到工作区 (./embed-apply.mjs bind).
  async function apply(response, body, host) {
    if (typeof body.panel !== "string" || !PANEL_ID.test(body.panel) || typeof body.grant !== "string" || !GRANT_ID.test(body.grant)) return refusal(response, 400, "shape", "{ panel, grant }");
    const done = embed ? await applyRoutes.bind(host, body) : { ok: false, status: 404, reason: "missing" };
    if (!done.ok) return refusal(response, done.status, done.reason, done.detail);
    return sendJson(response, 200, done);
  }

  // ---------- v2: a host's buffers (./buffer-store.mjs) ----------

  // The ids of host `host`'s panels of its buffer `id`.
  const panelsOfBuffer = (host, id) => (embed ? embed.panelsOf(host, { doc: { provider: "buffer", id } }) : []);
  const BUFFER = {
    // A buffer put (new or again), its own files' bytes decoded first; "update" of one held alone.
    async put(response, body, host, { update = false } = {}) {
      const { action, resources, ...asked } = body;
      let files;
      if (Array.isArray(resources)) {
        files = [];
        for (const [at, each] of resources.entries()) {
          const bytes = plain(each) ? bytesOf(each.bytes) : null;
          if (!bytes) return refusal(response, 400, "shape", `resources[${at}].bytes: its bytes in base64`);
          files.push({ path: each.path, ...(each.sha256 === undefined ? {} : { sha256: each.sha256 }), bytes });
        }
      } else files = resources;
      if (update) {
        const state = typeof asked.id === "string" ? buffers.state(host, asked.id) : "missing";
        if (state !== "held") return refusal(response, STATUS[state], state, "update: a buffer the host holds");
      }
      const put = await buffers.put(host, { ...asked, ...(files === undefined ? {} : { resources: files }) });
      if (!put.ok) return refusal(response, STATUS[put.reason] ?? 400, put.reason, put.detail);
      const { ok, ...said } = put;
      return sendJson(response, put.added ? 201 : 200, { ok: true, ...said, panels: panelsOfBuffer(host, put.buffer) });
    },
    update: (response, body, host) => BUFFER.put(response, body, host, { update: true }),
    // A buffer let go: its panels' pages, loaded again, say missing.
    drop(response, body, host) {
      if (typeof body.buffer !== "string" || !body.buffer) return refusal(response, 400, "shape", "buffer: a buffer's id");
      if (!buffers.drop(host, body.buffer)) return refusal(response, STATUS[buffers.state(host, body.buffer)], buffers.state(host, body.buffer));
      return sendJson(response, 200, { ok: true, buffer: body.buffer, panels: panelsOfBuffer(host, body.buffer) });
    },
    list: (response, body, host) => sendJson(response, 200, { ok: true, buffers: buffers.list(host), usage: buffers.usage(host) }),
  };
  // POST v2/buffer: one of BUFFER, by its `action`.
  const buffer = (response, body, host) => (typeof body.action === "string" && Object.hasOwn(BUFFER, body.action) ? BUFFER[body.action](response, body, host) : refusal(response, 400, "shape", `action: ${Object.keys(BUFFER).join(", ")}`));

  // ---------- v2: an upload, a part at a time (./host-upload.mjs) ----------

  // An upload's answer: `ok` with `status`, a refusal by its reason (UPLOAD_STATUS) with what it says beside.
  const uploaded = (response, answer, status = 200) => {
    if (answer.ok) return sendJson(response, status, answer);
    const { unread, ...said } = answer;
    return sendJson(response, UPLOAD_STATUS[said.reason] ?? 400, said);
  };
  // POST v2/upload: an upload's plan.
  async function beginUpload(response, body, host) {
    return uploaded(response, await uploads.begin(host, body), 201);
  }
  // The requests of an upload's parts (`part`: ./host-upload.mjs uploadPart's): its commit (a POST of JSON, as every other), an
  // object's bytes (a PUT of them as they are) and its letting go (a DELETE). A body not read to its end is read away after its
  // answer, kept nowhere.
  async function uploadRequest(request, response, { upload, object, commit }) {
    if (commit) {
      const checked = await taken(request, response, { most: other, by: "host" });
      if (!checked?.body) return;
      const done = await uploads.commit(checked.host, upload);
      if (!done.ok) return uploaded(response, done);
      return sendJson(response, done.added ? 201 : 200, { ok: true, snapshot: done.id, added: done.added, path: done.manifest.path, resources: Object.keys(done.manifest.resources).sort() });
    }
    try {
      if (request.method !== (object ? "PUT" : "DELETE")) return refusal(response, 405, "method");
      const who = await admitted(request, response, "host");
      if (!who) return;
      if (!object) return uploaded(response, await uploads.cancel(who.host, upload));
      if (!/^application\/octet-stream$/i.test(String(request.headers["content-type"] ?? "").trim())) return refusal(response, 415, "type");
      const length = request.headers["content-length"];
      const said = length === undefined ? null : Number(length);
      return uploaded(response, await uploads.receive(who.host, upload, object, request, { said: Number.isSafeInteger(said) ? said : null }));
    } finally {
      request.resume();
    }
  }

  // ---------- v2: the hosts, by the management key ----------

  const HOSTS = {
    async list(response) {
      const counted = async (host) => ({ ...host, snapshots: (await store.claimed(host.id)).length, buffers: buffers.usage(host.id).buffers, grants: grants.list(host.id).length, panels: embed ? embed.panelsOf(host.id).length : 0 });
      const all = [{ id: LOCAL_HOST, name: LOCAL_HOST, added: null }, ...(await registry.list())];
      return sendJson(response, 200, { ok: true, hosts: await Promise.all(all.map(counted)) });
    },
    async add(response, body) {
      const made = await registry.add(body.name);
      if (!made.ok) return refusal(response, STATUS[made.reason], made.reason, made.detail);
      return sendJson(response, 201, made);
    },
    async remove(response, body) {
      if (!isHostId(body.host) || body.host === LOCAL_HOST) return refusal(response, 400, "shape", "host: a registered host's id");
      const gone = await registry.remove(body.host);
      if (!gone.ok) return refusal(response, STATUS[gone.reason], gone.reason, gone.detail);
      const ids = grants.forget(body.host);
      for (const id of ids) fileScopes.delete(id);
      await uploads.forget(body.host);
      const closed = embed ? embed.closeHost(body.host) : [];
      return sendJson(response, 200, { ok: true, host: gone.host, grants: ids, closed, snapshots: await store.forget(body.host), buffers: buffers.forget(body.host) });
    },
    grants(response, body) {
      if (body.host !== undefined && !isHostId(body.host)) return refusal(response, 400, "shape", "host: a host's id");
      return sendJson(response, 200, { ok: true, grants: grants.list(body.host ?? null).map((each) => ({ ...each, panels: embed ? embed.panelsOf(each.host, { grant: each.id }).length : 0 })) });
    },
    async revoke(response, body) {
      if (!isHostId(body.host) || !(await registry.has(body.host))) return refusal(response, isHostId(body.host) ? 404 : 400, isHostId(body.host) ? "missing" : "shape", "host: a registered host's id");
      return revokeGrants(response, body, body.host);
    },
  };
  // POST v2/hosts: one of HOSTS, by its `action`.
  const hosts = (response, body) => (typeof body.action === "string" && Object.hasOwn(HOSTS, body.action) ? HOSTS[body.action](response, body) : refusal(response, 400, "shape", `action: ${Object.keys(HOSTS).join(", ")}`));

  const { snapshot: whole, buffer: words, other } = HOST_BODY_MOST;
  const plan = UPLOAD_LIMITS.plan;
  // What answers each path: [what it is called in the log, who may ask, the bytes of a request at most, what does it].
  const ROUTES = new Map([
    ["/__gallery/host/snapshot", ["snapshot", "management", whole, snapshot]],
    ["/__gallery/host/revoke", ["revoke", "management", other, revoke]],
    ["/__gallery/host/panel", ["panel", "management", other, panel]],
    ["/__gallery/host/dispose", ["dispose", "management", other, dispose]],
    ["/__gallery/host/v2/snapshot", ["v2/snapshot", "host", whole, snapshot]],
    ["/__gallery/host/v2/grant", ["v2/grant", "host", other, grant]],
    ["/__gallery/host/v2/panel", ["v2/panel", "host", other, grantedPanel]],
    ["/__gallery/host/v2/revoke", ["v2/revoke", "host", other, revokeOwn]],
    ["/__gallery/host/v2/dispose", ["v2/dispose", "host", other, dispose]],
    ["/__gallery/host/v2/receipt", ["v2/receipt", "host", other, receipt]],
    ["/__gallery/host/v2/supports", ["v2/supports", "host", other, supports]],
    [UPLOAD_ROUTE, ["v2/upload", "host", plan, beginUpload]],
    ["/__gallery/host/v2/buffer", ["v2/buffer", "host", words, buffer]],
    ["/__gallery/host/v2/writer", ["v2/writer", "host", other, writer]],
    ["/__gallery/host/v2/apply", ["v2/apply", "host", other, apply]],
    [HOSTS_ROUTE, ["v2/hosts", "management", other, hosts]],
  ]);
  return {
    async handle(request, response, url) {
      const part = uploadPart(url.pathname);
      const route = part ? ["v2/upload", "host", other, null] : ROUTES.get(url.pathname);
      if (!route) return refusal(response, 404, "route");
      const [name, by, most, answer] = route;
      try {
        if (part) return await uploadRequest(request, response, part);
        const checked = await taken(request, response, { most, by });
        if (!checked?.body) return;
        return await answer(response, checked.body, checked.host);
      } catch (error) {
        logger.warn?.(redactLine(`[gallery] a host's request (${name}): ${errorCode(error)}`));
        if (!response.headersSent) return refusal(response, 500, "error");
        response.destroy();
      }
    },
    /**
     * Route `pathname` asked within this process (./embed-service.mjs, the in-process service): by `host`, the built-in one
     * (LOCAL_HOST) by default, which within the process may ask v2's routes as a host of its own; `body` read as the route reads
     * its JSON (a copy through JSON, held to the route's bytes), answered as the route answers → { status, body }. A registered
     * host never asks a route of the management key's. No key or address is asked: the caller is this process.
     */
    async call(pathname, body, { host = LOCAL_HOST } = {}) {
      const route = ROUTES.get(pathname);
      const said = { status: 500, body: null };
      const response = { headersSent: false, statusCode: 200, setHeader() {}, end(text) { said.status = this.statusCode; said.body = JSON.parse(text); this.headersSent = true; } };
      if (!route) return refusal(response, 404, "route"), said;
      const [name, by, most, answer] = route;
      try {
        if (host !== LOCAL_HOST && (by === "management" || !(await registry.has(host)))) return refusal(response, 401, "key"), said;
        const text = JSON.stringify(body ?? null);
        if (Buffer.byteLength(text) > most) return refusal(response, 413, "too-large"), said;
        const value = JSON.parse(text);
        if (!plain(value)) return refusal(response, 400, "shape", "a JSON object"), said;
        await answer(response, value, host);
      } catch (error) {
        logger.warn?.(redactLine(`[gallery] a host's request in this process (${name}): ${errorCode(error)}`));
        if (!response.headersSent) refusal(response, 500, "error");
      }
      return said;
    },
    store,
    /** The hosts' buffers (./buffer-store.mjs), in memory alone. */
    buffers,
    registry,
    grants,
    /** The embed source, once a panel made it (null before). */
    get embed() { return embed; },
    uploads,
    /** A file's panels' routes and writers (./embed-file.mjs). */
    files: fileRoutes,
    /** 应用到工作区's targets and confirms (./embed-apply.mjs). */
    applies: applyRoutes,
    async close() {
      await uploads.close();
      fileRoutes.close();
      applyRoutes.close();
      await embed?.close();
      await store.settled();
    },
  };
}

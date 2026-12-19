import path from "node:path";
import { makePlace } from "../core/documents/place.mjs";
import { snapshotPlace, snapshotResource, snapshotRoot } from "../core/snapshots.mjs";
import { EMBED_COUNT_MOST } from "../shared/embed.mjs";
import { WIRE_FEATURES } from "../shared/embed-wire.mjs";
import { HOST_ACTIONS, effective } from "../shared/host-capabilities.mjs";
import { docKey } from "../shared/view-sessions.mjs";
import { GRANT_PROVIDERS } from "./host-grants.mjs";
import { LOCAL_HOST } from "./host-registry.mjs";

// What an embedded panel shows its document from (docs/embed.md "Sources"; the multi-host
// plan's H6): one interface, whichever gives the document, so that the embed source (./embed-source.mjs), which serves the panel,
// and the page it makes of it (./snapshot-page.mjs) never ask which it is. A content source is
//   kind               where the document comes from (GRANT_PROVIDERS, a grant's doc.provider): "snapshot" (a host's sealed version
//                      in the snapshot store: snapshotContent below), "buffer" (a host's words, kept in memory: ./buffer-store.mjs,
//                      bufferContent below), "file" (a file that Gallery opens and saves: ./embed-file.mjs fileContent)
//   doc                { provider (its kind), id }, the document as a grant names it
//   meta()             → { ok: true, path, format, size, version, sha256, artifact, dialect } or { ok: false, reason }: what the
//                      document is now, none of its words; `path` the host's own, relative, which the page names it by; `format` a
//                      row's id (src/shared/format-rows.mjs); `size` its source's bytes; `version` the provider's opaque word for this
//                      version (a snapshot's: the host's artifact id), `sha256` its bytes' hash
//   read()             → { ok: true, meta, text (its byte order mark kept), bytes, place, resolve(ref, { purpose, wiki }) } or
//                      { ok: false, reason }: its words as they are, the place its page is composed at (src/core/documents/
//                      place.mjs: a root of no disk), and where a reference written in it leads (resolve: { ok, path, sha256,
//                      size, type } of the source's own files alone, never a file of a disk that has that name; { ok: false,
//                      reason } else, as src/core/snapshots.mjs snapshotResource answers)
//   bytes(start, end)  → { ok: true, bytes, size, stamp? } or { ok: false, reason }: a range of its source's bytes (a window of a large
//                      text), `size` the whole's, `stamp` (where it says one) what changes as the bytes it reads off a disk do
//   resource(path, { purpose }) → { ok: true, path, sha256, size, type, bytes } or { ok: false, reason }: its file at exactly that
//                      path (what a picture of its page asks for: a path resolve gave), for a purpose (a picture's by default)
//   subscribe?(fn)     → stop: fn told of each change of the document (a file's, a buffer's); a snapshot never changes, and has none
//   text?()            → { ok: true, meta, text } or { ok: false, reason }: its words as they are now, of a source that holds them in
//                      memory (a buffer's: no copy made, nothing read), what a window of a large text reads its lines of
//                      (./embed-window.mjs); a source of none is read by its bytes, a range at a time (a snapshot's, a file's: a
//                      file has none of its words in memory, and its source no text: what its runtime reads it by is its own)
//   close()            the panel that held it is gone (what a source keeps for it is let go)
// A reason is the snapshots' word (src/core/snapshots.mjs SNAPSHOT_REASONS: missing, revoked, evicted …): the embed's page says it
// in its protocol's words (v1 has no "evicted": missing). Each panel is given a source of its own (the embed source closes it with
// the panel); one source never reads the document of another host than the one it was made for.
// What a panel's page offers its host of the second protocol's features (pageFeatures) and the key of its document (panelKey, the
// documents' sessions' own: src/shared/view-sessions.mjs docKey) are said here too, of a source and a grant alike.

/** The kinds of a content source (a grant's doc.provider). */
export const CONTENT_KINDS = GRANT_PROVIDERS;
/** The kind of a snapshot's source (snapshotContent). */
export const SNAPSHOT_KIND = "snapshot";
const METHODS = Object.freeze(["meta", "read", "bytes", "resource", "close"]);

/** What is wrong with `source` as a content source (above), as words, or null for nothing. */
export function contentProblem(source) {
  if (!source || typeof source !== "object") return "a content source is an object";
  if (!CONTENT_KINDS.includes(source.kind)) return `kind: one of ${CONTENT_KINDS.join(", ")}`;
  const { doc } = source;
  if (!doc || typeof doc !== "object" || doc.provider !== source.kind || typeof doc.id !== "string" || !doc.id) return "doc: { provider (its kind), id }";
  for (const name of METHODS) if (typeof source[name] !== "function") return `${name}: a function`;
  if (source.subscribe !== undefined && typeof source.subscribe !== "function") return "subscribe: a function, or none";
  if (source.text !== undefined && typeof source.text !== "function") return "text: a function, or none";
  return null;
}

/**
 * What a snapshot's document `manifest` (as one host holds it: src/core/snapshots.mjs claimedManifest) is to its page, its source
 * `text`: { meta, text, place, resolve } of a source's read (above), `bytes` beside them when given. Where a reference leads is the
 * manifest's alone (snapshotResource: a file it does not list missing, one withdrawn revoked).
 */
export function snapshotRead(manifest, text, bytes) {
  const place = snapshotPlace(manifest);
  return Object.freeze({
    meta: snapshotMeta(manifest),
    text: String(text ?? ""),
    ...(bytes === undefined ? {} : { bytes }),
    place,
    resolve: (ref, options) => snapshotResource(manifest, ref, options),
  });
}

/** What snapshot `manifest` is (a source's meta, above). */
export const snapshotMeta = (manifest) => Object.freeze({
  path: manifest.path, format: manifest.format, size: manifest.source.size, version: manifest.artifact.id, sha256: manifest.source.sha256,
  artifact: Object.freeze({ id: manifest.artifact.id, sha256: manifest.artifact.sha256 }),
  dialect: Object.freeze({ wikilinks: Boolean(manifest.dialect?.wikilinks), breaks: Boolean(manifest.dialect?.breaks) }),
});

/**
 * Snapshot `id` as host `host` holds it in store `store` (./snapshot-store.mjs): a content source (above) of kind "snapshot". It
 * reads the store at each ask (nothing of the document kept between them: a withdrawal is seen at the next), never another host's
 * claim, never a disk's file. It never changes (no subscribe); `bytes` reads that part of the source's object (the store's range,
 * its `stamp` beside), else the whole object cut; no `text` (its words are read off the disk, a window's a range at a time).
 */
export function snapshotContent({ store, id, host = LOCAL_HOST }) {
  if (!store || typeof store.source !== "function" || typeof store.object !== "function") throw new TypeError("a snapshot's content is read from a snapshot store");
  if (typeof id !== "string" || !id) throw new TypeError("a snapshot's content is of a snapshot's id");
  const reason = async () => ((await store.state(id, { host })) === "evicted" ? "evicted" : "missing");
  return Object.freeze({
    kind: SNAPSHOT_KIND,
    doc: Object.freeze({ provider: SNAPSHOT_KIND, id }),
    async meta() {
      const manifest = await store.manifest(id, { host });
      return manifest ? { ok: true, ...snapshotMeta(manifest) } : { ok: false, reason: await reason() };
    },
    async read() {
      const read = await store.source(id, { host });
      if (!read.ok) return { ok: false, reason: read.reason };
      return { ok: true, ...snapshotRead(read.manifest, read.text, read.bytes) };
    },
    async bytes(start = 0, end = Infinity) {
      // (A part read off the disk where the store reads parts: ./snapshot-store.mjs range, a window's; else the whole, cut.)
      if (typeof store.range === "function") return store.range(id, start, end, { host });
      const read = await store.source(id, { host });
      if (!read.ok) return { ok: false, reason: read.reason };
      const size = read.bytes.byteLength;
      const from = Math.min(size, Math.max(0, Number.isFinite(start) ? Math.floor(start) : 0));
      const to = Math.min(size, Math.max(from, Number.isFinite(end) ? Math.floor(end) : size));
      return { ok: true, bytes: read.bytes.subarray(from, to), size };
    },
    resource: (relative, { purpose } = {}) => store.object(id, relative, { host, ...(purpose === undefined ? {} : { purpose }) }),
    close() {},
  });
}

/** The kind of a host's buffer's source (bufferContent). */
export const BUFFER_KIND = "buffer";
const utf8 = new TextEncoder();

/** What buffer `buffer` (./buffer-store.mjs get's) is (a source's meta, above): its version the host's word, no artifact. */
export const bufferMeta = (buffer) => Object.freeze({
  path: buffer.path, format: buffer.format, size: buffer.size, version: buffer.version, sha256: buffer.sha256,
  dialect: Object.freeze({ wikilinks: Boolean(buffer.dialect?.wikilinks), breaks: Boolean(buffer.dialect?.breaks) }),
});

/**
 * Buffer `buffer` whose references are read against `manifest` (./buffer-store.mjs read's) as its page reads it: { meta, text,
 * bytes (its words as UTF-8, made as they are asked), place, resolve } of a source's read (above). Its place is in its root of no
 * disk (the same for every version of it, its location's revision its version's hash); where a reference leads is its manifest's
 * alone (src/core/snapshots.mjs snapshotResource: its own files, or the snapshot's it borrows of), never a disk's.
 */
export function bufferRead(buffer, manifest) {
  const root = snapshotRoot(manifest);
  const sourcePath = path.join(root, ...buffer.path.split("/"));
  const place = makePlace({ fileId: `buffer-${manifest.id.slice(0, 16)}`, folderId: null, sourcePath, baseDir: path.dirname(sourcePath), resourceRoot: root, locationRevision: buffer.sha256.slice(0, 12), relativePath: buffer.path });
  let bytes = null;
  return Object.freeze({
    meta: bufferMeta(buffer),
    text: buffer.text,
    get bytes() { return (bytes ??= utf8.encode(buffer.text)); },
    place,
    resolve: (ref, options) => snapshotResource(manifest, ref, options),
  });
}

/**
 * Host `host`'s buffer `id` in buffer store `buffers` (./buffer-store.mjs): a content source (above) of kind "buffer". It reads the
 * store at each ask (its words as the host put them last: an update is seen at the next ask, a buffer dropped or let go is
 * "missing" or "evicted"), never another host's buffer, never a disk's file. It changes: subscribe tells of each put, drop and
 * eviction of it (./buffer-store.mjs subscribe's change), until its close.
 */
export function bufferContent({ buffers, id, host = LOCAL_HOST }) {
  if (!buffers || typeof buffers.read !== "function" || typeof buffers.resource !== "function" || typeof buffers.subscribe !== "function") throw new TypeError("a buffer's content is read from a buffer store");
  if (typeof id !== "string" || !id) throw new TypeError("a buffer's content is of a buffer's id");
  const stops = new Set();
  const missing = () => ({ ok: false, reason: buffers.state(host, id) === "evicted" ? "evicted" : "missing" });
  return Object.freeze({
    kind: BUFFER_KIND,
    doc: Object.freeze({ provider: BUFFER_KIND, id }),
    async meta() {
      const buffer = buffers.get(host, id);
      return buffer ? { ok: true, ...bufferMeta(buffer) } : missing();
    },
    async read() {
      const read = await buffers.read(host, id);
      if (!read.ok) return { ok: false, reason: read.reason };
      return { ok: true, ...bufferRead(read.buffer, read.manifest) };
    },
    async bytes(start = 0, end = Infinity) {
      const buffer = buffers.get(host, id);
      if (!buffer) return missing();
      const all = utf8.encode(buffer.text);
      const size = all.byteLength;
      const from = Math.min(size, Math.max(0, Number.isFinite(start) ? Math.floor(start) : 0));
      const to = Math.min(size, Math.max(from, Number.isFinite(end) ? Math.floor(end) : size));
      return { ok: true, bytes: all.subarray(from, to), size };
    },
    resource: (relative, { purpose } = {}) => buffers.resource(host, id, relative, purpose === undefined ? {} : { purpose }),
    // Its words as the host put them last (the store's own string: nothing copied), what a window of them reads.
    async text() {
      const buffer = buffers.get(host, id);
      return buffer ? { ok: true, meta: bufferMeta(buffer), text: buffer.text } : missing();
    },
    subscribe(fn) {
      const stop = buffers.subscribe(host, id, fn);
      stops.add(stop);
      return () => {
        stops.delete(stop);
        stop();
      };
    },
    close() {
      for (const stop of [...stops]) stop();
      stops.clear();
    },
  });
}

// A feature of the second protocol that is an action's is the page's where that action is (quote; save, which is edit's): the
// others (actions, links) a shown page always has.
const abilityOf = (feature) => (feature === "save" ? "edit" : feature);

/**
 * The second protocol's features (src/shared/embed-wire.mjs WIRE_FEATURES, in its order) a panel's page offers its host, the page's
 * hello to be the host's of them alone: of a source of kind `kind` whose document is `meta` (a source's meta; none for a page that
 * shows a problem, which offers its ways on alone, `actions`), as `actions` lets it (the grant's actions; none: v1's panel, which
 * views and quotes, as v1 speaks: never saves). What the panel can do is src/shared/host-capabilities.mjs effective's: quote where its quote is,
 * save where its edit is (never a snapshot's), actions and links always. `lang` the words' (not read: only whether each stands).
 */
export function pageFeatures({ kind, meta = null, actions = null, lang } = {}) {
  if (!meta) return ["actions"];
  const abilities = effective({ name: meta.path, format: meta.format, size: meta.size, provider: kind, ...(Array.isArray(actions) ? { grant: actions } : {}), lang });
  if (!abilities) return ["actions"];
  // (Save a grant's alone: v1's panel, granted nothing, views and quotes, whatever its source could do.)
  return WIRE_FEATURES.filter((feature) => (feature !== "save" || Array.isArray(actions)) && (!HOST_ACTIONS.includes(abilityOf(feature)) || abilities.actions[abilityOf(feature)] === true));
}

/**
 * What a panel's page tells a host of the second protocol it can do (src/shared/embed-wire.mjs ready: views, actions with their
 * reasons, limits, by), of a source of kind `kind` whose document is `meta`, as `actions` (the grant's; none: v1's panel) lets it,
 * its words in `lang`: src/shared/host-capabilities.mjs effective, its runtime the features the page offers (pageFeatures). { all,
 * read }: `read` the same for a host that agreed no save, where that is another (else null). null for a document no row names.
 */
export function pageAbilities({ kind, meta, actions = null, lang } = {}) {
  const offered = pageFeatures({ kind, meta, actions, lang });
  const of = (features) => {
    const made = effective({ name: meta.path, format: meta.format, size: meta.size, provider: kind, ...(Array.isArray(actions) ? { grant: actions } : {}), runtime: { transport: "frame", features }, lang });
    return made && { views: made.views, actions: made.actions, limits: made.limits, by: made.by };
  };
  const all = of(offered);
  if (!all) return null;
  return { all, read: offered.includes("save") ? of(offered.filter((feature) => feature !== "save")) : null };
}

/**
 * The key of the document a panel of host `host` shows of source `content`, in the host's workspace `workspace` (a grant's; none
 * for a panel of v1): src/shared/view-sessions.mjs docKey, `doc/<host>/<workspace>/<provider>/<id>`. A path is never part of it.
 */
export const panelKey = ({ host, workspace = null, content }) => docKey({ host, workspace, provider: content.kind, id: content.doc.id });

/** A page's generation after `gen` (src/shared/embed-wire.mjs: from 1, one more for each page sent, never past the protocol's count). */
export const nextGen = (gen) => Math.min(EMBED_COUNT_MOST, (Number.isSafeInteger(gen) && gen > 0 ? gen : 0) + 1);

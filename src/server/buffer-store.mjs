import { createHash } from "node:crypto";
import { SNAPSHOT_LIMITS, isSha256, sha256Of, snapshotObject, snapshotPathProblem } from "../core/snapshots.mjs";
import { EMBED_BUILT, fileKind } from "../shared/host-capabilities.mjs";
import { codePoints } from "../shared/text-lines.mjs";
import { grantDoc } from "./host-grants.mjs";

// The hosts' buffers (docs/folders.md "The buffers"; the multi-host plan's H12): a host's own words for a document, handed to
// Gallery as they are now and kept in memory alone, so that a panel shows what a host holds that is in no file (a draft, a file of
// a remote disk, a version of its own making). Nothing of them is ever written: no disk, no data folder; the server stopped, they
// are gone, and the host hands them in again. A buffer is
//   id        the host's own word for it (a grant's doc.id: 1 to 256 characters, no control character), the host's alone
//   path      the host's own path of it, relative (src/core/snapshots.mjs snapshotPathProblem's portable rule): what its page names it
//             by and where its references are read from; never a path of a disk, never looked for on one
//   format    a row's id (src/shared/format-rows.mjs) its path's name takes, of those a buffer's panel shows today
//             (src/shared/host-capabilities.mjs EMBED_BUILT.buffer: Markdown)
//   version   the host's opaque word for these words (1 to 256 code points, no control character: the second protocol's); one
//             version is one put: the same again is no change, another put under it is refused (a page that shows a version would
//             never learn of words changed under it)
//   text      its words, a well-formed string (its byte order mark kept), at most BUFFER_LIMITS.source bytes as UTF-8; Gallery
//             hashes them (sha256: a host that says one says the same, or the put is refused "digest")
//   dialect   how its Markdown reads ({ wikilinks, breaks }), as a snapshot's
//   files     its pictures, either its own (inline: [{ path, sha256?, bytes }], each of a path the portable rule takes, none its
//             document's, held to BUFFER_LIMITS) or borrowed of one of the host's snapshots (`resourcesFrom`: that snapshot's id, held
//             by the same host as the buffer is put): read through the snapshot store at each ask, as that host holds it then (a
//             file it withdrew revoked, the snapshot gone none); never both
// Each host's are its own: a buffer of another host's, however alike its id, is one that is not there ("missing"), and nothing of
// one host's put, drop or eviction touches another's. Past a host's bounds (BUFFER_LIMITS.total of bytes, its words' and its files',
// BUFFER_LIMITS.buffers of them) its buffers used longest ago go, never the one just put and never another host's; one that went is
// "evicted" to its host (remembered for the last EVICTED_MOST), which hands it in again.

/** What one buffer, and one host's buffers, may hold at most. */
export const BUFFER_LIMITS = Object.freeze({
  source: SNAPSHOT_LIMITS.source, // its words' bytes as UTF-8
  resource: 8 * 1024 * 1024, // one of its own files' bytes
  resources: 64, // its own files
  files: 32 * 1024 * 1024, // its own files' bytes together
  total: 256 * 1024 * 1024, // one host's buffers' bytes together (their words' and their own files')
  buffers: 256, // one host's buffers
  version: SNAPSHOT_LIMITS.artifact, // a version's code points
});
/** The buffers let go for a host's bounds that it remembers (their state "evicted"): past it the ones let go longest ago are "missing". */
export const EVICTED_MOST = 1024;
const PLAIN_WORDS = /^[^\u0000-\u001f\u007f]*$/;
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const refused = (reason, detail = "") => ({ ok: false, reason, ...(detail ? { detail } : {}) });
const plainDialect = (dialect) => ({ wikilinks: Boolean(dialect?.wikilinks), breaks: Boolean(dialect?.breaks) });
const utf8 = new TextEncoder();

/** Whether `value` is a version of a buffer's (above). */
export const isBufferVersion = (value) => typeof value === "string" && value.length >= 1 && PLAIN_WORDS.test(value) && codePoints(value) <= BUFFER_LIMITS.version;

/**
 * The root a buffer's references are read under (a path of no disk: src/core/snapshots.mjs snapshotRoot's of this id), the same for
 * every version of it: the hash of its host and its id.
 */
export const bufferRoot = (host, id) => createHash("sha256").update(`buffer\u0000${host}\u0000${id}`).digest("hex");

/**
 * What a put asks (`body`: { id, path, format?, version, text, sha256?, dialect?, resources? | resourcesFrom? }), checked: { ok:
 * true, wanted: { id, path, format, version, text, sha256, size, dialect, files (a Map of its own, or null), from (a snapshot's
 * id, or null), bytes (what it holds of the host's bounds) } } or a refusal (reason, detail). Its own files' bytes are Uint8Arrays.
 */
export function checkBuffer(body, limits = BUFFER_LIMITS) {
  if (!plain(body)) return refused("shape", "a buffer is an object");
  const doc = grantDoc({ provider: "buffer", id: body.id });
  if (!doc) return refused("shape", "id: 1 to 256 characters, no control character");
  if (snapshotPathProblem(body.path)) return refused("shape", "path: a relative path of portable names");
  const format = body.format ?? "markdown";
  if (typeof format !== "string" || !EMBED_BUILT.buffer.includes(format)) return refused("unsupported", `format: ${EMBED_BUILT.buffer.join(", ") || "none"} today`);
  if (!fileKind({ name: body.path, format })) return refused("unsupported", "path: a name of its format's");
  if (!isBufferVersion(body.version)) return refused("shape", "version: 1 to 256 code points, no control character");
  if (typeof body.text !== "string") return refused("shape", "text: its words");
  if (!body.text.isWellFormed()) return refused("shape", "text: well-formed (no lone surrogate)");
  const size = Buffer.byteLength(body.text, "utf8");
  if (size > limits.source) return refused("too-large", "text");
  if (body.dialect !== undefined && body.dialect !== null && !plain(body.dialect)) return refused("shape", "dialect");
  const sha256 = sha256Of(utf8.encode(body.text));
  if (body.sha256 !== undefined && body.sha256 !== sha256) return refused(isSha256(body.sha256) ? "digest" : "shape", "sha256");
  const has = (key) => body[key] !== undefined && body[key] !== null;
  if (has("resources") && has("resourcesFrom")) return refused("shape", "resources or resourcesFrom, not both");
  let files = null;
  let from = null;
  let held = 0;
  if (has("resourcesFrom")) {
    if (!isSha256(body.resourcesFrom)) return refused("shape", "resourcesFrom: a snapshot's id");
    from = body.resourcesFrom;
  } else if (has("resources")) {
    if (!Array.isArray(body.resources)) return refused("shape", "resources");
    if (body.resources.length > limits.resources) return refused("too-large", "resources");
    files = new Map();
    const seen = new Set([body.path.toLowerCase()]);
    for (const [index, each] of body.resources.entries()) {
      const at = `resources[${index}]`;
      if (!plain(each) || snapshotPathProblem(each.path)) return refused("shape", `${at}.path`);
      if (seen.has(each.path.toLowerCase())) return refused("conflict", `${at}.path`);
      seen.add(each.path.toLowerCase());
      if (!(each.bytes instanceof Uint8Array)) return refused("shape", `${at}.bytes`);
      if (each.bytes.byteLength > limits.resource) return refused("too-large", at);
      const hash = sha256Of(each.bytes);
      if (each.sha256 !== undefined && each.sha256 !== hash) return refused(isSha256(each.sha256) ? "digest" : "shape", `${at}.sha256`);
      held += each.bytes.byteLength;
      if (held > limits.files) return refused("too-large", "resources: all of them");
      files.set(each.path, Object.freeze({ sha256: hash, size: each.bytes.byteLength, bytes: each.bytes }));
    }
  }
  return {
    ok: true,
    wanted: { id: doc.id, path: body.path, format, version: body.version, text: body.text, sha256, size, dialect: plainDialect(body.dialect), files, from, bytes: size + held },
  };
}

// What names a put (all of it but its words, which its hash names): the same version again is the same put, or another.
const naming = (entry) => JSON.stringify([entry.path, entry.format, entry.dialect.wikilinks, entry.dialect.breaks, entry.sha256, entry.from, entry.files ? [...entry.files].map(([key, file]) => [key, file.sha256]).sort() : null]);

/**
 * The buffers of this process (above). `snapshots`: the snapshot store a buffer borrows its files of (./snapshot-store.mjs:
 * state, manifest, object); `limits` (BUFFER_LIMITS) and `now()`: the tests'. Returns { put, drop, state, get, read, resource,
 * subscribe, forget, list, usage }.
 */
export function createBufferStore({ snapshots = null, limits = BUFFER_LIMITS, now = () => Date.now() } = {}) {
  const hosts = new Map(); // host -> { buffers: Map(id -> entry), bytes, evicted: Map(id -> time) }
  const listeners = new Map(); // host \0 id -> Set of fn
  let ticks = 0;
  const own = (host) => {
    let made = hosts.get(host);
    if (!made) hosts.set(host, (made = { buffers: new Map(), bytes: 0, evicted: new Map() }));
    return made;
  };
  const asked = (host) => {
    if (typeof host !== "string" || !host) throw new Error("a buffer is a host's");
    return host;
  };
  const keyOf = (host, id) => `${host}\u0000${id}`;
  const tell = (host, id, change) => {
    for (const fn of [...(listeners.get(keyOf(host, id)) ?? [])]) {
      try {
        fn(change);
      } catch {}
    }
  };
  // (Used now: an order of its own beside the clock, so that two of one millisecond are told apart.)
  const touch = (entry) => {
    entry.used = now();
    entry.tick = ++ticks;
  };
  const remove = (host, id, { evicted = false } = {}) => {
    const of = hosts.get(host);
    const entry = of?.buffers.get(id);
    if (!entry) return false;
    of.buffers.delete(id);
    of.bytes -= entry.bytes;
    if (evicted) {
      of.evicted.set(id, now());
      while (of.evicted.size > EVICTED_MOST) of.evicted.delete(of.evicted.keys().next().value);
    }
    tell(host, id, { state: evicted ? "evicted" : "missing" });
    return true;
  };
  const held = (host, id) => hosts.get(host)?.buffers.get(id) ?? null;
  const why = (host, id) => (hosts.get(host)?.evicted.has(id) ? "evicted" : "missing");

  // What a buffer's references are read against (src/core/snapshots.mjs snapshotResource's manifest: { id, path, resources,
  // revoked }): its own files, or the snapshot's it borrows as its host holds that snapshot now (none when it holds it no more).
  async function manifestOf(host, entry) {
    const base = { id: entry.root, path: entry.path };
    if (entry.files) return Object.freeze({ ...base, resources: Object.fromEntries([...entry.files].map(([key, file]) => [key, { sha256: file.sha256, size: file.size }])), revoked: [] });
    const borrowed = entry.from && snapshots ? await snapshots.manifest(entry.from, { host }) : null;
    return Object.freeze({ ...base, resources: borrowed ? { ...borrowed.resources } : {}, revoked: borrowed ? [...(borrowed.revoked ?? [])] : [] });
  }

  return {
    /**
     * Host `host` puts buffer `body` (checkBuffer's), new or again (an update: another version): { ok: true, buffer (its id),
     * version, sha256, size, path, format, added (none of its id was held), changed (another version than the one held), evicted
     * (the ids of the host's buffers let go for its bounds) } or { ok: false, reason: "shape" | "too-large" | "unsupported" |
     * "digest" | "conflict" (two of its files of one path; its version held already for another put) | "missing" | "evicted" (the
     * snapshot it borrows of, not the host's now), detail }. Those listening to it are told of a change ({ state: "held",
     * version, sha256 }).
     */
    async put(host, body) {
      asked(host);
      const checked = checkBuffer(body, limits);
      if (!checked.ok) return checked;
      const { wanted } = checked;
      if (wanted.from) {
        const state = snapshots ? await snapshots.state(wanted.from, { host }) : "missing";
        if (state !== "held") return refused(state === "evicted" ? "evicted" : "missing", "resourcesFrom: a snapshot the host holds");
      }
      const of = own(host);
      const before = of.buffers.get(wanted.id) ?? null;
      const entry = { ...wanted, root: bufferRoot(host, wanted.id), used: 0, tick: 0 };
      if (before && before.version === wanted.version) {
        if (naming(before) !== naming(entry)) return refused("conflict", "version: held already for another put");
        touch(before);
        return { ok: true, buffer: wanted.id, version: before.version, sha256: before.sha256, size: before.size, path: before.path, format: before.format, added: false, changed: false, evicted: [] };
      }
      // Within the host's bounds: its buffers used longest ago go first, never this one.
      const evicted = [];
      const others = () => [...of.buffers.values()].filter((each) => each.id !== wanted.id).sort((a, b) => a.tick - b.tick);
      const over = () => of.bytes - (before?.bytes ?? 0) + entry.bytes > limits.total || of.buffers.size - (before ? 1 : 0) + 1 > limits.buffers;
      for (const oldest of others()) {
        if (!over()) break;
        remove(host, oldest.id, { evicted: true });
        evicted.push(oldest.id);
      }
      if (before) of.bytes -= before.bytes;
      of.buffers.set(wanted.id, entry);
      of.bytes += entry.bytes;
      of.evicted.delete(wanted.id);
      touch(entry);
      tell(host, wanted.id, { state: "held", version: entry.version, sha256: entry.sha256 });
      return { ok: true, buffer: wanted.id, version: entry.version, sha256: entry.sha256, size: entry.size, path: entry.path, format: entry.format, added: !before, changed: true, evicted };
    },
    /** Host `host`'s buffer `id` let go ("missing" from now on): whether it held one. Those listening to it are told so. */
    drop(host, id) {
      asked(host);
      return remove(host, id);
    },
    /** What buffer `id` is to host `host`: "held", "evicted" (let go for its bounds) or "missing". Its time of use stays. */
    state: (host, id) => (held(asked(host), id) ? "held" : why(host, id)),
    /**
     * Host `host`'s buffer `id` as it is now: { id, path, format, version, sha256, size, dialect, text } (frozen), or null for none
     * of its. Its time of use moves.
     */
    get(host, id) {
      const entry = held(asked(host), id);
      if (!entry) return null;
      touch(entry);
      return Object.freeze({ id: entry.id, path: entry.path, format: entry.format, version: entry.version, sha256: entry.sha256, size: entry.size, dialect: Object.freeze({ ...entry.dialect }), text: entry.text });
    },
    /**
     * Host `host`'s buffer `id` as its page is made of it: { ok: true, buffer (get's), manifest (what its references are read
     * against: src/core/snapshots.mjs snapshotResource's, its root bufferRoot's) } or { ok: false, reason: "missing" | "evicted" }.
     * The buffer as it was asked: one put again while its borrowed files were looked up is the next read's.
     */
    async read(host, id) {
      const entry = held(asked(host), id);
      if (!entry) return { ok: false, reason: why(host, id) };
      touch(entry);
      const manifest = await manifestOf(host, entry);
      // (Dropped while the snapshot was read: nothing of it handed out after the host was told it was.)
      if (!held(host, id)) return { ok: false, reason: why(host, id) };
      const buffer = Object.freeze({ id: entry.id, path: entry.path, format: entry.format, version: entry.version, sha256: entry.sha256, size: entry.size, dialect: Object.freeze({ ...entry.dialect }), text: entry.text });
      return { ok: true, buffer, manifest };
    },
    /**
     * The file at path `relative` of host `host`'s buffer `id` (exactly as its own files, or the snapshot it borrows of, list it),
     * for `purpose` (a picture by default): { ok: true, path, sha256, size, type, bytes } or { ok: false, reason: "missing" |
     * "evicted" | "revoked" | "type" }. Never a file of a disk, never another buffer's or another host's.
     */
    async resource(host, id, relative, { purpose } = {}) {
      const entry = held(asked(host), id);
      if (!entry) return { ok: false, reason: why(host, id) };
      touch(entry);
      const options = purpose === undefined ? {} : { purpose };
      if (entry.files) {
        const found = snapshotObject(await manifestOf(host, entry), relative, options);
        if (!found.ok) return found;
        const file = entry.files.get(found.path);
        return { ...found, bytes: file.bytes };
      }
      if (!entry.from || !snapshots) return { ok: false, reason: "missing" };
      const found = await snapshots.object(entry.from, relative, { host, ...options });
      // (Dropped while it was read: nothing of it after.)
      if (!held(host, id)) return { ok: false, reason: why(host, id) };
      return found;
    },
    /** `fn` told of each change of host `host`'s buffer `id` ({ state: "held", version, sha256 }, or { state: "missing" | "evicted" }): stop. */
    subscribe(host, id, fn) {
      if (typeof fn !== "function") throw new TypeError("subscribe: a function");
      const key = keyOf(asked(host), id);
      let set = listeners.get(key);
      if (!set) listeners.set(key, (set = new Set()));
      set.add(fn);
      return () => {
        set.delete(fn);
        if (!set.size && listeners.get(key) === set) listeners.delete(key);
      };
    },
    /** Every buffer of host `host` let go (the host removed): their ids. Nothing of it is remembered. */
    forget(host) {
      const of = hosts.get(asked(host));
      if (!of) return [];
      const ids = [...of.buffers.keys()].sort();
      for (const id of ids) remove(host, id);
      hosts.delete(host);
      return ids;
    },
    /** Host `host`'s buffers: [{ id, path, format, version, sha256, size }], by their ids. */
    list: (host) => [...(hosts.get(asked(host))?.buffers.values() ?? [])].map(({ id, path, format, version, sha256, size }) => ({ id, path, format, version, sha256, size })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    /** What host `host`'s buffers hold of its bounds: { buffers, bytes }. */
    usage(host) {
      const of = hosts.get(asked(host));
      return { buffers: of?.buffers.size ?? 0, bytes: of?.bytes ?? 0 };
    },
  };
}

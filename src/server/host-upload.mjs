import { randomBytes } from "node:crypto";
import { SNAPSHOT_LIMITS, checkSnapshotPlan } from "../core/snapshots.mjs";

// A host's uploads (docs/embed.md "Sources"; the multi-host plan's H7): a bundle too large to hand
// in as one request of JSON (v1's and v2's snapshot: every byte in base64, the whole of it in memory, a third larger) handed in a
// part at a time, each part as it is, never held in memory whole:
//   1. POST /__gallery/host/v2/upload                  its plan first (src/core/snapshots.mjs checkSnapshotPlan: the bundle, each
//                                                      `bytes` a `size` in its place, the source's `size` beside its path) ->
//                                                      { upload, missing (the hashes of its objects to send), bytes, expires }
//   2. PUT  /__gallery/host/v2/upload/<id>/<sha256>    each object missing, its bytes as they are (application/octet-stream, no
//                                                      base64), streamed into the store (./snapshot-store.mjs putStreamed: hashed
//                                                      and counted as they come, written beside, kept once they are that hash's)
//                                                      -> { object, size, missing (what is left to send) }
//   3. POST /__gallery/host/v2/upload/<id>/commit      the snapshot made of it and claimed by the host (the store's commit) -> v2
//                                                      snapshot's answer; "incomplete" 409 with `missing` while anything is left
//   DELETE /__gallery/host/v2/upload/<id>               let go: what came in of it removed, a part still coming in stopped
// What a host need not send are the objects it holds already (its snapshots' live paths'): another host's are never said, so that
// an upload tells nobody what another host has (both send theirs, the store keeps one). An upload is its host's alone (another's
// id answers as none: "missing"), lives in memory (a server started again has none, and what the last left in the store's folder
// goes), and goes left unused UPLOAD_LIMITS.idle (a part coming in is a use the whole time it comes). Each host has at most
// UPLOAD_LIMITS.uploads at once, UPLOAD_LIMITS.streams parts coming in at once, and UPLOAD_LIMITS.bytes of objects to come and come
// but not yet committed ("busy" 429 past any of them: a host waits, and asks again); every snapshot's limits are the bundle's
// (SNAPSHOT_LIMITS, and its host's quota). Its routes are ./host-routes.mjs's, behind their checks (this computer's, no Origin, a
// host's own key): this module says what each answers.

/** An upload's limits: how many of one host's at once, its parts coming in at once, the bytes of its uploads not yet committed, how long one lives unused (ms), a plan's request at most. */
export const UPLOAD_LIMITS = Object.freeze({ uploads: 4, streams: 4, bytes: 2 * SNAPSHOT_LIMITS.total, idle: 10 * 60 * 1000, plan: 4 * 1024 * 1024 });
/** The route of an upload's plan; its parts are under it. */
export const UPLOAD_ROUTE = "/__gallery/host/v2/upload";
/** An upload's id: Gallery's, random. */
export const UPLOAD_ID = /^[0-9a-f]{32}$/;
/** The status of each reason an upload's request is refused for. */
export const UPLOAD_STATUS = Object.freeze({ shape: 400, size: 400, conflict: 409, incomplete: 409, digest: 422, "too-large": 413, unsupported: 415, missing: 404, busy: 429, error: 500 });
// How often the uploads left unused are looked for (ms), besides at each request of one.
const SWEEP_EVERY = 60 * 1000;

const PART = /^\/__gallery\/host\/v2\/upload\/([0-9a-f]{32})(?:\/([0-9a-f]{64}|commit))?$/;
/**
 * Which request of an upload path `pathname` is: { upload } (DELETE: let go), { upload, object } (PUT: an object's bytes), { upload,
 * commit: true } (POST: committed), or null for none (the plan's route is UPLOAD_ROUTE itself).
 */
export function uploadPart(pathname) {
  const match = PART.exec(String(pathname ?? ""));
  if (!match) return null;
  const [, upload, rest] = match;
  return rest === undefined ? { upload } : rest === "commit" ? { upload, commit: true } : { upload, object: rest };
}

/**
 * The uploads of every host into store `store` (./snapshot-store.mjs): { begin, receive, commit, cancel, forget, sweep, list,
 * close }, each asked by one host and answering of that host's uploads alone. `now()`, `limits`: the tests'.
 */
export function createHostUploads({ store, now = () => Date.now(), limits = {} }) {
  const most = { ...UPLOAD_LIMITS, ...limits };
  const uploads = new Map(); // id -> { id, host, plan, sizes: Map(sha256 -> size), missing: Set, bytes, used, streams: Map(sha256 -> settled), committing, forgotten }
  let timer = null;

  const no = (reason, detail = "", more = {}) => ({ ok: false, reason, ...(detail ? { detail } : {}), ...more });
  const mine = (host) => [...uploads.values()].filter((upload) => upload.host === host);
  const streamsOf = (host) => mine(host).reduce((sum, upload) => sum + upload.streams.size, 0);
  const bytesOf = (host) => mine(host).reduce((sum, upload) => sum + upload.bytes, 0);
  // Upload `id` of host `host`'s, or null: another host's is none.
  const live = (host, id) => {
    const upload = typeof id === "string" ? uploads.get(id) : undefined;
    return upload && upload.host === host ? upload : null;
  };
  const expires = (upload) => new Date(upload.used + most.idle).toISOString();
  const missingOf = (upload) => [...upload.missing].sort();
  // Upload `upload` let go: no more of it taken, each part still coming in stopped, and what came in of it removed once they are.
  const drop = async (upload) => {
    if (uploads.get(upload.id) === upload) uploads.delete(upload.id);
    for (const { abort } of upload.streams.values()) abort.abort();
    await Promise.all([...upload.streams.values()].map(({ settled }) => settled));
    await store.dropStaged(upload.id).catch(() => {});
  };
  // The uploads left unused past their time (none with a part coming in, none being committed) let go: their ids.
  const sweep = async () => {
    const over = [...uploads.values()].filter((upload) => !upload.streams.size && !upload.committing && now() - upload.used > most.idle);
    await Promise.all(over.map(drop));
    return over.map((upload) => upload.id);
  };
  const swept = () => {
    timer ??= setInterval(() => void sweep(), SWEEP_EVERY);
    timer.unref?.();
    return sweep();
  };

  return Object.freeze({
    /**
     * Host `host`'s plan `body` (checkSnapshotPlan's): { ok: true, upload, missing (the hashes of its objects to send, sorted: none
     * the host holds already), bytes (theirs), expires } or { ok: false, reason (checkSnapshotPlan's, "too-large" past the host's
     * quota, "busy" past its uploads or bytes at once), detail }.
     */
    async begin(host, body) {
      await swept();
      const plan = checkSnapshotPlan(body);
      if (!plan.ok) return no(plan.reason, plan.detail);
      if (plan.size > store.quota) return no("too-large", "past the quota");
      if (mine(host).length >= most.uploads) return no("busy", `${most.uploads} uploads of a host at once`);
      const held = await store.heldObjects(host);
      const missing = plan.objects.filter(({ sha256 }) => !held.has(sha256));
      const bytes = missing.reduce((sum, { size }) => sum + size, 0);
      // (Asked again: another of the host's may have begun while its objects were read.)
      if (mine(host).length >= most.uploads) return no("busy", `${most.uploads} uploads of a host at once`);
      if (bytesOf(host) + bytes > most.bytes) return no("busy", `${most.bytes} bytes of a host's uploads at once`);
      const id = randomBytes(16).toString("hex");
      const upload = { id, host, plan, sizes: new Map(plan.objects.map(({ sha256, size }) => [sha256, size])), missing: new Set(missing.map(({ sha256 }) => sha256)), bytes, used: now(), streams: new Map(), committing: false, forgotten: false };
      uploads.set(id, upload);
      return { ok: true, upload: id, missing: missingOf(upload), bytes, expires: expires(upload) };
    },
    /**
     * Object `sha256` of host `host`'s upload `id`, its bytes those of `stream` (a request's body; `said`, its Content-Length, or
     * null for none): { ok: true, object, size, missing (what is left), already? (it came in before: nothing read) } or { ok: false,
     * reason: "missing" (no such upload of the host's, no such object of it, or the upload let go while it came in) | "busy" (it is
     * coming in already; the host's parts at once) | "too-large" | "size" | "digest" | "aborted" (the asker went) }. `unread`
     * says that the stream was not read to its end (its asker answered before: the rest to be read away).
     */
    async receive(host, id, sha256, stream, { said = null } = {}) {
      await swept();
      const upload = live(host, id);
      if (!upload) return no("missing", "no such upload", { unread: true });
      const size = upload.sizes.get(sha256);
      if (size === undefined) return no("missing", "no such object in the upload", { unread: true });
      if (!upload.missing.has(sha256)) return { ok: true, object: sha256, size, missing: missingOf(upload), already: true, unread: true };
      if (upload.committing) return no("busy", "the upload is being committed", { unread: true });
      if (upload.streams.has(sha256)) return no("busy", "that object is coming in already", { unread: true });
      if (streamsOf(host) >= most.streams) return no("busy", `${most.streams} objects of a host coming in at once`, { unread: true });
      if (said !== null && said > size) return no("too-large", `${size} bytes`, { unread: true });
      if (said !== null && said < size) return no("size", `${size} bytes`, { unread: true });
      const abort = new AbortController();
      const put = store.putStreamed(stream, { sha256, size, upload: id, signal: abort.signal });
      upload.streams.set(sha256, { abort, settled: put.then(() => {}, () => {}) });
      upload.used = now();
      let done;
      try {
        done = await put;
      } finally {
        upload.streams.delete(sha256);
        upload.used = now();
      }
      // (Let go while it came in: by its host, its time, its host's removal. Nothing of it is kept.)
      if (uploads.get(id) !== upload) {
        await store.dropStaged(id).catch(() => {});
        return no("missing", "the upload was let go", { unread: !done.ok });
      }
      if (!done.ok) return no(done.reason, done.reason === "aborted" ? "" : `${size} bytes of that hash`, { unread: done.reason === "too-large" || done.reason === "aborted" });
      upload.missing.delete(sha256);
      return { ok: true, object: sha256, size, missing: missingOf(upload) };
    },
    /**
     * Host `host`'s upload `id` committed (the store's commit): its answer ({ ok: true, id, manifest, added }), the upload gone; or
     * { ok: false, reason: "incomplete", missing } (the upload kept, its objects still to send among them one the host held as it
     * began and holds no more) | "busy" (a part still coming in, or being committed) | "missing" | the store's refusal (the upload gone).
     */
    async commit(host, id) {
      await swept();
      const upload = live(host, id);
      if (!upload) return no("missing", "no such upload");
      if (upload.streams.size) return no("busy", "objects of it are still coming in", { missing: missingOf(upload) });
      if (upload.committing) return no("busy", "the upload is being committed");
      upload.committing = true;
      upload.used = now();
      let done;
      try {
        done = await store.commit(upload.plan, { host, upload: id });
      } catch (error) {
        upload.committing = false;
        if (upload.forgotten) await drop(upload);
        throw error;
      }
      upload.committing = false;
      upload.used = now();
      if (!done.ok && done.reason === "incomplete" && !upload.forgotten) {
        for (const sha256 of done.missing) {
          if (!upload.missing.has(sha256)) upload.bytes += upload.sizes.get(sha256) ?? 0;
          upload.missing.add(sha256);
        }
        return no("incomplete", "objects of it to send", { missing: missingOf(upload) });
      }
      await drop(upload);
      if (upload.forgotten) return no("missing", "the host was removed");
      return done;
    },
    /** Host `host`'s upload `id` let go: { ok: true } or { ok: false, reason: "missing" | "busy" (being committed) }. */
    async cancel(host, id) {
      await swept();
      const upload = live(host, id);
      if (!upload) return no("missing", "no such upload");
      if (upload.committing) return no("busy", "the upload is being committed");
      await drop(upload);
      return { ok: true };
    },
    /** Host `host` removed: each of its uploads let go (one being committed as that ends). Their ids. */
    async forget(host) {
      const gone = mine(host);
      for (const upload of gone) upload.forgotten = true;
      await Promise.all(gone.filter((upload) => !upload.committing).map(drop));
      return gone.map((upload) => upload.id);
    },
    /** The uploads left unused past their time let go: their ids. */
    sweep,
    /** Host `host`'s uploads: [{ upload, missing (how many objects), bytes, coming (parts coming in), expires }]. */
    list: (host) => mine(host).map((upload) => ({ upload: upload.id, missing: upload.missing.size, bytes: upload.bytes, coming: upload.streams.size, expires: expires(upload) })),
    /** Every upload let go (a server closing). */
    async close() {
      clearInterval(timer);
      timer = null;
      await Promise.all([...uploads.values()].map(drop));
    },
  });
}

import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { SNAPSHOT_QUOTA, checkSnapshot, claimedManifest, isSha256, liveObjects, readManifest, sha256Of, snapshotObject, snapshotPictureProblem, snapshotTakesText } from "../core/snapshots.mjs";
import { JPEG_MOST } from "../shared/image-size.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { STRICT_UTF8, strictText } from "../shared/text-units.mjs";
import { LOCAL_HOST, isHostId } from "./host-registry.mjs";

// The snapshots the hosts handed Gallery (docs/embed.md; the contract: src/core/snapshots.mjs), kept
// in the data folder:
//   <data>/snapshots/objects/<sha256>       each object (a source's bytes, a picture's) once, by its content
//   <data>/snapshots/manifests/<id>.json    each snapshot's manifest: what it is, never written again
//   <data>/snapshots/claims/<host id>.json  what one host holds of them (its claim): { "v": 1, "host", "snapshots": { [id]:
//                                           { "used": "<ISO time>", "revoked": [path…] } }, "evicted": { [id]: "<ISO time>" } }
//   <data>/snapshots/uploads/<upload>/      an upload's objects as they came in (./host-upload.mjs), each <sha256> once its bytes
//                                           were that hash's, moved among the objects as it is committed; nothing reads them else
// A snapshot's bytes are never changed: a bundle handed in again is the same snapshot (its id the hash of what names it), and
// two hosts that hand in the same one hold the one copy of it. What a host may read, and what it withdraws, is by its own
// claim alone: a snapshot it never handed in is "missing" to it whoever else holds it, and each function below is asked by one
// host (`host`, the built-in one by default: ./host-registry.mjs) and changes that host's claim and no other.
// A host's revoke withdraws a file of one snapshot of its own (its path then answers "revoked", whatever object of the same
// content another snapshot holds), every file of one content (`object`: each of its snapshots' paths of it), or a snapshot whole
// (its claim of it gone: "missing"). Handing a bundle in again grants its files again to the host that does: its word, both ways.
// What no host's claim holds any more (a manifest, an object) is deleted then and there. The claim of a host registered no more (a
// server stopped halfway through its removal, a disk that would not let its file go) goes at the first put of a run, where the
// registry could be read: nobody could withdraw what it holds.
// Past the quota (SNAPSHOT_QUOTA, 1 GB of objects) one host's snapshots used longest ago go, never the one just handed in and
// never another host's: each host has the quota to itself. One that went is "evicted" to its host, which hands it in again.
// Every object read is hashed again: a file of the store changed on the disk is no object of it ("missing").
// The claims are read once and kept in memory, written through: one server has the data folder (docs/internals.md "Single
// service"). A change is written first and taken after, so that a withdrawal that could not be kept is answered as an error and
// never as done.
// An upload (a bundle too large to hand in at once: ./host-upload.mjs) hands its objects in one at a time, streamed (putStreamed):
// each written beside its upload's other ones as it comes, hashed and counted as it does, never held in memory whole; kept only as
// the hash it said, then moved among the objects as the upload is committed (commit, in turn with every change: so that no cleaning
// deletes an object of an upload not yet a snapshot's, the uploads' are none of the objects until then). A run's first upload
// clears what the last left there (an upload lives in memory alone).
// No route of Gallery's main server serves any of it: what serves a snapshot's page and pictures is the embedding's own
// source (its capability's address), which reads them here.

const ID = /^[0-9a-f]{64}$/;
// A claim's time of use is written at most this often (ms): reading a snapshot's pictures one after another writes it once.
const TOUCH_EVERY = 60_000;
// The snapshots let go for the quota that a host's claim remembers: past it the ones let go longest ago are "missing".
const EVICTED_MOST = 2000;
// An upload's id (./host-upload.mjs): the name of its folder.
const UPLOAD = /^[0-9a-f]{32}$/;

/**
 * The store of the data folder `data` (src/shared/gallery-paths.mjs dataDirectory by default): { put, state, manifest, source,
 * range (a part of a source), object, revoke, forget, claimed, usage, clean, settled; an upload's putStreamed, commit, dropStaged, heldObjects; folder, quota }.
 * `quota`: the bytes of objects one host holds at most; `now()`: the
 * clock its times of use go by; `registered()`: the ids of the hosts registered (./host-registry.mjs ids), null for not known.
 */
export function createSnapshotStore({ data = dataDirectory(), quota = SNAPSHOT_QUOTA, now = () => Date.now(), registered = async () => null } = {}) {
  const top = path.join(data, "snapshots");
  const objects = path.join(top, "objects");
  const manifests = path.join(top, "manifests");
  const claimsFolder = path.join(top, "claims");
  const objectFile = (sha256) => path.join(objects, sha256);
  const manifestFile = (id) => path.join(manifests, `${id}.json`);
  const claimsFile = (host) => path.join(claimsFolder, `${host}.json`);
  const uploadsFolder = path.join(top, "uploads");
  const stagedFolder = (upload) => path.join(uploadsFolder, upload);
  const claims = new Map(); // host id -> { snapshots: Map(id -> { used (ms), revoked: [path…] }), evicted: Map(id -> ms) }
  const touched = new Map(); // "<host id> <snapshot id>" -> when its time of use was last written
  const removed = new Set(); // hosts forgotten: what was still being handed in for one is not kept (its id is never another's)
  let loaded = null;
  let swept = false;
  let staging = null; // what the last run left of its uploads, cleared once before this run's first object is written

  // One change at a time (a put, a revoke, a cleaning): what each reads of the folder is what it leaves.
  let tail = Promise.resolve();
  const serial = (run) => {
    const done = tail.then(run);
    tail = done.catch(() => {});
    return done;
  };
  const asked = (host) => {
    if (!isHostId(host)) throw new Error("the snapshots are a host's");
    return host;
  };

  // A file of the store's own written whole or not at all: written beside, then renamed over (no user's file: the
  // DocumentService's writeWhole is another).
  const writeKept = async (file, bytes) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await fs.writeFile(temporary, bytes);
      await fs.rename(temporary, file);
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      throw error;
    }
  };
  // The manifest of snapshot `id` as it was kept, or null: none, or a file that is no manifest of that id. With `sure`, one that is
  // there and cannot be read (the disk's refusal) is an error.
  const readKept = async (id, { sure = false } = {}) => {
    if (!ID.test(String(id ?? ""))) return null;
    const text = await fs.readFile(manifestFile(id), "utf8").catch((error) => {
      if (sure && error.code !== "ENOENT") throw error;
      return null;
    });
    if (text === null) return null;
    try {
      const manifest = readManifest(JSON.parse(text));
      return manifest?.id === id ? manifest : null;
    } catch {
      return null;
    }
  };
  // The bytes of object `sha256` when they are still that object's, else null.
  const readObject = async (sha256) => {
    if (!isSha256(sha256)) return null;
    const bytes = await fs.readFile(objectFile(sha256)).catch(() => null);
    return bytes && sha256Of(bytes) === sha256 ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  };

  // ---------- the claims ----------

  const none = () => ({ snapshots: new Map(), evicted: new Map() });
  const timeOf = (value) => {
    const at = typeof value === "string" ? Date.parse(value) : NaN;
    return Number.isFinite(at) ? at : 0;
  };
  // A claim's file as it was kept, or none of it for one that is no such claim (cut short, changed by hand, another host's): what
  // it does not say the host holds, the host does not.
  const claimOf = (host, text) => {
    const claim = none();
    let value = null;
    try {
      value = JSON.parse(text);
    } catch {}
    if (value?.v !== 1 || value.host !== host) return claim;
    for (const [id, each] of Object.entries(value.snapshots ?? {})) {
      if (ID.test(id) && Array.isArray(each?.revoked) && each.revoked.every((key) => typeof key === "string")) claim.snapshots.set(id, { used: timeOf(each.used), revoked: each.revoked });
    }
    for (const [id, at] of Object.entries(value.evicted ?? {})) if (ID.test(id) && !claim.snapshots.has(id)) claim.evicted.set(id, timeOf(at));
    return claim;
  };
  // Every host's claim read, once. A file that is there and cannot be read (the disk's refusal) is an error, never no claim: what
  // it holds would be deleted as held by none.
  const load = () => (loaded ??= (async () => {
    const names = await fs.readdir(claimsFolder).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const read = [];
    for (const name of names) {
      const host = name.endsWith(".json") ? name.slice(0, -5) : "";
      if (isHostId(host)) read.push([host, claimOf(host, await fs.readFile(claimsFile(host), "utf8"))]);
    }
    for (const [host, claim] of read) claims.set(host, claim);
  })().catch((error) => {
    loaded = null;
    throw error;
  }));
  const claim = (host) => claims.get(host) ?? none();
  // Host `host`'s claim changed (in turn: the caller's serial): `edit(next)` on a copy, written (to the disk itself, but for a
  // time of use: `sync`), then taken.
  const change = async (host, edit, { sync = true } = {}) => {
    const before = claim(host);
    const next = { snapshots: new Map([...before.snapshots].map(([id, each]) => [id, { ...each }])), evicted: new Map(before.evicted) };
    edit(next);
    if (next.evicted.size > EVICTED_MOST) next.evicted = new Map([...next.evicted].sort((a, b) => b[1] - a[1]).slice(0, EVICTED_MOST));
    const iso = (at) => new Date(at).toISOString();
    await fs.mkdir(claimsFolder, { recursive: true });
    await writeAtomic(claimsFile(host), `${JSON.stringify({
      v: 1, host,
      snapshots: Object.fromEntries([...next.snapshots].map(([id, each]) => [id, { used: iso(each.used), revoked: each.revoked }])),
      evicted: Object.fromEntries([...next.evicted].map(([id, at]) => [id, iso(at)])),
    }, null, 2)}\n`, { sync });
    claims.set(host, next);
  };
  // Snapshot `id` as host `host` holds it: its manifest with what that host withdrew of it, or null for one it does not hold.
  const heldBy = async (host, id) => {
    await load();
    const mine = claim(host).snapshots.get(id);
    const manifest = mine ? await readKept(id) : null;
    // (Read again: the claim may have changed while the manifest was read.)
    const still = manifest ? claim(host).snapshots.get(id) : null;
    return still ? claimedManifest(manifest, still.revoked) : null;
  };
  const why = (host, id) => (claim(host).evicted.has(id) ? "evicted" : "missing");
  const touch = (host, id) => {
    const at = now();
    const key = `${host} ${id}`;
    if (at - (touched.get(key) ?? -Infinity) < TOUCH_EVERY) return;
    touched.set(key, at);
    void serial(async () => {
      const mine = claim(host).snapshots.get(id);
      if (mine && mine.used < at) await change(host, (next) => { next.snapshots.get(id).used = at; }, { sync: false });
    }).catch(() => {});
  };
  // Every snapshot of host `host`: [{ id, used, manifest (as it holds it, or null for one not readable) }].
  const listOf = async (host, options = {}) => {
    const all = [];
    for (const [id, mine] of claim(host).snapshots) {
      const manifest = await readKept(id, options);
      all.push({ id, used: mine.used, manifest: manifest ? claimedManifest(manifest, mine.revoked) : null });
    }
    return all;
  };
  // The objects of snapshots `list` still held: their hashes -> { size, held (by how many of them) }.
  const objectsOf = (list) => {
    const held = new Map();
    for (const { manifest } of list) {
      if (!manifest) continue;
      const sizes = new Map([[manifest.source.sha256, manifest.source.size], ...Object.values(manifest.resources).map((entry) => [entry.sha256, entry.size])]);
      for (const sha256 of liveObjects(manifest)) {
        const entry = held.get(sha256);
        if (entry) entry.held++;
        else held.set(sha256, { size: sizes.get(sha256) ?? 0, held: 1 });
      }
    }
    return held;
  };

  // ---------- what nobody holds ----------

  // Every manifest no host claims deleted, and every object no host's claim holds (with a write left half done beside them). Where
  // a claimed manifest cannot be read now, nothing is deleted this time: what it lists would go as held by nobody.
  const collect = async () => {
    const ids = new Set();
    const wanted = new Set();
    try {
      for (const host of claims.keys()) {
        for (const { id, manifest } of await listOf(host, { sure: true })) {
          ids.add(id);
          if (manifest) for (const sha256 of liveObjects(manifest)) wanted.add(sha256);
        }
      }
    } catch {
      return;
    }
    for (const name of await fs.readdir(manifests).catch(() => [])) if (!name.endsWith(".json") || !ids.has(name.slice(0, -5))) await fs.rm(path.join(manifests, name), { force: true }).catch(() => {});
    for (const name of await fs.readdir(objects).catch(() => [])) if (!wanted.has(name)) await fs.rm(path.join(objects, name), { force: true }).catch(() => {});
  };
  // The claims of hosts registered no more dropped (their snapshots are collect's to delete). Not knowing who is registered, none.
  const dropOrphans = async () => {
    const known = await registered().catch(() => null);
    if (!known) return;
    for (const host of [...claims.keys()]) {
      if (host === LOCAL_HOST || known.has(host)) continue;
      await fs.rm(claimsFile(host), { force: true }).catch(() => {});
      claims.delete(host);
    }
  };
  // Past the quota, host `host`'s snapshots used longest ago let go (never `keep`): the ids gone.
  const cleanHost = async (host, keep = null) => {
    const list = await listOf(host);
    const held = objectsOf(list);
    let total = [...held.values()].reduce((sum, { size }) => sum + size, 0);
    const gone = [];
    for (const { id, manifest } of list.sort((a, b) => a.used - b.used || (a.id < b.id ? -1 : 1))) {
      if (total <= quota) break;
      if (id === keep) continue;
      gone.push(id);
      for (const sha256 of manifest ? liveObjects(manifest) : []) if (--held.get(sha256).held === 0) total -= held.get(sha256).size;
    }
    if (!gone.length) return gone;
    const at = now();
    await change(host, (next) => {
      for (const id of gone) {
        next.snapshots.delete(id);
        next.evicted.set(id, at);
      }
    });
    for (const id of gone) touched.delete(`${host} ${id}`);
    await collect();
    return gone;
  };

  // Manifest `manifest` kept (its objects there already) and claimed by host `host` (in turn: the caller's serial), the paths it
  // withdrew of it granted again: put's answer.
  const keep = async (host, manifest) => {
    const { id } = manifest;
    if (!(await readKept(id))) await writeKept(manifestFile(id), `${JSON.stringify(manifest, null, 2)}\n`);
    const added = !claim(host).snapshots.has(id);
    const at = now();
    await change(host, (next) => {
      next.snapshots.set(id, { used: at, revoked: [] });
      next.evicted.delete(id);
    });
    touched.set(`${host} ${id}`, at);
    await cleanHost(host, id);
    return { ok: true, id, manifest: claimedManifest(manifest), added };
  };

  // ---------- uploads ----------

  const sizeAt = async (file) => (await fs.stat(file).catch(() => null))?.size ?? null;
  // Whether the bytes of `file` read as UTF-8 (strictText's rule), read a part at a time.
  const readsAsText = async (file) => {
    const decoder = new TextDecoder("utf-8", STRICT_UTF8);
    const decodes = (chunk) => {
      try {
        if (chunk === null) decoder.decode();
        else decoder.decode(chunk, { stream: true });
        return true;
      } catch {
        return false;
      }
    };
    for await (const chunk of createReadStream(file)) if (!decodes(chunk)) return false;
    return decodes(null);
  };
  // Why the picture in `file` (of `size` bytes) is no source of a snapshot of picture format `format` named `name`, by its head
  // (src/core/snapshots.mjs snapshotPictureProblem: of its kind, within its pixels), or null.
  const pictureProblem = async (file, { format, name, size }) => {
    const handle = await fs.open(file, "r");
    try {
      const head = Buffer.alloc(Math.min(size, JPEG_MOST));
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      return snapshotPictureProblem(format, name, head.subarray(0, bytesRead), size);
    } finally {
      await handle.close().catch(() => {});
    }
  };
  // The bytes of `stream` written to `file` as they come, no more than `most` of them, each handed to `seen` first: null once its
  // end came and the file is written and closed, else why not ("too-large" past `most`, its first part not read; "aborted": the
  // stream ended before its end, was gone before it was read at all, or `signal` aborted; "error": the file could not be written,
  // the error as `failure`). The stream is paused while the file takes what it was given (so no more than a part of it is ever in
  // memory), and never destroyed: its asker is answered after.
  const written = (stream, file, most, seen, signal) => new Promise((resolve) => {
    const out = createWriteStream(file, { flags: "wx" });
    let count = 0;
    let done = false;
    let stopped = false; // destroyed by finish, its bytes not wanted
    let failure = null;
    const finish = (why) => {
      if (done) return;
      done = true;
      stopped = Boolean(why);
      stream.off("data", data);
      stream.off("end", end);
      stream.off("error", gone);
      stream.off("close", gone);
      signal?.removeEventListener("abort", gone);
      if (why) {
        stream.pause();
        out.destroy();
      } else out.end();
      out.once("close", () => resolve({ why: why ?? (failure ? "error" : null), failure }));
      if (out.closed) resolve({ why: why ?? (failure ? "error" : null), failure });
    };
    const data = (chunk) => {
      count += chunk.length;
      if (count > most) return finish("too-large");
      seen(chunk);
      if (!out.write(chunk)) stream.pause();
    };
    const end = () => finish(null);
    const gone = () => finish("aborted");
    out.on("drain", () => {
      if (!done) stream.resume();
    });
    // (Destroyed by finish while it wrote: what it says of that is no error of the disk's.)
    out.on("error", (error) => {
      if (stopped) return;
      failure ??= error;
      finish("error");
    });
    // (Gone before it was read at all: its asker went while the route still awaited, before these were listened for. Its "close"
    // or "end" was said already and is never said again: waited for, it would be a part coming in for ever.)
    if (signal?.aborted || stream.destroyed || stream.closed || stream.errored || stream.readableAborted || stream.readableEnded) return finish("aborted");
    stream.on("data", data);
    stream.once("end", end);
    stream.once("error", gone);
    stream.once("close", gone);
    signal?.addEventListener("abort", gone, { once: true });
    stream.resume();
  });

  return Object.freeze({
    /**
     * Bundle `bundle` (src/core/snapshots.mjs checkSnapshot's) kept and claimed by host `host`: { ok: true, id, manifest (as it
     * holds it), added (whether that host did not hold it before: another's holding it is not said) } or { ok: false, reason,
     * detail }. Handed in again: the same id, the paths that host withdrew granted to it again.
     */
    put: (bundle, { host = LOCAL_HOST } = {}) => {
      asked(host);
      const checked = checkSnapshot(bundle);
      if (!checked.ok) return Promise.resolve(checked);
      if (checked.size > quota) return Promise.resolve({ ok: false, reason: "too-large", detail: "past the quota" });
      return serial(async () => {
        await load();
        if (removed.has(host)) return { ok: false, reason: "missing", detail: "the host was removed" };
        // (What a server stopped halfway left, held by none or by a host that is no more: once a run.)
        if (!swept) {
          await dropOrphans();
          await collect();
        }
        swept = true;
        for (const { sha256, bytes } of checked.objects) {
          const there = await readObject(sha256);
          if (!there) await writeKept(objectFile(sha256), bytes);
        }
        return keep(host, checked.manifest);
      });
    },
    /**
     * One object of upload `upload` (./host-upload.mjs), its bytes those of `stream` (a request's body) as they come: written beside
     * that upload's others, hashed and counted as they come (no more than a part of them in memory), then kept as that hash's once
     * they are exactly `size` bytes of hash `sha256`. Resolves to { ok: true, sha256, size } or { ok: false, reason: "too-large"
     * (more bytes than `size`: the rest not read), "size" (fewer), "digest" (another hash), "aborted" (the stream went before its
     * end, even before it was read at all, or `signal` aborted) }; nothing of it is left in either case. An error of the disk is
     * thrown, the file it began removed.
     * No object of the store's is touched: the upload's become objects as it is committed (commit).
     */
    putStreamed: async (stream, { sha256, size, upload, signal = null } = {}) => {
      if (!isSha256(sha256) || !Number.isSafeInteger(size) || size < 0 || !UPLOAD.test(String(upload ?? ""))) throw new Error("an upload's object: its hash, its size and its upload's id");
      await (staging ??= fs.rm(uploadsFolder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}));
      await fs.mkdir(stagedFolder(upload), { recursive: true });
      const temporary = path.join(stagedFolder(upload), `${sha256}.${randomBytes(6).toString("hex")}.tmp`);
      const hash = createHash("sha256");
      let count = 0;
      const { why, failure } = await written(stream, temporary, size, (chunk) => {
        count += chunk.length;
        hash.update(chunk);
      }, signal);
      const reason = why ?? (count !== size ? "size" : hash.digest("hex") !== sha256 ? "digest" : null);
      if (reason) {
        await fs.rm(temporary, { force: true, maxRetries: 3 }).catch(() => {});
        if (why === "error") throw failure;
        return { ok: false, reason };
      }
      try {
        await fs.rename(temporary, path.join(stagedFolder(upload), sha256));
      } catch (error) {
        await fs.rm(temporary, { force: true, maxRetries: 3 }).catch(() => {});
        // (Its folder gone meanwhile: the upload was let go.)
        if (error.code === "ENOENT") return { ok: false, reason: "aborted" };
        throw error;
      }
      return { ok: true, sha256, size };
    },
    /**
     * Upload `upload`'s plan `plan` (src/core/snapshots.mjs checkSnapshotPlan's) made the snapshot it says and claimed by host
     * `host`, in turn with every change: each of its objects the upload holds moved among the store's (one that is there already
     * stays one: two hosts that sent the same bytes hold the one copy), each other one taken where that host holds it already (never
     * another host's), its source read again as UTF-8; nothing moved unless all of it is there; then as put. Resolves to put's
     * answer, or { ok: false, reason: "incomplete", missing (the hashes of its objects neither the upload nor that host holds: to be
     * sent, then committed again) } | { reason: "unsupported" (its source not UTF-8) } | { reason: "missing" (the host removed) }.
     */
    commit: (plan, { host = LOCAL_HOST, upload } = {}) => {
      asked(host);
      if (!plan?.ok || !UPLOAD.test(String(upload ?? ""))) throw new Error("an upload's plan and its id");
      return serial(async () => {
        await load();
        if (removed.has(host)) return { ok: false, reason: "missing", detail: "the host was removed" };
        if (!swept) {
          await dropOrphans();
          await collect();
        }
        swept = true;
        // Where each object is: the upload's (moved as it is committed), the host's own already (a live path of one of its
        // snapshots), or neither. One the store holds for another host alone is neither: a host that names a hash it never sent
        // gets nothing of another's bytes, nor learns that another has them. Nothing is moved before all of them are there and the
        // source reads: an object moved for a commit that did not happen would be nobody's, and the next cleaning's to delete.
        const held = objectsOf(await listOf(host, { sure: true }));
        const moves = [];
        const missing = [];
        for (const { sha256, size } of plan.objects) {
          const staged = path.join(stagedFolder(upload), sha256);
          if ((await sizeAt(staged)) === size) moves.push({ staged, sha256, size });
          else if (!held.has(sha256) || (await sizeAt(objectFile(sha256))) !== size) missing.push(sha256);
        }
        if (missing.length) return { ok: false, reason: "incomplete", missing: missing.sort() };
        const { sha256: source } = plan.manifest.source;
        const sourceFile = moves.find((move) => move.sha256 === source)?.staged ?? objectFile(source);
        // (A text's source read as UTF-8; a picture's held to its kind and its pixels by its head.)
        if (snapshotTakesText(plan.manifest.format)) {
          if (!(await readsAsText(sourceFile))) return { ok: false, reason: "unsupported", detail: "the source is not UTF-8" };
        } else {
          const wrong = await pictureProblem(sourceFile, { format: plan.manifest.format, name: plan.manifest.path, size: plan.manifest.source.size });
          if (wrong) return { ok: false, reason: wrong.reason, detail: wrong.detail };
        }
        try {
          await fs.mkdir(objects, { recursive: true });
          for (const { staged, sha256, size } of moves) {
            try {
              await fs.rename(staged, objectFile(sha256));
            } catch (error) {
              // (The one there kept open by a reader on a disk that will not replace it: the same bytes by their hash.)
              if ((await sizeAt(objectFile(sha256))) !== size) throw error;
            }
          }
          return await keep(host, plan.manifest);
        } catch (error) {
          // (Moved among the objects and then not claimed: none of them kept as anyone's.)
          await collect().catch(() => {});
          throw error;
        }
      });
    },
    /** What upload `upload` holds, removed (its objects that came in and were not committed). */
    dropStaged: async (upload) => {
      if (!UPLOAD.test(String(upload ?? ""))) throw new Error("an upload's id");
      await fs.rm(stagedFolder(upload), { recursive: true, force: true, maxRetries: 3 });
    },
    /** The objects host `host` holds (of its snapshots' live paths): a Set of their hashes, what an upload of its need not send. */
    heldObjects: async (host = LOCAL_HOST) => {
      asked(host);
      await load();
      return new Set(objectsOf(await listOf(host)).keys());
    },
    /** What snapshot `id` is to host `host`: "held", "evicted" (let go for the quota) or "missing". Its time of use stays. */
    state: async (id, { host = LOCAL_HOST } = {}) => ((await heldBy(asked(host), id)) ? "held" : why(host, id)),
    /** The manifest of snapshot `id` as host `host` holds it, or null (none of its, withdrawn whole, let go). Its time of use moves. */
    manifest: async (id, { host = LOCAL_HOST } = {}) => {
      const manifest = await heldBy(asked(host), id);
      if (manifest) touch(host, id);
      return manifest;
    },
    /**
     * Snapshot `id`'s document for host `host`: { ok: true, manifest, text (its source, its BOM kept; a picture's null), bytes } or
     * { ok: false, reason: "missing" (none of that host's, or its source's object gone or changed on the disk) | "evicted" }.
     */
    source: async (id, { host = LOCAL_HOST } = {}) => {
      const manifest = await heldBy(asked(host), id);
      if (!manifest) return { ok: false, reason: why(host, id) };
      const bytes = await readObject(manifest.source.sha256);
      // (Withdrawn while it was read: not handed out after the host was told it was.)
      if (!claim(host).snapshots.has(id)) return { ok: false, reason: why(host, id) };
      if (!bytes) return { ok: false, reason: "missing" };
      touch(host, id);
      return { ok: true, manifest, bytes, text: snapshotTakesText(manifest.format) ? strictText(bytes) : null };
    },
    /**
     * Bytes `start` to `end` of snapshot `id`'s source as host `host` holds it (a window of a large text: src/server/embed-window.mjs),
     * read off the disk, never the whole object: { ok: true, bytes, size, stamp } or { ok: false, reason: "missing" | "evicted" }.
     * Not hashed again as `source` is (a part cannot be): its object's size held to the manifest's, `stamp` its file's time of change,
     * so that whoever reads it by parts hashes the whole once (each part in turn) and takes another stamp for a file changed since.
     */
    range: async (id, start, end, { host = LOCAL_HOST } = {}) => {
      const manifest = await heldBy(asked(host), id);
      if (!manifest) return { ok: false, reason: why(host, id) };
      const size = manifest.source.size;
      const from = Math.min(size, Math.max(0, Number.isFinite(start) ? Math.floor(start) : 0));
      const to = Math.min(size, Math.max(from, Number.isFinite(end) ? Math.floor(end) : size));
      let handle = null;
      try {
        handle = await fs.open(objectFile(manifest.source.sha256), "r");
        const stat = await handle.stat();
        if (stat.size !== size) return { ok: false, reason: "missing" };
        const bytes = Buffer.alloc(to - from);
        let read = 0;
        while (read < bytes.length) {
          const { bytesRead } = await handle.read(bytes, read, bytes.length - read, from + read);
          if (!bytesRead) break;
          read += bytesRead;
        }
        if (read !== bytes.length) return { ok: false, reason: "missing" };
        // (Withdrawn while it was read: not handed out after the host was told it was.)
        if (!claim(host).snapshots.has(id)) return { ok: false, reason: why(host, id) };
        touch(host, id);
        return { ok: true, bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), size, stamp: stat.mtimeMs };
      } catch {
        return { ok: false, reason: "missing" };
      } finally {
        await handle?.close().catch(() => {});
      }
    },
    /**
     * The file at path `relative` of snapshot `id` (exactly as its manifest lists it) as host `host` holds it, for `purpose` (a
     * picture by default): { ok: true, path, sha256, type, bytes } or { ok: false, reason: "revoked" | "missing" | "evicted" |
     * "type" }. Only ever that snapshot's own object for that path: never another's of the same name, never a file of a disk.
     */
    object: async (id, relative, { host = LOCAL_HOST, ...options } = {}) => {
      const manifest = await heldBy(asked(host), id);
      if (!manifest) return { ok: false, reason: why(host, id) };
      const found = snapshotObject(manifest, relative, options);
      if (!found.ok) return found;
      const bytes = await readObject(found.sha256);
      const still = claim(host).snapshots.get(id);
      if (!still) return { ok: false, reason: why(host, id) };
      if (still.revoked.includes(found.path)) return { ok: false, reason: "revoked" };
      if (!bytes) return { ok: false, reason: "missing" };
      touch(host, id);
      return { ...found, bytes };
    },
    /**
     * Host `host`'s withdrawal, of what it holds alone: `{ id }` the snapshot whole; `{ id, path }` its file at that path (its
     * document's path: the snapshot whole); `{ object }` each of its snapshots' file of that content (a snapshot whose document it
     * is: whole). Resolves to { ok: true, snapshots (the ids withdrawn whole), paths ([{ id, path }] withdrawn), objects (the
     * hashes that host holds no more: deleted too, unless another host holds them, which is not said) } or { ok: false, reason:
     * "missing" } for nothing of the kind held by it.
     */
    revoke: ({ id = null, path: relative = null, object = null } = {}, { host = LOCAL_HOST } = {}) => {
      asked(host);
      return serial(async () => {
        await load();
        const whole = [];
        const paths = [];
        const before = await listOf(host);
        if (object !== null) {
          if (!isSha256(object)) return { ok: false, reason: "missing" };
          for (const { manifest } of before) {
            if (!manifest) continue;
            if (manifest.source.sha256 === object) whole.push(manifest.id);
            else for (const [key, entry] of Object.entries(manifest.resources)) if (entry.sha256 === object && !manifest.revoked.includes(key)) paths.push({ id: manifest.id, path: key });
          }
          if (!whole.length && !paths.length) return { ok: false, reason: "missing" };
        } else {
          const mine = before.find((each) => each.id === id);
          if (!mine) return { ok: false, reason: "missing" };
          if (relative === null || relative === mine.manifest?.path) whole.push(id);
          else if (!mine.manifest || !Object.hasOwn(mine.manifest.resources, relative)) return { ok: false, reason: "missing" };
          else if (!mine.manifest.revoked.includes(relative)) paths.push({ id, path: relative });
        }
        if (!whole.length && !paths.length) return { ok: true, snapshots: [], paths: [], objects: [] };
        // (A withdrawal is no use of the snapshot: its time of use stays what it was.)
        await change(host, (next) => {
          for (const gone of whole) next.snapshots.delete(gone);
          for (const each of paths) {
            const mine = next.snapshots.get(each.id);
            mine.revoked = [...new Set([...mine.revoked, each.path])].sort();
          }
        });
        for (const gone of whole) touched.delete(`${host} ${gone}`);
        const after = objectsOf(await listOf(host));
        const letGo = [...objectsOf(before).keys()].filter((sha256) => !after.has(sha256)).sort();
        await collect();
        return { ok: true, snapshots: whole, paths, objects: letGo };
      });
    },
    /** Host `host` removed: its claim gone, what it alone held deleted, and nothing kept for it again. How many snapshots it held. */
    forget: (host) => {
      if (asked(host) === LOCAL_HOST) throw new Error("the built-in host is never removed");
      removed.add(host);
      return serial(async () => {
        await load();
        const held = claim(host).snapshots.size;
        // (A file that will not go now names a host that is no more: nothing reads it as another's.)
        await fs.rm(claimsFile(host), { force: true }).catch(() => {});
        claims.delete(host);
        for (const key of touched.keys()) if (key.startsWith(`${host} `)) touched.delete(key);
        await collect();
        return held;
      });
    },
    /** The ids of the snapshots host `host` holds. */
    claimed: async (host = LOCAL_HOST) => {
      await load();
      return [...claim(asked(host)).snapshots.keys()];
    },
    /** What the store holds, of every host: { bytes (of its objects), objects, manifests }. */
    usage: async () => {
      let bytes = 0;
      const names = (await fs.readdir(objects).catch(() => [])).filter(isSha256);
      for (const name of names) bytes += (await fs.stat(objectFile(name)).catch(() => null))?.size ?? 0;
      return { bytes, objects: names.length, manifests: (await fs.readdir(manifests).catch(() => [])).filter((name) => name.endsWith(".json") && ID.test(name.slice(0, -5))).length };
    },
    /** Each host's snapshots past its quota let go (the ones used longest ago first): the ids gone. */
    clean: () => serial(async () => {
      await load();
      const gone = [];
      for (const host of [...claims.keys()]) gone.push(...(await cleanHost(host)));
      return gone;
    }),
    /** Resolves once everything asked of it so far is written (a server closing waits for it). */
    settled: () => tail,
    /** The store's folder (<data>/snapshots). */
    folder: top,
    /** The bytes of objects one host holds at most. */
    quota,
  });
}

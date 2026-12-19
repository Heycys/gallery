import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { makePlace } from "../core/documents/place.mjs";
import { statePaths } from "../core/documents/state.mjs";
import { isFileId } from "../core/ids.mjs";
import { resolveResource } from "../core/resources.mjs";
import { diskFiles } from "../shared/disk-files.mjs";
import { EMBED_STREAM_GONE } from "../shared/embed.mjs";
import { internalPlace } from "../shared/folders.mjs";
import { EMBED_BUILT, EMBED_LIMITS } from "../shared/host-capabilities.mjs";
import { inLanguage, t } from "../shared/i18n/index.mjs";
import { mediaTypeOf } from "../shared/media.mjs";
import { answerFile } from "./file-answer.mjs";
import { errorCode, redactLine } from "./host-grants.mjs";
import { acceptSocket, refuseUpgrade } from "./push-socket.mjs";

// A file Gallery opens in a host's panel (docs/folders.md "A file in the embed"; the multi-host plan's 3.4, 3.6 and 3.7, H14): a host
// grants one absolute path (and a root it may not leave), Gallery opens it by its own rules and the panel shows and edits it there.
//   - the grant (resolveFile): the path's real file, inside the real root it names (by default the file's own folder), never one of
//     Gallery's own (its data folder, its asset folder: shared/folders.mjs internalPlace); found in the registered folder that holds
//     it (that folder's runtime, `locate`), else opened by itself (projects.mjs openLooseFile: it shows in the sidebar as one);
//     a format the embed edits or shows as text alone (EMBED_BUILT.file); the grant then names it by its file id
//     ({ provider: "file", id }), its scope the project id of the folder that holds it, never the runtime it was found by: each
//     read, edit and stream asks the opener for that folder's runtime then (projects.mjs resolveFolder: the live one, made again
//     after the one of the grant's making was closed: idle, its folder removed and added back, a stale one replaced; none, missing);
//   - its content source (fileContent): its words read by the runtime's own handlers (folder-runtime.mjs embedText: the folder's
//     text page's read, the source view's for a Markdown, a CSV, a JSONL), the version the DocumentService says of those very bytes,
//     its pictures resolved by the ResourceResolver at the file's place with its root the narrower of the grant's and the folder's
//     (one past it: none, 404), sent as file-answer.mjs sends a file (its tag, a range); told of each version of the file its page
//     would hear (the runtime's announcer: a file being written is told once it is whole and quiet); a file past 2 MB and up to
//     20 MB (the embed's windowed page) never read whole: its meta its bytes' hash, its bytes read a part at a time off the disk;
//   - its page's own requests (createFileRoutes: /e/<capability>/edit, read, events), the page's fetch of its own origin alone:
//     an edit is the runtime's text-edit or source-edit of the granted file id alone (another's: 403), the DocumentService's commit
//     (a request id sent again is answered by its receipt, never written twice; its version checked; a version kept of each write),
//     of the panel that writes the document alone: of one host, one workspace and one file id, the panel first made with edit is
//     its writer, any other is answered 409 not-writer until the host hands writing over (POST /__gallery/host/v2/writer); its
//     stream (a WebSocket the page opens, ./push-socket.mjs: never one of the six connections a browser keeps to the page's
//     origin) says each version (`changed <hash>`) and whether the panel writes (`writer 1`, `writer 0`); a panel whose page
//     is the windowed one reads and writes nothing through them (409 too-large);
//   - what became of an edit a panel sent, by its request's id (createFileRoutes' receipt, H16: POST /__gallery/host/v2/receipt):
//     the route's book of the edits it took (pending while written, then the DocumentService's answer), kept past the grant's end
//     (a revoke with a batch out), else the DocumentService's own receipt of the file kept on disk (a server started again);
//   - a writer whose page has been gone WRITER_GRACE (none of its streams open: the host's page crashed, its frame taken away, the
//     panel never disposed) writes no more: the next panel of the document whose page is open does, told so (H16).
// Nothing of a file's path or its words is ever written in the log (redactLine, errorCode).

/** The bytes of a page's request of its file's routes at most (folder-text.mjs TEXT_BODY's). */
export const FILE_BODY_MOST = 8 * 1024 * 1024;
const PATH_MOST = 4096;
const PICTURE_MOST = 64 * 1024 * 1024;
const BUSY_TRIES = 6;
const BUSY_WAIT = 150;
const HASH_PART = 1 << 20; // bytes of a large file read at a time to hash it
/** How long a writer's page may be gone (no stream of it open) and its panel still write the document (ms; H16: a host's crash). */
export const WRITER_GRACE = 5000;
/** How many edits' answers the routes keep by their request's id (H16: the host's receipt), and for how long (ms). */
export const RECEIPTS_BOOK = 1024;
export const BOOK_FOR = 6 * 60 * 60 * 1000;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
// (Refusals a page sends its batch again after, the same id: nothing of it taken.)
const SENT_AGAIN = new Set(["busy", "held"]);
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const sha256Of = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
const posix = (relative) => relative.split(path.sep).join("/");
// Whether `target` is `root` or below it (a Windows path of another case the same: path.relative folds it there).
const within = (root, target) => {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};
const below = (root, target) => within(root, target) && path.relative(root, target) !== "";
const realOf = (value) => fs.realpath(value).catch(() => null);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a host's grant names of a file (`doc`: { provider: "file", path, root? }, both absolute), checked: { path, root } or { wrong }. */
export function fileDocAsked(doc) {
  const absolute = (value) => typeof value === "string" && value.length >= 1 && value.length <= PATH_MOST && !/[\u0000-\u001f\u007f]/.test(value) && path.isAbsolute(value);
  if (!plain(doc) || doc.provider !== "file") return { wrong: "doc: { provider: \"file\", path, root? }" };
  if (!absolute(doc.path)) return { wrong: "doc.path: the file's absolute path" };
  if (doc.root !== undefined && doc.root !== null && !absolute(doc.root)) return { wrong: "doc.root: an absolute path of a folder" };
  return { path: path.resolve(doc.path), root: doc.root ? path.resolve(doc.root) : null };
}

/**
 * The file `asked` (fileDocAsked's) as Gallery opens it, by `opener`: { placeOf(real) (the registered folder holding it: { folder,
 * relative } or null), folder(id) (a folder's runtime by its project id, or null), openLoose({ path }) ([status, answer]: a file
 * opened by itself), internal(real) (whether it is one of Gallery's own: internalPlace by default) }. { ok: true, scope: { fileId,
 * folder (the project id of the runtime that holds it), root (the grant's, real), file (its real path), format, runtimeOf() (the
 * runtime that holds it now: runtimeOf below) } } or { ok: false, status, reason, detail }.
 */
export async function resolveFile(asked, opener) {
  const no = (status, reason, detail = "") => ({ ok: false, status, reason, detail });
  const real = await realOf(asked.path);
  const stat = real ? await fs.stat(real).catch(() => null) : null;
  if (!stat?.isFile()) return no(404, "missing", "no such file");
  const root = asked.root ? await realOf(asked.root) : path.dirname(real);
  if (!root || !(await fs.stat(root).then((each) => each.isDirectory(), () => false))) return no(404, "missing", "no such root");
  if (!below(root, real)) return no(400, "root", "the file is not inside its root");
  if ((opener.internal ?? ((target) => internalPlace(target, { file: true })))(real)) return no(403, "internal", "a file of Gallery's own");
  let runtime = null;
  let fileId = null;
  let folder = null;
  const placed = opener.placeOf(real);
  if (placed) {
    folder = placed.folder;
    runtime = await opener.folder(placed.folder);
    if (!runtime) return no(404, "missing", "its folder is not open");
    await runtime.ready;
    const [status, answer] = await runtime.ask("/__gallery/folder/locate", { path: placed.relative });
    if (status !== 200 || !answer?.ok) return no(status === 415 ? 415 : status === 404 ? 404 : 409, status === 415 ? "unsupported" : answer?.reason ?? "missing", "");
    fileId = answer.doc?.id ?? null;
  } else {
    const [status, answer] = await opener.openLoose({ path: real });
    if (status !== 200 || !answer?.ok) return no(status === 409 && answer?.reason === "preference" ? 403 : status === 409 && answer?.reason === "internal" ? 403 : status === 400 ? 415 : status, status === 400 ? "unsupported" : answer?.reason === "preference" ? "internal" : answer?.reason ?? "missing", "");
    if (answer.folder) {
      folder = answer.folder;
      runtime = await opener.folder(answer.folder);
      if (!runtime) return no(404, "missing", "its folder is not open");
      await runtime.ready;
      const [found, located] = await runtime.ask("/__gallery/folder/locate", { path: answer.relative });
      if (found !== 200 || !located?.ok) return no(found === 415 ? 415 : 404, found === 415 ? "unsupported" : "missing", "");
      fileId = located.doc?.id ?? null;
    } else {
      folder = answer.id;
      runtime = await opener.folder(answer.id);
      if (!runtime) return no(404, "missing", "the file is not open");
      await runtime.ready;
      fileId = answer.doc?.id ?? null;
    }
  }
  const text = typeof fileId === "string" ? runtime.embedText?.(fileId) : null;
  if (!text || !EMBED_BUILT.file.includes(text.format)) return no(415, "unsupported", "no panel of a file of this format");
  return { ok: true, scope: Object.freeze({ fileId, folder, root, file: real, format: text.format, runtimeOf: runtimeOf(opener, folder, fileId, real) }) };
}

// The runtime that holds file `fileId` now, by `opener` (resolveFile's; projects.mjs resolveFolder, which marks it used and makes it
// again once the one before was closed): the runtime of project `folder`, else (a file opened by itself taken into a folder added
// since: its file id the same) of the registered folder its path `file` is in now; null where none holds it (its folder removed, the
// file forgotten): its panels missing.
function runtimeOf(opener, folder, fileId, file) {
  let at = folder;
  const holding = async (id) => {
    const runtime = id ? await Promise.resolve(opener.folder(id)).catch(() => null) : null;
    if (!runtime || !(await Promise.resolve(runtime.ready).then(() => true, () => false))) return null;
    return runtime.embedText?.(fileId) ? runtime : null;
  };
  return async () => {
    const kept = await holding(at);
    if (kept) return kept;
    const placed = opener.placeOf(file);
    if (!placed?.folder || placed.folder === at) return null;
    const moved = await holding(placed.folder);
    if (moved) at = placed.folder;
    return moved;
  };
}

// The answer of a runtime's handler ([status, answer]) the moment a file being written is whole: busy answered (an append cut inside
// a character, a version not of the bytes read) asked again a few times.
async function steady(run) {
  let answer = await run();
  for (let tries = 1; answer?.[0] === 409 && answer[1]?.reason === "busy" && tries < BUSY_TRIES; tries++) {
    await wait(BUSY_WAIT);
    answer = await run();
  }
  return answer;
}

/**
 * The content source (./embed-content.mjs) of the file of grant scope `scope` (resolveFile's): kind "file", its document the file
 * id. Its read: { ok, meta, text (its byte order mark kept), bytes, place, resolve, gallery: { version (the DocumentService's of
 * these words), editable, why } }; a file past EMBED_LIMITS.edit is too-large (a window of a large one is the embed's large view's:
 * its meta and its bytes, largeMeta and partOf below), one not read as UTF-8 text unsupported, one gone missing. No `text()` (the
 * contract's words in memory: a file has none). Besides the contract's: `answer(request, response, relative, headers)`, one of its
 * pictures sent as file-answer.mjs sends a file (false for none there); `handlers()` and `said()`, its page's routes' (below).
 */
export function fileContent(scope) {
  const { fileId, root } = scope;
  const subscribers = new Set(); // { stop, ended }
  // The runtime that holds the file now (scope.runtimeOf: never the one of the grant's making once that was closed) and its handlers
  // of the file (folder-runtime.mjs embedText), or null.
  const runtimeNow = async () => (await Promise.resolve(scope.runtimeOf()).catch(() => null)) ?? null;
  const handle = async () => (await runtimeNow())?.embedText?.(fileId) ?? null;
  // The folder's place of the file (by its handlers `text`), its resources' root the narrower of the folder's and the grant's
  // (neither inside the other: none).
  const placeOf = (text) => {
    const folderPlace = text?.place() ?? null;
    if (!folderPlace) return null;
    const narrow = within(folderPlace.resourceRoot, root) ? root : within(root, folderPlace.resourceRoot) ? folderPlace.resourceRoot : null;
    return { folderPlace, narrow };
  };
  let opened = null;
  let openedOn = null; // the runtime it was opened on (a runtime made again opens it again)
  async function readNow() {
    const runtime = await runtimeNow();
    const text = runtime?.embedText?.(fileId) ?? null;
    if (!text) return { ok: false, reason: "missing" };
    if (openedOn !== runtime) {
      openedOn = runtime;
      opened = Promise.resolve(text.open()).catch(() => false);
    }
    await opened;
    const [status, answer] = await steady(() => text.read());
    if (status === 404) return { ok: false, reason: "missing" };
    if (status !== 200 || !answer?.ok) return { ok: false, reason: "missing" };
    if (answer.problem || answer.tier !== "edit" || answer.view || typeof answer.text !== "string") return { ok: false, reason: answer.size > EMBED_LIMITS.edit ? "too-large" : "unsupported" };
    let words = answer.text;
    // Its words as the file's bytes are (the hash its version is of), a byte order mark the decoder took off put back.
    let sha = sha256Of(words);
    if (answer.sse && sha.slice(0, 16) !== answer.sse && sha256Of(`\uFEFF${words}`).slice(0, 16) === answer.sse) {
      words = `\uFEFF${words}`;
      sha = sha256Of(words);
    }
    const bytes = new Uint8Array(Buffer.from(words, "utf8"));
    if (bytes.byteLength > EMBED_LIMITS.edit) return { ok: false, reason: "too-large" };
    const exact = sha.slice(0, 16) === answer.sse;
    const file = runtime.store?.()?.fileOf?.(fileId) ?? scope.file;
    const meta = Object.freeze({ path: posix(path.relative(root, file)), format: text.format, size: bytes.byteLength, version: answer.version?.source ?? `h:${answer.sse}`, sha256: sha, artifact: null, dialect: Object.freeze({ wikilinks: false, breaks: false }) });
    return { ok: true, meta, text: words, bytes, file, exact, answer, at: placeOf(text) };
  }

  // A large file (past EMBED_LIMITS.edit, up to EMBED_LIMITS.window: docs/folders.md "A large text in the embed"), its panel's page
  // the windowed one: never read whole here (the runtime's read is its whole text, and readNow would make two copies more), its
  // bytes read a part at a time off the disk where they are, so that no copy of it is kept nor made (a buffer's text() reads the
  // words its store holds; a file has none in memory, so it gives no text(): the windows read it by its bytes). Its version the
  // hash of its bytes (`h:` its first 16 hex, the hash its runtime tells its pages: `changed`), worked out a part at a time once for
  // each state of the file (stateOf: its inode, size and times), and its stamp (a part's) that hash while the file is in that state,
  // so that an index made of it (shared by the panels of its version) holds as long as the file does; bytes that are not UTF-8
  // unsupported, as a small file's are; a file written to as it is read busy, asked again a few times (as steady does), then missing.
  // A file of 2 MB or less, or past 20 MB, read as ever (readNow).
  const largeOf = (size) => size > EMBED_LIMITS.edit && size <= EMBED_LIMITS.window;
  const stateOf = (stat) => `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  let hashed = null; // { state, size, sha256, utf8 }: of the file's bytes in the state they were last read in
  // The file as the runtime holds it now: { ok, text (its handlers), file (its path now), size } or { ok: false }.
  async function fileNow() {
    const runtime = await runtimeNow();
    const text = runtime?.embedText?.(fileId) ?? null;
    if (!text) return { ok: false };
    const file = runtime.store?.()?.fileOf?.(fileId) ?? scope.file;
    const stat = await fs.stat(file).catch(() => null);
    return stat?.isFile() ? { ok: true, text, file, size: stat.size } : { ok: false };
  }
  // The hash of `file`'s bytes (`hashed`), read by parts through one handle; null where it was written to as it was read.
  async function hashOf(file) {
    const handle = await fs.open(file, "r").catch(() => null);
    if (!handle) return null;
    try {
      const state = stateOf(await handle.stat());
      if (hashed?.state === state) return hashed;
      const hash = createHash("sha256");
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const part = Buffer.alloc(HASH_PART);
      let [at, utf8] = [0, true];
      for (;;) {
        const { bytesRead } = await handle.read(part, 0, HASH_PART, at);
        if (bytesRead === 0) break;
        const chunk = part.subarray(0, bytesRead);
        hash.update(chunk);
        if (utf8) {
          try {
            decoder.decode(chunk, { stream: true });
          } catch {
            utf8 = false;
          }
        }
        at += bytesRead;
      }
      if (utf8) {
        try {
          decoder.decode();
        } catch {
          utf8 = false;
        }
      }
      if (stateOf(await handle.stat()) !== state) return null;
      return (hashed = { state, size: at, sha256: hash.digest("hex"), utf8 });
    } finally {
      await handle.close().catch(() => {});
    }
  }
  // The meta of large file `now` (fileNow's), or null where it is not one (any more): readNow's then.
  async function largeMeta(now) {
    let made = await hashOf(now.file);
    for (let tries = 1; !made && tries < BUSY_TRIES; tries++) {
      await wait(BUSY_WAIT);
      made = await hashOf(now.file);
    }
    if (!made) return { ok: false, reason: "missing" };
    if (!largeOf(made.size)) return null;
    if (!made.utf8) return { ok: false, reason: "unsupported" };
    return { ok: true, path: posix(path.relative(root, now.file)), format: now.text.format, size: made.size, version: `h:${made.sha256.slice(0, 16)}`, sha256: made.sha256, artifact: null, dialect: Object.freeze({ wikilinks: false, breaks: false }) };
  }
  // Bytes `start` to `end` of large file `file`, read where they are: { ok, bytes, size, stamp } (above), changed where the file
  // was written to as they were read.
  async function partOf(file, start, end) {
    const handle = await fs.open(file, "r").catch(() => null);
    if (!handle) return { ok: false, reason: "missing" };
    try {
      const stat = await handle.stat();
      const state = stateOf(stat);
      const from = Math.min(stat.size, Math.max(0, Number.isFinite(start) ? Math.floor(start) : 0));
      const to = Math.min(stat.size, Math.max(from, Number.isFinite(end) ? Math.floor(end) : stat.size));
      const bytes = Buffer.alloc(to - from);
      let read = 0;
      while (read < bytes.length) {
        const { bytesRead } = await handle.read(bytes, read, bytes.length - read, from + read);
        if (bytesRead === 0) break;
        read += bytesRead;
      }
      if (read !== bytes.length || stateOf(await handle.stat()) !== state) return { ok: false, reason: "changed" };
      return { ok: true, bytes, size: stat.size, stamp: hashed?.state === state ? hashed.sha256 : state };
    } finally {
      await handle.close().catch(() => {});
    }
  }
  // Where reference `ref` of the file leads: a picture of the file's folder inside the narrower root (`at`, its place as read), by
  // the path from the grant's root its page asks for it by; anything else none.
  const resolverOf = (file, at) => (ref, { wiki = false } = {}) => {
    if (wiki) return { ok: false, reason: "missing" };
    if (!at?.narrow) return { ok: false, reason: "outside" };
    const place = makePlace({ ...at.folderPlace, sourcePath: file, baseDir: path.dirname(file), resourceRoot: at.narrow });
    const found = resolveResource(place, ref, "picture", diskFiles);
    if (!found.allowed || !found.path || !within(root, found.path)) return { ok: false, reason: found.reason === "outside" || found.reason === "escape" ? "outside" : "missing" };
    return { ok: true, path: posix(path.relative(root, found.path)), type: mediaTypeOf(found.path) };
  };
  // The real path of picture `relative` (a path from the grant's root, as resolve gave it) inside the narrower root, or null.
  async function pictureAt(relative) {
    if (typeof relative !== "string" || !relative || relative.length > PATH_MOST || /[\u0000-\u001f\u007f\\]/.test(relative) || relative.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
    const at = placeOf(await handle());
    if (!at?.narrow) return null;
    const asked = path.join(root, ...relative.split("/"));
    if (!below(at.narrow, asked) || !mediaTypeOf(asked).startsWith("image/")) return null;
    const real = await realOf(asked);
    const realRoot = await realOf(at.narrow);
    if (!real || !realRoot || !below(realRoot, real) || internalPlace(real, { file: true })) return null;
    return real;
  }
  return Object.freeze({
    kind: "file",
    doc: Object.freeze({ provider: "file", id: fileId }),
    async meta() {
      // (A large file's of its bytes' hash, never its whole text read: largeMeta above.)
      const now = await fileNow();
      const large = now.ok && largeOf(now.size) ? await largeMeta(now) : null;
      if (large) return large;
      const read = await readNow();
      return read.ok ? { ok: true, ...read.meta } : read;
    },
    async read() {
      const read = await readNow();
      if (!read.ok) return read;
      const { answer, at } = read;
      const place = at ? makePlace({ ...at.folderPlace }) : makePlace({ fileId, folderId: null, sourcePath: read.file, baseDir: path.dirname(read.file), resourceRoot: root, locationRevision: "000000000000" });
      return {
        ok: true, meta: read.meta, text: read.text, bytes: read.bytes, place, resolve: resolverOf(read.file, at),
        gallery: Object.freeze({ version: answer.version ?? null, editable: answer.editable === true && read.exact && Boolean(answer.version), why: answer.why ?? null }),
      };
    },
    async bytes(start = 0, end = Infinity) {
      // (A large file's read where they are, a part at a time: partOf above.)
      const now = await fileNow();
      if (now.ok && largeOf(now.size)) return partOf(now.file, start, end);
      const read = await readNow();
      if (!read.ok) return read;
      const size = read.bytes.byteLength;
      const from = Math.min(size, Math.max(0, Number.isFinite(start) ? Math.floor(start) : 0));
      const to = Math.min(size, Math.max(from, Number.isFinite(end) ? Math.floor(end) : size));
      return { ok: true, bytes: read.bytes.subarray(from, to), size };
    },
    async resource(relative) {
      const real = await pictureAt(relative);
      const stat = real ? await fs.stat(real).catch(() => null) : null;
      if (!stat?.isFile() || stat.size > PICTURE_MOST) return { ok: false, reason: "missing" };
      const bytes = new Uint8Array(await fs.readFile(real));
      return { ok: true, path: relative, size: bytes.byteLength, type: mediaTypeOf(real), sha256: createHash("sha256").update(bytes).digest("hex"), bytes };
    },
    /** Picture `relative` sent as file-answer.mjs sends a file (its tag, a range), with `headers`: whether it was there. */
    async answer(request, response, relative, headers = {}) {
      const real = await pictureAt(relative);
      if (!real) return false;
      const opened = await fs.open(real, "r").catch(() => null);
      if (!opened) return false;
      const stat = await opened.stat().catch(() => null);
      if (!stat?.isFile()) {
        await opened.close().catch(() => {});
        return false;
      }
      await answerFile(request, response, { handle: opened, stat, headers: { ...headers, "Content-Type": mediaTypeOf(real) } });
      return true;
    },
    /**
     * fn told the hash of each version of the file, by the runtime that holds it now (`ended` once the source is closed, the
     * runtime closed, or none holds it: the page's stream ended, asked again of the runtime then): stop.
     */
    subscribe(fn, { ended = () => {} } = {}) {
      const kept = { stop: () => {}, ended };
      subscribers.add(kept);
      const end = () => {
        if (!subscribers.delete(kept)) return;
        kept.stop();
        try {
          ended();
        } catch {}
      };
      void handle().then((text) => {
        if (!subscribers.has(kept)) return;
        if (!text) return end();
        kept.stop = text.listen(fn, { ended: end });
      }).catch(() => end());
      return () => {
        if (!subscribers.delete(kept)) return;
        kept.stop();
      };
    },
    /**
     * The handlers of the file (folder-runtime.mjs embedText) of the runtime that holds it now, or null for none (a promise): its
     * page's routes' (createFileRoutes). Not the contract's `text()` (./embed-content.mjs: a source's words in memory, which a file
     * has none of: its windows read its bytes).
     */
    handlers: handle,
    /** The hash its stream says the file's version by (`changed`: 16 hex) now, or null: a large file's of its bytes, any other's its runtime's read's. */
    async said() {
      const now = await fileNow();
      const large = now.ok && largeOf(now.size) ? await largeMeta(now) : null;
      if (large) return large.ok ? large.sha256.slice(0, 16) : null;
      const read = await (await handle())?.read().catch(() => null);
      return read?.[0] === 200 && typeof read[1]?.sse === "string" && read[1].sse ? read[1].sse : null;
    },
    close() {
      for (const kept of [...subscribers]) {
        subscribers.delete(kept);
        kept.stop();
        try {
          kept.ended();
        } catch {}
      }
    },
  });
}

/**
 * What an edit's answer (the text-edit's or source-edit's: the DocumentService's receipt) says of the reader's words, as a host is
 * told it (H16): { state: "written", version } (its version's source), { state: "nothing" } (the same words), { state: "conflict" }
 * (written over nothing: the file changed), { state: "refused", reason }.
 */
export function receiptState(answer) {
  if (!answer?.ok) return { state: "refused", reason: typeof answer?.reason === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(answer.reason) ? answer.reason : "write" };
  if (answer.wrote) return { state: "written", version: String(answer.version?.source ?? answer.version ?? "") };
  return answer.conflicts?.length ? { state: "conflict" } : { state: "nothing" };
}

/** The words of a file's panel's cards and notes (the text page's own, ./embed-source.mjs textWords, said of a file), in `language`. */
export const fileWords = (language) => inLanguage(language, () => ({
  cards: {
    conflict: t("这份文件在你改的时候被别处改过了，你后来的改动还没有写进文件。"),
    theirs: t("文件里的版本"),
    conflictNote: t("保留你的：两边都改了的行用你的，别处改的留着。用对方的：先把你的全文存成恢复草稿，再显示文件现在的内容。"),
    refused: t("没能写进文件。"), refusedWhy: t("没能写进文件：{0}"), unfit: t("这一处改动没法照原样写进文件，没有写。"),
    waiting: t("文件正被写入，稍后自动再试。"),
    notWriter: t("现在由别的窗口编辑这份文件，这里的改动没有写进去。"),
    putBack: t("放回了上次没有写进文件的改动。"),
  },
  notes: {
    notWriter: t("现在由别的窗口编辑这份文件，这里只能看。"),
    unsaved: t("这份文件在 Gallery 里还有没保存的修改。"),
  },
}));

/**
 * The routes of file panels' pages and their writers (above): { attach(embed) (the embed source's: { port, panelOf(capability),
 * live(panel), has(id), panelById(id) }), handle(request, response) (true where it answered: a file panel's edit, read or events),
 * upgrade(request, socket, head) (true where it answered: a file panel's stream as its page opens it, a WebSocket),
 * opened(id) (a panel made: its document's writer where it has none and the panel edits), handOver(host, id) (POST v2/writer),
 * writerOf(key), pageData(panel, read, surface, language), close() }. `unsaved(fileId)`: whether Gallery's own pages
 * have edits of the file not saved yet (the workbench's presence, ./projects.mjs).
 */
export function createFileRoutes({ logger = console, unsaved = () => false, data = null } = {}) {
  const writers = new Map(); // a document's key (./embed-content.mjs panelKey) -> its writer: a panel's { id, capability }
  const streams = new Map(); // a panel's id -> Set of its streams' sinks (a WebSocket's, an event stream's: { write, end, destroyed, onClose })
  const ofFile = (panel) => panel.content.kind === "file";
  const editsOf = (panel) => panel.grant !== null && ofFile(panel) && panel.actions?.includes("edit") === true;
  // (A panel of a file's, of a grant, not gone: one whose page's routes and stream answer.)
  const filePanel = (panel) => Boolean(panel) && ofFile(panel) && panel.grant !== null && !panel.gone;
  // The edits taken (H16), by `${host} ${request id}`: { host, grant, fileId, at, pending, answer } (answer: receiptState's), the
  // oldest let go past RECEIPTS_BOOK, each past BOOK_FOR.
  const book = new Map();
  const sweepBook = () => {
    const now = Date.now();
    for (const [key, entry] of book) if (now - entry.at > BOOK_FOR || book.size > RECEIPTS_BOOK) book.delete(key);
  };
  // The edit of panel `panel` of request `id` run (`run`: the handlers' edit, [status, answer]), kept in the book as it runs and
  // by its answer; a throw, or a refusal it is sent again after (busy, held: nothing taken), nothing known of it, the one kept
  // before it as it was.
  async function booked(panel, id, run) {
    if (typeof id !== "string" || !REQUEST_ID.test(id)) return run();
    const key = `${panel.host} ${id}`;
    const was = book.get(key) ?? null;
    const entry = { host: panel.host, grant: panel.grant, panel: panel.id, fileId: panel.content.doc.id, at: Date.now(), pending: true, answer: null };
    book.delete(key);
    book.set(key, entry);
    sweepBook();
    const unbook = () => {
      if (book.get(key) !== entry) return;
      book.delete(key);
      if (was && !was.pending) book.set(key, was);
    };
    try {
      const done = await run();
      const answer = done?.[1];
      if (!answer?.ok && SENT_AGAIN.has(answer?.reason)) unbook();
      else Object.assign(entry, { pending: false, answer: receiptState(answer), at: Date.now() });
      return done;
    } catch (error) {
      unbook();
      throw error;
    }
  }
  // Whether the edit of request `id` panel `panel` sends is one of its own the book says was written (its answer lost, writing gone
  // to another panel since: a handover, its page away past WRITER_GRACE): answered by its receipt (the DocumentService's, of the
  // same contents: never written twice), never `not-writer`, which would tell the reader their words were not written.
  const writtenBefore = (panel, id) => {
    const entry = typeof id === "string" ? book.get(`${panel.host} ${id}`) : null;
    return Boolean(entry && !entry.pending && entry.panel === panel.id && entry.answer?.state === "written");
  };
  let embed = null;
  // A writer whose page is gone (its streams all closed) WRITER_GRACE and more (the host's page crashed, its frame taken away: none
  // disposed it) writes no more: another panel of the document whose page is open takes writing (H16). Its page back after that
  // takes writing again where none has it.
  const goneSince = new Map(); // a panel's id -> when its last stream closed (none of its open now)
  const liveWriter = (key) => {
    const writer = writers.get(key);
    if (writer && embed?.has(writer) && !(goneSince.has(writer) && Date.now() - goneSince.get(writer) > WRITER_GRACE)) return writer;
    writers.delete(key);
    return null;
  };
  const tell = (id, line) => {
    for (const sink of streams.get(id) ?? []) if (!sink.destroyed) sink.write(line);
  };
  const tellWriters = (key) => {
    const writer = liveWriter(key);
    for (const id of streams.keys()) {
      const panel = embed.panelById(id);
      if (panel?.key === key) tell(id, `writer ${panel.id === writer ? 1 : 0}`);
    }
  };
  // The writer gone (its panel disposed, withdrawn): the first other panel of the document that edits and has its page open writes it
  // now, its pages told (a writer's page loaded again keeps writing: its panel is live still).
  const succeed = (key) => {
    if (!embed || liveWriter(key) !== null) return;
    for (const id of streams.keys()) {
      const other = embed.panelById(id);
      if (other?.key === key && editsOf(other) && embed.live(other)) {
        writers.set(key, other.id);
        tellWriters(key);
        return;
      }
    }
  };
  const json = (request, response, status, value) => {
    const body = Buffer.from(JSON.stringify(value));
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'", "Cross-Origin-Resource-Policy": "same-origin", "Referrer-Policy": "no-referrer" });
    response.end(request.method === "HEAD" ? undefined : body);
    return true;
  };
  const bodyOf = (request) => new Promise((resolve, reject) => {
    const said = Number(request.headers["content-length"]);
    if (Number.isFinite(said) && said > FILE_BODY_MOST) {
      request.resume();
      return resolve({ too: true });
    }
    const chunks = [];
    let size = 0;
    let over = false;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > FILE_BODY_MOST) over = true;
      if (!over) chunks.push(chunk);
    });
    request.on("end", () => resolve(over ? { too: true } : { text: Buffer.concat(chunks).toString("utf8") }));
    request.on("error", reject);
  });

  async function handle(request, response) {
    if (!embed) return false;
    const parts = /^\/e\/([^/]+)\/(edit|read|events)$/.exec(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    if (!parts) return false;
    const [, capability, route] = parts;
    const forbidden = () => json(request, response, 403, { ok: false, reason: "origin" });
    const own = `http://127.0.0.1:${embed.port}`;
    if (!embed.port || request.headers.host !== `127.0.0.1:${embed.port}` || request.headers["service-worker"] !== undefined) return forbidden();
    // The page's own fetch alone: of its origin (a POST names it), never a frame's or another page's.
    const site = request.headers["sec-fetch-site"];
    const dest = request.headers["sec-fetch-dest"];
    if ((site !== undefined && site !== "same-origin") || (dest !== undefined && dest !== "empty")) return forbidden();
    if (request.headers.origin !== undefined && request.headers.origin !== own) return forbidden();
    const panel = embed.panelOf(capability);
    if (!filePanel(panel)) return json(request, response, 404, { ok: false, reason: "missing" });
    if (route === "events") {
      if (request.method !== "GET") return json(request, response, 405, { ok: false, reason: "method" });
      return events(request, response, panel);
    }
    if (request.method !== "POST") return json(request, response, 405, { ok: false, reason: "method" });
    if (request.headers.origin !== own) return forbidden();
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(String(request.headers["content-type"] ?? "").trim())) return json(request, response, 415, { ok: false, reason: "type" });
    const body = await bodyOf(request);
    if (body.too) return json(request, response, 413, { ok: false, reason: "too-large" });
    let value;
    try {
      value = JSON.parse(body.text || "{}");
    } catch {
      return json(request, response, 400, { ok: false, reason: "json" });
    }
    if (!plain(value)) return json(request, response, 400, { ok: false, reason: "body" });
    // (Disposed or withdrawn while its words came: nothing of them taken.)
    if (!embed.live(panel)) return json(request, response, 404, { ok: false, reason: "missing" });
    // The granted file alone: a request that names another is refused, whatever it would do.
    if (value.slug !== undefined && value.slug !== panel.content.doc.id) return json(request, response, 403, { ok: false, reason: "grant" });
    // A panel whose page is a large file's windowed one (./embed-source.mjs windowedPage): read only, its words never sent whole.
    if (panel.windowed === true) return json(request, response, 409, { ok: false, reason: "too-large" });
    const text = await panel.content.handlers();
    if (!text) return json(request, response, 404, { ok: false, reason: "missing" });
    try {
      if (route === "read") {
        const [status, answer] = await text.read();
        return json(request, response, status, answer);
      }
      if (!editsOf(panel)) return json(request, response, 403, { ok: false, reason: "grant" });
      const writer = liveWriter(panel.key);
      if (writer === null) {
        writers.set(panel.key, panel.id);
        tellWriters(panel.key);
      } else if (writer !== panel.id && !writtenBefore(panel, value.request)) return json(request, response, 409, { ok: false, reason: "not-writer" });
      // (A batch's fields alone: the text page's own edit, nothing else of its handlers' asked through the panel.)
      const { version, request: requestId, base, units } = value;
      const [status, answer] = await booked(panel, requestId, () => text.edit({ version, request: requestId, base, units }));
      return json(request, response, status, answer);
    } catch (error) {
      logger.warn?.(redactLine(`[gallery] the embed source, a file's ${route}: ${errorCode(error)}`));
      return json(request, response, 500, { ok: false, reason: "write" });
    }
  }

  // The panel's stream as an event stream (GET /e/<capability>/events: a client of the routes' own, the tests'; the page's is the
  // WebSocket, upgrade below): its lines `data: <line>`.
  async function events(request, response, panel) {
    // (Its file held by no runtime now, its folder removed: missing, the page's stream not asked again.)
    if (!(await panel.content.handlers())) return json(request, response, 404, { ok: false, reason: "missing" });
    response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin", Connection: "keep-alive" });
    response.write("retry: 3000\n\n");
    const sink = {
      write: (line) => response.write(`data: ${line}\n\n`),
      end: () => response.end(),
      get destroyed() {
        return response.destroyed || response.writableEnded;
      },
      onClose: (run) => response.on("close", run),
    };
    return stream(panel, sink);
  }

  // The page's stream (H16's review: a WebSocket, never one of the six connections a browser keeps to the page's origin, which a
  // host's sixth file panel's event stream took the last of, every request of every panel then waiting forever): the upgrade of
  // GET /e/<capability>/events, of the page's own origin alone (a WebSocket's handshake always names its origin), its lines a
  // text frame each. One Gallery has no panel of, or whose file no runtime holds now: closed with EMBED_STREAM_GONE (the page asks
  // it no more). True where it was this route's (answered), false for another's.
  function upgrade(request, socket, head) {
    if (!embed) return false;
    const parts = /^\/e\/([^/]+)\/events$/.exec(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    if (!parts) return false;
    const own = `http://127.0.0.1:${embed.port}`;
    const site = request.headers["sec-fetch-site"];
    const dest = request.headers["sec-fetch-dest"];
    if (!embed.port || request.headers.host !== `127.0.0.1:${embed.port}` || request.headers.origin !== own || request.headers["service-worker"] !== undefined) return (refuseUpgrade(socket, 403), true);
    if ((site !== undefined && site !== "same-origin") || (dest !== undefined && dest !== "websocket" && dest !== "empty")) return (refuseUpgrade(socket, 403), true);
    const sink = acceptSocket(request, socket, head);
    if (!sink) return true;
    const panel = embed.panelOf(parts[1]);
    if (!filePanel(panel)) return (sink.end(EMBED_STREAM_GONE, "missing"), true);
    void (async () => {
      if (!(await panel.content.handlers())) return sink.end(EMBED_STREAM_GONE, "missing");
      if (sink.destroyed) return;
      await stream(panel, sink);
    })().catch((error) => {
      logger.warn?.(redactLine(`[gallery] the embed source, a file's stream: ${errorCode(error)}`));
      sink.end(1011, "error");
    });
    return true;
  }

  // The panel's stream (`sink`: a WebSocket's or an event stream's): its writer said, then each version of the file (`changed
  // <hash>`, the hash of its bytes: the page reads again when it is not the one it holds), until the page goes or the panel is closed.
  async function stream(panel, sink) {
    const own = streams.get(panel.id) ?? new Set();
    streams.set(panel.id, own);
    own.add(sink);
    goneSince.delete(panel.id);
    // (None writes the document now, its writer's page gone past WRITER_GRACE: this one does.)
    if (editsOf(panel) && liveWriter(panel.key) === null) writers.set(panel.key, panel.id);
    const stop = panel.content.subscribe((hash) => {
      if (!sink.destroyed && /^[0-9a-f]{16}$/.test(hash)) sink.write(`changed ${hash}`);
    }, { ended: () => sink.end() });
    sink.onClose(() => {
      own.delete(sink);
      stop();
      setImmediate(() => succeed(panel.key));
      if (own.size) return;
      streams.delete(panel.id);
      // (Its page gone: past WRITER_GRACE another panel's open page may write the document, told so.)
      const at = Date.now();
      goneSince.set(panel.id, at);
      const later = setTimeout(() => {
        if (goneSince.get(panel.id) !== at) return;
        succeed(panel.key);
        if (writers.get(panel.key) !== panel.id) goneSince.delete(panel.id);
      }, WRITER_GRACE + 100);
      later.unref?.();
    });
    if (editsOf(panel)) sink.write(`writer ${liveWriter(panel.key) === panel.id ? 1 : 0}`);
    // A write between the page's making and its stream: told now (the page holds this version already: nothing done). A large
    // file's of its bytes' hash, never its whole text read (fileContent's said).
    const now = await panel.content.said().catch(() => null);
    if (now && !sink.destroyed) sink.write(`changed ${now}`);
    return true;
  }

  return {
    attach(given) {
      embed = given;
    },
    handle,
    upgrade,
    /** Panel `id` made: its document's writer from now on where it has none and it edits. */
    opened(id) {
      const panel = embed?.panelById(id) ?? null;
      if (!panel || !editsOf(panel)) return;
      if (liveWriter(panel.key) === null) writers.set(panel.key, panel.id);
    },
    /**
     * Host `host` hands writing of the document its panel `id` shows to that panel (POST /__gallery/host/v2/writer): { ok, panel,
     * writer, was } or { ok: false, status, reason }. The pages of the document's panels told whether they write now.
     */
    handOver(host, id) {
      const panel = embed?.panelById(id) ?? null;
      if (!panel || panel.host !== host || !embed.has(id)) return { ok: false, status: 404, reason: "missing" };
      if (panel.content.kind !== "file") return { ok: false, status: 400, reason: "shape", detail: "a panel of a file" };
      if (!editsOf(panel)) return { ok: false, status: 403, reason: "grant" };
      const was = liveWriter(panel.key);
      writers.set(panel.key, panel.id);
      tellWriters(panel.key);
      return { ok: true, panel: panel.id, writer: panel.id, was };
    },
    /** The source of panel `panel`'s stream its page's policy names (a file panel's: the WebSocket of its own origin), or null. */
    socket: (panel) => (filePanel(panel) && embed?.port ? `ws://127.0.0.1:${embed.port}` : null),
    /** The id of the panel that writes the document of key `key`, or null. */
    writerOf: (key) => liveWriter(key),
    /**
     * What became of the edit of request `requestId` a panel of host `host`'s sent (H16, POST /__gallery/host/v2/receipt): by its
     * grant `grant` (its id), `fileId` the file a grant of the host's that holds is of (null for none: the grant ended, revoked
     * or its time out; the edits it took are answered still). The book's (a grant's own, or of the same file), else the
     * DocumentService's receipt of that file on disk (a server started again: its newest RECEIPTS_KEPT). { state ("pending",
     * "written", "nothing", "conflict", "refused"), version? (a write's), reason? (a refusal's), from ("book", "disk") } or null.
     */
    async receipt({ host, grant, requestId, fileId = null }) {
      sweepBook();
      const entry = typeof requestId === "string" ? book.get(`${host} ${requestId}`) : null;
      if (entry && (entry.grant === grant || (fileId !== null && entry.fileId === fileId))) return entry.pending ? { state: "pending", from: "book" } : { ...entry.answer, from: "book" };
      if (!data || fileId === null || !isFileId(fileId) || typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return null;
      const kept = await fs.readFile(path.join(statePaths(data, fileId).receipts, `${requestId}.json`), "utf8").then((text) => JSON.parse(text), () => null);
      return kept?.answer?.ok ? { ...receiptState(kept.answer), from: "disk" } : null;
    },
    /** What a file panel's page carries beside a page's data (./embed-source.mjs page): its version, whether it edits and writes, its words. */
    pageData(panel, read, surface, language) {
      if (!read?.gallery || panel.content.kind !== "file") return {};
      const words = fileWords(language);
      const writes = !editsOf(panel) || liveWriter(panel.key) === null || liveWriter(panel.key) === panel.id;
      const editable = read.gallery.editable === true;
      return {
        gallery: { version: read.gallery.version, editable, why: read.gallery.why, events: true, writer: writes, unsaved: Boolean(unsaved(panel.content.doc.id)), notes: words.notes },
        ...(surface ? { edit: surface.edit === true && editable, textWords: { ...surface.textWords, cards: { ...surface.textWords.cards, ...words.cards } } } : {}),
      };
    },
    close() {
      for (const own of streams.values()) for (const sink of own) sink.end(1001, "closed");
      streams.clear();
      writers.clear();
      goneSince.clear();
      book.clear();
    },
  };
}

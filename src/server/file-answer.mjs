import fsp from "node:fs/promises";
import { stampOfStat } from "../render/media-ref.mjs";

// One answer of a file's bytes, for every route that sends a file as it is (docs/folders.md "Previews", "Sending a file's bytes"):
// the media routes (./media-route.mjs serveStamped: a document's pictures, files, embeds; a custom page's assets; a page icon), a
// local folder's content source (./content-source.mjs, its files that are no page) and 全部文件's file of a preview's kind
// (./file-preview.mjs). The caller has opened the file and checked it is the one its name leads to (a handle, its stat); this sends it:
//   - its tag (ETag) the file's stamp (stampOf: its size and times, render/media-ref.mjs stampOfStat, what a page's address names it by,
//     ?v=<stamp>, and what a preview's facts say), strong; every answer says Accept-Ranges: bytes;
//   - `pinned` (the stamp the request names, ?v= of a preview's file) not the file's stamp now: 412 { reason: "changed", stamp }, its
//     bytes never sent (the workbench asks its facts again and the file anew; a range of a large PDF asked of a file changed meanwhile
//     is never one of the other version's);
//   - If-None-Match holding its tag (weakly compared, `*` any): 304, nothing read;
//   - Range (GET alone; parseRange: one range, bytes=a-b, a-, -n; several, or one that does not parse, the whole), honoured only while
//     If-Range (when sent) is its tag exactly: 206 with Content-Range, 416 with bytes */<size> for one past the end or one whose end is
//     before its start; HEAD the headers alone;
//   - a body of WHOLE_MOST bytes at most read at once and looked at again (its size and times) before it is sent: changed meanwhile, a
//     pinned request is answered 412, a range is cut off (never a part of one version said to be another's), a whole file read anew,
//     what it holds now, whole (readNow: its size looked at, read, looked at again, three times at most; as one readFile of it did
//     before) and sent untagged, its length the bytes' own (no tag claims them: the next request reads it again);
//   - a larger one sent as it is read, a chunk at a time, each written once the last went out (the response's drain), never held whole
//     in the server's memory; its status and headers are written with its first chunk, once that is read and the file looked at: before
//     each chunk is written the file is looked at again (its handle's size and times) and, every STILL_EVERY bytes and before the last,
//     where its name leads now (`still`: that path must still be the very file the handle holds, its device and inode): changed or
//     swapped meanwhile, the answer is cut off (the connection destroyed), never one that holds bytes of two versions; before its first
//     chunk, with nothing of it written, a pinned request is answered 412 as well (its stamp now, the file's own when it changed, none
//     when the name leads elsewhere). The reader gone (the response closed), nothing more is read.
// The handle is the answer's: closed whatever happens (a refusal, a 304, a HEAD, a range past the end, a failure, a reader gone).

/** A file this large at most is read whole before it is sent; a larger one is sent as it is read. */
export const WHOLE_MOST = 1024 * 1024;
/** How much of a file sent as it is read is read at a time. */
export const STREAM_CHUNK = 64 * 1024;
/** How many bytes of a file sent as it is read go out between two looks at where its name leads (`still`). */
export const STILL_EVERY = 1024 * 1024;

/** The stamp of a file by its stat (its size and times): what its ETag says, what a page's ?v= and a preview's facts name it by. */
export const stampOf = (stat) => stampOfStat(stat);
/** Whether `value` has a stamp's shape (stampOf: 12 hex digits): what a request's ?v= pins, any other value of it a cache's key alone. */
export const stampShaped = (value) => typeof value === "string" && /^[0-9a-f]{12}$/.test(value);

/**
 * The one range of bytes header `header` (a request's Range) asks of a file of `size` bytes: { start, end } (end inclusive), "bad" (one
 * no byte of the file answers: past its end, an end before its start, a suffix of none; 416), or null (the whole file: no Range, a unit
 * other than bytes, several ranges, one that does not parse; RFC 9110 lets a server answer any of these with the whole). bytes=a- runs
 * to the end, bytes=-n is the last n bytes (all of them when n is more), an end past the file is its last byte.
 */
export function parseRange(header, size) {
  if (typeof header !== "string") return null;
  const text = header.trim();
  if (!text || text.length > 256) return null;
  const set = /^bytes=(.*)$/i.exec(text);
  if (!set) return null;
  const specs = set[1].split(",").map((spec) => spec.trim()).filter(Boolean);
  if (specs.length !== 1) return null;
  const spec = /^(\d*)-(\d*)$/.exec(specs[0]);
  if (!spec || (!spec[1] && !spec[2])) return null;
  if (spec[1]) {
    const start = Number(spec[1]);
    const last = spec[2] ? Number(spec[2]) : Infinity;
    if (last < start || start >= size) return "bad";
    return { start, end: Math.min(last, size - 1) };
  }
  const suffix = Number(spec[2]);
  if (!(suffix > 0) || size <= 0) return "bad";
  return { start: Math.max(0, size - suffix), end: size - 1 };
}

// Whether If-None-Match `header` holds tag `tag` (a weak comparison: W/"x" holds "x"; * any).
const holds = (header, tag) => typeof header === "string" && header.split(",").some((each) => {
  const given = each.trim();
  return given === "*" || given.replace(/^W\//, "") === tag;
});
/** Whether `request` holds the bytes of the file of stat `stat` already (If-None-Match its tag): its answer a 304, nothing of it read. */
export const heldAlready = (request, stat) => holds(request?.headers?.["if-none-match"], `"${stampOf(stat)}"`);
const unchanged = (before, after) => Boolean(after) && after.size === before.size && after.mtimeMs === before.mtimeMs && after.ctimeMs === before.ctimeMs;
// Whether the path `still()` gives now is the very file `handle` holds (its device and inode).
async function stillThere(handle, still) {
  const now = await Promise.resolve().then(still).catch(() => null);
  if (!now) return false;
  const [ours, theirs] = await Promise.all([handle.stat({ bigint: true }).catch(() => null), fsp.stat(now, { bigint: true }).catch(() => null)]);
  return Boolean(ours && theirs) && ours.dev === theirs.dev && ours.ino === theirs.ino;
}

// What the file `handle` holds now, whole: { body } (its size looked at, read, looked at again, once the same, or the last of three
// goes at it: its length the bytes' own, as one readFile of it was) or, when it holds more than WHOLE_MOST bytes by now, { stat }
// (to be sent as it is read).
async function readNow(handle) {
  let body = Buffer.alloc(0);
  for (let attempt = 0; attempt < 3; attempt++) {
    const now = await handle.stat();
    if (now.size > WHOLE_MOST) return { stat: now };
    body = Buffer.allocUnsafe(now.size);
    const { bytesRead } = now.size > 0 ? await handle.read(body, 0, now.size, 0) : { bytesRead: 0 };
    body = body.subarray(0, bytesRead);
    if (bytesRead === now.size && unchanged(now, await handle.stat().catch(() => null))) break;
  }
  return { body };
}

// The status and headers of an answer, set one by one (a test's response that is no node:http one takes them so too).
function writeHeaders(response, status, headers) {
  response.statusCode = status;
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
}

// 412: the file is no longer the version the request pinned; its stamp now (`stat`'s, when known) said, so that the workbench need not ask.
function refuse(response, stat) {
  const stamp = stat ? stampOf(stat) : null;
  writeHeaders(response, 412, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(stamp ? { ETag: `"${stamp}"` } : {}) });
  response.end(JSON.stringify({ ok: false, reason: "changed", ...(stamp ? { stamp } : {}) }));
}

// A file that is not what it was when it was opened or tagged (its size or times moved, it was cut short, its name leads elsewhere):
// `stat` its stat now when it is known.
class Changed extends Error {
  constructor(stat) {
    super("the file changed");
    this.stat = stat;
  }
}

// The answers sending a body as it is read now (the tests' count: GALLERY_TEST_STREAMS, ./projects.mjs /__gallery/test/streams).
let flowing = 0;
/** How many answers send a file as it is read right now (a video playing, a large PDF fetched): none once their readers are gone. */
export const answersInFlight = () => flowing;

/**
 * Answer `request` (GET or HEAD) on `response` with the file `handle` holds (above). `stat`: its stat when it was opened (the stamp's);
 * `headers`: the route's own (its type, policy, caching), sent with every answer but a 412; `pinned`: the stamp the request names (a
 * preview's ?v=), or null; `still`: where the file's name leads now (an async path, or null when it no longer may), looked at as a
 * large file is sent. The handle closed whatever happens.
 */
export async function answerFile(request, response, { handle, stat, headers = {}, pinned = null, still = null }) {
  let held = handle;
  try {
    const tag = `"${stampOf(stat)}"`;
    const size = stat.size;
    const own = { ...headers, ETag: tag, "Accept-Ranges": "bytes" };
    if (pinned !== null && `"${pinned}"` !== tag) return refuse(response, stat);
    if (holds(request?.headers?.["if-none-match"], tag)) {
      writeHeaders(response, 304, own);
      return response.end();
    }
    const head = request?.method === "HEAD";
    const ifRange = request?.headers?.["if-range"];
    const asked = head || (ifRange !== undefined && String(ifRange).trim() !== tag) ? null : parseRange(request?.headers?.range, size);
    if (asked === "bad") {
      writeHeaders(response, 416, { ...own, "Content-Range": `bytes */${size}`, "Content-Length": 0 });
      return response.end();
    }
    const [start, end] = asked ? [asked.start, asked.end] : [0, size - 1];
    const length = Math.max(0, end - start + 1);
    const status = asked ? 206 : 200;
    const sent = { ...own, "Content-Length": length, ...(asked ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}) };
    if (head || length === 0) {
      writeHeaders(response, status, sent);
      return response.end();
    }
    if (response.destroyed) return;
    if (length <= WHOLE_MOST) {
      const body = Buffer.allocUnsafe(length);
      const { bytesRead } = await held.read(body, 0, length, start);
      const after = await held.stat().catch(() => null);
      if (bytesRead !== length || !unchanged(stat, after)) {
        if (pinned !== null) return refuse(response, after);
        if (asked) return response.destroy();
        // The whole file, changed (grown, shrunk, written) between its open and its read: what the bytes read are is no knowing (a
        // prefix of the new version under the old length), so it is read anew, as it is now, and sent untagged.
        const now = await readNow(held);
        const { ETag, ...untagged } = own;
        if (now.body) {
          writeHeaders(response, 200, { ...untagged, "Content-Length": now.body.length });
          return response.end(now.body);
        }
        const taken = held;
        held = null;
        return await sendStreamed(taken, response, { stat: now.stat, start: 0, end: now.stat.size - 1, still, begin: () => writeHeaders(response, 200, { ...untagged, "Content-Length": now.stat.size }) });
      }
      writeHeaders(response, status, sent);
      return response.end(body);
    }
    const taken = held;
    held = null;
    return await sendStreamed(taken, response, { stat, start, end, still, pinned, begin: () => writeHeaders(response, status, sent) });
  } catch {
    // A failure (the file unreadable meanwhile): 500 while nothing of the answer went out (the length and range it was to have taken
    // back), else cut off.
    if (!response.headersSent && !response.destroyed) {
      for (const name of ["Content-Length", "Content-Range", "ETag"]) response.removeHeader?.(name);
      writeHeaders(response, 500, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      response.end("Error");
    } else response.destroy?.();
  } finally {
    await held?.close().catch(() => {});
  }
}

// Bytes `start` to `end` of the file `handle` holds (its stat as tagged `stat`) sent as `response`'s body: above. `begin` writes its
// status and headers, once the first chunk is read and the file looked at (nothing is written before: a pinned request that finds the
// file changed by then is answered 412, `pinned`, and a 412 has none of the headers that were to be).
// Gone already before this (while the file was opened and checked: the response destroyed, its "close" long past and never heard
// again, its drain never coming) nothing is read at all (the review of 2026-12-12: a reader gone early held the handle until the server
// stopped). The handle closed whatever happens.
async function sendStreamed(handle, response, { stat, start, end, still, begin, pinned = null }) {
  let gone = false;
  const away = () => { gone = true; };
  response.once("close", away);
  if (response.destroyed) gone = true;
  flowing += 1;
  let begun = false;
  try {
    let looked = 0;
    for (let position = start; position <= end && !gone;) {
      const length = Math.min(STREAM_CHUNK, end - position + 1);
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, position);
      position += length;
      looked += length;
      const now = await handle.stat().catch(() => null);
      if (bytesRead !== length || !unchanged(stat, now)) throw new Changed(unchanged(stat, now) ? null : now);
      if (still && (looked >= STILL_EVERY || position > end)) {
        looked = 0;
        if (!(await stillThere(handle, still))) throw new Changed(null);
      }
      if (gone || response.destroyed) break;
      if (!begun) {
        begun = true;
        begin();
      }
      if (!response.write(buffer)) {
        await new Promise((resolve) => {
          if (response.destroyed) return resolve();
          const done = () => { response.off("drain", done); response.off("close", done); resolve(); };
          response.once("drain", done);
          response.once("close", done);
        });
      }
    }
    if (!gone && !response.destroyed) {
      if (!begun) begin();
      response.end();
    }
  } catch (error) {
    // Nothing written yet and a pinned request: the version it names is gone (412); else the connection is cut.
    if (!begun && pinned !== null && error instanceof Changed && !response.destroyed) refuse(response, error.stat);
    else response.destroy();
  } finally {
    flowing -= 1;
    response.off("close", away);
    await handle.close().catch(() => {});
  }
}

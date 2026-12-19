import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";

// The one answer of a file's bytes (src/server/file-answer.mjs; docs/folders.md "Sending a file's bytes") and a preview's file
// (src/server/file-preview.mjs through 全部文件's entry-file, src/server/folder-entries.mjs; docs/folders.md "Previews"):
//   1. parseRange: one range (a-b, a-, -n), a range past the end or one ending before its start "bad", several or one that does not
//      parse the whole (null).
//   2. answerFile over HTTP: the whole 200 (its tag, Accept-Ranges, its length), a range 206 of exactly its bytes, 416 with bytes */size,
//      several ranges the whole, If-Range its tag 206 and another (a weak one, a date) the whole, If-None-Match 304 (weak, *, one of
//      several), HEAD headers alone (a Range ignored), `v=` pinning: another stamp 412 { reason "changed", stamp }, its own the bytes.
//   3. a large file (past WHOLE_MOST) sent as it is read: a range across chunks exact; a reader gone mid-way: its handle closed and
//      nothing in flight; the file written as it is sent: cut off, never complete; its name leading to another file by then (swapped):
//      cut off, what came a prefix of the first version alone; a file swapped by a rename over it on the disk too.
//   4. a small one read whole and changed as it was read (a handle that says so): pinned 412, a range cut off, the whole read anew (what is
//      there now, untagged, its length its bytes'); and, on real files, the races of the answer (a writer between the open and the read):
//      a whole file grown, shrunk, emptied or grown past WHOLE_MOST: the file as it is now; a pinned large file changed before its first
//      chunk: 412 with its stamp now and a 412's headers alone, unpinned: cut off.
//   5. a preview's file: Sec-Fetch-Site another site 403; Sec-Fetch-Dest by its kind (a picture's img, a sound's or a video's element, a
//      PDF's reader and frames) and a page at the top 403; its headers by its kind (a picture's sandbox, a PDF's none and inline, the
//      row's media type); a picture past its pixels or an SVG past its bytes 413 (said before anything decodes it); v= pinning, any
//      other v= a cache's key; a link, a path out, a file of no preview's kind 404.

const { WHOLE_MOST, STILL_EVERY, answerFile, answersInFlight, parseRange, stampOf, stampShaped } = await import("../../src/server/file-answer.mjs");
const { serveStamped } = await import("../../src/server/media-route.mjs");
const { entryFileAnswer } = await import("../../src/server/folder-entries.mjs");

const temporary = removedAtExit(await fsp.mkdtemp(path.join(os.tmpdir(), "gallery-file-answer-")));
const write = async (file, content) => {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content);
};
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (await test()) return true;
  return false;
};
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const raw = (url, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
  const request = http.request(url, { method, headers }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks), complete: response.complete }));
    response.on("aborted", () => resolve({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks), complete: false }));
    response.on("error", () => resolve({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks), complete: false }));
  });
  request.on("error", (error) => resolve({ status: 0, error, bytes: Buffer.alloc(0), complete: false }));
  request.end();
});
// Every file handle opened from here on: that each answer closes its own (a FileHandle's fd is -1 once closed).
const opened = [];
const realOpen = fsp.open;
fsp.open = async function open(file, ...rest) {
  const handle = await realOpen.call(this, file, ...rest);
  opened.push({ file: String(file), handle });
  return handle;
};
const handlesOf = (name) => opened.filter((each) => path.basename(each.file) === name);
const allClosed = (name) => until(() => handlesOf(name).every((each) => each.handle.fd === -1), 3000);
// Bytes 0..n-1 of a pattern no two places of a few MB share at a glance (each byte its offset's low byte mixed with the 64 KB chunk's).
const pattern = (size, seed = 0) => {
  const bytes = Buffer.alloc(size);
  for (let at = 0; at < size; at++) bytes[at] = (at + Math.floor(at / 65536) * 7 + seed) & 255;
  return bytes;
};

// ---------- 1. parseRange ----------
{
  assert.deepEqual(parseRange("bytes=0-", 1000), { start: 0, end: 999 }, "bytes=0-: the whole as a range");
  assert.deepEqual(parseRange("bytes=-500", 1000), { start: 500, end: 999 }, "bytes=-500: the last 500");
  assert.deepEqual(parseRange("bytes=-5000", 1000), { start: 0, end: 999 }, "a suffix longer than the file: all of it");
  assert.deepEqual(parseRange("bytes=10-19", 1000), { start: 10, end: 19 });
  assert.deepEqual(parseRange("bytes=990-5000", 1000), { start: 990, end: 999 }, "an end past the file: its last byte");
  assert.deepEqual(parseRange("Bytes=1-1", 1000), { start: 1, end: 1 }, "the unit's case is no matter");
  assert.deepEqual(parseRange(" bytes=1-2 ", 1000), { start: 1, end: 2 });
  assert.equal(parseRange("bytes=10-5", 1000), "bad", "an end before its start: 416");
  assert.equal(parseRange("bytes=1000-", 1000), "bad", "past the end: 416");
  assert.equal(parseRange("bytes=99999999999999999999999-", 1000), "bad");
  assert.equal(parseRange("bytes=-0", 1000), "bad", "a suffix of none: 416");
  assert.equal(parseRange("bytes=0-", 0), "bad", "an empty file has no byte to give");
  assert.equal(parseRange("bytes=-1", 0), "bad");
  for (const whole of [undefined, "", "bytes=0-1,5-6", "bytes=0-1, 4-", "items=0-5", "bytes=-", "bytes=a-b", "bytes=1-2-3", "bytes= ", "bytes=0x10-", `bytes=0-${"9".repeat(300)}`]) {
    assert.equal(parseRange(whole, 1000), null, `${JSON.stringify(whole)}: the whole file`);
  }
  assert.deepEqual(parseRange("bytes=5-9,", 1000), { start: 5, end: 9 }, "a list of one (an empty element dropped)");
  assert.equal(stampShaped("0123456789ab"), true);
  for (const not of ["1734567890123", "0123456789AB", "0123456789a", "", null, "0123456789abc"]) assert.equal(stampShaped(not), false, String(not));
}

// ---------- 2. answerFile over HTTP ----------
const served = new Map(); // a path -> { file, headers, still, pinned }
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const at = served.get(url.pathname);
  if (!at) {
    response.statusCode = 404;
    return response.end();
  }
  const v = url.searchParams.get("v");
  void serveStamped(request, response, at.file, at.headers ?? { "Content-Type": "application/octet-stream" }, at.still ?? (async () => at.file), { pinned: stampShaped(v) ? v : null });
});
await listen(server);
const origin = `http://127.0.0.1:${server.address().port}`;
try {
  const small = path.join(temporary, "small.bin");
  const smallBytes = pattern(1000);
  await write(small, smallBytes);
  served.set("/small", { file: small });
  const whole = await raw(`${origin}/small`);
  const tag = `"${stampOf(await fsp.stat(small))}"`;
  assert.deepEqual([whole.status, whole.headers.etag, whole.headers["accept-ranges"], Number(whole.headers["content-length"])], [200, tag, "bytes", 1000], "the whole: its stamp its tag, ranges said");
  assert.ok(whole.bytes.equals(smallBytes));
  const part = await raw(`${origin}/small`, { headers: { Range: "bytes=10-19" } });
  assert.deepEqual([part.status, part.headers["content-range"], Number(part.headers["content-length"]), part.headers.etag], [206, "bytes 10-19/1000", 10, tag], "a range: 206");
  assert.ok(part.bytes.equals(smallBytes.subarray(10, 20)), "exactly its bytes");
  const tail = await raw(`${origin}/small`, { headers: { Range: "bytes=-100" } });
  assert.deepEqual([tail.status, tail.headers["content-range"]], [206, "bytes 900-999/1000"]);
  assert.ok(tail.bytes.equals(smallBytes.subarray(900)));
  const from = await raw(`${origin}/small`, { headers: { Range: "bytes=0-" } });
  assert.deepEqual([from.status, from.headers["content-range"], from.bytes.length], [206, "bytes 0-999/1000", 1000], "bytes=0- (what a video asks first): 206 of all of it");
  for (const bad of ["bytes=10-5", "bytes=1000-", "bytes=5000-6000"]) {
    const refused = await raw(`${origin}/small`, { headers: { Range: bad } });
    assert.deepEqual([refused.status, refused.headers["content-range"], refused.bytes.length], [416, "bytes */1000", 0], `${bad}: 416`);
  }
  const several = await raw(`${origin}/small`, { headers: { Range: "bytes=0-1,5-6" } });
  assert.deepEqual([several.status, several.bytes.length], [200, 1000], "several ranges: the whole (one answer, no multipart)");
  const ifRange = await raw(`${origin}/small`, { headers: { Range: "bytes=0-9", "If-Range": tag } });
  assert.deepEqual([ifRange.status, ifRange.bytes.length], [206, 10], "If-Range its tag: the range");
  for (const other of ['"000000000000"', `W/${tag}`, "Wed, 21 Oct 2015 07:28:00 GMT"]) {
    const stale = await raw(`${origin}/small`, { headers: { Range: "bytes=0-9", "If-Range": other } });
    assert.deepEqual([stale.status, stale.bytes.length], [200, 1000], `If-Range ${other}: the whole (its tag strongly compared alone)`);
  }
  for (const held of [tag, `W/${tag}`, "*", `"aaaaaaaaaaaa", ${tag}`]) {
    const fresh = await raw(`${origin}/small`, { headers: { "If-None-Match": held } });
    assert.deepEqual([fresh.status, fresh.bytes.length, fresh.headers.etag], [304, 0, tag], `If-None-Match ${held}: 304`);
  }
  assert.equal((await raw(`${origin}/small`, { headers: { "If-None-Match": '"aaaaaaaaaaaa"' } })).status, 200, "another tag: the bytes");
  const head = await raw(`${origin}/small`, { method: "HEAD" });
  assert.deepEqual([head.status, head.bytes.length, Number(head.headers["content-length"]), head.headers["accept-ranges"]], [200, 0, 1000, "bytes"], "HEAD: the headers alone");
  const headRange = await raw(`${origin}/small`, { method: "HEAD", headers: { Range: "bytes=0-9" } });
  assert.deepEqual([headRange.status, Number(headRange.headers["content-length"])], [200, 1000], "HEAD with a Range: no range (GET's alone)");
  const stamp = stampOf(await fsp.stat(small));
  const pinnedOk = await raw(`${origin}/small?v=${stamp}`);
  assert.deepEqual([pinnedOk.status, pinnedOk.bytes.length], [200, 1000], "v= its own stamp: the bytes");
  const pinnedOff = await raw(`${origin}/small?v=000000000000`, { headers: { Range: "bytes=0-9" } });
  assert.equal(pinnedOff.status, 412, "v= another stamp: 412, even for a range");
  assert.deepEqual(JSON.parse(pinnedOff.bytes.toString("utf8")), { ok: false, reason: "changed", stamp }, "its reason and the stamp now");
  assert.equal((await raw(`${origin}/small?v=000000000000`, { headers: { "If-None-Match": tag } })).status, 412, "pinned to another: 412 before a 304");
  assert.equal((await raw(`${origin}/small?v=1734567890123`)).status, 200, "a v= of no stamp's shape: a cache's key alone");
  const empty = path.join(temporary, "empty.bin");
  await write(empty, "");
  served.set("/empty", { file: empty });
  const none = await raw(`${origin}/empty`);
  assert.deepEqual([none.status, none.bytes.length, Number(none.headers["content-length"])], [200, 0, 0], "an empty file: 200, nothing");
  assert.equal((await raw(`${origin}/empty`, { headers: { Range: "bytes=0-" } })).status, 416, "a range of an empty file: 416");
  assert.ok(await allClosed("small.bin") && await allClosed("empty.bin"), "each answer's handle closed (a 304, a HEAD, a 416, a 412 among them)");

  // ---------- 3. a large file, sent as it is read ----------
  const large = path.join(temporary, "large.bin");
  const size = WHOLE_MOST * 3 + 4321;
  const largeBytes = pattern(size, 3);
  await write(large, largeBytes);
  served.set("/large", { file: large });
  const all = await raw(`${origin}/large`);
  assert.deepEqual([all.status, all.bytes.length, all.complete], [200, size, true]);
  assert.ok(all.bytes.equals(largeBytes), "the whole, chunk by chunk");
  const across = await raw(`${origin}/large`, { headers: { Range: `bytes=${WHOLE_MOST - 7}-${WHOLE_MOST * 2 + 100}` } });
  assert.deepEqual([across.status, across.headers["content-range"], across.bytes.length], [206, `bytes ${WHOLE_MOST - 7}-${WHOLE_MOST * 2 + 100}/${size}`, WHOLE_MOST + 108], "a range across chunks: 206");
  assert.ok(across.bytes.equals(largeBytes.subarray(WHOLE_MOST - 7, WHOLE_MOST * 2 + 101)), "exactly its bytes");
  const end = await raw(`${origin}/large`, { headers: { Range: `bytes=${size - 70000}-` } });
  assert.ok(end.status === 206 && end.bytes.equals(largeBytes.subarray(size - 70000)), "to the end (a video sought near its end)");
  assert.ok(await allClosed("large.bin"));
  assert.equal(answersInFlight(), 0, "none in flight once each is sent");
  // The reader gone after its first bytes: nothing more read, its handle closed, none in flight.
  let during = 0;
  await new Promise((resolve) => {
    const request = http.get(`${origin}/large`, (response) => response.once("data", () => {
      during = answersInFlight();
      request.destroy();
      resolve();
    }));
    request.on("error", () => {});
  });
  assert.equal(during, 1, "one in flight as it is sent");
  assert.ok(await allClosed("large.bin"), "a reader gone mid-way: its handle closed");
  assert.ok(await until(() => answersInFlight() === 0), "and none in flight");
  // Written as it is sent: cut off, never complete.
  const growing = path.join(temporary, "growing.bin");
  await write(growing, pattern(size));
  served.set("/growing", { file: growing });
  const cut = await new Promise((resolve) => {
    const chunks = [];
    const request = http.get(`${origin}/growing`, (response) => {
      response.pause();
      fsp.appendFile(growing, "more").then(() => {
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve({ complete: response.complete, bytes: Buffer.concat(chunks) }));
        response.on("aborted", () => resolve({ complete: false, bytes: Buffer.concat(chunks) }));
        response.on("error", () => resolve({ complete: false, bytes: Buffer.concat(chunks) }));
        response.resume();
      });
    });
    request.on("error", () => resolve({ complete: false, bytes: Buffer.alloc(0) }));
  });
  assert.equal(cut.complete, false, `written as it was sent: cut off (${cut.bytes.length} of ${size} bytes)`);
  assert.ok(cut.bytes.length < size && cut.bytes.equals(pattern(size).subarray(0, cut.bytes.length)), "what came: the first version's bytes alone");
  assert.ok(await allClosed("growing.bin") && await until(() => answersInFlight() === 0), "its handle closed, none in flight");
  // Its name leading to another file by then (the path swapped): cut off once it is looked at again (every STILL_EVERY bytes).
  const first = path.join(temporary, "first.bin");
  const second = path.join(temporary, "second.bin");
  await write(first, pattern(size, 1));
  await write(second, pattern(size, 2));
  let looks = 0;
  served.set("/swapped", { file: first, still: async () => (++looks <= 2 ? first : second) });
  const swapped = await raw(`${origin}/swapped`);
  assert.equal(swapped.complete, false, "its name leads to another file as it is sent: cut off");
  assert.ok(swapped.bytes.length < size && swapped.bytes.length >= STILL_EVERY - 65536 && swapped.bytes.equals(pattern(size, 1).subarray(0, swapped.bytes.length)), `a prefix of the first file alone (${swapped.bytes.length} bytes)`);
  assert.ok(await allClosed("first.bin"));
  // A rename over it on the disk (where the system lets a file open for reading be replaced).
  const film = path.join(temporary, "film.bin");
  await write(film, pattern(size, 4));
  served.set("/film", { file: film });
  const replaced = await new Promise((resolve) => {
    const chunks = [];
    const request = http.get(`${origin}/film`, (response) => {
      response.pause();
      const swap = path.join(temporary, "film-new.bin");
      fsp.writeFile(swap, pattern(size, 5)).then(() => fsp.rename(swap, film)).then(() => true, () => false).then((renamed) => {
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve({ renamed, complete: response.complete, bytes: Buffer.concat(chunks) }));
        response.on("aborted", () => resolve({ renamed, complete: false, bytes: Buffer.concat(chunks) }));
        response.on("error", () => resolve({ renamed, complete: false, bytes: Buffer.concat(chunks) }));
        response.resume();
      });
    });
    request.on("error", () => resolve({ renamed: null, complete: false, bytes: Buffer.alloc(0) }));
  });
  if (replaced.renamed) {
    assert.equal(replaced.complete, false, "replaced by a rename as it was sent: cut off");
    assert.ok(replaced.bytes.equals(pattern(size, 4).subarray(0, replaced.bytes.length)), "what came: the old version's bytes alone");
  }
  assert.ok(await allClosed("film.bin") && await until(() => answersInFlight() === 0), "its handle closed, none in flight");

  // ---------- 4. a small file changed as it was read ----------
  const answerOf = async (options, request) => {
    const answer = { status: 0, headers: {}, body: null, destroyed: false };
    const response = {
      set statusCode(status) { answer.status = status; },
      setHeader(name, value) { answer.headers[name.toLowerCase()] = value; },
      end(body) { answer.body = body ?? null; },
      destroy() { answer.destroyed = true; },
    };
    await answerFile({ method: "GET", headers: {}, ...request }, response, options);
    return answer;
  };
  const before = { size: 10, mtimeMs: 1, ctimeMs: 1 };
  let closed = 0;
  const changing = () => ({
    read: async (buffer, offset, length) => ({ bytesRead: buffer.fill(1, offset, offset + length) && length }),
    stat: async () => ({ size: 11, mtimeMs: 2, ctimeMs: 2 }),
    close: async () => { closed += 1; },
  });
  const pinnedNow = await answerOf({ handle: changing(), stat: before, pinned: stampOf(before) });
  assert.equal(pinnedNow.status, 412, "pinned, changed as it was read: 412");
  assert.equal(JSON.parse(pinnedNow.body).stamp, stampOf({ size: 11, mtimeMs: 2, ctimeMs: 2 }), "its stamp now");
  const rangeNow = await answerOf({ handle: changing(), stat: before }, { headers: { range: "bytes=0-4" } });
  assert.equal(rangeNow.destroyed, true, "a range, changed as it was read: cut off");
  const wholeNow = await answerOf({ handle: changing(), stat: before });
  assert.deepEqual([wholeNow.status, wholeNow.headers.etag, wholeNow.body?.length, Number(wholeNow.headers["content-length"])], [200, undefined, 11, 11], "the whole, changed as it was read: what is there now, read whole, untagged, its length its own");
  assert.equal(closed, 3, "each handle closed");
  // A file that never holds still while it is read again: what was read last, its length what it is (never a length of another read).
  let churn = 10;
  const churning = () => ({
    read: async (buffer, offset, length) => ({ bytesRead: buffer.fill(1, offset, offset + length) && length }),
    stat: async () => ({ size: (churn += 1), mtimeMs: churn, ctimeMs: churn }),
    close: async () => {},
  });
  const unsteady = await answerOf({ handle: churning(), stat: before });
  assert.deepEqual([unsteady.status, unsteady.headers.etag, unsteady.body?.length > 10, Number(unsteady.headers["content-length"]) === unsteady.body?.length], [200, undefined, true, true], "a file that changes at every look: what was read last, its length its own");

  // ---------- 4b. the races of the answer (a handle whose first read runs a writer: between the open and the read) ----------
  const races = new Map(); // a path -> async (request, response) answering it
  const racing = http.createServer((request, response) => void races.get(new URL(request.url, "http://127.0.0.1").pathname)?.(request, response));
  await listen(racing);
  const raced = `http://127.0.0.1:${racing.address().port}`;
  // A handle that runs `writer` once, just before its first read.
  const afterOpen = (handle, writer) => {
    let first = true;
    return new Proxy(handle, { get(target, key) {
      if (key === "read") return async (...args) => { if (first) { first = false; await writer(); } return target.read(...args); };
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    } });
  };
  const race = (name, file, options, writer) => races.set(name, async (request, response) => {
    const handle = await fsp.open(file, "r");
    const stat = await handle.stat();
    await answerFile(request, response, { handle: afterOpen(handle, writer), stat, ...(typeof options === "function" ? options(stat) : options) });
  });
  let clock = Date.now() + 60000;
  const touched = async (file) => { // its time moved on (every call a later one), its size the same
    const later = new Date((clock += 1000));
    await fsp.utimes(file, later, later);
  };
  // A. a small file that grows (or shrinks) between its open and its read: the whole file as it is now, untagged, its length its bytes'
  //    (not the first bytes of the new one under the old length: what an answer of the old size sent).
  for (const [name, after, why] of [["grows", pattern(150 * 1024, 9), "grown"], ["shrinks", pattern(30 * 1024, 8), "shrunk"], ["large", pattern(WHOLE_MOST * 2 + 17, 7), "grown past WHOLE_MOST"], ["empties", Buffer.alloc(0), "emptied"]]) {
    const file = path.join(temporary, `${name}.png`);
    await write(file, pattern(100 * 1024, 1));
    race(`/${name}`, file, { headers: { "Content-Type": "image/png" } }, () => fsp.writeFile(file, after));
    const got = await raw(`${raced}/${name}`);
    assert.deepEqual([got.status, got.headers.etag, got.complete, Number(got.headers["content-length"]), got.bytes.length], [200, undefined, true, after.length, after.length], `a whole file ${why} before it was read: 200 untagged, its length the new one's`);
    assert.ok(got.bytes.equals(after), `${name}: the file as it is now, whole`);
    assert.ok(await allClosed(`${name}.png`) && await until(() => answersInFlight() === 0), `${name}: its handle closed, none in flight`);
  }
  {
    const file = path.join(temporary, "ranged.png");
    await write(file, pattern(100 * 1024, 1));
    race("/ranged", file, { headers: { "Content-Type": "image/png" } }, () => fsp.writeFile(file, pattern(150 * 1024, 9)));
    const got = await raw(`${raced}/ranged`, { headers: { Range: "bytes=0-99" } });
    assert.equal(got.status, 0, "a range of a file that changed before it was read: cut off, no status");
    const pinned = path.join(temporary, "pinned-small.png");
    await write(pinned, pattern(100 * 1024, 1));
    race("/pinned-small", pinned, (stat) => ({ headers: { "Content-Type": "image/png" }, pinned: stampOf(stat) }), () => fsp.writeFile(pinned, pattern(150 * 1024, 9)));
    const refused = await raw(`${raced}/pinned-small`);
    assert.deepEqual([refused.status, JSON.parse(refused.bytes.toString("utf8"))], [412, { ok: false, reason: "changed", stamp: stampOf(await fsp.stat(pinned)) }], "pinned, a small file that grew: 412 with its stamp now");
  }
  // B. a large file that changes between its open and its first chunk: pinned, 412 { reason: "changed", stamp }, and nothing of the
  //    answer that was to be (its length, range, type or disposition: the headers of a 412 are its own); unpinned, cut off as before.
  {
    const file = path.join(temporary, "changing.pdf");
    await write(file, pattern(3 * 1024 * 1024, 2));
    const route = { "Content-Type": "application/pdf", "Content-Disposition": "inline", "X-Route": "its own" };
    race("/pinned-large", file, (stat) => ({ headers: route, pinned: stampOf(stat) }), () => touched(file));
    const now = async () => stampOf(await fsp.stat(file));
    const refused = await raw(`${raced}/pinned-large`, { headers: { Range: "bytes=0-2097151" } });
    assert.equal(refused.status, 412, "pinned, a large file changed before its first chunk: 412 (the connection was reset before)");
    assert.deepEqual(JSON.parse(refused.bytes.toString("utf8")), { ok: false, reason: "changed", stamp: await now() }, "its reason and its stamp now");
    assert.deepEqual([refused.complete, refused.headers["content-type"], refused.headers["content-disposition"], refused.headers["x-route"], refused.headers["content-range"], refused.headers["accept-ranges"], refused.headers["content-length"] ? Number(refused.headers["content-length"]) === refused.bytes.length : true], [true, "application/json; charset=utf-8", undefined, undefined, undefined, undefined, true], "a 412's headers are its own (not the route's, not a range's)");
    const whole = await raw(`${raced}/pinned-large`);
    assert.equal(whole.status, 412, "pinned, the whole of it: 412 as well");
    race("/unpinned-large", file, { headers: route }, () => touched(file));
    const cut = await raw(`${raced}/unpinned-large`);
    assert.deepEqual([cut.status, cut.bytes.length, cut.complete], [0, 0, false], "unpinned, a large file changed before its first chunk: cut off (nothing sent), as before");
    assert.ok(await allClosed("changing.pdf") && await until(() => answersInFlight() === 0), "each handle closed, none in flight");
  }
  racing.close();
} finally {
  server.close();
}

// ---------- 5. a preview's file (全部文件's entry-file) ----------
{
  const root = path.join(temporary, "folder");
  const png = (width, height) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.from([width >>> 24, (width >>> 16) & 255, (width >>> 8) & 255, width & 255, height >>> 24, (height >>> 16) & 255, (height >>> 8) & 255, height & 255, 8, 6, 0, 0, 0, 0, 0, 0, 0])]);
  await write(path.join(root, "pics", "shot.png"), png(640, 480));
  await write(path.join(root, "pics", "bomb.png"), png(50000, 50000));
  await write(path.join(root, "pics", "icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><script>alert(1)</script></svg>');
  await write(path.join(root, "pics", "huge.svg"), Buffer.concat([Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">'), Buffer.alloc(21 * 1024 * 1024, 32), Buffer.from("</svg>")]));
  await write(path.join(root, "paper.pdf"), "%PDF-1.4\n%%EOF\n");
  await write(path.join(root, "song.flac"), Buffer.concat([Buffer.from("fLaC"), Buffer.alloc(100)]));
  await write(path.join(root, "clip.mp4"), Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftypisom"), Buffer.alloc(4), Buffer.from("isom"), pattern(5000)]));
  await write(path.join(root, "notes.txt"), "words\n");
  await write(path.join(temporary, "outside", "x.png"), png(10, 10));
  const linked = await fsp.symlink(path.join(temporary, "outside"), path.join(root, "out"), "junction").then(() => true, () => false);
  const preview = http.createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    void entryFileAnswer({ root }, request, response, url.searchParams.get("path") ?? "");
  });
  await listen(preview);
  const at = (relative, query = "") => `http://127.0.0.1:${preview.address().port}/__gallery/folder/entry-file?path=${encodeURIComponent(relative)}${query}`;
  try {
    const shot = await raw(at("pics/shot.png"), { headers: { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "image" } });
    assert.equal(shot.status, 200);
    assert.deepEqual([shot.headers["content-type"], shot.headers["content-security-policy"], shot.headers["x-content-type-options"], shot.headers["cache-control"], shot.headers["accept-ranges"]], ["image/png", "sandbox", "nosniff", "private, no-cache", "bytes"], "a picture: sandboxed, nosniff, its tag makes a return a 304");
    assert.equal((await raw(at("pics/shot.png"), { headers: { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "image" } })).status, 403, "another site's page: refused");
    assert.equal((await raw(at("pics/shot.png"), { headers: { "Sec-Fetch-Site": "same-site", "Sec-Fetch-Dest": "image" } })).status, 403, "another port of this computer (same-site): refused");
    for (const [relative, dest] of [["pics/shot.png", "document"], ["pics/icon.svg", "document"], ["pics/shot.png", "script"], ["pics/shot.png", "iframe"], ["clip.mp4", "image"], ["clip.mp4", "document"], ["paper.pdf", "image"], ["paper.pdf", "document"], ["song.flac", "worker"]]) {
      const refused = await raw(at(relative), { headers: { "Sec-Fetch-Site": "none", "Sec-Fetch-Dest": dest } });
      assert.deepEqual([refused.status, JSON.parse(refused.bytes.toString("utf8")).reason], [403, "dest"], `${relative} as ${dest}: refused`);
    }
    for (const [relative, dest] of [["pics/shot.png", "empty"], ["clip.mp4", "video"], ["clip.mp4", "empty"], ["song.flac", "audio"], ["song.flac", "video"], ["paper.pdf", "empty"], ["paper.pdf", "iframe"], ["paper.pdf", "embed"], ["paper.pdf", "object"]]) {
      assert.equal((await raw(at(relative), { headers: { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": dest } })).status, 200, `${relative} as ${dest}`);
    }
    assert.equal((await raw(at("pics/shot.png"))).status, 200, "a browser that says neither: answered");
    const svg = await raw(at("pics/icon.svg"), { headers: { "Sec-Fetch-Dest": "image" } });
    assert.deepEqual([svg.headers["content-type"], svg.headers["content-security-policy"]], ["image/svg+xml", "sandbox"], "an SVG: its script runs nowhere");
    const pdf = await raw(at("paper.pdf"), { headers: { "Sec-Fetch-Dest": "iframe" } });
    assert.deepEqual([pdf.headers["content-type"], pdf.headers["content-security-policy"], pdf.headers["content-disposition"], pdf.headers["x-content-type-options"]], ["application/pdf", undefined, "inline", "nosniff"], "a PDF: the browser's own reader may show it (no sandbox), inline");
    const flac = await raw(at("song.flac"), { headers: { "Sec-Fetch-Dest": "audio" } });
    assert.deepEqual([flac.headers["content-type"], flac.headers["content-security-policy"]], ["audio/flac", "sandbox"], "a sound: its row's media type");
    const clip = await raw(at("clip.mp4"), { headers: { "Sec-Fetch-Dest": "video", Range: "bytes=100-199" } });
    assert.deepEqual([clip.status, clip.headers["content-type"], clip.bytes.length], [206, "video/mp4", 100], "a video sought: 206");
    const bomb = await raw(at("pics/bomb.png"), { headers: { "Sec-Fetch-Dest": "image" } });
    assert.deepEqual([bomb.status, JSON.parse(bomb.bytes.toString("utf8"))], [413, { ok: false, reason: "large", large: "pixels" }], "50000 × 50000 from its head: 413, nothing decodes it");
    const huge = await raw(at("pics/huge.svg"), { headers: { "Sec-Fetch-Dest": "image" } });
    assert.deepEqual([huge.status, JSON.parse(huge.bytes.toString("utf8")).large], [413, "bytes"], "an SVG past 20 MiB: 413");
    const stamp = stampOf(await fsp.stat(path.join(root, "pics", "shot.png")));
    assert.equal(shot.headers.etag, `"${stamp}"`, "its stamp its tag (what its facts say)");
    assert.equal((await raw(at("pics/shot.png", `&v=${stamp}`))).status, 200, "v= its stamp");
    assert.equal((await raw(at("pics/shot.png", "&v=000000000000"))).status, 412, "v= another: 412");
    assert.equal((await raw(at("pics/shot.png", "&t=1734567890123"))).status, 200, "a cache's key: no pin");
    assert.equal((await raw(at("pics/shot.png"), { headers: { "If-None-Match": `"${stamp}"` } })).status, 304, "held already: 304");
    for (const relative of ["notes.txt", "none.png", "../outside/x.png", "pics/../../outside/x.png", "pics", "", ...(linked ? ["out/x.png"] : [])]) {
      assert.equal((await raw(at(relative))).status, 404, `${relative}: none`);
    }
    assert.ok(await allClosed("shot.png") && await allClosed("bomb.png") && await allClosed("huge.svg") && await allClosed("clip.mp4"), "each answer's handle closed (a 413 among them)");
  } finally {
    preview.close();
  }
}

console.log("file-answer: ok");

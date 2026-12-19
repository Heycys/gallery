import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { SNAPSHOT_LIMITS, checkSnapshot, checkSnapshotPlan, sha256Of } from "../../src/core/snapshots.mjs";
import { HOSTS_ROUTE, HOST_ROUTES_V2, createHostRoutes, hostKey } from "../../src/server/host-routes.mjs";
import { UPLOAD_LIMITS, UPLOAD_ROUTE, UPLOAD_STATUS, createHostUploads, uploadPart } from "../../src/server/host-upload.mjs";
import { createSnapshotStore } from "../../src/server/snapshot-store.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// A host's uploads (docs/embed.md "Sources": src/server/host-upload.mjs, the store's putStreamed
// and commit in src/server/snapshot-store.mjs, the plan checkSnapshotPlan of src/core/snapshots.mjs): a plan checked as its bundle
// is and the same snapshot made of it; an object's bytes streamed, hashed and counted as they come, kept once they are its hash's,
// nothing left of one refused, cut off or let go; the store's own objects untouched until a commit, one copy of the bytes two hosts
// send; what a host holds already not sent again, another host's never said; each host's uploads, parts and bytes at once; an
// upload left unused, let go, its host removed, its server closed; an upload of about 200 MB through a server of its own, whose
// heap and buffers do not grow with it. Every host and document here is made up.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "host-upload-")));
const folder = (name) => path.join(root, name);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
const PNG_B = Buffer.concat([PNG, Buffer.from("another")]);
const PNG_C = Buffer.concat([PNG, Buffer.from("a third")]);
const WORDS = "只有上传的这个宿主看得到的正文";
const bundleOf = ({ id = "doc-1", file = "docs/report.md", text = `# 报告\n\n${WORDS}。\n\n![图](a.png)\n`, source = null, resources = [["docs/a.png", PNG]] } = {}) => {
  const bytes = source ?? Buffer.from(text);
  return { artifact: { id, sha256: sha256Of(bytes) }, path: file, format: "markdown", source: new Uint8Array(bytes), resources: resources.map(([where, each]) => ({ path: where, sha256: sha256Of(each), bytes: each })) };
};
// A bundle's plan: its bytes' sizes in their place (what an upload begins with).
const planOf = (bundle) => {
  const { source, resources, ...rest } = bundle;
  return { ...rest, size: source?.length, resources: Array.isArray(resources) ? resources.map((each) => (each && typeof each === "object" ? { path: each.path, sha256: each.sha256, size: each.bytes?.length } : each)) : resources };
};
const overHttp = (value) => ({ ...value, source: Buffer.from(value.source).toString("base64"), resources: value.resources.map((each) => ({ ...each, bytes: Buffer.from(each.bytes).toString("base64") })) });
const objectsOf = (bundle) => new Map([[bundle.artifact.sha256, Buffer.from(bundle.source)], ...bundle.resources.map((each) => [each.sha256, Buffer.from(each.bytes)])]);
const readable = (bytes, parts = 5) => Readable.from(Array.from({ length: parts }, (_, at) => bytes.subarray(Math.floor((bytes.length * at) / parts), Math.floor((bytes.length * (at + 1)) / parts))).filter((part) => part.length), { objectMode: false });
const listed = (where) => (fs.existsSync(where) ? fs.readdirSync(where).sort() : null);
const until = async (ready, what, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!(await ready())) {
    if (Date.now() > end) throw new Error(`waited too long: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

// ---------- the plan: the bundle's checks, its bytes' sizes in their place ----------
{
  const good = bundleOf({ resources: [["docs/a.png", PNG], ["docs/b.png", PNG_B], ["docs/same.png", PNG]] });
  const whole = checkSnapshot(good);
  const planned = checkSnapshotPlan(planOf(good));
  assert.ok(whole.ok && planned.ok);
  assert.deepEqual(planned.manifest, whole.manifest, "the same manifest: the same snapshot");
  assert.deepEqual(planned.objects, whole.objects.map(({ sha256, bytes }) => ({ sha256, size: bytes.length })), "each object once, with its size");
  assert.equal(planned.size, whole.size);
  assert.equal(planned.objects.length, 3, "two paths of one picture: one object");
  // Every refusal of a bundle's fields the same, in the same order.
  const many = (count) => Array.from({ length: count }, (_, at) => ({ path: `r/${at}.png`, sha256: sha256Of(PNG), bytes: PNG }));
  for (const [what, change] of [
    ["no bundle", () => null],
    ["no artifact id", (b) => ({ ...b, artifact: { ...b.artifact, id: "" } })],
    ["an artifact id with a control character", (b) => ({ ...b, artifact: { ...b.artifact, id: "a\nb" } })],
    ["an artifact's hash in upper case", (b) => ({ ...b, artifact: { ...b.artifact, sha256: b.artifact.sha256.toUpperCase() } })],
    ["another format", (b) => ({ ...b, format: "html" })],
    ["a path out", (b) => ({ ...b, path: "../report.md" })],
    ["a path not Markdown's", (b) => ({ ...b, path: "docs/report.txt" })],
    ["a dialect that is a list", (b) => ({ ...b, dialect: [] })],
    ["resources no list", (b) => ({ ...b, resources: {} })],
    ["too many resources", (b) => ({ ...b, resources: many(SNAPSHOT_LIMITS.resources + 1) })],
    ["a resource that is no object", (b) => ({ ...b, resources: [3] })],
    ["a resource's path out", (b) => ({ ...b, resources: [{ ...b.resources[0], path: "docs/../a.png" }] })],
    ["a resource's path the document's in another case", (b) => ({ ...b, resources: [{ ...b.resources[0], path: "DOCS/report.md" }] })],
    ["two resources of one path", (b) => ({ ...b, resources: [b.resources[0], { ...b.resources[1], path: "docs/A.png" }] })],
    ["a resource's hash no hash", (b) => ({ ...b, resources: [{ ...b.resources[0], sha256: "x" }] })],
  ]) {
    const changed = change(good);
    const answer = checkSnapshotPlan(changed && planOf(changed));
    assert.deepEqual([answer.reason, answer.detail], [checkSnapshot(changed).reason, checkSnapshot(changed).detail], what);
    assert.equal(answer.ok, false, what);
  }
  // What a plan alone can be wrong in: its sizes.
  const plan = planOf(good);
  for (const [what, change, reason, detail] of [
    ["no size", { size: undefined }, "shape", "size"],
    ["a negative size", { size: -1 }, "shape", "size"],
    ["a size of a fraction", { size: 1.5 }, "shape", "size"],
    ["a size as words", { size: "12" }, "shape", "size"],
    ["a source past its limit", { size: SNAPSHOT_LIMITS.source + 1 }, "too-large", "source"],
    ["a resource of no size", { resources: [{ ...plan.resources[0], size: null }] }, "shape", "resources[0].size"],
    ["a resource past its limit", { resources: [{ ...plan.resources[0], size: SNAPSHOT_LIMITS.resource + 1 }] }, "too-large", "resources[0]"],
    ["one hash of two sizes", { resources: [plan.resources[0], { ...plan.resources[0], path: "docs/z.png", size: PNG.length + 1 }] }, "digest", "resources[1].size"],
    ["the source's hash of another size", { resources: [{ ...plan.resources[0], sha256: plan.artifact.sha256 }] }, "digest", "resources[0].size"],
    ["all of it past the limit", { resources: Array.from({ length: 9 }, (_, at) => ({ path: `r/${at}.png`, sha256: sha256Of(`object ${at}`), size: SNAPSHOT_LIMITS.resource })) }, "too-large", "all of it"],
  ]) {
    const answer = checkSnapshotPlan({ ...plan, ...change });
    assert.deepEqual([answer.ok, answer.reason, answer.detail], [false, reason, detail], what);
  }
  assert.equal(checkSnapshotPlan({ ...plan, artifact: { ...plan.artifact, sha256: sha256Of("not its bytes") } }).ok, true, "a hash is the bytes' to say, as they come");
  assert.equal(checkSnapshotPlan({ ...plan, size: 0 }).ok, true, "an empty source");
  assert.equal(checkSnapshotPlan({ ...plan, resources: many(SNAPSHOT_LIMITS.resources).map(({ bytes, ...each }) => ({ ...each, size: PNG.length })) }).objects.length, 2, "as many paths as a bundle may have, of one object");
}

// ---------- an upload's paths ----------
{
  const id = "ab".repeat(16);
  const sha = "c".repeat(64);
  assert.deepEqual(uploadPart(`${UPLOAD_ROUTE}/${id}`), { upload: id });
  assert.deepEqual(uploadPart(`${UPLOAD_ROUTE}/${id}/${sha}`), { upload: id, object: sha });
  assert.deepEqual(uploadPart(`${UPLOAD_ROUTE}/${id}/commit`), { upload: id, commit: true });
  for (const bad of [UPLOAD_ROUTE, `${UPLOAD_ROUTE}/`, `${UPLOAD_ROUTE}/${id}/`, `${UPLOAD_ROUTE}/${id.toUpperCase()}`, `${UPLOAD_ROUTE}/${id.slice(1)}`, `${UPLOAD_ROUTE}/${id}0`, `${UPLOAD_ROUTE}/${id}/${sha.toUpperCase()}`, `${UPLOAD_ROUTE}/${id}/${sha.slice(1)}`, `${UPLOAD_ROUTE}/${id}/${sha}/commit`, `${UPLOAD_ROUTE}/${id}/Commit`, `${UPLOAD_ROUTE}/${id}/commit/`, `${UPLOAD_ROUTE}s/${id}`, `/__gallery/host/upload/${id}`, `${UPLOAD_ROUTE}/${id}/..`, null, 3]) assert.equal(uploadPart(bad), null, String(bad));
  assert.ok(HOST_ROUTES_V2.includes(UPLOAD_ROUTE), "the plan's route among v2's");
}

// ---------- the store: an upload's objects streamed, then committed ----------
const A = `h-${"a".repeat(20)}`;
const B = `h-${"b".repeat(20)}`;
{
  const data = folder("store");
  const uploads = path.join(data, "snapshots", "uploads");
  const objects = path.join(data, "snapshots", "objects");
  // What a run before left: gone at this run's first object.
  const left = path.join(uploads, "f".repeat(32));
  fs.mkdirSync(left, { recursive: true });
  fs.writeFileSync(path.join(left, `${"e".repeat(64)}.1234.tmp`), "half");
  const store = createSnapshotStore({ data });
  const one = "1".repeat(32);
  const bundle = bundleOf({ resources: [["docs/a.png", PNG], ["docs/b.png", PNG_B]] });
  const plan = checkSnapshotPlan(planOf(bundle));
  const bytes = objectsOf(bundle);
  const [source, picture, other] = [bundle.artifact.sha256, sha256Of(PNG), sha256Of(PNG_B)];
  const putOne = (sha256, stream, { size = bytes.get(sha256).length, upload = one, signal } = {}) => store.putStreamed(stream, { sha256, size, upload, signal });

  assert.deepEqual(await putOne(picture, readable(PNG)), { ok: true, sha256: picture, size: PNG.length });
  assert.equal(fs.existsSync(left), false, "what the last run left: gone");
  assert.deepEqual(listed(path.join(uploads, one)), [picture], "kept by its hash beside its upload's others");
  assert.deepEqual(listed(objects), null, "none of the store's objects until a commit");

  // Refused: nothing of it left.
  assert.deepEqual(await putOne(other, readable(Buffer.from(PNG_B).fill(1))), { ok: false, reason: "digest" }, "another hash");
  assert.deepEqual(await putOne(other, readable(PNG_B.subarray(1))), { ok: false, reason: "size" }, "fewer bytes");
  const longer = readable(Buffer.concat([PNG_B, Buffer.alloc(200_000)]), 40);
  assert.deepEqual(await putOne(other, longer), { ok: false, reason: "too-large" }, "more bytes");
  assert.equal(longer.destroyed, false, "the rest of it not read, the stream not destroyed: its asker is answered after");
  const stalled = new PassThrough();
  stalled.write(PNG_B.subarray(0, 10));
  const abort = new AbortController();
  const stopped = putOne(other, stalled, { signal: abort.signal });
  await new Promise((resolve) => setTimeout(resolve, 20));
  abort.abort();
  assert.deepEqual(await stopped, { ok: false, reason: "aborted" }, "let go while it came");
  const cut = new PassThrough();
  cut.write(PNG_B.subarray(0, 10));
  const going = putOne(other, cut);
  await new Promise((resolve) => setTimeout(resolve, 20));
  cut.destroy();
  assert.deepEqual(await going, { ok: false, reason: "aborted" }, "its asker gone before its end");
  const aborted = new AbortController();
  aborted.abort();
  assert.deepEqual(await putOne(other, readable(PNG_B), { signal: aborted.signal }), { ok: false, reason: "aborted" }, "let go before it began");
  // Its asker gone before a byte of it was read (as a route still asked who it is): its "close" said already, never said again.
  const waited = (promise) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve("waited for"), 2000))]);
  for (const [what, make] of [
    ["destroyed", () => new PassThrough().end(PNG_B.subarray(0, 10)).destroy()],
    ["destroyed by an error", () => new PassThrough().destroy(new Error("reset"))],
  ]) {
    const gone = make();
    gone.on("error", () => {});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(gone.closed, true, what);
    assert.deepEqual(await waited(putOne(other, gone)), { ok: false, reason: "aborted" }, `its asker gone before it was read (${what}): said at once`);
  }
  assert.deepEqual(listed(path.join(uploads, one)), [picture], "no file left of any of them");
  for (const bad of [{ sha256: "x", size: 1, upload: one }, { sha256: picture, size: -1, upload: one }, { sha256: picture, size: 1, upload: "../x" }, { sha256: picture, size: 1, upload: one.toUpperCase().replace(/1/g, "A") }]) await assert.rejects(store.putStreamed(readable(PNG), bad), /upload/, JSON.stringify(bad));

  // Committed: what the upload lacks said; then the snapshot, its objects moved among the store's.
  assert.deepEqual(await store.commit(plan, { host: A, upload: one }), { ok: false, reason: "incomplete", missing: [source, other].sort() });
  assert.deepEqual([listed(objects), listed(path.join(uploads, one))], [null, [picture]], "nothing moved for a commit that did not happen");
  for (const sha256 of [source, other]) assert.equal((await putOne(sha256, readable(bytes.get(sha256)))).ok, true);
  const made = await store.commit(plan, { host: A, upload: one });
  assert.deepEqual([made.ok, made.id, made.added], [true, checkSnapshot(bundle).manifest.id, true], "the bundle's own snapshot");
  assert.deepEqual(listed(objects), [source, picture, other].sort());
  assert.equal((await store.source(made.id, { host: A })).text, Buffer.from(bundle.source).toString("utf8"));
  assert.deepEqual(Buffer.from((await store.object(made.id, "docs/b.png", { host: A })).bytes), PNG_B);
  assert.equal(await store.state(made.id, { host: B }), "missing", "another host's: none of B's");
  assert.deepEqual([...(await store.heldObjects(A))].sort(), [source, picture, other].sort());
  assert.deepEqual([...(await store.heldObjects(B))], []);
  await store.dropStaged(one);
  assert.equal(listed(path.join(uploads, one)), null);

  // Another host's upload of the same bytes: one copy of each, held by both, each withdrawing its own.
  const two = "2".repeat(32);
  for (const [sha256, each] of bytes) assert.equal((await putOne(sha256, readable(each), { upload: two })).ok, true);
  assert.equal((await store.commit(plan, { host: B, upload: two })).added, true);
  assert.deepEqual(listed(objects), [source, picture, other].sort(), "kept once");
  assert.equal((await store.usage()).objects, 3);
  // A host that names the hashes of bytes it never sent: another's held bytes are none of its.
  const C = `h-${"c".repeat(20)}`;
  assert.deepEqual(await store.commit(plan, { host: C, upload: "6".repeat(32) }), { ok: false, reason: "incomplete", missing: [source, picture, other].sort() }, "the store holds them, for others");
  assert.equal(await store.state(made.id, { host: C }), "missing");
  await store.revoke({ id: made.id }, { host: A });
  assert.deepEqual(Buffer.from((await store.object(made.id, "docs/a.png", { host: B })).bytes), PNG, "the other's as it was");

  // A source that is not UTF-8: refused at the commit, nothing of it kept.
  const latin = bundleOf({ id: "latin", file: "latin.md", source: Buffer.from([0x23, 0x20, 0xe9, 0x74, 0xe9, 0x0a]), resources: [] });
  const three = "3".repeat(32);
  assert.equal((await putOne(latin.artifact.sha256, readable(Buffer.from(latin.source)), { size: latin.source.length, upload: three })).ok, true);
  assert.deepEqual(await store.commit(checkSnapshotPlan(planOf(latin)), { host: A, upload: three }), { ok: false, reason: "unsupported", detail: "the source is not UTF-8" });
  assert.equal(fs.existsSync(path.join(objects, latin.artifact.sha256)), false, "none of the store's objects");
  // A source that is UTF-8 cut across the parts it came in (a character's bytes in two of them), and an empty one.
  const cutText = bundleOf({ id: "cut", file: "cut.md", text: "# 切开的字\n".repeat(3), resources: [] });
  const empty = bundleOf({ id: "empty", file: "empty.md", text: "", resources: [] });
  for (const [each, upload] of [[cutText, "4".repeat(32)], [empty, "5".repeat(32)]]) {
    assert.equal((await putOne(each.artifact.sha256, readable(Buffer.from(each.source), 7), { size: each.source.length, upload })).ok, true);
    assert.equal((await store.commit(checkSnapshotPlan(planOf(each)), { host: A, upload })).ok, true, each.path);
  }
  await store.settled();
}

// ---------- the uploads alone: a host's quota, and a commit as it is made ----------
{
  const real = createSnapshotStore({ data: folder("alone"), quota: 4000 });
  let open;
  const gate = new Promise((resolve) => (open = resolve));
  const store = { ...real, commit: async (...asked) => { await gate; return real.commit(...asked); } };
  const uploads = createHostUploads({ store, now: () => 0 });
  const big = bundleOf({ id: "big", file: "big.md", text: "# big\n", resources: [["r/big.png", Buffer.concat([PNG, Buffer.alloc(5000)])]] });
  assert.deepEqual(await uploads.begin(A, planOf(big)), { ok: false, reason: "too-large", detail: "past the quota" });
  // Its source in, its picture not; the commit held in the store: nothing else of that upload meanwhile.
  const bundle = bundleOf({ id: "held", file: "held.md", text: "# held\n", resources: [["r/a.png", PNG]] });
  const { upload } = await uploads.begin(A, planOf(bundle));
  assert.equal((await uploads.receive(A, upload, bundle.artifact.sha256, readable(Buffer.from(bundle.source)))).ok, true);
  const committing = uploads.commit(A, upload);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const picture = sha256Of(PNG);
  assert.deepEqual(await uploads.receive(A, upload, picture, readable(PNG)), { ok: false, reason: "busy", detail: "the upload is being committed", unread: true }, "a part as it is committed");
  assert.deepEqual(await uploads.commit(A, upload), { ok: false, reason: "busy", detail: "the upload is being committed" });
  assert.deepEqual(await uploads.cancel(A, upload), { ok: false, reason: "busy", detail: "the upload is being committed" });
  // Its host removed as it is: let go once it ends, said so.
  assert.deepEqual(await uploads.forget(A), [upload]);
  assert.deepEqual(uploads.list(A).map((each) => each.upload), [upload], "kept while it is committed");
  open();
  assert.deepEqual(await committing, { ok: false, reason: "missing", detail: "the host was removed" });
  assert.deepEqual(uploads.list(A), []);
  await uploads.close();
  await real.settled();
}

// ---------- through a server: two hosts and their uploads ----------
{
  const data = folder("server");
  let clock = Date.parse("2026-03-01T00:00:00Z");
  const now = () => clock;
  const log = [];
  const say = (line) => log.push(String(line));
  const routes = createHostRoutes({ data, logger: { warn: say, log: say, info: say, error: say }, grantOptions: { now }, storeOptions: { now }, uploadOptions: { now, limits: { bytes: 2_000_000 } } });
  const server = http.createServer((request, response) => void routes.handle(request, response, new URL(request.url, "http://localhost")));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const answers = [];
  const answered = (where, response, resolve) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => {
      const said = Buffer.concat(chunks).toString("utf8");
      answers.push(said);
      let json = null;
      try {
        json = JSON.parse(said);
      } catch {}
      resolve({ status: response.statusCode, json });
    });
  };
  const ask = (where, { key = null, body = {}, method = "POST", headers = {} } = {}) => new Promise((resolve, reject) => {
    const text = JSON.stringify(body);
    const request = http.request({ host: "127.0.0.1", port, path: where, method, headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers } }, (response) => answered(where, response, resolve));
    request.on("error", reject);
    request.end(text);
  });
  // A PUT of `body` (`length` the Content-Length said, none for a chunked body). `hold`: the request handed back with `body`
  // written, the rest of it and its end the caller's.
  const send = (where, { key = null, body = Buffer.alloc(0), method = "PUT", type = "application/octet-stream", length = body.length, chunked = false, headers = {}, hold = false } = {}) => {
    let request;
    const answer = new Promise((resolve, reject) => {
      let got = false;
      request = http.request({ host: "127.0.0.1", port, path: where, method, headers: { ...(type ? { "Content-Type": type } : {}), ...(chunked ? { "Transfer-Encoding": "chunked" } : { "Content-Length": length }), ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers } }, (response) => {
        got = true;
        answered(where, response, resolve);
      });
      // (A refusal answered before the body was all sent: the rest is the server's to read away, an error after it nobody's.)
      request.on("error", (error) => {
        if (!got) reject(error);
      });
    });
    if (hold) {
      request.flushHeaders();
      if (body.length) request.write(body);
      return { request, answer };
    }
    request.end(body);
    return answer;
  };
  const management = await hostKey(data);
  const hosts = (action, body = {}) => ask(HOSTS_ROUTE, { key: management, body: { action, ...body } });
  const [a, b, c] = [await hosts("add", { name: "甲" }), await hosts("add", { name: "乙" }), await hosts("add", { name: "丙" })];
  const [keyA, keyB, keyC] = [a.json.key, b.json.key, c.json.key];
  const [idA, idB, idC] = [a.json.host.id, b.json.host.id, c.json.host.id];
  const begin = (key, bundle, plan = planOf(bundle)) => ask(UPLOAD_ROUTE, { key, body: plan });
  const at = (upload, rest = "") => `${UPLOAD_ROUTE}/${upload}${rest ? `/${rest}` : ""}`;
  const commit = (key, upload) => ask(at(upload, "commit"), { key });
  const staged = (upload) => listed(path.join(data, "snapshots", "uploads", upload));
  const objectsKept = () => listed(path.join(data, "snapshots", "objects")) ?? [];

  // The checks of every route before anything of it is read.
  const sample = "ab".repeat(16);
  const shaSample = "c".repeat(64);
  for (const [where, method, type] of [[UPLOAD_ROUTE, "POST", "application/json"], [at(sample, "commit"), "POST", "application/json"], [at(sample, shaSample), "PUT", "application/octet-stream"], [at(sample), "DELETE", null]]) {
    for (const [what, key, headers, status, reason] of [
      ["no key", null, {}, 401, "key"], ["a wrong key", "0".repeat(64), {}, 401, "key"], ["a key's hash", sha256Of(keyA), {}, 401, "key"], ["the management key", management, {}, 403, "management"],
      ["an Origin", keyA, { Origin: "http://127.0.0.1:5173" }, 403, "origin"], ["an opaque Origin", keyA, { Origin: "null" }, 403, "origin"], ["a browser's same-origin", keyA, { "Sec-Fetch-Site": "same-origin" }, 403, "site"],
    ]) {
      const answer = await send(where, { key, method, type, body: Buffer.from("{}"), headers });
      assert.deepEqual([answer.status, answer.json?.reason], [status, reason], `${method} ${where.slice(UPLOAD_ROUTE.length) || "/"}: ${what}`);
    }
  }
  for (const [where, method, type, status, reason] of [
    [UPLOAD_ROUTE, "PUT", "application/json", 405, "method"], [UPLOAD_ROUTE, "DELETE", "application/json", 405, "method"], [UPLOAD_ROUTE, "POST", "text/plain", 415, "type"],
    [at(sample, "commit"), "PUT", "application/json", 405, "method"], [at(sample, "commit"), "DELETE", "application/json", 405, "method"],
    [at(sample, shaSample), "POST", "application/octet-stream", 405, "method"], [at(sample, shaSample), "GET", null, 405, "method"], [at(sample, shaSample), "DELETE", null, 405, "method"],
    [at(sample, shaSample), "PUT", "application/json", 415, "type"], [at(sample, shaSample), "PUT", null, 415, "type"], [at(sample, shaSample), "PUT", "application/octet-stream; charset=utf-8", 415, "type"],
    [at(sample), "PUT", "application/octet-stream", 405, "method"], [at(sample), "POST", "application/json", 405, "method"],
    [at(sample, shaSample), "PUT", "application/octet-stream", 404, "missing"], [at(sample, "commit"), "POST", "application/json", 404, "missing"], [at(sample), "DELETE", null, 404, "missing"],
  ]) {
    const answer = await send(where, { key: keyA, method, type, body: method === "GET" ? Buffer.alloc(0) : Buffer.from("{}") });
    assert.deepEqual([answer.status, answer.json?.reason], [status, reason], `${method} ${where.slice(UPLOAD_ROUTE.length) || "/"} ${type}`);
  }
  for (const where of [`${UPLOAD_ROUTE}/`, at(sample.toUpperCase()), at(sample, shaSample.toUpperCase()), at(sample, `${shaSample}/x`), at(sample, "Commit"), `${UPLOAD_ROUTE}/%2e%2e/${sample}`]) {
    assert.equal((await send(where, { key: keyA, body: Buffer.from("x") })).status, 404, where);
  }
  assert.equal((await ask(UPLOAD_ROUTE, { key: keyA, body: { x: "y".repeat(UPLOAD_LIMITS.plan) } })).status, 413, "a plan's request past its most");
  for (const [what, plan, status, reason] of [["no plan", {}, 400, "shape"], ["no size", { ...planOf(bundleOf()), size: undefined }, 400, "shape"], ["another format", { ...planOf(bundleOf()), format: "html" }, 415, "unsupported"], ["past a resource's limit", { ...planOf(bundleOf()), resources: [{ path: "a.png", sha256: sha256Of(PNG), size: SNAPSHOT_LIMITS.resource + 1 }] }, 413, "too-large"], ["two paths of one", { ...planOf(bundleOf()), resources: [{ path: "a.png", sha256: sha256Of(PNG), size: PNG.length }, { path: "A.png", sha256: sha256Of(PNG), size: PNG.length }] }, 409, "conflict"]]) {
    const answer = await ask(UPLOAD_ROUTE, { key: keyA, body: plan });
    assert.deepEqual([answer.status, answer.json.reason], [status, reason], what);
  }
  assert.deepEqual(routes.uploads.list(idA), [], "no upload of any of those");

  // An upload whole: its plan, its objects one at a time, its commit.
  const one = bundleOf({ resources: [["docs/a.png", PNG], ["docs/b.png", PNG_B], ["docs/same.png", PNG]] });
  const bytes = objectsOf(one);
  const sha = { source: one.artifact.sha256, a: sha256Of(PNG), b: sha256Of(PNG_B), c: sha256Of(PNG_C) };
  const begun = await begin(keyA, one);
  assert.equal(begun.status, 201);
  const { upload } = begun.json;
  assert.match(upload, /^[0-9a-f]{32}$/);
  assert.deepEqual(begun.json.missing, [sha.source, sha.a, sha.b].sort(), "each object once");
  assert.equal(begun.json.bytes, one.source.length + PNG.length + PNG_B.length);
  assert.equal(begun.json.expires, new Date(clock + UPLOAD_LIMITS.idle).toISOString());
  const early = await commit(keyA, upload);
  assert.deepEqual([early.status, early.json.reason, early.json.missing], [409, "incomplete", begun.json.missing], "nothing came yet");
  for (const [what, key, where, status, reason] of [["another host's upload", keyB, at(upload, sha.a), 404, "missing"], ["an object not of it", keyA, at(upload, sha.c), 404, "missing"]]) {
    const answer = await send(where, { key, body: PNG });
    assert.deepEqual([answer.status, answer.json.reason], [status, reason], what);
  }
  for (const [what, key, action] of [["another's commit", keyB, () => commit(keyB, upload)], ["another's letting go", keyB, () => send(at(upload), { key: keyB, method: "DELETE", type: null })]]) {
    const answer = await action(key);
    assert.deepEqual([answer.status, answer.json.reason], [404, "missing"], what);
  }
  // An object refused: its hash, more bytes (said, or as they came), fewer.
  for (const [what, how, status, reason] of [
    ["another hash", { body: Buffer.from(PNG).fill(7) }, 422, "digest"],
    ["more bytes said", { body: Buffer.concat([PNG, Buffer.from("x")]) }, 413, "too-large"],
    ["fewer bytes said", { body: PNG.subarray(1) }, 400, "size"],
    ["more bytes as they came", { body: Buffer.concat([PNG, Buffer.alloc(300_000)]), chunked: true }, 413, "too-large"],
    ["fewer bytes as they came", { body: PNG.subarray(2), chunked: true }, 400, "size"],
  ]) {
    const answer = await send(at(upload, sha.a), { key: keyA, ...how });
    assert.deepEqual([answer.status, answer.json.reason], [status, reason], what);
    assert.equal(UPLOAD_STATUS[reason], status);
  }
  // A Content-Length other than the object's size: answered before a byte of the body is sent.
  for (const [what, length, status] of [["more said", PNG.length + 1, 413], ["fewer said", PNG.length - 1, 400]]) {
    const { request, answer } = send(at(upload, sha.a), { key: keyA, length, hold: true });
    const answered = await Promise.race([answer, new Promise((resolve) => setTimeout(() => resolve(null), 5000))]);
    request.destroy();
    assert.equal(answered?.status, status, `${what}: answered with nothing of it read`);
  }
  assert.deepEqual(staged(upload), [], "nothing of any of them left");
  // Then its own bytes: what is left said, and once more nothing read.
  const first = await send(at(upload, sha.a), { key: keyA, body: PNG, chunked: true });
  assert.deepEqual([first.status, first.json], [200, { ok: true, object: sha.a, size: PNG.length, missing: [sha.source, sha.b].sort() }]);
  const again = await send(at(upload, sha.a), { key: keyA, body: PNG });
  assert.deepEqual([again.status, again.json.already, again.json.missing], [200, true, [sha.source, sha.b].sort()]);
  assert.equal((await send(at(upload, sha.b), { key: keyA, body: PNG_B })).json.missing.length, 1);
  assert.deepEqual((await send(at(upload, sha.source), { key: keyA, body: bytes.get(sha.source) })).json.missing, []);
  assert.deepEqual(staged(upload), [sha.source, sha.a, sha.b].sort());
  assert.deepEqual(objectsKept(), [], "none of them the store's objects until the commit");
  const committed = await commit(keyA, upload);
  const snapshot = checkSnapshot(one).manifest.id;
  assert.deepEqual([committed.status, committed.json], [201, { ok: true, snapshot, added: true, path: "docs/report.md", resources: ["docs/a.png", "docs/b.png", "docs/same.png"] }], "v2 snapshot's answer, the bundle's own snapshot");
  assert.deepEqual(objectsKept(), [sha.source, sha.a, sha.b].sort());
  assert.equal(staged(upload), null, "its folder gone");
  assert.deepEqual(routes.uploads.list(idA), []);
  for (const answer of [await send(at(upload, sha.a), { key: keyA, body: PNG }), await commit(keyA, upload), await send(at(upload), { key: keyA, method: "DELETE", type: null })]) assert.deepEqual([answer.status, answer.json.reason], [404, "missing"], "a committed upload is none");
  assert.equal((await ask("/__gallery/host/v2/snapshot", { key: keyA, body: overHttp(one) })).json.added, false, "the same snapshot as a bundle of v2's");
  assert.equal((await routes.store.source(snapshot, { host: idA })).text, Buffer.from(one.source).toString("utf8"), "what a panel reads (the content source's store)");
  assert.deepEqual(Buffer.from((await routes.store.object(snapshot, "docs/same.png", { host: idA })).bytes), PNG);
  const granted = await ask("/__gallery/host/v2/grant", { key: keyA, body: { workspace: "w", doc: { provider: "snapshot", id: snapshot }, actions: ["view"], origin: "http://127.0.0.1:5173" } });
  assert.equal(granted.status, 201, "a grant of it");

  // What a host holds already is not sent again; what another host holds is never said.
  const two = bundleOf({ id: "doc-2", text: "# 第二版\n", resources: [["docs/a.png", PNG], ["docs/c.png", PNG_C]] });
  const sha2 = two.artifact.sha256;
  const mine = await begin(keyA, two);
  assert.deepEqual(mine.json.missing, [sha2, sha.c].sort(), "its picture held by this host: not sent again");
  assert.equal(mine.json.bytes, two.source.length + PNG_C.length);
  const theirs = await begin(keyB, two);
  assert.deepEqual(theirs.json.missing, [sha2, sha.a, sha.c].sort(), "another host's are not said: all of it sent");
  // A picture held as the upload began, gone before its commit: sent then.
  for (const sha256 of [sha2, sha.c]) assert.equal((await send(at(mine.json.upload, sha256), { key: keyA, body: objectsOf(two).get(sha256) })).status, 200);
  assert.deepEqual((await ask("/__gallery/host/v2/revoke", { key: keyA, body: { snapshot } })).json.snapshots, [snapshot]);
  assert.deepEqual(await ask("/__gallery/host/v2/revoke", { key: keyA, body: { grant: granted.json.grant.id } }).then((answer) => answer.status), 200);
  assert.equal(objectsKept().includes(sha.a), false, "nobody holds it now");
  const lacking = await commit(keyA, mine.json.upload);
  assert.deepEqual([lacking.status, lacking.json.reason, lacking.json.missing], [409, "incomplete", [sha.a]]);
  assert.equal(routes.uploads.list(idA)[0].bytes, two.source.length + PNG_C.length + PNG.length, "its bytes counted with it");
  assert.equal((await send(at(mine.json.upload, sha.a), { key: keyA, body: PNG })).status, 200);
  assert.equal((await commit(keyA, mine.json.upload)).status, 201);

  // Two hosts that send the same object at once: one copy kept, held by both.
  const theirsAlso = await begin(keyC, two);
  const halves = [theirs.json.upload, theirsAlso.json.upload].map((each, index) => send(at(each, sha.c), { key: [keyB, keyC][index], body: PNG_C.subarray(0, 30), length: PNG_C.length, hold: true }));
  await until(() => routes.uploads.list(idB)[0]?.coming === 1 && routes.uploads.list(idC)[0]?.coming === 1, "both coming in");
  for (const { request } of halves) request.end(PNG_C.subarray(30));
  for (const { answer } of halves) assert.equal((await answer).status, 200);
  // B names a picture it never sent, which A holds: never taken for it.
  assert.equal((await send(at(theirs.json.upload, sha2), { key: keyB, body: objectsOf(two).get(sha2) })).status, 200);
  const named = await commit(keyB, theirs.json.upload);
  assert.deepEqual([named.status, named.json.reason, named.json.missing], [409, "incomplete", [sha.a]], "another host's bytes are never a host's for naming their hash");
  assert.equal((await send(at(theirs.json.upload, sha.a), { key: keyB, body: PNG })).status, 200);
  for (const sha256 of [sha2, sha.a]) assert.equal((await send(at(theirsAlso.json.upload, sha256), { key: keyC, body: objectsOf(two).get(sha256) })).status, 200);
  const [byB, byC] = [await commit(keyB, theirs.json.upload), await commit(keyC, theirsAlso.json.upload)];
  assert.deepEqual([byB.status, byC.status, byB.json.snapshot, byC.json.snapshot], [201, 201, checkSnapshot(two).manifest.id, checkSnapshot(two).manifest.id]);
  assert.equal(objectsKept().filter((name) => name === sha.c).length, 1, "kept once");
  assert.deepEqual(objectsKept(), [sha2, sha.a, sha.c].sort(), "and nothing else beside (the first snapshot withdrawn)");
  for (const host of [idA, idB, idC]) assert.deepEqual(Buffer.from((await routes.store.object(byB.json.snapshot, "docs/c.png", { host })).bytes), PNG_C, host);

  // How many at once: a host's uploads, its bytes, its parts coming in.
  const small = (at) => bundleOf({ id: `small-${at}`, file: `small-${at}.md`, text: `# ${at}\n`, resources: [] });
  const four = [];
  for (let n = 0; n < UPLOAD_LIMITS.uploads; n++) four.push((await begin(keyB, small(n))).json.upload);
  const fifth = await begin(keyB, small(9));
  assert.deepEqual([fifth.status, fifth.json.reason], [429, "busy"], `${UPLOAD_LIMITS.uploads} uploads of a host at once`);
  assert.equal((await begin(keyC, small(9))).status, 201, "another host's own");
  for (const each of four) assert.equal((await send(at(each), { key: keyB, method: "DELETE", type: null })).status, 200);
  const heavy = bundleOf({ id: "heavy", file: "heavy.md", text: "# heavy\n", resources: [["big.png", Buffer.alloc(1_500_000, 3)]] });
  const heavier = bundleOf({ id: "heavier", file: "heavier.md", text: "# heavier\n", resources: [["big.png", Buffer.alloc(1_500_000, 4)]] });
  const heavyUpload = (await begin(keyB, heavy)).json.upload;
  const past = await begin(keyB, heavier);
  assert.deepEqual([past.status, past.json.reason], [429, "busy"], "past the bytes of a host's uploads not yet committed");
  assert.equal((await send(at(heavyUpload), { key: keyB, method: "DELETE", type: null })).status, 200);
  assert.equal((await begin(keyB, heavier)).status, 201, "its bytes let go with it");
  const many = bundleOf({ id: "many", file: "many.md", text: "# many\n", resources: Array.from({ length: 6 }, (_, n) => [`p/${n}.png`, Buffer.concat([PNG, Buffer.from(`picture ${n}`)])]) });
  const manyUpload = (await begin(keyA, many)).json.upload;
  const coming = many.resources.slice(0, UPLOAD_LIMITS.streams).map((each) => send(at(manyUpload, each.sha256), { key: keyA, body: Buffer.from(each.bytes).subarray(0, 5), length: each.bytes.length, hold: true }));
  coming[0].answer.catch(() => {}); // (its asker gone below: no answer)
  await until(() => routes.uploads.list(idA)[0]?.coming === UPLOAD_LIMITS.streams, "the parts coming in");
  const sameOne = await send(at(manyUpload, many.resources[0].sha256), { key: keyA, body: Buffer.from(many.resources[0].bytes) });
  assert.deepEqual([sameOne.status, sameOne.json.reason, sameOne.json.detail], [429, "busy", "that object is coming in already"]);
  const onePast = await send(at(manyUpload, many.resources[UPLOAD_LIMITS.streams].sha256), { key: keyA, body: Buffer.from(many.resources[UPLOAD_LIMITS.streams].bytes) });
  assert.deepEqual([onePast.status, onePast.json.reason], [429, "busy"], `${UPLOAD_LIMITS.streams} parts of a host at once`);
  const whileComing = await commit(keyA, manyUpload);
  assert.deepEqual([whileComing.status, whileComing.json.reason], [429, "busy"], "no commit while a part comes in");
  assert.equal((await send(at((await begin(keyC, many)).json.upload, many.resources[5].sha256), { key: keyC, body: Buffer.from(many.resources[5].bytes) })).status, 200, "another host's parts its own");
  // One of them cut off by its asker, one let go with its upload while it comes: nothing of either left.
  coming[0].request.destroy();
  await until(() => routes.uploads.list(idA)[0]?.coming === UPLOAD_LIMITS.streams - 1, "the asker gone");
  assert.deepEqual(staged(manyUpload).filter((name) => name.startsWith(many.resources[0].sha256)), [], "its part removed");
  assert.equal(staged(manyUpload).length, UPLOAD_LIMITS.streams - 1, "the others' as they come");
  for (const each of coming.slice(1)) assert.equal(each.request.destroyed, false);
  const cancelled = await send(at(manyUpload), { key: keyA, method: "DELETE", type: null });
  assert.deepEqual([cancelled.status, cancelled.json], [200, { ok: true }]);
  for (const each of coming.slice(1)) {
    assert.deepEqual(await each.answer.then((answer) => [answer.status, answer.json.reason]), [404, "missing"], "a part of an upload let go while it came: answered at once");
    each.request.destroy();
  }
  assert.equal(staged(manyUpload), null, "its folder gone");

  // An asker gone before its part was read at all (its headers and a little of it sent, then gone at once, as the route still
  // asked who it is and made the part's file): no part left coming in, no file of it, the same object sent again as it should be.
  const goneEarly = bundleOf({ id: "gone-early", file: "gone-early.md", text: "# gone\n", resources: [["g.png", Buffer.alloc(200_000, 7)]] });
  const goneUpload = (await begin(keyA, goneEarly)).json.upload;
  const [goneSha, goneBytes] = [goneEarly.resources[0].sha256, Buffer.from(goneEarly.resources[0].bytes)];
  const stillComing = () => routes.uploads.list(idA).find((each) => each.upload === goneUpload)?.coming;
  for (let attempt = 0; attempt < 3; attempt++) {
    await new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1", () => {
        socket.write(`PUT ${at(goneUpload, goneSha)} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${keyA}\r\nContent-Type: application/octet-stream\r\nContent-Length: ${goneBytes.length}\r\n\r\n`);
        socket.write(goneBytes.subarray(0, 100));
        socket.destroy();
        resolve();
      });
      socket.on("error", resolve);
    });
    // (Its part's folder made: the store was asked for it. Then nothing of it coming in, nor left.)
    await until(() => staged(goneUpload) !== null, "the part asked of the store", 5000);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await until(() => stillComing() === 0 && staged(goneUpload).length === 0, `the part of an asker gone at once let go (try ${attempt + 1})`, 1000);
  }
  const sentAgain = await send(at(goneUpload, goneSha), { key: keyA, body: goneBytes });
  assert.deepEqual([sentAgain.status, sentAgain.json.missing], [200, [goneEarly.artifact.sha256]], "the same object sent again");
  assert.equal((await send(at(goneUpload, goneEarly.artifact.sha256), { key: keyA, body: Buffer.from(goneEarly.source) })).status, 200);
  assert.equal((await commit(keyA, goneUpload)).status, 201, "then committed");

  // Left unused: gone after its time, a part coming in keeping it.
  const idle = (await begin(keyA, small(20))).json.upload;
  const kept = (await begin(keyA, small(21))).json.upload;
  const keptPart = send(at(kept, small(21).artifact.sha256), { key: keyA, body: Buffer.from(small(21).source).subarray(0, 2), length: small(21).source.length, hold: true });
  await until(() => routes.uploads.list(idA).find((each) => each.upload === kept)?.coming === 1, "a part coming in");
  clock += UPLOAD_LIMITS.idle + 1;
  const gone = await routes.uploads.sweep();
  assert.deepEqual([gone.includes(idle), gone.includes(kept)], [true, false]);
  assert.deepEqual([(await commit(keyA, idle)).status, staged(idle)], [404, null], "gone, and what came of it");
  keptPart.request.end(Buffer.from(small(21).source).subarray(2));
  assert.equal((await keptPart.answer).status, 200);
  assert.equal((await commit(keyA, kept)).status, 201, "kept by its part coming in");

  // A source that is not UTF-8: refused at the commit, the upload gone.
  const latin = bundleOf({ id: "latin", file: "latin.md", source: Buffer.from([0x23, 0x20, 0xe9, 0x0a]), resources: [] });
  const latinUpload = (await begin(keyA, latin)).json.upload;
  assert.equal((await send(at(latinUpload, latin.artifact.sha256), { key: keyA, body: Buffer.from(latin.source) })).status, 200);
  const refused = await commit(keyA, latinUpload);
  assert.deepEqual([refused.status, refused.json.reason], [415, "unsupported"]);
  assert.equal((await commit(keyA, latinUpload)).status, 404, "an upload that can never be a snapshot is let go");

  // A host removed: its uploads gone with what came of them, its key nobody's.
  const removedOne = (await begin(keyC, small(30))).json.upload;
  const removedPart = send(at(removedOne, small(30).artifact.sha256), { key: keyC, body: Buffer.from(small(30).source).subarray(0, 1), length: small(30).source.length, hold: true });
  await until(() => routes.uploads.list(idC).find((each) => each.upload === removedOne)?.coming === 1, "a part of it coming in");
  assert.equal((await hosts("remove", { host: idC })).status, 200);
  assert.deepEqual(routes.uploads.list(idC), []);
  removedPart.request.end(Buffer.from(small(30).source).subarray(1));
  assert.equal((await removedPart.answer).status, 404);
  assert.equal(staged(removedOne), null);
  assert.equal((await begin(keyC, small(31))).status, 401);

  // Closed: the uploads still open let go.
  const open = (await begin(keyA, small(40))).json.upload;
  assert.equal((await send(at(open, small(40).artifact.sha256), { key: keyA, body: Buffer.from(small(40).source) })).status, 200);
  assert.deepEqual(staged(open), [small(40).artifact.sha256]);
  await routes.close();
  assert.equal(staged(open), null, "nothing of an upload left as the server closes");
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));

  // Nothing said holds a key, an upload's id or a word of a document (a host's key in the one that gives it).
  const ids = [upload, mine.json.upload, theirs.json.upload, manyUpload, goneUpload, idle, kept, latinUpload, removedOne, open];
  for (const line of log) {
    for (const secret of [keyA, keyB, keyC, management, ...ids, WORDS]) assert.ok(!line.includes(secret), `the log: ${line}`);
  }
  for (const said of answers) {
    for (const secret of [management, WORDS]) assert.ok(!said.includes(secret), "an answer");
  }
}

// ---------- about 200 MB through a server of its own, whose heap and buffers do not grow with it ----------
{
  // (A process of its own, run with a heap of 2 GB at most, its memory read alone; begun only with room for it.)
  const room = Date.now() + 5 * 60 * 1000;
  while (os.freemem() < 2 * 1024 ** 3 && Date.now() < room) await new Promise((resolve) => setTimeout(resolve, 5000));
  const data = folder("large");
  const CHILD = `
const [root, data] = process.argv.slice(1);
const http = await import("node:http");
const { createHostRoutes } = await import(new URL("src/server/host-routes.mjs", root));
const quiet = { warn() {}, log() {}, info() {}, error() {} };
const routes = createHostRoutes({ data, logger: quiet });
const server = http.createServer((request, response) => void routes.handle(request, response, new URL(request.url, "http://localhost")));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const held = () => { const { heapUsed, arrayBuffers } = process.memoryUsage(); return heapUsed + arrayBuffers; };
globalThis.gc();
const base = held();
let kept = 0;
let seen = 0;
const timer = setInterval(() => { seen = Math.max(seen, held() - base); globalThis.gc(); kept = Math.max(kept, held() - base); }, 100);
console.log(JSON.stringify({ port: server.address().port }));
process.stdin.once("data", async () => {
  clearInterval(timer);
  seen = Math.max(seen, held() - base);
  globalThis.gc();
  kept = Math.max(kept, held() - base);
  await routes.close();
  server.close();
  console.log(JSON.stringify({ kept, seen, rss: process.memoryUsage().rss }));
  process.exit(0);
});
`;
  const child = spawn(process.execPath, ["--max-old-space-size=2048", "--expose-gc", "--input-type=module", "-e", CHILD, `${pathToFileURL(projectRoot).href}/`, data], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = [];
  let text = "";
  child.stdout.on("data", (chunk) => {
    text += chunk;
    let at;
    while ((at = text.indexOf("\n")) >= 0) {
      lines.push(JSON.parse(text.slice(0, at)));
      text = text.slice(at + 1);
    }
  });
  try {
    await until(() => lines.length >= 1, "the server of its own", 60_000);
    const { port } = lines[0];
    const ask = (where, { key, body, method = "POST", type = "application/json", size = null, write = null } = {}) => new Promise((resolve, reject) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
      const request = http.request({ host: "127.0.0.1", port, path: where, method, headers: { "Content-Type": type, "Content-Length": payload ? payload.length : size, Authorization: `Bearer ${key}` } }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve({ status: response.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      });
      request.on("error", reject);
      if (payload) request.end(payload);
      else write(request).then(() => request.end(), reject);
    });
    const management = await hostKey(data);
    const { key } = (await ask(HOSTS_ROUTE, { key: management, body: { action: "add", name: "大的" } })).json;
    // Seven objects of 30 MB, each made a MiB at a time (never whole, here either), hashed as they are made.
    const SIZE = 30_000_000;
    const BLOCK = 1024 * 1024;
    const blockOf = (object, index) => {
      const block = Buffer.alloc(Math.min(BLOCK, SIZE - index * BLOCK), (object * 37 + 11) & 0xff);
      block.writeUInt32BE(index, 0);
      block.writeUInt32BE(object, 4);
      return block;
    };
    const blocks = Math.ceil(SIZE / BLOCK);
    const hashes = Array.from({ length: 7 }, (_, object) => {
      const hash = createHash("sha256");
      for (let index = 0; index < blocks; index++) hash.update(blockOf(object, index));
      return hash.digest("hex");
    });
    const markdown = Buffer.from(`# 大的\n\n${hashes.map((_, object) => `![第 ${object} 张](big/${object}.png)`).join("\n\n")}\n`);
    const plan = { artifact: { id: "large", sha256: sha256Of(markdown) }, path: "large.md", format: "markdown", size: markdown.length, resources: hashes.map((sha256, object) => ({ path: `big/${object}.png`, sha256, size: SIZE })) };
    const begun = await ask(UPLOAD_ROUTE, { key, body: plan });
    assert.equal(begun.status, 201, JSON.stringify(begun.json));
    assert.equal(begun.json.bytes, 7 * SIZE + markdown.length, "about 200 MB to send");
    const started = Date.now();
    for (const [object, sha256] of hashes.entries()) {
      const put = await ask(`${UPLOAD_ROUTE}/${begun.json.upload}/${sha256}`, { key, method: "PUT", type: "application/octet-stream", size: SIZE, write: async (request) => {
        for (let index = 0; index < blocks; index++) if (!request.write(blockOf(object, index))) await once(request, "drain");
      } });
      assert.equal(put.status, 200, JSON.stringify(put.json));
    }
    assert.equal((await ask(`${UPLOAD_ROUTE}/${begun.json.upload}/${sha256Of(markdown)}`, { key, method: "PUT", type: "application/octet-stream", size: markdown.length, write: async (request) => void request.write(markdown) })).status, 200);
    const committed = await ask(`${UPLOAD_ROUTE}/${begun.json.upload}/commit`, { key, body: {} });
    assert.equal(committed.status, 201, JSON.stringify(committed.json));
    const took = Date.now() - started;
    child.stdin.write("done\n");
    await until(() => lines.length >= 2, "its memory said", 60_000);
    const { kept, seen, rss } = lines[1];
    const MB = 1024 * 1024;
    console.log(`  an upload of ${((7 * SIZE) / 1e6).toFixed(0)} MB in ${took} ms: the server's heap and buffers held at most ${(kept / MB).toFixed(1)} MB more (${(seen / MB).toFixed(1)} MB before its garbage went), its rss ${(rss / MB).toFixed(0)} MB`);
    assert.ok(kept < 48 * MB, `the server held ${(kept / MB).toFixed(1)} MB more as about 200 MB came in: no bundle kept whole`);
    assert.equal(fs.readdirSync(path.join(data, "snapshots", "objects")).length, 8, "every object kept");
    assert.equal(fs.statSync(path.join(data, "snapshots", "objects", hashes[3])).size, SIZE);
  } finally {
    child.kill();
  }
}

console.log("host-upload: plans, an upload's parts, two hosts, limits, letting go, about 200 MB streamed");

import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { SNAPSHOT_LIMITS, sha256Of } from "../../src/core/snapshots.mjs";
import { HOST_KEY_FILE, HOST_ROUTES, hostKey } from "../../src/server/host-routes.mjs";
import { NONCE_MARK } from "../../src/server/trusted-page.mjs";

// A host's requests (docs/embed.md "Hosts, keys and requests": src/server/host-routes.mjs), through a
// running server (the one `gallery` starts): its key made the first time a route is asked, in the data folder alone, apart from
// the edit token; each route refusing no key, a wrong one (the edit token too), any Origin (a page's request, whatever key it
// carries), a Sec-Fetch-Site but none (a browser's), another method, another type, a body not JSON, one too large; then a
// bundle kept, a panel made (its page on another origin, framed by the declared one alone), withdrawn, disposed; no page of it
// holding the edit token or the trusted page's nonce mark, and none of it served by the main server.

// The server's places, this file's own (put back as it ends: tests/unit/run.mjs runs the files in one process).
const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
const base = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-host-routes-")));
const data = path.join(base, "data");
process.env.GALLERY_DATA_DIR = data;
process.env.GALLERY_ASSETS_DIR = path.join(base, "assets");
process.env.GALLERY_DEFAULT_WORKSPACE = path.join(base, "我的文档");
process.env.GALLERY_SYSTEM_TRASH = path.join(base, "trash");
const quiet = { log() {}, warn() {}, info() {}, error: console.error };

// hostKey alone: made once, kept, the same for two at once.
{
  const alone = path.join(base, "alone");
  const [a, b] = await Promise.all([hostKey(alone), hostKey(alone)]);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, b, "two at once: one key");
  assert.equal(await hostKey(alone), a, "kept");
  assert.equal(readFileSync(path.join(alone, HOST_KEY_FILE), "utf8").trim(), a);
  if (process.platform !== "win32") assert.equal((await fs.stat(path.join(alone, HOST_KEY_FILE))).mode & 0o777, 0o600, "readable by its owner alone");
}

const { startProductionServer } = await import("../../src/server/production.mjs");
const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
try {
  const port = server.port;
  const origin = `http://127.0.0.1:${port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  assert.ok(info.token, "the edit token");
  assert.equal(existsSync(path.join(data, HOST_KEY_FILE)), false, "no key before a host asks");
  const post = (pathname, body, headers = {}, { method = "POST", raw = null } = {}) => new Promise((resolve, reject) => {
    const text = raw ?? (body === undefined ? "" : JSON.stringify(body));
    const request = http.request({ host: "127.0.0.1", port, path: pathname, method, setHost: false, headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const answer = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try {
          json = JSON.parse(answer);
        } catch {}
        resolve({ status: response.statusCode, json, text: answer });
      });
    });
    request.on("error", reject);
    request.end(text);
  });

  // ---------- refusals, before anything is read ----------
  const first = await post("/__gallery/host/panel", {});
  assert.deepEqual([first.status, first.json?.reason], [401, "key"], "no key");
  const key = readFileSync(path.join(data, HOST_KEY_FILE), "utf8").trim();
  assert.match(key, /^[0-9a-f]{64}$/, "the key made as a host first asked, in the data folder");
  assert.notEqual(key, info.token, "apart from the edit token");
  const auth = { Authorization: `Bearer ${key}` };
  for (const route of HOST_ROUTES) {
    for (const [what, headers, status, reason] of [
      ["no key", {}, 401, "key"],
      ["a wrong key", { Authorization: `Bearer ${"0".repeat(64)}` }, 401, "key"],
      ["the edit token as the key", { Authorization: `Bearer ${info.token}` }, 401, "key"],
      ["the key as the edit token", { "X-Gallery-Token": key }, 401, "key"],
      ["the key without Bearer", { Authorization: key }, 401, "key"],
      ["an Origin with the key", { ...auth, Origin: "http://127.0.0.1:5173" }, 403, "origin"],
      ["Gallery's own Origin with the key", { ...auth, Origin: origin }, 403, "origin"],
      ["an opaque Origin with the key", { ...auth, Origin: "null" }, 403, "origin"],
      ["Sec-Fetch-Site same-origin", { ...auth, "Sec-Fetch-Site": "same-origin" }, 403, "site"],
      ["Sec-Fetch-Site same-site", { ...auth, "Sec-Fetch-Site": "same-site" }, 403, "site"],
      ["Sec-Fetch-Site cross-site", { ...auth, "Sec-Fetch-Site": "cross-site" }, 403, "site"],
      ["a type not JSON", { ...auth, "Content-Type": "text/plain" }, 415, "type"],
      ["a form's type", { ...auth, "Content-Type": "application/x-www-form-urlencoded" }, 415, "type"],
    ]) {
      const answer = await post(route, {}, headers);
      assert.deepEqual([answer.status, answer.json?.reason], [status, reason], `${route}: ${what}`);
    }
    for (const method of ["GET", "PUT", "DELETE"]) assert.equal((await post(route, undefined, auth, { method })).status, 405, `${route}: ${method}`);
    assert.equal((await post(route, undefined, auth, { raw: "{" })).status, 400, `${route}: a body not JSON`);
    assert.equal((await post(route, undefined, auth, { raw: "[1]" })).status, 400, `${route}: a body not an object`);
  }
  // Another Host: the main server's own check first (a name made to point here).
  assert.equal((await post("/__gallery/host/panel", {}, { ...auth, Host: `attacker.example:${port}` })).status, 403, "another Host");
  assert.deepEqual([(await post("/__gallery/host/other", {}, auth)).status], [404], "no route but the four");
  assert.equal((await post("/__gallery/host/dispose", { panel: "x".repeat(70000) }, auth)).status, 413, "a body too large");
  // A browser's request with nothing to say (Sec-Fetch-Site none: a typed address) and the key: let through.
  assert.equal((await post("/__gallery/host/dispose", { panel: "p".repeat(24) }, { ...auth, "Sec-Fetch-Site": "none" })).status, 404, "Sec-Fetch-Site none: through to the route (no such panel)");

  // ---------- a bundle ----------
  const text = `# 周报\n\n本周完成了嵌入。\n\n![图](img/a.png)\n\n<script>window.ran = 1</script>\n\n${NONCE_MARK}\n`;
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
  const source = Buffer.from(text);
  const bundle = { artifact: { id: "doc-1", sha256: sha256Of(source) }, path: "weekly/report.md", format: "markdown", source: source.toString("base64"), resources: [{ path: "weekly/img/a.png", sha256: sha256Of(PNG), bytes: PNG.toString("base64") }] };
  const kept = await post("/__gallery/host/snapshot", bundle, auth);
  assert.equal(kept.status, 201, kept.text);
  assert.deepEqual(kept.json.resources, ["weekly/img/a.png"]);
  const snapshot = kept.json.snapshot;
  assert.equal((await post("/__gallery/host/snapshot", bundle, auth)).json.added, false, "the same bundle again: kept once");
  assert.equal((await post("/__gallery/host/snapshot", { ...bundle, artifact: { id: "doc-1", sha256: "f".repeat(64) } }, auth)).status, 422, "a hash not the bytes'");
  assert.equal((await post("/__gallery/host/snapshot", { ...bundle, source: "not base64!" }, auth)).status, 400, "bytes not base64");
  assert.equal((await post("/__gallery/host/snapshot", { ...bundle, path: "../x.md" }, auth)).status, 400, "a path not portable");
  assert.equal((await post("/__gallery/host/snapshot", { ...bundle, format: "docx" }, auth)).status, 415, "a format not taken");

  // ---------- bytes of some MB, and base64 that is not strict ----------
  // A picture of 5 MB (a phone's photo), well within the limits: kept by v1's and by a host's v2, not an error (the bytes once
  // checked with an expression that repeats a group, which overflowed the stack from about 4 MB: 500 for any bundle so large).
  {
    const words = Buffer.from("# 大图\n\n![图](img/big.png)\n");
    const picture = Buffer.alloc(5 * 1024 * 1024, 7);
    const large = (bytes) => ({ artifact: { id: "doc-big", sha256: sha256Of(words) }, path: "weekly/big.md", format: "markdown", source: words.toString("base64"), resources: [{ path: "weekly/img/big.png", sha256: sha256Of(bytes), bytes: bytes.toString("base64") }] });
    const big = large(picture);
    const byV1 = await post("/__gallery/host/snapshot", big, auth);
    assert.deepEqual([byV1.status, byV1.json?.resources], [201, ["weekly/img/big.png"]], `a 5 MB picture by v1's: ${byV1.text.slice(0, 80)}`);
    const added = await post("/__gallery/host/v2/hosts", { action: "add", name: "large" }, auth);
    assert.equal(added.status, 201, added.text);
    const hostAuth = { Authorization: `Bearer ${added.json.key}` };
    const byV2 = await post("/__gallery/host/v2/snapshot", big, hostAuth);
    assert.deepEqual([byV2.status, byV2.json?.snapshot], [201, byV1.json.snapshot], `a 5 MB picture by a host's: ${byV2.text.slice(0, 80)}`);
    // Past the limit: what the host can act on (too large), not an error.
    const over = await post("/__gallery/host/v2/snapshot", large(Buffer.alloc(SNAPSHOT_LIMITS.resource + 1, 8)), hostAuth);
    assert.deepEqual([over.status, over.json?.reason], [413, "too-large"], `a picture past its limit: ${over.text.slice(0, 80)}`);
    // Strict base64: the standard alphabet, padded to four, nothing else; each padding taken, whatever the length.
    for (const text of ["f", "fo", "foo", "foob"]) {
      const kept = await post("/__gallery/host/snapshot", { ...bundle, artifact: { id: "doc-short", sha256: sha256Of(text) }, path: "short.md", source: Buffer.from(text).toString("base64"), resources: [] }, auth);
      assert.equal(kept.status, 201, `${JSON.stringify(text)} in base64: ${kept.text}`);
    }
    const long = picture.toString("base64");
    for (const [what, value] of [
      ["no padding", "Zm9vYg"], ["one = short", "Zm9vYg="], ["three =", "Zg==="], ["only =", "===="], ["= inside", "Zm=vYmFy"], ["a line break", "Zm9v\nYmFy"],
      ["a space", "Zm9v YmFy"], ["base64url's", "Zm9v-_8="], ["no string", 3], ["a long one with a stray end", `${long.slice(0, -4)}AA=A`], ["a long one with a line break at its end", `${long}\n`],
    ]) {
      const refused = await post("/__gallery/host/snapshot", { ...big, resources: [{ ...big.resources[0], bytes: value }] }, auth);
      assert.deepEqual([refused.status, refused.json?.reason], [400, "shape"], `a picture's bytes, ${what}`);
      const source = await post("/__gallery/host/v2/snapshot", { ...bundle, source: value }, hostAuth);
      assert.deepEqual([source.status, source.json?.reason], [400, "shape"], `a source's bytes, ${what}`);
    }
  }

  // ---------- a panel ----------
  const HOST = "http://127.0.0.1:5173";
  for (const [what, body, status] of [["no snapshot", { origin: HOST }, 400], ["a snapshot of none", { snapshot: "e".repeat(64), origin: HOST }, 404], ["a wildcard origin", { snapshot, origin: "*" }, 400], ["an origin with a path", { snapshot, origin: `${HOST}/x` }, 400], ["an origin with a directive", { snapshot, origin: `${HOST}; script-src *` }, 400], ["a view of none", { snapshot, origin: HOST, view: "edit" }, 400]]) {
    assert.equal((await post("/__gallery/host/panel", body, auth)).status, status, what);
  }
  const made = await post("/__gallery/host/panel", { snapshot, origin: HOST, place: { view: "rendered", line: 3 } }, auth);
  assert.equal(made.status, 201, made.text);
  const address = new URL(made.json.address);
  assert.equal(address.hostname, "127.0.0.1");
  assert.notEqual(Number(address.port), port, "the embed's page on an origin of its own");
  assert.equal(made.json.origin, address.origin);
  const fetchFrom = (url, headers = {}) => new Promise((resolve, reject) => {
    const where = new URL(url);
    http.get({ host: where.hostname, port: where.port, path: where.pathname, headers: { Host: where.host, ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject);
  });
  const shown = [];
  for (const url of [made.json.address, made.json.addresses.rendered, made.json.addresses.source]) {
    const page = await fetchFrom(url, { "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Site": "cross-site" });
    assert.equal(page.status, 200, url);
    assert.match(page.headers["content-security-policy"], new RegExp(`frame-ancestors ${HOST.replace(/[.]/g, "\\.")};`), "framed by the declared origin alone");
    assert.match(page.headers["content-security-policy"], /connect-src 'none'/);
    shown.push(page.text);
  }
  // The page's own files as it asks for them: none of them holds the token either.
  for (const src of [...shown[0].matchAll(/<(?:script|link)[^>]+(?:src|href)="(\/e\/[^"]+)"/g)].map((match) => match[1])) {
    const file = await fetchFrom(`${address.origin}${src}`, { "Sec-Fetch-Site": "same-origin" });
    if (file.status === 200) shown.push(file.text);
  }
  for (const each of shown) {
    assert.ok(!each.includes(info.token), "no page or file of the embed holds the edit token");
    assert.ok(!each.includes(key), "nor the host's key");
    assert.ok(!each.includes(NONCE_MARK), "nor the trusted page's nonce mark");
  }
  assert.ok(shown[0].includes("本周完成了嵌入"), "the snapshot's words shown");
  // The main server serves none of it: the embed's paths answer as no route of Gallery's.
  const capability = address.pathname.split("/")[2];
  for (const pathname of [address.pathname, `${address.pathname}rendered`, `/e/${capability}/r/weekly/img/a.png`]) {
    const answer = await fetchFrom(`${origin}${pathname}`);
    assert.ok(!answer.text.includes("本周完成了嵌入"), `the main server: ${pathname}`);
    assert.notEqual(answer.headers["content-type"], "image/png", `the main server: ${pathname}`);
  }

  // ---------- withdrawn, disposed ----------
  const picture = `${made.json.address}r/weekly/img/a.png`;
  assert.equal((await fetchFrom(picture, { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "image" })).status, 200);
  const path1 = await post("/__gallery/host/revoke", { snapshot, path: "weekly/img/a.png" }, auth);
  assert.equal(path1.status, 200, path1.text);
  assert.deepEqual(path1.json.panels, [made.json.panel], "the panels to load again");
  assert.equal((await fetchFrom(picture, { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "image" })).status, 404, "a picture withdrawn");
  assert.equal((await post("/__gallery/host/revoke", { snapshot: "e".repeat(64) }, auth)).status, 404, "a snapshot of none");
  assert.equal((await post("/__gallery/host/revoke", { object: "nope" }, auth)).status, 400);
  const whole = await post("/__gallery/host/revoke", { snapshot }, auth);
  assert.equal(whole.status, 200, whole.text);
  const notice = await fetchFrom(made.json.address, { "Sec-Fetch-Dest": "iframe" });
  assert.ok(!notice.text.includes("本周完成了嵌入") && notice.text.includes('"problem":"revoked"'), "withdrawn whole: the page says so, nothing of it");
  assert.equal((await post("/__gallery/host/panel", { snapshot, origin: HOST }, auth)).status, 404, "no new panel of a snapshot withdrawn whole (the store keeps nothing of it)");
  const disposed = await post("/__gallery/host/dispose", { panel: made.json.panel }, auth);
  assert.equal(disposed.status, 200);
  assert.equal((await post("/__gallery/host/dispose", { panel: made.json.panel }, auth)).status, 404, "disposed once");
  assert.equal((await fetchFrom(made.json.address, { "Sec-Fetch-Dest": "iframe" })).status, 404, "a disposed panel's page answers nothing");
} finally {
  await server.close();
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

console.log("Checked a host's requests: the key made as a host first asks, in the data folder, apart from the edit token; each of the four routes refusing no key, a wrong one, the edit token, any Origin, a Sec-Fetch-Site but none, another method, another type, a body not JSON or too large; a bundle kept once, a hash not its bytes', a path not portable and a format not taken refused; a picture of 5 MB kept by v1's and a host's v2, one past its limit too large, base64 that is not strict refused, a long one too; a panel's page on an origin of its own framed by the declared origin alone, holding neither the edit token, the host's key nor the nonce mark, none of it served by the main server; a picture withdrawn missing, a snapshot withdrawn said so, a panel disposed answering nothing.");

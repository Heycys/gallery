import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { sha256Of } from "../../src/core/snapshots.mjs";
import { SERVICE_REFUSALS, createEmbedService } from "../../src/server/embed-service.mjs";
import { HOSTS_ROUTE, createHostRoutes } from "../../src/server/host-routes.mjs";
import { EMBED_SCRIPT } from "../../src/shared/embed.mjs";

// The in-process service (src/server/embed-service.mjs; docs/folders.md "The SDK", "In the host's own process"): made of a host's
// own data folder, never of one a Gallery server runs on; a snapshot handed in (its bytes as bytes), a grant, a panel whose page
// the embed source serves on a port of its own, what a panel can do, a grant withdrawn closing its panel, the service closed and
// its port with it; folders.json, the folders' registry, never read or written, nothing made in the data folder but what a host
// hands in. And the routes' own in-process asking (host-routes.mjs call): a route of none, a host of none, a body past its bound.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "embed-service-")));
const data = path.join(root, "data");
// The kit's files as a built kit has them (a few of them: the page names them).
const kit = path.join(root, "kit");
const vendor = path.join(root, "vendor");
fs.mkdirSync(path.join(vendor, "katex", "fonts"), { recursive: true });
fs.mkdirSync(kit, { recursive: true });
for (const file of ["runtime.js", "state.js", "tokens.js", "ui.js", "math.js", "tables.js", "code.js", "sheets.js", "dialogs.js", "charts.js"]) fs.writeFileSync(path.join(kit, file), `/* ${file} */`);
fs.writeFileSync(path.join(kit, "report.css"), "body{}");
fs.writeFileSync(path.join(kit, EMBED_SCRIPT), "/* the page's script */");
fs.writeFileSync(path.join(vendor, "katex", "katex.min.css"), ".katex{}");
const files = { kit, vendor };

// Every path asked of the disk by name, as it is asked: folders.json must never be one of them.
const asked = [];
const watch = (target, names) => {
  for (const name of names) {
    const original = target[name];
    if (typeof original !== "function") continue;
    target[name] = function (...args) {
      if (typeof args[0] === "string" || args[0] instanceof URL) asked.push(String(args[0]));
      return original.apply(this, args);
    };
  }
};
watch(fsp, ["readFile", "writeFile", "open", "stat", "lstat", "access", "rename", "readdir", "mkdir", "rm", "unlink", "appendFile", "copyFile"]);
watch(fs, ["readFileSync", "writeFileSync", "openSync", "statSync", "lstatSync", "existsSync", "readdirSync", "accessSync", "renameSync", "mkdirSync", "readFile", "writeFile", "stat", "open"]);
const foldersAsked = () => asked.filter((each) => path.basename(each) === "folders.json");

const HOST = "http://127.0.0.1:5173";
const get = (url) => new Promise((resolve) => {
  const at = new URL(url);
  const request = http.get({ host: "127.0.0.1", port: at.port, path: at.pathname, headers: { "Sec-Fetch-Dest": "iframe" } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", (error) => resolve({ status: 0, code: error.code }));
});
const listens = (port) => new Promise((resolve) => {
  const socket = net.connect({ host: "127.0.0.1", port });
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
});

// ---------- made of the host's own folder alone ----------
assert.deepEqual(SERVICE_REFUSALS, ["shape", "running"]);
await assert.rejects(createEmbedService({ data: "relative/data" }), (error) => error.reason === "shape");
await assert.rejects(createEmbedService({ data, language: "fr" }), (error) => error.reason === "shape");
// A Gallery server running on that folder (its record names a process that runs: this one, as a server reading its own would).
fs.mkdirSync(data, { recursive: true });
fs.writeFileSync(path.join(data, "server.json"), JSON.stringify({ pid: process.pid, port: null, token: "t", home: root }));
await assert.rejects(createEmbedService({ data, files }), (error) => error.reason === "running", "never beside a server of that folder");
fs.rmSync(path.join(data, "server.json"));
// A record left behind by a server long gone: no matter.
fs.writeFileSync(path.join(data, "server.json"), JSON.stringify({ pid: 2 ** 22 + 17, port: 1, token: "t", home: root }));
const service = await createEmbedService({ data, files, language: "en", logger: { warn() {} } });
fs.rmSync(path.join(data, "server.json"));
assert.equal(service.origin, null, "no port before a panel");

// ---------- a snapshot, a grant, a panel ----------
const TEXT = "# Title\n\nA line $x^2$.\n\n![a](assets/a.png)\n";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");
const source = new TextEncoder().encode(TEXT);
const put = await service.snapshot({ artifact: { id: "doc-1", sha256: sha256Of(source) }, path: "docs/report.md", format: "markdown", source, resources: [{ path: "docs/assets/a.png", sha256: sha256Of(PNG), bytes: new Uint8Array(PNG) }] });
assert.equal(put.ok, true, JSON.stringify(put));
assert.equal(put.status, 201);
assert.deepEqual(put.resources, ["docs/assets/a.png"]);
const again = await service.snapshot({ artifact: { id: "doc-1", sha256: sha256Of(source) }, path: "docs/report.md", source, resources: [{ path: "docs/assets/a.png", sha256: sha256Of(PNG), bytes: PNG }] });
assert.deepEqual([again.ok, again.status, again.snapshot], [true, 200, put.snapshot], "the same bundle again: the same snapshot");
assert.equal((await service.snapshot({ artifact: { id: "doc-1", sha256: "0".repeat(64) }, path: "docs/report.md", source })).ok, false, "a digest of other bytes refused");
assert.equal((await service.snapshot(null)).status, 400);

const grant = await service.grant({ workspace: "w-1", doc: { provider: "snapshot", id: put.snapshot }, actions: ["view", "quote"], origin: HOST });
assert.deepEqual([grant.ok, grant.status], [true, 201], JSON.stringify(grant));
const made = await service.panel({ grant: grant.grant.id, view: "rendered" });
assert.deepEqual([made.ok, made.status, made.grant], [true, 201, grant.grant.id], JSON.stringify(made));
assert.equal(service.origin, made.origin, "the embed source's origin");
assert.match(made.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const port = Number(new URL(made.origin).port);
assert.equal(service.panels(), 1);
const page = await get(made.addresses.rendered);
assert.equal(page.status, 200);
assert.match(page.text, /<html[^>]*lang="en"/, "the page in the service's language");
assert.match(page.text, /Title/);
// What a panel can do with a file, as the grant lets it.
const supports = await service.supports({ name: "docs/report.md", size: source.length, grant: grant.grant.id });
assert.equal(supports.ok, true);
assert.equal(supports.answers.snapshot.actions.view, true);
assert.notEqual(supports.answers.snapshot.actions.edit, true, "the grant gives no edit");
assert.equal((await service.receipt({ grant: grant.grant.id, requestId: "s1" })).status, 404, "no save is known");
// A panel disposed alone, the grant still there; a grant withdrawn closes its panels.
const second = await service.panel({ grant: grant.grant.id });
assert.equal((await service.dispose(second.panel)).ok, true);
assert.equal((await get(second.addresses.rendered)).status, 404);
const revoked = await service.revoke({ grant: grant.grant.id });
assert.deepEqual(revoked.closed, [made.panel]);
assert.equal((await get(made.addresses.rendered)).status, 404, "its page gone");
assert.equal((await service.panel({ grant: grant.grant.id })).status, 404, "the grant gone");

// ---------- closed: every panel, the port with them ----------
const later = await service.grant({ workspace: "w-1", doc: { provider: "snapshot", id: put.snapshot }, actions: ["view"], origin: HOST });
const last = await service.panel({ grant: later.grant.id });
assert.equal((await get(last.addresses.rendered)).status, 200);
assert.equal(await listens(port), true);
await service.close();
assert.equal(service.closed, true);
assert.equal(await listens(port), false, "the port no longer listens");
assert.equal(service.origin, null);
assert.equal(service.panels(), 0);
assert.deepEqual(await service.grant({ workspace: "w-1", doc: { provider: "snapshot", id: put.snapshot }, actions: ["view"], origin: HOST }), { ok: false, reason: "closed", status: 410 });
await service.close(); // (twice: nothing)

// ---------- nothing of the folders' ----------
assert.deepEqual(foldersAsked(), [], "folders.json never read or written");
assert.ok(asked.length > 0, "the disk's requests were heard");
assert.ok(!fs.existsSync(path.join(data, "folders.json")));
const madeThere = fs.readdirSync(data).sort();
assert.ok(!madeThere.some((name) => ["folders.json", "documents", "workspace", "exports"].includes(name)), `only what a host hands in: ${madeThere.join(", ")}`);
// Kept in the data folder after it closed: a service made again holds the snapshot.
const reopened = await createEmbedService({ data, files, logger: { warn() {} } });
const kept = await reopened.grant({ workspace: "w-1", doc: { provider: "snapshot", id: put.snapshot }, actions: ["view"], origin: HOST });
assert.equal(kept.ok, true, "the snapshot kept");
await reopened.close();

// ---------- the routes asked within the process ----------
{
  const routes = createHostRoutes({ data: path.join(root, "routes"), logger: { warn() {} }, embedOptions: { files } });
  assert.deepEqual(await routes.call("/__gallery/host/v2/none", {}), { status: 404, body: { ok: false, reason: "route" } });
  assert.deepEqual(await routes.call(HOSTS_ROUTE, { action: "list" }, { host: "h-0123456789abcdef0123" }), { status: 401, body: { ok: false, reason: "key" } }, "a host of none");
  const big = await routes.call("/__gallery/host/v2/supports", { name: "a.md", size: 1, pad: "x".repeat(70 * 1024) });
  assert.equal(big.status, 413);
  assert.equal((await routes.call("/__gallery/host/v2/supports", [])).status, 400);
  const listed = await routes.call(HOSTS_ROUTE, { action: "list" });
  assert.deepEqual([listed.status, listed.body.hosts.map((each) => each.id)], [200, ["local"]], "the built-in host asks the management's routes within the process");
  const added = await routes.call(HOSTS_ROUTE, { action: "add", name: "editor" });
  assert.equal(added.status, 201);
  const theirs = await routes.call("/__gallery/host/v2/supports", { name: "a.md", size: 1 }, { host: added.body.host.id });
  assert.equal(theirs.status, 200, "a registered host asks v2's routes as itself");
  assert.equal((await routes.call(HOSTS_ROUTE, { action: "list" }, { host: added.body.host.id })).status, 401, "never the management's");
  await routes.close();
}

console.log("Checked the in-process service: made of a host's own folder alone, refused beside a server of it; a snapshot of bytes, the same again, a grant, a panel served on a port of its own in the service's language, what it can do, a panel disposed, a grant withdrawn closing its panels; closed with its port; folders.json never asked, nothing made but what a host hands in, kept for the next; the routes asked within the process.");

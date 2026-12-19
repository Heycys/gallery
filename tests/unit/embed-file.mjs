import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { contentProblem } from "../../src/server/embed-content.mjs";
import { fileContent, fileDocAsked, resolveFile } from "../../src/server/embed-file.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { HOSTS_ROUTE, createHostRoutes } from "../../src/server/host-routes.mjs";
import { EMBED_SCRIPT, EMBED_STREAM_SCRIPT } from "../../src/shared/embed.mjs";
import { EMBED_BUILT, EMBED_LIMITS, effective } from "../../src/shared/host-capabilities.mjs";

// A file Gallery opens in a host's panel (src/server/embed-file.mjs; docs/folders.md "A file in the embed"; the multi-host plan's
// H14), on a folder's runtime and the hosts' routes of temporary roots (the data folder, the asset folder, 我的文档: workspace-env):
//   - a grant of an absolute path: the file of a folder found by its folder's runtime and named by its file id; one outside the
//     root it names refused (root), one of none (missing), one of Gallery's own (internal, its data folder's), a page of HTML
//     (unsupported: its blocks are Gallery's own page's);
//   - its panel's page carries the DocumentService's version and edits; its edit route writes through the DocumentService (a version
//     kept, the same request id twice written once), refuses a request naming another file id (403) and one of a panel that does
//     not write the document (409 not-writer) until the host hands writing over (v2/writer);
//   - its stream says whether the panel writes and each version of the file after a write;
//   - its pictures inside the grant's root answered as a file is (its tag), one past the grant's root 404 and never resolved.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "embed-file-")));
const project = path.join(root, "project");
const write = (relative, text) => {
  const file = path.join(project, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const note = write("docs/note.md", "# 周报\n\n第一段。\n\n![图](pic.png)\n\n![外面](../top.png)\n");
const plainText = write("docs/memo.txt", "一\n二\n三\n");
write("docs/pic.png", PNG);
write("top.png", PNG);
const page = write("docs/page.html", "<!doctype html><title>x</title><p>hi</p>");
const outside = path.join(root, "elsewhere.md");
fs.writeFileSync(outside, "# 别处\n");
const own = path.join(process.env.GALLERY_DATA_DIR, "own.md");
fs.mkdirSync(path.dirname(own), { recursive: true });
fs.writeFileSync(own, "# 自己的\n");

// ---------- the shape of a file's doc ----------
assert.equal(fileDocAsked({ provider: "file", path: "relative.md" }).wrong !== undefined, true, "a relative path refused");
assert.equal(fileDocAsked({ provider: "file", path: note, root: "x" }).wrong !== undefined, true, "a relative root refused");
assert.deepEqual(fileDocAsked({ provider: "file", path: note }), { path: note, root: null });
assert.ok(EMBED_BUILT.edit.includes("file") && EMBED_BUILT.file.includes("markdown") && !EMBED_BUILT.file.includes("web-html") && !EMBED_BUILT.file.includes("gallery-html"));
assert.equal(effective({ name: "a.md", format: "markdown", size: 10, provider: "file", grant: ["view", "edit"] }).actions.edit, true, "a file's Markdown edits in the embed");

// ---------- a folder's runtime ----------
const quiet = { warn() {}, info() {} };
const FOLDER = "fp-eee555";
const runtime = createFolderRuntime({ id: FOLDER, root: project, state: path.join(root, "project-state"), watch: false, token: "e".repeat(32), logger: quiet });
await runtime.ready;
const realProject = fs.realpathSync.native(project);
const opener = {
  placeOf: (target) => {
    const relative = path.relative(realProject, target);
    return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? { folder: FOLDER, relative: relative.split(path.sep).join("/") } : null;
  },
  folder: async (id) => (id === FOLDER ? runtime : null),
  openLoose: async () => [404, { ok: false, reason: "missing" }],
};
{
  const found = await resolveFile(fileDocAsked({ provider: "file", path: note, root: path.join(project, "docs") }), opener);
  assert.equal(found.ok, true, JSON.stringify(found));
  assert.equal(found.scope.format, "markdown");
  assert.equal((await resolveFile(fileDocAsked({ provider: "file", path: note, root: path.join(project, "elsewhere") }), opener)).reason, "missing", "a root of none");
  assert.equal((await resolveFile(fileDocAsked({ provider: "file", path: outside, root: project }), opener)).reason, "root", "a file outside its root");
  assert.equal((await resolveFile(fileDocAsked({ provider: "file", path: path.join(project, "none.md") }), opener)).reason, "missing");
  assert.equal((await resolveFile(fileDocAsked({ provider: "file", path: own }), opener)).reason, "internal", "a file of Gallery's own data folder");
  const html = await resolveFile(fileDocAsked({ provider: "file", path: page }), opener);
  assert.deepEqual([html.status, html.reason], [415, "unsupported"], "a page of HTML: Gallery's own page edits it");
  // A picture of the folder past the grant's root: none of the file's.
  const content = fileContent(found.scope);
  const read = await content.read();
  assert.equal(read.ok, true);
  assert.deepEqual(read.resolve("pic.png"), { ok: true, path: "pic.png", type: "image/png" });
  assert.equal(read.resolve("../top.png").ok, false, "past the grant's root: never resolved");
  assert.equal((await content.resource("../top.png")).ok, false);
  assert.equal((await content.resource("pic.png")).ok, true);
  assert.equal(read.gallery.editable, true);
  assert.equal(read.meta.path, "note.md", "its path the grant root's");
  assert.equal(read.meta.version, read.gallery.version.source);
  content.close();
}

// ---------- the hosts' routes ----------
const kit = path.join(root, "kit");
const vendor = path.join(root, "vendor");
fs.mkdirSync(path.join(vendor, "katex", "fonts"), { recursive: true });
fs.mkdirSync(kit, { recursive: true });
for (const file of ["runtime.js", "state.js", "tokens.js", "ui.js", "math.js", "tables.js", "code.js", "sheets.js", "dialogs.js", "charts.js"]) fs.writeFileSync(path.join(kit, file), `/* ${file} */`);
fs.writeFileSync(path.join(kit, "report.css"), "body{}");
fs.writeFileSync(path.join(kit, EMBED_SCRIPT), "/* the page's script */");
fs.writeFileSync(path.join(vendor, "katex", "katex.min.css"), ".katex{}");
const routes = createHostRoutes({ data: path.join(root, "routes"), logger: quiet, embedOptions: { files: { kit, vendor } }, files: opener });
const added = await routes.call(HOSTS_ROUTE, { action: "add", name: "editor" });
const host = added.body.host.id;
const call = (route, body) => routes.call(`/__gallery/host/v2/${route}`, body, { host });
const ORIGIN = "http://127.0.0.1:9";

const made = await call("grant", { workspace: "w-1", doc: { provider: "file", path: note, root: path.join(project, "docs") }, actions: ["view", "quote", "edit"], origin: ORIGIN });
assert.equal(made.status, 201, JSON.stringify(made.body));
const fileId = made.body.grant.doc.id;
assert.deepEqual(made.body.grant.doc, { provider: "file", id: fileId }, "the grant names the file by its id");
assert.equal((await call("grant", { workspace: "w-1", doc: { provider: "file", path: own }, actions: ["view"], origin: ORIGIN })).body.reason, "internal");
assert.equal((await call("grant", { workspace: "w-1", doc: { provider: "file", path: outside, root: project }, actions: ["view"], origin: ORIGIN })).body.reason, "root");
assert.equal((await call("grant", { workspace: "w-1", doc: { provider: "file", path: note }, actions: ["nope"], origin: ORIGIN })).status, 400, "its shape checked first");

const first = await call("panel", { grant: made.body.grant.id, view: "source" });
assert.equal(first.status, 201, JSON.stringify(first.body));
const second = await call("panel", { grant: made.body.grant.id, view: "source" });
const base = (panel) => panel.body.address;
const embedOrigin = first.body.origin;

const request = (address, { method = "GET", body = null, headers = {} } = {}) => new Promise((resolve, reject) => {
  const url = new URL(address);
  const text = body === null ? null : JSON.stringify(body);
  const asked = http.request({ host: url.hostname, port: url.port, path: url.pathname, method, headers: { ...(text === null ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), Origin: embedOrigin }), ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => {
      const bytes = Buffer.concat(chunks);
      let json = null;
      try {
        json = JSON.parse(bytes.toString("utf8"));
      } catch {}
      resolve({ status: response.statusCode, headers: response.headers, bytes, json });
    });
  });
  asked.on("error", reject);
  asked.end(text ?? undefined);
});
const post = (panel, route, body, headers) => request(`${base(panel)}${route}`, { method: "POST", body, headers });
const hash16 = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex").slice(0, 16);

// Its page: the version of the DocumentService's, editing.
{
  const shown = await request(`${base(first)}source`);
  assert.equal(shown.status, 200);
  const data = JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(shown.bytes.toString("utf8"))[1]);
  assert.equal(data.edit, true, "it edits");
  assert.equal(data.gallery.writer, true, "the first panel writes");
  assert.equal(data.gallery.events, true);
  assert.equal(typeof data.gallery.version?.source, "string");
  assert.equal(data.doc.provider, "file");
  const theirs = await request(`${base(second)}source`);
  const other = JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(theirs.bytes.toString("utf8"))[1]);
  assert.equal(other.gallery.writer, false, "the second does not");
}

// Read; an edit through the DocumentService; the same request id twice written once.
const read = await post(first, "read", {});
assert.equal(read.status, 200);
assert.equal(read.json.text, fs.readFileSync(note, "utf8"));
const text = read.json.text;
const at = text.indexOf("第一段。") + "第一段。".length;
const edit = { version: read.json.version, request: "req-embed-file-1", base: read.json.sse, units: [{ start: at, end: at, text: "加一句。" }] };
const wrote = await post(first, "edit", edit);
assert.equal(wrote.status, 200, JSON.stringify(wrote.json));
assert.equal(wrote.json.wrote, true);
const after = fs.readFileSync(note, "utf8");
assert.ok(after.includes("第一段。加一句。"), after);
const again = await post(first, "edit", edit);
assert.equal(again.status, 200);
assert.equal(fs.readFileSync(note, "utf8"), after, "the same request again: written once");
assert.equal((after.match(/加一句。/g) ?? []).length, 1);
{
  const [, versions] = await runtime.ask("/__gallery/edit/history", { slug: fileId, action: "versions" });
  assert.ok(versions.ok && versions.versions.length >= 1, `a version kept: ${JSON.stringify(versions).slice(0, 300)}`);
}
// Of an older base: nothing written over the file (a conflict, never the reader's over another's).
{
  const stale = await post(first, "edit", { ...edit, request: "req-embed-file-2", units: [{ start: 0, end: 1, text: "X" }] });
  assert.ok(stale.json.wrote !== true, JSON.stringify(stale.json));
  assert.equal(fs.readFileSync(note, "utf8"), after, "a batch of an older version writes nothing");
}

// Another file id: 403. A panel that does not write: 409 not-writer, until the host hands writing over.
{
  const fresh = (await post(first, "read", {})).json;
  assert.equal((await post(first, "edit", { ...edit, slug: "f-another", request: "req-embed-file-3", version: fresh.version, base: fresh.sse })).status, 403, "another file id");
  const refused = await post(second, "edit", { ...edit, request: "req-embed-file-4", version: fresh.version, base: fresh.sse });
  assert.deepEqual([refused.status, refused.json.reason], [409, "not-writer"]);
  assert.equal(fs.readFileSync(note, "utf8"), after);
  // Its page's own requests alone: another origin's refused.
  assert.equal((await post(first, "read", {}, { Origin: "http://127.0.0.1:1" })).status, 403);
  assert.equal((await request(`${base(first)}read`, { method: "POST", body: {}, headers: { Origin: embedOrigin, "Sec-Fetch-Site": "cross-site" } })).status, 403);
  // The stream of the second: it writes nothing yet; handed over, it does.
  const streamOf = async (panel) => {
    const events = [];
    const asked = await new Promise((resolve) => {
      const url = new URL(`${base(panel)}events`);
      const made = http.request({ host: url.hostname, port: url.port, path: url.pathname, method: "GET" }, (response) => {
        response.setEncoding("utf8");
        response.on("data", (chunk) => events.push(...chunk.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6))));
        resolve(made);
      });
      made.end();
    });
    const heard = async (line, ms = 3000) => {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (events.includes(line)) return true;
      return false;
    };
    return { events, heard, stop: () => asked.destroy() };
  };
  const stream = await streamOf(second);
  const { events, heard } = stream;
  assert.ok(await heard("writer 0"), events.join(" | "));
  const handed = await call("writer", { panel: second.body.panel });
  assert.deepEqual([handed.status, handed.body.writer, handed.body.was], [200, second.body.panel, first.body.panel]);
  assert.ok(await heard("writer 1"), "told it writes now");
  const theirs = await post(second, "edit", { ...edit, request: "req-embed-file-5", version: fresh.version, base: fresh.sse, units: [{ start: fresh.text.length, end: fresh.text.length, text: "末尾。\n" }] });
  assert.equal(theirs.status, 200, JSON.stringify(theirs.json));
  assert.ok(fs.readFileSync(note, "utf8").endsWith("末尾。\n"));
  assert.ok(await heard(`changed ${hash16(fs.readFileSync(note, "utf8"))}`), `told the version: ${events.join(" | ")}`);
  assert.equal((await post(first, "edit", { ...edit, request: "req-embed-file-6" })).json.reason, "not-writer", "the first writes no more");
  assert.equal((await call("writer", { panel: "x".repeat(24) })).status, 404);
  // The writer's panel disposed: the first, its page open, writes again, told so.
  const firstStream = await streamOf(first);
  assert.ok(await firstStream.heard("writer 0"), firstStream.events.join(" | "));
  assert.equal((await call("dispose", { panel: second.body.panel })).status, 200);
  assert.ok(await firstStream.heard("writer 1"), `the writer gone: the next one writes: ${firstStream.events.join(" | ")}`);
  const next = (await post(first, "read", {})).json;
  assert.equal((await post(first, "edit", { version: next.version, request: "req-embed-file-8", base: next.sse, units: [{ start: next.text.length, end: next.text.length, text: "再一行。\n" }] })).status, 200);
  assert.ok(fs.readFileSync(note, "utf8").endsWith("末尾。\n再一行。\n"));
  stream.stop();
  firstStream.stop();
}

// Pictures: inside the grant's root answered as a file is; past it 404.
{
  const picture = await request(`${base(first)}r/pic.png`, { headers: { "Sec-Fetch-Dest": "image", "Sec-Fetch-Site": "same-origin" } });
  assert.equal(picture.status, 200);
  assert.equal(picture.headers["content-type"], "image/png");
  assert.ok(picture.headers.etag, "its tag");
  assert.deepEqual([...picture.bytes], [...PNG]);
  assert.equal((await request(`${base(first)}r/..%2Ftop.png`, { headers: { "Sec-Fetch-Dest": "image" } })).status, 404);
  assert.equal((await request(`${base(first)}r/top.png`, { headers: { "Sec-Fetch-Dest": "image" } })).status, 404, "a picture past the grant's root");
  const rendered = (await request(`${base(first)}rendered`)).bytes.toString("utf8");
  assert.ok(rendered.includes("r/pic.png"), "the picture in the root shown");
  assert.ok(!rendered.includes("r/top.png") && !rendered.includes("r/..%2Ftop.png"), "the one past it never addressed");
}

// A plain text: its text face edits too (text-edit).
{
  const granted = await call("grant", { workspace: "w-1", doc: { provider: "file", path: plainText }, actions: ["view", "edit"], origin: ORIGIN });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  const panel = await call("panel", { grant: granted.body.grant.id, view: "source" });
  const now = (await post(panel, "read", {})).json;
  const done = await post(panel, "edit", { version: now.version, request: "req-embed-file-7", base: now.sse, units: [{ start: now.text.length, end: now.text.length, text: "四\n" }] });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(fs.readFileSync(plainText, "utf8"), "一\n二\n三\n四\n");
}

// Withdrawn: its panels answer nothing more.
{
  const gone = await call("revoke", { grant: made.body.grant.id });
  assert.equal(gone.status, 200);
  assert.equal((await post(first, "read", {})).status, 404);
}

await routes.close();
await runtime.close();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(ready, ms = 6000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await ready()) return true;
  return Boolean(await ready());
}
// A folder of its own (its runtime made again and again below), its opener's folder() the runtime `live()` gives.
function another(name, live) {
  const at = path.join(root, name);
  fs.mkdirSync(path.join(at, "docs"), { recursive: true });
  const real = () => fs.realpathSync.native(at);
  const id = `fp-${name.replace(/[^a-z0-9]/g, "").slice(0, 12)}`;
  return {
    root: at,
    id,
    file: (relative, words) => {
      const file = path.join(at, ...relative.split("/"));
      fs.writeFileSync(file, words);
      return file;
    },
    make: async ({ watch = false } = {}) => {
      const made = createFolderRuntime({ id, root: at, state: path.join(root, `${name}-state`), watch, token: "e".repeat(32), logger: quiet });
      await made.ready;
      return made;
    },
    opener: {
      placeOf: (target) => {
        const relative = path.relative(real(), target);
        return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? { folder: id, relative: relative.split(path.sep).join("/") } : null;
      },
      folder: async (asked) => (asked === id ? live() : null),
      openLoose: async () => [404, { ok: false, reason: "missing" }],
    },
  };
}

// ---------- a runtime closed while its file panels listen (the server stopping, its folder removed, a stale one replaced) ----------
// Its close goes on to its end, whatever listens (a Markdown's source face, a plain text's text face); each panel's stream told it
// ended (the page's stream asks again, of the folder's runtime then).
{
  let live = null;
  const folder = another("closing", () => live);
  const md = folder.file("docs/closing.md", "# 关\n\n一段。\n");
  const txt = folder.file("docs/closing.txt", "一\n二\n");
  live = await folder.make();
  const ended = [];
  const stops = [];
  for (const file of [md, txt]) {
    const found = await resolveFile(fileDocAsked({ provider: "file", path: file }), folder.opener);
    assert.equal(found.ok, true, JSON.stringify(found));
    const content = fileContent(found.scope);
    assert.equal((await content.read()).ok, true);
    stops.push(content.subscribe(() => {}, { ended: () => ended.push(path.basename(file)) }));
  }
  assert.ok(await until(() => live.listeners === 2), `both panels listen to the runtime: ${live.listeners}`);
  const closing = live;
  live = null;
  let threw = null;
  await closing.close().catch((error) => (threw = error));
  assert.equal(threw, null, `the runtime closed while its panels listen: ${threw?.message}`);
  assert.deepEqual(ended.sort(), ["closing.md", "closing.txt"], "each panel's stream told it ended");
  for (const stop of stops) stop();
}

// ---------- the runtime a grant was made on closed, the folder's made again (projects.mjs: its idle close, a folder removed and
// added back, a stale one replaced) ----------
// A later panel of the grant reads, writes and hears the file through the folder's runtime now, never the closed one: an Agent's
// write told to it; the folder gone, missing.
{
  let live = null;
  const folder = another("again", () => live);
  const memo = folder.file("docs/again.txt", "一\n二\n");
  live = await folder.make({ watch: true });
  const found = await resolveFile(fileDocAsked({ provider: "file", path: memo }), folder.opener);
  assert.equal(found.ok, true, JSON.stringify(found));
  {
    const first = fileContent(found.scope);
    assert.equal((await first.read()).ok, true);
    first.close();
  }
  await live.close(); // nobody listened: the idle close
  live = await folder.make({ watch: true });
  const later = fileContent(found.scope);
  const read = await later.read();
  assert.equal(read.ok, true, JSON.stringify(read));
  const heard = [];
  let ended = false;
  const stop = later.subscribe((hash) => heard.push(hash), { ended: () => (ended = true) });
  assert.ok(await until(() => live.listeners === 1), `the later panel listens to the folder's runtime now: ${live.listeners}`);
  await sleep(300);
  const agent = "一\n二（Agent 改的）\n"; // (a line changed, not an append: a file appended to is a log's, held a while)
  fs.writeFileSync(memo, agent);
  assert.ok(await until(() => heard.includes(hash16(agent)), 8000), `an Agent's write told to the later panel: ${JSON.stringify(heard)}`);
  // Its edit through the folder's runtime now (asked again while the file just written is held, as the page's saver does).
  const text = await later.handlers();
  let status = 0;
  let done = null;
  for (let tries = 0; tries < 40 && status !== 200; tries++) {
    if (tries) await sleep(250);
    const [, now] = await text.read();
    [status, done] = await text.edit({ version: now.version, request: `req-embed-file-again-${tries}`, base: now.sse, units: [{ start: now.text.length, end: now.text.length, text: "四\n" }] });
  }
  assert.deepEqual([status, done.wrote], [200, true], JSON.stringify(done));
  assert.equal(fs.readFileSync(memo, "utf8"), `${agent}四\n`);
  // The folder gone (removed: no runtime of it): the stream ended, the panel missing.
  const gone = live;
  live = null;
  await gone.close();
  assert.equal(ended, true, "its stream told it ended");
  assert.equal((await later.read()).reason, "missing", "the folder gone: missing");
  assert.equal(await later.handlers(), null);
  stop();
  later.close();
}

// ---------- a large file (past EMBED_LIMITS.edit, up to EMBED_LIMITS.window): a window of its lines at a time, read only ----------
// Its content source a source of the contract's (no `text`: its words never in memory, read by parts off the disk), its meta the
// hash of its bytes (the version its runtime tells its pages), its panel's page the windowed one (its first lines alone, its stream
// of the file's versions), its windows its lines as the file is now; its edit and read routes refused (the page is read only); an
// Agent's write told on its stream, the page fetched again of the new version, the version before refused. A Markdown file past
// 2 MB alike (its source view's face, its versions told by the source's stream).
{
  let live = null;
  const folder = another("large", () => live);
  const lineOf = (n, tag = "") => `第 ${n} 行${tag}：日志，状态 ok，耗时 ${n % 211} ms`;
  const lines = Array.from({ length: 70_000 }, (_, at) => lineOf(at + 1));
  const words = `${lines.join("\n")}\n`;
  const big = folder.file("docs/big.txt", words);
  const size = Buffer.byteLength(words);
  assert.ok(size > EMBED_LIMITS.edit && size < EMBED_LIMITS.window, `past 2 MB, under 20 MB: ${size}`);
  const mdWords = `# 大文档\n\n${lines.slice(0, 45_000).join("\n\n")}\n`;
  const bigMd = folder.file("docs/big.md", mdWords);
  assert.ok(Buffer.byteLength(mdWords) > EMBED_LIMITS.edit, "the Markdown past 2 MB");
  const sha = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
  live = await folder.make({ watch: true });
  const found = await resolveFile(fileDocAsked({ provider: "file", path: big }), folder.opener);
  assert.equal(found.ok, true, JSON.stringify(found));
  {
    const content = fileContent(found.scope);
    assert.equal(contentProblem(content), null, "a content source of the contract");
    assert.equal(content.text, undefined, "no words in memory: read by its bytes");
    const meta = await content.meta();
    assert.deepEqual([meta.ok, meta.size, meta.sha256, meta.version, meta.format, meta.path], [true, size, sha(words), `h:${sha(words).slice(0, 16)}`, "text", "big.txt"], JSON.stringify(meta));
    const part = await content.bytes(100, 200);
    assert.deepEqual([part.ok, Buffer.from(part.bytes).equals(Buffer.from(words, "utf8").subarray(100, 200)), part.size], [true, true, size], "a part of its bytes");
    assert.equal(part.stamp, meta.sha256, "its stamp the version's while the file is as it was hashed");
    content.close();
  }
  const largeRoutes = createHostRoutes({ data: path.join(root, "routes-large"), logger: quiet, embedOptions: { files: { kit, vendor } }, files: folder.opener });
  const hostId = (await largeRoutes.call(HOSTS_ROUTE, { action: "add", name: "large" })).body.host.id;
  const callLarge = (route, body) => largeRoutes.call(`/__gallery/host/v2/${route}`, body, { host: hostId });
  const granted = await callLarge("grant", { workspace: "w-1", doc: { provider: "file", path: big }, actions: ["view", "quote", "edit"], origin: ORIGIN });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));
  const made = await callLarge("panel", { grant: granted.body.grant.id, view: "source" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const address = made.body.address;
  const own = { Origin: made.body.origin };
  const large = (route, { method = "GET", body = null, headers = {}, at = address } = {}) => new Promise((resolve, reject) => {
    const url = new URL(`${at}${route}`);
    const text = body === null ? null : JSON.stringify(body);
    const asked = http.request({ host: url.hostname, port: url.port, path: `${url.pathname}${url.search}`, method, headers: { ...(text === null ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...own }), ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const bytes = Buffer.concat(chunks);
        let json = null;
        try {
          json = JSON.parse(bytes.toString("utf8"));
        } catch {}
        resolve({ status: response.statusCode, headers: response.headers, text: bytes.toString("utf8"), json });
      });
    });
    asked.on("error", reject);
    asked.end(text ?? undefined);
  });
  const configOf = (answer) => JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(answer.text)?.[1] ?? "null");
  const shown = await large("source");
  const config = configOf(shown);
  assert.equal(shown.status, 200);
  assert.ok(config?.windowed && !config.problem, `its panel's page the windowed one: ${JSON.stringify(config?.problem ?? config?.wire?.code ?? null)}`);
  assert.deepEqual([config.windowed.total, config.windowed.size, config.count, config.md, config.doc.sha256, config.doc.version, config.doc.provider], [lines.length, size, lines.length, "", sha(words), `h:${sha(words).slice(0, 16)}`, "file"], "its lines counted, its words never in its data");
  assert.ok(config.textModule.endsWith(EMBED_STREAM_SCRIPT) && config.surface === undefined && shown.text.length < 200_000 && !shown.text.includes(lineOf(70_000)), "its page sent with its first lines alone, no text surface");
  assert.match(shown.headers["content-security-policy"], /connect-src 'self'/);
  assert.deepEqual([config.gallery?.events, config.gallery?.editable, config.edit], [true, false, undefined], "its stream of the file's versions, nothing edited");
  assert.equal(config.wire.abilities.actions.edit?.no, "too-large", "editing refused as too large");
  const OWN = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "empty" };
  const V = sha(words);
  const last = await large(`window?from=${lines.length - 1}&count=5&v=${V}`, { headers: OWN });
  assert.deepEqual([last.status, last.json?.lines?.length, last.json?.lines?.[0]?.t, last.json?.total], [200, 1, lineOf(70_000), lines.length], `its last line: ${last.text.slice(0, 200)}`);
  const middle = await large(`window?from=41999&count=2&v=${V}`, { headers: OWN });
  assert.deepEqual(middle.json?.lines?.map((row) => row.t), [lineOf(42_000), lineOf(42_001)], "a window in its middle");
  const startOf = words.indexOf(lineOf(50_000));
  assert.equal((await large(`window?offset=${startOf + 3}&v=${V}`, { headers: OWN })).json?.line, 50_000, "an offset's line");
  // Read only: its edit and its read (the whole text) refused, the file as it was.
  const edit = await large("edit", { method: "POST", body: { version: config.doc.version, request: "req-embed-file-large-1", base: V.slice(0, 16), units: [{ start: 0, end: 0, text: "X" }] } });
  assert.deepEqual([edit.status, edit.json?.reason], [409, "too-large"], `a windowed page's edit refused: ${edit.text.slice(0, 200)}`);
  assert.deepEqual([(await large("read", { method: "POST", body: {} })).status], [409], "its whole text never read through it");
  assert.equal(fs.readFileSync(big, "utf8"), words, "the file as it was");
  // Its stream: the version now, then an Agent's write; the page fetched again of the new version, the version before refused.
  const streamOf = (at) => new Promise((resolve) => {
    const said = [];
    const url = new URL(`${at}events`);
    const asked = http.request({ host: url.hostname, port: url.port, path: url.pathname, method: "GET" }, (response) => {
      response.setEncoding("utf8");
      response.on("data", (chunk) => said.push(...chunk.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6))));
      resolve({ events: said, destroy: () => asked.destroy() });
    });
    asked.end();
  });
  const stream = await streamOf(address);
  const { events } = stream;
  assert.ok(await until(() => events.includes(`changed ${V.slice(0, 16)}`)), `its stream says the version now: ${events.join(" | ")}`);
  await sleep(300);
  const agent = words.replace(`${lineOf(60_000)}\n`, `${lineOf(60_000, "（Agent 改的）")}\n`);
  fs.writeFileSync(big, agent);
  const V2 = sha(agent);
  assert.ok(await until(() => events.includes(`changed ${V2.slice(0, 16)}`), 10_000), `an Agent's write told: ${events.join(" | ")}`);
  const again = configOf(await large("fresh/source", { headers: OWN }));
  assert.deepEqual([again?.doc?.sha256, again?.doc?.version, again?.windowed?.total, again?.windowed?.gen > config.windowed.gen], [V2, `h:${V2.slice(0, 16)}`, lines.length, true], "its page fetched again: the new version, a newer generation");
  assert.equal((await large(`window?from=59999&count=1&v=${V2}`, { headers: OWN })).json?.lines?.[0]?.t, lineOf(60_000, "（Agent 改的）"), "its window: the Agent's words");
  assert.equal((await large(`window?from=59999&count=1&v=${V}`, { headers: OWN })).status, 409, "the version before: changed");
  stream.destroy();
  // A host's snapshot of the very same bytes beside it: its own index (a snapshot's parts stamped by its object's time, a file's by
  // its hash), never the file's: both panels' pages and windows their lines, asked in turn (the index once shared by the bytes'
  // hash and size alone: the snapshot's page missing, every other window of the two 409 changed).
  {
    const bytes = fs.readFileSync(big);
    const snapshot = await callLarge("snapshot", { artifact: { id: "doc-big", sha256: V2 }, path: "docs/big.txt", format: "text", source: bytes.toString("base64"), resources: [] });
    assert.equal(snapshot.status, 201, JSON.stringify(snapshot.body));
    const grantedSnapshot = await callLarge("grant", { workspace: "w-1", doc: { provider: "snapshot", id: snapshot.body.snapshot }, actions: ["view", "quote"], origin: ORIGIN });
    assert.equal(grantedSnapshot.status, 201, JSON.stringify(grantedSnapshot.body));
    const at = (await callLarge("panel", { grant: grantedSnapshot.body.grant.id, view: "source" })).body.address;
    const page = configOf(await large("source", { at }));
    assert.deepEqual([Boolean(page?.windowed), page?.doc?.sha256, page?.doc?.provider], [true, V2, "snapshot"], `the snapshot's panel beside the file's: its windowed page: ${JSON.stringify(page?.problem ?? page?.wire?.code ?? null)}`);
    const turns = [];
    for (let turn = 0; turn < 4; turn++) {
      const answer = await large(`window?from=${59_999 - turn}&count=1&v=${V2}`, { headers: OWN, at: turn % 2 ? address : at });
      turns.push(answer.status);
    }
    assert.deepEqual(turns, [200, 200, 200, 200], "their windows asked in turn: each its lines");
  }
  // A Markdown file past 2 MB: its source a window of its lines too, an Agent's write told by its source's stream and shown.
  {
    const grantedMd = await callLarge("grant", { workspace: "w-1", doc: { provider: "file", path: bigMd }, actions: ["view", "quote"], origin: ORIGIN });
    assert.equal(grantedMd.status, 201, JSON.stringify(grantedMd.body));
    const at = (await callLarge("panel", { grant: grantedMd.body.grant.id, view: "source" })).body.address;
    const M = sha(mdWords);
    const page = configOf(await large("source", { at }));
    assert.deepEqual([Boolean(page?.windowed), page?.doc?.sha256, page?.doc?.format, page?.view, page?.gallery?.events], [true, M, "markdown", "source", true], `a large Markdown file: its source a window of its lines: ${JSON.stringify(page?.problem ?? page?.wire?.code ?? null)}`);
    const heard = await streamOf(at);
    assert.ok(await until(() => heard.events.includes(`changed ${M.slice(0, 16)}`)), `its stream says the version now: ${heard.events.join(" | ")}`);
    await sleep(300);
    // (lineOf(n) is its line 2n + 1: the heading, an empty line, then a line and an empty one each.)
    const mdAgent = mdWords.replace(`${lineOf(30_000)}\n`, `${lineOf(30_000, "（Agent 改的）")}\n`);
    fs.writeFileSync(bigMd, mdAgent);
    const M2 = sha(mdAgent);
    assert.ok(await until(() => heard.events.includes(`changed ${M2.slice(0, 16)}`), 10_000), `an Agent's write told: ${heard.events.join(" | ")}`);
    assert.equal((await large(`window?from=60000&count=1&v=${M2}`, { headers: OWN, at })).json?.lines?.[0]?.t, lineOf(30_000, "（Agent 改的）"), "its window: the Agent's words");
    heard.destroy();
  }
  await largeRoutes.close();
  const closing = live;
  live = null;
  await closing.close();
}
console.log("embed-file: ok");

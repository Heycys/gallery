import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DRAFTS_FOLDER, DRAFT_KEEP, createEmbedDrafts, draftOf } from "../../src/server/embed-drafts.mjs";
import { createHostRoutes, hostKey } from "../../src/server/host-routes.mjs";
import { EMBED_SCRIPT, EMBED_SURFACE, EMBED_TEXT_SCRIPT } from "../../src/shared/embed.mjs";

// The recovery drafts of a panel that edits (src/server/embed-drafts.mjs; docs/folders.md "Editing in the embed"; the multi-host
// plan's H13): kept by document session (its host, workspace, document), each host's its own; a draft of no shape or past its
// bound refused; one past DRAFT_KEEP gone as it is asked, and in a sweep; taken away once its words are the host's. Then through
// the embed source's route (/e/<capability>/draft): a panel that edits reads and writes its own session's; another grant of the
// same session reads it (the host's window opened again); one of another workspace, document or host never does; a panel that
// edits nothing has no such route; a write of another origin, a frame's load, another site refused; a panel gone answers nothing.
// Its page of a buffer's source: the text surface's entry and the text page's module served, its policy fetching of its own origin.
// Every host and document here is made up.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "embed-drafts-")));
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const draft = (over = {}) => ({ base: sha("# 原文\n"), version: "v1", text: "# 原文\n\n读者的字\n", editGen: 3, ...over });

// ---------- a draft's shape ----------
{
  assert.deepEqual(draftOf(draft()), { draft: draft() });
  for (const [what, value] of [
    ["none", null], ["a list", []], ["no base", draft({ base: undefined })], ["a base of no hash", draft({ base: "abc" })], ["a base in capitals", draft({ base: sha("x").toUpperCase() })],
    ["no version", draft({ version: "" })], ["a version past 256", draft({ version: "v".repeat(257) })], ["a version with a control character", draft({ version: "v\u0001" })],
    ["words not text", draft({ text: 3 })], ["no edits", draft({ editGen: -1 })], ["edits of no whole number", draft({ editGen: 1.5 })],
  ]) assert.ok(draftOf(value).wrong, what);
  assert.equal(draftOf(draft({ text: "一二三" }), { most: 8 }).too, true, "counted as UTF-8 (9 bytes)");
  assert.ok(draftOf(draft({ text: "一二" }), { most: 6 }).draft, "at its bound");
}

// ---------- kept by session, each host's its own; expired; taken away ----------
{
  let clock = 1_000_000;
  const data = path.join(root, "store");
  const drafts = createEmbedDrafts({ data, now: () => clock, logger: { warn() {} } });
  const A = "h-aaaaaaaaaaaaaaaaaaaa";
  const B = "h-bbbbbbbbbbbbbbbbbbbb";
  const key = `${A}/w/buffer/draft-1`;
  assert.deepEqual(await drafts.put(key, A, draft()), { ok: true, at: clock });
  assert.deepEqual(await drafts.get(key, A), { ok: true, draft: { ...draft(), at: clock } });
  assert.equal((await drafts.get(key, B)).reason, "missing", "another host's: none, the same key or not");
  assert.equal((await drafts.get(`${B}/w/buffer/draft-1`, B)).reason, "missing");
  assert.equal((await drafts.get(`${A}/other/buffer/draft-1`, A)).reason, "missing", "another workspace's");
  assert.equal((await drafts.get(`${A}/w/buffer/draft-2`, A)).reason, "missing", "another document's");
  assert.deepEqual([(await drafts.put(key, A, { nope: 1 })).reason, (await drafts.get(key, A)).draft.text], ["shape", draft().text], "a draft of no shape refused, the one kept untouched");
  const small = createEmbedDrafts({ data: path.join(root, "small"), most: 4 });
  assert.equal((await small.put(key, A, draft())).reason, "too-large");
  // Its file: under the host's folder, named by the key's hash (no path, no id of the document in it); its words nowhere else.
  const files = fs.readdirSync(path.join(data, DRAFTS_FOLDER, A));
  assert.deepEqual(files, [`${sha(key)}.json`]);
  assert.ok(!fs.readdirSync(path.join(data, DRAFTS_FOLDER)).some((name) => name.includes("draft-1")));
  // A host of no plain name: a folder of its hash.
  await drafts.put("k", "../out", draft());
  assert.ok(fs.readdirSync(path.join(data, DRAFTS_FOLDER)).some((name) => name.startsWith("x-")), "never a path of the host's name");
  assert.ok(!fs.existsSync(path.join(data, "out")));
  // Past DRAFT_KEEP: gone as it is asked.
  clock += DRAFT_KEEP + 1;
  assert.equal((await drafts.get(key, A)).reason, "missing");
  assert.deepEqual(fs.readdirSync(path.join(data, DRAFTS_FOLDER, A)), [], "its file taken away");
  // Taken away: whether there was one.
  await drafts.put(key, A, draft());
  assert.deepEqual([await drafts.remove(key, A), await drafts.remove(key, A), (await drafts.get(key, A)).reason], [true, false, "missing"]);
  // A file that reads as no draft: gone as it is asked.
  await drafts.put(key, A, draft());
  fs.writeFileSync(path.join(data, DRAFTS_FOLDER, A, `${sha(key)}.json`), "{ not json");
  assert.equal((await drafts.get(key, A)).reason, "missing");
  assert.deepEqual(fs.readdirSync(path.join(data, DRAFTS_FOLDER, A)), []);
  // The sweep: every draft past DRAFT_KEEP since it was written (its file's time).
  const swept = createEmbedDrafts({ data: path.join(root, "swept") });
  await swept.put("one", A, draft());
  await swept.put("two", B, draft());
  const old = new Date(Date.now() - DRAFT_KEEP - 60_000);
  fs.utimesSync(path.join(root, "swept", DRAFTS_FOLDER, A, `${sha("one")}.json`), old, old);
  assert.equal(await swept.sweep(), 1);
  assert.deepEqual([(await swept.get("one", A)).reason, (await swept.get("two", B)).ok], ["missing", true]);
}

// ---------- through the embed source's route ----------
{
  const data = path.join(root, "server");
  const kit = path.join(root, "kit");
  const vendor = path.join(root, "vendor");
  fs.mkdirSync(path.join(vendor, "katex"), { recursive: true });
  fs.mkdirSync(path.join(kit, EMBED_SURFACE.folder), { recursive: true });
  fs.writeFileSync(path.join(kit, EMBED_SCRIPT), "/* the page's script */");
  fs.writeFileSync(path.join(kit, EMBED_TEXT_SCRIPT), "/* the text page's */");
  fs.writeFileSync(path.join(kit, EMBED_SURFACE.entry), "/* the surface */");
  fs.writeFileSync(path.join(kit, EMBED_SURFACE.folder, "chunk-AB12.js"), "/* a chunk */");
  const say = () => {};
  const routes = createHostRoutes({ data, logger: { warn: say, log: say, info: say, error: say }, embedOptions: { files: { kit, vendor } } });
  const server = http.createServer((request, response) => void routes.handle(request, response, new URL(request.url, "http://localhost")));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const v2 = (name, key, body) => new Promise((resolve, reject) => {
    const sent = JSON.stringify(body);
    const request = http.request({ host: "127.0.0.1", port, path: `/__gallery/host/v2/${name}`, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(sent), Authorization: `Bearer ${key}` } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
    });
    request.on("error", reject);
    request.end(sent);
  });
  const call = (address, { method = "GET", headers = {}, body = null } = {}) => new Promise((resolve, reject) => {
    const where = new URL(address);
    const sent = body === null ? null : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const request = http.request({ host: where.hostname, port: where.port, path: where.pathname, method, headers: { Host: where.host, ...(sent ? { "Content-Length": sent.length } : {}), ...headers } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {}
        resolve({ status: response.statusCode, headers: response.headers, text, json });
      });
    });
    request.on("error", reject);
    request.end(sent ?? undefined);
  });
  const configOf = (page) => JSON.parse(/<script type="application\/json" id="gallery-embed">([\s\S]*?)<\/script>/.exec(page.text)[1]);
  const ORIGIN = "http://127.0.0.1:5173";
  const FETCH = { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors" };
  try {
    const management = await hostKey(data);
    const hosts = (action, body = {}) => v2("hosts", management, { action, ...body });
    const [one, two] = [await hosts("add", { name: "甲" }), await hosts("add", { name: "乙" })];
    const [keyA, keyB] = [one.json.key, two.json.key];
    const WORDS = "# 稿子\n\n第一段。\n";
    const buffer = (key, id = "draft-1") => v2("buffer", key, { action: "put", id, path: "docs/draft.md", version: "v1", text: WORDS });
    assert.equal((await buffer(keyA)).status, 201);
    assert.equal((await buffer(keyA, "draft-2")).status, 201);
    assert.equal((await buffer(keyB)).status, 201);
    const panelOf = async (key, { workspace = "w", id = "draft-1", actions = ["view", "quote", "edit"], view = "source" } = {}) => {
      const granted = await v2("grant", key, { workspace, doc: { provider: "buffer", id }, actions, origin: ORIGIN });
      assert.equal(granted.status, 201, JSON.stringify(granted.json));
      const made = await v2("panel", key, { grant: granted.json.grant.id, view });
      assert.equal(made.status, 201, JSON.stringify(made.json));
      return new URL(made.json.address);
    };
    const mine = await panelOf(keyA);
    const at = (panel, rest) => `${panel.origin}${panel.pathname}${rest}`;
    const own = `http://127.0.0.1:${mine.port}`;

    // Its page: a source of a buffer's edits on the text surface; its policy fetches of its own origin; script-src as ever.
    const page = await call(at(mine, ""), { headers: { "Sec-Fetch-Dest": "iframe" } });
    assert.equal(page.status, 200);
    const config = configOf(page);
    assert.deepEqual([config.view, config.edit, config.surface, config.textModule], ["source", true, `${mine.pathname}kit/${EMBED_SURFACE.entry}`, `${mine.pathname}${EMBED_TEXT_SCRIPT}`]);
    assert.equal(config.language, "lang-markdown", "colored as Markdown");
    assert.ok(config.textWords?.cards?.conflict && config.textWords?.phrases, "its words the server's");
    const policy = page.headers["content-security-policy"];
    assert.match(policy, /connect-src 'self'/);
    assert.match(policy, /script-src 'self'(;|$)/);
    assert.equal(page.headers["x-content-type-options"], "nosniff");
    // The text page's module and the surface: scripts of its own, of a grant's panel.
    for (const rest of [EMBED_TEXT_SCRIPT, `kit/${EMBED_SURFACE.entry}`, `kit/${EMBED_SURFACE.folder}/chunk-AB12.js`]) {
      const file = await call(at(mine, rest), { headers: { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "script" } });
      assert.deepEqual([file.status, /javascript/.test(file.headers["content-type"]), file.headers["x-content-type-options"]], [200, true, "nosniff"], rest);
      assert.equal((await call(at(mine, rest), { headers: { "Sec-Fetch-Site": "same-origin", "Sec-Fetch-Dest": "iframe" } })).status, 403, `${rest} as a frame`);
    }
    assert.equal((await call(at(mine, `kit/${EMBED_SURFACE.folder}/../embed.js`), { headers: { "Sec-Fetch-Dest": "script" } })).status, 404, "nothing out of the surface's folder");
    assert.equal((await call(at(mine, `kit/${EMBED_SURFACE.folder}/none.js`), { headers: { "Sec-Fetch-Dest": "script" } })).status, 404);

    // The draft: none, written, read, taken away.
    const PUT = { ...FETCH, Origin: own, "Content-Type": "application/json" };
    assert.equal((await call(at(mine, "draft"), { headers: FETCH })).status, 404, "none yet");
    const written = await call(at(mine, "draft"), { method: "PUT", headers: PUT, body: draft() });
    assert.deepEqual([written.status, written.json.ok], [200, true]);
    const read = await call(at(mine, "draft"), { headers: FETCH });
    assert.deepEqual([read.status, read.json.draft.text, read.json.draft.base, read.json.draft.editGen], [200, draft().text, draft().base, 3]);
    assert.equal(read.headers["content-security-policy"], "default-src 'none'");

    // Another grant of the same session (the host's window opened again): reads it. Of another workspace, document, host: never.
    const again = await panelOf(keyA);
    assert.equal((await call(at(again, "draft"), { headers: FETCH })).json?.draft?.text, draft().text, "the same host, workspace and document");
    for (const [what, panel] of [["another workspace", await panelOf(keyA, { workspace: "other" })], ["another document", await panelOf(keyA, { id: "draft-2" })], ["another host", await panelOf(keyB)]]) {
      assert.equal((await call(at(panel, "draft"), { headers: FETCH })).status, 404, what);
      assert.equal((await call(at(panel, "draft"), { method: "DELETE", headers: { ...FETCH, Origin: `http://127.0.0.1:${panel.port}` } })).json?.removed, false, `${what}: nothing of it taken away`);
    }
    // A panel that edits nothing (its grant views and quotes): no draft, read or written; its page a read-only one, fetching nothing.
    const viewer = await panelOf(keyA, { actions: ["view", "quote"] });
    assert.equal((await call(at(viewer, "draft"), { headers: FETCH })).status, 404, "a grant that edits nothing reads no draft");
    assert.equal((await call(at(viewer, "draft"), { method: "PUT", headers: { ...PUT, Origin: `http://127.0.0.1:${viewer.port}` }, body: draft() })).status, 404);
    const viewerConfig = configOf(await call(at(viewer, ""), { headers: { "Sec-Fetch-Dest": "iframe" } }));
    assert.deepEqual([viewerConfig.edit, typeof viewerConfig.surface], [false, "string"], "a read-only surface");

    // Refused: a write of another origin or none, a frame's load, another site, a body not JSON, of no shape, too large; other methods.
    for (const [what, options, status] of [
      ["a write of another origin", { method: "PUT", headers: { ...PUT, Origin: ORIGIN }, body: draft() }, 403],
      ["a write of no origin", { method: "PUT", headers: { ...FETCH, "Content-Type": "application/json" }, body: draft() }, 403],
      ["a delete of another origin", { method: "DELETE", headers: { ...FETCH, Origin: ORIGIN } }, 403],
      ["a frame's load", { headers: { ...FETCH, "Sec-Fetch-Dest": "iframe" } }, 403],
      ["a script's", { headers: { ...FETCH, "Sec-Fetch-Dest": "script" } }, 403],
      ["another site", { headers: { ...FETCH, "Sec-Fetch-Site": "cross-site" } }, 403],
      ["a page of the same site", { headers: { ...FETCH, "Sec-Fetch-Site": "same-site" } }, 403],
      ["not JSON's type", { method: "PUT", headers: { ...PUT, "Content-Type": "text/plain" }, body: draft() }, 415],
      ["not JSON", { method: "PUT", headers: PUT, body: "{ nope" }, 400],
      ["of no shape", { method: "PUT", headers: PUT, body: { text: "x" } }, 400],
      ["too large", { method: "PUT", headers: PUT, body: draft({ text: "字".repeat(700_000) }) }, 413],
    ]) assert.equal((await call(at(mine, "draft"), options)).status, status, what);
    assert.equal((await call(at(mine, "fresh/source"), { method: "PUT", headers: PUT, body: draft() })).status, 405, "a write of another address");
    assert.equal((await call(at(mine, ""), { method: "DELETE", headers: { ...FETCH, Origin: own } })).status, 405);
    assert.equal((await call(at(mine, "draft"), { headers: FETCH })).json.draft.text, draft().text, "the draft untouched by what was refused");

    // Taken away: once; then none.
    const removed = await call(at(mine, "draft"), { method: "DELETE", headers: { ...FETCH, Origin: own } });
    assert.deepEqual([removed.status, removed.json.removed], [200, true]);
    assert.equal((await call(at(again, "draft"), { headers: FETCH })).status, 404, "gone for every panel of the session");
    // A panel disposed: its route answers nothing (its draft kept for the session's next panel).
    assert.equal((await call(at(mine, "draft"), { method: "PUT", headers: PUT, body: draft() })).status, 200);
    const capability = mine.pathname.split("/")[2];
    const panelId = configOf(page).panel;
    assert.equal((await v2("dispose", keyA, { panel: panelId })).status, 200, `disposed ${capability}`);
    assert.equal((await call(at(mine, "draft"), { headers: FETCH })).status, 404, "a panel disposed reads nothing");
    assert.equal((await call(at(mine, "draft"), { method: "PUT", headers: PUT, body: draft({ text: "后来的" }) })).status, 404, "writes nothing");
    assert.equal((await call(at(again, "draft"), { headers: FETCH })).json.draft.text, draft().text, "the session's draft kept");
  } finally {
    server.close();
    await routes.close?.();
  }
}

console.log("embed-drafts: ok");

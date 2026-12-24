import { TOKEN } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

// What is said of a folder that is not read whole (docs/folders.md "Not whole, said"):
//   1. while a folder of it is still to be read (one that is busy, read again soon): the backlinks, a rename's question, a move's, a
//      batch's and a delete's answers carry `partial` and `reading`; a wikilink is opened by its own path, beside the page first, and by
//      nothing else: one of its name elsewhere is not opened for it, one found nowhere is not said missing, no note is made for it, none
//      of a page's links is drawn as leading nowhere. A file at the link's path that the folder has not read yet is taken in and opened.
//   2. read: the answers say nothing of it any more, the name leads where it leads, the page is told to ask again.
//   3. a folder the system never lets be read: `partial` alone, and names are decided as ever.
//   4. a document of more links than are kept: the backlinks `partial`.

const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
const { readLevel } = await import("../../src/server/folder-scan.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");
const DATA = process.env.GALLERY_DATA_DIR;
const quiet = { warn() {}, info() {}, error() {} };
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
};
// What `look` answers once it answers something.
async function until(look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const found = await look();
    if (found) return found;
    assert.ok(Date.now() < end, `not in ${ms} ms: ${look}`);
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}
// A runtime of `root` behind a server of its own; `fails(dir)`: the code its folder's read fails with now, or null.
async function runtimeOf(root, { fails = () => null } = {}) {
  const read = async (folder, dir, rules, asked = {}) => {
    const code = fails(dir);
    if (code) return { files: [], dirs: [], extra: 0, gitignored: 0, error: code === "EACCES" ? "denied" : "io", code };
    return readLevel(folder, dir, rules, asked);
  };
  const id = `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch: false, token: TOKEN, logger: quiet, read });
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const answer = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });
  const get = (route, query = {}) => fetch(`${origin}/__gallery/folder/${route}?${new URLSearchParams(query)}`).then(answer);
  return {
    runtime, origin, get,
    post: (route, body) => fetch(`${origin}/__gallery/folder/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(answer),
    idOf: (relative) => runtime.store().list({ explicit: true }).find((doc) => doc.path === relative)?.id ?? null,
    pathOf: (docId) => runtime.store().recordOf(docId)?.path ?? null,
    async close() { server.close(); server.closeAllConnections?.(); await runtime.close(); },
  };
}
const vault = {
  ".obsidian/app.json": "{}",
  "起点.md": "[[同名]] [[旁边]] [[只在深处]] [[慢/里]] [[哪里都没有]] [那篇](慢/里.md) [没有](没有.md)\n",
  "旁边.md": "# 旁边\n",
  "远/同名.md": "# 远处的\n",
  "远/起点二.md": "[[同名]]\n",
  "慢/同名.md": "# 慢里的\n",
  "慢/里.md": "[[旁边]]\n",
  "慢/深/只在深处.md": "# 深\n",
  "指向.md": "[[旁边]]\n",
};

const open = [];
try {
  // ---------- 1, 2 ----------
  {
    const root = path.join(DATA, "not-whole");
    await put(root, vault);
    let busy = true;
    const folder = await runtimeOf(root, { fails: (dir) => (busy && dir === "慢" ? "EBUSY" : null) });
    open.push(folder);
    await folder.runtime.ready;
    const from = folder.idOf("起点.md");
    assert.equal(folder.idOf("慢/里.md"), null, "the busy folder's notes are not known yet");
    const led = async (query, at = from) => (await folder.get("resolve", { from: at, ...query })).body;

    assert.equal((await led({ wiki: "旁边" })).doc?.path, "旁边.md", "one beside the page is opened");
    assert.deepEqual(await led({ wiki: "同名" }), { ok: false, reason: "reading" }, "one of its name in another folder is not opened for it while the folder is read");
    assert.equal((await led({ wiki: "同名" }, folder.idOf("远/起点二.md"))).doc?.path, "远/同名.md", "from beside it, it is");
    assert.deepEqual(await led({ wiki: "只在深处" }), { ok: false, reason: "reading" }, "one found nowhere yet is not said missing");
    assert.deepEqual(await led({ wiki: "哪里都没有" }), { ok: false, reason: "reading" });
    assert.deepEqual(await led({ href: "没有.md" }), { ok: false, reason: "reading" }, "a vault's Markdown link by its name alike");
    const status = await folder.get("link-status", { from, wiki: "哪里都没有" });
    assert.deepEqual(status.body.missing, { wiki: [], href: [] }, "none of a page's links drawn as leading nowhere meanwhile");
    const place = await folder.get("link-place", { from, name: "哪里都没有" });
    assert.equal(place.status, 409);
    assert.equal(place.body.reason, "reading", "no note is made for a link that may lead somewhere");
    const inside = await led({ wiki: "慢/里" });
    assert.equal(inside.ok, true, JSON.stringify(inside));
    assert.equal(folder.pathOf(inside.doc.id), "慢/里.md", "a file at the link's own path, not read yet: taken in and opened");
    assert.equal((await led({ href: "慢/里.md" })).doc?.id, inside.doc.id);

    const near = folder.idOf("旁边.md");
    const known = await until(async () => { const { body } = await folder.get("backlinks", { doc: near }); return body?.pending === false ? body : null; });
    assert.equal(known.partial, true);
    assert.equal(known.reading, true, "the backlinks say the folder is still being read");
    const asked = await folder.post("rename", { slug: near, name: "旁边二" });
    assert.equal(asked.body.ask, true, JSON.stringify(asked.body));
    assert.deepEqual([asked.body.partial, asked.body.reading], [true, true], "a rename's question");
    const planned = await folder.post("batch-plan", { op: "move", to: "远", items: [{ doc: near }] });
    assert.deepEqual([planned.body.impact.links.partial, planned.body.impact.links.reading], [true, true], JSON.stringify(planned.body.impact));
    const deleting = await folder.post("batch-plan", { op: "trash", items: [{ doc: near }] });
    assert.deepEqual([deleting.body.impact.links.partial, deleting.body.impact.links.reading], [true, true]);
    const done = await folder.post("rename", { slug: near, name: "旁边二", links: "update" });
    assert.deepEqual([done.body.renamed, done.body.partial, done.body.reading], [true, true, true], "and its answer");
    assert.equal((await folder.post("rename", { slug: near, name: "旁边", links: "update" })).body.renamed, true);

    // Read now (its next try): the answers say nothing of it.
    const events = await fetch(`${folder.origin}/__gallery/events?slug=${from}`);
    let heard = "";
    void (async () => { for await (const chunk of events.body) heard += Buffer.from(chunk).toString("utf8"); })().catch(() => {});
    busy = false;
    await until(async () => folder.idOf("慢/深/只在深处.md"), 45_000);
    await until(async () => heard.includes("data: links"));
    assert.equal((await led({ wiki: "只在深处" })).doc?.path, "慢/深/只在深处.md");
    assert.equal((await led({ wiki: "同名" })).reason, "ambiguous", "two of that name: asked which, as ever");
    assert.equal((await led({ wiki: "哪里都没有" })).reason, "missing");
    assert.deepEqual((await folder.get("link-status", { from, wiki: "哪里都没有" })).body.missing.wiki, ["哪里都没有"]);
    const whole = await until(async () => { const { body } = await folder.get("backlinks", { doc: near }); return body?.pending === false && body.partial === false ? body : null; });
    assert.equal("reading" in whole, false);
    const again = await folder.post("rename", { slug: near, name: "旁边三" });
    assert.deepEqual([again.body.ask, "partial" in again.body, "reading" in again.body], [true, false, false]);
  }
  // ---------- 3 ----------
  {
    const root = path.join(DATA, "not-whole-denied");
    await put(root, vault);
    const folder = await runtimeOf(root, { fails: (dir) => (dir === "慢" ? "EACCES" : null) });
    open.push(folder);
    await folder.runtime.ready;
    const from = folder.idOf("起点.md");
    assert.equal((await folder.get("resolve", { from, wiki: "同名" })).body.doc?.path, "远/同名.md", "nothing more is on its way: a name leads where it leads");
    assert.equal((await folder.get("resolve", { from, wiki: "哪里都没有" })).body.reason, "missing");
    const asked = await folder.post("rename", { slug: folder.idOf("旁边.md"), name: "旁边二" });
    assert.deepEqual([asked.body.ask, asked.body.partial, "reading" in asked.body], [true, true, false], "partial, but not for being read");
    const known = await until(async () => { const { body } = await folder.get("backlinks", { doc: folder.idOf("旁边.md") }); return body?.pending === false ? body : null; });
    assert.deepEqual([known.partial, "reading" in known], [true, false]);
  }
  // ---------- 4 ----------
  {
    const root = path.join(DATA, "not-whole-cut");
    const many = Array.from({ length: 700 }, (_, at) => `[${at}](n${at}.md)`).join(" ");
    await put(root, { "a.md": "# a\n", "b.md": "[a](a.md)\n", "很多.md": `${many}\n` });
    const folder = await runtimeOf(root);
    open.push(folder);
    await folder.runtime.ready;
    const count = async () => { const { body } = await folder.get("backlinks", { doc: folder.idOf("a.md") }); return body?.pending === false ? body : null; };
    const cut = await until(count);
    assert.deepEqual([cut.count, cut.partial, "reading" in cut], [1, true, false], "a document of more links than are kept: maybe more");
  }
  console.log("not-whole: what counts over a folder says when it is not read whole, and a name not decided yet is not opened elsewhere: ok");
} finally {
  for (const folder of open) await folder.close().catch(() => {});
}

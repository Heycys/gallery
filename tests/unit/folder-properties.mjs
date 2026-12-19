import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { frontMatterOf } from "../../src/formats/markdown/properties.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { SHADOW_IDS_FILE, createDocumentStates } from "../../src/server/document-states.mjs";

// The property table's changes through a local folder's runtime (docs/folders.md "The properties", stage P2d): POST
// /__gallery/md/properties checked as a page's commit is (the Host, the Origin, the token), the change written into the
// front matter alone, the file as it was kept among the recent versions and the new one after it, the shadow ids of the
// new text kept before the file is written (its blocks' ids the ones they had), the answer the new bar; a front matter
// changed since the page saw it refused (409 changed), nothing written; GET the bar as the file is now.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-properties-"));
const root = path.join(temporary, "journal");
const state = path.join(temporary, "state");
const NOTE = "---\ntitle: 笔记\nstatus: 在读\ntags: [a, b]\n---\n\n第一段。\n\n第二段。\n";
await fs.mkdir(root, { recursive: true });
await fs.writeFile(path.join(root, "note.md"), NOTE);
await fs.writeFile(path.join(root, "plain.md"), "# 标题\n\n正文。\n");

const TOKEN = "c".repeat(32);
const runtime = createFolderRuntime({ id: "fp-abc124", root, state, watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
await runtime.ready;
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative).id;
const note = idOf("note.md");
const plain = idOf("plain.md");
const file = (name) => fs.readFile(path.join(root, name), "utf8");

const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (body, token = TOKEN) => fetch(`${origin}/__gallery/md/properties`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": token }, body: JSON.stringify(body) });
const unitIds = async (slug) => (await runtime.edits().read(slug)).text.match(/data-block-id="[a-z][a-z0-9]{7}"/g);

// The page opened first: its blocks' ids as its view gives them.
const page = await (await fetch(`${origin}/generated/${note}.html`)).text();
assert.match(page, /<div class="doc-md-front"[^>]*data-md-model=/, "the editor's page carries the bar's model");
const idsBefore = await unitIds(note);

// The writes, in order: the shadow ids before the file.
const order = [];
const store = runtime.store();
const write = store.write.bind(store);
store.write = async (target, text, options) => {
  order.push(path.relative(temporary, target).split(path.sep).join("/"));
  return write(target, text, options);
};
// The document's own file is the DocumentService's to write (the folder's mount, 1c), the shadow ids the store's.
const mount = runtime.mount();
const mountWrite = mount.write;
mount.write = async (slug, text, options) => {
  order.push(path.relative(temporary, options.file).split(path.sep).join("/"));
  return mountWrite(slug, text, options);
};

assert.equal((await post({ slug: note, hash: frontMatterOf(NOTE).hash, op: "text", at: [1, 0], text: "读完" }, "d".repeat(32))).status, 403, "another token refused");
const answer = await (await post({ slug: note, hash: frontMatterOf(NOTE).hash, op: "text", at: [1, 0], text: "读完" })).json();
assert.equal(answer.ok, true, JSON.stringify(answer));
assert.equal(answer.wrote, true);
assert.equal(await file("note.md"), NOTE.replace("status: 在读", "status: 读完"), "the value's words alone in the file");
assert.match(answer.bar, /^<div class="doc-md-front"[^>]*data-md="[0-9a-f]{8}"/, "the answer: the new bar");
assert.equal(answer.hash, frontMatterOf(await file("note.md")).hash, "and its front matter's hash");
// The shadow ids by its file id (the DocumentStateStore: documents/<file id>/ids/versions.json).
const kinds = createDocumentStates().for(note);
const ids = order.findIndex((each) => path.resolve(temporary, each) === path.join(kinds.ids, SHADOW_IDS_FILE));
const doc = order.indexOf("journal/note.md");
assert.ok(ids >= 0 && doc > ids, `the shadow ids kept before the file is written (${order.join(", ")})`);
assert.deepEqual(await unitIds(note), idsBefore, "the text's blocks keep their ids: nothing for the page to show anew");
await runtime.edits().drain();
const versions = (await fs.readdir(kinds.history)).filter((name) => name.endsWith(".md"));
const texts = await Promise.all(versions.map((name) => fs.readFile(path.join(kinds.history, name), "utf8")));
assert.ok(texts.includes(NOTE) && texts.includes(NOTE.replace("status: 在读", "status: 读完")), "the file as it was and as it is now among its versions");

// The page's front matter is not the file's any more: refused, nothing written.
const now = await file("note.md");
const stale = await post({ slug: note, hash: frontMatterOf(NOTE).hash, op: "text", at: [1, 0], text: "x" });
assert.equal(stale.status, 409);
assert.equal((await stale.json()).reason, "changed", "a front matter changed since the page saw it");
assert.equal(await file("note.md"), now, "nothing written");
// A change the table cannot make: refused by its reason.
assert.equal((await (await post({ slug: note, hash: frontMatterOf(now).hash, op: "rename", at: [1, 0], name: "tags" })).json()).reason, "duplicate");

// A key added that a title of the front matter is: the big title from it, the heading it was a unit of its own.
const titled = await (await post({ slug: plain, hash: "", op: "insert", where: "end", key: "title", value: "新标题" })).json();
assert.equal(titled.ok, true, JSON.stringify(titled));
assert.equal(await file("plain.md"), "---\ntitle: 新标题\n---\n# 标题\n\n正文。\n", "the first property: a front matter at the file's start");
const shown = (await runtime.edits().read(plain)).text;
assert.match(shown, /<h1 class="doc-title">新标题<\/h1>/, "the front matter's title the big title");
assert.match(shown, /<h1 data-block-id="[a-z][a-z0-9]{7}">标题<\/h1>/, "the heading a block of the text");

// GET: the bar as the file is now.
const got = await (await fetch(`${origin}/__gallery/md/properties?doc=${note}`)).json();
assert.equal(got.ok, true);
assert.equal(got.bar, answer.bar, "the bar of the file as it is now");
assert.equal((await fetch(`${origin}/__gallery/md/properties?doc=doc-zzzzzzzz`)).status, 404);
assert.equal((await fetch(`${origin}/__gallery/md/properties?doc=${note}`, { method: "PUT" })).status, 405);

server.close();
await runtime.close();
await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
console.log("Checked the property table through a local folder's runtime: the token's check, a value written into the front matter alone with the new bar answered, the shadow ids kept before the file and the text's blocks keeping theirs, the file's versions before and after, a front matter changed meanwhile refused with nothing written, a refusal by its reason, the first property making the front matter's title the big title and the heading a block, and the bar read again.");

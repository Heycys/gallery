import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";

// 5a-J (docs/folders.md "The runtime"): what a local folder's Gallery document's page and the workbench ask of the folder's
// runtime as they ask a workspace's, found missing when the browser scenarios moved to the folder studio:
//   1. POST /__gallery/edit/unfurl (bookmarkBlock): a web page's bookmark read by the old layout's handler (media-store.mjs
//      unfurl), its icon and cover kept beside the document in assets/; the edit service's checks (the token, the Origin, a POST);
//      a Markdown page's none (its profile has no bookmark);
//   2. POST /__gallery/edit/frameable (pasteMediaOneStep): whether a web page lets an embed show it (media-store.mjs frameable);
//   3. POST /__gallery/edit/isolated-key and /__gallery/edit/menu (isolatedPreview): answered, not refused by the method check
//      that let only the edit, own and transfer routes' POSTs by; a GET of them 405 still;
//   4. the clipboard's own data naming a folder's Gallery document by its file id (folderPictures): its main's data-doc-file
//      over its data-doc-id (its Native ID, which no media route knows), so that a paste into another document finds its
//      pictures where the folder serves them; the same document told as such, another one as another;
//   5. POST /__gallery/edit/emoji-library (pageIcon): a custom emoji added to the asset folder's library from a page of the
//      folder, its picture copied from where the page's upload kept it (a Gallery document's assets/ beside it, a Markdown
//      page's icon in the state folder), one picked copied beside the Gallery document, the edit service's checks, a reference out of the document never read; and two
//      adds to one library by two stores at once (the app host's, a folder runtime's) both kept;
//   6. 批注 changed (annotateDone, annotateList, annotateOutline): the document's open pages told "notes <version>" (the file's
//      hash, as a workspace's watch tells it) after the page's POST, a command's ask, a removal; a read that wrote nothing:
//      nothing; another document's page (a Markdown file's, whose 批注 the server keeps since md-notes-server): its own notes'
//      version alone (none: ""), never this one's.
//   7. POST /__gallery/transfer/picture (blockImage, blockImageChart): 下载为图片 let by the method check, its checks a
//      workspace's (the token, the Origin; a document the folder has not, no block named, a block it has not);
//   8. a file a page names written again (agentPictureComesBack): its pages told "asset new <reference>=<stamp>" once it is
//      whole and quiet, a page that connects after "asset now", a document's own file and a Markdown page nothing; its page
//      served with the stamps it names its files by; and (in 4) the cell's picture pasted back by its address under the
//      folder's base: its own file, nothing downloaded;
//   9. an outside write of the document (annotateAnchors, annotateFollow): its 批注 whose words went, gone, its page told;
//  10. a file id its author wrote on its main (data-doc-file): its page served with the server's alone (5a-Q);
//      and (in 4) the clipboard's HTML parsed with no <base> where its address is the page's (packageSlotInsert).

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-edit-routes-")));
const TOKEN = "e".repeat(32);
const NATIVE = "c5250c06-1b2a-4c3d-8e4f-5a6b7c8d9e0f";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const GALLERY = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:id" content="${NATIVE}">
<meta name="gallery:format" content="1">
<title>带书签的文档</title>
</head>
<body>
<main class="doc-page" data-doc-id="${NATIVE}">
  <header class="doc-header"><h1 class="doc-title">带书签的文档</h1></header>
  <p data-block-id="para0001">第一段。</p>
  <figure class="doc-image"><img src="assets/image-aaaaaaaaaaaa.png" alt=""><figcaption></figcaption></figure>
</main>
</body>
</html>
`;

// ---------- a web of this computer's: a page with its bookmark's facts, its pictures, a page no frame may show ----------
const web = http.createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (url.pathname === "/page") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return response.end(`<!doctype html><html><head><title>标签页标题</title><meta property="og:title" content="书签的标题"><meta property="og:description" content="书签的说明"><link rel="icon" href="/icon.png"><meta property="og:image" content="/cover.png"></head><body><p>正文</p></body></html>`);
  }
  if (url.pathname === "/icon.png" || url.pathname === "/cover.png") {
    response.writeHead(200, { "Content-Type": "image/png" });
    return response.end(PNG);
  }
  if (url.pathname === "/deny") {
    response.writeHead(200, { "Content-Type": "text/html", "X-Frame-Options": "DENY" });
    return response.end("<!doctype html><p>no frames</p>");
  }
  if (url.pathname === "/open") {
    response.writeHead(200, { "Content-Type": "text/html" });
    return response.end("<!doctype html><p>any frame</p>");
  }
  response.writeHead(404);
  response.end();
});
await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));
const site = `http://127.0.0.1:${web.address().port}`;

// ---------- the folder and its runtime ----------
const root = path.join(temporary, "project");
await fs.mkdir(path.join(root, "memos", "assets"), { recursive: true });
await fs.writeFile(path.join(root, "memos", "doc.html"), GALLERY);
await fs.writeFile(path.join(root, "memos", "assets", "image-aaaaaaaaaaaa.png"), PNG);
await fs.writeFile(path.join(root, "plan.md"), "# 计划\n\n一段。\n");
const data = path.join(temporary, "data");
const id = "fp-ffffffffffffffffffffffffff";
const emojiLibrary = path.join(temporary, "assets", "emoji-library"); // the asset folder's library, as projects.mjs gives it
const runtime = createFolderRuntime({ id, root, state: path.join(data, "folders", id.slice(3)), data, emojiLibrary, watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const ask = (route, body, { method = "POST", token = TOKEN, from = origin } = {}) => fetch(`${origin}${route}`, {
  method,
  headers: { ...(from ? { Origin: from } : {}), ...(token ? { "X-Gallery-Token": token } : {}), ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
  ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
}).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const docId = idOf("memos/doc.html");
const mdId = idOf("plan.md");
assert.ok(docId && mdId, "both documents listed");
// Opened (its page served): told a Gallery document for sure, as a page that asks any of these was opened first.
const page = await (await fetch(`${origin}/generated/${docId}.html`)).text();
assert.equal(runtime.formatOf(docId), "gallery-html", "opened: a Gallery document");
assert.ok(page.includes(`data-doc-file="${docId}"`) && page.includes(`data-doc-id="${NATIVE}"`), "its page carries its file id beside its Native ID");
const assetsOf = async () => (await fs.readdir(path.join(root, "memos", "assets"))).sort();

try {
  // ---------- 1. a bookmark (unfurl) ----------
  {
    const before = await assetsOf();
    const bookmark = await ask("/__gallery/edit/unfurl", { slug: docId, url: `${site}/page` });
    assert.equal(bookmark.status, 200, JSON.stringify(bookmark.body));
    assert.deepEqual([bookmark.body.ok, bookmark.body.title, bookmark.body.description, bookmark.body.url], [true, "书签的标题", "书签的说明", `${site}/page`], "the page's facts, as a workspace's page is answered");
    assert.match(bookmark.body.icon ?? "", /^assets\/bookmark-icon-[0-9a-f]{12}\.png$/, "its icon kept as an upload is");
    assert.match(bookmark.body.cover ?? "", /^assets\/bookmark-cover-[0-9a-f]{12}\.png$/, "its cover too");
    const after = await assetsOf();
    assert.deepEqual(after.filter((name) => !before.includes(name)).sort(), [bookmark.body.cover.slice(7), bookmark.body.icon.slice(7)].sort(), "beside the document, in its assets/, nothing else written");
    assert.deepEqual(await fs.readFile(path.join(root, "memos", bookmark.body.icon)), PNG, "the picture's bytes");
    assert.equal((await fs.readdir(root)).includes("assets"), false, "never in the folder's root");
    // Its title alone (标题视图): no picture fetched or kept.
    const titled = await ask("/__gallery/edit/unfurl", { slug: docId, url: `${site}/page`, parts: "title" });
    assert.deepEqual([titled.status, titled.body.title, titled.body.icon, titled.body.cover], [200, "书签的标题", null, null], "parts title: the title alone");
    // The edit service's checks, as the old layout's route has them.
    assert.equal((await ask("/__gallery/edit/unfurl", { slug: docId, url: `${site}/page` }, { token: "x".repeat(32) })).status, 403, "another token: refused");
    assert.equal((await ask("/__gallery/edit/unfurl", { slug: docId, url: `${site}/page` }, { from: "http://evil.example" })).status, 403, "another site's request: refused");
    assert.equal((await ask("/__gallery/edit/unfurl", null, { method: "GET" })).status, 405, "a GET: 405");
    assert.equal((await ask("/__gallery/edit/unfurl", { slug: docId, url: "file:///C:/Windows/win.ini" })).body.reason, "url", "no http(s) address: refused by fetchWeb, as before");
    // A Markdown page's bookmark (052-md-links: [标题](地址 "说明")<!-- gallery:bookmark -->): its title and description alone,
    // whatever the page asks, no picture kept in the user's folder (its card has no icon or cover).
    const rootBefore = (await fs.readdir(root)).sort();
    const markdown = await ask("/__gallery/edit/unfurl", { slug: mdId, url: `${site}/page` });
    assert.deepEqual([markdown.status, markdown.body.title, markdown.body.description, markdown.body.icon, markdown.body.cover], [200, "书签的标题", "书签的说明", null, null], "a Markdown page's bookmark: its words alone");
    assert.deepEqual((await fs.readdir(root)).sort(), rootBefore, "nothing written beside the .md");
    assert.equal((await ask("/__gallery/edit/unfurl", { slug: "a".repeat(26), url: `${site}/page` })).status, 404, "a document the folder has not: 404");
    assert.deepEqual(await assetsOf(), after, "nothing written by any of them");
  }

  // ---------- 2. whether a frame may show a web page (frameable) ----------
  {
    const denied = await ask("/__gallery/edit/frameable", { slug: docId, url: `${site}/deny` });
    assert.deepEqual([denied.status, denied.body.ok, denied.body.frameable, denied.body.reason], [200, true, false, "x-frame-options"], "X-Frame-Options DENY: no frame");
    const open = await ask("/__gallery/edit/frameable", { slug: docId, url: `${site}/open` });
    assert.deepEqual([open.status, open.body.frameable], [200, true], "no header against it: a frame");
    assert.deepEqual((await ask("/__gallery/edit/frameable", { slug: docId, url: "not a url" })).body.frameable, false, "no address: no frame");
    assert.equal((await ask("/__gallery/edit/frameable", { slug: docId, url: `${site}/open` }, { token: null })).status, 403, "no token: refused");
    const mdFrame = await ask("/__gallery/edit/frameable", { slug: mdId, url: `${site}/open` });
    assert.deepEqual([mdFrame.status, mdFrame.body.frameable], [200, true], "a Markdown page's embed asks as a Gallery document's does (052-md-links)");
    assert.equal((await ask("/__gallery/edit/frameable", { slug: mdId, url: `${site}/deny` })).body.frameable, false, "and is told no the same way");
  }

  // ---------- 3. 隔离预览's key and the "/" menu's blocks: POSTs the method check lets by ----------
  {
    const key = await ask("/__gallery/edit/isolated-key", { slug: docId });
    assert.deepEqual([key.status, key.body.ok, typeof key.body.key], [200, true, "string"], `a key of 隔离预览: ${JSON.stringify(key.body)}`);
    assert.equal((await ask("/__gallery/edit/isolated-key", { slug: mdId })).status, 200, "a Markdown document's too (Gallery draws it)");
    assert.equal((await ask("/__gallery/edit/isolated-key", { slug: docId }, { token: "x".repeat(32) })).status, 403, "another token: refused");
    assert.equal((await ask("/__gallery/edit/isolated-key", null, { method: "GET" })).status, 405, "a GET: 405");
    const menu = await ask("/__gallery/edit/menu", { slug: docId });
    assert.deepEqual([menu.status, menu.body.ok, Array.isArray(menu.body.components)], [200, true, true], `the "/" menu's custom blocks: ${JSON.stringify(menu.body)}`);
    assert.equal((await ask("/__gallery/edit/menu", null, { method: "GET" })).status, 405, "a GET: 405");
    // What the check lets by is these: another POST of no route of the runtime is refused as before.
    assert.deepEqual([(await ask("/__gallery/edit/hand-in", { slug: docId })).status], [405], "a POST of no route here: 405 method, as before");
  }

  // ---------- 5. a custom emoji added from a page of the folder (the icon picker's 上传 as a custom emoji) ----------
  {
    const LIBRARY = "/__gallery/edit/emoji-library";
    const listed = async () => JSON.parse((await fs.readFile(path.join(emojiLibrary, "library.json"), "utf8").catch(() => null)) ?? "[]");
    // A Gallery document's: its upload kept beside it (assets/icon-…), then that reference added to the library.
    const kept = await ask("/__gallery/edit/upload", { slug: docId, kind: "icon", name: "logo.png", data: PNG.toString("base64") });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.match(kept.body.path, /^assets\/icon-[0-9a-f]{12}\.png$/, "the upload beside the document");
    const added = await ask(LIBRARY, { slug: docId, name: "logo1", url: kept.body.path });
    assert.deepEqual([added.status, added.body.ok, added.body.entry?.name], [200, true, "logo1"], JSON.stringify(added.body));
    const first = await listed();
    assert.deepEqual(first.map((entry) => entry.name), ["logo1"], "in the library's list");
    assert.deepEqual(await fs.readFile(path.join(emojiLibrary, first[0].file)), PNG, "its picture copied into the library");
    const shown = await ask(LIBRARY, null, { method: "GET" });
    assert.deepEqual([shown.status, shown.body.list.map((entry) => entry.name)], [200, ["logo1"]], "and listed by the GET, as before");
    const image = await fetch(`${origin}${shown.body.list[0].url}`);
    assert.equal(image.status, 200, "its image served");
    // Picked as an icon there: copied beside the document (docs/editor.md 上传), where its page and an export look for it.
    const beside = path.join(root, "memos", kept.body.path);
    await fs.rm(beside);
    const picked = await ask("/__gallery/edit/upload", { slug: docId, library: first[0].id });
    assert.deepEqual([picked.status, picked.body.path], [200, kept.body.path], JSON.stringify(picked.body));
    assert.deepEqual(await fs.readFile(beside), PNG, "a custom emoji picked: its picture beside the document");
    assert.equal((await ask("/__gallery/edit/upload", { slug: docId, library: "gone" })).body.reason, "library", "one no longer in the library: said");
    // A Markdown page's: its icon's upload in the state folder's assets/, copied from there.
    const mdKept = await ask("/__gallery/edit/upload", { slug: mdId, kind: "icon", name: "md.png", data: PNG.toString("base64") });
    assert.match(mdKept.body?.path ?? "", /^assets\/icon-[0-9a-f]{12}\.png$/, JSON.stringify(mdKept.body));
    const mdAdded = await ask(LIBRARY, { slug: mdId, name: "logo2", url: mdKept.body.path });
    assert.deepEqual([mdAdded.status, mdAdded.body.entry?.name], [200, "logo2"], JSON.stringify(mdAdded.body));
    // The checks of the old layout's route: the token, the Origin; a name taken; a reference out of the document never read
    // (a picture outside the folder: the store tries it as a web address, which it is not).
    await fs.writeFile(path.join(temporary, "secret.png"), PNG);
    assert.equal((await ask(LIBRARY, { slug: docId, name: "logo3", url: kept.body.path }, { token: "x".repeat(32) })).status, 403, "another token: refused");
    assert.equal((await ask(LIBRARY, { slug: docId, name: "logo3", url: kept.body.path }, { from: "http://evil.example" })).status, 403, "another site's request: refused");
    assert.equal((await ask(LIBRARY, { slug: docId, name: "logo1", url: kept.body.path })).status, 409, "a name taken: 409, as before");
    const outside = await ask(LIBRARY, { slug: docId, name: "logo4", url: "../../secret.png" });
    assert.equal(outside.status, 422, `a picture out of the folder: not read: ${JSON.stringify(outside.body)}`);
    assert.deepEqual((await listed()).map((entry) => entry.name), ["logo1", "logo2"], "none of them added");
    assert.equal((await ask(`${LIBRARY}/x.png`, {}, { method: "POST" })).status, 405, "a POST of an image's address: 405");
    // Two adds to one library at once, by two stores (the app host's and a folder runtime's, one process): both kept.
    const { createMediaStore } = await import("../../src/editor/media-store.mjs");
    const shared = path.join(temporary, "shared-library");
    const one = createMediaStore({ emojiLibrary: shared });
    const two = createMediaStore({ emojiLibrary: shared });
    const both = await Promise.all([one.addEmoji({ name: "a1", data: PNG.toString("base64") }), two.addEmoji({ name: "b1", data: PNG.toString("base64") }), one.addEmoji({ name: "c1", data: PNG.toString("base64") })]);
    assert.deepEqual(both.map(([status]) => status), [200, 200, 200]);
    const sharedList = JSON.parse(await fs.readFile(path.join(shared, "library.json"), "utf8"));
    assert.deepEqual(sharedList.map((entry) => entry.name).sort(), ["a1", "b1", "c1"], "every add kept, none written over");
  }

  // ---------- 6. 批注 changed: the document's open pages told ----------
  {
    const { createDocumentStates } = await import("../../src/server/document-states.mjs");
    const { hashOf } = await import("../../src/editor/source/html.mjs");
    const notesFile = createDocumentStates({ data }).for(docId).annotations;
    const when = "2026-12-09T00:00:00.000Z";
    await fs.mkdir(path.dirname(notesFile), { recursive: true });
    await fs.writeFile(notesFile, `${JSON.stringify({ v: 1, items: [{ id: "note0001", created: when, updated: when, text: "一条批注", anchor: { kind: "text", blocks: ["para0001"], quote: "第一段", prefix: "", suffix: "" } }] })}\n`);
    const fileVersion = async () => {
      const text = await fs.readFile(notesFile, "utf8").catch(() => null);
      return text === null ? "" : hashOf(text);
    };
    const until = async (test, what, ms = 5000) => {
      const end = Date.now() + ms;
      while (!(await test())) {
        if (Date.now() > end) throw new assert.AssertionError({ message: `timed out: ${what}` });
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    // A page of the document listening (its events stream), and a page of the Markdown document.
    const listen = (slug) => {
      const said = [];
      const controller = new AbortController();
      fetch(`${origin}/__gallery/events?slug=${slug}`, { signal: controller.signal }).then(async (response) => {
        const decoder = new TextDecoder();
        let rest = "";
        for await (const chunk of response.body) {
          rest += decoder.decode(chunk, { stream: true });
          for (let at = rest.indexOf("\n\n"); at >= 0; at = rest.indexOf("\n\n")) {
            if (rest.startsWith("data: ")) said.push(rest.slice(6, at));
            rest = rest.slice(at + 2);
          }
        }
      }).catch(() => {});
      return { said, notes: () => said.filter((line) => line.startsWith("notes ")), stop: () => controller.abort() };
    };
    const reader = listen(docId);
    const other = listen(mdId);
    await until(() => reader.said.length > 0 && other.said.length > 0, "both listening (told their versions)");
    // The page's POST (another tab's, gallery notes with the server running: the same route): told the file's version.
    const marked = await ask("/__gallery/edit/annotations", { slug: docId, done: ["note0001"] });
    assert.equal(marked.status, 200, JSON.stringify(marked.body));
    await until(() => reader.notes().length === 1, "told after the POST");
    assert.deepEqual(reader.notes(), [`notes ${await fileVersion()}`], "told the file's version");
    assert.equal(marked.body.version, await fileVersion(), "the version the writer's answer holds: the page that wrote it reads nothing again");
    // A command's ask with no request (the light mount's way; the runtime's own).
    const [status] = await runtime.ask("/__gallery/edit/annotations", { slug: docId, undone: ["note0001"] });
    assert.equal(status, 200);
    await until(() => reader.notes().length === 2, "told after a command's ask");
    assert.equal(reader.notes()[1], `notes ${await fileVersion()}`);
    // A read that writes nothing: nothing told.
    assert.equal((await ask(`/__gallery/edit/annotations?slug=${docId}`, null, { method: "GET" })).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(reader.notes().length, 2, "a read that wrote nothing: nothing told");
    // Removed by the command (gallery notes remove), the last one: no file, told "" (the page reads them again: none).
    const removed = await ask("/__gallery/edit/annotations", { slug: docId, removeIds: ["note0001"], by: "command" });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    await until(() => reader.notes().length === 3, "told after the removal");
    assert.deepEqual([reader.notes()[2], await fs.stat(notesFile).catch(() => null)], ["notes ", null], "no file left: told the empty version");
    // (A Markdown file keeps 批注 too since md-notes-server: its page is told its own notes' version, none of them "", once.)
    assert.ok(other.notes().length <= 1 && other.notes().every((line) => line === "notes "), `another document's page: never this one's notes: ${JSON.stringify(other.notes())}`);
    reader.stop();
    other.stop();

    // Written by anything else (an Agent's write of the file, as a workspace's annotations.json beside its doc.html was): a
    // runtime that watches (`watch`, as the server's) looks at the file while a page of its document listens, and tells it.
    const watchedRoot = path.join(temporary, "watched");
    await fs.mkdir(path.join(watchedRoot, "memo"), { recursive: true });
    await fs.writeFile(path.join(watchedRoot, "memo", "doc.html"), GALLERY);
    const watchedData = path.join(temporary, "watched-data");
    const watchedId = "fp-gggggggggggggggggggggggggg";
    const watching = createFolderRuntime({ id: watchedId, root: watchedRoot, state: path.join(watchedData, "folders", watchedId.slice(3)), data: watchedData, watch: true, token: TOKEN, logger: { warn() {}, info() {} } });
    const watchedServer = http.createServer((request, response) => watching.handle(request, response, () => { response.statusCode = 500; response.end(); }));
    try {
      await watching.ready;
      await new Promise((resolve) => watchedServer.listen(0, "127.0.0.1", resolve));
      const watchedOrigin = `http://127.0.0.1:${watchedServer.address().port}`;
      const memo = watching.store().list().find((doc) => doc.path === "memo/doc.html")?.id;
      await fetch(`${watchedOrigin}/generated/${memo}.html`).then((response) => response.text()); // opened: told a Gallery document
      assert.equal(watching.formatOf(memo), "gallery-html");
      const memoNotes = createDocumentStates({ data: watchedData }).for(memo).annotations;
      const said = [];
      const controller = new AbortController();
      fetch(`${watchedOrigin}/__gallery/events?slug=${memo}`, { signal: controller.signal }).then(async (response) => {
        const decoder = new TextDecoder();
        for await (const chunk of response.body) said.push(...decoder.decode(chunk, { stream: true }).split("\n\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)));
      }).catch(() => {});
      await until(() => said.length > 0, "listening");
      await new Promise((resolve) => setTimeout(resolve, 300)); // its file looked at from now (watchFile's first stat)
      const written = `${JSON.stringify({ v: 1, items: [{ id: "note0002", created: when, updated: when, text: "Agent 写的", anchor: { kind: "text", blocks: ["para0001"], quote: "第一段", prefix: "", suffix: "" } }] })}\n`;
      await fs.mkdir(path.dirname(memoNotes), { recursive: true });
      await fs.writeFile(memoNotes, written);
      await until(() => said.some((line) => line === `notes ${hashOf(written)}`), "an outside write told", 6000);
      await fs.rm(memoNotes);
      await until(() => said.includes("notes "), "its file taken away told", 6000);
      controller.abort();
    } finally {
      watchedServer.close();
      await watching.close();
    }
  }

  // ---------- 7. 下载为图片 of a block of the folder's document (transfer/picture) ----------
  {
    const PICTURE = "/__gallery/transfer/picture";
    const asked = { slug: docId, version: null, kind: "text", index: 99, hash: null, label: "", theme: "light", width: 800, height: 600, state: [] };
    assert.equal((await ask(PICTURE, asked, { token: "x".repeat(32) })).status, 403, "another token: refused");
    assert.equal((await ask(PICTURE, asked, { from: "http://evil.example" })).status, 403, "another site's request: refused");
    assert.equal((await ask(PICTURE, null, { method: "GET" })).status, 405, "a GET: 405");
    assert.deepEqual([(await ask(PICTURE, { ...asked, slug: "a".repeat(26) })).status], [404], "a document the folder has not: 404");
    assert.deepEqual([(await ask(PICTURE, { ...asked, index: -1 })).status], [400], "no block named: 400");
    // Past the method check (it refused the route before: 405): a block the document has not, answered as a workspace's.
    const { findBrowser } = await import("../../src/transfer/browser.mjs");
    const missing = await ask(PICTURE, asked);
    assert.deepEqual([missing.status, missing.body?.reason], findBrowser() ? [409, "changed"] : [422, "browser"], JSON.stringify(missing.body));
  }

  // ---------- 8. a file its page names written again (an Agent's picture over assets/…): its pages told the new stamp ----------
  {
    assert.match(page, /__galleryAssets = \{ stamps: \{"assets\/image-aaaaaaaaaaaa\.png":"[0-9a-f]{12}"\}/, "its page served with the stamps it names its files by");
    const lines = (slug) => {
      const said = [];
      const controller = new AbortController();
      fetch(`${origin}/__gallery/events?slug=${slug}`, { signal: controller.signal }).then(async (response) => {
        const decoder = new TextDecoder();
        for await (const chunk of response.body) said.push(...decoder.decode(chunk, { stream: true }).split("\n\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)));
      }).catch(() => {});
      return { said, assets: () => said.filter((line) => line.startsWith("asset ")), stop: () => controller.abort() };
    };
    const until = async (test, what, ms = 5000) => {
      const end = Date.now() + ms;
      while (!(await test())) {
        if (Date.now() > end) throw new assert.AssertionError({ message: `timed out: ${what}` });
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    const { stampOfStat } = await import("../../src/render/media-ref.mjs");
    const reader = lines(docId);
    const other = lines(mdId);
    await until(() => reader.said.length > 0 && other.said.length > 0, "both listening");
    const shot = path.join(root, "memos", "assets", "shot.svg");
    await fs.writeFile(shot, '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>');
    await runtime.noticed(["memos/assets/shot.svg"]);
    const stamp = stampOfStat(await fs.stat(shot));
    await until(() => reader.assets().length > 0, "told once whole and quiet", 4000);
    assert.deepEqual(reader.assets(), [`asset new assets/shot.svg=${stamp}`], "its reference and its stamp now");
    // A document's own file, and the page of another format: nothing of it.
    await runtime.noticed(["plan.md", "memos/doc.html"]);
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.deepEqual([reader.assets().length, other.said.filter((line) => !line.startsWith("report "))], [1, []], "a document's file no file of a page's; a Markdown page that asked about no picture told none");
    // The pictures of an open page (docs/folders.md): asked about, answered as they are now, told by their names from then on.
    const PICTURES = "/__gallery/folder/pictures";
    const key = `${mdId}?src=${encodeURIComponent("memos/assets/shot.svg")}`;
    const late = `${mdId}?src=late.svg`;
    const answered = await ask(PICTURES, { slug: mdId, pictures: [key, late, `${mdId}?src=${encodeURIComponent("../outside.svg")}`, "junk", null] }, { token: null });
    assert.equal(answered.status, 200, "no token: a page in 演示视图 has none, and nothing is written");
    assert.deepEqual([answered.body.ok, answered.body.pictures.map((one) => one?.[0] ?? one)], [true, [stamp, null, null, null, null]], "its stamp; one not there, one out of the folder and what is no key told alike");
    assert.deepEqual((await ask(PICTURES, { slug: docId, files: ["assets/shot.svg", "assets/none.svg", "../../outside.svg"] })).body.files.map((one) => one?.[0] ?? one), [stamp, null, null], "a Gallery document's references");
    assert.equal((await ask(PICTURES, { slug: mdId, pictures: [key] }, { from: "http://evil.example" })).status, 403, "another site's page is answered nothing");
    assert.equal((await ask(PICTURES, { slug: mdId, pictures: [key] }, { from: null })).status, 403);
    assert.equal((await ask(PICTURES, { slug: "nobody", pictures: [key] })).body.ok, false, "a document that is none");
    await fs.writeFile(shot, '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>');
    await fs.writeFile(path.join(root, "late.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>');
    await fs.writeFile(path.join(root, "nobody-asked.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>');
    await runtime.noticed(["memos/assets/shot.svg", "late.svg", "nobody-asked.svg"]);
    const named = () => other.said.filter((line) => line.startsWith("pictures ")).flatMap((line) => line.slice(9).split(","));
    await until(() => named().length >= 2, "the page told of both", 4000);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(named().sort(), ["late.svg", "shot.svg"], "the names it asked about, each once; none of another");
    await until(() => reader.assets().length > 1, "the Gallery document told its own", 4000);
    assert.ok(reader.assets()[1].slice("asset new ".length).split(",").includes(`assets/shot.svg=${stampOfStat(await fs.stat(shot))}`), reader.assets()[1]);
    assert.equal(reader.said.some((line) => line.startsWith("pictures ")), false, "by its reference, and by no name");
    // A page that connects after: told what was told.
    const later = lines(docId);
    await until(() => later.assets().length > 0, "a page that connects told");
    assert.ok(later.assets().length === 1 && later.assets()[0].slice("asset now ".length).split(",").includes(`assets/shot.svg=${stampOfStat(await fs.stat(shot))}`), later.assets().join("; "));
    for (const each of [reader, other, later]) each.stop();
  }

  // ---------- 9. an outside write of the document: its 批注 whose words are gone kept (W7: lost), the others follow, its pages told ----------
  {
    const { createDocumentStates } = await import("../../src/server/document-states.mjs");
    const notesFile = createDocumentStates({ data }).for(docId).annotations;
    const when = "2026-12-09T00:00:00.000Z";
    const note = (id, quote) => ({ id, created: when, updated: when, text: `批注 ${id}`, anchor: { kind: "text", blocks: ["para0001"], quote, prefix: "", suffix: "" } });
    await fs.mkdir(path.dirname(notesFile), { recursive: true });
    await fs.writeFile(notesFile, `${JSON.stringify({ v: 1, items: [note("note0003", "第一段"), note("note0004", "保留")] })}\n`);
    const said = [];
    const controller = new AbortController();
    fetch(`${origin}/__gallery/events?slug=${docId}`, { signal: controller.signal }).then(async (response) => {
      const decoder = new TextDecoder();
      for await (const chunk of response.body) said.push(...decoder.decode(chunk, { stream: true }).split("\n\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)));
    }).catch(() => {});
    const until = async (test, what, ms = 5000) => {
      const end = Date.now() + ms;
      while (!(await test())) {
        if (Date.now() > end) throw new assert.AssertionError({ message: `timed out: ${what}` });
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    await until(() => said.length > 0, "listening");
    // The Agent rewrites the paragraph: the words of one 批注 gone, the other's kept.
    const file = path.join(root, "memos", "doc.html");
    await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("<p data-block-id=\"para0001\">第一段。</p>", "<p data-block-id=\"para0001\">保留的话。</p>"));
    await runtime.noticed(["memos/doc.html"]);
    const items = async () => JSON.parse((await fs.readFile(notesFile, "utf8").catch(() => null)) ?? "{\"items\":[]}").items;
    // The check after it: note0004's words found with what follows them now (its suffix written), note0003's gone.
    await until(async () => (await items()).find((item) => item.id === "note0004")?.anchor.suffix === "的话。", "checked after the write", 6000);
    assert.deepEqual((await items()).map((item) => [item.id, item.anchor.quote]).sort(), [["note0003", "第一段"], ["note0004", "保留"]], "the 批注 whose words went kept as it was (lost); the other kept");
    await until(() => said.some((line) => line.startsWith("notes ")), "its page told", 3000);
    controller.abort();
  }

  // ---------- 10. a file id its author wrote on its main (5a-Q): its page served with the server's, never the file's ----------
  {
    const forgedRoot = path.join(temporary, "forged");
    await fs.mkdir(path.join(forgedRoot, "own"), { recursive: true });
    const another = `${"b".repeat(25)}a`; // another document's file id, as a file may name it
    const written = GALLERY.replace(`<main class="doc-page" data-doc-id="${NATIVE}">`, `<main class="doc-page" data-doc-file="${another}" data-doc-id="${NATIVE}">`);
    assert.notEqual(written, GALLERY);
    await fs.writeFile(path.join(forgedRoot, "own", "doc.html"), written);
    const forgedData = path.join(temporary, "forged-data");
    const forgedId = `fp-${"h".repeat(25)}a`;
    const forging = createFolderRuntime({ id: forgedId, root: forgedRoot, state: path.join(forgedData, "folders", forgedId.slice(3)), data: forgedData, watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
    const forgedServer = http.createServer((request, response) => forging.handle(request, response, () => { response.statusCode = 500; response.end(); }));
    try {
      await forging.ready;
      await new Promise((resolve) => forgedServer.listen(0, "127.0.0.1", resolve));
      const own = forging.store().list().find((doc) => doc.path === "own/doc.html")?.id;
      assert.ok(own && own !== another);
      const served = await (await fetch(`http://127.0.0.1:${forgedServer.address().port}/generated/${own}.html`)).text();
      const main = new JSDOM(served).window.document.querySelector("main.doc-page");
      assert.deepEqual([main.dataset.docFile, main.dataset.docId], [own, NATIVE], "the page's file id the server's (its reading state, its pictures' page), the author's dropped as the parser drops a second");
      assert.equal(await fs.readFile(path.join(forgedRoot, "own", "doc.html"), "utf8"), written, "the file as it was");
      // A <main> of an <svg> or a <math> before the real one, and a .doc-page before it with ids of the author's: the file id
      // written on the first HTML main (core/documents/identity.mjs: a foreign element's main is none), the one the page's readers
      // read (pageDocument here; the kit's three: tests/unit/view-copy.mjs). Before, it went on the <svg>'s main, and the readers
      // read the .doc-page before it.
      const decoys = written.replace(`<main class="doc-page" data-doc-file="${another}"`, `<div class="doc-page" data-doc-file="${another}" data-doc-id="${another}"></div><svg width="0" height="0"><main data-doc-id="${another}"></main></svg><math><main></main></math>\n<main class="doc-page" data-doc-file="${another}"`);
      assert.notEqual(decoys, written);
      await fs.writeFile(path.join(forgedRoot, "own", "doc.html"), decoys);
      await forging.noticed(["own/doc.html"]);
      let page = null;
      for (let tries = 0; tries < 50; tries++) {
        const text = await (await fetch(`http://127.0.0.1:${forgedServer.address().port}/generated/${own}.html`)).text();
        if (text.includes("<svg")) {
          page = new JSDOM(text).window.document;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(page, "the file with its decoys served");
      const first = page.getElementsByTagNameNS("http://www.w3.org/1999/xhtml", "main")[0];
      assert.ok(first, "an HTML main on the page served");
      assert.deepEqual([first.dataset.docFile, first.dataset.docId, first.classList.contains("doc-page")], [own, NATIVE, true], "the server's file id on the first HTML main, the real one");
      assert.equal(page.querySelector("svg main").hasAttribute("data-doc-file"), false, "none on the <svg>'s main");
      const { pageDocument } = await import("../../src/shared/workspace-address.mjs");
      assert.equal(pageDocument(page), own, "the page's reader: the server's file id");
    } finally {
      forgedServer.close();
      await forging.close();
    }
  }

  // ---------- 4. the clipboard names the document by its file id ----------
  {
    const dom = new JSDOM(`<main class="doc-page" data-doc-id="${NATIVE}" data-doc-file="${docId}"><p>一段</p></main>`, { url: `${origin}/~${id}/generated/${docId}.html` });
    const PAGE_GLOBALS = ["addEventListener", "removeEventListener", "getComputedStyle", "getSelection", "HTMLElement", "Element", "Range", "Event", "CustomEvent", "DOMParser", "CSS", "innerWidth"];
    const saved = { ...Object.fromEntries(PAGE_GLOBALS.map((name) => [name, globalThis[name]])), requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document, location: globalThis.location, Node: globalThis.Node, DocKit: globalThis.DocKit, fetch: globalThis.fetch, FileReader: globalThis.FileReader, window: globalThis.window, MutationObserver: globalThis.MutationObserver, localStorage: globalThis.localStorage, innerHeight: globalThis.innerHeight, matchMedia: globalThis.matchMedia, ResizeObserver: globalThis.ResizeObserver };
    globalThis.document = dom.window.document;
    globalThis.location = dom.window.location;
    globalThis.Node = dom.window.Node;
    globalThis.DocKit = { dehydrate() {} };
    try {
      const { pageDocument } = await import("../../src/shared/workspace-address.mjs");
      const { reportOf, sameDocument } = await import("../../src/editor/page/clipboard/own/index.mjs");
      const { cellsPayload } = await import("../../src/editor/components/table/index.mjs");
      const { carryFiles } = await import("../../src/editor/page/clipboard/carry.mjs");
      assert.equal(pageDocument(document), docId, "a folder's Gallery document: its file id (data-doc-file)");
      assert.equal(reportOf(document), docId, "what the clipboard names it by");
      assert.equal(JSON.parse(cellsPayload("<td>1</td>", document)).report, docId, "and a table's cells");
      assert.ok(sameDocument(document, docId, `/~${id}`), "a copy named so: this document");
      assert.ok(!sameDocument(document, NATIVE, `/~${id}`), "its Native ID names no document of the page's (a copy of the file elsewhere keeps it)");
      // Two documents of the folder told apart by their files, whatever their heads say (5a-K's note: by the Native ID, two
      // copies of one file, or two documents with none, were one): a copy of the file beside it (the same Native ID) and two
      // with no Native ID, each page its own file id.
      const otherFile = "b".repeat(26);
      const twin = new JSDOM(`<main class="doc-page" data-doc-id="${NATIVE}" data-doc-file="${otherFile}"></main>`).window.document;
      assert.ok(!sameDocument(twin, reportOf(document), `/~${id}`) && sameDocument(twin, otherFile, `/~${id}`), "a copy of the file (its Native ID the same): another document");
      const bare = (file) => new JSDOM(`<main class="doc-page" data-doc-file="${file}"></main>`).window.document;
      assert.deepEqual([reportOf(bare(docId)), reportOf(bare(otherFile))], [docId, otherFile], "with no Native ID: each its file id");
      assert.ok(!sameDocument(bare(otherFile), reportOf(bare(docId)), `/~${id}`), "two with no Native ID: two documents");
      // A Markdown page, a workspace's document: main's data-doc-id, as before.
      const markdown = new JSDOM(`<main class="doc-page" data-doc-id="${mdId}"><p>一段</p></main>`).window.document;
      assert.equal(reportOf(markdown), mdId, "a Markdown page: its data-doc-id (its file id)");
      assert.equal(reportOf(new JSDOM(`<main class="doc-page" data-doc-id="alpha"></main>`).window.document), "alpha", "a workspace's document: its slug");
      assert.equal(reportOf(new JSDOM("<main></main>").window.document), null, "a page of none: null");
      // What a copy says to other programs (5a-K ②: clipboard/own/export.mjs served, the whole address another program reads a
      // picture or a file of the folder at, a picture in Word): the document by its file id under the folder's base, never its
      // Native ID, and the folder serves the picture there.
      const { formats } = await import("../../src/editor/page/clipboard/own/index.mjs");
      const imageAt = `${origin}/~${id}/__gallery/edit/asset/${docId}/assets/image-aaaaaaaaaaaa.png`;
      const copiedImage = formats([{ type: "image", src: "assets/image-aaaaaaaaaaaa.png", alt: "图", caption: "" }]);
      assert.ok(copiedImage.html.includes(`src="${imageAt}"`) && copiedImage.text.includes(`(${imageAt})`), `a picture copied: ${JSON.stringify(copiedImage)}`);
      const copiedFile = formats([{ type: "file", href: "assets/image-aaaaaaaaaaaa.png", name: "图.png", caption: "" }]);
      assert.ok(copiedFile.html.includes(`href="${origin}/~${id}/__gallery/edit/file/${docId}/assets/image-aaaaaaaaaaaa.png"`), `a file copied: ${JSON.stringify(copiedFile)}`);
      assert.ok(![copiedImage, copiedFile].some(({ html, text }) => html.includes(NATIVE) || text.includes(NATIVE)), "never the Native ID");
      const servedImage = await saved.fetch(new URL(imageAt.replace(`/~${id}`, ""), origin));
      assert.ok(servedImage.ok && Buffer.from(await servedImage.arrayBuffer()).equals(PNG), `the folder serves the picture at that address (${servedImage.status})`);
      // Its picture carried into another document as a paste does: read where the folder serves it, by the id the clipboard
      // named (the real runtime's media route), then uploaded there.
      // (Its answer's bytes in a Blob of the page's window, which the page's FileReader reads, as the browser's would.)
      globalThis.FileReader = dom.window.FileReader;
      const asked = [];
      globalThis.fetch = async (address, init) => {
        asked.push(String(address));
        const response = await saved.fetch(new URL(String(address).replace(`/~${id}`, ""), origin), init);
        const bytes = response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
        return { ok: response.ok, status: response.status, blob: async () => new dom.window.Blob([bytes], { type: response.headers.get("content-type") ?? "" }) };
      };
      const uploaded = [];
      const upload = async (kind, body) => { uploaded.push([kind, body.name, Buffer.from(body.data, "base64").equals(PNG)]); return { path: `assets/copied-${uploaded.length}.png` }; };
      const said = [];
      const say = (text, kind) => said.push([text, kind]);
      const found = await carryFiles([{ path: "assets/image-aaaaaaaaaaaa.png", kind: "image" }], { from: reportOf(document), project: `/~${id}`, upload, say });
      assert.deepEqual([...(found ?? [])], [["assets/image-aaaaaaaaaaaa.png", "assets/copied-1.png"]], `copied: ${JSON.stringify(said)}`);
      assert.deepEqual(uploaded, [["image", "image-aaaaaaaaaaaa.png", true]], "its bytes uploaded as an image");
      assert.deepEqual(asked, [`/~${id}/__gallery/edit/file/${docId}/assets/image-aaaaaaaaaaaa.png`], "read at the folder's media route by the file id");
      // By its Native ID (what the clipboard named before 5a-J) the folder serves nothing: the paste stopped, said.
      said.length = 0;
      assert.equal(await carryFiles([{ path: "assets/image-aaaaaaaaaaaa.png", kind: "image" }], { from: NATIVE, project: `/~${id}`, upload, say }), null, "by the Native ID: nothing found");
      assert.ok(said.some(([text]) => text.includes("image-aaaaaaaaaaaa.png")), JSON.stringify(said));

      // A table's cells with a picture pasted back into the same document (page/table/pictures.mjs resolve, `from` the cells'
      // report): its own file, named as it is, nothing downloaded or uploaded again; the same cells in another document of the
      // folder: read where the folder serves the first one's files (by its file id), uploaded here.
      globalThis.window = dom.window;
      globalThis.MutationObserver = dom.window.MutationObserver;
      globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
      // (The page modules this reaches look for a browser's window at their start: the page's, as the editor's are.)
      for (const name of PAGE_GLOBALS) globalThis[name] = typeof dom.window[name] === "function" && !/^[A-Z]/.test(name) ? dom.window[name].bind(dom.window) : dom.window[name];
      globalThis.requestAnimationFrame ??= (step) => setTimeout(step, 0);
      const { createCellPictures } = await import("../../src/editor/page/table/pictures.mjs");
      const cellUploads = [];
      const cells = createCellPictures({ active: () => true, recordStep() {}, say() {}, upload: async (kind, body) => { cellUploads.push([kind, body.name]); return { path: "assets/image-bbbbbbbbbbbb.png" }; } });
      const picture = "assets/image-aaaaaaaaaaaa.png";
      const fromCells = JSON.parse(cellsPayload(`<td><img src="${picture}"></td>`, document)).report;
      asked.length = 0;
      const same = await cells.resolve([`<img src="${picture}">`], fromCells, { same: true, project: `/~${id}` });
      assert.deepEqual([same.get(picture), cellUploads, asked], [{ path: picture }, [], []], "the same document's cells: its own picture, nothing copied");
      const other = new JSDOM(`<main class="doc-page" data-doc-id="${"d".repeat(8)}-1b2a-4c3d-8e4f-5a6b7c8d9e0f" data-doc-file="${"b".repeat(26)}"></main>`, { url: `${origin}/~${id}/generated/${"b".repeat(26)}.html` });
      globalThis.document = other.window.document;
      const across = await cells.resolve([`<img src="${picture}">`], fromCells, { same: false, project: `/~${id}` });
      globalThis.document = dom.window.document;
      assert.deepEqual([across.get(picture), cellUploads], [{ path: "assets/image-bbbbbbbbbbbb.png" }, [["image", "image-aaaaaaaaaaaa.png"]]], `another document's: copied (${JSON.stringify(asked)})`);
      assert.deepEqual(asked, [`/~${id}/__gallery/edit/asset/${docId}/${picture}`], "read where the folder serves the first one's files, by its file id");
      // The cell's picture as the page shows it (its address under the folder's base, by its stamp), pasted back into the same
      // document by another program's way (no own data of the clipboard's): its own file, nothing downloaded (5a-J), by
      // either shape of the address; one under another folder's base is no file of this page's.
      asked.length = 0;
      cellUploads.length = 0;
      const shownAt = [`${origin}/~${id}/__gallery/edit/asset/${docId}/${picture}?v=0123456789ab`, `${origin}/~${id}/__gallery/edit/asset/${docId}?src=${encodeURIComponent(picture)}&v=0123456789ab`];
      const back = await cells.resolve(shownAt.map((src) => `<img src="${src}">`), null, {});
      assert.deepEqual([shownAt.map((src) => back.get(src)), cellUploads, asked], [[{ path: picture }, { path: picture }], [], []], "pasted back: its own file, nothing copied");
      const elsewhere = `${origin}/~fp-${"h".repeat(26)}/__gallery/edit/asset/${docId}/${picture}?v=0123456789ab`;
      const foreign = await cells.resolve([`<img src="${elsewhere}">`], null, {});
      assert.notDeepEqual(foreign.get(elsewhere), { path: picture }, "another folder's address: not this page's file");
      // The clipboard's HTML parsed (clipboard/import/html.mjs): no <base> where its own address is the page's (a page's policy
      // says base-uri 'none', and a <base> in a parsed document is refused there too: 5a-J), one where links resolve elsewhere.
      const { parseClipboardHTML } = await import("../../src/editor/page/clipboard/import/html.mjs");
      const parsed = parseClipboardHTML('<p><a href="other.html">链接</a></p>');
      assert.deepEqual([parsed.ownerDocument.querySelector("base"), parsed.querySelector("a").href], [null, `${origin}/~${id}/generated/other.html`], "the page's own address: no <base>, links resolved by it");
      const based = parseClipboardHTML('<p><a href="other.html">链接</a></p>', { base: "https://example.com/dir/page.html" });
      assert.deepEqual([based.ownerDocument.querySelector("base")?.getAttribute("href"), based.querySelector("a").href], ["https://example.com/dir/page.html", "https://example.com/dir/other.html"], "another base: a <base>, as before");

      // 下载为图片's reading state (page/block-picture.mjs): the kit's keys of this document (render/kit/state.js: data-doc-file
      // first), never another's of the same Native ID.
      const { workspaceStoragePrefix } = await import("../../src/shared/workspace-address.mjs");
      const { createBlockPicture } = await import("../../src/editor/page/block-picture.mjs");
      globalThis.localStorage = dom.window.localStorage;
      globalThis.innerHeight = 900;
      globalThis.matchMedia = () => ({ matches: false });
      localStorage.setItem(`${workspaceStoragePrefix()}gallery:${docId}:tab`, "b");
      localStorage.setItem(`${workspaceStoragePrefix()}gallery:${NATIVE}:tab`, "c");
      let sent = null;
      globalThis.fetch = async (address, init) => { sent = JSON.parse(init.body); return { ok: false, status: 409, json: async () => ({ ok: false, reason: "changed" }) }; };
      const block = document.createElement("figure");
      block.setAttribute("data-ge-unit", "1");
      document.querySelector("main").append(block);
      await createBlockPicture({ map: { slug: docId, version: "v1", token: TOKEN }, units: new Map(), flush: async () => "saved", say() {} })(block, { kindOf: () => "image", nameOf: () => "" });
      assert.deepEqual(sent?.state, [[`${workspaceStoragePrefix()}gallery:${docId}:tab`, "b"]], `its own reading state alone: ${JSON.stringify(sent?.state)}`);
    } finally {
      // Node's own given back; what it has not, taken away again.
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete globalThis[name];
        else globalThis[name] = value;
      }
    }
  }
} finally {
  server.close();
  web.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
console.log("folder-edit-routes: unfurl, frameable, isolated-key, menu, emoji-library, notes told, transfer/picture, asset news, 批注 checked after a write, the clipboard's file id and base ok");

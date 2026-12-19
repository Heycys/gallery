import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hashOf } from "../../src/editor/source/html.mjs";
import { NOTES_POLL, NOTES_ROUTES, NOTES_SETTLE, createFolderNotes, galleryNotesKind, markdownNotesKind, notesAnswered, webNotesKind } from "../../src/server/folder-notes.mjs";

// The folder's 批注 routes by the kind of the document's format (src/server/folder-notes.mjs; docs/folders.md "Notes on a plain
// page", its *The route*): what runs before a kind is asked and in which order (a GET's token before its file is read; a POST's
// body checked before its format is read; the settle route's check of 4096 bytes and no read of the format), a format with no
// kind answered as before (a GET 404 `folder`, a POST 404 `missing`, a command's ask 404 `folder`), what each kind answers
// (a Gallery document's engine answering its GET itself, its POST of a slug alone refused 400 `body`; a plain page's store
// asked every field of a POST, a command's { slug } alone listing them), a write's check by the kind that keeps one, the pages
// told after each request but a refused one, and the notes' files looked at while a page listens. Each kind is a row of the
// table: one more (a kind a later stage adds) is answered by the same flow. The routes as the runtime serves them, with a real
// Gallery document and plain page: tests/unit/folder-edit-routes.mjs, web-notes.mjs, server-guards.mjs, cli-server.mjs.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-notes-")));
const TOKEN = "t".repeat(64);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(test, what, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return;
    await wait(25);
  }
  assert.fail(`not in ${ms} ms: ${what}`);
}

// A response as sendJson writes one, and a page's event stream.
const answerOf = () => {
  const headers = {};
  const response = { statusCode: 0, body: null, ends: 0, setHeader: (name, value) => { headers[name.toLowerCase()] = value; }, end(text) { this.ends++; this.body = text === undefined ? null : JSON.parse(text); } };
  response.headers = headers;
  return response;
};
const streamOf = (slug) => {
  const said = [];
  return { slug, said, response: { destroyed: false, write: (line) => said.push(line.trim()) } };
};
const request = (method, { token = TOKEN, url = "/" } = {}) => ({ method, url, headers: token === null ? {} : { "x-gallery-token": token } });

// The world each test sees: formats by document id, every call of detect, check, a kind's, logged in order.
function world({ formats = {}, kinds: given = null, watch = false } = {}) {
  const log = [];
  const files = new Map(); // doc id -> its 批注 file
  const listeners = new Set();
  let closed = false;
  const warned = [];
  const kind = (name, own = {}) => ({
    read: async (req, response, url) => { log.push(`${name}.read ${url.searchParams.get("slug")}`); return own.read ? own.read(req, response, url) : [200, { ok: true, kind: name }]; },
    change: async (body) => { log.push(`${name}.change ${JSON.stringify(body)}`); return [200, { ok: true, changed: name }]; },
    asked: async (body) => { log.push(`${name}.asked ${JSON.stringify(body)}`); return [200, { ok: true, asked: name }]; },
    ...own.extra,
  });
  const kinds = given ? given({ kind, log }) : { "gallery-html": kind("gallery", { extra: { settle: async (docId) => { log.push(`gallery.settle ${docId}`); return docId === "lost" ? { lost: 1, ambiguous: 0 } : null; }, check: async (docId) => { log.push(`gallery.check ${docId}`); } } }), "web-html": kind("web") };
  const notes = createFolderNotes({
    kinds,
    formatOf: (docId) => formats[docId],
    detect: async (docId) => { log.push(`detect ${docId}`); },
    check: async (req, limit) => {
      log.push(`check ${limit ?? "default"}`);
      return req.refuse ? { error: [403, { ok: false, reason: req.refuse }] } : { body: req.body };
    },
    token: () => TOKEN,
    states: { for: (docId) => { if (docId === "bad") throw new Error("no state"); if (!files.has(docId)) files.set(docId, path.join(temporary, `${docId}-annotations.json`)); return { annotations: files.get(docId) }; } },
    listeners,
    watch,
    closed: () => closed,
    logger: { warn: (text) => warned.push(text) },
    root: "/folder",
  });
  return { notes, log, files, listeners, warned, close: () => { closed = true; } };
}
const route = async (notes, pathname, req) => {
  const response = answerOf();
  const url = new URL(req.url, "http://127.0.0.1");
  await notes.route(pathname, req, response, url);
  return response;
};

assert.deepEqual([...NOTES_ROUTES], ["/__gallery/edit/annotations", "/__gallery/edit/settle"]);
assert.equal(NOTES_SETTLE, 120);
assert.equal(NOTES_POLL, 500);

// ---------- a GET: the token, then the format read from its file, then its kind ----------
{
  const { notes, log, listeners } = world({ formats: { g1: "gallery-html", w1: "web-html", m1: "markdown" } });
  const page = streamOf("g1");
  listeners.add(page);
  const refused = await route(notes, "/__gallery/edit/annotations", request("GET", { token: null, url: "/?slug=g1" }));
  assert.deepEqual([refused.statusCode, refused.body], [403, { ok: false, reason: "token" }]);
  const wrong = await route(notes, "/__gallery/edit/annotations", request("GET", { token: "x", url: "/?slug=g1" }));
  assert.equal(wrong.statusCode, 403);
  assert.deepEqual(log, [], "refused before its file was read (detect), its kind asked or anything told");
  await wait(NOTES_SETTLE + 80);
  assert.deepEqual(page.said, [], "nothing told for a refused GET");

  const none = await route(notes, "/__gallery/edit/annotations", request("GET", { url: "/?slug=m1" }));
  assert.deepEqual([none.statusCode, none.body], [404, { ok: false, reason: "folder" }], "a format with no kind: 404 folder, as before");
  assert.deepEqual(log.splice(0), ["detect m1"], "its format read from its file first");
  const nameless = await route(notes, "/__gallery/edit/annotations", request("GET", { url: "/" }));
  assert.equal(nameless.statusCode, 404);
  assert.deepEqual(log.splice(0), ["detect "], "a GET with no slug: detect of \"\"");

  const web = await route(notes, "/__gallery/edit/annotations", request("GET", { url: "/?slug=w1&as=notes" }));
  assert.deepEqual([web.statusCode, web.body, web.ends], [200, { ok: true, kind: "web" }, 1]);
  assert.deepEqual(log.splice(0), ["detect w1", "web.read w1"]);
  const gallery = await route(notes, "/__gallery/edit/annotations", request("GET", { url: "/?slug=g1" }));
  assert.deepEqual([gallery.statusCode, gallery.body], [200, { ok: true, kind: "gallery" }]);
  assert.deepEqual(log.splice(0), ["detect g1", "gallery.read g1"]);
  // Told once, NOTES_SETTLE ms after the last of the burst: the file's version, "" with no file.
  await until(() => page.said.length > 0, "the page told");
  assert.deepEqual(page.said, ["data: notes"]);
}

// A kind that answered its GET itself (a Gallery document's engine, its own sendJson): never a second answer.
{
  const { notes } = world({
    formats: { g1: "gallery-html" },
    kinds: ({ kind }) => ({ "gallery-html": kind("gallery", { read: (req, response) => { response.statusCode = 200; response.end(JSON.stringify({ ok: true, own: true })); return null; } }) }),
  });
  const own = await route(notes, "/__gallery/edit/annotations", request("GET", { url: "/?slug=g1" }));
  assert.deepEqual([own.statusCode, own.body, own.ends], [200, { ok: true, own: true }, 1], "answered once, by the kind");
}

// ---------- a POST: its body checked (the edit service's check), then the format of a string slug, then its kind ----------
{
  const { notes, log, listeners } = world({ formats: { g1: "gallery-html", w1: "web-html" } });
  const page = streamOf("w1");
  listeners.add(page);
  const refused = await route(notes, "/__gallery/edit/annotations", { ...request("POST"), refuse: "origin" });
  assert.deepEqual([refused.statusCode, refused.body], [403, { ok: false, reason: "origin" }]);
  assert.deepEqual(log.splice(0), ["check default"], "refused by the check: no format read, no kind asked");
  await wait(NOTES_SETTLE + 80);
  assert.deepEqual(page.said, [], "nothing told for a refused POST");

  const web = await route(notes, "/__gallery/edit/annotations", { ...request("POST"), body: { slug: "w1", done: ["a"] } });
  assert.deepEqual([web.statusCode, web.body], [200, { ok: true, changed: "web" }]);
  assert.deepEqual(log.splice(0), ["check default", "detect w1", `web.change {"slug":"w1","done":["a"]}`]);
  const missing = await route(notes, "/__gallery/edit/annotations", { ...request("POST"), body: { slug: "nope", done: ["a"] } });
  assert.deepEqual([missing.statusCode, missing.body], [404, { ok: false, reason: "missing" }], "a format with no kind: 404 missing, as before");
  assert.deepEqual(log.splice(0), ["check default", "detect nope"]);
  // A slug that is not a string: its format not read (as before), the body asked as it is.
  const odd = await route(notes, "/__gallery/edit/annotations", { ...request("POST"), body: { slug: 7 } });
  assert.equal(odd.statusCode, 404);
  assert.deepEqual(log.splice(0), ["check default"]);
  // A body that is not an object: read as {} (no slug: 404 missing).
  const bare = await route(notes, "/__gallery/edit/annotations", { ...request("POST"), body: "words" });
  assert.deepEqual([bare.statusCode, bare.body.reason], [404, "missing"]);
  assert.deepEqual(log.splice(0), ["check default"]);
  await until(() => page.said.length > 0, "the page told after the POSTs answered");
  // Another method (the runtime's method check refuses it first): 405 here too, nothing asked.
  const head = await route(notes, "/__gallery/edit/annotations", request("HEAD"));
  assert.equal(head.statusCode, 405);
  assert.deepEqual(log.splice(0), []);
}

// ---------- the settle route: checked with 4096 bytes at most, no format read, a kind with a settle alone ----------
{
  const { notes, log, listeners } = world({ formats: { g1: "gallery-html", lost: "gallery-html", w1: "web-html" } });
  const page = streamOf("lost");
  listeners.add(page);
  const refused = await route(notes, "/__gallery/edit/settle", { ...request("POST"), refuse: "token" });
  assert.deepEqual([refused.statusCode, refused.body.reason], [403, "token"]);
  assert.deepEqual(log.splice(0), ["check 4096"]);
  const settled = await route(notes, "/__gallery/edit/settle", { ...request("POST"), body: { slug: "g1" } });
  assert.deepEqual([settled.statusCode, settled.body], [200, { ok: true }]);
  assert.deepEqual(log.splice(0), ["check 4096", "gallery.settle g1"], "its format not read (as before): the record's");
  const said = await route(notes, "/__gallery/edit/settle", { ...request("POST"), body: { slug: "lost" } });
  assert.deepEqual(said.body, { ok: true, notes: { lost: 1, ambiguous: 0 } }, "those the check could not place in the answer");
  log.splice(0);
  for (const slug of ["w1", "nope", undefined]) {
    const none = await route(notes, "/__gallery/edit/settle", { ...request("POST"), body: slug === undefined ? null : { slug } });
    assert.deepEqual([none.statusCode, none.body], [404, { ok: false, reason: "folder" }], `${slug}: a kind with no settle, or none: 404 folder`);
  }
  assert.deepEqual(log.splice(0), ["check 4096", "check 4096", "check 4096"]);
  await until(() => page.said.length > 0, "the page told after a settle");
  const other = await route(notes, "/__gallery/edit/other", request("POST"));
  assert.deepEqual([other.statusCode, other.body.reason], [404, "unknown"]);
}

// A Gallery document's kind before its engine is (the folder not opened yet): no settle, 404 folder.
{
  let engine = null;
  const { notes } = world({ formats: { g1: "gallery-html" }, kinds: () => ({ "gallery-html": galleryNotesKind(() => engine) }) });
  const early = await route(notes, "/__gallery/edit/settle", { ...request("POST"), body: { slug: "g1" } });
  assert.deepEqual([early.statusCode, early.body.reason], [404, "folder"]);
  engine = { settleNotes: async (docId) => ({ lost: 0, ambiguous: docId.length }) };
  const later = await route(notes, "/__gallery/edit/settle", { ...request("POST"), body: { slug: "g1" } });
  assert.deepEqual(later.body, { ok: true, notes: { lost: 0, ambiguous: 2 } });
}

// ---------- a command's ask with no server: the format of a string slug read, its kind's asked, the pages told ----------
{
  const { notes, log, listeners } = world({ formats: { g1: "gallery-html", w1: "web-html" } });
  const page = streamOf("g1");
  listeners.add(page);
  assert.deepEqual(await notes.asked({ slug: "nope", done: ["a"] }), [404, { ok: false, reason: "folder" }]);
  assert.deepEqual(log.splice(0), ["detect nope"]);
  assert.deepEqual(await notes.asked({}), [404, { ok: false, reason: "folder" }], "no slug: none");
  assert.deepEqual(log.splice(0), []);
  await wait(NOTES_SETTLE + 80);
  assert.deepEqual(page.said, [], "a document of no kind: nothing told");
  assert.deepEqual(await notes.asked({ slug: "g1" }), [200, { ok: true, asked: "gallery" }]);
  assert.deepEqual(log.splice(0), ["detect g1", `gallery.asked {"slug":"g1"}`]);
  await until(() => page.said.length > 0, "its pages told");
}

// ---------- a write's check: by the kind that keeps one, its pages told once done; a failure said in the log ----------
{
  let fail = false;
  const { notes, log, listeners, warned } = world({
    formats: { g1: "gallery-html", w1: "web-html" },
    kinds: ({ kind, log: calls }) => ({
      "gallery-html": kind("gallery", { extra: { check: async (docId) => { calls.push(`gallery.check ${docId}`); await wait(30); if (fail) throw new Error("disk"); } } }),
      "web-html": kind("web"),
    }),
  });
  const page = streamOf("g1");
  listeners.add(page);
  notes.afterWrite("w1");
  notes.afterWrite("nope");
  assert.deepEqual(log.splice(0), [], "a plain page's notes are read against the file as they are listed: no check after a write");
  notes.afterWrite("g1");
  assert.deepEqual(log.splice(0), ["gallery.check g1"]);
  await until(() => page.said.length > 0, "told once its check was done");
  fail = true;
  notes.afterWrite("g1");
  await until(() => warned.length > 0, "a check that failed said");
  assert.match(warned[0], /\[gallery\] \/folder: g1: annotations not checked: disk/);
}

// ---------- told: the version of each open document's file of a kind, once a burst, only where it changed ----------
{
  const { notes, listeners, files } = world({ formats: { g1: "gallery-html", w1: "web-html", m1: "markdown", bad: "gallery-html" } });
  const gallery = streamOf("g1");
  const web = streamOf("w1");
  const markdown = streamOf("m1");
  const broken = streamOf("bad");
  const gone = streamOf("g1");
  gone.response.destroyed = true;
  for (const each of [gallery, web, markdown, broken, gone]) listeners.add(each);
  notes.tell();
  notes.tell();
  await until(() => gallery.said.length && web.said.length, "both told");
  await wait(NOTES_SETTLE + 80);
  assert.deepEqual([gallery.said, web.said, markdown.said, broken.said, gone.said], [["data: notes"], ["data: notes"], [], [], []], "a burst told once; a format of no kind, a state that cannot be read, a closed stream: nothing");
  const text = JSON.stringify({ version: 1, items: [] });
  await fs.writeFile(files.get("g1"), text);
  notes.tell();
  await until(() => gallery.said.length === 2, "told the file's new version");
  assert.deepEqual(gallery.said[1], `data: notes ${hashOf(text)}`);
  assert.equal(web.said.length, 1, "another document's, unchanged: not told again");
  notes.tell();
  await wait(NOTES_SETTLE + 80);
  assert.equal(gallery.said.length, 2, "the same version: not told again");
  notes.close();
}

// ---------- looked at while a page listens (watch: a stat every NOTES_POLL ms), let go as it goes and once closed ----------
{
  const { notes, listeners, files, close } = world({ formats: { g1: "gallery-html", m1: "markdown" }, watch: true });
  const page = streamOf("g1");
  listeners.add(page);
  listeners.add(streamOf("m1"));
  notes.watch();
  assert.deepEqual([...files.keys()], ["g1"], "the file of a document of a kind alone looked at");
  await fs.writeFile(files.get("g1"), "{\"items\":[1]}");
  await until(() => page.said.some((line) => line === `data: notes ${hashOf("{\"items\":[1]}")}`), "a write by anything else told", 4000);
  // Its last page gone: let go (a write then is not told).
  listeners.delete(page);
  notes.watch();
  const before = page.said.length;
  await fs.writeFile(files.get("g1"), "{\"items\":[2]}");
  await wait(NOTES_POLL * 2 + NOTES_SETTLE);
  assert.equal(page.said.length, before, "no page listens: not looked at");
  // Closed: none looked at, whoever listens.
  listeners.add(page);
  close();
  notes.watch();
  await fs.writeFile(files.get("g1"), "{\"items\":[3]}");
  await wait(NOTES_POLL * 2 + NOTES_SETTLE);
  assert.equal(page.said.length, before, "closed: none looked at");
  notes.close();
}

// ---------- the two kinds the runtime wires ----------
// A Gallery document's: its engine's queue and answers.
{
  const calls = [];
  const engine = {
    annotations: async (req, response) => { calls.push("annotations"); response.statusCode = 200; response.end("{\"ok\":true}"); },
    annotationsAction: (body) => { calls.push(`action ${JSON.stringify(body)}`); return body.fail ? Promise.reject(new Error("disk full")) : Promise.resolve([200, { ok: true }]); },
    settleNotes: async () => null,
    checkAnnotations: async (docId) => calls.push(`check ${docId}`),
  };
  const kind = galleryNotesKind(() => engine);
  const response = answerOf();
  assert.equal(await kind.read(request("GET"), response, new URL("http://127.0.0.1/?slug=g1")), null, "answered by its engine");
  assert.deepEqual([response.statusCode, response.ends], [200, 1]);
  assert.deepEqual(await kind.change({ slug: "g1" }), [400, { ok: false, reason: "body" }], "a POST of a slug alone refused");
  assert.deepEqual(await kind.change({ slug: "g1", done: ["a"] }), [200, { ok: true }]);
  assert.deepEqual(await kind.asked({ slug: "g1" }), [200, { ok: true }], "a command's slug alone: its engine lists them");
  assert.deepEqual(await kind.asked({ slug: "g1", fail: true }), [500, { ok: false, reason: "write", message: "disk full" }], "a write that failed: 500 write");
  await kind.check("g1");
  assert.deepEqual(calls, ["annotations", `action {"slug":"g1","done":["a"]}`, `action {"slug":"g1"}`, `action {"slug":"g1","fail":true}`, "check g1"]);
  assert.equal(typeof kind.settle, "function");
  assert.equal(kind.why, undefined, "a Gallery document's: no reason none is made");
  // A Markdown file's (md-notes-server): its engine's the same way, and `why` its engine's notesWhy (none before it is ready).
  const markdown = markdownNotesKind(() => ({ ...engine, notesWhy: async (docId) => (docId === "m2" ? { reason: "large" } : null) }));
  assert.deepEqual(await markdown.change({ slug: "m1", done: ["b"] }), [200, { ok: true }]);
  assert.equal(typeof markdown.settle, "function", "its engine's settle (a getter, never spread)");
  assert.deepEqual([await markdown.why("m2"), await markdown.why("m1")], [{ reason: "large" }, null]);
  assert.equal(await markdownNotesKind(() => null).why("m2"), null, "no engine yet: none");
  const { notes: folder } = world({ formats: { m2: "markdown", g2: "gallery-html" }, kinds: () => ({ markdown, "gallery-html": kind }) });
  assert.deepEqual([await folder.why("m2"), await folder.why("g2"), await folder.why("x")], [{ reason: "large" }, null, null], "the folder's why: its kind's");
  folder.close();
}
// A plain page's: its store (made at its first ask), the token again on a GET, every field of a POST its question.
{
  const calls = [];
  let made = 0;
  const store = { copy: (docId, id) => [200, { as: "copy", docId, id }], notes: (docId) => [200, { as: "notes", docId }], review: (docId, id) => [200, { as: "review", docId, id }], list: (docId) => [200, { as: "list", docId }], change: (body) => { calls.push(body); return body.fail ? Promise.reject(new Error("refused")) : [200, { ok: true }]; } };
  const kind = webNotesKind(() => { made++; return store; }, () => TOKEN);
  assert.equal(made, 0, "its store made at its first ask, not before");
  const asked = (query, token = TOKEN) => kind.read(request("GET", { token }), answerOf(), new URL(`http://127.0.0.1/${query}`));
  assert.deepEqual(await asked("?slug=w1", "x"), [403, { ok: false, reason: "token" }], "its own check of the token");
  assert.deepEqual(await asked("?slug=w1&as=copy&id=a"), [200, { as: "copy", docId: "w1", id: "a" }]);
  assert.deepEqual(await asked("?slug=w1&as=notes"), [200, { as: "notes", docId: "w1" }]);
  assert.deepEqual(await asked("?slug=w1&as=review&id=b"), [200, { as: "review", docId: "w1", id: "b" }]);
  assert.deepEqual(await asked("?slug=w1"), [200, { as: "list", docId: "w1" }]);
  assert.deepEqual(await asked(""), [200, { as: "list", docId: "" }]);
  assert.deepEqual(await kind.change({ slug: "w1" }), [200, { ok: true }], "a POST of a slug alone: its store's question too");
  assert.deepEqual(await kind.asked({ slug: "w1" }), [200, { as: "notes", docId: "w1" }], "a command's slug alone lists them");
  assert.deepEqual(await kind.asked({ slug: "w1", fail: true }), [500, { ok: false, reason: "write", message: "refused" }]);
  assert.deepEqual(calls, [{ slug: "w1" }, { slug: "w1", fail: true }]);
  assert.equal(kind.settle, undefined, "no settle: its notes read against the file as they are listed");
  assert.equal(kind.check, undefined);
}
assert.deepEqual(await notesAnswered(Promise.reject("plain")), [500, { ok: false, reason: "write", message: "plain" }]);

// ---------- another kind is a row more: the same flow answers it ----------
{
  const { notes, log } = world({
    formats: { m1: "markdown" },
    kinds: ({ kind }) => ({ markdown: kind("markdown", { extra: { settle: async () => null, check: async () => {} } }) }),
  });
  const read = await route(notes, "/__gallery/edit/annotations", request("GET", { url: "/?slug=m1" }));
  assert.deepEqual(read.body, { ok: true, kind: "markdown" });
  const changed = await route(notes, "/__gallery/edit/annotations", { ...request("POST"), body: { slug: "m1", put: {} } });
  assert.deepEqual(changed.body, { ok: true, changed: "markdown" });
  const settled = await route(notes, "/__gallery/edit/settle", { ...request("POST"), body: { slug: "m1" } });
  assert.deepEqual(settled.body, { ok: true });
  assert.deepEqual(await notes.asked({ slug: "m1" }), [200, { ok: true, asked: "markdown" }]);
  assert.deepEqual(log.filter((line) => line.startsWith("markdown.")), ["markdown.read m1", `markdown.change {"slug":"m1","put":{}}`, `markdown.asked {"slug":"m1"}`]);
  assert.equal(notes.kindOf("m1") !== null && notes.kindOf("x") === null, true);
  notes.close();
}

console.log("folder-notes: a GET's token before its format is read, a POST's check before it, the settle route's 4096 bytes and no read, a format with no kind 404 folder or missing, each kind's answers (a Gallery document's engine, a plain page's store), a write's check by its kind, the pages told once a burst, the notes' files looked at while a page listens, another kind a row more");

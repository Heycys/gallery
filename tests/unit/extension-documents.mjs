import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

// An extension's reads of the documents (0.5.2; skills/gallery/references/extensions.md "Documents, notes and the selection",
// docs/workbench.md "Extensions: documents, notes and the selection"):
//   1. shared/document-ref.mjs parseDocumentRef: every form a reference is written in (a folder's document, a file opened by
//      itself, a file id, a workbench address and its links, the route object, an old workspace's) and what is refused (too long,
//      a path, another host, an id of another shape); refText says each back.
//   2. migrations/refs.mjs legacyDocument: a done migration's record alone says what an old workspace's document became, by its
//      slug or link, its source's other ids too; none, two, a planned record's: nothing.
//   3. GET /__gallery/documents/resolve, list, notes on a real server: the token (none, another: 403), the Host (403), GET alone;
//      no absolute path in any answer; resolve of a folder's document (two of the same name in two folders of it told apart), a
//      file opened by itself, a merged id (to the one it was merged into), a document moved to another folder (the same file id,
//      the ref's folder follows), one deleted, an old workspace's (one record: migration; two, none, a gone file: rebind); list paged
//      (each page by path, the cursor, at most 200), its coverage; notes as `gallery notes --json --all` lists them.
//   4. list's coverage of a folder not read whole ("partial") or not read yet ("running"): complete false (a stub runtime).

const temporary = removedAtExit(await fsp.mkdtemp(path.join(os.tmpdir(), "gallery-ext-documents-")));
const data = process.env.GALLERY_DATA_DIR;
process.env.GALLERY_NO_BROWSER = "1";
process.env.GALLERY_NO_SYSTEM_OPEN = "1";
process.env.GALLERY_NO_UPDATE_CHECK = "1";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = path.join(repo, "src", "cli", "bin.mjs");
const run = promisify(execFile);
const write = async (file, content) => {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content);
};
const quiet = { log() {}, warn() {}, info() {}, error: console.error };
const raw = (url, { method = "GET", headers = {}, body = null, host = null } = {}) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const request = http.request({ host: "127.0.0.1", port: target.port, path: target.pathname + target.search, method, headers: { Host: host ?? target.host, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      let body = text;
      try { body = JSON.parse(text); } catch {}
      resolve({ status: response.statusCode, body, text });
    });
  });
  request.on("error", reject);
  request.end(body ?? undefined);
});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const { parseDocumentRef, refText, documentRef } = await import("../../src/shared/document-ref.mjs");
const { legacyDocument } = await import("../../src/migrations/refs.mjs");
const { pageId } = await import("../../src/shared/page-links.mjs");

// ---------- 1. the reference read ----------
{
  const F = "abcdefghijklmnopqrstuvwxyz";
  const A = "a2345672345672345672345672";
  assert.deepEqual([F.length, A.length], [26, 26]);
  const file = (fileId, folder) => ({ kind: "file", fileId, folder });
  assert.deepEqual(parseDocumentRef(`~fp-${F}/${A}`), file(A, `fp-${F}`), "a folder's document");
  assert.deepEqual(parseDocumentRef(`~fp-${A}/${A}`), file(A, null), "a file opened by itself: its own id twice");
  assert.deepEqual(parseDocumentRef(A), file(A, null), "a file id alone");
  assert.deepEqual(parseDocumentRef(` #~fp-${F}/${A} `), file(A, `fp-${F}`), "the workbench's hash, spaces around");
  assert.deepEqual(parseDocumentRef(`~fp-${F}/${A}/k3xv9q2a`), file(A, `fp-${F}`), "a block after it");
  assert.deepEqual(parseDocumentRef(`~fp-${F}/${A}?view=source`), file(A, `fp-${F}`), "a view after it");
  assert.deepEqual(parseDocumentRef(`http://127.0.0.1:8080/#~fp-${F}/${A}`), file(A, `fp-${F}`), "a whole address of this computer");
  assert.deepEqual(parseDocumentRef(`http://localhost:4173/#~fp-${F}/${A}`), file(A, `fp-${F}`));
  assert.equal(parseDocumentRef(`http://example.com/#~fp-${F}/${A}`), null, "another host's: none");
  assert.equal(parseDocumentRef(`http://127.0.0.1:8080/`), null, "an address with no hash");
  assert.deepEqual(parseDocumentRef(`#~fp-${F}/%E5%91%A8%E6%8A%A5-k3xv9q2a`), { kind: "page", page: "k3xv9q2a", folder: `fp-${F}`, key: null }, "a link, encoded");
  assert.deepEqual(parseDocumentRef("周报-k3xv9q2a"), { kind: "page", page: "k3xv9q2a", folder: null, key: null }, "a compact link");
  assert.deepEqual(parseDocumentRef("k3xv9q2a"), { kind: "page", page: "k3xv9q2a", folder: null, key: null }, "a page id alone");
  assert.deepEqual(parseDocumentRef(`周报-${F.slice(0, 8)}k3xv9q2a`), { kind: "page", page: "k3xv9q2a", folder: null, key: F.slice(0, 8) }, "a compact link with its folder's first eight");
  assert.deepEqual(parseDocumentRef({ ws: `fp-${F}`, slug: A }), file(A, `fp-${F}`), "the route object as onRoute gives it");
  assert.deepEqual(parseDocumentRef({ ws: `fp-${A}`, slug: A, kind: "document" }), file(A, null));
  assert.deepEqual(parseDocumentRef({ fileId: A }), file(A, null));
  assert.deepEqual(parseDocumentRef({ ref: `~fp-${F}/${A}` }), file(A, `fp-${F}`), "an object with a ref (route.document, resolve's answer)");
  assert.deepEqual(parseDocumentRef({ ws: "ws-abc123", slug: "weekly" }), { kind: "legacy", ws: "ws-abc123", name: "weekly" }, "an old workspace's binding");
  assert.deepEqual(parseDocumentRef("~ws-abc123/weekly-2"), { kind: "legacy", ws: "ws-abc123", name: "weekly-2" });
  assert.deepEqual(parseDocumentRef("#~ws-abc123/周报-k3xv9q2a/blockaaa"), { kind: "legacy", ws: "ws-abc123", name: "周报-k3xv9q2a" }, "an old workspace's link");
  for (const bad of ["", " ", "x".repeat(2001), `~fp-${F}/${A}`.padEnd(2001, "/"), "../x", "D:\\work\\SampleRepo\\x.md", "/etc/passwd", "~fp-short/x", `~fp-${F}/../x`, `~fp-${F.toUpperCase()}/${A}`, `~fp-${F}/${A.toUpperCase()}`, `~xx-${F}/${A}`, "~ws-xyz/weekly", "~ws-abc123/Weekly", "~ws-abc123/../x", `~fp-${F}/`, "weekly", "a".repeat(27), 42, null, undefined, [A], { ws: "ws-abc123", slug: "../x" }, { ws: "ws-abc123", slug: "a/b" }, { fileId: "short" }, { ws: 1, slug: A }, `~fp-${F}/${A}\u0000`]) {
    assert.equal(parseDocumentRef(bad), null, `refused: ${JSON.stringify(bad)?.slice(0, 60)}`);
  }
  for (const value of [`~fp-${F}/${A}`, A, "周报-k3xv9q2a", `${F.slice(0, 8)}k3xv9q2a`, "~ws-abc123/weekly", `~fp-${F}/k3xv9q2a`]) {
    assert.deepEqual(parseDocumentRef(refText(parseDocumentRef(value))), parseDocumentRef(value), `refText says ${value} back`);
  }
  assert.equal(refText(null), null);
  assert.equal(documentRef(A, F), `~fp-${F}/${A}`);
  assert.equal(documentRef(A, null), `~fp-${A}/${A}`);
}

// ---------- 2. an old workspace's document by the migrations' records ----------
const migrationRecord = (id, status, sources, map) => ({ kind: "gallery-migration", id, status, created: `2026-12-0${id.at(-1) === "a" ? 1 : 2}T00:00:00.000Z`, sources, result: { map } });
const putMigrations = async (dataFolder, records) => {
  await fsp.mkdir(path.join(dataFolder, "migrations"), { recursive: true });
  for (const record of records) await fsp.writeFile(path.join(dataFolder, "migrations", `${record.id}.json`), JSON.stringify(record));
  await fsp.writeFile(path.join(dataFolder, "migrations", "m-20261209t000000z-dddd.json"), "not json"); // a record that does not read: passed over
};
{
  const scratch = path.join(temporary, "legacy-data");
  const [X, Y, Z] = ["x", "y", "z"].map((letter) => letter.repeat(26));
  await putMigrations(scratch, [
    migrationRecord("m-20261201t000000z-aaaa", "done", [{ workspaceId: "ws-aaaaaa", workspaceIds: ["ws-aaaaaa", "ws-bbbbbb"], root: "C:/old" }], [{ slug: "weekly", workspace: "ws-aaaaaa", fileId: X }, { slug: "twice", workspace: "ws-aaaaaa", fileId: Y }, { slug: "doc-k3xv9q2a", workspace: "ws-aaaaaa", fileId: Y }]),
    migrationRecord("m-20261202t000000z-bbbb", "done", [{ workspaceId: "ws-cccccc", root: "C:/other" }], [{ slug: "twice", workspace: "ws-aaaaaa", fileId: Z }, { slug: "weekly", workspace: "ws-cccccc", fileId: Z }]),
    migrationRecord("m-20261203t000000z-cccc", "planned", [{ workspaceId: "ws-aaaaaa" }], [{ slug: "planned", workspace: "ws-aaaaaa", fileId: X }]),
  ]);
  assert.deepEqual(await legacyDocument(scratch, "ws-aaaaaa", "weekly"), [X], "its slug in its workspace's record");
  assert.deepEqual(await legacyDocument(scratch, "ws-bbbbbb", "weekly"), [X], "the source's other id");
  assert.deepEqual(await legacyDocument(scratch, "ws-cccccc", "weekly"), [Z], "another workspace's slug alike: its own");
  assert.deepEqual((await legacyDocument(scratch, "ws-aaaaaa", "twice")).sort(), [Y, Z].sort(), "two records: both (the caller says rebind)");
  assert.deepEqual(await legacyDocument(scratch, "ws-aaaaaa", "planned"), [], "a record not done: none");
  assert.deepEqual(await legacyDocument(scratch, "ws-aaaaaa", "nothing"), [], "none");
  assert.deepEqual(await legacyDocument(scratch, "ws-dddddd", "weekly"), [], "another workspace: none");
  assert.deepEqual(await legacyDocument(scratch, "ws-aaaaaa", `周报-${pageId("weekly")}`), [X], "a link of 0.4's workbench, by its page id");
  assert.deepEqual(await legacyDocument(scratch, "ws-aaaaaa", "k3xv9q2a"), [Y], "a doc- slug's page id");
  assert.deepEqual(await legacyDocument(path.join(temporary, "no-data"), "ws-aaaaaa", "weekly"), [], "no migrations: none");
}

// ---------- 3. the routes on a real server ----------
const BODY = '<h2 data-block-id="headaaaa">页面结构</h2><p data-block-id="paraaaaa">读者可以在右上角切换成全宽。</p><p data-block-id="parbbbbb">第二段在这里写一些别的话。</p>';
const { galleryStarter } = await import("../../src/server/gallery-starter.mjs");
const { cleanItem } = await import("../../src/shared/annotations.mjs");
const { addFolder, folderId: folderIdOf } = await import("../../src/shared/folders.mjs");
const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
const { startProductionServer } = await import("../../src/server/production.mjs");
const site = path.join(temporary, "site");
const other = path.join(temporary, "other");
const looseDir = path.join(temporary, "loose");
const gdoc = path.join(site, "周报.html");
await write(gdoc, (await galleryStarter({ title: "周报", lang: "zh-CN", language: "zh" })).replace(/(<\/header>)[\s\S]*?(\s*<\/main>)/, `$1${BODY}$2`));
await write(path.join(site, "a", "周报.md"), "# 周报 A\n\n字。\n");
await write(path.join(site, "b", "周报.md"), "# 周报 B\n\n字。\n");
await write(path.join(site, "old.md"), "# 旧的\n");
await write(path.join(site, "new.md"), "# 新的\n");
for (let n = 0; n < 205; n++) await write(path.join(site, "many", `n${String(n).padStart(3, "0")}.md`), `# ${n}\n`);
await write(path.join(other, "readme.md"), "# 另一个\n");
await write(path.join(looseDir, "单独.md"), "# 单独\n\n字。\n");
await addFolder(site);
await addFolder(other);
const S = folderIdOf(site);
const O = folderIdOf(other);
assert.ok(S && O, "both registered");

const service = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
try {
  const origin = `http://127.0.0.1:${service.port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const get = (route, { token = info.token, host = null } = {}) => raw(`${origin}${route}`, { host, headers: token ? { "X-Gallery-Token": token } : {} });
  const post = (route, body) => raw(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) });
  const resolve = (ref) => get(`/__gallery/documents/resolve?ref=${encodeURIComponent(typeof ref === "string" ? ref : JSON.stringify(ref))}`);
  const noAbsolute = (answer, what) => {
    assert.ok(!answer.text.includes(temporary) && !answer.text.includes(temporary.replaceAll("\\", "\\\\")) && !/[A-Za-z]:\\\\|"\/(?:Users|home|tmp|var)\//.test(answer.text), `${what}: no absolute path in ${answer.text.slice(0, 300)}`);
  };

  // The doors: the token (none, another), the Host, GET alone.
  assert.deepEqual([(await get("/__gallery/documents/list", { token: null })).status, (await get("/__gallery/documents/list", { token: null })).body.reason], [403, "token"], "no token");
  assert.equal((await get("/__gallery/documents/resolve?ref=x", { token: "wrong" })).body.reason, "token", "another token");
  assert.equal((await get("/__gallery/documents/notes?ref=x", { token: "wrong" })).status, 403);
  assert.deepEqual([(await get("/__gallery/documents/list", { host: `evil.example:${service.port}` })).status, (await get("/__gallery/documents/list", { host: `evil.example:${service.port}` })).body.reason], [403, "host"], "another Host");
  assert.equal((await raw(`${origin}/__gallery/documents/list`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: "{}" })).status, 405, "GET alone");

  // list: by path, paged, at most 200; its coverage.
  let listed = await get(`/__gallery/documents/list?folder=${S}&limit=500`);
  assert.equal(listed.status, 200, listed.text);
  noAbsolute(listed, "list");
  assert.deepEqual([listed.body.items.length, listed.body.cursor, listed.body.total], [200, "200", 210], "a page of 200 at most, the next page's cursor");
  assert.deepEqual(listed.body.coverage, { complete: true, folders: [{ id: S, name: "site", there: true, complete: true, state: "complete" }] }, "read whole");
  const all = [];
  for (let cursor = "", pages = 0; cursor !== null && pages < 20; pages++) {
    const page = await get(`/__gallery/documents/list?folder=${S}&limit=50${cursor ? `&cursor=${cursor}` : ""}`);
    assert.ok(page.body.items.length <= 50);
    all.push(...page.body.items);
    cursor = page.body.cursor;
  }
  assert.equal(all.length, 210, "every page once");
  const paths = all.map((item) => item.path);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), "by path");
  assert.deepEqual(paths.slice(0, 4), ["a/周报.md", "b/周报.md", "many/n000.md", "many/n001.md"]);
  const byPath = new Map(all.map((item) => [item.path, item]));
  const g = byPath.get("周报.html");
  assert.deepEqual({ ...g, fileId: undefined, ref: undefined }, { ref: undefined, fileId: undefined, folder: S, loose: false, path: "周报.html", title: "周报", format: "gallery-html" });
  assert.equal(g.ref, `~${S}/${g.fileId}`);
  assert.deepEqual([byPath.get("a/周报.md").title, byPath.get("b/周报.md").title, byPath.get("many/n007.md").title], ["周报", "周报", "n007"], "a Markdown file's row: its name");
  assert.notEqual(byPath.get("a/周报.md").fileId, byPath.get("b/周报.md").fileId, "two of the same name: two files");
  assert.equal((await get(`/__gallery/documents/list?folder=fp-${"q".repeat(26)}`)).body.reason, "folder", "a folder not registered");
  assert.equal((await get(`/__gallery/documents/list?folder=${S}&cursor=abc`)).status, 400, "a cursor of none of its pages");
  assert.equal((await get(`/__gallery/documents/list?folder=${S}&cursor=900`)).body.items.length, 0, "past the end: none");

  // resolve: a folder's document by each form.
  const version = createHash("sha256").update(await fsp.readFile(gdoc)).digest("hex").slice(0, 16);
  let answer = await resolve(g.ref);
  noAbsolute(answer, "resolve");
  assert.deepEqual(answer.body, { ok: true, ref: g.ref, fileId: g.fileId, folder: { id: S, name: "site" }, loose: false, path: "周报.html", title: "周报", format: "gallery-html", version, via: "current", actions: ["read", "notes", "export"] });
  for (const form of [g.fileId, `#${g.ref}`, `${origin}/#${g.ref}`, `${origin}/#${g.ref}/paraaaaa`, `#~${S}/周报-${pageId(g.fileId)}`, pageId(g.fileId), `周报-${S.slice(3, 11)}${pageId(g.fileId)}`, { ws: S, slug: g.fileId }, { fileId: g.fileId }, { ref: g.ref }]) {
    answer = await resolve(form);
    assert.deepEqual([answer.status, answer.body.fileId, answer.body.via], [200, g.fileId, "current"], `resolve ${JSON.stringify(form)}: ${answer.text}`);
  }
  const a = byPath.get("a/周报.md");
  const b = byPath.get("b/周报.md");
  answer = await resolve(a.ref);
  assert.deepEqual([answer.body.path, answer.body.title, answer.body.format, answer.body.actions], ["a/周报.md", "周报", "markdown", ["read", "notes", "export"]]);
  assert.equal((await resolve(b.ref)).body.path, "b/周报.md", "the other of the same name");
  for (const [form, reason, status] of [["../x", "ref", 400], [`http://example.com/#${g.ref}`, "ref", 400], ["q".repeat(26), "missing", 404], [`~${S}/${"q".repeat(26)}`, "missing", 404], ["zzzzzzzz", "missing", 404]]) {
    answer = await resolve(form);
    assert.deepEqual([answer.status, answer.body.ok, answer.body.reason, typeof answer.body.message], [status, false, reason, "string"], `${form}: ${answer.text}`);
  }

  // A file opened by itself (its ref the file id twice): its file's name alone; listed with the files of 临时文件.
  const opened = await post("/__gallery/workspace/loose", { path: path.join(looseDir, "单独.md"), recent: true });
  assert.equal(opened.status, 200, opened.text);
  const L = opened.body.id.slice(3);
  answer = await resolve(`~fp-${L}/${L}`);
  noAbsolute(answer, "a file opened by itself");
  assert.deepEqual({ ...answer.body, version: typeof answer.body.version }, { ok: true, ref: `~fp-${L}/${L}`, fileId: L, folder: null, loose: true, path: "单独.md", title: "单独", format: "markdown", version: "string", via: "current", actions: ["read", "notes", "export"] });
  assert.equal((await resolve(`~fp-${L}/${g.fileId}`)).body.fileId, g.fileId, "a file id goes to its record whatever the folder part says");
  listed = await get("/__gallery/documents/list?limit=200&cursor=200");
  noAbsolute(listed, "list of everything");
  const looseRow = listed.body.items.find((item) => item.fileId === L);
  assert.deepEqual(looseRow, { ref: `~fp-${L}/${L}`, fileId: L, folder: null, loose: true, path: "单独.md", title: "单独", format: "markdown" }, "临时文件's file after the folders' documents");
  assert.ok(listed.body.coverage.folders.some((folder) => folder.id === S) && listed.body.coverage.folders.some((folder) => folder.id === O), "every registered folder's coverage");

  // A merged id: to the record it was merged into.
  const files = sharedFileRegistry({ data });
  const [oldDoc, newDoc] = [byPath.get("old.md"), byPath.get("new.md")];
  await files.merge(oldDoc.fileId, newDoc.fileId);
  answer = await resolve(oldDoc.ref);
  assert.deepEqual([answer.body.ok, answer.body.fileId, answer.body.ref, answer.body.via, answer.body.path], [true, newDoc.fileId, newDoc.ref, "merged", "new.md"], answer.text);

  // Moved to another folder: the same file id, the ref's folder its new one.
  const moved = await post("/__gallery/workspace/folder-move", { from: S, slug: b.fileId, to: O, into: "", links: "keep" });
  assert.equal(moved.status, 200, moved.text);
  answer = await resolve(b.ref);
  assert.deepEqual([answer.body.ok, answer.body.fileId, answer.body.ref, answer.body.folder?.id, answer.body.path], [true, b.fileId, `~${O}/${b.fileId}`, O, "周报.md"], answer.text);

  // Deleted: missing once the folder's watcher has seen it.
  await fsp.rm(path.join(site, "a", "周报.md"));
  for (const until = Date.now() + 20_000; Date.now() < until; await sleep(300)) if ((answer = await resolve(a.ref)).body.reason === "missing") break;
  assert.deepEqual([answer.status, answer.body.reason], [404, "missing"], answer.text);

  // An old workspace's document, by the migrations' records alone.
  await putMigrations(data, [
    migrationRecord("m-20261201t000000z-aaaa", "done", [{ workspaceId: "ws-aaaaaa", workspaceIds: ["ws-aaaaaa", "ws-bbbbbb"], root: "C:/old" }], [{ slug: "weekly", workspace: "ws-aaaaaa", fileId: g.fileId }, { slug: "twice", workspace: "ws-aaaaaa", fileId: newDoc.fileId }, { slug: "gone", workspace: "ws-aaaaaa", fileId: "q".repeat(26) }, { slug: "merged", workspace: "ws-aaaaaa", fileId: oldDoc.fileId }]),
    migrationRecord("m-20261202t000000z-bbbb", "done", [{ workspaceId: "ws-cccccc", root: "C:/other" }], [{ slug: "twice", workspace: "ws-aaaaaa", fileId: b.fileId }]),
  ]);
  for (const form of [{ ws: "ws-aaaaaa", slug: "weekly" }, "~ws-bbbbbb/weekly", "#~ws-aaaaaa/weekly", `${origin}/#~ws-aaaaaa/周报-${pageId("weekly")}`]) {
    answer = await resolve(form);
    noAbsolute(answer, "an old workspace's");
    assert.deepEqual([answer.status, answer.body.fileId, answer.body.ref, answer.body.via], [200, g.fileId, g.ref, "migration"], `${JSON.stringify(form)}: ${answer.text}`);
  }
  assert.equal((await resolve({ ws: "ws-aaaaaa", slug: "merged" })).body.fileId, newDoc.fileId, "a migrated id merged since: followed");
  for (const slug of ["twice", "none", "gone"]) {
    answer = await resolve({ ws: "ws-aaaaaa", slug });
    assert.deepEqual([answer.status, answer.body.reason], [404, "rebind"], `${slug}: ${answer.text}`);
  }
  assert.equal((await resolve({ ws: "ws-dddddd", slug: "weekly" })).body.reason, "rebind", "a workspace no record names");

  // notes: as gallery notes --json --all lists them (open and resolved), with the file's version.
  const items = [
    cleanItem({ id: "note0001", text: "建议一", anchor: { kind: "text", blocks: ["paraaaaa"], quote: "读者可以在右上角切换成全宽", prefix: "", suffix: "。" } }),
    cleanItem({ id: "note0002", text: "建议二", anchor: { kind: "text", blocks: ["parbbbbb"], quote: "第二段在这里写一些别的话", prefix: "", suffix: "。" }, status: "resolved", resolvedAt: "2026-12-20T00:00:00.000Z" }),
  ];
  await write(path.join(data, "documents", g.fileId, "annotations.json"), `${JSON.stringify({ v: 1, items }, null, 2)}\n`);
  answer = await get(`/__gallery/documents/notes?ref=${encodeURIComponent(g.ref)}`);
  assert.equal(answer.status, 200, answer.text);
  noAbsolute(answer, "notes");
  assert.deepEqual([answer.body.ok, answer.body.ref, answer.body.kind, answer.body.version, answer.body.notes.map((note) => [note.id, note.status, note.text, note.blocks.join()])], [true, g.ref, "gallery-html", createHash("sha256").update(await fsp.readFile(gdoc)).digest("hex").slice(0, 16), [["note0001", "open", "建议一", "paraaaaa"], ["note0002", "resolved", "建议二", "parbbbbb"]]]);
  const cli = await run(process.execPath, [bin, "notes", gdoc, "--json", "--all"], { cwd: temporary, env: process.env, timeout: 120_000 });
  assert.deepEqual(answer.body.notes, JSON.parse(cli.stdout).notes, "the fields of gallery notes --json, each");
  answer = await get(`/__gallery/documents/notes?ref=${encodeURIComponent(a.ref)}`);
  assert.equal(answer.body.reason, "missing");
  answer = await get(`/__gallery/documents/notes?ref=${encodeURIComponent(`~fp-${L}/${L}`)}`);
  assert.deepEqual([answer.body.ok, answer.body.kind, answer.body.notes], [true, "markdown", []], `a file opened by itself's: ${answer.text}`);
} finally {
  await service.close();
}

// ---------- 4. a folder not read whole, one not read yet: complete false ----------
{
  const { createDocumentApi } = await import("../../src/server/document-api.mjs");
  const coverages = { [S]: { state: "partial", cut: false, count: 1, reasons: { denied: 1 }, gaps: [{ path: "secret", reason: "denied" }] } };
  const runtimeOf = async (project) => (project === S
    ? { opened: Promise.resolve(), ready: Promise.resolve(), coverage: () => coverages[S], listedDocuments: () => [], titleOf: async () => null }
    : project === O ? { opened: Promise.resolve(), ready: new Promise(() => {}), coverage: () => ({ state: "running" }), listedDocuments: () => [], titleOf: async () => null } : null);
  const files = { get: () => null, resolve: () => null, records: () => [], placeOf: () => null };
  const api = createDocumentApi({ token: "t", files, library: null, runtimeOf, data, listWait: 50 });
  const server = http.createServer(async (request, response) => { if (!(await api.handle(request, response))) { response.statusCode = 404; response.end(); } });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const at = `http://127.0.0.1:${server.address().port}`;
    let answer = await raw(`${at}/__gallery/documents/list?folder=${S}`, { headers: { "X-Gallery-Token": "t" } });
    assert.deepEqual(answer.body.coverage, { complete: false, folders: [{ id: S, name: "site", there: true, complete: false, ...coverages[S] }] }, "partial: not complete, the folders not read said");
    answer = await raw(`${at}/__gallery/documents/list?folder=${O}`, { headers: { "X-Gallery-Token": "t" } });
    assert.deepEqual(answer.body.coverage, { complete: false, folders: [{ id: O, name: "other", there: true, complete: false, state: "running" }] }, "not read yet: not complete");
    answer = await raw(`${at}/__gallery/documents/list`, { headers: { "X-Gallery-Token": "t" } });
    assert.equal(answer.body.coverage.complete, false, "all of them: not complete");
  } finally {
    await new Promise((done) => server.close(done));
  }

  // The review's (2026-12-20): two folders still read are waited for together, LIST_WAIT once in all (four held the page 20 s when
  // each was waited for in turn); a notes refusal of the disk's (a 500: notesAnswered, its message an fs error's naming the
  // annotations file) says no absolute path.
  const { notesAnswered } = await import("../../src/server/folder-notes.mjs");
  const L = "l".repeat(26);
  const looseRecord = { fileId: L, folderId: null, state: "present", trashed: false, relativePath: path.join(temporary, "loose", "x.md"), format: "markdown" };
  const held = { opened: Promise.resolve(), ready: new Promise(() => {}), coverage: () => ({ state: "running" }), listedDocuments: () => [], titleOf: async () => null };
  const unreadable = path.join(temporary, "documents", L, "annotations.json");
  const slow = createDocumentApi({
    token: "t", data, listWait: 1000,
    files: { get: (id) => (id === L ? looseRecord : null), resolve: (id) => (id === L ? id : null), records: () => [], placeOf: () => null },
    library: null,
    runtimeOf: async (project) => (project === S || project === O ? held : project === `fp-${L}` ? { opened: Promise.resolve(), notesOf: () => notesAnswered(fsp.readFile(unreadable)) } : null),
  });
  const slowServer = http.createServer(async (request, response) => { if (!(await slow.handle(request, response))) { response.statusCode = 404; response.end(); } });
  await new Promise((done) => slowServer.listen(0, "127.0.0.1", done));
  try {
    const at = `http://127.0.0.1:${slowServer.address().port}`;
    const started = Date.now();
    let answer = await raw(`${at}/__gallery/documents/list`, { headers: { "X-Gallery-Token": "t" } });
    const took = Date.now() - started;
    assert.deepEqual(answer.body.coverage.folders.map((folder) => folder.state), ["running", "running"]);
    assert.ok(took < 1800, `two folders still read: LIST_WAIT once in all, not once a folder (${took} ms)`);
    answer = await raw(`${at}/__gallery/documents/notes?ref=${L}`, { headers: { "X-Gallery-Token": "t" } });
    assert.deepEqual([answer.status, answer.body.reason], [500, "write"], answer.text);
    assert.ok(!answer.text.includes(temporary.replaceAll("\\", "\\\\")) && !answer.text.includes(temporary) && !answer.text.includes("annotations.json"), `a disk error's message not passed on: ${answer.text}`);
  } finally {
    await new Promise((done) => slowServer.close(done));
  }
}

console.log("Checked an extension's reads of the documents (0.5.2): every form of a reference and what is refused; an old workspace's document by a done migration's record alone (its source's other ids, a link; two, none, a planned one: none); GET /__gallery/documents/resolve, list and notes behind the token and the Host, no absolute path in any answer, a folder's document by each form, two of the same name, a file opened by itself, a merged id, one moved to another folder, one deleted, an old workspace's (migration, rebind), list paged by path at most 200 with its coverage, notes as gallery notes --json --all; a folder not read whole or not yet: complete false; folders still read waited for together (LIST_WAIT once), a disk error's message of notes not passed on.");

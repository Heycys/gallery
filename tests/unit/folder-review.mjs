import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { openFolderStore } from "../../src/server/folder-store.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";

// What Gallery keeps of a document is by its file id (the DocumentStateStore, documents/<file id>/: stage 1b).
const historyOf = (docId) => createDocumentStates().for(docId).history;

// A local folder's documents written outside, at the runtime (stage P3b;
// docs/folders.md "The review", "Writes of many files", "Renamed outside"): a write of someone else's told the page's
// stream "report <version> other" and "changes <stamp>", the workbench "updated" (onUpdated); the document's page as it was
// before (?review=) and a recent version's page (?version=) served frozen by their keys, nothing else; a batch of writes
// (a git checkout) taking each document opened before, never one not opened; a file renamed or moved outside (by the
// watcher, and as the folder is read again) keeping its id, its history and its review, a file gone with no one text of
// its come a new document and the gone one kept gone; Gallery's own rename said beforehand (expectMove) taken as said;
// and the store's moveDoc.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-review-"));
const root = path.join(temporary, "notes");
const state = path.join(temporary, "state");
const TOKEN = "c".repeat(32);
const NOTE = "# 笔记\n\n第一段，原来的字。\n\n第二段，也是原来的。\n";
await fs.mkdir(path.join(root, "sub"), { recursive: true });
await fs.writeFile(path.join(root, "note.md"), NOTE);
await fs.writeFile(path.join(root, "never.md"), "Nobody opens this.\n");
await fs.writeFile(path.join(root, "sub", "other.md"), "# Other\n\nAnother note, opened once.\n");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await sleep(100);
  }
}

const updated = [];
const trees = [];
const runtime = createFolderRuntime({ id: "fp-def456", root, state, watch: true, token: TOKEN, logger: { warn() {}, info() {} }, onUpdated: (docId) => updated.push(docId), onTree: (moved = []) => trees.push(moved) });
await runtime.ready;
const edits = runtime.edits();
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const noteId = idOf("note.md");
const neverId = idOf("never.md");
const otherId = idOf("sub/other.md");
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const ask = (route, body) => fetch(`${origin}/__gallery/edit/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then((response) => response.json());

try {
  // The pages opened (served): each file as it is now the starting point, nothing under review.
  for (const docId of [noteId, otherId]) assert.equal((await fetch(`${origin}/generated/${docId}.html`)).status, 200);
  await edits.stored();
  assert.equal((await ask("changes", { slug: noteId, action: "read" })).pending, false, "first opened: nothing marked");

  // ---------- someone else's write: its stream, its review, the workbench ----------
  const stream = new AbortController();
  const events = await fetch(`${origin}/__gallery/events?slug=${noteId}`, { signal: stream.signal });
  const reader = events.body.getReader();
  const decoder = new TextDecoder();
  let said = "";
  let reading = null;
  const hear = async (want, ms = 8000) => {
    const end = Date.now() + ms;
    while (!want.test(said) && Date.now() < end) {
      reading ??= reader.read();
      const next = await Promise.race([reading, sleep(300).then(() => null)]);
      if (next === null) continue;
      reading = null;
      if (next.value) said += decoder.decode(next.value, { stream: true });
    }
    return want.test(said);
  };
  assert.ok(await hear(/data: report [0-9a-f]{16}\n/), "its version as it connects (no word of whose)");
  said = "";
  await fs.writeFile(path.join(root, "note.md"), NOTE.replace("第二段，也是原来的。", "第二段，也是原来的，外面改过了。"));
  assert.ok(await hear(/data: report [0-9a-f]{16} other\n/), `someone else's write said so: ${said}`);
  assert.ok(await hear(/data: changes \d+/), `and its review: ${said}`);
  assert.ok(await until(() => updated.includes(noteId)), "the workbench told (the sidebar's dot)");
  const review = await ask("changes", { slug: noteId, action: "read" });
  assert.deepEqual([review.pending, review.counts?.changed], [true, 1], JSON.stringify(review));

  // ---------- the page as it was before, and a version's page: frozen, by their keys ----------
  assert.ok(review.before?.startsWith(`/~fp-def456/generated/${noteId}.html?present&review=`), review.before);
  const before = await fetch(`${origin}${review.before.replace("/~fp-def456", "")}`);
  const beforeHtml = await before.text();
  assert.equal(before.status, 200, beforeHtml.slice(0, 200));
  assert.ok(beforeHtml.includes(">第二段，也是原来的。</p>") && !beforeHtml.includes(">第二段，也是原来的，外面改过了。</p>"), `the page before their write: ${beforeHtml.slice(beforeHtml.indexOf("<main"), beforeHtml.indexOf("</main>"))}`);
  assert.ok(beforeHtml.includes("changes/version.mjs") && !beforeHtml.includes("doc-edit-map"), "marked by the editor's module, no editor");
  assert.equal((await fetch(`${origin}/generated/${noteId}.html?present&review=${"0".repeat(32)}`)).status, 404, "another key opens nothing");
  assert.equal((await fetch(`${origin}${review.before.replace("/~fp-def456", "")}`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403, "another site's request refused");
  const listed = await ask("history", { slug: noteId, action: "versions", all: true });
  assert.ok(listed.ok && listed.versions.length >= 2, JSON.stringify(listed).slice(0, 300));
  assert.equal(listed.versions[0].by, "agent", "someone else's version: the writer kept agent (the UI says 外部)");
  assert.equal(listed.versions[0].counts.changed, 1, "what it changed, on the views");
  const page = await fetch(`${origin}${listed.versions[1].view.replace("/~fp-def456", "")}`);
  const pageHtml = await page.text();
  assert.equal(page.status, 200);
  assert.ok(pageHtml.includes(">第二段，也是原来的。</p>") && pageHtml.includes("doc-page") && !pageHtml.includes("doc-edit-map"), "an older version's page, drawn by the format, frozen");
  assert.equal((await fetch(`${origin}/generated/${noteId}.html?present&version=${listed.versions[1].id}&key=${"0".repeat(32)}`)).status, 404, "another key opens no version");
  // Restored: a write of its own, the file the version's text, its review over.
  const restored = await ask("history", { slug: noteId, action: "restore", version: listed.versions[1].id });
  assert.ok(restored.ok && restored.undo, JSON.stringify(restored));
  assert.equal(await fs.readFile(path.join(root, "note.md"), "utf8"), NOTE, "the version's text written back");
  assert.equal((await ask("changes", { slug: noteId, action: "read" })).pending, false, "the reader's restore ends the review");
  const undone = await ask("history", { slug: noteId, action: "undo", undo: restored.undo });
  assert.ok(undone.ok, JSON.stringify(undone));
  assert.ok((await fs.readFile(path.join(root, "note.md"), "utf8")).includes("外面改过了"), "撤销 of the restore");
  stream.abort();

  // ---------- a batch of writes: a document opened before taken, one never opened neither read nor kept ----------
  updated.length = 0;
  await fs.writeFile(path.join(root, "never.md"), "Still nobody opens this, written by a checkout.\n");
  await fs.writeFile(path.join(root, "sub", "other.md"), `# Other\n\nAnother note, written by a checkout.\n\n${"Words enough for its content to tell it (CONTENT_EVIDENCE_MIN: 1 KiB or more).\n".repeat(14)}`);
  assert.ok(await until(() => updated.includes(otherId)), "the one opened before: the workbench told, no page open");
  await edits.stored();
  const otherVersions = await fs.readdir(historyOf(otherId));
  assert.ok(otherVersions.filter((name) => name.endsWith(".md")).length >= 2, `its write kept among its versions: ${otherVersions}`);
  await sleep(500);
  assert.ok(!updated.includes(neverId), "the one never opened: nothing told");
  assert.equal(await fs.stat(historyOf(neverId)).then(() => true, () => false), false, "nothing kept of it");

  // ---------- renamed outside: the id goes with the file ----------
  const historyBefore = await fs.readdir(historyOf(otherId));
  trees.length = 0;
  await fs.rename(path.join(root, "sub", "other.md"), path.join(root, "sub", "renamed.md"));
  assert.ok(await until(() => runtime.store().recordOf(otherId)?.path === "sub/renamed.md"), `the id follows the rename: ${JSON.stringify(runtime.store().recordOf(otherId))}`);
  assert.equal(idOf("sub/renamed.md"), otherId, "the new path is the same document");
  assert.ok(await until(() => trees.some((moved) => moved.includes(otherId))), `the workbench told which document moved: ${JSON.stringify(trees)}`);
  assert.deepEqual(await fs.readdir(historyOf(otherId)), historyBefore, "its history kept under its id");
  assert.equal(runtime.store().knows("sub/other.md"), false, "no record left at the old path");
  // Moved to another folder too.
  await fs.mkdir(path.join(root, "archive"));
  await fs.rename(path.join(root, "sub", "renamed.md"), path.join(root, "archive", "renamed.md"));
  assert.ok(await until(() => runtime.store().recordOf(otherId)?.path === "archive/renamed.md"), "and a move to another folder");
  // A file never opened renamed (stage 1b's FileRegistry): no text known of it, but the same inode on the same volume with the
  // same size and time: the same document, its id along.
  await fs.rename(path.join(root, "never.md"), path.join(root, "never-renamed.md"));
  assert.ok(await until(() => runtime.store().recordOf(neverId)?.path === "never-renamed.md"), `told by its inode, size and time: ${JSON.stringify(runtime.store().recordOf(neverId))}`);
  // A copy made beside a document and the document renamed: the renamed one keeps the id (its inode), the copy is a new
  // document though its text is the same.
  await fs.writeFile(path.join(root, "twin-a.md"), await fs.readFile(path.join(root, "archive", "renamed.md"), "utf8"));
  await fs.rename(path.join(root, "archive", "renamed.md"), path.join(root, "twin-b.md"));
  assert.ok(await until(() => idOf("twin-a.md") && idOf("twin-b.md")), "both listed");
  assert.deepEqual([idOf("twin-b.md"), idOf("twin-a.md") !== otherId], [otherId, true], "the renamed one keeps its id, the copy a new one");
  // Two files of the one text and name where one known document went, neither its inode (copies in two folders, then the
  // document deleted): no telling which, a new document each, the old one kept pending (待确认), its history under its id
  // (its text long enough to be evidence: CONTENT_EVIDENCE_MIN).
  const twin = await fs.readFile(path.join(root, "twin-b.md"));
  await fs.mkdir(path.join(root, "copy-1"));
  await fs.mkdir(path.join(root, "copy-2"));
  await fs.writeFile(path.join(root, "copy-1", "twin-b.md"), twin);
  await fs.writeFile(path.join(root, "copy-2", "twin-b.md"), twin);
  await fs.rm(path.join(root, "twin-b.md"));
  await fs.rm(path.join(root, "twin-a.md"));
  assert.ok(await until(() => idOf("copy-1/twin-b.md") && idOf("copy-2/twin-b.md") && runtime.store().recordOf(otherId)?.gone), "both listed, the document gone");
  assert.ok(idOf("copy-1/twin-b.md") !== otherId && idOf("copy-2/twin-b.md") !== otherId, "two candidates: neither takes its id");
  assert.equal(runtime.store().registry.get(otherId).state, "pending", "it stays, pending (待确认)");

  // ---------- a rename of the case alone (abc.md -> Abc.md in Explorer), by the watcher (5a-D) ----------
  // On a disk that tells no case apart the old name is still found by lstat: its record follows the name its folder lists, none
  // left at the old one, and a write of Gallery's after it keeps the reader's name (never the file written back as case.md).
  await fs.writeFile(path.join(root, "case.md"), "# Case\n\nIts name's case changes.\n");
  await fs.mkdir(path.join(root, "lower"), { recursive: true });
  await fs.writeFile(path.join(root, "lower", "inner.md"), "# Inner\n\nIts folder's case changes.\n");
  assert.ok(await until(() => idOf("case.md") && idOf("lower/inner.md")), "both found by the watcher");
  const caseId = idOf("case.md");
  const innerId = idOf("lower/inner.md");
  await edits.read(caseId); // opened before: the engine knows it
  await fs.rename(path.join(root, "case.md"), path.join(root, "Case.md"));
  await fs.rename(path.join(root, "lower"), path.join(root, "Lower"));
  assert.ok(await until(() => runtime.store().recordOf(caseId)?.path === "Case.md" && runtime.store().recordOf(innerId)?.path === "Lower/inner.md"), `followed to the new case: ${JSON.stringify(runtime.store().list().map((doc) => doc.path))}`);
  await sleep(400); // the watcher's last news of the old names taken too
  assert.deepEqual(runtime.store().list().filter((doc) => /^(case\.md|lower\/)/i.test(doc.path)).map((doc) => doc.path).sort(), ["Case.md", "Lower/inner.md"], "no record left at the old names, none made twice");
  const cased = await fs.readFile(path.join(root, "Case.md"), "utf8");
  assert.equal(await runtime.mount().write(caseId, `${cased}A write of Gallery's.\n`, { expect: cased }), true);
  assert.ok((await fs.readdir(root)).includes("Case.md") && !(await fs.readdir(root)).includes("case.md"), "written under the reader's name");
  assert.equal(await runtime.mount().write(innerId, "# Inner\n\nWritten.\n", { expect: "# Inner\n\nIts folder's case changes.\n" }), true);
  assert.ok((await fs.readdir(root)).includes("Lower") && !(await fs.readdir(root)).includes("lower"), "its folder's name kept too");

  // ---------- as the folder is read again (a rename while no watcher heard it) ----------
  await fs.writeFile(path.join(root, "note.md"), NOTE);
  await until(async () => (await ask("changes", { slug: noteId, action: "read" })).pending === false);
  await edits.stored();
  await runtime.close();
  await fs.rename(path.join(root, "note.md"), path.join(root, "note-moved.md"));
  const again = createFolderRuntime({ id: "fp-def456", root, state, watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
  await again.ready;
  assert.equal(again.store().recordOf(noteId)?.path, "note-moved.md", "found as the runtime starts: the id kept");
  // Gallery's own rename said beforehand (expectMove): taken as said, whatever the text.
  const done = again.store().expectMove("note-moved.md", "note-final.md");
  await fs.writeFile(path.join(root, "note-moved.md"), "Changed as it is renamed.\n");
  await fs.rename(path.join(root, "note-moved.md"), path.join(root, "note-final.md"));
  await again.refresh();
  done();
  assert.equal(again.store().recordOf(noteId)?.path, "note-final.md", "Gallery's own rename: the id kept");
  await again.close();

  // ---------- a listing that fails, a path in another case, a made folder renamed in its case (5a-D's review) ----------
  const caseRoot = path.join(temporary, "cases");
  await fs.mkdir(path.join(caseRoot, "Journal"), { recursive: true });
  await fs.writeFile(path.join(caseRoot, "a.md"), "# A\n\n一段。\n");
  await fs.writeFile(path.join(caseRoot, "Journal", "old.md"), "# Old\n");
  const cases = createFolderRuntime({ id: "fp-c45e5a", root: caseRoot, state: path.join(temporary, "cases-state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} } });
  await cases.ready;
  const caseServer = http.createServer((request, response) => cases.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));
  await new Promise((resolve) => caseServer.listen(0, "127.0.0.1", resolve));
  const caseOrigin = `http://127.0.0.1:${caseServer.address().port}`;
  const answered = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });
  const post = (route, body) => fetch(`${caseOrigin}${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: caseOrigin, "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(answered);
  const caseIdOf = (relative) => cases.store().list().find((doc) => doc.path === relative)?.id ?? null;
  try {
    // Its folder's listing failing (busy) as another program's write is heard: lstat's word taken, never the file dropped.
    const aId = caseIdOf("a.md");
    const listing = fs.readdir;
    fs.readdir = async function (dir, ...rest) {
      if (path.resolve(String(dir)) === path.resolve(caseRoot)) throw Object.assign(new Error("EBUSY: resource busy or locked, scandir"), { code: "EBUSY" });
      return listing.call(this, dir, ...rest);
    };
    try {
      await fs.writeFile(path.join(caseRoot, "a.md"), "# A\n\n一段，改了。\n");
      await cases.noticed(["a.md"]);
    } finally {
      fs.readdir = listing;
    }
    assert.equal(caseIdOf("a.md"), aId, "a listing that failed: the file listed still, its id kept");
    assert.equal(cases.store().registry.get(aId).state, "present", "its record present, never missing");
    assert.equal((await fetch(`${caseOrigin}/generated/${aId}.html`)).status, 200, "its page served");

    // On a disk that tells no case apart (as Windows' and macOS's by default):
    if (await fs.stat(path.join(caseRoot, "A.MD")).then(() => true, () => false)) {
      // A command's path in another case than the disk's, of a file with no record yet: taken as the disk spells it.
      await fs.writeFile(path.join(caseRoot, "Journal", "Fresh.md"), "# Fresh\n");
      const located = await post("/__gallery/folder/locate", { path: "journal/fresh.md" });
      assert.equal(located.status, 200, JSON.stringify(located.body));
      assert.equal(located.body.doc.path, "Journal/Fresh.md", "known by its own name, never refused as passed over");
      assert.deepEqual(cases.store().list().filter((doc) => /fresh/i.test(doc.path)).map((doc) => doc.path), ["Journal/Fresh.md"], "one record, of the disk's name");
      // A folder Gallery made (listed though empty), renamed in its case alone outside: known by the name its folder lists.
      const made = await post("/__gallery/folder/mkdir", { dir: "" });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      assert.equal((await post("/__gallery/folder/rename", { dir: made.body.dir, name: "Plans" })).status, 200);
      await fs.rename(path.join(caseRoot, "Plans"), path.join(caseRoot, "plans"));
      await cases.noticed(["Plans", "plans"]);
      const tree = await fetch(`${caseOrigin}/__gallery/folder/tree?dir=`).then(answered);
      assert.deepEqual(tree.body.folders.map((folder) => folder.path).filter((dir) => /plans/i.test(dir)), ["plans"], JSON.stringify(tree.body));
      assert.deepEqual(JSON.parse(await fs.readFile(path.join(cases.store().state, "made.json"), "utf8")).dirs, ["plans"], "made.json follows");
    }
  } finally {
    caseServer.close();
    await cases.close();
  }

  // ---------- the store's moveDoc ----------
  const shelf = path.join(temporary, "shelf"); // (its files really there, moved as the routes move them: one that is not has no record made)
  await fs.mkdir(path.join(shelf, "dir"), { recursive: true });
  for (const name of ["a.md", "b.md"]) await fs.writeFile(path.join(shelf, name), `# ${name}\n`);
  const store = await openFolderStore({ id: "fp-aaaaaa", root: shelf, state: path.join(temporary, "store-state") });
  await store.reconcile(new Map([["a.md", "markdown"], ["b.md", "markdown"]]));
  const [a, b] = ["a.md", "b.md"].map((relative) => store.list().find((doc) => doc.path === relative).id);
  const born = store.recordOf(a).born;
  const revision = store.registry.get(a).revision;
  await fs.rename(path.join(shelf, "a.md"), path.join(shelf, "dir", "c.md"));
  assert.deepEqual(await store.moveDoc(a, "dir/c.md"), { from: "a.md", to: "dir/c.md" });
  assert.deepEqual([store.recordOf(a).path, store.recordOf(a).born, store.idOf(path.join(shelf, "dir", "c.md"))], ["dir/c.md", born, a], "the path alone changes");
  assert.notEqual(store.registry.get(a).revision, revision, "and its location revision (a place handed out before it is stale)");
  assert.equal(await store.moveDoc(a, "b.md"), null, "never onto a present document's path");
  await fs.rm(path.join(shelf, "b.md"));
  await store.reconcile(new Map([["dir/c.md", "markdown"]]));
  assert.equal(store.recordOf(b).gone, true);
  await fs.rename(path.join(shelf, "dir", "c.md"), path.join(shelf, "b.md"));
  assert.deepEqual(await store.moveDoc(a, "b.md"), { from: "dir/c.md", to: "b.md" }, "a missing record gives its path up");
  assert.deepEqual([store.idOf(path.join(shelf, "b.md")), store.recordOf(b).gone, store.recordOf(b).path], [a, true, "b.md"], "it stays, missing, the path it had kept for recovery");
} finally {
  server.close();
  await runtime.close().catch(() => {});
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
console.log("Checked a local folder's documents written outside at the runtime: someone else's write told its stream as other and its review, the workbench told; the page as it was before and a version's page served frozen by their keys alone; a version restored and the restore undone; a batch taking the document opened before and never the one not opened; a rename and a move outside keeping the id and its history, the workbench told which; a file never opened renamed followed by its inode, size and time; a copy beside a renamed document a new one; two files of one text no rename, the old one pending; a rename while no watcher ran found as the runtime starts; Gallery's own rename said beforehand taken as said; and the store's moveDoc.");

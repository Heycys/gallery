import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newFolderId } from "../../src/core/ids.mjs";
import { reportUnits } from "../../src/editor/annotations.mjs";
import { formats } from "../../src/formats/registry.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { lineBefore, linesTouchedBy, marksReview, readerEdits, reviewRows } from "../../src/editor/annotations-review.mjs";
import { excerptOf, squash } from "../../src/shared/annotations.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// A Markdown file's 批注 through the folder's server (md-notes-server; docs/folders.md "Notes on a Markdown file"): the route, a
// command's ask with no server and the settle route answer them as a Gallery document's are (the Markdown engine's, on its view's
// shadow ids), each with the lines of the .md it is on (exact, or its blocks' whole) and whether those may have moved (`stale`).
//   V1    only notes made, changed, moved, removed, put back, copied, listed, compared and settled, by the route and by the command's
//         ask, on every fixture's line endings, BOM, trailing spaces and front matter: the .md's sha256, size and mtime as they were,
//         no write of it by the folder store, the DocumentService (its write, its plan, its disk write) or the source view's writer
//         (the engine's rewriteFile), no disk write that lands on it (fs's writes, renames, copies, opens to write), no version more;
//   V3–V8 an Agent's write: ten lines before (the lines +10, exact), a section moved (followed), marks changed (**x** to __x__, a
//         link: the same sentence, exact), the same words twice (ambiguous, 2), a paragraph deleted (lost, kept), a sentence replaced
//         on its line (lost: never moved onto the new one by its old line; its lines those it had, stale);
//   V9    each note of the version of the file it was made at, the reader's source edit and the Agent's write and the notes at once,
//         every one's words in the file and every note kept;
//   the check after a write with no page: a source edit with its source page alone (sourceWritten), an Agent's (a read of them);
//   a file shown as its text (past 2 MB, not UTF-8): its notes listed as kept (`why`, lines stale), none made, the rest handled;
//   a note's words changed while it is ambiguous, lost or on a file shown as its text: the lines it was last on kept (its `place`);
//   a new note with an Agent's write landing in the middle of its put (saved as GBK, past 2 MB, deleted): written, never dropped;
//   V15   待你确认's 对比 (md-notes-review, D8): its words changed, by blocks; its marks alone changed (bold's, a link put on
//         words), by the .md's lines around the note's; marks changed elsewhere only, by lines (none near, how many elsewhere);
//         words changed elsewhere, by blocks; a line the Agent did not touch the reader's own (`mine`), an Agent that wrote
//         nothing said so; the pure parts (marksReview, lineBefore, linesTouchedBy, reviewRows' `agent`);
//   the reader's own edits copied (editsSince): by the .md's lines (`line`, no block id), marks alone among them, from the last
//         copy or the Agent's write after it;
//   the pages of the file told; the lifecycle: renamed, moved, deleted and put back, renamed outside (the notes along by its file
//   id), a copy with none, converted to a Gallery document asked first (its notes a loss).

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-md-notes-")));
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "markdown");
const SAMPLES = ["crlf-bom.md", "no-final-newline.md", "emphasis.md", "tables-code.md", "references.md", "containers.md", "hard-wrapped.md", "cr-only.md", "mixed-eol.md", "trailing-spaces.md", "front-matter.md"];
const TOKEN = "e".repeat(32);
const quiet = { warn() {}, info() {} };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hash16 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got;
    if (Date.now() > end) throw new assert.AssertionError({ message: `timed out: ${what}` });
    await sleep(50);
  }
}

// ---------- the probes: every way the .md could be written ----------
// The .md files whose bytes only notes are made of (each path as resolved, in lower case: Windows' names).
const guarded = new Set();
const isGuarded = (file) => typeof file === "string" && guarded.has(path.resolve(file).toLowerCase());
const writes = []; // what wrote a guarded file: "<by> <path or id>"
const watch = (object, name, test, by) => {
  const was = object[name];
  if (typeof was !== "function") return;
  object[name] = function probed(...args) {
    if (test(...args)) writes.push(`${by}.${name} ${args[0]}`);
    return was.apply(this, args);
  };
};
// fs: a write, an append, a truncation, a removal, a time set, a rename or a copy onto it, an open to write it (writeAtomic and the
// DocumentService's disk write end in a rename onto the file: shared/files.mjs, server/document-writes.mjs).
for (const name of ["writeFile", "appendFile", "truncate", "rm", "unlink", "utimes"]) watch(fs, name, (file) => isGuarded(file), "fs");
for (const name of ["rename", "copyFile", "cp"]) watch(fs, name, (_, to) => isGuarded(to), "fs");
watch(fs, "open", (file, flags = "r") => isGuarded(file) && /[wa+]/.test(String(flags)), "fs");
for (const name of ["writeFileSync", "appendFileSync", "truncateSync", "rmSync", "unlinkSync", "utimesSync"]) watch(fsSync, name, (file) => isGuarded(file), "fs");
for (const name of ["renameSync", "copyFileSync"]) watch(fsSync, name, (_, to) => isGuarded(to), "fs");
watch(fsSync, "openSync", (file, flags = "r") => isGuarded(file) && /[wa+]/.test(String(flags)), "fs");
syncBuiltinESMExports();

// ---------- the folder ----------
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
for (const name of SAMPLES) await fs.copyFile(path.join(FIXTURES, name), path.join(root, name));
// The weekly report an Agent rewrites (V3–V8), one file each.
const WEEKLY = [
  "# 周报",
  "",
  "## 进展",
  "",
  "第一段：项目按计划推进，接口联调完成。",
  "",
  "第二段：本周修了三个问题，其中**登录超时**最急。",
  "",
  "## 风险",
  "",
  "第三段：服务器扩容还没有批下来，需要再催一次。",
  "",
  "## 下周",
  "",
  "第四段：准备发布候选版本。",
  "",
].join("\n");
for (const name of ["v3", "v4", "v5", "v6", "v7", "v8", "v9", "after", "raw-large", "raw-encoding", "turn-encoding", "turn-large", "turn-gone", "told", "life", "probe", "rv-words", "rv-marks", "rv-link", "rv-far", "rv-elsewhere", "rv-both", "rv-mine", "rv-own", "ed"]) await fs.writeFile(path.join(root, `${name}.md`), WEEKLY);
await fs.mkdir(path.join(root, "sub"), { recursive: true });

const files = sharedFileRegistry();
const states = createDocumentStates();
const lifecycle = createDocumentLifecycle({ files, states, logger: quiet });
const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: quiet, lifecycle });
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));
try {
  await runtime.ready;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const edits = runtime.edits();
  const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  const fileOf = (relative) => path.join(root, ...relative.split("/"));

  // The folder store's write, the DocumentService's (a whole text, a plan, its disk write) and the source view's writer, each by
  // the file or the document it writes.
  const guardedIds = new Set();
  const store = runtime.store();
  watch(store, "write", (file) => isGuarded(file), "store");
  const mount = runtime.mount();
  for (const name of ["write", "writePlan"]) watch(mount, name, (slug) => guardedIds.has(slug), "mount");
  watch(mount, "writeText", (file) => isGuarded(file), "mount");
  watch(edits, "rewriteFile", (slug) => guardedIds.has(slug), "engine");
  assert.equal(store.write.name, "probed", "the store's write probed");
  assert.equal(mount.writePlan.name, "probed", "the DocumentService's write probed");
  assert.equal(edits.rewriteFile.name, "probed", "the source view's writer probed");
  const guard = (relative) => {
    guarded.add(path.resolve(fileOf(relative)).toLowerCase());
    guardedIds.add(idOf(relative));
  };

  // The route (a page's, another tab's, gallery notes with the server running) and a command's ask with no server.
  const get = async (slug, query = "") => {
    const response = await fetch(`${origin}/__gallery/edit/annotations?slug=${slug}${query}`, { headers: { "X-Gallery-Token": TOKEN } });
    return [response.status, await response.json()];
  };
  const postTo = async (route, body) => {
    const response = await fetch(`${origin}/__gallery/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) });
    return [response.status, await response.json()];
  };
  const viaRoute = {
    name: "the route",
    list: (slug) => get(slug),
    copy: (slug, id = null) => get(slug, `&as=copy${id ? `&id=${id}` : ""}`),
    notes: (slug) => get(slug, "&as=notes"),
    review: (slug, id) => get(slug, `&as=review&id=${id}`),
    change: (body) => postTo("edit/annotations", body),
    settle: (slug) => postTo("edit/settle", { slug }),
  };
  const viaAsk = {
    name: "a command's ask",
    list: (slug) => runtime.ask("/__gallery/edit/annotations", { slug }),
    copy: (slug) => runtime.ask("/__gallery/edit/annotations", { slug }),
    notes: (slug) => runtime.ask("/__gallery/edit/annotations", { slug }),
    review: (slug, id) => get(slug, `&as=review&id=${id}`), // (no command asks it: the 对比 is a page's)
    change: (body) => runtime.ask("/__gallery/edit/annotations", body),
    settle: (slug) => postTo("edit/settle", { slug }), // (gallery check's: the server's alone)
  };
  const ok = ([status, answer], what) => {
    assert.equal(status, 200, `${what}: ${JSON.stringify(answer).slice(0, 400)}`);
    return answer;
  };
  // The units of a document as its pages see it (the check's: their shadow ids and texts).
  const unitsOf = async (slug) => reportUnits((await edits.read(slug)).text);
  const hasWords = (unit) => squash(unit.text).length >= 2;
  const textNote = (unit, id, words = null) => {
    const quote = words ?? unit.text.split("\n")[0].slice(0, 12).trim();
    const at = unit.text.indexOf(quote);
    assert.ok(at >= 0 && squash(quote), `${JSON.stringify(quote)} in ${JSON.stringify(unit.text.slice(0, 60))}`);
    return { id, text: `批注 ${id}`, anchor: { kind: "text", blocks: [unit.id], ...excerptOf(unit.text, at, at + quote.length) } };
  };
  const blockNote = (unit, id) => ({ id, text: `整块 ${id}`, anchor: { kind: "blocks", blocks: [unit.id], quote: unit.text.slice(0, 200) } });
  const acrossNote = (units, id) => {
    for (let at = 0; at + 1 < units.length; at++) {
      const [a, b] = [units[at], units[at + 1]];
      if (a.parent !== b.parent || !hasWords(a) || !hasWords(b)) continue;
      const text = `${a.text}\n${b.text}`;
      const start = Math.max(0, a.text.length - 4);
      const end = a.text.length + 1 + Math.min(4, b.text.length);
      return { id, text: `跨段 ${id}`, anchor: { kind: "text", blocks: [a.id, b.id], ...excerptOf(text, start, end) } };
    }
    return null;
  };
  const statOf = async (relative) => {
    const bytes = await fs.readFile(fileOf(relative));
    const stat = await fs.stat(fileOf(relative));
    return { sha: createHash("sha256").update(bytes).digest("hex"), size: stat.size, mtimeMs: stat.mtimeMs };
  };
  const versionsOf = async (slug) => ok(await runtime.ask("/__gallery/edit/history", { slug, action: "versions", all: true }), "versions").versions.length;
  const itemOf = (answer, id) => answer.items.find((item) => item.id === id);
  const lineOfWords = (md, words) => {
    const lines = md.replace(/^﻿/, "").split(/\r\n|\n|\r/);
    const at = lines.findIndex((line) => line.includes(words));
    assert.ok(at >= 0, `${JSON.stringify(words)} is in the file`);
    return at + 1;
  };

  // ---------- the format: 批注 on a Markdown file's blocks; past 2 MB shown as its text, none made ----------
  {
    const markdown = formats.byId("markdown");
    assert.equal(markdown.capabilities({ size: 10 }).annotate, true, "a Markdown file takes 批注");
    assert.match(markdown.capabilities({ size: 2_000_001 }).annotate, /none made/, "past 2 MB: why none is made");
  }

  // ---------- V1: only notes, every fixture, by the route and by a command's ask: not a byte of the .md ----------
  {
    let serial = 0;
    const nextId = () => `nt${String(++serial).padStart(6, "0")}`;
    for (const name of SAMPLES) {
      const slug = idOf(name);
      assert.ok(slug, `${name} registered`);
      guard(name);
      for (const via of [viaRoute, viaAsk]) {
        const label = `${name}, ${via.name}`;
        const units = (await unitsOf(slug)).filter(hasWords);
        assert.ok(units.length >= 1, `${label}: blocks with words`);
        // What history keeps first (its list takes the file as it is now): a note made, done, copied keeps none more.
        const kept = await versionsOf(slug);
        const before = await statOf(name);
        const wrote = writes.length;
        const one = textNote(units[0], nextId());
        const whole = blockNote(units.at(-1), nextId());
        const across = acrossNote(units, nextId());
        // Made: words selected, a block, words across blocks.
        let answer = ok(await via.change({ slug, put: one }), `${label}: words`);
        assert.equal(answer.kind, "markdown", `${label}: a Markdown file's`);
        const made = itemOf(answer, one.id);
        assert.ok(made?.lines && made.lines.start >= 1 && made.lines.end >= made.lines.start && made.stale === false, `${label}: its lines: ${JSON.stringify(made)}`);
        assert.equal(made.version, hash16(await fs.readFile(fileOf(name), "utf8")), `${label}: of the file's version now`);
        ok(await via.change({ slug, put: whole }), `${label}: a block`);
        if (across) ok(await via.change({ slug, put: across }), `${label}: across blocks`);
        // Its words changed; placed again on other words; where its words are on the page now (a page's before a commit).
        ok(await via.change({ slug, put: { ...one, text: "改过的批注" } }), `${label}: words changed`);
        const other = textNote(units.at(-1), one.id);
        ok(await via.change({ slug, put: { ...other, text: "改过的批注" } }), `${label}: placed again`);
        ok(await via.change({ slug, anchors: { [one.id]: other.anchor } }), `${label}: anchors told`);
        // Where each stands: done (an Agent's), undone, done, resolved, reopened with words; its 对比.
        ok(await via.change({ slug, done: [one.id, whole.id] }), `${label}: done`);
        ok(await via.change({ slug, undone: [whole.id] }), `${label}: undone`);
        const review = ok(await via.review(slug, one.id), `${label}: its 对比`);
        assert.equal(review.status, "resolved", `${label}: done: 已完成 (no 待你确认 since 2026-12-16)`);
        ok(await via.change({ slug, resolve: [one.id] }), `${label}: resolved`);
        ok(await via.change({ slug, reopen: [one.id], again: "还要再改" }), `${label}: reopened`);
        ok(await via.change({ slug, resolve: [one.id] }), `${label}: resolved again`);
        // Copied (复制批注), listed (gallery notes), settled (gallery check's).
        const copy = ok(await via.copy(slug), `${label}: copy`);
        assert.equal(copy.kind, "markdown");
        assert.ok(copy.items.every((item) => item.lines === null || Number.isInteger(item.lines.start)), `${label}: each with its lines`);
        ok(await via.notes(slug), `${label}: notes`);
        ok(await via.list(slug), `${label}: list`);
        const settled = ok(await via.settle(slug), `${label}: settled`);
        assert.ok(settled.ok, `${label}: settled ok`);
        // Taken out: the resolved ones, one by id, put back (撤销), all of them, put back, all.
        const removedDone = ok(await via.change({ slug, removeDone: true }), `${label}: removeDone`);
        assert.deepEqual(removedDone.removed?.map((item) => item.id), [one.id], `${label}: the resolved one taken out`);
        ok(await via.change({ slug, restore: removedDone.removed }), `${label}: put back`);
        ok(await via.change({ slug, remove: whole.id }), `${label}: one removed`);
        const cleared = ok(await via.change({ slug, clear: true }), `${label}: cleared`);
        ok(await via.change({ slug, restore: cleared.removed }), `${label}: put back`);
        ok(await via.change({ slug, removeIds: cleared.removed.map((item) => item.id), by: "command" }), `${label}: removed by the command`);
        assert.deepEqual(ok(await via.list(slug), `${label}: none left`).items, []);
        // Not a byte of the .md: its hash, size and time; no write of it of any kind; no version more.
        assert.deepEqual(await statOf(name), before, `${label}: the .md as it was`);
        assert.deepEqual(writes.slice(wrote), [], `${label}: nothing wrote the .md`);
        assert.equal(await versionsOf(slug), kept, `${label}: no version more`);
      }
    }
  }

  // ---------- the probes see a write of the .md: a source edit's, through the source writer, the DocumentService, fs's rename ----------
  {
    guard("probe.md");
    const slug = idOf("probe.md");
    const wrote = writes.length;
    const [, edited] = await postTo("folder/source-edit", { slug, source: true, version: { source: `h:${hash16(WEEKLY)}` }, request: "pb000000a1", base: hash16(WEEKLY), units: [{ start: 0, end: 0, text: "一行。\n\n" }] });
    assert.ok(edited.wrote, JSON.stringify(edited).slice(0, 300));
    const seen = writes.slice(wrote).map((each) => each.split(" ")[0]);
    for (const by of ["engine.rewriteFile", "fs.rename"]) assert.ok(seen.includes(by), `the probes see ${by}: ${JSON.stringify(seen)}`);
    assert.ok(seen.some((each) => each.startsWith("mount.")), `the probes see the DocumentService's write: ${JSON.stringify(seen)}`);
  }

  // ---------- V3–V8: an Agent's write; each note found again by its blocks and words, said by its lines ----------
  // Four notes on a weekly report: words in a paragraph, words in bold, a paragraph whole, words across two paragraphs.
  async function weekly(relative) {
    const slug = idOf(relative);
    const units = await unitsOf(slug);
    const unit = (words) => units.find((each) => each.text.includes(words));
    const notes = {
      plain: textNote(unit("接口联调完成"), "wk000001", "接口联调完成"),
      bold: textNote(unit("登录超时"), "wk000002", "登录超时"),
      whole: blockNote(unit("服务器扩容"), "wk000003"),
      across: (() => {
        const [a, b] = [unit("第一段"), unit("第二段")];
        const text = `${a.text}\n${b.text}`;
        const start = text.indexOf("联调完成");
        const end = text.indexOf("本周修了") + 4;
        return { id: "wk000004", text: "跨段", anchor: { kind: "text", blocks: [a.id, b.id], ...excerptOf(text, start, end) } };
      })(),
    };
    for (const note of Object.values(notes)) ok(await viaRoute.change({ slug, put: note }), `${relative}: ${note.id}`);
    return { slug, notes };
  }
  // The Agent's write (its Write tool: the file whole), then the notes read again (a page's list: the check before every answer).
  const agentWrites = async (relative, text) => {
    await fs.writeFile(fileOf(relative), text);
    return ok(await viaRoute.list(idOf(relative)), `${relative}: listed after the Agent's write`);
  };
  const exactAt = (item, line, endLine = line, label = "") => assert.deepEqual([item?.lines?.start, item?.lines?.end, item?.lines?.exact, item?.stale], [line, endLine, true, false], `${label}: ${JSON.stringify(item)}`);
  {
    // V3: ten lines before: each found, its words as they were, its lines ten further.
    const { slug, notes } = await weekly("v3.md");
    const first = ok(await viaRoute.list(slug), "v3 before");
    const text = `${"前言的一行。\n\n".repeat(5)}${WEEKLY}`;
    const after = await agentWrites("v3.md", text);
    assert.deepEqual(after.states, {}, "V3: none lost or ambiguous");
    for (const note of Object.values(notes)) {
      const was = itemOf(first, note.id);
      const now = itemOf(after, note.id);
      assert.equal(now.anchor.quote, note.anchor.quote, `V3 ${note.id}: its words`);
      assert.equal(now.lines.start, was.lines.start + 10, `V3 ${note.id}: ten lines further (${JSON.stringify([was.lines, now.lines])})`);
      assert.equal(now.lines.exact, was.lines.exact, `V3 ${note.id}: as exact as it was`);
    }
    exactAt(itemOf(after, notes.plain.id), lineOfWords(text, "接口联调完成"), undefined, "V3 plain");
    exactAt(itemOf(after, notes.bold.id), lineOfWords(text, "登录超时"), undefined, "V3 bold");
    assert.deepEqual([itemOf(after, notes.whole.id).lines.start, itemOf(after, notes.whole.id).lines.exact], [lineOfWords(text, "服务器扩容"), false], "V3: a block's lines whole");
    exactAt(itemOf(after, notes.across.id), lineOfWords(text, "联调完成"), lineOfWords(text, "本周修了"), "V3 across");
  }
  {
    // V4: the section 风险 moved to the end: its note follows it.
    const { notes } = await weekly("v4.md");
    const text = WEEKLY.replace("## 风险\n\n第三段：服务器扩容还没有批下来，需要再催一次。\n\n", "") + "\n## 风险\n\n第三段：服务器扩容还没有批下来，需要再催一次。\n";
    const after = await agentWrites("v4.md", text);
    assert.deepEqual(after.states, {}, "V4: none lost or ambiguous");
    const whole = itemOf(after, notes.whole.id);
    assert.deepEqual([whole.lines.start, whole.lines.exact, whole.stale], [lineOfWords(text, "服务器扩容"), false, false], `V4: the block where it went: ${JSON.stringify(whole)}`);
    exactAt(itemOf(after, notes.plain.id), lineOfWords(text, "接口联调完成"), undefined, "V4 plain");
  }
  {
    // V5: marks changed (**x** to __x__, a link put on words): the same sentence, exact.
    const { notes } = await weekly("v5.md");
    const text = WEEKLY.replace("**登录超时**", "__登录超时__").replace("接口联调完成", "[接口联调](api.md)完成");
    const after = await agentWrites("v5.md", text);
    assert.deepEqual(after.states, {}, "V5: none lost or ambiguous");
    exactAt(itemOf(after, notes.bold.id), lineOfWords(text, "__登录超时__"), undefined, "V5 bold");
    exactAt(itemOf(after, notes.plain.id), lineOfWords(text, "[接口联调](api.md)完成"), undefined, "V5 a link");
  }
  {
    // V6: its paragraph gone, its words written twice elsewhere with the same words around: ambiguous, 2, never one of them taken
    // for it (its block's id guessed by its words: neither of two alike).
    const { notes } = await weekly("v6.md");
    const second = "第二段：本周修了三个问题，其中**登录超时**最急。";
    const text = WEEKLY.replace(`${second}\n\n`, "").replace("## 风险\n", `## 风险\n\n${second}\n`).replace("## 下周\n", `## 下周\n\n${second}\n`);
    const after = await agentWrites("v6.md", text);
    assert.deepEqual(after.states[notes.bold.id], { state: "ambiguous", count: 2 }, `V6: ambiguous, 2: ${JSON.stringify(after.states)}`);
    const settled = ok(await viaRoute.settle(idOf("v6.md")), "V6 settled");
    assert.ok(settled.notes.ambiguous.some((each) => each.id === notes.bold.id && each.count === 2), `V6: gallery check says it: ${JSON.stringify(settled.notes)}`);
    assert.equal(itemOf(after, notes.bold.id).stale, true, "V6: the lines it was last on, said stale");
    const slug = idOf("v6.md");
    // Its words edited meanwhile (a put of the same anchor): the lines it was last on kept, said stale.
    const lastOn = itemOf(after, notes.bold.id).lines;
    assert.ok(lastOn, "V6: the lines it was last on");
    const reworded = itemOf(ok(await viaRoute.change({ slug, put: { ...itemOf(after, notes.bold.id), text: "改了批注的字" } }), "V6 reworded"), notes.bold.id);
    assert.deepEqual([reworded.text, reworded.lines, reworded.stale], ["改了批注的字", lastOn, true], `V6: reworded, where it was last kept: ${JSON.stringify(reworded)}`);
    assert.deepEqual(itemOf(ok(await viaRoute.list(slug), "V6 reworded, listed"), notes.bold.id).lines, lastOn, "V6: kept so");
    // Placed again on the second (重新指定位置): found there from then on, its lines exact.
    const alike = (await unitsOf(slug)).filter((unit) => unit.text.includes("登录超时"));
    assert.equal(alike.length, 2);
    const again = textNote(alike[1], notes.bold.id, "登录超时");
    const placed = ok(await viaRoute.change({ slug, put: { ...again, text: notes.bold.text } }), "V6 placed again");
    const lines = text.split("\n").flatMap((line, n) => (line.includes("登录超时") ? [n + 1] : []));
    assert.equal(placed.states[notes.bold.id], undefined, "V6: found once placed again");
    exactAt(itemOf(placed, notes.bold.id), lines[1], undefined, "V6 placed again");
  }
  {
    // V7: a paragraph deleted: lost, its words and note kept, nowhere else.
    const { notes } = await weekly("v7.md");
    const was = itemOf(ok(await viaRoute.list(idOf("v7.md")), "v7 before"), notes.whole.id);
    const text = WEEKLY.replace("第三段：服务器扩容还没有批下来，需要再催一次。\n\n", "");
    const after = await agentWrites("v7.md", text);
    assert.deepEqual(after.states[notes.whole.id], { state: "lost" }, "V7: lost");
    const lost = itemOf(after, notes.whole.id);
    assert.deepEqual([lost.text, lost.anchor.quote], [notes.whole.text, notes.whole.anchor.quote], "V7: its words and its note kept");
    assert.deepEqual([lost.lines, lost.stale], [was.lines, true], "V7: the lines it was last on, said stale");
    const settled = ok(await viaRoute.settle(idOf("v7.md")), "V7 settled");
    assert.ok(settled.notes.lost.some((each) => each.id === notes.whole.id), "V7: gallery check says it");
    // Its words edited while lost (a put of the same anchor): still where it was last (上次在第 N 行), in the list and the copy.
    const slug = idOf("v7.md");
    const reworded = itemOf(ok(await viaRoute.change({ slug, put: { ...lost, text: "改了批注的字" } }), "V7 reworded"), notes.whole.id);
    assert.deepEqual([reworded.text, reworded.lines, reworded.stale], ["改了批注的字", was.lines, true], `V7: reworded, where it was last: ${JSON.stringify(reworded)}`);
    assert.deepEqual(itemOf(ok(await viaRoute.list(slug), "V7 reworded, listed"), notes.whole.id).lines, was.lines, "V7: kept so");
    const copied = ok(await viaRoute.copy(slug), "V7 copied").items.find((item) => item.text === "改了批注的字");
    assert.deepEqual([copied?.lines, copied?.state], [was.lines, "lost"], `V7: copied with its lines: ${JSON.stringify(copied)}`);
  }
  {
    // V8: the sentence on its line replaced by another: lost, never moved onto the new one by its old line number.
    const { notes } = await weekly("v8.md");
    const was = itemOf(ok(await viaRoute.list(idOf("v8.md")), "v8 before"), notes.plain.id);
    const text = WEEKLY.replace("第一段：项目按计划推进，接口联调完成。", "第一段：今天的天气不错，大家去吃了午饭。");
    const after = await agentWrites("v8.md", text);
    assert.equal(after.states[notes.plain.id]?.state, "lost", `V8: lost: ${JSON.stringify(after.states)}`);
    const lost = itemOf(after, notes.plain.id);
    assert.equal(lost.anchor.quote, "接口联调完成", "V8: its words as they were, never the new sentence's");
    assert.deepEqual([lost.lines, lost.stale], [was.lines, true], "V8: only where it was last (上次在第 N 行), stale");
  }

  // ---------- V9: each note of its version; the reader's source edit, the Agent's write and the notes at once ----------
  {
    const slug = idOf("v9.md");
    const units = await unitsOf(slug);
    const first = textNote(units.find((each) => each.text.includes("接口联调")), "ty000001", "接口联调");
    const v0 = await fs.readFile(fileOf("v9.md"), "utf8");
    assert.equal(itemOf(ok(await viaRoute.change({ slug, put: first }), "V9 first"), first.id).version, hash16(v0), "V9: of the file's version then");
    // The reader's source edit (B3, its source page open alone: no document page listens) and a note made, at once; then the
    // Agent's write and another note, at once; then a settle.
    const at = v0.indexOf("第四段");
    const edit = postTo("folder/source-edit", { slug, source: true, version: { source: `h:${hash16(v0)}` }, request: "ty000000a1", base: hash16(v0), units: [{ start: at, end: at, text: "读者在源码里加的一段。\n\n" }] });
    const second = textNote(units.find((each) => each.text.includes("登录超时")), "ty000002", "登录超时");
    const [edited, madeSecond] = await Promise.all([edit, viaRoute.change({ slug, put: second })]);
    assert.ok(edited[1].wrote, `V9: the reader's edit written: ${JSON.stringify(edited[1]).slice(0, 300)}`);
    ok(madeSecond, "V9 second");
    const v1 = await fs.readFile(fileOf("v9.md"), "utf8");
    assert.equal(v1, v0.slice(0, at) + "读者在源码里加的一段。\n\n" + v0.slice(at), "V9: the reader's words, byte for byte");
    const agent = v1.replace("## 下周", "Agent 加的一段。\n\n## 下周");
    const third = textNote(units.find((each) => each.text.includes("服务器扩容")), "ty000003", "服务器扩容");
    const [, madeThird] = await Promise.all([fs.writeFile(fileOf("v9.md"), agent), viaRoute.change({ slug, put: third })]);
    ok(madeThird, "V9 third");
    ok(await viaRoute.settle(slug), "V9 settled");
    const after = ok(await viaRoute.list(slug), "V9 after");
    assert.equal(await fs.readFile(fileOf("v9.md"), "utf8"), agent, "V9: the Agent's words and the reader's, nothing of a note's");
    assert.deepEqual(after.states, {}, "V9: every note found");
    assert.deepEqual(after.items.map((item) => item.id).sort(), [first.id, second.id, third.id], "V9: none lost");
    assert.equal(itemOf(after, first.id).version, hash16(v0), "V9: the first of the version it was made at");
    assert.ok([hash16(v0), hash16(v1)].includes(itemOf(after, second.id).version), "V9: the second of the file's version as it was made");
    assert.ok([hash16(v1), hash16(agent)].includes(itemOf(after, third.id).version), "V9: the third too");
    for (const [note, words] of [[first, "接口联调"], [second, "登录超时"], [third, "服务器扩容"]]) exactAt(itemOf(after, note.id), lineOfWords(agent, words), undefined, `V9 ${note.id}`);
  }

  // ---------- the check after a write that no page is told of ----------
  {
    // A source edit with its source page alone (sourceWritten: no document page to announce it to): the notes checked all the
    // same, their lines in annotations.json following the edit with no request of them.
    const slug = idOf("after.md");
    const units = await unitsOf(slug);
    const note = textNote(units.find((each) => each.text.includes("准备发布")), "af000001", "准备发布");
    const was = itemOf(ok(await viaRoute.change({ slug, put: note }), "after: made"), note.id);
    const text = await fs.readFile(fileOf("after.md"), "utf8");
    const [, edited] = await postTo("folder/source-edit", { slug, source: true, version: { source: `h:${hash16(text)}` }, request: "af000000a1", base: hash16(text), units: [{ start: 0, end: 0, text: "加在最前面的一行。\n\n" }] });
    assert.ok(edited.wrote, JSON.stringify(edited).slice(0, 300));
    const notesFile = states.for(slug).annotations;
    const placed = await until(async () => {
      const kept = JSON.parse(await fs.readFile(notesFile, "utf8")).items.find((item) => item.id === note.id);
      return kept?.place?.startLine === was.lines.start + 2 ? kept : null;
    }, "the place followed the source edit, no request of the notes");
    assert.equal(placed.place.version, hash16(await fs.readFile(fileOf("after.md"), "utf8")), "of the file's version now");
  }

  // ---------- a file shown as its text: its notes as kept, none made, the rest handled; nothing of the .md written ----------
  // Past 2 MB (UTF-8): each one's words looked for in its lines (md-notes-raw: a worker reads it a window at a time), found once, the
  // lines they are on now (those of its first and last character), not stale, of the file's version; never written for it
  // (annotations.json's place as it was). Not UTF-8: its lines as kept, stale.
  for (const [relative, reason, bytes] of [
    ["raw-large.md", "large", () => Buffer.from(`${WEEKLY}\n${"一行很长的字。".repeat(100_000)}\n`)],
    ["raw-encoding.md", "encoding", () => Buffer.concat([Buffer.from(WEEKLY), Buffer.from([0xff, 0xfe, 0x0a])])],
  ]) {
    const slug = idOf(relative);
    const units = await unitsOf(slug);
    const note = textNote(units.find((each) => each.text.includes("接口联调")), "rw000001", "接口联调");
    const later = textNote(units.find((each) => each.text.includes("登录超时")), "rw000002", "登录超时");
    const made = itemOf(ok(await viaRoute.change({ slug, put: note }), `${reason}: made`), note.id);
    ok(await viaRoute.change({ slug, put: later }), `${reason}: another`);
    const placeThen = JSON.parse(await fs.readFile(states.for(slug).annotations, "utf8")).items.find((item) => item.id === note.id)?.place;
    await fs.writeFile(fileOf(relative), bytes());
    guard(relative);
    const before = await statOf(relative);
    const wrote = writes.length;
    const listed = ok(await viaRoute.list(slug), `${reason}: listed`);
    assert.equal(listed.why, reason, `${reason}: why none is made`);
    assert.deepEqual(listed.states ?? {}, {}, `${reason}: none said lost (nothing checked)`);
    const kept = itemOf(listed, note.id);
    const looked = reason !== "encoding";
    const linesThen = looked ? { start: made.lines.start, end: made.lines.end, exact: true } : made.lines;
    assert.deepEqual([kept.text, kept.anchor.quote, kept.lines, kept.stale], [note.text, note.anchor.quote, linesThen, !looked], `${reason}: ${looked ? "found by its words, their lines" : "as kept, its lines stale"}: ${JSON.stringify(kept)}`);
    if (looked) {
      assert.equal(kept.place?.version, hash16(bytes()), `${reason}: its lines of the file now`);
      assert.deepEqual(itemOf(listed, later.id).lines, { start: lineOfWords(WEEKLY, "登录超时"), end: lineOfWords(WEEKLY, "登录超时"), exact: true }, `${reason}: the other's words found too (through its marks)`);
      const keptPlace = JSON.parse(await fs.readFile(states.for(slug).annotations, "utf8")).items.find((item) => item.id === note.id)?.place;
      assert.ok(placeThen?.version, `${reason}: a place kept: ${JSON.stringify(placeThen)}`);
      assert.deepEqual(keptPlace, placeThen, `${reason}: annotations.json's place as it was, none written for it`);
    }
    assert.deepEqual(ok(await viaAsk.list(slug), `${reason}: the command's list`).items.map((item) => item.id), [note.id, later.id]);
    const copy = ok(await viaRoute.copy(slug), `${reason}: copied`);
    assert.deepEqual([copy.why, copy.items.length, copy.title], [reason, 2, relative.replace(/\.md$/, "")], `${reason}: copied as kept, named by its file`);
    const refused = await viaRoute.change({ slug, put: textNote(units[0], "rw000009") });
    assert.deepEqual([refused[0], refused[1].reason, refused[1].why], [409, "raw", reason], `${reason}: a new one refused`);
    const elsewhere = await viaRoute.change({ slug, put: { ...note, anchor: later.anchor } });
    assert.equal(elsewhere[0], 409, `${reason}: placed again refused (no view to find it by)`);
    // Its words changed: the lines it was last on kept (none worked out again on a file shown as its text), in the list, the
    // command's notes and annotations.json.
    const reworded = itemOf(ok(await viaRoute.change({ slug, put: { ...note, text: "改过的字" } }), `${reason}: its words changed`), note.id);
    assert.deepEqual([reworded.text, reworded.lines, reworded.stale], ["改过的字", linesThen, !looked], `${reason}: reworded, where it was last: ${JSON.stringify(reworded)}`);
    assert.deepEqual(itemOf(ok(await viaRoute.notes(slug), `${reason}: notes`), note.id)?.lines, linesThen, `${reason}: gallery notes says it`);
    const place = JSON.parse(await fs.readFile(states.for(slug).annotations, "utf8")).items.find((item) => item.id === note.id)?.place;
    assert.deepEqual([place?.startLine, place?.endLine], [made.lines.start, made.lines.end], `${reason}: its place kept: ${JSON.stringify(place)}`);
    ok(await viaRoute.change({ slug, done: [note.id] }), `${reason}: done`);
    ok(await viaRoute.change({ slug, resolve: [note.id] }), `${reason}: resolved`);
    ok(await viaRoute.change({ slug, remove: later.id }), `${reason}: one removed`);
    ok(await viaRoute.settle(slug), `${reason}: settled`);
    assert.deepEqual(ok(await viaRoute.list(slug), `${reason}: left`).items.map((item) => [item.id, item.status, item.text]), [[note.id, "resolved", "改过的字"]]);
    // The last one removed (written as any change, never read against a view of the file), and put back.
    const last = ok(await viaRoute.change({ slug, remove: note.id }), `${reason}: the last removed`);
    assert.deepEqual([last.items, last.why], [[], reason], `${reason}: none left`);
    assert.deepEqual(ok(await viaAsk.list(slug), `${reason}: none listed`).items, [], `${reason}: its removal written`);
    const cleared = ok(await viaRoute.change({ slug, restore: [{ ...note, text: "改过的字", status: "resolved" }] }), `${reason}: put back`);
    assert.deepEqual(cleared.items.map((item) => item.id), [note.id], `${reason}: back`);
    ok(await viaRoute.change({ slug, clear: true }), `${reason}: cleared`);
    assert.deepEqual(ok(await viaRoute.list(slug), `${reason}: cleared, listed`).items, [], `${reason}: cleared written`);
    assert.deepEqual(await statOf(relative), before, `${reason}: the .md as it was`);
    assert.deepEqual(writes.slice(wrote), [], `${reason}: nothing wrote the .md`);
  }

  // ---------- a new note with an Agent's write landing in the middle of its put: written, never answered and dropped ----------
  // The write lands as the put keeps the file among its versions (its history's folder made): after the change read the file, before
  // its check reads it again. Saved as GBK or appended past 2 MB (shown as its text from then on: the note written as made, `why`),
  // or deleted (written as made, found once the file is back).
  for (const [relative, why, lands] of [
    ["turn-encoding.md", "encoding", (file) => fsSync.writeFileSync(file, Buffer.concat([Buffer.from(WEEKLY), Buffer.from([0xc4, 0xe3, 0xba, 0xc3, 0x0a])]))],
    ["turn-large.md", "large", (file) => fsSync.writeFileSync(file, `${WEEKLY}\n${"一行很长的字。".repeat(100_000)}\n`)],
    ["turn-gone.md", null, (file) => fsSync.rmSync(file)],
  ]) {
    const slug = idOf(relative);
    const note = textNote((await unitsOf(slug)).find((each) => each.text.includes("接口联调")), `tn${hash16(relative).slice(0, 6)}`, "接口联调");
    let armed = true;
    const mkdir = fs.mkdir;
    fs.mkdir = async function landing(directory, ...rest) {
      if (armed && /history/i.test(String(directory))) {
        armed = false;
        lands(fileOf(relative));
      }
      return mkdir.call(this, directory, ...rest);
    };
    let made;
    try {
      made = await viaRoute.change({ slug, put: note });
    } finally {
      fs.mkdir = mkdir;
    }
    assert.equal(armed, false, `${relative}: the write landed in the put's middle`);
    const answer = ok(made, `${relative}: made`);
    assert.ok(itemOf(answer, note.id), `${relative}: in the answer`);
    assert.equal(answer.why, why ?? undefined, `${relative}: why it is shown as its text: ${JSON.stringify(answer).slice(0, 300)}`);
    const kept = await fs.readFile(states.for(slug).annotations, "utf8").catch(() => null);
    assert.deepEqual(kept === null ? null : JSON.parse(kept).items.map((item) => item.id), [note.id], `${relative}: written`);
    if (why) {
      const listed = ok(await viaRoute.list(slug), `${relative}: listed`);
      assert.deepEqual([listed.items.map((item) => item.id), listed.why], [[note.id], why], `${relative}: listed as made`);
    } else {
      assert.equal((await viaRoute.list(slug))[0], 404, `${relative}: its file gone`);
      await fs.writeFile(fileOf(relative), WEEKLY);
      const listed = ok(await viaRoute.list(slug), `${relative}: back`);
      assert.deepEqual([listed.items.map((item) => item.id), listed.states], [[note.id], {}], `${relative}: found once the file is back`);
      exactAt(itemOf(listed, note.id), lineOfWords(WEEKLY, "接口联调"), undefined, `${relative}: back`);
    }
  }

  // The reader's source edit (B3, its source page alone: theirs, by "reader" among its versions): the file as it is into `next`, one splice.
  const readerWrites = async (relative, next, request) => {
    const was = await fs.readFile(fileOf(relative), "utf8");
    let start = 0;
    while (start < was.length && start < next.length && was[start] === next[start]) start++;
    let end = 0;
    while (end < was.length - start && end < next.length - start && was[was.length - 1 - end] === next[next.length - 1 - end]) end++;
    const [, answer] = await postTo("folder/source-edit", { slug: idOf(relative), source: true, version: { source: `h:${hash16(was)}` }, request, base: hash16(was), units: [{ start, end: was.length - end, text: next.slice(start, next.length - end) }] });
    assert.ok(answer.wrote, `${relative}: the reader's edit written: ${JSON.stringify(answer).slice(0, 300)}`);
    assert.equal(await fs.readFile(fileOf(relative), "utf8"), next, `${relative}: the reader's edit, byte for byte`);
  };

  // ---------- V15: 待你确认's 对比 (D8): its words first; its marks changed alone, the .md's lines around the note's ----------
  {
    // The pure parts. lineBefore: a line kept is its own there; one put in, the line of before kept or taken out before it.
    const was = "a\nb\nc\nd\n";
    assert.equal(lineBefore(was, "a\nx\nb\nc\nd\n", 3), 2, "a line kept: its line before");
    assert.equal(lineBefore(was, "a\nx\nb\nc\nd\n", 2), 1, "a line put in: the line before it");
    assert.equal(lineBefore(was, "x\na\nb\nc\nd\n", 1), 1, "put in first: 1");
    assert.equal(lineBefore(was, "a\nB\nc\nd\n", 2), 2, "changed (taken out, put in): the line it took the place of");
    assert.equal(lineBefore(was, was, 9), null, "no such line");
    // linesTouchedBy and reviewRows' agent: a line taken out and the one put in its place are the Agent's where either was touched.
    const touched = linesTouchedBy([["a\nb\nc\nd\n", "a\nB\nc\nd\n"]]);
    assert.deepEqual([touched("b"), touched("B"), touched("a"), touched("C")], [true, true, false, false], "the Agent's lines");
    const rows = reviewRows("a\nb\nc\nd\n", "a\nB\nC\nd\n", 2, { agent: touched }).rows;
    assert.deepEqual(rows.map((row) => [row.kind, row.text, row.mine === true]), [["same", "a", false], ["del", "b", false], ["del", "c", true], ["add", "B", false], ["add", "C", true], ["same", "d", false]], "the reader's own lines mine");
    assert.ok(reviewRows("a\nb\n", "a\nB\n", 2).rows.every((row) => !row.mine), "none told: none mine");
    // marksReview: the words' 对比 kept where they show a change near, or the file is the same; the lines where they do not.
    const near = { unit: "block", rows: [{ kind: "del", text: "x" }, { kind: "add", text: "y" }], near: true, changed: 1 };
    const none = { unit: "block", rows: [{ kind: "same", text: "x" }], near: false, changed: 0 };
    const elsewhere = { unit: "block", rows: [{ kind: "same", text: "x" }], near: false, changed: 1 };
    const before = WEEKLY;
    const marks = WEEKLY.replace("**登录超时**", "*登录超时*");
    assert.equal(marksReview(before, marks, near, { line: 7 }), near, "words changed near: by blocks");
    assert.equal(marksReview(before, before, none, { line: 7 }), none, "the file the same: by blocks");
    assert.equal(marksReview(before, marks, null, { line: 7 }), null, "neither found: null");
    const lined = marksReview(before, marks, none, { line: 7 });
    assert.deepEqual([lined.unit, lined.line, lined.near, lined.changed], ["line", 7, true, 2], `marks alone: by lines: ${JSON.stringify(lined)}`);
    assert.deepEqual(lined.rows.filter((row) => row.kind !== "same").map((row) => [row.kind, row.a ?? row.b, row.text]), [["del", 7, "第二段：本周修了三个问题，其中**登录超时**最急。"], ["add", 7, "第二段：本周修了三个问题，其中*登录超时*最急。"]]);
    const far = marksReview(before, marks, none, { line: 15 });
    assert.deepEqual([far.unit, far.near, far.changed], ["line", false, 2], "marks changed elsewhere alone: none near, how many lines elsewhere");
    assert.equal(marksReview(before, marks.replace("准备发布", "准备上线"), elsewhere, { line: 15 }).unit, "line", "words elsewhere, marks near: by lines");
    assert.equal(marksReview(before, marks, elsewhere, { line: 1 }), elsewhere, "words elsewhere, no line changed near: by blocks");
    assert.equal(marksReview(before, marks, elsewhere, { line: null }), elsewhere, "words elsewhere, no line known: by blocks");
    const unknown = marksReview(before, marks, none, { line: null });
    assert.deepEqual([unknown.unit, unknown.line, unknown.near], ["line", null, true], "marks alone, no line known: the first rows of what changed");
    // readerEdits (a plain page's, shared): a line changed in part, a line put in, lines taken out.
    assert.deepEqual(readerEdits(before, before.replace("**登录超时**", "*登录超时*")).edited, [{ line: 7, before: "…修了三个问题，其中**登录超时**最急。", after: "…修了三个问题，其中*登录超时*最急。" }]);
  }
  {
    // Through the server: a note made, the Agent's write, its done, its 对比.
    const reviewed = async (relative, words, next, { reader = null } = {}) => {
      const slug = idOf(relative);
      const note = textNote((await unitsOf(slug)).find((unit) => unit.text.includes(words)), `rv${hash16(relative).slice(0, 6)}`, words);
      ok(await viaRoute.change({ slug, put: note }), `${relative}: made`);
      if (next !== null) await agentWrites(relative, next);
      if (reader) await readerWrites(relative, reader(await fs.readFile(fileOf(relative), "utf8")), `rq${hash16(relative).slice(0, 8)}`);
      ok(await viaRoute.change({ slug, done: [note.id] }), `${relative}: done`);
      const review = ok(await viaRoute.review(slug, note.id), `${relative}: its 对比`);
      assert.equal(review.status, "resolved", `${relative}: done: 已完成 (no 待你确认 since 2026-12-16)`);
      return review;
    };
    const changes = (review) => review.rows.filter((row) => row.kind === "del" || row.kind === "add").map((row) => [row.kind, row.kind === "add" ? row.b : row.a, row.text]);
    // Its words changed: by blocks, as a Gallery document's.
    const words = await reviewed("rv-words.md", "登录超时", WEEKLY.replace("其中**登录超时**最急", "其中**登录超时**已经修好"));
    assert.deepEqual([words.unit, words.near], ["block", true], `words changed: by blocks: ${JSON.stringify(words)}`);
    assert.ok(words.rows.some((row) => row.kind === "add" && row.text.includes("已经修好")), "its words' rows");
    // Its marks alone (bold made italic: `__x__` between CJK characters is no emphasis, its underscores words of the view): by
    // the .md's lines around the note's (before: the words' 对比, every block the same, said 文件没有改动).
    const bold = await reviewed("rv-marks.md", "登录超时", WEEKLY.replace("**登录超时**", "*登录超时*"));
    assert.deepEqual([bold.unit, bold.line, bold.near, bold.changed], ["line", 7, true, 2], `marks alone: by lines: ${JSON.stringify(bold)}`);
    assert.deepEqual(changes(bold), [["del", 7, "第二段：本周修了三个问题，其中**登录超时**最急。"], ["add", 7, "第二段：本周修了三个问题，其中*登录超时*最急。"]]);
    assert.ok(bold.rows.every((row) => !row.mine), "the Agent's alone: none mine");
    const link = await reviewed("rv-link.md", "接口联调完成", WEEKLY.replace("接口联调完成", "[接口联调](api.md)完成"));
    assert.deepEqual([link.unit, link.line], ["line", 5], `a link put on its words: by lines: ${JSON.stringify(link)}`);
    assert.deepEqual(changes(link), [["del", 5, "第一段：项目按计划推进，接口联调完成。"], ["add", 5, "第一段：项目按计划推进，[接口联调](api.md)完成。"]]);
    // Marks changed elsewhere alone: by lines, none near, how many elsewhere (这一处前后几行没有改动（文件别处改了 2 行）).
    const far = await reviewed("rv-far.md", "准备发布", WEEKLY.replace("**登录超时**", "*登录超时*"));
    assert.deepEqual([far.unit, far.near, far.changed], ["line", false, 2], `marks elsewhere: ${JSON.stringify(far)}`);
    // Words changed elsewhere, nothing near: by blocks (这一处前后几块没有改动（文档别处改了 1 块）).
    const elsewhere = await reviewed("rv-elsewhere.md", "准备发布", WEEKLY.replace("接口联调完成", "接口联调已经完成"));
    assert.deepEqual([elsewhere.unit, elsewhere.near, elsewhere.changed], ["block", false, 1], `words elsewhere: ${JSON.stringify(elsewhere)}`);
    // Marks near and words elsewhere: the lines near.
    const both = await reviewed("rv-both.md", "登录超时", WEEKLY.replace("**登录超时**", "*登录超时*").replace("准备发布候选版本", "准备发布正式版本"));
    assert.deepEqual([both.unit, both.near], ["line", true], `marks near, words elsewhere: ${JSON.stringify(both)}`);
    assert.deepEqual(changes(both).map(([kind, line]) => [kind, line]), [["del", 7], ["add", 7]], "the lines near the note's alone");
    // The Agent's marks and the reader's (a source edit after the Agent's write, before its done): the reader's lines `mine`.
    const mine = await reviewed("rv-mine.md", "登录超时", WEEKLY.replace("**登录超时**", "*登录超时*"), { reader: (text) => text.replace("接口联调完成", "**接口联调**完成") });
    assert.equal(mine.unit, "line", JSON.stringify(mine));
    assert.deepEqual(mine.rows.filter((row) => row.kind !== "same").map((row) => [row.kind, row.kind === "add" ? row.b : row.a, row.mine === true]), [["del", 5, true], ["add", 5, true], ["del", 7, false], ["add", 7, false]], `the reader's line mine, the Agent's not: ${JSON.stringify(mine.rows)}`);
    assert.equal(mine.agentWrote, undefined, "an Agent wrote");
    // The reader's marks alone (no Agent's write between): agentWrote false, every row the reader's.
    const own = await reviewed("rv-own.md", "登录超时", null, { reader: (text) => text.replace("**登录超时**", "*登录超时*") });
    assert.deepEqual([own.unit, own.agentWrote, own.rows.filter((row) => row.kind !== "same").every((row) => row.mine)], ["line", false, true], `the reader's own: ${JSON.stringify(own)}`);
  }

  // ---------- the reader's own edits copied (editsSince): by the .md's lines, marks alone among them ----------
  {
    const relative = "ed.md";
    const slug = idOf(relative);
    const note = textNote((await unitsOf(slug)).find((unit) => unit.text.includes("准备发布")), "ed000001", "准备发布");
    ok(await viaRoute.change({ slug, put: note }), "ed: made");
    const first = ok(await viaRoute.copy(slug), "ed: copied first");
    assert.equal(first.edited, undefined, "nothing of the reader's yet");
    // The reader's words (line 5), marks alone (line 7) and a paragraph put in (after line 11), in Gallery (a source edit: theirs).
    const next = WEEKLY.replace("接口联调完成", "接口联调全部完成").replace("**登录超时**", "*登录超时*").replace("需要再催一次。\n", "需要再催一次。\n\n读者加的一段。\n");
    await readerWrites(relative, next, "rqed000001");
    const copied = ok(await viaRoute.copy(slug), "ed: copied after the reader's edits");
    assert.deepEqual(copied.edited, [
      { line: 5, before: "…按计划推进，接口联调完成。", after: "…按计划推进，接口联调全部完成。" },
      { line: 7, before: "…修了三个问题，其中**登录超时**最急。", after: "…修了三个问题，其中*登录超时*最急。" },
      { line: 12, before: "", after: " ⏎ 读者加的一段。" },
    ], `ed: by its lines: ${JSON.stringify(copied.edited)}`);
    assert.ok(copied.edited.every((edit) => !("block" in edit)), "no block id: the .md has none");
    assert.equal(ok(await viaRoute.copy(slug), "ed: copied again").edited, undefined, "copied: none since");
    // The Agent's write: the reader's edits before it no more (the Agent read the file as it was); one after it alone.
    await agentWrites(relative, `${next}\nAgent 加的一行。\n`);
    assert.equal(ok(await viaRoute.copy(slug), "ed: after the Agent's write").edited, undefined, "none after the Agent's write");
    const last = (await fs.readFile(fileOf(relative), "utf8")).replace("第四段：", "第四段（读者）：");
    await readerWrites(relative, last, "rqed000002");
    assert.deepEqual(ok(await viaRoute.copy(slug), "ed: the reader's after the Agent's").edited, [{ line: lineOfWords(last, "第四段（读者）"), before: "第四段：准备发布候选版本。", after: "第四段（读者）：准备发布候选版本。" }]);
  }

  // ---------- the pages of a Markdown file told its notes changed (5a-J's rule, a Gallery document's) ----------
  {
    const slug = idOf("told.md");
    const said = [];
    const controller = new AbortController();
    fetch(`${origin}/__gallery/events?slug=${slug}`, { signal: controller.signal }).then(async (response) => {
      const decoder = new TextDecoder();
      for await (const chunk of response.body) said.push(...decoder.decode(chunk, { stream: true }).split("\n\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)));
    }).catch(() => {});
    await until(() => said.length > 0, "listening");
    const units = await unitsOf(slug);
    const made = ok(await viaRoute.change({ slug, put: textNote(units.find(hasWords), "td000001") }), "told: made");
    await until(() => said.includes(`notes ${made.version}`), "told the notes' version");
    controller.abort();
  }

  // ---------- the lifecycle: renamed, moved, deleted and put back, copied, converted ----------
  {
    const slug = idOf("life.md");
    const units = await unitsOf(slug);
    ok(await viaRoute.change({ slug, put: textNote(units.find(hasWords), "lf000001") }), "life: made");
    const has = async (what) => assert.deepEqual(ok(await viaRoute.list(slug), what).items.map((item) => item.id), ["lf000001"], what);
    assert.equal((await lifecycle.rename(runtime.side(), { fileId: slug, name: "life-2.md" })).ok, true);
    assert.equal(idOf("life-2.md"), slug, "renamed: its file id");
    await has("renamed: its notes along");
    assert.equal((await lifecycle.move(runtime.side(), { fileId: slug, to: "sub" })).ok, true);
    assert.equal(idOf("sub/life-2.md"), slug, "moved: its file id");
    await has("moved: its notes along");
    const copy = await lifecycle.duplicate(runtime.side(), { fileId: slug });
    assert.equal(copy.ok, true, JSON.stringify(copy));
    assert.deepEqual(ok(await viaRoute.list(copy.fileId), "the copy").items, [], "a copy: none of its notes (D12)");
    const converted = await lifecycle.convert(runtime.side(), { fileId: slug, to: "gallery-html" });
    assert.equal(converted.ask, "lossy", `converted: asked first: ${JSON.stringify(converted)}`);
    assert.ok(JSON.stringify(converted.losses).includes("批注"), `its notes a loss: ${JSON.stringify(converted.losses)}`);
    const binned = await lifecycle.remove(runtime.side(), { fileId: slug });
    assert.equal(binned.ok, true, JSON.stringify(binned));
    const back = await lifecycle.restore(runtime.side(), { undo: binned.undo });
    assert.equal(back.ok, true, JSON.stringify(back));
    await has("deleted and put back: its notes as they were");
    // Renamed outside (another program, the folder read again): the registry knows it by its inode and words, its id and notes along.
    await fs.rename(fileOf("sub/life-2.md"), fileOf("sub/life-3.md"));
    await runtime.refresh();
    assert.equal(idOf("sub/life-3.md"), slug, "renamed outside: its file id");
    await has("renamed outside: its notes along");
  }

  console.log(`md-notes: a Markdown file's 批注 through the server: ${SAMPLES.length} fixtures by the route and by a command's ask with not a byte of the .md written (hash, size, time; the store, the DocumentService, the source writer, fs), an Agent's writes (V3–V8), the reader's source edit with the Agent's write and the notes at once (V9), the check after a write no page hears, a file shown as its text, a note's words changed where it is not found (its lines kept), an Agent's write in the middle of a put (the note written), 待你确认's 对比 by words and, its marks changed alone, by the .md's lines (V15), the reader's own edits copied by its lines, its pages told, renamed, moved, copied, converted, deleted and put back, renamed outside.`);
} finally {
  server.closeAllConnections?.();
  server.close();
  await runtime.close?.();
}

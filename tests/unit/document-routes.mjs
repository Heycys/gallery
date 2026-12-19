import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { captureLayout, prepareBlock } from "../../src/editor/page/core.mjs";
import { instrument } from "../../src/editor/source.mjs";
import { sharedDocumentService } from "../../src/server/document-service.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { galleryText } from "./folder-env.mjs";

// 1c's acceptance through the real routes: a Markdown block
// changed (POST /__gallery/edit/commit), a table's value changed, a CSV's and a JSONL's (POST /__gallery/folder/data-edit),
// and a version restored (POST /__gallery/edit/history) of a Gallery document, a Markdown document, a plain page and a
// data file: each through the one DocumentService of the process (its events say the write, by the file's key), a request
// sent again answered as it was (`again`, nothing written twice), someone else's write met as before (a conflict on the
// page's card, a row changed refused, an undo after it refused), and the answers otherwise what they were. Then the bytes:
// a Markdown file with a byte-order mark, mixed line endings, no last line ending and characters beyond the BMP, a word
// typed in each through the route, every byte outside the paragraph as it was; correct writes, safe refusals and silent
// corruptions counted (the last 0).

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-document-routes-"));
const TOKEN = "c".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
const documents = sharedDocumentService();
const writesOf = (key) => documents.events().filter((event) => event.kind === "write" && event.key === key).length;

// ---------- a local folder through its runtime ----------
const root = path.join(temporary, "notes");
await fs.mkdir(root, { recursive: true });
const PLAN = "# 计划\n\n第一段，原来的字。\n\n第二段。\n";
await fs.writeFile(path.join(root, "plan.md"), PLAN);
await fs.writeFile(path.join(root, "data.csv"), "id,city\r\n1,上海\r\n2,北京\r\n");
await fs.writeFile(path.join(root, "log.jsonl"), '{"id":1,"msg":"a"}\n{"id":2,"msg":"b"}\n');
await fs.writeFile(path.join(root, "page.html"), "<!doctype html><title>页</title><p>第一版</p>\n");
await fs.writeFile(path.join(root, "alpha.html"), await galleryText("第一篇", { body: "<p>第一段。</p>" }));
const runtime = createFolderRuntime({ id: "fp-dr0001", root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
assert.equal(runtime.documents, documents, "the folder's runtime writes through the process's one DocumentService");
const folderServer = http.createServer((request, response) => runtime.handle(request, response, () => { response.statusCode = 404; response.end(); }));
await new Promise((resolve) => folderServer.listen(0, "127.0.0.1", resolve));
folderServer.keepAliveTimeout = 60000;
const folder = `http://127.0.0.1:${folderServer.address().port}`;
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative).id;
const post = (origin, route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const file = (relative) => fs.readFile(path.join(root, relative), "utf8");

// A page opened on a Markdown document as the folder's engine serves it (its text, its opening kept), its commits built by
// the real page's module in jsdom (src/editor/page/commit.mjs), sent through the route.
async function opened(slug) {
  const edits = runtime.edits();
  const report = await edits.read(slug);
  const { html, map } = instrument(report.text);
  map.profile = "markdown";
  edits.opened(report.text);
  const { document } = new JSDOM(html).window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  const page = { known: report.version };
  page.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  page.type = (words, html2) => { [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words)).innerHTML = html2; };
  page.send = async (request) => {
    const built = page.commits.build();
    const body = { slug, opening: map.version, known: page.known, ...built.request, request };
    const answer = await post(folder, "/__gallery/edit/commit", body);
    if (answer.body.ok) {
      page.known = answer.body.version;
      page.commits.apply(built.pending, answer.body);
    }
    return { ...answer, body: answer.body, sent: body };
  };
  return page;
}
const results = [];

try {
  // ---------- 1. a Markdown block changed ----------
  {
    const id = idOf("plan.md");
    const page = await opened(id);
    page.type("原来的字", "第一段，改过的字。");
    const writes = writesOf(id);
    const first = await page.send("mdcommit01");
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual([first.body.ok, first.body.wrote, first.body.texts.map((entry) => entry.status)], [true, true, ["applied"]], "the receipt as before");
    assert.equal(await file("plan.md"), PLAN.replace("原来的字", "改过的字"), "that paragraph's words alone");
    assert.equal(writesOf(id), writes + 1, "written by the DocumentService (its event, by the file id)");
    // Sent again (its answer lost): the same receipt, nothing written twice.
    const again = await post(folder, "/__gallery/edit/commit", first.sent);
    assert.deepEqual([again.status, again.body.again, again.body.version], [200, true, first.body.version], "the same request id: the same receipt");
    assert.equal(writesOf(id), writes + 1, "not written twice");
    const other = await post(folder, "/__gallery/edit/commit", { ...first.sent, texts: [] });
    assert.deepEqual([other.status, other.body.reason], [409, "request"], "the same id with other contents: refused, as before");
    // Someone else changed the same words meanwhile: a conflict on the page's card, the rest written.
    const next = await opened(id);
    await fs.writeFile(path.join(root, "plan.md"), (await file("plan.md")).replace("改过的字。", "改过的字，他们的。"));
    next.type("改过的字", "第一段，改过的字，我的。");
    const clash = await next.send("mdcommit02");
    assert.equal(clash.status, 200);
    assert.deepEqual(clash.body.texts.map((entry) => [entry.status, entry.reason]), [["conflict", "changed"]], "both changed it: a conflict card (changed), as before");
    assert.ok((await file("plan.md")).includes("他们的"), "the other's words kept");
    results.push(["Markdown 块", first.body.wrote, again.body.again, `${clash.body.texts[0].status}/${clash.body.texts[0].reason}`]);
  }

  // ---------- 2. a table's value changed: a CSV's, a JSONL's ----------
  {
    const configOf = (html) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([^<]*)<\/script>/.exec(html)[1]);
    for (const [name, op, expect, outside] of [
      ["data.csv", (row) => ({ kind: "cell", n: 1, h: row.h, col: 1, words: "广州" }), "id,city\r\n1,广州\r\n2,北京\r\n", (text) => text.replace("2,北京", "2,天津")],
      ["log.jsonl", (row) => ({ kind: "cell", n: 1, h: row.h, path: [1], words: "改" }), '{"id":1,"msg":"改"}\n{"id":2,"msg":"b"}\n', (text) => text.replace('"b"', '"外"')],
    ]) {
      const id = idOf(name);
      const config = configOf(await (await fetch(`${folder}/generated/${id}.html`)).text());
      const row = config.first.rows[0];
      const writes = writesOf(id);
      const body = { slug: id, op: { ...op(row), version: config.version, request: `${name.replace(".", "")}edit01` } };
      const first = await post(folder, "/__gallery/folder/data-edit", body);
      assert.deepEqual([first.status, first.body.ok], [200, true], JSON.stringify(first.body));
      assert.equal(await file(name), expect, `${name}: that value's bytes alone`);
      assert.equal(writesOf(id), writes + 1, `${name}: a splice plan written by the DocumentService`);
      assert.ok(documents.events().some((event) => event.kind === "write" && event.key === id && event.plan === "splice"));
      const again = await post(folder, "/__gallery/folder/data-edit", body);
      assert.deepEqual([again.status, again.body.again, again.body.version], [200, true, first.body.version], `${name}: sent again, the same receipt`);
      assert.equal(writesOf(id), writes + 1, `${name}: not written twice`);
      // Someone else changed the second row: an edit of it as the page saw it refused, its words said, as before.
      await fs.writeFile(path.join(root, name), outside(await file(name)));
      const second = config.first.rows[1];
      const refused = await post(folder, "/__gallery/folder/data-edit", { slug: id, op: { ...op(second), n: 2, version: first.body.version, request: `${name.replace(".", "")}edit02` } });
      assert.deepEqual([refused.status, refused.body.ok, refused.body.reason], [409, false, "changed"], `${name}: a row changed outside, refused (changed)`);
      results.push([name, first.body.ok, again.body.again, refused.body.reason]);
    }
    // A CSV's interpretation (its dialect) the same whether its window is kept open or was put out of those kept (the review's
    // L9: read from meta.json then, never null taken for another reading).
    const csvId = idOf("data.csv");
    const open = await runtime.mount().version(csvId);
    runtime.data().forget(csvId);
    const closed = await runtime.mount().version(csvId);
    assert.equal(closed.interpretation, open.interpretation, "the dialect read from meta.json once its window is gone");
    assert.notEqual(open.interpretation, (await runtime.mount().version(idOf("log.jsonl"))).interpretation, "a JSONL's another");
  }

  // ---------- 3. a version restored: a Gallery document, a Markdown one, a plain page, a data file ----------
  {
    const restore = async (origin, slug, key, rewrite, read, label) => {
      const listed = await post(origin, "/__gallery/edit/history", { slug, action: "versions" });
      assert.equal(listed.body.ok, true, `${label}: ${JSON.stringify(listed.body)}`);
      const original = await read();
      await rewrite();
      const later = await post(origin, "/__gallery/edit/history", { slug, action: "versions" });
      const oldest = later.body.versions[1]; // the newest is the write just made, the one before it the file as it was
      assert.ok(later.body.versions.length >= 2, `${label}: both kept`);
      const writes = writesOf(key);
      const body = { slug, action: "restore", version: oldest.id, request: `restore${slug.slice(0, 8)}` };
      const first = await post(origin, "/__gallery/edit/history", body);
      assert.deepEqual([first.status, first.body.ok], [200, true], `${label}: ${JSON.stringify(first.body)}`);
      assert.equal(await read(), original, `${label}: the version restored`);
      assert.equal(writesOf(key), writes + 1, `${label}: written by the DocumentService`);
      const again = await post(origin, "/__gallery/edit/history", body);
      assert.deepEqual([again.status, again.body.again, again.body.undo], [200, true, first.body.undo], `${label}: sent again, the same receipt`);
      assert.equal(writesOf(key), writes + 1, `${label}: not written twice`);
      // Written by someone else after the restore: its undo refused (moved-on), as before.
      await rewrite();
      const theirs = await read();
      const undo = await post(origin, "/__gallery/edit/history", { slug, action: "undo", undo: first.body.undo });
      assert.deepEqual([undo.status, undo.body.reason], [409, "moved-on"], `${label}: an undo after someone else's write refused`);
      assert.equal(await read(), theirs, `${label}: their write kept`);
      results.push([label, first.body.ok, again.body.again, undo.body.reason]);
    };
    const alpha = idOf("alpha.html");
    await (await fetch(`${folder}/generated/${alpha}.html?present`)).arrayBuffer(); // opened once: a Gallery document detected
    await restore(folder, alpha, alpha, async () => fs.writeFile(path.join(root, "alpha.html"), (await file("alpha.html")).replace("</header>", "</header>\n<p>Agent 加的一段。</p>")), () => file("alpha.html"), "Gallery 文档");
    const md = idOf("plan.md");
    await restore(folder, md, md, async () => fs.writeFile(path.join(root, "plan.md"), `${await file("plan.md")}\n外面加的一段。\n`), () => file("plan.md"), "Markdown");
    const web = idOf("page.html");
    await restore(folder, web, web, async () => fs.writeFile(path.join(root, "page.html"), (await file("page.html")).replace(/<p>[^<]*<\/p>/, `<p>第${Math.random()}版</p>`)), () => file("page.html"), "普通网页");
    const data = idOf("data.csv");
    await restore(folder, data, data, async () => fs.writeFile(path.join(root, "data.csv"), `${await file("data.csv")}${Math.floor(Math.random() * 1000)},外\r\n`), () => file("data.csv"), "数据文件");
  }

  // ---------- G3: the page, a command and the tree at once on one file: one write at a time, one door ----------
  // The page's commit (a tab of the tree or of the favourites: a document is edited by its file id through the same route),
  // a restore as a command asks it while the server runs (gallery history --restore: ./src/cli/markdown-edits.mjs posts the
  // same route) and a move of the tree that writes the file's links (the mount's coordinate), sent together.
  {
    const id = idOf("plan.md");
    const handle = runtime.mount();
    const realWrite = handle.writeText;
    let inFlight = 0;
    let most = 0;
    handle.writeText = async (...args) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      try {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return await realWrite(...args);
      } finally {
        inFlight -= 1;
      }
    };
    try {
      const page = await opened(id);
      page.type("第二段", "第二段，三方同时。");
      const versions = (await post(folder, "/__gallery/edit/history", { slug: id, action: "versions" })).body.versions;
      const writes = writesOf(id);
      // The file's queue held by a task of the test's first: if the three are in that one queue (and no other door, the disk's
      // lock alone serializing them), none writes until it lets go (the review's L6).
      let letGo;
      const holding = handle.queue(id, () => new Promise((resolve) => { letGo = resolve; }));
      const sent = Promise.all([
        page.send("g3commit01"),
        post(folder, "/__gallery/edit/history", { slug: id, action: "restore", version: versions.at(-1).id, agent: true, request: "g3restore01" }),
        handle.coordinate([id], async () => handle.write(id, `${await file("plan.md")}<!-- tree -->\n`, { expect: await file("plan.md"), file: path.join(root, "plan.md") }), { extra: ["tree"] }),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 600));
      assert.equal(writesOf(id), writes, "while the file's queue is held, none of the three writes: they wait in that queue");
      letGo();
      await holding;
      const [commit, restored, tree] = await sent;
      assert.equal(commit.status, 200, JSON.stringify(commit.body));
      assert.equal(restored.status, 200, JSON.stringify(restored.body));
      assert.equal(tree, true);
      assert.equal(most, 1, "never two writes of one file at once: the page's, the command's and the tree's in turn");
      assert.ok(writesOf(id) >= writes + 2, "each through the DocumentService's one write");
      results.push(["G3 同一文件三方同时", `最多同时写 ${most}`, `写入 ${writesOf(id) - writes} 次`, "队列被占住时 0 次写，放开后都写：同一条队列"]);
    } finally {
      handle.writeText = realWrite;
    }
  }

  // ---------- the bytes: a word typed in files of every kind of line, through the route ----------
  {
    const BOM = "﻿";
    const corpus = {
      "bom.md": `${BOM}# 标题\n\n段落一，原文。\n\n段落二。\n`,
      "mixed.md": "# 标题\r\n\r\n段落一，原文。\n\n段落二。\r\n",
      "nolast.md": "# 标题\n\n段落一，原文。\n\n段落二。",
      "astral.md": "# 标题 😀\n\n段落一，原文𠀋。\n\n段落二 🎉。\n",
      "multi.md": "# 标题\n\n段落一，原文\n跨行的第二行。\n\n段落二。\n",
    };
    for (const [name, text] of Object.entries(corpus)) await fs.writeFile(path.join(root, name), text);
    await runtime.refresh();
    const counts = { correct: 0, refused: 0, corrupt: 0 };
    for (const [name, text] of Object.entries(corpus)) {
      const id = idOf(name);
      const page = await opened(id);
      const words = name === "multi.md" ? "段落一，原文" : "段落一，原文";
      const typed = name === "multi.md" ? "段落一，改写<br>跨两行的新字" : name === "astral.md" ? "段落一，改写𠀋🙂" : "段落一，改写。";
      page.type(words, typed);
      const sent = await page.send(`bytes${name.replace(".md", "")}01`);
      const after = await fs.readFile(path.join(root, name));
      const before = Buffer.from(text);
      // What may change: the paragraph's line(s). Everything before its start and after its end as it was, byte for byte.
      const start = before.indexOf(Buffer.from("段落一"));
      const end = before.indexOf(Buffer.from("段落二"));
      const head = before.subarray(0, start);
      const tail = before.subarray(end);
      const kept = after.subarray(0, head.length).equals(head) && after.subarray(after.length - tail.length).equals(tail);
      if (!sent.body.ok || sent.body.wrote === false) {
        if (after.equals(before)) counts.refused += 1;
        else counts.corrupt += 1;
      } else if (kept && after.toString("utf8").includes(name === "astral.md" ? "改写𠀋🙂" : "改写")) counts.correct += 1;
      else counts.corrupt += 1;
      assert.ok(kept, `${name}: every byte outside the paragraph as it was (${JSON.stringify(after.toString("utf8"))})`);
    }
    assert.equal(counts.corrupt, 0, "silent corruption: none");
    results.push(["字节保真（Markdown 路由）", `正确写回 ${counts.correct}/5`, `安全拒绝 ${counts.refused}/5`, `静默损坏 ${counts.corrupt}/5`]);
  }
} finally {
  folderServer.close();
  await runtime.close();
}
await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
for (const row of results) console.log(`  ${row.join(" | ")}`);
console.log("Checked 1c through the real routes: a Markdown block, a CSV's and a JSONL's value, a version restored of a Gallery document, a Markdown one, a plain page and a data file, each written by the one DocumentService, a request sent again answered as it was and not written twice, the same id with other contents refused, someone else's write met as before (a conflict card, a row refused, an undo refused), and a word typed in files with a byte-order mark, mixed line endings, no last line ending, characters beyond the BMP and a paragraph over two lines, every byte outside it as it was (silent corruption 0).");

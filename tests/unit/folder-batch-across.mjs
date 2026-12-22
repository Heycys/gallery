import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { moveNoReplace } from "../../src/server/document-writes.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { BATCH_MOST } from "../../src/server/folder-batch.mjs";
import { carriedBy, createAcrossBatches, linksOf, ordered } from "../../src/server/folder-batch-across.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// batch-across (docs/folders.md "Into another column"): a column's selection moved into another column at once
// (src/server/folder-batch-across.mjs over the lifecycle's moveAcross): planned read only, the links asked about once for the
// whole batch (one that reads the same from both new places is none, a picture never is), each item keeping its file id, a
// picture two documents share copied once, a folder of pictures chosen with the documents that use it moved before them and
// their references left right, names taken and clashing, files no document is, items changed since the plan; stopped or failed
// half way (what moved stays moved, each item told, the links no one was asked about said), what failed tried again as a batch
// of its own, another program's file at a name, the copies on another volume, a column not told; no 撤销; a folder moved whole into a
// deeper place (what it names from the root: its pictures written to where they went, its pages asked about), a vault's embed of a
// picture by its name alone and an <img> of a Markdown file's HTML (their pictures taken along). Then the route of a server: the
// whole over HTTP, its Host, its folders.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-batch-across-")));
const quiet = { warn() {}, info() {}, log() {}, error() {} };
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.access(target).then(() => true, () => false);
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const gallery = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>${title}</title></head><body><main class="doc-page"><h1 class="doc-title">${title}</h1>${body}</main></body></html>`;

// The pure parts: where a path goes, and the order.
{
  const key = (name) => name.toLowerCase();
  const goes = carriedBy([{ key: "dir:甲", from: "甲", to: "归档/甲" }, { key: "doc:1", from: "b.md", to: "归档/b.md" }], key);
  assert.deepEqual([goes("甲/子/a.md").path, goes("B.md").path, goes("甲").path, goes("甲乙/a.md"), goes("c.md")], ["归档/甲/子/a.md", "归档/b.md", "归档/甲", null, null]);
  const entries = ["a", "b", "c", "d"].map((name) => ({ key: name, kind: "doc", name }));
  const order = (within) => ordered(entries, within).map((entry) => entry.key).join("");
  assert.equal(order([]), "abcd", "as chosen");
  assert.equal(order([{ from: "a", to: "c", page: false }, { from: "c", to: "d", page: false }, { from: "b", to: "d", page: true }]), "dcab", "a picture's folder before what draws from it; a page is no need");
  assert.equal(order([{ from: "a", to: "b", page: false }, { from: "b", to: "a", page: false }]), "bacd", "two that need each other: both moved once");
  assert.equal(ordered([...entries, { key: "e", kind: "dir", name: "Assets" }], []).map((entry) => entry.key).join(""), "eabcd", "a folder named assets before what copies into one");
}

const files = sharedFileRegistry();
const states = createDocumentStates();
// What a move's rename does, where a scenario says (by the name it moves): "fail", "volume" (EXDEV), or a hook run first.
const faults = new Map();
const lifecycle = createDocumentLifecycle({
  files, states, logger: quiet,
  rename: async (from, to) => {
    const fault = faults.get(path.basename(from));
    if (typeof fault === "function") await fault(from, to);
    if (fault === "fail") throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    if (fault === "volume") throw Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" });
    return moveNoReplace(from, to);
  },
});
const runtimes = new Map();
const across = createAcrossBatches({ lifecycle, open: async (id) => runtimes.get(id) ?? null, logger: quiet });
let made = 0;
async function folder(contents) {
  const root = path.join(temporary, `f${++made}`);
  await fs.mkdir(root, { recursive: true });
  for (const [relative, text] of Object.entries(contents)) await write(path.join(root, ...relative.split("/")), text);
  const id = `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(temporary, `s${made}`), watch: false, logger: quiet, lifecycle });
  await runtime.ready;
  runtimes.set(id, runtime);
  const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  return {
    root, id, runtime, idAt,
    doc: (relative) => ({ doc: idAt(relative) }),
    read: (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8"),
    bytes: (relative) => fs.readFile(path.join(root, ...relative.split("/"))),
    there: (relative) => exists(path.join(root, ...relative.split("/"))),
    put: (relative, text) => write(path.join(root, ...relative.split("/")), text),
    gone: (relative) => fs.rm(path.join(root, ...relative.split("/")), { recursive: true, force: true }),
  };
}
const planOf = async (from, to, into, items) => {
  const [status, body] = await across.post({ step: "plan", from: from.id, to: to.id, into, items });
  return { status, ...body };
};
const runOf = async (batch, more = {}) => {
  const [status, body] = await across.post({ step: "run", batch, ...more });
  return { status, ...body };
};
const byKey = (list) => Object.fromEntries(list.map((each) => [each.key, each]));
const states3 = (answer) => answer.results.map((each) => [each.key.replace(/^doc:.*/, "doc"), each.state, each.reason ?? null]);

try {
  // ---------- the whole: asked once, ids kept, a picture shared, links between the moved ones (V15) ----------
  {
    const src = await folder({
      "甲/a.md": "# A\n\n看 [B](b.md)、[C](../c.md)，图 ![图](../assets/p.png)。\n",
      "甲/b.md": "# B\n\n回 [A](a.md)，同一张 ![图](../assets/p.png)。\n",
      "乙/d.md": "# D\n\n见 [A](../甲/a.md)。\n",
      "c.md": "# C\n\n见 [A](甲/a.md) 和 [资料](资料/r.md)。\n",
      "周报.html": gallery("周报", "<p><a href=\"甲/b.md\">B</a> <img src=\"assets/p.png\"></p>"),
      "资料/r.md": "# R\n\n![本地](图.png) 见 [内](子/s.md)。\n",
      "资料/子/s.md": "# S\n",
      "资料/图.png": PNG,
      "assets/p.png": PNG,
    });
    const dst = await folder({ "归档/旧.md": "# 旧\n" });
    const ids = Object.fromEntries(["甲/a.md", "甲/b.md", "乙/d.md", "周报.html", "资料/r.md", "资料/子/s.md"].map((relative) => [relative, src.idAt(relative)]));
    const items = [src.doc("甲/a.md"), src.doc("甲/b.md"), src.doc("乙/d.md"), src.doc("周报.html"), { dir: "资料" }, src.doc("资料/r.md")];
    const plan = await planOf(src, dst, "归档", items);
    assert.equal(plan.status, 200, JSON.stringify(plan));
    assert.deepEqual([plan.op, plan.from, plan.to, plan.into, plan.ask], ["across", src.id, dst.id, "归档", "links"]);
    assert.deepEqual(plan.items.map((item) => [item.name, item.verdict, item.covered ?? null]), [["a.md", "ok", null], ["b.md", "ok", null], ["d.md", "ok", null], ["周报.html", "ok", null], ["资料", "ok", null], ["r.md", "ok", "资料"]], "a document in a chosen folder goes with it");
    assert.deepEqual([plan.impact.docs, plan.impact.dirs, plan.impact.inside, plan.impact.refused], [4, 1, 3, 0]);
    // c.md stays and links in: the one other document asked about (052-across-links). a.md names c.md, which stays (written as a
    // path across folders, never asked); d.md's and 周报's links between the chosen ones written for where they lie in the new folder.
    assert.deepEqual([plan.impact.links.inbound, plan.impact.links.outbound, plan.impact.links.count, plan.impact.links.names], [1, 1, 1, ["c.md"]], JSON.stringify(plan.impact.links));
    assert.deepEqual(plan.impact.links.sample, { name: "c.md", before: "甲/a.md", after: `../${path.basename(dst.root)}/归档/a.md` });
    assert.ok(await src.there("甲/a.md"), "a plan moves nothing");
    const asked = await runOf(plan.batch);
    assert.deepEqual([asked.ask, asked.broken, asked.count, asked.results], ["links", true, 1, undefined], JSON.stringify(asked));
    assert.ok((await src.there("甲/a.md")) && !(await dst.there("归档/a.md")), "asked: nothing moved");
    const c = await src.read("c.md");
    const done = await runOf(plan.batch, { links: "keep" });
    assert.equal(done.status, 200, JSON.stringify(done));
    assert.deepEqual(done.results.map((each) => [each.state, each.to]), [["done", "归档/a.md"], ["done", "归档/b.md"], ["done", "归档/d.md"], ["done", "归档/周报.html"], ["done", "归档/资料"], ["done", "归档/资料/r.md"]], JSON.stringify(done.results));
    assert.deepEqual([done.undo, done.unasked, done.updated, done.missed], [false, undefined, 0, []], "no 撤销 across columns; nothing unsaid; keep: none of the others written");
    for (const [was, now] of [["甲/a.md", "归档/a.md"], ["甲/b.md", "归档/b.md"], ["乙/d.md", "归档/d.md"], ["周报.html", "归档/周报.html"], ["资料/r.md", "归档/资料/r.md"], ["资料/子/s.md", "归档/资料/子/s.md"]]) {
      assert.ok(!(await src.there(was)) && (await dst.there(now)), `${was} moved`);
      assert.deepEqual([files.get(ids[was]).folderId, files.get(ids[was]).relativePath, files.get(ids[was]).state], [dst.id.slice(3), now, "present"], `${was}: its file id the same`);
    }
    assert.deepEqual(done.docs.map((doc) => doc.id).sort(), Object.values(ids).sort(), "each moved document's facts in its new column");
    const back = `../../${path.basename(src.root)}`;
    assert.deepEqual([await dst.read("归档/a.md"), await dst.read("归档/b.md"), await dst.read("归档/d.md")], [`# A\n\n看 [B](b.md)、[C](${back}/c.md)，图 ![图](assets/p.png)。\n`, "# B\n\n回 [A](a.md)，同一张 ![图](assets/p.png)。\n", "# D\n\n见 [A](a.md)。\n"], "the shared picture's references; their links to pages written for where each is once all are across");
    assert.match(await dst.read("归档/周报.html"), /<a href="b\.md">B<\/a> <img src="assets\/p\.png">/);
    assert.deepEqual((await fs.readdir(path.join(dst.root, "归档", "assets"))), ["p.png"], "copied once");
    assert.ok((await dst.bytes("归档/assets/p.png")).equals(PNG) && (await src.there("assets/p.png")), "the original stays for who else uses it");
    const keyed = byKey(done.results);
    assert.deepEqual([keyed[`doc:${ids["甲/a.md"]}`].copied, keyed[`doc:${ids["甲/b.md"]}`].copied, keyed[`doc:${ids["周报.html"]}`].copied], [["归档/assets/p.png"], [], []]);
    assert.equal(await src.read("c.md"), c, "the one that stays never written");
    // Once: its batch run already; its progress; another server's or an old one.
    assert.deepEqual([(await runOf(plan.batch, { links: "keep" })).reason, across.status(plan.batch)[1].done, across.status(plan.batch)[1].total], ["ran", 5, 5]);
    assert.deepEqual([(await runOf("没有")).status, across.status("没有")[0], (await across.post({ step: "cancel", batch: "没有" }))[0]], [404, 404, 404]);
  }

  // ---------- pictures and data chosen with what uses them: moved first, the references right, nothing twice ----------
  {
    const src = await folder({
      "a.md": "# A\n\n![图](assets/p.png) [表](数据.csv)\n",
      "周报.html": gallery("周报", "<p><img src=\"assets/q.png\"></p>"),
      "子/b.md": "# B\n\n![图](../assets/p.png) [表](../数据.csv)\n",
      "数据.csv": "名称,数\n甲,1\n",
      "assets/p.png": PNG,
      "assets/q.png": PNG,
      "assets/说明.md": "# 说明\n",
    });
    const dst = await folder({ "x.md": "# X\n" });
    const plan = await planOf(src, dst, "", [src.doc("a.md"), src.doc("周报.html"), src.doc("子/b.md"), src.doc("数据.csv"), { dir: "assets" }]);
    assert.deepEqual([plan.ask, plan.impact.links.count], [undefined, 0], `a picture goes with its document, no question: ${JSON.stringify(plan.impact)}`);
    const done = await runOf(plan.batch);
    assert.deepEqual(done.results.map((each) => [each.state, each.to, each.copied?.length]), [["done", "a.md", 0], ["done", "周报.html", 0], ["done", "b.md", 0], ["done", "数据.csv", 0], ["done", "assets", 0]], JSON.stringify(done.results));
    assert.equal(await dst.read("a.md"), "# A\n\n![图](assets/p.png) [表](数据.csv)\n", "as it was written: it still leads right");
    assert.equal(await dst.read("b.md"), "# B\n\n![图](assets/p.png) [表](数据.csv)\n", "written to where they are now");
    assert.match(await dst.read("周报.html"), /<img src="assets\/q\.png">/);
    assert.deepEqual((await fs.readdir(path.join(dst.root, "assets"))).sort(), ["p.png", "q.png", "说明.md"]);
  }

  // A folder named assets chosen with a document that takes a picture along from elsewhere: across first, the picture put into it.
  {
    const src = await folder({ "a.md": "![图](图/q.png)\n", "assets/说明.md": "# 说明\n", "图/q.png": PNG });
    const dst = await folder({ "x.md": "# X\n" });
    const plan = await planOf(src, dst, "", [src.doc("a.md"), { dir: "assets" }]);
    assert.deepEqual((await runOf(plan.batch)).results.map((each) => [each.state, each.copied]), [["done", ["assets/q.png"]], ["done", []]]);
    assert.deepEqual([await dst.read("a.md"), (await fs.readdir(path.join(dst.root, "assets"))).sort()], ["![图](assets/q.png)\n", ["q.png", "说明.md"]]);
  }

  // ---------- refused each for itself: taken, clashing, passed over, a file no document is, dim, another layout; the rest moved ----------
  {
    const src = await folder({ "已有.md": "# 1\n", "一/同名.md": "# 2\n", "二/同名.md": "# 3\n", "忽略.md": "# 4\n", "散.png": PNG, "好.md": "# 5\n", "夹/草稿.tmp.md": "# 6\n", "node_modules/x/readme.md": "依赖\n", "旧/doc.html": "<!doctype html><html><head><title>旧</title></head><body><main class=\"doc-page\"><h1>旧</h1></main></body></html>", "旧/doc.json": "{\"title\":\"旧\"}" });
    const dst = await folder({ "归档/已有.md": "# 别的\n", ".gitignore": "忽略.md\n*.tmp.md\n" });
    const before = await dst.read("归档/已有.md");
    const plan = await planOf(src, dst, "归档", [src.doc("已有.md"), src.doc("一/同名.md"), src.doc("二/同名.md"), src.doc("忽略.md"), { file: "散.png" }, src.doc("好.md"), { dir: "夹" }, { dir: "node_modules/x" }, { doc: "没有" }, { dir: "没有" }, { dir: "旧" }]);
    assert.deepEqual(plan.items.map((item) => [item.name, item.verdict, item.reason ?? null]), [
      ["已有.md", "refused", "taken"], ["同名.md", "refused", "clash"], ["同名.md", "refused", "clash"], ["忽略.md", "refused", "passed"], ["散.png", "refused", "loose-across"],
      ["好.md", "ok", null], ["夹", "refused", "passed"], ["x", "refused", "dim"], ["", "refused", "missing"], ["没有", "refused", "missing"], ["旧", "refused", "legacy"],
    ], JSON.stringify(plan.items));
    assert.ok(plan.items.filter((item) => item.verdict === "refused").every((item) => item.message), "each said why");
    assert.equal(plan.items[4].message, "「散.png」不是 Gallery 认得的文档：这样的文件只能在同一栏里移动");
    const done = await runOf(plan.batch);
    assert.deepEqual(states3(done).map(([, state, reason]) => [state, reason]), [["failed", "taken"], ["failed", "clash"], ["failed", "clash"], ["failed", "passed"], ["failed", "loose-across"], ["done", null], ["failed", "passed"], ["failed", "dim"], ["skipped", "missing"], ["skipped", "missing"], ["failed", "legacy"]]);
    assert.equal(await dst.read("归档/已有.md"), before, "never over a file");
    assert.deepEqual((await fs.readdir(path.join(dst.root, "归档"))).sort(), ["好.md", "已有.md"].sort());
    for (const relative of ["已有.md", "一/同名.md", "二/同名.md", "忽略.md", "散.png", "夹/草稿.tmp.md"]) assert.ok(await src.there(relative), `${relative} where it was`);
    // Before anything: one folder, none, too many, nothing, a step unknown, a folder of the new column not there.
    const one = [src.doc("已有.md")];
    assert.equal((await across.post({ step: "plan", from: src.id, to: src.id, items: one }))[1].reason, "folder");
    assert.equal((await across.post({ step: "plan", from: src.id, to: "fp-none", items: one }))[0], 404);
    assert.equal((await planOf(src, dst, "没有", one)).reason, "dir");
    assert.equal((await planOf(src, dst, "", [])).reason, "items");
    assert.equal((await planOf(src, dst, "", [{ bogus: 1 }])).reason, "items");
    assert.equal((await planOf(src, dst, "", Array.from({ length: BATCH_MOST + 1 }, (_, at) => ({ dir: `x${at}` })))).reason, "most");
    for (const step of ["copy", "constructor", null]) assert.equal((await across.post({ step }))[1].reason, "step");
    // A folder that stays: what it covers stays with it, and says its folder's reason.
    const stays = await planOf(src, dst, "归档", [{ dir: "夹" }, src.doc("夹/草稿.tmp.md"), src.doc("一/同名.md")]);
    assert.deepEqual((await runOf(stays.batch)).results.map((each) => [each.state, each.reason ?? null, each.covered ?? null]), [["failed", "passed", null], ["failed", "passed", "夹"], ["done", null, null]]);
    // A file chosen by its path that is a document is that document, once; one that is gone says so.
    const named = await planOf(src, dst, "", [{ file: "已有.md" }, src.doc("已有.md"), { file: "二/同名.md" }, { file: "没有.png" }]);
    assert.deepEqual(named.items.map((item) => [item.kind, item.name, item.verdict, item.was ?? null, item.reason ?? null]), [["doc", "已有.md", "ok", null, null], ["doc", "同名.md", "ok", "file:二/同名.md", null], ["file", "没有.png", "refused", null, "missing"]], JSON.stringify(named.items));
    const again = await planOf(src, dst, "", one);
    assert.equal((await runOf(again.batch, { links: "rewrite" })).reason, "links", "keep or update, nothing else");
    assert.equal((await runOf(again.batch, { only: "x" })).reason, "only");
  }

  // ---------- one column inside another: never a folder into itself ----------
  {
    const outer = await folder({ "项目/说明.md": "# 说明\n", "项目/里/x.md": "# X\n", "a.md": "# A\n" });
    const id = `fp-${newFolderId()}`;
    const inner = createFolderRuntime({ id, root: path.join(outer.root, "项目", "里"), state: path.join(temporary, "s-inner"), watch: false, logger: quiet, lifecycle });
    await inner.ready;
    runtimes.set(id, inner);
    const plan = await planOf(outer, { id }, "", [{ dir: "项目" }, outer.doc("a.md")]);
    assert.deepEqual(plan.items.map((item) => [item.verdict, item.reason ?? null]), [["refused", "inside"], ["ok", null]]);
  }

  // ---------- changed since the plan: skipped, what is there now left alone ----------
  {
    const src = await folder({ "夹/a.md": "# A\n", "改名.md": "# 改名\n", "没了.md": "# 没了\n", "稳.md": "# 稳\n", "来.md": "# 来\n" });
    const dst = await folder({ "x.md": "# X\n" });
    const plan = await planOf(src, dst, "", [{ dir: "夹" }, src.doc("改名.md"), src.doc("没了.md"), src.doc("稳.md"), src.doc("来.md")]);
    assert.ok(plan.items.every((item) => item.verdict === "ok"), JSON.stringify(plan.items));
    await src.put("夹/后来的.txt", "别的程序刚写的\n");
    await lifecycle.rename(src.runtime.side(), { fileId: src.idAt("改名.md"), name: "新名" });
    await src.gone("没了.md");
    await dst.put("来.md", "别的程序放的\n");
    const done = await runOf(plan.batch);
    assert.deepEqual(states3(done).map(([, state, reason]) => [state, reason]), [["skipped", "changed"], ["skipped", "renamed"], ["skipped", "missing"], ["done", null], ["failed", "taken"]], JSON.stringify(done.results));
    assert.ok((await src.there("夹/后来的.txt")) && (await src.there("新名.md")) && (await src.there("来.md")));
    assert.equal(await dst.read("来.md"), "别的程序放的\n", "another program's file never written over");
  }

  // ---------- half way: one that fails, a batch stopped; what moved stays, the links no one was asked about said ----------
  {
    const src = await folder({ "a.md": "# A\n\n[B](b.md) [C](c.md) ![图](图/p.png)\n", "b.md": "# B\n\n[A](a.md)\n", "c.md": "# C\n", "图/p.png": PNG, "图/记.md": "# 记\n" });
    const dst = await folder({ "x.md": "# X\n" });
    const [a, b, c] = ["a.md", "b.md", "c.md"].map(src.idAt);
    const plan = await planOf(src, dst, "", [{ doc: a }, { doc: b }, { doc: c }, { dir: "图" }]);
    assert.equal(plan.ask, undefined, JSON.stringify(plan.impact.links));
    faults.set("a.md", "fail");
    const done = await runOf(plan.batch);
    faults.clear();
    const keyed = byKey(done.results);
    assert.deepEqual([keyed[`doc:${a}`].state, keyed[`doc:${a}`].reason, keyed[`doc:${b}`].state, keyed[`doc:${c}`].state, keyed["dir:图"].state], ["failed", "move", "done", "done", "done"], JSON.stringify(done.results));
    assert.ok((await src.there("a.md")) && !(await dst.there("a.md")) && files.get(a).folderId === src.id.slice(3), "the one that failed whole where it was");
    // What moved written for where a.md is (it stayed); a.md's links to what went, never asked about, said.
    assert.equal(await dst.read("b.md"), `# B\n\n[A](../${path.basename(src.root)}/a.md)\n`, "b.md to a.md where it stayed");
    assert.deepEqual([done.unasked.count, done.unasked.names], [3, ["a.md"]], `a.md to b, c and its picture: ${JSON.stringify(done.unasked)}`);
    // Moved later by itself: b.md (in the new folder now) asked about, written back; a.md's links as it wrote them (they lead
    // there in the new folder: none of them to a file of the old one).
    const later = await planOf(src, dst, "", [{ doc: a }]);
    assert.deepEqual([later.ask, later.impact.links.names], ["links", ["b.md"]], JSON.stringify(later.impact.links));
    const after = await runOf(later.batch, { links: "update" });
    assert.deepEqual([after.results[0].state, after.updated], ["done", 1], JSON.stringify(after));
    assert.equal(await dst.read("a.md"), "# A\n\n[B](b.md) [C](c.md) ![图](图/p.png)\n");
    assert.equal(await dst.read("b.md"), "# B\n\n[A](a.md)\n");
  }
  {
    const src = await folder({ "1.md": "# 1\n\n[二](2.md)\n", "2.md": "# 2\n", "3.md": "# 3\n" });
    const dst = await folder({ "x.md": "# X\n" });
    const plan = await planOf(src, dst, "", ["1.md", "2.md", "3.md"].map(src.doc));
    let during = null;
    faults.set("1.md", async () => {
      during = { status: across.status(plan.batch)[1], again: await runOf(plan.batch), stop: (await across.post({ step: "cancel", batch: plan.batch }))[1] };
    });
    const done = await runOf(plan.batch);
    faults.clear();
    assert.deepEqual([during.status.running, during.status.total, during.status.done, during.again.reason, during.stop.running], [true, 3, 0, "busy", true], JSON.stringify(during));
    assert.deepEqual(done.results.map((each) => each.state), ["done", "cancelled", "cancelled"], "the one being moved finished, the rest left");
    assert.deepEqual([done.unasked, await dst.read("1.md")], [undefined, `# 1\n\n[二](../${path.basename(src.root)}/2.md)\n`], "its link to one that stayed written for where it stayed");
    assert.ok((await dst.there("1.md")) && (await src.there("2.md")) && (await src.there("3.md")));
    assert.deepEqual([across.status(plan.batch)[1].running, across.status(plan.batch)[1].cancelled], [false, true]);
    // A column taken off the sidebar meanwhile: what is left fails, nothing else.
    const rest = await planOf(src, dst, "", ["2.md", "3.md"].map(src.doc));
    faults.set("2.md", () => { runtimes.delete(dst.id); });
    const cut = await runOf(rest.batch, { links: "keep" });
    faults.clear();
    assert.deepEqual(cut.results.map((each) => [each.state, each.reason ?? null]), [["done", null], ["failed", "folder"]], JSON.stringify(cut.results));
    assert.ok(await src.there("3.md"));
  }

  // ---------- what failed tried again, a batch of its own: what the one before took across known ----------
  {
    const contents = {
      "a.md": "# A\n\n![共](共.png)\n",
      "子/b.md": "# B\n\n![图](../图/p.png) ![共](../共.png) [表](../数据.csv)\n",
      "图/p.png": PNG,
      "图/记.md": "# 记\n",
      "数据.csv": "名称,数\n甲,1\n",
      "共.png": PNG,
    };
    const all = (src) => [src.doc("a.md"), src.doc("子/b.md"), { dir: "图" }, src.doc("数据.csv")];
    const halved = async () => {
      const src = await folder(contents);
      const dst = await folder({ "x.md": "# X\n" });
      const plan = await planOf(src, dst, "", all(src));
      faults.set("b.md", "fail");
      const done = await runOf(plan.batch);
      faults.clear();
      assert.deepEqual(done.results.map((each) => each.state), ["done", "failed", "done", "done"], JSON.stringify(done.results));
      assert.deepEqual([done.unasked.count, done.unasked.names], [2, ["b.md"]], "its picture and its table are across, it is not");
      return { src, dst };
    };
    {
      const { src, dst } = await halved();
      const again = await planOf(src, dst, "", [src.doc("子/b.md")]);
      assert.equal(again.ask, undefined);
      const done = await runOf(again.batch);
      assert.deepEqual(done.results.map((each) => [each.state, each.copied, each.reason ?? null]), [["done", [], null]], JSON.stringify(done.results));
      assert.equal(await dst.read("b.md"), "# B\n\n![图](图/p.png) ![共](assets/共.png) [表](数据.csv)\n", "each written to where the first batch put it, nothing copied again");
      assert.deepEqual(await fs.readdir(path.join(dst.root, "assets")), ["共.png"]);
    }
    // Another file at a picture's old place since: that one is what the document draws now, and goes with it. Another column: the
    // first one's copies are none of its.
    {
      const { src, dst } = await halved();
      const other = Buffer.concat([PNG, Buffer.from("新")]);
      await src.put("图/p.png", other);
      const third = await folder({ "y.md": "# Y\n" });
      const away = await planOf(src, third, "", [src.doc("子/b.md")]);
      faults.set("b.md", "fail");
      assert.equal((await runOf(away.batch)).results[0].state, "failed");
      faults.clear();
      assert.ok(!(await third.there("assets")), "its own copies taken back");
      const again = await planOf(src, dst, "", [src.doc("子/b.md")]);
      assert.deepEqual((await runOf(again.batch)).results.map((each) => [each.state, each.copied]), [["done", ["assets/p.png"]]]);
      assert.equal(await dst.read("b.md"), "# B\n\n![图](assets/p.png) ![共](assets/共.png) [表](数据.csv)\n");
      assert.ok((await dst.bytes("assets/p.png")).equals(other) && (await dst.bytes("图/p.png")).equals(PNG));
    }
  }

  // ---------- another program at the shared copy: never over it, never taken for it ----------
  {
    const other = Buffer.concat([PNG, Buffer.from("另")]);
    const src = await folder({ "1.md": "![图](p.png)\n", "2.md": "![图](p.png)\n", "3.md": "![图](p.png)\n", "p.png": PNG });
    const dst = await folder({ "x.md": "# X\n" });
    const plan = await planOf(src, dst, "", ["1.md", "2.md", "3.md"].map(src.doc));
    // 2.md used the copy 1.md brought; as it goes across another program writes that copy anew: 3.md never takes it for its own.
    faults.set("2.md", () => fs.writeFile(path.join(dst.root, "assets", "p.png"), other));
    const done = await runOf(plan.batch);
    faults.clear();
    assert.deepEqual(done.results.map((each) => [each.state, each.reason ?? null]), [["done", null], ["done", null], ["failed", "refs"]], JSON.stringify(done.results));
    assert.ok((await dst.bytes("assets/p.png")).equals(other) && (await src.bytes("p.png")).equals(PNG) && (await src.there("3.md")));
    assert.match(done.results[2].message, /已经有同名的了/);
    // One that fails takes back its own copies alone: the one another of the batch holds stays.
    const two = await folder({ "1.md": "![图](p.png)\n", "2.md": "![图](p.png) ![二](q.png)\n", "p.png": PNG, "q.png": PNG });
    const into = await folder({ "x.md": "# X\n" });
    const half = await planOf(two, into, "", ["1.md", "2.md"].map(two.doc));
    faults.set("2.md", "fail");
    const cut = await runOf(half.batch);
    faults.clear();
    assert.deepEqual(cut.results.map((each) => each.state), ["done", "failed"]);
    assert.deepEqual(await fs.readdir(path.join(into.root, "assets")), ["p.png"]);
  }

  // ---------- on another volume: copied whole, then the original; one written meanwhile kept, said ----------
  {
    const src = await folder({ "a.md": "# A\n\n![图](p.png)\n", "夹/b.md": "# B\n", "夹/c.txt": "c\n", "p.png": PNG });
    const dst = await folder({ "x.md": "# X\n" });
    const [a, b] = ["a.md", "夹/b.md"].map(src.idAt);
    const plan = await planOf(src, dst, "", [{ doc: a }, { dir: "夹" }]);
    faults.set("a.md", "volume");
    faults.set("夹", "volume");
    const done = await runOf(plan.batch);
    faults.clear();
    assert.deepEqual(done.results.map((each) => [each.state, each.across, each.kept]), [["done", true, null], ["done", true, null]], JSON.stringify(done.results));
    assert.deepEqual([files.get(a).folderId, files.get(b).folderId], [dst.id.slice(3), dst.id.slice(3)]);
    assert.ok(!(await src.there("a.md")) && !(await src.there("夹")) && (await dst.there("夹/c.txt")) && (await dst.there("assets/p.png")));
  }
  {
    const src = await folder({ "a.md": "# A\n\n[B](b.md) ![图](p.png)\n", "b.md": "# B\n\n[A](a.md) ![图](p.png)\n", "p.png": PNG });
    const dst = await folder({ "x.md": "# X\n" });
    const plan = await planOf(src, dst, "", ["a.md", "b.md"].map(src.doc));
    for (const name of ["a.md", "b.md"]) faults.set(name, "volume");
    const real = files.move;
    files.move = async (...args) => {
      files.move = real;
      const moved = await real.apply(files, args);
      await src.put("a.md", "# A\n\nAgent 在移动期间写的\n");
      return moved;
    };
    const done = await runOf(plan.batch);
    files.move = real;
    faults.clear();
    assert.deepEqual(done.results.map((each) => [each.state, each.across, each.kept]), [["done", true, "changed"], ["done", true, null]], JSON.stringify(done.results));
    assert.equal(await src.read("a.md"), "# A\n\nAgent 在移动期间写的\n", "the write meanwhile kept where it was made");
    assert.deepEqual([await dst.read("a.md"), await dst.read("b.md")], ["# A\n\n[B](b.md) ![图](assets/p.png)\n", "# B\n\n[A](a.md) ![图](assets/p.png)\n"]);
  }

  // ---------- what follows a move fails: the item has moved, and is said so; its picture's reference not known written ----------
  {
    const src = await folder({ "1.md": "# 1\n\n![图](p.png)\n", "2.md": "# 2\n", "3.md": "# 3\n", "p.png": PNG });
    const dst = await folder({ "归/x.md": "# X\n" });
    const ids = ["1.md", "2.md", "3.md"].map(src.idAt);
    const plan = await planOf(src, dst, "归", ids.map((doc) => ({ doc })));
    runtimes.set(dst.id, { ...dst.runtime, side: () => {
      const side = dst.runtime.side();
      return { ...side, hooks: { ...side.hooks, came: async (list, info) => {
        await side.hooks.came(list, info);
        if (list.some((each) => ids.slice(0, 2).includes(each.docId))) throw new Error("not told");
      } } };
    } });
    const done = await runOf(plan.batch);
    runtimes.set(dst.id, dst.runtime);
    assert.deepEqual(done.results.map((each) => [each.state, each.to, each.missed]), [["done", "归/1.md", ["1.md"]], ["done", "归/2.md", []], ["done", "归/3.md", []]], JSON.stringify(done.results));
    assert.deepEqual(ids.map((id) => [files.get(id).folderId, files.get(id).relativePath]), ["归/1.md", "归/2.md", "归/3.md"].map((relative) => [dst.id.slice(3), relative]));
    assert.ok((await dst.there("归/assets/p.png")) && !(await src.there("1.md")));
    // The new column's folder taken away since the plan: nothing moved into a folder made again.
    const back = await planOf(dst, src, "", [dst.doc("归/3.md")]);
    assert.equal((await runOf(back.batch)).results[0].state, "done");
    const again = await planOf(src, dst, "归", [src.doc("3.md")]);
    await dst.gone("归");
    const none = await runOf(again.batch);
    assert.deepEqual(none.results.map((each) => [each.state, each.reason]), [["failed", "dir"]], JSON.stringify(none.results));
    assert.ok((await src.there("3.md")) && !(await dst.there("归")));
  }

  // ---------- an Obsidian vault: its [[…]] read by the new column's rules ----------
  {
    const vault = { ".obsidian/app.json": "{}", "笔记/a.md": "见 [[b]] 和 [[留下]]，图 ![[附件/图.png]]。\n", "笔记/b.md": "# B\n", "留下.md": "# 留下\n", "附件/图.png": PNG };
    const src = await folder(vault);
    const dst = await folder({ ".obsidian/app.json": "{}", "x.md": "# X\n" });
    const found = await linksOf(src.runtime.side(), dst.runtime.side(), [{ key: "a", from: "笔记/a.md", to: "a.md" }, { key: "b", from: "笔记/b.md", to: "b.md" }]);
    assert.deepEqual([found.inbound, found.outbound, found.within.map((each) => [each.doc, each.target, each.holds])], [[], [{ doc: "笔记/a.md", target: "留下.md" }], [["笔记/a.md", "笔记/b.md", true]]], "by its name: it holds wherever it is");
    const plan = await planOf(src, dst, "", ["笔记/a.md", "笔记/b.md"].map(src.doc));
    assert.deepEqual([plan.ask, plan.impact.links.count], [undefined, 0], "only their own links: nothing asked");
    const done = await runOf(plan.batch);
    assert.deepEqual([done.results.map((each) => each.state), done.wikis], [["done", "done"], 1], JSON.stringify(done));
    assert.equal(await dst.read("a.md"), `见 [[b]] 和 [留下](../${path.basename(src.root)}/留下.md)，图 ![[assets/图.png]]。\n`, "its picture copied along, its embed written to the copy; a wikilink to the old folder a Markdown link");
    // The folder of pictures chosen too: across first, the embed (from the vault's root) as it was.
    const both = await folder(vault);
    const into = await folder({ ".obsidian/app.json": "{}", "x.md": "# X\n" });
    const whole = await planOf(both, into, "", [both.doc("笔记/a.md"), { dir: "附件" }]);
    assert.deepEqual((await runOf(whole.batch, { links: "keep" })).results.map((each) => [each.state, each.copied]), [["done", []], ["done", []]]);
    assert.equal(await into.read("a.md"), `见 [b](../${path.basename(both.root)}/笔记/b.md) 和 [留下](../${path.basename(both.root)}/留下.md)，图 ![[附件/图.png]]。\n`);
    const deep = await folder({ ".obsidian/app.json": "{}", "收/x.md": "# X\n" });
    const again = await folder(vault);
    const lower = await planOf(again, deep, "收", [again.doc("笔记/a.md"), { dir: "附件" }]);
    assert.deepEqual((await runOf(lower.batch, { links: "keep" })).results.map((each) => each.state), ["done", "done"]);
    assert.ok((await deep.read("收/a.md")).includes("![[收/附件/图.png]]"), await deep.read("收/a.md"));
  }

  // ---------- a folder moved whole into a deeper place: what it names from the root reads otherwise there ----------
  // (the review's first medium: its pictures went with it, their paths from the root led nowhere, and no one was asked)
  {
    const absolute = "{\"newLinkFormat\":\"absolute\"}";
    const vault = { ".obsidian/app.json": absolute, "资料/r.md": "![[资料/图.png]] ![m](资料/图.png) [[资料/s]] [s](资料/s.md) [t](/资料/s.md) ![近](图.png)\n", "资料/s.md": "# s\n", "资料/图.png": PNG, "q.md": "# q\n" };
    const src = await folder(vault);
    const dst = await folder({ ".obsidian/app.json": absolute, "归档/x.md": "# X\n" });
    const found = await linksOf(src.runtime.side(), dst.runtime.side(), [{ key: "dir:资料", from: "资料", to: "归档/资料" }]);
    assert.deepEqual(found.within.map((each) => [each.doc, each.target, each.page, each.holds]), [["资料/r.md", "资料/s.md", true, false]], `a page of the folder it names from the root: nowhere from the new place (${JSON.stringify(found)})`);
    const plan = await planOf(src, dst, "归档", [{ dir: "资料" }]);
    assert.deepEqual([plan.ask, plan.impact.links.count], [undefined, 0], `its own links alone: nothing asked (${JSON.stringify(plan.impact.links)})`);
    const done = await runOf(plan.batch);
    assert.deepEqual(done.results.map((each) => [each.state, each.to, each.copied, each.missed]), [["done", "归档/资料", [], []]], JSON.stringify(done.results));
    assert.equal(await dst.read("归档/资料/r.md"), "![[归档/资料/图.png]] ![m](归档/资料/图.png) [[资料/s]] [s](归档/资料/s.md) [t](/归档/资料/s.md) ![近](图.png)\n", "its pictures and its links to its own pages written to where they went with it ([[资料/s]] leads there still: the vault reads a wikilink's path by its end)");
    assert.equal(await dst.runtime.side().wikiPicture(dst.idAt("归档/资料/r.md"), "归档/资料/图.png"), path.join(dst.root, "归档", "资料", "图.png"), "it shows from its new place");
    // A plain folder's path from its root.
    const plain = await folder({ "资料/r.md": "![m](/资料/图.png) [s](/资料/s.md) ![近](图.png)\n", "资料/s.md": "# s\n", "资料/图.png": PNG });
    const into = await folder({ "归档/x.md": "# X\n" });
    const flat = await planOf(plain, into, "归档", [{ dir: "资料" }]);
    assert.deepEqual([flat.ask, flat.impact.links.count], [undefined, 0], JSON.stringify(flat.impact.links));
    assert.deepEqual((await runOf(flat.batch)).results.map((each) => each.state), ["done"]);
    assert.equal(await into.read("归档/资料/r.md"), "![m](/归档/资料/图.png) [s](/归档/资料/s.md) ![近](图.png)\n");
    // A folder moved by itself (the lifecycle's moveAcross): its pictures and its links written the same, nothing asked.
    const one = await folder({ "资料/r.md": "![m](/资料/图.png) [s](/资料/s.md)\n", "资料/s.md": "# s\n", "资料/图.png": PNG });
    const there = await folder({ "归档/x.md": "# X\n" });
    const moved = await lifecycle.moveAcross(one.runtime.side(), there.runtime.side(), { dir: "资料", to: "归档" });
    assert.ok(moved.moved && !moved.ask, JSON.stringify(moved));
    assert.equal(await there.read("归档/资料/r.md"), "![m](/归档/资料/图.png) [s](/归档/资料/s.md)\n");
  }

  // ---------- an embed of a picture by its name alone, an <img> of a Markdown file's HTML: their pictures go along ----------
  // (the review's second medium: neither was taken along, and the move said it was all done)
  {
    const vault = { ".obsidian/app.json": "{}", "笔记/a.md": "![[图.png]]\n", "笔记/b.md": "# B\n\n![[图.png|200]]\n", "附件/图.png": PNG };
    const src = await folder(vault);
    const dst = await folder({ ".obsidian/app.json": "{}", "x.md": "# X\n" });
    const plan = await planOf(src, dst, "", [src.doc("笔记/a.md")]);
    assert.deepEqual([plan.ask, plan.impact.links.count], [undefined, 0], JSON.stringify(plan.impact));
    const done = await runOf(plan.batch);
    assert.deepEqual(done.results.map((each) => [each.state, each.copied, each.missed]), [["done", ["assets/图.png"], []]], JSON.stringify(done.results));
    assert.equal(await dst.read("a.md"), "![[图.png]]\n", "the new vault finds it by its name as well: left as written");
    assert.ok((await dst.bytes("assets/图.png")).equals(PNG) && (await src.there("附件/图.png")), "copied; the original stays for who else uses it");
    assert.equal(await dst.runtime.side().wikiPicture(dst.idAt("a.md"), "图.png"), path.join(dst.root, "assets", "图.png"));
    // The folder of pictures chosen too: across first (an embed's picture by its name is one it draws from), nothing copied, the embed
    // as it was (the new vault finds it by its name there too).
    const both = await folder(vault);
    const into = await folder({ ".obsidian/app.json": "{}", "x.md": "# X\n" });
    const whole = await planOf(both, into, "", [both.doc("笔记/a.md"), { dir: "附件" }]);
    assert.deepEqual((await runOf(whole.batch)).results.map((each) => [each.state, each.copied]), [["done", []], ["done", []]]);
    assert.deepEqual([await into.read("a.md"), await into.there("assets/图.png"), await into.there("附件/图.png")], ["![[图.png]]\n", false, true]);
    // The new vault has a picture of that name already: the name would lead to two, so the path to the copy is written.
    const busy = await folder({ ".obsidian/app.json": "{}", "别处/图.png": Buffer.concat([PNG, Buffer.from("x")]) });
    const one = await lifecycle.moveAcross(src.runtime.side(), busy.runtime.side(), { fileId: src.idAt("笔记/b.md"), to: "" });
    assert.deepEqual([one.moved, one.copied], [true, ["assets/图.png"]], JSON.stringify(one));
    assert.equal(await busy.read("b.md"), "# B\n\n![[assets/图.png|200]]\n");
    assert.equal(await busy.runtime.side().wikiPicture(busy.idAt("b.md"), "assets/图.png"), path.join(busy.root, "assets", "图.png"));
  }
  {
    const fenced = "```html\n<img src=\"图/z.png\">\n```\n";
    const text = `# A\n\n<img src="图/p.png" width="200">\n\n文字 <img src='图/q.png'> 文字，<a href="c.md">c</a>\n\n${fenced}`;
    const src = await folder({ "a.md": text, "c.md": "# C\n", "图/p.png": PNG, "图/q.png": PNG, "图/z.png": PNG });
    const dst = await folder({ "x.md": "# X\n" });
    const plan = await planOf(src, dst, "", [src.doc("a.md")]);
    assert.deepEqual([plan.ask, plan.impact.links.count], [undefined, 0], `a link of its HTML to a page that stays: its own, written, never asked: ${JSON.stringify(plan.impact.links)}`);
    const done = await runOf(plan.batch);
    assert.deepEqual(done.results.map((each) => [each.state, [...(each.copied ?? [])].sort(), each.missed]), [["done", ["assets/p.png", "assets/q.png"], []]], JSON.stringify(done.results));
    assert.equal(await dst.read("a.md"), text.replace("图/p.png", "assets/p.png").replace("图/q.png", "assets/q.png").replace('href="c.md"', `href="../${path.basename(src.root)}/c.md"`), "an <img> of its HTML written to its copy, its <a> to the page where it stays; code as it is");
    assert.ok(!(await dst.there("assets/z.png")), "what code shows is no picture of it");
  }

  // ---------- a plain page that stays and leads to what moves (batch-ui, the note trash-many left): counted, never written ----------
  {
    const page = `<!doctype html>\n<html><head><meta charset="utf-8"><title>页</title></head>\n<body><p><img src="笔记/图.png"> <a href="笔记/a.md">A</a></p></body></html>\n`;
    const src = await folder({ "笔记/a.md": "# A\n", "笔记/图.png": PNG, "页.html": page, "别处.html": "<!doctype html><title>别</title><p>没有链接</p>\n" });
    const dst = await folder({ "x.md": "# X\n" });
    assert.equal(src.runtime.store().recordOf(src.idAt("页.html")).format, "web-html", "a plain page");
    const plan = await planOf(src, dst, "", [src.doc("笔记/a.md")]);
    assert.deepEqual([plan.ask, plan.impact.links.inbound, plan.impact.links.pages, plan.impact.links.names], ["links", 1, 1, ["页.html"]], JSON.stringify(plan.impact.links));
    // The page moving with what it leads to: nothing of it read (as before), nothing asked.
    const both = await planOf(src, dst, "", [src.doc("笔记/a.md"), src.doc("页.html")]);
    assert.deepEqual([both.ask, both.impact.links.count], [undefined, 0], JSON.stringify(both.impact.links));
    // A single move the same: asked, its links counted; moved with `keep`, the page's bytes as they were.
    const one = await lifecycle.moveAcross(src.runtime.side(), dst.runtime.side(), { fileId: src.idAt("笔记/a.md"), to: "" });
    assert.deepEqual([one.ask, one.inbound, one.pages, one.names, one.left], [true, 1, 1, ["页.html"], { pages: 1 }], JSON.stringify(one));
    const moved = await lifecycle.moveAcross(src.runtime.side(), dst.runtime.side(), { fileId: src.idAt("笔记/a.md"), to: "", links: "keep" });
    assert.equal(moved.moved, true, JSON.stringify(moved));
    assert.equal(await src.read("页.html"), page, "never written");
    // "update" the same: a plain page is never written, said among those it could not write.
    const again = await folder({ "笔记/a.md": "# A\n", "页.html": page.replace("笔记/图.png", "x.png") });
    const elsewhere = await folder({ "x.md": "# X\n" });
    const updated = await lifecycle.moveAcross(again.runtime.side(), elsewhere.runtime.side(), { fileId: again.idAt("笔记/a.md"), to: "", links: "update" });
    assert.deepEqual([updated.moved, updated.updated, updated.missed, updated.left], [true, 0, ["页.html"], { pages: 1 }], JSON.stringify(updated));
    assert.equal(await again.read("页.html"), page.replace("笔记/图.png", "x.png"));
  }
} finally {
  for (const runtime of runtimes.values()) await runtime.close().catch(() => {});
}

// ---------- the route: a server, two folders of its sidebar ----------
let server = null;
const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DEFAULT_FOLDER", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_SYSTEM_TRASH"].map((name) => [name, process.env[name]]));
try {
  const base = path.join(temporary, "route");
  const mine = path.join(base, "我的文档");
  const other = path.join(base, "项目");
  Object.assign(process.env, { GALLERY_DATA_DIR: path.join(base, "data"), GALLERY_ASSETS_DIR: path.join(base, "assets"), GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_SYSTEM_TRASH: path.join(base, "trash") });
  delete process.env.GALLERY_DEFAULT_FOLDER;
  await write(path.join(mine, "a.md"), "# A\n\n见 [B](b.md)。\n");
  await write(path.join(mine, "b.md"), "# B\n");
  await write(path.join(mine, "留.md"), "# 留\n\n[A](a.md)\n");
  await write(path.join(other, "x.md"), "# X\n");
  const { startProductionServer } = await import("../../src/server/production.mjs");
  server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
  const origin = `http://127.0.0.1:${server.port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = async (pathname, body) => {
    const answer = await fetch(`${origin}${pathname}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) });
    return { status: answer.status, body: await answer.json().catch(() => null) };
  };
  const ROUTE = "/__gallery/workspace/folder-batch-across";
  const home = JSON.parse(await fs.readFile(path.join(base, "data", "settings.json"), "utf8")).defaultFolder.id;
  const project = (await post("/__gallery/workspace/folder-add", { path: other, after: null })).body.id;
  const idOf = async (file) => (await post(`/~${home}/__gallery/folder/locate`, { path: file })).body.doc.id;
  const [a, b] = [await idOf("a.md"), await idOf("b.md")];
  assert.equal((await post("/__gallery/workspace/favorite", { add: [`~${home}/${a}`] })).status, 200);
  const plan = await post(ROUTE, { step: "plan", from: home, to: project, into: "", items: [{ doc: a }, { doc: b }] });
  assert.deepEqual([plan.status, plan.body.ask, plan.body.impact.links.inbound, plan.body.impact.links.count], [200, "links", 1, 1], JSON.stringify(plan.body));
  const progress = await fetch(`${origin}${ROUTE}?id=${plan.body.batch}`);
  assert.deepEqual([progress.status, (await progress.json()).running], [200, false]);
  const foreign = await new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: server.port, path: `${ROUTE}?id=${plan.body.batch}`, headers: { Host: `attacker.example:${server.port}` } }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode));
    }).on("error", reject);
  });
  assert.equal(foreign, 403, "another Host: refused");
  assert.equal((await fetch(`${origin}${ROUTE}`, { method: "PUT" })).status, 405);
  const done = await post(ROUTE, { step: "run", batch: plan.body.batch, links: "keep" });
  assert.deepEqual([done.status, done.body.results.map((each) => each.state), done.body.docs.map((doc) => doc.path).sort(), done.body.undo], [200, ["done", "done"], ["a.md", "b.md"], false], JSON.stringify(done.body));
  const { favorites } = await (await fetch(`${origin}/__gallery/workspace/favorites`)).json();
  assert.ok(JSON.stringify(favorites).includes(`~${project}/${a}`), `its favorite follows: ${JSON.stringify(favorites)}`);
  assert.equal((await post(ROUTE, { step: "plan", from: home, to: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", into: "", items: [{ doc: a }] })).status, 404, "no folder of the sidebar");
  assert.equal((await post(ROUTE, { step: "plan", from: home, to: "../x", into: "", items: [{ doc: a }] })).status, 404);
} finally {
  await server?.close?.();
  for (const [name, value] of Object.entries(kept)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
}
console.log("Checked a selection moved into another column (batch-across): planned read-only, the other documents' links asked about once for the whole batch and what moves written for where everything lies once all are across (052-across-links), each item across by its file id with its history's id and its favorite, a picture two share copied once, pictures and data chosen with their documents moved first, names taken, clashing or passed over and files no document is refused alone, never a folder into itself, items changed since the plan skipped, one that fails or a batch stopped half way said with the links no one was asked about, what failed tried again knowing what the first batch took across, another program's file never written over, the copies across volumes, an Obsidian vault's links, a folder moved whole into a deeper place with what it names from the root, the pictures of an embed by its name alone and of a Markdown file's <img>, and the route of a server.");

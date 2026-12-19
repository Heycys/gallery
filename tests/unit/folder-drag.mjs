import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderOrder } from "../../src/server/folder-order.mjs";
import { referencesTo } from "../../src/server/folder-relink.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";

// What stage P6 gives a local folder's column (docs/folders.md "Dragging"): the reader's order of a folder's rows kept in Gallery's data folder (src/server/folder-order.mjs), and
// through the runtime a document and a folder moved into another folder (their own relative links worked out again from
// where they stand, links between what moves as they were, other documents' links asked about: updated or left), 撤销
// putting every file the move wrote back byte for byte, one written since kept with the move's links alone taken back; the
// gate of P6: every picture and link of the folder leads somewhere before the move, after it and after 撤销.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-drag-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.access(target).then(() => true, () => false);

// ---------- the order (folder-order.mjs) ----------
{
  const state = path.join(temporary, "order-state");
  const written = [];
  const order = createFolderOrder({ state, write: async (file, text) => { written.push(text); await write(file, text); } });
  await order.load();
  const level = { folders: [{ name: "a" }, { name: "b" }, { name: "c" }], documents: [{ id: "doc-aaaaaaaa" }, { id: "doc-bbbbbbbb" }, { id: "doc-cccccccc" }] };
  assert.deepEqual(order.sort("", level), level, "no order: by name, as listed");
  await order.set("", { docs: ["doc-cccccccc", "doc-aaaaaaaa"], folders: ["c"] });
  const sorted = order.sort("", level);
  assert.deepEqual(sorted.documents.map((doc) => doc.id), ["doc-cccccccc", "doc-aaaaaaaa", "doc-bbbbbbbb"], "what the list names first, the rest by name after");
  assert.deepEqual(sorted.folders.map((folder) => folder.name), ["c", "a", "b"]);
  const stored = JSON.parse(await fs.readFile(path.join(state, "order.json"), "utf8"));
  assert.deepEqual(stored, { version: 1, dirs: { "": { docs: ["doc-cccccccc", "doc-aaaaaaaa"], folders: ["c"] } } }, "order.json in the state folder");
  // A folder renamed in place keeps its place; one moved away leaves its folder's list; the lists under it go with it.
  await order.set("c", { docs: ["doc-dddddddd"] });
  await order.set("c/d", { folders: ["e"] });
  await order.moved({ dir: { from: "c", to: "c2" } });
  assert.deepEqual(order.of(""), { docs: ["doc-cccccccc", "doc-aaaaaaaa"], folders: ["c2"] }, "renamed: its place kept");
  assert.deepEqual([order.of("c2").docs, order.of("c2/d").folders, order.of("c").docs], [["doc-dddddddd"], ["e"], []], "its own lists under its new path");
  const taken = order.snapshot(["", "c2", "x"]);
  await order.moved({ dir: { from: "c2", to: "x/c2" }, docs: [{ docId: "doc-aaaaaaaa", from: "a.md", to: "x/a.md" }], place: { dir: "x", docs: ["doc-aaaaaaaa"] } });
  assert.deepEqual(order.of(""), { docs: ["doc-cccccccc"], folders: [] }, "moved away: out of its folder's lists");
  assert.deepEqual(order.of("x").docs, ["doc-aaaaaaaa"], "where it was dropped");
  await order.restore(taken);
  assert.deepEqual([order.of("").docs, order.of("").folders, order.of("x").docs], [["doc-cccccccc", "doc-aaaaaaaa"], ["c2"], []], "a snapshot put back");
  // Read again from the file: the same.
  const again = createFolderOrder({ state, write: async () => {} });
  await again.load();
  assert.deepEqual(again.of(""), order.of(""));
  assert.ok(written.length >= 4);
}

// ---------- 新建's anchors (folder-order.mjs `after`, tree-place) ----------
{
  const state = path.join(temporary, "anchor-state");
  const order = createFolderOrder({ state, write });
  await order.load();
  const ids = (level) => level.documents.map((doc) => doc.id);
  const docs = (...names) => ({ folders: [], documents: names.map((name) => ({ id: `doc-${name}` })) });
  await order.anchor("", "doc-n1", "doc-b");
  await order.anchor("", "doc-n2", "");
  await order.anchor("", "doc-n3", "doc-b");
  await order.anchor("", "doc-n4", "doc-n1");
  // By name a, b, c with the new ones among them: n3 then n1 (then n4, below n1) right below b, n2 after all the rest.
  assert.deepEqual(ids(order.sort("", docs("a", "b", "c", "n1", "n2", "n3", "n4"))), ["doc-a", "doc-b", "doc-n3", "doc-n1", "doc-n4", "doc-c", "doc-n2"], "below their anchors, the latest nearest; \"\" at the end");
  // Its anchor gone from the folder: by name again.
  assert.deepEqual(ids(order.sort("", docs("a", "c", "n1", "n2", "n4"))), ["doc-a", "doc-c", "doc-n1", "doc-n4", "doc-n2"], "an anchor no longer there: where its name puts it (one below it still below it)");
  // 全部文件's rows (rows of no document kept where they are).
  const rows = [{ name: "a" }, { name: "b", id: "doc-b" }, { name: "pic.png" }, { name: "n1", id: "doc-n1" }];
  assert.deepEqual(order.placed("", rows, (row) => row.id).map((row) => row.name), ["a", "b", "n1", "pic.png"], "全部文件: the new one below its anchor, the rest by name");
  // Read again: the same; a snapshot and its restore keep them; a conversion's id taken over (swapId), as anchor and as anchored.
  const again = createFolderOrder({ state, write: async () => {} });
  await again.load();
  assert.deepEqual(again.of("").after, order.of("").after, "read again: the same anchors, in the order made");
  const taken = order.snapshot([""]);
  await order.swapId("", "doc-n1", "doc-m1");
  assert.deepEqual(ids(order.sort("", docs("a", "b", "c", "m1", "n4"))), ["doc-a", "doc-b", "doc-m1", "doc-n4", "doc-c"], "converted: its place and the one below it kept");
  // A move out of the folder takes its anchor away; a list written whole (a drag) takes all of the folder's.
  await order.moved({ docs: [{ docId: "doc-n3", from: "n3.md", to: "x/n3.md" }] });
  assert.ok(!("doc-n3" in order.of("").after), "moved away: its anchor gone");
  await order.set("", { folders: ["z"] });
  assert.ok(order.of("").after, "a list of folders alone: the anchors kept");
  await order.set("", { docs: ["doc-c", "doc-a"] });
  assert.ok(!("after" in order.of("")), "a drag's list of documents: none left");
  await order.restore(taken);
  assert.deepEqual(Object.keys(order.of("").after), ["doc-n1", "doc-n2", "doc-n3", "doc-n4"], "a snapshot put back with its anchors");
  // A new one made again where it was (its id anchored anew): the latest place.
  await order.anchor("", "doc-n1", "", new Set(["doc-n1", "doc-n2", "doc-b"]));
  assert.deepEqual(order.of("").after, { "doc-n2": "", "doc-n1": "" }, "anchored anew; the anchors of documents gone taken away");
}

// ---------- through the runtime ----------
const root = path.join(temporary, "notes");
const state = path.join(temporary, "state");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const files = {
  "a.md": "# 首页\n\n![图](./assets/a.png)\n\n看 [计划](项目/计划.md#目标) 和 [周报](<项目/周报.md>)。\n",
  "项目/计划.md": "# 计划\n\n![封面](../assets/a.png)\n\n## 目标\n\n回到 [首页](../a.md#首页)，见 [周报](周报.md) 和 [参考][r]。\n\n[r]: <../assets/a b.png> \"图\"\n",
  "项目/周报.md": "周报：[计划](./计划.md)。\n",
  "归档/2025/old.md": "旧的。\n",
  "其他.md": "﻿# 其他\r\n\r\n[计划](%E9%A1%B9%E7%9B%AE/%E8%AE%A1%E5%88%92.md)\r\n",
  "没人引用.md": "没有链接。\n",
};
for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
await write(path.join(root, "assets", "a.png"), PNG);
await write(path.join(root, "assets", "a b.png"), PNG);
const TOKEN = "d".repeat(32);
const trees = [];
const runtime = createFolderRuntime({ id: "fp-ddd444", root, state, watch: false, token: TOKEN, logger: { warn() {}, info() {} }, onTree: (moved = []) => trees.push(moved) });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body, token = TOKEN) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const get = (route) => fetch(`${origin}${route}`).then(async (response) => ({ status: response.status, body: await response.json() }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const read = (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8");
const bytes = (relative) => fs.readFile(path.join(root, ...relative.split("/")));
// Every file of the folder, byte for byte (pictures too): what 撤销 must give back.
async function snapshot() {
  const out = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(path.join(root, ...dir.split("/").filter(Boolean)), { withFileTypes: true })) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(relative);
      else out[relative] = (await bytes(relative)).toString("base64");
    }
  };
  await walk("");
  return out;
}
// The gate of P6: every picture and link of every Markdown file of the folder leads to a file there.
async function broken() {
  const docs = runtime.store().list();
  const out = [];
  for (const doc of docs.filter((each) => each.format === "markdown")) {
    for (const reference of referencesTo(await read(doc.path), { from: doc.path, docs, exists: () => false })) {
      if (!(await exists(path.join(root, ...reference.target.split("/"))))) out.push(`${doc.path} → ${reference.written}`);
    }
  }
  return out;
}
const plan = () => idOf("项目/计划.md") ?? idOf("归档/2025/计划.md");
try {
  assert.deepEqual(await broken(), [], "every picture and link leads somewhere before");
  const before = await snapshot();
  const planId = plan();

  // ---- the order: dragged up and down in its folder; no file touched; refreshed, still so ----
  const root0 = (await get("/__gallery/folder/tree?dir=")).body;
  assert.deepEqual(root0.documents.map((doc) => doc.name), ["a.md", "没人引用.md", "其他.md"], "by name first");
  const ordered = await post("/__gallery/folder/order", { dir: "", docs: [idOf("其他.md"), idOf("a.md")] });
  assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
  assert.deepEqual(ordered.body.documents.map((doc) => doc.name), ["其他.md", "a.md", "没人引用.md"], "the order the reader dragged, what it does not name after by name");
  assert.equal((await post("/__gallery/folder/order", { dir: "", folders: ["项目", "归档"] })).status, 200);
  await runtime.refresh();
  const root1 = (await get("/__gallery/folder/tree?dir=")).body;
  assert.deepEqual([root1.folders.map((folder) => folder.name), root1.documents.map((doc) => doc.name)], [["项目", "归档"], ["其他.md", "a.md", "没人引用.md"]], "read again: the same order, folders still first");
  assert.deepEqual(await snapshot(), before, "ordering touches no file of the folder");
  assert.ok(JSON.parse(await fs.readFile(path.join(state, "order.json"), "utf8")).dirs[""], "kept in Gallery's data folder");
  assert.equal((await post("/__gallery/folder/order", { dir: "没有", docs: [] })).status, 404);
  assert.equal((await post("/__gallery/folder/order", { dir: "", docs: "x" })).status, 400);
  assert.equal((await post("/__gallery/folder/order", { dir: "", docs: [] }, "bad")).status, 403, "the token checked");

  // ---- a document moved deeper: others link to it, so asked first; nothing moved yet ----
  assert.equal((await post("/__gallery/folder/move", { slug: planId, to: "项目" })).body.moved, false, "into its own folder: nothing");
  const asked = await post("/__gallery/folder/move", { slug: planId, to: "归档/2025" });
  assert.deepEqual([asked.status, asked.body.ask, asked.body.count], [200, true, 3], JSON.stringify(asked.body));
  assert.deepEqual(asked.body.names.sort(), ["a.md", "其他.md", "周报.md"].sort(), "the documents that link to it, never itself");
  assert.ok(await exists(path.join(root, "项目", "计划.md")), "asked: nothing moved");

  // 一并更新: moved, its id along, its own relative links from where it stands now, the others' written again.
  const moved = await post("/__gallery/folder/move", { slug: planId, to: "归档/2025", links: "update", place: { docs: [planId, idOf("归档/2025/old.md")] } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.deepEqual([moved.body.moved, moved.body.doc.path, moved.body.doc.id, moved.body.updated, moved.body.from, moved.body.to], [true, "归档/2025/计划.md", planId, 3, "项目/计划.md", "归档/2025/计划.md"]);
  assert.ok(typeof moved.body.undo === "string" && moved.body.undo.length > 8, "an id for 撤销");
  assert.equal(await read("归档/2025/计划.md"), "# 计划\n\n![封面](../../assets/a.png)\n\n## 目标\n\n回到 [首页](../../a.md#首页)，见 [周报](../../项目/周报.md) 和 [参考][r]。\n\n[r]: <../../assets/a b.png> \"图\"\n", "its own links: pictures, a link with its anchor, a definition in <…>");
  assert.equal(await read("a.md"), "# 首页\n\n![图](./assets/a.png)\n\n看 [计划](归档/2025/计划.md#目标) 和 [周报](<项目/周报.md>)。\n", "a link to it written again, its anchor kept, nothing else");
  assert.equal(await read("项目/周报.md"), "周报：[计划](../归档/2025/计划.md)。\n", "./ from beside it: now a path up and down");
  assert.equal((await bytes("其他.md")).toString("utf8"), "﻿# 其他\r\n\r\n[计划](%E5%BD%92%E6%A1%A3/2025/%E8%AE%A1%E5%88%92.md)\r\n", "a BOM, CRLF and %-escapes kept");
  assert.ok(!(await exists(path.join(root, "项目", "计划.md"))), "the old place empty");
  assert.equal(idOf("归档/2025/计划.md"), planId, "its id along");
  assert.deepEqual(await broken(), [], "every picture and link leads somewhere after the move");
  assert.deepEqual((await get("/__gallery/folder/tree?dir=归档/2025")).body.documents.map((doc) => doc.name), ["计划.md", "old.md"], "where it was dropped among the rows there");
  assert.ok(trees.some((each) => each.includes(planId)), "the workbench told it moved");

  // 撤销: the file back, every file the move wrote byte for byte as before; the order as it was.
  const undone = await post("/__gallery/folder/unmove", { undo: moved.body.undo });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.deepEqual([undone.body.undone, undone.body.doc.path, undone.body.doc.id, undone.body.kept], [true, "项目/计划.md", planId, []]);
  assert.deepEqual(await snapshot(), before, "撤销: every file of the folder byte for byte as before the move");
  assert.equal(idOf("项目/计划.md"), planId, "its id back with it");
  assert.deepEqual((await get("/__gallery/folder/tree?dir=归档/2025")).body.documents.map((doc) => doc.name), ["old.md"]);
  assert.deepEqual(await broken(), [], "and every link leads somewhere again");
  assert.equal((await post("/__gallery/folder/unmove", { undo: moved.body.undo })).status, 404, "undone once");
  const versions = (await runtime.edits().historyAction({ slug: idOf("a.md"), action: "versions", all: true }))[1].versions;
  assert.equal(versions[0].kind, "links", "each write a version of the reader's (历史版本: 更新了链接)");

  // 只移动文件: the others left as they were; its own links still worked out again (its pictures never break).
  const kept = await post("/__gallery/folder/move", { slug: planId, to: "归档/2025", links: "keep" });
  assert.deepEqual([kept.status, kept.body.updated], [200, 0], JSON.stringify(kept.body));
  assert.equal(await read("a.md"), files["a.md"], "keep: the others as they were");
  assert.ok((await read("归档/2025/计划.md")).includes("![封面](../../assets/a.png)"), "its own pictures still lead there");
  assert.equal((await post("/__gallery/folder/unmove", { undo: kept.body.undo })).status, 200);
  assert.deepEqual(await snapshot(), before, "撤销 of a keep: as before");

  // Nobody links to it: no question, moved at once; 撤销.
  const lone = idOf("没人引用.md");
  const quick = await post("/__gallery/folder/move", { slug: lone, to: "项目" });
  assert.deepEqual([quick.status, quick.body.ask, quick.body.moved], [200, undefined, true], JSON.stringify(quick.body));
  assert.ok(await exists(path.join(root, "项目", "没人引用.md")));
  assert.equal((await post("/__gallery/folder/unmove", { undo: quick.body.undo })).status, 200);
  assert.deepEqual(await snapshot(), before);

  // Written since (someone else wrote a.md, the moved file too, between the move and 撤销): not written over. The move goes
  // back; a.md keeps what was written, only the move's link taken back; the moved file the same; the others as before.
  const again = await post("/__gallery/folder/move", { slug: planId, to: "归档/2025", links: "update" });
  assert.equal(again.status, 200);
  await write(path.join(root, "a.md"), `${await read("a.md")}\n外部加的一段。\n`);
  await runtime.edits().noteTaken(idOf("a.md"), await read("a.md"));
  await write(path.join(root, "归档", "2025", "计划.md"), (await read("归档/2025/计划.md")).replace("写完", "写完") + "\n外部也改了它。\n");
  await runtime.edits().noteTaken(planId, await read("归档/2025/计划.md"));
  const partly = await post("/__gallery/folder/unmove", { undo: again.body.undo });
  assert.equal(partly.status, 200, JSON.stringify(partly.body));
  assert.deepEqual(partly.body.kept.sort(), ["a.md", "计划.md"].sort(), "what was written since: said");
  assert.equal(await read("a.md"), `${files["a.md"]}\n外部加的一段。\n`, "a.md: what was written since kept, the move's link taken back");
  assert.equal(await read("项目/计划.md"), `${files["项目/计划.md"]}\n外部也改了它。\n`, "the moved file back, what was written since kept, its links for its old place again");
  assert.equal(await read("项目/周报.md"), files["项目/周报.md"], "one not written since: byte for byte");
  assert.equal((await bytes("其他.md")).toString("base64"), before["其他.md"]);
  assert.deepEqual(await broken(), [], "nothing broken");
  await write(path.join(root, "a.md"), files["a.md"]);
  await write(path.join(root, "项目", "计划.md"), files["项目/计划.md"]);
  await runtime.refresh();
  await runtime.edits().noteTaken(idOf("a.md"), files["a.md"]);
  await runtime.edits().noteTaken(planId, files["项目/计划.md"]);

  // ---- a folder moved: what it holds goes with it (their ids, links between them as they were), links out of it and into it
  // worked out again ----
  assert.equal((await post("/__gallery/folder/order", { dir: "项目", docs: [idOf("项目/周报.md"), planId] })).status, 200);
  // Its icon (meta.json's dirs, by its path; 2026-12-06) goes with it, and back with 撤销.
  assert.equal((await post("/__gallery/folder/dir-icon", { dir: "项目", icon: "🗂️" })).status, 200);
  const folderAsked = await post("/__gallery/folder/move", { dir: "项目", to: "归档" });
  assert.deepEqual([folderAsked.body.ask, folderAsked.body.count], [true, 2], JSON.stringify(folderAsked.body));
  const folderMoved = await post("/__gallery/folder/move", { dir: "项目", to: "归档", links: "update" });
  assert.equal(folderMoved.status, 200, JSON.stringify(folderMoved.body));
  assert.deepEqual([folderMoved.body.dir, folderMoved.body.docs.length], ["归档/项目", 2]);
  assert.equal(idOf("归档/项目/计划.md"), planId, "the ids of what it holds along");
  const movedPlan = await read("归档/项目/计划.md");
  assert.ok(movedPlan.includes("![封面](../../assets/a.png)") && movedPlan.includes("[周报](周报.md)") && movedPlan.includes("[首页](../../a.md#首页)"), `links out of it worked out again, between what it holds as they were: ${movedPlan}`);
  assert.equal(await read("归档/项目/周报.md"), files["项目/周报.md"], "a link inside it as it was: the file not written");
  assert.ok((await read("a.md")).includes("[计划](归档/项目/计划.md#目标)") && (await read("a.md")).includes("[周报](<归档/项目/周报.md>)"), await read("a.md"));
  assert.deepEqual(await broken(), [], "a folder moved: nothing broken");
  assert.deepEqual((await get("/__gallery/folder/tree?dir=")).body.folders.map((folder) => folder.name), ["归档"], "its place in its folder's order taken out");
  assert.deepEqual((await get("/__gallery/folder/tree?dir=归档/项目")).body.documents.map((doc) => doc.name), ["周报.md", "计划.md"], "the order of what it holds goes with it");
  assert.equal((await get("/__gallery/folder/tree?dir=项目")).status, 404);
  assert.equal((await get("/__gallery/folder/tree?dir=归档")).body.folders.find((folder) => folder.name === "项目")?.icon, "🗂️", "its icon along");
  const folderUndone = await post("/__gallery/folder/unmove", { undo: folderMoved.body.undo });
  assert.equal(folderUndone.status, 200, JSON.stringify(folderUndone.body));
  assert.deepEqual(await snapshot(), before, "撤销 of a folder moved: byte for byte as before");
  assert.deepEqual((await get("/__gallery/folder/tree?dir=")).body.folders.map((folder) => folder.name), ["项目", "归档"], "its place in the order back");
  assert.equal((await get("/__gallery/folder/tree?dir=")).body.folders.find((folder) => folder.name === "项目")?.icon, "🗂️", "its icon back");
  assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(path.join(state, "meta.json"), "utf8")).dirs), ["项目"], "kept by its path alone");
  assert.deepEqual((await get("/__gallery/folder/tree?dir=项目")).body.documents.map((doc) => doc.name), ["周报.md", "计划.md"], "and what it holds in its order");
  assert.equal(idOf("项目/计划.md"), planId);

  // ---- refused ----
  assert.equal((await post("/__gallery/folder/move", { dir: "归档", to: "归档/2025" })).body.reason, "inside", "a folder never into what it holds");
  assert.equal((await post("/__gallery/folder/move", { dir: "归档", to: "归档" })).body.reason, "inside", "nor into itself");
  assert.equal((await post("/__gallery/folder/move", { slug: planId, to: "没有" })).status, 404, "a folder that is not there");
  await write(path.join(root, "归档", "2025", "计划.md"), "同名的。\n");
  await runtime.refresh();
  const clash = await post("/__gallery/folder/move", { slug: planId, to: "归档/2025", links: "keep" });
  assert.deepEqual([clash.status, clash.body.reason], [409, "taken"], JSON.stringify(clash.body));
  assert.equal(clash.body.message, "「2025」里已经有「计划.md」了");
  assert.equal(await read("归档/2025/计划.md"), "同名的。\n", "nothing written over");
  await fs.rm(path.join(root, "归档", "2025", "计划.md"));
  await runtime.refresh();
  // Something at its old place by the time of 撤销: refused, the move left as it is.
  const stays = await post("/__gallery/folder/move", { slug: lone, to: "项目" });
  await write(path.join(root, "没人引用.md"), "新来的。\n");
  await runtime.refresh();
  const refused = await post("/__gallery/folder/unmove", { undo: stays.body.undo });
  assert.deepEqual([refused.status, refused.body.reason], [409, "taken"], JSON.stringify(refused.body));
  assert.equal(await read("没人引用.md"), "新来的。\n", "nothing written over");
  assert.ok(await exists(path.join(root, "项目", "没人引用.md")), "the move left as it is");
  const entries = await fs.readdir(root);
  assert.ok(!entries.some((name) => name.startsWith(".") || name.endsWith(".json")), `nothing of Gallery's in the folder: ${entries}`);
} finally {
  server.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}

console.log("Checked a local folder's drag of stage P6: the order of a folder's rows in Gallery's data folder (no file touched, read again the same, following renames and moves), a document and a folder moved (their own relative links worked out again, links between what moves as they were, others asked about: updated with their BOM, CRLF and %-escapes, or left), 撤销 byte for byte, one written since kept with the move's links taken back, refusals, and every picture and link leading somewhere before, after and after 撤销.");

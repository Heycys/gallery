import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { DROP_MOST, droppedItems, partRefusal } from "../../src/server/folder-drop.mjs";
import { droppedTree } from "../../src/shared/dropped-files.mjs";
import { uploadStore } from "../../src/transfer/uploads.mjs";

// Files and folders of the system dropped on the sidebar's tree (tree-drop, the user's 2026-12-18 item 76; docs/folders.md "Files
// dropped in"): what a request may say (src/server/folder-drop.mjs droppedItems, partRefusal), and through a folder's runtime
// (POST /__gallery/folder/drop, the lifecycle's dropIn): a copy of each upload's bytes, never converted, never over anything (" 2"
// where its name is taken, a page's stem a folder beside it has too), a folder whole (its folders, an empty one, a dot file in it),
// what of it no file may be named left out and said, into a folder 导入 may write into alone (no hidden one, none passed over, no
// junction, none out of the folder), its uploads' temporary files taken away; the token.
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-drop-"));
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
};
const exists = (target) => fs.access(target).then(() => true, () => false);
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");

// ---------- what a request may say ----------
const id = (n) => `u-${String(n).padStart(16, "0")}`;
assert.equal(partRefusal(".obsidian"), null, "a dot first below the top: copied as it is");
assert.ok(partRefusal(".私密.md", { top: true }), "the dropped thing itself with a dot first: the column would never list it");
for (const name of ["a:b.md", "con", "con.txt", "x.", "x ", "a\u0001b", "a\u007fb", ".git", ".HG", "x".repeat(241)]) assert.ok(partRefusal(name), name);
assert.equal(partRefusal("资料"), null);
for (const items of [null, [], {}, [{ path: "a.md" }], [{ path: "a.md", upload: "u-1" }], [{ path: "a.md", upload: id(1), dir: true }], [{ path: "../a.md", upload: id(1) }],
  [{ path: "资料/../x.md", upload: id(1) }], [{ path: "资料//x.md", upload: id(1) }], [{ path: "/x.md", upload: id(1) }], [{ path: "./x.md", upload: id(1) }],
  [{ path: "a", dir: true }, { path: "b/x.md", upload: id(1) }], [{ path: "a", dir: true }, { path: "a", upload: id(1) }],
  [{ path: "a", dir: true }, { path: "a/x.md", upload: id(1) }, { path: "a/y.md", upload: id(1) }], Array.from({ length: DROP_MOST + 1 }, (_, n) => ({ path: `a/${n}`, upload: id(n) }))]) {
  assert.ok(droppedItems(items).error, JSON.stringify(items)?.slice(0, 120));
}
assert.equal(droppedItems([{ path: ".私密.md", upload: id(1) }]).error, "name", "the dropped thing's own name");
assert.equal(droppedItems([{ path: ".git", dir: true }]).error, "name");
assert.ok(partRefusal("..."), "a directory cannot consist only of dots");
assert.ok(partRefusal("." + "a".repeat(240)), "the leading dot counts towards the length");
assert.equal(partRefusal(".obsidian"), null, "ordinary nested dot folders are kept");
const read = droppedItems([{ path: "资料", dir: true }, { path: "资料/空", dir: true }, { path: "资料/图/点.png", upload: id(1) }, { path: "资料/.obsidian/app.json", upload: id(2) },
  { path: "资料/a:b.md", upload: id(3) }, { path: "资料/.git/HEAD", upload: id(4) }, { path: "资料/con/x.md", upload: id(5) }, { path: "资料/说明.md", upload: id(6) }]);
assert.deepEqual([read.name, read.kind], ["资料", "dir"]);
assert.deepEqual(read.files.map((file) => file.path), ["图/点.png", ".obsidian/app.json", "说明.md"], "a dot file in it kept");
assert.deepEqual(read.dirs, [".obsidian", "图", "空"], "its folders, parents first, an empty one too");
assert.deepEqual(read.left.map((each) => each.path), ["资料/a:b.md", "资料/.git", "资料/con"], "what no file may be named left out, by its own path");
assert.deepEqual(droppedItems([{ path: "周报.md", upload: id(1) }]), { name: "周报.md", kind: "file", files: [{ path: "", upload: id(1) }], dirs: [], left: [] });

// ---------- through a folder's runtime ----------
const root = path.join(temporary, "folder");
await write(path.join(root, "a.md"), "# A\n");
await write(path.join(root, "笔记", "x.md"), "# X\n");
await write(path.join(root, "已有.txt"), "原来的\n");
await fs.mkdir(path.join(root, "方案"));
await write(path.join(root, "方案", "b.md"), "# B\n");
await fs.mkdir(path.join(root, ".hidden"));
await fs.mkdir(path.join(root, "node_modules", "pkg"), { recursive: true });
await fs.mkdir(path.join(root, "忽略的"));
await write(path.join(root, ".gitignore"), "忽略的/\n*.log\n");
const outside = path.join(temporary, "outside");
await fs.mkdir(outside);
let junction = false;
try {
  if (process.platform === "win32") execFileSync("cmd", ["/c", "mklink", "/J", path.join(root, "外"), outside], { stdio: "ignore" });
  else await fs.symlink(outside, path.join(root, "外"), "dir");
  junction = true;
} catch {} // no links here: that part is skipped
const TOKEN = "d".repeat(32);
const trees = [];
const runtime = createFolderRuntime({ id: "fp-ddd555", root, state: path.join(temporary, "state"), watch: false, token: TOKEN, logger: { warn() {}, info() {} }, onTree: (moved = []) => trees.push(moved) });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (body, token = TOKEN) => fetch(`${origin}/__gallery/folder/drop`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const uploads = uploadStore();
let count = 0;
// An upload as the workbench's would be (the transfer service's store, its temporary file): its id.
const upload = async (data, name = "x") => {
  const upload = `u-${(++count).toString(16).padStart(16, "0")}`;
  uploads.set(upload, { file: await write(path.join(temporary, "uploads", upload), data), name, at: Date.now() });
  return upload;
};
try {
  assert.equal((await post({ dir: "", items: [{ path: "周报.md", upload: await upload("# 周报\n") }] }, "bad")).status, 403, "the token checked");
  // A file into the root: a copy of its bytes, its record made (the column lists it), the sidebar told, the upload's file gone.
  const told = trees.length;
  const bytes = "# 周报\r\n\r\n先写结论。\r\n";
  const first = await upload(bytes);
  const one = await post({ dir: "", items: [{ path: "周报.md", upload: first }] });
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.deepEqual([one.body.path, one.body.name, one.body.kind, one.body.left], ["周报.md", "周报.md", "file", []]);
  assert.equal(await fs.readFile(path.join(root, "周报.md"), "utf8"), bytes, "its bytes as they came (no conversion)");
  assert.equal(runtime.store().idOf(path.join(root, "周报.md")), one.body.docId, "its record made at once");
  assert.ok(trees.length > told, "the sidebar told");
  assert.equal(await exists(path.join(temporary, "uploads", first)), false, "the upload's file taken away");
  // Again: beside it, never over it.
  const again = await post({ dir: "", items: [{ path: "周报.md", upload: await upload("# 另一份\n") }] });
  assert.equal(again.body.path, "周报 2.md");
  assert.equal(await fs.readFile(path.join(root, "周报.md"), "utf8"), bytes, "the first one as it was");
  const plain = await post({ dir: "", items: [{ path: "已有.txt", upload: await upload("新的\n") }] });
  assert.deepEqual([plain.status, plain.body.path], [200, "已有 2.txt"]);
  assert.equal(await fs.readFile(path.join(root, "已有.txt"), "utf8"), "原来的\n");
  // A page whose stem a folder beside it has: named apart (it would be that folder's page: 同名文件夹也算被占).
  assert.equal((await post({ dir: "", items: [{ path: "方案.md", upload: await upload("# 方案\n") }] })).body.path, "方案 2.md");
  // Into a folder of it, and into a plain folder no document is in yet.
  assert.equal((await post({ dir: "笔记", items: [{ path: "图.png", upload: await upload(PNG) }] })).body.path, "笔记/图.png");
  await fs.mkdir(path.join(root, "新的空"));
  assert.equal((await post({ dir: "新的空", items: [{ path: "y.md", upload: await upload("# Y\n") }] })).body.path, "新的空/y.md");
  // A folder: whole (its folders as they were, an empty one, a dot file in it), the empty ones kept listed; what no file may be
  // named left out and said (a version store's folder among them: nothing of .git written).
  const folderItems = async () => [
    { path: "资料", dir: true }, { path: "资料/空", dir: true }, { path: "资料/图", dir: true },
    { path: "资料/说明.md", upload: await upload("# 说明\n") }, { path: "资料/图/点.png", upload: await upload(PNG) },
    { path: "资料/.obsidian/app.json", upload: await upload("{}\n") }, { path: "资料/a:b.md", upload: await upload("x") }, { path: "资料/.git/HEAD", upload: await upload("ref\n") },
  ];
  const whole = await post({ dir: "", items: await folderItems() });
  assert.equal(whole.status, 200, JSON.stringify(whole.body));
  assert.deepEqual([whole.body.path, whole.body.kind], ["资料", "dir"]);
  const walk = async (dir, at = "") => (await Promise.all((await fs.readdir(dir, { withFileTypes: true })).map(async (entry) => (entry.isDirectory() ? [`${at}${entry.name}/`, ...(await walk(path.join(dir, entry.name), `${at}${entry.name}/`))] : [`${at}${entry.name}`])))).flat().sort();
  assert.deepEqual(await walk(path.join(root, "资料")), [".obsidian/", ".obsidian/app.json", "图/", "图/点.png", "空/", "说明.md"]);
  assert.deepEqual(whole.body.left.map((each) => each.path), ["资料/a:b.md", "资料/.git"], "what was left out, said");
  assert.ok(whole.body.left.every((each) => typeof each.message === "string" && each.message), "with why");
  assert.ok(runtime.store().madeDirs().includes("资料/空"), "an empty folder kept listed");
  assert.equal((await post({ dir: "", items: await folderItems() })).body.path, "资料 2", "again: 资料 2");
  // A folder that cannot be made, even an empty one, must be reported. Skip its descendants and keep its siblings.
  const store = runtime.store();
  const { makeDir } = store;
  const skipped = await upload("# 不写入\n");
  try {
    store.makeDir = async (relative) => {
      if (relative === "部分/空" || relative === "部分/满") throw Object.assign(new Error("full"), { code: "ENOSPC" });
      return makeDir.call(store, relative);
    };
    const partial = await post({ dir: "", items: [
      { path: "部分/空", dir: true }, { path: "部分/满/下一级/a.md", upload: skipped },
      { path: "部分/正常", dir: true }, { path: "部分/b.md", upload: await upload("# B\n") },
    ] });
    assert.equal(partial.status, 200, JSON.stringify(partial.body));
    assert.deepEqual(partial.body.left.map((each) => each.path).sort(), ["部分/满", "部分/空"]);
    assert.ok(partial.body.left.every((each) => each.message === "磁盘空间不够"));
    assert.deepEqual(await walk(path.join(root, "部分")), ["b.md", "正常/"]);
    assert.deepEqual(store.madeDirs().filter((p) => p.startsWith("部分/")), ["部分/正常"]);
    assert.equal(await exists(path.join(temporary, "uploads", skipped)), false);
  } finally {
    store.makeDir = makeDir;
  }
  const denied = { isFile: true, name: "不可读.md", file: (_, fail) => fail(new Error("access denied")) };
  await assert.rejects(droppedTree(denied), /access denied/, "a file dropped alone with no bytes to upload");
  const batches = [[denied], []];
  const unread = await droppedTree({ isDirectory: true, name: "文件夹", createReader: () => ({ readEntries: (receive) => receive(batches.shift()) }) });
  assert.deepEqual(unread.unread, ["文件夹/不可读.md"], "a file that could not be read is reported along with unread folders");
  // Into a folder not there, a hidden one, one passed over, out of the folder, a junction: refused, nothing written.
  for (const dir of ["没有", ".hidden", "node_modules", "node_modules/pkg", "忽略的", "../outside", "笔记/../..", "外/x", "a.md", "笔记::$INDEX_ALLOCATION", "笔记 ", 3]) {
    assert.equal((await post({ dir, items: [{ path: "z.md", upload: await upload("# Z\n") }] })).status, 404, String(dir));
  }
  if (junction) assert.equal((await post({ dir: "外", items: [{ path: "z.md", upload: await upload("# Z\n") }] })).status, 404, "a junction or link to a folder outside");
  // Short names are optional on NTFS. Only exercise an alias actually assigned to this fixture.
  if (process.platform === "win32") {
    const long = path.join(root, "node_modules");
    const short = path.join(root, "NODE_M~1");
    if (await fs.realpath(short).catch(() => null) === await fs.realpath(long)) {
      assert.equal((await post({ dir: "NODE_M~1", items: [{ path: "z.md", upload: await upload("# Z\n") }] })).status, 404);
      assert.deepEqual(await fs.readdir(long), ["pkg"]);
    }
  }
  assert.deepEqual(await fs.readdir(outside), [], "nothing written outside");
  assert.deepEqual([await fs.readdir(path.join(root, "node_modules", "pkg")), await fs.readdir(path.join(root, "忽略的"))], [[], []], "nor in what is passed over");
  // A name the folder's rules pass over (its .gitignore's *.log): refused, the sidebar would never list it.
  const passed = await post({ dir: "", items: [{ path: "x.log", upload: await upload("log\n") }] });
  assert.deepEqual([passed.status, passed.body.reason], [409, "passed"]);
  assert.equal(await exists(path.join(root, "x.log")), false);
  // What a request may not say: a path out, a dot name first, an upload gone, the body's shape.
  assert.equal((await post({ dir: "", items: [{ path: "../x.md", upload: await upload("x") }] })).status, 400, "a path out");
  const dotted = await post({ dir: "", items: [{ path: ".私密.md", upload: await upload("x") }] });
  assert.deepEqual([dotted.status, dotted.body.reason], [400, "name"]);
  assert.match(dotted.body.message, /点/, "said why");
  assert.equal(await exists(path.join(root, ".私密.md")), false);
  assert.equal((await post({ dir: "", items: [{ path: "gone.md", upload: id(999) }] })).status, 410, "an upload not there");
  const halfGone = await post({ dir: "", items: [{ path: "半", dir: true }, { path: "半/有.md", upload: await upload("# 有\n") }, { path: "半/没有.md", upload: id(998) }] });
  assert.equal(halfGone.status, 200, JSON.stringify(halfGone.body));
  assert.deepEqual(halfGone.body.left.map((each) => each.path), ["半/没有.md"], "a folder's upload gone: that one said");
  assert.equal((await post({ dir: "" })).status, 400, "nothing to drop");
  // Two names of a dropped folder the disk tells apart by case alone (Windows and macOS do not): the second left out, never over the first.
  if (process.platform === "win32" || process.platform === "darwin") {
    const twice = await post({ dir: "", items: [{ path: "大小写", dir: true }, { path: "大小写/A.md", upload: await upload("# 第一\n") }, { path: "大小写/a.md", upload: await upload("# 第二\n") }] });
    assert.deepEqual(twice.body.left.map((each) => each.path), ["大小写/a.md"]);
    assert.equal(await fs.readFile(path.join(root, "大小写", "A.md"), "utf8"), "# 第一\n");
    const merged = await post({ dir: "", items: [{ path: "同目录/A/1.md", upload: await upload("# 一\n") }, { path: "同目录/a/2.md", upload: await upload("# 二\n") }] });
    assert.deepEqual(merged.body.left, []);
    assert.deepEqual((await fs.readdir(path.join(root, "同目录", "A"))).sort(), ["1.md", "2.md"]);
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  await runtime.close();
  if (junction) await fs.rm(path.join(root, "外"), { recursive: false, force: true }).catch(() => fs.rmdir(path.join(root, "外")).catch(() => {}));
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
console.log("folder drop: a request read before anything is touched (a path out, a name no file may have, one dropped thing, the uploads' ids); a file copied byte for byte and known at once, never over anything (\" 2\", a page's stem a folder has taken too), a folder whole (its folders, an empty one kept listed, a dot file), what no file may be named left out and said (.git among them), into the root, a folder of it or a plain one alone (missing, hidden, passed over, out, a junction refused), a name the rules pass over refused, an upload gone said, the uploads' files taken away, the token");

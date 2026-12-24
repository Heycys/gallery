import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away as the process ends: the registry made here holds files.db open until then)
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { createPictureWrites } from "../../src/server/picture-write.mjs";
import { uploadStore } from "../../src/transfer/uploads.mjs";
import { jpegOriented, pngEdited } from "../../src/shared/picture-bytes.mjs";
import { stampOfStat } from "../../src/render/media-ref.mjs";
import { pngBomb, pngChunk, pngOf } from "../fixtures/media/build.mjs";

// A picture turned or cropped in the picture view, written (docs/folders.md "A picture turned or cropped"; src/server/picture-write.mjs):
// POST /__gallery/folder/picture through a folder's runtime over HTTP, each guard by itself:
//   1. who may ask: a POST of the workbench's own page (its Host, its Origin, its token: never a sandboxed frame's "null");
//   2. what may be named: a picture of the folder by its own name through plain folders; not one out of it, a link, one behind a junction,
//      another spelling of a name, a folder, another kind of file, a version store's, one with another name (a hard link), a read-only
//      one, a file opened by itself;
//   3. what is written: a whole picture of one frame, of the file's very format, within the limits a picture is shown by; its upload used
//      once, its temporary file gone after, whatever is answered;
//   4. a save: only over the version the page showed; the file's bytes as given, what it held kept in the data folder first (not kept:
//      nothing written), held by another program: nothing written, nothing left beside it;
//   5. 撤销: the very bytes back, while the file is what the save wrote; nothing of another picture's or another folder's;
//   6. a copy: beside it under 创建副本's name, never over anything;
//   7. what is kept has a cap; what the facts say may be written.
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-picture-")));
const media = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "media", "image");
const fixture = (name) => fs.readFile(path.join(media, name));
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
};
const exists = (target) => fs.lstat(target).then(() => true, () => false);
const windows = process.platform === "win32";

const root = path.join(temporary, "folder");
const data = path.join(temporary, "data");
const kept = path.join(data, "pictures");
const photo = await fixture("photo.jpg");
const alpha = await fixture("alpha.png");
const webp = await fixture("lossy.webp");
await write(path.join(root, "照片", "湖.jpg"), photo);
await write(path.join(root, "图标.png"), alpha);
await write(path.join(root, "封面.webp"), webp);
await write(path.join(root, "名字是图.png"), photo); // a JPEG by its bytes
await write(path.join(root, "动图.gif"), await fixture("animated.gif"));
await write(path.join(root, "线条.svg"), await fixture("plain.svg"));
await write(path.join(root, "说明.md"), "# 说明\n\n![湖](照片/湖.jpg)\n");
await write(path.join(root, ".git", "图标.png"), alpha);
await fs.mkdir(path.join(root, "目录.png"));
const outside = path.join(temporary, "outside");
await write(path.join(outside, "外面.png"), alpha);
await write(path.join(temporary, "旁边.png"), alpha);
let junction = false;
let link = false;
try {
  if (windows) execFileSync("cmd", ["/c", "mklink", "/J", path.join(root, "外"), outside], { stdio: "ignore" });
  else await fs.symlink(outside, path.join(root, "外"), "dir");
  junction = true;
} catch {} // no links here: that part is skipped
try {
  await fs.symlink(path.join(outside, "外面.png"), path.join(root, "链接.png"), "file");
  link = true;
} catch {} // Windows without the right to make one
await fs.link(path.join(outside, "外面.png"), path.join(root, "硬链接.png"));
await write(path.join(root, "只读.png"), alpha);
await fs.chmod(path.join(root, "只读.png"), 0o444);

const TOKEN = "d".repeat(32);
const quiet = { warn() {}, info() {}, error() {} };
const updated = [];
const runtime = createFolderRuntime({ id: "fp-ccc333", root, state: path.join(temporary, "state"), data, watch: false, token: TOKEN, logger: quiet, onUpdated: (...told) => updated.push(told) });
await runtime.ready;
const serve = async (of) => {
  const server = http.createServer((request, response) => of.handle(request, response, () => { response.statusCode = 404; response.end("{}"); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
};
const { server, origin } = await serve(runtime);
const ROUTE = "/__gallery/folder/picture";
const ask = (body, { at = origin, headers = {}, method = "POST" } = {}) => fetch(`${at}${ROUTE}`, {
  method, headers: { Origin: at, "Content-Type": "application/json", "X-Gallery-Token": TOKEN, ...headers }, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
}).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const facts = (relative, at = origin) => fetch(`${at}/__gallery/folder/entry?path=${encodeURIComponent(relative)}`).then((response) => response.json());
const stampOf = async (relative) => stampOfStat(await fs.stat(path.join(root, ...relative.split("/"))));
const uploads = uploadStore();
let count = 0;
const made = []; // every upload's temporary file
const upload = async (bytes) => {
  const id = `u-${(++count).toString(16).padStart(16, "0")}`;
  const file = await write(path.join(temporary, "uploads", id), bytes);
  uploads.set(id, { file, name: "picture", at: Date.now() });
  made.push(file);
  return id;
};
const read = (relative) => fs.readFile(path.join(root, ...relative.split("/")));
const same = (a, b, message) => assert.ok(Buffer.from(a).equals(Buffer.from(b)), message);
const keptNow = async () => (await fs.readdir(kept).catch(() => [])).sort();
const temps = async (dir) => (await fs.readdir(dir)).filter((name) => name.endsWith(".tmp"));
const refused = (answer, status, reason, message) => assert.deepEqual([answer.status, answer.body?.ok, answer.body?.reason], [status, false, reason], `${message}: ${JSON.stringify(answer.body)}`);
const turned = Buffer.from(jpegOriented(photo, 6));
const quarter = Buffer.from(await pngEdited(alpha, { turns: 1 }));
const save = async (relative, bytes, more = {}) => ask({ how: "save", path: relative, stamp: await stampOf(relative).catch(() => "none"), upload: await upload(bytes), ...more });

try {
  // ---------- 1. who may ask ----------
  {
    const body = { how: "save", path: "照片/湖.jpg", stamp: await stampOf("照片/湖.jpg"), upload: await upload(turned) };
    assert.equal((await ask(body, { headers: { "X-Gallery-Token": "bad" } })).status, 403, "the token");
    assert.equal((await ask(body, { headers: { "X-Gallery-Token": "" } })).status, 403, "none");
    assert.equal((await ask(body, { headers: { Origin: "http://127.0.0.1:1" } })).status, 403, "another origin");
    assert.equal((await ask(body, { headers: { Origin: "null" } })).status, 403, "a sandboxed frame's");
    // fetch() sets its own Host: this one by hand.
    const host = await new Promise((resolve, reject) => {
      const request = http.request(`${origin}${ROUTE}`, { method: "POST", headers: { Host: "evil.test", Origin: "http://evil.test", "Content-Type": "application/json", "X-Gallery-Token": TOKEN } }, (response) => { response.resume(); resolve(response.statusCode); });
      request.on("error", reject);
      request.end(JSON.stringify(body));
    });
    assert.equal(host, 403, "another host's name");
    assert.notEqual((await ask(body, { headers: { "Content-Type": "text/plain" } })).status, 200, "a form's type");
    assert.notEqual((await ask(null, { method: "GET" })).status, 200, "a GET");
    assert.ok([400, 413].includes((await ask({ ...body, path: "x".repeat(8 * 1024 * 1024) })).status), "a body past the route's");
    same(await read("照片/湖.jpg"), photo, "nothing written by any of them");
    assert.deepEqual(await keptNow(), [], "and nothing kept");
  }

  // ---------- 2. what may be named ----------
  for (const how of ["save", "copy"]) {
    const base = async () => ({ how, stamp: "0".repeat(12), upload: await upload(quarter) });
    for (const bad of [null, "", 5, "/图标.png", "../旁边.png", "照片/../图标.png", "照片//湖.jpg", "./图标.png", "照片\\湖.jpg"]) refused(await ask({ ...(await base()), path: bad }), 400, "path", `${how} ${JSON.stringify(bad)}`);
    assert.ok([400, 404, 409].includes((await ask({ ...(await base()), path: "图\0标.png" })).status), "a name no disk has");
    refused(await ask({ ...(await base()), path: path.join(root, "图标.png") }), 400, "path", "an absolute path");
    if (windows) refused(await ask({ ...(await base()), path: path.join(root, "图标.png").replaceAll("\\", "/") }), 404, "missing", "one with a drive's letter");
    refused(await ask({ ...(await base()), path: "说明.md" }), 415, "kind", "a document");
    refused(await ask({ ...(await base()), path: ".git/图标.png" }), 409, "readonly", "a version store's");
    refused(await ask({ ...(await base()), path: "没有/图.png" }), 404, "missing", "a folder that is not there");
    if (junction) refused(await ask({ ...(await base()), path: "外/外面.png" }), 404, "missing", "behind a junction");
  }
  {
    const base = async () => ({ how: "save", stamp: "0".repeat(12), upload: await upload(quarter) });
    refused(await ask({ ...(await base()), path: "没有.png" }), 404, "missing", "none there");
    refused(await ask({ ...(await base()), path: "目录.png" }), 404, "missing", "a folder");
    if (link) refused(await ask({ ...(await base()), path: "链接.png" }), 404, "missing", "a link");
    refused(await save("硬链接.png", quarter), 409, "readonly", "one with another name");
    refused(await save("只读.png", quarter), 409, "readonly", "a read-only one");
    if (windows) {
      refused(await ask({ ...(await base()), path: "图标.png::$DATA" }), 415, "kind", "a stream of its own");
      refused(await ask({ ...(await base()), path: "图标.png:x.png" }), 404, "missing", "one named as a picture");
      refused(await ask({ ...(await base()), how: "copy", path: "图标.png:x.png" }), 409, "name", "nor a copy named so");
      // Its 8.3 name, where the disk keeps one.
      await write(path.join(root, "a long name of a picture.png"), alpha);
      const short = execFileSync("cmd", ["/c", "for", "%I", "in", `("${path.join(root, "a long name of a picture.png")}")`, "do", "@echo", "%~nxsI"], { encoding: "utf8", windowsVerbatimArguments: true }).trim();
      if (/~/.test(short)) refused(await ask({ ...(await base()), path: short }), 404, "missing", `its short name ${short}`);
      await fs.rm(path.join(root, "a long name of a picture.png"));
    }
    refused(await ask({ how: "delete", path: "图标.png" }), 400, "how", "another way");
    refused(await ask({ path: "图标.png" }), 400, "how", "none");
    refused(await ask({ how: "toString", path: "图标.png" }), 400, "how", "a name every object has");
  }
  same(await read("图标.png"), alpha, "none of them written");
  same(await fs.readFile(path.join(outside, "外面.png")), alpha, "nor what they lead to");
  same(await fs.readFile(path.join(temporary, "旁边.png")), alpha);

  // ---------- 3. what is written ----------
  {
    const stamp = await stampOf("图标.png");
    refused(await ask({ how: "save", path: "图标.png", stamp }), 400, "body", "no upload");
    refused(await ask({ how: "save", path: "图标.png", stamp, upload: "../../x" }), 400, "body", "no upload's id");
    refused(await ask({ how: "save", path: "图标.png", stamp, upload: "u-ffffffffffffffff" }), 410, "upload", "one that is not there");
    refused(await save("图标.png", Buffer.from("<html>not a picture</html>")), 415, "picture", "no picture");
    refused(await save("图标.png", quarter.subarray(0, quarter.length - 20)), 415, "picture", "one cut short");
    refused(await save("图标.png", Buffer.concat([quarter.subarray(0, 33), pngChunk("acTL", Buffer.alloc(8)), quarter.subarray(33)])), 415, "picture", "an animated one");
    refused(await save("图标.png", pngBomb(20000, 20000, 1000)), 413, "size", "more pixels than a picture is shown with");
    refused(await save("图标.png", turned), 415, "format", "another format than the file's");
    refused(await save("名字是图.png", quarter), 415, "format", "by what the file holds, not by its name");
    refused(await save("动图.gif", quarter), 415, "format", "a GIF is never written");
    refused(await save("线条.svg", quarter), 415, "format", "nor an SVG");
    for (const how of ["save", "copy"]) refused(await ask({ how, path: "图标.png", stamp, upload: await upload(Buffer.concat([quarter, Buffer.alloc(64 * 1024 * 1024)])) }), 413, "size", `${how}: a file past a picture's bytes`);
    // An upload is used once.
    const once = await upload(quarter);
    refused(await ask({ how: "save", path: "图标.png", stamp: "0".repeat(12), upload: once }), 409, "changed", "a stamp that is not the file's");
    refused(await ask({ how: "save", path: "图标.png", stamp, upload: once }), 410, "upload", "asked again with the same one");
    refused(await ask({ how: "save", path: "图标.png", upload: await upload(quarter) }), 400, "stamp", "no version said");
    same(await read("图标.png"), alpha, "nothing written");
    assert.deepEqual(await keptNow(), [], "nothing kept");
  }

  // ---------- 4. a save ----------
  const jpegFacts = await facts("照片/湖.jpg");
  assert.deepEqual([jpegFacts.preview.writes, jpegFacts.preview.format, jpegFacts.preview.width, jpegFacts.preview.height], ["save", "jpeg", 160, 120]);
  const first = await ask({ how: "save", path: "照片/湖.jpg", stamp: jpegFacts.preview.stamp, upload: await upload(turned) });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  same(await read("照片/湖.jpg"), turned, "the bytes given");
  assert.equal(first.body.stamp, await stampOf("照片/湖.jpg"), "its new version said");
  const after = await facts("照片/湖.jpg");
  assert.deepEqual([after.preview.stamp, after.preview.width, after.preview.height], [first.body.stamp, 120, 160]);
  assert.deepEqual(await temps(path.join(root, "照片")), [], "no temp file left");
  assert.deepEqual(await keptNow(), [`${first.body.undo}.json`, `${first.body.undo}.original`], "what it held, kept");
  same(await fs.readFile(path.join(kept, `${first.body.undo}.original`)), photo, "byte for byte");
  refused(await ask({ how: "save", path: "照片/湖.jpg", stamp: jpegFacts.preview.stamp, upload: await upload(photo) }), 409, "changed", "the version before: another write since");
  same(await read("照片/湖.jpg"), turned, "not written over");
  // Every format it holds, and one whose name says another.
  assert.equal((await save("图标.png", quarter)).status, 200);
  same(await read("图标.png"), quarter);
  const other = Buffer.from(webp);
  other[other.length - 1] ^= 1;
  assert.equal((await save("封面.webp", other)).status, 200);
  assert.equal((await save("名字是图.png", turned)).status, 200, "a JPEG named .png takes a JPEG");
  // The same bytes: nothing to write, nothing to undo.
  const nothing = await save("图标.png", quarter);
  assert.deepEqual([nothing.status, nothing.body.undo], [200, null]);
  // Two at once from the same version: one is written.
  {
    const stamp = await stampOf("图标.png");
    const half = Buffer.from(await pngEdited(alpha, { turns: 2 }));
    const both = await Promise.all([ask({ how: "save", path: "图标.png", stamp, upload: await upload(alpha) }), ask({ how: "save", path: "图标.png", stamp, upload: await upload(half) })]);
    assert.deepEqual(both.map((answer) => answer.status).sort(), [200, 409]);
    same(await read("图标.png"), both[0].status === 200 ? alpha : half);
  }
  // Held by another program: nothing written, nothing kept, nothing beside it.
  if (windows) {
    const target = path.join(root, "照片", "湖.jpg");
    const holding = async (share, run) => {
      const script = `$f=[IO.File]::Open('${target.replaceAll("'", "''")}','Open','Read','${share}'); [Console]::Out.WriteLine('held'); [Console]::In.ReadLine() | Out-Null; $f.Close()`;
      const holder = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: ["pipe", "pipe", "ignore"] });
      const gone = new Promise((resolve) => holder.on("exit", resolve));
      await new Promise((resolve, reject) => { holder.stdout.once("data", resolve); holder.once("exit", () => reject(new Error("the holder ended"))); });
      try {
        await run();
      } finally {
        holder.stdin.end("\n");
        await gone;
      }
    };
    const before = await keptNow();
    const stamp = await stampOf("照片/湖.jpg");
    for (const share of ["Read", "None"]) await holding(share, async () => refused(await ask({ how: "save", path: "照片/湖.jpg", stamp, upload: await upload(photo) }), 409, "locked", `held (${share})`));
    same(await read("照片/湖.jpg"), turned, "as it was");
    assert.deepEqual(await temps(path.join(root, "照片")), []);
    assert.deepEqual(await keptNow(), before, "nothing kept of a save that was not");
  }

  // ---------- 5. 撤销 ----------
  refused(await ask({ how: "undo", path: "图标.png", undo: first.body.undo }), 404, "undo", "another picture's");
  refused(await ask({ how: "undo", path: "照片/湖.jpg", undo: "../../x" }), 404, "undo", "no id");
  refused(await ask({ how: "undo", path: "照片/湖.jpg", undo: "p-0000000000000000" }), 404, "undo", "none kept");
  const back = await ask({ how: "undo", path: "照片/湖.jpg", undo: first.body.undo });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  same(await read("照片/湖.jpg"), photo, "the very bytes");
  assert.equal(back.body.stamp, await stampOf("照片/湖.jpg"));
  assert.ok(!(await keptNow()).some((name) => name.startsWith(first.body.undo)), "no longer kept");
  refused(await ask({ how: "undo", path: "照片/湖.jpg", undo: first.body.undo }), 404, "undo", "once");
  {
    const again = await save("照片/湖.jpg", turned);
    await fs.appendFile(path.join(root, "照片", "湖.jpg"), "x"); // another program's
    refused(await ask({ how: "undo", path: "照片/湖.jpg", undo: again.body.undo }), 409, "changed", "written since: left as it is");
    same(await read("照片/湖.jpg"), Buffer.concat([turned, Buffer.from("x")]));
    await fs.writeFile(path.join(root, "照片", "湖.jpg"), turned);
    // Its kept bytes spoiled: never put back.
    await fs.appendFile(path.join(kept, `${again.body.undo}.original`), "x");
    refused(await ask({ how: "undo", path: "照片/湖.jpg", undo: again.body.undo }), 404, "undo", "what was kept is not what it says");
    await fs.writeFile(path.join(root, "照片", "湖.jpg"), photo);
  }

  // ---------- 6. a copy ----------
  const copy = async (relative, bytes) => ask({ how: "copy", path: relative, upload: await upload(bytes) });
  const one = await copy("照片/湖.jpg", turned);
  assert.deepEqual([one.status, one.body.path, one.body.name], [200, "照片/湖 副本.jpg", "湖 副本.jpg"], JSON.stringify(one.body));
  same(await read("照片/湖 副本.jpg"), turned);
  same(await read("照片/湖.jpg"), photo, "the picture as it was");
  assert.equal((await copy("照片/湖.jpg", quarter)).body.path, "照片/湖 副本.png", "a PNG made of a JPEG: named one");
  assert.equal((await copy("照片/湖.jpg", turned)).body.path, "照片/湖 副本 2.jpg", "never over the one there");
  assert.equal((await copy("图标.png", quarter)).body.path, "图标 副本.png", "in the folder itself");
  assert.equal((await copy("动图.gif", quarter)).body.path, "动图 副本.png", "a GIF's, as a PNG");
  assert.equal((await copy("只读.png", quarter)).body.path, "只读 副本.png", "beside a read-only one");
  assert.equal((await copy("硬链接.png", quarter)).body.path, "硬链接 副本.png", "beside one with another name");
  await write(path.join(root, "没了.png"), alpha);
  await fs.rm(path.join(root, "没了.png"));
  assert.equal((await copy("没了.png", quarter)).body.path, "没了 副本.png", "of one removed meanwhile: what is seen is kept");
  refused(await copy(`${"长".repeat(78)}.png`, quarter), 409, "name", "a name the disk would not take");
  if (windows) {
    await write(path.join(root, "照片", "LAKE.jpg"), photo);
    await write(path.join(root, "照片", "lake 副本.JPG"), alpha);
    assert.equal((await copy("照片/LAKE.jpg", turned)).body.path, "照片/LAKE 副本 2.jpg", "a name in another case is taken");
  }
  assert.deepEqual([...(await temps(root)), ...(await temps(path.join(root, "照片")))], []);
  {
    // Eight at once: eight files, none written over another.
    const many = await Promise.all(Array.from({ length: 8 }, () => copy("封面.webp", webp)));
    assert.equal(new Set(many.map((answer) => answer.body.path)).size, 8, JSON.stringify(many.map((answer) => answer.body)));
  }

  // ---------- 7. the facts, a file opened by itself ----------
  assert.equal((await facts("只读.png")).preview.writes, "copy");
  assert.equal((await facts("硬链接.png")).preview.writes, "copy");
  assert.equal((await facts(".git/图标.png")).preview.writes, undefined);
  assert.equal((await facts("动图.gif")).preview.writes, "save", "where it is, not what it is");
  {
    const alone = createPictureWrites({ root, folder: "fp-ccc333", data, single: true, logger: quiet });
    const [status, body] = await alone.answer({ how: "save", path: "图标.png", stamp: await stampOf("图标.png"), upload: await upload(alpha) });
    assert.deepEqual([status, body.reason], [409, "readonly"], "a file opened by itself");
    assert.equal(await alone.mayOf("图标.png", await fs.stat(path.join(root, "图标.png"))), null);
    const other = createPictureWrites({ root, folder: "fp-ddd444", data, logger: quiet });
    const mine = await save("图标.png", quarter);
    const theirs = await other.answer({ how: "undo", path: "图标.png", undo: mine.body.undo ?? "p-0000000000000000" });
    assert.deepEqual([theirs[0], theirs[1].reason], [404, "undo"], "another folder's 撤销");
  }

  // ---------- 7. the cap, and what cannot be kept ----------
  {
    const small = path.join(temporary, "small");
    const pictures = [pngOf(2, 1, Buffer.alloc(8, 10)), pngOf(1, 2, Buffer.alloc(8, 200)), pngOf(1, 1, Buffer.alloc(4, 90))];
    await write(path.join(small, "a.png"), pictures[0]);
    const store = path.join(temporary, "small-data");
    const run = async (writes, bytes) => {
      const [status, body] = await writes.answer({ how: "save", path: "a.png", stamp: stampOfStat(await fs.stat(path.join(small, "a.png"))), upload: await upload(bytes) });
      assert.equal(status, 200, JSON.stringify(body));
      return body.undo;
    };
    const counted = createPictureWrites({ root: small, folder: "fp-eee555", data: store, keptCount: 2, logger: quiet });
    const ids = [];
    for (const at of [1, 2, 0, 1]) {
      ids.push(await run(counted, pictures[at]));
      await new Promise((resolve) => setTimeout(resolve, 20)); // their times apart
    }
    const listed = async () => (await fs.readdir(path.join(store, "pictures"))).filter((name) => name.endsWith(".original")).map((name) => name.slice(0, -9)).sort();
    assert.deepEqual(await listed(), ids.slice(2).sort(), "the two newest");
    const byBytes = createPictureWrites({ root: small, folder: "fp-eee555", data: store, keptBytes: 1, logger: quiet });
    const newest = await run(byBytes, pictures[2]);
    assert.deepEqual(await listed(), [newest], "past the bytes: the newest always, the rest gone");
    // The data folder takes nothing: the picture stays as it was.
    const broken = path.join(temporary, "broken-data");
    await write(path.join(broken, "pictures"), "a file where the folder would be");
    const none = createPictureWrites({ root: small, folder: "fp-eee555", data: broken, logger: quiet });
    const [status, body] = await none.answer({ how: "save", path: "a.png", stamp: stampOfStat(await fs.stat(path.join(small, "a.png"))), upload: await upload(pictures[0]) });
    assert.deepEqual([status, body.reason], [409, "keep"]);
    same(await fs.readFile(path.join(small, "a.png")), pictures[2], "not written");
  }
  assert.equal((await Promise.all(made.map(exists))).filter(Boolean).length, 1, "each upload's temporary file gone, but the one whose requests were refused at the door");
} finally {
  await fs.chmod(path.join(root, "只读.png"), 0o666).catch(() => {});
  if (junction) await fs.rm(path.join(root, "外"), { force: true, recursive: false }).catch(() => fs.rmdir(path.join(root, "外")).catch(() => {}));
  await runtime.close?.();
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}

console.log("folder-picture: ok");

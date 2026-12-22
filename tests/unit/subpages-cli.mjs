import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { portIsFree, processRuns } from "../../src/shared/preview-server.mjs";

// Subpages' commands (docs/folders.md "Subpages", S6 of the plan of 2026-12-17): gallery new <page's folder>/<file> beside a page of
// that folder's name makes that one folder and the file in it (with no server here, through a running one by its folder/new
// { under }), says so, and refuses what can have none (no page of that name: the ordinary 没有这个文件夹 with where a subpage goes;
// two pages of it, a name no folder may have, a file of that name, the folder's settings' 同名文件夹作为子页面 off; never two levels
// at once); a page opened by itself has its folder made here. gallery read of a page ends with its subpages (and --format json's
// `subpages`), gallery list --json gives each subpage its `parent`.

const run = promisify(execFile);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "subpages-cli-"));
const data = path.join(root, "data");
const home = path.join(root, "home");
const folder = path.join(root, "project");
const loose = path.join(root, "loose");
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const env = { GALLERY_DATA_DIR: data, GALLERY_ASSETS_DIR: path.join(root, "assets-home"), GALLERY_DEFAULT_WORKSPACE: home, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_PACKS: "1", GALLERY_LANGUAGE: "zh", GALLERY_SYSTEM_TRASH: path.join(root, "trash") };
const gallery = async (args, extra = {}) => {
  const all = { ...process.env, ...env, ...extra };
  delete all.GALLERY_WORKSPACE;
  try {
    const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: root, env: all, timeout: 240_000 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};
const offline = (args) => gallery(args, { GALLERY_NO_PREVIEW: "1" });
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.access(target).then(() => true, () => false);
const at = (...parts) => path.join(folder, ...parts);
const started = new Set();

try {
  await write(at("方案.html"), await galleryStarter({ title: "方案", lang: "zh-CN", language: "zh" }));
  await write(at("笔记.md"), "# 笔记\n");
  await write(at("双.md"), "# 双\n");
  await write(at("双.html"), await galleryStarter({ title: "双", lang: "zh-CN", language: "zh" }));
  await write(at("assets.md"), "# assets\n");
  await write(at("build.md"), "# build\n");
  await write(at("文件.md"), "# 文件\n");
  await write(at("文件"), "not a folder");
  await write(at("网页.html"), "<!doctype html><html><head><title>网页</title></head><body><p>字</p></body></html>");
  await write(at("关.md"), "# 关\n");
  await write(path.join(loose, "单独.md"), "# 单独\n");
  let result = await gallery(["folder", "add", folder]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  const folderId = /（(fp-[a-z2-7]{26})）/.exec(result.stdout)?.[1];
  assert.ok(folderId, result.stdout);

  // ---------- gallery new with no server: the page's folder made here ----------
  result = await offline(["new", at("方案", "调研.md"), "调研"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /新建了 Markdown 文件：.*调研\.md（「方案\.html」的子页面）/, result.stdout);
  assert.match(result.stdout, /新建了文件夹：.*方案（「方案\.html」的子页面都放在这里）/, result.stdout);
  assert.equal(await fs.readFile(at("方案", "调研.md"), "utf8"), "# 调研\n");
  // Its folder there now: the ordinary way, still said a subpage.
  result = await offline(["new", at("方案", "预算.html"), "预算"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /预算\.html（「方案\.html」的子页面）/, result.stdout);
  assert.ok(!/新建了文件夹/.test(result.stdout), "no folder made: it was there");
  // A subpage's subpage: one level at a time (方案/调研/ beside 方案/调研.md).
  result = await offline(["new", at("方案", "调研", "访谈.md")]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /（「调研\.md」的子页面）/, result.stdout);
  assert.ok(await exists(at("方案", "调研", "访谈.md")));
  // Never two levels at once: 笔记/甲/ with neither there is the ordinary refusal.
  result = await offline(["new", at("笔记", "甲", "乙.md")]);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stderr, /没有这个文件夹：.*甲/, result.stderr);
  assert.equal(await exists(at("笔记")), false, "nothing made");

  // What can have no subpages: refused, exit 1, nothing made.
  const refusedNew = async (file, words) => {
    const before = (await fs.readdir(folder)).sort();
    const out = await offline(["new", file]);
    assert.equal(out.code, 1, `${file}: ${out.stdout}${out.stderr}`);
    assert.match(out.stderr, words, `${file}: ${out.stderr}`);
    assert.deepEqual((await fs.readdir(folder)).sort(), before, `${file}: nothing made`);
  };
  await refusedNew(at("双", "x.md"), /两个叫「双」的页面（双\.html、双\.md|两个叫「双」的页面（双\.md、双\.html/);
  await refusedNew(at("assets", "x.md"), /「assets」是放图片的文件夹/);
  await refusedNew(at("build", "x.md"), /侧栏不列出叫「build」的文件夹/);
  await refusedNew(at("文件", "x.md"), /已经有叫「文件」的文件了/);
  await refusedNew(at("网页", "x.md"), /没有这个文件夹：.*网页（子页面要放在页面旁边同名的文件夹里：.* 里没有叫「网页」的 Gallery 文档或 Markdown）/);
  await refusedNew(at("没有", "x.md"), /子页面要放在页面旁边同名的文件夹里/);
  // The folder's settings' 同名文件夹作为子页面 off: none made.
  const settings = path.join(data, "folders", folderId.slice(3), "settings.json");
  const before = await fs.readFile(settings, "utf8").catch(() => null);
  await write(settings, JSON.stringify({ ...(before ? JSON.parse(before) : { version: 1, exclude: [], gitignore: true }), subpages: false }));
  await refusedNew(at("关", "x.md"), /关掉了「同名文件夹作为子页面」/);
  if (before === null) await fs.rm(settings);
  else await fs.writeFile(settings, before);

  // A page opened by itself (in no sidebar folder): its folder made here all the same, the file opened by itself as any.
  result = await offline(["new", path.join(loose, "单独", "子.md"), "子"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /（「单独\.md」的子页面）/, result.stdout);
  assert.match(result.stdout, /单独打开这一个文件（侧栏的「临时文件」）/, result.stdout);
  assert.ok(await exists(path.join(loose, "单独", "子.md")));

  // ---------- gallery read: the page's subpages, last ----------
  result = await gallery(["read", at("方案.html")]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  const last = result.stdout.trimEnd().split(/\r?\n/).at(-1);
  assert.match(last, /^子页面（方案\/，在 .*方案）：/, last);
  assert.ok(last.includes("调研.md（有 1 篇子页面）") && last.includes("预算.html"), last);
  result = await gallery(["read", at("方案.html"), "--outline"]);
  assert.match(result.stdout.trimEnd().split(/\r?\n/).at(-1), /^子页面（方案\//, "--outline ends with them too");
  result = await gallery(["read", at("方案.html"), "--json"]);
  const plan = JSON.parse(result.stdout).subpages;
  assert.deepEqual(plan.map(({ path: relative, format, subpages }) => [relative, format, subpages]).sort(), [["方案/调研.md", "markdown", 1], ["方案/预算.html", "gallery-html", undefined]], JSON.stringify(plan));
  assert.ok(plan.every((each) => path.isAbsolute(each.file)), "each with its file's path");
  result = await gallery(["read", at("方案", "调研.md"), "--json"]);
  assert.deepEqual(JSON.parse(result.stdout).subpages.map((each) => each.path), ["方案/调研/访谈.md"], "a Markdown page's");
  result = await gallery(["read", at("方案", "调研.md")]);
  assert.match(result.stdout.trimEnd().split(/\r?\n/).at(-1), /^子页面（调研\/，在 .*）：访谈\.md$/, result.stdout);
  result = await gallery(["read", at("笔记.md"), "--json"]);
  assert.deepEqual(JSON.parse(result.stdout).subpages, [], "a page of none: []");
  result = await gallery(["read", at("笔记.md")]);
  assert.ok(!/子页面/.test(result.stdout), "a page of none: no line");

  // ---------- gallery list --json: each subpage's parent ----------
  result = await gallery(["list", "--folder", folder, "--json"]);
  assert.equal(result.code, 0, result.stderr);
  const documents = JSON.parse(result.stdout).folders[0].documents;
  const parentOf = (relative) => documents.find((each) => each.path === relative)?.parent ?? null;
  assert.equal(parentOf("方案/调研.md"), "方案.html");
  assert.equal(parentOf("方案/预算.html"), "方案.html");
  assert.equal(parentOf("方案/调研/访谈.md"), "方案/调研.md");
  assert.equal(parentOf("笔记.md"), null);
  assert.ok(documents.every((each) => each.parent === undefined || typeof each.parent === "string"), "none where there is no page");

  // ---------- through a running server: folder/new { under } ----------
  const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
  let port = null;
  for (let candidate = high; candidate >= low && port === null; candidate--) if (await portIsFree(candidate)) port = candidate;
  env.GALLERY_PORT = String(port);
  result = await gallery(["open", at("笔记.md")]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const live = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8"));
  started.add(live.pid);
  result = await gallery(["new", at("笔记", "b.md"), "b"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /新建了 Markdown 文件：.*b\.md（「笔记\.md」的子页面）（本地文件夹 /, result.stdout);
  assert.match(result.stdout, /新建了文件夹：.*笔记（「笔记\.md」的子页面都放在这里）/, result.stdout);
  assert.match(result.stdout, /交给用户/, "its addresses");
  result = await gallery(["new", at("笔记", "a.md"), "a"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.ok(!/新建了文件夹/.test(result.stdout), result.stdout);
  // The server's tree: the page paired, the new ones at its folder's end (not by name).
  const base = `http://127.0.0.1:${live.port}/~${folderId}`;
  const tree = async (dir) => (await (await fetch(`${base}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`, { headers: { "X-Gallery-Token": live.token } })).json());
  const top = await tree("");
  assert.deepEqual(top.documents.find((doc) => doc.name === "笔记.md")?.kids, { dir: "笔记", count: 2 }, JSON.stringify(top.documents.map((doc) => [doc.name, doc.kids])));
  assert.deepEqual((await tree("笔记")).documents.map((doc) => doc.name), ["b.md", "a.md"], "新的子页面写在最后");
  // Refused through the server as with none: two pages of a name.
  result = await gallery(["new", at("双", "y.md")]);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stderr, /两个叫「双」的页面/, result.stderr);
  assert.equal(await exists(at("双")), false);
  console.log("subpages-cli: ok");
} finally {
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {}
    for (const until = Date.now() + 10_000; processRuns(pid) && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

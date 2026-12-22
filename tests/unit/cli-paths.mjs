import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { portIsFree, processRuns } from "../../src/shared/preview-server.mjs";
import { fileNamed, formatOfFile, namesFile } from "../../src/cli/markdown-docs.mjs";

// 3d (docs/folders.md "The commands"): every command that takes a document
// takes its path, and answers by what the file's format can (src/formats/registry.mjs capabilitiesOf). Each command and each
// format: a Gallery document that is one .html, a Markdown file, a CSV, a JSONL, a plain page; in a registered folder and opened
// by itself; with no server (the light mount: one file taken in, never the folder read) and with one running (its routes).

const run = promisify(execFile);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "cli-paths-"));
const data = path.join(root, "data");
const home = path.join(root, "home");
const folder = path.join(root, "project");
const loose = path.join(root, "loose");
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const env = { GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: home, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_SYSTEM_TRASH: path.join(root, "trash") };
const gallery = async (args, { cwd = root, extra = {} } = {}) => {
  const all = { ...process.env, ...env, ...extra };
  delete all.GALLERY_WORKSPACE;
  try {
    const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd, env: all, timeout: 240_000 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const shardOf = async () => {
  const folders = await fs.readdir(path.join(data, "folders")).catch(() => []);
  for (const id of folders) {
    const text = await fs.readFile(path.join(data, "folders", id, "files.json"), "utf8").catch(() => null);
    if (text) return JSON.parse(text).files;
  }
  return {};
};
const started = new Set();

try {
  // ---------- the files ----------
  const gdoc = path.join(folder, "分析.html");
  await write(gdoc, (await galleryStarter({ title: "分析", lang: "zh-CN", language: "zh" })).replace(/<\/main>/, "  <p>正文的字。</p>\n</main>"));
  await write(path.join(folder, "笔记.md"), "# 笔记\n\n第一段。\n\n## 第二节\n\n- 一\n- 二\n");
  await write(path.join(folder, "数据.csv"), "名字,数量\n苹果,3\n梨,4,5\n");
  await write(path.join(folder, "日志.jsonl"), '{"a":1}\n{"b":2}\n');
  await write(path.join(folder, "页面.html"), "<!doctype html><html><head><title>普通页</title></head><body><h1>你好</h1><p>字</p></body></html>");
  await write(path.join(folder, "子", "别的.md"), "# 别的\n");
  await write(path.join(loose, "单独.md"), "# 单独\n\n字。\n");
  await write(path.join(loose, "单独.html"), (await galleryStarter({ title: "单独", lang: "zh-CN", language: "zh" })).replace(/<\/main>/, "  <p>单独的字。</p>\n</main>"));

  // ---------- the pure parts ----------
  assert.ok(namesFile("a/b.md") && namesFile("x.csv") && namesFile("x.TSV") && namesFile("x.jsonl") && namesFile("x.ndjson") && namesFile("y.html") && namesFile("~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/doc-12345678"));
  assert.ok(!namesFile("report-2") && !namesFile("--out") && !namesFile("http://127.0.0.1:8080/generated/x.html") && !namesFile("x.docx") && namesFile("x.txt") && !namesFile("x.txt", { creating: true }), "a slug, an option, a page's address, another file: none; a text file every command's since MF-16c, never gallery new's");
  assert.equal(await formatOfFile(gdoc), "gallery-html", "a Gallery document by what it holds");
  assert.equal(await formatOfFile(path.join(folder, "页面.html")), "web-html");
  assert.equal(await formatOfFile(path.join(folder, "数据.csv")), "csv");

  // gallery notes of a file, a server that takes the request and never answers (the 3d review's low): said (timeout), never
  // written here as well (this process's data folder announces a server of this process, its port holding every request).
  {
    const { askFileNotes } = await import("../../src/cli/notes.mjs");
    const http = await import("node:http");
    const held = http.createServer(() => {});
    await new Promise((resolve) => held.listen(0, "127.0.0.1", resolve));
    const announced = path.join(process.env.GALLERY_DATA_DIR, "server.json");
    await write(announced, JSON.stringify({ port: held.address().port, pid: process.pid, token: "t", home }));
    try {
      const asked = await askFileNotes({ project: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", docId: "bbbbbbbbbbbbbbbbbbbbbbbbbb", file: path.join(folder, "没有.html") }, { done: ["x"] }, { wait: 300 });
      assert.deepEqual([asked.served, asked.answer.ok, asked.answer.reason], [true, false, "timeout"], JSON.stringify(asked));
    } finally {
      await fs.rm(announced, { force: true });
      held.closeAllConnections?.();
      await new Promise((resolve) => held.close(resolve));
    }
  }

  // A file opened by itself named by its address (0.5.2: ~fp-<its file id>/<its file id>, the ref an extension's resolve gives it):
  // its path, alone or in a whole address; refused where the two ids differ (no folder of that id), its record is in the trash or its
  // file is gone. (This process's registry: its data folder, not the commands' below.)
  {
    const { evidenceAt, sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
    const registry = sharedFileRegistry();
    const registered = async (target) => registry.register({ folderId: null, relativePath: target, evidence: await evidenceAt(target), format: "markdown" });
    const one = path.join(loose, "单独.md");
    const kept = await registered(one);
    assert.equal((await fileNamed(`~fp-${kept.fileId}/${kept.fileId}`))?.file, one, "its path");
    assert.equal((await fileNamed(`http://127.0.0.1:8080/#~fp-${kept.fileId}/${kept.fileId}`))?.file, one, "in a whole address");
    assert.equal((await fileNamed(`~fp-${kept.fileId}/${kept.fileId}`))?.docId, kept.fileId, "its record's");
    assert.match((await fileNamed(`~fp-${kept.fileId}/${"q".repeat(26)}`))?.refused ?? "", /本机没有添加编号是 fp-/, "two ids that differ: a folder's address, no such folder");
    const gonePath = path.join(loose, "走了.md");
    await write(gonePath, "# 走了\n");
    const gone = await registered(gonePath);
    await fs.rm(gonePath);
    assert.match((await fileNamed(`~fp-${gone.fileId}/${gone.fileId}`))?.refused ?? "", /没有这个文件/, "its file gone");
    const binned = path.join(loose, "回收.md");
    await write(binned, "# 回收\n");
    const trashed = await registered(binned);
    await registry.mark(trashed.fileId, "missing", { trashed: "entry-1" });
    assert.match((await fileNamed(`~fp-${trashed.fileId}/${trashed.fileId}`))?.refused ?? "", /已经不在了/, "in the trash");
    await fs.rm(binned);
  }

  // ---------- offline: read and check of each format, no folder registered yet ----------
  let result = await gallery(["read", path.join(folder, "数据.csv")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^数据\.csv（CSV 表格，2 行 × 2 列）\n/, result.stdout);
  assert.match(result.stdout, /\n1 │ 名字,数量\n2 │ 苹果,3\n3 │ 梨,4,5\n/);
  result = await gallery(["read", path.join(folder, "日志.jsonl"), "--format", "json"]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual([JSON.parse(result.stdout).document.format, JSON.parse(result.stdout).document.records], ["jsonl", 2]);
  result = await gallery(["read", path.join(folder, "页面.html")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^页面\.html（普通网页，标题「普通页」）\n[\s\S]*只读/, "a plain page: its lines, said read only");
  assert.equal((await gallery(["read", path.join(folder, "页面.html"), "--outline"])).code, 2, "no blocks: --outline refused (a usage error)");
  assert.equal((await gallery(["read", path.join(folder, "数据.csv"), "--format", "markdown"])).code, 2);
  result = await gallery(["read", gdoc]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes("正文的字。"), "a Gallery document: its blocks");
  result = await gallery(["read", path.join(loose, "单独.md")]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes("1 │ # 单独"));
  result = await gallery(["check", path.join(folder, "数据.csv"), path.join(folder, "日志.jsonl")]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /fix \S*数据\.csv:3: 这一行 3 格，表头 2 格/, "a CSV row of another width: a fix by its line");
  await write(path.join(folder, "坏.jsonl"), '{"a":1}\nnot json\n');
  result = await gallery(["check", path.join(folder, "坏.jsonl")]);
  assert.equal(result.code, 1, "a JSONL line that is no JSON fails");
  assert.match(result.stderr, /坏\.jsonl:2: 这一行读不成 JSON/);
  result = await gallery(["check", path.join(folder, "笔记.md"), path.join(folder, "数据.csv"), gdoc, "--no-look"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.ok(/Checked 1 Markdown file/.test(result.stdout) && /Checked 1 data file/.test(result.stdout) && /Checked 1 document/.test(result.stdout), "files of several formats: each format's check in turn", result.stdout);
  // A plain page has no check (MF-16c; it failed as no Gallery document before): a skip line, exit 0; a lone report.html with no
  // gallery:format and no report.json beside it is one too (never "migrate it first": G10's sample named its page so).
  await write(path.join(folder, "docs", "report.html"), "<!doctype html><html><head><title>周报网页</title></head><body><h1>周报</h1><p>本周的字</p></body></html>");
  result = await gallery(["check", path.join(folder, "页面.html"), path.join(folder, "docs", "report.html")]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /^skip .*页面\.html: 普通网页：Gallery 照原样显示它，不检查它的写法/m, result.stdout);
  assert.match(result.stdout, /^skip .*report\.html: 普通网页：/m, result.stdout);
  assert.ok(!/FAIL|迁移|migrate/.test(result.stdout + result.stderr), result.stdout + result.stderr);
  result = await gallery(["read", path.join(folder, "docs", "report.html")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^report\.html（普通网页，标题「周报网页」）/, result.stdout);
  assert.ok(!existsSync(home), "no workspace made for any of them");
  result = await gallery(["migrate", path.join(folder, "docs", "report.html")]);
  assert.ok(!/迁移了|将迁移 1/.test(result.stdout), `a lone report.html: nothing to migrate: ${result.stdout}`);
  assert.match(result.stdout + result.stderr, /不是旧版 Gallery 文档（旧版文档是一个文件夹，里面有 doc\.html 和 doc\.json/, result.stdout + result.stderr);

  // ---------- the folder registered: one file taken in, never the folder read ----------
  result = await gallery(["folder", "add", folder]);
  assert.equal(result.code, 0, result.stderr);
  const added = path.join(folder, "新写的.md");
  await write(added, "# 新写的\n");
  const before = Object.values(await shardOf()).length;
  result = await gallery(["read", added]);
  assert.equal(result.code, 0, result.stderr);
  const after = await shardOf();
  assert.ok(Object.values(after).some((record) => record.relativePath === "新写的.md"), "an Agent's file just written: taken in now");
  assert.equal(Object.values(after).length, before + 1, "that file alone: nothing else of the folder taken in");
  result = await gallery(["read", path.join(folder, "数据.csv")]);
  assert.match(result.stdout, /本地文件夹：/, "its folder said");
  result = await gallery(["list", folder]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /数据\.csv（表格）/, "gallery list <folder>: that folder, each file with its kind");
  assert.match(result.stdout, /页面\.html（网页）/);
  // A folder there that no sidebar column is, as a word of gallery list (MF-16c: "docs" finds the files under docs/; it was refused
  // as no added folder); its own path as the first word, an added folder's, still lists that folder alone.
  result = await gallery(["list", "docs"], { cwd: folder });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /docs\/report\.html（网页）/, `a subfolder's name is a word: ${result.stdout}`);
  assert.ok(!/不是添加过的本地文件夹/.test(result.stdout + result.stderr), result.stdout + result.stderr);
  await fs.mkdir(path.join(folder, "docs-none"), { recursive: true });
  result = await gallery(["list", "docs-none"], { cwd: folder });
  assert.match(result.stdout, /没有路径含有 "docs-none" 的文件[\s\S]*gallery folder add docs-none/, `a folder that is none of the sidebar's, finding nothing: said how to add it: ${result.stdout}`);
  // A pair of names at the root of a folder of the sidebar is two plain files there, as its scan lists them (a pair below a root is
  // an old document: asked to be migrated first, by every command, gallery new too); a picture or a folder is said as what it is.
  await write(path.join(folder, "report.html"), "<!doctype html><html><head><title>根上的报告</title></head><body><p>根上的字</p></body></html>");
  await write(path.join(folder, "report.json"), '{"quarter":"Q3"}');
  result = await gallery(["read", path.join(folder, "report.html")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^report\.html（普通网页，标题「根上的报告」）/, `a pair at a folder's root: a plain page: ${result.stdout}`);
  result = await gallery(["check", path.join(folder, "report.html")]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /^skip .*report\.html: 普通网页：/m, result.stdout);
  await write(path.join(folder, "上季", "doc.html"), '<!doctype html><html><head><title>旧的</title></head><body><main class="doc-page"><p>旧文档</p></main></body></html>');
  await write(path.join(folder, "上季", "doc.json"), '{"title":"旧的","type":"report"}');
  for (const args of [["read"], ["check"], ["open", "--no-browser"]]) {
    result = await gallery([...args.slice(0, 1), path.join(folder, "上季", "doc.html"), ...args.slice(1)]);
    assert.equal(result.code, 1, `${args[0]}: a pair below the root is an old document`);
    assert.match(result.stderr, /是旧版工作区的文档[\s\S]*先迁移/, result.stderr);
  }
  result = await gallery(["new", path.join(folder, "上季", "doc.html"), "新的"]);
  assert.equal(result.code, 1, "gallery new never overwrites it");
  assert.ok(/先迁移/.test(result.stderr) && !/gallery open/.test(result.stderr), `an old document's source: migrate it, not "open it": ${result.stderr}`);
  // A plain page below the root with the data file of its name beside it (MF-16d: a dashboard's report.html and report.json, told
  // by names alone an old document, which gallery migrate then could not take: a dead end): the plain page it is, by the one rule
  // the sidebar and the migration go by too.
  await write(path.join(folder, "看板", "report.html"), '<!doctype html><html><head><title>看板</title></head><body><div id="app"></div><script>fetch("report.json")</script></body></html>');
  await write(path.join(folder, "看板", "report.json"), '{"rows":[1,2,3]}');
  result = await gallery(["read", path.join(folder, "看板", "report.html")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^report\.html（普通网页，标题「看板」）/, `a plain page with its data beside it: a plain page: ${result.stdout}`);
  result = await gallery(["check", path.join(folder, "看板", "report.html")]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /^skip .*report\.html: 普通网页：/m, result.stdout);
  assert.ok(!/迁移|migrate/.test(result.stdout + result.stderr), result.stdout + result.stderr);
  result = await gallery(["read", path.join(folder, "看板", "report.json")]);
  assert.equal(result.code, 0, `its data a data file: ${result.stderr}`);
  assert.ok(result.stdout.includes('"rows"'), result.stdout);
  for (const asked of [path.join(folder, "看板"), path.join(folder, "看板", "report.html")]) {
    result = await gallery(["migrate", asked]);
    assert.ok(!/将迁移 1|迁移了/.test(result.stdout), `nothing to migrate: ${result.stdout}`);
    assert.match(result.stdout + result.stderr, /不是旧版 Gallery 文档|里面没有旧版 Gallery 文档/, result.stdout + result.stderr);
  }
  await write(path.join(folder, "封面.png"), "not really a picture");
  for (const word of ["封面.png", "docs"]) {
    result = await gallery(["read", path.join(folder, word)]);
    assert.equal(result.code, 1, word);
    assert.ok(!/不再用 slug/.test(result.stderr), `${word} is a path that is there: not said as a slug: ${result.stderr}`);
  }
  assert.match((await gallery(["read", path.join(folder, "封面.png")])).stderr, /不是 Gallery 显示的文件[\s\S]*gallery import/, "a picture: not a file Gallery shows");
  assert.match((await gallery(["read", path.join(folder, "docs")])).stderr, /是文件夹：[\s\S]*gallery folder add/, "a folder: said so");

  // ---------- history and revert, offline (the light mount's runtime of that one file) ----------
  result = await gallery(["history", path.join(folder, "数据.csv")]);
  assert.equal(result.code, 0, result.stderr);
  // gallery read and check named it above: what it held then kept, its one version (G10's mid 1: docs/folders.md "Versions").
  assert.match(result.stdout, /数据\.csv 的历史版本，最新的在前，共 1 个：\n.*最早的样子（现在的样子）\n/, `a data file: its versions (the one its commands kept)\n${result.stdout}`);
  result = await gallery(["history", path.join(folder, "数据.csv"), "--changes", "abcd1234"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /整份文字，不按块比较/, "a data file's versions are its text's: no --changes");
  result = await gallery(["revert", path.join(folder, "页面.html")]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /普通网页，Gallery 不审阅它的外部修改/, "a plain page: no review to take back");
  // The lone report.html (a plain page, MF-16c): its history and its notes by its path, never "migrate it first".
  result = await gallery(["history", path.join(folder, "docs", "report.html")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /report\.html 还没有存下的版本/, result.stdout); // read and checked above while in no folder: no file id, nothing kept
  result = await gallery(["notes", path.join(folder, "docs", "report.html")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /没有批注/, result.stdout);
  result = await gallery(["revert", gdoc]);
  assert.equal(result.code, 1, "a Gallery document no page opened: nothing under review");
  assert.match(result.stderr, /没有待审阅的外部修改/, result.stderr);
  result = await gallery(["history", path.join(loose, "单独.md")]);
  assert.equal(result.code, 0, result.stderr);
  const looseShard = JSON.parse(await fs.readFile(path.join(data, "loose", "files.json"), "utf8").catch(() => "{}")).files ?? {};
  assert.ok(Object.values(looseShard).some((record) => record.relativePath.endsWith(`${path.sep}单独.md`) && record.format === "markdown"), "gallery history of a file in no folder: opened by itself (the loose shard)");

  // ---------- the writes, offline: set, notes, export, new (by what each format can) ----------
  result = await gallery(["set", gdoc, "--title", "新标题", "--description", "一段描述", "--font", "serif", "--icon", "🍎"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  let text = await fs.readFile(gdoc, "utf8");
  assert.ok(/<h1 class="doc-title">新标题<\/h1>/.test(text) && text.includes('<meta name="description" content="一段描述">') && text.includes('<meta name="gallery:look" content="font=serif">') && text.includes("🍎"), "a Gallery document: its title, icon, description and author's look in the file");
  assert.ok(text.includes("正文的字。"), "nothing else of it changed");
  // A title of "&" and "<": said as written, never as its markup (the 3d review's low: the runtime read its h1's entities as words).
  result = await gallery(["set", gdoc, "--title", "甲 & <乙>"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /title: "甲 & <乙>"/, result.stdout);
  assert.match(await fs.readFile(gdoc, "utf8"), /<h1 class="doc-title">甲 &amp; &lt;乙>?(&gt;)?<\/h1>/, "escaped in the file");
  assert.equal((await gallery(["set", gdoc, "--title", "新标题"])).code, 0);
  result = await gallery(["set", path.join(folder, "笔记.md"), "--title", "x"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Markdown 的标题是它开头的 # 标题/, "a Markdown file's title is its first heading: refused, said");
  result = await gallery(["set", path.join(folder, "笔记.md"), "--icon", "📝"]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(await fs.readFile(path.join(folder, "笔记.md"), "utf8"), "# 笔记\n\n第一段。\n\n## 第二节\n\n- 一\n- 二\n", "its icon is Gallery's own record: the file as it was");
  assert.equal((await gallery(["set", path.join(folder, "数据.csv"), "--description", "x"])).code, 1, "a data file has no description");
  result = await gallery(["notes", gdoc]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /没有批注/);
  // A Markdown file keeps 批注 since md-notes-cli (its lines, tests/unit/md-notes-cli.mjs): none yet, said; by its path in no folder it is opened by itself.
  result = await gallery(["notes", path.join(folder, "笔记.md")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /没有批注/);
  result = await gallery(["notes", path.join(folder, "数据.csv")]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /批注只有 Gallery 文档、普通网页和 Markdown 有/);
  result = await gallery(["notes", path.join(loose, "单独.md")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /没有批注/);
  const outFile = path.join(root, "out", "交给读者.html");
  result = await gallery(["export", gdoc, "--out", outFile]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(existsSync(outFile) && (await fs.stat(outFile)).isFile(), "--out ending in .html: that file, never a folder of that name");
  // --out never overwrites a Gallery document, the source itself above all (the 3d review's H1); another file already
  // there only with --force.
  const source = await fs.readFile(gdoc);
  result = await gallery(["export", gdoc, "--out", gdoc]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /这篇文档自己/);
  assert.ok((await fs.readFile(gdoc)).equals(source), "--out the source itself: refused, its bytes as they were");
  const earlier = await fs.readFile(outFile);
  result = await gallery(["export", gdoc, "--out", outFile]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /已经存在：要覆盖就加 --force/);
  assert.ok((await fs.readFile(outFile)).equals(earlier), "an earlier export there: kept without --force");
  result = await gallery(["export", gdoc, "--out", outFile, "--force"]);
  assert.equal(result.code, 0, result.stderr);
  result = await gallery(["export", path.join(folder, "笔记.md")]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /本身就是交给读者的文件/, "a Markdown file: no export");
  result = await gallery(["qa", gdoc]);
  // 5a-C2: gallery qa of a file is retired to gallery check (one line, exit 1).
  assert.equal(result.code, 1, "gallery qa of a path: retired to gallery check");
  assert.match(result.stderr, /gallery qa 不收文件.*gallery check .*分析\.html/);
  result = await gallery(["new", path.join(folder, "新表.csv")]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /只新建 Gallery 文档（\.html）和 Markdown（\.md）/);

  // ---------- a data folder this user may not write (an Agent's sandbox), no server (the 3d review's low) ----------
  // set of a registered file and of one never registered, notes: one line each, the file as it was, never a stack (the
  // runtime's write of the file came before its version was kept: the file changed, then EPERM thrown).
  {
    const { spawnSync } = await import("node:child_process");
    const seal = () => (process.platform === "win32" ? spawnSync("icacls", [data, "/deny", `${process.env.USERNAME}:(OI)(CI)(WD,AD,WEA,WA,DE,DC)`, "/Q"]).status === 0 : (spawnSync("chmod", ["-R", "a-w", data]).status === 0));
    const unseal = () => (process.platform === "win32" ? spawnSync("icacls", [data, "/reset", "/T", "/Q"]) : spawnSync("chmod", ["-R", "u+w", data]));
    const never = path.join(folder, "沙盒里写的.html");
    await write(never, (await galleryStarter({ title: "沙盒", lang: "zh-CN", language: "zh" })).replace(/<\/main>/, "  <p>字。</p>\n</main>"));
    const sealed = seal() && !(await fs.writeFile(path.join(data, "probe"), "").then(() => true, () => false));
    try {
      if (process.platform === "win32") assert.ok(sealed, "the stand-in of a sandbox made");
      if (sealed) {
        for (const [args, file] of [[["set", gdoc, "--title", "沙盒里的标题"], gdoc], [["set", gdoc, "--icon", "🙂"], gdoc], [["notes", gdoc], gdoc], [["set", never, "--title", "x"], never]]) {
          const bytes = await fs.readFile(file);
          result = await gallery(args);
          assert.equal(result.code, 1, `${args.join(" ")}: ${result.stdout}${result.stderr}`);
          assert.match(result.stderr, /数据文件夹写不进（(EPERM|EACCES|EROFS)/, result.stderr);
          assert.ok(!/\n\s+at /.test(result.stderr), `no stack: ${result.stderr}`);
          assert.ok((await fs.readFile(file)).equals(bytes), `${args.join(" ")}: the file as it was`);
        }
      }
    } finally {
      unseal();
    }
    await fs.rm(never, { force: true });
  }

  // ---------- the look of a Gallery document's cards (gallery check <file.html>) ----------
  await write(gdoc, (await fs.readFile(gdoc, "utf8")).replace("<p>正文的字。</p>", '<p>正文的字。</p>\n  <figure class="doc-figure"><div class="doc-callout"><p>卡片</p></div></figure>'));
  result = await gallery(["check", gdoc]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  if (/UNVERIFIED/.test(result.stdout)) console.log("  (no browser here: the look said UNVERIFIED)");
  else {
    assert.match(result.stdout, /look .*分析\.html: 1 block added or changed since the last look/, result.stdout);
    const pictures = [...result.stdout.matchAll(/(\S+\.png)/g)].map(([, file]) => file);
    assert.ok(pictures.length === 2 && pictures.every((file) => existsSync(file) && file.startsWith(path.join(data, "documents"))), "its pictures in its own state folder (documents/<file id>/qa/look/)");
    result = await gallery(["check", gdoc]);
    assert.ok(!/look /.test(result.stdout), "looked at once: not pictured again");
  }

  // ---------- gallery status of a file, against a real server ----------
  const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
  let port = null;
  for (let candidate = high; candidate >= low && port === null; candidate--) if (await portIsFree(candidate)) port = candidate;
  env.GALLERY_PORT = String(port);
  result = await gallery(["open", gdoc]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const live = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8"));
  started.add(live.pid);
  const base = `http://127.0.0.1:${live.port}`;
  const named = await fileNamed(gdoc);
  void named; // (this process's registry: read with the server's data folder below)
  const entry = /#(~fp-[a-z2-7]{26})\//.exec(result.stdout)?.[1];
  const docId = /\/generated\/([a-z2-7]{26})\.html\?agent/.exec(result.stdout)?.[1];
  assert.ok(entry && docId, result.stdout);
  const page = await (await fetch(`${base}/${entry}/generated/${docId}.html`)).text();
  const block = /<p[^>]*data-block-id="([a-z0-9-]+)"[^>]*>正文的字。/.exec(page)?.[1] ?? /data-block-id="([a-z0-9-]+)"/.exec(page)?.[1];
  const report = (fields) => fetch(`${base}/__gallery/workspace/presence`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, "X-Gallery-Token": live.token }, body: JSON.stringify({ tab: "tabhtml01", entry: `${entry}/${docId}`, kind: "document", title: "分析", visible: true, focused: true, touched: true, flags: { editing: true }, notes: 0, caret: null, selection: null, ...fields }) });
  assert.equal((await report({ caret: { block, text: "正文的字。" } })).status, 200);
  result = await gallery(["status", gdoc]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes("分析.html"), result.stdout);
  result = await gallery(["status", path.join(folder, "笔记.md")]);
  assert.match(result.stdout, /浏览器里没有打开 /, "another file: not open");

  // ---------- revert and history through the running server (its folder's runtime: the page's review) ----------
  const opened = await fs.readFile(gdoc, "utf8");
  await fs.writeFile(gdoc, opened.replace("正文的字。", "Agent 改过的字。"));
  let reverted = null;
  for (const until = Date.now() + 20_000; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 500))) {
    reverted = await gallery(["revert", gdoc]);
    if (reverted.code === 0) break;
  }
  assert.equal(reverted.code, 0, reverted.stdout + reverted.stderr);
  assert.match(reverted.stdout, /撤回了 .*分析\.html 的外部修改/, reverted.stdout);
  assert.ok((await fs.readFile(gdoc, "utf8")).includes("正文的字。") && !(await fs.readFile(gdoc, "utf8")).includes("Agent 改过的字。"), "the file as the review's baseline");
  result = await gallery(["history", gdoc, "--json"]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(JSON.parse(result.stdout).versions.length >= 1, "its versions, the one before the revert kept");

  // ---------- the writes through the running server ----------
  result = await gallery(["set", gdoc, "--description", "服务开着时改的"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.ok((await fs.readFile(gdoc, "utf8")).includes('<meta name="description" content="服务开着时改的">'), "set through the server's route");
  result = await gallery(["new", path.join(folder, "新的.md"), "新的笔记"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.equal(await fs.readFile(path.join(folder, "新的.md"), "utf8"), "# 新的笔记\n", "gallery new <file.md>: the server makes it (# title)");
  assert.match(result.stdout, /新建了 Markdown 文件/);
  result = await gallery(["new", path.join(loose, "另一个.md")]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /单独打开这一个文件（侧栏的「临时文件」）/, "a Markdown file in no folder: opened by itself (the sidebar's 临时文件)");
  result = await gallery(["open", path.join(folder, "数据.csv")]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /CSV 表格/, "gallery open of a CSV");
  // gallery open of every file Gallery shows by its path (MF-16c), each written just now (no scan waited for): a .txt and a .json
  // of the folder, a plain page named report.html, a .yaml in no folder (opened by itself).
  await write(path.join(folder, "刚写的.txt"), "第一行\n");
  await write(path.join(folder, "conf", "刚写的.json"), '{ "a": 1 }\n');
  await write(path.join(loose, "单独.yaml"), "a: 1\n");
  for (const [file, said] of [[path.join(folder, "刚写的.txt"), /文本文件/], [path.join(folder, "conf", "刚写的.json"), /JSON/], [path.join(folder, "docs", "report.html"), /普通网页/], [path.join(loose, "单独.yaml"), /YAML/]]) {
    result = await gallery(["open", file]);
    assert.equal(result.code, 0, `open ${file}: ${result.stderr}${result.stdout}`);
    assert.match(result.stdout, said, result.stdout);
    assert.match(result.stdout, /http:\/\/127\.0\.0\.1:\d+\//, `open ${file}: its address`);
    assert.ok(!/迁移|migrate|地址才|只收/.test(result.stdout + result.stderr), result.stdout + result.stderr);
  }
  result = await gallery(["notes", gdoc]);
  assert.equal(result.code, 0, result.stderr);
  // An Agent's Gallery document written into the folder with its file tools while the server runs (the 3d review's mid 3): the
  // server's watcher registers it by its name first (a plain page); a command naming it has the server say its format for
  // sure (its locate), so set writes it, never refused as a plain page's.
  const written = path.join(folder, "Agent 写的.html");
  await write(written, (await galleryStarter({ title: "Agent 写的", lang: "zh-CN", language: "zh" })).replace(/<\/main>/, "  <p>字。</p>\n</main>"));
  let watched = null;
  for (const until = Date.now() + 15_000; !watched && Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 200))) watched = Object.values(await shardOf()).find((record) => record.relativePath === "Agent 写的.html") ?? null;
  assert.ok(watched, "the server's watcher took the file in");
  result = await gallery(["set", written, "--title", "改过的标题"]);
  assert.equal(result.code, 0, `${watched.format}: ${result.stderr}${result.stdout}`);
  assert.match(await fs.readFile(written, "utf8"), /<h1 class="doc-title">改过的标题<\/h1>/, "set through the server's route, the file a Gallery document");
  console.log("Checked the commands on paths (3d): read and check of a Gallery document, Markdown, CSV, JSONL and a plain page (each by its format: no blocks, no outline; a CSV row of another width a fix, a JSONL line of no JSON a failure; files of several formats in one check), a file in no folder (and named by its address ~fp-<file id>/<file id>: its path; refused in the trash or gone), a file of a folder just written taken in alone, gallery list <folder> with each file's kind, the look of a Gallery document's cards kept in its state folder, gallery status <file> against a real server.");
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

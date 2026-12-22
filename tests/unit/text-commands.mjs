import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { keepVersionIn } from "../../src/editor/history.mjs";
import { brokenSaid, lineColumn as pageLineColumn } from "../../src/editor/page/text-view/json-said.mjs";
import { JSON_PROBLEM_WORDS, jsonSyntax, lineColumn } from "../../src/formats/json/problems.mjs";
import { parseJson } from "../../src/shared/json-tree.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { fileNamed, isTextName, namesFile } from "../../src/cli/markdown-docs.mjs";
import { slugRefusal } from "../../src/cli/arguments.mjs";

// MF-16a (D17; docs/folders.md "The commands", "Plain text"): gallery read, check
// and history take a plain text file (.txt, .log, .json, .yaml, .yml) by its path, as any other file's: in a folder of the sidebar,
// in none, and by its folder's address as before; since MF-16c every other command takes its path too, saying what such a file has
// none of in its own words (revert, notes, export, set's title), and gallery new x.json never makes a Gallery document; gallery check
// says where a JSON stops reading (its line, its column, the page's words);
// a file past 20 MB has its size asked alone, never read (one of 2.2 MB checked: the size tiers of 2026-12-12); gallery history lists a text file's versions, shows one and restores one.

const run = promisify(execFile);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "text-commands-"));
const data = path.join(root, "data");
const home = path.join(root, "home");
const folder = path.join(root, "project");
const loose = path.join(root, "loose");
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const env = { GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: home, GALLERY_ASSETS_DIR: path.join(root, "assets"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", GALLERY_SYSTEM_TRASH: path.join(root, "trash") };
const gallery = async (args, { cwd = folder } = {}) => {
  const all = { ...process.env, ...env };
  delete all.GALLERY_WORKSPACE;
  try {
    const { stdout, stderr } = await run(process.execPath, ["--max-old-space-size=2048", bin, ...args], { cwd, env: all, timeout: 120_000 });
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
const slash = (file) => file.split(path.sep).join("/");

try {
  // ---------- the pure parts ----------
  // A plain text file's name: a file to every command since MF-16c (read, check and history since MF-16a), never to new.
  for (const name of ["a.txt", "b.LOG", "c.json", "conf/d.yaml", '"e f.yml"']) {
    assert.ok(isTextName(name) && namesFile(name), `${name}: a plain text file's name, a file to the commands`);
    assert.ok(!namesFile(name, { creating: true }), `${name}: never a file gallery new makes`);
  }
  assert.ok(!isTextName("a.jsonl") && !isTextName("a.md") && !isTextName("txt") && !namesFile("report-2"), "a JSONL, a Markdown file, a word: none");
  assert.ok(!/文本、JSON 或 YAML 文件/.test(slugRefusal("conf/app.json")) && !slugRefusal("conf/app.json").includes("这条命令不收"), "no command refuses a text file's path any more");
  // Where a JSON stops reading: the place counted as its page counts it (CRLF, CR, LF), in its page's words (json-said.mjs
  // brokenSaid: each of its t()s the same Chinese as JSON_PROBLEM_WORDS), what to do for the common mistakes.
  for (const [text, at] of [["a\r\nb\rc\nd", 7], ["", 0], ["一\n二", 3], ["x", 5]]) assert.deepEqual(lineColumn(text, at), pageLineColumn(text, at), `${JSON.stringify(text)} ${at}`);
  for (const [text, reason] of [['{"a": 1', "end"], ["{}}", "trailing"], ['{"a": x}', "unexpected"], ['"a\u0001"', "control"], ['"\\q"', "escape"], ["01", "number"]]) {
    const error = parseJson(text).error;
    assert.equal(error?.reason, reason, text);
    const page = brokenSaid(text, error).words;
    const words = JSON_PROBLEM_WORDS[reason].replace("{0}", error.char);
    assert.ok(page.includes(words), `${reason}: the page says ${page}, the command ${words}`);
    assert.ok(jsonSyntax(text).words.startsWith(words), `${reason}: ${jsonSyntax(text).words}`);
  }
  assert.deepEqual(jsonSyntax('{\r\n  "a": [1, 2,],\r\n}'), { line: 2, column: 14, words: "这里不该是「]」：最后一项后面不能有逗号" }, "a comma after the last item, CRLF lines");
  assert.deepEqual(jsonSyntax("{\n  // 说明\n}"), { line: 2, column: 3, words: "这里不该是「/」：JSON 里不能写注释" });
  assert.deepEqual(jsonSyntax("{'a': 1}"), { line: 1, column: 2, words: "这里不该是「'」：字符串和键要用双引号" });
  assert.deepEqual(jsonSyntax("{a: 1}"), { line: 1, column: 2, words: "这里不该是「a」：字符串和键要加双引号（true、false、null 小写）" });
  assert.equal(jsonSyntax('{ "a": [1, 2], "b": { "c": null } }\n'), null, "a JSON that reads: no problem");
  assert.deepEqual([jsonSyntax(" \n").empty, jsonSyntax(" \n").line], [true, 1], "white space alone: no JSON yet");
  assert.equal(jsonSyntax(`${"[".repeat(500)}${"]".repeat(500)}`).deep, true, "nested past the tree's depth, reading all the same: no error");
  assert.deepEqual(jsonSyntax(`${"[".repeat(500)}${"]".repeat(499)}}`).line, 1, "nested past it and broken: an error, where the engine's parser says");

  // ---------- the files ----------
  await write(path.join(folder, "笔记.txt"), "第一行\r\n第二行\r\n");
  await write(path.join(folder, "conf", "app.json"), '{ "a": 1 }\n');
  await write(path.join(folder, "conf", "bad.json"), '{\n  "name": "demo",\n  "list": [1, 2,],\n}\n');
  await write(path.join(folder, "conf", "ci.yaml"), "on: push\n");
  await write(path.join(loose, "单独.json"), '{"x": 1,}\n');
  await write(path.join(loose, "单独.yml"), "a: 1\n");

  // ---------- in no folder of the sidebar: read and check by the path, nothing registered, no 我的文档 made ----------
  let result = await gallery(["read", path.join(loose, "单独.json"), "--json"]);
  assert.equal(result.code, 0, result.stderr);
  // A9: its lines counted and the version of its bytes (the first 16 of their hash) beside its text.
  assert.deepEqual(JSON.parse(result.stdout), { title: "单独.json", format: "json", text: '{"x": 1,}', lines: 1, version: (await import("node:crypto")).createHash("sha256").update(await fs.readFile(path.join(loose, "单独.json"))).digest("hex").slice(0, 16) });
  result = await gallery(["check", path.join(loose, "单独.json"), path.join(loose, "单独.yml")]);
  assert.equal(result.code, 1, result.stdout);
  const looseName = slash(path.join(loose, "单独.json"));
  assert.match(result.stderr, new RegExp(`^FAIL ${looseName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: a syntax error \\(a JSON is read up to its first error`, "m"), result.stderr);
  assert.ok(result.stderr.includes(`  - ${looseName}:1:9: 这里不该是「}」：最后一项后面不能有逗号`), result.stderr);
  assert.match(result.stdout, /^OK {3}.*单独\.yml$/m);
  assert.match(result.stderr, /^下一步：fix each error at its line and column \(the JSON's syntax: double quotes, no comma after the last item, no comments\), then run gallery check again$/m);
  assert.ok(!existsSync(home), "read and check of a path: no 我的文档 made");
  assert.ok(!existsSync(path.join(data, "loose", "files.json")), "read and check open no file by itself");

  // ---------- in a folder of the sidebar: read, check and history by the path, as by the address ----------
  result = await gallery(["folder", "add", folder]);
  assert.equal(result.code, 0, result.stderr);
  const listed = JSON.parse((await gallery(["list", "--folder", folder, "--json"])).stdout).folders[0];
  const addressOf = (name) => `~${listed.id}/${listed.documents.find((each) => each.path === name).doc}`;
  for (const named of ["笔记.txt", path.join(folder, "笔记.txt"), addressOf("笔记.txt")]) {
    result = await gallery(["read", named]);
    assert.deepEqual([result.code, result.stdout, result.stderr], [0, "第一行\r\n第二行\n", ""], `read ${named}: its text as it is`);
  }
  // Its hints name it by its path, and run as said they read it.
  result = await gallery(["read", addressOf("conf/app.json"), "--outline"]);
  assert.equal(result.code, 1);
  const said = /用 gallery read (\S+?)（/.exec(result.stderr)?.[1];
  assert.equal(said, "conf/app.json", result.stderr);
  assert.equal((await gallery(["read", said])).stdout, '{ "a": 1 }\n', "the command said, run");
  // gallery list: every file by its path (MF-16c: no address for a text file, no hint of commands that take it by that alone).
  const lines = (await gallery(["list", "--folder", folder])).stdout;
  assert.match(lines, /\n提示：本地文件夹的文档按路径交给命令（gallery read <路径>）。/, lines);
  assert.ok(!lines.includes("命令不收它们的路径") && !lines.includes("只收那一行的「地址」") && !/笔记\.txt.*地址：/.test(lines), lines);
  // gallery check by the path, by the address: a bad JSON's line and column (exit 1), a good one OK, a .txt no syntax (skip).
  result = await gallery(["check", "conf/bad.json", addressOf("conf/app.json"), path.join(folder, "conf", "ci.yaml"), "笔记.txt"]);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stderr, /^ {2}- conf\/bad\.json:3:17: 这里不该是「]」：最后一项后面不能有逗号$/m);
  assert.match(result.stdout, /^OK {3}conf\/app\.json$/m);
  assert.match(result.stdout, /^OK {3}conf\/ci\.yaml$/m);
  assert.match(result.stdout, /^skip 笔记\.txt: 文本文件没有语法可查（Gallery 照原文显示）$/m);
  assert.match(result.stdout, /^Checked 4 plain text files: 2 passed, 1 failed, 1 with no syntax to check \(the skip line says why\)\.$/m);
  assert.equal((await gallery(["check", "conf/bad.json", "--allow-failures"])).code, 0, "allowed: exit 0");
  result = await gallery(["check", "conf/app.json", "笔记.txt"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^下一步：nothing failed; hand over, briefly/m, "a .txt is no file left unchecked");
  // A JSON not UTF-8: said, not checked, never a pass (exit 0, 下一步 says to check it).
  await fs.writeFile(path.join(folder, "conf", "latin.json"), Buffer.from([0x7b, 0x22, 0xe9, 0x22, 0x3a, 0x31, 0x7d]));
  result = await gallery(["check", "conf/latin.json"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^skip conf\/latin\.json: 不是 UTF-8（Gallery 不显示、不改它）：Gallery 没有检查它的语法；语法要紧就用你自己的工具查$/m);
  assert.match(result.stdout, /^下一步：nothing failed, but Gallery did not check the syntax of conf\/latin\.json/m);

  // ---------- past 20 MB: the size alone asked, never a byte read (the streamed tier); 2.2 MB checked (the size tiers of 2026-12-12) ----------
  {
    await fs.writeFile(path.join(folder, "conf", "big.json"), `[${"1,".repeat(1_100_000)}1]\n`);
    await fs.writeFile(path.join(folder, "conf", "huge.json"), "");
    await fs.truncate(path.join(folder, "conf", "huge.json"), 25_000_000);
    const { checkTextFiles } = await import("../../src/cli/plain-docs.mjs");
    const realRead = fs.readFile;
    const said = [];
    const [log, error] = [console.log, console.error];
    let reads = 0;
    fs.readFile = (...args) => {
      if (String(args[0]).endsWith("huge.json")) reads++;
      return realRead.apply(fs, args);
    };
    console.log = console.error = (line) => said.push(line);
    try {
      await checkTextFiles(["big.json", "huge.json"].map((name) => ({ format: "json", file: path.join(folder, "conf", name), root: folder, relative: `conf/${name}` })));
    } finally {
      fs.readFile = realRead;
      [console.log, console.error] = [log, error];
    }
    assert.equal(reads, 0, "never read");
    assert.ok(said.includes("OK   conf/big.json") && said.includes("skip conf/huge.json: 文件超过 20 MB：Gallery 没有检查它的语法；语法要紧就用你自己的工具查"), said.join("\n"));
    assert.ok(said.includes("Checked 2 plain text files: 1 passed, 0 failed, 1 not checked (the skip line says why)."), said.join("\n"));
    assert.ok(!process.exitCode, "not checked: exit 0");
    result = await gallery(["read", "conf/huge.json"]);
    assert.deepEqual([result.code, result.stdout], [1, ""]);
    assert.match(result.stderr, /^问题：huge\.json 有 25\.0 MB，超过 20 MB：文件太大，用你自己的文件工具读/);
    await fs.rm(path.join(folder, "conf", "huge.json"));
  }

  // ---------- gallery history by the path: listed, one shown, one restored ----------
  const docId = listed.documents.find((each) => each.path === "conf/app.json").doc;
  result = await gallery(["history", "conf/app.json"]);
  assert.equal(result.code, 0, result.stderr);
  // gallery read and check named it above: what it held then kept, its one version (G10's mid 1: docs/folders.md "Versions").
  assert.match(result.stdout, /^conf\/app\.json 的历史版本，最新的在前，共 1 个：\n.*最早的样子（现在的样子）\n/, result.stdout);
  const versions = path.join(data, "documents", docId, "history");
  await fs.rm(versions, { recursive: true, force: true }); // the versions below kept by hand, at times of their own
  await keepVersionIn(versions, '{ "a": 0 }\n', {}, { extension: ".txt", now: Date.parse("2026-12-11T01:00:00Z") });
  await keepVersionIn(versions, '{ "a": 1 }\n', { by: "reader", kind: "commit" }, { extension: ".txt", now: Date.parse("2026-12-11T02:00:00Z") });
  result = await gallery(["history", "conf/app.json"]);
  assert.equal(result.code, 0, result.stderr);
  const out = result.stdout.trim().split("\n");
  assert.equal(out[0], "conf/app.json 的历史版本，最新的在前，共 2 个：");
  assert.match(out[1], /^ {2}[0-9a-f]{8} {2}2026-12-1\d \d\d:00:00 {2}用户 {4}页面上的修改（现在的样子）$/);
  const first = /^ {2}([0-9a-f]{8}) .* 最早的样子$/.exec(out[2])?.[1];
  assert.ok(first, out[2]);
  assert.equal(out.at(-1), "提示：gallery history conf/app.json --show <版本> 打出那一版的原文（带行号），--restore <版本> 恢复到那一版（恢复前的样子先存成一个版本）。", "its next commands by its path");
  assert.deepEqual(JSON.parse((await gallery(["history", path.join(folder, "conf", "app.json"), "--json"])).stdout).versions.map((each) => [each.by, each.current]), [["user", true], [null, false]], "by the whole path, the same");
  result = await gallery(["history", addressOf("conf/app.json"), "--show", first]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`^conf/app\\.json 的版本 ${first}（2026-12-1\\d \\d\\d:00:00，未知，最早的样子），1 行：\\n\\n1 │ \\{ "a": 0 \\}\\n$`), result.stdout);
  result = await gallery(["history", "conf/app.json", "--changes", first]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^问题：conf\/app\.json 是 JSON 文件，它的版本是整份文字，不按块比较：gallery history conf\/app\.json --show <版本> 打出那一版的原文。/);
  result = await gallery(["history", "conf/app.json", "--restore", first]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`^恢复了 conf/app\\.json 到版本 ${first}（`));
  assert.match(result.stdout, /提示：恢复前的样子存成了版本 [0-9a-f]{8}；要撤回这次恢复：gallery history conf\/app\.json --restore [0-9a-f]{8}/);
  assert.equal(await fs.readFile(path.join(folder, "conf", "app.json"), "utf8"), '{ "a": 0 }\n', "the version written as the file");
  // A file in no folder: opened by itself first (the loose shard), as a .md's.
  result = await gallery(["history", path.join(loose, "单独.yml")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^单独\.yml 还没有存下的版本/);
  const looseShard = JSON.parse(await fs.readFile(path.join(data, "loose", "files.json"), "utf8")).files;
  assert.ok(Object.values(looseShard).some((record) => record.relativePath.endsWith(`${path.sep}单独.yml`) && record.format === "yaml"), "gallery history of a file in no folder: opened by itself");
  // gallery revert names its way back by the path too (a text file keeps no review).
  result = await gallery(["revert", addressOf("笔记.txt")]);
  assert.equal(result.code, 1);
  // Checked above, its one version what it holds (G10's mid 1): nothing to take back, its way back from now on by its path.
  assert.ok(result.stderr.includes("以后的修改用 gallery history 笔记.txt --restore <版本> 回得去"), result.stderr);

  // ---------- the other commands by the path too (MF-16c), each saying what this kind of file has none of ----------
  result = await gallery(["revert", "笔记.txt"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^问题：笔记\.txt 是文本文件，Gallery 不审阅它的外部修改，没有可撤回的：/, result.stderr);
  result = await gallery(["notes", "conf/app.json"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^问题：conf\/app\.json 是 JSON 文件：这种文件没有批注（批注只有 Gallery 文档、普通网页和 Markdown 有）。/, result.stderr);
  result = await gallery(["export", "笔记.txt"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /笔记\.txt 是文本文件：这种文件没有导出，它本身就是交给读者的文件/, result.stderr);
  result = await gallery(["set", "conf/ci.yaml", "--title", "别的"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /这种文件没有可以设置的标题和描述/, result.stderr);
  result = await gallery(["set", "conf/ci.yaml", "--icon", "📄"]);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  for (const [args, said] of [[["revert", "笔记.txt"], "revert"], [["notes", "conf/app.json"], "notes"], [["set", "conf/ci.yaml", "--title", "x"], "set"]]) {
    const again = await gallery(args);
    assert.ok(!/~fp-|要给|地址|slug/.test(again.stderr), `${said}: no address asked for: ${again.stderr}`);
  }
  // gallery new x.json: no Gallery document made there, nothing written (its words say to write it with your own tools, then open).
  for (const name of ["new.json", "new.yaml", "new.txt"]) {
    result = await gallery(["new", path.join(folder, "conf", name), "标题"]);
    assert.equal(result.code, 1, `new ${name}: ${result.stdout}`);
    assert.match(result.stderr, /Gallery 只新建 Gallery 文档（\.html）和 Markdown（\.md）：.* 用文件工具写好，再 gallery open .* 交给用户。/, result.stderr);
    assert.ok(!existsSync(path.join(folder, "conf", name)), `new ${name}: nothing made`);
  }
  assert.equal((await fileNamed(path.join(folder, "conf", "app.json")))?.format, "json", "fileNamed of a text file's path: its file (every command's)");
  console.log("Checked the commands of plain text files by their paths (MF-16a): read, check and history of a .txt, .json and .yaml in a folder of the sidebar, in none and by the address, their hints by the path; a JSON's syntax by its line and column in its page's words (a comma after the last item, a comment, single quotes, a bare key, an empty file, nested past the tree), not UTF-8 or past 20 MB never read and no pass (2.2 MB read and checked); history listed, shown and restored by the path, a file in no folder opened by itself; revert, notes, export and set of a path saying what such a file has none of (MF-16c), new of one refused.");
} finally {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { markdownNoteLines } from "../../src/cli/notes.mjs";
import { excerptOf } from "../../src/shared/annotations.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { portIsFree } from "../../src/shared/preview-server.mjs";

// gallery notes and gallery check of a Markdown file (md-notes-cli; docs/folders.md "Notes on a Markdown file", "The commands"): the
// Gallery document's commands with the lines of the .md each note is on, V14 of the plan.
//   the lines it prints (markdownNoteLines): a note's line or lines, "(整块)" where they are of the whole block, "行号可能过期" with
//   its sentence where they may have moved, 原文找不到了 / 有 N 处一样的字 with the lines it was last at, a file shown as its text said
//   once, no line said as none, no block id said, in Chinese and in English;
//   the commands, against a Gallery server started by gallery open and without one: the list and --json (kind, version, lines
//   {start, end, exact}, stale, place), the lines +10 after an Agent writes ten lines before, a note lost (its last lines, stale) and
//   one ambiguous (its count), done / --undo / remove, the same answer with a server and without, gallery check saying the notes it
//   cannot place with the lines they were last at (through the server's settle and by itself), a file shown as its text (not UTF-8,
//   past 2 MB: listed as kept, `why`, version null), the .md as it was (sha256, size, mtime) through all of it, and a data file or a
//   plain text file refused in the new words.

const run = promisify(execFile);
const hash16 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
async function freePort() {
  for (let port = high; port >= low; port--) if (await portIsFree(port)) return port;
  throw new Error(`No free port in ${low}-${high}`);
}

// ---------- the lines it prints ----------
{
  const item = (fields) => ({ id: "mdnote01", where: [], whole: false, quote: "登录超时", text: "改成 30 秒", status: "open", lines: { start: 12, end: 12, exact: true }, stale: false, ...fields });
  const said = (items, extra = {}, language = "zh") => markdownNoteLines("记.md", { title: "周报", items, hidden: { resolved: 0 }, ...extra }, language);
  let lines = said([item({ where: ["进展"] }), item({ id: "mdnote02", whole: true, quote: "第三段整段", lines: { start: 14, end: 16, exact: false } })]);
  assert.equal(lines[0], "记.md（周报）有 2 条未处理的批注：", lines.join("\n"));
  assert.deepEqual(lines.slice(1, 5), ["1. mdnote01", "   源码：第 12 行", "   位置：进展", "   原文：「登录超时」"], lines.join("\n"));
  assert.ok(lines.includes("   源码：第 14–16 行（整块）"), "a block's lines said as the block's");
  assert.ok(!lines.some((line) => /块 |data-block-id/.test(line)), "no block said: a Markdown file has no data-block-id");
  assert.ok(lines.some((line) => line.startsWith("提示：按行号改源文件，只改它给出的行，不要往文件里加批注标记、注释或 id")), "what to do with the lines");
  assert.ok(lines.at(-1).startsWith("提示：改完一条就运行 gallery notes done 记.md"), lines.at(-1));
  // The lines may have moved: said, with what to do.
  lines = said([item({ stale: true })]);
  assert.ok(lines.includes("   源码：第 12 行（行号可能过期）") && lines.some((line) => /^ {3}行号是上次算的，文件后来改过，可能已经不准：先用下面的原文在文件里核对/.test(line)), lines.join("\n"));
  // A note whose words are gone, or in several places alike: where it was last, never where it is.
  lines = said([item({ state: "lost", stale: true }), item({ id: "mdnote02", state: "ambiguous", count: 3, stale: true, lines: { start: 7, end: 9, exact: false } }), item({ id: "mdnote03", state: "lost", lines: null })]);
  assert.ok(lines.some((line) => /^ {3}原文现在找不到了（上次在第 12 行）：这段字已经改过或删掉.*不要凭旧行号改别处。批注还留着，用户会在 Gallery 里重新指定或删掉。$/.test(line)), lines.join("\n"));
  assert.ok(lines.some((line) => /^ {3}文件里有 3 处一样的字，分不清是哪一处（上次在第 7–9 行）。.*不要猜。用户会在 Gallery 里指定。$/.test(line)), lines.join("\n"));
  assert.ok(lines.some((line) => /^ {3}原文现在找不到了：这段字/.test(line)), "a lost note with no lines: no 'last at'");
  assert.ok(!lines.some((line) => line.startsWith("   源码：")), "none of them said as where it is");
  // No lines worked out yet.
  assert.ok(said([item({ lines: null })]).includes("   没有行号：按下面的原文在文件里找。"));
  // A file shown as its text: said once, the lines as they were last, not said out of date one by one.
  lines = said([item({ stale: true })], { why: "encoding" });
  assert.ok(lines.some((line) => line.startsWith("提示：这个文件现在只能看原文（不是 UTF-8），没有重新核对批注的位置")) && lines.includes("   源码：第 12 行"), lines.join("\n"));
  // Past 2 MB: each looked for by its words in its lines (md-notes-raw), one not found said out of date, its sentence said once above.
  lines = said([item({ lines: { start: 12, end: 12, exact: true } }), item({ id: "mdnote02", stale: true, lines: { start: 20, end: 20, exact: true } })], { why: "large" });
  assert.ok(lines.some((line) => line.startsWith("提示：这个文件现在只能看原文（超过 2 MB），批注的位置是按原文在文件里找的")), lines.join("\n"));
  assert.ok(lines.includes("   源码：第 12 行") && lines.includes("   源码：第 20 行（行号可能过期）") && !lines.some((line) => line.includes("行号是上次算的")), lines.join("\n"));
  assert.ok(said([item()], { why: "encoding" }).some((line) => line.includes("（不是 UTF-8）")));
  assert.ok(said([item()], { why: "slow" }).some((line) => line.includes("（读起来太费时或太复杂）")));
  // Where each stands, as a Gallery document's.
  lines = said([item({ status: "open" })], { hidden: { resolved: 2 } });
  assert.equal(lines[0], "记.md（周报）有 1 条未处理的批注（另有 2 条已完成，--all 全部列出）：");
  assert.deepEqual(said([], { hidden: { resolved: 0 } }), ["记.md（周报）没有批注。"]);
  // English (the file language on a system of another).
  lines = said([item({ where: ["Progress"] }), item({ id: "mdnote02", whole: true, lines: { start: 14, end: 16, exact: false }, stale: true }), item({ id: "mdnote03", state: "lost" }), item({ id: "mdnote04", state: "ambiguous", count: 2, lines: null })], {}, "en");
  assert.equal(lines[0], "记.md (周报) has 4 open annotations:");
  assert.ok(lines.includes("   source: line 12") && lines.includes("   under: Progress"), lines.join("\n"));
  assert.ok(lines.includes("   source: lines 14–16 (whole block) (line numbers may be out of date)"), lines.join("\n"));
  assert.ok(lines.some((line) => line.startsWith("   The words are not in the file now (last at line 12): they were changed or deleted, and what follows is what the note was written on.") && line.endsWith("The note stays, for the user to place again or delete in Gallery.")), lines.join("\n"));
  assert.ok(lines.some((line) => line.startsWith("   The file has these words in 2 places and it can't tell which one. Ask the user which; don't guess.") && line.endsWith("The user picks one in Gallery.")), lines.join("\n"));
  assert.ok(!/[一-鿿]/.test(lines.join("\n").replace(/记\.md|周报|mdnote\d+|登录超时|改成 30 秒/g, "").replace(/^提示：/gm, "")), `no Chinese label left but the 提示： mark: ${lines.join("\n")}`);
  assert.ok(said([item()], { why: "large" }, "en").some((line) => line.startsWith("提示：This file can only be shown as its text now (over 2 MB)")));
  // Its check not made this time (md-notes-bound: `unchecked`, past its time in the worker): said once, the lines not each.
  lines = said([item({ lines: { start: 12, end: 12, exact: true }, stale: true })], { unchecked: "slow" });
  assert.ok(lines.some((line) => line.startsWith("提示：这次没能核对批注的位置（文件太大，核对超过了时间或内存），行号是上次算的")) && lines.includes("   源码：第 12 行"), lines.join("\n"));
  assert.ok(!lines.some((line) => line.includes("行号可能过期")), lines.join("\n"));
  assert.ok(said([item()], { unchecked: "failed" }).some((line) => line.includes("（核对出错）")));
  assert.ok(said([item()], { unchecked: "slow" }, "en").some((line) => line.startsWith("提示：The notes' places could not be checked this time (the file is large")));
}

// ---------- the commands, with a server and without ----------
const root = await fs.mkdtemp(path.join(os.tmpdir(), "md-notes-cli-"));
const home = path.join(root, "我的文档");
const data = path.join(root, "data");
const assets = path.join(root, "assets");
const childEnv = { ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: home, GALLERY_ASSETS_DIR: assets, GALLERY_SYSTEM_TRASH: path.join(root, "trash"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh" };
const started = new Set();
const gallery = async (args, env = {}) => {
  try {
    const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: home, env: { ...childEnv, ...env }, maxBuffer: 32 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};
const json = (result) => JSON.parse(result.stdout);
const announced = async () => JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8").catch(() => "null"));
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
const stat = async (file) => {
  const bytes = await fs.readFile(file);
  const info = await fs.stat(file);
  return { sha: createHash("sha256").update(bytes).digest("hex"), size: info.size, mtimeMs: info.mtimeMs };
};
const lineOf = (text, words) => text.split("\n").findIndex((line) => line.includes(words)) + 1;

try {
  await fs.mkdir(home, { recursive: true });
  for (const name of ["记.md", "重名.md", "原文.md", "大.md"]) await fs.writeFile(path.join(home, name), WEEKLY);
  const file = path.join(home, "记.md");
  const untouched = await stat(file);

  // No server, no notes: one line; --json the Gallery document's with kind, the file and its version.
  let result = await gallery(["notes", "记.md"]);
  assert.deepEqual([result.code, result.stdout.trim()], [0, "记.md（周报）没有批注。"], result.stderr);
  result = await gallery(["notes", "记.md", "--json"]);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(json(result), { document: "记.md", kind: "markdown", title: "周报", file: path.resolve(file), version: hash16(WEEKLY), notes: [] });
  result = await gallery(["check", "记.md"]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(!result.stdout.includes("annotations "), `a file with no notes says none of them: ${result.stdout}`);

  // A server (gallery open of the file), to make the notes by the route the page makes them by.
  const serve = async (relative) => {
    const opened = await gallery(["open", relative, "--no-browser"], { GALLERY_PORT: String(await freePort()) });
    assert.equal(opened.code, 0, opened.stdout + opened.stderr);
    const live = await announced();
    started.add(live.pid);
    const base = `http://127.0.0.1:${live.port}`;
    const route = `/${/#(~fp-[a-z2-7]{26})\//.exec(opened.stdout)?.[1]}/__gallery/edit`;
    return {
      live,
      post: async (name, body) => {
        const response = await fetch(`${base}${route}/${name}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, "X-Gallery-Token": live.token }, body: JSON.stringify(body) });
        return { status: response.status, body: await response.json() };
      },
      stop: async () => {
        assert.equal((await gallery(["stop"])).code, 0);
        started.delete(live.pid);
        assert.equal(await announced(), null, "stopped");
      },
    };
  };
  const first = await serve("记.md");
  const post = first.post;
  const fileIds = new Map();
  const fileIdOf = async (relative) => {
    if (fileIds.has(relative)) return fileIds.get(relative);
    for (let tries = 0; tries < 40; tries++) {
      for (const folder of await fs.readdir(path.join(data, "folders")).catch(() => [])) {
        const files = JSON.parse(await fs.readFile(path.join(data, "folders", folder, "files.json"), "utf8").catch(() => "{}")).files ?? {};
        const found = Object.entries(files).find(([, record]) => record.relativePath === relative);
        if (found) return fileIds.set(relative, found[0]).get(relative);
      }
      await gallery(["read", relative, "--outline"]);
      await sleep(100);
    }
    throw new Error(`${relative} has no file id`);
  };
  // The blocks of a file by their lines (gallery read: the shadow ids its page has).
  const blocksOf = async (relative) => new Map(json(await gallery(["read", relative, "--format", "json"])).blocks.map((block) => [block.line, block.id]));
  const textOf = (paragraph, words) => {
    const at = paragraph.indexOf(words);
    assert.ok(at >= 0, words);
    return excerptOf(paragraph, at, at + words.length);
  };
  const PLAIN = { second: "第二段：本周修了三个问题，其中登录超时最急。", third: "第三段：服务器扩容还没有批下来，需要再催一次。", fourth: "第四段：准备发布候选版本。" };
  const makeNotes = async (relative, text = WEEKLY) => {
    const slug = await fileIdOf(relative);
    const blocks = await blocksOf(relative);
    const at = (words) => blocks.get(lineOf(text, words));
    const notes = [
      { id: "mdnote01", text: "改成「登录超时（30 秒）」", anchor: { kind: "text", blocks: [at("第二段")], ...textOf(PLAIN.second, "登录超时") } },
      { id: "mdnote02", text: "写清日期", anchor: { kind: "blocks", blocks: [at("第三段")], quote: PLAIN.third } },
      { id: "mdnote03", text: "补上版本号", anchor: { kind: "text", blocks: [at("第四段")], ...textOf(PLAIN.fourth, "候选版本") } },
    ];
    for (const put of notes) {
      const answer = await post("annotations", { slug, put });
      assert.equal(answer.status, 200, JSON.stringify(answer.body).slice(0, 300));
    }
    return slug;
  };
  const slug = await makeNotes("记.md");
  const settle = async (slugs = slug) => assert.equal((await post("settle", { slug: slugs })).status, 200);

  // The list through the server: each note's lines (exact, or its whole block's), where it is, no block.
  result = await gallery(["notes", "记.md", "--json"]);
  assert.equal(result.code, 0, result.stderr);
  let listed = json(result);
  assert.deepEqual([listed.document, listed.kind, listed.title, listed.file, listed.version, listed.why], ["记.md", "markdown", "周报", path.resolve(file), hash16(WEEKLY), undefined]);
  assert.deepEqual(listed.notes.map((note) => [note.id, note.status, note.place, note.stale, note.lines]), [
    ["mdnote01", "open", "found", false, { start: lineOf(WEEKLY, "登录超时"), end: lineOf(WEEKLY, "登录超时"), exact: true }],
    ["mdnote02", "open", "found", false, { start: lineOf(WEEKLY, "第三段"), end: lineOf(WEEKLY, "第三段"), exact: false }],
    ["mdnote03", "open", "found", false, { start: lineOf(WEEKLY, "第四段"), end: lineOf(WEEKLY, "第四段"), exact: true }],
  ], JSON.stringify(listed.notes));
  assert.deepEqual(Object.keys(listed.notes[0]).sort(), ["created", "id", "lines", "place", "quote", "stale", "status", "text", "updated", "where", "whole"], "a Gallery document's fields, lines and stale for blocks");
  assert.deepEqual([listed.notes[0].where, listed.notes[0].quote, listed.notes[1].whole], [["进展"], "登录超时", true]);
  result = await gallery(["notes", "记.md"]);
  assert.match(result.stdout, /^记\.md（周报）有 3 条未处理的批注：\n1\. mdnote01\n {3}源码：第 7 行\n {3}位置：进展\n {3}原文：「登录超时」\n {3}建议：改成「登录超时（30 秒）」\n2\. mdnote02\n {3}源码：第 11 行（整块）\n/, result.stdout);
  assert.ok(!result.stdout.includes("data-block-id") && !/块 [a-z0-9]{8}/.test(result.stdout), "no block id");
  const withServer = { text: result.stdout, json: listed };
  result = await gallery(["notes", "记.md"], { GALLERY_LANGUAGE: "en" });
  assert.match(result.stdout, /^记\.md \(周报\) has 3 open annotations:\n1\. mdnote01\n {3}source: line 7\n {3}under: 进展\n {3}quote: “登录超时”\n {3}suggestion: 改成「登录超时（30 秒）」\n2\. mdnote02\n {3}source: line 11 \(whole block\)\n/, result.stdout);

  // Done, undone: through the server (the page hears it), the file as it was.
  result = await gallery(["notes", "done", "记.md", "mdnote01"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^已把 1 条批注标为已完成：mdnote01\n提示：页面上它们在「已完成」里/);
  assert.ok(!result.stdout.includes("没在运行"), "through the server");
  result = await gallery(["notes", "记.md", "--json"]);
  assert.deepEqual([json(result).notes.map((note) => note.id), json(result).hidden], [["mdnote02", "mdnote03"], { resolved: 1 }], "the open ones listed, the others counted");
  result = await gallery(["notes", "记.md", "--all", "--json"]);
  assert.deepEqual(json(result).notes.map((note) => [note.id, note.status, typeof note.reviewAt]), [["mdnote01", "resolved", "string"], ["mdnote02", "open", "undefined"], ["mdnote03", "open", "undefined"]]);
  result = await gallery(["notes", "记.md", "--all"]);
  assert.match(result.stdout, /^记\.md（周报）有 3 条批注，其中 1 条已完成：\n1\. mdnote01 {2}已完成\n {3}源码：第 7 行\n/, result.stdout);
  assert.equal((await gallery(["notes", "done", "记.md", "mdnote01", "--undo"])).code, 0);
  assert.equal(json(await gallery(["notes", "记.md", "--json"])).notes.length, 3, "put back");
  result = await gallery(["notes", "done", "记.md", "mdnote01", "nobody01"]);
  assert.deepEqual([result.code, result.stderr.trim()], [1, "没有这些批注：nobody01（gallery notes 记.md 列出它们的 id）。什么也没改。"]);

  // An Agent writes ten lines before the notes: each one's lines ten further, the words as they were, none lost.
  const written = (text) => fs.writeFile(file, text);
  const ten = `${Array.from({ length: 10 }, (_, at) => `前言第 ${at + 1} 行`).join("\n\n")}\n\n`;
  const moved = WEEKLY.replace("## 进展\n", `${ten}## 进展\n`);
  await written(moved);
  await settle();
  result = await gallery(["notes", "记.md", "--json"]);
  listed = json(result);
  assert.deepEqual(listed.notes.map((note) => [note.id, note.place, note.stale, note.lines]), [
    ["mdnote01", "found", false, { start: lineOf(moved, "登录超时"), end: lineOf(moved, "登录超时"), exact: true }],
    ["mdnote02", "found", false, { start: lineOf(moved, "第三段"), end: lineOf(moved, "第三段"), exact: false }],
    ["mdnote03", "found", false, { start: lineOf(moved, "第四段"), end: lineOf(moved, "第四段"), exact: true }],
  ], JSON.stringify(listed.notes));
  assert.ok(lineOf(moved, "登录超时") > lineOf(WEEKLY, "登录超时") + 18, "the lines moved by the lines written");
  assert.equal(listed.version, hash16(moved), "the version of the file now");
  // gallery check says how many are open, and none lost.
  result = await gallery(["check", "记.md"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^annotations .*记\.md: 3 open \(gallery notes <file> lists them; gallery notes done <file> <id> once you acted on one\)$/m, result.stdout);
  assert.ok(!result.stdout.includes("no longer find"), result.stdout);

  // The paragraph of mdnote03 rewritten: it no longer finds its words; it says where it was last, and is never moved onto the new
  // sentence by its line.
  const lastLine = lineOf(moved, "第四段");
  const rewritten = moved.replace("第四段：准备发布候选版本。", "第四段：今天的天气不错，大家去吃了午饭。");
  await written(rewritten);
  await settle();
  result = await gallery(["notes", "记.md", "--json"]);
  listed = json(result);
  const lost = listed.notes.find((note) => note.id === "mdnote03");
  assert.deepEqual([lost.place, lost.stale, lost.lines, lost.quote], ["lost", true, { start: lastLine, end: lastLine, exact: true }, "候选版本"], JSON.stringify(lost));
  assert.deepEqual(listed.notes.filter((note) => note.id !== "mdnote03").map((note) => note.place), ["found", "found"]);
  result = await gallery(["notes", "记.md"]);
  assert.ok(result.stdout.includes(`3. mdnote03\n   原文现在找不到了（上次在第 ${lastLine} 行）：这段字已经改过或删掉，下面是批注时的原文。先问用户怎么办，不要凭旧行号改别处。批注还留着，用户会在 Gallery 里重新指定或删掉。\n   原文：「候选版本」`), result.stdout);
  result = await gallery(["check", "记.md"]);
  assert.match(result.stdout, new RegExp(`^annotations .*记\\.md: 1 批注 \\(annotation\\) no longer finds where it was \\(its words rewritten or deleted\\): Gallery keeps it, for the reader to place again or delete in Gallery:\\n {2}mdnote03 "补上版本号" on "候选版本" \\(last at line ${lastLine}\\)\\n {2}they are the reader's: say in your hand-off`, "m"), result.stdout);
  assert.match(result.stdout, /3 open/, "and how many are open");

  // The same words in two places, none of the paragraph where they were: it cannot tell which.
  const second = "第二段：本周修了三个问题，其中**登录超时**最急。";
  const twice = rewritten.replace(`${second}\n\n`, "").replace("## 风险\n", `## 风险\n\n${second}\n`).replace("## 下周\n", `## 下周\n\n${second}\n`);
  const before = listed.notes.find((note) => note.id === "mdnote01").lines;
  await written(twice);
  await settle();
  result = await gallery(["notes", "记.md", "--json"]);
  listed = json(result);
  const unsure = listed.notes.find((note) => note.id === "mdnote01");
  assert.deepEqual([unsure.place, unsure.count, unsure.stale, unsure.lines], ["ambiguous", 2, true, before], JSON.stringify(unsure));
  result = await gallery(["notes", "记.md"]);
  assert.ok(result.stdout.includes(`1. mdnote01\n   文件里有 2 处一样的字，分不清是哪一处（上次在第 ${before.start} 行）。先问用户是哪一处，不要猜。用户会在 Gallery 里指定。`), result.stdout);
  result = await gallery(["check", "记.md"]);
  assert.match(result.stdout, new RegExp(`1 批注 \\(annotation\\) finds its words in several places alike and cannot tell which: the reader picks one in Gallery:\\n {2}mdnote01 "改成「登录超时（30 秒）」" on "登录超时" \\(last at line ${before.start}\\) \\(2 places\\)`), result.stdout);

  // Without the server: the same answers (gallery notes works the file out by itself), done and removal written directly.
  const asServer = { list: await gallery(["notes", "记.md", "--json"]), text: await gallery(["notes", "记.md"]), english: await gallery(["notes", "记.md"], { GALLERY_LANGUAGE: "en" }), check: await gallery(["check", "记.md"]) };
  await first.stop();
  const alone = { list: await gallery(["notes", "记.md", "--json"]), text: await gallery(["notes", "记.md"]), english: await gallery(["notes", "记.md"], { GALLERY_LANGUAGE: "en" }), check: await gallery(["check", "记.md"]) };
  for (const key of Object.keys(asServer)) {
    assert.equal(alone[key].code, asServer[key].code, `${key}: ${alone[key].stderr}`);
    assert.equal(alone[key].stdout, asServer[key].stdout, `${key}: the same with the server and without`);
  }
  assert.match(alone.check.stdout, /no longer finds where it was[\s\S]*\(last at line \d+\)[\s\S]*several places alike[\s\S]*\(last at line \d+\) \(2 places\)/, "gallery check by itself says what it cannot place, with the lines");
  result = await gallery(["notes", "done", "记.md", "mdnote02"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^已把 1 条批注标为已完成：mdnote02\n提示：页面上它们在「已完成」里[\s\S]*提示：Gallery 没在运行，这次直接写了 annotations\.json/);
  const kept = JSON.parse(await fs.readFile(path.join(data, "documents", slug, "annotations.json"), "utf8")).items;
  assert.deepEqual(kept.map((item) => [item.id, item.status]), [["mdnote01", "open"], ["mdnote02", "resolved"], ["mdnote03", "open"]]);
  assert.ok(kept.every((item) => item.place?.startLine > 0), "each keeps the lines it was last at");
  result = await gallery(["notes", "记.md", "--json"]);
  assert.deepEqual(json(result).notes.map((note) => note.id), ["mdnote01", "mdnote03"]);
  result = await gallery(["notes", "remove", "记.md", "mdnote03"]);
  assert.match(result.stdout, /^已删除 记\.md 的 1 条批注：\n {2}mdnote03 {2}补上版本号\n.*没有页面开着，也就没有地方撤销/s, result.stdout);
  result = await gallery(["notes", "remove", "记.md", "--done"]);
  assert.match(result.stdout, /^已删除 记\.md 的 1 条批注：\n {2}mdnote02 /, "an Agent's done one is 已完成: 删除已完成 takes it");
  result = await gallery(["notes", "remove", "记.md", "--done"]);
  assert.deepEqual([result.code, result.stdout.trim()], [0, "记.md 没有已完成的批注，什么也没删。"], "none left completed");
  result = await gallery(["notes", "remove", "记.md", "--all", "--json"]);
  assert.deepEqual(json(result).removed.map((item) => [item.id, item.status]), [["mdnote01", "open"]]);
  result = await gallery(["notes", "记.md"]);
  assert.deepEqual([result.code, result.stdout.trim()], [0, "记.md（周报）没有批注。"]);
  for (const args of [["notes", "记.md", "--bogus"], ["notes", "done", "记.md"], ["notes", "remove", "记.md"], ["notes", "记.md", "--undo"]]) assert.equal((await gallery(args)).code, 2, args.join(" "));

  // The .md was never written by any of it (the Agent's own writes above are the only ones): the file now is the last the Agent wrote.
  assert.equal(await fs.readFile(file, "utf8"), twice);
  const final = await stat(file);
  await sleep(50);
  await gallery(["notes", "记.md", "--all", "--json"]);
  await gallery(["check", "记.md"]);
  assert.deepEqual(await stat(file), final, "listing and checking write nothing");
  assert.notEqual(untouched.sha, final.sha, "(the Agent's writes were real)");

  // By itself the first time (no server was ever up for 重名.md): notes put in, listed, with their lines, as above.
  {
    const other = path.join(home, "重名.md");
    const bytes = await stat(other);
    // Made through a server (the only way a reader makes them), then the server stopped.
    const server = await serve("重名.md");
    const otherSlug = await fileIdOf("重名.md");
    const blocks = await blocksOf("重名.md");
    const put = { id: "alike001", text: "写成日期", anchor: { kind: "text", blocks: [blocks.get(lineOf(WEEKLY, "第一段"))], ...textOf("第一段：项目按计划推进，接口联调完成。", "接口联调") } };
    assert.equal((await server.post("annotations", { slug: otherSlug, put })).status, 200);
    await server.stop();
    const doubled = WEEKLY.replace("第一段：项目按计划推进，接口联调完成。\n\n", "").replace("## 风险\n", "## 风险\n\n第一段：项目按计划推进，接口联调完成。\n").replace("## 下周\n", "## 下周\n\n第一段：项目按计划推进，接口联调完成。\n");
    await fs.writeFile(other, doubled);
    result = await gallery(["check", "重名.md"]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /finds its words in several places alike[\s\S]*alike001 "写成日期" on "接口联调" \(last at line 5\) \(2 places\)/, result.stdout);
    result = await gallery(["notes", "重名.md", "--json"]);
    assert.deepEqual(json(result).notes.map((note) => [note.place, note.count, note.stale, note.lines]), [["ambiguous", 2, true, { start: 5, end: 5, exact: true }]]);
    assert.notDeepEqual(await stat(other), bytes, "(the Agent's write was real)");
  }

  // A file shown as its text (saved in another encoding, or past 2 MB): its notes listed as kept, none checked, none said lost; its
  // lines the last ones; the version left out (the file is not read whole to name it).
  {
    // A note made while it was a Markdown file, then the Agent saved it as GBK-ish bytes.
    const server = await serve("原文.md");
    const rawSlug = await fileIdOf("原文.md");
    const blocks = await blocksOf("原文.md");
    const put = { id: "rawnote1", text: "写清楚", anchor: { kind: "text", blocks: [blocks.get(lineOf(WEEKLY, "第三段"))], ...textOf(PLAIN.third, "服务器扩容") } };
    assert.equal((await server.post("annotations", { slug: rawSlug, put })).status, 200);
    await fs.writeFile(path.join(home, "原文.md"), Buffer.concat([Buffer.from(WEEKLY), Buffer.from([0xff, 0xfe, 0x80, 0x0a])]));
    assert.equal((await server.post("settle", { slug: rawSlug })).status, 200);
    result = await gallery(["notes", "原文.md", "--json"]);
    assert.equal(result.code, 0, result.stderr);
    listed = json(result);
    assert.deepEqual([listed.why, listed.version, listed.notes.map((note) => [note.id, note.place, note.stale, note.lines])], ["encoding", null, [["rawnote1", "found", true, { start: lineOf(WEEKLY, "第三段"), end: lineOf(WEEKLY, "第三段"), exact: true }]]], JSON.stringify(listed));
    result = await gallery(["notes", "原文.md"]);
    assert.ok(result.stdout.includes("提示：这个文件现在只能看原文（不是 UTF-8），没有重新核对批注的位置，行号是上次的") && result.stdout.includes(`   源码：第 ${lineOf(WEEKLY, "第三段")} 行\n`) && !result.stdout.includes("（行号可能过期）"), result.stdout);
    // Past 2 MB the same.
    await fs.writeFile(path.join(home, "原文.md"), `${WEEKLY}\n${"补一行字。\n\n".repeat(220_000)}`);
    assert.equal((await server.post("settle", { slug: rawSlug })).status, 200);
    result = await gallery(["notes", "原文.md", "--json"]);
    listed = json(result);
    // (Its words looked for in its lines, md-notes-raw: found, the lines they are on, not stale.)
    assert.deepEqual([listed.why, listed.version, listed.notes[0]?.place, listed.notes[0]?.stale, listed.notes[0]?.lines], ["large", null, "found", false, { start: lineOf(WEEKLY, "第三段"), end: lineOf(WEEKLY, "第三段"), exact: true }], JSON.stringify(listed).slice(0, 400));
    result = await gallery(["notes", "原文.md"]);
    assert.ok(result.stdout.includes("只能看原文（超过 2 MB）"), result.stdout);
    // The commands still work on it: done, and gallery check (nothing said lost: it is not checked).
    assert.equal((await gallery(["notes", "done", "原文.md", "rawnote1"])).code, 0);
    result = await gallery(["check", "原文.md"]);
    assert.ok(!result.stdout.includes("no longer find"), result.stdout);
    await server.stop();
  }

  // A data file and a plain text file keep no 批注, said in the new words; a file in no folder is opened by itself.
  await fs.writeFile(path.join(home, "数据.csv"), "a,b\n1,2\n");
  await fs.writeFile(path.join(home, "说明.txt"), "字\n");
  for (const [name, kind] of [["数据.csv", "数据文件"], ["说明.txt", "文本文件"]]) {
    result = await gallery(["notes", name]);
    assert.equal(result.code, 1, name);
    assert.equal(result.stderr.trim(), `问题：${name} 是${kind}：这种文件没有批注（批注只有 Gallery 文档、普通网页和 Markdown 有）。`);
  }
  const loose = path.join(root, "单独的");
  await fs.mkdir(loose);
  await fs.writeFile(path.join(loose, "单独.md"), "# 单独\n\n一段字。\n");
  result = await gallery(["notes", path.join(loose, "单独.md")]);
  assert.deepEqual([result.code, result.stdout.trim()], [0, `${path.join(loose, "单独.md").split(path.sep).join("/")}（单独）没有批注。`], `a .md in no folder: opened by itself, none yet: ${result.stderr}`);
  result = await gallery(["notes", "没有.md"]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /没有这个文件/);
} finally {
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {}
  }
  await sleep(300);
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log("Checked gallery notes and gallery check of a Markdown file (md-notes-cli): the lines it prints in Chinese and in English (a note's line or lines under 源码, 整块 for a block's, 行号可能过期 with its sentence, 原文找不到了 and 有 N 处一样的字 with the lines it was last at, a file shown as its text said once, no block id), and, with a server and without, the list and --json (kind, version, lines, stale, place, where; the open ones, the others counted, --all), done and --undo and remove, ten lines written before the notes moving every note's lines by ten, a rewritten paragraph a lost note and the same words in two places an ambiguous one (never moved by their old lines), gallery check saying them with the lines they were last at through the server's settle and by itself, the same answers both ways, a file saved in another encoding and one past 2 MB listed as kept, the .md as it was through every command, a data file and a plain text file refused in the new words, and a .md in no folder opened by itself.");

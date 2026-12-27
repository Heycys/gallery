import "../no-agent.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EditorState } from "@codemirror/state";
import { placeOf } from "../../src/editor/page/text-view/place.mjs";
import { galleryHeadings } from "../../src/formats/gallery-html/blocks.mjs";
import { headingNamed, parseRange, placeAsked } from "../../src/cli/locate.mjs";
import { UsageError } from "../../src/cli/arguments.mjs";
import { cleanReport } from "../../src/shared/presence.mjs";
import { portIsFree, processRuns } from "../../src/shared/preview-server.mjs";
import { statusLines } from "../../src/cli/status.mjs";

// A9 (docs/folders.md "The commands"): gallery open <file> --line N[-M] | --heading
// | --block (the address the reader is handed carries the place: a block's link, or ?line=; a plain page's and a data file's in their
// source view, ?view=…&line=), the refusals (a line the file has not, a heading two have, a place on a format with none: exit 1; two
// places or a line that is no number: exit 2), the file's version on a 版本： line and in --json (the first 8 characters of the hash
// of its bytes, as gallery history names it); gallery read of a code file numbered, --lines of a text file, a plain page and a data
// file, the version in every head and --json; gallery status of a text page's selection and caret (the lines and columns the page
// tells, shared/presence.mjs cleanReport; the page's own: text-view/place.mjs placeOf) against the file's version now. With a real
// server (a data folder, 我的文档, ~/.gallery and trash of its own, none of the user's).

// ---------- the pure parts ----------
{
  assert.deepEqual(parseRange("40"), { line: 40, endLine: 40 });
  assert.deepEqual(parseRange("40-45"), { line: 40, endLine: 45 });
  assert.deepEqual(parseRange(" 7 "), { line: 7, endLine: 7 });
  for (const bad of ["", "0", "-3", "5-4", "a", "4-", "1.5", "1,2", "0-3", undefined]) assert.equal(parseRange(bad), null, `${bad}: no place`);
  const given = (...pairs) => new Map(pairs);
  assert.equal(placeAsked(given()), null);
  assert.deepEqual(placeAsked(given(["--line", "12-15"])), { by: "line", line: 12, endLine: 15 });
  assert.deepEqual(placeAsked(given(["--heading", "  配置   选项 "])), { by: "heading", words: "配置 选项" });
  assert.deepEqual(placeAsked(given(["--block", "abcd1234"])), { by: "block", id: "abcd1234" });
  for (const bad of [given(["--line", "0"]), given(["--line", "x"]), given(["--heading", "  "]), given(["--block", "a b"]), given(["--line", "3"], ["--heading", "x"]), given(["--block", "abcd1234"], ["--line", "3"])]) {
    assert.throws(() => placeAsked(bad), UsageError);
  }
  const headings = [{ line: 1, text: "指南", level: 1 }, { line: 5, text: "安装步骤", level: 2 }, { line: 9, text: "安装后检查", level: 2 }, { line: 13, text: "配置", level: 2 }, { line: 15, text: "配置 选项", level: 3 }];
  assert.equal(headingNamed(headings, "配置", "a.md").heading.line, 13, "exactly the words, though another holds them");
  assert.equal(headingNamed(headings, "选项", "a.md").heading.line, 15, "else the one that holds them");
  assert.equal(headingNamed(headings, "检查", "a.md").heading.line, 9);
  assert.equal(headingNamed(headings, "指南", "a.md").heading.line, 1);
  assert.match(headingNamed(headings, "安装", "a.md").refused, /有 2 个标题含「安装」：第 5 行「安装步骤」；第 9 行「安装后检查」/);
  assert.match(headingNamed(headings, "没有这个", "a.md").refused, /没有标题含「没有这个」/);
  assert.equal(headingNamed(headings, "install", "a.md").heading, undefined);
  assert.equal(headingNamed([{ line: 2, text: "Setup", level: 2 }], "setup", "a.md").heading.line, 2, "any case");

  // A Gallery document's headings: its elements, the data-block-id of the heading or the block it is in.
  const found = galleryHeadings(`<html><body><main class="doc-page"><h1 class="doc-title">标题</h1><h2 data-block-id="aaaaaaaa">第 <b>一</b>  节</h2><p data-block-id="bbbbbbbb">x</p><div data-block-id="cccccccc"><h3>里面</h3></div></main></body></html>`);
  assert.deepEqual(found.map(({ level, text, id }) => [level, text, id]), [[1, "标题", null], [2, "第 一 节", "aaaaaaaa"], [3, "里面", "cccccccc"]]);

  // What a text page tells (text-view/place.mjs placeOf): the caret's line and column, or the lines and columns selected.
  const view = (doc, anchor, head = anchor) => ({ state: EditorState.create({ doc, selection: { anchor, head } }) });
  const doc = "alpha\nbeta gamma\n\ndelta";
  assert.deepEqual(placeOf(view(doc, 8), () => "0123456789abcdef"), { caret: { block: null, text: "beta gamma", line: 2, column: 3, version: "0123456789abcdef" }, selection: null });
  assert.deepEqual(placeOf(view(doc, 0)).caret, { block: null, text: "alpha", line: 1, column: 1 });
  assert.deepEqual(placeOf(view(doc, 17)).caret, { block: null, text: "", line: 3, column: 1 }, "an empty line");
  const inside = placeOf(view(doc, 2, 9), () => "0123456789abcdef");
  assert.equal(inside.caret, null);
  assert.deepEqual(inside.selection, { kind: "text", blocks: [], text: "pha bet", length: 7, lines: { line: 1, column: 3, endLine: 2, endColumn: 4 }, version: "0123456789abcdef" });
  assert.deepEqual(placeOf(view(doc, 0, 6)).selection.lines, { line: 1, column: 1, endLine: 1, endColumn: 6 }, "a selection that ends at the next line's start ends on its line, after its last character");
  assert.deepEqual(placeOf(view(doc, 9, 3)).selection.lines, { line: 1, column: 4, endLine: 2, endColumn: 4 }, "backwards, the same lines");
  // What the server keeps of it (shared/presence.mjs cleanReport): the numbers and the hash, nothing else.
  const report = (fields) => cleanReport({ tab: "tab12345", entry: "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb", kind: "document", title: "a.ts", visible: true, focused: true, touched: true, flags: {}, notes: 0, caret: null, selection: null, ...fields });
  const kept = report({ caret: { block: null, text: "beta", line: 2, column: 3, version: "0123456789abcdef", extra: 1 } });
  assert.deepEqual(kept.caret, { block: null, text: "beta", line: 2, column: 3, version: "0123456789abcdef" });
  assert.deepEqual(report({ selection: { kind: "text", blocks: [], text: "x", length: 1, lines: { line: 4, column: 1, endLine: 4, endColumn: 2, more: 1 }, version: "0123456789abcdef" } }).selection.lines, { line: 4, column: 1, endLine: 4, endColumn: 2 });
  assert.equal(report({ selection: { kind: "text", blocks: [], text: "x", lines: { line: 5, column: 1, endLine: 4, endColumn: 2 } } }).selection.lines, undefined, "an end before the start is none");
  assert.equal(report({ selection: { kind: "text", blocks: [], text: "x", lines: { line: -1, column: 1, endLine: 4, endColumn: 2 } } }).selection.lines, undefined);
  assert.equal(report({ caret: { block: null, text: "x", line: 1.5, column: 1, version: "not a hash!" } }).caret.line, undefined, "no line that is no whole number");
  assert.equal(report({ caret: { block: null, text: "x", line: 2, column: 1, version: "not a hash!" } }).caret.version, undefined);
  // The lines said as the command prints them (statusLines).
  const entry = { slug: "~fp-aaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbb", title: "a.ts", kind: "document", visible: true, focused: true, idle: 1, save: "saved", file: path.join(os.tmpdir(), "nowhere", "a.ts"), fileVersion: "0123456789abcdef" };
  const said = statusLines({ open: [{ ...entry, selection: { kind: "text", blocks: [], text: "x = 1", length: 5, lines: { line: 12, column: 3, endLine: 15, endColumn: 9 }, version: "0123456789abcdef" } }] }, 80);
  assert.ok(said.some((line) => /^ {3}选中：「x = 1」（.*a\.ts:12:3 到 15:9/.test(line)), said.join("\n"));
  assert.ok(said.includes("   版本：01234567（文件还是页面上这一版，行号可以直接用）"), said.join("\n"));
  assert.ok(said.some((line) => /^提示：.*的第 12-15 行/.test(line)), said.join("\n"));
  const moved = statusLines({ open: [{ ...entry, fileVersion: "fedcba9876543210", caret: { block: null, text: "y = 2", line: 40, column: 7, version: "0123456789abcdef" } }] }, 80);
  assert.ok(moved.some((line) => /^ {3}光标在 .*a\.ts:40:7：「y = 2」$/.test(line)), moved.join("\n"));
  assert.ok(moved.some((line) => /^ {3}版本：这是文件 01234567 那一版的行号，文件现在是 fedcba98：它在那之后改过/.test(line)), moved.join("\n"));
}

// ---------- the commands, against a real server ----------
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = path.join(repo, "src", "cli", "bin.mjs");
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-cli-locate-"));
const data = path.join(base, "data");
const mine = path.join(base, "我的文档");
const assets = path.join(base, "assets");
const proj = path.join(base, "proj");
const temp = path.join(base, "tmp");
await fs.mkdir(path.join(proj, "src"), { recursive: true });
await fs.mkdir(temp, { recursive: true });
const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
let port = null;
for (let candidate = high; candidate >= low && port === null; candidate--) if (await portIsFree(candidate)) port = candidate;
assert.ok(port, "a free port");
const env = {
  ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_ASSETS_DIR: assets, GALLERY_SYSTEM_TRASH: path.join(base, "trash"),
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_LANGUAGE: "zh",
  GALLERY_PORT: String(port), TMPDIR: temp, TEMP: temp, TMP: temp,
};
for (const name of ["GALLERY_UNIFIED", "GALLERY_WORKSPACE", "GALLERY_SANDBOX", "GALLERY_NO_PREVIEW", "GALLERY_NO_DEFAULT_HOME"]) delete env[name];
const gallery = (args, { cwd = proj } = {}) => {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, env, encoding: "utf8", timeout: 180_000 });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, said: `exit ${result.status}\n${result.stdout}${result.stderr}` };
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
let live = null;
try {
  const code = Array.from({ length: 60 }, (_, at) => `export const line${at + 1} = ${at + 1};`).join("\n") + "\n";
  await fs.writeFile(path.join(proj, "src", "app.ts"), code);
  await fs.writeFile(path.join(proj, "guide.md"), ["# 指南", "", "开头一段。", "", "## 安装步骤", "", "先安装。", "", "## 安装后检查", "", "再检查。", "", "## 配置", "", "改配置。", "", "### 配置 选项", "", "- 一", "- 二", ""].join("\n"));
  await fs.writeFile(path.join(proj, "page.html"), `<!doctype html>\n<title>网页</title>\n${Array.from({ length: 30 }, (_, at) => `<p>行 ${at + 1}</p>`).join("\n")}\n`);
  await fs.writeFile(path.join(proj, "data.csv"), "名称,数量\n苹果,3\n梨,5\n");
  await fs.writeFile(path.join(proj, "notes.txt"), "第一行\n第二行\n第三行\n");
  const starter = (await (await import("../../src/server/gallery-starter.mjs")).galleryStarter({ title: "周报", lang: "zh-CN", language: "zh" })).replace("<p></p>", `<h2 data-block-id="aaaa1111">第一节</h2>\n    <p data-block-id="bbbb2222">正文。</p>\n    <h2 data-block-id="cccc3333">第二节</h2>\n    <ul data-block-id="dddd4444"><li data-block-id="eeee5555">一</li></ul>`);
  await fs.writeFile(path.join(proj, "doc.html"), starter);

  let result = gallery(["folder", "add", proj]);
  assert.equal(result.code, 0, result.said);
  const folder = /（(fp-[a-z2-7]{26})）/.exec(result.stdout)[1];
  result = gallery(["open", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  live = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8"));
  // A file's id as the workbench's tab reports it (the one in the Agent's address: opened first, as the reader's tab would).
  const fileIdOf = (name) => /\/generated\/([a-z0-9]+)\.html/.exec(JSON.parse(gallery(["open", name, "--json", "--no-browser"]).stdout).agentAddress)?.[1];

  const userAddress = (stdout) => stdout.split(/\r?\n/).map((line) => /(http:\/\/127\.0\.0\.1:\d+\/#~fp-[a-z2-7]{26}\/\S+)/.exec(line)).find(Boolean)?.[1] ?? null;
  const appVersion = sha(await fs.readFile(path.join(proj, "src", "app.ts")));

  // ---------- --line: code, a .txt ----------
  result = gallery(["open", "src/app.ts", "--line", "40", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.match(userAddress(result.stdout), new RegExp(`/#~${folder}/[^/]+\\?line=40$`), result.stdout);
  assert.ok(result.stdout.includes("定位：第 40 行（页面把它放在窗口顶上并选中）"), result.stdout);
  assert.ok(result.stdout.includes(`版本：${appVersion.slice(0, 8)}（`), result.stdout);
  result = gallery(["open", "src/app.ts", "--line=40-45", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.match(userAddress(result.stdout), /\?line=40-45$/, "a range");
  assert.ok(result.stdout.includes("定位：第 40-45 行"), result.stdout);
  result = gallery(["open", "src/app.ts", "--line", "55-90", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.match(userAddress(result.stdout), /\?line=55-60$/, "a range past the last line stops at it");
  assert.ok(result.stdout.includes("提示：app.ts 只有 60 行"), result.stdout);
  result = gallery(["open", "notes.txt", "--line", "2", "--no-browser"]);
  assert.match(userAddress(result.stdout), /\?line=2$/, result.said);
  result = gallery(["open", "src/app.ts", "--line", "61", "--no-browser"]);
  assert.deepEqual([result.code, result.stdout], [1, ""], result.said);
  assert.match(result.stderr, /^问题：app\.ts 只有 60 行，没有第 61 行。/);
  // The json: the place and the version.
  result = gallery(["open", "src/app.ts", "--line", "40", "--json", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  const json = JSON.parse(result.stdout);
  assert.equal(json.ok, true);
  assert.equal(json.fileVersion, appVersion);
  assert.equal(json.format, "code");
  assert.deepEqual({ by: json.locate.by, line: json.locate.line, endLine: json.locate.endLine }, { by: "line", line: 40, endLine: 40 });
  assert.match(json.address, /\?line=40$/);
  assert.equal((await fs.readFile(path.join(proj, "src", "app.ts"), "utf8")).split("\n").length, 61, "the file is read, not written");

  // ---------- a plain page and a data file: the source and raw views ----------
  result = gallery(["open", "page.html", "--line", "10", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.match(userAddress(result.stdout), /\?view=source&line=10$/, result.said);
  result = gallery(["open", "data.csv", "--line", "2-3", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.match(userAddress(result.stdout), /\?view=raw&line=2-3$/, result.said);

  // ---------- Markdown: by line, heading, block ----------
  result = gallery(["open", "guide.md", "--line", "7", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.match(userAddress(result.stdout), new RegExp(`/#~${folder}/[^/?]+/[a-z0-9]{8}$`), `the block's address: ${result.said}`);
  assert.match(result.stdout, /定位：第 7 行在块 [a-z0-9]{8}（第 7 行）/, result.stdout);
  const map = JSON.parse(gallery(["read", "guide.md", "--map", "--json"]).stdout);
  const headingBlock = (words) => map.headings.find((each) => each.text === words)?.id;
  result = gallery(["open", "guide.md", "--heading", "配置", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.ok(result.stdout.includes("定位：标题「配置」（第 13 行）在块 "), result.stdout);
  assert.ok(userAddress(result.stdout).endsWith(`/${headingBlock("配置")}`), `${userAddress(result.stdout)} ${headingBlock("配置")}`);
  result = gallery(["open", "guide.md", "--heading", "选项", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.ok(result.stdout.includes("标题「配置 选项」（第 17 行）"), result.stdout);
  result = gallery(["open", "guide.md", "--heading", "安装", "--no-browser"]);
  assert.deepEqual([result.code, result.stdout], [1, ""], result.said);
  assert.match(result.stderr, /^问题：有 2 个标题含「安装」：第 5 行「安装步骤」；第 9 行「安装后检查」/, result.stderr);
  result = gallery(["open", "guide.md", "--heading", "不存在", "--no-browser"]);
  assert.equal(result.code, 1, result.said);
  assert.match(result.stderr, /^问题：没有标题含「不存在」/);
  const one = map.blocks.find((block) => block.line === 7)?.id;
  assert.ok(one, JSON.stringify(map.blocks));
  result = gallery(["open", "guide.md", "--block", one, "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.ok(userAddress(result.stdout).endsWith(`/${one}`), result.stdout);
  result = gallery(["open", "guide.md", "--block", "zzzzzzzz", "--no-browser"]);
  assert.equal(result.code, 1, result.said);
  assert.match(result.stderr, /^问题：guide\.md 没有块 zzzzzzzz/);
  result = gallery(["open", "guide.md", "--line", "99", "--no-browser"]);
  assert.equal(result.code, 1, result.said);

  // ---------- a Gallery document ----------
  result = gallery(["open", "doc.html", "--heading", "第二节", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.ok(userAddress(result.stdout).endsWith("/cccc3333"), result.said);
  assert.ok(result.stdout.includes("在块 cccc3333"), result.stdout);
  result = gallery(["open", "doc.html", "--block", "dddd4444", "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.ok(userAddress(result.stdout).endsWith("/dddd4444"), result.stdout);
  const docLines = (await fs.readFile(path.join(proj, "doc.html"), "utf8")).split("\n");
  const bodyLine = docLines.findIndex((line) => line.includes("正文。")) + 1;
  result = gallery(["open", "doc.html", "--line", String(bodyLine), "--no-browser"]);
  assert.equal(result.code, 0, result.said);
  assert.ok(userAddress(result.stdout).endsWith("/bbbb2222"), `${bodyLine}: ${result.said}`);

  // ---------- refusals ----------
  result = gallery(["open", "src/app.ts", "--heading", "x", "--no-browser"]);
  assert.deepEqual([result.code, result.stdout], [1, ""], result.said);
  assert.match(result.stderr, /^问题：app\.ts 是代码文件，没有标题可找/);
  result = gallery(["open", "src/app.ts", "--block", "abcd1234", "--no-browser"]);
  assert.equal(result.code, 1, result.said);
  assert.match(result.stderr, /没有块（--block 只给 Gallery 文档和 Markdown）/);
  for (const bad of [["--line", "0"], ["--line", "abc"], ["--line", "5-3"], ["--line", "3", "--heading", "x"], ["--line"]]) {
    result = gallery(["open", "src/app.ts", ...bad, "--no-browser"]);
    assert.equal(result.code, 2, `${bad.join(" ")}: ${result.said}`);
  }
  result = gallery(["open", "--line", "3", "--no-browser"]);
  assert.equal(result.code, 2, result.said);
  result = gallery(["open", "nowhere.ts", "--line", "3", "--no-browser"]);
  assert.equal(result.code, 1, result.said);
  assert.equal((await fs.stat(path.join(proj, "src", "app.ts"))).size, code.length, "nothing written");

  // ---------- read: numbered lines, --lines, the version ----------
  result = gallery(["read", "src/app.ts"]);
  assert.equal(result.code, 0, result.said);
  const out = result.stdout.split(/\r?\n/);
  assert.match(out[0], /^app\.ts（代码文件，60 行）$/);
  assert.ok(out[1].startsWith("文件：") && out[1].includes(" · 60 行 · 行尾 LF · 上次编辑 ") && out[1].endsWith(` · 版本 ${appVersion.slice(0, 8)}`), out[1]);
  assert.ok(out.includes("40 │ export const line40 = 40;"), "the line numbered, as the editor numbers it");
  assert.ok(out.includes(" 1 │ export const line1 = 1;"), "the numbers as wide as the last's");
  assert.ok(out.includes("全部 60 行都在上面，没有省略。"));
  result = gallery(["read", "src/app.ts", "--format", "text"]);
  assert.equal(result.stdout, code.replace(/\n$/, "") + "\n", "--format text: the text alone");
  result = gallery(["read", "src/app.ts", "--lines", "40-42"]);
  assert.equal(result.code, 0, result.said);
  assert.ok(result.stdout.includes("40 │ export const line40 = 40;\n41 │ export const line41 = 41;\n42 │ export const line42 = 42;\n\n这是第 40-42 行，共 60 行。"), result.stdout);
  assert.ok(!result.stdout.includes("line43"), result.stdout);
  assert.equal(gallery(["read", "src/app.ts", "--lines", "41", "--format", "text"]).stdout, "export const line41 = 41;\n");
  result = gallery(["read", "src/app.ts", "--lines", "58-70", "--json"]);
  assert.deepEqual(JSON.parse(result.stdout), { title: "app.ts", format: "code", text: "export const line58 = 58;\nexport const line59 = 59;\nexport const line60 = 60;", lines: 60, version: appVersion, range: { line: 58, endLine: 60 } });
  result = gallery(["read", "src/app.ts", "--lines", "61"]);
  assert.deepEqual([result.code, result.stdout], [1, ""], result.said);
  assert.match(result.stderr, /^问题：app\.ts 只有 60 行，没有第 61 行。/);
  assert.equal(gallery(["read", "src/app.ts", "--lines", "5-3"]).code, 2);
  assert.equal(gallery(["read", "src/app.ts", "--lines", "3", "--outline"]).code, 2);
  assert.equal(gallery(["read", "guide.md", "--lines", "3"]).code, 2, "a Markdown file is read by --block and --section");
  assert.equal(gallery(["read", "notes.txt"]).stdout, "第一行\n第二行\n第三行\n", "a .txt as ever: its text alone");
  assert.match(gallery(["read", "notes.txt", "--lines", "2"]).stdout, /\n 2 │ 第二行\n|\n2 │ 第二行\n/);
  assert.deepEqual(JSON.parse(gallery(["read", "notes.txt", "--json"]).stdout), { title: "notes.txt", format: "text", text: "第一行\n第二行\n第三行", lines: 3, version: sha(await fs.readFile(path.join(proj, "notes.txt"))) });
  result = gallery(["read", "data.csv", "--lines", "2-3"]);
  assert.equal(result.code, 0, result.said);
  assert.ok(result.stdout.includes("2 │ 苹果,3\n3 │ 梨,5\n\n这是第 2-3 行，共 3 行。"), result.stdout);
  assert.match(result.stdout, /文件：.*上次编辑 \S+ \S+ · 版本 [0-9a-f]{8}\n/);
  assert.match(JSON.parse(gallery(["read", "data.csv", "--json"]).stdout).document.version, /^[0-9a-f]{16}$/);
  assert.match(gallery(["read", "guide.md"]).stdout, /\n文件：.*· 上次编辑 \S+ \S+ · 版本 [0-9a-f]{8}\n/);
  assert.match(JSON.parse(gallery(["read", "guide.md", "--json"]).stdout).document.version, /^[0-9a-f]{16}$/);
  assert.match(gallery(["read", "doc.html"]).stdout, /\n文件：.*· 上次编辑 \S+ \S+ · 版本 [0-9a-f]{8}\n/);
  assert.match(JSON.parse(gallery(["read", "doc.html", "--json"]).stdout).document.version, /^[0-9a-f]{16}$/);
  assert.equal(JSON.parse(gallery(["read", "guide.md", "--json"]).stdout).document.version, sha(await fs.readFile(path.join(proj, "guide.md"))));

  // ---------- status: a text page's selection and caret ----------
  const base2 = `http://127.0.0.1:${live.port}`;
  const report = (fields, name = "src/app.ts") => fetch(`${base2}/__gallery/workspace/presence`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base2, "X-Gallery-Token": live.token }, body: JSON.stringify({ tab: "tabtxt001", entry: `~${folder}/${fileIdOf(name)}`, kind: "document", title: path.basename(name), visible: true, focused: true, touched: true, flags: { editing: true }, notes: 0, caret: null, selection: null, ...fields }) });
  assert.ok(fileIdOf("src/app.ts"));
  const selection = { kind: "text", blocks: [], text: "export const line12 = 12;", length: 25, lines: { line: 12, column: 1, endLine: 15, endColumn: 8 }, version: appVersion };
  assert.equal((await report({ selection })).status, 200);
  result = gallery(["status"]);
  assert.equal(result.code, 0, result.said);
  assert.match(result.stdout, /\n {3}选中：「export const line12 = 12;」（src\/app\.ts:12:1 到 15:8，行:列，结尾的列在最后一个字后面）\n/, result.stdout);
  assert.ok(result.stdout.includes(`   版本：${appVersion.slice(0, 8)}（文件还是页面上这一版，行号可以直接用）`), result.stdout);
  assert.match(result.stdout, /\n提示：.*的第 12-15 行（gallery read <文件> --lines 12-15/, result.stdout);
  const statusJson = JSON.parse(gallery(["status", "src/app.ts", "--json"]).stdout);
  assert.deepEqual(statusJson.open[0].selection.lines, selection.lines);
  assert.equal(statusJson.open[0].fileVersion, appVersion);
  assert.equal(statusJson.open[0].selection.version, appVersion);
  assert.equal(statusJson.open[0].markdown, undefined, "no block of a text page is looked for in the file");
  assert.equal((await report({ caret: { block: null, text: "export const line40 = 40;", line: 40, column: 7, version: appVersion } })).status, 200);
  result = gallery(["status", "src/app.ts"]);
  assert.match(result.stdout, /\n {3}光标在 src\/app\.ts:40:7：「export const line40 = 40;」\n/, result.stdout);
  // The file changed since: the lines may have moved.
  await fs.writeFile(path.join(proj, "src", "app.ts"), `// 新的一行\n${code}`);
  result = gallery(["status", "src/app.ts"]);
  assert.match(result.stdout, new RegExp(`\\n {3}版本：这是文件 ${appVersion.slice(0, 8)} 那一版的行号，文件现在是 [0-9a-f]{8}：它在那之后改过，行号可能挪了`), result.stdout);
  // A Markdown file's source view tells its lines too: they are the file's, no block to find.
  assert.equal((await report({ caret: null, selection: { kind: "text", blocks: [], text: "先安装。", length: 4, lines: { line: 7, column: 1, endLine: 7, endColumn: 5 }, version: sha(await fs.readFile(path.join(proj, "guide.md"))) } }, "guide.md")).status, 200);
  result = gallery(["status", "guide.md"]);
  assert.match(result.stdout, /\n {3}选中：「先安装。」（guide\.md:7:1 到 5，/, result.stdout);
  // The address the commands print is the one the workbench follows (docs/workbench.md "A line in the address"): the line after the link.
  assert.match(userAddress(gallery(["open", "guide.md", "--line", "3", "--no-browser"]).stdout), /^http:\/\/127\.0\.0\.1:\d+\/#~fp-[a-z2-7]{26}\/[^/?]+(\/[a-z0-9]{8})?$/);
} finally {
  gallery(["stop"]);
  for (const until = Date.now() + 15_000; live && processRuns(live.pid) && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 100));
  await fs.rm(base, { recursive: true, force: true }).catch(() => {});
}

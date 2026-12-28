import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away as the process ends: its commands' registries hold files.db open until then)
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { keepVersionIn } from "../../src/editor/history.mjs";
import { isFileId } from "../../src/core/ids.mjs";
import { markdownFindings, referencesOf, unitTags } from "../../src/formats/markdown/check.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { renderView } from "../../src/formats/markdown/render.mjs";
import { folderId } from "../../src/shared/folders.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { portIsFree, processRuns } from "../../src/shared/preview-server.mjs";
import { fileArgument, linesOf, markdownNamed, mergedRanges, passedOver, placeSaid, readMarkdown } from "../../src/cli/markdown-docs.mjs";
import { previewSaid } from "../../src/cli/folder.mjs";
import { statusLines } from "../../src/cli/status.mjs";

// The gallery commands of local folders (stage P4a, docs/folders.md "The commands"): gallery folder add|list|remove through the registry (the card's refusals
// and preview, nothing in the folder, no workspace made); gallery read of a .md (its lines numbered, its head, --outline
// and --section by the lines of a heading's section, --map and --block, --format markdown, json, html refused, a
// workbench address, a CRLF file with a BOM); gallery check of Markdown (src/formats/markdown/check.mjs on strings: a
// front matter that does not read or never closes, ** beside Chinese punctuation, two line endings, what the view makes
// read-only; on files: a link and a picture not there, an Obsidian vault's [[link]] and ![[picture]], the exit codes, no
// workspace made); gallery history of a .md (the versions kept, --show, --changes, --restore) and gallery revert of one (stage P4b); gallery list with the folders
// and --folder; gallery status of a .md open in a real server's workbench: the reader's selection and caret by the file's
// lines (the page's shadow ids found in the view's map); a plain text file's (MF-1's review: .txt, .json, .yaml): read, check,
// revert and history by what such a file has (its text alone, read only, no versions), one past 20 MB never read.

const run = promisify(execFile);
const root = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "folder-commands-")));
const data = path.join(root, "data");
const workspace = path.join(root, "ws");
const notes = path.join(root, "notes");
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
// The process's own data folder, put back at the end (a part below reads the commands' registry in this process: 5a-F2 found that,
// left, it made folder-activity's home read another data folder than its runtime's in kit:check's one process).
const dataBefore = process.env.GALLERY_DATA_DIR;
const env = { GALLERY_DATA_DIR: data, GALLERY_WORKSPACE: workspace, GALLERY_DEFAULT_WORKSPACE: workspace, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1" };
const gallery = async (args, { cwd = notes, extra = {} } = {}) => {
  try {
    const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd, env: { ...process.env, ...env, ...extra } });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};
const exists = (target) => fs.access(target).then(() => true, () => false);
const findingsOf = (text, dialect = {}) => {
  const parsed = parseMarkdown(text);
  return markdownFindings(parsed, renderView(parsed, { doc: "doc-abcdefgh", name: "a.md", dialect }));
};

// ---------- the pure parts ----------
{
  // Lines as an editor numbers them: CRLF, LF and CR each end one; a final line ending makes no line of its own.
  const lines = linesOf("a\r\nb\nc\rd\n");
  assert.deepEqual([lines.count, lines.text(1), lines.text(3), lines.text(4), lines.lineOf(0), lines.lineOf(3), lines.lineOf(7)], [4, "a", "c", "d", 1, 2, 4]);
  assert.deepEqual(lines.rangeOf(3, 6), { line: 2, endLine: 3 }, "a range's end is not its own");
  assert.equal(linesOf("one line").count, 1);
  assert.deepEqual(mergedRanges([{ line: 12, endLine: 14 }, { line: 8, endLine: 8 }, { line: 13, endLine: 15 }, { line: 9, endLine: 9 }]), [{ line: 8, endLine: 9 }, { line: 12, endLine: 15 }], "touching and overlapping ranges are one");
  assert.deepEqual([placeSaid("memos/a.md", { line: 12, endLine: 15 }), placeSaid("a.md", { line: 3, endLine: 3 })], ["memos/a.md:12-15", "a.md:3"]);
  assert.equal(previewSaid({ documents: 312, folders: 41, gitignored: 120, obsidian: true }), "找到 312 篇 Markdown，分在 41 个文件夹里；按 .gitignore 跳过了 120 个；看起来是 Obsidian 库", "the card's preview, in its words");
  assert.equal(previewSaid({ documents: 0 }), "这个文件夹里还没有能打开的文件");
  // The pictures, PDFs, sounds and videos after the documents (0.5.5), alone where it has no document; Excel workbooks are tables.
  assert.equal(previewSaid({ documents: 12, html: 3, folders: 5, media: { image: 340, pdf: 2 }, obsidian: true }), "找到 9 篇 Markdown 和 3 个网页，分在 5 个文件夹里，另有 340 张图片和 2 个 PDF；看起来是 Obsidian 库");
  assert.equal(previewSaid({ documents: 0, folders: 2, media: { image: 3, audio: 1, video: 1 } }), "找到 3 张图片和 2 个音视频，分在 2 个文件夹里");
  assert.equal(previewSaid({ documents: 5, data: 5, folders: 1 }), "找到 5 个表格，分在 1 个文件夹里");
  // The kinds by the unified card's words and order (表格, 网页: not 数据文件, HTML 文件), the old Gallery documents a kind of their own.
  assert.equal(previewSaid({ documents: 17, html: 3, data: 2, folders: 4 }), "找到 12 篇 Markdown、2 个表格和 3 个网页，分在 4 个文件夹里");
  assert.equal(previewSaid({ documents: 5, html: 5, folders: 1 }), "找到 5 个网页，分在 1 个文件夹里");
  assert.equal(previewSaid({ documents: 6, data: 2, legacy: 1, folders: 2 }), "找到 3 篇 Markdown、2 个表格和 1 篇旧版 Gallery 文档，分在 2 个文件夹里；旧版 Gallery 文档只能看，可以让 Agent 用 gallery migrate 迁移成单个 .html");
  // Gallery documents (a .html whose head says gallery:format, 5a-D): their own kind, first, not counted among the 网页.
  assert.equal(previewSaid({ documents: 6, html: 3, gallery: 2, folders: 1 }), "找到 2 篇 Gallery 文档、3 篇 Markdown 和 1 个网页，分在 1 个文件夹里");
  assert.equal(previewSaid({ documents: 1, html: 1, gallery: 1, folders: 1 }), "找到 1 篇 Gallery 文档，分在 1 个文件夹里");

  // The view's units by name (what --map and the check call them), as stage P2e's view makes them: a quote a box of
  // blocks, a GitHub alert, a footnote's definition of one paragraph and an HTML block's words edited; read only, an
  // HTML block that shows nothing or stands in a quote; the footnotes' area and each footnote (of any number of paragraphs) editable.
  const named = (text, dialect = {}) => [...unitTags(renderView(parseMarkdown(text), { doc: "doc-abcdefgh", name: "t.md", dialect }).text).values()].map((unit) => unit.name);
  let names = named("# T\n\n段落\n\n- [ ] 待办\n\n<div>x</div>\n\n> 引\n> - 列\n\n```js\nx\n```\n\n1. 一\n\n> [!NOTE]\n> 注意\n\n[^1]: 一段。\n\n[^2]: 一段\n\n    二段\n\n</div>\n\n> <div>\n> 引里\n> </div>\n");
  assert.deepEqual(names, ["文本", "待办列表", "待办项", "HTML 块", "引用", "文本", "列表", "列表项", "代码块", "编号列表", "列表项", "提示块（note）", "文本", "HTML 块（只读）", "引用", "HTML 块（只读）", "脚注区", "脚注的定义", "文本", "脚注的定义", "文本", "文本"], names.join("、"));
  names = named("> [!tip] 标题\n> 内容\n", { wikilinks: true, obsidian: true });
  assert.deepEqual(names, ["Obsidian 标注（tip）", "文本"], names.join("、"));
  names = named("> [!info]- 标题\n> 内容\n\n- 项\n\n  > [!注意]\n  > 字\n");
  assert.deepEqual(names, ["提示块（info）", "文本", "列表", "列表项", "提示块（注意）", "文本"], `in a folder that is no vault: ${names.join("、")}`);

  // ** beside Chinese punctuation: bold by the CJK-friendly reading but not on GitHub, a note (md-syntax, 2026-12-13); a run that
  // makes no format even so, a pair said once (fix), a lone one a note; a bold that is one by CommonMark too, or escaped stars, nothing.
  let found = findingsOf("我说**“好”**了，**粗**。还有 \\*\\*“不是”\\*\\*，__下划线。__后。\n");
  assert.deepEqual(found.map(({ level, start, end }) => [level, start, end]), [["note", 2, 9], ["fix", 33, 41]], JSON.stringify(found));
  assert.match(found[1].message, /「__下划线。__」的 __ 挨着中文标点，成不了粗体.*<strong>…<\/strong>/);
  assert.match(found[0].message, /「\*\*“好”\*\*」在 Gallery 里是粗体，GitHub 上不是.*<strong>…<\/strong>/);
  found = findingsOf("一个“**孤单的星号\n");
  assert.deepEqual(found.map(({ level }) => level), ["note"]);
  assert.deepEqual(findingsOf("*“斜”*。和 __两边__\n"), [], "a format CommonMark makes is no finding");
  // Two kinds of line ending: the lines of the fewer kind named.
  found = findingsOf("a\nb\r\nc\nd\n");
  assert.deepEqual(found.map(({ level }) => level), ["fix"]);
  assert.match(found[0].message, /LF 3 行，CRLF 1 行；第 2 行的行尾.*改成 LF/);
  assert.deepEqual(findingsOf("a\r\nb\r\n"), [], "one kind");
  // The front matter: YAML that does not read fails, with the yaml package's words; a --- that never closes fails; a rule at the top is none.
  found = findingsOf("---\ntitle: [bad\n---\n\n正文\n");
  assert.deepEqual(found.map(({ level }) => level), ["fail"]);
  assert.match(found[0].message, /front matter 的 YAML 读不懂/);
  assert.deepEqual(findingsOf("---\ntitle: x\n\n正文\n").map(({ level, start }) => [level, start]), [["fail", 0]]);
  assert.deepEqual(findingsOf("---\n\n# 标题\n"), [], "a thematic break first, a blank line after it");
  assert.deepEqual(findingsOf("---\ntitle: 好\ntags: [a, b]\n---\n\n正文\n"), []);
  assert.deepEqual(findingsOf("+++\nwhat is this\n+++\n\n正文\n").map(({ level }) => level), ["note"], "a TOML front matter of no keys: shown whole");
  // What the view leaves read-only, by its range: an HTML block that shows nothing, one in a quote, an inline element of
  // no format it knows (a preview), an unknown tag (its source). What stage P2e edits says nothing: an HTML block's words,
  // a quote holding a list, a format written as HTML (<kbd>, <sup>), a footnote's definition (of any number of
  // paragraphs since 2026-12-06); nor a footnote's reference, a picture amid words, a wikilink.
  const text = "<div align=\"center\">居中</div>\n\n> 引用\n> - 列表\n\n正文 <kbd>Ctrl</kbd> 和 x<sup>2</sup> 键[^1]，图 ![x](a.png)，[[笔记]]。\n\n[^1]: 脚注。\n\n</div>\n\n> <div>\n> 引里\n> </div>\n\n[^2]: 一段\n\n    二段\n\n文 <span title=\"提示\">词</span> 和 <foo> 也是。\n";
  found = findingsOf(text, { wikilinks: true });
  const lined = (each) => [each.level, linesOf(text).rangeOf(each.start, each.end)];
  assert.deepEqual(found.map(lined), [["note", { line: 10, endLine: 10 }], ["note", { line: 12, endLine: 14 }], ["note", { line: 20, endLine: 20 }], ["note", { line: 20, endLine: 20 }]], JSON.stringify(found));
  assert.match(found[0].message, /^HTML 块在 Gallery 里改不了（画不出来，显示成原文）：读者只能整块移动或删除$/);
  assert.match(found[1].message, /^HTML 块在 Gallery 里改不了（在引用或列表里，只显示预览）/);
  assert.match(found[2].message, /^行内 HTML「<span title="提示">词<\/span>」在 Gallery 里显示成预览/);
  assert.match(found[3].message, /^「<foo>」在 Gallery 里画不出来，显示成原文：读者只能整个删除$/);
  // The references, for the caller to look for: links, pictures, definitions, an Obsidian vault's [[…]] and ![[…]].
  const refs = referencesOf(parseMarkdown("[a](b.md) ![c](d.png) [[e#f|g]] ![[h.png]] \\[[x]]\n\n[r]: ./r.md\n"), { dialect: { wikilinks: true } });
  assert.deepEqual(refs.map(({ kind, target }) => [kind, target]), [["link", "b.md"], ["image", "d.png"], ["wikilink", "e#f|g"], ["embed", "h.png"], ["definition", "./r.md"]]);
  assert.deepEqual(referencesOf(parseMarkdown("[[e]]\n")), [], "no wikilinks outside a vault");
}

// ---------- the folder, the workspace, the commands ----------
const started = new Set();
try {
  await fs.mkdir(path.join(notes, "sub"), { recursive: true });
  await fs.mkdir(path.join(notes, "skipped"), { recursive: true });
  await fs.mkdir(path.join(notes, "assets"), { recursive: true });
  await fs.writeFile(path.join(notes, "a.md"), "---\ntitle: 周报\n---\n\n# 第一节\n\n这是[链接](./sub/b.md#小节-b)和[坏链接](./missing.md)。\n\n![图](./assets/x.png) ![没有](./assets/none.png)\n\n- 一\n- 二\n\n## 第二节\n\n正文。\n");
  await fs.writeFile(path.join(notes, "sub", "b.md"), "\ufeff# B\r\n\r\n文字\r\n\r\n## 小节 B\r\n");
  await fs.writeFile(path.join(notes, "assets", "x.png"), "png");
  await fs.writeFile(path.join(notes, ".gitignore"), "skipped/\n");
  await fs.writeFile(path.join(notes, "skipped", "s.md"), "# s\n");
  const before = JSON.stringify((await fs.readdir(notes, { recursive: true })).sort());

  // ---------- gallery folder ----------
  let result = await gallery(["folder", "add", "."]);
  assert.equal(result.code, 0, result.stderr);
  const lines = result.stdout.trim().split("\n");
  assert.equal(lines[0], "找到 2 篇 Markdown，分在 2 个文件夹里；按 .gitignore 跳过了 1 个。", "the card's preview first");
  assert.match(lines[1], /^添加了本地文件夹「notes」：.*（fp-[a-z2-7]{26}）。Gallery 会直接修改这些文件/, "its id the registry's: fp- and a random folder id");
  assert.match(lines[2], /Gallery 没在运行：下次打开时侧栏里有「notes」这一栏/);
  const id = /（(fp-[a-z2-7]{26})）/.exec(lines[1])[1];
  assert.equal(await exists(workspace), false, "gallery folder makes no workspace");
  assert.equal((await gallery(["folder", "add", notes])).stdout.trim().startsWith("已经添加过："), true, "added before: said, exit 0");
  for (const [target, words] of [[path.join(notes, "sub"), "它已经在「notes」那一栏里了"], [data, "Gallery 自己存数据的文件夹"], [path.join(root, "nowhere"), "找不到这个文件夹"], [path.join(notes, "a.md"), "这是一个文件"]]) {
    result = await gallery(["folder", "add", target]);
    assert.equal(result.code, 1, `${target}: refused`);
    assert.ok(result.stderr.includes(words), result.stderr);
  }
  await fs.mkdir(path.join(root, "other-ws"), { recursive: true });
  await fs.writeFile(path.join(root, "other-ws", "gallery.json"), JSON.stringify({ gallery: "workspace", version: 1 }));
  result = await gallery(["folder", "add", path.join(root, "other-ws")]);
  assert.equal(result.code, 1, "a Gallery workspace");
  // An old workspace is one to migrate (gallery migrate).
  assert.match(result.stderr, /旧版 Gallery 的文件夹，要先迁移成新格式（gallery migrate）/);
  result = await gallery(["folder", "list"]);
  assert.match(result.stdout, new RegExp(`^本地文件夹 1 个（侧栏里各占一栏）：\\nnotes  ${id}\\n  路径：.*\\n  文档：2 篇 Markdown\\n`));
  assert.deepEqual(JSON.parse((await gallery(["folder", "list", "--json"])).stdout).folders.map((each) => [each.id, each.name, each.there, each.documents]), [[id, "notes", true, 2]]);
  for (const args of [["folder"], ["folder", "rename", "x"], ["folder", "add"], ["folder", "add", "a", "b"], ["folder", "list", "x"], ["folder", "add", ".", "--json"]]) assert.equal((await gallery(args)).code, 2, args.join(" "));
  // GALLERY_FOLDERS=0 is passed over (folders.mjs foldersEnabled: the unified folders are on by default).
  assert.equal((await gallery(["folder", "list"], { extra: { GALLERY_FOLDERS: "0" } })).code, 0, "GALLERY_FOLDERS=0 passed over");

  // ---------- gallery read ----------
  result = await gallery(["read", "a.md"]);
  assert.equal(result.code, 0, result.stderr);
  let out = result.stdout.split("\n");
  assert.equal(out[0], "周报（a.md）");
  assert.match(out[1], /^文件：.*a\.md · 16 行 · 行尾 LF · 上次编辑 /);
  assert.ok(out[2].startsWith("本地文件夹：") && out[2].endsWith(`（${id}）`), out[2]);
  assert.ok(out.includes(" 1 │ ---") && out.includes(" 5 │ # 第一节") && out.includes("16 │ 正文。"), result.stdout);
  assert.equal(out.filter(Boolean).at(-1), "全部 16 行都在上面，没有省略。");
  result = await gallery(["read", "a.md", "--outline"]);
  assert.match(result.stdout, /标题 2 个，左栏是每一节的行/);
  assert.match(result.stdout, / 5-16 [a-z0-9]{8} │ 第一节（h1，下面 \d+ 块）/);
  assert.match(result.stdout, /14-16 [a-z0-9]{8} │ {3}第二节（h2，下面 1 块）/);
  result = await gallery(["read", "a.md", "--section", "第二节"]);
  assert.match(result.stdout, /这里只有标题「第二节」的一节：第 14-16 行/);
  assert.ok(result.stdout.includes("14 │ ## 第二节\n15 │\n16 │ 正文。\n"), result.stdout);
  result = await gallery(["read", "a.md", "--map"]);
  const item = /\n {3}(\d+) ([a-z0-9]{8}) │ {3}列表项 {2}- 一/.exec(result.stdout);
  assert.ok(item, result.stdout);
  result = await gallery(["read", "a.md", "--block", item[2]]);
  assert.ok(result.stdout.includes(`这里只有块 ${item[2]}：第 ${item[1]} 行`) && result.stdout.includes(`${item[1]} │ - 一`), result.stdout);
  assert.equal((await gallery(["read", "a.md", "--block", "zzzzzzzz"])).code, 1, "no such block");
  assert.equal((await gallery(["read", "a.md", "--format", "markdown"])).stdout, (await fs.readFile(path.join(notes, "a.md"), "utf8")), "the text as it is");
  result = await gallery(["read", "a.md", "--format", "html"]);
  assert.equal(result.code, 2, "a .md has no HTML of its own");
  const json = JSON.parse((await gallery(["read", "a.md", "--json"])).stdout);
  assert.deepEqual([json.document.path, json.document.folderId, json.document.lines, json.document.listed, json.headings.map((each) => [each.text, each.line, each.sectionEnd])], ["a.md", id, 16, true, [["第一节", 5, 16], ["第二节", 14, 16]]]);
  assert.ok(json.text.startsWith("---\ntitle: 周报") && json.blocks.some((each) => each.name === "列表项"));
  result = await gallery(["read", "sub/b.md"]);
  assert.match(result.stdout, /^B（sub\/b\.md）\n文件：.* · 5 行 · 行尾 CRLF · 开头有 BOM · /);
  assert.ok(result.stdout.includes("1 │ # B\n"), "the BOM is no character of the first line");
  result = await gallery(["read", `~${id}/${json.document.doc}`]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.startsWith("周报（a.md）"), "by its address in the workbench");
  assert.match((await gallery(["read", path.join(notes, "skipped", "s.md")])).stdout, /侧栏不列出这篇：\.gitignore 排除了它/);
  const nowhere = `fp-${"a".repeat(25)}q`;
  result = await gallery(["read", `~${nowhere}/abcdefgh`]);
  assert.deepEqual([result.code, result.stderr.includes(`本机没有添加编号是 ${nowhere} 的本地文件夹`)], [1, true]);
  assert.equal((await gallery(["read", "nothere.md"])).code, 1);
  assert.equal(await exists(workspace), false, "gallery read makes no workspace");
  // What names a document: a path, outside every folder too, or nothing of the folders'.
  process.env.GALLERY_DATA_DIR = data; // the registry the commands above wrote (put back at the end: kit:check's next files read theirs)
  assert.equal(await markdownNamed("weekly"), null, "a slug is the workspace's");
  const named = await markdownNamed(path.join(notes, "sub", "b.md"));
  assert.deepEqual([named.id, named.relative, named.passed, isFileId(named.docId)], [id, "sub/b.md", null, true], "its id the FileRegistry's file id, the one the CLI gave it before");
  assert.equal(await passedOver(await fs.realpath(notes), "skipped/s.md", { exclude: [], gitignore: true }), "gitignore");

  // ---------- gallery check ----------
  result = await gallery(["check", "a.md", "sub/b.md"]);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes("OK   a.md\n") && result.stdout.includes("OK   sub/b.md\n"), result.stdout);
  assert.match(result.stdout, /\nfix a\.md:7: 链接「\.\/missing\.md」指向的 missing\.md 不存在\n/);
  assert.match(result.stdout, /\nfix a\.md:9: 图片「\.\/assets\/none\.png」的文件不存在/);
  assert.ok(!/小节-b/.test(result.stdout), "a heading that is there: no finding");
  assert.match(result.stdout, /Checked 2 Markdown files: 2 passed, 0 failed\.\n下一步：nothing failed, but first do what the 2 fix lines above say/);
  await fs.writeFile(path.join(notes, "bad.md"), "---\ntitle: [bad\n---\n\n正文\n");
  await fs.writeFile(path.join(notes, "gbk.md"), Buffer.from([0x23, 0x20, 0xd6, 0xd0, 0xce, 0xc4, 0x0a]));
  result = await gallery(["check", "bad.md", "gbk.md"]);
  assert.equal(result.code, 1, "a file fails");
  assert.match(result.stderr, /FAIL bad\.md: 1 problem\n {2}- bad\.md:\d: front matter 的 YAML 读不懂/);
  assert.match(result.stderr, /FAIL gbk\.md: 1 problem\n {2}- gbk\.md:1: 不是 UTF-8/);
  assert.equal((await gallery(["check", "bad.md", "--allow-failures"])).code, 0);
  await fs.writeFile(path.join(notes, "fine.md"), "# 好\n\n**粗**。\n");
  result = await gallery(["check", "fine.md"]);
  assert.deepEqual(result.stdout.trim().split("\n"), ["OK   fine.md", "Checked 1 Markdown file: 1 passed, 0 failed.", "下一步：nothing failed: hand over, briefly (a small edit: a sentence or two)"]);
  assert.equal(await exists(workspace), false, "a check of Markdown alone makes no workspace");
  // A slug names no document (0.5.0): the one line of slugRefusal, exit 1, whatever else is named with it.
  result = await gallery(["check", "fine.md", "weekly"]);
  assert.deepEqual([result.code, result.stderr.includes("weekly：0.5.0 起文档用文件的路径指明")], [1, true], "a slug refused: " + result.stderr);
  // An Obsidian vault: [[links]] by path then by name, ![[pictures]] where Obsidian looks; a [[link]] to a file of it that is no note
  // by its ending ([[pic.png]], as the page and a click find it), a Markdown link of no .md or of a name alone read as Obsidian reads it.
  const vault = path.join(root, "vault");
  await fs.mkdir(path.join(vault, ".obsidian"), { recursive: true });
  await fs.mkdir(path.join(vault, "x"), { recursive: true });
  await fs.mkdir(path.join(vault, "y"), { recursive: true });
  await fs.mkdir(path.join(vault, "img"), { recursive: true });
  await fs.writeFile(path.join(vault, "img", "pic.png"), "p");
  await fs.writeFile(path.join(vault, "x", "note.md"), "# Note\n\n## 小节\n");
  await fs.writeFile(path.join(vault, "y", "note.md"), "# Note\n");
  await fs.writeFile(path.join(vault, "v.md"), "[[x/note#小节]] [[missing]] [[note]] ![[pic.png]] ![[nope.png]]\n\n[[pic.png]] [[gone.pdf]] [bare](x/note) [only](w.md) [nothing](nowhere)\n");
  await fs.writeFile(path.join(vault, "x", "w.md"), "# W\n");
  result = await gallery(["check", path.join(vault, "v.md")], { cwd: vault });
  assert.match(result.stdout, /fix v\.md:1: \[\[missing\]\] 找不到这篇/);
  assert.match(result.stdout, /fix v\.md:1: !\[\[nope\.png\]\] 的图找不到/);
  assert.match(result.stdout, /note v\.md:1: \[\[note\]\] 有 2 篇同名（x\/note\.md、y\/note\.md）/);
  assert.ok(!/x\/note#小节|pic\.png/.test(result.stdout), "what is there: no finding");
  assert.match(result.stdout, /fix v\.md:3: \[\[gone\.pdf\]\] 找不到这篇/);
  assert.match(result.stdout, /fix v\.md:3: 链接「nowhere」指向的 nowhere 不存在/);
  assert.ok(!/「x\/note」|「w\.md」/.test(result.stdout), "a link of no .md, one of a name alone: no finding", result.stdout);
  // K2 (the Obsidian alignment, 2026-12-16): a folder of the vault added alone is the vault's (its [[links]] read), found in it
  // alone; one not in it may be the vault's elsewhere, which Gallery never reads: a note, nothing to fix.
  const inner = path.join(vault, "inner", "deeper");
  await fs.mkdir(inner, { recursive: true });
  await fs.writeFile(path.join(inner, "here.md"), "# Here\n");
  // K2's review (2026-12-17): a path from the root read from the vault's: into the folder ([[inner/deeper/here]], /inner/deeper/…)
  // found, any other one ([[x/note]], /v.md: the vault's elsewhere, maybe) a note.
  // S2 merged with K2 (2026-12-17): a file that is no note ([[p.png]] by its name in the folder, [[inner/deeper/pics/p.png]] from the
  // vault's root into it) found as a click finds it, the vault root's ([[img/pic.png]]) a note; a Markdown link read as Obsidian reads
  // it ([bare](here)) found, one found nowhere in the folder ([gone](nowhere)) a note as a [[link]] is.
  await fs.mkdir(path.join(inner, "pics"), { recursive: true });
  await fs.writeFile(path.join(inner, "pics", "p.png"), "p");
  await fs.writeFile(path.join(inner, "s.md"), "[[here]] [[v]] ![[pic.png]]\n\n[[inner/deeper/here]] [[x/note]] [m](/inner/deeper/here.md) [o](/v.md)\n\n[[p.png]] [[inner/deeper/pics/p.png]] [[img/pic.png]] [bare](here) [gone](nowhere)\n");
  assert.equal((await gallery(["folder", "add", inner], { cwd: root })).code, 0);
  result = await gallery(["check", path.join(inner, "s.md")], { cwd: root });
  assert.match(result.stdout, /note s\.md:1: \[\[v\]\] 在这个文件夹里找不到：这个文件夹在 Obsidian 库里/, result.stdout);
  assert.match(result.stdout, /note s\.md:1: !\[\[pic\.png\]\] 的图在这个文件夹里找不到/, result.stdout);
  assert.match(result.stdout, /note s\.md:3: \[\[x\/note\]\] 在这个文件夹里找不到：这个文件夹在 Obsidian 库里/, result.stdout);
  assert.match(result.stdout, /note s\.md:3: 链接「\/v\.md」从 Obsidian 库的根读不在这个文件夹里/, result.stdout);
  assert.match(result.stdout, /note s\.md:5: \[\[img\/pic\.png\]\] 在这个文件夹里找不到：这个文件夹在 Obsidian 库里/, result.stdout);
  assert.match(result.stdout, /note s\.md:5: 链接「nowhere」在这个文件夹里找不到：这个文件夹在 Obsidian 库里/, result.stdout);
  assert.ok(!/\[\[p\.png\]\]|pics\/p\.png|「here」/.test(result.stdout), `a file and a Markdown link the folder holds: no finding: ${result.stdout}`);
  assert.ok(!/fix /.test(result.stdout) && !/\[\[here\]\]|inner\/deeper\/here/.test(result.stdout), `nothing to fix; what is in the folder found: ${result.stdout}`);
  assert.equal((await gallery(["folder", "remove", inner], { cwd: root })).code, 0);

  // ---------- gallery history ----------
  const docId = json.document.doc;
  result = await gallery(["history", "a.md"]);
  // gallery read and check named it, so what it held then is kept (G10's mid 1: docs/folders.md "Versions"), its one version, the file now.
  assert.match(result.stdout, /^a\.md 的历史版本，最新的在前，共 1 个：\n {2}[0-9a-f]{8} {2}\S+ \S+ {2}未知 {4}最早的样子（现在的样子）\n/, result.stdout);
  const directory = path.join(data, "documents", docId, "history"); // by its file id (the DocumentStateStore, stage 1b)
  await fs.rm(directory, { recursive: true, force: true }); // the versions below kept by hand, at times of their own
  const first = "---\ntitle: 周报\n---\n\n旧的\n";
  await keepVersionIn(directory, first, {}, { extension: ".md", now: Date.parse("2026-12-06T01:00:00Z") });
  await keepVersionIn(directory, await fs.readFile(path.join(notes, "a.md"), "utf8"), { by: "reader", kind: "commit" }, { extension: ".md", now: Date.parse("2026-12-06T02:00:00Z") });
  result = await gallery(["history", "a.md"]);
  out = result.stdout.trim().split("\n");
  assert.equal(out[0], "a.md 的历史版本，最新的在前，共 2 个：");
  assert.match(out[1], /^ {2}[0-9a-f]{8} {2}2026-12-06 \d\d:00:00 {2}用户 {4}页面上的修改（现在的样子）$/);
  assert.match(out[2], /^ {2}([0-9a-f]{8}) .* 未知 .* 最早的样子$/);
  const short = /^ {2}([0-9a-f]{8})/.exec(out[2])[1];
  result = await gallery(["history", "a.md", "--show", short]);
  assert.match(result.stdout, new RegExp(`^a\\.md 的版本 ${short}（.*最早的样子），5 行：\\n\\n1 │ ---\\n2 │ title: 周报\\n3 │ ---\\n4 │\\n5 │ 旧的\\n$`));
  const listed = JSON.parse((await gallery(["history", "a.md", "--json"])).stdout);
  assert.deepEqual(listed.versions.map((each) => [each.by, each.kind, each.current]), [["user", "commit", true], [null, "write", false]]);
  assert.equal((await gallery(["history", "a.md", "--show", "ffffffff"])).code, 1);
  // Stage P4b: --changes and --restore of a .md (by the folder's own runtime: no server runs here), and gallery revert of
  // what the restore wrote from outside (under review, as the page shows it).
  const committed = await fs.readFile(path.join(notes, "a.md"), "utf8");
  result = await gallery(["history", "a.md", "--changes", /^ {2}([0-9a-f]{8})/.exec(out[1])[1]]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`^a\\.md 的版本 [0-9a-f]{8}（.*用户，页面上的修改）和上一版 ${short} 比：`), result.stdout);
  result = await gallery(["history", "a.md", "--restore", short]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`^恢复了 a\\.md 到版本 ${short}（.*）：\\n`), result.stdout);
  assert.match(result.stdout, /打开着的页面马上显示恢复后的样子（这是外部修改/);
  assert.equal(await fs.readFile(path.join(notes, "a.md"), "utf8"), first, "the version written as the file");
  const kept = /要撤回这次恢复：gallery history a\.md --restore ([0-9a-f]{8})/.exec(result.stdout)?.[1];
  assert.ok(kept, result.stdout);
  assert.match((await gallery(["history", "a.md", "--restore", short])).stdout, /现在就是版本 .* 的样子：什么也没写/);
  assert.equal((await gallery(["history", "a.md", "--restore", "ffffffff"])).code, 1, "no such version");
  result = await gallery(["revert", "a.md"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^撤回了 a\.md 的外部修改（.*次写入：.*）：\n/, result.stdout);
  assert.equal(await fs.readFile(path.join(notes, "a.md"), "utf8"), committed, "the outside write taken back");
  result = await gallery(["revert", "a.md"]);
  assert.deepEqual([result.code, /没有待审阅的外部修改/.test(result.stderr)], [1, true], result.stderr);

  // ---------- gallery list ----------
  result = await gallery(["list", "--folder", id]);
  assert.match(result.stdout, new RegExp(`^本地文件夹「notes」：.*（${id}）· 5 篇 Markdown，最近改的在前：\\n`));
  assert.ok(["a.md", "sub/b.md", "bad.md", "gbk.md", "fine.md"].every((each) => result.stdout.includes(`\n  ${each}  上次编辑：`)), result.stdout);
  assert.ok(!result.stdout.includes("skipped/s.md"), "as the column lists them");
  assert.match((await gallery(["list", "sub", "--folder", "."])).stdout, /1 \/ 5 篇的路径里有这些字：\n {2}sub\/b\.md /);
  assert.deepEqual(JSON.parse((await gallery(["list", "--folder", id, "--json"])).stdout).folders[0].documents.find((each) => each.path === "a.md").doc, docId);
  assert.equal((await gallery(["list", "--folder", path.join(root, "nowhere")])).code, 1);
  assert.equal((await gallery(["list", "--folder", id, "--tree"])).code, 2);
  result = await gallery(["list"]);
  assert.match(result.stdout, new RegExp(`\\n本地文件夹「notes」：.*（${id}）· 5 篇 Markdown`), "after the workspace's documents");
  assert.ok(JSON.parse((await gallery(["list", "--json"])).stdout).folders[0].total === 5);

  // ---------- gallery status, against a real server ----------
  const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
  let port = null;
  for (let candidate = high; candidate >= low && port === null; candidate--) if (await portIsFree(candidate)) port = candidate;
  result = await gallery(["open", "--no-browser"], { extra: { GALLERY_PORT: String(port) } });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const live = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8"));
  started.add(live.pid);
  const base = `http://127.0.0.1:${live.port}`;
  const page = await (await fetch(`${base}/~${id}/generated/${docId}.html`)).text();
  const ids = [...page.matchAll(/<(h2|li|p)[^>]*data-block-id="([a-z0-9]{8})"/g)].map(([, tag, block]) => ({ tag, block }));
  const [listItem] = ids.filter((each) => each.tag === "li");
  const heading = ids.find((each) => each.tag === "h2");
  const report = (fields) => fetch(`${base}/__gallery/workspace/presence`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, "X-Gallery-Token": live.token }, body: JSON.stringify({ tab: "tabmd001", entry: `~${id}/${docId}`, kind: "document", title: "周报", visible: true, focused: true, touched: true, flags: { editing: true }, notes: 0, caret: null, selection: null, ...fields }) });
  assert.equal((await report({ selection: { kind: "blocks", blocks: [listItem.block, heading.block, "zzzzzzzz"], text: "一 第二节", length: 5 } })).status, 200);
  result = await gallery(["status"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /\n {3}选中：「一 第二节」（a\.md:11、14；块 zzzzzzzz 还不在文件里（页面上的修改还没保存））\n {5}11 │ - 一\n/);
  assert.match(result.stdout, /\n提示：.*a\.md 的第 11、14 行（gallery read 给这篇的每一行编了号）。/);
  const status = JSON.parse((await gallery(["status", "--json"])).stdout);
  assert.deepEqual(status.open[0].markdown, { path: "a.md", selection: [{ line: 11, endLine: 11 }, { line: 14, endLine: 14 }], caret: null, missing: ["zzzzzzzz"], excerpt: [{ line: 11, text: "- 一" }] });
  await report({ caret: { block: heading.block, text: "第二节" } });
  assert.match((await gallery(["status"])).stdout, /\n {3}光标在 a\.md:14：「第二节」\n {5}14 │ ## 第二节\n/);
  // The lines alone (statusLines), a selection with no block in the file.
  assert.ok(statusLines({ open: [{ slug: `~${id}/${docId}`, title: "周报", kind: "document", visible: true, focused: true, idle: 1, save: "pending", selection: { blocks: ["zzzzzzzz"], text: "新字" }, markdown: { path: "a.md", selection: [], caret: null, missing: ["zzzzzzzz"], excerpt: [] } }] }, 1).includes("   选中：「新字」（块 zzzzzzzz 还不在文件里：页面上的修改还没保存）"));
  // A folder added while a server runs: its sidebar has the column at once (the server watches the registry).
  result = await gallery(["folder", "add", vault], { cwd: root });
  assert.match(result.stdout, /侧栏里多了一栏「vault」（在最后）/, result.stdout);
  const vaultId = folderId(await fs.realpath(vault));
  let outline = null;
  for (const until = Date.now() + 10_000; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 200))) {
    outline = await (await fetch(`${base}/__gallery/workspace/outline`)).json();
    if (outline.outline.groups.some((group) => group.id === vaultId)) break;
  }
  assert.ok(outline.outline.groups.some((group) => group.id === vaultId) && outline.folders.list[vaultId]?.name === "vault", JSON.stringify(outline.outline.groups));
  assert.equal((await gallery(["folder", "remove", vault], { cwd: root })).code, 0);
  assert.equal((await gallery(["stop"])).code, 0);
  started.delete(live.pid);
  for (const until = Date.now() + 15_000; processRuns(live.pid) && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 100));

  // ---------- remove: the registry alone ----------
  result = await gallery(["folder", "remove", id]);
  assert.match(result.stdout, /^取消了本地文件夹 .*：侧栏里不再有这一栏。文件一个没动/);
  assert.equal((await gallery(["folder", "remove", id])).code, 1, "not added any more");
  assert.equal(await exists(path.join(data, "folders", id.slice(3), "settings.json")), true, "what Gallery keeps of it stays");
  assert.equal(await exists(path.join(data, "documents", docId, "history")), true, "and of its documents");
  // The server's start above registered the default folder (我的文档: GALLERY_DEFAULT_WORKSPACE), one of them (src/server/default-folder.mjs).
  assert.match((await gallery(["folder", "list"])).stdout, /^本地文件夹 1 个（侧栏里各占一栏）：\n我的文档  fp-/);
  // Nothing of Gallery's was written in the folder (the files the test wrote aside).
  const after = (await fs.readdir(notes, { recursive: true })).filter((name) => !/^(?:bad|gbk|fine)\.md$/.test(name)).sort();
  assert.equal(JSON.stringify(after), before, "the folder holds what the test wrote, nothing more");

  // ---------- plain text files (MF-1: text, json, yaml; its review) ----------
  // gallery read: its text as it is (the default, --format text, --format markdown), --format json { title, format, text }; no
  // blocks (--outline, --map, --block, --section) and no HTML: said, exit 1; past 20 MB (the size tiers of 2026-12-12) its size
  // alone, never read, said, exit 1.
  // gallery check: a YAML's and a JSON's syntax checked (MF-8, MF-16a, D17: each error by its line and column, exit 1), a .txt's
  // and a .log's none to check, said, exit 0. gallery revert: no review. gallery history: their versions (MF-3, MF-7, MF-8).
  const texts = path.join(root, "texts");
  const files = { "笔记.txt": "第一行\r\n<b>原样</b>\n", "conf/app.json": '{ "a": 1 }\n', "conf/ci.yaml": "on: push\n", "conf/bad.yaml": "a:\r\n  b: 1\r\n c: 2\r\n", "big.log": `${"x".repeat(20_000_001)}\n` };
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(texts, name)), { recursive: true });
    await fs.writeFile(path.join(texts, name), text);
  }
  // YAML gallery check must not pass unread (MF-8's review): past 20 MB, not UTF-8; one past the page's budget (40,000 keys, 80,000
  // nodes, 640 KB) with an indent written wrong at its end; an indent written wrong on a hundred lines (2 KB).
  const yamls = {
    "conf/huge.yaml": Buffer.from(`a: ${"x".repeat(20_000_001)}\n`),
    "conf/latin.yaml": Buffer.from([0x61, 0x3a, 0x20, 0xe9, 0x0a]),
    "conf/large.yaml": Buffer.from(`${Array.from({ length: 40_000 }, (_, at) => `key${String(at).padStart(5, "0")}: value\n`).join("")}a:\n  b: 1\n c: 2\n`),
    "conf/wrong.yaml": Buffer.from(`a:\n${Array.from({ length: 100 }, (_, at) => `  k${at}: v\n   j${at}: w\n`).join("")}`),
    // MF-8's recheck: an error, then 1,001 stray `]` (the reading stops at them: only they are listed); YAML 1.1's %TAG handles
    // that each of 19,999 documents copies (past the command's directives); a block scalar's header written on a long line.
    "conf/strays.yaml": Buffer.from(`a: 1\n b: 2\nc: 3\n${"]\n".repeat(1001)}`),
    "conf/tags.yaml": Buffer.from(`%YAML 1.1\n${Array.from({ length: 2000 }, (_, at) => `%TAG !t${at}! x:`).join("\n")}\n${"---\na\n".repeat(19_999)}`),
    "conf/header.yaml": Buffer.from(`name: demo\ndescription: |${"这是一段很长的说明，".repeat(30_000)}\n  more\n`),
  };
  for (const [name, bytes] of Object.entries(yamls)) await fs.writeFile(path.join(texts, name), bytes);
  result = await gallery(["folder", "add", texts], { cwd: root });
  assert.equal(result.code, 0, result.stderr);
  const textsId = /（(fp-[a-z2-7]{26})）/.exec(result.stdout)[1];
  const textDocs = JSON.parse((await gallery(["list", "--folder", textsId, "--json"])).stdout).folders[0].documents;
  const addressOf = (name) => `~${textsId}/${textDocs.find((each) => each.path === name).doc}`;
  for (const asked of [[], ["--format", "text"], ["--format", "markdown"]]) {
    result = await gallery(["read", addressOf("笔记.txt"), ...asked]);
    assert.deepEqual([result.code, result.stdout, result.stderr], [0, "第一行\r\n<b>原样</b>\n", ""], `read ${asked.join(" ")}: its text as it is`);
  }
  // A9: its lines counted and the version of its bytes (the first 16 of their hash) beside its text.
  const versionOf = async (name) => (await import("node:crypto")).createHash("sha256").update(await fs.readFile(path.join(texts, name))).digest("hex").slice(0, 16);
  assert.deepEqual(JSON.parse((await gallery(["read", addressOf("笔记.txt"), "--json"])).stdout), { title: "笔记.txt", format: "text", text: "第一行\r\n<b>原样</b>", lines: 2, version: await versionOf("笔记.txt") });
  assert.deepEqual(JSON.parse((await gallery(["read", addressOf("conf/app.json"), "--format", "json"])).stdout), { title: "app.json", format: "json", text: '{ "a": 1 }', lines: 1, version: await versionOf("conf/app.json") });
  assert.equal(JSON.parse((await gallery(["read", addressOf("conf/ci.yaml"), "--json"])).stdout).format, "yaml");
  for (const asked of [["--outline"], ["--map"], ["--block", "abcdefgh"], ["--section", "第一行"], ["--format", "html"]]) {
    result = await gallery(["read", addressOf("conf/app.json"), ...asked]);
    assert.deepEqual([result.code, result.stdout], [1, ""], `read ${asked.join(" ")}: refused`);
    assert.match(result.stderr, asked[0] === "--format" ? /^问题：app\.json 是 JSON 文件，不是网页/ : new RegExp(`^问题：app\\.json 是 JSON 文件，没有块和标题，不支持 ${asked[0]}`), result.stderr);
    // The command it says to run instead names the file by its path (MF-16a: gallery read takes a .json's; MF-1's second review
    // named it by its folder's address), and run as it is said, it reads the file.
    const said = /用 gallery read ([^\s（]+)/.exec(result.stderr)?.[1];
    assert.equal(said, fileArgument({ file: path.join(texts, "conf", "app.json") }, notes), result.stderr);
    const followed = await gallery(["read", said]);
    assert.deepEqual([followed.code, followed.stdout], [0, '{ "a": 1 }\n'], `the command said, run: ${followed.stderr}`);
  }
  // gallery list gives each plain text file by its path, as every file (MF-16c: its address and the hint of which commands took
  // its path are gone; every command takes it), and the commands take it as listed.
  const listedLines = (await gallery(["list", "--folder", textsId])).stdout;
  assert.match(listedLines, /^ {2}conf\/ci\.yaml（YAML） {2}上次编辑：\S+ \S+$/m, listedLines);
  assert.ok(!/地址：|只收那一行的「地址」/.test(listedLines), listedLines);
  assert.match(listedLines, /\n提示：本地文件夹的文档按路径交给命令（gallery read <路径>）。/);
  assert.equal((await gallery(["read", path.join(texts, "conf", "ci.yaml")])).stdout, "on: push\n", "the path listed, read");
  result = await gallery(["read", addressOf("big.log"), "--json"]);
  assert.deepEqual([result.code, result.stdout], [1, ""]);
  assert.match(result.stderr, /^问题：big\.log 有 20\.0 MB，超过 20 MB：文件太大，用你自己的文件工具读（/);
  // Past the limit its size alone: readMarkdown never reads it (`limit`).
  {
    const big = path.join(texts, "big.log");
    const realRead = fs.readFile;
    let reads = 0;
    fs.readFile = (...args) => {
      reads++;
      return realRead.apply(fs, args);
    };
    let read;
    try {
      read = await readMarkdown(big, { limit: 2_000_000 });
    } finally {
      fs.readFile = realRead;
    }
    assert.deepEqual([read.skipped, read.problem, read.stat.size, reads], [true, "large", 20_000_002, 0], "past the limit: never read");
    assert.equal((await readMarkdown(path.join(texts, "conf", "ci.yaml"), { limit: 2_000_000 })).md, "on: push\n", "within it: read");
  }
  result = await gallery(["check", addressOf("笔记.txt"), addressOf("conf/app.json"), addressOf("conf/ci.yaml"), addressOf("big.log")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^skip 笔记\.txt: 文本文件没有语法可查（Gallery 照原文显示）$/m);
  assert.match(result.stdout, /^OK {3}conf\/app\.json$/m, "a JSON's syntax checked (MF-16a)");
  assert.match(result.stdout, /^OK {3}conf\/ci\.yaml$/m);
  assert.match(result.stdout, /^skip big\.log: 文本文件没有语法可查（Gallery 照原文显示）$/m);
  assert.match(result.stdout, /^Checked 4 plain text files: 2 passed, 0 failed, 2 with no syntax to check \(the skip lines say why\)\.$/m);
  assert.ok(!/FAIL|no Gallery document/.test(result.stdout + result.stderr), result.stdout + result.stderr);
  // A YAML's syntax error (MF-8, D17): by its line and column (CRLF lines counted as the editor counts them), exit 1; allowed, 0.
  result = await gallery(["check", addressOf("conf/bad.yaml")]);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stderr, /^FAIL conf\/bad\.yaml: 1 syntax error$/m);
  assert.match(result.stderr, /^ {2}- conf\/bad\.yaml:3:1: 缩进不对：同一层的项要从同一列开始（BAD_INDENT: /m);
  assert.equal((await gallery(["check", addressOf("conf/bad.yaml"), "--allow-failures"])).code, 0);
  // One past the page's budget, its error at its end: checked all the same (the command's own budget, no clock), FAIL, exit 1.
  result = await gallery(["check", addressOf("conf/large.yaml")]);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stderr, /^FAIL conf\/large\.yaml: 1 syntax error$/m);
  assert.match(result.stderr, /^ {2}- conf\/large\.yaml:40003:1: 缩进不对：同一层的项要从同一列开始（BAD_INDENT: /m);
  // An indent written wrong on a hundred lines: its 200 errors counted, the first 100 listed.
  result = await gallery(["check", addressOf("conf/wrong.yaml")]);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stderr, /^FAIL conf\/wrong\.yaml: 200 syntax errors, the first 100 below$/m);
  assert.equal(result.stderr.split("\n").filter((line) => line.startsWith("  - conf/wrong.yaml:")).length, 100, result.stderr);
  // Past 1,000 stray symbols: at least so many, the list the first strays found, said so (an error before them may be unsaid).
  result = await gallery(["check", addressOf("conf/strays.yaml")]);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stderr, /^FAIL conf\/strays\.yaml: at least 1001 syntax errors; below are the first 100 stray symbols found \(a \], \} or the like that closes nothing\), and there may be other errors before them that are not listed: fix these and run gallery check again$/m);
  // %TAG handles copied into each document: past the command's directives, not checked (it ran out of memory, or held it many
  // seconds and said OK), skip; a long header's line said cut, never whole.
  result = await gallery(["check", addressOf("conf/tags.yaml"), addressOf("conf/header.yaml")]);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stdout, /^skip conf\/tags\.yaml: % 开头的指令（%TAG、%YAML）太多：指令的行数乘上其后的文档数超过 100 万：Gallery 没有检查它的语法；/m);
  assert.ok(!/^OK {3}conf\/tags/m.test(result.stdout), result.stdout);
  const header = result.stderr.split("\n").find((line) => line.startsWith("  - conf/header.yaml:2:"));
  assert.ok(header && header.length < 400 && header.includes("…"), `the header's problem said cut: ${header?.length} ${header?.slice(0, 200)}`);
  assert.ok(Buffer.byteLength(result.stdout + result.stderr) < 10_000, `the output small: ${Buffer.byteLength(result.stdout + result.stderr)}`);
  // Past 20 MB, not UTF-8: not checked, said so in a skip line and in 下一步, never counted as passed; exit 0.
  result = await gallery(["check", addressOf("conf/huge.yaml"), addressOf("conf/latin.yaml"), addressOf("conf/ci.yaml")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^skip conf\/huge\.yaml: 文件超过 20 MB：Gallery 没有检查它的语法；语法要紧就用你自己的工具查$/m);
  assert.match(result.stdout, /^skip conf\/latin\.yaml: 不是 UTF-8（Gallery 只能看、不改它）：Gallery 没有检查它的语法；/m);
  assert.match(result.stdout, /^Checked 3 plain text files: 1 passed, 0 failed, 2 not checked \(the skip lines say why\)\.$/m);
  assert.match(result.stdout, /^下一步：nothing failed, but Gallery did not check the syntax of conf\/huge\.yaml, conf\/latin\.yaml \(the skip lines above\): check them with your own tool before you hand over$/m);
  assert.ok(!/^OK {3}conf\/(?:huge|latin)/m.test(result.stdout), result.stdout);
  // A plain text file named by its path (MF-16a): gallery check takes it as its address; since MF-16c every command does (revert
  // here: what such a file has none of, said by its kind, never as a slug or "give its address").
  result = await gallery(["check", path.join(texts, "conf", "ci.yaml")]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /^OK {3}.*conf\/ci\.yaml$/m);
  result = await gallery(["revert", path.join(texts, "conf", "ci.yaml")]);
  assert.equal(result.code, 1);
  // Checked just now, its one version what it holds (G10's mid 1): said it cannot be taken back, gallery history not offered.
  assert.match(result.stderr, /^问题：conf\/ci\.yaml 是 YAML 文件，Gallery 不审阅它的外部修改，没有可撤回的：它存下的版本也都是现在的样子/, result.stderr);
  assert.ok(!/gallery history \S+ 看各个版本/.test(result.stderr), result.stderr);
  assert.ok(!result.stderr.includes("slug") && !result.stderr.includes("~fp-"), result.stderr);
  // A JSON (MF-7): edited on its page, its versions kept, no review: said by its own name.
  result = await gallery(["revert", addressOf("conf/app.json")]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^问题：conf\/app\.json 是 JSON 文件，Gallery 不审阅它的外部修改，没有可撤回的：/);
  // A .txt (MF-3): edited on its page, its versions kept as a data file's (from the commands that named it, its page never opened), no review.
  result = await gallery(["revert", addressOf("笔记.txt")]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^问题：笔记\.txt 是文本文件，Gallery 不审阅它的外部修改，没有可撤回的：/);
  result = await gallery(["history", addressOf("笔记.txt"), "--changes", "abcdef12"]);
  assert.deepEqual([result.code, /^问题：笔记\.txt 是文本文件，它的版本是整份文字，不按块比较/.test(result.stderr)], [1, true], result.stderr);
  result = await gallery(["history", addressOf("笔记.txt"), "--json"]);
  assert.equal(result.code, 0, result.stderr);
  // Kept as the commands above named it (G10's mid 1: docs/folders.md "Versions"): one version, what it holds now, by no one known.
  const nowAlone = (versions) => JSON.stringify(versions.map(({ by, current }) => [by, current]));
  assert.equal(nowAlone(JSON.parse(result.stdout).versions), "[[null,true]]", "the one its commands kept");
  // A YAML (MF-8, D20): its versions as a .txt's (its page never opened: the one its commands kept), no review.
  result = await gallery(["history", addressOf("conf/ci.yaml"), "--json"]);
  assert.equal(result.code, 0, result.stderr);
  const yamlList = JSON.parse(result.stdout);
  assert.deepEqual([yamlList.document.path, nowAlone(yamlList.versions), yamlList.history], ["conf/ci.yaml", "[[null,true]]", undefined], "the one its commands kept");
  result = await gallery(["history", addressOf("conf/ci.yaml"), "--changes", "abcdef12"]);
  assert.deepEqual([result.code, /^问题：conf\/ci\.yaml 是 YAML 文件，它的版本是整份文字，不按块比较/.test(result.stderr)], [1, true], result.stderr);
  // The commands it says name the file by its path, as gallery history takes it (MF-16a; MF-8's review named it by its address).
  const pathOf = (name) => fileArgument({ file: path.join(texts, name) }, notes);
  assert.ok(result.stderr.includes(`gallery history ${pathOf("conf/ci.yaml")} --show <版本>`), result.stderr);
  result = await gallery(["revert", addressOf("conf/ci.yaml")]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /^问题：conf\/ci\.yaml 是 YAML 文件，Gallery 不审阅它的外部修改，没有可撤回的：/);
  assert.ok(result.stderr.includes(`以后的修改用 gallery history ${pathOf("conf/ci.yaml")} --restore <版本> 回得去`), result.stderr); // no other version: nothing to list
  result = await gallery(["revert", addressOf("笔记.txt")]);
  assert.ok(result.stderr.includes(`以后的修改用 gallery history ${pathOf("笔记.txt")} --restore <版本> 回得去`), result.stderr);
  result = await gallery(["history", addressOf("conf/app.json"), "--json"]);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(nowAlone(JSON.parse(result.stdout).versions), "[[null,true]]", "a JSON's (MF-7): the one its commands kept");
  result = await gallery(["history", addressOf("conf/app.json"), "--changes", "abcdef12"]);
  assert.deepEqual([result.code, /^问题：conf\/app\.json 是 JSON 文件，它的版本是整份文字，不按块比较/.test(result.stderr)], [1, true], result.stderr);
  for (const [name, text] of Object.entries(files)) assert.equal(await fs.readFile(path.join(texts, name), "utf8"), text, `${name}: not a byte written`);
  for (const [name, bytes] of Object.entries(yamls)) assert.deepEqual(await fs.readFile(path.join(texts, name)), bytes, `${name}: not a byte written`);
  assert.equal((await gallery(["folder", "remove", textsId])).code, 0);
} finally {
  if (dataBefore === undefined) delete process.env.GALLERY_DATA_DIR;
  else process.env.GALLERY_DATA_DIR = dataBefore;
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {}
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
}

console.log("Checked the commands of local folders: gallery folder add (the card's preview, its refusals, no workspace made), list and remove (the registry alone, Gallery's state kept); gallery read of a .md (every line numbered, its head, the outline and a section by their lines, the map and a block, the text as it is, json, html refused, its address, CRLF and a BOM, a file the column passes over); gallery check of Markdown (the front matter, ** beside Chinese punctuation, two line endings, what the view makes read-only, links and pictures not there, an Obsidian vault's [[links]] and ![[pictures]], the exit codes); gallery history of a .md (versions, --show, --changes, --restore) and gallery revert of one; gallery list with the folders and --folder; gallery status of a .md open in a real server: the selection and the caret by the file's lines; a plain text file's (MF-1: .txt, .json, .yaml) read as its text (json: title, format, text), no blocks and no HTML (exit 1), past 20 MB never read (exit 1), a .txt or .log with no syntax to check (exit 0), a JSON's syntax checked; a YAML's syntax checked within the command's own budget (one past the page's, a hundred errors: FAIL, exit 1), one past 20 MB or not UTF-8 said as not checked (a skip line, 下一步), checked by its path, a path of one refused by open with the address to give, the commands said by its path; a .txt's (MF-3), a JSON's (MF-7) and a YAML's (MF-8) versions listed as a data file's and no review.");

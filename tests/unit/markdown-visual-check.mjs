import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { markdownFindings, unitTags } from "../../src/formats/markdown/check.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";
import { renderView } from "../../src/formats/markdown/render.mjs";
import { visualReport } from "../../src/shared/visual/report.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// What gallery check and gallery read --map say of a Markdown file's visual blocks (0.5.2; docs/folders.md "Visual blocks in a
// Markdown file", src/formats/markdown/check.mjs): a ```gallery fence whose text is empty or starts with "<" is named 可视化块 (not
// 代码块) and checked by the same function the page draws it with (src/shared/visual/report.mjs visualReport): what the page does
// not show is a fix, a block past the page's bounds is a fix (the page shows its source), a ```gallery-card fence (an AI answer's
// card kept as it was written) is a 可视化块 too, checked as its converted HTML: a note of what its card does not show, or, one the
// converter cannot read, of why; and so is a card's tags written bare in the text; a fence of the same word whose text starts
// otherwise (another tool's), a fence of another language, a card in a code block, indented, unclosed or inside words say nothing.
// Then the commands as an Agent runs them on a file: the four lines worded as a person reads them, each with the lines of its
// block, nothing failing (exit 0, "fix lines first"), and --map's name for the block.

const findingsOf = (text, dialect = {}) => {
  const parsed = parseMarkdown(text);
  const view = renderView(parsed, { doc: "doc-abcdefgh", name: "a.md", dialect });
  return { findings: markdownFindings(parsed, view), tags: [...unitTags(view.text).values()], md: parsed.md };
};
const said = (text) => findingsOf(text).findings.map(({ level, message }) => `${level}: ${message}`);
const fence = (language, body, mark = "```") => `${mark}${language}\n${body}\n${mark}`;

// ---------- the names ----------
{
  const names = (text) => findingsOf(text).tags.map((tag) => tag.name);
  assert.deepEqual(names(`# 标题\n\n${fence("gallery", "<div>你好</div>")}\n`), ["可视化块"], "a visual block is a 可视化块");
  assert.deepEqual(names(fence("GALLERY", "<p>x</p>")), ["可视化块"], "the word in any case, as the page reads it");
  assert.deepEqual(names(fence("gallery title=\"示意\" showtitle=false", "\n  <p>x</p>")), ["可视化块"], "its fence's other words do not matter");
  assert.deepEqual(names("```gallery\n```"), ["可视化块"], "an empty one is the page's 空的可视化块");
  assert.deepEqual(names(fence("gallery", "name: some plugin's yaml")), ["代码块"], "text not starting with <: another tool's code block");
  assert.deepEqual(names(fence("gallery-card", "<card><text>x</text></card>")), ["可视化块"], "a card kept as it was written, which the page converts and draws");
  assert.deepEqual(names(fence("gallery-card", "<card><Button>x</Button></card>")), ["可视化块"], "one of a button too");
  assert.deepEqual(names(fence("gallery-card", "<card><row><text>x</text></card>")), ["代码块"], "one the converter cannot read: a code block");
  assert.deepEqual(names(fence("html", "<div>x</div>")), ["代码块"], "another language");
  assert.deepEqual(names("```\n<div>x</div>\n```"), ["代码块"], "no language");
  assert.deepEqual(names("- 项\n\n  ```gallery\n  <b>x</b>\n  ```\n"), ["列表", "列表项", "可视化块"], "in a list item too");
  assert.deepEqual(names("> ```gallery\n> <b>x</b>\n> ```\n"), ["引用", "可视化块"], "in a quote too");
  // What the tag carries, for the findings: the block's language and text as the view holds it (a & < > come back as written).
  const [tag] = findingsOf(fence("gallery", "<p title=\"a & b\">1 &lt; 2</p>")).tags;
  assert.deepEqual([tag.language, tag.visual, tag.drawn], ["gallery", true, "<p title=\"a & b\">1 &lt; 2</p>"]);
  assert.deepEqual(findingsOf(fence("python", "x = 1")).tags.map((each) => [each.language, each.visual, each.drawn, each.unread]), [["python", false, null, null]]);
}

// ---------- what the page does not show: a fix ----------
{
  const md = [
    "# 标题", "",
    "```gallery",
    "<div onclick=\"x()\">a</div><script>alert(1)</script>",
    "<style>.a { background: url(x.png) }</style>",
    "```", "",
    "结尾。", "",
  ].join("\n");
  const { findings } = findingsOf(md);
  assert.deepEqual(findings.map(({ level }) => level), ["fix"], JSON.stringify(findings));
  const [{ message, start, end }] = findings;
  assert.ok(md.slice(start, end).startsWith("```gallery") && md.slice(start, end).endsWith("```"), "the finding spans the whole block, so that the command names its lines");
  assert.match(message, /^可视化块里有 Gallery 不显示的东西：/);
  // The phrases are the sanitizer's own (visualReport), in its order; said once each.
  const { dropped } = visualReport("<div onclick=\"x()\">a</div><script>alert(1)</script>\n<style>.a { background: url(x.png) }</style>");
  assert.deepEqual(dropped, ["onclick", "<script>", "CSS 的 url()"]);
  assert.ok(message.includes(`：${dropped.join("、")}。`), message);
  for (const phrase of ["删掉", "HTML、CSS、SVG", "position: fixed"]) assert.ok(message.includes(phrase), `the fix says what to do: ${phrase}`);

  // A block of the page's own kind of writing says nothing: its own <style>, a picture, an SVG with a gradient, the --doc-* colors.
  const clean = fence("gallery", [
    "<style>",
    "  .stat { display: flex; gap: 16px; color: var(--doc-text); }",
    "  .stat > div { flex: 1; padding: 12px; background: color-mix(in srgb, var(--doc-text) 4%, transparent); }",
    "  @media (prefers-color-scheme: dark) { .stat { color: var(--doc-muted); } }",
    "</style>",
    "<figure class=\"doc-figure\"><h3>标题</h3>",
    "<div class=\"stat\"><div><small>完成</small><b>18</b></div><div><small>进行中</small><b>5</b></div></div>",
    "<svg viewBox=\"0 0 20 10\"><defs><linearGradient id=\"g\"><stop offset=\"0\" stop-color=\"#fff\"/></linearGradient></defs><rect width=\"20\" height=\"10\" fill=\"url(#g)\"/></svg>",
    "<figcaption>说明</figcaption></figure>",
  ].join("\n"));
  assert.deepEqual(said(`# 标题\n\n${clean}\n`), [], "nothing to say of a block the page draws whole");
  assert.deepEqual(said(fence("gallery", "")), [], "an empty block: nothing to say");
  assert.deepEqual(said(fence("gallery", "name: yaml\nother: 1")), [], "another tool's block: nothing to say");
  // A fence of another language holding what a visual block may not: it is code, nothing to say.
  assert.deepEqual(said(`${fence("html", "<script>alert(1)</script>")}\n\n${fence("js", "<div onclick=\"x\">")}\n`), []);
  // In a quote and a list item, and a fence of a longer mark (its text holding ```), the same one finding each.
  assert.equal(said("> ```gallery\n> <iframe src=\"x\"></iframe>\n> ```\n").length, 1);
  assert.equal(said("- 项\n\n  ```gallery\n  <button>x</button>\n  ```\n").length, 1);
  const long = said(fence("gallery", "<form>x</form>\n<p>```</p>", "````"));
  assert.equal(long.length, 1);
  assert.match(long[0], /<form>/);
  // CRLF: the same finding.
  assert.deepEqual(findingsOf(md.replaceAll("\n", "\r\n")).findings.map(({ level, message }) => [level, message]), findings.map(({ level, message }) => [level, message]));
}

// ---------- past the page's bounds: a fix, the page shows the source ----------
{
  const big = said(fence("gallery", `<div>${"字".repeat(100_000)}</div>`));
  assert.equal(big.length, 1);
  assert.match(big[0], /^fix: 可视化块太大（源码超过 256 KB，或者样式超过 64 KB、一个 style 属性超过 4 KB），Gallery 只显示它的源码，不画出来：拆成几块/);
  const deep = said(fence("gallery", `${"<div>".repeat(70)}x${"</div>".repeat(70)}`));
  assert.match(deep[0] ?? "", /^fix: 可视化块太大（嵌套超过 64 层）/, deep.join("\n"));
  const many = said(fence("gallery", `${"<i>x</i>".repeat(6000)}`));
  assert.match(many[0] ?? "", /^fix: 可视化块太大（元素超过 5000 个，/, many.join("\n"));
  // Not both: a block past the bounds says nothing of what is inside it (the page draws none of it).
  const both = said(fence("gallery", `<script>x</script>${"<div>".repeat(70)}${"</div>".repeat(70)}`));
  assert.equal(both.length, 1);
  assert.ok(!both[0].includes("<script>"), both[0]);
}

// ---------- an AI answer's card: a note ----------
{
  assert.deepEqual(findingsOf(fence("gallery-card", "<card>\n  <text>hi</text>\n</card>")).findings, [], "a card the page converts and draws: nothing to say");
  // Drawn without some of it: what, the converter's and the sanitizer's, each once.
  const part = fence("gallery-card", "<card>\n  <Button onClickAction={go}>hi</Button>\n  <text>{a ? 1 : 2}</text>\n  <Image src=\"http://example.com/a.png\"/>\n</card>");
  const [lost, ...none1] = findingsOf(`# 标题\n\n${part}\n`).findings;
  assert.deepEqual([lost.level, none1.length], ["note", 0]);
  assert.match(lost.message, /^这张卡片里有 Gallery 画不出来的东西：<Button> 的动作、\{a \? 1 : 2\} 的结果、http: 图片。.*```gallery.*不用改$/);
  assert.equal(`# 标题\n\n${part}\n`.slice(lost.start, lost.end), part);
  const card = fence("gallery-card", "<card>\n  <row>\n  <text>hi</text>\n</card>");
  const [note] = findingsOf(`# 标题\n\n${card}\n`).findings;
  assert.equal(note.level, "note");
  assert.match(note.message, /Gallery 认不出的写法（<row> 没有闭合）.*显示成代码.*```gallery 围栏.*不用改/);
  assert.equal(`# 标题\n\n${card}\n`.slice(note.start, note.end), card, "the note spans the fence");
  // The card's tags written bare among the text: neither Gallery nor GitHub draws them.
  const bare = "# 标题\n\n<card>\n  <row>\n    <text>一</text>\n  </row>\n</card>\n\n正文。\n";
  const found = findingsOf(bare).findings.filter((each) => /AI 回答里卡片的写法/.test(each.message));
  assert.equal(found.length, 1, JSON.stringify(findingsOf(bare).findings));
  assert.equal(found[0].level, "note");
  assert.ok(found[0].message.includes("```gallery"), found[0].message);
  assert.equal(bare.slice(found[0].start, found[0].end), "<card>\n  <row>\n    <text>一</text>\n  </row>\n</card>", "the lines of the card, nothing around it");
  // What is no card: in a code block (fenced or indented), indented in a list, not closed, one amid words, another case, a badge alone.
  const none = [
    "```xml\n<card>\n  <text>x</text>\n</card>\n```\n",
    "```gallery\n<p>\n<card>x</card></p>\n```\n",
    "    <card>\n      <text>x</text>\n    </card>\n",
    "- 项\n\n  <card>\n    <text>x</text>\n  </card>\n",
    "<card>\n  <text>没关</text>\n",
    "正文里说 `<card>` 元素和 <card> 标签。\n",
    "<Card>\n  <Text>x</Text>\n</Card>\n",
    "<badge color=\"danger\">高</badge>\n",
  ];
  for (const text of none) assert.deepEqual(findingsOf(text).findings.filter((each) => /卡片的写法/.test(each.message)), [], `no card: ${JSON.stringify(text)}`);
}

// ---------- the commands ----------
{
  const run = promisify(execFile);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "markdown-visual-check-"));
  const notes = path.join(root, "notes");
  await fs.mkdir(notes, { recursive: true });
  const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
  const env = { ...process.env, GALLERY_DATA_DIR: path.join(root, "data"), GALLERY_ASSETS_DIR: path.join(root, "assets"), GALLERY_DEFAULT_WORKSPACE: path.join(root, "ws"), GALLERY_WORKSPACE: path.join(root, "ws"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1" };
  const gallery = async (args) => {
    try {
      const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: notes, env });
      return { code: 0, stdout, stderr };
    } catch (error) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  try {
    const lines = [
      "# 周报", "",                                                  // 1-2
      "本周的数。", "",                                               // 3-4
      "```gallery",                                                 // 5
      "<div class=\"a\" onclick=\"go()\">18</div>",                  // 6
      "<script>x()</script>",                                       // 7
      "```", "",                                                    // 8-9
      "```gallery",                                                 // 10
      "<div>画得出来</div>",                                         // 11
      "```", "",                                                    // 12-13
      "```gallery-card",                                            // 14
      "<card>",                                                     // 15
      "  <Button>卡片</Button></row>",                               // 16
      "</card>",                                                    // 17
      "```", "",                                                    // 18-19
      "<card>",                                                     // 20
      "  <text>没转换的</text>",                                     // 21
      "</card>", "",                                                // 22-23
      "结尾。", "",
    ];
    await fs.writeFile(path.join(notes, "a.md"), lines.join("\n"));
    let result = await gallery(["check", "a.md"]);
    assert.equal(result.code, 0, `fixes and notes do not fail the check: ${result.stderr}`);
    const out = result.stdout.split("\n");
    assert.equal(out[0], "OK   a.md");
    const found = out.filter((line) => /^(?:fix|note) /.test(line));
    assert.equal(found.length, 3, result.stdout);
    assert.match(found[0], /^fix a\.md:5-8: 可视化块里有 Gallery 不显示的东西：onclick、<script>。/);
    assert.match(found[1], /^note a\.md:14-18: 这一块里有 Gallery 认不出的写法（/);
    assert.match(found[2], /^note a\.md:20-22: 这几行是 AI 回答里卡片的写法（<card>…<\/card>）/);
    assert.match(result.stdout, /Checked 1 Markdown file: 1 passed, 0 failed\.\n下一步：nothing failed, but first do what the fix line above says and run gallery check again/);
    // gallery read --map names it 可视化块, the plain one with the same word 代码块.
    result = await gallery(["read", "a.md", "--map"]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /\n *5-8 [a-z0-9]{8} │ 可视化块 {2}```gallery\n/);
    assert.match(result.stdout, /\n *10-12 [a-z0-9]{8} │ 可视化块 {2}```gallery\n/);
    assert.match(result.stdout, /\n *14-18 [a-z0-9]{8} │ 代码块 {2}```gallery-card\n/);
    assert.ok(!/代码块 {2}```gallery\n/.test(result.stdout), "no visual block is called a code block");
    // The block as it should be written, the check is quiet of it.
    await fs.writeFile(path.join(notes, "b.md"), "# 周报\n\n```gallery\n<div class=\"a\">18</div>\n```\n");
    result = await gallery(["check", "b.md"]);
    assert.deepEqual(result.stdout.trim().split("\n"), ["OK   b.md", "Checked 1 Markdown file: 1 passed, 0 failed.", "下一步：nothing failed: hand over, briefly (a small edit: a sentence or two)"]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

console.log("Checked what gallery check and gallery read --map say of a Markdown file's visual blocks: named 可视化块, the page's own sanitizer's dropped phrases and bounds as fix lines (in a quote, a list item, a longer fence, CRLF), the ```gallery-card fence and a card's bare tags as notes, no finding for another tool's ```gallery, another language or a card in code, and the commands' lines.");

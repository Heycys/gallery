import { galleryText, openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// 0.5.2 双链's peek (docs/folders.md "Links, peeks and backlinks", "Peeks"): what the card a pointer resting on a link brings up
// shows of its target, read only (src/server/folder-peek.mjs, its route GET /__gallery/folder/peek; a Markdown note's words
// src/server/folder-embeds.mjs snippet). Checked: a Gallery document's words alone (galleryWords: its start, a heading's section, a
// block, a record's place, a block not there; nothing of a script, an event's attribute or a style; a natural page's loose words, a
// to-do's box, a disclosure shut and a card's dialog none, a table's first rows); through a plain folder's runtime a Markdown note
// (from its start with its big title where it is not its name, a heading's section, its inline HTML's script and events none, a
// `%%` of a plain folder kept), a Gallery document (its start cut at 12 blocks, a section, a block, a block not there), a picture
// (its address through the folder's media route), a PDF and a CSV (their facts), a secret's file and a hidden folder's (their names
// alone), one too large (said so, none read), a page of the web, a link to nothing, a question of neither or both; kept until the
// file changes; through a vault's a note as Obsidian's reading view shows it (no comment, no block id's marker), a `^id`'s block, its
// embeds not opened, a note not there (its target said), two of a name (409); across two folders of one library, the other folder's
// document shown by that folder's runtime, its folder's name in its path, and a folder not open its facts alone; nothing written.
// The review's: a picture's alt past the HTML's budget not started; a cloud drive's placeholder, a folder swapped for a link out and
// a hidden folder's Gallery document and CSV opened by their paths: none of their bytes read, no header's title, no size.
// 0.5.2's link addresses: a link from a Gallery document to a block of another this run has not opened yet (its record still
// web-html), with a heading of no id or none: the block found by resolve and the peek alike (it was a 500, or a block not there);
// a plain link to a Markdown heading by GitHub's anchor (user-content-…) found by its anchor, not read as a wikilink's words.

const { createDocumentLibrary } = await import("../../src/server/document-library.mjs");
const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
const { newNativeId } = await import("../../src/core/ids.mjs");
const { PEEK_BLOCKS_MOST, PEEK_HTML_MOST, galleryWords, peekType } = await import("../../src/server/folder-peek.mjs");

const quiet = { warn() {}, info() {}, error() {} };
const DATA = process.env.GALLERY_DATA_DIR;
const KEYS = new Set(["t", "text", "depth", "ordered", "checked"]);
const shape = (blocks) => blocks.every((block) => Object.keys(block).every((key) => KEYS.has(key)) && typeof block.text === "string");

// ---------- a Gallery document's words (pure) ----------
{
  const rich = await fs.readFile(new URL("../fixtures/rich/all-blocks.html", import.meta.url), "utf8");
  const all = galleryWords(rich, { most: 400 });
  assert.ok(shape(all.blocks), `only words: ${JSON.stringify(all.blocks)}`);
  const said = all.blocks.map((block) => block.text).join("\n");
  assert.ok(!said.includes("富文本样例"), "the title none of them (the peek's head says it)");
  assert.deepEqual(all.blocks.slice(0, 3), [{ t: "p", text: "🧭 概括" }, { t: "p", text: "这份样例覆盖每一种内置块，用来检查复制为富文本的输出。" }, { t: "h2", text: "引言" }]);
  assert.ok(all.blocks.some((block) => block.t === "li" && block.text === "更深一层" && block.depth === 2), "a list's items, each its depth");
  assert.ok(all.blocks.some((block) => block.t === "li" && block.text === "从三开始" && block.ordered), "a numbered list's items");
  assert.deepEqual(all.blocks.filter((block) => block.checked !== undefined).map((block) => [block.text, block.checked]), [["已完成的待办", true], ["没做的待办", false]], "a to-do's box");
  assert.ok(all.blocks.some((block) => block.t === "quote" && block.text === "引用的一段话。\n引用的第二段。"), "a quote's paragraphs, a line each");
  assert.ok(all.blocks.some((block) => block.t === "code" && block.text.startsWith("def add(a, b):\n    # 四个空格缩进")), "a code block's lines as written");
  assert.ok(all.blocks.some((block) => block.text === "项目 · 数量 · 说明") && all.blocks.some((block) => block.text === "写样例 · 已完成 · 2"), "a table's rows, a database's too");
  assert.ok(all.blocks.some((block) => block.text === "折叠列表的标题") && !said.includes("折叠里的内容"), "a disclosure shut: its summary alone");
  assert.ok(!said.includes("详情卡片") || said.includes("打开详情卡片看更多"), "a card's dialog none of it");
  assert.ok(!/详情卡片的标题|详情卡片里的一段/.test(said), "a card's dialog none of it");
  for (const never of ["const a = 1", "columns", "名称", "💡", "demo.py", "节点", "脚注的内容"]) assert.ok(!said.includes(never), `none of what the page shows no words of: ${never}`);
  assert.ok(said.includes("书签的标题") && !said.includes("example.com/article"), "a bookmark its title");
  assert.ok(said.includes("左栏") && said.includes("分区里的一段。") && said.includes("第一步 准备材料"), "columns, a section, a flow's steps");

  // From its start: at most 12 blocks, `cut` said; a block, a heading's section, a record's place, a block not there.
  const start = galleryWords(rich);
  assert.equal(start.blocks.length, PEEK_BLOCKS_MOST);
  assert.equal(start.cut, true);
  const section = galleryWords(rich, { block: "intro0001" });
  assert.deepEqual(section.blocks[0], { t: "h2", text: "引言" });
  assert.ok(section.blocks.some((block) => block.text === "居中的一段。"), "the section's paragraphs");
  assert.ok(!section.blocks.some((block) => block.t === "h2" && block.text !== "引言"), "up to a heading of its level");
  assert.equal(section.missing, undefined);
  const gone = galleryWords(rich, { block: "nothing" });
  assert.equal(gone.missing, "block");
  assert.deepEqual(gone.blocks.slice(0, 1), [{ t: "p", text: "🧭 概括" }], "a block not there: its start");

  // Its own words alone: nothing of a script, an event's attribute, a style; a block, a record's place; a heading's section where
  // the page wraps it (a natural page's <section>), a heading of a level below not ending it.
  const page = await galleryText("计划", { body: [
    '<p data-block-id="p1" onclick="steal()" style="color:red">段一 <script>bad()</script><img src="x" onerror="bad()"><b>粗</b></p>',
    '<section><h2 data-block-id="h2a">第一节</h2><p>一节的话</p><h3>小标题</h3><p>小标题下的话</p></section>',
    '<section><h2>第二节</h2><p>二节的话</p></section>',
    '<div class="doc-database" data-block-id="dbtable1"><table><tbody><tr data-row="r1"><td>行一</td></tr></tbody></table></div>',
  ].join("\n") });
  const one = galleryWords(page, { block: "p1" });
  assert.deepEqual(one.blocks, [{ t: "p", text: "段一 粗" }], "a block: its words alone");
  assert.ok(!JSON.stringify(galleryWords(page, { most: 100 })).match(/bad\(|steal|color|onclick|onerror|</), "nothing of what runs, an event's attribute, a style, no tag");
  assert.deepEqual(galleryWords(page, { block: "h2a" }).blocks.map((block) => block.text), ["第一节", "一节的话", "小标题", "小标题下的话"], "a heading's section where it is");
  assert.deepEqual(galleryWords(page, { block: "dbtable1/r1" }).blocks.map((block) => block.text), ["行一"], "a record's place: its database");

  // A natural page: the words of the page outside any element a paragraph; a to-do of boxes; a dialog none.
  const natural = await fs.readFile(new URL("../fixtures/gallery-html/hand-natural.html", import.meta.url), "utf8");
  const read = galleryWords(natural, { most: 200 });
  assert.deepEqual(read.blocks[0], { t: "p", text: "这一页是 Agent 按普通网页写的，没有用 kit 的类名。" });
  assert.deepEqual(read.blocks.filter((block) => block.checked !== undefined).map((block) => block.checked), [true, false, false]);
  assert.ok(!read.blocks.some((block) => block.text.includes("按渠道分别建模")), "its dialog none of it");
  assert.ok(read.blocks.some((block) => block.text === "线下渠道：持平") && read.blocks.some((block) => block.text === "华东略降" && block.depth === 1), "an item's own words, its nested list's items one level in");

  // Long words cut, the whole at most `chars`.
  const long = await galleryText("长", { body: `<p>${"字".repeat(900)}</p>`.repeat(20) });
  const cut = galleryWords(long);
  assert.ok(cut.blocks.every((block) => block.text.length <= 501) && cut.blocks.reduce((sum, block) => sum + block.text.length, 0) <= 6012 && cut.cut);
  assert.equal(peekType("image"), "picture");
  assert.equal(peekType(null), "other");
}

// ---------- through a folder's runtime ----------
const runtimes = new Map();
let open = new Set();
const library = createDocumentLibrary({ folderIds: () => [...runtimes.keys()], runtimeOf: async (id) => runtimes.get(id) ?? null, openOf: (id) => (open.has(id) ? runtimes.get(id) ?? null : null), rootOf: (id) => runtimes.get(id)?.root ?? null, files: sharedFileRegistry(), logger: quiet });
const opened = async (name, files) => {
  const at = await openFolder({ root: path.join(DATA, "peek-folders", name), files, library });
  runtimes.set(at.id, at.runtime);
  open.add(at.id);
  return at;
};

const PLAN = newNativeId();
const planBody = [
  '<h2 data-block-id="sec1">第一节</h2>',
  '<p>段一 <script>bad()</script></p>',
  '<p onclick="x()" style="color:red">段二</p>',
  '<ul class="doc-todo"><li data-checked>做完</li><li>没做</li></ul>',
  '<h2 data-block-id="sec2">第二节</h2>',
  '<p data-block-id="p9">第二节的话</p>',
  ...Array.from({ length: 15 }, (_, index) => `<p>后面第 ${index + 1} 段</p>`),
].join("\n");
const work = await opened("工作", {
  "a.md": "# A\n\n从这里看。\n",
  "b.md": [
    "# B 的标题", "", "开头一段 %%这不是注释%%。", "",
    "## 小节", "", "小节的话 <span onclick=\"x()\" style=\"color: red\">红</span><script>alert(1)</script> [坏](javascript:alert(1))", "",
    "### 子小节", "", "子话。", "",
    "## 别的", "", "最后。", "",
  ].join("\n"),
  "c.md": "# c\n\n名字就是标题。\n",
  "长.md": `# 长\n\n${"很长的一段话。".repeat(2000)}\n`,
  "大.md": `# 大\n\n${"大".repeat(200_000)}\n`,
  "计划.html": await galleryText("季度计划", { nativeId: PLAN, body: planBody }),
  "大.html": await galleryText("大的", { body: `<p>${"字".repeat(200_000)}</p>` }),
  "图.png": "\x89PNG\r\n\x1a\nnot really",
  "资料.pdf": "%PDF-1.4\n%%EOF\n",
  "数据.csv": "名字,数\n甲,1\n",
  ".env": "SECRET=1\n",
  ".藏/x.md": "# 藏\n",
  // The review's: an attribute past the HTML's budget; a cloud drive's placeholder; a folder swapped for a link out; a hidden
  // folder's Gallery document and CSV opened by their paths (records of their own).
  "图注.md": `# 图注\n\n![${"&".repeat(200_000)}](图.png)\n\n后面的话。\n`,
  "云.html": await galleryText("云里的标题", { body: `<p>${"云".repeat(800)}</p>` }),
  "换/秘.html": await galleryText("里面的标题", { body: "<p>里面</p>" }),
  ".藏/秘.html": await galleryText("藏起来的标题", { body: "<p>藏</p>" }),
  ".藏/数.csv": "a,b\n1,2\n",
});
const vault = await opened("库", {
  ".obsidian/app.json": "{}",
  "首页.md": "# 首页\n\n[[笔记]]\n",
  "笔记.md": ["第一段 ^para", "", "%%藏起来%% 看得见", "", "## 小节", "", "小节话 ![[别的]] <span onclick=\"x()\" style=\"color: red\">红</span><script>alert(1)</script> [坏](javascript:alert(1))", "", "## 后面", "", "后面的话", ""].join("\n"),
  "别的.md": "别的话\n",
  "x/同名.md": "x\n",
  "y/同名.md": "y\n",
});
const HOME = newNativeId();
const home = await opened("家", {
  "首页.html": await galleryText("家里", { nativeId: HOME, body: `<p><a class="doc-link-mention" href="../工作/计划.html" data-doc-target="${PLAN}"><span class="doc-link-mention-icon"></span>旧标题</a></p>` }),
});
// Two Gallery documents never opened (their records web-html): one with headings of no id, one with none.
const cold = await opened("未开", {
  "起点.html": await galleryText("起点", { nativeId: newNativeId(), body: '<p data-block-id="p1"><a href="计划.html#b-goal-text">块链接</a></p>' }),
  "计划.html": await galleryText("计划", { nativeId: newNativeId(), body: '<h2 data-block-id="h-a">目标</h2>\n<p data-block-id="b-goal-text">目标的话</p>\n<h3>没有块 id 的小标题</h3>' }),
  "另一篇.html": await galleryText("另一篇", { nativeId: newNativeId(), body: '<p data-block-id="o-1">另一篇的第一段</p>\n<p data-block-id="o-2">另一篇的第二段</p>' }),
  // A Markdown note a link names a heading of by GitHub's anchor, "user-content-" before it (no wikilink: its anchor read first).
  "说明.md": "# 说明\n\n开头。\n\n## Intro Part\n\n介绍的话。\n",
});
const before = new Map();
for (const at of [work, vault, home, cold]) for (const doc of at.runtime.store().list()) before.set(path.join(at.root, doc.path), await fs.readFile(path.join(at.root, doc.path), "utf8"));
try {
  const aId = work.idOf("a.md");
  const planId = work.idOf("计划.html");
  await work.page(planId); // an .html opened: a Gallery document for sure
  await work.page(work.idOf("大.html"));
  await home.page(home.idOf("首页.html"));
  const peek = (at, from, query) => at.get(`/__gallery/folder/peek?from=${from}&${new URLSearchParams(query)}`);

  // A Markdown note: from its start, its big title where it is not its name; a heading's section; what runs none of it.
  const b = await peek(work, aId, { href: "b.md" });
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.deepEqual([b.body.kind, b.body.slug, b.body.title, b.body.format, b.body.path, b.body.parent, b.body.block], ["doc", work.idOf("b.md"), "b", "markdown", "b.md", null, null]);
  assert.ok(b.body.html.startsWith("<h1>B 的标题</h1>") && b.body.html.includes("开头一段") && b.body.html.includes("最后。") && b.body.cut === false, b.body.html);
  assert.ok(b.body.html.includes("%%这不是注释%%"), "a plain folder's %% is words, as its page shows them");
  assert.ok(!/<script|\sonclick=|javascript:/i.test(b.body.html), `nothing that runs (a plain folder's inline HTML its source, as its page shows it): ${b.body.html}`);
  assert.ok(typeof b.body.size === "number" && typeof b.body.mtime === "number");
  const c = await peek(work, aId, { href: "c.md" });
  assert.ok(!c.body.html.includes("<h1>") && c.body.html.includes("名字就是标题"), "a big title that is its name not said again");
  const section = await peek(work, aId, { href: "b.md#小节" });
  assert.ok(section.body.html.startsWith("<h2") && section.body.html.includes("子话。") && !section.body.html.includes("最后。") && !section.body.html.includes("开头一段"), section.body.html);
  assert.ok(section.body.block, "the block it leads to said");
  const long = await peek(work, aId, { href: "长.md" });
  assert.ok(long.body.cut && long.body.html.length <= PEEK_HTML_MOST + 40 && long.body.html.endsWith("…</p>"), `a long note cut, its elements closed: …${long.body.html.slice(-40)}`);
  const large = await peek(work, aId, { href: "大.md" });
  assert.deepEqual([large.status, large.body.kind, large.body.why, large.body.html], [200, "doc", "large", undefined], "one past 512 KB: its facts alone");

  // A Gallery document: its words alone, from its start (12 blocks), a section, a block, a block not there.
  const plan = await peek(work, aId, { href: "计划.html" });
  assert.equal(plan.status, 200, JSON.stringify(plan.body));
  assert.deepEqual([plan.body.kind, plan.body.title, plan.body.format, plan.body.html], ["doc", "季度计划", "gallery-html", undefined]);
  assert.ok(shape(plan.body.blocks) && plan.body.blocks.length === PEEK_BLOCKS_MOST && plan.body.cut, JSON.stringify(plan.body.blocks));
  assert.deepEqual(plan.body.blocks.slice(0, 5), [{ t: "h2", text: "第一节" }, { t: "p", text: "段一" }, { t: "p", text: "段二" }, { t: "li", text: "做完", checked: true }, { t: "li", text: "没做", checked: false }]);
  assert.ok(!JSON.stringify(plan.body).match(/bad\(|onclick|color:red/), "nothing of what runs, an event, a style");
  const second = await peek(work, aId, { href: "计划.html#sec2" });
  assert.deepEqual(second.body.blocks.slice(0, 3).map((block) => block.text), ["第二节", "第二节的话", "后面第 1 段"]);
  assert.deepEqual((await peek(work, aId, { href: "计划.html#p9" })).body.blocks, [{ t: "p", text: "第二节的话" }]);
  const nope = await peek(work, aId, { href: "计划.html#nope" });
  assert.deepEqual([nope.body.anchor, nope.body.block, nope.body.blocks[0].text], ["missing", null, "第一节"], "a block not there: said, its start shown");
  assert.equal((await peek(work, aId, { href: "大.html" })).body.why, "large");

  // A picture, a PDF, a CSV: their facts, a picture's address; a secret's file and a hidden folder's their names alone.
  const picture = await peek(work, aId, { href: "图.png" });
  assert.deepEqual([picture.body.kind, picture.body.type, picture.body.format, picture.body.name, typeof picture.body.size], ["file", "picture", "image", "图.png", "number"]);
  assert.match(picture.body.src, new RegExp(`^/~${work.id}/__gallery/folder/file/${aId}\\?src=`), "through the folder's media route");
  const pdf = await peek(work, aId, { href: "资料.pdf" });
  assert.deepEqual([pdf.body.kind, pdf.body.type, pdf.body.format, pdf.body.src, typeof pdf.body.mtime], ["file", "pdf", "pdf", undefined, "number"]);
  const csv = await peek(work, aId, { href: "数据.csv" });
  assert.deepEqual([csv.body.kind, csv.body.type, csv.body.format, csv.body.slug, csv.body.title], ["file", "data", "csv", work.idOf("数据.csv"), "数据.csv"]);
  const secret = await peek(work, aId, { href: ".env" });
  assert.deepEqual([secret.body.kind, secret.body.why, secret.body.size, secret.body.mtime], ["file", "hidden", undefined, undefined], JSON.stringify(secret.body));
  const hidden = await peek(work, aId, { href: ".藏/x.md" });
  assert.equal(hidden.body.why, "hidden", JSON.stringify(hidden.body));
  assert.ok(!JSON.stringify(hidden.body).includes("# 藏"));
  // A folder of the folder that is a link out of it (a junction): nothing of what it holds, not even its size.
  const outside = path.join(DATA, "peek-outside");
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(outside, "外面.md"), "# 外面的秘密\n");
  await fs.writeFile(path.join(outside, "外面.png"), "picture");
  await fs.symlink(outside, path.join(work.root, "链接"), process.platform === "win32" ? "junction" : "dir");
  for (const href of ["链接/外面.md", "链接/外面.png"]) {
    const out = await peek(work, aId, { href });
    assert.ok(out.status !== 200 || (out.body.size === undefined && out.body.src === undefined && !JSON.stringify(out.body).includes("外面的秘密")), `${href}: ${JSON.stringify(out.body)}`);
  }

  // The review's. A picture's alt of 200,000 "&" (a million characters escaped): not started, the HTML cut within its budget.
  const alt = await peek(work, aId, { href: "图注.md" });
  assert.ok(alt.body.cut && alt.body.html.length <= PEEK_HTML_MOST + 40 && !alt.body.html.includes("&amp;&amp;"), `${alt.body.html.length}: ${alt.body.html.slice(0, 80)}`);
  // A cloud drive's placeholder (more than 1 KB, no block on the disk): no byte of it read, its header's title neither.
  await work.page(work.idOf("云.html"));
  await work.page(work.idOf("换/秘.html"));
  const [stat, readFile] = [fs.stat, fs.readFile];
  const cloudReads = [];
  fs.stat = async (file, ...rest) => {
    const got = await stat(file, ...rest);
    if (String(file).endsWith("云.html")) got.blocks = typeof got.blocks === "bigint" ? 0n : 0;
    return got;
  };
  fs.readFile = async (file, ...rest) => {
    if (String(file).endsWith("云.html")) cloudReads.push(String(file));
    return readFile(file, ...rest);
  };
  try {
    const cloud = await peek(work, aId, { href: "云.html" });
    assert.deepEqual([cloud.status, cloud.body.kind, cloud.body.why, cloud.body.title, cloud.body.blocks, cloudReads.length], [200, "doc", "placeholder", "云", undefined, 0], JSON.stringify(cloud.body));
  } finally {
    [fs.stat, fs.readFile] = [stat, readFile];
  }
  // A folder of its path swapped for a link out (before the watcher's batch): nothing of the file out there, its title neither.
  await fs.mkdir(path.join(DATA, "peek-swapped"), { recursive: true });
  await fs.writeFile(path.join(DATA, "peek-swapped", "秘.html"), await galleryText("外面的秘密标题", { body: "<p>外面的话</p>" }));
  await fs.rename(path.join(work.root, "换"), path.join(DATA, "peek-swapped-away"));
  await fs.symlink(path.join(DATA, "peek-swapped"), path.join(work.root, "换"), process.platform === "win32" ? "junction" : "dir");
  const swapped = await peek(work, aId, { href: "换/秘.html" });
  assert.ok(swapped.status !== 200 || (swapped.body.why === "unreadable" && swapped.body.size === undefined && !JSON.stringify(swapped.body).includes("外面的")), JSON.stringify(swapped.body));
  // A hidden folder's Gallery document and CSV opened by their paths (records of their own): their names alone, none read.
  for (const relative of [".藏/秘.html", ".藏/数.csv"]) assert.equal((await work.post("/__gallery/folder/locate", { path: relative })).status, 200);
  for (const [href, kind] of [[".藏/秘.html", "doc"], [".藏/数.csv", "file"]]) {
    const got = await peek(work, aId, { href });
    assert.deepEqual([got.body.kind, got.body.why, got.body.size, got.body.mtime], [kind, "hidden", undefined, undefined], JSON.stringify(got.body));
    assert.ok(!JSON.stringify(got.body).includes("藏起来的标题"), JSON.stringify(got.body));
  }

  // A page of the web, a link to nothing, a question of neither or both: as resolve says them.
  assert.deepEqual((await peek(work, aId, { href: "https://example.com/x" })).body, { ok: true, kind: "web", href: "https://example.com/x" });
  const missing = await peek(work, aId, { href: "没有.md" });
  assert.deepEqual([missing.status, missing.body.reason], [404, "missing"]);
  assert.equal((await peek(work, aId, {})).status, 400);
  assert.equal((await peek(work, aId, { href: "b.md", wiki: "b" })).status, 400);
  assert.equal((await peek(work, aId, { href: "b.md", target: "x".repeat(65) })).status, 400);
  assert.equal((await peek(work, "nothing", { href: "b.md" })).status, 404, "from no document of the folder (the runtime's rule)");

  // Kept until its file changes: asked again, the note not read again; written, read as it is now.
  const embeds = work.runtime.linkModules().deps.embeds;
  const snippet = embeds.snippet;
  let reads = 0;
  embeds.snippet = (...args) => { reads++; return snippet(...args); };
  try {
    await peek(work, aId, { href: "c.md" });
    assert.equal(reads, 0, "kept: not read again");
    await work.write("c.md", "# c\n\n改过以后的话，长一些。\n");
    const changed = await peek(work, aId, { href: "c.md" });
    assert.equal(reads, 1);
    assert.ok(changed.body.html.includes("改过以后的话"), changed.body.html);
  } finally {
    embeds.snippet = snippet;
  }

  // A vault: a note as Obsidian's reading view shows it, a `^id`'s block, its embeds not opened; a note not there, two of a name.
  const fromVault = vault.idOf("首页.md");
  const note = await peek(vault, fromVault, { wiki: "笔记" });
  assert.equal(note.status, 200, JSON.stringify(note.body));
  assert.ok(note.body.html.includes("第一段") && note.body.html.includes("看得见"), note.body.html);
  assert.ok(!note.body.html.includes("^para") && !note.body.html.includes("藏起来"), `no block id's marker, no comment: ${note.body.html}`);
  assert.ok(note.body.html.includes('data-md-kind="embed"') && !note.body.html.includes("data-ge-embed-part") && !note.body.html.includes("别的话"), "an embed a link, not opened");
  assert.match((await peek(vault, fromVault, { wiki: "笔记#^para" })).body.html, /^<p>第一段\s*<\/p>$/);
  const vaultSection = await peek(vault, fromVault, { wiki: "笔记#小节" });
  assert.ok(vaultSection.body.html.includes("小节话") && !vaultSection.body.html.includes("后面的话"), vaultSection.body.html);
  assert.ok(!/<script|\sonclick=|javascript:/i.test(vaultSection.body.html), `a vault's inline HTML: nothing that runs: ${vaultSection.body.html}`);
  assert.ok(vaultSection.body.html.includes('style="color: red"'), "its colour kept, as an embed keeps it");
  const none = await peek(vault, fromVault, { wiki: "没有的笔记" });
  assert.deepEqual([none.status, none.body.reason, none.body.target], [404, "missing", "没有的笔记"], "a note not there: its target said");
  const two = await peek(vault, fromVault, { wiki: "同名" });
  assert.deepEqual([two.status, two.body.reason], [409, "ambiguous"]);

  // Across two folders of one library: the other folder's document shown by that folder's runtime, its folder's name in its path.
  const fromHome = home.idOf("首页.html");
  const across = await peek(home, fromHome, { href: "../工作/计划.html", target: PLAN });
  assert.equal(across.status, 200, JSON.stringify(across.body));
  assert.deepEqual([across.body.kind, across.body.slug, across.body.folder, across.body.title, across.body.parent], ["doc", planId, work.id, "季度计划", "工作"]);
  assert.deepEqual(across.body.blocks.slice(0, 2), [{ t: "h2", text: "第一节" }, { t: "p", text: "段一" }], "its words, read by its own runtime");
  // A folder not open (none opened for it): its facts alone.
  open.delete(work.id);
  const closed = await peek(home, fromHome, { href: "../工作/计划.html", target: PLAN });
  assert.deepEqual([closed.status, closed.body.kind, closed.body.why, closed.body.blocks, closed.body.folder], [200, "doc", "closed", undefined, work.id], JSON.stringify(closed.body));
  open.add(work.id);

  // A block of a Gallery document this run has not opened yet (0.5.2): its record says web-html, resolve and the peek read it as the
  // Gallery document its first 8 KB say it is: the block found; one not there said so, its start shown.
  const coldFrom = cold.idOf("起点.html");
  assert.equal(cold.runtime.store().recordOf(cold.idOf("计划.html"))?.format, "web-html", "not opened yet: its record web-html");
  const ask = (route, from, query) => cold.get(`/__gallery/folder/${route}?from=${from}&${new URLSearchParams(query)}`);
  for (const [name, block, words] of [["计划.html", "b-goal-text", "目标的话"], ["另一篇.html", "o-2", "另一篇的第二段"]]) {
    const resolved = await ask("resolve", coldFrom, { href: `${name}#${block}` });
    assert.deepEqual([resolved.status, resolved.body?.doc?.id, resolved.body?.block, resolved.body?.anchor], [200, cold.idOf(name), block, undefined], `resolve ${name}#${block}: ${JSON.stringify(resolved.body)}`);
    const peeked = await ask("peek", coldFrom, { href: `${name}#${block}` });
    assert.deepEqual([peeked.status, peeked.body?.block, peeked.body?.blocks?.[0]?.text], [200, block, words], `peek ${name}#${block}: ${JSON.stringify(peeked.body)}`);
    const gone = await ask("resolve", coldFrom, { href: `${name}#不存在` });
    assert.deepEqual([gone.status, gone.body?.block, gone.body?.anchor], [200, null, "missing"], `resolve ${name}#不存在: ${JSON.stringify(gone.body)}`);
    const goneSeen = await ask("peek", coldFrom, { href: `${name}#不存在` });
    assert.deepEqual([goneSeen.status, goneSeen.body?.anchor], [200, "missing"], `peek ${name}#不存在: ${JSON.stringify(goneSeen.body)}`);
  }
  // Asked, not opened: its record web-html still (what was asked found it all the same).
  assert.equal(cold.runtime.store().recordOf(cold.idOf("计划.html"))?.format, "web-html", "the questions opened nothing");
  // A plain link's #fragment to a Markdown heading read as an anchor first (a wikilink's by its words alone): GitHub's
  // user-content-intro-part is the heading Intro Part (052-across-read's anchorIn read every link as a wikilink).
  for (const fragment of ["user-content-intro-part", "intro-part", "Intro Part"]) {
    const resolved = await ask("resolve", coldFrom, { href: `说明.md#${fragment}` });
    assert.deepEqual([resolved.status, resolved.body?.doc?.id, typeof resolved.body?.block, resolved.body?.anchor], [200, cold.idOf("说明.md"), "string", undefined], `resolve 说明.md#${fragment}: ${JSON.stringify(resolved.body)}`);
  }

  // Nothing written.
  for (const [file, text] of before) if (!file.endsWith("c.md") && !file.includes(`${path.sep}换${path.sep}`)) assert.equal(await fs.readFile(file, "utf8"), text, `${file} as it was`);
} finally {
  for (const at of [work, vault, home, cold]) await at.close();
}

console.log("folder-peek: a Gallery document's words alone, a Markdown note as an embed shows it, a picture, a file's facts, hidden and secret files, a vault's note, across folders, kept until a file changes, a block of a Gallery document not opened yet: ok");

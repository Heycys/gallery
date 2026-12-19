import assert from "node:assert/strict";
import { frontDiff, frontHidden, isTitle, lineDiff, linkModel, nodeAt, nodesOf, placeOf, summaryOf } from "../../src/shared/front-matter.mjs";
import { editProperties, frontMatterOf, mergeLines } from "../../src/formats/markdown/properties.mjs";
import { sameData, yamlPlain } from "../../src/formats/markdown/front-matter-write.mjs";
import { frontMatterModel } from "../../src/formats/markdown/front-matter.mjs";
import { view } from "../../src/formats/markdown/index.mjs";
import { shownSource } from "../../src/editor/source.mjs";

// The front matter's property table, its reading and its writing (docs/folders.md "The properties", stage P2d; the
// design's properties-spec.md, 第三节 and 第八节): a YAML front matter read by the `yaml` package into a tree with where
// each key and item stands, a TOML one by hand; each change of the table written into the front matter's own lines
// alone, every other byte of the file as it was (each case below compares the whole file), checked by reading the new
// text back; what the table cannot change exactly refused, nothing written.

const BOM = String.fromCharCode(0xfeff);
const md = (lines, body = "\nText.\n") => `---\n${lines.join("\n")}\n---\n${body}`;
const toml = (lines, body = "\nText.\n") => `+++\n${lines.join("\n")}\n+++\n${body}`;
// The node a path of keys and item numbers names: [line, col].
function at(file, ...path) {
  const model = frontMatterOf(file);
  let members = model.top.members;
  let node = null;
  for (const step of path) {
    node = typeof step === "number" ? members[step] : members.find((member) => member.key === step);
    assert.ok(node, `no ${path.join(" › ")} in ${file}`);
    members = node.box?.members ?? [];
  }
  return [node.line, node.col];
}
// One change written: the new file (asserting it was written), or the refusal's reason (`refused: true`).
function edit(file, op, { refused = false } = {}) {
  const out = editProperties(file, { hash: frontMatterOf(file)?.hash ?? "", ...op });
  if (refused) {
    assert.ok(out.refused, `refused: ${JSON.stringify(op)} gave ${JSON.stringify(out.file)}`);
    return out.refused;
  }
  assert.ok(!out.refused, `${JSON.stringify(op)} refused: ${out.refused}`);
  return out.file;
}

// ---------- the reading ----------
{
  const deploy = md([
    "title: 部署到自己的服务器",
    "layout: doc",
    "outline: [2, 3]",
    "author:",
    "  name: 李四",
    "  link: https://example.com/lisi",
    "prev: false",
    "# 下面几项给搜索引擎和侧栏用",
    "head:",
    "  - - meta",
    "    - name: keywords",
    "      content: 部署, 自托管",
    "  - - link",
    "    - rel: canonical",
    "defaults: &defaults",
    "  sidebar: true",
    "page: *defaults",
    "t: !!str 12",
    "fm: {a: 1, b: 2}",
    "notes: |",
    "  one",
    "  two",
    "cover:",
  ]);
  const model = frontMatterOf(deploy);
  const rows = model.rows.map((row) => (row.kind === "comment" ? `# ${row.text}` : `${row.key} ${row.type}/${row.form}${row.readonly ? ` (${row.readonly})` : ""}`));
  assert.deepEqual(rows, [
    "title text/inline", "layout text/inline", "outline list/flow", "author map/map", "prev bool/inline", "# 下面几项给搜索引擎和侧栏用",
    "head seq/seq", "defaults map/map (anchor)", "page alias/raw (alias)", "t tagged/raw (tag)", "fm raw/raw (flowmap)", "notes text/block", "cover empty/none",
  ], "each key of the top level, a comment's row, what only shows and why");
  assert.equal(model.locked, "");
  assert.ok(isTitle(model.rows[0]) && !isTitle(model.rows[1]), "the title");
  const head = model.rows.find((row) => row.key === "head");
  assert.deepEqual(head.children.map((item) => [item.type, item.children[0].text, item.children[0].inline]), [["seq", "meta", true], ["seq", "link", true]], "a list of lists: each item's first item on its \"- \" line");
  assert.equal(head.children[0].children[1].children[0].key, "name");
  assert.equal(model.rows.find((row) => row.key === "defaults").referenced, true, "an anchor another value names");
  assert.equal(model.rows.find((row) => row.key === "notes").text, "one\ntwo");
  assert.equal(summaryOf(model.rows.find((row) => row.key === "author")), "name 李四 · link https://example.com/lisi");
  assert.deepEqual(model.rows.find((row) => row.key === "outline").items.map((item) => item.text), ["2", "3"]);
  assert.equal(frontMatterOf(md(["a: 1", "a: 2"])).locked, "locked", "a front matter the package refuses only shows");
  assert.equal(frontMatterOf(md(["- a", "- b"])).locked, "locked", "a top level that is no map only shows");
  assert.equal(frontMatterOf("Text.\n"), null, "no front matter");
  // The view: the bar's line, its model, the editor's fixed point.
  const shown = view(deploy, { doc: "doc-abcdefgh" });
  assert.match(shown.text, /<div class="doc-md-front" contenteditable="false" data-md-kind="yaml" data-md="[0-9a-f]{8}" data-md-model="[^"]+" data-more><details><summary><span class="doc-md-line">(?:<span class="doc-md-pair">.*?<\/span><\/span>)+<span class="doc-md-more" hidden><\/span><\/span><\/summary><dl class="doc-md-props">/, "the bar: its line of pairs, +N hidden until the page counts, its list");
  assert.ok(!/<span class="doc-md-k">title<\/span>/.test(shown.frontMatter.bar), "not its title on the line");
  assert.equal(shownSource(shown.text).text, shown.text, "the editor's fixed point");
  const carried = JSON.parse(/data-md-model="([^"]+)"/.exec(shown.text)[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  assert.equal(carried.rows.length, model.rows.length);
  assert.ok(!("valueFrom" in carried.rows[0]) && !("keyFrom" in carried.rows[0]), "the page's model without where its characters are");
  const only = view(md(["title: 更新日志"]), { doc: "doc-abcdefgh" });
  assert.match(only.frontMatter.bar, /<span class="doc-md-k">title<\/span>/, "the title alone: on the line");
  // No property for the table to show (none but the title, no comment): the bar marked empty, which hides it (the page
  // offers 添加属性 beside 添加图标 instead: md-page-top, 2026-12-13); one with a property or a comment never.
  assert.match(only.frontMatter.bar, /^<div class="doc-md-front"[^>]* data-md-empty[ >]/, "the title alone: the bar marked empty");
  assert.match(view("---\n---\n\nText.\n", { doc: "doc-abcdefgh" }).frontMatter.bar, /^<div class="doc-md-front"[^>]* data-md-empty[ >]/, "an empty front matter: marked empty");
  assert.ok(!/data-md-empty/.test(shown.frontMatter.bar), "one with properties: not marked");
  assert.ok(!/data-md-empty/.test(view(md(["# 一行注释"]), { doc: "doc-abcdefgh" }).frontMatter.bar), "a comment's row: not marked");
  assert.ok(!/data-md-empty/.test(view(md(["- a"]), { doc: "doc-abcdefgh" }).frontMatter.bar), "one the table only shows whole (locked): not marked");
}

// ---------- YAML: values ----------
{
  const base = md(["status: 在读 # 读到第三章", "q: 'it'", "d: \"say\"", "n:", "z: ~", "b: True", "date: 2026-11-28"]);
  assert.equal(edit(base, { op: "text", at: at(base, "status"), text: "在读中" }), base.replace("status: 在读 #", "status: 在读中 #"), "a value's words alone, its comment kept");
  assert.equal(edit(base, { op: "text", at: at(base, "q"), text: "it's" }), base.replace("q: 'it'", "q: 'it''s'"), "single quotes kept, ' doubled");
  assert.equal(edit(base, { op: "text", at: at(base, "d"), text: 'say "hi"' }), base.replace('d: "say"', 'd: "say \\"hi\\""'), "double quotes kept, escaped");
  assert.equal(edit(base, { op: "text", at: at(base, "status"), text: "a: b" }), base.replace("status: 在读 #", 'status: "a: b" #'), "words that would read as a map: quoted");
  assert.equal(edit(base, { op: "text", at: at(base, "status"), text: "#tag" }), base.replace("status: 在读 #", 'status: "#tag" #'), "a leading # quoted");
  assert.equal(edit(base, { op: "text", at: at(base, "status"), text: "4" }), base.replace("status: 在读 #", "status: 4 #"), "a number typed: as it is");
  assert.equal(edit(base, { op: "text", at: at(base, "status"), text: "" }), base.replace("status: 在读 #", "status: #"), "cleared: key: (its comment kept)");
  assert.equal(edit(base, { op: "text", at: at(base, "n"), text: "v" }), base.replace("n:\n", "n: v\n"), "a value given to key:");
  assert.equal(edit(base, { op: "text", at: at(base, "z"), text: "v" }), base.replace("z: ~", "z: v"), "~ replaced");
  assert.equal(edit(base, { op: "bool", at: at(base, "b"), on: false }), base.replace("b: True", "b: False"), "a box: the word in its case");
  assert.equal(edit(base, { op: "text", at: at(base, "date"), text: "2026-12-01" }), base.replace("2026-11-28", "2026-12-01"), "a date as typed");
  const block = md(["notes: |", "  one", "  two", "summary: >", "  a", "  b", "next: 1", "plain: one", "  two"]);
  assert.equal(edit(block, { op: "text", at: at(block, "notes"), text: "x\ny\nz" }), block.replace("  one\n  two\n", "  x\n  y\n  z\n"), "a | block: its lines, its indent kept");
  assert.equal(edit(block, { op: "text", at: at(block, "summary"), text: "c d" }), block.replace("  a\n  b\n", "  c d\n"), "a > block: one line");
  assert.equal(edit(block, { op: "text", at: at(block, "notes"), text: "" }), block.replace("notes: |\n  one\n  two\n", "notes:\n"), "a block cleared: key:");
  assert.equal(edit(block, { op: "text", at: at(block, "plain"), text: "three" }), block.replace("plain: one\n  two", "plain: three"), "words over two lines: written on one");
}

// ---------- YAML: keys, lists, rows ----------
{
  const base = md(["tags:", "  - 读书", "  - '设计'", "# between", "aliases: [a, 'b']", "'q k': 1", "empty: []", "last: x"]);
  assert.equal(edit(base, { op: "rename", at: at(base, "last"), name: "first" }), base.replace("last: x", "first: x"), "a key renamed");
  assert.equal(edit(base, { op: "rename", at: at(base, "q k"), name: "r k" }), base.replace("'q k'", "'r k'"), "its quotes kept");
  assert.equal(edit(base, { op: "rename", at: at(base, "last"), name: "a: b" }), base.replace("last: x", '"a: b": x'), "a name that needs quotes gets them");
  assert.equal(edit(base, { op: "rename", at: at(base, "last"), name: "tags" }, { refused: true }), "duplicate", "a name another key has: refused");
  assert.equal(edit(base, { op: "tag-add", at: at(base, "tags"), text: "交互" }), base.replace("  - '设计'\n", "  - '设计'\n  - '交互'\n"), "a tag of a list of lines: a line like the last one, its quotes too");
  assert.equal(edit(base, { op: "tag-add", at: at(base, "aliases"), text: "c" }), base.replace("[a, 'b']", "[a, 'b', c]"), "a tag of [a, b]: written in it, as the first one is quoted");
  assert.equal(edit(base, { op: "tag-add", at: at(base, "aliases"), text: "x, y" }), base.replace("[a, 'b']", "[a, 'b', \"x, y\"]"), "a comma in a tag of [a, b]: quoted");
  assert.equal(edit(base, { op: "tag-remove", at: at(base, "tags"), index: 0 }), base.replace("  - 读书\n", ""), "a tag taken away: its line");
  assert.equal(edit(base, { op: "tag-remove", at: at(base, "aliases"), index: 1 }), base.replace("[a, 'b']", "[a]"), "from [a, b]");
  const one = md(["tags:", "  - x", "k: 1"]);
  assert.equal(edit(one, { op: "tag-remove", at: at(one, "tags"), index: 0 }), md(["tags: []", "k: 1"]), "the last tag away: key: [], still a list");
  const flow = md(["tags: [x]"]);
  assert.equal(edit(flow, { op: "tag-remove", at: at(flow, "tags"), index: 0 }), md(["tags: []"]));
  assert.equal(edit(base, { op: "insert", where: "end", key: "rating", value: "4" }), base.replace("last: x\n", "last: x\nrating: 4\n"), "添加属性: after the last row");
  assert.equal(edit(base, { op: "insert", where: "above", at: at(base, "aliases"), key: "new", value: "" }), base.replace("aliases:", "new:\naliases:"), "in place of a row, it moved down");
  assert.equal(edit(base, { op: "insert", where: "below", at: at(base, "tags"), key: "new", value: "v" }), base.replace("  - '设计'\n", "  - '设计'\nnew: v\n"), "below a key with lines under it: after all of them");
  assert.equal(edit(base, { op: "insert", where: "end", key: "tags", value: "" }, { refused: true }), "duplicate");
  assert.equal(edit(base, { op: "remove", at: at(base, "tags") }), base.replace("tags:\n  - 读书\n  - '设计'\n", ""), "a row deleted: its lines, the comment after it kept");
  assert.equal(edit(base, { op: "remove", at: at(base, "aliases") }), base.replace("aliases: [a, 'b']\n", ""), "the comment before it kept");
}

// ---------- YAML: nesting ----------
{
  const home = md([
    "hero:",
    "  name: Gallery",
    "  actions:",
    "    - theme: brand",
    "      text: 快速开始",
    "    - theme: alt",
    "      text: 在 GitHub 上看",
    "features:",
    "  - title: 普通的 HTML",
    "    link:",
    "      text: 看看",
    "      href: /guide",
    "list:",
    "  - a",
    "  - - meta",
    "    - x",
    "only:",
    "  k: v",
    "single:",
    "  - k: v",
    "x: 1",
  ]);
  assert.equal(edit(home, { op: "text", at: at(home, "hero", "actions", 1, "text"), text: "GitHub" }), home.replace("在 GitHub 上看", "GitHub"), "a value three levels down");
  assert.equal(edit(home, { op: "text", at: at(home, "features", 0, "link", "href"), text: "/x" }), home.replace("href: /guide", "href: /x"), "four levels down");
  assert.equal(edit(home, { op: "rename", at: at(home, "hero", "actions", 0, "text"), name: "label" }), home.replace("      text: 快速开始", "      label: 快速开始"), "a key down there renamed");
  assert.equal(edit(home, { op: "insert", where: "above", at: at(home, "hero", "actions", 0, "theme"), key: "kind", value: "x" }), home.replace("    - theme: brand\n", "    - kind: x\n      theme: brand\n"), "above an item's first key: the new one takes its \"- \"");
  assert.equal(edit(home, { op: "remove", at: at(home, "hero", "actions", 0, "theme") }), home.replace("    - theme: brand\n      text: 快速开始\n", "    - text: 快速开始\n"), "an item's first key deleted: the next one takes its \"- \"");
  assert.equal(edit(home, { op: "remove", at: at(home, "only", "k") }), home.replace("only:\n  k: v\n", "only:\n"), "the last key of a map deleted: its key empty");
  assert.equal(edit(home, { op: "remove", at: at(home, "single", 0, "k") }), home.replace("single:\n  - k: v\n", "single: []\n"), "the only key of the only item: the item goes, the list empty");
  assert.equal(edit(home, { op: "insert", where: "item", at: at(home, "hero", "actions", 0), key: "theme", value: "new" }), home.replace("      text: 快速开始\n", "      text: 快速开始\n    - theme: new\n"), "在下面加一项 in a list of maps: - first key:");
  assert.equal(edit(home, { op: "remove", at: at(home, "hero", "actions", 1) }), home.replace("    - theme: alt\n      text: 在 GitHub 上看\n", ""), "删除第 2 项: its lines");
  assert.equal(edit(home, { op: "insert", where: "below", at: at(home, "hero", "actions", 0, "text"), key: "link", value: "/a" }), home.replace("      text: 快速开始\n", "      text: 快速开始\n      link: /a\n"), "a key below in an item: its indent");
  assert.equal(edit(home, { op: "text", at: at(home, "list", 1, 0), text: "link" }), home.replace("  - - meta", "  - - link"), "an item of a list in a list");
  assert.equal(edit(home, { op: "remove", at: at(home, "list", 1, 0) }), home.replace("  - - meta\n    - x\n", "  - - x\n"), "its first item deleted: the next takes its \"- \"");
  assert.equal(edit(home, { op: "insert", where: "below", at: at(home, "list", 0), value: "b" }), home.replace("  - a\n", "  - a\n  - b\n"), "an item of plain values after one");
}

// ---------- YAML: what only shows ----------
{
  const anchors = md(["defaults: &defaults", "  sidebar: true", "page: *defaults", "t: !!str 12", "fm: {a: 1}", "x: 1"]);
  assert.equal(edit(anchors, { op: "bool", at: at(anchors, "defaults", "sidebar"), on: false }, { refused: true }), "readonly", "a value in an anchor: refused");
  assert.equal(edit(anchors, { op: "text", at: at(anchors, "page"), text: "x" }, { refused: true }), "readonly", "a reference");
  assert.equal(edit(anchors, { op: "text", at: at(anchors, "t"), text: "13" }, { refused: true }), "readonly", "a type tag");
  assert.equal(edit(anchors, { op: "text", at: at(anchors, "fm"), text: "x" }, { refused: true }), "readonly", "a map on one line");
  assert.equal(edit(anchors, { op: "remove", at: at(anchors, "defaults") }, { refused: true }), "referenced", "an anchor referred to is never deleted");
  assert.equal(edit(anchors, { op: "rename", at: at(anchors, "defaults"), name: "base" }), anchors.replace("defaults: &defaults", "base: &defaults"), "its key renamed");
  assert.equal(edit(anchors, { op: "remove", at: at(anchors, "page") }), anchors.replace("page: *defaults\n", ""), "the reference deleted");
  assert.equal(edit(md(["a: 1", "a: 2"]), { op: "text", at: [0, 0], text: "3" }, { refused: true }), "readonly", "a front matter that only shows");
}

// ---------- line endings, the BOM, the hash ----------
{
  const crlf = `${BOM}---\r\ntags:\r\n  - a\r\nk: v\r\n---\r\n\r\nBody.\r\n`;
  assert.equal(edit(crlf, { op: "tag-add", at: at(crlf, "tags"), text: "b" }), `${BOM}---\r\ntags:\r\n  - a\r\n  - b\r\nk: v\r\n---\r\n\r\nBody.\r\n`, "a CRLF file's endings and BOM kept, the new line ending as they do");
  assert.equal(edit(crlf, { op: "insert", where: "end", key: "m", value: "1" }), `${BOM}---\r\ntags:\r\n  - a\r\nk: v\r\nm: 1\r\n---\r\n\r\nBody.\r\n`);
  const plain = md(["k: v"]);
  assert.equal(editProperties(plain, { hash: "0000000000000000", op: "text", at: [0, 0], text: "w" }).refused, "changed", "a front matter not the one the page saw: refused");
  assert.equal(editProperties(plain, { hash: frontMatterOf(plain).hash, op: "text", at: [0, 0], text: "v" }).file, plain, "no change: the file as it is");
}

// ---------- no front matter: the first property ----------
{
  assert.equal(edit("# Title\n\nBody.\n", { op: "insert", where: "end", key: "tags", value: "a" }), "---\ntags: a\n---\n# Title\n\nBody.\n", "the first property: a front matter at the file's start");
  assert.equal(edit(`${BOM}Body.\r\n`, { op: "insert", where: "end", key: "k", value: "" }), `${BOM}---\r\nk:\r\n---\r\nBody.\r\n`, "after the BOM, in the file's line endings");
  assert.equal(edit("Body.\n", { op: "text", at: [0, 0], text: "x" }, { refused: true }), "missing", "nothing else to change in a file with none");
  assert.equal(edit("---\n---\n\nText.\n", { op: "insert", where: "end", key: "k", value: "v" }), "---\nk: v\n---\n\nText.\n", "an empty front matter given its first key");
  assert.equal(edit(md([], "\nText.\n"), { op: "insert", where: "end", key: "k", value: "v" }), "---\nk: v\n\n---\n\nText.\n", "a blank line in it kept");
}

// ---------- the last property deleted: no front matter left (md-page-top, 2026-12-13: as Obsidian does) ----------
{
  // Nothing left between the fences (no key, no comment): the front matter goes with the line ending after it, the rest of
  // the file byte for byte as it was; its answer an empty model (hash ""), the front matter's source before and "" after.
  const one = md(["status: 草稿"], "\n# 删光\n\n正文。\n");
  const out = editProperties(one, { hash: frontMatterOf(one).hash, op: "remove", at: at(one, "status") });
  assert.equal(out.file, "\n# 删光\n\n正文。\n", "the last property deleted: no front matter left, the text after it as it was");
  assert.deepEqual([out.model.hash, out.model.rows.length, out.front], ["", 0, { before: "---\nstatus: 草稿\n---", after: "" }], "answered an empty model, the source before and none after");
  assert.equal(out.delta, out.file.length - one.length, "the text after it moved back by the front matter and its line ending");
  const undo = editProperties(out.file, { hash: "", op: "restore", from: out.front.after, to: out.front.before });
  assert.equal(undo.file, one, "undone: the front matter back, byte for byte");
  assert.equal(edit(`${BOM}---\r\nk: v\r\n---\r\nBody.\r\n`, { op: "remove", at: [0, 0] }), `${BOM}Body.\r\n`, "CRLF and a BOM: the BOM kept");
  assert.equal(edit(md(["k: v", "", ""]), { op: "remove", at: [0, 0] }), "\nText.\n", "blank lines alone left: gone too");
  assert.equal(edit(toml(["k = 1"]), { op: "remove", at: [0, 0] }), "\nText.\n", "TOML the same");
  assert.equal(edit(md(["title: 笔记", "k: v"]), { op: "remove", at: at(md(["title: 笔记", "k: v"]), "k") }), md(["title: 笔记"]), "the title left: kept (the big title is it)");
  assert.equal(edit(md(["# 注释", "k: v"]), { op: "remove", at: at(md(["# 注释", "k: v"]), "k") }), md(["# 注释"]), "a comment left: kept");
  const nested = md(["k:", "  a: 1"]);
  assert.equal(edit(nested, { op: "remove", at: at(nested, "k", "a") }), md(["k:"]), "the last key of a map below the top: its owner's value empty, as before");
}

// ---------- TOML ----------
{
  const blog = toml([
    'title = "我们为什么把编辑器重写了一遍"',
    "date = 2026-11-30T09:00:00+08:00",
    "draft = true",
    "weight = 3",
    "layout = 'post'",
    'tags = ["编辑器", "性能"]',
    "",
    "[params]",
    "toc = true",
    'cover = "images/editor.png"',
    "",
    "[[menu]]",
    'name = "a"',
    "[[menu]]",
    'name = "b"',
    'long = """',
    "x",
    '"""',
  ]);
  const model = frontMatterOf(blog);
  assert.deepEqual(model.rows.map((row) => `${row.key} ${row.type}/${row.form}`), ["title text/inline", "date text/inline", "draft bool/inline", "weight text/inline", "layout text/inline", "tags list/flow", "params map/table", "menu seq/tomlArray"]);
  assert.equal(edit(blog, { op: "text", at: at(blog, "layout"), text: "doc" }), blog.replace("layout = 'post'", "layout = 'doc'"), "a single-quoted string stays so");
  assert.equal(edit(blog, { op: "text", at: at(blog, "weight"), text: "5" }), blog.replace("weight = 3", "weight = 5"), "a number stays bare");
  assert.equal(edit(blog, { op: "text", at: at(blog, "weight"), text: "high" }), blog.replace("weight = 3", 'weight = "high"'), "words in place of a number: quoted");
  assert.equal(edit(blog, { op: "text", at: at(blog, "title"), text: "" }), blog.replace('title = "我们为什么把编辑器重写了一遍"', 'title = ""'), "cleared: \"\"");
  assert.equal(edit(blog, { op: "bool", at: at(blog, "draft"), on: false }), blog.replace("draft = true", "draft = false"));
  assert.equal(edit(blog, { op: "tag-add", at: at(blog, "tags"), text: "contenteditable" }), blog.replace('["编辑器", "性能"]', '["编辑器", "性能", "contenteditable"]'), "an array: written again, its quotes");
  assert.equal(edit(blog, { op: "tag-remove", at: at(blog, "tags"), index: 0 }), blog.replace('["编辑器", "性能"]', '["性能"]'));
  assert.equal(edit(blog, { op: "rename", at: at(blog, "params"), name: "extra" }), blog.replace("[params]", "[extra]"), "a table's name");
  assert.equal(edit(blog, { op: "rename", at: at(blog, "weight"), name: "排序" }), blog.replace("weight = 3", '"排序" = 3'), "a key that needs quotes");
  assert.equal(edit(blog, { op: "insert", where: "end", key: "slug", value: "rewrite" }), blog.replace('tags = ["编辑器", "性能"]\n', 'tags = ["编辑器", "性能"]\nslug = "rewrite"\n'), "添加属性: before the first table, past the blank line");
  assert.equal(edit(blog, { op: "insert", where: "below", at: at(blog, "params", "toc"), key: "math", value: "true" }), blog.replace("toc = true\n", "toc = true\nmath = true\n"), "in a table");
  assert.equal(edit(blog, { op: "remove", at: at(blog, "params", "cover") }), blog.replace('cover = "images/editor.png"\n', ""), "a key deleted: its line");
  assert.equal(edit(blog, { op: "remove", at: at(blog, "params") }), blog.replace('[params]\ntoc = true\ncover = "images/editor.png"\n', ""), "a table deleted: its header to its last key");
  assert.equal(edit(blog, { op: "insert", where: "item", at: at(blog, "menu", 0), key: "name", value: "c" }), blog.replace('name = "a"\n', 'name = "a"\n[[menu]]\nname = "c"\n'), "an item of an array of tables after one");
  assert.equal(edit(blog, { op: "remove", at: at(blog, "menu", 0) }), blog.replace('[[menu]]\nname = "a"\n', ""), "one taken away");
  assert.equal(edit(blog, { op: "text", at: at(blog, "menu", 1, "long"), text: "y" }, { refused: true }), "readonly", "a string over lines only shows");
}

// ---------- the check, the places ----------
{
  assert.ok(yamlPlain("中文") && yamlPlain("[a, b]") && !yamlPlain("a: b") && !yamlPlain("- a") && !yamlPlain("@x") && !yamlPlain(" a"));
  assert.ok(sameData(new Map([["a", [1, "x"]]]), new Map([["a", [1, "x"]]])) && !sameData(new Map([["a", 1], ["b", 2]]), new Map([["b", 2], ["a", 1]])), "data compared in order");
  const file = md(["a: 1", "b:", "  - x: 1", "    y: 2"]);
  const model = frontMatterOf(file);
  const y = nodeAt(model, ...at(file, "b", 0, "y"));
  assert.deepEqual(placeOf(model, y, "below"), { kind: "entry", col: 4, parentRef: { line: 2, at: 2 }, line: 4 });
  assert.equal([...nodesOf(model)].length, 5);
}

// ---------- stage P2f: an undo put back (restore), three ways ----------
{
  const file = md(["title: 笔记", "status: 在读", "rating: 4", "tags:", "  - a"], "\n# 正文\n\n一段。\n");
  const source = (text) => text.slice(0, text.indexOf("\n---", 3) + 4);
  const out = editProperties(file, { hash: frontMatterOf(file).hash, op: "text", at: at(file, "status"), text: "读完" });
  assert.deepEqual(out.front, { before: source(file), after: source(out.file) }, "a change answers the front matter's source before and after it");
  const undo = (now, from, to, extra = {}) => editProperties(now, { hash: frontMatterOf(now)?.hash ?? "", op: "restore", from, to, ...extra });
  assert.equal(undo(out.file, out.front.after, out.front.before).file, file, "undone: the file byte for byte as it was");
  assert.equal(undo(out.file, out.front.after, out.front.before, { hash: "x" }).refused, "changed", "the hash the page saw checked");
  // Someone else changed another line since: both kept; the same line: refused (clash), nothing written.
  const other = out.file.replace("rating: 4", "rating: 5");
  assert.equal(undo(other, out.front.after, out.front.before).file, file.replace("rating: 4", "rating: 5"), "another property changed since: merged");
  const same = out.file.replace("status: 读完", "status: 弃读");
  assert.equal(undo(same, out.front.after, out.front.before).refused, "clash", "the same property changed since: a clash");
  // The review's baseline takes the reader's change whatever its hash (trusted), the reader's lines where both changed.
  const trusted = editProperties(same, { op: "restore", from: out.front.before, to: out.front.after }, { trusted: true });
  assert.equal(trusted.file, out.file, "trusted: the reader's line where both changed it");
  // The first property of a file with none, undone and redone: the file as it was, then again.
  const bare = "# 标题\n\n正文。\n";
  const first = editProperties(bare, { hash: "", op: "insert", where: "end", at: null, key: "tags", value: "x" });
  const gone = undo(first.file, first.front.after, first.front.before);
  assert.equal(gone.file, bare, "the first property undone: no front matter, the line after it gone too");
  assert.equal(undo(gone.file, first.front.before, first.front.after).file, first.file, "redone");
  // CRLF kept.
  const crlf = file.replace(/\n/g, "\r\n");
  const removed = editProperties(crlf, { hash: frontMatterOf(crlf).hash, op: "remove", at: at(crlf, "rating") });
  assert.equal(undo(removed.file, removed.front.after, removed.front.before).file, crlf, "a CRLF file's row put back as it was");
  assert.equal(undo(file, source(file), "not a front matter").refused, "op", "only a front matter's source put back");
  assert.equal(mergeLines("a\nb\nc\n", "a\nB\nc\n", "a\nb\nC\n"), "a\nB\nC\n");
  assert.equal(mergeLines("a\nb\n", "a\nX\n", "a\nY\n"), null, "the same line: no merge");
  assert.equal(mergeLines("a\nb\n", "a\nX\n", "a\nX\n"), "a\nX\n", "the same change on both sides: one");
  assert.equal(mergeLines("a\nb\n", "a\nX\n", "a\nY\n", { mineWins: true }), "a\nX\n", "mine wins where both changed");
  assert.deepEqual([...lineDiff(["a", "b", "c"], ["a", "c", "d"]).gone], [1]);
}

// ---------- stage P2f: what someone else changed, as the property table marks it ----------
{
  const source = (lines) => `---\n${lines.join("\n")}\n---`;
  const model = (lines) => linkModel(frontMatterModel("yaml", source(lines)));
  const base = ["title: 笔记", "status: 在读", "rating: 4", "tags:", "  - a", "  - b", "hero:", "  name: G", "  text: hi", "# 一行注释"];
  const look = (lines) => {
    const diff = frontDiff(model(base), model(lines));
    return { marks: Object.fromEntries([...diff.marks].map(([key, mark]) => [JSON.parse(key).join("."), mark.kind])), removed: diff.removed.map((gone) => gone.node.key), counts: diff.counts, hidden: frontHidden(source(base), source(lines), model(base), model(lines), diff) };
  };
  const swap = (from, to) => base.map((line) => (line === from ? to : line)).filter((line) => line !== null);
  assert.deepEqual(look(swap("status: 在读", "status: 读完")), { marks: { status: "changed" }, removed: [], counts: { added: 0, changed: 1, removed: 0 }, hidden: false }, "a value changed");
  assert.deepEqual(look(swap("rating: 4", null)), { marks: {}, removed: ["rating"], counts: { added: 0, changed: 0, removed: 1 }, hidden: false }, "a row taken out");
  assert.deepEqual(look([...base, "new: x"]).marks, { new: "added" }, "a row added");
  assert.deepEqual(look(swap("rating: 4", "score: 4")).marks, { score: "changed" }, "a key renamed, its value the same: changed");
  assert.deepEqual(look(swap("  - b", "  - c")).marks, { tags: "changed" }, "a tag changed");
  assert.deepEqual(look(swap("  text: hi", "  text: hello")).marks, { "hero.text": "changed", hero: "inner" }, "a value two levels down, its key marked for when it is folded");
  assert.equal(look(swap("# 一行注释", "# 另一行注释")).hidden, true, "a comment changed: shows nowhere the table marks");
  assert.equal(look(swap("status: 在读", "status: '在读'")).hidden, true, "another quote, the value the same: hidden");
  const titled = look(swap("title: 笔记", "title: 新笔记"));
  assert.deepEqual([titled.counts, titled.hidden], [{ added: 0, changed: 0, removed: 0 }, false], "the title: the big title's, no row of the table");
  assert.equal(frontHidden("", source(["a: 1"]), null, model(["a: 1"])), false, "a front matter come with a row");
  assert.equal(frontHidden("", "---\n---", null, linkModel({ kind: "yaml", hash: "", locked: "", addAt: 0, rows: [] })), true, "an empty one: nothing to mark");
}

console.log("Checked the front matter's property table: a YAML front matter read with where each key and item stands (a list of lists, a comment's row, what only shows and why, the title), the bar's line and model in the view at the editor's fixed point; each change written into the front matter's lines alone with the rest of the file byte for byte (values in their quotes, blocks, keys, tags in [a, b] and in lines, rows above, below and at the end, nesting four levels down, a \"- \" handed over, the last of a box), what only shows refused, CRLF and a BOM kept, a front matter changed meanwhile refused, the first property of a file with none, the last one deleted taking the front matter with it (an undo putting it back) and a bar with no property marked empty, TOML's values, arrays, tables and arrays of tables; the check by reading the text back; stage P2f: a change answering its front matter's source before and after, an undo putting it back byte for byte, three ways against another property changed since (the same one a clash, the review's trusted replay the reader's), the first property undone and redone, CRLF; what someone else changed as the table marks it (a value, a row taken out and added, a key renamed, a tag, a value two levels down) and what of it is hidden (a comment, another quote; the title the big title's).");

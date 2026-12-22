import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { captureLayout, newAtom, newHost, prepareBlock } from "../../src/editor/page/core.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";
import { put, view } from "../../src/formats/markdown/index.mjs";
import markdownComponent from "../../src/editor/components/markdown/index.mjs";
import { subpageLink, wikiAtom, wikiInside } from "../../src/server/subpage-link.mjs";
import { wikiLabel, wikiParts, wikiSource } from "../../src/shared/wikilinks.mjs";

// The wikilinks and embeds a vault's Markdown page makes (052-wiki-write; docs/folders.md "The dialect", "Wikilinks the page
// writes"): each shape's atom made by the server (subpage-link.mjs wikiAtom: the view's own drawing of its source), put into the
// real page (jsdom, as the menu puts one: an atom of its own, its source the server's markup) and written by the real engine (put):
// the file gets that source alone, every other byte as it was, and its view draws the very atom put in, byte for byte. In a table's
// cell an alias's bar `\|`. Refused: an atom whose hash is not its source's (words changed, a hash made up), a folder of no
// wikilinks, nothing to name. The commit's check of the page's markup (the Markdown component's `atoms`), wikiInside's "shortest
// name", and wikiAtom null for a source the view reads otherwise.

const seal = (source) => hashOf(`test:${source}`);
const VAULT = { wikilinks: true, obsidian: true };
let last = null;
function studio(md, dialect = VAULT) {
  last?.window?.close();
  const options = { doc: "abcd1234", name: "笔记.md", ...(dialect ? { dialect } : {}) };
  const state = { md, removed: new Map(), options };
  last = state;
  state.view = view(md, options);
  const { html, map } = instrument(state.view.text);
  state.window = new JSDOM(html).window;
  const { document } = state.window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  state.document = document;
  state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
  state.host = (words) => [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(words));
  state.commit = () => {
    const built = state.commits.build();
    assert.ok(built, "something to commit");
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.view.text, seal });
    // The commit's check of the page's markup (source/checks.mjs: an atom no component makes) holds the block: a conflict.
    const held = receipt.texts.find((text) => text.status === "conflict");
    if (held) return { refused: `held: ${held.reason}` };
    return put(state.md, state.view, receipt.text, { removed: state.removed });
  };
  // A commit that may be refused: by the commit's check (the block held, or it throws) or by the writer and its check (put's
  // `refused`).
  state.tryCommit = () => {
    try {
      return state.commit();
    } catch (error) {
      return { refused: error.message };
    }
  };
  return state;
}
// The chip the page puts in for the server's `atom` (as the menu and links/subpage.mjs do: an atom of its own, its source the
// markup; what it shows the page's, never written).
const chip = (document, atom) => newAtom(document, atom, [document.createTextNode("·")]);
// `node` put `offset` characters into the first text node holding `words` (in the block holding them, in a format too).
const putInto = (s, words, offset, node) => {
  const walker = s.document.createTreeWalker(s.host(words), 4);
  let text = null;
  while (!text && walker.nextNode()) if (walker.currentNode.data.includes(words) && !walker.currentNode.parentElement.closest("[data-ge-atom], .doc-md-atom")) text = walker.currentNode;
  const range = s.document.createRange();
  range.setStart(text, offset);
  range.insertNode(node);
};
// `node` alone in a new paragraph after the block holding `words`.
const below = (s, words, node) => {
  const paragraph = newHost(s.document, "paragraph");
  paragraph.append(node);
  s.host(words).after(paragraph);
};
// The wikilink and embed atoms of a file's view, as it draws them.
const atomsOf = (md, dialect = VAULT) => [...view(md, { doc: "abcd1234", name: "笔记.md", dialect }).text.matchAll(/<span class="doc-md-atom" data-md-kind="(?:wikilink|embed)"[^>]*>(?:[^<]|<img [^>]*>)*<\/span>/g)].map((found) => found[0]);
const madeAtom = (html) => markdownComponent.atoms.some((pattern) => pattern.test(html));

const FILE = "# 笔记\n\n正文\n";

// ---------- each shape, in the words and alone, read back the same ----------
const SHAPES = [
  [{ inside: "a" }, "[[a]]"],
  [{ inside: "a", alias: "别名" }, "[[a|别名]]"],
  [{ inside: "a#小节" }, "[[a#小节]]"],
  [{ inside: "a#小节#子节" }, "[[a#小节#子节]]"],
  [{ inside: "a#^id" }, "[[a#^id]]"],
  [{ inside: "#小节" }, "[[#小节]]"],
  [{ inside: "资料.pdf" }, "[[资料.pdf]]"],
  [{ inside: "文件夹/a" }, "[[文件夹/a]]"],
  [{ inside: "文件夹/a#小节", alias: "那一节" }, "[[文件夹/a#小节|那一节]]"],
  [{ inside: "会议 记录 & 纪要", alias: "甲 & 乙 > 丙 \"引号\"" }, "[[会议 记录 & 纪要|甲 & 乙 > 丙 \"引号\"]]"],
  [{ inside: "a", alias: "b|c" }, "[[a|b|c]]"],
  [{ inside: "a#小节", alias: "a > 小节" }, "[[a#小节]]"], // an alias the view would show anyway: none written
  [{ inside: "a", embed: true }, "![[a]]"],
  [{ inside: "a#小节", embed: true }, "![[a#小节]]"],
  [{ inside: "a", alias: "看这里", embed: true }, "![[a|看这里]]"],
  [{ inside: "图.png", embed: true }, "![[图.png]]"],
  [{ inside: "图.png", alias: "说明", embed: true }, "![[图.png|说明]]"],
  [{ inside: "图.png", alias: "60x40", embed: true }, "![[图.png|60x40]]"],
];
for (const [spec, source] of SHAPES) {
  const atom = wikiAtom(spec);
  assert.ok(atom, `${source}: wikiAtom makes one`);
  assert.deepEqual(atomsOf(`x${source}x\n`), [atom], `${source}: wikiAtom is the view's markup of it`);
  assert.ok(madeAtom(atom), `${source}: the commit's check takes it (MADE_ATOMS)`);
  // In the words, where the caret was.
  {
    const s = studio(FILE);
    putInto(s, "正文", 1, chip(s.document, atom));
    const out = s.commit();
    assert.ok(!out.refused, `${source} in the words: ${JSON.stringify(out.refused)}`);
    assert.equal(out.file, `# 笔记\n\n正${source}文\n`, `${source} in the words: its source alone more`);
    assert.deepEqual(atomsOf(out.file), [atom], `${source} in the words: read back the very atom`);
  }
  // Alone in a new paragraph (a picture's embed alone is a picture block: below).
  if (/\.png/.test(source)) continue;
  {
    const s = studio(FILE);
    below(s, "正文", chip(s.document, atom));
    const out = s.commit();
    assert.ok(!out.refused, `${source} alone: ${JSON.stringify(out.refused)}`);
    assert.equal(out.file, `${FILE}\n${source}\n`, `${source} alone: one paragraph more`);
    assert.deepEqual(atomsOf(out.file), [atom], `${source} alone: read back the very atom`);
  }
}

// In a list's item, a quote, a heading below the title, emphasis: the source there alone.
for (const [md, words, expected] of [
  ["- 甲\n- 乙\n", "乙", "- 甲\n- 乙[[a#小节|别名]]\n"],
  ["> 引用\n", "引用", "> 引用[[a#小节|别名]]\n"],
  ["# 笔记\n\n## 二级\n", "二级", "# 笔记\n\n## 二级[[a#小节|别名]]\n"],
  ["# 笔记\n\n**粗体**\n", "粗体", "# 笔记\n\n**粗体[[a#小节|别名]]**\n"],
]) {
  const atom = wikiAtom({ inside: "a#小节", alias: "别名" });
  const s = studio(md);
  putInto(s, words, words.length, chip(s.document, atom));
  const out = s.commit();
  assert.ok(!out.refused, `${JSON.stringify(md)}: ${JSON.stringify(out.refused)}`);
  assert.equal(out.file, expected, `${JSON.stringify(md)}: the source there alone`);
  assert.deepEqual(atomsOf(out.file), [atom], `${JSON.stringify(md)}: read back the very atom`);
}

// After words in the paragraph, at its end, beside an atom of the file's: the rest as it was.
{
  const md = "# 笔记\n\n见 [[旧的]] 和\n";
  const s = studio(md);
  const atom = wikiAtom({ inside: "新的#一节", alias: "新" });
  putInto(s, "和", " 和".length, chip(s.document, atom));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, "# 笔记\n\n见 [[旧的]] 和[[新的#一节|新]]\n", "after the words, the file's wikilink as written");
  assert.deepEqual(atomsOf(out.file), [atomsOf(md)[0], atom], "both read back");
}

// ---------- a table's cell ----------
{
  const md = "# 笔记\n\n| 名 | 链 |\n| --- | --- |\n| 甲 | 乙 |\n";
  const atom = wikiAtom({ inside: "a#小节", alias: "别名", cell: true });
  assert.ok(atom, "a cell's alias made");
  assert.deepEqual(atomsOf("| x |\n| --- |\n| x[[a#小节\\|别名]]x |\n"), [atom], "the view's markup of [[a#小节\\|别名]] in a cell");
  assert.ok(madeAtom(atom), "the commit's check takes a cell's");
  const s = studio(md);
  putInto(s, "乙", 1, chip(s.document, atom));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, "# 笔记\n\n| 名 | 链 |\n| --- | --- |\n| 甲 | 乙[[a#小节\\|别名]] |\n", "its bar \\| in the cell");
  assert.deepEqual(atomsOf(out.file), [atom], "read back the very atom");
}
{
  // One of no alias needs no cell's: the same source in a cell or not.
  const md = "| 名 |\n| --- |\n| 乙 |\n";
  const atom = wikiAtom({ inside: "a#小节" });
  assert.equal(wikiAtom({ inside: "a#小节", cell: true }), atom, "no bar: one atom");
  const s = studio(md);
  putInto(s, "乙", 1, chip(s.document, atom));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, "| 名 |\n| --- |\n| 乙[[a#小节]] |\n");
}
{
  // An alias made for no cell put into one: its hash the bare bar's, which the view of a cell never draws: refused.
  const md = "| 名 |\n| --- |\n| 乙 |\n";
  const s = studio(md);
  putInto(s, "乙", 1, chip(s.document, wikiAtom({ inside: "a", alias: "别名" })));
  const out = s.tryCommit();
  assert.ok(out.refused, `an alias of no cell's refused in a cell (${JSON.stringify(out.file ?? null)})`);
}
{
  // A cell's alias put out of the cell: `\|` reads back the same there.
  const atom = wikiAtom({ inside: "a", alias: "别名", cell: true });
  const s = studio(FILE);
  putInto(s, "正文", 1, chip(s.document, atom));
  const out = s.commit();
  assert.ok(!out.refused, JSON.stringify(out.refused));
  assert.equal(out.file, "# 笔记\n\n正[[a\\|别名]]文\n", "written as made");
  assert.deepEqual(atomsOf(out.file), [atom], "read back the very atom");
}

// ---------- of another note's, pasted: the source its hash says ----------
for (const source of ["[[a|a]]", "[[a#小节|a > 小节]]", "![[图.png|60|说明]]", "![[图.png|图.png]]", "![[图.png|说明|60x40]]"]) {
  const [atom] = atomsOf(`x${source}x\n`);
  assert.ok(atom && madeAtom(atom), `${source}: the commit's check takes it`);
  const s = studio(FILE);
  putInto(s, "正文", 1, chip(s.document, atom));
  const out = s.commit();
  assert.ok(!out.refused, `${source}: ${JSON.stringify(out.refused)}`);
  assert.equal(out.file, `# 笔记\n\n正${source}文\n`, `${source}: as the other note wrote it`);
}

// ---------- refused ----------
const refusedIn = (md, atom, dialect = VAULT, how = "words") => {
  const s = studio(md, dialect);
  if (how === "alone") below(s, "正文", chip(s.document, atom));
  else putInto(s, "正文", 1, chip(s.document, atom));
  const out = s.tryCommit();
  return out.refused ? out : assert.fail(`not refused: ${JSON.stringify(out.file)}`);
};
{
  const atom = wikiAtom({ inside: "a", alias: "别名" });
  refusedIn(FILE, atom.replace(/data-md="[0-9a-f]{8}"/, 'data-md="00000000"'));
  refusedIn(FILE, atom.replace(">别名<", ">别人<"));
  refusedIn(FILE, atom.replace('data-md-href="a"', 'data-md-href="b"'));
  refusedIn(FILE, wikiAtom({ inside: "图.png", embed: true }).replace('src="图.png"', 'src="另.png"'));
  // A wikilink made an embed (or the other way): its hash says otherwise.
  refusedIn(FILE, wikiAtom({ inside: "a" }).replace('"wikilink"', '"embed"'));
  // A folder of no wikilinks (a plain folder's page): the view of what would be written draws words.
  for (const spec of [{ inside: "a" }, { inside: "a", alias: "别名" }, { inside: "a#小节" }, { inside: "a", embed: true }, { inside: "图.png", embed: true }]) refusedIn(FILE, wikiAtom(spec), null);
  // A picture's embed alone in its paragraph: a picture block, no atom.
  refusedIn(FILE, wikiAtom({ inside: "图.png", embed: true }), VAULT, "alone");
  // Nothing to name: no atom made, and one made by hand not taken.
  for (const inside of ["", " ", "#", " a", "a ", "a|b", "a]b", "a[b", "a\nb"]) assert.equal(wikiAtom({ inside }), null, `wikiAtom of ${JSON.stringify(inside)}: none`);
  refusedIn(FILE, '<span class="doc-md-atom" data-md-kind="wikilink" data-md="12345678" data-md-href=" "> </span>');
  refusedIn(FILE, `<span class="doc-md-atom" data-md-kind="wikilink" data-md="${atom.match(/data-md="([0-9a-f]{8})"/)[1]}" data-md-href="a">别名]]</span>`);
}

// ---------- wikiAtom null for a source the view reads otherwise ----------
for (const spec of [{ inside: "a", alias: "*强调*" }, { inside: "a", alias: "x <b>y</b>" }, { inside: "a&amp;b" }, { inside: "a\\*b" }, { inside: "a", alias: "见 https://example.com" }, { inside: "a", alias: "b]" }, { inside: "a", alias: " b" }, { inside: "a", alias: "`c`" }]) {
  assert.equal(wikiAtom(spec), null, `wikiAtom(${JSON.stringify(spec)}): none, the view reads it otherwise`);
}
assert.equal(wikiAtom("会议 记录"), wikiAtom({ inside: "会议 记录" }), "wikiAtom(inside) as before");
// Nor one whose atom names or shows other than asked (052-link-menu-server; the review of 052-wiki-write: a `\` at the end of a target
// or a heading before an alias reads `\|` as an escaped bar, its atom naming `a#节` and showing `b`; an alias of `\|` shows `|`): the
// source is its hash all the same, so the hash alone let it through, and the menu's link led to another heading than the one chosen.
for (const spec of [{ inside: "a#节\\", alias: "b" }, { inside: "a\\", alias: "b" }, { inside: "a", alias: "b\\|c" }, { inside: "a#节\\", alias: "b", cell: true }, { inside: "图.png#x", embed: true }]) {
  assert.equal(wikiAtom(spec), null, `wikiAtom(${JSON.stringify(spec)}): none, its atom names or shows another`);
}
for (const spec of [{ inside: "a" }, { inside: "a", alias: "别名" }, { inside: "a#小节" }, { inside: "a#小节#子节" }, { inside: "a#^id" }, { inside: "a & b", alias: "x < y" }, { inside: "a", embed: true }, { inside: "图.png", embed: true, alias: "60" }, { inside: "a", alias: "x|y", cell: true }]) {
  const atom = wikiAtom(spec);
  assert.ok(atom, `wikiAtom(${JSON.stringify(spec)}): made`);
  const href = /data-md-href="([^"]*)"/.exec(atom)?.[1] ?? /<img src="([^"]*)"/.exec(atom)?.[1];
  assert.equal(href?.replaceAll("&amp;", "&"), spec.inside, `${JSON.stringify(spec)}: it names what was asked`);
}

// ---------- the commit's check of the page's markup ----------
{
  const ok = wikiAtom({ inside: "a#小节", alias: "别 & 名" });
  assert.ok(madeAtom(ok));
  for (const bad of [
    ok.replace("<span ", '<span onclick="x" '),
    ok.replace(' data-md-href', ' title="x" data-md-href'),
    ok.replace(">别 &amp; 名<", "><b>别</b><"),
    ok.replace(">别 &amp; 名<", ">别 & 名<"),
    ok.replace(">别 &amp; 名<", "><"),
    ok.replace(">别 &amp; 名<", "> 别<"),
    ok.replace(">别 &amp; 名<", ">a]]b<"),
    ok.replace('data-md-href="a#小节"', 'data-md-href="a|b"'),
    ok.replace('data-md-href="a#小节"', 'data-md-href="a[b"'),
    ok.replace('data-md-kind="wikilink"', 'data-md-kind="html"'),
    ok.replace(/data-md="[0-9a-f]{8}"/, 'data-md="xyz"'),
  ]) assert.ok(!madeAtom(bad), `not taken: ${bad}`);
  const picture = wikiAtom({ inside: "图.png", embed: true });
  assert.ok(madeAtom(picture));
  for (const bad of [
    picture.replace('src="图.png"', 'src="javascript:alert(1)"'),
    picture.replace('src="图.png"', 'src="java script:alert(1)"'),
    picture.replace('src="图.png"', 'src="data:image/png;base64,AA"'),
    picture.replace('<img ', '<img onerror="x" '),
    picture.replace(' data-md-wiki=""', ""),
    picture.replace('<img ', "<b>x</b><img "),
    // A path of the vault alone: no <img> the check lets in (any document's) reaches out.
    picture.replace('src="图.png"', 'src="https://example.com/a.png"'),
    picture.replace('src="图.png"', 'src="//example.com/a.png"'),
    picture.replace('src="图.png"', 'src="\\\\host\\a.png"'),
  ]) assert.ok(!madeAtom(bad), `not taken: ${bad}`);
  assert.ok(madeAtom(picture.replace('src="图.png"', 'src="附件/图 1.png"')), "a path of the vault");
}
assert.equal(wikiAtom({ inside: "a", alias: "长".repeat(5000) }), null, "no source longer than the view is asked to read");

// ---------- the rule shared with the view ----------
assert.equal(wikiSource({ href: "a#b" }), "[[a#b]]");
assert.equal(wikiSource({ href: "a#b", words: "a > b" }), "[[a#b]]");
assert.equal(wikiSource({ href: "a#b", words: "a > b", aliased: true }), "[[a#b|a > b]]");
assert.equal(wikiSource({ href: "a", words: "x|y", cell: true, embed: true }), "![[a\\|x\\|y]]");
assert.equal(wikiLabel(wikiParts("a#^id")), "a > ^id");

// ---------- the shortest name (wikiInside) ----------
{
  const named = (inside) => ["调研", "资料.pdf"].includes(inside);
  assert.equal(wikiInside({ fromPath: "笔记.md", toPath: "笔记/调研.md", resolves: named }), "调研", "shortest: the name where the vault finds it by it");
  assert.equal(wikiInside({ fromPath: "笔记.md", toPath: "笔记/调研.md" }), "笔记/调研", "else its path from the root");
  assert.equal(wikiInside({ fromPath: "笔记.md", toPath: "附件/资料.pdf", resolves: named }), "资料.pdf", "another file's ending kept");
  assert.equal(wikiInside({ fromPath: "笔记.md", toPath: "附件/资料.pdf" }), "附件/资料.pdf");
  assert.equal(wikiInside({ fromPath: "a/笔记.md", toPath: "b/c.markdown", format: "relative" }), "../b/c", "relative: from the page's folder, .markdown off too");
  assert.equal(wikiInside({ fromPath: "a/笔记.md", toPath: "a/c.md", format: "relative" }), "c");
  assert.equal(wikiInside({ fromPath: "笔记.md", toPath: "b/c.md", format: "absolute", inner: "库/子" }), "库/子/b/c", "absolute: from the vault's root");
  assert.equal(wikiInside({ fromPath: "笔记.md", toPath: "b/c.md", resolves: () => false, inner: "库" }), "库/b/c", "shortest of no unique name in a folder of a vault: from the vault's root");
  for (const toPath of ["C#.md", "a^b.md", "a|b.md", "a[1].md", "a&amp;b.md", "a\\*b.md", " a.md", ""]) assert.equal(wikiInside({ fromPath: "笔记.md", toPath, resolves: () => true }), null, `${JSON.stringify(toPath)}: no wikilink names it`);
  assert.deepEqual(subpageLink({ pagePath: "笔记.md", subPath: "笔记/a&amp;b.md", wikilinks: true, vault: true }), { href: "笔记/a&amp;b.md" }, "a Markdown link where no wikilink reads back");
  assert.deepEqual(subpageLink({ pagePath: "笔记.md", subPath: "笔记/调研.md", wikilinks: true, vault: true, resolves: () => true }), { wiki: "调研" }, "subpageLink's wikilink as before");
}

last?.window?.close();
console.log("markdown-wiki-write: ok");

import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { cellPictureSource } from "../../src/formats/markdown/words.mjs";
import { MARKDOWN_REFS, cellPictureFile, toldRefs, withRefs } from "../../src/shared/document-refs.mjs";
import { hasFeature, keptAside, profileOf } from "../../src/shared/profiles.mjs";

// A list and a picture in a table's cell of a Markdown file (052-md-table-cells; 6.5 of the 0.5.1 notes, 在单元格内编辑列表和图片;
// docs/folders.md "A cell's lists and pictures"): written as GitHub and Obsidian both draw them in a cell, <ul><li>…</li></ul>
// (<ol>) and ![alt](src) (one of a width <img src alt width>), read back as the cell's list and picture, the words in an item
// edited where they stand (4.3 of the plan: a word changed in an item moves that word alone); what the page cannot write so
// (a list of an attribute, a list in a list, a picture of the web, a title or a link) the file's own, read only, as before.

const options = { doc: "abcd1234", name: "n.md" };
const VAULT = { ...options, dialect: { obsidian: true, wikilinks: true } };
const cellOf = (text, r, c) => {
  const rows = [...text.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) => [...row[1].matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/g)].map((cell) => cell[1]));
  return rows[r][c];
};
// The page's edit of a view: `edit` changes its text; the file written (refused: a failure), and read back as written.
const written = (md, edit, label, opts = options) => {
  const v = view(md, opts);
  const text = edit(v.text);
  assert.notEqual(text, v.text, `${label}: the edit changes the view`);
  const out = put(md, v, text);
  assert.ok(!out.refused, `${label}: ${JSON.stringify(out.refused)}`);
  const back = view(out.file, opts);
  assert.equal(put(out.file, back, back.text).file, out.file, `${label}: its view read back as written`);
  return { file: out.file, view: back };
};
// GitHub's reading (micromark with GFM alone, its HTML let through): the cell's HTML.
const github = (md) => micromark(md, { extensions: [gfm()], htmlExtensions: [gfmHtml()], allowDangerousHtml: true });

// ---------- the profile and the tests of a cell's picture ----------
for (const dialect of [{}, { obsidian: true }]) {
  const profile = profileOf("markdown", dialect);
  for (const feature of ["tableCellLists", "tableCellPictures"]) assert.ok(hasFeature(profile, feature) && !keptAside(profile, feature), `${JSON.stringify(dialect)}: ${feature}`);
}
// A Markdown document's cell picture: any picture its .md names by a path from its folder (the relative rule's words), the old
// layout's tests for all else (shared/document-refs.mjs MARKDOWN_REFS); the told name its page's map carries.
withRefs(MARKDOWN_REFS, () => {
  for (const ok of ["a.png", "assets/a.png", "../figures/x.png", "a%20b.png", "图.png", "./a.svg"]) assert.ok(cellPictureFile(ok), `${ok}: a cell's picture`);
  for (const no of ["https://x.com/a.png", "/abs/a.png", "C:/x/a.png", ".env.png", "a.txt", "sub/.git/a.png"]) assert.ok(!cellPictureFile(no), `${no}: none`);
});
assert.equal(withRefs(null, () => cellPictureFile("a.png")), false, "the old layout: assets/ alone, as before");
assert.equal(toldRefs("markdown"), MARKDOWN_REFS, "the page's map names it");

// ---------- read ----------
{
  const md = "# T\n\n| a | b |\n|---|---|\n| 前 <ul> <li>甲 </li> <li>乙 **粗**</li></ul> 后 | ![图](assets/a.png) 和 <img src=\"b.png\" alt=\"x\" width=\"80\"> |\n| <ol><li>一</li></ol> | ![](https://x.com/b.svg) |\n\nafter\n";
  const v = view(md, options);
  assert.equal(cellOf(v.text, 1, 0), "前 <ul><li>甲</li><li>乙 <strong>粗</strong></li></ul> 后", "a list in a cell: the cell's, its items' words trimmed");
  assert.equal(cellOf(v.text, 1, 1), '<img src="assets/a.png" alt="图"> 和 <img src="b.png" alt="x" width="80">', "pictures in a cell: the cell's, ![alt](src) and <img src alt width>");
  assert.equal(cellOf(v.text, 2, 0), "<ol><li>一</li></ol>", "a numbered list");
  assert.match(cellOf(v.text, 2, 1), /^<span class="doc-md-atom" data-md-kind="image"/, "a picture of the web (a badge): the file's own, read only, as before");
  assert.equal(put(md, v, v.text).file, md, "the view as it was: the file as it was");
  // What the page cannot write so: the file's own HTML, read only.
  for (const [label, cell] of [
    ["a list of an attribute", '<ul class="k"><li>c</li></ul>'],
    ["an item of an attribute", '<ul><li id="x">c</li></ul>'],
    ["a list in an item", "<ul><li>a<ul><li>b</li></ul></li></ul>"],
    ["words between items", "<ul><li>a</li>x<li>b</li></ul>"],
    ["a list in a format", "**<ul><li>a</li></ul>**"],
    ["a list left open", "<ul><li>a</li>"],
    ["a picture of a title", '![t](a.png "title")'],
    ["a picture in a link", "[![t](a.png)](https://x.com)"],
    ["a picture of another attribute", '<img src="a.png" alt="" class="k">'],
    ["a picture of a width no number", '<img src="a.png" width="50%">'],
    ["a picture of a scheme", "![t](javascript:alert(1).png)"],
  ]) {
    const file = `| a |\n|---|\n| ${cell} |\n`;
    const shown = cellOf(view(file, options).text, 1, 0);
    assert.doesNotMatch(shown.replace(/<span class="doc-md-atom"[\s\S]*<\/span>/g, ""), /<(?:ul|ol|li|img)\b/, `${label}: read only (${shown})`);
    assert.equal(put(file, view(file, options), view(file, options).text).file, file, `${label}: as it was`);
  }
  // A vault: a width after the alt's `|` (Obsidian's size), a size of a height none of the cell's.
  assert.equal(cellOf(view("| a |\n|---|\n| ![甲\\|120](a.png) |\n", VAULT).text, 1, 0), '<img src="a.png" alt="甲" width="120">', "a vault's width");
  assert.match(cellOf(view("| a |\n|---|\n| ![甲\\|120x80](a.png) |\n", VAULT).text, 1, 0), /doc-md-atom/, "a vault's size of a height: read only");
  assert.equal(cellOf(view("| a |\n|---|\n| ![甲\\|120](a.png) |\n", options).text, 1, 0), '<img src="a.png" alt="甲|120">', "elsewhere its alt all of it");
}

// ---------- write: the words in an item where they stand (4.3 of the plan) ----------
{
  const md = "# T\n\n| a | b |\n|---|---|\n| 前 <ul> <li>甲 </li> <li>乙 **粗**</li></ul> 后 | ![图](assets/a.png) 和 <img src=\"b.png\" alt=\"x\" width=\"80\"> |\n\nafter\n";
  const row = (file) => file.split("\n")[4];
  assert.equal(row(written(md, (t) => t.replace("<li>甲</li>", "<li>甲丙</li>"), "a word in an item").file), "| 前 <ul> <li>甲丙 </li> <li>乙 **粗**</li></ul> 后 | ![图](assets/a.png) 和 <img src=\"b.png\" alt=\"x\" width=\"80\"> |", "a word in an item: that word alone");
  assert.equal(row(written(md, (t) => t.replace("前 <ul>", "前面 <ul>"), "a word beside the list").file), "| 前面 <ul> <li>甲 </li> <li>乙 **粗**</li></ul> 后 | ![图](assets/a.png) 和 <img src=\"b.png\" alt=\"x\" width=\"80\"> |", "a word beside it: that word alone");
  assert.equal(written(md, (t) => t.replace("after", "after2"), "elsewhere").file, md.replace("after", "after2"), "an edit elsewhere: the table as it was");
  assert.equal(row(written(md, (t) => t.replace("<li>甲</li>", "<li>甲</li><li>新</li>"), "an item added").file), "| 前 <ul> <li>甲 </li> <li>新</li><li>乙 **粗**</li></ul> 后 | ![图](assets/a.png) 和 <img src=\"b.png\" alt=\"x\" width=\"80\"> |", "an item added: the others as they were");
  assert.equal(row(written(md, (t) => t.replace("<li>甲</li>", ""), "an item taken out").file), "| 前 <ul> <li>乙 **粗**</li></ul> 后 | ![图](assets/a.png) 和 <img src=\"b.png\" alt=\"x\" width=\"80\"> |", "an item taken out");
  assert.equal(row(written(md, (t) => t.replace('alt="x" width="80"', 'alt="x" width="100"'), "a width changed").file), "| 前 <ul> <li>甲 </li> <li>乙 **粗**</li></ul> 后 | ![图](assets/a.png) 和 <img src=\"b.png\" alt=\"x\" width=\"100\"> |", "a width changed: that picture alone");
  assert.equal(row(written(md, (t) => t.replace('alt="x" width="80"', 'alt="x"'), "a width taken off").file), "| 前 <ul> <li>甲 </li> <li>乙 **粗**</li></ul> 后 | ![图](assets/a.png) 和 ![x](b.png) |", "a width taken off: ![alt](src)");
  assert.equal(row(written(md, (t) => t.replace('<img src="assets/a.png" alt="图">', '<img src="assets/a.png" alt="图" width="60">'), "a width given").file), "| 前 <ul> <li>甲 </li> <li>乙 **粗**</li></ul> 后 | <img src=\"assets/a.png\" alt=\"图\" width=\"60\"> 和 <img src=\"b.png\" alt=\"x\" width=\"80\"> |", "a width given: <img src alt width>");
  // The page's own spaces at an item's edges (HTML shows none): the file as it was.
  const v = view(md, options);
  assert.equal(put(md, v, v.text.replace("<li>甲</li>", "<li> 甲 </li>")).file, md, "spaces at an item's edges: nothing written");
}

// ---------- write: a new list and picture, as GitHub and Obsidian draw them ----------
{
  const md = "| a | b |\n|---|---|\n| 1 | 2 |\n";
  const lists = written(md, (t) => t.replace("<td>1</td>", "<td>1<ul><li>x</li><li>y <strong>z</strong> <a href=\"https://a.b/\">链</a></li></ul><ol><li>甲|乙</li></ol></td>"), "lists typed in a cell").file;
  assert.equal(lists, "| a | b |\n|---|---|\n| 1<ul><li>x</li><li>y **z** [链](https://a.b/)</li></ul><ol><li>甲\\|乙</li></ol> | 2 |\n");
  const read = github(lists);
  assert.match(read, /<td>1<ul><li>x<\/li><li>y <strong>z<\/strong> <a href="https:\/\/a.b\/">链<\/a><\/li><\/ul><ol><li>甲\|乙<\/li><\/ol><\/td>/, `GitHub's reading: the lists (${read})`);
  const pictures = written(md, (t) => t.replace("<td>2</td>", '<td>2<img src="assets/p.png" alt="图"> <img src="../f/p 1.png" alt="a|b" width="120"></td>'), "pictures put in a cell").file;
  assert.equal(pictures, "| a | b |\n|---|---|\n| 1 | 2![图](assets/p.png) <img src=\"../f/p 1.png\" alt=\"a&#124;b\" width=\"120\"> |\n");
  assert.match(github(pictures), /<td>2<img src="assets\/p.png" alt="图" \/> <img src="..\/f\/p 1.png" alt="a&#124;b" width="120"><\/td>/, "GitHub's reading: the pictures");
  // An alt of `<`, `>` and quotes (a picture pasted from a web page, its width dragged): references in the <img>, whose tag the view
  // reads of no `<` or `>` (the review of 052-md-table-cells: written as they were, the view read an atom, the write refused).
  const angled = written(md, (t) => t.replace("<td>2</td>", '<td><img src="p.png" alt="a &lt;b&gt; &quot;c&quot;" width="40"></td>'), "an alt of < and >");
  assert.equal(angled.file, '| a | b |\n|---|---|\n| 1 | <img src="p.png" alt="a &lt;b&gt; &quot;c&quot;" width="40"> |\n');
  assert.match(cellOf(angled.view.text, 1, 1), /^<img src="p.png" alt="a <b> &quot;c&quot;" width="40">$/, "read back as the cell's picture");
  const inItem = written(md, (t) => t.replace("<td>1</td>", '<td><ul><li>x<img src="p.png" alt=""></li></ul></td>'), "a picture in an item").file;
  assert.equal(inItem, "| a | b |\n|---|---|\n| <ul><li>x![](p.png)</li></ul> | 2 |\n");
  // A vault: an alt that would read as Obsidian's size the <img>'s.
  assert.equal(written(md, (t) => t.replace("<td>2</td>", '<td><img src="p.png" alt="200"></td>'), "a vault's alt of a number", VAULT).file, "| a | b |\n|---|---|\n| 1 | <img src=\"p.png\" alt=\"200\"> |\n");
  assert.equal(cellPictureSource({ src: "p.png", alt: "200" }), "![200](p.png)", "elsewhere ![alt](src)");
  // A list back to lines, a bulleted list numbered.
  const listed = "| a |\n|---|\n| <ul><li>甲</li><li>乙</li></ul> |\n";
  assert.equal(written(listed, (t) => t.replace("<ul><li>甲</li><li>乙</li></ul>", "甲<br>乙"), "a list made lines").file, "| a |\n|---|\n| 甲<br>乙 |\n");
  assert.equal(written(listed, (t) => t.replace(/<(\/?)ul>/g, "<$1ol>"), "a list numbered").file, "| a |\n|---|\n| <ol><li>甲</li><li>乙</li></ol> |\n");
  // A picture of the web the page never writes in a cell (components/table/ pictureFile): refused, nothing written.
  const v = view(md, options);
  assert.ok(put(md, v, v.text.replace("<td>2</td>", '<td><img src="https://x.com/p.png" alt=""></td>')).refused, "a picture of the web: refused");
}

// ---------- the scan of a Markdown document's cell: its picture a path from the .md ----------
{
  const { scan } = await import("../../src/editor/source/blocks.mjs");
  const page = (src) => `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>T</title></head><body>\n<main class="doc-page" data-doc-id="demo">\n<div class="doc-table-wrap"><table class="doc-table"><tbody><tr><td>a<img src="${src}" alt=""></td></tr></tbody></table></div></main>\n</body></html>`;
  const locks = (src, tests) => withRefs(tests, () => scan(page(src)).locks.map((lock) => lock.reason));
  assert.deepEqual(locks("../figures/x.png", MARKDOWN_REFS), [], "a Markdown document's: a path from its folder");
  assert.deepEqual(locks("../figures/x.png", null), ["picture"], "the old layout's: assets/ alone, as before");
  assert.deepEqual(locks("https://x.com/a.png", MARKDOWN_REFS), ["picture"], "a picture of the web: none of a cell's");
}

console.log("markdown-table-cells: ok");

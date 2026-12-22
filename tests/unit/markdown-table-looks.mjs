import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { readNote, tableLooks, writeNote } from "../../src/formats/markdown/table-looks.mjs";
import { hasFeature, keptAside, profileOf } from "../../src/shared/profiles.mjs";
import { parse } from "parse5";

// A Markdown file's tables with the looks a Gallery document's have (md-blocks, 2026-12-13; the user's words: 表格也是，这些我
// 希望尽可能不要阉割，和gallery尽可能一样…当然md记录不了那么多元信息，那就是统一记录到md别的地方; docs/folders.md "Tables'
// looks"): what GFM cannot say of a table (its column widths, header column, cells' colors and own looks, its frame's
// place, width, height, 宽表格) kept in one HTML comment at the file's end (src/formats/markdown/table-looks.mjs), each
// table named by its place and its header row: written only when a table has a look, taken away when none has, every byte
// of the rest as it was; a table the note no longer names (its header row changed elsewhere) takes none of it.

const options = { doc: "abcd1234", name: "n.md" };
const wrapOf = (text, index = 0) => [...text.matchAll(/<div class="doc-table-wrap[\s\S]*?<\/table><\/div>/g)][index]?.[0] ?? null;
const noteOf = (file) => /<!-- gallery[\s\S]*?-->/.exec(file)?.[0] ?? null;
// The page's edit of a view: `edit` changes its text; the file written, refused if refused, and read back as written.
const written = (md, edit, label, opts = options) => {
  const v = view(md, opts);
  const text = edit(v.text);
  assert.notEqual(text, v.text, `${label}: the edit changes the view`);
  const out = put(md, v, text);
  assert.ok(!out.refused, `${label}: ${JSON.stringify(out.refused)}`);
  // Read back: the view of the new file is the engine's result (verify.mjs held it), and that view written again the same file.
  const back = view(out.file, opts);
  assert.equal(put(out.file, back, back.text).file, out.file, `${label}: its view read back as written`);
  return { file: out.file, view: back };
};
// A cell's tag of the view's table (row r from the header row's 0, column c), its start tag.
const cellTag = (text, r, c, table = 0) => {
  const rows = [...wrapOf(text, table).matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((match) => [...match[1].matchAll(/<(th|td)\b[^>]*>/g)].map((cell) => cell[0]));
  return rows[r][c];
};
const onCell = (r, c, change, table = 0) => (text) => {
  const wrap = wrapOf(text, table);
  let row = -1;
  const next = wrap.replace(/<tr>([\s\S]*?)<\/tr>/g, (whole, inner) => {
    row++;
    if (row !== r) return whole;
    let column = -1;
    return `<tr>${inner.replace(/<(th|td)\b[^>]*>/g, (tag) => (++column === c ? change(tag) : tag))}</tr>`;
  });
  return text.replace(wrap, next);
};
const addClass = (name) => (tag) => (/ class="/.test(tag) ? tag.replace(/ class="([^"]*)"/, ` class="$1 ${name}"`) : tag.replace(/^<(th|td)/, `<$1 class="${name}"`));
const dropClass = (name) => (tag) => tag.replace(new RegExp(`(class="[^"]*?)\\s*\\b${name}\\b`), "$1").replace(' class=""', "").replace('class=" ', 'class="');
const onFrame = (change, table = 0) => (text) => {
  const wrap = wrapOf(text, table);
  return text.replace(wrap, wrap.replace(/^<div class="doc-table-wrap[^"]*"[^>]*>/, change));
};

const MD = "# T\n\n| a | b |\n|:-:|---|\n| 1 | 2 |\n| 3 | 4 |\n\nafter\n";

// ---------- the profile ----------
const MARKDOWN = profileOf("markdown");
for (const feature of ["tableWidths", "tableHeaderColumn", "tableCellLooks", "tableColor", "tableAlign", "tableSize"]) {
  assert.ok(hasFeature(MARKDOWN, feature), `a Markdown page has ${feature}`);
  assert.ok(keptAside(MARKDOWN, feature), `kept aside: ${feature} (a new table starts without it)`);
  assert.ok(!keptAside(null, feature), `a Gallery document keeps nothing aside: ${feature}`);
}
// Its merged cells and its header row switched off (052-md-table-merge): a Markdown page's, never kept aside (a table pasted
// with a merged cell keeps it, src/shared/degrade.mjs).
for (const feature of ["tableMerge", "tableHeaderRow"]) {
  assert.ok(hasFeature(MARKDOWN, feature) && hasFeature(profileOf("markdown", { obsidian: true }), feature), `a Markdown page has ${feature}`);
  assert.ok(!keptAside(MARKDOWN, feature), `not kept aside: ${feature}`);
}
// A list and a picture in a cell (052-md-table-cells): a Markdown page's, written as GitHub and Obsidian draw them, never kept aside.
for (const feature of ["tableCellLists", "tableCellPictures"]) {
  assert.ok(hasFeature(MARKDOWN, feature) && hasFeature(profileOf("markdown", { obsidian: true }), feature), `a Markdown page has ${feature}`);
  assert.ok(!keptAside(MARKDOWN, feature), `not kept aside: ${feature}`);
}
// (The colors of words it has since 052-md-marks, <span style>; a block's, blockColor, not. `align` a paragraph's and a heading's
// since 052-md-align, <div align>; a table's frame asks `tableAlign` alone.)
for (const feature of ["blockColor", "sizes"]) assert.ok(!hasFeature(MARKDOWN, feature), `a Markdown page has no ${feature}`);
assert.ok(keptAside(profileOf("markdown", { obsidian: true }), "tableColor"), "an Obsidian vault's too");

// ---------- a table of no looks: no note ----------
{
  const v = view(MD, options);
  assert.equal(put(MD, v, v.text).file, MD, "the view unchanged: the file byte for byte");
  const out = written(MD, (t) => t.replace(">after<", ">after!<"), "another block edited");
  assert.equal(out.file, MD.replace("after", "after!"), "no table of a look: no note");
}

// ---------- a cell's color ----------
{
  const out = written(MD, onCell(1, 0, addClass("doc-highlight-blue")), "a body cell's background");
  assert.equal(out.file, `${MD}\n<!-- gallery\n{"table":1,"head":["a","b"],"cells":{"1,0":"+doc-highlight-blue"}}\n-->\n`, "the table's bytes as they were, the note at the file's end after a blank line");
  assert.match(cellTag(out.view.text, 1, 0), /class="doc-align-center doc-highlight-blue"/, "read back: the cell blue, its column's alignment kept");
  assert.doesNotMatch(out.view.text, /gallery/, "the note: never on the page");
  // Another block edited: the note's bytes as they are.
  const later = written(out.file, (t) => t.replace(">after<", ">after!<"), "another block edited, a note there");
  assert.equal(later.file, out.file.replace("after\n", "after!\n"), "the note untouched");
  // The color taken away: the note gone, the file as it was.
  const cleared = written(out.file, onCell(1, 0, dropClass("doc-highlight-blue")), "the color taken away");
  assert.equal(cleared.file, MD, "no look left: the note gone with its blank line, the file byte for byte as before");
  // A header cell's text color in place of its gray: the header row's look against its default.
  const head = written(MD, onCell(0, 1, (tag) => addClass("doc-text-red")(dropClass("doc-highlight-gray")(tag))), "a header cell red, not gray");
  assert.equal(noteOf(head.file), '<!-- gallery\n{"table":1,"head":["a","b"],"cells":{"0,1":"+doc-text-red -doc-highlight-gray"}}\n-->');
  assert.match(cellTag(head.view.text, 0, 1), /class="doc-bold doc-text-red"/);
}

// ---------- a cell's own look: bold, an alignment of its own, a vertical one ----------
{
  const out = written(MD, (t) => onCell(2, 1, addClass("doc-bold"))(onCell(1, 1, addClass("doc-valign-middle"))(onCell(1, 0, (tag) => addClass("doc-align-right")(dropClass("doc-align-center")(tag)))(t))), "own looks");
  assert.equal(noteOf(out.file), '<!-- gallery\n{"table":1,"head":["a","b"],"cells":{"1,0":"+doc-align-right -doc-align-center","1,1":"+doc-valign-middle","2,1":"+doc-bold"}}\n-->');
  assert.match(cellTag(out.view.text, 1, 0), /class="doc-align-right"/, "the cell's own alignment, not its column's");
  assert.ok(out.file.startsWith("# T\n\n| a | b |\n|:-:|---|\n| 1 | 2 |\n| 3 | 4 |\n"), "the table as it was");
  const bold = written(MD, onCell(0, 0, dropClass("doc-bold")), "a header cell's bold off");
  assert.equal(noteOf(bold.file), '<!-- gallery\n{"table":1,"head":["a","b"],"cells":{"0,0":"-doc-bold"}}\n-->');
}

// ---------- column widths, the header column, the frame ----------
{
  const widths = written(MD, (t) => onCell(0, 1, (tag) => tag.replace(/^<th/, '<th style="--doc-column-width: 180px"'))(onCell(0, 0, (tag) => tag.replace(/^<th/, '<th style="--doc-column-width: 120.5px"'))(t)), "the columns' widths");
  assert.equal(noteOf(widths.file), '<!-- gallery\n{"table":1,"head":["a","b"],"widths":["120.5px","180px"]}\n-->');
  assert.match(cellTag(widths.view.text, 0, 0), /style="--doc-column-width: 120.5px"/);
  const one = written(MD, onCell(0, 1, (tag) => tag.replace(/^<th/, '<th style="--doc-column-width: 90px"')), "one column's width");
  assert.equal(noteOf(one.file), '<!-- gallery\n{"table":1,"head":["a","b"],"widths":[null,"90px"]}\n-->');
  const column = written(MD, (t) => onCell(2, 0, (tag) => tag.replace(/^<td/, '<th scope="row"').replace(/$/, ""))(onCell(1, 0, (tag) => tag.replace(/^<td/, '<th scope="row"'))(t)).replace(/<th scope="row"([^>]*)>([13])<\/td>/g, '<th scope="row"$1>$2</th>'), "the header column on");
  assert.equal(noteOf(column.file), '<!-- gallery\n{"table":1,"head":["a","b"],"rowHeads":true}\n-->');
  assert.match(cellTag(column.view.text, 2, 0), /^<th scope="row" class="doc-align-center"|^<th class="doc-align-center" scope="row"/, "read back: a header column");
  const frame = written(MD, onFrame((tag) => tag.replace('class="doc-table-wrap"', 'class="doc-table-wrap doc-align-center" style="--doc-span: 0.6; --doc-table-height: 240px" data-doc-wide="off"')), "the frame centred, narrower, its height, 宽表格 off");
  assert.equal(noteOf(frame.file), '<!-- gallery\n{"table":1,"head":["a","b"],"align":"center","span":"0.6","height":"240px","wide":"off"}\n-->');
  assert.match(wrapOf(frame.view.text), /^<div class="doc-table-wrap doc-align-center" style="--doc-span: 0.6; --doc-table-height: 240px" data-doc-wide="off"/);
  const right = written(frame.file, onFrame((tag) => tag.replace("doc-align-center", "doc-align-right")), "the frame to the right");
  assert.equal(noteOf(right.file), '<!-- gallery\n{"table":1,"head":["a","b"],"align":"right","span":"0.6","height":"240px","wide":"off"}\n-->', "written again where it was");
  const numbers = written(MD, onFrame((tag) => tag.replace('class="doc-table-wrap"', 'class="doc-table-wrap" data-number-columns="off"')), "识别数字列 off");
  assert.equal(noteOf(numbers.file), '<!-- gallery\n{"table":1,"head":["a","b"],"numbers":"off"}\n-->');
}

// ---------- tables named by their place and header row ----------
{
  const two = "| a | b |\n|---|---|\n| 1 | 2 |\n\ntext\n\n| x | y |\n|---|---|\n| 5 | 6 |\n";
  const second = written(two, onCell(1, 1, addClass("doc-text-green"), 1), "the second table's cell");
  assert.equal(noteOf(second.file), '<!-- gallery\n{"table":2,"head":["x","y"],"cells":{"1,1":"+doc-text-green"}}\n-->');
  assert.match(cellTag(second.view.text, 1, 1, 1), /doc-text-green/, "the second table's");
  assert.doesNotMatch(wrapOf(second.view.text, 0), /doc-text-green/, "the first: none");
  // The first table taken out on the page: the second one first now.
  const gone = written(second.file, (t) => t.replace(wrapOf(t, 0), ""), "the first table taken out");
  assert.equal(noteOf(gone.file), '<!-- gallery\n{"table":1,"head":["x","y"],"cells":{"1,1":"+doc-text-green"}}\n-->', "named by its new place");
  assert.match(cellTag(gone.view.text, 1, 1), /doc-text-green/);
  // A header cell's words changed on the page: the note names the table by its new header row.
  const renamed = written(second.file, (t) => t.replace(/>x<\/th>/, ">x2</th>"), "a header cell's words");
  assert.equal(noteOf(renamed.file), '<!-- gallery\n{"table":2,"head":["x2","y"],"cells":{"1,1":"+doc-text-green"}}\n-->');
  // Its header row changed elsewhere (an Agent, another editor): the table takes none of it; the next write drops its line.
  const outside = second.file.replace("| x | y |", "| x | z |");
  const shown = view(outside, options);
  assert.doesNotMatch(shown.text, /doc-text-green/, "a header row the note does not name: none of its looks");
  const next = written(outside, (t) => t.replace(">text<", ">text!<"), "another block edited after");
  assert.equal(next.file, two.replace("| x | y |", "| x | z |").replace("text\n", "text!\n"), "the note's line for it gone, the note with it");
  // A table added before it elsewhere: its place moved; its header row the file's only one of the kind, it keeps its looks
  // (review, second round: below), and the table at the place the note names takes none.
  const before = `| p | q |\n|---|---|\n| 7 | 8 |\n\n${second.file}`;
  assert.doesNotMatch(wrapOf(view(before, options).text, 1), /doc-text-green/, "a place the note names of another header row: no look");
  assert.match(cellTag(view(before, options).text, 1, 1, 2), /doc-text-green/, "the table it names by its header row, at its new place");
}

// ---------- in a quote, a list, CRLF, no final newline, other comments ----------
{
  const quoted = written("> | a | b |\n> |---|---|\n> | 1 | 2 |\n", onCell(1, 0, addClass("doc-highlight-yellow")), "a quote's table");
  assert.equal(quoted.file, '> | a | b |\n> |---|---|\n> | 1 | 2 |\n\n<!-- gallery\n{"table":1,"head":["a","b"],"cells":{"1,0":"+doc-highlight-yellow"}}\n-->\n', "the note at the top level, the quote as it was");
  const crlf = "| a |\r\n|---|\r\n| 1 |\r\n";
  assert.equal(written(crlf, onCell(1, 0, addClass("doc-bold")), "CRLF").file, `${crlf}\r\n<!-- gallery\r\n{"table":1,"head":["a"],"cells":{"1,0":"+doc-bold"}}\r\n-->\r\n`, "its line endings the file's");
  const bare = "| a |\n|---|\n| 1 |";
  const ended = written(bare, onCell(1, 0, addClass("doc-bold")), "no final newline");
  assert.equal(ended.file, `${bare}\n\n<!-- gallery\n{"table":1,"head":["a"],"cells":{"1,0":"+doc-bold"}}\n-->`, "no final newline after it either");
  assert.equal(written(ended.file, onCell(1, 0, dropClass("doc-bold")), "no final newline, cleared").file, bare, "taken away: as it was");
  const other = "| a |\n|---|\n| 1 |\n\n<!-- a comment of the writer's -->\n";
  const kept = written(other, onCell(1, 0, addClass("doc-bold")), "another comment there");
  assert.equal(kept.file, `${other}\n<!-- gallery\n{"table":1,"head":["a"],"cells":{"1,0":"+doc-bold"}}\n-->\n`, "the writer's comment kept");
  assert.equal(written(kept.file, onCell(1, 0, dropClass("doc-bold")), "cleared, another comment there").file, other);
  // A block added at the page's end: before the note.
  const added = written(`${MD}\n<!-- gallery\n{"table":1,"head":["a","b"],"cells":{"1,0":"+doc-highlight-blue"}}\n-->\n`, (t) => t.replace(/(<p data-block-id="[^"]+">after<\/p>)/, '$1<p data-block-id="zz000001">new</p>'), "a paragraph added at the end");
  assert.match(added.file, /after\n\nnew\n\n<!-- gallery/, "the new paragraph before the note");
  // A file ending in a block left open (a code fence, a comment) would take the note into it: refused, nothing written.
  for (const tail of ["```js\ncode\n", "<!-- open comment\n"]) {
    const md = `| a |\n|---|\n| 1 |\n\n${tail}`;
    const v = view(md, options);
    assert.ok(put(md, v, onCell(1, 0, addClass("doc-bold"))(v.text)).refused, `${JSON.stringify(tail)} left open at the end: refused, never a note inside it`);
  }
  const listed = written("| a |\n|---|\n| 1 |\n\n- item\n  more\n", onCell(1, 0, addClass("doc-bold")), "a list at the end");
  assert.ok(listed.file.endsWith('- item\n  more\n\n<!-- gallery\n{"table":1,"head":["a"],"cells":{"1,0":"+doc-bold"}}\n-->\n'), "after a list: at the top level, a blank line between");
}

// ---------- a list in a cell (052-md-table-cells): the cell's words, its looks the note's as any cell's ----------
{
  const withList = written(MD, (t) => onCell(1, 1, addClass("doc-text-red"))(t).replace(">2</td>", "><ul><li>x</li></ul></td>"), "a list in a red cell");
  assert.equal(withList.file, `${MD.replace("| 1 | 2 |", "| 1 | <ul><li>x</li></ul> |")}\n<!-- gallery\n{"table":1,"head":["a","b"],"cells":{"1,1":"+doc-text-red"}}\n-->\n`, "the list as GitHub draws one, the cell's color the note's");
}

// ---------- merged cells and the header row switched off (052-md-table-merge) ----------
// A merged cell written as GFM has its slots (its words in the first, the others empty), the note saying where it begins and
// how many rows and columns it covers; the header row switched off the note's alone, the file's first row as it was.
{
  const GRID = "# T\n\n| a | b | c |\n|:-:|---|---|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n\nafter\n";
  const head = '"head":["a","b","c"]';
  const across = (t) => t.replace('<td class="doc-align-center">1</td><td>2</td>', '<td class="doc-align-center" colspan="2">1<br>2</td>');
  const down = (t) => t.replace('<td>3</td></tr><tr><td class="doc-align-center">4</td><td>5</td><td>6</td>', '<td rowspan="2">3<br>6</td></tr><tr><td class="doc-align-center">4</td><td>5</td>');
  const headerOff = (t) => t.replace(/<thead><tr>([\s\S]*?)<\/tr><\/thead><tbody>/, (_, row) => `<tbody><tr>${row.replace(/<th class="doc-bold doc-highlight-gray ?([^"]*)">([\s\S]*?)<\/th>/g, (__, rest, words) => `<td${rest ? ` class="${rest}"` : ""}>${words}</td>`)}</tr>`);
  const headerOn = (t) => t.replace(/<tbody><tr>([\s\S]*?)<\/tr>/, (_, row) => `<thead><tr>${row.replace(/<td( class="([^"]*)")?([^>]*)>([\s\S]*?)<\/td>/g, (__, ___, look, rest, words) => `<th class="doc-bold doc-highlight-gray${look ? ` ${look}` : ""}"${rest}>${words}</th>`)}</tr></thead><tbody>`);

  // Merged across: its words joined (the page's mergeCells), the slot it covers an empty cell; every other line as it was.
  const merged = written(GRID, across, "two cells merged across");
  assert.equal(merged.file, `${GRID.replace("| 1 | 2 | 3 |", "| 1<br>2 |  | 3 |")}\n<!-- gallery\n{"table":1,${head},"merged":{"1,0":[1,2]}}\n-->\n`);
  assert.match(cellTag(merged.view.text, 1, 0), /colspan="2"/, "read back merged");
  assert.equal(cellTag(merged.view.text, 1, 1), "<td>", "the slot it covers no cell of the view's");
  // Made separate again: the words stay in its first cell (the page's splitCell), the note goes, the line as it was.
  const split = written(merged.file, (t) => t.replace('<td class="doc-align-center" colspan="2">1<br>2</td>', '<td class="doc-align-center">1<br>2</td><td></td>'), "made separate again");
  assert.equal(split.file, GRID.replace("| 1 | 2 | 3 |", "| 1<br>2 |  | 3 |"), "no merge: no note");
  // Merged down: the row below writes the slot it covers empty.
  const downed = written(GRID, down, "two cells merged down");
  assert.equal(downed.file, `${GRID.replace("| 1 | 2 | 3 |\n| 4 | 5 | 6 |", "| 1 | 2 | 3<br>6 |\n| 4 | 5 |  |")}\n<!-- gallery\n{"table":1,${head},"merged":{"1,2":[2,1]}}\n-->\n`);
  assert.match(cellTag(downed.view.text, 1, 2), /rowspan="2"/);
  // Both, and a look of the merged cell's own: one line.
  const both = written(merged.file, (t) => onCell(1, 0, addClass("doc-highlight-blue"))(down(t)), "merged across and down, a merged cell colored");
  assert.match(noteOf(both.file), /"cells":\{"1,0":"\+doc-highlight-blue"\},"merged":\{"1,0":\[1,2\],"1,2":\[2,1\]\}/);
  assert.match(cellTag(both.view.text, 1, 0), /doc-highlight-blue[^>]*colspan="2"/);
  // The header row's cells merged: its first row's words, the header row named by them.
  const top = written(GRID, (t) => t.replace(/<th class="doc-bold doc-highlight-gray doc-align-center">a<\/th><th class="doc-bold doc-highlight-gray">b<\/th>/, '<th class="doc-bold doc-highlight-gray doc-align-center" colspan="2">a</th>'), "the header row's cells merged");
  assert.equal(top.file, `${GRID.replace("| a | b | c |", "| a |  | c |")}\n<!-- gallery\n{"table":1,"head":["a","","c"],"merged":{"0,0":[1,2]}}\n-->\n`);
  assert.match(cellTag(top.view.text, 0, 0), /^<th class="doc-bold doc-highlight-gray doc-align-center" colspan="2">$/);
  // A column's width on a table of a merged cell: on the topmost cell of that column alone.
  const wide = written(top.file, onCell(1, 1, (tag) => tag.replace(/^<td/, '<td style="--doc-column-width: 120px"')), "a width under a merged header cell");
  assert.match(noteOf(wide.file), /"widths":\[null,"120px",null\]/);
  assert.match(cellTag(wide.view.text, 1, 1), /--doc-column-width: 120px/);

  // The header row switched off: the note alone, every line of the table as it was; switched on again, the file as it was.
  const off = written(GRID, headerOff, "the header row switched off");
  assert.equal(off.file, `${GRID}\n<!-- gallery\n{"table":1,${head},"headerRow":false}\n-->\n`);
  assert.doesNotMatch(wrapOf(off.view.text), /<thead>|doc-highlight-gray/, "no header row: every row a body row");
  assert.equal(cellTag(off.view.text, 0, 0), '<td class="doc-align-center">', "its first row's cells plain, the column's alignment kept");
  assert.equal(written(off.file, headerOn, "the header row switched on again").file, GRID);
  // Switched off, a cell of its first row merged down into the next.
  const offDown = written(off.file, (t) => t.replace('<tr><td class="doc-align-center">a</td><td>b</td><td>c</td></tr><tr><td class="doc-align-center">1</td>', '<tr><td class="doc-align-center" rowspan="2">a<br>1</td><td>b</td><td>c</td></tr><tr>'), "a first row's cell merged down");
  assert.equal(offDown.file, `${GRID.replace("| a | b | c |", "| a<br>1 | b | c |").replace("| 1 | 2 | 3 |", "|  | 2 | 3 |")}\n<!-- gallery\n{"table":1,"head":["a\\u003cbr\\u003e1","b","c"],"merged":{"0,0":[2,1]},"headerRow":false}\n-->\n`);
  assert.match(cellTag(offDown.view.text, 0, 0), /rowspan="2"/);

  // Another reader (micromark with GFM alone, as GitHub's): a whole grid, every word in it, the covered cells empty, the note a
  // comment it shows nothing of (the plan's 2.4: 没合并的网格加空格子，字都在).
  {
    const { micromark } = await import("micromark");
    const { gfm, gfmHtml } = await import("micromark-extension-gfm");
    const html = micromark(both.file, { extensions: [gfm()], htmlExtensions: [gfmHtml()], allowDangerousHtml: true });
    const cells = [...html.matchAll(/<(?:td|th)(?:\s[^>]*)?>([\s\S]*?)<\/(?:td|th)>/g)].map((found) => found[1]);
    assert.deepEqual(cells, ["a", "b", "c", "1<br>2", "", "3<br>6", "4", "5", ""], html);
    assert.ok(!/span=/.test(html) && /<!-- gallery[\s\S]*-->/.test(html), "no merge of its own, the note a comment");
  }
  // An edit elsewhere: the table's lines and its note as they were (the plan's 4.3).
  for (const file of [merged.file, downed.file, off.file, offDown.file]) assert.equal(written(file, (t) => t.replace(">after<", ">after!<"), "another block edited").file, file.replace("\nafter\n", "\nafter!\n"));
  // A word typed in a merged cell: in place, the note as it was.
  assert.equal(written(merged.file, (t) => t.replace("1<br>2</td>", "1<br>2x</td>"), "words in a merged cell").file, merged.file.replace("| 1<br>2 |", "| 1<br>2x |"));

  // What the file can no longer show merged: shown separate, the merge gone at the next write. Words an Agent wrote in a
  // slot it covers (never hidden), a merge past the table's rows, across the header row and the body, over another.
  const typed = merged.file.replace("| 1<br>2 |  | 3 |", "| 1<br>2 | y | 3 |");
  assert.doesNotMatch(wrapOf(view(typed, options).text), /colspan/, "words in a slot it covers: no merge");
  assert.match(wrapOf(view(typed, options).text), /<td>y<\/td>/, "the words shown");
  assert.doesNotMatch(noteOf(written(typed, (t) => t.replace(">after<", ">after!<"), "the next write").file) ?? "", /merged/, "the next write: none of it");
  const noted = (line) => `${GRID}\n<!-- gallery\n{"table":1,${head},${line}}\n-->\n`;
  for (const [label, line] of [
    ["past the rows", '"merged":{"2,0":[2,1]}'],
    ["across the header row and the body", '"merged":{"0,1":[2,1]}'],
    ["over another", '"merged":{"1,0":[1,2],"1,1":[2,1]}'],
  ]) {
    const shown = wrapOf(view(noted(line).replace("| 1 | 2 | 3 |", "| 1 |  | 3 |").replace("| 4 | 5 | 6 |", "| 4 |  | 6 |"), options).text);
    assert.equal((shown.match(/<t[dh][^>]*span=/g) ?? []).length, label === "over another" ? 1 : 0, `${label}: ${shown}`);
  }
}

// A table of no pipes at its edges (the review of 052-md-table-merge): a row written again whose first or last cell is empty
// (a slot a merged cell covers) takes them, so that GFM reads all its cells (`4 | 5 |` is two cells, `| 5 | 6` two); until then
// a merge over the header row's last column, or down the first column, was refused (verify).
{
  const EDGELESS = "a | b | c\n--- | --- | ---\n1 | 2 | 3\n4 | 5 | 6\n\nafter\n";
  const top = written(EDGELESS, (t) => t.replace('<th class="doc-bold doc-highlight-gray">b</th><th class="doc-bold doc-highlight-gray">c</th>', '<th class="doc-bold doc-highlight-gray" colspan="2">b</th>'), "an edgeless table's header cells merged over its last column");
  assert.equal(top.file, `${EDGELESS.replace("a | b | c", "| a | b |  |")}\n<!-- gallery\n{"table":1,"head":["a","b",""],"merged":{"0,1":[1,2]}}\n-->\n`);
  const first = written(EDGELESS, (t) => t.replace("<tr><td>1</td><td>2</td><td>3</td></tr><tr><td>4</td>", '<tr><td rowspan="2">1<br>4</td><td>2</td><td>3</td></tr><tr>'), "an edgeless table's first column merged down");
  assert.equal(first.file, `${EDGELESS.replace("1 | 2 | 3\n4 | 5 | 6", "1<br>4 | 2 | 3\n|  | 5 | 6 |")}\n<!-- gallery\n{"table":1,"head":["a","b","c"],"merged":{"1,0":[2,1]}}\n-->\n`);
  const across = written(EDGELESS, (t) => t.replace("<td>2</td><td>3</td>", '<td colspan="2">2<br>3</td>'), "an edgeless table's last two body cells merged");
  assert.equal(across.file, `${EDGELESS.replace("1 | 2 | 3", "| 1 | 2<br>3 |  |")}\n<!-- gallery\n{"table":1,"head":["a","b","c"],"merged":{"1,1":[1,2]}}\n-->\n`);
  for (const { view: back } of [top, first, across]) assert.match(wrapOf(back.text), /span="[23]"/, "read back merged");
}

// ---------- the note read as the page writes it, nothing else ----------
{
  const good = '{"table":1,"head":["a","b"],"cells":{"1,0":"+doc-highlight-blue"}}';
  assert.deepEqual([...readNote(`<!-- gallery\n${good}\n-->`)], [[1, { head: ["a", "b"], looks: { cells: { "1,0": "+doc-highlight-blue" } } }]]);
  assert.deepEqual([...readNote('<!-- gallery\n{"table":2,"head":["a","b"],"merged":{"0,0":[3,2]},"headerRow":false}\n-->')], [[2, { head: ["a", "b"], looks: { merged: { "0,0": [3, 2] }, headerRow: false } }]], "a merged cell and the header row off");
  assert.equal(readNote("<!-- gallery is a word -->"), null, "a comment that only says gallery: no note");
  assert.equal(readNote("<!--\ngallery\n-->"), null, "not its first line");
  for (const line of [
    '{"table":1,"head":["a"],"cells":{"1,0":"+evil"}}', '{"table":1,"head":["a"],"cells":{"1,0":"doc-bold"}}', '{"table":1,"head":["a"],"span":"1; background: url(x)"}',
    '{"table":1,"head":["a"],"span":"9"}', '{"table":1,"head":["a"],"height":"10px"}', '{"table":1,"head":["a"],"widths":["1px"]}', '{"table":1,"head":["a"],"widths":["90px","90px"]}',
    '{"table":1,"head":["a"],"align":"left"}', '{"table":1,"head":["a"],"wide":"yes"}', '{"table":1,"head":["a"],"script":"x"}', '{"table":0,"head":["a"],"rowHeads":true}',
    '{"table":1,"head":"a","rowHeads":true}', '{"table":1,"head":["a"],"cells":{"1,4":"+doc-bold"}}', "not json", "[1]",
    // A merged cell past the columns, of no more than its slot, of no whole numbers; a header row said on, or not false.
    '{"table":1,"head":["a"],"merged":{"1,0":[1,2]}}', '{"table":1,"head":["a"],"merged":{"1,0":[1,1]}}', '{"table":1,"head":["a"],"merged":{"1,0":[0,2]}}',
    '{"table":1,"head":["a"],"merged":{"1,0":[2.5,1]}}', '{"table":1,"head":["a"],"merged":{"1,0":"2,1"}}', '{"table":1,"head":["a"],"merged":{"1,0":[2,1,1]}}',
    '{"table":1,"head":["a"],"merged":{"1,0":[1001,1]}}', '{"table":1,"head":["a"],"merged":{}}', '{"table":1,"head":["a"],"merged":{"x":[2,1]}}',
    '{"table":1,"head":["a"],"headerRow":true}', '{"table":1,"head":["a"],"headerRow":"off"}',
  ]) {
    assert.equal(readNote(`<!-- gallery\n${line}\n-->`), null, `${line}: no look the page writes`);
    const file = `| a |\n|---|\n| 1 |\n\n<!-- gallery\n${line}\n-->\n`;
    assert.doesNotMatch(view(file, options).text, /evil|url\(|doc-bold"[^>]*>1|scope="row"|--doc-span: 9|span="/, `${line}: the view none of it`);
    assert.match(view(file, options).text, /<thead>/, `${line}: its header row as GFM has it`);
  }
  // A good line among bad ones: the good one's.
  const mixed = `| a | b |\n|---|---|\n| 1 | 2 |\n\n<!-- gallery\nnot json\n${good}\n-->\n`;
  assert.match(cellTag(view(mixed, options).text, 1, 0), /doc-highlight-blue/);
  // A note in a quote or a list: no note (the file's top level alone).
  assert.doesNotMatch(view(`| a | b |\n|---|---|\n| 1 | 2 |\n\n> <!-- gallery\n> ${good}\n> -->\n`, options).text, /doc-highlight-blue/);
  // ">" and "<" in a header cell: written so that no comment ends early.
  const angled = "| a<b> | c --> d |\n|---|---|\n| 1 | 2 |\n";
  const out = written(angled, onCell(1, 0, addClass("doc-bold")), "a header row of angle brackets");
  assert.equal(noteOf(out.file), '<!-- gallery\n{"table":1,"head":["a\\u003cb\\u003e","c --\\u003e d"],"cells":{"1,0":"+doc-bold"}}\n-->');
  assert.match(cellTag(out.view.text, 1, 0), /doc-bold/, "read back by its header row");
  assert.equal(writeNote([]), null, "no table of a look: no note");
}

// ---------- tableLooks: what a table of the engine's holds beyond GFM ----------
{
  const frame = (html) => parse(`<main>${html}</main>`).childNodes[0].childNodes[1].childNodes[0].childNodes[0];
  const plain = '<div class="doc-table-wrap"><table class="doc-table"><thead><tr><th class="doc-bold doc-highlight-gray">a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table></div>';
  assert.deepEqual(tableLooks(frame(plain)), { ok: true, looks: null }, "a table as GFM has it: no looks");
  for (const html of [
    plain.replace("<td>", '<td rowspan="2">'),
    plain.replace("<td>", '<td class="x">'), plain.replace('class="doc-table-wrap"', 'class="doc-table-wrap" data-doc-chart-source="k"'),
    plain.replace("<td>", '<td style="--doc-column-width: 90px">'), plain.replace('class="doc-table-wrap"', 'class="doc-table-wrap" style="color: red"'), plain.replace("<td>", '<th scope="col">').replace("1</td>", "1</th>"),
    // A merged cell the page writes no way: a span of no whole number, past the table or past the header row, two thead rows.
    plain.replace("<th ", '<th rowspan="2" '), plain.replace("<td>", '<td colspan="x">'), plain.replace("<td>", '<td colspan="0">'), plain.replace("<td>", '<td colspan="1001">'),
    plain.replace("</thead>", '<tr><th class="doc-bold doc-highlight-gray">b</th></tr></thead>'), plain.replace("<tbody>", '<tbody><tr><th class="doc-bold doc-highlight-gray">h</th></tr>').replace(/<thead>[\s\S]*<\/thead>/, ""),
  ]) assert.equal(tableLooks(frame(html)).ok, false, `${html}: what no Markdown table holds`);
  // Its header row switched off, a merged cell (052-md-table-merge): the note's.
  assert.deepEqual(tableLooks(frame(plain.replace(/<thead>[\s\S]*<\/thead><tbody>/, "<tbody><tr><td>a</td></tr>"))), { ok: true, looks: { headerRow: false } }, "no header row");
  const two = '<div class="doc-table-wrap"><table class="doc-table"><thead><tr><th class="doc-bold doc-highlight-gray" colspan="2">a</th></tr></thead><tbody><tr><td rowspan="2">1</td><td>2</td></tr><tr><td>3</td></tr></tbody></table></div>';
  assert.deepEqual(tableLooks(frame(two)), { ok: true, looks: { merged: { "0,0": [1, 2], "1,0": [2, 1] } } }, "merged cells: where each begins, its rows and columns");
  assert.deepEqual(tableLooks(frame(two.replace('colspan="2"', 'colspan="2" style="--doc-column-width: 90px"'))).ok, false, "a width on a merged cell: none the page writes");
  assert.deepEqual(tableLooks(frame(two.replace("<td>2", '<td style="--doc-column-width: 90px">2'))), { ok: true, looks: { widths: [null, "90px"], merged: { "0,0": [1, 2], "1,0": [2, 1] } } }, "a column's width on its topmost cell of that column alone");
  // A list and a picture in a cell (052-md-table-cells): the cell's words, no look of the note's.
  assert.deepEqual(tableLooks(frame(plain.replace("<td>1", "<td><ul><li>1</li></ul>"))), { ok: true, looks: null }, "a list in a cell");
  assert.deepEqual(tableLooks(frame(plain.replace("<td>1", '<td><img src="a.png" alt="">'))), { ok: true, looks: null }, "a picture in a cell");
  // A picture the file writes amid a cell's words (an atom of the view's, read only): the file's own, no picture of the page's.
  assert.equal(tableLooks(frame(plain.replace("<td>1", '<td>1 <span class="doc-md-atom" data-md-kind="image" data-md="1fd9aded"><img src="x.png" alt="i"></span>'))).ok, true, "a picture of the file's in a cell");
}

// ---------- review (second round, 2026-12-14): a look changed alone writes the note alone ----------
{
  // The table's own lines as the file writes them, whatever the writer would write of them: its spaces at the lines'
  // ends, its indentation of one to three spaces (written again, the header row moved or the table read as code).
  for (const md of [
    "| a | b |  \n|---|---|\t\n| 1 | 2 |   \n\npara\n",
    " | a | b |\n |---|---|\n | 1 | 2 |\n\npara\n",
    "  | a | b |\n  |---|---|\n  | 1 | 2 |\n\npara\n",
    "   | a | b |\n   |---|---|\n   | 1 | 2 |\n\npara\n",
    "> | a | b |  \n> |---|---|\n> | 1 | 2 |\n\npara\n",
  ]) {
    for (const [label, edit] of [
      ["a body cell's color", onCell(1, 1, addClass("doc-highlight-blue"))],
      ["the frame centred", onFrame((tag) => tag.replace('class="doc-table-wrap"', 'class="doc-table-wrap doc-align-center"'))],
      ["the header column", (t) => onCell(1, 0, (tag) => tag.replace(/^<td/, '<th scope="row"'))(t).replace(/<th scope="row"([^>]*)>1<\/td>/, '<th scope="row"$1>1</th>')],
    ]) {
      const out = written(md, edit, `${JSON.stringify(md)}: ${label}`);
      assert.ok(out.file.startsWith(`${md}\n<!-- gallery\n`), `${JSON.stringify(md)}: ${label}: every byte of the file as it was, the note after it (${JSON.stringify(out.file)})`);
    }
    // A cell's words typed with its color: the words where they are, the rest as it was.
    const both = written(md, (t) => onCell(1, 1, addClass("doc-highlight-blue"))(t).replace(/(<td[^>]*>)2(<\/td>)/, "$12x$2"), `${JSON.stringify(md)}: a color and words`);
    assert.ok(both.file.startsWith(md.replace(/\| 2 \|/, "| 2x |")), `${JSON.stringify(md)}: a color and words: ${JSON.stringify(both.file)}`);
  }
  // A picture amid a cell's words (a badge in a table): the file's own; every save of the file was refused (verify).
  const badges = "| name | status |\n|---|---|\n| a | ![build](b.svg) |\n\npara\n";
  assert.equal(written(badges, (t) => t.replace(">para<", ">para!<"), "a file with a picture in a cell").file, badges.replace("para", "para!"));
  assert.equal(written(badges, (t) => t.replace(/(<td[^>]*>)a(<\/td>)/, "$1ab$2"), "words in its table").file, badges.replace("| a |", "| ab |"));
  const colored = written(badges, onCell(1, 0, addClass("doc-text-red")), "a look in its table");
  assert.equal(colored.file, `${badges}\n<!-- gallery\n{"table":1,"head":["name","status"],"cells":{"1,0":"+doc-text-red"}}\n-->\n`);
  assert.match(colored.view.text, /<img src="b.svg" alt="build">/, "its picture as it was");
}

// ---------- review (second round): a table the note names whose place moved (an Agent added or took out a table before it) ----------
{
  const two = "| a | b |\n|---|---|\n| 1 | 2 |\n\ntext\n\n| x | y |\n|---|---|\n| 5 | 6 |\n";
  const styled = written(two, onCell(1, 1, addClass("doc-text-green"), 1), "the second table's cell").file;
  const greenAt = (text) => [...text.matchAll(/<div class="doc-table-wrap[\s\S]*?<\/table><\/div>/g)].flatMap((found, index) => (/doc-text-green/.test(found[0]) ? [index] : []));
  for (const [label, file, at] of [
    ["a table added before it", `| p | q |\n|---|---|\n| 7 | 8 |\n\n${styled}`, 2],
    ["the table before it taken out", styled.replace("| a | b |\n|---|---|\n| 1 | 2 |\n\n", ""), 0],
    ["the two swapped", styled.replace("| a | b |\n|---|---|\n| 1 | 2 |", "@@").replace("| x | y |\n|---|---|\n| 5 | 6 |", "| a | b |\n|---|---|\n| 1 | 2 |").replace("@@", "| x | y |\n|---|---|\n| 5 | 6 |"), 0],
  ]) {
    assert.deepEqual(greenAt(view(file, options).text), [at], `${label}: its looks where it is now (its header row the file's only one of the kind)`);
    const next = written(file, (t) => t.replace(">text<", ">text!<"), `${label}: the next write`);
    assert.deepEqual(greenAt(next.view.text), [at], `${label}: kept by the next write`);
    assert.match(noteOf(next.file), new RegExp(`"table":${at + 1},"head":\\["x","y"\\]`), `${label}: the note names it by its new place`);
  }
  // Its header row no longer the file's only one: none of it (never on another table).
  const twice = `| x | y |\n|---|---|\n| 0 | 0 |\n\n${styled}`;
  assert.deepEqual(greenAt(view(twice, options).text), [], "a header row two tables have: no table takes a line whose place moved");
  // Its header row changed: none of it, as before.
  assert.deepEqual(greenAt(view(`| p | q |\n|---|---|\n| 7 | 8 |\n\n${styled.replace("| x | y |", "| x | z |")}`, options).text), []);
}

console.log("markdown-table-looks: a table's looks kept in the file's note, read back by place and header row, every other byte as it was.");

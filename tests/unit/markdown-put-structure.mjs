import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { put, view } from "../../src/formats/markdown/index.mjs";
import { htmlWordsSplice } from "../../src/formats/markdown/html-words.mjs";
import { parseMarkdown } from "../../src/formats/markdown/parse.mjs";

// What a Markdown write keeps of the file that the page never shows (md-put-structure, the cross-check of 2026-12-14 on the
// write-back's structure; docs/folders.md "Writing back" and "Tables' looks"): a write that read back as the engine's result
// all the same lost bytes no view holds, or wrote bytes no change asked for. Each case is the view's text edited by hand (the
// engine's result as the page would send it), written by put, the file compared byte for byte, and its view written again
// the same file:
//   - a table row's cells past its header row's width (GFM reads them as nothing) kept when the table is written again
//     (a column added or taken away, the row's words changed with it, the row moved), a write that cannot tell which row they
//     were refused;
//   - the tables' note (`<!-- gallery`) written again or taken away: its lines of no look kept, the spaces at the end of the
//     line before it and the indentation of the line after it as they were, what was on either side of it still apart (words
//     right after it, two lists of one family);
//   - an HTML block's words after a character reference of a character outside the BMP (two UTF-16 units) written where
//     they are, never thrown;
//   - the last block of a file of mixed line endings and no final newline taken away: no line ending left at its end, a
//     lone CR as little as one more;
//   - a list deleted and put back (the page's undo) written back as its very bytes: its bullet, its loose items, a comment
//     in an item; beside a list of its family, only its items' markers changed in those bytes;
//   - a to-do ticked in an ordered list of numbers written with leading zeros: the other items' markers as written; a
//     renumbered item keeps the width of its number;
//   - two lists of one family a hidden block still stands between (a comment) once what was between them went: neither
//     takes the other marker.

const options = { doc: "abcd1234", name: "n.md" };
const unitRe = (tag, words) => new RegExp(`<${tag} data-block-id="[^"]+">${words}</${tag}>\\n`);

// The page's edit of a file's view (`edit` its text): put's answer, its file read back the same.
function write(md, edit, label, removed = new Map()) {
  const before = view(md, options);
  const text = edit(before.text);
  assert.notEqual(text, before.text, `${label}: the edit changes the view`);
  const out = put(md, before, text, { removed });
  if (!out.refused) {
    const back = view(out.file, options);
    assert.equal(put(out.file, back, back.text).file, out.file, `${label}: its view read back as written`);
  }
  return out;
}
const written = (md, edit, label, removed) => {
  const out = write(md, edit, label, removed);
  assert.ok(!out.refused, `${label}: written (${JSON.stringify(out.refused)})`);
  return out;
};

// ---------- a table's cells past its header row's width ----------
{
  const head = (words) => `<th class="doc-bold doc-highlight-gray">${words}</th>`;
  const md = "| A | B |\n|---|---|\n| 1 | 2 | KEEP |\n";
  // A column added at the end: the new column's cells empty, the row's hidden cell after them, still hidden.
  const added = written(md, (t) => t.replace(head("B"), head("B") + head("")).replace("<td>2</td>", "<td>2</td><td></td>"), "a column added");
  assert.equal(added.file, "| A | B |  |\n|---|---|---|\n| 1 | 2 |  | KEEP |\n", "a column added: KEEP kept past the header row's width");
  // A column taken away: the row's hidden cells after the ones left.
  const three = "| A | B | C |\n|---|---|---|\n| 1 | 2 | 3 | KEEP | MORE |\n| 4 | 5 | 6 |\n";
  const dropped = written(three, (t) => t.replace(head("C"), "").replace("<td>3</td>", "").replace("<td>6</td>", ""), "a column taken away");
  assert.equal(dropped.file, "| A | B |\n|---|---|\n| 1 | 2 | KEEP | MORE |\n| 4 | 5 |\n", "a column taken away: the hidden cells after the ones left");
  // The row's words changed in the same write: the row lined up by its place, its hidden cell with it.
  const both = written(md, (t) => t.replace(head("B"), head("B") + head("")).replace("<td>1</td><td>2</td>", "<td>X</td><td>2</td><td></td>"), "a column added, the row's words changed");
  assert.equal(both.file, "| A | B |  |\n|---|---|---|\n| X | 2 |  | KEEP |\n");
  // An alignment changed, a row added: the row of hidden cells as written.
  const aligned = written(md, (t) => t.replace(head("A"), '<th class="doc-bold doc-highlight-gray doc-align-center">A</th>').replace(/<td>1<\/td><td>2<\/td><\/tr>/, '<td class="doc-align-center">1</td><td>2</td></tr><tr><td class="doc-align-center">n</td><td>m</td></tr>'), "an alignment changed, a row added");
  assert.equal(aligned.file, "| A | B |\n|:-:|---|\n| 1 | 2 | KEEP |\n| n | m |\n");
  // The row taken away: its hidden cells with it (the reader took the row away).
  const gone = written("| A | B |\n|---|---|\n| 1 | 2 | KEEP |\n| 3 | 4 |\n", (t) => t.replace(head("B"), head("B") + head("")).replace("<tr><td>1</td><td>2</td></tr>", "").replace("<td>4</td>", "<td>4</td><td></td>"), "the row of hidden cells taken away, a column added");
  assert.equal(gone.file, "| A | B |  |\n|---|---|---|\n| 3 | 4 |  |\n");
  // A column added and a row added beside the row of hidden cells: which row they were cannot be told, refused.
  const unsure = write(md, (t) => t.replace(head("B"), head("B") + head("")).replace("<tr><td>1</td><td>2</td></tr>", "<tr><td>X</td><td>2</td><td></td></tr><tr><td>Y</td><td>Z</td><td></td></tr>"), "two rows where one of hidden cells was");
  assert.ok(unsure.refused, `refused, not written without KEEP (${JSON.stringify(unsure.file)})`);

  // The row of hidden cells moved in a write that writes the table again (a column or a row added or taken away with it):
  // its hidden cells go with the row that says what it said, never dropped as a row gone (the review of 2026-12-14).
  const table = (heads, rows) => (t) => t.replace(/<thead>[\s\S]*?<\/tbody>/, `<thead><tr>${heads.map(head).join("")}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody>`);
  const five = "| A | B |\n|---|---|\n| 1 | 2 | KEEP |\n| 3 | 4 |\n| 5 | 6 |\n";
  assert.equal(written(five, table(["A", "B", ""], [["3", "4", ""], ["5", "6", ""], ["1", "2", ""]]), "moved to the end, a column added").file,
    "| A | B |  |\n|---|---|---|\n| 3 | 4 |  |\n| 5 | 6 |  |\n| 1 | 2 |  | KEEP |\n", "moved, a column added: KEEP with its row");
  assert.equal(written(five, table(["A", "B"], [["3", "4"], ["5", "6"], ["1", "2"], ["n", "m"]]), "moved to the end, a row added").file,
    "| A | B |\n|---|---|\n| 3 | 4 |\n| 5 | 6 |\n| 1 | 2 | KEEP |\n| n | m |\n", "moved, a row added: its line as written");
  assert.equal(written(five, table(["A", "B"], [["3", "4"], ["1", "2"]]), "moved, another row taken away").file,
    "| A | B |\n|---|---|\n| 3 | 4 |\n| 1 | 2 | KEEP |\n", "moved, a row taken away: its line as written");
  assert.equal(written("| A | B | C |\n|---|---|---|\n| 1 | 2 | 3 | KEEP |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\n", table(["A", "B"], [["4", "5"], ["7", "8"], ["1", "2"]]), "moved, a column taken away").file,
    "| A | B |\n|---|---|\n| 4 | 5 |\n| 7 | 8 |\n| 1 | 2 | KEEP |\n", "moved, a column taken away: KEEP with its row");
  // Two rows of the result say what it said, neither lined up: which is it cannot be told, refused.
  const twice = write(five, table(["A", "B"], [["3", "4"], ["5", "6"], ["1", "2"], ["1", "2"]]), "moved and copied");
  assert.ok(twice.refused, `two rows that say what it said: refused (${JSON.stringify(twice.file)})`);
}

// ---------- the tables' note ----------
{
  const note = '<!-- gallery\n{"table":1,"head":["H"],"wide":"on"}\n这行是需要保留的说明\n-->';
  // No table: the note's line of a table goes, its line of no look stays.
  const out = written(`A\n\n未修改的段落\n\n${note}\n`, (t) => t.replace(">A<", ">B<"), "a note of no table, a line of its own in it");
  assert.equal(out.file, "B\n\n未修改的段落\n\n<!-- gallery\n这行是需要保留的说明\n-->\n", "the line of no look kept, the stale line gone");
  // Taken away: the spaces at the end of the line before it stay.
  const spaces = written('A\n\n段落  \n\n<!-- gallery\n{"table":1,"head":["H"],"wide":"on"}\n-->\n', (t) => t.replace(">A<", ">B<"), "a note taken away after a line ending in spaces");
  assert.equal(spaces.file, "B\n\n段落  \n", "the spaces at the end of the line before the note as they were");
  const crlf = written('A\r\n\r\n段落 \r\n\r\n<!-- gallery\r\n{"table":1,"head":["H"],"wide":"on"}\r\n-->\r\n', (t) => t.replace(">A<", ">B<"), "CRLF");
  assert.equal(crlf.file, "B\r\n\r\n段落 \r\n");
  // First in the file: the indentation of the line after it stays (an indented code block stays one).
  const first = written('<!-- gallery\n{"table":1,"head":["H"],"wide":"on"}\n-->\n\n    code\n\npara\n', (t) => t.replace(">para<", ">para2<"), "a note first in the file, an indented code block after it");
  assert.equal(first.file, "    code\n\npara2\n");
  // A table that has a look: its line written again, the line of no look kept with it.
  const table = `| H |\n|---|\n| 1 |\n\n${note}\n`;
  const looked = written(table, (t) => t.replace('<td>1</td>', '<td class="doc-highlight-blue">1</td>'), "a cell colored, a line of no look in the note");
  assert.match(looked.file, /这行是需要保留的说明/, "the line of no look kept");
  assert.match(looked.file, /"cells":\{"1,0":"\+doc-highlight-blue"\}/, "the table's line written again");

  // Taken away where the line after it is not blank (words an Agent wrote right after `-->`): what was on either side of it
  // still apart (the review of 2026-12-14: they read as one paragraph, the write refused, and every later one with it).
  const stale = '<!-- gallery\n{"table":1,"head":["H"],"wide":"on"}\n-->';
  assert.equal(written(`X\n\nA\n\n${stale}\nmore\n`, (t) => t.replace(">X<", ">Y<"), "words right after the note, a far paragraph changed").file, "Y\n\nA\n\nmore\n");
  assert.equal(written(`X\r\n\r\nA\r\n\r\n${stale.replace(/\n/g, "\r\n")}\r\nmore\r\n`, (t) => t.replace(">X<", ">Y<"), "the same, CRLF").file, "Y\r\n\r\nA\r\n\r\nmore\r\n");
  assert.equal(written(`A\n\npara\n${stale}\nmore\n`, (t) => t.replace(">A<", ">B<"), "no blank line on either side").file, "B\n\npara\n\nmore\n", "a blank line where the note was");
  assert.equal(written(`X\n\n| H |\n|---|\n| 1 |\n\nA\n\n${stale}\nmore\n`, (t) => t.replace(/<div class="doc-table-wrap"[\s\S]*?<\/div>\n/, ""), "the table taken away, words right after the note").file, "X\n\nA\n\nmore\n");
  // Between two lists of one family (a paragraph after them changed): taken away, they would read as one; it stays in its
  // place, none of its lines left (no note any longer), and stays so.
  const lists = written(`- a\n\n${stale}\n\n- b\n\npara\n`, (t) => t.replace(">para<", ">para2<"), "a note between two lists, a paragraph changed");
  assert.equal(lists.file, "- a\n\n<!-- gallery\n-->\n\n- b\n\npara2\n", "the two lists apart, the note's looks gone");
  const later = view(lists.file, options);
  assert.equal(put(lists.file, later, later.text.replace(">para2<", ">para3<")).file, "- a\n\n<!-- gallery\n-->\n\n- b\n\npara3\n", "the next write: the comment as it is");
  // The paragraph between them deleted: the note no block that keeps them apart (it goes in the same write); the second takes
  // the other marker, as it did before the lists' check of a hidden block between them.
  assert.equal(written(`- A\n\n${stale}\n\nmiddle\n\n- B\n`, (t) => t.replace(unitRe("p", "middle"), ""), "the paragraph between two lists deleted, a note of no table between them").file, "- A\n\n* B\n");
}

// ---------- an HTML block's words after a character outside the BMP written as a reference ----------
{
  const md = "<div>&#128512;A</div>\n";
  assert.equal(written(md, (t) => t.replace("😀A<", "😀B<"), "a word after 😀").file, "<div>&#128512;B</div>\n");
  assert.equal(written(md, (t) => t.replace("😀A<", "😀AB<"), "a word put in at the end").file, "<div>&#128512;AB</div>\n");
  assert.equal(written(md, (t) => t.replace("😀A<", "x😀A<"), "a word put in before it").file, "<div>x&#128512;A</div>\n");
  // The character itself changed (its high surrogate the same): the whole reference written again, never half of it.
  assert.equal(written(md, (t) => t.replace("😀A<", "😁A<"), "the character changed").file, "<div>😁A</div>\n");
  // The splice alone: a change inside a reference's two units takes the whole reference.
  const node = parseMarkdown(md).tree.children[0];
  assert.deepEqual(htmlWordsSplice(md, node, 0, "😀A", "😁A"), { start: 5, end: 14, text: "😁" });
}

// ---------- the last block of a file of mixed line endings, no final newline ----------
{
  const last = (words) => (t) => t.replace(unitRe("p", words), "");
  assert.equal(written("a\n\nb\r\n\r\nc", last("c"), "LF most, the block before ending CRLF").file, "a\n\nb", "no lone CR left at the end");
  assert.equal(written("a\r\n\r\nb\r\n\r\nc\n\nd", last("d"), "CRLF most, the block before ending LF").file, "a\r\n\r\nb\r\n\r\nc", "no LF left at the end");
  assert.equal(written("a\n\nb\n\nc", last("c"), "LF").file, "a\n\nb");
  assert.equal(written("a\r\n\r\nb\r\n\r\nc\r\n", last("c"), "a final newline kept").file, "a\r\n\r\nb\r\n");
}

// ---------- a list deleted and put back ----------
{
  const md = "* A\n  <!-- KEEP -->\n\n* B\n\nend\n";
  const removed = new Map();
  const before = view(md, options);
  const list = /<ul data-block-id[\s\S]*?<\/ul>\n/.exec(before.text)[0];
  const deleted = put(md, before, before.text.replace(list, ""), { removed });
  assert.equal(deleted.file, "end\n", "the list deleted");
  const back = put(deleted.file, deleted.view, deleted.view.text.replace("<p data-block-id", `${list}<p data-block-id`), { removed });
  assert.ok(!back.refused, JSON.stringify(back.refused));
  assert.equal(back.file, md, "put back: its bullet, its loose items and the comment in its first item as they were");

  // Put back beside a list of its family of the same bullet (what stood between them gone in the same write): its items'
  // bullets changed in its bytes, nothing else of them.
  const two = "* A\n  <!-- KEEP -->\n\n* B\n\npara\n\n* C\n";
  const kept = new Map();
  const v = view(two, options);
  const first = /<ul data-block-id[\s\S]*?<\/ul>\n/.exec(v.text)[0];
  const step = put(two, v, v.text.replace(first, ""), { removed: kept });
  assert.equal(step.file, "para\n\n* C\n");
  const both = put(step.file, step.view, step.view.text.replace(unitRe("p", "para"), first), { removed: kept });
  assert.ok(!both.refused, JSON.stringify(both.refused));
  assert.equal(both.file, "- A\n  <!-- KEEP -->\n\n- B\n\n* C\n", "the other bullet, the comment and the blank line as they were");

  // An ordered list: its delimiter as its bytes have it; beside one of its family of the same, the other, in its bytes.
  const undo = (md, edit) => {
    const keep = new Map();
    const v0 = view(md, options);
    const ol = /<ol[\s\S]*?<\/ol>\n/.exec(v0.text)[0];
    const cut = put(md, v0, v0.text.replace(ol, ""), { removed: keep });
    const again = put(cut.file, cut.view, edit(cut.view.text, ol), { removed: keep });
    assert.ok(!again.refused, JSON.stringify(again.refused));
    return again.file;
  };
  assert.equal(undo("1) a\n2) b\n\nend\n", (t, ol) => t.replace("<p data-block-id", `${ol}<p data-block-id`)), "1) a\n2) b\n\nend\n");
  assert.equal(undo("1) a\n   <!-- k -->\n2) b\n\npara\n\n1) c\n", (t, ol) => t.replace(unitRe("p", "para"), ol)), "1. a\n   <!-- k -->\n2. b\n\n1) c\n");
}

// ---------- an ordered list of numbers written with leading zeros ----------
{
  const md = "001. [ ] A\n002. B\n003. C\n";
  const ticked = written(md, (t) => t.replace("<li data-md-task data-block-id", "<li data-md-task data-checked data-block-id"), "a to-do ticked");
  assert.equal(ticked.file, "001. [x] A\n002. B\n003. C\n", "the tick alone, the numbers as written");
  const renumbered = written("001. A\n002. B\n003. C\n", (t) => t.replace(unitRe("li", "A"), ""), "the first item deleted");
  assert.equal(renumbered.file, "001. B\n002. C\n", "renumbered, each number as wide as it was");
  const added = written("01. A\n02. B\n", (t) => t.replace(/(<li data-block-id="[^"]+">B<\/li>\n)/, '$1<li data-block-id="newitem1">C</li>\n'), "an item added");
  assert.equal(added.file, "01. A\n02. B\n03. C\n", "a new item's number as wide as the list writes them");
}

// ---------- two lists a hidden block still stands between ----------
{
  const md = "- A\n\n<!-- KEEP -->\n\nmiddle\n\n- B\n";
  assert.equal(written(md, (t) => t.replace(unitRe("p", "middle"), ""), "the paragraph between them deleted, a comment left").file, "- A\n\n<!-- KEEP -->\n\n- B\n", "the second list's marker as it was");
  assert.equal(written("- A\n\n[x]: https://example.com\n\nmiddle\n\n- B\n", (t) => t.replace(unitRe("p", "middle"), ""), "a link definition left between them").file, "- A\n\n[x]: https://example.com\n\n- B\n");
  // A footnote's definition that stays, and a comment between two lists an item holds.
  assert.equal(written("- A[^1]\n\n[^1]: note\n\nmiddle\n\n- B\n", (t) => t.replace(unitRe("p", "middle"), ""), "a footnote's definition left between them").file, "- A[^1]\n\n[^1]: note\n\n- B\n");
  assert.equal(written("- top\n\n  - A\n\n  <!-- c -->\n\n  mid\n\n  - B\n", (t) => t.replace(/<p data-block-id="[^"]+">mid<\/p>/, ""), "in an item").file, "- top\n\n  - A\n\n  <!-- c -->\n\n  - B\n");
  // Nothing left between them: the second takes the other marker, as ever.
  assert.equal(written("- A\n\nmiddle\n\n- B\n", (t) => t.replace(unitRe("p", "middle"), ""), "nothing left between them").file, "- A\n\n* B\n");
}

console.log("Checked what a Markdown write keeps that the page never shows: a table row's cells past its header row's width, the tables' note's lines of no look and the spaces around it, an HTML block's words after a reference of a character outside the BMP, a file's missing final newline after mixed line endings, a list put back as its bytes, numbers' leading zeros, and two lists a hidden block still keeps apart.");

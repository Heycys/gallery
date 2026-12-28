import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { parseDocument } from "yaml";
import { editProperties, frontMatterOf, put, view } from "../../src/formats/markdown/index.mjs";
import { tomlString } from "../../src/formats/markdown/front-matter.mjs";

// What a Markdown write keeps of the words and the values it writes (put.mjs, words.mjs, escape.mjs, verify.mjs,
// front-matter-write.mjs, properties.mjs; docs/folders.md "Writing back", "The check", "The big title", "The properties"),
// each case an engine's result built on the view's text itself (no page: the words exactly as the case needs them) and
// written by put, or a change of the property table written by editProperties:
//   - a link's address the engine changed is the address the new file reads, never one whose words happen to say it (an
//     address written with a character reference, `&#65;`, read back as `A`, its words `…/A`: the check's allowance for a
//     bare address whose words the reader changed is for a bare address of the file's alone);
//   - a code block's text written as the engine has it, character for character (a non-breaking space, a run of spaces
//     with one, the private-use U+E000 the check's own pads once stood for: never a space); a formula block's and an
//     HTML block's, which the page sends with its spaces (a non-breaking space a space), keep the file's own
//     non-breaking spaces the reader did not touch, or are refused;
//   - in a folder of Obsidian's dialect, `==…==` and `%%…%%` typed as words stay words for Obsidian too (escaped); the file's own
//     ==…== a highlight (obsidian-marks.mjs), kept as written, one the reader adds written as ==…==;
//   - the big title of a front matter is its `title` key as the property table reads it, written as the table writes a
//     value: a comment after it kept, an anchor refused, a value over lines or a block no big title;
//   - a value, a tag or a key written so that YAML 1.1 (Jekyll, PyYAML) reads it as YAML 1.2 does (yes, on, 0123, 1_000,
//     a date, 1:20 quoted where they were words), a value of the author's own kind (a date, yes/no) kept so;
//   - control characters in a value never written raw: escaped in double quotes (YAML, TOML), a block refused.

// Each part run whatever the one before it did, the failures said together at the end.
const failed = [];
function section(name, run) {
  try {
    run();
  } catch (error) {
    failed.push(name);
    console.error(`[${name}] ${error.message.split("\n").slice(0, 6).join("\n")}`);
  }
}

const options = { doc: "abcd1234", name: "note.md" };
const OBSIDIAN = { obsidian: true, wikilinks: true, breaks: false, detected: true };

// The engine's result: the view's text with `from` replaced by `to` (a function's result, never a pattern's).
function written(md, from, to, dialect = {}) {
  const before = view(md, { ...options, dialect });
  assert.ok(before.text.includes(from), `the view holds ${JSON.stringify(from)}:\n${before.text}`);
  const result = before.text.replace(from, () => to);
  return { before, out: put(md, before, result, {}) };
}
const linksOf = (text) => [...text.matchAll(/<a href="([^"]*)">/g)].map((match) => match[1].replace(/&amp;/g, "&"));
const titleOf = (text) => /<h1 class="doc-title"[^>]*>([\s\S]*?)<\/h1>/.exec(text)[1].replace(/&amp;/g, "&");

// ---------- a link's address the engine changed ----------
section("link", () => {
  // GPT's case: the words a bare address would have, the address changed to one written with a character reference.
  const md = "[https://example.org/A](https://example.org/old)\n";
  const { out } = written(md, 'href="https://example.org/old"', 'href="https://example.org/&amp;#65;"');
  assert.ok(!out.refused, `written (${JSON.stringify(out.refused)})`);
  assert.deepEqual(linksOf(view(out.file, options).text), ["https://example.org/&#65;"], `the address read back is the engine's: ${JSON.stringify(out.file)}`);
  // The same through a reference's definition (no other link uses it).
  const ref = "[https://example.org/A][r]\n\n[r]: https://example.org/old\n";
  const byRef = written(ref, 'href="https://example.org/old"', 'href="https://example.org/&amp;#65;"').out;
  assert.ok(!byRef.refused, `a definition written (${JSON.stringify(byRef.refused)})`);
  assert.deepEqual(linksOf(view(byRef.file, options).text), ["https://example.org/&#65;"], `a definition's address read back is the engine's: ${JSON.stringify(byRef.file)}`);
  // Other addresses an inline destination reads otherwise as written bare: a backslash before punctuation, a lone parenthesis.
  for (const url of ["https://example.org/a\\)b", "https://example.org/a(b", "https://example.org/&amp;x"]) {
    const other = written("[words](https://example.org/old)\n", 'href="https://example.org/old"', `href="${url.replace(/&/g, "&amp;")}"`).out;
    assert.ok(!other.refused, `${url} written (${JSON.stringify(other.refused)})`);
    assert.deepEqual(linksOf(view(other.file, options).text), [url], `${url} read back as itself: ${JSON.stringify(other.file)}`);
  }
  // A bare address whose words the reader changed still goes where its words say (the allowance kept for it).
  const bare = written("See https://a.example/x now.\n", ">https://a.example/x<", ">https://a.example/y<").out;
  assert.ok(!bare.refused, `a bare address's words changed: written (${JSON.stringify(bare.refused)})`);
  assert.equal(bare.file, "See https://a.example/y now.\n");
});

// ---------- a code block's and a formula block's text, character for character ----------
section("code", () => {
  const code = "```\nab\n```\n";
  for (const typed of ["\u00a0", "\ue000", " \u00a0 ", "\u00a0\u00a0", "  "]) {
    const { out } = written(code, ">ab<", `>a${typed}b<`);
    assert.ok(!out.refused, `code with ${JSON.stringify(typed)} written (${JSON.stringify(out.refused)})`);
    assert.equal(out.file, `\`\`\`\na${typed}b\n\`\`\`\n`, `code: ${JSON.stringify(typed)} kept as typed`);
  }
  // A code block whose file already holds a non-breaking space between spaces: its other words edited, the space as it was.
  const held = "```\na \u00a0 b\ncd\n```\n";
  const kept = written(held, "\ncd<", "\nce<").out;
  assert.ok(!kept.refused, `a code block holding a non-breaking space edited (${JSON.stringify(kept.refused)})`);
  assert.equal(kept.file, "```\na \u00a0 b\nce\n```\n");
  // U+E000 typed in a paragraph (an icon font's glyph): a character, not the check's pad.
  const glyph = written("ab\n", ">ab<", ">a\ue000b<").out;
  assert.ok(!glyph.refused, `U+E000 in words written (${JSON.stringify(glyph.refused)})`);
  assert.equal(glyph.file, "a\ue000b\n", "U+E000 in a paragraph kept");
  // A paragraph whose file holds U+E000 edited elsewhere: written (its map lines up), the glyph as it was.
  const had = written("a\ue000b cd\n", ">a\ue000b cd<", ">a\ue000b ce<").out;
  assert.ok(!had.refused, `a paragraph holding U+E000 edited (${JSON.stringify(had.refused)})`);
  assert.equal(had.file, "a\ue000b ce\n");
  // The pads beside inline code still none in the file.
  const padded = written("a `x` b\n", "<code>x</code> b<", "<code>x</code> c<").out;
  assert.ok(!padded.refused, `beside inline code written (${JSON.stringify(padded.refused)})`);
  assert.equal(padded.file, "a `x` c\n");
});

// ---------- a formula block's and an HTML block's words as the page sends them ----------
// The page writes a code block's text as it shows it (its own `inner`), but a formula block's TeX and an HTML block's
// words as any text block's: a non-breaking space with the spaces beside it one space (the page's spaced(), its rule
// here). A non-breaking space of the file's the reader did not touch is kept, or the write refused: never a space.
const pageSpaced = (words) => words.replace(/ * [  ]*/g, " ");
function edited(md, pattern, change) {
  const before = view(md, options);
  const match = pattern.exec(before.text);
  assert.ok(match, `the view holds ${pattern}:\n${before.text}`);
  const result = before.text.slice(0, match.index) + change(pageSpaced(match[0])) + before.text.slice(match.index + match[0].length);
  return put(md, before, result, {});
}
section("spaces", () => {
  const formula = edited("$$\na b + c\n$$\n", /a b \+ c/, (words) => words.replace("c", "d"));
  assert.ok(!formula.refused, `a formula block written (${JSON.stringify(formula.refused)})`);
  assert.equal(formula.file, "$$\na b + d\n$$\n", "a formula block's non-breaking space the reader did not touch kept");
  for (const [md, pattern, from, to, kept] of [
    ["<div>a&nbsp;b c</div>\n", /a b c/, "c", "d", "<div>a&nbsp;b d</div>\n"],
    ["<p>A&nbsp;&nbsp;&mdash;&nbsp;B C</p>\n", /A  — B C/, "C", "D", "<p>A&nbsp;&nbsp;&mdash;&nbsp;B D</p>\n"],
  ]) {
    const out = edited(md, pattern, (words) => words.replace(from, to));
    assert.ok(out.refused || out.file === kept, `${JSON.stringify(md)}: the file's &nbsp; kept or the write refused, never a space: ${JSON.stringify(out.file)}`);
  }
  // An HTML block with no such space: its words written.
  const plain = edited("<div>a b c</div>\n", /a b c/, (words) => words.replace("c", "d"));
  assert.ok(!plain.refused, `an HTML block's words written (${JSON.stringify(plain.refused)})`);
  assert.equal(plain.file, "<div>a b d</div>\n");
});

// ---------- Obsidian's == and %% typed as words ----------
section("obsidian", () => {
  const runs = (line) => [...line.matchAll(/(?<!\\)(==|%%)/g)].length;
  const typed = "请原样显示 ==高亮== 和 %%注释%% 这几个字符";
  const obsidian = written("原文\n", ">原文<", `>${typed}<`, OBSIDIAN).out;
  assert.ok(!obsidian.refused, `written (${JSON.stringify(obsidian.refused)})`);
  assert.equal(runs(obsidian.file), 0, `no == or %% Obsidian reads as a highlight or a comment: ${JSON.stringify(obsidian.file)}`);
  assert.ok(view(obsidian.file, { ...options, dialect: OBSIDIAN }).text.includes(typed), "the page reads the words as typed");
  // An = typed beside one the file has: the pair they make escaped too, the file's own as written.
  const joined = written("a= b\n", ">a= b<", ">a== b<", OBSIDIAN).out;
  assert.ok(!joined.refused, `written (${JSON.stringify(joined.refused)})`);
  assert.equal(runs(joined.file), 0, `no == made with the file's =: ${JSON.stringify(joined.file)}`);
  assert.ok(joined.file.startsWith("a="), "the file's own = as written");
  // A file's own highlight stays one when words beside it change: read as a highlight (S5, obsidian-marks.mjs), its == as written.
  const { before: ownView, out: own } = written("==高亮== 旧\n", " 旧<", " 新<", OBSIDIAN);
  assert.equal(own.file, "==高亮== 新\n", "the file's highlight as written");
  assert.ok(ownView.text.includes('<span class="doc-highlight-yellow">高亮</span> 旧'), "the file's == read as a highlight, its == hidden");
  // A highlight the reader adds (the format bar's 高亮) is written as Obsidian's ==…==; one taken off takes both pairs.
  const added = written("原文 结尾\n", ">原文 结尾<", '><span class="doc-highlight-yellow">原文</span> 结尾<', OBSIDIAN).out;
  assert.equal(added.file, "==原文== 结尾\n", "the reader's highlight as ==…==");
  const off = written("前 ==高亮== 后\n", '<span class="doc-highlight-yellow">高亮</span>', "高亮", OBSIDIAN).out;
  assert.equal(off.file, "前 高亮 后\n", "both pairs taken off");
  // Outside a vault a == that would be a highlight's is escaped once (0.5.5: read there by a strict rule), %% as typed: words there.
  const plain = written("原文\n", ">原文<", `>${typed}<`).out;
  assert.equal(plain.file, "请原样显示 \\==高亮\\== 和 %%注释%% 这几个字符\n", "the == that would open and close alone");
  assert.equal(written("原文\n", ">原文<", ">a == b，c==d<").out.file, "a == b，c==d\n", "an operator as typed");
});

// ---------- the big title of a front matter ----------
section("title", () => {
  const retitle = (md, to) => written(md, /<h1 class="doc-title"[^>]*>[\s\S]*?<\/h1>/.exec(view(md, options).text)[0], `<h1 class="doc-title">${to}</h1>`).out;
  // GPT's first case: a comment after the title kept.
  const commented = "---\ntitle: Old # 发布前必须确认\nstatus: draft\n---\n\n正文\n";
  assert.equal(retitle(commented, "New").file, "---\ntitle: New # 发布前必须确认\nstatus: draft\n---\n\n正文\n", "the comment after the title kept");
  // Its second: an anchor another value names: the title shows its value, a change of it refused, nothing written.
  const anchored = "---\ntitle: &name Old\nsubtitle: *name\n---\n\n正文\n";
  assert.equal(titleOf(view(anchored, options).text), "Old", "an anchored title shows its value");
  const refused = retitle(anchored, "New");
  assert.ok(refused.refused, `an anchored title's change refused: ${JSON.stringify(refused.file)}`);
  // A quoted title with a comment after it: its words without the quotes.
  assert.equal(titleOf(view("---\ntitle: \"a\" # c\n---\n\n正文\n", options).text), "a", "a quoted title with a comment: its words");
  // A title over lines, or a block, is no big title (the property table shows and writes it); writing the big title
  // leaves the front matter as it was.
  for (const front of ["title: first\n  second", "title: |\n  block"]) {
    const md = `---\n${front}\n---\n\n正文\n`;
    assert.equal(titleOf(view(md, options).text), "", `${JSON.stringify(front)}: the big title the file's name`);
    const out = retitle(md, "New");
    if (!out.refused) assert.ok(out.file.startsWith(`---\n${front}\n---\n`), `${JSON.stringify(front)}: the front matter as it was: ${JSON.stringify(out.file)}`);
  }
  // Words YAML 1.1 reads otherwise, and a control character.
  const plain = "---\ntitle: Old\n---\n\n正文\n";
  const yes = retitle(plain, "yes");
  assert.equal(parseDocument(yes.file.split("---\n")[1], { version: "1.1" }).toJS().title, "yes", `yes read as words in YAML 1.1: ${JSON.stringify(yes.file)}`);
  const bell = retitle(plain, "a\u0007b");
  assert.ok(!bell.refused && !/[\u0007]/.test(bell.file), `no control character written raw: ${JSON.stringify(bell.file)}`);
  assert.equal(parseDocument(bell.file.split("---\n")[1]).toJS().title, "a\u0007b");
  // TOML: the comment kept, the quotes.
  assert.equal(retitle("+++\ntitle = \"Old\" # c\n+++\n\n正文\n", "New").file, "+++\ntitle = \"New\" # c\n+++\n\n正文\n", "TOML: the comment after the title kept");
  // Emptied: the title's line goes, the rest as it was.
  assert.equal(retitle(commented, "").file, "---\nstatus: draft\n---\n\n正文\n", "a title emptied: its line gone");
});

// ---------- YAML values that 1.1 reads otherwise ----------
// What js-yaml refuses in a stream (a C0 control but tab and the line endings, DEL, a C1 control but NEL, U+FFFE, U+FFFF),
// and what YAML 1.1 reads as a line break inside a value (NEL, U+2028, U+2029): never written raw.
const NOT_PRINTABLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u2028\u2029\uFFFE\uFFFF]/;
const bothRead = (inner) => [parseDocument(inner).toJS(), parseDocument(inner, { version: "1.1" }).toJS()];
const innerOf = (file) => file.slice(4, file.indexOf("\n---", 3) + 1);
function edit(file, op) {
  const out = editProperties(file, { hash: frontMatterOf(file)?.hash ?? "", ...op });
  assert.ok(!out.refused, `${JSON.stringify(op)} refused: ${out.refused}`);
  return out.file;
}
section("yaml", () => {
  const file = "---\nnote: old\ncount: 5\ndate: 2026-12-13\npublished: yes\ntags: [a]\nlist:\n  - x\n---\n\nbody\n";
  const words = ["yes", "on", "no", "off", "y", "0123", "1_000", "2026-12-13", "1:20", "0o17", "~", "null"];
  for (const text of words) {
    const [core, old] = bothRead(innerOf(edit(file, { op: "text", at: [0, 0], text })));
    assert.deepEqual([core.note, old.note], [text, text], `${JSON.stringify(text)} written into a value of words: words in YAML 1.2 and 1.1`);
  }
  // A value of the author's own kind stays so: a number, a date, a yes of 1.1's.
  assert.ok(edit(file, { op: "text", at: [1, 0], text: "6" }).includes("\ncount: 6\n"), "a number: as written");
  assert.ok(edit(file, { op: "text", at: [2, 0], text: "2026-12-14" }).includes("\ndate: 2026-12-14\n"), "a date: as written");
  assert.ok(edit(file, { op: "text", at: [3, 0], text: "no" }).includes("\npublished: no\n"), "yes of 1.1's: no as written");
  assert.ok(edit(file, { op: "text", at: [0, 0], text: "plain words" }).includes("\nnote: plain words\n"), "words as written");
  // A number typed where a number was that the two read as two numbers (0123: 123 and 83): quoted, one value in both.
  const octal = bothRead(innerOf(edit(file, { op: "text", at: [1, 0], text: "0123" })));
  assert.deepEqual([octal[0].count, octal[1].count], ["0123", "0123"], "0123 for a number: one value in both");
  for (const text of ["yes", "0123", "2026-12-13", "null"]) {
    const [core, old] = bothRead(innerOf(edit(file, { op: "tag-add", at: [4, 0], text })));
    assert.deepEqual([core.tags.at(-1), old.tags.at(-1)], [text, text], `a tag ${JSON.stringify(text)} in [a, b]: words in both`);
    const [core2, old2] = bothRead(innerOf(edit(file, { op: "tag-add", at: [5, 0], text })));
    assert.deepEqual([core2.list.at(-1), old2.list.at(-1)], [text, text], `a tag ${JSON.stringify(text)} on a line of its own: words in both`);
  }
  for (const name of ["yes", "123", "null", "2026-12-13", "on"]) {
    const [core, old] = bothRead(innerOf(edit(file, { op: "rename", at: [0, 0], name })));
    assert.ok(Object.hasOwn(core, name) && Object.hasOwn(old, name) && old[name] === "old", `a key renamed ${JSON.stringify(name)}: a key of those words in both (${JSON.stringify(Object.keys(old))})`);
    const [core2, old2] = bothRead(innerOf(edit(file, { op: "insert", where: "end", key: name, value: "x" })));
    assert.ok(Object.hasOwn(core2, name) && Object.hasOwn(old2, name), `a key inserted ${JSON.stringify(name)}: a key of those words in both`);
  }
});

// ---------- control characters in a value ----------
section("control", () => {
  const file = "---\nplain: old\ndq: \"old\"\nsq: 'old'\ntags: [a]\nblock: |\n  old\n---\n\nbody\n";
  for (const text of ["a\u0007b", "a\u001bb", "a\u2028b", "a\u0085b", "a\u007fb", "a\u0000b", "a\tb"]) {
    for (const [line, key] of [[0, "plain"], [1, "dq"], [2, "sq"]]) {
      const out = edit(file, { op: "text", at: [line, 0], text });
      const inner = innerOf(out);
      assert.ok(!NOT_PRINTABLE.test(inner), `${key} ${JSON.stringify(text)}: no character a strict reader refuses, written raw: ${JSON.stringify(inner)}`);
      const [core, old] = bothRead(inner);
      assert.deepEqual([core[key], old[key]], [text, text], `${key} ${JSON.stringify(text)}: read back as typed`);
    }
    const tagged = innerOf(edit(file, { op: "tag-add", at: [3, 0], text }));
    assert.ok(!NOT_PRINTABLE.test(tagged), `a tag ${JSON.stringify(text)}: escaped`);
    assert.equal(parseDocument(tagged).toJS().tags.at(-1), text.replace(/\s+/g, " "), "a tag read back as typed (its white space one space, as a tag takes it)");
    const renamed = innerOf(edit(file, { op: "rename", at: [0, 0], name: `k${text}` }));
    assert.ok(!NOT_PRINTABLE.test(renamed) && Object.hasOwn(parseDocument(renamed).toJS(), `k${text}`), `a key ${JSON.stringify(text)}: escaped`);
    if (text !== "a\tb") {
      const out = editProperties(file, { hash: frontMatterOf(file).hash, op: "text", at: [5, 0], text });
      assert.ok(out.refused, `a block can hold no ${JSON.stringify(text)}: refused`);
    }
  }
  // TOML's basic strings: escaped as TOML escapes them, read back as typed.
  const toml = "+++\nnote = \"old\"\nlit = 'old'\n+++\n\nbody\n";
  for (const text of ["a\u0007b", "a\u001bb", "a\u007fb"]) {
    for (const [line, key] of [[0, "note"], [1, "lit"]]) {
      const out = edit(toml, { op: "text", at: [line, 0], text });
      const value = new RegExp(`\\n${key} = (.*)\\n`).exec(out)[1];
      assert.ok(!/[\x00-\x08\x0A-\x1F\x7F]/.test(value), `TOML ${key} ${JSON.stringify(text)}: escaped: ${JSON.stringify(value)}`);
      assert.equal(tomlString(value), text, `TOML ${key}: read back as typed`);
    }
  }
});

if (failed.length) {
  throw new Error(`markdown-words failed: ${failed.join(", ")}`);
}
console.log("Checked what a Markdown write keeps of words and values: a link's address the engine changed read back as itself (a character reference, a backslash, a lone parenthesis; a definition's too), a bare address's words changed still followed; a code block's text character for character (a non-breaking space, U+E000) and U+E000 in words; a formula block's and an HTML block's words as the page sends them, the file's non-breaking spaces kept or the write refused; Obsidian's == and %% typed as words escaped there alone; the big title of a front matter as the property table reads and writes its title (a comment kept, an anchor refused, a value over lines no big title, TOML); YAML values, tags and keys read alike by YAML 1.2 and 1.1, the author's own kinds kept; control characters escaped, a block refused.");

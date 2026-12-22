import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { EditorState } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { StreamLanguage, StringStream } from "@codemirror/language";
import { defaultKeymap, toggleComment, toggleLineComment } from "@codemirror/commands";
import { formats } from "../../src/formats/registry.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { createFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { previewFolder, scanFolder } from "../../src/server/folder-scan.mjs";
import { textLayout, unitsOfChanges } from "../../src/shared/text-units.mjs";
import { createBibOutlineScanner, latexOutline, uncommented, LATEX_TITLE_MOST } from "../../src/shared/latex-outline.mjs";
import { latexMode } from "../../src/editor/surface/lang-latex.mjs";
import { bibComment, bibEntries, bibtexMode, language as bibtexLanguage, toggleBibComment } from "../../src/editor/surface/lang-bibtex.mjs";
import { bstMode } from "../../src/editor/surface/lang-bst.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// LaTeX sources (docs/folders.md "LaTeX"): the registry's `latex` row (src/shared/format-rows.mjs: .tex, .ltx, .sty, .cls, .dtx, .ins,
// .bib, .bst) shown and edited on the text surface as a plain text file is. The row's own fields are tests/unit/format-describe.mjs's;
// 新建's .tex tests/unit/new-kinds.mjs's. Here:
//   - its colors (src/editor/surface/lang-latex.mjs, lang-bibtex.mjs, lang-bst.mjs): the tokens of each mode, stex's false errors
//     and the rest of what lang-latex puts right, a .bib read as BibTeX reads it (an @ after a % an entry, a % in an entry no
//     comment, @comment the word alone, an OPT field off), and Ctrl+/: % in a .tex and a .bst (CodeMirror's toggleComment on the
//     language's commentTokens, bound to Mod-/ by the surface's defaultKeymap), in a .bib what BibTeX and biber both read as
//     off (lang-bibtex's bibComment, bound before it: an entry wrapped in @comment, a field OPT, % outside every entry only);
//   - its outline (src/shared/latex-outline.mjs): the sections by their lines (levels, titles, comments, verbatim, \iffalse,
//     definitions, a title over lines), a .dtx's, a .bib's entries;
//   - on a folder's runtime: the scan lists them (no compile output), the card counts them, the tree, 显示哪些格式 hides them, the
//     search reads their words, the page (its language by its extension, editable, its versions kept), an edit keeping a
//     byte-order mark and the line endings (CRLF and LF), a file opened by its path;
//   - a record an earlier version made of a .tex opened by its path (sniffed as text then) read as LaTeX's at the next start;
//   - the commands: gallery read numbers its lines, gallery check skips it saying Gallery compiles nothing.

const run = promisify(execFile);

// ---------- the colors: each mode's tokens ----------
// The tokens of `text` by mode `mode`: [[text, style], …] a line each (a blank line: blankLine).
function tokens(mode, text) {
  const state = mode.startState(2);
  return text.split("\n").map((line) => {
    if (line === "") {
      mode.blankLine?.(state, 2);
      return [];
    }
    const stream = new StringStream(line, 4, 2);
    const out = [];
    while (!stream.eol()) {
      const style = mode.token(stream, state);
      assert.ok(stream.pos > stream.start, `the mode moves on: ${JSON.stringify(line)} at ${stream.pos}`);
      out.push([stream.current(), style ?? null]);
      stream.start = stream.pos;
    }
    return out;
  });
}
const styleOf = (lines, text) => lines.flat().find(([each]) => each === text)?.[1];
{
  const lines = tokens(latexMode, String.raw`\documentclass[12pt]{article}
\section{引言 Intro}\label{sec:intro}
速度 $v = \frac{d}{t}$，其中 $\text{距离}$ 和 $a.b \| c$。
Growth was 50% this year, 2024 年 and 50\% of \cite{knuth84}.
\begin{equation}
  E = mc^2 \\ x_1
\end{equation}
\begin{verbatim}
50% $x$ \section{no}
\end{verbatim}
See \url{https://a.com/x%20y} and \verb|%$| and \'e \, here.
} stray ]
\begin{align*}
  a &= b
\end{align*}`);
  const all = lines.flat();
  assert.ok(!all.some(([, style]) => style === "error"), "no red anywhere: stex's errors made calm");
  assert.equal(styleOf(lines, "\\documentclass"), "tag", "a command: the tag's color");
  assert.equal(styleOf(lines, "article"), "atom", "a class's name: the keyword's");
  assert.equal(styleOf(lines, "sec"), "atom", "a label's: the keyword's");
  assert.equal(styleOf(lines, "{"), "bracket", "braces: punctuation");
  assert.deepEqual(lines[2].filter(([text]) => text === "$").map(([, style]) => style), ["keyword", "keyword", "keyword", "keyword", "keyword", "keyword"], "math's delimiters");
  assert.equal(styleOf(lines, "v"), "string", "a math letter: the string's color");
  assert.equal(styleOf(lines, "距"), null, "Chinese in \\text{} of math: plain, no error");
  assert.equal(styleOf(lines, "."), null, "a period in math: plain");
  assert.equal(styleOf(lines, "\\|"), "tag", "\\| in math: a command");
  assert.equal(styleOf(lines, " 50"), null, "a number of the prose: plain");
  assert.equal(lines[3].find(([text]) => text.startsWith("%"))?.[1], "comment", "50% … : the % starts a comment, as TeX reads it");
  assert.ok(lines[3].find(([text]) => text.startsWith("%"))[0].includes("2024 年"), "to the line's end");
  assert.equal(styleOf(lines, "E"), "string", "an equation's body is math (stex read it as text)");
  assert.equal(styleOf(lines, "^"), "tag");
  assert.equal(lines[5].find(([text]) => text === "\\\\")?.[1], "tag", "\\\\ in an equation: a command");
  assert.equal(lines[6][0][1], "tag", "\\end{equation}: TeX's again");
  assert.deepEqual(lines[8], [["50% $x$ \\section{no}", null]], "a verbatim body as it is: no comment, no math, no command");
  assert.equal(lines[9][0][1], "tag", "its \\end read by TeX");
  assert.equal(styleOf(lines, "https://a.com/x%20y"), "string", "an address as it is: its % no comment");
  assert.equal(styleOf(lines, "|%$|"), null, "\\verb's run as it is");
  assert.equal(styleOf(lines, "\\'"), "tag", "an accent: a command");
  assert.equal(styleOf(lines, "\\,"), "tag");
  assert.deepEqual(lines[11].map(([, style]) => style), [null, null, null, null], "a stray } and ]: plain, never red");
  assert.equal(styleOf(lines, "a"), "string", "align*'s body: math");
  assert.equal(latexMode.languageData.commentTokens.line, "%");
  // A comment environment's body the comment's; a blank line in an equation keeps it math.
  const more = tokens(latexMode, "\\begin{comment}\nhidden $x$\n\\end{comment}\n\\begin{equation}\n\nx\n\\end{equation}");
  assert.deepEqual(more[1], [["hidden $x$", "comment"]]);
  assert.equal(more[5][0][1], "string", "after a blank line in an equation: still math");
}
{
  const lines = tokens(bibtexMode, `% my refs
Some note outside.
@string{ jan = "January" }
@article{knuth84,
  title = {The {\\TeX}book: 中文 50%},
  author = "Donald E. Knuth and {Knuth, D.}",
  month = jan # " 1",
  year = 1984,
  note = {multi
    line {nested} value}
}
@comment{ ignored {x} }
@book(key2, title={Open
@misc{fresh, year = 2020}`);
  assert.equal(styleOf(lines, "% my refs"), "comment");
  assert.equal(styleOf(lines, "Some note outside."), "comment", "outside every entry: nothing BibTeX reads");
  assert.equal(styleOf(lines, "@string"), "keyword");
  assert.equal(styleOf(lines, "@article"), "keyword");
  assert.equal(styleOf(lines, "knuth84"), "meta", "the key: the link's color (what \\cite names), apart from a field's");
  assert.equal(styleOf(lines, "title"), "propertyName", "a field's name");
  assert.equal(styleOf(lines, "="), "punctuation");
  assert.equal(styleOf(lines, "{The {\\TeX}book: 中文 50%}"), "string", "a value in braces, nested, its % its own");
  assert.equal(styleOf(lines, "\"Donald E. Knuth and {Knuth, D.}\""), "string", "a value in quotes, a brace in it");
  assert.equal(styleOf(lines, "jan"), "propertyName", "@string's name");
  assert.equal(lines[6].find(([text]) => text === "jan")?.[1], null, "a macro used: plain");
  assert.equal(styleOf(lines, "#"), "operator");
  assert.equal(styleOf(lines, "1984"), "number");
  assert.deepEqual([lines[8].at(-1), lines[9][0]], [["{multi", "string"], ["    line {nested} value}", "string"]], "a value over lines");
  assert.equal(lines[10][0][1], "brace", "the entry's close");
  assert.equal(styleOf(lines, "{ ignored {x} }"), "comment", "a @comment's body: outside every entry (BibTeX reads the word alone)");
  assert.equal(styleOf(lines, "key2"), "meta", "an entry in parentheses");
  assert.deepEqual(lines[13].slice(0, 3), [["@misc", "keyword"], ["{", "brace"], ["fresh", "meta"]], "an entry at a line's start begins anew, a brace left open before it closed");
  assert.equal(bibtexMode.languageData.commentTokens, undefined, "no line comment of CodeMirror's: its % in an entry is none to BibTeX");
}
{
  // Read as BibTeX reads it (the LaTeX acceptance's second finding, 2026-12-15: % lines in an entry were the comment's color, and an
  // entry whose every line began with % no entry, while BibTeX read it whole): an @ after a % outside every entry begins an entry; a %
  // where a field's name would be is plain (BibTeX skips the rest of the entry there, never a comment); @comment is the word alone, what
  // follows outside every entry (an entry Ctrl+/ turned off all the comment's color); a field whose name begins with OPT, and its value,
  // the comment's color (off: no style reads it).
  const lines = tokens(bibtexMode, `% @article{k1,
%   title = {x},
% }
@book{k2,
  % doi = {10.1/x},
  OPTnote = {off {nested}},
  OPTyear = 1999,
  options = {useprefix},
}
@comment{misc{k3,
  title = {y},
}}`);
  assert.deepEqual([lines[0][0], lines[0][1]], [["% ", "comment"], ["@article", "keyword"]], "% @article{k1, : an entry to BibTeX");
  assert.equal(lines[0].find(([text]) => text === "k1")?.[1], "meta");
  assert.equal(lines[1].find(([text]) => text === "%")?.[1], null, "a % in an entry: plain, no comment");
  assert.equal(lines[1].find(([text]) => text === "title")?.[1], "propertyName");
  assert.equal(lines[4].find(([text]) => text === "%")?.[1], null);
  assert.equal(lines[4].find(([text]) => text === "doi")?.[1], "propertyName", "the field BibTeX reads it as");
  assert.deepEqual(lines[5].filter(([text]) => text.trim()).map(([, style]) => style), ["comment", "comment", "comment", "punctuation"], "OPTnote = {…}: the comment's color, its comma the entry's");
  assert.deepEqual(lines[6].filter(([text]) => text.trim()).map(([, style]) => style), ["comment", "comment", "comment", "punctuation"], "OPTyear = 1999 too");
  assert.equal(lines[7].find(([text]) => text === "options")?.[1], "propertyName", "a field that only begins with opt: on");
  assert.equal(lines[9][0][1], "keyword", "@comment");
  assert.deepEqual([lines[9].slice(1).map(([, style]) => style), lines[10].map(([, style]) => style), lines[11].map(([, style]) => style)].flat().filter((style) => style !== null).every((style) => style === "comment"), true, "an entry turned off: all the comment's color");
}
{
  const lines = tokens(bstMode, "% style\nENTRY { address } {} { label }\nFUNCTION {output}\n{ 's := #1 'skip$ write$ \"a b\" }\nREAD");
  assert.deepEqual([styleOf(lines, "% style"), styleOf(lines, "ENTRY"), styleOf(lines, "FUNCTION"), styleOf(lines, "READ")], ["comment", "keyword", "keyword", "keyword"]);
  assert.deepEqual([styleOf(lines, "'s"), styleOf(lines, ":="), styleOf(lines, "#1"), styleOf(lines, "write$"), styleOf(lines, "\"a b\""), styleOf(lines, "{")], ["atom", "operator", "number", "variableName.function", "string", "brace"]);
  assert.equal(bstMode.languageData.commentTokens.line, "%");
}
// Ctrl+/ (the surface's defaultKeymap: Mod-/ is toggleComment) comments a .tex's and a .bst's lines with %, and takes it off again.
{
  assert.ok(defaultKeymap.some((binding) => binding.key === "Mod-/" && binding.run === toggleComment), "Mod-/ toggles a comment");
  for (const [mode, doc] of [[latexMode, "\\section{A}\n正文"], [bstMode, "READ"]]) {
    let state = EditorState.create({ doc, selection: { anchor: 0, head: doc.length }, extensions: [StreamLanguage.define(mode)] });
    const dispatch = (transaction) => (state = transaction.state);
    assert.ok(toggleLineComment({ state, dispatch }));
    assert.equal(state.doc.toString(), doc.split("\n").map((line) => `% ${line}`).join("\n"), `${mode.name}: commented with %`);
    toggleLineComment({ state, dispatch });
    assert.equal(state.doc.toString(), doc, `${mode.name}: and back`);
  }
}
// A .bib's Ctrl+/ (lang-bibtex's bibComment, bound to Mod-/ before the surface's own): what BibTeX and biber both read as off, and on
// again. The LaTeX acceptance's second finding (2026-12-15, checked with bibtex 0.99e): a % before a field's line made BibTeX skip the
// rest of the entry (its title, journal and year gone from the bibliography), a % before every line of one left it read whole.
{
  const bib = `% refs
@article{k1,
  author  = {A. Author},
  title   = {Title One},
  doi     = {10.1103/PhysRevE.58.5355},
  year    = 2000,
}

@book{k2,
  title = {Kept},
}
`;
  const apply = (text, changes) => EditorState.create({ doc: text }).update({ changes }).state.doc.toString();
  const at = (text, word, offset = 0) => [{ from: text.indexOf(word) + offset, to: text.indexOf(word) + offset }];
  const keys = (text) => {
    const scanner = createBibOutlineScanner();
    for (const line of text.split("\n")) scanner.push(line);
    return scanner.outline().headings.map((heading) => heading.text);
  };
  // BibTeX's reading of a text: no % where an entry's field would begin (its error), and the fields each entry has.
  const readable = (text) => bibEntries(text).filter((entry) => entry.type !== "comment").every((entry) => !/,\s*%/.test(text.slice(entry.body, entry.end)));
  const fieldsOf = (text, key) => {
    const entry = bibEntries(text).find((each) => each.type !== "comment" && text.slice(each.body).trimStart().startsWith(`${key},`));
    return entry ? entry.fields.map(({ from, to }) => text.slice(from, to)) : null;
  };
  // A field's line: OPT before its name; the entry's other fields as they were; BibTeX reads the entry, the field none of its own.
  const field = apply(bib, bibComment(bib, at(bib, "doi", 2)));
  assert.equal(field, bib.replace("  doi     =", "  OPTdoi     ="), "the field's name: OPT before it");
  assert.equal(readable(field), true, "no % in an entry: BibTeX reads it");
  assert.deepEqual(fieldsOf(field, "k1"), ["author", "title", "OPTdoi", "year"], "its other fields as they were");
  assert.deepEqual(keys(field), ["k1", "k2"], "the entry still one (the outline: BibTeX's reading)");
  assert.equal(apply(field, bibComment(field, at(field, "OPTdoi"))), bib, "Ctrl+/ again: on");
  // Lines of two fields selected: both off, both on again.
  const two = apply(bib, bibComment(bib, [{ from: bib.indexOf("title   ="), to: bib.indexOf("doi") + 3 }]));
  assert.deepEqual(fieldsOf(two, "k1"), ["author", "OPTtitle", "OPTdoi", "year"]);
  assert.equal(apply(two, bibComment(two, [{ from: two.indexOf("OPTtitle"), to: two.indexOf("OPTdoi") }])), bib);
  // The entry's first line (or the whole entry selected): @comment{article{k1, …}}, read by neither; on again from any line of it.
  const entry = apply(bib, bibComment(bib, at(bib, "@article", 3)));
  assert.equal(entry, bib.replace("@article{k1,", "@comment{article{k1,").replace("  year    = 2000,\n}", "  year    = 2000,\n}}"), "wrapped in @comment");
  assert.deepEqual(keys(entry), ["k2"], "BibTeX reads no k1 (@comment the word alone, what follows outside every entry)");
  assert.equal(readable(entry), true);
  assert.equal(apply(bib, bibComment(bib, [{ from: bib.indexOf("@article"), to: bib.indexOf("}\n\n") + 2 }])), entry, "the entry selected whole: the same");
  assert.equal(apply(entry, bibComment(entry, at(entry, "title"))), bib, "Ctrl+/ on any line of it: on again");
  // Lines outside every entry: % at their start, as a line comment (BibTeX reads nothing there, biber a % line as a comment).
  const outside = "note one\n@misc{m, year = 1}\n  note two\n";
  assert.equal(apply(outside, bibComment(outside, [{ from: 0, to: 2 }])), "% note one\n@misc{m, year = 1}\n  note two\n");
  assert.equal(apply("% note\n", bibComment("% note\n", [{ from: 3, to: 3 }])), "note\n", "and off again");
  // Everything selected: each entry off, every line outside them a % more; Ctrl+/ again gives the text back.
  const all = apply(bib, bibComment(bib, [{ from: 0, to: bib.length }]));
  assert.deepEqual([keys(all), all.startsWith("% % refs\n@comment{article{k1,"), all.includes("@comment{book{k2,")], [[], true, true], "all off");
  assert.equal(apply(all, bibComment(all, [{ from: 0, to: all.length }])), bib, "and back");
  // An entry left open (the reader typing): left as it is; a selection ending at a line's start leaves that line out.
  const open = "@misc{m,\n  title = {x\n";
  assert.deepEqual(bibComment(open, at(open, "@misc", 1)), [], "an entry left open: nothing to wrap it in");
  assert.deepEqual(bibComment(bib, [{ from: bib.indexOf("  author"), to: bib.indexOf("  title   =") }]).map(({ from }) => bib.slice(from, from + 6)), ["author"], "the line the selection ends at the start of: left out");
  // Bound to Mod-/ before the surface's own (Prec.high), handled whatever it finds (never CodeMirror's % in an entry); one step of undo.
  const state = EditorState.create({ doc: bib, selection: { anchor: bib.indexOf("doi") }, extensions: [bibtexLanguage()] });
  const first = state.facet(keymap).flat().find((binding) => binding.key === "Mod-/");
  assert.equal(first?.run, toggleBibComment, "Mod-/ of a .bib: its own, first");
  let now = state;
  assert.equal(toggleBibComment({ state: now, dispatch: (transaction) => (now = transaction.state) }), true);
  assert.equal(now.doc.toString(), field, "the editor's text");
  const blank = EditorState.create({ doc: bib, selection: { anchor: bib.indexOf("\n\n@book") + 1 }, extensions: [bibtexLanguage()] });
  assert.equal(toggleBibComment({ state: blank, dispatch: () => assert.fail("nothing to change") }), true, "a blank line: handled, nothing changed");
}

// ---------- the outline ----------
{
  const tex = String.raw`\documentclass{article}
\renewcommand\section{\@startsection{section}{1}{\z@}{-3.5ex}{2.3ex}}
\newcommand{\mysec}[1]{\section{#1}}
\begin{document}
\section{引言}\label{sec:intro}
Text 50\% here % \section{commented}
\subsection*{A \textbf{bold} long
  title over lines}
\iffalse
\section{hidden}
\ifx a b \fi
\fi
\begin{verbatim}
\section{verbatim}
\end{verbatim}
\verb|\section{x}| \subsection[Short]{Long~title \\ two}
\subsubsection{Deep \LaTeX{} \& more}
\section{Unclosed {brace

\end{document}`;
  assert.deepEqual(latexOutline(tex), {
    headings: [
      { line: 5, level: 1, text: "引言" },
      { line: 7, level: 2, text: "A bold long title over lines" },
      { line: 16, level: 2, text: "Long title two" },
      { line: 17, level: 3, text: "Deep LaTeX & more" },
      { line: 18, level: 1, text: "Unclosed brace" },
    ],
    truncated: false,
  }, "sections by their lines: no definition, comment, \\iffalse or verbatim one; a title over lines; a short title passed by; a title left open ends at a blank line");
  assert.deepEqual(latexOutline("\\chapter{One}\r\n\\section{A}\r\n\\part{P}\r\n").headings.map((each) => [each.line, each.level]), [[1, 2], [2, 3], [3, 1]], "levels counted from the file's highest (a \\part above a \\chapter), any line break");
  assert.deepEqual(latexOutline("% \\section{Doc}\n\\def\\x{1}\n% \\subsection{More}", { dtx: true }).headings.map((each) => each.text), ["Doc", "More"], "a .dtx's documentation, after each line's %");
  assert.deepEqual(latexOutline("% \\section{Doc}").headings, [], "a .tex's comment: none");
  assert.deepEqual(latexOutline("\\tableofcontents\n\\titleformat{\\section}{\\bfseries}{}{0pt}{}\n\\phantomsection\n\\section{Real}").headings.map((each) => each.text), ["Real"], "\\titleformat{\\section}, \\phantomsection: no heading");
  assert.equal(latexOutline(`\\section{${"长".repeat(300)}}`).headings[0].text.length, LATEX_TITLE_MOST, "a title cut at its most");
  assert.deepEqual(latexOutline(Array.from({ length: 2005 }, (_, at) => `\\section{S${at}}`).join("\n"), { most: 2000 }).truncated, true, "at most 2,000: truncated");
  assert.deepEqual([uncommented("a % b"), uncommented("a \\% b % c"), uncommented("a \\\\% b")], ["a ", "a \\% b ", "a \\\\"], "% not escaped starts a comment; \\% is a percent sign, \\\\% a line break and a comment");
  const bib = createBibOutlineScanner();
  for (const line of ["@string{jan={J}}", "@Article{knuth84,", "  title={x}", "}", "  @book ( key2 ,", "@comment{x}", "@preamble{\"x\"}", "@misc{"]) bib.push(line);
  assert.deepEqual(bib.outline(), { headings: [{ line: 2, level: 1, text: "knuth84" }, { line: 5, level: 1, text: "key2" }, { line: 8, level: 1, text: "@misc" }], truncated: false }, "a .bib's entries by their keys");
  // Read as BibTeX reads it: an entry whose every line begins with % is one (BibTeX reads it whole: the acceptance's bibtex2.out);
  // an entry wrapped in @comment none; an @ in a value no entry.
  const read = createBibOutlineScanner();
  for (const line of ["% @article{k1,", "%   title = {x},", "% }", "@comment{article{k2,", "  title = {y},", "}}", "@book{k3, note = {mail@example.com}}", "note @misc{k4}"]) read.push(line);
  assert.deepEqual(read.outline().headings.map(({ line, text }) => [line, text]), [[1, "k1"], [7, "k3"], [8, "k4"]], "as BibTeX reads it");
}

// ---------- on a folder's runtime ----------
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-latex-files-"));
const TOKEN = "l".repeat(32);
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const root = path.join(temporary, "thesis");
const state = path.join(temporary, "thesis-state");
const FILES = {
  "main.tex": "\\documentclass{article}\n\\begin{document}\n\\section{引言}\n量子退火 annealing 的方法。\n\\end{document}\n",
  "chapters/intro.tex": "﻿\\chapter{绪论}\r\n研究 background\r\n",
  "refs.bib": "@article{knuth84,\n  title = {The TeXbook},\n}\n",
  "mystyle.sty": "\\ProvidesPackage{mystyle}\n",
  "thesis.cls": "\\ProvidesClass{thesis}\n",
  "plain.bst": "READ\n",
  "pkg.dtx": "% \\section{Doc}\n",
  "pkg.ins": "\\input docstrip\n",
  "old.ltx": "\\relax\n",
  "main.aux": "\\relax\n",
  "main.bbl": "\\begin{thebibliography}{1}\n",
  "main.toc": "",
  "main.synctex.gz": "x",
  "main.log": "This is pdfTeX\n",
};
for (const [name, text] of Object.entries(FILES)) await write(path.join(root, ...name.split("/")), text);
const SOURCES = ["chapters/intro.tex", "main.tex", "mystyle.sty", "old.ltx", "pkg.dtx", "pkg.ins", "plain.bst", "refs.bib", "thesis.cls"];

{
  const { docs } = await scanFolder(root, { settings: { exclude: [], gitignore: true } });
  assert.deepEqual([...docs.entries()].filter(([, format]) => format === "latex").map(([relative]) => relative).sort(), SOURCES, "the scan lists every LaTeX source");
  assert.equal(docs.get("main.log"), "text", "a compile's .log: a text file, as any .log");
  for (const output of ["main.aux", "main.bbl", "main.toc", "main.synctex.gz"]) assert.equal(docs.has(output), false, `${output}: what a compile writes, never listed`);
  const preview = await previewFolder(root, { exclude: [], gitignore: true });
  assert.deepEqual([preview.documents, preview.text], [SOURCES.length + 1, SOURCES.length + 1], "the card counts them as plain text files (the .log among them)");
}

const quiet = { warn() {}, info() {} };
const runtime = createFolderRuntime({ id: "fp-lat3x0", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const tree = async (dir = "") => (await (await fetch(`${origin}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json());
const configOf = async (id) => {
  const response = await fetch(`${origin}/generated/${id}.html`);
  const body = await response.text();
  return { status: response.status, body, config: JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(body)?.[1] ?? "null") };
};
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const searched = async (words) => (await runtime.search(words, { wait: 5000 })).results.map((result) => result.doc.path).sort();

try {
  // ---------- listed, searched ----------
  assert.deepEqual(runtime.store().list().filter((doc) => doc.format === "latex").map((doc) => doc.path).sort(), SOURCES, "each a record of the format latex");
  assert.deepEqual((await tree()).documents.filter((doc) => doc.format === "latex").map((doc) => doc.name).sort(), ["main.tex", "mystyle.sty", "old.ltx", "pkg.dtx", "pkg.ins", "plain.bst", "refs.bib", "thesis.cls"], "the tree lists them");
  assert.deepEqual((await tree("chapters")).documents.map((doc) => [doc.name, doc.format]), [["intro.tex", "latex"]]);
  assert.deepEqual(await searched("annealing"), ["main.tex"], "the search reads a .tex's words");
  assert.deepEqual(await searched("量子退火"), ["main.tex"], "Chinese words too");
  assert.deepEqual(await searched("TeXbook"), ["refs.bib"], "and a .bib's");

  // ---------- the page: its language by its extension, editable, its versions kept ----------
  const expected = { "main.tex": "lang-latex", "chapters/intro.tex": "lang-latex", "refs.bib": "lang-bibtex", "plain.bst": "lang-bst", "mystyle.sty": "lang-latex", "thesis.cls": "lang-latex", "pkg.dtx": "lang-latex", "pkg.ins": "lang-latex", "old.ltx": "lang-latex" };
  for (const [relative, language] of Object.entries(expected)) {
    const { status, config, body } = await configOf(idOf(relative));
    assert.equal(status, 200, `${relative}: its page`);
    assert.deepEqual([config.format, config.language, config.editable, config.why, config.history, config.tier, config.wrap], ["latex", language, true, null, true, "edit", true], `${relative}: the text surface's page (${JSON.stringify([config.format, config.language, config.editable, config.why])})`);
    assert.equal(config.text, FILES[relative], `${relative}: its text as it is`);
    assert.ok(body.includes("src/editor/page/text-view/index.mjs") && !body.includes("src/editor/page/editor.mjs"), `${relative}: the text page, no document editor`);
  }
  // A file opened by its path (gallery open, a link): the same record, listed (no "unlisted").
  const located = await post("/__gallery/folder/locate", { path: "main.tex" });
  assert.deepEqual([located.status, located.body.doc.format, located.body.doc.id, located.body.doc.unlisted ?? null], [200, "latex", idOf("main.tex"), null], JSON.stringify(located.body));

  // ---------- an edit keeps what the file has ----------
  const edit = async (relative, replace, request) => {
    const id = idOf(relative);
    const { config } = await configOf(id);
    const layout = textLayout(config.text);
    const changes = replace(layout.shown);
    const made = unitsOfChanges(layout, changes);
    const answer = await post("/__gallery/folder/text-edit", { slug: id, version: config.version, request, base: config.sse, units: made.units });
    assert.deepEqual([answer.status, answer.body?.ok, answer.body?.wrote], [200, true, true], `${relative}: the edit is written (${JSON.stringify(answer.body)})`);
    return fs.readFile(path.join(root, ...relative.split("/")));
  };
  {
    // CRLF and a byte-order mark: a line typed gets the file's own ending, the mark kept.
    const bytes = await edit("chapters/intro.tex", (shown) => [{ from: shown.indexOf("background"), to: shown.indexOf("background") + 10, text: "motivation" }, { from: shown.length, to: shown.length, text: "\\section{方法}\n" }], "req-latex-0001");
    assert.equal(bytes.toString("utf8"), "﻿\\chapter{绪论}\r\n研究 motivation\r\n\\section{方法}\r\n", "its mark and CRLF kept");
    assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    // LF: as it is, a % comment typed (what Ctrl+/ writes) among the rest.
    const lf = await edit("main.tex", (shown) => [{ from: shown.indexOf("量子"), to: shown.indexOf("量子"), text: "% " }], "req-latex-0002");
    assert.equal(lf.toString("utf8"), "\\documentclass{article}\n\\begin{document}\n\\section{引言}\n% 量子退火 annealing 的方法。\n\\end{document}\n", "LF kept, no mark");
    const bib = await edit("refs.bib", (shown) => [{ from: shown.indexOf("The TeXbook"), to: shown.indexOf("The TeXbook") + 11, text: "The \\TeX book" }], "req-latex-0003");
    assert.equal(bib.toString("utf8"), "@article{knuth84,\n  title = {The \\TeX book},\n}\n", "a .bib edited");
    const versions = await post("/__gallery/edit/history", { slug: idOf("main.tex"), action: "versions" });
    assert.ok(versions.status === 200 && (versions.body?.versions?.length ?? 0) >= 2, `its versions kept (${JSON.stringify(versions.body)?.slice(0, 200)})`);
  }
  // The registry's adapter: a text, edited as text, read only past 20 MB.
  {
    const adapter = formats.byId("latex");
    assert.deepEqual([adapter.row.family, adapter.row.view, adapter.row.planner, adapter.row.engine ?? null], ["text", "text", "text", null]);
    assert.equal(adapter.capabilities({ size: 10 }).edit, true);
    assert.equal(typeof adapter.capabilities({ size: 20_000_001 }).edit, "string", "past 20 MB read only");
  }

  // ---------- 显示哪些格式: hidden, listed again ----------
  {
    const hidden = await post("/__gallery/folder/settings", { hidden: ["latex"] });
    assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
    assert.deepEqual((await tree()).documents.filter((doc) => doc.format === "latex"), [], "hidden: the column lists none");
    assert.ok((await tree()).documents.some((doc) => doc.name === "main.log"), "the .log still listed");
    assert.equal((await post("/__gallery/folder/new", { dir: "", format: "latex" })).status, 200, "新建 makes one all the same (a hidden kind: its facts say so)");
    const shown = await post("/__gallery/folder/settings", { hidden: [] });
    assert.equal(shown.status, 200);
    assert.ok((await tree()).documents.some((doc) => doc.name === "main.tex"), "shown again");
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  await runtime.close();
}

// ---------- a record an earlier version made: a .tex opened by its path then, sniffed as text, is LaTeX's at the next start ----------
{
  const older = path.join(temporary, "older");
  const olderState = path.join(temporary, "older-state");
  await write(path.join(older, "notes.md"), "# notes\n");
  await write(path.join(older, ".drafts", "old.tex"), "\\section{旧稿}\n");
  const serve = async (each) => {
    const http1 = http.createServer((request, response) => each.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => http1.listen(0, "127.0.0.1", resolve));
    return { http: http1, origin: `http://127.0.0.1:${http1.address().port}` };
  };
  const first = createFolderRuntime({ id: "fp-lat3x1", root: older, state: olderState, watch: false, token: TOKEN, logger: quiet });
  await first.ready;
  const served = await serve(first);
  const located = await fetch(`${served.origin}/__gallery/folder/locate`, { method: "POST", headers: { Origin: served.origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify({ path: ".drafts/old.tex" }) }).then((response) => response.json());
  assert.deepEqual([located.doc?.format, located.doc?.unlisted], ["latex", "dot"], `a .tex in a dot folder opened by its path: LaTeX, unlisted (${JSON.stringify(located)})`);
  await new Promise((resolve) => served.http.close(resolve));
  await first.close();
  // What an earlier version wrote: the same record, of the format text (its sniff, before the latex row).
  const shards = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name === "files.json") shards.push(full);
    }
  };
  await walk(process.env.GALLERY_DATA_DIR);
  let changed = 0;
  const textOf = (value) => {
    if (Array.isArray(value)) value.forEach(textOf);
    else if (value && typeof value === "object") {
      if (value.relativePath === ".drafts/old.tex" && value.format === "latex") {
        value.format = "text";
        changed += 1;
      }
      Object.values(value).forEach(textOf);
    }
  };
  for (const shard of shards) {
    const json = JSON.parse(await fs.readFile(shard, "utf8"));
    const before = changed;
    textOf(json);
    if (changed > before) await fs.writeFile(shard, JSON.stringify(json));
  }
  assert.equal(changed, 1, `the record found in the registry's shard (${shards.join(", ")})`);
  // A new process's registry (this process's shared one keeps what it read): the shard as the disk has it.
  const fresh = createFileRegistry({ data: process.env.GALLERY_DATA_DIR, rootOf: (each) => (each === "lat3x1" ? older : null), states: createDocumentStates({ data: process.env.GALLERY_DATA_DIR }), logger: quiet });
  await fresh.load();
  assert.equal(fresh.at("lat3x1", ".drafts/old.tex")?.format, "text", "the registry reads the earlier version's record");
  const second = createFolderRuntime({ id: "fp-lat3x1", root: older, state: olderState, watch: false, token: TOKEN, logger: quiet, registry: fresh });
  await second.ready;
  try {
    let format = null;
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50))) {
      format = second.store().list({ explicit: true }).find((doc) => doc.path === ".drafts/old.tex")?.format ?? null;
      if (format === "latex") break;
    }
    assert.equal(format, "latex", "the record of an earlier version's sniff is LaTeX's now (folder-runtime.mjs: an explicit text record takes its name's format)");
  } finally {
    await second.close();
    await fresh.close();
  }
}

// ---------- the commands: read numbers its lines; check skips it ----------
try {
  const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
  const env = { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_LANGUAGE: "zh", GALLERY_DEFAULT_WORKSPACE: path.join(temporary, "default"), GALLERY_ASSETS_DIR: path.join(temporary, "assets") };
  const file = path.join(root, "refs.bib");
  const read = await run(process.execPath, [bin, "read", file], { env });
  assert.match(read.stdout, /^refs\.bib（LaTeX 源文件，3 行）/, read.stdout);
  assert.match(read.stdout, /\n1 +│ ?@article\{knuth84,|\n\s*1\D[^\n]*@article\{knuth84,/, "its lines numbered");
  const plain = await run(process.execPath, [bin, "read", file, "--format", "text"], { env });
  assert.equal(plain.stdout, "@article{knuth84,\n  title = {The \\TeX book},\n}\n", "--format text: its text alone");
  const json = JSON.parse((await run(process.execPath, [bin, "read", file, "--format", "json"], { env })).stdout);
  assert.deepEqual([json.format, json.lines], ["latex", 3]);
  const check = await run(process.execPath, [bin, "check", path.join(root, "main.tex")], { env }).catch((error) => error);
  assert.match(String(check.stdout), /skip [^\n]*main\.tex: LaTeX 源文件：Gallery 不编译它/, String(check.stdout));
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}

console.log("Checked LaTeX sources: the colors of TeX (stex made calm: no red, math in equations, verbatim, addresses, a % after a number), BibTeX read as BibTeX reads it (an @ after a % an entry, a % in an entry none, @comment the word alone, OPT fields off) and its styles, Ctrl+/ with % in a .tex and a .bst, in a .bib what BibTeX and biber read as off (an entry in @comment, a field OPT, % outside entries); the outline (sections by their lines, a .dtx's, a .bib's entries as BibTeX reads them); the scan (no compile output), the card, the tree, 显示哪些格式, the search of their words; the page (language by extension, editable, versions); edits keeping a byte-order mark and CRLF or LF; an earlier version's text record of a .tex read as LaTeX; gallery read and gallery check.");

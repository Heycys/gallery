import { createHash } from "node:crypto";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfm } from "micromark-extension-gfm";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import { frontmatter } from "micromark-extension-frontmatter";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { alignText } from "./align.mjs";
import { cjkEmphasis } from "./cjk-emphasis.mjs";
import { boundTree, deepLines, frontMatterEnd, maskLines } from "./deep.mjs";
import { BODY_END, cutText, mayHoldBoxes, mayHoldFolds, mayHoldMarks, placed, scanFolds, settle } from "./folds.mjs";
import { formulaBlocks, mayHoldFormulas } from "./math-block.mjs";
import { UNDERSCORE, formulasBefore, inlineFormulas } from "./math-text.mjs";
import { blockComments, mayHoldBlockComments, obsidianMarks, obsidianMarksFromMarkdown } from "./obsidian-marks.mjs";
import { obsidianTasks } from "./obsidian-tasks.mjs";
import "./micromark-fix.mjs"; // micromark's EditMap without its copy of every event at each container closed (O(n²))
import { FinishedTokenizerUsed, finishedTokenizers } from "./micromark-light.mjs"; // the tokenizers micromark is done with let go (memory)

// Reading a Markdown file: CommonMark with GFM, formulas in every
// spelling Agents write (one $ each side by Pandoc's rule and a price's, \(x\): math-text.mjs; $$ and \[ \] as blocks: math-block.mjs; GitHub's
// own $`x`$ and ```math: formulasOf), * _ ~ by the CJK-friendly amendment
// (cjk-emphasis.mjs), ==highlights== by a strict rule (highlight-sides.mjs strictSides) and front matter (YAML ---, TOML +++), always on; in an
// Obsidian vault (`obsidian`, its folder's dialect) its ==highlights== as Obsidian reads them, a strikethrough of ~~ alone (a lone ~ words, as Obsidian reads it) and a task of
// any one character in its box (`- [/] x`, done: obsidian-tasks.mjs). Only
// the syntax tree is used, never the parser's HTML (the view is ours: render.mjs). The file's BOM is taken off before parsing and put back when it is written, so that
// every offset is one of the string without it, in UTF-16 code units; its line endings stay as written (CRLF too).

const FRONT_MATTER = ["yaml", "toml"];
const FRONT = frontmatter(FRONT_MATTER);
const GFM = gfm();
const INLINE_FORMULAS = inlineFormulas();
const OPTIONS = {
  // (cjkEmphasis after GFM: its constructs for * _ ~ are tried before GFM's and micromark's own.)
  extensions: [GFM, cjkEmphasis(GFM), INLINE_FORMULAS, FRONT, obsidianMarks({ strict: true }), finishedTokenizers],
  mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown(), frontmatterFromMarkdown(FRONT_MATTER), obsidianMarksFromMarkdown()],
};
// A vault's (the Obsidian alignment's S5): GFM's strikethrough of two ~ alone, its own and the amendment's, and ==highlights==;
// (S7) a task's status of Obsidian's (obsidian-tasks.mjs).
const VAULT_GFM = gfm({ singleTilde: false });
const MARKS = obsidianMarks();
const VAULT_OPTIONS = {
  extensions: [VAULT_GFM, cjkEmphasis(VAULT_GFM, { single: false }), INLINE_FORMULAS, FRONT, MARKS, obsidianTasks(), finishedTokenizers],
  mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown(), frontmatterFromMarkdown(FRONT_MATTER), obsidianMarksFromMarkdown()],
};
const optionsOf = (obsidian) => (obsidian ? VAULT_OPTIONS : OPTIONS);
// The same without letting tokenizers go (micromark-light.mjs): what a parse reads the text with again when micromark used one
// it was done with (FinishedTokenizerUsed: never on the micromark it was made against).
const WHOLE = (options) => ({ ...options, extensions: options.extensions.filter((extension) => extension !== finishedTokenizers) });
function readMarkdown(md, options) {
  try {
    return fromMarkdown(md, options);
  } catch (error) {
    if (!(error instanceof FinishedTokenizerUsed)) throw error;
    return fromMarkdown(md, WHOLE(options));
  }
}

// A text read with its formula blocks (math-block.mjs: they are found in `source` itself): one whose container ends before it closes is none, and the text
// read once more; a few rounds of that, then with those alone that stand on one line.
const FORMULA_ROUNDS = 6;
function formulaRead(source, options, read) {
  if (!mayHoldFormulas(source)) return read(source, options);
  const refused = new Set();
  for (let round = 0; ; round++) {
    const late = [];
    const tree = read(source, { ...options, extensions: [...options.extensions, formulaBlocks(source, { refused, late, short: round >= FORMULA_ROUNDS })] });
    if (!late.length) return tree;
    for (const at of late) refused.add(at);
  }
}
// GitHub's other two spellings, which micromark reads as what they look like: `` $`x`$ ``, a formula of `x` in backticks (GitHub takes them off, so
// that no other mark in it is read), and a ```math fence, a code block whose info string is that word alone (one closed: an unclosed one is code to
// the end of its container). Each made the formula it is, whoever reads the tree.
const CODED = /\$`|(?:`{3}|~{3})[ \t]*math[ \t]*(?:[\r\n]|$)/;
function formulasOf(tree, md) {
  if (!CODED.test(md)) return tree;
  const visit = (node) => {
    if (node.type === "inlineMath" && node.position && /^\$`[^`]+`$/.test(`$${node.value}`) && md.startsWith("$`", node.position.start.offset)) node.value = node.value.slice(1, -1);
    else if (node.type === "code" && node.lang === "math" && !node.meta && /(?:\r\n|\n|\r)[ \t>]*(?:`{3,}|~{3,})[ \t]*$/.test(md.slice(node.position.start.offset, node.position.end.offset))) {
      node.type = "math";
      delete node.lang;
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return tree;
}

// A vault's text read (by `read`, with `options`, a vault's): read again, its block comments' == words (obsidian-marks.mjs
// blockComments, found in the text nodes of the first read), when it may hold one; else the first read. (A comment on one line
// the first read guards itself.)
function vaultRead(source, options, read) {
  const tree = read(source, options);
  if (!mayHoldBlockComments(source)) return tree;
  const blocks = blockComments(source, tree);
  if (!blocks.length) return tree;
  return read(source, { ...options, extensions: options.extensions.map((extension) => (extension === MARKS ? obsidianMarks({ blocks }) : extension)) });
}

// A fold's title (its <summary>'s words: wraps.mjs), read as the words of one paragraph: HTML's inline tags and Markdown's inline marks,
// no block in it (`1. 概述`, `# 标题` and `- x` are words there) and no backslash escape (HTML has none: `D:\.cache` keeps its own,
// as GitHub shows it; Gallery writes a character reference where it needs one). An underscore is words too: titles name files and
// functions (`__init__.py`), and GitHub shows them so; bold and italic there are `**` and `*`, as people write them.
const TITLE_NONE = ["list", "headingAtx", "thematicBreak", "blockQuote", "codeIndented", "codeFenced", "htmlFlow", "definition", "setextUnderline", "table", "mathFlow", "gfmFootnoteDefinition", "tasklistCheck", "obsidianTaskStatus", "characterEscape", "hardBreakEscape"];
const titleOptions = (options) => ({ ...options, extensions: [...options.extensions.filter((extension) => extension !== FRONT), { disable: { null: TITLE_NONE } }] });
const TITLE_OPTIONS = titleOptions(OPTIONS);
const VAULT_TITLE_OPTIONS = titleOptions(VAULT_OPTIONS);
// What may be anything but a character of a title.
const TITLE_MARKS = /[*~`<&$[\]=%#@^\r\n]|\\\(|www\.|:\/\/|[ \t]{2}/i;
/**
 * The words of a fold's title in md[start, end) as inline nodes (mdast's, their ranges in `md`), the prefixes of its later lines (the
 * marks of the `quotes` quotes it stands in, no more of them: a > past those is a word of it) and the spaces at its ends left out,
 * the lines of nothing but them too: { nodes, start, end }.
 */
export function readTitle(md, start, end, { obsidian = false, quotes = 0 } = {}) {
  const prefix = new RegExp(`^(?:[ \\t]*>){0,${quotes}}[ \\t]*`);
  if (quotes) {
    let [from, to, at] = [end, end, start];
    for (const line of md.slice(start, end).split(/(?<=\n|\r(?!\n))/)) {
      const words = at === start ? line : line.slice(prefix.exec(line)[0].length);
      if (words.trim()) {
        from = Math.min(from, at + line.length - words.trimStart().length);
        to = at + line.trimEnd().length;
      }
      at += line.length;
    }
    [start, end] = [from, to];
  }
  while (start < end && /\s/.test(md[start])) start++;
  while (end > start && /\s/.test(md[end - 1])) end--;
  const source = md.slice(start, end);
  const at = (from, to) => ({ start: { offset: from }, end: { offset: to } });
  if (!source) return { nodes: [], start, end };
  if (!TITLE_MARKS.test(source)) return { nodes: [{ type: "text", value: source, position: at(start, end) }], start, end };
  // Its lines without what stands before their words (a quote's marks, indentation), and where each character of them is.
  let text = "";
  const places = [];
  for (const line of source.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)) {
    if (!line[0]) break;
    const lead = line.index === 0 ? 0 : prefix.exec(line[1])[0].length;
    for (let index = lead; index < line[0].length; index++) places.push(start + line.index + index);
    text += line[0].slice(lead);
  }
  const tree = formulasOf(readMarkdown(text.replaceAll("_", UNDERSCORE), obsidian ? VAULT_TITLE_OPTIONS : TITLE_OPTIONS), text);
  repairPositions(tree, text);
  const block = tree.children.length === 1 && tree.children[0].type === "paragraph" ? tree.children[0] : null;
  if (!block) return { nodes: [{ type: "text", value: source, position: at(start, end) }], start, end };
  const visit = (node) => {
    for (const key of ["value", "url", "title", "alt", "label", "identifier"]) if (typeof node[key] === "string") node[key] = node[key].replaceAll(UNDERSCORE, "_");
    if (node.position) node.position = at(places[node.position.start.offset] ?? end, node.position.end.offset > 0 ? places[node.position.end.offset - 1] + 1 : start);
    for (const child of node.children ?? []) visit(child);
  };
  for (const node of block.children) visit(node);
  return { nodes: block.children, start, end };
}
/** Whether `written` in a fold's title reads as the plain words `text`, on a vault's page too. */
export function titlePlain(written, text) {
  return [false, true].every((obsidian) => {
    const { nodes } = readTitle(written, 0, written.length, { obsidian });
    const plain = text.trim();
    return plain ? nodes.length === 1 && nodes[0].type === "text" && nodes[0].value === plain : nodes.length === 0;
  });
}

const BOM = String.fromCharCode(0xfeff);

export const hashText = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/**
 * The syntax tree of Markdown text (no BOM in it), every node of it with its range in the text. `extensions`: more of
 * micromark's, read after the file's own (the reading panel's, snippet.mjs: no block of HTML opened by a tag whose words
 * it drops); a file is always read without. `obsidian`: read as a vault's (above).
 */
export function parseTree(md, extensions = null, { obsidian = false } = {}) {
  const base = optionsOf(obsidian);
  const options = extensions ? { ...base, extensions: [...base.extensions, ...extensions] } : base;
  const tree = formulasOf(formulaRead(md, options, (source, own) => (obsidian ? vaultRead(source, own, readMarkdown) : readMarkdown(source, own))), md);
  repairPositions(tree, md);
  return tree;
}

// The nodes GFM's autolink literals leave with no range: those its transform (mdast-util-gfm-autolink-literal, a find
// and replace over the text nodes once parsed) cuts a text node into where the tokenizer did not find the link (one
// after an ideographic space, say). A run of them stands where the text node stood: between the siblings around it,
// or the edge of its parent's content; their values together are lined up with that source (align.mjs) and each takes
// its part. A run that does not line up stays without a range (the view then maps none of its characters).
const lines = (value) => value.replace(/\r\n?/g, "\n");
const textOf = (node) => (node.type === "text" ? node.value : (node.children ?? []).map(textOf).join(""));
export function contentEdges(md, parent) {
  const start = parent.position.start.offset;
  const end = parent.position.end.offset;
  const head = md.slice(start, Math.min(end, start + 40));
  const tail = md.slice(Math.max(start, end - 80), end);
  const cut = (pattern) => tail.length - (pattern.exec(tail)?.[0].length ?? 0);
  switch (parent.type) {
    case "paragraph":
      return [start, end];
    case "heading": {
      const atx = /^ {0,3}#{1,6}(?:[ \t]+|(?=[\r\n]|$))/.exec(head);
      if (atx) {
        // In an empty heading the same spaces can follow the opener and precede the closer.
        const from = start + atx[0].length;
        return [from, Math.max(from, end - tail.length + cut(/(?:[ \t]+#+)?[ \t]*$/))];
      }
      return [start, end - tail.length + cut(/[ \t]*(?:\r\n|\n|\r)[ \t]*(?:=+|-+)[ \t]*$/)];
    }
    case "tableCell": {
      const open = /^\|?[ \t]*/.exec(head)[0].length;
      return [start + open, end - tail.length + cut(/[ \t]*(?<!\\)\|?[ \t]*$/)];
    }
    case "emphasis":
    case "strong":
    case "delete": {
      const marker = /^(?:\*+|_+|~+)/.exec(head)?.[0].length ?? 0;
      return [start + marker, end - marker];
    }
    case "highlight":
      return [start + 2 + (parent.color ? 2 : 0), end - 2];
    default:
      return null;
  }
}
function repairPositions(node, md) {
  const kids = node.children;
  if (!kids) return;
  for (let index = 0; index < kids.length; index++) {
    if (kids[index].position) continue;
    let last = index;
    while (last + 1 < kids.length && !kids[last + 1].position) last++;
    const run = kids.slice(index, last + 1);
    const edges = node.position ? contentEdges(md, node) : null;
    const from = index > 0 ? kids[index - 1].position.end.offset : edges?.[0];
    const to = last + 1 < kids.length ? kids[last + 1].position.start.offset : edges?.[1];
    if (from !== undefined && to !== undefined && run.every((each) => each.type === "text" || (each.type === "link" && each.children.every((child) => child.type === "text")))) {
      const values = run.map((each) => lines(textOf(each)));
      const aligned = alignText(md, from, to, values.join(""));
      if (aligned) {
        let at = 0;
        run.forEach((each, place) => {
          const length = values[place].length;
          if (length === 0) return;
          const position = { start: { offset: aligned.from[at] }, end: { offset: aligned.to[at + length - 1] } };
          each.position = position;
          for (const child of each.children ?? []) child.position = position;
          at += length;
        });
      }
    }
    index = last;
  }
  for (const child of kids) repairPositions(child, md);
}

// A file's tree read within the bounds of deep.mjs (md-closing, 2026-12-12): the lines that could nest past them masked before
// micromark reads them, each block of the top level holding a node too deep (or a masked line) made a "deep" node, and only
// then the transforms of the mdast extensions (GFM's autolink literals: a find and replace that recurses through the whole
// tree), which fromMarkdown would have run before: here after the bound, in the order it runs them, so that a file within the
// bounds is read into the very tree parseTree makes of it (tests/unit/markdown-deep.mjs holds it so).
// (Each set of options its own transforms: a vault's are its own extensions' too.)
function fileOptions(options) {
  const transforms = [];
  const deferred = (extension) => {
    if (Array.isArray(extension)) return extension.map(deferred);
    const { transforms: own, ...rest } = extension;
    if (own) transforms.push(...own);
    return rest;
  };
  return { options: { extensions: options.extensions, mdastExtensions: options.mdastExtensions.map(deferred) }, transforms };
}
const FILE_OPTIONS = fileOptions(OPTIONS);
const VAULT_FILE_OPTIONS = fileOptions(VAULT_OPTIONS);
// The same as Gallery 0.5.4 and before read a file (`before`: parseMarkdown).
const FORMULAS_BEFORE = formulasBefore();
const asBefore = ({ options, transforms }) => ({ options: { ...options, extensions: options.extensions.map((extension) => (extension === INLINE_FORMULAS ? FORMULAS_BEFORE : extension)) }, transforms });
const FILE_OPTIONS_BEFORE = asBefore(FILE_OPTIONS);
const VAULT_FILE_OPTIONS_BEFORE = asBefore(VAULT_FILE_OPTIONS);
function boundedTree(md, obsidian, before = false) {
  const lines = deepLines(md);
  const { options, transforms } = obsidian ? (before ? VAULT_FILE_OPTIONS_BEFORE : VAULT_FILE_OPTIONS) : before ? FILE_OPTIONS_BEFORE : FILE_OPTIONS;
  const source = maskLines(md, lines);
  const read = (text, own) => (obsidian ? vaultRead(text, own, readMarkdown) : readMarkdown(text, own));
  let tree = before ? read(source, options) : formulaRead(source, options, read);
  boundTree(tree, lines);
  if (!before) formulasOf(tree, source);
  for (const transform of transforms) tree = transform(tree) || tree;
  return tree;
}
// The file's tree: its folds (`<details>`) read in every spelling (folds.mjs), the blank lines a compact one has not read in for the
// parse alone and every range put back to the file's. Read once more only where a tag the scan took for one is none, or the other way
// round (one in code it did not see); a text of no fold as it is. So too the containers between two lines of colons (`::: tip` … `:::`), each of
// the two lines a paragraph of its own whatever stands right above and under it, and those whose blocks stand in under their opening (`!!! note`).
const FOLD_ROUNDS = 5;
const fileTree = (md, obsidian, before) => foldedTree(md, obsidian, !before && mayHoldBoxes(md), before).tree;
/**
 * The blank lines read into `md` around the tags of its folds, where a compact spelling has none: [{ at, remove, text }] in the file's
 * order (folds.mjs's cuts): what put.mjs writes in where an edit cannot be written without. (None around the lines of a container of colons:
 * those are read so with no blank line in every tool that has them, and so by Gallery.)
 */
export const foldBreaks = (md, { obsidian = false } = {}) => (mayHoldFolds(md) ? foldedTree(md, obsidian).cuts.filter((cut) => cut.text !== "" && !cut.box).map((cut) => (cut.file === undefined ? cut : { ...cut, text: cut.file })) : []);
/**
 * `md` as the parse reads it where it holds folds (the blank lines its tags need put in, a body indented as HTML's is at its own
 * indentation): what a reader of the bare syntax tree (parseTree) gives it, so that it finds what the page shows in one. Its offsets are
 * that text's, not the file's.
 */
export function foldedText(md, { obsidian = false } = {}) {
  // (A body's end put in for the pairing alone: no comment of the file's. A title's quotes: as they are.)
  return mayHoldFolds(md) || mayHoldBoxes(md) ? cutText(md, foldedTree(md, obsidian).cuts.map((cut) => (cut.end ? { ...cut, text: cut.text.slice(0, -BODY_END.length) } : cut.quote ? { ...cut, text: '"' } : cut))).text : md;
}
/**
 * What `md` has of containers between two lines of colons, and of those written by their indentation, as the page reads it: { boxes, loose }
 * (markdown-folds.mjs scanFolds: those it reads, and what of them it shows as words: not closed, closing none, of a name it does not know, of no body).
 */
export function colonBoxes(md, { obsidian = false } = {}) {
  return md.includes(":::") || mayHoldMarks(md) ? foldedTree(md, obsidian, true) : { boxes: [], loose: [] };
}
function foldedTree(md, obsidian, boxes = mayHoldBoxes(md), before = false) {
  if (boxes || mayHoldFolds(md)) {
    const said = new Map();
    const split = new Set();
    const eol = lineEnding(md);
    const from = frontMatterEnd(md);
    for (let round = 0; round < FOLD_ROUNDS; round++) {
      const scan = scanFolds(md, { eol, said, split, from, boxes, asides: !before });
      const cut = cutText(md, scan.cuts);
      const tree = boundedTree(cut.text, obsidian, before);
      if (!settle(tree, scan, cut, said, split)) continue;
      if (scan.cuts.length) placed(tree, cut);
      repairPositions(tree, md);
      return { tree, cuts: scan.cuts, boxes: scan.boxes, loose: scan.loose };
    }
  }
  const tree = boundedTree(md, obsidian, before);
  repairPositions(tree, md);
  return { tree, cuts: [], boxes: [], loose: [] };
}

/**
 * A file's text read as Markdown: { md (the text without its BOM), bom, eol (the line ending most of its lines end
 * with, "\n" when it has none), finalNewline, tree, hash (of md), obsidian }. The tree within the bounds of deep.mjs: a block of
 * the top level nested past them a node { type: "deep", position } (the view's grey line). `obsidian`: read as a vault's
 * (above; syntaxOf of the folder's dialect). `before`: as Gallery 0.5.4 and before read it (render.mjs unitsBefore), its containers between two lines
 * of colons the words they are, its <aside>s the HTML they are, and no formula but `$x$`, `$$x$$` amid words and `$$` alone on its lines.
 */
export function parseMarkdown(file, { obsidian = false, before = false } = {}) {
  const bom = file.startsWith(BOM);
  const md = bom ? file.slice(1) : file;
  return { md, bom, eol: lineEnding(md), finalNewline: /(?:\r\n|\n|\r)$/.test(md), tree: fileTree(md, Boolean(obsidian), before), hash: hashText(md), obsidian: Boolean(obsidian) };
}

/** The syntax a folder's dialect reads its Markdown with: parseMarkdown's options ({ obsidian }). */
export const syntaxOf = (dialect) => ({ obsidian: Boolean(dialect?.obsidian) });

/** The file a Markdown text is written as: its BOM put back when the file had one. */
export const fileOf = (md, { bom = false } = {}) => (bom ? BOM + md : md);

/** The line ending most lines of `text` end with: "\r\n", "\n" or "\r" ("\n" for none). */
export function lineEnding(text) {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 13) {
      if (text.charCodeAt(at + 1) === 10) {
        crlf++;
        at++;
      } else cr++;
    } else if (code === 10) lf++;
  }
  if (crlf > lf && crlf >= cr) return "\r\n";
  if (cr > lf && cr > crlf) return "\r";
  return "\n";
}

// What a character reference reads as, asked of the parser itself so that it is CommonMark's (the HTML entity list,
// numeric references, U+FFFD for invalid ones): null for one that is no reference (it stays as written).
const REFERENCES = new Map();
export function referenceValue(reference) {
  if (!REFERENCES.has(reference)) {
    const paragraph = parseTree(reference).children[0];
    const text = paragraph?.type === "paragraph" && paragraph.children.length === 1 && paragraph.children[0].type === "text" ? paragraph.children[0].value : null;
    REFERENCES.set(reference, text === null || text === reference ? null : text);
  }
  return REFERENCES.get(reference);
}

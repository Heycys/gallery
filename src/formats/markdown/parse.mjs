import { createHash } from "node:crypto";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfm } from "micromark-extension-gfm";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import { frontmatter } from "micromark-extension-frontmatter";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { alignText } from "./align.mjs";
import { cjkEmphasis } from "./cjk-emphasis.mjs";
import { boundTree, deepLines, maskLines } from "./deep.mjs";
import { githubMath } from "./math-text.mjs";
import { blockComments, mayHoldBlockComments, obsidianMarks, obsidianMarksFromMarkdown } from "./obsidian-marks.mjs";
import { obsidianTasks } from "./obsidian-tasks.mjs";
import "./micromark-fix.mjs"; // micromark's EditMap without its copy of every event at each container closed (O(n²))
import { FinishedTokenizerUsed, finishedTokenizers } from "./micromark-light.mjs"; // the tokenizers micromark is done with let go (memory)

// Reading a Markdown file: CommonMark with GFM, $ and $$
// formulas (one $ each side by Pandoc's rule and a price's: math-text.mjs), * _ ~ by the CJK-friendly amendment
// (cjk-emphasis.mjs) and front matter (YAML ---, TOML +++), always on; in an Obsidian vault (`obsidian`, its folder's dialect)
// its ==highlights== too (obsidian-marks.mjs), a strikethrough of ~~ alone (a lone ~ words, as Obsidian reads it) and a task of
// any one character in its box (`- [/] x`, done: obsidian-tasks.mjs). Only
// the syntax tree is used, never the parser's HTML (the view is ours: render.mjs). The file's BOM is taken off before parsing and put back when it is written, so that
// every offset is one of the string without it, in UTF-16 code units; its line endings stay as written (CRLF too).

const FRONT_MATTER = ["yaml", "toml"];
const GFM = gfm();
const OPTIONS = {
  // (cjkEmphasis after GFM: its constructs for * _ ~ are tried before GFM's and micromark's own.)
  extensions: [GFM, cjkEmphasis(GFM), githubMath(), frontmatter(FRONT_MATTER), finishedTokenizers],
  mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown(), frontmatterFromMarkdown(FRONT_MATTER)],
};
// A vault's (the Obsidian alignment's S5): GFM's strikethrough of two ~ alone, its own and the amendment's, and ==highlights==;
// (S7) a task's status of Obsidian's (obsidian-tasks.mjs).
const VAULT_GFM = gfm({ singleTilde: false });
const MARKS = obsidianMarks();
const VAULT_OPTIONS = {
  extensions: [VAULT_GFM, cjkEmphasis(VAULT_GFM, { single: false }), githubMath(), frontmatter(FRONT_MATTER), MARKS, obsidianTasks(), finishedTokenizers],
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
  const tree = obsidian ? vaultRead(md, options, readMarkdown) : readMarkdown(md, options);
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
function fileTree(md, obsidian) {
  const lines = deepLines(md);
  const { options, transforms } = obsidian ? VAULT_FILE_OPTIONS : FILE_OPTIONS;
  const source = maskLines(md, lines);
  let tree = obsidian ? vaultRead(source, options, readMarkdown) : readMarkdown(source, options);
  boundTree(tree, lines);
  for (const transform of transforms) tree = transform(tree) || tree;
  repairPositions(tree, md);
  return tree;
}

/**
 * A file's text read as Markdown: { md (the text without its BOM), bom, eol (the line ending most of its lines end
 * with, "\n" when it has none), finalNewline, tree, hash (of md), obsidian }. The tree within the bounds of deep.mjs: a block of
 * the top level nested past them a node { type: "deep", position } (the view's grey line). `obsidian`: read as a vault's
 * (above; syntaxOf of the folder's dialect).
 */
export function parseMarkdown(file, { obsidian = false } = {}) {
  const bom = file.startsWith(BOM);
  const md = bom ? file.slice(1) : file;
  return { md, bom, eol: lineEnding(md), finalNewline: /(?:\r\n|\n|\r)$/.test(md), tree: fileTree(md, Boolean(obsidian)), hash: hashText(md), obsidian: Boolean(obsidian) };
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

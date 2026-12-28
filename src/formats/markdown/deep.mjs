import { closingsOf } from "./sanitize.mjs";

// A Markdown file nested past what Gallery reads (md-closing, 2026-12-12; the user's word of that day, said of HTML blocks and
// held to Markdown's own nesting too: 嵌套极深的 HTML 块显示成灰色的提示块，原文不动). Two thousand quotes in one another, twenty
// thousand * around one word, list items in list items in list items: the parser's own transforms (GFM's autolink literals, a
// visit by recursion) and every walk of the tree after them (the view, put, the checks) went one call deeper for each level
// until the stack overflowed (RangeError), and micromark itself is quadratic in some of them (a line of 20,000 "- " took 108
// seconds, 20,000 * either side of a word 18). So a file is read within one bound, MARKDOWN_DEEPEST, the depth of its syntax
// tree: a node's depth is one more than its parent's, and one more for each pair of the file's own inline HTML open around it
// (<b><b>…</b></b>: sanitize.mjs closingsOf, as the view pairs them). A block of the file's top level that holds anything
// deeper is read as none of what it holds: a node { type: "deep", position } in its place, which the view shows as a grey line
// saying so (render.mjs: a read-only block, div.doc-md-limit), its source in the file as it was, moved whole and written back
// byte for byte as any read-only block. The walk that finds it is a loop over a stack of its own, linear.
//
// Before the parse, a line no file written to be read has (deepLines, linear): one whose leading markers (>, list markers and
// footnotes' labels, and the indentation before its first list marker or label, two columns a level: deepLine below) could
// hold more than MARKDOWN_DEEPEST containers, or one with a run of * or _ longer than MARKDOWN_RUN_MOST (a thematic break
// aside) is masked: from its first character that is no space or tab to its end each code unit an "x", so that micromark sees
// words where the depth was (its time bounded, the offsets kept), and the block of the top level it stands in is read as deep.
// A line of the front matter is never masked (the yaml package reads it, not micromark). parse.mjs parseMarkdown does all of
// it; the trees of every other file are the parser's as they were (the transforms run after the bound, in their order, on the
// same tree).
//
// The bounds are far past any file written to be read (of 30,575 Markdown files of this
// machine the deepest tree is 18, the longest run of * 11 and of _ 43, no line masked) and far within what Chrome builds and
// the stack holds (a view's elements nest about as deep as its tree, Chrome's parser nests at most 512, an HTML block's safe
// preview adds at most 256 more: sanitize.mjs HTML_DEEPEST).

/** The deepest a Markdown file's syntax tree is read: a node's depth is its parent's and one, and one for each pair of inline HTML around it. */
export const MARKDOWN_DEEPEST = 128;
/** The longest run of * or _ in a line micromark reads: one longer nests half as deep at the least (strong in strong). */
export const MARKDOWN_RUN_MOST = MARKDOWN_DEEPEST;

const SPACE = 32;
const TAB = 9;
const MASK = "x";

// Where the front matter ends (micromark-extension-frontmatter's: the first line --- or +++ alone, spaces and tabs after it,
// and a line of the same closing it), else 0.
export function frontMatterEnd(md) {
  const open = /^(---|\+\+\+)[ \t]*(?:\r\n|\n|\r)/.exec(md);
  if (!open) return 0;
  const close = new RegExp(`(?:\\r\\n|\\n|\\r)${open[1] === "---" ? "---" : "\\+\\+\\+"}[ \\t]*(?=\\r\\n|\\n|\\r|$)`, "g");
  close.lastIndex = open[0].length - 1 - (open[0].endsWith("\r\n") ? 1 : 0);
  const found = close.exec(md);
  return found ? found.index + found[0].length : 0;
}

// Whether a line [start, end) of `md` could nest past the bound (above): its leading markers, or a long run of * or _. The
// containers a line holds are those it goes on with (a quote by its >, a list item or a footnote's definition by indentation:
// at least two columns for each one in another) and those it opens (each a marker: a >, a list marker, a footnote's label).
// What it goes on with stands before the first it opens, and a list marker or a label always opens one (an item and a
// definition go on by indentation alone): so the line holds no more than its markers and half the columns of spaces and tabs
// before its first list marker or label (else its last >), the one space a > takes with it aside. A line that opens nothing
// holds no more than the lines before it. So no line of a file within the bound passes it: linear, and with no parse.
// A footnote's label as micromark-extension-gfm-footnote reads one, or more (never fewer, else a line of labels it reads nests
// past the count): a backslash and any one character after it, or any character but [, ], a backslash, a space or a tab (only
// those end it there: a no-break space or an ideographic one is a character of the label, as is ] after a backslash), up to
// 999 of them (LABEL_MOST: the window it is looked for in holds them, and the [^ and ]: around them).
const FOOTNOTE_LABEL = /^\[\^(?:\\[\s\S]|[^[\]\\ \t])+\]:/;
const LABEL_MOST = 999 + 4;
function deepLine(md, start, end) {
  let at = start;
  let markers = 0;
  let columns = 0; // spaces and tabs so far, a >'s own space aside
  let counted = 0; // those before the last marker, and none past the first list marker or label
  let listed = false;
  while (at < end) {
    const code = md.charCodeAt(at);
    if (code === SPACE || code === TAB) {
      columns += code === TAB ? 4 : 1;
      at++;
      continue;
    }
    const next = at + 1 < end ? md.charCodeAt(at + 1) : SPACE;
    let past = 0; // where a list marker or a label ends
    if (code === 62 /* > */) {
      markers++;
      if (!listed) counted = columns;
      at++;
      if (next === SPACE) at++;
      else if (next === TAB) {
        columns += 3;
        at++;
      }
      continue;
    }
    if ((code === 45 /* - */ || code === 43 /* + */ || code === 42 /* * */) && (next === SPACE || next === TAB)) past = at + 1;
    else if (code >= 48 && code <= 57) {
      let digits = at;
      while (digits < end && digits - at < 10 && md.charCodeAt(digits) >= 48 && md.charCodeAt(digits) <= 57) digits++;
      const mark = digits < end ? md.charCodeAt(digits) : 0;
      const after = digits + 1 < end ? md.charCodeAt(digits + 1) : SPACE;
      if (digits - at <= 9 && (mark === 46 /* . */ || mark === 41 /* ) */) && (after === SPACE || after === TAB)) past = digits + 1;
    } else if (code === 91 /* [ */ && next === 94 /* ^ */) {
      const label = FOOTNOTE_LABEL.exec(md.slice(at, Math.min(end, at + LABEL_MOST)));
      if (label) past = at + label[0].length;
    }
    if (!past) break;
    markers++;
    if (!listed) counted = columns;
    listed = true;
    at = past;
  }
  if (markers > 0 && markers + Math.floor(counted / 2) > MARKDOWN_DEEPEST) return true;
  // A run of * or _ longer than the most, in a line whose content (past its markers) is not a thematic break (its one character
  // and spaces alone). Whether it is one is a question of the line and the character, not of the run: asked once a character
  // (`breaks`, a bit for each), else a line of many long runs (a thematic break of runs of 129 *) is read once for each run.
  const content = at;
  let breaks = 0;
  for (let run = start; run < end; run++) {
    const code = md.charCodeAt(run);
    if (code !== 42 && code !== 95) continue;
    let last = run;
    while (last < end && md.charCodeAt(last) === code) last++;
    const bit = code === 42 ? 1 : 2;
    if (last - run > MARKDOWN_RUN_MOST && !(breaks & bit)) {
      let other = false;
      for (let each = content; each < end && !other; each++) {
        const one = md.charCodeAt(each);
        other = one !== code && one !== SPACE && one !== TAB;
      }
      if (other) return true;
      breaks |= bit;
    }
    run = last - 1;
  }
  return false;
}

/**
 * The lines of Markdown text `md` (no BOM) that could nest past the bounds (above), each [start, end) from its first character
 * that is no space or tab to its end (its line ending not in it), in order; none in the front matter.
 */
export function deepLines(md) {
  const found = [];
  let at = frontMatterEnd(md);
  while (at <= md.length) {
    let end = at;
    while (end < md.length && md.charCodeAt(end) !== 10 && md.charCodeAt(end) !== 13) end++;
    if (end > at && deepLine(md, at, end)) {
      let from = at;
      while (from < end && (md.charCodeAt(from) === SPACE || md.charCodeAt(from) === TAB)) from++;
      found.push([from, end]);
    }
    if (end >= md.length) break;
    at = end + (md.charCodeAt(end) === 13 && md.charCodeAt(end + 1) === 10 ? 2 : 1);
  }
  return found;
}

/** `md` with each of `lines` (deepLines') an "x" for each of its code units: the same length, its other characters as they were. */
export function maskLines(md, lines) {
  if (lines.length === 0) return md;
  const parts = [];
  let done = 0;
  for (const [start, end] of lines) {
    parts.push(md.slice(done, start), MASK.repeat(end - start));
    done = end;
  }
  parts.push(md.slice(done));
  return parts.join("");
}

// Whether `node` (at depth `depth`) holds a node deeper than `most` (above): a loop over a stack of its own; the pairs of inline
// HTML among a node's children (closingsOf) counted at each child they stand around, crossed ones too.
function deeper(node, depth, most) {
  const stack = [node, depth];
  while (stack.length) {
    const at = stack.pop();
    const each = stack.pop();
    if (at > most) return true;
    const kids = each.children;
    if (!kids || kids.length === 0) continue;
    let around = null;
    if (kids.some((kid) => kid.type === "html")) {
      const closes = closingsOf(kids);
      const steps = new Int32Array(kids.length + 1);
      for (let index = 0; index < kids.length; index++) {
        if (closes[index] > index + 1) {
          steps[index + 1]++;
          steps[closes[index]]--;
        }
      }
      around = steps;
      for (let index = 1; index < kids.length; index++) around[index] += around[index - 1];
    }
    for (let index = 0; index < kids.length; index++) stack.push(kids[index], at + 1 + (around ? around[index] : 0));
  }
  return false;
}

/**
 * Parsed tree `tree` (its transforms not yet run) read within the bounds (above): each block of its top level that holds a node
 * deeper than MARKDOWN_DEEPEST, or stands over a line of `masked` (deepLines'), made { type: "deep", position } in its place.
 * Returns how many were.
 */
export function boundTree(tree, masked = []) {
  const kids = tree.children ?? [];
  let made = 0;
  let line = 0;
  for (let index = 0; index < kids.length; index++) {
    const node = kids[index];
    const start = node.position?.start.offset ?? -1;
    const end = node.position?.end.offset ?? -1;
    while (line < masked.length && masked[line][1] <= start) line++;
    const over = line < masked.length && masked[line][0] < end;
    if (over || deeper(node, 1, MARKDOWN_DEEPEST)) {
      kids[index] = { type: "deep", position: node.position };
      made++;
    }
  }
  return made;
}

// Obsidian's highlight, `==words==`, read in a vault's Markdown (the Obsidian alignment's S5, docs/folders.md "Obsidian's
// highlights"): a micromark extension of the parse's (parse.mjs, a vault's options alone) and the mdast extension that makes
// its tokens a node { type: "highlight", color, children }. Written here from what Obsidian 1.15 was seen to draw (the
// alignment's table, rows D1, D2, D11–D13), not from another parser's code:
//   - a highlight opens at two `=` whose next character is no white space and is not the start of another `==`, and closes
//     at the nearest two `=` after it whose character before is no white space, the opening found first from the left
//     (the next highlight looked for after its close): `===x===` is `<mark>=x</mark>=` (a run of three or more opens at its
//     last three: two of them its marks, the third inside; `====x==` is `=<mark>=x</mark>`), `== x ==`, `a == b == c` and `=x=` are words, `==a==b` is `<mark>a</mark>b`,
//     a run's `=` left after a close may open the next; one highlight holds no other;
//   - code, a formula, an autolink, a link's address and HTML hold none (micromark's own constructs take their characters
//     first), `\=` is a character, and a `[[wikilink]]` holds none: its `==` are its target's words (render.mjs reads the
//     wikilinks of the text the parse leaves); nor does a comment, `%%…%%` on one line or a block comment (a line opening
//     with `%%` to the next `%%`): Obsidian reads a comment's words as nothing, as a code span's are code (the page shows them
//     as words, the alignment's H1, H2); of a wikilink and a comment the one opened first wins (`%%[[a]]%%` is a comment);
//   - an opening `==` followed at once by one of 🔴 🟠 🟡 🟢 🔵 🟣 gives the highlight that colour, the emoji part of its marks
//     and none of its words (Obsidian's editor:toggle-highlight-<colour> writes them so);
//   - it is inline syntax: a line of `==` under a paragraph stays a setext heading, an HTML block reads none (flow first).
// Its pairing is micromark's way for its own delimiters (as micromark-extension-gfm-strikethrough pairs `~~`): each run of `=`
// a temporary token, resolved for all of a text at once and again inside each span another construct resolves (insideSpan),
// what pairs nothing data. Resolved in place, as micromark's own resolvers are (the events array is the one micromark holds).
// Outside a vault the same words are read by a stricter rule (`strict`, 0.5.5: docs/folders.md "Highlights outside a vault"): people and
// Agents write ==重点== in any Markdown file, but `a == b`, `if x==1` and base64's `==` are words there. strictSides (src/shared/highlight-sides.mjs) says which
// `==` may open and which may close by the characters beside it; the writer asks the same (words.mjs, escape.mjs).
// And Obsidian's #tag (S6, docs/folders.md "Obsidian's tags"), which render.mjs finds among a text node's words as it finds a wikilink,
// no construct of the parse's (whether a `#` follows another inline construct is the tree's to say, not micromark's at its `#`): tagsOf,
// and the comments it holds none in, commentSpans.

import { BESIDE_TAG, strictSides } from "../../shared/highlight-sides.mjs";

const EQUALS = 61;
const HIGH = 0xd83d;
// The low halves of the six emoji after U+D83D, and the colour each says.
const COLORS = new Map([[0xdd34, "red"], [0xdfe0, "orange"], [0xdfe1, "yellow"], [0xdfe2, "green"], [0xdd35, "blue"], [0xdfe3, "purple"]]);
/** The emoji that colours a highlight, by colour (what words.mjs writes after a new coloured highlight's `==`). */
export const HIGHLIGHT_EMOJI = { red: "🔴", orange: "🟠", yellow: "🟡", green: "🟢", blue: "🔵", purple: "🟣" };
/** The colour whose emoji stands at `at` of `text` (a plain opening `==` right before it opens that colour's), else null. */
export const colourAt = (text, at) => (text.charCodeAt(at) === HIGH ? (COLORS.get(text.charCodeAt(at + 1)) ?? null) : null);

const RUN = "obsidianMarkSequenceTemporary";
const COLOR = "obsidianMarkColorTemporary";
// A wikilink or an embed among the words (render.mjs's WIKILINK).
const WIKILINK = /(!?)\[\[([^[\]\n]+?)\]\]/g;

// White space to the rule (micromark's code: null the end, below 0 a line ending, a tab or a virtual space).
const blank = (code) => code === null || code === undefined || code < 0 || /\s/.test(String.fromCharCode(code));

// The emoji after a run: its two units, taken as a token of its own, or nothing (then the run as it was).
const color = {
  partial: true,
  tokenize(effects, ok, nok) {
    return start;
    function start(code) {
      if (code !== HIGH) return nok(code);
      effects.enter(COLOR);
      effects.consume(code);
      return low;
    }
    function low(code) {
      if (!COLORS.has(code)) return nok(code);
      effects.consume(code);
      effects.exit(COLOR)._color = COLORS.get(code);
      return ok;
    }
  },
};

// A run of `=`: one temporary token, the point before each `=` and after the last kept (a split of it is made of them), and
// the characters either side (`strict`: no colour's emoji of its own: outside a vault it is a word).
const tokenizer = (strict) => function tokenizeRun(effects, ok, nok) {
  const { previous, events } = this;
  const now = () => this.now();
  const points = [];
  return start;
  function start(code) {
    if (previous === EQUALS && events.at(-1)?.[1].type !== "characterEscape") return nok(code);
    effects.enter(RUN);
    return more(code);
  }
  function more(code) {
    if (code === EQUALS) {
      points.push(now());
      effects.consume(code);
      return more;
    }
    points.push(now());
    const token = effects.exit(RUN);
    Object.assign(token, { _points: points, _before: previous, _after: code });
    if (code === HIGH && !strict) return effects.attempt(color, ok, ok)(code);
    return ok(code);
  }
};

// Whether `offset` lies in one of `spans` ([from, to) each, in order, none overlapping).
function within(spans, offset) {
  let [low, high] = [0, spans.length - 1];
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (offset < spans[middle][0]) high = middle - 1;
    else if (offset >= spans[middle][1]) low = middle + 1;
    else return true;
  }
  return false;
}

// The offsets [from, to) of what binds tighter than a highlight among the words of `events` (their outermost tokens' source),
// the one opened first winning: a [[wikilink]] or an embed, and a comment on one line, `%%…%%` (its `%%` words: a data token's,
// not code's, a formula's, HTML's, an escape's; none outside a vault, `strict`). What lies in a block comment (`blocks`, blockComments:
// the whole text's) is skipped; the caller guards it.
function guardSpans(events, blocks, strict) {
  let text = "";
  const offsets = [];
  const words = [];
  let depth = 0;
  for (const [kind, token, context] of events) {
    if (kind === "exit") {
      depth--;
      continue;
    }
    if (depth++ > 0) continue;
    const source = context.sliceSerialize(token);
    const lined = source.length === token.end.offset - token.start.offset;
    for (let index = 0; index < source.length; index++) {
      offsets.push(lined ? token.start.offset + index : -1);
      words.push(token.type === "data");
    }
    text += source;
  }
  if (!text.includes("[[") && (strict || !text.includes("%%"))) return [];
  const links = [...text.matchAll(WIKILINK)].filter((found) => text[found.index - 1] !== "\\").map((found) => [found.index, found.index + found[0].length]);
  const comment = (at) => !strict && words[at] && words[at + 1] && text.startsWith("%%", at) && !(offsets[at] >= 0 && within(blocks, offsets[at]));
  const spans = [];
  const add = (start, end) => {
    const [first, last] = [offsets[start], offsets[end - 1]];
    if (first >= 0 && last >= 0) spans.push([first, last + 1]);
  };
  let link = 0;
  for (let at = 0; at < text.length; ) {
    while (link < links.length && links[link][0] < at) link++;
    if (links[link]?.[0] === at) {
      add(...links[link]);
      at = links[link][1];
      continue;
    }
    if (comment(at)) {
      // Its close: the next %% of words on its line; none, words (or a block comment's opening, which `blocks` holds).
      let close = at + 2;
      while (close < text.length && text[close] !== "\n" && text[close] !== "\r" && !comment(close)) close++;
      if (comment(close)) {
        add(at, close + 2);
        at = close + 2;
      } else at += 2;
      continue;
    }
    at++;
  }
  return spans.sort((a, b) => a[0] - b[0]);
}

// The constructs' resolvers called once each on `events` (micromark-util-resolve-all's, as micromark calls them inside a span).
function resolveInside(constructs, events, context) {
  const called = [];
  for (const construct of constructs ?? []) {
    const resolve = construct.resolveAll;
    if (resolve && !called.includes(resolve)) {
      events = resolve(events, context);
      called.push(resolve);
    }
  }
  return events;
}

// The pairs outside a vault (strictSides), each run of `runs` its cuts: a < or > beside a run may be a tag's (`<br>==重点==`; an
// autolink's too).
const TAGGED = new Set(["htmlText", "autolink"]);
function strictPairs(runs, events) {
  const char = (code, event) => (TAGGED.has(event?.[1].type) ? BESIDE_TAG : code > 0 ? String.fromCharCode(code) : code === null || code === undefined ? "" : " ");
  const pairs = [];
  let opening = null; // { run, at }
  const closed = (run) => {
    const pair = { colored: null };
    opening.run.cuts.push({ at: opening.at, role: "open", pair });
    run.cuts.push({ at: 0, role: "close", pair });
    pairs.push(pair);
    opening = null;
  };
  for (const run of runs) {
    if (run.guarded || (run.n !== 2 && run.n !== 4)) continue;
    const [before, after] = [char(run.token._before, events[run.index - 1]), char(run.token._after, events[run.index + 2])];
    if (opening && opening.run.token.start.line !== run.token.start.line) opening = null;
    if (run.n === 4) {
      if (!opening || !strictSides(before, "").close || !strictSides("", after).open) continue;
      closed(run);
      opening = { run, at: 2 };
      continue;
    }
    const { open, close } = strictSides(before, after);
    if (close && opening) closed(run);
    else if (open) opening = { run, at: 0 };
  }
  return pairs;
}

// The pairs of a vault, each run of `runs` its cuts: the leftmost opening, the nearest close after it; then on from the close. (Which
// run may close is its own: the nearest after each run found once, from the right, so that a text of openings that never close is read
// in one pass.)
function vaultPairs(runs) {
  const closing = new Array(runs.length).fill(-1);
  for (let s = runs.length - 2; s >= 0; s--) {
    const other = runs[s + 1];
    closing[s] = !other.guarded && other.n >= 2 && (!blank(other.token._before) || other.n >= 3) ? s + 1 : closing[s + 1];
  }
  const pairs = [];
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    const left = run.n - run.free;
    if (run.guarded || left < 2) continue;
    // (Three or more left: it opens at the last three, its next character a `=`; two: before what follows them, no white space.)
    const at = left >= 3 ? run.n - 3 : !blank(run.token._after) ? run.n - 2 : -1;
    if (at < 0) continue;
    const s = closing[r];
    if (s < 0) continue;
    const close = { run: runs[s], at: blank(runs[s].token._before) ? 1 : 0, s };
    const pair = { colored: left === 2 && run.color ? run.color : null };
    run.cuts.push({ at, role: "open", pair });
    close.run.cuts.push({ at: close.at, role: "close", pair });
    close.run.free = close.at + 2;
    pairs.push(pair);
    r = close.s - 1; // (the loop's step: the close's run, whose `=` after it may open)
  }
  return pairs;
}

function resolveAllMarks(events, context, blocks, strict) {
  // The runs, in order.
  const runs = [];
  for (let index = 0; index < events.length; index++) {
    const [kind, token] = events[index];
    if (kind !== "enter" || token.type !== RUN) continue;
    const next = events[index + 2];
    runs.push({ index, token, n: token._points.length - 1, free: 0, cuts: [], color: next?.[0] === "enter" && next[1].type === COLOR ? next[1] : null });
  }
  if (runs.length < 2) return dataOf(events);
  const spans = guardSpans(events, blocks, strict);
  for (const run of runs) run.guarded = within(blocks, run.token.start.offset) || spans.some(([from, to]) => run.token.start.offset >= from && run.token.start.offset < to);
  const pairs = strict ? strictPairs(runs, events) : vaultPairs(runs);
  if (!pairs.length) return dataOf(events);
  // Each run cut into its words and its marks.
  const byIndex = new Map(runs.map((run) => [run.index, run]));
  const cut = [];
  for (let index = 0; index < events.length; index++) {
    const run = byIndex.get(index);
    if (!run) {
      cut.push(events[index]);
      continue;
    }
    const context = events[index][2];
    const points = run.token._points;
    const piece = (from, to, type, extra = {}) => {
      if (to <= from) return;
      const token = { type, start: { ...points[from] }, end: { ...points[to] }, ...extra };
      cut.push(["enter", token, context], ["exit", token, context]);
    };
    let at = 0;
    for (const each of [...run.cuts].sort((a, b) => a.at - b.at)) {
      piece(at, each.at, "data");
      piece(each.at, each.at + 2, "obsidianMarkSequence", { _role: each.role, _pair: each.pair });
      at = each.at + 2;
    }
    piece(at, run.n, "data");
    index++; // (its exit)
    // The emoji after it: the colour of the highlight it opens, else words.
    if (run.color && !run.cuts.some((each) => each.role === "open" && each.pair.colored === run.color)) run.color.type = "data";
  }
  // The pairs wrapped, what each holds resolved as a span's insides are. (This call's pairs alone: a link's words were resolved
  // before, when its label closed, and hold their highlights wrapped already: `==a== [==b==](u)` once.)
  const own = new Set(pairs);
  const out = [];
  for (let index = 0; index < cut.length; index++) {
    const [kind, token, context] = cut[index];
    if (!(kind === "enter" && token.type === "obsidianMarkSequence" && token._role === "open" && own.has(token._pair))) {
      out.push(cut[index]);
      continue;
    }
    let close = index + 2;
    while (!(cut[close][0] === "enter" && cut[close][1]._pair === token._pair && cut[close][1]._role === "close")) close++;
    const colored = token._pair.colored;
    const from = colored ? index + 4 : index + 2;
    const closing = cut[close][1];
    const highlight = { type: "obsidianHighlight", start: { ...token.start }, end: { ...closing.end }, _color: colored?._color ?? null };
    const inner = { type: "obsidianHighlightText", start: { ...(colored ? colored.end : token.end) }, end: { ...closing.start } };
    out.push(["enter", highlight, context], cut[index], cut[index + 1]);
    if (colored) {
      colored.type = "obsidianMarkColor";
      out.push(cut[index + 2], cut[index + 3]);
    }
    out.push(["enter", inner, context]);
    for (const event of resolveInside(context.parser.constructs.insideSpan.null, cut.slice(from, close), context)) out.push(event);
    out.push(["exit", inner, context], cut[close], cut[close + 1], ["exit", highlight, context]);
    index = close + 1;
  }
  // (In place: the text's tokenizer hands on the array it holds, not the one returned: micromark-util-subtokenize.)
  events.length = 0;
  for (const event of out) events.push(event);
  return dataOf(events);
}

// What pairs nothing: words.
function dataOf(events) {
  for (const [, token] of events) if (token.type === RUN || token.type === COLOR) token.type = "data";
  return events;
}

/**
 * The micromark extension (parse.mjs). `blocks`: a vault's text's block comments (blockComments), whose `==` are words; `strict`: the
 * reading of a file of no vault (strictSides).
 */
export function obsidianMarks({ blocks = [], strict = false } = {}) {
  const construct = { name: "obsidianMarks", tokenize: tokenizer(strict), resolveAll: (events, context) => resolveAllMarks(events, context, blocks, strict) };
  return { text: { [EQUALS]: construct }, insideSpan: { null: [construct] } };
}

// A line that may open a block comment: `%%` after no more than a container's marks (a quote's >, a list item's).
const OPENING = /^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+[ \t>]*)*$/;
/** Whether Markdown `md` may hold a block comment (parse.mjs reads it again with them only then). */
export const mayHoldBlockComments = (md) => md.includes("%%") && /(?:^|[\r\n])[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+[ \t>]*)*%%/.test(md);

/**
 * The block comments of a vault's Markdown `md`, read from `tree` (its mdast, read without them): [from, to) each, in order.
 * One opens at `%%` of words (in a text node: code, a formula, HTML, front matter are nodes of their own) that begins a line of a
 * paragraph (after its container's marks: a quote's >, a list item's) with no other `%%` on that line (else the two are a
 * comment on one line, a pair skipped as one), and runs to the next `%%` wherever it stands (its words are no Markdown), else
 * to its container's end (a quote's, a list item's, the note's): the rule as Obsidian's is written down (a line's `%%` that
 * closes on it a comment on one line; one at the end of a heading or in a cell no block comment).
 */
export function blockComments(md, tree) {
  const found = [];
  const walk = (node, block, container) => {
    if (node.type === "text" && node.position) {
      const [start, end] = [node.position.start.offset, node.position.end.offset];
      const source = md.slice(start, end);
      for (let at = source.indexOf("%%"); at >= 0; at = source.indexOf("%%", at)) {
        let slashes = 0;
        while (source[at - 1 - slashes] === "\\") slashes++;
        if (slashes % 2 === 0) {
          found.push({ at: start + at, block, container });
          at += 2;
        } else at += 1;
      }
      return;
    }
    const inline = ["emphasis", "strong", "delete", "highlight", "link", "linkReference"].includes(node.type);
    for (const child of node.children ?? []) walk(child, inline ? block : node, node.type === "blockquote" || node.type === "listItem" ? node : container);
  };
  walk(tree, tree, tree);
  const ending = /[\r\n]/g;
  const lineEnd = (at) => {
    ending.lastIndex = at;
    return ending.exec(md)?.index ?? md.length;
  };
  const lineStart = (at) => Math.max(md.lastIndexOf("\n", at - 1), md.lastIndexOf("\r", at - 1)) + 1;
  const blocks = [];
  for (let k = 0; k < found.length; ) {
    const here = found[k];
    if (k + 1 < found.length && found[k + 1].at < lineEnd(here.at)) {
      k += 2;
      continue;
    }
    if (here.block.type === "paragraph" && OPENING.test(md.slice(lineStart(here.at), here.at))) {
      const limit = here.container.position?.end.offset ?? md.length;
      const close = md.indexOf("%%", here.at + 2);
      const to = close >= 0 && close + 2 <= limit ? close + 2 : limit;
      blocks.push([here.at, to]);
      while (k < found.length && found[k].at < to) k++;
      continue;
    }
    k++;
  }
  return blocks;
}

// A vault's comments' words (Obsidian reads nothing of them), for what render.mjs finds among a text node's words with no
// parse of its own (a #tag: tagsOf): [from, to) each, in order. A comment on one line is a `%%` of words (a text node's, never
// code's, a formula's, HTML's, an escaped one) closed by the next on its line in the same block (a paragraph, a heading, a
// cell: its inline nodes one run), as guardSpans pairs them for a highlight; a block comment as blockComments reads one.
export function commentSpans(md, tree) {
  if (!md.includes("%%")) return [];
  const blocks = mayHoldBlockComments(md) ? blockComments(md, tree) : [];
  const found = [];
  const walk = (node, block) => {
    if (node.type === "text" && node.position) {
      const [start, end] = [node.position.start.offset, node.position.end.offset];
      const source = md.slice(start, end);
      for (let at = source.indexOf("%%"); at >= 0; at = source.indexOf("%%", at)) {
        let slashes = 0;
        while (source[at - 1 - slashes] === "\\") slashes++;
        if (slashes % 2 === 0) {
          if (!within(blocks, start + at)) found.push({ at: start + at, block });
          at += 2;
        } else at += 1;
      }
      return;
    }
    const inline = ["emphasis", "strong", "delete", "highlight", "link", "linkReference"].includes(node.type);
    for (const child of node.children ?? []) walk(child, inline ? block : node);
  };
  walk(tree, tree);
  const spans = [...blocks];
  for (let k = 0; k < found.length; ) {
    const [here, next] = [found[k], found[k + 1]];
    if (next && next.block === here.block && !/[\r\n]/.test(md.slice(here.at, next.at))) {
      spans.push([here.at, next.at + 2]);
      k += 2;
    } else k += 1;
  }
  return spans.sort((a, b) => a[0] - b[0]);
}
/** Whether source offset `at` lies in a comment of `spans` (commentSpans'). */
export const inSpans = (spans, at) => within(spans, at);

// Obsidian's #tag (the alignment's S6): tagsOf, src/shared/obsidian-tags.mjs (the writer's escapes and the edit engine's check read
// one too), here for render.mjs as it was.
export { tagsOf } from "../../shared/obsidian-tags.mjs";

/** The mdast extension: a highlight { type: "highlight", color (null: the plain one), children }, its range its marks and all. */
export const obsidianMarksFromMarkdown = () => ({
  canContainEols: ["highlight"],
  enter: {
    obsidianHighlight(token) {
      this.enter({ type: "highlight", color: token._color ?? null, children: [] }, token);
    },
  },
  exit: {
    obsidianHighlight(token) {
      this.exit(token);
    },
  },
});

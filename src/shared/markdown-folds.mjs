import { colonLine, isBoxName, markLine } from "./markdown-forms.mjs";

// The spellings of a fold in a Markdown file (`<details>`: 0.5.5, the user's 2026-12-27: "把主流写法都尽量兼容"). wraps.mjs reads one as
// the container it is where its opening, its blocks and its closing are HTML blocks and blocks of their own, which CommonMark makes
// of them only between blank lines. People and Agents write it many other ways: its summary right above the body, `</details>` right
// under it, all of it on one line, two `</details>` side by side, its body indented as HTML is. CommonMark reads each of those as one
// HTML block to the next blank line (or as words of a paragraph), and GitHub then shows a table's pipes as words. The author's meaning
// is plain in all of them, so Gallery reads each fold's opening, its closing and what stands between them as blocks of their own
// wherever the file breaks its lines (here Gallery parts from GitHub: docs/folders.md "The page").
//
// How: before micromark reads the text, scanFolds finds the tags of folds in it (one pass over its lines: fenced code, inline code,
// comments and other HTML's insides are none of them) and says where a blank line would stand if the file had one (`cuts`: a line
// ending and the containers' prefix put in, and the indentation of a body written as HTML's is taken off). micromark reads the text
// with those (cutText), so that every rule of blocks stays micromark's own; then each tag is checked to have come out as an HTML block
// of its own (settle), one that did not (it stood in code the scan did not see, say) is taken for the words it is and the text read
// once more; and every node's range is put back to where it is in the file (placed: both src/formats/markdown/folds.mjs). Nothing of it
// is ever written: the file's bytes are as they were, and put.mjs writes the blank lines in only where an edit needs one (foldBreaks,
// parse.mjs). The paste of Markdown text and the older import read their folds by the same scan (src/editor/page/clipboard/import/folds.mjs).
//
// The containers between two lines of colons (`::: tip 标题` … `:::`: markdown-forms.mjs says which) are found in the same pass (`boxes`: the page of a
// Markdown file): each of their two lines a paragraph of its own for micromark, whatever stands right above and under it. So are a callout and a
// fold whose blocks stand four columns in (`!!! note "标题"`, `??? note`): their opening a paragraph, those columns taken off each line of
// the blocks, and, as nothing closes one, an empty comment put in after the last of them (BODY_END), of no length in the file, which keeps a list
// that ends the body and one right after it two.
//
// A file's `<aside>` (Notion's export writes a callout so: its words right under the tag) is found by the same scan where it is asked for
// (`asides`): a box with no title. One with attributes is a web page's side column, HTML as ever, and so is one closed nowhere.

const HINT = /<\/?details(?=[\s>/])/i;
/** Whether Markdown text holds a tag of a fold at all: a text of none is read as it is. */
export const mayHoldFolds = (md) => HINT.test(md);

// How far an opening tag, and a summary, is looked for: no file written to be read has a longer one.
const WINDOW = 4000;
const ATTRIBUTES = "((?:\"[^\"]*\"|'[^']*'|[^\"'<>])*)";
const OPENING = { details: new RegExp(`^<details(?=[\\s>/])${ATTRIBUTES}>`, "i"), summary: new RegExp(`^<summary(?=[\\s>/])${ATTRIBUTES}>`, "i") };
const BLANK_IN = /(?:\r\n|\n|\r(?!\n))[ \t]*(?:\r\n|\n|\r)/;
const isEnd = (ch) => ch === "\n" || ch === "\r";
const isSpace = (ch) => ch === " " || ch === "\t";

/** `open` among an opening tag's attributes (a name of its own, given a value or not): its place in them, [from, to), or null. */
export function openIn(attributes) {
  for (const found of attributes.matchAll(/(\s+|^)([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g)) {
    if (found[2].toLowerCase() === "open") return [found.index, found.index + found[0].length];
  }
  return null;
}

// The opening tag of `name` at `at`: { end, attributes }, or null (no tag, one broken by a blank line, or in a quote one over lines).
function openingAt(md, at, name, quotes) {
  const found = OPENING[name].exec(md.slice(at, at + WINDOW));
  if (!found) return null;
  if (/[\r\n]/.test(found[0]) && (quotes > 0 || BLANK_IN.test(found[0]))) return null;
  return { end: at + found[0].length, attributes: found[1] };
}

// The end of the line `at` stands on (its line ending not in it) and the start of the next.
export function lineOf(md, at) {
  let end = at;
  while (end < md.length && !isEnd(md[end])) end++;
  const next = md[end] === "\r" && md[end + 1] === "\n" ? end + 2 : Math.min(md.length, end + 1);
  return [end, next];
}

// The first character at or after `at` that is no space, over one line ending at the most (and the marks of `quotes` quotes after
// it), or -1 where a blank line, the quote's end or the text's comes first.
function nextInBlock(md, at, quotes) {
  let next = at;
  while (isSpace(md[next])) next++;
  if (next >= md.length) return -1;
  if (!isEnd(md[next])) return next;
  next = lineOf(md, next)[1];
  for (let quote = 0; quote < quotes; quote++) {
    let spaces = 0;
    while (spaces < 3 && md[next + spaces] === " ") spaces++;
    if (md[next + spaces] !== ">") return -1;
    next += spaces + 1;
  }
  while (isSpace(md[next])) next++;
  return next >= md.length || isEnd(md[next]) ? -1 : next;
}

/**
 * The summary at `at` of `md`: { tag (its opening tag's start), start, end (its words' range), stop (past its closing tag), closed },
 * or null for none. One closed by no `</summary>` in its block holds the words of its own line (`closed` false: the page would
 * else show the whole fold as its title, as a browser does).
 */
export function summaryAt(md, at, quotes = 0) {
  const opening = openingAt(md, at, "summary", quotes);
  if (!opening) return null;
  const rest = md.slice(opening.end, opening.end + WINDOW);
  const stop = /<\/summary\s*>|<\/?details(?=[\s>/])|(?:\r\n|\n|\r(?!\n))(?=[ \t>]*(?:\r|\n|$))/i.exec(rest);
  if (stop && /^<\/s/i.test(stop[0])) return { tag: at, start: opening.end, end: opening.end + stop.index, stop: opening.end + stop.index + stop[0].length, closed: true };
  const [line] = lineOf(md, opening.end);
  let end = line;
  while (end > opening.end && isSpace(md[end - 1])) end--;
  if (end === opening.end || HINT.test(md.slice(opening.end, end))) return null;
  return { tag: at, start: opening.end, end, stop: end, closed: false };
}

/**
 * The opening of a fold at `at` of `md` (its `<details`, in `quotes` quotes): { start, end (past its summary, else past its tag), tagEnd,
 * attributes, open, summary (summaryAt's, or null), summaryOpen (its `<summary>` opened here, its words after a blank line) }, or null.
 */
export function headAt(md, at, quotes = 0) {
  const tag = openingAt(md, at, "details", quotes);
  if (!tag) return null;
  const head = { start: at, end: tag.end, tagEnd: tag.end, attributes: tag.attributes, open: openIn(tag.attributes) !== null, summary: null, summaryOpen: false };
  const next = nextInBlock(md, tag.end, quotes);
  if (next < 0 || !/^<summary/i.test(md.slice(next, next + 8))) return head;
  head.summary = summaryAt(md, next, quotes);
  if (head.summary) head.end = head.summary.stop;
  else {
    const opening = openingAt(md, next, "summary", quotes);
    if (opening && /^[ \t]*$/.test(md.slice(opening.end, lineOf(md, opening.end)[0]))) {
      head.summaryOpen = true;
      head.end = opening.end;
    }
  }
  return head;
}

const CLOSING = /^<\/(?:details|aside)\s*>/i;
const SUMMARY_CLOSING = /^<\/summary\s*>/i;

/** A tag that only lays out what stands around it: a line break, a paragraph's, a box's, a quote's (people set a fold's body apart by it): [, its slash, its name]. */
export const LAYOUT_TAG = /<(\/?)(br|p|div|center|section|article|blockquote|dl|dd|ul)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^"'<>])*>/gi;
const LAYOUT_ALONE = new RegExp(`^\\s*(?:${LAYOUT_TAG.source}\\s*)+$`, "i");
/** Whether `text` (an HTML block's, a line's) is nothing but such tags: among a fold's blocks it shows nothing of its own (formats/markdown/wraps.mjs layoutOf). */
export const layoutAlone = (text) => LAYOUT_ALONE.test(text);

// ---------- the scan ----------

// The tags that open an HTML block of CommonMark's sixth kind, which ends at a blank line alone (but a fold's own two).
const BLOCK_TAGS = new Set(("address article aside base basefont blockquote body caption center col colgroup dd dialog dir div dl dt fieldset figcaption figure footer form frame "
  + "frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option p param search section table tbody td tfoot th thead title tr track ul").split(" "));
const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
// Those of its first five kinds, each to its own end.
const SPECIAL = [
  [/^<!--/, /-->/], [/^<(?:script|pre|style|textarea)(?=[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i], [/^<\?/, /\?>/], [/^<!\[CDATA\[/, /\]\]>/], [/^<![a-z]/i, />/],
];
const TAGS = /<(\/?)(details|summary)(?=[\s>/])/gi;
const TAGS_AND_ASIDES = /<(\/?)(details|summary|aside)(?=[\s>/])/gi;
const ASIDE = /^<aside\s*>/i;

// The tags of `md` the scan asks of, in order: { at, closing, name }; an <aside> among them (`asides`) one of no attributes with a closing
// of its own, and no closing of another's.
function tagsIn(md, asides) {
  const found = [];
  const open = [];
  for (const each of md.matchAll(asides ? TAGS_AND_ASIDES : TAGS)) {
    const tag = { at: each.index, closing: each[1] !== "", name: each[2].toLowerCase() };
    if (tag.name === "aside") {
      const own = tag.closing ? open.pop() ?? tag : tag;
      if (tag.closing) [own.closed, tag.other] = [true, own.other];
      else open.push(Object.assign(tag, { other: !ASIDE.test(md.slice(tag.at, tag.at + 40)) }));
    }
    found.push(tag);
  }
  return asides ? found.filter((tag) => tag.name !== "aside" || (!tag.other && (tag.closing || tag.closed))) : found;
}

// What a line [start, end) opens with: { at (its content's place: past every container's mark), quotes, ends (where the marks of
// that many quotes end), indents (for each count of quotes, the column its first character past them stands at), marks (the list
// items and footnotes it opens: { quotes, col (their content's) }), blank (nothing on it, or quotes' marks alone: an item of no words is a
// line of its own) }. A mark is taken for one wherever it could be: what micromark reads otherwise settle() finds.
export function leadOf(md, start, end) {
  let at = start;
  let column = 0; // of the line
  let base = 0; // where the last quote's content starts
  let quotes = 0;
  const ends = [start];
  const indents = [];
  const marks = [];
  for (;;) {
    while (at < end && isSpace(md[at])) {
      column += md[at] === "\t" ? 4 - (column % 4) : 1;
      at++;
    }
    indents[quotes] ??= column - base;
    if (at >= end) break;
    if (md[at] === ">") {
      at++;
      column++;
      if (md[at] === " ") {
        at++;
        column++;
      }
      quotes++;
      base = column;
      ends[quotes] = at;
      continue;
    }
    const mark = /^(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)|^\[\^(?:\\.|[^[\]\\\s])+\]:/.exec(md.slice(at, Math.min(end, at + 200)));
    if (!mark) break;
    const note = mark[0][0] === "[";
    at += mark[0].length;
    column += mark[0].length;
    let next = at;
    let past = column;
    while (next < end && isSpace(md[next])) {
      past += md[next] === "\t" ? 4 - (past % 4) : 1;
      next++;
    }
    marks.push({ quotes, col: note ? indents[quotes] + 4 : (next >= end || past - column > 4 ? column + 1 : past) - base });
  }
  return { start, at, quotes, ends, indents, marks, blank: at >= end && marks.length === 0 };
}

// The same of a line of a block in `quotes` quotes: { at (its first character past them that is no space), from (where they end),
// got (how many it has), col }.
export function leadIn(md, start, end, quotes) {
  let at = start;
  let column = 0;
  let base = 0;
  let from = start;
  let got = 0;
  for (;;) {
    while (at < end && isSpace(md[at])) {
      column += md[at] === "\t" ? 4 - (column % 4) : 1;
      at++;
    }
    if (got >= quotes || md[at] !== ">") break;
    at++;
    column++;
    if (md[at] === " ") {
      at++;
      column++;
    }
    got++;
    base = column;
    from = at;
  }
  return { at, from, got, col: column - base, base };
}

// Whether `at` of a line of words lies in inline code or a comment: `read`, how far the line's words were read ({ at (from their start on),
// span (the last one found, [start, end)) }), which goes on from there (its tags are asked of in order), to `end` at the most.
function inSpan(md, read, at, end) {
  while (read.at <= at) {
    const from = read.at;
    if (md[from] === "\\") read.at += 2;
    else if (md[from] === "`") {
      let run = from;
      while (run < end && md[run] === "`") run++;
      const length = run - from;
      let close = -1;
      for (let next = run; next < end && close < 0;) {
        if (md[next] !== "`") {
          next++;
          continue;
        }
        let last = next;
        while (last < end && md[last] === "`") last++;
        if (last - next === length) close = last;
        next = last;
      }
      if (close > 0) read.span = [from, close];
      read.at = close > 0 ? close : run; // (one of no partner: words)
    } else if (md[from] === "<" && md.startsWith("<!--", from)) {
      const close = md.indexOf("-->", from + 4);
      read.at = close < 0 || close + 3 > end ? end : close + 3;
      read.span = [from, read.at];
    } else read.at++;
    if (read.at >= end) break;
  }
  return read.span !== null && at >= read.span[0] && at < read.span[1];
}

// A container's opening is looked for among the last so many still open (a file of openings never closed), and one nested deeper than
// BOX_DEPTH shows as the words it is.
const BOXES_OPEN = 64;
const BOX_DEPTH = 16;
/** What the text read has where a body written by its indentation ends. */
export const BODY_END = "<!---->";
/** What a quote around the title of `!!! note "标题"` is read as beside a ==: as long as it, a mark no word of the title's is read otherwise beside (settle puts the quote back). */
export const QUOTE_READ = ",";

/**
 * The tags of folds in Markdown text `md` that stand where a block could, and where a blank line has to be read in for each to be a
 * block of its own: { tags: [{ at, end, kind ("open", "close", "summary", "summaryClose"), indent, quotes (how many it stands in) }], cuts: [{ at, remove,
 * text }], passed (the places of tags taken for words or code) }. `eol`: the line ending put in; `said`: Map place -> whether the tag there is
 * one (settle's word, against the scan's); `split`: the places of tags that need the line before them blank; `from`: where the text's
 * blocks start (past its front matter); `asides`: an <aside> of no attributes found too. An opening whose closing is found has it as its
 * `closing`. `boxes`: the containers between two lines of
 * colons too, in `boxes` of the result: [{ at, end, says (colonLine's of its opening), quotes, close: { at, end } }] in the file's order, and what of
 * them is none, `loose`: [{ at, kind ("unclosed", "lone": a closing of no opening, "unknown": a name Gallery does not read, "deep"), word }]; a cut
 * of theirs says so (`box`). An opening pairs with a closing in the same containers and the same fold: the nearest of as many colons, else the
 * nearest of fewer, those opened between the two left unclosed. Among them those whose blocks stand four columns in under their opening (markLine): { indent (the
 * columns taken off its lines) }, its closing where its last line ends ({ at, end: the same place, cut: the one that puts BODY_END in }); of one
 * with nothing so far in under it a `loose` of kind "flat". Such a cut has `file`, what a line put in there is written with in the file, where that
 * is not what is read (its body's columns).
 */
export function scanFolds(md, { eol = "\n", said = new Map(), split = new Set(), from: first = 0, boxes: colons = false, asides = false } = {}) {
  const found = tagsIn(md, asides);
  const tags = [];
  const cuts = [];
  const passed = [];
  const folds = []; // the folds open here
  const all = []; // every fold, in the order they open
  const rows = []; // the lines within folds: { start, from, col, fold, closing }
  const open = []; // the containers of colons open here
  const pairs = []; // those closed
  const loose = [];
  let spaced = true; // the line before this one is blank, or none
  let pointer = 0;
  let items = [];
  let fence = null;
  let html = null;
  let block = null; // the last HTML block looked into (insideOf)
  let skipTo = 0;
  let words = false; // the line before this one is words
  let next = first;
  let solid = first; // where the last line that is not blank ends
  let bodies = 0; // how many of `items` are bodies written by their indentation

  const depthAfter = new Int32Array(found.length + 1); // (for matching: how deep the folds are after each tag)
  found.forEach((tag, index) => (depthAfter[index + 1] = depthAfter[index] + (tag.name !== "details" ? 0 : tag.closing ? -1 : 1)));
  // Whether the opening at `found[index]` has a closing of its own further on (looked for over so many tags at most).
  const closedLater = (index) => {
    for (let each = index + 1; each < found.length && each < index + 400; each++) if (depthAfter[each + 1] === depthAfter[index]) return true;
    return false;
  };

  const loosen = (box) => {
    if (box.says.name) loose.push({ at: box.at, kind: "unclosed", word: box.says.word });
  };
  // The items from `index` on are left: each body among them, the innermost first, ends where the last line did.
  const leave = (index) => {
    while (items.length > index) {
      const { box } = items.pop();
      if (!box) continue;
      bodies--;
      const cut = { at: solid, remove: 0, text: `${eol}${box.rim.blank}${eol}${box.rim.prefix}${BODY_END}`, box: true, end: true };
      pairs.push({ ...box, last: solid, close: { at: solid, end: solid, cut, cuts: [cut] } });
    }
  };
  // The items a line stands out of are left: whether a body was among them. (How far in what a quote's mark alone stands is says nothing of that quote.)
  const leaveOut = (lead) => {
    const gone = items.findIndex((item) => item.quotes > lead.quotes || ((!lead.blank || item.quotes < lead.quotes) && lead.indents[item.quotes] < item.col));
    if (gone < 0) return false;
    const left = bodies > 0 && items.slice(gone).some((each) => each.box);
    leave(gone);
    return left;
  };
  // Where the blocks under an opening at column `own` start (its container's at `base`, in `quotes` quotes; `at` the line after it): four columns in from
  // it, or from its container where the line under it is in as far as that alone; null where that line is not.
  const bodyEdge = (at, quotes, base, own) => {
    for (let line = at; line < md.length;) {
      const [stop, after] = lineOf(md, line);
      const under = leadOf(md, line, stop);
      if (!under.blank || under.quotes > quotes) {
        const column = under.quotes >= quotes ? under.indents[quotes] : -1;
        return column >= own + 4 ? own + 4 : own - base < 4 && column >= base + 4 ? base + 4 : null;
      }
      if (after === line || after === stop) break;
      line = after;
    }
    return null;
  };

  // The HTML block from `from` (a line's content, in `quotes` quotes) to the next blank line: { start, stop, inside (the folds that
  // stand whole inside an element of it which closes in it too: a <div>'s, a cell's; that HTML is shown as HTML: opening -> past the closing) }.
  const insideOf = (from, quotes) => {
    if (block && from >= block.start && from < block.stop) return block;
    let stop = from;
    for (let line = from; line < md.length;) {
      const [end, after] = lineOf(md, line);
      if (line !== from) {
        const lead = leadIn(md, line, end, quotes);
        if (lead.at >= end || lead.got < quotes) break;
      }
      stop = end;
      line = after;
      if (after >= md.length) break;
    }
    const inside = new Map();
    const open = []; // { name, at, folds: the folds closed since it opened }
    const names = new Map(); // how many of each name are open
    for (const each of md.slice(from, stop).matchAll(/<(\/?)([a-z][a-z0-9-]*)(?=[\s>/])/gi)) {
      const name = each[2].toLowerCase();
      if (VOID.has(name) || name === "p" || name === "summary") continue; // (a <p> ends where a block starts)
      const at = from + each.index;
      if (!each[1]) {
        open.push({ name, at, folds: [] });
        names.set(name, (names.get(name) ?? 0) + 1);
        continue;
      }
      if (!names.get(name)) continue;
      let index = open.length - 1;
      while (open[index].name !== name) index--;
      const [element, ...lost] = open.splice(index);
      for (const one of [element, ...lost]) names.set(one.name, names.get(one.name) - 1);
      const held = [...element.folds, ...lost.flatMap((one) => one.folds)];
      if (name === "details" || (asides && name === "aside" && ASIDE.test(md.slice(element.at, element.at + 40)))) {
        const tag = CLOSING.exec(md.slice(at, at + 40));
        if (open.length && tag) open.at(-1).folds.push([element.at, at + tag[0].length]);
      } else for (const [start, end] of held) inside.set(start, end);
    }
    block = { start: from, stop, inside };
    return block;
  };

  while (next < md.length) {
    let start = next;
    let end;
    [end, next] = lineOf(md, start);
    let lead = leadOf(md, start, end);
    // (Where no containers are asked for an item of no words is a blank line, as it was to Gallery 0.5.4 and before.)
    if (lead.blank || (!colons && lead.at >= end)) {
      if (html && !html.end) html = null;
      words = false;
      spaced = true;
      // (A quote's mark alone where a body is written outside that quote: a quote of no words, the body's own or what ends it.)
      if (bodies > 0 && items.some((each) => each.box && each.quotes < lead.quotes)) {
        if (leaveOut(lead)) [html, fence] = [null, null];
        solid = end;
      }
      continue;
    }
    let apart = spaced;
    spaced = false;
    // (After a body's end, whatever the text read has there: the line starts a block.)
    if (leaveOut(lead)) [apart, words, html, fence] = [true, false, null, null];
    const before = solid;
    solid = end;
    while (folds.length && (folds.at(-1).quotes > lead.quotes || (folds.at(-1).item && !items.includes(folds.at(-1).item)))) folds.pop().gone = true;
    while (open.length && (open.at(-1).fold?.gone || open.at(-1).quotes > lead.quotes || (open.at(-1).item && !items.includes(open.at(-1).item)))) loosen(open.pop());
    while (pointer < found.length && found[pointer].at < start) pointer++;
    const forced = said.size > 0 && found[pointer]?.at < end && said.get(found[pointer].at) === true;
    // A line of a fold: which one's it is, and how far in (a closing's line the fold's around it).
    if (folds.length) {
      const closing = found[pointer]?.at === lead.at && found[pointer].closing && found[pointer].name === folds.at(-1).name;
      const fold = closing ? folds.at(-2) : folds.at(-1);
      const row = leadIn(md, start, end, folds.at(-1).quotes);
      if (row.got === folds.at(-1).quotes) {
        rows.push({ start, from: row.from, at: row.at, col: row.col, fold: fold ?? null, closing: closing ? folds.at(-1) : null });
        if (fold) fold.least = Math.min(fold.least, row.col - fold.base);
      }
    }
    let fenced = -1; // where a fold's closing stands right after a code's closing fence
    if (fence && !forced) {
      const row = leadIn(md, start, end, fence.quotes);
      if (row.got === fence.quotes && row.col >= fence.base) {
        const close = /^(`{3,}|~{3,})[ \t]*($|<\/details\s*>)/i.exec(md.slice(row.at, end));
        const shut = close !== null && close[1][0] === fence.ch && close[1].length >= fence.length;
        if (shut && !close[2]) fence = null;
        if (!shut || !close[2] || !folds.length) {
          for (let each = pointer; each < found.length && found[each].at < end; each++) passed.push(found[each].at);
          words = false;
          continue;
        }
        fenced = row.at + close[0].length - close[2].length;
      }
    }
    fence = null;
    if (html && (html.quotes > lead.quotes || (forced && html.end))) html = null;
    items.push(...lead.marks);
    const item = items.findLast((each) => each.quotes === lead.quotes) ?? null;
    const base = item?.col ?? 0;
    // The prefix of a line put in beside a tag of this line: its containers' marks, a list item's a space for each column (`blank`, of a blank one), but the
    // `off` columns a body's lines are read without: `file`, those of a line of the file.
    const edgeOf = (quotes, base) => {
      let marks = md.slice(start, lead.ends[quotes]).replace(/[^\s>]/g, " ");
      const ends = (line) => [line.replace(/[ \t]+$/, ""), line];
      const [over, written] = ends(marks + " ".repeat(base));
      if (bodies === 0) return { marks, off: 0, prefix: written, blank: over, file: null };
      const held = items.filter((each) => each.box);
      for (let level = quotes - 1; level >= 0; level--) {
        const from = lead.ends[level] - start;
        const { at, remove, text } = without(marks, from, marks.length, held.filter((each) => each.quotes === level).map(({ box }) => [box.from, box.edge]));
        marks = marks.slice(0, at) + text + marks.slice(at + remove);
      }
      const off = held.reduce((sum, { quotes: level, box }) => sum + (level === quotes && box.edge <= base ? box.edge - box.from : 0), 0);
      const [blank, prefix] = ends(marks + " ".repeat(base - off));
      return { marks, off, prefix, blank, file: [over, written] };
    };
    let { marks, prefix, blank, off, file } = edgeOf(lead.quotes, base);
    // Lines put in beside a tag (`make` gives them, of a blank line's prefix and a line's).
    const putIn = (at, remove, make, more = {}) => cuts.push({ at, remove, text: make(blank, prefix), ...(file ? { file: make(...file) } : {}), ...more });

    // A line of colons (no more of a fold's tags on it): a container's opening, or its closing.
    // (Right under HTML whose block goes on to a blank line, `<img …>` alone on its line say, a closing alone: of one opened before that HTML.)
    if (colons && fenced < 0 && (!html || (!html.end && open.length > 0)) && md.startsWith(":::", lead.at) && !(found[pointer]?.at < end) && said.get(lead.at) !== false
      && (lead.marks.length > 0 || folds.length > 0 || lead.indents[lead.quotes] - base < 4) && (!html || colonLine(md.slice(lead.at, end)).kind === "close")) {
      const says = colonLine(md.slice(lead.at, end));
      html = null;
      const line = { at: lead.at, end: lead.at + says.end, quotes: lead.quotes, item, fold: folds.at(-1) ?? null, cuts: [] };
      if (!apart && lead.marks.length === 0) line.cuts.push({ at: start, remove: 0, text: blank + eol, box: true });
      const followed = next < md.length && !leadOf(md, next, lineOf(md, next)[0]).blank;
      if (followed) line.cuts.push({ at: end, remove: 0, text: eol + blank, box: true });
      if (says.kind === "open") {
        if (open.length === BOXES_OPEN) loosen(open.shift());
        open.push({ ...line, says });
      } else if (says.kind === "close") {
        const here = (each) => each.quotes === line.quotes && each.item === item && each.fold === line.fold;
        const like = open.findLastIndex((each) => here(each) && each.says.colons === says.colons);
        let index = like >= 0 ? like : open.findLastIndex((each) => here(each) && each.says.colons < says.colons);
        // In as far as a list item of the container's (Prettier writes one right under a list so, at its last item's column): the closing all
        // the same, as the tools these containers are of read it, its line read without the spaces it is in by. (In a fold whose body is
        // in by four or more none: those come off its lines already, below.)
        if (index < 0 && item && lead.marks.length === 0 && (!folds.length || lead.indents[lead.quotes] < 4)) {
          index = open.findLastIndex((each) => each.quotes === line.quotes && each.fold === line.fold && each.says.colons <= says.colons && lead.indents[lead.quotes] - (each.item?.col ?? 0) < 4);
          if (index >= 0) {
            const around = open[index].item;
            const edge = " ".repeat((around?.col ?? 0) - off);
            const rim = (marks + edge).replace(/[ \t]+$/, "");
            line.cuts = [{ at: start, remove: lead.at - start, text: `${apart ? "" : rim + eol}${marks}${edge}`, box: true, line: start }, ...(followed ? [{ at: end, remove: 0, text: eol + rim, box: true }] : [])];
            items = around ? items.slice(0, items.indexOf(around) + 1) : items.filter((each) => each.quotes < line.quotes);
          }
        }
        if (index < 0) loose.push({ at: line.at, kind: "lone", word: md.slice(line.at, line.end) });
        else {
          const [box, ...rest] = open.splice(index);
          rest.forEach(loosen);
          pairs.push({ ...box, close: line });
        }
      }
      if (folds.length) folds.at(-1).texted = true;
      words = true;
      continue;
    }

    // The opening of a callout or a fold whose blocks stand in under it (`!!! note "标题"`): they are an item's of its own from here on, at their column.
    const says = colons && fenced < 0 && !html && (md[lead.at] === "!" || md[lead.at] === "?") && !(found[pointer]?.at < end) && said.get(lead.at) !== false ? markLine(md.slice(lead.at, end)) : null;
    if (says) {
      const own = lead.marks.length > 0 ? base : lead.indents[lead.quotes];
      const edge = own - base < 4 || folds.length > 0 ? bodyEdge(next, lead.quotes, base, own) : null;
      if (edge === null || bodies === BOX_DEPTH) {
        if (own - base < 4 && (says.brackets || isBoxName(says.word))) loose.push({ at: lead.at, kind: edge === null ? "flat" : "deep", word: says.word });
      } else {
        const box = { at: lead.at, end: lead.at + says.end, says, quotes: lead.quotes, item, fold: folds.at(-1) ?? null, from: base, edge, rim: { prefix, blank }, cuts: [] };
        if (!apart && lead.marks.length === 0) box.cuts.push({ at: start, remove: 0, text: blank + eol, box: true });
        if (!leadOf(md, next, lineOf(md, next)[0]).blank) box.cuts.push({ at: end, remove: 0, text: eol + blank, box: true });
        // (The quotes around its title are none of its words: a == right beside one, no highlight's beside a quote of the words, reads as at a title's edge.)
        for (const at of says.brackets ? [says.title[0] - 1, says.title[1]] : []) {
          const place = lead.at + at;
          if (md.startsWith("==", place + 1) || md.slice(place - 2, place) === "==") box.cuts.push({ at: place, remove: 1, text: QUOTE_READ, box: true, quote: true });
        }
        items.push({ quotes: lead.quotes, col: edge, box });
        bodies++;
        if (folds.length) folds.at(-1).texted = true;
        words = true;
        continue;
      }
    }

    let from = fenced < 0 ? lead.at : fenced;
    let fresh = fenced < 0; // a block could start at `from`
    let textFrom = from;
    let spans = null;
    let others = 0; // the openings of this line taken for words
    let texted = false;
    const spanned = (at) => inSpan(md, (spans ??= { at: textFrom, span: null }), at, end);
    const escaped = (at) => {
      let slashes = 0;
      while (md[at - 1 - slashes] === "\\") slashes++;
      return slashes % 2 === 1;
    };
    let within = lead.quotes; // the quotes this line's tags stand in
    // After a tag's block: the rest of its line, or the line after it, is a block of its own (whether a blank line had to be read in).
    const breakAfter = (at) => {
      let rest = at;
      while (rest < end && isSpace(md[rest])) rest++;
      html = null;
      spans = null;
      if (rest < end) {
        putIn(at, rest - at, (over, line) => eol + over + eol + line);
        [from, textFrom, fresh] = [rest, rest, true];
        return true;
      }
      from = end;
      if (next >= md.length) return false;
      const following = leadOf(md, next, lineOf(md, next)[0]);
      // (The marks of a quote or an item that opens there with nothing after them are no blank line: the tag's HTML block goes on over them.)
      if (following.quotes < within || (following.blank && following.quotes === within)) return false;
      putIn(end, 0, (over) => eol + over);
      return true;
    };
    // Before a tag's block: what stands before it on its line, or in the HTML block it stands in, is a block of its own.
    const breakBefore = (at, starts) => {
      if (!starts) putIn(at, 0, (over, line) => eol + over + eol + line);
      else if ((html || split.has(at)) && at === lead.at) putIn(start, 0, (over) => over + eol);
    };

    while (from < end) {
      if (html?.end) {
        // A block of its own end (a comment, a script): the whole of the line that ends it is its own.
        if (html.end.test(md.slice(html.from > start ? html.from : from, end))) html = null;
        for (let each = pointer; each < found.length && found[each].at < end; each++) passed.push(found[each].at);
        break;
      }
      while (pointer < found.length && found[pointer].at < Math.max(from, skipTo)) pointer++;
      const tag = found[pointer]?.at < end ? found[pointer] : null;
      const starts = fresh && tag !== null && tag.at === from;
      if (fresh && !html && !starts) {
        const rest = md.slice(from, end);
        const fenced = /^(?:(`{3,})[^`]*|(~{3,}).*)$/.exec(rest);
        if (fenced) {
          const mark = fenced[1] ?? fenced[2];
          fence = { ch: mark[0], length: mark.length, quotes: lead.quotes, base };
          break;
        }
        if (rest[0] === "<") {
          const special = SPECIAL.find(([opens]) => opens.test(rest));
          const name = /^<\/?([a-z][a-z0-9-]*)(?=[\s>/]|$)/i.exec(rest)?.[1].toLowerCase();
          if (special) {
            html = { quotes: lead.quotes, end: special[1], from: from + 2 };
            continue;
          }
          if (name && (BLOCK_TAGS.has(name) || (!words && /^<\/?[a-z][^<>]*>[ \t]*$/i.test(rest)))) html = { quotes: lead.quotes, end: null, ...insideOf(from, lead.quotes) };
        }
      }
      if (!starts) texted = true;
      fresh = false;
      if (!tag) break;
      const top = folds.at(-1) ?? null;
      const word = said.get(tag.at);
      const pass = () => {
        pointer++;
        passed.push(tag.at);
        texted = true;
        // (An opening or a summary of no fold at a line's start: the HTML block CommonMark makes of it.)
        if (starts && !html) html = { quotes: lead.quotes, end: null, ...insideOf(tag.at, lead.quotes) };
        from = tag.at + 1;
      };
      if (html?.inside.has(tag.at) && word !== true) {
        skipTo = html.inside.get(tag.at);
        texted = true;
        from = Math.min(end, skipTo);
        continue;
      }
      if (word === false || (!starts && !html && (spanned(tag.at) || escaped(tag.at)))) {
        pass();
        continue;
      }
      if (tag.name === "aside" && (tag.closing ? !folds.some((fold) => fold.name === "aside") : !starts || html)) {
        if (!tag.closing) others++;
        pass();
        continue;
      }
      if (tag.name !== "summary" && !tag.closing) {
        const head = tag.name === "aside" ? { end: tag.at + ASIDE.exec(md.slice(tag.at, tag.at + 40))[0].length, summary: null, summaryOpen: false } : headAt(md, tag.at, lead.quotes);
        const ahead = md.slice(textFrom, tag.at);
        // Amid words, a fold only where it is written as one whole (its summary, its closing), and not in a table's row or a heading;
        // a tag alone before words of its line, closed nowhere, is one spoken of.
        if (!head || (starts && !head.summary && !head.summaryOpen && tag.name === "details" && /[^ \t\r\n]/.test(md.slice(head.end, lineOf(md, head.end)[0])) && !closedLater(pointer)) || (!starts && !html && (!head.summary?.closed || /\|/.test(ahead) || /^#{1,6}[ \t]/.test(ahead) || !closedLater(pointer)))) {
          others++;
          pass();
          continue;
        }
        breakBefore(tag.at, starts);
        const inFold = !starts && top && top.quotes === lead.quotes && top.item === item;
        const fold = { name: tag.name, quotes: lead.quotes, item, base, col: inFold ? top.col : lead.indents[lead.quotes], parent: top, least: Infinity, closed: false, summary: Boolean(head.summary) || tag.name === "aside", summaryOpen: head.summaryOpen, texted: false, summaryIn: false, tight: false, tag: null, own: 0, total: 0, from: base };
        if (head.summary && head.summary.tag > end) {
          const line = md.lastIndexOf("\n", head.summary.tag) + 1 || md.lastIndexOf("\r", head.summary.tag) + 1;
          fold.summaryIn = leadIn(md, line, head.summary.tag, lead.quotes).col > fold.col;
        }
        if (top) top.texted = true;
        folds.push(fold);
        all.push(fold);
        // (The head may end on a later line: that one's rest is what follows it.)
        if (head.end > end) {
          [end, next] = lineOf(md, head.end);
          solid = end;
          while (pointer < found.length && found[pointer].at < head.end) pointer++;
        } else pointer++;
        fold.tight = breakAfter(head.end);
        fold.tag = { at: tag.at, end: head.end, kind: "open", indent: 0, quotes: lead.quotes };
        tags.push(fold.tag);
        texted = false;
        continue;
      }
      if (tag.name !== "summary") {
        // (Of a fold and an <aside> written across one another, the inner one is closed nowhere.)
        if (top && top.name !== tag.name && folds.some((fold) => fold.name === tag.name)) {
          while (folds.at(-1).name !== tag.name) folds.pop();
          continue;
        }
        const box = top?.name === tag.name ? top : null;
        const closing = CLOSING.exec(md.slice(tag.at, tag.at + 40));
        if (!closing || (others > 0 && !starts) || (!starts && !box && !html)) {
          if (others > 0) others--;
          pass();
          continue;
        }
        // A closing at the end of an item's line, or of a quote's, whose fold is around that list (`- 二</details>`): the fold's.
        if (box && (box.quotes !== lead.quotes || box.item !== item)) {
          within = box.quotes;
          // (A body written by its indentation in that fold ends before it.)
          const out = box.item ? items.indexOf(box.item) + 1 : items.filter((each) => each.quotes < box.quotes).length;
          if (bodies > 0 && items.slice(out).some((each) => each.box)) {
            solid = starts && tag.at === lead.at ? before : tag.at;
            leave(out);
            solid = end;
          }
          ({ marks, prefix, blank, off, file } = edgeOf(box.quotes, box.base));
          if (starts && tag.at === lead.at) {
            putIn(start, tag.at - start, (over, line) => over + eol + line, { line: start });
            const row = rows.at(-1);
            if (row?.start === start) [row.fold, row.closing] = [null, null];
          } else putIn(tag.at, 0, (over, line) => eol + over + eol + line);
        } else breakBefore(tag.at, starts);
        const shut = { at: tag.at, end: tag.at + closing[0].length, kind: "close", indent: 0, quotes: within };
        if (box) {
          folds.pop();
          box.gone = true;
          box.closed = true;
          box.tag.closing = shut;
          if (box.parent) box.parent.least = Math.min(box.parent.least, box.least + box.base - box.parent.base);
        }
        pointer++;
        breakAfter(shut.end);
        tags.push(shut);
        texted = false;
        continue;
      }
      // A summary parted from its `<details>` by a blank line, or one whose words stand between blank lines (GitHub's way to a
      // heading in a title).
      const own = !tag.closing && starts && !html && top && !top.summary && !top.summaryOpen && !top.texted ? summaryAt(md, tag.at, lead.quotes) : null;
      const opened = !own && !tag.closing && starts && !html && top && !top.summary && !top.summaryOpen && !top.texted ? openingAt(md, tag.at, "summary", lead.quotes) : null;
      if (own || (opened && /^[ \t]*$/.test(md.slice(opened.end, end)))) {
        const stop = own ? own.stop : opened.end;
        top.summary = Boolean(own);
        top.summaryOpen = !own;
        if (stop > end) {
          [end, next] = lineOf(md, stop);
          solid = end;
          while (pointer < found.length && found[pointer].at < stop) pointer++;
        } else pointer++;
        breakAfter(stop);
        tags.push({ at: tag.at, end: stop, kind: "summary", indent: 0, quotes: lead.quotes });
        continue;
      }
      if (tag.closing && top?.summaryOpen && (starts || !html)) {
        const closing = SUMMARY_CLOSING.exec(md.slice(tag.at, tag.at + 40));
        if (closing) {
          breakBefore(tag.at, starts);
          top.summaryOpen = false;
          top.summary = true;
          top.texted = false;
          pointer++;
          breakAfter(tag.at + closing[0].length);
          tags.push({ at: tag.at, end: tag.at + closing[0].length, kind: "summaryClose", indent: 0, quotes: lead.quotes });
          texted = false;
          continue;
        }
      }
      pass();
    }
    if (texted && folds.length) folds.at(-1).texted = true;
    words = texted && !html && !fence;
  }

  leave(0);
  for (const box of open) loosen(box);
  // The containers read: those of a name of the list, none in more than BOX_DEPTH others (a body by its indentation is one already: its lines were read so).
  const boxes = [];
  const around = [];
  const indented = [];
  for (const { says, at, end, quotes, close, cuts: own, ...body } of pairs.sort((a, b) => a.at - b.at)) {
    while (around.length && around.at(-1) < at) around.pop();
    const marked = says.form === "indent";
    if (!marked && (!says.name || around.length >= BOX_DEPTH)) {
      loose.push({ at, kind: says.name ? "deep" : "unknown", word: says.word });
      continue;
    }
    around.push(close.at);
    const box = { at, end, says, quotes, close: { at: close.at, end: close.end } };
    if (marked) {
      box.close.cut = close.cut;
      indented.push({ ...body, box });
    }
    boxes.push(box);
    cuts.push(...own, ...close.cuts);
  }

  // A body written as HTML's is, each of its lines in by four columns or more (its summary in too, or it right under it): read
  // from its own indentation, where CommonMark would read code. An outer fold's comes off its inner ones too.
  for (const fold of all) {
    const { parent } = fold;
    fold.total = parent?.total ?? 0;
    if (parent?.total) fold.from = parent.from;
    if (!fold.closed || fold.least === Infinity || (parent?.total && parent.item !== fold.item)) continue;
    const least = fold.least - fold.total;
    if (least >= 4 && (fold.summaryIn || fold.tight)) {
      fold.own = least;
      fold.total += least;
    }
  }
  // The lines of the bodies written by their indentation, blank ones too (code's): the columns each is read without, by where its indentation starts.
  const taken = new Map();
  for (const { box, from, edge, item, fold, last } of indented) {
    box.indent = edge - from - (fold && fold.item === item ? fold.total : 0);
    for (let line = lineOf(md, box.end)[1]; line < last;) {
      const [end, after] = lineOf(md, line);
      const row = leadIn(md, line, end, box.quotes);
      if (row.got === box.quotes) {
        if (!taken.has(row.from)) taken.set(row.from, { start: line, at: row.at, columns: [] });
        taken.get(row.from).columns.push([from, edge]);
      }
      if (after === line) break;
      line = after;
    }
  }
  for (const row of rows) {
    const { fold, closing } = row;
    let off = fold?.total ?? 0;
    const at = fold?.total ? fold.from : closing?.base ?? 0;
    // (A closing that would stand in too far to be a tag: at its container's edge.)
    if (closing && row.col - at - off >= 4) off = row.col - at;
    if (!off) continue;
    if (taken.has(row.from)) {
      taken.get(row.from).columns.push([at, at + off]);
      continue;
    }
    const [begin, last] = [offsetOf(md, row, at), offsetOf(md, row, at + off)];
    if (begin !== null && last !== null) cuts.push({ at: begin, remove: last - begin, text: "" });
  }
  if (taken.size) {
    const whole = new Set(cuts.filter((cut) => cut.line !== undefined).map((cut) => cut.line)); // (the lines whose indentation another cut writes)
    for (const [from, { start, at, columns }] of taken) {
      const cut = without(md, from, at, columns);
      if (cut.remove && !whole.has(start)) cuts.push({ ...cut, box: true });
    }
  }
  for (const fold of all) if (fold.tag) fold.tag.indent = fold.own;
  // (Text put in at a line's start before what is taken off it; where bodies end at one place, the innermost's end first: the last in the list's order.)
  if (indented.length) cuts.forEach((cut, index) => (cut.rank = cut.end ? -index : 1));
  cuts.sort((a, b) => a.at - b.at || a.remove - b.remove || (a.rank ?? 0) - (b.rank ?? 0));
  return { tags, cuts, passed, boxes, loose: loose.sort((a, b) => a.at - b.at) };
}

// The indentation [from, to) of a line of `text` read without its `columns` ([[from, to)] of them): { at, remove, text }, the cut that takes them out, the
// columns between two of them and what a tab spans past them put back as spaces.
function without(text, from, to, columns) {
  let column = 0;
  let begin = to;
  let last = to;
  let kept = 0;
  let spaces = 0; // of those kept, since the last one taken
  for (let at = from; at < to && isSpace(text[at]); at++) {
    const width = text[at] === "\t" ? 4 - (column % 4) : 1;
    let own = 0;
    for (let each = column; each < column + width; each++) if (!columns.some(([start, end]) => each >= start && each < end)) own++;
    column += width;
    if (own === width && begin === to) continue;
    if (own < width) {
      if (begin === to) begin = at;
      last = at + 1;
      kept += spaces + own;
      spaces = 0;
    } else spaces += own;
  }
  return begin === to ? { at: from, remove: 0, text: "" } : { at: begin, remove: last - begin, text: " ".repeat(kept) };
}

// The place of column `col` (past its quotes) among the indentation of a line `row`, or null where a tab spans it.
function offsetOf(md, row, col) {
  let at = row.from;
  let column = 0;
  while (column < col && at < row.at) {
    column += md[at] === "\t" ? 4 - (column % 4) : 1;
    at++;
  }
  return column === col ? at : null;
}

// ---------- the text read, and back ----------

/** `md` with `cuts` made: { text, places (where the text of each cut starts in it), back(offset, end) (the place in `md` of a place in `text`: `end`, of what ends there), to(offset, end) (the other way) }. */
export function cutText(md, cuts) {
  if (cuts.length === 0) return { text: md, places: [], back: (offset) => offset, to: (offset) => offset };
  const parts = [];
  const places = []; // where each cut's text starts in the text read
  let done = 0;
  let length = 0;
  for (const cut of cuts) {
    parts.push(md.slice(done, cut.at), cut.text);
    length += cut.at - done;
    places.push(length);
    length += cut.text.length;
    done = cut.at + cut.remove;
  }
  parts.push(md.slice(done));
  // The last of `list` at or before `offset` (an end: strictly before it).
  const last = (list, offset, end) => {
    let low = 0;
    let high = list.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (end ? list[middle] < offset : list[middle] <= offset) low = middle + 1;
      else high = middle;
    }
    return low - 1;
  };
  const starts = cuts.map((cut) => cut.at);
  return {
    text: parts.join(""),
    places,
    back(offset, end = false) {
      const index = last(places, offset, end);
      if (index < 0) return offset;
      const cut = cuts[index];
      const past = offset - places[index] - cut.text.length;
      return past >= 0 ? cut.at + cut.remove + past : cut.at;
    },
    to(offset, end = false) {
      const index = last(starts, offset, end);
      if (index < 0) return offset;
      const cut = cuts[index];
      return places[index] + cut.text.length + Math.max(0, offset - cut.at - cut.remove);
    },
  };
}

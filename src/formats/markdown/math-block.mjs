import { leadIn, leadOf, lineOf } from "../../shared/markdown-folds.mjs";
import { cjkCode, texLike } from "../../shared/inline-formula.mjs";

// Formula blocks in every spelling they are written in (0.5.5; docs/folders.md "A formula block's spellings"): `$$` alone on a line above
// and below the TeX (GitHub's), `$$x$$` alone on its line, TeX beside either `$$`, `\[` … `\]` (LaTeX's, as AI answers write it), a
// numbered environment by itself (`\begin{align}` … `\end{align}`), and a ```math fence (parse.mjs reads that one off its code block).
//
// micromark-extension-math reads the first alone: TeX beside the opening `$$` it took for an info string, which nothing showed, and
// a formula whose closing `$$` shares its line, or is missing, went on to the end of the file with all of the note in it. So the construct here
// asks first where a formula closes (formulaAt, over the source), and one that closes nowhere is the words it is. micromark says where a block may
// start, so that code, HTML and front matter are left alone, and the containers around stay its own: a formula whose container ends before
// it closes is refused (`late`), and the text read once more without it (parse.mjs). Its tokens are micromark-extension-math's (mathFlow,
// mathFlowFence, mathFlowFenceSequence, mathFlowValue), which mdast-util-math makes the node of.

const [DOLLAR, BACKSLASH] = [36, 92];
/** Characters a formula block's source has at most: no closing mark is looked for past them. */
export const FORMULA_MOST = 65536;
const isSpace = (ch) => ch === " " || ch === "\t";
/** Whether Markdown text may hold a formula block (but a ```math fence) at all. */
export const mayHoldFormulas = (md) => /\$\$|\\\[|\\begin\{/.test(md);

// The numbered environments KaTeX draws by themselves. One with a label or a reference it draws none of stays the words it is.
const ENVIRONMENT = /^\\begin\{((?:equation|align|alignat|gather)\*?|CD)\}/;
const UNDRAWN = /\\(?:label|ref|eqref|cite)\b/;

// Where `mark` (`$$`, `\]`) first stands in `text`, a backslash taking the character after it with it (`\$$`, `\\]`), or -1.
function markIn(text, mark) {
  for (let at = 0; at < text.length; at++) {
    if (text.startsWith(mark, at)) return at;
    if (text[at] === "\\") at++;
  }
  return -1;
}

const SIGNS = /[\\^_={}&]/;
const CHINESE = /[\u3400-\u9fff]/;
// Whether a line is plainly words, no TeX: a heading, a fence, one with an inline formula or an address, or two Chinese characters or three
// words without any of TeX's signs.
function wordsAlone(line) {
  if (/^#{1,6}[ \t]|^(?:`{3}|~{3})|:\/\//.test(line)) return true;
  const bare = line.replace(/(`+)[^`]+\1|\$[^$]+\$/g, " words ");
  if (SIGNS.test(bare)) return false;
  let cjk = 0;
  for (let at = 0; at < bare.length && cjk < 2; at++) if (cjkCode(bare.charCodeAt(at))) cjk++;
  return cjk >= 2 || (bare.match(/(?<![A-Za-z])[A-Za-z]{2,}(?![A-Za-z])/g) ?? []).length >= 3;
}

/**
 * The formula block that opens at `at` of `md` (a `$$` or `\[`, or an environment's `\begin`, where a block may start): { from (past its opening mark), stop (its TeX's end on
 * the line it closes on), close (its closing mark), end (past it) }, or null where it closes nowhere (no block then: the words it is).
 *
 *   `$$` alone on its line: the next line of as many `$` or more closes it, blank lines in it as CommonMark reads a fence, but none where a line
 *     that is plainly words stands in it too (the closing one is missing: that `$$` opens the next formula); TeX before a `$$` that ends its line closes it as well.
 *   TeX beside the opening `$$`: the next `$$` closes it, which ends its line, no blank line between. (One line of it that starts an item, `- $$x$$`, stays
 *     an inline formula, the item's words: nothing could be put before or after a block on its marker's line.)
 *   `\[` alone, and `\]` alone: no blank line between. TeX beside either: what is between them is TeX (texLike), `[1]` in escaped brackets being words.
 */
export function formulaAt(md, at) {
  const environment = md[at] === "\\" ? ENVIRONMENT.exec(md.slice(at, at + 40))?.[1] ?? null : null;
  const bracket = !environment && md.startsWith("\\[", at);
  let run = 0;
  if (!environment && !bracket) while (md[at + run] === "$") run++;
  if (!environment && !bracket && run < 2) return null;
  const [lineStop, after] = lineOf(md, at);
  const from = environment ? at : at + (bracket ? 2 : run);
  const mark = environment ? `\\end{${environment}}` : bracket ? "\\]" : "$$";
  const alone = !environment && md.slice(from, lineStop).trim() === "";
  if (!alone && run > 2) return null;
  // What it says once closed at `close`: its TeX's end before it, and whether what is between is a formula's.
  const closed = (close, length = mark.length) => {
    if (environment) return { from, stop: close + length, close: close + length, end: close + length };
    let stop = close;
    while (stop > from && isSpace(md[stop - 1])) stop--;
    return { from, stop, close, end: close + length };
  };
  let lineFrom = at;
  while (lineFrom > 0 && md[lineFrom - 1] !== "\n" && md[lineFrom - 1] !== "\r") lineFrom--;
  const tex = [];
  // Whether the lines gathered are TeX: any between two marks each alone; none plainly words beside `$$`; TeX beside `\[`.
  const reads = () => (environment ? !UNDRAWN.test(tex.join("\n")) : bracket ? texLike(tex.join("\n"), { strict: true }) : tex.some((line) => line.trim()) && !(tex.length > 1 && tex.some(wordsAlone)));
  if (!alone) {
    const line = md.slice(from, lineStop);
    const found = markIn(line, mark);
    tex.push(found < 0 ? line : line.slice(0, found));
    if (found >= 0) return line.slice(found + mark.length).trim() === "" && !(run && /[^ \t>]/.test(md.slice(lineFrom, at))) && reads() ? closed(from + found) : null;
  }
  const { quotes, marks } = leadOf(md, lineFrom, at);
  const inside = marks.at(-1)?.quotes === quotes ? marks.at(-1).col : 0;
  let blank = false; // a blank line in it
  let words = false; // a line plainly words in it
  for (let start = after; start < md.length && start - at < FORMULA_MOST;) {
    const [stop, next] = lineOf(md, start);
    const lead = leadIn(md, start, stop, quotes);
    if (lead.got < quotes) return null;
    if (lead.at >= stop) {
      if (!alone || (bracket && tex.length)) return null;
      blank = true;
    } else {
      if (lead.col < inside) return null;
      const line = md.slice(lead.at, stop);
      const found = markIn(line, mark);
      const last = found >= 0 && line.slice(found + mark.length).trim() === "";
      if (alone && !bracket) {
        if (/^\$+[ \t]*$/.test(line)) {
          const length = line.trimEnd().length;
          if (length >= run) return blank && words ? null : closed(lead.at, length);
        } else if (last && run === 2 && !blank) {
          tex.push(line.slice(0, found));
          return reads() ? closed(lead.at + found) : null;
        }
        words ||= wordsAlone(line) || (CHINESE.test(line) && !SIGNS.test(line)); // (a word of it alone too: one typed anew there makes no formula of the lines around it)
      } else {
        // (An opening again before a closing: that one is the formula's.)
        if (bracket ? line.startsWith("\\[") : environment && line.includes(`\\begin{${environment}}`)) return null;
        if (alone && last && found === 0) return closed(lead.at);
        if (blank) return null; // (an empty formula's alone)
      }
      tex.push(found < 0 ? line : line.slice(0, found));
      if (found >= 0 && !(alone && !bracket)) return last && reads() ? closed(lead.at + found) : null;
    }
    if (next <= start) break;
    start = next;
  }
  return null;
}

/**
 * micromark's extension that reads the formula blocks of `md`, the text it is to read (formulaAt). `refused`: the places of openings that are none;
 * `late`: each whose container ended before it closed is put here (the parse is then none: read again with them refused); `short`: those alone that
 * close on the line they open on, which no container can end in.
 */
export function formulaBlocks(md, { refused = new Set(), late = [], short = false } = {}) {
  const found = new Map(); // (asked more than once of a line: as it interrupts a paragraph, and as it is read)
  const formulaOf = (at) => {
    if (!found.has(at)) {
      const formula = refused.has(at) ? null : formulaAt(md, at);
      found.set(at, short && formula && formula.end > lineOf(md, at)[0] ? null : formula);
    }
    return found.get(at);
  };
  const construct = { name: "mathFlow", tokenize, concrete: true };
  return { flow: { [DOLLAR]: construct, [BACKSLASH]: construct } };

  function tokenize(effects, ok, nok) {
    const self = this;
    const tail = self.events.at(-1);
    const indent = tail?.[1].type === "linePrefix" ? tail[2].sliceSerialize(tail[1], true).length : 0;
    const here = () => self.now().offset;
    const blank = (code) => code === -2 || code === -1 || code === 32;
    let formula = null;
    let at = 0;
    return start;

    function start(code) {
      at = here();
      formula = formulaOf(at);
      if (!formula) return nok(code);
      effects.enter("mathFlow");
      effects.enter("mathFlowFence");
      if (formula.from === at) return opened(code);
      effects.enter("mathFlowFenceSequence");
      return opening(code);
    }
    function opening(code) {
      effects.consume(code);
      if (here() < formula.from) return opening;
      return (next) => {
        effects.exit("mathFlowFenceSequence");
        return self.interrupt ? ok(next) : spaces("whitespace", opened)(next);
      };
    }
    function opened(code) {
      if (self.interrupt) return ok(code);
      effects.exit("mathFlowFence");
      return between(code);
    }
    // In the formula, at the start of a line's TeX, at a line's end or at what closes it.
    function between(code) {
      if (here() >= formula.stop && (blank(code) || here() >= formula.close)) return spaces("whitespace", closing)(code);
      if (code === null) return none(code);
      if (code < -2) {
        effects.enter("lineEnding");
        effects.consume(code);
        effects.exit("lineEnding");
        return line;
      }
      effects.enter("mathFlowValue");
      return value(code);
    }
    function value(code) {
      if (code === null || code < -2 || here() >= formula.stop) {
        effects.exit("mathFlowValue");
        return between(code);
      }
      effects.consume(code);
      return value;
    }
    // At a line's start, past its containers: as much of its indentation taken off as the opening had.
    function line(code) {
      if (code === null || self.parser.lazy[self.now().line]) return none(code);
      return here() >= formula.stop ? between(code) : spaces("linePrefix", between, indent)(code);
    }
    function closing(code) {
      if (here() < formula.close) return none(code);
      if (formula.end === formula.close) return closed(code);
      effects.enter("mathFlowFence");
      effects.enter("mathFlowFenceSequence");
      return mark(code);
    }
    function mark(code) {
      if (here() >= formula.end) {
        effects.exit("mathFlowFenceSequence");
        effects.exit("mathFlowFence");
        return spaces("whitespace", closed)(code);
      }
      if (code === null || code < -2) return none(code);
      effects.consume(code);
      return mark;
    }
    function closed(code) {
      effects.exit("mathFlow");
      return ok(code);
    }
    function none(code) {
      late.push(at);
      return nok(code);
    }
    // Spaces and tabs (`most` columns of them at the most) as a token `type`, then `then`.
    function spaces(type, then, most = Infinity) {
      let taken = 0;
      return (code) => {
        if (!blank(code) || taken >= most) return then(code);
        effects.enter(type);
        return more(code);
      };
      function more(code) {
        if (!blank(code) || taken >= most) {
          effects.exit(type);
          return then(code);
        }
        taken++;
        effects.consume(code);
        return more;
      }
    }
  }
}

/**
 * How the formula block at md[start, end) is written: { mark (its opening one: `$$`, `\[`, a ```math fence's backticks, "" for an environment), from (where
 * its TeX starts on the opening line, null where it starts on the next) }.
 */
export function formulaForm(md, start, end) {
  let at = start;
  while (at < end && isSpace(md[at])) at++;
  const mark = /^(?:\$\$+|\\\[|`{3,}|~{3,})/.exec(md.slice(at, Math.min(end, at + 1000)))?.[0] ?? "";
  if (/^[`~]/.test(mark)) return { mark, from: null };
  let from = at + mark.length;
  while (from < end && isSpace(md[from])) from++;
  return { mark, from: from >= end || md[from] === "\n" || md[from] === "\r" ? null : from };
}

/**
 * The lines a formula block of `tex` is written in: between `\[` and `\]` (`bracket`: one of the file's written so) where that reads back, else between `$$`
 * alone, which reads in most tools; a ```math fence where neither does, or where it is asked for (`fence`).
 */
export function formulaLines(tex, { bracket = false, fence: fenced = false } = {}) {
  const lines = tex.split("\n");
  for (const [open, close] of fenced ? [] : [...(bracket ? [["\\[", "\\]"]] : []), ["$$", "$$"]]) {
    const written = [open, ...lines, close].join("\n");
    const read = formulaAt(written, 0);
    if (read?.end === written.length && read.from === open.length) return [open, ...lines, close];
  }
  let fence = "```";
  for (const [run] of tex.matchAll(/`{3,}/g)) if (run.length >= fence.length) fence = "`".repeat(run.length + 1);
  return [`${fence}math`, ...lines, fence];
}

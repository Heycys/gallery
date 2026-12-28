import { math } from "micromark-extension-math";
import { blank, cjkCode, digit, formulaRun, lineEnding, priceWords, texLike } from "../../shared/inline-formula.mjs";

/** What stands for a `_` of a fold's or a container's title while it is read (parse.mjs readTitle: no emphasis there), a formula's own among them. */
export const UNDERSCORE = String.fromCharCode(0xe05f);

// Inline formulas (md-syntax, 2026-12-13, the user's word: “这一行有一个
// $0.28 到 $0.20 的价钱，不是公式；这个才是公式：$E=mc^2$……这种$$和****的错误一定要避免”). A formula of one `$` on each side
// by the rule written once in src/shared/inline-formula.mjs (a paste reads by it too): Pandoc's (Obsidian's, by a third party's
// word; GitHub's own is narrower, docs/folders.md "Inline formulas", and is not followed: a Chinese line's `：$x$` would be
// words), the opening `$` followed by a character that is no space, the closing one preceded by one and not followed by a
// digit, the next single `$` that is not escaped deciding (when it cannot close there is no formula, and the opening `$` is a
// character of the text: the next `$` may open one in turn), a backslash in a formula taking the character after it with it
// (`$\sqrt{\$4}$`: `\$` closes nothing, as GitHub's help and Pandoc have it); and a price's: an opening `$` before a digit
// whose formula closes is read on (a check, formulaRun over the codes after it) and is words when the `$` after it pair into
// formulas of fewer CJK characters, one `$` left over either way (`$0.20 的价钱……：$E=mc^2$`, `价格$5，公式$x$`: the review
// of md-syntax, 2026-12-13, found the first rule tried here, a closing `$` before an ASCII letter, `\`, `(`, `[` or `{` none
// after a price's, made words of `$10^3$m` and `$5\%$[^1]` and missed `价格$5，负数$-x$`). Two or more `$` (`$$x$$` amid words)
// are a formula always. Otherwise micromark-extension-math's own construct (its lib/math-text.js, MIT, Titus Wormer), the same tokens,
// which mdast-util-math reads: mathText, mathTextSequence, mathTextData, space, lineEnding and mathTextPadding. Formula blocks
// ($$ on lines of their own) are math-block.mjs's. The writer (words.mjs) writes a formula `$$…$$` where `$…$`
// would not read back by these rules (formulaSource).

const DOLLAR = 36;
const SPACE = 32;
const BACKSLASH = 92;
// micromark's codes: -5 CR, -4 LF, -3 CRLF (line endings), -2 a tab, -1 a virtual space; null the end.

function tokenizeMathText(effects, ok, nok) {
  let sizeOpen = 0;
  let size = 0;
  let token;
  let price = false; // one `$` followed by a digit
  let cjk = 0; // the CJK characters in the formula (a price's reading: formulaRun)
  let last = null; // the code consumed last inside the formula (what precedes a closing sequence)
  let closesAfterBlank = false;
  return start;

  function start(code) {
    effects.enter("mathText");
    effects.enter("mathTextSequence");
    return sequenceOpen(code);
  }
  function sequenceOpen(code) {
    if (code === DOLLAR) {
      effects.consume(code);
      sizeOpen++;
      return sequenceOpen;
    }
    // One `$`: no formula when a space, a line ending or the end follows it.
    if (sizeOpen === 1 && blank(code)) return nok(code);
    price = sizeOpen === 1 && digit(code);
    effects.exit("mathTextSequence");
    return between(code);
  }
  function between(code) {
    if (code === null) return nok(code);
    if (code === DOLLAR) {
      closesAfterBlank = blank(last);
      token = effects.enter("mathTextSequence");
      size = 0;
      return sequenceClose(code);
    }
    if (code === SPACE) {
      effects.enter("space");
      effects.consume(code);
      effects.exit("space");
      last = code;
      return between;
    }
    if (lineEnding(code)) {
      effects.enter("lineEnding");
      effects.consume(code);
      effects.exit("lineEnding");
      last = code;
      return between;
    }
    effects.enter("mathTextData");
    return data(code);
  }
  function data(code) {
    if (code === null || code === SPACE || code === DOLLAR || lineEnding(code)) {
      effects.exit("mathTextData");
      return between(code);
    }
    effects.consume(code);
    last = code;
    if (cjkCode(code)) cjk++;
    return code === BACKSLASH ? escaped : data;
  }
  // After a backslash: the character after it is the formula's, whatever it is (a `$` closes nothing), but a line's end.
  function escaped(code) {
    if (code === null || lineEnding(code)) return data(code);
    effects.consume(code);
    last = BACKSLASH;
    if (cjkCode(code)) cjk++;
    return data;
  }
  function sequenceClose(code) {
    if (code === DOLLAR) {
      effects.consume(code);
      size++;
      return sequenceClose;
    }
    if (size === sizeOpen) {
      // One `$` each side: it closes only after a character that is no space, and before no digit; the first one that
      // cannot close ends the formula there (no formula: the opening `$` is words), as Pandoc reads it, so that two sums of
      // money in a line make no formula of the words between them. A price's (an opening `$` before a digit) read on.
      if (sizeOpen === 1 && (closesAfterBlank || digit(code))) return nok(code);
      if (price) return effects.check({ tokenize: tokenizeAhead, partial: true }, nok, close)(code);
      return close(code);
    }
    // Another number of `$`: characters of the formula.
    token.type = "mathTextData";
    last = DOLLAR;
    return data(code);
  }
  function close(code) {
    effects.exit("mathTextSequence");
    effects.exit("mathText");
    return ok(code);
  }
  // From the closing `$` of a price's formula on (micromark's check: nothing kept): ok when the price's `$` is words.
  function tokenizeAhead(effects, ok, nok) {
    const feed = formulaRun(2, { before: cjk });
    return ahead;
    function ahead(code) {
      const found = feed(code);
      if (found) return priceWords(found) ? ok(code) : nok(code);
      effects.consume(code);
      return ahead;
    }
  }
}

// What may come before an opening `$`: anything but another `$` (unless that one is escaped), as the extension says.
function previous(code) {
  return code !== DOLLAR || this.events[this.events.length - 1][1].type === "characterEscape";
}

// LaTeX's inline formula, `\(x^2\)` (0.5.5: Agents write it in Markdown files), the same tokens: from a `\(` to the next `\)` where what is between
// is TeX (texLike: `\(foo\)` is a parenthesis escaped), else the escapes and the words they are. A backslash takes the character after it with it
// (`\\)` closes nothing); another `\(` before a `\)` ends it, so that each is read to the next alone.
const [OPEN, CLOSE] = [40, 41];
function tokenizeParentheses(effects, ok, nok) {
  const self = this;
  const before = self.previous > 0 ? String.fromCharCode(self.previous) : "";
  let from = null; // where its TeX starts
  let stop = null; // and ends
  return start;

  function start(code) {
    effects.enter("mathText");
    effects.enter("mathTextSequence");
    effects.consume(code);
    return open;
  }
  function open(code) {
    if (code !== OPEN) return nok(code);
    effects.consume(code);
    return opened;
  }
  function opened(code) {
    effects.exit("mathTextSequence");
    from = self.now();
    return between(code);
  }
  function between(code) {
    if (code === null) return nok(code);
    if (code === BACKSLASH) return backslash(code);
    if (code === SPACE || lineEnding(code)) {
      const type = code === SPACE ? "space" : "lineEnding";
      effects.enter(type);
      effects.consume(code);
      effects.exit(type);
      return between;
    }
    effects.enter("mathTextData");
    return data(code);
  }
  function data(code) {
    if (code === BACKSLASH) {
      effects.exit("mathTextData");
      return backslash(code);
    }
    if (code === null || code === SPACE || lineEnding(code)) {
      effects.exit("mathTextData");
      return between(code);
    }
    effects.consume(code);
    return data;
  }
  function backslash(code) {
    stop = self.now();
    return effects.attempt({ tokenize: tokenizeClosing, partial: true }, close, escaped)(code);
  }
  function close(code) {
    if (!texLike(self.sliceSerialize({ start: from, end: stop }).replaceAll(UNDERSCORE, "_"), { before })) return nok(code);
    effects.exit("mathText");
    return ok(code);
  }
  // A backslash of the TeX's, and the character it takes with it.
  function escaped(code) {
    effects.enter("mathTextData");
    effects.consume(code);
    return (next) => {
      if (next === OPEN) return nok(next);
      if (next === null || lineEnding(next)) return data(next);
      effects.consume(next);
      return data;
    };
  }
  function tokenizeClosing(effects, ok, nok) {
    return (code) => {
      effects.enter("mathTextSequence");
      effects.consume(code);
      return (next) => {
        if (next !== CLOSE) return nok(next);
        effects.consume(next);
        effects.exit("mathTextSequence");
        return ok;
      };
    };
  }
}

/** micromark's extension of the inline formulas, by the rules above. */
export function inlineFormulas() {
  const { resolve } = math().text[DOLLAR];
  return {
    text: {
      [DOLLAR]: { tokenize: tokenizeMathText, resolve, previous, name: "mathText" },
      [BACKSLASH]: { tokenize: tokenizeParentheses, resolve, name: "mathText" },
    },
  };
}
/** The math extension as Gallery 0.5.4 and before had it (render.mjs unitsBefore): no `\(` `\)`, and the extension's own formula blocks. */
export function formulasBefore() {
  return { flow: math().flow, text: { [DOLLAR]: inlineFormulas().text[DOLLAR] } };
}

/**
 * What an inline formula's source says: { marks (its opening and closing ones with a … between, a space beside each where it has them: `\( … \)`; null for
 * `$…$`), tex (what stands between them) }.
 */
export function formulaMarks(source) {
  const open = /^(?:\\\(|\$`(?=[^`]+`\$$)|\$+)/.exec(source)?.[0] ?? "";
  const close = open === "\\(" ? "\\)" : open === "$`" ? "`$" : open;
  const inner = source.slice(open.length, source.length - close.length);
  if (open === "$" || !source.endsWith(close)) return { marks: null, tex: inner };
  const pad = open !== "$`" && /^ [\s\S]*\S[\s\S]* $/.test(inner) ? " " : "";
  return { marks: `${open}${pad}…${pad}${close}`, tex: inner.slice(pad.length, inner.length - pad.length) };
}
const MARKS = /^(?:\\\( ?… ?\\\)|\$`…`\$|(\$\$+) ?… ?\1)$/;
const loneDollar = (tex) => tex.replace(/\\[\s\S]|\${2,}/g, "").includes("$"); // (one alone would close `$…$`)
const backslashed = (tex) => (/(\\+)$/.exec(tex)?.[1].length ?? 0) % 2 === 1;
// Whether `tex` between `marks` reads back as that formula, words before and after it: `alone`, none (`$$x$$` alone on its line is a block).
function marksHold(marks, tex, { before, after, alone }) {
  if (!MARKS.test(marks) || !tex.trim() || /(?:\r\n|\n|\r(?!\n))[ \t]*(?:\r|\n)/.test(tex)) return false;
  if (marks.startsWith("\\(")) return texLike(tex, { before }) && !/^(?:[^\\]|\\[^()])*\\[()]/.test(tex) && !backslashed(tex);
  if (marks.startsWith("$`")) return !/[`$]/.test(tex) && !digit(after ? after.codePointAt(0) : null);
  return !alone && !tex.includes("$$") && !/^\$|\$$/.test(tex) && !backslashed(tex);
}
/**
 * How a formula `tex` is written amid words so that it reads back as that formula by the rules above: with the `marks` its file has
 * (formulaMarks) where they hold; else `$tex$`, or `$$tex$$` when its edges are spaces, when a digit follows it, when it ends with a backslash
 * that is not half of a pair, when it holds a `$`. `before`, `after`: the characters around it, "" for none; `alone`: nothing else on its line
 * (`$$tex$$` is a block there: then GitHub's `` $`tex`$ ``). (A price's reading may still make words of it, a `$` before a digit in
 * the words around it: put's check reads it back.)
 */
export function formulaSource(tex, after = "", { marks = null, before = "", alone = false } = {}) {
  if (marks && marksHold(marks, tex, { before, after, alone })) return marks.replace("…", () => tex);
  const next = after ? after.codePointAt(0) : null;
  if (!/^\s|\s$/.test(tex) && !digit(next) && !backslashed(tex) && !loneDollar(tex)) return `$${tex}$`;
  return alone && !/[`$]/.test(tex) ? `$\`${tex}\`$` : `$$${tex}$$`;
}

import { math } from "micromark-extension-math";
import { blank, cjkCode, digit, formulaRun, lineEnding, priceWords } from "../../shared/inline-formula.mjs";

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
// which mdast-util-math reads: mathText, mathTextSequence, mathTextData, space, lineEnding and mathTextPadding. Flow formulas
// ($$ on lines of their own) are the extension's, unchanged. The writer (words.mjs) writes a formula `$$…$$` where `$…$`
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

/** The math extension of micromark with inline formulas by the rule above. */
export function githubMath() {
  const original = math();
  const construct = original.text[DOLLAR];
  return {
    flow: original.flow,
    text: { [DOLLAR]: { tokenize: tokenizeMathText, resolve: construct.resolve, previous, name: "mathText" } },
  };
}

/**
 * How a formula `tex` is written amid words so that it reads back as that formula by the rule above: `$tex$`, else `$$tex$$`
 * (`after`: the character the words go on with, "" for none): when its edges are spaces, when a digit follows it, when it
 * ends with a backslash that is not half of a pair. (A price's reading may still make words of it, a `$` before a digit in
 * the words around it: put's check reads it back.)
 */
export function formulaSource(tex, after = "") {
  const next = after ? after.codePointAt(0) : null;
  const trailing = /(\\+)$/.exec(tex)?.[1].length ?? 0;
  const single = !/^\s|\s$/.test(tex) && !digit(next) && trailing % 2 === 0;
  return single ? `$${tex}$` : `$$${tex}$$`;
}

import { cjkCharacter } from "./cjk.mjs";

// The rule an inline formula of one `$` each side is read by, written once (md-syntax, 2026-12-13; the user's word: “这一行有
// 一个 $0.28 到 $0.20 的价钱，不是公式；这个才是公式：$E=mc^2$……这种$$和****的错误一定要避免”): the Markdown reading's
// (src/formats/markdown/math-text.mjs, micromark's construct, which reads micromark's codes) and a paste's (the page's
// src/editor/page/clipboard/import/inline.mjs, which reads a string: inlineFormulaAt).
//
// Pandoc's rule: the opening `$` before a character that is no space, the closing one after one and before no digit; the next
// single `$` decides (one that cannot close leaves the opening `$` words); in a formula a backslash takes the character after
// it (`\$` closes nothing); a run of two or more `$` inside one of a single `$` is its characters. And a price's: a `$` before a
// digit (`$0.20`, `$5`) that this rule pairs with the next is read on: each `$` after the closing one paired in turn with the
// next, up to the first that pairs with none. When that one is an odd number of `$` past the price's (each reading then leaves
// one `$` words, the price's or that one) and the price's reading makes formulas of fewer CJK characters than Pandoc's, the
// price's `$` is words: `$0.28 到 $0.20 的价钱，不是公式；这个才是公式：$E=mc^2$。`, `价格$5，公式$x$`, `价格$5，负数$-x$` read
// a price and a formula, where Pandoc makes a formula of `0.20 的价钱……：` and leaves `E=mc^2$` words. Anything else is
// Pandoc's reading: `$10^3$m`, `$5\%$[^1]`, `从$1$到$n$`, `$1$和$x$` (an even number: every `$` paired), `单价$5，单位$m` (no
// formula after it: a formula, as Pandoc, Obsidian and Typora read it; the writer escapes such a `$` typed: escape.mjs).
// micromark's codes: null the end, -5 -4 -3 a line ending, -2 a tab, -1 a virtual space; else a UTF-16 unit. Pure.

const DOLLAR = 36;
const SPACE = 32;
const BACKSLASH = 92;
const [OPEN, BODY, ESCAPED, RUN] = [0, 1, 2, 3];
export const lineEnding = (code) => code !== null && code < -2;
export const blank = (code) => code === null || code < 0 || code === SPACE;
export const digit = (code) => code !== null && code >= 48 && code <= 57;
/** Whether a code (a UTF-16 unit) is a CJK character (src/shared/cjk.mjs): what a price's reading counts in formulas. */
export const cjkCode = (code) => code !== null && code >= 0x1100 && cjkCharacter(String.fromCharCode(code));

/**
 * Formulas of one `$` each side read on from just after an opening `$`, the `first`-th counted from a price's (1): fed codes one
 * by one, undefined while it reads on, else what it found: `at`, the number of the first `$` that opens no formula the next
 * single `$` closes (Infinity once past the `until`-th); `closeAt`, the codes fed before the one after the first's closing `$`
 * (-1: none); `cjk`, the CJK characters of the words made formulas, [by the `$` of odd numbers (Pandoc's reading from the
 * price's), by those of even numbers (the price's, its own `$` words)]; `before`: the first formula's, when `first` is 2.
 */
export function formulaRun(first = 1, { before = 0, until = Infinity } = {}) {
  let k = first;
  let state = OPEN;
  let lastBlank = false;
  let runBlank = false;
  let run = 0;
  let count = 0;
  let fed = 0;
  let closeAt = -1;
  const cjk = [first === 2 ? before : 0, 0];
  const found = (at) => ({ at, closeAt, cjk });
  return function feed(code) {
    fed++;
    for (;;) {
      if (state === OPEN) {
        // The `$` opens no formula before a space, a line ending or the end.
        if (blank(code)) return found(k);
        state = BODY;
        lastBlank = false;
        count = 0;
        continue;
      }
      if (state === BODY) {
        if (code === null) return found(k);
        if (code === DOLLAR) {
          state = RUN;
          run = 1;
          runBlank = lastBlank;
          return undefined;
        }
        if (code === BACKSLASH) {
          state = ESCAPED;
          lastBlank = false;
          return undefined;
        }
        lastBlank = blank(code);
        if (cjkCode(code)) count++;
        return undefined;
      }
      if (state === ESCAPED) {
        state = BODY;
        if (code === null || lineEnding(code)) continue;
        lastBlank = false;
        if (cjkCode(code)) count++;
        return undefined;
      }
      // A run of `$` in the formula: two or more its characters; one closes it after no blank and before no digit.
      if (code === DOLLAR) {
        run++;
        return undefined;
      }
      if (run > 1) {
        state = BODY;
        lastBlank = false;
        continue;
      }
      if (runBlank || digit(code)) return found(k);
      cjk[k % 2 === 1 ? 0 : 1] += count;
      if (k === first) closeAt = fed - 1;
      k++;
      if (k > until) return found(Infinity);
      state = OPEN;
    }
  };
}

/** Whether a price's `$` is words, by what formulaRun found reading on from it (above). */
export const priceWords = ({ at, cjk }) => Number.isFinite(at) && at >= 3 && at % 2 === 1 && cjk[1] < cjk[0];

// A string's character at `index` as micromark's code.
function codeAt(text, index) {
  if (index >= text.length) return null;
  const unit = text.charCodeAt(index);
  return unit === 10 ? -4 : unit === 13 ? -5 : unit === 9 ? -2 : unit;
}

/**
 * The formula of one `$` each side that `text[at]`, a `$`, opens by the rule above: { end (past its closing `$`), tex }, or
 * null. `plain`: Pandoc's rule alone, the price's reading not asked (how other Markdown readers read it). The `$` before it
 * is the caller's to look at (micromark opens none right after an unescaped `$`).
 */
export function inlineFormulaAt(text, at, { plain = false } = {}) {
  if (text.charCodeAt(at) !== DOLLAR || text.charCodeAt(at + 1) === DOLLAR) return null;
  const price = !plain && digit(codeAt(text, at + 1));
  const feed = formulaRun(1, { until: price ? Infinity : 1 });
  for (let index = at + 1; ; index++) {
    const result = feed(codeAt(text, index));
    if (!result) continue;
    if (result.closeAt < 0 || (price && priceWords(result))) return null;
    const end = at + 1 + result.closeAt;
    return { end, tex: text.slice(at + 1, end - 1) };
  }
}

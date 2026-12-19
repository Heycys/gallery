import { attention } from "micromark-core-commonmark";
import { cjkCharacter } from "../../shared/cjk.mjs";

// Emphasis and strikethrough read the way Chinese, Japanese and Korean are written (md-syntax, 2026-12-13; the user's word:
// “这种$$和****的错误一定要避免……gallery不能有这种低级的解析错误”): CommonMark's rule for where a run of * _ ~ may open
// and close, with tats-u's markdown-cjk-friendly amendment (github.com/tats-u/markdown-cjk-friendly, its specification.md;
// MIT, Copyright (c) 2025 Tatsunori Uchino, listed in THIRD-PARTY-NOTICES.md), so that `**“引号”**后面`, `**粗体。**接着`,
// `**注意：**内容` and `这是**“重点”**内容` are bold, as a Chinese writer means them and CommonMark (GitHub) does not read
// them. Punctuation that is CJK (。，：「」（）, the full-width forms: East Asian Width W, F or H) counts beside a run as a
// letter does, and a run beside punctuation that is not (“” — . : of ASCII and the like) opens after a CJK character and
// closes before one. Text without CJK reads as CommonMark reads it. The amendment is for runs of two and more (`**`, `__`,
// `~~`, `***`): a lone `*`, `_` or `~` reads by CommonMark's rule alone, micromark's own (the review of md-syntax, 2026-12-13:
// a `~` for "about" or a `*` for a note's mark beside Chinese punctuation, `预计耗时：~3 小时，成本：~5 元。`, `价格：*100元，*注释`,
// paired into a strikethrough or an italic by the amendment, where main, GitHub and the writer meant words; Chinese has no
// italic to speak of, and bold is what the user asked for). The rule is the package's (micromark-extension-cjk-friendly
// 2.0.2 and its -gfm-strikethrough 2.0.1, whose open and close expressions are written here as it writes them), the
// tokenizer micromark's own (micromark-core-commonmark's attention, its resolver used as it is: the same tokens, the same
// pairing); CJK is told by Unicode blocks and scripts (cjkClass below) rather than by the package's East Asian Width table.

const WHITESPACE = 1;
const PUNCTUATION = 2;
const CJK = 4096;
const IVS = 8192; // an ideographic variation selector (U+E0100–U+E01EF): the character before it is what it is
const VS = 16384; // a non-emoji general-use variation selector (U+FE00–U+FE0E)
const ASTERISK = 42;
const UNDERSCORE = 95;
const TILDE = 126;

const PUNCTUATION_RE = /[\p{P}\p{S}]/u;
const WHITESPACE_RE = /\s/u;
// East Asian Width W, F and H by blocks and scripts (the package asks get-east-asian-width): src/shared/cjk.mjs (the package's N
// width Hangul too).

/** The class of a character beside a run (micromark's code: null the end, below 0 a line ending, tab or virtual space). */
export function cjkClass(code) {
  if (code === null || code < 0 || code === 32) return WHITESPACE;
  const ch = String.fromCodePoint(code);
  if (WHITESPACE_RE.test(ch)) return WHITESPACE;
  let value = 0;
  if (code >= 0x1100) {
    if (code >= 0xfe00 && code <= 0xfe0e) return VS;
    if (code >= 0xe0100 && code <= 0xe01ef) return IVS;
    if (cjkCharacter(ch)) value |= CJK;
  }
  if (PUNCTUATION_RE.test(ch)) value |= PUNCTUATION;
  return value;
}
const isWhitespace = (group) => Boolean(group & WHITESPACE);
const isNonCjkPunctuation = (group) => (group & (CJK | PUNCTUATION)) === PUNCTUATION;
const isCjk = (group) => Boolean(group & CJK);
const isCjkOrIvs = (group) => Boolean(group & (CJK | IVS));
const isSpaceOrPunctuation = (group) => Boolean(group & (WHITESPACE | PUNCTUATION));
// CommonMark's class of a character beside a run, micromark's (micromark-util-classify-character): of a UTF-16 unit, as
// micromark reads them; 1 white space (a line's edge too), 2 punctuation, 0 anything else.
function commonClass(code) {
  if (code === null || code < 0 || code === 32) return 1;
  const ch = String.fromCharCode(code);
  if (WHITESPACE_RE.test(ch)) return 1;
  return PUNCTUATION_RE.test(ch) ? 2 : 0;
}

// micromark reads UTF-16 code units: the character before a run, or after it, may be half of a surrogate pair. The whole
// code point is read from the text around the tokenizer's place (a CJK ideograph of plane 2 is one).
const highSurrogate = (code) => code !== null && code >= 0xd800 && code <= 0xdbff;
const lowSurrogate = (code) => code !== null && code >= 0xdc00 && code <= 0xdfff;
function previousPoint(code, now, slice) {
  if (!lowSurrogate(code) || now._bufferIndex < 2) return code;
  const point = slice({ start: { ...now, _bufferIndex: now._bufferIndex - 2 }, end: now }).codePointAt(0);
  return point && point >= 0x10000 ? point : code;
}
function nextPoint(code, now, slice) {
  if (!highSurrogate(code)) return code;
  const point = slice({ start: now, end: { ...now, _bufferIndex: now._bufferIndex + 2 } }).codePointAt(0);
  return point && point >= 0x10000 ? point : code;
}
// The character before the one before the run (when that one is a variation selector), or null.
function twoBefore(previous, now, slice) {
  const width = previous >= 0x10000 ? 2 : 1;
  if (now._bufferIndex < 1 + width) return null;
  const text = slice({ start: { ...now, _bufferIndex: Math.max(0, now._bufferIndex - width - 2) }, end: { ...now, _bufferIndex: now._bufferIndex - width } });
  const last = text.charCodeAt(text.length - 1);
  if (Number.isNaN(last)) return null;
  if (text.length < 2 || !lowSurrogate(last)) return last;
  const point = text.codePointAt(0);
  return point && point >= 0x10000 ? point : last;
}
// The class the character before a run counts as: a variation selector after a character counts as that character (‘ ’ “ ”
// with U+FE01, their full-width form, as CJK punctuation).
function precedingClass(previous, now, slice) {
  const before = cjkClass(previous);
  if (before !== VS) return before;
  const two = twoBefore(previous, now, slice);
  const group = cjkClass(two);
  if (!two || isWhitespace(group)) return before;
  if (previous === 0xfe01 && [0x2018, 0x2019, 0x201c, 0x201d].includes(two)) return CJK | PUNCTUATION;
  return group & ~IVS;
}

// A run of * or _: micromark's attention, its open and close by the amended rule.
function tokenizeAttention(effects, ok) {
  const attentionMarkers = this.parser.constructs.attentionMarkers.null;
  const { now, sliceSerialize } = this;
  const unit = this.previous;
  const previous = previousPoint(unit, now(), sliceSerialize);
  const beforePrimary = precedingClass(previous, now(), sliceSerialize);
  let marker;
  let size = 0;
  return start;
  function start(code) {
    marker = code;
    effects.enter("attentionSequence");
    return inside(code);
  }
  function inside(code) {
    if (code === marker) {
      effects.consume(code);
      size++;
      return inside;
    }
    const token = effects.exit("attentionSequence");
    // One alone: CommonMark's rule, as micromark's attention writes it.
    if (size === 1) {
      const [before, after] = [commonClass(unit), commonClass(code)];
      const open = !after || (after === 2 && Boolean(before)) || (attentionMarkers.includes(code) && code !== ASTERISK && code !== UNDERSCORE);
      const close = !before || (before === 2 && Boolean(after)) || (attentionMarkers.includes(unit) && unit !== ASTERISK && unit !== UNDERSCORE);
      token._open = Boolean(marker === ASTERISK ? open : open && (before || !close));
      token._close = Boolean(marker === ASTERISK ? close : close && (after || !open));
      return ok(code);
    }
    const after = cjkClass(nextPoint(code, now(), sliceSerialize));
    const beforeNonCjkPunctuation = isNonCjkPunctuation(beforePrimary);
    const beforeSpaceOrNonCjkPunctuation = beforeNonCjkPunctuation || isWhitespace(beforePrimary) || previous === ASTERISK || previous === UNDERSCORE;
    const afterNonCjkPunctuation = isNonCjkPunctuation(after);
    const afterSpaceOrNonCjkPunctuation = afterNonCjkPunctuation || isWhitespace(after) || code === ASTERISK || code === UNDERSCORE;
    const open = !afterSpaceOrNonCjkPunctuation || (afterNonCjkPunctuation && (beforeSpaceOrNonCjkPunctuation || isCjkOrIvs(beforePrimary)))
      || (attentionMarkers.includes(code) && code !== ASTERISK && code !== UNDERSCORE);
    const close = !beforeSpaceOrNonCjkPunctuation || (beforeNonCjkPunctuation && (afterSpaceOrNonCjkPunctuation || isCjk(after)))
      || (attentionMarkers.includes(previous) && previous !== ASTERISK && previous !== UNDERSCORE);
    token._open = Boolean(marker === ASTERISK ? open : open && (isSpaceOrPunctuation(beforePrimary) || !close));
    token._close = Boolean(marker === ASTERISK ? close : close && (isSpaceOrPunctuation(after) || !open));
    return ok(code);
  }
}

const cjkAttention = { name: "attention", tokenize: tokenizeAttention, resolveAll: attention.resolveAll };

// A run of ~ (GFM's strikethrough, one or two, as micromark-extension-gfm-strikethrough reads them): its open and close by
// the amended rule (one alone by CommonMark's, as GFM's tokenizer reads it), its pairing the strikethrough's own resolver
// (`resolveAll`, of the GFM extension the parse uses).
function strikethroughTokenizer(single) {
  return function tokenizeStrikethrough(effects, ok, nok) {
    const { now, sliceSerialize, events } = this;
    const unit = this.previous;
    const previous = previousPoint(unit, now(), sliceSerialize);
    let size = 0;
    return start;
    function start(code) {
      if (previous === TILDE && events[events.length - 1][1].type !== "characterEscape") return nok(code);
      effects.enter("strikethroughSequenceTemporary");
      return more(code);
    }
    function more(code) {
      if (code === TILDE) {
        if (size > 1) return nok(code);
        effects.consume(code);
        size++;
        return more;
      }
      if (size < 2 && !single) return nok(code);
      const token = effects.exit("strikethroughSequenceTemporary");
      if (size === 1) {
        const [alone, after] = [commonClass(unit), commonClass(code)];
        token._open = !after || (after === 2 && Boolean(alone));
        token._close = !alone || (alone === 2 && Boolean(after));
        return ok(code);
      }
      const before = cjkClass(previous);
      const beforePrimary = precedingClass(previous, now(), sliceSerialize);
      const after = cjkClass(nextPoint(code, now(), sliceSerialize));
      const beforeSpaceOrNonCjkPunctuation = isNonCjkPunctuation(beforePrimary) || isWhitespace(beforePrimary);
      const afterSpaceOrNonCjkPunctuation = isNonCjkPunctuation(after) || isWhitespace(after);
      token._open = !afterSpaceOrNonCjkPunctuation || (after === PUNCTUATION && (beforeSpaceOrNonCjkPunctuation || isCjk(beforePrimary) || before === IVS));
      token._close = !beforeSpaceOrNonCjkPunctuation || (before === PUNCTUATION && (afterSpaceOrNonCjkPunctuation || isCjk(after)));
      return ok(code);
    }
  };
}

/**
 * Whether a run of two or more `marker` (* _ ~) between the characters `before` and `after` ("" for a line's edge) can
 * open, and can close, by the amended rule (the tokenizers' above): what the writer asks of a mark of the file's (escape.mjs
 * delimiterCan; a run of one by CommonMark's rule, as the tokenizers read it).
 */
export function cjkDelimiterCan(marker, before, after) {
  const code = (ch) => (ch ? ch.codePointAt(0) : null);
  const previous = code(before);
  const next = code(after);
  const beforePrimary = cjkClass(previous);
  const afterClass = cjkClass(next);
  const beforeNonCjkPunctuation = isNonCjkPunctuation(beforePrimary);
  const afterNonCjkPunctuation = isNonCjkPunctuation(afterClass);
  if (marker === "~") {
    const beforeSpace = beforeNonCjkPunctuation || isWhitespace(beforePrimary);
    const afterSpace = afterNonCjkPunctuation || isWhitespace(afterClass);
    return {
      open: !afterSpace || (afterClass === PUNCTUATION && (beforeSpace || isCjkOrIvs(beforePrimary))),
      close: !beforeSpace || (beforePrimary === PUNCTUATION && (afterSpace || isCjk(afterClass))),
    };
  }
  const beforeSpaceOrNonCjkPunctuation = beforeNonCjkPunctuation || isWhitespace(beforePrimary) || previous === ASTERISK || previous === UNDERSCORE;
  const afterSpaceOrNonCjkPunctuation = afterNonCjkPunctuation || isWhitespace(afterClass) || next === ASTERISK || next === UNDERSCORE;
  const open = !afterSpaceOrNonCjkPunctuation || (afterNonCjkPunctuation && (beforeSpaceOrNonCjkPunctuation || isCjkOrIvs(beforePrimary))) || next === TILDE;
  const close = !beforeSpaceOrNonCjkPunctuation || (beforeNonCjkPunctuation && (afterSpaceOrNonCjkPunctuation || isCjk(afterClass))) || previous === TILDE;
  if (marker === "*") return { open, close };
  return { open: open && (isSpaceOrPunctuation(beforePrimary) || !close), close: close && (isSpaceOrPunctuation(afterClass) || !open) };
}

/**
 * The micromark extension that reads * _ (and, given GFM's extension `gfmExtension`, ~) by the amended rule: put after GFM's
 * in the parse's extensions, its constructs tried first (micromark's own then never run: a run of them always succeeds).
 * `single`: a lone ~ read (GitHub's); false in an Obsidian vault, whose strikethrough is ~~ alone (parse.mjs; then GFM's own
 * extension made so too, `singleTilde: false`, which a lone ~ falls through to).
 */
export function cjkEmphasis(gfmExtension = null, { single = true } = {}) {
  const text = { [ASTERISK]: cjkAttention, [UNDERSCORE]: cjkAttention };
  const own = gfmExtension?.text?.[TILDE];
  const strike = (Array.isArray(own) ? own : own ? [own] : []).find((construct) => construct.name === "strikethrough");
  if (strike?.resolveAll) {
    text[TILDE] = { name: "strikethrough", tokenize: strikethroughTokenizer(single), resolveAll: strike.resolveAll };
  }
  return { text };
}

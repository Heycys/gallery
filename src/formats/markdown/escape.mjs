// How new words are written into Markdown so that they read back as typed: escapes only where a character would read as syntax there (tier 1), or every ASCII punctuation character
// (tier 2, which CommonMark always reads as itself); a format's marks (** * ~~) only where CommonMark's rules let them
// open and close, else its HTML tags (<strong> <em> <del>: the rule for Chinese punctuation beside a format); inline
// code fenced past the backticks in it; a link's destination in <…> when it needs to be.

import { cjkDelimiterCan } from "./cjk-emphasis.mjs";
import { formulaRun } from "../../shared/inline-formula.mjs";
import { tagsOf } from "../../shared/obsidian-tags.mjs";
import { strictSidesIn } from "../../shared/highlight-sides.mjs";

const BACKSLASH = 92;

export const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;
const ALL_ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/g;
const UNICODE_PUNCTUATION = /[\p{P}\p{S}]/u;
const UNICODE_WHITESPACE = /[\s]/u;

// CommonMark's classes of the character beside a run of delimiters (micromark classifyCharacter): 1 whitespace (a
// line's edge too), 2 punctuation, 0 anything else.
export function characterClass(ch) {
  if (ch === undefined || ch === null || ch === "" || UNICODE_WHITESPACE.test(ch)) return 1;
  return UNICODE_PUNCTUATION.test(ch) ? 2 : 0;
}

/**
 * Whether a run of `marker` (* _ ~) between the characters `before` and `after` can open, and can close, a format
 * (CommonMark's flanking rules, micromark's: `_` within a word neither). `cjk`: by the CJK-friendly amendment the
 * parse reads a run of two or more with (cjk-emphasis.mjs: `**粗体。**接着` closes; the caller's to ask only of such a run),
 * else by CommonMark's alone, which GitHub reads with (and the parse a run of one).
 */
export function delimiterCan(marker, before, after, { cjk = false } = {}) {
  if (cjk) return cjkDelimiterCan(marker, before, after);
  const b = characterClass(before);
  const a = characterClass(after);
  const open = !a || (a === 2 && Boolean(b));
  const close = !b || (b === 2 && Boolean(a));
  if (marker === "_") return { open: open && (Boolean(b) || !close), close: close && (Boolean(a) || !open) };
  return { open, close };
}

const lastChar = (text) => (text ? [...text].at(-1) : "");
const firstChar = (text) => (text ? [...text][0] : "");

// Obsidian's own pairs: ==a highlight== (which a vault's page reads too: obsidian-marks.mjs) and %%a comment%%. In a folder of Obsidian's dialect
// (`obsidian`) a = or % of the new words beside another of its kind (of the words, or of the file's right beside them) is
// escaped at every tier, so that no run of two of them the reader typed stands in the file for Obsidian to read as one.
const OBSIDIAN_PAIRS = "=%";
const paired = (ch, previous, next) => OBSIDIAN_PAIRS.includes(ch) && (previous === ch || next === ch);
/**
 * Outside a vault: where in `text` the first = stands of each == that could open or close a highlight there (src/shared/highlight-sides.mjs
 * strictSides) or part two (`==甲====乙==`), a Set; `a == b` and `x==1` have none. `before` and `after`: what stands around it.
 */
export function highlightMarks(text, before = "", after = "") {
  const whole = before + text + after;
  const found = new Set();
  for (const run of whole.matchAll(/={2,}/g)) {
    const start = run.index;
    const end = start + run[0].length;
    const sides = run[0].length === 2 ? strictSidesIn(whole, start, end) : { open: run[0].length === 4 };
    if (!sides.open && !sides.close) continue;
    const first = Math.max(start, before.length);
    if (first < Math.min(end, before.length + text.length)) found.add(first - before.length);
  }
  return found;
}

// A `#` at a line's start opens a heading only as CommonMark's ATX one does: one to six of them, then a space, a tab or the line's
// end. Tier 1 escapes no other (`#tag` there is words to CommonMark, a tag to Obsidian: the reader's, written as typed).
const ATX = /^#{1,6}(?:[ \t\r\n]|$)/;
const edgeOfWord = (previous, next) => !/[\p{L}\p{N}]/u.test(previous ?? "") || !/[\p{L}\p{N}]/u.test(next ?? "");
// In Obsidian's dialect, the indices of `text` (the new words, `before` and `following` the file's around them) in a #tag as the
// file will read it (shared/obsidian-tags.mjs tagsOf: its `#` after white space or at the words' start, and its name), which
// tier 2 writes as tier 1 would (but a `_` at a word's edge, as typed): a typed tag stays one, decision 5 of the alignment's plan.
function tagIndices(text, before, following) {
  const kept = new Set();
  if (!text.includes("#")) return kept;
  const lead = lastChar(before);
  const tail = /^\S*/.exec(following)[0]; // the tag a `#` of theirs ends in their words, to its first white space
  for (const { from, to } of tagsOf(lead + text + tail)) for (let at = Math.max(from, lead.length); at < Math.min(to, lead.length + text.length); at++) kept.add(at - lead.length);
  return kept;
}

/**
 * Words written at a place of the Markdown: `tier` 0 as they are, 1 with what may read as syntax escaped, 2 with every
 * ASCII punctuation character escaped, 3 the same but an opening ( and [, which a backslash would make a formula's marks of (`\(n\)`):
 * those a character reference (`&#40;`). `before` and `after`: the characters around them; `lineStart`: they start a
 * line (past its container prefix), where # > - + =, a number with . or ) and three colons open blocks; `cell`: in a table's cell,
 * where | ends the cell. `following`: what the block goes on with after them (`after` and on), for tier 0's `$` and a `#`'s.
 * `obsidian`: the folder's dialect is Obsidian's, == and %% typed escaped (OBSIDIAN_PAIRS; elsewhere, from tier 1, a == that could be a
 * highlight's: highlightMarks), a #tag typed written as one at
 * tier 2 too (tagIndices) but where `tagsAsWords` (the last way of writing it put.mjs tries: a big title's words, which hold
 * none, `# 标题 \#t`). `references`: the words are a fold's title's (HTML's words, where a backslash is one: wraps.mjs), so each
 * escape is a character reference (`&#42;`), and an & and a < one at every tier; a backslash and an underscore are words there.
 * `dollar`: a `$` that starts the line stands right before them.
 */
export function escapeWords(text, { tier = 0, before = "", after = "", following = after, lineStart = false, cell = false, obsidian = false, tagsAsWords = false, references = false, dollar = false } = {}) {
  const NAMED = { "&": "&amp;", "<": "&lt;" };
  const escape = references ? (ch) => NAMED[ch] ?? `&#${ch.charCodeAt(0)};` : tier >= 3 ? (ch) => (ch === "(" || ch === "[" ? `&#${ch.charCodeAt(0)};` : `\\${ch}`) : (ch) => `\\${ch}`;
  const plain = references ? (ch) => NAMED[ch] ?? ch : (ch) => ch;
  if (tier === 0) {
    // As they are, but a `$` before a digit (a price's) that Pandoc's rule alone pairs with a later `$` into a formula:
    // Gallery may read it as words (a price's reading, src/shared/inline-formula.mjs), where other Markdown readers would
    // not (the review of md-syntax, 2026-12-13: `价格$5，公式$x$` typed so): `\$`. From the last to the first, each read
    // with the ones after it as written (`$0.28 到 \$0.20 ……：$E=mc^2$` pairs the first then). In a cell, `|` as `\|`.
    const escaped = new Set();
    // And two `$` at a line's head, which open a formula block: words while none closes it, but the next `$$` of the note would, now to other readers
    // and later to this one, with all that stands between. Each `$` typed there, then.
    if (dollar ? text[0] === "$" : lineStart && /^[ \t]*\$/.test(text) && /^[ \t]*\$\$/.test(text + following)) for (let index = 0; index < text.length; index++) if (text[index] === "$") escaped.add(index);
    const unit = (at) => (at < text.length ? text[at] : following[at - text.length]);
    // Whether the `$` at `index` opens a formula by Pandoc's rule, the `$` after it escaped as decided.
    const pairs = (index) => {
      const feed = formulaRun(1, { until: 1 });
      for (let at = index + 1; ; at++) {
        const ch = unit(at);
        const result = (escaped.has(at) && feed(BACKSLASH)) || feed(ch === undefined ? null : ch === "\n" ? -4 : ch === "\r" ? -5 : ch === "\t" ? -2 : ch.charCodeAt(0));
        if (result) return result.closeAt >= 0;
      }
    };
    for (let index = text.length - 1; index >= 0; index--) {
      if (text[index] === "$" && !escaped.has(index) && /[0-9]/.test(unit(index + 1) ?? "") && (index > 0 ? text[index - 1] : before.at(-1)) !== "$" && pairs(index)) escaped.add(index);
    }
    let result = "";
    for (let index = 0; index < text.length; index++) {
      const ch = text[index];
      const pair = obsidian && paired(ch, index > 0 ? text[index - 1] : before.at(-1), index + 1 < text.length ? text[index + 1] : after[0]);
      result += escaped.has(index) || (ch === "|" && cell) || pair ? escape(ch) : plain(ch);
    }
    return result;
  }
  if (tier >= 2) {
    const tags = obsidian && !tagsAsWords ? tagIndices(text, before, following) : new Set();
    if (tags.size === 0) return text.replace(ALL_ASCII_PUNCTUATION, escape);
    let result = "";
    for (let index = 0; index < text.length; index++) {
      const ch = text[index];
      const kept = tags.has(index) && !(ch === "_" && edgeOfWord(index > 0 ? text[index - 1] : lastChar(before), index + 1 < text.length ? text[index + 1] : firstChar(following)));
      result += !kept && ASCII_PUNCTUATION.test(ch) ? escape(ch) : plain(ch);
    }
    return result;
  }
  let result = "";
  const chars = [...text];
  const pairs = !obsidian && text.includes("=") ? highlightMarks(text, before, after) : null;
  let at = 0; // where `ch` stands in `text`
  for (let index = 0; index < chars.length; at += chars[index++].length) {
    const ch = chars[index];
    const previous = index > 0 ? chars[index - 1] : lastChar(before);
    const next = index + 1 < chars.length ? chars[index + 1] : firstChar(after);
    const boundary = edgeOfWord(previous, next);
    const risky = "`*[]<&~$".includes(ch) || (!references && (ch === "\\" || (ch === "_" && boundary))) || (ch === "|" && cell) || (ch === "!" && next === "[") || (obsidian ? paired(ch, previous, next) : Boolean(pairs?.has(at)));
    const opening = lineStart && result === "" && (ch === "#" ? ATX.test(chars.slice(index).join("") + following) : ch === ":" ? (chars.slice(index, index + 3).join("") + following).startsWith(":::") : /^[>+=-]$/.test(ch));
    const numbered = lineStart && /^\d+$/.test(chars.slice(0, index).join("")) && /[.)]/.test(ch);
    result += risky || opening || numbered ? escape(ch) : plain(ch);
  }
  return result;
}

// What may stand before a line's words: its containers' marks (a quote's, an item's, a footnote's label). No to-do's box: to other readers the words begin with it.
const LEAD = /^(?:[ \t>]|(?:[-+*]|\d{1,9}[.)])[ \t]|\[\^[^\]\r\n]+\]:)*$/;

/**
 * Whether the words of `line` (a line of a file, its containers' marks and all) begin with a `$$` that other readers of Markdown take for a formula's
 * opening, all of the note to its next `$$`, or to its end, the formula (here one that closes nowhere is words: math-block.mjs formulaAt). In
 * bits: 1 as remark-math reads it (no other `$` on the line), 2 as Obsidian does (no other `$$`); 0 where it opens none.
 */
export function opensFormula(line) {
  const at = line.indexOf("$$");
  if (at < 0 || !LEAD.test(line.slice(0, at))) return 0;
  const rest = line.slice(at).replace(/^\$+/, "");
  return (rest.includes("$") ? 0 : 1) | (rest.replace(/\\./g, "").includes("$$") ? 0 : 2);
}
/** The same of the `$$` at `at` of `md` (0 where its line's words do not begin there). */
export function openedAt(md, at) {
  let [from, to] = [at, at];
  while (from > 0 && md[from - 1] !== "\n" && md[from - 1] !== "\r") from--;
  while (to < md.length && md[to] !== "\n" && md[to] !== "\r") to++;
  const line = md.slice(from, to);
  return line.indexOf("$$") === at - from ? opensFormula(line) : 0;
}

/** Inline code holding `text`: fenced by one backtick more than the longest run in it, spaced when it must be. */
export function codeSpan(text, { cell = false } = {}) {
  let longest = 0;
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") || (/^ .* $/.test(text) && text.trim() !== "") ? " " : "";
  const inner = cell ? text.replaceAll("|", "\\|") : text;
  return `${fence}${pad}${inner}${pad}${fence}`;
}

// An & that a destination would read as the start of a character reference (&amp; &#65; &#x41;): a reader decodes those
// in a link's destination, in <…> too, so the address read back would not be the one written; escaped `\&`, it is itself.
const REFERENCE_START = /&(?=#[0-9]{1,7};|#[xX][0-9a-fA-F]{1,6};|[A-Za-z][A-Za-z0-9]{0,31};)/g;

/**
 * A link's destination as written between ( and ) (or after a definition's `]:`), read back as `url` itself: in <…> when
 * it holds spaces, angle brackets or a control character, its parentheses escaped when they do not pair, a backslash
 * before punctuation doubled, an & that would start a character reference escaped.
 */
export function destination(url) {
  const text = String(url ?? "");
  if (text === "") return "<>";
  if (/[\s<>]/.test(text) || /[\x00-\x1f]/.test(text)) return `<${text.replace(/[<>\\]/g, (ch) => `\\${ch}`).replace(REFERENCE_START, () => "\\&")}>`;
  let depth = 0;
  let balanced = true;
  for (const ch of text) {
    if (ch === "(") depth++;
    else if (ch === ")" && --depth < 0) balanced = false;
  }
  // A backslash before punctuation, or at the end (else it escapes the ")" after it), doubled.
  const escaped = text.replace(/\\(?=[!-/:-@[-`{-~]|$)/g, "\\\\").replace(REFERENCE_START, () => "\\&");
  return balanced && depth === 0 ? escaped : escaped.replace(/[()]/g, (ch) => `\\${ch}`);
}

/** How wide a run of text shows in a monospaced font: East Asian wide and full-width characters two columns. */
export function displayWidth(text) {
  let width = 0;
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    width += (code >= 0x1100 && (code <= 0x115f || code === 0x2329 || code === 0x232a || (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f)
      || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f)
      || (code >= 0xff00 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x1f300 && code <= 0x1f64f)
      || (code >= 0x1f900 && code <= 0x1f9ff) || (code >= 0x20000 && code <= 0x3fffd))) ? 2 : 1;
  }
  return width;
}

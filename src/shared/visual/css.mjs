import { AT_RULES, CONDITION_CHARACTERS, POSITIONS, SELECTOR_CHARACTERS, VALUE_CHARACTERS, Z_MOST, functionOk, propertyOk, rootPropertyOk } from "./allow.mjs";

// A visual block's CSS (docs/render.md "A visual block's sanitizer"): its <style> rules and its elements' style attributes,
// read here into rules and declarations and written anew from what ./allow.mjs lets through, never copied as they were
// written. Every value is held to a closed set of characters and of functions (no quote, backslash, comment, <, @, ;,
// brace, and no url(), image-set(), attr() or expression(): nothing in it loads, nothing escapes); every selector to a
// closed set of characters, split at its commas and each part put under the block's own scope ([data-doc-visual="n"]), so
// that a block's rules reach its own drawing alone however its class names meet another's; a rule written for the page
// itself (:root, html, body, :host written alone) is the block's frame, and sets of it what keeps inside the frame; ids
// (#name) get the block's prefix as its elements' ids do (./safe.mjs); @media, @supports and @container are kept, their
// rules held to the same, and @media (prefers-color-scheme: …) is read as Gallery's own theme (the root's
// data-doc-effective-theme, the kit's ui.js), not the system's. What is not kept is said (`dropped`, a reader's short
// phrases in Chinese: safe.mjs droppedInEnglish says them in English). Pure: no DOM, no Node.

const QUOTES = new Set(['"', "'"]);
const CLOSER = { "{": "}", "(": ")", "[": "]" };
/** The deepest @media / @supports / @container nested in one another a block's style keeps. */
const AT_DEEPEST = 8;
/** How much of a selector a phrase shows. */
const SHOWN = 40;
/**
 * The most selectors a block's style keeps (each of a rule's list, the block's frame too), and the most :has() arguments
 * among them (each :has( and each comma in it): past them a rule's selector is not kept. Chrome 159 took 1 s to style a
 * block's 4,800 elements by 30,000 selectors of 64 KB, 3.9 s by 6,000 :has(* *), 6 s by one :has() of 6,000 arguments
 * (the review of 2026-12-21); 1,000 selectors, 64 :has() arguments: about a tenth of a second.
 */
export const SELECTORS_MOST = 1000;
export const HAS_MOST = 64;

/**
 * `text` as CSS reads it before it reads a token (CSS Syntax's preprocessing): a CR, a CR LF and a form feed a newline, a
 * NUL U+FFFD. So that a string ends where the browser ends it: a form feed in a selector's string ended it there for Chrome
 * and not for the reading below, and the comma after it was a comma of the list (the review of 2026-12-21).
 */
const preprocessed = (text) => String(text ?? "").replace(/\r\n?|\f/g, "\n").replace(/\0/g, "\uFFFD");

/** Where the string starting at `at` (a quote) ends: past its closing quote, or at a newline or the end (a bad string). */
function stringEnd(text, at) {
  const quote = text[at];
  let index = at + 1;
  while (index < text.length) {
    const character = text[index];
    if (character === "\\") index += 2;
    else if (character === quote) return index + 1;
    else if (character === "\n") return index;
    else index += 1;
  }
  return text.length;
}

/**
 * `text` with its comments taken out (never one inside a string): what is checked is exactly what is written after. A "/"
 * before a comment and a "*" after it are kept apart by a space: joined, they would be a comment to the browser that the
 * reading here never saw (1//**\/*x read as "1/*x" let a value open a comment that hid the next rule's head, its
 * declarations then the frame's own: the review of 2026-12-21).
 */
export function uncommented(text) {
  let kept = "";
  let from = 0;
  let index = 0;
  while (index < text.length) {
    const character = text[index];
    if (QUOTES.has(character)) index = stringEnd(text, index);
    else if (character === "\\") index += 2;
    else if (character === "/" && text[index + 1] === "*") {
      kept += text.slice(from, index);
      const end = text.indexOf("*/", index + 2);
      index = end < 0 ? text.length : end + 2;
      from = index;
      if (kept.endsWith("/") && text[index] === "*") kept += " ";
    } else index += 1;
  }
  return kept + text.slice(from);
}

/** Where the block opened at `at` ({, ( or [) closes: its closer's index, or the end. A closer of another kind inside is a token of it. */
function blockEnd(text, at) {
  const stack = [CLOSER[text[at]]];
  let index = at + 1;
  while (index < text.length) {
    const character = text[index];
    if (QUOTES.has(character)) {
      index = stringEnd(text, index);
      continue;
    }
    if (character === "\\") {
      index += 2;
      continue;
    }
    if (CLOSER[character]) stack.push(CLOSER[character]);
    else if (character === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return index;
    }
    index += 1;
  }
  return text.length;
}

/** The first of `stops` from `at` outside strings, escapes and blocks ((…), […]; a { is one of the stops), or the end. */
function scanTo(text, at, stops) {
  let index = at;
  while (index < text.length) {
    const character = text[index];
    if (stops.includes(character)) return index;
    if (QUOTES.has(character)) index = stringEnd(text, index);
    else if (character === "\\") index += 2;
    else if (character === "(" || character === "[") index = blockEnd(text, index) + 1;
    else index += 1;
  }
  return text.length;
}

const AT_NAME = /@([\w-]*)/y;
const SPACE = /[\s]+|<!--|-->/y;

/** The statements of a list of rules: { at, prelude, block } (block null for one ended by ;) or { prelude, block }. */
function readRules(text) {
  const items = [];
  let index = 0;
  while (index < text.length) {
    SPACE.lastIndex = index;
    if (SPACE.test(text)) {
      index = SPACE.lastIndex;
      continue;
    }
    if (text[index] === "@") {
      AT_NAME.lastIndex = index;
      const name = AT_NAME.exec(text)[1];
      const start = index + 1 + name.length;
      const stop = scanTo(text, start, ";{");
      const prelude = text.slice(start, stop);
      if (stop >= text.length || text[stop] === ";") {
        items.push({ at: name, prelude, block: null });
        index = stop + 1;
        continue;
      }
      const close = blockEnd(text, stop);
      items.push({ at: name, prelude, block: text.slice(stop + 1, close) });
      index = close + 1;
      continue;
    }
    const stop = scanTo(text, index, "{");
    if (stop >= text.length) break; // a prelude no block follows: no rule
    const close = blockEnd(text, stop);
    items.push({ prelude: text.slice(index, stop), block: text.slice(stop + 1, close) });
    index = close + 1;
  }
  return items;
}

/** The declarations of a block: { name, value }, or { nested: true } for a rule nested in it (CSS nesting: not kept). */
function readDeclarations(text) {
  const items = [];
  let index = 0;
  while (index < text.length) {
    const character = text[index];
    if (character === ";" || /\s/.test(character)) {
      index += 1;
      continue;
    }
    const stop = scanTo(text, index, ";{");
    if (text[stop] === "{") {
      items.push({ nested: true });
      index = blockEnd(text, stop) + 1;
      continue;
    }
    const segment = text.slice(index, stop);
    index = stop + 1;
    const colon = segment.indexOf(":");
    if (colon > 0) items.push({ name: segment.slice(0, colon).trim(), value: segment.slice(colon + 1) });
  }
  return items;
}

/** Whether ( and ) pair in `text` (no string in it: the callers' character sets hold none). */
function parenthesesPair(text) {
  let depth = 0;
  for (const character of text) {
    if (character === "(") depth += 1;
    else if (character === ")" && --depth < 0) return false;
  }
  return depth === 0;
}

const shortened = (text) => (text.length > SHOWN ? `${text.slice(0, SHOWN - 1)}…` : text);
// Runs of an identifier's characters, each with the ( after it if one follows: one pass over the text (never a pattern that
// looks back through a long identifier from each of its characters). A run that ends in ( is a function's name.
const FUNCTION = /[\w-]+\(?/g;
/** The functions `value` calls, by name as written. */
export const calledIn = (value) => [...String(value).matchAll(FUNCTION)].filter((match) => match[0].endsWith("(")).map((match) => match[0].slice(0, -1));
const PROPERTY = /^(?:--[\w-]+|-?[A-Za-z][\w-]*)$/;
const IMPORTANT = /\s*!\s*important\s*$/i;

/**
 * One declaration as it is written anew: { text } ("name: value", " !important" kept), { phrase } (what a reader is told is
 * not shown), or null (no declaration: an empty value). `root`: a rule on the block itself (rootPropertyOk).
 */
export function cleanDeclaration(name, value, { root = false } = {}) {
  if (!PROPERTY.test(name)) return { phrase: `CSS 的 ${shortened(name)}` };
  const property = name.startsWith("--") ? name : name.toLowerCase();
  if (!propertyOk(property)) return { phrase: `CSS 的 ${property}` };
  if (root && !rootPropertyOk(property)) return { phrase: `CSS 的 ${property}（整块）` };
  let written = String(value).replace(/\s+/g, " ").trim();
  const important = IMPORTANT.test(written);
  if (important) written = written.replace(IMPORTANT, "");
  if (!written) return null;
  if (property === "content") {
    if (/^(?:""|'')$/.test(written)) return { text: `content: ""${important ? " !important" : ""}` };
    if (!/^(?:none|normal)$/i.test(written)) return { phrase: "CSS 的 content" };
  }
  // An escape first (what a function's name is cannot be read past one), then the functions (url() said as itself), then the rest.
  if (written.includes("\\")) return { phrase: `CSS 的 ${property}` };
  for (const called of calledIn(written)) if (!functionOk(called)) return { phrase: `CSS 的 ${called.toLowerCase()}()` };
  if (!VALUE_CHARACTERS.test(written) || !parenthesesPair(written)) return { phrase: `CSS 的 ${property}` };
  if (property === "position" && !POSITIONS.has(written.toLowerCase())) return { phrase: `CSS 的 position: ${shortened(written)}` };
  if (property === "z-index" && !(written.toLowerCase() === "auto" || (/^\d{1,2}$/.test(written) && Number(written) <= Z_MOST))) return { phrase: `CSS 的 z-index: ${shortened(written)}` };
  return { text: `${property}: ${written}${important ? " !important" : ""}` };
}

/** The declarations of `text` (a block's, or a style attribute's) kept, each "name: value", and what was not said into `dropped`. */
function cleanDeclarations(text, dropped, options) {
  const kept = [];
  for (const item of readDeclarations(text)) {
    if (item.nested) {
      dropped.add("CSS 的嵌套规则");
      continue;
    }
    const cleaned = cleanDeclaration(item.name, item.value, options);
    if (cleaned?.text) kept.push(cleaned.text);
    else if (cleaned?.phrase) dropped.add(cleaned.phrase);
  }
  return kept;
}

/** An element's style attribute written anew: { style } ("" for none kept) and what it held that is not shown (`dropped`). */
export function cleanStyleAttribute(text) {
  const dropped = new Set();
  const kept = cleanDeclarations(String(text ?? ""), dropped, {});
  return { style: kept.join("; "), dropped: [...dropped] };
}

// ---------- selectors ----------

/**
 * `selector` split at its commas outside strings, (…) and […], or null when it cannot be read as a list of selectors: a
 * string not closed on its line, a bracket that does not pair.
 */
function selectorParts(selector) {
  const parts = [];
  const stack = [];
  let from = 0;
  let index = 0;
  while (index < selector.length) {
    const character = selector[index];
    if (QUOTES.has(character)) {
      const end = stringEnd(selector, index);
      if (selector[end - 1] !== character || end - 1 === index) return null;
      index = end;
      continue;
    }
    if (character === "(" || character === "[") stack.push(CLOSER[character]);
    else if (character === ")" || character === "]") {
      if (stack.pop() !== character) return null;
    } else if (character === "," && stack.length === 0) {
      parts.push(selector.slice(from, index));
      from = index + 1;
    }
    index += 1;
  }
  if (stack.length > 0) return null;
  parts.push(selector.slice(from));
  return parts;
}

// The page's own root written alone at a selector's start (not :root:hover, html.dark, body[x]): the block itself.
const ROOT_WORD = /(?::root|html|body|:host)(?![\p{L}\p{N}_\-(.#[:])/uy;

/** How many :has() arguments `part` holds: each :has( and each comma inside it (outside strings), nested ones too. */
function hasArguments(part) {
  let count = 0;
  let depth = 0;
  const opened = []; // the depths a :has( opened at
  for (let index = 0; index < part.length; index += 1) {
    const character = part[index];
    if (QUOTES.has(character)) index = stringEnd(part, index) - 1;
    else if (character === "(") {
      depth += 1;
      if (/:has$/i.test(part.slice(Math.max(0, index - 4), index))) {
        opened.push(depth);
        count += 1;
      }
    } else if (character === ")") {
      if (opened[opened.length - 1] === depth) opened.pop();
      depth -= 1;
    } else if (character === "," && opened.length > 0) count += 1;
  }
  return count;
}

/** `part`'s ids (#name outside strings) prefixed with `ids`, as the block's elements' are. */
function prefixIds(part, ids) {
  return part.split(/("[^"\n]*"|'[^'\n]*')/).map((piece, index) => (index % 2 ? piece : piece.replace(/#([\p{L}\p{N}_-]+)/gu, `#${ids}$1`))).join("");
}

// url( in a selector: CSS reads it as a url token whose quote, ( or space makes it a bad one that runs to the first ),
// another structure than the strings and brackets read here (p:is(url(a"b)), body *, q:is(url(c")) was "body *" for
// Chrome: the review of 2026-12-21). No selector has a use for one.
const URL_TOKEN = /url\(/i;

/**
 * A selector list put under the block's scope: { inner: [selector], root: [selector of the block itself], bad: [part],
 * over (a part past `budget`: SELECTORS_MOST, HAS_MOST) }. `theme`: "dark" or "light" for a rule of @media
 * (prefers-color-scheme: …), Gallery's theme on the root before the scope. `budget`: { selectors, has } left of the block's
 * style, each part kept taken from it.
 */
export function scopeSelectors(selector, { scope, ids, theme = null, budget = { selectors: SELECTORS_MOST, has: HAS_MOST } }) {
  const inner = [];
  const root = [];
  const bad = [];
  let over = false;
  const text = preprocessed(selector).trim();
  const parts = SELECTOR_CHARACTERS.test(text) && !URL_TOKEN.test(text) ? selectorParts(text) : null;
  if (!parts) return { inner, root, bad: text ? [text] : [], over };
  const before = theme === "dark" ? 'html[data-doc-effective-theme="dark"] ' : theme === "light" ? 'html:not([data-doc-effective-theme="dark"]) ' : "";
  for (const written of parts) {
    const part = written.trim();
    if (!part) continue;
    let index = 0;
    let roots = 0;
    let child = false;
    for (;;) {
      ROOT_WORD.lastIndex = index;
      if (!ROOT_WORD.test(part)) break;
      roots += 1;
      index = ROOT_WORD.lastIndex;
      const rest = /\s*(>?)\s*/y;
      rest.lastIndex = index;
      child = rest.exec(part)[1] === ">";
      index = rest.lastIndex;
    }
    const rest = part.slice(index);
    if (/^[+~]/.test(rest)) {
      bad.push(part);
      continue;
    }
    const has = hasArguments(rest);
    if (budget.selectors < 1 || has > budget.has) {
      over = true;
      continue;
    }
    budget.selectors -= 1;
    budget.has -= has;
    if (roots > 0 && !rest) root.push(`${before}${scope}`);
    else inner.push(`${before}${scope}${roots > 0 && child ? " > " : " "}${prefixIds(rest, ids)}`);
  }
  return { inner, root, bad, over };
}

// ---------- conditions ----------

/** `text` split at its `and`s outside parentheses. */
function splitAnd(text) {
  const parts = [];
  let depth = 0;
  let from = 0;
  const and = /\s+and\s+/iy;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
    else if (depth === 0 && /\s/.test(character)) {
      and.lastIndex = index;
      if (and.test(text)) {
        parts.push(text.slice(from, index));
        from = and.lastIndex;
        index = and.lastIndex - 1;
      }
    }
  }
  parts.push(text.slice(from));
  return parts;
}

/**
 * An @media condition read for Gallery's theme: { theme ("dark", "light" or null), rest (the condition without it, "" for
 * none) }, "never" (a condition no page meets: dark and light at once), or null (one that cannot be read so: a list of
 * conditions, or the theme under not, or nested).
 */
function mediaTheme(condition) {
  if (!/prefers-color-scheme/i.test(condition)) return { theme: null, rest: condition };
  if (condition.includes(",")) return null;
  let theme = null;
  const rest = [];
  for (const piece of splitAnd(condition)) {
    const part = piece.trim();
    const match = /^\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)$/i.exec(part);
    if (match) {
      const said = match[1].toLowerCase();
      if (theme && theme !== said) return "never";
      theme = said;
    } else if (/prefers-color-scheme|^not\b/i.test(part)) return null;
    else rest.push(part);
  }
  const left = rest.join(" and ");
  return { theme, rest: /^(?:only\s+)?(?:screen|all)$/i.test(left) ? "" : left };
}

// ---------- a stylesheet ----------

/**
 * A block's <style> rules (`css`: all of them, in their order) written anew under its scope: { css, dropped }. `scope`: the
 * selector of the block's frame ([data-doc-visual="n"]); `ids`: the prefix of its ids (gv<n>-).
 */
export function cleanStylesheet(css, { scope, ids }) {
  const dropped = new Set();
  const budget = { selectors: SELECTORS_MOST, has: HAS_MOST };
  const lines = list(readRules(uncommented(preprocessed(css))), { scope, ids, theme: null, depth: 0, nest: 0, dropped, budget });
  let written = lines.join("\n");
  // Never the end of the <style> it is written in, nor a comment the reading above did not see, whatever the rules above
  // let through (they let none).
  if (/<\/|\/\*/.test(written)) {
    written = "";
    dropped.add("CSS");
  }
  return { css: written, dropped: [...dropped] };
}

function list(items, context) {
  const { scope, ids, theme, depth, nest, dropped, budget } = context;
  const lines = [];
  const indent = "  ".repeat(depth);
  for (const item of items) {
    if (item.at !== undefined) {
      const name = item.at.toLowerCase();
      if (name === "charset") continue; // a <style>'s is read past by any browser
      const condition = item.prelude.replace(/\s+/g, " ").trim();
      if (!AT_RULES.has(name) || item.block === null || nest >= AT_DEEPEST || !CONDITION_CHARACTERS.test(condition) || condition.includes("</") || !parenthesesPair(condition)) {
        dropped.add(`CSS 的 @${shortened(name)}`);
        continue;
      }
      let rest = condition;
      let inside = theme;
      if (name === "media") {
        const read = mediaTheme(condition);
        if (read === null) {
          dropped.add("CSS 的 @media");
          continue;
        }
        if (read === "never" || (read.theme && theme && read.theme !== theme)) continue; // no page meets it
        rest = read.rest;
        inside = read.theme ?? theme;
      }
      const held = list(readRules(item.block), { ...context, theme: inside, depth: rest ? depth + 1 : depth, nest: nest + 1 });
      if (held.length === 0) continue;
      if (rest) lines.push(`${indent}@${name} ${rest} {`, ...held, `${indent}}`);
      else lines.push(...held);
      continue;
    }
    const { inner, root, bad, over } = scopeSelectors(item.prelude, { scope, ids, theme, budget });
    for (const part of bad) dropped.add(`CSS 的选择器 ${shortened(part)}`);
    if (over) dropped.add("CSS 的选择器（太多）");
    if (inner.length > 0) {
      const kept = cleanDeclarations(item.block, dropped, {});
      if (kept.length > 0) lines.push(`${indent}${inner.join(", ")} { ${kept.join("; ")} }`);
    }
    if (root.length > 0) {
      const kept = cleanDeclarations(item.block, dropped, { root: true });
      if (kept.length > 0) lines.push(`${indent}${root.join(", ")} { ${kept.join("; ")} }`);
    }
  }
  return lines;
}

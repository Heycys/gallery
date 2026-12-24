import { escapeMarkup, escapeText } from "../escape.mjs";
import { t } from "../i18n/index.mjs";
import { droppedTag } from "./allow.mjs";
import { lucideIcon } from "./icons.mjs";

// An AI answer's cards (0.5.2, the user's 2026-12-21: what ChatGPT's copy of an answer holds of its cards must not be lost on a
// paste) as a visual block's HTML (docs/editor.md "Visual cards of an AI answer"). ChatGPT's text/plain writes each card as tags
// of a small vocabulary of its own, written as JSX is: <card> <row> <box> <col> <text> <title> <caption> <badge> <icon> <divider>
// <spacer> and <svg>, attributes such as gap={3}, flex={1}, border={{size:1.5,color:"#C08A3E"}}, a {#each [...] as item}…{/each},
// SVG's attributes camelCased (strokeWidth), Markdown's **bold** between the tags; now and then a <Button>, an <Image>, a field, an
// expression. Nothing of it is ever run: it is read by a lexer of its own and written again as plain HTML and CSS (one <style> of
// the vocabulary's rules, an element's own numbers its inline style), every word and value escaped. That HTML is what a ```gallery
// fence (a Gallery document's code block of language gallery) holds; the page draws it through the visual block's sanitizer
// (src/shared/visual/safe.mjs), which this keeps to: nothing here is anything it takes out but a picture's address it does not show.
//
//   cardRegions(text)  where text/plain holds cards and badges: [{ start, end, kind: "card" | "badge" }], each whole lines
//                      (end at its last line's end, before the line break). A card starts at a line's start with <card (not
//                      indented: an indented one is a code block's or a list's), never in a fenced code block, and ends at the
//                      line its </card> closes it on (open and close tags counted), nothing after that on the line; over 400
//                      lines or 100 KB, or never closed, none. A badge is a line of its own, <badge …>words</badge> and nothing
//                      else (one amid words is none). <title>, <text>, <box>, <row>, <icon> start nothing (HTML and SVG have
//                      such names).
//   convertCard(text)  a card's text, or a badge's alone (its pill), as { html, dropped } or { failed }. What it does not know costs the card nothing but itself
//                      (0.5.4: one <Button> left a whole card as code): a tag outside the vocabulary taken off and what it holds
//                      kept (its label where it holds nothing), an expression it cannot work out ({a ? b : c}, {#if}, {x*2})
//                      shown as it is written, an attribute of such a value, an action (onClickAction, onclick), a script and
//                      what SVG may not hold (foreignObject, image, use, animate, filter…, an address in an attribute) left
//                      out; `dropped` says each, once, in the sanitizer's kind of phrase (safe.mjs `dropped`: "<Select>",
//                      "<Button> 的动作", "onClickAction", "{a ? b : c} 的结果"), for the block's switch and `gallery check`. It fails (a reader's
//                      words: where and what) where a card's tags do not pair or are no tags, on what is not one card, and
//                      past its bounds (CARD_LIMITS): over 400 lines or 100 KB, more than 32 levels, an {#each} of more than 200
//                      items, more than 5000 elements and items or 256 KB once its items are written out.
//   badgeOf(text)      a badge's line as { words, color } (one of Gallery's nine colors: danger red, warning orange, success
//                      green, info blue, discovery purple, else gray), or null.
//
// What a card becomes (4px a step: gap={3} 12px; colors Gallery's variables, so its look follows the page's theme): card a
// column of 16px padding, a 1px line of --doc-border, the card radius; row a row (align, justify as CSS has them); box and col
// a column; gap and padding steps; flex={n} flex: n 1 0; width and height px or %; radius 2xs…full; border bare 1px of the line's
// color, {size,color,style} as said; clip overflow hidden; background and color theme words (success, danger, warning, info,
// discovery, secondary, primary, surface-secondary, surface-tertiary) or #hex; text size xs 12 … xl 20, weight; title 600, sm 16
// … 2xl 28; caption 13px muted; badge a pill of its color's tint; button a button's look that no press answers (a span: its label
// or what it holds, its icons; primary in the accent's tint); image an img (its size, fit, radius, alt; its address the
// sanitizer's to keep); icon an inline svg of Lucide's (./icons.mjs; a name it has not a dot, the name its label); divider 1px
// (upright in a row); spacer flex 1; words between tags a paragraph, bold, italic, code and http(s)/mailto links kept; svg as
// written, its camelCased attributes hyphenated (viewBox and SVG's own camelCase kept), max-width 100%. A name in any case
// (<Text> is <text>).

/** The bounds of what is read as a card, and of a card's drawing once its {#each} items are written out (`written`: characters). */
export const CARD_LIMITS = { lines: 400, bytes: 100 * 1024, depth: 32, items: 200, elements: 5000, written: 256 * 1024 };

// ---------- finding them ----------

const CARD_START = /^<card(?=[\s>/]|$)/;
const ALONE = new Set(["card", "badge"]); // what a card's text may be: a card, or a badge alone (an answer's line of its own)
const BADGE_LINE = /^<badge(?=[\s>])[^\n]*<\/badge\s*>\s*$/;
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;

/** Where text (a paste's text/plain) holds an AI answer's cards and badges: [{ start, end, kind }], in order (cardRegions above). */
export function cardRegions(text) {
  const source = String(text ?? "");
  const lines = source.split("\n");
  const starts = [];
  for (let at = 0, i = 0; i < lines.length; i++) {
    starts.push(at);
    at += lines[i].length + 1;
  }
  const lineEnd = (i) => starts[i] + lines[i].replace(/\r$/, "").length;
  const regions = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const open = FENCE_LINE.exec(line);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length && !line.trim().slice(open[1].length).trim()) fence = null;
      continue;
    }
    if (open) {
      fence = open[1];
      continue;
    }
    if (BADGE_LINE.test(line) && badgeOf(line)) {
      regions.push({ start: starts[i], end: lineEnd(i), kind: "badge" });
      continue;
    }
    if (!CARD_START.test(line)) continue;
    const last = cardEnd(lines, i);
    if (last === null) continue;
    regions.push({ start: starts[i], end: lineEnd(last), kind: "card" });
    i = last;
  }
  return regions;
}

// The line a card started at lines[start] ends on (its tags counted), or null: not closed within the bounds, or words after its close.
function cardEnd(lines, start) {
  let depth = 0;
  let bytes = 0;
  for (let i = start; i < lines.length && i - start < CARD_LIMITS.lines; i++) {
    const line = lines[i];
    bytes += utf8Length(line) + 1;
    if (bytes > CARD_LIMITS.bytes) return null;
    const opens = (line.match(/<card(?=[\s>/])[^<>]*>|<card$/g) ?? []).filter((tag) => !tag.endsWith("/>")).length;
    const closes = (line.match(/<\/card\s*>/g) ?? []).length;
    depth += opens - closes;
    if (depth < 0) return null;
    if (depth === 0) {
      // Nothing after its close on the line (a card of one line closing itself: nothing after its />).
      const tail = line.replace(/\r$/, "");
      const end = closes ? tail.indexOf(">", tail.lastIndexOf("</card")) + 1 : tail.lastIndexOf("/>") + 2;
      return tail.slice(end).trim() ? null : i;
    }
  }
  return null;
}

function utf8Length(text) {
  let length = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    length += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return length;
}

// ---------- reading one ----------

class Unreadable extends Error {}
const fail = (reason) => {
  throw new Unreadable(reason);
};

// The card's vocabulary (a name in any case), and what SVG holds that a visual block draws (SVG's own camelCase; read in any case).
// SVG's <title> and <desc> say nothing on the page (a visual block takes them out): left out with what they hold.
const VOCABULARY = new Map([...["card", "row", "box", "col", "text", "title", "caption", "badge", "button", "image", "icon", "divider", "spacer", "svg"].map((name) => [name, name]), ["img", "image"]]);
const SVG_ELEMENTS = new Map(["svg", "g", "path", "line", "rect", "circle", "ellipse", "polyline", "polygon", "text", "tspan", "defs",
  "linearGradient", "radialGradient", "stop", "clipPath", "mask", "marker", "pattern"].map((name) => [name.toLowerCase(), name]));
const SVG_SILENT = new Set(["title", "desc"]);
const INLINE = new Set(["text", "title", "caption", "badge", "button"]);
// Tags whose content is no words of the card's (taken out with it), those of them whose content is no markup, and the tags HTML
// writes with no close.
const SILENCED = new Set(["script", "style", "iframe", "object", "embed", "template", "noscript", "canvas", "audio", "video"]);
const RAW_TEXT = new Set(["script", "style"]);
const VOID = new Set(["br", "wbr", "hr", "img", "input"]);
// The attributes that say an element's words where it holds none (<Button label="报名"/>, <Checkbox label="…"/>), the first it has.
const WORDS = ["label", "value", "title", "text", "placeholder", "alt"];

const NAME = /[A-Za-z][\w.:-]*/y;
const TAG = /<\/?[A-Za-z]/y;
const ATTRIBUTE = /[A-Za-z_:][A-Za-z0-9_:.-]*/y;
const BARE = /[^\s"'=<>`{}/]+/y;
const SPACE = /\s*/y;
const IDENTIFIER = /[A-Za-z_$][\w$]*/y;
const NUMBER = /-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/y;
const EACH = /\{#each\s/y;
const EACH_END = /\{\/each\s*\}/y;
// The most phrases `dropped` lists (the rest said as one "…"), as the sanitizer's.
const DROPPED_MOST = 100;
// How far an expression is looked through with its strings passed over (past it, or with none ended so, its braces are counted).
const EXPRESSION_LOOK = 1000;

function sticky(pattern, s, at) {
  pattern.lastIndex = at;
  const found = pattern.exec(s);
  return found ? found[0] : null;
}

// A phrase of `dropped` or a notice holds at most this many characters of the card's own.
const shortly = (text) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 40 ? `${line.slice(0, 39)}…` : line;
};
// What an expression shown as it is written does not say: its result.
const resultOf = (written) => t("{0} 的结果", shortly(written));

/**
 * A card's text (its <card> and what it holds, nothing else but white space) as its tree: an element { name, written, attrs,
 * children, svg, silent }, one whose tag is taken off { loose: true, … }, an {#each} { each, children }, a text run { parts:
 * [string | { ref, written } | { raw }] }. An attribute { value }, { ref } (an {#each} item's) or { raw } (an expression as
 * written). `say` takes what is left out.
 */
function readCard(source, say) {
  const s = source;
  let i = 0;
  const breaks = [];
  for (let at = s.indexOf("\n"); at >= 0; at = s.indexOf("\n", at + 1)) breaks.push(at);
  // The line (from 1) of a place in it.
  const lineAt = (at) => {
    let low = 0;
    let high = breaks.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (breaks[middle] < at) low = middle + 1;
      else high = middle;
    }
    return low + 1;
  };
  const unknown = (at) => fail(t("第 {0} 行认不出：{1}", lineAt(at), s.slice(at, at + 20).split("\n")[0]));
  const root = { children: [], svg: false, quiet: false };
  const stack = [root];
  const top = () => stack.at(-1);
  const open = (node) => {
    stack.push(node);
    if (stack.length - 1 > CARD_LIMITS.depth) fail(t("嵌套超过 {0} 层", CARD_LIMITS.depth));
  };
  const leftOut = (phrase, quiet = top().quiet) => { if (!quiet) say(phrase); };
  let text = null; // the text run being read
  const flushText = () => {
    if (text) top().children.push(text);
    text = null;
  };
  const addWords = (words) => {
    text ??= { parts: [] };
    text.parts.push(words);
  };
  const space = () => { i += sticky(SPACE, s, i).length; };
  // Past a comment that starts at i and ends in `mark`; false where none ends so (then none after it does).
  const endless = new Set();
  const comment = (mark) => {
    const end = endless.has(mark) ? -1 : s.indexOf(mark, i + 3);
    if (end < 0) endless.add(mark);
    else i = end + mark.length;
    return end >= 0;
  };

  // Where the "{" at `from` closes: its strings passed over, else (an apostrophe amid words, a long one) its braces counted; -1
  // for one never closed.
  let counted = null;
  const closeOf = (from) => {
    let quote = null;
    let depth = 0;
    for (let at = from; at < s.length && at - from < EXPRESSION_LOOK; at++) {
      const c = s[at];
      if (quote) {
        if (c === "\\") at++;
        else if (c === quote) quote = null;
        else if (c === "\n" && quote !== "`") break; // no string: an apostrophe
      } else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) return at;
    }
    if (!counted) {
      counted = new Map();
      const waiting = [];
      for (let at = 0; at < s.length; at++) {
        if (s[at] === "{") waiting.push(at);
        else if (s[at] === "}" && waiting.length > 0) counted.set(waiting.pop(), at);
      }
    }
    return counted.get(from) ?? -1;
  };

  // A literal of the expression language a card's attributes and {#each} take: a number, a string, true, false, null, an array or
  // an object of them (keys bare or quoted), or a reference to an {#each} item (item, item.key); null for anything else.
  const literal = (from, depth = 0) => {
    if (depth > CARD_LIMITS.depth) return null;
    i = from + sticky(SPACE, s, from).length;
    const c = s[i];
    if (c === "{" || c === "[") {
      const object = c === "{";
      const out = object ? Object.create(null) : [];
      i++;
      for (;;) {
        space();
        if (s[i] === (object ? "}" : "]")) {
          i++;
          return { value: out };
        }
        let key = null;
        if (object) {
          key = sticky(IDENTIFIER, s, i);
          if (key !== null) i += key.length;
          else if (s[i] === '"' || s[i] === "'") key = quoted();
          if (key === null) return null;
          space();
          if (s[i++] !== ":") return null;
        }
        const value = literal(i, depth + 1);
        if (!value || "ref" in value) return null;
        if (object) out[key] = value.value;
        else out.push(value.value);
        space();
        if (s[i] === ",") i++;
        else if (s[i] !== (object ? "}" : "]")) return null;
      }
    }
    if (c === '"' || c === "'") {
      const value = quoted();
      return value === null ? null : { value };
    }
    const number = sticky(NUMBER, s, i);
    if (number !== null && !/[\w$]/.test(s[i + number.length] ?? "")) {
      i += number.length;
      return { value: Number(number) };
    }
    const word = sticky(IDENTIFIER, s, i);
    if (word === null) return null;
    i += word.length;
    if (word === "true" || word === "false") return { value: word === "true" };
    if (word === "null") return { value: null };
    const path = [word];
    while (s[i] === "." && sticky(IDENTIFIER, s, i + 1) !== null) {
      const key = sticky(IDENTIFIER, s, i + 1);
      path.push(key);
      i += key.length + 1;
    }
    return { ref: path };
  };
  // A string in quotes at i (JSON's escapes read), i after it; null when it does not end.
  const quoted = () => {
    const quote = s[i];
    let out = "";
    for (i++; i < s.length && s[i] !== quote; i++) {
      if (s[i] !== "\\") {
        out += s[i];
        continue;
      }
      const next = s[++i];
      if (next === "u" && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 1, i + 5))) {
        out += String.fromCharCode(Number.parseInt(s.slice(i + 1, i + 5), 16));
        i += 4;
      } else out += { n: "\n", t: "\t", r: "" }[next] ?? next ?? "";
    }
    if (s[i] !== quote) return null;
    i++;
    return out;
  };
  // A {…} at `at` that is a literal or a reference: what literal() gives, i after it; null, i anywhere, for another.
  const braced = (at) => {
    const value = literal(at + 1);
    if (!value) return null;
    space();
    return s[i++] === "}" ? value : null;
  };

  // A tag's attributes, from i to its > or />: `attrs`, and the names of its actions (`acts`), which are none of them; `quiet`:
  // what they leave out unsaid (an element's that is left out itself).
  const attributes = (quiet) => {
    const attrs = new Map();
    const acts = [];
    for (;;) {
      space();
      if (s[i] === ">" || (s[i] === "/" && s[i + 1] === ">")) return { attrs, acts };
      if (s[i] === "{") {
        // ({...props}, or a comment)
        const from = i;
        const end = closeOf(from);
        if (end < 0) unknown(from);
        i = end + 1;
        if (!s.startsWith("{/*", from)) leftOut(shortly(s.slice(from, i)), quiet);
        continue;
      }
      const key = sticky(ATTRIBUTE, s, i);
      if (key === null) unknown(i);
      i += key.length;
      const before = i;
      space();
      let value;
      if (s[i] !== "=") {
        i = before;
        value = { value: true };
      } else {
        i++;
        space();
        const from = i;
        if (s[i] === '"' || s[i] === "'") {
          value = { value: quoted() };
          if (value.value === null) fail(t("第 {0} 行的引号没有结束", lineAt(from)));
        } else if (s[i] === "{") {
          value = braced(from);
          if (!value) {
            const end = closeOf(from);
            if (end < 0) unknown(from);
            i = end + 1;
            value = { raw: s.slice(from, i) };
          }
        } else {
          const bare = sticky(BARE, s, i);
          if (bare === null) unknown(i);
          i += bare.length;
          value = { value: /^-?\d+(\.\d+)?$/.test(bare) ? Number(bare) : bare };
        }
      }
      if (/^on./i.test(key)) acts.push(shortly(key));
      else {
        if ("raw" in value) leftOut(resultOf(value.raw), quiet);
        attrs.set(key, value);
      }
    }
  };

  // A tag at i (TAG).
  const tag = () => {
    const at = i;
    const closes = s[i + 1] === "/";
    i += closes ? 2 : 1;
    const written = sticky(NAME, s, i);
    const name = written.toLowerCase();
    i += written.length;
    if (closes) {
      space();
      if (s[i] !== ">") unknown(at);
      i++;
      if (VOID.has(name)) return;
      flushText();
      const node = top();
      if (node === root) fail(t("第 {0} 行多出来的 </{1}>", lineAt(at), shortly(written)));
      if (node.each) fail(t("{#each} 没有闭合"));
      if (node.written.toLowerCase() !== name) fail(t("<{0}> 没有闭合", shortly(node.written)));
      stack.pop();
      return;
    }
    const inSvg = top().svg;
    const known = (inSvg ? SVG_ELEMENTS : VOCABULARY).get(name) ?? null;
    const silent = inSvg ? SVG_SILENT.has(name) : false;
    const taken = !silent && !known && (inSvg ? droppedTag(name, true) : SILENCED.has(name));
    const breaks = !inSvg && (name === "br" || name === "wbr"); // (a line break is white space, as one of the source is)
    if (!known && !silent && !breaks) leftOut(`<${shortly(written)}>`);
    const quiet = top().quiet || silent || taken;
    const { attrs, acts } = attributes(quiet);
    for (const act of known === "button" ? [t("<{0}> 的动作", written)] : acts) leftOut(act, quiet);
    const closed = s[i] === "/" || VOID.has(name);
    i += s[i] === "/" ? 2 : 1;
    if (breaks) {
      if (name === "br") addWords("\n");
      return;
    }
    flushText();
    const element = { name: known ?? "", written, attrs, children: [], svg: inSvg || known === "svg", loose: !known && !silent && !taken, silent: silent || taken, quiet };
    top().children.push(element);
    if (closed) return;
    if (RAW_TEXT.has(name)) {
      const end = new RegExp(`</${name}\\s*>`, "gi");
      end.lastIndex = i;
      const found = end.exec(s);
      if (!found) fail(t("<{0}> 没有闭合", shortly(written)));
      i = found.index + found[0].length;
      return;
    }
    open(element);
  };

  // {#each … as item, index} at i: its node, open; one whose head is no such thing holds its head as written.
  const each = () => {
    const at = i;
    let head = null;
    const source = literal(i + 6);
    if (source) {
      space();
      if (sticky(/as\b/y, s, i) !== null) {
        i += 2;
        space();
        const as = sticky(IDENTIFIER, s, i);
        i += as?.length ?? 0;
        space();
        let index = null;
        if (as !== null && s[i] === ",") {
          i++;
          space();
          index = sticky(IDENTIFIER, s, i) ?? "";
          i += index.length;
          space();
        }
        if (as !== null && index !== "" && s[i] === "}") {
          i++;
          head = { source, as, index };
        }
      }
    }
    if (!head) {
      const end = closeOf(at);
      if (end < 0) return false;
      i = end + 1;
      leftOut(resultOf(s.slice(at, i)));
    }
    flushText();
    const node = { each: { ...head, written: s.slice(at, i) }, children: [], svg: top().svg, quiet: top().quiet };
    top().children.push(node);
    open(node);
    return true;
  };

  // A {…} at i amid words: {#each …}, {/each}, a comment, a reference to an {#each} item, a string or a number its words; another
  // as it is written; a "{" never closed itself.
  const brace = () => {
    const at = i;
    if (s.startsWith("{/*", i) && comment("*/}")) return;
    if (sticky(EACH, s, i) !== null && each()) return;
    i = at;
    const end = sticky(EACH_END, s, i);
    if (end !== null) {
      i += end.length;
      flushText();
      if (!top().each) fail(top() === root ? t("第 {0} 行多出来的 {/each}", lineAt(at)) : t("<{0}> 没有闭合", shortly(top().written)));
      stack.pop();
      return;
    }
    const value = braced(at);
    if (value && "ref" in value) return addWords({ ref: value.ref, written: s.slice(at, i) });
    if (value && (value.value === null || typeof value.value !== "object")) {
      const words = value.value === null || typeof value.value === "boolean" ? "" : String(value.value);
      return addWords(words.trim() ? { raw: words } : words && " ");
    }
    const close = closeOf(at);
    i = close < 0 ? at + 1 : close + 1;
    const written = s.slice(at, i);
    addWords({ raw: written });
    if (close >= 0 && !/^\{\s*[/:]/.test(written)) leftOut(resultOf(written));
  };

  const MARK = /[<{]/g;
  while (i < s.length) {
    MARK.lastIndex = i;
    const next = MARK.exec(s)?.index ?? s.length;
    if (next !== i) {
      addWords(s.slice(i, next));
      i = next;
    } else if (s[i] === "{") brace();
    else if (sticky(TAG, s, i) !== null) tag();
    else if (!(s.startsWith("<!--", i) && comment("-->"))) {
      // (a < amid words, "<1%", "a < b": a word, as HTML reads one)
      addWords("<");
      i++;
    }
  }
  flushText();
  if (stack.length > 1) fail(top().each ? t("{#each} 没有闭合") : t("<{0}> 没有闭合", shortly(top().written)));
  const elements = root.children.filter((child) => !child.parts || child.parts.some((part) => typeof part !== "string" || part.trim()));
  if (elements.length !== 1 || !ALONE.has(elements[0].name)) fail(t("不是一张卡片"));
  return elements[0];
}

// ---------- writing it ----------

// The vocabulary's rules, written once in the card's <style> (those of its classes it uses, in this order).
const RULES = [
  ["card", "display: flex; flex-direction: column; gap: 12px; padding: 16px; border: 1px solid var(--doc-border); border-radius: var(--doc-radius-card, 12px); min-width: 0;"],
  ["row", "display: flex; flex-direction: row; align-items: stretch; gap: 8px; min-width: 0;"],
  ["box", "display: flex; flex-direction: column; min-width: 0;"],
  ["text", "font-size: 15px; line-height: 1.55; overflow-wrap: anywhere;"],
  ["title", "font-size: 18px; font-weight: 600; line-height: 1.35;"],
  ["caption", "font-size: 13px; line-height: 1.5; color: var(--doc-muted);"],
  ["badge", "display: inline-block; width: fit-content; padding: 2px 8px; border-radius: 6px; font-size: 12px; font-weight: 600; line-height: 1.5; white-space: nowrap; color: var(--doc-muted); background: color-mix(in srgb, currentColor 10%, transparent);"],
  ["button", "display: inline-flex; align-items: center; justify-content: center; gap: 6px; box-sizing: border-box; width: fit-content; max-width: 100%; height: fit-content; padding: 5px 12px; border-radius: 8px; font-size: 14px; font-weight: 500; line-height: 1.5; background: color-mix(in srgb, currentColor 8%, transparent);"],
  ["image", "display: block; width: fit-content; max-width: 100%; height: fit-content; border-radius: 8px;"],
  ["icon", "flex: none; vertical-align: middle;"],
  ["divider", "flex: none; height: 1px; background: var(--doc-border);"],
  ["spacer", "flex: 1 1 0;"],
];

const THEME = {
  primary: "var(--doc-text)", default: "var(--doc-text)", secondary: "var(--doc-muted)", tertiary: "var(--doc-muted)", muted: "var(--doc-muted)",
  success: "var(--doc-success)", danger: "var(--doc-danger)", error: "var(--doc-danger)", warning: "var(--doc-warning)", info: "var(--doc-info)",
  discovery: "var(--doc-series-4)", accent: "var(--doc-accent)", surface: "var(--doc-surface)",
  "surface-secondary": "color-mix(in srgb, var(--doc-text) 4%, transparent)", "surface-tertiary": "color-mix(in srgb, var(--doc-text) 8%, transparent)",
  transparent: "transparent", currentcolor: "currentColor", inherit: "inherit",
};
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const colorOf = (value) => (typeof value !== "string" ? null : HEX.test(value.trim()) ? value.trim() : THEME[value.trim().toLowerCase()] ?? null);

const TEXT_SIZES = { xs: 12, sm: 14, md: 15, lg: 18, xl: 20, "2xl": 24 };
const TITLE_SIZES = { xs: 14, sm: 16, md: 18, lg: 20, xl: 24, "2xl": 28 };
const ICON_SIZES = { xs: 14, sm: 16, md: 18, lg: 20, xl: 24, "2xl": 32 };
const RADII = { none: 0, "2xs": 2, xs: 4, sm: 6, md: 10, lg: 14, xl: 18, "2xl": 22, full: 9999 };
const WEIGHTS = { light: 300, regular: 400, normal: 400, medium: 500, semibold: 600, bold: 700 };
const ALIGN = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch", baseline: "baseline" };
const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end", between: "space-between", around: "space-around", evenly: "space-evenly", stretch: "stretch" };
const TEXT_ALIGN = { start: "start", left: "left", center: "center", end: "end", right: "right" };
const BORDER_STYLES = new Set(["solid", "dashed", "dotted", "double"]);
const FITS = new Set(["cover", "contain", "fill", "none", "scale-down"]);

const numeric = (value) => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : null);
const round = (n) => String(Math.round(n * 1000) / 1000);
// A length: a number px, a string of px, % or em as written.
const length = (value) => {
  const n = numeric(value);
  if (n !== null) return n === 0 ? "0" : `${round(n)}px`;
  return typeof value === "string" && /^\d+(\.\d+)?(px|%|em|rem)$/.test(value.trim()) ? value.trim() : null;
};
// Steps of 4px (gap={3} 12px), or a length as written.
const step = (value) => {
  const n = numeric(value);
  if (n !== null) return n === 0 ? "0" : `${round(n * 4)}px`;
  return length(value);
};
const padding = (value) => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const side = (...keys) => step(keys.map((key) => value[key]).find((each) => each !== undefined) ?? 0) ?? "0";
    return `${side("top", "y")} ${side("right", "x")} ${side("bottom", "y")} ${side("left", "x")}`;
  }
  return step(value);
};
const radius = (value) => {
  if (typeof value === "string" && Object.hasOwn(RADII, value.trim())) return RADII[value.trim()] ? `${RADII[value.trim()]}px` : "0";
  return length(value);
};
const border = (value) => {
  if (value === true) return "1px solid var(--doc-border)";
  if (numeric(value) !== null) return `${round(numeric(value))}px solid var(--doc-border)`;
  if (typeof value === "string") return colorOf(value) ? `1px solid ${colorOf(value)}` : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const size = numeric(value.size ?? value.width ?? 1) ?? 1;
  const style = BORDER_STYLES.has(value.style) ? value.style : "solid";
  return `${round(size)}px ${style} ${colorOf(value.color) ?? "var(--doc-border)"}`;
};
const weight = (value) => {
  const n = numeric(value);
  if (n !== null && n >= 100 && n <= 900) return String(Math.round(n / 100) * 100);
  return typeof value === "string" && Object.hasOwn(WEIGHTS, value.trim()) ? String(WEIGHTS[value.trim()]) : null;
};

// The CSS declarations of a vocabulary element's attributes, in one order (what its attributes say alone: its class says the rest).
function styleOf(element, values, { inRow }) {
  const css = [];
  const put = (property, value) => {
    if (value !== null && value !== undefined && value !== "") css.push(`${property}: ${value}`);
  };
  const has = (name) => values.has(name);
  const get = (name) => values.get(name);
  const name = element.name;
  if (["card", "row", "box", "col"].includes(name)) {
    if (has("direction") && ["row", "column"].includes(get("direction"))) put("flex-direction", get("direction"));
    if (has("gap")) put("gap", step(get("gap")));
    if (has("align")) put("align-items", ALIGN[get("align")] ?? null);
    if (has("justify")) put("justify-content", JUSTIFY[get("justify")] ?? null);
    if (has("wrap") && get("wrap") !== false) put("flex-wrap", "wrap");
  }
  if (name === "spacer" && has("size")) put("flex", `0 0 ${step(get("size")) ?? "0"}`);
  if (has("flex")) {
    const n = get("flex") === true ? 1 : numeric(get("flex"));
    if (n !== null && n >= 0) {
      put("flex", `${round(n)} 1 0`);
      put("min-width", "0");
    }
  }
  if (has("padding")) put("padding", padding(get("padding")));
  if (name === "image" && has("size")) {
    put("width", length(get("size")));
    put("height", length(get("size")));
  }
  if (name === "button" && has("block") && get("block") !== false) put("width", "100%");
  for (const [attribute, property] of [["width", "width"], ["height", "height"], ["minWidth", "min-width"], ["maxWidth", "max-width"], ["minHeight", "min-height"], ["maxHeight", "max-height"]]) {
    if (has(attribute)) put(property, length(get(attribute)));
  }
  if (name === "divider" && inRow) {
    put("width", "1px");
    put("height", "auto");
    put("align-self", "stretch");
  }
  if (has("background")) put("background", colorOf(get("background")));
  if (has("border")) put("border", border(get("border")));
  if (has("radius")) put("border-radius", radius(get("radius")));
  if (name === "button" && has("pill") && get("pill") !== false) put("border-radius", "9999px");
  if (name === "image") {
    if (FITS.has(get("fit"))) put("object-fit", get("fit"));
    const ratio = numeric(get("aspectRatio")) ?? (typeof get("aspectRatio") === "string" && /^\d+(\.\d+)?\s*[/:]\s*\d+(\.\d+)?$/.test(get("aspectRatio").trim()) ? get("aspectRatio").trim().replace(/\s*[/:]\s*/, " / ") : null);
    if (ratio !== null) put("aspect-ratio", String(ratio));
  }
  if (has("clip") && get("clip") !== false) put("overflow", "hidden");
  if (name === "text" && has("size")) put("font-size", TEXT_SIZES[get("size")] ? `${TEXT_SIZES[get("size")]}px` : length(get("size")));
  if (name === "title" && has("size")) put("font-size", TITLE_SIZES[get("size")] ? `${TITLE_SIZES[get("size")]}px` : length(get("size")));
  if (INLINE.has(name) && has("weight")) put("font-weight", weight(get("weight")));
  if (INLINE.has(name) && has("align")) put("text-align", TEXT_ALIGN[get("align")] ?? null);
  if (INLINE.has(name) && has("italic") && get("italic") !== false) put("font-style", "italic");
  if (name === "button") put("color", colorOf(get("color")) ?? (get("style") === "primary" ? "var(--doc-accent)" : null));
  else if (has("color") && name !== "badge") put("color", colorOf(get("color")));
  if (name === "badge") {
    const color = colorOf(get("color"));
    const variant = get("variant");
    if (variant === "solid") {
      put("color", "#fff");
      put("background", color ?? "var(--doc-muted)");
    } else {
      put("color", color);
      if (variant === "outline") {
        put("background", "transparent");
        put("box-shadow", "inset 0 0 0 1px currentColor");
      }
    }
  }
  return css.join("; ");
}

// Words: Markdown's lines of a paragraph joined (no space between two East Asian characters), paragraphs at an empty line.
const WIDE = /[\u{1100}-\u{115F}\u{2E80}-\u{303E}\u{3041}-\u{33FF}\u{3400}-\u{4DBF}\u{4E00}-\u{9FFF}\u{AC00}-\u{D7A3}\u{F900}-\u{FAFF}\u{FE30}-\u{FE4F}\u{FF00}-\u{FF60}\u{FFE0}-\u{FFE6}]/u;
function paragraphs(words) {
  const out = [];
  for (const block of words.split(/\n[ \t]*\n/)) {
    let joined = "";
    for (const line of block.split("\n").map((each) => each.trim()).filter(Boolean)) {
      // (the characters either side of the break, Markdown's marks around them aside: **一**\n二 joined as 一二 is)
      const before = joined.replace(/[*_~`]+$/, "").at(-1) ?? "";
      const after = line.replace(/^[*_~`]+/, "")[0] ?? "";
      if (joined && !(WIDE.test(before) && WIDE.test(after))) joined += " ";
      joined += line;
    }
    if (joined) out.push(joined);
  }
  return out;
}

// Inline Markdown as HTML (escaped): `code`, **bold** and __bold__, *italic* and _italic_, [words](http…, https…, mailto:…) a
// link (another address its words alone), backslash escapes the characters themselves.
const SAFE_HREF = /^(?:https?:\/\/|mailto:)[^\s"'<>`]+$/i;
// (A mark's end is looked for this far on, so that a text of marks that never end is read in one pass.)
const MARKED_MOST = 1000;
const LINK = new RegExp(`^\\[([^\\]\\n]{1,${MARKED_MOST}})\\]\\(\\s*<?([^)\\s>]{1,${MARKED_MOST}})>?\\s*\\)`);
const STRONG = new RegExp(`^(\\*\\*|__)(?!\\s)([\\s\\S]{1,${MARKED_MOST}}?)(?<!\\s)\\1`);
const EMPHASIS = new RegExp(`^([*_])(?![\\s*_])([\\s\\S]{1,${MARKED_MOST}}?)(?<![\\s*_])\\1(?![*_])`);
function inline(text) {
  let out = "";
  // `code` that opens with the run of backticks at `from`: what it holds and where it ends, or null for a run none closes.
  const codeAt = (from, run) => {
    const looked = text.slice(from + run, from + run + MARKED_MOST);
    for (const { 0: found, index } of looked.matchAll(/`+/g)) if (found.length === run) return { held: looked.slice(0, index), end: from + run + index + run };
    return null;
  };
  for (let i = 0; i < text.length;) {
    const rest = text.slice(i);
    let m;
    if (text[i] === "`") {
      const run = /^`+/.exec(rest)[0].length;
      const code = codeAt(i, run);
      out += code ? `<code>${escapeText(code.held.trim() ? code.held.replace(/^ (.*) $/s, "$1") : code.held)}</code>` : "`".repeat(run);
      i = code ? code.end : i + run;
    } else if ((m = /^\\([!-/:-@[-`{-~])/.exec(rest))) {
      out += escapeText(m[1]);
      i += 2;
    } else if ((m = LINK.exec(rest))) {
      out += SAFE_HREF.test(m[2]) ? `<a href="${escapeMarkup(m[2])}">${inline(m[1])}</a>` : inline(m[1]);
      i += m[0].length;
    } else if ((m = STRONG.exec(rest)) && (m[1] === "**" || !/[\p{L}\p{N}]/u.test(text[i - 1] ?? ""))) {
      out += `<strong>${inline(m[2])}</strong>`;
      i += m[0].length;
    } else if ((m = EMPHASIS.exec(rest)) && (m[1] === "*" || !/[\p{L}\p{N}]/u.test(text[i - 1] ?? ""))) {
      out += `<em>${inline(m[2])}</em>`;
      i += m[0].length;
    } else {
      const next = rest.slice(1).search(/[`\\[*_]/);
      const words = next < 0 ? rest : rest.slice(0, next + 1);
      out += escapeText(words);
      i += words.length;
    }
  }
  return out;
}

// SVG's attributes a visual block keeps (its geometry and looks: src/render/kit/chart-frames/allowed.js's names but an address's and
// a filter's), lowercase; JSX's camelCase written with hyphens, but SVG's own camelCase names (CAMEL) kept as SVG writes them.
const SVG_ATTRIBUTES = new Set(`alignment-baseline baseline-shift clip-path clip-rule color display dominant-baseline fill fill-opacity fill-rule
font-size font-style font-variant font-weight letter-spacing marker-end marker-mid marker-start mask opacity overflow paint-order
shape-rendering stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity
stroke-width text-anchor text-decoration text-rendering transform transform-origin vector-effect visibility word-spacing writing-mode
id class lang width height x y x1 x2 y1 y2 cx cy r rx ry fx fy fr d points viewbox preserveaspectratio pathlength dx dy rotate textlength
lengthadjust offset gradientunits gradienttransform spreadmethod patternunits patterncontentunits patterntransform markerwidth markerheight refx refy
orient markerunits clippathunits maskunits maskcontentunits role`.split(/\s+/).filter(Boolean));
const CAMEL = new Map(["viewBox", "preserveAspectRatio", "pathLength", "textLength", "lengthAdjust", "gradientUnits", "gradientTransform", "spreadMethod",
  "patternUnits", "patternContentUnits", "patternTransform", "markerWidth", "markerHeight", "refX", "refY", "markerUnits", "clipPathUnits", "maskUnits",
  "maskContentUnits"].map((name) => [name.toLowerCase(), name]));
// A value of SVG's that goes nowhere: no address but a place in the same drawing, url(#id).
const ELSEWHERE = /url\(|expression\(|@import|javascript:|image-set\(|\\/i;
const LOCAL = /url\(\s*(["']?)#[\w.:-]+\1\s*\)/gi;

// (`say` takes one with an address: left out.)
function svgAttribute(key, value, say) {
  if (/^(?:xlink:)?href$|^xlinkHref$/i.test(key)) return say(shortly(key));
  const name = key === "className" ? "class" : CAMEL.get(key.toLowerCase()) ?? key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  if (!SVG_ATTRIBUTES.has(name.toLowerCase()) || value === true || value === false || value === null || typeof value === "object") return null;
  const text = String(value);
  if (ELSEWHERE.test(text.replace(LOCAL, ""))) return say(t("{0} 的值", shortly(key)));
  return [name, text];
}

/** A card's tree as its HTML: the vocabulary's <style>, then its elements, an element a line, indented. `say` as readCard's. */
function writeCard(card, say) {
  const used = new Set();
  let elements = 0;
  let written = 0;
  const count = () => {
    if (++elements > CARD_LIMITS.elements) fail(t("展开后超过 {0} 个元素", CARD_LIMITS.elements));
  };
  const grown = (text) => {
    written += text.length;
    if (written > CARD_LIMITS.written) fail(t("展开后超过 {0} KB", CARD_LIMITS.written / 1024));
    return text;
  };
  // Words that are no Markdown (an expression as written, a string's, an attribute's): a mark in their place while the words around
  // them are read, the words themselves put in the HTML at the end.
  const kept = [];
  const keep = (words) => `\u0001${kept.push(grown(words.replace(/\s+/g, " "))) - 1}\u0002`;
  // An {#each} item's value: { value }, or null for a name no {#each} around it gives.
  const resolve = (path, scope) => {
    if (!Object.hasOwn(scope, path[0])) return null;
    let value = scope[path[0]];
    for (const key of path.slice(1)) value = value !== null && typeof value === "object" && Object.hasOwn(value, key) ? value[key] : undefined;
    return { value };
  };
  const stringOf = (value) => (value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));
  // An element's attributes as this place has them: one of an expression only where it says the element's words (as written).
  const valuesOf = (element, scope) => {
    const values = new Map();
    for (const [key, each] of element.attrs) {
      const found = "ref" in each ? resolve(each.ref, scope) : "raw" in each ? null : each;
      const raw = found ? null : each.raw ?? `{${each.ref.join(".")}}`;
      if (!found && !("raw" in each)) say(resultOf(raw));
      if (found) values.set(key, found.value);
      else if (WORDS.includes(key)) values.set(key, raw);
    }
    return values;
  };
  const saidBy = (values) => {
    for (const key of WORDS) if (["string", "number"].includes(typeof values.get(key)) && String(values.get(key)).trim()) return String(values.get(key));
    return "";
  };
  // A text run's words here; `plain`: with no Markdown to read (SVG's).
  const wordsOf = (run, scope, plain = false) => run.parts.map((part) => {
    if (typeof part === "string") return grown(part);
    const found = "ref" in part ? resolve(part.ref, scope) : null;
    if (found) return grown(stringOf(found.value));
    if ("ref" in part) say(resultOf(part.written));
    const raw = part.raw ?? part.written;
    return plain ? grown(raw) : keep(raw);
  }).join("");
  // An {#each}'s items written out: each child with the item (and its index) in scope; one of no list as it is written, what it
  // holds once.
  const expand = (node, scope, write) => {
    const { source, as, index, written: head } = node.each;
    const items = !source ? null : "ref" in source ? resolve(source.ref, scope)?.value : source.value;
    if (!Array.isArray(items)) {
      if (source) say(resultOf(head));
      write({ parts: [{ raw: head }] }, scope);
      for (const child of node.children) write(child, scope);
      write({ parts: [{ raw: "{/each}" }] }, scope);
      return;
    }
    if (items.length > CARD_LIMITS.items) fail(t("{#each} 超过 {0} 项", CARD_LIMITS.items));
    items.forEach((item, at) => {
      count();
      const inner = { ...scope, [as]: item, ...(index ? { [index]: at } : {}) };
      for (const child of node.children) write(child, inner);
    });
  };
  // A node that is no element of its own here: an {#each}'s items, a tag taken off (what it holds, else what its attributes say),
  // one left out. Whether it was one.
  const passed = (node, scope, write) => {
    if (node.each) expand(node, scope, write);
    else if (node.silent) count();
    else if (node.loose) {
      count();
      for (const child of node.children) write(child, scope);
      const words = node.children.length ? "" : saidBy(valuesOf(node, scope));
      if (words) write({ parts: [{ raw: words }] }, scope);
    } else return false;
    return true;
  };

  // Inline: what a text, title, caption, badge or button holds, on one line.
  const inlineOf = (nodes, scope) => {
    let out = "";
    const write = (node, inner) => {
      if (node.parts) {
        out += paragraphs(wordsOf(node, inner)).map(inline).join(" ");
        return;
      }
      if (passed(node, inner, write)) return;
      if (out && !/\s$/.test(out)) out += " ";
      out += elementOf(node, inner, "", { inline: true }).join("");
    };
    for (const node of nodes) write(node, scope);
    return out.trim();
  };

  // The lines of an element (indented by `pad`); `inline` on one line.
  const elementOf = (element, scope, pad, { inline: oneLine = false, inRow = false } = {}) => {
    count();
    if (element.svg) return svgOf(element, scope, pad, true);
    const values = valuesOf(element, scope);
    const { name } = element;
    if (name === "icon") return [pad + iconOf(values)];
    const className = name === "col" ? "box" : name;
    used.add(className);
    const style = styleOf(element, values, { inRow });
    const looks = ` class="${className}"${style ? ` style="${escapeMarkup(style)}"` : ""}`;
    if (name === "image") {
      const [src, alt] = ["src", "alt"].map((key) => stringOf(values.get(key) ?? "").trim());
      return [pad + grown(`<img${looks}${src ? ` src="${escapeMarkup(src)}"` : ""} alt="${escapeMarkup(alt)}">`)];
    }
    const tagName = name === "badge" || name === "button" || (oneLine && INLINE.has(name)) ? "span" : "div";
    const open = grown(`<${tagName}${looks}>`);
    if (INLINE.has(name)) {
      const words = inlineOf(element.children, scope) || (element.children.length ? "" : inline(keep(saidBy(values))));
      const icons = name === "button" ? ["iconStart", "iconEnd"].map((key) => (lucideIcon(values.get(key)) ? iconOf(new Map([["name", values.get(key)], ["size", "sm"]])) : "")) : ["", ""];
      return [`${pad}${open}${icons[0]}${words}${icons[1]}</${tagName}>`];
    }
    if (oneLine) return [`${pad}${open}${blockLines(element.children, scope, "", element.name === "row").map((line) => line.trim()).join("")}</${tagName}>`];
    const inner = blockLines(element.children, scope, `${pad}  `, name === "row");
    return inner.length ? [pad + open, ...inner, `${pad}</${tagName}>`] : [`${pad}${open}</${tagName}>`];
  };

  // The lines of what a card, row or box holds: its elements, words between them a paragraph each (div.text).
  const blockLines = (nodes, scope, pad, inRow) => {
    const lines = [];
    const write = (node, inner) => {
      if (node.parts) {
        for (const words of paragraphs(wordsOf(node, inner))) {
          count();
          used.add("text");
          lines.push(`${pad}<div class="text">${inline(words)}</div>`);
        }
        return;
      }
      if (!passed(node, inner, write)) lines.push(...elementOf(node, inner, pad, { inRow }));
    };
    for (const node of nodes) write(node, scope);
    return lines;
  };

  const iconOf = (values) => {
    used.add("icon");
    const name = typeof values.get("name") === "string" ? values.get("name").trim() : "";
    const size = ICON_SIZES[values.get("size")] ?? numeric(values.get("size")) ?? ICON_SIZES.md;
    const color = colorOf(values.get("color"));
    const drawing = lucideIcon(name) ?? '<circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>';
    return grown(`<svg class="icon" viewBox="0 0 24 24" width="${round(size)}" height="${round(size)}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${escapeMarkup(name || "icon")}"${color ? ` style="color: ${escapeMarkup(color)}"` : ""}>${drawing}</svg>`);
  };

  // An SVG element's lines: its attributes as SVG writes them (JSX's camelCase hyphenated), the root's style keeping it in its card.
  const svgOf = (element, scope, pad, counted = false) => {
    if (!counted) count();
    const attributes = [];
    for (const [key, value] of valuesOf(element, scope)) {
      if (key === "style") continue; // (a drawing's looks are its attributes)
      const attribute = svgAttribute(key, value, say);
      if (attribute) attributes.push(` ${attribute[0]}="${escapeMarkup(attribute[1])}"`);
    }
    if (element.name === "svg") attributes.push(' style="flex: none; max-width: 100%; height: auto"');
    const open = grown(`<${element.name}${attributes.join("")}`);
    const holdsWords = ["text", "tspan"].includes(element.name);
    let words = "";
    const children = [];
    const write = (node, inner) => {
      if (node.parts) {
        if (holdsWords) words += escapeText(wordsOf(node, inner, true).replace(/\s+/g, " "));
        return;
      }
      if (passed(node, inner, write)) return;
      if (holdsWords) words += svgOf(node, inner, "").join("");
      else children.push(...svgOf(node, inner, `${pad}  `));
    };
    for (const node of element.children) write(node, scope);
    if (words.trim()) return [`${pad}${open}>${words.trim()}</${element.name}>`];
    if (!children.length) return [`${pad}${open}/>`];
    return [`${pad}${open}>`, ...children, `${pad}</${element.name}>`];
  };

  const body = elementOf(card, {}, "").join("\n").replace(/\u0001(\d+)\u0002/g, (_, at) => escapeText(kept[at]));
  const rules = RULES.filter(([name]) => used.has(name)).map(([name, rule]) => `.${name} { ${rule} }`);
  return ["<style>", ...rules, "</style>", body].join("\n");
}

/**
 * A card's text (`<card …>…</card>`) as a visual block's HTML: { html, dropped } (what of it that shows otherwise than it was
 * meant, or not at all: phrases, each once), or { failed } (why not, in a reader's words).
 */
export function convertCard(text) {
  const source = String(text ?? "").replace(/\r\n?/g, "\n").replace(/[\u0001\u0002]/g, "").trim();
  if (source.split("\n").length > CARD_LIMITS.lines || utf8Length(source) > CARD_LIMITS.bytes) return { failed: t("卡片超过 {0} 行或 100 KB", CARD_LIMITS.lines) };
  const dropped = new Set();
  const say = (phrase) => void dropped.add(dropped.size < DROPPED_MOST ? phrase : "…");
  try {
    return { html: writeCard(readCard(source, say), say), dropped: [...dropped] };
  } catch (error) {
    if (error instanceof Unreadable) return { failed: error.message };
    throw error;
  }
}

// ---------- a badge on a line of its own ----------

// A badge's color as one of Gallery's nine (src/shared/colors.mjs).
const BADGE_COLORS = { danger: "red", error: "red", warning: "orange", success: "green", info: "blue", discovery: "purple" };

/** A line that is a badge alone (`<badge color="danger">先处理</badge>`) as { words, color }, or null. */
export function badgeOf(text) {
  const line = String(text ?? "").trim();
  if (!/^<badge(?=[\s>])[^\n]*<\/badge\s*>$/.test(line)) return null;
  const m = /^<badge((?:\s+[A-Za-z_:][\w:.-]*(?:\s*=\s*(?:"[^"\n]*"|'[^'\n]*'|\{"[^"\n]*"\}|\{'[^'\n]*'\}|[^\s"'=<>`{}/]+))?)*)\s*>([^<>{}]*)<\/badge\s*>$/.exec(line);
  if (!m) return null;
  const words = m[2].trim();
  if (!words) return null;
  const attributes = {};
  for (const found of m[1].matchAll(/([A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)'|\{["']([^"'\n]*)["']\}|([^\s"'=<>`{}/]+)))?/g)) {
    if (/^on./i.test(found[1])) return null;
    attributes[found[1]] = found[2] ?? found[3] ?? found[4] ?? found[5] ?? true;
  }
  const color = typeof attributes.color === "string" ? BADGE_COLORS[attributes.color.trim().toLowerCase()] ?? "gray" : "gray";
  return { words, color };
}

import { escapeMarkup, escapeText } from "../escape.mjs";
import { t } from "../i18n/index.mjs";
import { lucideIcon } from "./icons.mjs";

// An AI answer's cards (0.5.2, the user's 2026-12-21: what ChatGPT's copy of an answer holds of its cards must not be lost on a
// paste) as a visual block's HTML (docs/editor.md "Visual cards of an AI answer"). ChatGPT's text/plain writes each card as tags
// of a small vocabulary of its own, written as JSX is: <card> <row> <box> <col> <text> <title> <caption> <badge> <icon> <divider>
// <spacer> and <svg>, attributes such as gap={3}, flex={1}, border={{size:1.5,color:"#C08A3E"}}, a {#each [...] as item}…{/each},
// SVG's attributes camelCased (strokeWidth), Markdown's **bold** between the tags. Nothing of it is ever run: it is read by a
// lexer of its own that takes the whole of a card or none of it, and written again as plain HTML and CSS (one <style> of the
// vocabulary's rules, an element's own numbers its inline style), every word and value escaped. That HTML is what a ```gallery
// fence (a Gallery document's code block of language gallery) holds; the page draws it through the visual block's sanitizer
// (src/shared/visual/safe.mjs), which this keeps to: nothing here is anything it takes out.
//
//   cardRegions(text)  where text/plain holds cards and badges: [{ start, end, kind: "card" | "badge" }], each whole lines
//                      (end at its last line's end, before the line break). A card starts at a line's start with <card (not
//                      indented: an indented one is a code block's or a list's), never in a fenced code block, and ends at the
//                      line its </card> closes it on (open and close tags counted), nothing after that on the line; over 400
//                      lines or 100 KB, or never closed, none. A badge is a line of its own, <badge …>words</badge> and nothing
//                      else (one amid words is none). <title>, <text>, <box>, <row>, <icon> start nothing (HTML and SVG have
//                      such names).
//   convertCard(text)  a card's text as { html } or { failed } (a reader's words: where and what, for 「转换为可视化块」's notice and
//                      the paste's). Fails on: a tag outside the vocabulary (Button, Select, Image… or <Card>: lowercase alone),
//                      an expression ({a ? b : c}, {#if}, {x*2}), an action or event attribute (onClickAction, onclick), SVG's
//                      script, foreignObject, image, use, animate, set, filter or an address in one of its attributes, a tag
//                      not closed or closed out of turn, more than 32 levels, an {#each} of more than 200 items or more than 5000
//                      elements once its items are written out, a card over 400 lines or 100 KB.
//   badgeOf(text)      a badge's line as { words, color } (one of Gallery's nine colors: danger red, warning orange, success
//                      green, info blue, discovery purple, else gray), or null.
//
// What a card becomes (4px a step: gap={3} 12px; colors Gallery's variables, so its look follows the page's theme): card a
// column of 16px padding, a 1px line of --doc-border, the card radius; row a row (align, justify as CSS has them); box and col
// a column; gap and padding steps; flex={n} flex: n 1 0; width and height px or %; radius 2xs…full; border bare 1px of the line's
// color, {size,color,style} as said; clip overflow hidden; background and color theme words (success, danger, warning, info,
// discovery, secondary, primary, surface-secondary, surface-tertiary) or #hex; text size xs 12 … xl 20, weight; title 600, sm 16
// … 2xl 28; caption 13px muted; badge a pill of its color's tint; icon an inline svg of Lucide's (./icons.mjs; a name it has
// not a dot, the name its label); divider 1px (upright in a row); spacer flex 1; words between tags a paragraph, bold, italic,
// code and http(s)/mailto links kept; svg as written, its camelCased attributes hyphenated (viewBox and SVG's own camelCase
// kept), max-width 100%.

/** The bounds of what is read as a card, and of a card's drawing once its {#each} items are written out. */
export const CARD_LIMITS = { lines: 400, bytes: 100 * 1024, depth: 32, items: 200, elements: 5000 };

// ---------- finding them ----------

const CARD_START = /^<card(?=[\s>/]|$)/;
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

// The card's vocabulary (lowercase, as it writes it), and what SVG holds that a visual block draws (SVG's own camelCase; read in any
// case). Its <title> and <desc> say nothing on the page (a visual block takes them out): left out with what they hold.
const VOCABULARY = new Set(["card", "row", "box", "col", "text", "title", "caption", "badge", "icon", "divider", "spacer", "svg"]);
const SVG_ELEMENTS = new Map(["svg", "g", "path", "line", "rect", "circle", "ellipse", "polyline", "polygon", "text", "tspan", "defs",
  "linearGradient", "radialGradient", "stop", "clipPath", "mask", "marker", "pattern"].map((name) => [name.toLowerCase(), name]));
const SVG_SILENT = new Set(["title", "desc"]);
const INLINE = new Set(["text", "title", "caption", "badge"]);

const NAME = /[A-Za-z][A-Za-z0-9-]*/y;
const ATTRIBUTE = /[A-Za-z_:][A-Za-z0-9_:.-]*/y;
const BARE = /[^\s"'=<>`{}/]+/y;
const SPACE = /\s*/y;
const IDENTIFIER = /[A-Za-z_$][\w$]*/y;
const NUMBER = /-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/y;

function sticky(pattern, s, at) {
  pattern.lastIndex = at;
  const found = pattern.exec(s);
  return found ? found[0] : null;
}

/** A card's text (its <card> and what it holds, nothing else but white space) as its tree: { name, attrs, children, svg }. */
function readCard(source) {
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
  const snippet = (from) => {
    // The {…} at `from`, its braces counted, for a notice (40 characters at most).
    let depth = 0;
    let end = from;
    for (; end < s.length; end++) {
      if (s[end] === "{") depth++;
      else if (s[end] === "}" && --depth === 0) break;
    }
    const text = s.slice(from, end + 1).replace(/\s+/g, " ");
    return text.length > 40 ? `${text.slice(0, 39)}…` : text;
  };
  const expression = (from) => fail(t("第 {0} 行的表达式 {1}", lineAt(from), snippet(from)));
  const root = { name: null, children: [], svg: false };
  const stack = [root];
  const top = () => stack.at(-1);
  const depth = () => stack.length - 1;
  let text = null; // the text run being read: { parts: [string | { ref }] }
  const flushText = () => {
    if (text) top().children.push(text);
    text = null;
  };
  const addWords = (words) => {
    text ??= { parts: [] };
    text.parts.push(words);
  };

  // A literal of the expression language a card's attributes and {#each} take: a number, a string, true, false, null, an array or
  // an object of them (keys bare or quoted), or a reference to an {#each} item (item, item.key); anything else is an expression.
  const literal = (from) => {
    i = from + sticky(SPACE, s, from).length;
    const c = s[i];
    if (c === "{" || c === "[") {
      const object = c === "{";
      const out = object ? {} : [];
      i++;
      for (;;) {
        i += sticky(SPACE, s, i).length;
        if (s[i] === (object ? "}" : "]")) {
          i++;
          return { value: out };
        }
        if (object) {
          let key = sticky(IDENTIFIER, s, i);
          if (key !== null) i += key.length;
          else if (s[i] === '"' || s[i] === "'") key = quoted();
          else return null;
          i += sticky(SPACE, s, i).length;
          if (s[i++] !== ":") return null;
          const value = literal(i);
          if (!value || "ref" in value) return null;
          out[key] = value.value;
        } else {
          const value = literal(i);
          if (!value || "ref" in value) return null;
          out.push(value.value);
        }
        i += sticky(SPACE, s, i).length;
        if (s[i] === ",") i++;
        else if (s[i] !== (object ? "}" : "]")) return null;
      }
    }
    if (c === '"' || c === "'") return { value: quoted() };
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
    if (s[i] !== quote) fail(t("第 {0} 行的引号没有结束", lineAt(i)));
    i++;
    return out;
  };

  // A tag at i (s[i] is "<").
  const tag = () => {
    const at = i;
    if (s[i + 1] === "/") {
      const name = sticky(NAME, s, i + 2);
      if (name === null) fail(t("第 {0} 行认不出：{1}", lineAt(at), s.slice(at, at + 20).split("\n")[0]));
      i += 2 + name.length;
      i += sticky(SPACE, s, i).length;
      if (s[i] !== ">") fail(t("第 {0} 行认不出：{1}", lineAt(at), s.slice(at, at + 20).split("\n")[0]));
      i++;
      const open = top();
      if (!open.name || open.each) fail(open.each ? t("{#each} 没有闭合") : t("第 {0} 行多出来的 </{1}>", lineAt(at), name));
      if (open.written !== name) fail(t("<{0}> 没有闭合", open.written));
      stack.pop();
      return;
    }
    const name = sticky(NAME, s, i + 1);
    if (name === null) fail(t("第 {0} 行认不出：{1}", lineAt(at), s.slice(at, at + 20).split("\n")[0]));
    const svg = top().svg;
    if (svg) {
      if (!SVG_ELEMENTS.has(name.toLowerCase()) && !SVG_SILENT.has(name.toLowerCase())) fail(t("第 {0} 行 SVG 里的 <{1}>", lineAt(at), name));
    } else if (!VOCABULARY.has(name)) fail(t("第 {0} 行的 <{1}>", lineAt(at), name));
    i += 1 + name.length;
    const attrs = new Map();
    for (;;) {
      const space = sticky(SPACE, s, i);
      i += space.length;
      if (s[i] === ">" || (s[i] === "/" && s[i + 1] === ">")) break;
      if (!space) fail(t("第 {0} 行认不出：{1}", lineAt(i), s.slice(i, i + 20).split("\n")[0]));
      const key = sticky(ATTRIBUTE, s, i);
      if (key === null) fail(t("第 {0} 行认不出：{1}", lineAt(i), s.slice(i, i + 20).split("\n")[0]));
      i += key.length;
      if (/^on./i.test(key)) fail(t("第 {0} 行的动作 {1}", lineAt(at), key));
      const before = i;
      i += sticky(SPACE, s, i).length;
      if (s[i] !== "=") {
        i = before;
        attrs.set(key, { value: true });
        continue;
      }
      i++;
      i += sticky(SPACE, s, i).length;
      if (s[i] === '"' || s[i] === "'") attrs.set(key, { value: quoted() });
      else if (s[i] === "{") {
        const from = i;
        const value = literal(i + 1);
        if (!value) expression(from);
        i += sticky(SPACE, s, i).length;
        if (s[i] !== "}") expression(from);
        i++;
        attrs.set(key, value);
      } else {
        const bare = sticky(BARE, s, i);
        if (bare === null) fail(t("第 {0} 行认不出：{1}", lineAt(i), s.slice(i, i + 20).split("\n")[0]));
        i += bare.length;
        attrs.set(key, { value: /^-?\d+(\.\d+)?$/.test(bare) ? Number(bare) : bare });
      }
    }
    const closed = s[i] === "/";
    i += closed ? 2 : 1;
    const inSvg = svg || name === "svg";
    const element = { name: inSvg ? SVG_ELEMENTS.get(name.toLowerCase()) ?? name.toLowerCase() : name, written: name, attrs, children: [], svg: inSvg,
      silent: svg && SVG_SILENT.has(name.toLowerCase()), line: lineAt(at) };
    top().children.push(element);
    if (!closed) {
      stack.push(element);
      if (depth() > CARD_LIMITS.depth) fail(t("嵌套超过 {0} 层", CARD_LIMITS.depth));
    }
  };

  // A {…} at i amid words: {#each …}, {/each} or a reference to an {#each} item.
  const brace = () => {
    const at = i;
    if (s.startsWith("{#each", i) && /\s/.test(s[i + 6] ?? "")) {
      const source = literal(i + 6);
      if (!source) expression(at);
      i += sticky(SPACE, s, i).length;
      if (sticky(/as\b/y, s, i) === null) expression(at);
      i += 2 + sticky(SPACE, s, i + 2).length;
      const as = sticky(IDENTIFIER, s, i);
      if (as === null) expression(at);
      i += as.length + sticky(SPACE, s, i + as.length).length;
      let index = null;
      if (s[i] === ",") {
        i += 1 + sticky(SPACE, s, i + 1).length;
        index = sticky(IDENTIFIER, s, i);
        if (index === null) expression(at);
        i += index.length + sticky(SPACE, s, i + index.length).length;
      }
      if (s[i] !== "}") expression(at);
      i++;
      const each = { each: { source, as, index, line: lineAt(at) }, children: [], svg: top().svg };
      top().children.push(each);
      stack.push(each);
      if (depth() > CARD_LIMITS.depth) fail(t("嵌套超过 {0} 层", CARD_LIMITS.depth));
      return;
    }
    if (/^\{\/each\s*\}/.test(s.slice(i, i + 12))) {
      i = s.indexOf("}", i) + 1;
      if (!top().each) fail(t("第 {0} 行多出来的 {/each}", lineAt(at)));
      stack.pop();
      return;
    }
    const value = literal(i + 1);
    if (!value || !("ref" in value)) expression(at);
    i += sticky(SPACE, s, i).length;
    if (s[i] !== "}") expression(at);
    i++;
    addWords({ ref: value.ref, line: lineAt(at) });
  };

  const MARK = /[<{]/g;
  while (i < s.length) {
    MARK.lastIndex = i;
    const next = MARK.exec(s)?.index ?? s.length;
    if (next !== i) {
      const words = s.slice(i, next);
      if (words.includes("}")) fail(t("第 {0} 行认不出：{1}", lineAt(i + words.indexOf("}")), "}"));
      addWords(words);
      i += words.length;
      continue;
    }
    if (s[i] === "<" && !/[A-Za-z/]/.test(s[i + 1] ?? "")) {
      // (a < amid words, "<1%", "a < b": a word, as HTML reads one)
      addWords("<");
      i++;
    } else if (s[i] === "<") {
      flushText();
      tag();
    } else brace();
  }
  flushText();
  if (stack.length > 1) {
    const open = top();
    fail(open.each ? t("{#each} 没有闭合") : t("<{0}> 没有闭合", open.written));
  }
  const elements = root.children.filter((child) => !child.parts || child.parts.some((part) => typeof part !== "string" || part.trim()));
  if (elements.length !== 1 || elements[0].name !== "card") fail(t("不是一张卡片"));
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
  if (has("clip") && get("clip") !== false) put("overflow", "hidden");
  if (name === "text" && has("size")) put("font-size", TEXT_SIZES[get("size")] ? `${TEXT_SIZES[get("size")]}px` : length(get("size")));
  if (name === "title" && has("size")) put("font-size", TITLE_SIZES[get("size")] ? `${TITLE_SIZES[get("size")]}px` : length(get("size")));
  if (INLINE.has(name) && has("weight")) put("font-weight", weight(get("weight")));
  if (INLINE.has(name) && has("align")) put("text-align", TEXT_ALIGN[get("align")] ?? null);
  if (INLINE.has(name) && has("italic") && get("italic") !== false) put("font-style", "italic");
  if (has("color") && name !== "badge") put("color", colorOf(get("color")));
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
function inline(text) {
  let out = "";
  for (let i = 0; i < text.length;) {
    const rest = text.slice(i);
    let m;
    if ((m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest))) {
      out += `<code>${escapeText(m[2].trim() ? m[2].replace(/^ (.*) $/s, "$1") : m[2])}</code>`;
      i += m[0].length;
    } else if ((m = /^\\([!-/:-@[-`{-~])/.exec(rest))) {
      out += escapeText(m[1]);
      i += 2;
    } else if ((m = /^\[([^\]\n]+)\]\(\s*<?([^)\s>]+)>?\s*\)/.exec(rest))) {
      out += SAFE_HREF.test(m[2]) ? `<a href="${escapeMarkup(m[2])}">${inline(m[1])}</a>` : inline(m[1]);
      i += m[0].length;
    } else if ((m = /^(\*\*|__)(?!\s)([\s\S]+?)(?<!\s)\1/.exec(rest)) && (m[1] === "**" || !/[\p{L}\p{N}]/u.test(text[i - 1] ?? ""))) {
      out += `<strong>${inline(m[2])}</strong>`;
      i += m[0].length;
    } else if ((m = /^([*_])(?![\s*_])([\s\S]+?)(?<![\s*_])\1(?![*_])/.exec(rest)) && (m[1] === "*" || !/[\p{L}\p{N}]/u.test(text[i - 1] ?? ""))) {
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

function svgAttribute(key, value, line) {
  if (/^(?:xlink:)?href$|^xlinkHref$/i.test(key)) fail(t("第 {0} 行 SVG 里的地址 {1}", line, key));
  const name = key === "className" ? "class" : CAMEL.get(key.toLowerCase()) ?? key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  if (!SVG_ATTRIBUTES.has(name.toLowerCase()) || value === true || value === false || value === null || typeof value === "object") return null;
  const text = String(value);
  if (ELSEWHERE.test(text.replace(LOCAL, ""))) fail(t("第 {0} 行 SVG 里的地址 {1}", line, text.length > 30 ? `${text.slice(0, 29)}…` : text));
  return [name, text];
}

/** A card's tree as its HTML: the vocabulary's <style>, then its elements, an element a line, indented. */
function writeCard(card) {
  const used = new Set();
  let elements = 0;
  const count = () => {
    if (++elements > CARD_LIMITS.elements) fail(t("展开后超过 {0} 个元素", CARD_LIMITS.elements));
  };
  const resolve = (path, scope, line) => {
    if (!Object.hasOwn(scope, path[0])) fail(t("第 {0} 行的表达式 {1}", line, `{${path.join(".")}}`));
    let value = scope[path[0]];
    for (const key of path.slice(1)) value = value !== null && typeof value === "object" && Object.hasOwn(value, key) ? value[key] : undefined;
    return value;
  };
  const valuesOf = (element, scope) => new Map([...element.attrs].map(([key, value]) => [key, "ref" in value ? resolve(value.ref, scope, element.line) : value.value]));
  const wordsOf = (run, scope) => run.parts.map((part) => (typeof part === "string" ? part : stringOf(resolve(part.ref, scope, part.line)))).join("");
  const stringOf = (value) => (value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value));
  // An {#each}'s items written out: each child with the item (and its index) in scope.
  const expand = (node, scope, write) => {
    const { source, as, index, line } = node.each;
    const items = "ref" in source ? resolve(source.ref, scope, line) : source.value;
    if (!Array.isArray(items)) fail(t("第 {0} 行的表达式 {1}", line, "{#each}"));
    if (items.length > CARD_LIMITS.items) fail(t("{#each} 超过 {0} 项", CARD_LIMITS.items));
    items.forEach((item, at) => {
      const inner = { ...scope, [as]: item, ...(index ? { [index]: at } : {}) };
      for (const child of node.children) write(child, inner);
    });
  };

  // Inline: what a text, title, caption or badge holds, on one line.
  const inlineOf = (nodes, scope) => {
    let out = "";
    const write = (node, inner) => {
      if (node.parts) {
        out += paragraphs(wordsOf(node, inner)).map(inline).join(" ");
        return;
      }
      if (node.each) return expand(node, inner, write);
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
    const tagName = name === "badge" || (oneLine && INLINE.has(name)) ? "span" : "div";
    const open = `<${tagName} class="${className}"${style ? ` style="${escapeMarkup(style)}"` : ""}>`;
    if (INLINE.has(name) || oneLine) return [`${pad}${open}${INLINE.has(name) ? inlineOf(element.children, scope) : blockLines(element.children, scope, "", element.name === "row").map((line) => line.trim()).join("")}</${tagName}>`];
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
      if (node.each) return expand(node, inner, write);
      lines.push(...elementOf(node, inner, pad, { inRow }));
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
    return `<svg class="icon" viewBox="0 0 24 24" width="${round(size)}" height="${round(size)}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${escapeMarkup(name || "icon")}"${color ? ` style="color: ${escapeMarkup(color)}"` : ""}>${drawing}</svg>`;
  };

  // An SVG element's lines: its attributes as SVG writes them (JSX's camelCase hyphenated), the root's style keeping it in its card.
  const svgOf = (element, scope, pad, counted = false) => {
    if (!counted) count();
    if (element.silent) return [];
    const attributes = [];
    for (const [key, value] of valuesOf(element, scope)) {
      if (key === "style") continue; // (a drawing's looks are its attributes)
      const kept = svgAttribute(key, value, element.line);
      if (kept) attributes.push(` ${kept[0]}="${escapeMarkup(kept[1])}"`);
    }
    if (element.name === "svg") attributes.push(' style="flex: none; max-width: 100%; height: auto"');
    const open = `<${element.name}${attributes.join("")}`;
    let words = "";
    const children = [];
    const write = (node, inner) => {
      if (node.parts) {
        if (["text", "tspan"].includes(element.name)) words += escapeText(wordsOf(node, inner).replace(/\s+/g, " "));
        return;
      }
      if (node.each) return expand(node, inner, write);
      if (["text", "tspan"].includes(element.name)) words += svgOf(node, inner, "").join("");
      else children.push(...svgOf(node, inner, `${pad}  `));
    };
    for (const node of element.children) write(node, scope);
    if (words.trim()) return [`${pad}${open}>${words.trim()}</${element.name}>`];
    if (!children.length) return [`${pad}${open}/>`];
    return [`${pad}${open}>`, ...children, `${pad}</${element.name}>`];
  };

  const body = elementOf(card, {}, "");
  const rules = RULES.filter(([name]) => used.has(name)).map(([name, rule]) => `.${name} { ${rule} }`);
  return ["<style>", ...rules, "</style>", ...body].join("\n");
}

/** A card's text (`<card …>…</card>`) as a visual block's HTML: { html }, or { failed } (why not, in a reader's words). */
export function convertCard(text) {
  const source = String(text ?? "").replace(/\r\n?/g, "\n").trim();
  if (source.split("\n").length > CARD_LIMITS.lines || utf8Length(source) > CARD_LIMITS.bytes) return { failed: t("卡片超过 {0} 行或 100 KB", CARD_LIMITS.lines) };
  try {
    return { html: writeCard(readCard(source)) };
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

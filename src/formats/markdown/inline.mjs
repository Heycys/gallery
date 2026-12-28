import { parseFragment } from "parse5";
import { escapeAttribute, escapeText } from "../../shared/escape.mjs";
import { LINE, WORD, ZWSP } from "../../shared/inline-spacing.mjs";
import { FORMULA_MARKS } from "../../shared/components/markdown.mjs";
import { inkPart, inksOfClasses } from "./ink.mjs";

// A text block's inner HTML read as a flat run of tokens (put.mjs compares the view's and the engine's with them): a
// character with the formats it stands in ("/strong/a[x]"), an atom (a span: a formula, a read-only atom; a page block's
// a.doc-link-mention, 052-md-links), a line break,
// a cell's list's tag and a cell's picture (052-md-table-cells: render.mjs cellWords, cellPictureOf), or anything else
// (which no text change makes). `pad`: first put in the spaces the page puts beside inline code and
// formulas when it opens a block for editing (src/shared/inline-spacing.mjs, the page's prepareBlock: a space between
// one and a letter, a digit or a Chinese character beside it), which are in what the page sends when the reader edits
// the block though no reader typed them; each is a character of its own, marked `pad`. The same rule as that module's,
// worked on parse5's nodes (that one works on the DOM), in the same order, so it pads where the page does.

// A pad's character while it is in the tree (no letter, no space: the next item's side reads past it as the page's own
// space). A pad is told by its node (`pad: true`), never by its character: a U+E000 of the words (an icon font's glyph,
// private use) is a character of them like any.
export const PAD = String.fromCharCode(0xe000);

const classesOf = (node) => (node.attrs?.find((entry) => entry.name === "class")?.value ?? "").split(/\s+/).filter(Boolean);
const hasAttribute = (node, name) => Boolean(node.attrs?.some((entry) => entry.name === name));
const textContent = (node) => (node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(textContent).join(""));
const isMath = (node) => node.tagName === "span" && classesOf(node).includes("doc-math-inline");
const isItemElement = (node) => node.tagName === "code" || isMath(node) || classesOf(node).includes("katex");
const emptyFormula = (node) => isMath(node) && (node.attrs.find((entry) => entry.name === "data-ge-empty")?.value === "formula" || !textContent(node).replace(/\\[()]/g, "").trim());
const isInlineItem = (node) => Boolean(node?.tagName) && isItemElement(node) && !emptyFormula(node);

function endOf(node, after) {
  if (node.nodeName === "#text") {
    const characters = [...node.value.replaceAll(ZWSP, "")];
    return characters.length === 0 ? undefined : after ? characters[0] : characters.at(-1);
  }
  if (!node.tagName) return undefined;
  if (LINE.test(node.tagName.toUpperCase())) return null;
  if (isItemElement(node)) return emptyFormula(node) ? undefined : true;
  if (hasAttribute(node, "data-ge-empty")) return undefined;
  const children = [...node.childNodes];
  for (const child of after ? children : children.reverse()) {
    const found = endOf(child, after);
    if (found !== undefined) return found;
  }
  return undefined;
}

function sideOf(node, after) {
  for (let at = node; at;) {
    const siblings = at.parentNode.childNodes;
    const next = siblings[siblings.indexOf(at) + (after ? 1 : -1)];
    if (!next) {
      at = at.parentNode;
      if (!at?.tagName || LINE.test(at.tagName.toUpperCase()) || hasAttribute(at, "contenteditable")) return null;
      continue;
    }
    const found = endOf(next, after);
    if (found !== undefined) return found;
    at = next;
  }
  return null;
}

function padItems(root) {
  const items = [];
  const walk = (node, inItem) => {
    for (const child of node.childNodes ?? []) {
      if (!child.tagName) continue;
      if (!inItem && isInlineItem(child)) items.push(child);
      walk(child, inItem || isItemElement(child));
    }
  };
  walk(root, false);
  for (const item of items) {
    for (const after of [false, true]) {
      const side = sideOf(item, after);
      if (side !== true && !(typeof side === "string" && WORD.test(side))) continue;
      const siblings = item.parentNode.childNodes;
      siblings.splice(siblings.indexOf(item) + (after ? 1 : 0), 0, { nodeName: "#text", value: PAD, parentNode: item.parentNode, pad: true });
    }
  }
}

const INLINE = new Set(["strong", "em", "b", "i", "s", "del", "strike", "u", "code", "a", "sup", "sub", "mark"]);
// A format's name in a style: the kit's tag for each way HTML writes it (<b> is strong, <i> em, <del> and <strike>
// s), a link by its address alone (encoded, so that a style splits at its slashes), any other with its attributes.
const SAME_TAG = { b: "strong", i: "em", del: "s", strike: "s" };
// A file's <mark> as the view shows it (render.mjs): the kit's yellow highlight, a span of that class alone; a format
// called "mark" as <mark> itself is. A vault's ==highlight== of a colour (🔴 🟠 🟢 🔵 🟣: obsidian-marks.mjs) the kit's
// highlight of that colour, "mark-<colour>" (🟡's the yellow one, "mark"). Since 052-md-marks any of Gallery's nine colors of
// words (ink.mjs: a file's <span style>): a span whose one attribute is its class, of the kit's ink classes alone, at most a
// text color and a background, is its formats, the text color first ("ink-<name>", then "mark-<name>"), as the view writes a
// span of each, the text color's outside (render.mjs). Any other span an atom, as before.
const inkParts = (node) => {
  if (node.tagName !== "span" || node.attrs.length !== 1 || node.attrs[0].name !== "class") return null;
  return inksOfClasses(node.attrs[0].value.split(/\s+/))?.map((ink) => inkPart(ink.family, ink.name)) ?? null;
};
/** The style name of a link to `url`. */
export const linkLabel = (url) => `a[href=${encodeURIComponent(url ?? "")}]`;
const labelOf = (node) => {
  if (node.tagName === "a") return linkLabel(node.attrs.find((entry) => entry.name === "href")?.value ?? "");
  const tag = SAME_TAG[node.tagName] ?? node.tagName;
  const attributes = node.attrs.filter((entry) => !entry.name.startsWith("data-ge-"));
  return tag + attributes.map((entry) => `[${entry.name}=${encodeURIComponent(entry.value)}]`).join("");
};
/** A style's formats, outermost first ("/strong/em" → ["strong", "em"]). */
export const styleParts = (style) => (style ? style.split("/").filter(Boolean) : []);
/** The address of a link's style name, or null for a style name of another format. */
export const linkOf = (part) => (/^a\[href=([^\]]*)\]$/.test(part) ? decodeURIComponent(/^a\[href=([^\]]*)\]$/.exec(part)[1]) : null);

const lowScheme = (url) => url.replace(/^[a-z][a-z0-9+.-]*:/i, (scheme) => scheme.toLowerCase());
/**
 * Whether `url` is what `text` spells: the words themselves, or them under http://, https:// or mailto:, a scheme's
 * case aside (RFC 3986's schemes know none: HTTPS:// is https://). A link so is one whose words the reader changed no
 * more than its scheme (a bare address's, or one the page's link box made): its address stays, never the one its
 * words now make (www.a.example/x of https://www.a.example/x under http://, of HTTPS:// too). One rule for the check
 * (verify.mjs sameLinks) and the writer (words.mjs, the angle attempt's address that follows its words).
 */
export const spells = (url, text) => [text, `http://${text}`, `https://${text}`, `mailto:${text}`].some((one) => lowScheme(one) === lowScheme(url));

// A cell's list's tags (a list of no attribute, its items of none: what the page writes, source/blocks.mjs listProblem) and a
// cell's picture (an <img> of its src, alt and width alone: cellPictureProblem), each a token of its own: { t: "s", html: "<ul>" |
// "<li>" | "</li>" | "</ul>" … } (the blanks between a list's items none of them), { t: "i", html: "<img src alt [width]>" } (its
// attributes in that order, alt "" where it has none: the view's and the page's alike however each orders them), the list's
// items' words its words.
const LISTS = new Set(["ul", "ol"]);
const plainTag = (node) => node.attrs.length === 0;
const CELL_PICTURE = new Set(["src", "alt", "width"]);
const pictureToken = (node) => {
  const names = node.attrs.map((entry) => entry.name);
  if (!names.includes("src") || names.some((name) => !CELL_PICTURE.has(name)) || new Set(names).size !== names.length) return null;
  const value = (name) => node.attrs.find((entry) => entry.name === name)?.value;
  const width = value("width");
  return { src: value("src"), alt: value("alt") ?? "", width: width ?? null, html: `<img src="${escapeAttribute(value("src"))}" alt="${escapeAttribute(value("alt") ?? "")}"${width !== undefined ? ` width="${escapeAttribute(width)}"` : ""}>` };
};
const cellList = (node) => LISTS.has(node.tagName) && plainTag(node) && node.childNodes.every((child) => (child.nodeName === "#text" ? !child.value.trim() : child.tagName === "li" && plainTag(child)));

/**
 * `tokens` (a text block's words, tokensOf's) without the spaces at the edges of a cell's list's items' words, which HTML
 * shows none of and the view reads none of (render.mjs cellListOut): the engine's words as the view's.
 */
export function noItemEdges(tokens) {
  if (!tokens.some((token) => token.t === "s")) return tokens;
  const space = (token) => token?.t === "c" && token.ch === " ";
  const edge = (index, step, tag) => {
    let at = index + step;
    while (space(tokens[at])) at += step;
    return tokens[at]?.t === "s" && tokens[at].html === tag;
  };
  return tokens.filter((token, index) => !(space(token) && (edge(index, -1, "<li>") || edge(index, 1, "</li>"))));
}

/** The tokens of `html`: [{ t: "c", ch, style, text, pad } | { t: "a", html, style } | { t: "br", style } | { t: "s", html, style } | { t: "i", html, src, alt, width, style } | { t: "x", html, style }]. */
export function tokensOf(html, { pad = false } = {}) {
  const fragment = parseFragment(html, { sourceCodeLocationInfo: true });
  if (pad) padItems(fragment);
  const tokens = [];
  let texts = 0;
  const outer = (node) => (node.sourceCodeLocation ? html.slice(node.sourceCodeLocation.startOffset, node.sourceCodeLocation.endOffset) : node.nodeName);
  // Inline TeX is one atom, but its text has the same HTML character references as ordinary words.
  // The editor can send a bare > and the Markdown renderer writes &gt;. Give both the same key for
  // matching and verification. Keep the wrapper verbatim and never flatten markup inside an atom.
  const atomHtml = (node) => {
    const at = node.sourceCodeLocation;
    if (!isMath(node) || !at?.endTag || node.childNodes.length !== 1 || node.childNodes[0].nodeName !== "#text") return outer(node);
    return html.slice(at.startOffset, at.startTag.endOffset) + escapeText(node.childNodes[0].value) + html.slice(at.endTag.startOffset, at.endOffset);
  };
  const walk = (node, style) => {
    for (const child of node.childNodes) {
      if (child.nodeName === "#text") {
        const text = texts++;
        if (child.pad) tokens.push({ t: "c", ch: " ", style, text, pad: true });
        else for (let index = 0; index < child.value.length; index++) tokens.push({ t: "c", ch: child.value[index], style, text, pad: false });
      } else if (!child.tagName) tokens.push({ t: "x", html: outer(child), style });
      // A page block (052-md-links: render.mjs, `[页面](其他.md)<!-- gallery:mention -->`): one atom, as a formula is.
      else if (child.tagName === "a" && classesOf(child).includes("doc-link-mention")) tokens.push({ t: "a", html: outer(child), style });
      else if (inkParts(child)) walk(child, `${style}/${inkParts(child).join("/")}`);
      else if (child.tagName === "span") tokens.push({ t: "a", html: atomHtml(child), style });
      else if (child.tagName === "br") tokens.push({ t: "br", style });
      else if (child.tagName === "img" && pictureToken(child)) tokens.push({ t: "i", ...pictureToken(child), style });
      else if (cellList(child)) {
        tokens.push({ t: "s", html: `<${child.tagName}>`, style });
        for (const item of child.childNodes) {
          if (!item.tagName) continue;
          tokens.push({ t: "s", html: "<li>", style });
          walk(item, style);
          tokens.push({ t: "s", html: "</li>", style });
        }
        tokens.push({ t: "s", html: `</${child.tagName}>`, style });
      } else if (INLINE.has(child.tagName)) walk(child, `${style}/${labelOf(child)}`);
      else tokens.push({ t: "x", html: outer(child), style });
    }
  };
  walk(fragment, "");
  return tokens;
}

/**
 * The page's spaces, as it writes a block's text (src/editor/page/core.mjs `spaced`): a non-breaking space a browser
 * typed, with the spaces beside it, is one ordinary space. Each such run of characters of one text node of `tokens`
 * becomes one space token, its source range the run's whole (when the tokens have one).
 */
export function spacedTokens(tokens) {
  const result = [];
  for (let index = 0; index < tokens.length;) {
    const token = tokens[index];
    if (token.t !== "c" || token.pad) {
      result.push(token);
      index++;
      continue;
    }
    let end = index;
    while (end < tokens.length && tokens[end].t === "c" && !tokens[end].pad && tokens[end].text === token.text) end++;
    const run = tokens.slice(index, end);
    const text = run.map((each) => each.ch).join("");
    if (!text.includes(String.fromCharCode(0xa0))) {
      result.push(...run);
      index = end;
      continue;
    }
    const pattern = new RegExp(" *" + String.fromCharCode(0xa0) + "[ " + String.fromCharCode(0xa0) + "]*", "g");
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      result.push(...run.slice(last, match.index));
      const covered = run.slice(match.index, match.index + match[0].length);
      const nodes = new Set(covered.map((each) => each.node));
      result.push({ ...covered[0], ch: " ", to: covered.at(-1).to, last: covered.at(-1).last, node: nodes.size === 1 ? covered[0].node : -2 });
      last = match.index + match[0].length;
    }
    result.push(...run.slice(last));
    index = end;
  }
  return result;
}

const MARKS_WRITTEN = new RegExp(` ${FORMULA_MARKS}="[^"]*"`);
/**
 * An atom's HTML without the marks a formula's file writes it with (`\(…\)`: data-md-tex): two that differ in them alone are one formula, written two
 * ways (one whose new TeX, or new place, its marks do not hold is written `$…$`: math-text.mjs formulaSource).
 */
export const unmarked = (html) => html.replace(MARKS_WRITTEN, "");

/**
 * A text block's inner HTML as the page would write it back, compared by put.mjs: padded, its spaces the page's, a formula's marks left out;
 * `trim`, the spaces at its edges left out (Markdown keeps none at a text block's edges; not a code block's).
 */
export function normalForm(html, { trim = false } = {}) {
  let tokens = spacedTokens(tokensOf(html, { pad: true }));
  if (trim) {
    const space = (token) => token?.t === "c" && token.ch === " ";
    let start = 0;
    let end = tokens.length;
    while (start < end && space(tokens[start])) start++;
    while (end > start && space(tokens[end - 1])) end--;
    tokens = tokens.slice(start, end);
  }
  return tokens.map((token) => token.t === "c" ? `${token.style}|${token.ch}` : `${token.style}|<${token.t}:${token.t === "a" ? unmarked(token.html) : token.html ?? ""}>`).join("\n");
}

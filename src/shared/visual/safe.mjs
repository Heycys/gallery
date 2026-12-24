import {
  HTML_TAGS, ID_LISTS, LINK_SCHEMES, OWN_CLASS, PICTURE, SVG_TAGS, URL_REF, addressOf, attributeOk, droppedTag, functionOk, schemeOf, wordsAttribute,
} from "./allow.mjs";
import { calledIn, cleanStyleAttribute, cleanStylesheet } from "./css.mjs";

// A visual block's drawing (docs/render.md "A visual block's sanitizer"; the 0.5.2 plan of visual blocks, 4.6): the HTML, CSS
// and SVG a ```gallery fence (a code block of the language gallery, in a Markdown file or a Gallery document) holds, kept to
// the allowlist (./allow.mjs) and its CSS to ./css.mjs, so that the page shows it and nothing of it runs, loads, reaches
// out of its frame or passes for Gallery's own. Built anew from the list, never the text cleaned and read again:
//
//   - the browser's side (visualInto, the kit's: src/render/kit/visual.js) parses the text in a <template> (inert: no script
//     runs, no picture loads, no handler fires), walks that tree taking out and rewriting by the list, and moves the nodes
//     into the block's frame (div.doc-visual) with its rules in one <style> first, their text set as the style's text and
//     never parsed as HTML;
//   - the server's side (./report.mjs visualReport, `gallery check`'s) parses it with parse5 as the template does and walks
//     the same walk (cleanTree below, one function over either tree) for what a reader would not see;
//   - what is taken out is said in a reader's short phrases (`dropped`: "<script>", "onclick", "CSS 的 url()"), in the order
//     first met, each once: said by the block's switch (the kit's tooltip) and by `gallery check`; never dropped silently.
//
// Elements: those of the lists kept; the dropped ones taken out with what they hold; any other taken off, what it holds kept.
// Attributes: the list's; id (and the attributes naming ids) prefixed with the block's own (gv<n>-), so that no id of a
// block is one of the page's or another block's; Gallery's own classes (doc-, ge-, gallery-, report-, katex) taken off, a
// root <figure class="doc-figure"> made the drawing's own (doc-visual-figure, its caption doc-visual-caption); a style
// attribute written anew declaration by declaration; a link's address http, https, mailto, a path or a place in the block;
// a picture's a data: picture, https (shown while the folder's 「显示远程图片」 is on: `remote`) or a path (`resolveImage`
// makes its address; without one, as with an address no picture can have, its alt words stand in its place); any other
// value no function CSS may not use (an SVG presentation attribute is read as CSS), url(#id) only to the block's own ids.
// Bounds (VISUAL_LIMITS): past one, nothing is drawn (`limited`), the source shown instead (the kit's).

/**
 * A visual block's bounds: its source (UTF-8 bytes), its elements, how deep they nest, its rules (the bytes of all its
 * <style>s), one style attribute, the attributes of one element (as the server's guarded parse bounds a tag's:
 * ../guarded-parse.mjs ATTRIBUTES_MOST).
 */
export const VISUAL_LIMITS = Object.freeze({ bytes: 256 * 1024, elements: 5000, depth: 64, styleBytes: 64 * 1024, styleAttribute: 4 * 1024, attributes: 500 });

/** Whether a code block's text is a visual block's (its language gallery): empty, or its first character but whitespace "<". */
export const isVisualSource = (text) => /^\s*(?:<|$)/.test(String(text ?? ""));

const SVG = "http://www.w3.org/2000/svg";
const HTML = "http://www.w3.org/1999/xhtml";

/** The UTF-8 bytes of `text`. */
export function utf8Length(text) {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

const WHITE = new Set([" ", "\t", "\n", "\r", "\f"]);
// The formatting elements (HTML's list of active formatting elements holds them: the parser makes each again, a clone, in
// every block it opens while they are left open); an <a> or a <nobr> opened while one is closes it first.
const FORMATTING = new Set(["a", "b", "big", "code", "em", "font", "i", "nobr", "s", "small", "strike", "strong", "tt", "u"]);
/** The most formatting elements a source may leave open at once (as its tags are counted: sourceLimited). */
export const OPEN_FORMATS_MOST = 16;
const letterAt = (text, index) => {
  const code = text.charCodeAt(index);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
};

/**
 * What of source `text` is past the bounds before it is parsed, the same on either side: "big" (more bytes than
 * VISUAL_LIMITS.bytes), "costly", or null. Costly: more start tags or more end tags than VISUAL_LIMITS.elements, a tag of
 * more attributes than VISUAL_LIMITS.attributes, or more than OPEN_FORMATS_MOST formatting elements left open at once. A
 * text made to be slow to parse is never handed to a parser so (the review of 2026-12-21, in Chrome 159 at 256 KB: formats
 * misnested by the ten thousand 6.5 s, put before a table 5.5 s, a nest of 40,000 1.5 s, a tag of 20,000 attributes 1 s;
 * fonts of their own attributes left open, each made again in every paragraph after them, millions of elements of 32 KB).
 * Read as the tokenizer reads tags, by one pass: every "<" or "</" and a letter is a tag wherever it stands (a comment's, a
 * style's), so that none is counted fewer times than a parser could read it; a quoted value is passed over whole.
 */
export function sourceLimited(text) {
  if (utf8Length(text) > VISUAL_LIMITS.bytes) return "big";
  let starts = 0;
  let ends = 0;
  let open = 0;
  const opened = new Map(); // a formatting element's name -> how many are open
  let index = text.indexOf("<");
  while (index >= 0) {
    const end = text[index + 1] === "/";
    if (!letterAt(text, index + (end ? 2 : 1))) {
      index = text.indexOf("<", index + 1);
      continue;
    }
    if (end ? ++ends > VISUAL_LIMITS.elements : ++starts > VISUAL_LIMITS.elements) return "costly";
    let at = index + (end ? 2 : 1);
    const from = at;
    while (at < text.length && !WHITE.has(text[at]) && text[at] !== "/" && text[at] !== ">") at += 1;
    const name = text.slice(from, at).toLowerCase();
    if (FORMATTING.has(name)) {
      const now = opened.get(name) ?? 0;
      if (end) {
        if (now > 0) {
          opened.set(name, now - 1);
          open -= 1;
        }
      } else if (now === 0 || (name !== "a" && name !== "nobr")) {
        opened.set(name, now + 1);
        if (++open > OPEN_FORMATS_MOST) return "costly";
      }
    }
    let attributes = 0;
    for (;;) {
      while (at < text.length && (WHITE.has(text[at]) || text[at] === "/")) at += 1;
      if (at >= text.length || text[at] === ">") break;
      at += 1; // a name's first character, "=" too
      while (at < text.length && !WHITE.has(text[at]) && text[at] !== "/" && text[at] !== ">" && text[at] !== "=") at += 1;
      if (++attributes > VISUAL_LIMITS.attributes) return "costly";
      while (at < text.length && WHITE.has(text[at])) at += 1;
      if (text[at] !== "=") continue;
      at += 1;
      while (at < text.length && WHITE.has(text[at])) at += 1;
      if (text[at] === '"' || text[at] === "'") {
        const close = text.indexOf(text[at], at + 1);
        at = close < 0 ? text.length : close + 1;
      } else while (at < text.length && !WHITE.has(text[at]) && text[at] !== ">") at += 1;
    }
    index = text.indexOf("<", at);
  }
  return null;
}

/**
 * A tree as the walk reads and changes it: the browser's DOM (DOM_TREE) or parse5's (./report.mjs). children(node) a copy of
 * its child nodes; kind(node) "element", "text" or "other"; name(element) its local name as written (foreignObject);
 * svg(element); attributes(element) [{ name (qualified, as written), value }] (handles the tree's own changes take);
 * text(element) its text, all of it; remove, unwrap (its children put where it was), drop/set an attribute, add one,
 * replace(node, { name, attributes, text }) with a new HTML element, renew(element) (the browser's: the same element made
 * again, nothing of how it was made kept: a customized built-in's is value).
 */
export const DOM_TREE = {
  children: (node) => [...node.childNodes],
  kind: (node) => (node.nodeType === 1 ? "element" : node.nodeType === 3 ? "text" : "other"),
  name: (element) => element.localName,
  svg: (element) => element.namespaceURI === SVG,
  attributes: (element) => [...element.attributes].map((attribute) => ({ name: attribute.name, value: attribute.value, handle: attribute })),
  attribute: (element, name) => element.getAttribute(name),
  text: (element) => element.textContent,
  remove: (node) => node.remove(),
  unwrap(element) {
    element.replaceWith(...element.childNodes);
  },
  dropAttribute: (element, attribute) => element.removeAttributeNode(attribute.handle),
  setAttribute(element, attribute, value) {
    attribute.handle.value = value;
  },
  addAttribute: (element, name, value) => element.setAttribute(name, value),
  replace(node, { name, attributes, text }) {
    const made = node.ownerDocument.createElementNS(HTML, name);
    for (const [key, value] of attributes) made.setAttribute(key, value);
    if (text) made.textContent = text;
    node.replaceWith(made);
    return made;
  },
  renew(element) {
    const made = element.ownerDocument.createElementNS(element.namespaceURI, element.localName);
    for (const attribute of element.attributes) {
      if (attribute.namespaceURI) made.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
      else made.setAttribute(attribute.name, attribute.value);
    }
    made.append(...element.childNodes);
    element.replaceWith(made);
    return made;
  },
};

/**
 * What of `top`'s tree is past VISUAL_LIMITS: "deep", "costly" (too many elements, or attributes on one), "big" (its rules
 * or a style attribute too long), or null. Read before anything is changed, the same on either tree.
 */
export function measure(top, tree) {
  let elements = 0;
  let styleBytes = 0;
  const stack = [[top, 0]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop();
    for (const child of tree.children(node)) {
      if (tree.kind(child) !== "element") continue;
      if (++elements > VISUAL_LIMITS.elements) return "costly";
      if (depth + 1 > VISUAL_LIMITS.depth) return "deep";
      if (tree.attributes(child).length > VISUAL_LIMITS.attributes) return "costly";
      if (tree.name(child).toLowerCase() === "style") styleBytes += utf8Length(tree.text(child));
      if (styleBytes > VISUAL_LIMITS.styleBytes) return "big";
      const style = tree.attribute(child, "style");
      if (style && utf8Length(style) > VISUAL_LIMITS.styleAttribute) return "big";
      stack.push([child, depth + 1]);
    }
  }
  return null;
}

const PX = /^\d+(?:\.\d+)?$/;
/** The most phrases `dropped` lists (a block made to name thousands of attributes of its own: the rest said as one "…"). */
export const DROPPED_MOST = 100;

/**
 * The walk (either tree): `top`'s nodes kept to the list in place, and { dropped (phrases), css (the block's rules written
 * anew under `scope`, "" for none) }. `prefix`: the block's id prefix (gv<n>-); `scope`: its frame's selector; `remote`:
 * pictures of the web shown; `resolveImage(path)`: a picture's address for a path of the folder, or none.
 */
export function cleanTree(top, tree, { prefix, scope, remote = true, resolveImage = null }) {
  const dropped = new Set();
  const say = (phrase) => dropped.add(phrase);
  const styles = [];
  // A <figure class="doc-figure"> at the top: drawn as a figure block is (the kit's doc-visual-figure), its caption too.
  const classesOf = (element) => (tree.attribute(element, "class") ?? "").split(/\s+/).filter(Boolean);
  const figures = new Set(tree.children(top).filter((node) => tree.kind(node) === "element" && !tree.svg(node) && tree.name(node) === "figure" && classesOf(node).includes("doc-figure")));

  const valueOf = (name, value) => {
    if (/\\|javascript:/i.test(value)) return { phrase: `${name} 的值` };
    const outside = value.replace(URL_REF, "");
    for (const called of calledIn(outside)) if (!functionOk(called)) return { phrase: `${name} 的 ${called.toLowerCase()}()` };
    return { value: value.replace(URL_REF, (_, quote, id) => `url(#${prefix}${id})`) };
  };

  const classes = (value, figure, inFigure) => {
    const kept = [];
    for (const name of value.split(/\s+/).filter(Boolean)) {
      if (figure && name === "doc-figure") kept.push("doc-visual-figure");
      else if (figure && /^doc-figure--(?:compact|plain)$/.test(name)) kept.push(name.replace("doc-figure", "doc-visual-figure"));
      else if (inFigure && name === "doc-figure-caption") kept.push("doc-visual-caption");
      else if (OWN_CLASS.test(name)) say(`.${name}`);
      else kept.push(name);
    }
    return kept.join(" ");
  };

  const attributes = (element, tag, svg, figure, inFigure) => {
    for (const attribute of tree.attributes(element)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value;
      const drop = (phrase) => {
        if (phrase) say(phrase);
        tree.dropAttribute(element, attribute);
      };
      if (!attributeOk(tag, name, svg)) drop(name.startsWith("data-") ? "data-*" : name);
      else if (name === "id") {
        if (value) tree.setAttribute(element, attribute, prefix + value);
        else drop(null);
      } else if (ID_LISTS.has(name)) {
        const ids = value.split(/\s+/).filter(Boolean);
        if (ids.length > 0) tree.setAttribute(element, attribute, ids.map((id) => prefix + id).join(" "));
        else drop(null);
      } else if (name === "class") {
        const kept = classes(value, figure, inFigure);
        if (kept) tree.setAttribute(element, attribute, kept);
        else drop(null);
      } else if (name === "style") {
        const cleaned = cleanStyleAttribute(value);
        cleaned.dropped.forEach(say);
        if (cleaned.style) tree.setAttribute(element, attribute, cleaned.style);
        else drop(null);
      } else if (name === "href") {
        // A link's (attributeOk keeps an href on <a> alone): a place in the block, a path, or http, https, mailto.
        const address = addressOf(value);
        const scheme = schemeOf(value);
        if (!address) drop(null);
        else if (address.startsWith("#")) tree.setAttribute(element, attribute, `#${prefix}${value.trim().slice(1)}`);
        else if (scheme && !LINK_SCHEMES.has(scheme)) drop(`${scheme}: 链接`);
      } else if (name === "src") {
        // A picture's: read by picture() once its other attributes are kept.
      } else if (!wordsAttribute(name)) {
        const read = valueOf(name, value);
        if (read.phrase) drop(read.phrase);
        else if (read.value !== value) tree.setAttribute(element, attribute, read.value);
      }
    }
  };

  // A picture: its address kept if it may show here, else its alt words in its place (span.doc-visual-image, the kit's look:
  // --off a picture of the web while those are not shown, its address under the pointer; --alt one with no address here).
  const picture = (element) => {
    const source = tree.attribute(element, "src") ?? "";
    const address = addressOf(source);
    const scheme = schemeOf(source);
    const own = tree.attributes(element).find((attribute) => attribute.name.toLowerCase() === "src");
    let stand = null;
    if (!address) stand = "alt";
    else if (PICTURE.test(address)) return element;
    else if (scheme === "https" || (!scheme && address.startsWith("//"))) {
      if (!remote) stand = "off";
      else {
        tree.addAttribute(element, "referrerpolicy", "no-referrer");
        return element;
      }
    } else if (!scheme) {
      let made = null;
      try {
        made = resolveImage?.(source.trim()) ?? null;
      } catch {
        made = null;
      }
      if (made) {
        tree.setAttribute(element, own, String(made));
        return element;
      }
      stand = "alt";
    } else {
      say(`${scheme}: 图片`);
      stand = "alt";
    }
    const alt = tree.attribute(element, "alt") ?? "";
    const style = [tree.attribute(element, "style") ?? ""].filter(Boolean);
    for (const side of ["width", "height"]) {
      const size = tree.attribute(element, side);
      if (size && PX.test(size.trim())) style.push(`${side}: ${size.trim()}px`);
    }
    const kept = [["class", `doc-visual-image doc-visual-image--${stand}`], ["role", "img"]];
    if (alt) kept.push(["aria-label", alt]);
    if (stand === "off") kept.push(["title", source.trim()]);
    if (style.length > 0) kept.push(["style", style.join("; ")]);
    return tree.replace(element, { name: "span", attributes: kept, text: alt });
  };

  const walk = (parent, inFigure) => {
    for (const node of tree.children(parent)) {
      const kind = tree.kind(node);
      if (kind === "text") continue;
      if (kind !== "element") {
        tree.remove(node); // a comment
        continue;
      }
      const written = tree.name(node);
      const tag = written.toLowerCase();
      const svg = tree.svg(node);
      if (tag === "style") {
        styles.push(tree.text(node));
        tree.remove(node);
        continue;
      }
      if (droppedTag(tag, svg)) {
        say(`<${written}>`);
        tree.remove(node);
        continue;
      }
      if (!(svg ? SVG_TAGS : HTML_TAGS).has(tag)) {
        say(`<${written}>`);
        walk(node, inFigure);
        tree.unwrap(node);
        continue;
      }
      const figure = figures.has(node);
      const customized = tree.attribute(node, "is") !== null;
      attributes(node, tag, svg, figure, inFigure);
      // An element written with is="…" is made again once its attributes are kept (the browser's tree): the name a customized
      // built-in would be upgraded by is the element's own from its making, and goes with its attribute only so.
      const element = customized && tree.renew ? tree.renew(node) : node;
      walk(element, inFigure || figure);
      if (tag === "img" && !svg) picture(element);
    }
  };

  walk(top, false);
  const rules = styles.length > 0 ? cleanStylesheet(styles.join("\n"), { scope, ids: prefix }) : { css: "", dropped: [] };
  rules.dropped.forEach(say);
  const said = [...dropped];
  return { dropped: said.length > DROPPED_MOST ? [...said.slice(0, DROPPED_MOST), "…"] : said, css: rules.css };
}

const PREFIX = /^[A-Za-z][\w-]*$/;

/** The frame's scope selector, from its data-doc-visual (set from `prefix`, gv<n>-, when it has none). */
function scopeOf(container, prefix) {
  let own = container.getAttribute("data-doc-visual");
  if (own === null) {
    own = /^gv([\w]+)-$/.exec(prefix)?.[1] ?? prefix.replace(/-$/, "");
    container.setAttribute("data-doc-visual", own);
  }
  if (!/^[\w-]+$/.test(own)) throw new Error(`visualInto: the frame's data-doc-visual "${own}" is not a word`);
  return `[data-doc-visual="${own}"]`;
}

// Source `text` parsed in a <template> of `document` and kept to the list there: { top (its fragment), dropped, css }, or { limited }.
function cleaned(document, text, options) {
  const early = sourceLimited(text);
  if (early) return { limited: early };
  const template = document.createElement("template");
  template.innerHTML = text;
  const top = template.content;
  const limited = measure(top, DOM_TREE);
  return limited ? { limited } : { top, limited: null, ...cleanTree(top, DOM_TREE, options) };
}

/**
 * Whether source `source` drawn shows a reader anything: within VISUAL_LIMITS, and what the list keeps of it holds words, a
 * picture, a line, a drawing, or a box of its own styles (a page of scripts alone, an empty element show nothing). What says of
 * plain HTML code that a card of it can be shown (the kit's visual.js); nothing of it is put on the page.
 */
export function visualShows(source, document = globalThis.document) {
  const { top, css, limited } = cleaned(document, String(source ?? ""), { prefix: "gv0-", scope: '[data-doc-visual="0"]' });
  if (limited) return false;
  return Boolean(top.textContent.trim() || top.querySelector("img, hr, svg > *, .doc-visual-image, [style]") || (css && top.firstElementChild));
}

/**
 * Draw visual block source `source` into `container` (its frame, div.doc-visual[data-doc-visual="n"]: emptied first):
 * parsed in a <template> of the container's document, kept to the list, its rules put first in one <style>. { dropped,
 * limited }: what was not shown (phrases, each once), and null, or "big", "deep" or "costly" for a source past
 * VISUAL_LIMITS (nothing put in the frame then). `prefix`: the block's id prefix (gv<n>-); `remote`: pictures of the web
 * shown; `resolveImage(path)`: a picture's address for a path of the folder (null or none: its alt words instead).
 */
export function visualInto(container, source, { prefix = "gv0-", remote = true, resolveImage = null } = {}) {
  if (!PREFIX.test(prefix)) throw new Error(`visualInto: the prefix "${prefix}" is not an id's start`);
  const document = container.ownerDocument;
  container.replaceChildren();
  const { top, dropped, css, limited } = cleaned(document, String(source ?? ""), { prefix, scope: scopeOf(container, prefix), remote, resolveImage });
  if (limited) return { dropped: [], limited };
  if (css) {
    const style = document.createElement("style");
    style.textContent = css;
    container.append(style);
  }
  container.append(top);
  return { dropped, limited: null };
}

/** A phrase of `dropped` in English (the page's words in English: the kit's and the editor's own say them so). */
export function droppedInEnglish(phrase) {
  // An AI answer's card's (./cards.mjs), which hold what it writes.
  const card = /^([\s\S]*) 的(结果|动作)$/.exec(phrase);
  if (card) return card[2] === "结果" ? `the result of ${card[1]}` : `${card[1]}'s action`;
  return String(phrase)
    .replace(/^CSS 的选择器（太多）$/, "too many CSS selectors")
    .replace(/^CSS 的选择器 /, "CSS selector ")
    .replace(/^CSS 的嵌套规则$/, "nested CSS rules")
    .replace(/^CSS 的 /, "CSS ")
    .replace(/（整块）$/, " (on the whole block)")
    .replace(/ 链接$/, " link")
    .replace(/ 图片$/, " picture")
    .replace(/ 的值$/, " value")
    .replace(/ 的 /, "'s ");
}

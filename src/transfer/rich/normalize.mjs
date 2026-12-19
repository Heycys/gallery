// 复制为富文本 and Word: the portable HTML both are made of (docs/internals.md "Where things live", src/transfer/rich/). What
// the page's blocks are written as (writers.mjs `rich`, and `html` with `how.rich`) comes here to be made HTML any editor reads
// and that carries nothing of Gallery's or of this machine's:
//   tags        h1–h6, p, br, hr, ul, ol (start), li, blockquote, pre, code, table, thead, tbody, tr, th, td (colspan, rowspan),
//               img (src, alt, width, height), a (href), strong, em, u, s, sub, sup, span, div, section (the footnotes'
//               alone); a tag of the same sense the one it is (b strong, i em, del s, kbd code, mark a span on yellow…),
//               a block of no sense of its own a div, a summary or a term a paragraph in bold, any other its words
//   attributes  those above, `style` of the properties STYLES lets through, and two marks of our own the dialect step reads
//               (src/transfer/rich/): data-latex (a formula's TeX) and data-task (a to-do's box, done or open); an id only in
//               the Word dialect, a heading's (h-N) and a footnote's (fn-N)
//   looks       the kit's classes said as styles, as the light theme shows them (most places one pastes into are white): a
//               color, a background (on words their mark, on a block its fill), an alignment, small text, a bold cell
//   links       a web address of another machine and mailto: kept; one to this machine (localhost, 127.x, [::1], a page of
//               this server: /~fp-, /__gallery/), to a file, to another document, of a script, its words alone, and words
//               that are an address (its own: an embed of no caption, a bookmark of no title; or one of this machine's)
//               the name of what it went to instead (its path's last part; 网页 or 链接 where it has none); one within
//               the page (#…) kept in the Word dialect where it goes to a heading or a footnote, else its words
//   pictures    each a picture to come: src "gallery-image:N", refs[N] { kind: "image", src (as the file writes it), alt,
//               name }, which the server makes bytes of; a chart's ("gallery-chart:N") the page reading put there
//   words       a soft line break between two characters of Chinese (or Japanese, or their punctuation) taken out, any other
//               run of white space one space, a non-breaking space as it is, a zero-width space none; a code block's as
//               they are
//   formulas    span.doc-math-inline (and a block's \[ \]) a span (div) data-latex, its TeX between $ $ ($$ $$) its words
//   footnotes   a reference (a Markdown page's atom) <sup><a href="#fn-N">N</a></sup>, N its number (`noteNumber`); in the
//               clipboard's dialect <sup>[N]</sup>, no link
//   Markdown    a piece of a Markdown file's own source (an atom) the words it shows; a link shown with its icon its title
// Nothing in a picture's address, a formula's TeX or a code block's words is looked at beyond that: they are the document's.

import { COLORS } from "../../shared/colors.mjs";
import { FOOTNOTE_REFERENCE } from "../../shared/footnote-numbers.mjs";
import { MARKDOWN_ATOM, MARKDOWN_COMMENT } from "../../shared/components/markdown.mjs";
import { BLOCK_LEVEL } from "../../shared/html-tree.mjs";

/** The tags portable HTML has. */
export const TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "ul", "ol", "li", "blockquote", "pre", "code", "table", "thead", "tbody", "tr", "th", "td", "img", "a", "strong", "em", "u", "s", "sub", "sup", "span", "div", "section"]);
/** The attributes each tag may have (and `style`, and an id in the Word dialect). */
export const ATTRIBUTES = { ol: ["start"], li: ["data-task"], td: ["colspan", "rowspan"], th: ["colspan", "rowspan"], img: ["src", "alt", "width", "height"], a: ["href"], span: ["data-latex"], div: ["data-latex"] };
/** The style properties portable HTML has. */
export const STYLES = /^(?:color|background-color|text-align|font-family|white-space|border(?:-[a-z]+){0,2}|padding(?:-[a-z]+)?|margin(?:-[a-z]+)?|max-width|height|font-size|border-collapse)$/;

// What is dropped with all it holds: what shows nothing, what runs, what draws (a chart or a drawing is a picture of its
// own, made apart), a field.
const DROPPED = new Set(["script", "style", "template", "noscript", "iframe", "frame", "frameset", "object", "embed", "applet", "svg", "math", "canvas", "video", "audio", "source", "track", "input", "select", "textarea", "option", "datalist", "link", "meta", "base", "head", "title", "map", "area", "param", "dialog", "colgroup", "col", "wbr"]);
// A tag of the same sense: the one portable HTML has.
const SAME = { b: "strong", i: "em", del: "s", strike: "s", ins: "u", kbd: "code", samp: "code", tt: "code", var: "em", listing: "pre", xmp: "pre", plaintext: "pre", tfoot: "tbody", menu: "ul", dir: "ul" };
// What is a line in bold, and what a paragraph, of their own.
const HEADED = new Set(["summary", "dt", "legend"]);
const PARAGRAPHS = new Set(["figcaption", "dd", "caption"]);
// The kit's yellow mark (<mark>'s, which no class says).
const MARK = COLORS.find(({ name }) => name === "yellow").mark[0];
// The kit's looks by class: a color's words, a mark on words (inline), a block's fill.
const TEXT_COLOR = Object.fromEntries(COLORS.map(({ name, text }) => [`doc-text-${name}`, text[0]]));
const MARKED = Object.fromEntries(COLORS.map(({ name, mark }) => [`doc-highlight-${name}`, mark[0]]));
const FILLED = Object.fromEntries(COLORS.map(({ name, fill }) => [`doc-highlight-${name}`, fill[0]]));
const ALIGNED = { "doc-align-center": "center", "doc-align-right": "right" };
const INLINE_LOOK = new Set(["span", "a", "strong", "em", "u", "s", "code", "sub", "sup"]);

const FORMULA = /^\s*\\\(([\s\S]*)\\\)\s*$/;
const FORMULA_BLOCK = /^\s*\\\[([\s\S]*)\\\]\s*$/;
// Where a picture to come stands.
export const REF = /^gallery-(image|chart):(\d+)$/;
// Characters of Chinese and Japanese, and their punctuation: a soft line break between two of them is none.
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\u3000-\u303f\uff00-\uffef]/u;
const ZERO_WIDTH = /[\u200b\ufeff]/g;
// The marks of our own a dialect's step reads, and those only this module reads (taken off by htmlOf).
const OWN_MARKS = ["data-footnotes", "data-rich-props"];

/** Whether `host` (a URL's hostname) is this machine's. */
function localHost(host) {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return !name || name === "localhost" || name.endsWith(".localhost") || /^127\./.test(name) || name === "0.0.0.0" || name === "::1" || name === "::" || /^::ffff:(?:127\.|7f[0-9a-f]{2}:|0:0$)/.test(name) || /^0x7f/i.test(name) || /^\d+$/.test(name);
}

/** The address a link keeps (a web page of another machine, mailto:), or null: its words alone. */
export function keptLink(href) {
  const written = String(href ?? "").trim();
  const bare = written.replace(/[\u0000-\u0020\u007f]/g, "");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(bare)?.[1]?.toLowerCase();
  if (scheme === "mailto") return /^mailto:[^\s<>"]+$/i.test(written) ? written : null;
  if (scheme !== "http" && scheme !== "https") return null;
  let url;
  try {
    url = new URL(written); // (the URL parser takes a tab or a line break in it out, as a browser does)
  } catch {
    return null;
  }
  if (url.username || url.password || localHost(url.hostname) || /\/~fp-|\/__gallery(?:\/|$)/i.test(url.pathname)) return null;
  return /\s|"/.test(written) ? url.href : written;
}

// A style attribute's declarations portable HTML keeps.
function keptStyle(style) {
  const kept = [];
  for (const part of String(style ?? "").split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    const name = part.slice(0, at).trim().toLowerCase();
    const value = part.slice(at + 1).trim();
    if (STYLES.test(name) && value && value.length <= 120 && !/url\(|expression|javascript:|image|[\\<>@{}]|\/\*/i.test(value)) kept.push(`${name}:${value}`);
  }
  return kept;
}

// `element` made one of tag `tag` (its children and attributes moved over).
function renamed(element, tag) {
  const made = element.ownerDocument.createElement(tag);
  for (const { name, value } of [...element.attributes]) made.setAttribute(name, value);
  made.append(...element.childNodes);
  element.replaceWith(made);
  return made;
}
// `element` taken out, what it holds left in its place.
function unwrapped(element) {
  element.replaceWith(...element.childNodes);
}
// What `element` holds put in a <strong>.
function bolded(element) {
  const strong = element.ownerDocument.createElement("strong");
  strong.append(...element.childNodes);
  element.append(strong);
}

/** The ids the Word dialect keeps: a heading's, a footnote's. */
const KEPT_ID = /^(?:h|fn)-\d+$/;

/**
 * `html` (what the writers wrote) as portable HTML: { root (a template's content, to read: plain.mjs), refs }. `refs`, the pictures
 * to come so far (a chart's the page reading put there), which each picture found adds to; `dialect` "clipboard" or "word";
 * `lang`: the page's language (the words a link of this computer's with no name of its own is said by: addressName);
 * `noteNumber(label)`: the number of a footnote (null: none known, its label shown).
 */
export function normalized(html, { document = globalThis.document, refs = [], dialect = "clipboard", lang = "", noteNumber = () => null } = {}) {
  const template = document.createElement("template");
  template.innerHTML = html ?? "";
  const root = template.content;
  const word = dialect === "word";

  // What says what it is by a class, or by a mark of the page's, said plainly first.
  for (const element of root.querySelectorAll("[hidden], .doc-md-more, .doc-link-mention-icon, script, style, template, noscript")) element.remove();
  // A Markdown file's HTML comments (amid words, a block of them, one in an HTML block's preview: a vault's page shows them faint,
  // render.mjs) are no part of what it reads: written nowhere, as GitHub's page and Obsidian's reading view show none.
  for (const element of root.querySelectorAll(MARKDOWN_COMMENT)) element.remove();
  for (const reference of root.querySelectorAll(FOOTNOTE_REFERENCE)) {
    const label = reference.getAttribute("data-md-fn") ?? "";
    const number = noteNumber(label);
    const sup = document.createElement("sup");
    if (number === null || number === undefined) sup.textContent = label;
    else {
      const link = document.createElement("a");
      link.setAttribute("href", `#fn-${number}`);
      link.textContent = String(number);
      sup.append(link);
    }
    reference.replaceWith(sup);
  }
  for (const atom of root.querySelectorAll(`.${MARKDOWN_ATOM}`)) atom.replaceWith(atom.textContent);
  for (const chip of root.querySelectorAll("a.doc-link-mention")) {
    const title = (chip.querySelector(".doc-link-mention-title") ?? chip).textContent.replace(/\s+/g, " ").trim();
    chip.replaceChildren(title);
  }
  for (const formula of root.querySelectorAll(".doc-math-inline, .doc-math-block")) {
    const block = formula.matches(".doc-math-block");
    const tex = (block ? FORMULA_BLOCK : FORMULA).exec(formula.textContent)?.[1]?.trim();
    if (tex === undefined) {
      formula.replaceWith(formula.textContent);
      continue;
    }
    if (!tex) {
      formula.remove();
      continue;
    }
    const made = document.createElement(block ? "div" : "span");
    made.setAttribute("data-latex", tex);
    made.textContent = block ? `$$${tex}$$` : `$${tex}$`;
    formula.replaceWith(made);
  }
  for (const element of root.querySelectorAll("[class]")) {
    const styles = [];
    const inline = INLINE_LOOK.has(element.localName);
    for (const name of element.classList) {
      if (TEXT_COLOR[name]) styles.push(`color:${TEXT_COLOR[name]}`);
      else if (MARKED[name]) styles.push(`background-color:${inline ? MARKED[name] : FILLED[name]}`);
      else if (ALIGNED[name]) styles.push(`text-align:${ALIGNED[name]}`);
      else if (name === "doc-note") styles.push("font-size:0.875em");
      else if (name === "doc-bold" && !element.querySelector(":scope > strong:only-child")) bolded(element);
    }
    if (styles.length) element.setAttribute("style", [...keptStyle(element.getAttribute("style")), ...styles].join(";"));
  }

  // Each element made one portable HTML has, from the inside out.
  const clean = (parent) => {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === 8 || node.nodeType === 7) {
        node.remove();
        continue;
      }
      if (node.nodeType !== 1) continue;
      let element = node;
      let tag = element.localName;
      if (DROPPED.has(tag) || (tag === "button" && !element.textContent.trim())) {
        element.remove();
        continue;
      }
      if (tag === "mark") {
        element = renamed(element, "span");
        element.setAttribute("style", [...keptStyle(element.getAttribute("style")), `background-color:${MARK}`].join(";"));
        tag = "span";
      } else if (tag === "center") {
        element = renamed(element, "div");
        element.setAttribute("style", [...keptStyle(element.getAttribute("style")), "text-align:center"].join(";"));
        tag = "div";
      } else if (SAME[tag]) {
        element = renamed(element, SAME[tag]);
        tag = element.localName;
      } else if (HEADED.has(tag)) {
        element = renamed(element, "p");
        bolded(element);
        tag = "p";
      } else if (tag === "caption") {
        // A table's caption a paragraph before it.
        const table = element.closest("table");
        const made = renamed(element, "p");
        if (table) table.before(made);
        clean(made);
        cleanAttributes(made, "p");
        continue;
      } else if (PARAGRAPHS.has(tag)) {
        element = renamed(element, "p");
        tag = "p";
      } else if (tag === "section" && element.hasAttribute("data-footnotes")) {
        // The footnotes' area: kept a section.
      } else if (!TAGS.has(tag) && BLOCK_LEVEL.has(tag)) {
        element = renamed(element, "div");
        tag = "div";
      } else if (tag === "section") {
        element = renamed(element, "div");
        tag = "div";
      }
      clean(element);
      if (!TAGS.has(tag)) {
        unwrapped(element);
        continue;
      }
      cleanAttributes(element, tag);
    }
  };
  const cleanAttributes = (element, tag) => {
    const own = new Set(ATTRIBUTES[tag] ?? []);
    for (const { name, value } of [...element.attributes]) {
      if (name === "style") {
        const kept = keptStyle(value);
        if (kept.length) element.setAttribute("style", kept.join(";"));
        else element.removeAttribute("style");
      } else if (name === "id" && word && KEPT_ID.test(value) && (/^h[1-6]$/.test(tag) || tag === "li")) {
        // A heading's or a footnote's place, which the Word dialect links to.
      } else if (OWN_MARKS.includes(name) && (tag === "section" || tag === "table")) {
        // Read by plain.mjs, taken off by htmlOf.
      } else if (!own.has(name)) element.removeAttribute(name);
    }
    if (tag === "ol" && element.hasAttribute("start") && !/^\d{1,9}$/.test(element.getAttribute("start"))) element.removeAttribute("start");
    if (tag === "li" && element.hasAttribute("data-task") && !/^(?:done|open)$/.test(element.getAttribute("data-task"))) element.removeAttribute("data-task");
    for (const span of ["colspan", "rowspan"]) {
      if (element.hasAttribute(span) && !(/^\d{1,4}$/.test(element.getAttribute(span)) && Number(element.getAttribute(span)) >= 2)) element.removeAttribute(span);
    }
    if (tag === "img") {
      for (const size of ["width", "height"]) if (element.hasAttribute(size) && !/^\d{1,5}$/.test(element.getAttribute(size))) element.removeAttribute(size);
      const src = element.getAttribute("src") ?? "";
      if (!REF.test(src)) {
        if (!src.trim() || /^\s*(?:javascript|vbscript):/i.test(src)) {
          element.remove();
          return;
        }
        const name = decodedName(src);
        // A picture of no words of its own is called by its address's last part (the image's writer: src.split("/").pop()), and that
        // of a Windows path is all of it, of a served address a file id, of a data: address its bytes: its file's name instead.
        const words = element.getAttribute("alt") ?? "";
        const alt = words && (words === src || words === src.split("/").pop() || /^(?:[a-z]:[\\/]|\\\\|\/~|\/__gallery\/|file:|data:)/i.test(words.trim())) ? name : words;
        if (alt !== words) element.setAttribute("alt", alt);
        // (An embed of Obsidian's, a Markdown page's picture block: looked for as Obsidian looks, materialize.mjs.)
        const wiki = element.hasAttribute("data-md-wiki") ? { wiki: true } : {};
        element.setAttribute("src", `gallery-image:${refs.push({ kind: "image", src, alt, name, ...wiki }) - 1}`);
      }
      if (!element.hasAttribute("alt")) element.setAttribute("alt", "");
    }
    if (tag === "a") {
      const href = element.getAttribute("href") ?? "";
      const kept = href.startsWith("#") ? (word && /^#(?:h|fn)-\d+$/.test(href) ? href : null) : keptLink(href);
      if (kept === null) {
        // Its words alone; a footnote's reference in the clipboard's dialect [N]; words that are an address (its own, or one of this
        // computer's: an embed of no caption, a bookmark of no title) the name of what it links to instead.
        if (href.startsWith("#fn-") && element.parentElement?.localName === "sup") element.textContent = `[${element.textContent}]`;
        else if (!href.startsWith("#") && saysAddress(element.textContent, href)) element.textContent = addressName(href, lang);
        unwrapped(element);
        return;
      }
      element.setAttribute("href", kept);
    }
    if (tag === "span" && element.attributes.length === 0) unwrapped(element);
  };
  clean(root);

  // A link within the page to a place it no longer has: its words.
  if (word) {
    const ids = new Set([...root.querySelectorAll("[id]")].map((element) => element.id));
    for (const link of root.querySelectorAll('a[href^="#"]')) if (!ids.has(link.getAttribute("href").slice(1))) unwrapped(link);
  }
  spaced(root);
  // An empty paragraph, an empty heading or item of a list says nothing (one holding a picture or a line break does).
  for (const element of root.querySelectorAll("p, h1, h2, h3, h4, h5, h6")) {
    if (!element.textContent.trim() && !element.querySelector("img, br")) element.remove();
  }
  return { root, refs };
}

// A file's name, from its address: the last part of its path (a Windows path's too: no folder of this computer's said), the
// file a page's address serves (its query's src: never the route's own last part, a document's file id), none of a data:
// address (its bytes), none longer than 200 characters.
export function decodedName(src) {
  const written = String(src ?? "").trim();
  if (/^data:/i.test(written)) return "";
  const asked = /[?&]src=([^&#]*)/.exec(written)?.[1];
  const read = (text) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  const path = asked !== undefined ? read(asked.replace(/\+/g, " ")) : read(written.replace(/[?#].*$/, ""));
  const last = path.split(/[\\/]/).pop() ?? "";
  return [...last].length > 200 ? "" : last;
}

// Words that say where a link went: a path of a disk's or a network share's, a page of Gallery's server, a file: or data: address
// (as a picture's alt is read above), or an address of the web.
const PATH_WORDS = /^(?:[a-z]:[\\/]|\\\\|\/~|\/__gallery\/|file:|data:)/i;
const bareAddress = (text) => text.trim().replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\//i, "").replace(/\/+$/, "").toLowerCase();
/**
 * Whether `words` (a link's, one that is none now: its words stay) say the address `href` it went to, or another of this computer's
 * (normalize.mjs's head: links): written as it is, with no scheme or no slash at its end, a path, or an http address keptLink would
 * not keep. A link's own words (另一篇文档, 本机服务) are none.
 */
function saysAddress(words, href) {
  const said = String(words ?? "").replace(/\s+/g, " ").trim();
  if (!said) return false;
  if (bareAddress(said) === bareAddress(href) || PATH_WORDS.test(said)) return true;
  return /^(?:https?:)?\/\//i.test(said) && keptLink(said.startsWith("//") ? `http:${said}` : said) === null;
}
/**
 * What a link of no words of its own (saysAddress) is said by: the name of the file or page it went to (decodedName: its path's last
 * part), or, where it has none (or that is its host, or a file id of Gallery's: /~fp-…), what it is in the page's language `lang`:
 * 网页 (an http address's), 链接 (any other's).
 */
function addressName(href, lang = "") {
  const name = decodedName(href);
  let host = "";
  try {
    host = new URL(href).host.toLowerCase();
  } catch {
    host = "";
  }
  if (name && name.toLowerCase() !== host && !/^~|^[a-z][a-z0-9+.-]*:/i.test(name)) return name;
  const english = /^en(?:-|$)/i.test(lang);
  if (/^\s*(?:https?:)?\/\//i.test(href)) return english ? "Web page" : "网页";
  return english ? "Link" : "链接";
}

// The blocks white space is gathered in.
const BLOCKS = "p, h1, h2, h3, h4, h5, h6, li, td, th, blockquote, div, section, pre, ul, ol, table, tr, thead, tbody";

/** `root`'s words as portable HTML has them (the module's head: words). */
function spaced(root) {
  const document = root.ownerDocument;
  const walker = document.createTreeWalker(root, 4);
  const texts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement?.closest("pre")) texts.push(node);
  // Each text's block, looked up once (its words change below, its place does not until the end).
  const blocks = texts.map((node) => node.parentElement?.closest(BLOCKS) ?? null);
  // The character next to text node texts[index] in its block, before it (step -1) or after it (step 1): "" for none.
  const beside = (index, step) => {
    const block = blocks[index];
    for (let at = index + step; at >= 0 && at < texts.length; at += step) {
      if (blocks[at] !== block) return "";
      const data = texts[at].data.replace(ZERO_WIDTH, "");
      if (data) return step < 0 ? [...data].pop() : [...data][0];
    }
    return "";
  };
  const originals = texts.map((node) => node.data);
  texts.forEach((node, index) => {
    const whole = originals[index].replace(ZERO_WIDTH, "");
    node.data = whole.replace(/[ \t\n\r\f]+/g, (run, offset) => {
      if (!/[\n\r]/.test(run)) return " ";
      const before = offset > 0 ? [...whole.slice(Math.max(0, offset - 2), offset)].pop() : beside(index, -1);
      const after = offset + run.length < whole.length ? [...whole.slice(offset + run.length, offset + run.length + 2)][0] : beside(index, 1);
      return before && after && CJK.test(before) && CJK.test(after) ? "" : " ";
    });
  });
  // White space at a block's edges none, and one space where two meet.
  texts.forEach((node, index) => {
    const last = texts[index - 1];
    const first = !last || blocks[index - 1] !== blocks[index] || hasBlockBetween(last, node);
    if (first) node.data = node.data.replace(/^ +/, "");
    else if (/ $/.test(last.data) && /^ /.test(node.data)) node.data = node.data.slice(1);
  });
  for (let index = texts.length - 1, after = -1; index >= 0; index--) {
    const node = texts[index];
    if (after < 0 || blocks[after] !== blocks[index] || hasBlockBetween(node, texts[after])) node.data = node.data.replace(/ +$/, "");
    if (node.data) after = index;
  }
  for (const node of texts) if (!node.data) node.remove();
}

// Whether a line break, a picture or a block stands between text nodes `a` and `b` (`b` after `a`, in the same block): the nodes
// from one to the other walked in turn. (Never a Range: jsdom keeps each one made and walks them all at every change of a
// text, so that 1,000 paragraphs took 14 s.)
const BETWEEN = new Set(["br", "img", "p", "div", "li", "ul", "ol", "table", "pre", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"]);
function hasBlockBetween(a, b) {
  for (let node = a; node;) {
    let next = node.firstChild;
    for (let up = node; !next && up; up = up.parentNode) next = up.nextSibling;
    if (!next || next === b) return false;
    if (next.nodeType === 1 && BETWEEN.has(next.localName)) return true;
    node = next;
  }
  return false;
}

/** Portable HTML `root` (normalized()'s) as text: the marks only this module reads taken off. */
export function htmlOf(root) {
  for (const element of root.querySelectorAll(OWN_MARKS.map((name) => `[${name}]`).join(", "))) for (const name of OWN_MARKS) element.removeAttribute(name);
  const holder = root.ownerDocument.createElement("div");
  holder.append(root.cloneNode(true));
  return holder.innerHTML;
}

import { defaultTreeAdapter, parseFragment } from "parse5";
import { escapeAttribute, escapeText } from "../../shared/escape.mjs";
import { foldedText, parseTree } from "./parse.mjs";

// Markdown words that are not a file, as safe HTML to read (MF-10, docs/folders.md "Reading long words"): a JSONL's long
// string, read in the data viewer's panel. The words are read as the Markdown files are (parse.mjs: CommonMark, GFM, the
// $ formulas), and a piece of HTML is built from the syntax tree by hand: each node of a short list of kinds becomes an
// element of a short list, every word and value escaped again (escape.mjs), never the parser's HTML and never a regular
// expression over the markup. What the words write as HTML is read by parse5 as a browser reads it and built again by the
// same hand to the same short list (the Markdown view's sanitizeHtml keeps more, for a file's page: a relative address, a
// <div>, a title; none of that here): the dangerous gone with all they hold, any other element taken away and its words
// kept, no attribute but the four below. Amid words, a tag is read with the words after it only when it is a format kept
// inline and closed among them; any other is taken away alone, its tag and nothing more (many, below). A block of HTML is
// read as what a <div> holds, the tags GFM's tagfilter names words in it, and a block that would show none of the words it
// holds shows its source as code; a line that starts with the tag of an element dropped opens none: its line is words, the
// tag amid them (blocks, below). A link is kept when it is http, https or mailto, a picture when it is http or
// https, either address of at most 4,000 characters (the page's own rule): any other address (javascript:, data:, a
// relative or protocol-relative one, one that names nothing here) leaves the words, the picture's alt. The page does not
// take this HTML as it comes either: it builds its own elements from what it knows (src/editor/page/data-view/long-text.mjs).
// Deterministic. It can be slow on words made to be (a reference link's quadratic corners): the server runs it in a worker
// it ends after a time (src/server/long-text.mjs). Its size is counted as it is made (MF-10's review: a reference to a long
// address written thousands of times built hundreds of millions of characters before a check at the end saw them): what is
// held is never past the most a text may make, so a text that would make more is refused before it is built. So are the
// elements parse5 builds of the words' HTML, counted as it builds them (MF-10's second look: 4,000 <b> of their own attributes
// and then <p> after <p> had it build tens of millions again, each <p> all the open formats anew, before anything here counted;
// the worker's heap, the one other bound, is the process's when it was started with --max-old-space-size).

const LINK = /^(?:https?:\/\/|mailto:)/i;
const PICTURE = /^https?:\/\//i;
// A control character in an address (a tab or a line break written inside "java\tscript:" is dropped by a browser).
const CONTROLS = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(31) + String.fromCharCode(127) + "]");
const ADDRESS_MOST = 4000;
const DEEPEST = 40;
const NODES_MOST = 200_000;
/** The most characters of HTML one text makes: OUT_MOST at most, and no more than OUT_TIMES its own length and OUT_BASE. */
export const OUT_MOST = 2_000_000;
export const OUT_TIMES = 20;
export const OUT_BASE = 20_000;
/** The most HTML text `markdown` may make (above). */
export const outMost = (markdown) => Math.min(OUT_MOST, String(markdown ?? "").length * OUT_TIMES + OUT_BASE);

const addressOf = (url, pattern) => {
  const address = String(url ?? "").trim();
  return address && address.length <= ADDRESS_MOST && !CONTROLS.test(address) && pattern.test(address) ? address : null;
};
const linkOf = (url) => addressOf(url, LINK);
const pictureOf = (url) => addressOf(url, PICTURE);
const plain = (node) => (typeof node.value === "string" ? node.value : (node.children ?? []).map(plain).join(""));

// ---------- the HTML the words write, built again to the snippet's list ----------
const HTML = "http://www.w3.org/1999/xhtml";
// Each element kept, by the name it is written as, and the one it becomes (the six plain formats of words as the snippet
// writes them).
const KEPT = { p: "p", h1: "h1", h2: "h2", h3: "h3", h4: "h4", h5: "h5", h6: "h6", ul: "ul", ol: "ol", li: "li", blockquote: "blockquote", pre: "pre", code: "code", em: "em", strong: "strong", s: "s", a: "a", br: "br", hr: "hr", table: "table", thead: "thead", tbody: "tbody", tr: "tr", th: "th", td: "td", img: "img", sup: "sup", sub: "sub", b: "strong", i: "em", del: "s", strike: "s", kbd: "code" };
// Amid a paragraph's words: what a browser would not move out of it.
const INLINE = new Set(["a", "br", "code", "em", "strong", "s", "img", "sup", "sub"]);
const VOID = new Set(["br", "hr", "img"]);
// Gone with all they hold (their words are code or markup, never words to read).
const DROPPED = new Set(["script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "button", "select", "textarea", "option", "base", "meta", "link", "title", "head", "template", "noscript", "noembed", "noframes", "svg", "math", "canvas", "audio", "video", "source", "track", "portal", "dialog", "xmp", "plaintext", "param", "slot", "datalist", "map", "area"]);
// In a table, what is no part of it goes whole (its words would stand in the table where a browser moves them out of it).
const TABLE_PARTS = new Set(["table", "thead", "tbody", "tr"]);
// Amid words, the tags read together with the words between them: those of a format kept inline that hold something (b, i,
// em, strong, s, del, strike, a, code, kbd, sup, sub), each with its closing tag among the same words.
const PAIRED = new Set(Object.keys(KEPT).filter((name) => INLINE.has(KEPT[name]) && !VOID.has(KEPT[name])));
const attributeOf = (node, name) => node.attrs?.find((entry) => entry.name === name)?.value ?? null;
// A piece of HTML amid words (the parser writes each tag as a piece of its own): { name (lower case), closing, empty (written
// `<x/>`) }, or null (a comment, a declaration, an instruction). Named as a browser reads it: <image> is an <img>, and </br> a
// <br> (MF-10's third look: both were taken away whole, the picture and the line break with them).
const tagOf = (piece) => {
  const found = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(piece);
  if (!found) return null;
  const name = found[2].toLowerCase();
  return { name: name === "image" ? "img" : name, closing: found[1] === "/" && name !== "br", empty: /\/>$/.test(piece) };
};

// ---------- blocks of HTML ----------
// A block is read as what a <div> holds (parse5's own context, a <template>, reads a <tr>, a <td> or a <col> as a table's:
// `<col> sets a column; more words` lost its words, `<tr> is a row; it holds <td> cells.` showed ` cells. is a row; it holds`,
// MF-10's third look). The tags GFM's tagfilter names, whose element reads every character after it as its own until its
// closing tag (and <noscript>, which parse5 reads so too), are words in a block: their "<" escaped before parse5 reads it, as
// GitHub shows them, so that the words after one are not dropped with it.
const BLOCK = defaultTreeAdapter.createElement("div", HTML, []);
const FILTERED = /<(?=\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext|noscript)(?:[\t\n\f\r />]|$))/gi;
// What opens a block. CommonMark opens one at a line that starts with <script>, <style> or <textarea> (to the line of its
// closing tag, else to the end of the text, and it breaks the paragraph before it off), with <form>, <title>, <iframe>,
// <option>, <dialog>… (to the next blank line), and with any other tag alone on its line; a dropped element there took every
// word after it with it, the rest of the paragraph or of the text (MF-10's third look: `To add a multi-line field:\n<textarea>
// is the element you want…` showed its first line alone). Here a line that starts with the tag of an element DROPPED
// (opening or closing) opens none: it is words, the tag amid them taken away alone as anywhere amid words (many). Every other
// is micromark's own construct, run unchanged (htmlFlow: taken from the parser's list, where it stays disabled by its name).
const LESS = 60;
const htmlFlowOf = (context) => [context.parser.constructs.flow[LESS]].flat().find((construct) => construct?.name === "htmlFlow");
const letter = (code) => code !== null && ((code >= 65 && code <= 90) || (code >= 97 && code <= 122));
// At a "<": a tag of DROPPED's, "<" or "</", its name and then a space, a line's end, the text's end, "/" or ">".
const droppedTag = {
  partial: true,
  tokenize(effects, ok, nok) {
    let name = "";
    const more = (code) => {
      if (name.length < 12 && (letter(code) || (name && ((code >= 48 && code <= 57) || code === 45)))) {
        name += String.fromCharCode(code).toLowerCase();
        effects.consume(code);
        return more;
      }
      if (!DROPPED.has(name) || !(code === null || code < 0 || code === 32 || code === 47 || code === 62)) return nok(code);
      effects.exit("htmlFlowData");
      return ok(code);
    };
    const slash = (code) => {
      if (code !== 47) return more(code);
      effects.consume(code);
      return more;
    };
    return (code) => {
      effects.enter("htmlFlowData");
      effects.consume(code);
      return slash;
    };
  },
};
const blocks = {
  disable: { null: ["htmlFlow"] },
  flow: {
    [LESS]: {
      name: "snippetHtmlFlow",
      concrete: true,
      tokenize(effects, ok, nok) {
        const html = htmlFlowOf(this).tokenize.call(this, effects, ok, nok);
        return (code) => effects.check(droppedTag, nok, html)(code);
      },
      resolveTo: (events, context) => htmlFlowOf(context).resolveTo(events, context),
    },
  },
};
// The pieces of `list` that open a PAIRED tag closed among the same words: their index -> the index of the closing piece, each
// closing tag with the nearest open one of its name before it (as render.mjs pairs them: sanitize.mjs closingsOf, in one pass).
function pairsOf(list) {
  const pairs = new Map();
  const open = new Map(); // name -> the indexes of its tags not yet closed
  list.forEach((child, at) => {
    if (child.type !== "html") return;
    const tag = tagOf(child.value);
    if (!tag || !PAIRED.has(tag.name)) return;
    if (!open.has(tag.name)) open.set(tag.name, []);
    if (!tag.closing) {
      if (!tag.empty) open.get(tag.name).push(at);
    } else if (open.get(tag.name).length) pairs.set(open.get(tag.name).pop(), at);
  });
  return pairs;
}
// The words of a parse5 node, nested however deep (no recursion: a piece nested past the stack is still words).
function wordsOf(node) {
  let words = "";
  const stack = [node];
  while (stack.length) {
    const each = stack.pop();
    if (each.nodeName === "#text") words += each.value;
    else if (each.tagName && each.namespaceURI === HTML && !DROPPED.has(each.tagName)) for (let at = (each.childNodes?.length ?? 0) - 1; at >= 0; at--) stack.push(each.childNodes[at]);
  }
  return words;
}
// Whether a parse5 node holds words anywhere (a dropped element's and a template's too, a comment's never).
function holdsWords(node) {
  const stack = [node];
  while (stack.length) {
    const each = stack.pop();
    if (each.nodeName === "#text") {
      if (/\S/.test(each.value)) return true;
    } else if (each.nodeName !== "#comment") {
      for (const child of each.childNodes ?? []) stack.push(child);
      if (each.content) stack.push(each.content);
    }
  }
  return false;
}

/**
 * `markdown` (words) as { html }: the elements p h1-h6 ul ol li blockquote pre code em strong s a br hr table thead
 * tbody tr th td img sup sub, no attribute but a link's href (http, https, mailto) and a picture's src (http, https) and
 * alt, an ordered list's start. Throws when the words are past what it takes: more HTML than `outMost(markdown)`
 * ("too much markup", counted as it is made), more than NODES_MOST nodes ("too many nodes"); nested past the stack, a
 * RangeError.
 */
export function snippetHtml(markdown) {
  const source = String(markdown ?? "");
  const most = outMost(source);
  const tree = parseTree(foldedText(source), [blocks]);
  const definitions = new Map();
  let nodes = 0;
  let shown = 0; // the words and pictures made of the HTML the words write (a block that makes none shows its source)
  // The characters of HTML made and held (made, not yet part of a parent that is done): checked as each node is done, so
  // that no parent joins more than `most` of its children's and no part is built past it.
  let held = 0;
  const count = () => {
    if (++nodes > NODES_MOST) throw new Error("too many nodes");
  };
  const done = (before, html) => {
    held = before + html.length;
    if (held > most) throw new Error("too much markup");
    return html;
  };
  const collect = (node) => {
    if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
    for (const child of node.children ?? []) collect(child);
  };
  collect(tree);
  // The elements parse5 builds, counted as it builds them (the formats a browser opens again for each new block among them
  // made 4,000 open <b> and 25,000 <p> a hundred million elements before the walk below saw one).
  let built = 0;
  const treeAdapter = {
    ...defaultTreeAdapter,
    createElement(...args) {
      if (++built > NODES_MOST) throw new Error("too many nodes");
      return defaultTreeAdapter.createElement(...args);
    },
  };

  // HTML the words write (a block of it, or a paragraph's words with the pieces of HTML among them), read as what a <div>
  // holds and built again.
  const fragmentOf = (html) => parseFragment(BLOCK, html.replace(FILTERED, "&lt;"), { treeAdapter });
  function raw(html, { inline, links }) {
    return rawNodes(fragmentOf(html).childNodes, { inline, links, table: false }, 0);
  }
  // A block of HTML: built again, or, when that shows no words and no picture of the words it holds (all of them in elements
  // dropped: a <div> of a <form>, a <button>, an <svg>'s text), its source as code, as Gallery's page of a Markdown file shows
  // a block that shows nothing (render.mjs), so that no words go in silence. A block of no words (a comment, a closing tag
  // alone, an empty element) shows nothing.
  function block(html, links) {
    const fragment = fragmentOf(html);
    const before = shown;
    const out = rawNodes(fragment.childNodes, { inline: false, links, table: false }, 0);
    return shown > before || !holdsWords(fragment) ? out : `<pre><code>${escapeText(html)}</code></pre>`;
  }
  function rawNodes(list, context, depth) {
    let out = "";
    for (const node of list) {
      if (node.nodeName === "#text") {
        if (/\S/.test(node.value)) shown++;
        out += escapeText(node.value);
        continue;
      }
      if (!node.tagName || node.namespaceURI !== HTML || DROPPED.has(node.tagName)) continue; // a comment, a doctype, the dangerous
      count();
      if (depth > DEEPEST) {
        const words = wordsOf(node);
        if (/\S/.test(words)) shown++;
        out += escapeText(words);
        continue;
      }
      const written = KEPT[node.tagName];
      const kept = written !== undefined && (!context.inline || INLINE.has(written)) && (context.links || written !== "a");
      if (written === "img") {
        const address = kept ? pictureOf(attributeOf(node, "src")) : null;
        const alt = attributeOf(node, "alt") ?? "";
        if (address || (!context.table && /\S/.test(alt))) shown++;
        if (address) out += `<img src="${escapeAttribute(address)}" alt="${escapeAttribute(alt)}">`;
        else if (!context.table) out += escapeText(alt);
        continue;
      }
      const href = kept && written === "a" ? linkOf(attributeOf(node, "href")) : null;
      if (!kept || (written === "a" && !href)) {
        if (context.table) continue;
        out += rawNodes(node.childNodes ?? [], { ...context, table: false }, depth + 1);
        continue;
      }
      let attributes = "";
      if (href) attributes = ` href="${escapeAttribute(href)}"`;
      else if (written === "ol") {
        const start = Number(attributeOf(node, "start"));
        if (Number.isInteger(start) && start > 1 && start < 1_000_000) attributes = ` start="${start}"`;
      }
      out += `<${written}${attributes}>`;
      if (VOID.has(written)) continue;
      out += rawNodes(node.childNodes ?? [], { inline: context.inline, links: context.links && written !== "a", table: TABLE_PARTS.has(written) }, depth + 1);
      out += `</${written}>`;
    }
    return out;
  }

  // A piece of HTML amid words read alone: a picture or a line break built again, any other taken away (the words after it,
  // if it would have held them, stay words).
  const alone = (piece, link) => {
    const tag = tagOf(piece);
    return tag && !tag.closing && (KEPT[tag.name] === "img" || KEPT[tag.name] === "br") ? raw(piece, { inline: true, links: !link }) : "";
  };
  // Children `children` as HTML. Amid words, the parser writes each tag as a piece of its own: a format kept inline whose
  // closing tag is among the same words (PAIRED, pairsOf) is read together with the words between them (`H<sub>2</sub>O` is a
  // piece `<sub>`, the words, a piece `</sub>`: apart, the <sub> would be empty), the words made first, then the whole read and
  // built again; a picture or a line break is read alone; every other piece is taken away alone, the tag and nothing after it
  // (MF-10's second look: read with the words, a <form>, <button>, <title>, <script> or <svg> left open in a sentence, as prose
  // about HTML writes them, took every word after it in the paragraph away with it, and a <td> moved them about).
  function many(children, depth, inline, link) {
    const list = children ?? [];
    if (!inline || !list.some((child) => child.type === "html")) return list.map((child) => one(child, depth, inline, link)).join("");
    const before = held;
    const pairs = pairsOf(list);
    const ends = []; // the closing pieces of the formats open here, the innermost last (each inside the one before it)
    let joined = "";
    let paired = false;
    for (let at = 0; at < list.length; at++) {
      const child = list[at];
      if (child.type !== "html") {
        joined += one(child, depth, inline, link);
        continue;
      }
      count();
      if (ends.length && at === ends[ends.length - 1]) {
        ends.pop();
        joined += child.value;
      } else if (pairs.has(at) && (!ends.length || pairs.get(at) < ends[ends.length - 1])) {
        ends.push(pairs.get(at));
        paired = true;
        joined += child.value;
      } else joined += done(held, alone(child.value, link));
    }
    return done(before, paired ? raw(joined, { inline: true, links: !link }) : joined);
  }
  function one(node, depth, inline = false, link = false) {
    count();
    const before = held;
    return done(before, made(node, depth, inline, link));
  }
  function made(node, depth, inline, link) {
    if (depth > DEEPEST) return escapeText(plain(node)); // nested past what is drawn: its words, flat
    const kids = (as = inline) => many(node.children, depth + 1, as, link);
    switch (node.type) {
      case "root": return kids(false);
      case "paragraph": return `<p>${kids(true)}</p>`;
      case "heading": return `<h${Math.min(6, Math.max(1, node.depth))}>${kids(true)}</h${Math.min(6, Math.max(1, node.depth))}>`;
      case "text": return escapeText(node.value);
      case "emphasis": return `<em>${kids(true)}</em>`;
      case "strong": return `<strong>${kids(true)}</strong>`;
      case "delete": return `<s>${kids(true)}</s>`;
      case "inlineCode": return `<code>${escapeText(node.value)}</code>`;
      case "inlineMath": return `<code>${escapeText(node.value)}</code>`;
      case "break": return "<br>";
      case "code":
      case "math":
      case "yaml":
      case "toml": return `<pre><code>${escapeText(node.value)}</code></pre>`;
      case "blockquote": return `<blockquote>${kids(false)}</blockquote>`;
      case "list": {
        const start = node.ordered && Number.isInteger(node.start) && node.start > 1 && node.start < 1_000_000 ? ` start="${node.start}"` : "";
        return node.ordered ? `<ol${start}>${kids(false)}</ol>` : `<ul>${kids(false)}</ul>`;
      }
      case "listItem": {
        // A task's box stands at the start of its first words; a tight item's paragraph is its words, a loose one's a paragraph.
        const box = node.checked === true ? "☑ " : node.checked === false ? "☐ " : "";
        const parts = (node.children ?? []).map((child, at) => {
          const lead = at === 0 ? box : "";
          if (child.type !== "paragraph") return `${lead}${one(child, depth + 1, false, link)}`;
          const words = `${lead}${many(child.children, depth + 2, true, link)}`;
          return node.spread === false ? words : `<p>${words}</p>`;
        });
        return `<li>${parts.join("")}</li>`;
      }
      case "thematicBreak": return "<hr>";
      case "link": {
        const address = link ? null : linkOf(node.url);
        return address ? `<a href="${escapeAttribute(address)}">${many(node.children, depth + 1, true, true)}</a>` : kids(true);
      }
      case "linkReference": {
        const address = link ? null : linkOf(definitions.get(node.identifier)?.url);
        if (address) return `<a href="${escapeAttribute(address)}">${many(node.children, depth + 1, true, true)}</a>`;
        return definitions.has(node.identifier) ? kids(true) : `[${kids(true)}]${node.referenceType === "full" ? `[${escapeText(node.label ?? "")}]` : ""}`;
      }
      case "image":
      case "imageReference": {
        const address = pictureOf(node.type === "image" ? node.url : definitions.get(node.identifier)?.url);
        const alt = escapeAttribute(node.alt ?? "");
        return address ? `<img src="${escapeAttribute(address)}" alt="${alt}">` : escapeText(node.alt ?? "");
      }
      case "definition": return "";
      case "footnoteReference": return `<sup>[${escapeText(node.label ?? node.identifier ?? "")}]</sup>`;
      case "footnoteDefinition": return `<p><sup>[${escapeText(node.label ?? node.identifier ?? "")}]</sup></p>${kids(false)}`;
      case "table": {
        const [head, ...body] = node.children ?? [];
        const row = (each, tag) => `<tr>${(each.children ?? []).map((cell) => `<${tag}>${many(cell.children, depth + 2, true, link)}</${tag}>`).join("")}</tr>`;
        return `<table>${head ? `<thead>${row(head, "th")}</thead>` : ""}${body.length ? `<tbody>${body.map((each) => row(each, "td")).join("")}</tbody>` : ""}</table>`;
      }
      case "html": return inline ? raw(node.value, { inline, links: !link }) : block(node.value, !link);
      default: return node.children ? kids() : escapeText(plain(node));
    }
  }
  return { html: one(tree, 0) };
}

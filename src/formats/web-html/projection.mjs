import { parseFragment, serialize, serializeOuter, defaultTreeAdapter } from "parse5";
import { ATTRIBUTES_MOST, CLONES_MOST, DEPTH_MOST, guardedParse } from "../../shared/guarded-parse.mjs";
import { PRESCAN_BYTES, UTF8_LABELS, charsetOfContent, label, pageCharsets, prescanCharsets } from "../../shared/page-charset.mjs";
import { galleryInterpretation } from "../registry.mjs";

// The editing projection of a plain web page (docs/folders.md "Plain HTML"): what a page's words are edited on, made in
// memory from the text of the version the reader confirmed, never written anywhere, the file untouched. Pure: no disk, no
// HTTP, no policy (the address, the headers, the CSP, the frame and the edit bridge are MF-5b's).
//
// What it is: the page parsed by parse5 as a browser parses it (scripting on, as in a frame allowed to run scripts: a
// <noscript>'s content is raw text there), with what would run, reach the network or leave the page taken out, then
// written again as HTML (`html`); and the table of its text nodes (`texts`), each by its ordinal, the place it has among the
// text nodes of the projection's DOM counted in document order (the rule the edit bridge counts by: COUNTED below), with
// the hash of its text (textHash) and whether its words can be written back into the file, and where (`range`, places of
// the file's text), or why not (`reason`, a code of REFUSALS). The edit itself is put.mjs's: it reads the page again
// through readPage, the same function, never through what a frame sent back.
//
// Taken out of the projection (an element replaced by an empty comment, so that the text on either side stays two text
// nodes as in the file; an attribute dropped):
//   - every <script>, of any namespace (SVG's too) and any type (a JSON data block included: no script is left to read it);
//   - every attribute named on… (an event handler), and every attribute whose value is a script address: javascript: or
//     vbscript: as a browser reads it (ASCII tab, LF and CR anywhere taken out, C0 controls and spaces at either end, any
//     case; parse5 has already decoded the entities, so &#106;avascript: and java&Tab;script: are caught). Every attribute,
//     not a list of the ones that hold addresses: a script address in a title is no loss, one missed in an address is;
//   - every <meta>, of any namespace (MF-5b's review, its third): an http-equiv refresh navigates the frame away (the edit
//     bridge with it), a content-security-policy is added to Gallery's and could stop the bridge, a set-cookie, an
//     x-dns-prefetch-control, an origin-trial; a name=referrer would send the projection's capability address on as a
//     referrer past the answer's no-referrer; the rest (a charset: the projection is served as UTF-8; a viewport, a
//     color-scheme) are nothing a frame being edited needs: one rule, none kept;
//   - <base>, of any namespace (would send the projection's addresses elsewhere);
//   - <object>, <embed>, <applet> with what they hold (a plug-in or another document; their fallback is not the page's text);
//   - <link> but an HTML style sheet's (rel of stylesheet, and alternate at most), of any namespace: Chrome preconnects for an
//     SVG's or a MathML's <link rel=preconnect> as for an HTML one (MF-5b's review, its third), and preconnect and
//     dns-prefetch reach the network past any CSP (docs/folders.md "Restricted is the network shut as far as a page's policy
//     reaches"), prefetch, prerender, preload and modulepreload fetch or run, import was a script, manifest, icon and the
//     rest are nothing to a frame being edited;
//   - <portal> and <fencedframe> (another page); of <iframe> and <frame> their src and srcdoc, in any namespace (srcdoc is a
//     whole page in an attribute; an <iframe> in an <svg> loads nothing in Chrome, its src is dropped all the same, so that
//     no check need know where it stands; the box stays, empty, so that the page keeps its layout);
//   - SVG's animation elements (<animate>, <set>, <animateMotion>, <animateTransform>, <animateColor>): they write any
//     attribute of their target while the page runs (an href set to javascript:, the classic way past a scan of what is
//     written), which no look at the static attributes sees;
//   - the attributes action and formaction (where a form sends), ping (a request at a click), nonce (Gallery's own is the
//     only one that counts in a projection), contenteditable (the projection stays the text its table was made of: its
//     words are edited in the bridge's fields, never in the page) and interestfor (an element of the page's shown on hover
//     as a popover, over the bridge's card in the top layer: MF-5b's review, its fifth);
//   - a link's address: the href of an HTML <a> or <area>, of an SVG <a> (or its xlink:href) and of any MathML element (Firefox
//     follows MathML 3's), written as data-gallery-href (MF-5b's review, its fourth: Chrome preconnects to a link's host as it is pressed, past any CSP and
//     any preventDefault, and a link's words are pressed to edit them). Its words and the table as they were; the
//     bridge draws such a link as a browser draws one (its color, its underline: an author's a:link no longer matches).
// The same in a <template>'s content (a declarative shadow root renders it). What stays: the page's own style sheets and
// style attributes, its pictures and fonts (a CSS has no script; what it loads is the CSP's), its forms and links (the
// sandbox submits nothing; a link has no address left), its comments, its <noscript>, <template> and <iframe> boxes. Added: an empty comment right after a <template shadowrootmode> (a declarative shadow root): Chrome
// makes it the host's shadow root, never a child, and would join the texts on either side of it into one text node.
//
// parse5 parsing the projection must give the very tree it was written from (`stable`); a projection that reads back
// otherwise is not given at all (`html` null, the page `unstable`): what parse5 and Chrome read back otherwise is where
// the cleaning saw one tree and a browser builds another (an <img onerror> that was a <style>'s text in a MathML
// <mglyph>, a nested <form>), so it is no projection to show. A <plaintext>, an attribute the parser could not have made,
// a nesting past DEPTH_MOST read back otherwise too.
//
// The table (COUNTED): the text nodes of the projection's DOM in document order, as a TreeWalker over the document sees
// them: never a <template>'s content (another document fragment), never what a <script> holds (after the cleaning, only
// the bridge's own) and never what a <select> holds (Chrome, 158 the one checked, parses a <select>'s content by the rules
// of the customizable select, parse5 8 by the older ones). The two trees differ inside a <select>, and past it once it holds a
// start tag the older rules drop (any but <option>, <optgroup>, <hr>, <script>, <template>: Chrome keeps a <style> or an
// <xmp> there and reads what follows as its raw text) or has no end tag: every text from such a <select> on is refused
// (`select`). Of the projection's own <select>s, written from parse5's tree, nothing is left that the two read otherwise.
//
// What parse5 is never asked to parse (the page refused, { ok: false }), by the bounds of ../../shared/guarded-parse.mjs,
// aborted as soon as it is seen: a tag with more than ATTRIBUTES_MOST attributes (counted by parse5's tokenizer itself as it
// reads them: it looks for each name among the ones before it, 20,000 on one tag are 1.5 s; crowdedTag below sees most such
// pages before they are parsed), more than DEPTH_MOST elements open at once (each start tag looks down the open elements
// for a <p> to close: 100,000 <div>s nested are two minutes; Chrome stops nesting at 512, so such a page is no tree parse5
// shares with it anyway) or more than CLONES_MOST elements the parser makes again of formatting left open (<p><font>x, a
// font of each size: the elements of a 300 KB page run to millions). The tree's own insertions and the merging of a
// <body>'s attributes are made linear. Bounds of the work no ordinary page comes near; a time limit on the parse itself
// (a worker) is the host's (MF-5b).
//
// A text node edits (`editable`) when all of these hold, else `reason` says which did not:
//   - the page is UTF-8 and says no other encoding (a <meta charset> or content-type of another, without a byte-order mark
//     that would win over it: `charset`; read both ways a browser may find one, the HTML standard's prescan of the first
//     1024 bytes, which sees a <meta> in a script's string or a <noscript> too, and every <meta> of the parsed page, which
//     sees one further on), is no larger than EDIT_MOST bytes, declares no Gallery format and nests no deeper than
//     DEPTH_MOST (`page`: the page's reason for every one of its texts);
//   - its source does not start after a <select> Chrome and parse5 read otherwise (`select`, above);
//   - it is no text of an element whose words are not the page's: a <style>, <noscript>, <textarea>, <xmp>, <iframe>,
//     <noembed>, <noframes>, <plaintext> (`context`), the <title> (`title`: edited as the title), SVG or MathML (`foreign`);
//   - no element around it has an attribute written twice (`attributes`: the parser kept the first, the file says both);
//   - the parser read it from one place of the file that holds nothing but its words: it has a source location (`parser`
//     when not: a node the parser made), the source there has no tag, comment or other markup in it (`markup`: words the
//     parser joined across a tag it dropped, or moved out of a table to before it), and that source read as a browser
//     reads it (CRLF and CR as LF, character references decoded, the newline right after <pre> or <listing> dropped) is
//     its text (`parser` when not). Character references are allowed in a text that edits: an edit that touches one is
//     refused (put.mjs, `entity`), one elsewhere in the same text is kept as written.

const HTML = "http://www.w3.org/1999/xhtml";
const SVG = "http://www.w3.org/2000/svg";
const MATHML = "http://www.w3.org/1998/Math/MathML";

/** The most bytes of a page whose words edit (the registry's 2,000,000 of the history and the edit limits, the same number). */
export const EDIT_MOST = 2_000_000;
/** The deepest nesting, the most attributes on one tag and the most elements made again of a page that is parsed: ../../shared/guarded-parse.mjs. */
export { ATTRIBUTES_MOST, CLONES_MOST, DEPTH_MOST };

/** Why a page or a text of it is not written (the codes a refusal carries; put.mjs adds its own). */
export const REFUSALS = Object.freeze({
  encoding: "its bytes are not UTF-8: Gallery writes no text into it",
  charset: "the page says another encoding (a <meta> charset), which a browser reads it by",
  large: `larger than ${EDIT_MOST} bytes: shown, not edited`,
  interpretation: "it declares a Gallery format (gallery:format): it is no plain page",
  deep: `nested deeper than ${DEPTH_MOST} elements: a browser builds it otherwise`,
  costly: `parsing it is far more work than its size asks (a tag with more than ${ATTRIBUTES_MOST} attributes, more than ${CLONES_MOST} elements made again of formatting left open): shown, not edited`,
  unstable: "the projection reads back otherwise in a browser's parse than it was written: no projection is shown",
  select: "after a <select> that holds another tag or has no end tag, which Chrome reads by the customizable select's rules",
  context: "a text whose words are not the page's (a style sheet, a <noscript>, a <textarea>, a frame's or raw text)",
  title: "the page's <title>: edited as the title",
  foreign: "a text of SVG or MathML",
  attributes: "an element around it has an attribute written twice",
  parser: "a text the parser made or moved: the file holds it nowhere as one run of words",
  markup: "the source of the text holds a tag or other markup (words the parser joined across it)",
  // A picture's or a link's (MF-11: the elements' tables, below).
  srcset: "a picture with a srcset, or in a <picture> with a <source>: what shows is not its src alone",
  unaddressed: "no src (a picture) or href (a link) written: nothing to change",
  scripted: "its address is a script's (javascript:): the editing projection took it out",
  projected: "a link with a data-gallery-href of its own, which the editing projection shows in place of its href",
  remade: "one start tag the parser made into more than one element (a link left open, made again in a later paragraph or around a block): one address in the file for them all",
  based: "a picture of a page with a <base href>: its relative address is read from there, not from the page's folder",
});

/** The elements whose address edits (MF-11): an HTML <img>'s src, an HTML <a>'s href; their tables' kinds. */
export const ELEMENT_KINDS = Object.freeze({ image: Object.freeze({ tag: "img", name: "src" }), link: Object.freeze({ tag: "a", name: "href" }) });
/** The hash a table gives an element with no address (its src or link address none in the projection). */
export const NO_ADDRESS = "-";

/**
 * The hash of a text in the table (`texts[].hash`): its length in base 36, a dot, and the FNV-1a hash of its UTF-16 code units
 * as 8 hex digits. A check that the frame's DOM lines up with the table, never one of trust (put.mjs reads the file again and
 * holds the text to `before`). Self-contained (no name outside it), so that the edit bridge can carry it as written.
 */
export function textHash(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length.toString(36)}.${hash.toString(16).padStart(8, "0")}`;
}

// ---------- the cleaning ----------
const localName = (attr) => String(attr.name).toLowerCase();
const attrOf = (element, name) => element.attrs?.find((attr) => !attr.namespace && localName(attr) === name)?.value ?? null;

/** Whether `value` is a script address as a browser reads one (javascript: or vbscript:). */
export function scriptAddress(value) {
  // eslint-disable-next-line no-control-regex
  const read = String(value ?? "").replace(/[\t\n\r]/g, "").replace(/^[\u0000- ]+|[\u0000- ]+$/g, "").toLowerCase();
  return read.startsWith("javascript:") || read.startsWith("vbscript:");
}

const PLUGINS = new Set(["object", "embed", "applet"]);
const OTHER_PAGES = new Set(["portal", "fencedframe"]);
const ANIMATIONS = new Set(["animate", "set", "animatemotion", "animatetransform", "animatecolor"]);
const STYLE_RELS = new Set(["stylesheet", "alternate"]);
const FRAMES = new Set(["iframe", "frame"]);

/** What of element `element` the projection takes out whole (a word of the kind: script, plugin, base, meta, link, frame, animation), or null. */
export function removalOf(element) {
  const name = String(element.tagName ?? "").toLowerCase();
  if (name === "script") return "script";
  // A <meta>, a <base> and a <link> of any namespace (Chrome's preload scanner goes by the name alone: MF-5b's review, its third).
  if (name === "meta") return "meta";
  if (name === "base") return "base";
  if (name === "link") {
    if (element.namespaceURI !== HTML) return "link";
    const rels = String(attrOf(element, "rel") ?? "").toLowerCase().split(/[\t\n\f\r ]+/).filter(Boolean);
    return rels.includes("stylesheet") && rels.every((rel) => STYLE_RELS.has(rel)) ? null : "link";
  }
  if (element.namespaceURI === HTML) {
    if (PLUGINS.has(name)) return "plugin";
    if (OTHER_PAGES.has(name)) return "frame";
  }
  if (element.namespaceURI === SVG && ANIMATIONS.has(name)) return "animation";
  return null;
}

/** Whether the projection drops attribute `attr` of element `element` (a word of the kind: handler, url, frame, form, ping, nonce, editable, invoker), or null. */
export function attributeRemovalOf(element, attr) {
  const name = localName(attr);
  if (name.startsWith("on")) return "handler";
  if (scriptAddress(attr.value)) return "url";
  if (name === "srcdoc") return "frame";
  if (name === "src" && FRAMES.has(String(element.tagName ?? "").toLowerCase())) return "frame"; // in any namespace
  if (name === "action" || name === "formaction") return "form";
  if (name === "ping") return "ping";
  if (name === "nonce") return "nonce";
  if (name === "contenteditable") return "editable";
  if (name === "interestfor") return "invoker";
  return null;
}

const SVG_LINKS = new Set(["a"]);
const HTML_LINKS = new Set(["a", "area"]);
/** The name a link's address is written under in the projection (above): never an address a browser goes to, or preconnects to. */
export const LINK_ADDRESS = "data-gallery-href";
/** Whether attribute `attr` of element `element` is a link's address (an HTML <a>'s or <area>'s href, an SVG <a>'s href or xlink:href, any MathML element's href). */
export function linkAddressOf(element, attr) {
  const name = String(element.tagName ?? "").toLowerCase();
  if (localName(attr) !== "href") return false;
  if (element.namespaceURI === HTML) return !attr.namespace && HTML_LINKS.has(name);
  if (element.namespaceURI === SVG) return SVG_LINKS.has(name) && (!attr.namespace || attr.namespace === "http://www.w3.org/1999/xlink");
  // Any MathML element's (MathML 3: Firefox follows it as a link, MF-5b's recheck).
  if (element.namespaceURI === MATHML) return !attr.namespace;
  return false;
}

// ---------- walking a tree ----------
const childrenOf = (node) => node.childNodes ?? [];
const isElement = (node) => typeof node.tagName === "string";
const isText = (node) => node.nodeName === "#text";

/**
 * The text nodes of a parse5 tree `root` that the table counts, in document order (COUNTED above): never in a template's
 * content, a <script>, a <select> or, with `cleaned`, an element the projection takes out. Iterative (a page nests deep).
 */
export function countedTexts(root, { cleaned = true } = {}) {
  const out = [];
  const stack = [...childrenOf(root)].reverse();
  while (stack.length) {
    const node = stack.pop();
    if (isText(node)) {
      out.push(node);
      continue;
    }
    if (!isElement(node)) continue;
    const name = node.tagName.toLowerCase();
    if (name === "script" || (name === "select" && node.namespaceURI === HTML) || (cleaned && removalOf(node))) continue;
    for (let index = childrenOf(node).length - 1; index >= 0; index--) stack.push(node.childNodes[index]);
  }
  return out;
}

/**
 * The pictures and links of a parse5 tree `root` that the elements' tables count (MF-11), in document order: every HTML <img>
 * (`image`) and every HTML <a> (`link`) that countedTexts' walk passes (never in a template's content, a <script>, a <select>
 * or an element the projection takes out), each counted as the edit bridge counts them in the frame's DOM. Iterative.
 */
export function countedElements(root) {
  const out = { image: [], link: [] };
  const stack = [...childrenOf(root)].reverse();
  while (stack.length) {
    const node = stack.pop();
    if (!isElement(node)) continue;
    const name = node.tagName.toLowerCase();
    if (name === "script" || (name === "select" && node.namespaceURI === HTML) || removalOf(node)) continue;
    if (node.namespaceURI === HTML && name === "img") out.image.push(node);
    else if (node.namespaceURI === HTML && name === "a") out.link.push(node);
    for (let index = childrenOf(node).length - 1; index >= 0; index--) stack.push(node.childNodes[index]);
  }
  return out;
}

// What a text's ancestors say of it: an element whose words are not the page's (context), the <title>, foreign content.
const CONTEXTS = new Set(["style", "noscript", "textarea", "xmp", "iframe", "noembed", "noframes", "plaintext", "template", "script"]);
const contextOf = (element) => {
  if (element.namespaceURI === SVG || element.namespaceURI === MATHML) return "foreign";
  if (element.namespaceURI !== HTML) return null;
  if (element.tagName === "title") return "title";
  return CONTEXTS.has(element.tagName) ? "context" : null;
};

// ---------- the projection's HTML ----------
const REMOVED = (kind) => ({ nodeName: "#comment", data: ` gallery: ${kind} removed `, parentNode: null });
const SHADOW_GAP = () => ({ nodeName: "#comment", data: "", parentNode: null });
/** Whether `node` is a <template> that declares a shadow root (Chrome attaches it to its parent: never a child of it). */
const declaresShadowRoot = (node) => isElement(node) && node.namespaceURI === HTML && node.tagName === "template" && attrOf(node, "shadowrootmode") !== null;
// A tree adapter that reads a tree as its projection (the cleaning above) without changing it: what parse5's serializer
// writes. An element taken out is an empty comment of its kind; a declarative shadow root has an empty comment after it.
// Its text the tree's, but for the first text of a <pre>, <listing> or <textarea> that starts with a newline: one newline
// more, which the parser drops again (the HTML serializer's rule; parse5's leaves it out).
function projectionAdapter(counts) {
  const kept = new WeakMap();
  return {
    ...defaultTreeAdapter,
    getChildNodes(node) {
      if (kept.has(node)) return kept.get(node);
      const children = childrenOf(node);
      if (!children.some((child) => isElement(child) && (removalOf(child) || declaresShadowRoot(child)))) return children;
      const list = [];
      for (const child of children) {
        const kind = isElement(child) ? removalOf(child) : null;
        if (kind) {
          counts[kind] = (counts[kind] ?? 0) + 1;
          list.push(REMOVED(kind));
          continue;
        }
        list.push(child);
        if (declaresShadowRoot(child)) list.push(SHADOW_GAP());
      }
      kept.set(node, list);
      return list;
    },
    getAttrList(element) {
      const attrs = element.attrs ?? [];
      // A link's address written as LINK_ADDRESS (the first one: an SVG <a> with both, or one that has LINK_ADDRESS already, keeps one).
      let addressed = attrs.some((attr) => !attr.namespace && localName(attr) === LINK_ADDRESS);
      const list = [];
      for (const attr of attrs) {
        const kind = attributeRemovalOf(element, attr);
        if (kind) {
          counts[kind] = (counts[kind] ?? 0) + 1;
          continue;
        }
        if (linkAddressOf(element, attr)) {
          counts.href = (counts.href ?? 0) + 1;
          if (!addressed) list.push({ name: LINK_ADDRESS, value: attr.value });
          addressed = true;
          continue;
        }
        list.push(attr);
      }
      return list;
    },
    getTextNodeContent(node) {
      const parent = node.parentNode;
      if (parent && parent.namespaceURI === HTML && ["pre", "listing", "textarea"].includes(parent.tagName) && parent.childNodes[0] === node && node.value.startsWith("\n")) return `\n${node.value}`;
      return node.value;
    },
  };
}

// A doctype as written to keep the document's mode (parse5's serializer writes its name alone, which turns a page in quirks
// mode by its public identifier into one in no-quirks mode, and a <p> before a <table> another tree): the file's own doctype
// where the page's source is given (a doctype the tokenizer read as forcing quirks, <!DOCTYPE html PUBLIC> or one with an
// identifier unquoted, keeps that), else one made of its name and identifiers.
const quoted = (value) => (value.includes('"') ? `'${value}'` : `"${value}"`);
const doctypeOf = (node) => `<!DOCTYPE ${node.name ?? ""}${node.publicId ? ` PUBLIC ${quoted(node.publicId)}${node.systemId ? ` ${quoted(node.systemId)}` : ""}` : node.systemId ? ` SYSTEM ${quoted(node.systemId)}` : ""}>`;

// The start tag of element `node` as the serializer writes it (`treeAdapter`'s): its outer HTML with no children, its end tag taken off.
const startTagOf = (node, treeAdapter) => {
  const bare = serializeOuter(node, { treeAdapter: { ...treeAdapter, getChildNodes: (each) => (each === node ? [] : treeAdapter.getChildNodes(each)) } });
  return bare.slice(0, bare.length - `</${node.tagName}>`.length);
};
const isHtmlElement = (node, name) => isElement(node) && node.namespaceURI === HTML && node.tagName === name;

/**
 * The HTML of a parse5 document `document` as its projection (cleaned, its doctype as written: `source`'s, the text it was
 * parsed from, where given), and how many of each kind were taken out (`counts`). `marks`: given, its `head` set to the place
 * of the HTML right after the <head>'s start tag (where the edit bridge goes, before anything of the page: MF-5b's review, its
 * first), null for none; the HTML the same either way.
 */
export function projectionHtml(document, counts = {}, source = null, marks = null) {
  const treeAdapter = projectionAdapter(counts);
  if (marks) marks.head = null;
  let html = "";
  for (const node of treeAdapter.getChildNodes(document)) {
    if (node.nodeName === "#documentType") html += source !== null && node.sourceCodeLocation ? source.slice(node.sourceCodeLocation.startOffset, node.sourceCodeLocation.endOffset) : doctypeOf(node);
    else if (marks && marks.head === null && isHtmlElement(node, "html")) {
      // The <html> written a child at a time, its <head> a start tag, then its children: the same HTML as serializeOuter's.
      html += startTagOf(node, treeAdapter);
      for (const child of treeAdapter.getChildNodes(node)) {
        if (marks.head === null && isHtmlElement(child, "head")) {
          html += startTagOf(child, treeAdapter);
          marks.head = html.length;
          html += `${serialize(child, { treeAdapter })}</head>`;
        } else html += serializeOuter(child, { treeAdapter });
      }
      html += "</html>";
    } else html += serializeOuter(node, { treeAdapter });
  }
  return html;
}

// ---------- comparing two trees ----------
/**
 * Whether two parse5 trees are the same document: their mode, doctype, and every node in order (its kind, name, namespace,
 * attributes with their namespaces and prefixes, text, comment, a template's content). `childrenOfA`, `attrsOfA`: how tree a
 * is read (its projection's adapter: the cleaned tree). Iterative. Returns null when they are, else where they first differ.
 */
export function treeDifference(a, b, { childrenOfA = childrenOf, attrsOfA = (node) => node.attrs ?? [] } = {}) {
  if ((a.mode ?? null) !== (b.mode ?? null)) return `mode ${a.mode} / ${b.mode}`;
  const stack = [[a, b, "#document"]];
  while (stack.length) {
    const [x, y, where] = stack.pop();
    const left = childrenOfA(x);
    const right = childrenOf(y);
    if (left.length !== right.length) return `${where}: ${left.length} / ${right.length} children`;
    for (let index = left.length - 1; index >= 0; index--) {
      const p = left[index];
      const q = right[index];
      const at = `${where}>${p.nodeName}[${index}]`;
      if (p.nodeName !== q.nodeName) return `${at}: ${p.nodeName} / ${q.nodeName}`;
      if (p.nodeName === "#text" && p.value !== q.value) return `${at}: ${JSON.stringify(p.value.slice(0, 40))} / ${JSON.stringify(q.value.slice(0, 40))}`;
      if (p.nodeName === "#comment" && p.data !== q.data) return `${at}: the comment`;
      if (p.nodeName === "#documentType" && (p.name !== q.name || p.publicId !== q.publicId || p.systemId !== q.systemId)) return `${at}: the doctype`;
      if (isElement(p)) {
        if (p.tagName !== q.tagName || p.namespaceURI !== q.namespaceURI) return `${at}: ${p.tagName} / ${q.tagName}`;
        const pa = attrsOfA(p);
        const qa = q.attrs ?? [];
        if (pa.length !== qa.length || pa.some((attr, i) => attr.name !== qa[i].name || attr.value !== qa[i].value || (attr.namespace ?? null) !== (qa[i].namespace ?? null) || (attr.prefix ?? null) !== (qa[i].prefix ?? null))) return `${at}: its attributes`;
        if (p.content || q.content) {
          if (!p.content || !q.content) return `${at}: a template's content`;
          stack.push([p.content, q.content, `${at}/content`]);
        }
        stack.push([p, q, at]);
      }
    }
  }
  return null;
}

// ---------- a text's source ----------
// A character reference as the tokenizer may read it from an & on: the & and #, then letters and digits, then a semicolon.
// Longer than the reference may be (&notanentity; reads as ¬ and "anentity;"): what it covers is decoded as one piece, by
// parse5 itself, alone (nothing that follows it can extend it: the letters and the semicolon it could take are in it).
const REFERENCE = /&#?[0-9A-Za-z]*;?/y;
const decoded = new Map();
const decodeReference = (source) => {
  if (!decoded.has(source)) {
    if (decoded.size > 4096) decoded.clear();
    decoded.set(source, childrenOf(parseFragment(source)).map((node) => node.value ?? "").join(""));
  }
  return decoded.get(source);
};
const plainText = (source) => source.replace(/\r\n?/g, "\n");

/**
 * The pieces of the source of a text node: `text` the file's text, [`start`, `end`) the node's source (places of `text`),
 * `value` its text, `rcdata` (a <title>'s: a < is a word there). Returns { pieces: [{ kind: "text" | "reference" | "dropped",
 * from, to (of `text`), at, length (of `value`) }] } or { reason: "markup" | "parser" }. A "text" piece is the words as written
 * (a CRLF or CR one LF of `value`), a "reference" a character reference and what it decodes to, a "dropped" the newline right
 * after a <pre> or <listing> (`dropsNewline`) that the parser takes out.
 */
export function piecesOf(text, start, end, value, { rcdata = false, dropsNewline = false } = {}) {
  if (!rcdata && /<[A-Za-z/!?]/.test(text.slice(start, end))) return { reason: "markup" };
  const read = (from, first = []) => {
    const pieces = [...first];
    let at = 0;
    let index = from;
    let run = from;
    const flush = (to) => {
      if (to > run) {
        const words = plainText(text.slice(run, to));
        pieces.push({ kind: "text", from: run, to, at, length: words.length });
        at += words.length;
      }
    };
    while (index < end) {
      if (text.charCodeAt(index) === 38 /* & */) {
        REFERENCE.lastIndex = index;
        const reference = REFERENCE.exec(text)[0];
        if (index + reference.length > end) return null; // a reference cut by the node's end: no run of its words
        if (/^&#?[0-9A-Za-z]/.test(reference) || reference === "&#") {
          flush(index);
          const words = decodeReference(reference);
          pieces.push({ kind: "reference", from: index, to: index + reference.length, at, length: words.length, source: reference });
          at += words.length;
          index += reference.length;
          run = index;
          continue;
        }
      }
      index += 1;
    }
    flush(end);
    let made = "";
    for (const piece of pieces) made += piece.kind === "text" ? plainText(text.slice(piece.from, piece.to)) : piece.kind === "reference" ? decodeReference(piece.source) : "";
    return made === value ? pieces : null;
  };
  const pieces = read(start);
  if (pieces) return { pieces };
  // The newline right after <pre> or <listing>, dropped by the parser and still in the node's source (parse5 places a run of
  // white space that starts with it from the newline on): read past it, a piece of no words.
  const newline = dropsNewline ? /^(?:\r\n?|\n)/.exec(text.slice(start, Math.min(end, start + 2))) : null;
  const past = newline ? read(start + newline[0].length, [{ kind: "dropped", from: start, to: start + newline[0].length, at: 0, length: 0 }]) : null;
  return past ? { pieces: past } : { reason: "parser" };
}

// A character reference as an attribute's value reads it (MF-11): the tokenizer's rule there differs from a text's (a named
// one with no semicolon followed by "=" or a letter or digit is no reference: ?a=1&copy=2 keeps its "&copy"). Decoded by parse5
// in a value of its own, with the "=" that follows it where one does (a letter or digit cannot follow: REFERENCE took them).
const decodedInValue = new Map();
const decodeInValue = (source, next) => {
  const key = next === "=" ? `${source}=` : source;
  if (!decodedInValue.has(key)) {
    if (decodedInValue.size > 4096) decodedInValue.clear();
    const element = childrenOf(parseFragment(`<a x="${key}">`)).find(isElement);
    const value = element?.attrs?.[0]?.value ?? null;
    decodedInValue.set(key, value === null ? null : next === "=" ? value.slice(0, -1) : value);
  }
  return decodedInValue.get(key);
};

/**
 * The pieces of an attribute value's source (MF-11; piecesOf's for a text): `text` the file's text, [`start`, `end`) the value's
 * source within its quotes (or unquoted), `value` the attribute's value (parse5's). { pieces } as piecesOf's ("text" and
 * "reference"; CRLF and CR one LF), or { reason: "parser" } when the source does not read as the value.
 */
export function attributePieces(text, start, end, value) {
  const pieces = [];
  let at = 0;
  let index = start;
  let run = start;
  const flush = (to) => {
    if (to > run) {
      const words = plainText(text.slice(run, to));
      pieces.push({ kind: "text", from: run, to, at, length: words.length });
      at += words.length;
    }
  };
  while (index < end) {
    if (text.charCodeAt(index) === 38 /* & */) {
      REFERENCE.lastIndex = index;
      const reference = REFERENCE.exec(text)[0];
      if (index + reference.length > end) return { reason: "parser" };
      if (/^&#?[0-9A-Za-z]/.test(reference) || reference === "&#") {
        flush(index);
        const words = decodeInValue(reference, index + reference.length < end ? text[index + reference.length] : "");
        if (words === null) return { reason: "parser" };
        pieces.push({ kind: "reference", from: index, to: index + reference.length, at, length: words.length, source: reference, words });
        at += words.length;
        index += reference.length;
        run = index;
        continue;
      }
    }
    index += 1;
  }
  flush(end);
  let made = "";
  for (const piece of pieces) made += piece.kind === "text" ? plainText(text.slice(piece.from, piece.to)) : piece.words;
  return made === value ? { pieces } : { reason: "parser" };
}

// An attribute's source after its name (MF-11): white space, then "=" and a value (quoted, or not), or nothing (a bare one).
const ATTRIBUTE_REST = /^[\t\n\f\r ]*(?:=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]+)))?$/;

/**
 * Where an attribute's value is in the file (MF-11): `text` the file's text, `location` parse5's of the attribute ({ startOffset,
 * endOffset } of the text after the byte-order mark), `bom` (0 or 1), `name` its name. { nameEnd, from, to (the value's source,
 * within its quotes), quote ('"', "'", "" for an unquoted value, null for a bare attribute: no "=") } as places of `text`, or null
 * when the source does not read as one attribute of that name.
 */
export function attributePlace(text, location, bom, name) {
  if (!location) return null;
  const start = location.startOffset + bom;
  const end = location.endOffset + bom;
  const nameEnd = start + name.length;
  if (nameEnd > end || text.slice(start, nameEnd).replace(/[A-Z]/g, (letter) => letter.toLowerCase()) !== name) return null;
  const rest = ATTRIBUTE_REST.exec(text.slice(nameEnd, end));
  if (!rest) return null;
  if (rest[1] === undefined && rest[2] === undefined && rest[3] === undefined) return { nameEnd, from: nameEnd, to: nameEnd, quote: null };
  const quote = rest[1] !== undefined ? '"' : rest[2] !== undefined ? "'" : "";
  const raw = rest[1] ?? rest[2] ?? rest[3];
  const to = quote ? end - 1 : end;
  return { nameEnd, from: to - raw.length, to, quote };
}

// ---------- the encoding a page says ----------
// Read from its bytes by ../../shared/page-charset.mjs (pageCharsets: the preview's reading too); the <meta> elements of its
// tree besides (declaredCharsets: one past what a browser's prescan reads, a body's, refused all the same, on the safe side).
export { PRESCAN_BYTES, charsetOfContent, prescanCharsets };

/** The encodings the <meta> elements of parse5 document `document` say (labels as written, trimmed and in lower case). */
export function declaredCharsets(document) {
  const labels = [];
  const stack = [document];
  while (stack.length) {
    const node = stack.pop();
    if (isElement(node) && node.namespaceURI === HTML && node.tagName === "meta") {
      const charset = attrOf(node, "charset");
      if (charset !== null) labels.push(label(charset));
      else if (String(attrOf(node, "http-equiv") ?? "").trim().toLowerCase() === "content-type") {
        const found = charsetOfContent(attrOf(node, "content"));
        if (found !== null) labels.push(found);
      }
    }
    for (const child of childrenOf(node)) stack.push(child); // never push(...children): a page has hundreds of thousands
    if (node.content) stack.push(node.content);
  }
  return labels;
}

// ---------- what parse5 is never asked to parse ----------
const SPACE_CODE = (code) => code === 9 || code === 10 || code === 12 || code === 13 || code === 32;
const NAME_END = (code) => SPACE_CODE(code) || code === 47 || code === 62; // white space, / or >

/**
 * Whether a tag of text `text` has more than ATTRIBUTES_MOST attributes: a scan by the tokenizer's rules for a tag (its
 * name, then attributes, a value quoted or not, up to the >), passing over comments and CDATA in an <svg> or <math>, in one
 * pass. Near the tokenizer, not it: a quick look before a page is parsed, never what decides a text, nor the bound itself
 * (parse5's tokenizer counts each tag's attributes as it reads them: ../../shared/guarded-parse.mjs). The raw text of a
 * <script>, <style>, <textarea> and the like is scanned as markup too, and a <plaintext> is no end of the scan (MF-5b, from
 * MF-5a's review): parse5 drops those tags in a <select> or a <frameset>; words of a script that read as a tag count, on the
 * safe side. A quote, a comment, a CDATA section or a bogus comment never closed in the rest of the text is no end of the
 * scan either (MF-5b's review, its eighth: `<script>var s = "<a b='";</script>` ended it, and the crowded tag after it was
 * parsed until the worker's time ran out): the scan goes on right after its opening, so that what the tokenizer reads past
 * a quote or a "<!--" of a script's words is scanned (where the tokenizer did read one, nothing after it is a tag anyway).
 * Linear: a search for a mark that stands nowhere further on fails at once (`find`), one that does is followed by the scan
 * from right after what it found; a comment's end of either kind is told by where each one's last stands (`lastOf`) and then
 * found by one walk over its "--" (never two searches of which the nearer is taken: one search past the other's place to the
 * text's end at every comment was quadratic, MF-5b's recheck, its seventh, a 600 KB page of comments and one "--!>" 8 s).
 */
export function crowdedTag(text) {
  const n = text.length;
  const lasts = new Map();
  const lastOf = (mark) => {
    if (!lasts.has(mark)) lasts.set(mark, text.lastIndexOf(mark));
    return lasts.get(mark);
  };
  const find = (mark, from) => (from > lastOf(mark) ? -1 : text.indexOf(mark, from));
  let foreign = 0;
  let index = 0;
  while (index < n) {
    const lt = text.indexOf("<", index);
    if (lt < 0) return false;
    const next = text.charCodeAt(lt + 1);
    if (next === 33 /* ! */) {
      if (text.startsWith("<!--", lt)) {
        let end = -1;
        if (text.startsWith("<!-->", lt)) end = lt + 5;
        else if (text.startsWith("<!--->", lt)) end = lt + 6;
        else if (lt + 4 > Math.max(lastOf("-->"), lastOf("--!>"))) end = lt + 4; // never closed: scanned on after it
        for (let from = lt + 4; end < 0; ) {
          const dashes = text.indexOf("--", from);
          if (text.charCodeAt(dashes + 2) === 62) end = dashes + 3;
          else if (text.startsWith("!>", dashes + 2)) end = dashes + 4;
          else from = dashes + 1;
        }
        index = end;
        continue;
      }
      if (foreign && text.startsWith("<![CDATA[", lt)) {
        const close = find("]]>", lt + 9);
        index = close < 0 ? lt + 9 : close + 3;
        continue;
      }
    }
    const end = next === 47 /* / */;
    const nameStart = end ? lt + 2 : lt + 1;
    const first = text.charCodeAt(nameStart);
    const letter = (first >= 65 && first <= 90) || (first >= 97 && first <= 122);
    if (!letter) {
      if (next === 33 || next === 63 || end) {
        // a bogus comment (<!x>, <?pi>, </ >) to the next >; "</>" is nothing
        const gt = find(">", lt + 1);
        index = gt < 0 ? lt + 2 : gt + 1;
      } else index = lt + 1; // a < that is a word
      continue;
    }
    let at = nameStart;
    while (at < n && !NAME_END(text.charCodeAt(at))) at++;
    const name = text.slice(nameStart, at).toLowerCase();
    // the attributes, as the tokenizer reads them
    let count = 0;
    let closed = false;
    let selfClosing = false;
    let open = false; // a quote never closed: the scan goes on right after it
    while (at < n) {
      const code = text.charCodeAt(at);
      if (SPACE_CODE(code)) {
        at++;
        continue;
      }
      if (code === 47) {
        selfClosing = text.charCodeAt(at + 1) === 62;
        at++;
        continue;
      }
      if (code === 62) {
        at++;
        closed = true;
        break;
      }
      selfClosing = false;
      let after = at + 1; // the name: its first character may be "="
      while (after < n && !NAME_END(text.charCodeAt(after)) && text.charCodeAt(after) !== 61) after++;
      if (++count > ATTRIBUTES_MOST) return true;
      at = after;
      while (at < n && SPACE_CODE(text.charCodeAt(at))) at++;
      if (text.charCodeAt(at) !== 61) continue;
      at++;
      while (at < n && SPACE_CODE(text.charCodeAt(at))) at++;
      const quote = text.charCodeAt(at);
      if (quote === 34 || quote === 39) {
        const close = find(text[at], at + 1);
        if (close < 0) {
          open = true;
          at += 1;
          break;
        }
        at = close + 1;
      } else while (at < n && !SPACE_CODE(text.charCodeAt(at)) && text.charCodeAt(at) !== 62) at++;
    }
    if (open) {
      index = at;
      continue;
    }
    if (!closed) return false;
    index = at;
    if (end) {
      if (foreign && (name === "svg" || name === "math")) foreign -= 1;
      continue;
    }
    if (name === "svg" || name === "math") {
      if (!selfClosing) foreign += 1;
      continue;
    }
  }
  return false;
}

/**
 * Text `text` parsed by parse5 as a page (`options` parse5's: sourceCodeLocationInfo, onParseError) within the bounds of
 * ../../shared/guarded-parse.mjs (its tokenizer counting each tag's attributes, its tree adapter's depth, clones and linear
 * insertions), after crowdedTag's scan: its document, or { reason } (deep, costly) when parsing it is past them.
 */
export function parsePage(text, options = {}) {
  if (crowdedTag(text)) return { reason: "costly" };
  const parsed = guardedParse(text, options);
  return parsed.document ? { document: parsed.document } : { reason: parsed.reason };
}

// ---------- a <select> read otherwise ----------
const SELECT_KEEPS = new Set(["option", "optgroup", "hr", "script", "template"]);
const START_TAG = /<([A-Za-z][^\t\n\f\r />]*)/g;

/**
 * The first place of `source` (parsed into `document`: its offsets) from which Chrome may build another tree than parse5
 * by a <select>: the start of the first HTML <select> (a template's content's too) whose source, from its start tag to its
 * end tag, holds a start tag the older rules drop (any but SELECT_KEEPS: a <style> or <xmp> Chrome keeps, which then reads
 * what follows as raw text), or that has no end tag (parse5 closed it at an <input> or the end, Chrome by its own rules);
 * Infinity for none. A tag in a comment or an attribute value inside counts too: on the safe side.
 */
export function selectDivergence(document, source) {
  let first = Infinity;
  const stack = [document];
  while (stack.length) {
    const node = stack.pop();
    for (const child of childrenOf(node)) stack.push(child);
    if (node.content) stack.push(node.content);
    if (!isElement(node) || node.namespaceURI !== HTML || node.tagName !== "select") continue;
    const location = node.sourceCodeLocation;
    if (!location?.startTag || location.startTag.startOffset >= first) continue;
    if (!location.endTag) {
      first = location.startTag.startOffset;
      continue;
    }
    START_TAG.lastIndex = 0;
    for (const found of source.slice(location.startTag.endOffset, location.endTag.startOffset).matchAll(START_TAG)) {
      if (!SELECT_KEEPS.has(found[1].toLowerCase())) {
        first = location.startTag.startOffset;
        break;
      }
    }
  }
  return first;
}

// ---------- reading a page ----------
// Whether parse5 document `document` declares a Gallery format: a <meta name="gallery:format"> in its head. gallery-html's
// declaredFormat reads the same from a parse of the page's text up to its </head> or <body with parse5's plain tree adapter,
// which the bounds above do not hold (a page with neither is all parsed so); the head of the whole page's tree holds every
// <meta> that one's does, and those a parser puts back into it after </head>: on the safe side of it.
const declaresGallery = (document) => {
  const root = childrenOf(document).find((node) => isElement(node) && node.tagName === "html");
  const head = root ? childrenOf(root).find((node) => isElement(node) && node.tagName === "head") : null;
  return Boolean(head && childrenOf(head).some((node) => isElement(node) && node.namespaceURI === HTML && node.tagName === "meta" && String(attrOf(node, "name") ?? "").trim().toLowerCase() === "gallery:format"));
};
const STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

/**
 * Page `input` (its text, a string read strictly with its byte-order mark as U+FEFF; or its bytes, a Uint8Array) read for
 * editing: what projectPage shows and put.mjs writes by. Returns { ok: false, reason } for a page none of whose words edit
 * before it is read or as it is parsed (encoding, large, interpretation, deep and costly: parsePage's bounds), else { ok: true,
 * text, bom (0 or 1: where the page's text starts), document (parse5's tree of the page, with source locations; its offsets
 * are of text.slice(bom)), html (the projection; null when it does not read back as written), head (the place of `html`
 * right after its <head>'s start tag, or null), declared (whether it says its encoding: a BOM, a charset), mode, stable (and
 * `difference`, where the projection read back first differs when it is not), removed ({ [kind]: count }), page (the page's
 * own reason none of its texts edits, or null), texts: [{ ordinal, node,
 * value, hash, editable, reason?, range?: { start, end }, pieces? }], title: { node, element, value, editable, reason?, range?,
 * pieces? } | null }. The table and the title are the projection's (COUNTED, the cleaned tree's); ranges are places of `text`.
 */
export function readPage(input) {
  let text;
  let bytes;
  if (typeof input === "string") {
    text = input;
    if (typeof text.isWellFormed === "function" && !text.isWellFormed()) return { ok: false, reason: "encoding" };
    bytes = encoder.encode(text);
  } else {
    bytes = input;
    if (bytes.length > EDIT_MOST) return { ok: false, reason: "large" };
    try {
      text = STRICT.decode(input);
    } catch {
      return { ok: false, reason: "encoding" };
    }
  }
  if (bytes.length > EDIT_MOST) return { ok: false, reason: "large" };
  if (galleryInterpretation(text) !== null) return { ok: false, reason: "interpretation" };
  const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const body = bom ? text.slice(1) : text;
  const duplicates = [];
  const parsed = parsePage(body, { sourceCodeLocationInfo: true, onParseError: (error) => { if (error.code === "duplicate-attribute") duplicates.push(error.startOffset); } });
  if (parsed.reason) return { ok: false, reason: parsed.reason };
  const { document } = parsed;
  if (declaresGallery(document)) return { ok: false, reason: "interpretation" };

  // The page's own reason (each of its texts refused by it): an encoding it says, a nesting too deep.
  let page = null;
  // Its bytes' reading is the preview's (../../shared/page-charset.mjs): any label a browser may take from them, or a <meta> of
  // the tree, not UTF-8's: refused (MF-5b's recheck, its third: a <meta> Chrome reads and Gallery did not was written in UTF-8).
  const said = pageCharsets(bytes);
  const charsets = [...said.labels, ...declaredCharsets(document)];
  if (!bom && charsets.some((each) => !UTF8_LABELS.has(each))) page = "charset";
  // Whether it says its encoding where a browser reads it (a byte-order mark, an XML declaration, a <meta> of Chrome's prescan:
  // a body's past PRESCAN_BYTES no declaration, its fourth): one that does not is read as UTF-8 here and by Gallery's own
  // preview (its answer says so, by the same reading), as some other encoding by a server that says none (MF-5b's review, its
  // tenth: words of Chinese written into an all-ASCII page are garbled there; the edit bar says so).
  const declared = Boolean(bom) || said.declared;

  // Every element's state for its texts: its context, an attribute written twice around it, how deep it is.
  const elementsWithDuplicates = new Set();
  let unplaced = 0;
  if (duplicates.length) {
    const starts = [];
    const stack = [document];
    while (stack.length) {
      const node = stack.pop();
      if (isElement(node) && node.sourceCodeLocation?.startTag) starts.push(node);
      for (const child of childrenOf(node)) stack.push(child); // never push(...children): a page has hundreds of thousands
      if (node.content) stack.push(node.content);
    }
    // By their start tags' places, each duplicate's found by halving: start tags never overlap, but the elements the parser
    // made again of one (formatting reopened in a later paragraph) share its place, and each of them has the attribute twice.
    const startOf = (element) => element.sourceCodeLocation.startTag.startOffset;
    starts.sort((a, b) => startOf(a) - startOf(b));
    for (const offset of duplicates) {
      let low = 0;
      let high = starts.length - 1;
      let found = -1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if (startOf(starts[middle]) <= offset) {
          found = middle;
          low = middle + 1;
        } else high = middle - 1;
      }
      let placed = false;
      for (let index = found; index >= 0 && startOf(starts[index]) === startOf(starts[found]); index--) {
        if (offset < starts[index].sourceCodeLocation.startTag.endOffset) {
          elementsWithDuplicates.add(starts[index]);
          placed = true;
        }
      }
      if (!placed) unplaced += 1; // in a tag the parser dropped or merged (a second <body>): no element to pin it on, so the whole page
    }
  }
  const state = new Map(); // node -> { context, duplicate }: a text's, of the elements around it; an element's, of itself and them
  let deepest = 0;
  {
    const stack = [[document, null, false, 0]];
    while (stack.length) {
      const [node, context, duplicate, depth] = stack.pop();
      if (depth > deepest) deepest = depth;
      for (const child of childrenOf(node)) {
        if (isText(child)) state.set(child, { context, duplicate });
        else if (isElement(child)) {
          const own = contextOf(child);
          // foreign wins over a context inside it; a context found first stays (a <style> in an SVG is foreign either way)
          const next = context === "foreign" || own === "foreign" ? "foreign" : context ?? own;
          const doubled = duplicate || elementsWithDuplicates.has(child);
          state.set(child, { context: next, duplicate: doubled });
          stack.push([child, next, doubled, depth + 1]);
          if (child.content) stack.push([child.content, next ?? "context", doubled, depth + 1]);
        }
      }
    }
  }
  if (!page && deepest > DEPTH_MOST) page = "deep";
  if (!page && unplaced) page = "attributes";

  // The projection, and whether it reads back as it was written.
  const removed = {};
  const marks = { head: null };
  let html = null;
  let stable = false;
  let difference = null;
  if (deepest <= DEPTH_MOST) {
    try {
      html = projectionHtml(document, removed, body, marks);
      const again = parsePage(html);
      const adapter = projectionAdapter({});
      difference = again.reason ? `the projection: ${again.reason}` : treeDifference(document, again.document, { childrenOfA: (node) => adapter.getChildNodes(node), attrsOfA: (node) => adapter.getAttrList(node) });
      stable = difference === null;
    } catch {
      html = null; // a tree the serializer cannot write (nesting too deep for its recursion)
    }
  }
  if (!page && (!html || !stable)) page = html ? "unstable" : "deep";
  // A projection that reads back otherwise is never given: what the cleaning saw is not what a browser would build of it.
  if (!stable) html = null;
  const selectFrom = selectDivergence(document, body);

  // The table.
  const texts = countedTexts(document).map((node, ordinal) => {
    const entry = { ordinal, node, value: node.value, hash: textHash(node.value), editable: false };
    const { context, duplicate } = state.get(node) ?? { context: null, duplicate: false };
    const reason = page ?? context ?? (duplicate ? "attributes" : null);
    if (reason) return Object.assign(entry, { reason });
    const location = node.sourceCodeLocation;
    if (!location) return Object.assign(entry, { reason: "parser" });
    if (location.startOffset >= selectFrom) return Object.assign(entry, { reason: "select" });
    const parent = node.parentNode;
    const dropsNewline = Boolean(parent && parent.namespaceURI === HTML && (parent.tagName === "pre" || parent.tagName === "listing") && parent.childNodes[0] === node);
    const read = piecesOf(text, location.startOffset + bom, location.endOffset + bom, node.value, { dropsNewline });
    if (read.reason) return Object.assign(entry, { reason: read.reason });
    return Object.assign(entry, { editable: true, range: { start: location.startOffset + bom, end: location.endOffset + bom }, pieces: read.pieces });
  });

  // The title: the first <title> of the HTML namespace in the document (document.title's), never one in a template.
  let title = null;
  {
    const stack = [document];
    while (stack.length && !title) {
      const node = stack.pop();
      if (isElement(node) && node.namespaceURI === HTML && node.tagName === "title") {
        title = { element: node };
        break;
      }
      for (let index = childrenOf(node).length - 1; index >= 0; index--) stack.push(node.childNodes[index]);
    }
  }
  if (title) {
    const { element } = title;
    const children = childrenOf(element);
    const node = children.find(isText) ?? null;
    title.node = node;
    title.value = node ? node.value : "";
    title.editable = false;
    const { context: own, duplicate } = state.get(element) ?? { context: null, duplicate: false };
    const location = element.sourceCodeLocation;
    if (page) title.reason = page;
    else if (children.length > 1 || (children.length === 1 && !node)) title.reason = "parser";
    else if (own && own !== "title") title.reason = own; // an HTML <title> in an SVG's foreignObject: foreign
    else if (duplicate) title.reason = "attributes";
    else if (!location?.startTag || !location.endTag) title.reason = "parser"; // made by the parser, or running to the file's end
    else if (location.startTag.startOffset >= selectFrom) title.reason = "select";
    else if (node) {
      if (!node.sourceCodeLocation) title.reason = "parser";
      else {
        const start = node.sourceCodeLocation.startOffset + bom;
        const end = node.sourceCodeLocation.endOffset + bom;
        if (start !== location.startTag.endOffset + bom || end !== location.endTag.startOffset + bom) title.reason = "parser";
        else {
          const read = piecesOf(text, start, end, node.value, { rcdata: true });
          if (read.reason) title.reason = read.reason;
          else Object.assign(title, { editable: true, range: { start, end }, pieces: read.pieces });
        }
      }
    } else Object.assign(title, { editable: true, range: { start: location.startTag.endOffset + bom, end: location.endTag.startOffset + bom }, pieces: [] });
  }

  // The pictures and the links (MF-11): each by its ordinal among its kind (countedElements: the bridge's count), the hash of the
  // address the projection shows (the frame's getAttribute of src or data-gallery-href; NO_ADDRESS for none), whether its address
  // edits and where in the file, or why not.
  const shown = projectionAdapter({});
  const elements = countedElements(document);
  // Of one start tag (MF-11's review M1): an <a> left open is made again by the parser in a later paragraph (its start tag's
  // place with it) or around a block (the adoption agency's clone, no place of its own), each of them its attribute list, the
  // token's: one address in the file, written for one, changes them all (the parse again holding the same list, so it reads
  // back as asked). Every element of such a group is refused, by the list they share or the start tag they share.
  // The page's <base href> (its review M3): the first HTML <base> with an href in tree order is what a browser reads a relative
  // address from (the preview, the page opened from the disk; the projection took it out), not the page's folder.
  const remade = new Set();
  let based = null;
  {
    const byList = new Map();
    const byStart = new Map();
    const stack = [document];
    const pair = (map, key, element) => {
      const first = map.get(key);
      if (first === undefined) map.set(key, element);
      else {
        remade.add(first);
        remade.add(element);
      }
    };
    while (stack.length) {
      const node = stack.pop();
      if (isElement(node) && node.namespaceURI === HTML) {
        const name = node.tagName;
        if (name === "a" || name === "img") {
          pair(byList, node.attrs, node);
          const start = node.sourceCodeLocation?.startTag?.startOffset;
          if (start !== undefined) pair(byStart, start, node);
        } else if (name === "base" && based === null) based = attrOf(node, "href");
      }
      const children = childrenOf(node);
      for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]); // tree order: the first <base> first
    }
  }
  const tableOfKind = (kind) => elements[kind].map((element, ordinal) => {
    const { name } = ELEMENT_KINDS[kind];
    const projected = shown.getAttrList(element).find((attr) => !attr.namespace && localName(attr) === (kind === "link" ? LINK_ADDRESS : name));
    const value = projected ? projected.value : null;
    const entry = { ordinal, kind, element, value, hash: value === null ? NO_ADDRESS : textHash(value), editable: false };
    const { context } = state.get(element) ?? { context: null };
    const attr = (element.attrs ?? []).find((each) => !each.namespace && localName(each) === name) ?? null;
    const location = element.sourceCodeLocation;
    let reason = page ?? context;
    if (!reason && location?.startTag && location.startTag.startOffset >= selectFrom) reason = "select";
    if (!reason && elementsWithDuplicates.has(element)) reason = "attributes";
    if (!reason && remade.has(element)) reason = "remade";
    if (!reason && !location?.startTag) reason = "parser"; // made by the parser (formatting made again): no tag of its own in the file
    if (!reason && !attr) reason = "unaddressed";
    if (!reason && scriptAddress(attr.value)) reason = "scripted";
    if (!reason && kind === "link" && (element.attrs ?? []).some((each) => !each.namespace && localName(each) === LINK_ADDRESS)) reason = "projected";
    if (!reason && kind === "image" && (attrOf(element, "srcset") !== null || pictureWithSources(element))) reason = "srcset";
    if (!reason && kind === "image" && based !== null) reason = "based";
    if (reason) return Object.assign(entry, { reason });
    const place = attributePlace(text, location.startTag.attrs?.[name], bom, name);
    if (!place) return Object.assign(entry, { reason: "parser" });
    const read = attributePieces(text, place.from, place.to, attr.value);
    if (read.reason) return Object.assign(entry, { reason: read.reason });
    return Object.assign(entry, { editable: true, value: attr.value, attr, range: { start: place.from, end: place.to }, place, pieces: read.pieces });
  });
  const images = tableOfKind("image");
  const links = tableOfKind("link");

  return { ok: true, text, bom, document, html, head: html === null ? null : marks.head, declared, mode: document.mode, stable, difference, removed, page, texts, title, images, links, based };
}

// Whether HTML <img> `element` stands in a <picture> that has a <source> (the source a browser picks shows, not its src).
const pictureWithSources = (element) => {
  const parent = element.parentNode;
  return Boolean(parent && isElement(parent) && parent.namespaceURI === HTML && parent.tagName === "picture" && childrenOf(parent).some((child) => isElement(child) && child.namespaceURI === HTML && child.tagName === "source"));
};

/**
 * The editing projection of page `input` (a text or bytes, readPage's): { ok: true, html (the page with what runs or reaches
 * the network taken out: the projection's HTML, its doctype as written, no byte-order mark; null when the page is past
 * DEPTH_MOST or its projection reads back otherwise, `stable` false: then nothing of it is shown), texts: [{ ordinal, hash, length,
 * editable, reason?, range? }] (the table: COUNTED), title: { text, editable, reason? } | null (the page's <title>, its own
 * text: entities decoded, line ends as LF, white space as written), removed ({ [kind]: count }: script, plugin, base, meta,
 * link, frame, animation, handler, url, form, ping, nonce, editable), stable, page (why none of its texts edits, or null) } or
 * { ok: false, reason } (REFUSALS: encoding, large, interpretation, deep, costly). Pure: the file is never written, nothing of
 * it runs.
 * What a frame is sent of it is tableOf's.
 */
export function projectPage(input) {
  const read = readPage(input);
  if (!read.ok) return read;
  return {
    ok: true,
    html: read.html,
    texts: read.texts.map(({ ordinal, hash, value, editable, reason, range }) => ({ ordinal, hash, length: value.length, editable, ...(reason ? { reason } : {}), ...(range ? { range: { ...range } } : {}) })),
    title: read.title ? { text: read.title.value, editable: read.title.editable, ...(read.title.reason ? { reason: read.title.reason } : {}) } : null,
    images: read.images.map(elementRow),
    links: read.links.map(elementRow),
    removed: { ...read.removed },
    stable: read.stable,
    page: read.page,
  };
}

/** What a frame is sent of projection `projection` (projectPage's): [[hash, editable]] by ordinal, no place of the file. */
export const tableOf = (projection) => projection.texts.map(({ hash, editable }) => [hash, editable]);

// An element's row of projectPage's tables (MF-11): its ordinal, the hash of its address, whether it edits, why not, where.
const elementRow = ({ ordinal, hash, value, editable, reason, range }) => ({ ordinal, hash, value, editable, ...(reason ? { reason } : {}), ...(range ? { range: { ...range } } : {}) });

/**
 * What a frame is sent of the elements of page `page` (readPage's: MF-11): { image, link }, each [[hash, 1] | [hash, 0, reason]]
 * by ordinal (the bridge holds the frame's pictures and links to them as it holds its texts to the texts' table).
 */
export const elementTablesOf = (page) => ({
  image: (page.images ?? []).map(({ hash, editable, reason }) => (editable ? [hash, 1] : [hash, 0, reason ?? "parser"])),
  link: (page.links ?? []).map(({ hash, editable, reason }) => (editable ? [hash, 1] : [hash, 0, reason ?? "parser"])),
});

import { defaultTreeAdapter, serialize } from "parse5";
import { guardedFragment } from "../guarded-parse.mjs";
import { cleanTree, measure, sourceLimited } from "./safe.mjs";

// A visual block read on the server (docs/render.md "A visual block's sanitizer"): what `gallery check` says of one
// (src/formats/markdown/check.mjs), by the walk the page draws it by (./safe.mjs cleanTree) over parse5's tree of the same
// text, parsed as the page's <template> parses it (a template's contents, scripting on). Apart from safe.mjs because parse5
// is the server's: the kit and the editor's pages import safe.mjs, and nothing of theirs may need a package of Node's.
// The parse is held to bounds of its work (../guarded-parse.mjs guardedFragment: a text made to be slow to parse is stopped
// as soon as it is seen to be one), the tree then measured as the page measures it (safe.mjs measure).

const SVG = "http://www.w3.org/2000/svg";
const HTML = "http://www.w3.org/1999/xhtml";
const CONTEXT = defaultTreeAdapter.createElement("template", HTML, []);
/** The most elements the guarded parse makes (clones of formatting among them) before it stops: far past VISUAL_LIMITS. */
const PARSE_ELEMENTS = 100_000;

const qualified = (attribute) => (attribute.prefix ? `${attribute.prefix}:${attribute.name}` : attribute.name);
const textOf = (node) => (node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(textOf).join(""));
const detach = (node) => defaultTreeAdapter.detachNode(node);

/** parse5's tree as the walk reads and changes it (safe.mjs DOM_TREE's twin). */
export const PARSE5_TREE = {
  children: (node) => [...(node.childNodes ?? [])],
  kind: (node) => (node.nodeName === "#text" ? "text" : node.tagName ? "element" : "other"),
  name: (element) => element.tagName,
  svg: (element) => element.namespaceURI === SVG,
  attributes: (element) => element.attrs.map((attribute) => ({ name: qualified(attribute), value: attribute.value, handle: attribute })),
  attribute: (element, name) => element.attrs.find((attribute) => qualified(attribute) === name)?.value ?? null,
  text: textOf,
  remove: detach,
  unwrap(element) {
    const parent = element.parentNode;
    const children = element.childNodes;
    element.childNodes = [];
    for (const child of children) child.parentNode = parent;
    parent.childNodes.splice(parent.childNodes.indexOf(element), 1, ...children);
    element.parentNode = null;
  },
  dropAttribute(element, attribute) {
    element.attrs = element.attrs.filter((each) => each !== attribute.handle);
  },
  setAttribute(element, attribute, value) {
    attribute.handle.value = value;
  },
  addAttribute(element, name, value) {
    element.attrs.push({ name, value });
  },
  replace(node, { name, attributes, text }) {
    const made = defaultTreeAdapter.createElement(name, HTML, attributes.map(([key, value]) => ({ name: key, value })));
    if (text) defaultTreeAdapter.insertText(made, text);
    defaultTreeAdapter.insertBefore(node.parentNode, made, node);
    detach(node);
    return made;
  },
};

/** `source` parsed as a visual block's <template> parses it: { fragment } or { limited } (past VISUAL_LIMITS). */
function parsed(source) {
  const text = String(source ?? "");
  const early = sourceLimited(text);
  if (early) return { limited: early };
  const read = guardedFragment(CONTEXT, text, {}, { elements: PARSE_ELEMENTS });
  if (read.reason) return { limited: read.reason === "deep" ? "deep" : "costly" };
  const limited = measure(read.fragment, PARSE5_TREE);
  return limited ? { limited } : { fragment: read.fragment };
}

/**
 * What of visual block source `source` the page does not show: { dropped (phrases, each once, in the order first met:
 * safe.mjs's), limited (null, or "big", "deep" or "costly": nothing is drawn then, and dropped is empty) }.
 */
export function visualReport(source) {
  const read = parsed(source);
  if (read.limited) return { dropped: [], limited: read.limited };
  return { dropped: cleanTree(read.fragment, PARSE5_TREE, { prefix: "gv0-", scope: '[data-doc-visual="0"]' }).dropped, limited: null };
}

/**
 * The drawing of `source` as markup, as visualInto puts it in a frame whose data-doc-visual is `n`: { html (its <style>
 * first), dropped, limited } (html "" when limited). For the tests that hold the two trees' walks alike, and a reader on the
 * server that needs a block's drawing as HTML.
 */
export function visualMarkup(source, { n = "0", remote = true, resolveImage = null } = {}) {
  const read = parsed(source);
  if (read.limited) return { html: "", dropped: [], limited: read.limited };
  const prefix = `gv${n}-`;
  const { dropped, css } = cleanTree(read.fragment, PARSE5_TREE, { prefix, scope: `[data-doc-visual="${n}"]`, remote, resolveImage });
  if (css) {
    const style = defaultTreeAdapter.createElement("style", HTML, []);
    defaultTreeAdapter.insertText(style, css);
    read.fragment.childNodes.unshift(style);
    style.parentNode = read.fragment;
  }
  return { html: serialize(read.fragment), dropped, limited: null };
}

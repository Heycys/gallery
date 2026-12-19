import { LOOK_ATTRIBUTES, lookAttributes } from "../shared/document-look.mjs";
import { escapeAttribute } from "../shared/escape.mjs";
import { rootStartTag } from "./report-tree.mjs";

// What Gallery puts on a page's root, its own <html> start tag, as the page is shown: the document's look (withLook: the render,
// render/report-html.mjs, and a local folder's pages, src/server/folder-runtime.mjs) and the workbench's theme on an isolated
// preview (src/server/trusted-page.mjs withTheme). Both read the tag as the parser does (report-tree.mjs rootStartTag), never by a
// pattern of the text, which took a ">" inside an attribute's value (<html title="A > B">) for the tag's end and wrote into
// the value, the attributes after it lost, and an <html> in a comment before the page's for the page's.

const BLANKS_BEFORE = /[\t\n\f\r ]+$/;

/**
 * `html` with its root's start tag rewritten: every attribute `drop(name)` (its name lowercase) says goes, however often the tag
 * writes it (a browser keeps the first of a name, so each is taken off and the tag read again), and `add` ([name, value] pairs)
 * goes on last; the rest of the tag and of the page as written, byte for byte. A page that writes no root start tag (a fragment;
 * an <html> after the page began, whose attributes a browser adds to the root it made, is none) is returned as it is.
 */
export function withRootAttributes(html, drop, add = []) {
  const text = String(html ?? "");
  const found = rootStartTag(text);
  if (!found) return text;
  let tag = text.slice(found.start, found.end);
  let attributes = found.attributes.map((attribute) => ({ ...attribute, start: attribute.start - found.start, end: attribute.end - found.start }));
  for (let gone = attributes.find(({ name }) => drop(name)); gone; gone = attributes.find(({ name }) => drop(name))) {
    tag = tag.slice(0, gone.start).replace(BLANKS_BEFORE, "") + tag.slice(gone.end);
    attributes = rootStartTag(tag)?.attributes ?? [];
  }
  const added = add.map(([name, value]) => ` ${name}="${escapeAttribute(String(value))}"`).join("");
  if (added) tag = `${tag.slice(0, -1).replace(BLANKS_BEFORE, "")}${added}>`;
  return text.slice(0, found.start) + tag + text.slice(found.end);
}

const LOOK_NAMES = new Set(Object.values(LOOK_ATTRIBUTES));

/**
 * A page's text with the look on its <html> start tag (the root's: rootStartTag), as the render serves and exports it
 * (shared/document-look.mjs: what each choice is): whatever look attributes the file writes there taken off (doc.json is their
 * one home), the look's put on. A page without its own <html> start tag is returned as it is.
 */
export const withLook = (html, look) => withRootAttributes(html, (name) => LOOK_NAMES.has(name), lookAttributes(look));

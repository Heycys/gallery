import { HEAD_READ_MOST, guardedParse, headCut } from "../../shared/guarded-parse.mjs";
import { nativeIdOf, sameNativeId } from "../ids.mjs";

// What an HTML text says of its own identity, read as a browser reads it (docs/folders.md "Gallery HTML"): the metas of its real <head> and the start tag of its real <main>, by a parse
// tree (parse5), so that "<main" or "<meta" in a script's or a style's text, a comment or a <template> is none of them. The
// one reader of a document's Native ID (nativeIdIn): the FileRegistry's evidence, the format's head (src/formats/gallery-html/),
// the stamp a first edit writes and gallery check's identity line all go by it. Pure.
//
// A Native ID is a UUID in its standard text (8-4-4-4-12 hex), any version or variant (an Agent's made-up one too: the shape
// alone), compared lower case and without the blanks around it; written back as it is in the file (never normalised there).

/** A Native ID's reading (../ids.mjs: a UUID's shape, trimmed, lower case) and its comparison, here too. */
export { nativeIdOf, sameNativeId };

const HTML_NS = "http://www.w3.org/1999/xhtml";
const attrOf = (node, name) => node?.attrs?.find((entry) => entry.name === name)?.value ?? null;
const textOf = (node) => (node?.childNodes ?? []).map((child) => (child.nodeName === "#text" ? child.value : textOf(child))).join("");

/**
 * The identity parts of `text` (its offsets of `text`, from the parse tree's source locations):
 *   metas   [{ name (lower case), content (decoded, null for none), start, end, contentRange ({ start, end } of its content
 *           attribute as written, or null) }]: the metas that are children of its real <head>, in order
 *   head    { start, end } of the head's start tag as written, or null (a head the parser implied)
 *   main    { start, end, id (data-doc-id as written, null for none), idRange ({ start, end } of that attribute, or null),
 *           closes ("/>" or ">", how the start tag ends), classes } of its first real <main> (an HTML one: none in a <template>,
 *           nor an <svg>'s or a <math>'s), or null
 *   title   the words of its head's <title>, or null
 * `main` read only when it is asked for (a getter: the head's metas alone are most callers'), then kept.
 *
 * parse5 held to the bounds of ../../shared/guarded-parse.mjs, on the server's own thread (MF-5b's review, its seventh: a page
 * of <br>s put before a <table> by the hundred thousand, with no </head> or <body, was parsed whole with the default tree
 * adapter's indexOf, a square of them: 22 to 33 s of the server's thread for each write of a 1.2 MB page's words), each parse
 * stopped as soon as what it is for is read: the head's where the parser closes the head (the first tag of a body: none of
 * the rest read), the main's at the first real one. A text past the bounds (a tag of more than 500 attributes, a nesting past
 * 500 elements…) says nothing of itself there: no metas, no head, no title (a plain page: no declaration), or no main. The
 * last few texts' parts kept (verdict and the FileRegistry's evidence read the same text more than once).
 */
export function identityParts(text) {
  const source = String(text ?? "");
  const known = remembered.get(source);
  if (known) return known;
  // A BOM is the decoder's, never the page's first character (a browser takes it off before it parses): parsed without it, the
  // offsets of the text with it.
  const bom = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const body = bom ? source.slice(1) : source;
  const at = (offset) => offset + bom;
  // Never the whole text parsed (the recheck's mid 2: a page of tens of MB): its head alone (up to where </head> or <body
  // stands, a prefix the parser reads as the whole would; stopped where the parser closes the head), then, for its main, a
  // prefix ending with the first start tag of <main> past the head, stopped at the first real main (one in a script, a
  // comment or a template is none: then the text, stopped at its first real main). Within HEAD_READ_MOST either way (MF-5b's
  // recheck, its sixth): a head not closed by then says nothing (no metas: no declaration, no Native ID of its head), a main
  // whose start tag ends past it is none; what is read of a text is never past it, so that its first HEAD_READ_MOST
  // characters say the same as it (html-detect.mjs reads no more of a file).
  const cut = headCut(body);
  const headTree = cut > HEAD_READ_MOST ? null : guardedParse(body.slice(0, cut), { sourceCodeLocationInfo: true }, { onPop: (element, stop) => element.tagName === "head" && element.namespaceURI === HTML_NS && stop() }).document;
  const html = headTree?.childNodes?.find((node) => node.tagName === "html") ?? null;
  const head = html?.childNodes?.find((node) => node.tagName === "head") ?? null;
  const metas = [];
  let title = null;
  for (const node of head?.childNodes ?? []) {
    if (node.tagName === "title" && title === null) title = textOf(node);
    if (node.tagName !== "meta" || !node.sourceCodeLocation) continue;
    const where = node.sourceCodeLocation;
    const content = where.attrs?.content ?? null;
    metas.push({ name: attrOf(node, "name")?.toLowerCase() ?? null, content: attrOf(node, "content"), start: at(where.startOffset), end: at(where.endOffset), contentRange: content ? { start: at(content.startOffset), end: at(content.endOffset) } : null, charset: attrOf(node, "charset") !== null });
  }
  // An HTML main alone (5a-Q): a <main> in an <svg> or a <math> is an element of theirs, which a page reads as no main (its first
  // main is document.getElementsByTagNameNS(HTML, "main")[0], the one the server writes the file id on: shared/workspace-address.mjs
  // pageDocument and the kit's), as a browser parses it; none in a <template>'s content (no part of the page). The first one the
  // parser makes, the parse stopped there.
  const inTemplate = (element) => {
    for (let node = element.parentNode; node; node = node.parentNode) if (node.nodeName === "#document-fragment") return true;
    return false;
  };
  const firstMain = (prefix) => {
    let found = null;
    guardedParse(prefix, { sourceCodeLocationInfo: true }, {
      onPush: (element, stop) => {
        if (element.tagName !== "main" || element.namespaceURI !== HTML_NS || inTemplate(element)) return;
        found = element;
        stop();
      },
    });
    return found;
  };
  const findMain = () => {
    if (cut > HEAD_READ_MOST) return null;
    const read = body.slice(0, HEAD_READ_MOST);
    const tags = /<main\b[^>]*>/gi;
    tags.lastIndex = cut;
    const tag = tags.exec(read);
    if (!tag) return null;
    return firstMain(read.slice(0, tag.index + tag[0].length)) ?? (tags.exec(read) ? firstMain(read) : null);
  };
  const mainOf = (node) => {
    const tag = node?.sourceCodeLocation?.startTag;
    if (!tag) return null;
    const id = tag.attrs?.["data-doc-id"] ?? null;
    return { start: at(tag.startOffset), end: at(tag.endOffset), id: attrOf(node, "data-doc-id"), idRange: id ? { start: at(id.startOffset), end: at(id.endOffset) } : null, closes: source.slice(at(tag.endOffset) - 2, at(tag.endOffset)) === "/>" ? "/>" : ">", classes: (attrOf(node, "class") ?? "").split(/\s+/).filter(Boolean) };
  };
  const headTag = head?.sourceCodeLocation?.startTag ?? null;
  let main;
  const parts = {
    metas,
    head: headTag ? { start: at(headTag.startOffset), end: at(headTag.endOffset) } : null,
    get main() {
      if (main === undefined) main = mainOf(findMain());
      return main;
    },
    title,
  };
  if (source.length <= REMEMBERED_LENGTH) {
    if (remembered.size >= REMEMBERED) remembered.delete(remembered.keys().next().value);
    remembered.set(source, parts);
  }
  return parts;
}
/** How many texts' parts identityParts keeps, the last ones read (by the text itself: a text read again is the same parts), and of what length at most (a longer one is not kept alive by it). */
const REMEMBERED = 4;
const REMEMBERED_LENGTH = 2 * 1024 * 1024;
const remembered = new Map();

/**
 * The Native ID `text` declares: its head's <meta name="gallery:id"> where it has a UUID's shape, else its main's data-doc-id
 * where that has one (a document whose head never had it), lower case; null for none. Read as identityParts reads: its whole
 * head (a long <style> before the meta too: the recheck's low 5), and its main's start tag. `parts`: identityParts' answer of
 * the same text, read already.
 */
export function nativeIdIn(text, parts = null) {
  const read = parts ?? identityParts(String(text ?? ""));
  return nativeIdOf(read.metas.find((meta) => meta.name === "gallery:id")?.content) ?? nativeIdOf(read.main?.id);
}

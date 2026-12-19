import { parse } from "parse5";
import { walk } from "../../shared/html-tree.mjs";

/**
 * The blocks of Gallery HTML `text` by their data-block-id: [{ id, start, end }] in the document's order, each the element's range
 * (its start tag to its end tag; an element of no end tag to its start tag's end), the first element of an id alone. Offsets of
 * `text` as given (a caller counting lines takes its byte order mark off first: src/formats/markdown/lines.mjs countedText).
 * What `gallery status` says a selection's lines by, and the source view keeps its place by (docs/workbench.md "Source view").
 */
export function galleryBlocks(text) {
  const units = [];
  const seen = new Set();
  walk(parse(String(text ?? ""), { sourceCodeLocationInfo: true }), (node) => {
    const id = node.attrs?.find((attr) => attr.name === "data-block-id")?.value;
    const location = node.sourceCodeLocation;
    if (!id || !location || seen.has(id)) return;
    seen.add(id);
    units.push({ id, start: location.startOffset, end: location.endTag?.endOffset ?? location.endOffset });
  });
  return units;
}

const HEADING = /^h[1-6]$/;
const textOf = (node) => (node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(textOf).join(""));
const blockIdOf = (node) => {
  for (let at = node; at; at = at.parentNode) {
    const id = at.attrs?.find((attr) => attr.name === "data-block-id")?.value;
    if (id) return id;
  }
  return null;
};

/**
 * The headings (h1 to h6) of Gallery HTML `text`: [{ level, text (their words, white space as one space), id (the data-block-id of the
 * heading or of the block it is in, or null: the document's title), start }] in the document's order, `start` an offset of `text` as
 * given. What `gallery open --heading` finds a heading by (src/cli/locate.mjs).
 */
export function galleryHeadings(text) {
  const found = [];
  walk(parse(String(text ?? ""), { sourceCodeLocationInfo: true }), (node) => {
    if (!HEADING.test(node.tagName ?? "") || !node.sourceCodeLocation) return;
    found.push({ level: Number(node.tagName.slice(1)), text: textOf(node).replace(/\s+/g, " ").trim(), id: blockIdOf(node), start: node.sourceCodeLocation.startOffset });
  });
  return found;
}

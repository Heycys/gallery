// How the Markdown view paired an inline element's opening tag with its closing tag before md-closing (2026-12-12, at
// 966c46684: src/formats/markdown/render.mjs closingOf and sanitize.mjs closingTag, as they were), kept for
// tests/unit/markdown-closing.mjs to hold the one-pass pairing (sanitize.mjs closingsOf) to: the same index for every node.
// Quadratic (each opening tag scans on to the run's end, a new RegExp at each node it passes): for small samples only.
// Never imported by Gallery itself.
import { openingTag } from "../../../src/formats/markdown/sanitize.mjs";

/** Whether `html` is the closing tag of `tag` alone. */
export const closingTag = (html, tag) => new RegExp(`^</${tag}\\s*>$`, "i").test(String(html).trim());

// An inline element of the file's that opens here and closes further on among the same nodes (<kbd>Ctrl</kbd>): the
// index of the node that closes it, or -1.
export const closingOf = (children, index) => {
  const tag = openingTag(children[index].value);
  if (!tag) return -1;
  let depth = 1;
  for (let at = index + 1; at < children.length; at++) {
    if (children[at].type !== "html") continue;
    if (openingTag(children[at].value) === tag) depth++;
    else if (closingTag(children[at].value, tag) && --depth === 0) return at;
  }
  return -1;
};

/** closingsOf's answer the old way: closingOf at each html node (render.mjs asked it of html nodes alone). */
export const closingsOf = (nodes) => nodes.map((node, index) => (node.type === "html" ? closingOf(nodes, index) : -1));

import { parseMarkdown, syntaxOf } from "./parse.mjs";
import { renderView } from "./render.mjs";

// The Markdown format of a local folder: a .md file shown
// as a page in the kit's shape (render.mjs), edited by the editor's own engines on that view, and the reader's changes
// written back into the .md (put.mjs), only where they were made, checked by rendering the new text again.
// P0: the parse, the view and its map, the shadow ids, the write-back of text changes; P2a-2: the write-back of the
// structure (split, join, move, indent, turn into, delete, insert, an undone delete, tables, code, links) and the rules of
// 4 of the plan, its refusals by reason (REFUSALS); P2d: the front matter's property table written back (properties.mjs
// editProperties: front-matter.mjs reads it, front-matter-write.mjs writes a change into its lines alone).

export { parseMarkdown, fileOf, hashText, syntaxOf } from "./parse.mjs";
export { renderView, safeAddress } from "./render.mjs";
export { shadowIds } from "./ids.mjs";
export { put, REFUSALS } from "./put.mjs";
export { editProperties, frontMatterOf } from "./properties.mjs";

/** The view of a Markdown file's text (`file`, its BOM and all): renderView's options and result, read in the syntax of its dialect. */
export const view = (file, options = {}) => renderView(parseMarkdown(file, syntaxOf(options?.dialect)), options);

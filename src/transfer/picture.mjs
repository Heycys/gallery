import { scan } from "../editor/source/blocks.mjs";
import { tagEnd } from "../editor/source/text.mjs";
import { unitHash } from "../editor/source/units.mjs";
import { VISUAL_LOOK } from "../shared/code-view.mjs";

// The block a page's 下载为图片 asks for (src/editor/page/block-picture.mjs), found in the document's text
// as the page is shown it and marked for the browser that takes its picture (./browser.mjs blockPicture).
// The page saved what waited before it asked, so where it stands among the blocks of its kind on the page
// is where it stands in the text, while the text is the version the page knows; past another's write since
// (an Agent's, which the page has not shown yet), the block is the one of its kind whose hash is the
// page's, and none when that is no one block (it changed, or it went).

/** The attribute the block pictured carries in the page the browser is given (never in a file). */
export const PICTURE_MARK = "data-ge-picture";

/**
 * `text` (a document's, as its pages see it, of version `current`) with the block a page names marked
 * (PICTURE_MARK on its start tag): `kind`, its unit kind; `index`, its place among the units of that kind in the
 * document's order; `hash`, its hash as the page knows it (null: unknown); `version`, the version the page
 * knows; `card`: HTML code the reader shows as the card it draws, which its file does not say (its look, the kit's
 * src/render/kit/visual.js, said beside the mark). Null when it is not found.
 */
export function markedBlock(text, { kind, index, hash = null, version = null, card = false }, current) {
  const units = scan(text).units.filter((unit) => unit.kind === kind).sort((a, b) => a.elStart - b.elStart);
  const named = Number.isInteger(index) ? units[index] ?? null : null;
  let found = version === current ? named : null;
  if (!found && typeof hash === "string" && hash) {
    const same = units.filter((unit) => unitHash(text, unit) === hash);
    found = same.length === 1 ? same[0] : same.includes(named) ? named : null; // twins alike: the one where the page has it
  }
  if (!found) return null;
  const at = tagEnd(text, found.at);
  return `${text.slice(0, at)} ${PICTURE_MARK}${card ? ` ${VISUAL_LOOK}="card"` : ""}${text.slice(at)}`;
}

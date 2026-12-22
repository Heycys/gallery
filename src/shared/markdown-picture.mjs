import { PICTURE_SPAN, READING_WIDTH, SPAN_SIZE } from "./media.mjs";

// A picture's width on a local folder's Markdown page (md-blocks, 2026-12-13; docs/folders.md "Pictures"): the page
// sizes an image as Gallery does, a share of the reading width (--doc-span: styles/sizes.css), while the file says it as
// GitHub and Obsidian read it, `<img … width="N">` in CSS pixels (or `N%`). The share and the pixels go into each other at
// the kit's reading width (READING_WIDTH, 712px: tokens.css --doc-content-max-width), as a Gallery document's
// `<img width>` does (editor/source/natural.mjs pictureSpan), so a picture written 240 wide shows 240 wide where the
// reading width is the kit's, as on GitHub, and narrower with the page. Pure: the page, the view and the writer read it
// alike.

const PIXELS = /^\s*(\d{1,5})\s*(?:px)?\s*$/i;
const PERCENT = /^\s*(\d{1,3}(?:\.\d+)?)\s*%\s*$/;

// A crop as an image block writes it (data-crop: "x y width height", in % of the picture it was cropped from: the editor's
// 裁剪图片, components/image/crop.mjs; its check, components/image/file.mjs CROP), what a Markdown file's note of its
// pictures' crops says (src/formats/markdown/table-looks.mjs, 052-md-image) and the view reads back.
const CROP = /^\d{1,3}(?:\.\d{1,3})?(?: \d{1,3}(?:\.\d{1,3})?){3}$/;

/** Whether `value` is a crop as the page writes one: four numbers of the picture's %, a box inside it of some size. */
export function validCrop(value) {
  if (typeof value !== "string" || !CROP.test(value)) return false;
  const [x, y, width, height] = value.split(" ").map(Number);
  return width > 0 && height > 0 && x + width <= 100.01 && y + height <= 100.01;
}

/** A share as the page writes one (its resize: three places, no trailing zeros: "1", "0.337"). */
export const shareText = (share) => String(Math.round(Number(share) * 1000) / 1000);

/**
 * The share of the reading width a picture written `width` wide shows at ("240", "240px", "50%"), as the view writes it
 * (shareText), or null for none or one it does not read (0, words). At most the whole reading width (SPAN_SIZE.max): a
 * picture as wide as the page or wider fills it, as GitHub shows one; a small one (an icon) as small as it is written,
 * below the least a drag on the page gives (SPAN_SIZE.min).
 */
export function shareOfWidth(width) {
  if (width === undefined || width === null) return null;
  const pixels = PIXELS.exec(String(width));
  const percent = pixels ? null : PERCENT.exec(String(width));
  const share = pixels ? Number(pixels[1]) / READING_WIDTH : percent ? Number(percent[1]) / 100 : 0;
  if (!(share > 0)) return null;
  return shareText(Math.min(SPAN_SIZE.max, Math.max(PICTURE_SPAN.min, share)));
}

/** The width a share is written as: `100%` for the whole reading width, else its pixels at the kit's reading width. */
export function widthOfShare(share) {
  const value = Number(share);
  if (!(value > 0)) return null;
  if (value >= 1) return "100%";
  return String(Math.max(1, Math.round(value * READING_WIDTH)));
}

/**
 * A share as the file holds it: the share of the width it is written as (shareOfWidth of widthOfShare), so that what the
 * page shows reads back the same (the page's resize on a Markdown page snaps to it; the writer's degrading too). Null for
 * none.
 */
export const writtenShare = (share) => {
  const width = widthOfShare(share);
  return width === null ? null : shareOfWidth(width);
};

// ---------- Obsidian's sizes (S8 of the Obsidian alignment, ob-picture-size, 2026-12-17) ----------

// In a vault a picture's width, or its width and height, is written in the picture's own words, as Obsidian reads it (the
// Scoria corpus's reading view of 1.13.7, `edge/Probe Embeds`; its specification's table of 1.14.5; dsh's measure of 1.15.1:
// `![[img|300]]` drawn 300 wide): an embed's `|` part `![[a.png|60]]`, `![[a.png|60x40]]`, `![[a.png|alt|200]]` (its alt the
// first part that is no size), a Markdown picture's alt after a `|` `![alt|50](a.png)`, or all of it `![200x100](a.png)` (both
// its alt and its size). A size is digits, or digits `x` digits: pixels, never a percentage. The page draws the width as any
// picture's (a share of the reading width, shareOfWidth) and a height as the shape of the box (PICTURE_RATIO: the picture drawn
// whole in it, the kit's object-fit), and writes a width given on the page back in the same words (blocks.mjs).

/** The figure's (or an atom's picture's) shape of a width and height written both: "W / H" (styles/obsidian.css). */
export const PICTURE_RATIO = "--doc-image-ratio";

const SIZE_HINT = /^(\d{1,5})(?:x(\d{1,5}))?$/;

/** Obsidian's size hint `text` read: { width, height (null for none) } in pixels, or null for none (words, 0, a percentage). */
export function sizeHint(text) {
  const found = SIZE_HINT.exec(String(text ?? "").trim());
  if (!found) return null;
  const width = Number(found[1]);
  const height = found[2] === undefined ? null : Number(found[2]);
  return width > 0 && height !== 0 ? { width, height } : null;
}

/** A size's words as a size hint: "60", "60x40". */
export const sizeText = ({ width, height = null }) => (height ? `${width}x${height}` : String(width));

/** The style a picture block's figure shows `size` with (null for none): its width a share, its height the box's shape. */
export function sizeStyle(size) {
  if (!size) return null;
  const share = shareOfWidth(size.width);
  if (share === null) return null;
  return `--doc-span: ${share}${size.height ? `; ${PICTURE_RATIO}: ${size.width} / ${size.height}` : ""}`;
}

/**
 * An embed's parts after its target (`parts`, its `|` parts as written) as Obsidian reads them: { alt (the first part that
 * is no size hint, trimmed; null for none: the picture's name its alt), size (the last part that is one, sizeHint's; null for
 * none), sizeAt (that part's index; -1) }.
 */
export function embedParts(parts) {
  let alt = null;
  let size = null;
  let sizeAt = -1;
  parts.forEach((part, index) => {
    const hint = sizeHint(part);
    if (hint) [size, sizeAt] = [hint, index];
    else if (alt === null) alt = part.trim();
  });
  return { alt, size, sizeAt };
}

/**
 * A Markdown picture's alt (mdast's, its escapes read) as a vault reads it: { alt (its words up to the first `|`), size (the
 * last part after it that is a size hint, else null) }; one with no `|` that is a size hint is its own alt and its size
 * (`![200x100](a.png)`).
 */
export function markdownAlt(alt) {
  const text = String(alt ?? "");
  const parts = text.split("|");
  if (parts.length === 1) return { alt: text, size: sizeHint(text) };
  let size = null;
  for (const part of parts.slice(1)) size = sizeHint(part) ?? size;
  return { alt: parts[0], size };
}

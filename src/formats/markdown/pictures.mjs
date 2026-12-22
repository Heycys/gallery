import { parseFragment } from "parse5";
import { escapeAttribute, escapeTyped } from "../../shared/escape.mjs";
import { SPAN_SIZE } from "../../shared/media.mjs";
import { shareOfWidth, widthOfShare, writtenShare } from "../../shared/markdown-picture.mjs";
import { safeHref, safeSrc } from "./sanitize.mjs";

// A picture written as HTML in a Markdown file (md-blocks, 2026-12-13; the user's word: md里面的图片怎么是不能编辑的，也不能
// 放大，像是被阉割了…尽可能不要阉割，和gallery尽可能一样; docs/folders.md "Pictures"). What GitHub and Obsidian both read of a
// picture's width and side, a README's own way (`<p align="center"><img src="logo.png" width="240"></p>`), is an image block
// of the page as `![alt](src)` is: its width a share of the reading width (shared/markdown-picture.mjs), its side the
// image's (doc-image--left, doc-image--right; centred none), opened large, replaced, sized and aligned on the page, and
// written back in the same form. Only such a block whose every part the page can say: one picture (in a link or not),
// alone or in one <p> or <div> of an `align` alone; the picture's src, alt, title and width alone, its link's href and title
// alone (a height, a class, a style: what the page has no way to keep is left an HTML block, its safe preview, as before),
// and no narrower than the least the page sizes a picture to (SPAN_SIZE.min: an icon of 32 pixels stays as it is written).
// Wherever the block stands: at the top level, in a quote, an alert, a list item (the HTML block's value, its containers'
// prefixes taken off), so the same bytes are the same block in any of them.
// A picture with its caption (052-md-image, 0.5.2's notes 6.5: 图片…绑定图注, the caption going with the picture) is HTML's
// figure, which GitHub and Obsidian both show with its caption under the picture: `<figure>`, the picture (in a link or not),
// `<figcaption>` and its words, `</figure>`. A bare one is the image block as the page has one of no side (centred: the
// page's own way, the figure the form the plan writes, every reader showing it as a block of its own); at a side it stands in a
// `<div align>` (a figure takes no align a reader shows; a `<p>` holds no figure). The caption is words alone, on one line,
// the figure of no attribute, every tag closed: any other figure (a caption of tags, a class) is an HTML block as before, its
// words edited where they show. Its caption's words are the image block's caption, written back where they are (put.mjs).

const SIDES = new Set(["left", "center", "right"]);
const MOST = 4000; // a longer block is no one picture

const elementsOf = (node) => (node.childNodes ?? []).filter((child) => child.tagName);
const only = (node) => {
  const kids = node.childNodes ?? [];
  if (kids.some((child) => !child.tagName && !(child.nodeName === "#text" && !/[^ \t\r\n\f]/.test(child.value)))) return null;
  const elements = elementsOf(node);
  return elements.length === 1 ? elements[0] : null;
};
const attrs = (node) => new Map((node.attrs ?? []).map((entry) => [entry.name, entry.value]));
const allowed = (map, names) => [...map.keys()].every((name) => names.includes(name));

/**
 * The picture an HTML block `html` (its value: no container's prefix) is, or null: { src, alt, title (or null), width (as
 * written, or null), share (the share the page shows it at: the one its width is written as, writtenShare, so a picture no
 * one changed reads and writes the same), side ("left", "center", "right": a bare picture GitHub puts at the left), href
 * (its link's, or null), linkTitle (its link's title, or null), wrapper ("p", "div", or null for a bare picture), aligned
 * (the wrapper's align as written, or null), written (the picture's own text as the file has it, its link with it), oneLine
 * (the block written on one line), figure (whether it stands in a <figure>), caption (its <figcaption>'s words as HTML
 * reads them, "" for an empty one, null for none), captionAt ([start, end) of those words in `html`), captionWritten (them
 * as written there) }.
 */
/** The attributes of the one `<img>` an HTML node of Markdown's is (its `{ name, value }`s as parse5 reads them), or null.
 * A table cell's picture (052-md-table-cells: render.mjs cellPictureOf). */
export function imgAttributes(html) {
  const img = parseFragment(String(html ?? "")).childNodes[0];
  return img?.tagName === "img" ? img.attrs : null;
}

export function htmlPicture(html) {
  const text = String(html ?? "");
  if (text.length > MOST || !/<img\b/i.test(text)) return null;
  let top;
  try {
    top = only(parseFragment(text, { sourceCodeLocationInfo: true }));
  } catch {
    return null;
  }
  if (!top) return null;
  let wrapper = null;
  let aligned = null;
  let held = top;
  if (top.tagName === "p" || top.tagName === "div") {
    const own = attrs(top);
    if (!allowed(own, ["align"])) return null;
    aligned = own.get("align") ?? null;
    if (aligned !== null && !SIDES.has(aligned.trim().toLowerCase())) return null;
    wrapper = top.tagName;
    held = only(top);
    if (!held) return null;
  }
  // A figure: the picture, then its caption (none, or words alone on one line), no attribute, each closed as written.
  let figure = false;
  let caption = null;
  let captionAt = null;
  if (held.tagName === "figure") {
    if ((held.attrs ?? []).length || !closed(held) || !blank(held)) return null;
    const [pictured, captioned, ...more] = elementsOf(held);
    if (!pictured || more.length) return null;
    if (captioned) {
      if (captioned.tagName !== "figcaption" || (captioned.attrs ?? []).length || !closed(captioned)) return null;
      const kids = captioned.childNodes ?? [];
      if (kids.some((kid) => kid.nodeName !== "#text")) return null;
      caption = kids.map((kid) => kid.value).join("");
      if (/[\r\n\t]/.test(caption)) return null;
      captionAt = [captioned.sourceCodeLocation.startTag.endOffset, captioned.sourceCodeLocation.endTag.startOffset];
    }
    figure = true;
    held = pictured;
  }
  let href = null;
  let linkTitle = null;
  let img = held;
  if (held.tagName === "a") {
    const link = attrs(held);
    if (!allowed(link, ["href", "title"]) || !link.has("href") || !safeHref(link.get("href"))) return null;
    href = link.get("href").trim();
    linkTitle = link.get("title") ?? null;
    img = only(held);
    if (!img) return null;
  }
  if (img.tagName !== "img" || elementsOf(img).length) return null;
  const picture = attrs(img);
  if (!allowed(picture, ["src", "alt", "title", "width"]) || !safeSrc(picture.get("src"))) return null;
  const width = picture.get("width") ?? null;
  const read = width === null ? null : shareOfWidth(width);
  if (width !== null && read === null) return null;
  const share = read === null ? null : writtenShare(read);
  if (share !== null && Number(share) < SPAN_SIZE.min && !figure) return null; // (a figure's is a picture block's, however narrow)
  const side = aligned === null ? (figure && wrapper === null ? "center" : "left") : aligned.trim().toLowerCase();
  const at = held.sourceCodeLocation;
  const written = at && typeof at.endOffset === "number" ? text.slice(at.startOffset, at.endOffset) : null;
  return {
    src: picture.get("src").trim(), alt: picture.get("alt") ?? "", title: picture.get("title") ?? null, width, share, side, href, linkTitle, wrapper, aligned, written, oneLine: !/[\r\n]/.test(text.trim()),
    figure, caption, captionAt, captionWritten: captionAt ? text.slice(captionAt[0], captionAt[1]) : null,
  };
}

// An element closed by its own end tag as written (parse5's, none for one it closed itself).
const closed = (node) => Boolean(node.sourceCodeLocation?.startTag && node.sourceCodeLocation.endTag);
// An element holding elements and white space alone.
const blank = (node) => (node.childNodes ?? []).every((child) => child.tagName || (child.nodeName === "#text" && !/[^ \t\r\n\f]/.test(child.value)));

/**
 * The lines of a picture written as HTML (an image block whose width or side Markdown's `![alt](src)` cannot say): `picture`
 * { src, alt, title, share, side, href, linkTitle }; `was`: the block's HTML picture as the file had it (htmlPicture), whose
 * width as written stays while the share does (`50%`, `240px`), whose form stays (a bare picture at the left; its wrapper's
 * tag; one line, or a line each for its wrapper's tags and its picture), and whose picture's own text stays while its
 * address, words, titles, link and width are the same (only its side changed: one line of the file, or the wrapper's part
 * of the one line).
 * `caption` (its words, plain; "" or null for none): a figure (052-md-image), the picture's line and its caption's between
 * `<figure>` and `</figure>`, centred bare, at a side in `<div align>` (a figure of the file's in a div stays in it); the
 * caption's words as the file wrote them while they are the same (its escapes kept). A figure the file had of no caption stays
 * one (its empty `<figcaption>` too). One whose caption went is no figure (blocks.mjs writes it as a picture of none).
 */
export function htmlPictureLines({ src, alt, title = null, share, side, href, linkTitle = null, caption = null }, was = null) {
  const width = share === null || share === undefined ? null
    : was?.width && was.share !== null && Number(was.share) === Number(share) ? was.width : widthOfShare(share);
  const oneLine = (value) => String(value ?? "").replace(/[\r\n]+/g, " ");
  const words = oneLine(alt);
  const img = `<img src="${escapeAttribute(src)}"${words ? ` alt="${escapeAttribute(words)}"` : ""}${title !== null && title !== undefined ? ` title="${escapeAttribute(oneLine(title))}"` : ""}${width ? ` width="${escapeAttribute(width)}"` : ""}>`;
  const same = was?.written && !/[\r\n]/.test(was.written) && was.src === src && was.alt === String(alt ?? "") && (was.title ?? null) === (title ?? null)
    && (was.href ?? null) === (href ?? null) && (was.linkTitle ?? null) === (linkTitle ?? null) && (was.width ?? null) === width;
  const linked = href ? `<a href="${escapeAttribute(href)}"${linkTitle !== null && linkTitle !== undefined ? ` title="${escapeAttribute(oneLine(linkTitle))}"` : ""}>${img}</a>` : img;
  const picture = same ? was.written : linked;
  const told = caption ? oneLine(caption) : "";
  if (told || (was?.figure && !was.caption)) {
    const shown = told && was?.figure && was.caption === told ? was.captionWritten : escapeTyped(told);
    const parts = [picture, ...(told || was?.caption === "" ? [`<figcaption>${shown}</figcaption>`] : [])];
    const wrapped = side !== "center" || Boolean(was?.figure && was.wrapper);
    const align = side === "left" && was?.figure && was.wrapper && was.aligned === null ? "" : ` align="${side}"`;
    if (was?.figure && was.oneLine) return [`${wrapped ? `<div${align}>` : ""}<figure>${parts.join("")}</figure>${wrapped ? "</div>" : ""}`];
    if (!wrapped) return ["<figure>", ...parts.map((part) => `  ${part}`), "</figure>"];
    return [`<div${align}>`, "  <figure>", ...parts.map((part) => `    ${part}`), "  </figure>", "</div>"];
  }
  if (side === "left" && !href && !was?.wrapper) return [picture];
  const tag = was?.wrapper ?? "p";
  const align = side === "left" && was?.wrapper && was.aligned === null ? "" : ` align="${side}"`;
  if (was?.oneLine) return [`<${tag}${align}>${picture}</${tag}>`];
  return [`<${tag}${align}>`, `  ${picture}`, `</${tag}>`];
}

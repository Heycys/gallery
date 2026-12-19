import { parse } from "parse5";
import { parseReport } from "../render/report-tree.mjs";
import { iconKind, iconMarkup } from "../shared/emoji/icon-value.mjs";
import { escapeAttribute } from "../shared/escape.mjs";
import { folderPictureUrl, iconImageFile } from "../shared/media.mjs";
import { REMOTE_OFF, remotePicture } from "../shared/remote-picture.mjs";
import { withoutDraftNote } from "../formats/gallery-html/index.mjs";

// A local folder's document page as it is served, from its format's view (docs/folders.md "The page"): the view's
// text stays as the format made it (the stage that edits writes back from it), and what only serving it needs is
// done here, on a copy, before the shared pipeline (page-pipeline.mjs) renders it:
//   - each picture of a relative address (an image block, a picture amid words, a badge, an HTML block's <img>)
//     shown through the folder's media route, /__gallery/folder/file/<doc id>?src=<the address as written>, the
//     address as written kept in data-ge-src (as a workspace's page keeps its assets/ references: render/media-ref.mjs);
//     an embed of Obsidian's (data-md-wiki) asks the route to look for it as Obsidian does (&wiki=1); a web address
//     is the page's to load (远程图片照常显示), unless the folder's settings say no (stage P4b, `remote` false: a grey
//     picture of its own in its place, its address kept in data-ge-src for what a commit writes, marked data-md-remote);
//   - the page's icon (the folder's meta.json: shown, never written in this stage) first in its header, in the
//     markup of a document's icon (shared/emoji/icon-value.mjs): an emoji, an icon of the 图标 tab, or a picture of
//     the folder's state folder (assets/icon-…, served by the folder's icon route);
//   - a Gallery document's hint line (2b: the line a plain browser shows of its draft, src/formats/gallery-html/index.mjs
//     draftNote) taken off: Gallery's page is no plain browser's.
// The pictures are found as a browser reads the page (parse5, its places in the text), and only their src changes.

const WEB = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

// A text with no "<img" and no "<image" (in any case) has no <img> for the parser: an element's name is its start tag's (an
// <image> is made an <img>), never a character reference's, so that its tree is not read at all (md-s11: a page of megabytes
// with no picture). One without a byte order mark first is read as the render reads it (parseReport: the same tree), the tree
// the page's next steps read of the same text (render/report-tree.mjs sharingTrees).
const MAY_HOLD_IMAGES = /<im(?:g|age)/i;
function images(html) {
  if (!MAY_HOLD_IMAGES.test(html)) return [];
  const found = [];
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      if (child.tagName === "img") found.push(child);
      if (child.tagName === "template") continue;
      walk(child);
    }
  };
  walk(html.startsWith("\uFEFF") ? parse(html, { sourceCodeLocationInfo: true }) : parseReport(html));
  return found;
}

/**
 * The address a picture of document `docId` written `src` is served at: the folder's media route (`wiki`: found as
 * Obsidian finds an embed), which resolves it through the ResourceResolver (shared/media.mjs folderPictureUrl).
 */
export const mediaAddress = folderPictureUrl;

/** The address of a picture icon of the folder (its value assets/icon-…), served from the folder's state folder. */
export const iconAddress = (value) => `/__gallery/folder/icon?value=${encodeURIComponent(value)}`;

/**
 * The view `html` of document `docId` as it is served (above): its pictures' addresses, its icon (`icon`, a value of
 * shared/emoji/icon-value.mjs, or null for none; marked data-md-icon: the page's own, kept in Gallery's data folder,
 * never the file's, editor/components/icon/page.mjs), and on its big title (stage P2c) the file's name its empty title
 * says in grey (`untitled`: data-ge-untitled, the editor's placeholder; the read-only page writes it there) and
 * whether that name is the one 新建 gave it (`placeholder`: data-md-placeholder, which its first title renames once).
 * Pure.
 */
export function servedView(source, { docId, icon = null, untitled = null, placeholder = false, remote = true }) {
  const html = withoutDraftNote(source);
  const edits = [];
  for (const image of images(html)) {
    const place = image.sourceCodeLocation?.attrs?.src;
    const src = image.attrs.find((entry) => entry.name === "src")?.value;
    if (!place || src === undefined || !src.trim()) continue;
    if (image.attrs.some((entry) => entry.name === "data-ge-src")) continue; // shown already (a Gallery document's, by its place: folder-runtime.mjs galleryFiles)
    if (WEB.test(src.trim())) {
      if (!remote && remotePicture(src)) edits.push({ start: place.startOffset, end: place.endOffset, text: `src="${REMOTE_OFF}" data-ge-src="${escapeAttribute(src)}" data-md-remote="" title="${escapeAttribute(src)}"` });
      continue;
    }
    const wiki = image.attrs.some((entry) => entry.name === "data-md-wiki");
    edits.push({ start: place.startOffset, end: place.endOffset, text: `src="${escapeAttribute(mediaAddress(docId, src, wiki))}" data-ge-src="${escapeAttribute(src)}"` });
  }
  let out = html;
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, start) + text + out.slice(end);
  const kind = iconKind(icon);
  if (kind) {
    const markup = (iconImageFile(icon) ? `<div class="doc-icon"><img src="${escapeAttribute(iconAddress(icon))}" alt=""></div>` : iconMarkup(icon)).replace(/^<div class="doc-icon"/, `<div class="doc-icon" data-md-icon="" data-ge-icon="${escapeAttribute(icon)}"`);
    out = out.replace(/<header class="doc-header"[^>]*>/, (tag) => `${tag}${markup}`); // its tag as written, or as the editor marked it
  }
  // The page told the settings show no picture of the web (the editor's atoms built again from the file: folder-pictures.mjs).
  if (!remote) out = out.replace(/<main class="doc-page"(?=[\s>])/, (tag) => `${tag} data-ge-remote-off=""`);
  if (untitled !== null || placeholder) {
    const marks = `${untitled !== null ? ` data-ge-untitled="${escapeAttribute(untitled)}"` : ""}${placeholder ? ' data-md-placeholder=""' : ""}`;
    out = out.replace(/<h1 class="doc-title"(?=[\s>])/, (tag) => `${tag}${marks}`);
  }
  return out;
}

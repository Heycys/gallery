import { FOLDER_FILE_ROUTE, folderPictureUrl } from "../../shared/media.mjs";
import { REMOTE_OFF, remotePicture } from "../../shared/remote-picture.mjs";
import { workspaceAddress } from "../../shared/workspace-address.mjs";
import { t } from "../../shared/i18n/index.mjs";
import { BROKEN, STANDS_FOR, pictureAddress, pictureKey, stampedUrl } from "./assets-live.mjs";
import { tooltip } from "./tooltip.mjs";

// The pictures of a local folder's Markdown page the editor runs on (stage P2a-1; docs/folders.md "Editing"): the
// server serves every picture of a relative address through the folder's media route (src/server/folder-view.mjs
// servedView), but the editor builds a block's words again from its source as it opens it for editing
// (core.mjs prepareBlock), a read-only atom's picture among them (a badge, a picture amid words), whose address is then
// the file's again, which the page cannot load. Each such picture is pointed at the media route as the server points
// it, the address as written kept in data-ge-src; the atom's source, what a commit writes of it, stays the file's.
//
// A picture that does not show (md-blocks, 2026-12-13; the user's word: 没联网的文件夹里，占位也要好看、说清楚): one of the web
// the folder's settings do not show (显示远程图片 off: the server's grey stand-in, REMOTE_OFF), one that did not load (no
// network, a web address that is gone, a file of the folder that is not there) is a stand-in of the page's that says so in
// the UI's language: a picture amid words (a badge) a small grey pill of its words (its alt), as tall as a badge; any other
// (an image block's, an HTML block's) a grey box with a picture's mark crossed out and a line saying what happened; why and
// its address under the pointer. Its src is the stand-in's, the address as written kept in data-ge-src as for the server's
// stand-in (what a commit writes of the picture is that), marked data-ge-broken ("off", "unreachable", "missing"); nothing of it is
// the file's, and nothing opens it large (shared/zoom.mjs ZOOM_SKIP). One of a file that is not there keeps the address it stands for
// (STANDS_FOR), by which the picture itself takes its place once the file is (./pictures-live.mjs, ./assets-live.mjs); one of the web never does.

const WEB = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const OWN = /^data:image\/svg\+xml,/; // a stand-in's address (the server's, the page's)

/** The media route's address of a picture of document `slug` written `src` (`wiki`: an embed of Obsidian's: shared/media.mjs folderPictureUrl). */
const mediaAddress = (slug, src, wiki) => workspaceAddress(folderPictureUrl(slug, src, wiki));
// The same with the stamp the page heard last of it, for one whose file changed since the page loaded (never the picture kept of before).
const addressNow = (slug, src, wiki) => {
  const address = mediaAddress(slug, src, wiki);
  return stampedUrl(address, pictureKey(address));
};

const escapeXml = (text) => String(text).replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const svgUrl = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
// A text's width at 11px, roughly (a CJK character a square, others about 0.6 of one): what a pill is cut to.
const wordsWidth = (text, size) => [...text].reduce((sum, ch) => sum + (/[\u2e80-\uffef]/.test(ch) ? size : size * 0.6), 0);
const MARK = (x, y, scale = 1) => `<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="#8a8a8a" stroke-width="${1.6 / scale}" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="2" width="14" height="11" rx="2"/><path d="m2.5 11.5 3.5-4 2.5 2.5 2-2 3 3.5"/><path d="M0 0l16 15"/></g>`;

/** A picture amid words that does not show: a pill of its words, as tall as a badge. */
function pill(words) {
  const text = words.trim() || t("图片");
  const width = Math.ceil(22 + wordsWidth(text, 11) + 7);
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" viewBox="0 0 ${width} 20"><rect width="${width}" height="20" rx="4" fill="#8a8a8a" fill-opacity=".16"/>${MARK(6, 4, 0.75)}<text x="22" y="14" font-family="system-ui,-apple-system,'Segoe UI',sans-serif" font-size="11" fill="#8a8a8a">${escapeXml(text)}</text></svg>`);
}

/** Any other picture that does not show: a grey box, a picture's mark crossed out and what happened. */
function box(said) {
  const width = 320;
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="100" viewBox="0 0 ${width} 100"><rect width="${width}" height="100" rx="8" fill="#8a8a8a" fill-opacity=".12"/>${MARK(width / 2 - 12, 22, 1.5)}<text x="${width / 2}" y="76" text-anchor="middle" font-family="system-ui,-apple-system,'Segoe UI',sans-serif" font-size="13" fill="#8a8a8a">${escapeXml(said)}</text></svg>`);
}

// What a picture that does not show says: its line on the box, and why under the pointer.
const SAID = {
  off: () => [t("网上的图片没有显示"), t("这个文件夹的设置关了「显示远程图片」，网上的图片不去下载。")],
  unreachable: () => [t("网上的图片没有加载出来"), t("可能没有联网，或者这个地址已经打不开了。")],
  missing: () => [t("找不到这张图片"), t("文件夹里没有这个文件，或者它挪走了。")],
};

/** Show the pictures of the read-only atoms of `root` (the page's main) through the media route of document `slug`, as they come. */
export function showFolderPictures(root, slug) {
  // A picture built from the source carries an empty data-ge-src (prepareBlock marks every node of it so).
  // The folder's settings show no picture of the web (stage P4b: data-ge-remote-off on the page's main, servedView): an atom's
  // such picture is the grey stand-in, its address under the pointer, as the server serves it.
  const remoteOff = root.hasAttribute?.("data-ge-remote-off");
  // The addresses (with no stamp) found to be of no file: such an atom's picture built again (its block opened for editing) is its stand-in
  // at once, not asked for again and blank until it is refused. Once its file is told of, its address has a stamp and it is loaded.
  const gone = new Set();
  const point = (scope) => {
    for (const image of scope.querySelectorAll?.("[data-ge-atom] img[src]") ?? []) {
      const src = image.getAttribute("src").trim();
      if (remoteOff && !image.getAttribute("data-ge-src") && remotePicture(src)) {
        image.setAttribute("data-ge-src", src);
        image.setAttribute("src", REMOTE_OFF);
        broken(image, "off");
        continue;
      }
      if (image.getAttribute("data-ge-src") || !src || WEB.test(src) || src.startsWith("/")) continue;
      image.setAttribute("data-ge-src", src);
      const address = addressNow(slug, src, image.hasAttribute("data-md-wiki"));
      if (gone.has(address)) broken(image, "missing");
      else image.setAttribute("src", address);
    }
    // The server's stand-ins (an image block's, an HTML block's picture of the web, the settings showing none) say so too.
    for (const image of scope.querySelectorAll?.("[data-md-remote]") ?? []) broken(image, "off");
    if (scope.matches?.("[data-md-remote]")) broken(scope, "off");
  };
  // A picture that does not show, `why` ("off", "unreachable", "missing"): the page's stand-in in its place (above).
  const told = new WeakSet();
  function broken(image, why) {
    if (!image.isConnected && !root.contains(image)) return;
    const kept = image.getAttribute("data-ge-src") || image.getAttribute("src") || "";
    if (!image.getAttribute("data-ge-src")) image.setAttribute("data-ge-src", kept);
    const [line] = SAID[why]();
    const inline = Boolean(image.closest("[data-ge-atom]"));
    if (why === "missing") {
      const address = pictureAddress(image.getAttribute("src")) ?? (WEB.test(kept) || kept.includes(FOLDER_FILE_ROUTE) ? null : mediaAddress(slug, kept, image.hasAttribute("data-md-wiki")));
      if (address) {
        image.setAttribute(STANDS_FOR, address);
        gone.add(address);
      }
    }
    image.setAttribute(BROKEN, why);
    image.setAttribute("src", inline ? pill(image.getAttribute("alt") ?? "") : box(line));
    // Why, and its address, under the pointer (the server's stand-in says its address by its title: left so).
    if (told.has(image) || image.hasAttribute("title")) return;
    told.add(image);
    tooltip(image, () => (image.hasAttribute(BROKEN) ? SAID[image.getAttribute(BROKEN)]?.()[1] ?? null : null), () => image.getAttribute("data-ge-src") || null);
  }
  // A picture of the file's (in a block or an atom of it: not the page's icon, nothing of the page's own) that did not load:
  // of the web, or a file of the folder (the media route answered none).
  const Picture = root.ownerDocument.defaultView.HTMLImageElement;
  const ofFile = (image) => image instanceof Picture && Boolean(image.closest("[data-ge-unit], [data-ge-atom]")) && !image.hasAttribute(BROKEN) && !OWN.test(image.getAttribute("src") ?? "") && Boolean(image.getAttribute("src"));
  const failed = (image) => broken(image, remotePicture(image.getAttribute("data-ge-src") || image.getAttribute("src") || "") ? "unreachable" : "missing");
  root.addEventListener("error", (event) => {
    if (ofFile(event.target)) failed(event.target);
  }, true);
  point(root);
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1) point(node.parentElement ?? node);
  }).observe(root, { childList: true, subtree: true });
  // A picture that failed before the page's script listened (the server's page loads them first): one that cannot be
  // decoded once it is done (an SVG of no size of its own decodes all the same).
  for (const image of root.ownerDocument.images) {
    if (!root.contains(image) || !image.complete || image.naturalWidth > 0 || !ofFile(image)) continue;
    image.decode().catch(() => {
      if (ofFile(image)) failed(image);
    });
  }
}

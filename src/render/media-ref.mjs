import { createHash } from "node:crypto";
import fs from "node:fs";
import { diskFiles } from "../shared/disk-files.mjs";
import { escapeAttribute } from "../shared/escape.mjs";
import { attr, hasClass, walk } from "../shared/html-tree.mjs";
import { MEDIA_ROUTES, mediaAddress, mediaTypeOf, withStamp } from "../shared/media.mjs";
import { sameFile } from "../shared/same-file.mjs";
import { needPlace } from "../core/documents/place.mjs";
import { parseReport } from "./report-tree.mjs";
import { PURPOSE, ROUTE_PURPOSES, resolveResource } from "../core/resources.mjs";

// ---------- what a file of the folder is now ----------
//
// The preview names each file of a document's folder it shows by what the file is now: its address with
// ?v=<stamp> (servedUrl), the stamp read from the file's size and its times of writing and of change
// (fileStamp), so that a file written again under the same name (an Agent copying a new picture over
// assets/shot.png) is a new address. A browser never fetches an address a page has already used again
// while that page stays open (Chrome keeps what one document loaded for the document's whole life, whatever
// the answer's no-cache said), so a page that is not loaded anew showed the old picture until it was; with
// the stamp in the address, a page served or a block put in after the write names the new bytes, and the
// server tells the pages open of the new stamp (src/server/asset-news.mjs; the page swaps the address,
// src/editor/page/assets-live.mjs). The change time is in it as a copy may keep the time of writing of the
// file it copies (cp -p, Windows' CopyFile): any write changes it. What the stamp is of is the file's
// metadata, never its bytes (a 200 MB video is not read for it): a file written again with the same bytes
// is a new stamp, fetched once more.

/** A file's stamp from its stat (`size`, `mtimeMs`, `ctimeMs`): 12 hex digits. */
export const stampOfStat = ({ size, mtimeMs, ctimeMs }) => createHash("sha256").update(`${size} ${mtimeMs} ${ctimeMs}`).digest("hex").slice(0, 12);

/** The stamp of the file at `at` as it is now (stampOfStat), or null when no file is there. */
export function fileStamp(at) {
  const stat = fs.statSync(at, { throwIfNoEntry: false });
  return stat?.isFile() ? stampOfStat(stat) : null;
}

/**
 * The address the preview shows reference `ref` of the document at `place` at (src/core/resources.mjs resolveResource,
 * for `purpose`, the route's by default: its file, its real path held to the root, and its address by `route`), with
 * the file's stamp, ?v=<stamp> (none when the file is not there, what the checks say); null for a reference it may not
 * name (the rule refuses it, or its real path leaves the root: the reference then stays as written).
 */
export function servedUrl(route, place, ref, purpose = ROUTE_PURPOSES[route]) {
  const resource = resolveResource(place, ref, purpose, diskFiles);
  if (!resource.allowed) return null;
  const stamp = fileStamp(resource.path);
  return stamp ? withStamp(resource.url(route), stamp) : resource.url(route);
}

// A media address of the page with its stamp (servedUrl's): the old rule's path, ?v=, or the query's src, &v=.
const STAMPED = /\/__gallery\/edit\/[a-z]+\/[^/?#"'\s]+(?:\/assets\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\?v=|\?src=[^&#"'\s]*&v=)([0-9a-f]{12})(?![0-9a-f])/g;

/**
 * The stamps a page of document `slug` as rendered (`html`, the preview's) names the files of its folder by
 * (servedUrl's ?v=<stamp>, whatever the route), { <reference>: stamp } (assets/<name> of the old rule; the query's src
 * of the relative one): what its live script is told it shows (src/server/routes.mjs), read off the page by the one
 * reader of media addresses (shared/media.mjs mediaAddress), no file looked at again; a file the page names nowhere,
 * or by no stamp (one not there), is none of it.
 */
export function servedStamps(html, slug) {
  const stamps = {};
  const routes = Object.keys(MEDIA_ROUTES);
  const take = (text) => {
    for (const [address, stamp] of String(text).matchAll(STAMPED)) {
      const read = mediaAddress(address, { routes, whole: true });
      if (read && read.id === slug) stamps[read.value] = stamp;
    }
  };
  // Read where the page names a file, as the tree holds it (an attribute's value, a <style>'s rules): never the page's
  // words, where a document may write anything that looks like an address (docs/render.md "The trusted page").
  walk(parseReport(String(html)), (node) => {
    for (const { value } of node.attrs ?? []) if (value.includes("/__gallery/edit/")) take(value);
    if (node.tagName === "style") take(node.childNodes.map((child) => child.value ?? "").join(""));
  });
  return stamps;
}

// What the render modules of the media blocks (images.mjs, files.mjs, embeds.mjs) do to their
// references to files of the report's folder: <tag src="assets/<file>"> (or href). Each module finds
// its elements; this says where each shows. The preview serves the file where the server does (the
// page is at /generated/<slug>.html, where assets/ means nothing) and says the file it is in
// data-ge-<attribute> (the page editor works with that); a build and an export embed it as a data:
// URL, so the one file holds it. A reference that is no file of the folder the route serves, or whose
// file is not there, stays as it is. The page's icon (emoji.mjs) builds its own <img>, at the same
// route address (mediaUrl). Every other reference of the page (a picture in a table cell, a link to
// a file, a CSS background…) is asset-references.mjs's, shown after these by the same means.
//
// The elements are those of the report's parse tree (render/report-tree.mjs), so a tag is read as a
// browser reads it: any case, its attributes in double, single or no quotes, with spaces around "="
// or none, a ">" inside a quoted value, character references; the first of a name repeated the one
// that counts. Markup a comment, a script's text or a <textarea> merely spells is no element. What the
// checks find and what the embeds change is the same attribute: its value as the tree has it, its
// place in the file the tree's (`sourceCodeLocation`), rewritten in the file's own text.

/** The first element under `root` (itself left out) of the tag `tagName` with the class `name`, or null. */
export function firstElement(root, tagName, name) {
  let found = null;
  walk(root, (node) => {
    if (!found && node.tagName === tagName && hasClass(node, name)) found = node;
  });
  return found;
}

/**
 * The bytes of the file reference `ref` of the document at `place` names for `purpose`, or null (none there, or one it may
 * not name): resolved with the disk (its real path held to the root), opened, and read through that one handle only once
 * the reference, resolved again, names the very file the handle holds (its device and inode), so that a folder swapped
 * for a link to one outside the root between the check and the read hands nothing out of it.
 */
export function readResource(place, ref, purpose = PURPOSE.file) {
  const at = resolveResource(place, ref, purpose, diskFiles).path;
  if (!at) return null;
  let handle = null;
  try {
    handle = fs.openSync(at, "r");
    const ours = fs.fstatSync(handle, { bigint: true });
    if (!ours.isFile()) return null;
    const now = resolveResource(place, ref, purpose, diskFiles).path;
    const theirs = now ? fs.statSync(now, { bigint: true, throwIfNoEntry: false }) : null;
    if (!sameFile(ours, theirs)) return null;
    return fs.readFileSync(handle);
  } catch {
    return null;
  } finally {
    if (handle !== null) fs.closeSync(handle);
  }
}

/**
 * The file reference `ref` of the document at `place` names (for `purpose`: its route's, a file's by default) as an export
 * holds it, a data: URL of its media type (its name's: never a link's target's); or null when no such file is there, or
 * the reference names none it may. Read as readResource reads it.
 */
export function dataUrlOf(place, ref, purpose = PURPOSE.file) {
  const bytes = readResource(place, ref, purpose);
  return bytes ? `data:${mediaTypeOf(resolveResource(place, ref, purpose).target)};base64,${bytes.toString("base64")}` : null;
}

// The attribute shown: the preview's address and the file, or an export's data: URL; or null, when it
// stays as it is. `place`: the document's (src/core/documents/place.mjs), its fileId the route's, its references resolved
// there for the route's purpose (src/core/resources.mjs ROUTE_PURPOSES: a picture, a file, an embed's).
function shownAttribute(value, { attribute, route, place, mode }) {
  if (!resolveResource(place, value, ROUTE_PURPOSES[route]).allowed) return null;
  if (mode === "preview") {
    const url = servedUrl(route, place, value);
    return url && `${attribute}="${escapeAttribute(url)}" data-ge-${attribute}="${escapeAttribute(value)}"`;
  }
  const url = dataUrlOf(place, value, ROUTE_PURPOSES[route]);
  return url && `${attribute}="${url}"`;
}

/**
 * `html` with the `attribute` ("src" or "href") of each of `elements` (elements of its parse tree)
 * shown, the rest of its text as it is. `route`: which of the preview's routes serves it (MEDIA_ROUTES
 * in shared/media.mjs, which also says what it takes). `place`: the document's (src/core/documents/place.mjs: an
 * error without one). The text is put together once, in its order.
 */
export function showReferences(html, elements, { attribute, route, place: document, mode }) {
  needPlace(document, "showReferences");
  const places = elements
    .map((element) => ({ place: element.sourceCodeLocation?.attrs?.[attribute], value: attr(element, attribute) }))
    .filter(({ place }) => place)
    .sort((a, b) => a.place.startOffset - b.place.startOffset);
  const pieces = [];
  let cursor = 0;
  for (const { place, value } of places) {
    const shown = shownAttribute(value, { attribute, route, place: document, mode });
    if (shown === null || place.startOffset < cursor) continue;
    pieces.push(html.slice(cursor, place.startOffset), shown);
    cursor = place.endOffset;
  }
  pieces.push(html.slice(cursor));
  return pieces.join("");
}

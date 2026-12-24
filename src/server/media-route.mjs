import fs from "node:fs/promises";
import path from "node:path";
import { diskFiles } from "../shared/disk-files.mjs";
import { extensionOf, mediaAddress } from "../shared/media.mjs";
import { serveFound } from "../shared/http.mjs";
import { WHOLE_MOST, answerFile } from "./file-answer.mjs";
import { slugPattern } from "../shared/places.mjs";
import { pageFiles } from "../shared/pages.mjs";
import { sameFile } from "../shared/same-file.mjs";
import { needResolver } from "../core/documents/place.mjs";
import { PURPOSE, ROUTE_PURPOSES, resolveResource, resourcesIn, servingHeaders } from "../core/resources.mjs";

// The preview server's routes for the files of a document's folder, /__gallery/edit/<route>/<id>/assets/<file> (the old
// layout's) or /__gallery/edit/<route>/<id>?src=<reference> (the relative rule's: a path of the folder, ../figures/x.png)
// (one for all of them: the routes are MEDIA_ROUTES' names in shared/media.mjs, the addresses mediaUrl's, read back by
// mediaAddress). What a route serves is the ResourceResolver's to say (src/core/resources.mjs resolveResource, for the
// route's purpose, ROUTE_PURPOSES: a picture, a file, an embed's; its real path held to the root, a link out refused),
// and what it sends beyond the file's bytes its servingHeaders: an SVG picture under a sandbox of no permission, a file
// handed out for saving only, an embed's HTML in a sandbox (an opaque origin, never the editor's), a PDF as the browser
// shows one.

// A file of the folder with its stamp (render/media-ref.mjs stampOfStat: what the page's address names it by,
// ?v=<stamp>) its ETag, sent by ./file-answer.mjs answerFile (docs/folders.md "Sending a file's bytes"): a request that says it holds
// the bytes of the file's tag as it is now (`held`, If-None-Match) is answered 304, from the file's metadata alone, its bytes never
// read: a page loaded anew (a reload, the workbench's page swapped in) asks for each of its pictures again, and the ones that did not
// change are not sent again. A range of its bytes (a video or a sound sought: Range, If-Range) is answered 206 (preview's P2: a video
// a document holds can be sought; before it, every answer was the whole file from its first byte). It is read through one handle,
// opened first: with `still` (where the reference resolves now, the real path, or null when it no longer may), that path must
// name the very file the handle holds (its device and inode), so that a folder swapped for a link to one outside the root between
// the resolver's check and the read hands nothing out of it (the check and the open are two moments: the handle is one file), and so
// again as a large file is sent. A file of WHOLE_MOST bytes at most is read whole and looked at again after, a tag given only when it
// did not change meanwhile (an Agent writing it as it is read: its bytes then are no stamp's, and the next request reads it again); a
// larger one is sent from that handle as it is read, never held whole in the server's memory (Astra's security review of 2026-12-12,
// its media medium: a page of a few videos held each whole), cut off when the file changes or is swapped as it is sent.

export { WHOLE_MOST };

/** `file` opened and still the file `still` names: { handle (the caller's to close), before (its stat) }, or null. */
export async function openStamped(file, still) {
  const handle = await fs.open(file, "r").catch(() => null);
  if (!handle) return null;
  try {
    const before = await handle.stat().catch(() => null);
    if (!before?.isFile()) throw new Error("not a file");
    if (still) {
      const now = await still();
      const [ours, theirs] = await Promise.all([handle.stat({ bigint: true }).catch(() => null), now ? fs.stat(now, { bigint: true }).catch(() => null) : null]);
      if (!sameFile(ours, theirs)) throw new Error("not the file");
    }
    return { handle, before };
  } catch {
    await handle.close().catch(() => {});
    return null;
  }
}

/**
 * Answer `response` with the file at `file` (its stamp its ETag, above) and `headers`: 304 when `request`
 * holds its tag, 206 for a range of it, 404 when there is none (no `file` either): ./file-answer.mjs answerFile. The media
 * routes', a custom page's files', a page icon's picture of the document's folder (routes.mjs /__gallery/edit/icon) and a
 * preview's file (./file-preview.mjs). `still()`: where the file's reference resolves now (openStamped: the handle read must be
 * that file), given by every route that resolves one. `pinned`: the stamp the request names (a preview's ?v=), or null.
 */
export async function serveStamped(request, response, file, headers, still = null, { pinned = null } = {}) {
  const opened = file ? await openStamped(file, still) : null;
  if (!opened) return serveFound(response, null);
  return answerFile(request, response, { handle: opened.handle, stat: opened.before, headers, pinned, still });
}

/**
 * Answer `response` with the file of a document's folder `pathname` names (`query`, its search: the relative rule's
 * reference in src; the stamp a page names it by is no part of it: the file as it is now is sent), or with 404 when the
 * document's rule takes no such reference for the route's purpose or the file is not there (its real path out of the
 * root among them); false when `pathname` is none of these routes (shared/media.mjs mediaAddress, which reads what
 * mediaUrl makes). `places`: the runtime's documents (a resolver of src/core/documents/place.mjs: `placeOf(id)` the place
 * of the document the address names, null for an id no document has), the file where the place resolves its reference
 * (src/core/resources.mjs resolveResource, with the disk). `request`: its If-None-Match (serveStamped).
 */
export async function serveMedia(pathname, response, { places, request = null, query = "" }) {
  const { route, id: slug, value } = mediaAddress(pathname, { query }) ?? {};
  if (!route) return false;
  needResolver(places, "serveMedia");
  const place = places.placeOf(slug);
  const again = () => (place ? resolveResource(place, value, ROUTE_PURPOSES[route], diskFiles) : null);
  const resolved = again();
  const file = resolved?.allowed ? resolved.path : null;
  await serveStamped(request, response, file, servingHeaders(route, resolved?.target ?? value), () => again()?.path ?? null);
  return true;
}

// A custom page's own files, /pages/<slug>/assets/<file> (shared/pages.mjs pageFiles' assets/: a
// picture an Agent puts there for the page or a card, which the page writes assets/<file> and
// render/page-html.mjs withPageAssets addresses here): a file right in that folder by the old layout's rule of a
// folder's own files (src/core/resources.mjs, the page's folder its scope: no folder in it, no "..", its real path in
// the page's folder), a picture as its type says, the
// page's own stylesheet and script (.css, .js, .mjs: a page is free HTML, its look and code may stand in
// files of its own, PAGE_CODE) as such, any other file handed out for saving only, as the media routes'
// asset and file do; nothing else of the page's folder (its page.html, its page.json) is served by its path.
const PAGE_CODE = { css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8" };
const PAGE_ASSET = /^\/pages\/([^/]+)\/(assets\/[^/]+)$/;

/**
 * Answer `response` with the file of a custom page's assets/ `pathname` names (404 when there is none); false when it is no such route.
 * `root`: the asset folder whose pages/ holds the custom pages (the app host's, src/server/app-routes.mjs).
 */
export async function servePageAsset(pathname, response, { root, request = null }) {
  const [, slug, value] = PAGE_ASSET.exec(pathname) ?? [];
  if (!slug) return false;
  const scope = slugPattern.test(slug) ? resourcesIn(pageFiles(slug, root).folder) : null;
  const again = () => (scope ? resolveResource(scope, value, PURPOSE.file, diskFiles).path : null);
  const file = again();
  const code = PAGE_CODE[extensionOf(value ?? "")];
  await serveStamped(request, response, file, code ? { "Content-Type": code, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" } : servingHeaders(scope && resolveResource(scope, value, PURPOSE.picture).allowed ? "asset" : "file", value), again);
  return true;
}

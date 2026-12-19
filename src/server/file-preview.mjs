import path from "node:path";
import { ROUTE } from "../shared/media.mjs";
import { sendJson } from "../shared/http.mjs";
import { servingHeaders } from "../core/resources.mjs";
import { previewLimit, previewOf, typeOf } from "../shared/format-rows.mjs";
import { HEAD_BYTES, JPEG_MOST, imageSize } from "../shared/image-size.mjs";
import { answerFile, heldAlready, stampShaped } from "./file-answer.mjs";
import { openStamped } from "./media-route.mjs";

// The bytes of a file of a preview's kind (src/shared/format-rows.mjs PREVIEWS: a picture, a PDF, a sound, a video; docs/folders.md
// "Previews") for the workbench's file view: 全部文件's GET /__gallery/folder/entry-file?path=<relative>&v=<stamp> (./folder-entries.mjs
// entryFileAnswer, which says which file and how its path is held to the folder), and a preview grant's file later. Each answer:
//   - asked by the workbench's own page alone: a request another site's page makes (Sec-Fetch-Site but same-origin and none) 403
//     "origin"; and only for what its kind is shown by (its row's `served.dests`, Sec-Fetch-Dest: a picture's <img>, a sound's or a
//     video's element, a PDF's reader fetching it or the browser's own reader in a frame), anything else (a page at the top, a script, a
//     worker…) 403 "dest". A browser that says neither is answered (as the content source answers one).
//   - a file of no preview's kind, none there, or no longer the one its path names when it is opened (`still`): 404.
//   - past its kind's limits (previewLimit: its bytes; a picture's pixels, read from its head through the same handle, never decoded)
//     413 { reason: "large", large: "bytes" | "pixels" }: the workbench says so from its facts and never asks; nothing here decodes one.
//   - its bytes by ./file-answer.mjs answerFile: its stamp its tag, `v=` of a stamp's shape pinning it (412 "changed" once the file is
//     another version: the workbench asks its facts again), a range (a video sought, a large PDF read a part at a time) 206, If-Range,
//     If-None-Match 304, HEAD; cut off when the file changes or is swapped as it is sent; never held whole in memory.
//   - its headers by its kind: a picture, a sound, a video as a media route sends a picture (src/core/resources.mjs servingHeaders: a CSP
//     sandbox of no permission and nosniff, so an SVG opened on its own runs nothing), its media type its row's; a PDF as an embed's PDF
//     is sent (no sandbox: the browser's own reader does not run in one), inline. Each `Cache-Control: private, no-cache` (its tag makes a
//     return to it a 304).

/** What may ask for a preview's bytes beyond the workbench's own page: none (Sec-Fetch-Site; a request that says none is the reader's own). */
const SITES = new Set(["same-origin", "none"]);

/** The headers a file named `name` of preview row `row` is sent with (above). */
export function previewHeaders(row, name) {
  const own = row.served?.sandbox === false
    ? { ...servingHeaders(ROUTE.embed, name), "Content-Disposition": "inline" }
    : servingHeaders(ROUTE.asset, name);
  return { ...own, "Content-Type": typeOf(row, name), "Cache-Control": "private, no-cache" };
}

// Why the file `handle` holds (its stat `stat`, named `name`) is past row `row`'s limits, or null: its bytes; a picture's pixels, by its
// head (a JPEG's read up to JPEG_MOST to find its size).
async function largeOf(row, name, handle, stat, pixels) {
  const bytes = previewLimit(row, { name, size: stat.size });
  if (bytes || !pixels || row.sized !== true) return bytes;
  const read = async (length) => {
    const buffer = Buffer.alloc(Math.min(length, stat.size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead);
  };
  let size = imageSize(await read(HEAD_BYTES));
  if (size?.more && stat.size > HEAD_BYTES) size = imageSize(await read(JPEG_MOST));
  return size && !size.more ? previewLimit(row, { name, size: stat.size, width: size.width, height: size.height }) : null;
}

/**
 * Answer `request` (GET, HEAD) on `response` with the file at `file` (absolute; null: none), shown by the name `name` (its kind's, by its
 * extension), as above. `still()`: the path the file's name leads to now when it may still be sent (a plain file reached as its route
 * allows), else null: asked as it is opened and again as a large one is sent (./file-answer.mjs).
 */
export async function answerPreviewFile(request, response, { file, still, name = file ? path.basename(file) : "" }) {
  const site = request.headers?.["sec-fetch-site"];
  if (site !== undefined && !SITES.has(site)) return sendJson(response, 403, { ok: false, reason: "origin" });
  const row = file ? previewOf(name) : null;
  if (!row) return sendJson(response, 404, { ok: false, reason: "missing" });
  const dest = request.headers?.["sec-fetch-dest"];
  if (dest !== undefined && !row.served.dests.includes(dest)) return sendJson(response, 403, { ok: false, reason: "dest" });
  const opened = await openStamped(file, still);
  if (!opened) return sendJson(response, 404, { ok: false, reason: "missing" });
  let { handle } = opened;
  try {
    const sending = request.method !== "HEAD" && !heldAlready(request, opened.before);
    const large = await largeOf(row, name, handle, opened.before, sending);
    if (large) return sendJson(response, 413, { ok: false, reason: "large", large });
    const asked = new URL(request.url ?? "/", "http://127.0.0.1").searchParams.get("v");
    const taken = handle;
    handle = null;
    return await answerFile(request, response, { handle: taken, stat: opened.before, headers: previewHeaders(row, name), pinned: stampShaped(asked) ? asked : null, still });
  } finally {
    await handle?.close().catch(() => {});
  }
}

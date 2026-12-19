import { realpathSync } from "node:fs";
import path from "node:path";

// What Gallery's own origin refuses before anything is looked up of a request (docs/folders.md "Plain HTML", the security
// review of stage P5): its pages are this computer's 127.0.0.1 at a port, and so is every other server of this computer, a
// local folder's content source among them, a site the browser calls the same as Gallery's ("same-site": ports are no part
// of a site). Such a server's page could otherwise show Gallery's pages in a frame of its own, or open them, and what runs
// there is Gallery's origin.
//   - framedFromAway: a frame, an <embed> or <object> (Sec-Fetch-Dest) that another origin's page asks Gallery for
//     (Sec-Fetch-Site same-site or cross-site), and a page at the top that another port of this computer opens (same-site
//     document). Gallery's own frames are same-origin (its pages, a folder's at /~fp-<id>/); a command or a script of its own opens a page with no site at all (none); a link of a site
//     elsewhere to the workbench (cross-site document) still opens it. A browser that says nothing of it (no Sec-Fetch-*):
//     let through, as before.
//   - devServes: what npm run dev's Vite may answer of the paths Gallery's routes left to it. Its root is the whole
//     checkout, so it would hand out any file of it as it is, on Gallery's origin, with no policy (a local folder kept in
//     the checkout, a sample one among them: a page of it run there reads the token). It serves the workbench's
//     modules (src/workbench/, src/shared/), the packages and their prebundled copies (node_modules/, the cache folder
//     through /@fs/), the kit and vendors of public/ (/kit/, /vendor/) and Vite's own (/@vite/, /@id/, /@react-refresh),
//     never as a page (a document or a frame): the workbench's page is Gallery's route, and no file Vite holds is one.

const FRAMES = new Set(["iframe", "frame", "embed", "object", "fencedframe"]);

/** Whether a request to Gallery's origin (its headers) is one another origin's page started to frame Gallery, or another port's to open it at the top. */
export function framedFromAway(headers = {}) {
  const site = headers["sec-fetch-site"];
  if (site !== "same-site" && site !== "cross-site") return false;
  const dest = headers["sec-fetch-dest"];
  return FRAMES.has(dest) || (dest === "document" && site === "same-site");
}

/**
 * Whether a request to Gallery's origin (its headers) comes from an opaque origin (Origin: null): a sandboxed frame (a chart
 * frame of the chart sandbox, a document's embedded file, an isolated preview), a page of file:, a redirect across origins.
 * Gallery's own pages never send it: refused whatever it asks (stage 1e; docs/render.md "The trusted page").
 */
export const opaqueOrigin = (headers = {}) => String(headers.origin ?? "").trim().toLowerCase() === "null";

// The paths of the checkout Vite serves by their URL (posix, from its root), and Vite's own.
const SERVED = [/^\/src\/workbench\//, /^\/src\/shared\//, /^\/node_modules\//, /^\/kit\//, /^\/vendor\//, /^\/@vite\//, /^\/@id\//, /^\/@react-refresh(?:$|\?)/, /^\/__vite_ping$/];
const fold = (file) => (process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file));
// A folder by its path and by its real path (a worktree's node_modules is a junction to the checkout's: Vite names a file
// of it by where it really is).
const both = (folder) => {
  let real = folder;
  try {
    real = realpathSync.native(folder);
  } catch {}
  return [...new Set([fold(folder), fold(real)])];
};
const within = (file, folder) => file === folder || file.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

/**
 * Whether npm run dev's Vite may answer `pathname` (decoded, no query) for a request with `headers`: one of SERVED, or a
 * file through /@fs/ in the cache folder (`cacheDir`: its prebundled packages, when it is outside the checkout) or in the
 * checkout's node_modules (`root`); never a page (Sec-Fetch-Dest document or a frame), never anything else of the checkout.
 */
export function devServes(pathname, headers = {}, { root, cacheDir = null } = {}) {
  const dest = headers["sec-fetch-dest"];
  if (dest === "document" || FRAMES.has(dest)) return false;
  if (/(?:^|\/)\.\.(?:\/|$)|\\|\0/.test(pathname)) return false;
  if (SERVED.some((pattern) => pattern.test(pathname))) return true;
  const fs = /^\/@fs\/(.+)$/.exec(pathname);
  if (!fs) return false;
  const written = fs[1].replace(/^\/+/, "");
  const file = fold(/^[A-Za-z]:/.test(written) ? written : `/${written}`);
  const folders = [...(cacheDir ? both(cacheDir) : []), ...(root ? both(path.join(root, "node_modules")) : [])];
  return folders.some((folder) => within(file, folder));
}

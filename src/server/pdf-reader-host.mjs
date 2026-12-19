import { createHash } from "node:crypto";
import fs from "node:fs";
import { ASSETS, publicFileOf } from "../render/assets.mjs";
import { isReaderLibraryFile, READER_LIBRARY, readerLibraryFile, readerLibraryType } from "../render/pdf-assets.mjs";
import { policyText, readerPolicy } from "../core/security.mjs";

// The PDF reader's files, which the chart sandbox serves (src/server/chart-sandbox.mjs, the routes under /pdf/; docs/render.md
// "The PDF reader"): /pdf/<stamp>/reader.html, the page the workbench frames (<iframe sandbox="allow-scripts">), the reader's
// script and style (the kit's pdf-frame.js and pdf-frame.css) and pdf.js's files by the list of src/render/pdf-assets.mjs
// (/pdf/<stamp>/pdfjs/<its path in pdfjs-dist>), each read from the disk as it is asked for (the character maps and fonts are never
// held). No file of the user's is here: the bytes of a PDF come to the reader through its port, from the workbench.
//
//   - The stamp is of the contents of what starts the reader (its page, script, style, the library, its worker, its style; the
//     character maps and the rest come with the same pdf.js), so a kit built again or another pdf.js makes new addresses and each
//     answer is kept for good (immutable).
//   - The page's policy (src/core/security.mjs readerPolicy): `sandbox allow-scripts` (an opaque origin however it is framed: two
//     readers, or a reader and a document's isolated preview, share nothing), scripts, styles, pictures and fetches of this stamp's
//     addresses alone, its worker a blob: of its own that imports the library's, nothing of the web, no frame, no form, framed by
//     Gallery's pages alone: not by a page of the sandbox's own origin, where a document's code runs.
//   - A file loaded by that opaque origin is a cross-origin one to it (a module script, a fetch): Access-Control-Allow-Origin: null
//     says a sandboxed frame may read it. They are public files of an open library; no answer takes a cookie.

const IMMUTABLE = "public, max-age=31536000, immutable";
const assetOf = (id) => ASSETS.find((asset) => asset.id === id);
/** What the sandbox calls the reader's own files, and the kit's asset each is. */
const OWN = Object.freeze({ "pdf-frame.js": "pdf-frame", "pdf-frame.css": "pdf-frame-styles" });
const OWN_TYPES = Object.freeze({ "pdf-frame.js": "text/javascript; charset=utf-8", "pdf-frame.css": "text/css; charset=utf-8" });

// The page: pdf.js first (the reader's script finds it as globalThis.pdfjsLib: modules run in their order), each loaded with CORS,
// as a module of an opaque origin must be. Its own style after the viewer's.
const READER_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>PDF</title><link rel="stylesheet" crossorigin href="pdfjs/legacy/web/pdf_viewer.css"><link rel="stylesheet" crossorigin href="pdf-frame.css"><script type="module" crossorigin src="pdfjs/legacy/build/pdf.min.mjs"></script><script type="module" crossorigin src="pdf-frame.js"></script></head><body><div id="pdf" tabindex="0"><div class="pdfViewer"></div></div></body></html>`;

/**
 * The reader's files for one chart sandbox: { stamp() (of the files as they are now; throws when one is not built), address(origin)
 * (the reader page's address, null when it has none), answer(pathname, …) (an answer to a request under /pdf/; false: not one of
 * these) }.
 */
export function createPdfReaderHost() {
  // Stamped again when a file changed (a kit built again under the dev server).
  let made = null;
  const stamp = () => {
    const sources = [...Object.entries(OWN).map(([name, id]) => [name, publicFileOf(assetOf(id))]), ...READER_LIBRARY.map((name) => [name, readerLibraryFile(name)])];
    const key = sources.map(([, file]) => { const stat = fs.statSync(file); return `${stat.size}:${stat.mtimeMs}`; }).join(" ");
    if (made?.key === key) return made.stamp;
    const hash = createHash("sha256").update(READER_PAGE);
    for (const [name, file] of sources) hash.update(`\u0000${name}\u0000`).update(fs.readFileSync(file));
    made = { key, stamp: hash.digest("hex").slice(0, 16) };
    return made.stamp;
  };
  return {
    stamp,
    address(origin) {
      try {
        return `${origin}/pdf/${stamp()}/reader.html`;
      } catch {
        return null;
      }
    },
    /**
     * Answer `request` for `pathname` (under /pdf/): `origin` the sandbox's, `framers` Gallery's origins (null: none yet), `page`
     * the sandbox's way to answer a page a frame alone may load, `plain` its way to refuse.
     */
    answer(pathname, { request, response, origin, framers, page, plain }) {
      const parts = /^\/pdf\/([0-9a-f]{16})\/([\w./-]+)$/.exec(pathname);
      if (!parts) return plain(response, 404);
      let now;
      try {
        now = stamp();
      } catch {
        return plain(response, 503);
      }
      const [, asked, name] = parts;
      if (asked !== now) return plain(response, 404);
      if (name === "reader.html") return framers ? page(READER_PAGE, policyText(readerPolicy(framers, `${origin}/pdf/${now}/`)), IMMUTABLE) : plain(response, 403);
      const library = name.startsWith("pdfjs/") ? name.slice("pdfjs/".length) : null;
      const file = Object.hasOwn(OWN, name) ? publicFileOf(assetOf(OWN[name])) : library && isReaderLibraryFile(library) ? readerLibraryFile(library) : null;
      if (!file) return plain(response, 404);
      const head = request.method === "HEAD";
      const stream = fs.createReadStream(file);
      stream.once("error", () => (response.headersSent ? response.destroy() : plain(response, 404)));
      stream.once("open", (descriptor) => fs.fstat(descriptor, (error, stat) => {
        if (error || !stat.isFile()) { stream.destroy(); return response.headersSent ? response.destroy() : plain(response, 404); }
        response.writeHead(200, {
          "Content-Type": library ? readerLibraryType(library) : OWN_TYPES[name], "Content-Length": stat.size, "Cache-Control": IMMUTABLE, "X-Content-Type-Options": "nosniff",
          "Access-Control-Allow-Origin": "null", "Cross-Origin-Resource-Policy": "cross-origin", "Content-Security-Policy": "default-src 'none'; sandbox",
        });
        if (head) { stream.destroy(); return response.end(); }
        return stream.pipe(response);
      }));
      response.once("close", () => stream.destroy());
      return undefined;
    },
  };
}

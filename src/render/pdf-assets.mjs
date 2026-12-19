import path from "node:path";
import { pdfjsDirectory, projectRoot } from "../shared/paths.mjs";

// What the PDF reader loads of pdf.js (docs/render.md "The PDF reader"), listed once: the chart sandbox serves these files by
// these names and no other (src/server/pdf-reader-host.mjs), read from the pdfjs-dist package in a source checkout and from the
// release's copy in vendor/pdfjs/ (src/cli/release-build.mjs copies readerLibraryCopies()), at the same relative paths, which are
// pdfjs-dist's own. The reader's own script and style are the kit's (src/render/assets.mjs pdf-frame, pdf-frame-styles: pdf.js's
// viewer, pdf_viewer.mjs, is in the script).
// None of pdf.js's JavaScript sandbox (quickjs: a PDF's own scripts never run), nor the fallbacks for a browser with no WebAssembly.

/** The pdf.js library, its worker and its viewer's style: what the reader cannot start without. */
export const READER_LIBRARY = Object.freeze(["legacy/build/pdf.min.mjs", "legacy/build/pdf.worker.min.mjs", "legacy/web/pdf_viewer.css"]);
// The folders the reader reads a file of as a PDF needs it: the character maps (Chinese, Japanese, Korean), the standard fonts a
// PDF does not carry, the image and color decoders, the color profile for CMYK, the pictures of its viewer's (a page loading, a note's icon).
const READER_FOLDERS = Object.freeze([
  ["cmaps", /^[\w-]+\.bcmap$/],
  ["standard_fonts", /^[\w-]+\.(?:pfb|ttf)$/],
  ["wasm", /^(?:openjpeg|jbig2|qcms_bg)\.wasm$/],
  ["iccs", /^[\w-]+\.icc$/],
  ["legacy/web/images", /^(?:annotation-[\w-]+\.svg|loading-icon\.gif)$/],
]);
// What the release copies beside what it had (the import's: pdf.min.mjs, its worker, cmaps/, standard_fonts/): each a file or a
// pattern of a folder's, with the licences of what it names.
const COPIES = Object.freeze([
  ["legacy/web", /^pdf_viewer\.css$/],
  ["legacy/web/images", READER_FOLDERS[4][1]],
  ["wasm", /^(?:(?:openjpeg|jbig2|qcms_bg)\.wasm|LICENSE_\w+)$/],
  ["iccs", /^(?:[\w-]+\.icc|LICENSE)$/],
]);

const TYPES = Object.freeze({ ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".gif": "image/gif", ".ttf": "font/ttf" });

/** Where pdf.js is here: the release's vendor/pdfjs/, else the pdfjs-dist package. */
export const pdfjsRoot = pdfjsDirectory ?? path.join(projectRoot, "node_modules", "pdfjs-dist");

/** Whether `name` ("cmaps/GBK-EUC-H.bcmap") is a file the reader may ask for, by its name alone: one name of a folder listed, nothing of "..". */
export function isReaderLibraryFile(name) {
  if (READER_LIBRARY.includes(name)) return true;
  const slash = name.lastIndexOf("/");
  return READER_FOLDERS.some(([folder, names]) => folder === name.slice(0, slash) && names.test(name.slice(slash + 1)));
}
/** The file `name` (isReaderLibraryFile) is, and its media type. */
export const readerLibraryFile = (name) => path.join(pdfjsRoot, ...name.split("/"));
export const readerLibraryType = (name) => TYPES[path.extname(name)] ?? "application/octet-stream";

/** The files of pdfjs-dist's `listed(folder)` (the names in it) the release copies for the reader, by their paths in it. */
export const readerLibraryCopies = (listed) => COPIES.flatMap(([folder, names]) => listed(folder).filter((name) => names.test(name)).sort().map((name) => `${folder}/${name}`));

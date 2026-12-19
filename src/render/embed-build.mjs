import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { EMBED_SCRIPT, EMBED_STREAM_SCRIPT, EMBED_TEXT_SCRIPT } from "../shared/embed.mjs";
import { packageRoot } from "../shared/paths.mjs";

// The embed page's script (docs/embed.md "The embed and its two protocols"): src/editor/page/embed-page.mjs and what it
// imports (its parts, src/editor/page/embed-page/; the embed's messages, src/shared/embed.mjs and embed-wire.mjs; quotes,
// src/shared/host-quote.mjs; a Markdown file's lines, src/formats/markdown/lines.mjs) made one
// self-contained browser script, written beside the kit's files as kit/embed.js whenever the kit is built (./pipeline.mjs
// writeSharedAssets: npm run dev's predev, the browser tests, the release's build). Only the embed source serves it
// (src/server/embed-source.mjs, at a panel's capability address), to the snapshot's page there, whose policy runs a script of its
// own origin alone (script-src 'self': no inline script, no module graph to resolve).
// Beside it, the text page's module (kit/embed-text.js: src/editor/page/embed-text.mjs, docs/folders.md "Editing in the embed"):
// one ES module of its own, which the page's script imports only on a page of a text's lines (its source view, a data file's raw
// lines) and which imports the text surface at the address the page's data names (kit/surface/surface.js, CodeMirror's: never
// bundled in here, one copy of CodeMirror for both); a rendered page never loads it.
// And the windowed page's module (kit/embed-stream.js: src/editor/page/embed-stream.mjs, docs/folders.md "A large text in the
// embed"): one ES module of its own too, the folders' stream page (src/editor/page/text-view/stream.mjs) and its parts in it, which
// the page's script imports only on a page of a large text (2 to 20 MB); it loads neither CodeMirror nor a renderer.

/** The script's source: the page module it is made of. */
export const EMBED_ENTRY = path.join(packageRoot, "src", "editor", "page", "embed-page.mjs");
/** The text page's module's source. */
export const EMBED_TEXT_ENTRY = path.join(packageRoot, "src", "editor", "page", "embed-text.mjs");
/** The windowed page's module's source. */
export const EMBED_STREAM_ENTRY = path.join(packageRoot, "src", "editor", "page", "embed-stream.mjs");

/** kit/embed.js, kit/embed-text.js and kit/embed-stream.js built into the kit's folder `kit` (./pipeline.mjs writeSharedAssets, which builds nothing in the release). */
export async function writeEmbedScript(kit) {
  const options = { absWorkingDir: packageRoot, bundle: true, write: false, platform: "browser", target: "es2022", minify: true, legalComments: "none", logLevel: "warning" };
  const [page, text, stream] = await Promise.all([
    build({ ...options, entryPoints: [EMBED_ENTRY], format: "iife" }),
    build({ ...options, entryPoints: [EMBED_TEXT_ENTRY], format: "esm" }),
    build({ ...options, entryPoints: [EMBED_STREAM_ENTRY], format: "esm" }),
  ]);
  await fs.mkdir(kit, { recursive: true });
  await fs.writeFile(path.join(kit, EMBED_SCRIPT), page.outputFiles[0].contents);
  await fs.writeFile(path.join(kit, EMBED_TEXT_SCRIPT), text.outputFiles[0].contents);
  await fs.writeFile(path.join(kit, EMBED_STREAM_SCRIPT), stream.outputFiles[0].contents);
}

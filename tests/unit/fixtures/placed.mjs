import path from "node:path";
import { makePlace } from "../../../src/core/documents/place.mjs";
import { scratchDocuments } from "../../../src/cli/scratch-documents.mjs";

// What the unit files give the render, the checks and the exports of a test's documents, as a runtime does (docs/internals.md
// "Core contracts": the resolver of places and the look service made once and handed in), in one place instead of a copy in each
// file. A test's folder of documents is laid out as a command's scratch folder is (src/cli/scratch-documents.mjs: each document
// <root>/<name>/doc.html with its doc.json beside it), registered under no folder id; a link of one of its documents leads to no
// other (a folder's links are its runtime's: tests/unit/folder-env.mjs openFolder).

/** The documents of the folder at `root`: { directory, places, looks } (what loadReports, offlineReports and the rest take). */
export const documentsOf = (root) => scratchDocuments(root);

/** Document `slug`'s place in the folder at `root`, with its folder's resolver and look service: what a renderer takes. */
export const placed = (slug, root) => {
  const { places, looks } = documentsOf(root);
  return { place: places.placeOf(slug), places, looks };
};

/**
 * The place of a document in folder `dir` whatever its name (a check's scratch folder, __check__, no slug), with the
 * resolver and look service of the folder above: a test's own, made whole (makePlace).
 */
export const placedFolder = (dir) => {
  const { places, looks } = documentsOf(path.dirname(dir));
  const place = makePlace({ fileId: path.basename(dir), folderId: null, sourcePath: path.join(dir, "doc.html"), baseDir: dir, resourceRoot: dir, locationRevision: "a test's" });
  return { place, places, looks };
};

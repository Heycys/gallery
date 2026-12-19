import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { makePlace } from "../core/documents/place.mjs";
import { effectiveLook } from "../shared/document-look.mjs";
import { isSlugName } from "../shared/places.mjs";
import { workspaceLook } from "../shared/workspace-look.mjs";

// The documents of a scratch folder a command renders in, { directory, places, looks } as render/pipeline.mjs offlineReports and the
// checks take them (docs/internals.md "Core contracts"): gallery block check's copy of a package and the pages it reads of its folder
// (./component-check.mjs, ./component-look.mjs), a block's picture (./block-picture.mjs). Each document of it a folder of its own at
// its root (<root>/<name>/doc.html, doc.json beside it), as a scratch folder is laid out (src/shared/places.mjs scratchWorkspace).
// 0.5.0 (5a-G): the old layout's adapters of the core (core/documents/workspace-places.mjs, and ./workspace-documents.mjs that
// gave them to the commands) went with the workspaces; a scratch folder's documents are the commands' own, made here. Its resolver
// knows no folder id (no registry knows a scratch folder), and a link of one of its documents leads to no other.

// What a link of a scratch document names: nothing (no document of a scratch folder is linked to by another).
const NONE = Object.freeze({ address: null, workbench: false, fileId: null, name: null, block: null, place: null, stray: false });

// A place's location revision (core/documents/place.mjs): a short hash of its source's path, opaque, as the old layout's was.
const revisionOf = (sourcePath) => createHash("sha256").update(sourcePath).digest("hex").slice(0, 12);

// What the document at `place` says of its own look, read of the doc.json beside it: { own (null for none), instructions, reads }
// (`reads` false while the file is half written).
function ownLook(place) {
  try {
    const metadata = JSON.parse(readFileSync(path.join(place.baseDir, "doc.json"), "utf8"));
    const reads = Boolean(metadata) && typeof metadata === "object" && !Array.isArray(metadata);
    return { own: reads ? (metadata.look ?? null) : null, instructions: reads && metadata.instructions === true, reads };
  } catch (error) {
    return { own: null, instructions: false, reads: error.code === "ENOENT" && existsSync(place.sourcePath) };
  }
}

/**
 * The documents of scratch folder `root`: `places.placeOf(name)` the place of <root>/<name>/doc.html (null for a name no document
 * can have: shared/places.mjs isSlugName), `places.resolveLink` nothing; `looks.own(place)` its doc.json's look, `looks.shown(place)`
 * that over the default look (shared/workspace-look.mjs workspaceLook), none for a page of instructions.
 */
export function scratchDocuments(root) {
  const placeOf = (name) => {
    if (!isSlugName(name)) return null;
    const dir = path.join(root, name);
    const sourcePath = path.join(dir, "doc.html");
    return makePlace({ fileId: name, folderId: null, sourcePath, baseDir: dir, resourceRoot: dir, locationRevision: revisionOf(sourcePath), relativePath: `${name}/doc.html` });
  };
  const looks = Object.freeze({
    own: ownLook,
    shown: (place) => {
      const { own, instructions } = ownLook(place);
      return instructions ? {} : effectiveLook(own, workspaceLook(root));
    },
  });
  return Object.freeze({ directory: root, places: Object.freeze({ placeOf, resolveLink: () => NONE }), looks });
}

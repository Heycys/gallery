import path from "node:path";
import { chooseTarget, readReference, referenceHref, referencePath } from "../core/documents/references.mjs";
import { folderRoot, foldersShown } from "../shared/folders.mjs";
import { firstOf } from "../shared/in-slices.mjs";
import { FOLDER_PREFIX } from "../shared/project-id.mjs";
import { latestFirst } from "../workbench/index.mjs";

// The documents of every registered folder, as one library (3e; docs/folders.md
// "References between documents", "Cards across folders"): what a page block, "@" and the data cards name across folders.
// One for the server, made once as it is put together (./projects.mjs) and handed to each folder's runtime and the home
// workspace's routes; a PlaceResolver stays its folder's own (src/core/documents/place.mjs), this is the one door across
// them. It keeps nothing of its own: each folder's runtime says what of it may be referred to (`referable`: its Gallery
// documents and its Markdown documents, with their Native IDs where they have one), what a document's facts are
// (`documentFacts`, `everyFacts` and `recentFacts`, the cards': ./folder-facts.mjs), its text (`documentText`, a table card's) and writes its to-dos (`setTodos`); the rules
// of the reference itself are the core's (src/core/documents/references.mjs), pure.
//
//   session()                     the documents read once for what one request or one page asks (its lifetime: never kept
//                                 between requests, so a move is seen at the next): { documents(), resolve(from, { href,
//                                 target }), hrefFor(from, doc, { block }), folderName(project), reads() }; reads(): each
//                                 folder's read on its own, [{ project, name, read }] (`read` its promise: the folder as
//                                 documents() lists it, or null), so that what one folder holds up is waited for no longer than
//                                 its caller cares to ("@"'s list: 4b, the folder runtime's mentionsAnswer)
//   resolve(from, { href, target })  what a reference of the document at place `from` names: { found: doc, block } (`doc`:
//                                 { fileId, project, folderId, path, file, format, nativeId }), { candidates: [doc…], block },
//                                 { gone: true }, or null for a reference that names no document (an anchor, a web address)
//   facts(fileId) all() recent(limit) some(fileIds) text(fileId) setTodos(fileId, items) placeOf(fileId)   the cards' (null / [] for none)
//   listen(tell) / told(kinds)    what changed in a folder's documents, told the pages that read the cards (each runtime's tellData)
//   roots()                       the registered folders' roots (a moved document's links into them written for its new place)
//   running()                     0.5.2 双链: the registered folders whose runtimes are open now, [{ project, name, runtime }]: a
//                                 backlink or a peek asked of another folder, never one opened for it

/**
 * `folderIds()`: the project ids (fp-<folder id>) of the folders registered now; `runtimeOf(project)`: that folder's
 * runtime (./folder-runtime.mjs), made as its first request would, or null; `openOf(project)`: that runtime if it is open now, else
 * null (none made: running()); `rootOf(project)`: its root as the registry has it (none: its runtime's); `files`: the FileRegistry
 * (who a file id is); `platform`: how the files' paths compare (case folded on Windows and macOS).
 */
export function createDocumentLibrary({ folderIds = () => foldersShown() ?? [], runtimeOf, openOf = () => null, rootOf = (project) => folderRoot(project), files = null, platform = process.platform, logger = console } = {}) {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const fold = platform === "win32" || platform === "darwin";
  const keyOf = (file) => {
    const normal = pathApi.normalize(file);
    return fold ? normal.toLowerCase() : normal;
  };
  const listeners = new Set();

  // One registered folder's runtime with what it says may be referred to: { project, folderId, root, name, runtime, docs }, or null.
  async function readFolder(project) {
    const runtime = await runtimeOf(project).catch(() => null);
    if (!runtime?.referable) return null;
    const docs = await runtime.referable().catch((error) => {
      logger.warn?.(`[gallery] ${runtime.root}: its documents not read for the references: ${error.message}`);
      return [];
    });
    return { project, folderId: project.slice(FOLDER_PREFIX.length), root: runtime.root, name: pathApi.basename(runtime.root) || runtime.root, runtime, docs: docs.map((doc) => ({ ...doc, fileId: doc.id, project, folder: project, folderId: project.slice(FOLDER_PREFIX.length) })) };
  }
  // A folder's name before its runtime says it: its root's last part, as the registry has the root.
  const nameOf = (project) => {
    let root = null;
    try {
      root = rootOf(project);
    } catch {}
    return root ? pathApi.basename(root) || root : project;
  };
  // Each registered folder's read, on its own: [{ project, name, read }].
  const folderReads = () => (folderIds() ?? []).map((project) => ({ project, name: nameOf(project), read: readFolder(project) }));
  // Every registered folder, as readFolder gives each: [{ project, folderId, root, name, runtime, docs }].
  async function readFolders(reads = folderReads()) {
    return (await Promise.all(reads.map(({ read }) => read))).filter(Boolean);
  }

  function session() {
    let reads = null;
    let reading = null;
    const eachRead = () => (reads ??= folderReads());
    const folders = () => (reading ??= readFolders(eachRead()));
    // The documents by their file's key, and by their Native IDs.
    let indexes = null;
    const indexed = async () => {
      if (indexes) return indexes;
      const all = await folders();
      const byFile = new Map();
      const byNative = new Map();
      for (const folder of all) {
        for (const doc of folder.docs) {
          byFile.set(keyOf(doc.file), doc);
          if (doc.nativeId) byNative.set(doc.nativeId, [...(byNative.get(doc.nativeId) ?? []), doc]);
        }
      }
      return (indexes = { all, byFile, byNative });
    };
    // The registered folder file `file` is in, or null.
    const folderHolding = (all, file) => {
      const key = keyOf(file);
      let best = null;
      for (const folder of all) {
        const root = keyOf(folder.root);
        const inside = key === root || key.startsWith(root.endsWith(pathApi.sep) ? root : `${root}${pathApi.sep}`);
        if (inside && (!best || root.length > keyOf(best.root).length)) best = folder;
      }
      return best;
    };
    return {
      async documents() {
        return (await indexed()).all;
      },
      async resolve(from, { href, target = null }) {
        const reading = readReference(href);
        if (reading.kind !== "path" && reading.kind !== "file" && !(reading.kind === "self" && target)) return null;
        const { all, byFile, byNative } = await indexed();
        const root = from.resourceRoot ?? null;
        const file = reading.kind === "self" ? from.sourcePath : referencePath(from.baseDir, reading, { root, pathApi });
        const atPath = file ? byFile.get(keyOf(file)) ?? null : null;
        const hint = file ? folderHolding(all, file) : null;
        const nativeId = typeof target === "string" && target ? target.toLowerCase() : null;
        const chosen = chooseTarget({ nativeId, atPath, matches: nativeId ? byNative.get(nativeId) ?? [] : [], hintFolder: hint?.project ?? null });
        const block = reading.fragment || null;
        if (chosen.found) return { found: chosen.found, block };
        if (chosen.candidates) return { candidates: chosen.candidates, block };
        return { gone: true, block, inFolder: Boolean(hint) };
      },
      /** The reference the document at place `from` writes to document `doc` (a library document's). */
      hrefFor(from, doc, { block = null } = {}) {
        return referenceHref(from.baseDir, doc.file, { block, pathApi });
      },
      async folderName(project) {
        return (await folders()).find((folder) => folder.project === project)?.name ?? null;
      },
      async folderOf(project) {
        return (await folders()).find((folder) => folder.project === project) ?? null;
      },
      /** Each registered folder's read on its own, the session's (documents() waits for them all): [{ project, name, read }]. */
      reads() {
        return eachRead();
      },
    };
  }

  // The runtime of the folder file `fileId` is a document of, and its project id, or null.
  async function ownerOf(fileId) {
    if (typeof fileId !== "string" || !fileId) return null;
    const record = files?.get?.(fileId) ?? null;
    if (record?.folderId) {
      const project = `${FOLDER_PREFIX}${record.folderId}`;
      if (!(folderIds() ?? []).includes(project)) return null;
      const runtime = await runtimeOf(project).catch(() => null);
      return runtime?.knows?.(fileId) ? { project, runtime } : null;
    }
    return null;
  }

  // The facts each registered folder's runtime gives by `ask(runtime)`, one after another's (a folder that cannot say: none).
  async function factsOfEach(ask) {
    const found = await Promise.all((folderIds() ?? []).map(async (project) => {
      const runtime = await runtimeOf(project).catch(() => null);
      return runtime?.everyFacts ? ask(runtime).catch((error) => {
        logger.warn?.(`[gallery] ${runtime.root}: its documents not read for the cards: ${error.message}`);
        return [];
      }) : [];
    }));
    return found.flat();
  }
  // Every library document's facts; one reading of them shared by every ask made while it runs (the home's cards ask for the to-dos and
  // the statistics at once), until a change is told (told: an ask after it reads anew).
  let reading = null;

  const library = {
    // Registered project ids without enumerating any documents (for shortening copied links).
    folderIds,
    pageAddresses: (ids = folderIds() ?? []) => files?.pageAddresses?.(ids),
    session,
    resolve: (from, reference) => session().resolve(from, reference),
    /** Every library document's facts (the cards': src/workbench/index.mjs), each with its folder's project id. */
    all() {
      if (reading) return reading;
      const pending = factsOfEach((runtime) => runtime.everyFacts()).finally(() => {
        if (reading === pending) reading = null;
      });
      reading = pending;
      return pending;
    },
    /** The first `limit` of them by when their files were last written (latestFirst), no other document's text read for it. */
    async recent(limit) {
      return firstOf(await factsOfEach((runtime) => runtime.recentFacts(limit)), limit, latestFirst);
    },
    /** Those of documents `fileIds` that all() would have, no other document looked at. */
    async some(fileIds) {
      const facts = await Promise.all([...new Set(fileIds)].map(async (fileId) => (await ownerOf(fileId))?.runtime.documentFacts?.(fileId, { listed: true }).catch(() => null)));
      return facts.filter(Boolean);
    },
    async facts(fileId) {
      const owner = await ownerOf(fileId);
      return owner?.runtime.documentFacts ? owner.runtime.documentFacts(fileId).catch(() => null) : null;
    },
    /** Document `fileId`'s text as its pages see it ({ source, text }), or null. */
    async text(fileId) {
      const owner = await ownerOf(fileId);
      return owner?.runtime.documentText ? owner.runtime.documentText(fileId).catch(() => null) : null;
    },
    /** Document `fileId`'s to-dos checked (the edit engine's setTodos, in its folder's runtime): [status, answer], or null for none of the library's. */
    async setTodos(fileId, items) {
      const owner = await ownerOf(fileId);
      return owner?.runtime.setTodos ? owner.runtime.setTodos(fileId, items) : null;
    },
    /** Document `fileId`'s place (a picture icon's: the icon route), or null. */
    async placeOf(fileId) {
      const owner = await ownerOf(fileId);
      return owner?.runtime.placeOfDoc ? owner.runtime.placeOfDoc(fileId) : null;
    },
    /** The roots of the registered folders (absolute): the registry's, else (one it has not: a test's) its runtime's. */
    async roots() {
      const found = await Promise.all((folderIds() ?? []).map(async (project) => {
        const kept = (() => {
          try {
            return rootOf(project);
          } catch {
            return null;
          }
        })();
        return kept ?? (await runtimeOf(project).catch(() => null))?.root ?? null;
      }));
      return found.filter(Boolean);
    },
    /** Whether `fileId` is a document of the library. */
    async has(fileId) {
      return Boolean(await ownerOf(fileId));
    },
    /** 0.5.2 双链: the registered folders whose runtimes are open now ([{ project, name, runtime }], by `openOf`), none opened for it. */
    running() {
      return (folderIds() ?? []).flatMap((project) => {
        const runtime = openOf(project);
        return runtime ? [{ project, name: runtime.root ? pathApi.basename(runtime.root) || runtime.root : nameOf(project), runtime }] : [];
      });
    },
    /** `tell(kinds)` hears what kinds of the cards' facts changed in a folder's documents; returns what stops it. */
    listen(tell) {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    /** Kinds `kinds` of the facts changed in a folder's documents: every page that reads them told (the home's, every folder's). */
    told(kinds) {
      if (!kinds?.length) return;
      // A reading begun before the change is shared no more: the ask a telling brings reads anew (3e's second review: one
      // begun before it, still running, answered it with the facts of before, and no telling came after). The reading put
      // by keeps no answer anywhere (each runtime keeps its documents' facts by their files' size and time), so finishing
      // it overwrites nothing.
      reading = null;
      for (const tell of listeners) {
        try {
          tell(kinds);
        } catch (error) {
          logger.warn?.(`[gallery] the cards not told: ${error.message}`);
        }
      }
    },
  };
  return library;
}

import path from "node:path";

// A document's reference to another document (3e; docs/folders.md
// "References between documents"): the one form a file writes, what it is read as, and how its target is chosen. Pure:
// the runtime that knows the folders and their records (src/server/document-library.mjs) does the looking, here only
// the rules it goes by.
//
// The form, one for every page block (<a class="doc-link-mention">) Gallery writes into a Gallery document:
//
//   <a class="doc-link-mention" href="<path>[#<block id>]" data-doc-target="<Native ID>">Title</a>
//
//   href             the path from the document's folder to the target's file, "/" between its parts, each part as it is
//                    named but "%", "?" and "#" escaped (shared/resource-rules.mjs referenceOf's rule): "计划.html",
//                    "笔记/计划.html", "../../工作/计划.html" for a document of another folder. It is the path hint: what
//                    a reader of the file (an Agent, gallery read, a browser opening the file) follows, and what decides
//                    where the target is when nothing else does. A target on another drive (Windows: no relative path
//                    reaches it) is a file: URL of its absolute path.
//   data-doc-target  the target's Native ID (src/core/ids.mjs: a Gallery document's <meta name="gallery:id">), written
//                    wherever the target has one, in its folder or another: what finds it again once it moved or was
//                    renamed where the path no longer leads. A Markdown document has none (no place in its file keeps
//                    one): a reference to it is its path alone, and so is any a reader writes by hand without one.
//
// Never a file id (machine-local: src/core/ids.mjs), never an absolute path but across drives. A Markdown document's own
// references are plain relative links ([计划](../工作/计划.md)), read by the same path rule.
//
// Choosing (chooseTarget), for a reference with a Native ID:
//   1. the document at the path, when it has that Native ID;
//   2. else the one document of the registered folders that has it;
//   3. several (copies of one file): the one in the folder the path leads into, when exactly one is; else candidates,
//      never a guess;
//   4. none has it: the document at the path when it has no Native ID of its own (one not stamped yet), a single
//      candidate when it has another (never opened as if it were the one meant), else gone.
// A reference without one is its path alone: the document there, or gone.

/** The attribute of a page block that names its target's Native ID. */
export const TARGET_ATTRIBUTE = "data-doc-target";

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const decodedPart = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * What reference `href` says of where its target is, by its text alone:
 *   { kind: "self", fragment }                         an anchor alone (or nothing): the document itself
 *   { kind: "path", path, rooted, fragment }           a path from the document's folder ("/" between its parts, its
 *                                                      escapes undone); `rooted`: written from the folder's root ("/…")
 *   { kind: "file", path, fragment }                   a file: URL's absolute path (as the system writes it)
 *   { kind: "web" }                                    http, https, mailto, or "//…"
 *   { kind: "other" }                                  any other scheme
 * `fragment` is what follows "#", its escapes undone ("" for none).
 */
export function readReference(href) {
  const value = String(href ?? "").trim();
  const hash = value.indexOf("#");
  const fragment = hash < 0 ? "" : decodedPart(value.slice(hash + 1));
  const written = (hash < 0 ? value : value.slice(0, hash)).split("?")[0];
  const scheme = SCHEME.exec(value)?.[1].toLowerCase();
  if (value.startsWith("//")) return { kind: "web" };
  if (scheme === "http" || scheme === "https" || scheme === "mailto") return { kind: "web" };
  if (scheme === "file") {
    let rest = written.replace(/^file:/i, "");
    rest = rest.replace(/^\/\/(?:localhost)?(?=\/)/i, "");
    let file = decodedPart(rest);
    // file:///D:/x → D:/x (a drive's path); file:///home/x → /home/x
    if (/^\/[A-Za-z]:[\\/]/.test(file)) file = file.slice(1);
    return file ? { kind: "file", path: file, fragment } : { kind: "other" };
  }
  // A Windows drive letter is no scheme of a link ("D:/x" written by hand: an absolute path).
  if (scheme && !/^[A-Za-z]:[\\/]/.test(value)) return { kind: "other" };
  if (scheme) return { kind: "file", path: decodedPart(written), fragment };
  if (!written) return { kind: "self", fragment };
  const plain = decodedPart(written).replaceAll("\\", "/");
  return { kind: "path", path: plain, rooted: plain.startsWith("/"), fragment };
}

/**
 * The absolute path reference `reading` (readReference's) names, read from folder `fromDir` (the document's own) and,
 * for one written from the root ("/…"), from `root` (its folder's root); null for one that names no file (self, web,
 * other). `pathApi`: node:path's win32 or posix, as the files' system is (the runtime's platform).
 */
export function referencePath(fromDir, reading, { root = null, pathApi = path } = {}) {
  if (reading?.kind === "file") return pathApi.normalize(reading.path);
  if (reading?.kind !== "path") return null;
  const parts = reading.path.split("/").filter(Boolean);
  if (reading.rooted) return root ? pathApi.join(root, ...parts) : null;
  return pathApi.resolve(fromDir, ...parts);
}

const escapedPart = (part) => part.replace(/%/g, "%25").replace(/\?/g, "%3F").replace(/#/g, "%23");

/**
 * The reference a document in folder `fromDir` writes to the file `toFile` (absolute paths), with `block` its fragment
 * where given: a relative path, "/" between its parts and each part escaped (escapedPart); across drives (no relative
 * path reaches it) a file: URL of its absolute path.
 */
export function referenceHref(fromDir, toFile, { block = null, pathApi = path } = {}) {
  const relative = pathApi.relative(fromDir, toFile);
  const fragment = block ? `#${encodeURIComponent(block)}` : "";
  if (!relative || pathApi.isAbsolute(relative)) {
    const parts = pathApi.normalize(toFile).split(/[\\/]/).map((part, index) => (index === 0 && /^[A-Za-z]:$/.test(part) ? part : escapedPart(part)));
    const joined = parts.join("/");
    return `file://${joined.startsWith("/") ? "" : "/"}${joined}${fragment}`;
  }
  return `${relative.split(pathApi.sep).map(escapedPart).join("/")}${fragment}`;
}

/**
 * The target a reference names, chosen by the rules above. `nativeId`: its data-doc-target (null: none written);
 * `atPath`: the document at its path ({ nativeId, folder, … }, null for none); `matches`: the documents of the registered
 * folders with that Native ID; `hintFolder`: the folder its path leads into (null: none of them). Answers { found }
 * (a document), { candidates } (several, or one that may not be the one meant) or { gone: true }.
 */
export function chooseTarget({ nativeId = null, atPath = null, matches = [], hintFolder = null }) {
  if (!nativeId) return atPath ? { found: atPath } : { gone: true };
  if (atPath && atPath.nativeId === nativeId) return { found: atPath };
  if (matches.length === 1) return { found: matches[0] };
  if (matches.length > 1) {
    const here = hintFolder === null ? [] : matches.filter((match) => match.folder === hintFolder);
    return here.length === 1 ? { found: here[0] } : { candidates: matches };
  }
  if (atPath && !atPath.nativeId) return { found: atPath };
  if (atPath) return { candidates: [atPath] };
  return { gone: true };
}

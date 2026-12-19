import path from "node:path";
import { mediaTypeOf, mediaUrl } from "../shared/media.mjs";
import { atFolderRoot } from "./documents/legacy.mjs";
import { documentTarget, pageTarget, partsRefusal, purposeTakes, referenceOf, relativeTarget, relativeWords, rulesOf } from "../shared/resource-rules.mjs";

// The ResourceResolver: what a document's reference names, whether it may, and where the page and an export find it
// (docs/internals.md "Core contracts"). The preview, the editor, an
// export, the migration and the checks resolve through it, and every side effect resolves again: what reads a file (the
// media routes, an export's data: URLs, the stamps, the checks, the sizes of pictures) hands in the disk (`files`,
// shared/disk-files.mjs) so that its real path is held to the root too.
//
// Two rules (shared/resource-rules.mjs), which one the place's to say (resourceRule), never a caller's:
//   assets    the old layout's document (a Gallery workspace's: its source doc.html or report.html right in its folder,
//             which is its resource root): a file right in its assets/ folder, of a flat ASCII name, exactly as before
//             the resolver (behaviour unchanged until the migration, 4a, moves it to a single file)
//   relative  every other document's (a local folder's: its folder's root the resource root, its source's folder the
//             base): a path from the document's folder that stays in the root, "../figures/x.png", read as a browser
//             reads an address (query and fragment dropped, %-escapes read once, a backslash a "/"), no drive, UNC, NUL,
//             ":" or part ending in a dot or space (what a file system reads as another path), no hidden part
//
// The interface:
//   resolveResource(place, ref, purpose, files)  -> Resolution: { ref, allowed, path, url, kind, reason, target }
//     place     a DocumentPlace (./documents/place.mjs), or a scope { baseDir, resourceRoot } (resourcesIn: a check given
//               a folder alone, which has no file id and so no address, and no source: the old rule's)
//     ref       the reference as the document writes it
//     purpose   what it is for, one of PURPOSES: what types it takes (a picture is no embed)
//     files     the disk ({ realpath(file) -> string | null }, shared/disk-files.mjs diskFiles): given, the file's real
//               path (its links followed: a symbolic link, a junction) is held to the root's, and is the path; not given,
//               the answer is lexical alone, an address and no more (what reads the file resolves again with the disk)
//     allowed   whether it may be read: a reference the rule takes, of a type the purpose takes, in the root, no link out
//     path      its file's absolute path (its real path when `files` were given), null when not allowed
//     url       (route) -> the address the preview serves it at (shared/media.mjs mediaUrl, ROUTE_PURPOSES' route), or
//               null when not allowed or the place has no file id. The address's shape is not part of the contract
//               (a ../ reference's is in the query): what makes an address and what reads one back stand in one module,
//               src/shared/media.mjs (mediaUrl, mediaAddress)
//     kind      what it names: "file" (a file of the folder), "web" (http:, https:), "data" (a data: URL), "page" (a link,
//               purpose "link", to a document of the folder: shared/resource-rules.mjs DOCUMENT_EXTENSIONS), "none" (no
//               reference: empty, javascript:, another scheme)
//     reason    null when allowed, else one of REFUSALS
//     target    the file it names, a path from the document's folder ("/" between the parts), or null: what an
//               address carries and a move rewrites
//   resourceRule(place)                  -> "assets" | "relative" (null without a place)
//   fileReference(place, value)          -> the file a reference names wherever it stands (an attribute, a srcset, CSS),
//                                           by the place's rule, or null: what a check looks for to say why it fails
//   isFileReference(place, value)        -> whether the rule looks at a reference at all (an export embeds it, a check says
//                                           why it fails): the old rule's assets/…, the relative one's every path of the folder
//   locateResource(place, file, files)   -> where fileReference's file is (in the root; with `files` its real path, in the
//                                           root too), whether the rule takes it or not, or null: a check's look at a file
//                                           the rule refuses, to say why (assets/sub/x.png is there, but in a folder)
//   resourceProblem(place, ref, purpose, files) -> what a check says after the reference and a colon when it is refused
//   refOf(place, file)            -> the reference of the document at `place` that names absolute file `file`, or null
//                                    for one it may not name (the watcher's file read back as a reference)
//   placeRefs(place)              -> what the editor asks of the document's references (src/shared/document-refs.mjs, 2a):
//                                    { name, file(value, purpose), reference(value) } by the place's rule
//   uploadRef(place, { kind, sha256, extension })  -> where a new upload goes by default (UPLOAD_FOLDER, beside the
//                                    document, named by its content, uploadName): a product's choice, not the format's
//                                    rule: { ref, path, folder }
//   linkPlan(from, to, documents, { taken })  -> LinkPlan: what a move changes of the static references (below; 2a
//                                    wires it to a move)
//   servingHeaders(route, file)   -> the headers a media route sends a file with (ROUTE_PURPOSES): what runs (an HTML
//                                    file, an SVG's script) only ever in a sandbox, never in the page's origin

/** What a reference may be for: the routes of today's media (shared/media.mjs MEDIA_ROUTES) and the rest. */
export const PURPOSES = Object.freeze({
  picture: "an image the page shows (an image block, a cell's picture, a bookmark's icon or cover, a CSS background)",
  file: "a file block's file, or a link to a file to save",
  embed: "an embed block's HTML or PDF, shown in a sandboxed frame",
  icon: "a page icon's picture (no .ico)",
  link: "a link to another document, or to a block of one, or to a file",
  any: "a reference whose use is not known (the checks' look at every reference)",
});

/** The purposes by name (PURPOSE.picture …): what a caller passes. */
export const PURPOSE = Object.freeze(Object.fromEntries(Object.keys(PURPOSES).map((name) => [name, name])));

/** The purpose each media route serves a file for (shared/media.mjs MEDIA_ROUTES' names). */
export const ROUTE_PURPOSES = Object.freeze({ asset: "picture", file: "file", embed: "embed" });

/** Why a reference is refused (a Resolution's reason). */
export const REFUSALS = Object.freeze({
  root: "no resource root given: every reference refused",
  shape: "not a reference the rule takes (the old layout's: assets/<flat name>; the relative rule's: an address from the site's root, a hidden part, a folder)",
  outside: "越界: it leaves the resource root",
  escape: "链接逃逸: a symbolic link or a junction leads out of the root (its real path)",
  scheme: "协议: not a file of the folder (http:, data:, javascript:, file:, //host)",
  type: "类型: a type its purpose does not take",
  encoding: "编码绕过: an encoding or a separator that reads as another path (a drive, UNC, NUL, \":\", a part ending in a dot or a space)",
});

/** Where a new upload goes by default, relative to the document's folder, and the name it is kept under. */
export const UPLOAD_FOLDER = "assets";
export const uploadName = ({ kind, sha256, extension }) => `${kind}-${String(sha256).slice(0, 12)}${extension ? `.${extension}` : ""}`;

/**
 * What a move of a document changes of the references (1d, 2a): `rewrites`, the moved document's own static references
 * written anew from where it goes ([{ ref, to }]); `copies`, the files to take along across folder roots ([{ from, to }]),
 * or `refused` with why (a file of the same name there, a link to a page the new root cannot reach); `inbound`, the
 * documents whose links name it, each with its links' new text (`to` null: it will lead nowhere, from another root), for
 * the reader to look at before; `unknown`, what cannot be analysed (references a script or a stylesheet makes at run
 * time), said, never guessed.
 * @typedef {{ rewrites: { ref: string, to: string }[], copies: { from: string, to: string }[], inbound: { fileId: string, links: { from: string, to: string | null }[] }[], unknown: string[], refused?: string }} LinkPlan
 */

/**
 * @typedef {object} Resolution
 * @property {string} ref
 * @property {boolean} allowed
 * @property {string | null} path
 * @property {((route: string) => string) | null} url
 * @property {"file" | "web" | "data" | "page" | "none"} kind
 * @property {keyof typeof REFUSALS | null} reason
 * @property {string | null} target
 */

/** What reference `ref` names, by its form alone (a Resolution's kind). */
export function referenceKind(ref) {
  const text = typeof ref === "string" ? ref.trim() : "";
  if (!text || /^javascript:/i.test(text)) return "none";
  if (/^https?:/i.test(text)) return "web";
  if (/^data:/i.test(text)) return "data";
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return "none";
  return "file";
}

const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const samePath = (a, b) => path.relative(path.resolve(a), path.resolve(b)) === "";
// Two real paths compared as the disk tells names apart: macOS's (case and Unicode form alike: APFS, HFS+) folded first;
// Windows' path.relative folds case already.
const fold = (file) => (process.platform === "darwin" ? file.normalize("NFC").toLowerCase() : file);
// The old layout's two names of a document's source (<slug>/doc.html, report.html before Gallery 0.1: a scratch folder's
// document is laid out so, src/cli/scratch-documents.mjs): what tells its place from a local folder's.
const OLD_SOURCE = /^(?:doc|report)\.html$/;

/** The resources of the document folder at `directory` (what a check given a folder alone resolves its references in: the old rule's). */
export const resourcesIn = (directory) => Object.freeze({ fileId: null, baseDir: directory, resourceRoot: directory });

/**
 * The rule the references of the document at `place` go by (shared/resource-rules.mjs): "assets" for the old layout's
 * document (its source doc.html or report.html right in its base folder, which is its resource root) and for a scope of
 * resourcesIn (no source: a check given a document's folder alone, the old layout's alone does that); "relative" for
 * every other place (a local folder's document: a root above its folder, or a source of another name). Null without a
 * place. The old rule leaves with the old layout (5a): every place's rule is the relative one then.
 * Never "assets" for a source right at its folder's root (MF-16d: its relativePath a name alone, ./documents/legacy.mjs
 * atFolderRoot, the one rule's `root`): a root's doc.html or report.html (a Gallery document titled "report", a plain page) is no
 * old document, whose folder is always below a root, and goes by the folder's rule as the root's other files do. A place made
 * for an old document (the folder runtime's for a record the scan told one by that rule, its own folder its root) gives no
 * relativePath.
 */
export function resourceRule(place) {
  if (!place || typeof place.baseDir !== "string" || typeof place.resourceRoot !== "string") return null;
  if (!samePath(place.baseDir, place.resourceRoot)) return "relative";
  if (typeof place.sourcePath !== "string") return "assets";
  if (atFolderRoot(place.relativePath)) return "relative";
  return OLD_SOURCE.test(path.basename(place.sourcePath)) && samePath(path.dirname(place.sourcePath), place.baseDir) ? "assets" : "relative";
}

// The file at `file`, read on the disk `files`: { path (its real path, its links followed; the part not there yet put
// after the real path of the deepest folder that is), root (the root's real path, null for one not there), inside
// (whether the path stays in the real root) }. A root not there holds nothing to read: the lexical answer stands.
function realOf(file, root, files) {
  const realRoot = files.realpath(root);
  const rest = [];
  for (let at = file; ;) {
    const real = files.realpath(at);
    if (real !== null) {
      const full = rest.length ? path.join(real, ...rest.reverse()) : real;
      return { path: full, root: realRoot, inside: realRoot === null || inside(fold(realRoot), fold(full)) };
    }
    const up = path.dirname(at);
    if (up === at) return { path: file, root: realRoot, inside: true };
    rest.push(path.basename(at));
    at = up;
  }
}

// Why a file's real path (realOf's `real`) may not be read for `purpose`, though it stays in the root: its parts from the
// real root held to the rule of parts again (shared/resource-rules.mjs partsRefusal: a secret's name, or a hidden part
// for a file, an embed or a link: what a short name such as GIT~1, or a link to a folder of the root, hid from the
// reference's letters), or a folder Gallery keeps its own data in (`files.excluded()`: the data folder, the user's
// assets…) that a root holds (a home folder added: its data folder in it), but for a root in one (a state folder's own
// pictures). "shape", or null.
function realRefusal(real, purpose, files) {
  const within = real.root === null ? null : path.relative(real.root, real.path);
  if (within !== null && partsRefusal(within.split(path.sep), purpose)) return "shape";
  for (const kept of files.excluded?.() ?? []) {
    const own = fold(kept);
    if ((inside(own, fold(real.path)) || samePath(own, real.path)) && !(real.root !== null && (inside(own, fold(real.root)) || samePath(own, real.root)))) return "shape";
  }
  return null;
}

// The absolute path of target `target` (a path from the folder `baseDir`, "/" between its parts).
const joined = (baseDir, target) => path.join(baseDir, ...target.split("/"));

/**
 * Where reference `ref` of the document at `place` (a DocumentPlace, or a scope of resourcesIn) leads, for `purpose`
 * (PURPOSES): a Resolution, by the place's rule (resourceRule). A place with no resourceRoot refuses every reference.
 * With `files` (shared/disk-files.mjs diskFiles) its real path too: a link out of the root refuses it (escape), a real path
 * naming a secret or a hidden part the purpose takes none of (GIT~1, a junction to .git) or a folder Gallery keeps its own
 * data in refuses it (shape), a real name of a type the purpose takes none of refuses it (type: a link x.png to a page),
 * and the path given is the real one. Only an answer given the disk says a file may be read: a lexical one is an address.
 */
export function resolveResource(place, ref, purpose = "any", files = null) {
  const kind = referenceKind(ref);
  const refused = (reason, target = null) => Object.freeze({ ref, allowed: false, path: null, url: null, kind, reason, target });
  if (!place || typeof place.resourceRoot !== "string" || !place.resourceRoot || typeof place.baseDir !== "string") return refused("root");
  const rule = rulesOf(resourceRule(place));
  const reason = rule.refusal(ref, purpose);
  if (reason) return refused(reason);
  const target = rule.target(ref);
  const file = joined(place.baseDir, target);
  if (!inside(place.resourceRoot, file)) return refused("outside", target);
  let at = file;
  if (files) {
    const real = realOf(file, place.resourceRoot, files);
    if (!real.inside) return refused("escape", target);
    const hidden = realRefusal(real, purpose, files);
    if (hidden) return refused(hidden, target);
    // Of the purpose's type by its real name too: a link named x.png that leads to a page is no picture (and is sent as
    // none: a route takes its type of the reference's name, servingHeaders, and serves nothing the real name refuses).
    if (!purposeTakes(purpose, real.path)) return refused("type", target);
    at = real.path;
  }
  const id = typeof place.fileId === "string" ? place.fileId : null;
  // The address carries the reference as the old rule writes it, or the relative rule's target written back as one.
  const shown = rule.name === "assets" ? ref : referenceOf(target);
  return Object.freeze({
    ref, allowed: true, path: at, url: id === null ? null : (route) => mediaUrl(route, id, shown),
    kind: purpose === "link" && rule.name === "relative" && documentTarget(target) ? "page" : kind, reason: null, target,
  });
}

/** Whether the rule of the document at `place` looks at reference `value` at all (shared/resource-rules.mjs candidate). */
export const isFileReference = (place, value) => rulesOf(resourceRule(place)).candidate(value);

/**
 * The file reference `value` names wherever it stands, by the rule of the document at `place` (the old rule's
 * shared/media.mjs referencedFile: assets/… in any case, ./ before it, its query and fragment dropped, its %-escapes
 * read; the relative rule's target, in the root, written back as a reference, referenceOf: its %-escapes read once, here,
 * and never again by resolveResource, which it is handed to), or null: what a check looks for, to say why the rule
 * refuses it. Its name as a reader reads it is the resolution's `target`.
 */
export function fileReference(place, value) {
  const rule = rulesOf(resourceRule(place));
  const file = rule.reference(value);
  if (file === null || rule.name === "assets") return file;
  return inside(place.resourceRoot, joined(place.baseDir, file)) ? referenceOf(file) : null;
}

/**
 * Where file `file` (fileReference's) of the document at `place` is, whether the rule takes it or not: its absolute path
 * in the root (with `files`, its real path, in the real root too), or null for none there may be. A check's look at a
 * file the rule refuses, to say why (render/asset-references.mjs: assets/sub/x.png is there, but in a folder of assets/).
 */
export function locateResource(place, file, files = null) {
  if (typeof file !== "string" || !file || !place || typeof place.resourceRoot !== "string") return null;
  const target = resourceRule(place) === "assets" ? file : relativeTarget(file).target;
  if (target === null) return null;
  const at = resourceRule(place) === "assets" ? path.join(place.baseDir, target) : joined(place.baseDir, target);
  if (!inside(place.resourceRoot, at)) return null;
  if (!files) return at;
  const real = realOf(at, place.resourceRoot, files);
  return real.inside && !realRefusal(real, "any", files) ? real.path : null;
}

/**
 * What a check says after reference `ref` and a colon when the document at `place` may not name it for `purpose` (the old
 * rule's words, shared/media.mjs assetProblem, as before; the relative rule's and the root's, shared/resource-rules.mjs),
 * or null when it may.
 */
export function resourceProblem(place, ref, purpose = "any", files = null) {
  const resolved = resolveResource(place, ref, purpose, files);
  if (resolved.allowed) return null;
  const rule = rulesOf(resourceRule(place));
  if (rule.name === "assets" && ["scheme", "shape", "type"].includes(resolved.reason)) return rule.problem(ref, purpose);
  if (resolved.reason === "root") return "the document has no folder its files may be read from";
  return relativeWords(resolved.reason, purpose);
}

/**
 * The reference of the document at `place` that names absolute file `file` (the inverse of resolveResource: the
 * watcher's file read back), or null for a file no reference of it may name.
 */
export function refOf(place, file) {
  const relative = path.relative(place.baseDir, file).split(path.sep).join("/");
  const ref = resourceRule(place) === "assets" ? relative : referenceOf(relative);
  return resolveResource(place, ref, "file").allowed ? ref : null;
}

/**
 * What the editor asks of a reference of the document at `place` (src/shared/document-refs.mjs: its components, its commit's checks
 * and its page's tools), by the place's rule: { name (resourceRule's), file(value, purpose) (resolveResource's `allowed`,
 * lexical: its root held, no disk), reference(value) (the rule's file it names, or null), mention(href, target) (the rule's:
 * whether a page block may hold that address and data-doc-target, lexical, its root no limit) }.
 */
export function placeRefs(place) {
  const name = resourceRule(place) ?? "assets";
  const rule = rulesOf(name);
  return Object.freeze({ name, file: (value, purpose = "any") => resolveResource(place, value, purpose).allowed, reference: (value) => rule.reference(value), mention: (href, target = null) => rule.mention(href, target) });
}

/**
 * Where a new upload of `kind` (icon, image, file, embed; a bookmark's bookmark-icon, bookmark-cover) of the document at
 * `place` goes by default: { ref (what the document writes, assets/<name>), path (its file), folder (assets/ beside the
 * document) }, named by its content (uploadName: <kind>-<12 hex of its sha256>.<extension>). The same for either rule: a
 * product's choice, not a format's rule (a Markdown folder's attachments setting names another, server/folder-attachments.mjs).
 */
export function uploadRef(place, { kind, sha256, extension }) {
  const name = uploadName({ kind, sha256, extension });
  const folder = path.join(place.baseDir, UPLOAD_FOLDER);
  return Object.freeze({ ref: `${UPLOAD_FOLDER}/${name}`, path: path.join(folder, name), folder });
}

// ---------- a move's plan ----------

// A target written as a link (referenceOf, its spaces %20 too: a Markdown destination holds none bare).
const linkText = (target) => referenceOf(target).replace(/ /g, "%20");
// A reference's query and fragment, kept by a rewrite (#heading, ?v=…).
const tailOf = (value) => /[?#].*$/s.exec(String(value).trim())?.[0] ?? "";
// A destination's key, as a disk that tells no case or Unicode form apart compares names (Windows', macOS'): two copies
// whose keys agree land on one file.
const nameKey = (file) => path.resolve(file).normalize("NFC").toLowerCase();
// A path from folder `from` to absolute `file`, "/" between its parts.
const relativeTo = (from, file) => path.relative(from, file).split(path.sep).join("/");

/**
 * What a move of the document at place `from` to place `to` changes of the static references (a LinkPlan; 6.4 of the
 * plan; 2a wires it to the move). Pure: what is on the disk is the caller's to say. `documents`: the folder's documents
 * as [{ place, references, dynamic? }]: each one's static references as its file writes them (the moved one's among
 * them, by its file id: its own), and what it makes at run time (`dynamic`: a script's or a stylesheet's, described),
 * which no plan analyses. `taken(file)`: whether a file other than the one copied is at absolute `file` already (a copy
 * would overwrite it). `files`: the disk (shared/disk-files.mjs diskFiles), what a copy across roots is read by: each file
 * copied is its reference resolved with it (resolveResource: a picture's purpose for a picture, a file's for any other),
 * its real path the one copied, and one whose real path leaves the root (a junction) or names a secret (GIT~1, a link to
 * .git) refuses the move. The rules:
 *   - a document of the old layout moves with its folder (its assets/ goes along): its references to its own files stay;
 *   - in one root, every own reference to a file of the root (a picture, a file, another document) is written anew from
 *     where it goes; one that names the same file from there stays (a rename in the same folder copies nothing);
 *   - across roots, every own reference to a file that is no page (a picture, a file, a data file a page draws from) is
 *     copied into assets/ beside the new place (its name kept) and written to it; a name taken there, or two files of
 *     one name (their names compared as a disk that tells no case or Unicode form apart compares them), refuses the move, and so does a link to a page of the old root (HTML, Markdown: the new root cannot
 *     reach it), each said;
 *   - every other document's link to it is written anew from that document (`to` null when it is of another root than
 *     the new place: it will lead nowhere), for the reader to look at before.
 */
export function linkPlan(from, to, documents = [], { taken = () => false, files = null } = {}) {
  const plan = { rewrites: [], copies: [], inbound: [], unknown: [] };
  const crossing = !samePath(from.resourceRoot, to.resourceRoot);
  const whole = resourceRule(from) === "assets"; // its folder moves, its files with it
  const own = documents.find((document) => document.place?.fileId === from.fileId);
  const refusals = [];
  const named = new Map(); // a copy's destination (nameKey) -> { from: the file copied there, file: as the reference names it }
  for (const ref of new Set(own?.references ?? [])) {
    const { target, reason } = relativeTarget(ref);
    if (reason) continue; // a web address, a fragment, data: — nothing of the folder's
    const file = joined(from.baseDir, target);
    if (!inside(from.resourceRoot, file)) continue; // refused before the move as after: nothing to carry
    if (whole && inside(from.baseDir, file)) continue; // the old layout's assets/: moved along with its folder
    if (!crossing) {
      const moved = relativeTo(to.baseDir, file);
      if (moved !== target) plan.rewrites.push({ ref, to: `${linkText(moved)}${tailOf(ref)}` });
      continue;
    }
    if (pageTarget(target)) {
      refusals.push(`a link to ${target}, a document of the folder it leaves, which the new folder cannot reach`);
      continue;
    }
    // What is copied is what the reference may be read as: its real path in the root, no secret (with the disk, which a
    // copy across roots needs: a plan made without it copies nothing).
    if (!files) {
      refusals.push("a copy across folders is checked on the disk, and none was given (files)");
      continue;
    }
    const resolved = resolveResource(from, referenceOf(target), mediaTypeOf(target).startsWith("image/") ? "picture" : "file", files);
    if (!resolved.allowed) {
      refusals.push(`${target} may not be copied (${resolved.reason === "escape" ? "its real path leaves the folder" : "it names a hidden or secret file, by its name or its real path"})`);
      continue;
    }
    const source = resolved.path;
    const destination = path.join(to.baseDir, UPLOAD_FOLDER, path.basename(file));
    const key = nameKey(destination);
    const before = named.get(key);
    if (before !== undefined && !samePath(before.from, source)) refusals.push(`two files would be called ${path.basename(file)} (${relativeTo(from.resourceRoot, before.file)}, ${relativeTo(from.resourceRoot, file)})`);
    else if (before === undefined && taken(destination)) refusals.push(`${relativeTo(to.resourceRoot, destination)} is in the new folder already`);
    if (before === undefined) {
      named.set(key, { from: source, file });
      plan.copies.push({ from: source, to: destination });
    }
    plan.rewrites.push({ ref, to: `${UPLOAD_FOLDER}/${linkText(path.basename(file))}${tailOf(ref)}` });
  }
  for (const document of documents) {
    if (document === own || !document.place) continue;
    const links = [];
    for (const ref of new Set(document.references ?? [])) {
      const { target, reason } = relativeTarget(ref);
      if (reason || !samePath(joined(document.place.baseDir, target), from.sourcePath)) continue;
      // One of the new root's reaches it; an old layout's document links across its workspace's folders (the root of its own files alone).
      const reaches = samePath(document.place.resourceRoot, to.resourceRoot) || resourceRule(document.place) === "assets";
      links.push({ from: ref, to: reaches ? `${linkText(relativeTo(document.place.baseDir, to.sourcePath))}${tailOf(ref)}` : null });
    }
    if (links.length) plan.inbound.push({ fileId: document.place.fileId, links });
  }
  for (const what of own?.dynamic ?? []) plan.unknown.push(what);
  if (refusals.length) {
    plan.refused = [...new Set(refusals)].join("; ");
    plan.copies = [];
  }
  return plan;
}

// ---------- what a media route sends ----------

/**
 * The headers a media route sends file `file` with (`route`, ROUTE_PURPOSES' names; `file` the reference's target, never
 * the real path a link leads to, so that a link named x.png is sent as a PNG whatever it leads to): `asset` a picture as
 * its type says, under a sandbox of no permission and nosniff whatever its type (an <img> never runs a script; one opened
 * on its own, a frame, a link, runs nothing in the page's origin either, nor is read as another type); `file` handed out for saving only (never shown in the page's origin: an HTML or
 * SVG file would run there); `embed` an embed block's file in its frame: an HTML file sandboxed (an opaque origin, never
 * the editor's: its scripts run there alone), a PDF as the browser shows one.
 */
export function servingHeaders(route, file) {
  if (route === "asset") return { "Content-Type": mediaTypeOf(file), "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" };
  if (route === "embed") {
    return /\.pdf$/i.test(file)
      ? { "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" }
      : { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "sandbox allow-scripts allow-popups allow-forms allow-modals", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" };
  }
  return { "Content-Type": "application/octet-stream", "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" };
}

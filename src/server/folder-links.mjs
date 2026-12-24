import path from "node:path";
import { slugOf } from "../formats/markdown/anchors.mjs";
import { BLOCK_ID, blockIdsOf } from "../formats/markdown/block-ids.mjs";
import { wikiParts } from "../formats/markdown/render.mjs";
import { unescapeText } from "../shared/escape.mjs";
import { unresolvedSheet } from "../shared/folder-link-sheet.mjs";

// Where a link of a local folder's document leads (docs/folders.md "Links"; 2.3 and 3.6 of the plan), asked of the
// folder's runtime by the page when the reader clicks it (GET /__gallery/folder/resolve): the view names no other
// file (its first rule: a link's target is looked for when it is followed, never when the page is drawn).
//   - a Markdown link's address read as the file writes it, relative to the document's folder ("/…" from the
//     folder's root), its %-escapes undone; its #fragment a heading's anchor as GitHub writes it (anchors.mjs);
//   - a wikilink ([[笔记]], [[笔记#标题|别名]]) as Obsidian finds it: the exact path first (from the document's folder,
//     then from the root, .md added when it has no extension), then the one document of the folder of that name (one of
//     another ending, [[计划.html]], [[数据.csv]], by that very name first, else a note of that name and .md);
//     several of that name: none (the page says so), as Obsidian would ask;
//   - a wikilink that names no document, a file of the folder that is none (a picture, a PDF: Obsidian's other files, written
//     with their ending, GB SPEC 8.2): by its path from the document's folder, then from the root, then the one file of that
//     name in any folder (wikiFile);
//   - in a vault, a Markdown link whose path is not there read as Obsidian reads it, as a wikilink's target (GB SPEC 7.10: its
//     address undone of its %-escapes, the part before its # the linktext: .md left out, the one of its name in any folder);
//   - in a vault (Obsidian alignment S9), a link's `#^id` names a block of the note by its id, as Obsidian writes one (blockFor,
//     ../formats/markdown/block-ids.mjs), and `#A#B` that is no heading whole a heading B under heading A (headingFor's `nested`);
//   - http, https and mailto are the page's own to open; another scheme goes nowhere.
// A folder of an Obsidian vault added alone (K2 of the Obsidian alignment: the dialect's `vault`, `inner` its path in the
// vault, vaultInner) reads a path from the root as the vault does, from the vault's root: one into the folder (`inner/…`)
// its `inner/` taken off, any other one outside (a note of the vault elsewhere, which Gallery never reads: missing, never
// the folder's file that has the same path's end); a wikilink of a path read from neither is missing too (Obsidian writes a
// path only where a name is not enough), a file's (wikiFile) and a vault's Markdown link read as Obsidian reads it
// (vaultLinkTarget) as well.
// A vault's page knows too which of its links lead to nothing (missingLinks, by the same `inner`): the server draws them paler
// as it serves the page (viewLinks, unresolvedSheet: a sheet of the page's own, the view its file's alone), and the page asks for
// the links it comes to have (GET /__gallery/folder/link-status).
// Pure but for `exists`, `isFile` and `named`, which the runtime gives.

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const MARKDOWN = /\.(?:md|markdown)$/i;
const lower = (text) => String(text ?? "").toLowerCase();
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const decoded = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
// A path of the folder made plain: "/" between its parts, "." and ".." worked out; null when it climbs out of the folder.
function plain(relative) {
  const parts = [];
  for (const part of relative.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

/**
 * The path of folder `root` in the Obsidian vault above it (K2: `vault`, the dialect's way up to it, "../.."; the vault
 * found by the path as added, folder-scan.mjs vaultOf): its last folders, posix ("a/b"); "" for none (no vault, or the
 * vault itself).
 */
export function vaultInner(root, vault) {
  const up = typeof vault === "string" ? vault.split("/").filter((part) => part === "..").length : 0;
  if (!up || typeof root !== "string" || !root) return "";
  return path.resolve(root).split(/[\\/]+/).filter(Boolean).slice(-up).join("/");
}

/**
 * A path from the vault's root (posix, worked out) as a path of folder `inner` of the vault (vaultInner's): its `inner/`
 * taken off (upper and lower case alike, as a link is looked for); null for one outside the folder (the folder itself
 * among them) and for null. `inner` "": the path as it is.
 */
export function inVault(relative, inner) {
  if (relative === null || relative === undefined || !inner) return relative ?? null;
  const own = inner.split("/");
  const parts = relative.split("/");
  if (parts.length <= own.length || own.some((part, at) => lower(part) !== lower(parts[at]))) return null;
  return parts.slice(own.length).join("/");
}

/**
 * Where Markdown link `href` of the document at `from` (its relative path) leads: { kind: "web", href } (http,
 * https, mailto), { kind: "path", path, anchor } (a path of the folder, posix, worked out; `path` "" for the document
 * itself: an anchor alone), { kind: "outside" } (it climbs out of the folder), { kind: "unsafe" } (another scheme).
 * `root`: read from the root whatever it says (a vault's link, as Obsidian reads one); `inner`: a folder of a vault added
 * alone (vaultInner's), a path from the root read from the vault's (inVault: one not into the folder outside).
 */
export function linkTarget(from, href, { inner = "", root = false } = {}) {
  const value = String(href ?? "").trim();
  const scheme = SCHEME.exec(value)?.[1].toLowerCase();
  if (scheme) return scheme === "http" || scheme === "https" || scheme === "mailto" ? { kind: "web", href: value } : { kind: "unsafe" };
  if (value.startsWith("//")) return { kind: "web", href: `https:${value}` };
  const hash = value.indexOf("#");
  const written = (hash < 0 ? value : value.slice(0, hash)).split("?")[0];
  const anchor = hash < 0 ? "" : decoded(value.slice(hash + 1));
  if (!written) return { kind: "path", path: "", anchor };
  const relative = decoded(written).replaceAll("\\", "/");
  const rooted = root || relative.startsWith("/");
  const worked = plain(rooted ? relative : `${parentOf(from)}/${relative}`);
  const placed = rooted ? inVault(worked, inner) : worked;
  return placed === null ? { kind: "outside" } : { kind: "path", path: placed, anchor };
}

/**
 * The document wikilink `inside` (what stands between [[ and ]]) of the document at `from` names, among `docs`
 * ([{ id, path }]): { doc, heading } (doc null: the document itself, [[#标题]]), { ambiguous: [paths] } (several of
 * that name), or { missing: target }. `inner`: a folder of a vault added alone (vaultInner's): a path from the root read
 * from the vault's, one of a path ("/" in it) not found from the document's folder nor so: missing (not by its end).
 * `near`: by its path alone, from the document's folder, then the root (a folder still being read: one of its name elsewhere may
 * not be the only one, nor the one meant); { missing } then says no more than that.
 */
export function wikiTarget(docs, from, inside, { inner = "", near = false } = {}) {
  const { target, heading } = wikiParts(inside);
  if (!target) return { doc: null, heading };
  const found = documentNamed(docs, from, target, inner, near);
  return found.doc ? { doc: found.doc, heading } : found;
}

// The documents of `docs` by their paths in lower case, and by their names (a path's last part) in lower case, made once a list
// (missingLinks asks of one list for each of a page's links: a page served of a vault asks it of all of them, viewLinks).
const pathsOf = new WeakMap();
const byPathOf = (docs) => {
  if (!pathsOf.has(docs)) pathsOf.set(docs, new Map(docs.map((doc) => [lower(doc.path), doc])));
  return pathsOf.get(docs);
};
const namesOf = new WeakMap();
const byNameOf = (docs) => {
  if (!namesOf.has(docs)) {
    const names = new Map();
    for (const doc of docs) {
      const name = lower(baseName(doc.path));
      if (!names.has(name)) names.set(name, []);
      names.get(name).push(doc);
    }
    namesOf.set(docs, names);
  }
  return namesOf.get(docs);
};

// The document of `docs` a wikilink's target (its path, no heading, no alias) names, as wikiTarget finds it: { doc },
// { ambiguous: [paths] } or { missing: target }. `inner`: wikiTarget's (a path from the root read from the vault's).
function documentNamed(docs, from, target, inner = "", near = false) {
  const written = target.replaceAll("\\", "/");
  const byPath = byPathOf(docs);
  const named = (candidate, fromRoot = false) => {
    const worked = fromRoot ? inVault(plain(candidate), inner) : plain(candidate);
    if (worked === null) return null;
    return byPath.get(lower(worked)) ?? (MARKDOWN.test(worked) ? null : byPath.get(lower(`${worked}.md`)) ?? byPath.get(lower(`${worked}.markdown`))) ?? null;
  };
  const exact = (written.startsWith("/") ? null : named(`${parentOf(from)}/${written}`)) ?? named(written, true);
  if (exact || near) return exact ? { doc: exact } : { missing: target };
  // A vault's path from its root that is not this folder's (`inner`): a note of the vault elsewhere, maybe, whose path's end
  // a file here may share ([[pages/x]] beside a/pages/x.md): Gallery never reads it, so it is none here.
  if (inner && written.includes("/")) return { missing: target };
  // By name: the documents whose path ends with what is written (its name, or its last folders and its name). A target of an ending
  // no note has (计划.html, 数据.csv: a Gallery document, a CSV, any record of another ending) by that very name first, as Obsidian
  // finds a file of another ending (052-link-menu-server: until then only `${name}.md` was looked for by name, so [[计划.html]] of a
  // page in another folder found no document, and wikiFile led it to the file as one Gallery does not open); else, .md or not.
  const byName = byNameOf(docs);
  const ending = (ends) => [...new Set(ends.flatMap((end) => byName.get(baseName(end)) ?? []))].filter((doc) => {
    const key = lower(doc.path);
    return ends.some((end) => key === end || key.endsWith(`/${end}`));
  });
  const own = endsAsFile(written) ? ending([lower(written).replace(/^\/+/, "")]) : [];
  const found = own.length ? own : ending([`${written}.md`, `${written}.markdown`].map((end) => lower(MARKDOWN.test(written) ? written : end).replace(/^\/+/, "")));
  if (found.length === 1) return { doc: found[0] };
  if (found.length > 1) return { ambiguous: found.map((doc) => doc.path).sort() };
  return { missing: target };
}

// A target that names a file by its ending (x.png, x.pdf; a note's .md and .markdown are documents'): Obsidian finds a file that is
// no note only so (GB SPEC 8.2: "Other files need their extension"), so a wikilink of no ending ([[不存在的笔记]]) looks for no file.
const ENDING = /\.[a-z0-9]{1,10}$/i;
const endsAsFile = (written) => ENDING.test(baseName(written)) && !MARKDOWN.test(written);

/** The paths wikilink or link target `target` of the document at `from` may be at (wikiTarget's `near`, in its order; posix, from the root). */
export function nearPaths(from, target, { inner = "" } = {}) {
  const written = String(target ?? "").replaceAll("\\", "/");
  const places = [written.startsWith("/") ? null : plain(`${parentOf(from)}/${written}`), inVault(plain(written), inner)];
  return [...new Set(places.filter(Boolean).flatMap((place) => (MARKDOWN.test(place) ? [place] : [place, `${place}.md`, `${place}.markdown`])))];
}

/**
 * The file of the folder, no document, a wikilink `inside` (what stands between [[ and ]]) of the document at `from` names
 * (docs/folders.md "Links": Obsidian's other files, a picture, a PDF, written with their ending, GB SPEC 8.2), looked for as
 * wikiTarget looks for a document: its path from the document's folder, then from the root, then the one file whose path ends
 * with what is written (its name, or its last folders and its name) in any folder, any case. { path } (posix, from the root),
 * { ambiguous: [paths] } (several of that name: the page asks which, as of documents), or null (none; a target of no ending).
 *   isFile(relative): whether a file of the folder is at a path (posix, from the root);
 *   named(name): the paths of the folder's files of that name, any case (folder-scan.mjs filesNamed: at most two, enough to tell);
 *   inner: a folder of a vault added alone (vaultInner's), as wikiTarget's: the path from the root read from the vault's (inVault),
 *   one of a path ("/" in it) found neither from the document's folder nor so none (never by its end).
 */
export async function wikiFile(from, inside, { isFile, named = null, inner = "" }) {
  return fileNamed(from, wikiParts(String(inside ?? "")).target, { isFile, named, inner });
}
async function fileNamed(from, target, { isFile, named = null, inner = "" }) {
  const written = String(target ?? "").replaceAll("\\", "/");
  if (!written || !endsAsFile(written)) return null;
  for (const [candidate, fromRoot] of [[written.startsWith("/") ? null : `${parentOf(from)}/${written}`, false], [written, true]]) {
    const worked = candidate === null ? null : fromRoot ? inVault(plain(candidate), inner) : plain(candidate);
    if (worked && (await isFile(worked))) return { path: worked };
  }
  if (inner && written.includes("/")) return null; // a vault's elsewhere, maybe (documentNamed's rule)
  const tail = plain(written);
  if (!tail || !named) return null;
  const key = lower(tail);
  const found = (await named(baseName(tail))).filter((each) => lower(each) === key || lower(each).endsWith(`/${key}`));
  if (found.length === 1) return { path: found[0] };
  if (found.length > 1) return { ambiguous: [...found].sort() };
  return null;
}

/**
 * What a Markdown link `href` of a vault names as a wikilink would (GB SPEC 7.10: no scheme, its %-escapes undone, the part
 * before its # the linktext's path), or null: a web address, another scheme, an anchor alone.
 */
export function linktextOf(href) {
  const value = String(href ?? "").trim();
  if (SCHEME.test(value) || value.startsWith("//")) return null;
  const hash = value.indexOf("#");
  const written = (hash < 0 ? value : value.slice(0, hash)).split("?")[0];
  return written ? decoded(written) : null;
}

/**
 * Where a vault's Markdown link `href` of the document at `from` leads when its path is not there (linkTarget's): read as
 * Obsidian reads it (linktextOf: .md left out, the one of its name in any folder, any case; a file that is no document by its
 * ending): { doc } (a document of `docs`), { path } (a file of the folder that is none), { ambiguous: [paths] }, or null.
 * `isFile`, `named`, `inner`: wikiFile's.
 */
export async function vaultLinkTarget(docs, from, href, { isFile, named = null, inner = "" }) {
  const target = linktextOf(href);
  if (!target) return null;
  const found = documentNamed(docs, from, target, inner);
  if (!found.missing) return found;
  return fileNamed(from, target, { isFile, named, inner });
}

/**
 * Which links of the document at `from` (its relative path) of a vault lead to nothing, as its page draws them (Obsidian's
 * unresolved links, at 70%: unresolvedSheet below, editor/page/folder-links.mjs paintFolderLinks; docs/folders.md "Links"),
 * found as a click on each finds it (above): `wiki`, what stands between [[ and ]] of its wikilinks and embeds, missing where
 * wikiTarget finds no document of `docs` ([{ id, path }]; several of that name lead somewhere, the reader is asked which) and
 * wikiFile no other file; `href`, its Markdown links' addresses as written, missing where linkTarget leads out of the folder,
 * or to a path `exists(path)` (posix, worked out) says nothing is at (a document, a file, a folder) and vaultLinkTarget,
 * reading it as Obsidian does, finds nothing either. An anchor alone ([x](#标题), [[#标题]]) leads to the document itself; a
 * heading of another that is not there leads to that document all the same (Obsidian draws it resolved); a web address or another
 * scheme is none of these and none missing. `isFile`, `named`: wikiFile's (`isFile` `exists` unless given). `inner`: a folder of
 * a vault added alone (vaultInner's), given to each of these as a click's resolve gives it, that what is drawn paler is what a
 * click finds nothing at. `across(address)` (0.5.2; none: as before): whether a link that leads out of the folder (linkTarget's
 * `outside`) leads into a document of another registered folder, the click's answer (folder-runtime.mjs acrossAnswer: a click
 * opens it); true is none missing, a link out of the folder into no such document is missing, as before. Resolves to
 * { wiki: [...], href: [...] }, each as given.
 */
export async function missingLinks({ docs, from, wiki = [], href = [], exists, isFile = exists, named = null, inner = "", across = null }) {
  const missing = { wiki: [], href: [] };
  for (const inside of new Set(wiki)) {
    if (wikiTarget(docs, from, inside, { inner }).missing === undefined) continue;
    if (!(await wikiFile(from, inside, { isFile, named, inner }))) missing.wiki.push(inside);
  }
  for (const address of new Set(href)) {
    const target = linkTarget(from, address, { inner });
    const there = target.kind !== "outside" && !(target.kind === "path" && target.path && !(await exists(target.path)));
    if (!there && target.kind === "outside" && across && (await across(address))) continue;
    if (!there && !(target.kind === "path" && (await vaultLinkTarget(docs, from, address, { isFile, named, inner })))) missing.href.push(address);
  }
  return missing;
}

// A value of an attribute as the page reads it (Gallery writes them escapeAttribute's way; a document's own may name a character
// by its number), for the links the server finds in a page it serves (viewLinks).
const attributeValue = (written) => unescapeText(written).replace(/&#(x[0-9a-f]+|\d+);/gi, (whole, number) => {
  const code = number[0].toLowerCase() === "x" ? parseInt(number.slice(1), 16) : Number(number);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
// A vault's internal Markdown link by its address, as the kit's obsidian.css and the page find one: no scheme, no "//", no anchor alone.
const internalAddress = (value) => Boolean(value) && !value.includes(":") && !value.startsWith("//") && !value.startsWith("#");
// What one page names at most of each, as its server reads them (the page asks for the rest itself), each no longer than the page asks.
const VIEW_MOST = 2000;
const VIEW_LONGEST = 1500;

/**
 * The links a vault's page `html` (a page the folder's runtime serves) shows in its main, as its page asks of them
 * (editor/page/folder-links.mjs paintFolderLinks): `wiki`, its atoms' data-md-href (a wikilink's and an embed's); with
 * `markdown` (a Markdown page's) `href`, its links' addresses of no scheme that are no anchor. Read as the attributes are
 * written (a value in double quotes, its escapes undone), never as a tree: one the page has that this misses is asked by the page
 * (nothing but a moment of the wrong look), one this finds that the page has not (an attribute's words in a paragraph) asked for
 * nothing. Each once, at most VIEW_MOST, none longer than VIEW_LONGEST: { wiki, href }.
 */
export function viewLinks(html, { markdown = true } = {}) {
  const text = String(html ?? "");
  const start = text.search(/<main[\s>]/i);
  const end = text.lastIndexOf("</main>");
  const main = start < 0 ? "" : text.slice(start, end > start ? end : undefined);
  const read = (pattern, keep) => {
    const found = new Set();
    for (const match of main.matchAll(pattern)) {
      const value = attributeValue(match[1]);
      if (value && value.length <= VIEW_LONGEST && keep(value)) found.add(value);
      if (found.size >= VIEW_MOST) break;
    }
    return [...found];
  };
  return {
    wiki: read(/\sdata-md-href="([^"]*)"/g, () => true),
    href: markdown ? read(/<a(?=\s)(?:[^>"']|"[^"]*"|'[^']*')*?\shref="([^"]*)"/gi, internalAddress) : [],
  };
}

export { unresolvedSheet };

/**
 * The heading of a view's `headings` (render.mjs: [{ id, depth, text, anchor, title }]) that `wanted` names: a Markdown
 * link's fragment (GitHub's anchor, a "user-content-" before it taken off; else its words), or with `wiki` a
 * wikilink's heading (its words, then as an anchor). The heading, or null.
 * `nested` (a vault's, Obsidian alignment S9, E10): one of no heading whole that is a path of headings (`A#B#C`, a link's
 * `[[笔记#A#B]]`) is looked for as Obsidian does (the OFM specification's heading subpaths): its first part any heading of the
 * page, each next one a heading under the one before (after it, deeper, before a heading of its level or above it), the first
 * of each in the page's order; a part found nowhere: null.
 */
export function headingFor(headings, wanted, { wiki = false, nested = false } = {}) {
  const value = String(wanted ?? "").trim();
  if (!value) return null;
  const one = (list, value) => {
    const anchor = value.replace(/^user-content-/, "");
    // A heading with no anchor or no words (a view's of an HTML page, whose headings may have no id) is passed by, never thrown on.
    const byAnchor = () => list.find((each) => each.anchor === anchor) ?? list.find((each) => typeof each.anchor === "string" && lower(each.anchor) === lower(anchor));
    const byWords = () => list.find((each) => typeof each.text === "string" && lower(each.text.trim()) === lower(value));
    const bySlug = () => list.find((each) => each.anchor === slugOf(value));
    return (wiki ? byWords() ?? bySlug() : byAnchor() ?? byWords() ?? bySlug()) ?? null;
  };
  const whole = one(headings, value);
  if (whole || !nested || !value.includes("#")) return whole;
  const parts = value.split("#").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  let found = null;
  for (const part of parts) {
    let under = headings;
    if (found) {
      const at = headings.indexOf(found);
      const end = headings.findIndex((each, index) => index > at && each.depth <= found.depth);
      under = headings.slice(at + 1, end < 0 ? headings.length : end);
    }
    found = one(under, part);
    if (!found) return null;
  }
  return found;
}

/**
 * The block a vault's link's `#^id` names in a Markdown view `view` (render.mjs's, or the worker's light one: Obsidian alignment
 * S9, E9; ../formats/markdown/block-ids.mjs reads them as Obsidian does): its unit's id ("top": the page's big title), or null
 * for an id the page has not (or `wanted` none: a `^` and letters, digits, `-`). The comparison exact.
 */
export function blockFor(view, wanted) {
  const value = String(wanted ?? "").trim();
  if (!value.startsWith("^")) return null;
  const id = value.slice(1).trim();
  if (!BLOCK_ID.test(id)) return null;
  return blockIdsOf(view).find((each) => each.id === id)?.block ?? null;
}

/** Whether a link's `#…` names a block (`^id`), as blockFor reads it: a vault's (Obsidian alignment S9). */
export const blockAnchor = (anchor) => String(anchor ?? "").trim().startsWith("^");

/** Whether relative path `relative` (posix) of a link names a picture by its ending (opened by the media route). */
export const pictureName = (relative) => /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i.test(relative);

/** The name of a path's last part. */
export const baseName = (relative) => path.posix.basename(relative);

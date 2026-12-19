import { localPath } from "./workspace-address.mjs";
import { PROJECT_ID } from "./project-id.mjs";
import { expandFolderLink, folderPageIndex, pageLink, pageOfLink, pagesOfLink, shortFolderLink, shortPageId } from "./page-links.mjs";

// A document's address, as a link, a paste or the address bar may write it (docs/workbench.md, "A
// document's addresses"), read in one place: { slug, block }, block null for the page itself. Pure: the
// link card, a paste, a click, the workbench's address and the checks all come here, and a click
// stays synchronous, for only one form asks for a list.
//
// In a file there is one form, an ordinary link between two ordinary files: ../<slug>/doc.html (an old
// document's ../<slug>/report.html), with #<block id> for a block; #<block id> within a page, which
// names no page and is no business of this module's. It holds no port and no title, and a slug in a
// file is no address a reader sees. On this computer's own host (127.0.0.1 or localhost) or as a path
// alone, a document is also /generated/<slug>.html (its page, with any query) and /<slug>/doc.html,
// each with #<block id>, and in a workbench's address /#<link>/<block id> and /#<link> (shared/page-links.mjs:
// its title's words and its page id), the one form a whole address is written in (fullAddress), the
// words as they are; a page id alone or a slug in its place reads as well. A workbench's address is the
// one form that needs `links` (pageLinks: a Map of slug to link), for only the list can say which
// document an id is or whether a name is a slug at all; given, `links` also turns away every slug it
// does not hold. Without it such an address is none here, and workbenchHash hands it to the workbench,
// which has the list. pageAddress parses a shape; addressOn additionally requires the current
// service’s port. An address of another port is always external, even when its slug matches.
// A local folder’s compact link expands to /#~fp-<folder id>/<link>[/<block id>] (projectHash), its
// link its file's name's words and its page id (shared/page-links.mjs projectLink): a folder's page's list holds each document
// by that whole link (links/pages.mjs), so that the forms above read it as any; in its file it is a relative path (fileLink
// with the list's `href`; shared/document-link.mjs reads one).

const SLUG = "[a-z0-9]+(?:-[a-z0-9]+)*"; // shared/workspace.mjs slugPattern, which needs Node
const FILE = "(?:doc|report)\\.html";
const IN_FILE = new RegExp(`^\\.\\./(${SLUG})/${FILE}(?:#(.*))?$`);
const PAGE = new RegExp(`^/generated/(${SLUG})\\.html$`);
const OWN_FILE = new RegExp(`^/(${SLUG})/${FILE}$`);
const LOOPBACK = new Set(["127.0.0.1", "localhost"]);
const HOSTED = /^(?:https?:)?\/\//i;
const IN_PROJECT = new RegExp(`^~(${PROJECT_ID})/([^/]+)(?:/(.*))?$`);

/**
 * Whether a link with a target of its own is the browser's to open (5a-Q; one rule for the editing page's links outside editable
 * text, links/index.mjs followOutside, and 演示视图's, present-links.mjs): its target _blank exactly, its letters in any case (as
 * the browser reads the keyword: ASCII alone, a regular expression's i without u), with no rel=opener, a tab of its own that
 * holds nothing of the page. Any other target is read as none, the click the page's (a web address in a tab of its own with no
 * opener, a document where the page opens one, a block of the page gone to): _top and _parent would take the workbench around the
 * page away, _self or a frame's or a window's name the frame, and _blank with rel=opener give the page it opens a hold on this
 * one. So is " _blank", "_blank " or a tab before it: the browser takes no blank off a target, and reads such a one as a window's
 * name, the tab it opens keeping window.opener.
 */
export const browserTarget = (link) => /^_blank$/i.test(link.getAttribute("target") ?? "") && !/(?:^|\s)opener(?:\s|$)/i.test(link.getAttribute("rel") ?? "");

/** A hash or a part of an address as words: as it is written where it is no good encoding. */
export const decoded = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

// `text` as an address of this computer's own host, read as the page reads a path: a URL, or null.
function ownAddress(text) {
  try {
    const url = new URL(text, "http://127.0.0.1");
    return /^https?:$/.test(url.protocol) && LOOPBACK.has(url.hostname) && /^(?:https?:|\/)/i.test(text) ? url : null;
  } catch {
    return null;
  }
}

/**
 * A workbench's hash of a document of a project (5a-L): a local folder's (~fp-<folder id>/<link>[/<block id>], docs/folders.md
 * "Ids": its link its file's name's words and its page id), or an old workspace's (ws- and 6 hex: no runtime answers it). { project, name
 * (its link, or its file id: what the folder's runtime reads too), block (null for none) }, or null for any other hash.
 * @param {string} hash
 */
export function projectHash(hash) {
  const named = IN_PROJECT.exec(String(hash ?? ""));
  return named ? { project: named[1], name: named[2], block: named[3] || null } : null;
}

/**
 * A decoded document hash, from the address bar, a link or the desktop shell. Take the location off
 * before the view (?view=source&line=40-45). Neither belongs to the document's name or id.
 * @param {string} hash
 * @returns {{ hash: string, face: "source" | "raw" | null, line: { line: number, endLine: number } | { at: string } | null }}
 */
export function splitDocumentHash(hash) {
  const cell = /[?&]at=([\s\S]+)$/.exec(hash);
  const span = cell ? null : /[?&]line=(\d+)(?:-(\d+))?$/.exec(hash);
  const base = hash.slice(0, cell?.index ?? span?.index ?? hash.length);
  const view = /\?view=(source|raw)$/.exec(base);
  const face = view?.[1] === "source" || view?.[1] === "raw" ? view[1] : null;
  const at = cell?.[1].trim();
  const line = Number(span?.[1]);
  const end = Number(span?.[2]);
  return {
    hash: view ? base.slice(0, view.index) : base,
    face,
    line: at ? { at } : Number.isSafeInteger(line) && line >= 1
      ? { line, endLine: Number.isSafeInteger(end) && end >= line ? end : line } : null,
  };
}

/**
 * What a workbench's hash says, decoded, of the documents of `links`: a link or a slug, with a block
 * or without (neither ever holds "/"). Else null, as with no `links` to read it by. A document of a
 * project (a local folder's) is in `links` by its whole link, ~<project id>/<link> (projectLink), and
 * read within that project. An unqualified page id can name a folder document or an old workspace
 * document. A match in both namespaces or more than one folder document is ambiguous.
 * @param {string} hash
 * @param {(Map<string, string> & {pageConflicts?: Record<string, string[]> | null}) | null} [links]
 */
export function hashAddress(hash, links = null) {
  if (!links) return null;
  const id = shortPageId(hash);
  if (id) {
    if (links.pageConflicts === null || links.pageConflicts?.[id]) return null;
    const at = hash.indexOf("/");
    const name = at < 0 ? hash : hash.slice(0, at);
    const matches = [
      ...pagesOfLink(new Map([...links].filter(([, link]) => !link.startsWith("~"))), name),
      ...pagesOfLink(new Map([...links].filter(([, link]) => link.startsWith("~fp-"))), name),
    ];
    return matches.length === 1 ? { slug: matches[0], block: at < 0 ? null : hash.slice(at + 1) || null } : null;
  }
  const owned = projectHash(hash.startsWith("~") ? hash : expandFolderLink(hash, projectsIn(links)));
  if (owned) {
    const prefix = `~${owned.project}/`;
    const own = new Map([...links].filter(([, link]) => link.startsWith(prefix)).map(([slug, link]) => [slug, link.slice(prefix.length)]));
    const matches = pagesOfLink(own, owned.name);
    const collisions = links.pageConflicts?.[shortPageId(owned.name) ?? ""];
    if (collisions && collisions.filter(project => project === owned.project).length > 1) return null;
    return matches.length === 1 ? { slug: matches[0], block: owned.block } : null;
  }
  const at = hash.indexOf("/");
  const name = at < 0 ? hash : hash.slice(0, at);
  const block = at < 0 ? null : hash.slice(at + 1) || null;
  const slug = pageOfLink(new Map([...links].filter(([, link]) => !link.startsWith("~"))), name);
  return slug ? { slug, block } : null;
}

/** The document and block `text` is the address of ({ slug, block }), or null: a web address, another host, a slug `links` does not hold, a workbench's address with no `links`. */
export function pageAddress(text, links = null) {
  const address = String(text ?? "").trim();
  const known = (slug, block) => (!links || links.has(slug) ? { slug, block: block || null } : null);
  const inFile = IN_FILE.exec(address);
  if (inFile) return known(inFile[1], decoded(inFile[2] ?? ""));
  const url = ownAddress(address);
  if (!url) return null;
  const path = PAGE.exec(localPath(url.pathname)) ?? OWN_FILE.exec(localPath(url.pathname));
  if (path) return known(path[1], decoded(url.hash.slice(1)));
  return url.pathname === "/" && url.hash.length > 1 ? hashAddress(decoded(url.hash.slice(1)), links) : null;
}

/** The document and block `text` names of those in `links`: an address, as pageAddress reads one, or what stands after the # of a workbench's, the # with it or not, or after the Windows path Git Bash puts in place of a word's first / (/#<link>), as a person may hand a command one. Else null. */
export const namedPlace = (text, links) => pageAddress(text, links) ?? hashAddress(decoded(text.replace(/^(?:[a-z]:\/(?:.*\/)?)?#/i, "")), links);

/** The hash of an address of a workbench (/#<anything>, on this computer's own host), decoded, or null: what a click hands the workbench to read. */
export function workbenchHash(text) {
  const url = ownAddress(String(text ?? "").trim());
  return url?.pathname === "/" && url.hash.length > 1 ? decoded(url.hash.slice(1)) : null;
}

/**
 * The document and block `text` names of those in `links` (a Map, or null with no list) as read on the
 * server of `origin`, as pageAddress reads it. Another port is always external; with no origin
 * supplied, no running service’s port is inferred from matching titles or folder names.
 * @param {string} text
 * @param {Map<string, string> | null} links
 * @param {string} [origin]
 */
export function addressOn(text, links, origin = "http://127.0.0.1") {
  return elsewhere(text, origin) ? null : pageAddress(text, links);
}

/** Whether `text` is an address of a document of this workspace, as far as can be told with no list. */
export const isPageAddress = (text) => pageAddress(text) !== null || workbenchHash(text) !== null;

/** Whether `text` may be one, once the list is read (a paste reads it): an address of this computer's own host. */
export const mayBePage = (text) => ownAddress(String(text ?? "").trim()) !== null;

/** Whether `href` is written as a file writes a link to a document or a block: all a page block's address may be. */
export const isFileLink = (href) => IN_FILE.test(href) || /^#[^\s"<>]+$/.test(href);

/**
 * The link a file writes to a document or block, from document `own`: within it a block is #<block id>. A local folder's
 * document (5a-L) by the reference its folder's list gives it (`href`, a path from this document's folder: links/pages.mjs,
 * the folder runtime's mentions), its block after it; an old workspace's ../<slug>/doc.html.
 */
export function fileLink({ slug, block = null, href = null }, own = null) {
  if (slug === own && block) return `#${block}`;
  const fragment = block ? `#${block}` : "";
  return href ? `${String(href).split("#")[0]}${fragment}` : `../${slug}/doc.html${fragment}`;
}

/** Whether `text` names a host of its own, where a path or a relative link is read on the server that shows it. */
export const hosted = (text) => HOSTED.test(String(text ?? "").trim());

/** Whether `text` is an address of this computer on another server than `origin`'s, which may be another program's. */
export function elsewhere(text, origin) {
  const url = hosted(text) ? ownAddress(text.trim()) : null;
  return url !== null && url.port !== new URL(origin).port;
}

/** Where `href`, a link in the file of document `own`, leads, read beside that file as the disk reads it: an address on `origin`, or null for none. */
export function fromFile(href, own, origin = "http://127.0.0.1") {
  try {
    return new URL(String(href ?? "").trim(), `${origin}/${own}/doc.html`).href;
  } catch {
    return null;
  }
}

/**
 * The full address of a document or block, which a browser opens in a workbench from anywhere
 * (`origin`: its server's): /#<link>/<block id>, or /#<link> for a page, in the words as they are. A
 * document `links` does not hold goes by its page id, which opens it all the same.
 * @param {string} origin
 * @param {{ slug: string, block?: string | null }} place
 * @param {(Map<string, string> & {pageConflicts?: Record<string, string[]> | null}) | null} [links]
 */
export const fullAddress = (origin, { slug, block = null }, links = null) => {
  const link = links?.get(slug) ?? pageLink({ slug });
  const visible = links && link.startsWith("~fp-") && links.pageConflicts === undefined ? folderPageIndex(filesIn(links)).conflicts : undefined;
  return `${origin}/#${links ? shortFolderLink(link, projectsIn(links), links.pageConflicts, slug, visible) : link}${block ? `/${block}` : ""}`;
};

/** @param {Map<string, string>} links @returns {Generator<[string, string]>} */
function* filesIn(links) {
  for (const [slug, link] of links) if (link.startsWith("~fp-")) yield [link.slice(1, link.indexOf("/")), slug];
}

/** @param {Map<string, string> & {folderIds?: string[]}} links */
function* projectsIn(links) {
  // A folder list includes projects without visible documents. Until it arrives,
  // an empty list keeps the full address. Plain maps still supply their own ids.
  if (links.folderIds) {
    yield* links.folderIds;
    return;
  }
  for (const link of links.values()) if (link.startsWith("~fp-")) yield link.slice(1, link.indexOf("/"));
}

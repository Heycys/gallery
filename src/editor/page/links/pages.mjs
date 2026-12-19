import { projectOfPath, workspaceAddress } from "../../../shared/workspace-address.mjs";
import { isFolderId } from "../../../shared/project-id.mjs";
import { iconUrl } from "../../../shared/emoji/icon-value.mjs";
import { escapeAttribute } from "../../../shared/escape.mjs";
import { addressOn, decoded, fromFile, fullAddress, hashAddress } from "../../../shared/page-address.mjs";
import { documentLink } from "../../../shared/document-link.mjs";
import { DOCS, isTop, topOf } from "../../../shared/outline-shape.mjs";
import { entryOfKey } from "../../../shared/extension-sidebar.mjs";
import { inTrash, namedLinks, pageLink, pageLinks, projectLink } from "../../../shared/page-links.mjs";
import { PAGE_ICON } from "../../components/icons.mjs";
import { t } from "../../../shared/i18n/index.mjs";

// The documents of the workspace, as a link's card, a page block's box and "@" look for them
// (docs/editor.md, "Links"): one search for the three. The list is read once for each opening from
// what the workbench reads itself (GET /__gallery/workspace/outline: no route of its own, nothing
// pushed), in the sidebar's order, column after column (栏: shared/outline-shape.mjs), each document with
// the title of the one above it in the sidebar; 写作偏好 is no page to link to, nor is a web link of the
// sidebar (kind "link": no file of its own to link to; the documents under one are pages all the same) or a
// draft of another workspace (kind "draft": its file is that workspace's, which no relative link reaches),
// and this page has the title it shows now, not the one last saved. A list that cannot be read is no
// results, and the field goes on taking addresses.
//
// What a copy writes is an address by a page's link, and a copy cannot wait for an answer: the
// clipboard takes a write only in the click itself. So the page holds the list ready, the last one
// read by any of these (holdPages reads one as the page starts, as it gets the focus and as a block's
// menu opens), and goes by it with the title it shows now (heldList), saved or not. This page has its
// link whatever the list says. Another page, until the first answer comes, a moment as the page opens,
// or for as long as the server cannot be reached, goes by its page id, which opens it all the same.
//
// A title is matched as it is written, without pinyin: it starts with what is typed, or one of its
// words does, or it holds it, or it holds its characters in their order (what makes it fuzzy), and
// within each of those the sidebar's order stands. No words typed is the sidebar's order.

const OUTLINE = "/__gallery/workspace/outline";
// A local folder's Gallery document's list (3e, src/server/folder-runtime.mjs mentionsAnswer): every registered folder's
// documents, its own folder's first, each with the reference this page writes to it (`href`, a path from its folder) and
// its Native ID (`target`), which its page block keeps (links/views.mjs pageChip); `parent` its folder in gray.
const FOLDER_MENTIONS = "/__gallery/folder/mentions";
// This page's local folder (its project id, fp-…), or null: a page of an old workspace, 写作偏好's.
const folderOfPage = () => {
  const project = projectOfPath(globalThis.location?.pathname ?? "") ?? "";
  return isFolderId(project) ? project : null;
};
/** Whether this page is a local folder's document's (its address /~fp-…/…): its links are paths from its folder (5a-L). */
export const onFolderPage = () => folderOfPage() !== null;
// The name of the file a folder's reference names (the last part of its path, decoded: 计划.html), whose words its link in a
// workbench's address has (shared/page-links.mjs projectLink, as the sidebar's row shows it).
const fileNameOf = (href) => decoded(String(href ?? "").split(/[?#]/)[0].split("/").pop() ?? "");
const TRASH = "/__gallery/workspace/trash";
const MOST = 6; // rows of a search

let held = null; // the list as last read
let shown = () => null; // this page, as readPages takes it

/**
 * The workspace's documents: { pages: [{ slug, title, icon, parent }] (`parent`: the title of the one
 * it is under, or null), links: their links (shared/page-links.mjs), trash: what the trash holds but web links }, or
 * null when the list cannot be read (`webs`: the links of the sidebar's web links, which are no pages). `own`: this page, { slug, title } as it shows it.
 */
export async function readPages(own = null) {
  if (onFolderPage()) return readFolderPages(own);
  const listed = await fetch(workspaceAddress(OUTLINE)).then((answer) => answer.json()).catch(() => null);
  if (!listed?.reports) return null;
  const titleOf = (slug) => (slug === own?.slug && own.title ? own.title : listed.reports[slug]?.title);
  const pages = [];
  const walk = (parent) => {
    for (const slug of listed.outline?.children?.[parent] ?? []) {
      const report = listed.reports[slug];
      if (!report || report.instructions) continue;
      // An untitled document is named 未命名文档, as the workbench names it (its link's words: its page id alone).
      if (report.kind !== "link" && report.kind !== "draft") pages.push({ slug, title: titleOf(slug) || t("未命名文档"), icon: report.icon ?? null, parent: isTop(parent) ? null : titleOf(parent) || t("未命名文档") });
      walk(slug);
    }
  };
  for (const { id } of listed.outline?.groups ?? [{ id: DOCS }]) walk(topOf(id));
  // The sidebar's web links, by their links as a workbench's hash holds them: no page to link to, but an address the workbench opens.
  const web = Object.values(listed.reports).filter((report) => report.kind === "link").map(({ slug, title }) => ({ slug, title }));
  // And the extensions' columns (their entries: an address #~<id>/<entry id> the workbench opens too).
  held = { pages, links: pageLinks(pages.map(({ slug }) => ({ slug, title: titleOf(slug) }))), webs: pageLinks(web), extensions: listed.extensions ?? [], trash: (listed.trash ?? []).filter(({ kind }) => kind !== "link") };
  return held;
}

// A local folder's page's list (FOLDER_MENTIONS): pages as readPages gives them and the extensions' columns as the workbench lists them
// (5a-T: an entry's address is a place the workbench opens, as on a workspace's page), none of the sidebar's web links or trash;
// `slow` the folders the server did not wait for any longer ([{ folder, name }]: 4b, mentionsAnswer's MENTIONS_WAIT), their
// documents in a later read (slowRows says so in "@"'s list, which reads again while there is one).
async function readFolderPages(own) {
  if (!own?.slug) return null;
  const listed = await fetch(workspaceAddress(`${FOLDER_MENTIONS}?from=${encodeURIComponent(own.slug)}`), { cache: "no-store" }).then((answer) => answer.json()).catch(() => null);
  if (!Array.isArray(listed?.pages)) return null;
  const pages = listed.pages.map((page) => ({ ...page, title: page.slug === own.slug && own.title ? own.title : page.title || t("未命名文档") }));
  const slow = Array.isArray(listed.slow) ? listed.slow.filter((each) => typeof each?.name === "string") : [];
  // Each by its link in a workbench's address, ~<its folder's project id>/<its file's name's words and page id> (5a-L), as the
  // workbench writes it: what an address pasted, typed or clicked is read by (shared/page-address.mjs hashAddress), and what
  // 复制块链接 and a link's copy shorten when the registry can distinguish the file (fullAddress).
  const project = folderOfPage();
  const links = new Map(pages.map((page) => [page.slug, projectLink(page.folder ?? project, { slug: page.slug, name: fileNameOf(page.href) })]));
  // The visible pages alone cannot tell whether a folder prefix is unique.
  links.folderIds = Array.isArray(listed.folderIds) ? listed.folderIds : [];
  links.pageConflicts = listed.pageConflicts;
  held = { pages, links, webs: pageLinks([]), extensions: Array.isArray(listed.extensions) ? listed.extensions : [], trash: [], slow };
  return held;
}

/** The rows that say a folder of `list` (readPages) is still being read (its `slow`): grey, never chosen. */
export const slowRows = (list) => (list?.slow ?? []).map(({ name }) => ({ label: t("「{0}」还在读…", name), icon: PAGE_ICON, long: true, disabled: true }));

/** Read the list for what cannot wait for it. `own`: what readPages takes of this page, asked for each time, as its title may be changing. */
export function holdPages(own) {
  shown = own;
  readPages(own());
}

/** The list held, as a list readPages gives it with `named` (shared/page-links.mjs namedLinks) and this page by the title it shows now: with no list read yet, its link and no pages. */
export function heldList() {
  const { slug, title } = shown() ?? {};
  const pages = (held?.pages ?? []).map((page) => (page.slug === slug && title ? { ...page, title } : page));
  const links = new Map(held?.links);
  // A local folder's page's link is by its file's name, the list's (5a-L: its title is none of it); with no list read yet its page id
  // alone, in its folder, which opens it all the same.
  const folder = folderOfPage();
  if (folder) {
    links.folderIds = held?.links.folderIds ?? [];
    links.pageConflicts = held?.links.pageConflicts;
    if (slug && !links.has(slug)) links.set(slug, projectLink(folder, { slug }));
  } else if (title) links.set(slug, pageLink({ slug, title }));
  const trash = held?.trash ?? [];
  return { pages, links, trash, named: folder ? links : namedLinks(links, trash) };
}

/** Whether document `slug` is in the workspace's trash (not when the trash cannot be read). */
export async function trashed(slug) {
  const listed = await fetch(workspaceAddress(TRASH)).then((answer) => answer.json()).catch(() => null);
  return inTrash(listed?.entries ?? [], slug);
}

const LETTER = /[\p{L}\p{M}\p{N}]/u;

// Whether a word of `title` starts with `query`: somewhere it stands with no letter or number before it.
function startsWord(title, query) {
  for (let at = title.indexOf(query); at >= 0; at = title.indexOf(query, at + 1)) if (at === 0 || !LETTER.test(title[at - 1])) return true;
  return false;
}

// Whether the characters of `query` stand in `title`, in their order.
function inOrder(title, query) {
  let at = 0;
  for (const character of query.replace(/\s/g, "")) {
    at = title.indexOf(character, at);
    if (at < 0) return false;
    at += character.length;
  }
  return true;
}

// How well `title` matches `query` (both in lower case), the lower the better; null for not at all.
function rank(title, query) {
  if (title.startsWith(query)) return 0;
  if (startsWord(title, query)) return 1;
  if (title.includes(query)) return 2;
  return inOrder(title, query) ? 3 : null;
}

/** The first of `pages` (readPages) whose titles match `query`, best first; with no words, the first of them. */
export function findPages(pages, query) {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return pages.slice(0, MOST);
  return pages.map((page) => [page, rank(page.title.toLowerCase(), wanted)]).filter(([, score]) => score !== null).sort((a, b) => a[1] - b[1]).slice(0, MOST).map(([page]) => page);
}

/**
 * The page of `list` (readPages) that `text` is the address of, with the block it names: a page's
 * fields and `block`, or null. On top of every form of shared/page-address.mjs, #<link or
 * slug>[/<block id>], what a workbench's hash holds.
 */
export function placeIn(list, text) {
  const place = text.startsWith("#") ? hashAddress(decoded(text.slice(1)), list.links) : addressOn(text, list.links, globalThis.location?.origin);
  const page = place && list.pages.find(({ slug }) => slug === place.slug);
  if (page) return { ...page, block: place.block };
  // A local folder's page (5a-L): a link as its file writes one to another document, a path from its folder (../计划/计划.html,
  // its block after it), is that document's, found by its path as a pasted page block's is (pastedPage).
  return onFolderPage() && !text.startsWith("#") ? pastedPage(list, text, null, shown()?.slug ?? null) : null;
}

// A link's place as documentLink reads it (shared/document-link.mjs), made one key: a file of the folder by its path from this
// document's folder, its "." and ".." parts settled (../a/../b.html is ../b.html); an old workspace's address by its slug.
function placeKey(link) {
  if (!link) return null;
  if (!link.path) return link.slug ? `slug:${link.slug}` : null;
  const parts = [];
  for (const part of link.path.split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length && parts.at(-1) !== "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}
const sameTarget = (a, b) => Boolean(a && b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/**
 * The page of `list` (readPages) a page block of this document (`own`: its id) leads to: its link `href` as its file writes it
 * and its target's Native ID (`target`, its data-doc-target; null for none), with the block it names; null for none, or one
 * not sure. A workspace's page block is read beside its file (fromFile, placeIn). A local folder's (3e; its list's pages each
 * with the reference this document writes to it, `href`, and their Native ID, `target`) is chosen as the server draws it
 * (render/page-chips.mjs, src/core/documents/references.mjs chooseTarget): the page at its path when that has its target or it
 * names none; else the one page that has its target; else, its target in no page, the page at its path that has none (not
 * stamped yet). Several with its target (copies of one file) is none here: the server's folder hint is no page's to know.
 */
export function pastedPage(list, href, target, own) {
  if (!onFolderPage()) return placeIn(list, fromFile(href, own, globalThis.location?.origin));
  const link = documentLink(href, own);
  if (!link) return null;
  // A block of this document (#<block id>) is this page; any other by the path its list writes to it.
  const key = placeKey(link);
  const atPath = (String(href).trim().startsWith("#") ? list.pages.find(({ slug }) => slug === own) : pageAtKey(list, key)) ?? null;
  return chosenPage(list, atPath, target, link.block ?? null);
}
// The page of `list` whose link from this document is at place `key` (placeKey), or undefined.
const pageAtKey = (list, key) => (key === null ? undefined : list.pages.find((page) => page.href && placeKey(documentLink(page.href)) === key));
// pastedPage's choice (chooseTarget's rules) of the page at the path (`atPath`, or null) and those of Native ID `target`, with `block`.
function chosenPage(list, atPath, target, block) {
  const placed = (page) => (page ? { ...page, block } : null);
  if (!target) return placed(atPath);
  if (atPath && sameTarget(atPath.target, target)) return placed(atPath);
  const matches = list.pages.filter((page) => sameTarget(page.target, target));
  if (matches.length === 1) return placed(matches[0]);
  return matches.length === 0 && atPath && !atPath.target ? placed(atPath) : null;
}

/**
 * The page of `list` a page block copied from another document of a local folder leads to, pasted in this one (5a-N): `href` as
 * that document's file writes it (a path from its folder, or #<block id>, a block of that document itself), `target` its Native
 * ID (null for none), `from` that document's file id, which the list holds with the path this document writes to it. The path
 * is read from there (that document's folder, as the list's path to it says, then the block's path: ../a/x.html copied from
 * ../b/y.html is ../b/../a/x.html, ../a/x.html), then chosen by pastedPage's rules; so the block pasted is written as "@" writes
 * it here, its path from this document and its document's Native ID, which one written by hand had not. null where the list holds
 * no such page, or that document (the block then pasted as it came); on any other page, null.
 */
export function copiedPage(list, href, target, from, own) {
  if (!onFolderPage() || !list || !from || from === own) return null;
  const source = list.pages.find(({ slug }) => slug === from);
  const text = String(href ?? "").trim();
  if (text.startsWith("#")) return source && text.length > 1 ? chosenPage(list, source, null, decoded(text.slice(1))) : null;
  const link = documentLink(text, from);
  const path = link && pathOf(text);
  if (!path) return null;
  const there = pathOf(source?.href);
  const key = there === null ? null : placeKey({ path: [...there.split("/").slice(0, -1), path].join("/") });
  const atPath = key === null ? null : list.pages.find((page) => pathOf(page.href) !== null && placeKey({ path: pathOf(page.href) }) === key) ?? null;
  return chosenPage(list, atPath, target, link.block ?? null);
}
// A relative link's path as written (decoded, "/" between its parts), whatever its file's name (documentLink reads one to a doc.html
// as an old workspace's address), or null for a link with a scheme, from a root or a block's.
function pathOf(href) {
  const text = String(href ?? "").trim();
  if (!text || /^(?:[a-z][a-z0-9+.-]*:|[/\\#])/i.test(text)) return null;
  const end = text.search(/[?#]/);
  return decoded(end < 0 ? text : text.slice(0, end)).replace(/\\/g, "/") || null;
}

/**
 * The address that opens from anywhere (shared/page-address.mjs fullAddress: the workbench's, /#~fp-…/<link>[/<block id>]) the
 * document of `list` a link of this local folder's document leads to (`href` as its file writes it, `target` a page block's
 * Native ID: pastedPage), by the links `list` holds; null for none found, and on any other page (5a-L: a path from the folder is
 * no address of the old layout's, which clipboard/own/export.mjs wholeAddress reads).
 */
export function folderAddress(list, href, target = null, own = shown()?.slug ?? null) {
  const page = onFolderPage() && list ? pastedPage(list, href, target, own) : null;
  return page ? fullAddress(globalThis.location.origin, page, list.named ?? list.links) : null;
}

/** Whether `href`, a link of this local folder's document as its file writes it, leads to a document (a path from its folder to one, its block after it or not: shared/document-link.mjs), with no list to say which. */
export const leadsToDocument = (href, own = shown()?.slug ?? null) => onFolderPage() && Boolean(documentLink(href, own)?.path);

/**
 * Whether workbench hash `hash` (no #) names a web link of the sidebar, or an entry of an extension's
 * column that has an address (#~<id>/<entry id>): the workbench opens it in its content area, though it
 * is no page to link to.
 */
export const webLinkIn = (list, hash) => Boolean(hashAddress(decoded(hash), list.webs) || entryOfKey(list.extensions, decoded(hash))?.url);

/** The title of the page `text` is an address of, of `list` or of its trash, or null: what stands for a link to it where its address would be a folder's. */
export function titleIn(list, text) {
  const binned = addressOn(text, pageLinks(list.trash), globalThis.location?.origin)?.slug;
  return placeIn(list, text)?.title ?? list.trash.find(({ slug }) => slug === binned)?.title ?? null;
}

/** A page's icon, as markup: by the icon route (each icon its own color), the page's line drawing for one with none. */
export const pageIcon = ({ icon, slug }) => (icon ? `<img src="${escapeAttribute(iconUrl(icon, slug, { tab: true }))}" alt="" draggable="false">` : PAGE_ICON);

/** The pages `found`, as rows of a menu (menu.mjs): each its icon, its title and in gray the page it is under; choose(page) runs for the row chosen. */
export const pageRows = (found, choose) => found.map((page) => ({ label: page.title, hint: page.parent, long: true, icon: pageIcon(page), run: () => choose(page) }));

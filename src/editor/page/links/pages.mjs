import { projectOfPath, workspaceAddress } from "../../../shared/workspace-address.mjs";
import { isFolderId } from "../../../shared/project-id.mjs";
import { iconUrl } from "../../../shared/emoji/icon-value.mjs";
import { escapeAttribute } from "../../../shared/escape.mjs";
import { addressOn, decoded, fromFile, fullAddress, hashAddress } from "../../../shared/page-address.mjs";
import { documentLink } from "../../../shared/document-link.mjs";
import { DOCS, isTop, topOf } from "../../../shared/outline-shape.mjs";
import { entryOfKey } from "../../../shared/extension-sidebar.mjs";
import { inTrash, namedLinks, pageLink, pageLinks, projectLink } from "../../../shared/page-links.mjs";
import { PAGE_ICON, headingIcon, svg } from "../../components/icons.mjs";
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

/** The first `most` of `items` whose `textOf(item)` matches `query` as a title does (findPages's ranks), best first, each rank in the items' order; with no words, the first of them. */
export function matching(items, query, textOf, most) {
  const wanted = String(query ?? "").trim().toLowerCase();
  if (!wanted) return items.slice(0, most);
  return items.map((item, index) => [item, rank(String(textOf(item) ?? "").toLowerCase(), wanted), index]).filter(([, score]) => score !== null)
    .sort((a, b) => a[1] - b[1] || a[2] - b[2]).slice(0, most).map(([item]) => item);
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

/**
 * What a peek's 复制链接 copies (links/peek.mjs, 0.5.2): what the link card's copy gives for the same link (links/index.mjs
 * copyLink). `query` the peek's question ({ href, target } | { wiki }), `from` the note an embed shows it in (null: this page),
 * `answer` the folder's peek's (src/server/folder-peek.mjs). A link of this page's own, by the list held (folderAddress, the card's
 * first way); else, by the answer (a page with no list: the read-only one; a link of a note an embed shows, its path that note's,
 * which this page's list would read as one beside this page; a wikilink, no path at all): a document's address of its folder (its
 * block, a heading's unit, after it), a file's link as written (a wikilink's: its path from its folder's root), and null for a
 * wikilink that leads to nothing (no button: nothing to copy, as nothing to open).
 */
export function peekAddress(query, from, answer) {
  const href = typeof query?.href === "string" ? query.href : null;
  const list = heldList();
  const own = href && !from ? folderAddress(list, href, query.target ?? null) : null;
  if (own) return own;
  const found = answer && typeof answer === "object" && answer.ok === true ? answer : null;
  if (found?.kind === "doc" && typeof found.slug === "string" && found.slug) {
    const project = typeof found.folder === "string" && found.folder ? found.folder : folderOfPage();
    if (project) {
      const links = new Map(list.named ?? list.links);
      links.folderIds = list.links.folderIds;
      links.pageConflicts = list.links.pageConflicts;
      if (!links.has(found.slug)) links.set(found.slug, projectLink(project, { slug: found.slug, name: typeof found.name === "string" ? found.name : null }));
      const block = typeof found.block === "string" && found.block !== "top" ? found.block : null;
      return fullAddress(globalThis.location.origin, { slug: found.slug, block }, links);
    }
  }
  if (href) return href;
  return found && typeof found.path === "string" && found.path ? found.path : null;
}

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

// ---------- the link menu's questions (0.5.2: "@" and "[[", at-menu/) ----------
//
// What the link menu asks of a local folder's page's folder beyond its documents (src/server/folder-link-menu.mjs, docs/folders.md
// "Links, peeks and backlinks"): the folder's other files ("@" and "[[" list a PDF, a picture, a CSV… after the documents), a
// target's headings ("[[x#"), and in a vault the link written for the one chosen (the vault's way: a wikilink, or a Markdown link
// by its app.json). Each one GET of /__gallery/folder/<route>?from=<this page>&…, aborted when the menu moves on; an answer that is
// not there (a page of no folder, the route not served, the server away) is null, and the menu goes on without it.

const FILES_MOST = 4; // rows of files under the documents
const HEADINGS_MOST = 50; // rows of headings ("[[x#")

async function askFolder(route, params, signal) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== null && value !== undefined && value !== "").map(([key, value]) => [key, String(value)]));
  try {
    const answer = await fetch(workspaceAddress(`/__gallery/folder/${route}?${query}`), { cache: "no-store", signal });
    const body = await answer.json().catch(() => null);
    return answer.ok && body && typeof body === "object" && body.ok !== false ? body : null;
  } catch {
    return null;
  }
}

// A file of link-files' answer the menu can show and link to: its name, its path and the reference this page writes to it.
const goodFile = (file) => typeof file?.name === "string" && file.name !== "" && typeof file.href === "string" && file.href !== "" && typeof file.path === "string";

/**
 * The files of this page's folder that are no document of the list (GET link-files: a PDF, a picture, a CSV…) whose names match
 * `query`: { files: [{ name, path, dir, format, kind, slug?, href }], pending (the folder still being read), more }, at most
 * FILES_MOST; null with no words, on a page of no folder, or with no answer. `own`: this page ({ slug }).
 */
export async function readFiles(own, query, { signal, limit = FILES_MOST } = {}) {
  if (!onFolderPage() || !own?.slug || !String(query ?? "").trim()) return null;
  const answer = await askFolder("link-files", { from: own.slug, q: query, limit }, signal);
  const listed = Array.isArray(answer?.files) ? answer.files : Array.isArray(answer?.items) ? answer.items : null;
  if (!listed) return null;
  return { files: listed.filter(goodFile).slice(0, limit), pending: answer.pending === true, more: answer.more === true };
}

/**
 * The headings of document `to` (a file id) as "[[x#" lists them (GET link-headings): [{ text, level, anchor }] of a Markdown
 * target (`anchor` the heading's words in a vault, its GitHub slug elsewhere), [{ text, level, block }] of a Gallery document
 * (`block` its heading's block id); null where there is no answer.
 */
export async function readHeadings(own, to, signal) {
  if (!onFolderPage() || !own?.slug || !to) return null;
  const answer = await askFolder("link-headings", { from: own.slug, to }, signal);
  const listed = Array.isArray(answer?.headings) ? answer.headings : Array.isArray(answer?.items) ? answer.items : null;
  if (!listed) return null;
  return listed.filter((each) => typeof each?.text === "string" && each.text.trim() !== "" && (typeof each.anchor === "string" || typeof each.block === "string"))
    .map((each) => ({ text: each.text, level: Number.isInteger(each.level) ? each.level : 1, ...(typeof each.anchor === "string" ? { anchor: each.anchor } : {}), ...(typeof each.block === "string" ? { block: each.block } : {}) }))
    .slice(0, 200);
}

/**
 * What this page writes for the one chosen (GET link-for): `want` { to (a document's file id) | path (a file's, from the folder's
 * root) | name (a vault's note not there yet: the words typed), section (a heading's anchor, block or words), alias, embedded (an
 * embed), inCell (the text a table's cell's) }, asked as link-for's heading, alias, embed=1 and cell=1. One of
 * { chip: { href, target? } }, { link: { href, words } }, { mention: { href, words } }, { wiki: { inside, alias?, embed? }, atom }
 * (links/subpage.mjs linkNode makes the node of it); null with no answer.
 */
export async function linkFor(own, want, signal) {
  if (!onFolderPage() || !own?.slug) return null;
  const { to = null, path = null, name = null, section = null, alias = null, embedded = false, inCell = false } = want ?? {};
  if (!to && !path && !name) return null;
  return askFolder("link-for", { from: own.slug, to, path, name, heading: section, alias, embed: embedded ? 1 : null, cell: inCell ? 1 : null }, signal);
}

// The look of a file's row, by its kind (link-files' `kind`): line drawings of the menu's weight (menu.mjs: 1.25px lines on 20px).
const SHEET = '<path d="M5 18.33a1.67 1.67 0 0 1-1.67-1.66V3.33a1.67 1.67 0 0 1 1.67-1.66h6.67a2 2 0 0 1 1.42.58l2.99 2.99a2 2 0 0 1 .59 1.43v10a1.67 1.67 0 0 1-1.67 1.66z"/><path d="M11.67 1.67v4.16c0 .46.37.84.83.84h4.17"/>';
export const FILE_ICONS = {
  picture: svg('<rect x="3.25" y="4.25" width="13.5" height="11.5" rx="2"/><circle cx="7.5" cy="8.25" r="1.25"/><path d="m3.75 14.25 3.6-3.4a1 1 0 0 1 1.36 0l1.79 1.65 2.1-2.05a1 1 0 0 1 1.4 0l2.75 2.75"/>'),
  pdf: svg(`${SHEET}<path d="M6.5 11.25h7v3.5h-7z"/>`),
  media: svg('<rect x="3.25" y="4.25" width="13.5" height="11.5" rx="2"/><path d="M8.5 7.6v4.8l3.9-2.4z"/>'),
  data: svg('<rect x="3" y="4" width="14" height="12" rx="2.25"/><path d="M3 8.5h14M3 12.25h14M8.25 8.5V16"/>'),
  text: svg(`${SHEET}<path d="M6.5 10.25h7M6.5 13.25h4.5"/>`),
  web: svg('<circle cx="10" cy="10" r="6.75"/><path d="M3.25 10h13.5M10 3.25c1.85 1.85 2.75 4.15 2.75 6.75S11.85 14.9 10 16.75C8.15 14.9 7.25 12.6 7.25 10S8.15 5.1 10 3.25z"/>'),
  other: PAGE_ICON,
};

/** The files `found` (readFiles), as rows of a menu: each its kind's icon, its name with its extension and in gray the folder it is in; choose(file) for the row chosen. */
export const fileRows = (found, choose) => found.map((file) => ({ label: file.name, hint: file.dir || null, long: true, icon: FILE_ICONS[file.kind] ?? FILE_ICONS.other, run: () => choose(file) }));

/** The headings of `headings` (readHeadings) whose words match `query`, best first (at most HEADINGS_MOST). */
export const findHeadings = (headings, query) => matching(headings, query, (each) => each.text, HEADINGS_MOST);

/** The headings `found` as rows of a menu: each its level's "H", its words, in gray the page it is of (`of`); choose(heading) for the row chosen. */
export const headingRows = (found, of, choose) => found.map((heading) => ({ label: heading.text, hint: of || null, long: true, icon: headingIcon(Math.min(Math.max(heading.level, 1), 6)), run: () => choose(heading) }));

/** The rows that say the folder's files are still being looked through (readFiles' `pending`): grey, never chosen. */
export const lookingRows = (pending) => (pending ? [{ label: t("还在找…"), icon: PAGE_ICON, long: true, disabled: true }] : []);

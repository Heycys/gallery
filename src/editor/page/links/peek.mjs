import { Z } from "../../../shared/layers.mjs";
import { language, t } from "../../../shared/i18n/index.mjs";
import { UI_ICONS } from "../../../shared/ui-icons.mjs";
import { extensionOf, fileKindOf } from "../../../shared/format-rows.mjs";
import { isFolderId } from "../../../shared/project-id.mjs";
import { projectOfPath, workspaceAddress } from "../../../shared/workspace-address.mjs";
import { embedFragment, embedLinkAt } from "../folder-embeds.mjs";
import { pageIcon, peekAddress } from "./pages.mjs";
import { shownAddress } from "./address.mjs";
import { own } from "../overlays.mjs";
import { placeBox } from "../placement.mjs";
import { tooltip } from "../tooltip.mjs";
import { addStyle, appear, copyAddress, element, fadeAway, mount } from "../ui.mjs";

// A peek (0.5.2 双链, docs/editor.md "Peeks", docs/folders.md "Links, peeks and backlinks"): the card a pointer resting on a link to
// something of the folder brings up, read only, so that what it leads to is seen without leaving the page. A local folder's page
// alone (its address /~fp-…/…: the folder's runtime answers it), the editing page and the read-only one (演示视图 none).
//
// What brings one: a page block (a.doc-link-mention), a wikilink's atom (.doc-md-atom[data-md-href], an embed not opened too) and a
// link of an address relative to the document (no scheme, no //, no # first: a web address keeps its own card, links/index.mjs),
// in `main` or in a note an embed shows opened (asked from that note: folder-embeds.mjs embedLinkAt). Resting on one: the pointer
// moved onto it (one that came under a still pointer brings nothing, as a link's card), stayed DELAY with no button held, no menu,
// card or dialog open; it goes LEAVE after the pointer left the link and the card, at once on a key (a modifier alone keeps it: Ctrl
// on its 打开), on a press elsewhere, on the page scrolled or the link gone or moved (guard, as tooltip.mjs guardBubble, the card's own
// scrolling excepted). Each page's installers (startPeek: the editor's links/index.mjs, a folder's folder-links.mjs, a Gallery
// document's wikilinks) each say which elements they take and how theirs open; one installed later is asked first (a Markdown page
// has the editor's and the folder's: the folder's follows its links).
//
// What it shows is the folder's runtime's (GET /__gallery/folder/peek?from=&href=|wiki=|target=: src/server/folder-peek.mjs), asked
// only once the rest is over, the question dropped as the pointer leaves, its answer kept KEPT on the page: a header (the target's
// icon, its title, in gray the link's address: as its file writes it, shown as the link card shows it, address.mjs shownAddress; a
// wikilink's the path of what it found, its heading after it, or its words where it found nothing; cut short, the whole of it on a
// rest over it; at its right 复制链接, which copies what the link card's copy does: pages.mjs peekAddress; none for a wikilink to
// nothing; on an editable page's own link 编辑链接, which swaps the card for the link's card; 打开, which follows the link as a click
// does: Ctrl/⌘ a tab of its own, Alt the side), and under it a Markdown note's part as
// HTML (that section, that block, or its start: made safe again here as an embed's is, embedFragment), a Gallery document's words
// (headings, paragraphs, items, quotes, code: text alone, never markup), a picture, a file's facts (its kind, size and time), or a
// line saying it is not there. Nothing of it is a link: its links neither bring a peek nor follow (a card never opens another).
// Nothing is written: the card is the page's own node (data-doc-dev) outside `main`, no undo step, no commit.

const DELAY = 600; // resting on a link this long brings its card (a link's card's, links/index.mjs HOVER_DELAY)
const LEAVE = 300; // the card goes this long after the pointer left the link and the card
const KEPT = 30_000; // an answer is kept on the page this long
const DRIFT = 2; // the link moved or changed its size more than this: the card goes
const WIDTH = 360;
const TALLEST = 320;

const STYLE = `
  .ge-peek {
    position: fixed; left: 0; top: 0; z-index: ${Z.card}; box-sizing: border-box; display: flex; flex-direction: column; width: ${WIDTH}px; max-width: calc(100vw - 16px); max-height: ${TALLEST}px; overflow: hidden;
    border-radius: var(--ge-r-card); background: var(--ge-bg); color: var(--ge-tx); box-shadow: var(--ge-shadow-card);
    font: 14px/1.5 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; text-align: start;
  }
  .ge-peek-head { display: flex; align-items: center; gap: 8px; flex: none; min-width: 0; padding: 8px 6px 6px 12px; }
  .ge-peek-icon { display: flex; align-items: center; justify-content: center; flex: none; width: 20px; height: 20px; color: var(--ge-ico); }
  .ge-peek-icon img { display: block; width: 18px; height: 18px; object-fit: contain; }
  .ge-peek-icon svg { display: block; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .ge-peek-names { flex: 1; min-width: 0; }
  .ge-peek-title { overflow: hidden; font-weight: 600; line-height: 20px; white-space: nowrap; text-overflow: ellipsis; }
  .ge-peek-path { overflow: hidden; color: var(--ge-tx3); font-size: 12px; line-height: 16px; white-space: nowrap; text-overflow: ellipsis; }
  .ge-peek-tool { display: flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 28px; padding: 0; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-ico); cursor: pointer; }
  .ge-peek-tool:is(:hover, :focus-visible) { outline: none; background: var(--ge-hover); }
  .ge-peek-tool:active { background: var(--ge-press); }
  .ge-peek-tool svg { display: block; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; stroke-linejoin: round; }
  .ge-peek-body { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 2px 12px 12px; }
  .ge-peek-note { padding: 0 12px 12px 40px; color: var(--ge-tx3); font-size: 13px; line-height: 20px; }
  /* The words of a note or a document as its page's flow lays them out (the kit's flow.css: .doc-column), smaller. */
  .ge-peek-content {
    --doc-body-font-size: 14px; --doc-body-line-height: 22px; --doc-paragraph-gap: 8px; --doc-space: .5;
    --doc-h1-font-size: 18px; --doc-h1-line-height: 26px; --doc-h2-font-size: 16px; --doc-h2-line-height: 24px;
    --doc-h3-font-size: 15px; --doc-h3-line-height: 22px; --doc-h4-font-size: 14px; --doc-h4-line-height: 22px;
    font-size: var(--doc-body-font-size); line-height: var(--doc-body-line-height); color: var(--doc-text, var(--ge-tx)); overflow-wrap: anywhere;
  }
  .ge-peek-content :is(a, [data-md-href]) { cursor: default; }
  .ge-peek-content :is(img, video, svg) { max-width: 100%; height: auto; }
  .ge-peek-content pre { white-space: pre-wrap; margin: 0 0 8px; padding: 8px 10px; border-radius: var(--ge-r-ctl); background: var(--ge-field); font: 12.5px/1.5 ui-monospace, "Cascadia Mono", Consolas, monospace; }
  .ge-peek-picture { display: flex; align-items: center; justify-content: center; margin: 0; padding: 0; border-radius: var(--ge-r-ctl); background: var(--ge-field); }
  .ge-peek-picture img { display: block; max-width: 100%; max-height: 240px; object-fit: contain; border-radius: var(--ge-r-ctl); }
  .ge-peek-facts { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; margin: 0; padding: 0 0 0 28px; font-size: 13px; line-height: 20px; }
  .ge-peek-facts dt { color: var(--ge-tx3); }
  .ge-peek-facts dd { margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
`;

// The icons of a header, Lucide's file outlines of the workbench's sidebar (components/icons.ts), in 24 units: by what the runtime
// said the target is, else by its name (shared/format-rows.mjs: a row's `icon`).
const OUTLINE = '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/>';
const ICONS = {
  page: OUTLINE,
  markdown: `${OUTLINE}<path d="M16 13H8"/><path d="M16 17H8"/>`,
  table: `${OUTLINE}<path d="M8 13h2"/><path d="M14 13h2"/><path d="M8 17h2"/><path d="M14 17h2"/>`,
  records: `${OUTLINE}<path d="M10 12a1 1 0 0 0-1 1v1a1 1 0 0 1-1 1 1 1 0 0 1 1 1v1a1 1 0 0 0 1 1"/><path d="M14 18a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-1a1 1 0 0 0-1-1"/>`,
  text: `${OUTLINE}<path d="M9 13v-1h6v1"/><path d="M12 12v6"/><path d="M11 18h2"/>`,
  fileImage: `${OUTLINE}<circle cx="10" cy="12" r="2"/><path d="m20 17-1.296-1.296a2.41 2.41 0 0 0-3.408 0L9 22"/>`,
  filePdf: '<path d="M4 10V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2h-3"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><rect x="2" y="13" width="12" height="7.5" rx="1.5"/><path d="M5.5 16.75h5"/>',
  fileAudio: '<path d="M11.65 22H18a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v10.35"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M8 20v-7l3 1.474"/><circle cx="6" cy="20" r="2"/>',
  fileVideo: `${OUTLINE}<path d="M15.033 13.44a.647.647 0 0 1 0 1.12l-4.065 2.352a.645.645 0 0 1-.968-.56v-4.704a.645.645 0 0 1 .967-.56z"/>`,
  sheets: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 9v12"/><path d="M15 9v12"/>',
};
const iconSvg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? OUTLINE}</svg>`;
const uiSvg = (icon) => `<svg viewBox="0 0 ${icon.box} ${icon.box}" aria-hidden="true">${icon.body}</svg>`;

// What a link's address is when it is one of the folder's: no scheme, no //, no # first, not empty.
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** Whether `href` (as a link writes it) is an address relative to the document: one a peek asks of the folder. */
export const localHref = (href) => {
  const text = String(href ?? "").trim();
  return text !== "" && !text.startsWith("#") && !text.startsWith("//") && !SCHEME.test(text);
};

// This page is a local folder's document's (its address /~fp-…/…): the folder's runtime answers its peeks.
const onFolderPage = () => isFolderId(projectOfPath(globalThis.location?.pathname ?? "") ?? "");

// ---------- the installers ----------

// Each `{ slug, find(target) -> found | null, open(found, intent), edit(node) -> (() => void) | null, blocked(), tabs(), say }`, the
// latest first. found: { node (what the card stands by), query ({ href } | { wiki } | { href, target }), from (the document it is
// asked from: a note an embed shows; null this page), words (what the link shows) }. intent: false (here), true (a tab of its own),
// "side" (in the split's other side).
const sources = [];
let started = false;

/**
 * Peeks on this page (above), by an installer's rules: `slug` the document's id (none: another installer's), `find(target)` what an element of the page is a
 * link to (found, above) or null for none of its, `open(found, intent)` follows it as a click would, `edit(node)` the way to change
 * that link (an editable page's own <a>: its link card) or null, `blocked()` whether something stands open that no card may cover
 * (a menu, a card of the editor's), `tabs()` whether the workbench opens documents in tabs of its own (the session's keys: an
 * intent "side" is nothing else), `say(text, kind)` a notice (复制链接's 已复制链接: the first installer's that has one). Listening
 * starts once on a page, at the first; nothing on a page of no local folder.
 */
export function startPeek({ slug, find, open, edit = null, blocked = () => false, tabs = () => false, say = null }) {
  if (typeof document === "undefined" || !onFolderPage() || typeof find !== "function") return;
  sources.unshift({ slug, find, open, edit, blocked, tabs, say });
  if (started) return;
  started = true;
  addStyle(STYLE);
  document.addEventListener("mouseover", over, true);
  document.addEventListener("mousemove", moved, { passive: true, capture: true });
  addEventListener("pointerdown", pressed, true);
  addEventListener("keydown", keyed, true);
  addEventListener("blur", () => close(), false);
  // What the folder says changed (a file came, went or was renamed; a note an embed shows; the workspace's data): asked again.
  for (const type of ["doc-links-changed", "doc-embeds-changed", "doc-workspace-change"]) addEventListener(type, () => answers.clear());
}

/** Whether the element `node` is a link a peek is brought by on this page (a link's own card stands back for it: links/index.mjs). */
export const peekable = (node) => Boolean(foundAt(node));

/** Close the card at once (the page's own reasons: a card of the editor's opening in its place). */
export const closePeek = () => close();

// What the installers say an element is, the first that takes it.
function foundAt(target) {
  const node = target?.nodeType === 1 ? target : target?.parentElement ?? null;
  if (!node || node.closest?.("[data-ge-peek]")) return null;
  for (const source of sources) {
    let found = null;
    try {
      found = source.find(node);
    } catch {
      found = null;
    }
    if (found?.node && found.query) return { ...found, source };
  }
  return null;
}

// A link's card or a menu of the editor's, a detail card or any dialog, the format bar: no peek over them.
const blockedNow = () => sources.some((source) => {
  try {
    return source.blocked();
  } catch {
    return false;
  }
}) || Boolean(document.querySelector("dialog[open]"));

// ---------- resting ----------

let reached = null; // the found the pointer came over, until a move starts the wait for its card
let waiting = null; // { found, timer, ask: AbortController | null }
let leaving = 0; // the timer of the card's going
let shown = null; // { node, found, guard(): stop watching, edit }
let pointer = null; // where the pointer last moved to

function over(event) {
  if (event.buttons) return cancelWait();
  const found = foundAt(event.target);
  if (shown && (shown.node.contains(event.target) || (found && found.node === shown.found.node))) {
    clearTimeout(leaving);
    leaving = 0;
    reached = null;
    return;
  }
  if (shown && !leaving) leaving = setTimeout(() => close(), LEAVE);
  if (waiting && waiting.found.node !== found?.node) cancelWait();
  reached = found;
}

function moved(event) {
  const still = pointer && pointer.x === event.clientX && pointer.y === event.clientY;
  pointer = { x: event.clientX, y: event.clientY };
  if (still || event.buttons || !reached) return;
  const found = reached;
  reached = null;
  if (shown?.found.node === found.node || waiting?.found.node === found.node) return;
  cancelWait();
  waiting = { found, ask: null, timer: setTimeout(() => void rest(found), DELAY) };
}

function pressed(event) {
  cancelWait();
  reached = null;
  if (shown && !shown.node.contains(event.target)) close();
}

const MODIFIERS = new Set(["Control", "Meta", "Alt", "Shift", "AltGraph", "OS"]);
function keyed(event) {
  if (MODIFIERS.has(event.key)) return;
  cancelWait();
  reached = null;
  if (shown) close();
}

function cancelWait() {
  if (!waiting) return;
  clearTimeout(waiting.timer);
  waiting.ask?.abort();
  waiting = null;
}

// ---------- asking ----------

const answers = new Map(); // a question's key -> { at, answer }

const questionOf = (found) => {
  const from = found.from ?? found.source.slug ?? sources.find((source) => source.slug)?.slug ?? "";
  return { from, key: `${from}\n${JSON.stringify(found.query)}` };
};

// The rest is over: the card's answer asked (or the one kept), the card shown when it comes, while the pointer is still on the link.
async function rest(found) {
  const mine = waiting;
  if (!mine || mine.found !== found) return;
  if (!found.node.isConnected || blockedNow()) return void cancelWait();
  const { from, key } = questionOf(found);
  let answer = null;
  const kept = answers.get(key);
  if (kept && Date.now() - kept.at < KEPT) answer = kept.answer;
  else {
    mine.ask = new AbortController();
    try {
      const params = new URLSearchParams({ from, ...found.query });
      const response = await fetch(workspaceAddress(`/__gallery/folder/peek?${params}`), { cache: "no-store", signal: mine.ask.signal });
      answer = await response.json().catch(() => null);
    } catch {
      answer = null;
    }
    if (answer && typeof answer === "object") {
      for (const [old, { at }] of answers) if (Date.now() - at >= KEPT) answers.delete(old);
      answers.set(key, { at: Date.now(), answer });
    }
  }
  if (waiting !== mine) return;
  waiting = null;
  if (!found.node.isConnected || blockedNow()) return;
  const read = readAnswer(answer, found);
  if (read) show(found, read);
}

// What the runtime answered, as the card shows it, or null for nothing to show (no answer, a route not there, the server away).
// Read loosely (src/server/folder-peek.mjs writes it): { ok: true, kind ("doc" | "file", or resolve's "web" | "folder"), title,
// name, path (from its folder's root: a wikilink's gray line), parent (its folder's name and directory: the gray line was it before
// 0.5.2's addresses, the link's own address now), slug, folder, block (what copying it names), icon (a document's), format, type (a
// file's: picture, pdf, media, data, text, web, other), size, mtime, and its words: html (a Markdown note's part, made safe there
// and here again), blocks ([{ t, text }]: a Gallery document's), src (a picture's address, this server's), or why there are none
// (large, placeholder, hidden, unreadable, closed: its facts alone) } or a refusal { ok: false, reason } of resolve's (missing,
// ambiguous, outside, loose).
const NOT_THERE = new Set(["missing", "ambiguous", "outside", "loose"]);
function readAnswer(answer, found) {
  if (!answer || typeof answer !== "object") return null;
  const text = (value) => (typeof value === "string" && value.trim() ? value : null);
  const number = (value) => (Number.isFinite(value) ? value : null);
  if (answer.ok !== true) {
    if (!NOT_THERE.has(answer.reason)) return null;
    return { missing: answer.reason, count: Array.isArray(answer.paths) ? answer.paths.length : Array.isArray(answer.candidates) ? answer.candidates.length : 2, title: found.words || wikiName(found), address: addressOf(found, null), answer };
  }
  const doc = answer.doc && typeof answer.doc === "object" ? answer.doc : {};
  const path = text(answer.path) ?? text(doc.path) ?? (answer.kind === "web" ? text(answer.href) : null) ?? "";
  const name = text(answer.name) ?? path.split("/").pop() ?? "";
  const format = text(answer.format) ?? text(doc.format);
  const kind = text(answer.kind);
  const blocks = Array.isArray(answer.blocks) ? answer.blocks.filter((block) => block && typeof block.text === "string").slice(0, 60) : null;
  const html = typeof answer.html === "string" ? answer.html : null;
  const picture = sameOrigin(text(answer.src) ?? text(answer.picture));
  // A document with no title of its own by its name less its extension, as the sidebar and the tabs write it.
  const title = text(answer.title) ?? text(doc.title) ?? (kind === "doc" ? name.replace(/\.(?:html?|md|markdown)$/i, "") : name);
  // A document's own icon (an emoji, a glyph, a picture of its folder: the server draws it, as a search's rows show it), this folder's.
  const icon = kind === "doc" && text(answer.icon) && !text(answer.folder) && text(answer.slug) ? text(answer.icon) : null;
  return {
    title: title || found.words || name,
    address: addressOf(found, path),
    answer,
    icon: iconOf({ kind, format, name, picture, type: text(answer.type) }),
    docIcon: icon ? { value: icon, slug: text(answer.slug) } : null,
    blocks, html, picture, name,
    size: number(answer.size) ?? number(doc.size),
    mtime: number(answer.mtime) ?? number(answer.mtimeMs) ?? number(doc.mtime),
    typeName: kind === "folder" ? t("文件夹") : typeName(name, format),
  };
}

// An address of this server's (a picture of the folder, as the media route serves it), or null for any other.
function sameOrigin(address) {
  if (!address) return null;
  try {
    const url = new URL(address, location.href);
    return url.origin === location.origin && /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

// The gray line under the title: the link's address as its file writes it, shown (address.mjs shownAddress: its escapes of
// characters outside ASCII as those characters), one of a note an embed shows as that note writes it; a wikilink's (no address in
// its file: a name) the path of what it found from its folder's root (`path`, the answer's), the heading or block it names after
// it (its # part, before a |), or with nothing found its target as written.
function addressOf(found, path) {
  if (typeof found.query.href === "string") return shownAddress(found.query.href);
  const wiki = typeof found.query.wiki === "string" ? found.query.wiki : "";
  const bar = wiki.indexOf("|");
  const link = (bar < 0 ? wiki : wiki.slice(0, bar)).trim();
  const hash = link.indexOf("#");
  if (!path) return link;
  return hash < 0 ? path : `${path}${link.slice(hash).trimEnd()}`;
}

// The name a wikilink names (its target), for a card with nothing found.
const wikiName = (found) => {
  const wiki = found.query.wiki;
  if (typeof wiki !== "string") return "";
  const bar = wiki.indexOf("|");
  const link = bar < 0 ? wiki : wiki.slice(0, bar);
  const hash = link.indexOf("#");
  return (hash < 0 ? link : link.slice(0, hash)).trim();
};

// The header's drawing: a Markdown note's, a picture's, a PDF's, a sound's or a video's, a table's, a text's, else a page's.
const BY_TYPE = { picture: "fileImage", pdf: "filePdf", data: "table", text: "text" };
function iconOf({ kind, format, name, picture, type }) {
  if (format === "markdown") return "markdown";
  if (format === "gallery-html" || kind === "doc") return "page";
  if (picture) return "fileImage";
  const row = fileKindOf(name);
  const icon = row.kind === "unknown" ? null : row.row.icon;
  if (ICONS[icon]) return icon;
  if (icon === "code" || icon === "latex") return "text";
  if (type === "media") return "fileVideo";
  return BY_TYPE[type] ?? "page";
}

// What kind of file it is, as the facts say it: its extension (PDF, CSV…), else its format's name.
function typeName(name, format) {
  const extension = extensionOf(name);
  if (extension) return extension.slice(1).toUpperCase();
  const row = fileKindOf(name);
  return row.kind === "unknown" ? (format ?? "") : row.row.label;
}

const sizeText = (bytes) => {
  if (bytes < 1024) return t("{0} 字节", bytes);
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
};
const timeText = (ms) => {
  try {
    return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
};

// ---------- the card ----------


function tool(label, icon, run) {
  const node = element("button", { type: "button", class: "ge-peek-tool", "aria-label": label, html: icon });
  node.addEventListener("mousedown", (event) => event.preventDefault()); // the focus stays where it is
  node.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    run(event);
  });
  node.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    run(event);
  });
  return node;
}

function show(found, read) {
  close(true);
  const { source } = found;
  const opens = !read.missing;
  const edit = editOf(found.node);
  const tools = [];
  // 复制链接: what the link card copies of the same link (pages.mjs peekAddress), worked out at the click (the list may have come
  // since); none for a wikilink that leads to nothing.
  if (!(read.missing && typeof found.query.wiki === "string")) {
    const button = tool(t("复制链接"), uiSvg(UI_ICONS.copy), () => {
      const address = peekAddress(found.query, found.from ?? null, read.answer);
      const say = sources.find((each) => typeof each.say === "function")?.say ?? (() => {});
      if (address) copyAddress(address, say);
    });
    tooltip(button, t("复制链接"));
    tools.push(button);
  }
  if (edit) {
    const button = tool(t("编辑链接"), uiSvg(UI_ICONS.rename), () => {
      close(true);
      edit();
    });
    tooltip(button, t("编辑链接"));
    tools.push(button);
  }
  if (opens) {
    const button = tool(t("打开"), uiSvg(UI_ICONS.arrowsDiagonal), (event) => {
      const intent = linkIntent(event, source.tabs());
      close(true);
      source.open(found, intent);
    });
    tooltip(button, t("打开"));
    tools.push(button);
  }
  const names = element("div", { class: "ge-peek-names" }, element("div", { class: "ge-peek-title", text: read.title || "" }));
  if (read.address) {
    // Cut short (its end, where a file's name is, under the ellipsis): the whole of it on a rest over it.
    const line = element("div", { class: "ge-peek-path", text: read.address });
    tooltip(line, () => (line.scrollWidth > line.clientWidth ? read.address : null));
    names.append(line);
  }
  const head = element("div", { class: "ge-peek-head" }, element("span", { class: "ge-peek-icon", html: read.docIcon ? pageIcon({ icon: read.docIcon.value, slug: read.docIcon.slug }) : iconSvg(read.icon ?? "page") }), names, ...tools);
  const node = element("div", { class: "ge-peek", role: "dialog", "aria-label": read.title || t("预览"), "data-ge-peek": "" }, head);
  const body = bodyOf(found, read);
  if (body) node.append(body);
  // Nothing in it is a link to follow: a click on one goes nowhere (打开 is the card's way), and no peek comes of it (foundAt).
  node.addEventListener("click", (event) => {
    if (event.target.closest?.("a, [data-md-href], area")) event.preventDefault();
  });
  mount(node);
  own(node, "peek", { alive: () => shown?.node === node });
  const rect = found.node.getClientRects()[0] ?? found.node.getBoundingClientRect();
  const { left, top } = placeBox(rect, { width: node.offsetWidth, height: node.offsetHeight }, { gap: 6 });
  node.style.left = `${Math.round(left)}px`;
  node.style.top = `${Math.round(top)}px`;
  appear(node, rect, { keys: false });
  shown = { node, found, guard: guard(found.node, node) };
  clearTimeout(leaving);
  leaving = 0;
}

// The way to change the link `node` is (an editable page's own <a>: its link card), from the first installer that has one.
function editOf(node) {
  for (const source of sources) {
    const run = source.edit?.(node) ?? null;
    if (typeof run === "function") return run;
  }
  return null;
}

// What the card shows under its header.
function bodyOf(found, read) {
  if (read.missing) {
    const vaultNote = read.missing === "missing" && typeof found.query.wiki === "string" && document.documentElement.hasAttribute("data-ge-obsidian");
    const said = read.missing === "ambiguous" ? t("有 {0} 篇同名的文档，不知道该打开哪一篇。", read.count)
      : read.missing === "outside" ? t("这个链接指向文件夹外面，Gallery 打不开。")
      : read.missing === "loose" ? t("这份文档是单独打开的，打不开它旁边的文件：先添加它所在的文件夹（gallery folder add）。")
      : vaultNote ? t("还没有这篇笔记") : t("没有找到这篇文档");
    return element("div", { class: "ge-peek-note", text: said });
  }
  if (read.html !== null) {
    const content = element("div", { class: "doc-column ge-peek-content" });
    content.append(embedFragment(document, read.html));
    for (const nested of content.querySelectorAll("[data-ge-embed-part]")) nested.removeAttribute("data-ge-embed-part");
    drawn(content);
    return element("div", { class: "ge-peek-body" }, content);
  }
  if (read.blocks) return element("div", { class: "ge-peek-body" }, wordsOf(read.blocks));
  if (read.picture) {
    const image = element("img", { src: read.picture, alt: read.name, draggable: "false", decoding: "async" });
    const body = element("div", { class: "ge-peek-body" }, element("figure", { class: "ge-peek-picture" }, image));
    // A picture the media route serves none of (one of a path the folder leaves out: its .gitignore, node_modules): its facts.
    image.addEventListener("error", () => {
      const facts = factsOf(read);
      if (facts) body.replaceChildren(facts);
      else body.remove();
    }, { once: true });
    return body;
  }
  const facts = factsOf(read);
  return facts ? element("div", { class: "ge-peek-body" }, facts) : null;
}

// A file's facts: its kind, size and time (none of them where the answer gave none, as a hidden file's), or null for none.
function factsOf(read) {
  const facts = element("dl", { class: "ge-peek-facts" });
  const fact = (label, value) => {
    if (value) facts.append(element("dt", { text: label }), element("dd", { text: value }));
  };
  fact(t("类型"), read.typeName);
  fact(t("大小"), read.size !== null ? sizeText(read.size) : "");
  fact(t("修改时间"), read.mtime !== null ? timeText(read.mtime) : "");
  return facts.childElementCount ? facts : null;
}

// A Gallery document's words ([{ t, text, depth?, ordered? }]: its headings, paragraphs, items, quotes and code), as nodes of
// their text alone; an item in a list of its kind (numbered or not) `depth` levels in, under the item before it.
const TAGS = { h1: "h1", h2: "h2", h3: "h3", p: "p", li: "li", quote: "blockquote", code: "pre" };
function wordsOf(blocks) {
  const content = element("div", { class: "doc-column ge-peek-content" });
  let lists = []; // the lists open now, by depth: { node, ordered }
  for (const block of blocks) {
    const tag = TAGS[block.t] ?? "p";
    const node = document.createElement(tag);
    node.textContent = block.text;
    if (tag !== "li") {
      lists = [];
      content.append(node);
      continue;
    }
    const depth = Math.min(Number.isInteger(block.depth) && block.depth > 0 ? block.depth : 0, lists.length);
    const ordered = block.ordered === true;
    lists = lists.slice(0, depth + 1);
    if (lists[depth]?.ordered !== ordered) {
      const list = document.createElement(ordered ? "ol" : "ul");
      (depth ? lists[depth - 1].node.lastElementChild ?? lists[depth - 1].node : content).append(list);
      lists[depth] = { node: list, ordered };
    }
    lists[depth].node.append(node);
  }
  return content;
}

// The kit's drawing of a note's formulas and code (as folder-embeds.mjs draws an embed's).
function drawn(content) {
  try {
    globalThis.DocMath?.render?.(content);
  } catch {}
  for (const code of content.querySelectorAll(".doc-code")) {
    try {
      globalThis.DocCode?.draw?.(code);
    } catch {}
  }
}

// `quick`: closed for something in its place (another card, a click on its own button): at once, no fade.
function close(quick = false) {
  clearTimeout(leaving);
  leaving = 0;
  if (!shown) return;
  const { node, guard: stop } = shown;
  shown = null;
  stop();
  if (quick) node.remove();
  else fadeAway(node);
}

// What closes the card besides the pointer (tooltip.mjs guardBubble's rules, the card's own scrolling and wheel excepted): the page
// scrolled (this window's, the workbench's that holds it), the wheel elsewhere, the window's blur, the page hidden or put away; the
// link taken out, hidden or moved, seen at every frame.
function guard(link, card) {
  const start = link.getBoundingClientRect();
  const wins = new Set([window]);
  try {
    if (window.parent !== window && window.parent.document) wins.add(window.parent);
  } catch {} // a window of another origin
  const away = (event) => {
    if (event && card.contains(event.target)) return;
    close();
  };
  const events = [];
  const listen = (target, type, on, options) => {
    target.addEventListener(type, on, options);
    events.push([target, type, on, options]);
  };
  for (const win of wins) {
    listen(win, "scroll", away, { capture: true, passive: true });
    listen(win, "wheel", away, { capture: true, passive: true });
    listen(win, "pagehide", () => close(true), false);
  }
  listen(document, "visibilitychange", () => { if (document.hidden) close(true); }, false);
  let frame = 0;
  const tick = () => {
    if (!link.isConnected || link.getClientRects().length === 0) return close(true);
    const box = link.getBoundingClientRect();
    if (Math.abs(box.left - start.left) > DRIFT || Math.abs(box.top - start.top) > DRIFT || Math.abs(box.width - start.width) > DRIFT || Math.abs(box.height - start.height) > DRIFT) return close();
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    for (const [target, type, on, options] of events) target.removeEventListener(type, on, options);
  };
}

// ---------- finders the installers share ----------

/**
 * A folder's page's links as a peek finds them (folder-links.mjs's, a Gallery document's wikilinks too): a wikilink's atom or an embed
 * not opened (`{ wiki }`), a page block (`{ href, target }`), a link of a relative address (`{ href }`), in `main` or in a note an
 * embed shows opened (asked from that note). `atoms`: wikilinks' atoms alone (a Gallery document's, whose own links are the editor's).
 */
export function folderFinder({ atoms = false } = {}) {
  return (node) => {
    if (node.closest('[data-ge-embed="link"]')) return null; // an embed's own button: it opens the note
    const embedded = embedLinkAt(node);
    if (embedded?.none) return null;
    const from = embedded?.from ?? null;
    const atom = (embedded ? node.closest("[data-ge-embed-from] [data-md-href]") : node.closest("main [data-md-href]"));
    if (atom && (embedded ? embedded.wiki !== undefined : true) && !atom.hasAttribute("data-ge-embed-open")) {
      const wiki = atom.getAttribute("data-md-href") ?? "";
      return wiki ? { node: atom, query: { wiki }, from, words: atom.textContent.trim() } : null;
    }
    if (atoms) return null;
    const link = embedded ? embedded.link : node.closest("main a[href]");
    if (!link || link.hasAttribute("download")) return null;
    const href = (link.getAttribute("data-ge-href") ?? link.getAttribute("href") ?? "").trim();
    if (!localHref(href)) return null;
    const target = link.getAttribute("data-doc-target");
    return { node: link, query: { href, ...(target ? { target } : {}) }, from, words: link.textContent.trim() };
  };
}

/**
 * The intent of a click on a link: true a tab of its own (Ctrl, ⌘, the middle button), "side" the split's other side (Alt, where
 * the workbench has tabs: `tabs`), else false (here). What a tab of its own is where the page is in no workbench the caller says.
 */
export const linkIntent = (event, tabs) => (event.ctrlKey || event.metaKey || event.button === 1 ? true : event.altKey && tabs ? "side" : false);

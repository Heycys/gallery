import { localPath } from "../../shared/workspace-address.mjs";
import { escapeAttribute, escapeText, escapeTyped, unescapeText } from "../../shared/escape.mjs";
import { formatRange, isInkClass, isUnderlineClass, markValue } from "./marks.mjs";
import { FILE_UNDERLINE } from "../../shared/degrade.mjs";
import { ZWSP, inlineItems, spaceAround } from "../../shared/inline-spacing.mjs";
import { ATTRIBUTES, BLOCK_TYPES, HOLDS_ONE, HOSTS, HOST_NAMES, PART_SELECTOR, REMOVED_EMPTY, SIZES, TEXT_BLOCKS, TOGGLES, attributeValue, blockTypeOf, capsFor, emptyWaits, firstBlockOf, isLead, leadOf, removedFromAnywhere, sizeValue, textTypeOf, writtenEmpty } from "../components/registry.mjs";
import { PARAGRAPH } from "../components/kit.mjs";
import { isNoteTab } from "../components/paragraph/index.mjs";
import { DIALOG_TRIGGER, cardNamed } from "../components/dialog/index.mjs";
import { COPY_KEYS } from "../components/figure/index.mjs";
import { panelOf } from "../components/sheets/index.mjs";
import { gridOf, tableChange } from "../components/table/grid.mjs";
import { HELD_TAGS, heldListType, listType } from "../components/list/index.mjs";
import { isFlowchart, isStep } from "../components/flowchart/index.mjs";
import { markEmpty } from "../components/placeholder.mjs";
import { carry } from "../components/align.mjs";
import { unread } from "./tex.mjs";
import { MENTION, MENTION_ICON, MENTION_PAGE, MENTION_TARGET as TARGET } from "../../shared/components/mention.mjs";
import { FLOW_BLOCKS } from "../../shared/components/index.mjs";
import { PROVISIONAL } from "../../shared/provisional.mjs";
import { giveLine } from "../../shared/components/list.mjs";
import { isFileLink } from "../../shared/page-address.mjs";
import { refs } from "../../shared/document-refs.mjs";
import { FOOTNOTE_REFERENCE } from "../../shared/footnote-numbers.mjs";
import { ownInline } from "./own.mjs";
import { pageOfUnit } from "./page-objects.mjs";
import { allows } from "./profile.mjs";
import { t } from "../../shared/i18n/index.mjs";

// Browser core of in-place text editing (DOM only; tested with jsdom).
// The editing DOM of a block is rebuilt from the block's source, never from the
// component-enhanced runtime DOM. Inline formulas stay rendered as non-editable chips and are
// written back as their exact source text. Markers are data-ge-* attributes, so a block can be
// restored from an innerHTML snapshot (undo/redo) without losing them; they are never saved.

// Atoms: inline formulas, and links shown as their page's icon and title (图标视图: links/views.mjs),
// and inline elements of the report's own (own.mjs: a badge, a citation), kept whole as the file
// writes them (data-ge-own: none of a formula's looks).
const FORMULA = ".doc-math-inline";
const ATOM_SELECTOR = `${FORMULA}, .${MENTION}`;
const ATOM_SOURCE = new Map(); // data-ge-atom value -> its source (a formula's delimiters and escapes included)
const ATOM_PREFIX = Math.random().toString(36).slice(2, 7); // keys of another page never collide with this page's
let atomCount = 0;
const TAGS = { STRONG: "strong", B: "strong", EM: "em", I: "em", U: "u", S: "s", STRIKE: "s", DEL: "s", CODE: "code", A: "a", BR: "br", SUP: "sup", SUB: "sub" };
// (and data-rs-*, their name before 2026-10-28: a file may keep one an older page left in it)
const MARKER = /^(contenteditable|data-ge-|data-rs-)/;
const WRAPPERS = new Set(["UL", "OL", "BLOCKQUOTE"]);

// An inline element of the report's own, as the scanner judges it (source/blocks.mjs): its
// attributes as the file writes them (not the page's data-ge-* markers).
const isOwnAtom =(node) => ownInline(node.localName, [...node.attributes].filter(({ name }) => !MARKER.test(name)), node.textContent.trim() !== "");

// A block's atoms in `root` (its source parsed), in the order of the file, as the scanner lists
// them (source/blocks.mjs inlineMode): the outermost formulas, links shown with their icon and inline
// elements of the report's own; `all`, every element (the text of an inline element of the report's own).
function atomsIn(root, all = false) {
  const atom = (node) => all || node.matches(ATOM_SELECTOR) || isOwnAtom(node);
  const inAtom = (node) => { for (let at = node.parentElement; at; at = at.parentElement) if (atom(at)) return true; return false; };
  return [...root.querySelectorAll("*")].filter((node) => atom(node) && !inAtom(node));
}

/**
 * What prepareBlock makes editable or not of a block, set ahead of it (editor.mjs enter: every block
 * first, then every block rebuilt): the host, the lists and blocks an item holds (not its text), the
 * formulas the kit drew in it. Chrome recalculates the page's style and lays it out at once whenever an
 * element's contenteditable changes; once blocks have been rebuilt (their content put in again, not
 * laid out yet) that is most of the page each time, a report of 800 blocks taking 12s to open. Set
 * while the page is as it was served, each costs nothing, and content put into a host already
 * editable forces nothing.
 */
export function editableAhead(element, { kind = "flow" } = {}) {
  const lists = nestedBlocks(element);
  lists.forEach((list) => list.setAttribute("contenteditable", "false"));
  for (const atom of element.querySelectorAll(ATOM_SELECTOR)) if (!lists.some((list) => list.contains(atom))) atom.setAttribute("contenteditable", "false");
  if (!HOSTS[kind]?.wrapped) element.setAttribute("contenteditable", "true");
}

// contenteditable set only where it changes (setting it again to what it is costs as a change: editableAhead).
const editable = (element, value) => { if (element.getAttribute("contenteditable") !== value) element.setAttribute("contenteditable", value); };

/**
 * What stands for a text block of a kind that is not one until it is opened (HOSTS `closed`: a code block's code, which keeps
 * the lines the kit drew until a press opens it, components/code/page.mjs openAt): the mark on its element, its value the id of
 * the block of the map it is. No text block of the page (nothing in it can be typed in), and none the file has no more.
 */
export const CLOSED = "data-ge-code";

/** A text block the reader may not write in from now on, and why (`reason`, which hints/ says on a hover). */
export function lockHost(host, reason) {
  editable(host, "false");
  host.setAttribute("data-ge-lock", reason);
}

/**
 * Rebuild one [data-ge-block] element for editing from its source. Returns its baseline
 * serialization. A host whose element must keep its own behaviour (`wrapped`: a Sheet tab, a button
 * that must keep switching Sheets) gets its text in a span of its own, which becomes the block;
 * the editor makes that span contenteditable only while the tab is renamed.
 */
/**
 * The spaces prepareBlock put beside inline code and formulas (text nodes of the page's, none of the file's): what the
 * conversion into Markdown takes out again before it writes the page (src/transfer/convert/documents.mjs galleryMarkdown), so
 * that `Error`s is written as the file has it, not as `Error` s.
 */
export const shownSpaces = new WeakSet();

export function prepareBlock(element, { inner, atoms, kind = "flow", caps = [] }) {
  // A text block of plain words where the page's profile has no marks in it (its kind's `plainWithout`: a Markdown page's picture
  // caption, 052-md-image, its figure's <figcaption>; its disclosure's title, 0.5.2's notes 6.5, its <summary>): no format bar, rich
  // paste, link, formula or "/" menu in it (plain), as the page's big title's.
  const plainWithout = HOSTS[kind]?.plainWithout;
  if (plainWithout && !allows(plainWithout)) caps = [...caps.filter((cap) => cap !== "links"), ...(caps.includes("plain") ? [] : ["plain"])];
  element.setAttribute("data-ge-kind", kind);
  element.setAttribute("data-ge-caps", caps.join(" "));
  const template = element.ownerDocument.createElement("template");
  template.innerHTML = inner;
  template.content.querySelectorAll("*").forEach((node) => node.setAttribute("data-ge-src", ""));
  HOSTS[kind]?.pictures?.show(template.content); // a cell's pictures shown where the server serves them
  const sourceAtoms = atomsIn(template.content, kind === "text" && caps.includes("plain"));
  const drawnAtoms = sourceAtoms.filter((atom) => atom.matches(ATOM_SELECTOR)); // a formula as the kit drew it
  // The blocks a list item holds are blocks of their own: only its text before them is rebuilt. What a vault's embed shows in its
  // atom (data-ge-embed: the note's words, its formulas drawn there) is none of the block's (folder-embeds.mjs).
  const lists = nestedBlocks(element);
  const rendered = [...element.querySelectorAll(ATOM_SELECTOR)].filter((atom) => !lists.some((list) => list.contains(atom)) && !atom.closest("[data-ge-embed]"));
  sourceAtoms.forEach((atom, index) => {
    const drawn = drawnAtoms.indexOf(atom);
    const chip = drawn >= 0 && rendered.length === drawnAtoms.length ? rendered[drawn] : atom; // mismatch: show the raw TeX
    if (drawn < 0) chip.setAttribute("data-ge-own", ""); // the report's own: as the file has it
    // The breaks the kit put between the boxes of a formula it held with the marks after it go with
    // the span that held them (runtime/spacing.js: the block's text is rebuilt from the file).
    chip.querySelectorAll(".doc-math-break").forEach((gap) => gap.remove());
    const key = `${ATOM_PREFIX}-${atomCount++}`;
    editable(chip, "false");
    chip.setAttribute("data-ge-atom", key);
    const source = inner.slice(atoms[index][0], atoms[index][1]);
    ATOM_SOURCE.set(key, source);
    // One left empty is its gray chip (as served already, components/placeholder.mjs).
    const empty = emptyKind(source);
    if (empty) markEmpty(chip, empty);
    else if (drawn >= 0 && chip.matches(FORMULA) && unread(chip, formulaParts(chip)?.tex ?? "")) markEmpty(chip, "invalid");
    atom.replaceWith(chip);
  });
  if (lists.length > 0) {
    ownNodes(element).forEach((node) => node.remove());
    lists[0].before(template.content);
    // Nothing after the blocks it holds (the source's line breaks), where a caret could put text that is not the item's.
    while (lists.at(-1).nextSibling) lists.at(-1).nextSibling.remove();
    lists.forEach((list) => editable(list, "false"));
    keepLine(element);
    element.setAttribute("data-ge-nested", ""); // it stays an item (convert.mjs)
  } else element.replaceChildren(template.content);
  // Inline code and formulas stand a space apart from the words beside them, where the report's
  // text has none (the rule the kit shows it by, shared/inline-spacing.mjs); an empty formula and a
  // link shown with its icon do not. What the commits compare with (the baseline returned) has the
  // spaces, and what they send as the block's source does not: the file takes them only with the
  // reader's own edit of the block.
  const wrapped = Boolean(HOSTS[kind]?.wrapped);
  if (!wrapped) {
    editable(element, "true"); // the edge of the line the rule looks along (as shownAs, on a detached element, finds it)
    for (const inline of inlineItems(element)) {
      if (inline === element || lists.some((list) => list.contains(inline))) continue;
      const { before, after } = spaceAround(inline);
      for (const space of [before, after]) if (space) shownSpaces.add(space);
    }
  }
  if (wrapped) {
    const name = element.ownerDocument.createElement("span");
    name.append(...element.childNodes);
    element.append(name);
    for (const marker of ["data-ge-block", "data-ge-kind", "data-ge-caps"]) {
      name.setAttribute(marker, element.getAttribute(marker));
      element.removeAttribute(marker);
    }
    return serializeInner(name);
  }
  return serializeInner(element);
}

/**
 * The html the page compares a block with (its baseline) when the file has `inner` for it (its
 * formulas at `atoms`): what prepareBlock makes of that text as the page opens, worked out on an
 * element of its own, so that `host` is not touched. Null when the formulas are not given.
 */
export function shownAs(host, inner, atoms = []) {
  const template = host.ownerDocument.createElement("template");
  template.innerHTML = inner;
  const kind = host.getAttribute("data-ge-kind") ?? "flow";
  const caps = (host.getAttribute("data-ge-caps") ?? "").split(" ");
  if (atomsIn(template.content, kind === "text" && caps.includes("plain")).length !== atoms.length) return null;
  return prepareBlock(host.ownerDocument.createElement(host.localName), { inner, atoms, kind, caps });
}

/**
 * Whether the text block `host` may be built again where it stands from `inner` (the file's words for it, its atoms at
 * `atoms`), as a load builds it (prepareBlock), with no page served to draw it from: its own chips and the text's atoms all
 * the document's own (no formula or mention: the kit draws those as a page loads), the text's as many as `atoms` names, and
 * no host of a component that keeps it otherwise (a Sheet tab's name, a display formula's TeX). A commit's answer the file read
 * otherwise (commit.mjs apply: a vault's #tag of a letter typed right after one, `#abcx`, or of words the reader typed).
 */
export function rebuildable(host, inner, atoms = []) {
  const kind = host.getAttribute("data-ge-kind") ?? "flow";
  if (HOSTS[kind]?.wrapped || HOSTS[kind]?.tex || HOSTS[kind]?.closed) return false;
  const lists = nestedBlocks(host);
  if ([...host.querySelectorAll("[data-ge-atom]")].some((chip) => !chip.hasAttribute("data-ge-own") && !lists.some((list) => list.contains(chip)))) return false;
  const template = host.ownerDocument.createElement("template");
  template.innerHTML = inner;
  const caps = (host.getAttribute("data-ge-caps") ?? "").split(" ");
  const found = atomsIn(template.content, kind === "text" && caps.includes("plain"));
  return found.length === atoms.length && !found.some((atom) => atom.matches(ATOM_SELECTOR));
}

/**
 * A new inline formula (formula/): a chip showing `rendered` (KaTeX's markup of `tex`), written
 * back as the kit's `<span class="doc-math-inline">\(tex\)</span>`; `parts` (formulaParts of
 * the formula it replaces): its own tags kept, with whatever attributes the file gave them.
 */
export function newFormula(doc, tex, rendered, parts = null) {
  const chip = doc.createElement("span");
  chip.className = "doc-math-inline";
  chip.innerHTML = rendered;
  const key = `${ATOM_PREFIX}-${atomCount++}`;
  chip.setAttribute("contenteditable", "false");
  chip.setAttribute("data-ge-atom", key);
  ATOM_SOURCE.set(key, `${parts?.open ?? '<span class="doc-math-inline">'}\\(${spaced(tex)}\\)${parts?.close ?? "</span>"}`);
  if (!tex.trim()) markEmpty(chip, "formula");
  return chip;
}

/**
 * A link left empty (the "/" menu's 链接 given no address): a gray chip, 链接 (data-ge-empty="link",
 * components/placeholder.mjs), written as an empty <a class="doc-link-mention"></a>, which the kit
 * shows to no reader; a click on it asks for its address (links/). With `page` a page block left
 * empty, 页面, written with data-doc-page. An empty formula is newFormula's of no TeX (\(\)). Each
 * stays as an empty block does, a whole as a character is (its icon and name are in it, so the browser
 * keeps a caret beside it and deletes it as a formula).
 */
export function newEmptyLink(doc, page = false) {
  const chip = doc.createElement("a");
  chip.className = MENTION;
  const key = `${ATOM_PREFIX}-${atomCount++}`;
  chip.setAttribute("contenteditable", "false");
  chip.setAttribute("data-ge-atom", key);
  markEmpty(chip, page ? "page" : "link");
  ATOM_SOURCE.set(key, page ? `<a class="${MENTION}" ${MENTION_PAGE}></a>` : `<a class="${MENTION}"></a>`);
  return chip;
}

const EMPTY_FORMULA = /^<span\b[^>]*>\s*\\\(\s*\\\)\s*<\/span>$/;
const EMPTY_LINK = new RegExp(`^<a class="${MENTION}">\\s*</a>$`);
const EMPTY_PAGE = new RegExp(`^<a\\b[^>]*\\b${MENTION_PAGE}\\b[^>]*>\\s*</a>$`);

/** What an atom's source leaves empty: "formula" (\(\)), "link" (an empty link shown with its icon), "page" (an empty page block), or null. */
export const emptyKind = (source) => (EMPTY_FORMULA.test(source) ? "formula" : EMPTY_LINK.test(source) ? "link" : EMPTY_PAGE.test(source) ? "page" : null);

/**
 * A chip standing for `source` (written back as it is): a display formula's KaTeX in its block
 * (components/math/page.mjs), `nodes` its content. Like an inline formula's, its source lives in
 * the chip's key, so undo, which puts the chip back, puts the source back too.
 */
export function newAtom(doc, source, nodes, tag = "span") {
  const chip = doc.createElement(tag);
  chip.append(...nodes);
  const key = `${ATOM_PREFIX}-${atomCount++}`;
  chip.setAttribute("contenteditable", "false");
  chip.setAttribute("data-ge-atom", key);
  ATOM_SOURCE.set(key, source);
  return chip;
}

/** Whether `html` holds a chip of this page (data-ge-atom: a formula, a link shown with its icon, one left empty). */
export function holdsAtoms(doc, html) {
  const template = doc.createElement("template");
  template.innerHTML = html;
  return [...template.content.querySelectorAll("[data-ge-atom]")].some((node) => ATOM_SOURCE.has(node.getAttribute("data-ge-atom")));
}

/** What a chip is written back as (its source), or null for no chip of this page. */
export const atomSource = (chip) => ATOM_SOURCE.get(chip?.getAttribute?.("data-ge-atom")) ?? null;
/** The sources of the chips in `roots`, by key: what another page needs to write them back (sync-state.mjs pack). */
export function atomSources(roots) {
  const sources = {};
  for (const root of roots) {
    for (const chip of root.querySelectorAll("[data-ge-atom]")) {
      const key = chip.getAttribute("data-ge-atom");
      if (ATOM_SOURCE.has(key)) sources[key] = ATOM_SOURCE.get(key);
    }
  }
  return sources;
}
/** Chips of another page (atomSources) known to this one, so that a text holding them writes them back; its keys never collide with this page's. */
export function knowAtoms(sources) {
  for (const [key, source] of Object.entries(sources ?? {})) {
    if (typeof source === "string" && !ATOM_SOURCE.has(key)) ATOM_SOURCE.set(key, source);
  }
}

/** The words the file gives a chip, which the page may show otherwise (a page block's title now), or null for no chip of this page. */
export function sourceWords(chip) {
  const source = atomSource(chip);
  if (source === null) return null;
  const template = chip.ownerDocument.createElement("template");
  template.innerHTML = source;
  return template.content.textContent;
}

/**
 * A new link shown as its page's icon and title (图标视图, links/views.mjs), or a page block: a chip
 * of the page (`assetUrl(path)`: where the preview serves the icon, a file of the report's folder),
 * written back as shared/components/mention.mjs says, its icon an empty span (the kit's globe or page)
 * when it has none. `drawn`: the image shown for a page block's icon, which no file holds. `target`: a page block's
 * target's Native ID (3e: a Gallery document of a local folder, src/core/documents/references.mjs), written beside its
 * link as data-doc-target.
 */
export function newMention(doc, { href, title, icon = null, drawn = null, target = null }, assetUrl = (path) => path) {
  const chip = doc.createElement("a");
  chip.className = MENTION;
  chip.setAttribute("href", href);
  if (target) chip.setAttribute(TARGET, target);
  if (icon || drawn) {
    const img = doc.createElement("img");
    img.className = MENTION_ICON;
    img.src = drawn ?? assetUrl(icon);
    img.alt = "";
    img.draggable = false;
    if (icon) img.setAttribute("data-ge-src", icon);
    chip.append(img);
  } else {
    const globe = doc.createElement("span");
    globe.className = MENTION_ICON;
    chip.append(globe);
  }
  chip.append(doc.createTextNode(title));
  const key = `${ATOM_PREFIX}-${atomCount++}`;
  chip.setAttribute("contenteditable", "false");
  chip.setAttribute("data-ge-atom", key);
  const picture = icon ? `<img class="${MENTION_ICON}" src="${escapeAttribute(icon)}" alt="">` : `<span class="${MENTION_ICON}"></span>`;
  ATOM_SOURCE.set(key, `<a class="${MENTION}" href="${escapeAttribute(href)}"${target ? ` ${TARGET}="${escapeAttribute(target)}"` : ""}>${picture}${spaced(title)}</a>`);
  return chip;
}

/**
 * What a link shown with its icon is: { href, title, icon } (its icon a file of the report's folder,
 * or null), from the chip on the page, or from one pasted (its icon where the preview served it,
 * when it was: `slug`, the report's folder it was served from; `drawn`: the image a page block shows,
 * by the icon route).
 */
export function mentionOf(chip) {
  const img = chip.querySelector(`img.${MENTION_ICON}`);
  const src = img?.getAttribute("data-ge-src") ?? img?.getAttribute("src") ?? "";
  const served = /^\/__gallery\/edit\/asset\/([^/]+)\/(assets\/[^/?#]+)(?:\?v=[0-9a-f]*)?$/.exec(localPath(src)); // named by its stamp (render/media-ref.mjs servedUrl)
  return {
    href: chip.getAttribute("href") ?? "",
    target: chip.getAttribute(TARGET) || null,
    title: chip.textContent.replace(/\s+/g, " ").trim(),
    icon: served ? served[2] : /^assets\/[^/]+$/.test(src) ? src : null,
    slug: served ? decodeURIComponent(served[1]) : null,
    drawn: localPath(src).startsWith("/__gallery/edit/icon?") ? src : null,
  };
}

/** The words the page shows for a link shown with its icon to `href`, which those of the file may be behind (a page block's title), or null for none on the page. */
export function shownWords(doc, href) {
  return [...doc.querySelectorAll(`main .${MENTION}`)].find((chip) => chip.getAttribute("href") === href)?.textContent ?? null;
}

/** Whether a node is a link shown with its icon (a chip of the page, or one pasted). */
export const isMention = (node) => node?.nodeType === 1 && node.matches(`a.${MENTION}`);

/**
 * An inline formula's source in parts (formula/): the tag that opens it, its TeX and the tag that
 * closes it; null when it is not written as \(…\) in one span (then the page leaves it alone).
 */
export function formulaParts(chip) {
  const source = ATOM_SOURCE.get(chip.getAttribute("data-ge-atom"));
  const match = source?.match(/^(<span\b[^>]*>)\s*\\\(([\s\S]*)\\\)\s*(<\/span>)$/);
  return match ? { open: match[1], tex: unescapeText(match[2]), close: match[3] } : null;
}

/**
 * Whether the page still shows the block's source text. Scripts fill some elements at runtime
 * (status lines, counters); rebuilding those from source would wipe what the script wrote, so the
 * editor leaves them alone. Formulas and decorative (aria-hidden) parts are not compared, nor
 * whitespace (the kit spaces inline code and formulas apart from the words beside them), nor what a
 * vault's embed shows in its atom (data-ge-embed: the note's words, the page's own nodes, folder-embeds.mjs,
 * there before the block is prepared on a long page, or one prepared later).
 */
export function matchesSource(element, inner) {
  // The blocks a list item holds are blocks of their own, not its text (a table cell's lists are its text).
  const text = (root, nested) => {
    const copy = root.cloneNode(true);
    if (nested) nestedBlocks(copy).forEach((node) => node.remove());
    copy.querySelectorAll(`[data-ge-embed], ${ATOM_SELECTOR}, [aria-hidden="true"]`).forEach((node) => node.remove());
    return copy.textContent.replace(/\s+/g, "");
  };
  const template = element.ownerDocument.createElement("template");
  template.innerHTML = inner;
  return text(element, element.tagName === "LI") === text(template.content, false);
}

export function serializeInner(element) {
  const kind = element.getAttribute?.("data-ge-kind");
  const inner = HOSTS[kind]?.inner;
  if (inner) return inner(element);
  // Most paragraphs visited on autosave are a single text node. No markup, nested blocks or
  // trailing <br> to strip here. Keep the usual caret, spacing and escaping rules.
  const first = element.firstChild;
  if (first?.nodeType === 3 && !first.nextSibling) return serializeNode(first);
  // A kind of text block that holds pictures (a cell's: HOSTS `pictures`) writes them; any other none.
  return serializeNodes(ownNodes(element), listsAreText(kind), HOSTS[kind]?.pictures ?? null).replace(/<br>\s*$/, "");
}

// Whether a kind of text block's lists are its text: a table cell's (单元格里的列表: a list straight in
// it and its items, no deeper); any other block's are blocks of their own (serializeInner, strayIn).
const listsAreText = (kind) => kind === "cell";

// A list in a table cell, its items' inline content (a line break holding an empty item's caret left out).
function serializeList(list, pictures = null) {
  const tag = list.tagName.toLowerCase();
  const items = [...list.children].filter((item) => item.tagName === "LI").map((item) => `<li>${serializeNodes([...item.childNodes], false, pictures).replace(/<br>\s*$/, "")}</li>`);
  return items.length > 0 ? `<${tag}>${items.join("")}</${tag}>` : "";
}

// ---------- list items holding blocks ----------
// A list item's text comes first, the blocks it holds after it (its children): its nested lists
// (with items of their own) and any other block, a paragraph, an image, a code block…: <li>text<p>…</p><ul><li>…</li></ul></li> (components/list/ HELD_TAGS). The item's text
// block is only the text; the blocks it holds are never part of its content, its snapshots or its
// caret positions. A flowchart's step is an li too, but no list item: a node holding blocks and no
// text (components/flowchart/), which the lines and the items below never go through (parentItem,
// holderItem, previousLine and nextLine stop at it), as they never go through a highlight block.

const isList = (node) => node?.nodeType === 1 && (node.tagName === "UL" || node.tagName === "OL");
const isHeld = (node) => node?.nodeType === 1 && HELD_TAGS.has(node.localName);

/** The blocks a list item holds after its text, in order ([] for any other element). */
export const nestedBlocks = (element) => element?.tagName === "LI" ? [...element.children].filter(isHeld) : [];

/** The lists nested in a list item, in order ([] for any other element). */
export const nestedLists = (element) => nestedBlocks(element).filter(isList);

/** The list item holding a block (a list nested in it, a paragraph under it), or null; a flowchart's step holds blocks as a container does, no item. */
export const holderItem = (block) => (block?.parentElement?.tagName === "LI" && !isStep(block.parentElement) && isHeld(block) ? block.parentElement : null);

/** The child offset where an element's own content ends: before the first block a list item holds. */
export function textEnd(element) {
  const index = element.tagName === "LI" ? [...element.childNodes].findIndex(isHeld) : -1;
  return index < 0 ? element.childNodes.length : index;
}

const ownNodes = (element) => [...element.childNodes].slice(0, textEnd(element));

// ---------- structure no text block's words hold ----------
// A text block's words are text and inline markup alone (a table cell's lists too). Block structure
// in them (a list, an item, a paragraph, a division…) is none of the page's own steps' making: the
// browser's editing left an Enter or a deletion (a host without its marks), a step gone wrong. Neither
// is it written: serializeInner drops a list there and an item's blocks after its text that are no
// blocks of the page's (no unit, none made on the page), so such a block once wrote its words away,
// emptied in the file while the page still showed them (a paragraph holding an item holding a list:
// two markers on one line, its placeholder over them). So a block holding such structure is never
// split there (typing/ split, splitsAt) and never written (collectEdits: held back as a draft and
// flagged, the file keeping what it had), and the reader is told.
const STRUCTURE = "ul, ol, li, p, div, h1, h2, h3, h4, h5, h6, blockquote, table, pre, figure, details, section, aside, hr, dl, dt, dd, header, footer, article, nav, main";
// What stands in a block's words as a whole of its own (a formula, a link's icon, an element of the
// document's own), the editor's own UI, and the words an Agent took out shown in it: never its structure.
const WHOLE_IN_TEXT = "[data-ge-atom], [data-doc-dev], [data-ge-gone-words]";
const insideOf = (node, host, selector) => {
  for (let at = node; at && at !== host; at = at.parentElement) if (at.matches(selector)) return true;
  return false;
};
// A table cell's own list (单元格里的列表): a list straight in the cell, and its items; nothing deeper.
const cellList = (element, cell) => (isList(element) && element.parentElement === cell)
  || (element.tagName === "LI" && isList(element.parentElement) && element.parentElement.parentElement === cell);

/**
 * The first element of block structure in a text block's own words (its text before the blocks it
 * holds, for an item), or for an item a block after its text that holds words and is no block of the
 * page's: what the block's source cannot hold, or null.
 */
export function strayIn(host) {
  const kind = host.getAttribute("data-ge-kind");
  if (HOSTS[kind]?.inner) return null; // written by a rule of its own (a code block's text)
  for (const node of ownNodes(host)) {
    if (node.nodeType !== 1) continue;
    for (const element of [node, ...node.querySelectorAll(STRUCTURE)]) {
      if (!element.matches(STRUCTURE) || insideOf(element, host, WHOLE_IN_TEXT)) continue;
      if (listsAreText(kind) && cellList(element, host)) continue;
      return element;
    }
  }
  for (const block of nestedBlocks(host)) if (!block.matches(UNIT) && !block.hasAttribute("data-doc-dev") && block.textContent.trim() !== "") return block;
  return null;
}

const EDITABLE = '[contenteditable="true"]';
/**
 * The block elements of `root` (STRUCTURE) that stand in an editable element of it, in document order: those
 * of each editable element that stands in none, whose subtrees are apart and in order. The same as those of
 * root.querySelectorAll(STRUCTURE) with an editable element around them, found without matching all of the
 * page's elements to the list (the thousands of a long table's cells, the drawing of a database: in no text
 * block); all of root's where root itself stands in one.
 */
function structureInHosts(root) {
  if (root.closest?.(EDITABLE)) return root.querySelectorAll(STRUCTURE);
  const found = [];
  for (const host of root.querySelectorAll(EDITABLE)) {
    // Empty and text-only hosts have no element descendants. Check anew on every collection.
    if (host.childElementCount === 0) continue;
    if (!host.parentElement?.closest(EDITABLE)) found.push(...host.querySelectorAll(STRUCTURE));
  }
  return found;
}

/**
 * The text blocks of `root` holding such structure (strayIn), found from the structure itself: the
 * text block an element of it stands in (the nearest editable one around it), asked once a block. One
 * pass over the page's block elements; those standing in no text block (a page's lists, its
 * paragraphs) ask nothing.
 */
export function strayHosts(root) {
  const asked = new Map();
  for (const element of structureInHosts(root)) {
    const host = element.parentElement?.closest('[contenteditable="true"]');
    if (!host || asked.has(host) || !isHost(host)) continue;
    asked.set(host, strayIn(host) !== null);
  }
  return [...asked].filter(([, stray]) => stray).map(([host]) => host);
}

/**
 * Whether `range` stands in `host`'s own words, where Enter may split it: both its ends in the host,
 * before the blocks an item holds, and in no block structure inside it (strayIn's), which a split
 * there would take along into the new block.
 */
export function splitsAt(host, range) {
  const own = (container, offset) => {
    if (!host.contains(container)) return false;
    if (container === host) return offset <= textEnd(host);
    let child = container;
    while (child.parentNode !== host) child = child.parentNode;
    if (nestedBlocks(host).includes(child)) return false;
    const start = container.nodeType === 1 ? container : container.parentElement;
    return !insideOf(start, host, STRUCTURE);
  };
  return own(range.startContainer, range.startOffset) && own(range.endContainer, range.endOffset);
}

/**
 * A block's own content as HTML (innerHTML, without the blocks a list item holds, nor the words an
 * Agent took out that the page shows in it: GONE_WORDS, nor what a vault's embed shows opened in its atom:
 * EMBED_SHOWN, folder-embeds.mjs, its box put in again as the page changes), what undo and redo record of it.
 */
const EMBED_SHOWN = "[data-ge-embed], [data-ge-embed-open]";
export function ownHTML(element) {
  const shown = element.querySelector(`${GONE_WORDS}, ${EMBED_SHOWN}`);
  if (nestedBlocks(element).length === 0 && !shown) return element.innerHTML;
  const copy = element.ownerDocument.createElement("div");
  copy.append(...ownNodes(element).map((node) => node.cloneNode(true)));
  if (shown) {
    copy.querySelectorAll(`${GONE_WORDS}, [data-ge-embed]`).forEach((node) => node.remove());
    copy.querySelectorAll("[data-ge-embed-open]").forEach((node) => node.removeAttribute("data-ge-embed-open"));
  }
  return copy.innerHTML;
}

/** Replace a block's own content (the blocks a list item holds stay as they are). */
export function setOwnHTML(element, html) {
  const lists = nestedBlocks(element);
  if (lists.length === 0) {
    element.innerHTML = html;
    return;
  }
  const template = element.ownerDocument.createElement("template");
  template.innerHTML = html;
  ownNodes(element).forEach((node) => node.remove());
  lists[0].before(template.content);
  keepLine(element);
}

/**
 * An item with no text over the blocks it holds keeps a line of its own, its text line however
 * empty: a line break ahead of them, which Backspace leaves there too and its
 * text leaves out (serializeInner), so that a click on its marker or an arrow key puts the caret in it.
 * Which items, and the line break's class, are the kit's wherever it draws the page (keepsLine of
 * src/shared/components/list.mjs, src/render/kit/runtime/spacing.js): an item of a list whose markers
 * the kit draws in a flow, never one of a widget's list or a list with a class of its own; an export
 * of the view takes the line break off.
 */
export function keepLine(element) {
  giveLine(element, FLOW_BLOCKS); // none but an item of a list keeps one
}

/** The list item a nested item's list hangs from, or null for an item of a top-level list (one of a list in a flowchart's step among them: the step is no item). */
export const parentItem = (item) => item?.tagName === "LI" && item.parentElement?.parentElement?.tagName === "LI" && !isStep(item.parentElement.parentElement) ? item.parentElement.parentElement : null;

// Spaces are written as the page shows them. The non-breaking spaces a browser types to keep a
// space visible while it is edited (at the end of a text, before a mark, next to another space),
// with the spaces beside them, become one ordinary space: left in the file they would glue the
// words around them, and lines would break early. Runs of ordinary spaces (the source's own line
// indentation) stay as they are. Reports write no &nbsp; of their own; one in a text the reader
// edits becomes a space too.
const spaced = (text) => escapeTyped(text).replace(/ *\u00a0[ \u00a0]*/g, " ");

// The editor's own nodes in a text block (data-doc-dev: the words an Agent took out, which the page
// shows where they were, changes/) are no content: left out, the text on either side of one is
// written as one text, as it was before the node split it (a space either side of it the one space
// it was, never two).
function serializeNodes(nodes, lists = false, pictures = null) {
  let html = "";
  let text = null; // a text node's, not written yet: the text after an editor's node joins it
  let across = false; // an editor's node stands between it and what comes next
  for (const node of nodes) {
    if (node.nodeType === 1 && node.hasAttribute("data-doc-dev")) {
      across = text !== null;
      continue;
    }
    if (node.nodeType === 3 && node.data !== ZWSP) {
      if (text !== null && !across) html += spaced(text);
      text = text !== null && across ? text + node.data : node.data;
      across = false;
      continue;
    }
    if (text !== null) html += spaced(text);
    text = null;
    across = false;
    html += serializeNode(node, lists, pictures);
  }
  return text === null ? html : html + spaced(text);
}

// `pictures`: the host's (HOSTS `pictures`: write(element) its markup, "" for one of no file, null for no picture).
function serializeNode(node, lists = false, pictures = null) {
  // A text node holding nothing but a zero-width space keeps the caret after a mark the editor
  // made (markdown/, typing shortcuts); it is never content.
  if (node.nodeType === 3) return node.data === ZWSP ? "" : spaced(node.data);
  if (node.nodeType !== 1) return "";
  if (isList(node)) return lists ? serializeList(node, pictures) : "";
  const picture = pictures?.write(node) ?? null;
  if (picture !== null) return picture;
  const atom = node.getAttribute("data-ge-atom");
  if (atom !== null && ATOM_SOURCE.has(atom)) return ATOM_SOURCE.get(atom);
  // Elements from the source keep the author's tag and attributes; only elements the browser
  // created while editing are normalized (<b> -> <strong>). Text colors and highlights are spans
  // with the kit's classes only. Unknown wrappers such as <span style> or <font> are unwrapped
  // and their text kept.
  const fromSource = node.hasAttribute("data-ge-src") && node.tagName in TAGS;
  const tag = fromSource ? node.tagName.toLowerCase() : TAGS[node.tagName];
  const inner = serializeNodes([...node.childNodes], false, pictures);
  const ink = node.tagName === "SPAN" ? [...node.classList].filter(isInkClass) : [];
  if (ink.length > 0) return inner ? `<span class="${ink.join(" ")}">${inner}</span>` : "";
  // Small text's end part (its Tab: components/paragraph/page.mjs), at the line's right end.
  if (isNoteTab(node)) return inner ? `<span class="doc-tab">${inner}</span>` : "";
  if (!tag) return inner;
  if (tag === "br") return "<br>";
  if (!inner) return "";
  // Made on the page: a link's address (and a detail card's class), an underline's kit color and weight.
  const attributes = [...node.attributes].filter((attribute) =>
    fromSource ? !MARKER.test(attribute.name)
      : tag === "a" ? attribute.name === "href" || (attribute.name === "class" && attribute.value === DIALOG_TRIGGER)
      : tag === "u" && attribute.name === "class" && attribute.value.trim().split(/\s+/).every(isUnderlineClass));
  const attributeText = attributes.map((attribute) => ` ${attribute.name}="${escapeAttribute(attribute.value)}"`).join("");
  return `<${tag}${attributeText}>${inner}</${tag}>`;
}

/** An editable host: an original block or one created while editing. */
export function isHost(node) {
  return node?.nodeType === 1 && node.getAttribute("contenteditable") === "true"
    && (node.hasAttribute("data-ge-block") || node.hasAttribute("data-ge-new") || node.hasAttribute("data-ge-part"));
}

/** Capabilities: split, merge, remove, empty, plain, links (see src/editor/source/). */
export function can(element, cap) {
  return (element.getAttribute("data-ge-caps") ?? "").split(" ").includes(cap);
}

/**
 * Why a text block refuses an action ("split", "remove", "merge", "links", "format", "formula"), in
 * the reader's terms (what each kind of text block is called: HOST_NAMES).
 */
export function limitText(host, action) {
  const kind = host.getAttribute("data-ge-kind");
  if (kind === "flow" && !can(host, "remove")) {
    return t("页面其他地方引用了这一段（链接、无障碍关联或文档的脚本），不能删除，也不能并入上一段。");
  }
  if (kind === "text" && action === "remove") return t("这段文字可以清空，但不能单独删除；要删掉整块，点左侧的手柄后按 Delete。");
  const name = HOST_NAMES[kind] ?? t("这一段");
  if (action === "split") return can(host, "plain") ? t("{0}不能分段或换行。", name) : t("{0}不能分段；需要换行可以用 Shift+Enter。", name);
  if (action === "remove") return can(host, "empty") ? t("{0}不能删除，但可以清空。", name) : t("{0}不能清空或删除，只能改字。", name);
  if (action === "links") return t("{0}里不能加链接。", name);
  if (action === "format") return t("{0}不能设置格式。", name);
  if (action === "formula") return t("{0}不能放公式。", name);
  return t("{0}不能与相邻段落合并。", name);
}

const emptyHTML = (html) => html.replace(/&nbsp;/g, " ").trim() === "";

/** No text and no formula (a trailing <br> or spaces do not count). */
export function isEmpty(element) {
  return emptyHTML(serializeInner(element));
}

const siblingTag = (element) => element.tagName === "LI" ? "li" : "p";

/**
 * A text block made on the page: data-ge-new, with its type and unit kind, a text block of the flow
 * (every type's that is one: a callout's words, its own kind until 2026-11-07, are a paragraph of it
 * now). Inside a component it leaves the frame to the component, as `from` (the block it was split off) does.
 */
export function newHost(doc, type, from = null) {
  const spec = BLOCK_TYPES[type];
  const block = doc.createElement(spec.tag);
  if (spec.className) block.className = spec.className;
  block.setAttribute("contenteditable", "true");
  block.setAttribute("data-ge-new", "");
  block.setAttribute("data-ge-type", type);
  block.setAttribute("data-ge-unit-kind", spec.kind);
  block.setAttribute("data-ge-kind", "flow");
  block.setAttribute("data-ge-caps", capsFor("flow"));
  if (from?.hasAttribute("data-ge-framed")) block.setAttribute("data-ge-framed", "");
  return block;
}

/** A container made on the page (a list, a quote, a section): a box of its own that goes once empty. */
export function newContainer(doc, type) {
  const spec = BLOCK_TYPES[type];
  const box = doc.createElement(spec.tag);
  if (spec.className) box.className = spec.className;
  for (const [name, value] of [["data-ge-new", ""], ["data-ge-type", type], ["data-ge-unit-kind", spec.kind], ["data-ge-box", ""], ["data-ge-box-kind", spec.box], ["data-ge-pure", ""]]) {
    box.setAttribute(name, value);
  }
  if (spec.box === "list") box.setAttribute("contenteditable", "false"); // nested in an item, it is not the item's text
  return box;
}

/**
 * A new container of `type` for the blocks after the place where `container` (a list, a quote, a
 * panel) splits in two, as newContainer makes it, with what its type keeps of the whole (`onSplit`); a
 * numbered list's starts at 1 again.
 */
export function newTail(container, type) {
  const tail = newContainer(container.ownerDocument, type);
  BLOCK_TYPES[type].onSplit?.(container, tail);
  return tail;
}

// New blocks split off `from` are paragraphs, or list items in a list, each taking of `from` what its type says
// (`follows`: an item split off a task a task too, unticked, as an item of a to-do list is a to-do).
// A paragraph split off a paragraph or a heading keeps its alignment and indent (components/align.mjs carry).
const newBlock = (doc, tag, from) => {
  const item = tag === "li";
  const block = newHost(doc, item ? "item" : "paragraph", from);
  BLOCK_TYPES[block.getAttribute("data-ge-type")]?.follows?.(block, from);
  return item ? block : carry(from, block);
};

/** A new, empty paragraph, as a split makes one outside a list (the page's title's Enter: typing/ enterBody). */
export const newParagraphHost = (doc) => newBlock(doc, "p", null);

// The element a text block made on the page is part of when it is not a block of its own: the
// summary of a new disclosure, a new code block (its code's pre, its title's block), the header of a
// new detail card.
const partOf = (host) => host.hasAttribute("data-ge-new") ? host.parentElement?.closest(PART_SELECTOR) ?? null : null;

function extractTail(element, range) {
  const tail = element.ownerDocument.createRange();
  tail.setStart(range.startContainer, range.startOffset);
  tail.setEnd(element, textEnd(element));
  return tail.extractContents();
}

/**
 * Enter: at the block start insert an empty block before it; otherwise move the content after
 * the caret into a new block (after a list item holding lists, the first item of its first list).
 * Returns the block that should receive the caret. The caller skips IME composition and checks
 * that the block may split. A box's first line (a flowchart node's title: firstLineOf) has nothing
 * before it: it always splits, what follows the caret (all of it at its start) a plain paragraph
 * below it, its bold taken off when the line was bold throughout (its title's <strong>: the second
 * half is a plain paragraph), the line left empty at its start (bold armed there again: format-bar/).
 * `carry` (the Enter key's, typing/): a list item holding blocks splits with its children moved:
 * the new item goes right after it in its list, and everything
 * the item held (its lists, the paragraphs and pictures under it) goes under the new item, which an
 * Enter at the end of its text leaves with no text of its own over them (keepLine). Without it (the
 * "/" menu's block below, insertBelow) the new item opens what the item holds, as before.
 */
export function splitBlock(element, range, { carry = false } = {}) {
  if (!range.collapsed) range.deleteContents();
  const first = isFirstLine(element);
  const head = element.ownerDocument.createRange();
  head.setStart(element, 0);
  head.setEnd(range.startContainer, range.startOffset);
  if (!first && head.toString().trim() === "" && !isEmpty(element)) {
    element.before(newBlock(element.ownerDocument, siblingTag(element), element));
    return element;
  }
  const held = carry && !first ? nestedBlocks(element) : []; // a list item's ([] for any other block)
  if (held.length > 0) {
    const next = newBlock(element.ownerDocument, siblingTag(element), element);
    next.append(extractTail(element, range));
    element.after(next);
    next.append(...held);
    keepLine(next);
    return next;
  }
  const bold = first && boldThroughout(element);
  const next = splitBelow(element, extractTail(element, range), bold);
  // An empty mark left at either end of the split (the title's <strong> the caret stood at an end of) holds no caret: gone.
  if (first) for (const node of [element, next]) if (isEmpty(node)) node.replaceChildren();
  return next;
}

/**
 * What stood after a caret (`rest`, taken out of `element`) as a new block on the line below it (after
 * a list item holding lists, the first item of its first list). `plain`: its bold taken off, a
 * title's. Returns the new block.
 */
export function splitBelow(element, rest, plain = false) {
  const next = newBlock(element.ownerDocument, siblingTag(element), element);
  next.append(rest);
  placeAfterText(element, [next]);
  if (plain && !isEmpty(next)) {
    const all = element.ownerDocument.createRange();
    all.selectNodeContents(next);
    formatRange(next, all, "bold", false);
  }
  return next;
}

/** Whether a text block's text is bold throughout (some text, all of it in <strong> or <b>): a node's title as written. */
export function boldThroughout(element) {
  if (isEmpty(element)) return false;
  const all = element.ownerDocument.createRange();
  all.selectNodeContents(element);
  return markValue(element, all, "bold") === true;
}

/**
 * The first line of a box whose first block is always of one type (`firstBlock`: a flowchart node's
 * title, its first paragraph after its icon), when it is one, or null.
 */
export function firstLineOf(box) {
  const type = box ? firstBlockOf(boxKind(box)) : null;
  const first = type ? heldIn(box)[0] : null;
  return first && textTypeOf(first) === type ? first : null;
}

/** Whether a text block is the first line of its box (firstLineOf): turned into nothing, nothing goes before it. */
export const isFirstLine = (host) => Boolean(host?.parentElement) && firstLineOf(host.parentElement) === host;

// New blocks split off a block go right after it; after a list item holding blocks, they open them
// (the line right below the item's text): its first list's first items, or, when another block comes
// first, a new list of the item's own kind put before it (a numbered one in a 流程图's step: heldListType).
function placeAfterText(element, blocks) {
  const first = nestedBlocks(element)[0];
  if (!first) element.after(...blocks);
  else if (isList(first)) first.prepend(...blocks);
  else {
    const list = newContainer(element.ownerDocument, heldListType(listType(element.parentElement)));
    list.append(...blocks);
    first.before(list);
  }
}

// ---------- pasting formatted text ----------

const PASTE_BLOCKS = new Set([
  "P", "DIV", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "TR", "TABLE", "TBODY", "THEAD", "UL", "OL", "DL", "DT", "DD",
  "SECTION", "ARTICLE", "ASIDE", "HEADER", "FOOTER", "MAIN", "NAV", "FIGURE", "FIGCAPTION", "DETAILS", "SUMMARY",
]);

// The mark of the format bar a pasted element stands for (bold, italic, inline code, a link, the
// kit's text color or highlight, super- and subscript), as a new element; null for any other.
// A pasted u keeps the kit's underline color and weight; on a page of no underline looks (a Markdown page's: 052-md-marks) it is
// the page's own, FILE_UNDERLINE (the text's color, thin), as its view draws a file's <u>.
function underlineOf(doc, from) {
  const mark = doc.createElement("u");
  const kept = !allows("underlineLooks") ? FILE_UNDERLINE.split(" ") : from ? [...from.classList].filter(isUnderlineClass) : [];
  if (kept.length > 0) mark.className = kept.join(" ");
  return mark;
}

const VAULT_HIGHLIGHT = /^doc-highlight-(red|orange|yellow|green|blue|purple)$/;
// A mark the page's profile has not (profile.mjs: a Markdown document's underline, colors, superscript and subscript)
// is none: its words stay, as src/shared/degrade.mjs degradeInline leaves them.
function markOf(doc, node, links) {
  const tag = node.tagName;
  const style = node.getAttribute("style") ?? "";
  if (tag === "STRONG" || (tag === "B" && !/font-weight:\s*(normal|[1-5]00)\b/i.test(style))) return doc.createElement("strong");
  if (tag === "EM" || tag === "I") return doc.createElement("em");
  if (tag === "U" || tag === "INS") return allows("underline") ? underlineOf(doc, node) : null;
  if (tag === "S" || tag === "STRIKE" || tag === "DEL") return doc.createElement("s");
  if (tag === "CODE" || tag === "KBD" || tag === "SAMP") return doc.createElement("code");
  if (tag === "SUP" || tag === "SUB") return allows("script") ? doc.createElement(tag.toLowerCase()) : null;
  if (tag === "A") {
    const href = node.getAttribute("href") ?? "";
    if (!links || !href || /^(javascript|vbscript|data):/i.test(href.replace(/[\u0000- ]/g, ""))) return null;
    const link = doc.createElement("a");
    // A detail card's entry pasted in the page of its card stays its entry (its look, its card).
    if (node.classList.contains(DIALOG_TRIGGER) && cardNamed(doc, href)) link.className = DIALOG_TRIGGER;
    link.setAttribute("href", href);
    return link;
  }
  if (tag !== "SPAN") return null;
  // (A page of highlights and no colors: a highlight of Obsidian's colours alone, profile.mjs; no page so since 052-md-marks.)
  const ink = allows("color") ? [...node.classList].filter(isInkClass) : allows("highlight") ? [...node.classList].filter((name) => VAULT_HIGHLIGHT.test(name)).slice(0, 1) : [];
  if (ink.length > 0) {
    const span = doc.createElement("span");
    span.className = ink.join(" ");
    return span;
  }
  if (/font-weight:\s*(bold|[6-9]00)\b/i.test(style)) return doc.createElement("strong");
  if (/font-style:\s*italic/i.test(style)) return doc.createElement("em");
  if (/text-decoration[^;]*line-through/i.test(style)) return doc.createElement("s");
  if (/text-decoration[^;]*underline/i.test(style) && allows("underline")) return underlineOf(doc, null);
  return null;
}

const isFormula = (node) => node.matches(".doc-math-inline");

/**
 * The lines of pasted HTML (the clipboard's text/html), each an array of nodes for a text block:
 * text with the format bar's marks (marks: false drops them, links: false drops links), a formula
 * of this page as its chip (another one, KaTeX's or the kit's \(…\), as the chip formula(tex) makes,
 * or else as its TeX source; `formulas` false, each as its source), a link shown with its icon as the
 * chip mention(mentionOf(it)) makes (else a link of its title), a footnote's reference (FOOTNOTE_REFERENCE, of any page:
 * the clipboard's own words hold its markup) as the reference reference(label) makes of its label (components/footnote/
 * page.mjs pasteNotes; none, or null of it: its words, its label), an element what picture(element)
 * makes of it (a cell's picture: page/table/pictures.mjs; null nothing, undefined no picture: none
 * given, no picture is one); blocks and line breaks start new lines, and everything else gives only
 * its text. Each line goes without the white space at its ends but where `edges` keeps it: `start`
 * the space the first line begins with, `end` the one the last ends with (words copied with a space
 * beside them: text pasted keeps every character of it), each run of it one space.
 * `lineBreaks`: every line break is one, as the text showed it: one inside a mark ends the line there,
 * the mark going on in the next (else it is a space), and a line break with no words before it on its
 * line is an empty line, an empty array among the lines, at their ends too (else none is).
 */
export function pastedLines(doc, html, { marks = true, links = true, formula = null, formulas = true, mention = null, reference = null, picture = null, edges = null, lineBreaks = false } = {}) {
  const template = doc.createElement("template");
  template.innerHTML = html;
  if (lineBreaks) breaksOutOfMarks(template.content);
  const lines = [[]];
  const empty = new Set(); // the empty lines a line break made (lineBreaks)
  const holds = (line) => line.some((node) => node.nodeType !== 3 || node.data.trim());
  const newLine = () => {
    if (lines.at(-1).length > 0) lines.push([]);
  };
  const push = (target, node) => (target ? target.append(node) : lines.at(-1).push(node));
  const walk = (node, target) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = child.data.replace(/[\t\n\r ]+/g, " ");
        if (text) push(target, doc.createTextNode(text));
        continue;
      }
      if (child.nodeType !== 1) continue;
      const atom = child.getAttribute("data-ge-atom");
      if (atom !== null && ATOM_SOURCE.has(atom) && (formulas || !isFormula(child))) {
        // A chip of this page: a copy of it as the page shows it (the browser's copy of a selection
        // writes its look into inline styles), else as it came.
        const shown = [...doc.querySelectorAll("[data-ge-atom]")].find((node) => node.getAttribute("data-ge-atom") === atom);
        const chip = shown ? shown.cloneNode(true) : doc.importNode(child, true);
        chip.removeAttribute("data-ge-formula-edit");
        chip.removeAttribute("data-ge-link-edit");
        chip.setAttribute("contenteditable", "false");
        push(target, chip);
        continue;
      }
      // A footnote's reference, made anew where the paste takes it (a reference of this page's own, its footnote carried
      // with it or this page's: components/footnote/page.mjs pasteNotes); else its label's words, as any element's.
      if (marks && links && reference && child.matches(FOOTNOTE_REFERENCE)) {
        const made = reference(child.getAttribute("data-md-fn"));
        if (made) {
          push(target, made);
          continue;
        }
      }
      // A formula of another page (KaTeX's, or the kit's \(…\) not drawn yet): a formula of this page
      // where `formula` makes one, else its TeX between \( \).
      const foreign = child.matches(".katex") ? child.querySelector('annotation[encoding="application/x-tex"]')?.textContent
        : isFormula(child) ? /^\s*\\\(([\s\S]*)\\\)\s*$/.exec(child.textContent)?.[1] : undefined;
      if (foreign !== undefined) {
        const made = foreign.trim() && formula ? formula(foreign.trim()) : null;
        if (made) push(target, made);
        else if (foreign.trim()) push(target, doc.createTextNode(`\\(${foreign}\\)`));
        else if (formula) push(target, newFormula(doc, "", "")); // one left empty stays so
        continue;
      }
      // A link left empty, and a link shown with its icon (of another page, or its source from the
      // clipboard's own blocks).
      if (marks && links && mention && isMention(child) && !child.hasAttribute("href")) {
        push(target, newEmptyLink(doc, child.hasAttribute(MENTION_PAGE)));
        continue;
      }
      if (marks && links && mention && isMention(child)) {
        const parts = mentionOf(child);
        // A local folder's document takes the page blocks its rule takes (a path to a document, its target beside it: 3e,
        // shared/resource-rules.mjs mentionTakes); the old layout's as before, no target carried.
        const folder = refs().name === "relative";
        const web = /^https?:\/\//i.test(parts.href);
        const fits = folder ? refs().mention(parts.href, web ? null : parts.target) : web || isFileLink(parts.href);
        const made = fits && parts.title ? mention(folder && !web ? parts : { ...parts, target: null }) : null;
        if (made) {
          push(target, made);
          continue;
        }
      }
      if (/^(STYLE|SCRIPT|TEMPLATE|META|TITLE|LINK|NOSCRIPT|BUTTON|SVG)$/i.test(child.tagName) || child.matches('[aria-hidden="true"], .ge-code-gutter, [data-doc-dev]')) continue;
      // A picture, where `picture` takes it (undefined: no picture): what it makes of it, else nothing.
      const made = picture?.(child);
      if (made !== undefined) {
        if (made) push(target, made);
        continue;
      }
      if (child.tagName === "BR") {
        if (target) push(target, doc.createTextNode(" "));
        else if (lineBreaks && !holds(lines.at(-1))) {
          lines[lines.length - 1] = [];
          empty.add(lines.at(-1));
          lines.push([]);
        } else newLine();
        continue;
      }
      if (!target && PASTE_BLOCKS.has(child.tagName)) {
        newLine();
        walk(child, null);
        newLine();
        continue;
      }
      const mark = marks ? markOf(doc, child, links) : null;
      if (!mark) {
        walk(child, target);
        continue;
      }
      walk(child, mark);
      if (mark.textContent.trim() || mark.querySelector("[data-ge-atom]") || (picture && mark.firstElementChild)) push(target, mark);
      else if (mark.textContent) push(target, doc.createTextNode(mark.textContent));
    }
  };
  walk(template.content, null);
  // Each line without the spaces at its ends, but those `edges` keeps (one space each).
  const last = lines.findLastIndex((line) => line.length > 0);
  const trim = (line, index) => {
    const edge = (node, end) => {
      if (node?.nodeType !== 3) return;
      const kept = end ? index === last && edges?.end : index === 0 && edges?.start;
      node.data = end ? node.data.replace(/\s+$/, kept ? " " : "") : node.data.replace(/^\s+/, kept ? " " : "");
    };
    edge(line[0], false);
    edge(line.at(-1), true);
    return line.filter((node) => node.nodeType !== 3 || node.data !== "");
  };
  // Inline code and formulas stand a space apart from the words beside them in the line, as everywhere
  // (shared/inline-spacing.mjs); the ones at its ends are spaced from the text they join (the paste).
  const spaced = (line) => {
    const holder = doc.createElement("div");
    holder.append(...line);
    inlineItems(holder).forEach((item) => spaceAround(item));
    return [...holder.childNodes];
  };
  return lines.filter((line) => empty.has(line) || holds(line)).map((line) => (empty.has(line) ? [] : spaced(trim(line, lines.indexOf(line)))));
}

// Each line break in pasted HTML out of the inline elements around it (a mark, a link, a span), each
// split there into one before it and one after it, up to a block or the top: `<strong>a<br>b</strong>`
// as `<strong>a</strong><br><strong>b</strong>`, two lines of bold (pastedLines `lineBreaks`).
function breaksOutOfMarks(root) {
  for (const br of [...root.querySelectorAll("br")]) {
    for (let parent = br.parentNode; parent !== root && parent.nodeType === 1 && !PASTE_BLOCKS.has(parent.tagName) && !parent.hasAttribute("data-ge-atom"); parent = br.parentNode) {
      const after = parent.cloneNode(false);
      while (br.nextSibling) after.append(br.nextSibling);
      parent.after(br, after);
    }
  }
}

// An item holding blocks merges into an item that may hold them too (they go under it: Delete at the end
// of the line above).
const holdsLists = (item) => item.getAttribute("data-ge-box-kind") === "nest" || (item.hasAttribute("data-ge-new") && !item.hasAttribute("data-ge-unit"));
// `sameKind`: an item joins only an item and a paragraph only a paragraph (Backspace, Delete); else
// any text joins any (a selection across blocks deleted: the last block's rest joins the first).
const joinable = (into, from, sameKind) => isHost(into) && can(into, "merge") && can(from, "merge") && can(from, "remove")
  && !from.hasAttribute("data-ge-keep") && (!sameKind || (into.tagName === "LI") === (from.tagName === "LI"))
  && (nestedBlocks(from).length === 0 || (into.tagName === "LI" && holdsLists(into) && nestedBlocks(from).every((block) => block.matches(UNIT))));

/**
 * The block on the line right above a block: its previous sibling, or for a list item, the last
 * block held by the one before it (at any depth: an item, a paragraph…), or the item its list (or
 * the block) hangs from. A flowchart is a container (its steps are nodes): the line above the block
 * after one is the flowchart itself, as a highlight block is the line above the block after it; and
 * nothing in a node has a line above it outside the node.
 */
export function previousLine(element) {
  let previous = element.previousElementSibling;
  if (!previous) return parentItem(element) ?? holderItem(element);
  // A block right after a list: the list's last item (the line above it).
  if (isList(previous) && !isFlowchart(previous) && previous.lastElementChild?.tagName === "LI") previous = previous.lastElementChild;
  if (isStep(previous)) return previous;
  for (let held = nestedBlocks(previous).at(-1); held; held = nestedBlocks(previous).at(-1)) {
    if (!isList(held)) return held; // the last block it holds: a paragraph, an image…
    if (held.lastElementChild?.tagName !== "LI") break;
    previous = held.lastElementChild;
  }
  return previous;
}

/**
 * The block on the line right below a text block: the first item it holds, its next sibling, or
 * for the last item of a list, the item after the one its list hangs from, or the block after the
 * outermost list (previousLine's counterpart).
 */
export function nextLine(element) {
  const held = nestedBlocks(element)[0];
  const first = isList(held) ? held.firstElementChild : held;
  if (first) return first;
  let at = element;
  // The last block an item holds: the line after the item.
  if (!at.nextElementSibling && holderItem(at)) at = holderItem(at);
  while (!at.nextElementSibling && at.tagName === "LI" && !isStep(at)) {
    const list = at.parentElement;
    // Out of a list a node holds, its line below is the next block in the node, or none: the line
    // after a node's last block is not the next node's, nor the block after the flowchart.
    if (list?.parentElement?.tagName === "LI" && !isStep(list.parentElement)) at = list.parentElement;
    else return list?.nextElementSibling ?? null;
  }
  return at.nextElementSibling;
}

/**
 * Backspace at a block start: append it to the block on the line above (a block right after a list
 * to the list's last item, whatever its kind). Returns that block, or null.
 */
export const mergeWithPrevious = (element) => mergeInto(previousLine(element), element, { anyKind: isList(element.previousElementSibling) || (!element.previousElementSibling && Boolean(holderItem(element))) });

/**
 * A text block appended to another's text (the lists it holds going under that one); it goes.
 * `anyKind`: whatever their kinds (see joinable). Returns `into`, or null when they do not join.
 */
export function mergeInto(into, from, { anyKind = false } = {}) {
  if (!into || into === from || !joinable(into, from, !anyKind)) return null;
  const end = into.childNodes[textEnd(into)] ?? null;
  const lists = nestedBlocks(from);
  for (const node of [...from.childNodes].filter((node) => !lists.includes(node))) into.insertBefore(node, end);
  into.append(...lists); // the blocks it held, under the line it joined
  const list = from.parentElement;
  from.remove();
  if (isList(list) && list.children.length === 0 && list.parentElement?.tagName === "LI") list.remove(); // a nested list left empty goes
  return into;
}

// ---------- identity ----------
// Every element the commits know (a unit, a text block, a box, a block made on the page) carries
// an identity of its own, data-ge-id, given once and never changed (docs/editor.md, "Sync state"):
// what of the file it is lives in the commits' table under that identity, and the marks below
// (data-ge-unit, data-ge-block, data-ge-box, data-ge-new…) are written from that table. A block
// turned into another type keeps it (convert.mjs), as does a list turned into the other kind; a
// copy never has one (it is taken off with every other mark), and undo brings an element back
// with its own.

export const ELEMENT_ID = "data-ge-id";

/** The words an Agent took out of a text block, shown where they were (changes/): never its content. */
export const GONE_WORDS = "[data-ge-gone-words]";
const ELEMENT_ID_PREFIX = Math.random().toString(36).slice(2, 6); // a page's own, as formulas' keys
let elementIds = 0;

/** The identity of an element, given now when it has none. */
export function identityOf(element) {
  let id = element.getAttribute(ELEMENT_ID);
  if (!id) {
    id = `${ELEMENT_ID_PREFIX}${(elementIds++).toString(36)}`;
    element.setAttribute(ELEMENT_ID, id);
  }
  return id;
}

// The marks of the elements the commits know, besides an identity of theirs.
const KNOWN_MARKS = ["data-ge-unit", "data-ge-block", "data-ge-box", "data-ge-new"];
const KNOWN = [...KNOWN_MARKS, ELEMENT_ID].map((name) => `[${name}]`).join(", ");
/**
 * The elements of `root` the commits know (what carries one of their marks or an identity), in document
 * order. Once every marked element has its identity (every look at the page but the first after a block is
 * made or the page served), they are those of an identity: one attribute a browser finds an element of at
 * once, where a list of five has it match each of the page's elements five ways (a long table's thousands
 * of cells, several times at each commit).
 */
export const knownElements = (root) => (KNOWN_MARKS.some((name) => root.querySelector(`[${name}]:not([${ELEMENT_ID}])`)) ? root.querySelectorAll(KNOWN) : root.querySelectorAll(`[${ELEMENT_ID}]`));

// ---------- units: the blocks the reader can select and delete ----------
// The preview server marks them (see findUnits in src/editor/source/): data-ge-unit on each,
// data-ge-lead on a table's scope line that goes with it, data-ge-keep on those the report's
// script or other elements refer to, data-ge-box (and data-ge-pure) on the containers.

/** What marks a block: a unit the file has (data-ge-unit) or one made on the page (data-ge-new). */
export const UNIT = "[data-ge-unit], [data-ge-new]";
/** The units of `root` in document order (root.querySelectorAll(UNIT)): those the file has alone, by the one attribute, where no block made on the page is there. */
export const unitElementsIn = (root) => (root.querySelector("[data-ge-new]") ? root.querySelectorAll(UNIT) : root.querySelectorAll("[data-ge-unit]"));

// The containers Backspace deletes once nothing is written in them (each goes with its only empty
// line), the kinds of block whose component says so (`removedEmpty`):
// text blocks may stand in them, empty, and their own parts (a highlight block's icon, a code block's
// language); nothing else.
const EMPTIED = REMOVED_EMPTY.map((kind) => `[data-ge-unit-kind="${kind}"]`).join(", ");

/** The container `host` stands first in (or anywhere in, where it says so: `removedEmpty`) when nothing is written in it, or null. */
export function emptyContainer(host) {
  const container = host.parentElement?.closest(EMPTIED);
  if (!container || !container.matches(UNIT)) return null;
  const own = [...container.querySelectorAll('[contenteditable="true"]')].filter(isHost);
  if (own.length === 0 || !own.every(isEmpty) || (own[0] !== host && !removedFromAnywhere(container.getAttribute("data-ge-unit-kind")))) return null;
  const units = [...container.querySelectorAll(UNIT)];
  const lead = leadOf(boxKind(container));
  return units.every((unit) => isHost(unit) || unit.matches(TEXT_BLOCKS) || (lead !== null && unit.getAttribute("data-ge-unit-kind") === lead)) ? container : null;
}
// ...and a table's scope line, which goes with its table.
const UNIT_OR_LEAD = "[data-ge-unit], [data-ge-lead], [data-ge-new]";
// The block around a node (outerOf): a text host made on the page (contenteditable) is no block around anything.
export const OUTER = "[data-ge-unit], [data-ge-new]:not([contenteditable])";

/** The blocks directly in a container: the file's and those made on the page (not a section's title row). */
/**
 * The elements `node` holds, in order: what [...node.children] is, by its siblings (a page read outside the browser, in jsdom,
 * spread a collection of 8,000 blocks in about 4.6 s, its length counted again at each step).
 */
export const childElements = (node) => {
  const out = [];
  for (let child = node.firstElementChild; child; child = child.nextElementSibling) out.push(child);
  return out;
};
export const unitsOf = (container) => [...container.children].filter((child) => child.matches(UNIT));

// A row or cell made on the page (components/table/page.mjs): part of its table, written by its operation.
export const inTable = (node) => /^(TR|TD|TH)$/.test(node?.tagName ?? "") && node.hasAttribute("data-ge-new");

/** The unit an element belongs to (a new, unsaved block counts as one), or null. */
export function unitElement(node) {
  let found = node?.closest?.(UNIT_OR_LEAD) ?? null;
  while (inTable(found)) found = found.parentElement?.closest(UNIT_OR_LEAD) ?? null;
  // Text made on the page that is part of a block (a new code block's code, a media block's new
  // caption) stands for that block: the part's own block, not the one around it.
  const part = found && !found.hasAttribute("data-ge-unit") ? partOf(found) : null;
  if (part) found = part.closest(UNIT);
  if (!found?.hasAttribute("data-ge-lead")) return found;
  const id = found.getAttribute("data-ge-lead");
  let next = found.nextElementSibling;
  while (next && next.getAttribute("data-ge-unit") !== id) next = next.nextElementSibling;
  return next;
}

/** A unit and the elements right before it that go with it (a table's scope line), in document order. */
export function withLeads(node) {
  const id = node.getAttribute("data-ge-unit");
  const nodes = [node];
  for (let previous = node.previousElementSibling; id !== null && previous?.getAttribute("data-ge-lead") === id; previous = previous.previousElementSibling) {
    nodes.unshift(previous);
  }
  return nodes;
}

/** Everything that goes away with a unit: its leads, itself and, for a Sheet tab, its panel. */
export function partsOf(node) {
  const panel = panelOf(node);
  return [...withLeads(node), ...(panel ? [panel] : [])];
}

/** A unit taken out of the page with what goes with it (partsOf): the one step of every deletion. */
export function takeOut(node) {
  partsOf(node).forEach((part) => part.remove());
  return node;
}

const sizesOf = (node, kind) => Object.fromEntries(Object.keys(SIZES[kind] ?? {}).map((name) => [name, node.style.getPropertyValue(name).trim()]));
const attributesOf = (node, kind) => Object.fromEntries(Object.keys(ATTRIBUTES[kind] ?? {}).map((name) => [name, node.getAttribute(name)]));

/**
 * Where the dashed frame of what is being edited goes (editor.mjs shows it only then): text that
 * is a block of its own has its own outline; any other block (a card, a table and its scope line,
 * a disclosure, code, a formula, a Sheet tab, a report widget...) a frame around the whole
 * (data-ge-frame, shown while text inside it is edited), and the text inside it (`hosts` among
 * them) none (data-ge-framed). Chapters (sections, Sheet areas) and the groups in them (rows of
 * columns and their columns, lists, plain divs) have none of their own.
 */
/**
 * The formulas in `element` drawn as the kit draws a page's as it loads (DocMath.render, which draws none put in
 * later: what the page's pull puts in, or shows the words of anew, page/pull/), and nowhere else: the element alone
 * marked for the moment as a place formulas render in (single-dollar ones too where a container around it opts into
 * them), so that no text of the page's around it (\( typed by the reader) is drawn. Nothing where the page has no
 * formulas of the kit's (no math on it as it loaded).
 */
export function drawFormulas(element) {
  const render = globalThis.DocMath?.render;
  if (!render) return;
  let dollar = false;
  for (let at = element.parentElement; at && !dollar; at = at.parentElement) dollar = at.hasAttribute("data-doc-math-dollar");
  const marks = ["data-doc-math", ...(dollar ? ["data-doc-math-dollar"] : [])].filter((name) => !element.hasAttribute(name));
  for (const name of marks) element.setAttribute(name, "");
  try {
    render(element);
  } finally {
    for (const name of marks) element.removeAttribute(name);
  }
}

export function markFrames(root, layout, hosts, corners = null, waiting = null) {
  const frames = [];
  for (const [id, node] of layout.elements) {
    // (A text block enter() prepares later, `waiting`, is framed then if it is none: framedLater.)
    if (!isHost(node) && !waiting?.has(node) && !node.hasAttribute("data-ge-box") && layout.kinds.get(id) !== "sheets") frames.push(node);
  }
  frames.push(...root.querySelectorAll("[data-ge-lead]"));
  // Every frame's corners read, then every mark written: a mark written between two reads (data-ge-round, a rule's
  // while the page is edited) has the next read wait for the page's styles again. Those read before the page
  // changed (`corners`, readCorners) are taken as read.
  const rounds = frames.map((node) => (corners?.has(node) ? corners.get(node) : cornersOf(node)));
  frames.forEach((node, at) => {
    node.setAttribute("data-ge-frame", "");
    if (rounds[at]) node.setAttribute("data-ge-round", rounds[at]);
  });
  for (const host of hosts) if (frameOf(host)) host.setAttribute("data-ge-framed", "");
}

/**
 * What markFrames would have done for text blocks it was told wait (enter() prepares them later: editor.mjs prepareLater),
 * once they are prepared: `hosts`, those made editable, framed by the frame around them; `locked`, those that ended up
 * none (their words changed by a script), each a frame of its own where it is a unit of the page (`units`: the layout's
 * elements), with the hosts in it framed by it.
 */
export function framedLater(hosts, locked = [], units = null) {
  for (const node of locked) {
    if (!units?.has(node) || isHost(node) || node.hasAttribute("data-ge-box")) continue;
    const round = cornersOf(node);
    node.setAttribute("data-ge-frame", "");
    if (round) node.setAttribute("data-ge-round", round);
    for (const host of node.querySelectorAll('[contenteditable="true"]')) if (isHost(host) && frameOf(host)) host.setAttribute("data-ge-framed", "");
  }
  for (const host of hosts) if (frameOf(host)) host.setAttribute("data-ge-framed", "");
}

/**
 * The corners (cornersOf) of every element of the page that may be framed and is no text block yet: a unit
 * that is neither a box nor a text block of the file's, a table's scope line; read by enter() before it rebuilds
 * the blocks, for markFrames. Read after, each would wait for the whole page to be laid out again (it is a size
 * container, styles/page.css: a computed style in one waits for its layout; 1.2 s on a 1 MB Markdown), which the
 * frame editing starts in lays out anyway. What enter() changes in between (the text blocks' words, their marks
 * and contenteditable, a code block's pre, a formula's chip) is in text blocks, and no rule of the kit's or the
 * editor's draws a block that is none (its corners, fill, border or overflow) by it unless the page is edited
 * (data-ge-editing, set after markFrames). A text block of the file's that ends up none (one whose words a script
 * changed: locked) is read when it is framed, as any element not read here.
 */
export function readCorners(root) {
  const corners = new Map();
  for (const node of root.querySelectorAll("[data-ge-unit]:not([data-ge-block], [data-ge-box]), [data-ge-lead]")) corners.set(node, cornersOf(node));
  return corners;
}

// A frame follows its element's corners. One with square corners gets rounded ones while the page
// is edited: a block that draws a box (a fill or a border: a report widget, say) the kit's, as
// every component has them ("box"); one that draws none (a formula) or only a line (a divider)
// the corners of a text block's outline ("text"), its frame being all there is to round. Not
// media, nor a box that clips its content, whose look that would change.
const MEDIA_TAGS = new Set(["img", "picture", "video", "audio", "canvas", "iframe", "object", "svg"]);
function cornersOf(node) {
  if (MEDIA_TAGS.has(node.localName)) return null;
  if (node.localName === "hr") return "text";
  const style = node.ownerDocument.defaultView.getComputedStyle(node);
  const corners = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
  if (corners.some((corner) => parseFloat(corner) > 0)) return null;
  const clips = [style.overflowX, style.overflowY].some((value) => value && value !== "visible");
  const boxed = style.backgroundImage !== "none" || !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(style.backgroundColor)
    || [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].some((width) => parseFloat(width) > 0);
  if (clips && boxed) return null;
  return boxed ? "box" : "text";
}

/** The frame that carries the outline of text inside a component: the nearest around it, unless a container comes first. */
export function frameOf(host) {
  for (let node = host?.parentElement; node && node.tagName !== "MAIN"; node = node.parentElement) {
    if (node.hasAttribute("data-ge-frame")) return node;
    if (node.hasAttribute("data-ge-box")) return null;
  }
  return null;
}

/** Whether a child of a box is a block (a unit, a table's scope line, a block made on the page). */
export const holdsBlocks = (node) => node.matches(UNIT_OR_LEAD);

/** The blocks of a box, in order. */
export const blocksIn = (box) => [...box.children].filter(holdsBlocks);

/** The kind of box an element is (data-ge-box-kind), or null. */
export const boxKind = (node) => node?.getAttribute?.("data-ge-box-kind") ?? null;

/** The blocks a box holds as its own: its blocks without its lead (a highlight block's icon, `lead`). */
export function heldIn(box) {
  const lead = leadOf(boxKind(box));
  return lead === null ? blocksIn(box) : blocksIn(box).filter((child) => child.getAttribute("data-ge-unit-kind") !== lead);
}

/**
 * What a structural step (history.mjs) does to the boxes that always hold a block (`holdsOne`: a
 * disclosure's content, a highlight block, a flowchart's node), as a tidier: one of the containers
 * it changes that it leaves empty (its blocks deleted, cut, dragged or turned out of it) gets an
 * empty paragraph, in the same step (undo takes it out with the rest), the step's `caret`: what is
 * deleted leaves it there to write in; and one whose first block is always of one type
 * (`firstBlock`: a node's title) that it leaves with another first gets an empty one of that type
 * before it (a node's title deleted or dragged away: an empty title, bold armed there, format-bar/).
 * A box the step takes off the page is left alone.
 */
export function tidyEmptied(parents) {
  const boxes = parents.filter((node) => HOLDS_ONE.has(boxKind(node)) || firstBlockOf(boxKind(node)));
  return {
    parents: [],
    settle: (result) => boxes.filter((box) => box.isConnected).forEach((box) => {
      const held = heldIn(box);
      const type = firstBlockOf(boxKind(box));
      if (held.length === 0 && HOLDS_ONE.has(boxKind(box))) box.append(result.caret = newHost(box.ownerDocument, type ?? "paragraph"));
      else if (type && held.length > 0 && textTypeOf(held[0]) !== type) withLeads(held[0])[0].before(newHost(box.ownerDocument, type));
    }),
  };
}

/**
 * Whether deleting `node` would change nothing: it is what tidyEmptied puts back, the one block of a
 * box that always holds one, an empty paragraph with no look of its own (no color, not small text).
 */
export const keptAnyway = (node) => node?.localName === "p" && node.classList.length === 0 && isHost(node) && isEmpty(node)
  && HOLDS_ONE.has(boxKind(node.parentElement)) && heldIn(node.parentElement).length === 1;

/** An emptied container goes when it may: made on the page, or a pure unit nothing refers to. */
export function dropIfEmpty(node) {
  if (!node?.isConnected || blocksIn(node).length > 0) return;
  if (node.hasAttribute("data-ge-pure") && node.matches(UNIT) && !node.hasAttribute("data-ge-keep")) node.remove();
}

/** The first text block of a container that shows (Enter in a title, Enter on a selected block). */
export const firstHost = (container) => [...container.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => isHost(node) && node.getClientRects().length > 0);

/**
 * The node that goes away with a block: the block, or its container once nothing else is left in
 * it, when that container is itself a unit that may go (a list, quote or plain div, a column, or
 * any container made on the page). Outside marked containers (a list nested in a list item) a
 * list or quote left empty goes too. `gone`: elements going at the same time (other selected
 * blocks), which leave nothing behind either.
 */
export function removalTarget(element, gone = new Set()) {
  let node = element;
  for (let parent = node.parentElement; parent; parent = node.parentElement) {
    const own = new Set(withLeads(node));
    const others = [...parent.children].filter((child) => !own.has(child) && !gone.has(child));
    if (parent.hasAttribute("data-ge-box")) {
      const free = parent.hasAttribute("data-ge-pure") && parent.matches(UNIT) && !parent.hasAttribute("data-ge-keep");
      if (!free || others.some(holdsBlocks)) return node;
    } else if (!WRAPPERS.has(parent.tagName) || others.length > 0) return node;
    node = parent;
  }
  return node;
}

// The page's units by id: the elements marked as units (or a snapshot's), the last of an id kept.
function unitElements(root, snapshot = null, unitOf = markedUnit) {
  const nodes = (snapshot ? snapshot.units : [...root.querySelectorAll("[data-ge-unit]")]).filter((node) => unitOf(node) !== null);
  return new Map(nodes.map((node) => [unitOf(node), node]));
}

/**
 * Every unit of the page marked with its kind from the map (data-ge-unit-kind), as captureLayout marks
 * them (it calls this): what reads the page by its units' kinds before the editor has started finds
 * them as it will after (the outline, drawn before enter(): editor.mjs start). A mark already right is
 * not set again (the outline's observer would take it for a change of a heading and read the page
 * again). `elements`: the units by id (unitElements). Returns the kinds by unit id.
 */
export function markKinds(root, map, elements = unitElements(root)) {
  const kinds = new Map((map.units ?? []).map((unit) => [unit.id, unit.kind]));
  for (const [id, node] of elements) {
    if (kinds.has(id) && node.getAttribute("data-ge-unit-kind") !== kinds.get(id)) node.setAttribute("data-ge-unit-kind", kinds.get(id));
  }
  return kinds;
}

/**
 * The page's units as the editor found them when it started (or as the last commit left them,
 * commit.mjs): elements by id (a deleted unit is no longer in the document, but its element is),
 * which unit each text block lies in, each unit's source hash, and the switchable classes it had. Every
 * unit and box is also marked with its kind (data-ge-unit-kind, data-ge-box-kind), so blocks made
 * or converted on the page, which the map does not know, read the same way. `data`: what the file
 * holds of what each unit's component writes, by unit id, as the commits say it (commit.mjs apply);
 * without it, what the page holds of that now.
 */
export function captureLayout(root, map, snapshot = null, { unitOf = markedUnit, boxOf = markedBox, typeOf = null, data = null } = {}) {
  const elements = unitElements(root, snapshot, unitOf);
  const kinds = markKinds(root, map, elements);
  const boxKinds = new Map((map.boxes ?? []).map((box) => [box.id, box.kind]));
  const boxes = (snapshot ? snapshot.boxes : [...root.querySelectorAll("[data-ge-box]")].map((box) => [box, childElements(box)])).filter(([box]) => boxOf(box) !== null);
  for (const [box] of boxes) {
    const kind = boxKinds.get(boxOf(box));
    if (kind && box.getAttribute("data-ge-box-kind") !== kind) box.setAttribute("data-ge-box-kind", kind);
  }
  // Classes, sizes and attributes as they were when the snapshot was taken, else as they are now.
  const look = (node) => snapshot?.looks.get(node) ?? node;
  const toggles = new Map([...elements].map(([id, node]) => [id, new Set((TOGGLES[kinds.get(id)] ?? []).filter((name) => look(node).classList.contains(name)))]));
  const sizes = new Map([...elements].map(([id, node]) => [id, sizesOf(look(node), kinds.get(id))]));
  const attributes = new Map([...elements].map(([id, node]) => [id, attributesOf(look(node), kinds.get(id))]));
  return {
    root,
    elements,
    kinds,
    // The type each showed as (convert.mjs ownTypeOf, when given): turned into another, it is converted.
    types: new Map(typeOf ? [...elements].map(([id, node]) => [id, typeOf(look(node))]) : []),
    toggles,
    sizes,
    attributes,
    // By box id: a list turned into the other kind of list is a new element with the same id.
    orders: new Map(boxes.map(([box, children]) => [boxOf(box), children.map(unitOf).filter((id) => id !== null)])),
    blockUnit: new Map((map.blocks ?? []).map((block) => [block.id, block.unit ?? null])),
    hashes: new Map((map.units ?? []).map((unit) => [unit.id, unit.hash])),
    // Each table's rows and cells (components/table/grid.mjs): a change of them is one operation.
    tables: new Map([...elements].filter(([id]) => kinds.get(id) === "table").map(([id, node]) => [id, snapshot?.tables?.get(node) ?? gridOf(node)])),
    // What the file holds of what each block's component writes, so that a part left as it was is never
    // written: as the page opened on it (ownData), then what its commits say (`data`, commit.mjs apply).
    data: new Map([...elements].flatMap(([id, node]) => {
      const held = data ? data.get(id) : ownData(node);
      return held ? [[id, held]] : [];
    })),
  };
}

// What of a block its component writes, by part (`dataOf` of its page object: an instance's data
// parts), as the file is to hold it, or nothing where it writes nothing.
const ownData = (node) => pageOfUnit(node)?.dataOf?.(node) ?? null;

// What a unit or box of the map an element is, as its marks say (the commits' table says it once
// they run: commit.mjs).
const markedUnit = (node) => (node.getAttribute("data-ge-unit") ?? "") === "" ? null : Number(node.getAttribute("data-ge-unit"));
const markedBox = (node) => (node.getAttribute("data-ge-box") ?? "") === "" ? null : Number(node.getAttribute("data-ge-box"));

/**
 * The page's structure at one moment, by element: every unit (and every block made on the page,
 * which a commit may make one), the blocks of each box in order, and a copy of each one's start
 * tag (its classes and sizes). Taken when a commit is built; captureLayout(root, map, snapshot)
 * turns it into the layout the next commit is found against, so what changes on the page while a
 * commit is on its way is not taken as committed.
 */
export function snapshotLayout(root) {
  const units = [...unitElementsIn(root)];
  const boxes = [...root.querySelectorAll("[data-ge-box]")].map((box) => [box, unitsOf(box)]);
  const tables = new Map(units.filter((node) => node.getAttribute("data-ge-unit-kind") === "table").map((node) => [node, gridOf(node)]));
  return { units, boxes, looks: new Map(units.map((node) => [node, node.cloneNode(false)])), tables };
}

// Whether a text block may be written with no text: it is of a type whose component says so (its
// `empty`: a paragraph, a heading, a list item; the server's emptyLeaf reads the same)
// and can be emptied (can "empty"), an item holding blocks too, its line kept over them (keepLine). A
// field that may be emptied (a cell, a caption) is no block written empty; a new code block is
// written empty by its type (describeNode).
const clearable = (element) => can(element, "empty");
/** Whether an empty text block stays, written with no text (a paragraph, a heading, a list item, a code block). */
const keepsWhenEmpty = (element) => BLOCK_TYPES[textTypeOf(element)]?.empty === true && clearable(element);

/** Whether a text block may go: it can be removed, is not kept (data-ge-keep) and holds no blocks (it would show no line of its own). */
export const removable = (element) => can(element, "remove") && !element.hasAttribute("data-ge-keep") && nestedBlocks(element).length === 0;
/** Whether a text block left empty goes with its save: it may go and does not stay empty. */
const dropsWhenEmpty = (element) => removable(element) && !keepsWhenEmpty(element);
/**
 * Whether a unit's own text block (a paragraph, a task), emptied, goes on a page whose file holds no empty block of its
 * kind (`emptyWaits`: collectEdits `holdEmpty`, a local folder's Markdown): it may go, it is no box's first line the file
 * always writes (a footnote's: firstLineOf), and its kind is never written empty there (`writtenEmpty`).
 */
const emptiedWaits = (element, kind = element.getAttribute("data-ge-unit-kind")) => {
  return !writtenEmpty(kind) && emptyWaits(kind, element, isEmpty) && removable(element) && !isFirstLine(element);
};

// A block converted on the page (data-ge-convert) and then emptied goes, like an emptied block
// that cannot be empty.
const gone = (node) => node.hasAttribute("data-ge-convert") && !BLOCK_TYPES[node.getAttribute("data-ge-type")]?.box && isEmpty(textOf(node)) && !keepsWhenEmpty(textOf(node));

// Whether a unit goes with this collect: one a conversion emptied (gone), or one of `emptied`, the
// units of the file whose own text collectEdits took out, with nothing split off them (`[]`): a
// block that cannot be empty (can "empty": a free paragraph, heading or list item can) goes with
// that commit. Like a block converted and then emptied, such a block is placed nowhere (no move of
// it, no block placed next to it) and taken along into no block made on the page. collectEdits
// finds the set and hands it to every function that asks.
const leaves = (node, emptied) => gone(node) || emptied.has(node);

// The text block of a block: the block itself, or where its component says (a code block's code).
const textOf = (node) => BLOCK_TYPES[blockTypeOf(node)]?.textHost?.(node) ?? node;

// What a component's description is given to say what goes with a block (`extras`). `nodes(box)`: the
// blocks of a box of its own as the commit writes them (nodeOf), a block written whole holding those of
// boxes of its own apart from its markup (an instance's slots: installed/index.mjs).
const HELPERS = { sizeValue, serializeInner, unitsOf };
const helpersFor = (emptied) => ({ ...HELPERS, nodes: (box) => unitsOf(box).map((child) => nodeOf(child, emptied)).filter(Boolean) });

/**
 * The first element in `root` (in document order, `root` itself left out) carrying each value of
 * the attributes `names`, by value: what root.querySelector(`[name="value"]`) (one of them, for
 * several names) finds, for every value at once. Attribute selectors are not indexed, so a search
 * per value walks the page until it matches: one per block of the report made every collect
 * O(blocks × elements), 35-90 ms on a large report each time the reader paused, and many times
 * over whenever the page was left. One pass over the elements that carry them instead.
 */
export function firstByAttribute(root, ...names) {
  const found = new Map();
  for (const element of root.querySelectorAll(names.map((name) => `[${name}]`).join(", "))) {
    for (const name of names) {
      const value = element.getAttribute(name);
      if (value !== null && !found.has(value)) found.set(value, element);
    }
  }
  return found;
}

/**
 * The element of a unit by its id as root.querySelector(`[data-ge-unit="id"]`) finds it, for many units of a page in turn
 * (enter()'s code blocks: one search each walked the whole page): an index of the page made once (firstByAttribute),
 * searched again for a unit whose element there has left the page or names another unit since.
 */
export function unitsOnPage(root) {
  const index = firstByAttribute(root, "data-ge-unit");
  return (id) => {
    const key = String(id);
    const node = index.get(key);
    return node?.isConnected && node.getAttribute("data-ge-unit") === key ? node : root.querySelector(`[data-ge-unit="${key}"]`);
  };
}

// An index of the page made the first time it is asked for (firstByAttribute), for one pass of a
// function that does not change the page: most collects never need some of them.
const lazyIndex = (root, ...names) => {
  let index = null;
  return () => (index ??= firstByAttribute(root, ...names));
};

// The element a unit has on the page now: its own, or the one it was converted into. `units`: the
// page's elements by data-ge-unit (firstByAttribute), when the caller has them.
function live(root, id, units = null) {
  const node = units ? units.get(String(id)) ?? null : root.querySelector(`[data-ge-unit="${id}"]`);
  return node && !gone(node) ? node : null;
}

/**
 * Deleted units: on the page neither as their element nor as one they were converted into, and
 * outermost only: out of the document with no parent, or inside a container made on the page
 * that was deleted (and no unit around it).
 */
export function removedUnits(layout) {
  if (!layout) return [];
  const top = (node) => {
    while (node.parentElement) node = node.parentElement;
    return node;
  };
  const units = lazyIndex(layout.root, "data-ge-unit"); // asked only for the units off the page
  return [...layout.elements].filter(([id, node]) => {
    if (node.isConnected || live(layout.root, id, units())) return false;
    if (!node.parentNode) return true;
    return !node.parentElement?.closest("[data-ge-unit]") && top(node).hasAttribute?.("data-ge-new") === true;
  }).map(([id]) => id);
}

// The ids of the units directly in a box, in page order.
const unitsIn = (box) => [...box.children].map((child) => child.getAttribute("data-ge-unit")).filter((id) => id !== null).map(Number);

// Longest common subsequence of unit ids (Hunt–Szymanski). In a box each id
// occurs once, so the longest increasing subsequence in ys takes O(n log n)
// time and linear space. Prefer earlier positions in ys on ties, as the former
// table did by skipping an x. Visit repeated positions backwards so one x
// cannot match twice even on a page with duplicate marks.
function common(xs, ys) {
  const positions = new Map();
  for (let j = ys.length - 1; j >= 0; j--) {
    const id = ys[j];
    if (Number.isNaN(id)) continue; // A malformed mark cannot match another one.
    if (!positions.has(id)) positions.set(id, []);
    positions.get(id).push(j);
  }
  const tails = [];
  for (const id of xs) {
    for (const at of positions.get(id) ?? []) {
      let lo = 0, hi = tails.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (tails[mid].at < at) lo = mid + 1;
        else hi = mid;
      }
      tails[lo] = { at, previous: tails[lo - 1] };
    }
  }
  const kept = [];
  for (let node = tails.at(-1); node; node = node.previous) kept.push(ys[node.at]);
  return new Set(kept.reverse());
}

// A new paragraph or list item split off an original text block (Enter, a multi-line paste) is
// written with that block, as `parts` of its edit, when only such blocks lie between them.
// One with no text (Enter at a block's start or end) is a block of its own, placed next to it: the
// block it came from is not edited by it (an empty part once made the reader's untouched paragraph
// conflict with the Agent deleting it).
// `empty`: one with no text yet taken too (one that would be such a block once typed in).
const splitOff = (node, empty = false) => node.hasAttribute("data-ge-new") && !node.hasAttribute("data-ge-unit")
  && (node.tagName === "P" || node.tagName === "LI") && !node.parentElement?.closest("[data-ge-new]") && nestedBlocks(node).length === 0
  && !BLOCK_TYPES[textTypeOf(node)]?.className && (empty || !isEmpty(node));

// An original block accepts new sibling blocks of the type it splits into (li -> li, p/h3/h4 -> p).
const takesNew = (original, node) => Boolean(original?.hasAttribute("data-ge-block"))
  && can(original, "split")
  && (original.tagName === "LI") === (node.tagName === "LI");

/** Whether `element` is, or stands in, a unit of `lacked` (ids; placedUnits: the file is known to have none of it). */
export const inLacked = (element, lacked) => {
  if (!lacked?.size) return false;
  for (let at = element?.closest("[data-ge-unit]"); at; at = at.parentElement?.closest("[data-ge-unit]")) if (lacked.has(Number(at.getAttribute("data-ge-unit")))) return true;
  return false;
};

/**
 * The original text block a new block is written with ({ owner, where: "after" | "before" }), or null. `empty`: that of
 * one with no text yet too, the block it would be written with once typed in (what is locked beside given-up words).
 * `lacked` (placedUnits): one the file is known to have none of, or in one (a block this load made that someone else's
 * write took out, its card standing), takes none: the block made beside it is one of its own, placed by the blocks the
 * file has (md-fuzz-108's review: Enter at the end of such an item and words typed at once, or in a paragraph or a to-do
 * item, whose empty block waits for words, went as a part of it, refused as missing, a second card, nothing written).
 */
export function partOwner(node, { empty = false, lacked = null } = {}) {
  if (!splitOff(node, empty)) return null;
  for (const [direction, where] of [["previousElementSibling", "after"], ["nextElementSibling", "before"]]) {
    let sibling = node[direction];
    while (sibling && splitOff(sibling)) sibling = sibling[direction];
    if (takesNew(sibling, node)) return inLacked(sibling, lacked) ? null : { owner: sibling, where };
  }
  return null;
}

/**
 * A block made on the page as the server writes it: a leaf { type, html }, a container
 * { type, children } (a disclosure also has its `title`, a detail card its `id`, a column its
 * `ratio` when it has one), an original unit placed in a container made on the page, { unit: id }, or a copy of
 * one, { copy: id }. Null when there is nothing to write (no text, no blocks; a row of columns
 * until each of its columns has something). `emptied`: the units collectEdits takes out (leaves).
 */
export function nodeOf(element, emptied) {
  const node = describeNode(element, emptied);
  if (node) madeFrom.set(node, element);
  return node;
}

// The class switches a block made or turned on the page carries (its color: TOGGLES) and the
// attributes its kind sets (a to-do item's checked state: ATTRIBUTES), as the file is to have them:
// { classes, attributes } or nothing. A bare attribute (one whose value is "": a to-do item's
// checked state) that the file wrote with a value (data-checked="true", which the kit reads as
// there) goes bare, as the file takes it: an element the file had, put back by undo, writes again.
const fileValue = (kind, name, value) => (!attributeValue(kind, name, value) && attributeValue(kind, name, "") ? "" : value);
const switched = (element, kind) => {
  const classes = (TOGGLES[kind] ?? []).filter((name) => element.classList.contains(name));
  const attributes = Object.fromEntries(Object.keys(ATTRIBUTES[kind] ?? {}).filter((name) => element.hasAttribute(name)).map((name) => [name, fileValue(kind, name, element.getAttribute(name))]));
  return { ...(classes.length > 0 ? { classes } : {}), ...(Object.keys(attributes).length > 0 ? { attributes } : {}) };
};

function describeNode(element, emptied) {
  if (emptied?.has(element)) return null; // (an empty paragraph a Markdown page holds in a container it writes: collectEdits `held`)
  if (element.hasAttribute("data-ge-unit")) return leaves(element, emptied) ? null : { unit: Number(element.getAttribute("data-ge-unit")) };
  const type = element.getAttribute("data-ge-type");
  // A copy of a card or a table (clipboard/own/): the file copies that unit, with the keys of the
  // charts drawn from tables in it that the paste gave it (clipboard/own/chart-keys.mjs).
  if (type === "copy") {
    const keys = element.hasAttribute(COPY_KEYS) ? JSON.parse(element.getAttribute(COPY_KEYS)) : null;
    return { copy: Number(element.getAttribute("data-ge-copy")), ...(keys ? { keys } : {}) };
  }
  const spec = BLOCK_TYPES[type];
  if (!spec) return null;
  // Everything about a type is its component's (registry.mjs, `types`): what goes with it besides
  // its text and blocks (`extras`: a code block's language and title, a column's share of its row),
  // whether it has text at all (`bare`: a divider), where its text is (`textHost`) and its blocks
  // (`content`: a disclosure's content region), its title (`title`), its id (`keyed`: a detail
  // card's), when it is written at all (`written`: a row once each of its columns has something, a
  // detail card while a link opens it; else once it holds something).
  const extras = spec.extras?.(element, helpersFor(emptied)) ?? {};
  if (spec.bare) return spec.written?.(element, []) === false ? null : { type, ...extras };
  if (!spec.box) {
    const text = textOf(element);
    if (isEmpty(text) && !keepsWhenEmpty(text) && !spec.empty) return null; // a code block is written empty too (its text host has no type of its own)
    const lists = nestedBlocks(element).map((block) => nodeOf(block, emptied)).filter(Boolean);
    return { type, html: serializeInner(text), ...extras, ...switched(element, spec.kind), ...(lists.length > 0 ? { children: lists } : {}) };
  }
  const box = spec.content?.(element) ?? element;
  const children = (box ? unitsOf(box) : []).map((child) => nodeOf(child, emptied)).filter(Boolean);
  const title = spec.title?.(element) ?? null;
  const written = spec.written ? spec.written(element, children, HELPERS) : children.length > 0 || Boolean(title && !isEmpty(title));
  if (!written) return null;
  // Its color too, as a text block's (switched): a highlight block or a disclosure made of a colored
  // node, or pasted with its color, is written so (the type's own class is no switch of it: a to-do
  // list's doc-todo).
  const classes = switched(element, spec.kind).classes?.filter((name) => name !== spec.className) ?? [];
  return { type, ...(spec.keyed ? { id: element.id } : {}), ...(spec.title ? { title: title ? serializeInner(title) : "" } : {}), children, ...(classes.length > 0 ? { classes } : {}), ...extras };
}

// The blocks directly in a box: original ones (a converted one too) and new ones written as
// blocks of their own (partOwner, as collectEdits asks it: `lacked`); not one that goes (emptied, or a conversion
// emptied), which is placed nowhere.
const placedIn = (box, emptied, lacked) => [...box.children].filter((child) => !leaves(child, emptied)
  && (child.hasAttribute("data-ge-unit") || (child.hasAttribute("data-ge-new") && !partOwner(child, { lacked }))));

/** What a part, a node or an insert of collectEdits was made from: its element on the page (commits). */
export const madeFrom = new WeakMap();

/**
 * Moved and new blocks, box by box: [{ id, move }] and [{ id: "n<k>", insert, place }]. In each
 * box the longest run of units still in their original order stays; every other unit there (moved
 * within the box or from another one) and every new block goes { after } the unit that stayed
 * before it or { before } the one after it. In a box where no original unit stayed, blocks go
 * { into } the box, in order. In page order, so blocks placed next to the same one keep their order.
 * `emptied`: the units collectEdits takes out (leaves). `lacked`: the units the page shows that the file is known
 * to have none of (a block this load made that someone else's write took out, its card standing: page/commit.mjs
 * `offFile`), never a block's place: the file has no place there, and the block would be refused for it and go to
 * the end of its box, where the page does not show it (the Markdown fuzz's seed 109: Enter at the end of an item an
 * old copy took out, the new item written after the list's last); nor a box (inLacked) anything is placed in.
 */
export function placedUnits(layout, emptied, lacked = null) {
  if (!layout) return [];
  const ops = [];
  let fresh = 0;
  const boxes = firstByAttribute(layout.root, "data-ge-box"); // each box as a search for it would find it, the first of that id
  for (const [boxId, before] of layout.orders) {
    const box = boxes.get(String(boxId));
    // A box the file is not to have until something is written in it (PROVISIONAL: a record's body undone back to
    // its first word) places nothing: what stood in it is off the page, the empty paragraph there now no block. Nor does
    // one in a unit of `lacked` (a list the reader made that someone else's write took out, its card standing): the file
    // has no such box, and what the reader puts in it (an item made by Enter in it) waits with that unit, made again
    // with it (恢复我的) or taken off the page with it (接受外部的; words its card did not show listed, autosave.mjs
    // decideAll), as the texts in a unit held for having none in the file wait (commit.mjs unitHeld).
    if (!box || box.hasAttribute(PROVISIONAL) || inLacked(box, lacked)) continue;
    const children = placedIn(box, emptied, lacked);
    const idOf = (child) => child.hasAttribute("data-ge-unit") ? Number(child.getAttribute("data-ge-unit")) : null;
    const now = children.map(idOf).filter((id) => id !== null);
    const same = before.length === now.length && before.every((id, at) => id === now[at]);
    if (same && children.length === now.length) continue;
    const stay = same ? new Set(now) : common(before, now);
    const anchor = (other) => other !== null && stay.has(other) && !lacked?.has(other);
    // Before the first anchor all placements use it. After it they use the most
    // recent anchor, even when several new blocks go in at once.
    const first = now.find(anchor);
    let previous;
    children.forEach((child) => {
      const id = idOf(child);
      if (id !== null && stay.has(id)) {
        if (anchor(id)) previous = id;
        return;
      }
      const place = previous !== undefined ? { after: previous } : first !== undefined ? { before: first } : { into: boxId };
      if (id !== null) {
        ops.push({ id, move: place });
        return;
      }
      const node = nodeOf(child, emptied);
      if (!node) return;
      const op = { id: `n${fresh++}`, insert: node, place };
      madeFrom.set(op, child);
      ops.push(op);
    });
  }
  return ops;
}

/**
 * Units converted on the page into another type: [{ id, replace: { type, html } }] for a text
 * block, [{ id, retag }] for a list turned into the other kind of list.
 */
export function convertedUnits(layout, emptied, holdEmpty = false) {
  if (!layout) return [];
  const ops = [];
  for (const node of layout.root.querySelectorAll("[data-ge-convert]")) {
    const id = Number(node.getAttribute("data-ge-convert"));
    const type = node.getAttribute("data-ge-type");
    // A converted leaf still has the old unit kind until its save. Test the target type,
    // just as for an ordinary paragraph emptied on a Markdown page.
    if (holdEmpty && BLOCK_TYPES[type]?.text && emptiedWaits(node, BLOCK_TYPES[type].kind)) {
      emptied.add(node);
      if (layout.elements.has(id)) ops.push({ id, remove: true });
    } else if (BLOCK_TYPES[type]?.box) {
      if (node.localName !== layout.elements.get(id)?.localName) ops.push({ id, retag: node.localName });
      // Its class switches too (a bulleted list turned into a to-do list keeps its tag).
      const had = layout.toggles.get(id) ?? new Set();
      for (const name of TOGGLES[layout.kinds.get(id)] ?? []) if (node.classList.contains(name) !== had.has(name)) ops.push({ id, toggle: name, on: !had.has(name) });
    } else if (!gone(node)) ops.push({ id, replace: { type, html: serializeInner(textOf(node)), ...(BLOCK_TYPES[type]?.extras?.(node, HELPERS) ?? {}), ...switched(node, BLOCK_TYPES[type]?.kind) } });
  }
  return ops;
}

/** Classes switched on units still on the page: [{ id, toggle, on }]. */
export function toggledUnits(layout) {
  if (!layout) return [];
  const changes = [];
  for (const [id, node] of layout.elements) {
    if (!node.isConnected) continue;
    for (const name of TOGGLES[layout.kinds.get(id)] ?? []) {
      const on = node.classList.contains(name);
      if (on !== layout.toggles.get(id).has(name)) changes.push({ id, toggle: name, on });
    }
  }
  return changes;
}

/** Sizes changed on units still on the page: [{ id, size, value }], value null when removed. */
export function sizedUnits(layout) {
  if (!layout) return [];
  const changes = [];
  for (const [id, node] of layout.elements) {
    if (!node.isConnected) continue;
    const now = sizesOf(node, layout.kinds.get(id));
    for (const [name, value] of Object.entries(now)) {
      if (value !== (layout.sizes.get(id)?.[name] ?? "")) changes.push({ id, size: name, value: value || null });
    }
  }
  return changes;
}

/** Attributes set or removed on units still on the page: [{ id, attribute, value }], value null when removed. */
export function attributedUnits(layout) {
  if (!layout) return [];
  const changes = [];
  for (const [id, node] of layout.elements) {
    if (!node.isConnected) continue;
    const now = attributesOf(node, layout.kinds.get(id));
    for (const [name, value] of Object.entries(now)) {
      if (value !== (layout.attributes.get(id)?.[name] ?? null)) changes.push({ id, attribute: name, value });
    }
  }
  return changes;
}

/**
 * Tables whose rows or columns changed on the page (components/table/grid.mjs): [{ id, table }],
 * each cell's text with it where it changed against `baselines` (a new cell's always).
 */
export function tableChanges(layout, baselines = new Map()) {
  if (!layout?.tables) return [];
  const ops = [];
  for (const [id, before] of layout.tables) {
    const node = layout.elements.get(id);
    if (!node?.isConnected || !before) continue;
    // A cell of the file not edited on the page (no baseline: locked, a script changed what it shows)
    // keeps what the file has.
    const table = tableChange(before, node, (cell) => {
      const html = serializeInner(cell);
      const block = cell.getAttribute("data-ge-block");
      const baseline = block === null ? undefined : baselines.get(Number(block));
      return { html, changed: block === null || (baseline !== undefined && html !== baseline) };
    });
    if (table) ops.push({ id, table });
  }
  return ops;
}

/**
 * Parts a block's component wrote on the page (ownData): [{ id, source, definition }], `source` the
 * parts that differ from what the layout holds of them, by name, `definition` the stamp of what it
 * was written by. A part left as it was is written by nothing, so what a component cannot read and
 * leaves alone stays as the file has it.
 */
export function dataChanges(layout) {
  if (!layout?.data) return [];
  const ops = [];
  for (const [id, before] of layout.data) {
    const node = layout.elements.get(id);
    if (!node?.isConnected) continue;
    const source = Object.fromEntries(Object.entries(ownData(node) ?? {}).filter(([name, html]) => html !== before[name]));
    if (Object.keys(source).length > 0) ops.push({ id, source, definition: pageOfUnit(node).definitionOf(node) });
  }
  return ops;
}

// Every change of units: conversions before placements, which may name a converted unit. `tables`:
// the tables' operations (tableChanges), asked for once by whoever collects the edits; `emptied`: the
// units that go (leaves); `lacked`: those the file is known to have none of (placedUnits).
const unitChanges = (layout, removal, tables, emptied, lacked, holdEmpty) => [
  ...removedUnits(layout).map(removal), ...toggledUnits(layout), ...sizedUnits(layout), ...attributedUnits(layout), ...convertedUnits(layout, emptied, holdEmpty), ...tables, ...dataChanges(layout), ...placedUnits(layout, emptied, lacked),
];

// A text block that went away with the unit around it (deleted, or converted: the conversion
// carries its text) is not a text edit of its own. Converted, an element stands for the unit
// (data-ge-convert), also when the layout knows that one as the unit's element (a unit an undo put
// back, converted before the commit putting it back was answered: model seed 5087, where the old
// text went as emptied with the conversion, and the file took the block out). `converted`: the
// page's elements by data-ge-convert (firstByAttribute).
const covered = (layout, id, converted) => {
  const unit = layout?.blockUnit.get(id);
  if (unit === null || unit === undefined) return false;
  return layout.elements.get(unit)?.isConnected === false || converted().has(String(unit));
};

/**
 * Save: turn the DOM into the edits the server expects. Deleted units (with `layout`, see
 * captureLayout) become `units: [{ id, remove: true }]`, and the text blocks inside them no edit
 * of their own; switched classes become `units: [{ id, toggle, on }]`, changed sizes
 * `[{ id, size, value }]`, set or removed attributes `[{ id, attribute, value }]`, converted units `[{ id, replace }]` or `[{ id, retag }]`
 * (convertedUnits), what a component wrote `[{ id, source, definition }]` (dataChanges), moved units `[{ id, move }]` and new blocks `[{ id, insert, place }]`
 * (placedUnits); other removed original blocks become empty `parts`. A new paragraph or list
 * item split off an original block is written with it (partOwner). `unplaced` lists new,
 * non-empty blocks that have no place (not a block of a box, next to no block that can take
 * them) and `blank` lists blocks emptied that must keep some text (a new disclosure's title
 * among them); the caller must not save while either is non-empty. `strays` lists the text blocks
 * holding structure their words cannot (strayIn), which `blank` holds back too, with the block of the
 * file a block split off one is written with. `holdEmpty` (a page whose file cannot hold an empty paragraph: a local
 * folder's Markdown, its map's profile): a block made on the page of a kind that says `emptyWaits` (a paragraph) that
 * holds nothing (Enter at a paragraph's end, an empty last item turned into a paragraph, the "+" below), on its own (not
 * in a container made with it; and a container made on the page holding nothing but such blocks, stage P2e: a quote, a
 * GitHub alert, an Obsidian callout the "/" menu made), is no change yet: no part of the block it was split off, no block to put in (`quiet`
 * lists them, which the commits leave out and nothing says), standing on the page until it has words, written then. A
 * block of a kind that says `writtenEmpty` (a footnote, which the reference made with it needs) never waits. And one
 * of the file the reader emptied (its words all taken away) goes as a block that cannot stay empty does (`emptied`):
 * deleted from the file, the page keeping it, made on the page from then on (commit.mjs drop, sync-state.mjs asMade),
 * where it waits for words as one made there does and is written where it stands once it has them; not the first line
 * of a box the file always writes (a footnote's, its label alone: firstLineOf), nor one holding blocks or kept
 * (removable). `lacked`: the units the page shows that the file is known to have none of, no block's place (placedUnits).
 */
export function collectEdits(root, baselines, layout = null, { holdEmpty = false, lacked = null } = {}) {
  const edits = [];
  const unplaced = [];
  const blank = [];
  // A block left empty that goes with this commit: one that cannot stay empty (dropsWhenEmpty), or, on such a page, a
  // block of the file of a kind that waits empty (the paragraph "字" emptied by Backspace: Markdown holds no empty one).
  const drops = (element) => dropsWhenEmpty(element) || (holdEmpty && element.hasAttribute("data-ge-unit") && emptiedWaits(element));
  // (And a container made on the page that holds nothing but such empty blocks, its title, if any, empty too: a quote, a
  // callout (提示块, of a type or none) or an Obsidian callout the "/" menu just made, stage P2e. It waits with them.)
  // (A highlight block's icon none of what it holds: a new one, its 💡 over an empty paragraph, waits for words as an empty
  // paragraph does, md-highlight; its icon's words, an emoji as text until it is drawn, none of its words.)
  const lead = (block) => isLead(boxKind(block.parentElement) ?? BLOCK_TYPES[blockTypeOf(block.parentElement)]?.box, block.getAttribute("data-ge-unit-kind")); // the map's box, else one made here: its type's
  const wordsOf = (node) => [...node.childNodes].map((child) => (child.nodeType === 3 ? child.data : child.nodeType === 1 && !lead(child) ? wordsOf(child) : "")).join("");
  const waitsAll = (node) => {
    const held = [...node.querySelectorAll("[data-ge-unit-kind]")].filter((block) => !lead(block));
    return held.length > 0 && !wordsOf(node).trim() && held.every((block) => emptyWaits(block.getAttribute("data-ge-unit-kind"), block, isEmpty));
  };
  const waits = (node) => !writtenEmpty(node.getAttribute("data-ge-unit-kind")) && (emptyWaits(node.getAttribute("data-ge-unit-kind"), node, isEmpty) || ((node.hasAttribute("data-ge-box") || Boolean(node.querySelector("[data-ge-box]"))) && waitsAll(node)));
  // (One of them a block of a box of a container made on the page that is written, holding words elsewhere, its title among
  // them, waits too, left out of the container's insert (`held`, among `emptied`: nodeOf): a disclosure the "/" menu made, its
  // title typed and its paragraph empty, is written with no blocks, the paragraph standing in it till it has words; 0.5.2's
  // notes 6.5, an Obsidian callout's title the same. Not one of a container written at once, empty, `writtenEmpty`: a Markdown
  // footnote made with its reference is written with its empty paragraph, as it always was.)
  const nestedWaits = (node) => {
    const outer = node.parentElement?.closest("[data-ge-new]");
    if (!outer) return true;
    return node.parentElement.hasAttribute("data-ge-box") && node.parentElement.closest("[data-ge-new]") === outer && !writtenEmpty(outer.getAttribute("data-ge-unit-kind")) && !waits(outer);
  };
  const quiet = holdEmpty ? [...root.querySelectorAll("[data-ge-new][data-ge-unit-kind]")].filter((node) => waits(node) && nestedWaits(node)) : [];
  const quieted = new Set(quiet);
  const held = quiet.filter((node) => node.parentElement?.closest("[data-ge-new]"));
  // The cells of a table whose rows or columns changed go with its operation (their text in it).
  const tables = tableChanges(layout, baselines);
  const restructured = new Set(tables.map((op) => op.id));
  const withTable = (id) => restructured.has(layout?.blockUnit.get(id));
  const edit = (id, parts) => { if (!withTable(id)) edits.push({ id, parts }); };
  // A code block not opened for editing (CLOSED) is unchanged. Whether each block is on the
  // page is looked up in one index of the page (firstByAttribute), as nothing here changes it.
  const present = firstByAttribute(root, "data-ge-block", CLOSED);
  const converted = lazyIndex(layout?.root ?? root, "data-ge-convert"); // asked only for the blocks off the page
  for (const [id] of baselines) {
    if (!present.has(String(id)) && !covered(layout, id, converted)) edit(id, []);
  }
  // Text blocks holding structure their words cannot (strayHosts), changed or not: held back as blocks no
  // commit can carry yet (`blank`), whatever they are written with (a block split off one, the block made
  // on the page around one), never written emptied or taken out as emptied; `strays` names them (the
  // commits hold everything while there is one: page/commit.mjs).
  const strays = strayHosts(root);
  const strayed = new Set(strays);
  const stray = (node) => strayed.has(node);
  blank.push(...strays);
  // Text blocks of the page's in a block the file has that nothing here sends (`adrift`): one made on the page that is a part of
  // that block (partOf: a code block's code, a disclosure's title), which goes with a block made whole and with no other; one of no
  // mark at all; one its component made that is still a part of it to come (data-ge-part) and holds other words; one of the
  // file's the page has no baseline of (below). The page took the file to have none where it has one, and what is typed there
  // would be nowhere: the commits ask the file what the block is (page/commit.mjs), and till then it is not saved.
  const adrift = [];
  const lost = (node) => {
    if (node.getAttribute("contenteditable") !== "true" || isEmpty(node)) return;
    const around = (node.hasAttribute("data-ge-new") ? node.parentElement : node)?.closest("[data-ge-new], [data-ge-unit]");
    if (around?.hasAttribute("data-ge-unit") && !around.hasAttribute("data-ge-new")) adrift.push(node); // (a unit converted is marked new too: its conversion carries it)
  };
  const groups = new Map();
  const group = (element) => groups.get(element) ?? groups.set(element, { before: [], after: [] }).get(element);
  for (const node of root.querySelectorAll("[data-ge-new]:not([data-ge-unit])")) {
    if (inTable(node)) continue; // a new row or cell: its table's operation writes it
    if (quieted.has(node)) continue; // an empty paragraph the file cannot hold: none of a block's parts yet
    const owner = partOwner(node, { lacked });
    const parent = node.parentElement;
    // A block of a box is a block of its own (placedUnits), or part of a container made on the
    // page (nodeOf), as a new disclosure's title is; a block held by an item made on the page is
    // part of that item.
    const placed = (parent?.hasAttribute("data-ge-box") && (layout || parent.hasAttribute("data-ge-new")))
      || (isHeld(node) && parent?.tagName === "LI" && parent.hasAttribute("data-ge-new") && !parent.hasAttribute("data-ge-unit"));
    if (owner) group(owner.owner)[owner.where].push(node);
    else if (!owner && !placed && !partOf(node) && !isEmpty(node)) unplaced.push(node);
    else if (!owner && !placed && partOf(node)) lost(node);
  }
  for (const node of root.querySelectorAll("[data-ge-kind][contenteditable='true']:not([data-ge-block]):not([data-ge-new])")) {
    if (!node.hasAttribute("data-ge-part") || node.getAttribute("data-ge-part") !== ownHTML(node)) lost(node);
  }
  // Read each block once for both the emptied units and the text edits. Nothing survives this
  // collection: undo, outside changes and a last edit just before leaving all read the DOM anew.
  const emptied = new WeakSet(held);
  const changed = [];
  for (const element of root.querySelectorAll("[data-ge-block]")) {
    const id = Number(element.getAttribute("data-ge-block"));
    if (!baselines.has(id)) {
      lost(element);
      continue;
    }
    const baseline = baselines.get(id);
    const html = serializeInner(element);
    const group = groups.get(element);
    if (!group && html === baseline) continue;
    const empty = emptyHTML(html);
    if (!group && empty) {
      if (element.hasAttribute("data-ge-unit") && drops(element) && !stray(element)) emptied.add(element);
      if (baseline === "") continue; // Spaces alone are written as nothing.
    }
    changed.push({ element, id, html, empty, group });
  }
  // Parts a new block's component says the reader must fill before it is written (`blanks`: a row
  // of columns, one of which holds something).
  for (const block of root.querySelectorAll("[data-ge-new][data-ge-type]")) {
    const spec = BLOCK_TYPES[block.getAttribute("data-ge-type")];
    if (spec?.blanks) blank.push(...spec.blanks(block, { nodeOf: (node) => nodeOf(node, emptied), unitsOf }));
  }
  const part = (node) => {
    // Its class switches go with it (a new paragraph given a color: TOGGLES), as with a block made whole.
    const entry = { tag: node.tagName.toLowerCase(), html: serializeInner(node), ...switched(node, node.getAttribute("data-ge-unit-kind")) };
    madeFrom.set(entry, node);
    return entry;
  };
  for (const { element, id, html, empty, group } of changed) {
    const { before = [], after = [] } = group ?? {};
    // Its words, or those of a block split off it, holding structure no source holds: the file keeps
    // what it has, all of it waiting until the page holds words alone again (undo).
    if (stray(element) || [...before, ...after].some(stray)) {
      blank.push(element);
      continue;
    }
    if (empty && !removable(element) && !clearable(element)) blank.push(element);
    const keep = empty && drops(element) ? [] : [{ keep: true, html: empty ? "" : html }];
    edit(id, [...before.map(part), ...keep, ...after.map(part)]);
  }
  return { edits, units: unitChanges(layout, (id) => ({ id, remove: true }), tables, emptied, lacked, holdEmpty), unplaced, blank, strays, quiet, adrift };
}

// The number of editable blocks, rather than file bytes, drives the cost of a
// whole-page walk and of a hit test near the top of a long Markdown document.
export const largeMarkdown = (map) => map.profile === "markdown" && map.blocks?.length >= 1000;

// The editor's own controls beside a block. Identify them by the nodes the editor made,
// never by a class a document can use too. Showing a handle does not edit the page.
export const editorHandles = new WeakSet();

// Only character data in a single existing paragraph changed since the last full collection
// (or one of these). A nonempty top-level paragraph cannot change the order or the contents
// of a container, or a table operation. Emptying it, any held or new blocks, and all other
// changes still go through collectEdits, including its Markdown rules for empty paragraphs.
export function collectParagraph(root, baselines, layout, was, host) {
  if (host?.localName !== PARAGRAPH.tag || host.parentElement?.localName !== "main" || !host.isConnected) return null;
  if (host.childNodes.length !== 1 || host.firstChild.nodeType !== 3) return null;
  if (was.units.length || was.edits.length > 1 || was.unplaced.length || was.blank.length || was.strays.length || was.quiet.length || was.adrift.length) return null;
  if (!host.hasAttribute("data-ge-block") || !host.hasAttribute("data-ge-unit")) return null;
  const id = Number(host.getAttribute("data-ge-block"));
  const unit = Number(host.getAttribute("data-ge-unit"));
  if (layout?.elements.get(unit) !== host || layout.blockUnit.get(id) !== unit || !baselines.has(id)) return null;
  const previous = was.edits[0];
  if (previous && (previous.id !== id || previous.parts.length !== 1 || !previous.parts[0].keep || emptyHTML(previous.parts[0].html))) return null;
  if (root.querySelector("[data-ge-new]") || root.querySelectorAll(`[data-ge-block="${id}"]`).length !== 1) return null;
  const baseline = baselines.get(id);
  const html = serializeInner(host);
  if (typeof baseline !== "string" || emptyHTML(baseline) || emptyHTML(html)) return null;
  const edits = html === baseline ? [] : [{ id, parts: [{ keep: true, html }] }];
  return { edits, units: [], unplaced: [], blank: [], strays: [], quiet: [], adrift: [] };
}

// ---------- moving nodes ----------

/** Move nodes before `reference` (null: to the end), keeping their state where the browser can. */
export function placeBefore(parent, nodes, reference) {
  for (const node of nodes) {
    if (node === reference) continue;
    try {
      if (typeof parent.moveBefore === "function" && node.isConnected && parent.isConnected) {
        parent.moveBefore(node, reference);
        continue;
      }
    } catch {}
    parent.insertBefore(node, reference);
  }
}

// ---------- plain text ----------

/** Readable text of block source: tags dropped, formulas shown as their TeX source. */
export function plainText(html, doc = globalThis.document) {
  const template = doc.createElement("template");
  template.innerHTML = html;
  return template.content.textContent.replace(/\s+/g, " ").trim();
}

/**
 * The text of the editable blocks in `element` (itself among them), one a line, an item's lists
 * apart from its own text: what the reader wrote there, closed disclosures included (innerText
 * leaves out what is not shown).
 */
export function blocksText(element) {
  const hosts = [element, ...element.querySelectorAll("[contenteditable='true']")].filter((node) => node.getAttribute?.("contenteditable") === "true");
  return hosts.map(ownText).filter(Boolean).join("\n");
}

/** A text block's own text: what the reader wrote in it, the blocks an item holds apart, on one line. */
export const ownText = (host) => [...host.childNodes].filter((node) => !(host.tagName === "LI" && isHeld(node))).map(wordsOf).join("").replace(/\s+/g, " ").trim();

// A node's words as the reader wrote them: a chip (a formula, a link shown with its icon) by the words of what it is
// written as (a formula's TeX in its delimiters, \(r\)), never what the page draws of it, which for a formula is KaTeX's
// MathML, its drawing and its annotation, each holding the TeX's letters ("rrr": the feedback of 2026-12-04, in the list
// of what a page could not put back); nothing of what the editor puts in a block that is no word of it (data-doc-dev,
// the words the Agent took out shown where they were: data-ge-gone-words).
export function wordsOf(node) {
  if (node.nodeType !== 1) return node.textContent;
  if (node.hasAttribute("data-doc-dev") || node.hasAttribute("data-ge-gone-words")) return "";
  if (node.hasAttribute("data-ge-atom")) {
    const source = ATOM_SOURCE.get(node.getAttribute("data-ge-atom"));
    return typeof source === "string" ? plainText(source, node.ownerDocument) : node.textContent;
  }
  return node.querySelector(WHOLE_IN_TEXT) ? [...node.childNodes].map(wordsOf).join("") : node.textContent; // (WHOLE_IN_TEXT: the chips and the marks)
}

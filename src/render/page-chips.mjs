import fs from "node:fs";
import { MENTION, MENTION_ICON } from "../shared/components/mention.mjs";
import { escapeAttribute, escapeText } from "../shared/escape.mjs";
import { iconUrl, validIcon } from "../shared/emoji/icon-value.mjs";
import { attr, hasClass, walk } from "../shared/html-tree.mjs";
import { isFileLink } from "../shared/page-address.mjs";
import { needPlace, needResolver } from "../core/documents/place.mjs";
import { TARGET_ATTRIBUTE } from "../core/documents/references.mjs";
import { iconImage } from "./emoji.mjs";
import { parseReport } from "./report-tree.mjs";

// Page blocks as a page shows them (docs/render.md, "Page blocks"). A file holds a page block's title
// as it was when the block was made, an empty icon and an ordinary link: what an Agent reads there is
// plain words, and no rename ever writes a document that only links to the one renamed. What a reader
// sees is drawn here from what the target says of itself (its facts, its runtime's: src/server/folder-runtime.mjs chipPlaces),
// its title now and its icon, an image by the icon route in
// the preview and a data: URL in an export, where what is drawn is read as words (Markdown, a search)
// its title alone; a target that is not there keeps its words, marked
// (data-doc-gone, the kit draws it gray). Nothing here goes back to the file: the editor keeps what
// the file says beside what is shown (core.mjs ATOM_SOURCE).
//
// Two steps (1a′, src/core/documents/place.mjs): what each page block's link names, resolved by the folder's resolver
// on the runtime's thread (linkTargets, or pageChipTargets as data for another thread, which never rebuilds a
// resolver), then the page drawn of those targets (drawPageChips), the same on any thread.
//
// A page block of a local folder's Gallery document (3e: src/core/documents/references.mjs) is a path from its folder with
// its target's Native ID beside it (data-doc-target), which may lead to another registered folder; its runtime's resolver
// says so (`anyMention`: every page block's link is its to read, not one of the form ../<slug>/doc.html alone) and hands
// what it resolved across folders as the reading's `facts` (title, icon: no file read here). One its
// target cannot be told for sure (copies of one document: candidates) keeps its words, marked data-doc-unsure (the kit
// draws it as it draws one not there; a click on it lists the candidates: src/editor/page/folder-links.mjs).

// What document `target` names (a link's reading, src/core/documents/place.mjs resolveLink) says of itself: { title, icon,
// place } (the reading's facts; a reading of none, a resolver that gives no facts: no title, its words kept); { gone: true }
// for no document there; null for a link that names none.
function documentOf(reading) {
  if (reading.fileId === null) return null;
  if (reading.candidates) return { unsure: true };
  if (reading.facts) return reading.place ? { title: reading.facts.title, icon: reading.facts.icon ?? null, place: reading.place } : { gone: true };
  const other = reading.place;
  if (!other || !fs.existsSync(other.sourcePath)) return { gone: true };
  return { title: null, icon: null, place: other };
}

/**
 * What the page blocks of the document at `place` (of the folder `places` resolves) name, as asked: (href, target) -> null
 * (a link that names no document), { gone: true } (one that is not there), { unsure: true } (one of several that may be
 * meant: 3e's candidates), or { title, icon, place } (what it says of itself), each document read once. `target`: the
 * block's data-doc-target (null: none). On the runtime's thread: it reads the target's files.
 */
export function linkTargets(place, places) {
  needPlace(place, "linkTargets");
  needResolver(places, "linkTargets");
  const documents = new Map(); // a target's file id -> what it says
  const read = new Map(); // a link (and its target) -> its target
  return (href, target = null) => {
    const key = chipKey(href, target);
    if (!read.has(key)) {
      // A resolver with no `anyMention` reads a page block's link of the file form alone (../<slug>/doc.html).
      const reading = places.anyMention || isFileLink(href) ? places.resolveLink(place, href, { target }) : null;
      if (reading && reading.fileId !== null && !documents.has(reading.fileId)) documents.set(reading.fileId, documentOf(reading));
      read.set(key, !reading || reading.fileId === null ? null : documents.get(reading.fileId));
    }
    return read.get(key);
  };
}

/** The key a page block's target is kept under: its link, and its target's Native ID where it names one. */
export const chipKey = (href, target = null) => (target ? `${href}\n${target}` : href);

// The page blocks of `html`: each { href, target, startTag, endTag } of an <a class="doc-link-mention"> with a link.
function mentionsOf(html) {
  const found = [];
  if (!html.includes(MENTION)) return found;
  walk(parseReport(html), (node) => {
    const href = node.tagName === "a" && hasClass(node, MENTION) ? attr(node, "href") : undefined;
    const { startTag, endTag } = node.sourceCodeLocation ?? {};
    if (href && startTag && endTag) found.push({ href, target: attr(node, TARGET_ATTRIBUTE) || null, startTag, endTag });
  });
  return found;
}

/** The links of the page blocks of `html`, each { href, target } once: what a runtime resolves before drawing them (3e). */
export function pageChipLinks(html) {
  const seen = new Map();
  for (const { href, target } of mentionsOf(html)) seen.set(chipKey(href, target), { href, target });
  return [...seen.values()];
}

/**
 * The targets of the page blocks of `html` (the document at `place`'s, of the folder `places` resolves) as data, by their
 * link (chipKey): { [key]: target } (linkTargets' answers). What another thread is handed (the conversion worker's readings:
 * src/transfer/read-view.mjs wholeReadings), resolved here, on the runtime's thread.
 */
export function pageChipTargets(html, { place, places }) {
  const targetOf = linkTargets(place, places);
  return Object.fromEntries(mentionsOf(html).map(({ href, target }) => [chipKey(href, target), targetOf(href, target)]));
}

// An icon's image: where the preview's icon route gives it, in an export a data: URL, or null (for
// words there is none). In its own color, whatever the page's theme, as a glyph on its own has none.
function iconSource(value, place, mode) {
  if (mode === "words" || typeof value !== "string" || !validIcon(value)) return null;
  if (mode === "preview") return iconUrl(value, place.fileId, { tab: true });
  const image = iconImage({ value, place, tab: true });
  return image && `data:${image.type};base64,${image.body.toString("base64")}`;
}

/**
 * `html`, the page of a document, with each page block as `mode` shows it ("preview": icons by
 * the icon route; "export": data: URLs; "words": the title alone, its icon left empty as a file has
 * it, for what reads the page as text). `targetOf(href)`: what each block's link names (linkTargets, on the runtime's
 * thread; on another, a lookup of pageChipTargets' data): an error without it.
 */
export function drawPageChips(html, { targetOf, mode = "export" }) {
  if (typeof targetOf !== "function") throw new Error("drawPageChips needs what the page blocks name (src/render/page-chips.mjs linkTargets): none was given");
  const edits = new Map(); // where an edit starts -> [where it ends, what it puts]: a link the parser reads twice is one tag of the file
  for (const { href, target, startTag, endTag } of mentionsOf(html)) {
    const shown = targetOf(href, target);
    if (shown === null || shown === undefined) continue;
    if (shown.gone) edits.set(startTag.endOffset - 1, [startTag.endOffset - 1, " data-doc-gone"]);
    else if (shown.unsure) edits.set(startTag.endOffset - 1, [startTag.endOffset - 1, " data-doc-unsure"]);
    else if (shown.title) {
      const icon = iconSource(shown.icon, shown.place, mode);
      edits.set(startTag.endOffset, [endTag.startOffset, `${icon ? `<img class="${MENTION_ICON}" src="${escapeAttribute(icon)}" alt="">` : `<span class="${MENTION_ICON}"></span>`}${escapeText(shown.title)}`]);
    }
  }
  return [...edits].sort(([a], [b]) => b - a).reduce((text, [from, [to, put]]) => `${text.slice(0, from)}${put}${text.slice(to)}`, html);
}

/** A lookup of pageChipTargets' data, for drawPageChips on another thread: an error for a link the data does not hold. */
export const targetsOf = (targets) => (href, target = null) => {
  const key = chipKey(href, target);
  if (!targets || !Object.hasOwn(targets, key)) throw new Error(`the page block ${href} was not resolved before (src/render/page-chips.mjs pageChipTargets)`);
  return targets[key];
};

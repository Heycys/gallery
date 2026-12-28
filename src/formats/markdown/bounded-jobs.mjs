import { createHash } from "node:crypto";
import fs from "node:fs";
import { withScans } from "../../editor/source/blocks.mjs";
import { reportUnits, unitsNamed } from "../../editor/source/report-units.mjs";
import { checkAnnotations } from "../../shared/annotations.mjs";
import { forgetCatalog } from "../../shared/component-catalog.mjs";
import { blockIdsOf } from "./block-ids.mjs";
import { markdownFindings, referencesOf } from "./check.mjs";
import { createRawSearch, notePlaces, sourceAnchor } from "./note-places.mjs";
import { parseMarkdown, syntaxOf } from "./parse.mjs";
import { putParagraph } from "./paragraph-put.mjs";
import { editProperties } from "./properties.mjs";
import { keepParted, put } from "./put.mjs";
import { renderView } from "./render.mjs";
import { readPictureCrops, readPictureSides } from "./table-looks.mjs";

// The jobs of the worker a Markdown file is read and written in (./markdown-worker.mjs; ./bounded.mjs starts it and holds each
// job to its time limit: docs/folders.md "A file too costly to read"). Each takes and gives plain data alone, as a message
// carries it: never a tree of the file's (render.mjs `parsed`, a unit's `node`), which stay here.
//   view { text, options, keep, most }              the view (renderView of parseMarkdown), its blocks light (lightView); one
//                                                   whose weight (weightOf, below) is past `most`: { large: { weight,
//                                                   most } } alone, nothing of it kept
//   put { current, before, result, removed, catalog, most }  put.mjs put on the view `before` names ({ text, ids, options,
//                                                   file }: the view kept here that is that text, else one made again of
//                                                   `current` with those ids), `removed` the caller's entries ([id, entry]);
//                                                   answers put's, its view light, and `removed` the entries it set; a file
//                                                   written whose view weighs more than `most` refused ("large"), nothing kept
//   properties { file, op, extra }                  properties.mjs editProperties
//   check { text, options, dialect, most }          gallery check's: { findings (check.mjs markdownFindings), references
//                                                   (referencesOf), headings, blocks (the block ids it names, block-ids.mjs:
//                                                   a vault's `#^id`), large ({ weight, most } past `most`, else null) }
//   headings { text, options }                      the view's headings alone
//   anchors { text, options }                       { headings, blocks }: what another file's `#…` may name (gallery check's)
//   references { text, dialect }                    { bom, references (referencesOf's, each with its `source`: the part of
//                                                   the Markdown it spans), front (its front matter: { kind "yaml" or
//                                                   "toml", start, end } offsets of the text without its BOM, or null),
//                                                   note (the note of a vault's embeds' sides, table-looks.mjs: the last
//                                                   comment of its top level that says any, { start, end } so, or null) }
//   notePlaces { text, options, items, states,       note-places.mjs notePlaces of the notes `items` (a check's: `states` its lost and
//     texts, version }                              ambiguous) on the view of `text` with `options` (the very options its page's
//                                                   view was read with: the one kept here, else made and kept), its map read
//                                                   here alone: the places by id, never the map
//   noteAnchor { text, options, start, end, texts }  note-places.mjs sourceAnchor: a selection of the source as a note's anchor
//   noteCheck { text, options, html, items, keep,   the check of the notes `items` after a write (md-notes-bound): the units of
//     searchAll, version, catalog }                 `html` (the text the page sees; null: the view's own, of `text` with
//                                                   `options` as notePlaces), shared/annotations.mjs checkAnnotations (`keep`
//                                                   ids, `searchAll`) and notePlaces of what it found (`version` the file's):
//                                                   { items, changed, places ([id, place]), waiting ([id]), states ({ id:
//                                                   state }), units and places of those alone the caller reads
//                                                   (report-units.mjs unitsNamed), lines (notePlaces', or null where it failed:
//                                                   each keeps the lines it had) }; a page's units kept for its next check
//   rawPlaces { file, items, window }               the notes of a file shown as its text (md-notes-raw: past 2 MB, too slow or
//                                                   heavy to read; never one that is not UTF-8): file `file` read here a window
//                                                   of `window` bytes at a time (RAW_WINDOW), never held whole nor made a view
//                                                   of, its words looked for by note-places.mjs createRawSearch: { places (by id,
//                                                   rawPlaces's), version (the hash of the bytes read: the document's version, as
//                                                   ../../editor/source/html.mjs hashOf names it), bytes }, or { encoding:
//                                                   true } (a byte that is not UTF-8: none looked for), { missing: true }
// What is read here is kept for the next job (a page's view, then its saves; the view of a text matched again with other ids):
// the parses of the last few texts (MOST_TEXTS, MOST_CHARACTERS of them in all; the last one whatever its size) and a few
// views of each (MOST_VIEWS in all), the one used longest ago going first; a save that wrote its file keeps the file it wrote
// and lets the one before go (its page's view is the new one: a table of 2 MB holds some 600 MB of trees). A job with
// `keep: false` (the search's read of a file) takes what is kept and keeps nothing.

const MOST_TEXTS = 3;
const MOST_CHARACTERS = 3_000_000;
const MOST_VIEWS = 4;
const texts = new Map(); // the text's key (its syntax's and its hash) -> { size, parsed, views: Map(key -> view) }, the one used last last
const hashOf = (text) => createHash("sha256").update(text).digest("base64url");
// A text's key: the syntax it is read in (a vault's ==highlights==, parse.mjs syntaxOf of a view's dialect) and its hash.
const textKey = (text, syntax) => `${syntax?.obsidian ? "obsidian" : ""}:${hashOf(text)}`;
const syntaxOfOptions = (options) => syntaxOf(options?.dialect);
const optionsKey = (options) => hashOf(JSON.stringify(options ?? {}));

function trim() {
  let characters = 0;
  for (const entry of texts.values()) characters += entry.size;
  for (const [hash, entry] of texts) {
    if (texts.size <= 1 || (texts.size <= MOST_TEXTS && characters <= MOST_CHARACTERS)) break;
    texts.delete(hash);
    characters -= entry.size;
  }
  let views = 0;
  for (const entry of texts.values()) views += entry.views.size;
  for (const entry of texts.values()) {
    for (const key of entry.views.keys()) {
      if (views <= MOST_VIEWS) return;
      entry.views.delete(key);
      views--;
    }
  }
}

// The parse of `text` in `syntax` (`parsed`: one made of it already, render.mjs's `parsed` of a view), kept (`keep`) or not.
function entryOf(text, keep, parsed = null, syntax = syntaxOf(null)) {
  const hash = textKey(text, syntax);
  let entry = texts.get(hash);
  if (!entry) {
    entry = { size: text.length, parsed: parsed ?? parseMarkdown(text, syntax), views: new Map() };
    if (!keep) return entry;
  }
  if (keep) {
    texts.delete(hash);
    texts.set(hash, entry);
    trim();
  }
  return entry;
}

function keepView(entry, key, view, keep) {
  if (!keep) return view;
  entry.views.delete(key);
  entry.views.set(key, view);
  trim();
  return view;
}

/** The view of `text` with `options` (renderView's), kept or not: the full one, its trees and all. */
export function fullView(text, options = {}, keep = true) {
  const entry = entryOf(text, keep, null, syntaxOfOptions(options));
  const key = optionsKey(options);
  return entry.views.get(key) ?? keepView(entry, key, renderView(entry.parsed, options), keep);
}

// A text block as the caller reads it: where it is and what kind, never how each character maps (from, to, node, within) nor
// what put writes its words with (marks, atomAt, elements): put runs here.
/** View `view` as a message carries it to the caller: all of it but its blocks' maps (and its trees, never sent). */
export function lightView(view) {
  return { ...view, blocks: view.blocks.map(({ at, end, kind, unit, items, start, stop }) => ({ at, end, kind, unit, items, start, stop })) };
}

// The view `before` names ({ text, ids, options, file }) of file `current`: the one kept that is that text, else made again of
// `current` with those ids (the text the same, by what renderView is: one text, one view), or null when it is another file's.
function beforeOf(current, before) {
  const entry = entryOf(current, true, null, syntaxOfOptions(before.options));
  if (entry.parsed.hash !== before.file?.hash) return null;
  const sameOptions = JSON.stringify(before.options ?? {});
  for (const view of entry.views.values()) if (view.text === before.text && JSON.stringify(view.options ?? {}) === sameOptions) return view;
  const made = renderView(entry.parsed, { ...before.options, ids: before.ids });
  if (made.text !== before.text) return null;
  return keepView(entry, optionsKey({ ...before.options, ids: before.ids }), made, true);
}

let catalogSeen = null;

// The blocks of the caller's catalog (a package installed or taken away since: put's, noteCheck's): read again here, and the
// units read under the catalog before forgotten.
function seeCatalog(catalog) {
  if (catalog === catalogSeen) return;
  if (catalogSeen !== null) forgetCatalog();
  catalogSeen = catalog;
  viewUnits = new WeakMap();
  shownUnits = null;
}

// The units of a page (src/editor/source/report-units.mjs reportUnits), kept for the next check of its notes: of a view kept here
// (its own text), and of the last text given that is not one (the engine's own write shown).
let viewUnits = new WeakMap(); // view -> units
let shownUnits = null; // { doc, html, units }

// The last page of this document closed. The parse can also back views of another document
// with identical contents, or a different set of shadow ids. Retain those live views.
export function releasePage(doc) {
  if (!doc) return false;
  let freed = shownUnits?.doc === doc;
  if (freed) shownUnits = null;
  for (const [hash, entry] of texts) {
    let removed = false;
    for (const [key, view] of entry.views) {
      if (view.options?.doc !== doc) continue;
      entry.views.delete(key);
      removed = true;
    }
    if (removed) freed = true;
    if (removed && !entry.views.size) texts.delete(hash);
  }
  return freed;
}
function unitsOfPage(view, html) {
  if (typeof html !== "string") {
    if (!viewUnits.has(view)) viewUnits.set(view, reportUnits(view.text));
    return viewUnits.get(view);
  }
  if (shownUnits?.html !== html) shownUnits = { doc: view.options?.doc, html, units: reportUnits(html) };
  return shownUnits.units;
}

/**
 * A view's weight on the page made of it (./bounded.mjs pageMost: what the caller's thread makes of a view): its units, its text
 * blocks and a hundredth of its HTML's characters.
 */
export const weightOf = (view) => view.units.length + view.blocks.length + Math.ceil(view.text.length / 100);
// Whether view `view` weighs more than `most` (no number: never): { weight, most }, else null.
const largeOf = (view, most) => {
  const weight = weightOf(view);
  return Number.isFinite(most) && weight > most ? { weight, most } : null;
};

/** The bytes of a file shown as its text read at a time for its notes (rawPlaces). */
export const RAW_WINDOW = 1 << 20;

// The notes `items` of file `file` (a Markdown file shown as its text) looked for in it, a window of its bytes at a time (rawPlaces).
function rawPlacesOf({ file, items = [], window = RAW_WINDOW }) {
  let handle;
  try {
    handle = fs.openSync(file, "r");
  } catch {
    return { missing: true };
  }
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const hash = createHash("sha256");
    const search = createRawSearch(items);
    const buffer = Buffer.allocUnsafe(Math.max(4096, Math.min(window, 16 << 20)));
    let bytes = 0;
    for (;;) {
      const read = fs.readSync(handle, buffer, 0, buffer.length, null);
      if (read === 0) break;
      const chunk = buffer.subarray(0, read);
      bytes += read;
      hash.update(chunk);
      let text;
      try {
        text = decoder.decode(chunk, { stream: true });
      } catch {
        return { encoding: true };
      }
      search.feed(text);
    }
    try {
      search.feed(decoder.decode());
    } catch {
      return { encoding: true };
    }
    const version = hash.digest("hex").slice(0, 16);
    return { places: search.end(version), version, bytes };
  } finally {
    fs.closeSync(handle);
  }
}

export const JOBS = {
  view: ({ text, options, keep = true, most = null, textOnly = false }) => {
    const view = fullView(text, options, keep !== false);
    const large = largeOf(view, most);
    if (!large) return textOnly ? { text: view.text, title: view.title } : lightView(view);
    texts.delete(textKey(text, syntaxOfOptions(options))); // never a page's: no save of it to keep its parse for
    return { large };
  },
  put: ({ current, before, result, removed = [], catalog = null, most = null }) => {
    seeCatalog(catalog);
    if (result === before.text) return { file: current, view: null, changes: [], normalized: [], tier: 0, removed: [] };
    const view = beforeOf(current, before);
    if (!view) return { refused: [{ block: null, unit: null, reason: "stale" }] };
    const store = new Map(removed);
    const set = [];
    // The caller's scan scope does not cross the worker boundary. Share scans of
    // identical HTML during this one synchronous write, including its verification.
    const removedHere = { get: (id) => store.get(id), has: (id) => store.has(id), set: (id, entry) => { store.set(id, entry); set.push([id, entry]); } };
    const out = withScans(() => {
      const typed = current.length >= 32_768 ? putParagraph(current, view, result) : null;
      return typed ? keepParted(removedHere, view, typed) : put(current, view, result, { removed: removedHere });
    });
    if (out.refused) return out;
    // A file written whose page would weigh more than the caller's thread makes (a block pasted that is a table of 60,000
    // rows): not written, the page's view the one it was.
    if (out.view && out.file !== current && largeOf(out.view, most)) return { refused: [{ block: null, unit: null, reason: "large" }] };
    // The view of the file written, kept: the next save's view before (a page's text is this one).
    if (out.view && out.view !== view && out.file !== current) {
      const syntax = syntaxOfOptions(before.options);
      texts.delete(textKey(current, syntax));
      const entry = entryOf(out.file, true, out.view.parsed, syntax);
      keepView(entry, optionsKey({ ...out.view.options, ids: out.view.ids }), out.view, true);
    }
    return { ...out, view: out.view ? lightView(out.view) : null, removed: set };
  },
  properties: ({ file, op, extra }) => editProperties(file, op, extra ?? {}),
  check: ({ text, options, dialect, most = null }) => {
    const entry = entryOf(text, false, null, syntaxOfOptions(options));
    const view = renderView(entry.parsed, options);
    return { findings: markdownFindings(entry.parsed, view), references: referencesOf(entry.parsed, { dialect: dialect ?? {} }), headings: view.headings, blocks: blockIdsOf(view).map((each) => each.id), large: largeOf(view, most) };
  },
  headings: ({ text, options }) => renderView(entryOf(text, false, null, syntaxOfOptions(options)).parsed, options).headings,
  anchors: ({ text, options }) => {
    const view = renderView(entryOf(text, false, null, syntaxOfOptions(options)).parsed, options);
    return { headings: view.headings, blocks: blockIdsOf(view).map((each) => each.id) };
  },
  notePlaces: ({ text, options, items = [], states = null, texts = null, version = "" }) => notePlaces({ view: fullView(text, options), items, states, texts, version }),
  noteAnchor: ({ text, options, start, end, texts = null }) => sourceAnchor({ view: fullView(text, options), start, end, texts }),
  noteCheck: ({ text, options, html = null, items = [], keep = [], searchAll = false, version = "", catalog = null }) => {
    if (catalog !== null) seeCatalog(catalog);
    const view = fullView(text, options);
    const units = unitsOfPage(view, html);
    const result = checkAnnotations(items, units, { keep: new Set(keep), searchAll });
    const states = Object.fromEntries(result.states);
    // The texts the check read of the notes' blocks: a note whose blocks the view reads otherwise is placed whole (as the
    // caller's placesOf was given them, ../../editor/annotations.mjs placedNow).
    const named = new Set(result.items.flatMap((item) => item.anchor.blocks ?? []));
    const texts = Object.fromEntries(units.filter((unit) => unit.id && named.has(unit.id)).map((unit) => [unit.id, unit.text]));
    let lines = null;
    try {
      lines = result.items.length ? notePlaces({ view, items: result.items, states, texts, version }) : {};
    } catch {
      lines = null;
    }
    const read = unitsNamed(units, result);
    return { items: result.items, changed: result.changed, places: [...read.places], waiting: [...result.waiting], states, units: read.units, lines };
  },
  rawPlaces: (args) => rawPlacesOf(args),
  references: ({ text, dialect, html = false, spaced = false }) => {
    const { parsed } = entryOf(text, false, null, syntaxOf(dialect));
    const head = parsed.tree.children[0];
    const front = head?.position && (head.type === "yaml" || head.type === "toml") ? { kind: head.type, start: head.position.start.offset, end: head.position.end.offset } : null;
    let note = null;
    // (A vault's note of its embeds' sides; since 052-md-image any file's note of its pictures' crops: their lines follow a move.)
    for (const node of parsed.tree.children) if (node.type === "html" && node.position && node.value.startsWith("<!--") && ((dialect?.obsidian && readPictureSides(node.value)) || readPictureCrops(node.value))) note = { start: node.position.start.offset, end: node.position.end.offset };
    return { bom: parsed.bom, references: referencesOf(parsed, { dialect: dialect ?? {}, html, spaced }).map((reference) => ({ ...reference, source: parsed.md.slice(reference.start, reference.end) })), front, note };
  },
};

/** What is kept here forgotten (a test's). */
export const forgetKept = () => texts.clear();

import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { frontDiff, frontHidden, linkModel } from "../shared/front-matter.mjs";
import { diffRows, frameOf, hashOf, learn, shownSource } from "./source.mjs";
import { scan } from "./source/blocks.mjs";
import { fileLines } from "./source/lines.mjs";
import { rematch, unitFacts } from "./source/rematch.mjs";
import { halfWritten } from "./source/whole.mjs";
import { mappedView } from "./source/in-place/map.mjs";
import { inPlacePut } from "./source/in-place/put.mjs";
import { isNewDocument } from "./source/changes.mjs";
import { MARKDOWN_REFS, withRefs } from "../shared/document-refs.mjs";

// The seam between the edit service and what its documents are written in (stage P2a-1 of the local-folders work, 3.5;
// docs/editor.md "Formats"): the service commits on a document's
// view as ever (commitEdits on the text its pages see), and its format says what that view is of the file and how the
// engine's result goes back into the file; its store says where a document's file is and writes it.
//
// A format: { id, extension (its recent versions' files), view(source, slug, { file }) -> { text, changes } (the text its
// pages see, what naturalizing made of it; `file`: the text is the document's file as read now), kept(slug) (a promise:
// what the views of its file need kept is, before its pages are told: a Markdown document's shadow ids), guessed(slug,
// text) (the ids its page's map names as matched by their words alone: rematch.mjs), externalSeesIds (whether someone
// else writing the file sees its block ids: false for Markdown's shadow ids, the revert check's revertedUnits), alikeWords(a,
// b) (whether two texts of a block are the same as the file holds them: the revert check's, Markdown's ignoring what
// it cannot keep; none: the very same),
// put(current, before, text, slug, { removed, step }) -> a promise of { file, view: { text }, same } (`same`:
// nothing to write) or { refused: [{ block, unit, reason }] } (`step(run)`: the caller's around each synchronous step of it, a
// Markdown file's put answered by its worker between two), receipt(answer, text) (a commit's answer following the
// text `put` wrote: `text` its view), halfWritten(source) (settle.mjs's signs), shows(slug, file, text) (what its pages
// see of `file` from now on: the service writes it, or a commit found it says it already), review (a format whose baseline is
// its file's own text: changes.mjs `source`, stage P3b), outside (someone else's write is 外部修改 to its page and the workbench: a
// local folder's), and what of the service it has besides: reviews (the Agent's changes under
// review, changes.mjs), revert (撤回 of them), header (its title and icon in its file: the workbench renames it and
// changes its icon there), handIn (the export's), components (the packages' blocks in its menus), notes (批注), noteKind (what its
// 批注 take of it besides, a Markdown file's: their kind, searchAll, the lines of each: markdownFormat's), profile (what its page's
// edit map says: null, or "markdown" for the page's Markdown profile, stage P2b's).
// A store (a folder's: src/server/folder-store.mjs, by the folder runtime): { valid(slug), fileOf(slug), idOf(file),
// isSource(file), bornOf(slug) (ms, a time the document is known to have been made at: changes.mjs tells a document made
// again under its id by it), read(file) (its text, null for none, or one not read), write(file, text, { expect }),
// folderOf(slug) (where its own files are) }.

// The changes naturalize listed of a file (`changes`: { line, rule, … }, lines of `file`) that a write's splices rewrote
// (`splices`: [{ start, end }] of `file`): each whose line is one a splice's range touches (the in-place put's design,
// 8.3: what the reader's edit wrote of the Agent's natural HTML as the kit's markup).
export function rewroteOf(file, changes, splices) {
  if (!changes?.length || !splices?.length) return [];
  const starts = [0];
  for (let at = file.indexOf("\n"); at >= 0; at = file.indexOf("\n", at + 1)) starts.push(at + 1);
  const lineOf = (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  const spans = splices.map(({ start, end }) => [lineOf(start), lineOf(Math.max(start, end - 1))]);
  return changes.filter((change) => spans.some(([from, to]) => change.line >= from && change.line <= to));
}

/**
 * Gallery's own documents, written in HTML: the view its natural HTML made the kit's in memory (shownSource, the kit's
 * tags then needed added by `finish`), the last few kept by their text (a report read again is not parsed again for
 * it: 2.5 ms on a big one). A commit's text is written back in place (src/editor/source/in-place/put.mjs inPlacePut, 6.7 of
 * the unified-folders work): only the hunks the commit changed spliced into the file, each the kit's
 * markup the engine wrote, every byte it did not touch the file's own; checked that the new file's view is the text the
 * whole put would have written (`finish`ed: the kit's tags its blocks need), so that a commit's answer, its version and
 * its frame are those of that text, as before. What it cannot write so is refused (`refused`, reason "html": the
 * service writes the rest and holds those units on a card), never written whole behind the reader's back (nothing asks
 * for the whole view). The view of the file a write made (its check's) is kept
 * as the next one's. A commit's answer is given the version and the frame of what was written, the rest as the engine
 * said (learn() would work its file facts out of the finished text: where a reference stands, `keep.at`, would move
 * with the tags). The review (`review`: changes.mjs `source`, 8.2 of the design) keeps its baseline as the file's own
 * text, a reader's commit put into it in place too, so that 撤回 writes the file as it was with the reader's edits.
 * `header`: its title and icon are in its file alone (no doc.json since 0.5.0: a Gallery document is one .html), which the
 * workbench's rename and icon change there. `stamp`, `accepts`, `interpretation`: a folder's Gallery HTML's (src/server/folder-runtime.mjs).
 * `properties`: its properties in its head (docs/folders.md "The properties"; src/formats/gallery-html/property-table.mjs, the
 * folder runtime's: { edit(text, op, { trusted }) (editGalleryProperties), bar(text) (galleryPropertiesBar), retitled(text, title)
 * (retitledProperties) }): the property table's changes written there alone (`properties`, the edit service's handleProperties,
 * as a Markdown file's front matter's), the bar its pages draw again (`bar`), a review's baseline taking the reader's change
 * (`review.properties`), and the big title renamed by a commit or the workbench carried into its properties' title (`retitled`).
 * `dialectOf(slug)`: the folder's Markdown dialect as its page's edit map says it ({ obsidian }), whose callouts its copies
 * as Markdown write (Obsidian's `[!warning]` in a vault, else GitHub's `[!WARNING]`, `[!callout]`: src/editor/page/profile.mjs
 * quoteFamily; until 0.5.2 the types its quotes' 类型 listed too).
 */
export function htmlFormat({ finish = (text) => text, header = true, stamp = null, accepts = null, interpretation = null, refsOf = null, carry = null, properties = null, dialectOf = null } = {}) {
  const shownTexts = new Map(); // source -> { text, changes }
  const maps = new Map(); // source -> mappedView's, the last few (a commit's: put)
  const view = (source) => {
    const known = shownTexts.get(source);
    if (known) return known;
    const made = shownSource(source, { finish });
    shownTexts.set(source, made);
    while (shownTexts.size > 8) shownTexts.delete(shownTexts.keys().next().value);
    return made;
  };
  const keepView = (source, made) => {
    shownTexts.set(source, made);
    while (shownTexts.size > 8) shownTexts.delete(shownTexts.keys().next().value);
  };
  const mapOf = (source) => {
    let map = maps.get(source);
    if (!map) {
      map = mappedView(source, { finish });
      maps.set(source, map);
      while (maps.size > 4) maps.delete(maps.keys().next().value);
    }
    return map;
  };
  // `text` (a commit's result on `before`, the view of `current`) written into `current` in place: { file, view, same,
  // rewrote, splices } or { refused }.
  const put = (current, before, text) => {
    if (text === before.text) return { file: current, view: { text: before.text }, same: true, rewrote: [], splices: [] };
    const out = inPlacePut(current, before, text, { finish, mapped: current === before.text ? null : mapOf(current) });
    if (out.refused) return out;
    if (!out.same) keepView(out.file, out.view);
    return { file: out.file, view: { text: out.view.text }, same: out.same, rewrote: rewroteOf(current, before.changes, out.splices), splices: out.splices, steps: out.steps };
  };
  const review = {
    ids: () => [],
    view: (text) => ({ text: view(text).text }),
    // The baseline's file whose view is `next` (a commit of the reader's replayed on its view): written in place, as the
    // commit was; null when it cannot be (the baseline kept as it was).
    rebase(text, ids, next) {
      const out = put(text, view(text), next);
      return out.refused ? null : { text: out.file, ids: [] };
    },
    refile: (text, ids, file) => ({ text: file, ids: [] }),
    // A change of the property table written into a baseline's properties (`change` { from, to }: the answer's `front`), three
    // ways (a restore, trusted: whatever its hash), so that 撤回 never takes the reader's change out with the Agent's; null where
    // it cannot be (the baseline as it was: untaken, 撤回 refused).
    ...(properties ? {
      properties(text, change) {
        if (typeof change?.from !== "string" || typeof change?.to !== "string") return null;
        try {
          const out = properties.edit(text, { op: "restore", from: change.from, to: change.to }, { trusted: true });
          return out.refused ? null : out.file;
        } catch {
          return null;
        }
      },
    } : {}),
    // Ids, white space and natural HTML's writing are no change under review (diffRows: by blocks), nothing else shows nowhere.
    beyond: () => ({ hidden: false, front: null }),
    isNew: (text) => isNewDocument(view(text).text),
    lines: (base, now) => fileLines(base, now),
    files: { seen: "seen.html", base: "base.html", ids: "base.ids.json", state: "state.json" },
  };
  return {
    id: "html",
    extension: ".html",
    view,
    put,
    receipt: (answer, text) => ({ ...answer, version: hashOf(text), frame: frameOf(text) }),
    halfWritten,
    shows() {},
    review,
    refusedReason: "html",
    // A folder's Gallery HTML (2a): its head stamped at a real edit (`stamp`: its Native ID, main's data-doc-id the head's), the
    // file still of the format its page edits (`accepts`), the interpretation its units plan carries (`interpretation`).
    ...(stamp ? { stamp } : {}), ...(accepts ? { accepts } : {}), ...(interpretation ? { interpretation } : {}),
    // What its references may name (`refsOf(slug)`: shared/document-refs.mjs's tests of its place's rule; none: no test).
    ...(refsOf ? { refsOf } : {}),
    // What a text written over the file keeps of the file's own identity (`carry(current, next)`: a version restored or a baseline
    // reverted to from before its Native ID was given takes it, and its declaration; a folder's Gallery document's).
    ...(carry ? { carry } : {}),
    // Its properties (`properties` above): a change of the property table (`op`: the page's, with the hash of the front matter it
    // drew from) written into the head's script alone, every other byte of the file as it was (nothing of its blocks: no id kept
    // or made, its pages taking the write in as one that changed none of them, its frame the same: src/editor/source/units.mjs
    // propertiesSpans). Returns { file, same, front, answer: { bar, hash, change, made, front } } (the Markdown format's shape) or
    // { refused }. `bar(source)`: the bar its pages draw of `source`. `retitled(text, title)`: `text` (a view a commit made, or the
    // workbench's rename) with its properties' title following the big title (`title`: { from, to }).
    ...(properties ? {
      async properties(current, slug, op) {
        const out = properties.edit(current, op);
        if (out.refused) return out;
        const answer = { bar: properties.bar(out.file), hash: out.model.hash, change: out.change, made: out.made, front: out.front };
        return out.file === current ? { file: current, same: true, front: out.front, answer } : { file: out.file, same: false, front: out.front, answer };
      },
      bar: (source) => properties.bar(source),
      retitled: (text, title) => properties.retitled(text, title),
    } : {}),
    // The folder's dialect its page's edit map says (the service's `dialect`: a vault's quotes list Obsidian's types).
    ...(dialectOf ? { dialectOf } : {}),
    reviews: true, revert: true, header, handIn: true, components: true, notes: true, profile: null, externalSeesIds: true,
  };
}

const KEPT_IDS = 8; // the versions of a document's shadow ids kept, the newest last
const TAKEN_OUT = 2000; // the units taken out of a document noted at most (markdownFormat `takenOut`), the latest kept
export const HALF_LIMIT = 10000; // ms a Markdown file is held half written at most (markdownSigns)
/** The most views of a Markdown format kept (the last used last), and the most bytes of the heap they hold, as weightOf says (keptViews). */
export const KEPT_VIEWS = 16;
export const KEPT_VIEW_BYTES = 384 * 1024 * 1024;
/** The bytes of the heap a view holds a character of its page's text and of its Markdown at least (weightOf: what N1 counted them at alone). */
export const VIEW_BYTES_A_CHARACTER = 28;
/**
 * What a view holds of the heap by its parts (weightOf), each counted at no less than it held (md-agent-save, 2026-12-12: 19
 * shapes of 145 KB to 1.4 MB, gc()'d heap): a character of its text and Markdown (VIEW_BYTES_A_STRING_CHARACTER: a string's
 * of two bytes a character), a unit and a block of it (the objects the worker sends of them: ids, types, offsets); with its
 * parse (render.mjs `parsed`, a view of an adapter in this thread: the tests'), a node of its tree (mdast, its position
 * objects; VIEW_BYTES_A_NODE) and a character its nodes hold (VIEW_BYTES_A_TREE_CHARACTER); and its units' facts once
 * matched (rematch.mjs unitFacts, kept with it: VIEW_BYTES_A_FACT each and their words' characters, keptViews `grow`).
 */
export const VIEW_BYTES_A_STRING_CHARACTER = 2;
export const VIEW_BYTES_A_UNIT = 384;
export const VIEW_BYTES_A_BLOCK = 192;
export const VIEW_BYTES_A_NODE = 800;
export const VIEW_BYTES_A_TREE_CHARACTER = 48;
export const VIEW_BYTES_A_FACT = 320;

/**
 * The views a Markdown format keeps, by key (its `views`): KEPT_VIEWS at most and KEPT_VIEW_BYTES of the heap (a view's
 * weight, `weightOf`), the one used longest ago going first, the one set last kept whatever it weighs (a file larger than
 * all of it is read once a step, not once a request). A view holds about 28 bytes of the heap a character of its text and
 * its Markdown (2026-12-12: 13 MB of a file of 145 KB, 36 MB of 423 KB, 117 MB of 1.4 MB, the same before its parse was kept
 * with it: its units' nodes hold the tree), so that sixteen views of a file of 1.4 MB held 1.9 GB: a large file's views are
 * kept three at a time, small ones sixteen. A view of a parse of many nodes and few characters (a table of short cells:
 * 147 MB of a file of 400 KB, counted 39 MB by its characters) is counted by its tree too, and the facts its units are
 * matched by once they are (`grow`), so that what they hold stays under `maxBytes` (md-agent-save; weightOf).
 */
export function keptViews({ max = KEPT_VIEWS, maxBytes = KEPT_VIEW_BYTES } = {}) {
  const kept = new Map(); // key -> { view, weight }
  const grown = new WeakMap(); // a view -> the bytes `grow` added to it
  let held = 0;
  const evict = () => {
    while ((kept.size > max || held > maxBytes) && kept.size > 1) drop(kept.keys().next().value);
  };
  const drop = (key) => {
    const entry = kept.get(key);
    if (!entry) return;
    held -= entry.weight;
    kept.delete(key);
  };
  return {
    get(key) {
      const entry = kept.get(key);
      if (!entry) return undefined;
      kept.delete(key); // now the one used last
      kept.set(key, entry);
      return entry.view;
    },
    set(key, view) {
      drop(key);
      const extra = grown.get(view) ?? 0;
      const weight = weightOf(view, extra);
      kept.set(key, { view, weight });
      held += weight;
      evict();
    },
    /**
     * View `view` holds `bytes` more of the heap from now on (what is kept with it: its units' facts, editor/formats.mjs), counted
     * wherever it is kept and when it is kept again; the oldest let go while it is over.
     */
    grow(view, bytes) {
      if (!view || typeof view !== "object" || !(bytes > 0)) return;
      const extra = (grown.get(view) ?? 0) + bytes;
      grown.set(view, extra);
      for (const entry of kept.values()) {
        if (entry.view !== view) continue;
        const weight = weightOf(view, extra);
        held += weight - entry.weight;
        entry.weight = weight;
      }
      evict();
    },
    delete: drop,
    keys: () => kept.keys(),
    get size() {
      return kept.size;
    },
    get bytes() {
      return held;
    },
  };
}
/**
 * What a view holds of the heap (keptViews), `extra` bytes kept with it besides: no less than VIEW_BYTES_A_CHARACTER a
 * character of its page's text and of its Markdown (N1's count, by which the views of a worker, light, are counted several times
 * what they hold), nor than its parts (VIEW_BYTES_A_*: its strings, units, blocks, the tree of its parse when it has one, and
 * `extra`), by which a view of a parse of many nodes is counted at what it holds (md-agent-save).
 */
export const weightOf = (view, extra = 0) => {
  const characters = (typeof view?.text === "string" ? view.text.length : 0) + (typeof view?.md === "string" ? view.md.length : 0);
  const parts = VIEW_BYTES_A_STRING_CHARACTER * characters + VIEW_BYTES_A_UNIT * (Array.isArray(view?.units) ? view.units.length : 0) + VIEW_BYTES_A_BLOCK * (Array.isArray(view?.blocks) ? view.blocks.length : 0) + treeWeight(view?.parsed) + extra;
  return Math.max(VIEW_BYTES_A_CHARACTER * characters, parts);
};
const treeWeights = new WeakMap(); // a parse -> its tree's weight, once weighed
const TREE_STRINGS = ["value", "url", "title", "alt", "lang", "meta", "label", "identifier"];
// The bytes a parse's tree (render.mjs `parsed`: mdast) holds: VIEW_BYTES_A_NODE a node, VIEW_BYTES_A_TREE_CHARACTER a character
// of its nodes' strings; none for no parse.
function treeWeight(parsed) {
  if (!parsed || typeof parsed !== "object" || !parsed.tree) return 0;
  const known = treeWeights.get(parsed);
  if (known !== undefined) return known;
  let nodes = 0;
  let characters = 0;
  const stack = [parsed.tree];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    nodes += 1;
    for (const key of TREE_STRINGS) if (typeof node[key] === "string") characters += node[key].length;
    const children = node.children;
    if (Array.isArray(children)) for (let at = 0; at < children.length; at++) stack.push(children[at]);
  }
  const weight = VIEW_BYTES_A_NODE * nodes + VIEW_BYTES_A_TREE_CHARACTER * characters;
  treeWeights.set(parsed, weight);
  return weight;
}
/** The bytes facts `facts` (rematch.mjs unitFacts) hold: VIEW_BYTES_A_FACT each, and their strings' characters. */
export const factsWeight = (facts) => {
  let characters = 0;
  for (const fact of facts) characters += (fact.words?.length ?? 0) + (fact.full?.length ?? 0) + (fact.own?.length ?? 0) + (fact.id?.length ?? 0);
  return VIEW_BYTES_A_FACT * facts.length + VIEW_BYTES_A_STRING_CHARACTER * characters;
};

// Whether a view (renderView's: its `options`) was made with the options a document's views are made with now (`options`:
// optionsOf's): its id, its file's name, the page's language and the dialect as the view reads it. A view of no options (a
// test's own adapter) is taken as it is.
const sameOptions = (view, options) => {
  if (!view?.options || !options) return true;
  const of = (each) => JSON.stringify([each.doc ?? "", each.name ?? "", each.lang ?? "zh-CN", Boolean(each.dialect?.wikilinks), Boolean(each.dialect?.breaks), Boolean(each.dialect?.obsidian)]);
  return of(view.options) === of(options);
};

/**
 * The signs of a Markdown file half written (3.7 of the plan; settle.mjs holds a file by them): emptied (`empty`: a
 * writer truncates the file, then writes it; held while the file taken before held something, `changed`: never a file
 * empty as it is first taken, a new document Gallery's 新建 made), and a code fence left
 * open (`fence`: its opening's character, held while the file taken before had none open), each HALF_LIMIT at most from
 * the write that made it so (an empty file and an open fence are what CommonMark reads all the same: the file is its
 * writer's then, as it is). Anything else half written is the quiet time's (settle.mjs QUIET).
 */
export function markdownSigns(source) {
  const text = typeof source === "string" ? source.replace(/^﻿/, "") : "";
  if (text === "") return [{ key: "empty", tag: "", limit: HALF_LIMIT, changed: true }];
  let open = null; // { mark, length } of the fence open
  for (const line of text.split(/\r\n|\n|\r/)) {
    // A fence's line, in a quote or a list item too (their marks and indentation before it).
    const fence = /^(?:[ \t]*>)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) continue;
    const [, run, rest] = fence;
    if (!open) {
      if (run[0] === "`" && rest.includes("`")) continue; // inline code, no fence
      open = { mark: run[0], length: run.length };
    } else if (run[0] === open.mark && run.length >= open.length && rest.trim() === "") open = null;
  }
  return open ? [{ key: "fence", tag: open.mark.repeat(3), limit: HALF_LIMIT }] : [];
}

/**
 * A local folder's Markdown documents (3.4, 3.5 of the plan). `adapter`: the format's own functions (src/formats/
 * markdown/, loaded by the folder's runtime: the editor imports none of them), { view(file, options) (renderView's),
 * render(parsed, options) (renderView itself, optional: a view made again of another view's parse, its `parsed`),
 * put(current, before, text, options) (put.mjs: { file, view, normalized, … } or { refused }), normalForm(html, { trim })
 * (inline.mjs: a text block's words as the page writes them), properties(file, op) (properties.mjs editProperties: the
 * front matter's property table, stage P2d) }. `optionsOf(slug)`: its view's options (the document's
 * id, its file's name, the page's language, the folder's dialect), null for none. `idsFileOf(slug)`: the file each document's
 * shadow ids are kept in (a local folder's: documents/<file id>/ids/versions.json, the DocumentStateStore's), else
 * `idsDirectory`'s <ids>/<slug>.json; `write(file, text)`: the store's (it is in Gallery's data folder).
 *
 * The view is the adapter's, its units given the ids the table keeps for that very text (by its hash: the last
 * KEPT_IDS versions of each document). A text the table has none for: the ids of the newest version's units matched to
 * its units (source/rematch.mjs: someone else wrote the file, and every block they left as it was, or changed a little,
 * keeps its id, so that a page open on it takes the write in where it stands), a unit a version before took out put back
 * as it was its id from then (`revived`: a section moved in two edits, the file read between them), the rest worked out of
 * the document, the text and their order (P0's shadowIds: the same text, the same ids, whoever renders it); with no newest version to
 * match (a document first opened, a table lost), all of them worked out so. A text of the file's (`file`: the service
 * read it as the file, its pages see it) so given ids is the newest version from then on, kept in the table before its
 * pages are told of it (`kept(slug)`, which the service's read awaits); the newest keeps its Markdown (`source`), which
 * the next is matched to, and the ids matched by their words alone (`guessed`), which the page's map says (`guessed()`).
 * Any other text (a version of the history, what a revert would write) is matched to the newest the same way and
 * kept nowhere. A commit's write keeps the ids of the view the write made, the newest, before the file is written (the
 * announcement of the file then renders it with them, never with ids of its own), and that view itself among the views
 * kept (the file's view, which the announcement and the next commit read without parsing the file again). The views are
 * kept by their bytes as well as their number (keptViews), each taken as it is only while the document's options are
 * the ones it was made with.
 * What the page puts in the words that the Markdown cannot keep (the spaces beside inline code and formulas, the
 * spaces at a text block's edges: inline.mjs normalForm) is no change of the file's: the text its pages see of the
 * file the service wrote last is that view with those blocks as the engine made them (`wrote`), so that what the page
 * holds is what the file says, as long as the file is that one; any other text of the file, its own view. A commit's
 * answer then follows that text (learn(): a block the file holds otherwise, merged, with its words).
 */
// Where a place of a view's Markdown (`start`: an offset of its text without the BOM) stands after `splices` of the file
// `file` ([{ start, end, after }], offsets of the file, its BOM counted): moved by what each splice that ends before it grew by.
// Words put in right where it starts (an insertion there: typed at a block's start) went before it as far as this says; its `into`
// says where it stands if they went into it instead (that insertion not counted), null where none was put in there.
function placeAfter(file, splices) {
  const bom = file.startsWith("﻿") ? 1 : 0;
  const sorted = [...splices].sort((a, b) => a.start - b.start);
  const atStart = (splice, start) => splice.start === splice.end && splice.end === start + bom && splice.after.length > 0;
  const moved = (start, into = false) => {
    let at = start;
    for (const splice of sorted) if (splice.end <= start + bom && !(into && atStart(splice, start))) at += splice.after.length - (splice.end - splice.start);
    return at;
  };
  const place = (start) => moved(start);
  place.into = (start) => (sorted.some((splice) => atStart(splice, start)) ? moved(start, true) : null);
  return place;
}

// The ids units of view `fresh` take from those of view `before` by where they stand (`moved`: a place of before's as it stands
// after the change): each the id of a unit of its own type that stood where it starts (`idOf(unit, ordinal)`: that unit's id), none
// twice, else null (a new id). By place and type both: a list and its first item start at one place, and keyed by the place alone the
// item's entry took the list's (B3: every list's id lost to a write of the source, of a link's address, of the property table). Of
// several of one type at one place, the one that started furthest on (where it stood before the change), never the first or the last
// as the view lists them. A place of the new text is where at most one character of the old one still stands; a unit whose first
// character a splice took out (cut, or written over) is moved by the splices before it alone, to where that splice begins or within
// what it put in, and so can share a place only with a unit that started at or after the splice's end, moved back onto it: of the
// two, the one that started later is the one whose first character is still there (a block cut up to the next one's start, a
// paragraph with its blank line, a list's first item, a footnote's definition: the next one moved to where it stood, its own id
// with it), the earlier ones' starts taken out. (Units of one type that start at one character, one nested in another of its type at
// its first character, would tie; the Markdown adapter makes none, and they go in the order the two views list them.) By their
// order in the view it was wrong one way or the other: a view lists a footnote's definitions in their numbers' order (the area at
// the page's end, render.mjs area()), not the file's, so that the first went wrong where the order is the file's (the review of B3:
// the cut paragraph's id given to the next one, its own lost, a page of the document open meanwhile its next commit there refused as
// "missing") and the last where it is not (its recheck: definition b cited first, a written first and cut, b and its paragraph
// given a's ids). Words put in right where a unit starts (`moved.into`, placeAfter: typed at a block's start) are its own or a
// block's before it, as the new view says: a unit of its type where they end takes its id first; else, once every unit of the new
// view has taken what stood where it starts, one of its type where they begin (the same recheck: the paragraph a new id, its own lost).
function idsByPlace(before, fresh, moved, idOf) {
  const at = new Map();
  const into = new Map(); // where words put in at a unit's start begin -> that unit's entry (taken there only by what is left)
  const add = (map, key, entry) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  };
  before.units.forEach((unit, ordinal) => {
    const entry = { type: unit.type, start: unit.start, id: idOf(unit, ordinal), taken: false };
    add(at, moved(unit.start), entry);
    const other = moved.into?.(unit.start) ?? null;
    if (other !== null) add(into, other, entry);
  });
  const take = (here, unit) => {
    let found = null;
    for (const each of here ?? []) if (!each.taken && each.type === unit.type && (!found || each.start > found.start)) found = each;
    if (!found) return null;
    found.taken = true;
    return found.id;
  };
  const given = fresh.units.map((unit) => take(at.get(unit.start), unit));
  return given.map((id, ordinal) => id ?? take(into.get(fresh.units[ordinal].start), fresh.units[ordinal]));
}

// Which units a text's ids in a table are of, said with them (0.5.5: titled callouts, folds, containers of colons and of an indentation, and formulas in every
// spelling as blocks of their own); a table's entry without it: an earlier version's, whose units another number of the same text's may be.
const READING = 3;

export function markdownFormat({ adapter, optionsOf, idsDirectory = null, idsFileOf = null, write, log = null }) {
  // slug -> [{ hash, ids, read (READING), was? (those an earlier version had kept of it, hashed), guessed?, source? }], the newest last (it alone with its source)
  const tables = new Map();
  const shownAs = new Map(); // slug -> { file, text }: the file the service wrote last, and the text its pages see of it
  const views = keptViews(); // "<slug> <hash>" (a text the table has) or "<slug> <hash> <newest's hash>" -> the adapter's view, the last few (by their bytes too)
  const saving = new Map(); // slug -> its table's last write (failures said, never thrown: `kept`)
  const facts = new WeakMap(); // an adapter's view -> its units' facts (rematch.mjs unitFacts)
  // slug -> { stamp, units }: the units someone else's writes of the file took out (never the service's own: the reader's), noted
  // as each became the newest (noteTakenOut), until the newest has them again (`backIn`), for a text that puts one back as it
  // was (`revived`); in memory alone (a server started again matches as before).
  const takenOut = new Map();
  // slug -> { hash, list, shown }: a write whose ids were kept before the file was written (put, properties, resplice), not
  // yet known made (the service's `written`, told the moment the file is in place: the DocumentService's `landed`), with the
  // table and what its pages saw of the file as they were before it. Its text is no version of the file's until then: what
  // someone else writes meanwhile is matched to the one before it, and a text read as the file meanwhile (the file as it was
  // before the write lands, or one its write will be refused over) settles nothing; the write's outcome does, as a whole
  // (`land`: its text the newest; `drop`: the table, its views and what its pages see as they were before it).
  const ahead = new Map();
  const hold = (slug, hash, source) => {
    // One held before and never told (its caller failed before its write was tried): not written.
    const stale = ahead.get(slug);
    if (stale) drop(slug, stale);
    const held = { hash, source, list: table(slug), shown: shownAs.get(slug) };
    ahead.set(slug, held);
    return held;
  };
  // Held write `held` of document `slug` made: its text the newest (its Markdown the reference of the next), nothing else.
  const land = (slug, held) => {
    if (ahead.get(slug) !== held) return;
    ahead.delete(slug);
    const entry = table(slug).find((each) => each.hash === held.hash);
    if (entry && newest(slug, entry, held.source)) persist(slug).catch(() => {}); // (said by `kept`'s own catch)
  };
  // Held write `held` of document `slug` not made (refused, failed, never tried): the table and what its pages see of the file
  // as they were before it, and no view of its text left with the ids it gave (S2-10a: a text the table had before, written
  // back with blocks made anew, read with its own ids again), nor any matched to it.
  const drop = (slug, held) => {
    if (ahead.get(slug) !== held) return;
    ahead.delete(slug);
    tables.set(slug, held.list);
    for (const key of [...views.keys()]) {
      const [owner, hash, reference] = key.split(" ");
      if (owner === slug && (hash === held.hash || reference === held.hash)) views.delete(key);
    }
    if (held.shown) shownAs.set(slug, held.shown);
    else shownAs.delete(slug);
    persist(slug).catch(() => {}); // (said by `kept`'s own catch)
  };
  // The write of document `slug` being made (`run()`: the adapter's put, whose answer comes back from the worker while this
  // thread serves the rest, putLater; md-async-put, 2026-12-16): in flight as a held write is (`ahead`), its text none yet, so
  // that what someone else wrote, read as the file meanwhile, settles nothing (matched to the newest as it was, kept nowhere)
  // as while a write lands, and the write's outcome then held (`hold`) as ever: a server that waited on the worker (put) read
  // nothing meanwhile at all (a text of theirs taken the newest meanwhile, and the write refused over it, would have left what
  // it noted taken out, `takenOut`, let go by the write's own newest). One held before and never told: not written (as hold).
  // `then(answer)` in the same synchronous step as the flight's end (no turn between for a read to settle in).
  const writing = async (slug, run, then) => {
    const stale = ahead.get(slug);
    if (stale) drop(slug, stale);
    const flight = { hash: null, source: null, list: table(slug), shown: shownAs.get(slug) };
    ahead.set(slug, flight);
    const over = () => {
      if (ahead.get(slug) === flight) ahead.delete(slug);
    };
    let answer;
    try {
      answer = await run();
    } catch (error) {
      over();
      throw error;
    }
    over();
    return then(answer);
  };
  // `work()` (what a write keeps after `hold`: its table's write, what its pages see) with what it held dropped if it throws
  // (S2-10b: its table's write failing, the disk full, left the text never written the newest, in memory alone).
  const holding = async (slug, held, work) => {
    try {
      return await work();
    } catch (error) {
      drop(slug, held);
      throw error;
    }
  };
  const tableFile = idsFileOf ?? ((slug) => path.join(idsDirectory, `${slug}.json`));
  // Its table, read once (a few versions of a few hundred ids: read as the file is, before its view).
  function table(slug) {
    if (tables.has(slug)) return tables.get(slug);
    let kept = [];
    try {
      const stored = JSON.parse(readFileSync(tableFile(slug), "utf8"));
      if (Array.isArray(stored?.versions)) kept = stored.versions.filter((entry) => typeof entry?.hash === "string" && Array.isArray(entry.ids));
    } catch {}
    tables.set(slug, kept);
    return kept;
  }
  // Its table written, after any write of it before (each writes the table as it is then). Resolves once written;
  // rejects as the write does (the commit's write waits for it: put); `kept(slug)` never rejects.
  const persist = (slug) => {
    const run = (saving.get(slug) ?? Promise.resolve()).catch(() => {}).then(async () => {
      await fs.mkdir(path.dirname(tableFile(slug)), { recursive: true });
      await write(tableFile(slug), `${JSON.stringify({ version: 1, versions: table(slug) })}\n`);
    });
    saving.set(slug, run.catch((error) => log?.(`${slug}: its shadow ids not kept (${error.message})`)));
    return run;
  };
  // `entry` (of the file's text `source`) the newest version: the last of the table, its source kept (the one before
  // keeps its ids alone). Written when that changed. `theirs`: a text read as the file, someone else's write (viewOf), whose
  // units the newest before it had and it has not are noted taken out (`revived`); the service's own writes (put, properties,
  // resplice, and `land` of those) note nothing: a block the reader's commit took out is the reader's deletion, which their
  // page's undo puts back by its id (C3b's second review: an old copy writing it back took that id too, the undo then made two
  // blocks of one id, the page waiting for good). A unit noted that stands again in the newest is no longer noted: taken out
  // again by the reader, it is not put back by its id.
  const newest = (slug, entry, source, { theirs = false } = {}) => {
    const list = table(slug);
    if (list.at(-1) === entry && entry.source === source) return false;
    backIn(slug, entry);
    if (theirs && list.length && list.at(-1).hash !== entry.hash) noteTakenOut(slug, list.at(-1), entry);
    const rest = list.filter((each) => each !== entry && each.hash !== entry.hash).map(({ source: _, ...each }) => each);
    rest.push({ ...entry, source });
    while (rest.length > KEPT_IDS) rest.shift();
    tables.set(slug, rest);
    return true;
  };
  // The units newest version `last` had that `entry`, the newest after it, has no id of (taken out by the write that made it):
  // noted (`takenOut`) where its view is kept (its facts worked out now where they were not yet: mostly they were, a text matched
  // to it or its review read, so this costs nothing more), each { id, kind, full, parent: its parent's id, null for none }, the
  // latest last, TAKEN_OUT at most; the stamp counts the notes.
  const noteTakenOut = (slug, last, entry) => {
    const kept = new Set(entry.ids);
    if (last.ids.every((id) => kept.has(id))) return;
    const view = views.get(`${slug} ${last.hash}`);
    if (!view) return;
    let made;
    try {
      made = factsOf(view);
    } catch {
      return; // (none noted: matched as before)
    }
    const out = made.filter((fact) => fact.full && fact.id && !kept.has(fact.id)).map((fact) => ({ id: fact.id, kind: fact.kind, full: fact.full, parent: fact.parent === null ? null : made[fact.parent]?.id ?? "" }));
    if (!out.length) return;
    const noted = takenOut.get(slug) ?? { stamp: 0, units: [] };
    const ids = new Set(out.map((each) => each.id));
    const units = [...noted.units.filter((each) => !ids.has(each.id)), ...out];
    takenOut.set(slug, { stamp: noted.stamp + 1, units: units.slice(-TAKEN_OUT) });
  };
  // The units noted taken out of document `slug` whose ids `entry` (the newest from now on) has again: no longer noted.
  const backIn = (slug, entry) => {
    const noted = takenOut.get(slug);
    if (!noted) return;
    const ids = new Set(entry.ids);
    const units = noted.units.filter((unit) => !ids.has(unit.id));
    if (units.length !== noted.units.length) takenOut.set(slug, { stamp: noted.stamp + 1, units });
  };
  // `ids` (rematch's, by ordinal of the units `after` of a text matched to the newest version, whose ids are `standing`) with
  // each unit given none taking the id of one noted taken out (`takenOut`) that no unit has now: the one noted of its hash (its
  // words and markup, the units in it too) and kind, the one of the text with no id of that hash, its parent the one it had
  // there (none, or one so given or matched). A block an Agent takes out and puts back as it was (a section moved in two edits,
  // a page of the document told in between: C3, the file read while it is out) is the block it was, as a Gallery HTML file's
  // keeps its id; before, it was a new one, and the reader's words typed in it meanwhile met it as deleted.
  const revived = (slug, after, ids, standing) => {
    const noted = takenOut.get(slug)?.units;
    if (!noted?.length || ids.every(Boolean)) return ids;
    const taken = new Set([...standing, ...ids.filter(Boolean)]);
    const gone = new Map(); // a hash -> the units noted of it no unit has the id of now
    for (const unit of noted) if (!taken.has(unit.id)) (gone.get(unit.full) ?? gone.set(unit.full, []).get(unit.full)).push(unit);
    if (!gone.size) return ids;
    const open = new Map(); // a hash -> the ordinals of `after` of it given no id
    after.forEach((fact, ordinal) => {
      if (!ids[ordinal] && fact.full && gone.has(fact.full)) (open.get(fact.full) ?? open.set(fact.full, []).get(fact.full)).push(ordinal);
    });
    const out = [...ids];
    const pairs = [...open].filter(([full, ordinals]) => ordinals.length === 1 && gone.get(full).length === 1).map(([full, [ordinal]]) => [ordinal, gone.get(full)[0]]).sort((a, b) => a[0] - b[0]);
    for (const [ordinal, was] of pairs) {
      const fact = after[ordinal];
      const parent = fact.parent === null ? null : out[fact.parent] ?? undefined;
      if (was.kind === fact.kind && was.parent === parent) out[ordinal] = was.id;
    }
    return out;
  };
  // The adapter's view of `source` with `ids`; `parsed`: the parse of that very text (a view's own, render.mjs `parsed`),
  // rendered again from it with the adapter's `render` where it has one (renderView: a text matched to the version before
  // is parsed once, not twice, 2026-12-12).
  // `earlier`: the ids are of the units an earlier version of Gallery read in it (ids.mjs rereadIds).
  const render = (source, slug, ids, parsed = null, earlier = false) => {
    const options = optionsOf(slug);
    if (!options) throw new Error(`no document ${slug}`);
    return parsed && typeof adapter.render === "function" ? adapter.render(parsed, { ...options, ids }) : adapter.view(source, { ...options, ids, ...(earlier ? { earlier } : {}) });
  };
  // Kept with the view, counted in its weight where it is kept (keptViews grow).
  const factsOf = (view) => {
    if (!facts.has(view)) {
      const made = unitFacts(view.text, { ids: view.ids, units: view.units });
      facts.set(view, made);
      views.grow(view, factsWeight(made));
    }
    return facts.get(view);
  };
  // (A view of a file too costly to read, the adapter's `costly`: src/formats/markdown/bounded.mjs, kept nowhere here: the adapter
  // answers it at once while it remembers the file so, and reads it again after.)
  const remember = (key, view) => {
    if (!view.costly) views.set(key, view);
    return view;
  };
  // The view kept under `key`, if it was made with the options document `slug`'s views are made with now (a file renamed,
  // the dialect another: none of it read as it was).
  const keptView = (key, slug) => {
    const view = views.get(key);
    if (view === undefined) return undefined;
    if (sameOptions(view, optionsOf(slug))) return view;
    views.delete(key);
    return undefined;
  };
  const viewOf = (source, slug, file = false) => {
    const hash = hashOf(source);
    const entry = table(slug).find((each) => each.hash === hash);
    // A write in flight (`ahead`): its text no version of the file's yet. Its own text read as the file: in place, made (as
    // `written` says it). Any other text read as the file meanwhile is the file as it was before the write lands (the service
    // tells the write made before anything after it can be read: `landed`), or one the write will be refused over: matched to
    // the version before the write, kept nowhere, the newest left to the write's outcome (`land`, `drop`). Otherwise a text read
    // as the file is the newest from now on.
    let held = ahead.get(slug);
    if (file && held?.hash === hash) {
      land(slug, held);
      held = null;
    }
    const settles = file && !held;
    if (entry) {
      const view = keptView(`${slug} ${hash}`, slug) ?? remember(`${slug} ${hash}`, render(source, slug, entry.ids, null, entry.read !== READING));
      const now = entry.read === READING || view.costly ? entry : { ...entry, ids: view.ids, read: READING, was: hashOf(entry.ids.join(" ")) };
      if (settles && newest(slug, now, source, { theirs: true })) persist(slug).catch(() => {}); // (said by `kept`'s own catch)
      return view;
    }
    // A text the table has no ids for: matched to the newest version's (its source kept; while a write is in flight, the
    // newest before it), else worked out.
    const last = (held?.list ?? table(slug)).at(-1);
    const reference = typeof last?.source === "string" && hashOf(last.source) === last.hash ? last : null;
    const key = `${slug} ${hash} ${reference?.hash ?? ""}${takenOut.has(slug) ? ` ${takenOut.get(slug).stamp}` : ""}`;
    let view = keptView(key, slug);
    if (!view) {
      const fresh = render(source, slug, null);
      view = fresh;
      if (reference && !fresh.costly) {
        try {
          const before = viewOf(reference.source, slug);
          const matched = rematch(factsOf(before), factsOf(fresh));
          const ids = revived(slug, factsOf(fresh), matched.ids, before.ids);
          if (ids.some(Boolean)) {
            view = render(source, slug, ids, fresh.parsed);
            view.guessed = matched.guessed.map((ordinal) => view.ids[ordinal]);
          }
        } catch (error) {
          log?.(`${slug}: its blocks not matched to the version before (${error.message}): new ids`);
        }
      }
      remember(key, view);
    }
    if (settles && !view.costly) {
      newest(slug, { hash, ids: view.ids, read: READING, ...(view.guessed?.length ? { guessed: view.guessed } : {}) }, source, { theirs: true });
      remember(`${slug} ${hash}`, view);
      persist(slug).catch(() => {}); // (said by `kept`'s own catch: a table not written is matched again, the same way)
    }
    return view;
  };
  // `text` with each text block whose words are the engine's but for what the Markdown cannot keep as the engine made
  // them (`result`): the view's text, those blocks the engine's.
  // (Its scans under a Markdown document's tests, MARKDOWN_REFS, as its commit's: also where it runs after a write's await, the
  // property table's and resplice's, out of the service's steps; a cell of a picture of pics/ a block, as the page has it.)
  const shownOf = (view, result) => {
    if (view.text === result) return result;
    const [mine, theirs] = withRefs(MARKDOWN_REFS, () => [scan(view.text), scan(result)]);
    if (mine.blocks.length !== theirs.blocks.length) return view.text;
    const kinds = new Map((view.blocks ?? []).map((block) => [block.at, block.kind]));
    let text = "";
    let at = 0;
    mine.blocks.forEach((block, index) => {
      const words = view.text.slice(block.innerStart, block.innerEnd);
      const engine = result.slice(theirs.blocks[index].innerStart, theirs.blocks[index].innerEnd);
      if (words === engine) return;
      const trim = !["code", "tex"].includes(kinds.get(block.innerStart));
      if (adapter.normalForm(words, { trim }) !== adapter.normalForm(engine, { trim })) return;
      text += view.text.slice(at, block.innerStart) + engine;
      at = block.innerEnd;
    });
    return text + view.text.slice(at);
  };

  // ---------- the review (stage P3b, 3.7 of the plan: changes.mjs `source`; docs/folders.md "The review") ----------
  // The adapter's view of `source` with the ids given (a review's baseline: its own, base.ids.json), else the ids its
  // pages see of it (viewOf: the table's, or matched to the newest).
  const viewWith = (source, slug, ids) => {
    if (!Array.isArray(ids)) return viewOf(source, slug);
    const [hash, own] = [hashOf(source), hashOf(ids.join(" "))];
    const kept = keptView(`${slug} ${hash} ${own}`, slug);
    if (kept) return kept;
    // (Those its table had before this version of Gallery first read the text: read as those are, or no block of the two is the same.)
    const entry = table(slug).find((each) => each.hash === hash);
    const earlier = Boolean(entry) && (entry.read === READING ? entry.was : hashOf(entry.ids.join(" "))) === own;
    return remember(`${slug} ${hash} ${own}`, render(source, slug, ids, null, earlier));
  };
  // What a view's file holds outside its blocks and its front matter: its links' definitions, its comments, between its
  // blocks (each block's place one space; white space folded, so a block added or taken out changes none of it).
  const outsideOf = (view) => {
    const cuts = view.units.filter((unit) => unit.parent === null).map((unit) => [unit.start, unit.end]);
    if (view.frontMatter) cuts.push([view.frontMatter.start, view.frontMatter.end]);
    if (view.title?.source === "heading" && view.title.start >= 0) cuts.push([view.title.start, view.title.end]);
    cuts.sort((x, y) => x[0] - y[0]);
    let out = "";
    let at = 0;
    for (const [start, end] of cuts) {
      if (start > at) out += view.md.slice(at, start);
      out += " ";
      at = Math.max(at, end);
    }
    return (out + view.md.slice(at)).replace(/\s+/g, " ").trim();
  };
  // What changed of the front matter of view `a` to view `b` (stage P2f): { diff (frontDiff: what the property table
  // marks), before (a's model in the page's form, null for none), hidden (frontHidden: what it does not mark) }.
  const frontSource = (view) => (view.frontMatter ? view.md.slice(view.frontMatter.start, view.frontMatter.end) : "");
  const frontModel = (view) => (view.frontMatter?.model ? linkModel(JSON.parse(view.frontMatter.model)) : null);
  const frontChange = (a, b) => {
    const [x, y] = [frontSource(a), frontSource(b)];
    if (x === y) return null;
    const [before, after] = [frontModel(a), frontModel(b)];
    const diff = frontDiff(before, after);
    return { diff, before: a.frontMatter?.model ?? null, hidden: frontHidden(x, y, before, after, diff) };
  };
  // Whether file `b` changed of file `a` what shows nowhere on the page, or shows unmarked (both views: the adapter's):
  // its byte order mark, line endings or final newline; what it holds outside its blocks and its front matter; what of its
  // front matter the property table does not mark (a comment, another quote: frontHidden; stage P2f, before which every
  // change of it was); a block of one id drawn the same, its source otherwise (another emphasis mark, another list
  // marker); or anything, when the two draw the same page (the property table marking nothing).
  const hiddenChanged = (a, b, front = frontChange(a, b)) => {
    const [x, y] = [a.file ?? {}, b.file ?? {}];
    if (x.bom !== y.bom || x.eol !== y.eol || x.finalNewline !== y.finalNewline) return true;
    if (a.md === b.md) return false;
    if (front?.hidden) return true;
    if (outsideOf(a) !== outsideOf(b)) return true;
    const [xs, ys] = [factsOf(a), factsOf(b)];
    const was = new Map(xs.map((fact, ordinal) => [fact.id, ordinal]));
    for (const [ordinal, fact] of ys.entries()) {
      const before = was.get(fact.id);
      if (before === undefined || !fact.full || xs[before].full !== fact.full) continue;
      const [one, two] = [a.units[before], b.units[ordinal]];
      if (a.md.slice(one.start, one.end) !== b.md.slice(two.start, two.end)) return true;
    }
    return !front?.diff.any && !diffRows(a.text, b.text);
  };
  const review = {
    ids: (text, slug) => viewOf(text, slug).ids,
    view: (text, slug, ids) => viewWith(text, slug, ids),
    // The baseline's file whose view is `next` (a commit of the reader's replayed on its view): put.mjs on its own view, the
    // ids of what it wrote; null when it cannot say it (the baseline kept as it was). Nothing is kept of it in the table. A
    // promise: the put of the whole baseline in the worker (some 4 s of a file of 1 MB) waited on by no one but the review's
    // job (putLater, md-async-put), its view read before it in the job's step (changes.mjs stepIn: its scans).
    async rebase(text, ids, next, slug) {
      const view = viewWith(text, slug, ids);
      if (next === view.text) return { text, ids: view.ids };
      const out = typeof adapter.putLater === "function" ? await adapter.putLater(text, view, next, { removed: new Map() }) : adapter.put(text, view, next, { removed: new Map() });
      if (out.refused) return null;
      // The view the put made of the new baseline, with its ids, is its view (as the write's: put()), kept as viewWith keeps
      // one, so that the review's look at it right after (changes.mjs wroteNow: its rows against the file's) and the next
      // replay render none of it again (some 2 s at 1 MB, the worker waited on); one of options gone by is none of it.
      if (out.view && Array.isArray(out.view.ids) && sameOptions(out.view, optionsOf(slug))) remember(`${slug} ${hashOf(out.file)} ${hashOf(out.view.ids.join(" "))}`, out.view);
      return { text: out.file, ids: out.view.ids };
    },
    // The baseline's file changed outside its blocks (`file`: its front matter, the property table's change replayed; or by
    // `splices` that keep its blocks, a link's address written again: stage P4b): its units the same units, each the id of
    // the one at its place moved by what the front matter grew by (as properties()), or by what the splices before it grew by.
    refile(text, ids, file, slug, splices = null) {
      const before = viewWith(text, slug, ids);
      if (file === text) return { text, ids: before.ids };
      const options = optionsOf(slug);
      const fresh = adapter.view(file, { ...options, ids: null });
      const moved = splices ? placeAfter(text, splices) : (start) => start + file.length - text.length;
      const given = idsByPlace(before, fresh, moved, (unit, ordinal) => before.ids[ordinal]);
      return { text: file, ids: adapter.view(file, { ...options, ids: given }).ids };
    },
    // A change of the property table written into a baseline's front matter, null where it cannot be: `change` { from, to },
    // the file's front matter before it and after it (the answer's `front`), put on the baseline's three ways (a restore,
    // trusted: whatever its hash), so that a property the reader changed is theirs though someone else changed another.
    properties(text, change) {
      if (typeof adapter.properties !== "function" || typeof change?.from !== "string" || typeof change?.to !== "string") return null;
      try {
        const out = adapter.properties(text, { op: "restore", from: change.from, to: change.to }, { trusted: true });
        return out.refused ? null : out.file;
      } catch {
        return null;
      }
    },
    // What file `now` changed of the baseline beyond its blocks (stage P2f): { hidden (what shows nowhere on the page),
    // front (what the property table marks: { before, counts }, null for nothing) }.
    beyond(base, ids, now, slug) {
      const [a, b] = [viewWith(base, slug, ids), viewOf(now, slug)];
      const front = frontChange(a, b);
      return { hidden: hiddenChanged(a, b, front), front: front?.diff.any ? { before: front.before, counts: front.diff.counts } : null };
    },
    /** The baseline's front matter's model in the page's form (null for none): what a property's write answers the page while a review is under way. */
    frontOf: (base, ids, slug) => viewWith(base, slug, ids).frontMatter?.model ?? null,
    // A new document's: an empty file (新建's). gallery new's `# title` is one by its first take's `starter` (changes.mjs), never by
    // its text: a file of the user's of one heading alone, filled by an Agent, is under review (the review of G10's mid 1).
    isNew: (text) => text.replace(/^﻿/, "").trim() === "",
    lines: (base, now) => fileLines(base, now),
  };
  return {
    id: "markdown",
    extension: ".md",
    // Cards reading a file no page has taken yet need no edit map: such a file has no version
    // with a source to match against (persist() keeps the last version's source, so a file
    // opened once, even before a restart, goes through view() as before). Once there is live
    // state use view() as usual, including its rematch, write in flight and page spelling.
    peekText(source, slug) {
      if (!adapter.peekText || ahead.has(slug) || shownAs.has(slug)) return null;
      const entries = table(slug);
      if (typeof entries.at(-1)?.source === "string") return null;
      const options = optionsOf(slug);
      if (!options) return null;
      const hash = hashOf(source);
      const entry = entries.find((each) => each.hash === hash);
      return adapter.peekText(source, { ...options, ids: entry?.ids ?? null });
    },
    /**
     * The view of `source` (document `slug`'s file): { text (what its pages see), changes: [], view (the adapter's) }.
     * `file`: the text is the file's (the service read it so: the newest version from then on, its ids kept).
     */
    view(source, slug, { file = false } = {}) {
      const view = viewOf(source, slug, file);
      const own = shownAs.get(slug);
      return { text: own?.file === source ? own.text : view.text, changes: [], view };
    },
    /** Once document `slug`'s ids are written as its views gave them so far (never rejects). */
    kept: (slug) => saving.get(slug) ?? Promise.resolve(),
    /**
     * The ids of the newest version's units matched by their words alone (rematch.mjs: a block changed outside, its
     * id a guess), when `text` is what its pages see of it: the page's map says them (its pull refuses the undo steps
     * of the words it shows of those). null for none.
     */
    guessed(slug, text) {
      const last = table(slug).at(-1);
      if (!last?.guessed?.length || typeof last.source !== "string") return null;
      try {
        return viewOf(last.source, slug).text === text ? last.guessed : null;
      } catch {
        return null;
      }
    },
    /**
     * `step(run)`: the caller's around each synchronous step of it (the service's: its request's scans and its references'
     * tests, withScans and withRefs), which the worker's answer (putLater) comes back between: what is made of the answer here
     * (shownOf's scans, the ids kept) made in it as when the write was one synchronous step (md-async-put, 2026-12-16).
     */
    async put(current, before, text, slug, { removed, step = (run) => run() } = {}) {
      const take = (out) => step(() => {
        if (out.refused) return { answer: out };
        if (out.file === current) return { answer: { file: current, view: { text: shownOf(before.view, text) }, same: true } };
        const shown = shownOf(out.view, text);
        // The shadow ids of the view the write made, kept before the file is written: the newest version, once the service
        // says it wrote it (`written`; until then, and for good where it did not, what someone else writes is matched to the
        // one before it, the table as it was: `ahead`). Its table not written (the disk full): none of it kept (`holding`).
        const hash = hashOf(out.file);
        const held = hold(slug, hash, out.file);
        newest(slug, { hash, ids: out.view.ids, read: READING }, out.file);
        // The view put made of the new file, with those very ids, is that file's view (what viewOf would render of it again,
        // made with the options its views are made with now): kept, so that the write's announcement, its page and the next
        // commit read it and parse the file no more (2026-12-12: a second or two of each save at 1.4 MB). One of options gone
        // by (the file renamed or the dialect changed while put ran) is none of it: dropped, made again when asked.
        if (sameOptions(out.view, optionsOf(slug))) remember(`${slug} ${hash}`, out.view);
        else views.delete(`${slug} ${hash}`);
        return { out, shown, kept: holding(slug, held, () => persist(slug)) };
      });
      const made = typeof adapter.putLater === "function" ? await writing(slug, () => adapter.putLater(current, before.view, text, { removed }), take) : take(adapter.put(current, before.view, text, { removed }));
      if (made.answer) return made.answer;
      await made.kept;
      const { out } = made;
      return { file: out.file, view: { text: made.shown }, same: false, normalized: out.normalized, tier: out.tier };
    },
    receipt: (answer, text) => learn(answer, text),
    /**
     * Whether two texts of a block are the same as the Markdown holds them (the revert check's `alike`): the same words
     * but for what the page writes that the file keeps none of (the spaces at the block's edges, beside inline code and
     * formulas, a non-breaking space: normalForm). An old copy of the file holds the words a page committed with a space
     * at their start without it, and is a text put back all the same.
     */
    alikeWords: (a, b) => a === b || (typeof a === "string" && typeof b === "string" && adapter.normalForm(a, { trim: true }) === adapter.normalForm(b, { trim: true })),
    // A half-written Markdown file (3.7 of the plan): emptied, or a code fence left open (markdownSigns).
    halfWritten: markdownSigns,
    /** The review of what someone else wrote (changes.mjs `source`): its baseline kept as the file's own text. */
    review,
    shows(slug, file, text) {
      shownAs.set(slug, { file, text });
    },
    /**
     * The service's write of `file` (whose ids put, properties or resplice kept before it) made (`done`) or not (its expect
     * no longer held: someone else wrote the file between its read and its write; or it failed). Not made: the table, and
     * what its pages see of the file the service wrote last (shows), as they were before it, written again, so that the
     * text it would have written is never what the file's next text is matched to (the version before is: rematch.mjs
     * would give the blocks that text made, which the file never held, to the blocks of the file most like them, seed 5 of
     * the --markdown fuzz: a task item the reader had saved given the id of the item they split off it, and taken out by
     * their next commit), and no view of that text kept with the ids it gave (`drop`). Made: its text the newest, whatever was
     * read as the file meanwhile (`land`: the file as it was before, which the service's `landed` tells it made before any read
     * can find what follows). Told once the file is in place (the DocumentService's `landed`, right after its rename, nothing
     * awaited between), never after what follows it: a stat, the lock let go, a failure of those (made all the same). Its own
     * text read as the file meanwhile (viewOf) says it made as well.
     */
    written(slug, file, done) {
      const held = ahead.get(slug);
      if (!held || held.hash !== hashOf(file)) return;
      if (done) land(slug, held);
      else drop(slug, held);
    },
    // A closed page of a large file can cost more in scans and worker trees than the rest of the
    // folder. Keep its current light view for matching outside changes (noteTakenOut), its ids,
    // and what its pages see of a write. Only derived caches may go. Never disturb a held write.
    heavyPage: (slug) => (tables.get(slug)?.at(-1)?.source?.length ?? 0) >= 128 * 1024,
    releasePage(slug) {
      const last = tables.get(slug)?.at(-1);
      if (!last || ahead.has(slug)) return;
      for (const key of views.keys()) if (key.startsWith(`${slug} `) && key !== `${slug} ${last.hash}`) views.delete(key);
      adapter.releasePage?.(slug);
    },
    /** Document `slug`'s ids and what it showed forgotten (its file renamed, deleted: a later stage's). */
    forget(slug) {
      tables.delete(slug);
      shownAs.delete(slug);
      ahead.delete(slug);
    },
    /** The hash of the text of document `slug`'s file as the service last took it (its table's newest version), null for none: a file renamed outside is known by it. */
    lastHash: (slug) => table(slug).at(-1)?.hash ?? null,
    /**
     * Document `slug`'s file renamed or moved: its views made again (a file's name may be its title), its ids kept. What its
     * pages see of the file the service wrote last stays while its title is not the file's name (nothing of that text names
     * the file: a new document's first title renaming it, stage P2c, tells its page no new version).
     */
    renamed(slug) {
      for (const key of [...views.keys()]) if (key.startsWith(`${slug} `)) views.delete(key);
      const own = shownAs.get(slug);
      let named = true;
      try {
        named = !own || viewOf(own.file, slug).title?.source === "file";
      } catch {}
      if (named) shownAs.delete(slug);
    },
    /**
     * A change of the front matter's property table (stage P2d, docs/folders.md "The properties"): `op` (the page's,
     * with the hash of the front matter it saw) written into `current` by the adapter's `properties` (editProperties).
     * The text's blocks are the same blocks after it: the new view gives each unit the id of the unit of the old view
     * that stands at the same place of the text after the front matter (moved by what the front matter grew by), a unit
     * that was none (an opening heading 1 no longer the big title) a new one, and those ids are kept before the file is
     * written, as a commit's are, so that its pages take the write in place (nothing of theirs shown anew). What its
     * pages see of the file the service wrote last goes on to the new file the same way. Returns { file, same, front, answer:
     * { bar (the new bar's HTML, "" for none), hash (its front matter's), change, made, front ({ before, after }: the front
     * matter's source before and after it, which an undo of it puts back, stage P2f) } } or { refused }.
     */
    async properties(current, slug, op) {
      if (typeof adapter.properties !== "function") return { refused: "op" };
      const out = adapter.properties(current, op);
      if (out.refused) return out;
      const before = viewOf(current, slug);
      if (out.file === current) return { file: current, same: true, front: out.front, answer: { bar: before.frontMatter?.bar ?? "", hash: out.model.hash, change: out.change, made: out.made, front: out.front } };
      const options = optionsOf(slug);
      const fresh = adapter.view(out.file, { ...options, ids: null });
      const given = idsByPlace(before, fresh, (start) => start + out.delta, (unit) => unit.id);
      const made = adapter.view(out.file, { ...options, ids: given });
      // Kept as a commit's are (put): the newest with its Markdown, which what someone else writes next is matched to (S2-10c:
      // its ids and hash alone, the next text of theirs given new ids throughout), its write in flight until the service says.
      const hash = hashOf(out.file);
      const held = hold(slug, hash, out.file);
      newest(slug, { hash, ids: made.ids, read: READING }, out.file);
      remember(`${slug} ${hash}`, made);
      await holding(slug, held, async () => {
        await persist(slug);
        const own = shownAs.get(slug);
        if (own?.file === current) shownAs.set(slug, { file: out.file, text: shownOf(made, own.text) });
      });
      return { file: out.file, same: false, front: out.front, answer: { bar: made.frontMatter?.bar ?? "", hash: out.model.hash, change: out.change, made: out.made, front: out.front } };
    },
    /**
     * A change of document `slug`'s file `current` into `file` by `splices` ([{ start, end, after }], offsets of `current`, its
     * BOM counted) that keeps its blocks (stage P4b: a link's address written again as the file it names was renamed). Each
     * unit of the new view is given the id of the unit of the old view that stood at its place (moved by what the splices
     * before it grew by), and those ids are kept before the file is written, as a commit's and the property table's are, so
     * that its pages take the write in where they stand. What its pages see of the file the service wrote last goes on to
     * the new file the same way.
     */
    async resplice(current, file, splices, slug) {
      const before = viewOf(current, slug);
      if (file === current) return;
      const options = optionsOf(slug);
      const fresh = adapter.view(file, { ...options, ids: null });
      const moved = placeAfter(current, splices);
      const given = idsByPlace(before, fresh, moved, (unit) => unit.id);
      const made = adapter.view(file, { ...options, ids: given });
      // Kept as the property table's are (above: the newest with its Markdown, S2-10c), its write in flight until the service says.
      const hash = hashOf(file);
      const held = hold(slug, hash, file);
      newest(slug, { hash, ids: made.ids, read: READING }, file);
      remember(`${slug} ${hash}`, made);
      await holding(slug, held, async () => {
        await persist(slug);
        const own = shownAs.get(slug);
        if (own?.file === current) shownAs.set(slug, { file, text: shownOf(made, own.text) });
      });
    },
    /** The dialect its page's edit map says of document `slug` ({ obsidian }: an Obsidian vault's page offers Obsidian's callout, stage P2e). */
    dialectOf: (slug) => ({ obsidian: Boolean(optionsOf(slug)?.dialect?.obsidian) }),
    /** The bar of the front matter of document `slug`'s file `source` (its HTML, "" for none): what the page draws again after a write. */
    bar: (source, slug) => viewOf(source, slug).frontMatter?.bar ?? "",
    log,
    // Someone else's write is 外部修改 to its page and the workbench (an Agent, Obsidian, an editor, git: Gallery tells none from the others), the writer kept "agent" (history.mjs WRITERS).
    outside: true,
    /**
     * The addresses a new image's picture may have here besides a file of a document's folder (stage P2c: commitEdits'
     * `pictures`, components/image/file.mjs): a path from the .md as its file writes it (a pasted picture's in its
     * attachments folder, %20 for a space; the folder's media route serves it, its real path inside the folder) and a web
     * address kept as one (a web picture the server could not download).
     */
    pictures: (src) => typeof src === "string" && src.length > 0 && src.length <= 2048 && !/[\u0000-\u001f\s"<>\\]/.test(src)
      && (/^https?:\/\/[^/]/i.test(src) || (!/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith("//"))),
    reviews: true, revert: true, handIn: false, components: false, notes: true, profile: "markdown", externalSeesIds: false,
    /**
     * What its references may name (./service.mjs refsOf, around each step): the old layout's tests, a picture in a table's cell
     * any picture the .md names by a path from its folder (052-md-table-cells: ../shared/document-refs.mjs MARKDOWN_REFS), the
     * same object for every document, its scans kept across requests as before.
     */
    refsOf: () => MARKDOWN_REFS,
    /**
     * Its 批注 (md-notes-server; docs/folders.md "Notes on a Markdown file"; the edit engine's createAnnotations takes it, ./service.mjs):
     * kept as a Gallery document's are, on the blocks of its view (their shadow ids, never in the .md), `kind` "markdown" in their
     * answers; `searchAll` (D2: a block's id is guessed by its words, so words its block no longer holds are looked for in the whole
     * file, ../shared/annotations.mjs locateAnchor); `places(source, slug, { items, states, texts, version })`: the lines of the .md
     * (`source`, the file's text) each checked note is on, exact or its blocks' whole (the adapter's notePlacesIn: in the worker, on
     * the view of `source` with the ids its pages see, src/formats/markdown/note-places.mjs), { places, whole }; null with no such
     * adapter (a command's own format: each note keeps the lines it had).
     */
    noteKind: Object.freeze({
      kind: "markdown",
      searchAll: true,
      places(source, slug, args) {
        const options = typeof adapter.notePlacesIn === "function" ? optionsOf(slug) : null;
        if (!options) return null;
        const view = viewOf(source, slug);
        return adapter.notePlacesIn(source, { ...options, ids: view.ids }, args, view);
      },
      /**
       * A selection of the source view (md-notes-source; docs/folders.md "Notes on a Markdown file"): offsets `start` to `end` of
       * `source` without its byte order mark, as a note's anchor on the blocks its pages see (the adapter's sourceAnchorIn: in the
       * worker, on the view of `source` with their ids), { anchor }, or { reason }: "none" (no block's words: the front matter, the
       * blank lines between blocks), "costly", "slow"; null with no such adapter. `textsOf(ids)`: the texts the check reads of
       * those blocks (id -> text), the blocks the selection is in (sourceUnits, on the view as this thread has it).
       */
      anchor(source, slug, { start, end, textsOf = () => null }) {
        const options = typeof adapter.sourceAnchorIn === "function" && typeof adapter.sourceUnits === "function" ? optionsOf(slug) : null;
        if (!options) return null;
        const view = viewOf(source, slug);
        if (view.costly) return { reason: "costly" };
        const ids = adapter.sourceUnits({ view, start, end });
        if (ids.length === 0) return { reason: "none" };
        const made = adapter.sourceAnchorIn(source, { ...options, ids: view.ids }, { start, end, texts: textsOf(ids) });
        return made?.reason ? { reason: made.reason } : made?.kind ? { anchor: made } : { reason: "none" };
      },
      /**
       * The check of the notes `items` of document `slug`'s file `source` (md-notes-bound): its page's units (of `html`, the text
       * its pages see), checkAnnotations (`keep`, `searchAll`) and the lines of each (notePlaces, of file version `version`), all in
       * the adapter's worker (noteCheckIn), this thread waiting on none of it: a promise of the check's { items, changed, places,
       * waiting, states, units, lines } (../editor/annotations.mjs checkOf), or { unchecked } (past its time or its heap), or null
       * with no such adapter or no file's text (the check made on the caller's thread, as before).
       */
      check(source, slug, { html, items, keep = [], version = "" } = {}) {
        const options = typeof adapter.noteCheckIn === "function" && typeof source === "string" && typeof html === "string" ? optionsOf(slug) : null;
        if (!options) return null;
        const view = viewOf(source, slug);
        // The text its pages see sent only where it is not its view's (the engine's own write shown: shownAs); else the worker's own.
        return adapter.noteCheckIn(source, { ...options, ids: view.ids }, { html: html === view.text ? null : html, items, keep, searchAll: true, version }, view);
      },
      /**
       * The notes `items` of a file shown as its text (md-notes-raw; docs/folders.md "Notes on a Markdown file"; `reason` the folder
       * runtime's markdownRaw's): file `file` (its path, `size` its bytes) read in the adapter's worker for them a window at a time
       * (rawPlacesIn: never a view of it, never on this thread), each one's words looked for in its lines: a promise of { places,
       * version } (note-places.mjs rawPlaces's), { encoding }, { missing } or { unchecked }; null where none is read: a file that is
       * not UTF-8 (`reason` "encoding": its notes as kept, each one's lines stale), no such adapter (a command's own format).
       */
      raw(file, slug, { items = [], reason = null, size = 0 } = {}) {
        if (reason === "encoding" || typeof adapter.rawPlacesIn !== "function" || typeof file !== "string" || !items.length) return null;
        return adapter.rawPlacesIn(file, { items, size });
      },
    }),
  };
}

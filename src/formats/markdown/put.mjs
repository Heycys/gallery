import { keepScan, scan, scanOnce } from "../../editor/source/blocks.mjs";
import { MARKDOWN_REFS, withRefs } from "../../shared/document-refs.mjs";
import { lineStart, skipPrefix } from "./align.mjs";
import { calloutHead, generate, isCalloutBox, isIcon, isPanel, isTask, keyOf, listKind, panelOf, sameFamily, tableLines, tableStyleOf, underHead } from "./blocks.mjs";
import { CALLOUT_KIND, CALLOUT_KINDS, CALLOUT_WORD } from "../../shared/components/callout.mjs";
import { HIGHLIGHT_COLORS, TASK_STATUS, highlightLine, isTaskStatus, titleGap } from "../../shared/components/markdown.mjs";
import { degradeView } from "./degrade.mjs";
import { attributesOf, compareTrees, isArea } from "./diff.mjs";
import { editFenceInfo, infoChange, openingFence, readFenceInfo } from "../../shared/code-fence.mjs";
import { NOTITLE, NOWRAP } from "../../shared/code-lines.mjs";
import { delimiterCan, destination, escapeWords, openedAt, opensFormula } from "./escape.mjs";
import { cutText, openIn, openingLine } from "./folds.mjs";
import { formulaLines } from "./math-block.mjs";
import { boxSays, headAt, headChanges, intoEmpty, isBox, markupOf } from "./boxes.mjs";
import { normalForm } from "./inline.mjs";
import { contentEdges, fileOf, foldBreaks, hashText, parseMarkdown, syntaxOf } from "./parse.mjs";
import { htmlWordsSplice, wordsSpliceAt } from "./html-words.mjs";
import { htmlPicture } from "./pictures.mjs";
import { alignHead, BLANK, escapeSummary } from "./wraps.mjs";
import { emojiAhead } from "../../shared/emoji/icon-value.mjs";
import { alignPlan, boxLook, isAlignBox } from "./align-runs.mjs";
import { areaKeys } from "./notes.mjs";
import { opensQuote, renderView } from "./render.mjs";
import { blankLine, chainPrefix, goesOnHtml, itemMarker, lineAfter, lineBefore, lineEnd, linesOf, opensHtml, ownLines, placeLines, prefixesOf, unitLines } from "./source.mjs";
import { check, structureOf } from "./verify.mjs";
import { looksAlone, NOTE_HEAD, noteRest, readNote, readPictureCrops, readPictureSides, sameCrops, sameNote, samePictures, writeNote } from "./table-looks.mjs";
import { writeTitle } from "./properties.mjs";
import { LB, atomSources, borrow, compare, markersNear, newTokens, oldTokens, regionsOf, writeWords } from "./words.mjs";
import { inkTag, partInk } from "./ink.mjs";
import { HIGHLIGHT_EMOJI } from "./obsidian-marks.mjs";

// Writing the reader's changes back into the Markdown. The editor's
// engine commits on the view (commitEdits: the view before, its result after); put compares the two trees of units by
// block id (diff.mjs) and turns each change into splices of the .md as it was, applied from the back:
//   - a text block's words: written where they changed (words.mjs: one text node, else the element around them, else
//     the whole block's words, copying the source of what did not change; escapes and formats as escape.mjs writes);
//   - a unit gone from a box that stays (deleted, or moved away): its lines go, and one blank line beside them (the one
//     after it, or before it when nothing follows), never a link or footnote definition or a comment between blocks;
//   - a unit come into a box that stays (new, moved here, restored): its lines (blocks.mjs) go after the unit before it
//     that stayed, else at the start of the box, under the box's prefixes (a quote's >, an item's indentation), with
//     the blank lines its box takes between blocks (none between the items of a tight list);
//   - a unit that stayed whose own markup changed: a paragraph turned heading (or back) written again in its place, a
//     to-do ticked its box's one character, a list turned another kind its items' markers, a code block's language, title,
//     显示标题 and author's wrapping the info string of its fence (src/shared/code-fence.mjs: its first word, the inside of
//     title="…"'s quotes, showtitle=false and wrap=false, each alone, every other byte of the line as it was; an indented
//     block, which has no info string, written again fenced), a table changed in its rows or columns written again as it was written;
//   - a quote turned into a callout (提示块) or a highlight block or back, and a callout into a highlight block or back
//     (转换为: a quote, callout or highlight block gone and one of another of those kinds come in its place holding the very
//     blocks it held; in a vault a quote and an Obsidian callout): its `[!type]` line put in, taken out or written again,
//     every other line as it was (rewraps); written as a unit gone and one come where that cannot be;
//   - a callout's type (its block menu's 类型, 无类型 among them) and an Obsidian callout's: the word in its brackets alone
//     (typeSplice), a type given one whose words are on its `[!callout]` line (`> [!callout] 一行写完`) them put on a line of
//     their own (GitHub reads an alert's line alone);
//   - a highlight block's emoji (its icon, a unit that is no line: on its `[!highlight]` line) given, changed or taken away,
//     and its color: the characters of it on that line alone (iconSplices, colorSplice);
//   - an ordered list's numbers: all the same stay so, counting on from its start renumber, irregular keep theirs
//     (a new item the one before it plus one); a list moved beside one of its own kind takes the other marker.
// No change reaches past the source of the units it touches (but for its list's numbers and markers and the blank
// lines beside it): a splice that would is refused ("scope"). The new file's view, rendered with the ids carried over,
// is checked against the engine's result (verify.mjs); where a block fails, its change is written again a step wider
// or with more escapes (each text change: layer 2 with escapes of tier 0, 1, 2, then layer 3 with 1, 2 and formats as
// HTML tags), until it checks out or none is left: then it is refused, by reason (REFUSALS), and nothing is written. In a
// vault a #tag typed is kept a tag at tier 2 too (escape.mjs), and written as words (`\#`) only by a tier 2 of its own after it
// (`tagsAsWords`): what a big title's words need, which hold no atom (`# 标题 \#t`).
// `options.removed`, a Map the caller keeps across commits (id -> { viewHash, md }): put records there the lines of
// each unit it deletes, and a unit the engine puts back (an undone delete) whose view is the one recorded is written
// back as those bytes, only its prefixes the new place's. Under a name of its own there, what a file was before a fold's blank
// lines were put in for a block (keepParted), so that taking the block back out takes them too.
// So too, by a fold's id (titleKey), its title as the file wrote it before its words were changed: an undo that puts those words back
// writes those bytes (a `<b>`, a `<kbd>`, a link in HTML, a title over two lines), which its words alone do not say. And by a code
// block's id (infoKey) its fence's info strings, each with the one a change made of it; by a text block's (wordsKey) its words as written
// while they held a formula, or a ==highlight== outside a vault, where a new highlight is written another way (<mark>). And first of all the last writes
// themselves (WRITES): a page that comes back to what one of them was made from is the file of then (undone).
// Before any of it, what the engine's result holds that a Markdown page has not is made what it has (degrade.mjs, by
// the function the page's paste degrades with: src/shared/degrade.mjs): a to-do list turned another kind loses its
// ticks, a callout is a quote, a color goes… The view written (the receipt's) says what the page is to show.
// The footnotes' area (render.mjs: section.doc-md-footnotes at the page's end, its footnotes in their numbers' order)
// is no box of the file's: each footnote is where the file writes it, so the area's order is never a move (diff.mjs
// compares its footnotes by id alone), a footnote gone takes its own lines and a blank line beside them, a new one
// (the page's "/" 脚注) goes at the file's end, and the blocks in a footnote are a box under its 4-space indent whose
// first block shares its first line with the label (nothing goes before it). The check puts the engine's area into the
// order the new file numbers its footnotes in (arrangeNotes) before it lines the two up.

/** Why a change could not be written (the caller shows a card for each). */
export const REFUSALS = {
  stale: "the file changed since the view was made of it",
  map: "the view's map of the block does not line up with the file",
  verify: "no way of writing it reads back as the change",
  scope: "writing it would change the file outside the blocks it touches",
  unsupported: "Markdown has no way to write it (a block or format the Markdown pages do not offer)",
  readonly: "a read-only block changed, or one not from this file came in",
  shared: "the block shares its first line with a container's marker",

  empty: "an empty paragraph, which Markdown cannot hold",
  overlap: "two changes would write the same place",
};

// (The last ones: words in escaped brackets, the file's or the writer's, that would be a formula, `价格 \(估\)` with 估 made n. Written again without
// them first, `(n)`; then the opening ones as character references.)
const TEXT_ATTEMPTS = [
  { layer: 2, tier: 0 }, { layer: 2, tier: 1 }, { layer: 2, tier: 2 }, { layer: 2, tier: 2, tagsAsWords: true },
  { layer: 3, tier: 1 }, { layer: 3, tier: 2 }, { layer: 3, tier: 0, angle: true }, { layer: 3, tier: 2, angle: true }, { layer: 3, tier: 2, angle: true, html: true }, { layer: 3, tier: 2, html: true, angle: true, fresh: true },
  { layer: 3, tier: 1, fresh: true }, { layer: 2, tier: 3 }, { layer: 3, tier: 3 }, { layer: 3, tier: 3, html: true, angle: true, fresh: true },
];
// (`bare`: a blank line put in has no indentation, which a footnote's code would keep as its words.)
const CODE_ATTEMPTS = [{}, { bare: true }];
const FORMULA_ATTEMPTS = [...CODE_ATTEMPTS, { anew: "lines" }, { anew: "fence" }];
const MADE_ATTEMPTS = [{ tier: 0 }, { tier: 1 }, { tier: 2 }, { tier: 2, tagsAsWords: true }, { tier: 0, angle: true }, { tier: 2, angle: true }, { tier: 2, angle: true, html: true }, { tier: 2, html: true, angle: true, fresh: true },
  { tier: 1, fresh: true }, { tier: 3 }, { tier: 3, html: true, angle: true, fresh: true }];
// A compact source can rely on a marker alone to separate adjacent blocks. Preserve that
// spelling first. Only on a read-back mismatch, retry with explicit Markdown boundaries.
const withSeparation = (steps) => [steps[0], ...steps.map((step) => ({ ...step, separate: true }))];
const BLOCK_ATTEMPTS = withSeparation(MADE_ATTEMPTS);
const ITEM_ATTEMPTS = withSeparation(TEXT_ATTEMPTS);
// (An <aside> made a quote, its own lines under the marks: quotedAside.)
const QUOTED_ATTEMPTS = [{ quoted: true }, { quoted: true, separate: true }, { quoted: true, under: true }, { quoted: true, under: true, separate: true }];
const touchesBefore = (md, at, chain) => at > 0 && !blankLine(md, lineBefore(md, at), at, chain);
const touchesAfter = (md, at, chain) => at < md.length && !blankLine(md, at, lineEnd(md, at), chain);
const OWN_LINE = /^[ \t>]*$/; // (its first line's marker or label none of it: `- $$x$$` stays an inline formula, math-block.mjs)
const LINE_START = /^[ \t>]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|\[\^[^\]\r\n]+\]:[ \t]*)?$/;

/**
 * The file `current` (a .md's text, BOM and all) with the reader's changes the engine made of its view `before`
 * (renderView's, of this text) into `result` (commitEdits' text). Returns { file, view, changes, normalized, tier }
 * (`view`: the new file's, with the ids carried over: its `ids` the shadow id table to keep; `normalized`: the indices
 * of the result's text blocks, scan's, whose words in it differ from the engine's as allowed) or { refused: [{ block,
 * unit, reason }] }: nothing written. Under a Markdown document's tests of its references, whoever calls it (the worker,
 * a command, a test): its scans, its degrading and its check read a picture in a cell as the service's commit did
 * (shared/document-refs.mjs MARKDOWN_REFS, 052-md-table-cells).
 */
export function put(current, before, result, options = {}) {
  return withRefs(MARKDOWN_REFS, () => {
    const back = undone(current, before, result, options.removed);
    if (back?.view.text === result) return keepParted(options.removed, before, back);
    const made = needsBreaks(current, before, result, options) ? null : putUnder(current, before, result, options);
    if (back && back.view.text === made?.view?.text) return keepParted(options.removed, before, back);
    if (made && !made.refused) return unparted(current, before, made, options.removed) ?? keepParted(options.removed, before, made);
    const parted = putParted(current, before, result, options);
    return parted ? keepParted(options.removed, before, parted) : made ?? putUnder(current, before, result, options);
  });
}

// The blocks taken out that the caller keeps (`options.removed`: get, has and set alone, bounded-jobs.mjs), what a try puts in kept
// apart (`own`) until it is the one written.
function removedOver(store) {
  const own = new Map();
  return { own, get: (id) => own.get(id) ?? store?.get(id), has: (id) => own.has(id) || Boolean(store?.has(id)), set: (id, entry) => own.set(id, entry) };
}

// The last writes of a document, under WRITES: { hash (the file written), was (the file before it), start, end, text (the file written had
// md[start, end) where the one before had `text`), shown (shownHash of the page before it) }.
const WRITES = "writes";
const WRITES_MOST = 20;
const WRITE_LONG = 20_000; // (a longer `text` is not kept: the blocks taken out are, each on its own)
const shownHash = (text) => hashText(text.replace(/>\s*\n\s*</g, "><"));

function keepWrite(store, before, made) {
  const [one, other] = [before.parsed?.md, made.view.parsed?.md];
  if (one === undefined || other === undefined || one === other) return;
  const [start, rest] = apartAt(one, other);
  const entry = { hash: made.view.file.hash, was: before.file.hash, start, end: other.length - rest, text: one.slice(start, one.length - rest), shown: shownHash(before.text) };
  if (entry.text.length <= WRITE_LONG) store.set(WRITES, [...(store.get(WRITES) ?? []).filter((each) => each.hash !== entry.hash || each.was !== entry.was), entry].slice(-WRITES_MOST));
}

// The file as it was where the engine's page is one those writes were made from (an undo, of one or of several of them; a redo, the other way
// along them): put's answer, its bytes the file's of then, whatever each change had written (blank lines beside a block, a soft line break
// a heading took out, a comment); null where it is none, or another program wrote the file since. The caller holds its view against the page.
function undone(current, before, result, store) {
  const list = store?.get(WRITES);
  const shown = list?.some((each) => each.hash === before.file.hash) ? shownHash(result) : null;
  if (shown === null || !list.some((each) => each.shown === shown)) return null;
  const bom = before.file.bom ? 1 : 0;
  const reached = new Map([[before.file.hash, current.slice(bom)]]);
  for (const [hash, md] of reached) { // (a Map's own order: those reached last looked at last)
    for (const each of list) {
      if (each.hash !== hash || reached.has(each.was)) continue;
      const text = md.slice(0, each.start) + each.text + md.slice(each.end);
      reached.set(each.was, text);
      if (each.shown !== shown) continue;
      const file = current.slice(0, bom) + text;
      const ids = [...result.matchAll(/ data-block-id="([^"]*)"/g)].map((found) => found[1]);
      const view = renderView(parseMarkdown(file, syntaxOf(before.options?.dialect)), { ...before.options, ids });
      const [start, rest] = apartAt(current, file);
      return view.file.hash === each.was ? { file, view, changes: [{ start: start - bom, end: current.length - rest - bom, text: file.slice(start, file.length - rest), kind: "undo" }], normalized: [], tier: 0 } : null;
    }
  }
  return null;
}

// What a file written with blank lines put into a fold was before them, kept with the blocks taken out under PARTED, the last few of them:
// { hash (the file written), start, end, text (its md[start, end) stood as `text` before), units (how many the page had) }. An undo of that
// change takes its block out again, and the file is to be as it was: the lines alone would stay, which no block says are not the author's.
const PARTED = "parted";
const PARTED_MOST = 20;

// A fold's titles as the file wrote them, under this name of its id: { titles: [{ hash (titleHash of what the page showed), md }] }, the last few.
const titleKey = (id) => `title:${id}`;
const wordsKey = (id) => `words:${id}`; // (so too the words of a text block with a formula or a ==highlight== in it)
const WORDS_MOST = 8192;
const formulaKey = (id) => `formula:${id}`; // (a formula block's sources, as its titles: { hash (its text's), md, prefix (its lines') })
const TITLES_MOST = 8;
const titleHash = (inner) => hashText(normalForm(inner.replace(/[\r\n]+/g, " "), { trim: true }));


// A code block's info strings as changes left and wrote them, under this name of its id: { infos: [{ was, made }] }, the last few.
const infoKey = (id) => `info:${id}`;
const INFOS_MOST = 8;

/** `made` (put's answer), what it is to be taken back to kept in `store`: of a file so written, and of one written on from it. */
export function keepParted(store, before, made) {
  if (!store || !made.view || made.view === before) return made;
  keepWrite(store, before, made);
  const list = store.get(PARTED) ?? [];
  const known = list.find((each) => each.hash === before.file.hash);
  let entry = null;
  if (made.changes[0]?.kind === "parted") {
    const [{ start, text, was }] = made.changes;
    entry = { start, end: start + text.length, text: was, units: before.units.length };
  } else if (known) {
    let [start, end] = [known.start, known.end];
    for (const change of made.changes) {
      const more = change.text.length - (change.end - change.start);
      // (Words put in at either edge are the block's there, none of what was put in.)
      if (change.end <= known.start) [start, end] = [start + more, end + more];
      else if (change.start >= known.start && change.end <= known.end && change.start < known.end) end += more;
      else if (change.start < known.end) return made;
    }
    entry = { ...known, start, end };
  }
  if (entry) store.set(PARTED, [...list.filter((each) => each.hash !== made.view.file.hash), { ...entry, hash: made.view.file.hash }].slice(-PARTED_MOST));
  return made;
}

// `made` in the file as it was before those lines were put in, where that shows the very page `made` does; else null.
function unparted(current, before, made, store) {
  const known = store?.get(PARTED)?.find((each) => each.hash === before.file.hash);
  if (!known || !made.view || made.view.units.length !== known.units) return null;
  const bom = before.file.bom ? 1 : 0;
  const file = current.slice(0, known.start + bom) + known.text + current.slice(known.end + bom);
  const view = renderView(parseMarkdown(file, syntaxOf(before.options?.dialect)), { ...made.view.options, ids: made.view.ids });
  return view.text === made.view.text ? { ...made, file, view, changes: [{ start: known.start, end: known.end, text: known.text, kind: "words" }] } : null;
}

// How many characters two texts begin with alike, and how many (of the rest) they end with.
function apartAt(one, other) {
  const most = Math.min(one.length, other.length);
  let head = 0;
  while (head < most && one[head] === other[head]) head++;
  let tail = 0;
  while (tail < most - head && one[one.length - 1 - tail] === other[other.length - 1 - tail]) tail++;
  return [head, tail];
}

// The blocks of the page (units of no parent, in the file's order), and of them the run from `first` to `last` widened to where a blank line
// parts it from what stands before and after: { tops, first, last, from, to (its place in `md`) }.
const topsOf = (view) => view.units.filter((unit) => unit.parent === null && unit.type !== "footnotes").sort((a, b) => a.start - b.start);
function partedRun(md, tops, first, last) {
  const parted = (index) => index <= 0 || index >= tops.length || /(?:\r\n|\n|\r)[ \t>]*(?:\r\n|\n|\r)/.test(md.slice(tops[index - 1].end, tops[index].start));
  while (!parted(first)) first--;
  while (!parted(last + 1)) last++;
  const at = (index, edge) => (index <= 0 || index >= tops.length ? edge : tops[index].start - tops[index].prefix.length);
  return { first, last, from: at(first, 0), to: at(last + 1, md.length) };
}

// Whether a change in a long file is one its compact folds leave no place for, told by the blocks around it alone: written into them, it is
// refused. (The whole file read again for each way of writing tried, before the way below, is what this spares.)
const LONG = 60_000;
function needsBreaks(current, before, result, options) {
  const parsed = before.parsed;
  if (current.length < LONG || !sameText(current, parsed) || !before.units.some((unit) => unit.type === "wrap")) return false;
  const { text } = before;
  const [head, tail] = apartAt(text, result);
  const tops = topsOf(before);
  const order = new Map(before.units.map((unit, ordinal) => [unit, ordinal]));
  const shownAt = (unit) => text.lastIndexOf("<", text.indexOf(` data-block-id="${before.ids[order.get(unit)]}"`));
  // (By halves: the last block that starts at or before the change.)
  let [low, high] = [0, tops.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (shownAt(tops[middle]) <= head) low = middle + 1;
    else high = middle;
  }
  const at = Math.max(0, low - 1);
  let end = at;
  while (end < tops.length && shownAt(tops[end]) < text.length - tail) end++;
  const run = partedRun(parsed.md, tops, Math.max(0, at - 1), end);
  if (run.first <= 0 || run.last + 1 >= tops.length || run.to - run.from > current.length / 4) return false;
  if (!tops.slice(run.first, run.last + 1).some((unit) => unit.type === "wrap")) return false;
  const [start, stop] = [shownAt(tops[run.first]), shownAt(tops[run.last + 1])];
  const part = parsed.md.slice(run.from, run.to);
  const view = renderView(parseMarkdown(part, syntaxOf(before.options?.dialect)), { ...before.options, ids: before.ids.slice(order.get(tops[run.first]), order.get(tops[run.last + 1])) });
  const place = view.text.indexOf(text.slice(start, stop));
  if (place < 0) return false;
  const changed = view.text.slice(0, place) + result.slice(start, result.length - (text.length - stop)) + view.text.slice(place + stop - start);
  return Boolean(putUnder(part, view, changed, { ...options, removed: removedOver(options.removed) }).refused);
}

// A change the file's compact folds leave no place for (`<details><summary>标题</summary>正文</details>` on one line, a paragraph
// after its words): written with the blank lines read into them (folds.mjs) put in, no more of them than it needs: those beside
// what changed, else those of the folds around it too, and each of them the file reads the same without taken out again. Null where the
// file has none there, or it cannot be written with them either (the refusal stands).
function putParted(current, before, result, options) {
  const folds = before.units.filter((unit) => unit.type === "wrap");
  if (!folds.length) return null;
  const syntax = syntaxOf(before.options?.dialect);
  const parsed = sameText(current, before.parsed) ? before.parsed : parseMarkdown(current, syntax);
  if (parsed.hash !== before.file.hash) return null;
  const { md } = parsed;
  // (None after the tag of an <aside> that opens with its emoji: under a blank line that is a word, iconOpening.)
  const led = new Set(folds.flatMap((unit) => (unit.wrap.tag === "aside" && unit.highlight.icon !== null ? [unit.wrap.open[1]] : [])));
  const breaks = foldBreaks(md, syntax).filter((cut) => !led.has(cut.at));
  if (!breaks.length) return null;
  // With those of `cuts` in: the same view of another text, the change written into that.
  const writing = (cuts) => {
    const text = cutText(md, cuts).text;
    const view = renderView(parseMarkdown(fileOf(text, parsed), syntax), { ...before.options, ids: before.ids });
    if (view.text !== before.text) return null;
    const removed = removedOver(options.removed);
    const made = putUnder(fileOf(text, parsed), view, result, { ...options, removed });
    return made.refused ? null : { made: withoutBreaks(md, cuts, made, syntax), removed };
  };
  // Where the change is: the blocks of the view its text differs at, and the one on either side.
  const text = before.text;
  const [head, tail] = apartAt(text, result);
  const order = new Map(before.ids.map((id, index) => [id, index]));
  let first = null;
  let last = null;
  for (const found of text.matchAll(/ data-block-id="([^"]*)"/g)) {
    const unit = before.units[order.get(found[1])];
    if (!unit) continue;
    if (first === null || found.index <= head) first = unit;
    if (found.index >= text.length - tail) {
      last = unit;
      break;
    }
  }
  const from = first?.start ?? 0;
  const to = Math.max(from, last?.start ?? md.length);
  const within = (start, end) => breaks.filter((cut) => cut.at + cut.remove >= start && cut.at <= end);
  const around = folds.filter((unit) => unit.start <= to && unit.end >= from);
  const beside = within(from, to);
  const all = within(around.reduce((least, unit) => Math.min(least, unit.start), from), around.reduce((most, unit) => Math.max(most, unit.end), to));
  const done = (beside.length ? writing(beside) : null) ?? (all.length > beside.length ? writing(all) : null);
  if (!done) return null;
  for (const [id, entry] of done.removed.own) options.removed?.set(id, entry);
  // (One change of the file: from the first character that differs to the last.)
  const file = done.made.file;
  const [start, rest] = apartAt(current, file);
  const bom = parsed.bom ? 1 : 0;
  return { ...done.made, changes: [{ start: start - bom, end: current.length - rest - bom, text: file.slice(start, file.length - rest), was: current.slice(start, current.length - rest), kind: "parted" }] };
}

// `made` (put's answer for `md` with `cuts` put in) with each of them the file reads the same without taken out again, one after another.
// Each is tried on the blocks around them alone, the whole file read once at the end; `made` as it is where that reads otherwise.
function withoutBreaks(md, cuts, made, syntax) {
  if (!made.view) return made;
  const { md: text, bom } = made.view.parsed;
  // Where each stands in the file written: { start, end, was (the file's own there: the indentation it took off) }; none a change touches (a
  // block new there stands on lines of its own, as every new one is written).
  const places = [];
  let shift = 0;
  for (const cut of cuts) {
    const start = cut.at + shift;
    const end = start + cut.text.length;
    shift += cut.text.length - cut.remove;
    let moved = 0;
    for (const change of made.changes) if (change.end < start) moved += change.text.length - (change.end - change.start);
    if (!made.changes.some((change) => change.end >= start && change.start <= end)) places.push({ start: start + moved, end: end + moved, was: md.slice(cut.at, cut.at + cut.remove) });
  }
  if (!places.length) return made;
  // The blocks of the page they stand among, and one on either side, from a blank line to a blank line.
  const tops = topsOf(made.view);
  const [low, high] = [places[0].start, places.at(-1).end];
  let first = tops.findIndex((unit) => unit.end >= low);
  if (first < 0) first = Math.max(0, tops.length - 1);
  const { from, to } = partedRun(text, tops, Math.max(0, first - 1), Math.min(tops.length - 1, tops.findLastIndex((unit) => unit.start <= high) + 1));
  const reading = (part, ids) => renderView(parseMarkdown(part, syntax), { ...made.view.options, ids });
  let part = text.slice(from, to);
  const shown = reading(part, null);
  let taken = 0;
  let off = 0;
  for (const place of places) {
    const less = part.slice(0, place.start - from - off) + place.was + part.slice(place.end - from - off);
    if (reading(less, shown.ids).text !== shown.text) continue;
    part = less;
    off += place.end - place.start - place.was.length;
    taken++;
  }
  if (!taken) return made;
  const file = fileOf(text.slice(0, from) + part + text.slice(to), { bom });
  const view = renderView(parseMarkdown(file, syntax), { ...made.view.options, ids: made.view.ids });
  return view.text === made.view.text ? { ...made, file, view } : made;
}

// An <aside> given a color (`recast`: the ids of them) or turned a quote or a callout, and changed inside at once: that first, its lines as they
// are under the marks of a quote (quotedAside), then the rest in what it made. Null where that is all there is, or where it cannot be so.
function quotedFirst(current, before, result, { on, trees: { old, tree, recast } }, options) {
  if (on.before !== before.text) return null;
  const held = (entry, map) => entry.children.filter((id) => !isIcon(map.get(id)));
  const turns = [...recast].map((id) => [old.get(id), tree.get(id)]);
  for (const [id, entry] of old) {
    if (tree.has(id) || on.view.units[entry.ordinal]?.wrap?.tag !== "aside") continue;
    const kids = held(entry, old);
    const come = tree.get(tree.get(kids[0])?.parent);
    if (come && !old.has(come.id) && quoteKind(come) && held(come, tree).join() === kids.join()) turns.push([entry, come]);
  }
  const edits = turns.flatMap(([from, to]) => {
    const [a, b] = [from.scan.node.sourceCodeLocation, to.scan.node.sourceCodeLocation];
    const icon = isPanel(to) ? null : old.get(from.children.find((id) => isIcon(old.get(id))))?.scan.node.sourceCodeLocation;
    return [[a.startTag, on.result.slice(b.startTag.startOffset, b.startTag.endOffset)], [a.endTag, `</${to.tag}>`], ...(icon ? [[icon, ""]] : [])];
  }).sort((a, b) => b[0].startOffset - a[0].startOffset);
  if (!edits.length) return null;
  const mid = edits.reduce((text, [at, words]) => text.slice(0, at.startOffset) + words + text.slice(at.endOffset), before.text);
  if (shownHash(mid) === shownHash(result)) return null;
  const removed = removedOver(options.removed);
  const first = putUnder(current, before, mid, { ...options, removed });
  if (first.refused || !first.view) return null;
  const made = putUnder(first.file, first.view, result, { ...options, removed });
  if (made.refused || !made.view) return null;
  for (const [id, entry] of removed.own) options.removed?.set(id, entry);
  const [start, rest] = apartAt(current, made.file);
  const bom = before.file.bom ? 1 : 0;
  return { ...made, changes: [{ start: start - bom, end: current.length - rest - bom, text: made.file.slice(start, made.file.length - rest), kind: "rewrite" }] };
}

function putUnder(current, before, result, options) {
  const given = result;
  if (result === before.text) return { file: current, view: null, changes: [], normalized: [], tier: 0 };
  // (Stage P2b of the plan: never HTML kept in the .md for what Markdown has not; a table's looks beyond GFM the file's note,
  // table-looks.mjs: `tables`, each table's in the page's order.)
  const asides = new Set(before.units.flatMap((unit, index) => (unit.wrap?.tag === "aside" ? [before.ids[index]] : [])));
  const aside = (id) => asides.has(id) || /^<aside/i.test(options.removed?.get(id)?.md ?? "");
  const degraded = degradeView(result, { obsidian: Boolean(before.options?.dialect?.obsidian), before: before.text, aside });
  result = degraded.text;
  if (result === before.text) return { file: current, view: before, changes: [], normalized: [], tier: 0 }; // all of it what Markdown has not: the file as it is
  // The text the view was made of, its parse kept with it (render.mjs `parsed`): that tree read again, never the same text
  // parsed again (2026-12-12: a second of each save at 1.4 MB). Any other text parsed, and stale unless its hash is the view's.
  // Each read in the syntax of the folder's dialect (a vault's ==highlights==, parse.mjs).
  const syntax = syntaxOf(before.options?.dialect);
  const parsed = sameText(current, before.parsed) && Boolean(before.parsed.obsidian) === syntax.obsidian ? before.parsed : parseMarkdown(current, syntax);
  if (parsed.hash !== before.file.hash) return { refused: [{ block: null, unit: null, reason: "stale" }] };
  const view = before.units.every((unit) => unit.node) && before.blocks.every((block) => block.atomAt) ? before : renderView(parsed, { ...before.options, ids: before.ids });
  const was = scan(before.text);
  const now = scan(result);
  // (Runs of aligned blocks, the file's `<div align>` and the engine's blocks of a look: planned as boxes of their own, align-runs.mjs.)
  const planned = alignPlan(view, was, now, before.text, result);
  if (planned?.reason) return { refused: [{ block: null, unit: null, reason: planned.reason }] };
  const on = planned ?? { view, was, now, before: before.text, result };
  // (Written whole: a container whose opening line cannot say what it shows now; an <aside> given a color, which has no place in one: `> [!highlight|yellow] 💡`.)
  const trees = compareTrees(on.view, on.was, on.now, on.before, on.result, (id, a, b) => {
    const unit = on.view.units[a.ordinal];
    return writtenAnew(unit, id, a, b, options.removed) ? "anew" : unit.wrap?.tag === "aside" && a.shell !== b.shell ? "recast" : null;
  });
  const apart = asides.size ? quotedFirst(current, before, given, { on, trees }, options) : null;
  if (apart) return apart;
  const ctx = context(parsed, on.view, on.was, on.now, on.before, on.result, trees, options);
  // (A run's box is none of the page's blocks: a change of it refused is its first block's.)
  const refusalsOf = (change) => refusalOf(change).map((each) => (planned?.blockOf.has(each.unit) ? { ...each, unit: planned.blockOf.get(each.unit) } : each));
  // (The embeds' sides a vault's alone: elsewhere a note's lines of them are someone's words, kept as they are, S8's check.)
  const vault = Boolean(before.options?.dialect?.obsidian);
  ctx.noteGoing = goingNote(parsed, degraded.tables, degraded.pictures, vault, degraded.images);
  const changes = plan(ctx);
  const early = changes.filter((change) => change.reason);
  if (early.length) return { refused: early.flatMap(refusalsOf) };
  for (let round = 0; round < 40; round++) {
    const splices = [];
    const refused = [];
    for (const change of changes) {
      ctx.attempt = change.attempts[change.at];
      const made = change.make(ctx.attempt);
      if (made.reason) {
        change.reason = made.reason;
        refused.push(change);
      } else splices.push(...made.splices.map((splice) => ({ ...splice, change })));
    }
    if (refused.length) return { refused: refused.flatMap(refusalsOf) };
    const applied = apply(ctx, splices);
    if (applied.overlap) return { refused: [...new Set(applied.overlap)].flatMap((change) => refusalsOf({ ...change, reason: "overlap" })) };
    if (applied.scope.length) return { refused: [...new Set(applied.scope)].flatMap((change) => refusalsOf({ ...change, reason: "scope" })) };
    let file = fileOf(applied.md, parsed);
    let parsedFile = parseMarkdown(file, syntax);
    // The engine's footnotes' area in the order the new file numbers them, its ids lined up so with the new view's units.
    const arranged = arrangeNotes(result, now, areaKeys(parsedFile.tree));
    const theirs = structureOf(arranged.text, arranged.scanned);
    const ids = theirs.units.map((unit) => unit.id);
    let written = renderView(parsedFile, { ...view.options, ids });
    // The tables' looks beyond GFM: the note the new file's tables, named by their places and header rows as it writes
    // them, take the engine's tables' looks from (written again only where what it says changes; table-looks.mjs).
    const note = noteSplice(parsedFile, written, degraded.tables, degraded.pictures, vault, degraded.images);
    let noteMade = null;
    const noted = (made) => {
      noteMade = made;
      file = fileOf(made.md, parsed);
      parsedFile = parseMarkdown(file, syntax);
      written = renderView(parsedFile, { ...view.options, ids });
    };
    if (note) noted(note);
    // Its scan never kept in the step's scope (blocks.mjs scanOnce: each round another text) but the round's that is written,
    // whose view the format scans next (formats.mjs shownOf).
    let writtenScan = scanOnce(written.text);
    let verdict = check(structureOf(written.text, writtenScan), theirs, ctx.touched, { bare: ctx.bare });
    // A note of no table's looks taken away, what was on either side of it read as one (two lists of one family): it stays
    // in its place, none of its lines left (noteSplice's `emptied`).
    if (!verdict.ok && note?.emptied) {
      noted(note.emptied);
      writtenScan = scanOnce(written.text);
      verdict = check(structureOf(written.text, writtenScan), theirs, ctx.touched, { bare: ctx.bare });
    }
    if (noteMade) applied.splices.push(noteMade.splice);
    if (verdict.ok) {
      keepScan(written.text, writtenScan);
      for (const [id, entry] of ctx.deleted) options.removed?.set(id, entry);
      return { file, view: written, changes: applied.splices.map(({ start, end, text, kind }) => ({ start, end, text, kind })), normalized: arranged.back(verdict.normalized), tier: Math.max(0, ...changes.map((change) => change.at)) };
    }
    // Each block that failed: its change a step further, or refused.
    const blamed = new Set();
    for (const mismatch of verdict.mismatches) for (const change of blame(ctx, changes, mismatch, ids)) blamed.add(change);
    if (blamed.size === 0) for (const change of changes) blamed.add(change);
    // Those that have a step left take it; when none has, they are refused.
    const movable = [...blamed].filter((change) => change.at + 1 < change.attempts.length);
    for (const change of movable) change.at++;
    const stuck = movable.length ? [] : [...blamed];
    if (stuck.length) return { refused: stuck.flatMap((change) => refusalsOf({ ...change, reason: "verify" })) };
  }
  return { refused: changes.flatMap((change) => refusalsOf({ ...change, reason: "verify" })) };
}

// The file's note of its tables' looks (table-looks.mjs) as the engine's tables have them (`looks`: degradeView's, in the page's
// order), each named by its place and its header row as the new file writes it (`written`: the new file's view, its tables'
// heads), and of its embeds' sides (`sides`: degradeView's `pictures`, S8; each embed put at a side named by its place among
// the page's embeds and its target), and of its pictures' crops (`crops`: degradeView's `images`, 052-md-image; each cropped
// picture named by its place among the page's picture blocks and its address as the new file writes it: `written.images`),
// against the note `parsed` (the new file's parse) holds: { md, splice, emptied } (the new Markdown, the note's
// splice of it; for one taken away, the same with it left in its place, none of its lines kept: put's where taking it away
// lets its two sides read as one) where it changes, null where it says the same (its bytes as they are). A new one goes at
// the file's end after a blank line; one of no table's looks goes with the blank line before it. Not in a vault (`vault` false)
// its lines of the embeds' sides are none of its own (a file moved out of a vault: kept as written, as any line of no look).
function noteSplice(parsed, written, looks, sides = [], vault = true, crops = []) {
  if (!Array.isArray(looks)) return null; // (no page's text read: the note as it is)
  const { md, eol } = parsed;
  const tables = looks.map((each, index) => (each && written.tables?.[index] ? { table: index + 1, head: written.tables[index].head, looks: each } : null)).filter(Boolean);
  const want = tables.length ? new Map(tables.map(({ table, head, looks: own }) => [table, { head, looks: own }])) : null;
  const pictures = vault ? (sides ?? []).map((each, index) => (each?.side && each.src ? { picture: index + 1, src: each.src, side: each.side } : null)).filter(Boolean) : [];
  const wantPictures = pictures.length ? new Map(pictures.map(({ picture, src, side }) => [picture, { src, side }])) : null;
  // (A crop whose picture the new file writes at another address, or none at its place: no line.)
  const images = (crops ?? []).map((each, index) => (each && written.images?.[index]?.src === each.src ? { image: index + 1, src: each.src, original: each.original, crop: each.crop } : null)).filter(Boolean);
  const wantImages = images.length ? new Map(images.map(({ image, src, original, crop }) => [image, { src, original, crop }])) : null;
  const node = noteNode(parsed, vault);
  const have = node ? readNote(node.value) : null;
  if (sameNote(have, want) && (!vault || samePictures(node ? readPictureSides(node.value) : null, wantPictures)) && sameCrops(node ? readPictureCrops(node.value) : null, wantImages)) return null;
  // Its lines of no look (someone's words in it, a later Gallery's looks) kept, before the tables' (noteRest); the embeds'
  // sides after the tables', the pictures' crops last.
  const text = writeNote(tables, eol, node ? noteRest(node.value, vault) : [], pictures, images);
  let start;
  let end;
  let put;
  let emptied = null;
  if (node && text !== null) {
    // Written again where it is.
    [start, end, put] = [node.position.start.offset, node.position.end.offset, text];
  } else if (node) {
    // Gone, with the blank lines before it and the line ending of the line before them (what follows it, its line's ending
    // and on, as it was: the spaces at the end of that line too); first in the file, with its line's ending and the blank
    // lines after it (the indentation of the line after them as it was). The line after it not blank (words written right
    // after `-->`): its lines with their ending, the blank lines before it kept, none: one in its place (what was before
    // it and what follows it never one paragraph). Where they would read as one all the same (two lists of one family on
    // either side), `emptied`: it stays in its place, its lines gone (`<!-- gallery` and `-->`, no note: readNote's null).
    const blank = (at) => /^[ \t]*(?:\r\n|\n|\r)$/.test(md.slice(at, lineEnd(md, at)));
    const from = lineStart(md, node.position.start.offset);
    const after = lineEnd(md, node.position.end.offset);
    end = node.position.end.offset;
    start = from;
    if (from > 0 && after < md.length && !blank(after)) {
      if (blank(lineBefore(md, from))) end = after;
    } else {
      for (;;) {
        if (start === 0) break;
        const before = lineBefore(md, start);
        const line = md.slice(before, start);
        if (/^[ \t]*(?:\r\n|\n|\r)$/.test(line)) {
          start = before;
          continue;
        }
        start -= /(?:\r\n|\n|\r)$/.exec(line)[0].length;
        break;
      }
      if (start === 0) {
        end = lineEnd(md, end);
        while (end < md.length && blank(end)) end = lineEnd(md, end);
      }
    }
    put = "";
    const [at, to, kept] = [node.position.start.offset, node.position.end.offset, `${NOTE_HEAD}${eol}-->`];
    emptied = { md: md.slice(0, at) + kept + md.slice(to), splice: { start: at, end: to, text: kept, kind: "looks" } };
  } else {
    if (text === null) return null;
    // New: at the file's end, after a blank line.
    [start, end] = [md.length, md.length];
    const ended = /[\r\n]$/.test(md);
    put = `${md.length ? (ended ? "" : eol) + eol : ""}${text}${ended || !md.length ? eol : ""}`;
  }
  return { md: md.slice(0, start) + put + md.slice(end), splice: { start, end, text: put, kind: "looks" }, emptied }; // (its offsets the text's after the other splices)
}

// The file's note of its tables' looks (`parsed`, parseMarkdown's): the last comment of its own that is one (readNote's; in a vault,
// `vault`, one of its embeds' sides alone too: readPictureSides'; one of its pictures' crops alone: readPictureCrops'), or null.
function noteNode(parsed, vault = true) {
  let node = null;
  for (const child of parsed.tree.children) if (child.type === "html" && child.value.startsWith("<!--") && (readNote(child.value) || (vault && readPictureSides(child.value)) || readPictureCrops(child.value))) node = child;
  return node;
}

// The note noteSplice takes away in this write (`looks`, `sides`, `crops`: degradeView's; none of the result's tables has any,
// none of its embeds a side, none of its pictures a crop, no line of no look in it), or null: no block that keeps two lists
// apart (apartInFile).
function goingNote(parsed, looks, sides = [], vault = true, crops = []) {
  if (!Array.isArray(looks) || looks.some(Boolean) || (vault && (sides ?? []).some((each) => each?.side)) || (crops ?? []).some(Boolean)) return null;
  const node = noteNode(parsed, vault);
  return node && !noteRest(node.value, vault).length ? node : null;
}

// Whether file `current` is the very text `parsed` (parseMarkdown's) was read of: its BOM and its Markdown, character for character.
const sameText = (current, parsed) => Boolean(parsed) && typeof current === "string" && typeof parsed.md === "string" && current.length === parsed.md.length + (parsed.bom ? 1 : 0) && current === fileOf(parsed.md, parsed);

// The engine's result (`text`, scanned `scanned`) with its footnotes' area's footnotes in the order `keys` says (the
// new file's, notes.mjs areaKeys: their identifiers, a repeated one again), each footnote's markup moved whole, the
// whitespace between them where it was: { text, scanned, back(indices) } (back: the indices of its text blocks, scan's,
// as those of `text`'s). The page keeps its area in the order it had (its script shows the numbers' order), never
// the file's to follow.
function arrangeNotes(text, scanned, keys) {
  const same = { text, scanned, back: (indices) => indices };
  const area = scanned.units.find((unit) => isArea(unit.node));
  if (!area) return same;
  const kids = scanned.units.filter((unit) => unit.parent === area.id).sort((a, b) => a.elStart - b.elStart);
  if (kids.length < 2) return same;
  const pool = new Map();
  for (const unit of kids) {
    const key = unit.attrs.find((entry) => entry.name === "data-md-footnote")?.value ?? null;
    pool.set(key, [...(pool.get(key) ?? []), unit]);
  }
  const order = [];
  for (const key of keys) {
    const next = pool.get(key)?.shift();
    if (next) order.push(next);
  }
  for (const unit of kids) if (!order.includes(unit)) order.push(unit);
  if (order.every((unit, index) => unit === kids[index])) return same;
  let out = text.slice(0, kids[0].elStart);
  const moves = [];
  order.forEach((unit, index) => {
    if (index > 0) out += text.slice(kids[index - 1].end, kids[index].elStart);
    moves.push({ from: unit.elStart, length: unit.end - unit.elStart, at: out.length });
    out += text.slice(unit.elStart, unit.end);
  });
  out += text.slice(kids.at(-1).end);
  const arranged = scanOnce(out); // a round's (blocks.mjs scanOnce): never kept in the step's scope
  const back = (offset) => {
    const move = moves.find((each) => offset >= each.at && offset < each.at + each.length);
    return move ? move.from + offset - move.at : offset;
  };
  const byStart = new Map(scanned.blocks.map((block) => [block.innerStart, block.id]));
  return { text: out, scanned: arranged, back: (indices) => indices.map((index) => byStart.get(back(arranged.blocks[index]?.innerStart ?? -1)) ?? index) };
}

const refusalOf = (change) => {
  const units = [...(change.units ?? [])];
  if (units.length === 0) return [{ block: change.block ?? null, unit: null, reason: change.reason }];
  return units.map((unit) => ({ block: change.block ?? null, unit: unit === "title" ? null : unit, reason: change.reason }));
};

// The changes a mismatch is laid to: those that touched its unit, else the nearest unit any change touched.
function blame(ctx, changes, mismatch, ids) {
  if (mismatch.unit === null || mismatch.unit === undefined) {
    if (mismatch.block !== null && mismatch.block !== undefined) return changes.filter((change) => change.units.has("title"));
    return changes;
  }
  const direct = changes.filter((change) => change.units.has(mismatch.unit));
  if (direct.length) return direct;
  const at = ids.indexOf(mismatch.unit);
  for (let distance = 1; distance < ids.length; distance++) {
    for (const index of [at - distance, at + distance]) {
      if (index < 0 || index >= ids.length) continue;
      const near = changes.filter((change) => change.units.has(ids[index]));
      if (near.length) return near;
    }
  }
  return changes;
}

// How many items, quotes and boxes the words of a block of `tree` stand in, each of which ends what they open (a `$$`: words.mjs headDollars).
function depthOf(tree, id) {
  let depth = 0;
  for (let entry = tree.get(id); entry; entry = tree.get(entry.parent)) if (["li", "blockquote", "div"].includes(entry.tag)) depth++;
  return depth;
}

// ---------- the context: what every change reads ----------

function context(parsed, view, was, now, beforeText, result, trees, options) {
  const md = parsed.md;
  const eol = parsed.eol;
  const mapped = new Map(view.blocks.map((block) => [block.at, block]));
  const ctx = {
    md, eol, parsed, view, was, now, before: beforeText, result, ...trees,
    dialect: view.options?.dialect ?? {},
    atoms: atomSources(view),
    removedStore: options.removed ?? null,
    deleted: new Map(),
    touched: new Set(),
    attempt: { tier: 0 },
    numbers: new Map(),
    bullets: new Map(),
    delimiters: new Map(),
    infoWritten: new Set(), // the code blocks whose info string a change writes (infoSplices): once each
  };
  // The addresses of the file's bare addresses (GFM's autolink literals and <…>): the only links whose address the check lets
  // follow their words (verify.mjs sameLinks), an address the engine kept for words the reader changed; never one the engine
  // changed itself, which the new file must read back exactly.
  ctx.bare = new Set(view.blocks.flatMap((block) => (block.elements ?? []).filter((element) => element.type === "a" && (element.form === "literal" || element.form === "angle")).map((element) => element.url)));
  ctx.unitOf = (id) => (ctx.old.has(id) ? view.units[ctx.old.get(id).ordinal] : null);
  ctx.mappedOf = (block) => (block ? mapped.get(block.innerStart) ?? null : null);
  ctx.innerOf = (text, block) => text.slice(block.innerStart, block.innerEnd);
  // A unit is as it was when its markup and words are, and (an item) its list is of the same kind.
  ctx.intact = (id) => {
    const [a, b] = [ctx.old.get(id), ctx.tree.get(id)];
    if (!a || !b || keyOf(a.scan.node) !== keyOf(b.scan.node)) return false;
    if (b.tag === "li") {
      const [pa, pb] = [ctx.old.get(a.parent), ctx.tree.get(b.parent)];
      if (!pa || !pb || listKind(pa) !== listKind(pb)) return false;
    }
    return true;
  };
  ctx.restoredLines = (id) => {
    const entry = ctx.removedStore?.get(id);
    const unit = ctx.tree.get(id);
    if (!entry || !unit || entry.viewHash !== hashText(keyOf(unit.scan.node, { ids: true }))) return null;
    return entry.md.split("\n");
  };
  // The engine's words of a unit's own text block as lines (or one line, `mode` "single"), copying the source of the
  // view's block of the same unit where it lines up.
  ctx.wordsOf = (id, { mode }) => {
    const entry = ctx.tree.get(id);
    const block = entry.text === null ? null : now.blocks[entry.text];
    if (!block) return { lines: [""] };
    const previous = ctx.old.get(id);
    const oldBlock = previous && previous.text !== null ? was.blocks[previous.text] : null;
    // Words that came from the block before it (the part a split took off): written as they were written there.
    const before = ctx.tree.get(id).parent === null ? ctx.roots : ctx.tree.get(ctx.tree.get(id).parent)?.children ?? [];
    const neighbour = before[before.indexOf(id) - 1];
    const donor = neighbour && ctx.old.get(neighbour)?.text !== null && ctx.old.get(neighbour)?.text !== undefined ? was.blocks[ctx.old.get(neighbour).text] : null;
    const own = depthOf(ctx.tree, id) >= depthOf(ctx.old, previous ? id : neighbour);
    return ctx.write(block, oldBlock, { mode, donors: [donor], own, lead: isTask(entry, ctx.tree.get(entry.parent)) ? "[ ] " : "" });
  };
  // Whether a paragraph that is as it was left an item or a quote its `$$` ended with, for other readers: its words written again then.
  ctx.letsOut = (id) => ctx.tree.get(id).tag === "p" && depthOf(ctx.tree, id) < depthOf(ctx.old, id) && Boolean(ownLines(md, ctx.unitOf(id))?.some(opensFormula));
  ctx.tokensOfOld = (oldBlock) => {
    const map = ctx.mappedOf(oldBlock);
    return oldBlock && map ? oldTokens(ctx.innerOf(beforeText, oldBlock), map) : null;
  };
  ctx.write = (block, oldBlock, { mode, cell = false, donors = [], references = false, own = false, lead = "" }) => {
    const now_ = newTokens(ctx.innerOf(result, block));
    let old = null;
    let compared = null;
    const map = ctx.mappedOf(oldBlock);
    if (oldBlock && map) {
      old = oldTokens(ctx.innerOf(beforeText, oldBlock), map);
      if (old) compared = compare(old, now_);
    }
    compared ??= { matchOld: [], matchNew: new Array(now_.length).fill(-1), hunks: [], links: [] };
    for (const donor of donors) if (donor && donor !== oldBlock) borrow(now_, compared, ctx.tokensOfOld(donor));
    const text = writeWords(now_, { ns: 0, ne: now_.length, style: "" }, old, compared, {
      md, tier: ctx.attempt.tier ?? 0, html: Boolean(ctx.attempt.html), angle: Boolean(ctx.attempt.angle), fresh: Boolean(ctx.attempt.fresh), mode, cell, breaks: Boolean(ctx.dialect.breaks), obsidian: Boolean(ctx.dialect.obsidian), tagsAsWords: Boolean(ctx.attempt.tagsAsWords), eol,
      markers: markersNear(view, map?.start ?? 0), atoms: ctx.atoms, lineStart: !references, references, own, lead,
    });
    if (typeof text !== "string") return text;
    return { lines: mode === "lines" ? text.split(LB) : [text] };
  };
  ctx.codeOf = (id) => {
    const entry = ctx.tree.get(id);
    const block = (entry.parts ?? []).map((at) => now.blocks[at]).find((each) => each.kind === "code");
    if (!block) return null;
    const tokens = newTokens(ctx.innerOf(result, block), { exact: true });
    return tokens.every((token) => token.t === "c") ? tokens.map((token) => token.ch).join("") : null;
  };
  ctx.texOf = (id) => {
    const entry = ctx.tree.get(id);
    const block = entry.text === null ? null : now.blocks[entry.text];
    if (!block) return null;
    const tokens = newTokens(ctx.innerOf(result, block), { code: true });
    if (!tokens.every((token) => token.t === "c")) return null;
    const text = tokens.map((token) => token.ch).join("");
    const found = /^\\\[([\s\S]*)\\\]$/.exec(text);
    return found ? found[1] : null;
  };
  // A cell's words (the engine's block `at`, the view's `oldAt` lined up with it): as written when they did not change.
  ctx.cellText = (at, oldAt) => {
    const block = now.blocks[at];
    if (!block) return "";
    const oldBlock = oldAt === undefined ? null : was.blocks[oldAt];
    if (oldBlock && ctx.innerOf(beforeText, oldBlock) === ctx.innerOf(result, block)) {
      const map = ctx.mappedOf(oldBlock);
      if (map && map.start >= 0) {
        const edges = contentEdges(md, { type: "tableCell", position: { start: { offset: map.start }, end: { offset: map.stop } } });
        if (edges) return md.slice(edges[0], edges[1]).trim();
      }
    }
    const written = ctx.write(block, oldBlock, { mode: "single", cell: true });
    if (written.reason) return written;
    return written.lines.join(" ");
  };
  ctx.tableStyle = (id) => tableStyleOf(md, ctx.unitOf(id));
  ctx.rawSource = (hash) => {
    for (const unit of view.units) {
      if (unit.node && hashText(md.slice(unit.start, unit.end)).slice(0, 8) === hash && view.text.includes(`data-md="${hash}" data-block-id="${unit.id}"`)) return ownLines(md, unit);
    }
    return null;
  };
  // The document's ways, nearest first where it has them.
  const nearest = (type) => view.units.find((unit) => unit.type === type);
  ctx.quoteMark = () => {
    const quote = view.units.find((unit) => unit.type === "blockquote" && unit.inside);
    return quote?.inside.at(-1).mark ?? "> ";
  };
  // A GitHub alert's type as the document writes its alerts (a callout's of a type: 0.5.2): in capitals (GitHub's own
  // examples) unless its first alert is in small letters (`[!callout]` and `[!highlight]` none of them).
  ctx.alertWord = (type) => {
    const written = view.units.find((unit) => unit.type === "blockquote" && unit.marker && CALLOUT_KINDS.includes(unit.written?.toLowerCase()))?.written;
    return written && written === written.toLowerCase() ? type.toLowerCase() : type.toUpperCase();
  };
  // A titled callout's title, the engine's words of its label on one line: { text } or { reason }. Its label is a text
  // part of the callout's (source/blocks.mjs: the title row no unit), never its own text block: read from its parts, the
  // view's label of the same callout lined up with it where it has one (a callout made anew with a title, a paste into a
  // vault of a highlight block whose emoji is its title: written, md-highlight's review; before, every new one's title
  // read empty and the write was refused).
  ctx.calloutTitle = (id) => {
    const labelOf = (entry, scanned) => (entry?.parts ?? []).map((at) => scanned.blocks[at]).find((block) => block?.kind === "calloutTitle") ?? null;
    const block = labelOf(ctx.tree.get(id), now);
    if (!block) {
      const words = ctx.wordsOf(id, { mode: "single" });
      return words.reason ? words : { text: words.lines.join(" ").trim() };
    }
    const words = ctx.write(block, labelOf(ctx.old.get(id), was), { mode: "single" });
    return words.reason ? words : { text: words.lines.join(" ").trim() };
  };
  // A disclosure's title (a text part of it, kind "label": source/blocks.mjs): { text } (a new one's plain words on one line), { words }
  // (as they are written, where they hold more than words: the title of one put back that `removed` no longer knows) or { reason };
  // a fold the file has: { was (its unit), words (its title's words written again, null while they are what they were) }.
  ctx.detailsTitle = (id) => {
    const labelOf = (entry, scanned) => (entry?.parts ?? []).map((at) => scanned.blocks[at]).find((each) => each?.kind === "label") ?? null;
    const block = labelOf(ctx.tree.get(id), now);
    if (!block) return { text: "" };
    const unit = ctx.unitOf(id);
    const old = unit?.type === "wrap" && unit.wrap.tag === "details" ? labelOf(ctx.old.get(id), was) : null; // (none a container of colons has: boxTitle)
    if (old && ctx.innerOf(beforeText, old) === ctx.innerOf(result, block)) return { was: unit, words: null };
    if (old) {
      const made = ctx.write(block, old, { mode: "single", references: true });
      return made.reason ? made : { was: unit, words: made.lines.join(" ").trim() };
    }
    const tokens = newTokens(ctx.innerOf(result, block));
    if (!tokens.every((token) => token.t === "c" && !token.style)) {
      const made = ctx.write(block, null, { mode: "single", references: true });
      return made.reason ? made : { words: made.lines.join(" ").trim() };
    }
    return { text: tokens.map((token) => token.ch).join("").replace(/[\r\n]+/g, " ").trim() };
  };
  // A container of colons' title (boxes.mjs), its words as its opening line takes them: { text } (undefined while they are what they were).
  ctx.boxTitle = (id) => {
    const labelOf = (entry, scanned) => (entry?.parts ?? []).map((at) => scanned.blocks[at]).find((each) => each?.kind === "label" || each?.kind === "calloutTitle") ?? null;
    const [old, block] = [labelOf(ctx.old.get(id), was), labelOf(ctx.tree.get(id), now)];
    if (!block || (old && ctx.innerOf(beforeText, old) === ctx.innerOf(result, block))) return {};
    const made = ctx.write(block, old, { mode: "single" });
    return made.reason ? made : { text: made.lines.join(" ").trim() };
  };
  ctx.ruleLine = () => {
    const rule = nearest("thematicBreak");
    return rule ? md.slice(rule.start, rule.end).trim() : "---";
  };
  ctx.fenceStyle = () => {
    for (const unit of view.units) {
      if (unit.type !== "code") continue;
      const found = /^(`{3,}|~{3,})/.exec(md.slice(unit.start, unit.start + 20).trimStart());
      if (found) return [found[1][0], found[1].length];
    }
    return ["`", 3];
  };
  // The character of the box of the done task `id` of the result, its box in the file `box` (itemMarker's; null for none): an `X`
  // or an `x` as it is; else the status of Obsidian's the item carries in a vault (li[data-md-task-char], `/`, `?`…: render.mjs),
  // which a click on its box takes off with its tick and the click's undo puts back with it (list/page.mjs check), so that a
  // `[/]` the page never clicked stays `/`, one clicked off and on again in one write is `x` as two of Obsidian's clicks write it,
  // and one written ` ` then undone is `/` again; else `x`.
  ctx.tickOf = (id, box) => {
    if (box && (box.char === "x" || box.char === "X")) return box.char;
    const value = ctx.dialect.obsidian ? ctx.tree.get(id)?.scan.node.attrs?.find((entry) => entry.name === TASK_STATUS)?.value : undefined;
    return isTaskStatus(value) ? value : "x";
  };
  // The character a done task's box is written anew with (an item moved, or its lines made again): tickOf's.
  ctx.checkedMark = (id) => {
    const unit = ctx.unitOf(id);
    return ctx.tickOf(id, unit && unit.type === "listItem" ? itemMarker(md, unit).box : null);
  };
  ctx.looseList = (id) => {
    const entry = ctx.old.get(id);
    if (!entry) return false;
    const items = entry.children.map((child) => ctx.unitOf(child));
    for (let index = 1; index < items.length; index++) {
      const gap = linesOf(md, lineAfter(md, items[index - 1].end), lineStart(md, items[index].start));
      if (gap.some((line) => blankLine(md, line.start, line.end, view.units[entry.ordinal].containers))) return true;
    }
    return false;
  };
  // Whether a list's items must take another marker than the one they have (beside a list of its family).
  ctx.markerChanged = (id) => {
    const entry = ctx.tree.get(id);
    if (!entry || (entry.tag !== "ul" && entry.tag !== "ol")) return false;
    const first = ctx.old.get(id)?.children.map((child) => ctx.unitOf(child)).find((unit) => unit?.type === "listItem");
    if (!first) return false;
    const marker = itemMarker(md, first);
    return entry.tag === "ol" ? marker.delimiter !== ctx.delimiters.get(id) : marker.bullet !== ctx.bullets.get(id);
  };
  // An item's marker in its list (the result's): { marker, spaces, todo }.
  ctx.markerOf = (itemId, listId) => {
    const list = ctx.tree.get(listId);
    const kind = listKind(list);
    const previous = ctx.unitOf(itemId);
    const own = previous && previous.type === "listItem" ? itemMarker(md, previous) : null;
    const sibling = list.children.map((child) => ctx.unitOf(child)).find((unit) => unit && unit.type === "listItem" && ctx.inPlace.has(unit.id));
    const near = sibling ? itemMarker(md, sibling) : null;
    const spaces = Math.max(1, own?.spaces || near?.spaces || 1);
    // A number as wide as the list writes its numbers with leading zeros (`001.`), else as it is.
    const like = near ?? own;
    const width = like?.number !== null && like?.digits > 1 && like.marker.startsWith("0") ? like.digits : 0;
    if (kind === "ordered") return { marker: `${String(ctx.numbers.get(itemId) ?? 1).padStart(width, "0")}${ctx.delimiters.get(listId) ?? "."}`, spaces, todo: false };
    return { marker: ctx.bullets.get(listId) ?? "-", spaces, todo: kind === "todo" };
  };
  return ctx;
}

// ---------- the plan: the changes, each a function of its attempt giving splices ----------

function plan(ctx) {
  const { md, old, tree, inPlace } = ctx;
  const changes = [];
  const add = (kind, units, attempts, make, extra = {}) => {
    const change = { kind, units: new Set(units), attempts, at: 0, make, ...extra };
    changes.push(change);
    return change;
  };
  const descendants = (id, map) => [id, ...(map.get(id)?.children ?? []).flatMap((child) => descendants(child, map))];

  // Lists: numbers, bullets and delimiters of every list of the result.
  numberLists(ctx);

  // The boxes that stay: the page, and every unit that stayed and holds others (the footnotes' area its own: below).
  const boxes = [{ owner: null, oldKids: ctx.oldRoots, newKids: ctx.roots }];
  for (const id of inPlace) {
    if (id === ctx.notes.old || ctx.anew.has(id)) continue;
    const [a, b] = [old.get(id), tree.get(id)];
    if (ctx.recast.has(id)) {
      const all = descendants(id, tree);
      for (const each of all) ctx.touched.add(each);
      add("rewrite", all, [...QUOTED_ATTEMPTS, ...BLOCK_ATTEMPTS], (attempt) => rewrite(ctx, id, attempt));
    } else if (a.children.length || b.children.length) boxes.push({ owner: id, oldKids: a.children, newKids: b.children });
  }
  const touchedLists = new Set();
  const depthOf = (id) => (id === null ? 0 : 1 + depthOf(old.get(id)?.parent ?? null));
  // A highlight block that stays (md-highlight): its icon no unit of its box (it has no line: it is on the block's first),
  // written as a change of its own, its emoji on that line given, changed or taken away (iconSplices).
  for (const box of boxes) {
    if (box.owner === null || !isPanel(old.get(box.owner))) continue;
    const [was, now] = [box.oldKids.find((id) => isIcon(old.get(id))) ?? null, box.newKids.find((id) => isIcon(tree.get(id))) ?? null];
    box.oldKids = box.oldKids.filter((id) => !isIcon(old.get(id)));
    box.newKids = box.newKids.filter((id) => !isIcon(tree.get(id)));
    const air = isAside(ctx, box.owner) && now === null ? asideAir(ctx, box) : null;
    if (air) add("icon", [box.owner, box.newKids[0]], [{}], () => air);
    if (was === now && (was === null || !ctx.own.includes(was))) continue;
    add("icon", [box.owner, ...[was, now].filter(Boolean)], [{}], () => iconSplices(ctx, box.owner, now));
  }
  for (const box of boxes) {
    const info = boxInfo(ctx, box);
    info.depth = depthOf(box.owner);
    const changedHere = box.newKids.some((id) => !inPlace.has(id)) || box.oldKids.some((id) => !inPlace.has(id));
    // A quote retyped (rewrapsIn): its own change, its `[!type]` line alone, else what it is (a unit gone, one come). In a
    // box that takes no unit gone or come (an item whose first line the quote shares: `- > quote`), its line alone.
    const rewraps = changedHere ? rewrapsIn(ctx, box) : [];
    const rewrapped = new Set(rewraps.flatMap((pair) => [pair.gone, pair.come]));
    const rewrap = (pair, fallback) => {
      const all = descendants(pair.come, tree);
      for (const id of all) ctx.touched.add(id);
      ctx.deleted.set(pair.gone, { viewHash: hashText(keyOf(old.get(pair.gone).scan.node, { ids: true })), md: (ownLines(md, ctx.unitOf(pair.gone)) ?? []).join("\n") });
      add("rewrap", [pair.gone, ...all], [...(isAside(ctx, pair.gone) ? QUOTED_ATTEMPTS : [{ marker: true }]), ...(fallback ? MADE_ATTEMPTS : [])], (attempt) => (attempt.quoted ? quotedAside(ctx, pair.gone, tree.get(pair.come), attempt) : attempt.marker ? rewrapSplices(ctx, pair.gone, pair.come) : fallback(pair)));
    };
    if (info.reason) {
      if (box.newKids.some((id) => !inPlace.has(id) && !rewrapped.has(id)) || box.oldKids.some((id) => !inPlace.has(id) && !rewrapped.has(id))) add("box", [box.owner ?? "title"], [{}], () => ({ reason: info.reason }));
      else for (const pair of rewraps) rewrap(pair, null);
      continue;
    }
    if (changedHere && info.kind === "list") touchedLists.add(box.owner);
    // Units put first in the box, before any that stayed.
    const firstStaying = box.newKids.findIndex((id) => inPlace.has(id));
    const startPlaced = firstStaying !== 0 && box.newKids.length > 0 && !(info.kind === "nest" && info.empty) && !(info.kind === "main" && info.empty);
    // Gone: runs of units next to each other with nothing but blank lines between.
    let run = [];
    const flush = () => {
      if (!run.length) return;
      const ids = run;
      run = [];
      const gone = ids.filter((id) => !tree.has(id));
      add("remove", ids, [{}, { separate: true }], ({ separate }) => removal(ctx, box, info, ids, { separate, keepBefore: startPlaced && ids[0] === box.oldKids[0] }), { block: null });
      for (const id of gone) ctx.deleted.set(id, { viewHash: hashText(keyOf(old.get(id).scan.node, { ids: true })), md: (keptLines(ctx, id) ?? []).join("\n") });
      if (box.newKids.length === 0 && gone.length === box.oldKids.length) keepBody(ctx, box, info, ids);
    };
    box.oldKids.forEach((id, index) => {
      if (!ctx.topRemoved.includes(id) || rewrapped.has(id)) return flush();
      if (run.length) {
        const previous = ctx.unitOf(box.oldKids[index - 1]);
        const gap = linesOf(md, lineAfter(md, previous.end), lineStart(md, ctx.unitOf(id).start));
        if (gap.some((line) => !blankLine(md, line.start, line.end, info.chain))) flush();
      }
      run.push(id);
    });
    flush();
    // Come: runs between units that stayed.
    let anchor = null;
    let pending = [];
    const place = (next) => {
      if (!pending.length) return;
      const ids = pending;
      const after = anchor;
      pending = [];
      const all = ids.flatMap((id) => descendants(id, tree));
      for (const id of all) ctx.touched.add(id);
      add("place", all, BLOCK_ATTEMPTS, (attempt) => placement(ctx, box, info, ids, after, next, attempt));
    };
    for (const id of box.newKids) {
      if (inPlace.has(id)) {
        place(id);
        anchor = id;
      } else if (rewrapped.has(id)) place(id);
      else pending.push(id);
    }
    place(null);
    for (const pair of rewraps) {
      rewrap(pair, () => {
        const gone = removal(ctx, box, info, [pair.gone], { keepBefore: startPlaced && pair.gone === box.oldKids[0] });
        if (gone.reason) return gone;
        const come = placement(ctx, box, info, [pair.come], pair.after, pair.next);
        return come.reason ? come : { splices: [...gone.splices, ...come.splices] };
      });
    }
    // Lists of one family side by side that were not (Markdown would read them as one): one takes the other marker,
    // the one the write touches anyway (made, moved or turned another kind), else the second.
    for (let index = 1; index < box.newKids.length; index++) {
      const [a, b] = [tree.get(box.newKids[index - 1]), tree.get(box.newKids[index])];
      if (!["ul", "ol"].includes(a.tag) || !["ul", "ol"].includes(b.tag) || !sameFamily(a, b)) continue;
      const before = box.oldKids.indexOf(a.id);
      const [wasA, wasB] = [old.get(a.id), old.get(b.id)];
      if (before >= 0 && box.oldKids[before + 1] === b.id && inPlace.has(a.id) && inPlace.has(b.id) && sameFamily(wasA, wasB)) continue;
      // Still apart in the file: a comment or a definition between them stays there (no unit of the page's).
      if (inPlace.has(a.id) && inPlace.has(b.id) && apartInFile(ctx, box, a.id, b.id)) continue;
      const marks = b.tag === "ol" ? ctx.delimiters : ctx.bullets;
      if (marks.get(a.id) !== marks.get(b.id)) continue;
      const busy = (id) => !inPlace.has(id) || ctx.own.includes(id);
      const changed = busy(a.id) && !busy(b.id) ? a.id : b.id;
      // Not the marker of the list on its other side either.
      const at = box.newKids.indexOf(changed);
      const sides = [box.newKids[at - 1], box.newKids[at + 1]].map((id) => tree.get(id)).filter((entry) => entry && ["ul", "ol"].includes(entry.tag) && sameFamily(entry, b));
      const taken = new Set(sides.map((entry) => marks.get(entry.id)));
      const other = (b.tag === "ol" ? [".", ")"] : ["-", "*", "+"]).find((mark) => !taken.has(mark));
      if (!other) continue;
      marks.set(changed, other);
      if (inPlace.has(changed)) touchedLists.add(changed);
    }
  }

  for (const box of boxes) headWords(ctx, box, changes, add);

  // The footnotes' area: its footnotes gone, each where the file has it, and those come, at the file's end.
  notesChanges(ctx, add, descendants);

  // Own markup that changed.
  const regenerated = new Set();
  // A container of colons' opening line (boxes.mjs): its type, its title and its `open`, one change of them all.
  const heads = new Map();
  for (const id of ctx.own) {
    if (ctx.recast.has(id)) continue;
    const [a, b] = [old.get(id), tree.get(id)];
    const unit = ctx.unitOf(id);
    // One its opening line cannot say what it shows now of, or one so written before and now undone: whole, in its place.
    if (ctx.anew.has(id)) {
      const all = descendants(id, tree);
      for (const each of all) {
        regenerated.add(each);
        ctx.touched.add(each);
      }
      ctx.deleted.set(id, { viewHash: hashText(keyOf(a.scan.node, { ids: true })), md: linesFrom(md, unit).join("\n"), anew: true });
      add("rewrite", all, BLOCK_ATTEMPTS, (attempt) => rewrite(ctx, id, attempt));
      continue;
    }
    if (isBox(unit)) {
      heads.set(id, null);
      continue;
    }
    // The footnotes' area and a footnote: the view's, their markup none of the reader's to change.
    if (unit.type === "footnotes" || unit.type === "footnoteDefinition") {
      add("own", [id], [{}], () => ({ reason: "unsupported" }));
      continue;
    }
    if (b.tag === "li" && a.tag === "li") {
      // A tick, and a task's mark (its box written or taken off: markerSplices), are its list's markers' to write; so is a
      // vault's status of Obsidian's (data-md-task-char, its value a JSON string in a shell: diff.mjs), which goes and comes with the tick.
      const rest = (entry) => entry.shell.replace(/\s*data-(?:checked|md-task)=""/g, "").replace(/\s*data-md-task-char="(?:[^"\\]|\\.)*"/g, "").replace(/\s+>/g, ">");
      if (rest(a) !== rest(b)) add("own", [id], [{}], () => ({ reason: "unsupported" }));
      touchedLists.add(b.parent);
      continue;
    }
    if (["ul", "ol"].includes(a.tag) && ["ul", "ol"].includes(b.tag)) {
      touchedLists.add(id);
      continue;
    }
    // A code block whose language, title row (doc-code--notitle) or author's wrapping (doc-code--nowrap) alone changed, its title's
    // words with them (the words below leave them to this): its fence's info string (infoSplices); an indented block written again.
    if (isCodeBox(a) && isCodeBox(b) && sameCodeShell(a, b)) {
      ctx.infoWritten.add(id);
      if (openingFence(md, unit.start)) add("info", [id], [{}], () => infoSplices(ctx, id, unit));
      else {
        regenerated.add(id);
        ctx.touched.add(id);
        add("rewrite", [id], MADE_ATTEMPTS, (attempt) => rewrite(ctx, id, attempt));
      }
      continue;
    }
    if (a.tag === "div" && /doc-md-raw/.test(a.shell)) {
      add("own", [id], [{}], () => ({ reason: "readonly" }));
      continue;
    }
    // A run of aligned blocks whose look changed (all its blocks given another: align-runs.mjs): its opening tag written again,
    // `<div align="right">` (wraps.mjs alignHead), every other byte as it was.
    if (unit.type === "wrap" && unit.wrap.tag === "div") {
      add("own", [id], [{}], () => (isAlignBox(a) && isAlignBox(b) ? alignOpenSplices(ctx, unit, boxLook(b.scan.node)) : { reason: "unsupported" }));
      continue;
    }
    // A container wrapped in HTML whose `open` alone changed (its file's: the page sends what it noted of the file, never the
    // reader's opening, page/view-state.mjs): that attribute of its opening tag, every other byte as it was.
    if (unit.type === "wrap") {
      const bare = (shell) => shell.replace(/ open="[^"]*"/, "");
      add("own", [id], [{}], () => (a.tag === b.tag && bare(a.shell) === bare(b.shell) ? wrapOpenSplices(ctx, unit, / open="/.test(b.shell)) : { reason: "unsupported" }));
      continue;
    }
    // A highlight block's icon: its block's change (iconSplices, above). Its color: what its brackets hold after the `|`.
    if (isIcon(a) && isIcon(b) && isPanel(old.get(a.parent))) continue;
    if (isPanel(a) || isPanel(b)) {
      const rest = (shell) => shell.replace(/^<div class=("[^"]*")/, "<div");
      const panel = isPanel(a) && isPanel(b) && rest(a.shell) === rest(b.shell) ? panelOf(ctx, b) : { reason: "unsupported" };
      add("color", [id], [{}], () => (panel.reason ? panel : colorSplice(ctx, unit, panel.color)));
      continue;
    }
    // A callout's type (its block menu's 类型, 无类型 among them: 0.5.2): the word in its brackets alone (calloutTypeSplices).
    if (isCalloutBox(a) || isCalloutBox(b)) {
      const rest = (shell) => shell.replace(new RegExp(` ${CALLOUT_KIND}="[^"]*"`), "");
      if (unit.marker && isCalloutBox(a) && isCalloutBox(b) && rest(a.shell) === rest(b.shell)) add("type", [id], [{}], () => calloutTypeSplices(ctx, unit, b));
      else add("own", [id], [{}], () => ({ reason: "unsupported" }));
      continue;
    }
    // A titled callout's type (the block menu's 类型): the word in its `[!type]` alone.
    if (unit.marker && a.tag === b.tag && a.tag === "blockquote") {
      const name = / data-md-callout="/.test(a.shell) ? "data-md-callout" : "data-md-alert";
      const type = (shell) => new RegExp(` ${name}="([^"]*)"`).exec(shell)?.[1];
      const rest = (shell) => shell.replace(new RegExp(` ${name}="[^"]*"`), "");
      if (rest(a.shell) === rest(b.shell) && type(b.shell)) {
        add("type", [id], [{}], () => typeSplice(ctx, unit, type(b.shell)));
        continue;
      }
    }
    if (unit.type === "listItem" || a.tag === "blockquote" || b.tag === "blockquote" || ["ul", "ol", "li"].includes(b.tag)) {
      add("own", [id], [{}], () => ({ reason: "unsupported" }));
      continue;
    }
    // A table whose looks alone changed (its column widths, cells' colors, frame…: what the file's note says, noteSplice):
    // none of its lines written, its words each in place as any cell's (the change a unit to lay a mismatch to).
    if (unit.type === "table" && looksAlone(a.scan.node, b.scan.node)) {
      add("looks", [id], [{}], () => ({ splices: [] }));
      continue;
    }
    // An embed of Obsidian's whose side alone changed (S8: what the file's note says, noteSplice): none of its line written.
    if (a.tag === "figure" && b.tag === "figure" && sideAlone(a.scan.node, b.scan.node)) {
      add("looks", [id], [{}], () => ({ splices: [] }));
      continue;
    }
    // A leaf block written again where it stands: a paragraph turned heading, a heading's level, a picture, a table.
    regenerated.add(id);
    ctx.touched.add(id);
    add("rewrite", [id], b.tag === "p" ? BLOCK_ATTEMPTS : MADE_ATTEMPTS, (attempt) => rewrite(ctx, id, attempt));
  }

  // A tick on an item that is no task (of a list that is no to-do list, not marked a task: a to-do list turned another
  // kind keeps its items' ticks on the page): Markdown has no way to hold it there. degrade.mjs takes it off before this
  // (stage P2b), so none is left here but what it could not read.
  for (const [id, entry] of tree) {
    if (entry.tag !== "li" || !/data-checked/.test(entry.shell)) continue;
    const list = tree.get(entry.parent);
    if (list && !isTask(entry, list)) add("own", [id], [{}], () => ({ reason: "unsupported" }));
  }

  // Words.
  for (const entry of ctx.words) {
    if (entry.id === "title") {
      ctx.touched.add("title");
      const attempts = ctx.view.title.source === "heading" ? TEXT_ATTEMPTS : MADE_ATTEMPTS;
      add("title", ["title"], attempts, (attempt) => titleSplices(ctx, entry, attempt));
      continue;
    }
    if (regenerated.has(entry.id)) continue;
    const unit = ctx.unitOf(entry.id);
    const owner = tree.get(entry.id);
    if (entry.parts) {
      if (!regenerated.has(entry.id)) add("words", [entry.id], [{}], () => ({ reason: "unsupported" }));
      continue;
    }
    const kind = entry.old.kind;
    if (isBox(unit) && (kind === "label" || kind === "calloutTitle")) {
      heads.set(entry.id, entry);
      continue;
    }
    // A code block's title: the inside of its title="…" (infoSplices), once for the block (its markup's change may have written it).
    if (kind === "codeTitle" && isCodeBox(owner)) {
      if (ctx.infoWritten.has(entry.id)) continue;
      ctx.infoWritten.add(entry.id);
      if (openingFence(ctx.md, unit.start)) add("info", [entry.id], [{}], () => infoSplices(ctx, entry.id, unit));
      else {
        regenerated.add(entry.id);
        ctx.touched.add(entry.id);
        add("rewrite", [entry.id], MADE_ATTEMPTS, (attempt) => rewrite(ctx, entry.id, attempt));
      }
      continue;
    }
    // A picture's caption (052-md-image): its words where the file's figure has them (`<figcaption>`, pictures.mjs), the
    // characters that changed written in place as an HTML block's are (html-words.mjs); a caption made or emptied, or one
    // of a figure written otherwise, the picture block written again (blocks.mjs: a figure, or a picture of none).
    if (kind === "mediaCaption") {
      const unit = ctx.unitOf(entry.id);
      const plain = (text, at) => newTokens(ctx.innerOf(text, at), { code: true }).map((token) => (token.t === "c" ? token.ch : null));
      const [was, now] = [plain(ctx.before, entry.old), plain(ctx.result, entry.now)];
      // (Its words' place in the file: in its value, a container's prefix before its line where it stands in one.)
      const value = unit?.type === "html" && unit.node?.position ? unit.node.value : null;
      const shown = value === null ? null : htmlPicture(value);
      const range = shown?.figure && shown.caption ? valueRange(ctx, unit, ...shown.captionAt) : null;
      ctx.touched.add(entry.id);
      // (Words the file's figure does not read as, a `&nbsp;` the page has as a space: the block written again, as below.)
      const made = range && !was.includes(null) && !now.includes(null) && now.join("").trim() && !/[\r\n\t]/.test(now.join("")) ? wordsSpliceAt(ctx.md, ...range, was.join(""), now.join("")) : null;
      if (made && !made.reason) {
        add("words", [entry.id], [{}], () => {
          const { from, to } = unitLines(ctx.md, unit);
          return { splices: [{ ...made, rank: 1, allowed: [from, to], kind: "words" }] };
        }, { block: ctx.was.blocks.indexOf(entry.old) });
      } else {
        regenerated.add(entry.id);
        add("rewrite", [entry.id], MADE_ATTEMPTS, (attempt) => rewrite(ctx, entry.id, attempt));
      }
      continue;
    }
    // A disclosure's title (a container wrapped in HTML, wraps.mjs): the characters of its summary's words that changed, written in
    // place as a paragraph's are, what a paragraph escapes a character reference (escape.mjs `references`); a summary put in
    // after `<details>` where it had none.
    if (kind === "label" && unit?.type === "wrap") {
      ctx.touched.add(entry.id);
      const { summary } = unit.wrap;
      const asWas = summary ? titleAsWas(ctx, entry, unit) : null;
      const allowed = [lineStart(md, unit.wrap.open[0]), lineAfter(md, unit.wrap.open[1])];
      add("words", [entry.id], summary ? [...(asWas === null ? [] : [{ asWas }]), ...TEXT_ATTEMPTS] : [{}], (attempt) => (attempt.asWas !== undefined ? { splices: [{ start: unit.wrap.written[0], end: unit.wrap.written[1], text: asWas, rank: 1, allowed, kind: "words" }] }
        : summary ? wordSplices(ctx, entry, unit, attempt) : wrapTitleSplices(ctx, entry, unit)), { block: ctx.was.blocks.indexOf(entry.old) });
      continue;
    }
    if (kind === "codeTitle" || kind === "field") {
      if (ctx.innerOf(ctx.result, entry.now).trim()) add("words", [entry.id], [{}], () => ({ reason: "unsupported" }));
      continue;
    }
    void owner;
    ctx.touched.add(entry.id);
    const block = ctx.was.blocks.indexOf(entry.old);
    // An HTML block's words (stage P2e): the characters that changed, where they are in its source (html-words.mjs).
    if (kind === "mdWords") {
      add("words", [entry.id], [{}], () => {
        const plain = (text, at) => newTokens(ctx.innerOf(text, at), { code: true }).map((token) => (token.t === "c" ? token.ch : null));
        const [was, now] = [plain(ctx.before, entry.old), plain(ctx.result, entry.now)];
        if (was.includes(null) || now.includes(null)) return { reason: "unsupported" };
        const made = htmlWordsSplice(ctx.md, unit?.node, entry.part, was.join(""), now.join(""));
        if (made.reason) return made;
        const { from, to } = unitLines(ctx.md, unit);
        return { splices: [{ ...made, rank: 1, allowed: [from, to], kind: "words" }] };
      }, { block });
      continue;
    }
    if (kind === "calloutTitle" && unit?.marker) {
      const asWas = calloutTitleAsWas(ctx, entry, unit);
      const line = [unit.marker[1], endOfLine(ctx.md, unit.marker[1])];
      const { from, to } = unitLines(ctx.md, unit);
      add("words", [entry.id], [...(asWas === null ? [] : [{ asWas }]), ...TEXT_ATTEMPTS], (attempt) => (attempt.asWas !== undefined ? { splices: [{ start: line[0], end: line[1], text: asWas, rank: 1, allowed: [from, to], kind: "words" }] }
        : wordSplices(ctx, entry, unit, attempt)), { block });
      continue;
    }
    if (kind === "code") add("code", [entry.id], CODE_ATTEMPTS, (attempt) => codeSplices(ctx, entry, unit, attempt), { block });
    else if (kind === "tex") {
      const asWas = formulaAsWas(ctx, entry, unit);
      add("code", [entry.id], [...(asWas === null ? [] : [{ asWas }]), ...FORMULA_ATTEMPTS], (attempt) => (attempt.anew || attempt.asWas !== undefined ? formulaSplices(ctx, entry, unit, attempt) : codeSplices(ctx, entry, unit, attempt)), { block });
    }
    else {
      const asWas = wordsAsWas(ctx, entry, unit);
      add("words", [entry.id], [...(asWas ? [{ asWas }] : []), ...(unit.type === "listItem" ? ITEM_ATTEMPTS : TEXT_ATTEMPTS)], (attempt) => (attempt.asWas ? { splices: [attempt.asWas] } : wordSplices(ctx, entry, unit, attempt)), { block });
    }
  }

  for (const [id, entry] of heads) {
    const asWas = headAsWas(ctx, id);
    if (entry) ctx.touched.add(id);
    add("words", [id], [...(asWas === null ? [] : [{ asWas }]), ...(entry ? TEXT_ATTEMPTS : [{}])], (attempt) => headSplices(ctx, id, entry, attempt), { block: entry ? ctx.was.blocks.indexOf(entry.old) : null });
  }

  // The markers of the items that stayed in lists the write touched.
  for (const id of touchedLists) {
    if (!id || !inPlace.has(id) || !["ul", "ol"].includes(tree.get(id)?.tag)) continue;
    add("markers", tree.get(id).children.filter((child) => inPlace.has(child)), [{}], () => markerSplices(ctx, id));
  }
  return changes;
}

// A paragraph that stays, first in its quote once what stood before it is gone, whose words would make a callout of the quote there
// (`[!tip] 甲` after a first paragraph: opensQuote): a backslash before them, so that they stay its words, taken off again where
// something is put before it (an undo). Where its own words change too, beside theirs (one written anew has its escapes from there).
function headWords(ctx, box, changes, add) {
  const { md, old, tree } = ctx;
  if (box.owner === null || old.get(box.owner).tag !== "blockquote" || ctx.unitOf(box.owner).marker || box.oldKids[0] === box.newKids[0]) return;
  for (const [id, first] of [[box.newKids[0], true], [box.oldKids[0], false]]) {
    if (!ctx.inPlace.has(id) || old.get(id).tag !== "p" || tree.get(id).tag !== "p") continue;
    const { start, end } = ctx.unitOf(id);
    const line = md.slice(start, Math.min(end, endOfLine(md, start)));
    const { from, to } = unitLines(md, ctx.unitOf(id));
    const mark = first ? (opensQuote(line, ctx.dialect) && /^\[![^\]]*\]/.exec(line)?.[0]) : ctx.removedStore?.get(`head:${id}`)?.mark;
    if (!mark || (!first && !line.startsWith(`\\${mark}`)) || !ctx.innerOf(ctx.result, ctx.now.blocks[tree.get(id).text]).startsWith(mark)) continue;
    if (first) ctx.deleted.set(`head:${id}`, { mark });
    const anew = () => changes.some((change) => change.kind === "words" && change.units.size === 1 && change.units.has(id) && change.attempts[change.at].layer === 3);
    add("words", [id, box.owner], [{}], () => ({ splices: anew() ? [] : [{ start, end: first ? start : start + 1, text: first ? "\\" : "", rank: 1, allowed: [from, to], kind: "words" }] }));
  }
}

// Whether two units of a box that stay in their places (`a` before `b` in the file) have something between them in the file
// that stays there: a block no unit of the page's (a comment, a link's definition: render.mjs hidden; not the tables' note
// the write takes away, `ctx.noteGoing`) or a unit that stays in its own place (a footnote's definition, the area's). Two
// lists of one family it stands between never read as one.
function apartInFile(ctx, box, a, b) {
  const [first, second] = [ctx.unitOf(a)?.node, ctx.unitOf(b)?.node];
  const parent = box.owner === null ? ctx.parsed.tree : ctx.unitOf(box.owner)?.node;
  if (!first?.position || !second?.position || !Array.isArray(parent?.children)) return false;
  const [from, to] = [first.position.end.offset, second.position.start.offset];
  // What goes with the write: each unit gone, all it spans (a disclosure's or an aligned run's HTML blocks too, around its blocks:
  // wraps.mjs, align-runs.mjs), and the note going.
  const gone = ctx.view.units.filter((unit) => unit.node?.position && !ctx.inPlace.has(unit.id)).map((unit) => unit.node.position);
  if (ctx.noteGoing?.position) gone.push(ctx.noteGoing.position);
  const going = (node) => gone.some((at) => node.position.start.offset >= at.start.offset && node.position.end.offset <= at.end.offset);
  return parent.children.some((node) => node.position && node.position.start.offset >= from && node.position.end.offset <= to && !going(node));
}

// The numbers, bullets and delimiters of every list of the result: an ordered list's numbers by the way it counted
// (all the same, counting on from its start, or irregular), its first item its start; a list's marker the one its
// items have, a new list's the nearest list's of its kind, else - and . (a list side by side with one of its family
// takes the other: plan()).
function numberLists(ctx) {
  const { md, tree, old } = ctx;
  for (const [id, entry] of tree) {
    if (entry.tag !== "ol" && entry.tag !== "ul") continue;
    const before = old.get(id);
    const items = before && (before.tag === "ol") === (entry.tag === "ol") ? before.children.map((child) => ctx.unitOf(child)).filter((unit) => unit?.type === "listItem") : [];
    const markers = items.map((unit) => itemMarker(md, unit));
    // A list put back (an undone delete: `removed`): the marker its bytes have (blocks.mjs generate writes those bytes while
    // it keeps it).
    const restored = before ? null : /^\s*(?:([-+*])|\d{1,9}([.)]))/.exec(ctx.restoredLines(id)?.[0] ?? "");
    if (entry.tag === "ul") {
      ctx.bullets.set(id, markers[0]?.bullet ?? restored?.[1] ?? nearestMarker(ctx, false) ?? "-");
      continue;
    }
    ctx.delimiters.set(id, markers[0]?.delimiter ?? restored?.[2] ?? nearestMarker(ctx, true) ?? ".");
    const start = Number(/(?:^| )start="(\d+)"/.exec(entry.shell)?.[1] ?? 1);
    const numbers = markers.map((each) => each.number);
    const same = numbers.length > 1 && numbers.every((number) => number === numbers[0]);
    const counting = numbers.every((number, index) => number === numbers[0] + index);
    const oldNumber = new Map(items.map((unit, index) => [unit.id, numbers[index]]));
    let previous = start - 1;
    entry.children.forEach((child, index) => {
      let number;
      if (index === 0) number = start;
      else if (same) number = numbers[0];
      else if (counting || numbers.length === 0) number = start + index;
      else number = ctx.inPlace.has(child) && oldNumber.has(child) ? oldNumber.get(child) : previous + 1;
      ctx.numbers.set(child, number);
      previous = number;
    });
  }
}
const nearestMarker = (ctx, ordered) => {
  for (const unit of ctx.view.units) {
    if (unit.type !== "listItem") continue;
    const marker = itemMarker(ctx.md, unit);
    if (ordered && marker.delimiter) return marker.delimiter;
    if (!ordered && marker.bullet) return marker.bullet;
  }
  return null;
};

// ---------- the footnotes' area ----------

// The area's footnotes that went (deleted on the page: each run of them the file has side by side, but for blank lines,
// one removal, its lines and one blank line beside them) and those that came (new: their lines at the file's end, in the
// area's order; put back by an undo, the very bytes taken out where they were, after the unit they followed, while it
// stays: `restore` in `removed`). A footnote that stayed is where the file has it, whatever its place in the area (diff.mjs).
function notesChanges(ctx, add, descendants) {
  const { md, old, tree, inPlace, notes } = ctx;
  const oldKids = notes.old === null ? [] : old.get(notes.old).children;
  const newKids = notes.now === null ? [] : tree.get(notes.now).children;
  const gone = oldKids.filter((id) => !inPlace.has(id)).map((id) => ctx.unitOf(id)).sort((a, b) => a.start - b.start);
  const runs = [];
  for (const unit of gone) {
    const last = runs.at(-1)?.at(-1);
    const gap = last ? linesOf(md, lineAfter(md, last.end), lineStart(md, unit.start)) : null;
    if (gap && gap.every((line) => blankLine(md, line.start, line.end, []))) runs.at(-1).push(unit);
    else runs.push([unit]);
  }
  const area = ctx.view.units.findIndex((unit) => unit.type === "footnotes");
  for (const run of runs) {
    const ids = run.map((unit) => unit.id);
    const range = noteRange(ctx, run);
    add("remove", ids, [{}], () => (range.reason ? range : { splices: [{ start: range.from, end: range.to, text: "", rank: 2, allowed: [range.from, range.to], kind: "remove" }] }), { block: null });
    // Where it was: after the unit of the page or the area whose lines end last before it (none: put back at the end).
    const anchor = range.reason ? null : ctx.view.units.filter((unit) => (unit.parent === null || unit.parent === area) && unit.type !== "footnotes" && !ids.includes(unit.id) && lineAfter(md, unit.end) <= range.from)
      .reduce((best, unit) => (!best || unit.end > best.end ? unit : best), null);
    const restore = anchor ? { anchor: anchor.id, offset: range.from - lineAfter(md, anchor.end), text: md.slice(range.from, range.to), ids } : null;
    for (const unit of run) ctx.deleted.set(unit.id, { viewHash: hashText(keyOf(old.get(unit.id).scan.node, { ids: true })), md: (ownLines(md, unit) ?? []).join("\n"), restore });
  }
  const come = newKids.filter((id) => !inPlace.has(id));
  if (come.length === 0) return;
  const all = come.flatMap((id) => descendants(id, tree));
  for (const id of all) ctx.touched.add(id);
  add("place", all, MADE_ATTEMPTS, () => notePlacement(ctx, come));
}

// What a run of footnotes gone takes: their lines, and the blank line after them (else the one before): { from, to }.
function noteRange(ctx, run) {
  const { md } = ctx;
  if (run.some((unit) => unitLines(md, unit).shared || (unit.containers ?? []).length)) return { reason: "shared" };
  let from = unitLines(md, run[0]).from;
  let to = unitLines(md, run.at(-1)).to;
  const afterEnd = lineEnd(md, to);
  const beforeStart = from > 0 ? lineBefore(md, from) : -1;
  if (to < md.length && blankLine(md, to, afterEnd, [])) to = afterEnd;
  else if (beforeStart >= 0 && blankLine(md, beforeStart, from, [])) from = beforeStart;
  return { from, to };
}

// New footnotes at the file's end, after a blank line (none when the file ends with footnotes written one right under
// another: then so are these), a blank line between two (or none, so).
function notePlacement(ctx, ids) {
  const { md, eol, tree, inPlace } = ctx;
  const splices = [];
  // Put back whole where they were: every footnote a removal took together, after the unit they followed (still in its
  // place, nothing but blank lines between them as then).
  const back = new Set();
  for (const id of ids) {
    const restore = ctx.removedStore?.get(id)?.restore;
    if (!restore || back.has(id) || !restore.ids.every((each) => ids.includes(each) && ctx.restoredLines(each))) continue;
    const anchor = inPlace.has(restore.anchor) && !ctx.topRemoved.includes(restore.anchor) ? ctx.unitOf(restore.anchor) : null;
    const at = anchor ? lineAfter(md, anchor.end) : -1;
    if (at < 0 || !/^[ \t\r\n]*$/.test(md.slice(at, at + restore.offset)) || at + restore.offset > md.length) continue;
    const text = restore.text;
    splices.push({ start: at + restore.offset, end: at + restore.offset, text, rank: 1, allowed: [at + restore.offset, at + restore.offset], kind: "place" });
    for (const each of restore.ids) back.add(each);
  }
  ids = ids.filter((id) => !back.has(id));
  if (ids.length === 0) return { splices };
  void tree;
  const made = [];
  for (const id of ids) {
    const lines = generate(ctx, id);
    if (lines.reason) return lines;
    made.push(lines.lines);
  }
  // The file's last footnotes written one right under another, nothing after them: the new ones so too.
  const defs = ctx.view.units.filter((unit) => unit.type === "footnoteDefinition" && (unit.containers ?? []).length === 0).sort((a, b) => a.start - b.start);
  const tail = defs.at(-1);
  const tight = Boolean(tail && defs.length > 1 && linesOf(md, lineAfter(md, defs.at(-2).end), lineStart(md, tail.start)).length === 0 && /^\s*$/.test(md.slice(tail.end)));
  const body = made.map((lines) => lines.join(eol)).join(tight ? eol : eol + eol);
  // Put in at the file's very end (a footnote taken out there at once ends where this goes in).
  const at = md.length;
  let lead = "";
  if (at > 0 && !/[\r\n]$/.test(md)) lead += eol;
  if (at > 0 && !tight && !/(?:^|[\r\n])[ \t]*(?:\r\n|\n|\r)$/.test(md)) lead += eol;
  return { splices: [...splices, { start: at, end: at, text: lead + body + eol, rank: 1, allowed: [at, at], kind: "place" }] };
}

// ---------- boxes ----------

// Where the words on a highlight block's or a callout's marker line start (render.mjs `wordsAt`), or null for none.
const wordsAtOf = (unit) => unit?.highlight?.wordsAt ?? unit?.wordsAt ?? null;
// Whether unit `id` of the view is an `<aside>` of the file (render.mjs `aside`).
const isAside = (ctx, id) => ctx.unitOf(id)?.wrap?.tag === "aside";
// The unit of a highlight block or a callout of no type (`owner`, the view's) whose words start on its marker line (`> [!highlight]
// 💡 一行写完`, `> [!callout] 一行写完`: its first paragraph, render.mjs quoteHead `onMark`), or null.
function onMarkOf(ctx, owner) {
  const unit = ctx.unitOf(owner);
  const at = wordsAtOf(unit);
  if (at === null) return null;
  const first = ctx.old.get(owner).children.find((id) => !isIcon(ctx.old.get(id)));
  return first !== undefined && ctx.unitOf(first)?.start === at ? first : null;
}
// Where a highlight block's marker line holds no more of its mark: past its emoji, else past its `]`.
const markEndOf = (unit) => unit.highlight?.iconAt?.[1] ?? unit.marker[1];
// The end of the line that ends at `to` (a line's start, or the text's end), its ending left out.
const textEnd = (md, to) => {
  let end = to;
  while (end > 0 && (md[end - 1] === "\n" || md[end - 1] === "\r")) end--;
  return end;
};
// A unit's lines without its containers' prefixes (ownLines), the block on a highlight block's marker line its words from where
// they start (what a reader's undo puts back of it: `ctx.removed`); null where they cannot be read so.
function keptLines(ctx, id) {
  const { md } = ctx;
  const unit = ctx.unitOf(id);
  const own = ownLines(md, unit);
  const owner = ctx.old.get(id)?.parent ?? null;
  if (own || owner === null || onMarkOf(ctx, owner) !== id) return own;
  const { from, to } = unitLines(md, unit);
  return linesOf(md, from, to).map((line, index) => md.slice(index === 0 ? unit.start : skipPrefix(md, line.start, unit.containers ?? []), line.start + line.text.length));
}

// A box that stays: its kind, its containers (a blank line in it has nothing past their prefixes), the prefixes of a
// line put in it, whether it is a tight list, where a unit put first in it goes.
function boxInfo(ctx, box) {
  const { md, view, old } = ctx;
  if (box.owner === null) {
    let start;
    if (box.oldKids.length) start = unitLines(md, ctx.unitOf(box.oldKids[0])).from;
    else if (view.title.source === "heading") start = lineAfter(md, view.title.end);
    else if (view.frontMatter) start = lineAfter(md, view.frontMatter.end);
    else start = 0;
    return { kind: "main", chain: [], prefixes: { first: "", rest: "", blank: "" }, start, empty: box.oldKids.length === 0 };
  }
  const entry = old.get(box.owner);
  const unit = view.units[entry.ordinal];
  const firstOld = box.oldKids.length ? ctx.unitOf(box.oldKids[0]) : null;
  // A footnote: its blocks under its 4-space indent, its first block's first line its label's (nothing goes before it).
  if (unit.type === "footnoteDefinition") return { kind: "note", chain: unit.inside, prefixes: prefixesOf(unit.inside), start: firstOld ? unitLines(md, firstOld).from : null, empty: !firstOld };
  // A highlight block whose first block begins on its marker line (`> [!highlight] 💡 一行写完`, render.mjs `onMark`): a quote's
  // box, that block's words where they are, a block put before it on a line of its own after that line (placement), that block
  // gone from the mark's end (removal), turned another kind on a line of its own (rewrite).
  const mark = isPanel(entry) || isCalloutBox(entry) ? onMarkOf(ctx, box.owner) : null;
  if (mark !== null && box.oldKids[0] === mark) return { kind: unit.type === "wrap" ? "wrap" : "quote", chain: unit.inside, prefixes: prefixesOf(unit.inside), start: markEndOf(unit), headed: false, empty: false, onMark: mark, markEnd: markEndOf(unit) };
  // A container wrapped in HTML (wraps.mjs: a disclosure, `<details>` … `</details>`): its blocks between its two HTML blocks, under
  // the prefixes it stands in (it adds none); one put in an empty one goes after a blank line under its opening (placement).
  // (Between two lines of colons, boxes.mjs, right under its opening: those lines need no blank one beside them.)
  if (unit.type === "wrap") return { kind: "wrap", chain: unit.inside, prefixes: prefixesOf(unit.inside), start: firstOld ? unitLines(md, firstOld).from : lineAfter(md, unit.wrap.first ?? unit.wrap.open[1]), empty: !firstOld, colons: isBox(unit), headed: isBox(unit) && !firstOld };
  if (firstOld && unitLines(md, firstOld).shared) return { reason: "shared" };
  if (entry.tag === "ul" || entry.tag === "ol") {
    return { kind: "list", chain: unit.containers, prefixes: prefixesOf(unit.containers), start: firstOld ? unitLines(md, firstOld).from : null, tight: !ctx.looseList(box.owner) };
  }
  // A quote, a callout (a quote of `[!WARNING]` or `[!callout]` in the file), an Obsidian callout (a quote of its type in the
  // view), a highlight block (a quote of `[!highlight]` in the file, its icon none of its box's units: plan()): its blocks under
  // its mark; one put first in a callout or a highlight block holding none goes on the line after its `[!TYPE]` line (`headed`:
  // written right under it or after a blank line of the mark, blocks.mjs underHead).
  if (entry.tag === "blockquote" || isPanel(entry) || isCalloutBox(entry)) {
    const start = firstOld ? unitLines(md, firstOld).from : unit.marker ? lineAfter(md, unit.marker[1]) : null;
    return { kind: "quote", chain: unit.inside, prefixes: prefixesOf(unit.inside), start, headed: Boolean(unit.marker) && !firstOld, empty: !firstOld };
  }
  if (entry.tag === "li") {
    const textEnd = lineAfter(md, unit.node.children[0]?.type === "paragraph" ? unit.node.children[0].position.end.offset : lineEnd(md, unit.start) - 1);
    return { kind: "nest", chain: unit.inside, prefixes: prefixesOf(unit.inside), start: firstOld ? unitLines(md, firstOld).from : textEnd, empty: !firstOld };
  }
  return { reason: "unsupported" };
}

// The lines of units gone from a box: their lines, and one blank line beside them.
function removal(ctx, box, info, ids, { keepBefore = false, separate = false } = {}) {
  const { md } = ctx;
  const units = ids.map((id) => ctx.unitOf(id));
  // The first block of a highlight block on its marker line (and those after it in the run): from the mark's end (its emoji's)
  // to the last one's end, the line ending after it kept (`> [!highlight] 💡` left, the box's next block where it was).
  if (info.onMark && ids[0] === info.onMark) {
    if (units.slice(1).some((unit) => unitLines(md, unit).shared)) return { reason: "shared" };
    const end = textEnd(md, unitLines(md, units.at(-1)).to);
    return { splices: [{ start: info.markEnd, end, text: "", rank: 2, allowed: [info.markEnd, end], kind: "remove" }] };
  }
  if (units.some((unit) => unitLines(md, unit).shared)) return { reason: "shared" };
  let from = unitLines(md, units[0]).from;
  let to = unitLines(md, units.at(-1)).to;
  // Units put first in the box go where the first of these starts: the blank line before stays, between them and
  // what comes before the box.
  if (keepBefore) {
    if (box.oldKids.indexOf(ids.at(-1)) < box.oldKids.length - 1 && !(info.kind === "list" && info.tight)) {
      const afterEnd = lineEnd(md, to);
      if (to < md.length && blankLine(md, to, afterEnd, info.chain)) to = afterEnd;
    }
  } else if (!(info.kind === "list" && info.tight)) {
    const afterEnd = lineEnd(md, to);
    const blankAfter = to < md.length && blankLine(md, to, afterEnd, info.chain);
    const beforeStart = from > 0 ? lineBefore(md, from) : -1;
    const blankBefore = beforeStart >= 0 && blankLine(md, beforeStart, from, info.chain);
    const last = box.oldKids.indexOf(ids.at(-1)) === box.oldKids.length - 1;
    // The last of a box inside another: the blank line after it is the outer box's, between its blocks.
    if (blankAfter && !last) to = afterEnd;
    else if (blankBefore) from = beforeStart;
    else if (blankAfter && info.kind === "main") to = afterEnd;
  }
  // A block itself can be the only boundary between two paragraphs. If the exact cut
  // failed the read-back check, keep a blank line at the cut without altering either neighbour. (None beside a disclosure's opening or
  // closing, which are blocks of their own wherever they stand: folds.mjs.)
  const tagged = info.kind === "wrap" && (box.oldKids[0] === ids[0] || box.oldKids.at(-1) === ids.at(-1));
  const between = separate && !tagged && info.kind !== "list" && touchesBefore(md, from, info.chain) && touchesAfter(md, to, info.chain);
  const text = between ? info.prefixes.blank + ctx.eol : "";
  return { splices: [{ start: from, end: to, text, rank: 2, allowed: [from, to], kind: "remove" }] };
}

// All a callout holds gone at once (or a container of colons, boxes.mjs): its lines under its `[!type]` line as they are, the blank line of the
// mark over them and each line's own `>` too, kept by the callout's id (`body:<id>`), so that an undo that puts the same blocks back writes them again
// (keptBody; their own sources alone say neither).
const bodyKey = (id) => `body:${id}`;
function keepBody(ctx, box, info, ids) {
  const head = info.colons ? ctx.unitOf(box.owner).wrap.open : info.kind === "quote" && !info.onMark ? ctx.unitOf(box.owner)?.marker : null;
  if (!head) return;
  const range = removal(ctx, box, info, ids).splices?.[0];
  const start = lineAfter(ctx.md, head[1]);
  if (range && range.start >= start) ctx.deleted.set(bodyKey(box.owner), { ids, prefix: info.prefixes.first, before: ctx.md.slice(start, range.start), md: ctx.md.slice(range.start, range.end) });
}
// Those lines for `ids` put in the callout of none (`box`), each block as it was when they went, and where they go; or null.
function keptBody(ctx, box, info, ids) {
  const kept = info.headed ? ctx.removedStore?.get(bodyKey(box.owner)) : null;
  if (!kept || kept.prefix !== info.prefixes.first || kept.ids.join() !== ids.join() || !ids.every((id) => ctx.restoredLines(id))) return null;
  return ctx.md.startsWith(kept.before, info.start) ? { at: info.start + kept.before.length, md: kept.md } : null;
}

// Units come into a box: their lines after `after` (the unit before them that stayed), else at the box's start,
// separated as the box separates blocks.
function placement(ctx, box, info, ids, after, next, { separate = false } = {}) {
  const { md, eol, tree } = ctx;
  const made = [];
  for (const id of ids) {
    const entry = tree.get(id);
    const item = info.kind === "list" ? ctx.markerOf(id, box.owner) : null;
    if (info.kind === "list" && entry.tag !== "li") return { reason: "unsupported" };
    if (info.kind !== "list" && entry.tag === "li") return { reason: "unsupported" };
    if (info.kind === "quote" && info.start === null) return { reason: "unsupported" };
    if (info.kind === "note" && after === null) return { reason: "unsupported" }; // nothing before a footnote's first line
    const lines = generate(ctx, id, item);
    if (lines.reason) return lines;
    made.push({ id, entry, lines: lines.lines });
  }
  const body = after === null && next === null && !separate ? keptBody(ctx, box, info, ids) : null;
  if (body) {
    const { at } = body;
    const text = (at === md.length && md.length && !/[\r\n]$/.test(md) ? eol : "") + body.md;
    return { splices: [{ start: at, end: at, text, rank: 3, depth: info.depth ?? 0, allowed: [at, at], kind: "place" }] };
  }
  const blank = info.prefixes.blank + eol;
  const isList = (entry) => entry.tag === "ul" || entry.tag === "ol";
  // An item of no words cannot break into a paragraph (its marker alone would read as a heading's underline, or as
  // words): a list that starts with one takes a blank line before it (4 of the plan; Opus 5.3 lists, 10).
  const startsEmpty = (lines) => /^(?:[-+*]|\d{1,9}[.)])(?: \[[ xX]\])?$/.test(lines[0] ?? "");
  const separator = (previous, entry, lines) => {
    if (info.kind === "list") return info.tight ? "" : blank;
    if (info.kind === "nest" && isList(entry) && !startsEmpty(lines) && (entry.tag === "ul" || (ctx.numbers.get(entry.children[0]) ?? 1) === 1)) return previous === null || previous?.tag === "p" ? "" : blank;
    return blank;
  };
  const placed = (lines) => placeLines(lines, info.prefixes, eol);
  let text = "";
  let at;
  if (after !== null) {
    at = unitLines(md, ctx.unitOf(after)).to;
    let previous = tree.get(after);
    for (const { entry, lines } of made) {
      text += separator(previous, entry, lines) + placed(lines);
      previous = entry;
    }
    if (opensHtml(made.at(-1).lines) && goesOnHtml(md, at, info.chain)) text += blank; // (an HTML block ends at a blank line alone)
    if (at === md.length && md.length && !/[\r\n]$/.test(md)) text = eol + text;
  } else if (info.kind === "nest" && info.empty) {
    at = info.start;
    let previous = null;
    for (const { entry, lines } of made) {
      text += separator(previous, entry, lines) + placed(lines);
      previous = entry;
    }
    if (opensHtml(made.at(-1).lines) && goesOnHtml(md, at, info.chain)) text += blank;
    if (at === md.length && md.length && !/[\r\n]$/.test(md)) text = eol + text;
  } else if (info.kind === "main" && info.empty) {
    at = info.start;
    const lead = at > 0 ? (/[\r\n]$/.test(md.slice(0, at)) ? "" : eol) + eol : "";
    text = lead + made.map(({ lines }) => placed(lines)).join(blank);
    if (at < md.length) text += blank;
  } else if (info.onMark) {
    // First in a highlight block whose first block is on its marker line: after that line (its emoji's end), a line of their own,
    // that block's words (where it stays, next) then on a line of their own too; where it went, its line's ending the last line's.
    at = info.markEnd;
    text = eol + (!isAside(ctx, box.owner) && underHead(made[0].entry, made[0].lines) ? "" : blank);
    made.forEach(({ entry, lines }, index) => {
      text += placed(lines);
      if (index + 1 < made.length) text += separator(entry, made[index + 1].entry, made[index + 1].lines);
    });
    if (next === info.onMark) {
      const words = ctx.unitOf(next).start;
      text += separator(made.at(-1).entry, tree.get(next), []) + info.prefixes.first;
      return { splices: [{ start: at, end: words, text, rank: 3, depth: info.depth ?? 0, allowed: [at, words], kind: "place" }] };
    }
    text = text.slice(0, text.length - eol.length);
  } else {
    at = info.start;
    made.forEach(({ entry, lines }, index) => {
      text += placed(lines);
      const following = index + 1 < made.length ? made[index + 1] : next === null ? null : { entry: tree.get(next), lines: [] };
      if (following) text += separator(entry, following.entry, following.lines);
    });
    // A list's new first item of no words right under a paragraph's line (an item's words): a blank line first.
    if (((info.kind === "list" && startsEmpty(made[0].lines)) || (separate && info.kind === "nest")) && touchesBefore(md, at, info.chain)) text = blank + text;
    // Right under an alert's or a callout's `[!TYPE]` line: a block that cannot stand there (a table, a rule…) after a
    // blank line of the mark (blocks.mjs underHead).
    const owner = box.owner === null ? null : ctx.unitOf(box.owner);
    if (info.kind === "quote" && owner?.marker && at === lineAfter(md, owner.marker[1]) && !underHead(made[0].entry, made[0].lines)) text = blank + text;
    // Into an empty container wrapped in HTML: after a blank line under its opening (else its HTML block's), the blank line before
    // its closing kept after them.
    if (info.kind === "wrap" && info.empty && !info.colons) text = blank + text;
    if (at === md.length && md.length && !/[\r\n]$/.test(md)) text = eol + text;
  }
  if (separate && after !== null && info.kind !== "list" && touchesAfter(md, at, info.chain) && !text.endsWith(eol + blank)) text += blank;
  const after_ = after !== null || (info.kind === "nest" && info.empty);
  return { splices: [{ start: at, end: at, text, rank: after_ ? 1 : 3, depth: info.depth ?? 0, allowed: [at, at], kind: "place" }] };
}

// The place in the file [start, end) of [from, to) of an HTML block's value (`unit`'s node: its containers' prefixes taken off
// its lines) that lies on one line of it (a figure's caption's words: 052-md-image), or null where the file's text there is not
// the value's: the prefix of its line skipped (align.mjs skipPrefix, as the view reads it).
function valueRange(ctx, unit, from, to) {
  const { md } = ctx;
  const { node } = unit;
  const value = node.value;
  if (/[\r\n]/.test(value.slice(from, to))) return null;
  const before = value.slice(0, from);
  const line = (before.match(/\r\n|\n|\r/g) ?? []).length;
  const column = from - (Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r")) + 1);
  let at = node.position.start.offset;
  for (let index = 0; index < line; index++) at = skipPrefix(md, lineEnd(md, at), unit.containers ?? []);
  const start = at + column;
  return md.slice(start, start + (to - from)) === value.slice(from, to) && start + (to - from) <= node.position.end.offset ? [start, start + (to - from)] : null;
}

// A disclosure's title whose words change (`entry`, `unit` the view's): what its file had for the words it now takes, or null where
// they never were its own; what it has now kept for the undo of this change (`removed`, titleKey), where its words alone do not say it.
function titleAsWas(ctx, entry, unit) {
  const inner = ctx.innerOf(ctx.before, entry.old);
  const md = ctx.md.slice(...unit.wrap.written);
  const kept = ctx.removedStore?.get(titleKey(entry.id))?.titles ?? [];
  if (/[^\p{L}\p{N} ]/u.test(md)) {
    const hash = titleHash(inner);
    ctx.deleted.set(titleKey(entry.id), { titles: [...kept.filter((each) => each.hash !== hash), { hash, md }].slice(-TITLES_MOST) });
  }
  if (!kept.length) return null;
  const wanted = titleHash(ctx.innerOf(ctx.result, entry.now));
  return kept.find((each) => each.hash === wanted)?.md ?? null;
}

// A text block with a formula, a `$$` or a ==highlight== of a file of no vault in it whose words change: the splice that puts back what its file had for the words
// it now takes, or null where it never had them here; what it has now kept for the undo of this change (`removed`, wordsKey): a formula's marks, its lines
// and the spaces beside it, which its words alone do not say (`前 \(x\) 后` given a letter after it, `$x$` a digit), a `$$` escaped at a line's head, and == where a new highlight is <mark>.
function wordsAsWas(ctx, entry, unit) {
  const { md } = ctx;
  const map = ctx.mappedOf(entry.old);
  const edges = map ? wordsEdges(ctx, map, unit) : null;
  if (!edges) return null;
  const prefix = chainPrefix(unit.type === "listItem" || unit.type === "footnoteDefinition" ? unit.inside : unit.containers);
  // (A table's cells are of one id: each by its place among them.)
  const said = (scanned, text, block) => `${scanned.blocks.indexOf(block) - scanned.blocks.findIndex((each) => each.unit === block.unit)}:${titleHash(ctx.innerOf(text, block))}`;
  const kept = ctx.removedStore?.get(wordsKey(entry.id))?.titles ?? [];
  const source = md.slice(...edges);
  // (A `$$` it began with as a heading's, say, is no paragraph's: words.mjs headDollars.)
  const opens = (text) => opensFormula(md.slice(lineStart(md, edges[0]), edges[0]) + /^[^\r\n]*/.exec(text)[0]);
  const lit = !ctx.dialect.obsidian && (map.elements ?? []).some((element) => element.type === "mark" && !element.html);
  if (source.length <= WORDS_MOST && (lit || source.includes("$$") || (map.atomAt ?? []).some((item) => item.kind === "math"))) {
    const hash = said(ctx.was, ctx.before, entry.old);
    ctx.deleted.set(wordsKey(entry.id), { titles: [...kept.filter((each) => each.hash !== hash), { hash, md: source, prefix, opens: opens(source) }].slice(-TITLES_MOST) });
  }
  if (!kept.length) return null;
  const wanted = said(ctx.now, ctx.result, entry.now);
  const was = kept.find((each) => each.hash === wanted && (each.prefix === prefix || !/[\r\n]/.test(each.md)));
  if (!was || opens(was.md) & ~(was.opens ?? 0)) return null;
  const { from, to } = unitLines(md, unit);
  let [[start, end], text] = [edges, was.md];
  if (start >= end) {
    // Into what holds no words: an item's after its marker's space, a cell's between its two.
    end = start;
    while (/[ \t]/.test(md[start - 1] ?? "")) start--;
    while (/[ \t]/.test(md[end] ?? "")) end++;
    text = map.cell ? ` ${text} ` : ` ${text}`;
  }
  const change = infoChange(md.slice(start, end), text);
  return { start: start + (change?.start ?? 0), end: start + (change?.end ?? 0), text: change?.text ?? "", rank: 1, allowed: [from, to], kind: "words" };
}

// A formula block whose TeX changes: what its file had for the TeX it now takes, or null where it never did here; what it has now kept for
// the undo of this change (`removed`, formulaKey): one written anew (`$$x$$` given a second paragraph of TeX, say) is no more what it was.
function formulaAsWas(ctx, entry, unit) {
  const said = (text, block) => hashText(newTokens(ctx.innerOf(text, block), { code: true }).map((token) => token.ch ?? "").join(""));
  const prefix = codePrefix(ctx.md, ctx.mappedOf(entry.old) ?? { from: [] }, unit) ?? "";
  const kept = ctx.removedStore?.get(formulaKey(entry.id))?.titles ?? [];
  const hash = said(ctx.before, entry.old);
  ctx.deleted.set(formulaKey(entry.id), { titles: [...kept.filter((each) => each.hash !== hash), { hash, md: ctx.md.slice(unit.start, unit.end), prefix }].slice(-TITLES_MOST) });
  const wanted = said(ctx.result, entry.now);
  return kept.find((each) => each.hash === wanted && (each.prefix === prefix || !/[\r\n]/.test(each.md)))?.md ?? null;
}
// A formula block written whole again: as it was before (`attempt.asWas`), else in lines of its own (math-block.mjs formulaLines), where a change of its
// TeX alone would not read back (`$$x$$` emptied, `\[x^2\]` made `y`, a blank line in either).
function formulaSplices(ctx, entry, unit, attempt) {
  const { md, eol } = ctx;
  const { from, to } = unitLines(md, unit);
  const splice = (text) => ({ splices: [{ start: unit.start, end: unit.end, text, rank: 1, allowed: [from, to], kind: "code" }] });
  if (attempt.asWas !== undefined) return splice(attempt.asWas);
  const tex = ctx.texOf(entry.id);
  const prefix = codePrefix(md, ctx.mappedOf(entry.old) ?? { from: [] }, unit);
  if (tex === null || prefix === null) return { reason: "unsupported" };
  const lines = formulaLines(tex, { bracket: md[unit.start] === "\\", fence: attempt.anew === "fence" });
  return splice(lines.map((line, index) => (index === 0 ? line : (line === "" ? prefix.trimEnd() : prefix) + line)).join(eol));
}

// A disclosure's title where its file has none (`entry` its words' change, `unit` the view's of the container wrapped in HTML:
// render.mjs `wrap`): a summary of its plain words put in past its opening tag (`<summary>…</summary>`), every other byte as it was.
// { reason } where they are no plain words of one line.
function wrapTitleSplices(ctx, entry, unit) {
  const { md } = ctx;
  const plain = (text, at) => newTokens(ctx.innerOf(text, at), { code: true }).map((token) => (token.t === "c" ? token.ch : null));
  const [was, now] = [plain(ctx.before, entry.old), plain(ctx.result, entry.now)];
  if (was.includes(null) || now.includes(null) || /[\r\n]/.test(now.join(""))) return { reason: "unsupported" };
  const { wrap } = unit;
  const allowed = [lineStart(md, wrap.open[0]), lineAfter(md, wrap.open[1])];
  if (was.join("")) return { reason: "map" };
  if (!now.join("")) return { splices: [] };
  return { splices: [{ start: wrap.at, end: wrap.at, text: `<summary>${escapeSummary(now.join(""))}</summary>`, rank: 1, allowed, kind: "words" }] };
}

// Whether a unit that stays (`a` the view's entry, `b` the engine's) is written whole again in its place: a container of colons whose opening
// line cannot say what it shows now (boxes.mjs boxSays: 无类型), and what was so written, put back as it was (`removed`).
function writtenAnew(unit, id, a, b, store) {
  if (isBox(unit) && !boxSays(unit, a, b)) return true;
  const kept = isBox(unit) ? null : store?.get(id);
  if (!kept?.anew) return false;
  const now = keyOf(b.scan.node, { ids: true });
  return kept.viewHash === hashText(now) && now !== keyOf(a.scan.node, { ids: true });
}
// A unit's lines from where it starts, each without its containers' prefixes.
const linesFrom = (md, unit) => linesOf(md, unit.start, unitLines(md, unit).to).map((line, index) => md.slice(index === 0 ? line.start : skipPrefix(md, line.start, unit.containers ?? []), line.start + line.text.length));

// What a container of colons' opening line shows, by which its earlier spellings are kept (headAsWas): its type and its `open`, and its title.
const headHash = (ctx, entry, text, scanned) => {
  const title = (entry.parts ?? []).map((at) => scanned.blocks[at]).find((block) => block?.kind === "label" || block?.kind === "calloutTitle");
  return hashText(`${markupOf(entry)}\n${title ? titleHash(ctx.innerOf(text, title)) : ""}`);
};
// A container of colons whose opening line changes: what that line had after its colons when it showed what it shows now, or null where it
// never did here; what it has now kept for the undo of this change (`removed`, titleKey).
function headAsWas(ctx, id) {
  const { says } = ctx.unitOf(id).wrap;
  const kept = ctx.removedStore?.get(titleKey(id))?.titles ?? [];
  const hash = headHash(ctx, ctx.old.get(id), ctx.before, ctx.was);
  ctx.deleted.set(titleKey(id), { titles: [...kept.filter((each) => each.hash !== hash), { hash, md: ctx.md.slice(headAt(says), endOfLine(ctx.md, says.nameAt[1])) }].slice(-TITLES_MOST) });
  const wanted = headHash(ctx, ctx.tree.get(id), ctx.result, ctx.now);
  return kept.find((each) => each.hash === wanted)?.md ?? null;
}
// A container of colons' opening line (`entry` its title's words' change, null for none): as it was before (`attempt.asWas`), else the word of
// its type, its `open` and its title's words, each where it stands (boxes.mjs headChanges), the words as a callout's title is written.
function headSplices(ctx, id, entry, attempt) {
  const { md } = ctx;
  const unit = ctx.unitOf(id);
  const { open, says } = unit.wrap;
  const allowed = [lineStart(md, open[0]), lineAfter(md, open[1])];
  const stop = endOfLine(md, says.nameAt[1]);
  if (attempt.asWas !== undefined) return { splices: [{ start: headAt(says), end: stop, text: attempt.asWas, rank: 1, allowed, kind: "words" }] };
  const emptied = entry !== null && newTokens(ctx.innerOf(ctx.result, entry.now)).length === 0;
  const changes = headChanges(md, says, { was: ctx.old.get(id), now: ctx.tree.get(id), title: entry === null ? undefined : emptied ? "" : null, lineEnd: stop, vault: Boolean(ctx.dialect.obsidian) });
  const splices = changes.map((change) => ({ rank: 1, ...change, allowed, kind: "words" }));
  if (entry === null || emptied) return { splices };
  const words = wordSplices(ctx, entry, unit, attempt);
  return words.reason ? words : { splices: [...splices, ...words.splices] };
}

// A container wrapped in HTML given its `open` or taken it off (`opened`): ` open` put in right after `<details`, or the attribute as
// written, wherever it stands among the tag's (`open`, `open=""`…), taken out of its opening tag.
function wrapOpenSplices(ctx, unit, opened) {
  const { md } = ctx;
  const { open: [start, end], at } = unit.wrap;
  const name = /^[ \t]*<details/i.exec(md.slice(start, at))?.[0].length;
  if (name === undefined) return { reason: "map" };
  const from = start + name;
  const written = openIn(md.slice(from, at - 1));
  if (opened === Boolean(written)) return { splices: [] };
  const allowed = [lineStart(md, start), lineAfter(md, end)];
  return { splices: [{ start: from + (opened ? 0 : written[0]), end: from + (opened ? 0 : written[1]), text: opened ? " open" : "", rank: 0, allowed, kind: "own" }] };
}

// A run of aligned blocks (`unit` the view's: align-runs.mjs) given another look: its opening tag (`<div …>` on its line) written
// as one of that look (wraps.mjs alignHead), the line's indentation and ending as they were.
function alignOpenSplices(ctx, unit, look) {
  const { md } = ctx;
  const [start, end] = unit.wrap.open;
  const tag = /^([ \t]*)<div\b[^>\r\n]*>/i.exec(md.slice(start, end));
  if (!tag) return { reason: "map" };
  const allowed = [lineStart(md, start), lineAfter(md, end)];
  return { splices: [{ start: start + tag[1].length, end: start + tag[0].length, text: alignHead(look.align, look.indent), rank: 0, allowed, kind: "own" }] };
}

// Whether two picture blocks (parse5's: the view's and the engine's) of an embed of Obsidian's (data-md-wiki) differ in their
// side alone (doc-image--left, doc-image--right: the note's, S8).
function sideAlone(a, b) {
  const embed = (node) => (node.childNodes ?? []).some((child) => child.tagName === "img" && child.attrs?.some((entry) => entry.name === "data-md-wiki"));
  if (!embed(a) || !embed(b)) return false;
  const bare = (node) => keyOf({ ...node, attrs: (node.attrs ?? []).map((entry) => (entry.name === "class" ? { ...entry, value: entry.value.split(/\s+/).filter((name) => name && name !== "doc-image--left" && name !== "doc-image--right").sort().join(" ") } : entry)) });
  return bare(a) === bare(b);
}

// ---------- changes of units that stayed ----------

// A leaf block written again where it stands (its first line's prefix kept, the rest the box's). One written as HTML (a
// picture given a side or a width: blocks.mjs) takes a blank line after it where the line under it would go on it (a
// heading, a list right under `![logo](logo.png)`: an HTML block ends at a blank line alone).
function rewrite(ctx, id, attempt = {}) {
  const { separate = false } = attempt;
  const { md, eol } = ctx;
  const unit = ctx.unitOf(id);
  if (attempt.quoted) return quotedAside(ctx, id, ctx.tree.get(id), attempt);
  const lines = generate(ctx, id);
  if (lines.reason) return lines;
  const { from, to } = unitLines(md, unit);
  const prefixes = prefixesOf(unit.containers);
  // The first block of a highlight block on its marker line, turned another kind (a heading): on a line of its own after that
  // line (its emoji's end), as one written under it (blocks.mjs underHead: a table after a blank line of the mark; in an <aside> any,
  // which a reader of Markdown shows as written until a blank line).
  const owner = ctx.old.get(id)?.parent ?? null;
  if (owner !== null && onMarkOf(ctx, owner) === id) {
    const start = markEndOf(ctx.unitOf(owner));
    const ended = /[\r\n]$/.test(md.slice(unit.start, to));
    let text = eol + (!isAside(ctx, owner) && underHead(ctx.tree.get(id), lines.lines) ? "" : prefixes.blank + eol) + placeLines(lines.lines, prefixes, eol);
    if (!ended) text = text.slice(0, text.length - eol.length);
    return { splices: [{ start, end: to, text, rank: 1, allowed: [lineStart(md, start), to], kind: "rewrite" }] };
  }
  return rewritten(ctx, unit, lines.lines, separate);
}
// `lines` in the place of the unit `unit`'s (`separate`: a blank line beside them where a block touches them).
function rewritten(ctx, unit, lines, separate) {
  const { md, eol } = ctx;
  const { from, to } = unitLines(md, unit);
  const prefixes = prefixesOf(unit.containers);
  let text = placeLines(lines, { first: "", rest: prefixes.rest, blank: prefixes.blank }, eol);
  // A heading can touch its neighbours. A paragraph in the same place may join them.
  if (separate) {
    if (touchesBefore(md, from, unit.containers)) text = eol + prefixes.rest + text;
    if (touchesAfter(md, to, unit.containers)) text += prefixes.blank + eol;
  }
  if (opensHtml(lines) && /[\r\n]$/.test(md.slice(unit.start, to)) && goesOnHtml(md, to, unit.containers)) text += prefixes.blank + eol;
  const ended = /[\r\n]$/.test(md.slice(unit.start, to));
  return { splices: [{ start: unit.start, end: to, text: ended ? text : text.slice(0, text.length - eol.length), rank: 1, allowed: [from, to], kind: "rewrite" }] };
}

// An <aside> of the file (`id`) made what is written with a quote's marks, `entry` of the engine's result: a highlight block of a color, which its
// tag has no place for (`> [!highlight|yellow] 💡`), a quote or a callout (转换为). Its own lines under the marks, its tags and its emoji taken off
// them: what the page does not show of them (a comment, a link's definition) stays. `under`: a blank line of the mark after the `[!type]` line.
function quotedAside(ctx, id, entry, { separate = false, under = false }) {
  const { md } = ctx;
  const unit = ctx.unitOf(id);
  const { wrap, inside, highlight: { icon, iconAt, wordsAt } } = unit;
  const panel = isPanel(entry) ? panelOf(ctx, entry) : null;
  if (panel?.reason) return panel;
  const type = / data-md-(alert|callout)="([^"]*)"/.exec(entry.shell);
  if (type && !/^[^\]\s|]+$/.test(type[2])) return { reason: "unsupported" };
  const head = panel ? [highlightLine(panel.color, panel.icon)] : isCalloutBox(entry) ? [calloutHead(ctx, entry)] : type ? [`[!${type[1] === "alert" ? ctx.alertWord(type[2]) : type[2]}]`] : [];
  if (under && !head.length) return { reason: "unsupported" };
  const lines = linesOf(md, icon === null ? wrap.open[1] : wordsAt ?? iconAt[1], wrap.close[0])
    .map((line, index) => (index ? md.slice(skipPrefix(md, line.start, inside), line.start + line.text.length) : line.text.trimStart()));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  if (!head.length && !lines.length) return { reason: "empty" };
  const first = ctx.tree.get(entry.children.find((child) => !isIcon(ctx.tree.get(child))));
  const apart = under || (head.length > 0 && first && !underHead(first, lines));
  return rewritten(ctx, unit, [...head, ...(apart ? [""] : []), ...lines].map((line) => (line.trim() ? `> ${line}` : ">")), separate);
}

// A quote turned another kind in a box that stays (转换为; in a vault a quote's and an Obsidian callout's, editor/components/quote/
// page.mjs retypeQuote): a plain quote, a callout (提示块, `box`), a highlight block or an Obsidian callout gone from between two
// units that stayed (or an end of the box) and, between them, a unit come that is another of those kinds, exactly one of the
// two a plain quote, or a callout and a highlight block, holding the very blocks the one gone held, none of them changed (their
// markup and words, ids and all); an Obsidian callout come with no title and no fold sign. [{ gone, come, after, next }]: the
// pair, and the units that stayed before and after it (null: the box's end).
const quoteKind = (entry) => (isAlignBox(entry) ? null : entry?.tag === "blockquote" ? (/ data-md-alert="/.test(entry.shell) ? "alert" : / data-md-callout="/.test(entry.shell) ? "callout" : "quote") : isPanel(entry) ? "highlight" : isCalloutBox(entry) ? "box" : null);
const rewraps = (from, to) => (from === "quote") !== (to === "quote") || (from === "box" && to === "highlight") || (from === "highlight" && to === "box");
function rewrapsIn(ctx, box) {
  const { old, tree, inPlace } = ctx;
  const unchanged = (id) => old.has(id) && tree.has(id) && keyOf(old.get(id).scan.node, { ids: true }) === keyOf(tree.get(id).scan.node, { ids: true });
  const pairs = [];
  box.oldKids.forEach((gone, index) => {
    if (!ctx.topRemoved.includes(gone) || tree.has(gone) || isBox(ctx.unitOf(gone))) return; // (between lines of colons: no `>` to write by)
    const [after, next] = [box.oldKids[index - 1] ?? null, box.oldKids[index + 1] ?? null];
    if ((after !== null && !inPlace.has(after)) || (next !== null && !inPlace.has(next))) return;
    const at = after === null ? 0 : box.newKids.indexOf(after) + 1;
    const come = box.newKids[at];
    if (at === 0 && after !== null) return;
    if (!come || old.has(come) || !ctx.topPlaced.includes(come) || (box.newKids[at + 1] ?? null) !== next) return;
    if (openingLine((ctx.restoredLines(come)?.[0] ?? "").trimStart())) return; // (one between lines of colons put back: those lines)
    if (/^<aside/i.test(ctx.restoredLines(come)?.[0] ?? "")) return; // (one turned a quote, and taken back)
    const [a, b] = [old.get(gone), tree.get(come)];
    const [from, to] = [quoteKind(a), quoteKind(b)];
    if (!from || !to || !rewraps(from, to)) return;
    // (A highlight block's icon none of the blocks it holds: its `[!highlight]` line's.)
    const [held, holds] = [a.children.filter((id) => !isIcon(old.get(id))), b.children.filter((id) => !isIcon(tree.get(id)))];
    if (held.length !== holds.length || held.some((id, k) => id !== holds[k] || !unchanged(id))) return;
    if (to === "callout") {
      if (/ data-md-fold="/.test(b.shell)) return;
      const title = ctx.calloutTitle(come);
      if (title.reason || title.text) return;
    }
    pairs.push({ gone, come, after, next });
  });
  return pairs;
}

// A retyped quote's `[!type]` line (rewrapsIn's pair): put in above its first line, as that line is written up to the quote's
// own `>` (the marks of the quotes around it, the indentation of the item it is in, all as written), the word as the
// document writes its alerts (alertWord: a callout's of a type; `[!callout]` of none) or, an Obsidian callout's, as the type
// is named; or taken out, the whole line, when it holds nothing but the mark and its fold sign (its words on it, a callout's
// or a highlight block's: the mark alone taken off them); or, a callout turned a highlight block or back, the mark (and the
// emoji) written again where it is, the words on its line where they are. A quote opening on another's line (an item's marker: `- > quote`): the
// mark put in after its `>` on that line, what followed it on a line of its own under the quote's prefixes, and taken out
// so, up to where the words of the next line start. Every other line as it was. { reason } where it cannot be so (a mark
// with words after it).
function rewrapSplices(ctx, gone, come) {
  const { md, eol } = ctx;
  const unit = ctx.unitOf(gone);
  const { from, to, shared } = unitLines(md, unit);
  if (md[unit.start] !== ">") return { reason: "unsupported" };
  const allowed = [from, to];
  const entry = ctx.tree.get(come);
  // A callout turned into a highlight block or back: its mark (`[!callout]`, `[!highlight|yellow] 💡`) written again where it is.
  if (unit.marker && (isPanel(entry) || isCalloutBox(entry))) {
    const panel = isPanel(entry) ? panelOf(ctx, entry) : null;
    if (panel?.reason) return panel;
    const line = panel ? highlightLine(panel.color, panel.icon) : calloutHead(ctx, entry);
    const end = unit.highlight?.iconAt?.[1] ?? unit.marker[1];
    // (One of a type takes its line alone: no words after it.)
    if (lineStart(md, unit.marker[0]) !== from || (isCalloutBox(entry) && line !== `[!${CALLOUT_WORD}]` && wordsAtOf(unit) !== null)) return { reason: "unsupported" };
    return { splices: [{ start: unit.marker[0], end, text: line, rank: 0, allowed, kind: "type" }] };
  }
  // A quote turned into a highlight block (md-highlight): its `[!highlight]` line, its color and emoji on it, put in so.
  if (isPanel(entry)) {
    const panel = panelOf(ctx, entry);
    if (panel.reason || unit.marker) return panel.reason ? panel : { reason: "unsupported" };
    const after = md[unit.start + 1];
    const mark = after === " " || after === undefined || after === "\n" || after === "\r" ? " " : "";
    const ending = linesOf(md, from, lineEnd(md, from))[0]?.ending || eol;
    const line = highlightLine(panel.color, panel.icon);
    if (!shared) return { splices: [{ start: from, end: from, text: `${md.slice(from, unit.start + 1)}${mark}${line}${ending}`, rank: 0, allowed, kind: "type" }] };
    const at = unit.start + 1 + (after === " " ? 1 : 0);
    return { splices: [{ start: at, end: at, text: `${line}${ending}${chainPrefix(unit.inside)}`, rank: 0, allowed, kind: "type" }] };
  }
  const type = isCalloutBox(entry) ? CALLOUT_WORD : / data-md-(?:alert|callout)="([^"]*)"/.exec(entry.shell)?.[1] ?? null;
  if (type !== null) {
    if (unit.marker || !/^[^\]\s|]+$/.test(type)) return { reason: "unsupported" };
    // (One made a quote a moment ago, now undone: its line as it was; one with a title row of a type of GitHub's, its space.)
    const was = /^ {0,3}>[ \t]?(\[!([^\]|]+)\][ \t]*)$/.exec(ctx.restoredLines(come)?.[0] ?? "");
    const word = was && was[2].trim().toLowerCase() === type.toLowerCase() ? was[1] : isCalloutBox(entry) ? calloutHead(ctx, entry)
      : / data-md-alert="/.test(entry.shell) ? `[!${ctx.alertWord(type)}]` : `[!${type}]${ctx.dialect.obsidian ? "" : titleGap(type)}`;
    const after = md[unit.start + 1];
    const mark = after === " " || after === undefined || after === "\n" || after === "\r" ? " " : "";
    const ending = linesOf(md, from, lineEnd(md, from))[0]?.ending || eol;
    if (!shared) return { splices: [{ start: from, end: from, text: `${md.slice(from, unit.start + 1)}${mark}${word}${ending}`, rank: 0, allowed, kind: "type" }] };
    const at = unit.start + 1 + (after === " " ? 1 : 0);
    return { splices: [{ start: at, end: at, text: `${word}${ending}${chainPrefix(unit.inside)}`, rank: 0, allowed, kind: "type" }] };
  }
  if (!unit.marker || lineStart(md, unit.marker[0]) !== from) return { reason: "unsupported" };
  // A highlight block or a callout whose first block begins on its line (`> [!highlight] 💡 一行写完`, `> [!callout] 一行写完`): the
  // mark and its emoji taken off it, the words where they are (`> 一行写完`).
  if (wordsAtOf(unit) !== null) return shared ? { reason: "unsupported" } : { splices: [{ start: unit.marker[0], end: wordsAtOf(unit), text: "", rank: 0, allowed, kind: "type" }] };
  const end = lineEnd(md, unit.marker[0]);
  const rest = md.slice(unit.marker[1], end);
  // (A highlight block's line holds its emoji too.)
  if (rest.trim() !== (unit.highlight?.icon ?? "") || end >= to) return { reason: "unsupported" };
  if (shared) return { splices: [{ start: unit.marker[0], end: skipPrefix(md, end, unit.inside), text: "", rank: 0, allowed, kind: "type" }] };
  return { splices: [{ start: from, end, text: "", rank: 0, allowed, kind: "type" }] };
}

// The word alone (render.mjs typeAt): the spaces around it in the brackets, a callout's metadata after its `|`
// (`[!note|wide]`, Obsidian's) and its fold sign stay as written; brackets of spaces alone (the empty type) take it in
// their place.
function typeSplice(ctx, unit, type, given = null) {
  const { md } = ctx;
  const [start] = unit.marker;
  const word = unit.written ?? "";
  const [from, to] = unit.typeAt ?? [start + 2, start + 2 + word.length];
  if (md.slice(start, start + 2) !== "[!" || from < start + 2 || to > unit.marker[1] || md.slice(from, to).trim() !== word) return { reason: "map" };
  if (!/^[^\]\s|]+$/.test(type)) return { reason: "unsupported" };
  const text = given ?? (word === word.toUpperCase() && word !== word.toLowerCase() ? type.toUpperCase() : word === word.toLowerCase() ? type.toLowerCase() : type);
  const lines = unitLines(md, unit);
  const allowed = [lines.from, lines.to];
  const splices = [{ start: from, end: to, text, rank: 0, allowed, kind: "type" }];
  // One with a title row whose title has no words, before and after: the space that keeps the row where the new type is one of
  // GitHub's, outside a vault (titleGap), put in; taken out again where the type it goes to needs none.
  const line = [unit.marker[1], endOfLine(md, unit.marker[1])];
  if (unit.title && !ctx.dialect.obsidian && !md.slice(...line).trim() && !ctx.calloutTitle(unit.id).text) {
    const [was, now] = [word, type].map((each) => gapOf(ctx, unit, each));
    if (was !== now) splices.push({ start: line[0], end: line[1], text: now, rank: 1, allowed, kind: "type" });
  }
  return { splices };
}

// The end of the line `at` is on, its line ending not in it.
function endOfLine(md, at) {
  while (at < md.length && md[at] !== "\n" && md[at] !== "\r") at++;
  return at;
}

// What a callout's line has after its brackets where its title has no words, its type `type` (shared/components/markdown.mjs titleGap).
const gapOf = (ctx, unit, type) => (ctx.dialect.obsidian ? "" : titleGap(type, { meta: unit.meta, fold: /[+-]$/.test(ctx.md.slice(...unit.marker)) }));

// A callout's title as the file wrote it (all of its line after the brackets and the fold sign) before one of the last changes of it
// here, where the words it is given now are the ones it showed then: put back so by an undo, its marks' spelling, its spaces and what
// ends its line (a hard break's) with them; null where none is known. What it has now is kept for the undo of this change (`removed`,
// titleKey), where its words alone do not say it.
function calloutTitleAsWas(ctx, entry, unit) {
  const md = ctx.md.slice(unit.marker[1], endOfLine(ctx.md, unit.marker[1]));
  const kept = ctx.removedStore?.get(titleKey(entry.id))?.titles ?? [];
  if (!/^(?: [\p{L}\p{N}]+)*$/u.test(md)) {
    const hash = titleHash(ctx.innerOf(ctx.before, entry.old));
    ctx.deleted.set(titleKey(entry.id), { titles: [...kept.filter((each) => each.hash !== hash), { hash, md }].slice(-TITLES_MOST) });
  }
  if (!kept.length) return null;
  const wanted = titleHash(ctx.innerOf(ctx.result, entry.now));
  return kept.find((each) => each.hash === wanted)?.md ?? null;
}

// A callout's type changed (`entry` the engine's): the word in its brackets alone, GitHub's type as the document writes its
// alerts where it had none (alertWord), `callout` in small letters for none (Gallery's word, as `highlight`), another of
// GitHub's types in the case the word was written in (typeSplice). One given a type whose words are on its `[!callout]` line:
// them on a line of their own under it, the quote's prefixes before them (GitHub reads an alert's line alone).
function calloutTypeSplices(ctx, unit, entry) {
  const { md, eol } = ctx;
  const type = entry.scan.node.attrs?.find((each) => each.name === CALLOUT_KIND)?.value ?? null;
  const was = String(unit.written ?? "").toLowerCase();
  const typed = type !== null && CALLOUT_KINDS.includes(type);
  if (type !== null && !typed) return { reason: "unsupported" };
  const word = !typed ? CALLOUT_WORD : CALLOUT_KINDS.includes(was) ? null : ctx.alertWord(type);
  const made = typeSplice(ctx, unit, type ?? CALLOUT_WORD, word);
  if (made.reason || !typed || wordsAtOf(unit) === null) return made;
  const wordsAt = wordsAtOf(unit);
  return { splices: [...made.splices, { start: unit.marker[1], end: wordsAt, text: eol + chainPrefix(unit.inside), rank: 0, allowed: made.splices[0].allowed, kind: "type" }] };
}

// A highlight block's emoji (`now`: its icon unit in the engine's result, null for none) on its `[!highlight]` line: the
// characters of the emoji it had changed (render.mjs `iconAt`), one given put in after the brackets (a space before it), one
// taken away gone with the spaces before it. Every other byte as it was.
function iconSplices(ctx, id, now) {
  const { md } = ctx;
  const unit = ctx.unitOf(id);
  const { icon, iconAt } = unit.highlight ?? {};
  const value = now === null ? null : panelOf(ctx, ctx.tree.get(id)).icon ?? null;
  if (now !== null && value === null) return { reason: "unsupported" };
  if (isAside(ctx, id)) return asideIcon(ctx, id, value);
  if (!unit.highlight || !unit.marker || md.slice(unit.marker[1] - 1, unit.marker[1]) !== "]") return { reason: "map" };
  if (value === icon) return { splices: [] };
  const lines = unitLines(md, unit);
  const allowed = [lines.from, lines.to];
  if (icon !== null && md.slice(iconAt[0], iconAt[1]) !== icon) return { reason: "map" };
  if (icon !== null && value !== null) return { splices: [{ start: iconAt[0], end: iconAt[1], text: value, rank: 0, allowed, kind: "icon" }] };
  if (icon === null) return { splices: [{ start: unit.marker[1], end: unit.marker[1], text: ` ${value}`, rank: 0, allowed, kind: "icon" }] };
  return { splices: [{ start: unit.marker[1], end: iconAt[1], text: "", rank: 0, allowed, kind: "icon" }] };
}

// The emoji an <aside> opens with (wraps.mjs iconOpening) changed to `value`, taken off (null: with the space or the lines that part it
// from the block after it) or put in: before the words right under the tag (`💡 文字`), else on a line of its own there.
function asideIcon(ctx, id, value) {
  const { md, eol } = ctx;
  const { wrap, inside, highlight: { icon, iconAt, wordsAt } } = ctx.unitOf(id);
  const made = (start, end, text) => ({ splices: [{ start, end, text, rank: 0, allowed: [start, end], kind: "icon" }] });
  const first = ctx.old.get(id).children.find((child) => !isIcon(ctx.old.get(child)));
  if (icon !== null && value !== null) return made(...iconAt, value);
  if (icon !== null) {
    let [from, to] = [lineStart(md, iconAt[0]), lineAfter(md, iconAt[1])];
    if (/\S/.test(md.slice(skipPrefix(md, from, inside), iconAt[0]) + md.slice(iconAt[1], to))) return made(iconAt[0], wordsAt ?? iconAt[1], "");
    while (first !== undefined && blankLine(md, to, lineEnd(md, to), inside)) to = lineEnd(md, to);
    return made(from, to, "");
  }
  const { blank, rest } = prefixesOf(inside);
  const [under, start] = [lineAfter(md, wrap.open[1]), first === undefined ? null : ctx.unitOf(first).start];
  if (start !== null && !BLANK.test(md.slice(wrap.open[1], start))) return made(start, start, value + (ctx.old.get(first).tag === "p" ? " " : eol + blank + eol + rest));
  return under <= wrap.close[0] ? made(under, under, rest + value + eol) : made(wrap.open[1], wrap.open[1], value);
}

// A blank line put in right after an <aside>'s tag where its first words come to open with an emoji: under a blank line it is a word of
// theirs, right under the tag it would be its icon (iconOpening). Null where none is wanted.
function asideAir(ctx, { owner, oldKids, newKids: [first] }) {
  const { md, eol } = ctx;
  const { wrap, inside } = ctx.unitOf(owner);
  const words = ctx.tree.get(first)?.tag === "p" ? ctx.tree.get(first).scan.node.childNodes?.[0] : null;
  if (words?.nodeName !== "#text" || emojiAhead(words.value) === null) return null;
  const [gap] = /^[\s>]*/.exec(md.slice(wrap.open[1], wrap.close[0]));
  // (Something hidden between the tag and them, a comment: not right under it. A block put first goes under it too.)
  const [was] = oldKids;
  if (BLANK.test(gap) || (ctx.inPlace.has(was) && ctx.unitOf(owner).highlight.icon === null && ctx.unitOf(was).start > wrap.open[1] + gap.length)) return null;
  const { blank, rest } = prefixesOf(inside);
  const under = /[\r\n]/.test(gap);
  const at = under ? lineAfter(md, wrap.open[1]) : wrap.open[1];
  return { splices: [{ start: at, end: at, text: under ? blank + eol : eol + blank + eol + rest, rank: 0, allowed: [at, at], kind: "icon" }] };
}

// A highlight block's color (`color`: a name of HIGHLIGHT_COLORS, null for none) in its brackets: what follows the `|` changed
// to it, `|color` put in before the `]` where it had nothing after a `|`, and taken away with the `|` where it goes. What
// its brackets held that is no color (`[!highlight|wide]`) stays while it is given none.
function colorSplice(ctx, unit, color) {
  const { md } = ctx;
  if (!unit.highlight || !unit.marker || md.slice(unit.marker[1] - 1, unit.marker[1]) !== "]") return { reason: "map" };
  const was = unit.highlight.color;
  if (was === color) return { splices: [] };
  const lines = unitLines(md, unit);
  const allowed = [lines.from, lines.to];
  if (color !== null && !HIGHLIGHT_COLORS.includes(color)) return { reason: "unsupported" };
  if (unit.metaAt === null) return color === null ? { splices: [] } : { splices: [{ start: unit.marker[1] - 1, end: unit.marker[1] - 1, text: `|${color}`, rank: 0, allowed, kind: "color" }] };
  if (color !== null) return { splices: [{ start: unit.metaAt[0], end: unit.metaAt[1], text: color, rank: 0, allowed, kind: "color" }] };
  return { splices: [{ start: unit.metaAt[0] - 1, end: unit.metaAt[1], text: "", rank: 0, allowed, kind: "color" }] };
}

// Whether a unit (the view's or the engine's) is a code block.
const isCodeBox = (entry) => entry?.tag === "div" && (entry.scan.node.attrs ?? []).some((each) => each.name === "class" && each.value.split(/\s+/).includes("doc-code"));
// A code block's start tag without what its fence's info string says (its language, its title row hidden, its long lines
// scrolled), and the rest of its markup: two the same but for those are one block whose info string changed.
function sameCodeShell(a, b) {
  const head = (entry) => `<${entry.tag} ${attributesOf(entry.scan.node)}>`;
  const rest = (entry) => (entry.shell.startsWith(head(entry)) ? entry.shell.slice(head(entry).length) : null);
  const own = (entry) => (entry.scan.node.attrs ?? []).filter((each) => each.name !== "data-language" && each.name !== "data-block-id" && !each.name.startsWith("data-ge-"))
    .map((each) => (each.name === "class" ? { name: "class", value: each.value.split(/\s+/).filter((name) => name && name !== NOTITLE && name !== NOWRAP).sort().join(" ") } : each))
    .map((each) => `${each.name}=${JSON.stringify(each.value)}`).sort().join(" ");
  return rest(a) !== null && rest(a) === rest(b) && own(a) === own(b);
}
// What a code block's markup says of its fence (the view's or the engine's unit `entry`, of text `text` scanned `scanned`):
// { language, title (its words; null where it has no title element, or where they cannot be read), titled (it has a title
// element), shown (its title row: no doc-code--notitle), wrap (no doc-code--nowrap) }.
function codeSays(ctx, entry, text, scanned) {
  const attr = (name) => (entry.scan.node.attrs ?? []).find((each) => each.name === name)?.value;
  const classes = (attr("class") ?? "").split(/\s+/);
  const block = (entry.parts ?? []).map((at) => scanned.blocks[at]).find((each) => each?.kind === "codeTitle") ?? null;
  let title = null;
  if (block) {
    const tokens = newTokens(ctx.innerOf(text, block), { code: true });
    title = tokens.every((token) => token.t === "c") ? tokens.map((token) => token.ch).join("") : undefined;
  }
  return { language: attr("data-language") ?? "", title, titled: Boolean(block), shown: !classes.includes(NOTITLE), wrap: !classes.includes(NOWRAP) };
}

// What an info string says of its block, as one string.
const saysOf = (info) => {
  const { language, title, showTitle, wrap } = readFenceInfo(info);
  return JSON.stringify([language, title, showTitle, wrap]);
};

// A code block's info string (its fence's first line after the run of backticks or tildes: src/shared/code-fence.mjs) as the
// engine's block now says: of what changed from the view's (its language, its title's words, 显示标题, its author's wrapping),
// each where the file writes it (editFenceInfo: a language its first word, a title the inside of title="…"'s quotes or of [a.js],
// put in last where it had none, showtitle=false and wrap=false put in or taken out), only the bytes that change written; a change
// taken back writes the info string it was made of (infoKey). A title of
// no words whose row is hidden is a fence of no title (as the view reads one); a title given one of no title (显示标题 on a
// fence of none) is title="" put in. Refused where Markdown cannot write it: a title of two lines or of both kinds of quote
// (the page lets neither be typed), a backtick in the info string of a fence of backticks.
function infoSplices(ctx, id, unit) {
  const { md } = ctx;
  const opening = openingFence(md, unit.start);
  if (!opening) return { reason: "unsupported" };
  const was = codeSays(ctx, ctx.old.get(id), ctx.before, ctx.was);
  const now = codeSays(ctx, ctx.tree.get(id), ctx.result, ctx.now);
  if (now.title === undefined || was.title === undefined || !now.titled) return { reason: "unsupported" };
  const want = {};
  if (now.language !== was.language) want.language = now.language;
  if (now.wrap !== was.wrap) want.wrap = now.wrap;
  // Its title as the file is to hold it, where its words or its row changed: a row hidden of no words is a fence of no title
  // (title="" taken out with showtitle=false: hidden again, a fence shown and hidden is as it was).
  if (now.title !== was.title || now.shown !== was.shown) {
    want.title = now.shown || now.title !== "" ? now.title : null;
    want.showTitle = want.title === null ? true : now.shown;
  }
  const info = opening.info.replace(/[\r\n]+$/, "");
  const edited = editFenceInfo(info, want);
  if (edited === null) return { reason: "unsupported" };
  // The info string this one was made of, where it says what this change asks (its undo): what no reading tells (the words that went
  // with the language, [a.js] written title="…" for a while).
  const kept = ctx.removedStore?.get(infoKey(id))?.infos ?? [];
  const asked = saysOf(edited);
  const after = kept.findLast((each) => each.made === info && saysOf(each.was) === asked)?.was ?? edited;
  if (after !== info) ctx.deleted.set(infoKey(id), { infos: [...kept.filter((each) => each.made !== after || each.was !== info), { was: info, made: after }].slice(-INFOS_MOST) });
  if (opening.run[0] === "`" && after.includes("`")) return { reason: "unsupported" };
  const change = infoChange(info, after);
  if (!change) return { splices: [] };
  const allowed = [unitLines(md, unit).from, unitLines(md, unit).to];
  return { splices: [{ start: opening.infoStart + change.start, end: opening.infoStart + change.end, text: change.text, rank: 0, allowed, kind: "info" }] };
}

// The markers of a list's items that stayed: its numbers, its kind's marker, a to-do's box (its tick one
// character), each item's other lines moved as far as its marker's width changed.
function markerSplices(ctx, id) {
  const { md, tree, inPlace } = ctx;
  const list = tree.get(id);
  const kind = listKind(list);
  const splices = [];
  for (const child of list.children) {
    if (!inPlace.has(child)) continue;
    const unit = ctx.unitOf(child);
    if (!unit || unit.type !== "listItem") return { reason: "unsupported" };
    if (unitLines(md, unit).shared) return { reason: "shared" };
    const now = itemMarker(md, unit);
    const target = ctx.markerOf(child, id);
    const lines = unitLines(md, unit);
    const allowed = [lines.from, lines.to];
    const ownMarker = kind === "ordered" ? numberMarker(now, ctx.numbers.get(child) ?? 1, ctx.delimiters.get(id) ?? ".", target.marker) : now.bullet ? (ctx.bullets.get(id) ?? now.bullet) : target.marker;
    if (ownMarker !== now.marker) splices.push({ start: now.start, end: now.start + now.marker.length, text: ownMarker, rank: 0, allowed, kind: "marker" });
    const delta = ownMarker.length - now.marker.length;
    const checked = /data-checked/.test(tree.get(child).shell);
    // A task (of a to-do list, or marked one in another list: li[data-md-task]): its box, its tick one character; an
    // item a task no more (its list turned another kind, its mark taken off) loses the box it had as one. A done one keeps
    // its character (`X`; a vault's `/` or `?`… while the page has not clicked it: tickOf), ticked off it is ` `, ticked again `x`,
    // as Obsidian's click writes them (the alignment's F6: its statuses a two-state toggle, a status not kept); ticked again by
    // the undo of the click, its status with it, that character.
    const was = ctx.old.get(child);
    if (isTask(tree.get(child), list)) {
      const wanted = checked ? ctx.tickOf(child, now.box) : " ";
      if (!now.box) splices.push({ start: now.content, end: now.content, text: now.spaces === 0 ? ` [${wanted}]` : `[${wanted}] `, rank: 0, allowed, kind: "marker" });
      else if (now.box.char !== wanted) splices.push({ start: now.box.start + 1, end: now.box.start + 2, text: wanted, rank: 0, allowed, kind: "marker" });
    } else if (now.box && was && isTask(was, ctx.old.get(was.parent))) {
      let end = now.box.start + 3;
      while (md[end] === " " || md[end] === "\t") end++;
      splices.push({ start: now.box.start, end, text: "", rank: 0, allowed, kind: "marker" });
    }
    if (delta !== 0) {
      const indent = now.lead + now.marker.length + Math.max(1, now.spaces);
      for (const line of linesOf(md, lineEnd(md, unit.start), lines.to)) {
        const content = skipPrefix(md, line.start, unit.containers);
        let spaces = 0;
        while (md[content + spaces] === " ") spaces++;
        if (spaces < indent || line.text.trim() === "") continue;
        if (delta > 0) splices.push({ start: content, end: content, text: " ".repeat(delta), rank: 0, allowed, kind: "marker" });
        else splices.push({ start: content, end: content - delta, text: "", rank: 0, allowed, kind: "marker" });
      }
    }
  }
  return { splices };
}

// An ordered item's marker for its number and delimiter (`was`: its marker as written, itemMarker's): as written while its
// number and delimiter are what they were (`001.` stays, never made `1.`), a number written with leading zeros as wide as
// it was; else `fallback` (markerOf's).
function numberMarker(was, number, delimiter, fallback) {
  if (was.number === null || was.delimiter === null) return fallback;
  if (was.number === number && was.delimiter === delimiter) return was.marker;
  if (was.digits > 1 && was.marker.startsWith("0")) return `${String(number).padStart(was.digits, "0")}${delimiter}`;
  return fallback;
}

// The words of a text block that stayed: written where they changed (words.mjs), a link's new address in its
// destination (or its definition, when no other link uses it).
function wordSplices(ctx, entry, unit, attempt) {
  const { md, eol } = ctx;
  const map = ctx.mappedOf(entry.old);
  if (!map) return { reason: "map" };
  const old = oldTokens(ctx.innerOf(ctx.before, entry.old), map);
  if (!old) return { reason: "map" };
  const now = newTokens(ctx.innerOf(ctx.result, entry.now));
  // A Setext underline alone would become a rule or a paragraph. Only ATX can keep an empty heading.
  if (unit.type === "heading" && !now.length && /[\r\n]/.test(md.slice(unit.start, unit.end))) return rewrite(ctx, entry.id);
  const compared = compare(old, now);
  // A disclosure's title (wraps.mjs): the words of its summary.
  const label = map.kind === "detailsTitle" && !isBox(unit);
  // A container of colons' title, a fold's or a callout's: Markdown on its opening line (boxes.mjs).
  const colons = isBox(unit) && (map.kind === "detailsTitle" || Boolean(map.callout));
  // Words of a block deleted beside it (one joined to this one): written as they were written there.
  if (entry.id !== "title" && !label && compared.hunks.some((hunk) => hunk.nb > hunk.na)) {
    const own = ctx.old.get(entry.id);
    const siblings = own ? (own.parent === null ? ctx.oldRoots : ctx.old.get(own.parent).children) : [];
    const at = siblings.indexOf(entry.id);
    for (const near of [siblings[at + 1], siblings[at - 1]]) {
      const gone = near && !ctx.tree.has(near) ? ctx.old.get(near) : null;
      if (gone && gone.text !== null) borrow(now, compared, ctx.tokensOfOld(ctx.was.blocks[gone.text]));
    }
  }
  const cell = Boolean(map.cell);
  const edges = wordsEdges(ctx, map, unit);
  if (!edges) return { reason: "map" };
  const lines = unitLines(md, unit);
  const allowed = label || colons ? [lineStart(md, unit.wrap.open[0]), lineAfter(md, unit.wrap.open[1])] : [lines.from, lines.to];
  // A line break's prefix: an item's or a footnote's definition's indent after its containers' marks.
  const prefix = chainPrefix(unit.type === "listItem" || unit.type === "footnoteDefinition" ? unit.inside : unit.containers);
  // An Obsidian callout's title, a heading and a disclosure's title: on one line.
  const single = unit.type === "heading" || Boolean(map.callout) || label || colons;
  // A callout's title emptied: the spaces before it go with it (`[!faq]-`, as one writes a callout of no title), but for the one
  // that keeps the title row of one of GitHub's types outside a vault (`[!NOTE] `: titleGap), alone on the rest of its line.
  if (map.callout && now.length === 0 && unit.marker) {
    const gap = gapOf(ctx, unit, / data-md-callout="([^"]*)"/.exec(ctx.tree.get(entry.id)?.shell ?? "")?.[1] ?? unit.written);
    return { splices: [{ start: unit.marker[1], end: gap ? endOfLine(md, edges[1]) : edges[1], text: gap, rank: 1, allowed, kind: "words" }] };
  }
  const splices = [];
  const extra = [];
  // A link whose address alone changed.
  for (const { element, url } of compared.links) {
    const link = old.elements[element];
    const done = linkSplice(ctx, link, url, allowed);
    if (done) extra.push(...done);
    else {
      // Written again in its place: unmatch its tokens so that a region takes it.
      const [t0, t1] = old.spans[element];
      for (let index = t0; index < t1; index++) {
        if (compared.matchOld[index] >= 0) compared.matchNew[compared.matchOld[index]] = -1;
        compared.matchOld[index] = -1;
      }
    }
  }
  // An element of a color whose color alone changed (052-md-marks): its marks alone, on the narrow attempt (the whole block's
  // words written again write it anew, its words' source kept: words.mjs writeWords).
  let unlooked = false;
  for (const { element, part } of compared.looks ?? []) {
    const done = attempt.layer === 2 ? lookSplices(ctx, old.elements[element], part, allowed) : null;
    if (done) extra.push(...done);
    else if (attempt.layer === 2) {
      const [t0, t1] = old.spans[element];
      for (let index = t0; index < t1; index++) {
        if (compared.matchOld[index] >= 0) compared.matchNew[compared.matchOld[index]] = -1;
        compared.matchOld[index] = -1;
      }
      unlooked = true;
    }
  }
  if (compared.links.length || unlooked) compared.hunks = rehunk(old, now, compared);
  const regions = regionsOf(old, now, compared, { layer: attempt.layer, edges });
  for (const region of regions) {
    let text = writeWords(now, region, old, compared, {
      md, tier: attempt.tier, html: Boolean(attempt.html), angle: Boolean(attempt.angle), fresh: Boolean(attempt.fresh), mode: single ? "single" : "splice", cell,
      breaks: Boolean(ctx.dialect.breaks), obsidian: Boolean(ctx.dialect.obsidian), tagsAsWords: Boolean(attempt.tagsAsWords), references: label, eol, prefix, markers: markersNear(ctx.view, region.from), atoms: ctx.atoms,
      before: md.slice(Math.max(0, region.from - 2), region.from), after: md.slice(region.to, region.to + 2),
      following: md.slice(region.to, Math.max(region.to, edges[1])), // (the rest of the block's words: a typed price's `$` asks what follows, escape.mjs)
      lineStart: !label && LINE_START.test(md.slice(lineStart(md, region.from), region.from)),
      dollar: !label && md[region.from - 1] === "$" && LINE_START.test(md.slice(lineStart(md, region.from), region.from - 1)),
      marked: !OWN_LINE.test(md.slice(lineStart(md, region.from), region.from)),
      lead: md.slice(lineStart(md, region.from), region.from), own: true,
    });
    if (typeof text !== "string") return text;
    if (single && /[\r\n]/.test(text)) return { reason: "unsupported" };
    // The first words in an empty ATX heading need separation from either run of hashes.
    if (unit.type === "heading" && edges[0] === edges[1] && region.from === edges[0] && text) {
      if (md[region.from - 1] === "#") text = ` ${text}`;
      if (md[region.from] === "#") text += " ";
    }
    if (colons && edges[0] === edges[1] && region.from === edges[0] && text) text = intoEmpty(md, unit.wrap.says, text);
    // A callout of no title given one: a space after its `[!type]`, the one it has where that is all its line has (`[!NOTE] `).
    else if (map.callout && edges[0] === edges[1] && region.from === edges[0] && text && !/[ \t]$/.test(md.slice(region.from - 1, region.from))) {
      text = ` ${text}`;
      if (md.slice(region.from, endOfLine(md, region.from)) === " ") region.to = region.from + 1;
    }
    // An item of no words given some: a space after its marker.
    if (map.start < 0 && unit.type === "listItem" && region.from === edges[0] && text && !/[ \t]$/.test(md.slice(region.from - 1, region.from))) text = ` ${text}`;
    // A footnote of no words given some (`[^1]:`): a space after its label.
    if (edges[0] === edges[1] && region.from === edges[0] && text && /\]:$/.test(md.slice(lineStart(md, region.from), region.from))) text = ` ${text}`;
    splices.push({ start: region.from, end: region.to, text, rank: 1, allowed, kind: "words" });
  }
  // A marker alone cannot interrupt a paragraph (including the parent item’s own words).
  if (attempt.separate && unit.type === "listItem" && !now.length && !lines.shared && touchesBefore(md, lines.from, unit.containers)) {
    extra.push({ start: lines.from, end: lines.from, text: prefixesOf(unit.containers).blank + eol, rank: 0, allowed, kind: "words" });
  }
  // A mark of the file's left where it stood whose neighbours changed so that GitHub no longer reads it (`**注意**` with ：
  // typed at its end): the block's words written whole, where its format is its HTML tags (words.mjs assemble).
  // So too an inline `$$x$$` left alone on its line, which would be a formula block (assemble writes it `$x$`), and `$$` that comes to open one (words.mjs headDollars).
  if (attempt.layer === 2 && (marksBroken(md, [...splices, ...extra], map.elements ?? [], edges) || (!single && !cell && (blockMade(md, [...splices, ...extra], map, edges) || dollarsMade(md, [...splices, ...extra], edges))))) return wordSplices(ctx, entry, unit, { ...attempt, layer: 3 });
  return { splices: [...splices, ...extra] };
}


// Whether `splices` (of one block, none overlapping) leave a mark of strong, emphasis or strikethrough that held by
// CommonMark's rule (GitHub's; the parse reads a run of one by it, and a run of more by the CJK-friendly amendment too) where
// it no longer holds by it (the review of md-syntax, 2026-12-13: Gallery would read the bold, GitHub its marks as words). The
// block's words with a character either side, before and after: a run of marks reaches no further.
function marksBroken(md, splices, elements, edges) {
  if (!splices.length) return false;
  const ordered = [...splices].sort((a, b) => a.start - b.start || a.end - b.end);
  const lo = Math.max(0, Math.min(edges[0], ordered[0].start) - 1);
  const hi = Math.min(md.length, Math.max(edges[1], ...ordered.map((splice) => splice.end)) + 1);
  let now = "";
  let at = lo;
  for (const splice of ordered) {
    now += md.slice(at, splice.start) + splice.text;
    at = splice.end;
  }
  now += md.slice(at, hi);
  const was = md.slice(lo, hi);
  const holds = (text, from, to, opening) => {
    const ch = text[from];
    while (from > 0 && text[from - 1] === ch) from--;
    while (to < text.length && text[to] === ch) to++;
    const can = delimiterCan(ch, text[from - 1], text[to]);
    return opening ? can.open : can.close;
  };
  for (const element of elements) {
    if (element.html || !["strong", "em", "s"].includes(element.type) || !(element.open[1] > element.open[0])) continue;
    for (const [from, to, opening] of [[...element.open, true], [...element.close, false]]) {
      if (from < lo || to > hi || ordered.some((splice) => splice.start < to && splice.end > from)) continue;
      if (!holds(was, from - lo, to - lo, opening)) continue;
      let shift = 0;
      for (const splice of ordered) if (splice.end <= from) shift += splice.text.length - (splice.end - splice.start);
      if (!holds(now, from - lo + shift, to - lo + shift, opening)) return true;
    }
  }
  return false;
}

// Whether `splices` (of one block, none overlapping) leave a `$$` of the file's words where it opens a formula to other readers, which it did not (words.mjs headDollars).
function dollarsMade(md, splices, edges) {
  if (!splices.length || !md.slice(...edges).includes("$")) return false;
  const ordered = [...splices].sort((a, b) => a.start - b.start || a.end - b.end);
  const kept = []; // [where a run of `text` starts, where the file has it, -1 a splice's words]
  let text = "";
  let at = lineStart(md, Math.min(edges[0], ordered[0].start));
  const end = endOfLine(md, Math.max(edges[1], ordered.at(-1).end));
  for (const splice of [...ordered, { start: end, end, text: "" }]) {
    kept.push([text.length, at]);
    text += md.slice(at, splice.start);
    kept.push([text.length, -1]);
    text += splice.text;
    at = splice.end;
  }
  let from = 0;
  for (const line of text.split(/(?<=[\r\n])/)) {
    const opens = opensFormula(line.replace(/[\r\n]+$/, ""));
    if (opens) {
      const place = from + line.indexOf("$$");
      const [start, source] = kept.findLast((each) => each[0] <= place);
      if (source >= 0 && opens & ~openedAt(md, source + place - start)) return true;
    }
    from += line.length;
  }
  return false;
}

// Whether `splices` (of one block, none overlapping) leave an inline formula of the file's between two `$$` with nothing else on its lines.
function blockMade(md, splices, map, edges) {
  const formulas = (map.atomAt ?? []).filter((item) => item.kind === "math" && md.startsWith("$$", item.start) && !splices.some((splice) => splice.start < item.end && splice.end > item.start));
  if (!formulas.length || !splices.length) return false;
  const [from, to] = [lineStart(md, Math.min(edges[0], splices[0].start)), endOfLine(md, Math.max(edges[1], splices.at(-1).end))];
  const ordered = [...splices].sort((a, b) => a.start - b.start || a.end - b.end);
  const written = (start, end) => {
    let text = "";
    let at = start;
    for (const splice of ordered) {
      if (splice.start < start || splice.end > end) continue;
      text += md.slice(at, splice.start) + splice.text;
      at = splice.end;
    }
    return text + md.slice(at, end);
  };
  return formulas.some((item) => OWN_LINE.test(/[^\r\n]*$/.exec(written(from, item.start))[0]) && /^[ \t]*(?:[\r\n]|$)/.test(written(item.end, to)));
}

// The hunks again, after some matches were undone.
function rehunk(old, now, compared) {
  const hunks = [];
  let i = 0;
  let j = 0;
  const { matchOld, matchNew } = compared;
  while (i < old.tokens.length || j < now.length) {
    if (i < old.tokens.length && j < now.length && matchOld[i] === j) {
      i++;
      j++;
      continue;
    }
    const hunk = { oa: i, ob: i, na: j, nb: j };
    while (i < old.tokens.length && matchOld[i] < 0) i++;
    while (j < now.length && matchNew[j] < 0) j++;
    hunk.ob = i;
    hunk.nb = j;
    if (hunk.nb === hunk.na && old.tokens.slice(hunk.oa, hunk.ob).every((token) => token.pad)) continue;
    if (hunk.ob > hunk.oa || hunk.nb > hunk.na) hunks.push(hunk);
  }
  return hunks;
}

// Where a text block's words are in the source: [start, end) (for a block of none, where they would go).
function wordsEdges(ctx, map, unit) {
  const { md } = ctx;
  if (isBox(unit) && (map.kind === "detailsTitle" || map.callout)) return unit.wrap.summary ?? [unit.wrap.says.titleAt, unit.wrap.says.titleAt];
  if (map.kind === "detailsTitle") return unit.wrap?.summary ?? null;
  if (map.kind === "title") {
    const title = ctx.view.title;
    if (title.source !== "heading") return null;
    return contentEdges(md, { type: "heading", position: { start: { offset: title.start }, end: { offset: title.end } } });
  }
  if (map.start < 0) {
    if (unit?.type !== "listItem") return null;
    const marker = itemMarker(md, unit);
    let at = marker.content;
    if (marker.box) {
      at = marker.box.start + 3;
      while (md[at] === " ") at++;
    }
    let stop = at;
    while (stop < md.length && md[stop] !== "\n" && md[stop] !== "\r") stop++;
    return [at, at];
  }
  const type = map.cell ? "tableCell" : unit?.type === "heading" ? "heading" : "paragraph";
  // (A to-do item whose words start with a formula or code: its paragraph starts at its box, as remark has it; its words are past that.)
  const box = unit?.type === "listItem" ? itemMarker(md, unit).box : null;
  const start = box?.start === map.start ? box.start + 3 + /^[ \t]*/.exec(md.slice(box.start + 3, map.stop))[0].length : map.start;
  return contentEdges(md, { type, position: { start: { offset: start }, end: { offset: map.stop } } });
}

// A link's new address written where it is: an inline link's destination; a reference's definition when no other
// link uses it. Null when neither (the link is written again: wordSplices).
function linkSplice(ctx, link, url, allowed) {
  const { md } = ctx;
  if (link.form === "inline") {
    const close = md.slice(link.close[0], link.close[1]);
    const found = /^\]\([ \t]*(?:\r\n|\n|\r)?[ \t]*(<(?:[^<>\\\r\n]|\\.)*>|(?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))*)/.exec(close);
    if (!found) return null;
    const start = link.close[0] + found[0].length - found[1].length;
    return [{ start, end: start + found[1].length, text: destination(url), rank: 1, allowed, kind: "link" }];
  }
  if (["full", "collapsed", "shortcut"].includes(link.form) && link.identifier) {
    let uses = 0;
    let definition = null;
    const walk = (node) => {
      if ((node.type === "linkReference" || node.type === "imageReference") && node.identifier === link.identifier) uses++;
      if (node.type === "definition" && node.identifier === link.identifier && !definition) definition = node;
      for (const child of node.children ?? []) walk(child);
    };
    walk(ctx.parsed.tree);
    if (uses !== 1 || !definition) return null;
    const text = md.slice(definition.position.start.offset, definition.position.end.offset);
    const found = /^[^\]]*\]:[ \t]*(?:\r\n|\n|\r)?[ \t]*(<(?:[^<>\\\r\n]|\\.)*>|\S+)/.exec(text);
    if (!found) return null;
    const start = definition.position.start.offset + found[0].length - found[1].length;
    const lines = [lineStart(md, definition.position.start.offset), lineAfter(md, definition.position.end.offset)];
    return [{ start, end: start + found[1].length, text: destination(url), rank: 1, allowed: lines, kind: "link" }];
  }
  return null;
}

// The marks of an element of a color whose color alone changed to `part` (052-md-marks, "写回只动标记": words.mjs compare's looks),
// the words between them as they are: an element of the file's HTML tags (a <span style>, a <mark>) its opening tag the new
// color's (ink.mjs inkTag; a yellow background <mark>) and its closing tag the one that closes it, where that differs; a vault's
// ==…== its opening ==, its emoji the new colour's (Obsidian's six), or for a background of no colour of Obsidian's its tags.
// Null for any other (written again in its place).
function lookSplices(ctx, element, part, allowed) {
  const { md } = ctx;
  const ink = partInk(part);
  if (!ink || !element) return null;
  let open = null;
  let close = null;
  if (element.html) [open, close] = part === "mark" ? ["<mark>", "</mark>"] : [inkTag(ink), "</span>"];
  else if (element.type === "mark" && ctx.dialect.obsidian && ink.family === "highlight") {
    if (Object.hasOwn(HIGHLIGHT_EMOJI, ink.name)) open = `==${ink.name === "yellow" ? "" : HIGHLIGHT_EMOJI[ink.name]}`;
    else [open, close] = [inkTag(ink), "</span>"];
  }
  if (open === null) return null;
  const splices = [{ start: element.open[0], end: element.open[1], text: open, rank: 1, allowed, kind: "look" }];
  if (close !== null && md.slice(element.close[0], element.close[1]) !== close) splices.push({ start: element.close[0], end: element.close[1], text: close, rank: 1, allowed, kind: "look" });
  return splices;
}

// A code block's (or a formula block's) text that stayed: each run that changed replaced, its new lines under the
// block's prefix, the fences made longer when the text holds one as long. A code block's compared character for
// character (the page sends it as it shows it); a formula block's with the page's spaces (it sends its TeX as a text
// block's words, a non-breaking space a space): the file's own non-breaking spaces stay where the reader changed nothing.
function codeSplices(ctx, entry, unit, { bare = false } = {}) {
  const { md, eol } = ctx;
  const map = ctx.mappedOf(entry.old);
  if (!map) return { reason: "map" };
  const lines = unitLines(md, unit);
  const allowed = [lines.from, lines.to];
  const oldChars = [];
  for (let index = 0; index < map.from.length; index++) if (map.from[index] >= 0) oldChars.push(index);
  const exact = entry.old.kind === "code";
  const oldText = newTokens(ctx.innerOf(ctx.before, entry.old), { code: true, exact }).map((token) => token.ch).join("");
  let nowText = newTokens(ctx.innerOf(ctx.result, entry.now), { code: true, exact }).map((token) => (token.t === "c" ? token.ch : null));
  if (nowText.includes(null)) return { reason: "unsupported" };
  nowText = nowText.join("");
  let was = oldText;
  if (map.kind === "tex") {
    const found = /^\\\[([\s\S]*)\\\]$/.exec(nowText);
    const before = /^\\\[([\s\S]*)\\\]$/.exec(oldText);
    if (!found || !before) return { reason: "unsupported" };
    nowText = found[1];
    was = before[1];
  }
  if (was.length !== oldChars.length) return { reason: "map" };
  let head = 0;
  while (head < was.length && head < nowText.length && was[head] === nowText[head]) head++;
  let tail = 0;
  while (tail < was.length - head && tail < nowText.length - head && was[was.length - 1 - tail] === nowText[nowText.length - 1 - tail]) tail++;
  const prefix = codePrefix(md, map, unit);
  if (prefix === null) return { reason: "unsupported" };
  const typed = nowText.slice(head, nowText.length - tail);
  const next = nowText[nowText.length - tail] ?? "\n";
  const added = typed.replace(/\n/g, (_, at) => eol + (bare && (typed[at + 1] ?? next) === "\n" ? prefix.trimEnd() : prefix));
  const splices = [];
  if (was.length === 0) {
    // An empty block given text: on the line before its closing fence.
    const close = linesOf(md, lines.from, lines.to).at(-1);
    if (!close || close.start === lines.from || !/^[ \t>]*(`{3,}|~{3,}|\$\$+|\\\])[ \t]*$/.test(close.text)) return { reason: "unsupported" };
    splices.push({ start: close.start, end: close.start, text: prefix + added + eol, rank: 1, allowed, kind: "code" });
  } else if (head === was.length - tail && head < was.length) {
    // Text put in where nothing was taken out: after the character before, else before the one after.
    const at = head > 0 ? map.to[oldChars[head - 1]] : map.from[oldChars[head]];
    splices.push({ start: at, end: at, text: added, rank: 1, allowed, kind: "code" });
  } else if (head === was.length - tail) {
    const at = map.to[oldChars[was.length - 1]];
    splices.push({ start: at, end: at, text: added, rank: 1, allowed, kind: "code" });
  } else {
    splices.push({ start: map.from[oldChars[head]], end: map.to[oldChars[was.length - tail - 1]], text: added, rank: 1, allowed, kind: "code" });
  }
  // Fences as long as a run of their character starting a line of the text: made longer.
  if (map.kind === "code") {
    let fence = unit.start;
    while (md[fence] === " ") fence++;
    const run = /^(`{3,}|~{3,})/.exec(md.slice(fence, fence + 40));
    if (run) {
      let longest = 0;
      for (const line of nowText.split("\n")) {
        const found = /^ {0,3}(`+|~+)/.exec(line);
        if (found && found[1][0] === run[1][0]) longest = Math.max(longest, found[1].length);
      }
      if (longest >= run[1].length) {
        const longer = run[1][0].repeat(longest + 1);
        splices.push({ start: fence, end: fence + run[1].length, text: longer, rank: 0, allowed, kind: "fence" });
        const close = linesOf(md, lines.from, lines.to).at(-1);
        const closing = close && close.start > lines.from ? /^([ \t>]*)(`{3,}|~{3,})/.exec(close.text) : null;
        if (closing && closing[2][0] === run[1][0]) splices.push({ start: close.start + closing[1].length, end: close.start + closing[1].length + closing[2].length, text: longer, rank: 0, allowed, kind: "fence" });
      }
    }
  }
  return { splices };
}

// What a new line of a code block starts with: its container prefix and indentation, as a line break of the block
// already in the view maps it (the part after the line ending), or the prefix of the block's lines.
function codePrefix(md, map, unit) {
  let blank = null; // (a blank line's, which may have no spaces: where it has no other)
  for (let index = 0; index < map.from.length; index++) {
    if (map.from[index] < 0 || (md[map.from[index]] !== "\r" && md[map.from[index]] !== "\n")) continue;
    const ending = md.slice(map.from[index], map.to[index]).match(/^(?:\r\n|\n|\r)/)?.[0];
    if (!ending) continue;
    const prefix = md.slice(map.from[index] + ending.length, map.to[index]);
    if (!/[\r\n]/.test(md[map.to[index]] ?? "\n")) return prefix;
    blank ??= prefix;
  }
  if (blank !== null) return blank;
  const first = md.slice(lineStart(md, unit.start), unit.start);
  if (/^[ \t>]*$/.test(first)) return first;
  return chainPrefix(unit.containers) || "";
}

// The title's words: the heading's it comes from; the front matter's value; else a heading 1 put first. A title whose
// words are all taken away (stage P2c, docs/folders.md "The big title") falls back to the file's name: the heading's
// lines go (and one blank line after them), the front matter's `title` line goes (its fences stay: the bar is the
// page's); the next source then is the title, and where that is a heading 1 of the text below, the check refuses it.
function titleSplices(ctx, entry, attempt) {
  const { md, eol, view } = ctx;
  const title = view.title;
  const tokens = newTokens(ctx.innerOf(ctx.result, entry.now));
  const emptied = tokens.every((token) => token.t === "c" && /\s/.test(token.ch));
  if (title.source === "heading" && !emptied) return wordSplices(ctx, entry, { type: "heading", containers: [], start: title.start, end: title.end }, attempt);
  if (title.source === "heading") {
    const start = lineStart(md, title.start);
    let end = lineAfter(md, title.end);
    const blank = /^[ \t]*(?:\r\n|\n|\r)/.exec(md.slice(end));
    if (blank) end += blank[0].length;
    return { splices: [{ start, end, text: "", rank: 1, allowed: [start, end], kind: "title" }] };
  }
  if (!tokens.every((token) => token.t === "c")) return { reason: "unsupported" };
  const text = tokens.map((token) => token.ch).join("");
  // The front matter's title: its `title` key written as the property table writes a value (properties.mjs writeTitle: a
  // comment after it and its quotes kept, an anchor's refused, the front matter's data checked), the front matter's source
  // replaced by what that gives (the same but for the title's lines; the check of the whole file below holds the rest).
  if (title.source === "front-matter") {
    const front = view.frontMatter;
    const written = writeTitle(front.type, md.slice(front.start, front.end), emptied ? null : text);
    if (written.refused) return { reason: ["readonly", "referenced"].includes(written.refused) ? "readonly" : written.refused === "missing" ? "unsupported" : "verify" };
    return { splices: [{ start: front.start, end: front.end, text: written.source, rank: 1, allowed: [front.start, front.end], kind: "title" }] };
  }
  if (emptied) return { splices: [] };
  const at = view.frontMatter ? lineAfter(md, view.frontMatter.end) : 0;
  const lead = at > 0 && !/[\r\n]$/.test(md.slice(0, at)) ? eol : "";
  const heading = `# ${escapeWords(text, { tier: attempt.tier ?? 0, lineStart: false, obsidian: Boolean(ctx.dialect.obsidian), tagsAsWords: Boolean(attempt.tagsAsWords) })}`;
  const rest = md.slice(at);
  return { splices: [{ start: at, end: at, text: lead + heading + (rest.length ? eol + (/^[ \t]*(?:\r\n|\n|\r)/.test(rest) ? "" : eol) : eol), rank: 0, allowed: [at, at], kind: "title" }] };
}

// ---------- applying ----------

// The splices applied from the back (sorted by place, then rank: markers, words, units put in after, removals, units
// put in first), each one's change checked to stay inside the range it may write; the file's ending kept.
function apply(ctx, splices) {
  const { md, parsed, eol } = ctx;
  // At one place: what puts text in before what replaces text; markers, then words and units put in after the unit
  // before them (an inner box's before an outer one's), then units put first in a box (an outer box's first).
  const empty = (splice) => (splice.end === splice.start ? 0 : 1);
  const depthOrder = (a, b) => (a.rank === 1 && b.rank === 1 ? (b.depth ?? 0) - (a.depth ?? 0) : a.rank === 3 && b.rank === 3 ? (a.depth ?? 0) - (b.depth ?? 0) : 0);
  const ordered = splices.map((splice, index) => ({ ...splice, index })).sort((a, b) => a.start - b.start || empty(a) - empty(b) || a.rank - b.rank || depthOrder(a, b) || a.index - b.index);
  const overlap = [];
  for (let index = 1; index < ordered.length; index++) {
    const [a, b] = [ordered[index - 1], ordered[index]];
    if (b.start < a.end) overlap.push(a.change, b.change);
  }
  if (overlap.length) return { overlap };
  const scope = [];
  for (const splice of ordered) {
    // A new line break must stay separate from a neighbouring one. In a mixed file a bare CR
    // can otherwise swallow the LF of a separator (or a new CR the LF of the next blank line).
    // Extend only the generated break to CRLF, leaving both sides of the edit untouched.
    if (md[splice.start - 1] === "\r" && md[splice.start] !== "\n" && splice.text.startsWith("\n")) splice.text = "\r" + splice.text;
    if (md[splice.end] === "\n" && md[splice.end - 1] !== "\r" && splice.text.endsWith("\r")) splice.text += "\n";
    // The part that changes: the splice's text against what it replaces, less what they share at either end.
    const was = md.slice(splice.start, splice.end);
    let head = 0;
    while (head < was.length && head < splice.text.length && was[head] === splice.text[head]) head++;
    let tail = 0;
    while (tail < was.length - head && tail < splice.text.length - head && was[was.length - 1 - tail] === splice.text[splice.text.length - 1 - tail]) tail++;
    const [start, end] = [splice.start + head, splice.end - tail];
    if (start === end && splice.text.length - head - tail === 0) continue;
    if (start < splice.allowed[0] || end > splice.allowed[1]) scope.push(splice.change);
  }
  let out = "";
  let at = 0;
  for (const splice of ordered) {
    out += md.slice(at, splice.start) + splice.text;
    at = splice.end;
  }
  out += md.slice(at);
  // A file of no final newline ends with none: the line ending the write left at its end taken off whole, whichever it is
  // (a file of mixed endings: the line before a last block taken away may end CRLF in a file of LF, or the other way round).
  const ending = /(?:\r\n|\n|\r)$/.exec(out)?.[0];
  if (!parsed.finalNewline && ending) out = out.slice(0, -ending.length);
  else if (parsed.finalNewline && out && !ending) out += eol;
  return { md: out, scope, splices: ordered };
}

import fs from "node:fs/promises";
import path from "node:path";
import { asideOf, checkAnnotations, cleanAnchor, cleanItem, cleanPlace, copyIn, itemsText, readItems, sameWords, unknownIds, withoutItems } from "../shared/annotations.mjs";
import { cleanAgain, moveStatus, statusOf } from "../shared/note-status.mjs";
import { cleanWebItem } from "../shared/web-notes.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { slugPattern } from "../shared/places.mjs";
import { hashOf } from "./source.mjs";
import { reportUnits } from "./source/report-units.mjs";
import { blockWords } from "./source/changes.mjs";
import { blockEdits, blockSteps, editsFrom, lineBefore, lineReview, linesTouchedBy, marksReview, noteReview, readerEdits, touchedBy, writers } from "./annotations-review.mjs";
import { wholeFrom } from "./history.mjs";
import { textLayout } from "../shared/text-units.mjs";

// The reader's 批注 of a report, on the server (docs/editor.md "Annotations"): its state's annotations.json (documents/<file id>/),
// read, checked against the report and written here, one write at a time in the edit service's queue
// (service.mjs annotations). The check (shared/annotations.mjs checkAnnotations) runs whenever the
// report's file was written, by anyone (the preview's announcement of a change: a commit, an Agent,
// another tab), and before every answer: one whose words moved or changed in part follows them; one whose words or blocks
// are gone, or are in several places alike, is never deleted (W7): it stays as it was, and the answers say it (`states`:
// lost, ambiguous) for the page's list to put it apart, where the reader places it again or deletes it. A new one the file
// does not hold yet, a block's id or its words being on their way in a commit that can be slower than the reader, is not
// judged until it does: it stands as it was sent, whatever is saved or written meanwhile (`waiting`, kept here and not in
// the file, for a while: a commit that never comes leaves an annotation of nothing, then lost as any other); so does one
// placed again (a `put` of another anchor). The file is written only when something changed and taken away when nothing is
// left.
// Where each stands (W7, as a plain page's W6: ../shared/note-status.mjs): open, or resolved (已完成) once an Agent said it acted on
// it (done: the document's version then kept among its versions, `reviewVersion`) or the reader marked it so; every move by
// moveStatus. Since 2026-12-16 an Agent's done resolves it at once (no 待你确认 between): the reader sees what the Agent did by the
// document's review of its changes, and the list's 对比 (as=review below) is no longer asked for by the workbench. A note keeps the document's version it was made at (`version`: its file's hash, history's), what 待你确认's 对比
// compares from (review: ./annotations-review.mjs, block by block).
// A Markdown file's (md-notes-server, docs/folders.md "Notes on a Markdown file": the engine's format's noteKind, `kind`
// "markdown"): the same, on the blocks of its view (their shadow ids, never in the .md); its check finds a note's words in the
// whole file where its blocks no longer hold them (`searchAll`: the ids are guessed by the words); each one found is said by the
// lines of the .md it is on (`placesOf`: exact, or its blocks' whole), kept as its `place` (where it was the last time it was
// looked at: shown, never what it is found by), answered as `lines` and `stale`; a file shown as its text (`rawOf`: past 2 MB,
// not UTF-8, too slow or heavy to read) has its notes listed, copied and handled as they are kept, unchecked, none made there,
// each one's words looked for in its lines all the same where it is UTF-8 (`rawPlacesOf`, md-notes-raw: a worker reads it a window
// at a time, no view of it made): found once, the lines its words are on now (`stale` false, its kept `place` never written for it).
// Its 对比 (md-notes-review, D8) compares the words first, and the .md's lines around the note where those show nothing there and
// the file changed (its marks alone: ./annotations-review.mjs marksReview); the reader's own edits copied are its lines (readerEdits).
// Nothing here writes the document's file: annotations.json alone (`write`, the store's), and a version of the file as it is
// kept in its history (history.keep) where a note is made or done.

const WAITED_FOR = 10 * 60 * 1000;
// The most of an Agent's writes between a note's version and the one it was said acted on at read to tell the reader's own
// changes in its 对比 apart (W7b's review); more, none told apart.
const AGENT_WRITES_READ = 8;
// What a gallery command removed (gallery notes remove) is offered back to a page that reads it within this long (its 撤销).
const COMMAND_REMOVED_FOR = 2 * 60 * 1000;
// Two places of a note alike (cleanPlace's: its lines, whether exact, the version of the file they are of).
const samePlace = (a, b) => Boolean(a && b) && a.startLine === b.startLine && a.endLine === b.endLine && a.exact === (b.exact === true) && (a.version ?? "") === (b.version ?? "");

// The units of a report's text as its 批注 are checked against them (reportUnits): ./source/report-units.mjs, where a Markdown
// file's check made in its worker reads them too (src/formats/markdown/bounded-jobs.mjs noteCheck).
export { reportUnits };

/**
 * fileOf(slug): where a report's annotations.json is (the edit engine's: a folder's document's in its state); sourceOf(slug):
 * its file (the `path` describe answers); titleOf(slug) (optional): a title its list names it by over its h1 (none: its h1);
 * read(slug): the report as its pages see it ({ text } or null: the edit service's read); write(file, text): writes a file
 * whole (writeAtomic). now(): the time (ms). `verify` false (gallery notes with no server running: nothing here knows the report as its pages see
 * it) reads and writes the file as it is, never checking an annotation against the report, so nothing is deleted, rewritten
 * or reordered by looking at it; the report is read only to say where each one is. `history` (the edit service's: keep(slug,
 * source), the file kept among its versions as a take of it is; list(slug), its versions oldest first [{ id, time, version, by }];
 * read(slug, id), a version's file; view(slug, source), a file as its pages see it), none: no 对比 and no reader's edits copied.
 * A Markdown file's (the format's noteKind): `kind` ("markdown": its answers say it, each item with `lines` and `stale`),
 * `searchAll` (checkAnnotations'), `placesOf(slug, source, { items, states, texts, version })` (the lines of the file `source`
 * each checked note is on: { places: { id: { startLine, endLine, exact, version } | null } }, or null; a promise of it too) and
 * `rawOf(slug, { cheap })` (why its file is shown as its text, { reason }, or null: its notes then unchecked, none made; `cheap`
 * by its bytes alone). `checkOf(slug, report, { items, keep, version })` (md-notes-bound: the check of the notes `items` against
 * `report`, the read's, its units, checkAnnotations and their lines made away from this thread, the format's worker; `keep` the
 * ids checkAnnotations keeps, `version` the file's): a promise of { items, changed, places, waiting, states, units (those a caller
 * reads: report-units.mjs unitsNamed), lines (placesOf's places, or null: each keeps the lines it had) }, { unchecked } where that
 * could not be made (past its time or its heap: its notes then listed as kept, unchecked, their lines `stale` unless of this
 * version, nothing lost; never written for it), or null where it is not made there (this thread checks them, as before).
 * `anchorOf(slug, source, { start, end, textsOf })` (a selection of the file `source`, offsets of its text without its byte order
 * mark, as a note's anchor: { anchor } or { reason }, or null; a promise of it too: fromSource's, md-notes-source).
 * `rawPlacesOf(slug, file, { items, reason, size })` (md-notes-raw: the notes `items` of a file shown as its text, `file` its path,
 * `reason` rawOf's, `size` its bytes, looked for in its lines away from this thread): a promise of { places (by id: note-places.mjs
 * rawPlaces's), version (the file's now) }, or of anything else (or null) where none was read (not UTF-8, past its time: each as
 * kept, its lines stale).
 */
export function createAnnotations({ titleOf = null, sourceOf, read, write = writeAtomic, now = Date.now, verify = true, fileOf: notesFile, valid: validDocument = null, history = null, kind = null, searchAll = false, placesOf = null, rawOf = null, checkOf = null, anchorOf = null, rawPlacesOf = null }) {
  if (typeof notesFile !== "function" || typeof sourceOf !== "function") throw new Error("createAnnotations needs fileOf and sourceOf (the edit engine's): none was given");
  // The title a document's list names it by over its h1 (`titleOf(slug)`), null for none.
  const keptTitle = titleOf ?? (async () => null);
  const commandRemoved = new Map(); // slug -> { at, items }: what a gallery command removed last, offered back as 撤销 to the page that reads it
  const waiting = new Map(); // slug -> Map(id -> when it came): new ones the file does not hold yet
  const parsed = new Map(); // slug -> { text, units }: the last report read, parsed once while it stays the same
  const unitsOf = (slug, text) => {
    const known = parsed.get(slug);
    if (known?.text === text) return known.units;
    const units = reportUnits(text);
    parsed.set(slug, { text, units });
    return units;
  };
  // Where a document's notes are: `fileOf`'s (a folder's document: its state's, documents/<file id>/annotations.json).
  const fileOf = (slug) => notesFile(slug);
  const valid = (slug) => typeof slug === "string" && slugPattern.test(slug) && (!validDocument || validDocument(slug));

  async function load(slug) {
    const text = await fs.readFile(fileOf(slug), "utf8").catch(() => null);
    return { text, items: text === null ? [] : readItems(text) };
  }

  // The file as `items` say (none: no file), what it held of a plain page's 批注 kept after them (asideOf: one file, read as a
  // Gallery document now, a plain page before or after), and when 复制批注 last took them and of which version of the document
  // (`copy`: { copied, copiedVersion }, as it was unless said); returns its version.
  async function store(slug, items, before, copy = copyIn(before)) {
    const text = itemsText(items, asideOf(before, cleanWebItem, items), copy);
    if (text === before) return versionOf(text);
    if (text === null) await fs.rm(fileOf(slug), { force: true });
    else await write(fileOf(slug), text);
    return versionOf(text);
  }
  const versionOf = (text) => (text === null ? "" : hashOf(text));

  // The new annotations still waited for (those waited for too long are judged as any other).
  const waitedFor = (slug) => {
    const list = waiting.get(slug) ?? waiting.set(slug, new Map()).get(slug);
    for (const [id, at] of list) if (now() - at > WAITED_FOR) list.delete(id);
    return list;
  };

  /**
   * The annotations checked against the report (and written when that changed them): { items, units,
   * places, states (those not placed: lost, ambiguous), version, missing (no report) }. `keep`: the id of one kept whatever
   * is found. `raw`: rawOf's answer where the caller asked it already (a change's), else asked here. `items` given (a change's)
   * are written whatever the report is: missing too.
   */
  async function check(slug, { keep = null, items: given = null, before = undefined, raw: asked = undefined } = {}) {
    const loaded = given ? { items: given, text: before } : await load(slug);
    // A file shown as its text (rawOf: a Markdown file's past 2 MB, not UTF-8, too slow or heavy to read): its notes as they are
    // kept, nothing checked, placed or moved (no view to check them against: each would read as lost). Asked in full where there
    // are notes or a change writes them (its last one removed too: written as for any, never read against a view of the whole
    // file); a read of a file with none asks only what its bytes say (`cheap`: past 2 MB, not UTF-8, the file's read alone, no
    // view of it worked out for that; one too slow or heavy read as the report below reads it, within the reader's bounds).
    const raw = asked !== undefined ? asked : await rawFile(slug, { cheap: !loaded.items.length && !given });
    if (raw) {
      const version = given ? await store(slug, loaded.items, loaded.text) : versionOf(loaded.text);
      // Each one's words looked for in the file's lines (md-notes-raw), its lines then the file's now; none written for it.
      const found = await rawPlacedNow(slug, raw, loaded.items);
      return { items: loaded.items, units: [], places: new Map(), states: new Map(), version, text: loaded.text, missing: false, raw, ...(found ? { rawPlaces: found.places, fileVersion: found.version } : {}) };
    }
    const report = await read(slug).catch(() => null);
    if (!report) {
      // No report, while a change has notes to write (`given`): the file went, or became one shown as its text, between the
      // change's read of it and this one (an Agent's write landing meanwhile: saved as GBK, appended past 2 MB; deleted and
      // written again). What the change made is written all the same, never answered and dropped: one shown as its text now as
      // the raw one above (`why` in its answer), else as it was sent (`missing`: none checked; found once the file is back).
      const turned = given ? await rawFile(slug) : null;
      if (turned) return { items: loaded.items, units: [], places: new Map(), states: new Map(), version: await store(slug, loaded.items, loaded.text), text: loaded.text, missing: false, raw: turned };
      const version = given ? await store(slug, loaded.items, loaded.text) : versionOf(loaded.text);
      return { items: loaded.items, units: [], places: new Map(), states: new Map(), version, text: loaded.text, missing: true };
    }
    const fileVersion = versionNow(report);
    // A Markdown file's notes checked away from this thread (`checkOf`, md-notes-bound: its units, the check and their lines in
    // the worker its view was read in, this thread waiting on none of it), where there are notes and a check of them is made.
    if (verify && checkOf && loaded.items.length) {
      const expected = waitedFor(slug);
      const away = await checkedAway(slug, report, loaded.items, new Set([...expected.keys(), keep]), fileVersion);
      if (away?.unchecked) {
        // Not made (past its time or its heap; the worker failed): as they are kept, none judged, lost or moved (as for a file shown
        // as its text: rawOf above), what a change made written all the same, nothing of the check's.
        const version = given ? await store(slug, loaded.items, loaded.text) : versionOf(loaded.text);
        return { items: loaded.items, units: [], places: new Map(), states: new Map(), version, text: loaded.text, missing: false, fileVersion, unchecked: away.unchecked };
      }
      if (away) {
        for (const id of expected.keys()) if (!away.waiting.has(id)) expected.delete(id);
        const placed = placedBy(away.items, away.lines);
        const items = placed ?? away.items;
        const version = away.changed || given || placed ? await store(slug, items, loaded.text) : versionOf(loaded.text);
        return { items, units: away.units, places: away.places, states: away.states, version, text: loaded.text, missing: false, fileVersion };
      }
    }
    // Its units parsed only where there are notes to check (none: a page's read of a document that has none parses nothing).
    const units = loaded.items.length ? unitsOf(slug, report.text) : [];
    if (!verify) {
      const version = given ? await store(slug, loaded.items, loaded.text) : versionOf(loaded.text);
      const { places, states } = checkAnnotations(loaded.items, units, { searchAll });
      return { items: loaded.items, units, places, states, version, text: loaded.text, missing: false, fileVersion };
    }
    const expected = waitedFor(slug);
    const result = checkAnnotations(loaded.items, units, { keep: new Set([...expected.keys(), keep]), searchAll });
    for (const id of expected.keys()) if (!result.waiting.has(id)) expected.delete(id);
    const placed = await placedNow(slug, report, result, units);
    const items = placed ?? result.items;
    const version = result.changed || given || placed ? await store(slug, items, loaded.text) : versionOf(loaded.text);
    return { items, units, places: result.places, states: result.states, version, text: loaded.text, missing: false, fileVersion };
  }

  // Why document `slug`'s file is shown as its text (rawOf's { reason }), or null: one read as a document (a format with no rawOf).
  // `cheap`: by its bytes alone (its size, its encoding), never a view of it worked out to tell (rawOf's option).
  const rawFile = async (slug, { cheap = false } = {}) => (rawOf ? await Promise.resolve().then(() => rawOf(slug, { cheap })).catch(() => null) : null) ?? null;

  // The notes `items` of a file shown as its text (`raw`: rawOf's) looked for in its lines (rawPlacesOf, md-notes-raw): { places,
  // version } or null (none read: not UTF-8, past its time, no such reader). Once for the file as it is (its size, its time, its
  // inode) and the notes' words and places as they stand; one not read is not asked again for those (a file too long to read each
  // time it is listed waits its time once), a file or a note changed since asked again.
  const rawPlacing = new Map(); // slug -> { key, answer }
  async function rawPlacedNow(slug, raw, items) {
    if (!rawPlacesOf || !raw || items.length === 0) return null;
    const file = sourceOf(slug);
    const stat = typeof file === "string" ? await fs.stat(file).catch(() => null) : null;
    if (!stat) return null;
    const asked = items.map((item) => ({ id: item.id, anchor: { quote: item.anchor?.quote ?? "" }, ...(item.place ? { place: item.place } : {}) }));
    const key = JSON.stringify([stat.size, stat.mtimeMs, stat.ino, raw.reason, asked]);
    const known = rawPlacing.get(slug);
    if (known?.key === key) return known.answer;
    const got = await Promise.resolve().then(() => rawPlacesOf(slug, file, { items: asked, reason: raw.reason, size: stat.size })).catch(() => null);
    const answer = got?.places && typeof got.places === "object" ? { places: got.places, version: typeof got.version === "string" ? got.version : "" } : null;
    rawPlacing.set(slug, { key, answer });
    if (rawPlacing.size > 64) rawPlacing.delete(rawPlacing.keys().next().value);
    return answer;
  }

  // A Markdown file's notes (placesOf) placed by the lines of its file as `report` holds it, `result` the check's: the items with the
  // `place` of each that moved there (its lines, exact or its blocks' whole, of the file's version now), or null where none moved
  // (or none could be worked out: each keeps the place it had, said `stale` once the file is another). Worked out once for a file's
  // text, its view and the notes as they stand (`placing`: a list asked again, a copy, places nothing again).
  const placing = new Map(); // slug -> { key, places }
  async function placedNow(slug, report, result, units) {
    if (!placesOf || result.items.length === 0 || typeof report.source !== "string") return null;
    const version = versionNow(report);
    const states = Object.fromEntries(result.states);
    const key = hashOf(JSON.stringify([report.version, version, result.items.map((item) => [item.id, item.anchor]), states]));
    let places = placing.get(slug)?.key === key ? placing.get(slug).places : null;
    if (!places) {
      // The texts the check read of the notes' blocks: a note whose blocks the worker's view reads otherwise is placed whole.
      const named = new Set(result.items.flatMap((item) => item.anchor.blocks ?? []));
      const texts = Object.fromEntries(units.filter((unit) => unit.id && named.has(unit.id)).map((unit) => [unit.id, unit.text]));
      places = (await Promise.resolve().then(() => placesOf(slug, report.source, { items: result.items, states, texts, version })).catch(() => null))?.places ?? null;
      if (!places) return null;
      placing.set(slug, { key, places });
    }
    return placedBy(result.items, places);
  }
  // `items` with the `place` of each that moved (`places`: placesOf's, by id; none: none moved), or null where none moved.
  function placedBy(items, places) {
    if (!places) return null;
    let moved = false;
    const out = items.map((item) => {
      const place = cleanPlace(places[item.id]);
      if (!place || samePlace(place, item.place)) return item;
      moved = true;
      return { ...item, place };
    });
    return moved ? out : null;
  }

  // The check of a Markdown file's notes made away from this thread (checkOf's answer: { items, changed, places, waiting, states,
  // units, lines } or { unchecked }), or null where it is not made there. Kept for the report's text, the file's version and the
  // notes as they stand (a list asked again with nothing changed: its answer at once, nothing sent to the worker again).
  const checksAway = new Map(); // slug -> { key, answer }
  async function checkedAway(slug, report, items, keep, version) {
    const key = hashOf(JSON.stringify([report.version, version, items, [...keep].filter((id) => typeof id === "string").sort()]));
    const known = checksAway.get(slug);
    if (known?.key === key) return known.answer;
    const answer = await Promise.resolve().then(() => checkOf(slug, report, { items, keep: [...keep].filter((id) => typeof id === "string"), version })).catch(() => ({ unchecked: "failed" }));
    if (answer && !answer.unchecked) checksAway.set(slug, { key, answer });
    else checksAway.delete(slug);
    return answer ?? null;
  }

  // A Markdown file's note as an answer gives it (`kind`): `lines` ({ start, end, exact }: its `place`, where it was the last time it
  // was looked at; null for none yet) and `stale` (that place of another version of the file than `fileVersion`, the one now, or of
  // a file that was not checked, `raw`: its lines may be others now). A file shown as its text whose notes' words were looked for in
  // its lines (`rawPlaces`: rawPlacedNow's, by id): one found there by them, the lines its words are on (`exact`: those of its
  // first and last character, never of a block), of the file now, its `place` in the answer that one (never written for it); else
  // its place as kept, `stale` unless of the file's version now.
  const withLines = (item, { fileVersion = "", raw = null, rawPlaces = null } = {}) => {
    const looked = raw && rawPlaces && Object.hasOwn(rawPlaces, item.id) ? rawPlaces[item.id] : undefined;
    if (looked !== undefined) {
      const at = cleanPlace(looked);
      if (!at) return { ...item, lines: null, stale: false };
      const lines = { start: at.startLine, end: at.endLine, exact: looked.raw ? true : at.exact };
      return looked.raw ? { ...item, place: at, lines, stale: false } : { ...item, lines, stale: looked.stale === true };
    }
    const place = cleanPlace(item.place);
    const stale = Boolean(place) && (raw ? true : Boolean(fileVersion) && place.version !== fileVersion);
    return { ...item, lines: place ? { start: place.startLine, end: place.endLine, exact: place.exact } : null, stale };
  };

  // What a gallery command removed lately: { at, items } while it is offered back (the page that reads it says 已删除 N 条批注 with 撤销), else none.
  const removedByCommand = (slug) => {
    const taken = commandRemoved.get(slug);
    if (taken && now() - taken.at > COMMAND_REMOVED_FOR) commandRemoved.delete(slug);
    return commandRemoved.get(slug);
  };
  // `states` (a check's: those not placed, { id: { state, count? } }) where one ran; an answer of none (the anchors a page
  // told, written unchecked) says none, the page keeping what it last heard.
  // A Markdown file's (`kind`): `kind`, each item `withLines`, and `why` its file is shown as its text where it is (none made there).
  // One whose check could not be made (`unchecked`, checkOf's) says no `states` (none judged) and `unchecked`.
  const answer = (slug, { items, version, states = null, fileVersion = "", raw = null, unchecked = null, rawPlaces = null }) => ({
    ok: true,
    ...(kind ? { kind } : {}),
    version,
    items: kind ? items.map((item) => withLines(item, { fileVersion, raw, rawPlaces })) : items,
    ...(states && !unchecked ? { states: Object.fromEntries(states) } : {}),
    ...(unchecked ? { unchecked } : {}),
    ...(raw ? { why: raw.reason } : {}),
    ...(removedByCommand(slug) ? { commandRemoved: removedByCommand(slug) } : {}),
  });

  /** GET annotations?slug=: { ok, version, items, states }, checked first (a Markdown file's: kind, lines and stale, why). */
  async function list(slug) {
    if (!valid(slug)) return [400, { ok: false, reason: "body" }];
    const result = await check(slug);
    if (result.missing) return [404, { ok: false, reason: "missing" }];
    return [200, answer(slug, result)];
  }

  // The document's version as `report` (read's) holds it: its file's hash, what history names a version by (none read: "").
  const versionNow = (report) => (typeof (report?.source ?? report?.text) === "string" ? hashOf(report.source ?? report.text) : "");

  // What the reader changed in Gallery since the notes were last copied (`copy`: { copied (ISO; none: ever), copiedVersion (the
  // version of the file that copy was of) }), block by block, of the versions their saves kept (by "reader"): from the last version
  // before them (another's write, or the one that copy was of) to the file now (W7 as a plain page's W6: D10; ./annotations-review.mjs
  // editsFrom). None where history keeps nothing of it, or the file now is not its last; `unsure` where the stretch reaches back
  // past what history may have thinned away (an Agent's version gone there would be told as the reader's: W7b's review).
  // A Markdown file's (`kind`), line by line of its .md, as a plain page's (readerEdits: { line, before, after }): the Agent edits
  // the file by its lines, a block's shadow id names nothing there, and marks changed alone (bold, a link) are a change of them.
  async function editsSince(slug, report, copy) {
    const none = { edited: [], more: 0 };
    if (!history || typeof report?.source !== "string") return none;
    try {
      await history.keep(slug, report.source);
      const versions = await history.list(slug);
      if (versions.length < 2 || versions.at(-1).version !== versionNow(report)) return none;
      const start = editsFrom(versions, { ...copy, whole: wholeFrom(versions.length) });
      if (start.unsure) return { ...none, unsure: true };
      if (start.from < 0 || start.from === versions.length - 1) return none;
      const before = await history.read(slug, versions[start.from].id);
      if (before === null) return { ...none, unsure: true };
      if (kind) return readerEdits(before, report.source);
      const { edited, more } = blockEdits(blockWords(history.view(slug, before)), blockWords(report.text));
      return { edited, more };
    } catch {
      return none;
    }
  }

  /**
   * GET annotations?slug=&as=copy: what 复制批注 puts on the clipboard, for the workbench to write as
   * Markdown in the UI's language (shared/annotations.mjs annotationsMarkdown): { ok, title, path,
   * items: [{ id, where, blocks, whole, quote, text, state?, count?, again? }], edited?, editedMore? } (each with its id, for the
   * Agent's gallery notes done once it acted on it: the 2026-12-16 visual check), in page order, those whose
   * words are gone (`state` "lost") or in several places alike ("ambiguous", `count`) said so (W7: kept, and the reader's
   * still), only the open ones (W7: one completed, an Agent having acted on it or the reader marked it so, left out; `id`: that one alone, whatever its status,
   * 复制这一条给 Agent), each with what the reader added sending it back (`again`), and what the reader changed in Gallery since
   * the notes were last copied (`edited`, `editedMore`: editsSince; `editedUnsure`: which cannot be told; the time of this copy
   * and the version of the file it was of kept, `copied`, `copiedVersion`). `all` (GET
   * annotations?slug=&as=notes, gallery notes): every one, each also with its id, `status` (and `reviewAt`, `resolvedAt`
   * where it has them), `created` and `updated`. A Markdown file's (`kind`): `kind` "markdown", each item's `lines` and `stale`
   * (withLines), `edited` by the lines of its .md ([{ line, before, after }]: editsSince), and `why` where its file is shown as
   * its text (its items then as they are kept, `blocks` none).
   */
  async function describe(slug, { all = false, id = null } = {}) {
    if (!valid(slug)) return [400, { ok: false, reason: "body" }];
    if (id !== null && typeof id !== "string") return [400, { ok: false, reason: "body" }];
    const result = await check(slug);
    if (result.missing) return [404, { ok: false, reason: "missing" }];
    if (id !== null && !result.items.some((item) => item.id === id)) return [404, { ok: false, reason: "ids", ids: [id] }];
    const kept = await keptTitle(slug).catch(() => null);
    const report = result.raw ? null : await read(slug).catch(() => null);
    const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(report?.text ?? "")?.[1]?.replace(/<[^>]*>/g, "").trim();
    // Its file (`sourceOf(slug)`: the edit engine's store's).
    const source = sourceOf(slug);
    // A Markdown file's big title is its file's name where nothing gives it one (its h1 empty, its <title> the name): that name.
    const named = kind ? /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(report?.text ?? "")?.[1]?.replace(/<[^>]*>/g, "").trim() || path.basename(String(source ?? "")).replace(/\.(md|markdown)$/i, "") : "";
    const title = kept || heading || named || slug;
    // Where each is: the place its first unit names; a heading with none above it, itself; nothing
    // before the report's first heading, 页首 (`top`; a report with no headings: 正文).
    const headed = result.units.some((unit) => unit.heading);
    const items = result.items.filter((item) => all || (id !== null ? item.id === id : statusOf(item) === "open")).map((item) => {
      const unit = result.units[result.places.get(item.id)?.at];
      const where = unit?.where?.length ? unit.where : unit?.heading ? [unit.text] : [];
      const state = result.states.get(item.id);
      return {
        id: item.id,
        where,
        top: headed && where.length === 0,
        blocks: item.anchor.blocks.filter((id) => result.units.some((each) => each.id === id)),
        whole: item.anchor.kind === "blocks",
        quote: item.anchor.quote,
        text: item.text,
        ...(state ? { state: state.state, ...(state.count ? { count: state.count } : {}) } : {}),
        ...(item.again ? { again: item.again } : {}),
        ...(all ? { status: statusOf(item), ...(item.reviewAt ? { reviewAt: item.reviewAt } : {}), ...(item.resolvedAt ? { resolvedAt: item.resolvedAt } : {}), created: item.created, updated: item.updated } : {}),
        // A Markdown file's: the lines of the .md it is on (exact, or its blocks' whole), and whether they may have moved since.
        ...(kind ? (({ lines, stale }) => ({ lines, stale }))(withLines(item, result)) : {}),
      };
    });
    let edits = {};
    if (!all) {
      const { edited, more, unsure } = await editsSince(slug, report, copyIn(result.text));
      edits = { ...(edited.length ? { edited } : {}), ...(more ? { editedMore: more } : {}), ...(unsure ? { editedUnsure: true } : {}) };
      // When the notes were copied, and the version of the file this copy was of: the reader's edits after it are the next copy's
      // (written beside the notes, as they are now).
      const current = await load(slug);
      if (current.text !== null) await store(slug, current.items, current.text, { copied: new Date(now()).toISOString(), copiedVersion: versionNow(report) });
    }
    return [200, { ok: true, ...(kind ? { kind } : {}), title, path: path.resolve(source), items, ...edits, ...(result.raw ? { why: result.raw.reason } : {}), ...(result.unchecked ? { unchecked: result.unchecked } : {}) }];
  }

  // A version of the document's file kept among its `versions` (history's list), by its `version` (its hash: the last kept of it;
  // the file now when it is of that version), else, none kept of it (a note of 0.4, which keeps none; one thinned away since,
  // W7b's review: the 对比 rather of more than none), by `time` (ISO): `side` "before" the last kept at or before it, or the first
  // kept, what Gallery knows of it from the earliest; "after" the first kept at or after it, or the file now. { text (or null),
  // at (its place in `versions`; versions.length: the file now, not kept; -1: none) }.
  async function versionText(slug, versions, version, { report, time = "", side = "before" } = {}) {
    const now = typeof report?.source === "string" ? report.source : null;
    const at = version ? versions.findLastIndex((each) => each.version === version) : -1;
    const fileNow = { text: now, at: versions.at(-1)?.version === versionNow(report) ? versions.length - 1 : versions.length };
    if (version && version === versionNow(report) && now !== null) return at >= 0 ? { text: now, at } : fileNow;
    let place = at;
    if (place < 0 && time) {
      const then = Date.parse(time);
      if (side === "before") place = Math.max(0, versions.findLastIndex((each) => Date.parse(each.time) <= then));
      else {
        place = versions.findIndex((each) => Date.parse(each.time) >= then);
        if (place < 0) return now === null ? { text: null, at: -1 } : fileNow;
      }
    }
    if (place < 0 || place >= versions.length) return { text: null, at: -1 };
    return { text: await history.read(slug, versions[place].id).catch(() => null), at: place };
  }

  // Who changed what between two of the document's `versions` (places `from`, `to`), as their pages see them: { agent (false:
  // no write of an Agent's between, the reader's own alone), touched (./annotations-review.mjs touchedBy's: the blocks the Agent's
  // writes changed, for 对比's rows the reader changed themselves) }, or null where it cannot be told (W7b's review: the history
  // between thinned, a version that does not read, more Agent's writes than are worth reading). A Markdown file's (`kind`) also
  // `lines` (linesTouchedBy's: the lines of the .md those writes changed, for its 对比 by lines).
  async function whoChanged(slug, versions, from, to) {
    const who = writers(versions, from, to, { whole: wholeFrom(versions.length) });
    if (!who) return null;
    if (who.agent.length === 0) return { agent: false, touched: () => false, ...(kind ? { lines: () => false } : {}) };
    if (!who.reader) return null; // the Agent's alone: every change its own, nothing to tell apart
    if (who.agent.length > AGENT_WRITES_READ) return null;
    const steps = [];
    const writes = [];
    for (const at of who.agent) {
      const [was, is] = await Promise.all([history.read(slug, versions[at - 1].id), history.read(slug, versions[at].id)]);
      if (was === null || is === null) return null;
      steps.push(blockSteps(blockWords(history.view(slug, was)), blockWords(history.view(slug, is))));
      writes.push([was, is]);
    }
    return { agent: true, touched: touchedBy(steps), ...(kind ? { lines: linesTouchedBy(writes) } : {}) };
  }

  // Where a Markdown file's note was in `before` (its file's text the note was made at: 待你确认's 对比 by lines, D8), a line of it
  // from 1, or null: the lines it was last placed on where those are of that version, or of `after` (the line of `before` standing
  // there: lineBefore), else worked out on `before` (placesOf, the worker's; none where its blocks are not in that version's view).
  async function lineOfNote(slug, item, before, after) {
    const place = cleanPlace(item.place);
    if (place?.version && place.version === hashOf(before)) return place.startLine;
    if (place?.version && place.version === hashOf(after)) return lineBefore(before, after, place.startLine);
    if (!placesOf) return null;
    const found = await Promise.resolve().then(() => placesOf(slug, before, { items: [item], states: {}, texts: null, version: hashOf(before) })).catch(() => null);
    return cleanPlace(found?.places?.[item.id])?.startLine ?? null;
  }

  /**
   * GET annotations?slug=&as=review&id= (W7, as a plain page's W6: 待你确认's 对比): the blocks around the note's, the version it
   * was made at (`version`; one with none, or thinned away since: the last kept by when it was made) against the one an Agent said
   * it acted on at (`reviewVersion`; thinned away: the first kept after), as their pages see them (./annotations-review.mjs
   * noteReview: by its blocks' ids, else its words; neither found, the files' lines around its words, lineReview): { ok, id,
   * status, reviewAt, unit ("block" | "line"), line? (unit "line": of the earlier version), rows, near, changed, agentWrote? } or,
   * either version not there (none said: an Agent's done of before W7; history kept nothing), { ok, id, status, reviewAt, rows:
   * null }. Told apart by who wrote between (W7b's review: whoChanged): a block's row the reader changed themselves `mine`, and
   * `agentWrote: false` where no Agent wrote the file between at all. A Markdown file's (`kind`, D8 of md-annotate): its words
   * compared first as a Gallery document's, and where they show no change around the note while its .md is another (marks changed
   * alone), its .md's lines around the note's line in the earlier version (lineOfNote) instead (./annotations-review.mjs
   * marksReview: unit "line", a line the Agent's writes did not touch `mine`); a note neither version has the blocks or words of
   * by its lines there too (lineReview, the line known taking the place of its first words').
   */
  async function review(slug, id) {
    if (!valid(slug) || typeof id !== "string") return [400, { ok: false, reason: "body" }];
    const result = await check(slug);
    if (result.missing) return [404, { ok: false, reason: "missing" }];
    const item = result.items.find((each) => each.id === id);
    if (!item) return [404, { ok: false, reason: "ids", ids: [id] }];
    const said = { ok: true, id, status: statusOf(item), ...(item.reviewAt ? { reviewAt: item.reviewAt } : {}) };
    if (!item.reviewVersion || !history) return [200, { ...said, rows: null }];
    const report = await read(slug).catch(() => null);
    const versions = await history.list(slug).catch(() => []);
    const [before, after] = await Promise.all([
      versionText(slug, versions, item.version ?? "", { report, time: item.created, side: "before" }),
      versionText(slug, versions, item.reviewVersion, { report, time: item.reviewAt ?? "", side: "after" }),
    ]);
    if (before.text === null || after.text === null) return [200, { ...said, rows: null }];
    try {
      const who = await whoChanged(slug, versions, before.at, after.at).catch(() => null);
      const blocks = noteReview(blockWords(history.view(slug, before.text)), blockWords(history.view(slug, after.text)), item.anchor, { agent: who?.touched ?? null });
      let compared = blocks ?? lineReview(before.text, after.text, item.anchor);
      if (kind && !blocks?.near && before.text !== after.text) {
        const line = await lineOfNote(slug, item, before.text, after.text);
        const agent = who?.lines ?? null;
        compared = blocks ? marksReview(before.text, after.text, blocks, { line, agent }) : lineReview(before.text, after.text, item.anchor, { line, agent });
      }
      return [200, { ...said, ...compared, ...(who?.agent === false ? { agentWrote: false } : {}) }];
    } catch {
      return [200, { ...said, rows: null }]; // a version its view cannot read
    }
  }

  /**
   * POST annotations: { slug, put: item } (made or changed, by its id), { slug, remove: id },
   * { slug, clear: true } (all of them; `removed` in the answer, for 撤销), { slug, restore: [item] }
   * (put back, as they were), { slug, done: [id] } (an Agent acted on them, gallery notes done: resolved, 已完成, the file as it is
   * now kept among its versions, its version beside each; one resolved stays so), { slug, undone: [id] } (open), { slug, resolve:
   * [id] } (the reader's 标为已完成: resolved), { slug, reopen: [id], again? } (the reader's 恢复为未处理: open; `again` a word
   * added, as 没改好 sent before 2026-12-16), { slug, removeIds: [id] } and { slug, removeDone: true } (the resolved ones; taken out; `removed` in the
   * answer, as for `clear`). An id no annotation has refuses the whole request (404 `ids`), nothing written. `by: "command"`
   * on a removal (gallery notes remove) keeps what it took for a while, `commandRemoved` in every answer after it, so that a
   * page that reads it offers 撤销 as for a card's delete button. A `put` says words and an anchor, never where one stands (the
   * server's): a new one open, made at the document's version now; one the file has keeps where it stands while its words are the
   * same (new words are a new request: open again, from the version now); a `put` of one the file has with another anchor (the
   * reader placed it again: 重新指定位置, W7) waits as a new one does, its blocks' ids on their way.
   * Answers { ok, version, items, states } once written, the others checked too. A Markdown file shown as its text (rawOf):
   * a `put` of a new one, or of one with another anchor, refused (409 `raw`, `why`: D6, no view to find it by); the rest as kept.
   * { slug, anchors: { id: anchor } }: where annotations' words are on the page now that the reader
   * edited them (typed into, partly deleted, split by Enter), sent by the page right before the commit
   * that writes that edit (autosave's `before`), so the check after it finds them as they are; written
   * as they come, unchecked (the file does not have the edit yet), only for annotations the file has.
   * An item has words: a `put` with none is refused (`item`), a `restore` leaves such out, and a
   * file's item with none (made before 2026-11-06, when one could mark a place) is read as none
   * (shared/annotations.mjs readItems), gone at the file's next write.
   */
  async function change(body) {
    const { slug } = body ?? {};
    if (!valid(slug)) return [400, { ok: false, reason: "body" }];
    // A file shown as its text (rawOf, D6): its notes handled as kept, none made or placed again there (no view to find one by).
    const raw = await rawFile(slug);
    if (!raw && !(await read(slug).catch(() => null))) return [404, { ok: false, reason: "missing" }];
    const loaded = await load(slug);
    if (body.anchors && typeof body.anchors === "object" && !Array.isArray(body.anchors)) {
      const items = loaded.items.map((item) => {
        const anchor = Object.hasOwn(body.anchors, item.id) ? cleanAnchor(body.anchors[item.id]) : null;
        return anchor && anchor.kind === item.anchor.kind ? { ...item, anchor } : item;
      });
      const version = await store(slug, items, loaded.text);
      return [200, answer(slug, { items, version })];
    }
    let items = loaded.items;
    let keep = null;
    let removed = null;
    if (body.put !== undefined) {
      const known = items.find((item) => item.id === body.put?.id);
      const put = body.put && typeof body.put === "object" ? body.put : {};
      // Stamped by this store's clock (`now`, the one history's versions are kept by, as a plain page's notes are), never the
      // real one cleanItem reads by itself: a new note's `created` (the page sending none) is what its thinned version's 对比 is
      // looked for by (versionText), and a clock apart from the real one compared it against the wrong version.
      const made = cleanItem({ id: put.id, text: put.text, anchor: put.anchor, created: known?.created ?? put.created }, new Date(now()).toISOString());
      if (!made) return [400, { ok: false, reason: "item" }];
      if (raw && (!known || !sameWords(known.anchor, made.anchor))) return [409, { ok: false, reason: "raw", why: raw.reason }];
      // The document's version now (the file kept among its versions, as a take of it is): what its 对比 compares from. A file
      // shown as its text (`raw`) is never read as a document for it: none kept, the note's version as it was (no 对比 there).
      const report = raw ? null : await read(slug).catch(() => null);
      const here = async () => {
        if (history && typeof report?.source === "string") await history.keep(slug, report.source).catch(() => {});
        const version = versionNow(report);
        return version ? { version } : {};
      };
      let item;
      if (!known) item = { ...made, ...(await here()) };
      else {
        // A Markdown file's note keeps where it was last (`place`: what its list and copy say of one not found now, lost or
        // ambiguous, and all a file shown as its text has, never worked out again there) while its anchor stays; placed again on
        // other words (W7), the lines of its old ones are none of its own (its new ones worked out by the check where it is found).
        const kept = { ...made, ...(known.version ? { version: known.version } : {}), ...(known.place && sameWords(known.anchor, made.anchor) ? { place: known.place } : {}) };
        const standing = { status: known.status, reviewAt: known.reviewAt, reviewVersion: known.reviewVersion, resolvedAt: known.resolvedAt, again: known.again };
        item = made.text !== known.text ? moveStatus({ ...kept, ...(await here()) }, "rewritten") : cleanItem({ ...kept, ...standing }, made.updated);
      }
      items = known ? items.map((other) => (other.id === item.id ? item : other)) : [...items, item];
      keep = item.id;
      if (!known || !sameWords(known.anchor, item.anchor)) waitedFor(slug).set(item.id, now());
    } else if (typeof body.remove === "string") {
      items = items.filter((item) => item.id !== body.remove);
    } else if (body.clear === true) {
      removed = items;
      items = [];
    } else if ([body.done, body.undone, body.resolve, body.reopen, body.removeIds].some(Array.isArray) || body.removeDone === true) {
      const ids = [body.done, body.undone, body.resolve, body.reopen, body.removeIds].find(Array.isArray) ?? [];
      if (!ids.every((id) => typeof id === "string")) return [400, { ok: false, reason: "body" }];
      if (body.again !== undefined && typeof body.again !== "string") return [400, { ok: false, reason: "body" }];
      const unknown = unknownIds(items, ids);
      if (unknown.length > 0) return [404, { ok: false, reason: "ids", ids: unknown }];
      const move = ["done", "undone", "resolve", "reopen"].find((name) => Array.isArray(body[name]));
      if (move) {
        // Where each stands moved (../shared/note-status.mjs moveStatus): done with the document's version now, the file as the
        // Agent says it acted on it kept among its versions first (no page open: nothing kept it yet), what 对比 compares to.
        let version = "";
        if (move === "done") {
          const report = raw ? null : await read(slug).catch(() => null); // (a file shown as its text: none, as for a put)
          if (history && typeof report?.source === "string") await history.keep(slug, report.source).catch(() => {});
          version = versionNow(report);
        }
        const marked = new Set(ids);
        const at = new Date(now()).toISOString();
        items = items.map((item) => (marked.has(item.id) ? moveStatus(item, move, { now: at, version, again: cleanAgain(body.again) }) : item));
      } else ({ items, removed } = withoutItems(items, { ids, done: body.removeDone === true }));
    } else if (Array.isArray(body.restore)) {
      // Put back as they were, but never over a newer text of the same one (what a page typed offline
      // and sends late, after the reader changed it again elsewhere).
      const known = new Map(items.map((item) => [item.id, item]));
      const back = body.restore.map((item) => cleanItem(item, item?.updated)).filter((item) => item && !(known.get(item.id)?.updated > item.updated));
      const ids = new Set(back.map((item) => item.id));
      for (const id of ids) if (!known.has(id)) waitedFor(slug).set(id, now());
      items = [...items.filter((item) => !ids.has(item.id)), ...back];
      commandRemoved.delete(slug);
    } else return [400, { ok: false, reason: "body" }];
    if (body.put !== undefined) commandRemoved.delete(slug);
    if (body.by === "command" && removed?.length > 0) commandRemoved.set(slug, { at: now(), items: removed });
    // Written by the check whatever it finds (the file gone or shown as its text since the read above too): 200 is that they are.
    const result = await check(slug, { keep, items, before: loaded.text, raw });
    return [200, { ...answer(slug, result), ...(removed ? { removed } : {}) }];
  }

  /**
   * After the report's file was written: the check, writing the file when it changed something. Returns those it could not
   * place (unplaced: what gallery check and gallery export say), or null where there was nothing to check.
   */
  async function afterWrite(slug) {
    if (!valid(slug)) return null;
    const { text } = await load(slug);
    if (text === null) return null; // nothing to check
    const result = await check(slug);
    return result.missing ? null : unplaced(result.items, result.states);
  }

  /**
   * A selection of the source view as a note's anchor (md-notes-source; docs/folders.md "Notes on a Markdown file"): `selection` {
   * start, end, base }, offsets `start` to `end` of the text the source page shows (the file's text with no byte order mark and
   * "\n" line breaks: src/shared/text-units.mjs textLayout) of the file whose bytes' hash is `base` (the version its page read:
   * the hash of its bytes, as `versionNow` is). Returns { anchor } (shared/annotations.mjs: on the blocks its pages see, their
   * shadow ids; the format's anchorOf, src/editor/formats.mjs noteKind.anchor), or { reason }: "body" (no such selection),
   * "missing" (no file), "raw" (one shown as its text, `why`: no view to make it on, D6), "moved" (the file is another version
   * now: `version`, the page's offsets of a text it no longer is), "none" (no block's words: the front matter, blank lines
   * between blocks, D7), "costly" or "slow" (its view not worked out in time). Reads the file and writes nothing: the put
   * that keeps the note is the caller's (folder-notes.mjs markdownNotesKind).
   */
  async function fromSource(slug, selection) {
    const { start, end, base } = selection && typeof selection === "object" ? selection : {};
    if (!anchorOf || !valid(slug) || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || typeof base !== "string") return { reason: "body" };
    const raw = await rawFile(slug);
    if (raw) return { reason: "raw", why: raw.reason };
    const report = await read(slug).catch(() => null);
    if (!report || typeof report.source !== "string") return { reason: "missing" };
    const version = versionNow(report);
    if (version !== base) return { reason: "moved", version };
    const layout = textLayout(report.source);
    if (end > layout.shown.length) return { reason: "body" };
    const bom = layout.bom ? 1 : 0;
    // The check's texts of the blocks the selection is in: a block the worker's view reads otherwise is taken whole.
    const units = unitsOf(slug, report.text);
    const textsOf = (ids) => {
      const named = new Set(ids);
      return Object.fromEntries(units.filter((unit) => unit.id && named.has(unit.id)).map((unit) => [unit.id, unit.text]));
    };
    const made = await Promise.resolve().then(() => anchorOf(slug, report.source, { start: layout.originOf(start) - bom, end: layout.originOf(end) - bom, textsOf })).catch(() => null);
    if (!made) return { reason: "slow" };
    if (made.reason) return { reason: made.reason };
    const anchor = cleanAnchor(made.anchor);
    return anchor ? { anchor } : { reason: "none" };
  }

  return { list, copy: (slug, id = null) => describe(slug, { id }), notes: (slug) => describe(slug, { all: true }), review, change, afterWrite, fromSource };
}

/**
 * Of `items` (a check's, in page order) those it could not place (`states`: checkAnnotations'), open (one completed, an Agent
 * having said it acted on it, its words most often rewritten by that, or the reader marked so, left out): { lost: [{ id, text, quote, kind
 * }], ambiguous: [{ id, text, quote, kind, count }] }, what gallery check and gallery export say of a document's 批注
 * (dropped-annotations.mjs unplacedLines).
 */
export function unplaced(items, states) {
  const out = { lost: [], ambiguous: [] };
  for (const item of items) {
    const state = states.get(item.id);
    if (!state || statusOf(item) !== "open") continue;
    const said = { id: item.id, text: item.text, quote: item.anchor?.quote ?? "", kind: item.anchor?.kind ?? "text" };
    if (state.state === "lost") out.lost.push(said);
    else if (state.state === "ambiguous") out.ambiguous.push({ ...said, count: state.count });
  }
  return out;
}

/**
 * unplaced() of a document's 批注 (`notes`: its annotations.json's text) against its file's text as its pages see it
 * (`view`: the format's view of it, natural HTML made the kit's), worked out here with nothing written: what gallery check
 * and gallery export say when no Gallery server answered for it (src/cli/natural.mjs).
 */
export const unplacedIn = (notes, view) => {
  const items = readItems(notes ?? "");
  if (!items.length) return { lost: [], ambiguous: [] };
  const result = checkAnnotations(items, reportUnits(view));
  return unplaced(result.items, result.states);
};

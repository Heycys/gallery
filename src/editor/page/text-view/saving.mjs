import { textDigest as digestOf, textLayout, unitsOfChanges } from "../../../shared/text-units.mjs";
import { changeBetween, followChanges, lineEdits, lineRuns, linesOfText, runsTouched } from "./line-edits.mjs";

export { changeBetween, followChanges, lineEdits, lineRuns, runsTouched };

// How a plain text page's edits reach its file (MF-3; docs/folders.md "Plain text"): the reader's changes in CodeMirror, kept as
// one ChangeSet (`pending`, composed change after change), sent as one batch at a time (`outgoing`: never a second while one is
// out, D3) as units of the file's own text (src/shared/text-units.mjs unitsOfChanges: the editor's text has no byte-order mark
// and "\n" line breaks, the units put the file's own back), against the version the page read and the hash of its bytes
// (`base`: the server refuses units of another text). Its answer's version says the bytes it left (their sha256's first 16 hex
// digits, its source "h:"), which the page knows beforehand (the units put into the text it holds): the same, the batch is
// confirmed, the next goes; not the same, someone wrote between (a conflict the next batch meets).
//
// What another program writes (the stream's `report <hash>`, external): taken into the editor (read again, the least change of
// each line it changed: followChanges, ./line-edits.mjs, no step of the reader's undo) when the page has nothing of its own unsent
// and no input method is composing; otherwise never as it is (D11: the reader's text is never reset under them): a batch out first
// answers, a composition first ends, and what the reader has not sent goes as a batch, which the server refuses as made of another
// text. The file read then, what the other program changed is put under the reader's changes when it is on lines they did not
// change (the merge: overOf, the lines of the two aligned one for one where they can be, lineEdits, runsTouched; theirs put into
// the editor where it goes, the reader's batch made again of the file's new text and sent: the LaTeX acceptance's third finding of
// 2026-12-15, a card for two lines far apart); on a line both changed, the conflict (`paused`, the page's card, saying those
// lines), until the reader keeps theirs (keepMine: what the other program changed on every other line put in the editor first,
// then their text put over the file's as it is now, the least change: only the lines both changed are taken back) or takes the
// file's (the page keeps theirs in the browser first). A request
// the server could not take (offline, busy) is sent again as it was (its request
// id: the server answers one sent twice from its receipt). Pure of the page: CodeMirror's ChangeSet, the requests and the timers
// are given, so tests/unit/text-surface.mjs drives it in Node.
//
// A read is taken only while nothing has happened since it was asked (`reading`, MF-3's review #8): any report the stream gives
// (even one of the bytes the page holds: the file written back), a batch confirmed, a text taken or kept makes a read still out
// stale, its answer dropped; the report that came is what counts. While a batch is out every report is noted (`heardAll`), not
// the last alone: confirmed, the page reads the file again when one of them is no text of its own.
//
// A file another program appends to (a log, an Agent's line at the end): the server holds an edit that changes the file's length
// for a while after it saw an append (409 `held`, src/server/folder-text.mjs: its window, LIVE_QUIET_MS) and says `busy` of a file
// that changes under every read of it, or whose append stopped inside a character (its last bytes not yet a whole one). Both are
// waited out as the server's being away is (`waiting`, the top bar's words: no card), the batch sent again after RETRY (longer each
// time, at most 5 s), the reader's words in the editor and kept in the browser while it waits (the page's `stuck`). A batch refused
// as made of another text (`changed`) whose file now is that text with more after it (an append and nothing else) is no conflict:
// the appended text goes into the editor at the end (no step of the reader's undo) and the batch and what was typed since are put
// over the file's new text (CodeMirror's ChangeSet.map: the appended text where the file ended, before what the reader typed at
// the very end of a text that ends with a line break, after what they typed going on with its last line when it does not; never
// inside the appended text), sent again at once; refused so again, it waits first (never a loop of reads), as a hold (`waiting`
// "held": the page stuck, the reader's words kept in the browser, the review's #3). While a card waits an append alone is put in
// the same way (the card stays, its changes the reader's); its 保留我的 and 再试一次 put the reader's over an append (never
// written over it), 再试一次 never writes over any other change (the conflict's card then: the review's #0).

/** After the last change, the wait before a batch goes; while the reader types on, one goes at least this often. */
export const SAVE_DELAY = 400;
export const SAVE_LONGEST = 2000;
const RETRY = [400, 800, 1600, 3200, 5000];
// A refusal of the version the page holds (a rename since, the folder's grant): its text read again, sent again if the same.
const STALE = new Set(["moved", "interpretation", "grant"]);
// What is waited out, the batch sent again (no card): the server away, the file changing all the while, the file held after an append.
const WAITED = new Set(["offline", "busy", "held"]);

/** The reader's words of the changes it holds are kept in the browser (unsaved()'s `changes`) up to this many characters of their JSON. */
export const CHANGES_MOST = 500_000;
/** A conflict's card says at most this many places both changed (the saver's paused `lines`). */
export const LINES_SAID = 6;

/**
 * Whether `text` (the file's text now) is the text of layout `was` (the one a batch was made of) with more after it, nothing else changed:
 * { layout, tail, fused } (its layout, the appended text as the editor shows it), else null. `fused`: the text ended in a lone CR
 * and the append begins with an LF, the two one CRLF now (that line's ending changed, its line break the same one): put under the
 * reader's changes unless they take that line break away (rebase).
 */
export function appendedTo(was, text) {
  const before = was.original;
  if (typeof text !== "string" || text.length <= before.length || !text.startsWith(before)) return null;
  const now = textLayout(text);
  if (!now.shown.startsWith(was.shown)) return null;
  return { layout: now, tail: now.shown.slice(was.shown.length), fused: before.endsWith("\r") && text[before.length] === "\n" };
}

/**
 * Whether what the reader typed at the very end of shown text `shown` goes before what another program appends there: a text that
 * does not end with a line break (the reader going on with its last line, the review's #5); a text that does (a new line, a log's
 * last line ended) or none at all, after it.
 */
export const readerFirst = (shown) => shown.length > 0 && !shown.endsWith("\n");

/** Text `text` with ChangeSet `changes` (of it) put in, as a string (no CodeMirror Text). */
export function withChanges(changes, text) {
  let out = "";
  let at = 0;
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    out += text.slice(at, fromA) + inserted.toString();
    at = toA;
  });
  return out + text.slice(at);
}

/**
 * The reader's whole text `b` put over text `a` (保留我的, 找回, the put-back as a page opens) as changes of whole lines, so that a
 * line the reader never touched keeps its ending (the review's #10): the least change cuts across lines where the texts differ,
 * not where their lines do, and a line kept between lines deleted got the ending of a deleted one (its break fell outside the
 * change); "tail\nmore" made "TAIL" left more's break, and its ending, to TAIL (the recheck's eighth). The lines of the two texts
 * aligned (./line-edits.mjs lineRuns: text-units.mjs linesAnchored, the alignment unitsOfChanges makes inside a change, cut at the
 * lines that stand once on either side past its most differences), each run of lines between lines alike
 * one change of those whole lines, their breaks with them: lines alike are no part of any change (their bytes as they are), the
 * units align the lines of each change (endingsOf). A least change that puts no line break in and takes one away at most stays
 * as it is (two lines joined keep the ending after them, as a deletion typed does). [{ from, to, insert }] (of `a`, in order), or
 * null for the same text.
 * `layout` (textLayout's, its shown text `a`): its units made, or the least change alone (changeBetween's) when they are not.
 */
export function linewise(a, b, layout = null) {
  const least = changeBetween(a, b);
  if (!least) return null;
  const taken = a.slice(least.from, least.to);
  if (!least.insert.includes("\n") && taken.indexOf("\n") === taken.lastIndexOf("\n")) return [least];
  const runs = lineRuns(a, b);
  if (!runs?.length) return [least];
  const changes = runs.map(({ from, to, insert }) => ({ from, to, insert }));
  if (layout && layout.shown === a) {
    try {
      unitsOfChanges(layout, changes.map(({ from, to, insert }) => ({ from, to, text: insert })));
    } catch {
      return [least];
    }
  }
  return changes;
}

/** Whether ChangeSet `changes` takes away the character before place `at` (the line break a text of that length ends with). */
function takesBreak(changes, at) {
  let taken = false;
  changes?.iterChanges((fromA, toA) => {
    if (fromA < at && toA > at - 1) taken = true;
  });
  return taken;
}
const listOf = (changes) => {
  const list = [];
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => list.push({ from: fromA, to: toA, text: inserted.toString() }));
  return list;
};

/**
 * Words kept in the browser (kept.mjs: `entry` { base, after, text, changes, sent, typed, first }: the hash of the file's bytes
 * they were of, the hash a batch out would leave, the reader's whole text, their changes of that text as CodeMirror's ChangeSet
 * JSON, or with a batch out its changes of that text (`sent`) and what was typed after it (`typed`, of the batch's text): the
 * saver's unsaved(); `first`, whether what they typed at the very end goes before another program's append there) over the file
 * as the page holds it now (`layout`, its hash `hash`):
 *   - { mode: "same" }: the file is still the text they were of, or the batch's text written (their whole text is theirs over it);
 *   - { mode: "append", changes }: it is that text with more after it, another program's append since (`changes`, a ChangeSet of
 *     layout.shown, theirs put over it as a batch is: the review's #1). A batch out as the page went that the file holds (written
 *     after all), then appended to: what was typed after it alone, never the batch's words a second time (the recheck's second
 *     round, its #2: the file's text then begins with the batch's, which begins with the base's when the batch only put words at
 *     its end; the batch's taken first);
 *   - { mode: "changed" }: anything else, no changes kept, or theirs taking away the line break the text ended with before the
 *     append (its line would run on into the appended one: their whole text, the conflict's way, the second round's #3): found
 *     again, their whole text replaces the file's.
 * `ChangeSet` CodeMirror's, `digest` the hash of a text (textDigest).
 */
export async function keptOver(entry, layout, hash, ChangeSet, digest = digestOf) {
  const changed = { mode: "changed" };
  if (entry?.base && (entry.base === hash || entry.after === hash)) return { mode: "same" };
  if (!entry?.base) return changed;
  let reader;
  let sent = null;
  let typed = null;
  try {
    if (Array.isArray(entry.sent)) {
      sent = ChangeSet.fromJSON(entry.sent);
      typed = Array.isArray(entry.typed) ? ChangeSet.fromJSON(entry.typed) : ChangeSet.empty(sent.newLength);
      reader = sent.compose(typed);
    } else if (Array.isArray(entry.changes)) reader = ChangeSet.fromJSON(entry.changes);
    else return changed;
  } catch {
    return changed;
  }
  // The file's own text of the first `length` characters of its shown text, when its hash is `want` (a lone CR the text ended
  // with, made a CRLF by the LF the append began with, either way), else null.
  const prefix = async (length, want) => {
    if (!want || length >= layout.shown.length) return null;
    const before = layout.original.slice(0, layout.originOf(length));
    for (const each of before.endsWith("\r\n") ? [before, before.slice(0, -1)] : [before]) if ((await digest(each)) === want) return each;
    return null;
  };
  let landed = sent ? await prefix(sent.newLength, entry.after) : null;
  const base = await prefix(reader.length, entry.base);
  if (sent && landed === null && base !== null) {
    // The bytes the batch would leave not known yet as the page went: made of the base's text as the batch made them.
    try {
      const made = unitsOfChanges(textLayout(base), listOf(sent)).text;
      if (made === layout.original) return { mode: "same" };
      if (appendedTo(textLayout(made), layout.original)) landed = made;
    } catch {}
  }
  // `changes` (of was.shown, the text the file begins with) put over the rest of the file (another program's append): the
  // appended text where that text ended, after or before what the reader typed at its very end (`first`).
  const over = (was, changes, first) => {
    const length = was.shown.length;
    if (changes.length !== length || length >= layout.shown.length || !layout.shown.startsWith(was.shown)) return changed;
    if (was.shown.endsWith("\n") && takesBreak(changes, length)) return changed;
    const append = ChangeSet.of([{ from: length, insert: layout.shown.slice(length) }], length);
    return { mode: "append", changes: changes.map(append, first) };
  };
  if (landed !== null) {
    // Written: what was typed after the batch alone (its words at the end, after it, a line of its own or not, as a batch confirmed).
    const was = textLayout(landed);
    if (withChanges(typed, was.shown) !== entry.text) return changed;
    return over(was, typed, readerFirst(was.shown));
  }
  if (base === null) return changed;
  const was = textLayout(base);
  if (withChanges(reader, was.shown) !== entry.text) return changed;
  return over(was, reader, typeof entry.first === "boolean" ? entry.first : readerFirst(was.shown));
}

const randomId = () => `tv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * The page's saver: `original` (the file's text as read, a byte-order mark and its line endings as they are), `hash` (its bytes'
 * hash: the page's config.sse), `version` (the DocumentService's), `ChangeSet` (CodeMirror's), `send({ version, request, base,
 * units })` (the edit route's answer, never throwing: { ok: false, reason: "offline" } when the server is away), `read()` (the
 * read route's: { ok, text, version, sse, problem }), `docText()` (the editor's text now), `composing()` (an input method is
 * composing), `onAdopt(shown, now, { chosen })` (the file's text taken: the page puts it in the editor; `chosen`: the reader chose
 * it, 载入磁盘上的版本 or a version restored, so that their undo starts again there), `onAppend(changes, fresh)` (another program
 * appended to the file or changed lines the reader did not, under their unsent words, or while a card waits: `changes`, [{ from,
 * to, insert }] of the editor's text now, in order, theirs where it goes; the page puts them in, no step of the reader's undo), `onPause(paused)` (a conflict or a refusal: the page's card;
 * null when it is over), `onChange()` (what the workbench is told changed), `onWritten(answer)` (a batch written, its answer: whether
 * the text it left edits on the page, `editable`, `why`, `size`, `tier`, `view`, when the server says so: a line past 100 KB
 * typed or pasted makes the page read only at once, MF-7's second recheck), `onNotes(notes)` (a batch written whose answer says
 * more: its version before not kept among the file's versions, Astra's review of 2026-12-12, Medium 1; the page says them),
 * `timers`, `id`.
 */
export function createTextSaver({ original, hash, version, ChangeSet, send, read, docText, composing = () => false, onAdopt = () => {}, onAppend = () => {}, onPause = () => {}, onChange = () => {}, onWritten = () => {}, onNotes = () => {}, timers = globalThis, id = randomId, delay = SAVE_DELAY, longest = SAVE_LONGEST, retry = RETRY }) {
  let layout = textLayout(original);
  let layoutHash = hash;
  let confirmed = version;
  let outgoing = null; // { changes, units, after, afterHash, base, request, again }
  let pending = null; // a ChangeSet from the text after outgoing to the editor's
  let paused = null; // { reason, message }
  let heard = null; // a hash the stream told while it could not be taken
  let heardAll = []; // every hash it told while a batch was out
  let offline = false;
  let retrying = false; // a batch sent again and again (offline, busy, held)
  let waitingOn = null; // what it waits out meanwhile: "offline", "busy" or "held" (the top bar says so)
  let timer = null;
  let firstAt = 0;
  let reading = 0; // a read's generation: one asked before the last bump is stale
  let reads = 0; // reads out (readOut): the tree's own write taken in meanwhile reads again (adoptKnown)
  // Whether what the reader types at the very end goes before another program's append there (readerFirst): told once, of the
  // text the page held as they began what the file does not hold yet, until a batch of it is confirmed (never of the file's text
  // after an append put under it: one that stopped inside a line would have put the reader's words inside the next part of it,
  // the recheck's second round, its #6).
  let ahead = null;
  let choosing = 0; // the reader's last choice on a card (choose): an earlier one waiting for the file to read stops
  const waiting = new Set();
  const now = () => Date.now();
  const unsent = () => Boolean(pending && !pending.empty);
  const readOut = async () => {
    reads++;
    try {
      return await read();
    } finally {
      reads--;
    }
  };

  function changed() {
    if (!outgoing && !unsent()) for (const resolve of [...waiting]) resolve(true);
    onChange();
  }
  function schedule() {
    if (timer) timers.clearTimeout(timer);
    timer = null;
    if (outgoing || paused || !unsent() || composing()) return;
    const wait = Math.max(0, Math.min(delay, firstAt + longest - now()));
    timer = timers.setTimeout(() => void flush(), wait);
  }
  // The lines both changed, as the last merge that could not be made found them (a conflict's card says them, at most LINES_SAID
  // spans, `more` how many it does not): null for none known.
  let touchedLines = null;
  function pause(reason, message) {
    const said = reason === "changed" && touchedLines?.length ? { lines: touchedLines.slice(0, LINES_SAID), ...(touchedLines.length > LINES_SAID ? { more: touchedLines.length - LINES_SAID } : {}) } : {};
    paused = { reason, message: message ?? null, ...said };
    touchedLines = null;
    onPause(paused);
    changed();
  }

  async function flush() {
    if (timer) timers.clearTimeout(timer);
    timer = null;
    if (outgoing || paused || !unsent() || composing()) return changed();
    const changes = pending;
    pending = null;
    firstAt = 0;
    if (changes.length !== layout.shown.length) {
      // Changes of another text than the one the page holds (never expected): never mapped onto it, the units would put the
      // reader's words in the wrong place (the recheck's second round, its #0). 再试一次 works them out again of the editor's text.
      pending = changes;
      return pause("unfit");
    }
    const list = listOf(changes);
    let made;
    try {
      made = unitsOfChanges(layout, list);
    } catch {
      // No units of the file's text make it (never expected: the map refuses what it cannot write exactly).
      pending = changes;
      return pause("unfit");
    }
    if (!made.units.length) return changed(); // typed and taken back: nothing to write
    const batch = { changes, units: made.units, after: made.text, afterHash: null, base: layoutHash, request: id(), again: false };
    outgoing = batch;
    heardAll = [];
    // The hash of the bytes it would leave, known soon (what the page keeps when it goes asks it at once: unsaved()).
    void digestOf(made.text).then((digest) => { if (batch.after === made.text) batch.afterHash = digest; }, () => {});
    changed();
    await deliver(batch);
  }

  const wait = (ms) => new Promise((resolve) => timers.setTimeout(resolve, ms));

  async function deliver(batch) {
    let waits = 0; // the waits so far: each longer (RETRY)
    let rebased = false; // the last answer's batch was put over an append and sent again at once
    const later = () => wait(retry[Math.min(waits++, retry.length - 1)]);
    for (;;) {
      const answer = await send({ version: confirmed, request: batch.request, base: batch.base, units: batch.units });
      if (batch !== outgoing) return;
      if (answer?.ok && (answer.wrote || !answer.conflicts?.length)) return confirm(batch, answer);
      let reason = answer?.ok ? answer.conflicts[0]?.reason ?? "changed" : answer?.reason ?? "failed";
      if (reason === "changed") {
        // Refused as made of another text: another program's append alone (a log) is put under it, the batch sent again.
        if (rebased) {
          // Refused so twice running (appended to faster than a round trip, a large log): a wait first, as a hold's, the page
          // stuck meanwhile (the reader's words kept in the browser, the top bar saying it waits: the review's #3).
          retrying = true;
          waitingOn = "held";
          changed();
          await later();
        }
        if (batch !== outgoing) return;
        const taken = await overAppend(batch);
        if (batch !== outgoing) return;
        rebased = taken === "rebased";
        if (rebased) continue;
        // Anything else written meanwhile: the conflict. The file not read now: waited out as its read's answer says.
        if (taken === "changed") return refuse(batch, "changed", answer?.ok ? undefined : answer?.message);
        reason = taken;
      } else rebased = false;
      if (WAITED.has(reason)) {
        offline = reason === "offline";
        retrying = true;
        waitingOn = reason;
        changed();
        await later();
        if (batch !== outgoing) return;
        continue;
      }
      offline = false;
      retrying = false;
      waitingOn = null;
      if (STALE.has(reason) && !batch.again) {
        // The file renamed or moved since the page read it: its version read again; the same text, the batch sent again under it.
        const fresh = await readOut();
        if (batch !== outgoing) return;
        if (fresh?.ok && !fresh.problem && fresh.sse === batch.base) {
          confirmed = fresh.version;
          batch.again = true;
          batch.request = id();
          continue;
        }
        return refuse(batch, fresh?.ok ? "changed" : reason, answer.message);
      }
      return refuse(batch, reason, answer.message);
    }
  }

  // Batch `batch` refused as made of another text: the file read. Its text the batch's with more after it alone (another program
  // appended): put under the batch and what was typed since, "rebased" (the same text: its version taken, "rebased" too); anything
  // else, "changed" (the conflict); not read now, the read's reason ("busy", "offline": waited out). An input method composing:
  // nothing put in the editor under it (D11), the file read again once it ends.
  async function overAppend(batch) {
    for (;;) {
      const fresh = await readOut();
      if (batch !== outgoing) return "changed";
      if (!fresh?.ok) return WAITED.has(fresh?.reason) ? fresh.reason : "changed";
      if (fresh.problem || !fresh.editable) return "changed";
      if (fresh.sse === batch.base) {
        // The file the batch's text again (written and written back): sent again under its version now.
        reading++;
        confirmed = fresh.version;
        batch.request = id();
        return "rebased";
      }
      if (composing()) {
        await wait(retry[0]);
        if (batch !== outgoing) return "changed";
        continue;
      }
      let mine;
      try {
        mine = pending ? batch.changes.compose(pending) : batch.changes;
      } catch {
        return "changed";
      }
      const over = overOf(fresh, mine);
      if (!over?.steps) {
        touchedLines = over?.touched ? linesSaid(over.touched, mine) : null;
        return "changed";
      }
      try {
        rebase(fresh, over, batch);
      } catch {
        return "changed"; // no units of the file's new text make it, or the reader took away the CR its LF joins: the conflict, the reader's words kept
      }
      return "rebased";
    }
  }

  // What another program wrote (`fresh`, the file read) over the text the page holds, under the reader's changes of it `mine` (a
  // ChangeSet of layout.shown; null for none): { layout, steps, append, fused, tail } to put under them (rebase: `steps` its
  // changes, stepsOf's), or { layout, edits, touched } when lines both changed (runsTouched: the conflict), null when it cannot be
  // read so (no text). An append alone (appendedTo) as ever: where the file ended, before or after the reader's words at the very
  // end as told when they began them (`ahead`). Anything else by what it did to each line (lineEdits: a line changed, its least
  // change; lines put in or taken away; lines that cannot be told apart, one change of them all): none the reader's touch, theirs
  // put under them. Edits of single lines, not runs of them (the review of the merge, 2026-12-15: lines next to each other were one
  // run, so that a run the reader touched took the other program's lines around theirs with it, its K1, K2, K5; and past the
  // alignment's most differences everything between was one run, a card of lines 1 to 995 for a macro renamed on 143 of them).
  function overOf(fresh, mine) {
    if (typeof fresh?.text !== "string") return null;
    try {
      const found = appendedTo(layout, fresh.text);
      const at = layout.shown.length;
      if (found) return { layout: found.layout, steps: [{ theirs: ChangeSet.of([{ from: at, insert: found.tail }], at), first: ahead ?? readerFirst(layout.shown) }], append: true, fused: found.fused, tail: found.tail };
      const next = textLayout(fresh.text);
      const edits = lineEdits(layout.shown, next.shown);
      const touched = runsTouched(layout.shown, edits, mine);
      if (touched.length) return { layout: next, edits, touched };
      return { layout: next, edits, steps: stepsOf(edits, at), append: false, fused: false, tail: null };
    } catch {
      return null; // not made (never expected): the conflict, the reader's words kept
    }
  }

  // Edits `edits` (lineEdits', of a text `length` long, in order) as the steps they are put under the reader's changes by: [{ theirs,
  // first }], each `theirs` a ChangeSet of the text the step before leaves, `first` whether the reader's words go before theirs
  // where both put text at one place. Theirs first (lines put in before a line the reader typed at the start of: the reader's words
  // stay on their line); but lines put in after a last line with no break (`after`), the reader's words first, as readerFirst says
  // of an append (the reader going on with that line: their words before the line break the other program put after it; the
  // review's K3, one step for all, the words went into the appended line).
  function stepsOf(edits, length) {
    const main = ChangeSet.of(edits.filter((each) => !each.after).map(({ from, to, insert }) => ({ from, to, insert })), length);
    const steps = main.empty ? [] : [{ theirs: main, first: false }];
    const end = main.newLength;
    const after = edits.filter((each) => each.after).map(({ insert }) => ({ from: end, insert }));
    if (after.length) steps.push({ theirs: ChangeSet.of(after, end), first: true });
    return steps;
  }

  // Steps `steps` (stepsOf's, the first of layout.shown) put under the reader's changes: `mine` (the batch out's, of layout.shown;
  // null for none) and `typed` (what was typed since, of the text `mine` leaves; null for none), each mapped over each step
  // (CodeMirror's ChangeSet.map; its guarantee, a.compose(b.map(a)) equals b.compose(a.map(b, true)): `first` the reader's
  // before theirs at one place): { mine, typed } of the file's text now and of the batch's text over it, and `editor`, theirs as
  // changes of the editor's text now (null for no steps).
  function under(steps, mine, typed) {
    let editor = null;
    for (const { theirs, first } of steps) {
      const after = mine ? theirs.map(mine, !first) : theirs; // theirs, of the text the typed changes are of (the batch's, else the file's)
      if (mine) mine = mine.map(theirs, first); // the file's text now -> the batch's text over it
      const step = typed ? after.map(typed, !first) : after; // the editor's text -> the same with theirs
      if (typed) typed = typed.map(after, first);
      editor = editor ? editor.compose(step) : step;
    }
    return { mine, typed, editor };
  }
  const changesOf = (set) => {
    const changes = [];
    set?.iterChanges((fromA, toA, _fromB, _toB, inserted) => changes.push({ from: fromA, to: toA, insert: inserted.toString() }));
    return changes;
  };

  // The lines of edits `touched` (of layout.shown) in the editor's text now, the reader's changes `mine` of layout.shown put in:
  // [[first, last]] counted from 1, in order, spans that meet or touch one (a line indented again and changed is two edits of it);
  // a conflict's card says where both changed (the first LINES_SAID of them).
  function linesSaid(touched, mine) {
    try {
      const { lineOf } = linesOfText(docText());
      const { starts } = linesOfText(layout.shown);
      const map = (at, side) => (mine ? mine.mapPos(at, side) : at);
      const spans = [];
      for (const { from, to, first } of touched) {
        const low = Math.max(from, starts[first] ?? from); // lines taken away at the end begin with the break before them
        const begin = lineOf(map(low, -1)) + 1;
        const end = Math.max(begin, lineOf(map(Math.max(low, to - 1), 1)) + 1);
        const last = spans.at(-1);
        if (last && begin <= last[1] + 1) last[1] = Math.max(last[1], end);
        else spans.push([begin, end]);
      }
      return spans;
    } catch {
      return null;
    }
  }

  // Another program's write (`over`: overOf's, an append or lines the reader did not change, `steps` its changes) put under what
  // the page has of its own over the text it holds: batch `batch` (the one out; null while a card waits) and what was typed since,
  // mapped over it (under: an appended text where the file ended, before what the reader typed at the very end, or after it when the
  // text did not end with a line break: readerFirst; lines put in where the reader put text in too, theirs first), the batch's
  // units made of the file's text now and a new request; theirs put into the editor where it goes (onAppend: no step of the
  // reader's undo).
  // Synchronous: nothing typed between. Throws, nothing changed, when it cannot be so: the batch's units not made of the new text,
  // or the line break the text ended with taken away by the reader's changes (a lone CR the append's LF joins, `fused`: their
  // line break would take the append's; any other: the appended lines would run on from the reader's last line, theirs then
  // after them, the recheck's second round, its #3): the conflict. Before or after the reader's words at the very end: as told
  // when they began them (`ahead`, #6).
  function rebase(fresh, { layout: next, steps, append: appended, fused }, batch = null) {
    const at = layout.shown.length;
    if (appended && (fused || layout.shown.endsWith("\n"))) {
      const all = batch ? (pending ? batch.changes.compose(pending) : batch.changes) : pending;
      if (takesBreak(all, at)) throw new Error("the reader took away the line break the append comes after");
    }
    const { mine, typed, editor } = under(steps, batch ? batch.changes : null, pending);
    let made = null;
    if (batch) {
      made = unitsOfChanges(next, listOf(mine));
      if (!made.units.length) throw new Error("nothing of the batch left");
    }
    const changes = changesOf(editor);
    reading++;
    layout = next;
    layoutHash = fresh.sse;
    confirmed = fresh.version;
    heard = null;
    if (batch) {
      Object.assign(batch, { changes: mine, units: made.units, after: made.text, afterHash: null, base: fresh.sse, request: id(), again: false });
      void digestOf(made.text).then((digest) => { if (batch.after === made.text) batch.afterHash = digest; }, () => {});
    }
    pending = typed;
    if (changes.length) onAppend(changes, fresh);
    changed();
  }

  // 保留我的 over a write that changed lines the reader changed too: what it changed elsewhere (the edits of `over` they did not
  // touch, line by line) put into the editor first, where it goes among their changes (no step of their undo), so that the reader's
  // text then written over the file's takes back only the lines both changed (the LaTeX acceptance's third finding: the other
  // program's line elsewhere was gone from the file, kept only in its versions; the review of the merge, its K1, K2, K5: the lines
  // next to the reader's, or every line past the alignment's most differences, went with theirs).
  function keepOthers(fresh, over) {
    const kept = over.edits.filter((each) => !over.touched.includes(each));
    if (!kept.length) return;
    let changes;
    try {
      changes = changesOf(under(stepsOf(kept, layout.shown.length), null, pending).editor);
    } catch {
      return; // not made (never expected): the reader's whole text over the file's, as before
    }
    if (changes.length) onAppend(changes, fresh);
  }

  // 保留我的 over an append the reader's changes cannot be put over (`found`, overOf's: they took away the line break the text ended
  // with, rebase's throw): that line break put back and the appended text after it, at the end of the editor's text (no step of
  // their undo), so that the reader's text then written over the file's keeps every appended line (the review of the merge, its
  // K4: they were gone, while the card said what the other program changed elsewhere stays). The reader's taking away of that one
  // line break is what goes.
  function keepAppended(fresh, found) {
    const at = layout.shown.length;
    const broke = (found.fused || layout.shown.endsWith("\n")) && takesBreak(pending, at);
    const end = pending ? pending.mapPos(at, 1) : at;
    onAppend([{ from: end, to: end, insert: `${broke ? "\n" : ""}${found.tail}` }], fresh);
  }

  // A card waits (paused) and the stream told of another write: read; an append alone of the text the page holds, or lines the
  // reader did not change (overOf), is put under the reader's changes (rebase, no batch: the card stays, what it waits on still
  // theirs alone; the review's #0), anything else noted (heard). Never while a batch is out or an input method composes.
  let mergingPaused = false;
  let mergeAgain = false; // told again while a read of it was out: read once more
  async function mergePaused() {
    if (mergingPaused) {
      mergeAgain = true;
      return;
    }
    mergingPaused = true;
    try {
      do {
        mergeAgain = false;
        const generation = ++reading;
        const fresh = await readOut();
        if (!paused || outgoing || composing()) return;
        if (generation !== reading) continue; // a report since (read again), or the reader's choice
        if (!fresh?.ok || fresh.problem) continue;
        if (fresh.sse === layoutHash) {
          heard = null;
          continue;
        }
        const over = fresh.editable === false ? null : overOf(fresh, pending);
        if (!over?.steps) continue;
        try {
          rebase(fresh, over);
        } catch {}
      } while (mergeAgain);
    } finally {
      mergingPaused = false;
    }
  }

  async function confirm(batch, answer) {
    offline = false;
    retrying = false;
    waitingOn = null;
    const afterHash = batch.afterHash ?? (await digestOf(batch.after));
    if (batch !== outgoing) return;
    reading++; // a read asked before this write: of the bytes before it
    const source = answer.version?.source ?? "";
    layout = textLayout(batch.after);
    layoutHash = afterHash;
    // The bytes the answer's version is of are not the batch's (someone wrote between its write and the version's read): the
    // version said of the page's own bytes, so that the next batch meets the other write as a conflict.
    confirmed = source === `h:${afterHash}` ? answer.version : { ...answer.version, source: `h:${afterHash}` };
    outgoing = null;
    // What was typed since: told again of the text the file holds now (its last line the reader's own written words).
    ahead = unsent() ? readerFirst(layout.shown) : null;
    if (unsent()) firstAt = firstAt || now();
    changed();
    // Whether the text written edits on the page, as the answer says (MF-7's second recheck: never till the next read).
    if (answer && "editable" in answer) onWritten(answer);
    if (Array.isArray(answer?.notes) && answer.notes.length) onNotes(answer.notes);
    const told = heard;
    const others = heardAll.some((each) => each !== layoutHash);
    heard = null;
    heardAll = [];
    if (told && told !== layoutHash) external(told);
    // The last report its own bytes, an earlier one not (they came out of order): the file read, whatever it is now.
    else if (others && !composing()) void refresh().finally(schedule);
    else schedule();
  }

  function refuse(batch, reason, message) {
    offline = false;
    retrying = false;
    waitingOn = null;
    outgoing = null;
    pending = unsent() ? batch.changes.compose(pending) : batch.changes;
    pause(reason, message);
  }

  /** The file's text now, read: taken into the editor when nothing of the page's waits (D11). `chosen`: the reader asked for it. */
  async function refresh({ chosen = false } = {}) {
    const generation = ++reading;
    const fresh = await readOut();
    // Something happened since it was asked (a report, a batch confirmed, a text taken): this answer may be of older bytes.
    if (generation !== reading || !fresh?.ok) return false;
    if (fresh.sse === layoutHash) return true;
    if (outgoing || unsent() || composing() || paused) {
      heard = fresh.sse;
      if (!outgoing && unsent() && !composing() && !paused) void flush();
      return false;
    }
    adopt(fresh, chosen);
    return true;
  }
  function adopt(fresh, chosen = false) {
    reading++;
    layout = textLayout(fresh.problem ? "" : fresh.text);
    layoutHash = fresh.sse;
    confirmed = fresh.version;
    heard = null;
    heardAll = [];
    ahead = null;
    onAdopt(layout.shown, fresh, { chosen });
    changed();
  }

  /** The stream said the file's bytes are `told` (their hash). */
  function external(told) {
    if (!told) return;
    // Whatever it says, a read still out was asked before it: its answer may be of bytes the file no longer holds.
    reading++;
    if (outgoing) heardAll.push(told);
    if (told === layoutHash) return;
    if (outgoing || composing() || paused) {
      heard = told;
      // A card waits: an append alone put under the reader's changes (the card stays).
      if (paused && !outgoing && !composing()) void mergePaused();
      return;
    }
    if (unsent()) {
      // What the reader has not sent goes now: the server says whether the file is still what the page read (D11).
      heard = told;
      void flush();
      return;
    }
    void refresh();
  }

  // The file read for the reader's choice on a card: read again while a report comes meanwhile (its answer may be of older bytes).
  async function readNow() {
    let fresh = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      const generation = reading;
      fresh = await readOut();
      if (generation === reading) return fresh;
    }
    return fresh;
  }

  // The reader's text (the editor's) as changes of layout `of`'s text (linewise: changes of whole lines): { changes, fit }; the
  // least change alone (`fit` false) when those cannot be made, null when none can (never expected).
  const leastOf = (of) => {
    const text = docText();
    try {
      return { changes: ChangeSet.of(linewise(of.shown, text, of) ?? [], of.shown.length), fit: true };
    } catch {}
    try {
      const least = changeBetween(of.shown, text);
      return { changes: ChangeSet.of(least ? [least] : [], of.shown.length), fit: false };
    } catch {}
    return null;
  };

  // A card's choice to send the reader's words again (keepMine's `over`: 保留我的, written over any other change; else 再试一次).
  // True when done, false when not; the file not read now, why ("busy", "offline": choose waits and asks again).
  async function resume(over) {
    const fresh = await readNow();
    if (!fresh?.ok) return WAITED.has(fresh?.reason) ? fresh.reason : false;
    if (outgoing || composing()) return false;
    if (fresh.problem) {
      // No text Gallery shows any more (not UTF-8, past 2 MB): the page that says so, as a read of it shows it (the reader's
      // words kept in the browser as the page goes), never a button that does nothing.
      onAdopt(layout.shown, fresh, {});
      return false;
    }
    const reason = paused?.reason ?? null;
    let remade = false;
    if (fresh.sse !== layoutHash) {
      const found = fresh.editable === false ? null : overOf(fresh, pending);
      let merged = false;
      if (found?.steps) {
        try {
          rebase(fresh, found);
          merged = true;
        } catch {}
      }
      if (!merged && !over) {
        // Written otherwise meanwhile: 再试一次 never writes over it; the conflict's card says so and offers the two ways.
        reading++;
        heard = fresh.sse;
        touchedLines = found?.touched ? linesSaid(found.touched, pending) : null;
        pause("changed");
        return true;
      }
      if (!merged) {
        // Their text over the file's now: its changes worked out first, the file's text, hash and version taken with them at once
        // (taken before, a throw left changes of the text before over the file's now, and a second press wrote the reader's
        // words where they never were: the recheck's second round, its #0). Not made: the text the page held, the refusal's card.
        // What the other program changed on lines the reader did not is kept: put into the editor first (keepOthers), so that
        // only the lines both changed are the reader's; an append they could not be put over, after the line break they took
        // away (keepAppended).
        if (found?.touched) keepOthers(fresh, found);
        else if (found?.append) keepAppended(fresh, found);
        const next = textLayout(fresh.text);
        const made = leastOf(next);
        if (!made) return (pause("unfit"), true);
        reading++;
        layout = next;
        layoutHash = fresh.sse;
        confirmed = fresh.version;
        pending = made.changes;
        ahead ??= readerFirst(next.shown);
        heard = null;
        remade = true;
        if (!made.fit) return (pause("unfit"), true);
      }
    } else {
      reading++;
      confirmed = fresh.version;
    }
    if (!remade && (reason === "unfit" || reason === "units")) {
      const made = leastOf(layout);
      if (!made) return (pause("unfit"), true);
      pending = made.changes;
      ahead ??= readerFirst(layout.shown);
      if (!made.fit) return (pause("unfit"), true);
    }
    heard = null;
    heardAll = [];
    firstAt = now();
    paused = null;
    onPause(null);
    await flush();
    return true;
  }

  return {
    /** A change of the reader's (a transaction's changes, of the editor's text before it). */
    local(changes) {
      if (changes.empty) return;
      if (!outgoing && !unsent()) ahead = readerFirst(layout.shown); // they begin what the file does not hold yet (#6)
      pending = pending ? pending.compose(changes) : changes;
      firstAt = firstAt || now();
      schedule();
      changed();
    },
    flush,
    external,
    /** A composition ended: what waited for it goes. */
    composed() {
      const told = heard;
      if (told && told !== layoutHash && !outgoing && !paused) {
        heard = null;
        external(told);
      } else if (told && told !== layoutHash && !outgoing && paused) void mergePaused();
      schedule();
    },
    /** Resolves true once nothing waits (a batch answered, nothing unsent), false after `ms`. */
    settled(ms = 1400) {
      if (!outgoing && !unsent()) return Promise.resolve(true);
      return new Promise((resolve) => {
        const done = (value) => {
          waiting.delete(done);
          timers.clearTimeout(limit);
          resolve(value);
        };
        const limit = timers.setTimeout(() => done(false), ms);
        waiting.add(done);
      });
    },
    /**
     * The reader keeps their text over the file's as it is now (the conflict card's 保留我的、再存一次): the file read again; still
     * the text the page holds, or that text with more after it or changed on lines the reader did not change (another program's
     * write: put under the reader's changes, never written over: the review's #0), their changes sent as they are; anything else,
     * what the other program changed on lines the reader did not put in the editor first (keepOthers), then the editor's text
     * written over the file's as the least change (linewise: the lines they never touched keep their endings): only the lines
     * both changed are the reader's. Resolves true when done, false when not; the file not
     * read now (an append that stopped inside a character, the server away), why: "busy", "offline" (choose asks again).
     */
    keepMine: () => resume(true),
    /**
     * A refusal's 再试一次: the file read again; still the text the page holds, or that text appended to or changed on lines the
     * reader did not change, the reader's changes sent again (put over theirs; recomputed as one least change after a refusal of their units, unfit or units); anything else
     * written meanwhile, never written over: the conflict's card (保留我的 or 载入磁盘上的版本). Resolves as keepMine.
     */
    retry: () => resume(false),
    /**
     * The reader takes the file's text (the card's 载入磁盘上的版本; the page keeps theirs first, and calls this only once they are
     * kept): what they had is dropped, their undo starting again at the file's text (onAdopt's `chosen`). Resolves as keepMine.
     */
    async takeTheirs() {
      const fresh = await readNow();
      if (!fresh?.ok) return WAITED.has(fresh?.reason) ? fresh.reason : false;
      if (outgoing) return false;
      pending = null;
      firstAt = 0;
      paused = null;
      onPause(null);
      adopt(fresh, true);
      return true;
    },
    /**
     * The file read again after the reader restored a version of it (历史版本's 恢复, its 撤销): taken in as they chose it (their
     * undo starting again there) when nothing of theirs waits; else it is someone else's write to them (D11).
     */
    reread: () => refresh({ chosen: true }),
    /**
     * The file as it is now taken in before the page writes again (a split window's pane given the edit right: split-follow.mjs; the
     * other pane's last words in the file by then): read, and taken in where it is another text, nothing of the reader's waiting.
     * Resolves true once the page shows the file as it is (read again while a report came meanwhile, four times at most), false where
     * something of the reader's waits or the file could not be read.
     */
    async catchUp() {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (outgoing || unsent() || paused || composing()) return false;
        if (await refresh()) return true;
      }
      return false;
    },
    /**
     * The page wrote the file itself (a JSON's tree, ./json.mjs): `fresh` { text, sse, version } of the bytes it left, taken in
     * without reading them again when the saver held the bytes that write replaced (`over`, their hash) and nothing of its own
     * waits (MF-7's review #3, #11: never read back later, older than the tree's). A read out meanwhile asked again: it may be of
     * bytes written after. False when not taken.
     */
    adoptKnown(fresh, over) {
      if (outgoing || unsent() || paused || composing() || layoutHash !== over) return false;
      const out = reads > 0;
      adopt(fresh);
      if (out) void refresh();
      return true;
    },
    /**
     * What would be lost were the page to go now: { base, after, text, changes, sent, typed, first }, or null. `after`: the hash a
     * batch out would leave (null while it is still being worked out); `changes`: the reader's changes of the text `base` is the
     * hash of, with no batch out; a batch out, its changes of that text (`sent`) and what was typed since (`typed`, of the batch's
     * text; null for nothing), kept apart, so that the batch written as the page went is never put back a second time (keptOver,
     * the recheck's second round, its #2): CodeMirror's ChangeSet JSON, null past CHANGES_MOST characters together; found again
     * over that text appended to they are put over it (the review's #1), what they typed at the very end before the append or after
     * it as `first` says (#6). At once, never waiting: the page asks it as it goes (pagehide).
     */
    unsaved() {
      if (!outgoing && !unsent() && !paused) return null;
      let changes = null;
      let sent = null;
      let typed = null;
      try {
        const fits = (...json) => json.reduce((sum, each) => sum + (each ? JSON.stringify(each).length : 0), 0) <= CHANGES_MOST;
        if (outgoing) {
          const batch = outgoing.changes.toJSON();
          const since = unsent() ? pending.toJSON() : null;
          if (fits(batch, since)) [sent, typed] = [batch, since];
        } else if (pending) {
          const json = pending.toJSON();
          if (fits(json)) changes = json;
        }
      } catch {}
      return { base: layoutHash, after: outgoing?.afterHash ?? null, text: docText(), changes, sent, typed, first: ahead ?? readerFirst(layout.shown) };
    },
    /**
     * The reader's changes the file does not hold yet, of the text the page holds (state.layout.shown): the batch out and what was
     * typed since, one ChangeSet; null for none. Kept words found again are put over them (the page's putBack, the recheck's #4).
     */
    own() {
      if (outgoing) return unsent() ? outgoing.changes.compose(pending) : outgoing.changes;
      return unsent() ? pending : null;
    },
    /**
     * A choice of the reader's on a card (`run`: the page's, keepMine, retry or its 载入磁盘上的版本): resolves as it does the first
     * time. The file not read then ("busy": an append that stopped inside a character; "offline"), the card says so (paused's
     * `waiting`) and the choice is made again after a wait (RETRY, longer each time) until it reads, the card is gone, or the reader
     * makes another (the recheck's #9: a button that did nothing and said nothing).
     */
    choose(run) {
      const mine = ++choosing;
      const say = (why) => {
        if (mine !== choosing || !paused || (paused.waiting ?? null) === why) return;
        paused = { ...paused, waiting: why };
        onPause(paused);
      };
      const once = async () => {
        const answer = await run();
        say(WAITED.has(answer) ? answer : null);
        return answer;
      };
      const first = once();
      void first.then(async (answer) => {
        for (let waits = 0; mine === choosing && paused && WAITED.has(answer); waits++) {
          await wait(retry[Math.min(waits, retry.length - 1)]);
          if (mine !== choosing || !paused) return;
          answer = await once();
        }
      }, () => {});
      return first;
    },
    get state() {
      // (`request`: the batch out's request id, which a host's panel tells its host: H16, the receipt asked by it.)
      return { pending: Boolean(outgoing) || unsent(), saving: Boolean(outgoing), offline, retrying, waiting: retrying ? waitingOn : null, paused, version: confirmed, hash: layoutHash, layout, request: outgoing?.request ?? null };
    },
  };
}

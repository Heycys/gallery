// What became of the reader's words as a page is asked to go: the page's answer to the session's prepare-close (src/shared/
// session.mjs; docs/workbench.md "Workbench → document"), and how the workbench reads it. Besides what it answered before (`ok`, `stored`:
// what is not in the file is kept in this browser; the editor's `canClose`; a reason and words given back where some are lost),
// a page says two things:
//   outcome  one of OUTCOMES:
//              written   what waited is in the file now, the page knowing the version that left (`version`);
//              stored    some is not in the file yet (on its way, waiting to go again: the server away, the file busy), all of it
//                        kept in this browser (the editor's crash buffer, a text page's kept words), written back as it opens again;
//              held      some stands on a card the reader decides (a conflict, a refusal, words a closed page left), kept in this
//                        browser too;
//              unstored  some is in neither the file nor this browser: the browser would not keep it, or the page keeps nothing of
//                        its own (a data file's cards, a web page's words, given back with the answer), or it was sent and its
//                        answer has not come;
//                        asked with `hold` (a handover's, B2), a page that keeps nothing in this browser leaves them on itself
//                        instead, giving none back (its reason says what: handover.mjs stayWhy; words a data file's row waits
//                        for, `waiting`);
//              nothing   nothing of the reader's waited as it was asked;
//   version  the file's version the page last confirmed (the answer of its last write, or the version it opened on or read),
//            in the page's own terms: the edit engine's (a string, the hash of the document as its pages see it: the editor's
//            page), the DocumentService's (an object of four parts: a plain text page, a web page while its words are edited in place),
//            a data file's (a string of its index: the CSV and JSONL page); null where the page has none it can stand by (a
//            read-only page, a web page not edited, a custom page).
// The workbench reads it as it leaves a page (leaveReport, which never holds the reader back), as a desktop window closes or the
// app quits (closeReport: closeVerdictNow, then closeVerdictAfter once the page's saves had their time) and, strictly, as one
// view of a file gives way to another (handOver: grantOf). A page that answers with no outcome (one older than its workbench) or
// does not answer in time is read as conservatively as it can be (receiptOf). tests/unit/save-receipt.mjs.

/** The outcomes a page answers prepare-close with. */
export const OUTCOMES = Object.freeze(["written", "stored", "held", "unstored", "nothing"]);

/** What a workbook's page keeps in this browser is under this, the file's id and a colon (src/editor/page/sheet-view/kept.mjs); the workbench asks it before 转换为 reads the file. */
export const SHEET_EDITS_KEPT = "gallery-sheet-edits:";

/**
 * @typedef {"written" | "stored" | "held" | "unstored" | "nothing"} SaveOutcome
 * @typedef {{ outcome: SaveOutcome, version: unknown, stored: boolean, reason: string, text: string | null, name: string | null }} SaveReceipt
 * @typedef {{ saved: boolean, kept: boolean, reason: string }} CloseVerdict
 * @typedef {"edit" | "read" | "stay"} Grant
 */

/**
 * A page's outcome from what it knows once it handed in what waited: `waited`, something of the reader's waited (not in the
 * file, on its way, on a card) as it was asked; `left`, some of it is still not in the file; `cards`, some of that stands on a
 * card; `stored`, all that is not in the file is kept in this browser. What is in neither is said first: of the five, the one
 * that loses words.
 * @returns {SaveOutcome}
 */
export function outcomeOf({ waited = false, left = false, cards = false, stored = true } = {}) {
  if (!left) return waited ? "written" : "nothing";
  if (!stored) return "unstored";
  return cards ? "held" : "stored";
}

/**
 * A page's answer to prepare-close: `fields` (what it answered before: ok, a reason, words given back, canClose) with its
 * outcome (outcomeOf of `state`), its version (null for none) and `stored` (false only where some is in neither place).
 */
export function receiptFor(state, version = null, fields = {}) {
  const outcome = outcomeOf(state);
  return { ok: true, ...fields, outcome, version: version ?? null, stored: outcome !== "unstored" };
}

// Reasons an answer gives for words in neither the file nor this browser, as pages older than their workbench answered with no
// outcome: words given back (unkept: a text page's the browser would not keep; unsaved: a web page's not written; cells: a
// workbook's changes, the file held by another program or on its cards), a data file's cards (kept nowhere), words sent and not
// answered (unsure). (A workbook's still being written, writing, is none of these: the close waits for it.)
const LOST = new Set(["unkept", "unsaved", "cards", "cells", "unsure"]);

/**
 * The workbench's reading of a page's reply to prepare-close (`reply`, the session's { ok, reason, … }; a command not answered is
 * { ok: false, reason: "timeout" } or "gone"). A reply with an outcome of OUTCOMES is taken as it says; one with none (a page
 * older than its workbench, or no answer) as conservatively as it can be: a reason of LOST, or none at all answered, unstored;
 * an answer that only says what is not in the file is kept here (`stored`), stored; anything else, unstored. Its version then
 * null.
 * @returns {SaveReceipt}
 */
export function receiptOf(reply) {
  const said = reply && typeof reply === "object" ? reply : {};
  const reason = typeof said.reason === "string" ? said.reason : "";
  const text = typeof said.text === "string" ? said.text : null;
  const name = typeof said.name === "string" && said.name ? said.name : null;
  if (OUTCOMES.includes(said.outcome)) {
    const outcome = /** @type {SaveOutcome} */ (said.outcome);
    return { outcome, version: said.version ?? null, stored: outcome !== "unstored" && said.stored !== false, reason, text, name };
  }
  const stored = said.stored === true && !LOST.has(reason) && said.ok !== false;
  return { outcome: stored ? "stored" : "unstored", version: null, stored, reason, text, name };
}

/**
 * What a desktop window's close says at once of receipt `receipt` (receiptOf's), before it waits for the page's saves: { saved:
 * false, kept: false, reason } where some of the reader's words are in neither the file nor this browser and the page hands in
 * nothing more of them (an unstored outcome with a reason of LOST: words given back, cards kept nowhere, sent and not answered;
 * another reason, a command refused or one that failed, waits as any answer that says nothing), or where
 * a web page whose words were being edited in place did not answer in time (`webEditing`: it keeps none); else null: the close waits for
 * the page's saves (a page answers as soon as it can, its saves going on: the editor gives its own a second), then
 * closeVerdictAfter.
 * @returns {CloseVerdict | null}
 */
export function closeVerdictNow(receipt, { webEditing = false } = {}) {
  const reason = receipt.reason;
  if (reason === "timeout") return webEditing ? { saved: false, kept: false, reason } : null;
  if (reason === "gone") return null;
  if (receipt.outcome === "unstored" && LOST.has(reason)) return { saved: false, kept: false, reason };
  return null;
}

/**
 * What the close says once the page's saves had their time, by the session's state then (`pending`: something still waits to
 * be saved; `offline`: the server is away; `conflicts`: cards stand): all in the file and no card, saved; cards whose words this
 * browser keeps (the receipt's `stored`), saved (`held`: they are there as the file opens again), else not (`conflicts`); still
 * waiting, not saved, kept as the receipt says (`timeout` where the page did not answer, `offline`, `pending`).
 * @returns {CloseVerdict}
 */
export function closeVerdictAfter(receipt, { pending = false, offline = false, conflicts = 0 } = {}) {
  if (!pending) {
    if (!(conflicts > 0)) return { saved: true, kept: true, reason: "" };
    return receipt.stored ? { saved: true, kept: true, reason: "held" } : { saved: false, kept: false, reason: "conflicts" };
  }
  return { saved: false, kept: receipt.stored, reason: receipt.reason === "timeout" ? "timeout" : offline ? "offline" : "pending" };
}

/**
 * What a strict handover (the workbench's handOver: a view of a file giving way to another of it) may do after receipt `receipt`:
 * "edit", all of the reader's words in the file at `version` (the next view edits, reading the file again where it is another
 * version by then, never committing over the one it was told); "read", some kept in this browser only, or no version to stand by
 * (the next view shows the file and edits nothing); "stay", some on a card, in neither the file nor this browser, or not known (the
 * view is not left).
 * @returns {Grant}
 */
export function grantOf(receipt) {
  if (receipt.outcome === "written" || receipt.outcome === "nothing") return receipt.version === null || receipt.version === undefined ? "read" : "edit";
  if (receipt.outcome === "stored") return "read";
  return "stay";
}

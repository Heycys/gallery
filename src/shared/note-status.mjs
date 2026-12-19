// Where a 批注 stands in being acted on: one
// rule for a plain page's notes (./web-notes.mjs) and a Gallery document's (./annotations.mjs, W7), a Markdown file's too, kept in
// each item of the document's annotations.json beside its words. Pure (no DOM, no Node).
//
//   status        "open" (未处理: new, or brought back by the reader with 恢复为未处理) or "resolved" (已完成: an Agent said it acted
//                 on it, gallery notes done, or the reader marked it 标为已完成). Every item kept has one. Since 2026-12-16 there is
//                 no step between (the user's: "不需要设置什么待你确认……agent改好了提交了，就都归到已完成里面"): whether the Agent got it
//                 right the reader sees by the document's own review of the Agent's changes, and one not right they bring back.
//                 An item of before reads by what it kept: "review" (待你确认, an Agent's done waiting for the reader until then) as
//                 "resolved", written so the next time the file is; one with no status by its old mark, done: true "resolved", else
//                 "open"; `done` is never written again.
//   reviewAt      when an Agent said it acted on it (ISO), and
//   reviewVersion the document's version then (a plain page's: the mount's "h:" and 16 hex): kept once resolved from there.
//   resolvedAt    when it was resolved (ISO), while it is "resolved" (one of before in review: its reviewAt).
//   again         what the reader added as they sent one back (没改好, before 2026-12-16: at most AGAIN_MOST characters; none: left
//                 out), copied to the Agent after the note's own words; kept while it is open, dropped once resolved.
//
// The moves (moveStatus): an Agent's done (resolved), an Agent's undone (open), the reader's resolve (标为已完成: resolved) and reopen
// (恢复为未处理: open). A note's words rewritten by the reader make it open again (a new request). Where its words are found (found,
// ambiguous, moved, lost) never moves it: a note is never resolved, nor deleted, by its words going.

/** What a note's status may be, in the order the list shows them. */
export const NOTE_STATUSES = Object.freeze(["open", "resolved"]);
/** The most characters the reader's word on sending a note back keeps. */
export const AGAIN_MOST = 2000;
const VERSION_WORD = /^[\w:.-]{1,80}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;

/** A note's status as kept: its `status` (one of before in "review": "resolved"), else an old item's done: true read as "resolved", else "open". */
export const statusOf = (item) => (NOTE_STATUSES.includes(item?.status) ? item.status : item?.status === "review" || item?.done === true ? "resolved" : "open");

const time = (value) => (typeof value === "string" && TIME.test(value) ? value : "");
/** The reader's word on sending a note back, tidied: its line endings one, its ends trimmed, AGAIN_MOST at most ("" for none). */
export const cleanAgain = (value) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, AGAIN_MOST).trim() : "");

/**
 * The status fields of a note as its file keeps them, from what it holds (each checked; those that do not belong to its status
 * left out): { status, reviewAt?, reviewVersion?, resolvedAt?, again? }.
 */
export function statusFields(item) {
  const status = statusOf(item);
  const fields = { status };
  const reviewAt = time(item?.reviewAt);
  const reviewVersion = typeof item?.reviewVersion === "string" && VERSION_WORD.test(item.reviewVersion) ? item.reviewVersion : "";
  if (status !== "open" && reviewAt) {
    fields.reviewAt = reviewAt;
    if (reviewVersion) fields.reviewVersion = reviewVersion;
  }
  const resolvedAt = time(item?.resolvedAt) || (status === "resolved" && item?.status === "review" ? reviewAt : "");
  if (status === "resolved" && resolvedAt) fields.resolvedAt = resolvedAt;
  const again = cleanAgain(item?.again);
  if (status === "open" && again) fields.again = again;
  return fields;
}

/** `item` with its status fields (statusFields') in place of what it held of them (and of an old `done`). */
export function withStatus(item, fields) {
  const rest = { ...item };
  for (const key of ["done", "status", "reviewAt", "reviewVersion", "resolvedAt", "again"]) delete rest[key];
  return { ...rest, ...fields };
}

/**
 * `item` moved by `move`: "done" (an Agent acted on it: resolved, `version` the document's now kept as reviewVersion; one resolved
 * stays as it was), "undone" (open), "resolve" (resolved), "reopen" (open, `again` the reader's word when it says something, else
 * the one it had), "rewritten" (its words changed by the reader: open, a new request, the word added before dropped). `now`: ISO.
 * The item itself when nothing changes.
 */
export function moveStatus(item, move, { now = new Date().toISOString(), version = "", again = "" } = {}) {
  const was = statusFields(item);
  let next = was;
  if (move === "done") next = was.status === "resolved" ? was : statusFields({ status: "resolved", reviewAt: now, reviewVersion: version, resolvedAt: now });
  else if (move === "undone") next = statusFields({ status: "open", again: was.again });
  else if (move === "resolve") next = was.status === "resolved" ? was : statusFields({ ...was, status: "resolved", resolvedAt: now, again: undefined });
  else if (move === "reopen") next = statusFields({ status: "open", again: cleanAgain(again) || was.again });
  else if (move === "rewritten") next = statusFields({ status: "open" });
  const same = JSON.stringify(next) === JSON.stringify(statusFields(item)) && item.status === next.status && !("done" in item);
  return same ? item : withStatus(item, next);
}

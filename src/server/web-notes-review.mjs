import { EDITS_MOST, REVIEW_AROUND, ROW_WIDTH, readerEdits, reviewRows } from "../editor/annotations-review.mjs";

// reviewRows (待你确认's 对比 of a file's lines) and readerEdits (the reader's own edits, line by line) are the edit engine's
// (../editor/annotations-review.mjs), shared with a Gallery document's note whose blocks are found nowhere (W7) and with a
// Markdown file's notes (md-notes-review: its .md's lines): said here as they were.
export { EDITS_MOST, REVIEW_AROUND, ROW_WIDTH, readerEdits, reviewRows };

// What the reader is shown and the Agent told of a plain page's file changing around its 批注 (W6; docs/folders.md "Notes on a plain page"), of two of its versions'
// texts, line by line (../editor/source/lines.mjs, the lines 历史版本 compares): pure.
//   reviewRows   待你确认's 对比: the lines around where a note's words were, the version its anchor was taken at against the one
//                an Agent said it acted on at.
//   readerEdits  what the reader changed in Gallery since the notes were last copied, each change in a line or a few: copied to
//                the Agent first (我已经直接改过的), so that it does not change them back from an old copy of the file (D10).

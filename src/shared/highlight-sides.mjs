// Which == of Markdown outside a vault open and close a highlight (0.5.5: docs/folders.md "Highlights outside a vault"), one rule for the page of
// a file and what it writes (src/formats/markdown/obsidian-marks.mjs, words.mjs, escape.mjs) and for a paste of Markdown text
// (src/editor/page/clipboard/import/inline.mjs).

// Outside a vault: what may not stand right before an opening == nor right after a closing one (code compares there: an operand's
// end or start, another operator's sign), what it may not be right before (a closing mark: “==”, (==)、==，) and what a closing one may
// not come right after (an opening mark).
const BEFORE_OPEN = /[A-Za-z0-9=!<>"'`$)\]}]/;
const AFTER_CLOSE = /[A-Za-z0-9=!<>"'`$]/;
const INSIDE_OPEN = /[\s=<>\p{Pe}\p{Pf}，。、；：！？]/u;
const INSIDE_CLOSE = /[\s=<>\p{Ps}\p{Pi}]/u;
/** What stands beside an == where a tag of HTML does. */
export const BESIDE_TAG = "\ufffc";
const TAG_BEFORE = /<(?:\/?[a-z][^<>]*|!--[^<>]*)>$/i;
const TAG_AFTER = /^<(?:\/?[a-z][^<>]*|!--[^<>]*)>/i;
/**
 * Whether a run of exactly two = may open and may close a highlight outside a vault, by the character right before it and right
 * after it (undefined, null or "" at the words' edge; BESIDE_TAG for a tag of HTML): { open, close }. The two of a pair stand on one
 * line, a closing one taking the nearest opening one before it; four = between words, one opened before them, close it and open the next
 * (`==甲====乙==`).
 */
export function strictSides(before, after) {
  const [none, end] = [!before, !after];
  return {
    open: !end && !INSIDE_OPEN.test(after) && (none || !BEFORE_OPEN.test(before)),
    close: !none && !INSIDE_CLOSE.test(before) && (end || !AFTER_CLOSE.test(after)),
  };
}

/** strictSides of the `==` at [start, end) of the Markdown `text` (a tag beside it told by its characters: what the writer holds). */
export const strictSidesIn = (text, start, end) => strictSides(
  text[start - 1] === ">" && TAG_BEFORE.test(text.slice(0, start)) ? BESIDE_TAG : text[start - 1],
  text[end] === "<" && TAG_AFTER.test(text.slice(end)) ? BESIDE_TAG : text[end],
);

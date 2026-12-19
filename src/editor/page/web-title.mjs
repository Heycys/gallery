// A plain page's <title> as the top bar's 「···」 › 修改网页标题 edits it (hi-title: ./web-page.mjs retitle; docs/folders.md "The
// page's title"). The breadcrumb shows the title folded (its white space one space, its ends trimmed: the server's titleOf,
// src/formats/web-html/index.mjs), the box edits those words, and the file is written with the title as it has it: the reader's
// change alone put where it is in it. Pure.
import { unitsBetween } from "../../shared/text-units.mjs";

/** The breadcrumb's words of a title: its white space folded as the server's titleOf folds it. */
export const foldTitle = (words) => String(words).replace(/\s+/g, " ").trim();

/**
 * The title as the file has it (`raw`), with the reader's change to its folded words (`from`: the words the breadcrumb showed,
 * foldTitle's of `raw`; `value`: the box's) put where it is in it: what they did not change kept as the file has it (its line
 * breaks, its runs of white space, a &nbsp;'s U+00A0), so that a change away from a character reference writes and one over it
 * is refused (put.mjs, as a text's). The change is the words between the longest start and end `from` and `value` share. Null
 * where `from` is not `raw` folded (the title changed since the breadcrumb was drawn).
 */
export function titleAfter(raw, from, value) {
  const space = (unit) => /\s/.test(unit);
  // Each unit of the folded words: where it is in `raw` ([start, end): a run of white space between words one space).
  const spans = [];
  let folded = "";
  let at = 0;
  while (at < raw.length && space(raw[at])) at++;
  const lead = at;
  while (at < raw.length) {
    let end = at + 1;
    if (space(raw[at])) {
      while (end < raw.length && space(raw[end])) end++;
      if (end >= raw.length) break; // white space at its end: none of the words
    }
    spans.push([at, end]);
    folded += space(raw[at]) ? " " : raw[at];
    at = end;
  }
  if (folded !== from) return null;
  if (value === from) return raw;
  let start = 0;
  while (start < from.length && start < value.length && from[start] === value[start]) start++;
  let tail = 0;
  while (tail < from.length - start && tail < value.length - start && from[from.length - 1 - tail] === value[value.length - 1 - tail]) tail++;
  // Where folded place `index` (between two of its units, or at its end) is in `raw`.
  const placeOf = (index) => (index < spans.length ? spans[index][0] : spans.length ? spans[spans.length - 1][1] : lead);
  return raw.slice(0, placeOf(start)) + value.slice(start, value.length - tail) + raw.slice(placeOf(from.length - tail));
}

/**
 * Whether writing `after` over the title the file has (`raw`) changes a character the file writes as a reference that no write
 * may touch (`fixed`: the title query's [start, end) places of them in `raw`, src/formats/web-html/target.mjs webTitleTarget):
 * the very rule of put.mjs (its editOf: the change unitsBetween finds, an insertion strictly inside one, any other change over
 * one), so that the page refuses it at once, before any write is asked (hi-title's check: the box back in a frame or two, not a
 * round trip later). The server holds to it all the same; this finds no case it would write.
 */
export function titleTouches(raw, after, fixed) {
  const [change] = unitsBetween(raw, after);
  if (!change || !Array.isArray(fixed)) return false;
  const { start: from, end: to } = change;
  return fixed.some((one) => Array.isArray(one) && (from === to ? one[0] < from && from < one[1] : one[0] < to && one[1] > from));
}

import { referenceValue } from "./parse.mjs";
import { sanitizeHtml } from "./sanitize.mjs";

// An HTML block's words written back where they are ("只改那段文字在原文里的位置，parse5 带源码位置"; docs/folders.md "Writing back"). The view shows each text of the
// block's own HTML as a span of words (sanitize.mjs `words`), a text block of the block; a change of one is the
// characters that changed between the view's words and the engine's, written into the very range those characters have
// in the file, HTML's escapes for what would read as markup (&, <): the tags, attributes, pictures and every other
// text of the block stay byte for byte. The new file's view is checked as any write's (verify.mjs): a change that would
// end the block (a blank line in it) or make it read otherwise is refused there.

const REFERENCE = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});/;

// The characters of md[from, to) as HTML reads them, each with its source range: [{ ch, start, end }], one for each UTF-16
// unit of what is read, as the words compared are indexed (a character reference one unit or several of the source's
// several, all of them its whole range: &#128512; two, a character outside the BMP; a CRLF one "\n").
function readText(md, from, to) {
  const out = [];
  let at = from;
  while (at < to) {
    if (md[at] === "&") {
      const reference = REFERENCE.exec(md.slice(at, Math.min(to, at + 40)))?.[0];
      const read = reference ? referenceValue(reference) : null;
      if (read) {
        for (let unit = 0; unit < read.length; unit++) out.push({ ch: read[unit], start: at, end: at + reference.length });
        at += reference.length;
        continue;
      }
    }
    if (md[at] === "\r" && md[at + 1] === "\n") {
      out.push({ ch: "\n", start: at, end: at + 2 });
      at += 2;
      continue;
    }
    out.push({ ch: md[at] === "\r" ? "\n" : md[at], start: at, end: at + 1 });
    at++;
  }
  return out;
}

const escapeWords = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;"); // (a > reads as itself in a text)

/**
 * The splice of the words of the `part`-th text of HTML block `node` (an mdast html node of `md`, a unit of the view
 * whose source is its value) changed from `was` to `now` (plain words, as the view and the engine have them): { start,
 * end, text } or { reason } ("readonly": the block's source is not its value; "map": its words are not the view's).
 */
export function htmlWordsSplice(md, node, part, was, now) {
  if (node?.type !== "html" || !node.position) return { reason: "readonly" };
  const start = node.position.start.offset;
  const source = md.slice(start, node.position.end.offset);
  if (source !== node.value) return { reason: "readonly" };
  const place = sanitizeHtml(source, { words: true }).words[part];
  if (!place) return { reason: "map" };
  return wordsSpliceAt(md, start + place.start, start + place.end, was, now);
}

/**
 * The splice of the words in md[from, to) (a text of HTML: its escapes read as HTML reads them) changed from `was` to `now`:
 * the characters that changed, where they are (htmlWordsSplice's; a figure's caption's, put.mjs, where the block stands in a
 * container, its line's prefix before it). { start, end, text } or { reason: "map" } (its words are not `was`).
 */
export function wordsSpliceAt(md, from, to, was, now) {
  const read = readText(md, from, to);
  if (read.map((each) => each.ch).join("") !== was) return { reason: "map" };
  let head = 0;
  while (head < was.length && head < now.length && was[head] === now[head]) head++;
  let tail = 0;
  while (tail < was.length - head && tail < now.length - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  // Never a part of a character reference's units (the two of one character outside the BMP, say): the change widened to
  // the whole reference, written again as the characters it reads as.
  while (head > 0 && head < read.length && read[head - 1].start === read[head].start) head--;
  while (tail > 0 && was.length - tail > 0 && read[was.length - tail - 1].start === read[was.length - tail].start) tail--;
  const first = head < read.length ? read[head].start : to;
  const last = was.length - tail > head ? read[was.length - tail - 1].end : first;
  return { start: first, end: last, text: escapeWords(now.slice(head, now.length - tail)) };
}

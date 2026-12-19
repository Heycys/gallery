import { referenceValue } from "./parse.mjs";

// Where each character of a node's value stands in the Markdown text (the view's map to the source, render.mjs). The
// syntax tree gives a node's range, not its characters': its value drops escapes (\* is *), reads character references
// (&amp; is &), and a line break inside it is one "\n" for the trailing spaces, the line ending, the next line's
// container prefix (> of a quote, an item's indentation) and its leading spaces. Each function walks the source and
// the value together and returns, for each UTF-16 unit of the value, the range [from, to) of the source it reads from,
// or null when the two do not line up (counted by the corpus probe as an imprecise map; a block whose map is
// imprecise is never written back).

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const REFERENCE = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});/;
const isLineEnd = (code) => code === 10 || code === 13;
// A character of the source and the value's: the same, or U+0000, which CommonMark reads as U+FFFD.
const same = (source, value) => source === value || (source === String.fromCharCode(0) && value === String.fromCharCode(0xfffd));

// The end of the line ending at `at` ("\r\n", "\n" or "\r"), or -1 when none is there.
function lineEndAt(md, at) {
  const code = md.charCodeAt(at);
  if (code === 13) return md.charCodeAt(at + 1) === 10 ? at + 2 : at + 1;
  return code === 10 ? at + 1 : -1;
}

/**
 * An mdast text node's value (a paragraph's, a heading's, a cell's, an emphasis's…) against its source md[start,
 * end): { from, to } (arrays, one entry a value unit), or null.
 */
export function alignText(md, start, end, value) {
  const from = new Array(value.length);
  const to = new Array(value.length);
  let at = start;
  let index = 0;
  while (index < value.length) {
    if (at >= end) return null;
    const ch = md[at];
    const wanted = value[index];
    // An escaped ASCII punctuation character reads as itself.
    if (ch === "\\" && at + 1 < end && PUNCTUATION.test(md[at + 1]) && md[at + 1] === wanted) {
      from[index] = at;
      to[index++] = at + 2;
      at += 2;
      continue;
    }
    if (ch === "&") {
      const reference = REFERENCE.exec(md.slice(at, Math.min(end, at + 40)))?.[0];
      const read = reference ? referenceValue(reference) : null;
      if (read !== null && read !== undefined && value.startsWith(read, index) && !value.startsWith(reference, index)) {
        for (let unit = 0; unit < read.length; unit++) {
          from[index] = at;
          to[index++] = at + reference.length;
        }
        at += reference.length;
        continue;
      }
    }
    // A soft line break: the spaces before it, the line ending, the container prefix and the spaces after it.
    if (wanted === "\n") {
      let next = at;
      while (next < end && (md[next] === " " || md[next] === "\t")) next++;
      const after = lineEndAt(md, next);
      if (after < 0) return null;
      next = after;
      while (next < end && (md[next] === " " || md[next] === "\t" || md[next] === ">")) next++;
      from[index] = at;
      to[index++] = next;
      at = next;
      continue;
    }
    if (!same(ch, wanted)) return null;
    from[index] = at;
    to[index++] = at + 1;
    at++;
  }
  return at === end ? { from, to } : null;
}

/**
 * Inline code's value against its source md[start, end) (the backticks included): line endings in it are "\n" with
 * the next line's prefix left out (mdast keeps them; the view shows each as a space), one space at each end is taken
 * off when both are there, and in a table's cell \| reads as |.
 */
export function alignInlineCode(md, start, end, value, { table = false } = {}) {
  let fence = 0;
  while (md[start + fence] === "`") fence++;
  const inner = [start + fence, end - fence];
  if (inner[0] > inner[1] || md.slice(end - fence, end) !== "`".repeat(fence)) return null;
  const tryAlign = (first, last) => {
    const from = new Array(value.length);
    const to = new Array(value.length);
    let at = first;
    let index = 0;
    while (index < value.length) {
      if (at >= last) return null;
      const wanted = value[index];
      if (wanted === "\n") {
        const after = lineEndAt(md, at);
        if (after < 0) return null;
        let next = after;
        while (next < last && (md[next] === " " || md[next] === "\t" || md[next] === ">")) next++;
        from[index] = at;
        to[index++] = next;
        at = next;
        continue;
      }
      if (table && md[at] === "\\" && md[at + 1] === "|" && wanted === "|") {
        from[index] = at;
        to[index++] = at + 2;
        at += 2;
        continue;
      }
      if (!same(md[at], wanted)) return null;
      from[index] = at;
      to[index++] = at + 1;
      at++;
    }
    return at === last ? { from, to } : null;
  };
  return tryAlign(inner[0], inner[1]) ?? (inner[1] - inner[0] >= 2 ? tryAlign(inner[0] + 1, inner[1] - 1) : null);
}

/**
 * Where the content of the line starting at `at` begins, past the prefixes of the containers it stands in (outermost
 * first): a quote's (up to three spaces, ">", one space), a list item's (its content's indentation, fewer spaces on a
 * blank line). A line of a quote with no ">" (a lazy one, or the quote ended) stops there.
 */
export function skipPrefix(md, at, containers) {
  let next = at;
  for (const container of containers) {
    if (container.type === "blockquote") {
      let spaces = 0;
      while (spaces < 3 && md[next + spaces] === " ") spaces++;
      if (md[next + spaces] !== ">") return next;
      next += spaces + 1;
      if (md[next] === " ") next++;
    } else if (container.type === "listItem") {
      let spaces = 0;
      while (spaces < container.indent && md[next] === " ") {
        next++;
        spaces++;
      }
    }
  }
  return next;
}

/** The offset where the line holding `at` starts. */
export function lineStart(md, at) {
  let start = at;
  while (start > 0 && !isLineEnd(md.charCodeAt(start - 1))) start--;
  return start;
}

/**
 * A fenced or indented code block's value (or a $$ formula block's: `fenced`) against its source md[start, end):
 * each line's container prefix and indentation (the fence's, up to `indent` spaces; four for indented code) left out,
 * each "\n" the line ending and the next line's prefix. `containers` as skipPrefix.
 */
export function alignCodeBlock(md, start, end, value, { fenced, containers = [] }) {
  const from = new Array(value.length);
  const to = new Array(value.length);
  const first = lineStart(md, start);
  const content = skipPrefix(md, first, containers);
  const indent = fenced ? start - content : 4;
  if (indent < 0 || indent > (fenced ? 3 : 4)) return null;
  let at;
  if (fenced) {
    // The content starts on the line after the opening fence.
    at = start;
    while (at < end && !isLineEnd(md.charCodeAt(at))) at++;
    const after = lineEndAt(md, at);
    if (after < 0) return value === "" ? { from, to } : null;
    at = after;
  } else at = first;
  // Past a line's prefix and up to `indent` columns of its indentation (a tab counts as reaching the next stop).
  const lineContent = (position) => {
    let next = skipPrefix(md, position, containers);
    let columns = 0;
    while (columns < indent && (md[next] === " " || md[next] === "\t")) {
      columns = md[next] === "\t" ? columns + 4 - (columns % 4) : columns + 1;
      if (columns > indent) return null; // a tab only partly indentation: its rest is spaces of the value
      next++;
    }
    return next;
  };
  if (value === "") return { from, to };
  at = lineContent(at);
  if (at === null) return null;
  let index = 0;
  while (index < value.length) {
    if (at >= end) return null;
    const wanted = value[index];
    if (wanted === "\n") {
      const after = lineEndAt(md, at);
      if (after < 0) return null;
      const next = lineContent(after);
      if (next === null) return null;
      from[index] = at;
      to[index++] = next;
      at = next;
      continue;
    }
    if (!same(md[at], wanted)) return null;
    from[index] = at;
    to[index++] = at + 1;
    at++;
  }
  return { from, to };
}

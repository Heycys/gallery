import { lineStart, skipPrefix } from "./align.mjs";

// The Markdown side of a write (put.mjs): where a unit's lines are, what their container prefixes are, a list item's
// marker, a unit's lines without its containers' prefixes (to move it: "原字节搬过去，只按新位置调整行前缀"), and lines written back under the prefixes of another place.

export { lineStart, skipPrefix };

const isEnd = (ch) => ch === "\n" || ch === "\r";

/** The offset just past the line ending of the line holding `at` (the text's length on its last line). */
export function lineEnd(md, at) {
  let next = at;
  while (next < md.length && !isEnd(md[next])) next++;
  if (md[next] === "\r") {
    next++;
    if (md[next] === "\n") next++;
  } else if (md[next] === "\n") next++;
  return next;
}

/** The start of the line that ends at `at` (a line start: just past a line ending), its ending all of it ("\r\n" too). */
export function lineBefore(md, at) {
  if (at <= 0) return -1;
  const ending = md[at - 1] === "\n" && md[at - 2] === "\r" ? 2 : 1;
  return lineStart(md, at - ending);
}

/** The end of the line a node ending at `end` (exclusive) ends on, its line ending included. */
export const lineAfter = (md, end) => (end > 0 && isEnd(md[end - 1]) ? end : lineEnd(md, end));

/** The lines of md[from, to): [{ start, end (past its ending), text (without its ending), ending }]. */
export function linesOf(md, from, to) {
  const lines = [];
  let at = from;
  while (at < to) {
    const end = Math.min(lineEnd(md, at), to);
    let stop = end;
    while (stop > at && isEnd(md[stop - 1])) stop--;
    lines.push({ start: at, end, text: md.slice(at, stop), ending: md.slice(stop, end) });
    at = end;
  }
  return lines;
}

/** The prefix a line of a block in `containers` (render.mjs's chain) starts with, as Gallery writes one. */
export const chainPrefix = (containers = []) => containers.map((each) => (each.type === "blockquote" ? each.mark ?? "> " : " ".repeat(each.indent ?? 0))).join("");

/** The prefixes a block's lines take in `containers`: { first, rest, blank } (a blank line's without trailing spaces). */
export const prefixesOf = (containers = []) => {
  const rest = chainPrefix(containers);
  return { first: rest, rest, blank: rest.replace(/[ \t]+$/, "") };
};

/** Whether md[from, to) is a blank line of a block in `containers`: nothing past their prefixes but spaces and tabs. */
export function blankLine(md, from, to, containers = []) {
  if (from >= to) return false;
  const content = skipPrefix(md, from, containers);
  return /^[ \t]*(?:\r\n|\n|\r)?$/.test(md.slice(content, to));
}

/** Lines `lines` (strings, no endings) under the prefixes `prefixes` ({ first, rest, blank }), each ended with `eol`. */
export function placeLines(lines, prefixes, eol) {
  return lines.map((line, index) => (line === "" ? prefixes.blank : (index === 0 ? prefixes.first : prefixes.rest) + line) + eol).join("");
}

const TAG_AFTER = /^[ \t]*<\/?(?:details|summary|aside)(?=[\s>/])/i;
/**
 * A unit's lines (render.mjs's units[ordinal], in `md`): { from (its first line's start), to (past its last line's
 * ending), shared (its first line starts with more than its containers' prefixes and its own indentation: a marker
 * of an item it is the first block of, say; or its last line goes on past it with a fold's tag, `正文</details>`: folds.mjs) }.
 */
export function unitLines(md, unit) {
  const from = lineStart(md, unit.start);
  const to = lineAfter(md, unit.end);
  const content = skipPrefix(md, from, unit.containers ?? []);
  const shared = !/^[ \t]*$/.test(md.slice(content, unit.start)) || (to > unit.end && TAG_AFTER.test(md.slice(unit.end, to)));
  return { from, to, shared };
}

/**
 * A list item's marker (`unit` an item of render.mjs's): { lead (spaces before it on its line, past the containers'
 * prefixes), marker ("-", "1." …), bullet, number, delimiter, start (its offset), spaces (after it), content (where
 * its words start), box ({ start: the [, char } of a task, or null) }. A box GFM reads (`[ ]`, `[x]`, `[X]`), or one of a
 * vault's task of a status of Obsidian's (`[/]`, `[?]`…), which only the view knows to be one (the parse's: obsidian-tasks.mjs):
 * the character render.mjs records on the item's unit (`box`), there in the file.
 */
export function itemMarker(md, unit) {
  const start = unit.start;
  const from = lineStart(md, start);
  const content0 = skipPrefix(md, from, unit.containers ?? []);
  const found = /^(?:([-+*])|(\d{1,9})([.)]))/.exec(md.slice(start, start + 11));
  const marker = found?.[0] ?? "-";
  let spaces = 0;
  while (md[start + marker.length + spaces] === " " || md[start + marker.length + spaces] === "\t") spaces++;
  const blank = isEnd(md[start + marker.length + spaces] ?? "\n") || start + marker.length + spaces >= md.length;
  if (blank) spaces = 0;
  const content = start + marker.length + spaces;
  const task = /^\[([ xX])\](?=[ \t]|$|\r|\n)/.exec(md.slice(content, content + 4)) ?? (typeof unit.box === "string" && md.slice(content, content + 3) === `[${unit.box}]` ? [null, unit.box] : null);
  return {
    lead: Math.max(0, start - content0),
    marker,
    bullet: found?.[1] ?? null,
    number: found?.[2] !== undefined ? Number(found[2]) : null,
    digits: found?.[2]?.length ?? 0,
    delimiter: found?.[3] ?? null,
    start,
    spaces,
    content,
    box: task ? { start: content, char: task[1] } : null,
  };
}

/**
 * A unit's lines without its containers' prefixes (the block's own indentation kept): what moves when the unit moves.
 * Null when its first line is shared with a container's marker.
 */
export function ownLines(md, unit) {
  const { from, to, shared } = unitLines(md, unit);
  if (shared) return null;
  return linesOf(md, from, to).map((line) => md.slice(skipPrefix(md, line.start, unit.containers ?? []), line.start + line.text.length));
}

/**
 * A list item's own lines, split into its marker and its body: { marker, spaces, first (the words on its marker's
 * line, the task box included), rest (its other lines with its content indentation taken off) }. Null when it cannot
 * be read so (a shared line).
 */
export function itemBody(md, unit) {
  const lines = ownLines(md, unit);
  if (!lines) return null;
  const info = itemMarker(md, unit);
  let stop = info.content;
  while (stop < md.length && !isEnd(md[stop])) stop++;
  const first = md.slice(info.content, stop);
  const indent = info.lead + info.marker.length + Math.max(1, info.spaces);
  const rest = lines.slice(1).map((line) => {
    let cut = 0;
    while (cut < indent && (line[cut] === " " || line[cut] === "\t")) cut++;
    return line.slice(cut);
  });
  return { marker: info.marker, spaces: info.spaces, first, rest, info };
}

/** Whether lines (a block's, generate's) open an HTML block: their first line starts with a tag (or a comment). */
export const opensHtml = (lines) => /^ {0,3}<(?:[a-zA-Z][a-zA-Z0-9-]*|\/[a-zA-Z]|!--)/.test(lines?.[0] ?? "");

/**
 * Whether the line at `at` (a line start) would go on an HTML block written right before it in `containers` (CommonMark: an
 * HTML block of kinds 6 and 7 ends at a blank line alone): a line of the same containers (every quote's `>`, every item's
 * indentation) that is not blank. A heading, a list, a rule or a fence right under a picture written as HTML would be
 * the HTML block's (md-blocks, 2026-12-13): the writer puts a blank line between them (put.mjs).
 */
export function goesOnHtml(md, at, containers = []) {
  if (at >= md.length) return false;
  let next = at;
  for (const container of containers) {
    if (container.type === "blockquote") {
      let spaces = 0;
      while (spaces < 3 && md[next + spaces] === " ") spaces++;
      if (md[next + spaces] !== ">") return false;
      next += spaces + 1;
      if (md[next] === " ") next++;
    } else {
      let spaces = 0;
      while (spaces < (container.indent ?? 0) && md[next] === " ") {
        next++;
        spaces++;
      }
      if (spaces < (container.indent ?? 0) && !/^[ \t]*(?:\r\n|\n|\r|$)/.test(md.slice(next, lineEnd(md, next)))) return false;
    }
  }
  return !/^[ \t]*(?:\r\n|\n|\r)?$/.test(md.slice(next, lineEnd(md, next)));
}

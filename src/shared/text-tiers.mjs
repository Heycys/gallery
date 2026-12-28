// The tiers of a plain text file (the plain text formats of the registry,
// src/formats/registry.mjs: text, json, yaml), in one place, so that what reads, shows, edits and writes such a file agrees: the
// page (src/server/folder-text.mjs, src/editor/page/text-view/), the write's checks (the registry's capabilities, the plans of
// src/formats/text/ and src/formats/json/, the DocumentService's version), the commands (src/cli/plain-docs.mjs) and the
// sidebar. MF-9 made three tiers at 2 MB and 20 MB; the size tiers of 2026-12-12, from measurements,
// moved them, every bound in decimal UTF-8 bytes, a file
// exactly at a bound staying in the lower tier:
//   up to TEXT_EDIT_LIMIT (20 MB)         the whole text read and edited (a .txt, .log, YAML; a JSON's text view), its page
//                                         carrying it up to TEXT_INLINE_LIMIT and fetching it past (text-read: one read gives the
//                                         text, its version, its hash and whether it edits); a JSON's tree edits up to
//                                         JSON_TREE_LIMIT (10 MB), past it the tree is built only when the reader asks, read only;
//                                         a line past TEXT_LONG_LINE (100,000 bytes) shows a JSON or YAML simplified (no syntax
//                                         colors, no wrapping), still edited; a line past TEXT_LINE_LIMIT (1,000,000 bytes) makes
//                                         the text read only: the limited tier, unless a JSON's tree edits it whole
//   up to TEXT_LIMITED_LIMIT (20 MB)      limited: read whole, shown read only, each line cut at TEXT_LINE_SHOWN characters (a
//                                         line too long, a text not UTF-8 or holding U+0000)
//   past it                               streamed: read only, a window of lines at a time
// Versions are kept of a text up to TEXT_HISTORY_LIMIT (2 MB: each version is the whole text, up to 80 of them, the history's
// own rule, src/editor/history.mjs), and 转换为 reads one up to TEXT_CONVERT_LIMIT (2 MB). Pure, the same on the server and in
// the pages.

/** Up to this many bytes a plain text file's text edits (a .txt, .log, YAML; a JSON's text view). */
export const TEXT_EDIT_LIMIT = 20_000_000;
/** Up to this many bytes a plain text file is read whole (edited or limited); past it streamed. */
export const TEXT_LIMITED_LIMIT = 20_000_000;
/** Up to this many bytes a JSON's tree edits; past it the tree is built when asked, read only. */
export const JSON_TREE_LIMIT = 10_000_000;
/** A JSON's or YAML's line longer than this many bytes: the text shown simplified (no syntax colors, no wrapping), still edited. */
export const TEXT_LONG_LINE = 100_000;
/** A line longer than this many bytes makes the text read only (the limited tier; a JSON's tree may still edit it). */
export const TEXT_LINE_LIMIT = 1_000_000;
/** Up to this many bytes a page carries its file's text in its markup; past it the page fetches it (text-read). */
export const TEXT_INLINE_LIMIT = 1_000_000;
/** Up to this many bytes versions of a plain text file are kept (历史版本); past it none. */
export const TEXT_HISTORY_LIMIT = 2_000_000;
/** Up to this many bytes a plain text file converts (转换为 reads the whole file); past it the sidebar lists it `large`. */
export const TEXT_CONVERT_LIMIT = 2_000_000;
/** Up to this many bytes a CSV converts into an Excel workbook (its other conversions: TEXT_CONVERT_LIMIT). */
export const SHEET_CONVERT_LIMIT = 20_000_000;
/** Up to this many bytes a plain text file is drawn as one page of its text where it has no editor (a <pre>: src/formats/text/index.mjs plainView); past it, a line saying it is large. */
export const TEXT_PAGE_LIMIT = 2_000_000;
/** A line is shown up to this many characters. */
export const TEXT_LINE_SHOWN = 10_000;

/**
 * What Gallery does with a plain text file of format `format` ("text", "json", "yaml"), `size` bytes, its longest line `longest`
 * bytes (unknown: 0), by size and lines alone (its encoding, a U+0000, a hard link take more away: folder-text.mjs whyOf):
 * { tier ("edit", "limited", "stream"), readWhole (the page holds its whole text, never cut: what a tree is built of and what a
 * write is of), editText (its text edits), buildTree (a JSON's tree can be built), editTree (a JSON's tree edits), simple (a line
 * past TEXT_LONG_LINE: a JSON's or YAML's text shown without syntax colors or wrapping), opens ("tree" or "text": a JSON's first
 * view) }. A line past TEXT_LINE_LIMIT takes the text to the limited tier, unless a JSON's tree edits the file (a minified JSON up
 * to 10 MB: the page holds its whole text for the tree, its text view read only).
 */
export function textAbilities(format, { size = 0, longest = 0 } = {}) {
  const json = format === "json";
  if (size > TEXT_LIMITED_LIMIT) return { tier: "stream", readWhole: false, editText: false, buildTree: false, editTree: false, simple: false, opens: "text" };
  const lineEdits = longest <= TEXT_LINE_LIMIT;
  const treeEdits = json && size <= JSON_TREE_LIMIT;
  const tier = lineEdits || treeEdits ? "edit" : "limited";
  return {
    tier,
    readWhole: tier === "edit",
    editText: lineEdits && size <= TEXT_EDIT_LIMIT,
    buildTree: json && tier === "edit",
    editTree: treeEdits,
    simple: !lineEdits || (format !== "text" && longest > TEXT_LONG_LINE),
    opens: treeEdits ? "tree" : "text",
  };
}

/** The tier of a plain text file of `size` bytes whose longest line is `longest` bytes (unknown: 0), of `format` (a .txt's by default): "edit", "limited" or "stream". */
export function textTier(size, { longest = 0, format = "text" } = {}) {
  return textAbilities(format, { size, longest }).tier;
}

/** The encodings a plain text file is shown as, the choices of its page's 切换编码 (the CSV's list: src/formats/csv/index.mjs ENCODINGS). */
export const TEXT_ENCODINGS = Object.freeze(["utf-8", "gb18030", "big5", "shift_jis", "utf-16le", "utf-16be", "windows-1252"]);
/** The cut lines of a text a page is told of at most (MF-9: the rest are cut as well, with no mark of their own). */
export const TEXT_CUTS_MOST = 20_000;

/** Text `text` with each line longer than TEXT_LINE_SHOWN characters cut there (an ellipsis after it); its line breaks kept as they are. */
export function shownLines(text) {
  const source = String(text ?? "");
  if (source.length <= TEXT_LINE_SHOWN) return source;
  return source.replace(/[^\r\n]+/g, (line) => {
    if (line.length <= TEXT_LINE_SHOWN) return line;
    // Never a pair of a character beyond the BMP cut in two.
    const end = /[\ud800-\udbff]/.test(line[TEXT_LINE_SHOWN - 1]) ? TEXT_LINE_SHOWN - 1 : TEXT_LINE_SHOWN;
    return `${line.slice(0, end)}…`;
  });
}

const BREAKS = /\r\n|\r|\n/g;
/**
 * Text `text` with each line longer than TEXT_LINE_SHOWN characters cut there, none of what was cut left in it (a page marks the
 * cut: MF-9's limited tier, a text read only, text-view/reading.mjs): { text, cuts ([[line from 0, units cut]], TEXT_CUTS_MOST of
 * them at most), cut (how many lines were cut) }. Line breaks of every kind kept as they are; never a pair of a character beyond the
 * BMP cut in two (the high half left out with it). Pure.
 */
export function cutLines(text) {
  const source = String(text ?? "");
  const cuts = [];
  if (source.length <= TEXT_LINE_SHOWN) return { text: source, cuts, cut: 0 };
  const parts = [];
  let cut = 0;
  let copied = 0; // the text up to here is in `parts` already
  let from = 0; // where the line going on starts
  let line = 0;
  BREAKS.lastIndex = 0;
  for (;;) {
    const match = BREAKS.exec(source);
    const end = match ? match.index : source.length;
    if (end - from > TEXT_LINE_SHOWN) {
      let stop = from + TEXT_LINE_SHOWN;
      if (source.charCodeAt(stop - 1) >= 0xd800 && source.charCodeAt(stop - 1) <= 0xdbff) stop--;
      parts.push(source.slice(copied, stop));
      copied = end;
      cut++;
      if (cuts.length < TEXT_CUTS_MOST) cuts.push([line, end - stop]);
    }
    if (!match) break;
    from = match.index + match[0].length;
    line++;
  }
  if (!cut) return { text: source, cuts, cut: 0 };
  parts.push(source.slice(copied));
  return { text: parts.join(""), cuts, cut };
}

import { t } from "./i18n/index.mjs";
import { textDoc } from "./text-lines.mjs";
import { TEXT_LINE_SHOWN } from "./text-tiers.mjs";

// A reference to lines of a file, as the reader copies it for an Agent (docs/folders.md "Copying a reference"): the file's path and
// the lines, a version of the file or a word that the lines are the editor's draft, the lines themselves fenced as code, and a note
// of the reader's under them. Pure: no clipboard, no page; the text page (src/editor/page/text-view/line-ref.mjs) reads its
// CodeMirror selection into it and writes the text, a Markdown file's annotations may make theirs of it alike. The lines are
// numbered by src/shared/text-lines.mjs's rule, CodeMirror's own: a text given as it is (no editor) is read by it (textDoc).
//
// A reference: {
//   path,      the file's path in its folder ("/" between the parts), or its whole path (`full`: the system's own way of writing it)
//   full,      whether `path` is the whole path
//   ranges,    [{ startLine, endLine, excerpt, cut }…] in the file's order: lines from 1; `excerpt` the words selected (null: the
//              place alone, no code); `cut` the lines among them the page shows cut, [[line, more]…] (`more` what was left out, or
//              null when not known)
//   language,  the fence's word (fenceTagOf)
//   version,   the first 8 of the hash of the file's bytes the lines are of (what gallery read, status and history --show call a
//              version), or null
//   draft,     null, "unsaved" (the editor holds words the file does not yet) or "conflict" (and a conflict waits): no version then
//   extra,     what the first line says after the lines (a JSON node's path: $.servers[0]), or null
//   note,      the reader's words under it, or ""
// }

/** Past this many lines, or REF_ASK_CHARS characters, a copy asks first (the whole of it, or the place alone): never cut silently. */
export const REF_ASK_LINES = 500;
export const REF_ASK_CHARS = 50_000;
/** The most lines of a file past 20 MB a reference carries with their code (more: the place alone). */
export const REF_STREAM_MOST = 2_000;
/** How many cut lines the note under a fence names, at most (more: their count). */
const CUT_NAMED_MOST = 5;

/**
 * Where a selection from `from` to `to` ends, for its lines: one that ends right after a line's ending (a triple click, Shift+↓) ends
 * on that line, at the end of its words (CodeMirror's `to - 1`), never on the next line's first character. `doc`: CodeMirror's Text, or
 * anything with its `lineAt(position)` ({ from, to, number, text }), whose line ending may be of two characters (textDoc's CRLF).
 */
export function selectionEnd(doc, from, to) {
  if (to <= from) return to;
  const line = doc.lineAt(to);
  return Math.max(from, line.from === to ? doc.lineAt(to - 1).to : Math.min(to, line.to));
}

/**
 * The ranges of a reference (above) of a selection's `ranges` (CodeMirror's SelectionRange, or { from, to }, or { anchor, head }) in
 * `doc` (CodeMirror's Text, or { lineAt(position), sliceString(from, to), line(number)? } alike: a stream page's own; or a string: a
 * text without its byte order mark, its ranges' offsets its own, text-lines.mjs textDoc). Each:
 *   - a backward one as its forward one;
 *   - one that ends right at a line's start (not where it began) ends on the line before, its words without that line's ending;
 *   - its first line's indentation taken in when nothing but spaces stands before it there (the lines' indentation kept as it is;
 *     words before it on its first line: as selected, no common indentation taken away);
 *   - an empty one (a caret alone): its whole line;
 *   - several: the empty ones dropped where one holds words, in the file's order;
 *   - nothing cut, however long.
 * `cutAt(line, text)`: what of line `line` (from 1) the page does not show (a number, null when it is cut by an unknown amount), or
 * undefined when it shows it whole.
 */
export function selectionRanges(doc, ranges, { cutAt = null } = {}) {
  if (typeof doc === "string") doc = textDoc(doc);
  const spans = [...ranges].map((range) => {
    const a = range.from ?? range.anchor ?? 0;
    const b = range.to ?? range.head ?? a;
    return [Math.min(a, b), Math.max(a, b)];
  });
  const filled = spans.filter(([from, to]) => to > from);
  const chosen = (filled.length ? filled : spans).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [];
  const seen = new Set();
  for (const [from, to] of chosen) {
    let start = from;
    let end = to;
    const first = doc.lineAt(from);
    if (from === to) {
      if (seen.has(first.number)) continue; // two carets on one line: the line once
      seen.add(first.number);
      start = first.from;
      end = first.to;
    } else {
      end = selectionEnd(doc, from, to);
      if (/^[ \t]*$/.test(doc.sliceString(first.from, from))) start = first.from;
    }
    const startLine = first.number;
    const endLine = doc.lineAt(end).number;
    const cut = [];
    if (cutAt) {
      for (let line = startLine; line <= endLine; line++) {
        const text = typeof doc.line === "function" ? doc.line(line).text : null;
        const more = cutAt(line, text);
        if (more !== undefined) cut.push([line, more]);
      }
    }
    out.push({ startLine, endLine, excerpt: doc.sliceString(start, end), cut });
  }
  return out;
}

/** The ranges `ranges` with their places alone (no code): what 只复制位置 copies. */
export const placesAlone = (ranges) => ranges.map((range) => ({ ...range, excerpt: null, cut: [] }));

/** How many lines and characters `ranges` carry: { lines, chars } (a range of the place alone counts its lines, no characters). */
export function rangesSize(ranges) {
  let lines = 0;
  let chars = 0;
  for (const range of ranges) {
    lines += range.endLine - range.startLine + 1;
    chars += range.excerpt?.length ?? 0;
  }
  return { lines, chars };
}

/** The backtick fence of code `text`: three, or one more than the longest run of backticks it holds. */
export function fenceOf(text) {
  let longest = 0;
  for (const run of String(text ?? "").match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return "`".repeat(Math.max(3, longest + 1));
}

// The fence words that are not the extension itself (the rest: the extension without its dot; none: "text").
const FENCE_BY_EXTENSION = Object.freeze({
  ".js": "js", ".mjs": "js", ".cjs": "js",
  ".ts": "ts", ".mts": "ts", ".cts": "ts",
  ".py": "python", ".pyw": "python",
  ".rb": "ruby", ".rake": "ruby", ".gemspec": "ruby",
  ".rs": "rust",
  ".kt": "kotlin", ".kts": "kotlin",
  ".cs": "csharp",
  ".h": "cpp", ".hpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".hh": "cpp", ".hxx": "cpp", ".cpp": "cpp",
  ".sh": "bash", ".bash": "bash",
  ".ps1": "powershell", ".psm1": "powershell", ".psd1": "powershell",
  ".pl": "perl", ".pm": "perl",
  ".gradle": "groovy", ".groovy": "groovy",
  ".ini": "ini", ".properties": "ini",
  ".md": "markdown", ".markdown": "markdown",
  ".htm": "html",
  ".yml": "yaml",
  ".txt": "text", ".log": "text",
  ".jsonl": "jsonl", ".ndjson": "jsonl",
  ".tex": "latex", ".ltx": "latex",
  ".sty": "tex", ".cls": "tex", ".dtx": "tex", ".ins": "tex",
  ".bib": "bibtex",
});
// Whole names (lower case), before any extension.
const FENCE_BY_NAME = Object.freeze({
  dockerfile: "dockerfile",
  makefile: "makefile",
  gemfile: "ruby",
  rakefile: "ruby",
  ".editorconfig": "ini",
  ".npmrc": "ini",
});

/** The word after a fence's backticks for a file named `name` (a path or a name): by its whole name, else its extension; "text" for none. */
export function fenceTagOf(name) {
  const leaf = (String(name ?? "").split(/[\\/]/).pop() ?? "").toLowerCase();
  if (Object.hasOwn(FENCE_BY_NAME, leaf)) return FENCE_BY_NAME[leaf];
  const dot = leaf.lastIndexOf(".");
  const extension = dot > 0 ? leaf.slice(dot) : "";
  if (!extension) return "text";
  if (Object.hasOwn(FENCE_BY_EXTENSION, extension)) return FENCE_BY_EXTENSION[extension];
  const bare = extension.slice(1);
  return /^[a-z0-9+#-]+$/.test(bare) ? bare : "text";
}

/** A count with its thousands parted (1,280), as the reference says it in either language. */
const counted = (count) => Number(count).toLocaleString("en-US");

/** The first line of range `range` of reference `ref`: its path and lines, then what it is of (a version, or the editor's draft). */
export function referenceHead(ref, range) {
  const lines = range.endLine > range.startLine ? `${range.startLine}-${range.endLine}` : `${range.startLine}`;
  const parts = [`${ref.path}:${lines}`];
  if (ref.extra) parts.push(ref.extra);
  if (ref.draft === "conflict") parts.push(t("编辑器草稿（有冲突没处理）"));
  else if (ref.draft) parts.push(t("编辑器草稿（还没保存）"));
  else if (ref.version) parts.push(t("版本 {0}", String(ref.version).slice(0, 8)));
  return parts.join(" · ");
}

// The line under a fence that says which of its lines are cut: at most CUT_NAMED_MOST named, the rest counted.
function cutSaid(cut) {
  const lines = cut.map(([line]) => line);
  if (lines.length > CUT_NAMED_MOST) return t("（第 {0} 等 {1} 行只复制了前 {2} 字）", lines.slice(0, CUT_NAMED_MOST).join(t("、")), counted(lines.length), TEXT_LINE_SHOWN);
  return t("（第 {0} 行只复制了前 {1} 字）", lines.join(t("、")), TEXT_LINE_SHOWN);
}

/**
 * The text of reference `ref` (above), in the UI's language: each range its first line and its words fenced (`language` after the
 * backticks, the fence longer than any run of backticks inside), a line under the fence naming its cut lines; a range of the place
 * alone its first line and a line saying no code came with it; ranges apart by an empty line; the reader's note last, once. Lines
 * end in "\n", none after the last.
 */
export function referenceText(ref) {
  const blocks = ref.ranges.map((range) => {
    const head = referenceHead(ref, range);
    if (range.excerpt === null || range.excerpt === undefined) return [head, t("（没带代码：选中了 {0} 行）", counted(range.endLine - range.startLine + 1))].join("\n");
    const fence = fenceOf(range.excerpt);
    const lines = [head, `${fence}${ref.language ?? "text"}`, range.excerpt, fence];
    if (range.cut?.length) lines.push(cutSaid(range.cut));
    return lines.join("\n");
  });
  const note = String(ref.note ?? "").replace(/\s+$/, "");
  return blocks.join("\n\n") + (note.trim() ? `\n${note}` : "");
}

/**
 * The ranges of whole lines of a text no editor holds (R3: the page of a file past 20 MB, src/editor/page/text-view/stream.mjs, which
 * holds a window of the file's lines at a time): `lines` the words of lines `first` on (from 1, the file's own numbers, never the
 * window's), in order, each a string or a stream window's { t, m } (`t` the words the page was given, `m` the characters it was not:
 * the line cut), one range of them all, its excerpt their words with "\n" between. A line is taken whole (the rows of such a page are
 * drawn and dropped as it scrolls: no column of theirs is sure), and its ending is the file's (a stream's index ends a line at LF, so a
 * CR alone in one stays in its words: no CodeMirror-like document is made of them, which would end a line there).
 */
export function linesRanges(lines, first) {
  const words = [];
  const cut = [];
  lines.forEach((line, at) => {
    const text = typeof line === "string" ? line : String(line?.t ?? "");
    words.push(text);
    const more = typeof line === "string" ? 0 : Number(line?.m) || 0;
    if (more > 0) cut.push([first + at, more]);
  });
  return [{ startLine: first, endLine: first + Math.max(0, lines.length - 1), excerpt: words.join("\n"), cut }];
}

// A key a path writes after a dot: a name as JavaScript's (no space, no punctuation, not starting with a digit).
const NAME_KEY = /^[A-Za-z_$][\w$]*$/u;
/**
 * The path of a JSON node as a reference says it after its lines (R3: a JSON's tree, `extra`): `steps` from the root, each an
 * object's key (a string) or an array's index (a number); `$` the root, `.name` a key that is a name, `["a b"]` any other (written as
 * JSON writes a string), `[0]` an index: `$.servers[0].port`, `$["a b"].ok`.
 */
export function jsonPathSaid(steps) {
  let said = "$";
  for (const step of steps) said += typeof step === "number" ? `[${step}]` : NAME_KEY.test(step) ? `.${step}` : `[${JSON.stringify(step)}]`;
  return said;
}

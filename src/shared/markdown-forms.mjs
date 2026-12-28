import { CALLOUT_TYPES } from "./components/markdown.mjs";

// The spellings other tools have of a callout and of a fold between two lines of colons (0.5.5: the containers of VitePress, Docusaurus,
// Astro, HackMD, Yuque and markdown-it's plugins, which Agents write too):
//
//     ::: tip 标题          :::note[标题]          ::: details 标题 {open}          :::spoiler 标题 {state="open"}
//     正文                  正文                   正文                             正文
//     :::                   :::                    :::                              :::
//
// What one line of colons says is read here (colonLine); which opening a closing goes with, and where they stand, by the scan of folds
// (markdown-folds.mjs `boxes`), as both have to be found in one pass: a fold in a container, a container in a fold. Read are the names of a
// closed list alone (Obsidian's types of callout and their other names, `details` and `spoiler` a fold), each with its closing: any other word
// after the colons (`::: code-group`, `::: raw`, `:::{note}`, `::: {.class}`) is a container of its own tool's, shown as the words it is.
//
// And of a callout and a fold whose blocks stand four columns in (Python-Markdown's and PyMdown's, MkDocs's: markLine), with no closing:
//
//     !!! note "标题"            ??? note "标题"            ???+ note "标题"
//         正文                      正文 (folded)             正文 (open)
//
// Any English word is a type there, as it is for those tools: what stands four columns in under it is what tells such a line from words.

// And of a callout with a title in a quote (Obsidian's, which others write in any Markdown file): `> [!info]- 标题`, CALLOUT_LINE and TITLED_LINE.

const FOLDS = new Set(["details", "spoiler"]);
// (`tips`: Yuque's own word for its callout, which no other tool has.)
const NAMES = new Map([...CALLOUT_TYPES.flat(), ...FOLDS].map((name) => [name, name])).set("tips", "tip");

/** Whether a container (`says`, colonLine's or markLine's of its opening) is a fold; else it is a callout. */
export const foldsBox = (says) => (says.form === "indent" ? says.mark[0] === "?" : FOLDS.has(says.name));

const isSpace = (ch) => ch === " " || ch === "\t";

// The attributes after a name or a title, `{…}` at the line's end: a class, an id, a name and its value, `open`. Any other braces are words
// (`::: tip 用 {name} 占位`), and so are those that give a title (`{title="…"}`): nothing the author would want read is hidden.
const BRACES = /\{([^{}\r\n]*)\}$/;
const OPENED = /^\s*(?:open(?:=|$)|state=(["']?)open\1$)/i;
const PART = /^\s*(?:[.#][^\s{}"'=.#]+|open(?![^\s])|(?!(?:title|label|summary)\s*=)[A-Za-z_:][\w:.-]*=(?:"[^"]*"|'[^']*'|[^\s"'{}]+))(?=\s|[.#]|$)/i;
function bracesAt(text) {
  const found = BRACES.exec(text);
  if (!found || text[found.index - 1] === "\\") return null;
  let rest = found[1];
  let openAt = null;
  while (rest.trim()) {
    const part = PART.exec(rest);
    if (!part) return null;
    const from = found.index + 1 + found[1].length - rest.length;
    if (OPENED.test(part[0])) openAt ??= [from + /^\s*/.exec(part[0])[0].length, from + part[0].length];
    rest = rest.slice(part[0].length);
  }
  return { at: found.index, openAt };
}

// Where the `[` at `at` of `text` closes, those in it paired and a backslash's character no bracket, or -1.
function closingBracket(text, at) {
  let depth = 0;
  for (let next = at; next < text.length; next++) {
    if (text[next] === "\\") next++;
    else if (text[next] === "[") depth++;
    else if (text[next] === "]" && --depth === 0) return next;
  }
  return -1;
}

/**
 * What a line (`text`, from its first colon to its line's end) of three colons or more says, or null for a line that starts with fewer:
 * { kind: "close", colons, end }: colons alone, a container's end;
 * { kind: "alone" }: a line that opens nothing (`:::image source="a.png":::`, `:::row-end:::`, `::: moniker-end`);
 * { kind: "open", colons, end, name (the name read, small letters, one of the closed list; null for any other word), word, nameAt, title
 *   ([start, end) of its words; empty where there is a place for them and no word, `:::tip[]`; null for none), brackets (its title in
 *   `[…]`), titleAt (where one given goes), braces ([start, end) of its `{…}`, or null), open (they open a fold), openAt (where they say so, or null) }.
 * Every place is one in `text`; `end` where its last character is (the spaces after it left out).
 */
export function colonLine(text) {
  const lead = /^(:{3,})[ \t]*/.exec(text);
  if (!lead) return null;
  const colons = lead[1].length;
  const end = text.trimEnd().length;
  const from = lead[0].length;
  if (from >= end) return { kind: "close", colons, end: colons };
  const line = text.slice(0, end);
  if (line.endsWith(":::")) return { kind: "alone" };
  const word = /^\p{L}[\p{L}\p{N}_-]*/u.exec(line.slice(from))?.[0] ?? "";
  if (/-end$/i.test(word)) return { kind: "alone" };
  const past = from + word.length;
  const unknown = { kind: "open", colons, end, name: null, word: word || line.slice(from).split(/\s/)[0], nameAt: [from, past], title: null, brackets: false, titleAt: past, braces: null, open: false, openAt: null };
  const name = NAMES.get(word.toLowerCase()) ?? null;
  if (!name) return unknown;
  const braces = bracesAt(line);
  const known = { ...unknown, name, word, braces: braces ? [braces.at, end] : null, open: Boolean(braces?.openAt), openAt: braces?.openAt ?? null };
  if (line[past] === "[") {
    const close = closingBracket(line, past);
    if (close < 0 || line.slice(close + 1, braces?.at ?? end).trim()) return unknown;
    const [, lead, words] = /^([ \t]*)(.*?)[ \t]*$/.exec(line.slice(past + 1, close));
    return { ...known, title: words ? [past + 1 + lead.length, past + 1 + lead.length + words.length] : [past + 1, past + 1], brackets: true };
  }
  const stop = braces?.at ?? text.length; // (the spaces after a name of no title are looked at: below)
  if (past < end && !isSpace(line[past]) && past !== stop) return unknown;
  let start = past;
  while (start < stop && isSpace(text[start])) start++;
  let last = stop;
  while (last > start && /\s/.test(text[last - 1])) last--;
  if (start < last) return { ...known, title: [start, last] };
  // A title whose words were all taken out (put.mjs): the one space before it left at the line's end, or the one on either side of it.
  const gap = text.slice(past, stop).replace(/[\r\n]+$/, "");
  return gap === (braces ? "  " : " ") ? { ...known, title: [past + 1, past + 1] } : known;
}

// Where such a one stands and whether its lines are numbered, said after its type by MkDocs' words for it: all there is after it, or before other words
// (`end` after `inline` alone there: `!!! note end of story` has it in its title).
const LOOKS = /^(?:(?:inline|end|annotate)(?:[ \t]+|$))*$/;
const LOOKS_AHEAD = /^(?:(?:inline(?:[ \t]+end)?|annotate)[ \t]+)+/;

/**
 * What a line (`text`, from its first character that is no space to its line's end) that opens a callout or a fold written by its
 * indentation says, or null for any other: its mark (`!!!`, a callout; `???`, a fold; `???+`, one open), a space, its type (an English word; a
 * fold's may be left out), and its title in double quotes or none. English words between the two are kept and shown nowhere (`inline end`, a class of
 * the site's own), as those tools do. Where the quotes were forgotten (`!!! tip Use this command`), what follows the type is the title, those tools' own
 * words (LOOKS) aside: no word of the author's is hidden. So is a fold's first word there that is no type's name (`??? How do I install it`).
 * colonLine's fields, with { form: "indent", mark }: `brackets` whether it has a title's quotes (`""` too), `title` the words in them, or those of one
 * of none. Whether its body is under it is the scan's to find.
 */
export function markLine(text) {
  const lead = /^(!!!|\?\?\?\+?)[ \t]+(?=["A-Za-z])/.exec(text);
  if (!lead) return null;
  const end = text.trimEnd().length;
  const from = lead[0].length;
  const past = (at) => {
    while (at < end && isSpace(text[at])) at++;
    return at;
  };
  const words = /^[A-Za-z][\w-]*(?:[ \t]+[A-Za-z][\w-]*)*/.exec(text.slice(from, end))?.[0] ?? "";
  let word = /^[\w-]*/.exec(words)[0];
  let titleAt = from + words.length;
  let title = null;
  let brackets = false;
  const at = past(titleAt);
  if (text[at] === '"' && at < end - 1 && text[end - 1] === '"' && (words ? at > titleAt : lead[1] !== "!!!")) {
    let last = end - 1;
    while (last > at + 1 && isSpace(text[last - 1])) last--;
    title = [Math.min(past(at + 1), last), last];
    brackets = true;
  } else if (at < end || !LOOKS.test(words.slice(word.length).trimStart())) {
    let start = from + word.length;
    if (!word || !isSpace(text[start])) return null;
    start = past(start);
    start += LOOKS_AHEAD.exec(text.slice(start, end))?.[0].length ?? 0;
    if (text[start] === '"') return null; // (quotes not closed, or words after them: no one's spelling)
    if (lead[1] !== "!!!" && !NAMES.has(word.toLowerCase())) [word, start] = ["", from];
    title = [start, end];
    titleAt = start;
  }
  return { kind: "open", form: "indent", mark: lead[1], colons: 0, end, name: word.toLowerCase(), word, nameAt: [from, from + word.length], title, brackets, titleAt, braces: null, open: lead[1] === "???+", openAt: lead[1] === "???+" ? [3, 4] : null };
}

/** Whether a word is a type of callout by one of its names (`note`, `faq`): markLine takes any. */
export const isBoxName = (word) => NAMES.has(word.toLowerCase());

/** What a line opens as a container of either spelling (colonLine's, markLine's), or null. */
export function openingLine(text) {
  const says = colonLine(text) ?? markLine(text);
  return says?.kind === "open" && says.name !== null ? says : null;
}

// Whether Markdown text has a container's opening at all, wherever on a line it stands (the scan looks at that): a text of none is
// not looked into.
/** Whether Markdown text may hold an opening by its indentation (markLine). */
export const mayHoldMarks = (md) => (md.includes("!!!") || md.includes("???")) && /(?:!!!|\?\?\?\+?)[ \t]+["A-Za-z]/.test(md);
const OPENS = new RegExp(`:+[ \\t]*(?:(?:${[...NAMES.keys()].join("|")})(?![\\p{L}\\p{N}_-]))?`, "iuy");
export function mayHoldBoxes(md) {
  for (let at = md.indexOf(":::"); at !== -1; at = md.indexOf(":::", OPENS.lastIndex)) {
    OPENS.lastIndex = at;
    if (/[^: \t]$/.test(OPENS.exec(md)[0])) return true;
  }
  return mayHoldMarks(md);
}

/** The first line of a callout with a title in a quote, as a vault has them: [, what its brackets hold (calloutType), its fold sign], or null. */
export const CALLOUT_LINE = /^\[!([^\][\r\n]+)\]([+-]?)(?=[ \t]|$)/;
/** The same out of a vault: brackets that hold a type's name alone (src/formats/markdown/render.mjs says why). */
export const TITLED_LINE = /^\[!(\p{L}[\p{L}\p{N}_-]*(?:\|[^\][\r\n]*)?)\]([+-]?)(?=[ \t]|$)/u;
// A callout's brackets read (CALLOUT_LINE's first group, `inside`; `at` where it starts in the text): { type (its type as
// Obsidian names it: the words before a `|`, their spaces at the ends taken off, small letters, each run of spaces inside a
// `-`: `[! bad]` bad, `[!My Type]` my-type), word (those words as the file writes them), typeAt ([start, end) of them in
// the file; of the spaces alone for the empty type, so that a type given takes their place), meta (what follows the `|`,
// as written; null with none) }.
export const calloutType = (inside, at) => {
  const bar = inside.indexOf("|");
  const typed = bar < 0 ? inside : inside.slice(0, bar);
  const word = typed.trim();
  const lead = word ? typed.length - typed.trimStart().length : 0;
  const typeAt = word ? [at + lead, at + lead + word.length] : [at, at + typed.length];
  return { type: word.toLowerCase().replace(/\s+/g, "-"), word, typeAt, meta: bar < 0 ? null : inside.slice(bar + 1) };
};

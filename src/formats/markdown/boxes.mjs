import { CALLOUT_KIND, isCalloutKind } from "../../shared/components/callout.mjs";
import { CALLOUT } from "../../shared/components/markdown.mjs";
import { foldsBox, openingLine } from "./folds.mjs";

// How put.mjs and blocks.mjs write a container between two lines of colons (`::: tip 标题`, its blocks, `:::`: src/shared/markdown-forms.mjs) in
// the spelling its file has it in: of its opening line only the word of its type, the words of its title and its `open` change, each where
// it stands; its blocks are written as any beside it are (it gives them no prefix); its closing line never changes. A container is never
// made so by Gallery: a new callout is `> [!NOTE]`, a new fold `<details>`. One written by its indentation (`!!! note "标题"`, `??? note`: `says.form`) is
// a container of the same kind here: its blocks under those columns, no closing line, its title between its quotes, its `open` a `+` after its mark.

const attr = (entry, name) => entry?.scan.node.attrs?.find((each) => each.name === name)?.value;

/** Whether a unit of the view (render.mjs) is a container between two lines of colons, or one written by its indentation. */
export const isBox = (unit) => unit?.type === "wrap" && unit.wrap?.tag === "box";
/** How many columns the blocks of such a container are written in by (0 between two lines of colons, which close it). */
export const indentOf = (unit) => (unit.wrap.says.form === "indent" ? unit.wrap.says.indent : 0);
/** Where what an opening line says of its container starts: all of it that an edit changes. */
export const headAt = (says) => (says.form === "indent" ? says.at : says.nameAt[0]);

// The name of the type a unit of the engine's result shows (`entry`), or null for none.
const nameOf = (entry) => (entry.tag === "div" ? attr(entry, CALLOUT_KIND) : attr(entry, CALLOUT))?.toLowerCase() ?? null;

/** A container's own markup (diff.mjs shell) without the name its title row shows while empty, which its type alone says (verify.mjs DERIVED). */
export const markupOf = (entry) => entry.shell.replace(/ data-md-default="(?:[^"\\]|\\.)*"/, "");

/**
 * Whether what a container of colons (`unit` the view's) shows in the engine's result (`now`, `was` before it) can be said on its opening line:
 * the same block, its type another of those names, or its `open` given or taken off. Not a callout of no type (无类型), one of a type or
 * a mark no such line has: those are written anew as Gallery writes them. Nor one written by its indentation that holds no block any more, as
 * its opening alone is words.
 */
export function boxSays(unit, was, now) {
  if (was.tag !== now.tag || (indentOf(unit) && was.children.length && !now.children.length)) return false;
  const bare = (entry) => markupOf(entry).replace(new RegExp(` (?:open|${CALLOUT_KIND}|${CALLOUT})="[^"]*"`), "");
  if (bare(was) !== bare(now)) return false;
  if (now.tag === "details") return true;
  const name = nameOf(now);
  if (now.tag === "div" && !isCalloutKind(name)) return false;
  const says = name ? openingLine(`${indentOf(unit) ? "!!!" : ":::"} ${name}`) : null;
  return says?.name === name && !foldsBox(says);
}

// The word of a type in the case its opening had it in.
function wordAs(word, name) {
  if (word === word.toLowerCase()) return name;
  return word === word.toUpperCase() ? name.toUpperCase() : name[0].toUpperCase() + name.slice(1);
}

/**
 * What changes on a container's opening line of `md` (`says`: folds.mjs settle's, its places in `md`; `lineEnd` where that line ends) for
 * it to say what the engine's result shows (`now`; `was` the view's): [{ start, end, text }] in the line's order. `title`: its words as
 * they are written there, "" for none of them left; undefined where they are as they were, null where its caller writes them. `vault`: a callout is one with a title
 * row whatever its opening says; elsewhere one of GitHub's five without a place for a title is Gallery's callout, which has no such row:
 * the place is kept (`[]`, a space at the line's end) where such a title has no word.
 */
export function headChanges(md, says, { was, now, title, lineEnd, vault }) {
  const changes = [];
  const [from, to] = says.nameAt;
  const folds = foldsBox(says);
  const name = folds ? says.name : nameOf(now);
  const retyped = !folds && name !== nameOf(was);
  if (retyped) changes.push({ start: from, end: to, text: wordAs(says.word, name) });
  const row = now.tag === "blockquote" && !vault && isCalloutKind(name); // (a title row its type alone would not give it)
  const empty = says.title === null || says.title[0] === says.title[1];
  const past = says.braces?.[0] ?? lineEnd;
  if (says.form === "indent") {
    // (Its quotes stay with a title of no words: `""` is how such a one says that. One written without them gets them with its first change.)
    const quote = says.title && !says.brackets ? '"' : "";
    if (title || (title === "" && !empty)) changes.push(says.title ? { start: says.title[0], end: says.title[1], text: quote + title + quote } : { start: says.titleAt, end: says.titleAt, text: intoEmpty(md, says, title) });
    else if (title === null && quote) changes.push({ start: says.title[0], end: says.title[0], text: quote, rank: 0 }, { start: says.title[1], end: says.title[1], text: quote, rank: 2 });
    else if (title === undefined && retyped && row && says.title === null) changes.push({ start: says.titleAt, end: says.titleAt, text: ' ""' });
  } else if (title) {
    if (!empty || says.brackets) changes.push({ start: says.title[0], end: says.title[1], text: title });
    else changes.push({ start: says.title?.[0] ?? to, end: says.title?.[1] ?? to, text: intoEmpty(md, says, title) });
  } else if ((title === "" && !empty) || (title === undefined && empty && retyped)) {
    if (says.brackets) {
      if (!empty) changes.push({ start: says.title[0], end: says.title[1], text: "" });
    } else if (row && says.title === null && !spaced(md, says)) changes.push({ start: to, end: to, text: "[]" });
    else if (title === "" || row !== (says.title !== null)) changes.push({ start: to, end: past, text: row ? (says.braces ? "  " : " ") : says.braces ? " " : "" }); // (what the row needs, no more)
  }
  const opened = now.tag === "details" && attr(now, "open") !== undefined;
  if (folds && opened !== says.open) {
    if (says.form === "indent") changes.unshift({ start: says.at + 3, end: opened ? says.at + 3 : says.at + 4, text: opened ? "+" : "" });
    else changes.push(...openChange(md, says, opened));
  }
  return changes;
}

// Whether a container's opening is written with a space after its colons (`::: tip 标题`, VitePress's), its title so after its name.
const spaced = (md, says) => /[ \t]/.test(md[says.nameAt[0] - 1] ?? "");

/**
 * A title's words (`title`) as they are put in on an opening line that has none, at its place for them (`says.title`, else right after its
 * name): in brackets where its name follows its colons at once (`:::note[标题]`, Docusaurus's and Astro's), after a space where it does not,
 * and in a fold (`:::details 标题`, `:::spoiler 标题`: no tool has those in brackets alone); in double quotes on a line whose container is written by its
 * indentation (those tools read a title to its line's last quote: one among its words stays one).
 */
export function intoEmpty(md, says, title) {
  if (says.title !== null) return title;
  if (says.form === "indent") return ` "${title}"`;
  if (!spaced(md, says) && !foldsBox(says)) return `[${title}]`;
  return ` ${title}${says.braces?.[0] === says.nameAt[1] ? " " : ""}`;
}

// `open` said on a fold's opening line, in its `{…}` (`{open}`, a spoiler's `{state="open"}`), or taken off it, the braces with it where
// they hold nothing else.
function openChange(md, says, opened) {
  const { braces, openAt } = says;
  if (opened) {
    const word = says.name === "spoiler" ? 'state="open"' : "open";
    return [braces ? { start: braces[1] - 1, end: braces[1] - 1, text: `${/[{\s]$/.test(md.slice(braces[0], braces[1] - 1)) ? "" : " "}${word}` } : { start: says.end, end: says.end, text: ` {${word}}` }];
  }
  if (!openAt) return [];
  let [start, end] = openAt;
  if (!(md.slice(braces[0] + 1, start) + md.slice(end, braces[1] - 1)).trim()) {
    [start, end] = braces;
    while (/[ \t]/.test(md[start - 1])) start--;
  } else if (/[ \t]/.test(md[start - 1])) while (/[ \t]/.test(md[start - 1])) start--;
  else while (/[ \t]/.test(md[end])) end++;
  return [{ start, end, text: "" }];
}

// A wikilink's inside, read and written (Obsidian's [[target#heading|alias]] and ![[…]], a folder's dialect of `wikilinks`:
// docs/folders.md "The dialect"). One rule for the view that reads one (src/formats/markdown/render.mjs), the writer that writes
// one the page made (src/formats/markdown/words.mjs newAtom), the commit's check of the page's markup
// (src/editor/components/markdown/index.mjs) and the server that makes it (src/server/subpage-link.mjs wikiAtom), so that what is
// written reads back as what the page showed. Pure.

/** A wikilink's inside read: { target (its path, no heading), heading, alias }. */
export function wikiParts(inner) {
  const bar = inner.indexOf("|");
  const link = (bar < 0 ? inner : inner.slice(0, bar)).trim();
  const alias = bar < 0 ? "" : inner.slice(bar + 1).trim();
  const hash = link.indexOf("#");
  return { target: (hash < 0 ? link : link.slice(0, hash)).trim(), heading: hash < 0 ? "" : link.slice(hash + 1).trim(), alias };
}

// What a wikilink shows: its alias, else its target as written (an extension too) and each heading after a " > ", as Obsidian's
// reading view shows one (1.13.7's: [[A#B]] "A > B", [[A#B#C]] "A > B > C", [[A#^id]] "A > ^id", [[#B]] "B", [[A.md]] "A.md").
export const wikiLabel = ({ target, heading, alias }) => alias || [target, ...heading.split("#").map((part) => part.trim())].filter(Boolean).join(" > ");

// A wikilink's inside that is none: nothing but spaces before its first `|` ([[ ]], [[ |x]]: words, as Obsidian reads them).
export const noTarget = (inside) => inside.split("|")[0].trim() === "";

// What the view reads a wikilink of (render.mjs WIKILINK: no bracket, no line break between [[ and ]]): an address (what its atom
// names, data-md-href: the target and its heading, no alias) holds no bar either, its words may (an alias of a bar, [[a|b|c]] "b|c").
const NOT_IN_ADDRESS = /[[\]|\r\n]/;
const NOT_IN_WORDS = /[[\]\r\n]/;

/**
 * The source of a wikilink the page made (052-wiki-write: the "@" and "[[" menu, the "/" menu's 子页面): `href` what its atom names
 * (data-md-href), `words` what it shows (null: what the view shows of `href` alone). `[[href]]` where the words are those (`aliased`
 * true: `[[href|words]]` all the same, an alias that says what the view would), else `[[href|words]]`; with `embed` a `!` before it;
 * in a table's cell (`cell`) each `|` written `\|`, as the view reads one there. Null where no wikilink reads back so: an address
 * empty, of spaces at an end, a bracket, a bar or a line break, or one the view shows nothing of (`#`); words empty, of spaces at an
 * end, a bracket or a line break. (Whether the view reads it so where it is written, beside what, the check of the write says:
 * src/formats/markdown/verify.mjs.)
 */
export function wikiSource({ href, words = null, embed = false, cell = false, aliased = false }) {
  if (typeof href !== "string" || !href || href.trim() !== href || NOT_IN_ADDRESS.test(href)) return null;
  const shown = wikiLabel(wikiParts(href));
  if (!shown) return null;
  const said = words ?? shown;
  if (typeof said !== "string" || !said || said.trim() !== said || NOT_IN_WORDS.test(said)) return null;
  const source = `${embed ? "!" : ""}[[${said === shown && !aliased ? href : `${href}|${said}`}]]`;
  return cell ? source.replaceAll("|", "\\|") : source;
}

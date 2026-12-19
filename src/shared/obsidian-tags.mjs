// Obsidian's #tag (the alignment's S6, rows D4, D5, D13; docs/folders.md "Obsidian's tags"), as its reading view was seen to read
// one (1.13.7's corpus, `Probe Inlines.md` lines 10–12, and Scoria's notes of 1.14.4): a `#` that starts a line or a run of words
// (right after another inline construct: `**b**#t`, `` `x`#t ``, `[[l]]#t`, a tag: `#a#b` is two), or follows white space, not
// one after a letter, a digit, `(`, `-`, `+`, `.`, `^` or any other character of the words (`x#no`, `(#p)`, `.#e`); its name
// runs to white space or to an ASCII punctuation character but `_`, `-` and `/` (`#a.b` is `#a`, `#a/b/c`, `#a//`, `#-a`
// whole), any other character, emoji and Chinese ones too, part of it, but general punctuation (U+2000–U+206F, U+2E00–U+2E7F:
// dashes, curly quotes, …, zero-width spaces); a name of ASCII digits alone (`#123`) none, one with any other character
// (`#1a`, `#123😀`) one. Shared: the Markdown view finds them (src/formats/markdown/render.mjs, by way of obsidian-marks.mjs),
// its writer keeps a typed one as typed (escape.mjs), and the edit engine's check lets the page send one the view made
// (src/editor/components/markdown/index.mjs `atoms`). The characters a name stops at:
export const TAG_STOP = /[\s!"#$%&'()*+,.:;<=>?@[\\\]^`{|}~\u2000-\u206f\u2e00-\u2e7f]/;

/**
 * The #tags of a text node's words `value`: [{ from, to }] in it, `#` and name. `starts`: the indices more than its start
 * and white space where a run of words begins (the end of a wikilink or another atom the view cut from them).
 */
export function tagsOf(value, starts = []) {
  const found = [];
  if (!value.includes("#")) return found;
  let after = -1; // the end of the tag before, where another may begin
  for (let at = value.indexOf("#"); at >= 0; at = value.indexOf("#", at + 1)) {
    if (!(at === 0 || at === after || /\s/.test(value[at - 1]) || starts.includes(at))) continue;
    let end = at + 1;
    while (end < value.length && !TAG_STOP.test(value[end])) end++;
    if (end === at + 1 || /^[0-9]+$/.test(value.slice(at + 1, end))) continue;
    found.push({ from: at, to: end });
    after = end;
    at = end - 1;
  }
  return found;
}

/** Whether `text` is one #tag whole, its `#` and its name and nothing else. */
export const wholeTag = (text) => typeof text === "string" && tagsOf(text).some((found) => found.from === 0 && found.to === text.length);

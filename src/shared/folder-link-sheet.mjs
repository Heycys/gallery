// The sheet of a vault's page that draws its links that lead to nothing (docs/folders.md "Links", "Their looks": Obsidian's
// unresolved links at 70%, the kit's styles/obsidian.css reading the two properties it sets), one text whoever writes it: the
// folder's runtime as it serves the page (server/folder-links.mjs missingLinks, in a <style data-doc-dev data-ge-folder-links> of
// its head: drawn so from the first paint) and the page for the links it comes to have (editor/page/folder-links.mjs
// paintFolderLinks), so that the page's own text of what the server drew is the server's, byte for byte, and nothing is drawn
// again. Never saved: a sheet of the page's (data-doc-dev), no attribute of a link.

/** `value` as a CSS string in double quotes (its quote, its backslash, a line's end, "<" and controls escaped by number). */
export const cssString = (value) => `"${String(value).replace(/[\\"<\u0000-\u001f\u007f]/g, (character) => (character === "\\" || character === '"' ? `\\${character}` : `\\${character.codePointAt(0).toString(16)} `))}"`;

/**
 * The sheet's text for the links that lead to nothing, `missing`: { wiki: [what stands between [[ and ]] of a wikilink or an embed,
 * its atom's data-md-href], href: [a Markdown link's address as its href writes it] }, in that order; "" for none.
 */
export function unresolvedSheet({ wiki = [], href = [] } = {}) {
  const rules = [...wiki.map((value) => `main [data-md-href=${cssString(value)}]`), ...href.map((value) => `main a[href=${cssString(value)}]`)];
  return rules.length ? `${rules.join(",\n")} { --doc-ob-link-opacity: var(--doc-ob-unresolved-opacity); --doc-ob-link-line: var(--doc-ob-unresolved-line); }` : "";
}

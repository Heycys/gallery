// The blocks an Obsidian vault's note names by a block id (`^id`), as a link `[[笔记#^id]]` finds one (Obsidian alignment S9,
// E9; docs/folders.md "Links"): read off a Markdown view (render.mjs renderView: its units, its text blocks' source ranges and
// its `md`), the light one the worker answers too (bounded-jobs.mjs lightView: no trees), never the file written. The rules are
// Obsidian's (the block reference probe of Obsidian 1.14.4, where it writes an id of each kind of block, read the other way; the
// OFM specification's block identifiers):
//   - a marker is `^` and letters, digits or `-` at the end of a paragraph's last line, at the start of the line or after a space
//     or a tab (spaces and tabs after it allowed); none in a heading, a table, code;
//   - a paragraph whose words go on before it is named by it (`带块 id 的段落。 ^para1`; `一段\n^abc` too);
//   - a paragraph of the marker alone names the block before it at its level (a heading, a table, code, a formula, a list, a
//     paragraph: `## H\n\n^id`), the page's big title when that is the heading before it (the page's top), nothing when there is
//     none (ordinary words);
//   - a list item's paragraph names its item (`- 项 ^id`; its sub-items with it, they are the item's);
//   - anything in a quote or a callout names the outermost quote around it (Obsidian links no part of one), a marker at the end
//     of a callout's title line its callout;
//   - one id written twice: the first in the file's order.
// Pure.

const MARKER = /(?:^|[ \t])\^([A-Za-z0-9-]+)[ \t]*$/;
const ALONE = /^[ \t]*\^([A-Za-z0-9-]+)[ \t]*$/;
/** What a block id is (the part after `^`): letters, digits and `-`. */
export const BLOCK_ID = /^[A-Za-z0-9-]+$/;
const lastLine = (text) => text.slice(Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r")) + 1);

/**
 * The block ids of a Markdown view `view` ({ units, blocks, md, title }, the light view too): [{ id, block, at }] in the file's
 * order, each id once (its first), `block` the unit's id it names ("top": the page's big title), `at` where its marker ends in
 * `md`. A view of no units (a file too costly to read) has none.
 */
export function blockIdsOf(view) {
  const units = Array.isArray(view?.units) ? view.units : null;
  const md = typeof view?.md === "string" ? view.md : null;
  if (!units || md === null) return [];
  // The source range of the words a unit holds itself (a list item's first paragraph, a callout's title), from its text block.
  const own = new Map();
  for (const block of view.blocks ?? []) {
    if (block.kind === "text" && block.unit !== null && block.unit !== undefined && !own.has(block.unit) && block.start >= 0 && block.stop >= block.start) own.set(block.unit, [block.start, block.stop]);
  }
  // A unit's parent as its siblings go: a definition of the footnotes' area stands at the top level, where the file writes it.
  const parentOf = (ordinal) => {
    const parent = units[ordinal].parent ?? null;
    return parent !== null && units[parent]?.type === "footnotes" ? null : parent;
  };
  // The unit before `ordinal` at its level (the one of the same parent that starts last before it), or null.
  const before = (ordinal) => {
    const parent = parentOf(ordinal);
    let found = null;
    units.forEach((each, index) => {
      if (index === ordinal || each.type === "footnotes" || parentOf(index) !== parent || each.start >= units[ordinal].start) return;
      if (found === null || each.start > units[found].start) found = index;
    });
    return found;
  };
  // What a block names once climbed: the outermost quote (a callout too) around it, else a list item's paragraph's item.
  const climbed = (ordinal) => {
    let outer = null;
    for (let at = ordinal; at !== null && at !== undefined; at = units[at].parent ?? null) if (units[at].type === "blockquote") outer = at;
    if (outer !== null) return outer;
    const parent = units[ordinal].parent ?? null;
    return units[ordinal].type === "paragraph" && parent !== null && units[parent]?.type === "listItem" ? parent : ordinal;
  };
  const found = [];
  units.forEach((unit, ordinal) => {
    let range = null;
    if (unit.type === "paragraph") range = [unit.start, unit.end];
    else if (unit.type === "listItem" || (unit.type === "blockquote" && Array.isArray(unit.title))) range = own.get(ordinal) ?? null;
    if (!range || range[1] <= range[0]) return;
    const text = md.slice(range[0], range[1]);
    const marker = MARKER.exec(lastLine(text));
    if (!marker) return;
    let named = ordinal;
    if (unit.type === "paragraph" && ALONE.test(text)) {
      const previous = before(ordinal);
      const parent = parentOf(ordinal);
      if (previous !== null) named = previous;
      else if (parent !== null && (units[parent].type === "listItem" || units[parent].type === "blockquote")) named = parent; // its item's own words, its quote's title
      else if (parent === null && view.title?.source === "heading" && view.title.end <= unit.start) named = "top";
      else return; // nothing before it: ordinary words
    }
    found.push({ id: marker[1], block: named === "top" ? "top" : units[climbed(named)].id ?? null, at: range[1] });
  });
  found.sort((a, b) => a.at - b.at);
  const seen = new Set();
  return found.filter((each) => each.block !== null && !seen.has(each.id) && seen.add(each.id));
}

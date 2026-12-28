// What changed between the view and the engine's result, by block id: the two trees of units; which units stay where they were (in each box that
// stays, the longest run of its units in the same order), which went (deleted, or moved away) and which came (new,
// moved here, restored); for each unit that stayed, whether its own markup changed (its tag, its attributes, what a
// whole block holds) and which of its text blocks' words did. The footnotes' area (section.doc-md-footnotes: render.mjs)
// is no unit of the page's box: its order is its numbers', never the file's, so its footnotes are compared by id alone
// (one in both stays where the file has it whatever its place in the area; one gone is deleted, one come is new), and
// the area itself neither goes nor comes (put.mjs writes its footnotes, each where it is, a new one at the file's end).

/** Whether a scanned node (parse5's) is the footnotes' area (render.mjs). */
export const isArea = (node) => node?.tagName === "section" && (node.attrs ?? []).some((entry) => entry.name === "class" && entry.value.split(/\s+/).includes("doc-md-footnotes"));

/** A node's attributes as a unit's shell writes them (its block id and the editor's data-ge-* left out), sorted. */
export const attributesOf = (node) => (node?.attrs ?? []).filter((entry) => entry.name !== "data-block-id" && !entry.name.startsWith("data-ge-")).map((entry) => `${entry.name}=${JSON.stringify(entry.value)}`).sort().join(" ");

// A unit's own markup: its element written without the units it holds and its text blocks' words, no
// whitespace between elements. Two units with the same shell differ only in their words and in what they hold.
function shellOf(unit, scanned, nodesOfUnits, blockNodes) {
  const out = [];
  const write = (node, top) => {
    if (node.nodeName === "#text") {
      if (node.value.trim()) out.push(node.value);
      return;
    }
    if (!node.tagName) return;
    if (!top && nodesOfUnits.has(node)) return; // what it holds: its box's (compareTrees)
    out.push(`<${node.tagName} ${attributesOf(node)}>`);
    if (blockNodes.has(node)) out.push("#words");
    else for (const child of node.childNodes ?? []) write(child, false);
    out.push(`</${node.tagName}>`);
  };
  write(unit.node, true);
  return out.join("");
}

// The longest common subsequence of two lists of ids, as the table's walk below finds it. The run both lists start with
// and the run both end with are taken as they are, the table made of what lies between (the whole table of a page's
// top-level units was 7,400 x 7,400 at 1.4 MB of Markdown, 220 MB and most of a second at every save, 2026-12-12): the
// walk takes a pair alike where it stands first, so it takes the head as it is; and where no id stands twice in either
// list, none of the tail's stands in what lies between, so each place of the table there is the middle's own plus the
// tail's length, the walk makes the same choices through the middle and then takes the tail: the same subsequence.
// Lists with an id twice (two units of one block id) are walked whole, as ever.
function common(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  if (head === a.length && head === b.length) return a.slice();
  if (new Set(a).size !== a.length || new Set(b).size !== b.length) return table(a, b);
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  if (head === 0 && tail === 0) return table(a, b);
  return [...a.slice(0, head), ...table(a.slice(head, a.length - tail), b.slice(head, b.length - tail)), ...a.slice(a.length - tail)];
}
function table(a, b) {
  const n = a.length;
  const m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const found = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      found.push(a[i]);
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) i++;
    else j++;
  }
  return found;
}
/** The two walks, for tests/unit/markdown-speed.mjs: the same subsequence of any two lists. */
export { common as commonIds, table as commonIdsWhole };

/**
 * The trees of the view (`view`, render.mjs's, and `was`, scan's of its text) and of the engine's result (`now`,
 * scan's of `result`). Returns { old, now: tree, inPlace, removed, placed, topRemoved, topPlaced, words, own, notes, anew, recast }:
 *   old / tree   Map id -> { id, tag, kind, parent (id or null), children [ids], scan (scan's unit), shell, text (the
 *                index of its own text block in scan's blocks, or null), ordinal (the view's, old only) };
 *   inPlace      the ids of units that stay where they were;
 *   topRemoved   ids gone from a box that stays (deleted, or moved away), in the view's order;
 *   topPlaced    ids come into a box that stays, in the result's order;
 *   own          ids staying whose own markup changed;
 *   words        [{ id (the unit's, "title" for the title), old (scan's block in the view), now (the result's) }]: text
 *                blocks whose words changed, of units that stay;
 *   notes        { old, now }: the footnotes' area's id on either side (null for none), taken out of the roots
 *                (oldRoots, roots);
 *   anew         ids staying which `remade` (id, the old entry, the new) says ("anew") cannot be written where they are: written whole again in
 *                their place, what they hold with them (none of those a unit gone or come);
 *   recast       ids staying which it says ("recast") are another block in the file from now on, whole: what they hold gone and come.
 */
export function compareTrees(view, was, now, before, result, remade = () => null) {
  const build = (scanned, text, ordinals) => {
    const nodes = new Set(scanned.units.map((unit) => unit.node));
    const blockNodes = new Set(scanned.blocks.map((block) => block.node));
    const tree = new Map();
    const roots = [];
    const ordered = [...scanned.units].sort((a, b) => a.elStart - b.elStart);
    const idOf = new Map(scanned.units.map((unit) => [unit.id, unit.blockId ?? `#${unit.id}`]));
    for (const unit of ordered) {
      const id = idOf.get(unit.id);
      tree.set(id, { id, tag: unit.tag, kind: unit.kind, parent: unit.parent === null ? null : idOf.get(unit.parent), children: [], scan: unit, shell: shellOf(unit, scanned, nodes, blockNodes), text: unit.text ?? null, ordinal: ordinals?.get(id) ?? null });
    }
    for (const unit of ordered) {
      const entry = tree.get(idOf.get(unit.id));
      if (entry.parent === null) roots.push(entry.id);
      else tree.get(entry.parent)?.children.push(entry.id);
    }
    // The blocks of each unit that are not the unit itself (a table's cells, a code block's code and title): by order.
    for (const block of [...scanned.blocks].sort((a, b) => a.innerStart - b.innerStart)) {
      if (block.unit === null || block.self !== null) continue;
      const entry = tree.get(idOf.get(block.unit));
      (entry.parts ??= []).push(block.id);
    }
    return { tree, roots };
  };
  const ordinals = new Map(view.units.map((unit, ordinal) => [unit.id, ordinal]));
  const old = build(was, before, ordinals);
  const fresh = build(now, result, null);
  const notesOf = (built) => built.roots.find((id) => isArea(built.tree.get(id).scan.node)) ?? null;
  const notes = { old: notesOf(old), now: notesOf(fresh) };
  old.roots = old.roots.filter((id) => id !== notes.old);
  fresh.roots = fresh.roots.filter((id) => id !== notes.now);

  const inPlace = new Set();
  const anew = new Set();
  const recast = new Set();
  const visit = (oldKids, newKids) => {
    const kept = new Set(newKids);
    const shared = common(oldKids.filter((id) => kept.has(id)), newKids.filter((id) => old.tree.has(id)));
    for (const id of shared) {
      inPlace.add(id);
      const how = remade(id, old.tree.get(id), fresh.tree.get(id));
      if (how === "anew") anew.add(id);
      else if (how === "recast") recast.add(id);
      else visit(old.tree.get(id).children, fresh.tree.get(id).children);
    }
  };
  visit(old.roots, fresh.roots);
  // The area's footnotes by id alone, in whatever order each side has them.
  const oldNotes = notes.old === null ? [] : old.tree.get(notes.old).children;
  const newNotes = new Set(notes.now === null ? [] : fresh.tree.get(notes.now).children);
  if (notes.old !== null && notes.old === notes.now) inPlace.add(notes.old);
  for (const id of oldNotes) {
    if (!newNotes.has(id)) continue;
    inPlace.add(id);
    visit(old.tree.get(id).children, fresh.tree.get(id).children);
  }
  const stays = (id) => inPlace.has(id) && !anew.has(id);
  const areaKid = (tree, id) => tree.get(id).parent !== null && (tree.get(id).parent === notes.old || tree.get(id).parent === notes.now);
  const removed = [...old.tree.keys()].filter((id) => !inPlace.has(id));
  const placed = [...fresh.tree.keys()].filter((id) => !inPlace.has(id));
  const topRemoved = removed.filter((id) => id !== notes.old && (old.tree.get(id).parent === null || stays(old.tree.get(id).parent) || areaKid(old.tree, id)));
  const topPlaced = placed.filter((id) => id !== notes.now && (fresh.tree.get(id).parent === null || stays(fresh.tree.get(id).parent) || areaKid(fresh.tree, id)));
  const own = [...inPlace].filter((id) => anew.has(id) || old.tree.get(id).shell !== fresh.tree.get(id).shell);

  const words = [];
  const innerOf = (text, block) => text.slice(block.innerStart, block.innerEnd);
  const titleOld = was.blocks.find((block) => block.kind === "title");
  const titleNew = now.blocks.find((block) => block.kind === "title");
  if (titleOld && titleNew && innerOf(before, titleOld) !== innerOf(result, titleNew)) words.push({ id: "title", old: titleOld, now: titleNew });
  for (const id of inPlace) {
    const [a, b] = [old.tree.get(id), fresh.tree.get(id)];
    if (a.text !== null && b.text !== null) {
      const [x, y] = [was.blocks[a.text], now.blocks[b.text]];
      if (innerOf(before, x) !== innerOf(result, y)) words.push({ id, old: x, now: y });
    }
    const [pa, pb] = [a.parts ?? [], b.parts ?? []];
    if (pa.length === pb.length) {
      pa.forEach((at, index) => {
        const [x, y] = [was.blocks[at], now.blocks[pb[index]]];
        if (innerOf(before, x) !== innerOf(result, y)) words.push({ id, old: x, now: y, part: index });
      });
    } else words.push({ id, old: null, now: null, parts: true });
  }
  return { old: old.tree, oldRoots: old.roots, tree: fresh.tree, roots: fresh.roots, inPlace, removed, placed, topRemoved, topPlaced, own, words, notes, anew, recast };
}

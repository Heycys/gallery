import { shiftedBox } from "./folds.mjs";
import { FORMULA_MOST } from "./math-block.mjs";
import { fileOf, hashText, parseMarkdown } from "./parse.mjs";
import { put } from "./put.mjs";
import { renderView } from "./render.mjs";

// A common save on a large page changes just the words of one paragraph. Run the ordinary writer (including
// its read-back check) on that paragraph. Reuse the rest of the file's parse ONLY across blank lines, then
// render the entire result with the page's ids and require the exact HTML the engine asked for. The worker
// calls this on its own canonical view after matching the file, not on a map supplied by a client.
const PROSE = /^[\p{L}\p{N}\p{M} ，。！？、：；“”‘’（）…—]*$/u;
const START = /^\p{L}/u;
const BLANK_BEFORE = /(?:\r\n|(?<!\r)\n|\r(?!\n)){2}$/;
const BLANK_AFTER = /^(?:\r\n|(?<!\r)\n|\r(?!\n)){2}/;

// The mdast is shared by other requests. Rebase without mutating it. Later blocks are on later lines, so
// only their UTF-16 offsets move. Repaired autolinks may have just offsets (parse.mjs repairPositions).
// The opening of a container of colons holds its places in the file and its closing's node (folds.mjs settle), which comes after it:
// `closings`, those looked for -> the copy that takes theirs.
function shifted(node, delta, lines = 0, closings = new Map()) {
  if (!delta && !lines) return node;
  const copy = { ...node };
  if (node.box) {
    copy.box = shiftedBox(node.box, delta);
    closings.set(node.box.close, copy.box);
  } else if (closings.size && closings.has(node)) {
    closings.get(node).close = copy;
    closings.delete(node);
  }
  if (node.position) {
    const move = (p) => lines && p.line !== undefined ? { ...p, line: p.line + lines, offset: p.offset + delta } : { ...p, offset: p.offset + delta };
    copy.position = { start: move(node.position.start), end: move(node.position.end) };
  }
  if (node.children) copy.children = node.children.map((child) => shifted(child, delta, lines, closings));
  return copy;
}

function paragraphIn(view) {
  const children = view?.parsed?.tree.children;
  if (children?.length !== 1 || children[0].type !== "paragraph" || view.units.length !== 1 || view.blocks.length !== 2) return null;
  const block = view.blocks[1];
  if (block.kind !== "text" || block.start !== 0 || block.stop !== view.md.length || block.items) return null;
  return block;
}

/** A verified put on a single independent line, or null for the full writer. */
export function putParagraph(current, before, result) {
  const { text, parsed, options } = before;
  if (!parsed || current !== fileOf(parsed.md, parsed) || result === text) return null;
  const delta = result.length - text.length;
  if (Math.abs(delta) > 4096) return null;
  let left = 0;
  const n = Math.min(result.length, text.length);
  while (left < n && result.charCodeAt(left) === text.charCodeAt(left)) left++;
  const block = before.blocks.find((b) => b.at <= left && b.end >= left);
  if (!block || block.kind !== "text" || block.items || block.end + delta < left || block.end - block.at > 16384) return null;
  const unit = before.units[block.unit];
  if (!unit || unit.parent !== null || unit.type !== "paragraph" || unit.start !== block.start || unit.end !== block.stop) return null;
  if (text.slice(block.end) !== result.slice(block.end + delta)) return null;
  let right = block.end;
  while (right > left && right + delta > left && text.charCodeAt(right - 1) === result.charCodeAt(right + delta - 1)) right--;
  if (!PROSE.test(text.slice(left, right)) || !PROSE.test(result.slice(left, right + delta))) return null;

  const { md, tree } = parsed;
  const { start, stop } = block;
  const index = tree.children.indexOf(unit.node);
  if (index < 0 || unit.node.position.start.column !== 1) return null;
  // (A `$$` before it that closes nowhere is words as long as words stand under it: math-block.mjs formulaAt. The full writer reads the file again.)
  for (let at = index - 1; at >= 0 && start - parsed.tree.children[at].position.end.offset < FORMULA_MOST; at--) {
    const { type, position } = parsed.tree.children[at];
    if (type === "paragraph" && /(?:^|[\r\n])[ \t]*\$\$/.test(md.slice(position.start.offset, position.end.offset))) return null;
  }
  if (start && !BLANK_BEFORE.test(md.slice(Math.max(0, start - 4), start))) return null;
  const after = md.slice(stop, stop + 4);
  if (!/^(?:\r\n|\n|\r)?$/.test(after) && !BLANK_AFTER.test(after)) return null;
  const line = md.slice(start, stop);
  // No new block marker, cross-paragraph comment, link/footnote resolution, or table metadata rewrite.
  if (!START.test(line) || /[\r\n<>%]/.test(line) || (line.includes("[") && md.includes("]:")) || /<!--[ \t]*gallery[ \t]*[\r\n]/.test(md)) return null;

  const one = renderView(parseMarkdown(line, { obsidian: parsed.obsidian }), { ...options, ids: [unit.id] });
  const old = paragraphIn(one);
  if (!old || one.text.slice(old.at, old.end) !== text.slice(block.at, block.end)) return null;
  const wanted = one.text.slice(0, old.at) + result.slice(block.at, block.end + delta) + one.text.slice(old.end);
  const out = put(line, one, wanted);
  const next = paragraphIn(out.view);
  if (!next || out.view.text !== wanted || out.normalized.length || out.tier || !START.test(out.file)) return null;
  if (out.file.length !== line.length + delta || !out.changes.every((c) => c.kind === "words" && PROSE.test(c.text) && PROSE.test(line.slice(c.start, c.end)))) return null;

  const source = md.slice(0, start) + out.file + md.slice(stop);
  const closings = new Map();
  const children = tree.children.map((child, i) => {
    if (i < index) return child;
    if (i === index) return shifted(out.view.parsed.tree.children[0], start, child.position.start.line - 1);
    return shifted(child, delta, 0, closings);
  });
  const end = { ...tree.position.end, offset: tree.position.end.offset + delta };
  if (stop === md.length) end.column += delta;
  const written = { ...tree, children, position: { ...tree.position, end } };
  const view = renderView({ ...parsed, md: source, hash: hashText(source), tree: written }, { ...options, ids: before.ids });
  if (view.text !== result) return null;
  const changes = out.changes.map((c) => ({ ...c, start: c.start + start, end: c.end + start }));
  return { file: fileOf(source, parsed), view, changes, normalized: [], tier: 0 };
}

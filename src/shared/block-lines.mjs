// The blocks of a text by their lines ([{ id, startLine, endLine }], lines from 1: src/formats/markdown/lines.mjs unitLines and
// blockLines make them), read both ways: the block a line lands on, the line a block starts on. Pure, for the source view's page
// (src/editor/page/text-view/: the reader's place kept as they change view, docs/workbench.md "Source view") and the formats alike.

/**
 * The unit a reveal of line `line` lands on (`lines`: unitLines'): the innermost unit holding it ({ unit, exact: true }), else the
 * first one after it (a blank line between blocks: { unit, exact: false }), else the last one; null for a view of no unit.
 */
export function unitAtLine(lines, line) {
  let found = null;
  for (const unit of lines ?? []) if (unit.startLine <= line && line <= unit.endLine) found = unit;
  if (found) return { unit: found, exact: true };
  const after = (lines ?? []).find((unit) => unit.startLine > line) ?? lines?.at(-1) ?? null;
  return after ? { unit: after, exact: false } : null;
}

/** The first line of block `id` (`lines`: unitLines' or blockLines'), or null where it has none. */
export function lineOfBlock(lines, id) {
  const unit = typeof id === "string" ? (lines ?? []).find((each) => each.id === id) : null;
  return unit ? unit.startLine : null;
}

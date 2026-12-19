// A Markdown file's footnotes as GitHub and Wikipedia number them (docs/folders.md "The page", "Writing back"; the user's
// 2026-12-06: 角标按引用顺序编号，脚注统一放在文档最后): each footnote a number by where it is first referred to (1, 2,
// 3…, the label the file writes kept as it is), a footnote referred to again the same number; the references in the
// body first, in the order of the document, then those in the footnotes numbered so far, in their numbers' order (a
// footnote referred to only from another footnote numbered after it). A footnote's definition the parser reads (the
// first one of a label; a later one of the same label is read by nobody: it shows, numbered by no one) and no reference
// to it shows too, numbered by no one. The view (render.mjs) puts the definitions at the top level of the file into the
// footnotes' area at the end of the page in this order (`area`), and put.mjs puts the engine's result into the same
// order to check a write (its own order of the area is the page's, never a move of the file's). The page's script
// numbers what the reader sees by the same rule as the reader types (src/editor/components/footnote/page.mjs).

/**
 * The footnotes of a parsed file's tree (mdast): { numbers (Map identifier -> its number), definitions (Map identifier
 * -> the definition the parser reads), all (every definition in the order of the file, at any depth), area (the
 * definitions at the top level in the area's order: by number, then those numbered by no one in the order of the file) }.
 */
export function footnotesOf(tree) {
  const definitions = new Map();
  const all = [];
  const collect = (node) => {
    if (node.type === "footnoteDefinition") {
      all.push(node);
      if (!definitions.has(node.identifier)) definitions.set(node.identifier, node);
    }
    for (const child of node.children ?? []) collect(child);
  };
  collect(tree);
  const numbers = new Map();
  const order = [];
  // The references under `node`, in the order of the file, a definition's left to its own turn.
  const refer = (node) => {
    if (node.type === "footnoteReference") {
      if (definitions.has(node.identifier) && !numbers.has(node.identifier)) {
        numbers.set(node.identifier, order.length + 1);
        order.push(node.identifier);
      }
      return;
    }
    if (node.type === "footnoteDefinition") return;
    for (const child of node.children ?? []) refer(child);
  };
  refer(tree);
  for (let at = 0; at < order.length; at++) for (const child of definitions.get(order[at]).children ?? []) refer(child);
  const top = (tree.children ?? []).filter((node) => node.type === "footnoteDefinition");
  const numbered = top.filter((node) => definitions.get(node.identifier) === node && numbers.has(node.identifier)).sort((a, b) => numbers.get(a.identifier) - numbers.get(b.identifier));
  const rest = top.filter((node) => !numbered.includes(node));
  return { numbers, definitions, all, area: [...numbered, ...rest] };
}

/** The area's definitions as put.mjs lines the engine's up with: their identifiers in its order (a repeated one again). */
export const areaKeys = (tree) => footnotesOf(tree).area.map((node) => node.identifier);

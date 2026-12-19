import { parse } from "parse5";
import { hasClass, walk } from "./html-tree.mjs";
import { WIDE } from "./table-across.mjs";

// A block's own 宽表格 and 宽多维表格 (data-doc-wide on a table's frame, .doc-table-wrap, or on a 多维表格, .doc-database: the
// block menu's switch, docs/editor.md "A block's own 宽表格 and 宽多维表格"), taken away where the page's switch is set
// (`gallery set --wide-tables` / `--wide-databases`: every block of its kind follows the page's, as the workbench's 更多 does).
// One reading for an old workspace's doc.html (src/cli/set.mjs) and a local folder's Gallery document (the folder runtime's
// setInfo, 5a-K), read by a parse tree: an attribute a code sample spells is none.

/**
 * The splices of `text` ([{ start, end, text: "" }], in order, apart) that take away the own word of every block of `fields`
 * ("tables": a table's frame; "databases": a 多维表格), each attribute with the blanks before it, nothing else touched.
 */
export function ownWideSplices(text, fields) {
  const classes = fields.map((field) => (field === "tables" ? "doc-table-wrap" : field === "databases" ? "doc-database" : null)).filter(Boolean);
  if (!classes.length) return [];
  const places = [];
  walk(parse(text, { sourceCodeLocationInfo: true }), (node) => {
    const place = node.sourceCodeLocation?.attrs?.[WIDE];
    if (place && classes.some((name) => hasClass(node, name))) places.push(place);
  });
  return places
    .sort((a, b) => a.startOffset - b.startOffset)
    .map(({ startOffset, endOffset }) => ({ start: startOffset - (/[ \t\r\n]*$/.exec(text.slice(0, startOffset))?.[0].length ?? 0), end: endOffset, text: "" }));
}

/** `text` with the own words of every block of `fields` taken away (ownWideSplices): { text, count }. */
export function withoutOwnWide(text, fields) {
  const splices = ownWideSplices(text, fields);
  let out = "";
  let at = 0;
  for (const { start, end } of splices) {
    out += text.slice(at, start);
    at = end;
  }
  return { text: out + text.slice(at), count: splices.length };
}

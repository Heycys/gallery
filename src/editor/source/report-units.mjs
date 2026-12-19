import { treeText } from "../../shared/annotations.mjs";
import { findUnits } from "./blocks.mjs";

// A page's units as the 批注 are checked against them (shared/annotations.mjs checkAnnotations; docs/editor.md "Annotations"), of
// its HTML. Here, in the edit engine's server half, so that a Markdown file's check runs in the worker its view is read in too
// (src/formats/markdown/bounded-jobs.mjs noteCheck: md-notes-bound), the very function the server's own check runs
// (../annotations.mjs, which says it as its own).

/**
 * The units of a report's text (as its pages see it: the edit service's read) in page order, as
 * checkAnnotations takes them: [{ id, text, parent, where }], `where` the place the copy names (a Sheet
 * tab's name, the headings above it, the disclosure it is in).
 */
export function reportUnits(text) {
  const { units, boxes } = findUnits(text);
  const sorted = [...units].sort((a, b) => a.elStart - b.elStart);
  const index = new Map(sorted.map((unit, at) => [unit.id, at]));
  const texts = new Map(sorted.map((unit) => [unit.id, treeText(unit.node)]));
  const heads = { h2: null, h3: null, h4: null };
  return sorted.map((unit) => {
    // A tab's panel's blocks name their tab, a disclosure's content its title.
    const outer = [];
    for (let at = unit; at; at = at.parent === null ? null : units[at.parent]) {
      const box = boxes[at.box];
      if (box?.kind === "panel" && box.key !== null) {
        const tab = units.find((other) => other.kind === "tab" && other.parent === box.unit && other.key === box.key);
        if (tab) outer.unshift({ tab: texts.get(tab.id) });
      }
      const owner = box?.unit === null || box?.unit === undefined ? null : units[box.unit];
      if (owner?.tag === "details" && box.kind === "details") {
        const summary = owner.node.childNodes.find((child) => child.tagName === "summary");
        if (summary) outer.push({ details: treeText(summary) });
      }
    }
    const tab = outer.find((entry) => entry.tab)?.tab;
    const details = outer.find((entry) => entry.details)?.details; // the innermost
    const where = [tab, heads.h2, heads.h3, heads.h4, details].filter(Boolean);
    if (unit.tag === "h2") Object.assign(heads, { h2: texts.get(unit.id), h3: null, h4: null });
    else if (unit.tag === "h3") Object.assign(heads, { h3: texts.get(unit.id), h4: null });
    else if (unit.tag === "h4") heads.h4 = texts.get(unit.id);
    return { id: unit.blockId, text: texts.get(unit.id), parent: unit.parent === null ? null : index.get(unit.parent) ?? null, where, heading: /^h[2-4]$/.test(unit.tag) };
  });
}

/**
 * Of `units` (reportUnits') and a check of them (`result`: checkAnnotations' { items, places }), those a caller of the check reads
 * of them (../annotations.mjs describe): the one each note is placed at, those its anchor names, and the first heading (whether
 * the page has one), in page order; `places` its, each `at` the place in that list (none found: as it was, Infinity). What a
 * check made away from the caller's thread answers instead of every unit of a page (a MB of Markdown: 26,000), each without its
 * `parent` (an index of the whole list).
 */
export function unitsNamed(units, result) {
  const wanted = new Set();
  for (const { at } of result.places.values()) if (Number.isInteger(at) && at >= 0 && at < units.length) wanted.add(at);
  const named = new Set(result.items.flatMap((item) => item.anchor?.blocks ?? []));
  units.forEach((unit, at) => {
    if (unit.id && named.has(unit.id)) wanted.add(at);
  });
  const heading = units.findIndex((unit) => unit.heading);
  if (heading >= 0) wanted.add(heading);
  const order = [...wanted].sort((a, b) => a - b);
  const index = new Map(order.map((at, place) => [at, place]));
  return {
    units: order.map((at) => ({ ...units[at], parent: null })),
    places: new Map([...result.places].map(([id, place]) => [id, { ...place, at: index.get(place.at) ?? place.at }])),
  };
}

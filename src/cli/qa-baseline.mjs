// What a look reads of a document's blocks (gallery check's look, ./check-look.mjs; the look's engine, ./qa.mjs): each block by
// its id with what it is and its markup (blocksOf, rankOf: what is pictured first), the page's own script and style (pageOf), the
// stamps of the custom blocks it holds instances of (packageStamps), and a record of the blocks as a look last saw them
// (readBaseline, baselineOf: blocks.json in the look's folder; adoptIdless: a block given an id since, known as it was). Gallery
// 0.4's baselines of a workspace's document (qa/<slug>/blocks.json and exported.html, written by gallery export and gallery open
// of a slug for gallery qa) went with the workspaces in 0.5.0.
import { exportedSource } from "../editor/source.mjs";
import { scan } from "../editor/source/blocks.mjs";
import { packagesOf } from "../render/package-files.mjs";
import { parseReport } from "../render/report-tree.mjs";
import { isInstance } from "../shared/components/index.mjs";
import { ATTRIBUTE } from "../shared/components/installed.mjs";
import { sha256 } from "../shared/files.mjs";
import { attr, hasClass } from "../shared/html-tree.mjs";

/**
 * Which of a report's blocks are pictured first, by what it is (`node`, the block's element; `kind`,
 * its unit's kind as the editor finds it): what an Agent draws or lays out itself, most likely to
 * clip or crowd, 0: a figure card (figure.doc-figure: a chart or a drawing of the report's own), a code
 * block (div.doc-code, a diff's div.doc-diff), a whole block (the editor's `block` unit: an
 * element of a class of the report's own, a bare <svg>, a layout or a drawing of the Agent's own), an
 * instance of a component package (isInstance: laid out by its package's style), a
 * flowchart (ol.doc-flow) and a Sheet area (section.doc-sheet-shell, data-doc-sheets);
 * columns (div.doc-columns) and another card (a figure: a picture, a file, a bookmark, an
 * embedded page) 1; a table's frame 2, after them, as a report may hold many; any other block 3. The
 * cards are those of rank 0 to 2.
 */
export function rankOf(node, kind = null) {
  if ((node.tagName === "figure" && hasClass(node, "doc-figure")) || (node.tagName === "div" && (hasClass(node, "doc-code") || hasClass(node, "doc-diff")))) return 0;
  if (kind === WHOLE || isInstance(node) || hasClass(node, "doc-flow") || hasClass(node, "doc-sheet-shell") || attr(node, "data-doc-sheets") !== undefined) return 0;
  if (node.tagName === "figure" || hasClass(node, "doc-columns")) return 1;
  if (hasClass(node, "doc-table-wrap")) return 2;
  return 3;
}

/**
 * The blocks of a report's HTML, by their data-block-id (outside a <template>), in the file's order:
 * id -> { hash: of the block's own markup (its tag, attributes, words and the elements it holds that
 * are no blocks, BLANKS as one: a block holding others changes when its own part does, not when
 * one it holds does or a block is added to it; a chart card drawn from a table, data-doc-chart-data
 * on its host, holds its table's hash too, data-doc-chart-source on the table's frame: what the
 * card draws changes with the table), rank: rankOf it, card: whether it is a card (a rank below 3),
 * whole: whether it is a whole block (the editor's `block` unit), figure: whether it is a card of the
 * editor's `figure` unit (figure.doc-figure: gallery qa reads the words of both),
 * tag: what it is (its tag and first class: "div.doc-table-wrap"), parent: the block it is in
 * (null for none), at: where it stands among the blocks of that parent (0 the first), size: how many
 * characters of the file it spans, the blocks it holds with it (what a move of it moves), bare: the
 * hash of the same markup without its own data-block-id, by which a block given an id since is known
 * (adoptIdless), package: the id of the package an instance is of, null for any other block }.
 */
export function blocksOf(html) {
  const found = new Map();
  // Each block's unit kind, as the editor finds it (the first of an id that repeats), for rankOf.
  const kinds = new Map();
  for (const unit of scan(html).units) if (unit.blockId && !kinds.has(unit.blockId)) kinds.set(unit.blockId, unit.kind);
  const reads = new Map(); // id -> the keys of the tables its charts are drawn from
  const sources = new Map(); // a table chart's key -> the block of its table, the first
  const counts = new Map(); // a parent block (null: none) -> how many blocks it holds so far
  const isBlock = (node) => Boolean(node.tagName) && attr(node, "data-block-id") !== undefined;
  const own = (node, id) => {
    if (node.nodeName === "#text") return node.value;
    if (!node.tagName || node.tagName === "template") return "";
    const key = attr(node, "data-doc-chart-data")?.trim();
    if (key) reads.get(id).push(key);
    const source = attr(node, "data-doc-chart-source")?.trim();
    if (source && !sources.has(source)) sources.set(source, id);
    const attributes = node.attrs.map(({ name, value }) => `${name}="${value}"`).sort().join(" ");
    return `<${node.tagName} ${attributes}>${(node.childNodes ?? []).map((child) => (isBlock(child) ? "" : own(child, id))).join("")}</${node.tagName}>`;
  };
  const visit = (node, parent) => {
    for (const child of node.childNodes ?? []) {
      if (!child.tagName || child.tagName === "template") continue;
      const id = attr(child, "data-block-id");
      let within = parent;
      if (id !== undefined && !found.has(id)) {
        const kind = [child.tagName, ...(attr(child, "class") ?? "").split(/\s+/).filter(Boolean).slice(0, 1)].join(".");
        const at = counts.get(parent) ?? 0;
        counts.set(parent, at + 1);
        reads.set(id, []);
        const rank = rankOf(child, kinds.get(id));
        const place = child.sourceCodeLocation;
        const size = place ? (place.endOffset ?? place.startTag?.endOffset ?? place.startOffset) - place.startOffset : 0;
        const markup = own(child, id).replace(BLANKS, " ");
        found.set(id, { hash: sha256(markup).slice(0, 16), bare: sha256(markup.replace(`data-block-id="${id}"`, "")).slice(0, 16), rank, card: rank < 3, whole: kinds.get(id) === WHOLE, figure: kinds.get(id) === FIGURE, tag: kind, parent, at, size, package: isInstance(child) ? attr(child, ATTRIBUTE) ?? null : null });
        within = id;
      }
      visit(child, within);
    }
  };
  visit(parseReport(html), null);
  // A table chart's card with its table's own hash (a key whose table is gone adds nothing: the card
  // says so, and its own markup is what changed).
  const owned = new Map([...found].map(([id, { hash, bare }]) => [id, { hash, bare }]));
  for (const [id, keys] of reads) {
    const tables = keys.map((key) => owned.get(sources.get(key))).filter(Boolean);
    if (!tables.length) continue;
    found.get(id).hash = sha256([owned.get(id).hash, ...tables.map(({ hash }) => hash)].join("|")).slice(0, 16);
    found.get(id).bare = sha256([owned.get(id).bare, ...tables.map(({ bare }) => bare)].join("|")).slice(0, 16);
  }
  return found;
}

/**
 * The hash of what a report's HTML says outside its blocks that may change how any of them looks:
 * its own <script> and <style> elements (their attributes and text, BLANKS as one) that no block holds
 * (a block's hash holds those it holds), outside a <template>: a chart of the report's own drawn
 * again by a define changed in its script, a whole block styled again by its <style>. "" when it has
 * none.
 */
export function pageOf(html) {
  const parts = [];
  const visit = (node) => {
    for (const child of node.childNodes ?? []) {
      if (!child.tagName || child.tagName === "template" || attr(child, "data-block-id") !== undefined) continue;
      if (child.tagName === "script" || child.tagName === "style") {
        const attributes = child.attrs.map(({ name, value }) => `${name}="${value}"`).sort().join(" ");
        parts.push(`<${child.tagName} ${attributes}>${(child.childNodes ?? []).map((text) => text.value ?? "").join("")}`.replace(BLANKS, " "));
      } else visit(child);
    }
  };
  visit(parseReport(html));
  return parts.length ? sha256(parts.join("|")).slice(0, 16) : "";
}

/**
 * The packages a report's HTML has instances of, each by its stamp (component-catalog.mjs: of its
 * manifest, template, script, style and the files it names, what an export is as old as): id ->
 * stamp. A package's style or script changed changes how its instances look, which none of their
 * markup says. One the workspace has not is left out.
 */
export const packageStamps = (html) => Object.fromEntries(packagesOf(html).map(({ id, stamp }) => [id, stamp]));

// The editor's unit kind of a whole block (整体块: src/editor/components/registry.mjs, its category
// "whole"), and of a card holding a figure (卡片块, figure.doc-figure: components/figure).
const WHOLE = "block";
const FIGURE = "figure";

// Blanks as HTML collapses them: spaces, tabs and line breaks. A no-break space, or another of
// Unicode's spaces, is a character a reader sees: a change to or from one changes the block.
const BLANKS = /[ \t\n\f\r]+/g;

// Who wrote a baseline, besides gallery qa (whose own says none): the export or the preview, from
// the text of the report they took it of.
export const BASELINE_FROM = ["export", "preview"];

/**
 * The blocks as gallery qa last looked at them, from what qa/<slug>/blocks.json holds (`text`, null
 * when there is none): { blocks: { id: hash }, places: { id: [its parent block or null, where it
 * stood among that parent's blocks] } (none in a file of an earlier version, which kept hashes
 * alone), moved: [the ids of blocks moved and not pictured yet], unseen: [the ids of cards a first
 * look left unpictured, not pictured yet], and, of one the export or the preview wrote of the report
 * as it was before a round of changes (none for gallery qa's own look), from: who (BASELINE_FROM),
 * time: when that text was exported or shown (ms, or null), idless: [the bare hashes of its blocks
 * that had no id yet] (left out when none), page: pageOf the report then (left out by a file of
 * an earlier version, which kept none: its script and style are taken as they were), and packages:
 * packageStamps of it then (left out when it held no instance, and by a file of an earlier version:
 * every package is taken as it was) }, or null when
 * it holds no hashes (cut short, or not written by these tools), and a look then has nothing to
 * compare with.
 */
export function readBaseline(text) {
  if (text === null || text === undefined) return null;
  try {
    const { blocks, places, moved, unseen, from, time, idless, page, packages } = JSON.parse(text) ?? {};
    if (!blocks || typeof blocks !== "object" || Array.isArray(blocks)) return null;
    const placed = places && typeof places === "object" && !Array.isArray(places) ? places : {};
    const ids = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
    return {
      blocks: Object.fromEntries(Object.entries(blocks).filter(([, hash]) => typeof hash === "string")),
      places: Object.fromEntries(Object.entries(placed).filter(([, place]) => Array.isArray(place) && place.length === 2
        && (place[0] === null || typeof place[0] === "string") && Number.isInteger(place[1]))),
      moved: ids(moved),
      unseen: ids(unseen),
      ...(BASELINE_FROM.includes(from) ? { from, time: Number.isFinite(time) ? time : null } : {}),
      ...(ids(idless).length ? { idless: ids(idless) } : {}),
      ...(typeof page === "string" ? { page } : {}),
      ...(packages && typeof packages === "object" && !Array.isArray(packages) ? { packages: Object.fromEntries(Object.entries(packages).filter(([, stamp]) => typeof stamp === "string")) } : {}),
    };
  } catch {
    return null;
  }
}

// The ids a baseline gives, in the text it is taken of, the blocks that have none yet (no id an export
// gives: those are random, shared/ids.mjs).
const STAND_IN = "ge-idless-";

/**
 * A baseline of a report's text (`html`) as the export or the preview writes it (`from`, one of
 * BASELINE_FROM; `time`: when that text was exported or shown, ms): every block as it is there, in
 * its place, nothing moved, and every card unseen (no look has seen this text). The text is taken as
 * the export will write it (shownSource: an Agent's natural HTML made the kit's), a block with no id
 * given a stand-in (STAND_IN), so that the blocks around it have the places and the markup they will
 * have once the export gives it one; such a block is kept by its bare hash alone (`idless`), and a
 * block in one keeps no place (its parent's id is not the one the export gives); its script and
 * style as they were (`page`, pageOf), and the packages of its instances as they are now (`packages`,
 * packageStamps: what they were when that text was written is not known). What gallery qa's next look
 * compares the report with.
 */
export function baselineOf(html, { from, time }) {
  // Since 2a an export gives its ids in memory, the same at every export of the same file (editor/source/natural.mjs
  // exportedSource): the baseline takes them, so that the next look finds each block by the id its export has.
  const { text } = exportedSource(html);
  const packages = packageStamps(text);
  const next = { blocks: {}, places: {}, moved: [], unseen: [], from, time, page: pageOf(text), ...(Object.keys(packages).length ? { packages } : {}) };
  const idless = [];
  for (const [id, { hash, bare, card, parent, at }] of blocksOf(text)) {
    if (id.startsWith(STAND_IN)) {
      idless.push(bare);
      continue;
    }
    next.blocks[id] = hash;
    if (!parent?.startsWith(STAND_IN)) next.places[id] = [parent, at];
    if (card) next.unseen.push(id);
  }
  return idless.length ? { ...next, idless } : next;
}

/**
 * A baseline (`before`: readBaseline's, or null) with the blocks of the report (`blocks`: blocksOf it)
 * that had no id when it was taken and are as they were (an id it does not hold, of a block whose bare
 * hash is one of its `idless`, each taken once) adopted: its blocks hold them with their hashes now,
 * the cards among them unseen (only a baseline the export or the preview wrote has `idless`, of a text
 * no look has seen). The ones none adopted stay; `before` itself when it has none.
 */
export function adoptIdless(blocks, before) {
  if (!before?.idless?.length) return before;
  const left = new Map();
  for (const bare of before.idless) left.set(bare, (left.get(bare) ?? 0) + 1);
  const adopted = { ...before, blocks: { ...before.blocks }, unseen: [...before.unseen] };
  for (const [id, { hash, bare, card }] of blocks) {
    if (Object.hasOwn(before.blocks, id) || !left.get(bare)) continue;
    left.set(bare, left.get(bare) - 1);
    adopted.blocks[id] = hash;
    if (card) adopted.unseen.push(id);
  }
  const idless = [...left].flatMap(([bare, count]) => Array(count).fill(bare));
  if (idless.length) adopted.idless = idless;
  else delete adopted.idless;
  return adopted;
}

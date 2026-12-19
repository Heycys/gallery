// A Markdown file's front matter as a tree of properties (docs/folders.md "The properties"; the plan's 2.3 and 3.6, the
// design's properties-spec.md): what both sides read of it, the folder's Markdown format on the server
// (src/formats/markdown/front-matter.mjs reads it, front-matter-write.mjs writes it) and the page's property table
// (src/editor/page/front-bar/). A model is plain data, JSON (the view carries it in the bar's data-md-model); linkModel
// gives each node its container ({ kind, owner, members }) and, a node with rows under it, its box, for walking.
//
// model: { kind: "yaml" | "toml", hash (of the front matter's source as the file writes it, fences and all; "" for a file
//          that has none), locked (why the whole of it only shows: "" for none), addAt (the line 添加属性 writes a new
//          key at), rows: [node | { kind: "comment", line, text }] (the top level, in the file's order) }
// node:  { kind: "entry" | "item", line, end ([line, end): its lines, of the front matter's own, the fences not counted),
//          col (where its key, or an item's "- ", starts), inline (it shares its line with a "- " before it), level,
//          key (an entry's), keyless (a TOML array of tables: its name is no key the table changes), contentCol (an
//          item's), type, form, … its value }
// value: type text | bool | empty | list | map | seq | alias | tagged | raw; form inline | none | block | multi | flow |
//        items | map | seq | raw | table (TOML [表]) | tomlArray ([[数组表]]) | tomlItem (one of its items); text (as
//        shown: a plain value as written, a quoted one unquoted), on (bool), quote, multiline (a | block), items (a list's
//        tags: [{ text, quote }]), children (a map's entries, a seq's items), anchor, alias, tag, readonly (why it only
//        shows: anchor, alias, tag, flowmap, shape, deep), referenced (an anchor another value names: never deleted),
//        array (a TOML item's table name).
// Pure: no DOM, no Node.

// What only the writer reads of a node (where its characters are), left out of the model the page is given.
const WRITER_ONLY = new Set(["keyFrom", "keyTo", "keyQuote", "colon", "token", "valueFrom", "valueTo", "quote", "blockIndent", "prefix", "raw", "contentCol"]);
/** The model as the page is given it (the bar's data-md-model): JSON, without what only the writer reads. */
export const pageJson = (model) => JSON.stringify(model, (key, value) => (WRITER_ONLY.has(key) ? undefined : value));

/** Whether a node has rows under it (a map or a seq). */
export const isGroup = (node) => node?.type === "map" || node?.type === "seq";

/** Whether a node is the title: a key `title` of the top level whose value is words (the big title shows it). */
export const isTitle = (node) => node?.kind === "entry" && node.level === 0 && node.key === "title" && (node.type === "text" || node.type === "empty") && (node.form === "inline" || node.form === "none");

/**
 * Whether a front matter's model has no property for the table to show: none but the title (the big title shows it) and
 * no comment; one the table only shows whole (locked) has. Its bar is hidden then (render.mjs data-md-empty) and the page
 * offers 添加属性 beside 添加图标 (editor/page/front-bar/), as for a file with none (md-page-top, 2026-12-13).
 */
export const noProperties = (model) => Boolean(model) && !model.locked && (model.rows ?? []).every((row) => isTitle(row));

/** The model, its nodes given their containers and boxes (in place); returns it. */
export function linkModel(model) {
  const top = { kind: "map", owner: null, members: [] };
  const link = (node, container) => {
    node.container = container;
    node.index = container.members.length;
    container.members.push(node);
    if (!Array.isArray(node.children)) return;
    node.box = { kind: node.type === "seq" ? "seq" : "map", owner: node, members: [] };
    for (const child of node.children) link(child, node.box);
  };
  for (const row of model.rows ?? []) if (row.kind !== "comment") link(row, top);
  model.top = top;
  return model;
}

/** Each node of the model, outermost first, in the file's order. */
export function* nodesOf(model) {
  function* walk(node) {
    yield node;
    for (const child of node.children ?? []) yield* walk(child);
  }
  for (const row of model.rows ?? []) if (row.kind !== "comment") yield* walk(row);
}

/** The node whose key (an item's "- ") stands at line `line`, column `at`; null for none. */
export function nodeAt(model, line, at) {
  for (const node of nodesOf(model)) if (node.line === line && node.col === at) return node;
  return null;
}

/** The members of the box a place's parent holds (`parentRef`: { line, at } of the node, null for the top level). */
export const siblingsOf = (model, parentRef) => (parentRef ? nodeAt(model, parentRef.line, parentRef.at)?.box?.members ?? [] : model.top.members);

/**
 * Where a new row goes (properties-spec.md "写回 front matter"): { kind: "entry" | "item" | "mapItem", line (the new
 * line's: rows from it on move down), col, inline? ({ line, col }: a key or item that shares its line with a "- ",
 * the new one taking the "- " over), array? (a TOML array of tables' name), parentRef }.
 *   end      添加属性: after the last row (TOML: before the first table)
 *   above    the row's first line (a key's that shares its line with a "- ": in its place)
 *   below    after the row's last line (a key with rows under it: after all of them)
 *   item     a new item of the list the row's item is of, after it (a list of maps: its first key typed)
 */
export function placeOf(model, node, where) {
  if (where === "end" || !node) return { kind: "entry", line: model.addAt, col: 0, parentRef: null };
  if (where === "item") {
    const maps = node.container.members.every((member) => member.type === "map");
    return { kind: maps ? "mapItem" : "item", line: node.end, col: node.col, array: node.array, parentRef: null };
  }
  const owner = node.container.owner;
  const place = { kind: node.kind === "item" ? "item" : "entry", col: node.col, parentRef: owner ? { line: owner.line, at: owner.col } : null };
  if (where === "below") place.line = node.end;
  else {
    place.line = node.line;
    if (node.inline) place.inline = { line: node.line, col: node.col };
  }
  if (model.kind === "toml" && !owner) place.line = Math.min(place.line, model.addAt);
  return place;
}

// What a value says in a line of words: an object in a list its title, name, text or label, else its first plain value.
const NAMED = /^(title|name|text|label)$/i;
/** A value in a few words (the folded line's and a folded group's): the file's words alone. */
export function shortOf(node) {
  if (!node) return "";
  if (node.type === "map") {
    const kids = node.children ?? [];
    const named = kids.find((entry) => !isGroup(entry) && NAMED.test(entry.key ?? ""));
    const first = named ?? kids.find((entry) => !isGroup(entry));
    return first ? shortOf(first) : "…";
  }
  if (node.type === "seq") return (node.children ?? []).map(shortOf).filter(Boolean).join("、");
  if (node.type === "list") return node.items.map((item) => item.text).join("、");
  if (node.type === "bool") return String(node.on);
  if (node.type === "alias") return `*${node.alias}`;
  if (node.type === "empty") return "";
  return String(node.text ?? "").replace(/\s*\n\s*/g, " ");
}

/** What a key with rows under it holds, on one line: "键 值 · 键 值" for a map, its items' names for a seq. */
export function summaryOf(node) {
  const kids = node.children ?? [];
  if (node.type === "map") return kids.map((entry) => (isGroup(entry) ? `${entry.key} …` : `${entry.key} ${shortOf(entry)}`.trim())).join(" · ");
  return kids.map(shortOf).filter(Boolean).join(" · ");
}

/** The lines `line` and after moved by `delta` when a change made at `from` did (the page's rows, folds and caret). */
export const shifted = (line, change) => (typeof line === "number" && change && line >= change.from ? line + change.delta : line);

// ---------------------------------------------------------------- what changed, as the property table marks it

/**
 * A node's path from the top level down: an entry's key (with "\u0000" and its count when a key before it in its box
 * has the same name: a TOML array of tables' items), an item's index. `pathKey(node)`: the same as a string.
 */
export function pathOf(node) {
  const path = [];
  for (let at = node; at; at = at.container?.owner ?? null) {
    if (at.kind === "item" || !at.container) path.unshift(at.index ?? 0);
    else {
      const twins = at.container.members.slice(0, at.index).filter((other) => other.kind !== "item" && other.key === at.key).length;
      path.unshift(twins ? `${at.key}\u0000${twins}` : at.key);
    }
  }
  return path;
}
export const pathKey = (node) => JSON.stringify(pathOf(node));

// What a value shows in the table, as compared: a list's tags, a box's word, the words of the rest (an anchor's chip too).
const shownOf = (node) => ({
  type: node.type,
  anchor: node.anchor ?? "",
  ...(node.type === "list" ? { tags: (node.items ?? []).map((item) => item.text) }
    : node.type === "bool" ? { text: String(node.on) }
    : node.type === "alias" ? { text: `*${node.alias}` }
    : node.type === "tagged" ? { text: `${node.tag ?? ""} ${node.text ?? ""}` }
    : node.type === "empty" ? { text: "" }
    : isGroup(node) ? {} : { text: String(node.text ?? "") }),
});
const sameShown = (a, b) => JSON.stringify(shownOf(a)) === JSON.stringify(shownOf(b));
/** What a leaf's value shows, for a mark: { tags } of a list, else { text }. */
export const shownValue = (node) => {
  const { type: _, anchor: __, ...rest } = shownOf(node);
  return rest;
};

/**
 * What changed of front matter `before` to front matter `after` (models, linked; null for a file with none), as the
 * property table marks it (docs/folders.md "The review"), by each property's path: `marks` (path key -> { kind: "added"
 * (a row the file did not have, every row under it too: `under`), "changed" (a value shown otherwise: `was`, what it
 * showed; a key renamed, its value the same and in the same place: `key`, the key before), "inner" (a key with rows under
 * it some of which changed or went: what a folded one shows) }), `removed` (rows the file no longer has, the outermost of
 * them: { node (before's), parent (the path key of the key it was under, "" at the top level), after (the path key of the
 * row before it in its box that the file still has, null for none) }), `counts` ({ added, changed, removed }: the
 * outermost of each, as the review's bar counts blocks), `title` (the big title's words changed: a review marks the
 * title itself). The title and the comments are no rows of the table.
 */
export function frontDiff(before, after) {
  const index = (model) => {
    const map = new Map();
    if (model) for (const node of nodesOf(model)) map.set(pathKey(node), node);
    return map;
  };
  const was = index(before);
  const now = index(after);
  const marks = new Map();
  const removed = [];
  const counts = { added: 0, changed: 0, removed: 0 };
  const titleOf = (model) => (model?.top?.members ?? []).find(isTitle) ?? null;
  const titled = (node) => node.level === 0 && isTitle(node);
  const addAll = (node, under) => {
    marks.set(pathKey(node), { kind: "added", ...(under ? { under: true } : {}) });
    for (const child of node.children ?? []) addAll(child, true);
  };
  const visit = (node) => {
    if (titled(node)) return;
    const key = pathKey(node);
    const old = was.get(key);
    if (!old || titled(old)) {
      addAll(node, false);
      counts.added++;
      return;
    }
    if (isGroup(node) && isGroup(old) && node.type === old.type) {
      for (const child of node.children ?? []) visit(child);
      return;
    }
    if (isGroup(node) || isGroup(old) || !sameShown(node, old)) {
      marks.set(key, { kind: "changed", was: isGroup(old) ? { text: summaryOf(old) } : shownValue(old) });
      for (const child of node.children ?? []) addAll(child, true);
      counts.changed++;
    }
  };
  for (const node of after?.top?.members ?? []) visit(node);
  for (const [key, node] of was) {
    if (now.has(key) || titled(node)) continue;
    const owner = node.container?.owner ?? null;
    if (owner && !now.has(pathKey(owner))) continue; // under a row gone too: that one is the ghost
    if (owner && isGroup(now.get(pathKey(owner))) === false) continue; // under a row now a value: that row is changed
    const box = node.container?.members ?? [];
    let previous = null;
    for (let at = node.index - 1; at >= 0 && previous === null; at--) if (now.has(pathKey(box[at]))) previous = pathKey(box[at]);
    removed.push({ node, parent: owner ? pathKey(owner) : "", after: previous });
    counts.removed++;
  }
  // A key renamed: a leaf gone and one come in the same box at the same place, its value the same.
  for (const gone of [...removed]) {
    const node = gone.node;
    if (node.kind !== "entry" || isGroup(node)) continue;
    const twin = [...now.values()].find((other) => other.kind === "entry" && !isGroup(other) && other.index === node.index && marks.get(pathKey(other))?.kind === "added" && !marks.get(pathKey(other)).under
      && (other.container?.owner ? pathKey(other.container.owner) : "") === gone.parent && sameShown(other, node));
    if (!twin) continue;
    marks.set(pathKey(twin), { kind: "changed", key: node.key, from: pathKey(node) });
    removed.splice(removed.indexOf(gone), 1);
    counts.added--;
    counts.removed--;
    counts.changed++;
  }
  // What a key with rows under it holds changed: the key marked so (a folded one shows it).
  const owners = [...[...marks].filter(([, mark]) => mark.kind !== "inner").map(([key]) => now.get(key)?.container?.owner ?? null), ...removed.map((gone) => (gone.parent ? now.get(gone.parent) : null))];
  for (let owner of owners) {
    for (; owner; owner = owner.container?.owner ?? null) {
      const key = pathKey(owner);
      if (marks.has(key)) break;
      marks.set(key, { kind: "inner" });
    }
  }
  const title = (titleOf(before)?.text ?? "") !== (titleOf(after)?.text ?? "");
  return { marks, removed, counts, title, any: counts.added + counts.changed + counts.removed > 0 };
}

/**
 * The lines of `b` that are not lines of `a` and those of `a` that are not of `b`, by their longest common run in
 * order: { gone: Set (a's indexes), come: Set (b's indexes), hunks: [{ start, end (of a), lines (b's, in their place) }] }.
 * Null when they are too many to compare (`most` pairs of lines).
 */
export function lineDiff(a, b, most = 4_000_000) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  if (x.length * y.length > most) return null;
  const table = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) table[i][j] = x[i] === y[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const gone = new Set();
  const come = new Set();
  const hunks = [];
  let open = null;
  const close = () => {
    if (open) hunks.push(open);
    open = null;
  };
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      close();
      i++;
      j++;
    } else if (j < y.length && (i === x.length || table[i][j + 1] >= table[i + 1][j])) {
      open ??= { start: head + i, end: head + i, lines: [] };
      open.lines.push(y[j]);
      come.add(head + j++);
    } else {
      open ??= { start: head + i, end: head + i, lines: [] };
      open.end = head + i + 1;
      gone.add(head + i++);
    }
  }
  close();
  return { gone, come, hunks };
}

// A front matter's source (fences and all) as its lines without their endings; [] for none.
const sourceLines = (source) => (source ? source.split(/\r\n|\n|\r/) : []);

/**
 * Whether front matter `afterSource` changed of `beforeSource` (their sources, fences and all; "" for none; `before`,
 * `after` their models, linked, or null) what the property table does not mark (`diff`, frontDiff's): a line changed
 * outside every row marked (a comment, a blank line, a row whose value shows the same written otherwise: other quotes,
 * another list's form), a fence's line changed, or a front matter of no row come or gone; the title's lines are marked
 * by the big title when its words changed.
 */
export function frontHidden(beforeSource, afterSource, before, after, diff = frontDiff(before, after)) {
  if (beforeSource === afterSource) return false;
  const [x, y] = [sourceLines(beforeSource), sourceLines(afterSource)];
  if (x.length && y.length && (x[0] !== y[0] || x.at(-1) !== y.at(-1))) return true;
  if ((!x.length || !y.length) && !diff.any && !diff.title) return true;
  const inner = (lines) => lines.slice(1, -1);
  const lines = lineDiff(inner(x), inner(y));
  if (!lines) return true;
  const index = (model) => {
    const map = new Map();
    if (model) for (const node of nodesOf(model)) map.set(pathKey(node), node);
    return map;
  };
  const [was, now] = [index(before), index(after)];
  const covered = { gone: new Set(), come: new Set() };
  const cover = (set, node) => {
    if (node) for (let line = node.line; line < node.end; line++) set.add(line);
  };
  for (const [key, mark] of diff.marks) {
    if (mark.kind === "inner" || mark.under) continue;
    cover(covered.come, now.get(key));
    if (mark.kind === "changed") cover(covered.gone, was.get(mark.from ?? key));
  }
  for (const gone of diff.removed) cover(covered.gone, gone.node);
  if (diff.title) {
    for (const [set, map] of [[covered.gone, was], [covered.come, now]]) for (const node of map.values()) if (node.level === 0 && isTitle(node)) cover(set, node);
  }
  return [...lines.gone].some((line) => !covered.gone.has(line)) || [...lines.come].some((line) => !covered.come.has(line));
}

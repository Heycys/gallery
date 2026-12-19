import "../unit/workspace-env.mjs"; // the tests' environment (../unit/page-harness.mjs imports none: its importer's)
import { JSDOM } from "jsdom";
import { parse } from "parse5";
import { captureLayout, mergeWithPrevious, newHost, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { convertBlock, convertContainer } from "../../src/editor/page/convert.mjs";
import { indentItem, outdentItem } from "../../src/editor/components/list/page.mjs";
import { insertColumn, insertRow, moveRow, removeRows } from "../../src/editor/components/table/page.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { commitEdits, hashOf, instrument } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { shownSource } from "../../src/editor/source/natural.mjs";
import { withNeededKitTags } from "../../src/render/assets.mjs";
import { mappedView } from "../../src/editor/source/in-place/map.mjs";
import { inPlacePut, wholePut } from "../../src/editor/source/in-place/put.mjs";
import { removeUnit } from "../unit/page-harness.mjs";

// The way the in-place write of Gallery HTML is measured (G5 of the unified
// folders): random edits through the real page (in jsdom, as tests/unit/markdown-put.mjs
// runs it) and the real engine (commitEdits on the view), each commit written two ways, the whole put (the whole view,
// finished) and the in-place put (src/editor/source/in-place/put.mjs). For each commit:
//   - the diff of each against the file before (lines and bytes, a multiset of lines: what `git diff` counts, near enough);
//   - whether the leaf units the commit did not touch keep their bytes in the file (their source as the file had it);
//   - whether the in-place file opens as the same view as the whole one (the view the page then holds).
// tests/measure/html-put-measure.mjs runs it on a corpus; tests/unit/html-put.mjs is the gate on tests/fixtures/gallery-html/.

export const FINISH = withNeededKitTags;

/** A seeded random number source: { random(), pick(list) } (the same seed, the same runs). */
export function seeded(seed = 20261207) {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  return { random, pick: (list) => list[Math.floor(random() * list.length)] };
}

const seal = (source) => hashOf(`test:${source}`);

/** The lines and bytes of `b` not in `a` and of `a` not in `b` (a multiset of lines: a line changed counts 2). */
export function lineDelta(a, b) {
  if (a === b) return { lines: 0, bytes: 0 };
  const counts = new Map();
  for (const line of a.split("\n")) counts.set(line, (counts.get(line) ?? 0) + 1);
  let added = 0;
  let addedBytes = 0;
  for (const line of b.split("\n")) {
    const left = counts.get(line) ?? 0;
    if (left > 0) counts.set(line, left - 1);
    else { added++; addedBytes += line.length + 1; }
  }
  let removed = 0;
  let removedBytes = 0;
  for (const [line, left] of counts) if (left > 0) { removed += left; removedBytes += (line.length + 1) * left; }
  return { lines: added + removed, bytes: addedBytes + removedBytes };
}

const occurrences = (text, piece) => {
  let count = 0;
  for (let at = text.indexOf(piece); at >= 0; at = text.indexOf(piece, at + 1)) count++;
  return count;
};

/**
 * The leaf units of the view before the commit that it did not touch (their outer HTML found again in the result, as
 * many times as before), each with its source in the file (its span between the first and last character the view
 * copied of it): how many of those sources each of `files` lost ({ checked, lost: { name: n }, suspect: { name: n },
 * pieces: { name: [the sources lost] } }).
 */
export function untouchedLost(source, viewText, origin, result, files) {
  const leaves = (text) => {
    const { units } = scan(text);
    const parents = new Set(units.map((unit) => unit.parent).filter((p) => p !== null));
    return units.filter((unit) => !parents.has(unit.id)).map((unit) => ({ unit, html: text.slice(unit.elStart, unit.end) }));
  };
  const after = new Map();
  for (const { html } of leaves(result)) after.set(html, (after.get(html) ?? 0) + 1);
  const wanted = new Map(); // source piece -> count
  let checked = 0;
  for (const { unit, html } of leaves(viewText)) {
    const left = after.get(html) ?? 0;
    if (left === 0) continue;
    after.set(html, left - 1);
    let first = -1;
    let last = -1;
    for (let i = unit.elStart; i < unit.end; i++) if (origin[i] >= 0) { if (first < 0) first = origin[i]; last = origin[i]; }
    if (first < 0) continue;
    const piece = source.slice(first, last + 1);
    if (!piece.trim()) continue;
    wanted.set(piece, (wanted.get(piece) ?? 0) + 1);
    checked++;
  }
  const lost = {};
  const suspect = {};
  const pieces = {};
  for (const [name, file] of Object.entries(files)) {
    if (file === null) { lost[name] = suspect[name] = null; continue; }
    let sure = 0;
    let maybe = 0;
    pieces[name] = [];
    for (const [piece, times] of wanted) {
      const now = occurrences(file, piece);
      if (times > now) pieces[name].push(piece);
      sure += Math.max(0, times - now);
      maybe += Math.min(times, Math.max(0, occurrences(source, piece) - now));
    }
    lost[name] = sure;
    suspect[name] = maybe;
  }
  return { checked, lost, suspect, pieces };
}

let lastWindow = null;
/** The window of the last page studio() opened closed (jsdom keeps it otherwise). */
export const closePages = () => lastWindow?.close();

/**
 * A page on file `source`'s view (named `name`), its commits written both ways: { source, view, mapped, document, map,
 * commits, records, reopen(), commit(label) -> record | null }. Each record: { doc, label, ms, refused, steps, rounds,
 * whole, inplace (lineDelta of each against the file before), sameView (the in-place file's view is the whole one's),
 * wholeReopensAsTarget, untouched, lostWhole, lostInplace, lostPieces, splices }. The page goes on from the in-place file
 * (the whole one where it refused).
 */
export function studio(source, name, { finish = FINISH } = {}) {
  const state = { source, name, records: [] };
  state.reopen = () => {
    lastWindow?.close();
    state.mapped = mappedView(state.source, { finish });
    state.view = state.mapped.text;
    const { html, map } = instrument(state.view);
    const window = new JSDOM(html).window;
    lastWindow = window;
    const { document } = window;
    const baselines = new Map();
    for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
    let layout = captureLayout(document, map);
    Object.assign(state, { document, map });
    state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
    return state;
  };
  state.commit = (label) => {
    const built = state.commits.build();
    if (!built) return null;
    const receipt = commitEdits({ current: state.view, ...built.request, opening: state.view, seal });
    const result = receipt.text;
    if (result === state.view) return null;
    const before = state.source;
    const whole = wholePut(before, { text: state.view }, result, { finish });
    const t0 = performance.now();
    const inplace = inPlacePut(before, { text: state.view }, result, { finish, mapped: state.mapped });
    const ms = performance.now() - t0;
    const target = finish(result);
    const wholeView = shownSource(whole.file, { finish }).text;
    const record = {
      doc: name, label, ms: Math.round(ms),
      wholeReopensAsTarget: wholeView === target,
      refused: inplace.refused ? inplace.refused.map((r) => r.why ?? r.reason).join(",") : null,
      steps: inplace.steps ?? null,
      rounds: inplace.rounds,
      whole: lineDelta(before, whole.file),
      inplace: inplace.refused ? null : lineDelta(before, inplace.file),
      sameView: inplace.refused ? null : inplace.view.text === wholeView && shownSource(inplace.file, { finish }).text === wholeView,
      splices: inplace.splices ?? [],
    };
    const lost = untouchedLost(before, state.view, state.mapped.origin, result, { whole: whole.file, inplace: inplace.refused ? null : inplace.file });
    record.untouched = lost.checked;
    record.lostWhole = lost.lost.whole;
    record.lostInplace = lost.lost.inplace;
    record.suspectInplace = lost.suspect.inplace;
    record.lostPieces = lost.pieces.inplace ?? [];
    // Whether a splice reached an element the design couples (coupledRanges), and, block by block, which lost untouched blocks
    // are none of such an element (the first review's low 5: one coupled splice never hides the loss of another block).
    const coupled = coupledRanges(before);
    record.coupled = (inplace.splices ?? []).some(({ start, end }) => coupled.some(([from, to]) => start < to && end > from));
    record.lostUncoupled = record.lostPieces.filter((piece) => !coupled.some(([from, to]) => before.slice(from, to).includes(piece))).length;
    if (inplace.refused) record.refusedAt = inplace.refused[0];
    state.records.push(record);
    state.source = inplace.refused ? whole.file : inplace.file;
    state.mapped = mappedView(state.source, { finish });
    state.view = state.mapped.text;
    try {
      state.commits.apply(built.pending, receipt);
    } catch {}
    return record;
  };
  return state.reopen();
}

// ---------- the edits (tests/unit/markdown-put.mjs G2 and G3, and a table's) ----------

export const WORDS_TYPED = ["改", "word", "新的字", "x", "数据", "Ab", "！", "，", "“引”"];
export const hosts = (s) => [...s.document.querySelectorAll("main [data-ge-block]")].filter((host) => host.getAttribute("contenteditable") === "true" && host.getAttribute("data-ge-kind") !== "tex");
const flowHosts = (s) => hosts(s).filter((host) => host.getAttribute("data-ge-kind") === "flow" && host.textContent.trim().length > 1);
export const units = (s) => [...s.document.querySelectorAll("main [data-ge-unit]")];
/** A text node of `host` to type in (none in an atom), at random. */
export const textNodeOf = (host, { pick }) => {
  const walker = host.ownerDocument.createTreeWalker(host, 4);
  const found = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement.closest("[data-ge-atom]") && node.data.length > 1) found.push(node);
  return found.length ? pick(found) : null;
};
const tables = (s) => [...s.document.querySelectorAll("main .doc-table-wrap")];
/** `typed` typed right after `words` in the block of page `s` that holds them (its text node that does): whether it was. */
export function typeAfter(s, words, typed) {
  for (const host of hosts(s)) {
    const walker = host.ownerDocument.createTreeWalker(host, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.includes(words)) continue;
      node.data = node.data.replace(words, words + typed);
      return true;
    }
  }
  return false;
}

/** The structural edits a run picks from, each (s, rng) -> whether it did something. */
export const OPS = {
  type(s, rng) {
    const host = rng.pick(hosts(s));
    const node = host && textNodeOf(host, rng);
    if (!node) return false;
    const place = Math.floor(rng.random() * node.data.length);
    node.data = node.data.slice(0, place) + rng.pick(WORDS_TYPED) + node.data.slice(place);
    return true;
  },
  erase(s, rng) {
    const host = rng.pick(hosts(s));
    const node = host && textNodeOf(host, rng);
    if (!node) return false;
    const place = 1 + Math.floor(rng.random() * (node.data.length - 1));
    node.data = node.data.slice(0, place) + node.data.slice(place + 1 + Math.floor(rng.random() * 2));
    return true;
  },
  split(s, rng) {
    const host = rng.pick(flowHosts(s));
    const node = host && textNodeOf(host, rng);
    if (!node) return false;
    const range = s.document.createRange();
    range.setStart(node, 1 + Math.floor(rng.random() * (node.data.length - 1)));
    splitBlock(host, range);
    return true;
  },
  merge(s, rng) {
    const host = rng.pick(flowHosts(s));
    return Boolean(host && mergeWithPrevious(host));
  },
  move(s, rng) {
    const top = units(s).filter((unit) => unit.parentElement.tagName === "MAIN");
    const [a, b] = [rng.pick(top), rng.pick(top)];
    if (!a || !b || a === b) return false;
    if (rng.random() < 0.5) b.before(a);
    else b.after(a);
    return true;
  },
  moveNear(s, rng) {
    const unit = rng.pick(units(s).filter((each) => each.nextElementSibling?.hasAttribute("data-ge-unit")));
    if (!unit) return false;
    unit.nextElementSibling.after(unit);
    return true;
  },
  moveItem(s, rng) {
    const items = [...s.document.querySelectorAll("main li[data-ge-unit]")];
    const [a, b] = [rng.pick(items), rng.pick(items)];
    if (!a || !b || a === b || a.contains(b) || b.contains(a)) return false;
    b.after(a);
    return true;
  },
  indent(s, rng) {
    const item = rng.pick([...s.document.querySelectorAll("main li")]);
    return Boolean(item && indentItem(item).focus);
  },
  outdent(s, rng) {
    const item = rng.pick([...s.document.querySelectorAll("main li li")]);
    return Boolean(item && outdentItem(item).focus);
  },
  convert(s, rng) {
    const host = rng.pick(flowHosts(s));
    if (!host) return false;
    convertBlock(host, rng.pick(["paragraph", "heading2", "heading3", "bullets", "numbers", "todo", "quote"]));
    return true;
  },
  convertList(s, rng) {
    const list = rng.pick([...s.document.querySelectorAll("main ul, main ol")]);
    if (!list) return false;
    convertContainer(list, rng.pick(["bullets", "numbers", "todo"]));
    return true;
  },
  remove(s, rng) {
    const unit = rng.pick(units(s));
    if (!unit) return false;
    removeUnit(unit);
    return true;
  },
  insert(s, rng) {
    const anchor = rng.pick(units(s).filter((unit) => unit.parentElement.tagName === "MAIN" || unit.tagName === "LI"));
    if (!anchor) return false;
    const made = newHost(s.document, anchor.tagName === "LI" ? "item" : "paragraph");
    made.textContent = rng.pick(["新的一段", "New words", "插入的项", "x y"]);
    anchor.after(made);
    return true;
  },
  tick(s, rng) {
    const item = rng.pick([...s.document.querySelectorAll("main ul.doc-todo > li")]);
    if (!item) return false;
    item.toggleAttribute("data-checked");
    return true;
  },
  // A 批注 on a block without an id: the page names it (commits.idFor), the next commit gives it the id alone.
  annotate(s, rng) {
    const unit = rng.pick(units(s).filter((each) => !each.hasAttribute("data-block-id")));
    if (!unit) return false;
    return Boolean(s.commits.idFor(unit));
  },
  title(s, rng) {
    const host = s.document.querySelector("main .doc-title[data-ge-block]");
    const node = host && textNodeOf(host, rng);
    if (!node) return false;
    node.data += rng.pick(WORDS_TYPED);
    return true;
  },
  row(s, rng) {
    const table = rng.pick(tables(s));
    if (!table) return false;
    const rows = table.querySelectorAll("tr").length;
    const row = insertRow(table, Math.max(1, Math.floor(rng.random() * rows)));
    if (row?.cells?.[0]) row.cells[0].textContent = "新行";
    return true;
  },
  column(s, rng) {
    const table = rng.pick(tables(s));
    if (!table) return false;
    const cols = table.querySelector("tr")?.cells.length ?? 1;
    const cells = insertColumn(table, Math.floor(rng.random() * cols));
    if (cells?.[0]) cells[0].textContent = "新列";
    return true;
  },
  dropRow(s, rng) {
    const table = rng.pick(tables(s));
    if (!table) return false;
    const rows = table.querySelectorAll("tr").length;
    if (rows < 3) return false;
    const at = 1 + Math.floor(rng.random() * (rows - 1));
    return removeRows(table, at, at) !== false;
  },
  shiftRow(s, rng) {
    const table = rng.pick(tables(s));
    if (!table) return false;
    const rows = table.querySelectorAll("tr").length;
    if (rows < 3) return false;
    return moveRow(table, 1 + Math.floor(rng.random() * (rows - 1)), 1 + Math.floor(rng.random() * (rows - 1))) !== false;
  },
};

/** A unit deleted and the delete undone (its siblings put back as they were), two commits: the last record, or null. */
export function undoDelete(s, rng) {
  const unit = rng.pick(units(s));
  if (!unit) return null;
  const parent = unit.parentElement;
  const kids = [...parent.childNodes];
  removeUnit(unit);
  if (!s.commit("delete (to undo)")) return null;
  parent.replaceChildren(...kids);
  return s.commit("undo delete");
}

/**
 * The ranges [start, end) of `file` an edit may rewrite whole by the design's inherent couplings (3.4 of the design: one
 * element of the file made two blocks): a natural table with a caption (its caption made a note above it), a GFM task
 * list (its items' boxes), and anything moved (written anew where it goes).
 */
export function coupledRanges(file) {
  const ranges = [];
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      const loc = child.sourceCodeLocation;
      if (child.tagName === "table" && loc && (child.childNodes ?? []).some((each) => each.tagName === "caption")) ranges.push([loc.startOffset, loc.endOffset]);
      if ((child.tagName === "ul" || child.tagName === "ol") && loc && (child.childNodes ?? []).some((li) => li.tagName === "li" && (li.childNodes ?? []).some((each) => each.tagName === "input"))) ranges.push([loc.startOffset, loc.endOffset]);
      walk(child.tagName === "template" ? child.content : child);
    }
  };
  walk(parse(file, { sourceCodeLocationInfo: true }));
  return ranges;
}

/** A run of the edits on `original` (named `name`): G2 (words typed, each from the file), A (a 批注's id), G3 (`runs` of `steps` random edits). Its records. */
export function measure(original, name, { runs = 2, steps = 6, words = 12, annotations = 6, seed = 20261207, finish = FINISH } = {}) {
  const rng = seeded(seed);
  const records = [];
  const opened = studio(original, name, { finish });
  const count = hosts(opened).length;
  const every = Math.max(1, Math.ceil(count / words));
  for (let index = 0; index < count; index += every) {
    const s = index === 0 ? opened : studio(original, name, { finish });
    const host = hosts(s)[index];
    const node = host && textNodeOf(host, rng);
    if (!node) continue;
    const place = 1 + Math.floor(rng.random() * Math.max(1, node.data.length - 1));
    node.data = node.data.slice(0, place) + rng.pick(WORDS_TYPED) + node.data.slice(place);
    try {
      const made = s.commit(`G2 host ${index} (${host.getAttribute("data-ge-kind")})`);
      if (made) made.group = "G2";
    } catch (error) {
      s.records.push({ doc: name, label: `G2 host ${index}`, error: error.message.slice(0, 200) });
    }
    records.push(...s.records);
  }
  {
    const probe = studio(original, name, { finish });
    const bare = units(probe).filter((each) => !each.hasAttribute("data-block-id")).length;
    const step = Math.max(1, Math.ceil(bare / annotations));
    for (let index = 0; index < bare; index += step) {
      const s = studio(original, name, { finish });
      const unit = units(s).filter((each) => !each.hasAttribute("data-block-id"))[index];
      if (!unit || !s.commits.idFor(unit)) continue;
      try {
        const made = s.commit(`A annotate unit ${index} (${unit.tagName.toLowerCase()})`);
        if (made) made.group = "A";
      } catch (error) {
        s.records.push({ doc: name, label: `A annotate ${index}`, error: error.message.slice(0, 200) });
      }
      records.push(...s.records);
    }
  }
  for (let run = 0; run < runs; run++) {
    const s = studio(original, name, { finish });
    for (let step = 0; step < steps; step++) {
      const op = rng.pick([...Object.keys(OPS), "undo"]);
      const before = s.records.length;
      try {
        if (op === "undo") undoDelete(s, rng);
        else if (OPS[op](s, rng)) s.commit(`G3 run ${run} step ${step} ${op}`);
      } catch (error) {
        if (!/is not a function|Cannot read|null/.test(error.message)) s.records.push({ doc: name, label: `G3 run ${run} step ${step} ${op}`, error: error.message.slice(0, 200) });
      }
      for (const record of s.records.slice(before)) Object.assign(record, { group: "G3", op });
      try {
        s.reopen();
      } catch (error) {
        s.records.push({ doc: name, label: `reopen after ${op}`, error: error.message.slice(0, 200) });
        break;
      }
    }
    records.push(...s.records);
    records.push({ doc: name, label: `G3 run ${run} session`, session: true, inplace: lineDelta(original, s.source), whole: s.source === original ? { lines: 0, bytes: 0 } : lineDelta(original, shownSource(s.source, { finish }).text) });
  }
  closePages();
  return records;
}

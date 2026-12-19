// Usage: node tests/probes/markdown-corpus.mjs [--repo <checkout>] [--readmes 1500] [--edits 3] [--structure 0] [--edit-limit 100000] [--seed 1] [--slice <from>:<to>] [--out <file.json>] [--trace]
//
// --structure N (P2a-2): on each document (up to --edit-limit bytes), N random structural changes through the page
// (split, join, move a block or an item, indent, outdent, turn into, turn a list another kind, delete, insert, tick a
// to-do, a delete undone), each written by put: how many written, refused and why, whether the new file's view is the
// engine's result, and how many units a write did not touch lost their bytes (must be 0). jsdom keeps memory of
// every page it opened (about a megabyte each, closed or not): --slice runs a part of the corpus (its documents from
// <from> up to <to>, in the order the corpus is read) so that a long run can be split over several processes.
//
// The P0 probe of the Markdown format: reads a corpus of real
// Markdown, writing nothing of it, and measures what the plan's exit asks: the time of a parse and a render (p50, p95,
// max), G1 (the view the same twice, natural HTML's fixed point, an id on every unit), how exactly the map lines up
// with the source (and why not, where not), random text edits through the real page and commitEdits written back by put
// (written, inside their block's source, refused and why), and how many documents hold a quote with a list or code in
// it, or a picture amid a paragraph's words. The corpus: the checkout's docs/, notes/ (the user's untracked files too),
// skills/ and README.md (--repo: the main checkout, also when run from a worktree), and the README.md of up to
// --readmes packages in node_modules. Not part of kit:check.
import "../unit/workspace-env.mjs";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { JSDOM } from "jsdom";
import { captureLayout, mergeWithPrevious, newHost, prepareBlock, splitBlock } from "../../src/editor/page/core.mjs";
import { convertBlock, convertContainer } from "../../src/editor/page/convert.mjs";
import { indentItem, outdentItem } from "../../src/editor/components/list/page.mjs";
import { createCommits } from "../../src/editor/page/commit.mjs";
import { removeUnit } from "../unit/page-harness.mjs";
import { normalForm } from "../../src/formats/markdown/inline.mjs";
import { commitEdits, hashOf, instrument, shownSource } from "../../src/editor/source.mjs";
import { scan } from "../../src/editor/source/blocks.mjs";
import { parseMarkdown, put } from "../../src/formats/markdown/index.mjs";
import { renderView } from "../../src/formats/markdown/render.mjs";
import { tokensOf } from "../../src/formats/markdown/inline.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const inWorktree = /[\\/]\.claude[\\/]worktrees[\\/]/.test(projectRoot);
const repo = path.resolve(flag("--repo", inWorktree ? path.resolve(projectRoot, "..", "..", "..") : projectRoot));
const readmeCount = Number(flag("--readmes", 1500));
const editsPerDoc = Number(flag("--edits", 3));
const structurePerDoc = Number(flag("--structure", 0));
let seed = Number(flag("--seed", 1));
const out = flag("--out", null);
const trace = process.argv.includes("--trace");
const editLimit = Number(flag("--edit-limit", 100_000)); // the random edits open the page in jsdom: documents up to this many bytes
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (list) => list[Math.floor(random() * list.length)];

// ---------- the corpus ----------
const SKIP_DIRS = new Set(["node_modules", ".git", "release", ".claude", ".proto", "public"]);
function walk(directory, found = []) {
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, found);
    } else if (/\.(md|markdown)$/i.test(entry.name)) found.push(full);
  }
  return found;
}
const repoFiles = [...walk(path.join(repo, "docs")), ...walk(path.join(repo, "notes")), ...walk(path.join(repo, "skills")), path.join(repo, "README.md")].filter((file) => fs.existsSync(file));

function packages(modules) {
  const dirs = [];
  let entries = [];
  try {
    entries = fs.readdirSync(modules, { withFileTypes: true });
  } catch {
    return dirs;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (entry.name.startsWith(".")) continue;
    const full = path.join(modules, entry.name);
    if (entry.name.startsWith("@")) {
      for (const inner of fs.readdirSync(full, { withFileTypes: true })) dirs.push(path.join(full, inner.name));
    } else dirs.push(full);
  }
  return dirs;
}
const modules = path.join(repo, "node_modules");
const packageDirs = packages(modules);
for (const dir of [...packageDirs]) packageDirs.push(...packages(path.join(dir, "node_modules")));
const seen = new Set();
const readmes = [];
for (const dir of packageDirs) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    continue;
  }
  const name = names.find((each) => /^readme\.(md|markdown)$/i.test(each));
  if (!name) continue;
  const file = path.join(dir, name);
  const text = fs.readFileSync(file);
  const key = hashOf(text.toString("latin1"));
  if (seen.has(key)) continue;
  seen.add(key);
  readmes.push(file);
}
// A sample of them the same on every run: ordered by a hash of their path.
readmes.sort((a, b) => hashOf(path.relative(modules, a)).localeCompare(hashOf(path.relative(modules, b))));
const slice = flag("--slice", null)?.split(":").map(Number) ?? null;
const corpus = [...repoFiles.map((file) => ({ file, group: "repo" })), ...readmes.slice(0, readmeCount).map((file) => ({ file, group: "readme" }))].slice(slice?.[0] ?? 0, slice?.[1] ?? Infinity);

// ---------- measuring ----------
const decoder = new TextDecoder("utf-8", { fatal: true });
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0;
};
const tally = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
const seal = (source) => hashOf(`probe:${source}`);

const result = {
  repo,
  files: { repo: 0, readme: 0, skipped: { large: 0, notUtf8: 0 } },
  time: { all: [], repo: [], readme: [] },
  bytes: [],
  g1: { docs: 0, deterministic: 0, fixedPoint: 0, allIds: 0, putSame: 0, locked: 0, failures: [] },
  map: { texts: 0, aligned: 0, chars: 0, charMismatches: 0, imprecise: new Map(), samples: [] },
  edits: { tried: 0, written: 0, inside: 0, outside: [], refused: new Map(), refusedWhy: new Map(), refusedTyped: { letters: 0, punctuation: 0, deletion: 0 }, writtenTyped: { letters: 0, punctuation: 0, deletion: 0 }, engine: new Map(), tiers: new Map(), normalized: 0, putTime: [], samples: [] },
  shapes: { quoteWithListOrCode: 0, quoteWithListOrCodeCount: 0, pictureInParagraph: 0, pictureInParagraphCount: 0, badgeRows: 0, byGroup: {}, raw: new Map(), atoms: new Map() },
  structure: { tried: 0, written: 0, refused: new Map(), refusedSteps: 0, byOp: new Map(), disagree: [], outsideUnits: 0, outside: [], putTime: [], samples: [] },
  crashes: [],
};

// What a document's syntax tree holds of the two shapes the plan asks about.
function shapesOf(tree) {
  let quotes = 0;
  let pictures = 0;
  let badges = 0;
  const has = (node, types) => (node.children ?? []).some((child) => types.includes(child.type) || has(child, types));
  const visit = (node) => {
    if (node.type === "blockquote" && has(node, ["list", "code"])) quotes++;
    if (node.type === "paragraph") {
      const images = [];
      const collect = (inner) => (inner.children ?? []).forEach((child) => (child.type === "image" || child.type === "imageReference" ? images.push(child) : collect(child)));
      collect(node);
      const alone = node.children.length === 1 && (images.length === 1) && (node.children[0] === images[0] || ((node.children[0].type === "link" || node.children[0].type === "linkReference") && node.children[0].children.length === 1));
      if (images.length > 0 && !alone) pictures++;
      if (images.length >= 2) badges++;
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return { quotes, pictures, badges };
}

// Why a node's map does not line up: what is around it.
function imprecision(md, { type, at }) {
  const start = md.lastIndexOf("\n", at) + 1;
  const end = md.indexOf("\n", at) === -1 ? md.length : md.indexOf("\n", at);
  const line = md.slice(start, end);
  const span = md.slice(at, Math.min(md.length, at + 400));
  const parts = [type];
  if (/\t/.test(line) || (type === "code" && /\t/.test(span))) parts.push("tab");
  if (/^[ \t]*>/.test(line)) parts.push("quote");
  if (/^[ \t]*(?:[-+*]|\d+[.)])[ \t]/.test(line) || /^ {2,}\S/.test(line)) parts.push("list");
  if (/\r/.test(span)) parts.push("cr");
  return parts.join("+");
}

// A page opened on a view, as tests/unit/markdown-lens.mjs opens one.
function openPage(state) {
  const { html, map } = instrument(state.view.text);
  state.window?.close(); // the page before: jsdom keeps every window it made until closed
  state.window = new JSDOM(html).window;
  const { document } = state.window;
  const baselines = new Map();
  for (const block of map.blocks) baselines.set(block.id, prepareBlock(document.querySelector(`[data-ge-block="${block.id}"]`), block));
  let layout = captureLayout(document, map);
  state.document = document;
  state.map = map;
  state.opening = state.view.text;
  state.commits = createCommits({ root: document, map, baselines, units: new Map(), boxes: new Map(), getLayout: () => layout, setLayout: (next) => (layout = next) });
}

const LETTERS = [..."数据改新字测试文档abcxyzABC0123"];
const PUNCTUATION = [..."，。！？、,.!?-_*()[]#`<>&|~$:/'\""];
function typed() {
  const length = 1 + Math.floor(random() * 4);
  const punctuation = random() < 0.35;
  let text = "";
  for (let index = 0; index < length; index++) text += punctuation && random() < 0.5 ? pick(PUNCTUATION) : pick(LETTERS);
  if (random() < 0.15) text = ` ${text}`;
  return { text, punctuation: /[^\p{L}\p{N} ]/u.test(text) };
}

// What a refused edit did, by the words of its block before (the view's) and after (the engine's): words typed into
// an address GFM links by itself (the link's words are its address: the address would change too), a space at an
// edge of the block or of a line (Markdown keeps none there), or something else.
function refusedWhy(viewText, resultText, index) {
  if (!Number.isInteger(index)) return { what: "no block" };
  const [was, now] = [scan(viewText).blocks[index], scan(resultText).blocks[index]];
  const before = viewText.slice(was.innerStart, was.innerEnd);
  const after = resultText.slice(now.innerStart, now.innerEnd);
  const plain = (html) => tokensOf(html).filter((token) => token.t === "c").map((token) => token.ch).join("");
  const [a, b] = [plain(before), plain(after)];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let tail = 0;
  while (tail < a.length - start && tail < b.length - start && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const show = (text) => text.slice(Math.max(0, start - 30), start + 50);
  let at = 0;
  let what = "other";
  for (const token of tokensOf(before)) {
    if (token.t !== "c") continue;
    const link = /\/a\[href=([^\]]*)\]/.exec(token.style)?.[1];
    if (at >= start - 1 && at <= a.length - tail && link) {
      const words = tokensOf(before).filter((each) => each.t === "c" && each.style === token.style).map((each) => each.ch).join("");
      if (link === words || link.replace(/^(?:https?:\/\/|mailto:)/, "") === words.replace(/^(?:https?:\/\/|mailto:)/, "")) what = "address";
      break;
    }
    at++;
  }
  if (what === "other" && (/^\s|\s$/.test(b) && !/^\s|\s$/.test(a))) what = "edge space";
  if (what === "other" && /(?:https?:\/\/|www\.)\S*$/.test(b.slice(0, start)) && !/\s/.test(b.slice(start, b.length - tail))) what = "address";
  return { what, before: show(a), after: show(b) };
}

const changed = (before, after) => {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let tail = 0;
  while (tail < before.length - start && tail < after.length - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return { start, end: before.length - tail };
};

function randomEdits(file, name, view) {
  const state = { md: file, view };
  try {
    editRounds(state, name);
  } finally {
    state.window?.close();
  }
}

function editRounds(state, name) {
  openPage(state);
  let reopen = false;
  for (let round = 0; round < editsPerDoc; round++) {
    if (reopen) {
      openPage(state);
      reopen = false;
    }
    const scanned = scan(state.view.text);
    const byAt = new Map(scanned.blocks.map((block) => [block.innerStart, block]));
    const candidates = state.view.blocks.filter((block) => (block.kind === "text" || block.kind === "code" || (block.kind === "title" && state.view.title.source === "heading")) && block.from.some((from) => from >= 0) && byAt.has(block.at));
    if (candidates.length === 0) return;
    const mapped = pick(candidates);
    const host = state.document.querySelector(`[data-ge-block="${byAt.get(mapped.at).id}"]`);
    if (!host) continue;
    const texts = [];
    const walker = state.document.createTreeWalker(host, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement.closest("[data-ge-atom]") && node.data.length > 0) texts.push(node);
    if (texts.length === 0) continue;
    const node = pick(texts);
    const at = Math.floor(random() * (node.data.length + 1));
    const deleting = random() < 0.3 && node.data.length > 1;
    let kind;
    if (deleting) {
      node.data = node.data.slice(0, at) + node.data.slice(Math.min(node.data.length, at + 1 + Math.floor(random() * 3)));
      kind = "deletion";
    } else {
      const words = typed();
      node.data = node.data.slice(0, at) + words.text + node.data.slice(at);
      kind = words.punctuation ? "punctuation" : "letters";
    }
    const built = state.commits.build();
    if (!built) continue;
    result.edits.tried++;
    const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
    const statuses = receipt.texts.map((entry) => entry.status).filter((status) => status !== "applied");
    if (statuses.length) {
      tally(result.edits.engine, statuses.join(","));
      reopen = true;
      continue;
    }
    const started = performance.now();
    const written = put(state.md, state.view, receipt.text);
    result.edits.putTime.push(performance.now() - started);
    if (written.refused) {
      const reason = written.refused.map((entry) => entry.reason).join(",");
      const why = refusedWhy(state.view.text, receipt.text, written.refused[0]?.block);
      tally(result.edits.refused, `${reason} (${kind})`);
      tally(result.edits.refusedWhy, why.what);
      result.edits.refusedTyped[kind]++;
      if (result.edits.samples.length < 60 && reason !== "edge") result.edits.samples.push({ file: name, reason, kind, what: why.what, before: why.before, after: why.after });
      reopen = true;
      continue;
    }
    result.edits.written++;
    result.edits.writtenTyped[kind]++;
    tally(result.edits.tiers, written.tier);
    if (written.normalized.length) result.edits.normalized++;
    const before = parseMarkdown(state.md).md;
    const span = changed(before, parseMarkdown(written.file).md);
    const unitId = host.closest("[data-ge-unit]")?.getAttribute("data-block-id");
    const range = state.view.units.find((each) => each.id === unitId) ?? state.view.title;
    if (span.start >= range.start && span.end <= range.end) result.edits.inside++;
    else result.edits.outside.push({ file: name, span, range: [range.start, range.end] });
    state.md = written.file;
    state.view = written.view;
    state.commits.apply(built.pending, receipt);
    if (written.normalized.length) reopen = true;
  }
}

// ---------- random structural changes (P2a-2) ----------

// The units a write did not touch that lost their bytes (touched: a unit whose markup or words differ between the view
// and the engine's result, one gone, a box whose units changed and its units from where its lists part to where they
// meet again, a list beside such a change): as tests/unit/markdown-put.mjs counts.
function unitsOutside(before, beforeView, file, resultText) {
  const md = parseMarkdown(before).md;
  const lineOf = (offset) => md.slice(0, offset).split("\n").length - 1;
  const [was, now] = [scan(beforeView.text), scan(resultText)];
  const outer = (scanned, text) => new Map(scanned.units.map((unit) => [unit.blockId, text.slice(unit.node.sourceCodeLocation.startOffset, unit.node.sourceCodeLocation.endOffset).replace(/>\s+</g, "><")]));
  const [a, b] = [outer(was, beforeView.text), outer(now, resultText)];
  const kids = (scanned) => {
    const found = new Map();
    for (const unit of [...scanned.units].sort((x, y) => x.elStart - y.elStart)) {
      const parent = unit.parent === null ? "main" : scanned.units[unit.parent].blockId;
      found.set(parent, [...(found.get(parent) ?? []), unit.blockId]);
    }
    return found;
  };
  const [ka, kb] = [kids(was), kids(now)];
  const tags = new Map(was.units.map((unit) => [unit.blockId, unit.tag]));
  const touched = new Set();
  for (const [id, html] of a) if (b.get(id) !== html) touched.add(id);
  for (const parent of new Set([...ka.keys(), ...kb.keys()])) {
    const [x, y] = [ka.get(parent) ?? [], kb.get(parent) ?? []];
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    touched.add(parent);
    let head = 0;
    while (head < x.length && head < y.length && x[head] === y[head]) head++;
    let tail = 0;
    while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
    for (const id of x.slice(head, x.length - tail)) touched.add(id);
    // A list beside the change may take the other marker, so as not to run into a list now beside it (4 of the plan).
    for (const id of [x[head - 1], x[x.length - tail]]) if (id && /^(?:ul|ol)$/.test(tags.get(id) ?? "")) touched.add(id);
  }
  // Every other unit that holds no unit keeps its bytes: its source (an item's past its marker and box, each line's prefix of
  // spaces and > aside) is in the new file as often as such units held it before (a line diff cannot say this where
  // lines repeat). The count of those lost.
  void lineOf;
  const parentOf = new Map(was.units.map((unit) => [unit.blockId, unit.parent === null ? null : was.units[unit.parent].blockId]));
  const strip = (text) => text.split("\n").map((line) => line.replace(/^[ \t>]*/, "")).join("\n");
  const changedSelf = (id) => touched.has(id) && (!ka.has(id) || !b.has(id));
  const within = (id) => {
    for (let at = id; at; at = parentOf.get(at)) if (changedSelf(at) || (at !== id && touched.has(at) && !/^(?:ul|ol|li|blockquote)$/.test(tags.get(at) ?? ""))) return true;
    return false;
  };
  const want = new Map();
  beforeView.units.forEach((unit, ordinal) => {
    if (touched.has(unit.id) || within(unit.id) || beforeView.units.some((each) => each.parent === ordinal)) return;
    const start = unit.type === "listItem" ? md.slice(unit.start).match(/^(?:[-+*]|\d{1,9}[.)])[ \t]*(?:\[[ xX]\][ \t]*)?/)[0].length + unit.start : unit.start;
    const text = strip(md.slice(start, unit.end)).trim();
    if (text) want.set(text, (want.get(text) ?? 0) + 1);
  });
  const stripped = strip(parseMarkdown(file).md);
  let lost = 0;
  for (const [text, count] of want) {
    let found = 0;
    for (let at = stripped.indexOf(text); at >= 0 && found < count; at = stripped.indexOf(text, at + 1)) found++;
    lost += count - found;
  }
  return lost;
}

// Whether the new file's view is the engine's result: the same units in the same places, the same words in every
// block (as the page would write them; a bare address's link by its words).
function agreesWith(file, viewOptions, ids, resultText) {
  const mine = renderView(parseMarkdown(file), { ...viewOptions, ids }).text;
  const [a, b] = [scan(mine), scan(resultText)];
  const order = (scanned) => [...scanned.units].sort((x, y) => x.elStart - y.elStart).map((unit) => `${unit.blockId}:${unit.tag}:${unit.parent === null ? "-" : scanned.units[unit.parent].blockId}`).join("|");
  if (order(a) !== order(b)) return false;
  const blocks = (scanned, text) => [...scanned.blocks].sort((x, y) => x.innerStart - y.innerStart).map((block) => normalForm(text.slice(block.innerStart, block.innerEnd), { trim: block.kind !== "code" && block.kind !== "tex" }).replace(/a\[href=[^\]]*\]/g, "a")).join("\n\n");
  return blocks(a, mine) === blocks(b, resultText);
}

const STRUCTURE_WORDS = ["新的一段", "New words", "插入的项", "x y"];
const unitsOf = (document) => [...document.querySelectorAll("main [data-ge-unit]")];
const flowHosts = (document) => [...document.querySelectorAll("[data-ge-block]")].filter((host) => host.getAttribute("data-ge-kind") === "flow" && host.textContent.trim().length > 1);
const textNodeOf = (host) => {
  const walker = host.ownerDocument.createTreeWalker(host, 4);
  const found = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement.closest("[data-ge-atom]") && node.data.length > 1) found.push(node);
  return found.length ? pick(found) : null;
};
const STRUCTURE_OPS = {
  split(document) {
    const host = pick(flowHosts(document));
    const node = host && textNodeOf(host);
    if (!node) return false;
    const range = document.createRange();
    range.setStart(node, 1 + Math.floor(random() * (node.data.length - 1)));
    splitBlock(host, range);
    return true;
  },
  join(document) {
    const host = pick(flowHosts(document));
    return Boolean(host && mergeWithPrevious(host));
  },
  move(document) {
    const top = unitsOf(document).filter((unit) => unit.parentElement.tagName === "MAIN");
    const [a, b] = [pick(top), pick(top)];
    if (!a || !b || a === b) return false;
    if (random() < 0.5) b.before(a);
    else b.after(a);
    return true;
  },
  moveItem(document) {
    const items = [...document.querySelectorAll("main li[data-ge-unit]")];
    const [a, b] = [pick(items), pick(items)];
    if (!a || !b || a === b || a.contains(b)) return false;
    b.after(a);
    return true;
  },
  indent(document) {
    const item = pick([...document.querySelectorAll("main li")]);
    return Boolean(item && indentItem(item).focus);
  },
  outdent(document) {
    const item = pick([...document.querySelectorAll("main li li")]);
    return Boolean(item && outdentItem(item).focus);
  },
  turn(document) {
    const host = pick(flowHosts(document));
    if (!host) return false;
    convertBlock(host, pick(["paragraph", "heading2", "heading3", "bullets", "numbers", "todo", "quote"]));
    return true;
  },
  turnList(document) {
    const list = pick([...document.querySelectorAll("main ul, main ol")]);
    if (!list) return false;
    convertContainer(list, pick(["bullets", "numbers", "todo"]));
    return true;
  },
  remove(document) {
    const unit = pick(unitsOf(document));
    if (!unit) return false;
    removeUnit(unit);
    return true;
  },
  insert(document) {
    const anchor = pick(unitsOf(document).filter((unit) => unit.parentElement.tagName === "MAIN" || unit.tagName === "LI"));
    if (!anchor) return false;
    const made = newHost(document, anchor.tagName === "LI" ? "item" : "paragraph");
    made.textContent = pick(STRUCTURE_WORDS);
    anchor.after(made);
    return true;
  },
  tick(document) {
    const item = pick([...document.querySelectorAll("main ul.doc-todo > li")]);
    if (!item) return false;
    item.toggleAttribute("data-checked");
    return true;
  },
};

// One structural commit of the page `state` written by put: tallied; true when written.
function structureCommit(state, name, op, removed) {
  const built = state.commits.build();
  if (!built) return false;
  const receipt = commitEdits({ current: state.view.text, ...built.request, opening: state.opening, seal });
  if (receipt.units.some((entry) => entry.status !== "applied") || receipt.texts.some((entry) => entry.status !== "applied")) return false;
  result.structure.tried++;
  const counts = result.structure.byOp.get(op) ?? { tried: 0, written: 0 };
  counts.tried++;
  result.structure.byOp.set(op, counts);
  const started = performance.now();
  const written = put(state.md, state.view, receipt.text, { removed });
  result.structure.putTime.push(performance.now() - started);
  if (written.refused) {
    result.structure.refusedSteps++;
    for (const reason of new Set(written.refused.map((entry) => entry.reason))) tally(result.structure.refused, reason);
    if (result.structure.samples.length < 40) result.structure.samples.push({ file: name, op, reasons: [...new Set(written.refused.map((entry) => entry.reason))] });
    return false;
  }
  result.structure.written++;
  counts.written++;
  if (!agreesWith(written.file, state.view.options, written.view.ids, receipt.text) && result.structure.disagree.length < 20) result.structure.disagree.push({ file: name, op });
  const outside = unitsOutside(state.md, state.view, written.file, receipt.text);
  result.structure.outsideUnits += outside;
  if (outside && result.structure.outside.length < 20) result.structure.outside.push({ file: name, op, lines: outside });
  state.md = written.file;
  state.view = written.view;
  state.commits.apply(built.pending, receipt);
  state.opening = written.view.text;
  return true;
}

function structureRounds(file, name, view) {
  const state = { md: file, view };
  const removed = new Map();
  try {
    for (let round = 0; round < structurePerDoc; round++) {
      openPage(state);
      const op = pick([...Object.keys(STRUCTURE_OPS), "undo"]);
      try {
        if (op === "undo") {
          const unit = pick(unitsOf(state.document));
          if (!unit) continue;
          const parent = unit.parentElement;
          const kids = [...parent.childNodes];
          removeUnit(unit);
          if (!structureCommit(state, name, "remove", removed)) continue;
          parent.replaceChildren(...kids); // undone on the page that made it: the unit's source comes back
          structureCommit(state, name, "undo", removed);
          continue;
        }
        if (!STRUCTURE_OPS[op](state.document)) continue;
      } catch {
        continue; // a tool the page would not offer there
      }
      structureCommit(state, name, op, removed);
    }
  } finally {
    state.window?.close();
  }
}

// A few documents first, so the times measured are of a warmed-up process.
for (const { file } of corpus.slice(0, 5)) renderView(parseMarkdown(fs.readFileSync(file, "utf8")), { doc: "abcd1234", name: path.basename(file) });

let count = 0;
for (const { file, group } of corpus) {
  count++;
  if (count % 200 === 0) console.error(`${count} / ${corpus.length}`);
  const bytes = fs.readFileSync(file);
  if (bytes.length > 2_000_000) {
    result.files.skipped.large++;
    continue;
  }
  let text;
  try {
    text = decoder.decode(bytes);
  } catch {
    result.files.skipped.notUtf8++;
    continue;
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) text = String.fromCharCode(0xfeff) + text; // TextDecoder takes the BOM off
  const name = path.relative(group === "repo" ? repo : modules, file).split(path.sep).join("/");
  result.files[group]++;
  const docStarted = performance.now();
  if (trace) console.error(`> ${name} (${bytes.length} bytes)`);
  try {
    const options = { doc: "abcd1234", name: path.basename(file) };
    const started = performance.now();
    const parsed = parseMarkdown(text);
    const view = renderView(parsed, options);
    const took = performance.now() - started;
    result.time.all.push(took);
    result.time[group].push(took);
    result.bytes.push(bytes.length);
    // G1
    result.g1.docs++;
    const again = renderView(parseMarkdown(text), options);
    const deterministic = again.text === view.text;
    const fixedPoint = shownSource(view.text).text === view.text;
    const scanned = scan(view.text);
    const allIds = scanned.units.every((unit) => unit.blockId);
    const putSame = put(text, view, view.text).file === text;
    if (scanned.locks.length) result.g1.locked++;
    result.g1.deterministic += deterministic;
    result.g1.fixedPoint += fixedPoint;
    result.g1.allIds += allIds;
    result.g1.putSame += putSame;
    if (!(deterministic && fixedPoint && allIds && putSame) && result.g1.failures.length < 30) {
      const shown = shownSource(view.text);
      result.g1.failures.push({ file: name, deterministic, fixedPoint, allIds, putSame, changes: shown.changes.slice(0, 3) });
    }
    // The map
    result.map.texts += view.stats.texts;
    result.map.aligned += view.stats.aligned;
    for (const entry of view.stats.imprecise) {
      const why = imprecision(parsed.md, entry);
      tally(result.map.imprecise, why);
      if (result.map.samples.length < 40) {
        const start = parsed.md.lastIndexOf("\n", entry.at) + 1;
        result.map.samples.push({ file: name, why, line: parsed.md.slice(0, entry.at).split("\n").length, text: parsed.md.slice(start, start + 120) });
      }
    }
    for (const block of view.blocks) {
      const shown = tokensOf(view.text.slice(block.at, block.end)).filter((token) => token.t === "c").map((token) => token.ch);
      if (shown.length !== block.from.length) {
        result.map.charMismatches += Math.abs(shown.length - block.from.length);
        continue;
      }
      for (let index = 0; index < block.from.length; index++) {
        const [from, to] = [block.from[index], block.to[index]];
        if (from < 0) continue;
        result.map.chars++;
        const source = parsed.md.slice(from, to);
        const ok = to - from === 1 && !/[\r\n]/.test(source) ? (source === String.fromCharCode(0) ? String.fromCharCode(0xfffd) : source) === shown[index] : /^\\.$|^&|[\r\n]/.test(source);
        if (!ok) result.map.charMismatches++;
      }
    }
    // Shapes
    const shapes = shapesOf(parsed.tree);
    if (shapes.quotes) result.shapes.quoteWithListOrCode++;
    if (shapes.pictures) result.shapes.pictureInParagraph++;
    if (shapes.badges) result.shapes.badgeRows++;
    const counts = (result.shapes.byGroup[group] ??= { docs: 0, quoteWithListOrCode: 0, pictureInParagraph: 0, badgeRows: 0 });
    counts.docs++;
    counts.quoteWithListOrCode += shapes.quotes ? 1 : 0;
    counts.pictureInParagraph += shapes.pictures ? 1 : 0;
    counts.badgeRows += shapes.badges ? 1 : 0;
    result.shapes.quoteWithListOrCodeCount += shapes.quotes;
    result.shapes.pictureInParagraphCount += shapes.pictures;
    for (const [kind, n] of Object.entries(view.stats.raw)) tally(result.shapes.raw, kind, n);
    for (const [kind, n] of Object.entries(view.stats.atoms)) tally(result.shapes.atoms, kind, n);
    // Random text edits
    const checked = performance.now();
    if (editsPerDoc > 0 && bytes.length < editLimit) randomEdits(text, name, view);
    if (structurePerDoc > 0 && bytes.length < editLimit) structureRounds(text, name, view);
    if (trace) console.error(`  checks ${Math.round(checked - docStarted)} ms, edits ${Math.round(performance.now() - checked)} ms`);
  } catch (error) {
    result.crashes.push({ file: name, error: String(error?.stack ?? error).split("\n").slice(0, 4).join(" | ") });
  }
}

const ms = (value) => Number(value.toFixed(2));
const summary = {
  repo,
  files: result.files,
  time: Object.fromEntries(Object.entries(result.time).map(([group, values]) => [group, { n: values.length, p50: ms(percentile(values, 50)), p95: ms(percentile(values, 95)), max: ms(Math.max(0, ...values)) }])),
  slowest: result.time.all.map((value, index) => [value, index]).sort((a, b) => b[0] - a[0]).slice(0, 5).map(([value, index]) => ({ ms: ms(value), bytes: result.bytes[index] })),
  g1: { ...result.g1, rate: { deterministic: result.g1.deterministic / result.g1.docs, fixedPoint: result.g1.fixedPoint / result.g1.docs, allIds: result.g1.allIds / result.g1.docs, putSame: result.g1.putSame / result.g1.docs } },
  map: { texts: result.map.texts, aligned: result.map.aligned, rate: result.map.aligned / result.map.texts, chars: result.map.chars, charMismatches: result.map.charMismatches, imprecise: Object.fromEntries([...result.map.imprecise].sort((a, b) => b[1] - a[1])), samples: result.map.samples },
  edits: {
    tried: result.edits.tried,
    written: result.edits.written,
    inside: result.edits.inside,
    outside: result.edits.outside.slice(0, 20),
    refusedRate: (result.edits.tried - result.edits.written - [...result.edits.engine.values()].reduce((a, b) => a + b, 0)) / result.edits.tried,
    refused: Object.fromEntries([...result.edits.refused].sort((a, b) => b[1] - a[1])),
    refusedWhy: Object.fromEntries([...result.edits.refusedWhy].sort((a, b) => b[1] - a[1])),
    byKind: { written: result.edits.writtenTyped, refused: result.edits.refusedTyped },
    engine: Object.fromEntries(result.edits.engine),
    tiers: Object.fromEntries(result.edits.tiers),
    normalized: result.edits.normalized,
    putTime: { p50: ms(percentile(result.edits.putTime, 50)), p95: ms(percentile(result.edits.putTime, 95)), max: ms(Math.max(0, ...result.edits.putTime)) },
    samples: result.edits.samples,
  },
  shapes: { ...result.shapes, raw: Object.fromEntries(result.shapes.raw), atoms: Object.fromEntries(result.shapes.atoms) },
  structure: {
    tried: result.structure.tried,
    written: result.structure.written,
    writtenRate: result.structure.tried ? result.structure.written / result.structure.tried : 0,
    refusedSteps: result.structure.refusedSteps,
    refused: Object.fromEntries([...result.structure.refused].sort((a, b) => b[1] - a[1])),
    byOp: Object.fromEntries(result.structure.byOp),
    disagree: result.structure.disagree,
    outsideUnits: result.structure.outsideUnits,
    outside: result.structure.outside,
    putTime: { p50: ms(percentile(result.structure.putTime, 50)), p95: ms(percentile(result.structure.putTime, 95)), max: ms(Math.max(0, ...result.structure.putTime)) },
    samples: result.structure.samples,
  },
  crashes: result.crashes,
};
const text = JSON.stringify(summary, null, 1);
if (out) fs.writeFileSync(out, text);
console.log(text);

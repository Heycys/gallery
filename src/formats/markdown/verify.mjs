import { parse } from "parse5";
import { documentOfScan, scan } from "../../editor/source/blocks.mjs";
import { linkOf, noItemEdges, spacedTokens, spells, styleParts, tokensOf, unmarked } from "./inline.mjs";

// The check of a write: the new Markdown's view, rendered
// with the ids carried over, against the engine's result. The units (ids, kinds, places), every element's tag and
// attributes (in any order: the engine writes them as it writes them) and the whitespace between blocks aside, must be
// the same; a text block's words the same, or for a block the write touched, the same but for the closed list of
// what Markdown writes otherwise: the order formats nest in and the same format side by side as one, <b> for
// <strong> and the like, a character reference for its character, the spaces at a block's edges (and the page's
// pads beside inline code and formulas, its spaces for non-breaking ones), a bare address's link going where its
// words say (a GFM autolink: its address is its words), and such a link where the engine has the address as plain
// words (an address the reader typed: GFM links it, no escape stops it; stage P2b, the user's 2026-12-06). Each link
// over the very words it covers (sameLinks, MF-6b): a bare address run on into the words after it is no match.

const BLOCK = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li", "ul", "ol", "blockquote", "div", "figure", "table", "thead", "tbody", "tr", "td", "th", "hr", "pre", "header", "main", "section", "figcaption", "details", "summary", "dl", "dt", "dd"]);

// An element's attributes in any order, its classes too; not what the view works out of the rest of the same unit (an
// Obsidian callout's default title, of its type: data-md-default, which the page changes with the type and no commit
// carries; the hash of a read-only block's source, data-md, which its words edited change: its preview is compared); a vault's
// status of Obsidian's on a done task (data-md-task-char), how the file writes its tick, as `[X]` and `[x]` are one tick to the page.
const DERIVED = new Set(["data-block-id", "data-md-default", "data-md", "data-md-task-char"]);
// A style's declarations in any order and spacing (an image's --doc-span: the view writes it as the engine does, but a
// declaration's spaces and a last semicolon are no difference).
const declarations = (style) => style.split(";").map((part) => part.trim()).filter(Boolean).map((part) => part.replace(/\s*:\s*/, ":")).sort().join(";");
const attributes = (node, parent = null) => taskAttributes(node, parent).filter((entry) => !DERIVED.has(entry.name))
  .map((entry) => `${entry.name}=${JSON.stringify(entry.name === "class" ? entry.value.split(/\s+/).filter(Boolean).sort().join(" ") : entry.name === "style" ? declarations(entry.value) : entry.value)}`).sort().join(" ");

// A task is the item's (li[data-md-task]: render.mjs), and an item of a to-do list is one: a bulleted list of tasks alone
// is a to-do list (ul.doc-todo) and a to-do list's item a task, however the engine wrote them (a list of plain items and
// tasks whose plain ones went, a plain item moved into a to-do list): compared so.
const TASK = "data-md-task";
const classList = (node) => (node.attrs?.find((entry) => entry.name === "class")?.value ?? "").split(/\s+/).filter(Boolean);
// Asked of a list once (md-parse-bound, 2026-12-12): each of its items asks it of its list (taskAttributes), which walked all the
// list's items for each of them, the square of a list's length (a list of 50,000 items: 199 s of a write's check).
const ALONE = new WeakMap();
const tasksAlone = (node) => {
  if (ALONE.has(node)) return ALONE.get(node);
  const items = (node.childNodes ?? []).filter((child) => child.tagName === "li");
  const alone = node.tagName === "ul" && classList(node).length === 0 && items.length > 0 && items.every((item) => item.attrs?.some((entry) => entry.name === TASK));
  ALONE.set(node, alone);
  return alone;
};
const todoList = (node) => node?.tagName === "ul" && (classList(node).includes("doc-todo") || tasksAlone(node));
function taskAttributes(node, parent) {
  let attrs = node.attrs ?? [];
  if (tasksAlone(node)) attrs = [...attrs.filter((entry) => entry.name !== "class"), { name: "class", value: "doc-todo" }];
  if (node.tagName === "li" && todoList(parent) && !attrs.some((entry) => entry.name === TASK)) attrs = [...attrs, { name: TASK, value: "" }];
  return attrs;
}

/**
 * A view's (or the engine's) structure: the units in document order [{ id, tag, kind, parent (its id) }], the text
 * blocks in document order [{ index (scan's), unit (the id of the unit it belongs to), inner }], and `shell`, the
 * main element written with each text block's words as a mark of its order and no whitespace between blocks.
 */
export function structureOf(text, scanned = scan(text)) {
  const units = [...scanned.units].sort((a, b) => a.elStart - b.elStart);
  const idOf = new Map(scanned.units.map((unit) => [unit.id, unit.blockId ?? `#${unit.id}`]));
  const blocks = [...scanned.blocks].sort((a, b) => a.innerStart - b.innerStart);
  const blockAt = new Map(blocks.map((block, order) => [block.innerStart, order]));
  const document = documentOfScan(scanned) ?? parse(text, { sourceCodeLocationInfo: true });
  let main = null;
  const find = (node) => {
    for (const child of node.childNodes ?? []) {
      if (main) return;
      if (child.tagName === "main") main = child;
      else find(child);
    }
  };
  find(document);
  const out = [];
  const write = (node) => {
    for (const child of node.childNodes ?? []) {
      if (child.nodeName === "#text") {
        if (child.value.trim() || !BLOCK.has(node.tagName)) out.push(child.value);
        continue;
      }
      if (child.nodeName === "#comment") continue;
      if (!child.tagName) continue;
      // The front matter's bar: the file's, read-only, never the engine's to change (a title written there changes it).
      if ((child.attrs ?? []).some((entry) => entry.name === "class" && entry.value.split(/\s+/).includes("doc-md-front"))) {
        out.push("<front>");
        continue;
      }
      const shown = attributes(child, node);
      out.push(`<${child.tagName}${shown ? " " + shown : ""}>`);
      const start = child.sourceCodeLocation?.startTag?.endOffset;
      const order = start === undefined ? undefined : blockAt.get(start);
      if (order !== undefined) {
        out.push(`#${order}`);
        // An item's text block ends before what it holds: those are written on.
        const block = blocks[order];
        if (block.nested) for (const held of child.childNodes ?? []) if (held.sourceCodeLocation && held.sourceCodeLocation.startOffset >= block.innerEnd && held.tagName) write({ tagName: child.tagName, childNodes: [held] });
      } else write(child);
      out.push(`</${child.tagName}>`);
    }
  };
  if (main) write(main);
  return {
    units: units.map((unit) => ({ id: idOf.get(unit.id), tag: unit.tag, kind: unit.kind, parent: unit.parent === null ? null : idOf.get(unit.parent) })),
    blocks: blocks.map((block) => ({ index: block.id, unit: block.unit === null ? null : idOf.get(block.unit), inner: text.slice(block.innerStart, block.innerEnd), kind: block.kind })),
    shell: out.join(""),
  };
}

// A vault's #tag (render.mjs: a read-only atom of its source, `span.doc-md-atom[data-md-kind=tag]`, obsidian-marks.mjs tagsOf)
// compared as its characters, in the formats it stands in: so the file's words read as a tag where the engine has them as words
// (`#新标签` the reader typed: what Obsidian reads it as, written as typed, no `\#`), and a tag of the engine's the file now reads
// as words (a letter typed right before it, `a#tag`, as Obsidian reads it too) are the same words, the same but for the closed
// list (allowed where the write touched); any other atom as it is.
const TAG_ATOM = /^<span\b[^>]*\bdata-md-kind="tag"[^>]*>([^<]*)<\/span>$/;
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
function tagWords(tokens) {
  if (!tokens.some((token) => token.t === "a" && token.html.includes('data-md-kind="tag"'))) return tokens;
  const out = [];
  let made = 0;
  for (const token of tokens) {
    const found = token.t === "a" ? TAG_ATOM.exec(token.html) : null;
    if (!found || !/\bclass="[^"]*\bdoc-md-atom\b/.test(token.html)) {
      out.push(token);
      continue;
    }
    const words = found[1].replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity]);
    const text = `tag ${made++}`; // (a text node of its own)
    for (let index = 0; index < words.length; index++) out.push({ t: "c", ch: words[index], style: token.style, text, pad: false });
  }
  return out;
}

// A text block's words as compared: tokens whose formats other than a link are a set (their nesting order aside; <b>
// is strong and so on: inline.mjs), and the address of the link each is in (`link`, or null), the links compared as
// runs (sameLinks). A code block's or a formula block's (`code`) with its edges and line endings as they are; a code
// block's alone (`exact`) character for character, the page's spaces and pads a text block's, never its (a
// non-breaking space, U+E000, a run of spaces in code are code: the page sends a code block's text as it shows it, a
// formula block's TeX as a text block's words, a non-breaking space a space: words.mjs newTokens).
function wordsOf(html, { code, exact }) {
  let tokens = exact ? tokensOf(html) : spacedTokens(tagWords(tokensOf(html, { pad: true })));
  if (!code) {
    tokens = noItemEdges(tokens.map((token) => (token.t === "c" && (token.ch === "\n" || token.ch === "\r") ? { ...token, ch: " " } : token)));
    let start = 0;
    let end = tokens.length;
    const space = (token) => token?.t === "c" && token.ch === " ";
    while (start < end && space(tokens[start])) start++;
    while (end > start && space(tokens[end - 1])) end--;
    tokens = tokens.slice(start, end);
  }
  return tokens.map((token) => {
    const parts = styleParts(token.style);
    const link = parts.map(linkOf).find((url) => url !== null) ?? null;
    return { t: token.t, ch: token.ch, html: token.t === "a" ? unmarked(token.html) : token.html, node: token.text, link, parts: parts.filter((part) => linkOf(part) === null).sort() };
  });
}

// The links of a block's words (wordsOf's tokens): runs of tokens in a link of one address, [{ start, end, href, text,
// single, whole }] (text: the run's words, or null when it holds what is no character: a formula, a picture, a line
// break; single: its words one text node's, so one link's, not two links to one address side by side, nor one whose
// words hold a format: told apart so, the doubtful ones taken for more than one; whole: single, and that node's words
// all of it, not a piece of a link cut). `cuts`: where a run is cut though the link goes on (sameLinks: where one of
// the engine's starts or ends).
function linkRuns(tokens, cuts = null) {
  const runs = [];
  tokens.forEach((token, at) => {
    if (token.link === null) return;
    const last = runs.at(-1);
    if (last && last.end === at && last.href === token.link && !cuts?.has(at)) last.end = at + 1;
    else runs.push({ start: at, end: at + 1, href: token.link });
  });
  for (const run of runs) {
    const held = tokens.slice(run.start, run.end);
    run.text = held.every((token) => token.t === "c") ? held.map((token) => token.ch).join("") : null;
    run.single = new Set(held.map((token) => token.node)).size === 1;
    run.whole = run.single && tokens[run.start - 1]?.node !== held[0].node && tokens[run.end]?.node !== held[0].node;
  }
  return runs;
}
// A link whose address Markdown reads out of its words (`run` of the new file's view): a bare address (GFM's autolink
// literal: an address of a scheme its words, www. under http://, an e-mail address under mailto:) or one in <…>. The
// only addresses a parser makes; the page's link box makes https:// ones, which the file writes as links (words.mjs).
const derived = (run) => run.text !== null && [run.text, `http://${run.text}`, `mailto:${run.text}`].includes(run.href);
// A link of the engine's whose address is its words (or them under a scheme, its case aside: inline.mjs spells): a
// bare address the reader's words changed no more than its scheme, or one the page's link box made.
const spelled = (run) => run.text !== null && spells(run.href, run.text);

/**
 * Whether the links of a block's words in the new view (`mine`, wordsOf's tokens) are the engine's (`theirs`, as many
 * tokens, the same words): each of the engine's links over the very words it covers, to the same address, or, when
 * both are one link each (the view's a whole one, no piece of one cut), the view's has its address out of its words (`derived`) and the engine's address is not one
 * its words spell but one of a bare address of the file before the write (`bare`, put.mjs's: the engine kept it), to
 * where the words now say (a bare address whose words the reader changed: Markdown has no address for it but its words).
 * An address the engine changed itself is none of the file's bare addresses: the new file reads it back exactly, never one
 * its words merely spell (`[https://example.org/A](https://example.org/&#65;)`, written raw, reads back …/A, the words'
 * address; `bare` null: any address, as before put gave it). A link the view has and the engine not only an address its words make, over words the
 * engine links nowhere (an address typed: GFM links it, no escape stops it). The view's runs are cut where the
 * engine's start and end, so that an address typed right after a link to it is a run of its own (its words spell the
 * address: allowed), while a bare address that runs on into the words after it (a join, words typed or a link pasted
 * against it) leaves a piece whose words do not: no match, and put writes it a step further (<…>, [words](address)).
 * Two links to one address side by side are one run on either side, never one link: their words together are no
 * bare address's whose words the reader changed (a bare address joined to a link to it, `…/docs` and `[more]` read
 * back `…/docsmore`).
 */
function sameLinks(mine, theirs, bare = null) {
  const engines = linkRuns(theirs);
  const ours = linkRuns(mine, new Set(engines.flatMap((run) => [run.start, run.end])));
  const at = new Map(ours.map((run) => [run.start, run]));
  const matched = new Set();
  for (const run of engines) {
    const other = at.get(run.start);
    if (!other || other.end !== run.end) return false;
    if (other.href !== run.href && !(run.single && other.whole && derived(other) && !spelled(run) && (!bare || bare.has(run.href)))) return false;
    matched.add(other);
  }
  for (const run of ours) {
    if (matched.has(run)) continue;
    if (!derived(run)) return false;
    for (let index = run.start; index < run.end; index++) if (theirs[index].link !== null) return false;
  }
  return true;
}

/**
 * Whether a text block's words in the new view (`mine`) are the engine's (`theirs`): "same", "normalized" (the same
 * but for the closed list above: allowed only where `touched`), or false. Links as sameLinks says (`bare` its). A code
 * block's and a formula block's (`code`) with their edges and line endings; a code block's (`exact`) character for
 * character: no space of the page's or pad in it.
 */
export function sameWords(mine, theirs, { code = false, exact = false, bare = null } = {}) {
  if (mine === theirs) return "same";
  const a = wordsOf(mine, { code, exact });
  const b = wordsOf(theirs, { code, exact });
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) {
    const [x, y] = [a[index], b[index]];
    if (x.t !== y.t) return false;
    if (x.t === "c" && x.ch !== y.ch) return false;
    // (A cell's list's tag and a cell's picture, 052-md-table-cells, by their HTML too: inline.mjs writes each one way.)
    if ((x.t === "a" || x.t === "x" || x.t === "s" || x.t === "i") && x.html !== y.html) return false;
    if (x.parts.join("/") !== y.parts.join("/")) return false;
  }
  if (!sameLinks(a, b, bare)) return false;
  return "normalized";
}

/**
 * The check: the new view's structure (`mine`, structureOf) against the engine's (`theirs`). `touched`: a set of the
 * ids of the units whose words the write wrote (the title's: "title"); `bare`: the addresses of the file's bare addresses
 * before the write (sameLinks). Returns { ok, normalized (indices of the
 * engine's text blocks, scan's, whose words differ as allowed), mismatches: [{ unit, block, why }] }.
 */
export function check(mine, theirs, touched, { bare = null } = {}) {
  const mismatches = [];
  const normalized = [];
  const units = Math.max(mine.units.length, theirs.units.length);
  for (let index = 0; index < units; index++) {
    const [a, b] = [mine.units[index], theirs.units[index]];
    if (!a || !b || a.id !== b.id || a.tag !== b.tag || a.kind !== b.kind || a.parent !== b.parent) {
      mismatches.push({ unit: b?.id ?? a?.id ?? null, block: null, why: "units" });
      break;
    }
  }
  if (mismatches.length === 0 && mine.shell !== theirs.shell) {
    // Which unit's markup differs: the first block or unit where the shells part.
    let at = 0;
    while (at < mine.shell.length && mine.shell[at] === theirs.shell[at]) at++;
    const marker = /#(\d+)/g;
    let unit = null;
    for (const found of theirs.shell.slice(0, at).matchAll(marker)) unit = theirs.blocks[Number(found[1])]?.unit ?? unit;
    mismatches.push({ unit, block: null, why: "markup", near: theirs.shell.slice(Math.max(0, at - 60), at + 60), mine: mine.shell.slice(Math.max(0, at - 60), at + 60) });
  }
  if (mine.blocks.length !== theirs.blocks.length) mismatches.push({ unit: null, block: null, why: "blocks" });
  else {
    for (let order = 0; order < theirs.blocks.length; order++) {
      const [a, b] = [mine.blocks[order], theirs.blocks[order]];
      const verdict = sameWords(a.inner, b.inner, { code: b.kind === "code" || b.kind === "tex", exact: b.kind === "code", bare });
      if (verdict === "same") continue;
      const key = b.unit ?? "title";
      if (verdict === "normalized" && touched.has(key)) {
        normalized.push(b.index);
        continue;
      }
      mismatches.push({ unit: b.unit, block: b.index, why: "words", mine: a.inner, theirs: b.inner });
    }
  }
  return { ok: mismatches.length === 0, normalized, mismatches };
}

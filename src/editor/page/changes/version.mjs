import { rangeOf, readText } from "../annotate/anchors.mjs";
import { nestedBlocks } from "../core.mjs";
import { createBars, createFills, createFormulaFills } from "../fills.mjs";
import { addStyle, ownElement } from "../ui.mjs";
import { GHOST_STYLE, createGhosts } from "./ghost.mjs";
import { goneMark, placeOf, putMark, takeMark } from "./gone-words.mjs";
import { WORDS_STYLE, formulaRanges, wordMarks } from "./words.mjs";

// 历史版本's view of a recent version (docs/workbench.md "History"; the preview's /generated/<slug>.html?present&version=…,
// src/server/routes.mjs versionPage): what it changed of the version kept before it, marked on its page as the Agent's
// changes are marked on a document's (docs/editor.md "Agent's changes"), so that the two read alike. The server marked
// the blocks in the text it rendered (source/changes.mjs markedVersion: diffRows, the blocks aligned by their ids and
// kinds, as the review's): a block added, or changed with no words to tell, filled green (fills.mjs), a block whose
// words changed has its words compared with the version before's (`data-ge-hist-was`) word by word, those added the
// green highlight and those taken out shown in red struck through where they were (words.mjs, gone-words.mjs), and
// beside each a green bar in the left margin; the blocks deleted a ghost where they stood, its red bar (ghost.mjs).
// The same modules as the editor's own, under the same stamp (a document's page has loaded them already), and none of
// the editor: nothing here is a block, a commit or an undo step, and nothing reaches a file (the page is frozen and
// writes nothing). Drawn once the kit has drawn the page (data-doc-ready), placed again whenever it may have moved
// (its size, the window's, a picture loaded, a disclosure or a tab opened); not drawn while the dialog's 显示改动 is
// off: the address's marks=off, then the event `doc-history-marks` ({ shown }) the workbench sends each frame as the
// switch changes, drawn or taken down at once. Printed, none of it.
//
// A document under review shown as it was before the Agent's changes (its page's +N switch off: before.mjs, the
// preview's ?present&review=<key>) is such a page too, of the review's baseline, marked by the server the other way
// round (source/changes.mjs markedBefore), and drawn here in red, the −N switch's colour: a block the Agent deleted
// (`data-ge-hist="gone"`) on the ghosts' fainter red, its words in red struck through; one it changed with no words to
// tell (`was`) on that red alone; in one whose words it changed (`taken`, `data-ge-hist-now` the words in the file now)
// the words it took out in red struck through on the gone words' red (a CSS highlight, `ge-diff-taken`); a red bar
// beside each. What the Agent added is not in that text, so nothing of it shows. Off (the −N switch off), none of it.

const EVENT = "doc-history-marks";
const STYLE = `
  ${WORDS_STYLE}
  ${GHOST_STYLE}
  /* The page as it was before the Agent's changes: what it took out, in red (the header's note; its fills and bars, fills.mjs). */
  :root[data-ge-hist-drawn] [data-ge-hist="gone"] { color: var(--ge-diff-del-text); text-decoration: line-through; text-decoration-color: var(--ge-diff-del-text); }
  ::highlight(ge-diff-taken) { background-color: var(--ge-diff-del); color: var(--ge-diff-del-text); text-decoration: line-through; text-decoration-color: var(--ge-diff-del-text); }
  @media print {
    ::highlight(ge-diff-add), ::highlight(ge-diff-taken) { background-color: transparent; color: inherit; text-decoration: none; }
    .ge-diff-del, .ge-diff-halo, .ge-diff-bar, .ge-diff-gone { display: none; }
    :root[data-ge-hist-drawn] [data-ge-hist="gone"] { color: inherit; text-decoration: none; }
  }
`;

const highlights = () => Boolean(globalThis.CSS?.highlights && globalThis.Highlight);
// A text block's words as the server reads them: a list item's own, not the blocks it holds (changes/index.mjs readBlock).
const readBlock = (block) => {
  const held = nestedBlocks(block);
  return readText([block], held.length ? { skip: (child) => held.includes(child) } : undefined);
};
// The groups of blocks deleted (markedVersion's JSON), [] when none reads.
function groups() {
  try {
    // The server's own, carrying the page's nonce (ui.mjs ownElement): one a document wrote is never it.
    const value = JSON.parse(ownElement("script[data-ge-hist-ghosts]")?.textContent ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

let shown = new URLSearchParams(location.search).get("marks") !== "off";
let started = false;
const filled = new Set(); // blocks filled green: added, or changed with no words to tell
const barred = new Set(); // blocks with a bar beside them: those and the ones whose words changed
const gone = new Set(); // the page as it was before: blocks filled red, deleted or changed with no words to tell
const barredRed = new Set(); // and those with a red bar beside them: those and the ones whose words the Agent took out of
let dels = []; // the words taken out shown
const fills = createFills({ kind: "changes", className: "ge-diff-halo", stands: (block) => filled.has(block) });
const bars = createBars({ kind: "changes", className: "ge-diff-bar", stands: (block) => barred.has(block) });
const goneFills = createFills({ kind: "changes", className: "ge-diff-gone", stands: (block) => gone.has(block) });
const redBars = createBars({ kind: "changes", className: "ge-diff-bar ge-diff-bar-del", stands: (block) => barredRed.has(block) });
const ghosts = createGhosts();
// A formula among the words added or taken out, filled whole in their green or red (words.mjs formulaRanges).
let greenFormulas = [];
let redFormulas = [];
const formulaFills = createFormulaFills({ kind: "changes", className: "ge-diff-formula", stands: (formula) => greenFormulas.includes(formula) });
const takenFormulas = createFormulaFills({ kind: "changes", className: "ge-diff-formula ge-diff-formula-del", stands: (formula) => redFormulas.includes(formula) });

function takeDown() {
  fills.clear();
  bars.clear();
  goneFills.clear();
  redBars.clear();
  ghosts.clear();
  formulaFills.clear();
  takenFormulas.clear();
  greenFormulas = [];
  redFormulas = [];
  for (const node of dels) if (node.isConnected) takeMark(node);
  dels = [];
  filled.clear();
  barred.clear();
  gone.clear();
  barredRed.clear();
  document.documentElement.removeAttribute("data-ge-hist-drawn");
  if (highlights()) {
    CSS.highlights.delete("ge-diff-add");
    CSS.highlights.delete("ge-diff-taken");
  }
}

function draw() {
  takeDown();
  if (!shown) return;
  addStyle(STYLE);
  for (const block of document.querySelectorAll('[data-ge-hist="add"]')) {
    filled.add(block);
    barred.add(block);
  }
  for (const block of document.querySelectorAll('[data-ge-hist="words"]')) barred.add(block);
  const ranges = [];
  for (const block of document.querySelectorAll("[data-ge-hist-was]")) {
    const text = readBlock(block);
    const { ins, cuts } = wordMarks(block.getAttribute("data-ge-hist-was"), text.text);
    const marked = formulaRanges(text, ins, rangeOf);
    ranges.push(...marked.ranges);
    greenFormulas.push(...marked.formulas);
    for (const { at, text: words } of [...cuts].reverse()) {
      const where = placeOf(text, at);
      if (!where) continue;
      const node = goneMark(words, document, { before: text.text[at - 1], after: text.text[at], instead: ins.some(([, end]) => end === at) });
      putMark(node, where);
      dels.push(node);
    }
  }
  if (highlights() && ranges.length) {
    const highlight = new Highlight(...ranges);
    highlight.priority = -1;
    CSS.highlights.set("ge-diff-add", highlight);
  }
  // The page as it was before the Agent's changes (the header's note): what it took out, in red.
  for (const block of document.querySelectorAll('[data-ge-hist="gone"], [data-ge-hist="was"]')) {
    gone.add(block);
    barredRed.add(block);
  }
  for (const block of document.querySelectorAll('[data-ge-hist="taken"]')) barredRed.add(block);
  const taken = [];
  for (const block of document.querySelectorAll("[data-ge-hist-now]")) {
    const text = readBlock(block);
    const { ins } = wordMarks(block.getAttribute("data-ge-hist-now"), text.text); // the baseline's words the file has no more
    const marked = formulaRanges(text, ins, rangeOf);
    taken.push(...marked.ranges);
    redFormulas.push(...marked.formulas);
  }
  if (highlights() && taken.length) CSS.highlights.set("ge-diff-taken", new Highlight(...taken));
  if (gone.size || barredRed.size) document.documentElement.setAttribute("data-ge-hist-drawn", "");
  const deleted = groups();
  for (const [name, edge] of [["data-ge-hist-before", "before"], ["data-ge-hist-after", "after"], ["data-ge-hist-into", "into"]]) {
    for (const anchor of document.querySelectorAll(`[${name}]`)) {
      const group = deleted[Number(anchor.getAttribute(name))];
      if (group) ghosts.add(group, anchor, edge);
    }
  }
  place();
}

// The ghosts where their rooms are (made first: they move what is below them), then the fills and the bars.
function place() {
  if (!shown) return;
  ghosts.place();
  fills.paint([...filled].filter((block) => block.isConnected));
  bars.paint([...barred].filter((block) => block.isConnected));
  goneFills.paint([...gone].filter((block) => block.isConnected));
  redBars.paint([...barredRed].filter((block) => block.isConnected));
  formulaFills.paint(greenFormulas.filter((formula) => formula.isConnected));
  takenFormulas.paint(redFormulas.filter((formula) => formula.isConnected));
}
let queued = 0;
const later = () => {
  if (started && !queued) queued = requestAnimationFrame(() => { queued = 0; place(); });
};

function start() {
  if (started) return;
  started = true;
  draw();
  const watch = new ResizeObserver(later);
  watch.observe(document.documentElement);
  if (document.body) watch.observe(document.body);
  const main = document.querySelector("main");
  if (main) watch.observe(main);
  addEventListener("resize", later);
  for (const type of ["load", "toggle", "click", "transitionend"]) document.addEventListener(type, later, true);
  document.fonts?.ready.then(later);
}

addEventListener(EVENT, (event) => {
  const next = event.detail?.shown !== false;
  if (next === shown) return;
  shown = next;
  if (started) draw();
});

// Once the kit has drawn the page; a page that never says so (a kit that failed) is marked once it has loaded.
if (document.documentElement.hasAttribute("data-doc-ready")) start();
else {
  const ready = new MutationObserver(() => {
    if (!document.documentElement.hasAttribute("data-doc-ready")) return;
    ready.disconnect();
    start();
  });
  ready.observe(document.documentElement, { attributes: true, attributeFilter: ["data-doc-ready"] });
  addEventListener("load", () => setTimeout(() => { ready.disconnect(); start(); }, 1500), { once: true });
}

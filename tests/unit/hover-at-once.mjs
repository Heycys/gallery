import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { projectRoot } from "../../src/shared/paths.mjs";

// A button on its own (the workbench's top bar, a page's tools, the kit's buttons in a document and in an export)
// shows its gray under the pointer at once and loses it at once (2026-12-12; the menus' and cards' rows already did,
// 2026-11-29 and 11-30): a rule's `transition` may not list a background or a color lasting longer than 20ms
// (Notion's own, which is as good as at once) unless its selector is in ALLOWED below, each with the reason it is not
// a button's fill under the pointer. Whoever adds a fade again is told the file and the selector.
//
// Read as the editor's own style check reads (editor-look.mjs): every `selector { body }` of the stylesheets and of the
// style strings in the editor's .mjs files (a `${…}` given a plain word first), and the `transition:` of each body,
// split at its top-level commas.

const SOURCES = [
  ["src/workbench/app", /\.css$/],
  ["src/render/kit", /\.css$/],
  ["src/packs", /(?:^|[\\/])style\.css$/],
  ["src/editor", /\.mjs$/],
  ["src/shared/grid", /(?:^|[\\/])style\.mjs$/],
  // The scrollbar the kit draws, its rules one copy for the kit and a data file's page (src/shared/scrollbar/style.mjs).
  ["src/shared/scrollbar", /(?:^|[\\/])style\.mjs$/],
];

// [a piece of the selector, why it may fade]. Matched as text of the selector the rule has.
const ALLOWED = [
  // Not a button's fill under the pointer at all: the track and the thumb of a switch moving between on and off (160ms).
  [".mi-switch", "a switch: the track going on and off, not a hover"],
  [".g-switch", "a switch: the track going on and off, not a hover"],
  [".doc-display-switch", "a switch: the track going on and off, not a hover"],
  // The table's own switch, its rules in src/shared/grid/style.mjs written for any root (read here as X).
  ["X .switch", "a switch: the track going on and off, not a hover"],
  [".ge-board-switch", "a switch: the track going on and off, not a hover"],
  [".tv-switch", "a switch: the track going on and off, not a hover"],
  [".ge-picker-switch", "a switch: the track going on and off, not a hover"],
  // A check box taking its blue (Notion's .2s); only the line deepening under the pointer is 100ms, and a box is no gray button.
  ["ul.doc-todo > li", "a to-do's check box: the blue coming in as it is ticked (Notion's .2s)"],
  [".ge-picker-upload-checkbox", "a check box: the blue coming in as it is ticked (Notion's .2s)"],
  // What is drawn first as a line, a handle or a dot, not a button: it shows, it does not take a gray.
  [".sb-resizer::after", "the sidebar's drag line, a line that shows itself"],
  [".split-divider::after", "the split view's drag line between two panes, a line that shows itself"],
  [".resizer::after", "a column's drag line, a line that shows itself"],
  [".ge-tcol > i", "a table's column line, a line that shows itself"],
  [".ge-trows > i", "a table's row line, a line that shows itself"],
  [".ge-outline-ticks i", "the outline's ticks, lines that grow"],
  [".ge-cellpic-handle", "a picture's handle in a cell, a line that shows itself"],
  [".ge-image-grip-line", "a picture's grip, a line that shows itself"],
  [".ge-embed-corner", "an embed's corner, a handle that shows itself"],
  [".ge-tplus > i", "a dot that grows into a button: its size, its fill and its color move together"],
  [".ge-tgrip > i", "a dot that grows into a button: its size, its fill and its color move together"],
  [".edge-plus > i", "a dot that grows into a button: its size, its fill and its color move together"],
  // A face, not a button: a card, a note, a column taking a drop, a scrollbar's thumb, a row the sidebar finds for you.
  [".doc-database-app .card", "a board's card (Notion's .1s), not a button"],
  [".ge-note-face", "an annotation's card (200ms), not a button"],
  [".doc-columns[data-ge-box] > .doc-column", "a column taking a drop (Notion's 100ms), not a button"],
  [".doc-scrollbar-thumb", "the scrollbar's thumb (120ms), not a button"],
  [".tv-strip-view", "what the preview strip shows of the file, its thumb (120ms), not a button"],
  [".row.located", "the row the sidebar finds for you, flashing for .4s"],
  [".sb-container", "the sidebar panel's own width and fill, which move with its sliding (--sbDur), not a button"],
  // Fade in only: the fill comes over 100ms under the pointer and goes at once when it leaves (2026-11-29).
  [".doc-sheet-tab:hover", "a tab fades in under the pointer; it goes at once (2026-11-29)"],
];

const files = [];
const walk = (directory, test) => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full, test);
    else if (test.test(entry.name) || test.test(full)) files.push(full);
  }
};
for (const [directory, test] of SOURCES) walk(path.join(projectRoot, directory), test);
assert.ok(files.length > 100, "the style sheets and the editor's files were found");

/** The items of a `transition` value, split at its top-level commas ("opacity .12s, background-color var(--x) ease-out"). */
const items = (value) => {
  const out = [];
  let depth = 0;
  let at = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) { out.push(value.slice(at, i).trim()); at = i + 1; }
  }
  out.push(value.slice(at).trim());
  return out.filter(Boolean);
};
/** The milliseconds of an item: its first time, or Infinity for one that is a variable or no time at all (a long one). */
const lasts = (item) => {
  const flat = item.replace(/(?:cubic-bezier|steps|var)\([^()]*(?:\([^()]*\)[^()]*)*\)/g, (part) => (part.startsWith("var(") ? "VAR" : "CURVE"));
  const time = flat.split(/\s+/).find((word) => /^-?[\d.]+m?s$/.test(word) || word === "VAR");
  if (!time) return Infinity;
  if (time === "VAR") return Infinity;
  return time.endsWith("ms") ? parseFloat(time) : parseFloat(time) * 1000;
};
const FILL = /^(?:background|background-color|color|all)$/;

const fades = [];
let transitions = 0;
for (const file of files) {
  let text = fs.readFileSync(file, "utf8");
  if (file.endsWith(".mjs")) text = text.replace(/\$\{[^}]*\}/g, "X");
  text = text.replace(/\/\*[\s\S]*?\*\//g, " ");
  for (const [, selector, body] of text.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const found = body.match(/(?:^|[;\s])transition\s*:\s*([^;]*)/);
    if (!found) continue;
    transitions++;
    for (const item of items(found[1])) {
      const property = item.split(/\s+/)[0];
      if (!FILL.test(property) || lasts(item) <= 20) continue;
      const own = selector.replace(/\s+/g, " ").trim();
      if (ALLOWED.some(([piece]) => own.includes(piece))) continue;
      fades.push(`${path.relative(projectRoot, file).split(path.sep).join("/")}: ${own.slice(-110)} { transition: ${item} }`);
    }
  }
}
assert.ok(transitions > 100, "the transitions of the sheets were read (" + transitions + ")");
assert.deepEqual(fades, [], "no button's fill or color fades (a `transition` of a background or a color over 20ms): let it show and go at once, or put its selector in ALLOWED with the reason it is not a button");

// Every entry of ALLOWED still stands for a rule that has such a transition: one that went stale is taken out.
const stale = ALLOWED.filter(([piece]) => !files.some((file) => {
  let text = fs.readFileSync(file, "utf8");
  if (file.endsWith(".mjs")) text = text.replace(/\$\{[^}]*\}/g, "X");
  text = text.replace(/\/\*[\s\S]*?\*\//g, " ");
  return [...text.matchAll(/([^{};]+)\{([^{}]*)\}/g)].some(([, selector, body]) => selector.replace(/\s+/g, " ").includes(piece) && /transition\s*:/.test(body));
})).map(([piece]) => piece);
assert.deepEqual(stale, [], "every selector of ALLOWED still has a transition (take out one that has not)");

// The token that held the fade is gone with it, in the sheets, the notes of the code and the documents.
const TOKEN = "--hover" + "Out";
const holding = [];
for (const [directory, test] of [["src", /\.(?:css|mjs|js|ts|tsx)$/], ["docs", /\.md$/], ["tests", /\.(?:mjs|js)$/]]) {
  const here = [];
  const collect = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "node_modules") collect(full); } else if (test.test(entry.name)) here.push(full);
    }
  };
  collect(path.join(projectRoot, directory));
  for (const file of here) if (fs.readFileSync(file, "utf8").includes(TOKEN)) holding.push(path.relative(projectRoot, file).split(path.sep).join("/"));
}
assert.deepEqual(holding, [], "no file names the fade's token any more");

// The workbench's one rule for a lone button is no rule: base.css lists no transition of a background any more.
const base = fs.readFileSync(path.join(projectRoot, "src/workbench/app/styles/base.css"), "utf8");
assert.doesNotMatch(base.replace(/\/\*[\s\S]*?\*\//g, ""), /transition\s*:\s*background/, "the workbench's base sheet puts no transition of a background on its buttons");

// The editor's own button look has no transition for the buttons standing on a page alone either.
const { BUTTONS } = await import("../../src/editor/page/look.mjs");
assert.doesNotMatch(BUTTONS, /transition/, "the editor's button look has no transition");

// The kit's two buttons of a document carry no line (2026-12-12): the plain button a gray fill, a filter's button a gray
// under the pointer and when it is chosen, never the accent's blue.
const kit = (name) => fs.readFileSync(path.join(projectRoot, "src/render/kit/styles", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rulesOf = (css, selector) => [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].filter(([, own]) => own.replace(/\s+/g, " ").trim().split(",").some((one) => one.trim().startsWith(selector))).map(([, own, body]) => ({ selector: own.replace(/\s+/g, " ").trim(), body }));
const plain = rulesOf(kit("controls.css"), ".doc-button");
assert.ok(plain.length >= 3, ".doc-button has its rest, pointer and pressed rules");
assert.match(plain[0].body, /border:\s*0\b/, ".doc-button carries no line");
assert.match(plain[0].body, /background:\s*var\(--doc-hover\)/, ".doc-button rests on the quiet gray fill");
assert.match(plain.find((rule) => rule.selector.includes(":hover")).body, /var\(--doc-hover-row\)/, "a step darker under the pointer");
assert.match(plain.find((rule) => rule.selector.includes(":active")).body, /var\(--doc-press\)/, "and pressed");
assert.deepEqual(plain.filter((rule) => /transition/.test(rule.body)), [], ".doc-button has no transition");
const filter = rulesOf(kit("state.css"), ".doc-filter-button");
assert.ok(filter.length >= 3, ".doc-filter-button has its rest, pointer and chosen rules");
assert.match(filter[0].body, /border:\s*0\b/, ".doc-filter-button carries no line");
assert.deepEqual(filter.filter((rule) => /--doc-accent|transition|border-color/.test(rule.body)), [], "the filter's button is gray when it is chosen: no accent, no transition, no line");
assert.ok(filter.some((rule) => rule.selector.includes(".is-active") && /var\(--doc-hover\)/.test(rule.body)), "the chosen filter is on the gray fill");

console.log("hover-at-once: ok (" + files.length + " files, " + transitions + " transitions)");

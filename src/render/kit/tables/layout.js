import { PIECE_BREAKS, WORD_BREAKS, allocateColumnWidths, columnKind, createTextMeasurer, leastWidths } from "./auto-column-widths.ts";
import { columnCells, columnWidths, slotsOf } from "../../../shared/table-slots.mjs";
import { LOOK_ATTRIBUTES } from "../../../shared/document-look.mjs";
import { CODE_RUN, cellText, codeRuns, footRows, tableRows, wrapperOf } from "./cells.js";
import { drawScrollbars, measureScrollbars, placeScrollbars, setStyle } from "./scrollbars.js";
import { WHOLE_ROWS, shownWhole } from "./whole.js";
import { ACROSS, acrossPlace, acrossRoom, clearAcross, placeAcross, wideTable, writeAcross } from "./across.js";
import { floorsOf, fullRoom, givenWidths, widthsShowing } from "./given.js";

// Column widths (docs/render.md, "Table layout internals"): each cell's text measured in its own
// font, the widths allocated over the frame's inner width (auto-column-widths.ts), written as one
// colgroup, and the frame's width; again whenever the table's container, frame or content changes
// (queueLayout, at most once a frame; index.js watches the page). A table whose columns the reader
// sized (--doc-column-width on a cell of the column, the page editor's table tools) is laid out
// at those widths instead (manualLayout), narrowed with the text where it is narrower than its full
// width (given.js). Where the document's look lets wide tables past the text
// (宽表格, across.js), a table wider than the text in the body takes the room past it.

// The narrowest a column gets while its table fits the reading width (a new column's width), the
// narrowest a column the reader sized is read to be (what its frame can shrink to) and the least a
// column the reader gave no width is made; the widest that last is made.
const COLUMN_FLOOR = 120;
const COLUMN_NATURAL_MAX = 240;
// A narrow screen (the kit's narrowest breakpoint, styles/): no column of text needs more than a
// third of the table's room there for its words, its readable floor (auto-column-widths.ts
// maxReadableFloor; a column of numbers keeps its own), so that a table of two or three columns wraps
// their text before it scrolls sideways; a run of code or a number range, which no line breaks
// inside, up to the room the other columns leave at that (two thirds beside one column, a third
// beside two: a file's name whole where the table still fits; wider ones break where their column
// ends).
const NARROW = '(max-width: 420px)';
// The most of a run of inline code a column is made as wide as (the allocator's cap on a column's
// content floor, auto-column-widths.ts): about forty characters of code. A longer run breaks where
// its column ends (styles/table.css).
const CODE_RUN_MAX = 320;
// Where code that is not drawn in runs breaks besides its spaces (code in a cell the page editor
// edits, or code holding a link: cells.js), as Chrome breaks it: after a hyphen, and before and after
// each Chinese, Japanese or Korean character (and a dash). A slash, a dot or an underscore breaks
// nothing there.
const WIDE = '\u2014\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef';
const NATIVE_BREAKS = new RegExp(`(?<=-)|(?<=[${WIDE}])|(?=[${WIDE}])`, 'u');
// Where Chrome breaks a cell's text once its long runs are no longer broken anywhere (a column of
// identifiers wide enough for them, data-column-wrap="words"): at a space, after a hyphen before a letter
// or a question mark, before and after each Chinese, Japanese or Korean character; a slash, a dot or an
// underscore breaks nothing (src/shared/long-runs.mjs).
const HELD_BREAKS = new RegExp(String.raw`\s+|(?<=-)(?=[^\d\s-])|(?<=\?)(?=\S)|(?<=[${WIDE}])|(?=[${WIDE}])`, 'u');

// Widths are compared as a ResizeObserver reads them, px of a content box to the sub-pixel: a
// difference under this is none (a layout unit, 1/64 px, or a rounding, is not a change of room).
const SUBPIXEL = 0.5;

export const layouts = new WeakMap();
export const layoutObservers = new WeakMap();
export const pendingLayouts = new Set();
let layoutFrame = 0;

// The font an element's text is measured in, as Canvas takes it, from its computed style (`read`: a property's value).
const fontOf = read => `${read('fontStyle') || 'normal'} ${read('fontWeight') || '400'} ${read('fontSize') || '15px'} ${read('fontFamily') || 'system-ui'}`;
function fontFor(element) {
  return fontOf(readerOf(getComputedStyle(element)));
}
// A computed style's properties read from it, each once: a read of a computed style is not free (a few microseconds
// each, a long font list serialized again every time), and a layout asks each cell for a dozen.
function readerOf(computed) {
  const values = new Map();
  return name => {
    if (!values.has(name)) values.set(name, computed[name]);
    return values.get(name);
  };
}

// The families a font-family list names, each as a loaded face says it (FontFace.family): without
// quotes, lowercased.
const familyName = name => name.trim().replace(/^(["'])(.*)\1$/, '$2').toLowerCase();
const familiesOf = list => list.split(',').map(familyName).filter(Boolean);

// The page's text measurers for the cells' words (createTextMeasurer, auto-column-widths.ts), one per
// font, each keeping the widths it measured from one layout to the next: a table laid out again
// (a word typed in a cell, its frame resized) measures only the words it has not measured before.
// A measurer goes when a font it names loads (a face's loadingdone, or all of them with the fonts'
// ready): Canvas measured those words in the font that stood in for it. (The words a table's rows
// are read by for its height, mostlyWords, keep measurers of their own: textMeasurers.)
const measurers = new Map(); // font -> { measure, families: the families its font-family list names }
function measurerFor(font, family) {
  let measurer = measurers.get(font);
  if (!measurer) measurers.set(font, measurer = {measure: createTextMeasurer(font), families: familiesOf(family)});
  return measurer.measure;
}
function forgetMeasurers(faces) {
  if (!faces) return measurers.clear();
  const loaded = new Set(faces.map(face => familyName(String(face.family ?? ''))));
  for (const [font, {families}] of [...measurers]) if (families.some(name => loaded.has(name))) measurers.delete(font);
}
globalThis.document?.fonts?.addEventListener?.('loadingdone', event => forgetMeasurers([...(event.fontfaces ?? [])]));
globalThis.document?.fonts?.ready.then(() => forgetMeasurers());

// What each cell of a table measured to in its last layout, with what it was measured from
// (cellKey): its own content and look, its computed font and edges, the table's and its frame's
// classes and the page's theme and width. A layout measures again only the cells whose key
// changed (the one a word was typed in), so typing in a cell no longer measures the whole table, and
// the widths come out as a layout measuring every cell makes them. A cell holding a formula is
// measured every time: its width is KaTeX's drawing as the page lays it out (nothing while it is
// hidden, another once its fonts load). A table forgets what it measured when a font it measured
// with loads (fontsChange, index.js) and when a report's script asks for a layout (DocTables.layout).
let cellMeasures = new WeakMap(); // table -> Map(cell -> { key, result, families })
// The page's zoom (its device pixel ratio) when the cells and words were measured: zoomed, every
// table measures every cell again, in new measurers, as it did before anything was kept.
let measuredRatio = globalThis.devicePixelRatio;
function sameZoom() {
  if (globalThis.devicePixelRatio === measuredRatio) return;
  measuredRatio = globalThis.devicePixelRatio;
  measurers.clear();
  cellMeasures = new WeakMap();
}
// The font families each table's last layout measured its cells in (normalized: familyName), or none
// for a table the browser lays out (nativeLayout), which measures nothing.
const measuredFamilies = new WeakMap(); // table -> Set
/** Forget what a table's cells measured to: its next layout measures each of them again. */
export const forgetMeasures = table => cellMeasures.delete(table);
/**
 * What faces of fonts that have loaded (`faces`, FontFace each; none: every font, the page's fonts
 * ready) change of a table: "words" when it measured its cells' words in a family among them (or the
 * browser lays it out, or it was not laid out yet: always), "formulas" when they are KaTeX's and it
 * holds a formula (whose cells are measured every time), else "".
 */
export function fontsChange(table, faces) {
  // Every font of the page ready, and none was ever asked for (a page in the system's fonts, with no formula): what was
  // measured stands. (Each table was measured again right after the first frame, ~90 ms on 300 KB of Markdown.)
  if (!faces && ![...(globalThis.document?.fonts ?? [])].some(face => face.status !== 'unloaded')) return '';
  const families = measuredFamilies.get(table);
  if (!faces || !families) return 'words';
  const names = faces.map(face => familyName(String(face.family ?? '')));
  if (names.some(name => families.has(name))) return 'words';
  return names.some(name => name.startsWith('katex')) && table.querySelector('.katex') ? 'formulas' : '';
}

// What a cell takes of its column besides its text: its padding and its own lines (styles/table.css),
// from its computed style (`read`, readerOf).
function cellPaddingFor(read) {
  return (parseFloat(read('paddingLeft') || '12px') || 0) + (parseFloat(read('paddingRight') || '12px') || 0)
    + (parseFloat(read('borderLeftWidth')) || 0) + (parseFloat(read('borderRightWidth')) || 0);
}

// A numeric column's digits are tabular (styles/table.css), which Canvas cannot set: each is as wide as
// the font's tabular digit, measured once per font in the page.
const tabularDigits = new Map();
function tabularDigitWidth(font) {
  if (!tabularDigits.has(font)) {
    const probe = document.createElement('span');
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${font};font-variant-numeric:tabular-nums`;
    probe.textContent = '0123456789';
    document.body.append(probe);
    tabularDigits.set(font, probe.getBoundingClientRect().width / 10);
    probe.remove();
  }
  return tabularDigits.get(font);
}

// What inline code takes of a line besides its text: its padding and its border, at both its ends,
// from its computed style (`read`, readerOf).
function codeEdges(read) {
  return (parseFloat(read('paddingLeft')) || 0) + (parseFloat(read('paddingRight')) || 0)
    + (parseFloat(read('borderLeftWidth')) || 0) + (parseFloat(read('borderRightWidth')) || 0);
}

// What a table's cells are measured in besides their own looks and computed styles: the table's and
// its frame's classes (but the one the layout itself sets, doc-table--auto, which sizes no word),
// and the page's theme and width and the document's look (its font and size: src/shared/document-look.mjs),
// each of which the styles of what a cell holds may follow. (The page
// editor's styles of what it edits follow its marks, data-ge-*, which its rebuild of a cell writes
// on every element in it: a cell of words alone is measured as before, one holding elements again.)
function contextOf(table) {
  const root = document.documentElement;
  const classes = [...table.classList].filter(name => name !== 'doc-table--auto').join(' ');
  // (宽表格's attribute sizes no word: a table placed past the text measures as it did.)
  const look = Object.entries(LOOK_ATTRIBUTES).filter(([key]) => key !== 'tables').map(([, name]) => root.getAttribute(name) ?? '').join('|');
  return `${classes}\u0002${wrapperOf(table)?.className ?? ''}\u0002${root.getAttribute('data-doc-theme') ?? ''}|${root.getAttribute('data-doc-width') ?? ''}|${look}`;
}

// A cell measurer for one layout: measure(cell) is the width its words take on their widest line,
// with its padding (the column it needs not to wrap them); measure.least(cell) the width it cannot
// be narrower than, with its padding: its widest run no line breaks in, a run of its inline code
// (its runs, cells.js, or where Chrome breaks code not drawn in runs: NATIVE_BREAKS) with the code's
// own padding or a number range (runtime/spacing.js), up to CODE_RUN_MAX of it, or 0 without either;
// measure.run(cell) that run whole, however wide (a column narrower lets it break: data-run-wrap);
// measure.word(cell) its longest word with its padding, where a cell keeps its words whole
// (WORD_BREAKS); measure.piece(cell) its widest piece no line breaks in, where it breaks its
// words as Chinese text does (PIECE_BREAKS); measure.held(cell) its widest stretch the browser keeps
// on a line where its long runs are not broken anywhere (HELD_BREAKS; a run of inline code each); and
// measure.prose(cell) that of its words outside inline code (whose runs break where they break:
// cells.js), a Latin word whole. Each cell is measured once a layout: its content does
// not change within one; and not again in the next while its key (cellKey) stays the same
// (cellMeasures). Each element's style is read once a layout (styleOf), each property of it once, not for each word
// of its text; measure.style(element) gives it (its font and its `read`). measure.done() keeps what this layout
// measured for the next one.
function createCellMeasurer(table) {
  sameZoom();
  const styles = new Map(); // element -> { read (readerOf), font, family, spacing, tabular }
  const kept = cellMeasures.get(table);
  const measured = new Map(); // cell -> { key, result: { width, least, run, word, piece, held, prose }, families }
  const families = new Set();
  const context = contextOf(table);
  let using = null; // the families of the cell being measured
  const styleOf = element => {
    let style = styles.get(element);
    if (!style) {
      const read = readerOf(getComputedStyle(element));
      style = {read, font: fontOf(read), family: read('fontFamily') || 'system-ui', spacing: parseFloat(read('letterSpacing')) || 0, tabular: /tabular-nums/.test(read('fontVariantNumeric') || '')};
      styles.set(element, style);
    }
    return style;
  };
  const widthOf = (text, parent) => {
    const {font, family, spacing, tabular} = styleOf(parent);
    using?.add(family);
    const measureText = measurerFor(font, family);
    const digits = tabular ? text.replace(/\D/g, '').length : 0;
    return (digits ? measureText(text.replace(/\d/g, '')) + digits * tabularDigitWidth(font) : measureText(text))
      + Math.max(0, text.length - 1) * spacing;
  };
  // What a cell is measured from (its words, its marks and looks, the font and edges it has now, and
  // those its table, its frame and the page give it); null for a cell measured every time.
  const cellKey = cell => {
    if (cell.querySelector('.katex')) return null;
    const {read, font} = styleOf(cell);
    return `${context}\u0001${cell.className}\u0001${cell.getAttribute('style') ?? ''}\u0001${font}|${read('letterSpacing')}|${read('fontVariantNumeric')}|${read('paddingLeft')}|${read('paddingRight')}|${read('borderLeftWidth')}|${read('borderRightWidth')}\u0001${cell.innerHTML}`;
  };
  const measureCell = cell => {
    let entry = measured.get(cell);
    if (!entry) {
      const key = cellKey(cell);
      const before = key === null ? null : kept?.get(cell);
      if (before && before.key === key) entry = before;
      else {
        using = new Set();
        entry = {key, result: measureWords(cell), families: using};
        using = null;
      }
      measured.set(cell, entry);
      entry.families.forEach(family => families.add(family));
    }
    return entry.result;
  };
  const measure = cell => measureCell(cell).width;
  measure.least = cell => measureCell(cell).least;
  measure.run = cell => measureCell(cell).run;
  measure.word = cell => measureCell(cell).word;
  measure.piece = cell => measureCell(cell).piece;
  measure.held = cell => measureCell(cell).held;
  measure.prose = cell => measureCell(cell).prose;
  measure.style = styleOf;
  // A layout that measured no cell (the browser's, or one of a frame with no room: nothing shown)
  // leaves what the last one measured, and a table whose fonts are not known.
  measure.done = () => {
    if (measured.size === 0) return measuredFamilies.delete(table);
    cellMeasures.set(table, new Map([...measured].filter(([, entry]) => entry.key !== null)));
    measuredFamilies.set(table, new Set([...families].flatMap(familiesOf)));
  };
  return measure;

  function measureWords(cell) {
    let line = 0, widest = 0, lastSpace = true, run = 0;
    // The word and the piece the text has reached (carried on from one node to the next), and the widest of each.
    // `prose`: the pieces of its words outside inline code alone.
    const word = {now: 0, widest: 0}, piece = {now: 0, widest: 0}, held = {now: 0, widest: 0}, prose = {now: 0, widest: 0};
    const along = (part, width, restart) => {
      part.now = (restart ? 0 : part.now) + width;
      part.widest = Math.max(part.widest, part.now);
    };
    const content = cell; // a header's sort control holds no text (sort.js); the room it hangs in is the cell's padding
    const walk = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        let text = node.textContent.replace(/\s+/g, ' ');
        if (lastSpace) text = text.replace(/^ /, '');
        if (!text) return;
        const parent = node.parentElement;
        const width = widthOf(text, parent);
        line += width;
        lastSpace = text.endsWith(' ');
        // A number range is one word, one piece and a run the line keeps whole.
        if (parent.closest('.doc-range')) {
          run = Math.max(run, width);
          along(word, width, false);
          along(piece, width, false);
          along(held, width, false);
          return;
        }
        text.split(HELD_BREAKS).forEach((part, index) => along(held, widthOf(part, parent), index > 0));
        text.split(WORD_BREAKS).forEach((part, index) => along(word, widthOf(part, parent), index > 0));
        text.split(PIECE_BREAKS).forEach((part, index) => along(piece, widthOf(part, parent), index > 0));
        if (parent.closest('code')) prose.now = 0;
        else text.split(PIECE_BREAKS).forEach((part, index) => along(prose, widthOf(part, parent), index > 0));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.tagName === 'BR') { widest = Math.max(widest, line); line = 0; lastSpace = true; word.now = piece.now = held.now = prose.now = 0; return; }
      // A formula (KaTeX's) as wide as it is drawn, on one line: its words are its TeX and MathML,
      // not what shows.
      if (node.classList.contains('katex')) {
        const drawn = [...node.getClientRects()].reduce((sum, rect) => sum + rect.width, 0);
        line += drawn;
        along(word, drawn, false);
        along(piece, drawn, false);
        along(held, drawn, false);
        lastSpace = false;
        return;
      }
      // A link's icon (图标视图, 页面块) as wide as it is drawn: no words, and part of the line.
      if (node.classList.contains('doc-link-mention-icon')) {
        const {read} = styleOf(node);
        const drawn = (parseFloat(read('width')) || 0) + (parseFloat(read('marginInlineEnd')) || 0);
        line += drawn;
        along(word, drawn, false);
        along(piece, drawn, false);
        along(held, drawn, false);
        lastSpace = false;
        return;
      }
      // A list in the cell: each item a line of its own, as far in as the list's indent.
      if (node.tagName === 'UL' || node.tagName === 'OL') {
        widest = Math.max(widest, line);
        const indent = parseFloat(styleOf(node).read('paddingInlineStart')) || 0;
        for (const item of node.children) {
          line = word.now = piece.now = held.now = prose.now = indent;
          lastSpace = true;
          item.childNodes.forEach(walk);
          widest = Math.max(widest, line);
        }
        line = word.now = piece.now = held.now = prose.now = 0;
        lastSpace = true;
        return;
      }
      // Inline code: each run of it whole on a line, with the code's padding: its runs where it is
      // drawn in them (cells.js), else where Chrome breaks it (in a cell the page editor edits).
      if (node.tagName === 'CODE') {
        const edges = codeEdges(styleOf(node).read);
        const runs = node.querySelector(`.${CODE_RUN}`) ? codeRuns(node.textContent) : node.textContent.split(/\s+/).flatMap(part => part.split(NATIVE_BREAKS));
        for (const part of runs) if (part.trim()) run = Math.max(run, widthOf(part, node) + edges);
      }
      // A run of inline code (cells.js) starts a word and a piece: a line breaks between runs (after a
      // slash), so a path's longest word is its longest run, not the whole path.
      if (node.classList.contains(CODE_RUN)) word.now = piece.now = held.now = 0;
      if (node !== content) {
        const {read} = styleOf(node);
        // Inline code has its own font and padding; both consume column space.
        line += (parseFloat(read('paddingLeft')) || 0) + (parseFloat(read('paddingRight')) || 0);
      }
      node.childNodes.forEach(walk);
    };
    walk(content);
    // Rounded up: a column exactly as wide as its text can still wrap it by a fraction of a
    // pixel. A header's sort arrow hangs in the cell's right padding, which styles/table.css makes wider for it (15px, not 9): read here from the cell.
    const padding = cellPaddingFor(styleOf(cell).read);
    return {
      width: Math.ceil(Math.max(widest, line) + padding),
      least: run > 0 ? Math.ceil(Math.min(run, CODE_RUN_MAX) + padding) : 0,
      run: run > 0 ? Math.ceil(run + padding) : 0,
      word: Math.ceil(word.widest + padding),
      piece: Math.ceil(piece.widest + padding),
      held: Math.ceil(held.widest + padding),
      prose: Math.ceil(prose.widest + padding),
    };
  }
}

// The table's frame (.doc-table-wrap) and the width the reader gave it (--doc-span, from the
// preview), read once for a layout: { wrapper: the frame, or null; sized: it has a width of its own;
// wider: its share past the reading width (1 at most the reading width) }. Every layout below goes by it.
function frameOf(table) {
  const wrapper = wrapperOf(table);
  const sized = Boolean(wrapper) && getComputedStyle(wrapper).getPropertyValue('--doc-span-width').trim() !== '';
  const wider = sized ? Math.max(1, parseFloat(getComputedStyle(wrapper).getPropertyValue('--doc-span')) || 1) : 1;
  return {wrapper, sized, wider};
}

// An element's inside (its content box), px to the sub-pixel as a ResizeObserver reads it: from its
// computed width, the layout's own and not rounded (clientWidth is whole pixels, which put a filling
// table a fraction of a pixel off its frame at a fractional zoom), where it has a box (one with none,
// hidden, has its width as written there); else from its client width.
function innerWidth(element) {
  const style = getComputedStyle(element);
  const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const border = (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
  if (element.getClientRects?.().length > 0 && /px$/.test(style.width)) {
    const width = parseFloat(style.width);
    return style.boxSizing === 'border-box' ? width - padding - border : width;
  }
  return (element.clientWidth || element.getBoundingClientRect().width - border) - padding;
}

// The room an element gives its table (innerWidth) while it takes `width` (a frame at 100%: as wide
// as it may be), its own width put back at once, before anything else is read or written: the width
// that measures the room is never drawn, nor left on the frame by anything that fails after the measure.
function roomOf(element, width = null) {
  const before = element.style.width;
  if (width === null || before === width) return innerWidth(element);
  element.style.width = width;
  try {
    return innerWidth(element);
  } finally {
    element.style.width = before;
  }
}

// A frame with a width of its own measured (its style's width cleared first): { wider, inner: its
// inside's width }, or null when it has none or no room.
function sizedInside({wrapper, sized, wider}) {
  if (!sized) return null;
  if (wrapper.style.width) wrapper.style.width = '';
  // A frame placed past the text (across.js) measured as the text holds it: no max-width of its own while it is read.
  const held = wrapper.hasAttribute(ACROSS) ? wrapper.style.maxWidth : '';
  if (held) wrapper.style.maxWidth = '';
  const inner = innerWidth(wrapper);
  if (held) wrapper.style.maxWidth = held;
  return inner > 0 ? {wider, inner} : null;
}

// 宽表格 (across.js): the frame of a table `needed` px wide (its columns), whose room in the text is
// `available` (px, its inside), placed past the text where the table is wider than that and the look lets it
// (as wide as the table, at most the page's area), else back in the text. Returns whether it is past the text.
function placeFrame(wrapper, needed, available) {
  if (!wrapper) return false;
  const edges = frameEdges(wrapper);
  const room = needed > available + 0.5 ? acrossRoom(wrapper, available, edges) : null;
  if (room === null) {
    clearAcross(wrapper);
    return false;
  }
  placeAcross(wrapper, Math.min(needed, room) + edges);
  return true;
}

// What the frame takes of its width besides its columns: its borders and padding.
function frameEdges(wrapper) {
  const style = getComputedStyle(wrapper);
  return (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0) + (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
}

const scratch = globalThis.document?.createElement('col');
// The table's colgroup, one `col` for each of `columns` ({width: a CSS width, key}). The layout owns
// it: one the source's author wrote goes. One that has those columns already is left as it is: a
// layout that comes out as the last one (a word typed that widens no column) changes nothing the
// browser has to lay out again.
function writeColgroup(table, columns) {
  let colgroup = table.querySelector(':scope > colgroup[data-doc-columns]');
  if (!colgroup) {
    table.querySelectorAll(':scope > colgroup').forEach(node => node.remove());
    colgroup = document.createElement('colgroup');
    colgroup.dataset.docColumns = '';
    table.insertBefore(colgroup, table.firstElementChild?.tagName === 'CAPTION' ? table.firstElementChild.nextSibling : table.firstElementChild);
  }
  const cols = colgroup.children;
  const same = ({width, key}, index) => {
    const col = cols[index];
    scratch.style.width = width; // the width as the col's style would hold it
    return col.attributes.length === 2 && col.dataset.columnKey === key && col.style.width === scratch.style.width;
  };
  if (cols.length === columns.length && columns.every(same)) return;
  colgroup.replaceChildren(...columns.map(({width, key}) => {
    const col = document.createElement('col');
    col.style.width = width;
    col.dataset.columnKey = key;
    return col;
  }));
}

// A cell's marks from the allocator's columns (its kind, whether it wraps).
function clearColumnMarks(table) {
  table.querySelectorAll('[data-column-kind], [data-column-wrap], [data-run-wrap]').forEach(cell => {
    delete cell.dataset.columnKind;
    cell.removeAttribute('data-column-wrap');
    cell.removeAttribute('data-run-wrap');
  });
}

// An attribute the layout writes, written only when it changes: a mark set again to what it is has
// the browser lay the table out again (and the page's observers hear a change).
const setAttribute = (element, name, value) => { if (element.getAttribute(name) !== value) element.setAttribute(name, value); };

// A cell holding a run the line keeps whole (a run of its inline code, a number range) wider than
// its column (`width`, px) lets that run break (data-run-wrap, styles/table.css), not out of the cell.
const markRunWrap = (cell, width, measureCell) => cell.toggleAttribute('data-run-wrap', measureCell.run(cell) > width + 0.5);

// What a layout at widths of the table's own (manual or allocated) leaves, taken away when the
// browser lays the table out.
function clearAuto(table, wrapper) {
  table.classList.remove('doc-table--auto');
  table.style.removeProperty('width');
  table.querySelector('colgroup[data-doc-columns]')?.remove();
  clearColumnMarks(table);
  if (wrapper) {
    wrapper.style.removeProperty('width');
    delete wrapper.dataset.docMinWidth;
  }
  layouts.delete(table);
}

// A table's slots (src/shared/table-slots.mjs, the one reading the page editor and the server share).
const tableSlots = table => slotsOf([...table.rows]);

// The width the reader gave a cell's column (px), or null.
const columnWidthOf = cell => {
  const width = parseFloat(cell.style.getPropertyValue('--doc-column-width'));
  return width > 0 ? width : null;
};

/**
 * The widths the reader gave the table's columns (a column's first cell alone with one, top down: a
 * merged cell gives none; shared/table-slots.mjs columnWidths), px or null each; null when none has
 * one or its cells tile no rectangle.
 */
export function manualWidths(table) {
  const slots = tableSlots(table);
  if (!slots) return null;
  const widths = columnWidths(slots, columnWidthOf);
  return widths.some(width => width !== null) ? widths : null;
}

// The reader's widths of a table's columns, a column without one as wide as its widest cell (COLUMN_FLOOR to
// COLUMN_NATURAL_MAX px).
const naturalWidths = (slots, widths, measureCell) => widths.map((width, index) => width ?? Math.min(COLUMN_NATURAL_MAX, Math.max(COLUMN_FLOOR, ...columnCells(slots, index).map(measureCell))));

// The rule a table's columns take at widths the reader gives them in a text of `room` px, `full` px at its full width
// (given.js): shown(widths) → the widths they are shown at, showing(shown) → the widths that show so. What the cells hold
// is read once, and only for a table that narrows.
function givenRule(table, slots, room, full, measureCell) {
  let floors = null;
  const read = widths => {
    if (!floors) {
      const {font, family} = measureCell.style(tableRows(table)[0]?.cells[0] || table);
      floors = floorsOf(slots, room, measureCell, measurerFor(font, family));
    }
    return floors(widths);
  };
  return {shown: widths => givenWidths(widths, room, full, read), showing: shown => widthsShowing(shown, room, full, read)};
}

/**
 * For the page editor's tools that size a table's columns (src/editor/page/table/widths.mjs): the room its columns have in the
 * text (px, its frame as wide as it may be), that room once the text has its full width (`full`), the reader's widths as they
 * are given (`natural`: null for a table the kit lays out, or one with a width of its own) and the rule they are shown by
 * (`shown(widths)` and the other way `showing(shown)`, which lay nothing out). Null for a table without a frame, or whose
 * cells tile no rectangle.
 */
export function sizingOf(table) {
  const frame = frameOf(table);
  const slots = tableSlots(table);
  const room = frame.wrapper && slots ? roomOf(frame.wrapper, '100%') : 0;
  if (!(room > 0)) return null;
  const measureCell = createCellMeasurer(table);
  const widths = frame.sized ? null : manualWidths(table);
  const full = fullRoom(frame.wrapper, room);
  return {room, full, natural: widths && naturalWidths(slots, widths, measureCell), ...givenRule(table, slots, room, full, measureCell)};
}

// Columns at the reader's widths, their text wrapping inside them; the frame as wide as the table up to
// the text's width. Where the text is narrower than at its full width its columns narrow with it (given.js); a table
// at its floors there, or made wider than the text, scrolls in its frame. A frame with a width of its own keeps it,
// and the columns grow or shrink in proportion to fill it. Returns the room it measured (px), or null.
function manualLayout(table, frame, widths, measureCell) {
  const {wrapper} = frame;
  const slots = tableSlots(table);
  const natural = naturalWidths(slots, widths, measureCell);
  const frameSize = sizedInside(frame);
  const room = frameSize?.inner ?? (wrapper ? roomOf(wrapper, '100%') : null);
  const added = list => list.reduce((sum, width) => sum + width, 0);
  const given = added(natural);
  const sizes = frameSize ? natural.map(width => width * (frameSize.inner * frameSize.wider) / given)
    : room > 0 && given > room ? givenRule(table, slots, room, fullRoom(wrapper, room), measureCell).shown(natural) : natural;
  // Narrowed to the room: that width exactly (the sum of the shares is a hair off it).
  const narrowed = !frameSize && sizes !== natural;
  const total = narrowed && Math.abs(added(sizes) - room) < 0.01 ? room : added(sizes);
  table.classList.add('doc-table--auto');
  table.style.width = `${total}px`;
  clearColumnMarks(table);
  if (wrapper) {
    const edges = frameEdges(wrapper);
    setAttribute(wrapper, 'data-doc-min-width', String(Math.min(total, COLUMN_FLOOR) + edges));
    // Wider than the text: past it where the look lets it (across.js), else in the frame at the text's width.
    if (!placeFrame(wrapper, total, room) && !frameSize) setStyle(wrapper, 'width', total < room ? `${total + edges}px` : '100%');
  }
  writeColgroup(table, sizes.map((width, index) => ({width: `${width}px`, key: String(index)})));
  layouts.set(table, sizes.map((width, index) => ({key: String(index), kind: 'compact', preferredWidth: frameSize ? width : natural[index], softMinWidth: width, hardMinWidth: width, width, ratio: width / total})));
  // A cell as wide as the columns it stands in.
  for (const [cell, {c, cols}] of slots?.places ?? []) markRunWrap(cell, sizes.slice(c, c + cols).reduce((sum, width) => sum + width, 0), measureCell);
  return room;
}

// Widths under `floor` raised toward it with `room` px: the narrowest first, to one level (water filling).
function raiseNarrow(widths, room, floor) {
  const low = widths.filter(width => width < floor).sort((a, b) => a - b);
  let level = floor;
  if (low.reduce((sum, width) => sum + floor - width, 0) > room) {
    let sum = 0;
    for (let index = 0; index < low.length; index++) {
      sum += low[index];
      level = (room + sum) / (index + 1);
      if (index === low.length - 1 || level <= low[index + 1]) break;
    }
  }
  return widths.map(width => Math.max(width, Math.min(level, floor)));
}

// The table laid out, and its frame's scrollbars and line placed over the frame as it now is:
// whether or not the frame's size changed (a frame that grows and shrinks back within one layout
// tells its observer nothing), so the line never keeps a size the frame had; and what the frame
// hides said again (words may have moved within sizes that stayed). What it left the elements its
// observer watches at is kept (leftAt), so that the observer does not take the layout's own widths
// for a change; `observed`: the observer alone asked for it (followChain).
export function refreshLayout(table, {observed = false} = {}) {
  idleLayouts.delete(table);
  const measure = createCellMeasurer(table);
  const room = layOut(table, measure);
  measure.done();
  markWhole(table);
  followChain(table, room, observed);
  const watched = observedOf.get(table);
  if (watched) leftAt.set(table, new Map(watched.map(element => [element, innerWidth(element)])));
  const wrapper = wrapperOf(table);
  if (wrapper) placeScrollbars(wrapper, {renote: true});
}

// The table laid out by the rule its columns take (its plan, planOf); returns the room it measured (px), or null.
function layOut(table, measure, plan = planOf(table)) {
  const {frame, manual, headers, rows, count, allocated} = plan;
  if (manual) return manualLayout(table, frame, manual, measure);
  if (!allocated) return nativeLayout(table, frame);
  return allocatedLayout(table, frame, headers, rows, count, measure);
}

// Which rule a table's columns take, and what it reads for it: { frame (frameOf), manual: the reader's widths
// (manualWidths) or null, headers, rows, count, allocated: whether its columns are allocated from its cells (else the
// browser lays it out) }.
function planOf(table) {
  const headers = [...(table.tHead?.rows[0]?.cells || [])];
  // The body's rows and its footer's (a total): each column as wide as the cells it holds need.
  const rows = [...tableRows(table), ...footRows(table)];
  const frame = frameOf(table);
  // Columns the reader sized are laid out at those widths, merged cells or not.
  const manual = manualWidths(table);
  // Its columns: the header row's cells, or a table without one the first row's.
  const count = headers.length || rows[0]?.cells.length || 0;
  // Spanning/multilevel tables retain native layout; there is no unambiguous column input.
  const spanned = !manual && [...table.rows].some(row => [...row.cells].some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1));
  const allocated = !manual && Boolean(count) && !(table.tHead && table.tHead.rows.length !== 1) && !spanned;
  return {frame, manual, headers, rows, count, allocated};
}

// What the elements a table's observer watches (the element its frame stands in, and the frame)
// measured (innerWidth) once its last layout's writes were done: a width the layout itself wrote, or
// one that followed from it, is no change for the observer.
const observedOf = new WeakMap(); // table -> [elements its observer watches]
const leftAt = new WeakMap(); // table -> Map(element -> px)

// Layouts the observer alone asks for, each within CHAIN_GAP of the last (a chain): the rooms they
// measured and how often the room came back to the one two layouts before (A, B, A: a frame whose
// width feeds back into its room through what holds it, which no layout of its own can settle).
// RETURNS_MAX such returns hold the chain: the observer is not followed for HOLD ms after its last
// layout, then the table is laid out once more. Any other layout (the table's content, the fonts,
// the window, an element around it shown, DocTables.layout) starts a chain afresh.
const CHAIN_GAP = 100; // ms
const RETURNS_MAX = 3;
const HOLD = 1000; // ms
const chains = new WeakMap(); // table -> { at, rooms, returns, held, timer }
function followChain(table, room, observed) {
  const now = performance.now();
  const chain = chains.get(table);
  if (!observed || !chain || now - chain.at > CHAIN_GAP) {
    if (chain?.timer) clearTimeout(chain.timer);
    chains.set(table, {at: now, rooms: [room], returns: 0, held: false, timer: 0});
    return;
  }
  const near = other => typeof room === 'number' && typeof other === 'number' && Math.abs(room - other) < SUBPIXEL;
  if (!near(chain.rooms.at(-1)) && near(chain.rooms.at(-2))) chain.returns++;
  chain.rooms = [...chain.rooms.slice(-2), room];
  chain.at = now;
  chain.held = chain.returns >= RETURNS_MAX;
}
// Whether the observer is held for the table (a chain that came back to its rooms): if so, the table
// is laid out once HOLD has passed since its chain's last layout.
function held(table) {
  const chain = chains.get(table);
  if (!chain?.held) return false;
  chain.timer ||= setTimeout(() => {
    chains.delete(table);
    queueLayout(table);
  }, Math.max(0, chain.at + HOLD - performance.now()));
  return true;
}

// The frame shown whole or at the kit's height (whole.js): data-doc-whole on it when its table
// is short or mostly words, which styles/table.css reads. A short table's cells are not read; a
// long one's text is, and what it said is kept until that text changes (a layout comes with each
// resize too). A frame that has just taken the kit's height keeps the caret in sight.
const wholeTexts = new WeakMap(); // table -> { text, whole }: its text when last read, and what it said
function markWhole(table) {
  wholeOf(table)?.();
}
// markWhole in two halves: what the table says read (its text, no layout), and the frame marked by it, the function
// returned (null for a table without a frame).
function wholeOf(table) {
  const wrapper = wrapperOf(table);
  if (!wrapper) return null;
  const rows = bodyRows(table);
  const whole = rows.length <= WHOLE_ROWS || mostlyWords(table, rows);
  return () => {
    const was = wrapper.hasAttribute('data-doc-whole');
    wrapper.toggleAttribute('data-doc-whole', whole);
    if (was && !whole) keepCaret(wrapper);
  };
}

// The rows of a table's body that count as its rows: a table without a thead whose body begins with
// a row of header cells alone (its header row, written in the body) does not count that one.
function bodyRows(table) {
  const rows = tableRows(table);
  const headerCells = row => row.cells.length > 0 && [...row.cells].every(cell => cell.tagName === 'TH');
  return !table.tHead && rows.length > 1 && headerCells(rows[0]) && !headerCells(rows[1]) ? rows.slice(1) : rows;
}

// Whether at least half of the body's text stands in its columns of words (whole.js): each body
// cell's text by its column (a merged cell in its first), each column's kind as the allocator reads
// it (columnKind) and its text measured on one line in the table's font.
const textMeasurers = new Map(); // font -> createTextMeasurer(font): each keeps what it measured
function mostlyWords(table, rows) {
  const slots = slotsOf(rows);
  const columns = [];
  rows.forEach(row => [...row.cells].forEach((cell, index) => {
    const text = cellText(cell);
    if (text) (columns[slots ? slots.places.get(cell).c : index] ??= []).push(text);
  }));
  const font = fontFor(rows[0]?.cells[0] || table);
  const text = `${font}\n${columns.map(texts => texts?.join('\n') ?? '').join('\f')}`;
  const kept = wholeTexts.get(table);
  if (kept?.text === text) return kept.whole;
  if (!textMeasurers.has(font)) textMeasurers.set(font, createTextMeasurer(font));
  const measure = textMeasurers.get(font);
  const whole = shownWhole(rows.length, columns.filter(Boolean).map(texts => ({
    words: columnKind('', texts, measure) === 'narrative',
    width: texts.reduce((sum, each) => sum + measure(each), 0),
  })));
  wholeTexts.set(table, {text, whole});
  return whole;
}

// A frame that has just taken the kit's height (a row put in at the end of a table of 20 in the
// preview, the caret in it) scrolled down as little as brings the caret's cell over its bottom edge.
function keepCaret(wrapper) {
  const node = globalThis.getSelection?.()?.focusNode;
  const cell = (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest('td, th');
  if (!cell || !wrapper.contains(cell)) return;
  const frame = wrapper.getBoundingClientRect();
  const below = cell.getBoundingClientRect().bottom - (frame.top + wrapper.clientTop + wrapper.clientHeight);
  if (below > 0) wrapper.scrollTop += below;
}

// The browser lays the table out. In a frame with a width of its own the table fills it (the browser
// shares the room out among its columns), past the reading width as much wider as the frame's share says.
function nativeLayout(table, frame) {
  if (table.classList.contains('doc-table--auto')) clearAuto(table, frame.wrapper);
  const frameSize = sizedInside(frame);
  if (frameSize) {
    table.dataset.docFilled = '';
    table.style.width = frameSize.wider > 1 ? `${frameSize.inner * frameSize.wider}px` : '100%';
    placeFrame(frame.wrapper, frameSize.inner * frameSize.wider, frameSize.inner);
  } else {
    if (table.hasAttribute('data-doc-filled')) {
      table.removeAttribute('data-doc-filled');
      table.style.removeProperty('width');
    }
    nativeAcross(table, frame.wrapper);
  }
  return frameSize?.inner ?? null;
}

// A table the browser lays out, its frame as wide as the table (styles/table.css: at most the text's width),
// past the text where the look lets it (across.js): the width the browser gives the table with the page's area
// for its frame (the most of its columns' widths, at most that, or the least they take where that is more)
// read, the frame as it was put back at once, then the frame placed by it.
function nativeAcross(table, wrapper) {
  if (!wrapper) return;
  if (!wideTable(wrapper)) return void clearAcross(wrapper); // nothing measured where the look (or its own word) keeps it in the text
  const available = roomOf(wrapper, '100%');
  const edges = frameEdges(wrapper);
  const room = acrossRoom(wrapper, available, edges);
  if (room === null) return void clearAcross(wrapper);
  const before = {width: wrapper.style.width, maxWidth: wrapper.style.maxWidth};
  wrapper.style.maxWidth = 'none';
  wrapper.style.width = `${room + edges}px`;
  let natural;
  try {
    natural = table.getBoundingClientRect().width;
  } finally {
    wrapper.style.width = before.width;
    wrapper.style.maxWidth = before.maxWidth;
  }
  placeFrame(wrapper, natural, available);
}

// Whether a cell that wraps keeps its words whole (data-column-wrap="words", styles/table.css: keep-all,
// a long run in it no longer broken anywhere): a header or a short field where its column holds its
// longest word (WORD_BREAKS); a cell of a column of identifiers (token-heavy) where its column holds the
// longest stretch the browser then keeps on a line (measure.held: a dataset's or a hash's name), so that
// each such name starts a line of its own whole, never broken where the line before it ends.
function keepsWords(cell, kind, width, measureCell) {
  if (cell.tagName === 'TH' || kind === 'compact') return measureCell.word(cell) <= width + 0.5;
  return kind === 'token-heavy' && measureCell.held(cell) <= width + 0.5;
}

// The columns' widths allocated from the cells' text (auto-column-widths.ts). Returns the room it
// measured (px), or null.
function allocatedLayout(table, frame, headers, rows, count, measureCell) {
  table.removeAttribute('data-doc-filled');
  const {wrapper, sized, wider} = frame;
  const parent = wrapper || table.parentElement;
  if (!parent) return null;
  // A wrapper with a width of its own (--doc-span, the reader's size from the preview) keeps
  // it, and the table fills it; past a share of 1 the wrapper stays at the reading width and the
  // table is that much wider, scrolling sideways. Any other wrapper is measured as wide as it may be
  // (100%, put back at once: roomOf) and takes the width its columns need, written once at the end.
  if (sized && wrapper.style.width) wrapper.style.width = '';
  const style = getComputedStyle(parent);
  const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const border = (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
  // The frame's own scrollbars are hidden (styles/table.css; the kit draws thin ones over it, below),
  // so its whole inner width is the columns'. A frame with a width of its own placed past the text
  // (across.js) is measured as the text holds it (its max-width the stylesheet's while it is read).
  const held = sized && wrapper.hasAttribute(ACROSS) ? wrapper.style.maxWidth : '';
  if (held) wrapper.style.maxWidth = '';
  // (A table of a batch, refreshLayouts, has its room read with the batch's: batchRooms.)
  const available = batchRooms.has(table) ? batchRooms.get(table) : roomOf(parent, wrapper && !sized ? '100%' : null);
  if (held) wrapper.style.maxWidth = held;
  if (!(available > 0)) return null;
  // (Read as the measurer reads the cell: once a layout. The allocator measures the cells' texts in that font with the
  // page's measurer of it, which keeps them from one layout to the next: measurerFor.)
  const {font, family} = measureCell.style(rows[0]?.cells[0] || table);
  const measureText = measurerFor(font, family);
  const cellPadding = cellPaddingFor(measureCell.style(rows[0]?.cells[0] || headers[0]).read);
  const measuredCells = new Map();
  for (const cell of [...headers, ...rows.flatMap(row => [...row.cells])]) measuredCells.set(cell, measureCell(cell));
  // On a narrow screen a third of the room: the most a column of text needs for its words; for a run
  // no line breaks in, the room the other columns leave at that (NARROW).
  const narrow = Boolean(globalThis.matchMedia?.(NARROW).matches);
  const share = narrow ? available / 3 : Infinity;
  const runRoom = narrow ? Math.max(share, available - (count - 1) * share) : Infinity;
  const columns = Array.from({length: count}, (_, index) => {
    const cells = [headers[index], ...rows.map(row => row.cells[index])].filter(Boolean);
    // The least its runs allow (a run of code or a number range whole on a line), when it has one;
    // on a narrow screen the widest piece of its words no line breaks in, where that is wider than its
    // share: a Latin word whole (comprehension, never comprehen|sion) up to 60% of the room, since the
    // table scrolls sideways anyway (a column is never under 120px); a Chinese column's
    // pieces are a character each, under any share, so it is as it was, and inline code keeps its own
    // rule (its runs, above: they break after a slash or a dot).
    const piece = narrow ? Math.max(0, ...cells.map(measureCell.prose)) : 0;
    const least = Math.max(Math.min(runRoom, Math.max(0, ...cells.map(measureCell.least))), piece > share ? Math.min(piece, available * 0.6) : 0);
    return {
      key: headers[index]?.dataset.columnKey || String(index),
      header: headers[index] ? cellText(headers[index]) : '',
      headerWidth: headers[index] ? measuredCells.get(headers[index]) : 0,
      // Include filtered-out rows so toggling a filter does not shift the columns.
      cells: rows.map(row => row.cells[index] ? cellText(row.cells[index]) : ''),
      cellWidths: rows.map(row => measuredCells.get(row.cells[index]) ?? 0),
      // Its longest words (WORD_BREAKS), for a short text column that wraps beside columns of prose.
      headerWordWidth: headers[index] ? measureCell.word(headers[index]) : 0,
      cellWordWidths: rows.map(row => row.cells[index] ? measureCell.word(row.cells[index]) : 0),
      // Its widest pieces no line breaks in (PIECE_BREAKS), the least such a column is lowered to.
      cellPieceWidths: rows.map(row => row.cells[index] ? measureCell.piece(row.cells[index]) : 0),
      // A numeric column (cells.js) keeps its floor on a narrow screen: a number never wraps.
      numeric: cells.some(cell => cell.classList.contains('number')),
      ...(least > 0 ? {minWidth: least} : {}),
    };
  });
  const target = available * wider;
  const options = {font, cellPadding, ...(share < Infinity ? {maxReadableFloor: share} : {})};
  let result = allocateColumnWidths(columns, {totalWidth:target, ...options}, measureText);
  let sum = result.reduce((value, column) => value + column.width, 0);
  // Wider than the text (its columns at their readable floors still past it), in the body, where the look lets
  // it (宽表格, across.js): the columns allocated again over the room past the text, the page's area at
  // full width, so that they wrap as little as that room lets them; the frame placed on it below. Whether it
  // is wider is read with its long identifiers whole (keepLongWords): a table that fits the text only by
  // breaking a dataset's or a hash's name goes past the text, where the name may stay whole.
  const mayCross = !sized && wrapper && wideTable(wrapper);
  const crossing = mayCross && sum <= available + 0.5
    ? allocateColumnWidths(columns, {totalWidth:target, ...options, keepLongWords:true}, measureText).reduce((value, column) => value + column.width, 0)
    : sum;
  const across = mayCross && crossing > available + 0.5 ? acrossRoom(wrapper, available, border + padding) : null;
  if (across !== null) {
    result = allocateColumnWidths(columns, {totalWidth:across, ...options}, measureText);
    sum = result.reduce((value, column) => value + column.width, 0);
  }
  // A table is as wide as its columns need, whatever their number. While it fits the reading
  // width, no column is narrower than a new column (COLUMN_FLOOR): the room left raises
  // the narrow ones, so an empty or short column does not shrink to its few characters.
  if (!sized && sum < available) {
    const raised = raiseNarrow(result.map(column => column.width), available - sum, COLUMN_FLOOR);
    result.forEach((column, index) => { column.width = raised[index]; });
    // All the room taken: the frame's width exactly (the sum of the shares is a hair off it).
    sum = Math.min(available, raised.reduce((value, width) => value + width, 0));
    if (available - sum < 0.01) sum = available;
    result.forEach(column => { column.ratio = column.width / sum; });
  }
  const tableWidth = sized ? Math.max(target, sum) : sum;
  // What it writes, below: at once, or, in a batch (refreshLayouts: heldWrites), once every table of it is read; a
  // frame placed past the text then read for where it goes before anything is written (acrossPlace).
  const place = heldWrites && across !== null ? acrossPlace(wrapper, Math.min(tableWidth, across) + border + padding) : null;
  const write = () => {
    table.classList.add('doc-table--auto');
    // A wrapper with a width of its own is rarely a whole number of pixels, and the reader may set
    // it right at the columns' floors: a table that fills it, or would overhang it by a few pixels,
    // takes 100% (its columns give up those pixels) rather than scrolling by a hair.
    table.style.width = sized && tableWidth <= available + 4 ? '100%' : `${tableWidth}px`;
    // The narrowest the wrapper may get before the table scrolls (the columns' readable floors, with what
    // it gives up to fit given: leastWidths), for the preview's resize handle.
    if (wrapper) setAttribute(wrapper, 'data-doc-min-width', String(Math.ceil(result.reduce((value, column) => value + (leastWidths.get(column) ?? column.softMinWidth), 0) + border + padding)));
    if (place) writeAcross(wrapper, place);
    else if (across !== null) placeAcross(wrapper, Math.min(tableWidth, across) + border + padding);
    else if (wrapper && sized) placeFrame(wrapper, tableWidth, available);
    else if (wrapper) {
      clearAcross(wrapper);
      setStyle(wrapper, 'width', tableWidth >= available - 0.01
        ? '100%'
        : `${tableWidth + border + padding}px`);
    }
    writeColgroup(table, result.map(column => ({width: `${column.ratio * 100}%`, key: column.key})));
    result.forEach((column, index) => {
      for (const cell of [headers[index], ...rows.map(row => row.cells[index])].filter(Boolean)) {
        setAttribute(cell, 'data-column-kind', column.kind);
        // P90 deliberately ignores extremes: wrap outliers instead of clipping or overlapping. A
        // header or a short field that wraps keeps its words whole where its column holds its longest
        // one ("words", styles/table.css), else breaks between characters (never before a closing mark).
        const width = column.ratio * tableWidth;
        if (measuredCells.get(cell) > width + 0.5) setAttribute(cell, 'data-column-wrap', keepsWords(cell, column.kind, width, measureCell) ? 'words' : '');
        else cell.removeAttribute('data-column-wrap');
        markRunWrap(cell, width, measureCell);
      }
    });
    layouts.set(table, result.map(column => ({...column, width:column.ratio * tableWidth})));
  };
  if (heldWrites) heldWrites.push(write);
  else write();
  return available;
}

// Tables laid out in the next frame, at most once each; `observed`: asked by its observer alone (a
// layout asked for anything else as well is not).
const observedOnly = new WeakSet();
export function queueLayout(table, {observed = false} = {}) {
  if (!observed) observedOnly.delete(table);
  else if (!pendingLayouts.has(table)) observedOnly.add(table);
  pendingLayouts.add(table);
  if (layoutFrame) return;
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = 0;
    const tables = [...pendingLayouts];
    pendingLayouts.clear();
    const list = [];
    for (const table of tables) {
      const observed = observedOnly.has(table);
      observedOnly.delete(table);
      if (table.isConnected) list.push({table, observed});
    }
    refreshLayouts(forThisFrame(list));
  });
}

// A long page's first layout (0.5.4): of the tables laid out for the first time in the frame the page shows in, those that
// begin more than FAR windows below the window's top are put off to when the page is idle (idleLayout), where they are many
// cells together (PUT_OFF_CELLS): on 300 KB of Markdown (1,800 cells) measuring them all held that frame ~130 ms. Every one
// above and on the screens the reader may see next is laid out in the frame, so that nothing on them moves after it, wherever
// the page stands (its top, or the place the reader left it at); a scroll that comes while some wait (the page put back where
// the reader was, a link followed) has those above and near where it came to laid out before its frame is drawn. The page is
// not said drawn (data-doc-drawn: DocKit.hold) before the last is laid out; a print has them all laid out first.
const FAR = 2;
const PUT_OFF_CELLS = 600;
const PUT_OFF_SLICE = 500; // cells an idle slice lays out while tables put off wait: ~30 ms, the editor's start waiting no longer
const begun = new WeakSet(); // tables whose first layout came, in a frame or put off
let release = null; // lets the page be said drawn, while tables put off wait
/** Whether `table` waits for its first layout, put off to when the page is idle: nothing else needs to ask for one meanwhile. */
export const putOff = table => release !== null && idleLayouts.has(table);
const cellsIn = table => table.rows.length * (table.rows[0]?.cells.length || 1);
function forThisFrame(list) {
  const first = list.filter(({table}) => !begun.has(table));
  for (const {table} of first) begun.add(table);
  const cells = tables => tables.reduce((sum, {table}) => sum + cellsIn(table), 0);
  if (cells(first) <= PUT_OFF_CELLS) return list;
  const far = first.filter(({table}) => isFar(table));
  if (cells(far) <= PUT_OFF_CELLS) return list;
  release ??= globalThis.DocKit?.hold?.(far[0].table) ?? (() => {});
  for (const {table} of far) idleLayout(table);
  const put = new Set(far);
  return list.filter(each => !put.has(each));
}
const isFar = table => table.getBoundingClientRect().top > FAR * (globalThis.innerHeight || Infinity);
const layOutWaiting = (which) => {
  if (!release) return;
  const now = [...idleLayouts].filter(table => table.isConnected && which(table));
  if (now.length > 0) refreshLayouts(now.map(table => ({table, observed: false})));
};
globalThis.addEventListener?.('scroll', () => layOutWaiting(table => !isFar(table)), {passive: true});
globalThis.addEventListener?.('beforeprint', () => layOutWaiting(() => true));

// The tables of one frame (`list`: { table, observed } each) laid out, each as refreshLayout lays it out, but those
// whose room no other table's layout can change (inBatch) together: what they read of the page's layout read for all
// of them before any is written (their rooms, then what each layout reads; then every write; then the widths their
// observers watch, their scrollbars read, and written), so that the browser lays the page out a few times for the
// frame, not three times for each table (on a page of 9,500 blocks each layout walks the page's flow, ~10 ms: 477
// tables of a 704 KB Markdown file took 14 s). The others after them, one by one, as refreshLayout lays one out: a
// table in a container (a column, a disclosure, a cell, a section), one the reader sized, one of merged cells.
function refreshLayouts(list) {
  const plans = new Map();
  const batch = list.length < 2 ? [] : list.filter(({table}) => {
    const plan = inBatch(table);
    if (plan) plans.set(table, plan);
    return Boolean(plan);
  });
  if (batch.length < 2) {
    for (const {table, observed} of list) refreshLayout(table, {observed});
    return;
  }
  // The rooms (roomOf for each: its frame as wide as it may be, measured, put back at once), every frame at 100% at
  // once, and what the elements each observer watches measured with them (watchedAt): the widths its room was read
  // at, so that a change of them by the batch's own writes (the page's scrollbar come or gone) lays it out again.
  const frames = batch.map(({table}) => ({table, wrapper: plans.get(table).frame.wrapper}));
  const watchedAt = new Map(); // element -> px
  for (const each of frames) {
    each.width = each.wrapper.style.width;
    if (each.width !== '100%') each.wrapper.style.width = '100%';
  }
  try {
    for (const each of frames) {
      batchRooms.set(each.table, innerWidth(each.wrapper));
      for (const element of observedOf.get(each.table) ?? []) if (element !== each.wrapper && !watchedAt.has(element)) watchedAt.set(element, innerWidth(element));
    }
  } finally {
    for (const each of frames) if (each.wrapper.style.width !== each.width) each.wrapper.style.width = each.width;
  }
  // Each laid out with its writes held (allocatedLayout), and what it says of its height (markWhole) read; a layout
  // that fails leaves the others to be written, and is thrown once they are.
  const writes = [];
  const done = [];
  let failed = null;
  heldWrites = writes;
  try {
    for (const {table, observed} of batch) {
      try {
        idleLayouts.delete(table);
        const measure = createCellMeasurer(table);
        const room = layOut(table, measure, plans.get(table));
        measure.done();
        const whole = wholeOf(table);
        writes.push(() => {
          whole?.();
          followChain(table, room, observed);
        });
        done.push(table);
      } catch (error) {
        failed ??= error;
      } finally {
        batchRooms.delete(table);
      }
    }
  } finally {
    heldWrites = null;
  }
  for (const write of writes) write();
  for (const table of done) {
    const watched = observedOf.get(table);
    if (watched) leftAt.set(table, new Map(watched.map(element => [element, watchedAt.get(element) ?? innerWidth(element)])));
  }
  const placed = done.map(table => measureScrollbars(wrapperOf(table), {renote: true}));
  for (const place of placed) place?.();
  const rest = list.filter(({table}) => !plans.has(table));
  for (const {table, observed} of rest) refreshLayout(table, {observed});
  if (failed) throw failed;
}

// A table of the batch (refreshLayouts), its plan (planOf), or null: one whose columns are allocated (allocatedLayout:
// none the reader sized, no merged cell) in a frame of no width of its own straight in the page (main.doc-page: a
// block as wide as the page whatever it holds, container-type inline-size, styles/page.css), so that its room, the
// page's width less the frame's edges, is no other table's to change.
function inBatch(table) {
  const plan = planOf(table);
  const {wrapper, sized} = plan.frame;
  const page = wrapper?.parentElement;
  return plan.allocated && !sized && page?.tagName === 'MAIN' && page.classList.contains('doc-page') ? plan : null;
}
// While a batch is read: the room each of its tables was measured at (allocatedLayout takes it instead of measuring),
// and the writes held (allocatedLayout's own, pushed here instead of done).
const batchRooms = new WeakMap(); // table -> px
let heldWrites = null;

// Tables laid out once the page is idle (a second at most): content rebuilt to look as it did (the
// page editor starting, DocKit.quietly), which seldom changes a width, is measured again then,
// not in the frame the editor starts in. A table laid out meanwhile is not laid out again for it.
// IDLE_CELLS cells' tables a frame, in the order they were rebuilt, the rest once the page is idle
// again: a page of 1,463 tables (77,540 cells) laid them out in one task of 2.5 s, which held
// whatever the reader did then; a slice is ~0.1 s.
const IDLE_CELLS = 4000;
const later = run => (globalThis.requestIdleCallback ? requestIdleCallback(run, {timeout: 1000}) : setTimeout(run, 50));
const idleLayouts = new Set();
let idleQueued = false;
export function idleLayout(table) {
  idleLayouts.add(table);
  if (idleQueued) return;
  idleQueued = true;
  const run = () => {
    idleQueued = false;
    let cells = 0;
    for (const table of idleLayouts) {
      if (cells >= (release ? PUT_OFF_SLICE : IDLE_CELLS)) break;
      idleLayouts.delete(table);
      if (!table.isConnected) continue;
      cells += cellsIn(table);
      queueLayout(table);
    }
    if (idleLayouts.size === 0) {
      const drawn = release;
      release = null;
      if (drawn) requestAnimationFrame(drawn); // after the frame the last are laid out in
      return;
    }
    idleQueued = true;
    later(run);
  };
  later(run);
}

// The table watched: laid out again when the element its frame stands in, or the frame (one with a
// share of its own also narrows by itself), changes width, by SUBPIXEL or more from what the last
// layout left it at (leftAt): never for a width the layout itself wrote or caused.
export function applyColumnWidths(table, {layout = true} = {}) {
  if (!layoutObservers.has(table)) {
    const observer = new ResizeObserver(entries => {
      const left = leftAt.get(table);
      const changed = entries.some(({target, contentRect}) => !(Math.abs(contentRect.width - (left?.get(target) ?? NaN)) < SUBPIXEL));
      if (changed && !held(table) && !putOff(table)) queueLayout(table, {observed: true});
    });
    const wrapper = wrapperOf(table);
    const parent = wrapper ? wrapper.parentElement : table.parentElement;
    const watched = [parent, wrapper].filter(Boolean);
    watched.forEach(element => observer.observe(element));
    observedOf.set(table, watched);
    layoutObservers.set(table, observer);
    if (wrapper) drawScrollbars(wrapper, table, {waits: () => putOff(table)});
  }
  if (layout) queueLayout(table);
}

export function applyLayoutDefaults(table, options) {
  applyColumnWidths(table, options);
  return table;
}

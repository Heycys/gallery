import { lineOf, lineStarts, unitAtLine } from "../../../formats/markdown/lines.mjs";

// What a panel's page is, whichever protocol speaks with its host (docs/folders.md "The embed"): the snapshot's page as the embed
// source served it, and where things are in it. Both protocols' pages (./v1.mjs, ./v2.mjs) read it alike:
//   - where the reader is (placeNow: { view, line, top }, the line at the top of the window and how far below the top its block
//     starts), the reader put at a line (goTo), a block marked a moment (mark), a heading's line (headingLine), an offset's;
//   - what the reader selected, as offsets of the source: in the rendered view the blocks at its two ends and the page's words
//     around it (renderedParts: what a quote of either protocol is made of), in the source view (and a data file's raw view, the
//     same page of lines) the offsets its two ends map to (sourceParts); a data file's record a quote's lines are of (recordOf: its
//     data's records, where each starts); a picture's page (view "image") has nothing of the kind;
//   - its links (a link of the web handed to `openLink`, one of the page's own place scrolled to, any other nothing) and drops
//     (nothing), its listeners (one list, all let go as the page is disposed);
//   - its look: the theme (light, dark, or the system's: the kit's doc-theme-request, and data-embed-theme on the root, which the
//     embed's own style reads), the zoom (CSS zoom on the root);
//   - its words read again (refresh) once a newer version of them was swapped in where they were (./v2.mjs, a buffer's page that
//     follows its host's changes): the source, its blocks' lines, what it kept of its rows and blocks;
//   - a page of lines on the text surface (useSurface: ../embed-text.mjs, once CodeMirror is up in place of the rows): where the
//     reader is, the reader put at a line, a line marked, what is selected and its offsets, the source itself (the editor's words,
//     edited or not) are the surface's from then on; the rest as before.
// Framed, the page is hidden until its host's first word that shows it (v1's init, v2's open); a page of a problem, or one at the
// top of a window of its own, shows at once.

const REVEAL_SHOWN = 1600;

/** The page's view of `config` (the page's data): see above. `openLink(url)` opens a link of the web (a URL object). */
export function createView(config, { openLink }) {
  const framed = window.parent !== window;
  const root = document.documentElement;
  let md = typeof config.md === "string" ? config.md : "";
  let starts = null;
  // The text surface in place of the rows (useSurface), or null.
  let surface = null;
  const startsOf = () => (surface ? surface.starts() : (starts ??= lineStarts(md)));
  let lines = Array.isArray(config.lines) ? config.lines : [];
  let lineById = new Map(lines.map((unit) => [unit.id, unit]));
  const listeners = [];
  let disposed = false;
  let shown = !framed;
  const listen = (target, type, handler, options) => {
    target.addEventListener(type, handler, options);
    listeners.push(() => target.removeEventListener(type, handler, options));
  };

  // ---------- what the page shows ----------

  if (framed && !config.problem) root.style.visibility = "hidden";
  const show = () => {
    shown = true;
    root.style.visibility = "";
  };

  // ---------- where things are ----------

  // (A data file's raw lines are a source page too: ./snapshot-page.mjs makes both of its lines.)
  const sourceView = config.view === "source" || config.view === "raw";
  const records = config.records && typeof config.records === "object" ? config.records : null;
  // The record (from 1) of a data file that lines `lines` ({ start, end }, from 1) are of: the one their first line is in; for lines
  // that start before the first record (a CSV's header), the first one they reach; null for none, or a page of no records.
  const recordOf = (lines) => {
    const first = records?.first;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(lines?.start)) return null;
    const line = Math.max(lines.start, first);
    if (line > (lines.end ?? lines.start) && lines.start < first) return null;
    const starts = Array.isArray(records.starts) ? records.starts : null;
    if (!starts) {
      const index = line - first + 1;
      return Number.isSafeInteger(records.count) && index > records.count ? null : index;
    }
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= line) low = middle;
      else high = middle - 1;
    }
    return starts.length ? low + 1 : null;
  };
  const rowsOf = () => [...document.querySelectorAll("main.web-source > .ln:not([data-kind='skip'])")];
  let rows = null;
  const rowList = () => (rows ??= rowsOf());
  const elementOfUnit = (id) => (typeof id === "string" && id ? document.querySelector(`[data-block-id="${id.replace(/["\\]/g, "\\$&")}"]`) : null);
  // The element of line `line` (from 1): its row in the source view, the innermost block holding it (or the next) in the rendered one.
  const elementAtLine = (line) => {
    if (sourceView) {
      const all = rowList();
      return all.length ? all[Math.min(Math.max(line, 1), all.length) - 1] : null;
    }
    const found = unitAtLine(lines, line);
    return found ? elementOfUnit(found.unit.id) : null;
  };
  // The first of `elements` (in the page's order, top to bottom) whose box ends below the window's top, by halves.
  const firstShown = (elements) => {
    let [low, high] = [0, elements.length - 1];
    let found = null;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (elements[middle].getBoundingClientRect().bottom > 0) {
        found = elements[middle];
        high = middle - 1;
      } else low = middle + 1;
    }
    return found;
  };
  let topUnits = null;
  const topUnitList = () => (topUnits ??= [...document.querySelectorAll("[data-block-id]")].filter((element) => lineById.has(element.dataset.blockId) && !element.parentElement?.closest("[data-block-id]")));
  // Where the reader is: { view, line, top }.
  const placeNow = () => {
    if (surface) return surface.placeNow();
    if (sourceView) {
      const row = firstShown(rowList());
      if (!row) return null;
      return { view: config.view === "raw" ? "raw" : "source", line: rowList().indexOf(row) + 1, top: Math.round(row.getBoundingClientRect().top) };
    }
    let element = firstShown(topUnitList());
    if (!element) return null;
    // Into a list's items, a quote's blocks: the innermost block at the top.
    for (let depth = 0; depth < 8; depth++) {
      const inner = firstShown([...element.querySelectorAll(":scope [data-block-id]")].filter((each) => lineById.has(each.dataset.blockId) && each.parentElement?.closest("[data-block-id]") === element));
      if (!inner || inner.getBoundingClientRect().top > 0) break;
      element = inner;
    }
    const unit = lineById.get(element.dataset.blockId);
    return { view: "rendered", line: unit.startLine, top: Math.round(element.getBoundingClientRect().top) };
  };
  const goTo = (line, top = 0) => {
    if (surface) return surface.goTo(line, top);
    const element = elementAtLine(line);
    if (!element) return null;
    window.scrollTo({ top: Math.max(0, element.getBoundingClientRect().top + window.scrollY - top), behavior: "instant" });
    return element;
  };

  let revealed = null;
  let revealTimer = 0;
  const mark = (element) => {
    if (revealed) revealed.removeAttribute("data-embed-reveal");
    window.clearTimeout(revealTimer);
    revealed = element;
    element.setAttribute("data-embed-reveal", "");
    revealTimer = window.setTimeout(() => element.setAttribute("data-embed-reveal", "faded"), REVEAL_SHOWN);
  };
  // A heading's line, by its anchor or its words.
  const headingLine = (wanted) => {
    const words = wanted.trim().toLowerCase();
    const headings = Array.isArray(config.headings) ? config.headings : [];
    const found = headings.find((heading) => heading.anchor === wanted || heading.anchor === wanted.replace(/^#/, "")) ?? headings.find((heading) => String(heading.text ?? "").trim().toLowerCase() === words);
    return found ? lineById.get(found.id)?.startLine ?? null : null;
  };
  // An offset's line (of the source without its byte order mark).
  const offsetLine = (offset) => lineOf(startsOf(), Math.min(offset, (surface ? surface.md() : md).length));

  // ---------- what the reader selected ----------

  const header = () => document.querySelector(".doc-header, .doc-md-front");
  const closestUnit = (node) => {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    let unit = element?.closest("[data-block-id]") ?? null;
    while (unit && !lineById.has(unit.dataset.blockId)) unit = unit.parentElement?.closest("[data-block-id]") ?? null;
    return unit;
  };
  const textBetween = (fromNode, fromOffset, toNode, toOffset) => {
    const range = document.createRange();
    range.setStart(fromNode, fromOffset);
    range.setEnd(toNode, toOffset);
    return range.toString();
  };
  // The rendered page's selection `range` as what a quote is made of: { spans (the units at its two ends, the first and last it
  // crosses for an end outside any, the header's span when it starts there: offsets and lines of the source), words: { text,
  // start, end } (the page's words of those blocks, the selection in them) }, or null for one of no block.
  const renderedParts = (range) => {
    const crossed = () => [...document.querySelectorAll("[data-block-id]")].filter((element) => lineById.has(element.dataset.blockId) && range.intersectsNode(element));
    let first = closestUnit(range.startContainer);
    let last = closestUnit(range.endContainer);
    if (!first || !last) {
      const all = crossed();
      first ??= all[0] ?? null;
      last ??= all.at(-1) ?? null;
    }
    // A selection that ends where a block starts (a triple click) ends in the block before.
    if (last && last !== first && !last.contains(range.startContainer) && textBetween(last, 0, range.endContainer, range.endOffset) === "") {
      const before = crossed().filter((element) => element !== last && !element.contains(last) && (element.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING));
      last = before.at(-1) ?? first;
    }
    const spans = [first, last].filter(Boolean).map((element) => lineById.get(element.dataset.blockId));
    const top = header();
    if (config.header && top && range.intersectsNode(top)) spans.push(config.header);
    if (!spans.length) return null;
    const selected = range.toString();
    const from = first ?? top ?? document.body;
    const to = last ?? top ?? document.body;
    const before = from.contains(range.startContainer) ? textBetween(from, 0, range.startContainer, range.startOffset) : "";
    const after = to.contains(range.endContainer) ? textBetween(range.endContainer, range.endOffset, to, to.childNodes.length) : "";
    return { spans, words: { text: before + selected + after, start: before.length, end: before.length + selected.length } };
  };
  // A point of the source view (a node and an offset in it) as an offset of the source: its row's line, so far into its words.
  const sourceOffset = (node, offset, end) => {
    const element = node.nodeType === 1 ? node : node.parentElement;
    let row = element?.closest(".ln");
    if (!row) {
      // Between rows (the page's own box): the row the point is before.
      const all = rowList();
      const after = node.nodeType === 1 ? node.childNodes[offset] : null;
      row = after?.closest?.(".ln") ?? (end ? all.at(-1) : all[0]);
      if (!row) return null;
      if (after?.closest?.(".ln") && !end) return startsOf()[rowList().indexOf(row)] ?? null;
    }
    const index = rowList().indexOf(row);
    if (index < 0) return null;
    const lineStart = startsOf()[index];
    if (lineStart === undefined) return null;
    const next = startsOf()[index + 1];
    const lineEnd = next === undefined ? md.length : (() => {
      let at = next;
      while (at > lineStart && (md.charCodeAt(at - 1) === 10 || md.charCodeAt(at - 1) === 13)) at--;
      return at;
    })();
    const words = row.lastElementChild;
    if (!words) return lineStart;
    if (words.contains(node)) return lineStart + Math.min(textBetween(words, 0, node, offset).length, lineEnd - lineStart);
    // In the row's numbers: its start; past its words (the row's end): its end and ending.
    const position = words.compareDocumentPosition(node);
    if (position & Node.DOCUMENT_POSITION_PRECEDING) return lineStart;
    return next ?? md.length;
  };
  // The source view's selection `range` as offsets of the source, { start, end }, or null.
  const sourceParts = (range) => {
    if (surface) return surface.sourceParts(range);
    const start = sourceOffset(range.startContainer, range.startOffset, false);
    const end = sourceOffset(range.endContainer, range.endOffset, true);
    return start === null || end === null ? null : { start, end };
  };
  // The reader's selection now: a range of something, or null.
  const selection = () => {
    if (surface) return surface.selection();
    const selected = document.getSelection();
    return selected && selected.rangeCount && !selected.isCollapsed ? selected.getRangeAt(0) : null;
  };

  // ---------- the look ----------

  const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
  let theme = "system";
  const effectiveTheme = () => (theme === "system" ? (systemDark?.matches ? "dark" : "light") : theme);
  // (The color scheme too: the source view has no kit page to say it, and its scroll bars follow it.)
  const paint = () => {
    root.dataset.embedTheme = effectiveTheme();
    root.style.colorScheme = effectiveTheme();
  };
  paint();
  if (systemDark) listen(systemDark, "change", () => { if (theme === "system") paint(); });
  /** The look a host asks for: `theme` ("light", "dark", "system"), `zoom` (1 the page's own). */
  const setLook = ({ theme: wanted, zoom } = {}) => {
    if (wanted === "light" || wanted === "dark" || wanted === "system") {
      theme = wanted;
      paint();
      // The kit's page follows it as it follows a workbench's (src/render/kit/ui.js doc-theme-request: null, the reader's own or the system's).
      window.dispatchEvent(new CustomEvent("doc-theme-request", { detail: { theme: wanted === "system" ? null : wanted } }));
    }
    if (typeof zoom === "number" && Number.isFinite(zoom) && zoom > 0) root.style.zoom = zoom === 1 ? "" : String(zoom);
  };

  // ---------- links and drops ----------

  const onClick = (event) => {
    // (A press of the middle button opens a link as a click does; the right one's menu is the browser's.)
    if (event.type === "auxclick" && event.button !== 1) return;
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link) return;
    const href = link.getAttribute("href") ?? "";
    // (A file the page saves itself, 另存为文件: a blob of the reader's words, ../embed-text.mjs saveAs. The browser's, as it is.)
    if (link.hasAttribute("download") && href.startsWith("blob:")) return;
    if (href.startsWith("#")) {
      // A place of this page (a footnote, a heading's anchor): scrolled to here.
      event.preventDefault();
      const target = document.getElementById(decodeURIComponent(href.slice(1)));
      target?.scrollIntoView({ block: "start" });
      return;
    }
    event.preventDefault();
    let url;
    try {
      url = new URL(href, location.href);
    } catch {
      return;
    }
    if (["http:", "https:", "mailto:"].includes(url.protocol)) openLink(url);
  };
  const noDrop = (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
  };
  listen(document, "click", onClick, true);
  listen(document, "auxclick", onClick, true);
  listen(window, "dragover", noDrop);
  listen(window, "drop", noDrop);

  return {
    framed,
    get md() { return surface ? surface.md() : md; },
    startsOf,
    sourceView,
    recordOf,
    get shown() { return shown; },
    get disposed() { return disposed; },
    listen,
    show,
    placeNow,
    goTo,
    mark,
    headingLine,
    offsetLine,
    renderedParts,
    sourceParts,
    selection,
    setLook,
    effectiveTheme,
    /**
     * The text surface in place of the rows from now on (../embed-text.mjs): { md() (the source as the editor holds it, without its
     * byte order mark, its line endings the file's), starts() (where each of its lines starts), placeNow(), goTo(line, top) (the
     * line's element, or null), selection() (the editor's selection, { from, to } of its text, or null), sourceParts(selection)
     * ({ start, end } of md()), destroy() }.
     */
    useSurface(made) {
      surface = made;
      rows = null;
      starts = null;
    },
    get surface() { return surface; },
    /** What the page keeps of its rows and blocks let go (a page hidden), read again as it is asked; a surface's too, where it keeps any. */
    forget() {
      surface?.forget?.();
      rows = null;
      topUnits = null;
      starts = null;
    },
    /** Its words read again of `config` (its source, its blocks' lines: a newer version swapped in), what it kept let go. */
    refresh() {
      md = typeof config.md === "string" ? config.md : "";
      lines = Array.isArray(config.lines) ? config.lines : [];
      lineById = new Map(lines.map((unit) => [unit.id, unit]));
      rows = null;
      topUnits = null;
      starts = null;
      if (revealed && !revealed.isConnected) revealed = null;
    },
    /** The page emptied, its listeners gone, its marks' timers stopped. */
    dispose() {
      disposed = true;
      try {
        surface?.destroy();
      } catch {}
      window.clearTimeout(revealTimer);
      for (const stop of listeners.splice(0)) stop();
      document.body.replaceChildren();
    },
  };
}

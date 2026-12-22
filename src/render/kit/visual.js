import * as safe from '../../shared/visual/safe.mjs';
import { visualLanguage } from '../../shared/code-languages.mjs';
import { setVisualSource, visualSourceNow } from '../../shared/code-view.mjs';
import { PICTURES_GLOBAL, currentProjectBase, pageDocument, pictureAddress, workspaceAddress } from '../../shared/workspace-address.mjs';
import { sayCode as say } from './words.js';
import { kitLanguage } from './words.js';

const { isVisualSource, visualInto } = safe;
// What a drawing does not show, in the page's words: the cleaning's phrases are Chinese, its droppedInEnglish their English.
const phrase = (text) => (kitLanguage() === 'en' && typeof safe.droppedInEnglish === 'function' ? safe.droppedInEnglish(text) : text);

// ---------- visual blocks (可视化块, 0.5.2) ----------
// A code block of data-language="gallery" (any case) whose code is empty or starts with `<` (isVisualSource) is a visual block:
// its code is HTML, CSS and SVG, which the kit draws, on every page it runs on (a Markdown page, a Gallery document, a reading
// view, an export of the view, the frozen page a picture is taken of), the file holding the code alone. What it draws stands
// in a div.doc-visual after the block's pre, filled by src/shared/visual/safe.mjs visualInto: parsed in a <template> (nothing
// runs, loads or fires), what it does not take out (no script, no handler, no url() in CSS, no position: fixed…), every id
// prefixed gv<n>- and every rule of its styles scoped to its frame ([data-doc-visual="<n>"], n its number on the page, never in
// a file), so a dozen of them with the same class names keep each its own look, none reaching the page around. The frame is
// generated (the code component's runtime: an export of the view takes it off, the copy's kit draws it again) and data-doc-dev,
// as what the preview alone shows: no component of the kit starts in it (the runtime's outsidePage), no picture in it opens
// large (shared/zoom.mjs ZOOM_SKIP), no spacing goes into its words (runtime/spacing.js), the page editor takes none of it for
// the document's (its outline, its copy, its saves, its handles), and copying the block takes its code alone (code.js codeText).
// contenteditable="false": nothing in it is typed into. Formulas are not drawn in it (math.js ignoredClasses).
//
// It shows its drawing alone (styles/visual.css: no panel, title row or code); its toolbar, over its top right corner while the
// pointer is over it, holds </> (.doc-code-source) and copy (its code), and the editor's "…" where the page edits. </> shows its
// code above the drawing, as a code block (its title row, its language 可视化块 with the menu of languages where the page edits,
// copy, wrap), and closes it again: the reader's alone (src/shared/code-view.mjs: data-ge-view-visual on the page that edits,
// which the editor's own click sets, opening its code; the kit's data-doc-visual-source elsewhere), never saved nor kept. A line
// under the drawing while its code shows (.doc-visual-note) says how many things it does not show (safe.mjs `dropped`: <script>,
// onclick, CSS's url()…), their phrases under the pointer (the kit's tooltip). An empty one shows a grey line in its place
// (styles/visual.css); one too large or too deep to draw (safe.mjs VISUAL_LIMITS) draws nothing: its code shows as a code
// block's, the line above it saying so.
//
// Its pictures: one of the web while the page shows them (a local folder's 显示远程图片: main[data-ge-remote-off] says it does
// not, the cleaning then drawing none), one of data:; one of a path through the page's resolver (DocCode.visualImages), else a
// local folder's media route for the document the page is (its main's file id, the page served under its folder's prefix), else
// none (an export: its alt). CSS loads nothing.
//
// The page's visual blocks are drawn as the kit mounts them, those near the window first: each gets its frame at once (the CSS
// showing its drawing's place, never its code first), drawn once it is within 400px of the window (an IntersectionObserver); all
// of them at once for printing, an export of the view and a picture or PDF of the page (code.js colorAll). A block drawn again
// (DocCode.draw: its language changed, someone else's write put it on the page) is drawn again at once; the page editor draws
// one again as its code is typed in (DocCode.visual(block, text): the code it has, its pre holding its line numbers then).

const FRAME = 'doc-visual';
const NOTE = 'doc-visual-note';
const BUTTON = 'doc-code-source';
const EMPTY = 'data-doc-visual-empty';
const LIMITED = 'data-doc-visual-limited';
const NUMBER = 'data-doc-visual';
// </>, in the box of the kit's other buttons (code.js ICONS), drawn as they are (a stroke of 1.3, round ends).
const SOURCE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.25 4.75 2 8l3.25 3.25M10.75 4.75 14 8l-3.25 3.25M9.25 3.25l-2.5 9.5"/></svg>';

const frameOf = (block) => block.querySelector(`:scope > .${FRAME}`);
const noteOf = (block) => block.querySelector(`:scope > .${NOTE}`);
const editing = () => document.documentElement.hasAttribute('data-ge-editing');

/**
 * The kit's visual blocks, given code.js's reading of a block's code (`codeText`) and its decoration (`decorate`, which the
 * </> button's state follows).
 */
export function createVisuals({ codeText }) {
  let count = 0; // the page's frames, numbered as they are made
  let resolver = null; // the page's way to a picture of a path (DocCode.visualImages)
  const waiting = new Set(); // blocks with a frame not drawn yet
  let sight = null;

  /** Whether a block is a visual block: a code block of language gallery whose code (`text`, else read) is drawn. */
  function isVisual(block, text) {
    if (!block?.matches?.('.doc-code') || !visualLanguage(block.getAttribute('data-language'))) return false;
    return isVisualSource(text ?? codeText(block));
  }

  // Its frame: made once (numbered), right after its pre, the line after it.
  function frame(block) {
    let box = frameOf(block);
    if (box) return box;
    box = document.createElement('div');
    box.className = FRAME;
    box.setAttribute('contenteditable', 'false');
    box.setAttribute('data-doc-dev', '');
    box.setAttribute(NUMBER, String(++count));
    const pre = block.querySelector(':scope > pre');
    if (pre) pre.after(box);
    else block.append(box);
    return box;
  }

  // What it is no more (its language changed, its code no longer starts with <): its frame, its line and its </> gone, its
  // source state with them.
  function forget(block) {
    if (!block?.querySelector) return;
    if (waiting.delete(block)) sight?.unobserve(block);
    frameOf(block)?.remove();
    noteOf(block)?.remove();
    block.querySelector(`:scope > .doc-code-tools .${BUTTON}`)?.remove();
    if (visualSourceNow(block)) setVisualSource(block, false);
  }

  // A picture of a path: the page's resolver, else a local folder's media route for its document, at the route the page names
  // (PICTURES_GLOBAL: a script of the server's, which no export or copy of the view keeps, so that no kit file names an address
  // of the server's); null for none (its alt: an export). The cleaning hands over as a path what has no scheme, \\host\a.png and
  // /\host/a.png among them, which the browser reads as //host/a.png, another host's: an address the resolver makes of such (one
  // it gave back as it came) is none.
  function resolveImage() {
    const route = globalThis[PICTURES_GLOBAL];
    const own = resolver ?? (typeof route === 'string' && route && pageDocument() && currentProjectBase() ? (src) => workspaceAddress(pictureAddress(route, pageDocument(), src)) : null);
    if (!own) return undefined;
    return (src) => {
      const made = own(src);
      return made && !/^[\\/]{2}/.test(String(made).replace(/[\u0000-\u0020\u007f]+/g, '')) ? made : null;
    };
  }

  // The line under its drawing: too large to draw (always shown), or what it does not show (while its code shows).
  function note(block, {dropped = [], limited = null} = {}) {
    let line = noteOf(block);
    const words = limited ? say('visual-big') : dropped.length === 1 ? say('visual-dropped-one') : dropped.length > 1 ? say('visual-dropped', dropped.length) : '';
    if (!words) return line?.remove();
    if (!line) {
      line = document.createElement('div');
      line.className = NOTE;
      line.setAttribute('contenteditable', 'false');
      line.setAttribute('data-doc-dev', '');
      frameOf(block).after(line);
    }
    line.toggleAttribute(LIMITED, Boolean(limited));
    if (line.textContent !== words) line.textContent = words;
    const tip = limited ? '' : dropped.map(phrase).join(say('visual-joiner'));
    if (tip) line.setAttribute('data-doc-tip', tip);
    else line.removeAttribute('data-doc-tip');
  }

  /**
   * A block's drawing made now from its code (`text`, else read): { dropped, limited }, what the cleaning said; null for a block
   * that is no visual block (anything it drew before taken away).
   */
  function draw(block, text) {
    const source = block?.matches?.('.doc-code') && visualLanguage(block.getAttribute('data-language')) ? text ?? codeText(block) : '';
    if (!isVisual(block, source)) {
      forget(block);
      return null;
    }
    waiting.delete(block);
    sight?.unobserve(block);
    const box = frame(block);
    const n = box.getAttribute(NUMBER);
    let said;
    try {
      said = visualInto(box, source, {prefix:`gv${n}-`, remote:!block.closest('main')?.hasAttribute('data-ge-remote-off'), resolveImage:resolveImage()});
    } catch (error) {
      // A drawing that failed draws nothing: its code shows, as one too large does.
      console.error('[DocCode] a visual block could not be drawn:', error);
      box.replaceChildren();
      said = {dropped:[], limited:'costly'};
    }
    said = {dropped:[...new Set(said?.dropped ?? [])], limited:said?.limited ?? null};
    box.toggleAttribute(EMPTY, !said.limited && !source.trim());
    box.toggleAttribute(LIMITED, Boolean(said.limited));
    note(block, said);
    button(block);
    return said;
  }

  // A block's frame now, its drawing once it nears the window (at once where nothing tells: no IntersectionObserver).
  function later(block, text) {
    if (!isVisual(block, text)) return forget(block);
    frame(block);
    button(block);
    sight ??= globalThis.IntersectionObserver ? new IntersectionObserver((entries) => {
      for (const {target, isIntersecting} of entries) if (isIntersecting && waiting.has(target)) draw(target);
    }, {rootMargin:'400px 0px'}) : null;
    if (!sight) return draw(block, text);
    waiting.add(block);
    sight.observe(block);
  }

  /** Every block waiting for its drawing drawn now (printing, an export, a picture: code.js colorAll). */
  function drawAll() {
    for (const block of [...waiting]) {
      if (block.isConnected) draw(block);
      else waiting.delete(block);
    }
  }

  // Its </>, before copy in the kit's toolbar, saying what it does now; none on a block that is not visual or draws nothing.
  function button(block) {
    const bar = block.querySelector(':scope > .doc-code-tools > .doc-code-toolbar');
    if (!bar) return;
    let node = bar.querySelector(`:scope > .${BUTTON}`);
    if (!frameOf(block)) return node?.remove();
    if (!node) {
      node = document.createElement('button');
      node.type = 'button';
      node.className = BUTTON;
      node.innerHTML = SOURCE_ICON;
      // The kit's own click (a page that does not edit; the page editor answers it itself where it edits, opening the code).
      node.addEventListener('click', () => {
        setVisualSource(block, !visualSourceNow(block), {editing:editing()});
        button(block);
      });
      const copy = bar.querySelector(':scope > .doc-code-copy');
      if (copy) copy.before(node);
      else bar.append(node);
    }
    const shown = visualSourceNow(block);
    const label = say(shown ? 'visual-drawing' : 'visual-source');
    if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
    if (node.getAttribute('aria-pressed') !== String(shown)) node.setAttribute('aria-pressed', String(shown));
  }

  /** The page's way to a visual block's picture of a path (`resolve(src)`: its address, or null for its alt); null for the kit's own. The drawn blocks drawn again. */
  function images(resolve) {
    resolver = typeof resolve === 'function' ? resolve : null;
    for (const box of document.querySelectorAll(`.doc-code > .${FRAME}`)) {
      const block = box.parentElement;
      if (!waiting.has(block)) draw(block);
    }
  }

  return {isVisual, draw, later, drawAll, button, forget, images};
}

import { droppedInEnglish, isVisualSource, visualInto, visualShows } from '../../shared/visual/safe.mjs';
import { CARD_LANGUAGE, VISUAL_LANGUAGE, languageId, visualLanguage } from '../../shared/code-languages.mjs';
import { setVisualLook, visualLookOf } from '../../shared/code-view.mjs';
import { PICTURES_GLOBAL, currentProjectBase, pageDocument, pictureAddress, workspaceAddress } from '../../shared/workspace-address.mjs';
import { fitBars, inPlace } from './code-bar.js';
import { sayCode as say } from './words.js';
import { kitLanguage } from './words.js';

// What a drawing does not show, in the page's words: the cleaning's phrases are Chinese, its droppedInEnglish their English.
const phrase = (text) => (kitLanguage() === 'en' ? droppedInEnglish(text) : text);

// ---------- visual blocks (可视化块, 0.5.2; two looks in one place, 0.5.4) ----------
// A code block whose code is HTML, CSS and SVG the kit can draw has two looks, never both at once (the user, 2026-12-22): the card
// its code draws, and its code as any code block. A switch in its bar (.doc-code-source, beside copy, which with the editor's "…"
// stands at the bar's right end in both looks) goes from one to the other where it stands: a second press on the same spot takes
// it back (code-bar.js: the block's top kept on the screen, the bar's room beside a scrollbar the same in both). Folding is none of
// the switch's: a folded block's card shows whatever its folding, and its code comes back folded as it was (the page editor
// unfolds it where the reader goes into its code from its card: page.mjs).
//
// Which blocks (drawingOf): those of data-language="gallery" (any case) whose code is empty or starts with `<` (isVisualSource);
// those of gallery-card, an AI answer's card kept as it was written, that the converter reads (src/shared/visual/cards.mjs, a kit
// file of its own that a page with such a block alone loads: visual-cards.js, DocVisualCards), turned on the page, its file left
// as it is: all but one whose tags do not pair or that is past the converter's bounds, what it does not know of one (a field, an
// expression) degraded, never the card given up; and those of HTML, SVG or XML (their language, or 自动识别's) whose code starts with `<` and draws something
// (safe.mjs visualShows). The first two show their card of themselves; plain markup shows its code until the reader asks for its
// card. What the reader chose is theirs alone (src/shared/code-view.mjs VIEW_VISUAL on the page that edits, VISUAL_LOOK
// elsewhere), never in the file. Code that draws nothing has no switch; a visual block too large or too deep (safe.mjs
// VISUAL_LIMITS) shows its code, the line above it saying so.
//
// The card stands in a div.doc-visual after the block's pre, there exactly while the block shows it (which is what
// styles/visual.css reads), filled by safe.mjs visualInto whatever the code came as: parsed in a <template> (nothing
// runs, loads or fires), what it does not take out (no script, no handler, no url() in CSS, no position: fixed…), every id
// prefixed gv<n>- and every rule of its styles scoped to its frame ([data-doc-visual="<n>"], n its number on the page, never in
// a file), so a dozen of them with the same class names keep each its own look, none reaching the page around. The frame is
// generated (the code component's runtime: an export of the view takes it off, the copy's kit draws it again) and data-doc-dev,
// as what the preview alone shows: no component of the kit starts in it (the runtime's outsidePage), no picture in it opens
// large (shared/zoom.mjs ZOOM_SKIP), no spacing goes into its words (runtime/spacing.js), the page editor takes none of it for
// the document's (its outline, its copy, its saves, its handles), and copying the block takes its code alone (code.js codeText).
// contenteditable="false": nothing in it is typed into. Formulas are not drawn in it (math.js ignoredClasses). What the cleaning
// took out of it (safe.mjs `dropped`: <script>, onclick, CSS's url()…), and what an AI answer's card lost as it was turned
// (cards.mjs `dropped`), its switch says under the pointer.
//
// Its pictures: one of the web while the page shows them (a local folder's 显示远程图片: main[data-ge-remote-off] says it does
// not, the cleaning then drawing none), one of data:; one of a path through the page's resolver (DocCode.visualImages), else a
// local folder's media route for the document the page is (its main's file id, the page served under its folder's prefix), else
// none (an export: its alt). CSS loads nothing.
//
// The page's cards are drawn as the kit mounts them, those near the window first: each gets its frame at once (the CSS showing
// its card's place, never its code first); those within 400px of the window are drawn before the frame they came in is painted
// (nearNow: an observer's word comes a frame late, and a page shown with its cards empty pushed what stands under them down) or,
// where the cards before them push them out of it, right after, the others once they are that near (an IntersectionObserver), as plain markup is read then for its switch; every card at once for printing, an export of the view and a picture or PDF of the page
// (code.js colorAll). A block drawn again (DocCode.draw: its language changed, someone else's write put it on the page) is drawn
// again at once; the page editor draws one again as its code is typed in (DocCode.visual(block, text): the code it has, its pre
// holding its line numbers then).

const FRAME = 'doc-visual';
const NOTE = 'doc-visual-note';
const BUTTON = 'doc-code-source';
const EMPTY = 'data-doc-visual-empty';
const NUMBER = 'data-doc-visual';
// Its switch's two marks, in the box of the kit's other buttons (code.js ICONS), drawn as they are (a stroke of 1.3, round ends): an
// eye (what the code draws) and </>.
const ICONS = {
  card: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.75 8S4 3.9 8 3.9 14.25 8 14.25 8 12 12.1 8 12.1 1.75 8 1.75 8z"/><circle cx="8" cy="8" r="1.9"/></svg>',
  source: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.25 4.75 2 8l3.25 3.25M10.75 4.75 14 8l-3.25 3.25M9.25 3.25l-2.5 9.5"/></svg>',
};
// The languages whose code may be drawn when it starts with a tag, besides a visual block's own.
const MARKUP = new Set(['html', 'svg', 'xml']);
const TAGGED = /^\s*</;
const NEAR = 400; // px off the window at which a card is drawn

const frameOf = (block) => block.querySelector(`:scope > .${FRAME}`);
const noteOf = (block) => block.querySelector(`:scope > .${NOTE}`);
const editing = () => document.documentElement.hasAttribute('data-ge-editing');

/** The page's drawn code blocks, given code.js's reading of a block's code (`codeText`) and of its language (`languageOf`). */
export function createVisuals({ codeText, languageOf }) {
  let count = 0; // the page's frames, numbered as they are made
  let resolver = null; // the page's way to a picture of a path (DocCode.visualImages)
  const waiting = new Set(); // blocks not looked at yet: those of a frame not drawn, those of markup not read
  const read = new WeakMap(); // block -> what its code was found to draw ({ language, text, what })
  let sight = null;

  /**
   * What a code block's code draws: { html (what the cleaning is given), own (a visual block's: its card is its own look),
   * lost (what of an AI answer's card is not in it: phrases), limited (too large to draw: found as it is drawn) }, or null for
   * code that draws nothing.
   */
  function drawingOf(block, text = codeText(block)) {
    if (!block?.matches?.('.doc-code')) return null;
    const own = block.getAttribute('data-language');
    const language = visualLanguage(own) ? languageId(own) : languageId(languageOf(block, text));
    const known = read.get(block);
    if (known?.language === language && known.text === text) return known.what;
    let what = null;
    if (language === VISUAL_LANGUAGE) {
      if (isVisualSource(text)) what = {html:text, own:true, limited:null};
    } else if (language === CARD_LANGUAGE) {
      const card = globalThis.DocVisualCards?.convertCard(text);
      if (typeof card?.html === 'string') what = {html:card.html, own:true, lost:card.dropped, limited:null};
    } else if (MARKUP.has(language) && TAGGED.test(text) && visualShows(text)) what = {html:text, own:false, limited:null};
    read.set(block, {language, text, what});
    return what;
  }

  // The look a block that draws has now: the reader's, else its own.
  const lookNow = (block, what) => visualLookOf(block) ?? (what.own ? 'card' : 'source');

  // Its frame: made once (numbered), right after its pre.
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

  const done = (block) => { if (waiting.delete(block)) sight?.unobserve(block); };

  // A block whose code draws nothing (now): nothing of it but its code.
  function forget(block) {
    if (!block?.querySelector) return null;
    done(block);
    frameOf(block)?.remove();
    noteOf(block)?.remove();
    buttonOf(block)?.remove();
    return null;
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

  // The line above the code of a visual block too large to draw, or none.
  function note(block, limited) {
    let line = noteOf(block);
    if (!limited) return line?.remove();
    if (!line) {
      line = document.createElement('div');
      line.className = NOTE;
      line.setAttribute('contenteditable', 'false');
      line.setAttribute('data-doc-dev', '');
      block.append(line);
    }
    const words = say('visual-big');
    if (line.textContent !== words) line.textContent = words;
  }

  /**
   * A block as its code (`text`, else read) and its look say, made now: its card drawn, or its code alone. { look: "card" or
   * "source", dropped (what the card does not show), limited }, or null for code that draws nothing.
   */
  function draw(block, text) {
    const what = drawingOf(block, text);
    if (!what) return forget(block);
    done(block);
    let look = what.limited ? 'source' : lookNow(block, what);
    let dropped = [];
    if (look === 'card') {
      const box = frame(block);
      let said;
      try {
        said = visualInto(box, what.html, {prefix:`gv${box.getAttribute(NUMBER)}-`, remote:!block.closest('main')?.hasAttribute('data-ge-remote-off'), resolveImage:resolveImage()});
      } catch (error) {
        // A drawing that failed draws nothing: its code shows, as one too large does.
        console.error('[DocCode] a visual block could not be drawn:', error);
        said = {dropped:[], limited:'costly'};
      }
      what.limited = said.limited;
      dropped = [...new Set([...(what.lost ?? []), ...said.dropped])];
      if (said.limited) look = 'source';
      else box.toggleAttribute(EMPTY, !what.html.trim());
    }
    if (look === 'source') frameOf(block)?.remove();
    note(block, what.own && what.limited);
    button(block, what, dropped);
    return {look, dropped, limited:what.limited};
  }

  // The cards waiting that stand near the window as the page came, all their frames still empty (those the observer would tell of a
  // frame later): one near it once those before it have their height is drawn now, before the frame is painted, the others right
  // after it, so that the page has its height soon (a place gone back to is measured in it). None out of sight in a closed toggle.
  let nearing = false;
  const near = (block) => {
    const {top, bottom} = block.getBoundingClientRect();
    return top <= innerHeight + NEAR && bottom >= -NEAR;
  };
  const inSight = (block) => (block.checkVisibility ? block.checkVisibility() : block.getClientRects().length > 0);
  function nearNow() {
    nearing = false;
    const come = [...waiting].filter((block) => frameOf(block) && inSight(block) && near(block));
    const after = come.filter((block) => {
      if (!near(block)) return true;
      draw(block);
      return false;
    });
    if (after.length) setTimeout(() => after.forEach((block) => { if (waiting.has(block)) draw(block); }));
  }

  // A block the page has just drawn: a card's frame at once (never its code first), its drawing before this frame is painted if it
  // is near the window; else that, and the reading of plain markup, once it nears it (at once where nothing tells: no IntersectionObserver).
  function later(block) {
    const language = block.getAttribute('data-language');
    const markup = visualLanguage(language) || MARKUP.has(languageId(languageOf(block)));
    if (!markup) return forget(block);
    if (visualLanguage(language) || visualLookOf(block) === 'card') {
      const what = drawingOf(block);
      if (!what) return forget(block);
      if (lookNow(block, what) === 'card') frame(block);
      button(block, what);
    }
    sight ??= globalThis.IntersectionObserver ? new IntersectionObserver((entries) => {
      for (const {target, isIntersecting} of entries) if (isIntersecting && waiting.has(target)) draw(target);
    }, {rootMargin:`${NEAR}px 0px`}) : null;
    if (!sight) return draw(block);
    waiting.add(block);
    sight.observe(block);
    if (nearing || !frameOf(block) || !globalThis.requestAnimationFrame) return;
    nearing = true;
    requestAnimationFrame(nearNow);
  }

  /** Every card waiting for its drawing drawn now (printing, an export, a picture: code.js colorAll). */
  function drawAll() {
    for (const block of [...waiting]) {
      if (!block.isConnected) waiting.delete(block);
      else if (frameOf(block)) draw(block);
    }
  }

  const buttonOf = (block) => block.querySelector(`:scope > .doc-code-tools .${BUTTON}`);
  // Its switch, before copy: the mark and the words of the look a press shows; the card's says under the pointer what it does not
  // show (the kit's tooltip). None on a block too large to draw.
  function button(block, what, dropped = []) {
    const copy = block.querySelector(':scope > .doc-code-tools > .doc-code-toolbar > .doc-code-copy');
    let node = buttonOf(block);
    if (!copy || what.limited) return node?.remove();
    if (!node) {
      node = document.createElement('button');
      node.type = 'button';
      node.className = BUTTON;
      node.addEventListener('click', () => show(block)); // (the page editor answers a click of its own where it edits)
      copy.before(node);
    }
    const card = lookNow(block, what) === 'card';
    const mark = card ? 'source' : 'card';
    if (node.getAttribute('data-doc-look') !== mark) {
      node.setAttribute('data-doc-look', mark);
      node.innerHTML = ICONS[mark];
    }
    const label = say(card ? 'visual-source' : 'visual-card');
    if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
    const left = card && dropped.length > 0 ? say('visual-dropped', dropped.map(phrase).join(say('visual-joiner'))) : '';
    if (left) node.setAttribute('data-doc-tip', left);
    else node.removeAttribute('data-doc-tip');
  }

  /**
   * The other look of a block, or the one given, in its place: its top and its bar where they are on the screen (code-bar.js), its
   * folding as it was. Returns the look it has now, or null for a block whose code draws nothing.
   */
  function show(block, look, text) {
    const what = drawingOf(block, text);
    if (!what || what.limited) return null;
    const now = lookNow(block, what);
    const next = look ?? (now === 'card' ? 'source' : 'card');
    if (next === now && (next === 'card') === Boolean(frameOf(block))) return now;
    let said = null;
    inPlace(block, () => {
      setVisualLook(block, next === (what.own ? 'card' : 'source') ? null : next, {editing:editing()});
      said = draw(block, text);
      fitBars([block]);
    });
    return said?.look ?? null;
  }

  /** The looks of the blocks under `from` (the page) that are not their own put on their copies under `to`, a page of its own (ui.js: a copy of the view). */
  function copyLooks(from, to) {
    const copies = [...to.querySelectorAll('.doc-code')];
    const looks = [...from.querySelectorAll('.doc-code')].map((block) => visualLookOf(block));
    return () => looks.forEach((look, index) => { if (look && copies[index]) setVisualLook(copies[index], look); });
  }

  /** The page's way to a card's picture of a path (`resolve(src)`: its address, or null for its alt); null for the kit's own. The drawn cards drawn again. */
  function images(resolve) {
    resolver = typeof resolve === 'function' ? resolve : null;
    for (const box of document.querySelectorAll(`.doc-code > .${FRAME}`)) {
      const block = box.parentElement;
      if (!waiting.has(block)) draw(block);
    }
  }

  return {draw, later, drawAll, forget, images, show, copyLooks};
}

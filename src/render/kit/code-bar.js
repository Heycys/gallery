import { codeTitled } from '../../shared/code-view.mjs';

// ---------- where a code block's bar stands (0.5.4) ----------
// The bar (.doc-code-tools: the language, wrap, a visual block's switch, copy, the editor's "…") stands in the title row, or, on a
// block that shows none, over the top right corner of its code, where a code that scrolls down has its scrollbar: there it keeps
// clear of it by the bar the browser draws (17px or a thin one's on Windows, none where scrollbars lie over what they scroll),
// measured, never assumed (ROOM, which styles/code.css reads). Measured as the pointer or the focus comes to the block, which is
// when the bar shows, and whenever its code's box changes after that (typed in, its height dragged: the ResizeObserver). A block
// showing a visual block's card keeps the same room, as its code would have it, so that its switch stands at one place in both
// looks: its code, not displayed then, is laid out unseen for the measure (MEASURED: styles/visual.css), over the card, moving
// nothing.
const ROOM = '--doc-code-bar-room';
const MEASURED = 'data-doc-code-measured';

const barOf = (block) => block.querySelector(':scope > .doc-code-tools');
const preOf = (block) => block.querySelector(':scope > pre');

/** The room each block's bar keeps clear of its code's scrollbar, measured again (all of them read, then all written). */
export function fitBars(blocks) {
  const measured = [];
  for (const block of new Set(blocks)) {
    const bar = block && barOf(block);
    const pre = block && preOf(block);
    if (!bar || !pre) continue;
    const over = !codeTitled(block);
    const card = over && Boolean(block.querySelector(':scope > .doc-visual'));
    if (card) bar.setAttribute(MEASURED, '');
    measured.push([bar, over ? pre.offsetWidth - pre.clientWidth : 0]);
    if (card) bar.removeAttribute(MEASURED);
  }
  for (const [bar, width] of measured) {
    if (width > 0) bar.style.setProperty(ROOM, `${width}px`);
    else bar.style.removeProperty(ROOM);
  }
}

let sizes = null; // the ResizeObserver of the code of the blocks the reader has come to
/** A block's bar kept clear of its code's scrollbar from now on (decorate, once for each block). */
export function watchBar(block) {
  const come = () => {
    fitBars([block]);
    const pre = preOf(block);
    if (!pre || !globalThis.ResizeObserver) return;
    sizes ??= new ResizeObserver((entries) => fitBars(entries.map(({target}) => target.parentElement)));
    sizes.observe(pre);
  };
  block.addEventListener('pointerenter', come);
  block.addEventListener('focusin', come);
  // Where nothing hovers the bar stands there all the time (styles/code.css).
  if (globalThis.matchMedia?.('(hover: none)').matches) requestAnimationFrame(come);
}

// ---------- a block changed where it stands ----------
// A block that grows or shrinks under the pointer (a visual block's two looks) keeps its top where it is on the screen: the
// window's scroll put back by whatever the change moved it, and where the page grew too short for that scroll (a tall code near
// the page's end giving way to a small card), the page held as long as the window shows by a box of nothing at its foot, until
// the reader has scrolled up far enough to need none. The box is the screen's alone (data-doc-hold: styles/code.css takes it off
// paper, where it would make a sheet of nothing after the page's end).
let hold = null;
const root = () => document.documentElement;
const pageFoot = () => root().getBoundingClientRect().bottom + scrollY; // the page's own end, the box not counted (it is out of the flow)

function holdPage() {
  if (!hold) {
    hold = document.createElement('div');
    hold.setAttribute('data-doc-dev', '');
    hold.setAttribute('data-doc-hold', '');
    hold.setAttribute('aria-hidden', 'true');
    hold.style.cssText = 'position: absolute; left: 0; top: 0; width: 1px; height: 1px; visibility: hidden; pointer-events: none;';
  }
  if (!hold.isConnected) document.body.append(hold);
  const from = hold.getBoundingClientRect().top + scrollY - parseFloat(hold.style.top); // where its `top` counts from
  hold.style.top = `${scrollY + innerHeight - 1 - from}px`;
}
function releasePage() {
  if (!hold?.isConnected || scrollY + innerHeight > pageFoot()) return;
  hold.remove();
  removeEventListener('scroll', releasePage);
}

/** Whatever holds `node` that scrolls down within the page (a card's body), or null: the window. */
function scrollerOf(node) {
  for (let up = node.parentElement; up && up !== document.body && up !== root(); up = up.parentElement) {
    if (/^(?:auto|scroll)$/.test(getComputedStyle(up).overflowY) && up.scrollHeight > up.clientHeight) return up;
  }
  return null;
}

/** Make `change` of `block`, its top left where it stands on the screen. */
export function inPlace(block, change) {
  const scroller = scrollerOf(block);
  const top = block.getBoundingClientRect().top;
  if (!scroller && scrollY > 0) holdPage();
  change();
  const moved = block.getBoundingClientRect().top - top;
  if (Math.abs(moved) >= .5) (scroller ?? document.scrollingElement).scrollTop += moved;
  if (!hold?.isConnected) return;
  releasePage();
  if (hold.isConnected) addEventListener('scroll', releasePage, {passive:true});
}

// The data viewer's menus and cards (docs/folders.md "CSV and JSONL"): a menu is the editor's own card (../menu.mjs,
// loaded the first time one opens, so that the page's first rows come without it), its keys handed to it here (↑ ↓
// move, Enter chooses, → ← its submenu, Esc closes) as the editor hands them; a card (a filter's, a cell's whole value)
// is a floating card of the same look standing under what opened it. A press outside either closes it, Esc too, and the
// page losing the focus (a press in the workbench). Never a browser's own drop-down. What opens one is an element of the
// page or a rect (a tool of the workbench's top bar, above the frame: the menu or card stands at the frame's top under it).
// The table's own menus and cards (a column's menu, its kinds, a status's options, a date's month, the calculation row's,
// 表格设置) are the table core's (src/shared/grid/menu.mjs: one stack of the page's): a press inside one of them is no
// press outside these, and while one is open its Esc and arrows are its own (a card of these under it stays: the top one
// closes first). Told of that stack once the table's parts are loaded (useCoreStack: a JSONL's records load none of it).

let module = null;
let coreOpen = () => false;
let coreClose = () => {};
/** The table core's stack of cards (src/shared/grid/menu.mjs): whether one is open, every one closed. */
export function useCoreStack({ open, close }) {
  coreOpen = open;
  coreClose = close;
}
let menu = null;
let menuFrom = null; // the element the menu open was opened from (null: a rect, or none open)
let card = null; // { node, anchor, onClose, align, watch }

const menuModule = async () => (module ??= await import("../menu.mjs"));

/** Whether a menu or a card is open. */
export const popped = () => Boolean(menu?.isOpen || card);

/**
 * The menu of `items` (menu.mjs's rows: { label, run, icon?, checked?, current?, submenu?, danger? }, { separator }, {
 * title }) under `anchor` (an element: aria-expanded while it is open); `opts` menu.mjs's (align, side, least, label).
 * Asked again from the element its menu open was opened from (a second press on it: the press outside below leaves the menu
 * to it), the menu closes instead (the user's of 2026-12-16: a second press closes what the first opened).
 */
export async function openMenu(anchor, items, opts = {}) {
  const element = anchor instanceof Element;
  if (element && menu?.isOpen && menuFrom === anchor) {
    menu.close();
    return;
  }
  const { createMenu } = await menuModule();
  menu ??= createMenu();
  if (!(element && card?.node.contains(anchor))) closeCard(); // a menu of the card itself (a filter's column, its condition) keeps it
  if (menu.isOpen) menu.close();
  if (element) anchor.setAttribute("aria-expanded", "true");
  menu.open(items, element ? anchor.getBoundingClientRect() : anchor, {
    highlight: false,
    ...opts,
    onClose: () => {
      if (menuFrom === anchor) menuFrom = null;
      if (element) anchor.removeAttribute("aria-expanded");
      opts.onClose?.();
    },
  });
  menuFrom = element ? anchor : null;
}
/** Whether a menu is open. */
export const menuOpen = () => Boolean(menu?.isOpen);
export const closeMenu = () => {
  if (menu?.isOpen) menu.close();
};

/**
 * A card under `anchor` (an element or a rect), `build(node)` putting what it holds in it; `onClose()` once it goes.
 * Returns its node; asked again from the element the card open stands under (a second press on it), it closes instead and
 * returns null.
 */
export function openCard(anchor, build, { onClose = null, className = "", align = "start" } = {}) {
  if (card && anchor instanceof Element && card.anchor === anchor) {
    closeCard();
    return null;
  }
  closeMenu();
  closeCard();
  const node = document.createElement("div");
  node.className = `dv-card${className ? ` ${className}` : ""}`;
  node.setAttribute("role", "dialog");
  document.body.append(node);
  card = { node, anchor, onClose, align, watch: null };
  if (anchor instanceof Element) anchor.setAttribute("aria-expanded", "true");
  build(node);
  placeCard();
  // Open, it grows with what it holds (the reader's typing, a tree's level opened) and never narrows, standing where it
  // stands (its words not moved: kept inside the window alone); the next time it opens it is drawn from what it holds.
  let least = 0;
  const watch = new ResizeObserver(() => {
    if (card?.node !== node) return watch.disconnect();
    const width = node.getBoundingClientRect().width;
    if (width > least + 0.5) {
      least = width;
      const style = getComputedStyle(node);
      const edges = style.boxSizing === "border-box" ? 0 : ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"].reduce((sum, key) => sum + parseFloat(style[key]), 0);
      node.style.minWidth = `${width - edges}px`;
    }
    keepInView(node);
  });
  watch.observe(node);
  card.watch = watch;
  return node;
}
// The card moved no more than it takes to keep it inside the window.
function keepInView(node) {
  const box = node.getBoundingClientRect();
  const left = Math.max(8, Math.min(box.left, innerWidth - box.width - 8));
  const top = Math.max(8, Math.min(box.top, innerHeight - box.height - 8));
  if (left !== box.left) node.style.left = `${left}px`;
  if (top !== box.top) node.style.top = `${top}px`;
}
/**
 * The card stands again under what opened it (it grew, the page moved). What opened it gone from the page (a cell scrolled
 * out of what is drawn): it stays where it stands (it would measure as nothing, the window's corner), until it is anchored
 * again (reanchorCard: the cell drawn again).
 */
export function placeCard() {
  if (!card) return;
  if (card.anchor instanceof Element && !card.anchor.isConnected) return;
  const rect = card.anchor instanceof Element ? card.anchor.getBoundingClientRect() : card.anchor;
  const { node } = card;
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const left = Math.max(8, Math.min(card.align === "end" ? rect.right - width : rect.left, innerWidth - width - 8));
  const below = rect.bottom + 6;
  const top = below + height <= innerHeight - 8 || rect.top - 6 - height < 8 ? Math.max(8, Math.min(below, innerHeight - height - 8)) : rect.top - 6 - height;
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
}
/** The card stays open, under `anchor` now (what opened it was drawn again: a filter's chip as its words changed). */
export function reanchorCard(anchor) {
  if (!card) return;
  card.anchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  placeCard();
}
export function closeCard() {
  if (!card) return;
  const { node, anchor, onClose, watch } = card;
  card = null;
  watch?.disconnect();
  if (anchor instanceof Element) anchor.removeAttribute("aria-expanded");
  node.remove();
  onClose?.();
}
export const cardNode = () => card?.node ?? null;

// The keys of an open menu (the focus stays where it was, as in the editor), Esc of a card; a press outside closes either.
addEventListener("keydown", (event) => {
  if (coreOpen()) return; // the table core's card over this one: its keys (Esc closes it alone)
  if (menu?.isOpen) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      menu.arrow(event);
    } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      if (menu.move(event.key === "ArrowRight" ? 1 : -1, true)) event.preventDefault();
    } else if (event.key === "Enter") {
      if (menu.hasChoice) {
        event.preventDefault();
        menu.choose();
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      menu.close();
    } else if (menu.type(event)) return;
    return;
  }
  if (card && event.key === "Escape") {
    // An input method's Esc is its own; a field of the card's words (editors.mjs) gives them up on its own Esc (a card's
    // words: the card closed; a tree's value: the card kept, a second Esc closes it), never written by closing the card.
    if (event.isComposing || event.keyCode === 229) return;
    if (document.activeElement?.isContentEditable && card.node.contains(document.activeElement)) return;
    event.preventDefault();
    closeCard();
  }
}, true);
addEventListener("pointerdown", (event) => {
  const target = event.target;
  if (menu?.isOpen && !menu.contains(target) && !target.closest?.("[aria-expanded='true']")) menu.close();
  if (card && !card.node.contains(target) && !(card.anchor instanceof Element && card.anchor.contains(target)) && !target.closest?.(".ge-pop, .popover")) closeCard();
}, true);
addEventListener("resize", () => {
  closeMenu();
  placeCard();
});
// A press in the workbench (its sidebar, its top bar but for the tool that opened it, which keeps the focus here).
addEventListener("blur", () => {
  closeMenu();
  closeCard();
  coreClose();
});

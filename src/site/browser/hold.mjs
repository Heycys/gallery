// Whose the wheel, the finger and the Tab key are (./gallery.mjs): the site's page's, until the visitor clicks, taps or tabs into the window;
// a click outside, Escape and then Tab, or a new turn of the wheel where the document has no more to scroll, gives them back. While they are the page's, nothing inside the window scrolls, so that a browser
// hands the wheel and the finger on to the page by itself, as smoothly as anywhere else on it.
// (Held, it keeps the room its scrollbar has: "bar". The first frame has these rules and marks written in it: src/site/first.mjs.)
export const STYLE = "html[data-site-held], [data-site-held] { overflow: hidden !important; } [data-site-held=bar] { scrollbar-gutter: stable; } html[data-site-idle], html[data-site-idle] * { overscroll-behavior: auto !important; }";
const TO_TAB = "a[href], button, input, select, textarea, summary, iframe, audio[controls], video[controls], [contenteditable]:not([contenteditable=false]), [tabindex]";

/** `box`: the element the window is in; `changed(inside)`: told as the visitor goes in and out; `taken(event)`: the visitor presses or types in the window, told before any of its
 * pages hears of it; `hand(view, typed)`: each time their own hand presses (false) or types (true) in `view`, a document's page of the window. */
export function createHold(box, { changed = () => {}, taken = () => {}, hand = () => {} } = {}) {
  let inside = false;
  const views = new Set();
  const here = () => { for (const view of views) try { if (view.closed || !view.document?.documentElement) views.delete(view); } catch { views.delete(view); } return views; };
  const scrolls = (view, element) => {
    if (element === view.document.documentElement || element === view.document.body) return false; // the page's own scroll is the root's, held as one
    const { overflowY, overflowX } = view.getComputedStyle(element);
    return /auto|scroll/.test(overflowY) || /auto|scroll/.test(overflowX);
  };
  // In a document's page the page's own scroll alone is held so (the elements in it are the file's: nothing is written on them), and a
  // table or a piece of code that scrolls in itself hands its wheel on by hand (below).
  const ofWorkbench = (view) => view.parent === window;
  const keep = (view, element) => {
    if (element.hasAttribute("data-site-held")) return;
    const { borderLeftWidth, borderRightWidth } = view.getComputedStyle(element);
    const room = element === view.document.documentElement ? view.innerWidth - element.clientWidth : element.offsetWidth - element.clientWidth - parseFloat(borderLeftWidth) - parseFloat(borderRightWidth);
    element.setAttribute("data-site-held", room > 1 ? "bar" : "");
  };
  // A document's page grows and shrinks while it is held: its scrollbar's room comes and goes as the bar itself would.
  const watch = (view) => {
    const root = view.document.documentElement;
    const probe = view.document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;width:50px;height:50px;overflow:scroll;scrollbar-width:auto";
    root.append(probe);
    const bar = probe.offsetWidth - probe.clientWidth;
    probe.remove();
    if (bar < 1) return; // (a phone's lie over the page)
    const look = () => { if (root.hasAttribute("data-site-held")) { const value = root.scrollHeight > view.innerHeight ? "bar" : ""; if (root.getAttribute("data-site-held") !== value) root.setAttribute("data-site-held", value); } };
    new view.ResizeObserver(look).observe(view.document.body);
    view.addEventListener("resize", look);
  };
  const hold = (view, from = null) => {
    const root = view.document.documentElement;
    if (!root) return;
    root.setAttribute("data-site-idle", "");
    keep(view, root);
    if (!ofWorkbench(view)) return;
    if (from) { for (let at = from; at && at !== root; at = at.parentElement) if (scrolls(view, at)) keep(view, at); } else for (const element of view.document.querySelectorAll("body *")) if (scrolls(view, element)) keep(view, element);
  };
  const release = (view) => {
    view.document.documentElement.removeAttribute("data-site-idle");
    for (const element of view.document.querySelectorAll("[data-site-held]")) element.removeAttribute("data-site-held");
  };
  const go = (to) => {
    if (inside === to) return;
    inside = to;
    box.toggleAttribute("data-active", to);
    for (const view of here()) to ? release(view) : hold(view);
    if (!to && box.contains(document.activeElement)) document.activeElement.blur(); // (else the next file shown takes the keys, and with them the wheel)
    changed(to);
  };
  /** The next place of the site's page the Tab key goes to from the window (`back`: the one before). */
  const leave = (back) => {
    const places = [...document.querySelectorAll(TO_TAB)].filter((each) => !box.contains(each) && !each.disabled && each.tabIndex >= 0 && !each.closest("[inert], [hidden]") && each.getClientRects().length);
    const after = places.filter((each) => box.compareDocumentPosition(each) & Node.DOCUMENT_POSITION_FOLLOWING);
    const next = back ? places.filter((each) => !after.includes(each)).at(-1) : after[0];
    go(false);
    if (next) next.focus({ focusVisible: true });
    else { box.tabIndex = -1; box.focus(); }
  };
  document.addEventListener("pointerdown", (event) => { if (event.pointerType !== "touch" && !box.contains(event.target)) go(false); }, true);
  document.addEventListener("pointerup", (event) => { if (event.pointerType === "touch" && !box.contains(event.target)) go(false); }, true);
  // Inside, the wheel is the document's; at its end the same turn of it (a trackpad's run on) goes nowhere, and a new one is the page's again.
  const REST = 180; // ms without a wheel: the next one is a new turn
  let turned = -Infinity;
  const canGo = (view, target, by) => {
    for (let at = target?.nodeType === 1 ? target : target?.parentElement; at; at = at.parentElement) {
      const root = at === view.document.documentElement;
      if (!root && (at === view.document.body || !scrolls(view, at))) continue;
      if (by > 0 ? at.scrollTop + at.clientHeight < at.scrollHeight - 1 : at.scrollTop > 0) return true;
    }
    return false;
  };
  const turn = (view, event) => {
    const now = performance.now();
    const fresh = now - turned > REST;
    turned = now;
    if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey || canGo(view, event.target, event.deltaY)) return;
    event.preventDefault();
    if (!fresh) return;
    go(false);
    window.scrollBy(0, event.deltaY * (event.deltaMode === 1 ? 40 : 1));
  };
  return {
    get inside() { return inside; },
    /** What a page of the window may not do while the visitor is not in it: take the focus, and the keys with it. */
    get quiet() { return !inside && !box.hasAttribute("data-swapping"); },
    in: () => go(true),
    out: () => go(false),
    /** A page of the window's, as it begins (./shim.mjs; the first frame's too). */
    enter(view) {
      views.add(view);
      let escaped = false;
      const listen = (type, run) => view.addEventListener(type, run, { capture: true, passive: type !== "keydown" });
      // (A finger that comes down may be about to scroll the page: it presses as it goes up. What an act does, ./acts.mjs, no visitor's hand did.)
      for (const type of ["pointerdown", "pointerup", "keydown", "compositionstart", "paste", "drop"]) listen(type, (event) => { if (event.isTrusted && (type === "pointerup") === (event.pointerType === "touch") && !/^(Shift|Control|Alt|Meta)$/.test(event.key ?? "")) taken(event); });
      if (!ofWorkbench(view)) for (const type of ["pointerdown", "beforeinput", "compositionstart", "paste", "drop"]) listen(type, (event) => { if (event.isTrusted && !(type === "pointerdown" && event.pointerType === "touch")) hand(view, type !== "pointerdown"); });
      view.addEventListener("wheel", (event) => { if (inside && !event.ctrlKey) turn(view, event); }, { capture: true, passive: false });
      listen("pointerdown", (event) => { escaped = false; if (event.isTrusted && event.pointerType !== "touch") go(true); });
      listen("pointerup", (event) => { if (event.isTrusted && event.pointerType === "touch") go(true); });
      if (ofWorkbench(view)) listen("pointerover", (event) => { if (!inside && event.target?.nodeType === 1) hold(view, event.target); });
      else view.addEventListener("wheel", (event) => {
        if (inside || event.ctrlKey) return;
        for (let at = event.target; at && at !== view.document.body; at = at.parentElement) if (at.scrollHeight > at.clientHeight && scrolls(view, at)) { event.preventDefault(); window.scrollBy(0, event.deltaY * (event.deltaMode === 1 ? 40 : 1)); return; }
      }, { capture: true, passive: false });
      // Escape is Gallery's first (a menu closed, a block selected); the Tab right after it leaves.
      listen("keydown", (event) => {
        if (event.key === "Escape") { escaped = true; return; }
        if (event.key === "Tab" && escaped && !event.ctrlKey && !event.altKey && !event.metaKey) { event.preventDefault(); event.stopImmediatePropagation(); leave(event.shiftKey); }
        if (event.key !== "Shift") escaped = false;
      });
      // Tabbed into: the keys are the visitor's, and what they reach scrolls into view.
      listen("focusin", () => { if (!inside && box.contains(document.activeElement) && !box.hasAttribute("data-swapping")) go(true); });
      const styled = () => {
        const sheet = new view.CSSStyleSheet();
        sheet.replaceSync(STYLE);
        view.document.adoptedStyleSheets = [...view.document.adoptedStyleSheets, sheet];
        if (!inside) hold(view);
        if (!ofWorkbench(view) && view.document.body) watch(view);
      };
      if (view.document.readyState === "loading") { if (!inside) view.document.documentElement?.setAttribute("data-site-idle", ""); view.document.addEventListener("DOMContentLoaded", styled, { once: true }); } else styled();
    },
  };
}

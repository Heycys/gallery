// The caret kept while a chart's frame comes up, for the site's window (./shim.mjs). Gallery itself loses it the same way; once its own
// charts keep the caret, this file and its use in shim.mjs go.
//
// Chrome runs a sandboxed frame in a process of its own. When that process joins the page just after a click into the text, Chrome
// sometimes takes the focus from the text and gives it to the outermost page: no script asks for it, nothing there is focused, and the
// letters typed next go nowhere. (Chrome 159, with three plain pages and no Gallery: 18 of 100 when the click comes within 25 ms of the
// frame; 0 of 100 with --disable-features=IsolateSandboxedIframes.) A frame's process cannot be had earlier or kept out, so the page gives
// the focus back, and only when it was taken so: while a frame is coming up, the window as a whole still has the focus, nothing in the
// pages around has taken it, and the reader neither pressed nor clicked anything there.
const LATE = 1500; // ms after a frame's load in which it was still seen (up to about 600)
const ACTS = ["pointerdown", "mousedown", "touchstart", "keydown"];

let coming = 0; // frames on their way, or just come
let lost = null; // what last lost the focus here: { element, ranges }
let acted = -Infinity; // when the reader last did something in a page around this one

/** The pages around this one that it may look into, the nearest first; null when there is one it may not (an embed: whose focus is not known). */
function around() {
  const pages = [];
  for (let at = window; at !== at.parent; ) {
    at = at.parent;
    try {
      if (!at.document) return null;
    } catch {
      return null;
    }
    pages.push(at);
  }
  return pages;
}

const act = () => { acted = performance.now(); };

function blurred(event) {
  if (event.target !== window) {
    const selection = getSelection();
    lost = event.relatedTarget ? null : { element: event.target, ranges: Array.from({ length: selection.rangeCount }, (_, at) => selection.getRangeAt(at).cloneRange()) };
    return;
  }
  const mine = lost;
  lost = null;
  const pages = around();
  if (!pages?.length) return;
  // After the event: what takes the focus on purpose has it by then.
  setTimeout(() => {
    // A click before the text can be typed in: the window alone had the focus, and the editor puts the caret where the click was.
    const { element, ranges } = mine ?? { element: null, ranges: [] };
    const outer = pages.at(-1).document;
    if (performance.now() - acted < 300 || document.hasFocus() || !outer.hasFocus() || element?.isConnected === false) return;
    if (pages.some(({ document: page }) => page.activeElement && page.activeElement !== page.body)) return;
    if (!element) return void window.focus();
    element.focus({ preventScroll: true });
    const selection = getSelection();
    if (!ranges.length || (selection.rangeCount && selection.getRangeAt(0).compareBoundaryPoints(Range.START_TO_START, ranges[0]) === 0 && selection.getRangeAt(0).compareBoundaryPoints(Range.END_TO_END, ranges[0]) === 0)) return;
    selection.removeAllRanges();
    for (const range of ranges) selection.addRange(range);
  });
}

/** `frame`, just made and not yet in the page: the caret is kept until it has come up. */
export function keepCaret(frame) {
  const pages = around() ?? [];
  if (coming === 0) {
    addEventListener("blur", blurred, true);
    for (const page of pages) for (const type of ACTS) page.addEventListener(type, act, true);
  }
  coming += 1;
  let over = false;
  const come = () => {
    if (over) return;
    over = true;
    setTimeout(() => {
      coming -= 1;
      if (coming) return;
      removeEventListener("blur", blurred, true);
      for (const page of pages) for (const type of ACTS) page.removeEventListener(type, act, true);
    }, LATE);
  };
  frame.addEventListener("load", come, { once: true });
  setTimeout(come, 15000); // one that never loads
}

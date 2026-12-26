// Words typed in the window while an act plays (./acts.mjs), put in by the browser's own editing where the page's selection stands, so that Gallery takes
// them for a person's; and the caret they come out of. A browser draws one only in the page that has the focus, and the focus stays the site's page's until
// the visitor presses in the window: this one is drawn over it, where the browser's would be, and is gone as that one is there.
//
//   const typist = createTypist(box, { page, scale })   `page()`: the document's frame in the window; `scale()`: how large the window is drawn
//   typist.at(element)                  the caret at the end of the words of a block, and there again for every letter: a page that has just opened puts it elsewhere yet
//   await typist.type(words, { signal, time })   the words, letter by letter in an even hand that takes `time` ms over them
//   typist.key("Enter")                 a key pressed where the caret is: whether Gallery took it
//   typist.show() / hide()              the caret drawn, following the selection, until it is hidden; it comes as its page does, not over the one that is still going.
//                                       It goes from letter to letter without a jump, and to the next line; a letter is seen as it has passed

export const STYLE = `
.gallery-box > .gallery-caret { position: absolute; z-index: 3; left: 0; top: 0; width: 1px; pointer-events: none; visibility: hidden; }
.gallery-box > .gallery-caret[data-on] { visibility: visible; }
.gallery-box > .gallery-caret[data-still] { animation: gallery-caret 1.06s step-end infinite; }
@keyframes gallery-caret { 50% { opacity: 0; } }`;

const COMING = { duration: 150, delay: 130, easing: "ease-out", fill: "backwards" }; // (a page that goes is gone after about 130 ms: ./change.mjs)
// How close the drawn caret follows the place it has in the text, by a spring that never swings over (1/s): along a line it goes on evenly from letter to letter, to another line in one move of about a seventh of a second.
const ALONG = 30;
const ACROSS = 34;
// The letters it has not passed yet, not shown so long (the rule is in ./shim.mjs): it would run through them. A browser that cannot (Firefox before 140) shows them at once.
const COMING_LETTERS = "site-coming";
const rest = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const stop = () => { clearTimeout(ring); reject(signal.reason); };
  const ring = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  signal?.addEventListener("abort", stop, { once: true });
});
// (No two of a person's strokes come quite alike; the same ones each time, so that an act looks the same each time. In parts of one letter's time.)
const UNEVEN = [0, .07, -.06, .1, -.09, .04, .12, -.07, .02, .08, -.05, -.02];
const PAUSE = /[，。：；、,.:;]$/; // (a breath behind one of these)

export function createTypist(box, { page, scale = () => 1 }) {
  let mark = null;
  let on = false;
  let moved = 0;
  let home = null; // the block that is typed in; null: the one the caret stands in
  const doc = () => page()?.contentDocument ?? null;
  const focused = () => { const at = doc()?.getSelection().focusNode; return at?.nodeType === 1 ? at : at?.parentElement; };
  const around = () => focused()?.closest("[data-ge-block], [data-ge-new]") ?? null; // (a block that is not in the file yet has no number)
  /** The caret at the end of `home`, unless it stands there. */
  const stay = () => {
    if (!home?.isConnected) return void (home = around());
    const selection = home.ownerDocument.getSelection();
    if (selection.isCollapsed && home.contains(selection.focusNode)) {
      const after = home.ownerDocument.createRange();
      after.setStart(selection.focusNode, selection.focusOffset);
      after.setEnd(home, home.childNodes.length);
      if (!after.toString()) return;
    }
    typist.at(home);
  };

  /** Where the caret stands in its page: the browser's own box of it; in an empty block, its line's. */
  const boxOf = () => {
    const selection = doc()?.getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(false);
    const rect = [...range.getClientRects()].at(-1);
    if (rect?.height) return { rect, element: range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement };
    const element = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
    const block = element?.closest("[contenteditable=true]") ?? element;
    if (!block) return null;
    const { left, top } = block.getBoundingClientRect();
    const { paddingLeft, paddingTop, lineHeight, fontSize } = block.ownerDocument.defaultView.getComputedStyle(block);
    const line = parseFloat(lineHeight) || parseFloat(fontSize) * 1.5;
    const height = parseFloat(fontSize) * 1.3;
    return { rect: { right: left + parseFloat(paddingLeft), top: top + parseFloat(paddingTop) + (line - height) / 2, height }, element: block };
  };
  let last = null; // the place the caret goes to, as text
  let going = null; // where it is drawn on its way there: { t, at: [x, y, height], speed: [,,] }
  let fresh = 0; // the letters at the end of the text that it may not have passed yet
  /** One frame on the way to `to`. */
  const follow = (to) => {
    const now = performance.now();
    if (!going) return void (going = { t: now, at: [...to], speed: [0, 0, 0] });
    const dt = Math.min(now - going.t, 50) / 1000;
    going.t = now;
    const pull = Math.abs(to[1] - going.at[1]) > 2 ? ACROSS : ALONG;
    const less = Math.exp(-pull * dt);
    for (const [i, goal] of to.entries()) {
      const off = going.at[i] - goal;
      const push = (going.speed[i] + pull * off) * dt;
      going.speed[i] = (going.speed[i] - pull * push) * less;
      going.at[i] = goal + (off + push) * less;
      if (Math.abs(going.at[i] - goal) < .2 && Math.abs(going.speed[i]) < 8) [going.at[i], going.speed[i]] = [goal, 0];
    }
  };
  /** The letters behind the drawn caret shown, those before it not yet (`left`, `size`: where the page stands, and how large it is drawn). */
  const pass = (left, size) => {
    const view = doc()?.defaultView;
    if (!view?.CSS.highlights) return;
    const end = view.getSelection();
    const text = end.focusNode;
    if (!fresh || !going || text?.nodeType !== 3) { fresh = 0; view.CSS.highlights.delete(COMING_LETTERS); return; }
    const range = view.document.createRange();
    for (; fresh; fresh -= 1) {
      range.setStart(text, Math.max(0, end.focusOffset - fresh));
      range.setEnd(text, Math.max(0, end.focusOffset - fresh + 1));
      const { left: from, right } = range.getBoundingClientRect();
      if ((left + from + (right - from) * .7) * size > going.at[0]) break;
    }
    if (!fresh) return void view.CSS.highlights.delete(COMING_LETTERS);
    range.setEnd(text, end.focusOffset);
    view.CSS.highlights.set(COMING_LETTERS, new view.Highlight(range));
  };
  const shown = () => { fresh = 0; try { doc()?.defaultView.CSS.highlights?.delete(COMING_LETTERS); } catch {} }; // (a page that is just going)
  const draw = () => {
    if (!on) return;
    requestAnimationFrame(draw);
    const frame = page();
    const found = frame && !doc()?.hasFocus() ? boxOf() : null;
    const seen = found && found.rect.top > -2 && found.rect.top + found.rect.height < frame.contentWindow.innerHeight + 2; // (its page may be scrolled on)
    mark.toggleAttribute("data-on", Boolean(seen));
    if (!seen) { going = null; return shown(); }
    const at = frame.getBoundingClientRect();
    const size = scale();
    const to = [at.left + found.rect.right, at.top + found.rect.top, found.rect.height].map((px) => px * size);
    if (to.join() !== last) { last = to.join(); moved = performance.now(); const { caretColor, color } = found.element.ownerDocument.defaultView.getComputedStyle(found.element); mark.style.background = caretColor === "auto" ? color : caretColor; }
    follow(to);
    pass(at.left, size);
    mark.style.translate = `${going.at[0]}px ${going.at[1]}px`;
    mark.style.height = `${going.at[2]}px`;
    mark.toggleAttribute("data-still", performance.now() - moved > 420);
  };
  const typist = {
    /** The block that is typed in. */
    get home() { return home?.isConnected ? home : around(); },
    at(element) {
      home = element;
      const page = element.ownerDocument;
      const walker = page.createTreeWalker(element, 4);
      let text = null;
      while (walker.nextNode()) if (walker.currentNode.length) text = walker.currentNode;
      if (text) page.getSelection().collapse(text, text.length); else page.getSelection().collapse(element, 0); // (a selection takes no focus)
    },
    /** false: the page does not take it yet. */
    put(words) { stay(); moved = performance.now(); return doc()?.execCommand("insertText", false, words) ?? false; },
    async type(words, { signal, time }) {
      const letters = [...words];
      const beat = time / (letters.length + letters.filter((each) => PAUSE.test(each)).length);
      let due = performance.now();
      for (const [i, letter] of letters.entries()) {
        due += beat * (1 + UNEVEN[i % UNEVEN.length] + (PAUSE.test(letters[i - 1] ?? "") ? 1 : 0));
        due = Math.max(due, performance.now() + beat * .7); // (behind its time in a slow browser, it goes on in the same hand: never two at once)
        await rest(due - performance.now(), signal);
        typist.put(letter);
        if (on) fresh += letter.length;
        typist.left = typist.left.slice(letter.length);
      }
    },
    /** What of the words being typed is not there yet. */
    left: "",
    key(key, code = key) {
      stay();
      const element = focused();
      if (!element) return false;
      moved = performance.now();
      const view = element.ownerDocument.defaultView;
      const keyCode = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38 }[key] ?? 0;
      const taken = !element.dispatchEvent(new view.KeyboardEvent("keydown", { key, code, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true }));
      home = null; // (Enter: another one from now on)
      return taken;
    },
    show() {
      if (on) return;
      on = true;
      last = going = null;
      moved = performance.now();
      if (!mark) { mark = Object.assign(document.createElement("div"), { className: "gallery-caret", ariaHidden: "true" }); box.append(mark); }
      mark.animate([{ opacity: 0 }, { opacity: 1 }], COMING);
      draw();
    },
    hide() { on = false; mark?.removeAttribute("data-on"); shown(); },
    end() { on = false; mark?.remove(); mark = null; shown(); },
  };
  return typist;
}

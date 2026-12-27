// The first frame (src/site/first.mjs: the window as plain HTML, the document in a frame of its own) made to take a visitor's hand while
// the live window starts, and what it took put into the live one: the caret, the letters, a press, the scroll.
//
// A letter goes into the first frame's own text, block by block, as the browser puts it. What is carried is no list of keys but what each
// block's text became, so that a word corrected, or composed with an input method, arrives as it stands; an Enter splits the block, here
// and then there.
const BLOCK = "[data-first-block]";
const textOf = (element) => element.textContent;

/** The text's offset of a place in `block`. */
const offsetIn = (block, node, offset) => {
  const range = block.ownerDocument.createRange();
  range.setStart(block, 0);
  range.setEnd(node, offset);
  return range.toString().length;
};
/** The place in `block` that offset `at` is. */
const placeIn = (block, at) => {
  const walker = block.ownerDocument.createTreeWalker(block, 4);
  let last = null;
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (at <= text.length) return [text, at];
    at -= text.length;
    last = text;
  }
  return last ? [last, last.length] : [block, 0];
};
/** What turns `before` into `after`: { from, to (in `before`), text }. */
const difference = (before, after) => {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from += 1;
  let end = 0;
  while (end < before.length - from && end < after.length - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return { from, to: before.length - end, text: after.slice(from, after.length - end) };
};

/** What stands at (x, y) of `target`, one of the window's documents, in the page of an open document too: { element, x, y (in its own page) }; null: nothing to press. */
export function placeOf(target, { x, y }) {
  // (A picture in a button has no click() of its own: what is pressed is the element it stands in.)
  let element = target.elementFromPoint(x, y);
  while (element && typeof element.click !== "function") element = element.parentElement;
  const page = element?.localName === "iframe" ? element.contentDocument : null;
  if (!page) return element && { element, x, y };
  const { left, top } = element.getBoundingClientRect();
  return placeOf(page, { x: x - left, y: y - top });
}
/** A press on it, as a mouse makes one. */
export function pressOn({ element, x, y }) {
  const view = element.ownerDocument.defaultView;
  const given = { bubbles: true, cancelable: true, composed: true, view, clientX: x, clientY: y, button: 0, detail: 1 };
  for (const [type, Kind, buttons] of [["pointerover", view.PointerEvent, 0], ["mouseover", view.MouseEvent, 0], ["pointermove", view.PointerEvent, 0], ["mousemove", view.MouseEvent, 0], ["pointerdown", view.PointerEvent, 1], ["mousedown", view.MouseEvent, 1], ["pointerup", view.PointerEvent, 0], ["mouseup", view.MouseEvent, 0]]) element.dispatchEvent(new Kind(type, { ...given, buttons, ...(Kind === view.PointerEvent ? { pointerId: 1, pointerType: "mouse", isPrimary: true } : {}) }));
  element.click();
}

/** `frame`: the first frame's, loaded; `typed()`: told of the first letter; `pressed()`: of the first press. */
export function createCarry(frame, { typed = () => {}, pressed = () => {} } = {}) {
  const work = frame.contentDocument;
  const page = work.querySelector("iframe[data-first-page]");
  const doc = page?.contentDocument;
  const kept = new Map(); // block -> { html, text } as it came
  const steps = []; // { block, before, after } | { split: block, at, made }
  const said = new Map(); // block -> its text as last put in `steps`
  let press = null;
  let composing = false;
  let any = false;
  const ended = new AbortController();
  const on = (target, type, run, options = {}) => target.addEventListener(type, run, { ...options, signal: ended.signal });
  const blockOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest(BLOCK) ?? null;
  const flush = (block) => {
    const after = textOf(block);
    const before = said.get(block);
    if (after !== before) { steps.push({ block, before, after }); said.set(block, after); }
  };
  const first = () => { if (any) return; any = true; typed(); };
  const take = (block) => { block.setAttribute("contenteditable", "true"); block.spellcheck = false; said.set(block, textOf(block)); };
  if (doc) {
    for (const block of doc.querySelectorAll(BLOCK)) { kept.set(block, block.innerHTML); take(block); }
    on(doc, "compositionstart", () => { composing = true; first(); });
    on(doc, "compositionend", () => { composing = false; });
    on(doc, "beforeinput", (event) => {
      const selection = doc.getSelection();
      const block = blockOf(selection?.anchorNode);
      if (!block || blockOf(selection.focusNode) !== block) return event.preventDefault();
      if (/^(insertText|insertCompositionText|insertFromComposition|insertReplacementText|delete(Content|Word|SoftLine|HardLine).*)$/.test(event.inputType)) return first();
      event.preventDefault();
      const text = event.inputType === "insertParagraph" ? null : event.dataTransfer?.getData("text/plain").replace(/\s*\n\s*/g, " ") ?? "";
      if (text) { first(); doc.execCommand("insertText", false, text); return; }
      if (text !== null) return;
      first();
      flush(block);
      const range = selection.getRangeAt(0);
      range.deleteContents();
      flush(block);
      const at = offsetIn(block, range.startContainer, range.startOffset);
      const rest = doc.createRange();
      rest.selectNodeContents(block);
      rest.setStart(range.startContainer, range.startOffset);
      const made = doc.createElement(block.localName === "li" ? "li" : "p");
      if (block.localName === "li") made.className = block.className;
      made.setAttribute("data-first-block", "");
      made.append(rest.extractContents());
      if (!textOf(made)) made.append(doc.createElement("br"));
      block.after(made);
      steps.push({ split: block, at, made });
      said.set(block, textOf(block));
      take(made);
      made.focus();
      selection.collapse(made, 0);
    });
  }
  // A press on anything but text to write in (a file of the sidebar, a button): done again in the live window, where the same thing is.
  for (const view of [work, doc]) if (view) {
    on(view, "click", (event) => {
      if (event.detail === 0 && !event.isTrusted) return;
      pressed();
      press = view === doc && blockOf(event.target) && !event.target.closest("a, button, input, label") ? null : { page: view === doc, x: event.clientX, y: event.clientY };
      if (event.target.closest("a")) event.preventDefault();
    }, { capture: true });
    on(view, "submit", (event) => event.preventDefault(), { capture: true });
  }

  return {
    get busy() { return composing; },
    get typed() { return any; },
    /** All of it put into the live window: `live.work`, the workbench's document; `live.doc`, the open page's; the focus with it when the visitor was in here (or `focus`). Returns whether every word is there. */
    into(live, { focus = document.activeElement === frame } = {}) {
      let whole = true;
      if (doc && live.doc) {
        // Where the visitor is, before anything here takes the focus.
        const selection = doc.getSelection();
        const block = page === work.activeElement ? blockOf(selection?.anchorNode) : null;
        const [a0, b0] = block ? [offsetIn(block, selection.anchorNode, selection.anchorOffset), blockOf(selection.focusNode) === block ? offsetIn(block, selection.focusNode, selection.focusOffset) : undefined] : [];
        for (const block of said.keys()) flush(block);
        const theirs = [...doc.querySelectorAll(BLOCK)].filter((block) => kept.has(block));
        const ours = [...live.doc.querySelectorAll("main [data-ge-block]")].filter((block) => block.getAttribute("contenteditable") === "true");
        // The same text in the same order: the first frame was made of this document. (A block that is not there any more is left out.)
        const to = new Map();
        let from = 0;
        for (const block of theirs) {
          const before = steps.find((step) => step.block === block)?.before ?? textOf(block);
          const at = ours.findIndex((each, index) => index >= from && textOf(each) === before);
          if (at !== -1) { to.set(block, ours[at]); from = at + 1; }
        }
        const view = live.doc.defaultView;
        const select = (block, a, b = a) => { block.focus({ preventScroll: true }); live.doc.getSelection().setBaseAndExtent(...placeIn(block, a), ...placeIn(block, b)); };
        if (focus || steps.length) { live.frame.focus(); live.frame.contentWindow.focus(); }
        if (block || steps.length) view.focus();
        for (const step of steps) {
          const block = to.get(step.block ?? step.split);
          if (!block) { whole = false; continue; }
          if (step.block) {
            const { from: a, to: b, text } = difference(step.before, step.after);
            select(block, a, b);
            if (text) live.doc.execCommand("insertText", false, text); else live.doc.execCommand("delete");
            // (Gallery's editor may put a space between Chinese and English as it is typed.)
            if (textOf(block).replace(/\s/g, "") !== step.after.replace(/\s/g, "")) whole = false;
          } else {
            select(block, step.at);
            block.dispatchEvent(new view.KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true }));
            const now = live.doc.getSelection().anchorNode;
            const next = (now?.nodeType === 1 ? now : now?.parentElement)?.closest("[contenteditable='true']");
            if (next && next !== block) to.set(step.made, next); else whole = false;
          }
        }
        const root = doc.scrollingElement;
        if (root.scrollTop) live.doc.scrollingElement.scrollTop = root.scrollTop;
        // (Counted from the end: what the editor put in stands before the caret.)
        const more = block && to.has(block) ? textOf(to.get(block)).length - textOf(block).length : 0;
        if (focus && block && to.has(block)) select(to.get(block), a0 && a0 + more, b0 && b0 + more);
      }
      const place = press && placeOf(press.page && live.doc ? live.doc : live.work, press);
      if (place) pressOn(place);
      ended.abort();
      return whole;
    },
    /** It will not be live: as it came, and nothing to write in. */
    stop() {
      ended.abort();
      for (const block of said.keys()) { if (!kept.has(block)) { block.remove(); continue; } block.innerHTML = kept.get(block); block.removeAttribute("contenteditable"); }
    },
  };
}

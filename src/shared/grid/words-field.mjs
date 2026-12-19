// A name typed where it stands (a column's in its header or in a record's details, a board's column's in its head, a
// view's in its tab): its own words made editable, not an <input>. A browser draws an input's words by a path of their
// own, which at some screen scales (125%, 200%, 225%) sets them a device pixel lower than the name's, so that they
// moved as the name turned into its field, and an input brings a box of its own (the user's 2026-11-24 of a header,
// and 2026-11-29 of a board's column: 点一下文字不能偏移一下，也不要出现那种默认的难看的输入框样式). Drawn as the words it
// replaces are (./style.mjs name-field, .th-input: no frame, no fill, the font of where it stands), so nothing moves as it opens.
import { h } from "./dom.mjs";

/**
 * The field of `words`: `{ element, input }`, `element` the one put where the words stood, `input` the editable words,
 * with `value`, `select()` and `setSelectionRange()` as an input has them. One line: Enter is the caller's (its own
 * keydown), a line break pasted is a space. `label`: its name for a screen reader, and the words shown while it is
 * empty. Keys pressed in it, and presses and clicks on it, go no further than it.
 */
export function wordsField(words, { label }) {
  const input = h("span", { class: "th-input", contenteditable: "plaintext-only", spellcheck: "false", role: "textbox", "aria-label": label, "aria-placeholder": label }, words);
  const element = h("span", { class: "th-input-wrap" }, input);
  const caretAt = (start, end = start) => {
    const text = input.firstChild;
    const range = document.createRange();
    if (text) {
      range.setStart(text, Math.min(start, text.length));
      range.setEnd(text, Math.min(end, text.length));
    } else range.selectNodeContents(input);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };
  Object.defineProperty(input, "value", { get: () => input.textContent, set: (value) => { input.textContent = value; } });
  input.select = () => caretAt(0, input.textContent.length);
  input.setSelectionRange = caretAt;
  // What typing or a paste left: one line of words, no element (the browser's <br> in an emptied field taken out,
  // so that the placeholder shows: ./style.mjs .th-input:empty).
  const tidy = () => {
    const now = input.textContent;
    const flat = now.replace(/[\r\n]+/g, " ");
    if (flat === now && (input.childNodes.length === 1 && input.firstChild.nodeType === 3 || !now && !input.firstChild)) return;
    const selection = getSelection();
    const at = selection.rangeCount && input.contains(selection.focusNode) ? flat.length : null;
    input.textContent = flat;
    if (!flat) input.replaceChildren();
    if (at !== null) caretAt(at);
  };
  input.addEventListener("beforeinput", (event) => {
    if (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") event.preventDefault();
  });
  // Tidied before the caller hears of it (its listeners come after these): what an input method is still composing
  // left as the input method has it until it is chosen.
  input.addEventListener("input", (event) => { if (!event.isComposing) tidy(); });
  input.addEventListener("compositionend", tidy);
  // The first press in the field soon after the click that opened it (and selected its words) is that click's second
  // to the system, a double click that would select the word again: it puts the caret where it lands, as a click does
  // (the user's 2026-11-24: the second click "did nothing" now and then).
  let pressed = false;
  input.addEventListener("mousedown", (event) => {
    event.stopPropagation();
    if (!pressed && event.button === 0 && event.detail > 1) {
      event.preventDefault();
      const point = caretFromPoint(event.clientX, event.clientY);
      input.focus({ preventScroll: true });
      if (point && input.contains(point.startContainer)) {
        point.collapse(true);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(point);
      }
    }
    pressed = true;
  });
  input.addEventListener("click", (event) => event.stopPropagation());
  input.addEventListener("keydown", (event) => event.stopPropagation());
  return { element, input };
}

// A caret where a point is, as a collapsed range (null where none is there).
function caretFromPoint(x, y) {
  if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
  const at = document.caretPositionFromPoint?.(x, y);
  if (!at) return null;
  const range = document.createRange();
  range.setStart(at.offsetNode, at.offset);
  return range;
}

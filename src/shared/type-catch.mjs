// Typing that opens a cell framed with no field open yet (a database's table, a data file's, a document's table): the
// focus rests meanwhile on a field of its own, the way a spreadsheet's does. An input method is on only where the focus is
// in a field (Chrome, Firefox and Safari turn it off anywhere else), so on a table's own focus (a div with a tabindex) its
// first key came as a plain letter, which opened the cell with it, and the rest were composed after it: "n你好" for
// "ni'hao" (the user's 2026-12-14, a blank cell of words clicked once). In this field the input method composes from the
// first letter, the field drawn over the cell while it does (its caller's `start`); the word chosen, or what the input
// method put in at once (a Chinese comma), is handed on (`typed`) and the caller opens the cell with it. The focus is not
// moved while a composition goes on: the browser would end it, its letters put in as they are. A key that is no input
// method's (a letter with it off or in its English mode, a digit) is the caller's as ever: its keydown, which the caller
// prevents (nothing goes into the field) as it opens the cell with the key. Everything else that takes a field's keys
// for its own (undo and redo, Esc, an Agent's page) treats this one as the table's own focus: TYPE_CATCH.

/** The field, as a selector: no field of the reader's, the table's own focus (undo and redo the page's, as on the table). */
export const TYPE_CATCH = "[data-type-catch]";

/** Whether `node` is such a field. */
export const isTypeCatch = (node) => Boolean(node?.nodeType === 1 && node.matches(TYPE_CATCH));

/**
 * Whether a key event is an input method's: composing, or a keydown of keyCode 229 ("Process" in Chrome on Windows and in
 * Firefox; a Mac's says its letter, isComposing false on the first). The caller leaves it to the input method.
 */
export const imeKey = (event) => Boolean(event.isComposing || event.keyCode === 229);

/**
 * The field, made in `doc`, its class `className`: `start()` as a composition starts in it (the caller draws it over the
 * cell framed, or leaves it unseen where the cell takes no words), `typed(text)` once the composition is over (the word
 * chosen) or an input method put text in at once, never empty, the field emptied and unseen again by then. Returns
 * { element, focus(), composing() }. Unseen and empty while nothing composes (its caller's stylesheet): it takes no
 * pointer (a press goes to the cell under it), and brings no keyboard up on a touch screen.
 */
export function createTypeCatch(doc, { className, start = () => {}, typed = () => {} }) {
  const field = doc.createElement("textarea");
  field.className = className;
  field.setAttribute("data-type-catch", "");
  field.setAttribute("tabindex", "-1");
  field.setAttribute("rows", "1");
  field.setAttribute("spellcheck", "false");
  field.setAttribute("autocomplete", "off");
  field.setAttribute("autocapitalize", "off");
  field.setAttribute("autocorrect", "off");
  // A touch screen's keyboard does not come up for it (a cell's own field brings it, once opened): a coarse pointer alone,
  // since a desktop's input method is never asked to stand aside.
  if (doc.defaultView?.matchMedia?.("(pointer: coarse)").matches) field.setAttribute("inputmode", "none");
  let composing = false;
  const reset = () => {
    composing = false;
    field.classList.remove("is-composing");
    if (field.value) field.value = "";
    field.style.height = "";
  };
  // As tall as what it composes (a long sentence wraps), the cell's height at least (its caller's min-height).
  const fit = () => {
    field.style.height = "0px";
    field.style.height = `${field.scrollHeight}px`;
  };
  const hand = (text) => {
    reset();
    if (text) typed(text);
  };
  field.addEventListener("compositionstart", () => {
    composing = true;
    field.classList.add("is-composing");
    start();
  });
  // The word chosen: the event's (Safari puts it in the field after compositionend), else what the field holds.
  field.addEventListener("compositionend", (event) => hand(event.data || field.value));
  // Text put in with no composition (a Chinese comma): the field's. Inputs of a composition are its own (above).
  field.addEventListener("input", (event) => {
    if (composing || event.isComposing) return void fit();
    if (/Composition$/.test(event.inputType ?? "")) return;
    hand(field.value);
  });
  // The focus gone while it composed (the browser ended it): nothing left over for the next time.
  field.addEventListener("blur", () => { if (!composing) reset(); });
  return {
    element: field,
    focus() {
      if (!composing && field.value) field.value = "";
      if (doc.activeElement !== field) field.focus({ preventScroll: true });
    },
    composing: () => composing,
  };
}

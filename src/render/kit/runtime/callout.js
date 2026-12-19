import { sayRuntime as say } from "../words.js";

// An Obsidian callout's fold button (a quote marked with its type, data-md-callout: src/shared/components/markdown.mjs).
// One whose file writes a fold sign (data-md-fold: `-` folded, `+` open) has a button in its title row, right after the
// title's words, as Obsidian draws its chevron; one with none does not fold and has none. A click on it (or Enter and Space,
// it being a button the keyboard reaches) folds or opens the callout: data-md-folded on it or off, on the page alone (the
// file keeps its sign, as Obsidian's click writes nothing), which styles/markdown.css hides its blocks by. The button is the
// kit's (the quote's description says it generates it): an export of the view takes it off, its copy's kit makes it again.

export const FOLDS = "blockquote[data-md-callout][data-md-fold]";
const FOLDED = "data-md-folded";
const HEAD = ":scope > .doc-md-callout-title";
const BUTTON = "doc-md-callout-fold";

// What the button says it does now, and whether the callout is open (aria-expanded).
function showState(callout, button) {
  const folded = callout.hasAttribute(FOLDED);
  button.setAttribute("aria-expanded", String(!folded));
  button.setAttribute("aria-label", say(folded ? "callout-unfold" : "callout-fold"));
}

/** Fold `callout` (true) or open it (false), on the page alone; its button says so. What reveal.js and the page editor use too. */
export function setFolded(callout, folded) {
  callout.toggleAttribute(FOLDED, folded);
  const button = callout.querySelector(`${HEAD} > .${BUTTON}`);
  if (button) showState(callout, button);
}

/** The button of a callout that folds, in its title row after its words (made once: a mount again finds it). */
export function startCallout(callout) {
  const head = callout.querySelector(HEAD);
  if (!head) return null;
  let button = head.querySelector(`:scope > .${BUTTON}`);
  if (!button) {
    button = callout.ownerDocument.createElement("button");
    button.type = "button";
    button.className = BUTTON;
    head.append(button);
  }
  showState(callout, button);
  const click = (event) => {
    event.preventDefault();
    setFolded(callout, !callout.hasAttribute(FOLDED));
  };
  button.addEventListener("click", click);
  return { destroy: () => button.removeEventListener("click", click) };
}

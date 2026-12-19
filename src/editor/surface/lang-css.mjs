// CSS for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a .css (and a .scss
// or .less, read as CSS: close enough to color, no parser of their own).
import { css } from "@codemirror/lang-css";

/** The language extension. */
export const language = () => css();

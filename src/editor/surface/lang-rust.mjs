// Rust for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .rs.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
// A character literal ('c', b'c') the mode calls "string special": two words, which CodeMirror reads as the tags string and special, the
// second a modifier with nothing before it (a warning in the page's console): the one tag it means is string.special.
import { StreamLanguage } from "@codemirror/language";
import { rust } from "@codemirror/legacy-modes/mode/rust";
import { calm } from "./legacy.mjs";

/** Rust's stream mode, made calm (above). Exported for its tests. */
export const rustMode = calm(rust, { rename: { "string special": "string.special" } });

/** The language extension. */
export const language = () => StreamLanguage.define(rustMode);

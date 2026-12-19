// Go for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .go.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
import { StreamLanguage } from "@codemirror/language";
import { go } from "@codemirror/legacy-modes/mode/go";
import { calm } from "./legacy.mjs";

/** Go's stream mode, made calm (above). Exported for its tests. */
export const goMode = calm(go);

/** The language extension. */
export const language = () => StreamLanguage.define(goMode);

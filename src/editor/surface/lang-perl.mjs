// Perl for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .pl and .pm.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
// A word the mode has no list for (a module's name, a sub's, a hash key: it calls each `meta`) is plain; my, our and local (its `def`) are keywords.
import { StreamLanguage } from "@codemirror/language";
import { perl } from "@codemirror/legacy-modes/mode/perl";
import { calm } from "./legacy.mjs";

/** Perl's stream mode, made calm (above). Exported for its tests. */
export const perlMode = calm(perl, { rename: { meta: null, def: "keyword" } });

/** The language extension. */
export const language = () => StreamLanguage.define(perlMode);

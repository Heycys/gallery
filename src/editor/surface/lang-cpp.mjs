// C++ for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .cpp, .cc, .cxx, .hpp, .hh, .hxx and .h (a C header read as C++: its keywords are a C's and more).
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
// The clike mode's code is one the five of ./lang-c.mjs, ./lang-cpp.mjs, ./lang-csharp.mjs, ./lang-java.mjs and ./lang-kotlin.mjs read:
// the build puts it in a chunk of its own, which a page loads once.
import { StreamLanguage } from "@codemirror/language";
import { cpp } from "@codemirror/legacy-modes/mode/clike";
import { calm } from "./legacy.mjs";

/** C++'s stream mode, made calm (above). Exported for its tests. */
export const cppMode = calm(cpp);

/** The language extension. */
export const language = () => StreamLanguage.define(cppMode);

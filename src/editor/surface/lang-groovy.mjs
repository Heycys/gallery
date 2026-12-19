// Groovy and Gradle for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .gradle and .groovy.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
// Gradle's DSL calls (plugins, dependencies) have no colour; a string, a comment, def and if have.
import { StreamLanguage } from "@codemirror/language";
import { groovy } from "@codemirror/legacy-modes/mode/groovy";
import { calm } from "./legacy.mjs";

/** Groovy and Gradle's stream mode, made calm (above). Exported for its tests. */
export const groovyMode = calm(groovy);

/** The language extension. */
export const language = () => StreamLanguage.define(groovyMode);

// TOML for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .toml.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
import { StreamLanguage } from "@codemirror/language";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { calm } from "./legacy.mjs";

/** TOML's stream mode, made calm (above). Exported for its tests. */
export const tomlMode = calm(toml);

/** The language extension. */
export const language = () => StreamLanguage.define(tomlMode);

// Lua for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .lua.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
import { StreamLanguage } from "@codemirror/language";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { calm } from "./legacy.mjs";

/** Lua's stream mode, made calm (above). Exported for its tests. */
export const luaMode = calm(lua);

/** The language extension. */
export const language = () => StreamLanguage.define(luaMode);

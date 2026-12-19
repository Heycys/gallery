// PowerShell for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows .ps1, .psm1 and .psd1.
// CodeMirror's legacy mode of it, read by a stream parser and made calm (./legacy.mjs: no red, the colours the style knows).
import { StreamLanguage } from "@codemirror/language";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { calm } from "./legacy.mjs";

/** PowerShell's stream mode, made calm (above). Exported for its tests. */
export const powershellMode = calm(powerShell);

/** The language extension. */
export const language = () => StreamLanguage.define(powershellMode);

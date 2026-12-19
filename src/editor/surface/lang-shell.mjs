// A shell script for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a .sh, .bash
// or .zsh. CodeMirror's legacy mode of it, read by a stream parser (a chunk ./lang-dockerfile.mjs shares).
import { StreamLanguage } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";

/** The language extension. */
export const language = () => StreamLanguage.define(shell);

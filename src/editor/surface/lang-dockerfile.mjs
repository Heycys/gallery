// A Dockerfile for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a Dockerfile.
// CodeMirror's legacy mode of it, read by a stream parser (a chunk ./lang-shell.mjs shares).
import { StreamLanguage } from "@codemirror/language";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";

/** The language extension. */
export const language = () => StreamLanguage.define(dockerFile);

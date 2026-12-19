// JSON for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a .json.
import { json } from "@codemirror/lang-json";

/** The language extension. */
export const language = () => json();

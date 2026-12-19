// JavaScript with JSX for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a .jsx.
// The language alone, as ./lang-javascript.mjs: no tag closed for the reader as they type.
import { jsxLanguage } from "@codemirror/lang-javascript";
import { LanguageSupport } from "@codemirror/language";

/** The language extension. */
export const language = () => new LanguageSupport(jsxLanguage);

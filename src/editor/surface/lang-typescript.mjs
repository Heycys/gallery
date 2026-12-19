// TypeScript for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a .ts, .mts or
// .cts. The language alone, as ./lang-javascript.mjs.
import { typescriptLanguage } from "@codemirror/lang-javascript";
import { LanguageSupport } from "@codemirror/language";

/** The language extension. */
export const language = () => new LanguageSupport(typescriptLanguage);

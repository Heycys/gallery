// JavaScript for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a .js, .mjs or
// .cjs. Its parser is the one ./lang-jsx.mjs, ./lang-typescript.mjs and ./lang-tsx.mjs read their dialects with (one chunk they
// share). The language alone (its colors, folding, indentation), none of the package's completions or closing of tags: the text is
// what the reader writes.
import { javascriptLanguage } from "@codemirror/lang-javascript";
import { LanguageSupport } from "@codemirror/language";

/** The language extension. */
export const language = () => new LanguageSupport(javascriptLanguage);

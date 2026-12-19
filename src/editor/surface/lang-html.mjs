// HTML for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows the source of a
// page (a plain page's, a Gallery document's): its <style> and <script> read as CSS and JavaScript (chunks shared with ./lang-css.mjs
// and ./lang-javascript.mjs). A tag is never closed for the reader as they type (autoCloseTags off): the text is what they write.
import { html } from "@codemirror/lang-html";

/** The language extension. */
export const language = () => html({ autoCloseTags: false });

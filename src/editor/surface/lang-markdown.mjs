// Markdown for the text surface (./index.mjs loadLanguage): its own chunk of kit/surface/, loaded when a page shows a Markdown
// file's text. GitHub's flavour (tables, task lists, strikethrough) on CommonMark; an HTML block or tag in it is HTML's (the
// package's own nesting: the HTML parser shares a chunk with ./lang-html.mjs). No language of a fenced code block's own: each would
// be a chunk more. The text is what the reader writes: no list markup carried on by Enter or taken by Backspace (addKeymap), no
// link made of an address pasted over words (pasteURLAsLink), no tag offered (completeHTMLTags).
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";

/** The language extension. */
export const language = () => markdown({ base: markdownLanguage, addKeymap: false, pasteURLAsLink: false, completeHTMLTags: false });

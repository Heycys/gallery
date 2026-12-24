import { convertCard } from '../../shared/visual/cards.mjs';

// An AI answer's cards read as HTML on the page (docs/render.md, "Visual blocks"): what visual.js draws a code block of
// data-language="gallery-card" from. A file of its own, loaded by a page that holds such a block alone (assets.mjs `uses`), as
// few documents have one. It is built without Gallery's dictionary: what of a card its drawing does not show it says in Chinese,
// which visual.js puts in the page's words (safe.mjs droppedInEnglish); what a card fails on `gallery check` says, never the page.
globalThis.DocVisualCards = Object.freeze({convertCard});

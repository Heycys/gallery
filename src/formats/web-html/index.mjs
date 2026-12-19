import { escapeText } from "../../shared/escape.mjs";
import { HEAD_READ_MOST, guardedParse } from "../../shared/guarded-parse.mjs";

// A plain .html file of a local folder (docs/folders.md
// "Plain HTML"): the page is its author's, shown as it is in a sandbox on the folder's content source
// (src/server/content-source.mjs), never made a Gallery page and never edited. This adapter is what the rest of Gallery
// reads of one without showing it: its title (its <title>, else its file's name) and its words, for the folder's search
// (src/server/folder-index.mjs) and for anything that lists the folder's documents by their title. Read by parse5 as a
// browser reads it; nothing of it runs and nothing of it is written anywhere. parse5 held to the bounds of
// ../../shared/guarded-parse.mjs (MF-5b's review, its seventh: read on the server's own thread, a page of elements put before
// a <table> by the hundred thousand was parsed 13 s for its title alone): its title read from its head, the parse stopped
// where the parser closes the head; a page past the bounds has no title and no words here (its file's name; nothing to search).
const HTML = "http://www.w3.org/1999/xhtml";

// What holds no words a reader sees (a script's code, a style sheet, a template not stamped yet, a picture's markup).
const SILENT = new Set(["script", "style", "template", "noscript", "svg", "math", "iframe", "object", "head", "canvas", "video", "audio", "select"]);
// What starts a line of its own.
const BLOCKS = new Set(["address", "article", "aside", "blockquote", "br", "caption", "dd", "details", "dialog", "div", "dl", "dt", "fieldset", "figcaption",
  "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table",
  "tbody", "td", "tfoot", "th", "thead", "tr", "ul"]);
// The words of a page read at most (a 2 MB file's words are far fewer; a generated page of a million cells is cut).
const WORDS_MOST = 400_000;

const children = (node) => node?.childNodes ?? [];
const textOf = (node) => {
  let text = "";
  for (const child of children(node)) text += child.nodeName === "#text" ? child.value : textOf(child);
  return text;
};
const find = (node, name) => {
  for (const child of children(node)) {
    if (child.nodeName === name) return child;
    const found = find(child, name);
    if (found) return found;
  }
  return null;
};

/**
 * The title of page `text`: its <title>'s words, white space folded, or "" for none. Read within its first HEAD_READ_MOST
 * characters (MF-5b's recheck, its sixth: a head held open over 2 MB was parsed whole for it), stopped where the head closes.
 */
export function titleOf(text) {
  const tree = guardedParse(String(text ?? "").slice(0, HEAD_READ_MOST), {}, { onPop: (element, stop) => element.tagName === "head" && element.namespaceURI === HTML && stop() }).document;
  const head = find(tree, "head");
  return textOf(find(head, "title")).replace(/\s+/g, " ").trim();
}

/** The lines of words a reader sees on page `text` (its body's, a line for each block), at most WORDS_MOST characters in all. */
export function wordsOf(text) {
  const body = find(guardedParse(String(text ?? "")).document, "body");
  const lines = [];
  let line = "";
  let length = 0;
  const end = () => {
    const words = line.replace(/\s+/g, " ").trim();
    if (words) lines.push(words);
    line = "";
  };
  const walk = (node) => {
    for (const child of children(node)) {
      if (length >= WORDS_MOST) return;
      if (child.nodeName === "#text") {
        line += child.value;
        length += child.value.length;
      } else if (child.nodeName === "#comment" || SILENT.has(child.nodeName)) continue;
      else if (BLOCKS.has(child.nodeName)) {
        end();
        walk(child);
        end();
      } else walk(child);
    }
  };
  walk(body);
  end();
  return lines;
}

/**
 * The view Gallery reads of page `text` (options: name, its file's name): { text (a page in the kit's shape, its title and
 * its words, a paragraph a line: what the search reads), title: { text, source } (its <title>, else its file's name with
 * no extension), headings: [] (a plain page's headings are no blocks of Gallery's) }.
 */
export function view(text, { name = "" } = {}) {
  const own = titleOf(text);
  const title = own || String(name).replace(/\.html?$/i, "");
  const paragraphs = wordsOf(text).map((line) => `<p>${escapeText(line)}</p>`).join("\n");
  const page = `<main class="doc-page"><header class="doc-header"><h1 class="doc-title">${escapeText(title)}</h1></header>\n${paragraphs}\n</main>`;
  return { text: page, title: { text: title, source: own ? "title" : "name" }, headings: [] };
}

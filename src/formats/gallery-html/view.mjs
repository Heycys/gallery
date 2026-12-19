import { headOf } from "./index.mjs";

// What a folder's search and its links read of a Gallery HTML document (2a; src/formats/registry.mjs loads it as the format's
// module): its text as it is (the page's own view, its natural HTML made the kit's, is the edit engine's: src/editor/formats.mjs
// htmlFormat; the lines a search reads of a page are the same either way), its title (its big title's words, else <title>'s),
// and its headings (each h2–h4 with its id, a link's #anchor's target). Pure.

const TAGS = /<[^>]*>/g;
const words = (html) => html.replace(TAGS, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** The view of `text`: { text (the file's own), title: { text, source }, headings: [{ level, text, id }] }. */
export function view(text) {
  const source = String(text ?? "");
  const h1 = /<h1\b[^>]*class="[^"]*\bdoc-title\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(source)?.[1];
  const title = h1 !== undefined ? words(h1) : headOf(source).title ?? "";
  const headings = [];
  for (const match of source.matchAll(/<h([2-4])\b([^>]*)>([\s\S]*?)<\/h\1>/gi)) {
    const id = /\b(?:data-block-id|id)\s*=\s*"([^"]*)"/i.exec(match[2])?.[1] ?? null;
    headings.push({ level: Number(match[1]), text: words(match[3]), id });
  }
  return { text: source, title: { text: title, source: h1 !== undefined ? "heading" : "title" }, headings };
}

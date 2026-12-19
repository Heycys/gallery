import { decoded, pageAddress } from "./page-address.mjs";

// What a link in a cell of a document's table names (the rows' links a block reads: context.rows(), context.table() and
// context.workspace.query("table"), src/render/kit/runtime/table-reading.js and ./file-table.mjs, the one reading of both).
// 5a-H (7th): a document of 0.5.0 links another file of its folder by its path relative to its own (计划.html,
// ./子/计划.html, ../x.md), which the old reading (an old workspace's ../<slug>/doc.html alone) did not take.

// The files a folder shows as documents (Gallery documents and plain pages, Markdown, tables and records): a link to one of
// them is a link to a document; one to a picture, an attachment or a folder is none.
const DOCUMENT_FILE = /\.(?:html?|md|markdown|csv|tsv|jsonl)$/i;
// A link with a scheme (https:, mailto:, file:, a drive's C:) or from a root (/…, //host, \…): never a file of the folder by its path.
const NOT_RELATIVE = /^(?:[a-z][a-z0-9+.-]*:|[/\\])/i;

/**
 * What link `href` names, or null: a block of the document itself (#<block id>, `own` its id; null where it has none), a
 * document by its address as the old workspaces wrote one (../<slug>/doc.html, #<block id> after it or not, or an address of
 * this computer's Gallery: ./page-address.mjs pageAddress), { slug, block }; a file of the folder by its path relative to
 * the document's own folder (计划.html, ./子/计划.html, ../x.md, #<block id> after it or not), { slug: null, path, block },
 * `path` as written, decoded, "/" between its parts, its leading ./ taken off (the page knows no file's id: what opens it
 * resolves the path, as a click on it does). A website, mailto:, a picture or a folder is null.
 */
export function documentLink(href, own = null) {
  const text = String(href ?? "").trim();
  if (!text) return null;
  if (text.startsWith("#")) return text.length > 1 && own ? { slug: own, block: decoded(text.slice(1)) } : null;
  const place = pageAddress(text);
  if (place) return { slug: place.slug, block: place.block ?? null };
  if (NOT_RELATIVE.test(text)) return null;
  const hash = text.indexOf("#");
  const query = text.indexOf("?");
  const end = [hash, query].filter((at) => at >= 0).reduce((first, at) => Math.min(first, at), text.length);
  const file = decoded(text.slice(0, end)).replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
  if (!file || file.endsWith("/") || !DOCUMENT_FILE.test(file)) return null;
  const block = hash >= 0 && hash < text.length - 1 ? decoded(text.slice(hash + 1)) : null;
  return { slug: null, path: file, block };
}

/** A row's link as a block reads it: { slug, title, block }, and `path` for a file named by its path (documentLink). */
export const rowLink = (link, title) => ({ slug: link.slug, title, block: link.block ?? null, ...(link.path ? { path: link.path } : {}) });

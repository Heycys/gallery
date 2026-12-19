// The pages a server made lately, kept to be served again (docs/render.md, "Live preview"; since 2026-12-12 a local
// folder's Markdown pages: src/server/folder-runtime.mjs editorPage). A page is made from its document's text and from
// nothing else but what its key says (the caller's: the stamps of the editor's modules and of the kit's files,
// ./stamps.mjs; the catalog's stamp; what the server keeps of the document and of the folder, and a count of the
// folder's news, so that a file of it written again, a picture among them, makes every page kept of it made again),
// so the same text under the same key is the same page, byte for byte. A page kept is found by its key and its whole
// text (the text compared, not only its hash: what the page shows is what the file says). Making a large one costs
// seconds (a Markdown page of 700 KB: its marks, the render's chain, the trusted page's checks), and it was asked again
// and again for an unchanged file: the workbench mounting a document's frame twice, opening it again, a page reloading.
// forget(slug) drops a document's pages, clear() all of them.
//
// What is kept is limited by the bytes it holds, not by how many pages there are (MF-15: twenty pages of 2 MB are some 100 MB, twenty of 5 KB
// are none): KEPT_BYTES in all, the page or text of an entry counted as the UTF-8 bytes it holds
// (`bytesOf`), and KEPT_PAGES at most besides, so that a great many tiny pages do not pile up either.
// The one used longest ago goes first; a page that is itself more than KEPT_BYTES / 2 is not kept
// (it would put out all the others to be served again once), and what was kept under its name goes.

/** The most pages kept, the oldest used dropped first. */
export const KEPT_PAGES = 200;
/** The most bytes the pages and texts kept hold in all (their UTF-8 bytes: V8's own strings are one or two bytes a character). */
export const KEPT_BYTES = 64 * 1024 * 1024;

/** The bytes a string holds as UTF-8, a page object as the HTML in it (`html`), anything else none. */
export function bytesOf(value) {
  if (typeof value === "string") return Buffer.byteLength(value);
  if (value && typeof value.html === "string") return Buffer.byteLength(value.html);
  return 0;
}

export function createPageCache({ max = KEPT_PAGES, maxBytes = KEPT_BYTES } = {}) {
  const pages = new Map(); // `${slug} ${key}` -> { slug, text, page, bytes }
  let held = 0;
  const drop = (name) => {
    const kept = pages.get(name);
    if (!kept) return;
    held -= kept.bytes;
    pages.delete(name);
  };
  return {
    /** The page kept for this slug, key and text, or null. */
    get(slug, key, text) {
      const name = `${slug} ${key}`;
      const kept = pages.get(name);
      if (!kept || kept.text !== text) return null;
      pages.delete(name); // now the one used last
      pages.set(name, kept);
      return kept.page;
    },
    set(slug, key, text, page) {
      const name = `${slug} ${key}`;
      drop(name);
      const bytes = bytesOf(text) + bytesOf(page);
      if (bytes > maxBytes / 2) return; // more than a share of it: kept never
      pages.set(name, { slug, text, page, bytes });
      held += bytes;
      while ((pages.size > max || held > maxBytes) && pages.size > 1) drop(pages.keys().next().value);
    },
    /** Drop every page kept. */
    clear() {
      pages.clear();
      held = 0;
    },
    /** Drop every page of this report. */
    forget(slug) {
      for (const [name, kept] of [...pages]) if (kept.slug === slug) drop(name);
    },
    get size() {
      return pages.size;
    },
    /** The bytes the pages kept hold (`bytesOf` of each text and page). */
    get bytes() {
      return held;
    },
  };
}

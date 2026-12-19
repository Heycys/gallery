import { newAtom } from "../core.mjs";

// What a Markdown page's "/" 子页面 puts where it was (S4b of the subpages' plan; docs/folders.md "Subpages", "Made in a page"): the
// link to the subpage the server made, as its answer's `ref` says the folder writes one (src/server/subpage-link.mjs). A Markdown
// link (`ref.href`) is a plain <a href>, the title its words, which the Markdown writer writes [title](address) (words.mjs linkTo); a
// vault's wikilink (`ref.wiki`) a chip whose source is the view's very atom (`ref.atom`, the server's markup: render.mjs draws the
// file's [[inside]] so), shown as the view shows one (its class, kind and inside, which the kit draws in the vault's link look and
// folder-links.mjs follows), its words the inside; written [[inside]] (words.mjs newAtom). Null for an answer of neither.

/** The node of `ref` (the answer of POST folder/new with `under` and `title`), its words `title`, made in `doc`; or null. */
export function subpageNode(doc, ref, title) {
  if (typeof ref?.href === "string" && ref.href) {
    const link = doc.createElement("a");
    link.setAttribute("href", ref.href);
    link.textContent = title;
    return link;
  }
  if (typeof ref?.wiki !== "string" || !ref.wiki || typeof ref.atom !== "string") return null;
  const chip = newAtom(doc, ref.atom, [doc.createTextNode(ref.wiki)]);
  chip.className = "doc-md-atom";
  chip.setAttribute("data-md-kind", "wikilink");
  chip.setAttribute("data-md-href", ref.wiki);
  return chip;
}

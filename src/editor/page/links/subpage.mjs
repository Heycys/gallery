import { escapeAttribute, escapeText } from "../../../shared/escape.mjs";
import { newAtom, newMention } from "../core.mjs";
import { pageChip } from "./views.mjs";

// What goes into the text for a link the folder wrote the way of (docs/folders.md "Subpages", "Made in a page"; "Links, peeks and
// backlinks"): the answer of the link menu's GET link-for (0.5.2: "@" and "[[", at-menu/) and of POST folder/new's `ref` (a Markdown
// page's "/" 子页面, S4b of the subpages' plan), as src/server/subpage-link.mjs and src/server/folder-link-menu.mjs say the folder writes
// one. Four answers:
//   { chip: { href, target? } }        a page block (links/views.mjs pageChip): its address, a block's after "#", its Native ID
//   { mention: { href, words } }       a Markdown page's page block, [words](href)<!-- gallery:mention -->: a chip of no Native ID
//                                      or icon, its words escaped whole in its source (markdownMention)
//   { link: { href, words } } (or the subpage's `ref` { href }, its words the title)
//                                      a plain <a href>, the words its words, which the Markdown writer writes [words](href)
//   { wiki: { inside, … }, atom }      a vault's wikilink or embed: a chip whose source is the view's very atom (`atom`, the server's
//                                      markup: render.mjs draws [[inside]] so), shown as the view shows it (its class, kind, address,
//                                      words, an embed's picture), which the kit draws in the vault's look and folder-links.mjs follows;
//                                      written as its source (words.mjs newAtom)
// Null for an answer of none of these.

// The atom's own element, read from the server's markup (inert: a template's), or null for no wikilink or embed of the view's.
function atomOf(doc, atom) {
  if (typeof atom !== "string" || !atom) return null;
  const template = doc.createElement("template");
  template.innerHTML = atom;
  const span = template.content.firstElementChild;
  if (template.content.childElementCount !== 1 || span?.localName !== "span" || !span.classList.contains("doc-md-atom")) return null;
  const kind = span.getAttribute("data-md-kind");
  return kind === "wikilink" || kind === "embed" ? span : null;
}

/**
 * A Markdown page's page block of `href`, `words` its words, its source escaped whole: the view reads a ">" of its words back as
 * &gt;, which the writer's check compares with the source, so a page block made as a Gallery document's (core.mjs newMention,
 * whose source leaves ">" as typed) is held there ("周报 > 计划", a heading's words). Shown as the view shows it, no icon.
 */
export function markdownMention(doc, href, words) {
  const source = `<a class="doc-link-mention" href="${escapeAttribute(href)}"><span class="doc-link-mention-icon"></span>${escapeText(words)}</a>`;
  const template = doc.createElement("template");
  template.innerHTML = source;
  const shown = template.content.firstElementChild;
  const chip = newAtom(doc, source, [...shown.childNodes].map((child) => doc.importNode(child, true)), "a");
  for (const { name, value } of [...shown.attributes]) chip.setAttribute(name, value);
  return chip;
}

/**
 * The node of `answer` (above), made in `doc`; `page`: the document of the list it leads to, where it is one (links/pages.mjs readPages:
 * its icon, which a page block shows), `title`: the words of a `ref` of POST folder/new. Null for none.
 */
export function linkNode(doc, answer, { page = null, title = "" } = {}) {
  const chip = answer?.chip ?? answer?.mention;
  if (chip && typeof chip.href === "string" && chip.href) {
    const [address, block = ""] = chip.href.split(/#(.*)/s);
    const words = typeof chip.words === "string" && chip.words.trim() ? chip.words : page?.title || title;
    if (!words) return null;
    const target = answer.chip && typeof chip.target === "string" ? chip.target : null;
    if (answer.mention) return markdownMention(doc, chip.href, words);
    // A block of this page (#<block id>, no page of the list to say whose): the address as it is.
    if (!address && !page) return newMention(doc, { href: chip.href, title: words, target });
    return pageChip({ slug: page?.slug ?? null, icon: answer.chip ? page?.icon ?? null : null, title: words, href: address || null, block: block || null, target });
  }
  const link = answer?.link ?? (typeof answer?.href === "string" ? { href: answer.href, words: title } : null);
  if (link && typeof link.href === "string" && link.href) {
    const words = typeof link.words === "string" && link.words ? link.words : title;
    if (!words) return null;
    const node = doc.createElement("a");
    node.setAttribute("href", link.href);
    node.textContent = words;
    return node;
  }
  const span = atomOf(doc, answer?.atom);
  if (!span) return null;
  const chipNode = newAtom(doc, answer.atom, [...span.childNodes].map((child) => doc.importNode(child, true)));
  for (const { name, value } of [...span.attributes]) if (name !== "contenteditable" && name !== "data-ge-atom") chipNode.setAttribute(name, value);
  return chipNode;
}

/** The node of `ref` (the answer of POST folder/new with `under` and `title`: { href } or { wiki, atom }), its words `title`, made in `doc`; or null. */
export function subpageNode(doc, ref, title) {
  if (typeof ref?.href === "string" && ref.href) return linkNode(doc, { link: { href: ref.href, words: title } });
  if (typeof ref?.wiki !== "string" || !ref.wiki) return null;
  return linkNode(doc, { wiki: { inside: ref.wiki }, atom: ref.atom });
}

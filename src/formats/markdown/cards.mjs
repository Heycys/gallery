import { escapeAttribute, escapeText } from "../../shared/escape.mjs";
import { MARKDOWN_REFS } from "../../shared/document-refs.mjs";
import { FILE_SANDBOX, WEB_SANDBOX } from "../../shared/web-links.mjs";
import { bookmarkTakes, embedTakes, fileTakes, noteOf, webPage } from "../../shared/markdown-cards.mjs";

// A Markdown page's file, bookmark, embed and page block (052-md-links, 0.5.2's notes 6.5; docs/folders.md "Files, bookmarks,
// embeds and page blocks"): a link as any other Markdown reader shows and follows it, an HTML comment right after it (on its line,
// nothing between them) saying what Gallery shows of it:
//   [报告.pdf](附件/报告.pdf)<!-- gallery:file -->                 a file block (a file of the folder by a path from the .md)
//   [标题](https://example.com "网页的说明")<!-- gallery:bookmark -->  a bookmark (a web page; its description the link's title)
//   [演示](演示.html)<!-- gallery:embed -->                        an embed (a web page of https, an HTML or PDF file of the folder)
//   [其他页面](其他.md)<!-- gallery:mention -->                    a page block amid words (a document, #block, a web page)
// The first three a paragraph of that link and its comment alone (render.mjs cardOf), the fourth anywhere in words (render.mjs
// inlineRun). Each is the very markup the components write of one (src/editor/components/file/file.mjs, bookmark/file.mjs,
// embed/file.mjs; a page block core.mjs newMention): an embed's frame of the sandbox the embed block gives the same address
// (WEB_SANDBOX a web page's, FILE_SANDBOX an HTML file's, none a PDF's, as embed/file.mjs), never another, an address the embed
// block takes alone (an https page, an HTML or PDF file of the folder by the relative rule: document-refs.mjs MARKDOWN_REFS); what
// a link has no words for (a caption, a file's size, a bookmark's icon and cover: the profile's cardParts) none of it. One whose
// link the block does not take (another address, a name a file block cannot have, words of a format) stays the link it is, its
// comment the hidden atom any comment is.

// The rules of what each takes (src/shared/markdown-cards.mjs, which 转换为 › Markdown shares).
export { CARD_KINDS, bookmarkTakes, cardNote, embedTakes, fileTakes, mentionTakes, noteOf } from "../../shared/markdown-cards.mjs";

// The frame's attributes the embed block gives `src` (embed/file.mjs write), [name, value] each: a web page's sandbox, an HTML
// file's, a PDF's none. A PDF by the address as written, as the block tells one (`.pdf` its very end): one with a query or a
// fragment after it (a.pdf#page=2) takes an HTML file's sandbox there, so here too (the review of 052-md-links: never wider).
function frameList(src) {
  if (!MARKDOWN_REFS.file(src, "embed")) return [["sandbox", WEB_SANDBOX], ["referrerpolicy", "strict-origin-when-cross-origin"], ["allowfullscreen", ""]];
  return /\.pdf$/i.test(src) ? [] : [["sandbox", FILE_SANDBOX]];
}
const frameAttributes = (src) => frameList(src).map(([name, value]) => (value ? ` ${name}="${value}"` : ` ${name}`)).join("");

/**
 * Whether parse5's `frame` (in `figure`, its parent) is an embed's frame as a Markdown page draws one (cardMarkup): an <iframe>
 * right in a figure.doc-embed, its address one the embed block takes, its attributes those the embed block gives that address
 * and no other (src/transfer/convert/markdown-gallery.mjs writtenSound: what 转换为 › Gallery 文档 lets stand of a frame).
 */
export function ownFrame(frame, figure) {
  if (frame?.tagName !== "iframe" || figure?.tagName !== "figure" || !classes(figure).includes("doc-embed")) return false;
  const src = attr(frame, "src");
  if (typeof src !== "string" || !embedTakes(src)) return false;
  const want = [["class", "doc-embed-frame"], ["src", src], ...frameList(src), ["loading", "lazy"]].map(([name, value]) => `${name}=${value}`).sort();
  const have = (frame.attrs ?? []).map(({ name, value, namespace }) => (namespace ? "\u0000" : `${name}=${value}`)).sort();
  return want.length === have.length && want.every((each, at) => each === have[at]);
}

/**
 * A card's markup inside its figure (`attributes` the figure's own after its class: its block id), as the components write it:
 * `card` { kind: "file", href, name } | { kind: "bookmark", href, title, description } | { kind: "embed", src }.
 */
export function cardMarkup(card, attributes = "") {
  if (card.kind === "file") {
    return `<figure class="doc-file"${attributes}><a class="doc-file-link" href="${escapeAttribute(card.href)}" download="${escapeAttribute(card.name)}"><span class="doc-file-name">${escapeText(card.name)}</span></a><figcaption></figcaption></figure>`;
  }
  if (card.kind === "bookmark") {
    const about = card.description ? `<span class="doc-bookmark-description">${escapeText(card.description)}</span>` : "";
    return `<figure class="doc-bookmark"${attributes}><a class="doc-bookmark-card" href="${escapeAttribute(card.href)}" target="_blank" rel="noopener noreferrer"><span class="doc-bookmark-text"><span class="doc-bookmark-title">${escapeText(card.title)}</span>${about}<span class="doc-bookmark-url"><span class="doc-bookmark-href">${escapeText(card.href)}</span></span></span></a><figcaption></figcaption></figure>`;
  }
  const local = MARKDOWN_REFS.file(card.src, "embed");
  return `<figure class="doc-embed${local ? " doc-embed--file" : ""}"${attributes}><iframe class="doc-embed-frame" src="${escapeAttribute(card.src)}"${frameAttributes(card.src)} loading="lazy"></iframe><figcaption></figcaption></figure>`;
}

/** A page block as the page writes one of no icon (core.mjs newMention): its address and its title. */
export const mentionMarkup = (href, title) => `<a class="doc-link-mention" href="${escapeAttribute(href)}"><span class="doc-link-mention-icon"></span>${escapeText(title)}</a>`;

// ---------- read of the engine's result (parse5's nodes) ----------

const attr = (node, name) => node?.attrs?.find((entry) => entry.name === name)?.value;
const classes = (node) => (attr(node, "class") ?? "").split(/\s+/).filter(Boolean);
const elementsOf = (node) => (node?.childNodes ?? []).filter((child) => child.tagName);
const textOf = (node) => (node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(textOf).join(""));
const childOf = (node, tag, name) => elementsOf(node).find((child) => child.tagName === tag && (!name || classes(child).includes(name))) ?? null;
// A reference as the file has it: what a served page shows (data-ge-href, data-ge-src: render/media-ref.mjs) where it says one.
const written = (node, name) => attr(node, `data-ge-${name}`) ?? attr(node, name) ?? "";

/** The kind of card a figure of the engine's result is ("file", "bookmark", "embed"), or null. */
export function cardKind(figure) {
  if (figure?.tagName !== "figure") return null;
  const kinds = classes(figure);
  return kinds.includes("doc-file") ? "file" : kinds.includes("doc-bookmark") ? "bookmark" : kinds.includes("doc-embed") ? "embed" : null;
}

/**
 * What a card of the engine's result (a figure: cardKind) is: { kind, href, name } | { kind, href, title, description } |
 * { kind, src }, each with `caption` (its figcaption, the parse5 node, or null) and `extra` (whether it shows what its link has
 * no words for: a file's size, a bookmark's icon or cover, an embed's height or width); null for one left empty or of an address
 * or words a Markdown page's card cannot hold.
 */
export function cardRead(figure) {
  const kind = cardKind(figure);
  if (!kind) return null;
  const caption = childOf(figure, "figcaption");
  if (kind === "file") {
    const link = childOf(figure, "a", "doc-file-link");
    const name = link ? textOf(childOf(link, "span", "doc-file-name") ?? { nodeName: "#text", value: "" }) : "";
    const href = link ? written(link, "href") : "";
    if (!link || !fileTakes(href, name)) return null;
    return { kind, href, name, caption, extra: Boolean(childOf(link, "span", "doc-file-size")) };
  }
  if (kind === "bookmark") {
    const card = childOf(figure, "a", "doc-bookmark-card");
    const text = card && childOf(card, "span", "doc-bookmark-text");
    const title = text ? textOf(childOf(text, "span", "doc-bookmark-title") ?? { nodeName: "#text", value: "" }).trim() : "";
    const about = text && childOf(text, "span", "doc-bookmark-description");
    const description = about ? textOf(about).trim() || null : null;
    const href = card ? attr(card, "href") ?? "" : "";
    if (!card || !bookmarkTakes(href, title, description)) return null;
    const url = childOf(text, "span", "doc-bookmark-url");
    return { kind, href, title, description, caption, extra: Boolean(childOf(card, "span", "doc-bookmark-cover") || (url && childOf(url, "img"))) };
  }
  const frame = childOf(figure, "iframe", "doc-embed-frame");
  const src = frame ? written(frame, "src") : "";
  if (!frame || !embedTakes(src)) return null;
  return { kind, src, caption, extra: attr(figure, "style") !== undefined };
}

// ---------- written ----------

// A link's words as Markdown writes them (escape.mjs escapeWords at tier 1 does so: `[`, `]`, `*`… escaped), passed in.
/**
 * A card's line (`card` as cardRead gives it; `words(text)` its words escaped for a link's, `destination(url)` its address
 * written, escape.mjs): its link and its comment. A file's words are its name, a bookmark's its title (its description the link's
 * title), an embed's its address's file name or the address (an embed has no title of its own; the file's link shows them in
 * another reader). `label`: the words the file's link had (as written), kept where they still say the same (blocks.mjs cardLabel).
 */
export function cardLine(card, { words, destination, label = null }) {
  if (card.kind === "file") return `[${label ?? words(card.name)}](${destination(card.href)})${noteOf("file")}`;
  if (card.kind === "bookmark") {
    const title = card.description ? ` "${card.description.replace(/[\r\n]+/g, " ").replace(/["\\]/g, (ch) => `\\${ch}`)}"` : "";
    return `[${label ?? words(card.title)}](${destination(card.href)}${title})${noteOf("bookmark")}`;
  }
  return `[${label ?? words(decodeName(card.src))}](${destination(card.src)})${noteOf("embed")}`;
}

// The words an embed's link shows of its address: a file's name (its last part, its escapes read), a web page's address.
function decodeName(src) {
  if (webPage(src)) return src;
  const last = src.replace(/[?#].*$/s, "").split("/").pop() || src;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

import { MARKDOWN_REFS } from "./document-refs.mjs";

// What a Markdown file's link says Gallery shows of it (052-md-links, 0.5.2's notes 6.5; docs/folders.md "Files, bookmarks, embeds
// and page blocks"): an HTML comment right after the link, on its line, nothing between them:
//   [报告.pdf](附件/报告.pdf)<!-- gallery:file -->                 a file block (a file of the folder by a path from the .md)
//   [标题](https://example.com "网页的说明")<!-- gallery:bookmark -->  a bookmark (a web page; its description the link's title)
//   [演示](演示.html)<!-- gallery:embed -->                        an embed (a web page of https, an HTML or PDF file of the folder)
//   [其他页面](其他.md)<!-- gallery:mention -->                    a page block amid words (a document, #block, a web page)
// The rules of what each takes, here for the Markdown page (src/formats/markdown/cards.mjs, which draws and writes them) and
// for 转换为 › Markdown (src/editor/page/clipboard/own/writers.mjs, src/transfer/markdown.mjs: what it writes so, read back as
// the block it was). An address the components' own blocks take alone (src/editor/components/file/file.mjs plainName,
// bookmark/file.mjs webAddress, embed/file.mjs webPage), a file of the folder by the relative rule (document-refs.mjs
// MARKDOWN_REFS: no scheme, no hidden part or secret, nothing out of the folder's root).

// The comment's kinds, by the word after `gallery:`.
export const CARD_KINDS = ["file", "bookmark", "embed", "mention"];
const NOTE = /^<!--\s*gallery:(file|bookmark|embed|mention)\s*-->$/;

/** The kind an HTML comment of the file says (`<!-- gallery:file -->`: "file"), or null. */
export const cardNote = (value) => NOTE.exec(String(value ?? "").trim())?.[1] ?? null;
/** The comment written after a card's link. */
export const noteOf = (kind) => `<!-- gallery:${kind} -->`;

const plainName = (value) => typeof value === "string" && value.trim() !== "" && value.length <= 120 && !/[\u0000-\u001f<>:"/\\|?*]/.test(value);
const plain = (value, max) => typeof value === "string" && value.length <= max && !/[\u0000-\u001f]/.test(value);
const WEB_ADDRESS = /^https?:\/\/[^\s"<>]+$/;
const webAddress = (value) => typeof value === "string" && value.length <= 2000 && WEB_ADDRESS.test(value);
/** Whether `value` is a web page an embed shows (https alone, as embed/file.mjs webPage). */
export const webPage = (value) => typeof value === "string" && value.length <= 2000 && /^https:\/\/[^\s"<>]+$/.test(value);

/** Whether a file block may name `href` by `name` on a Markdown page: a file of the folder, a name a file is kept by. */
export const fileTakes = (href, name) => MARKDOWN_REFS.file(href, "file") && plainName(name);
/** Whether a bookmark may be of `href`, `title` and `description` (null for none) on a Markdown page. */
export const bookmarkTakes = (href, title, description = null) => webAddress(href) && plain(title, 300) && title.trim() !== "" && (description === null || (plain(description, 600) && description.trim() !== ""));
/** Whether an embed may show `src` on a Markdown page: an https page, or an HTML or PDF file of the folder. */
export const embedTakes = (src) => webPage(src) || MARKDOWN_REFS.file(src, "embed");
/**
 * Whether a Markdown page takes a card of `note` (file, bookmark, embed) at `href`, its link's words `words` (a file's name, a
 * bookmark's title) and `about` (a bookmark's description, or null).
 */
export function cardTakes(note, href, words, about = null) {
  if (note === "file") return fileTakes(href, words);
  if (note === "bookmark") return bookmarkTakes(href, words, about);
  return note === "embed" && embedTakes(href);
}
/** Whether a page block may lead to `href` on a Markdown page (a document by a path from the folder, #block, a web page). */
export const mentionTakes = (href) => typeof href === "string" && MARKDOWN_REFS.mention(href, null);

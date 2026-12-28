import { t } from "../../../shared/i18n/index.mjs";
import { wholeTag } from "../../../shared/obsidian-tags.mjs";
import { wikiSource } from "../../../shared/wikilinks.mjs";

// What a local folder's Markdown view shows of the file's own HTML (src/shared/components/markdown.mjs; docs/folders.md
// "The page"): an HTML block's words are edited where
// they show, each text's words (span.doc-md-words, src/formats/markdown/sanitize.mjs) a text block of the block (a
// part, as a card's field is), plain words alone (its tags, attributes and pictures the file's, no one's to change on
// the page), never split or joined, written back into the range the text has in the file (src/formats/markdown/put.mjs).
// The block itself is a unit of a class of its own (doc-md-raw): moved and deleted whole.
// A wikilink or an embed the page makes (the "@" and "[[" menu, the "/" menu's 子页面 in a vault: src/server/subpage-link.mjs
// wikiAtom), which a commit writes anew (source/checks.mjs knownIn; the Markdown writer: words.mjs newAtom, by its hash): the view's
// very markup of one, no attribute but those, its address (data-md-href, escaped as the view escapes an attribute: & and ") and its
// words (escaped as the view escapes them: & and <) ones a wikilink of them reads back as (src/shared/wikilinks.mjs wikiSource: no
// bracket or line break, no bar in the address, no spaces at either end). An embed of a picture (`![[图.png|说明|60]]` amid words) is
// its picture: an <img> of the view's attributes alone, its address a path (a file of the vault: no scheme, nothing of the web, as
// the view would show one of http too; the commit's check is any document's, so no <img> it lets in reaches out).
const unescaped = (text) => text.replace(/&(amp|quot|lt);/g, (_, name) => ({ amp: "&", quot: '"', lt: "<" })[name]);
const WIKI_WORDS = /^<span class="doc-md-atom" data-md-kind="(wikilink|embed)" data-md="[0-9a-f]{8}" data-md-href="((?:[^"&]|&amp;|&quot;)+)">((?:[^<&]|&amp;|&lt;)+)<\/span>$/u;
const WIKILINK = { test: (html) => { const found = WIKI_WORDS.exec(html); return Boolean(found) && wikiSource({ href: unescaped(found[2]), words: unescaped(found[3]), embed: found[1] === "embed" }) !== null; } };
const WIKI_PICTURE = /^<span class="doc-md-atom" data-md-kind="embed" data-md="[0-9a-f]{8}"><img src="((?:[^"&]|&amp;|&quot;)+)" alt="(?:[^"&]|&amp;|&quot;)*"(?: width="([1-9]\d{0,4})"(?: height="([1-9]\d{0,4})" style="--doc-image-ratio: \2 \/ \3")?)? data-md-wiki=""><\/span>$/u;
// (As src/formats/markdown/sanitize.mjs safeSrc reads an address: its controls and spaces taken out first.)
const CONTROLS = /[\u0000-\u0020\u007f]/g;
const EMBED = { test: (html) => {
  const found = WIKI_PICTURE.exec(html);
  if (!found) return false;
  const src = unescaped(found[1]);
  const plain = src.replace(CONTROLS, "");
  return !/^[a-z][a-z0-9+.-]*:/i.test(plain) && !/^[\\/]{2}/.test(plain) && wikiSource({ href: src, embed: true }) !== null;
} };

// A vault's #tag as the view draws one (src/formats/markdown/render.mjs: its words its source, data-md their hash), which a
// commit may write though the file holds it no more (source/checks.mjs `knownIn`, registry.mjs MADE_ATOMS): one the page still
// shows where the file read the words next to it otherwise (a letter typed right after it, `#abcx`; the space before it deleted,
// `x#def`; its paragraph joined to the one before) while the reader typed on, or one of another note's pasted. Strictly so: no
// attribute but those, its words one tag whole (no character a tag stops at, `<` `&` `"` among them); the Markdown writer
// writes it as those words where data-md is their hash, and refuses it otherwise (words.mjs newAtom).
const TAG = /^<span class="doc-md-atom" data-md-kind="tag" data-md="[0-9a-f]{8}">([^<>&"']+)<\/span>$/u;
const TAG_ATOM = { test: (html) => { const found = TAG.exec(html); return Boolean(found) && wholeTag(found[1]); } };
// A link the file writes in HTML amid words (`<a href="b.md">乙</a>`, an atom of the view's), put back by an undo where the file holds it
// no more (its words cleared or typed over, and Ctrl+Z after the save): the view's very markup of one, no attribute but its address
// (no scheme that runs), its words plain; the Markdown writer writes it where that is its source by its hash (words.mjs newAtom).
const HTML_LINK = /^<span class="doc-md-atom" data-md-kind="html" data-md="[0-9a-f]{8}"><a href="((?:[^"&<>]|&amp;|&quot;)+)">(?:[^<&]|&amp;|&lt;)+<\/a><\/span>$/u;
const LINK_ATOM = { test: (html) => { const found = HTML_LINK.exec(html); return Boolean(found) && !/^(?:javascript|vbscript|data):/i.test(unescaped(found[1]).replace(CONTROLS, "")); } };
export default {
  name: "markdown",
  atoms: [WIKILINK, EMBED, TAG_ATOM, LINK_ATOM],
  // Under the pointer (hints/): an HTML block's tags and pictures, and a block the page cannot draw (a closing tag
  // alone), say so (the user's words: 这段在 Gallery 里改不了);
  // before the code block's hint (40), which a read-only block's <pre> would take.
  readOnly: [
    { rank: 15, at: ".doc-md-raw:has(.doc-md-words)", says: t("这段 HTML 里的文字可以直接改，标签、属性和图片在 Gallery 里改不了。") },
    { rank: 16, at: ".doc-md-raw", says: t("这段在 Gallery 里改不了，可以整块移动或删除。") },
    // The front matter's property table (front-bar/): a small editor of its own, its cells typed in (plaintext-only: no host
    // of the editor's), what only shows saying why itself (its data-tip); nothing of the hints' (stage P2f).
    { rank: 1, at: ".doc-md-front, .doc-md-first", says: null },
  ],
  hosts: {
    mdWords: { name: t("HTML 里的文字"), caps: () => ["plain"], textFilters: false, keepsSpaces: true, parts: [["markdown", "words"]] },
  },
};

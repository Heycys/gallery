import { t } from "../../../shared/i18n/index.mjs";
import { wholeTag } from "../../../shared/obsidian-tags.mjs";

// What a local folder's Markdown view shows of the file's own HTML (src/shared/components/markdown.mjs; docs/folders.md
// "The page"): an HTML block's words are edited where
// they show, each text's words (span.doc-md-words, src/formats/markdown/sanitize.mjs) a text block of the block (a
// part, as a card's field is), plain words alone (its tags, attributes and pictures the file's, no one's to change on
// the page), never split or joined, written back into the range the text has in the file (src/formats/markdown/put.mjs).
// The block itself is a unit of a class of its own (doc-md-raw): moved and deleted whole.
// A wikilink the page makes (the "/" menu's 子页面 in a vault: src/server/subpage-link.mjs wikiAtom), which a commit writes anew
// (source/checks.mjs knownIn; the Markdown writer: words.mjs newAtom): its inside its words, a name or a path of no # ^ | or bracket.
const WIKILINK = /^<span class="doc-md-atom" data-md-kind="wikilink" data-md="[0-9a-f]{8}" data-md-href="((?:[^"<>&#^|[\]\n\r]|&amp;)+)">\1<\/span>$/u;

// A vault's #tag as the view draws one (src/formats/markdown/render.mjs: its words its source, data-md their hash), which a
// commit may write though the file holds it no more (source/checks.mjs `knownIn`, registry.mjs MADE_ATOMS): one the page still
// shows where the file read the words next to it otherwise (a letter typed right after it, `#abcx`; the space before it deleted,
// `x#def`; its paragraph joined to the one before) while the reader typed on, or one of another note's pasted. Strictly so: no
// attribute but those, its words one tag whole (no character a tag stops at, `<` `&` `"` among them); the Markdown writer
// writes it as those words where data-md is their hash, and refuses it otherwise (words.mjs newAtom).
const TAG = /^<span class="doc-md-atom" data-md-kind="tag" data-md="[0-9a-f]{8}">([^<>&"']+)<\/span>$/u;
const TAG_ATOM = { test: (html) => { const found = TAG.exec(html); return Boolean(found) && wholeTag(found[1]); } };
export default {
  name: "markdown",
  atoms: [WIKILINK, TAG_ATOM],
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

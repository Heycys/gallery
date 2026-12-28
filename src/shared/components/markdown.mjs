// What a local folder's Markdown shows of what the block editor cannot edit (docs/folders.md "The page";
// src/formats/markdown/render.mjs writes it into a .md's view, never into a file: a .md holds no HTML of Gallery's).
// Drawn by the kit's markdown.css. No block of its own here and no match: the read-only block is a unit of the
// editor's as any element of a class of its own is (a whole it moves and deletes), its preview kept from the editor
// (contenteditable=false); the atom is one of the page's own inline elements (page/own.mjs ownInline), kept whole.
//
//   div.doc-md-raw[data-md-kind][data-md]   a read-only block: an HTML block's safe preview in div.doc-md-html, any
//                                           other one's source in a pre; an HTML block past the sanitizer's bounds
//                                           (nested too deep, too costly: sanitize.mjs) an empty div.doc-md-limit, the
//                                           grey line the kit's stylesheet writes its words in; on a snapshot's page
//                                           (src/server/snapshot-page.mjs, docs/embed.md)
//                                           every HTML block that line, marked data-md-hidden, its words saying so
//   span.doc-md-atom[data-md-kind][data-md] a read-only atom amid words: what it is (a picture, a badge's picture in
//                                           its link, a footnote's reference, an inline element's safe preview), or its
//                                           source (data-md-raw); a wikilink names its target in
//                                           data-md-href (the page asks the folder's runtime where it leads), a
//                                           footnote's reference its footnote in data-md-fn (its label as the view
//                                           shows it where no script numbers it: footnote.mjs)
//   div.doc-md-front[data-md-kind][data-md][data-md-model] the front matter's bar under the big title: folded, its
//                                           properties on one line (span.doc-md-line of doc-md-pair: doc-md-k,
//                                           doc-md-v; doc-md-more, "+N", for what does not fit), a list's items as
//                                           tags (doc-md-tag), true and false as a box (doc-md-check); all of them in
//                                           dl.doc-md-props when opened with no script; the page's property table in
//                                           its place where the editor runs (src/editor/page/front-bar/: its own
//                                           classes, none of the file's); data-md-model its model as JSON
//                                           (src/shared/front-matter.mjs); data-md-empty a bar of no property to
//                                           show (the title alone, or nothing: noProperties), hidden
//   span.doc-md-comment                     in an HTML block's preview, a comment it opens with, on an Obsidian vault's page
//                                           (render.mjs, sanitize.mjs comments): its source, faint, as are a vault's
//                                           comments amid words (an atom of kind comment) and between blocks (a read-only
//                                           block of kind comment); hidden on any other page (the kit's obsidian.css)
//   .doc-md-look                            on an Obsidian vault's page, an element of its inline HTML kept for its look in a
//                                           preview (sanitize.mjs looks: <small> <big> <var> <samp> <tt> <abbr> <q> <cite>, a
//                                           <font color> as a span, any element given a style of its colour and fill alone),
//                                           drawn as Obsidian draws it (the kit's obsidian.css), kept as written by natural HTML
// data-md is the first 8 hex digits of the hash of the source it shows, data-md-kind the syntax it is (html,
// blockquote, footnoteDefinition…; for an atom html, link, image, footnote, wikilink, embed, comment, tag…; yaml or
// toml for the bar). An embed's picture is marked data-md-wiki: looked for as Obsidian looks for it.

// For the rule that every form is edited where it shows, the marks the
// view puts on the editor's own blocks, which the kit draws as each form's platform draws it:
//   blockquote[data-md-alert]               a GitHub alert (`> [!NOTE]`): a quote, its line, icon and name GitHub's
//   blockquote[data-md-callout]             a callout with a title, Obsidian's (`> [!tip]- 标题`; since 0.5.5 a plain folder's
//                                           file's too, drawn like GitHub's alerts there): a quote of its type, its title row
//                                           first in it (div.doc-md-callout-title, no block: its label,
//                                           span.doc-md-callout-label, the callout's own words, data-md-default on it the
//                                           name shown while it has none), its blocks after that row; data-md-fold its
//                                           sign ("-" folded, "+" open; none: it does not fold), data-md-folded on one
//                                           folded now (the view writes it for "-"; the reader's click on the kit's
//                                           button, runtime/callout.js, changes it on the page alone, never in the
//                                           file), data-md-meta what its brackets hold after a `|` (`[!note|wide]`)
// And of the user's feedback of 2026-12-06 (a task amid plain items was a read-only box among its words):
//   li[data-md-task]                        a task (GFM's `- [ ]`) in a list that is not all tasks (a list of tasks alone
//                                           is the editor's to-do list, ul.doc-todo), or in a numbered one: its box drawn
//                                           where its marker would be, as a to-do's is (todo.css), ticked
//                                           (data-checked) by a click as a to-do is
// And of the Obsidian alignment's S7 (2026-12-17):
//   li[data-md-task-char]                   a vault's done task of a status of Obsidian's (`- [/] x`, `[?]`, `[-]`, `[>]`: any one
//                                           character but a space, x or X), its character as the file writes it; ticked
//                                           (data-checked) as `[x]` is, drawn so; taken off with the tick by a click on its
//                                           box (page.mjs), put back with it by the click's undo (the file's box written
//                                           with it then: put.mjs)
// (A footnote's definition and the footnotes' area are a container of their own: footnote.mjs.)
export const ALERT = "data-md-alert";
export const ALERT_TYPES = ["note", "tip", "important", "warning", "caution"];
export const CALLOUT = "data-md-callout";
/**
 * An Obsidian callout's type as the view writes it (lower case, no space, no bracket, no `|`: what follows a `|` in its
 * brackets is its metadata, data-md-meta), "" for one of brackets of spaces alone (`[! ]`, Obsidian's empty type).
 */
export const CALLOUT_TYPE = /^[^\]\s"<>|]*$/;
/** The metadata of an Obsidian callout (`[!note|wide]`: data-md-meta, as the file writes it after the `|`). */
export const CALLOUT_META = "data-md-meta";
/** An Obsidian callout's fold sign as the file writes it ("-" or "+"; none: it does not fold). */
export const CALLOUT_FOLD = "data-md-fold";
/** On an Obsidian callout folded now: its title row alone shows (the view writes it for "-"; a reader's click changes it on the page alone). */
export const CALLOUT_FOLDED = "data-md-folded";
/** An Obsidian callout's title row (no block: its first child), its label (the callout's own words) and the kit's fold button in that row. */
export const CALLOUT_HEAD = "doc-md-callout-title";
export const CALLOUT_LABEL = "doc-md-callout-label";
export const CALLOUT_BUTTON = "doc-md-callout-fold";
/** An Obsidian callout's label, found from the callout (a quote marked data-md-callout). */
export const CALLOUT_LABEL_AT = `:scope > .${CALLOUT_HEAD} > .${CALLOUT_LABEL}`;
/**
 * The name an Obsidian callout of `type` shows while its title is empty (data-md-default), as Obsidian 1.14 derives it:
 * each `-` a space, all in small letters, the first character a capital (`bad-type-two` → "Bad type two", `NOTE-X` →
 * "Note x"; `_` stays: "Bad_type"); none for the empty type.
 */
export const calloutName = (type) => {
  const words = String(type ?? "").replace(/-/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/**
 * An Obsidian callout's brackets as written anew (a new or pasted one, one moved, a copy as Markdown, an export): `[!type]`,
 * its metadata after a `|` where it has some (a string, empty too); the empty type a space between them, `[! ]` (`[!]` is
 * no callout: render.mjs), but beside a `|` (`[!|wide]`).
 */
export const calloutBrackets = (type, meta) => {
  const has = typeof meta === "string";
  return `[!${type || (has ? "" : " ")}${has ? `|${meta}` : ""}]`;
};
/**
 * What a Markdown file outside a vault writes after the brackets of a callout whose title has no words: a space where the
 * brackets hold one of GitHub's five types alone (`[!NOTE] `), which with nothing after it is GitHub's alert, a callout of no
 * title row (src/formats/markdown/render.mjs ALERT_LINE); nothing for any other type, or where it has metadata or a fold sign.
 */
export const titleGap = (type, { meta, fold } = {}) => (ALERT_TYPES.includes(String(type).toLowerCase()) && typeof meta !== "string" && !fold ? " " : "");
/** The callout types Obsidian has (its help, "Callouts"), each with its aliases, in the order the block menu lists them. */
export const CALLOUT_TYPES = [
  ["note"], ["abstract", "summary", "tldr"], ["info"], ["todo"], ["tip", "hint", "important"], ["success", "check", "done"],
  ["question", "help", "faq"], ["warning", "caution", "attention"], ["failure", "fail", "missing"], ["danger", "error"], ["bug"], ["example"], ["quote", "cite"],
];
export const TASK = "data-md-task";
/**
 * On an inline formula of a Markdown page: the marks its file writes it with, but for `$…$` (`\(…\)`, `\( … \)`, `` $`…`$ ``, `$$…$$`), so that one edited
 * keeps them (src/formats/markdown/math-text.mjs formulaMarks, formulaSource).
 */
export const FORMULA_MARKS = "data-md-tex";
/** On a vault's done task of a status of Obsidian's (`- [/] x`: render.mjs): that character, as the file writes it. */
export const TASK_STATUS = "data-md-task-char";
/**
 * Whether `value` is a status of Obsidian's that GFM reads none of (src/formats/markdown/obsidian-tasks.mjs): one UTF-16 unit, no white
 * space, not x or X, no half of a pair (`[🔥]` is words), no control character and no U+FFFD: the parse reads a NUL as U+FFFD
 * and the HTML of the page reads one in an attribute so, so neither could be told from the other and written back as the
 * file has it (`- [\0] x` and `- [�] x` are words, as outside a vault).
 */
export const isTaskStatus = (value) => typeof value === "string" && value.length === 1 && !/[\sxX\u0000-\u001f\u007f\ud800-\udfff�]/.test(value);

// A highlight block of a Markdown file (md-highlight, the user's 2026-12-17: "Markdown 文档也支持高亮块，很常用"; docs/folders.md
// "The page"): a quote whose first line is `[!highlight]`, its background color after a `|` (`[!highlight|yellow]`), its
// emoji after it (`> [!highlight] 💡`), words after those its first block's (`> [!highlight] 💡 一行写完`; Gallery writes
// its blocks under that line, and keeps a file's one-line form). On a page of no Obsidian vault it is the editor's own highlight
// block (div.doc-panel, its icon div.doc-icon, its color doc-highlight-<color>); in a vault Obsidian's callout of type
// highlight, as Obsidian reads it. GitHub shows a quote of it, `[!highlight] 💡` its first words.
/** The type word of a highlight block's brackets, as Gallery writes it (one a file writes in other letters is kept so). */
export const HIGHLIGHT_TYPE = "highlight";
/** The background colors a highlight block may name after its `|` (the kit's doc-highlight-<color>), in the block menu's order. */
export const HIGHLIGHT_COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];
/**
 * A highlight block's first line as Gallery writes it, its quote's mark aside: `[!highlight]`, `|color` in the brackets
 * where it has one (a name of HIGHLIGHT_COLORS), a space and its emoji after them where it has one (`[!highlight|yellow] 💡`).
 */
export const highlightLine = (color = null, icon = null) => `[!${HIGHLIGHT_TYPE}${color ? `|${color}` : ""}]${icon ? ` ${icon}` : ""}`;
/**
 * A highlight block's first line read (its source, past its quote's mark), or null for a line that makes none: the type word
 * in any letters, what its brackets hold after a `|` (`meta`, as written; `color`, a name of HIGHLIGHT_COLORS in small
 * letters, or null), then the line's end or spaces and what follows them: its first word its icon where `isIcon` says it is
 * one (the caller's: one emoji, icon-value.mjs oneEmoji), and the words after it (or all of them, where it has no icon) its
 * first block's, on that line (`> [!highlight] 💡 一行写完的高亮`, as an Obsidian callout's title is written: the check of
 * md-highlight, the natural one-line form). Nothing right after the `]` (`[!highlight]-`, `[!highlight]x`): none. Offsets are
 * the line's: `typeAt`, `metaAt` (after the `|`), `close` (past the `]`), `iconAt` ([start, end), null with none), `wordsAt`
 * (where those words start, null with none).
 */
export function readHighlightLine(line, isIcon = () => true) {
  const found = /^\[!(highlight)(?:\|([^\]\r\n]*))?\]/i.exec(line);
  if (!found) return null;
  const close = found[0].length;
  const rest = line.slice(close).replace(/[\r\n]+$/, "");
  if (rest && !/^[ \t]/.test(rest)) return null;
  const first = rest.search(/\S/);
  const token = first < 0 ? null : /^\S+/.exec(rest.slice(first))[0];
  const icon = token !== null && isIcon(token) ? token : null;
  const iconAt = icon === null ? null : [close + first, close + first + icon.length];
  const after = icon === null ? first : rest.slice(first + icon.length).search(/\S/);
  const wordsAt = icon === null ? (first < 0 ? null : close + first) : after < 0 ? null : iconAt[1] + after;
  const meta = found[2] ?? null;
  const color = meta !== null && HIGHLIGHT_COLORS.includes(meta.trim().toLowerCase()) ? meta.trim().toLowerCase() : null;
  return { word: found[1], typeAt: [2, 2 + found[1].length], meta, metaAt: meta === null ? null : [3 + found[1].length, 3 + found[1].length + meta.length], color, close, icon, iconAt, wordsAt };
}

export const MARKDOWN_RAW = "doc-md-raw";
// The property table the page draws in an opened bar (src/editor/page/front-bar/, docs/folders.md "The properties"), no
// file's and no view's: its rows and cells, a row's grip, the steps of its nesting, a folded group's line and 收起, a
// list's × and the place to type a tag, a value's chip (锚点, 引用), the foot's + (添加属性) and − (删除最后一个属性) in
// doc-md-keys and 收起, a locked front matter's reason, and 添加属性 beside 添加图标 on a page with no property; under review (stage P2f) a value's words someone else added
// and those they took out (an empty mark CSS draws), and a row taken out's struck words.
const FRONT_TABLE = ["doc-md-table", "doc-md-row", "doc-md-cell", "doc-md-text", "doc-md-focus", "doc-md-grip", "doc-md-lead", "doc-md-step", "doc-md-sum", "doc-md-unfold", "doc-md-chip", "doc-md-tag-x", "doc-md-tag-input", "doc-md-foot", "doc-md-keys", "doc-md-add", "doc-md-less", "doc-md-fold", "doc-md-locked", "doc-md-first", "doc-md-ins", "doc-md-del", "doc-md-gone-words"];
export const MARKDOWN_ATOM = "doc-md-atom";
/**
 * A Markdown file's HTML comments as its view has them (render.mjs): one amid words (an atom), a block of them and, on an
 * Obsidian vault's page, one an HTML block's preview opens with; no copy as rich text and no Word file writes them
 * (src/transfer/rich/), as GitHub's page and Obsidian's reading view show none.
 */
export const MARKDOWN_COMMENT = `.${MARKDOWN_ATOM}[data-md-kind="comment"], .${MARKDOWN_RAW}[data-md-kind="comment"], .doc-md-html .doc-md-comment`;

export default {
  id: "markdown",
  // An HTML block's preview: its words edited where they show (stage P2e), each text's a span.doc-md-words, a text part.
  // None in the read-only blocks a conversion into a Gallery document writes (src/transfer/convert/markdown-gallery.mjs: its
  // source in data-md-src, moved or deleted whole), nor in a block the page shows as its source.
  match: "div.doc-md-raw",
  parts: {
    words: { at: ".doc-md-words", edit: "text", optional: true },
  },
  attrs: {
    "data-md-page": "the generated main of a Markdown view, where all six heading levels are editable; obsidian: of a vault's file, its callouts drawn as Obsidian draws them",
    "data-md": "the hash of the Markdown source a read-only block, atom or bar shows (its first 8 hex digits)",
    "data-md-kind": "the Markdown syntax a read-only block, atom or bar is",
    "data-md-raw": "an atom showing its Markdown source, which nothing else shows",
    "data-md-href": "a wikilink's target as the file writes it",
    [FORMULA_MARKS]: "an inline formula's marks as the file writes them, but for `$…$` (`\\(…\\)`, `$$…$$`)",
    "data-md-model": "the front matter's properties as a tree (JSON), the bar's model",
    "data-md-empty": "a bar of no property to show (a front matter of the title alone, or of nothing): not shown",
    "data-js": "a bar the page's script runs: opened, its property table (src/editor/page/front-bar/)",
    "data-open": "a bar opened",
    "data-shrink": "a pair of the folded line cut short to fit it",
    "data-clipped": "a list of the folded line wider than its room, faded out at its end",
    "data-on": "a box of true (doc-md-check)",
    "data-md-wiki": "an embed's picture, looked for as Obsidian looks for it",
    "data-md-hidden": "an HTML block of a snapshot's page, not drawn there: the grey line of doc-md-limit, its words saying so (src/server/snapshot-page.mjs)",
    [ALERT]: "a GitHub alert's type (note, tip, important, warning, caution) on its quote",
    [CALLOUT]: "an Obsidian callout's type on its quote",
    [CALLOUT_FOLD]: "an Obsidian callout's fold sign: - folded, + open",
    [CALLOUT_FOLDED]: "an Obsidian callout folded now: its title row alone shows (written for -; the reader's click changes it on the page alone)",
    [CALLOUT_META]: "an Obsidian callout's metadata, what its brackets hold after a | (`[!note|wide]`: wide), as the file writes it",
    "data-md-default": "on an Obsidian callout's label, and a fold's written `??? note`: the name it shows while its title is empty (its type in title case)",
    "data-md-src": "in a Gallery document converted from Markdown: the Markdown source a read-only block or atom stands for, written back as it is",
    "data-md-title": "on a Gallery document's title converted from Markdown: where it came from (front-matter, heading, file: its name)",
    "data-md-fn": "a footnote's reference: the identifier of its footnote (footnote.mjs data-md-footnote)",
    "data-gallery-properties": "on a script in a Gallery document's head: the document's properties (YAML, or TOML when its type is application/toml), the title staying the big title (docs/folders.md \"A Gallery document's properties\")",
    [TASK]: "a task (GFM's - [ ]) in a list that is not all tasks, or a numbered one: its box drawn where its marker would be (data-checked: ticked)",
    [TASK_STATUS]: "a vault's done task of a status of Obsidian's (`- [/] x`): that character, as the file writes it (a click on its box takes it off, its undo puts it back)",
  },
  classes: [MARKDOWN_RAW, "doc-md-html", "doc-md-limit", "doc-md-words", "doc-md-comment", "doc-md-look", MARKDOWN_ATOM, "doc-md-front", "doc-md-line", "doc-md-pair", "doc-md-k", "doc-md-v", "doc-md-tag", "doc-md-check", "doc-md-more", "doc-md-props", ...FRONT_TABLE],
};

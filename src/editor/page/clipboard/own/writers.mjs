import { escapeMarkup, escapeText } from "../../../../shared/escape.mjs";
import { iconMarkup, oneEmoji } from "../../../../shared/emoji/icon-value.mjs";
import { BLOCK_LEVEL } from "../../../../shared/html-tree.mjs";
import { fenceInfo } from "../../../../shared/code-fence.mjs";
import { HIGHLIGHT_COLORS, calloutBrackets, calloutName, highlightLine, isTaskStatus, titleGap } from "../../../../shared/components/markdown.mjs";
import { CALLOUT_WORD, calloutKindOf, isCalloutKind } from "../../../../shared/components/callout.mjs";
import { BLOCK_TYPES, TEXT_TYPES, clipboardOf, unitClipboard } from "../../../components/registry.mjs";
import { cardTakes, noteOf } from "../../../../shared/markdown-cards.mjs";

// The writers by `clipboard.kind`: how each kind of block is written out, one table for the two that
// write. A block that says no kind is a paragraph.
//
//   copied(block, how, clip)    Markdown of a block described for the clipboard (export.mjs), as lines
//   exported(unit, how, clip)   Markdown of an element of a report, for a page export and 复制页面内容
//                               (src/transfer/markdown.mjs), as lines
//   html(block, how, clip)      the clipboard's text/html of a described block; `clip.html`, where it
//                               says one, names the writer of this instead of its kind. With `how.rich`
//                               (复制为富文本 of selected blocks: src/transfer/rich/described.mjs) it writes
//                               for other programs' editors, as `rich` does: a to-do's box data-task, a
//                               formula data-latex, a code block's title, a disclosure's and a tab's title a
//                               line in bold; without it (Ctrl+C) every byte as it always was
//   rich(unit, how, clip)       复制为富文本 and Word of an element of a report (src/transfer/rich/page.mjs), as
//                               a list of blocks of HTML that src/transfer/rich/normalize.mjs cleans: plain
//                               tags, the page's inline HTML as it stands, the kit's classes of color and
//                               alignment kept for it to read, data-task, data-latex, a chart a picture to
//                               come (`how.chart`)
//   list                        its blocks stand one line apart beside another list
//   opens                       an element of it is an aside's first line
//   underHead                   it may stand right under a quote's `[!type]` line (a highlight block's, a
//                               callout's: markedQuote), no empty line between
//   silent(block)               a described block of it says nothing, and takes no empty line
//
// The two Markdowns are not one: a description has its text as the clipboard keeps it, an element
// holds pictures, files of the report's folder and charts, and each has its own ways (a page export
// starts a list from its number and leaves empty paragraphs out; a copy numbers a list from 1 and
// writes an empty paragraph as an empty line). What they share is a helper here; where the bytes
// differ a kind has its two sides. `clip` is what the block's definition says: a writer reads no
// element's markup, and what it needs of one it asks of `clip.read`; its kinds are this table's own
// words.
//
// `how` is what each caller gives its writers: { inline(html), block(block), lines(blocks),
// portable(html), html(block), vault (whether the Markdown is an Obsidian vault's: its callouts' words) } in export.mjs, and { inline(html), own(host), lines(units),
// held(units), heldIn(box), plain(node), words(node), media(src, kind, name), opening(units, title),
// packageOf(id), notes(area) (a footnotes' area's footnotes in their numbers' order), titled(title) (a picture's title after its
// address, ' "title"', in 转换为 › Markdown alone; else ""), … } in src/transfer/markdown.mjs, and the same names in
// src/transfer/rich/page.mjs for `rich`, each giving HTML (lines, held, heldIn, words, writtenAs a list of blocks; own an
// element's inline HTML; chart(card, fallback) the picture of a card to come, or null). No module here wants a document as it loads: a worker imports this
// before it has one.

const INDENT = "    ";
const indented = (lines) => lines.map((line) => (line ? `${INDENT}${line}` : line));
// Plain words to stand between ** and **: what would read as a mark of Markdown there escaped.
const bolded = (words) => words.replace(/[\\*_[\]`]/g, "\\$&");

// What in a whole block sets its words apart (wordsIn): a block, always; and what lays out a word or
// two, wherever nothing stands straight in the element around it. Next to words of that element's own
// it is one of them: a unit, a number in a color. What shows none of its text is left out.
const BLOCKS = [...BLOCK_LEVEL].join(", ");
const PIECES = "button, label, span";
const SHOWS_NONE = "script, style, template, noscript, svg, title, desc, canvas, select, textarea, object";

/**
 * The words of `block` (a whole block, a card's drawing), all that it shows, as runs that BLOCKS and
 * PIECES end, in the file's order; `more` other elements of text (an SVG's text), but `without`.
 */
export function wordsIn(block, more = "", without = null) {
  const blocks = [BLOCKS, more].filter(Boolean).join(", ");
  const said = [];
  const read = (node) => {
    const ownWords = [...node.childNodes].some((child) => child.nodeType === 3 && child.data.trim());
    const breaks = ownWords ? blocks : `${blocks}, ${PIECES}`;
    let run = "";
    const end = () => {
      const words = run.replace(/\s+/g, " ").trim();
      if (words) said.push(words);
      run = "";
    };
    for (const child of node.childNodes) {
      if (child.nodeType === 3) run += child.data;
      else if (child.nodeType !== 1 || child === without) continue;
      else if (child.matches(breaks) || child.querySelector(breaks)) {
        end();
        read(child);
      } else if (!child.matches(SHOWS_NONE)) run += child.textContent;
    }
    end();
  };
  read(block);
  return said;
}

/**
 * Text as Markdown with a line that starts as a tag of HTML or a code fence held to being words, its
 * first character escaped, which every reader takes for that character: read as it stands such a
 * line opens a block that takes in what follows. Other words are left as they are.
 */
export const heldToWords = (text) => text.replace(/^([ \t]*)(<(?=[!/a-z])|(?=```))/gim, "$1\\$2");

// Blocks of lines, an empty line between them.
function apart(parts) {
  const out = [];
  for (const part of parts) out.push(...(out.length ? [""] : []), ...part);
  return out;
}

// What opens with its block and is no block of its text: a described one's, an element's.
const leads = (block) => clipboardOf(block.type).lead;
const unitLeads = (unit) => unitClipboard(unit).lead;
// A described highlight block's or `headed` entry's first line and the blocks under it: its emoji (an
// icon of a set or a picture none) and its first text block's words, then the rest of its blocks.
function opening(blocks, how) {
  const icon = blocks.find(leads)?.icon;
  const [first, ...rest] = blocks.filter((block) => !leads(block));
  const title = first && TEXT_TYPES.has(first.type);
  const head = [/^\p{Extended_Pictographic}/u.test(icon ?? "") ? icon : "", title ? how.inline(first.html) : ""].filter(Boolean).join(" ");
  return { head, after: title ? rest : [first, ...rest].filter(Boolean) };
}

// The emoji an icon element shows.
const emojiOf = (icon, how) => (icon && /\p{Extended_Pictographic}/u.test(how.plain(icon)) ? how.plain(icon) : "");
// A described icon's value where it is one emoji (a highlight block's line holds no other: the words after it would be its
// first block's), else null.
const emojiIn = (value) => (oneEmoji(value) ? value : null);

/**
 * An element's first line and the units under it: the emoji that leads `units` and the words of
 * `title(first)`, the element it says of the first after the icon (null: no words), then the rest.
 */
export function unitOpening(units, title, how) {
  const icon = units.find(unitLeads);
  const rest = units.filter((child) => child !== icon);
  const words = title(rest[0]);
  return { head: [emojiOf(icon, how), words ? how.own(words) : ""].filter(Boolean).join(" "), rest: rest.filter((child) => child !== words) };
}

// A described list's entry: an item, what it holds 4 spaces in; a `headed` one, its emoji and title
// on the item's line, the rest of its blocks under it.
function entry(item, marker, how) {
  if (clipboardOf(item.type).headed) {
    const { head, after } = opening(item.blocks, how);
    return [...`${marker}${head}`.split("\n"), ...indented(how.lines(after))];
  }
  return [...`${marker}${how.inline(item.html)}`.split("\n"), ...(item.lists ?? []).flatMap((each) => how.block(each)).map((line) => `${INDENT}${line}`)];
}

// The words on the line of an entry (a list item, a disclosure) over the lines it holds (`held`): its
// own, or, where it has none over them, a non-breaking space, so that a viewer gives it a line of its
// own above them, its marker on it, as the page shows it (with nothing there a list item's first block
// would stand on its line, and after an empty line it would be none of the item's). The import reads
// that space as no words (import/markdown.mjs).
const lineOf = (words, held) => words || (held.length > 0 ? "&nbsp;" : "");

// The lines of a callout with a title: `[!type]` (its metadata after a `|` in the brackets; the empty type `[! ]`), its fold sign and
// its title (one line; none on one of GitHub's types outside a vault: the space that keeps its title row, titleGap), then its
// blocks, all under the quote's mark.
const calloutLines = (type, meta, fold, title, blocks, how) => [`${calloutBrackets(type, meta)}${fold === "-" || fold === "+" ? fold : ""}${title ? ` ${title.replace(/\s*\n\s*/g, " ")}` : how.vault ? "" : titleGap(type, { meta, fold })}`, ...blocks]
  .map((line) => (line ? `> ${line}` : ">"));
// A callout's `[!TYPE]` line (`kind`: GitHub's type, null for none): `[!WARNING]`, `[!callout]`; in an Obsidian vault the same
// words in small letters.
const calloutMark = (kind, how) => `[!${kind ? (how.vault ? kind : kind.toUpperCase()) : CALLOUT_WORD}]`;
// A highlight block's background color (one of HIGHLIGHT_COLORS: doc-highlight-<color>) among `classes`, or null.
const backgroundOf = (classes) => String(classes ?? "").split(/\s+/).map((name) => /^doc-highlight-([a-z]+)$/.exec(name)?.[1]).find((name) => HIGHLIGHT_COLORS.includes(name)) ?? null;
// Whether a block written `lines` by `writer` goes right under a quote's `[!type]` line: its writer says it may (`underHead`,
// src/formats/markdown/blocks.mjs underHead's rule: a paragraph, a heading, a list that starts at 1 and whose first item has
// words, a quote, code); any other (a table, a rule, a formula, HTML, a block of no type) after an empty `>` line, which it
// could not stand right under, and a first line of marks alone (`===`, `---`: the clipboard writes no escape at a line's start,
// and right under the mark Markdown reads it as that line's heading underline, the mark gone: md-highlight's review).
function underMark(writer, lines) {
  const first = lines[0] ?? "";
  if (!writer?.underHead || /^(?:[-+*]|\d{1,9}[.)])(?: \[[ xX]\])?$/.test(first) || /^ {0,3}(?:=+|-+)[ \t]*$/.test(first)) return false;
  const number = /^(\d{1,9})[.)]/.exec(first);
  return !number || Number(number[1]) === 1;
}
// A quote of a `[!type]` line (`head`: a highlight block's, a callout's) and its blocks (`parts`: { writer, lines } each), the
// first right under that line where it can stand there (underMark), an empty line between them, all under the quote's mark.
function markedQuote(head, parts) {
  const lines = [head];
  parts.forEach(({ writer, lines: written }, index) => {
    if (index > 0 || !underMark(writer, written)) lines.push("");
    lines.push(...written);
  });
  return lines.map((line) => (line ? `> ${line}` : ">"));
}
// A described block's writer and lines (`how.block`), for markedQuote (a block of no type, a card copied as itself, none); one
// that says nothing none.
const partsOf = (blocks, how) => blocks.filter((block) => !leads(block) && !WRITERS[clipboardOf(block.type).kind]?.silent?.(block))
  .map((block) => ({ writer: BLOCK_TYPES[block.type] ? WRITERS[clipboardOf(block.type).kind] : null, lines: how.block(block) }))
  .filter((part) => part.lines.length > 0);
// An element's units' writers and lines (`how.lines`, each with what it writes with it), for markedQuote.
const unitPartsOf = (units, how) => units.map((child) => ({ writer: WRITERS[unitClipboard(child).kind], lines: how.lines([child]) })).filter((part) => part.lines.length > 0);
// A highlight block's and a callout's HTML for other programs (`rich`, `html`): its emoji and first line a paragraph, its other blocks.
const asideHtml = {
  rich(unit, how) {
    const { head, rest } = unitOpening(how.unitsOf(unit), (first) => (first && WRITERS[unitClipboard(first).kind].opens ? first : null), how);
    return [richAside(head, how.lines(rest).join(""), lookOf(unit.className))];
  },
  html(block, how) {
    if (!how.rich) return `<div>${block.blocks.map(how.html).join("")}</div>`;
    const { head, after } = opening(block.blocks, how);
    return richAside(head, after.map(how.html).join(""), lookOf(block.color));
  },
};

// A disclosure's lines: its title's HTML (`summary`, on one line) in <summary>, then its blocks between empty lines.
const detailsLines = (open, summary, blocks) => [`<details${open ? " open" : ""}><summary>${summary.replace(/\s*\n\s*/g, " ")}</summary>`, "", ...(blocks.length ? [...blocks, ""] : []), "</details>"];

// A disclosure's title as the HTML in its <summary>. A program that shows Markdown shows it as HTML, a Markdown page of Gallery's reads
// Markdown's marks in it too, as people write them there (src/formats/markdown/parse.mjs readTitle): so what would read as one in its words is
// a character reference (`&#42;`), which both show as the character, and a formula of its is `$…$`. `through`: what its HTML goes
// through between (how.portable).
const REFERENCE = String.fromCharCode(0xe0c2); // an & of one of ours, meanwhile
const TITLE_FORMULA = /<span\b[^<>]*\bclass="doc-math-inline"[^<>]*>\\\(([^<&$]*?)\\\)<\/span>/g;
function summaryHtml(html, through = (written) => written) {
  const pieces = html.replace(TITLE_FORMULA, (_, tex) => `<$${tex.trim()}$>`).split(/(<\$[^$]*\$>|<(?:"[^"]*"|'[^']*'|[^"'<>])*>)/);
  const words = pieces.filter((_, index) => index % 2 === 0).join("");
  const twice = (mark) => (words.match(mark) ?? []).length > 1;
  const risky = [
    twice(/(?<=\S)\*|\*(?=\S)/g) && "\\*", twice(/`/g) && "`", twice(/~/g) && "~", twice(/==/g) && "(?<==)=|=(?==)", twice(/%%/g) && "(?<=%)%|%(?=%)",
    (/\$(?=\S)[^$]*(?<=\S)\$(?!\d)/.test(words) || (words.includes("$") && pieces.some((piece) => piece.startsWith("<$")))) && "\\$", /\[[^\]]*\][([]|\[[[^]/.test(words) && "\\[",
  ].filter(Boolean);
  const escaped = risky.length ? pieces.map((piece, index) => (index % 2 ? piece : piece.replace(new RegExp(risky.join("|"), "g"), (mark) => `${REFERENCE}#${mark.charCodeAt(0)};`))) : pieces;
  return through(escaped.map((piece) => (piece.startsWith("<$") ? piece.slice(1, -1) : piece)).join("")).replaceAll(REFERENCE, "&");
}

// A footnote's definition: `[^label]: ` and its first paragraph (`[^label]:` alone where it has no words), each block after
// it an empty line before it and 4 spaces in, as GFM reads a footnote's blocks.
function footnoteLines(label, opening, after) {
  const [first, ...rest] = opening ? opening.split("\n") : [""];
  return [`[^${label}]:${first ? ` ${first}` : ""}`, ...rest.map((line) => (line ? `${INDENT}${line}` : line)), ...after.flatMap((lines) => (lines.length ? ["", ...indented(lines)] : []))];
}

// ---------- for other programs' editors (`rich`, and `html` with `how.rich`) ----------
// Each writes plain tags; what is the kit's look and still to be said it carries as the kit's classes, which
// src/transfer/rich/normalize.mjs reads (a color, a background, an alignment, small text) and takes off with every other
// class and attribute.
const LOOKS = /^doc-(?:text|highlight)-[a-z]+$|^doc-align-(?:center|right)$|^doc-note$|^doc-bold$/;
/** The kit's looks among `classes` (an element's class, a description's `color`) as a class attribute, "" for none. */
const lookOf = (classes) => {
  const kept = String(classes ?? "").split(/\s+/).filter((name) => LOOKS.test(name));
  return kept.length ? ` class="${kept.join(" ")}"` : "";
};
// An ordered list's first number where it is not 1 (a list of another tag has none).
const startOf = (tag, start) => (tag === "ol" && Number.isInteger(Number(start)) && Number(start) > 1 ? ` start="${Number(start)}"` : "");
// A to-do's box, checked or not (data-task: normalize.mjs and plain.mjs read it).
const taskOf = (checked) => ` data-task="${checked ? "done" : "open"}"`;
// A line in bold: a disclosure's title, a tab's name, a code block's file, a GitHub alert's label, a record's title.
const boldLine = (html) => (html.trim() ? `<p><strong>${html}</strong></p>` : "");
// A formula block: its TeX in data-latex (what a picture of it or Word's own formula is made of), $$ TeX $$ its words.
const formulaBlock = (tex) => (tex.trim() ? `<div data-latex="${escapeMarkup(tex)}">$$${escapeText(tex)}$$</div>` : "");
// Code for other programs (rich text): its file's name in bold, its text as it is, every space and tab.
const codeBlock = (title, text) => `${title ? boldLine(escapeText(title)) : ""}<pre><code>${escapeText(text)}</code></pre>`;
// A name as the page shows it in a label (a GitHub alert's, as the kit's ::before writes it: Note, Warning; an Obsidian callout's is calloutName's).
const labelOf = (name) => (name ? name[0].toUpperCase() + name.slice(1).toLowerCase() : "");
// HTML that is no block (an instance's part of words, a picture) made a paragraph.
const BLOCK_HTML = /^\s*<(?:p|h[1-6]|ul|ol|table|div|blockquote|pre|hr|section)[\s>]/i;
const asBlock = (html) => (BLOCK_HTML.test(html) ? html : html.trim() ? `<p>${html}</p>` : "");

/**
 * A table's rows as HTML, a merged cell with its spans (its row has fewer cells): `cell(html)` what goes in a cell, `look(r, i)`
 * what its tag carries besides (Ctrl+C's: nothing). The copy's text/html and 复制为富文本 both write a table so.
 */
function gridHtml(block, cell, look = () => "") {
  const spans = (r, i) => {
    const [down, across] = block.spans?.[r]?.[i] ?? [1, 1];
    return `${across > 1 ? ` colspan="${across}"` : ""}${down > 1 ? ` rowspan="${down}"` : ""}`;
  };
  const row = (cells, tag, r) => `<tr>${cells.map((html, i) => `<${tag}${spans(r, i)}${look(r, i)}>${cell(html)}</${tag}>`).join("")}</tr>`;
  const [first, ...rest] = block.rows;
  return `<table>${block.header ? `<thead>${row(first, "th", 0)}</thead>` : ""}<tbody>${(block.header ? rest : block.rows).map((cells, index) => row(cells, "td", index + (block.header ? 1 : 0))).join("")}</tbody></table>`;
}

// A highlight block's (and a callout's) HTML for other programs: its emoji and first line a paragraph, then its other blocks.
function richAside(head, rest, look) {
  return `<div${look}>${head ? `<p>${head}</p>` : ""}${rest}</div>`;
}

// A card that is a link, for other programs: its label linked (a file of the folder its name alone: it is not carried), what it
// says of the page it links to and its caption a paragraph each.
function linkedRich(unit, how, clip) {
  const link = clip.read(unit, how);
  if (!link) return [];
  const label = escapeText(link.label);
  const caption = link.caption ? how.own(link.caption) : "";
  return [`<p>${link.file ? label : `<a href="${escapeMarkup(link.src)}">${label}</a>`}</p>`, ...(link.about ? [`<p>${escapeText(link.about)}</p>`] : []), ...(caption.trim() ? [`<p>${caption}</p>`] : [])];
}

// A card (a chart card, a drawing) for other programs: its title in bold, its picture (`how.chart`: one to come, which stands for
// the data its charts hold, its tables and a drawing's words where none can be taken), the pictures it holds, its caption.
function cardRich(unit, how, { heading, charted, data, tables, drawing, caption, paragraphs }) {
  const fallback = [
    ...data.map((each) => (each.keys ? gridHtml({ header: true, rows: [each.keys, ...each.rows] }, escapeText) : codeBlock("", each.json))),
    ...tables.flatMap((table) => how.writtenAs("table", table)),
  ];
  const words = drawing.flatMap((part) => how.wordsIn(part, "text"));
  if (words.length) fallback.push(`<p>${words.join(" · ")}</p>`);
  const title = heading ? how.plain(heading) : "";
  const picture = how.chart(unit, fallback, { title: title || how.untitled(unit, charted), charted }) ?? fallback;
  const said = caption ? [how.own(caption)] : paragraphs.map((paragraph) => how.own(paragraph));
  return [boldLine(heading && title ? how.own(heading) : ""), ...picture, ...how.picturesIn(unit, { tables: false }).map(asBlock), ...said.filter((html) => html.trim()).map((html) => `<p>${html}</p>`)].filter(Boolean);
}

// A to-do's box as Markdown writes it: `x` done, a space not; a vault's done one of a status of Obsidian's (`- [/] x`: the item's
// `status`, components/list/index.mjs statusOf) that character, as its file has it, so that it pastes back so (into the vault,
// into Obsidian).
const tick = (checked, status) => (!checked ? " " : isTaskStatus(status) ? status : "x");
// A list by its tag and the marker of an entry (`number` its number, `gap` what follows a to-do's box: two spaces, one in
// `how.full`, 转换为 › Markdown's, as GFM and the Markdown it came from write it; `status` a done one's, tick). A task among the
// items of a bulleted or a numbered list (`task`: a Markdown file's `- [ ] `, `1. [x] `, its item's own) its list's marker and
// its box, one space after each, as GFM writes it.
const list = (tag, marker, boxed = false) => ({
  list: true,
  underHead: true, // right under a quote's `[!type]` line where it starts at 1 (markedQuote)
  copied: (block, how) => block.blocks.flatMap((item, index) => entry(item, marker(index + 1, item.checked, " ", item.status), how)),
  exported(unit, how, clip) {
    const { start, items } = clip.read(unit, how);
    return items.flatMap(({ checked, status, task, written }, index) => {
      const { text, held } = written();
      const [first, ...rest] = text.split("\n");
      const under = how.held(held);
      const mark = task && clip.kind !== "todo" ? `${marker(start + index)}[${tick(checked, status)}] ` : marker(start + index, checked, how.full ? " " : "  ", status);
      return [`${mark}${text ? first : lineOf(text, under)}`, ...rest.map((line) => `${INDENT}${line}`), ...under];
    });
  },
  // An ordered list from its first number; a to-do's item (`boxed`, or a task among other items) its box (data-task).
  rich(unit, how, clip) {
    const { start, items } = clip.read(unit, how);
    return [`<${tag}${startOf(tag, start)}>${items.map(({ checked, task, written }) => {
      const { text, held } = written();
      return `<li${task || boxed ? taskOf(checked) : ""}>${text}${how.held(held).join("")}</li>`;
    }).join("")}</${tag}>`];
  },
  html: (block, how) => `<${tag}${how.rich ? startOf(tag, block.start) : ""}>${block.blocks.map(how.html).join("")}</${tag}>`,
});

// Code fenced, its info string as a Markdown page reads and writes it (src/shared/code-fence.mjs, 0.5.2's notes 6.4): its
// language, its title (title="…"; showtitle=false where its row is hidden; a title of both kinds of quote with its double ones
// made single, of lines one line) and wrap=false for its author's scrolled lines. A title of no words is none, but title=""
// where its row shows in 转换为 › Markdown (`empty`: `how.full`, the document in another format, as a Markdown page writes a
// new code block and as the Markdown it came from wrote it: the conversion's third check reads the two the same); an export,
// `gallery read` and a copy for other programs write no empty title. The fence is longer than any at the start of one of
// its lines, which would close it; of tildes where its info string holds a backtick.
function fence({ title = "", language = "", lines, showTitle = true, wrap = true }, { empty = false } = {}) {
  const shown = showTitle !== false;
  const named = title && title.trim() ? title : shown && empty ? "" : null;
  const info = fenceInfo({ language, title: named, showTitle: shown, wrap: wrap !== false }, { lossy: true }) ?? language;
  const char = info.includes("`") ? "~" : "`";
  const mark = char.repeat(Math.max(2, ...lines.map((line) => (char === "`" ? /^\s*(`*)/ : /^\s*(~*)/).exec(line)[1].length)) + 1);
  return [`${mark}${info}`, ...lines, mark];
}

const math = (tex) => ["$$", ...tex.split("\n"), "$$"];

// A table's grid (`clip.grid`) as a Markdown table, its cells on one line; `cell`, a cell's Markdown. Its delimiter row
// says each column's alignment, its first row's cell's (doc-align-left, -center, -right: a cell's look, as the Markdown
// page reads `:---`, `:---:`, `---:` into every cell of the column and writes it back from the first row's).
const DELIMITERS = { left: ":---", center: ":---:", right: "---:" };
const alignOf = (look) => /(?:^|\s)doc-align-(left|center|right)(?:\s|$)/.exec(look ?? "")?.[1] ?? null;
const piped = (data, columns, cell, clip) => {
  const aligns = data.looks ? clip.grid({ ...data, rows: data.looks }, columns, (look) => look)[0] ?? [] : [];
  return clip.grid(data, columns, (html) => cell(html).trim().replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|")).flatMap((row, index) => {
    const line = `| ${row.join(" | ")} |`;
    return index === 0 ? [line, `| ${row.map((_, column) => DELIMITERS[alignOf(aligns[column])] ?? "---").join(" | ")} |`] : [line];
  });
};

// A line and the caption (`node`, an element) below it as a paragraph.
function captioned(line, node, how) {
  const said = node ? how.inline(how.serializeInner(node)) : "";
  return said ? [line, "", said] : [line];
}

// A link's words that a Markdown reader reads as they are (any ASCII punctuation of its syntax escaped), and a link's title.
const LABEL_SYNTAX = /[\\[\]*_`<>$~&!|#]/g;
const labelWords = (text) => text.replace(LABEL_SYNTAX, "\\$&");
const linkTitleOf = (text) => ` "${text.replace(/["\\]/g, "\\$&")}"`;
// An address as a link writes it: in <…> where it holds a space or a parenthesis (CommonMark's; none of <, > in an address a card takes).
const destinationOf = (href) => (/[\s()]/.test(href) ? `<${href}>` : href);
// A file block, an embed and a bookmark in `how.full` (转换为 › Markdown: 052-md-links) as a Markdown page writes one, its link and
// the comment that says what it is right after it (src/shared/markdown-cards.mjs: [报告.pdf](报告.pdf)<!-- gallery:file -->, a
// bookmark's description its link's title), its caption a paragraph after it: what its clipboard's `read` says of it as one
// (`card`: { note, words, about, caption }); null for one the Markdown page would not take (another address, a name no file is
// kept by), written as before.
function cardLines(card, href, how) {
  if (!card || !cardTakes(card.note, href, card.words, card.about ?? null)) return null;
  return captioned(`[${labelWords(card.words)}](${destinationOf(href)}${card.about ? linkTitleOf(card.about) : ""})${noteOf(card.note)}`, card.caption, how);
}

// A card that is a link: its label and address, a file of the report's folder through `how.media`; what it says
// of the page it links to (`about`: a bookmark's description) the line under it. In `how.full` one a Markdown page takes as
// itself (cardLines).
function linked(unit, how, clip) {
  const link = clip.read(unit, how);
  if (!link) return [];
  const href = link.file ? how.media(link.src, "file", link.name) : link.src;
  const card = how.full ? cardLines(link.card, href, how) : null;
  if (card) return card;
  const line = `[${link.label}](${href})`;
  const about = link.about ? how.inline(escapeText(link.about)).replace(/\s*\n\s*/g, " ") : "";
  const [first, ...rest] = captioned(line, link.caption, how);
  return [first, ...(about ? [about] : []), ...rest];
}

// A media block's description (its data) for other programs: `line(said, how)` what its definition says
// of it (`clip.said`), then its caption a paragraph of its own; nothing where it says nothing (one left empty).
function saidLines(line) {
  return (block, how, clip) => {
    const said = clip.said?.(block, how);
    if (!said) return [];
    const caption = block.caption ? how.inline(block.caption) : "";
    return [line(said, how), ...(caption.trim() ? ["", ...caption.split("\n")] : [])];
  };
}
function saidHtml(markup) {
  return (block, how, clip) => {
    const said = clip.said?.(block, how);
    return said ? `<p>${markup(said, how)}</p>${block.caption ? `<p>${how.portable(block.caption)}</p>` : ""}` : "";
  };
}
const saidLink = saidLines((said, how) => `[${how.inline(escapeText(said.label))}](${said.src})`);
const saidAnchor = saidHtml((said) => `<a href="${escapeMarkup(said.src)}">${escapeText(said.label)}</a>`);

const paragraph = {
  opens: true,
  underHead: true, // right under a quote's `[!type]` line (markedQuote), as its next lines
  copied: (block, how) => how.inline(block.html ?? "").split("\n"),
  exported(unit, how) {
    const said = how.own(unit);
    return said ? said.split("\n") : [];
  },
  // Its color and alignment (an element's classes, a description's `color`) for normalize.mjs to say as styles.
  rich: (unit, how) => [`<p${lookOf(unit.className)}>${how.own(unit)}</p>`],
  // (Small text, a type of its own, says so as its class: its definition's.)
  html: (block, how) => `<p${how.rich ? lookOf(`${block.color ?? ""} ${BLOCK_TYPES[block.type]?.className ?? ""}`) : ""}>${how.portable(block.html ?? "")}</p>`,
};

const todo = list("ul", (_, checked, gap, status) => `- [${tick(checked, status)}]${gap}`, true);

export const WRITERS = {
  paragraph,
  heading: {
    opens: true,
    underHead: true,
    copied: (block, how, { level }) => `${"#".repeat(level)} ${how.inline(block.html ?? "")}`.split("\n"),
    // Keep the element’s own level on export, including a Gallery author’s h5 or h6.
    exported(unit, how, { level }) {
      const said = how.own(unit);
      const depth = /^h[1-6]$/.test(unit.localName) ? Number(unit.localName[1]) : level;
      return said ? `${"#".repeat(depth)} ${said}`.split("\n") : [];
    },
    rich(unit, how, { level }) {
      const depth = /^h[1-6]$/.test(unit.localName) ? Number(unit.localName[1]) : level;
      return [`<h${depth}${lookOf(unit.className)}>${how.own(unit)}</h${depth}>`];
    },
    html: (block, how, { level }) => `<h${level}${how.rich ? lookOf(block.color) : ""}>${how.portable(block.html ?? "")}</h${level}>`,
  },
  bullet: list("ul", () => "- "),
  number: list("ol", (at) => `${at}. `),
  todo: {
    ...todo,
    html: (block, how) => (how.rich
      ? `<ul>${block.blocks.map((item) => how.html({ ...item, task: item.checked ? "done" : "open" })).join("")}</ul>`
      : `<ul>${block.blocks.map((item) => how.html({ ...item, html: `[${escapeText(tick(item.checked, item.status))}] ${item.html}` })).join("")}</ul>`),
  },
  // A quote marked with GitHub's type (`alert`: its type, clip.read's of an element; a page's of before 0.5.2, which pages read
  // as the callout of that type now) its `[!TYPE]` line first, the type in capitals as GitHub writes it, its blocks under it. An element's each by the writer of its kind (a heading its #s), an empty line
  // between them (lists too), what `how.lines` writes with it (a comment before it) its own.
  quote: {
    underHead: true,
    copied: (block, how) => [...(block.alert ? [`[!${block.alert.toUpperCase()}]`] : []), ...block.blocks.flatMap((inner, index) => [...(index > 0 ? [""] : []), ...how.inline(inner.html).split("\n")])].map((line) => `> ${line}`),
    exported(unit, how, clip) {
      const alert = clip.read?.(unit)?.alert;
      const parts = how.unitsOf(unit).map((child) => how.lines([child]).join("\n")).filter(Boolean);
      return [...(alert ? [`[!${alert.toUpperCase()}]`] : []), ...parts.flatMap((part, index) => [...(index > 0 ? [""] : []), ...part.split("\n")])].map((line) => (line ? `> ${line}` : ">"));
    },
    // A GitHub alert's label a line in bold first, as the page shows it.
    rich(unit, how, clip) {
      const alert = clip.read?.(unit)?.alert;
      return [`<blockquote>${boldLine(escapeText(labelOf(alert)))}${how.lines(how.unitsOf(unit)).join("")}</blockquote>`];
    },
    html: (block, how) => `<blockquote>${how.rich ? boldLine(escapeText(labelOf(block.alert))) : ""}${block.blocks.map(how.html).join("")}</blockquote>`,
  },
  // A highlight block (md-highlight): `> [!highlight]`, its background color after a `|` (`[!highlight|yellow]`) and its emoji
  // after it (an icon of a set or a picture none), its blocks under it (markedQuote), as a Markdown page writes one
  // (src/formats/markdown/blocks.mjs): GitHub shows a quote, its emoji first; a Markdown page of no vault reads a highlight block,
  // an Obsidian vault its callout of type highlight. A text color's look and the opening summary's are none of it.
  highlight: {
    copied: (block, how) => markedQuote(highlightLine(backgroundOf(block.color), emojiIn(block.blocks.find(leads)?.icon)), partsOf(block.blocks, how)),
    exported(unit, how) {
      const units = how.unitsOf(unit);
      const icon = units.find(unitLeads);
      return markedQuote(highlightLine(backgroundOf(unit.className), emojiIn(emojiOf(icon, how))), unitPartsOf(units.filter((child) => child !== icon), how));
    },
    ...asideHtml,
  },
  // A callout (提示块, 0.5.2): one of a type GitHub's alert of it (`> [!WARNING]`), one of none `> [!callout]` (Gallery's word:
  // GitHub shows a quote, `[!callout]` its first line; Obsidian a callout drawn as a note, its title "Callout"); in an Obsidian
  // vault (`how.vault`) Obsidian's callout of the same words in small letters (`> [!warning]`); its blocks under it, as a
  // Markdown page writes one (src/formats/markdown/blocks.mjs); its color none. One in a list item, a quote or
  // another callout is written the same: a Markdown page reads its type there (0.5.5), GitHub the words of either.
  // For other programs one of a type is a quote,
  // its label (Warning) a line in bold first, as a quote marked with it was; one of none the aside it is.
  callout: {
    copied: (block, how) => markedQuote(calloutMark(isCalloutKind(block.alert) ? block.alert : null, how), partsOf(block.blocks, how)),
    exported: (unit, how) => markedQuote(calloutMark(calloutKindOf(unit), how), unitPartsOf(how.unitsOf(unit).filter((child) => !unitLeads(child)), how)),
    rich(unit, how) {
      const kind = calloutKindOf(unit);
      return kind ? [`<blockquote>${boldLine(escapeText(labelOf(kind)))}${how.lines(how.unitsOf(unit)).join("")}</blockquote>`] : asideHtml.rich(unit, how);
    },
    html: (block, how) => (isCalloutKind(block.alert)
      ? `<blockquote>${how.rich ? boldLine(escapeText(labelOf(block.alert))) : ""}${block.blocks.map(how.html).join("")}</blockquote>`
      : asideHtml.html(block, how)),
  },
  // A disclosure (折叠列表): <details>, its title in <summary> on the same line, an empty line, its blocks, an empty line,
  // </details> (GitHub folds it, its blocks drawn inside; Obsidian shows an empty fold and the blocks under it). A Markdown page
  // reads it back as a disclosure, its blocks editable in it (0.5.2's notes 6.5: src/formats/markdown/wraps.mjs), its title with its
  // formats (summaryHtml). `open` where its file has it (a copy's `open`, never the reader's). An Obsidian callout (`callout` its type, `meta` its metadata, `fold` its sign):
  // `> [!type]± title`, its blocks under the quote's mark, a callout in it under two.
  disclosure: {
    underHead: true, // right under a quote's `[!type]` line (markedQuote): <details> ends a paragraph there, as a nested quote does
    copied: (block, how) => (typeof block.callout === "string"
      ? calloutLines(block.callout, block.meta, block.fold, how.inline(block.html ?? ""), how.lines(block.blocks), how)
      : detailsLines(block.open === true, summaryHtml(block.html ?? "", how.portable), how.lines(block.blocks))),
    exported(unit, how, clip) {
      const { title, content, callout, meta, fold, open } = clip.read(unit);
      const blocks = content ? how.lines(how.unitsOf(content)) : [];
      if (typeof callout === "string") return calloutLines(callout, meta, fold, title ? how.inline(how.serializeInner(title)) : "", blocks, how);
      return detailsLines(open, title ? summaryHtml(how.serializeInner(title)) : "", blocks);
    },
    // Open for good (pasted, nothing opens it again): its title a line in bold, its blocks. An Obsidian callout a quote (it is
    // one: ob-callout-shell), its title (or, of none, its type's name) a line in bold first in it, as a GitHub alert's label.
    rich(unit, how, clip) {
      const { title, content, callout } = clip.read(unit);
      const said = title ? how.own(title) : "";
      const lines = content ? how.lines(how.unitsOf(content)) : [];
      if (typeof callout === "string") return [`<blockquote>${boldLine(said.trim() ? said : escapeText(calloutName(callout)))}${lines.join("")}</blockquote>`];
      return [boldLine(said), ...lines].filter(Boolean);
    },
    html: (block, how) => (typeof block.callout === "string"
      ? `<blockquote>${boldLine((block.html ?? "").trim() ? how.portable(block.html) : escapeText(calloutName(block.callout)))}${block.blocks.map(how.html).join("")}</blockquote>`
      : how.rich
        ? `${boldLine(how.portable(block.html ?? ""))}${block.blocks.map(how.html).join("")}`
        : `<details open><summary>${how.portable(block.html)}</summary>${block.blocks.map(how.html).join("")}</details>`),
  },
  // A detail card (written after the page's blocks, and nowhere else): "- " and its title, its blocks 4 spaces in (written
  // as an item), but no list: an empty line stands between it and a list beside it.
  toggle: {
    copied: (block, how) => [`- ${how.inline(block.html)}`, ...indented(how.lines(block.blocks))],
    exported(unit, how, clip) {
      const { title, content, without } = clip.read(unit);
      const words = title ? how.inline(how.serializeInner(title)) : "";
      const under = content ? how.heldIn(content, without) : [];
      return [`- ${lineOf(words, under)}`, ...under];
    },
    // Its title a line in bold, its blocks (a card's heading, which is its title, none of them).
    rich(unit, how, clip) {
      const { title, content, without } = clip.read(unit);
      return [boldLine(title ? how.own(title) : ""), ...(content ? how.heldIn(content, without) : [])].filter(Boolean);
    },
    html: (block, how) => (how.rich
      ? `${boldLine(how.portable(block.html ?? ""))}${block.blocks.map(how.html).join("")}`
      : `<details open><summary>${how.portable(block.html)}</summary>${block.blocks.map(how.html).join("")}</details>`),
  },
  code: {
    underHead: true,
    copied: (block) => fence({ title: block.title ?? "", language: block.language ?? "", lines: block.text.split("\n"), showTitle: block.showTitle, wrap: block.wrap }),
    exported: (unit, how, clip) => fence(clip.read(unit, how), { empty: Boolean(how.full) }),
    // Rich text: its title in bold before it, where its row shows.
    rich(unit, how, clip) {
      const { title, lines, showTitle } = clip.read(unit, how);
      return [codeBlock(showTitle === false ? "" : title, lines.join("\n"))];
    },
    html: (block, how) => (how.rich ? codeBlock(block.showTitle === false ? "" : block.title ?? "", block.text) : `<pre><code${block.language ? ` class="language-${escapeMarkup(block.language)}"` : ""}>${escapeText(block.text)}</code></pre>`),
  },
  // An empty one says nothing: no $$ $$ to read back as nothing.
  equation: {
    silent: (block) => !block.tex.trim(),
    copied: (block) => math(block.tex),
    exported(unit, how, clip) {
      const { tex } = clip.read(unit, how);
      return tex ? math(tex) : [];
    },
    rich(unit, how, clip) {
      const { tex } = clip.read(unit, how);
      return tex ? [formulaBlock(tex)] : [];
    },
    html: (block, how) => (how.rich ? formulaBlock(block.tex) : block.tex.trim() ? `<p>$$${escapeText(block.tex)}$$</p>` : ""),
  },
  hr: {
    copied: () => ["---"],
    exported: () => ["---"],
    rich: () => ["<hr>"],
    html: () => "<hr>",
  },
  table: {
    copied: (block, how, clip) => piped(block, block.rows[0].length, how.inline, clip),
    // What a block writes after its table (`after`: a database's records' bodies), a part of its own.
    exported(unit, how, clip) {
      const data = clip.read(unit, how);
      return apart([data.rows.length === 0 ? [] : piped(data, Math.max(...data.rows.map((row) => row.length)), how.inline, clip), ...(clip.after?.(unit, how) ?? [])].filter((part) => part.length > 0));
    },
    // Each cell's look (its alignment, its colors) for normalize.mjs; then what a database writes after it (`bodies`: each
    // record's body that holds blocks, its title a line in bold).
    rich(unit, how, clip) {
      const data = clip.read(unit, how);
      const table = data.rows.length === 0 ? [] : [gridHtml(data, how.inline, (r, i) => lookOf(data.looks?.[r]?.[i]))];
      const bodies = (clip.bodies?.(unit) ?? []).flatMap(({ title, slot }) => {
        const blocks = how.lines(how.unitsOf(slot));
        return blocks.length ? [boldLine(escapeText(title)), ...blocks] : [];
      });
      return [...table, ...bodies];
    },
    // A merged cell keeps its spans (colspan, rowspan): its row has fewer cells.
    html: (block, how) => gridHtml(block, how.portable),
  },
  // Only the blocks it holds.
  // (A row of columns described, its data: the blocks of its columns, `clip.holds`, one after another.)
  flatten: {
    copied: (block, how, clip) => how.lines(block.blocks ?? clip.holds?.(block) ?? []),
    exported: (unit, how, clip) => how.lines(clip.blocks?.(unit, how) ?? how.unitsOf(unit)),
    rich: (unit, how, clip) => how.lines(clip.blocks?.(unit, how) ?? how.unitsOf(unit)),
    html: (block, how, clip) => (block.blocks ?? clip.holds?.(block) ?? []).map(how.html).join(""),
  },
  // Each tab's name, a line before its panel's blocks (a page export's: in bold, a small title, after its emoji).
  tabs: {
    copied: (block, how) => block.tabs.flatMap((tab, index) => [...(index > 0 ? [""] : []), tab.title, ...(tab.blocks.length ? ["", ...how.lines(tab.blocks)] : [])]),
    exported(unit, how, clip) {
      return clip.read(unit, how).flatMap(({ name, icon, units }, index) => {
        const inner = how.lines(units);
        const emoji = /^\p{Extended_Pictographic}/u.test(icon ?? "") ? `${icon} ` : "";
        const title = name ? `${emoji}**${bolded(name)}**` : "";
        return [...(index > 0 ? [""] : []), ...(title ? [title] : []), ...(inner.length ? [...(title ? [""] : []), ...inner] : [])];
      });
    },
    // Each tab's name a line in bold (no heading: the page shows it as none), then its panel's blocks.
    rich(unit, how, clip) {
      return clip.read(unit, how).flatMap(({ name, icon, units }) => {
        const emoji = /^\p{Extended_Pictographic}/u.test(icon ?? "") ? `${icon} ` : "";
        return [boldLine(name ? escapeText(`${emoji}${name}`) : ""), ...how.lines(units)].filter(Boolean);
      });
    },
    html: (block, how) => block.tabs.map((tab) => `${how.rich ? boldLine(escapeText(tab.title ?? "")) : `<h3>${escapeText(tab.title)}</h3>`}${tab.blocks.map(how.html).join("")}`).join(""),
  },
  // A media block copied is a copy of itself carrying its data (what a new one is written with), which these
  // write for other programs: an image as a picture, a file, an embed and a bookmark as a link, each by what its definition says of it (`clip.said`: its address, a
  // file of the folder where this page serves it, and its words), its caption a paragraph after it.
  image: {
    exported(unit, how, clip) {
      const image = clip.read(unit, how);
      // (`how.full`, 转换为 › Markdown's: its alt as it is, an empty one empty, as the Markdown it came from wrote it.)
      return image ? captioned(`![${how.full ? image.alt ?? image.label : image.label}](${how.media(image.src, "image", image.name)}${how.titled?.(image.title) ?? ""})`, image.caption, how) : [];
    },
    copied: saidLines((said, how) => `![${how.inline(escapeText(said.label))}](${said.src})`),
    html: saidHtml((said) => `<img src="${escapeMarkup(said.src)}" alt="${escapeMarkup(said.label)}">`),
    // Its picture where the file has it (src/transfer/rich/normalize.mjs makes it a picture to come), its caption a paragraph.
    rich(unit, how, clip) {
      const image = clip.read(unit, how);
      if (!image) return [];
      const caption = image.caption ? how.own(image.caption) : "";
      return [`<p><img src="${escapeMarkup(image.src)}" alt="${escapeMarkup(image.alt || image.label || "")}"></p>`, ...(caption.trim() ? [`<p>${caption}</p>`] : [])];
    },
  },
  media: { exported: linked, copied: saidLink, html: saidAnchor, rich: linkedRich },
  bookmark: { exported: linked, copied: saidLink, html: saidAnchor, rich: linkedRich },
  // The parts `clip.read` gives of an element, an empty line between them; a description's blocks in turn.
  // An instance of a package, by its parts: in its HTML a part of words is of the type it says it is
  // written as there (`as`: its heading), in Markdown a paragraph.
  parts: {
    copied: (block, how) => how.lines(block.blocks),
    exported: (unit, how, clip) => apart(clip.read(unit, how)),
    // A card by its pieces (`clip.card`: cardRich); an instance by the parts `clip.read` gives, each piece a block.
    rich: (unit, how, clip) => (clip.card ? cardRich(unit, how, clip.card(unit, how)) : clip.read(unit, how).flat().map(asBlock).filter(Boolean)),
    html: (block, how) => block.blocks.map((inner) => how.html(typeof inner.as === "string" && TEXT_TYPES.has(inner.as) ? { ...inner, type: inner.as } : inner)).join(""),
  },
  // A report's own widget, and a part of a block a file left standing alone: its blocks of text on
  // one line, then its pictures.
  words: {
    exported(unit, how, clip) {
      const said = how.wordsIn(unit, "", clip?.without);
      return apart([...(said.length ? [said.join(" · ")] : []), ...how.picturesIn(unit)].map((line) => [line]));
    },
    // (`how.wordsIn` gives the words as HTML: rich/page.mjs.)
    rich(unit, how, clip) {
      const said = how.wordsIn(unit, "", clip?.without);
      return [...(said.length ? [`<p>${said.join(" · ")}</p>`] : []), ...how.picturesIn(unit).map(asBlock)];
    },
  },
  // A block of Markdown's own source (a Markdown file's that Gallery shows read only: div.doc-md-raw), that source as it is
  // (clip.read's), whatever it shows.
  source: {
    exported: (unit, how, clip) => {
      const source = clip.read(unit);
      return source ? source.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n") : [];
    },
    // For other programs what it shows, as a whole block's.
    rich: (unit, how) => WRITERS.words.rich(unit, how, {}),
  },
  // The footnotes' area: each footnote's definition, in their numbers' order (`how.notes`: by where each is first referred
  // to, those none refers to last), an empty line between them.
  footnotes: {
    exported: (unit, how) => apart(how.notes(unit).map((note) => how.lines([note])).filter((lines) => lines.length > 0)),
    // A list in their numbers' order (each `footnote`'s item), in a section of its own (data-footnotes: normalize.mjs keeps that one).
    rich(unit, how) {
      const items = how.notes(unit).flatMap((note) => how.lines([note]));
      return items.length ? [`<section data-footnotes><ol>${items.join("")}</ol></section>`] : [];
    },
  },
  // A footnote (clip.read: its label): `[^label]: ` and its first paragraph, its other blocks under it.
  footnote: {
    exported(unit, how, clip) {
      const [first, ...rest] = how.unitsOf(unit);
      const opening = first && how.isHost(first) ? how.own(first) : "";
      const after = first && !how.isHost(first) ? [first, ...rest] : rest;
      return footnoteLines(clip.read(unit), opening, after.map((block) => how.lines([block])));
    },
    // An item of the footnotes' list, by its number (`how.noteId`: fn-<number>, what its references link to).
    rich(unit, how, clip) {
      const id = how.noteId?.(clip.read(unit));
      return [`<li${id ? ` id="${escapeMarkup(id)}"` : ""}>${how.lines(how.unitsOf(unit)).join("")}</li>`];
    },
  },
  // What leads a block is written with that block's first line, or not at all.
  icon: { ...paragraph, opens: false, silent: () => true, exported: () => [], rich: () => [], html: (block) => iconMarkup(block.icon) },
  // The text/html of blocks that are written in a list's run.
  item: { html: (block, how) => `<li${how.rich && block.task ? taskOf(block.task === "done") : ""}>${how.portable(block.html)}${(block.lists ?? []).map(how.html).join("")}</li>` },
  node: { html: (block, how) => `<li>${block.blocks.filter((each) => !leads(each)).map(how.html).join("")}</li>` }, // a 流程图's node, its blocks in an ordered list's item
  section: { html: (block, how) => (how.rich ? block.blocks.map(how.html).join("") : `<section>${block.blocks.map(how.html).join("")}</section>`) }, // for other programs its blocks in turn, as flatten's
};

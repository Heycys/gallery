import { codeSpan, destination, displayWidth, escapeWords } from "./escape.mjs";
import { itemBody, itemMarker, linesOf, ownLines, unitLines } from "./source.mjs";
import { CALLOUT, CALLOUT_FOLD, CALLOUT_META, HIGHLIGHT_COLORS, TASK, calloutBrackets, highlightLine } from "../../shared/components/markdown.mjs";
import { oneEmoji } from "../../shared/emoji/icon-value.mjs";
import { htmlPicture, htmlPictureLines } from "./pictures.mjs";
import { PICTURE_RATIO, embedParts, markdownAlt, shareOfWidth, sizeHint, sizeText } from "../../shared/markdown-picture.mjs";
import { READING_WIDTH, SPAN_SIZE } from "../../shared/media.mjs";
import { parseMarkdown } from "./parse.mjs";

// The Markdown of a block the write puts somewhere: one moved as it
// was is its own lines (its containers' prefixes taken off: the place it goes puts its own on); one restored is the
// bytes it had when it was deleted; any other is written from the engine's result, each part copied from the source
// where it did not change (an item's words, a moved block's, a table's rows and cells), new ones in the document's
// ways where it has them (the nearest list's marker, fence, rule) and the default ones where it has none (-, 1., ```,
// ---). Lines come back without line endings or the prefixes of the box they go in (put.mjs places them).

const SEP = String.fromCharCode(1);
const attr = (node, name) => node?.attrs?.find((entry) => entry.name === name)?.value;
const classes = (node) => (attr(node, "class") ?? "").split(/\s+/).filter(Boolean);
const elementsOf = (node) => (node?.childNodes ?? []).filter((child) => child.tagName);
const textOf = (node) => (node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(textOf).join(""));

/** Whether a unit of the engine's result (or the view's) is a highlight block (div.doc-panel: a Markdown file's `> [!highlight]`, md-highlight). */
export const isPanel = (entry) => entry?.tag === "div" && classes(entry.scan.node).includes("doc-panel");
/** Whether a unit is a highlight block's icon (div.doc-icon, its emoji on the block's first line). */
export const isIcon = (entry) => entry?.tag === "div" && classes(entry.scan.node).includes("doc-icon");
/**
 * A highlight block's color (a name of HIGHLIGHT_COLORS: its background, doc-highlight-<color>) and its emoji as the engine's
 * result has them: { color, icon, blocks (its units but its icon) }, or { reason } for one Markdown has no way to write (a
 * class besides, two colors, an icon that is no emoji: the writer's degrading takes those off first, degrade.mjs).
 */
export function panelOf(ctx, entry) {
  const kinds = classes(entry.scan.node).filter((name) => name !== "doc-panel");
  const colors = kinds.map((name) => /^doc-highlight-([a-z]+)$/.exec(name)?.[1]).filter((name) => HIGHLIGHT_COLORS.includes(name));
  if (colors.length > 1 || kinds.length !== colors.length) return { reason: "unsupported" };
  const icons = entry.children.filter((child) => isIcon(ctx.tree.get(child)));
  const icon = icons.length ? textOf(ctx.tree.get(icons[0]).scan.node).trim() : null;
  if (icons.length > 1 || (icon !== null && !oneEmoji(icon))) return { reason: "unsupported" };
  return { color: colors[0] ?? null, icon, blocks: entry.children.filter((child) => !icons.includes(child)) };
}

/** What kind of list a list unit is: "ordered", "todo" or "bullet". */
export const listKind = (entry) => (entry.tag === "ol" ? "ordered" : classes(entry.scan.node).includes("doc-todo") ? "todo" : "bullet");
/**
 * Whether an item is a task (its box `[ ]`, `[x]` written after its marker): an item of a to-do list, or one marked a
 * task in any other list (li[data-md-task]: render.mjs). `list`: its list's entry (null: none).
 */
export const isTask = (entry, list) => Boolean(entry && ((list && listKind(list) === "todo") || attr(entry.scan.node, TASK) !== undefined));
/** Whether two lists would read as one when nothing stands between them (the same kind of marker). */
export const sameFamily = (a, b) => (a.tag === "ol") === (b.tag === "ol");

// A unit's whole markup and words as compared (attributes in order, no whitespace between elements, no ids): two units
// with the same key are the same block.
export function keyOf(node, { ids = false } = {}) {
  const out = [];
  const write = (each) => {
    if (each.nodeName === "#text") {
      out.push(each.value.trim() ? each.value : "");
      return;
    }
    if (!each.tagName) return;
    const attributes = (each.attrs ?? []).filter((entry) => (ids || entry.name !== "data-block-id") && !entry.name.startsWith("data-ge-")).map((entry) => `${entry.name}=${entry.value}`).sort().join(" ");
    out.push(`<${each.tagName} ${attributes}>`);
    for (const child of each.childNodes ?? []) write(child);
    out.push(`</${each.tagName}>`);
  };
  write(node);
  return out.join("");
}

/**
 * The lines of the unit `id` of the engine's result (ctx: put.mjs's), for a box whose units take no prefix of its
 * own, or { reason }. `item`: for a list item, { marker, spaces, todo } (its list's way, put.mjs's numbering).
 */
export function generate(ctx, id, item = null) {
  const entry = ctx.tree.get(id);
  const was = ctx.old.get(id);
  if (!entry) return { reason: "unsupported" };
  if (entry.tag === "li") return itemLines(ctx, id, item ?? { marker: "-", spaces: 1, todo: false });
  // As it was: its own lines (a list whose marker must change, beside a list of its family, item by item).
  if (was && ctx.intact(id) && !ctx.markerChanged(id)) {
    const lines = ownLines(ctx.md, ctx.unitOf(id));
    if (lines) return { lines, reused: true };
  }
  const restored = ctx.restoredLines(id);
  // (A list put back beside a list of its family takes the other marker: its items' markers changed in its bytes, one
  // character each, all else of them as it was; written item by item where they cannot be found so.)
  const mark = restored && /^\s*(?:([-+*])|\d{1,9}([.)]))/.exec(restored[0]);
  const remarked = mark && (entry.tag === "ol" ? mark[2] !== ctx.delimiters.get(id) : entry.tag === "ul" && mark[1] !== ctx.bullets.get(id));
  if (restored && !remarked) return { lines: restored, reused: true };
  const swapped = remarked ? remarkedLines(restored, entry.tag === "ol", entry.tag === "ol" ? ctx.delimiters.get(id) : ctx.bullets.get(id)) : null;
  if (swapped) return { lines: swapped, reused: true };
  const node = entry.scan.node;
  switch (entry.tag) {
    case "p": {
      const words = ctx.wordsOf(id, { mode: "lines" });
      if (words.reason) return words;
      if (words.lines.length === 1 && words.lines[0] === "") return { reason: "empty" };
      return { lines: words.lines };
    }
    case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": {
      const depth = Number(entry.tag[1]);
      const words = ctx.wordsOf(id, { mode: "single" });
      if (words.reason) return words;
      const text = words.lines.join(" ");
      return { lines: [text ? `${"#".repeat(depth)} ${text}` : "#".repeat(depth)] };
    }
    case "ul": case "ol": return listLines(ctx, id);
    case "blockquote": {
      // An Obsidian callout (a quote of its type): `[!type]` (its metadata after a `|` in the brackets, as the file wrote
      // it; the empty type `[! ]`), its fold sign and its title on its first line, its blocks under the mark.
      const type = attr(node, CALLOUT);
      if (type !== undefined) {
        const meta = attr(node, CALLOUT_META);
        if (/[\]\r\n]/.test(meta ?? "")) return { reason: "unsupported" };
        const title = ctx.calloutTitle(id);
        if (title.reason) return title;
        const fold = attr(node, CALLOUT_FOLD) ?? "";
        return quoteLines(ctx, entry, [`${calloutBrackets(type, meta)}${fold === "-" || fold === "+" ? fold : ""}${title.text ? ` ${title.text}` : ""}`]);
      }
      // A quote: its blocks under its mark, a blank line of the mark between them; a GitHub alert its `[!TYPE]` line
      // first (written in capitals, as GitHub's own examples are, unless the document writes its alerts otherwise).
      const alert = attr(node, "data-md-alert");
      const lines = quoteLines(ctx, entry, alert ? [`[!${ctx.alertWord(alert)}]`] : []);
      if (lines.reason) return lines;
      if (lines.lines.length === (alert ? 1 : 0)) return { reason: "empty" };
      return lines;
    }
    case "hr": return { lines: [ctx.ruleLine()] };
    case "figure": {
      if (!classes(node).includes("doc-image")) return { reason: "unsupported" };
      const caption = elementsOf(node).find((child) => child.tagName === "figcaption");
      if (caption && textOf(caption).trim()) return { reason: "unsupported" };
      const link = elementsOf(node).find((child) => child.tagName === "a");
      const img = (link ? elementsOf(link) : elementsOf(node)).find((child) => child.tagName === "img");
      if (!img) return { reason: "unsupported" };
      const src = attr(img, "data-ge-src") ?? attr(img, "src") ?? "";
      const kinds = classes(node);
      const side = kinds.includes("doc-image--left") ? "left" : kinds.includes("doc-image--right") ? "right" : "center";
      const style = attr(node, "style") ?? "";
      const share = /(?:^|;)\s*--doc-span\s*:\s*([^;]+)/.exec(style)?.[1].trim() ?? null;
      const ratio = new RegExp(`(?:^|;)\\s*${PICTURE_RATIO}\\s*:\\s*(\\d{1,5})\\s*/\\s*(\\d{1,5})\\s*(?:;|$)`).exec(style);
      const shaped = ratio ? { width: Number(ratio[1]), height: Number(ratio[2]) } : new RegExp(`(?:^|;)\\s*${PICTURE_RATIO}\\s*:`).test(style) ? { width: 0, height: 0 } : null;
      const old = ctx.unitOf(id);
      // An embed of Obsidian's (data-md-wiki: one the file has, or a picture pasted in a vault whose links are wikilinks,
      // docs/folders.md "Pictures pasted"), written as Obsidian writes it: its width its `|` part (S8: `![[a.png|200]]`), its
      // words after its name where they are not its name (the view's alt), its side the file's note's (put.mjs noteSplice).
      if (attr(img, "data-md-wiki") !== undefined) return link || !src || /[[\]|\n]/.test(src) ? { reason: "unsupported" } : embedLines(ctx, old, src, attr(img, "alt") ?? "", share, shaped);
      // Its width and side (md-blocks, 2026-12-13): what `![alt](src)` cannot say is written as HTML GitHub and Obsidian
      // both read (pictures.mjs: `<img … width>` at the left, in `<p align="…">` centred or at the right), in the form the
      // file had it in where it had one; a picture centred with no width, `![alt](src)` as ever, unless the file had it
      // as HTML (its `<p align="center">` kept). In a vault one centred with a width is written in Obsidian's words, its alt
      // `![alt|200](src)` (S8), the HTML only for a side.
      // Its titles (`![alt](src "title")`, a link's, the view's img's and a's title) go with it either way. The HTML the
      // file had is its value (the node's: its containers' prefixes taken off), wherever it stands.
      const was = old?.type === "html" ? htmlPicture(old.node?.value ?? ctx.md.slice(old.start, old.end)) : null;
      const title = attr(img, "title") ?? null;
      const linkTitle = link ? attr(link, "title") ?? null : null;
      const vault = Boolean(ctx.dialect?.obsidian);
      // (A vault's picture narrower than HTML's least, `![x|50](a.png)`, at a side: HTML of that width is an icon's, read only
      // (pictures.mjs); the page offers it no side, editor/components/image/page.mjs.)
      // So is one of a height in Obsidian's words (`![200x100](a.png)`, its PICTURE_RATIO), which that HTML has no words for: a
      // width given on the page takes its height off, and it has its sides again (S8's check).
      if (vault && side !== "center" && !was && ((share !== null && Number(share) < SPAN_SIZE.min) || shaped)) return { reason: "unsupported" };
      if (side !== "center" || (share !== null && !vault) || was) return { lines: htmlPictureLines({ src, alt: attr(img, "alt") ?? "", title, share, side, href: link ? attr(link, "href") ?? "" : null, linkTitle }, was), html: true };
      const label = vault ? vaultLabel(ctx, old, attr(img, "alt") ?? "", share, shaped) : (attr(img, "alt") ?? "").replace(/[[\]\\]/g, (ch) => `\\${ch}`);
      if (label.reason) return label;
      const spliced = vault ? labelSpliced(ctx, id, old, label) : null;
      if (spliced !== null) return { lines: [spliced] };
      const titled = (value) => (value === null ? "" : ` "${value.replace(/[\r\n]+/g, " ").replace(/["\\]/g, (ch) => `\\${ch}`)}"`);
      const picture = `![${label}](${destination(src)}${titled(title)})`;
      return { lines: [link ? `[${picture}](${destination(attr(link, "href") ?? "")}${titled(linkTitle)})` : picture] };
    }
    case "div": {
      const kinds = classes(node);
      // A highlight block: `[!highlight]`, its color after a `|` and its emoji after it on its first line (`[!highlight|yellow] 💡`),
      // its blocks under the quote's mark as a GitHub alert's are; one of no blocks that line alone (it reads back as one).
      if (kinds.includes("doc-panel")) {
        const panel = panelOf(ctx, entry);
        if (panel.reason) return panel;
        return quoteLines(ctx, entry, [highlightLine(panel.color, panel.icon)], panel.blocks);
      }
      if (kinds.includes("doc-code")) return codeLines(ctx, id, node);
      if (kinds.includes("doc-math-block")) {
        const tex = ctx.texOf(id);
        if (tex === null) return { reason: "unsupported" };
        return { lines: ["$$", ...tex.split("\n"), "$$"] };
      }
      if (kinds.includes("doc-table-wrap")) return tableLines(ctx, id, node);
      if (kinds.includes("doc-md-raw")) {
        const source = ctx.rawSource(attr(node, "data-md"));
        return source ? { lines: source, reused: true } : { reason: "readonly" };
      }
      if (kinds.includes("doc-md-footnote")) return noteLines(ctx, entry);
      return { reason: "unsupported" };
    }
    default:
      return { reason: "unsupported" };
  }
}

// A list's own lines (one put back: `restored`) with its items' markers made `mark` (a bullet, or an ordered list's
// delimiter): the one character of each of its own items' markers changed, found by reading the lines as Markdown, every
// other byte of them as it was (a comment in an item, its blank lines, a nested list's markers). Null where they do not read
// as one list of that kind.
function remarkedLines(lines, ordered, mark) {
  if (!mark || !lines?.length) return null;
  const text = lines.join("\n");
  const { children } = parseMarkdown(text).tree;
  const list = children.length === 1 && children[0].type === "list" && Boolean(children[0].ordered) === ordered ? children[0] : null;
  if (!list) return null;
  let out = text;
  for (const item of list.children) {
    const at = item.position?.start.offset;
    const found = at === undefined ? null : (ordered ? /^\d{1,9}[.)]/ : /^[-+*]/).exec(text.slice(at, at + 10));
    if (!found) return null;
    const place = at + found[0].length - 1; // its bullet, or its delimiter: one character, so the places after it stay
    out = out.slice(0, place) + mark + out.slice(place + 1);
  }
  return out.split("\n");
}

// ---------- pictures in Obsidian's words (S8 of the Obsidian alignment, ob-picture-size) ----------

// The size a picture block's width (`share`, its figure's --doc-span) is written as in Obsidian's words, or null for none:
// with a shape (`shaped`, its PICTURE_RATIO "W / H" read, the one a height in Obsidian's words gave: a width given on the page
// takes it off, editor/components/image/page.mjs; an undo puts both back) of its width, W × H; `was` (the size the file wrote,
// or null) while it is the width the file wrote (its share the one it reads as: the page snaps to it); else its pixels at the
// kit's reading width, a width alone (a shape of another width too: its width changed, S8's check, never a save held).
function sizeOf(share, was, shaped) {
  if (share === null) return null;
  if (shaped && shaped.width > 0 && shaped.height > 0 && shareOfWidth(shaped.width) === share) return was && was.width === shaped.width && was.height === shaped.height ? was : shaped;
  if (was && !was.height && shareOfWidth(was.width) === share) return was;
  return { width: Math.max(1, Math.round(Number(share) * READING_WIDTH)), height: null };
}

// The one line a unit of the view (`old`) stands on, from its start (where a rewrite puts its first line: put.mjs rewrite) to
// its line's end (the spaces there too), its line ending off: its text, or null for a unit of more lines.
function lineOf(md, old) {
  let end = old.start;
  while (end < md.length && md[end] !== "\n" && md[end] !== "\r") end++;
  return old.end <= end ? md.slice(old.start, end) : null;
}

// An embed's line (`![[…]]`, `old` the unit it was, null for a new one): while its target and words are the same, the line as
// the file has it (the spaces at its end, its parts and the spaces around them, an anchor `#x`, the words after its first)
// with its size part alone changed, put after its parts, or taken away (every part that reads as a size: the one read is the
// last, S8's check); else written anew: its target, its words where they are not its name, its size. { reason } where that
// cannot say it (words with a `|`, `[`, `]`, a line break, or words that read as a size).
function embedLines(ctx, old, src, alt, share, shaped) {
  const named = src.replace(/^.*\//, "");
  // The embed as the view read it (render.mjs embedOf: its paragraph's one text, exactly its source), on its line.
  const only = old?.type === "paragraph" && old.node?.children?.length === 1 && old.node.children[0].type === "text" ? old.node.children[0] : null;
  const from = only?.position?.start.offset;
  const to = only?.position?.end.offset;
  const line = from !== undefined && to !== undefined && from >= old.start ? lineOf(ctx.md, old) : null;
  const found = line !== null && to - old.start <= line.length ? /^!\[\[([^[\]\n]+?)\]\]$/.exec(ctx.md.slice(from, to)) : null;
  const parts = found ? found[1].split("|") : null;
  const read = parts ? embedParts(parts.slice(1)) : null;
  const target = parts ? parts[0].split("#")[0].trim() : null;
  const size = sizeOf(share, read?.size ?? null, shaped);
  if (parts && target === src && (read.alt ?? named) === alt) {
    let kept = [...parts];
    if (size && read.sizeAt >= 0) kept[read.sizeAt + 1] = size === read.size ? parts[read.sizeAt + 1] : sizeText(size);
    else if (size) kept.push(sizeText(size));
    else kept = [parts[0], ...parts.slice(1).filter((part) => !sizeHint(part))];
    return { lines: [`${line.slice(0, from - old.start)}![[${kept.join("|")}]]${line.slice(to - old.start)}`] };
  }
  const words = alt === named ? "" : alt;
  if (/[[\]|\r\n]/.test(words) || (words && sizeHint(words))) return { reason: "unsupported" };
  return { lines: [`![[${src}${words ? `|${words}` : ""}${size ? `|${sizeText(size)}` : ""}]]`] };
}

// The picture of a paragraph of one picture (`old`, mdast's: a picture, or one in a link), its `image` or `imageReference`, or null.
function pictureNodeOf(old) {
  const kids = old?.type === "paragraph" ? old.node?.children ?? [] : [];
  const image = kids.length === 1 ? (kids[0].type === "link" && kids[0].children?.length === 1 ? kids[0].children[0] : kids[0]) : null;
  return image?.type === "image" || image?.type === "imageReference" ? image : null;
}

// A Markdown picture's alt in a vault (`![alt|200](src)`): its words, then its size after a `|` (sizeOf). Where the file had
// this picture's words (`old`, a paragraph of one picture of the same alt), its label as written, its size part changed, put
// after it, or taken away (every part after its first that reads as a size: the one read is the last); else the words escaped.
// Words that read as a size with no size after them (`![200x100](a.png)` made its own size again) take a `|` after them, so that
// they stay words; words that are the size given back with nothing else after them (`![200x100|](a.png)`, an undo), those words
// alone.
function vaultLabel(ctx, old, alt, share, shaped) {
  const image = pictureNodeOf(old);
  const read = image ? markdownAlt(image.alt) : null;
  const size = sizeOf(share, read?.size ?? null, shaped);
  const raw = read && read.alt === alt ? rawLabel(ctx.md, image) : null;
  const own = sizeHint(alt);
  const alone = (parts) => parts.slice(1).every((part) => !part.trim() || sizeHint(part)); // (no words after its first part)
  if (size && own && !/[|\r\n]/.test(alt) && own.width === size.width && own.height === size.height && (raw === null || alone(raw.split("|")))) return raw !== null ? raw.split("|")[0] : alt;
  if (raw !== null) {
    let parts = raw.split("|");
    let at = -1;
    for (let index = parts.length - 1; index >= 1 && at < 0; index--) if (sizeHint(parts[index])) at = index;
    if (size && at >= 0) parts[at] = size === read.size ? parts[at] : sizeText(size);
    else if (size) parts.push(sizeText(size));
    else parts = [parts[0], ...parts.slice(1).filter((part) => !sizeHint(part))];
    if (!size && parts.length === 1 && sizeHint(parts[0])) parts.push("");
    return parts.join("|");
  }
  if (/[|\r\n]/.test(alt)) return { reason: "unsupported" };
  const words = alt.replace(/[[\]\\]/g, (ch) => `\\${ch}`);
  return size ? `${words}|${sizeText(size)}` : sizeHint(alt) ? `${words}|` : words;
}

// A vault's Markdown picture whose size alone changed (its address, title, words and link as the view had them: unit `id`,
// `old` the view's): its line as the file has it, its label (`label`, vaultLabel's) alone written again (S8's check: the quotes
// of its title, a reference's label, the spaces in its brackets and at its line's end stay as written); null where it is not so.
function labelSpliced(ctx, id, old, label) {
  const before = ctx.old.get(id)?.scan.node;
  const now = ctx.tree.get(id)?.scan.node;
  const unstyled = (node) => keyOf({ ...node, attrs: (node.attrs ?? []).filter((entry) => entry.name !== "style") });
  if (!before || !now || unstyled(before) !== unstyled(now)) return null;
  const image = pictureNodeOf(old);
  // (A reference named by its words, `![x|50]` or `![x|50][]`, names another definition once they change: written anew.)
  const raw = image && (image.type === "image" || image.referenceType === "full") ? rawLabel(ctx.md, image) : null;
  const line = raw !== null ? lineOf(ctx.md, old) : null;
  if (line === null) return null;
  const from = image.position.start.offset + 2 - old.start;
  const to = from + raw.length;
  return from >= 2 && to <= line.length ? line.slice(0, from) + label + line.slice(to) : null;
}

// The label of a picture (mdast's `image` or `imageReference`) as the file writes it, between its `![` and the `]` that closes
// it (its brackets nested, a backslash's character skipped), or null.
function rawLabel(md, image) {
  const start = image.position?.start.offset;
  if (start === undefined || md[start] !== "!" || md[start + 1] !== "[") return null;
  let depth = 0;
  for (let at = start + 2; at < (image.position.end.offset ?? md.length); at++) {
    const ch = md[at];
    if (ch === "\\") at++;
    else if (ch === "[") depth++;
    else if (ch === "]") {
      if (depth === 0) return md.slice(start + 2, at);
      depth--;
    }
  }
  return null;
}


// A footnote's lines (one made on the page: "/" 脚注): `[^label]: ` and its first paragraph's words on the first line (the
// label alone, its space after it, for one of none), its other blocks after a blank line each, every line but the first
// under its 4-space indent.
function noteLines(ctx, entry) {
  const label = attr(entry.scan.node, "data-md-footnote");
  if (!label || /[\s\]\\^[]/.test(label)) return { reason: "unsupported" };
  const head = `[^${label}]:`;
  const indent = (line) => (line === "" ? "" : `    ${line}`);
  const [first, ...rest] = entry.children;
  let lines = [`${head} `];
  if (first) {
    if (ctx.tree.get(first).tag !== "p") return { reason: "unsupported" };
    const words = ctx.wordsOf(first, { mode: "lines" });
    if (words.reason) return words;
    if (!(words.lines.length === 1 && words.lines[0] === "")) lines = [`${head} ${words.lines[0]}`, ...words.lines.slice(1).map(indent)];
  }
  for (const child of rest) {
    const made = generate(ctx, child);
    if (made.reason) return made;
    lines.push("", ...made.lines.map(indent));
  }
  return { lines };
}

// A quote's lines (a GitHub alert's, an Obsidian callout's): `head` (its first lines, a mark's), then each block it
// holds, a blank line between two, every line under the document's quote mark.
// Right under the head line, as GitHub's and Obsidian's examples write it, a block that would end the head's line
// there (a paragraph goes on as the content's first lines: render.mjs reads the head's line alone); after a blank line
// one that could not (a table, a rule, which would make the head a heading, a formula, a list not starting at 1 or
// with an empty first item).
const UNDER_HEAD = new Set(["p", "ul", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote"]);
function quoteLines(ctx, entry, head, children = entry.children) {
  const mark = ctx.quoteMark();
  const lines = head.map((line) => mark + line);
  for (const [index, child] of children.entries()) {
    const made = generate(ctx, child);
    if (made.reason) return made;
    if (lines.length && !(index === 0 && head.length > 0 && underHead(ctx.tree.get(child), made.lines))) lines.push(mark.trimEnd());
    for (const line of made.lines) lines.push(line === "" ? mark.trimEnd() : mark + line);
  }
  return { lines };
}
/**
 * Whether a block of the engine's result (`inner`, its lines `lines`) may stand right under a `[!TYPE]` line: never one whose
 * first line is marks alone (`===`, `---`, which would underline that line as a heading; the words' writer escapes them, this
 * the rule that holds whatever it writes).
 */
export const underHead = (inner, lines) => !/^(?:[-+*]|\d{1,9}[.)])(?: \[[ xX]\])?$/.test(lines[0] ?? "") && !/^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[0] ?? "")
  && (UNDER_HEAD.has(inner.tag) || (inner.tag === "ol" && attr(inner.scan.node, "start") === undefined) || (inner.tag === "div" && classes(inner.scan.node).includes("doc-code")));

// A list's lines: its items, each with its marker (put.mjs's numbering and markers), no blank line between them
// (one, in a loose list moved whole).
function listLines(ctx, id) {
  const entry = ctx.tree.get(id);
  const lines = [];
  for (const child of entry.children) {
    const item = ctx.markerOf(child, id);
    const made = itemLines(ctx, child, item);
    if (made.reason) return made;
    if (ctx.looseList(id) && lines.length) lines.push("");
    lines.push(...made.lines);
  }
  if (lines.length === 0) return { reason: "empty" };
  return { lines };
}

/** A list item's lines under its marker `item` ({ marker, spaces, todo }): its words, then what it holds. */
export function itemLines(ctx, id, { marker, spaces = 1, todo = false }) {
  const entry = ctx.tree.get(id);
  const was = ctx.old.get(id);
  const gap = " ".repeat(Math.max(1, spaces));
  const indent = marker.length + gap.length;
  const indented = (line) => (line === "" ? "" : " ".repeat(indent) + line);
  let first;
  let rest;
  if (was && ctx.intact(id)) {
    const body = itemBody(ctx.md, ctx.unitOf(id));
    if (body) {
      first = body.first;
      rest = body.rest;
    }
  }
  if (first === undefined) {
    const restored = ctx.restoredLines(id);
    if (restored) {
      const head = /^ {0,3}(?:[-+*]|\d{1,9}[.)])([ \t]*)/.exec(restored[0]) ?? ["", ""];
      const old = head[0].length;
      first = restored[0].slice(old);
      rest = restored.slice(1).map((line) => line.replace(new RegExp(`^ {0,${old}}`), ""));
    }
  }
  if (first === undefined) {
    const words = ctx.wordsOf(id, { mode: "lines" });
    if (words.reason) return words;
    const checked = attr(entry.scan.node, "data-checked") !== undefined;
    const box = todo || attr(entry.scan.node, TASK) !== undefined ? (checked ? `[${ctx.checkedMark(id)}]` : "[ ]") : "";
    const text = words.lines;
    first = box && text[0] ? `${box} ${text[0]}` : box || text[0];
    rest = text.slice(1);
    // What it holds: a list right under its words (no blank line, as a list item's list is written), any other block
    // after a blank line (else it would read as more of its words).
    for (const child of entry.children) {
      const made = generate(ctx, child);
      if (made.reason) return made;
      const held = ctx.tree.get(child);
      const list = held.tag === "ul" || held.tag === "ol";
      if (!list) rest.push("");
      rest.push(...made.lines);
    }
  }
  const line0 = first === "" ? marker : marker + gap + first;
  return { lines: [line0, ...rest.map(indented)] };
}

// A code block's lines: its fence (the nearest one's character, long enough for what it holds), its language.
function codeLines(ctx, id, node) {
  const code = ctx.codeOf(id);
  if (code === null) return { reason: "unsupported" };
  const title = elementsOf(node).find((child) => classes(child).includes("doc-code-title"));
  if (title && textOf(title).trim()) return { reason: "unsupported" };
  const language = attr(node, "data-language") ?? "";
  const [char, length] = ctx.fenceStyle();
  let longest = 0;
  for (const line of code.split("\n")) {
    const found = /^ {0,3}(`+|~+)/.exec(line);
    if (found && found[1][0] === char) longest = Math.max(longest, found[1].length);
  }
  const fence = char.repeat(Math.max(length, longest + 1));
  if (char === "`" && language.includes("`")) return { reason: "unsupported" };
  return { lines: [fence + language, ...(code === "" ? [] : code.split("\n")), fence] };
}

/**
 * A table's lines from the engine's result: its rows lined up with the view's by what they say (and its columns, when
 * their number changed, by their headers), a row that says what it said kept as written, a cell's words copied from
 * the source where they did not change (`ctx.cellText`), the delimiter row's cells as written where a column's
 * alignment stayed; written as the table was (its pipes at the edges, the space inside them, its columns aligned or
 * not) or, new, the compact way: | a | b |.
 */
export function tableLines(ctx, id, node, style = ctx.tableStyle(id)) {
  const table = elementsOf(node).find((child) => child.tagName === "table");
  if (!table) return { reason: "unsupported" };
  const rows = [];
  const walk = (each) => {
    for (const child of elementsOf(each)) {
      if (child.tagName === "tr") rows.push(elementsOf(child).filter((cell) => cell.tagName === "td" || cell.tagName === "th"));
      else if (child.tagName === "thead" || child.tagName === "tbody") walk(child);
    }
  };
  walk(table);
  if (rows.length === 0) return { reason: "unsupported" };
  const columns = Math.max(...rows.map((row) => row.length));
  const aligns = rows[0].map((cell) => classes(cell).find((name) => /^doc-align-(left|center|right)$/.test(name))?.slice(10) ?? null);
  while (aligns.length < columns) aligns.push(null);
  // The engine's cells (scan's blocks, row by row) and the view's, rows and columns lined up by what they say.
  const parts = ctx.tree.get(id).parts ?? [];
  // A row's key: its cells' words, of the columns `picks` (all of them: null).
  const keyRows = (list, width, text, blocks, picks = null) => {
    const keys = [];
    for (let row = 0; row * width < list.length; row++) {
      const cells = list.slice(row * width, row * width + width);
      keys.push((picks ? picks.map((column) => cells[column]) : cells).map((at) => (at === undefined ? "" : ctx.innerOf(text, blocks[at]))).join(SEP));
    }
    return keys;
  };
  const was = ctx.old.get(id);
  const oldParts = was?.parts ?? [];
  const oldColumns = style.columns ?? 0;
  const colMap = oldColumns === columns ? new Map(Array.from({ length: columns }, (_, index) => [index, index]))
    : pairs(oldParts.slice(0, oldColumns).map((at) => ctx.innerOf(ctx.before, ctx.was.blocks[at])), parts.slice(0, columns).map((at) => ctx.innerOf(ctx.result, ctx.now.blocks[at])));
  // Columns added or taken away: rows lined up by the words of the columns lined up by their headers (where any is).
  const kept = oldColumns !== columns && colMap.size ? [...colMap.entries()].sort((a, b) => a[0] - b[0]) : null;
  const newKeys = keyRows(parts, columns, ctx.result, ctx.now.blocks, kept && kept.map(([column]) => column));
  const oldKeys = oldColumns ? keyRows(oldParts, oldColumns, ctx.before, ctx.was.blocks, kept && kept.map(([, column]) => column)) : [];
  const rowMap = pairs(oldKeys, newKeys);
  const hidden = hiddenCells(ctx, id, oldColumns, oldKeys, newKeys, rowMap);
  if (hidden.reason) return hidden;
  // A row of hidden cells that moved: lined up with the row it is now, written as it was where it says what it said.
  for (const [row, oldRow] of hidden.moved) rowMap.set(row, oldRow);
  const texts = [];
  for (let row = 0; row < rows.length; row++) {
    const line = [];
    for (let column = 0; column < columns; column++) {
      const at = parts[row * columns + column];
      if (at === undefined) {
        line.push("");
        continue;
      }
      const oldRow = rowMap.get(row);
      const oldColumn = colMap.get(column);
      const oldAt = oldRow !== undefined && oldColumn !== undefined ? oldParts[oldRow * oldColumns + oldColumn] : undefined;
      const text = ctx.cellText(at, oldAt);
      if (typeof text !== "string") return text;
      line.push(text);
    }
    texts.push(line);
  }
  const alignOf = (cell) => (cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.startsWith(":") ? "left" : cell.endsWith(":") ? "right" : null);
  const measure = style.width === "display" ? displayWidth : (text) => text.length;
  const widths = Array.from({ length: columns }, (_, column) => (style.aligned ? Math.max(3, ...texts.map((line) => measure(line[column]))) : 0));
  const pad = style.pad ?? " ";
  const cellText = (text, column) => (style.aligned ? text + " ".repeat(Math.max(0, widths[column] - measure(text))) : text);
  const row = (cells) => (style.edges ? `|${pad}${cells.join(`${pad}|${pad}`)}${pad}|` : cells.join(" | "));
  // The delimiter row with the space inside its pipes it had (|:--|--:| or | :-- | --: |).
  const dpad = style.delimiterPad ?? pad;
  const delimiterRow = (cells) => (style.edges ? `|${dpad}${cells.join(`${dpad}|${dpad}`)}${dpad}|` : cells.join(dpad ? " | " : "|"));
  const delimiterCell = (align, column) => {
    const oldColumn = colMap.get(column);
    const old = oldColumn !== undefined ? style.delimiters?.[oldColumn] : undefined;
    if (old !== undefined && alignOf(old) === align && !style.aligned) return old;
    const width = style.aligned ? widths[column] : 3;
    const dashes = "-".repeat(Math.max(1, width - (align === "center" ? 2 : align ? 1 : 0)));
    return align === "center" ? `:${dashes}:` : align === "left" ? `:${dashes}` : align === "right" ? `${dashes}:` : dashes;
  };
  const sameDelimiters = !style.aligned && oldColumns === columns && style.lines && aligns.every((align, column) => alignOf(style.delimiters?.[column] ?? "") === align);
  const lines = [];
  texts.forEach((line, index) => {
    const oldRow = rowMap.get(index);
    const oldLine = oldRow !== undefined && style.lines ? style.lines[oldRow === 0 ? 0 : oldRow + 1] : undefined;
    // A row that says what it said, in a table not aligned: its line as written. Written again: its cells past the header
    // row's width (none the page shows) after its own, as they were written.
    if (!style.aligned && oldLine !== undefined && oldColumns === columns && oldKeys[oldRow] === newKeys[index]) lines.push(oldLine);
    else lines.push(row([...line.map(cellText), ...(hidden.rows.has(index) ? [hidden.rows.get(index)] : [])]));
    if (index === 0) lines.push(sameDelimiters ? style.lines[1] : delimiterRow(aligns.map(delimiterCell)));
  });
  return { lines: lines.map((line) => line.replace(/[ \t]+$/, "")) };
}

// The cells of a table's rows past its header row's width (GFM reads them as nothing: the page never shows them) for its
// rows written again (tableLines, the table `id` of the view): { rows: Map row of the result -> their source as written,
// the pipe before the first and the one after the last off; moved: Map row of the result -> row of the view, a row of
// hidden cells lined up so }, or { reason } where the row that has them cannot be told among the result's (rows lined up
// by what they say, `rowMap`, their keys `oldKeys` and `newKeys`; a row not lined up with the one not lined up that says
// what it said, moved: two of either, refused; the others by their places between two lined up, while as many are on
// either side: else refused). A row that went takes them with it (the reader took the row away).
function hiddenCells(ctx, id, oldColumns, oldKeys, newKeys, rowMap) {
  const [oldCount, newCount] = [oldKeys.length, newKeys.length];
  const rows = new Map();
  const moved = new Map();
  const node = ctx.unitOf(id)?.node;
  const sourceOf = (index) => {
    const row = node?.type === "table" ? node.children?.[index] : null;
    const first = row?.children?.[oldColumns];
    if (!first?.position || !row.position) return "";
    let text = ctx.md.slice(first.position.start.offset, row.position.end.offset).trim();
    if (text.startsWith("|")) text = text.slice(1);
    if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
    return /^[\s|]*$/.test(text) ? "" : text.trim();
  };
  const lined = [...rowMap.entries()].sort((a, b) => a[0] - b[0]);
  const linedOld = new Set(rowMap.values());
  const loose = newKeys.map((_, index) => index).filter((index) => !rowMap.has(index));
  // Moved (the rows lined up by what they say kept their order, it went elsewhere among them): the row not lined up that
  // says what it said. Its hidden cells go with it, never dropped as those of a row gone.
  for (let index = 0; index < oldCount; index++) {
    const text = linedOld.has(index) ? "" : sourceOf(index);
    if (!text) continue;
    const same = loose.filter((at) => newKeys[at] === oldKeys[index]);
    if (!same.length) continue;
    if (same.length > 1 || oldKeys.some((key, at) => at !== index && !linedOld.has(at) && key === oldKeys[index])) return { reason: "unsupported" };
    moved.set(same[0], index);
    rows.set(same[0], text);
  }
  const movedOld = new Set(moved.values());
  const span = (from, to, skip) => Array.from({ length: Math.max(0, to - from) }, (_, at) => from + at).filter((index) => !skip(index));
  let [newFrom, oldFrom] = [0, 0];
  for (const [newAt, oldAt] of [...lined, [newCount, oldCount]]) {
    const [olds, news] = [span(oldFrom, oldAt, (index) => movedOld.has(index)), span(newFrom, newAt, (index) => moved.has(index))];
    for (const [place, index] of olds.entries()) {
      const text = sourceOf(index);
      if (!text || !news.length) continue; // none, or its row went
      if (news.length !== olds.length) return { reason: "unsupported" };
      rows.set(news[place], text);
    }
    if (newAt < newCount) {
      const text = sourceOf(oldAt);
      if (text) rows.set(newAt, text);
    }
    [newFrom, oldFrom] = [newAt + 1, oldAt + 1];
  }
  return { rows, moved };
}

// The pairs of the longest common subsequence of two lists of keys: Map index in `b` -> index in `a`.
function pairs(a, b) {
  const n = a.length;
  const m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const found = new Map();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      found.set(j, i);
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) i++;
    else j++;
  }
  return found;
}

/**
 * The table's way of writing (`unit` render.mjs's): { edges (pipes at both ends), pad (the space inside them), aligned
 * (its pipes in columns, with room to spare in some cell), width ("display": wide characters two columns), columns,
 * delimiters (its delimiter row's cells), lines (its own lines) }.
 */
export function tableStyleOf(md, unit) {
  if (!unit) return { edges: true, pad: " ", aligned: false, width: "length", columns: 0 };
  const own = ownLines(md, unit) ?? linesOf(md, unitLines(md, unit).from, unitLines(md, unit).to).map((line) => line.text.replace(/^[ \t>]*/, ""));
  const edges = own.every((line) => /^\s*\|/.test(line));
  const pad = /^\s*\|[ \t]/.test(own[0] ?? "") || !edges ? " " : "";
  const cells = (line) => {
    let text = line.trim();
    if (text.startsWith("|")) text = text.slice(1);
    if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
    return text.split(/(?<!\\)\|/).map((cell) => cell.trim());
  };
  const delimiters = cells(own[1] ?? "");
  const delimiterPad = /^\s*\|?[ \t]+[-:]/.test(own[1] ?? "") ? " " : "";
  const columns = unit.node?.align?.length ?? delimiters.length;
  const pipes = (line, measure) => {
    const found = [];
    let width = 0;
    for (let index = 0; index < line.length; index++) {
      if (line[index] === "|" && line[index - 1] !== "\\") found.push(width);
      width += measure(line[index]);
    }
    return found.join(",");
  };
  const roomy = own.some((line, index) => index !== 1 && /[^ |] {2,}\|/.test(line));
  for (const [width, measure] of [["length", () => 1], ["display", displayWidth]]) {
    const all = own.map((line) => pipes(line, measure));
    if (roomy && own.length > 1 && all.every((each) => each === all[0])) return { edges, pad, delimiterPad, aligned: true, width, columns, delimiters, lines: own };
  }
  return { edges, pad, delimiterPad, aligned: false, width: "length", columns, delimiters, lines: own };
}

export { codeSpan, escapeWords, itemMarker };

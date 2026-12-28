import { createHash } from "node:crypto";
import { parse, parseFragment } from "parse5";
import { documentOfScan, scan } from "../../editor/source/blocks.mjs";
import { degradeBlocks, degradeInline } from "../../shared/degrade.mjs";
import { hasFeature, profileOf } from "../../shared/profiles.mjs";
import { PICTURE_RATIO, shareOfWidth, validCrop, writtenShare } from "../../shared/markdown-picture.mjs";
import { escapeAttribute, escapeText } from "../../shared/escape.mjs";
import { tableLooks } from "./table-looks.mjs";
import { CALLOUT, CALLOUT_FOLD, CALLOUT_FOLDED, CALLOUT_HEAD, CALLOUT_LABEL, CALLOUT_META, HIGHLIGHT_COLORS, calloutName } from "../../shared/components/markdown.mjs";
import { CALLOUT_KIND, isCalloutKind } from "../../shared/components/callout.mjs";
import { iconValueOf, oneEmoji } from "../../shared/emoji/icon-value.mjs";
import { cardKind, cardMarkup, cardRead } from "./cards.mjs";

// A table's looks (table-looks.mjs), worked out once for a frame: whether it is written again whole and what the note keeps.
const TABLE_LOOKS = new WeakMap();
const looksOf = (node) => {
  if (!TABLE_LOOKS.has(node)) TABLE_LOOKS.set(node, tableLooks(node));
  return TABLE_LOOKS.get(node);
};

// What the engine's result holds that a Markdown page does not (docs/folders.md "Writing back"), made what it does before put writes it: by the function the page's paste degrades
// with (src/shared/degrade.mjs, the Markdown profile of src/shared/profiles.mjs), so that the file gets what the page
// would have made, never HTML kept in the .md for a look Markdown has not. The page learns what was written of the
// receipt (put's view, learn()). The page offers none of it (its profile), so this is for what reaches the writer
// anyway: a to-do list turned another kind keeps its items' ticks on the page (the page's own rule, kept so that it
// can be turned back), and a page of another version.
//
//   - a unit Markdown writes otherwise: its markup read as the clipboard's described blocks (`describe`: a callout in a
//     vault, a quote marked with GitHub's type (a page of before 0.5.2's: the callout of that type), a
//     highlight block that is none a page of no vault writes as it is (`panelKept`), a section, a row of columns, a disclosure, small text, a
//     code block of no title element, an image with a caption, a side, a width or a crop, a table with merged cells, a header
//     column, widths, its header row off, a cell's own look, list or picture), degraded, and written again as the view
//     writes those blocks (`write`), each id carried over where the degrading kept it, a new one where it made a block;
//   - an image's caption and crop (052-md-image) are a Markdown page's: its caption plain words (a figure's `<figcaption>`:
//     pictures.mjs), but an embed of Obsidian's, which has no words for one (its caption a paragraph after it, as the
//     profile of no caption makes one); its crop the note's (table-looks.mjs: `images`);
//   - a disclosure (0.5.2's notes 6.5) is a Markdown page's (`<details><summary>`…: wraps.mjs), its title with the formats, links and
//     atoms it has, its color taken off (the page gives a title none, its paste makes a new one's plain words: a title that has one
//     here is the file's, one an undo puts back among them, whatever held it when it was deleted and however long ago);
//   - a unit whose class or attribute Markdown has not: those taken off its start tag (a color, an alignment, an
//     indent; an item's tick in a list that is no to-do list; a code block's folds, first line's number and height (its
//     title row hidden and its scrolled lines stay: showtitle=false, wrap=false);
//     a callout's color);
//   - a file, a bookmark, an embed (052-md-links): what its link holds alone (cards.mjs cardRead, cardMarkup), its caption a
//     paragraph after it;
//   - a text block's words: degradeInline (an underline, a color, a superscript; a page block its address and words alone…).
// A unit it cannot read (a flowchart, a Sheet area, a card) is left as it is: put refuses it ("unsupported").

// The profile of a Markdown page, of an Obsidian vault's or any other folder's (its callouts: src/shared/profiles.mjs).
const profileFor = (obsidian) => profileOf("markdown", { obsidian });
const attr = (node, name) => node.attrs?.find((entry) => entry.name === name)?.value;
const classesOf = (node) => (attr(node, "class") ?? "").split(/\s+/).filter(Boolean);
const elementsOf = (node) => (node.childNodes ?? []).filter((child) => child.tagName);
const textOf = (node) => (node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(textOf).join(""));
const isUnit = (node) => attr(node, "data-block-id") !== undefined;
const INK = /^doc-(text|highlight)-[a-z]+$/;
const LOOKS = /^doc-(text|highlight)-[a-z]+$|^doc-align-(left|center|right)$|^doc-indent-\d+$/;
const BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "blockquote", "div", "figure", "hr", "table", "section", "details", "pre"]);
// A callout's class, and a highlight block's two (the kit's: components/kit.mjs CALLOUT, HIGHLIGHT).
const SET_APART = new Map([["doc-callout", "callout"], ["doc-panel", "highlight"], ["doc-summary", "highlight"]]);
// An image's sides (components/image ALIGN: centred none), and its width as its figure's style says it.
const SIDES = ["doc-image--left", "doc-image--right"];
const spanOf = (style) => /(?:^|;)\s*--doc-span\s*:\s*([^;]+)/.exec(style ?? "")?.[1].trim() ?? null;
// The shape of a picture whose height Obsidian's words gave (shared/markdown-picture.mjs PICTURE_RATIO, "W / H"), or null.
const RATIO = new RegExp(`(?:^|;)\\s*${PICTURE_RATIO}\\s*:\\s*(\\d{1,5})\\s*/\\s*(\\d{1,5})\\s*(?:;|$)`);
const ratioOf = (style) => {
  const found = RATIO.exec(style ?? "");
  return found ? `${found[1]} / ${found[2]}` : null;
};
// An image block's picture an embed of Obsidian's (`![[a.png]]`, data-md-wiki).
const embedImage = (node) => attr(find(node, (child) => child.tagName === "img") ?? {}, "data-md-wiki") !== undefined;

/**
 * The engine's result `text` degraded to what a Markdown page has (`obsidian`: an Obsidian vault's): { text, changed,
 * tables, pictures, images } (`tables`: each table's looks beyond GFM in the page's order, table-looks.mjs tableLooks, null for
 * none: what the writer keeps in the file's note; `pictures`: each picture block of an embed of Obsidian's in the page's order,
 * { src (as written), side ("left", "right", null centred) }, its side the note's too: S8; `images`: each picture block in the
 * page's order, { src, original, crop } for a cropped one, null for any other: its crop the note's, 052-md-image).
 * `before`: the view it was made of, whose blocks' formats a file writes as HTML stay where the block had them (a
 * superscript, a subscript; an underline of the view's look and a yellow highlight wherever they are: stage P2e). `aside(id)`: whether
 * the highlight block of that id is an `<aside>` of the file (or was one a moment ago), which a vault's page keeps as it is too.
 */
export function degradeView(text, { obsidian = false, before = null, aside = () => false } = {}) {
  const PROFILE = profileFor(obsidian);
  const scanned = scan(text);
  const document = documentOfScan(scanned) ?? parse(text, { sourceCodeLocationInfo: true });
  const main = find(document, (node) => node.tagName === "main");
  if (!main) return { text, changed: false, tables: null, pictures: null, images: null };
  const taken = new Set([...text.matchAll(/data-block-id="([^"]*)"/g)].map((found) => found[1]));
  const edits = [];
  const replaced = [];
  const tables = [];
  const pictures = [];
  const images = [];
  // (The tables a unit written again whole holds: their looks as written there, the merged cells and the header row the
  // profile keeps of them, none of the others: shared/degrade.mjs.)
  const writtenTables = (html) => {
    const found = [];
    const walk = (node) => {
      for (const child of elementsOf(node)) {
        if (child.tagName === "div" && classesOf(child).includes("doc-table-wrap")) found.push(tableLooks(child).looks);
        else walk(child);
      }
    };
    walk(parseFragment(html));
    return found;
  };
  // (The picture blocks such a unit holds: each one of the page's, none cropped there, shared/degrade.mjs's image of no crop.)
  const writtenImages = (html) => {
    let found = 0;
    const walk = (node) => {
      for (const child of elementsOf(node)) {
        if (child.tagName === "figure" && classesOf(child).includes("doc-image")) found++;
        else walk(child);
      }
    };
    walk(parseFragment(html));
    return Array(found).fill(null);
  };
  const visit = (node, list) => {
    for (const child of elementsOf(node)) {
      if (!isUnit(child)) {
        visit(child, list);
        continue;
      }
      if (rewritten(child, list, { text, obsidian: obsidian && !(classesOf(child).join(" ") === "doc-panel" && aside(attr(child, "data-block-id"))) })) {
        const blocks = describe(text, child, list);
        if (blocks) {
          const degraded = degradeBlocks(blocks, PROFILE, { own: true });
          const fresh = freshIds(attr(child, "data-block-id"), taken);
          const loc = child.sourceCodeLocation;
          const html = degraded.blocks.map((block) => write(block, fresh)).join("");
          edits.push({ start: loc.startOffset, end: loc.endOffset, text: html });
          replaced.push([loc.startOffset, loc.endOffset]);
          tables.push(...writtenTables(html));
          images.push(...writtenImages(html));
          continue;
        }
      }
      // A file, a bookmark, an embed (052-md-links, cards.mjs): as the view writes one of what its link holds (cardParts none: a
      // file's size, a bookmark's icon and cover; an embed's sizes, the profile's none), its id kept, its caption's words a paragraph
      // after it (its own empty). One the card cannot hold (left empty, an address its link may not name) is left as it is: put
      // refuses it.
      if (cardKind(child)) {
        const card = cardRead(child);
        if (card) {
          const loc = child.sourceCodeLocation;
          const id = attr(child, "data-block-id");
          const words = card.caption ? inner(text, card.caption) : "";
          const told = words && textOf(card.caption).trim() ? degradeInline(words, PROFILE, { fileFormats: { underline: true, mark: true } }) : "";
          const html = cardMarkup(card, ` data-block-id="${escapeAttribute(id)}"`) + (told ? `<p data-block-id="${freshIds(id, taken)()}">${told}</p>` : "");
          if (html !== text.slice(loc.startOffset, loc.endOffset)) {
            edits.push({ start: loc.startOffset, end: loc.endOffset, text: html });
            replaced.push([loc.startOffset, loc.endOffset]);
          }
        }
        continue;
      }
      if (child.tagName === "div" && classesOf(child).includes("doc-table-wrap")) tables.push(looksOf(child).looks);
      // (An embed in a unit written again whole is written as Markdown's picture, no embed: none of the note's.)
      if (child.tagName === "figure" && classesOf(child).includes("doc-image") && embedImage(child)) {
        const img = find(child, (each) => each.tagName === "img");
        const sides = PROFILE && hasFeature(PROFILE, "imageAlign") ? classesOf(child).filter((name) => SIDES.includes(name)) : [];
        pictures.push({ src: attr(img, "data-ge-src") ?? attr(img, "src") ?? "", side: sides.length === 1 ? sides[0].replace("doc-image--", "") : null });
        // An embed's caption (Obsidian's has no words for one): a paragraph of its words after it, its own empty.
        const caption = elementsOf(child).find((each) => each.tagName === "figcaption");
        const at = caption?.sourceCodeLocation;
        if (at?.startTag && at.endTag && at.endTag.startOffset > at.startTag.endOffset) {
          const words = text.slice(at.startTag.endOffset, at.endTag.startOffset);
          const html = degradeInline(words, PROFILE, { fileFormats: { underline: true, mark: true } });
          edits.push({ start: at.startTag.endOffset, end: at.endTag.startOffset, text: "" });
          replaced.push([at.startTag.endOffset, at.endTag.startOffset]);
          if (textOf(caption).trim()) edits.push({ start: child.sourceCodeLocation.endOffset, end: child.sourceCodeLocation.endOffset, text: `<p data-block-id="${freshIds(attr(child, "data-block-id"), taken)()}">${html}</p>` });
        }
      }
      if (child.tagName === "figure" && classesOf(child).includes("doc-image")) images.push(cropOf(child));
      const tag = startTag(text, child, list, PROFILE, obsidian);
      if (tag !== null) edits.push({ start: child.sourceCodeLocation.startTag.startOffset, end: child.sourceCodeLocation.startTag.endOffset, text: tag });
      visit(child, child.tagName === "ul" || child.tagName === "ol" ? listKind(child) : list);
    }
  };
  visit(main, null);
  // The words of the text blocks the units rewritten whole do not hold.
  const within = (at) => replaced.some(([start, end]) => at >= start && at < end);
  const scripted = scriptedUnits(before);
  for (const block of scanned.blocks) {
    if (block.kind === "code" || block.kind === "tex" || within(block.innerStart)) continue;
    const inner = text.slice(block.innerStart, block.innerEnd);
    const unit = block.unit === null ? "title" : scanned.units[block.unit]?.blockId;
    // (A picture's caption: plain words, on one line, a figure's <figcaption> holding nothing else: pictures.mjs.)
    const degraded = block.kind === "mediaCaption" ? plainCaption(inner) : degradeInline(inner, PROFILE, { fileFormats: { underline: true, mark: true, script: scripted.has(unit) || block.kind === "label" } });
    if (degraded !== inner) edits.push({ start: block.innerStart, end: block.innerEnd, text: degraded });
  }
  if (edits.length === 0) return { text, changed: false, tables, pictures, images };
  edits.sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return { text: out, changed: out !== text, tables, pictures, images };
}

// A picture block's crop as the note keeps it (table-looks.mjs: its address as written, the picture it was cropped from and the
// box kept), or null for one of none (or of one the page never writes: degrade's describe takes that off).
function cropOf(figure) {
  const img = find(figure, (child) => child.tagName === "img");
  const original = img ? attr(img, "data-original") : undefined;
  const crop = img ? attr(img, "data-crop") : undefined;
  return original && original.trim() && validCrop(crop) ? { src: attr(img, "data-ge-src") ?? attr(img, "src") ?? "", original, crop } : null;
}

// A caption's words (its inner HTML) as plain words: a line break a space, every tag's words alone (a mark, a link, a formula's
// source), escaped as the view writes them; one of white space alone none.
function plainCaption(inner) {
  if (!/[<&\r\n\t]/.test(inner)) return inner;
  const words = (node) => (node.nodeName === "#text" ? node.value : node.tagName === "br" ? " " : (node.childNodes ?? []).map(words).join(""));
  const plain = words(parseFragment(inner)).replace(/[\r\n\t]+/g, " ");
  return plain.trim() ? escapeText(plain) : "";
}

// The units of a view whose text blocks hold a superscript or a subscript (the file's <sup>, <sub>), by id.
function scriptedUnits(before) {
  const found = new Set();
  if (!before?.includes("<su")) return found;
  const scanned = scan(before);
  for (const block of scanned.blocks) {
    if (/<su[pb]>/.test(before.slice(block.innerStart, block.innerEnd))) found.add(block.unit === null ? "title" : scanned.units[block.unit]?.blockId);
  }
  return found;
}

function find(node, test) {
  for (const child of node.childNodes ?? []) {
    if (test(child)) return child;
    const found = find(child, test);
    if (found) return found;
  }
  return null;
}

// A task is an item marked so (li[data-md-task]: render.mjs), wherever it stands, and an item of a to-do list is one; a
// bulleted list whose items are all tasks (what is left of a list of plain items and tasks once its plain ones go) is a
// to-do list, as the file reads back (verify.mjs compares them so).
const TASK = "data-md-task";
const tasksAlone = (node) => {
  const items = elementsOf(node).filter((child) => child.tagName === "li");
  return node.tagName === "ul" && classesOf(node).length === 0 && items.length > 0 && items.every((item) => attr(item, TASK) !== undefined);
};
const listKind = (node) => (node.tagName === "ol" ? "numbers" : classesOf(node).includes("doc-todo") || tasksAlone(node) ? "todo" : "bullets");

// Whether a unit is written again whole: its kind no Markdown block, or what it holds or shows one Markdown has not.
function rewritten(node, list, { text = "", obsidian = false } = {}) {
  const tag = node.tagName;
  const classes = classesOf(node);
  if (tag === "div" && classes.includes("doc-panel") && panelKept(text, node, obsidian)) return false;
  if (tag === "section") return !classes.includes("doc-md-footnotes"); // the footnotes' area is the view's own (render.mjs)
  // A disclosure (0.5.2's notes 6.5) is a page's as it is (`<details><summary>`…: wraps.mjs), its color taken off (startTag) and its
  // title made plain words (below); one in the shell of an Obsidian callout of before 2026-12-17 is the callout it is.
  if (tag === "details") return attr(node, CALLOUT) !== undefined;
  if (tag === "p") return classes.includes("doc-note");
  // A quote holds any block (stage P2e); one marked with GitHub's type (a page of before 0.5.2's) is the callout of that type.
  if (tag === "blockquote") return attr(node, "data-md-alert") !== undefined;
  // A callout (0.5.2) is a page of no vault's as it is (its color taken off: startTag), as one with a title is (0.5.5: the quote of
  // its type above, `> [!info]- 标题`); in a vault Obsidian's callout of its type's name.
  if (tag === "div" && classes.includes("doc-callout") && !obsidian) return false;
  if (tag === "div" && classes.some((name) => SET_APART.has(name) || name === "doc-columns" || name === "doc-column")) return true;
  // A code block of no title element (the view's has one, empty where its fence has no title: render.mjs) written again with one.
  if (tag === "div" && classes.includes("doc-code")) return !elementsOf(node).some((child) => classesOf(child).includes("doc-code-title"));
  // An image's caption and crop are a Markdown page's (052-md-image: the figure's, the note's); a crop the page never writes is
  // taken off (describe carries none).
  if (tag === "figure" && classes.includes("doc-image")) {
    const img = find(node, (child) => child.tagName === "img");
    return Boolean(img && (attr(img, "data-original") !== undefined || attr(img, "data-crop") !== undefined) && !cropOf(node));
  }
  if (tag === "div" && classes.includes("doc-table-wrap")) return !looksOf(node).ok; // its looks beyond GFM the note's (table-looks.mjs)
  void list;
  return false;
}

// A highlight block a page of no vault writes as it is (md-highlight: `> [!highlight|yellow] 💡`): div.doc-panel, its look one
// background color of HIGHLIGHT_COLORS or none, its icon (where it has one, first) an emoji. Any other (a text color's look,
// the opening summary, an icon of the 图标 tab or a picture, any in a vault, where it is Obsidian's callout) is written again.
function panelKept(text, node, obsidian) {
  if (obsidian) return false;
  const rest = classesOf(node).filter((name) => name !== "doc-panel");
  if (rest.length > 1 || (rest.length === 1 && !HIGHLIGHT_COLORS.some((color) => rest[0] === `doc-highlight-${color}`))) return false;
  const icons = elementsOf(node).filter((child) => child.tagName === "div" && classesOf(child).includes("doc-icon"));
  if (icons.length === 0) return true;
  return icons.length === 1 && elementsOf(node)[0] === icons[0] && oneEmoji(iconOfNode(text, icons[0]));
}
// An icon's value as the engine's result writes it (icon-value.mjs iconMarkup: an emoji its text, a glyph data-icon, a picture its img).
const iconOfNode = (text, node) => {
  const loc = node.sourceCodeLocation;
  return loc ? iconValueOf(text.slice(loc.startOffset, loc.endOffset)) : null;
};

// A paragraph's and a heading's alignment and indent, the classes a Markdown page writes (052-md-align: a run of them wrapped in
// `<div align>`, wraps.mjs; left none, an indent of 1 to 8 levels).
const TEXT_LOOKS = /^doc-align-(center|right)$|^doc-indent-[1-8]$/;
// Whether a block takes them in the file: a paragraph or a heading of a box, never a footnote's first block (its first line the
// label's, `[^1]: …`, no `<div>` before it).
const aligned = (node) => {
  if (node.tagName !== "p" && !/^h[1-6]$/.test(node.tagName)) return false;
  const parent = node.parentNode;
  return !(parent?.tagName === "div" && classesOf(parent).includes("doc-md-footnote") && elementsOf(parent)[0] === node);
};

// A unit's start tag with what Markdown has not taken off it, or null when it keeps all of it. An image keeps its side
// and its width where the profile has them (md-blocks, 2026-12-13: written as HTML, blocks.mjs), its width as the file
// can hold it (shared/markdown-picture.mjs writtenShare: the share of the pixels it is written as), and the shape a height
// in Obsidian's words gave it while it keeps a width (PICTURE_RATIO); an embed of Obsidian's too since S8 (its width
// `![[name|200]]`, its side the note's).
function startTag(text, node, list, profile, obsidian = false) {
  const tag = node.tagName;
  const classes = classesOf(node);
  let attrs = node.attrs ?? [];
  let kept = classes;
  let restyled = false;
  if (tag === "p" || /^h[1-6]$/.test(tag) || tag === "li" || tag === "ul" || tag === "ol" || tag === "blockquote") kept = classes.filter((name) => !LOOKS.test(name) || (aligned(node) && TEXT_LOOKS.test(name) && hasFeature(profile, name.startsWith("doc-indent-") ? "indent" : "align")));
  // A callout: no color (`[!callout]` has none), its type one of GitHub's (in a list item, a quote, a footnote too: 0.5.5, the file
  // read so there; before, `[!callout]`, which GitHub shows as words as it does `[!NOTE]`).
  if (tag === "div" && classes.includes("doc-callout")) {
    kept = ["doc-callout"];
    const type = attr(node, CALLOUT_KIND);
    if (type !== undefined && !isCalloutKind(type)) attrs = attrs.filter((entry) => entry.name !== CALLOUT_KIND);
  }
  // A disclosure: no color (`<details>` has none).
  if (tag === "details") kept = classes.filter((name) => name === "doc-details");
  // A code block keeps its title row hidden and its author's scrolled lines (showtitle=false, wrap=false: src/shared/code-fence.mjs).
  if (tag === "div" && classes.includes("doc-code")) {
    kept = classes.filter((name) => !INK.test(name) && name !== "doc-code--folded");
    attrs = attrs.filter((entry) => !["data-folded-lines", "data-line-start", "style"].includes(entry.name));
  }
  if (tag === "figure" && classes.includes("doc-image")) {
    const sides = hasFeature(profile, "imageAlign");
    kept = classes.filter((name) => name === "doc-image" || (sides && SIDES.includes(name)));
    const share = hasFeature(profile, "imageWidth") ? spanOf(attr(node, "style")) : null;
    const written = share === null ? null : writtenShare(share);
    // (A vault's alone, no other Markdown writing a height; and only of the width it has: a width given on the page whose shape
    // did not go with it is written alone, blocks.mjs sizeOf, S8's check.)
    const shape = written === null || !obsidian ? null : ratioOf(attr(node, "style"));
    const ratio = shape !== null && shareOfWidth(shape.split("/")[0].trim()) === written ? shape : null;
    const style = written === null ? null : `--doc-span: ${written}${ratio ? `; ${PICTURE_RATIO}: ${ratio}` : ""}`;
    if (style !== (attr(node, "style") ?? null)) {
      attrs = [...attrs.filter((entry) => entry.name !== "style"), ...(style === null ? [] : [{ name: "style", value: style }])];
      restyled = true;
    }
  }
  // An item's tick, in a list that is no to-do list and no task of its own (li[data-md-task]): none (a to-do list turned
  // another kind keeps its ticks on the page). A task's mark on no item: none.
  if (tag === "li" && list !== "todo" && attr(node, TASK) === undefined) attrs = attrs.filter((entry) => entry.name !== "data-checked");
  if (tag !== "li") attrs = attrs.filter((entry) => entry.name !== TASK);
  if (kept.length !== classes.length) attrs = attrs.flatMap((entry) => (entry.name !== "class" ? [entry] : kept.length ? [{ name: "class", value: kept.join(" ") }] : []));
  if (attrs.length === (node.attrs ?? []).length && kept.length === classes.length && !restyled) return null;
  return `<${tag}${attrs.map((entry) => (entry.value === "" && entry.name.startsWith("data-") ? ` ${entry.name}` : ` ${entry.name}="${escapeAttribute(entry.value)}"`)).join("")}>`;
}

// ---------- read: a unit's markup as described blocks ----------

const inner = (text, node) => {
  const loc = node.sourceCodeLocation;
  return loc?.startTag && loc.endTag ? text.slice(loc.startTag.endOffset, loc.endTag.startOffset) : "";
};
const ids = (node) => (isUnit(node) ? { id: attr(node, "data-block-id") } : {});
const looks = (node) => classesOf(node).filter((name) => LOOKS.test(name)).join(" ");

/** The described blocks of a unit (src/shared/degrade.mjs reads them), or null for one this does not read. */
function describe(text, node, list) {
  const one = describeOne(text, node, list);
  return one ? [one] : null;
}

// The units among `nodes` described (what is no unit, a highlight block's icon, a box's lead, left out), or null when
// one of them is not read.
function describeAll(text, nodes, list = null) {
  const out = [];
  for (const node of nodes) {
    if (!BLOCKS.has(node.tagName) || !isUnit(node)) continue;
    const one = describeOne(text, node, list);
    if (!one) return null;
    out.push(one);
  }
  return out;
}

function describeOne(text, node, list) {
  const tag = node.tagName;
  const classes = classesOf(node);
  const color = looks(node);
  const own = { ...ids(node), ...(color ? { color } : {}) };
  if (tag === "p") return { type: classes.includes("doc-note") ? "note" : "paragraph", ...own, html: inner(text, node) };
  if (/^h[1-6]$/.test(tag)) return { type: `heading${tag[1]}`, ...own, html: inner(text, node) };
  if (tag === "ul" || tag === "ol") {
    if (classes.includes("doc-flow")) return null;
    const kind = listKind(node);
    const items = elementsOf(node).filter((child) => child.tagName === "li").map((item) => describeItem(text, item));
    if (items.some((each) => !each)) return null;
    const start = attr(node, "start");
    return { type: kind, ...ids(node), ...(kind === "numbers" && start && Number(start) !== 1 ? { start } : {}), blocks: items };
  }
  if (tag === "li") return describeItem(text, node);
  // A callout with a title (a quote of its type): its title row's label its words, its blocks after that row.
  if (tag === "blockquote" && attr(node, CALLOUT) !== undefined) {
    const head = elementsOf(node).find((child) => !isUnit(child) && child.tagName === "div" && classesOf(child).includes(CALLOUT_HEAD));
    const label = head && elementsOf(head).find((child) => classesOf(child).includes(CALLOUT_LABEL));
    const blocks = describeAll(text, elementsOf(node).filter((child) => child !== head));
    const meta = attr(node, CALLOUT_META);
    const fold = attr(node, CALLOUT_FOLD);
    return blocks ? { type: "obsidianCallout", ...ids(node), html: label ? inner(text, label) : "", callout: attr(node, CALLOUT), ...(meta !== undefined ? { meta } : {}), ...(fold ? { fold } : {}), blocks } : null;
  }
  if (tag === "blockquote") return held(text, node, { type: "quote", ...ids(node), ...(attr(node, "data-md-alert") ? { alert: attr(node, "data-md-alert") } : {}) });
  const apart = tag === "div" ? classes.find((name) => SET_APART.has(name)) : null;
  if (apart) return held(text, node, { type: SET_APART.get(apart), ...own, ...(apart === "doc-callout" && isCalloutKind(attr(node, CALLOUT_KIND)) ? { alert: attr(node, CALLOUT_KIND) } : {}) });
  if (tag === "div" && classes.includes("doc-icon")) return { type: "icon", ...ids(node), icon: iconOfNode(text, node) ?? "" }; // a highlight block's icon (kept where it is an emoji)
  if (tag === "section") return held(text, node, { type: "section", ...ids(node) });
  if (tag === "div" && classes.includes("doc-column")) return held(text, node, { type: "column", ...ids(node) });
  if (tag === "div" && classes.includes("doc-columns")) {
    const columns = elementsOf(node).filter((child) => classesOf(child).includes("doc-column")).map((column) => describeAll(text, elementsOf(column)));
    return columns.some((each) => !each) ? null : { type: "columns", ...ids(node), columns: columns.map((blocks) => ({ blocks })) };
  }
  if (tag === "details") {
    const summary = elementsOf(node).find((child) => child.tagName === "summary");
    const content = elementsOf(node).filter((child) => child !== summary).flatMap((child) => (!isUnit(child) && child.tagName === "div" ? elementsOf(child) : [child]));
    const blocks = describeAll(text, content);
    const label = summary && (elementsOf(summary).find((child) => classesOf(child).includes("doc-details-summary-label")) ?? summary);
    // An Obsidian callout in the disclosure's shell Gallery wrote one in before 2026-12-17 (src/shared/old-callouts.mjs: what a
    // page of then sends, a block it brings back among them): the callout it is, written as one.
    const callout = attr(node, CALLOUT);
    if (callout !== undefined) {
      const meta = attr(node, CALLOUT_META);
      const fold = attr(node, CALLOUT_FOLD);
      return blocks ? { type: "obsidianCallout", ...ids(node), html: label ? inner(text, label) : "", callout, ...(meta !== undefined ? { meta } : {}), ...(fold === "-" || fold === "+" ? { fold } : {}), blocks } : null;
    }
    return blocks ? { type: "details", ...ids(node), html: label ? inner(text, label) : "", ...(attr(node, "open") !== undefined ? { open: true } : {}), blocks } : null;
  }
  if (tag === "div" && classes.includes("doc-code")) {
    const code = find(node, (child) => child.tagName === "code") ?? find(node, (child) => child.tagName === "pre");
    const title = elementsOf(node).find((child) => classesOf(child).includes("doc-code-title"));
    const language = attr(node, "data-language");
    return { type: "code", ...ids(node), text: code ? textOf(code).replace(/\n$/, "") : "", ...(language ? { language } : {}), ...(title && textOf(title).trim() ? { title: textOf(title).trim() } : {}),
      ...(!title || classes.includes("doc-code--notitle") ? { showTitle: false } : {}), ...(classes.includes("doc-code--nowrap") ? { wrap: false } : {}) };
  }
  if (tag === "div" && classes.includes("doc-math-block")) {
    const tex = textOf(node).trim();
    const found = /^\\\[([\s\S]*)\\\]$/.exec(tex);
    return { type: "math", ...ids(node), tex: found ? found[1] : tex };
  }
  if (tag === "hr") return { type: "divider", ...ids(node) };
  if (tag === "figure" && classes.includes("doc-image")) {
    const img = find(node, (child) => child.tagName === "img");
    if (!img) return null;
    const caption = elementsOf(node).find((child) => child.tagName === "figcaption");
    const alt = attr(img, "alt");
    const sides = classes.filter((name) => SIDES.includes(name));
    const span = spanOf(attr(node, "style"));
    return { type: "image", ...ids(node), src: attr(img, "data-ge-src") ?? attr(img, "src") ?? "", ...(alt ? { alt } : {}), ...(caption ? { caption: inner(text, caption) } : {}), ...(sides.length ? { classes: sides } : {}), ...(span !== null ? { span: Number(span) } : {}) };
  }
  if (tag === "div" && classes.includes("doc-table-wrap")) return describeTable(text, node);
  void list;
  return null;
}

// A unit holding blocks: what it holds (its blocks, its lead, a highlight block's icon, left out), or null.
function held(text, node, block) {
  const blocks = describeAll(text, elementsOf(node));
  return blocks ? { ...block, blocks } : null;
}

// An item: its own words (up to the first block it holds), its tick, what it holds.
function describeItem(text, node) {
  const loc = node.sourceCodeLocation;
  const kids = elementsOf(node);
  const first = kids.find((child) => BLOCKS.has(child.tagName) && (isUnit(child) || child.tagName === "ul" || child.tagName === "ol"));
  const end = first ? first.sourceCodeLocation.startOffset : loc.endTag?.startOffset ?? loc.endOffset;
  const lists = describeAll(text, first ? kids.slice(kids.indexOf(first)) : []);
  if (!lists) return null;
  return { type: "item", ...ids(node), html: text.slice(loc.startTag.endOffset, end).trim(), ...(attr(node, "data-checked") !== undefined ? { checked: true } : {}), ...(attr(node, TASK) !== undefined ? { task: true } : {}), lists };
}

// A table: its rows of cells' inline HTML, its header row, merged cells and cells' looks (src/shared/degrade.mjs
// makes it Markdown's).
function describeTable(text, wrap) {
  const table = elementsOf(wrap).find((child) => child.tagName === "table");
  if (!table) return null;
  const rows = [];
  let header = false;
  for (const part of elementsOf(table)) {
    if (part.tagName !== "thead" && part.tagName !== "tbody" && part.tagName !== "tr") continue;
    if (part.tagName === "thead") header = true;
    for (const row of part.tagName === "tr" ? [part] : elementsOf(part).filter((each) => each.tagName === "tr")) rows.push(elementsOf(row).filter((cell) => cell.tagName === "td" || cell.tagName === "th"));
  }
  if (rows.length === 0) return null;
  return {
    type: "table", ...ids(wrap),
    rows: rows.map((row) => row.map((cell) => inner(text, cell))),
    ...(header ? { header: true } : {}),
    spans: rows.map((row) => row.map((cell) => [Number(attr(cell, "rowspan") ?? 1) || 1, Number(attr(cell, "colspan") ?? 1) || 1])),
    looks: rows.map((row) => row.map((cell) => attr(cell, "class") ?? "")),
  };
}

// ---------- write: described blocks as the view writes them ----------

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const CHARACTERS = "abcdefghijklmnopqrstuvwxyz0123456789";

// New ids (the editor's shape: 8 lowercase letters and digits, a letter first), from the id of the unit they come of,
// none the text has.
function freshIds(seed, taken) {
  let count = 0;
  return () => {
    for (;;) {
      const bytes = createHash("sha256").update(`degrade\n${seed ?? ""}\n${count++}`).digest();
      let id = LETTERS[bytes[0] % 26];
      for (let index = 1; index < 8; index++) id += CHARACTERS[bytes[index] % 36];
      if (taken.has(id)) continue;
      taken.add(id);
      return id;
    }
  };
}

// A described block (Markdown's: what degradeBlocks gives) as the view's HTML.
function write(block, fresh, list = null) {
  const id = ` data-block-id="${block.id ?? fresh()}"`;
  const color = block.color ? ` class="${escapeAttribute(block.color)}"` : "";
  switch (block.type) {
    case "paragraph": return `<p${color}${id}>${block.html ?? ""}</p>`;
    case "heading1": case "heading2": case "heading3": case "heading4": case "heading5": case "heading6": {
      const level = block.type.slice(-1);
      return `<h${level}${color}${id}>${block.html ?? ""}</h${level}>`;
    }
    case "bullets": case "todo": case "numbers": {
      const tag = block.type === "numbers" ? "ol" : "ul";
      const lead = block.type === "todo" ? ' class="doc-todo"' : block.type === "numbers" && block.start && Number(block.start) !== 1 ? ` start="${escapeAttribute(String(block.start))}"` : "";
      return `<${tag}${lead}${id}>${(block.blocks ?? []).map((each) => `\n${write(each, fresh, block.type)}`).join("")}\n</${tag}>`;
    }
    case "item": return `<li${block.task || list === "todo" ? ` ${TASK}` : ""}${id}${block.checked && (list === "todo" || block.task) ? " data-checked" : ""}>${block.html ?? ""}${(block.lists ?? []).map((each) => write(each, fresh)).join("")}</li>`;
    case "quote": return `<blockquote${block.alert ? ` data-md-alert="${escapeAttribute(block.alert)}"` : ""}${id}>${(block.blocks ?? []).map((each) => `\n${write(each, fresh)}`).join("")}\n</blockquote>`;
    // A callout (0.5.2), as the view writes one (render.mjs): div.doc-callout, its type (GitHub's), no color.
    case "callout": return `<div class="doc-callout"${isCalloutKind(block.alert) ? ` ${CALLOUT_KIND}="${block.alert}"` : ""}${id}>${(block.blocks ?? []).map((each) => `\n${write(each, fresh)}`).join("")}\n</div>`;
    // A highlight block (md-highlight), as the view writes one (render.mjs): div.doc-panel, its background, its emoji first.
    case "highlight": return `<div class="${escapeAttribute(["doc-panel", ...(block.color ? [block.color] : [])].join(" "))}"${id}>${(block.blocks ?? []).map((each) => `\n${write(each, fresh)}`).join("")}\n</div>`;
    case "icon": return oneEmoji(block.icon) ? `<div class="doc-icon"${id}>${escapeText(block.icon)}</div>` : "";
    case "obsidianCallout": {
      // A callout with a title, as the view writes one (render.mjs): a quote of its type, its title row first.
      if (typeof block.callout !== "string") return "";
      const fold = block.fold === "-" || block.fold === "+" ? ` ${CALLOUT_FOLD}="${block.fold}"${block.fold === "-" ? ` ${CALLOUT_FOLDED}` : ""}` : "";
      const meta = typeof block.meta === "string" ? ` ${CALLOUT_META}="${escapeAttribute(block.meta)}"` : "";
      const named = calloutName(block.callout);
      return `<blockquote ${CALLOUT}="${escapeAttribute(block.callout)}"${meta}${fold}${id}><div class="${CALLOUT_HEAD}"><span class="${CALLOUT_LABEL}" data-md-default="${escapeAttribute(named)}">${block.html ?? ""}</span></div>${(block.blocks ?? []).map((each) => `\n${write(each, fresh)}`).join("")}\n</blockquote>`;
    }
    // As the view writes one (render.mjs): its title always there (empty for none), its row hidden where it is (doc-code--notitle).
    case "code": return `<div class="doc-code${block.showTitle === false ? " doc-code--notitle" : ""}${block.wrap === false ? " doc-code--nowrap" : ""}"${block.language ? ` data-language="${escapeAttribute(block.language)}"` : ""}${id}><div class="doc-code-title">${escapeText(block.title ?? "")}</div><pre><code>${escapeText(block.text ?? "")}</code></pre></div>`;
    // A disclosure (0.5.2), as the view writes one (render.mjs): its title plain words (degradeBlocks made them so), open where
    // the description says so (its file's), no color.
    case "details": return `<details class="doc-details"${block.open === true ? " open" : ""}${id}><summary><span class="doc-details-summary-label">${block.html ?? ""}</span></summary><div class="doc-details-content">${(block.blocks ?? []).map((each) => `\n${write(each, fresh)}`).join("")}${block.blocks?.length ? "\n" : ""}</div></details>`;
    case "math": return `<div class="doc-math-block"${id}>\\[${escapeText(block.tex ?? "").replaceAll("\\]", "\\&#93;")}\\]</div>`;
    case "divider": return `<hr${id}>`;
    case "image": {
      const sides = (block.classes ?? []).filter((name) => SIDES.includes(name));
      const written = block.span === undefined ? null : writtenShare(block.span);
      // (Its caption the figure's, plain words: 052-md-image.)
      return `<figure class="${["doc-image", ...sides].join(" ")}"${written === null ? "" : ` style="--doc-span: ${written}"`}${id}><img src="${escapeAttribute(block.src ?? "")}" alt="${escapeAttribute(block.alt ?? "")}"><figcaption>${plainCaption(block.caption ?? "")}</figcaption></figure>`;
    }
    case "table": {
      // Its merged cells (`spans`, kept where the profile has tableMerge) and its header row (none where `header` is not
      // set: the profile's tableHeaderRow), as the view writes them (table-looks.mjs tableLayout).
      const spans = (r, index) => {
        const [down, across] = block.spans?.[r]?.[index] ?? [1, 1];
        return `${across > 1 ? ` colspan="${across}"` : ""}${down > 1 ? ` rowspan="${down}"` : ""}`;
      };
      const cell = (tag, html, look, r, index) => `<${tag}${look ? ` class="${escapeAttribute(look)}"` : ""}${spans(r, index)}>${html}</${tag}>`;
      const rows = block.rows ?? [];
      const looks = block.looks ?? [];
      const header = block.header === true;
      const row = (cells, r) => `<tr>${cells.map((html, index) => cell(header && r === 0 ? "th" : "td", html, looks[r]?.[index], r, index)).join("")}</tr>`;
      const body = (header ? rows.slice(1) : rows).map((cells, index) => row(cells, index + (header ? 1 : 0))).join("");
      return `<div class="doc-table-wrap"${id}><table class="doc-table">${header ? `<thead>${row(rows[0] ?? [], 0)}</thead>` : ""}<tbody>${body}</tbody></table></div>`;
    }
    default: return "";
  }
}
